"""把 HackMD 教學書同步到本資料夾（單向：HackMD → repo，只用 Python 標準函式庫）。

    python tutorial/sync.py            # 下載並更新
    python tutorial/sync.py --check    # 只列出差異，不寫檔（有差異時結束碼為 1）

以 HackMD 為準：章節檔會被覆蓋，請到 HackMD 修改文字，不要改這裡的章節檔。
反方向（第一次把初稿放上 HackMD）用 publish.py。書的目錄還是舊版時不會執行；只刪除以前同步下來的檔案，不會刪除初稿。
"""
import hashlib
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

from publish import digest, load_state, save_state, to_repo

BOOK = "https://hackmd.io/@linkk-wisteria/small-avionics-1151"
HERE = Path(__file__).resolve().parent
IMAGES = HERE / "images"
MARK = "<!-- HackMD 同步檔，請勿在此修改：{} -->\n\n"   # publish.py 上傳時會去掉
IMAGE_URL = re.compile(r"https://(?:hackmd\.io/_uploads|i\.imgur\.com)/[\w.-]+\.(?:png|jpe?g|gif|svg|webp)", re.I)


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (tutorial-sync)"})
    with urllib.request.urlopen(request, timeout=30) as response:
        return response.read()


def chapters(book):
    """書的目錄 → [(檔名, 章名, 標題, 筆記 id)]；檔名 = 章-序號-標題；標題開頭有「章-序號」就用它。"""
    out, part, order, part_name = [], 0, 0, "首頁"
    for line in book.splitlines():
        if line.startswith("# "):
            part, order, part_name = part + 1, 0, re.sub(r"^\d+\.\s*", "", line[2:].strip())
        link = re.match(r"\s*[-*] \[(.+?)\]\(https://hackmd\.io/([\w-]+)(?:/publish)?\)", line)
        if link:
            number = re.match(r"(\d+-\d+)\.?\s+", link[1])
            title = re.sub(r"^\d+(-\d+)?\.?\s+", "", link[1]).strip()
            name = re.sub(r'[\\/:*?"<>|\s]+', "-", title)
            out.append((f"{number[1] if number else f'{part}-{order}'}-{name}.md", part_name, title, link[2]))
            order += 1
    return out


def main(check):
    book = chapters(fetch(BOOK + "/download").decode("utf-8"))
    if not book:
        sys.exit("讀不到書的目錄，沒有修改任何檔案")
    state = load_state()
    notes = {note: name for name, _, _, note in book}
    if not state or not any(s["id"] in notes for s in state.values()):
        sys.exit("HackMD 上的書還是舊版，沒有修改任何檔案。先用 publish.py 上傳，再換掉書的目錄")
    files, images = {}, {}
    for name, _, _, note in book:                       # 先全部下載成功才寫檔
        text = fetch(f"https://hackmd.io/{note}/download").decode("utf-8").replace("\r\n", "\n")
        state[name] = {"id": note, "sha": digest(text)}
        text = to_repo(text, notes)
        for url in set(IMAGE_URL.findall(text)):
            local = hashlib.sha1(url.encode()).hexdigest()[:10] + Path(url).suffix.lower()
            images[IMAGES / local] = url
            text = text.replace(url, f"images/{local}")
        files[HERE / name] = MARK.format(f"https://hackmd.io/{note}") + text.rstrip() + "\n"

    rows, last = ["| 章 | 筆記 | HackMD |", "| :--- | :--- | :--- |"], None
    for name, part, title, note in book:
        rows.append(f"| {part if part != last else ''} | [{title}]({urllib.parse.quote(name)}) | [開啟](https://hackmd.io/{note}) |")
        last = part
    readme = HERE / "README.md"
    files[readme] = re.sub(r"(<!-- toc -->\n).*?(<!-- /toc -->)", lambda m: m[1] + "\n".join(rows) + "\n" + m[2],
                           readme.read_text(encoding="utf-8"), flags=re.S)

    changed = [p for p, text in files.items() if not p.exists() or p.read_text(encoding="utf-8") != text]
    stale = [p for p in HERE.glob("[0-9]*-*.md") if p not in files     # 已從書中移除或改名
             and p.read_text(encoding="utf-8").startswith(MARK[:14])]
    missing = [p for p in images if not p.exists()]
    for label, paths in (("更新", changed), ("刪除", stale), ("圖片", missing)):
        for p in paths:
            print(label, p.name)
    if not (changed or stale or missing):
        print("已是最新")
    if check:
        sys.exit(1 if changed or stale or missing else 0)
    IMAGES.mkdir(parents=True, exist_ok=True)
    for p in missing:
        p.write_bytes(fetch(images[p]))
    for p in changed:
        p.write_text(files[p], encoding="utf-8", newline="\n")
    for p in stale:
        p.unlink()
    save_state({name: state[name] for name in notes.values()})


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main("--check" in sys.argv[1:])
