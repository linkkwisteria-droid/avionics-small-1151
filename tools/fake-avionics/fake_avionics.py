"""假航電：在電腦上模擬韌體的 record 串流，讓 MCC 不接硬體也能測試。

⚠ 暫時性工具：正式的軟體模擬（SIL）完成後刪除整個 tools/fake-avionics/。
只模擬 MCC 看得到的行為（指令、權限、確認碼、狀態、感測器、事件），不是韌體邏輯的替代品。

    python tools/fake-avionics/fake_avionics.py
    python ground-station/mission-control-center/mcc.py --serial socket://127.0.0.1:7000
    （WiFi 測試：MCC 終端機輸入 link wifi 127.0.0.1:8081）

執行中可在本視窗輸入：launch（發射）、pin（切換離架插銷）、pickup（回收）、err <錯誤名稱>、reboot、help

HIL：收到 HIL_IMU / HIL_BARO 後，HIL 模式下的 SENSOR / TLM 改回傳注入值；ARMED 時注入加速度超過 LAUNCH_ACC_MG 就發射。
點火照韌體規則看「實體」插銷（pin 指令）與 RECOVERY_ENABLE。
狀態仍照下面的簡化時間表切換（不是韌體的 FSM），真正的判斷邏輯要在實機 HIL 驗證。
"""
import argparse
import asyncio
import math
import random
import struct
import sys
import threading
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ground-station" / "mission-control-center"))
import codec  # noqa: E402
import ws  # noqa: E402
from codec import CMD, CMD_BY_ID, ENUM_ID, PARAM, PARAM_BY_ID, REC, P  # noqa: E402

ST = ENUM_ID["state"]
RES = ENUM_ID["ack_result"]
EV = {e["name"]: e["id"] for e in P["events"]}
ERR = {e["name"]: e["code"] for e in P["errors"]}
BITS = codec.STATUS_BITS
G = 9.80665
HIL_IDS = (REC["HIL_IMU"]["id"], REC["HIL_BARO"]["id"])
GROUND_ALT = 50.0


def rec(name, t, **v):
    """依 protocol.yaml 的欄位編碼一筆 record（不含 list8）。"""
    spec = [{f["name"]: f["type"]} for f in REC[name]["fields"]]
    return codec.frame(REC[name]["id"], t, codec.pack_fields(spec, v))


FAKE_FILES = [("20261208153000.bin", 412345), ("20261209091500.bin", 9876)]   # 假 SD 卡


class Avionics:
    def __init__(self, auto_launch):
        self.t0 = time.monotonic()
        self.params = {p["id"]: p["default"] for p in P["params"]}
        self.last_params = None
        self.state, self.mode = ST["IDLE"], 0
        self.mission = None                     # {auth, password, operators}
        self.header = []                        # HEADER + HEADER_TEXT（重新連線時重送）
        self.pin = False
        self.nogo = self.pyro_done = self.pyro_on = False
        self.confirm = None                     # (code, for_cmd, expire)
        self.serial, self.wsc = set(), set()    # writers；wsc: {writer: is_mcc}
        self.ws_mcc = None
        self.alt, self.vel, self.acc = GROUND_ALT, 0.0, 0.0
        self.max_alt = GROUND_ALT
        self.phase_t = 0.0
        self.auto_launch = auto_launch
        self.vbat = 8100
        self.hil = {}                           # 最後一次注入的欄位（HIL_IMU + HIL_BARO）
        self.dl = None                          # 下載中：(連線, 檔名, offset, 大小)

    # --- 基本 ---
    def ms(self):
        return int((time.monotonic() - self.t0) * 1000)

    def pv(self, name):
        return self.params[PARAM[name]["id"]]

    def logging(self):
        return self.state not in (ST["IDLE"], ST["COMPLETE"]) and (self.pv("LOG_ENABLE") or self.state >= ST["ARMED"])

    def flags(self):
        on = {"LIFTOFF_PIN": self.pin, "LED_LIFTOFF": self.pin, "LED_STATUS": self.ms() // 500 % 2 == 0 and self.state > 0,
              "RECOVERY_OUT": self.pyro_on, "RECOVERY_ENABLE": self.pv("RECOVERY_ENABLE"), "LOGGING": self.logging(),
              "NOGO_LATCHED": self.nogo, "SD_OK": True, "IMU_OK": True, "BARO_OK": True,
              "CAL_DEFAULT": any(self.params[p["id"]] == p["default"] for p in P["params"] if p.get("cal")),
              "PYRO_DONE": self.pyro_done}
        return sum(1 << i for i, b in enumerate(BITS) if on.get(b))

    def send(self, f, to=None):
        """to=None：依 log / wifi 旗標分送；否則只送給該連線。"""
        r = codec.REC_BY_ID[f[1]]
        targets = [to] if to else []
        if to is None:
            log = r["name"] not in ("TLM", "ACK", "FILE_CHUNK")
            if log:
                targets += list(self.serial)
            if r["name"] in ("STATUS", "EVENT", "TLM"):
                targets += list(self.wsc)
            elif r["name"] in ("HEADER", "HEADER_TEXT", "PARAM", "PARAM_DUMP", "TIME_SYNC") and self.ws_mcc:
                targets.append(self.ws_mcc)
        for w in targets:
            try:
                w.write(ws.build(ws.BINARY, f) if w in self.wsc else f)
            except Exception:
                pass

    def emit(self, name, to=None, **v):
        f = rec(name, self.ms(), **v)
        if name in ("HEADER", "HEADER_TEXT"):
            self.header.append(f)
        self.send(f, to)

    def event(self, name, value=0):
        self.emit("EVENT", code=EV[name], value=value)

    def error(self, name):
        self.event("ERROR", ERR[name])

    def set_state(self, s):
        if s == self.state:
            return
        self.state, self.phase_t = s, 0.0
        self.event("STATE_CHANGE", s)
        self.status()

    def status(self, to=None):
        self.emit("STATUS", to, state=self.state, mode=self.mode, flags=self.flags())

    def dump(self, to=None):
        items = sorted(self.params.items())
        for i in range(0, len(items), 50):
            chunk = items[i:i + 50]
            body = bytes([len(chunk)]) + b"".join(struct.pack("<Bi", k, v) for k, v in chunk)
            self.send(codec.frame(REC["PARAM_DUMP"]["id"], self.ms(), body), to)

    def snapshot(self, to):
        for f in self.header:
            self.send(f, to)
        self.dump(to)
        self.status(to)

    def ack(self, to, seq, cmd, res, data=b""):
        self.send(codec.frame(REC["ACK"]["id"], self.ms(), bytes([seq, cmd, res]) + data), to)

    # --- 指令（照 link.h 的順序檢查） ---
    def authorized(self, level, op, pw):
        m = self.mission
        if not m or not m["auth"] or level <= 1:
            return True
        cmdr = op == 0xFF and pw == m["password"]
        return cmdr if level == 3 else cmdr or 1 <= op <= m["operators"]

    def handle_cmd(self, w, f):
        seq, cid, op, pw, conf = struct.unpack_from("<BBBII", f, 7)
        args = f[7 + 11:-2]
        d = CMD_BY_ID.get(cid)
        if w in self.wsc and cid != CMD["HELLO"]["id"] and w is not self.ws_mcc:
            return self.ack(w, seq, cid, RES["DENIED"])
        if not d:
            return self.ack(w, seq, cid, RES["UNKNOWN"])
        if d.get("states") and self.state not in [ST[s] for s in d["states"]]:
            return self.ack(w, seq, cid, RES["BAD_STATE"])
        level, need_conf, p = d["level"], d.get("confirm", False), None
        name = d["name"]
        if name == "SET_PARAM":
            pid, value = struct.unpack_from("<Bi", args)
            p = PARAM_BY_ID.get(pid)
            if not p:
                return self.ack(w, seq, cid, RES["UNKNOWN"])
            level, need_conf = p["level"], p.get("confirm", False)
        if not self.authorized(level, op, pw):
            return self.ack(w, seq, cid, RES["DENIED"])
        if need_conf:
            c = self.confirm
            if not c or c[0] != conf or c[1] != cid or time.monotonic() > c[2]:
                return self.ack(w, seq, cid, RES["BAD_CONFIRM"])
            self.confirm = None
        res, data = RES["OK"], b""
        if name == "HELLO":
            is_mcc = 1
            if w in self.wsc:
                if self.ws_mcc in (None, w):
                    self.ws_mcc = w
                else:
                    is_mcc = 0
                    self.error("MCC_CLAIM_REJECTED")
            self.event("MCC_CLAIM", 2 if w in self.wsc else 1)
            self.ack(w, seq, cid, res, bytes([is_mcc]))
            if is_mcc:
                self.snapshot(w)
            return
        if name == "GET_ALL":
            self.ack(w, seq, cid, res)
            return self.dump(w)
        if name == "SET_PARAM":
            if p.get("lock") and ST["ARMED"] <= self.state <= ST["RECOVERED"]:
                res = RES["LOCKED"]
            elif "min" in p and not p["min"] <= value <= p["max"] or p["type"] == "bool" and value not in (0, 1):
                res = RES["OUT_OF_RANGE"]
            else:
                old = self.params[pid]
                self.params[pid] = value
                self.emit("PARAM", param_id=pid, old=old, new=value, operator=op)
                self.status()
        elif name == "PARAM_DEFAULT":
            self.last_params = dict(self.params)
            for p2 in P["params"]:
                if self.params[p2["id"]] != p2["default"]:
                    self.emit("PARAM", param_id=p2["id"], old=self.params[p2["id"]], new=p2["default"], operator=0xFF)
                    self.params[p2["id"]] = p2["default"]
        elif name == "PARAM_LAST" and self.last_params:
            self.params.update(self.last_params)
            self.dump()
        elif name == "MISSION_NEW":
            unix_ms, utc, purpose, auth, src = struct.unpack_from("<QhBBB", args)
            if src == 0:
                self.params = {p2["id"]: p2["default"] for p2 in P["params"]}
            self.mission = {"auth": auth, "password": pw, "operators": 0}
            self.header = []
            self.t0 = time.monotonic()
            fname = time.strftime("%Y%m%d%H%M%S", time.gmtime(unix_ms / 1000 + utc * 60))
            imu, baro = P["sensors"]["imu"], P["sensors"]["baro"]
            self.emit("HEADER", format_version=P["version"], mission_created=unix_ms, utc_offset_min=utc, purpose=purpose,
                      auth_enabled=auth, acc_fs_g=imu["acc_fs_g"], gyro_fs_dps=imu["gyro_fs_dps"], imu_dlpf_cfg=imu["dlpf_cfg"],
                      baro_ctrl_meas=baro["osrs_t"] << 5 | baro["osrs_p"] << 2 | baro["mode"], baro_config=baro["t_sb"] << 5 | baro["filter"] << 2)
            self.emit("TIME_SYNC", unix_ms=unix_ms)
            self.dump()
            self.event("MISSION_START")
            self.ack(w, seq, cid, res, bytes([14]) + fname.encode())
            self.nogo = self.pyro_done = False
            return self.set_state(ST["STANDBY"])
        elif name == "MISSION_INFO":
            if not self.mission:
                res = RES["BAD_STATE"]
            else:
                field, role, n = args[0], args[1], args[2]
                self.emit("HEADER_TEXT", field=field, role=role, text=args[3:3 + n].decode("utf-8", "replace"))
                if field == ENUM_ID["text_field"]["OPERATOR"]:
                    self.mission["operators"] += 1
        elif name == "MISSION_END":
            self.set_state(ST["COMPLETE"])
            self.event("MISSION_END", 7)
            self.mission = None
        elif name == "TIME_SYNC":
            self.emit("TIME_SYNC", unix_ms=struct.unpack_from("<Q", args)[0])
        elif name == "ARM":
            self.nogo = False
            self.event("GROUND_ZERO", int(self.sample()["pressure"] / 256))
            self.ack(w, seq, cid, res)
            return self.set_state(ST["ARMED"])
        elif name in ("DISARM", "NOGO"):
            self.nogo = name == "NOGO"
            self.event("NOGO", 0 if self.nogo else 1)
            self.ack(w, seq, cid, res)
            return self.set_state(ST["STANDBY"])
        elif name == "TEST_FIRE":
            if not self.pin:
                res = RES["SAFETY"]
            else:
                self.fire("TEST_FIRE")
        elif name == "REQUEST_CONFIRM":
            code = random.randint(100000, 999999)
            self.confirm = (code, args[0] if args else 0, time.monotonic() + 30)
            data = struct.pack("<I", code)
        elif name == "FILE_LIST":
            data = bytes([len(FAKE_FILES)]) + b"".join(struct.pack("<IB", s, len(n)) + n.encode() for n, s in FAKE_FILES)
        elif name == "CAL_GYRO":
            asyncio.get_running_loop().call_later(1.0, lambda: self.ack(w, seq, cid, RES["OK"], struct.pack("<hhh", 12, -8, 3)))
            return
        elif name == "CAL_ACC_SAMPLE":   # 朝上那一軸 ≈ ±1 g（含一點偏移與比例誤差）
            face = args[0] if args else 4
            a = [30, -25, 40]
            a[face // 2] += (2080 if face % 2 == 0 else -2010)
            asyncio.get_running_loop().call_later(1.0, lambda: self.ack(w, seq, cid, RES["OK"], struct.pack("<hhh", *a)))
            return
        elif name == "FILE_GET":   # 假檔案：依檔名大小送假內容
            offset, n = struct.unpack_from("<IB", args)
            fname = args[5:5 + n].decode()
            size = dict(FAKE_FILES).get(fname)
            if size is None:
                res = RES["UNKNOWN"]
            else:
                data = struct.pack("<I", size)
                self.dl = (w, fname, offset, size)
                asyncio.get_running_loop().call_later(0.05, self.file_step)
        elif name == "FILE_STOP":
            self.dl = None
        elif name == "CAL_VBAT_SAMPLE":
            data = struct.pack("<HH", 2580, self.vbat)
        elif name in ("REBOOT", "SLEEP", "SLEEP_TIMED"):
            self.ack(w, seq, cid, res)
            return self.reboot()
        elif name == "HIL_START":
            self.mode = 1
            self.event("HIL_START")
        elif name == "HIL_STOP":
            self.mode = 0
            self.event("HIL_STOP")
            if ST["ARMED"] <= self.state <= ST["RECOVERED"]:
                self.ack(w, seq, cid, res)
                return self.set_state(ST["STANDBY"])
        self.ack(w, seq, cid, res, data)

    def file_step(self):
        """每 10 ms 送 4 段 FILE_CHUNK（240 bytes）；長度 0 = 結束。"""
        if not self.dl:
            return
        w, fname, off, size = self.dl
        for _ in range(4):
            n = min(240, size - off)
            body = struct.pack("<I", off) + bytes((off + i) & 0xFF for i in range(n))
            self.send(codec.frame(REC["FILE_CHUNK"]["id"], self.ms(), body), w)
            off += n
            if n == 0:
                self.dl = None
                return
        self.dl = (w, fname, off, size)
        asyncio.get_running_loop().call_later(0.01, self.file_step)

    def fire(self, ev):
        self.pyro_on = True
        self.event(ev, self.pv("PYRO_FIRE_MS"))
        self.status()

        def off():
            self.pyro_on = False
            self.status()
        asyncio.get_running_loop().call_later(self.pv("PYRO_FIRE_MS") / 1000, off)

    def reboot(self):
        self.t0 = time.monotonic() - self.ms() / 1000   # 任務時間延續
        self.event("BOOT", 3)
        if self.state not in (ST["STANDBY"], ST["IDLE"]):
            self.set_state(ST["STANDBY"] if self.mission else ST["IDLE"])

    def hil_rec(self, f):
        """HIL_IMU / HIL_BARO → 記下注入值；ARMED 時注入加速度大小超過 LAUNCH_ACC_MG = 發射（簡化，不計持續時間）。"""
        r = codec.decode(f)
        self.hil.update({k: v for k, v in r.items() if k not in ("type", "t")})
        if self.mode == 1 and self.state == ST["ARMED"] and "ax" in r:
            mg = math.sqrt(sum(r[k] ** 2 for k in ("ax", "ay", "az"))) / P["sensors"]["imu"]["acc_lsb_per_g"] * 1000
            if mg > self.pv("LAUNCH_ACC_MG"):
                self.launch(hil=True)

    # --- 飛行模擬（垂直一維，忽略阻力） ---
    def launch(self, hil=False):
        if self.state != ST["ARMED"]:
            return print("只有 ARMED 才能發射（目前", codec.ENUM["state"][self.state]["name"], "）")
        if not hil:
            self.pin = True
        self.set_state(ST["BOOST"])

    def physics(self, dt):
        s = self.state
        self.phase_t += dt
        thrust = 0.0
        if s == ST["BOOST"]:
            thrust = 8 * G
            if self.phase_t > 1.5:
                self.set_state(ST["COAST"])
        elif s == ST["COAST"] and self.vel <= 0:
            self.set_state(ST["APOGEE"])
            self.event("APOGEE_ALT", int((self.max_alt - GROUND_ALT) * 100))
            mask = (0 if self.pin else 1) | (0 if self.pv("RECOVERY_ENABLE") else 2)
            self.pyro_done = True
            if mask:
                self.event("RECOVERY_WOULD_FIRE", mask)
            else:
                self.fire("RECOVERY_FIRE")
        elif s == ST["APOGEE"] and self.phase_t > 0.3:
            self.set_state(ST["DESCENT_FREEFALL"])
        elif s == ST["DESCENT_FREEFALL"] and self.phase_t > 1.0:
            self.set_state(ST["DESCENT_CHUTE"])
        elif s == ST["DESCENT_CHUTE"] and self.alt <= GROUND_ALT:
            self.alt, self.vel = GROUND_ALT, 0.0
            self.set_state(ST["LANDED"])
        if ST["BOOST"] <= s <= ST["DESCENT_FREEFALL"]:
            self.acc = thrust - G
            self.vel += self.acc * dt
        elif s == ST["DESCENT_CHUTE"]:
            self.vel += (-8 - self.vel) * min(1, 3 * dt)
            self.acc = 0
        else:
            self.vel = self.acc = 0
        self.alt += self.vel * dt
        self.max_alt = max(self.max_alt, self.alt)

    def sample(self):
        if self.mode == 1 and "pressure" in self.hil:   # HIL：回傳注入值（同韌體 readImu / readBaro）
            return {k: self.hil.get(k, 0) for k in ("ax", "ay", "az", "gx", "gy", "gz", "pressure", "temperature")}
        spec = (self.acc + G) / G if self.state not in (ST["COAST"], ST["APOGEE"], ST["DESCENT_FREEFALL"]) else 0.0
        if self.state == ST["DESCENT_CHUTE"]:
            spec = 1.0
        n = lambda s: random.gauss(0, s)  # noqa: E731
        lsb = P["sensors"]["imu"]["acc_lsb_per_g"]
        qnh = self.pv("QNH") * 10
        pa = qnh * (1 - self.alt / 44330) ** 5.255 + n(3)
        return {"ax": int(n(10)), "ay": int(spec * lsb + n(10)), "az": int(n(10)),
                "gx": int(n(5)), "gy": int(n(5) + (300 if self.state == ST["BOOST"] else 0)), "gz": int(n(5)),
                "pressure": int(pa * 256), "temperature": int(2500 + n(5))}

    async def run(self):
        self.event("BOOT", 1)
        next_sensor = next_power = next_status = next_tlm = 0.0
        armed_at = None
        while True:
            await asyncio.sleep(0.01)
            now = time.monotonic()
            self.physics(0.01)
            if self.auto_launch and self.state == ST["ARMED"]:
                armed_at = armed_at or now
                if now - armed_at > self.auto_launch:
                    self.launch()
            else:
                armed_at = None
            flight = ST["BOOST"] <= self.state <= ST["DESCENT_CHUTE"]
            if now >= next_sensor and self.state != ST["COMPLETE"]:
                next_sensor = now + (1 / 50 if flight or self.state == ST["ARMED"] else 1 / self.pv("BARO_HZ_GROUND"))
                f = rec("SENSOR", self.ms(), **self.sample())
                for w in (self.serial if not self.logging() else ()):   # 未記錄：只送 serial（同 fsm.h logStep）
                    w.write(f)
                if self.logging():
                    self.send(f)
            if now >= next_power:
                next_power = now + 1
                self.vbat = max(6500, self.vbat - 1)
                self.emit("POWER", vbat=self.vbat)
            if now >= next_status:
                next_status = now + 1
                self.status()
            hz = {ST["STANDBY"]: self.pv("TLM_HZ_GROUND") if self.logging() else 0, ST["ARMED"]: self.pv("TLM_HZ_ARMED"),
                  ST["LANDED"]: 1, ST["RECOVERED"]: 1}.get(self.state, self.pv("TLM_HZ_FLIGHT") if flight else 0)
            if hz and self.wsc and now >= next_tlm:
                next_tlm = now + 1 / hz
                self.emit("TLM", **self.sample(), vbat=self.vbat, state=self.state, flags=self.flags())

    def stdin(self, line, loop):
        cmd, _, arg = line.strip().partition(" ")
        if cmd == "launch":
            self.launch()
        elif cmd == "pin":
            self.pin = not self.pin
            print("離架插銷：", "已拔出" if self.pin else "插著")
            self.status()
        elif cmd == "pickup" and self.state == ST["LANDED"]:
            self.set_state(ST["RECOVERED"])
        elif cmd == "err" and arg.upper() in ERR:
            self.error(arg.upper())
        elif cmd == "reboot":
            self.reboot()
        else:
            print("指令：launch、pin、pickup、err <名稱>（例如 err VBAT_LOW）、reboot")


async def main():
    ap = argparse.ArgumentParser(description="假航電（暫時性工具，SIL 完成後刪除）")
    ap.add_argument("--port", type=int, default=7000, help="模擬 serial 的 TCP port（MCC：--serial socket://127.0.0.1:7000）")
    ap.add_argument("--ws-port", type=int, default=8081, help="模擬 WiFi WebSocket 的 port")
    ap.add_argument("--auto-launch", type=float, default=0, help="ARM 之後幾秒自動發射（0 = 手動輸入 launch）")
    a = ap.parse_args()
    av = Avionics(a.auto_launch)
    loop = asyncio.get_running_loop()

    async def serial_client(r, w):
        av.serial.add(w)
        print("serial 用戶端已連線")
        parser = codec.Parser()
        try:
            while data := await r.read(4096):
                for f in parser.feed(data):
                    if f[1] == REC["CMD"]["id"]:
                        av.handle_cmd(w, f)
                    elif f[1] in HIL_IDS:
                        av.hil_rec(f)
        except (ConnectionError, OSError):
            pass
        av.serial.discard(w)
        print("serial 用戶端已離線")

    async def ws_client(r, w):
        try:
            head = (await r.readuntil(b"\r\n\r\n")).decode("latin-1").split("\r\n")
            headers = {h.split(":", 1)[0].strip().lower(): h.split(":", 1)[1].strip() for h in head[1:] if ":" in h}
            await ws.server_handshake(w, headers)
        except (asyncio.IncompleteReadError, KeyError, ConnectionError):
            return w.close()
        av.wsc.add(w)
        print("WiFi 用戶端已連線")
        parser = codec.Parser()
        try:
            while True:
                op, data = await ws.read(r)
                if op == ws.CLOSE:
                    break
                for f in parser.feed(data):
                    if f[1] == REC["CMD"]["id"]:
                        av.handle_cmd(w, f)
                    elif f[1] in HIL_IDS:
                        av.hil_rec(f)
        except (asyncio.IncompleteReadError, ConnectionError, OSError):
            pass
        av.wsc.discard(w)
        if av.ws_mcc is w:
            av.ws_mcc = None
        print("WiFi 用戶端已離線")

    await asyncio.start_server(serial_client, "127.0.0.1", a.port)
    await asyncio.start_server(ws_client, "127.0.0.1", a.ws_port)
    print(f"假航電：serial = socket://127.0.0.1:{a.port}　WiFi = 127.0.0.1:{a.ws_port}")
    print("輸入 help 查看模擬指令（launch / pin / pickup / err / reboot）")
    threading.Thread(target=lambda: [loop.call_soon_threadsafe(av.stdin, l, loop) for l in sys.stdin], daemon=True).start()
    await av.run()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
