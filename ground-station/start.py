"""地面站入口：開啟大廳。

    python ground-station/start.py               # 開啟瀏覽器 http://127.0.0.1:8150（大廳）
    python ground-station/start.py --no-browser

大廳 → 飛行控制室（/fcr，MCC）、任務檔案室（/archive，任務與數據管理、OpenRocket 模擬、回放 /replay）。
只用標準函式庫＋pyserial（OpenRocket 轉換另需 numpy、matplotlib）。設計見 docs/design/05、06。
"""
import argparse
import asyncio
import json
import mimetypes
import sys
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import archive  # noqa: E402
import mcc as mcc_mod  # noqa: E402
import ws  # noqa: E402
from protocol import PROTOCOL  # noqa: E402

WEB = HERE / "web"
PAGES = {"/": "index.html", "/fcr": "fcr.html", "/archive": "archive.html", "/replay": "replay.html"}


def api(path, q):
    """任務檔案室與回放的 HTTP API（GET，只在本機）。"""
    g = lambda k: q.get(k, [""])[0]  # noqa: E731
    op = path.removeprefix("/api/")
    if op == "list":
        return {"result": "OK", "rows": archive.listing(g("cat")), "cats": archive.CATS, "zh": archive.CAT_ZH}
    if op == "counts":
        return {"result": "OK", "counts": {c: len(archive.listing(c)) for c in archive.CATS}}
    if op == "move":
        return archive.move(g("id"), g("to"))
    if op == "rename":
        return archive.rename(g("id"), g("name"))
    if op == "delete":
        return archive.delete(g("ids").split(","))
    if op == "open":
        return archive.open_mission(g("id"))
    if op == "open_sim":
        return archive.open_sim(g("folder"), g("sim"))
    if op == "convert":
        return archive.convert(g("id"))
    if op == "replay":
        return archive.replay(g("id"))
    if op == "sims":
        return {"result": "OK", "sims": archive.sims()}
    if op == "sim_convert":
        return archive.sim_convert(g("folder"), g("sim"), float(g("extend")) if g("extend") else None)
    if op == "or_format":
        import openrocket
        name = {v: k for k, v in openrocket.COLS.items()}
        return {"result": "OK", "need": [name[k] for k in openrocket.NEED],
                "optional": [name[k] for k in openrocket.COLS.values() if k not in openrocket.NEED]}
    if op == "sim_series":
        return archive.sim_series(g("folder"), g("sim"))
    return {"result": "UNKNOWN", "zh": f"未知 API {op}"}


async def browser(core, reader, writer, page):
    core.clients[writer] = page
    writer.write(ws.build(ws.TEXT, json.dumps({"k": "batch", "items": [core.snapshot()]}, ensure_ascii=False).encode()))

    async def run(m):
        r = await core.handle(m)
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
        core.clients.pop(writer, None)
        writer.close()


def send(writer, body, ctype, status="200 OK"):
    writer.write(f"HTTP/1.1 {status}\r\nContent-Type: {ctype}; charset=utf-8\r\nContent-Length: {len(body)}\r\n"
                 "Cache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)


async def http(core, reader, writer):
    keep = False
    try:
        head = (await reader.readuntil(b"\r\n\r\n")).decode("latin-1").split("\r\n")
        url = urlparse(head[0].split(" ")[1])
        path, q = unquote(url.path), parse_qs(url.query)
        headers = {h.split(":", 1)[0].strip().lower(): h.split(":", 1)[1].strip() for h in head[1:] if ":" in h}
        if path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            await ws.server_handshake(writer, headers)
            keep = True
            return await browser(core, reader, writer, q.get("page", ["fcr"])[0])
        if path == "/protocol.json":
            send(writer, json.dumps(PROTOCOL, ensure_ascii=False).encode(), "application/json")
        elif path.startswith("/api/"):
            r = await asyncio.get_running_loop().run_in_executor(None, api, path, q)
            send(writer, json.dumps(r, ensure_ascii=False).encode(), "application/json")
        elif path.startswith("/sim-plot/"):   # simulation/<模擬>/plot/<名稱>.png
            folder, _, name = path[10:].partition("/")
            f = (archive.SIM / folder / "plot" / name).resolve()
            if archive.SIM.resolve() in f.parents and f.suffix == ".png" and f.is_file():
                send(writer, f.read_bytes(), "image/png")
            else:
                send(writer, b"", "text/plain", "404 Not Found")
        else:
            f = (WEB / PAGES.get(path, path.lstrip("/"))).resolve()
            if WEB not in f.parents or not f.is_file():
                send(writer, b"", "text/plain", "404 Not Found")
            else:
                send(writer, f.read_bytes(), mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        await writer.drain()
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, IndexError, ConnectionError, OSError):
        pass
    finally:
        if not keep:
            writer.close()


def running(url):
    """這個 port 上已經有地面站在跑嗎？（問 /api/counts，回答得出任務數就是）"""
    try:
        with urllib.request.urlopen(f"{url}/api/counts", timeout=1) as r:
            return "counts" in json.loads(r.read())
    except (OSError, ValueError):
        return False


async def main():
    ap = argparse.ArgumentParser(description="地面站（大廳）")
    ap.add_argument("--port", type=int, default=8150, help="HTTP port（預設 8150）")
    ap.add_argument("--no-browser", action="store_true", help="不要自動開啟瀏覽器")
    ap.add_argument("--no-scan", action="store_true", help="不自動尋找航電（只用 SIL 與回放，例如另一個地面站已經連著航電）")
    a = ap.parse_args()
    url = f"http://127.0.0.1:{a.port}"
    if running(url):   # 同一台電腦只跑一個地面站：已經在跑就直接開瀏覽器
        print(f"地面站已在執行：{url}（要重新啟動請先在原本的視窗按 Ctrl+C）")
        if not a.no_browser:
            webbrowser.open(url)
        return
    core = mcc_mod.MCC(asyncio.get_running_loop())
    try:
        server = await asyncio.start_server(lambda r, w: http(core, r, w), ["127.0.0.1", "::1"], a.port)
    except OSError:
        sys.exit(f"port {a.port} 被其他程式占用，無法啟動地面站。關掉該程式，或改用其他 port：python ground-station/start.py --port 8151")
    print(f"地面站已啟動：{url}（Ctrl+C 結束）")
    if not a.no_browser:
        webbrowser.open(url)
    for co in (core.flush_loop(), core.tick_loop()) + (() if a.no_scan else (core.scan_loop(),)):
        asyncio.ensure_future(co)
    async with server:
        await server.serve_forever()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
