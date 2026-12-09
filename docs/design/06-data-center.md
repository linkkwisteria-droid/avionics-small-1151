# 06 Data Center

> 狀態：草案；§3 OpenRocket 轉換已實作（2026-12-09），其餘未開始。位置：`ground-station/data-center/`。Python 處理，HTML 介面。所有與 `data/` 有關的操作統一在這裡做，不手動到資料夾改名或刪除。

## 1. 功能
| 功能 | 說明 |
| :--- | :--- |
| 匯入 SD 數據 | 從 SD 卡或 WiFi 下載的 `.bin` 原封不動複製到 `data/raw/` |
| 轉檔 | `.bin` → 可讀格式（CSV 等）存到 `data/flight|test|sim/`，依任務目的自動分類 |
| OpenRocket 轉換 | OpenRocket CSV → **感測器層級數據**（與航電讀值相同：氣壓、溫度、六軸 IMU 原始整數、離架插銷），供 MER 回放與 FCR HIL 注入（HIL 不注入離架插銷，該欄只供比對） |
| 任務化管理 | 每筆數據綁定任務名稱、時間、地點、目的，存在 `data/missions.json`；改名、刪除、搬移都在介面中完成 |
| 簡易觀測 | 快速畫圖、檢查缺漏與 CRC 錯誤 |

## 2. 數據處理規則
- `data/raw/` 與 `data/openrocket/` 的原始檔**永不修改**。
- 內插、外插、補缺、時間對齊、重新取樣只出現在轉檔後的檔案，並記錄處理方式。
- 陀螺儀零點：優先使用 SD 記錄內的 `GYRO_BIAS` 事件；也可在靜止區段自動重新估計。
- 姿態與位置：回放時由 IMU 積分；無磁力計，yaw 會漂移。

## 3. OpenRocket → 感測器層級
已實作：[ground-station/data-center/openrocket.py](../../ground-station/data-center/openrocket.py)（2026-12-09）。輸出格式見 [data/README.md](../../data/README.md#2-csv-format)。
1. 讀取 OpenRocket CSV 的欄位與飛行事件（`LIFTOFF`、`LAUNCHROD`、`APOGEE`、`RECOVERY_DEVICE_DEPLOYMENT`、`GROUND_HIT`）；模擬中止時最後一筆常是 NaN，沿用前一筆。
2. 依指定取樣率（預設 `IMU_HZ_FLIGHT`）重新取樣（線性內插）。
3. **氣壓、溫度直接用 OpenRocket 的值**（它本身就是依發射場設定的 ISA 大氣），不再用 `QNH` 重算，避免兩套大氣模型不一致。
4. **比力**（加速度計實際讀值）：
   | 階段 | 軸向 | 側向 |
   | :--- | :--- | :--- |
   | 發射架上（`LIFTOFF` 前） | g·sin(仰角) | g·cos(仰角)（導軌支撐） |
   | 導軌上（`LIFTOFF`–`LAUNCHROD`） | (推力 − 阻力) / 質量 | g·cos(仰角) |
   | 飛行（到開傘） | (推力 − 阻力) / 質量 | 0（忽略氣動側向力） |
   | 開傘後 | 垂直加速度 + g（吊掛在傘下，箭體視為垂直） | 0 |
   重力不會被加速度計量到，所以飛行中不用姿態角扣重力；角速度用 OpenRocket 的 roll / pitch / yaw rate，發射架上與開傘後為 0。
5. 依 `IMU_AXIS_UP` / `IMU_AXIS_FWD` 轉回 IMU 原始軸向（roll → 朝上軸、pitch → 正面軸、yaw → 朝上 × 正面），換算成 MPU6050 / BMP280 原始整數（HIL 注入「轉換前」數據，連方向設定一起測到）。
6. 落地後補 `--still` 秒橫躺靜止（預設 10 s，> `LANDED_HOLD_MS`），再補 `--pickup` 秒晃動（預設 2 s，測 `RECOVERED`）；落地點氣壓視為與發射點相同。
7. 雜訊（可關閉、固定亂數種子）：加速度白雜訊 = 雜訊密度 × √(頻寬 × π/2)（約 5 mg）、陀螺儀白雜訊（約 0.06 °/s）＋每軸固定零點偏移 N(0, 1 °/s)、氣壓 `noise_pa`（2.6 Pa）；常數在 `protocol.yaml` 的 `sensors`。
8. 離架插銷在 `LIFTOFF` 時刻變成已拔出（HIL 用數據觸發離架）。
9. 檔頭記錄來源、設定、事件時間、摘要（最大軸向比力、頂點、開傘下降速率）與建議參數（`APOGEE_PREDICT_MS` = 頂點 − 軸向比力首次超過 `LAUNCH_ACC_MG` 的時刻）。
10. 沒有 `GROUND_HIT` 時預設報錯；`--extend-descent <m/s>` 以等速補齊下降段（氣壓依靜力平衡外插），檔頭標記為人工數據。

## 4. 回放零點
- SD 數據：FSM 進入 `BOOST` 前數 ms（離架判定時刻）。
- OpenRocket 數據：離開發射架的時刻。
- 兩者對齊後可在 MER 疊圖比對。
