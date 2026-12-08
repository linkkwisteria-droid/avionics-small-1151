# avionics-small-1151

| Item | Description |
| :--- | :--- |
| **Project** | 115-1 小火箭公版航電 |
| **Author** | 航電組 |
| **Built Date** | 2026-10-01 |
| **Summary** | 115 學年第 1 學期小火箭公版航電，負責收集飛行數據與點火開傘回收。 |

## Overview
本 repo 為 115-1 小火箭公版航電的完整設計資料。公版航電製作一套、由各隊輪流使用，同時作為範例，供其他人從零學習航電設計流程。本 repo 公開後以封存為主，不接受外部 push 或 PR。

- **任務**：記錄飛行期間的氣壓高度與姿態數據，並於適當時機點燃 e-match 開傘回收。
- **電路**：以 ESP32（NodeMCU-32S）為主控，搭配 BMP280 氣壓計、MPU6050 IMU 與 MicroSD 卡模組；2S 鋰電池經 5V 降壓模組供電，點火電路由電池直接驅動；以離架插銷作為點火保險。詳見 [hardware/electronics](hardware/electronics/README.md)。
- **機構**：3D 列印航電艙與鑽孔治具，使用 SolidWorks 2018 設計，適用外徑 56 mm 箭身。詳見 [hardware/bay](hardware/bay/README.md)。
- **韌體**：ESP32 機上程式，見 [firmware](firmware/README.md)。
- **地面站**：讀取、繪製飛行 / 測試 / 模擬數據，見 [ground-station](ground-station/README.md)。
- **模擬**：OpenRocket 火箭模型與馬達推力曲線，見 [simulation](simulation/README.md)。
- **數據**：飛行、測試與模擬數據 CSV，見 [data](data/README.md)。
- **文件**：教學、開發日誌與 README 規範，見 [docs](#3-documents)。

## Links
- [Google Drive 共用資料夾](https://drive.google.com/drive/folders/1i1A2Rts9URNgJG4tcfv40mQdXq0eDGfq?usp=drive_link)：專案相關資料。

## Contents
1. [File Structure](#1-file-structure)
2. [System Overview](#2-system-overview)
3. [Documents](#3-documents)
4. [Contributors](#4-contributors)

---

## 1. File Structure
```text
avionics-small-1151
├─docs                          # 給人讀的文件
│  ├─tutorial                   # 從 0 基礎開始的完整教學，見 docs/tutorial/README.md
│  ├─devlog                     # 開發日誌，見 docs/devlog/README.md
│  ├─diagrams                   # 圖片原始檔（draw.io 等）
│  └─readme-template.md         # README 格式範本
├─hardware                      # 硬體設計
│  ├─electronics                # 原理圖與洞洞板接線圖（KiCad 10.0），見 hardware/electronics/README.md
│  └─bay                        # 航電艙機構（SolidWorks 2018），見 hardware/bay/README.md
├─firmware                      # ESP32 機上韌體，見 firmware/README.md
├─ground-station                # 地面站程式，見 ground-station/README.md
├─simulation                    # OpenRocket 模型與馬達檔，見 simulation/README.md
├─tools                         # 開發輔助工具
│  └─perfboard                  # 洞洞板佈線編輯器，見 tools/perfboard/README.md
└─data                          # 飛行 / 測試 / 模擬數據 CSV，見 data/README.md
```

## 2. System Overview
系統方塊圖原始檔：[docs/diagrams/system-block-diagram.drawio](docs/diagrams/system-block-diagram.drawio)，可用 [draw.io](https://app.diagrams.net/) 開啟編輯；預覽圖：[system-block-diagram.svg](docs/diagrams/system-block-diagram.svg)。

```mermaid
flowchart LR
    subgraph PWR["Battery Module"]
        BAT["BT1 + BT2<br/>1S LiPo ×2（內建 PCM）"]
        U3["U3 Mini560<br/>5V 降壓"]
        BAT -- 2S --> U3
    end
    subgraph HATCH["HATCH BOARD"]
        SW1["SW1 電源開關<br/>（串在兩顆電芯之間）"]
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
        Q2["Q2 IRLU8721<br/>點火驅動"]
        VS["R3/R6 電壓偵測"]
        J1["J1 E-Match"]
    end
    BAT -- "J5 ↔ J7" --- SW1
    BAT -- "2S（J4 → J2）" --> VS
    BAT -- "2S（J4 → J2）" --> J1
    U3 -- "5V（J6 → J3）" --> U1
    U2 <-- I2C --> U1
    U5 <-- I2C --> U1
    U1 <-- SPI --> U4
    U1 -- IO4 --> BZ1
    U1 -- "IO32 RECOVERY" --> Q2 --> J1
    VS -- IO34 --> U1
    SW2 -- IO25 --> U1
    U1 -- IO26 --> D1
    U1 -- IO27 --> D2
```

## 3. Documents

| Document | Description | Status |
| :--- | :--- | :--- |
| 使用手冊 `docs/user-manual.md` | 組裝、開機、上架、回收、讀取數據 | 撰寫中 |
| 原理教學 `docs/theory.md` | 系統運作原理簡介 | 撰寫中 |
| [完整教學](docs/tutorial/README.md) | 從 0 基礎開始的航電設計教學 | 撰寫中 |
| [開發日誌](docs/devlog/README.md) | 每次開發的紀錄與決策 | 進行中 |
| [README 範本](docs/readme-template.md) | 本 repo 所有 README 的格式規範 | 完成 |

## 4. Contributors
| No. | Name | Email |
| :-: | :--- | :--- |
| 01 | 林冠宏 | [linkk.wisteria@gmail.com](mailto:linkk.wisteria@gmail.com) |
