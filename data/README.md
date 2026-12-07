# avionics-small-1151/data

## Overview
所有數據的存放處，分為實際飛行、地面測試與 OpenRocket 模擬三類。地面站統一從此資料夾讀取數據。

**Notes**
- 本資料夾目前僅有此 README，數據將陸續加入。
- 原始數據不得修改；需要清理或裁切時，另存新檔並於檔名加上 `_processed`。
- 飛行與模擬數據須使用 [2. CSV Format](#2-csv-format) 的統一格式，地面站才能疊圖比對。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)
2. [CSV Format](#2-csv-format)
3. [Data Log](#3-data-log)

---

## 1. File Structure
```text
data                            # 規劃中
├─flight                        # 實際飛行數據
├─test                          # 地面測試數據（點火、氣壓計、IMU 等）
├─simulation                    # OpenRocket 模擬數據（已轉為統一格式）
└─README.md
```

**命名規則**：`YYYY-MM-DD_<事件>_<補充>.csv`，日期開頭使檔案依時間排序。

| Folder | Example |
| :--- | :--- |
| `flight/` | `2026-12-20_flight-01_team-a.csv` |
| `test/` | `2026-12-10_ignition-bench.csv` |
| `simulation/` | `2026-12-15_sim-nominal.csv` |

## 2. CSV Format
<待韌體記錄格式確定後定義：欄位名稱、單位、取樣率、時間零點>

| Column | Unit | Description |
| :--- | :--- | :--- |
| `time` | s | <時間零點定義> |

## 3. Data Log

| File | Description |
| :--- | :--- |
| <檔名> | <日期、地點、哪一隊、天候、結果> |
