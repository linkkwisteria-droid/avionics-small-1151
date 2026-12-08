# 04 Protocol & Data Format

> 狀態：草案。正式版本由 `protocol.yaml` 產生，並有版本號；**韌體與地面站修改格式時必須同時更新版本號**。

## 1. 原則
- **全部 binary**，SD 卡、serial、WiFi 使用**同一種 record 格式**，地面站只需一套解析器。
- 感測器存**原始整數**（MPU6050 的 int16、BMP280 原生整數輸出），不存 float。
- 名稱一律用編號傳輸，不傳字串（任務名稱等使用者文字除外）。
- 不使用通用壓縮演算法；以「原始整數＋依狀態降頻＋只在改變時傳送」縮小資料量。
- **原始檔永不修改**：缺漏、時間差、內插、外插一律在 Data Center 處理並另存新檔。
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
- 每筆 payload 開頭都是 `t`：任務時間 u32（ms，最長約 49 天）。

## 3. Record 類型（初稿）
> 正式欄位以 [firmware/avionics/protocol.yaml](../../firmware/avionics/protocol.yaml) 為準；下表為摘要。參數編號為 u8。另有 `PARAM_DUMP`（0x03，參數快照）與 `TLM`（0x14，WiFi 合併遙測）。

| Type | Name | Payload（不含 `t`） | 頻率 |
| :-: | :--- | :--- | :--- |
| `0x01` | `HEADER` | 格式版本 u16、任務 ID、建立時間（Unix ms u64）、目的 u8、任務名稱 / 地點（UTF-8，長度前綴）、指揮組與操作員名單（UTF-8）、參數快照 | 建立任務、開檔時 |
| `0x02` | `PARAM` | 參數 id u8、舊值 i32、新值 i32、操作員 id u8 | 每次修改 |
| `0x10` | `SENSOR` | ax ay az gx gy gz：i16 × 6（MPU6050 原始值）；氣壓 u32（Pa × 256，Bosch Q24.8）；溫度 i16（0.01 °C） | 記錄率 = min(IMU 取樣率, 氣壓取樣率) |
| `0x12` | `POWER` | 電池電壓 u16（mV） | 低頻 |
| `0x13` | `STATUS` | 狀態 u8、旗標 u8（離架插銷、LED1、LED2、RECOVERY 腳、RECOVERY_ENABLE、記錄中…） | 狀態改變時＋定期心跳 |
| `0x20` | `EVENT` | 事件代號 u8、值 i32 | 事件發生時 |
| `0x21` | `TIME_SYNC` | 電腦時間（Unix ms u64） | 每次 MCC 連線、建立 / 結束任務 |

通訊專用（不寫入 SD）：
| Type | Name | 方向 | 說明 |
| :-: | :--- | :--- | :--- |
| `0x80` | `CMD` | MCC → 航電 | 指令 id u8、權限憑證、參數 |
| `0x81` | `HEARTBEAT` | MCC → 航電 | MCC 連線判定 |
| `0x82` | `ACK` / `NAK` | 航電 → MCC | 指令結果與錯誤碼 |
| `0x83` | `HIL_IMU` | MCC → 航電 | HIL 注入的 IMU 原始值，依 IMU 取樣率 |
| `0x84` | `HIL_BARO` | MCC → 航電 | HIL 注入的氣壓、溫度、離架插銷，依氣壓取樣率 |
| `0x85` | `FILE_CHUNK` | 航電 → MCC | WiFi 下載 SD 檔案 |

- `SENSOR` 每筆 = 1+1+1+(4+12+4+2)+2 = 27 B；50 Hz 約 1.35 kB/s，一小時約 4.9 MB。
- 高於記錄率的樣本只在機上給狀態判斷使用，不寫入 SD。
- LED 狀態在 `STATUS` 旗標裡，只在改變時送，幾乎不占頻寬，因此 MCC 的大指示燈可以與實體 LED 同步。

## 4. SD 卡檔案
```text
/missions/
  20261208153000.bin           # 一個任務一個檔案，檔名 = 任務建立時的電腦時間（純數字）
  20261209091500.bin
/params.bin                    # 目前參數
```
- **NVS 只存目前的任務檔名**；開機時直接開啟同一個檔案繼續寫（append），其餘資訊都從 SD 讀回。
- 任務結束後清除 NVS 中的檔名；開機沒有檔名就套用目前參數並在 `IDLE` 等待。
- 任務名稱等中文以 UTF-8 存在 `HEADER` 內，檔名維持純數字，避免 FAT 檔名編碼問題。
- 寫入：湊滿 512 B（一個磁區）再寫；flush 間隔依狀態（見 [02-fsm.md](02-fsm.md#5-各狀態資源配置預設值-tbd)）。

## 5. 時間戳
- `t` = 任務時間（ms），**以 ESP32 為準**，從進入主迴圈後開始計算。
- 開機時讀取任務檔案尾端最後一筆有效 record 的 `t`，從它繼續累加；並寫入 `EVENT: BOOT`。
- 即使不取樣，`STATUS` 心跳仍會定期寫入（10–30 s），作為時間戳檢查點；不另外存檔，也不寫 NVS（避免磨耗）。
- 關機期間不計時；真實時間靠 `TIME_SYNC` 對應。連不上電腦時只記錄 `BOOT`，時間照常接續。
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
| 12 | `MISSION_START` / 13 `MISSION_END` | — |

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
  - WiFi 上第一個宣告自己是 MCC 並通過驗證的連線取得 MCC 身分；之後再宣告的裝置一律當作 viewer。
  - MCC 程式偵測到 serial 時，WiFi 保持連線但忽略所有收到的封包、也不從 WiFi 送指令；serial 斷開後恢復使用 WiFi。
- **MCC 意外關閉**：任務狀態全部在 ESP32 與 SD 卡上。MCC 重新啟動並連線後，航電先送 `HEADER`、完整參數與 `STATUS`，MCC 據此恢復畫面；斷線期間的數據仍在 SD 卡，可事後經 WiFi 下載。
- **WiFi**：WebSocket binary frame，一個 frame 可包含多筆 record。
- 傳輸量不足時的優先順序：`ACK` / `PARAM` > `STATUS` / `EVENT` > 感測器數據（降頻）。
- 重新連線時：航電先送 `HEADER` 與完整參數，再開始送數據。
- **權限驗證在航電端**：危險指令必須帶指揮組憑證與確認碼；操作員指令帶操作員 id。
- **確認碼**：航電以 `esp_random()` 產生 6 位數，30 s 有效、只能用一次，用來防止誤觸（真正的身分驗證是指揮組密碼）。

## 9. 遙測內容
### 9.1 Serial
- 送出所有寫入 SD 的 record（內容與 SD 相同），外加 `ACK`。
- 不降頻：serial 頻寬足夠（921600 baud ≈ 90 kB/s，飛行最高約 6 kB/s）。

### 9.2 WiFi
WiFi 只送合併封包 `TLM`（31 B），加上 `STATUS` / `EVENT` / `PARAM` / `ACK`。`TLM` 只保留最新值，來不及送就丟掉舊的。

| 狀態 | `TLM` | `STATUS` | `EVENT` / `PARAM` | 說明 |
| :--- | :--- | :--- | :--- | :--- |
| `IDLE` | 不送（沒有取樣） | 1 Hz | 立即 | 只等建立任務 |
| `STANDBY` | `TLM_HZ_GROUND`（預設 10 Hz）；未記錄時不送 | 改變時＋1 Hz | 立即 | 設定、校準、測試點火 |
| `ARMED` | `TLM_HZ_ARMED`（預設 5 Hz） | 改變時＋1 Hz | 立即 | |
| `BOOST`→`DESCENT` | `TLM_HZ_FLIGHT`（預設 2 Hz） | 改變時 | 立即 | 收得到就收，斷線不重送 |
| `LANDED` / `RECOVERED` | 1 Hz | 1 Hz | 立即 | 方便找箭；電量也在 `TLM` 內 |
| `COMPLETE` | 不送 | 1 Hz | 立即 | |

- 送出優先順序：`ACK` > `EVENT` / `STATUS` / `PARAM` > `TLM`。
- 沒有任何 WiFi 連線時不送封包。
- **觀眾**收到 `TLM`、`STATUS`、`EVENT`（含 NO-GO 狀態：`STATUS.flags.NOGO_LATCHED`）；不收 `ACK` 與 `PARAM`。
- **重新連線**：`HEADER` → `PARAM_DUMP` → `STATUS` → 之後才開始送 `TLM`。

### 9.3 頻寬估算（4 個連線）
| 狀態 | 每秒 bytes / 連線 | 4 個連線合計 |
| :--- | :--- | :--- |
| `STANDBY` 10 Hz | 約 350 B | 約 1.4 kB/s |
| 飛行 2 Hz | 約 80 B | 約 0.3 kB/s |

遠低於 WiFi 能力；耗電主要來自「AP 開著」，而不是傳輸量。
