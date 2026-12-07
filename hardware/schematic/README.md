# avionics-small-1151/hardware/schematic

## Overview
航電電路原理圖，分為 **Battery Module**（電源模組）、**HATCH BOARD**（艙門板）與 **MAIN BOARD**（主板）三部分，兩塊板皆以洞洞板製作。KiCad 專案位於 `kicad/`，從 `schematic.kicad_pro` 開啟；匯出的圖檔位於 `exports/`。

**Notes**
- 使用 KiCad 10.0 編輯，舊版 KiCad 無法開啟。
- 本專案僅繪製原理圖，不包含 PCB 與 Footprint。
- 原理圖使用的所有符號（含電源符號）皆存放於專案符號庫 `schematic-lib.kicad_sym`，不依賴任何外部或全域符號庫；新增符號時請一併存入此庫。
- 修改原理圖後，須重新匯出 PDF / SVG 至 `exports/`，確保與原始檔一致。
- 回收點火為 **Active-Low**：`RECOVERY` 為 LOW 時 Q1 導通，觸發 e-match。
- 點火保險為離架插銷 SW2：插銷插入時 `HATCH_LIFTOFF` 為 LOW，拔出（離架）後由 R4 上拉為 HIGH。

## Links
- [KiCad 下載](https://www.kicad.org/download/)

## Contents
1. [File Structure](#1-file-structure)
2. [Circuit Overview](#2-circuit-overview)
3. [Pin Assignment](#3-pin-assignment)
4. [Symbol Library](#4-symbol-library)

---

## 1. File Structure
```text
schematic
├─kicad                         # KiCad 專案
│  ├─schematic.kicad_pro        # 專案檔，從此開啟
│  ├─schematic.kicad_sch        # 原理圖
│  ├─schematic-lib.kicad_sym    # 專案符號庫
│  └─sym-lib-table              # 專案符號庫設定
├─exports                       # 匯出圖檔
│  ├─schematic.pdf
│  ├─schematic.svg
│  ├─schematic.dxf
│  └─schematic.ps
└─README.md
```

## 2. Circuit Overview

### Battery Module
| Ref | Value | Description |
| :--- | :--- | :--- |
| BT1, BT2 | LiPo_304040_BMS | 1S 鋰電池（含 BMS），經 J3 串聯為 2S（7.4V） |
| J3 | Battery_Balance | 電池串聯接頭，拔開即斷電 |
| J2 | Battery_2S | 2S 電池接頭 |
| U3 | DC-DC_5V | 5V 降壓模組 |
| J4 | JST_SM_F | 5V 輸出接頭（母），接至艙門板 J5 |

### HATCH BOARD
| Ref | Value | Description |
| :--- | :--- | :--- |
| J5 | JST_SM_M | 5V 輸入接頭（公），可拔下 |
| SW1 | SW_SPST | 主電源開關 |
| SW2 | Liftoff_Pin | 離架插銷，兼作點火保險；中間腳接 MCU，兩側接 GND |
| D1 | LED_Red | 離架指示燈 |
| D2 | LED_Green | 狀態指示燈 |

### MAIN BOARD
| Ref | Value | Description |
| :--- | :--- | :--- |
| U1 | NodeMCU-32S | 主控制器（ESP32），5V 輸入，板載 LDO 輸出 3.3V |
| U2 | GY-BMP280 | 氣壓計，I2C |
| U5 | GY-521_MPU6050 | 六軸 IMU，I2C |
| U4 | MicroSD_Card_Module | 飛行資料記錄，SPI，5V 供電 |
| BZ1 | Buzzer | 蜂鳴器 |
| Q1 | S8550 | PNP 點火驅動，射極接 +3.3V |
| R3 / R5 | 320 / 10k | Q1 基極電阻 / 基極上拉（開機時保持關閉） |
| J1 | E-Match | e-match 接頭 |
| R1, R2 | 220 | D1、D2 限流電阻 |
| R4 | 10k | `HATCH_LIFTOFF` 上拉電阻 |

## 3. Pin Assignment

| ESP32 GPIO | Signal | Connected To |
| :--- | :--- | :--- |
| GPIO21 | `I2C_SDA` | U2、U5 |
| GPIO22 | `I2C_SCL` | U2、U5 |
| GPIO23 | `SPI_MOSI` | U4 |
| GPIO19 | `SPI_MISO` | U4 |
| GPIO18 | `SPI_SCK` | U4 |
| GPIO5 | `SPI_CS` | U4 |
| GPIO13 | `RECOVERY` | R3 → Q1 基極，LOW 點火 |
| GPIO14 | `BUZZER` | BZ1 |
| GPIO16 | `HATCH_LED_LIFTOFF` | R1 → D1（紅） |
| GPIO4 | `HATCH_LED_STATUS` | R2 → D2（綠） |
| GPIO17 | `HATCH_LIFTOFF` | SW2 中間腳，R4 上拉 |

## 4. Symbol Library

`schematic-lib.kicad_sym` 收錄原理圖使用的全部符號。

| Symbol | Ref | Description |
| :--- | :--- | :--- |
| `NodeMCU-32S` | U | ESP32 開發板，38 pin |
| `GY-BMP280` | U | BMP280 氣壓感測模組 |
| `GY-521_MPU6050` | U | MPU6050 六軸 IMU 模組 |
| `MicroSD_Card_Module` | U | MicroSD 卡模組，腳位 1–6：GND、VCC、MISO、MOSI、SCK、CS |
| `DC-DC_Module` | U | DC-DC 模組，腳位 1–4：IN+、IN−、OUT+、OUT− |
| `PNP_8550` | Q | S8550 PNP 電晶體，TO-92，腳位 1=E、2=B、3=C |
| `Pull_Pin` | SW | 離架插銷，腳位 1=GND、2=SIG、3=GND |
| `Conn_01x02` | J | 通用雙腳位接頭（+、−） |
| `Conn_01x02_JST-SM` | J | JST SM 雙腳位線對線接頭 |
| `R`、`LED`、`Buzzer`、`Battery_Cell`、`SW_SPST` | — | 取自 KiCad 標準庫 |
| `+3.3V`、`+5V`、`GND` | #PWR | 電源符號 |
