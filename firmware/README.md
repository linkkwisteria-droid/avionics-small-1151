# avionics-small-1151/firmware

## Overview
ESP32（NodeMCU-32S）機上韌體，負責讀取感測器、記錄飛行數據至 MicroSD，並依飛行狀態控制點火開傘。Sketch 位於 `avionics/`，從 `avionics/avionics.ino` 開啟。

**Notes**
- 韌體尚在重寫中，本資料夾目前僅有此 README。
- Arduino 規定 sketch 資料夾名稱須與 `.ino` 檔名相同，請勿單獨改名。
- 函式庫不放入 repo，依 [3. Dependencies](#3-dependencies) 安裝；版本以 `sketch.yaml` 鎖定。
- 腳位定義以 [hardware/electronics](../hardware/electronics/README.md#3-pin-assignment) 為準，修改電路時須同步更新 `config.h`。
- 點火為 **Active-High**：`RECOVERY`（GPIO13）輸出 HIGH 時點火，開機時須先設為 LOW。

## Links
- [Arduino IDE 下載](https://www.arduino.cc/en/software)
- [Arduino CLI](https://arduino.github.io/arduino-cli/)
- [Arduino ESP32 core](https://github.com/espressif/arduino-esp32)

## Contents
1. [File Structure](#1-file-structure)
2. [Build & Upload](#2-build--upload)
3. [Dependencies](#3-dependencies)

---

## 1. File Structure
```text
firmware
├─avionics                      # Arduino sketch（規劃中）
│  ├─avionics.ino               # 主程式，從此開啟
│  ├─sketch.yaml                # Arduino CLI profile，鎖定 core 與函式庫版本
│  ├─config.h                   # 腳位、門檻值等可調參數
│  └─*.h / *.cpp                # 依功能拆分：sensors、logger、recovery、fsm…
└─README.md
```

## 2. Build & Upload
<待韌體完成後補上 Arduino IDE 與 Arduino CLI 的編譯、燒錄步驟>

## 3. Dependencies

| Item | Version | Note |
| :--- | :--- | :--- |
| Arduino ESP32 core | <待定> | 開發板選 `NodeMCU-32S` |
| Adafruit BMP280 Library | <待定> | BMP280 氣壓計 |
| Adafruit MPU6050 | <待定> | MPU6050 IMU |
| Adafruit Unified Sensor | <待定> | 上兩者的相依函式庫 |
| Adafruit BusIO | <待定> | 上兩者的相依函式庫 |
| SD | — | 內建於 ESP32 core，免安裝 |
