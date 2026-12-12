# avionics-small-1151/firmware

## Overview
ESP32（NodeMCU-32S）機上韌體。正式韌體在 `avionics/`，從 `avionics/avionics.ino` 開啟；觀眾網頁原始碼在 `viewer/`，打包後嵌入韌體。本資料夾只放這一份韌體（兩個子資料夾）。

**Notes**
- 只需要 **Arduino IDE ＋ ESP32 套件（Espressif `esp32`，3.x 以上）**，不需安裝其他函式庫；感測器驅動與 WebSocket 都是自己寫的。
- 開發板選 **NodeMCU-32S**，分割表用預設（Default 4MB with spiffs）。燒一次之後，設定都由地面站修改。
- 「改了要重新編譯」的設定在 `avionics/config.h`（§2.1）；可由地面站修改的設定是參數，定義在 `avionics/protocol.yaml`。固定 IP、port、心跳時間寫在 `protocol.yaml` 的 `network`（韌體與地面站共用），不放 `config.h`。
- **協定只改 `protocol.yaml`**，改完在 `avionics/` 執行 `python protocol_gen.py`，再到 `viewer/` 執行 `python pack.py`。產生出來的檔案不要手動修改。產生器需要 PyYAML（`pip install pyyaml`）。
- ⚠ 點火相關程式碼在 `pyro.h` 與 `fsm.h`，規則見 [docs/design/02-fsm.md §4](../docs/design/02-fsm.md#4-點火回收邏輯)；修改時要特別說明。
- 目前只通過編譯，尚未在實機上驗證（見 [07-open-questions.md](../docs/design/07-open-questions.md)）。

## Links
- [Arduino IDE 下載](https://www.arduino.cc/en/software)
- [ESP32 Arduino core 安裝說明](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html)
- [設計文件](../docs/design/README.md)、[協定表（產生）](avionics/protocol.md)
- [電路與腳位](../hardware/electronics/README.md#3-pin-assignment)

## Contents
1. [File Structure](#1-file-structure)
2. [Build & Upload](#2-build--upload)
3. [Code Map](#3-code-map)
4. [Quick Test](#4-quick-test)

---

## 1. File Structure
```text
firmware
├─avionics                  # 正式韌體（Arduino sketch）
│  ├─avionics.ino           # 主程式：setup 與三個 FreeRTOS task
│  ├─config.h               # 編譯時設定：裝置名稱、WiFi 密碼、腳位、極性、I2C 位址、緩衝區
│  ├─protocol.yaml          # 協定唯一來源：參數、record、指令、事件、錯誤碼、感測器設定
│  ├─protocol_gen.py        # 產生器 → protocol_gen.h、protocol.md、viewer/protocol.js、地面站 protocol.py
│  ├─protocol_gen.h         # （產生）C 常數、結構、參數表、指令表
│  ├─protocol.md            # （產生）協定表
│  ├─viewer_html.h          # （產生）gzip 後的觀眾網頁
│  ├─core.h                 # 共用狀態、任務時間、record 編碼 / 解析、emit 分流、事件與錯誤
│  ├─params.h               # 參數查表、NVS 存取、PARAM_DUMP
│  ├─sensors.h              # MPU6050 / BMP280 暫存器驅動、電池電壓、HIL 注入
│  ├─pyro.h                 # ⚠ 回收點火（飛行點火、測試點火）
│  ├─fsm.h                  # 飛行 task：取樣、高度 / 速度、狀態機、記錄決策、校準、RTC 恢復
│  ├─logger.h               # SD 卡：任務檔、磁區寫入、發射前緩衝、結束檢查、裝置歷史紀錄
│  ├─mission.h              # 任務建立、文字、開機續寫、結束、MISSION_DONE 比對與刪檔
│  ├─link.h                 # 指令處理、serial、心跳與 WiFi 開關（link_mode）、TLM、下載
│  ├─wifi_link.h            # WiFi AP、強制入口網頁（DNS）、HTTP、WebSocket
│  └─indicator.h            # LED 與蜂鳴器
├─viewer                    # 觀眾網頁
│  ├─index.html             # 網頁原始碼（純數字儀表，只收不送）
│  ├─pack.py                # 打包：內嵌 protocol.js → gzip → avionics/viewer_html.h
│  └─protocol.js            # （產生）網頁解碼用的協定子集
└─README.md
```

## 2. Build & Upload
1. Arduino IDE → 開發板管理員安裝 **esp32 by Espressif Systems**（3.x 以上）。
2. 開啟 `firmware/avionics/avionics.ino`，開發板選 **NodeMCU-32S**，選擇序列埠後上傳。
3. 若改過 `protocol.yaml` 或 `viewer/index.html`，先執行：
   ```powershell
   cd firmware/avionics; python protocol_gen.py; cd ../viewer; python pack.py
   ```
4. 命令列編譯（選用）：
   ```powershell
   arduino-cli compile --fqbn esp32:esp32:nodemcu-32s firmware/avionics
   ```

### 2.1 修改 `config.h`
| 設定 | 預設 | 什麼時候改 |
| :--- | :--- | :--- |
| `DEVICE_NAME` | `avionics-small-1151` | 有多台航電時改成不同名稱；它同時是 WiFi SSID、地面站連線清單與任務檔裡的裝置名稱 |
| `WIFI_PASSWORD` | `12345678` | WiFi 密碼（至少 8 字元），給所有人看觀眾網頁用；**不是**任務密碼 |
| 腳位、極性、I2C 位址 | 見檔內註解 | 電路改了才改（對照 [hardware/electronics §3](../hardware/electronics/README.md#3-pin-assignment)） |
| 緩衝區、WiFi 功率、CPU 頻率 | 見檔內註解 | 實測後調整 |

改完重新燒錄即可，不需要重新產生協定。

## 3. Code Map

| Task | Core | 優先 | 做什麼 |
| :--- | :-: | :-: | :--- |
| `flightTask`（`fsm.h`） | 1 | 5 | 依 IMU 取樣率執行：讀感測器、估計高度與速度、狀態機、點火時機、決定哪些數據寫 SD；受看門狗監控 |
| `loggerTask`（`logger.h`） | 1 | 2 | 把 record 湊滿 512 B 寫入 SD，依狀態 flush；`BOOST` 時補寫發射前數據；結束任務時檢查 CRC |
| `linkTask`（`link.h`） | 0 | 3 | serial 與 WiFi 收發、心跳與 WiFi 開關、指令（任務密碼、狀態檢查）、TLM、檔案下載、LED 與蜂鳴器 |

- 所有輸出都經過 `core.h` 的 `emit()`：同一個編碼器，依 `protocol.yaml` 的 `log` / `wifi` 分送到 SD、serial、WiFi。
- 狀態只由 `flightTask` 改變；指令透過 `requestState()` 提出要求。
- 參數一律查 `PARAM_DEFS`，用 `PV(NAME)` 讀值。

## 4. Quick Test
不接 MCC 也能做的檢查：
1. 上電：綠燈 1 Hz 慢閃（`IDLE`）、蜂鳴器響一聲；拔出離架插銷時紅燈亮。
2. AP 開機就啟動。手機連上 `avionics-small-1151`（`DEVICE_NAME`，密碼 `12345678`），會自動跳出觀眾網頁（強制入口網頁；沒跳出就開 `http://192.168.4.1`）；`http://192.168.4.1/files` 列出 SD 上的任務檔。
3. Serial（921600 baud）輸出的是 binary record，不是文字；用地面站或自己的解析程式讀取。地面站以 serial 連上（有心跳）後 WiFi 會關閉，拔掉 3 s 後重開。
