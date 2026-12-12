# avionics-small-1151/simulation

## Overview
OpenRocket 飛行模擬。**每個模擬一個資料夾**，裡面有火箭模型、推進器、OpenRocket 匯出檔與轉換結果；地面站的任務檔案室（螢幕）列出所有模擬，HIL / SIL 任務從這裡選數據。新模擬從 `template/` 複製開始。

**Notes**
- `openrocket/` 內的匯出檔是**原始數據，永不修改**；`sensor/`、`plot/` 由地面站產生，可以刪掉重做。
- 匯出 CSV 一定要勾選「包含欄位說明」與「包含飛行事件」，欄位見 §3；格式不對時地面站會跳出教學。
- **模擬請用 `UNO-12_R_processed.eng`**：`UNO-12_R.eng` 是靜態測試原始紀錄，前 8.95 s 與 10.15–14.2 s 是 0–1.2 N 的雜訊，會讓頂點開傘時仍判定燃燒中而中止模擬。
- `.ork` 引用 `.eng` 時用相對路徑（推進器放在同一個資料夾），clone 後才能直接開啟。
- 請於 §2 記錄 OpenRocket 版本；不同版本的模擬結果可能不同。

## Links
- [OpenRocket 下載](https://openrocket.info/downloads.html)
- [ThrustCurve](https://www.thrustcurve.org/)：馬達推力曲線（`.eng`）資料庫

## Contents
1. [File Structure](#1-file-structure)
2. [Simulations](#2-simulations)
3. [新增模擬與匯出](#3-新增模擬與匯出)

---

## 1. File Structure
```text
simulation
├─<模擬>                         # 一個模擬一個資料夾（小寫、連字號）
│  ├─<模擬>.ork                  # OpenRocket 火箭模型
│  ├─<推進器>.eng                # 這個模擬用的推力曲線
│  ├─openrocket/<名稱>.csv       # OpenRocket 匯出（原始，不修改）；一個 .ork 可以有好幾個
│  ├─sensor/<名稱>.csv           # 轉成感測器層級數據（HIL / SIL 注入用，地面站產生）
│  └─plot/<名稱>.png             # 比對圖（地面站產生）
├─example                       # 範例：兩個匯出檔（開傘延遲、推力尾段中止）
├─template                      # 新模擬的起點：template.ork、UNO-12_R.eng、UNO-12_R_processed.eng
└─README.md
```

## 2. Simulations

| Item | Value |
| :--- | :--- |
| OpenRocket Version | <待填> |
| Motor | UNO-12（`UNO-12_R_processed.eng`，OpenRocket 內名稱 `UNO12R-P`；原檔為 `UNO12R`） |

| Simulation | 匯出檔 | Description |
| :--- | :--- | :--- |
| `example` | `sim-motor-tail-abort.csv` | 發射角 15°、有風；用原始推力檔 `UNO-12_R.eng`，12.5 s `SIM_ABORT`（轉換時用 `--extend-descent 6` 補齊下降段） |
| `example` | `sim-deploy-delay.csv` | 同上，開傘延到推力檔雜訊結束後（頂點後 1.8 s），模擬跑完 |

## 3. 新增模擬與匯出
1. 複製 `template/` 成新資料夾（例如 `simulation/2027-launch-a/`），把 `.ork` 改成同名。
2. OpenRocket 開啟 `.ork`，推進器選同資料夾的 `.eng`，跑模擬。
3. 模擬 → 匯出資料（Export）→ CSV，**勾選全部欄位**（至少：時間、高度、垂直速度、垂直加速度、總加速度、推力、阻力、質量、仰角、滾轉 / 俯仰 / 偏航角速度、氣壓、溫度），並勾選「包含欄位說明」與「包含飛行事件」，存到 `openrocket/<名稱>.csv`。
4. 地面站 → 任務檔案室 → 螢幕 → 選模擬 → 轉換；或命令列：
   ```powershell
   python ground-station/openrocket.py simulation/<模擬>/openrocket/<名稱>.csv --plot
   ```
5. 終端機或比對圖會列出建議的 `APOGEE_PREDICT_MS`；飛行控制室的「飛行邏輯 → 從 OpenRocket 帶入」可以直接套用。
