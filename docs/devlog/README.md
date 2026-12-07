# avionics-small-1151/docs/devlog

## Overview
開發日誌，記錄每次開發做了什麼、遇到什麼問題、為什麼這樣決定。給之後接手或學習的人了解設計演變的脈絡。

**Notes**
- 一天一個檔案，檔名為 `YYYY-MM-DD.md`，依日期自動排序。
- 圖片放在 `docs/images/devlog/<YYYY-MM-DD>/`，以相對路徑引用。
- 重要的設計決策請寫明「原因」與「考慮過的其他做法」。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)
2. [Entry Template](#2-entry-template)

---

## 1. File Structure
```text
devlog
├─YYYY-MM-DD.md                 # 當日開發紀錄
└─README.md
```

## 2. Entry Template
```markdown
# YYYY-MM-DD

## Done
- <完成的事項>

## Problems
- <遇到的問題與解法>

## Decisions
- <決定> — 原因：<為什麼>；其他做法：<考慮過但沒選的>

## Next
- <下一步>
```
