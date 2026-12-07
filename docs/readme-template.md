# README Template

本文件定義 repo 內所有 README 的格式。複製下方對應範本後，替換 `<...>` 內容，並刪除 `<!-- -->` 註解。

## 撰寫規則

- **頁首區（不編號）**：標題 → Info（僅根目錄）→ Overview → Links → Contents，每份 README 皆須具備。
- **正文區（編號）**：從 `1. File Structure` 開始，各資料夾的自訂章節依序接在後面，並同步更新 Contents。
- **標題**：從 repo 名稱起算的完整路徑，例如 `avionics-small-1151/hardware/bay`，須與實際位置一致。
- **Info**：僅根目錄使用；Summary 限一句話。
- **Overview**：子資料夾先以 1–2 句說明內容與入口檔案，再以 **Notes** 條列必讀須知。
- **Links**：根目錄放專案資源；子資料夾放參考資料、參考 repo、軟體下載點。無連結時寫「無」，保留此節。
- **File Structure**：子資料夾的樹從自身開始畫，每個項目以 `#` 註解說明用途。

---

## 根目錄範本

````markdown
# <repo-name>

| Item | Description |
| :--- | :--- |
| **Project** | <專案名稱> |
| **Author** | <作者或組別> |
| **Built Date** | <YYYY-MM-DD> |
| **Summary** | <一句話說明本專案> |

## Overview
<本 repo 的目的、涵蓋範圍，以及各子資料夾的分工。>

## Links
- [<資源名稱>](<url>)：<說明>

## Contents
1. [File Structure](#1-file-structure)
2. [Contributors](#2-contributors)

---

## 1. File Structure
```text
<repo-name>
├─<folder>          # <用途>
└─<folder>          # <用途>
```

## 2. Contributors
| No. | Name | Email |
| :-: | :--- | :--- |
| 01 | <姓名> | <email> |
````

---

## 子資料夾範本

````markdown
# <repo-name>/<path>/<folder>

## Overview
<這個資料夾放什麼、從哪個檔案開始使用。>

**Notes**
- <必讀須知，例如軟體版本、修改後須同步匯出的檔案>

## Links
- [<參考資料 / 參考 repo / 軟體下載>](<url>)：<說明>

## Contents
1. [File Structure](#1-file-structure)
2. [<自訂章節>](#2-<自訂章節-anchor>)

---

## 1. File Structure
```text
<folder>
├─<file>            # <用途>
└─<file>            # <用途>
```

## 2. <自訂章節>
<!-- 例如 Overview 細節、Pin Configuration、Edit History 等 -->
````
