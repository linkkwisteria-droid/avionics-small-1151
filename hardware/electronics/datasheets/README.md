# avionics-small-1151/hardware/electronics/datasheets

## Overview
電路元件的規格書。只收錄**原廠官方**文件；模組商、賣場自製的說明不收，模組上的晶片改以晶片原廠規格書為準。

**Notes**
- 命名規則：`型號_廠商.pdf`，全小寫，以 `-` 連字。
- 新增檔案時，同步更新 [2. Index](#2-index)，記錄版本與來源。
- 沒有官方規格書的模組（例如賣場模組），把關鍵規格整理在 [3. Module Notes](#3-module-notes)，不要放賣場圖片或網頁截圖。

## Links
- [Espressif 文件中心](https://www.espressif.com/en/support/documents/technical-documents)
- [Bosch Sensortec BMP280](https://www.bosch-sensortec.com/products/environmental-sensors/pressure-sensors/bmp280/)
- [TDK InvenSense MPU-6050](https://invensense.tdk.com/products/motion-tracking/6-axis/mpu-6050/)
- [安信可文件中心](https://docs.ai-thinker.com/)
- [Infineon IRLZ44N](https://www.infineon.com/part/IRLZ44N)

## Contents
1. [File Structure](#1-file-structure)
2. [Index](#2-index)
3. [Module Notes](#3-module-notes)
4. [Missing](#4-missing)

---

## 1. File Structure
```text
datasheets
├─esp32_espressif.pdf                               # ESP32 系列晶片規格書
├─esp32-technical-reference-manual_espressif.pdf    # ESP32 技術參考手冊
├─esp32-s_ai-thinker.pdf                            # ESP32-S 模組規格書（NodeMCU-32S 上的模組）
├─nodemcu-32s_ai-thinker.pdf                        # NodeMCU-32S 開發板規格書
├─bmp280_bosch.pdf                                  # BMP280 氣壓計
├─mpu-6000-mpu-6050_invensense.pdf                  # MPU-6000 / MPU-6050 產品規格
├─mpu-6000-mpu-6050-register-map_invensense.pdf     # MPU-6000 / MPU-6050 暫存器對照表
├─irlz44npbf_infineon.pdf                           # IRLZ44N 點火驅動 N-MOSFET
└─README.md
```

## 2. Index

| File | Ref | Part | Manufacturer | Version |
| :--- | :--- | :--- | :--- | :--- |
| `esp32_espressif.pdf` | U1 | ESP32 Series | Espressif | v5.3 |
| `esp32-technical-reference-manual_espressif.pdf` | U1 | ESP32 Series | Espressif | v5.9 |
| `esp32-s_ai-thinker.pdf` | U1 | ESP32-S | Ai-Thinker | V1（2019） |
| `nodemcu-32s_ai-thinker.pdf` | U1 | NodeMCU-32S | Ai-Thinker | V2.0（2021-12-25） |
| `bmp280_bosch.pdf` | U2 | BMP280 | Bosch Sensortec | BST-BMP280-DS001 |
| `mpu-6000-mpu-6050_invensense.pdf` | U5 | MPU-6000 / MPU-6050 | InvenSense（TDK） | PS-MPU-6000A-00 Rev 3.4 |
| `mpu-6000-mpu-6050-register-map_invensense.pdf` | U5 | MPU-6000 / MPU-6050 | InvenSense（TDK） | RM-MPU-6000A-00 Rev 4.2 |
| `irlz44npbf_infineon.pdf` | Q2 | IRLZ44NPbF | Infineon（原 International Rectifier） | PD-94831（2003-11-11） |

**Q2 重點**（IRLZ44NPbF 規格書）：V<sub>DSS</sub> 55 V；V<sub>GS(th)</sub> 1.0–2.0 V；R<sub>DS(on)</sub> 最大 22 mΩ @ 10 V、25 mΩ @ 5 V、35 mΩ @ 4 V；V<sub>GS</sub> 最大 ±16 V；腳位 1 = G、2 = D、3 = S（TO-220AB）。表格只規定到 V<sub>GS</sub> = 4 V，IO32 只輸出 3.3 V，3.3 V 時的導通要看 Fig. 1、Fig. 3 的典型曲線，並以實測確認 e-match 電流下的壓降。

## 3. Module Notes

### U3：Mini560 DC-DC 降壓模組（無官方規格書）
資料來源：賣場商品圖，**待以實物量測確認**。

| Item | Value |
| :--- | :--- |
| 尺寸 | 30 × 18 mm（焊盤間距 26 mm） |
| 腳位 | IN+、IN−、OUT+、OUT−，各為 2 孔並排，孔距 2.54 mm |
| 輸出 | 依版本固定電壓，**本專案必須用 5V 版**（3.3V 版外觀相同，接上後 NodeMCU 的 LDO 掉壓、ESP32 開不了機）；賣場標示最大 5A |
| EN | 預設開啟；高電位開啟、低電位關閉 |
| 電源指示燈 | 預設不亮，需短接板上焊點 |
| 主控晶片 | 印字已磨除，無法查證 |
| IN− / OUT− 是否共地 | **是**（2026-12-08 以電錶導通檔實測） |

### BT1：LiPo 303040 ×2 疊（無規格書）
型號 303040：厚 3.0 mm × 寬 30 mm × 長 40 mm，兩顆疊起來厚 6 mm，四隻腳（A+、A−、B+、B−）。電池印字：`3.7V 300mAh 1.11Wh`（批號 I22H）。放電倍率與保護板數值為同級電池常見值，**非實測**。

| Item | Value |
| :--- | :--- |
| 標稱電壓 | 3.7V（滿電 4.2V），兩顆串聯為 7.4V（滿電 8.4V） |
| 容量 | 300 mAh／1.11 Wh（每顆）；2S 合計 300 mAh、2.22 Wh |
| 充電電流 | ≤ 1C = 300 mA（TP4056 預設 1 A 太大，見 [electronics §6](../README.md#6-charging)） |
| 放電倍率 | 未標示；同級電池常見 1C–2C 連續（300–600 mA） |
| 保護板（BMS） | 常見過電流保護約 2–3A，放電截止約 3.0V |
| 續航（估計） | 航電約 1 W（WiFi＋SD），約 1.5–2 h，待實測 |
| 注意 | e-match 點火瞬間約 1–2 A（3–7C），可能觸發保護板斷電，須實測 |

### BZ1：5V 主動式蜂鳴器（無型號）
常見對應型號為 TMB12A05，以下為其典型值，**以實物量測為準**。

| Item | Value |
| :--- | :--- |
| 額定電壓 | 5V DC（可工作範圍約 3–8V，依廠商不同） |
| 電流 | ≤ 30 mA |
| 頻率 | 約 2.4–2.7 kHz |
| 尺寸 | Ø12 × 9.5 mm |
| 腳距 | TMB12A05 約 7.6 mm（3 格）；實物待量測 |

## 4. Missing

| Ref | Part | 需要的文件 | 用途 |
| :--- | :--- | :--- | :--- |
| U4 | MicroSD 模組上的晶片 | 穩壓 IC 與電位轉換 IC 的規格書 | 確認 5V 供電與 3.3V 訊號 |
| J2 | Molex 2.54 mm 4P | 接頭規格書 | 額定電流、線徑 |
