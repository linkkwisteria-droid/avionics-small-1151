# 08 Terminal Commands

> 狀態：已實作（`param export` / `param import` 除外，2026-12-09）。MCC 終端機的人類指令；MCC 把它翻譯成 [protocol.yaml](../../firmware/avionics/protocol.yaml) 的 `CMD`。終端機與 GUI 按鈕走同一條路徑，權限、確認視窗、參數表完全相同；每個航電指令都有 GUI 入口（下表「GUI」欄）。

## 1. 設計原則
| 原則 | 做法 |
| :--- | :--- |
| 好猜 | 「名詞 動詞」順序（`param set`、`mission new`），全部小寫；GUI 上看到的英文就是指令裡的名稱 |
| 不用背 | 輸入時即時列出候選；參數可用英文名、編號或**中文**搜尋（輸入「取樣」會列出所有取樣率參數） |
| 打錯也行 | 模糊比對：`parm set` → 提示「你是不是要輸入 `param set`？」 |
| 單位友善 | 數值可帶單位：`param set QNH 1013.2hPa`、`param set PYRO_FIRE_MS 1s`；MCC 換算成原始整數 |
| 錯誤會教人 | 失敗時說明原因與下一步，例如「`LOCKED`：ARMED 中無法修改，先按 NO-GO 回到 STANDBY」 |
| 危險有門檻 | 需要權限或確認碼的指令，一律開啟與 GUI 相同的確認視窗，不能在指令列直接帶密碼 |
| 看得出權限 | 候選清單每個指令旁標示權限圖示（觀測員 / 操作員 / 指揮組）；目前狀態不能用的指令顯示為灰色並寫原因 |

## 2. 輸入輔助
- 輸入框上方彈出候選清單（最多 8 筆）：`↑` `↓` 選擇，`Tab` 補完，`Enter` 補完並執行，`Esc` 關閉清單。
- 候選清單沒開時，`↑` `↓` 切換歷史指令。
- 輸入到數值位置時，顯示提示列：`PYRO_FIRE_MS  u16  100–3000 ms  目前 1000  預設 1000`。
- enum 參數直接列出可選值：`IMU_AXIS_UP  [+X] [-X] [+Y] [-Y] [+Z] [-Z]`。
- 範圍外的數值在按下 `Enter` 前就標紅，不會送出。

## 3. 指令一覽
| 指令 | 說明 | 權限 | 對應 CMD | GUI |
| :--- | :--- | :-: | :--- | :--- |
| `help [指令]` | 列出指令或單一指令的說明 | 1 | — | — |
| `status` | 狀態、模式、連線、電池、SD、感測器、任務時間 | 1 | — | 大螢幕；點「任務狀態」看詳細資訊 |
| `param list [群組]` | 列出參數（MCC 已收到的目前值、預設值、是否鎖定）；群組：`safety` `flight` `filter` `log` `link` `cal` `sys` | 1 | — | 點各區塊的參數按鍵 |
| `param refresh` | 向航電重新讀取全部參數（畫面與航電不同步時用；連線時航電本來就會主動送） | 1 | `GET_ALL` | 通訊設定 → 重新讀取參數 |
| `param get <參數>` | 顯示單一參數 | 1 | — | 點各區塊的參數按鍵 |
| `param set <參數> <值>` | 修改參數（開啟確認視窗：操作員 / 密碼） | 依參數 | `SET_PARAM` | 參數視窗 |
| `param default` | 全部恢復預設值 | 3 | `PARAM_DEFAULT` | 任務設定 → 恢復預設參數 |
| `param last` | 載入上次的參數（NVS） | 2 | `PARAM_LAST` | 任務設定 → 載入上次參數 |
| `param export <檔名>` / `param import <檔名>` | 匯出 / 匯入 MCC 參數檔 | 1 / 2 | — / `SET_PARAM` × N | （之後） |
| `param diff` | 列出與預設值不同的參數；未校準的項目以顏色標示 | 1 | — | 「未校準」燈（只列校準參數） |
| `mission new` | 開啟建立任務精靈 | 1 | `MISSION_NEW` → `MISSION_INFO` × N | 任務設定 → 建立任務 |
| `mission info` | 任務名稱、目的、地點、名單、開始時間、任務時長 | 1 | — | 任務設定；點「任務狀態」 |
| `mission end` | 結束任務（確認視窗） | 3 | `MISSION_END` | 任務設定 → 結束任務 |
| `time sync` | 送出電腦時間（連線時也會自動送） | 1 | `TIME_SYNC` | 任務設定 → 同步電腦時間 |
| `arm` / `disarm` | 進入 / 解除待射 | 3 | `ARM` / `DISARM` | 桌面 ARM 按鈕（ARMED 時為 DISARM） |
| `nogo` | 中止（立即生效，同快捷鍵 `Space`） | 1 | `NOGO` | 桌面 NO-GO 按鈕、`Space` |
| `recovery on` / `recovery off` | 回收致能（= `param set RECOVERY_ENABLE`） | 3 | `SET_PARAM` | 安全設定 → `RECOVERY_ENABLE` |
| `fire test` | 測試點火（只在 `STANDBY`，離架插銷必須已拔出） | 3 | `TEST_FIRE` | 安全設定 → 測試點火 |
| `log on` / `log off` | 開始 / 停止記錄（= `param set LOG_ENABLE`） | 2 | `SET_PARAM` | 桌面「記錄」按鈕；數據設定 → `LOG_ENABLE` |
| `file list` / `file get <檔名>` / `file stop` | SD 檔案清單 / 下載 / 停止下載（WiFi 時 MCC 改用 HTTP） | 2 / 2 / 1 | `FILE_LIST` / `FILE_GET` / `FILE_STOP` | 數據設定 → SD 卡檔案 |
| `cal gyro` | 陀螺儀零點校正（須靜止） | 2 | `CAL_GYRO` | 校準系統 → 陀螺儀零點 |
| `cal acc` | 開啟加速度計六面校準精靈 | 2 | `CAL_ACC_SAMPLE` × 6 | 校準系統 → 加速度計六面 |
| `cal vbat` | 開啟 ADC 兩點校準精靈（輸入三用電表讀值） | 2 | `CAL_VBAT_SAMPLE` | 校準系統 → 電池電壓 |
| `sleep` / `sleep timed <秒>` | 一般休眠 / 定時休眠 | 2 / 3 | `SLEEP` / `SLEEP_TIMED` | 校準系統 → 休眠 / 定時休眠 |
| `hil load [檔名]` / `hil start` / `hil stop` / `hil status` | 載入 `data/sim/` 的模擬數據（不加檔名 = 列出檔案）/ 開始（同 GO）/ 停止 / 播放狀態 | 2 / 3 / 1 / 1 | — / `HIL_START` / `HIL_STOP` / — | 模擬設定 |
| `reboot` | 重新開機 | 3 | `REBOOT` | 校準系統 → 重新開機 |
| `link serial <port>` / `link wifi [位址]` / `link off` | 連線 serial（例如 `COM5`）/ ESP32 熱點（預設 `192.168.4.1`）/ 中斷 | 1 | — | 通訊設定 |
| `clear` | 清除畫面 | 1 | — | — |
| `show <severity>` | 只顯示某嚴重度以上的訊息：`info` `advisory` `caution` `warning` | 1 | — | — |
| `raw on` / `raw off` | 在終端機內同時顯示原始 hex | 1 | — | — |

`<參數>` 可以是英文名（`PYRO_FIRE_MS`）、編號（`2`）或中文（`點火持續時間`）。

**MCC 最小版尚未實作**：`param export` / `param import`（見 [05 §0](05-mission-control-center.md#0-最小版目前實作)）。
數值單位目前支援與參數相同的單位，以及 `s`→`ms`、`V`→`mV`、`m`→`cm`、`m/s`→`cm/s`、`kΩ`→`Ω`。

## 4. 輸出格式
```text
T+00:12:34.567  14:03:21  [CAUTION]  SD  LOG_OVERFLOW  記錄緩衝溢出（遺失 12 筆）
└ 任務時間         電腦時間   嚴重度     領域  名稱          中文說明
```
- 顏色依嚴重度：`INFO` 灰、`ADVISORY` 藍、`CAUTION` 黃、`WARNING` 紅；自己輸入的指令為白色。紅、黃、綠與 GUI 其他地方同色，只是在終端機裡發光（05 §3）。
- 版面三欄：錯誤列表 | 終端機 | 通知列表（05 §6）；黑底綠字為基本色調。
- 指令結果顯示 `ACK`：`OK`、或失敗原因（`ack_result` 的中文）。

## 5. 範例
```text
> param set 取樣
  IMU_HZ_GROUND    61  IMU 取樣率（地面）  10 Hz
  BARO_HZ_GROUND   62  氣壓取樣率（地面）  10 Hz
  IMU_HZ_FLIGHT    65  IMU 取樣率（飛行）  200 Hz
  ...
> param set IMU_HZ_FLIGHT 400
  ┌ 提示：u16  50–1000 Hz  目前 200
  └ [確認] 操作員：王小明 ▼  [取消]
T+00:03:10.002  14:05:44  [INFO]  OK  IMU_HZ_FLIGHT 200 → 400 Hz（王小明）
```
