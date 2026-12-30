"""教學 3-9：最小的地面站。收封包，換成高度，推給網頁畫線。

python tutorial/tools/mini_station.py COM5          從 USB 讀
python tutorial/tools/mini_station.py 任務檔.bin    重播任務檔
打開 http://127.0.0.1:8160
"""
import asyncio
import json
import sys
import threading
import time
from pathlib import Path

from read_records import codec, records
import ws   # ground-station/ws.py

PAGE = Path(__file__).with_name("mini_station.html")
pages = set()   # 開著的網頁


async def client(reader, writer):
    """瀏覽器連進來：要網頁就給網頁，要 WebSocket 就留著。"""
    head = (await reader.readuntil(b"\r\n\r\n")).decode().split("\r\n")
    headers = {k.lower(): v.strip() for k, _, v in (h.partition(":") for h in head[1:])}
    if "sec-websocket-key" not in headers:
        writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n" + PAGE.read_bytes())
        await writer.drain()
        writer.close()
        return
    await ws.server_handshake(writer, headers)
    pages.add(writer)
    try:
        while (await ws.read(reader))[0] != ws.CLOSE:
            pass
    except (asyncio.IncompleteReadError, ConnectionError):
        pass
    pages.discard(writer)
    writer.close()


def push(msg):
    for w in pages:
        w.write(ws.build(ws.TEXT, json.dumps(msg).encode()))


def read(src, loop):
    """另一個執行緒一直讀航電，不要擋住網頁。"""
    units, last = codec.Units({}), None
    for r in records(src):
        if r["type"] != "SENSOR":
            continue
        msg = {"t": r["t"] / 1000, "alt": units.sensor(r)["alt_m"]}
        if src.endswith(".bin"):   # 重播：照原本的時間慢慢送
            time.sleep(min(max(r["t"] - (last or r["t"]), 0), 1000) / 1000)
            last = r["t"]
        loop.call_soon_threadsafe(push, msg)


async def main(src):
    server = await asyncio.start_server(client, "127.0.0.1", 8160)
    print("打開 http://127.0.0.1:8160")
    threading.Thread(target=read, args=(src, asyncio.get_running_loop()), daemon=True).start()
    await server.serve_forever()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    try:
        asyncio.run(main(sys.argv[1]))
    except KeyboardInterrupt:
        pass
