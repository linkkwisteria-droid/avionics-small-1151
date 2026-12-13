"""感測器層級 CSV（simulation/README.md）的讀寫。只用標準函式庫，HIL / SIL 注入也用這支。

檔頭是「# key: JSON 值」的註解行（來源、取樣率、軸向、事件時間…），接著一行欄位名稱，之後每行一筆：
    t_ms, ax, ay, az, gx, gy, gz, pressure, temperature, liftoff_pin
數值與航電 SENSOR / HIL_* record 相同：MPU6050 原始整數、氣壓 Pa × 256、溫度 0.01 °C、離架插銷 1 = 已拔出
（liftoff_pin 只記錄模擬的離架時間供比對，HIL 不注入）。
"""
import json
import re
import zipfile
from pathlib import Path

COLUMNS = ["t_ms", "ax", "ay", "az", "gx", "gy", "gz", "pressure", "temperature", "liftoff_pin"]
FORMAT = "sensor-csv 1"


def write(path, rows, meta):
    """rows：每筆依 COLUMNS 順序的整數 tuple；meta：dict（寫成檔頭註解）。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for k, v in {"format": FORMAT, **meta}.items():
            f.write(f"# {k}: {json.dumps(v, ensure_ascii=False)}\n")
        f.write(",".join(COLUMNS) + "\n")
        for r in rows:
            f.write(",".join(str(int(x)) for x in r) + "\n")


def read(path):
    """→ (meta, rows)。rows 為 int tuple 的 list，欄位順序同 COLUMNS。"""
    meta, rows = {}, []
    with open(path, encoding="utf-8") as f:
        for line in f:
            if line.startswith("#"):
                k, _, v = line[1:].partition(":")
                try:
                    meta[k.strip()] = json.loads(v)
                except json.JSONDecodeError:
                    meta[k.strip()] = v.strip()
            elif line[:1].isdigit() or line[:1] == "-":
                rows.append(tuple(int(x) for x in line.split(",")))
            elif line.strip() and line.strip().split(",") != COLUMNS:
                raise ValueError(f"{path}：欄位應為 {','.join(COLUMNS)}")
    if meta.get("format") != FORMAT:
        raise ValueError(f"{path}：不是感測器層級 CSV（format = {meta.get('format')}）")
    return meta, rows


def launch_alt(folder):
    """simulation/<模擬>/ 裡 .ork 的發射場海拔（m，OpenRocket 發射條件）；沒有 .ork 或讀不到回 None。"""
    for ork in sorted(Path(folder).glob("*.ork")):
        try:
            with zipfile.ZipFile(ork) as z:
                xml = z.read(next(n for n in z.namelist() if n.endswith((".ork", ".xml")))).decode("utf-8", "replace")
        except (zipfile.BadZipFile, StopIteration):
            xml = ork.read_text(encoding="utf-8", errors="replace")   # 未壓縮的 .ork 就是 XML
        except OSError:
            continue
        m = re.search(r"<launchaltitude>\s*([-+\d.eE]+)", xml)
        if m:
            return float(m.group(1))
    return None


def qnh_hpa(rows, alt_m):
    """發射架上的第一筆氣壓＋發射場海拔 → 海平面氣壓（hPa，標準大氣；與 codec.Units.msl 互為反函數）。"""
    p0 = rows[0][COLUMNS.index("pressure")] / 256 / 100
    return p0 / (1 - (alt_m or 0) / 44330.0) ** (1 / 0.190295)


def suggest(info):
    """OpenRocket 摘要 → 建議的飛行參數（建立任務「OpenRocket 匯入並計算」與參數視窗「從 OpenRocket 模擬帶入」共用）。
    判斷標準刻意放低一點，寧可早點判定發射、晚點判定開傘：
      APOGEE_PREDICT_MS = BOOST → 頂點時間（取整到 100 ms）
      LAUNCH_ACC_MG     = 最大軸向比力 ÷ 3（至少 1.5 g）
      CHUTE_SPEED_CMS   = 開傘下降速率 × 1.5（沒有開傘段就不給）
    """
    from protocol import PROTOCOL
    rng = {p["name"]: (p["min"], p["max"]) for p in PROTOCOL["params"]}
    clamp = lambda k, v: int(max(rng[k][0], min(rng[k][1], v)))  # noqa: E731
    out = {}
    if info.get("apogee_from_boost_ms"):
        out["APOGEE_PREDICT_MS"] = clamp("APOGEE_PREDICT_MS", round(info["apogee_from_boost_ms"], -2))
    if info.get("max_axial_g"):
        out["LAUNCH_ACC_MG"] = clamp("LAUNCH_ACC_MG", max(1500, round(info["max_axial_g"] * 1000 / 3, -2)))
    if info.get("chute_descent_ms"):
        out["CHUTE_SPEED_CMS"] = clamp("CHUTE_SPEED_CMS", round(info["chute_descent_ms"] * 150, -2))
    return out


def read_meta(path):
    """只讀檔頭（任務檔案室列出模擬時用）。"""
    meta = {}
    with open(path, encoding="utf-8") as f:
        for line in f:
            if not line.startswith("#"):
                break
            k, _, v = line[1:].partition(":")
            try:
                meta[k.strip()] = json.loads(v)
            except json.JSONDecodeError:
                meta[k.strip()] = v.strip()
    if meta.get("format") != FORMAT:
        raise ValueError(f"{path}：不是感測器層級 CSV")
    return meta
