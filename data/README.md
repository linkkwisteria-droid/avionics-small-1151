# avionics-small-1151/data

## Overview
所有數據的存放處：SD 卡原始檔、OpenRocket 匯出檔，以及由 [Data Center](../ground-station/data-center/README.md) 轉換後的飛行、測試與模擬數據。地面站統一從此資料夾讀取數據。

**Notes**
- `raw/` 與 `openrocket/` 是原始數據，**永不修改**；轉換、裁切、補缺的結果另存到其他資料夾，並在檔頭記錄處理方式。
- 轉換一律用 Data Center，不手動編輯 CSV。
- 飛行、測試、模擬數據使用相同的 [2. CSV Format](#2-csv-format)，MCC 才能疊圖比對與 HIL 注入。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)
2. [CSV Format](#2-csv-format)
3. [Data Log](#3-data-log)

---

## 1. File Structure
```text
data
├─raw                           # SD 卡 .bin 原始檔（MCC「數據設定 → SD 卡檔案」下載到這裡）
├─openrocket                    # OpenRocket 匯出的 CSV（原始，永不修改）
├─flight                        # 實際飛行數據（規劃中）
├─test                          # 地面測試數據（規劃中）
├─sim                           # OpenRocket 轉換後的感測器層級數據（HIL 注入、MER 回放）
└─README.md
```

**命名規則**：`YYYY-MM-DD_<事件>_<補充>`，日期開頭使檔案依時間排序；轉換結果沿用原檔名並加後綴（例如 `_sensor.csv`）。

| Folder | Example |
| :--- | :--- |
| `openrocket/` | `2026-12-09_sim-nominal.csv` |
| `sim/` | `2026-12-09_sim-nominal_sensor.csv`（＋比對圖 `.png`） |
| `flight/` | `2026-12-20_flight-01_team-a_sensor.csv` |
| `test/` | `2026-12-10_ignition-bench_sensor.csv` |

## 2. CSV Format
**感測器層級 CSV**（`sensor-csv 1`）：數值與航電 `SENSOR` / `HIL_IMU` / `HIL_BARO` record 相同，讀寫程式為 [sensor_csv.py](../ground-station/data-center/sensor_csv.py)。

- 檔頭：`# key: JSON 值` 的註解行，記錄 `source`（原始檔）、`hz`、`axis_up` / `axis_fwd`、`noise` / `seed`、`events_ms`（事件時間）、摘要與建議參數，以及人工補齊的部分（`synthetic_descent_mps`）。
- 時間零點：原始檔的 t = 0（OpenRocket 為點火時刻）；離架時刻見 `events_ms.LIFTOFF`。

| Column | Unit | Description |
| :--- | :--- | :--- |
| `t_ms` | ms | 時間，固定取樣率 `hz` |
| `ax` `ay` `az` | LSB | MPU6050 加速度原始值（±16 g，2048 LSB/g），IMU 軸向 |
| `gx` `gy` `gz` | LSB | MPU6050 角速度原始值（±2000 °/s，16.4 LSB/(°/s)） |
| `pressure` | Pa × 256 | BMP280 補償後氣壓（Q24.8） |
| `temperature` | 0.01 °C | BMP280 溫度 |
| `liftoff_pin` | 0 / 1 | 離架插銷，1 = 已拔出（模擬數據為 OpenRocket 離架時間；HIL 不注入，只供比對） |

## 3. Data Log

| File | Description |
| :--- | :--- |
| `openrocket/2026-12-09_sim-motor-tail-abort.csv` | 第一份有開傘的模擬。推力檔 `UNO-12_R.eng` 前段 9 s 與尾段（到 14.2 s）是雜訊，頂點開傘時仍判定燃燒中，OpenRocket 在 12.5 s 中止（`SIM_ABORT`），沒有下降段。頂點 44 m，發射角 15°。 |
| `sim/2026-12-09_sim-motor-tail-abort_sensor.csv` | 上列轉換，200 Hz、+Y 朝上、+X 正面、有雜訊；**下降段以 6 m/s 人工補齊**（`--extend-descent 6`），只供 MCC / HIL 流程測試。 |
| `openrocket/2026-12-09_sim-deploy-delay.csv` | 同一模型與原始推力檔，降落傘改在頂點後 1.8 s 開（推力檔雜訊在 14.2 s 結束），模擬跑完。頂點 44 m（12.48 s）、開傘 14.28 s（下降 20.4 m/s，OpenRocket 警告高速開傘）、開傘後 12.1 m/s、落地 16.40 s。 |
| `sim/2026-12-09_sim-deploy-delay_sensor.csv` | 上列轉換，200 Hz、+Y 朝上、+X 正面、有雜訊；**目前 HIL 用這份**。開傘時序比航電晚（航電偵測到頂點就點火）。 |
