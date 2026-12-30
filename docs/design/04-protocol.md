# 04 Protocol & Data Format

> 狀態：已實作（協定 v8）。正式版本由 `protocol.yaml` 產生，並有版本號（目前 v8）；**韌體與地面站修改格式時必須同時更新版本號**。完整欄位表見產生出來的 [firmware/protocol.md](../../firmware/protocol.md)。
> 教學：[3-2 協定與參數](../../tutorial/3-2-協定與參數.md)、[3-7 WiFi 與通訊](../../tutorial/3-7-WiFi-與通訊.md)

## 1. 原則
- **全部 binary**，SD 卡、serial、WiFi 使用**同一種 record 格式**，地面站只需一套解析器。
- 感測器存**原始整數**（MPU6050 的 int16、BMP280 原生整數輸出），不存 float。
- 名稱一律用編號傳輸，不傳字串（任務名稱等使用者文字除外）。
- 不使用通用壓縮演算法；以「原始整數＋依狀態降頻＋只在改變時傳送」縮小資料量。
- **原始檔永不修改**：缺漏、時間差、內插、外插一律在地面站轉檔（`export.py`）時處理並另存新檔（CSV＋JSON）。
- 多位元組數值一律 little-endian（ESP32 與 x86 原生順序）。

## 2. Record 格式
```text
┌──────┬──────┬──────┬───────────────┬──────────┐
│ SYNC │ TYPE │ LEN  │ PAYLOAD       │ CRC16    │
│ 0xA5 │ u8   │ u8   │ LEN bytes     │ u16      │
└──────┴──────┴──────┴───────────────┴──────────┘
CRC16 = CRC-16/CCITT-FALSE，計算範圍 TYPE..PAYLOAD
```
- 斷電造成的半筆資料可由 CRC 偵測，解析器往後找下一個 `SYNC` 繼續。
- 每筆 payload 開頭都是 `t`：任務時間 u32（ms，最長約 49 天）。地面送上來的 record（`CMD`、`HEARTBEAT`、`HIL_*`）也有 `t`，填地面時間，航電忽略。
- `LEN` 為 u8，payload（含 `t`）最長 255 bytes；`CMD` 的 args 最長 240 bytes。

## 3. Record 類型（初稿）
> 正式欄位以 [firmware/protocol.yaml](../../firmware/protocol.yaml) 為準；下表為摘要。參數編號為 u8。另有 `PARAM_DUMP`（0x03，參數快照，每筆最多 50 個）與 `TLM`（0x14，WiFi 合併遙測）。

| Type | Name | Payload（不含 `t`） | 頻率 |
| :-: | :--- | :--- | :--- |
| `0x01` | `HEADER` | 格式版本 u16、建立時間（Unix ms u64）、時區 i16（分鐘）、目的 u8、感測器設定（`acc_fs_g`、`gyro_fs_dps`、`imu_dlpf_cfg`、BMP280 `ctrl_meas` / `config` 暫存器值） | 建立任務時，檔案第一筆 |
| `0x04` | `HEADER_TEXT` | 種類 u8（任務名稱 / 地點 / 負責人）、文字 str8（UTF-8） | 每項一筆，由 `MISSION_INFO` 指令產生 |
| `0x02` | `PARAM` | 參數 id u8、舊值 i32、新值 i32 | 每次修改 |
| `0x10` | `SENSOR` | ax ay az gx gy gz：i16 × 6（MPU6050 原始值）；氣壓 u32（Pa × 256，Bosch Q24.8）；溫度 i16（0.01 °C） | 記錄率 = min(IMU 取樣率, 氣壓取樣率) |
| `0x12` | `POWER` | 電池電壓 u16（mV） | 低頻 |
| `0x13` | `STATUS` | 狀態 u8、mode u8、旗標 u16（離架插銷、LED1、LED2、RECOVERY 腳、RECOVERY_ENABLE、記錄中、NO-GO、SD / IMU / 氣壓正常、未校準、已決定點火；bit10、bit13 保留不用） | 狀態或旗標改變時＋1 Hz 心跳 |
| `0x20` | `EVENT` | 事件代號 u8、值 i32 | 事件發生時 |
| `0x21` | `TIME_SYNC` | 電腦時間（Unix ms u64） | 建立任務時，以及每次開機後第一次收到帶電腦時間的 `HELLO`（§5） |

通訊專用（不寫入 SD）：
| Type | Name | 方向 | 說明 |
| :-: | :--- | :--- | :--- |
| `0x80` | `CMD` | MCC → 航電 | 指令 id u8、密碼雜湊、參數（v5 刪除確認碼欄位） |
| `0x81` | `HEARTBEAT` | MCC → 航電 | 每 `network.heartbeat_ms` 一次；serial 收到即關閉 WiFi（`link_mode`） |
| `0x82` | `ACK` / `NAK` | 航電 → MCC | 指令結果與錯誤碼 |
| `0x83` | `HIL_IMU` | MCC → 航電 | HIL 注入的 IMU 原始值，依 IMU 取樣率 |
| `0x84` | `HIL_BARO` | MCC → 航電 | HIL 注入的氣壓、溫度，依氣壓取樣率（v3 起不注入離架插銷） |
| `0x85` | `FILE_CHUNK` | 航電 → MCC | `FILE_GET` 的檔案分段（最多 240 B，長度 0 = 結束）；WiFi 也可直接用 HTTP 下載 |

- `SENSOR` 每筆 = 1+1+1+(4+12+4+2)+2 = 27 B；200 Hz 約 5.4 kB/s。v7 起只在飛行段寫 SD（02 §5），一次飛行約 30 s 的 `SENSOR` 約 160 kB。
- 高於記錄率的樣本只在機上給狀態判斷使用，不寫入 SD。

### 3.1 感測器設定
定義在 `protocol.yaml` 的 `sensors`，韌體以此設定暫存器、地面站以此換算；實際值另寫入 `HEADER`。

| 感測器 | 設定 | 理由（datasheet） |
| :--- | :--- | :--- |
| MPU6050 加速度 | ±16 g（2048 LSB/g） | `LAUNCH_ACC_MG` 上限 16000 mg；小型馬達起飛加速度可達 10 g 以上 |
| MPU6050 陀螺儀 | ±2000 °/s（16.4 LSB/(°/s)） | 滾轉與翻滾不飽和；初始零點 ±20 °/s ≈ ±328 LSB，`GYRO_BIAS_*` 範圍 ±511 足夠 |
| MPU6050 DLPF | `DLPF_CFG = 2`：加速度 94 Hz、陀螺儀 98 Hz、延遲約 3 ms，內部 1 kHz | 飛行取樣率 200 Hz 時接近 Nyquist，抗混疊；延遲對發射判定可忽略 |
| BMP280 | normal mode、壓力 ×2、溫度 ×1、IIR 關閉、待機 0.5 ms | Table 7「Drop detection」建議；ODR 約 125 Hz（最差 108 Hz）＞氣壓取樣率上限 100 Hz；RMS 雜訊 2.6 Pa（約 22 cm）。IIR 關閉讓原始數據不經晶片濾波，濾波交給機上的突波剔除（[02 §4.2](02-fsm.md#42-氣壓突波剔除)）與 `BARO_FILTER_ALPHA` |
| BMP280 輸出 | Bosch 官方 int64 補償公式 → Q24.8 Pa；溫度 0.01 °C | 原始整數，不用 float |
- LED 狀態在 `STATUS` 旗標裡，只在改變時送，幾乎不占頻寬，因此 MCC 的大指示燈可以與實體 LED 同步。

## 4. SD 卡檔案
```text
/missions/
  20261208153000.bin           # 一個任務一個檔案，檔名 = 任務建立時的電腦時間（純數字）
  20261209091500.bin
/params.bin                    # 目前參數
```
- **NVS 只存目前的任務檔名**；開機時直接開啟同一個檔案繼續寫（append），其餘資訊都從 SD 讀回。
- 結束任務後 NVS 記下 `complete`，重開機仍停在 `COMPLETE`；地面站確認收到（`MISSION_DONE`）後才刪除 SD 上的檔案並清除 NVS 中的檔名，開機沒有檔名就在 `IDLE` 等待。
- `/missions/history.jsonl`：裝置歷史紀錄，每個完成的任務一行 JSON（名稱、目的、建立時間、大小、CRC32、各狀態時間、最高高度、點火、重開機與錯誤次數、存 NVS 的參數）。任務檔刪除後仍可查這台航電飛過什麼。
- 任務名稱等中文以 UTF-8 存在 `HEADER` 內，檔名維持純數字，避免 FAT 檔名編碼問題。
- 寫入：湊滿 512 B（一個磁區）再寫；flush 間隔依狀態（見 [02-fsm.md](02-fsm.md#5-各狀態資源配置)）。

## 5. 時間戳
- `t` = 任務時間（ms），**以 ESP32 為準**，從進入主迴圈後開始計算。
- 開機時讀取任務檔案尾端最後一筆有效 record 的 `t`，從它繼續累加；並寫入 `EVENT: BOOT`。
- 即使不取樣，`STATUS` 心跳仍會定期寫入（10–30 s），作為時間戳檢查點；不另外存檔，也不寫 NVS（避免磨耗）。
- 關機期間不計時；真實時間靠 `TIME_SYNC` 對應：建立任務時一筆；之後每次開機，第一次收到帶電腦時間（`unix_ms` ≠ 0）的 `HELLO` 再寫一筆。連不上電腦時只記錄 `BOOT`，時間照常接續。
- 回放時每段開機（以 `BOOT` 分段）各自用該段的 `TIME_SYNC` 換算電腦時間；兩段都有時可算出中間關機多久。沒有 `TIME_SYNC` 的一段顯示「?」。
- 回放的零點：FSM 進入 `BOOST` 前數 ms（離架判定時刻）。

## 6. 事件代號（初稿）
| Code | Name | 值 |
| :-: | :--- | :--- |
| 1 | `BOOT` | 重開機原因（ESP32 reset reason） |
| 2 | `STATE_CHANGE` | 新狀態 code |
| 3 | `LINK_CHANGE` | 連線方式（0 無 / 1 serial / 2 WiFi） |
| 4 | `ERROR` | 錯誤碼（§7） |
| 5 | `RECOVERY_FIRE` | 點火持續時間 ms |
| 6 | `RECOVERY_WOULD_FIRE` | 未滿足的保險（bit mask） |
| 7 | `TEST_FIRE` | 點火持續時間 ms |
| 8 | `NOGO` | 來源（0 NO-GO 按鈕 / 1 DISARM 指令） |
| 9 | `GROUND_ZERO` | 地面氣壓基準 |
| 10 | `GYRO_BIAS` | 軸與零點值（打包） |
| 11 | `LOG_DROPPED` | 遺失筆數 |
| 12 | `MISSION_START` / 13 `MISSION_END` | — / 結束檢查 bit mask |
| 14、15、17 | `BACKUP_TIMER`、`HIL_START`（HIL 任務開始）、`MCC_CLAIM` | 見 protocol.yaml（16 `HIL_STOP` v7 刪除） |
| 18 | `FLIGHT_RESUMED` | 非預期重開機後恢復的狀態（02 §9） |
| 19 | `APOGEE_ALT` | 最高高度 cm（相對地面） |
| 20 | `PASSWORD_CHANGED` | 任務密碼已修改（`MISSION_PASSWORD`） |
| 21 | `MISSION_DONE` | 地面站確認收到任務檔（值 0 = 比對相符並刪除；v8 刪除 `keep`） |
| 22 | `WIFI` | WiFi 開（1）/ 關（0）（`link_mode`） |

## 7. 錯誤碼（u16）
```text
 15      12 11  10 9                0
┌──────────┬──────┬─────────────────┐
│ 領域 4bit │嚴重度 │ 代碼 10 bit       │
└──────────┴──────┴─────────────────┘
```
| 領域 | 名稱 | | 嚴重度 | 名稱 | MCC 表現 |
| :-: | :--- | :-: | :-: | :--- | :--- |
| 0 | `SYS` 系統 | | 0 | `INFO` | 終端機灰字 |
| 1 | `PWR` 電源 | | 1 | `ADVISORY` | 藍色環境光 |
| 2 | `SENSOR` 感測器 | | 2 | `CAUTION` | 琥珀色環境光＋提示音 |
| 3 | `SD` 儲存 | | 3 | `WARNING` | 紅色環境光＋警報聲，須手動確認 |
| 4 | `LINK` 通訊 | | | | |
| 5 | `PYRO` 點火 | | | | |
| 6 | `FSM` 狀態機 | | | | |
| 7 | `CONFIG` 參數 | | | | |

## 8. 傳輸
- **Serial**：921600 baud，直接傳送 record 串流；ESP32 永遠輸出，不判斷是否有人連線。
- **只有一個 MCC**：
  - Serial 只能接一台電腦，該連線視為 MCC。
  - WiFi 上第一個送 `HELLO` 的連線取得 MCC 身分；之後的連線一律拒絕（`MCC_CLAIM_REJECTED`，收不到數據、送指令回 `DENIED`）。v8 起沒有觀眾。
  - 地面站同時只用一條連線；serial 連線時航電關閉 WiFi（`link_mode`），心跳中斷後再開。
- **MCC 意外關閉**：任務狀態全部在 ESP32 與 SD 卡上。MCC 重新啟動並連線後，航電先送 `HEADER`、完整參數與 `STATUS`，MCC 據此恢復畫面；斷線期間的數據仍在 SD 卡，結束任務後一起下載。
- **找航電**（地面站自動）：未連線時每 3 s：先試 WiFi 固定 IP，`HELLO` 回覆正確才使用；再對每個 serial port 送一次 `HELLO`（`unix_ms = 0`，不送心跳）。`HELLO` 回覆帶任務名稱、任務建立時間、裝置名稱，多台回應時讓使用者選。
- **WiFi**：WebSocket（port 81）binary frame，一個 frame 可包含多筆 record；HTTP（port 80）只提供檔案清單 `/files`、下載 `/files/<檔名>`（只在地面狀態）；v8 刪除觀眾網頁與強制入口網頁。
- WiFi 連線先送 `HELLO`；第一個送 `HELLO` 的連線成為 MCC，之後才能送其他指令（最多同時 2 條連線：MCC＋重連時尚未逾時的舊連線）。MCC 斷線或 `network.link_timeout_ms` 沒有心跳就釋放 MCC 身分。
- MCC 每 `network.heartbeat_ms`（1 s）送 `HEARTBEAT`；航電 `network.link_timeout_ms`（3 s）沒收到 serial 心跳視為 serial 斷線（`LINK_CHANGE`），重新開啟 WiFi。
- 傳輸量不足時的優先順序：`ACK` / `PARAM` > `STATUS` / `EVENT` > 感測器數據（降頻）。
- 重新連線時：航電先送 `HEADER` 與完整參數，再開始送數據。
- **沒有權限分級**（v4 刪除觀測員 / 操作員 / 指揮組）；密碼驗證在航電端：危險指令與危險參數（`protocol.yaml` 的 `password`）必須帶任務密碼，其餘指令不檢查。
  - 有任務時：`CMD.password` 須等於任務密碼雜湊，否則回 `DENIED`；沒有任務時不檢查（MCC 仍跳確認視窗）。
  - 密碼雜湊 = 密碼 UTF-8 字串的 CRC32（與 zlib / Python `zlib.crc32` 相同），由 MCC 計算；密碼必填（雜湊為 0 時 `MISSION_NEW` 回 `OUT_OF_RANGE`）。
  - 建立任務：`MISSION_NEW`（時間、時區、目的、參數來源；新密碼放在 `CMD.password`）→ 逐項 `MISSION_INFO`（任務名稱、地點、負責人）。
  - 忘記密碼：`MISSION_PASSWORD`（任務狀態 `STANDBY`～`RECOVERED`）把 `CMD.password` 直接設為新密碼，**不檢查舊密碼**；寫回 NVS 並記錄事件 `PASSWORD_CHANGED`。密碼因此只防誤觸，不防人（07 #19）。
- **確認碼**：v5 取消（刪除 `CMD.confirm`、`REQUEST_CONFIRM`、`BAD_CONFIRM`）；防誤觸改由 MCC 的確認視窗負責。

## 9. 遙測內容
### 9.1 Serial
- 送出所有寫入 SD 的 record（內容與 SD 相同），外加 `ACK`。
- 飛行段以外 `SENSOR` 不寫 SD，但地面站以 serial 連線時仍以記錄率送 serial（`IDLE` 降到 `TLM_HZ_IDLE`），MCC 看得到即時數值。
- serial 不等待：TX 緩衝區滿時丟棄並記錄 `SERIAL_TX_DROP`，不影響飛行迴圈。
- 不降頻：serial 頻寬足夠（921600 baud ≈ 90 kB/s，飛行最高約 6 kB/s）。

### 9.2 WiFi
WiFi 只送合併封包 `TLM`（32 B），加上 `STATUS` / `EVENT` / `PARAM` / `ACK`。`TLM` 只保留最新值，來不及送就丟掉舊的。`TLM` **每個狀態都送**，只有頻率依狀態改變；條件是 WiFi 開著（`link_mode`）且至少一個 WebSocket 連線。

| 狀態 | `TLM` | `STATUS` | `EVENT` / `PARAM` | 說明 |
| :--- | :--- | :--- | :--- | :--- |
| `IDLE` | `TLM_HZ_IDLE`（預設 5 Hz） | 1 Hz | 立即 | 等建立任務；降低傳輸量 |
| `STANDBY` | `TLM_HZ_GROUND`（預設 10 Hz） | 改變時＋1 Hz | 立即 | 設定、校準、測試點火 |
| `ARMED` | `TLM_HZ_ARMED`（預設 10 Hz） | 改變時＋1 Hz | 立即 | |
| `BOOST`→`DESCENT` | `TLM_HZ_FLIGHT`（預設 2 Hz） | 改變時 | 立即 | 收得到就收，斷線不重送；發射功率降到 `WIFI_TX_FLIGHT` |
| `LANDED` / `RECOVERED` | `TLM_HZ_GROUND` | 1 Hz | 立即 | 方便找箭；電量也在 `TLM` 內 |
| `COMPLETE` | 1 Hz（已停止取樣，數值為最後一筆） | 1 Hz | 立即 | 等地面站下載與 `MISSION_DONE` |

- 送出優先順序：`ACK` > `EVENT` / `STATUS` / `PARAM` > `TLM`。
- 沒有任何 WiFi 連線時不送封包。
- 地面狀態至少 5 Hz（低於 5 Hz 畫面會卡），v8 起地面預設 10 Hz、`IDLE` 5 Hz。
- `NOGO_LATCHED`：`ARMED` 時收到 `NOGO` 設定（`DISARM` 不設定），保持到下一次進入 `ARMED` 才清除；重開機也清除（02 §3）。
- **重新連線**：`HEADER` → `PARAM_DUMP` → `STATUS` → 之後才開始送 `TLM`。

### 9.3 頻寬估算（只有 MCC 一條連線）
| 狀態 | 每秒 bytes |
| :--- | :--- |
| `STANDBY` 10 Hz | 約 360 B |
| 飛行 2 Hz | 約 80 B |

遠低於 WiFi 能力；耗電主要來自「AP 開著」，而不是傳輸量。因此 v7 起 serial 有地面站心跳時（以及 HIL 任務）直接關閉 AP；沒有開關參數。
