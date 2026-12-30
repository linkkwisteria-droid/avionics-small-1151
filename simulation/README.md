# avionics-small-1151/simulation

## Overview
OpenRocket 飛行模擬。**每個模擬一個資料夾**，裡面有火箭模型、推進器、OpenRocket 匯出檔與轉換結果；地面站的任務檔案室列出所有模擬，HIL / SIL 任務從這裡選數據。目前使用的是 `small-rocket-1151/`；新模擬從空的範本 `template/` 複製開始。

**Notes**
- `openrocket/` 依**來源**命名：裡面是 OpenRocket 匯出的 CSV（CSV 就是 OpenRocket 的匯出格式），是**原始數據，永不修改**；`sensor/`（同樣是 CSV，但已轉成感測器數值）、`plot/` 由地面站產生，可以刪掉重做。
- 匯出 CSV 一定要勾選「包含欄位說明」與「包含飛行事件」，欄位見 §3；格式不對時地面站會跳出教學。
- **模擬請用 `UNO-12_R_processed.eng`**：它由靜態測試原始紀錄 `UNO-12_R.eng`（已移除）處理而來；原始紀錄前 8.95 s 與 10.15–14.2 s 是 0–1.2 N 的雜訊，會讓頂點開傘時仍判定燃燒中而中止模擬。已確認（2026-12-13）：前段是點火前雜訊，尾段是沒有推力的餘燒，處理檔只留 8.95–10.15 s 是正確的。
- `.ork` 只記推進器的廠商與名稱（`NCKUISP` `UNO12R-P`），不記路徑：要先讓 OpenRocket 找得到 `.eng`（複製到 `%APPDATA%\OpenRocket\ThrustCurves\`，或在 OpenRocket 偏好設定加入模擬資料夾），再開啟 `.ork`。
- 請於 §2 記錄 OpenRocket 版本；不同版本的模擬結果可能不同。

## Links
- 教學：[1-3 火箭怎麼飛](../tutorial/1-3-火箭怎麼飛.md)、[3-10 SIL 與 HIL](../tutorial/3-10-SIL-與-HIL.md)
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
├─small-rocket-1151             # 目前使用的模擬：small-rocket-1151.ork、UNO-12_R_processed.eng
├─template                      # 空的範本：template.ork（只有空的火箭）、UNO-12_R_processed.eng
└─README.md
```

## 2. Simulations

| Item | Value |
| :--- | :--- |
| OpenRocket Version | 24.12（`.ork` 檔內記錄；匯出的 CSV 不含版本） |
| Motor | UNO-12（`UNO-12_R_processed.eng`，OpenRocket 內名稱 `UNO12R-P`；原檔為 `UNO12R`） |

| Simulation | 匯出檔 | Description |
| :--- | :--- | :--- |
| `small-rocket-1151` | `openrocket/small-rocket-1151.csv` | 發射角 15°、平均風速 6.5 m/s（`.ork` 設定，標準差 1.3 m/s；CSV 實際風速 3.6–10.7 m/s、平均 5.5 m/s）；推力檔 `UNO12R-P`，頂點開傘、不延遲。頂點 44.2 m（3.39 s），開傘後下降約 10.2 m/s、觸地 10.8 m/s（偏快，傘的大小待回收組數據，07） |

> **`.ork` 與匯出檔不是同一次模擬**：`.ork` 在匯出之後（2026-12-17）又存過，裡面存的結果是起飛質量約 680 g、頂點 42.0 m；CSV（2026-12-16 匯出）是 672.8 g、頂點 44.2 m。上表的頂點與下降數據以 CSV 為準；CSV 不記錄風速設定值，無法確認匯出當時的設定是否也是 6.5 m/s。

## 3. 新增模擬與匯出
1. 複製 `template/` 成新資料夾（例如 `simulation/2027-launch-a/`），把 `.ork` 改成同名，在 OpenRocket 裡建好火箭。
2. 推進器選 `UNO12R-P`（見 Notes），降落傘設為頂點開啟，跑模擬。
3. 模擬 → 匯出資料（Export）→ CSV，**勾選全部欄位**（至少：時間、高度、垂直速度、垂直加速度、總加速度、推力、阻力、質量、仰角、方位角、滾轉角速度、氣壓、溫度），並勾選「包含欄位說明」與「包含飛行事件」，存到 `openrocket/<名稱>.csv`。

   ![OpenRocket 匯出視窗](../docs/images/openrocket-export.png)

4. 地面站 → 任務檔案室 → OpenRocket 模擬 → 「比對圖」（還沒轉換會自動轉換）；或命令列：
   ```powershell
   python ground-station/openrocket.py simulation/<模擬>/openrocket/<名稱>.csv --plot
   ```
5. 建立任務時「參數來源」選 **OpenRocket 匯入並計算**，地面站依模擬自動設定 `APOGEE_PREDICT_MS`（離架到頂點）、`LAUNCH_ACC_MG`（最大軸向加速度 ÷ 3，至少 1.5 g）、`CHUTE_SPEED_CMS`（1.5 × 開傘後下降速度），其餘參數用韌體預設值（[03 §3.2](../docs/design/03-parameters.md#32-建立任務時的參數來源v8)）。

   ![OpenRocket 比對圖](../docs/images/ground-station/openrocket.png)
