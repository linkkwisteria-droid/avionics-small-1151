# 01 Architecture

> 狀態：草案。名詞見 [README](README.md#2-glossary)。

## 1. 軟體分工

| 軟體 | 位置 | 技術 | 職責 |
| :--- | :--- | :--- | :--- |
| 正式韌體 | `firmware/avionics/` | Arduino (ESP32 core 3.x+) + FreeRTOS，只用 core 內建函式庫 | 感測、狀態機、點火、SD 記錄、serial / WiFi 通訊、提供觀眾網頁 |
| 觀眾網頁 | `firmware/viewer/` | HTML + JS（打包進韌體） | 純數字儀表、狀態、NO-GO 狀態 |
| 協定定義 | `firmware/avionics/protocol.yaml` | YAML + Python 產生器 | 參數、數據、事件、錯誤碼的唯一來源 |
| 地面站 | `ground-station/` | Python 後端 + HTML 前端 | 一個指令開啟大廳：飛行控制室（MCC：連線、任務、即時監控與控制、HIL 注入）、任務檔案室（任務資料管理、回放、OpenRocket 模擬）；SIL 虛擬航電 |
| 模擬 | `simulation/` | OpenRocket | 每個模擬一個資料夾（`.ork`、推進器、匯出檔、轉換結果、比對圖） |

v7（2026-12-12）把原本的 MCC 與 Data Center 合併成一個地面站、刪除 `tools/`（perfboard 編輯器、假航電）：假航電的角色由 SIL（`ground-station/sil.py`，韌體狀態機的 Python 版本）取代。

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
├─start.py                      # 入口：python ground-station/start.py → 開啟大廳
├─mcc.py                        # 飛行控制室後端：自動找航電、心跳、指令、任務建立、結束後下載存檔
├─sil.py / hil.py               # SIL 虛擬航電 / HIL 數據播放
├─archive.py / export.py        # 任務檔案室：data/ 管理、.bin → CSV＋JSON
├─openrocket.py / sensor_csv.py # OpenRocket → 感測器層級數據
├─codec.py / ws.py              # 解碼、單位換算、WebSocket
├─protocol.py                   # 由 protocol.yaml 產生，勿手動修改
└─web                           # 前端：大廳、FCR、任務檔案室、回放（不用編譯）
simulation
└─<模擬>/                        # <模擬>.ork、推進器 .eng、openrocket/、sensor/、plot/
data
└─flight / test / hil / sil     # 任務類型（purpose 的 folder）
   └─<YYYYMMDDhhmmss>/          # 任務編號 = 建立任務時的電腦時間
      ├─<編號>.bin              # SD 卡原始任務檔，永不修改
      └─<編號>.csv / .json      # 轉出的時間序列 / 任務資訊
```

## 3. 運作模式

運作模式（資料從哪來、怎麼連線）與狀態機（飛行階段，見 [02-fsm.md](02-fsm.md)）是兩個獨立維度。

| 模式 | 連線 | 感測器來源 | 點火 | 對應狀態 |
| :--- | :--- | :--- | :--- | :--- |
| 實際飛行 / 實際測試 | serial 或 WiFi | 真實 | 依 FSM＋雙保險；`STANDBY` 可測試點火 | 任何狀態 |
| HIL 硬體迴路模擬 | serial（WiFi 關閉） | 注入 | 照 FSM，**不看實體插銷**，只看 `RECOVERY_ENABLE`（02 §4） | 完整跑 `ARMED`→`LANDED` |
| SIL 軟體迴路模擬 | 無硬體（`sil.py`） | 注入 | 同 HIL；沒有實體輸出 | 同上 |

- 任務類型（`purpose`）在建立任務時決定，存進任務檔：實際飛行、實際測試、HIL、SIL。HIL 一個任務只跑一次，不能在飛行任務中途切換。
- **連線（`link_mode`）**：serial 收到地面站心跳（`HEARTBEAT`，`network.heartbeat_ms`）或任務是 HIL → 立刻關閉 WiFi；心跳中斷 `network.link_timeout_ms` 後重新開啟（開機時也是）。掃描 serial 用的 `HELLO` 不算連線，不會關掉別人正在用的 WiFi。
- 只有一個 MCC：serial 連線時忽略 WiFi 的指令；WiFi 上第一個 `HELLO` 的瀏覽器是 MCC，其餘只能看。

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
 結束任務 ─► 地面站下載 SD .bin ─► 檢查 ─► MISSION_DONE ─► data/<類別>/<編號>/（.bin＋CSV＋JSON）─► 回放
 OpenRocket CSV（simulation/）─► 感測器層級數據 ─► HIL 注入 / SIL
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
- WiFi AP：SSID = 裝置名稱 `DEVICE_NAME`（`config.h`，預設 `avionics-small-1151`），密碼 `WIFI_PASSWORD`（預設 `12345678`，給所有人看觀眾網頁）。固定 IP `192.168.4.1`、HTTP 80、WebSocket 81 寫在 `protocol.yaml` 的 `network`，韌體與地面站共用，不放 `config.h`。
- **強制入口網頁**（captive portal）：DNS 把所有網域都指到航電，手機連上熱點就自動打開觀眾網頁。
- 任務密碼只給負責的幹部；WiFi 密碼大家都知道，只能看，不能控制危險操作。
- WiFi 開關依 `link_mode`（§3）；開關時寫 `EVENT WIFI`。
- 發射功率預設 11 dBm、CPU 160 MHz（`config.h`），降低耗電與發熱。
- 最大連線數與發送頻率為參數，可由控制台設定（AP 須重啟才生效）。
- 傳輸量不足時的優先順序：**參數確認 / ACK > 狀態與事件 > 感測器數據**。
- 飛行中（`BOOST`→`DESCENT`）降到極低頻，仍持續送少量飛行數據；`IDLE` 降到 `TLM_HZ_IDLE`（預設 1 Hz）。
- 任務檔由地面站在結束任務後以 `FILE_GET`（`FILE_CHUNK` 串流）下載，serial、WiFi 都可以；瀏覽器也能從 `http://192.168.4.1/files/<檔名>` 下載。

## 7. 觀眾網頁
- 原始碼在 `firmware/viewer/index.html`；`pack.py` 內嵌 `protocol.js`（由 `protocol_gen.py` 產生，只含解碼需要的部分）後 gzip，轉為 `viewer_html.h` 的 byte 陣列。
- 修改流程：編輯 `firmware/viewer/` → `python pack.py` → Arduino IDE 重新燒錄。`protocol.yaml` 改過也要重新打包。不從 MCC 編輯。
- 手機連上 ESP32 熱點後沒有網路，網頁不可依賴 CDN，所有程式碼都要內嵌。
- 顯示：純數字儀表、目前狀態、是否按下 NO-GO。
