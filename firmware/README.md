# avionics-small-1151/firmware

## Overview
ESP32（NodeMCU-32S）機上韌體，本資料夾就是 Arduino sketch，從 `firmware.ino` 開啟（Arduino 規定主程式與資料夾同名）。

**Notes**
- 只需要 **Arduino IDE ＋ ESP32 套件（Espressif `esp32`，3.x 以上）**，不需安裝其他函式庫；感測器驅動與 WebSocket 都是自己寫的。
- 開發板選 **NodeMCU-32S**，分割表用預設（Default 4MB with spiffs）。燒一次之後，設定都由地面站修改。
- 「改了要重新編譯」的設定在 `config.h`（§2.1）；可由地面站修改的設定是參數，定義在 `protocol.yaml`。固定 IP、port、心跳時間寫在 `protocol.yaml` 的 `network`（韌體與地面站共用），不放 `config.h`。
- **協定只改 `protocol.yaml`**，改完在 `firmware/` 執行 `python protocol_gen.py`。產生出來的檔案不要手動修改。產生器需要 PyYAML（`pip install pyyaml`）。
- ⚠ 點火相關程式碼在 `pyro.h` 與 `fsm.h`，規則見 [docs/design/02-fsm.md §4](../docs/design/02-fsm.md#4-點火回收邏輯)；修改時要特別說明。
- 編譯：2026-12-30 以 ESP32 core 4.0.0 通過（Flash 1138922 bytes，86%；RAM 74324 bytes，22%）。
- 2026-12-12 起已在實機上測試（感測器、SD、WiFi、真的 e-match 測試點火）；目前這一版還沒逐項驗證，見 [VERIFICATION](../docs/VERIFICATION.md)；未決事項見 [07-open-questions.md](../docs/design/07-open-questions.md)。

## Links
- 教學：[1-6 準備工具與軟體](../tutorial/1-6-準備工具與軟體.md)
- [Arduino IDE 下載](https://www.arduino.cc/en/software)
- [ESP32 Arduino core 安裝說明](https://docs.espressif.com/projects/arduino-esp32/en/latest/installing.html)
- [設計文件](../docs/design/README.md)、[協定表（產生）](protocol.md)
- [電路與腳位](../electronics/README.md#3-pin-assignment)

## Contents
1. [File Structure](#1-file-structure)
2. [Build & Upload](#2-build--upload)
3. [Code Map](#3-code-map)
4. [Quick Test](#4-quick-test)
5. [Examples](#5-examples)

---

## 1. File Structure
```text
firmware
├─firmware.ino             # 主程式：setup 與三個 FreeRTOS task
├─config.h                 # 編譯時設定：裝置名稱、WiFi 密碼、腳位、極性、I2C 位址、緩衝區
├─protocol.yaml            # 協定唯一來源：參數、record、指令、事件、錯誤碼、感測器設定
├─protocol_gen.py          # 產生器 → protocol_gen.h、protocol.md、地面站 protocol.py
├─protocol_gen.h           # （產生）C 常數、結構、參數表、指令表
├─protocol.md              # （產生）協定表
├─core.h                   # 共用狀態、任務時間、record 編碼 / 解析、emit 分流、事件與錯誤
├─params.h                 # 參數查表、NVS 存取、PARAM_DUMP
├─sensors.h                # MPU6050 / BMP280 暫存器驅動、電池電壓、HIL 注入
├─pyro.h                   # ⚠ 回收點火（飛行點火、測試點火）
├─fsm.h                    # 飛行 task：取樣、高度 / 速度、狀態機、記錄決策、校準、RTC 恢復
├─logger.h                 # SD 卡：任務檔、磁區寫入、發射前緩衝、結束檢查、裝置歷史紀錄
├─mission.h                # 任務建立、文字、開機續寫、結束、MISSION_DONE 比對與刪檔
├─link.h                   # 指令處理、serial、心跳與 WiFi 開關（link_mode）、TLM、下載
├─wifi_link.h              # WiFi AP（只服務 MCC）、HTTP 下載、WebSocket、依狀態切換發射功率
├─indicator.h              # LED 與蜂鳴器
├─examples/                # 教學小程式，每支可單獨燒錄（§5）
└─README.md
```

## 2. Build & Upload
1. Arduino IDE → 開發板管理員安裝 **esp32 by Espressif Systems**（3.x 以上）。
2. 開啟 `firmware/firmware.ino`，開發板選 **NodeMCU-32S**，選擇序列埠後上傳。
3. 若改過 `protocol.yaml`，先執行：
   ```powershell
   cd firmware; python protocol_gen.py
   ```
4. 命令列編譯（選用）：
   ```powershell
   arduino-cli compile --fqbn esp32:esp32:nodemcu-32s firmware
   ```

### 2.1 修改 `config.h`
| 設定 | 預設 | 什麼時候改 |
| :--- | :--- | :--- |
| `DEVICE_NAME` | `avionics-small-1151` | 有多台航電時改成不同名稱；它同時是 WiFi SSID、地面站連線清單與任務檔裡的裝置名稱 |
| `WIFI_PASSWORD` | `12345678` | WiFi 密碼（至少 8 字元）；**不是**任務密碼 |
| 腳位、極性、I2C 位址 | 見檔內註解 | 電路改了才改（對照 [electronics §3](../electronics/README.md#3-pin-assignment)） |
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
2. AP 開機就啟動。電腦連上 `avionics-small-1151`（`DEVICE_NAME`，密碼 `12345678`）；`http://192.168.4.1/files` 列出 SD 上的任務檔。
3. Serial（921600 baud）輸出的是 binary record，不是文字；用地面站或自己的解析程式讀取。地面站以 serial 連上（有心跳）後 WiFi 會關閉，拔掉 3 s 後重開。

## 5. Examples
教學：[2-1 微控制器與麵包板](../tutorial/2-1-微控制器與麵包板.md)、[2-2 感測器與 I2C](../tutorial/2-2-感測器與-I2C.md)、[2-3 姿態、軌跡與誤差](../tutorial/2-3-姿態、軌跡與誤差.md)、[2-4 資料處理、濾波與儲存](../tutorial/2-4-資料處理、濾波與儲存.md)、[2-5 鋰電池與電壓量測](../tutorial/2-5-鋰電池與電壓量測.md)；第三篇的小程式在各頁說明

教學用的小程式，每支只示範一件事（Serial 一律 115200 baud），不需要 `firmware/` 的其他檔案。檔名開頭是教學頁碼；Arduino 規定資料夾與 `.ino` 同名。

| 小程式 | 示範 |
| :--- | :--- |
| [2-1-led](examples/2-1-led/2-1-led.ino) | 紅燈與綠燈輪流亮 |
| [2-1-switch](examples/2-1-switch/2-1-switch.ino) | 讀取離架插銷，印到序列埠 |
| [2-1-buzzer](examples/2-1-buzzer/2-1-buzzer.ino) | 蜂鳴器每 2 秒短響一次 |
| [2-1-panel](examples/2-1-panel/2-1-panel.ino) | 前三項合在一起：用 `millis()` 同時閃燈、讀插銷（去彈跳）、響蜂鳴器 |
| [2-2-i2c-scan](examples/2-2-i2c-scan/2-2-i2c-scan.ino) | 掃描 I2C，看哪些位址有回答 |
| [2-2-imu](examples/2-2-imu/2-2-imu.ino) | 讀 WHO_AM_I 與六軸（g、°/s） |
| [2-2-baro](examples/2-2-baro/2-2-baro.ino) | 讀氣壓、溫度，算海拔 |
| [2-3-attitude](examples/2-3-attitude/2-3-attitude.ino) | 三種算角度的方法，給 Serial Plotter |
| [2-3-track](examples/2-3-track/2-3-track.ino) | 姿態與軌跡，給 [attitude-viewer.html](../tutorial/tools/attitude-viewer.html) |
| [2-4-filter](examples/2-4-filter/2-4-filter.ino) | 原始與濾過（中間值＋低通）的海拔 |
| [2-4-sd](examples/2-4-sd/2-4-sd.ino) | SD 卡寫入、讀回、續寫，量每次寫入的時間；會蓋掉 `/log.csv` |
| [2-4-batch](examples/2-4-batch/2-4-batch.ino) | 每筆都寫與湊滿 512 bytes 再寫的比較，錄一分鐘 CSV |
| [2-5-vbat](examples/2-5-vbat/2-5-vbat.ino) | 電池電壓與大概的百分比 |
| [2-7-mosfet](examples/2-7-mosfet/2-7-mosfet.ino) | ⚠ 送 `f` 讓 IO32 輸出 1 秒，點亮模擬 e-match |
| [3-1-tasks](examples/3-1-tasks/3-1-tasks.ino) | 兩個 FreeRTOS task，一個卡住時另一個照跑 |
| [3-2-frame](examples/3-2-frame/3-2-frame.ino) | 封包與檢查碼，改壞的要丟掉 |
| [3-2-nvs](examples/3-2-nvs/3-2-nvs.ino) | 開機次數存進 NVS |
| [3-5-fsm-table](examples/3-5-fsm-table/3-5-fsm-table.ino) | 用寫死的數字測狀態機，不點火 |
| [3-6-pyro-timer](examples/3-6-pyro-timer/3-6-pyro-timer.ino) | ⚠ IO32 輸出後主程式卡死，1 秒後由硬體計時器關閉 |
| [3-7-phone](examples/3-7-phone/3-7-phone.ino) | 手機網頁看數據、開關 LED（熱點沒有密碼，只供練習） |
| [3-8-watchdog](examples/3-8-watchdog/3-8-watchdog.ino) | task 卡住 3 秒後重開機 |
| [4-5-board-check](examples/4-5-board-check/4-5-board-check.ino) | 焊好後檢查感測器、SD、燈、蜂鳴器、插銷、電池電壓 |

- 腳位與極性抄自 `config.h`（Arduino 小程式不能引用上層資料夾的檔案）；改 `config.h` 的腳位時，這裡要一起改。
- ⚠ 小程式可以讓 `RECOVERY`（IO32）輸出，但**只能接模擬 e-match（LED＋470 Ω，並聯 3–24 V 有源蜂鳴器）**，檔頭要註明；開機第一件事先拉 LOW，最長輸出 1 秒。真的 e-match 只用在正式韌體的測試點火與實際發射。目前會輸出的有 `2-7-mosfet`、`3-6-pyro-timer`。
- 編譯：2026-12-29 以 ESP32 core 4.0.0 通過；未實機測試。
