"""任務檔（.bin）→ CSV（Excel 可開）＋ JSON（任務資訊與統計）。原始 .bin 永不修改。

    python ground-station/export.py data/flight/20261212093000/20261212093000.bin

輸出放在 .bin 旁邊：<id>.csv、<id>.json（已存在的 JSON 只更新 export 產生的欄位，保留任務檔案室寫入的
name / simulation 等欄位）。格式見 data/README.md §2。
"""
import csv
import json
import sys
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

import codec
from codec import ENUM, P

FORMAT_JSON = "mission-json 2"   # v2（2026-12-12）：altitude_m、最高高度改為海拔
CSV_COLUMNS = ["t_s", "pc_time", "state", "ax_g", "ay_g", "az_g", "gx_dps", "gy_dps", "gz_dps",
               "pressure_hpa", "temperature_c", "altitude_m", "vbat_v"]
TF = {v["id"]: v["name"] for v in P["enums"]["text_field"]}
ST = ENUM["state"]


def read_frames(path):
    """→ (frames, bad)：CRC 正確的 frame（依檔案順序）與 CRC 錯誤次數。"""
    p = codec.Parser()
    frames = p.feed(Path(path).read_bytes())
    return frames, p.bad


def verify(path):
    """下載後檢查：→ {size, crc32, frames, bad}。"""
    data = Path(path).read_bytes()
    p = codec.Parser()
    frames = p.feed(data)
    return {"size": len(data), "crc32": zlib.crc32(data), "frames": len(frames), "bad": p.bad,
            "header": bool(frames) and frames[0][1] == codec.REC["HEADER"]["id"]}


def time_map(boots, syncs, end_t):
    """每段開機（以 BOOT 分段）各自的「電腦時間 − 任務時間」；回放用來把任務時間換成電腦時間。
    沒有 TIME_SYNC 的一段無法推算（None，畫面顯示 ?）；關機時間 = 相鄰兩段的差。"""
    edges = [0] + [b["t_ms"] for b in boots] + [end_t + 1]
    segs = []
    for i in range(len(edges) - 1):
        a, b = edges[i], edges[i + 1]
        s = next((s for s in syncs if a <= s["t_ms"] < b), None)
        segs.append({"from_ms": a, "offset_ms": s["unix_ms"] - s["t_ms"] if s else None})
    for i, b in enumerate(boots):
        prev, cur = segs[i]["offset_ms"], segs[i + 1]["offset_ms"]
        b["pc_unix_ms"] = cur + b["t_ms"] if cur is not None else None
        b["off_s"] = round((cur - prev) / 1000, 1) if cur is not None and prev is not None else None
    return segs


def export(bin_path, meta_extra=None):
    """→ (csv_path, json_path)。"""
    bin_path = Path(bin_path)
    frames, bad = read_frames(bin_path)
    recs = [codec.decode(f) for f in frames]
    params = {}
    units = codec.Units(params)
    header, texts, events, states, syncs, boots, changes = None, {}, [], [], [], [], []
    initial = None
    rows, vbat, state = [], None, 0
    max_t = 0
    for r in recs:
        typ, t = r["type"], r.get("t", 0)
        max_t = max(max_t, t)
        if r.get("bad"):
            continue
        if typ == "HEADER":
            header = {k: v for k, v in r.items() if k not in ("type", "t")}
            units.hil = header.get("purpose") in (codec.ENUM_ID["purpose"]["HIL"], codec.ENUM_ID["purpose"]["SIL"])
        elif typ == "HEADER_TEXT":
            texts[TF.get(r["field"], str(r["field"]))] = r["text"]
        elif typ == "PARAM_DUMP":
            for e in r["entries"]:
                params[e["param_id"]] = e["value"]
            if initial is None:
                initial = dict(params)
        elif typ == "PARAM":
            params[r["param_id"]] = r["new"]
            changes.append({"t_ms": t, "param": codec.PARAM_BY_ID.get(r["param_id"], {}).get("name", r["param_id"]),
                            "old": r["old"], "new": r["new"]})
        elif typ == "TIME_SYNC":
            syncs.append({"t_ms": t, "unix_ms": r["unix_ms"]})
        elif typ == "POWER":
            vbat = r["vbat"]
        elif typ == "STATUS":
            state = r["state"]
        elif typ == "EVENT":
            d = codec.describe_event(r["code"], r["value"])
            events.append({"t_ms": t, "code": r["code"], "value": r["value"], "name": d["name"], "zh": d["zh"],
                           "severity": d["severity"], "domain": d["domain"]})
            if r["code"] == codec.EVENT_ID["STATE_CHANGE"]:
                state = r["value"]
                states.append({"t_ms": t, "state": ST.get(r["value"], {}).get("name", r["value"])})
            elif r["code"] == codec.EVENT_ID["BOOT"]:
                boots.append({"t_ms": t, "reason": r["value"]})
            elif r["code"] == codec.EVENT_ID["GROUND_ZERO"]:
                units.ground_pa = r["value"]
        elif typ == "SENSOR":
            rows.append((t, state, vbat, r))
    segs = time_map(boots, syncs, max_t)
    rows.sort(key=lambda x: x[0])   # 發射前緩衝補寫的 SENSOR 時間戳較早

    tz = timezone(timedelta(minutes=(header or {}).get("utc_offset_min", 480)))

    def pc_time(t):
        seg = next((s for s in reversed(segs) if s["from_ms"] <= t), None)
        if not seg or seg["offset_ms"] is None:
            return ""
        return datetime.fromtimestamp((seg["offset_ms"] + t) / 1000, tz).isoformat(timespec="milliseconds")

    csv_path = bin_path.with_suffix(".csv")
    stats = {"max_acc_g": 0.0, "max_alt_m": None, "max_vel_ms": None}
    with open(csv_path, "w", encoding="utf-8-sig", newline="") as f:   # BOM：Excel 直接開不會亂碼
        w = csv.writer(f)
        w.writerow(CSV_COLUMNS)
        for t, st, vb, r in rows:
            u = units.sensor(r)
            pa = r["pressure"] / 256   # CSV 的氣壓與海拔不剔除突波（與 .bin 一致）；統計值與畫面用剔除後的
            w.writerow([f"{t / 1000:.3f}", pc_time(t), ST.get(st, {}).get("name", st), *u["acc_g"], *u["gyro_dps"],
                        round(pa / 100, 2), u["temp_c"], round(units.msl(pa), 2), "" if vb is None else vb / 1000])
            stats["max_acc_g"] = max(stats["max_acc_g"], u["g_total"])
            stats["max_alt_m"] = u["alt_m"] if stats["max_alt_m"] is None else max(stats["max_alt_m"], u["alt_m"])
            stats["max_vel_ms"] = max(stats["max_vel_ms"] or 0, u["vel_ms"])

    for i, s in enumerate(states):
        s["end_ms"] = states[i + 1]["t_ms"] if i + 1 < len(states) else max_t
        s["zh"] = ST.get(ENUM_STATE_ID.get(s["state"], -1), {}).get("zh", "")
    # APOGEE_ALT 是航電的離地高度（飛行判斷用）；加上地面（GROUND_ZERO）的海拔 → 頂點海拔
    apogee = next((e["value"] / 100 for e in events if e["name"] == "APOGEE_ALT"), None)
    if apogee is not None and units.ground_pa:
        apogee = round(apogee + units.msl(units.ground_pa), 2)
    pname = lambda d: {codec.PARAM_BY_ID[k]["name"]: v for k, v in (d or {}).items() if k in codec.PARAM_BY_ID}  # noqa: E731
    purpose = ENUM["purpose"].get((header or {}).get("purpose"), {})
    json_path = bin_path.with_suffix(".json")
    old = json.loads(json_path.read_text(encoding="utf-8")) if json_path.exists() else {}
    created = (header or {}).get("mission_created")
    out = {
        **old,
        "format": FORMAT_JSON,
        "id": bin_path.stem,
        "category": bin_path.parent.parent.name,
        "mission": {**old.get("mission", {}),
                    "name": old.get("mission", {}).get("name") or texts.get("MISSION_NAME", ""),
                    "location": texts.get("LOCATION", ""), "lead": texts.get("LEAD", ""),
                    "device": texts.get("DEVICE_NAME") or old.get("mission", {}).get("device", ""),
                    "purpose": purpose.get("name"), "purpose_zh": purpose.get("zh"),
                    "created_unix_ms": created,
                    "created": datetime.fromtimestamp(created / 1000, tz).isoformat(timespec="seconds") if created else None,
                    "utc_offset_min": (header or {}).get("utc_offset_min"),
                    "format_version": (header or {}).get("format_version")},
        "files": {"bin": bin_path.name, "csv": csv_path.name, "bin_size": bin_path.stat().st_size,
                  "bin_crc32": zlib.crc32(bin_path.read_bytes()), "bad_frames": bad, "sensor_rows": len(rows)},
        "header": header,
        "params": {"initial": pname(initial), "final": pname(params), "changes": changes},
        "states": states,
        "events": events,
        "boots": boots,
        "time_syncs": syncs,
        "time_segments": segs,
        "summary": {"duration_s": round(max_t / 1000, 1), "apogee_m": apogee, **stats,
                    "boost_t_ms": next((s["t_ms"] for s in states if s["state"] == "BOOST"), None),
                    "pyro": next(({"name": e["name"], "value": e["value"]} for e in events
                                  if e["name"] in ("RECOVERY_FIRE", "RECOVERY_WOULD_FIRE")), None)},
        "exported": datetime.now().astimezone().isoformat(timespec="seconds"),
        **(meta_extra or {}),
    }
    json_path.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    return csv_path, json_path


ENUM_STATE_ID = {v["name"]: k for k, v in ST.items()}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    c, j = export(sys.argv[1])
    print(f"已輸出 {c}\n       {j}")
