"""Record 編碼 / 解碼與單位換算。全部依 protocol.py（由 protocol.yaml 產生）查表，不另寫對照表。

格式：[SYNC 0xA5][TYPE u8][LEN u8][PAYLOAD（t u32 開頭）][CRC16 CCITT-FALSE，範圍 TYPE..PAYLOAD]
"""
import math
import statistics
import struct
import zlib
from collections import deque

from protocol import PROTOCOL as P

SYNC = P["sync"]
FMT = {"u8": "B", "i8": "b", "u16": "H", "i16": "h", "u32": "I", "i32": "i", "u64": "Q", "bool": "B"}
SCALAR = set(FMT)

REC = {r["name"]: r for r in P["records"]}
REC_BY_ID = {r["id"]: r for r in P["records"]}
CMD = {c["name"]: c for c in P["commands"]}
CMD_BY_ID = {c["id"]: c for c in P["commands"]}
PARAM = {p["name"]: p for p in P["params"]}
PARAM_BY_ID = {p["id"]: p for p in P["params"]}
EVENT_BY_ID = {e["id"]: e for e in P["events"]}
EVENT_ID = {e["name"]: e["id"] for e in P["events"]}
ERROR_BY_CODE = {e["code"]: e for e in P["errors"]}
ENUM = {k: {v["id"]: v for v in vs} for k, vs in P["enums"].items()}
ENUM_ID = {k: {v["name"]: v["id"] for v in vs} for k, vs in P["enums"].items()}
STATUS_BITS = next(f["bits"] for f in REC["STATUS"]["fields"] if f["name"] == "flags")
IMU = P["sensors"]["imu"]


def base(t):
    return "u8" if str(t).startswith("enum:") else str(t)


def kv(item):
    (k, v), = item.items()
    return k, v


# ---------------------------------------------------------------------------
# Frame
# ---------------------------------------------------------------------------
def crc16(data, crc=0xFFFF):
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return crc


def password_hash(text):
    """任務密碼雜湊：CRC32（zlib）of UTF-8；空字串 = 0。只防誤觸，不是加密。"""
    return zlib.crc32(text.encode("utf-8")) if text else 0


def frame(type_id, t, body=b""):
    payload = struct.pack("<I", t & 0xFFFFFFFF) + body
    if len(payload) > 255:
        raise ValueError("payload 超過 255 bytes")
    head = bytes([type_id, len(payload)]) + payload
    return bytes([SYNC]) + head + struct.pack("<H", crc16(head))


class Parser:
    """Byte stream → 完整且 CRC 正確的 frame；壞掉的資料往後找下一個 SYNC。"""

    def __init__(self):
        self.buf = bytearray()
        self.bad = 0

    def feed(self, data):
        self.buf += data
        out = []
        while True:
            i = self.buf.find(SYNC)
            if i < 0:
                self.buf.clear()
                return out
            del self.buf[:i]
            if len(self.buf) < 3:
                return out
            n = self.buf[2] + 5
            if self.buf[2] < 4:
                del self.buf[:1]
                continue
            if len(self.buf) < n:
                return out
            f = bytes(self.buf[:n])
            if crc16(f[1:-2]) == struct.unpack_from("<H", f, n - 2)[0]:
                out.append(f)
                del self.buf[:n]
            else:
                self.bad += 1
                del self.buf[:1]


# ---------------------------------------------------------------------------
# 欄位編碼 / 解碼（可變長度：str8、bytes、list8）
# ---------------------------------------------------------------------------
def unpack_fields(fields, data, off=0):
    """fields: [(name, type, of)]；回傳 (dict, 新 offset)。"""
    out = {}
    for name, t, of in fields:
        t = base(t)
        if t in SCALAR:
            out[name] = struct.unpack_from("<" + FMT[t], data, off)[0]
            off += struct.calcsize(FMT[t])
        elif t == "str8":
            n = data[off]
            out[name] = data[off + 1:off + 1 + n].decode("utf-8", "replace")
            off += 1 + n
        elif t == "list8":
            n, off = data[off], off + 1
            items = []
            sub = [(k, v, None) for k, v in of.items()]
            for _ in range(n):
                item, off = unpack_fields(sub, data, off)
                items.append(item)
            out[name] = items
        else:   # bytes
            out[name] = bytes(data[off:])
            off = len(data)
    return out, off


def pack_fields(spec, values):
    """spec: [{name: type}]（commands.args）；values: dict。"""
    b = b""
    for item in spec or []:
        name, t = kv(item)
        t, v = base(t), values.get(name, 0)
        if t in SCALAR:
            b += struct.pack("<" + FMT[t], int(v))
        elif t == "str8":
            s = str(v).encode("utf-8")[:200]
            b += bytes([len(s)]) + s
        else:
            raise ValueError(f"不支援的參數型別 {t}")
    return b


def decode(f):
    """frame → dict：{type, t, 欄位...}；未知 type 只回 type id。"""
    r = REC_BY_ID.get(f[1])
    payload = f[3:-2]
    if not r:
        return {"type": f"0x{f[1]:02X}", "t": struct.unpack_from("<I", payload)[0]}
    fields = [("t", "u32", None)] + [(x["name"], x["type"], x.get("of")) for x in r["fields"]]
    try:
        d, _ = unpack_fields(fields, payload)
    except (struct.error, IndexError):
        return {"type": r["name"], "t": struct.unpack_from("<I", payload)[0], "bad": True}
    d["type"] = r["name"]
    for k, v in d.items():
        if isinstance(v, bytes):
            d[k] = v.hex()
    return d


def encode_cmd(name, seq, password=0, args=None, t=0):
    c = CMD[name]
    body = struct.pack("<BBI", seq & 0xFF, c["id"], password) + pack_fields(c.get("args"), args or {})
    return frame(REC["CMD"]["id"], t, body)


def decode_reply(cmd_id, hexdata):
    data = bytes.fromhex(hexdata or "")
    c = CMD_BY_ID.get(cmd_id)
    if not c or not data:
        return {}
    if c["name"] == "FILE_LIST":
        out, off = {"total": data[0], "entries": []}, 1
        while off < len(data):
            e, off = unpack_fields([("size", "u32", None), ("name", "str8", None)], data, off)
            out["entries"].append(e)
        return out
    try:
        return unpack_fields([(*kv(x), None) for x in c.get("reply") or []], data)[0]
    except (struct.error, IndexError):
        return {"raw": hexdata}


# ---------------------------------------------------------------------------
# 說明文字（事件 / 錯誤）
# ---------------------------------------------------------------------------
def error_info(code):
    e = ERROR_BY_CODE.get(code)
    dom, sev = code >> 12, (code >> 10) & 3
    return {"code": code, "domain": ENUM["domain"].get(dom, {}).get("name", str(dom)),
            "severity": ENUM["severity"][sev]["name"],
            "name": e["name"] if e else f"0x{code:04X}", "zh": e["zh"] if e else "未知錯誤"}


def describe_event(code, value):
    """→ {severity, domain, name, zh}。domain 用來在終端機顯示。"""
    if code == 4:   # ERROR
        return error_info(value & 0xFFFF)
    e = EVENT_BY_ID.get(code, {"name": f"EVENT_{code}", "zh": "未知事件"})
    zh, sev = e["zh"], "INFO"
    if code == 2:
        zh += f"：{ENUM['state'].get(value, {}).get('zh', value)}"
    elif code == 3:
        zh += f"：{ENUM['link'].get(value, {}).get('zh', value)}"
    elif code == 6:
        miss = [s for b, s in ((1, "實體插銷未拔出"), (2, "RECOVERY_ENABLE 關閉")) if value & b]
        zh, sev = f"{zh}（{'、'.join(miss) or '—'}）", "CAUTION"
    elif code in (5, 7):
        zh, sev = f"{zh} {value} ms", "ADVISORY"
    elif code == 8:
        zh, sev = f"{zh}（{'DISARM' if value else 'NO-GO'}）", "ADVISORY"
    elif code == 13:
        bad = [s for b, s in ((1, "RECOVERY 腳不是 LOW"), (2, "SD 寫入失敗"), (4, "檔案有 CRC 錯誤")) if not value & b]
        zh, sev = f"{zh}（{'檢查全部通過' if not bad else '、'.join(bad)}）", "INFO" if not bad else "CAUTION"
    elif code == 10:
        v = [((value >> s) & 0x3FF) - (0x400 if (value >> s) & 0x200 else 0) for s in (0, 10, 20)]
        zh += f" x={v[0]} y={v[1]} z={v[2]} LSB"
    elif code == 18:
        zh, sev = f"{zh}：{ENUM['state'].get(value, {}).get('zh', value)}", "CAUTION"
    elif code == 19:
        zh += f" {value / 100:.1f} m"
    elif code in (9, 11, 14):
        zh += f" {value}"
    return {"severity": sev, "domain": "EVENT", "name": e["name"], "zh": zh}


def flags_dict(flags):
    return {b: bool(flags >> i & 1) for i, b in enumerate(STATUS_BITS) if b}


# ---------------------------------------------------------------------------
# 單位換算（MCC 負責，見 docs/design/04-protocol.md §1）
# ---------------------------------------------------------------------------
class Median5:
    """最近 5 筆的中間值：剔除氣壓計的突波（同韌體 fsm.h baroMedian；02 §4.2）。"""

    def __init__(self):
        self.w = deque(maxlen=5)

    def __call__(self, v, reset=False):
        self.w.extend([v] * 5 if reset or not self.w else [v])
        return statistics.median(self.w)


class Units:
    """SENSOR / TLM 原始整數 → 物理量；校準參數、軸向、QNH 從目前參數表取。"""

    def __init__(self, params):
        self.params = params          # {param_id: raw value}，由 MCC 狀態維護
        self.alt_f = None
        self.vel = 0.0
        self.ground_pa = None         # EVENT GROUND_ZERO（地面氣壓基準）
        self.last_t = None
        self.median = Median5()
        self.hil = False              # HIL / SIL：注入理想數據，不套用加速度計校準（同 fsm.h accMg）

    def pv(self, name):
        p = PARAM[name]
        return self.params.get(p["id"], p["default"])

    def msl(self, pa):
        """氣壓 Pa → 海拔 m（ISA，以目前的 QNH 為海平面氣壓）。地面站所有畫面與匯出的高度都是這個值。"""
        return 44330.0 * (1 - (pa / (self.pv("QNH") * 10)) ** 0.190295) if pa > 0 else 0.0

    def sensor(self, r):
        ax = [(r[k] if self.hil else (r[k] - self.pv(f"ACC_OFS_{k[1].upper()}")) * self.pv(f"ACC_GAIN_{k[1].upper()}") * 1e-4)
              / IMU["acc_lsb_per_g"] for k in ("ax", "ay", "az")]
        gy = [(r[k] - self.pv(f"GYRO_BIAS_{k[1].upper()}")) / IMU["gyro_lsb_per_dps"] for k in ("gx", "gy", "gz")]
        up = self.pv("IMU_AXIS_UP")
        axial = ax[up // 2] * (-1 if up % 2 else 1)
        restart = self.last_t is None or r["t"] <= self.last_t
        pa = self.median(r["pressure"] / 256, restart)   # 剔除突波；CSV 另寫未剔除的值（export.py）
        alt = self.msl(pa)
        # MCC 顯示用的簡單濾波（不影響機上判斷）
        if restart:
            self.alt_f, self.vel = alt, 0.0
        else:
            dt = (r["t"] - self.last_t) / 1000
            prev = self.alt_f
            self.alt_f += 0.3 * (alt - self.alt_f)
            self.vel += 0.2 * ((self.alt_f - prev) / dt - self.vel)
        self.last_t = r["t"]
        return {"acc_g": [round(v, 3) for v in ax], "gyro_dps": [round(v, 2) for v in gy],
                "axial_g": round(axial, 3), "g_total": round(math.sqrt(sum(v * v for v in ax)), 3),
                "pressure_hpa": round(pa / 100, 2), "temp_c": r["temperature"] / 100,
                "alt_m": round(alt, 2), "vel_ms": round(self.vel, 2)}
