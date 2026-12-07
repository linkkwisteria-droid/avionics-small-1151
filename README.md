# avionics-small-1151

| Item | Description |
| :--- | :--- |
| **Project** | 115-1 小火箭公版航電 |
| **Author** | 航電組 |
| **Built Date** | 2026-10-01 |
| **Summary** | 115 學年第 1 學期小火箭公版航電，負責收集飛行數據與點火開傘回收。 |

## Overview
本 repo 為 115-1 小火箭公版航電的設計資料。公版航電製作一套、由各隊輪流使用，主要目的是作為範例，供其他人學習航電設計流程。

- **任務**：記錄飛行期間的氣壓高度與姿態數據，並於適當時機點燃 e-match 開傘回收。
- **電路**：以 ESP32（NodeMCU-32S）為主控，搭配 BMP280 氣壓計、MPU6050 IMU 與 MicroSD 卡模組；2S 鋰電池經 5V 降壓模組供電；以離架插銷作為點火保險。詳見 [hardware/schematic](hardware/schematic/README.md)。
- **機構**：3D 列印航電艙與鑽孔治具，使用 SolidWorks 2018 設計，適用外徑 56 mm 箭身。詳見 [hardware/bay](hardware/bay/README.md)。
- **文件**：README 撰寫規範見 [docs/readme-template.md](docs/readme-template.md)。

## Links
- [Google Drive 共用資料夾](https://drive.google.com/drive/folders/1i1A2Rts9URNgJG4tcfv40mQdXq0eDGfq?usp=drive_link)：專案相關資料。

## Contents
1. [File Structure](#1-file-structure)
2. [System Overview](#2-system-overview)
3. [Contributors](#3-contributors)

---

## 1. File Structure
```text
avionics-small-1151
├─docs                          # 專案文件
│  ├─readme-template.md         # README 格式範本
│  └─system-block-diagram.drawio  # 系統方塊圖（draw.io）
└─hardware                      # 硬體設計
   ├─bay                        # 航電艙機構，見 hardware/bay/README.md
   │  ├─solidworks              # SolidWorks 2018 原始檔
   │  └─3d-print                # 3D 列印檔
   └─schematic                  # 電路原理圖，見 hardware/schematic/README.md
      ├─kicad                   # KiCad 10.0 專案
      └─exports                 # 匯出圖檔
```

## 2. System Overview
系統方塊圖原始檔：[docs/system-block-diagram.drawio](docs/system-block-diagram.drawio)，可用 [draw.io](https://app.diagrams.net/) 開啟編輯。

```mermaid
flowchart LR
    subgraph PWR["Battery Module"]
        BAT["2S LiPo<br/>BT1 + BT2"] --> U3["U3 5V 降壓模組"]
    end
    subgraph HATCH["HATCH BOARD"]
        SW1["SW1 電源開關"]
        SW2["SW2 離架插銷<br/>（點火保險）"]
        D1["D1 離架 LED"]
        D2["D2 狀態 LED"]
    end
    subgraph MAIN["MAIN BOARD"]
        U1["U1 NodeMCU-32S<br/>ESP32"]
        U2["U2 BMP280<br/>氣壓計"]
        U5["U5 MPU6050<br/>IMU"]
        U4["U4 MicroSD"]
        BZ1["BZ1 蜂鳴器"]
        Q1["Q1 S8550<br/>點火驅動"]
        J1["J1 E-Match"]
    end
    U3 -- "5V（J4/J5）" --> SW1 -- 5V --> U1
    U2 <-- I2C --> U1
    U5 <-- I2C --> U1
    U1 <-- SPI --> U4
    U1 -- GPIO14 --> BZ1
    U1 -- "GPIO13 RECOVERY" --> Q1 --> J1
    SW2 -- GPIO17 --> U1
    U1 -- GPIO16 --> D1
    U1 -- GPIO4 --> D2
```

## 3. Contributors
| No. | Name | Email |
| :-: | :--- | :--- |
| 01 | 林冠宏 | [linkk.wisteria@gmail.com](mailto:linkk.wisteria@gmail.com) |
