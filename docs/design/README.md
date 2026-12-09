# avionics-small-1151/docs/design

## Overview
韌體、電路、地面站（Mission Control Center）與資料中心（Data Center）的設計文件，記錄討論後定案的架構與規格；實作時以此為準，修改設計須先更新這裡。從本 README 的 [2. Glossary](#2-glossary) 開始讀。

**Notes**
- 狀態：**草案**（2026-12-08 起草，2026-12-09 韌體、MCC、HIL 注入與 OpenRocket 轉換實作後更新；MCC 的 FCR 介面已定案），標示 `TBD` 的項目尚未定案，彙整於 [07-open-questions.md](07-open-questions.md)。
- 參數、數據欄位、指令、事件代號、錯誤碼的**正式定義**在 [firmware/avionics/protocol.yaml](../../firmware/avionics/protocol.yaml)；本資料夾內的表格為摘要，兩者不一致時以 yaml 為準。
- 程式碼一律使用英文正式名稱；中文只出現在文件與 GUI。

## Links
- [ESP32 Arduino core 文件](https://docs.espressif.com/projects/arduino-esp32/en/latest/)
- [ESP-IDF NVS](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/storage/nvs_flash.html)
- [ESP-IDF Sleep Modes](https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/system/sleep_modes.html)

## Contents
1. [File Structure](#1-file-structure)
2. [Glossary](#2-glossary)
3. [Decisions Summary](#3-decisions-summary)

---

## 1. File Structure
```text
design
├─01-architecture.md            # 軟體分工、資料夾、運作模式、資料流
├─02-fsm.md                     # 航電狀態機與任務剖面
├─03-parameters.md              # 參數分類、危險參數、ARMED 鎖定、校準
├─04-protocol.md                # 二進位記錄格式、SD 檔案、時間戳、事件與錯誤碼
├─05-mission-control-center.md  # MCC GUI（FCR / MER）、密碼與確認碼、任務建立、終端機
├─06-data-center.md             # 轉檔、任務化資料管理、簡易觀測
├─07-open-questions.md          # 尚未定案的問題
├─08-terminal.md                # MCC 終端機指令與輸入輔助
├─09-electronics.md             # 電路設計決定：電源、點火、感測器介面、製作與驗證
└─README.md
```

## 2. Glossary

### 2.1 變數 / 參數 / 數據
| 名詞 | 英文 | 定義 | 識別 |
| :--- | :--- | :--- | :--- |
| 變數 | variable | 韌體內所有狀態，含陣列、緩衝區、FSM | 變數名（英文）＋中文 |
| 參數 | parameter | 地面站可修改的變數 | 變數名（英文）＋編號（純數字）＋中文 |
| 數據 | data | 存在 SD 卡的內容；serial 與無線回傳的內容格式相同 | 數據名（= 變數名）＋編號＋中文 |

- **程式碼**：只用英文正式名稱。
- **儲存與傳輸**：只用編號（uint8 / uint16），不傳名稱字串。
- **文件與 GUI**：中英並列，英文 = 變數名，中文 = 對照表。

### 2.2 系統與軟體名稱
| 名稱 | 縮寫 | 說明 |
| :--- | :--- | :--- |
| Mission Control Center | MCC | 地面站大廳（Python + HTML），含 FCR 與 MER 兩個房間 |
| Flight Control Room | FCR | MCC 正面：即時監控、控制、HIL |
| Mission Evaluation Room | MER | MCC 轉身 180°：回放與數據處理 |
| Data Center | — | 轉檔、`data/` 任務化管理、簡易觀測（Python + HTML） |
| Viewer | — | 觀眾網頁，由 ESP32 經 WiFi 提供，純數字儀表 |
| HIL | Hardware-in-the-Loop | 真實 ESP32，感測器數據改由 serial 注入 |
| SIL | Software-in-the-Loop | 不用硬體，在電腦上跑韌體邏輯（韌體定案後再做） |

### 2.3 負責人與密碼
| 名詞 | 說明 |
| :--- | :--- |
| 負責人 | 建立任務時填寫的一位全名，寫進任務檔 |
| 任務密碼 | 建立任務時設定（必填）；危險指令與危險參數需要輸入 |
| 確認碼 | 航電產生的 6 位數，30 s 有效、只能用一次；所有危險操作都要重新輸入 |

沒有權限分級（v4 起刪除觀測員 / 操作員 / 指揮組）：一般操作任何人都能做。

## 3. Decisions Summary
| 主題 | 決定 | 詳見 |
| :--- | :--- | :--- |
| 正式韌體位置 | `firmware/avionics/avionics.ino`；教學韌體另放 `firmware/` 其他資料夾 | 01 |
| 韌體燒錄 | 只用 Arduino IDE 燒一次；之後一切設定由地面站修改 | 01 |
| 觀眾網頁 | 原始碼放 `firmware/viewer/`，打包成 header 嵌入韌體，修改後重新燒錄 | 01 |
| 無線 | WiFi AP + WebSocket，一對多；觀眾只收不送；AP 開機就啟動、常開 | 01、04 |
| 資料格式 | 全部 binary，SD、serial、無線共用同一種記錄格式 | 04 |
| 數值 | 儲存、傳輸、機上邏輯盡量用 int16 原始值；MCC 負責單位換算 | 03、04 |
| 原始檔案 | 永不內插、外插或修改；處理結果另存 | 04、06 |
| SD 檔案 | 一個任務一個檔案，跨重開機續寫；檔名 = 任務建立時的電腦時間 | 04 |
| 時間戳 | 任務時間（ms）以 ESP32 為準，跨重開機延續；連線時寫入電腦時間 | 04 |
| 點火條件 | 只在 `APOGEE` 點火，且「離架插銷（實體）」＋「`RECOVERY_ENABLE`（軟體）」雙保險都滿足；否則只記錄「應點火時間」 | 02 |
| ARMED 鎖定 | 進入 ARMED 後邏輯、安全、取樣率等參數全部鎖定 | 02、03 |
| NO-GO | 只在 ARMED 有效（回 STANDBY）；進入 BOOST 後只能「結束任務」進 COMPLETE；`NOGO_LATCHED` 保持到下一次 ARM | 02 |
| 發射判定 | 只看加速度；離架插銷只當開傘的實體保險 | 02 |
| 有線 / 無線 | 不是狀態；ESP32 不偵測 serial，由 MCC 判斷；只有一個 MCC | 01、04 |
| NVS | 存任務檔名＋參數備份；時間戳只寫 SD 卡 | 03、04 |
| MER | 無儀表盤，大螢幕：控制台 = 2:1，時間滑桿直接拖動 | 05 |
| 校準 | IMU 與 ADC 校準不強制，ARM 確認頁提醒 | 03 |
| 協定定義 | `firmware/avionics/protocol.yaml` | 01 |
| 氣象 | Open-Meteo（免 API key） | 05 |
| 權限 | 沒有權限分級；建立任務時只填負責人＋密碼；危險指令與危險參數（`confirm`）需密碼＋確認碼，沒有任務時只需確認碼 | 03、04、05 |
| MCC FCR 介面 | 定案：大螢幕 65%、直立面板 25%、桌面 10%；每個航電指令都有 GUI 與終端機入口；顏色與字級集中在 `style.css` 的 `:root`（A / B / C / D 主色，紅黃綠各分發光 / 不發光） | 05 §3、08 |
| 電源 | 2S LiPo；SW1 串在兩顆電芯之間，一次切斷 5 V 與點火電源；點火直接取 +BATT | 09 |
| 點火驅動 | 低側 N-MOS IRLZ44N，Active-High，R5 10k 閘極下拉，IO32 直接驅動閘極 | 09 |
| 電池電壓 | IO33（ADC1，WiFi 時仍可用），100k / 47k 分壓 | 09 |
| 製作 | 洞洞板＋排母插模組；電池（兩顆疊成一組）與 Mini560 黏在主板上，只留 J1、J2、J5 三個飛線接頭（不進 PCB） | 09 |
| 點火規則 | 飛行點火：`APOGEE`、只決定一次、實體插銷＋`RECOVERY_ENABLE`（HIL 相同：只看實體插銷，離架只靠加速度）；測試點火：`STANDBY`、任務密碼＋確認碼＋實體插銷 | 02 |
| HIL | Data Center 把 OpenRocket CSV 轉成感測器層級數據（`data/sim/`）；MCC 以 200 Hz IMU / 50 Hz 氣壓注入，`ARMED` 後倒數 3 s 自動播放飛行段 | 05 §9.1、06 §3 |
| 韌體結構 | Arduino sketch，header-only，只用 ESP32 core 內建函式庫；三個 task（flight / logger / link）；腳位全在 `config.h` | 01 |
| 感測器設定 | MPU6050 ±16 g、±2000 °/s、DLPF 94 Hz；BMP280 ×2 / ×1、IIR 關、約 125 Hz；寫在 `protocol.yaml` 的 `sensors` | 04 |
| 重開機恢復 | 看門狗 / brownout 重開機時從 RTC 記憶體恢復飛行狀態，已點火不重點 | 02 |
| 優先順序 | 安全 > 穩定 > 電源與發熱 > 程式小 > 成功開傘 > SD 記錄 > 地面站設定流暢 > WiFi > 觀眾網頁 | — |
| MCC 最小版 | FCR 骨架＋終端機為主；Python 標準庫＋pyserial、前端不用 CDN；解碼與單位換算只在 Python；`python mcc.py` 啟動 | 05 §0 |
| MCC 優先順序 | 安全（點火、ARM 確認流程）> 穩定（斷線重連、狀態以航電為準）> 程式小 > 操作流暢 > 外觀 | 05 |
| 假航電 | `tools/fake-avionics/` 暫時用來測 MCC，SIL 完成後刪除 | 01 |
| 未記錄時的數據 | `IDLE` / `STANDBY` 未開 `LOG_ENABLE` 時 `SENSOR` 只送 serial、不寫 SD | 02 §5、04 §9.1 |
| 確認碼 | 顯示在 MCC 視窗上讓使用者重新輸入，只防誤觸 | 05 §0 |
