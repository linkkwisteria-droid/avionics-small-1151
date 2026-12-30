"""把 tutorial/ 的章節轉成 HackMD 能看的樣子，並上傳成筆記（只用 Python 標準函式庫）。

    python tutorial/publish.py                # 只檢查，不連網路
    python tutorial/publish.py --out 資料夾   # 輸出轉換好的檔案，自己貼上去
    python tutorial/publish.py --upload       # 上傳：沒有的建立，有改過的更新；最後印出書的目錄

上傳需要 HackMD 的 API token（HackMD 設定 → API），執行時輸入，不會存檔；也可以放在環境變數 HACKMD_TOKEN。
圖片與檔案連結指向 GitHub 的 master，所以上傳前要先 push。
每一頁的筆記代碼記在 hackmd.json；在 HackMD 上改過的筆記不會被覆蓋。反方向（HackMD → repo）用 sync.py。
"""
import getpass
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
STATE = HERE / "hackmd.json"                      # {檔名: {"id": 筆記代碼, "sha": 上次上傳的內容}}
API = "https://api.hackmd.io/v1/notes"
NOTE = "https://hackmd.io/{}/publish"               # publish = 閱讀模式
REPO, REF = "linkkwisteria-droid/avionics-small-1151", "master"
RAW = f"https://raw.githubusercontent.com/{REPO}/{REF}/"
BLOB, TREE = (f"https://github.com/{REPO}/{kind}/{REF}/" for kind in ("blob", "tree"))
MARK = re.compile(r"\A<!-- HackMD 同步檔.*?-->\n\n")
CODE = re.compile(r"(^```.*?^```[^\n]*$|`[^`\n]+`)", re.M | re.S)   # 程式碼裡的連結是範例，不轉
LINK = re.compile(r"(!?)(\[[^\]\n]*\]\()([^)\s]+)(\))")


def load_state():
    return json.loads(STATE.read_text(encoding="utf-8")) if STATE.exists() else {}


def save_state(state):
    STATE.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")


def digest(text):
    return hashlib.sha1(text.replace("\r\n", "\n").strip().encode()).hexdigest()


def pages():
    def key(p):
        return [int(n) for n in p.name.split("-")[:2]]
    return {p.name: MARK.sub("", p.read_text(encoding="utf-8")) for p in sorted(HERE.glob("[0-9]*-[0-9]*-*.md"), key=key)}


def map_links(text, change):
    """對程式碼以外的每個連結呼叫 change(是不是圖片, 網址)。"""
    parts = CODE.split(text)
    parts[::2] = [LINK.sub(lambda m: m[1] + m[2] + change(bool(m[1]), m[3]) + m[4], p) for p in parts[::2]]
    return "".join(parts)


def to_hackmd(text, notes, problems):
    """repo 的相對路徑 → 網址。notes = {檔名: 筆記代碼}。"""
    def change(image, url):
        if re.match(r"[a-z]+:|#", url):
            return url
        path, _, anchor = url.partition("#")
        anchor = anchor and "#" + anchor
        path = urllib.parse.unquote(path)
        if path in notes:
            return NOTE.format(notes[path]) + anchor
        full = Path(os.path.normpath(HERE / path))
        if not full.exists() or not full.is_relative_to(ROOT):
            problems.append(f"找不到 {url}")
            return url
        rel = urllib.parse.quote("" if full == ROOT else full.relative_to(ROOT).as_posix())
        if full.is_dir():
            return TREE + rel + ("/" if path.endswith("/") and rel else "") + anchor
        return (RAW if image else BLOB) + rel + anchor
    return map_links(text, change)


def to_repo(text, files):
    """to_hackmd 的反方向。files = {筆記代碼: 檔名}。"""
    def change(image, url):
        base, _, anchor = url.partition("#")
        anchor = anchor and "#" + anchor
        for prefix in (RAW, BLOB, TREE):
            if base.startswith(prefix):
                rel = urllib.parse.unquote(base[len(prefix):])
                return (rel[len("tutorial/"):] if rel.startswith("tutorial/") else "../" + rel) + anchor
        note = re.fullmatch(r"https://hackmd\.io/([\w-]+)(?:/publish)?", base)
        return files[note[1]] + anchor if note and note[1] in files else url
    return map_links(text, change)


def book(text, notes):
    """封面的大綱 → 書的目錄。"""
    out = []
    for name in notes:
        if name.startswith("0-0-"):
            out.append(f"- [小火箭航電教學]({NOTE.format(notes[name])})")
    for line in text.splitlines():
        part = re.match(r"### 第.篇 (.+)", line)
        page = re.match(r"\|(\d+)-(\d+)\|\[(.+?)\]\((.+?)\)", line)
        if part:
            out += ["", f"# {sum(x.startswith('# ') for x in out) + 1}. {part[1]}"]
        elif page and page[4] in notes:
            out.append(f"- [{page[1]}-{page[2]} {page[3]}]({NOTE.format(notes[page[4]])})")
    return "\n".join(out) + "\n"


class HackMD:
    def __init__(self, token):
        self.token = token

    def __call__(self, method, path="", body=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(API + path, data, method=method, headers={
            "Authorization": "Bearer " + self.token, "Content-Type": "application/json", "User-Agent": "tutorial-publish"})
        for wait in (30, 60, 120, 0):
            try:
                with urllib.request.urlopen(request, timeout=30) as response:
                    text = response.read().decode("utf-8")
                    return json.loads(text) if text.startswith("{") else {}
            except urllib.error.HTTPError as e:
                if e.code != 429 or not wait:
                    hint = {401: "token 不對", 403: "沒有權限", 429: "超過 HackMD 的次數限制，晚一點再執行一次"}.get(e.code, "")
                    sys.exit(f"HackMD 回覆 {e.code} {hint}。已完成的都記在 hackmd.json，再執行一次會接著做")
                print(f"HackMD 說太快了，等 {wait} 秒")
                time.sleep(wait)


def upload(texts, api):
    state = load_state()
    fresh = set()
    for name, text in texts.items():              # 先建立全部筆記，才會有每一頁的網址
        if name in state:
            continue
        content = to_hackmd(text, {}, [])
        note = api("POST", "", {"title": text.split("\n", 1)[0], "content": content,
                                "readPermission": "guest", "writePermission": "owner"})
        note = note.get("note", note)             # 207：建立成功，但有部分設定失敗
        state[name] = {"id": note["id"], "sha": digest(content)}
        save_state(state)                         # 每建立一篇就存，中斷也不會重複建立
        fresh.add(name)
        print("建立", name, flush=True)
    notes = {name: s["id"] for name, s in state.items()}
    for name, text in texts.items():
        content, s = to_hackmd(text, notes, []), state[name]
        if digest(content) == s["sha"]:
            continue
        if name not in fresh and digest(api("GET", "/" + s["id"])["content"]) != s["sha"]:
            print("略過", name, "：HackMD 上改過，先執行 sync.py")
            continue
        api("PATCH", "/" + s["id"], {"content": content})
        s["sha"] = digest(content)
        save_state(state)
        print("更新", name, flush=True)
    return notes


def main(args):
    texts, bad = pages(), 0
    notes = {name: s["id"] for name, s in load_state().items()}
    out = Path(args[1]) if args[:1] == ["--out"] and len(args) == 2 else None
    if args and not out and args != ["--upload"]:
        sys.exit(__doc__)
    for name, text in texts.items():
        problems = []
        converted = to_hackmd(text, notes, problems)
        for p in problems:
            print(name, p)
        bad += len(problems)
        if out:
            out.mkdir(parents=True, exist_ok=True)
            (out / name).write_text(converted, encoding="utf-8", newline="\n")
    print(f"{len(texts)} 頁，{bad} 個連結有問題，{sum(n in notes for n in texts)} 頁已經在 HackMD 上")
    if args != ["--upload"]:
        return
    if bad:
        sys.exit("先修好連結再上傳")
    token = os.environ.get("HACKMD_TOKEN") or getpass.getpass("HackMD token（輸入時不會顯示）：")
    notes = upload(texts, HackMD(token.strip()))
    print("\n把下面整段貼到書的目錄筆記：\n\n" + book(next(iter(texts.values())), notes))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1:])
