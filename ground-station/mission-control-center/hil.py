"""HIL 注入（docs/design/05-mission-control-center.md §模擬設定）。

數據：data/sim/*_sensor.csv（Data Center 由 OpenRocket 轉換，格式見 data/README.md §2）。
流程：
  1. start：先開始送「發射架段」（離架前 PREROLL_S 之前的數據，循環播放），再送 HIL_START。
  2. 航電進入 ARMED → 倒數 COUNTDOWN_S → 從離架前 PREROLL_S 開始播放到結尾，之後重複最後一筆。
  3. 航電回到 STANDBY（NO-GO / DISARM）→ 回到發射架段；HIL_STOP 或航電回到 LIVE → 停止送出。
送出用獨立執行緒＋perf_counter 計時：IMU 每筆都送、氣壓依 baro_hz 降頻；航電只取最新一筆（sample-and-hold）。
"""
import sys
import threading
import time
from pathlib import Path

import codec

ROOT = Path(__file__).resolve().parents[2]
SIM = ROOT / "data" / "sim"
sys.path.insert(0, str(ROOT / "ground-station" / "data-center"))
import sensor_csv  # noqa: E402

PREROLL_S = 2.0
COUNTDOWN_S = 3.0
ST = codec.ENUM_ID["state"]
SPEC = {n: (codec.REC[n]["id"], [{f["name"]: f["type"]} for f in codec.REC[n]["fields"]]) for n in ("HIL_IMU", "HIL_BARO")}


def hil_frame(name, row):
    """感測器層級 CSV 的一列 → HIL_IMU / HIL_BARO frame（欄位依 protocol.yaml）。"""
    rid, spec = SPEC[name]
    return codec.frame(rid, 0, codec.pack_fields(spec, dict(zip(sensor_csv.COLUMNS, row))))


def files():
    return sorted(p.name for p in SIM.glob("*_sensor.csv")) if SIM.is_dir() else []


class Hil:
    def __init__(self, mcc):
        self.mcc = mcc
        self.meta, self.rows, self.file = None, [], None
        self.phase = "idle"            # idle / pad / countdown / flight / hold
        self.i = 0
        self.flight_at = None          # countdown 結束時間（monotonic）
        self.running = False
        self.seen_hil = False          # 已看到航電回報 HIL 模式
        self.baro_hz = 50

    # --- 狀態（給瀏覽器） ---
    def info(self):
        m = self.meta or {}
        hz = m.get("hz", 1)
        return {"file": self.file, "phase": self.phase, "files": files(), "baro_hz": self.baro_hz,
                "t_s": round(self.rows[self.i][0] / 1000, 2) if self.rows else None,
                "duration_s": round(len(self.rows) / hz, 1) if self.rows else None,
                "meta": {k: m.get(k) for k in ("source", "hz", "axis_up", "axis_fwd", "noise", "events_ms", "apogee_m",
                                               "max_axial_g", "chute_descent_ms", "suggest", "synthetic_descent_mps")}}

    def _changed(self, phase=None, note=None):
        if phase:
            self.phase = phase
        if note:
            self.mcc.log("INFO", f"HIL：{note}")
        self.mcc.st["hil"] = self.info()
        self.mcc.dirty = True

    # --- 指令 ---
    def load(self, name):
        if self.running:
            return {"result": "BUSY", "zh": "HIL 進行中，先 hil stop"}
        path = (SIM / name).resolve()
        if SIM not in path.parents or not path.is_file():
            return {"result": "FAIL", "zh": f"找不到 data/sim/{name}"}
        try:
            self.meta, self.rows = sensor_csv.read(path)
        except (ValueError, OSError) as e:
            return {"result": "FAIL", "zh": str(e)}
        self.file, self.i = name, 0
        m, warn = self.meta, []
        for axis in ("IMU_AXIS_UP", "IMU_AXIS_FWD"):
            cur = codec.ENUM["axis"][self.mcc.units.pv(axis)]["name"]
            if m.get(axis.lower()[4:]) != cur:
                warn.append(f"{axis} 目前為 {cur}，數據檔用 {m.get(axis.lower()[4:])}")
        if m.get("protocol_version") != codec.P["version"]:
            warn.append(f"數據檔協定 v{m.get('protocol_version')} ≠ MCC v{codec.P['version']}")
        self._changed("idle", f"已載入 {name}（{len(self.rows) / m['hz']:.1f} s，{m['hz']} Hz）")
        return {"result": "OK", "zh": "已載入" + ("；⚠ " + "；".join(warn) if warn else ""), "hil": self.info()}

    async def start(self, auth, baro_hz=None):
        if not self.rows:
            return {"result": "FAIL", "zh": "尚未載入數據（hil load <檔名>）"}
        if self.running:
            return {"result": "BUSY", "zh": "HIL 已在進行中"}
        self.baro_hz = int(baro_hz or self.baro_hz)
        self.i, self.flight_at, self.running, self.seen_hil = 0, None, True, False
        self._changed("pad")
        threading.Thread(target=self._sender, daemon=True).start()
        r = await self.mcc.command("HIL_START", None, auth.get("operator", 0), auth.get("password", ""), auth.get("confirm", 0))
        if r["result"] != "OK":
            self.running = False
            self._changed("idle")
        else:
            self._changed(note="開始送出發射架段數據；ARM 後倒數 %d s 發射" % COUNTDOWN_S)
        return r

    async def stop(self):
        r = await self.mcc.command("HIL_STOP")
        self.halt("已停止")
        return r

    def halt(self, why):
        if self.running or self.phase != "idle":
            self.running = False
            self._changed("idle", why)

    # --- 依航電狀態切換段落（MCC 收到 STATUS / TLM / EVENT 時呼叫） ---
    def on_status(self, state, mode=None):
        if not self.running:
            return
        if mode == 1:
            self.seen_hil = True
        elif mode == 0 and self.seen_hil:       # 航電已回到 LIVE（HIL_STOP、重開機）
            return self.halt("航電已回到 LIVE 模式，停止送出")
        if state == ST["ARMED"] and self.phase == "pad":
            self.flight_at = time.monotonic() + COUNTDOWN_S
            self._changed("countdown", f"ARMED，{COUNTDOWN_S:.0f} s 後發射")
        elif state == ST["STANDBY"] and self.phase in ("countdown", "flight", "hold"):
            self.i, self.flight_at = 0, None
            self._changed("pad", "航電回到 STANDBY，改送發射架段")

    # --- 送出執行緒 ---
    def _sender(self):
        hz = self.meta["hz"]
        pad_end = max(1, int((self.meta["events_ms"]["LIFTOFF"] / 1000 - PREROLL_S) * hz))
        div = max(1, round(hz / self.baro_hz))
        period, nxt, k, last_ui = 1 / hz, time.perf_counter(), 0, 0.0
        while self.running:
            now = time.perf_counter()
            if now < nxt:
                time.sleep(min(nxt - now, 0.002))
                continue
            nxt = nxt + period if now - nxt < 0.1 else now + period   # 落後太多就重新對時
            ph = self.phase
            if ph == "countdown" and time.monotonic() >= self.flight_at:
                self.i, self.phase = pad_end, "flight"
                ph = "flight"
                self.mcc.loop.call_soon_threadsafe(self._changed, None, "發射：開始播放飛行數據")
            r = self.rows[self.i]
            self._send(hil_frame("HIL_IMU", r))
            if k % div == 0:
                self._send(hil_frame("HIL_BARO", r))
            k += 1
            if ph in ("pad", "countdown"):
                self.i = (self.i + 1) % pad_end
            elif self.i < len(self.rows) - 1:
                self.i += 1
            elif ph == "flight":
                self.phase = "hold"
                self.mcc.loop.call_soon_threadsafe(self._changed, None, "數據播放完畢，維持最後一筆")
            if now - last_ui > 0.5:
                last_ui = now
                self.mcc.loop.call_soon_threadsafe(self._changed)

    def _send(self, f):
        link = self.mcc.active
        if link is None:
            return
        if link is self.mcc.serial:
            link.send(f)
        else:
            self.mcc.loop.call_soon_threadsafe(link.send, f)
