"""Perfboard editor: local server.

    python tools/perfboard/serve.py [--port 8765] [--no-browser]

Serves the web UI in ./web and a small JSON API that needs the local disk or
KiCad (kicad-cli / KiCad's Python):
    GET  /api/status                 KiCad found? repo root
    GET  /api/files?ext=.kicad_sch   files under the repo with that extension
    GET  /api/load?path=...          read a .perfboard.json
    POST /api/save {path, text}      write a .perfboard.json
    POST /api/import {schematic}     kicad-cli netlist -> components/nets/footprints
    POST /api/footprint {lib_id, schematic}
    POST /api/export3d {doc, out, format, holes, keep_pcb, pcb_out}
    GET  /api/help                   HELP.md
All paths are relative to the repository root and may not leave it.
"""
import argparse
import json
import os
import subprocess
import sys
import tempfile
import threading
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
REPO = os.path.normpath(os.path.join(HERE, "..", ".."))
sys.path.insert(0, HERE)
import kicadlib  # noqa: E402

KICAD = kicadlib.find_kicad()
SKIP_DIRS = {".git", "node_modules", "__pycache__", "avionics-backups"}


class ApiError(Exception):
    pass


def repo_path(rel):
    if not rel:
        raise ApiError("沒有指定路徑")
    p = os.path.normpath(os.path.join(REPO, rel))
    if os.path.commonpath([p, REPO]) != REPO:
        raise ApiError("路徑必須在專案資料夾內：" + rel)
    return p


def rel(p):
    return os.path.relpath(p, REPO).replace("\\", "/")


def need_kicad():
    if not KICAD:
        raise ApiError("找不到 KiCad（kicad-cli）。可設定環境變數 PERFBOARD_KICAD_BIN 指到 KiCad 的 bin 資料夾。")


def footprint_info(lib_id, libs, env):
    path = kicadlib.resolve_footprint(lib_id, libs)
    if not path:
        return None
    info = kicadlib.parse_footprint(path, env)
    info["path"] = path
    return info


# ---------------------------------------------------------------- API handlers

def api_status(q):
    return {"kicad": KICAD, "repo": REPO}


def api_files(q):
    ext = q.get("ext", [".perfboard.json"])[0]
    out = []
    for root, dirs, files in os.walk(REPO):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        for f in files:
            if f.endswith(ext):
                out.append(rel(os.path.join(root, f)))
    return {"files": sorted(out)}


def api_load(q):
    p = repo_path(q.get("path", [""])[0])
    with open(p, encoding="utf-8") as f:
        return {"path": rel(p), "text": f.read()}


def api_save(body):
    path = body.get("path", "")
    if not path.endswith(".perfboard.json"):
        raise ApiError("檔名要以 .perfboard.json 結尾")
    p = repo_path(path)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(body["text"])
    return {"path": rel(p)}


def api_import(body):
    need_kicad()
    sch = repo_path(body.get("schematic", ""))
    if not os.path.isfile(sch):
        raise ApiError("找不到原理圖：" + body.get("schematic", ""))
    with tempfile.TemporaryDirectory() as td:
        net = os.path.join(td, "out.net")
        r = subprocess.run([KICAD["cli"], "sch", "export", "netlist", "-o", net, sch],
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        if r.returncode != 0 or not os.path.isfile(net):
            raise ApiError("kicad-cli 匯出 netlist 失敗：\n" + r.stdout + r.stderr)
        with open(net, encoding="utf-8") as f:
            data = kicadlib.parse_netlist(f.read())
    libs, env = kicadlib.load_fp_libs(KICAD, os.path.dirname(sch))
    cache = {}
    for c in data["components"]:
        fp = c["footprint"]
        if fp and fp not in cache:
            cache[fp] = footprint_info(fp, libs, env)
        c["fp"] = cache.get(fp) if fp else None
    data["schematic"] = rel(sch)
    return data


def api_footprint(body):
    need_kicad()
    sch = body.get("schematic")
    project = os.path.dirname(repo_path(sch)) if sch else None
    libs, env = kicadlib.load_fp_libs(KICAD, project)
    info = footprint_info(body.get("lib_id", ""), libs, env)
    if not info:
        raise ApiError("找不到封裝：" + body.get("lib_id", ""))
    return info


def keep_pcb_path(given, out, project):
    """Where to keep the generated board: given path, else next to the KiCad project."""
    if given:
        p = repo_path(given)
    else:
        p = os.path.join(project, "perfboard_" + os.path.splitext(os.path.basename(out))[0] + ".kicad_pcb")
    if not p.lower().endswith(".kicad_pcb"):
        raise ApiError("保留的板子檔名要以 .kicad_pcb 結尾")
    return p


def api_export3d(body):
    need_kicad()
    fmt = body.get("format", "step")
    if fmt not in ("step", "glb", "stl", "vrml", "wrl"):
        raise ApiError("不支援的格式：" + fmt)
    out = repo_path(body.get("out", ""))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    doc = body["doc"]
    sch = (doc.get("source") or {}).get("schematic")
    project = os.path.dirname(repo_path(sch)) if sch else REPO
    log = []
    with tempfile.TemporaryDirectory() as td:
        jpath = os.path.join(td, "doc.json")
        pcb = os.path.join(td, "perfboard.kicad_pcb")
        with open(jpath, "w", encoding="utf-8") as f:
            json.dump({"doc": doc, "project": project, "repo": REPO,
                       "holes": bool(body.get("holes", True)), "kicad": KICAD}, f)
        r = subprocess.run([KICAD["python"], os.path.join(HERE, "export3d.py"), jpath, pcb],
                           capture_output=True, text=True, encoding="utf-8", errors="replace",
                           env=dict(os.environ, PYTHONIOENCODING="utf-8"))
        if r.returncode < 0 or r.returncode > 255:
            log.append("KiCad 的 Python 異常結束（代碼 %d）" % r.returncode)
        log.append(r.stdout + r.stderr)
        if r.returncode != 0 or not os.path.isfile(pcb):
            raise ApiError("產生暫存 kicad_pcb 失敗：\n" + "\n".join(log))
        if body.get("keep_pcb"):
            keep = keep_pcb_path(body.get("pcb_out"), out, project)
            os.makedirs(os.path.dirname(keep), exist_ok=True)
            with open(pcb, encoding="utf-8") as a:
                text = a.read()
            # 3D model paths were made absolute for kicad-cli; in the kept copy point the
            # ones inside its own folder back to ${KIPRJMOD} so the file works on any machine
            here = os.path.dirname(keep).replace("\\", "/").rstrip("/") + "/"
            text = text.replace('"' + here, '"${KIPRJMOD}/')
            with open(keep, "w", encoding="utf-8", newline="\n") as b:
                b.write(text)
            log.append("已保留 " + rel(keep))
        sub = "vrml" if fmt in ("vrml", "wrl") else fmt
        cmd = [KICAD["cli"], "pcb", "export", sub, "-f", "-o", out]
        if sub in ("step", "glb", "stl"):
            cmd += ["--include-tracks", "--include-pads", "--subst-models"]
        cmd += ["-D", "KIPRJMOD=" + project, pcb]
        r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
        log.append(" ".join(cmd[:4]) + " ...\n" + r.stdout + r.stderr)
        if r.returncode != 0 or not os.path.isfile(out):
            raise ApiError("kicad-cli 匯出 3D 失敗：\n" + "\n".join(log))
    return {"path": rel(out), "log": "\n".join(log)}


def api_help(q):
    with open(os.path.join(HERE, "HELP.md"), encoding="utf-8") as f:
        return {"text": f.read()}


GET = {"/api/status": api_status, "/api/files": api_files, "/api/load": api_load, "/api/help": api_help}
POST = {"/api/save": api_save, "/api/import": api_import, "/api/footprint": api_footprint,
        "/api/export3d": api_export3d}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB, **kw)

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("  " + (fmt % args) + "\n")

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _run(self, fn, arg):
        try:
            self._json(200, fn(arg))
        except ApiError as e:
            self._json(400, {"error": str(e)})
        except FileNotFoundError as e:
            self._json(404, {"error": "找不到檔案：" + str(e.filename or e)})
        except Exception as e:  # report anything else to the UI too
            import traceback
            traceback.print_exc()
            self._json(500, {"error": "%s: %s" % (type(e).__name__, e)})

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path in GET:
            return self._run(GET[u.path], urllib.parse.parse_qs(u.query))
        return super().do_GET()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path not in POST:
            return self._json(404, {"error": "no such endpoint"})
        n = int(self.headers.get("Content-Length", 0))
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
        except ValueError:
            return self._json(400, {"error": "bad json"})
        self._run(POST[u.path], body)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), Handler)
    url = "http://127.0.0.1:%d/" % a.port
    print("洞洞板編輯器：", url)
    print("KiCad：", (KICAD["bin"] + "  (v%d.%d)" % tuple(KICAD["version"])) if KICAD else "找不到")
    print("按 Ctrl+C 結束")
    if not a.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
