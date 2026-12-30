"""MCC 核心（飛行控制室的後端）：連線、自動掃描、record 解碼、指令與 ACK、任務建立與結束後的下載存檔。

由 start.py 啟動（python ground-station/start.py），設計見 docs/design/05-mission-control-center.md。
連線流程（§2）：
  未連線且有飛行控制室畫面開著 → 每 SCAN_S 秒：
    1. 試 WiFi 固定 IP（protocol.yaml network.ap_ip），HELLO 回覆正確才使用；
    2. 掃描所有 serial port（各送一次 HELLO，不送心跳，航電的 WiFi 不受影響）：
       1 台回應 → 直接連線；多台 → 畫面列出讓使用者選（也可以跳過、直接設定 SIL 任務）；0 台 → 不動作。
  連線後每 network.heartbeat_ms 送 HEARTBEAT；serial 收到心跳時航電會關閉 WiFi。
任務結束（§10）：MISSION_END → COMPLETE → 下載任務檔 → 檢查 → MISSION_DONE（大小＋CRC32）→ 轉出 CSV＋JSON。
"""
import asyncio
import struct
import threading
import time
from datetime import datetime
from pathlib import Path

import serial
import serial.tools.list_ports

import archive
import codec
import export
import hil
import paramfile
import sil
import ws
from protocol import PROTOCOL

HERE = Path(__file__).resolve().parent
LOGS = HERE / "logs"
NET = PROTOCOL["network"]
LINK_TIMEOUT_S = NET["link_timeout_ms"] / 1000
HEARTBEAT_S = NET["heartbeat_ms"] / 1000
ACK_TIMEOUT_S = 5.0       # CAL_* 需要 1 s 平均，留餘裕
SCAN_S = 3.0
PROBE_S = 0.8             # serial 掃描：每個 port 等 HELLO 回覆的時間
DL_STALL_S = 4.0          # 下載多久沒有新資料就續傳
ST = codec.ENUM_ID["state"]


def now_ms():
    return int(time.time() * 1000)


def utc_offset_min():
    return int(datetime.now().astimezone().utcoffset().total_seconds() // 60)


def hello_frame(seq, unix_ms):
    return codec.encode_cmd("HELLO", seq, 0, {"protocol_version": PROTOCOL["version"], "unix_ms": unix_ms}, now_ms())


def hello_reply(frames):
    """在收到的 frame 中找 HELLO 的 ACK → 回覆 dict；沒有或格式不對回 None（不使用該連線）。"""
    for f in frames:
        r = codec.decode(f)
        if r.get("type") == "ACK" and r.get("cmd_id") == codec.CMD["HELLO"]["id"] and r.get("result") == 0:
            rep = codec.decode_reply(r["cmd_id"], r["data"])
            if "device_name" in rep and "protocol_version" in rep:
                return rep
    return None


def probe_serial(port):
    """送一次 HELLO（不帶時間、不送心跳）→ 回覆 dict 或 None。在執行緒中執行。"""
    try:
        s = serial.serial_for_url(port, do_not_open=True, baudrate=PROTOCOL.get("serial_baud", 921600), timeout=0.05, write_timeout=0.5)
        s.dtr = s.rts = False   # 不拉 DTR / RTS：NodeMCU 的自動重開機電路會因此重開 ESP32
        s.open()
    except (serial.SerialException, OSError, ValueError):
        return None
    try:
        s.write(hello_frame(1, 0))
        p, end = codec.Parser(), time.monotonic() + PROBE_S
        while time.monotonic() < end:
            rep = hello_reply(p.feed(s.read(4096)))
            if rep:
                return {**rep, "port": port}
    except (serial.SerialException, OSError):
        pass
    finally:
        s.close()
    return None


# ---------------------------------------------------------------------------
# 連線
# ---------------------------------------------------------------------------
class SerialLink:
    name = "SERIAL"

    def __init__(self, mcc, port):
        self.mcc, self.port = mcc, port
        self.ser = serial.serial_for_url(port, do_not_open=True, baudrate=PROTOCOL.get("serial_baud", 921600), timeout=0.05)
        self.ser.dtr = False
        self.ser.rts = False
        self.ser.open()
        self.opened = time.monotonic()
        self.last_rx = 0.0
        self.open = True
        self.parser = codec.Parser()
        self.lock = threading.Lock()   # HIL 送出執行緒與指令同時寫入時，避免 frame 交錯
        threading.Thread(target=self._reader, daemon=True).start()

    def _reader(self):
        loop = self.mcc.loop
        while self.open:
            try:
                data = self.ser.read(4096)
            except (serial.SerialException, OSError, TypeError):
                break
            if data:
                loop.call_soon_threadsafe(self.mcc.on_bytes, self, data)
        if self.open:
            loop.call_soon_threadsafe(self.mcc.link_lost, self, "serial 讀取失敗（線被拔掉？）")

    def alive(self):
        t = time.monotonic()
        return self.open and (t - self.last_rx < LINK_TIMEOUT_S or t - self.opened < LINK_TIMEOUT_S)

    def send(self, data):
        try:
            with self.lock:
                self.ser.write(data)
        except (serial.SerialException, OSError) as e:
            self.mcc.loop.call_soon_threadsafe(self.mcc.link_lost, self, f"serial 寫入失敗：{e}")

    def close(self):
        self.open = False
        try:
            self.ser.close()
        except Exception:
            pass


class WifiLink:
    """已通過 HELLO 的 WebSocket 連線；斷線就交回掃描（不自動重連）。"""
    name = "WIFI"

    def __init__(self, mcc, host, reader, writer):
        self.mcc, self.host, self.port = mcc, host, host
        self.reader, self.writer = reader, writer
        self.last_rx = time.monotonic()
        self.parser = codec.Parser()
        self.task = asyncio.ensure_future(self._run())

    def alive(self):
        return self.writer is not None

    async def _run(self):
        try:
            while True:
                op, data = await ws.read(self.reader)
                if op == ws.BINARY:
                    self.mcc.on_bytes(self, data)
                elif op == ws.PING:
                    self.writer.write(ws.build(ws.PONG, data, mask=True))
                elif op == ws.CLOSE:
                    break
        except (OSError, asyncio.IncompleteReadError, ConnectionError):
            pass
        if self.writer:
            self.mcc.link_lost(self, "WiFi 連線中斷")

    def send(self, data):
        if self.writer:
            self.writer.write(ws.build(ws.BINARY, data, mask=True))

    def close(self):
        self.task.cancel()
        if self.writer:
            self.writer.close()
            self.writer = None


async def probe_wifi(host, port):
    """WiFi 固定 IP：連得上且 HELLO 回覆正確 → (reader, writer, reply)，否則 None。"""
    try:
        reader, writer = await ws.connect(host, port, timeout=1.5)
    except (OSError, asyncio.TimeoutError, ConnectionError, asyncio.IncompleteReadError):
        return None
    try:
        writer.write(ws.build(ws.BINARY, hello_frame(1, now_ms()), mask=True))
        p, end = codec.Parser(), time.monotonic() + 2
        while time.monotonic() < end:
            op, data = await asyncio.wait_for(ws.read(reader), end - time.monotonic())
            if op == ws.BINARY and (rep := hello_reply(p.feed(data))):
                return reader, writer, rep
    except (OSError, asyncio.TimeoutError, asyncio.IncompleteReadError, ConnectionError):
        pass
    writer.close()
    return None


# ---------------------------------------------------------------------------
# MCC 核心：狀態以航電為準，這裡只保存最後收到的內容
# ---------------------------------------------------------------------------
class MCC:
    def __init__(self, loop):
        self.loop = loop
        self.active = None                  # SerialLink / WifiLink / SilLink
        self.params = {}
        self.units = codec.Units(self.params)
        self.st = {}
        self.reset_state()
        self.dl = None                      # 下載中的任務檔
        self.job = None                     # 結束任務後的下載 → 檢查 → 確認 → 轉檔
        self.end_pw = ""                    # 最近一次 MISSION_END 的密碼（MISSION_DONE 也需要）
        self.clients = {}                   # writer → 頁面（fcr / archive / lobby）
        self.outbox = []
        self.dirty = True
        self.seq = 0
        self.pending = {}
        self.rawlog = None
        self.hex_budget = 0
        self.scan = {"state": "idle", "found": [], "paused": False}
        self.hil = hil.Hil(self)
        self.st["hil"] = self.hil.info()

    def reset_state(self):
        hil_info, fired = self.st.get("hil"), self.st.get("fired")
        self.st = {"header": None, "texts": [], "status": None, "vbat": None, "sensor": None, "device": None,
                   "t": None, "is_mcc": False, "dl": None, "job": None, "hil": hil_info, "mission": None,
                   "fired": fired}      # 收到 RECOVERY_FIRE 的任務編號（「點火」燈：有輸出紅、沒有黃）；重新連線後保留
        self.params.clear()

    # --- 輸出到瀏覽器（每 50 ms 打包一次） ---
    def push(self, item):
        if self.clients:
            self.outbox.append(item)

    def log(self, severity, text):
        self.push({"k": "log", "severity": severity, "text": text})

    def snapshot(self):
        link = {"active": self.active.name if self.active else "NONE",
                "port": getattr(self.active, "port", None)}
        return {"k": "state", "link": link, "params": self.params, "scan": self.scan, **self.st}

    async def flush_loop(self):
        import json
        while True:
            await asyncio.sleep(0.05)
            self.hex_budget = 30
            if self.dirty and self.clients:
                self.outbox.append(self.snapshot())
                self.dirty = False
            if not self.outbox:
                continue
            msg = ws.build(ws.TEXT, json.dumps({"k": "batch", "items": self.outbox}, ensure_ascii=False).encode())
            self.outbox = []
            for w in list(self.clients):
                try:
                    w.write(msg)
                except Exception:
                    self.clients.pop(w, None)

    # --- 連線管理 ---
    def use(self, link, why):
        if self.active:
            self.active.close()
        self.active = link
        self.reset_state()
        self.scan.update(state="connected", found=[])
        self.log("INFO", why)
        self.loop.create_task(self.hello())
        self.dirty = True

    def disconnect(self, why=None):
        if self.active:
            self.active.close()
        self.active = None
        self.hil.halt("連線中斷，停止送出")
        self.dl_end("連線中斷，下載暫停（已收到的部分保留，重新連線後續傳）", "CAUTION")
        self.scan.update(state="idle", found=[])
        if why:
            self.log("CAUTION", why)
        self.dirty = True

    def link_lost(self, link, why):
        if link is self.active:
            self.disconnect(why)

    async def hello(self):
        r = await self.command("HELLO", args={"protocol_version": PROTOCOL["version"], "unix_ms": now_ms()})
        if r["result"] == "OK":
            rep = r["reply"]
            self.st["is_mcc"] = bool(rep.get("is_mcc"))
            self.st["device"] = rep
            if not self.st["is_mcc"]:
                self.log("CAUTION", "航電已有其他 MCC，這條 WiFi 連線收不到數據；請先關閉另一台地面站")
            if rep.get("protocol_version") != PROTOCOL["version"]:
                self.log("WARNING", f"航電韌體協定 v{rep.get('protocol_version')} 與地面站 v{PROTOCOL['version']} 不同，請重新燒錄")
        self.dirty = True

    async def scan_loop(self):
        """未連線時自動找航電（見檔頭說明）。只在飛行控制室畫面開著時掃描。"""
        while True:
            await asyncio.sleep(SCAN_S)
            if self.active and not self.active.alive():
                self.disconnect("航電沒有回應（逾時）")
            if self.active or self.scan["paused"] or self.scan["state"] == "choosing" or "fcr" not in self.clients.values():
                continue
            self.scan["state"] = "scanning"
            self.dirty = True
            got = await probe_wifi(NET["ap_ip"], NET["ws_port"])
            if got and not self.active:
                reader, writer, rep = got
                self.use(WifiLink(self, NET["ap_ip"], reader, writer), f"WiFi 已連線：{rep['device_name']}（{NET['ap_ip']}）")
                continue
            busy = {getattr(self.active, "port", None)}
            ports = [p.device for p in serial.tools.list_ports.comports() if p.device not in busy]
            found = [f for f in await asyncio.gather(*(self.loop.run_in_executor(None, probe_serial, p) for p in ports)) if f]
            if self.active or self.scan["paused"]:
                continue
            if len(found) == 1:
                self.connect_serial(found[0]["port"])
            elif found:
                self.scan.update(state="choosing", found=found)
                self.log("INFO", f"找到 {len(found)} 台航電，請選擇")
            else:
                self.scan["state"] = "idle"
            self.dirty = True

    def connect_serial(self, port):
        try:
            self.use(SerialLink(self, port), f"serial 已連線：{port}")
            return {"result": "OK", "zh": f"已連線 {port}"}
        except (serial.SerialException, OSError, ValueError) as e:
            self.scan["state"] = "idle"
            return {"result": "FAIL", "zh": f"無法開啟 {port}：{e}"}

    async def tick_loop(self):
        while True:
            await asyncio.sleep(HEARTBEAT_S)
            link = self.active
            if link and link.name != "SIL":   # 心跳：serial 收到後航電關閉 WiFi
                link.send(codec.frame(codec.REC["HEARTBEAT"]["id"], now_ms(),
                                      bytes([codec.ENUM_ID["link"]["SERIAL" if link.name == "SERIAL" else "WIFI"]])))
            d = self.dl
            if d and time.monotonic() - d["last"] > DL_STALL_S:   # 下載停住：從目前位置續傳
                d["last"] = time.monotonic()
                self.log("ADVISORY", f"下載停住，從 {d['got']} bytes 續傳")
                await self.command("FILE_GET", {"offset": d["got"], "name": d["name"]})
            if self.rawlog:
                self.rawlog.flush()

    # --- 收到資料 ---
    def on_bytes(self, link, data):
        link.last_rx = time.monotonic()
        frames = link.parser.feed(data)
        if link is not self.active:
            return
        for f in frames:
            self.on_frame(f)

    def on_frame(self, f):
        if f[1] == codec.REC["FILE_CHUNK"]["id"]:   # 下載的檔案內容另存，不進 log、不送瀏覽器
            return self.on_chunk(codec.decode(f))
        if self.rawlog is None:
            LOGS.mkdir(exist_ok=True)
            self.rawlog = open(LOGS / time.strftime("mcc-%Y%m%d-%H%M%S.bin"), "ab")
        self.rawlog.write(f)
        r = codec.decode(f)
        item = {"k": "rec", "r": r}
        if self.hex_budget > 0:
            self.hex_budget -= 1
            item["hex"] = f.hex(" ")
        typ = r["type"]
        if "t" in r:
            self.st["t"] = r["t"]
        if r.get("bad"):
            pass
        elif typ == "HEADER":
            self.st["header"], self.st["texts"] = r, []
            self.st["mission"] = {"id": archive.id_from_ms(r["mission_created"], r["utc_offset_min"]),
                                  "cat": codec.ENUM["purpose"].get(r["purpose"], {}).get("folder", "test")}
            if self.st["fired"] != self.st["mission"]["id"]:   # 換了任務
                self.st["fired"] = None
            if r["format_version"] != PROTOCOL["version"]:
                self.log("WARNING", f"任務檔協定版本 v{r['format_version']} 與地面站 v{PROTOCOL['version']} 不同")
        elif typ == "HEADER_TEXT":
            self.st["texts"].append({"field": r["field"], "text": r["text"]})
        elif typ == "PARAM_DUMP":
            for e in r["entries"]:
                self.params[e["param_id"]] = e["value"]
        elif typ == "PARAM":
            self.params[r["param_id"]] = r["new"]
        elif typ == "STATUS":
            old = (self.st["status"] or {}).get("state")
            self.st["status"] = {"state": r["state"], "mode": r["mode"], "flags": r["flags"]}
            self.units.hil = r["mode"] == codec.ENUM_ID["mode"]["HIL"]
            self.hil.on_status(r["state"], r["mode"])
            if r["state"] <= ST["ARMED"]:   # 新的飛行（或沒有任務）：重新計
                self.st["fired"] = None
            if r["state"] == ST["COMPLETE"] and old != ST["COMPLETE"]:
                self.on_complete()
            if r["state"] == ST["IDLE"]:   # 任務結束（或沒有任務）：任務名稱等文字一起清掉，畫面回到預設
                self.st["header"], self.st["mission"], self.st["texts"] = None, None, []
        elif typ == "POWER":
            self.st["vbat"] = r["vbat"]
        elif typ in ("SENSOR", "TLM"):
            item["u"] = self.st["sensor"] = self.units.sensor(r)
            if typ == "TLM":
                self.st["vbat"] = r["vbat"]
                old = self.st["status"] or {"mode": 0}
                self.st["status"] = {"state": r["state"], "mode": old["mode"], "flags": r["flags"]}
        elif typ == "EVENT":
            item["ev"] = codec.describe_event(r["code"], r["value"])
            if r["code"] == codec.EVENT_ID["RECOVERY_FIRE"]:
                self.st["fired"] = (self.st["mission"] or {}).get("id")
            if r["code"] == codec.EVENT_ID["GROUND_ZERO"]:   # 地面氣壓（頂點離地高度換成海拔用）
                self.units.ground_pa = r["value"]
            if r["code"] == codec.EVENT_ID["APOGEE_ALT"] and self.units.ground_pa:
                item["ev"]["zh"] += f"（海拔 {r['value'] / 100 + self.units.msl(self.units.ground_pa):.1f} m）"
            if r["code"] == codec.EVENT_ID["BOOT"]:          # 航電重開機：重新握手（並記錄這次開機的電腦時間）
                self.loop.create_task(self.hello())
                self.dl_end("航電重開機，下載暫停（已收到的部分保留，會續傳）", "CAUTION")
        elif typ == "ACK":
            fut = self.pending.pop(r["seq"], None)
            if fut and not fut.done():
                fut.set_result(r)
            return   # ACK 由 command() 回報，不進終端機
        if typ not in ("SENSOR", "TLM", "POWER", "FILE_CHUNK"):
            self.dirty = True
        self.push(item)

    # --- 指令 ---
    async def command(self, name, args=None, password=""):
        """送出 CMD 並等待 ACK → {result, zh, reply}。password 為明文，這裡才轉成 CRC32。"""
        link = self.active
        if not link:
            return {"result": "NO_LINK", "zh": "沒有連線", "reply": {}}
        if link.name == "WIFI" and not self.st["is_mcc"] and name != "HELLO":
            return {"result": "DENIED", "zh": "WiFi 連線不是 MCC（已有其他 MCC）", "reply": {}}
        self.seq = (self.seq + 1) & 0xFF
        seq = self.seq
        fut = self.loop.create_future()
        self.pending[seq] = fut
        try:
            pw = password if isinstance(password, int) else codec.password_hash(password)
            link.send(codec.encode_cmd(name, seq, pw, args, now_ms()))
        except (ValueError, KeyError, struct.error) as e:
            self.pending.pop(seq, None)
            return {"result": "UNKNOWN", "zh": f"指令格式錯誤：{e}", "reply": {}}
        try:
            r = await asyncio.wait_for(fut, ACK_TIMEOUT_S)
        except asyncio.TimeoutError:
            self.pending.pop(seq, None)
            return {"result": "TIMEOUT", "zh": "航電沒有回應", "reply": {}}
        res = codec.ENUM["ack_result"].get(r["result"], {"name": str(r["result"]), "zh": "未知結果"})
        out = {"result": res["name"], "zh": res["zh"], "reply": codec.decode_reply(r["cmd_id"], r["data"])}
        if name == "MISSION_END" and out["result"] == "OK":
            self.end_pw = password
        return out

    # --- 建立任務（實際飛行 / 實際測試 / HIL / SIL） ---
    async def mission_new(self, m):
        """MISSION_NEW → MISSION_INFO × N。任務編號（建立時間）與已存檔重複時加 1 s。"""
        purpose = m.get("purpose")
        p = archive.PURPOSE.get(purpose)
        if not p:
            return {"result": "OUT_OF_RANGE", "zh": "任務類型不正確"}
        if not m.get("password"):
            return {"result": "OUT_OF_RANGE", "zh": "任務密碼必填"}
        # 參數來源：DEFAULT（韌體預設值）、CURRENT（韌體內的參數）；地面站專用（以預設值建立，再逐項送 SET_PARAM）：
        # OPENROCKET（OpenRocket 算出的參數）、FILE（params/ 的參數檔）
        src = m.get("param_source", "CURRENT")
        sim_sel = m.get("sim") if purpose in ("HIL", "SIL") or src == "OPENROCKET" else None
        if src == "OPENROCKET" and not sim_sel:
            return {"result": "OUT_OF_RANGE", "zh": "「OpenRocket 匯入並計算」要選一個 OpenRocket 模擬"}
        if src == "FILE":   # 建立任務前先讀，檔案有問題就不建立
            try:
                file_send, file_skip = paramfile.plan(m.get("param_file"), bool(m.get("include_cal")))
            except ValueError as e:
                return {"result": "FAIL", "zh": str(e)}
        if purpose in ("HIL", "SIL"):
            if not sim_sel:
                return {"result": "OUT_OF_RANGE", "zh": "HIL / SIL 要選一個 OpenRocket 模擬"}
            r = self.hil.load(sim_sel["folder"], sim_sel["sim"])
            if r["result"] != "OK":
                return r
        if purpose == "SIL":
            self.use(sil.SilLink(self), "SIL：已啟動軟體迴路模擬航電")
            await asyncio.sleep(0.2)
        elif not self.active or self.active.name == "SIL":
            return {"result": "NO_LINK", "zh": "沒有連線航電（未連線時只能建立 SIL 任務）"}
        pw = codec.password_hash(m["password"])
        utc = utc_offset_min()
        unix = archive.free_time(now_ms(), utc)
        for _ in range(10):
            r = await self.command("MISSION_NEW", password=pw, args={
                "unix_ms": unix, "utc_offset_min": utc, "purpose": p["id"],
                "param_source": codec.ENUM_ID["param_source"]["DEFAULT" if src in ("OPENROCKET", "FILE") else src]})
            if r["result"] != "BUSY":
                break
            unix = archive.free_time(unix + 1000, utc)   # 航電 SD 卡上已有同名檔案
        if r["result"] != "OK":
            return r
        mid = r["reply"].get("file_name") or archive.id_from_ms(unix, utc)
        device = (self.st["device"] or {}).get("device_name", sil.DEVICE_NAME if purpose == "SIL" else "")
        archive.create(p["folder"], mid, {"mission": {"name": m.get("name", ""), "device": device, "weather": m.get("weather", "")},
                                          "simulation": sim_sel,
                                          "param_source": {"source": src, "file": paramfile.safe_name(m.get("param_file")) if src == "FILE" else None,
                                                     "include_cal": bool(m.get("include_cal")) if src == "FILE" else None}})
        tf = codec.ENUM_ID["text_field"]
        for field, text in ((tf["MISSION_NAME"], m.get("name", "")), (tf["LOCATION"], m.get("location", "")),
                            (tf["LEAD"], m.get("lead", ""))):
            if text:
                ri = await self.command("MISSION_INFO", args={"field": field, "text": text})
                if ri["result"] != "OK":
                    return {**ri, "zh": f"任務已建立，但寫入「{text}」失敗：{ri['zh']}"}
        if src == "OPENROCKET":
            info = next((x["info"] for x in archive.sims() if x["folder"] == sim_sel["folder"] and x["sim"] == sim_sel["sim"]), {})
            await self.send_params("OpenRocket", info.get("suggest") or {})
        if src == "FILE":
            for s in file_skip:
                self.log("CAUTION", f"參數檔：{s}，略過")
            await self.send_params(f"參數檔 {paramfile.safe_name(m.get('param_file'))}", file_send)
        if purpose in ("HIL", "SIL"):
            if self.hil.qnh:   # QNH 依模擬的大氣（hil.load 反推），否則海拔會差一截（例如 1020 hPa 的發射場變成 −50 m）
                p_q = codec.PARAM["QNH"]
                raw = max(p_q["min"], min(p_q["max"], round(self.hil.qnh * 10)))
                rq = await self.command("SET_PARAM", args={"param_id": p_q["id"], "value": raw})
                self.log("INFO" if rq["result"] == "OK" else "CAUTION",
                         f"HIL / SIL：QNH = {raw / 10:.1f} hPa（依模擬的發射架氣壓與發射場海拔 {self.hil.launch_alt or 0:g} m）"
                         + ("" if rq["result"] == "OK" else f" 設定失敗：{rq['zh']}"))
            self.hil.start()
        return {**r, "zh": f"任務 {mid} 已建立"}

    async def send_params(self, label, values):
        """{名稱: raw} 逐項送 SET_PARAM，終端機記錄每一項（建立任務的 OpenRocket / 參數檔共用）。"""
        for k, v in values.items():
            p = codec.PARAM[k]
            rs = await self.command("SET_PARAM", args={"param_id": p["id"], "value": v})
            self.log("INFO" if rs["result"] == "OK" else "CAUTION",
                     f"{label}：{k} = {paramfile.show(p, v)}" + ("" if rs["result"] == "OK" else f" 設定失敗：{rs['zh']}"))

    def param_export(self, m):
        """任務設定「匯出參數檔…」：目前航電的參數 → params/<名稱>.params.json。"""
        texts = {t["field"]: t["text"] for t in self.st["texts"]}
        source = {"mission_id": (self.st["mission"] or {}).get("id"), "mission_name": texts.get(codec.ENUM_ID["text_field"]["MISSION_NAME"]),
                  "device": (self.st["device"] or {}).get("device_name")}
        return paramfile.save(m.get("name"), self.params, source, m.get("note", ""), bool(m.get("overwrite")))

    # --- 任務結束：下載 → 檢查 → MISSION_DONE → 轉檔 ---
    def on_complete(self):
        if self.end_pw and self.st.get("mission") and not self.job:   # 沒有密碼（例如地面站重開）→ 畫面請使用者按下載
            self.loop.create_task(self.finish(self.end_pw))

    def job_set(self, phase, **kw):
        self.job = {**(self.job or {}), "phase": phase, **kw}
        self.st["job"] = self.job
        self.dirty = True

    async def finish(self, password):
        ms = self.st.get("mission")
        if self.job and self.job.get("phase") not in ("error", "done"):
            return {"result": "BUSY", "zh": "已在下載"}
        if not ms or (self.st["status"] or {}).get("state") != ST["COMPLETE"]:
            return {"result": "BAD_STATE", "zh": "航電不在 COMPLETE（任務結束）"}
        mid, cat = ms["id"], ms["cat"]
        self.job = None
        try:
            for attempt in range(2):
                dest = archive.bin_path(mid, cat)
                part = dest.with_name(dest.name + ".part")
                if dest.exists():   # 原始數據不覆蓋
                    return self.job_fail(f"data/{cat}/{mid}/{dest.name} 已存在")
                if attempt:         # 與航電不符：整個重抓
                    part.unlink(missing_ok=True)
                self.job_set("download", id=mid, cat=cat, got=0, size=0)
                r = await self.download(f"{mid}.bin", part)
                if r["result"] != "OK":
                    return self.job_fail(f"下載失敗：{r['zh']}")
                self.job_set("verify")
                v = await self.loop.run_in_executor(None, export.verify, part)
                if not v["header"]:
                    return self.job_fail("下載的檔案開頭不是 HEADER")
                r = await self.command("MISSION_DONE", {"size": v["size"], "crc32": v["crc32"]}, password)
                if r["result"] == "MISMATCH" and attempt == 0:
                    self.log("CAUTION", "檔案與航電不符，重新下載")
                    continue
                if r["result"] != "OK":
                    return self.job_fail(f"航電確認失敗：{r['zh']}（檔案仍在航電 SD 卡上）")
                part.replace(dest)
                break
            self.job_set("export")
            await self.loop.run_in_executor(None, export.export, dest)
            self.job_set("done", bad=v["bad"])
            self.log("INFO", f"任務 {mid} 已存檔：data/{cat}/{mid}/（可到任務檔案室回放）")
            self.end_pw = ""
            if self.active and self.active.name == "SIL":   # SIL 任務結束：關閉虛擬航電，回到未連線；畫面清回「沒有任務」（模擬、狀態、指示燈）
                self.disconnect()
                self.hil.unload()
                self.reset_state()
                self.st["job"] = self.job   # 「任務已存檔」視窗要留著
            return {"result": "OK", "zh": "已存檔"}
        except OSError as e:
            return self.job_fail(f"存檔失敗：{e}")

    def job_fail(self, why):
        self.job_set("error", error=why)
        self.log("WARNING", why)
        return {"result": "FAIL", "zh": why}

    # --- 下載（FILE_GET → FILE_CHUNK…，長度 0 = 結束）；先寫 .part，可續傳 ---
    async def download(self, name, part):
        offset = part.stat().st_size if part.exists() else 0
        fut = self.loop.create_future()
        self.dl_end()
        self.dl = {"name": name, "size": 0, "got": offset, "file": open(part, "ab"), "fut": fut, "last": time.monotonic()}
        r = await self.command("FILE_GET", {"offset": offset, "name": name})
        if r["result"] != "OK":
            self.dl_end()
            return r
        self.dl["size"] = r["reply"].get("size", 0)
        self.dl_state()
        try:
            return await fut
        finally:
            self.dl = None

    def on_chunk(self, r):
        d = self.dl
        if not d or r.get("bad") or r["offset"] != d["got"]:
            return
        d["last"] = time.monotonic()
        data = bytes.fromhex(r["data"])
        if not data:
            d["file"].close()
            self.st["dl"] = {"name": d["name"], "size": d["size"], "got": d["got"], "done": True}
            self.dirty = True
            if not d["fut"].done():
                d["fut"].set_result({"result": "OK", "zh": "完成"})
            return
        d["file"].write(data)
        d["got"] += len(data)
        self.dl_state()

    def dl_state(self):
        d = self.dl
        self.st["dl"] = d and {"name": d["name"], "size": d["size"], "got": d["got"], "done": False}
        if d and self.job:
            self.job.update(got=d["got"], size=d["size"])
        self.dirty = True

    def dl_end(self, why=None, severity="INFO"):
        d = self.dl
        if not d:
            return
        d["file"].close()
        if why:
            self.log(severity, f"{d['name']}：{why}")
        if not d["fut"].done():
            d["fut"].set_result({"result": "FAIL", "zh": why or "已停止"})
        self.dl = None
        self.dl_state()

    # --- 瀏覽器的要求 ---
    async def handle(self, m):
        k = m.get("k")
        if k == "cmd":
            return await self.command(m["name"], m.get("args"), m.get("password", ""))
        if k == "mission_new":
            return await self.mission_new(m)
        if k == "finish":
            return await self.finish(m.get("password", ""))
        if k == "job_clear":
            self.job = self.st["job"] = None
            self.dirty = True
            return {"result": "OK", "zh": ""}
        if k == "scan":   # pause / resume / choose / skip
            op = m.get("op")
            if op in ("pause", "resume"):
                self.scan["paused"] = op == "pause"
                if self.scan["state"] == "choosing" and op == "pause":
                    self.scan.update(state="idle", found=[])
            elif op == "choose":
                self.scan.update(state="idle", found=[])
                return self.connect_serial(m.get("port", ""))
            elif op == "skip":
                self.scan.update(state="idle", found=[], paused=True)
            self.dirty = True
            return {"result": "OK", "zh": ""}
        if k == "disconnect":
            self.disconnect("已中斷連線")
            return {"result": "OK", "zh": "已中斷連線"}
        if k == "serial":   # 終端機：link serial COM5
            return self.connect_serial(m["port"]) if m.get("port") else {"result": "FAIL", "zh": "沒有 port"}
        if k == "wifi":     # 終端機：link wifi [host[:port]]
            host, _, port = (m.get("host") or NET["ap_ip"]).partition(":")
            got = await probe_wifi(host, int(port or NET["ws_port"]))
            if not got:
                return {"result": "FAIL", "zh": f"{host} 沒有正確的握手回覆"}
            self.use(WifiLink(self, host, got[0], got[1]), f"WiFi 已連線：{got[2]['device_name']}（{host}）")
            return {"result": "OK", "zh": "已連線"}
        if k == "ports":
            return {"result": "OK", "ports": [{"device": p.device, "desc": p.description} for p in serial.tools.list_ports.comports()]}
        if k == "sims":
            return {"result": "OK", "sims": archive.sims()}
        if k == "param_files":
            return {"result": "OK", "files": paramfile.listing()}
        if k == "param_export":
            return self.param_export(m)
        if k == "sim_convert":
            return await self.loop.run_in_executor(None, archive.sim_convert, m.get("folder"), m.get("sim"), m.get("extend"))
        if k == "sim_series":
            return archive.sim_series(m.get("folder"), m.get("sim"))
        return {"result": "UNKNOWN", "zh": f"未知要求 {k}"}
