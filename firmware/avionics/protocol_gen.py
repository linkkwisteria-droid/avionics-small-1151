"""protocol.yaml → C header / Markdown / JS / Python

用法（在 firmware/avionics/ 內）：
    python protocol_gen.py

產出（勿手動修改）：
    firmware/avionics/protocol_gen.h                    韌體
    firmware/avionics/protocol.md                       文件
    firmware/viewer/protocol.js                         觀眾網頁（只含解碼需要的部分）
    ground-station/protocol.py                          地面站

需要 PyYAML：pip install pyyaml
"""
import json
import pprint
import sys
from pathlib import Path

import yaml

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
BANNER = "由 firmware/avionics/protocol_gen.py 從 protocol.yaml 產生，勿手動修改。"

C_TYPE = {"u8": "uint8_t", "i8": "int8_t", "u16": "uint16_t", "i16": "int16_t",
          "u32": "uint32_t", "i32": "int32_t", "u64": "uint64_t", "bool": "uint8_t"}
PY_FMT = {"u8": "B", "i8": "b", "u16": "H", "i16": "h", "u32": "I", "i32": "i", "u64": "Q", "bool": "B"}
VAR_TYPES = ("str8", "bytes", "list8")
TYPE_RANGE = {"bool": (0, 1), "u8": (0, 255), "i8": (-128, 127), "u16": (0, 65535),
              "i16": (-32768, 32767), "u32": (0, 2**32 - 1), "i32": (-2**31, 2**31 - 1)}


def die(msg):
    sys.exit(f"protocol.yaml 錯誤：{msg}")


def base_type(t):
    """'enum:axis' → 'u8'；可變長度型別原樣回傳。"""
    return "u8" if str(t).startswith("enum:") else str(t)


CPP_KEYWORDS = {"new", "delete", "operator", "class", "default", "register", "this", "template", "typename", "union"}


def cname(name):
    """C++ 保留字欄位加底線，例如 PARAM.new → new_。"""
    return name + "_" if name in CPP_KEYWORDS else name


def camel(name):
    return "".join(w.capitalize() for w in name.lower().split("_"))


def kv(item):
    """把 {name: type} 形式的單鍵 dict 轉成 (name, type)。"""
    (k, v), = item.items()
    return k, v


# ---------------------------------------------------------------------------
# 載入與檢查
# ---------------------------------------------------------------------------
def load():
    p = yaml.safe_load((HERE / "protocol.yaml").read_text(encoding="utf-8"))
    enums = {}
    for name, e in p["enums"].items():
        values = e["values"] if isinstance(e, dict) else e
        prefix = e.get("prefix", name.upper()) if isinstance(e, dict) else name.upper()
        ids = [v["id"] for v in values]
        if len(ids) != len(set(ids)) or set(ids) & set(p.get("retired", {}).get("enums", {}).get(name, [])):
            die(f"enum {name} 編號重複或使用已刪除（retired）的編號")
        enums[name] = {"prefix": prefix, "values": values}
    p["enums"] = enums

    seen = set(p.get("retired", {}).get("params", []))
    for prm in p["params"]:
        if prm["id"] in seen or not 0 < prm["id"] < 256:
            die(f"參數編號 {prm['id']} 重複、已刪除（retired）或超出 u8")
        seen.add(prm["id"])
        t = str(prm["type"])
        if t.startswith("enum:"):
            prm.setdefault("min", 0)
            prm.setdefault("max", len(enums[t[5:]]["values"]) - 1)
        elif t == "bool":
            prm.setdefault("min", 0)
            prm.setdefault("max", 1)
        lo, hi = TYPE_RANGE[base_type(t)]
        if not lo <= prm["min"] <= prm["default"] <= prm["max"] <= hi:
            die(f"參數 {prm['name']} 的 min/default/max 不合理或超出型別範圍")
        prm["group"] = next((g["name"] for g in p["param_groups"] if g["from"] <= prm["id"] <= g["to"]), None)
        if prm["group"] is None:
            die(f"參數 {prm['name']} 不在任何 param_groups 範圍內")

    for key in ("records", "commands", "events"):
        ids = [x["id"] for x in p[key]]
        if len(ids) != len(set(ids)) or set(ids) & set(p.get("retired", {}).get(key, [])):
            die(f"{key} 編號重複或使用已刪除（retired）的編號")

    sev = {v["name"]: v["id"] for v in enums["severity"]["values"]}
    dom = {v["name"]: v["id"] for v in enums["domain"]["values"]}
    codes = set()
    for e in p["errors"]:
        e["value"] = (dom[e["domain"]] << 12) | (sev[e["severity"]] << 10) | e["code"]
        if e["value"] in codes:
            die(f"錯誤碼 {e['name']} 重複")
        codes.add(e["value"])

    for r in p["records"]:
        r["fields"] = [dict(f) for f in r["fields"]]
        size = 4  # t
        for i, f in enumerate(r["fields"]):
            if f["type"] in VAR_TYPES:
                if i != len(r["fields"]) - 1 and f["type"] == "bytes":
                    die(f"record {r['name']} 的 bytes 必須放最後")
                size = None
                break
            size += int(base_type(f["type"])[1:]) // 8 if base_type(f["type"]) != "bool" else 1
        r["size"] = None if size is None else size + 5  # SYNC TYPE LEN + CRC16
    return p


def scalar_prefix(fields):
    """回傳可變長度欄位之前的純量欄位。"""
    out = []
    for f in fields:
        if f["type"] in VAR_TYPES:
            break
        out.append(f)
    return out


def arg_fields(items):
    return [{"name": k, "type": v} for k, v in (kv(a) for a in items or [])]


# ---------------------------------------------------------------------------
# C header
# ---------------------------------------------------------------------------
def gen_c(p):
    L = [f"// {BANNER}", "#pragma once", "#include <stdint.h>", "",
         f"#define PROTOCOL_VERSION {p['version']}", f"#define PROTO_SYNC 0x{p['sync']:02X}",
         f"#define PROTO_SERIAL_BAUD {p['serial_baud']}", ""]

    net = p["network"]
    L.append("// ---- 網路（network：固定 IP，不在 config.h 設定） ----")
    L.append(f"#define NET_AP_IP {', '.join(net['ap_ip'].split('.'))}   // {net['ap_ip']}")
    L.append(f'#define NET_AP_IP_STR "{net["ap_ip"]}"')
    for k in ("http_port", "ws_port", "heartbeat_ms", "link_timeout_ms"):
        L.append(f"#define NET_{k.upper()} {net[k]}")
    L.append("")

    L.append("// ---- 感測器設定（sensors） ----")
    for dev, cfg in p["sensors"].items():
        for k, v in cfg.items():
            if isinstance(v, int):
                L.append(f"#define SENS_{dev.upper()}_{k.upper()} {v}")
    L.append("")

    L.append("// ---- 列舉 ----")
    for name, e in p["enums"].items():
        items = ", ".join(f"{e['prefix']}_{v['name']} = {v['id']}" for v in e["values"])
        L.append(f"enum : uint8_t {{ {items} }};")
        n = max(v['id'] for v in e['values']) + 1
        L.append(f"#define {e['prefix']}_COUNT {n}")
        if n != len(e["values"]):   # 編號有空號（已刪除）：另給有效位元遮罩，韌體用來拒收空號
            L.append(f"#define {e['prefix']}_VALID 0x{sum(1 << v['id'] for v in e['values']):X}u")
    L.append("")

    status = next(r for r in p["records"] if r["name"] == "STATUS")
    bits = next(f["bits"] for f in status["fields"] if f["name"] == "flags")
    L.append("// ---- STATUS.flags ----")
    L.append("enum : uint16_t { " + ", ".join(f"SF_{b} = 1u << {i}" for i, b in enumerate(bits) if b) + " };")
    L.append("")

    L.append("// ---- Records ----")
    L.append("enum : uint8_t { " + ", ".join(f"REC_{r['name']} = 0x{r['id']:02X}" for r in p["records"]) + " };")
    L.append("#define RF_LOG 0x01      // 寫入 SD（並送 serial）")
    L.append("#define RF_WIFI_ALL 0x02 // WiFi：MCC 與觀眾")
    L.append("#define RF_WIFI_MCC 0x04 // WiFi：只送 MCC")
    L.append("#define RF_REPLY 0x08    // 只回給發出指令的連線")
    L.append("static inline uint8_t recFlags(uint8_t type) {")
    L.append("  switch (type) {")
    wifi = {"all": "RF_WIFI_ALL", "mcc": "RF_WIFI_MCC", "reply": "RF_REPLY", "none": None}
    for r in p["records"]:
        fl = [x for x in ("RF_LOG" if r["log"] else None, wifi[r["wifi"]]) if x]
        if fl:
            L.append(f"    case REC_{r['name']}: return {'|'.join(fl)};")
    L.append("    default: return 0;")
    L.append("  }")
    L.append("}")
    L.append("// payload 結構（不含開頭的 t；可變長度欄位之後的部分需手動處理）")
    for r in p["records"]:
        fs = scalar_prefix(r["fields"])
        if fs:
            body = " ".join(f"{C_TYPE[base_type(f['type'])]} {cname(f['name'])};" for f in fs)
            L.append(f"struct __attribute__((packed)) Rec{camel(r['name'])} {{ {body} }};")
    L.append("")

    L.append("// ---- 參數 ----")
    L.append("enum : uint8_t { " + ", ".join(f"P_{x['name']}" for x in p["params"]) + ", PARAM_COUNT };")
    L.append("#define PF_LOCK 0x01     // ARMED 後鎖定")
    L.append("#define PF_NVS 0x02      // 存 NVS")
    L.append("#define PF_PASSWORD 0x04 // 危險參數：有任務時需要任務密碼")
    L.append("#define PF_CAL 0x08      // 校準參數")
    L.append("struct ParamDef { uint8_t id; uint8_t flags; int32_t min; int32_t max; int32_t def; };")
    L.append("static const ParamDef PARAM_DEFS[PARAM_COUNT] = {")
    for x in p["params"]:
        fl = [f for f, on in (("PF_LOCK", x.get("lock")), ("PF_NVS", x.get("store") == "nvs"),
                               ("PF_PASSWORD", x.get("password")), ("PF_CAL", x.get("cal"))) if on] or ["0"]
        L.append(f"  {{{x['id']}, {'|'.join(fl)}, {x['min']}, {x['max']}, {x['default']}}},  // {x['name']}")
    L.append("};")
    L.append("")

    L.append("// ---- 指令 ----")
    L.append("enum : uint8_t { " + ", ".join(f"CMD_{c['name']} = 0x{c['id']:02X}" for c in p["commands"]) + " };")
    L.append("#define CF_PASSWORD 0x01 // 危險指令：有任務時需要任務密碼")
    L.append("struct CmdDef { uint8_t id; uint8_t flags; uint16_t states; };  // states：bit = 狀態 id")
    L.append(f"#define CMD_COUNT {len(p['commands'])}")
    L.append("static const CmdDef CMD_DEFS[CMD_COUNT] = {")
    st = {v["name"]: v["id"] for v in p["enums"]["state"]["values"]}
    for c in p["commands"]:
        mask = sum(1 << st[s] for s in c["states"]) if c.get("states") else 0xFFFF
        fl = ["CF_PASSWORD"] if c.get("password") else ["0"]
        L.append(f"  {{CMD_{c['name']}, {'|'.join(fl)}, 0x{mask:04X}}},")
    L.append("};")
    for c in p["commands"]:
        for kind, items in (("Args", c.get("args")), ("Reply", c.get("reply"))):
            fs = scalar_prefix([f for f in arg_fields(items) if not str(f["type"]).startswith("list")])
            if fs:
                body = " ".join(f"{C_TYPE[base_type(f['type'])]} {cname(f['name'])};" for f in fs)
                L.append(f"struct __attribute__((packed)) {kind}{camel(c['name'])} {{ {body} }};")
    L.append("")

    L.append("// ---- 事件 ----")
    L.append("enum : uint8_t { " + ", ".join(f"EV_{e['name']} = {e['id']}" for e in p["events"]) + " };")
    L.append("")
    L.append("// ---- 錯誤碼：[domain 4][severity 2][code 10] ----")
    L.append("enum : uint8_t { " + ", ".join(f"E_{e['name']}" for e in p["errors"]) + ", ERR_COUNT };")
    L.append("static const uint16_t ERR_CODES[ERR_COUNT] = {" +
             ", ".join(f"0x{e['value']:04X}" for e in p["errors"]) + "};")
    L.append("#define ERR_SEVERITY(code) (((code) >> 10) & 3)")
    return "\n".join(L) + "\n"


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------
def md_table(head, rows):
    out = ["| " + " | ".join(head) + " |", "| " + " | ".join(":---" for _ in head) + " |"]
    out += ["| " + " | ".join(str(c).replace("|", "\\|") for c in r) + " |" for r in rows]
    return "\n".join(out)


def fmt_fields(fields):
    parts = []
    for f in fields:
        t = f["type"]
        if t == "list8":
            t = "list8 of {" + ", ".join(f"{k} {v}" for k, v in f["of"].items()) + "}"
        parts.append(f"`{f['name']}` {t}")
    return "、".join(parts)


def gen_md(p):
    L = [f"# Protocol v{p['version']}", "", f"> {BANNER}設計說明見 [docs/design/04-protocol.md](../../docs/design/04-protocol.md)。", "",
         f"- Record：`[SYNC 0x{p['sync']:02X}][TYPE u8][LEN u8][PAYLOAD][CRC16]`，{p['crc']}，計算範圍 TYPE..PAYLOAD；{p['endian']}-endian。",
         "- 每筆 payload 開頭都是 `t`（u32，任務時間 ms），下表不重複列出。",
         f"- Serial：{p['serial_baud']} baud。",
         "- Network：" + "、".join(f"`{k}` = {v}" for k, v in p["network"].items()) + "。", "", "## 1. Sensors", ""]
    for dev, cfg in p["sensors"].items():
        L.append(f"- **{dev}**：" + "、".join(f"`{k}` = {v}" for k, v in cfg.items()))
    L += ["", "## 2. Records", ""]
    L.append(md_table(["Type", "Name", "中文", "方向", "SD", "WiFi", "Bytes", "Payload（不含 t）"],
                      [[f"`0x{r['id']:02X}`", f"`{r['name']}`", r["zh"], r["dir"], "✓" if r["log"] else "",
                        r["wifi"], r["size"] or "可變", fmt_fields(r["fields"])] for r in p["records"]]))
    status = next(r for r in p["records"] if r["name"] == "STATUS")
    bits = next(f["bits"] for f in status["fields"] if f["name"] == "flags")
    L += ["", "`STATUS.flags`：" + "、".join(f"bit{i} `{b}`" if b else f"bit{i} 保留" for i, b in enumerate(bits)), "", "## 3. Parameters", ""]
    for g in p["param_groups"]:
        L += [f"### {g['zh']} `{g['name']}`（{g['from']}–{g['to']}）", ""]
        rows = []
        for x in (x for x in p["params"] if x["group"] == g["name"]):
            flags = "、".join(n for n, on in (("鎖定", x.get("lock")), ("NVS", x.get("store") == "nvs"),
                                              ("任務密碼", x.get("password")), ("校準", x.get("cal"))) if on)
            rows.append([x["id"], f"`{x['name']}`", x["zh"], x["type"], x.get("scale", 1), x.get("unit", ""),
                         f"{x['min']}–{x['max']}", x["default"], flags, x.get("note", "")])
        L += [md_table(["ID", "Name", "中文", "Type", "Scale", "Unit", "Range", "Default", "Flags", "Note"], rows), ""]
    L += ["## 4. Commands", ""]
    L.append(md_table(["ID", "Name", "中文", "任務密碼", "States", "Args", "Reply", "Note"],
                      [[f"`0x{c['id']:02X}`", f"`{c['name']}`", c["zh"], "✓" if c.get("password") else "",
                        "、".join(c.get("states", [])) or "全部",
                        "、".join(f"`{k}` {v}" for k, v in (kv(a) for a in c.get("args", []))),
                        "、".join(f"`{k}` {v}" for k, v in (kv(a) for a in c.get("reply", []))),
                        c.get("note", "")] for c in p["commands"]]))
    L += ["", "## 5. Events", ""]
    L.append(md_table(["Code", "Name", "中文", "Value"], [[e["id"], f"`{e['name']}`", e["zh"], e["value"]] for e in p["events"]]))
    L += ["", "## 6. Errors", "", "u16 = `[domain 4 bit][severity 2 bit][code 10 bit]`", ""]
    L.append(md_table(["Code", "Domain", "Severity", "Name", "中文"],
                      [[f"`0x{e['value']:04X}`", e["domain"], e["severity"], f"`{e['name']}`", e["zh"]] for e in p["errors"]]))
    L += ["", "## 7. Enums", ""]
    for name, e in p["enums"].items():
        extra = [k for k in ("note", "exit") if any(k in v for v in e["values"])]
        L += [f"### `{name}`", "", md_table(["ID", "Name", "中文"] + [{"note": "說明", "exit": "離開條件"}[k] for k in extra],
                                            [[v["id"], f"`{v['name']}`", v["zh"]] + [v.get(k, "") for k in extra] for v in e["values"]]), ""]
    return "\n".join(L)


# ---------------------------------------------------------------------------
# JS（觀眾網頁）與 Python（地面站）
# ---------------------------------------------------------------------------
def model(p, full):
    m = {"version": p["version"], "sync": p["sync"], "sensors": p["sensors"], "network": p["network"],
         "enums": {k: [v if full else {"id": v["id"], "name": v["name"], "zh": v["zh"]} for v in e["values"]]   # 地面站保留 note / exit
                   for k, e in p["enums"].items() if full or k in ("state", "mode", "severity", "domain")},
         "records": [{"id": r["id"], "name": r["name"], "zh": r["zh"], "log": r["log"], "wifi": r["wifi"],
                      "fields": [{k: f[k] for k in ("name", "type", "bits", "of", "scale", "unit") if k in f}
                                 for f in r["fields"]]}
                     for r in p["records"] if full or r["wifi"] == "all"],
         "events": [{"id": e["id"], "name": e["name"], "zh": e["zh"]} for e in p["events"]],
         "errors": [{"code": e["value"], "name": e["name"], "zh": e["zh"]} for e in p["errors"]]}
    if full:
        m["param_groups"] = p["param_groups"]
        m["params"] = p["params"]
        m["commands"] = p["commands"]
        for r in m["records"]:
            fs = scalar_prefix(r["fields"])
            r["struct"] = "<I" + "".join(PY_FMT[base_type(f["type"])] for f in fs)  # 含 t
            r["struct_fields"] = ["t"] + [f["name"] for f in fs]
    return m


def gen_js(p):
    return f"// {BANNER}\nconst PROTOCOL = {json.dumps(model(p, False), ensure_ascii=False, separators=(',', ':'))};\n"


def gen_py(p):
    return (f'"""{BANNER}"""\n'
            f"PROTOCOL = {pprint.pformat(model(p, True), indent=1, width=120, sort_dicts=False)}\n")


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    old = path.read_text(encoding="utf-8") if path.exists() else None
    if old != text:
        path.write_text(text, encoding="utf-8", newline="\n")
    print(("更新 " if old != text else "未變 ") + str(path.relative_to(ROOT)))


def main():
    p = load()
    write(HERE / "protocol_gen.h", gen_c(p))
    write(HERE / "protocol.md", gen_md(p))
    write(ROOT / "firmware" / "viewer" / "protocol.js", gen_js(p))
    write(ROOT / "ground-station" / "protocol.py", gen_py(p))


if __name__ == "__main__":
    main()
