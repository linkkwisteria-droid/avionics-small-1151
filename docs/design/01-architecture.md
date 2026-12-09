# 01 Architecture

> 狀態：草案。名詞見 [README](README.md#2-glossary)。

## 1. 軟體分工

| 軟體 | 位置 | 技術 | 職責 |
| :--- | :--- | :--- | :--- |
| 正式韌體 | `firmware/avionics/` | Arduino (ESP32 core 3.x+) + FreeRTOS，只用 core 內建函式庫 | 感測、狀態機、點火、SD 記錄、serial / WiFi 通訊、提供觀眾網頁 |
| 觀眾網頁 | `firmware/viewer/` | HTML + JS（打包進韌體） | 純數字儀表、狀態、NO-GO 狀態 |
| 協定定義 | `firmware/avionics/protocol.yaml` | YAML + Python 產生器 | 參數、數據、事件、錯誤碼的唯一來源 |
| Mission Control Center | `ground-station/mission-control-center/` | Python 後端 + HTML 前端 | FCR 即時監控與控制、HIL、MER 回放 |
| Data Center | `ground-station/data-center/` | Python 後端 + HTML 前端 | 轉檔、`data/` 任務化管理、簡易觀測 |
| 開發工具 | `tools/` | — | 給使用者開發用的工具（perfboard 等） |

`tools/` 與 `ground-station/` **不合併**：前者是開發者的工具，後者服務火箭與數據（MCC、Data Center）。`tools/fake-avionics/` 是 MCC 開發用的假航電，SIL 完成後刪除。

## 2. 資料夾規劃
```text
firmware
├─avionics                      # 正式韌體（Arduino sketch）
│  ├─avionics.ino               # 主程式，從此開啟（setup 與三個 task）
│  ├─config.h                   # 腳位、baud、WiFi 等「改了必須重新編譯」的設定
│  ├─protocol.yaml              # 協定定義（唯一來源）
│  ├─protocol_gen.py            # 產生器：產出 C header、Markdown、JS、Python（Arduino 不會編譯 .py）
│  ├─protocol_gen.h / protocol.md  # 由 protocol.yaml 產生，勿手動修改
│  ├─viewer_html.h              # 由 firmware/viewer 打包產生，勿手動修改
│  └─*.h                        # header-only，依功能拆分：core、params、sensors、fsm、pyro、logger、mission、link、wifi_link、indicator
├─viewer                        # 觀眾網頁 index.html、pack.py、protocol.js（產生）
├─<tutorial-*>                  # 教學用韌體（之後由人撰寫）
└─README.md
ground-station
├─mission-control-center        # MCC：FCR + MER（目前為最小版）
│  ├─mcc.py / codec.py / ws.py  # 後端：連線、解碼、單位換算、指令（Python + pyserial）
│  ├─protocol.py                # 由 protocol.yaml 產生，勿手動修改
│  └─web                        # 前端（HTML / JS，不用編譯）
├─data-center                   # 資料中心
└─README.md
data
├─raw                           # SD 卡原始 .bin，永不修改
├─openrocket                    # OpenRocket 原始匯出
├─flight / test / sim           # 轉檔後的數據，依任務目的分類
└─missions.json                 # 任務索引，由 Data Center 維護
```

## 3. 運作模式

運作模式（資料從哪來、怎麼連線）與狀態機（飛行階段，見 [02-fsm.md](02-fsm.md)）是兩個獨立維度。

| 模式 | 連線 | 感測器來源 | 點火 | 對應狀態 |
| :--- | :--- | :--- | :--- | :--- |
| 偵錯（有線） | serial | 真實 | `STANDBY` 可測試點火；其餘依 FSM + 雙保險 | 任何狀態 |
| 工作（無線） | WiFi | 真實 | 同上 | 任何狀態 |
| HIL 硬體模擬 | serial（或 WiFi MCC） | 注入 | 不鎖定：照 FSM＋雙保險（實體插銷＋`RECOVERY_ENABLE`），離架只看注入的加速度（見 02 §4） | 完整跑 `ARMED`→`LANDED` |
| SIL 軟體模擬 | 無硬體 | 電腦模擬 | — | TBD（韌體定案後再做） |

- 有線 / 無線只是連線方式，不影響狀態機；ESP32 不偵測 serial，永遠輸出 serial、依狀態輸出 WiFi，隨時接受兩邊的指令。
- 只有一個 MCC：MCC 偵測到 serial 時忽略 WiFi 的所有封包、也不從 WiFi 送指令；serial 斷開後恢復 WiFi（詳見 [04-protocol.md](04-protocol.md#8-傳輸)）。

## 3.1 程式碼原則
- **越小越好、不重複**：相同功能只寫一次。例如 SD、serial、WiFi 共用同一個 record 編碼器；所有參數共用同一套查表式的設定程式。
- 對照表（參數、數據、事件、錯誤碼）一律由 `protocol.yaml` 產生，不手寫。

## 4. 資料流
```text
                ┌──────────── ESP32 ─────────────┐
 BMP280 ─I2C─┐  │ sensor task ─► queue ─► logger task ─► SD (.bin)
 MPU6050 ─I2C┴─►│        │                                    ▲
 (HIL: serial)  │        └─► FSM / pyro         同一種 record 格式
                │        └─► link task ─┬─ serial ──► MCC (Python) ─WS─► MCC HTML
                │                       └─ WiFi AP ─┬► MCC（控制；危險指令需密碼）
                │                                   └► Viewer（瀏覽器，只收）
                └────────────────────────────────┘
 SD .bin ─► Data Center（轉檔 / 任務化）─► data/ ─► MCC MER（回放）
 OpenRocket CSV ─► Data Center ─► 感測器層級數據 ─► MER 回放 / FCR HIL 注入
```

## 5. 韌體任務切分（FreeRTOS）
| Task | Core | 優先 | 週期 | 職責 | 檔案 |
| :--- | :-: | :-: | :--- | :--- | :--- |
| `flightTask` | 1 | 5 | IMU 取樣率 | 讀 IMU / 氣壓 / ADC（或 HIL 注入）、高度與速度估計、狀態機、點火時機、記錄決策；受看門狗監控 | `fsm.h` |
| `loggerTask` | 1 | 2 | 事件驅動 | 湊滿 512 B（一個 SD 磁區）寫入，依狀態定期 flush；結束檢查 | `logger.h` |
| `linkTask` | 0 | 3 | 2 ms | serial、WiFi / HTTP / WebSocket、指令、TLM、燈號（WiFi 協定堆疊在 core 0） | `link.h`、`wifi_link.h` |

- 取樣與狀態機合併成一個 task：省去佇列延遲，判斷一定用到最新樣本。
- 狀態只由 `flightTask` 改變；`linkTask` 收到 ARM、NO-GO 等指令時送出要求，由 `flightTask` 再檢查一次狀態後執行。
- 所有 record 經同一個 `emit()` 編碼，依 `protocol.yaml` 的 `log` / `wifi` 分送：SD（stream buffer → `loggerTask`）、serial（緩衝滿就丟，不阻塞）、WiFi（ring buffer → `linkTask`）。飛行 task 不碰 SD 與網路。

## 6. 無線
- WiFi AP 開機就啟動、一直開著（只在休眠前關閉）（SSID `AVIONICS-` + MAC 末 4 碼，密碼在 `config.h`）+ HTTP port 80（觀眾網頁、`/files` 下載）+ WebSocket port 81（binary record）。
- 發射功率預設 11 dBm、CPU 160 MHz（`config.h`），降低耗電與發熱。
- 最大連線數與發送頻率為參數，可由控制台設定（AP 須重啟才生效）。
- 傳輸量不足時的優先順序：**參數確認 / ACK > 狀態與事件 > 感測器數據**。
- 飛行中（`BOOST`→`DESCENT`）降到極低頻，仍持續送少量飛行數據；斷線就停止發送。
- 可經 WiFi 下載 SD 卡數據檔：瀏覽器 `http://192.168.4.1/files/<檔名>`；serial 用 `FILE_GET` 指令（`FILE_CHUNK` 串流）。只在地面狀態可用。

## 7. 觀眾網頁
- 原始碼在 `firmware/viewer/index.html`；`pack.py` 內嵌 `protocol.js`（由 `protocol_gen.py` 產生，只含解碼需要的部分）後 gzip，轉為 `viewer_html.h` 的 byte 陣列。
- 修改流程：編輯 `firmware/viewer/` → `python pack.py` → Arduino IDE 重新燒錄。`protocol.yaml` 改過也要重新打包。不從 MCC 編輯。
- 手機連上 ESP32 熱點後沒有網路，網頁不可依賴 CDN，所有程式碼都要內嵌。
- 顯示：純數字儀表、目前狀態、是否按下 NO-GO。
