# avionics-small-1151/ground-station

## Overview
地面站程式，用於讀取、顯示與分析 [data](../data/README.md) 內的飛行、測試與模擬數據，並可將 OpenRocket 模擬結果與實際飛行數據疊圖比對。

**Notes**
- 地面站尚未開始開發，本資料夾目前僅有此 README。
- 所有數據皆從 `data/` 讀取，格式以 [data/README.md](../data/README.md) 定義的統一 CSV 格式為準。
- OpenRocket 匯出的 CSV 須先經 `tools/` 內的轉換程式轉為統一格式。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)

---

## 1. File Structure
```text
ground-station                  # 規劃中，語言預定為 Python
├─src                           # 地面站主程式
├─tools                         # 小工具：OpenRocket 轉檔、CSV 繪圖等
├─requirements.txt              # Python 相依套件
└─README.md
```
