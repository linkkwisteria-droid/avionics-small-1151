"""教學 3-2 起：把航電送出的封包印成看得懂的字。

python tutorial/tools/read_records.py COM5          從 USB 讀（先關掉 Serial Monitor）
python tutorial/tools/read_records.py 任務檔.bin    讀任務檔
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "ground-station"))
import codec


def chunks(src):
    """從 USB 或檔案一段一段拿資料。"""
    if src.endswith(".bin"):
        with open(src, "rb") as f:
            while data := f.read(512):
                yield data
        return
    import serial
    port = serial.Serial(baudrate=codec.P["serial_baud"], timeout=0.1)
    port.port, port.dtr, port.rts = src, False, False   # 打開 COM 時不要讓開發板重開機
    port.open()
    while True:
        yield port.read(512)


def records(src, parser=None):
    parser = parser or codec.Parser()
    for data in chunks(src):
        for f in parser.feed(data):
            yield codec.decode(f)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    sys.stdout.reconfigure(encoding="utf-8")
    parser = codec.Parser()
    try:
        for r in records(sys.argv[1], parser):
            if r["type"] == "EVENT":
                e = codec.describe_event(r["code"], r["value"])
                print(f"{r['t']:>8} ms  {e['name']:<22}{e['zh']}")
            else:
                print(f"{r['t']:>8} ms ", {k: v for k, v in r.items() if k != "t"})
    except KeyboardInterrupt:
        pass
    print("壞掉的封包：", parser.bad)
