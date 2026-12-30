"""SIL（軟體迴路模擬）：在電腦上執行航電的飛行邏輯，取代實體航電。

和 HIL 用同一條路：地面站的 HIL 播放器（hil.py）送 HIL_IMU / HIL_BARO，這裡收到後當作感測器讀值，
其餘照韌體的流程跑：導航估計、狀態機、點火決定、SD 記錄（存在記憶體）、STATUS / POWER / EVENT、指令與 ACK、
下載（FILE_GET）與 MISSION_DONE。MCC 把它當成一條 serial 連線（link 名稱 SIL）。

對照：firmware/fsm.h（導航、狀態機、記錄）、pyro.h（點火規則）、link.h（指令）、mission.h、logger.h。
韌體改了飛行邏輯時，這裡要一起改（docs/design/05-mission-control-center.md §9.1、02-fsm.md）。
點火只是事件與旗標，沒有實際輸出；SIL 任務 = HIL 模式：不看實體插銷，只看 RECOVERY_ENABLE。
"""
import math
import queue
import struct
import threading
import time
import zlib

import codec
from codec import CMD_BY_ID, ENUM_ID, PARAM, PARAM_BY_ID, P, REC

DEVICE_NAME = "SIL"
ST = ENUM_ID["state"]
RES = ENUM_ID["ack_result"]
EV = {e["name"]: e["id"] for e in P["events"]}
ERR = {e["name"]: e["code"] for e in P["errors"]}
BITS = codec.STATUS_BITS
IMU = P["sensors"]["imu"]
VBAT_MV = 8000
STILL_TIME_MS, STILL_GYRO_LSB, RECOVERED_HOLD_MS, CHUTE_HOLD_MS = 2000, 100, 200, 300   # 同 config.h
PRETRIG_SLOTS = 512
FLIGHT = range(ST["BOOST"], ST["DESCENT_CHUTE"] + 1)


def rec(name, t, **v):
    spec = [{f["name"]: f["type"]} for f in REC[name]["fields"] if f["type"] not in ("bytes", "list8")]
    return codec.frame(REC[name]["id"], t, codec.pack_fields(spec, v))


class SilDevice:
    """虛擬航電。send() 可以從任何執行緒呼叫；輸出經 out(bytes) 回到 MCC。"""

    def __init__(self, out):
        self.out = out
        self.rx = queue.Queue()
        self.parser = codec.Parser()
        self.params = {p["id"]: p["default"] for p in P["params"]}
        self.state, self.mode = ST["IDLE"], 1          # 永遠是 HIL 模式（感測器來自注入）
        self.mission = None                            # {name, password, purpose, complete}
        self.sd = bytearray()                          # 任務檔（記憶體中的 SD 卡）
        self.history = []                              # 裝置紀錄（history.jsonl 的每一行）
        self.hdr = []
        self.t_base, self.t_ref = 0, time.perf_counter()
        self.synced = False
        self.sample = {"ax": 0, "ay": IMU["acc_lsb_per_g"], "az": 0, "gx": 0, "gy": 0, "gz": 0,
                       "pressure": 0, "temperature": 2500}   # pressure 0 = 尚未注入（同 readBaro 回 false）
        self.nav = dict(axial=1000.0, mag=1000.0, p=0.0, pg=0.0, alt=0.0, alt_max=0.0, vel=0.0, tb=0, init=False)
        self.t_state = self.t_boost = self.t_hold = self.t_landed = self.t_touch = 0
        self.t_hold_alt = 0
        self.land_ref = 0.0
        self.median = codec.Median5()
        self.still, self.win, self.gbuf = False, None, []
        self.nogo = self.pyro_done = self.pyro_on = False
        self.pyro_off_at = 0
        self.logging = False
        self.pre = []                                  # 發射前環形緩衝（frame）
        self.dl = None                                 # [offset]
        self.stat = None
        self.dirty = True
        self.next_status = self.next_power = 0
        self.running = True
        threading.Thread(target=self._run, daemon=True).start()

    # --- 時間與輸出 ---
    def ms(self):
        return int(self.t_base + (time.perf_counter() - self.t_ref) * 1000) & 0xFFFFFFFF

    def now(self):
        return int(time.perf_counter() * 1000)

    def pv(self, name):
        return self.params[PARAM[name]["id"]]

    def emit(self, name, sd=True, ser=True, **v):
        f = rec(name, self.ms(), **v)
        self.frame(f, sd, ser)
        return f

    def frame(self, f, sd=True, ser=True):
        if sd and self.mission and not self.mission["complete"] and f[1] in LOGGED:
            self.sd += f
        if ser:
            self.out(f)

    def event(self, name, value=0):
        self.emit("EVENT", code=EV[name], value=value)

    def error(self, name):
        self.event("ERROR", ERR[name])

    def ack(self, seq, cid, res, data=b""):
        self.out(codec.frame(REC["ACK"]["id"], self.ms(), bytes([seq, cid, res]) + data))

    def flags(self):
        on = {"LIFTOFF_PIN": False, "RECOVERY_OUT": self.pyro_on, "RECOVERY_ENABLE": self.pv("RECOVERY_ENABLE"),
              "LOGGING": self.logging, "NOGO_LATCHED": self.nogo, "SD_OK": True, "IMU_OK": True, "BARO_OK": True,
              "CAL_DEFAULT": any(self.params[p["id"]] == p["default"] for p in P["params"]
                                 if p.get("cal") and not p["name"].startswith(("ACC_", "VBAT_"))),   # HIL 模式不看加速度計校準（params.h）；SIL 沒有電池
              "PYRO_DONE": self.pyro_done, "LED_STATUS": self.state > 0}
        return sum(1 << i for i, b in enumerate(BITS) if b and on.get(b))

    def dump(self, sd=True):
        items = sorted(self.params.items())
        for i in range(0, len(items), 50):
            chunk = items[i:i + 50]
            body = bytes([len(chunk)]) + b"".join(struct.pack("<Bi", k, v) for k, v in chunk)
            self.frame(codec.frame(REC["PARAM_DUMP"]["id"], self.ms(), body), sd)

    # --- 從 MCC 收到的 bytes（任何執行緒） ---
    def send(self, data):
        self.rx.put(bytes(data))

    def close(self):
        self.running = False

    # --- 主迴圈（同韌體 flightTask：依狀態的 IMU 取樣率執行） ---
    def _run(self):
        self.event("BOOT", 1)
        nxt = time.perf_counter()
        next_baro = 0
        while self.running:
            imu_hz, baro_hz = self.rates()
            nxt += 1 / imu_hz
            d = nxt - time.perf_counter()
            if d > 0:
                time.sleep(d)
            else:
                nxt = time.perf_counter()
            while not self.rx.empty():
                for f in self.parser.feed(self.rx.get()):
                    self.on_frame(f)
            now = self.now()
            if self.pyro_on and now >= self.pyro_off_at:
                self.pyro_on = False
                self.dirty = True
            if self.state != ST["COMPLETE"]:
                s = self.sample
                self.nav_imu(s, 1 / imu_hz)
                self.still_step(s, now)
                if now >= next_baro and s["pressure"]:
                    next_baro = now + 1000 // baro_hz
                    self.nav_baro(s, now)
                    self.log_step(s, now)
            self.fsm_step(now)
            self.file_step()
            if now >= self.next_power:
                self.next_power = now + 1000
                self.emit("POWER", vbat=VBAT_MV)
            if self.dirty or now >= self.next_status:
                self.next_status = now + 1000
                self.dirty = False
                self.emit("STATUS", state=self.state, mode=self.mode, flags=self.flags())

    def rates(self):
        st = self.state
        if st == ST["ARMED"]:
            imu, baro = self.pv("IMU_HZ_ARMED"), self.pv("BARO_HZ_ARMED")
        elif st in FLIGHT:
            imu, baro = self.pv("IMU_HZ_FLIGHT"), self.pv("BARO_HZ_FLIGHT")
        else:
            imu, baro = self.pv("IMU_HZ_GROUND"), self.pv("BARO_HZ_GROUND")
        return imu, min(baro, imu)

    # --- 導航（fsm.h navImu / navBaro） ---
    def alt_of(self, pa):
        return 44330 * (1 - (pa / (self.pv("QNH") * 10)) ** 0.190295)

    def nav_imu(self, s, dt):
        mg = [s[k] * 1000 / IMU["acc_lsb_per_g"] for k in ("ax", "ay", "az")]   # HIL 模式不套用加速度計校準（fsm.h accMg）
        up = self.pv("IMU_AXIS_UP")
        ax = -mg[up // 2] if up & 1 else mg[up // 2]
        n = self.nav
        n["axial"] += self.pv("ACC_FILTER_ALPHA") / 256 * (ax - n["axial"])
        n["mag"] = math.sqrt(sum(v * v for v in mg))
        if 0 < dt < 0.5:
            n["vel"] += (n["axial"] - 1000) * 9.80665e-3 * dt

    def nav_baro(self, s, now):
        n = self.nav
        p = self.median(s["pressure"] / 256, not n["init"])         # 剔除氣壓突波（fsm.h baroMedian）
        if not n["init"]:
            n["p"], n["tb"], n["init"] = p, now, True
            if n["pg"] <= 0:
                n["pg"] = p
        n["p"] += self.pv("BARO_FILTER_ALPHA") / 256 * (p - n["p"])
        if self.state <= ST["ARMED"] and self.still:
            n["pg"] += 0.01 * (n["p"] - n["pg"])
        alt = self.alt_of(n["p"]) - self.alt_of(n["pg"])
        dt = (now - n["tb"]) / 1000
        n["tb"] = now
        if dt > 0:
            k = self.pv("VEL_FUSION_ALPHA") / 256
            n["vel"] = k * n["vel"] + (1 - k) * (alt - n["alt"]) / dt
        n["alt"] = alt
        if self.state >= ST["BOOST"] and alt > n["alt_max"]:
            n["alt_max"] = alt

    def still_step(self, s, now):
        g = [s["gx"], s["gy"], s["gz"]]
        ga = g + [s["ax"], s["ay"], s["az"]]                          # 峰對峰變動：陀螺儀 3 軸＋加速度計 3 軸（fsm.h Window）
        self.gbuf = (self.gbuf + [g])[-200:]                        # 最近約 1 s（CAL_GYRO 取平均）
        if self.state > ST["ARMED"] or self.win is None:
            self.still = self.still and self.state <= ST["ARMED"]
            self.win = (now, ga, ga, g, 1)
            return
        t0, mn, mx, sm, n = self.win
        mn, mx = [min(a, b) for a, b in zip(mn, ga)], [max(a, b) for a, b in zip(mx, ga)]
        sm, n = [a + b for a, b in zip(sm, g)], n + 1
        tol = [STILL_GYRO_LSB] * 3 + [self.pv("STILL_ACC_TOL_MG") * IMU["acc_lsb_per_g"] // 1000] * 3
        if any(b - a > t for a, b, t in zip(mn, mx, tol)):
            self.still, self.win = False, (now, ga, ga, g, 1)
        elif now - t0 >= STILL_TIME_MS:
            self.still, self.win = True, (now, ga, ga, g, 1)
            b = [max(-511, min(511, int(v / n))) for v in sm]         # 靜止就更新陀螺儀零點（fsm.h stillStep）
            if self.state != ST["ARMED"] and any(abs(v - self.pv(f"GYRO_BIAS_{a}")) >= 2 for v, a in zip(b, "XYZ")):
                self.set_gyro_bias(b)
        else:
            self.win = (t0, mn, mx, sm, n)

    def set_gyro_bias(self, b):
        for v, a in zip(b, "XYZ"):
            pid, v = PARAM[f"GYRO_BIAS_{a}"]["id"], max(-511, min(511, v))
            if self.params[pid] != v:                                 # 同 paramSet：有變才送 PARAM
                self.emit("PARAM", param_id=pid, old=self.params[pid], new=v)
                self.params[pid] = v
        self.dirty = True
        self.event("GYRO_BIAS", sum((v & 0x3FF) << (10 * i) for i, v in enumerate(b)))

    # --- 狀態機（fsm.h setState / fsmStep） ---
    def held(self, cond, now, ms, key="t_hold"):   # key：同一狀態有兩個條件時各用一個計時起點（fsm.h held 的 t）
        if not cond:
            setattr(self, key, 0)
            return False
        if not getattr(self, key):
            setattr(self, key, now)
        return now - getattr(self, key) >= ms

    def set_state(self, s):
        if s == self.state:
            return
        now, n = self.now(), self.nav
        self.state, self.t_state, self.t_hold, self.t_hold_alt = s, now, 0, 0
        self.event("STATE_CHANGE", s)
        if s == ST["ARMED"]:
            self.pre, self.pyro_done, self.nogo = [], False, False
            self.event("GROUND_ZERO", int(n["pg"]))
        elif s == ST["BOOST"]:
            self.t_boost, n["alt_max"] = now, n["alt"]
            cutoff = self.ms() - self.pv("PRETRIGGER_MS") - self.pv("LAUNCH_HOLD_MS")
            for f in self.pre:
                if struct.unpack_from("<I", f, 3)[0] >= cutoff:
                    self.frame(f, ser=False)
            self.pre = []
        elif s == ST["APOGEE"]:
            self.event("APOGEE_ALT", int(n["alt_max"] * 100))
        elif s in (ST["DESCENT_FREEFALL"], ST["DESCENT_CHUTE"]):
            self.land_ref, self.t_landed = n["alt"], now
        elif s == ST["LANDED"]:
            self.t_touch = now
        elif s == ST["COMPLETE"]:
            self.emit("POWER", vbat=VBAT_MV)
            self.mission["complete"] = True
            self.stat = (len(self.sd), zlib.crc32(self.sd))
            self.event("MISSION_END", 7)
        self.dirty = True

    def backup(self, now):
        if not self.pv("BACKUP_TIMER_ENABLE") or now - self.t_boost < self.pv("APOGEE_PREDICT_MS") + self.pv("BACKUP_DELAY_MS"):
            return False
        self.event("BACKUP_TIMER", now - self.t_boost)
        self.error("BACKUP_TIMER_FIRED")
        self.set_state(ST["APOGEE"])
        return True

    def fsm_step(self, now):
        n, st, pv = self.nav, self.state, self.pv
        drop, sink = (n["alt_max"] - n["alt"]) * 100, -n["vel"] * 100
        if st in (ST["IDLE"], ST["STANDBY"]):
            if self.held(n["axial"] > pv("LAUNCH_ACC_MG"), now, pv("LAUNCH_HOLD_MS")):
                self.error("UNEXPECTED_BOOST")
        elif st == ST["ARMED"]:   # 加速度發射判定；氣壓高度備援（LAUNCH_ALT_CM = 0 關閉）
            if self.held(n["axial"] > pv("LAUNCH_ACC_MG"), now, pv("LAUNCH_HOLD_MS")):
                self.set_state(ST["BOOST"])
            elif pv("LAUNCH_ALT_CM") and self.held(n["alt"] * 100 > pv("LAUNCH_ALT_CM"), now, pv("LAUNCH_HOLD_MS"), "t_hold_alt"):
                self.event("LAUNCH_BARO", int(n["alt"] * 100))
                self.set_state(ST["BOOST"])
        elif st == ST["BOOST"]:
            if not self.backup(now) and self.held(n["axial"] < pv("BURNOUT_ACC_MG"), now, pv("BURNOUT_HOLD_MS")):
                self.set_state(ST["COAST"])   # fsm.h 另有 IMU 故障時的出口，只用於實測（LIVE），SIL 沒有實體 IMU
        elif st == ST["COAST"]:
            if not self.backup(now) and now - self.t_boost >= pv("APOGEE_LOCKOUT_MS") and \
                    self.held(drop > pv("APOGEE_DROP_CM"), now, pv("APOGEE_HOLD_MS")):
                self.set_state(ST["APOGEE"])
        elif st == ST["APOGEE"]:
            if not self.pyro_done and now - self.t_state >= pv("PYRO_DELAY_MS"):
                self.pyro_flight()
            if self.pyro_done and drop > pv("DESCENT_CONFIRM_CM"):
                self.set_state(ST["DESCENT_CHUTE"] if sink < pv("CHUTE_SPEED_CMS") else ST["DESCENT_FREEFALL"])
        elif st in (ST["DESCENT_FREEFALL"], ST["DESCENT_CHUTE"]):
            # 自由落體 → 開傘只走一次，需持續 CHUTE_HOLD_MS（fsm.h）
            if st == ST["DESCENT_FREEFALL"] and self.held(sink < pv("CHUTE_SPEED_CMS") - pv("CHUTE_HYST_CMS"), now, CHUTE_HOLD_MS):
                return self.set_state(ST["DESCENT_CHUTE"])
            if abs(n["alt"] - self.land_ref) * 100 > pv("LANDED_ALT_CM") or abs(n["mag"] - 1000) > pv("LANDED_ACC_TOL_MG"):
                self.land_ref, self.t_landed = n["alt"], now
            elif now - self.t_landed >= pv("LANDED_HOLD_MS"):
                self.set_state(ST["LANDED"])
        elif st == ST["LANDED"]:
            if self.held(abs(n["mag"] - 1000) > pv("RECOVERED_ACC_MG"), now, RECOVERED_HOLD_MS):
                self.set_state(ST["RECOVERED"])

    def pyro_flight(self):
        """pyro.h pyroFlight：HIL / SIL 不看實體插銷，只看 RECOVERY_ENABLE。"""
        self.pyro_done = True
        if not self.pv("RECOVERY_ENABLE"):
            return self.event("RECOVERY_WOULD_FIRE", 2)
        self.pyro_on, self.pyro_off_at = True, self.now() + self.pv("PYRO_FIRE_MS")
        self.event("RECOVERY_FIRE", self.pv("PYRO_FIRE_MS"))

    def log_step(self, s, now):
        st = self.state
        self.logging = st in FLIGHT or (st == ST["LANDED"] and now - self.t_touch < self.pv("POSTLAND_LOG_MS"))
        f = rec("SENSOR", self.ms(), **s)
        if self.logging:
            return self.frame(f)
        if st == ST["ARMED"]:
            self.pre = (self.pre + [f])[-PRETRIG_SLOTS:]
        self.out(f)

    # --- 指令（link.h handleCmd 的檢查順序） ---
    def on_frame(self, f):
        if f[1] == REC["HIL_IMU"]["id"] or f[1] == REC["HIL_BARO"]["id"]:
            r = codec.decode(f)
            self.sample.update({k: v for k, v in r.items() if k in self.sample})
        elif f[1] == REC["CMD"]["id"]:
            self.on_cmd(f)

    def on_cmd(self, f):
        seq, cid, pw = struct.unpack_from("<BBI", f, 7)
        args = f[13:-2]
        d = CMD_BY_ID.get(cid)
        if not d:
            return self.ack(seq, cid, RES["UNKNOWN"])
        if d.get("states") and self.state not in [ST[s] for s in d["states"]]:
            return self.ack(seq, cid, RES["BAD_STATE"])
        name, need_pw, p = d["name"], d.get("password", False), None
        if name == "SET_PARAM":
            pid, value = struct.unpack_from("<Bi", args)
            p = PARAM_BY_ID.get(pid)
            if not p:
                return self.ack(seq, cid, RES["UNKNOWN"])
            need_pw = p.get("password", False)
        if need_pw and self.mission and pw != self.mission["password"]:
            return self.ack(seq, cid, RES["DENIED"])
        res, data = RES["OK"], b""
        if name == "HELLO":
            unix_ms = struct.unpack_from("<Q", args, 2)[0] if len(args) >= 10 else 0
            if unix_ms and not self.synced:
                self.emit("TIME_SYNC", unix_ms=unix_ms)
                self.synced = True
            m = self.mission or {}
            mn = next((h["text"] for h in m.get("texts", []) if h["field"] == 0), "").encode()[:64]
            dev = DEVICE_NAME.encode()
            data = struct.pack("<BHBBQ", 1, P["version"], self.state, m.get("purpose", 0), m.get("created", 0)) + \
                bytes([len(dev)]) + dev + bytes([len(mn)]) + mn
            self.ack(seq, cid, res, data)
            for h in self.hdr:
                self.out(h)
            self.dump(sd=False)
            self.dirty = True
            return
        if name == "GET_ALL":
            self.ack(seq, cid, res)
            return self.dump(sd=False)
        if name == "SET_PARAM":
            if p.get("lock") and ST["ARMED"] <= self.state <= ST["RECOVERED"]:
                res = RES["LOCKED"]
            elif not p["min"] <= value <= p["max"]:
                res = RES["OUT_OF_RANGE"]
            elif self.params[pid] != value:
                self.emit("PARAM", param_id=pid, old=self.params[pid], new=value)
                self.params[pid] = value
                self.dirty = True
        elif name == "PARAM_DEFAULT":
            for q in P["params"]:
                if self.params[q["id"]] != q["default"]:
                    self.emit("PARAM", param_id=q["id"], old=self.params[q["id"]], new=q["default"])
                    self.params[q["id"]] = q["default"]
        elif name == "MISSION_NEW":
            unix_ms, utc, purpose, src = struct.unpack_from("<QhBB", args)
            if not pw or purpose not in codec.ENUM["purpose"]:
                return self.ack(seq, cid, RES["OUT_OF_RANGE"])
            if src == 0:
                self.params = {q["id"]: q["default"] for q in P["params"]}
            fname = time.strftime("%Y%m%d%H%M%S", time.gmtime(unix_ms / 1000 + utc * 60))
            self.mission = {"name": fname, "password": pw, "purpose": purpose, "created": unix_ms, "complete": False, "texts": []}
            self.sd, self.hdr, self.stat = bytearray(), [], None
            self.t_base, self.t_ref = 0, time.perf_counter()
            imu, baro = P["sensors"]["imu"], P["sensors"]["baro"]
            h = self.emit("HEADER", format_version=P["version"], mission_created=unix_ms, utc_offset_min=utc, purpose=purpose,
                          acc_fs_g=imu["acc_fs_g"], gyro_fs_dps=imu["gyro_fs_dps"], imu_dlpf_cfg=imu["dlpf_cfg"],
                          baro_ctrl_meas=baro["osrs_t"] << 5 | baro["osrs_p"] << 2 | baro["mode"],
                          baro_config=baro["t_sb"] << 5 | baro["filter"] << 2)
            self.hdr.append(h)
            self.text(5, DEVICE_NAME)
            self.emit("TIME_SYNC", unix_ms=unix_ms)
            self.synced = True
            self.dump()
            self.event("MISSION_START")
            self.event("HIL_START")
            self.sample["pressure"] = 0                             # 同 mission.h：清掉上一次的注入值，地面氣壓用這次的第一筆
            self.nav.update(p=0.0, pg=0.0, init=False)
            fn = fname.encode()
            self.ack(seq, cid, res, bytes([len(fn)]) + fn)
            return self.set_state(ST["STANDBY"])
        elif name == "MISSION_INFO":
            if not self.mission or args[0] not in codec.ENUM["text_field"]:
                res = RES["BAD_STATE"] if not self.mission else RES["OUT_OF_RANGE"]
            else:
                self.text(args[0], args[2:2 + args[1]].decode("utf-8", "replace"))
        elif name == "MISSION_PASSWORD":
            if not self.mission or not pw:
                res = RES["BAD_STATE"] if not self.mission else RES["OUT_OF_RANGE"]
            else:
                self.mission["password"] = pw
                self.event("PASSWORD_CHANGED")
        elif name == "MISSION_END":
            self.ack(seq, cid, res)
            return self.set_state(ST["COMPLETE"])
        elif name == "MISSION_DONE":
            size, crc = struct.unpack_from("<II", args)
            if (size, crc) != self.stat:
                res = RES["MISMATCH"]
            else:
                self.history.append({"mission": self.mission["name"], "size": len(self.sd)})
                self.event("MISSION_DONE", 0)
                self.mission, self.dl = None, None
                self.ack(seq, cid, res)
                return self.set_state(ST["IDLE"])
        elif name == "ARM":
            self.ack(seq, cid, res)
            return self.set_state(ST["ARMED"])
        elif name in ("DISARM", "NOGO"):
            self.nogo = name == "NOGO"
            self.event("NOGO", 0 if self.nogo else 1)
            self.ack(seq, cid, res)
            return self.set_state(ST["STANDBY"])
        elif name == "TEST_FIRE":
            res = RES["SAFETY"]   # 測試點火需要實體插銷，SIL 沒有
        elif name == "FILE_LIST":
            files = [(self.mission["name"] + ".bin", len(self.sd))] if self.mission else []
            data = bytes([len(files)]) + b"".join(struct.pack("<IB", s, len(n)) + n.encode() for n, s in files)
        elif name == "FILE_GET":
            offset, n = struct.unpack_from("<IB", args)
            if not self.mission or args[5:5 + n].decode() != self.mission["name"] + ".bin":
                res = RES["UNKNOWN"]
            else:
                data, self.dl = struct.pack("<I", len(self.sd)), [offset]
        elif name == "FILE_STOP":
            self.dl = None
        elif name == "CAL_GYRO":                                   # 最近 1 s 平均 → 寫入零點（fsm.h calStep）
            b = [int(sum(g[i] for g in self.gbuf) / max(1, len(self.gbuf))) for i in range(3)]
            self.set_gyro_bias(b)
            data = struct.pack("<hhh", *b)
        elif name == "CAL_ACC_SAMPLE":
            data = struct.pack("<hhh", *(self.sample[x] for x in ("ax", "ay", "az")))
        elif name == "CAL_VBAT_SAMPLE":
            data = struct.pack("<HH", round(VBAT_MV * 10000 / self.pv("VBAT_K")), VBAT_MV)
        elif name == "REBOOT":
            self.ack(seq, cid, res)
            self.synced = False
            return self.event("BOOT", 3)
        self.ack(seq, cid, res, data)

    def text(self, field, text):
        b = text.encode()[:200]
        f = codec.frame(REC["HEADER_TEXT"]["id"], self.ms(), bytes([field, len(b)]) + b)
        self.hdr.append(f)
        self.frame(f)
        if self.mission:
            self.mission["texts"].append({"field": field, "text": text})

    def file_step(self):
        """每圈送 16 段 FILE_CHUNK；長度 0 = 結束（同 link.h fileStep）。"""
        if self.dl is None:
            return
        for _ in range(16):
            off = self.dl[0]
            chunk = bytes(self.sd[off:off + 240])
            self.out(codec.frame(REC["FILE_CHUNK"]["id"], self.ms(), struct.pack("<I", off) + chunk))
            self.dl[0] += len(chunk)
            if not chunk:
                self.dl = None
                return


LOGGED = {r["id"] for r in P["records"] if r["log"]}   # protocol.yaml 的 log 欄位：寫入 SD 的 record


class SilLink:
    """MCC 的連線物件：把 SIL 航電當成 serial。"""
    name = "SIL"

    def __init__(self, mcc):
        self.mcc = mcc
        self.port = DEVICE_NAME
        self.parser = codec.Parser()
        self.last_rx = 0.0
        self.dev = SilDevice(lambda f: mcc.loop.call_soon_threadsafe(mcc.on_bytes, self, f))

    def alive(self):
        return self.dev.running

    def connected(self):
        return self.dev.running

    def send(self, data):
        self.dev.send(data)

    def close(self):
        self.dev.close()
