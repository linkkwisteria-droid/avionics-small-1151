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

## 3. Module Notes

### U3：Mini560 DC-DC 降壓模組（無官方規格書）
資料來源：賣場商品圖，**待以實物量測確認**。

| Item | Value |
| :--- | :--- |
| 尺寸 | 30 × 18 mm（焊盤間距 26 mm） |
| 腳位 | IN+、IN−、OUT+、OUT−，各為 2 孔並排，孔距 2.54 mm |
| 輸出 | 依版本固定電壓（本專案使用 5V），賣場標示最大 5A |
| EN | 預設開啟；高電位開啟、低電位關閉 |
| 電源指示燈 | 預設不亮，需短接板上焊點 |
| 主控晶片 | 印字已磨除，無法查證 |
| IN− / OUT− 是否共地 | **是**（2026-12-08 以電錶導通檔實測） |

### BT1、BT2：LiPo 304040（來源不明，無規格書）
`304040` 為尺寸命名：厚 3.0 mm × 寬 40 mm × 長 40 mm。以下為同尺寸級距電池的常見值，**非實測**。

| Item | Value |
| :--- | :--- |
| 標稱電壓 | 3.7V（滿電 4.2V），兩顆串聯為 7.4V（滿電 8.4V） |
| 容量 | 300 mAh（電池印字） |
| 放電倍率 | 未標示；同級電池常見 1C–2C 連續，約 0.3–0.6A |
| 保護板（BMS） | 常見過電流保護約 2–3A，放電截止約 3.0V |
| 注意 | e-match 點火瞬間約 1A 以上，可能觸發保護板斷電，須實測 |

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
| Q2 | 點火 MOSFET | 選定型號後的規格書 | 確認 Vgs(th)、Rds(on)、電流 |
| J2、J7 | XT30 | AMASS 規格書 | 額定電流 |
| J3、J8 | JST-SYP | 接頭規格 | 額定電流 |
