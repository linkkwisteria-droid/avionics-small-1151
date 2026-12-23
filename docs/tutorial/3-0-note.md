<!-- HackMD 同步檔，請勿在此修改：https://hackmd.io/UbMB7fyZRHy72uYEVef9Hw -->

以下為你整合規劃的完整內容，包含：

1. **第一份 HackMD 教學文件（`2-3`）**：盡量還原 `原始筆記.md` 的步驟、除錯細節與教學思路，並納入濾波概念與 GitHub 範例檔路徑標註。


2. **第二份 HackMD 教學文件（`3-3`）**：維持完整架構，並更新作者資訊與對應連結。


3. **第一份筆記對應的三個 `.ino` 範例程式與共用 `README.md**`：作者統一標註為 `Carrot`，程式碼開頭註解對齊 `avionics-small-1151.ino` 的風格。


4. **建議的 GitHub Repository 整體資料夾架構**。



---

## 一、 第一份 HackMD 教學文件（`2-3`）

```markdown
2-3. 感測器讀取、除錯與數位濾波
===
在這裡會帶大家從零設定 Arduino IDE、接線讀取感測器數據、排除常見硬體問題，並學會用數位濾波把雜訊修平滑，讓航電板真正「看得見」高度與加速度！
---

前一章節我們已經認識了微控制器、IMU、氣壓計與麵包板接法[cite: 3]。這一章我們要開始寫程式，透過 I2C 通訊協定把 MPU6050 與 BMP280 的數值抓出來，並解決實務上最常遇到的兩個問題：**硬體連線與函式庫除錯**，以及**感測器雜訊濾波**[cite: 2, 4]。

> **完整範例程式碼位置**：本篇教學所有可編譯執行的 `.ino` 檔案皆收錄於 GitHub 儲存庫的 `firmware/examples/` 資料夾中，文中僅節錄關鍵片段說明[cite: 1, 2, 4]。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

### 目錄
1. 所需硬體與接線
2. Arduino IDE 開發環境與程式庫設定
3. 讀取感測器原始數據（MPU6050 & BMP280）
4. 為什麼需要濾波？（硬體低通 vs 軟體 EMA 濾波）
5. 實戰練習：桌面感測器與序列埠模擬器
6. 常見問題與除錯（I2C 掃描與副廠晶片修正）

### 摘要

本篇筆記為軟體入門篇的基礎教學，旨在引導新生從零建立 ESP32 開發環境並掌握感測器數據處理。內容涵蓋麵包板 I2C 共用匯流排接線、Arduino IDE 開發板套件與感測器函式庫安裝、串列埠監控設定，以及三軸加速度、角速度與相對氣壓高度的讀取方式。接著深入探討數位濾波的概念——比較感測器內建數位低通濾波器（DLPF）與軟體指數移動平均（EMA）濾波的原理，並透過序列埠繪圖器驗證濾波效果。最後附上完整的實戰除錯指南（包含 I2C 位址掃描器與副廠 MPU6050 標頭檔修正方式），幫助學員快速排除硬體連線障礙。

---

## 1. 所需硬體與接線

### 1-1. 所需硬體清單
- ESP32 開發板（NodeMCU-32 / ESP32 Dev Module）[cite: 3, 4]
- MPU6050 慣性測量單元（GY-521 模組）[cite: 3, 4]
- BMP280 氣壓計模組[cite: 3, 4]
- 麵包板、杜邦線與 Micro USB / Type-C 傳輸線（注意：需具備數據傳輸功能，純充電線無法燒錄）[cite: 3, 4]

### 1-2. 麵包板接線（共用 I2C 匯流排）

MPU6050 與 BMP280 皆使用 **I2C 通訊協定**，兩顆感測器可以並聯共用同一組 SDA 與 SCL 腳位[cite: 1, 4]：

| ESP32 腳位 | MPU6050 (GY-521) | BMP280 | 功能說明 |
| :--- | :--- | :--- | :--- |
| **`3V3`** | `VCC` | `VCC` | 3.3V 電源輸入（兩者皆支援 3.3V）[cite: 3, 4] |
| **`GND`** | `GND` | `GND` | 共同接地（所有元件必須共地）[cite: 3, 4] |
| **`GPIO 21`** | `SDA` | `SDA` | I2C 資料線（`Wire.begin(21, 22)`）[cite: 3, 4] |
| **`GPIO 22`** | `SCL` | `SCL` | I2C 時脈線（`Wire.begin(21, 22)`）[cite: 3, 4] |

---

## 2. Arduino IDE 開發環境與程式庫設定

### 2-1. 安裝 ESP32 開發板套件與程式庫

1. **安裝 ESP32 套件**：開啟 Arduino IDE，點擊左側「開發板管理員（Boards Manager）」，搜尋 `esp32`（Espressif Systems）並安裝[cite: 4]。
![image](../images/tutorial/be22705bab.png)

2. **選擇開發板型號**：前往上方選單 `工具 → 開發板 → ESP32 Arduino → ESP32 Dev Module`[cite: 4]。
![image](../images/tutorial/12cfaf1782.png)

:::warning
若編譯時錯誤訊息出現 `hardware\avr`，代表 Arduino IDE 選到了傳統的 Arduino Uno 或 Nano，而不是 ESP32，請重新確認開發板設定[cite: 4]！
:::

3. **安裝感測器程式庫**：點擊左側「程式庫管理員（Library Manager）」，搜尋並安裝以下三個必要套件（跳出相依套件提示時請點選「全部安裝」）[cite: 1, 4]：
   - `Adafruit MPU6050`
   - `Adafruit BMP280 Library`
   - `Adafruit Unified Sensor`

### 2-2. 上傳與 Serial Monitor 設定

選擇正確的序列埠（COM Port）並點擊左上角「上傳（Upload）」後，開啟右上角的 **Serial Monitor（序列埠監控視窗）**，確認右下角設定如下[cite: 1, 4]：
- **Baud rate（鮑率）**：`115200`
- **Line ending（行尾結束字元）**：`Newline`（務必設定為 Newline，否則後續輸入終端機指令時 ESP32 無法辨識換行符號）[cite: 4]

---

## 3. 讀取感測器原始數據（MPU6050 & BMP280）

> 完整範例程式請參考 GitHub：`firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino`

### 3-1. I2C 位址與初始化

每一個 I2C 裝置在匯流排上都有專屬的 16 進位位址[cite: 4]：
- **`0x68`**：MPU6050 預設位址[cite: 2, 4]
- **`0x76` 或 `0x77`**：BMP280 位址（視模組上的 SDO 腳位電位而定；正式版主程式使用 `0x76`，部分模組為 `0x77`）[cite: 2, 4]

```cpp
// 節錄自 firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino
#define I2C_SDA_PIN    21
#define I2C_SCL_PIN    22
#define BMP280_ADDRESS 0x76   // 若 I2C Scanner 掃到 0x77 請改為 0x77

Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
bmp.begin(BMP280_ADDRESS);
mpu.begin();

```

### 3-2. 讀取 MPU6050 三軸加速度與角速度

MPU6050 讀出的數值單位為國際標準單位（SI）：

* **加速度 (`ax, ay, az`)**：單位 $\text{m/s}^2$。靜止平放於桌面時，垂直地面的軸向讀數會接近 $\pm 9.81\text{ m/s}^2$（地球重力）。


* **角速度 (`gx, gy, gz`)**：單位 $\text{rad/s}$。靜止時數值應接近 `0`。



```cpp
// 節錄自 firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino
sensors_event_t a, g, temp;
mpu.getEvent(&a, &g, &temp);

// 計算三軸合成總加速度（m/s^2），不受航電板擺放角度影響
float totalAccel = sqrtf(a.acceleration.x * a.acceleration.x +
                         a.acceleration.y * a.acceleration.y +
                         a.acceleration.z * a.acceleration.z);

```

### 3-3. 讀取 BMP280 氣壓與「相對高度」

BMP280 透過量測大氣壓力並搭配海平面參考氣壓（`seaLevelHpa`，標準值 `1013.25` hPa）推算海拔高度。由於每天天氣氣壓都會浮動，絕對海拔每天都不同，因此我們會在系統啟動或武裝時記下初始基準高度 `baseAltitudeM`，飛行時只看相對高度：

```cpp
// 節錄自 firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino
float rawAbsAltM = bmp.readAltitude(SEA_LEVEL_HPA);
float rawRelAltM = rawAbsAltM - baseAltitudeM; // 起飛點永遠歸零為 0 m

```

---

## 4. 為什麼需要濾波？（硬體低通 vs 軟體 EMA 濾波）

即使把航電板完全靜止放在桌上，BMP280 算出來的高度仍會出現 $\pm 0.3\text{ m} \sim 0.8\text{ m}$ 的上下跳動（熱雜訊與環境微氣流）；而火箭點火時馬達的高頻震動也會干擾加速度計。如果沒有濾波，微小雜訊就可能讓飛控誤判「火箭已經到達最高點開始下降」而**誤觸發開傘**！

我們的航電系統採用**雙重濾波策略**來確保訊號穩定：

### 4-1. 第一層：感測器內建硬體低通濾波（DLPF）

直接設定感測器晶片內部的硬體濾波器與過採樣倍率，在資料傳給 ESP32 前就先擋掉高頻雜訊：

```cpp
// 節錄自 firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino
// BMP280：開啟 16 倍氣壓過採樣與 IIR 濾波器
bmp.setSampling(Adafruit_BMP280::MODE_FORCED,
                Adafruit_BMP280::SAMPLING_X2,
                Adafruit_BMP280::SAMPLING_X16,
                Adafruit_BMP280::FILTER_X4,
                Adafruit_BMP280::STANDBY_MS_125);

// MPU6050：開啟 21 Hz 數位低通濾波頻寬，濾除高頻引擎震動
mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

```

### 4-2. 第二層：軟體指數移動平均濾波（EMA Filter）

在程式中對高度數據再做一層 **EMA（Exponential Moving Average）低通濾波**：

$$y[n] = \alpha \cdot x[n] + (1 - \alpha) \cdot y[n-1]$$

* $\alpha$（`ALT_ALPHA`）：濾波係數（範圍 $0.01 \sim 1.0$，本系統預設 `0.25`）。


* **$\alpha$ 越小**：曲線越平滑、抗雜訊越強，但反應延遲較高。


* **$\alpha$ 越大**：反應越即時，但雜訊過濾效果較弱。



```cpp
// 節錄自 firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino
filteredAltitudeM = ALT_ALPHA * rawAbsAltM + (1.0f - ALT_ALPHA) * filteredAltitudeM;
float filteredRelAltM = filteredAltitudeM - baseAltitudeM;

```

### 4-3. 使用 Serial Plotter 觀察濾波效果

請開啟 GitHub 檔案 `firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino` 並上傳至 ESP32，接著點擊 Arduino IDE 右上角的 **Serial Plotter（序列埠繪圖器）**（Baud rate 設為 `115200`）。試著將航電板垂直舉高約 1 公尺再放回桌面，即可親眼對比 `Raw_RelAlt_m`（原始雜訊曲線）與 `Filtered_RelAlt_m`（EMA 平滑曲線）的差異！

---

## 5. 實戰練習：桌面航電與序列埠模擬器

在進入下一章節的完整飛行韌體之前，我們先透過一個輕量級的桌面模擬練習程式，體驗如何用序列埠指令（`arm`、`go`、`safe`、`status`）控制系統武裝與狀態切換，並輸出模擬 CSV 紀錄。

> 完整範例程式請參考 GitHub：`firmware/examples/03_desk_bench_simulator/03_desk_bench_simulator.ino`
> 
> 

### 5-1. 終端機測試指令與預期結果

上傳 `03_desk_bench_simulator.ino` 並開啟 Serial Monitor（`115200` / `Newline`）後，依序輸入以下指令測試：

| 指令 | 功能說明 |
| --- | --- |
| `help` | 顯示所有可用指令說明。

 |
| `status` | 顯示目前是否武裝（`ARMED`/`NO`）、狀態與相對高度。

 |
| `arm` | 進入武裝模式，開始每 `100 ms` 輸出 `[LOG_SIM]` CSV 模擬紀錄。

 |
| `go` | 手動模擬發射起飛（必須先 `arm`），將狀態從 `GROUND` 切換至 `ASCENT`。

 |
| `safe` | 隨時解除武裝，並強制將狀態重設回 `GROUND`。

 |

:::info
**桌面測試注意事項**：
靜止放在桌上時，程式不會自動產生虛擬高度曲線，因此輸入 `go` 進入 `ASCENT` 後不會自動跳到 `DESCENT`，這是正常現象。你可以試著在程式碼中把 `REQ_MAX_ALT` 改小（例如 `1.0f`），再把板子舉高超過 1 公尺後放下，測試上升轉下降的觸發條件！
:::

---

## 6. 常見問題與除錯（I2C 掃描與副廠晶片修正）

### 6-1. 找不到 BMP280（`BMP280 not found`）

若序列埠顯示找不到 BMP280，請先燒錄 GitHub 中的 I2C 掃描程式確認匯流排狀態：

> 完整範例程式請參考 GitHub：`firmware/examples/01_i2c_scanner/01_i2c_scanner.ino`
> 
> 

```cpp
// 節錄自 firmware/examples/01_i2c_scanner/01_i2c_scanner.ino
Wire.begin(21, 22);
for (byte address = 1; address < 127; address++) {
  Wire.beginTransmission(address);
  if (Wire.endTransmission() == 0) {
    Serial.print("找到 I2C 裝置，位址: 0x");
    Serial.println(address, HEX);
  }
}

```

根據掃描結果排查：

* **掃描到 `0x76**`：請將程式中的 `BMP280_ADDRESS` 設為 `0x76`。


* **掃描到 `0x77**`：請將程式中的 `BMP280_ADDRESS` 改為 `0x77`。


* **掃描不到任何裝置**：檢查 3V3、GND、SDA(21)、SCL(22) 是否鬆脫或接反。


* **掃描到位址但仍初始化失敗**：確認手上的模組晶片是否為外觀極為相似的 `BME280` 或 `BMP180`。



### 6-2. I2C 掃描得到 `0x68`，但找不到 MPU6050

市售部分廉價 GY-521 模組搭載的是副廠相容晶片，其內部 `WHO_AM_I` 暫存器回傳的晶片 ID 可能與正版 InvenSense MPU6050（`0x68`）不同，導致 `Adafruit_MPU6050` 函式庫驗證失敗。

**解決步驟**：

1. 在 Arduino IDE 程式碼中，按住鍵盤 **`Ctrl` 鍵並用滑鼠左鍵點擊** `#include <Adafruit_MPU6050.h>` 開啟標頭檔。


2. 找到 `#define MPU6050_DEVICE_ID 0x68` 這一行（約第 42 行），依實際晶片回傳的 ID 修改數值（常見副廠晶片為 `0x70` 或 `0x98`）。


3. 按下 `Ctrl + S` 存檔後重新編譯上傳即可。



---

## 學會讀取感測器、排除硬體問題並把訊號濾波修乾淨後，下一章我們就要進入真正的火箭飛控大腦——學習如何用有限狀態機（FSM）與多重安全保險機制，打造能上天飛行的完整航電韌體！

### 點擊左側側欄選擇章節

2-2. 其他元件 $\rightarrow$ **2-3. 感測器讀取、除錯與數位濾波** $\rightarrow$ 3-1. 通訊協議與資料儲存

```

---

## 二、 第二份 HackMD 教學文件（`3-3`）

```markdown
3-3. 飛控狀態機（FSM）、安全機制與完整韌體架構
===
在這裡會介紹火箭飛控的核心大腦「有限狀態機」、多重安全保護機制，以及 Small Avionics 1151 完整飛行韌體的架構與操作方式！
---

在前一章節中，我們已經能穩定讀取高度與加速度資訊並完成桌面模擬練習。但在真實火箭飛行中，航電板必須在無人操作的情況下全自動判斷飛行階段，並在最精準的時刻觸發開傘回收。這一章我們將拆解 `firmware/avionics-small-1151/avionics-small-1151.ino` 的核心設計邏輯，帶大家了解如何兼顧**飛行可靠性**與**地面測試安全**[cite: 1, 2]。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

### 目錄
1. 為什麼火箭需要有限狀態機（FSM）？
2. 飛行階段與狀態轉換條件
3. 航電安全設計與保險機制
4. FreeRTOS 多任務架構與雙路資料紀錄
5. 完整韌體操作與地面調參指令手冊

### 摘要

本篇筆記為軟體進階篇的核心系統解析，全面剖析 Small Avionics 1151 飛行韌體的決策邏輯與工程架構。首先介紹五階段有限狀態機（`STANDBY`、`ASCENT`、`DESCENT`、`GROUND`、`ERROR`）的轉換條件與連續樣本確認機制，防止飛行途中的短暫震動或氣壓異常造成誤判。接著詳細說明火箭航電的安全聯鎖設計，包含軟體武裝鎖（`ARM`/`SAFE`）、NPN 低電位觸發開傘脈衝邏輯、插銷離架感測記錄與感測器故障鎖定保護。最後解析基於 ESP32 FreeRTOS 的五任務並行架構與雙路 CSV 紀錄系統，並附上完整的序列埠控制與 NVS 持久化調參手冊，指導團隊進行安全的地面模擬驗證。

---

## 1. 為什麼火箭需要有限狀態機（FSM）？

火箭從發射架點火、高速爬升、到達最高點（Apogee）開傘，最後平穩著陸，每個階段該做的事情完全不同：
- **在發射架上待機時**：絕對不能因為有人在旁邊走路震動就誤觸發開傘。
- **剛點火高速上升時**：氣流劇烈變化可能造成氣壓計短暫失準，此時應該禁止開傘，必須等到過了最高點且開始下降才能點火。
- **降落傘打開後**：任務已經完成，不應該重複觸發點火腳位。

**有限狀態機（Finite State Machine, FSM）** 就是為了解決這個問題。它將整個飛行過程切分成幾個互斥的「狀態」，系統在任何時刻只會處於其中一種狀態，並且必須滿足嚴格的物理條件才能切換到下一個狀態[cite: 2]。

---

## 2. 飛行階段與狀態轉換條件

Small Avionics 1151 韌體共定義了 **5 種狀態**[cite: 1, 2]：

```text
                  ┌──(發生感測器無效 / 過期 / 停更逾時)──> [ ERROR ]
                  │                                           │
                  │                                     (輸入 safe 指令)
                  ▼                                           ▼
[ STANDBY ] ──(ARM 且加速度達標 / 或 go)──> [ ASCENT ] ──(過最高點且下降)──> [ DESCENT ] ──(高度與加速度穩定)──> [ GROUND ]

```

### 2-1. 各狀態轉換規則與防呆機制

為了避免單一筆感測器雜訊造成誤判，本系統在所有關鍵轉換條件上都加入了「連續確認計數（Debounce / Confirmation Samples）」機制：

1. **`STANDBY`（待機 / 武裝待命）**
* 開機後的預設狀態，此時允許透過終端機修改參數。


* 輸入 `arm` 指令後系統進入「已武裝（ARMED）」狀態，鎖定當下氣壓高度為 `0 m` 基準點，並鎖定參數修改功能。


* **轉換至 `ASCENT` 條件**：在已武裝狀態下，總加速度 $\ge \text{launch\_accel}$（預設 `25.0 m/s²`）連續達 `launch_samples`（預設 `3` 筆）；或於地面測試時手動輸入 `go` 指令。




2. **`ASCENT`（上升飛行段）**
* 系統會持續更新飛行過程中的**最大相對高度（`max_relative_alt_m`）**。


* **轉換至 `DESCENT` 條件（開傘判定）**：必須同時滿足以下兩項條件，且連續確認達 `apogee_samples`（預設 `3` 筆）：


1. 最高相對高度已超過最低安全門檻 `min_apogee_m`（預設 `60.0 m`），確保火箭確實有離架升空。


2. 目前高度已從最高點回落超過 `apogee_fall_m`（預設 `5.0 m`），確認已越過遠地點開始下墜。






3. **`DESCENT`（下降與開傘段）**
* 一旦由 `ASCENT` 進入 `DESCENT`，狀態機立即發送事件給 `TaskRecoveryController`，觸發開傘脈衝輸出（且全程只會觸發一次，由 `recoveryRequestLatched` 鎖存保護）。


* **轉換至 `GROUND` 條件**：相對高度回到起飛點誤差窗口 `land_window_m`（預設 `±3.0 m`）內，且總加速度穩定維持在 `land_accel_min ~ land_accel_max`（`7.8 ~ 11.8 m/s²`，即接近靜止的 $1g$ 重力）連續達 `land_stable_ms`（預設 `5000 ms`）。




4. **`GROUND`（已著陸）**
* 任務結束狀態，維持安全待命並繼續紀錄數據，直到人員前往回收並輸入 `safe` 解除武裝。




5. **`ERROR`（故障保護鎖定）**
* 在已武裝或飛行過程中，若發生**感測器數值無效（`SENSOR_INVALID`）**、**佇列樣本過期（`SAMPLE_STALE`）**或**感測器停更逾時（`SENSOR_TIMEOUT`）**，系統會立刻鎖定進入 `ERROR` 並自動解除武裝（`armed = false`），必須透過 `safe` 指令才能重新復歸。





---

## 3. 航電安全設計與保險機制

火箭回收系統涉及電子點火頭（e-match）或開傘致動器，韌體設計上採取了多層級的防護措施：

:::danger
**地面測試安全鐵則**：
在進行 `go` 模擬測試、參數調整或桌面驗證期間，**嚴禁連接任何火工品、電子點火頭或實彈開傘機構**！請務必改接 LED 或測試負載觀察觸發訊號。
:::

### 3-1. NPN 低電位觸發邏輯（Active-LOW）

開傘控制腳位 `RECOVERY_IGNITER_PIN`（`GPIO 13`）設計為驅動外部 NPN 電晶體開關，採用 **Active-LOW（低電位觸發）** 邏輯：

* **平時 / 開機 / 安全狀態**：`GPIO 13` 輸出 **`HIGH`**（電路不導通／關閉）。


* **開機瞬間第一行防護**：在 `setup()` 最開頭甚至還沒初始化 Serial 之前，程式就會第一時間將 `GPIO 13` 強制拉為 `HIGH`，防止 ESP32 剛通電時腳位浮接造成誤點火。


* **觸發開傘時**：僅在進入 `DESCENT` 時將 `GPIO 13` 拉低為 **`LOW`**，持續 `deploy_pulse_ms`（預設 `1000 ms`）後自動恢復為 `HIGH`。



### 3-2. 軟體武裝鎖與最高優先權 `safe` 指令

* **雙重確認武裝**：系統上電後預設為 `DISARMED`（未武裝），即使大力搖晃航電板也不會進入上升狀態；必須在感測器健康且新鮮的前提下輸入 `arm` 才能武裝。一旦武裝，所有參數立即鎖定，防止飛行中誤改設定。


* **緊急 `safe` 優先佇列**：當終端機輸入 `safe` 時，程式不僅會立刻在第一時間強制把 `GPIO 13` 拉回 `HIGH`，還會使用 `xQueueSendToFront` 將 `SAFE` 指令插隊到指令佇列最前方，並清空所有待執行的佇列事件。



### 3-3. 離架保險插銷感測（Liftoff Switch）

* `LIFTOFF_SWITCH_PIN`（`GPIO 17`）啟用內部上拉電阻（`INPUT_PULLUP`），並將狀態即時鏡像顯示於 `Liftoff LED`（`GPIO 16`）：


* **`LOW` (`0`)**：插銷在位（在架／插著保險）。


* **`HIGH` (`1`)**：插銷拔除（離開／拔銷）。




* **設計考量**：在本版本韌體中，離架插銷狀態僅寫入 CSV 與 Serial 作為飛後時間軸分析依據，**不參與 FSM 的起飛條件判斷**（起飛完全由 IMU 加速度決定），避免萬一插銷機構在發射架上卡住或微動開關故障，導致整趟飛行無法進入上升與開傘流程。



---

## 4. FreeRTOS 多任務架構與雙路資料紀錄

如果把「讀感測器、算狀態機、寫入 SD 卡」全部塞在傳統 Arduino 的 `loop()` 裡，當 SD 卡寫入需要花費數十毫秒時，整個程式就會卡住，導致漏讀感測器數據。因此本韌體採用 ESP32 內建的 **FreeRTOS 即時作業系統**，將工作拆分為 **5 個獨立任務（Tasks）**，並透過 **佇列（Queue）** 與 **互斥鎖（Mutex）** 安全地傳遞資料：

| 任務名稱 | 優先權 | 核心職責說明 |
| --- | --- | --- |
| **`TaskSensors`** | 4（最高） | 依照固定週期（預設 `100 ms` / 10Hz）精準讀取 BMP280 與 MPU6050，打包送入 `sensorQueue`。

 |
| **`TaskUpdateState`** | 3 | 接收感測器樣本、執行 EMA 高度濾波、檢查感測器健康度、運算 FSM 狀態機，並將紀錄送入 `logQueue`。

 |
| **`TaskRecoveryController`** | 3 | 平時處於休眠阻塞不佔用 CPU，一收到 `eventQueue` 的開傘事件立刻喚醒，精準控制 `GPIO 13` 輸出 `LOW` 脈衝。

 |
| **`TaskUpdateData`** | 2 | 從 `logQueue` 取出紀錄，批量寫入 SD 卡 `/flight_log.csv` 並同步輸出至 Serial；若 SD 卡異常則自動無縫降級為純 Serial 輸出。

 |
| **`TaskIndicator`** | 1（最低） | 控制 `Status LED`（`GPIO 4`）與蜂鳴器（`GPIO 14`），透過不同的閃爍頻率讓人員從外觀一眼辨識目前狀態（待機慢閃、武裝中速閃、上升快閃、故障極快爆閃）。

 |

### 雙路 CSV 紀錄格式

在 `ARMED` 狀態下，系統會以標準 CSV 格式同步寫入 SD 卡與序列埠，方便賽後直接匯入 Excel 或 Python 繪製飛行曲線：

```text
ms,state,armed,liftoff_pin,recovery_fired,bmp_valid,imu_valid,pressure_pa,absolute_alt_m,relative_alt_m,max_relative_alt_m,ax,ay,az,gx,gy,gz

```

---

## 5. 完整韌體操作與地面調參指令手冊

### 5-1. 硬體腳位總覽表

| 介面 / 功能 | ESP32 腳位 | 備註說明 |
| --- | --- | --- |
| **I2C SDA / SCL** | `GPIO 21` / `GPIO 22` | 連接 BMP280 (`0x76`) 與 MPU6050 (`0x68`)

 |
| **SPI SD CS** | `GPIO 5` | Micro SD 卡模組片選腳位（其餘接預設 SPI 腳位 `18/19/23`）

 |
| **Status LED** | `GPIO 4` | 系統狀態指示燈（依 FSM 狀態變換閃爍頻率）

 |
| **Liftoff LED** | `GPIO 16` | 離架開關狀態指示燈

 |
| **Liftoff Switch** | `GPIO 17` | `INPUT_PULLUP`；`HIGH`=拔銷，`LOW`=插銷

 |
| **Buzzer** | `GPIO 14` | 蜂鳴器（需透過 `set enable_buzzer 1` 開啟，預設關閉）

 |
| **Recovery Pin** | `GPIO 13` | **NPN 低電位觸發輸出**；平時 `HIGH`，開傘觸發時輸出 `LOW` 脈衝

 |

### 5-2. 序列埠控制指令

連線設定：**Baud Rate `115200**`、行尾 **`Newline`**（指令不區分大小寫）：

| 指令 | 功能說明 | 使用限制 |
| --- | --- | --- |
| `help` | 顯示所有可用指令列表

 | 隨時可用 |
| `status` | 檢視目前 FSM 狀態、感測器健康度、高度數據、開傘腳位電位與丟包計數

 | 隨時可用 |
| `get` | 列出目前所有 20 項可調參數的鍵名與數值

 | 隨時可用 |
| `set <key> <val>` | 修改指定參數並立即在記憶體中生效

 | **僅限未武裝（DISARMED）**

 |
| `save` | 將目前所有參數寫入 ESP32 NVS 快閃記憶體，斷電重開機後自動載入

 | 隨時可用 |
| `reset_cfg` | 將參數恢復為出廠預設值（需再執行 `save` 才會寫入 NVS）

 | **僅限未武裝（DISARMED）**

 |
| `arm` | 檢查感測器狀態後武裝飛控、鎖定 `0 m` 基準高度並開始雙路 CSV 紀錄

 | 需感測器正常且無 ERROR

 |
| `go` | **地面模擬專用**：手動模擬點火起飛（`STANDBY` $\rightarrow$ `ASCENT`）

 | 需已執行 `arm`

 |
| `safe` | **最高優先權安全指令**：立即解除武裝、強制 `GPIO 13` 恢復 `HIGH` 並重設為 `STANDBY`

 | 隨時可用 |

### 5-3. 常用調參變數與地面模擬測試流程

所有參數皆透過 ESP32 的 **NVS（Non-Volatile Storage）** 儲存，代表你在地面調好參數並輸入 `save` 後，即使拔掉電池重新上電，設定依然會保留，不需要每次都重新燒錄程式碼！

常用關鍵參數一覽（完整清單可輸入 `get` 查看）：

* `sea_level_hpa`（預設 `1013.25`）：當地海平面氣壓。


* `alt_alpha`（預設 `0.25`）：高度 EMA 濾波係數。


* `launch_accel`（預設 `25.0`）：起飛判定總加速度門檻（$\text{m/s}^2$）。


* `min_apogee_m`（預設 `60.0`）：允許觸發開傘的最低相對高度（$\text{m}$）。


* `apogee_fall_m`（預設 `5.0`）：過最高點後判定下降的落差距離（$\text{m}$）。


* `deploy_pulse_ms`（預設 `1000`）：NPN 開傘輸出拉低（`LOW`）的持續時間（$\text{ms}$）。



#### 地面桌面完整模擬演練步驟（請勿連接火工品！）

：

1. 輸入 `status` 確認 BMP280、MPU6050 皆顯示 `OK`。


2. 為了方便在室內測試開傘，先將最低開傘高度調低為 1 公尺並儲存：
```text
set min_apogee_m 1.0
set apogee_fall_m 0.5
save

```


3. 輸入 `arm` 武裝系統，觀察序列埠開始輸出 CSV 數據且 Status LED 變為中速閃爍。


4. 輸入 `go` 手動觸發進入 `ASCENT`（上升狀態）。


5. 將航電板穩定舉高超過 1 公尺，停留 1 秒後垂直放回桌面，觀察終端機是否印出 `[RECOVERY] DESCENT deploy triggered`，並確認 `GPIO 13` 輸出 `LOW` 持續 1 秒後自動恢復為 `HIGH`。


6. 測試完成後，輸入 `safe` 解除武裝，並記得將參數改回實際飛行設定（`reset_cfg` $\rightarrow$ `save`）！



---

## 掌握了感測器、濾波與完整飛控狀態機後，我們的航電系統已經具備獨立執行飛行任務的能力了，接下來讓我們進入系統整合與實測階段吧！

### 點擊左側側欄選擇章節

3-2. 地面站介面設計 $\rightarrow$ **3-3. 飛控狀態機（FSM）、安全機制與完整韌體架構** $\rightarrow$ 4-1. 整合測試與環境驗證

```

---

## 三、 第一份筆記的 3 個完整 `.ino` 程式碼與共用 `README.md`

> 提醒：正式飛行主程式 `avionics-small-1151.ino` 的開頭註解作者可更新為 `Authors : Wisteria / Carrot / Gemini / OpenAI-assisted revision`[cite: 2]。以下三支教學範例程式的作者皆已標註為 `Carrot`，並加入有限值檢查（`isfinite`）、安全防呆與統一註解風格[cite: 2, 4]。

### 1. `firmware/examples/01_i2c_scanner/01_i2c_scanner.ino`

```cpp
/*
 * Project : Small Avionics 1151 - Training Examples
 * File    : 01_i2c_scanner.ino
 * Authors : Carrot
 *
 * HARDWARE & USAGE NOTES:
 * - Scans the ESP32 I2C bus (SDA = GPIO 21, SCL = GPIO 22) every 5 seconds.
 * - Expected addresses: 0x68 (MPU6050) and 0x76 or 0x77 (BMP280).
 * - Open Serial Monitor at 115200 baud to view scan results.
 */

/* ============================================================================
 * 1. LIBRARIES & HARDWARE CONSTANTS
 * ========================================================================== */

#include <Arduino.h>
#include <Wire.h>

#define SERIAL_BAUD     115200
#define I2C_SDA_PIN     21
#define I2C_SCL_PIN     22
#define SCAN_INTERVAL_MS 5000

/* ============================================================================
 * 2. SETUP & LOOP
 * ========================================================================== */

void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(500);

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);

  Serial.println();
  Serial.println(F("=== Small Avionics 1151 - I2C Bus Scanner ==="));
  Serial.printf("I2C Pins -> SDA: GPIO %d, SCL: GPIO %d\n", I2C_SDA_PIN, I2C_SCL_PIN);
}

void loop() {
  uint8_t error = 0;
  uint8_t foundCount = 0;

  Serial.println(F("Scanning I2C bus (0x01 ~ 0x7E)..."));

  for (uint8_t address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    error = Wire.endTransmission();

    if (error == 0) {
      Serial.printf("  [FOUND] Device at address 0x%02X", address);
      if (address == 0x68) {
        Serial.print(F(" (Likely MPU6050)"));
      } else if (address == 0x76 || address == 0x77) {
        Serial.print(F(" (Likely BMP280)"));
      }
      Serial.println();
      foundCount++;
    } else if (error == 4) {
      Serial.printf("  [ERROR] Unknown bus error at address 0x%02X\n", address);
    }
  }

  if (foundCount == 0) {
    Serial.println(F("No I2C devices found! Check 3V3, GND, SDA, and SCL wiring."));
  } else {
    Serial.printf("Scan complete. Total devices found: %u\n", foundCount);
  }

  Serial.println();
  delay(SCAN_INTERVAL_MS);
}

```

### 2. `firmware/examples/02_sensor_ema_filter/02_sensor_ema_filter.ino`

```cpp
/*
 * Project : Small Avionics 1151 - Training Examples
 * File    : 02_sensor_ema_filter.ino
 * Authors : Carrot
 *
 * HARDWARE & USAGE NOTES:
 * - Reads BMP280 barometer and MPU6050 6-DoF IMU over I2C (GPIO 21 / 22).
 * - Applies two-stage filtering: hardware DLPF/oversampling + software EMA.
 * - Outputs data formatted for Arduino Serial Plotter at 115200 baud.
 */

/* ============================================================================
 * 1. LIBRARIES & HARDWARE CONSTANTS
 * ========================================================================== */

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_BMP280.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <math.h>

#define SERIAL_BAUD     115200
#define I2C_SDA_PIN     21
#define I2C_SCL_PIN     22
#define BMP280_ADDRESS  0x76    // Change to 0x77 if I2C scanner reports 0x77

/* ============================================================================
 * 2. FILTER & SAMPLING PARAMETERS
 * ========================================================================== */

constexpr float SEA_LEVEL_HPA   = 1013.25f; // Standard sea-level pressure (hPa)
constexpr float ALT_ALPHA       = 0.25f;    // EMA smoothing factor (0.01 ~ 1.0)
constexpr uint32_t SAMPLE_MS    = 100;      // 10 Hz sampling rate

/* ============================================================================
 * 3. GLOBAL OBJECTS & STATE
 * ========================================================================== */

Adafruit_BMP280 bmp;
Adafruit_MPU6050 mpu;

static float baseAltitudeM      = 0.0f;
static float filteredAltitudeM  = 0.0f;
static bool filterInitialized   = false;

/* ============================================================================
 * 4. HELPER FUNCTIONS
 * ========================================================================== */

static void fatalError(const char *msg) {
  Serial.print(F("[FATAL] "));
  Serial.println(msg);
  while (true) {
    delay(500);
  }
}

static float updateEmaFilter(float rawVal, float prevFiltered, float alpha, bool &isInit) {
  if (!isInit) {
    isInit = true;
    return rawVal;
  }
  return alpha * rawVal + (1.0f - alpha) * prevFiltered;
}

/* ============================================================================
 * 5. SETUP & LOOP
 * ========================================================================== */

void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(500);

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);

  if (!bmp.begin(BMP280_ADDRESS)) {
    fatalError("BMP280 not found! Check wiring or try address 0x77.");
  }

  // Stage 1 Filter (Hardware): BMP280 oversampling & internal IIR filter
  bmp.setSampling(Adafruit_BMP280::MODE_FORCED,
                  Adafruit_BMP280::SAMPLING_X2,
                  Adafruit_BMP280::SAMPLING_X16,
                  Adafruit_BMP280::FILTER_X4,
                  Adafruit_BMP280::STANDBY_MS_125);

  if (!mpu.begin()) {
    fatalError("MPU6050 not found! Check wiring or WHO_AM_I ID.");
  }

  // Stage 1 Filter (Hardware): MPU6050 21 Hz digital low-pass filter
  mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
  mpu.setGyroRange(MPU6050_RANGE_500_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

  // Capture initial ground reference altitude
  if (bmp.takeForcedMeasurement()) {
    const float initAlt = bmp.readAltitude(SEA_LEVEL_HPA);
    if (isfinite(initAlt)) {
      baseAltitudeM = initAlt;
      filteredAltitudeM = initAlt;
      filterInitialized = true;
    }
  }
}

void loop() {
  float rawAbsAltM = baseAltitudeM;

  if (bmp.takeForcedMeasurement()) {
    const float reading = bmp.readAltitude(SEA_LEVEL_HPA);
    if (isfinite(reading)) {
      rawAbsAltM = reading;
      // Stage 2 Filter (Software): Exponential Moving Average (EMA)
      filteredAltitudeM = updateEmaFilter(rawAbsAltM, filteredAltitudeM, ALT_ALPHA, filterInitialized);
    }
  }

  const float rawRelAltM      = rawAbsAltM - baseAltitudeM;
  const float filteredRelAltM = filteredAltitudeM - baseAltitudeM;

  sensors_event_t accel, gyro, temp;
  mpu.getEvent(&accel, &gyro, &temp);

  const float totalAccelMs2 = sqrtf(accel.acceleration.x * accel.acceleration.x +
                                    accel.acceleration.y * accel.acceleration.y +
                                    accel.acceleration.z * accel.acceleration.z);

  // Print labeled values compatible with Arduino Serial Plotter
  Serial.print(F("Raw_RelAlt_m:"));
  Serial.print(rawRelAltM, 3);
  Serial.print(F(",Filtered_RelAlt_m:"));
  Serial.print(filteredRelAltM, 3);
  Serial.print(F(",Total_Accel_ms2:"));
  Serial.println(totalAccelMs2, 2);

  delay(SAMPLE_MS);
}

```

### 3. `firmware/examples/03_desk_bench_simulator/03_desk_bench_simulator.ino`

```cpp
/*
 * Project : Small Avionics 1151 - Training Examples
 * File    : 03_desk_bench_simulator.ino
 * Authors : Carrot
 *
 * HARDWARE & USAGE NOTES:
 * - Benchtop avionics simulator using ESP32, MPU6050, and BMP280.
 * - Replaces physical buttons and SD card logging with Serial Monitor commands
 *   and [LOG_SIM] CSV output (115200 baud, Newline ending).
 * - SAFETY: Software exercise only; does NOT drive any recovery/pyro GPIO.
 */

/* ============================================================================
 * 1. LIBRARIES & HARDWARE CONSTANTS
 * ========================================================================== */

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_BMP280.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include <math.h>
#include <ctype.h>
#include <string.h>

#define SERIAL_BAUD     115200
#define I2C_SDA_PIN     21
#define I2C_SCL_PIN     22
#define BMP280_ADDRESS  0x76    // Change to 0x77 if I2C scanner reports 0x77

/* ============================================================================
 * 2. SIMULATION THRESHOLDS & TIMING
 * ========================================================================== */

constexpr float SEA_LEVEL_HPA       = 1013.25f;
constexpr float ALT_ALPHA           = 0.25f;    // EMA filter coefficient
constexpr uint32_t READ_INTERVAL_MS = 50;       // 20 Hz sensor read
constexpr uint32_t LOG_INTERVAL_MS  = 100;      // 10 Hz CSV log output

constexpr float LAUNCH_ACCEL_THRESH = 15.0f;    // Total accel threshold (m/s^2)
constexpr float REQ_MAX_ALT_M       = 60.0f;    // Minimum apogee height (m)
constexpr float APOGEE_FALL_M       = 5.0f;     // Drop from apogee to trigger descent (m)
constexpr float MIN_DEPLOY_ALT_M    = 40.0f;    // Minimum safe altitude for deploy event (m)

/* ============================================================================
 * 3. TYPES & GLOBAL STATE
 * ========================================================================== */

enum class BenchState : uint8_t {
  GROUND = 0,
  ASCENT = 1,
  DESCENT = 2
};

Adafruit_BMP280 bmp;
Adafruit_MPU6050 mpu;

static BenchState currentState = BenchState::GROUND;
static bool isArmed            = false;

static float baseAltM          = 0.0f;
static float filteredAltM      = 0.0f;
static float maxRelAltM        = 0.0f;
static bool altInitialized     = false;

static float ax = 0.0f, ay = 0.0f, az = 0.0f;
static float gx = 0.0f, gy = 0.0f, gz = 0.0f;

static uint32_t lastReadMs     = 0;
static uint32_t lastLogMs      = 0;

static char cmdBuffer[32];
static size_t cmdLen           = 0;

/* ============================================================================
 * 4. HELPER & LOGGING FUNCTIONS
 * ========================================================================== */

static const char *getStateName(BenchState s) {
  switch (s) {
    case BenchState::GROUND:  return "GROUND";
    case BenchState::ASCENT:  return "ASCENT";
    case BenchState::DESCENT: return "DESCENT";
    default:                  return "UNKNOWN";
  }
}

static void fatalError(const char *msg) {
  Serial.print(F("[ERROR] "));
  Serial.println(msg);
  while (true) {
    delay(1000);
  }
}

static void printHelp() {
  Serial.println();
  Serial.println(F("=== Bench Simulator Commands ==="));
  Serial.println(F("  help   : Show available commands"));
  Serial.println(F("  status : Show armed status, FSM state, and relative altitude"));
  Serial.println(F("  btn    : Toggle ARM / SAFE (simulates physical button press)"));
  Serial.println(F("  arm    : Arm system and start CSV serial logging"));
  Serial.println(F("  safe   : Disarm system and return to GROUND"));
  Serial.println(F("  go     : Simulate launch now (must be ARMED)"));
  Serial.println();
}

static void printStatus() {
  Serial.printf("armed=%s, state=%s, rel_alt=%.2f m, max_rel_alt=%.2f m\n",
                isArmed ? "YES" : "NO",
                getStateName(currentState),
                filteredAltM - baseAltM,
                maxRelAltM);
}

static void logCsvLine(const char *tag) {
  const float relAltM = filteredAltM - baseAltM;
  Serial.printf("[LOG_SIM] %lu,%s,%s,%s,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f\n",
                static_cast<unsigned long>(millis()),
                tag,
                getStateName(currentState),
                isArmed ? "ARMED" : "SAFE",
                filteredAltM,
                relAltM,
                ax, ay, az,
                gx, gy, gz);
}

/* ============================================================================
 * 5. SENSOR ACQUISITION & STATE MACHINE
 * ========================================================================== */

static void readSensors() {
  const float rawAlt = bmp.readAltitude(SEA_LEVEL_HPA);
  if (isfinite(rawAlt)) {
    if (!altInitialized) {
      filteredAltM = rawAlt;
      altInitialized = true;
    } else {
      filteredAltM = ALT_ALPHA * rawAlt + (1.0f - ALT_ALPHA) * filteredAltM;
    }
  }

  sensors_event_t a, g, temp;
  mpu.getEvent(&a, &g, &temp);
  ax = a.acceleration.x;
  ay = a.acceleration.y;
  az = a.acceleration.z;
  gx = g.gyro.x;
  gy = g.gyro.y;
  gz = g.gyro.z;
}

static void triggerLaunch() {
  if (!isArmed) {
    Serial.println(F("[GO] System is SAFE. Send 'arm' or 'btn' first."));
    return;
  }
  if (currentState != BenchState::GROUND) {
    Serial.println(F("[GO] Launch sequence already active."));
    return;
  }

  baseAltM = filteredAltM;
  maxRelAltM = 0.0f;
  currentState = BenchState::ASCENT;

  Serial.println(F("[EVENT] Launch detected/simulated -> ASCENT"));
  logCsvLine("EVT:LAUNCH");
}

static void updateStateMachine() {
  const float relAltM = filteredAltM - baseAltM;

  switch (currentState) {
    case BenchState::GROUND: {
      const float totalAccel = sqrtf(ax * ax + ay * ay + az * az);
      if (isArmed && totalAccel >= LAUNCH_ACCEL_THRESH) {
        triggerLaunch();
      }
      break;
    }

    case BenchState::ASCENT: {
      if (relAltM > maxRelAltM) {
        maxRelAltM = relAltM;
      }

      const bool highEnough = (maxRelAltM >= REQ_MAX_ALT_M);
      const bool falling    = (relAltM <= maxRelAltM - APOGEE_FALL_M);
      const bool stillHigh  = (relAltM >= MIN_DEPLOY_ALT_M);

      if (highEnough && falling && stillHigh) {
        currentState = BenchState::DESCENT;
        Serial.println(F("[EVENT] Descent/deploy condition detected -> DESCENT"));
        logCsvLine("EVT:DEPLOY");
      }
      break;
    }

    case BenchState::DESCENT:
    default:
      // Continue logging only; no physical actuator output in bench simulator.
      break;
  }
}

/* ============================================================================
 * 6. SERIAL COMMAND HANDLER
 * ========================================================================== */

static void setArmedState(bool armOn) {
  isArmed = armOn;
  if (isArmed) {
    baseAltM = filteredAltM;
    maxRelAltM = 0.0f;
    Serial.println(F("[EVENT] ARMED (reference altitude locked)"));
    logCsvLine("EVT:ARMED");
  } else {
    currentState = BenchState::GROUND;
    maxRelAltM = 0.0f;
    Serial.println(F("[EVENT] SAFE -> GROUND"));
    logCsvLine("EVT:SAFE");
  }
}

static void executeCommand(const char *cmd) {
  if (strcmp(cmd, "btn") == 0) {
    setArmedState(!isArmed);
  } else if (strcmp(cmd, "arm") == 0) {
    setArmedState(true);
  } else if (strcmp(cmd, "safe") == 0) {
    setArmedState(false);
  } else if (strcmp(cmd, "go") == 0) {
    triggerLaunch();
  } else if (strcmp(cmd, "status") == 0) {
    printStatus();
  } else if (strcmp(cmd, "help") == 0) {
    printHelp();
  } else if (cmd[0] != '\0') {
    Serial.println(F("[WARN] Unknown command. Type 'help'."));
  }
}

static void pollSerial() {
  while (Serial.available() > 0) {
    const char c = static_cast<char>(Serial.read());
    if (c == '\r') {
      continue;
    }
    if (c == '\n') {
      cmdBuffer[cmdLen] = '\0';
      executeCommand(cmdBuffer);
      cmdLen = 0;
    } else if (cmdLen < sizeof(cmdBuffer) - 1) {
      cmdBuffer[cmdLen++] = static_cast<char>(tolower(static_cast<unsigned char>(c)));
    } else {
      cmdLen = 0;
      Serial.println(F("[WARN] Command too long; discarded."));
    }
  }
}

/* ============================================================================
 * 7. SETUP & LOOP
 * ========================================================================== */

void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(500);

  Serial.println();
  Serial.println(F("=== Small Avionics 1151 - Bench Simulator ==="));
  Serial.println(F("SD card logging replaced by Serial [LOG_SIM] output."));

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);

  if (!bmp.begin(BMP280_ADDRESS)) {
    fatalError("BMP280 not found! Check wiring or try 0x77.");
  }

  bmp.setSampling(Adafruit_BMP280::MODE_NORMAL,
                  Adafruit_BMP280::SAMPLING_X2,
                  Adafruit_BMP280::SAMPLING_X16,
                  Adafruit_BMP280::FILTER_X16,
                  Adafruit_BMP280::STANDBY_MS_500);

  if (!mpu.begin()) {
    fatalError("MPU6050 not found! Check wiring.");
  }

  mpu.setAccelerometerRange(MPU6050_RANGE_8_G);
  mpu.setGyroRange(MPU6050_RANGE_500_DEG);
  mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);

  readSensors();
  baseAltM = filteredAltM;

  Serial.println(F("[LOG_SIM] time_ms,tag,state,armed,alt_m,rel_alt_m,ax,ay,az,gx,gy,gz"));
  printHelp();
  printStatus();
}

void loop() {
  pollSerial();

  const uint32_t now = millis();
  if (now - lastReadMs >= READ_INTERVAL_MS) {
    lastReadMs = now;
    readSensors();
    updateStateMachine();
  }

  if (isArmed && (now - lastLogMs >= LOG_INTERVAL_MS)) {
    lastLogMs = now;
    logCsvLine("DATA");
  }
}

```

### 4. 共用說明文件：`firmware/examples/README.md`

```markdown
# avionics-small-1151 / firmware / examples

### 1. Summary
`examples` 存放 Small Avionics 1151 航電教學（章節 `2-3`）所使用的循序漸進式練習韌體，幫助新進成員在進入完整 FreeRTOS 飛行韌體前，先掌握 ESP32 I2C 連線除錯、感測器數位濾波與基礎狀態機邏輯[cite: 2, 4]。

---

### 2. Example Sketches Overview

| 資料夾 / 檔案名稱 | 教學目的 | 對應檢視工具 |
| :--- | :--- | :--- |
| **`01_i2c_scanner/01_i2c_scanner.ino`** | 掃描 ESP32 I2C 匯流排（`GPIO 21` / `GPIO 22`），確認 MPU6050（`0x68`）與 BMP280（`0x76` 或 `0x77`）是否正常連線[cite: 4]。 | Serial Monitor (`115200`) |
| **`02_sensor_ema_filter/02_sensor_ema_filter.ino`** | 示範 BMP280 氣壓高度與 MPU6050 總加速度讀取，並比較「原始高度」與「硬體低通 + 軟體 EMA 濾波後高度」的平滑效果[cite: 2]。 | Serial Plotter (`115200`) |
| **`03_desk_bench_simulator/03_desk_bench_simulator.ino`** | 輕量級桌面航電模擬器，使用 Serial 指令（`arm`、`go`、`safe`、`status`）演練狀態轉換與 CSV 數據輸出（不驅動實體開傘腳位）[cite: 4]。 | Serial Monitor (`115200`, `Newline`) |

---

### 3. Hardware & IDE Requirements
- **開發板設定**：Arduino IDE 安裝 `esp32` 套件，板型選擇 **`ESP32 Dev Module`**[cite: 1, 4]。
- **必要程式庫**：`Adafruit MPU6050`、`Adafruit BMP280 Library`、`Adafruit Unified Sensor`[cite: 1, 4]。
- **共用 I2C 接線**：
  - `3V3` $\rightarrow$ MPU6050 `VCC` & BMP280 `VCC`[cite: 4]
  - `GND` $\rightarrow$ MPU6050 `GND` & BMP280 `GND`[cite: 4]
  - `GPIO 21` $\rightarrow$ MPU6050 `SDA` & BMP280 `SDA`[cite: 4]
  - `GPIO 22` $\rightarrow$ MPU6050 `SCL` & BMP280 `SCL`[cite: 4]
- **序列埠設定**：Baud Rate `115200`，Line Ending 設為 **`Newline`**[cite: 1, 4]。

```

---

## 四、 建議的 GitHub Repository 整體架構

Arduino IDE 規定每個 `.ino` 檔案必須放在**與檔名完全相同的資料夾**內才能直接雙擊開啟編譯。結合你原本的 `avionics-small-1151` 專案結構，建議規劃如下：

```text
avionics-small-1151/
├─ README.md                                  # 專案總覽、硬體規格與 HackMD 書本連結
├─ docs/                                      # (選用) 存放 HackMD 教學備份或接線圖/原理圖
│  ├─ 2-3_sensor_and_filter.md                # 第一份教學文件備份
│  └─ 3-3_fsm_safety_and_firmware.md          # 第二份教學文件備份
├─ hardware/                                  # (選用) KiCad 原理圖、PCB 或洞洞板配置圖
└─ firmware/
   ├─ avionics-small-1151/                    # 【正式飛行與地面調參主韌體】(對應教學 3-3)
   │  ├─ avionics-small-1151.ino              # Wisteria + Carrot 完整 FreeRTOS 飛行程式
   │  └─ README.md                            # 正式韌體架構、腳位表、NVS 調參與安全手冊
   └─ examples/                               # 【新生訓練循序漸進範例】(對應教學 2-3)
      ├─ README.md                            # 三支範例程式的共用使用說明與接線指南
      ├─ 01_i2c_scanner/
      │  └─ 01_i2c_scanner.ino                # 步驟 1：I2C 位址掃描除錯
      ├─ 02_sensor_ema_filter/
      │  └─ 02_sensor_ema_filter.ino          # 步驟 2：感測器讀取與雙重濾波繪圖
      └─ 03_desk_bench_simulator/
         └─ 03_desk_bench_simulator.ino       # 步驟 3：單執行緒桌面狀態機模擬練習

```

這樣設計有三個好處：

1. **Arduino IDE 零阻力開啟**：不論新生點開 `examples/01_i2c_scanner/` 還是學長姐開啟 `firmware/avionics-small-1151/`，資料夾名稱與 `.ino` 名稱完全一致，不會跳出「必須建立同名資料夾」的提示。
2. **教學與實戰分離**：新手不會一開始就被 FreeRTOS 的 Queue、Mutex、NVS 嚇到，而是照著 `01` $\rightarrow$ `02` $\rightarrow$ `03` 練完後，再無痛銜接到正式飛行版 `avionics-small-1151.ino`。


3. **安全邊界明確**：`examples/` 裡的程式完全沒有定義 `GPIO 13` 開傘輸出，新手在桌上做實驗時從根源杜絕誤觸發風險；只有正式版 `avionics-small-1151/` 具備完整的武裝鎖與 NPN 低電位開傘控制。
