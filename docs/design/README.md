# avionics-small-1151/docs/design

## Overview
韌體、地面站（Mission Control Center）與資料中心（Data Center）的設計文件，記錄討論後定案的架構與規格；實作時以此為準，修改設計須先更新這裡。從本 README 的 [2. Glossary](#2-glossary) 開始讀。

**Notes**
- 狀態：**草案**（2026-12-08 起草），標示 `TBD` 的項目尚未定案，彙整於 [07-open-questions.md](07-open-questions.md)。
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
├─03-parameters.md              # 參數分類、權限、ARMED 鎖定、校準
├─04-protocol.md                # 二進位記錄格式、SD 檔案、時間戳、事件與錯誤碼
├─05-mission-control-center.md  # MCC GUI（FCR / MER）、權限、任務建立、終端機
├─06-data-center.md             # 轉檔、任務化資料管理、簡易觀測
├─07-open-questions.md          # 尚未定案的問題
├─08-terminal.md                # MCC 終端機指令與輸入輔助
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

### 2.3 權限與職位
| 等級 | 名稱 | 驗證 | 職位 |
| :-: | :--- | :--- | :--- |
| 3 | 指揮組 Command | 共用一組密碼 | 安全官 Range Safety Officer (RSO)、執行官 Mission Director (MD)、飛控主任 Flight Director (FD，即 MCC 負責人)、幹部 Officer (OFC)、授權使用者 Authorized User (AUTH) |
| 2 | 操作員 Operator | 從任務名單選擇，不需密碼 | 任務名單上的人 |
| 1 | 觀測員 Observer | 不記名 | 任何人 |

## 3. Decisions Summary
| 主題 | 決定 | 詳見 |
| :--- | :--- | :--- |
| 正式韌體位置 | `firmware/avionics/avionics.ino`；教學韌體另放 `firmware/` 其他資料夾 | 01 |
| 韌體燒錄 | 只用 Arduino IDE 燒一次；之後一切設定由地面站修改 | 01 |
| 觀眾網頁 | 原始碼放 `firmware/viewer/`，打包成 header 嵌入韌體，修改後重新燒錄 | 01 |
| 無線 | WiFi AP + WebSocket，一對多；觀眾只收不送 | 01、04 |
| 資料格式 | 全部 binary，SD、serial、無線共用同一種記錄格式 | 04 |
| 數值 | 儲存、傳輸、機上邏輯盡量用 int16 原始值；MCC 負責單位換算 | 03、04 |
| 原始檔案 | 永不內插、外插或修改；處理結果另存 | 04、06 |
| SD 檔案 | 一個任務一個檔案，跨重開機續寫；檔名 = 任務建立時的電腦時間 | 04 |
| 時間戳 | 任務時間（ms）以 ESP32 為準，跨重開機延續；連線時寫入電腦時間 | 04 |
| 點火條件 | 只在 `APOGEE` 點火，且「離架插銷（實體）」＋「`RECOVERY_ENABLE`（軟體）」雙保險都滿足；否則只記錄「應點火時間」 | 02 |
| ARMED 鎖定 | 進入 ARMED 後邏輯、安全、取樣率等參數全部鎖定 | 02、03 |
| NO-GO | 只在 ARMED 有效（回 STANDBY）；進入 BOOST 後只能「結束任務」進 COMPLETE | 02 |
| 發射判定 | 只看加速度；離架插銷只當開傘的實體保險 | 02 |
| 有線 / 無線 | 不是狀態；ESP32 不偵測 serial，由 MCC 判斷；只有一個 MCC | 01、04 |
| NVS | 存任務檔名＋參數備份；時間戳只寫 SD 卡 | 03、04 |
| MER | 無儀表盤，大螢幕：控制台 = 2:1，時間滑桿直接拖動 | 05 |
| 校準 | IMU 與 ADC 校準不強制，ARM 確認頁提醒 | 03 |
| 協定定義 | `firmware/avionics/protocol.yaml` | 01 |
| 氣象 | Open-Meteo（免 API key） | 05 |
