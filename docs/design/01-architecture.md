# 01 Architecture

> 狀態：草案。名詞見 [README](README.md#2-glossary)。

## 1. 軟體分工

| 軟體 | 位置 | 技術 | 職責 |
| :--- | :--- | :--- | :--- |
| 正式韌體 | `firmware/avionics/` | Arduino (ESP32 core) + FreeRTOS | 感測、狀態機、點火、SD 記錄、serial / WiFi 通訊、提供觀眾網頁 |
| 觀眾網頁 | `firmware/viewer/` | HTML + JS（打包進韌體） | 純數字儀表、狀態、NO-GO 狀態 |
| 協定定義 | `firmware/avionics/protocol.yaml` | YAML + Python 產生器 | 參數、數據、事件、錯誤碼的唯一來源 |
| Mission Control Center | `ground-station/mission-control-center/` | Python 後端 + HTML 前端 | FCR 即時監控與控制、HIL、MER 回放 |
| Data Center | `ground-station/data-center/` | Python 後端 + HTML 前端 | 轉檔、`data/` 任務化管理、簡易觀測 |
| perfboard 等硬體工具 | `tools/` | — | 與飛行數據無關，維持原狀 |

`tools/` 與 `ground-station/` **不合併**：前者服務硬體設計，後者服務火箭與數據。

## 2. 資料夾規劃
```text
firmware
├─avionics                      # 正式韌體（Arduino sketch）
│  ├─avionics.ino               # 主程式，從此開啟
│  ├─config.h                   # 腳位、baud 等「改了必須重新編譯」的設定，放最上面
│  ├─protocol.yaml              # 協定定義（唯一來源）
│  ├─protocol_gen.py            # 產生器：產出 C header、Python、JS、Markdown（Arduino 不會編譯 .py）
│  ├─protocol_gen.h             # 由 protocol.yaml 產生，勿手動修改
│  ├─viewer_html.h              # 由 firmware/viewer 打包產生，勿手動修改
│  └─*.h / *.cpp                # 依功能拆分：sensors、fsm、logger、link、pyro…
├─viewer                        # 觀眾網頁原始碼 + 打包腳本
├─<tutorial-*>                  # 教學用韌體（之後由人撰寫）
└─README.md
ground-station
├─mission-control-center        # MCC：FCR + MER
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
| HIL 硬體模擬 | serial | serial 注入 | **永遠鎖定**，只記錄「應點火」事件 | 完整跑 `ARMED`→`LANDED` |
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
                │                       └─ WiFi AP ─┬► MCC（控制，需權限）
                │                                   └► Viewer（瀏覽器，只收）
                └────────────────────────────────┘
 SD .bin ─► Data Center（轉檔 / 任務化）─► data/ ─► MCC MER（回放）
 OpenRocket CSV ─► Data Center ─► 感測器層級數據 ─► MER 回放 / FCR HIL 注入
```

## 5. 韌體任務切分（FreeRTOS）
| Task | Core | 週期 | 職責 |
| :--- | :-: | :--- | :--- |
| `sensorTask` | 1 | 依狀態的取樣率 | 讀 IMU / 氣壓 / ADC（或 HIL 注入），送進佇列 |
| `fsmTask` | 1 | 與取樣同步 | 狀態判斷、點火控制 |
| `loggerTask` | 1 | 事件驅動 | 湊滿 512 B（一個 SD 磁區）寫入，依狀態定期 flush |
| `linkTask` | 0 | 依狀態的傳輸率 | serial / WiFi / WebSocket，指令解析（WiFi 協定堆疊在 core 0） |

## 6. 無線
- WiFi AP + HTTP（提供觀眾網頁一次）+ WebSocket（之後只送 raw 數據）。
- 最大連線數與發送頻率為參數，可由控制台設定（AP 須重啟才生效）。
- 傳輸量不足時的優先順序：**參數確認 / ACK > 狀態與事件 > 感測器數據**。
- 飛行中（`BOOST`→`DESCENT`）降到極低頻，仍持續送少量飛行數據；斷線就停止發送。
- 可經 WiFi 下載 SD 卡數據檔。

## 7. 觀眾網頁
- 原始碼在 `firmware/viewer/`，打包腳本將其 gzip 後轉為 `viewer_html.h` 的 byte 陣列。
- 修改流程：編輯 `firmware/viewer/` → 執行打包腳本 → Arduino IDE 重新燒錄。不從 MCC 編輯。
- 手機連上 ESP32 熱點後沒有網路，網頁不可依賴 CDN，所有程式碼都要內嵌。
- 顯示：純數字儀表、目前狀態、是否按下 NO-GO。
