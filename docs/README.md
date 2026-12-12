# avionics-small-1151/docs

## Overview
給人讀的文件：設計規格、系統圖、圖片與 README 格式。第一次來先讀 [design/README.md](design/README.md) 的名詞表；教學在根目錄的 [tutorial/](../tutorial/README.md)。

**Notes**
- 設計規格是實作的依據；介面與協定的唯一來源是 [firmware/avionics/protocol.yaml](../firmware/avionics/protocol.yaml)，`design/` 內的表格只是摘要。
- 設計檔名以兩位數編號開頭（`01-architecture.md`），依主題排序；新增主題用下一個編號，不重複使用。
- 圖片放 `images/`，依使用的文件分子資料夾：`images/<文件或章節名>/<描述>.png`（小寫、連字號），以相對路徑引用。可編輯的原始檔（draw.io）放 `diagrams/`，旁邊放同名 `.svg` 預覽。
- 開發日誌（`devlog/`）v7 刪除：決策寫進 `design/`，歷史看 git log。

## Links
- [draw.io](https://app.diagrams.net/)：編輯 `diagrams/*.drawio`

## Contents
1. [File Structure](#1-file-structure)

---

## 1. File Structure
```text
docs
├─design                        # 設計規格 01–09，見 design/README.md
├─diagrams                      # 系統方塊圖 system-block-diagram.drawio＋.svg
├─images                        # 文件用圖片：images/<文件名>/<描述>.png
├─assets
│  └─logo                       # 專案 logo（地面站 splash 用）
├─readme-template.md            # 所有 README 的格式範本
└─README.md
```
