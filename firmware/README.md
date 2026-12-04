# avionics-small-1151/firmware

### 1. Summary
`firmware` 存放小型航電系統（Small Avionics 1151）之 ESP32 飛行控制與桌面邏輯驗證韌體，採用 Arduino 框架搭配 FreeRTOS 多任務架構。

### 2. Contents
1. File Structure
2. Important Safety Notice
3. Hardware & Pin Configuration
4. Serial Terminal Commands
5. State Machine Overview
6. Firmware Design Features
7. Edit History

---

## 1. File Structure  
```text
avionics-small-1151
├─firmware
│  └─avionics-small-1151
│  │  ├─avionics-small-1151.ino   # ESP32 主程式檔案（Arduino IDE 開啟）
│  └─README.md                 # 韌體架構、操作手冊與版本說明文件
└─...
```

---

## 2. Important Safety Notice
> **警告**：本韌體僅為感測器採集、飛行狀態機（FSM）、遙測與 SD 卡日誌記錄的**桌面邏輯驗證基線**，未經飛行認證，嚴禁作為實際飛行的回收控制系統。

- **未實作實體點火輸出**：`RESERVED_IGNITER_PIN`（`GPIO 13`）僅作文件保留用途，程式中刻意未將該腳位設為 `OUTPUT`，亦不會輸出高電位。
- **純軟體事件模擬**：進入 `DESCENT` 狀態時僅會發送遙測與日誌事件，不會驅動任何點火器、MOSFET、電子點火頭（e-match）或實體致動器。
- **嚴禁連接火工品**：開發與驗證期間，切勿連接任何火工品或開傘部署機構。
- **軟體安全限制**：軟體層級的 `safe` 指令無法取代實體電源隔離、硬體安全聯鎖（Interlocks）或獨立抑制開關。

---

## 3. Hardware & Pin Configuration
開發環境使用 Arduino IDE 搭配 ESP32 開發板套件（建議選用 `ESP32 Dev Module`），相依函式庫包含 `Adafruit BMP280 Library`、`Adafruit MPU6050`、`Adafruit Unified Sensor` 與內建 `SD`、`Wire`、`SPI`。使用前請確認實際開發板腳位與外部電路配置。

| 介面 / 功能 | 腳位定義 | 備註說明 |
| :--- | :--- | :--- |
| **I2C SDA** | `GPIO 21` | 連接 BMP280 與 MPU6050 |
| **I2C SCL** | `GPIO 22` | 連接 BMP280 與 MPU6050 |
| **SPI SD CS** | `GPIO 5` | SD 卡模組片選腳位 |
| **Status LED** | `GPIO 4` | 系統狀態指示燈（依 FSM 狀態變換閃爍頻率） |
| **Liftoff LED** | `GPIO 16` | 起飛開關狀態鏡像指示燈 |
| **Liftoff Switch** | `GPIO 17` | 設為 `INPUT_PULLUP` |
| **Buzzer** | `GPIO 14` | 蜂鳴器（預設透過 `ENABLE_BUZZER 0` 停用） |
| **Igniter Pin** | `GPIO 13` | **保留腳位**，本版本刻意不使用作為輸出 |

---

## 4. Serial Terminal Commands

### 連線設定
- **Baud Rate**: `115200`
- **Line Ending**: Newline (`LF`) 或 `CRLF`
- **指令格式**: 不區分大小寫，自動忽略前後空白字元（若輸入未知指令將顯示錯誤且不改變系統狀態）。

### 指令列表
- `help`: 顯示所有可用指令說明。
- `status`: 顯示目前系統狀態、感測器健康度、高度數據、基準高度與封包遺失計數器。
- `arm`: 啟用軟體狀態機評估與飛行資料記錄，並將當下氣壓高度設為參考基準高度（`0 m`）。需在感測器資料新鮮且有效時才允許執行；**不會啟動任何實體回收輸出**。
- `safe`: 解除軟體狀態機武裝並將狀態重設為 `STANDBY`。此為桌面驗證專用重設，會保留上一次的故障原因摘要（不具實體斷電隔離功能）。
- `go`: **桌面模擬專用指令**。若系統已 `ARM` 且處於 `STANDBY`，可手動強制進入 `ASCENT` 並以最新有效高度作為基準。此指令不會產生虛擬高度曲線，後續狀態轉換仍需依賴真實感測器數值變化。

### 標準桌面測試流程
1. 開啟 Serial Monitor（`115200` baud）。
2. 輸入 `help` 確認連線與指令列表。
3. 輸入 `status` 檢查 BMP280、MPU6050 與 SD 卡初始化狀態。
4. 輸入 `arm` 武裝系統並鎖定基準高度。
5. 輸入 `go`（選用，手動模擬起飛進入上升階段）。
6. 觀察遙測輸出、狀態轉換與 SD 卡日誌紀錄。
7. 輸入 `safe` 解除武裝並重設系統。

> **測試提示**：自動起飛偵測僅在 `ARM` 狀態下運作。若需測試完整狀態機流程，請使用受控的感測器資料模擬器或專用測試治具，切勿製造危險測試環境。

---

## 5. State Machine Overview
系統狀態轉換均基於軟體啟發式演算法（Software Heuristics），尚未經過完整飛行動力學與冗餘驗證：

- **`STANDBY`**: 系統未武裝，或已武裝並正在等待起飛條件觸發。
- **`ASCENT`**: 偵測到連續符合門檻的加速度（或透過 `go` 指令手動觸發）後進入。此階段持續追蹤最大相對氣壓高度。
- **`DESCENT`**: 達到設定的最低高度門檻，且連續多個樣本顯示相對於最高點已下降超過設定距離後進入。進入此狀態會發送純遙測用的回收請求事件。
- **`GROUND`**: 相對高度回到基準高度附近，且加速度大小維持在接近 $1\,g$ 並持續穩定一段時間後進入。
- **`ERROR`**: 在已武裝或飛行作用狀態下，若必要感測器資料無效、樣本過期或更新逾時，系統將鎖定為 `ERROR` 並自動解除武裝，需透過 `safe` 指令手動重設。

---

## 6. Firmware Design Features

### 多任務與同步架構
- **單一狀態機擁有者**：僅由 `FSM` 任務（`TaskUpdateState`）負責狀態轉換與 `ARM`/`SAFE` 控制，感測器採集（`TaskSensors`）與其完全分離。
- **佇列與互斥鎖保護**：透過 FreeRTOS Queues 傳遞感測器樣本、控制指令、日誌與系統事件；公開的系統快照（`SystemSnapshot`）受 Mutex 保護，遺失計數器則透過獨立的 Critical Section 同步。
- **啟動閘門機制**：透過 Counting Semaphore 確保所有 5 個必要任務皆建立完成後才同步啟動，避免部分任務提前執行。
- **重啟安全**：系統重新啟動後不會盲目恢復先前的飛行狀態，一律從未武裝的 `STANDBY` 開始。

### 感測器與日誌容錯
- **強制模式採樣**：BMP280 採用 Forced Mode 以 `10 Hz` 任務週期主動觸發量測；所有樣本在採集完成後立即加上時間戳記，狀態機會丟棄超過 `300 ms` 的過期樣本，並在停更超過 `1000 ms` 時觸發逾時故障。
- **連續確認與無固定高度下限**：起飛與最高點（Apogee）判定皆需連續多筆合格樣本；最高點判定不依賴固定高度下限，避免大幅度高度驟降時漏判 `DESCENT`。
- **獨立狀態記錄**：`ARM` 時會檢查感測器新鮮度並記錄參考高度與時間戳記；`status` 指令將樣本延遲與各感測器最後有效更新時間分開呈現；`SAFE` 重設會保留前次故障歷史。
- **SD 卡批量寫入與備援**：日誌任務（`Logger`）會在達到小批量或逾時後主動 Flush 並關閉檔案，避免資料滯留；若 SD 卡初始化或寫入失敗，系統會自動切換為 Serial CSV 格式輸出。

---

## 7. Edit History
- **2026-10-11 00:00**: 建立初始版本，完成 FreeRTOS 多任務框架、BMP280/MPU6050 採集、SD 卡批量寫入與基礎狀態機邏輯。
- **2026-12-05 04:27**: 完成桌面邏輯驗證收斂版，移除實體點火輸出以確保測試安全，補齊樣本過期與感測器停更逾時鎖定 `ERROR` 機制、獨立故障原因追蹤、`ARM` 基準高度紀錄與 Serial 指令控制流程，並正式定版移除開發版本號。
- **2026-12-05 04:34**: 將程式碼中的操作手冊、硬體腳位表、設計架構與狀態機說明備註抽離並整合至 `README.md`，精簡主程式註解結構。