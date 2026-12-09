"""Mission Control Center（最小版）後端。

    python mcc.py                         # 開啟瀏覽器 http://127.0.0.1:8150
    python mcc.py --serial COM5           # 啟動時直接連 serial
    python mcc.py --wifi 192.168.4.1      # 啟動時直接連 ESP32 熱點

職責：serial / WiFi 連線、record 解碼與單位換算（codec.py）、指令與 ACK 配對、原始數據另存 logs/。
畫面在 web/，瀏覽器經 WebSocket（/ws）收 JSON。設計見 docs/design/05-mission-control-center.md。
"""
import argparse
import asyncio
import json
import mimetypes
import threading
import time
import webbrowser
from datetime import datetime
from pathlib import Path

import serial
import serial.tools.list_ports

import codec
import hil
import ws
from protocol import PROTOCOL

HERE = Path(__file__).resolve().parent
WEB = HERE / "web"
LOGS = HERE / "logs"
RAW = HERE.parents[1] / "data" / "raw"   # SD 卡下載的原始檔（永不修改）
LINK_TIMEOUT_S = 3.0      # 04 §8：3 s 沒收到 serial record 視為斷線
ACK_TIMEOUT_S = 5.0       # CAL_* 需要 1 s 平均，留餘裕
WIFI_PORT = 81


def now_ms():
    return int(time.time() * 1000)


# ---------------------------------------------------------------------------
# 連線
# ---------------------------------------------------------------------------
class SerialLink:
    name = "SERIAL"

    def __init__(self, mcc, port):
        self.mcc, self.port = mcc, port
        # 不拉 DTR / RTS：NodeMCU 的自動重開機電路會因此重開 ESP32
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
            loop.call_soon_threadsafe(self.mcc.serial_lost, "serial 讀取失敗（線被拔掉？）")

    def alive(self):
        t = time.monotonic()
        return self.open and (t - self.last_rx < LINK_TIMEOUT_S or t - self.opened < LINK_TIMEOUT_S)

    def send(self, data):
        try:
            with self.lock:
                self.ser.write(data)
        except (serial.SerialException, OSError) as e:
            self.mcc.loop.call_soon_threadsafe(self.mcc.serial_lost, f"serial 寫入失敗：{e}")

    def close(self):
        self.open = False
        try:
            self.ser.close()
        except Exception:
            pass


class WifiLink:
    name = "WIFI"

    def __init__(self, mcc, host, port=WIFI_PORT):
        self.mcc, self.host, self.port = mcc, host, port
        self.writer = None
        self.last_rx = 0.0
        self.enabled = True
        self.parser = codec.Parser()
        self.task = asyncio.ensure_future(self._run())

    def connected(self):
        return self.writer is not None

    def alive(self):
        return self.connected()

    async def _run(self):
        while self.enabled:
            try:
                reader, self.writer = await ws.connect(self.host, self.port)
                self.parser = codec.Parser()
                self.mcc.log("INFO", f"WiFi 已連上 {self.host}:{self.port}")
                self.mcc.link_changed()
                while True:
                    op, data = await ws.read(reader)
                    if op == ws.BINARY:
                        self.mcc.on_bytes(self, data)
                    elif op == ws.PING:
                        self.writer.write(ws.build(ws.PONG, data, mask=True))
                    elif op == ws.CLOSE:
                        break
            except (OSError, asyncio.IncompleteReadError, asyncio.TimeoutError, ConnectionError):
                pass
            if self.writer:
                self.writer.close()
                self.writer = None
                self.mcc.log("ADVISORY", "WiFi 連線中斷，2 s 後重試")
                self.mcc.link_changed()
            await asyncio.sleep(2)

    def send(self, data):
        if self.writer:
            self.writer.write(ws.build(ws.BINARY, data, mask=True))

    def close(self):
        self.enabled = False
        self.task.cancel()
        if self.writer:
            self.writer.close()
            self.writer = None


# ---------------------------------------------------------------------------
# MCC 核心：狀態以航電為準，這裡只保存最後收到的內容
# ---------------------------------------------------------------------------
class MCC:
    def __init__(self, loop):
        self.loop = loop
        self.serial = None
        self.wifi = None
        self.active = None                  # 目前作為 MCC 的連線
        self.params = {}
        self.units = codec.Units(self.params)
        self.st = {"header": None, "texts": [], "status": None, "vbat": None, "sensor": None,
                   "mission_file": None, "t": None, "is_mcc": False, "dl": None}
        self.dl = None                      # 下載中的 SD 檔：{name, size, got, file, part, dest}
        self.clients = set()
        self.outbox = []
        self.dirty = True
        self.seq = 0
        self.pending = {}
        self.rawlog = None
        self.hex_budget = 0
        self.hil = hil.Hil(self)
        self.st["hil"] = self.hil.info()

    # --- 輸出到瀏覽器（每 50 ms 打包一次） ---
    def push(self, item):
        if self.clients:
            self.outbox.append(item)

    def log(self, severity, text):
        self.push({"k": "log", "severity": severity, "text": text})

    def snapshot(self):
        link = {"active": self.active.name if self.active else "NONE",
                "serial": self.serial.port if self.serial else None,
                "wifi": (self.wifi.host if self.wifi else None),
                "wifi_connected": bool(self.wifi and self.wifi.connected())}
        return {"k": "state", "link": link, "params": self.params, **self.st}

    async def flush_loop(self):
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
                    self.clients.discard(w)

    # --- 連線管理 ---
    def pick_active(self):
        if self.serial and self.serial.alive():
            return self.serial
        if self.wifi and self.wifi.connected():
            return self.wifi
        return None

    def link_changed(self):
        new = self.pick_active()
        if new is not self.active:
            self.active = new
            self.st["is_mcc"] = False
            self.log("INFO", f"目前連線：{new.name if new else '無'}")
            if new:
                self.loop.create_task(self.hello())
        self.dirty = True

    async def hello(self):
        r = await self.command("HELLO", args={"protocol_version": PROTOCOL["version"]})
        if r["result"] == "OK":
            self.st["is_mcc"] = bool(r["reply"].get("is_mcc"))
            if not self.st["is_mcc"]:
                self.log("CAUTION", "航電已有其他 MCC，本機目前只能觀看")
            await self.command("TIME_SYNC", args={"unix_ms": now_ms()})
        self.dirty = True

    def serial_lost(self, why):
        if self.serial:
            self.serial.close()
            self.serial = None
            self.log("CAUTION", why)
            self.link_changed()

    async def tick_loop(self):
        while True:
            await asyncio.sleep(1)
            if self.pick_active() is not self.active:
                self.link_changed()
            for l in (self.serial, self.wifi):   # 心跳：WiFi 在 serial 優先時也送，保住 MCC 身分
                if l and (l is self.serial or l.connected()):
                    l.send(codec.frame(codec.REC["HEARTBEAT"]["id"], now_ms(), bytes([1 if l is self.serial else 2])))
            if self.rawlog:
                self.rawlog.flush()

    # --- 收到資料 ---
    def on_bytes(self, link, data):
        link.last_rx = time.monotonic()
        if link is self.serial and self.active is not self.serial:
            self.link_changed()
        if link is not self.active:   # serial 優先時忽略 WiFi 的所有封包
            link.parser.feed(data)
            return
        for f in link.parser.feed(data):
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
            if r["format_version"] != PROTOCOL["version"]:
                self.log("WARNING", f"任務檔協定版本 v{r['format_version']} 與 MCC v{PROTOCOL['version']} 不同")
        elif typ == "HEADER_TEXT":
            self.st["texts"].append({"field": r["field"], "role": r["role"], "text": r["text"]})
        elif typ == "PARAM_DUMP":
            for e in r["entries"]:
                self.params[e["param_id"]] = e["value"]
        elif typ == "PARAM":
            self.params[r["param_id"]] = r["new"]
        elif typ == "STATUS":
            self.st["status"] = {"state": r["state"], "mode": r["mode"], "flags": r["flags"]}
            self.hil.on_status(r["state"], r["mode"])
        elif typ == "POWER":
            self.st["vbat"] = r["vbat"]
        elif typ in ("SENSOR", "TLM"):
            item["u"] = self.st["sensor"] = self.units.sensor(r)
            if typ == "TLM":
                self.st["vbat"] = r["vbat"]
                old = self.st["status"] or {"mode": 0}
                self.st["status"] = {"state": r["state"], "mode": old["mode"], "flags": r["flags"]}
                self.hil.on_status(r["state"])
        elif typ == "EVENT":
            item["ev"] = codec.describe_event(r["code"], r["value"])
            if r["code"] == 9:   # GROUND_ZERO：之後的高度以此為地面
                self.units.ground_pa = r["value"]
            if r["code"] == 1:   # BOOT：航電重開機，重新宣告 MCC
                self.loop.create_task(self.hello())
                self.dl_end("航電重開機，下載中斷（已收到的部分保留，再按下載會續傳）", "CAUTION")
            if r["code"] == codec.EVENT_ID["HIL_STOP"]:
                self.hil.halt("航電回報 HIL_STOP，停止送出")
        elif typ == "ACK":
            fut = self.pending.pop(r["seq"], None)
            if fut and not fut.done():
                fut.set_result(r)
            return   # ACK 由 command() 回報，不進終端機
        if typ not in ("SENSOR", "TLM", "POWER", "FILE_CHUNK"):
            self.dirty = True
        self.push(item)

    # --- 指令 ---
    async def command(self, name, args=None, operator=0, password="", confirm=0):
        """送出 CMD 並等待 ACK → {result, zh, reply}。password 為明文，這裡才轉成 CRC32。"""
        link = self.active
        if not link:
            return {"result": "NO_LINK", "zh": "沒有連線", "reply": {}}
        if link is self.wifi and not self.st["is_mcc"] and name != "HELLO":
            return {"result": "DENIED", "zh": "WiFi 連線不是 MCC（已有其他 MCC）", "reply": {}}
        self.seq = (self.seq + 1) & 0xFF
        seq = self.seq
        fut = self.loop.create_future()
        self.pending[seq] = fut
        try:
            pw = password if isinstance(password, int) else codec.password_hash(password)
            link.send(codec.encode_cmd(name, seq, operator, pw, int(confirm or 0), args, now_ms()))
        except (ValueError, KeyError) as e:
            self.pending.pop(seq, None)
            return {"result": "UNKNOWN", "zh": f"指令格式錯誤：{e}", "reply": {}}
        try:
            r = await asyncio.wait_for(fut, ACK_TIMEOUT_S)
        except asyncio.TimeoutError:
            self.pending.pop(seq, None)
            return {"result": "TIMEOUT", "zh": "航電沒有回應", "reply": {}}
        res = codec.ENUM["ack_result"].get(r["result"], {"name": str(r["result"]), "zh": "未知結果"})
        return {"result": res["name"], "zh": res["zh"], "reply": codec.decode_reply(r["cmd_id"], r["data"])}

    # --- SD 卡下載（FILE_GET → FILE_CHUNK…，長度 0 = 結束）：存到 data/raw/，先寫 .part，完成後改名；可續傳 ---
    async def download(self, m):
        if m.get("op") == "stop":
            r = await self.command("FILE_STOP")
            self.dl_end("已停止下載（已收到的部分保留，再按下載會續傳）", "INFO")
            return r
        name = Path(m.get("name", "")).name
        if not name or name != m.get("name"):
            return {"result": "UNKNOWN", "zh": "檔名不正確"}
        dest = RAW / name
        if dest.exists():
            return {"result": "EXISTS", "zh": f"data/raw/{name} 已存在（原始數據不覆蓋）"}
        RAW.mkdir(parents=True, exist_ok=True)
        part = RAW / (name + ".part")
        offset = part.stat().st_size if part.exists() else 0
        r = await self.command("FILE_GET", {"offset": offset, "name": name}, m.get("operator", 0), m.get("password", ""), m.get("confirm", 0))
        if r["result"] == "OK":
            self.dl_end()
            self.dl = {"name": name, "size": r["reply"].get("size", 0), "got": offset, "file": open(part, "ab"), "part": part, "dest": dest}
            self.dl_state()
        return r

    def on_chunk(self, r):
        d = self.dl
        if not d or r.get("bad") or r["offset"] != d["got"]:
            return
        data = bytes.fromhex(r["data"])
        if not data:
            d["file"].close()
            d["part"].replace(d["dest"])
            self.log("INFO", f"下載完成：data/raw/{d['name']}（{d['got']} bytes）")
            self.dl = None
            self.st["dl"] = {"name": d["name"], "size": d["size"], "got": d["got"], "done": True}
            self.dirty = True
            return
        d["file"].write(data)
        d["got"] += len(data)
        self.dl_state()

    def dl_state(self):
        d = self.dl
        self.st["dl"] = d and {"name": d["name"], "size": d["size"], "got": d["got"], "done": False}
        self.dirty = True

    def dl_end(self, why=None, severity="INFO"):
        if not self.dl:
            return
        self.dl["file"].close()
        if why:
            self.log(severity, f"{self.dl['name']}：{why}")
        self.dl = None
        self.dl_state()

    async def mission_new(self, m):
        """MISSION_NEW → MISSION_INFO × N（名單可能超過一筆 record，所以分開送）。"""
        pw = codec.password_hash(m.get("password", "")) if m["auth_enabled"] else 0
        r = await self.command("MISSION_NEW", password=pw, args={
            "unix_ms": now_ms(), "utc_offset_min": int(datetime.now().astimezone().utcoffset().total_seconds() // 60),
            "purpose": m["purpose"], "auth_enabled": int(m["auth_enabled"]), "param_source": m["param_source"]})
        if r["result"] != "OK":
            return r
        self.st["mission_file"] = r["reply"].get("file_name")
        tf = codec.ENUM_ID["text_field"]
        texts = [(tf["MISSION_NAME"], 0, m["name"]), (tf["LOCATION"], 0, m.get("location", ""))]
        texts += [(tf["COMMANDER"], c["role"], c["name"]) for c in m.get("commanders", [])]
        texts += [(tf["OPERATOR"], 0, n) for n in m.get("operators", [])]
        for field, role, text in texts:
            if not text:
                continue
            ri = await self.command("MISSION_INFO", operator=0xFF, password=pw, args={"field": field, "role": role, "text": text})
            if ri["result"] != "OK":
                return {**ri, "zh": f"任務已建立，但寫入「{text}」失敗：{ri['zh']}"}
        return r

    async def handle(self, m):
        k = m.get("k")
        if k == "cmd":
            return await self.command(m["name"], m.get("args"), m.get("operator", 0), m.get("password", ""), m.get("confirm", 0))
        if k == "mission_new":
            return await self.mission_new(m)
        if k == "download":
            return await self.download(m)
        if k == "hil":
            op = m.get("op")
            if op == "load":
                return self.hil.load(m.get("file", ""))
            if op == "start":
                return await self.hil.start(m, m.get("baro_hz"))
            if op == "stop":
                return await self.hil.stop()
            return {"result": "OK", "zh": "", "hil": self.hil.info()}
        if k == "ports":
            return {"result": "OK", "ports": [{"device": p.device, "desc": p.description} for p in serial.tools.list_ports.comports()]}
        if k == "serial":
            if self.serial:
                self.serial.close()
                self.serial = None
            if m.get("port"):
                try:
                    self.serial = SerialLink(self, m["port"])
                except (serial.SerialException, OSError, ValueError) as e:
                    self.link_changed()
                    return {"result": "FAIL", "zh": f"無法開啟 {m['port']}：{e}"}
            self.link_changed()
            return {"result": "OK", "zh": "已更新 serial"}
        if k == "wifi":
            if self.wifi:
                self.wifi.close()
                self.wifi = None
            if m.get("host"):
                host, _, port = m["host"].partition(":")
                self.wifi = WifiLink(self, host, int(port or WIFI_PORT))
            self.link_changed()
            return {"result": "OK", "zh": "已更新 WiFi"}
        return {"result": "UNKNOWN", "zh": f"未知要求 {k}"}


# ---------------------------------------------------------------------------
# HTTP + 瀏覽器 WebSocket
# ---------------------------------------------------------------------------
async def browser(mcc, reader, writer):
    mcc.clients.add(writer)
    writer.write(ws.build(ws.TEXT, json.dumps({"k": "batch", "items": [mcc.snapshot()]}, ensure_ascii=False).encode()))

    async def run(m):
        r = await mcc.handle(m)
        writer.write(ws.build(ws.TEXT, json.dumps({"k": "reply", "rid": m.get("rid"), **r}, ensure_ascii=False).encode()))

    try:
        while True:
            op, data = await ws.read(reader)
            if op == ws.CLOSE:
                break
            if op == ws.TEXT:
                asyncio.ensure_future(run(json.loads(data)))
    except (asyncio.IncompleteReadError, ConnectionError, OSError):
        pass
    finally:
        mcc.clients.discard(writer)
        writer.close()


async def http(mcc, reader, writer):
    try:
        head = (await reader.readuntil(b"\r\n\r\n")).decode("latin-1").split("\r\n")
        path = head[0].split(" ")[1].split("?")[0]
        headers = {h.split(":", 1)[0].strip().lower(): h.split(":", 1)[1].strip() for h in head[1:] if ":" in h}
        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            await ws.server_handshake(writer, headers)
            return await browser(mcc, reader, writer)
        if path == "/protocol.json":
            body, ctype = json.dumps(PROTOCOL, ensure_ascii=False).encode(), "application/json"
        else:
            f = (WEB / (path.lstrip("/") or "index.html")).resolve()
            if WEB not in f.parents or not f.is_file():
                writer.write(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n")
                return
            body, ctype = f.read_bytes(), mimetypes.guess_type(f.name)[0] or "application/octet-stream"
        writer.write(f"HTTP/1.1 200 OK\r\nContent-Type: {ctype}; charset=utf-8\r\nContent-Length: {len(body)}\r\n"
                     "Cache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)
        await writer.drain()
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, IndexError, ConnectionError, OSError):
        pass
    finally:
        if writer not in mcc.clients:
            writer.close()


async def main():
    ap = argparse.ArgumentParser(description="Mission Control Center（最小版）")
    ap.add_argument("--port", type=int, default=8150, help="GUI 的 HTTP port（預設 8150）")
    ap.add_argument("--serial", help="啟動時連線的 serial port，例如 COM5；假航電用 socket://127.0.0.1:7000")
    ap.add_argument("--wifi", help="啟動時連線的 ESP32 位址，例如 192.168.4.1")
    ap.add_argument("--no-browser", action="store_true", help="不要自動開啟瀏覽器")
    a = ap.parse_args()

    mcc = MCC(asyncio.get_running_loop())
    server = await asyncio.start_server(lambda r, w: http(mcc, r, w), ["127.0.0.1", "::1"], a.port)   # localhost 可能解析成 IPv6
    url = f"http://127.0.0.1:{a.port}"
    print(f"MCC 已啟動：{url}（Ctrl+C 結束）")
    if a.serial:
        print(await mcc.handle({"k": "serial", "port": a.serial}))
    if a.wifi:
        await mcc.handle({"k": "wifi", "host": a.wifi})
    if not a.no_browser:
        webbrowser.open(url)
    asyncio.ensure_future(mcc.flush_loop())
    asyncio.ensure_future(mcc.tick_loop())
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
