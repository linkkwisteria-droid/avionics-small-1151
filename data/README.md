# avionics-small-1151/data

## Overview
任務數據：每個任務一個資料夾，裡面只有 SD 卡原始任務檔（`.bin`）與地面站轉出的 CSV＋JSON。數據由地面站產生（結束任務後自動下載存檔），在地面站的**任務檔案室**查看、移動、改名與回放。

**Notes**
- `.bin` 是原始數據，**永不修改**；CSV＋JSON 可以隨時用地面站重新轉出。
- 四個資料夾 = 建立任務時選的任務類型；資料夾名稱（任務編號）= 建立任務的電腦時間 `YYYYMMDDhhmmss`，重複時加 1 s。
- 不要手動搬移或改名：在任務檔案室操作（移動只能 實際飛行 ↔ 實際測試、HIL ↔ SIL）。
- SD 卡另外複製出來的 `.bin`：建立 `data/<類別>/<任務編號>/` 放進去，在任務檔案室按「轉換」。
- OpenRocket 模擬不放這裡，放 [simulation/](../simulation/README.md)。

## Links
- 教學：[3-4 記錄與任務](../tutorial/3-4-記錄與任務.md)、[5-2 看數據並改進](../tutorial/5-2-看數據並改進.md)

## Contents
1. [File Structure](#1-file-structure)
2. [File Format](#2-file-format)
3. [Data Log](#3-data-log)

---

## 1. File Structure
```text
data
├─flight                        # 實際飛行
├─test                          # 實際測試（地面測試、點火測試…）
├─hil                           # HIL 硬體迴路模擬（真實航電＋注入的模擬數據）
├─sil                           # SIL 軟體迴路模擬（電腦上的虛擬航電）
│  └─<YYYYMMDDhhmmss>           # 一個任務一個資料夾（任務編號）
│     ├─<編號>.bin              # SD 卡原始任務檔（binary record，格式見 protocol.md）
│     ├─<編號>.csv              # 時間序列（Excel 可直接開）
│     └─<編號>.json             # 任務資訊與統計
└─README.md
```

## 2. File Format
### 2.1 CSV（`export.py`）
UTF-8（含 BOM，Excel 不會亂碼），每列一筆 `SENSOR`，依任務時間排序。

| Column | Unit | Description |
| :--- | :--- | :--- |
| `t_s` | s | 任務時間 |
| `pc_time` | ISO 8601 | 電腦時間（依該段開機的 `TIME_SYNC` 推算；不知道時留空） |
| `state` | — | 當時的 FSM 狀態 |
| `ax_g` `ay_g` `az_g` | g | 加速度（已套用校準參數） |
| `gx_dps` `gy_dps` `gz_dps` | °/s | 角速度（已扣零點） |
| `pressure_hpa` | hPa | 氣壓 |
| `temperature_c` | °C | 溫度 |
| `altitude_m` | m | 海拔（以任務的 `QNH` 用標準大氣公式換算；2026-12-12 起，之前是離地高度） |
| `vbat_v` | V | 最近一筆電池電壓 |

### 2.2 JSON（`mission-json 2`）
`mission-json 2`（2026-12-12）：`altitude_m`、`summary` 的最高高度與頂點改為海拔。舊任務由 `.bin` 重新轉出即可（`.bin` 不變）。

| Key | 內容 |
| :--- | :--- |
| `mission` | 名稱、地點、負責人、裝置名稱、任務類型、建立時間、天氣 |
| `simulation` | HIL / SIL 用的模擬（`folder`、`sim`） |
| `files` | `.bin` 大小、CRC32、壞掉的 record 數、`SENSOR` 筆數 |
| `params` | 建立時（`initial`）與最後（`final`）的參數、每次修改 |
| `states` / `events` / `boots` | 狀態時間、事件、重開機 |
| `time_syncs` / `time_segments` | 電腦時間對應（每段開機一組） |
| `summary` | 時長、最高高度、最大加速度與速度、`BOOST` 時刻、點火結果 |

### 2.3 感測器層級 CSV（模擬）
存在 `simulation/<模擬>/sensor/`（不在 `data/`），格式 `sensor-csv 1`（`sensor-csv 1`）：數值與航電 `SENSOR` / `HIL_IMU` / `HIL_BARO` record 相同，讀寫程式為 [sensor_csv.py](../ground-station/sensor_csv.py)。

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

保留四筆標準測試，其餘已移除。都不是實際飛行數據。

| Mission | 名稱 | 說明 |
| :--- | :--- | :--- |
| `sil/20261223175239` | SIL-01 標準飛行流程驗證 | 模擬 `small-rocket-1151` 完整跑完；頂點 44.2 m、最大 7.0 g。`RECOVERY_ENABLE` 關閉，所以記錄 `RECOVERY_WOULD_FIRE` = 2 |
| `test/20261212230102` | TEST-01 回收點火測試 | 實機，在 `STANDBY` 測試點火兩次（`TEST_FIRE`） |
| `test/20261212231458` | TEST-02 手持飛行邏輯測試 | 實機，手持晃動觸發發射判定，確認狀態依序切換；`RECOVERY_WOULD_FIRE` = 2 |
| `test/20261213021322` | TEST-03 待命續航測試 | 實機，記錄約 30 分鐘；末段曾進入 `BOOST`，不是飛行，高度與速度不代表飛行性能 |
