"""任務檔案室：data/ 的 4 類任務資料夾、OpenRocket 模擬清單、回放數據。

    data/<類別>/<任務編號>/<任務編號>.bin    原始任務檔（永不修改）
                           <任務編號>.csv    export.py 轉出的時間序列
                           <任務編號>.json   任務資訊（名稱、裝置、對應的模擬、統計…）
    任務編號 = 建立時的電腦時間 YYYYMMDDhhmmss；類別 = protocol.yaml purpose 的 folder（flight / test / hil / sil）
    simulation/<模擬>/<模擬>.ork、openrocket/<名稱>.csv（OpenRocket 匯出）、sensor/<名稱>.csv（轉換結果）、plot/<名稱>.png
"""
import csv
import json
import shutil
from datetime import datetime
from pathlib import Path

import codec
import export

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
SIM = ROOT / "simulation"
PURPOSE = {v["name"]: v for v in codec.P["enums"]["purpose"]}
CATS = [v["folder"] for v in codec.P["enums"]["purpose"]]          # flight, test, hil, sil
CAT_ZH = {v["folder"]: v["zh"] for v in codec.P["enums"]["purpose"]}
MOVES = {"flight": "test", "test": "flight", "hil": "sil", "sil": "hil"}   # 只能在同一組之間移動


def safe_id(mid):
    return isinstance(mid, str) and len(mid) == 14 and mid.isdigit()


def find(mid):
    """任務編號 → 資料夾（不存在回 None）。"""
    if not safe_id(mid):
        return None
    return next((DATA / c / mid for c in CATS if (DATA / c / mid).is_dir()), None)


def id_from_ms(unix_ms, utc_offset_min):
    return datetime.utcfromtimestamp(unix_ms / 1000 + utc_offset_min * 60).strftime("%Y%m%d%H%M%S")


def free_time(unix_ms, utc_offset_min):
    """建立任務前：任務編號（建立時間）重複就加 1 s，直到沒有重複。→ 新的 unix_ms。"""
    while find(id_from_ms(unix_ms, utc_offset_min)):
        unix_ms += 1000
    return unix_ms


def meta(mid):
    d = find(mid)
    f = d and d / f"{mid}.json"
    return json.loads(f.read_text(encoding="utf-8")) if f and f.exists() else None


def write_meta(mid, m, cat=None):
    d = find(mid) or DATA / cat / mid
    d.mkdir(parents=True, exist_ok=True)
    (d / f"{mid}.json").write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")


def create(cat, mid, info):
    """建立任務時先寫一份 JSON（名稱、裝置、模擬、參數來源），下載轉換後由 export.py 補齊。"""
    write_meta(mid, {"format": export.FORMAT_JSON, "id": mid, "category": cat, "mission": info.get("mission", {}),
                     "simulation": info.get("simulation"), "param_source": info.get("param_source")}, cat)


def bin_path(mid, cat=None):
    d = find(mid) or DATA / cat / mid
    d.mkdir(parents=True, exist_ok=True)
    return d / f"{mid}.bin"


def listing(cat):
    """抽屜的表格：一列一個任務。"""
    out = []
    base = DATA / cat
    for i, d in enumerate(sorted((p for p in base.iterdir() if p.is_dir() and safe_id(p.name)), reverse=True) if base.is_dir() else []):
        mid = d.name
        m = meta(mid) or {}
        sim = m.get("simulation") or {}
        out.append({"no": i + 1, "id": mid, "time": datetime.strptime(mid, "%Y%m%d%H%M%S").strftime("%Y-%m-%d %H:%M:%S"),
                    "name": m.get("mission", {}).get("name", ""), "device": m.get("mission", {}).get("device", ""),
                    "bin": (d / f"{mid}.bin").exists(), "csv": (d / f"{mid}.csv").exists(),
                    "sim_folder": sim.get("folder"), "sim_name": sim.get("sim"),
                    "summary": m.get("summary")})
    return out


def move(mid, to):
    d = find(mid)
    if not d:
        return {"result": "FAIL", "zh": "找不到任務"}
    if MOVES.get(d.parent.name) != to:
        return {"result": "FAIL", "zh": f"只能在 實際飛行↔實際測試、HIL↔SIL 之間移動"}
    (DATA / to).mkdir(parents=True, exist_ok=True)
    shutil.move(str(d), str(DATA / to / mid))
    m = meta(mid)
    if m:
        m["category"] = to
        write_meta(mid, m)
    return {"result": "OK", "zh": f"已移動到 {CAT_ZH[to]}"}


def rename(mid, name):
    m = meta(mid)
    if m is None:
        return {"result": "FAIL", "zh": "找不到任務資訊"}
    m.setdefault("mission", {})["name"] = name.strip()[:60]
    write_meta(mid, m)
    return {"result": "OK", "zh": "已重新命名（原始 .bin 內的名稱不變）"}


def delete(ids):
    """刪除任務：整個資料夾移到 data/.trash/<類別>/<任務編號>/（不在檔案室顯示，需要時手動搬回來）。"""
    done = []
    for mid in ids:
        d = find(mid)
        if not d:
            continue
        dest = DATA / ".trash" / d.parent.name / mid
        dest.parent.mkdir(parents=True, exist_ok=True)
        if dest.exists():
            shutil.rmtree(dest)
        shutil.move(str(d), str(dest))
        done.append(mid)
    if not done:
        return {"result": "FAIL", "zh": "找不到任務"}
    return {"result": "OK", "zh": f"已刪除 {len(done)} 個任務（移到 data/.trash/，可手動救回）"}


def reveal(path):
    """用這台電腦的預設程式開啟（資料夾 → 檔案總管；CSV → Excel 等）。地面站只在本機執行。"""
    import os
    import subprocess
    import sys
    if sys.platform.startswith("win"):
        os.startfile(path)  # noqa: S606
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])
    return {"result": "OK", "zh": f"已開啟 {path.name}"}


def open_mission(mid):
    d = find(mid)
    return reveal(d) if d else {"result": "FAIL", "zh": "找不到任務"}


def open_sim(folder, sim):
    p = sim_paths(folder, sim)
    return reveal(p["csv"]) if p else {"result": "FAIL", "zh": "找不到 OpenRocket 匯出檔"}


def convert(mid):
    d = find(mid)
    if not d or not (d / f"{mid}.bin").exists():
        return {"result": "FAIL", "zh": "沒有 .bin"}
    export.export(d / f"{mid}.bin")
    return {"result": "OK", "zh": "已轉出 CSV＋JSON"}


# ---------------------------------------------------------------------------
# 回放數據：CSV → 欄位陣列（瀏覽器端再濾波、繪圖）
# ---------------------------------------------------------------------------
def replay(mid):
    d = find(mid)
    if not d:
        return {"result": "FAIL", "zh": "找不到任務"}
    if not (d / f"{mid}.csv").exists():
        if not (d / f"{mid}.bin").exists():
            return {"result": "FAIL", "zh": "沒有任務檔（.bin）"}
        export.export(d / f"{mid}.bin")
    cols = {c: [] for c in export.CSV_COLUMNS}
    with open(d / f"{mid}.csv", encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            for c in cols:
                v = row.get(c, "")
                if c in ("state", "pc_time"):
                    cols[c].append(v)
                else:
                    cols[c].append(float(v) if v not in ("", None) else None)
    return {"result": "OK", "meta": meta(mid), "cols": cols}


# ---------------------------------------------------------------------------
# OpenRocket 模擬
# ---------------------------------------------------------------------------
def sims():
    """每個 OpenRocket 匯出檔一列；used_by = 用過它的 HIL / SIL 任務。"""
    used = {}
    for cat in ("hil", "sil"):
        for r in listing(cat):
            if r["sim_folder"]:
                used.setdefault((r["sim_folder"], r["sim_name"]), []).append({"id": r["id"], "cat": cat, "name": r["name"]})
    out = []
    for folder in sorted(p for p in SIM.iterdir() if p.is_dir()) if SIM.is_dir() else []:
        orks = [p.name for p in folder.glob("*.ork")]
        for f in sorted((folder / "openrocket").glob("*.csv")):
            sensor = folder / "sensor" / f.name
            info = {}
            if sensor.exists():
                import sensor_csv
                try:
                    info = sensor_csv.read_meta(sensor)
                except ValueError:
                    info = {}
            if info:
                info["suggest"] = sensor_csv.suggest(info)   # 依目前的算法重算（舊的轉換檔只有 APOGEE_PREDICT_MS）
            out.append({"folder": folder.name, "ork": orks[0] if orks else None, "sim": f.stem,
                        "sensor": sensor.exists(), "plot": (folder / "plot" / f"{f.stem}.png").exists(),
                        "info": {k: info.get(k) for k in ("apogee_m", "max_axial_g", "apogee_from_boost_ms",
                                                          "chute_descent_ms", "events_ms", "suggest", "hz")},
                        "used_by": used.get((folder.name, f.stem), [])})
    return out


def sim_paths(folder, sim):
    base = (SIM / folder).resolve()
    if SIM.resolve() not in base.parents or not (base / "openrocket" / f"{sim}.csv").is_file():
        return None
    return {"csv": base / "openrocket" / f"{sim}.csv", "sensor": base / "sensor" / f"{sim}.csv",
            "plot": base / "plot" / f"{sim}.png"}


def sim_convert(folder, sim, extend_descent=None):
    """OpenRocket CSV → 感測器層級 CSV ＋ 比對圖。格式錯誤回 result = FORMAT（畫面顯示匯出教學）。"""
    import openrocket
    p = sim_paths(folder, sim)
    if not p:
        return {"result": "FAIL", "zh": "找不到 OpenRocket 匯出檔"}
    try:
        info = openrocket.run(p["csv"], p["sensor"], plot_png=p["plot"], extend_descent_mps=extend_descent)
    except SystemExit as e:
        return {"result": "FORMAT", "zh": str(e)}
    except (ValueError, OSError, IndexError) as e:
        return {"result": "FORMAT", "zh": f"讀取失敗：{e}"}
    return {"result": "OK", "zh": "已轉換", "info": info}


def sim_series(folder, sim):
    """OpenRocket 原始曲線（校準頁「從模擬選值」用）：時間、高度、垂直速度、垂直加速度、事件。"""
    import openrocket
    p = sim_paths(folder, sim)
    if not p:
        return {"result": "FAIL", "zh": "找不到 OpenRocket 匯出檔"}
    try:
        c, ev = openrocket.read_openrocket(p["csv"])
    except SystemExit as e:
        return {"result": "FORMAT", "zh": str(e)}
    step = max(1, len(c["t"]) // 1500)
    pick = lambda a: [round(float(x), 3) for x in a[::step]]  # noqa: E731
    return {"result": "OK", "t": pick(c["t"]), "alt": pick(c["alt"]), "vz": pick(c["vz"]), "az": pick(c["az"]),
            "events": ev}
