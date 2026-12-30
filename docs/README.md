# avionics-small-1151/docs

## Overview
給人讀的文件。想操作航電看 [manual.md](manual.md)，想知道為什麼這樣設計看 [design/](design/README.md)，想從零學起看 [tutorial/](../tutorial/README.md)（在根目錄）。

**Notes**
- 設計規格是實作的依據；介面與協定的唯一來源是 [firmware/protocol.yaml](../firmware/protocol.yaml)，`design/` 內的表格只是摘要。
- 設計檔名以兩位數編號開頭，新增主題用下一個編號，不重複使用。
- 教學與設計**分開**，教學在根目錄 `tutorial/`：教學給初學者，初稿由 Claude 撰寫、使用者修改定稿；設計給維護者，跟著程式更新。
- 圖片一律放 `images/`（教學的圖片放 `tutorial/images/`），檔名小寫、用連字號，以相對路徑引用。還缺的圖片列在根目錄的 [IMAGES-TODO.md](../IMAGES-TODO.md)。

## Links
- 教學：[1-1 你收到一個任務](../tutorial/1-1-你收到一個任務.md)、[1-2 建立你的 repo](../tutorial/1-2-建立你的-repo.md)
- [draw.io](https://app.diagrams.net/)：編輯 `images/system-block-diagram.drawio`

## Contents
1. [File Structure](#1-file-structure)
2. [README 格式](#2-readme-格式)
3. [命名規則](#3-命名規則)

---

## 1. File Structure
```text
docs
├─design                        # 設計規格 01–09 與需求，見 design/README.md
├─images
│  ├─system-block-diagram.drawio / .svg  # 系統方塊圖
│  ├─assembly                   # 爆炸圖、組裝步驟、鑽孔治具
│  ├─electronics                # 洞洞板佈局、飛線接線圖
│  ├─ground-station             # 地面站截圖
│  └─photos                     # 實體照片（待補）
├─manual.md                     # 使用手冊
├─VERIFICATION.md               # 暫時：實機驗證清單
└─README.md
```

## 2. README 格式
新增資料夾時照抄 [bay/README.md](../bay/README.md) 的結構再改內容。

- **頁首區（不編號）**：標題 → Info（僅根目錄）→ Overview → Links → Contents，每份 README 皆須具備。
- **正文區（編號）**：從 `1. File Structure` 開始，各資料夾的自訂章節依序接在後面，並同步更新 Contents。
- **標題**：從 repo 名稱起算的完整路徑，例如 `avionics-small-1151/bay`，須與實際位置一致。
- **Info**：僅根目錄使用；Summary 限一句話。
- **Overview**：子資料夾先以 1–2 句說明內容與入口檔案，再以 **Notes** 條列必讀須知。
- **Links**：根目錄放專案資源；子資料夾放參考資料、參考 repo、軟體下載點。無連結時寫「無」，保留此節。
- **缺圖**：先寫一行 `> 〔待補照片 Pn〕說明 → 路徑`，並登記到根目錄的 `IMAGES-TODO.md`。
- **File Structure**：子資料夾的樹從自身開始畫，每個項目以 `#` 註解說明用途。

## 3. 命名規則
新增檔案或資料夾時照這裡；現有路徑寫在程式裡的不為了單複數改名。

- **放很多個同類檔案或項目**：加 s，例如 `params/`、`images/`、`exports/`、`parts.csv`。
- **不可數、一個主題或類別、單一物件**：不加 s，例如 `data/`、`design/`、`flight/`、`bay/`。
- **程式模組**：看內容是一個還是多個，例如 `sensors.h`（多顆感測器）、`logger.h`（一個記錄器）。
- **例外**：`simulation/` 與其中的 `sensor/`、`plot/` 維持單數，地面站程式使用這些路徑。
- **字序**：照英文順序，用途在前、物件在後，例如 `drill-jig`。同一個物件的 3D 檔、圖片、照片用同一個名稱。
- **格式**：小寫、用連字號；Python 與 C 程式檔用底線；KiCad 元件檔照 KiCad 的命名。
