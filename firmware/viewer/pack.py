"""觀眾網頁打包：index.html（內嵌 protocol.js）→ gzip → firmware/avionics/viewer_html.h

用法（在 firmware/viewer/ 內）：
    python pack.py

修改網頁或 protocol.yaml 後執行，再用 Arduino IDE 重新燒錄。手機連上 ESP32 熱點後沒有網路，
所以所有程式碼都要內嵌，不可使用 CDN。
"""
import gzip
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "avionics" / "viewer_html.h"

html = (HERE / "index.html").read_text(encoding="utf-8")
js = (HERE / "protocol.js").read_text(encoding="utf-8")
tag = '<script src="protocol.js"></script>'
if tag not in html:
    raise SystemExit(f"index.html 內找不到 {tag}")
data = gzip.compress(html.replace(tag, f"<script>\n{js}</script>").encode("utf-8"), compresslevel=9, mtime=0)

rows = [", ".join(f"0x{b:02X}" for b in data[i:i + 16]) for i in range(0, len(data), 16)]
OUT.write_text(
    "// 由 firmware/viewer/pack.py 從 firmware/viewer/index.html 產生，勿手動修改。\n"
    "#pragma once\n"
    f"const size_t VIEWER_HTML_GZ_LEN = {len(data)};\n"
    "const uint8_t VIEWER_HTML_GZ[] PROGMEM = {\n  " + ",\n  ".join(rows) + "\n};\n",
    encoding="utf-8", newline="\n")
print(f"{OUT.relative_to(HERE.parent.parent)}：{len(data)} bytes（gzip）")
