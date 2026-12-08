"""KiCad helpers shared by serve.py (system Python) and export3d.py (KiCad's Python).

Standard library only, so it runs under both interpreters.
"""
import glob
import json
import os
import re
import subprocess
import sys

IS_WIN = sys.platform == "win32"


# ---------------------------------------------------------------- KiCad install

def _version_of(bin_dir):
    m = re.search(r"(\d+)\.(\d+)", bin_dir.replace("\\", "/").split("/bin")[0][-12:])
    if m:
        return int(m.group(1)), int(m.group(2))
    try:
        out = subprocess.run([os.path.join(bin_dir, "kicad-cli"), "version"],
                             capture_output=True, text=True, timeout=20).stdout
        m = re.search(r"(\d+)\.(\d+)", out)
        if m:
            return int(m.group(1)), int(m.group(2))
    except Exception:
        pass
    return 0, 0


def find_kicad():
    """Return info about the newest KiCad install found, or None."""
    cands = []
    if os.environ.get("PERFBOARD_KICAD_BIN"):
        cands.append(os.environ["PERFBOARD_KICAD_BIN"])
    if IS_WIN:
        try:
            import winreg
            subs = (r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                    r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall")
            for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
                for sub in subs:
                    try:
                        key = winreg.OpenKey(root, sub)
                    except OSError:
                        continue
                    for i in range(winreg.QueryInfoKey(key)[0]):
                        try:
                            sk = winreg.OpenKey(key, winreg.EnumKey(key, i))
                            if winreg.QueryValueEx(sk, "DisplayName")[0].startswith("KiCad"):
                                loc = winreg.QueryValueEx(sk, "InstallLocation")[0]
                                cands.append(os.path.join(loc, "bin"))
                        except OSError:
                            pass
        except ImportError:
            pass
        for drive in "CDEF":
            cands += glob.glob(drive + ":/Program Files/KiCad/*/bin")
    else:
        cands += ["/usr/bin", "/usr/local/bin", "/Applications/KiCad/KiCad.app/Contents/MacOS"]

    best = None
    for b in cands:
        cli = os.path.join(b, "kicad-cli.exe" if IS_WIN else "kicad-cli")
        if not os.path.isfile(cli):
            continue
        ver = _version_of(b)
        if best is None or ver > best["version"]:
            py = os.path.join(b, "python.exe") if IS_WIN else "python3"
            share = os.path.normpath(os.path.join(b, "..", "share", "kicad"))
            best = {"bin": os.path.normpath(b), "cli": cli, "python": py,
                    "version": ver, "major": ver[0], "share": share}
    return best


def config_dir(major):
    if IS_WIN:
        return os.path.join(os.environ.get("APPDATA", ""), "kicad", "%d.0" % major)
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Preferences/kicad/%d.0" % major)
    return os.path.expanduser("~/.config/kicad/%d.0" % major)


# ---------------------------------------------------------------- s-expressions

_TOK = re.compile(r'\s*(?:(\()|(\))|"((?:[^"\\]|\\.)*)"|([^\s()"]+))', re.S)


def sexpr(text):
    """Parse KiCad s-expression text into nested Python lists of strings."""
    stack = [[]]
    for m in _TOK.finditer(text):
        if m.group(1):
            stack.append([])
        elif m.group(2):
            if len(stack) > 1:
                done = stack.pop()
                stack[-1].append(done)
        elif m.group(3) is not None:
            s = m.group(3)
            s = s.replace('\\"', '"').replace("\\n", "\n").replace("\\\\", "\\")
            stack[-1].append(s)
        elif m.group(4) is not None:
            stack[-1].append(m.group(4))
    return stack[0]


def find(node, key):
    if not isinstance(node, list):
        return None
    for c in node:
        if isinstance(c, list) and c and c[0] == key:
            return c
    return None


def findall(node, key):
    if not isinstance(node, list):
        return []
    return [c for c in node if isinstance(c, list) and c and c[0] == key]


def val(node, key, default=None):
    c = find(node, key)
    if c is None or len(c) < 2 or isinstance(c[1], list):
        return default
    return c[1]


# ---------------------------------------------------------------- variables / library tables

def kicad_env(kicad, project_dir):
    env = {}
    if kicad:
        m, share = kicad["major"], kicad["share"]
        env.update({
            "KICAD%d_FOOTPRINT_DIR" % m: os.path.join(share, "footprints"),
            "KICAD%d_3DMODEL_DIR" % m: os.path.join(share, "3dmodels"),
            "KICAD%d_SYMBOL_DIR" % m: os.path.join(share, "symbols"),
            "KICAD%d_TEMPLATE_DIR" % m: os.path.join(share, "template"),
        })
        try:
            with open(os.path.join(config_dir(m), "kicad_common.json"), encoding="utf-8") as f:
                env.update((json.load(f).get("environment", {}) or {}).get("vars", {}) or {})
        except Exception:
            pass
    for k, v in os.environ.items():
        if k.startswith("KICAD") or k == "KIPRJMOD":
            env.setdefault(k, v)
    if project_dir:
        env["KIPRJMOD"] = project_dir
    return env


def expand(s, env):
    return re.sub(r"\$\{([^}]+)\}", lambda m: env.get(m.group(1), m.group(0)), s or "")


def load_fp_libs(kicad, project_dir):
    """Return {nickname: directory}; the project table wins over the global one."""
    env = kicad_env(kicad, project_dir)
    libs = {}
    seen = set()

    def load(path):
        path = os.path.normpath(path)
        if path in seen or not os.path.isfile(path):
            return
        seen.add(path)
        with open(path, encoding="utf-8") as f:
            tree = sexpr(f.read())
        root = tree[0] if tree else []
        for lib in findall(root, "lib"):
            name, typ = val(lib, "name"), val(lib, "type", "KiCad")
            uri = expand(val(lib, "uri", ""), env)
            if typ == "Table":
                load(uri)
            elif name and name not in libs:
                libs[name] = uri

    if project_dir:
        load(os.path.join(project_dir, "fp-lib-table"))
    if kicad:
        load(os.path.join(config_dir(kicad["major"]), "fp-lib-table"))
    return libs, env


def resolve_footprint(lib_id, libs):
    if not lib_id or ":" not in lib_id:
        return None
    nick, name = lib_id.split(":", 1)
    d = libs.get(nick)
    if not d:
        return None
    p = os.path.join(d, name + ".kicad_mod")
    return p if os.path.isfile(p) else None


# ---------------------------------------------------------------- footprints

def _pts(node):
    """Collect (x, y) points of a footprint graphic item."""
    out = []
    kind = node[0]
    for key in ("start", "end", "mid", "center"):
        c = find(node, key)
        if c and len(c) >= 3:
            out.append((float(c[1]), float(c[2])))
    if kind == "fp_circle" and len(out) >= 2:
        c = find(node, "center")
        e = find(node, "end")
        if c and e:
            cx, cy = float(c[1]), float(c[2])
            r = ((float(e[1]) - cx) ** 2 + (float(e[2]) - cy) ** 2) ** 0.5
            out = [(cx - r, cy - r), (cx + r, cy + r)]
    pts = find(node, "pts")
    for xy in findall(pts, "xy"):
        out.append((float(xy[1]), float(xy[2])))
    return out


def parse_footprint(path, env=None):
    with open(path, encoding="utf-8") as f:
        tree = sexpr(f.read())
    fp = tree[0]
    pads = []
    for p in findall(fp, "pad"):
        if len(p) < 3:
            continue
        num, typ = p[1], p[2]
        if typ not in ("thru_hole", "smd", "connect") or num == "":
            continue
        at = find(p, "at")
        pads.append({"num": num, "x": float(at[1]), "y": float(at[2]), "type": typ})

    body = None
    # Union of courtyard + fab (module outlines live on Fab), else silkscreen.
    for layers in (("F.CrtYd", "B.CrtYd", "F.Fab", "B.Fab"), ("F.SilkS", "B.SilkS")):
        pts = []
        for item in fp:
            if isinstance(item, list) and item and item[0] in (
                    "fp_line", "fp_rect", "fp_circle", "fp_arc", "fp_poly"):
                if val(item, "layer") in layers:
                    pts += _pts(item)
        if pts:
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            body = [min(xs), min(ys), max(xs), max(ys)]
            break

    models = []
    for m in findall(fp, "model"):
        def xyz(key, default):
            c = find(find(m, key), "xyz")
            return [float(v) for v in c[1:4]] if c else default
        models.append({"file": m[1],
                       "offset": xyz("offset", [0, 0, 0]),
                       "rotate": xyz("rotate", [0, 0, 0]),
                       "scale": xyz("scale", [1, 1, 1])})
    return {"name": fp[1], "descr": val(fp, "descr", ""), "pads": pads,
            "body": body, "models": models}


# ---------------------------------------------------------------- netlist

def parse_netlist(text):
    tree = sexpr(text)
    root = tree[0] if tree else []
    comps = []
    for c in findall(find(root, "components"), "comp"):
        pins = []
        for u in findall(find(c, "units"), "unit"):
            for p in findall(find(u, "pins"), "pin"):
                n = val(p, "num")
                if n is not None and n not in pins:
                    pins.append(n)
        props = {}
        for p in findall(c, "property"):
            props[val(p, "name", "")] = val(p, "value", "")
        comps.append({
            "ref": val(c, "ref"),
            "value": val(c, "value", ""),
            "footprint": val(c, "footprint", "") or "",
            "description": val(c, "description", "") or "",
            "pins": pins,
            "exclude": "exclude_from_board" in props or "dnp" in props,
        })
    nets = []
    for n in findall(find(root, "nets"), "net"):
        nodes = [[val(x, "ref"), val(x, "pin"), val(x, "pinfunction", "") or ""]
                 for x in findall(n, "node")]
        nets.append({"name": val(n, "name", ""), "nodes": nodes})
    return {"components": comps, "nets": nets}
