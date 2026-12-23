"""參數檔：params/<名稱>.params.json（docs/design/03-parameters.md §3.3）。

任務設定「匯出參數檔…」把目前航電的參數存成一份；建立任務時「參數來源 = 參數檔」再送回航電。
參數用名稱存（編號調整也不影響）；raw = 原始整數（匯入只看這個），show / zh 給人看。
匯入時一律略過：危險參數（RECOVERY_ENABLE，要用時手動開）、QNH（每天不同，天氣 / HIL 自動設定）、
store: ram（陀螺儀零點，航電自動估計）；校準群組（cal）只有勾選「包含校準參數」才匯入（校準值跟著板子，不跟著火箭）。
"""
import json
import re
from datetime import datetime
from pathlib import Path

import codec
from protocol import PROTOCOL

DIR = Path(__file__).resolve().parents[1] / "params"
EXT = ".params.json"
FORMAT = "avionics-params/1"
NEVER = {"QNH"}


def safe_name(name):
    """檔名（不含附檔名）：Windows 不能用的字元換成 _；空白回 None。"""
    s = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", (name or "").strip()).strip(" .")[:60]
    return s or None


def path(name):
    s = safe_name(name)
    return s and DIR / f"{s}{EXT}"


def show(p, raw):
    if p["type"] == "bool":
        return "開" if raw else "關"
    if str(p["type"]).startswith("enum:"):
        return codec.ENUM[p["type"][5:]].get(raw, {}).get("zh", str(raw))
    v = raw * p.get("scale", 1)
    return f"{v:g}{(' ' + p['unit']) if p.get('unit') else ''}"


def listing():
    out = []
    for f in sorted(DIR.glob(f"*{EXT}")) if DIR.is_dir() else []:
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        out.append({"name": f.name[:-len(EXT)], "note": d.get("note", ""), "exported": d.get("exported", ""),
                    "source": d.get("source", {}), "count": len(d.get("params", {}))})
    return out


def save(name, params, source, note="", overwrite=False):
    """params = {id: raw}（MCC 收到的航電參數）。"""
    f = path(name)
    if not f:
        return {"result": "OUT_OF_RANGE", "zh": "請輸入檔名"}
    if not params:
        return {"result": "FAIL", "zh": "還沒有收到航電的參數（未連線？）"}
    if f.exists() and not overwrite:
        return {"result": "EXISTS", "zh": f"params/{f.name} 已存在"}
    out = {}
    for p in PROTOCOL["params"]:
        if p["id"] in params:
            out[p["name"]] = {"raw": params[p["id"]], "show": show(p, params[p["id"]]), "zh": p["zh"]}
    DIR.mkdir(exist_ok=True)
    head = json.dumps({"format": FORMAT, "note": note.strip(), "exported": datetime.now().astimezone().isoformat(timespec="seconds"),
                       "protocol_version": PROTOCOL["version"], "source": source}, ensure_ascii=False, indent=1)
    rows = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in out.items())   # 一個參數一行：好手改、git diff 清楚
    f.write_text(f'{head[:-2]},\n "params": {{\n{rows}\n }}\n}}\n', encoding="utf-8")
    return {"result": "OK", "zh": f"已匯出 params/{f.name}（{len(out)} 個參數）", "file": f.name}


def plan(name, include_cal=False):
    """→ (要送的 {名稱: raw}，略過的說明 [str])。只送和韌體預設值不同的項目（建立任務時航電已回到預設值）。"""
    f = path(name)
    if not f or not f.is_file():
        raise ValueError(f"找不到參數檔 {name}{EXT}")
    try:
        items = json.loads(f.read_text(encoding="utf-8"))["params"]
    except (OSError, ValueError, KeyError) as e:
        raise ValueError(f"參數檔 {f.name} 格式錯誤：{e}") from e
    send, skip = {}, []
    for k, v in items.items():
        p = codec.PARAM.get(k)
        raw = v.get("raw") if isinstance(v, dict) else v
        if not p:
            skip.append(f"{k}：目前的協定沒有這個參數")
        elif p.get("password") or k in NEVER or p.get("store") == "ram" or (p.get("group") == "cal" and not include_cal):
            continue   # 依規則略過（見檔頭說明），不逐項記錄
        elif not isinstance(raw, int) or not p["min"] <= raw <= p["max"]:
            skip.append(f"{k} = {raw}：超出範圍 {p['min']}–{p['max']}")
        elif raw != p["default"]:
            send[k] = raw
    return send, skip
