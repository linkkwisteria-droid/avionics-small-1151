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
- **韌體**：ESP32 機上程式（狀態機、點火、SD 記錄、serial / WiFi），見 [firmware](firmware/README.md)。
- **地面站**：一個指令開啟大廳 → 飛行控制室（連線、建立任務、即時監控、HIL / SIL）與任務檔案室（數據管理、回放、OpenRocket 模擬），見 [ground-station](ground-station/README.md)。
- **模擬**：每個 OpenRocket 模擬一個資料夾（模型、推進器、匯出檔、轉換結果與圖），見 [simulation](simulation/README.md)。
- **數據**：實際飛行 / 實際測試 / HIL / SIL 四類，每個任務一個資料夾（原始 `.bin`＋CSV＋JSON），見 [data](data/README.md)。
- **使用手冊**：充電、地面站、數據處理、組裝進航電艙與火箭，見 [manual.md](manual.md)。
- **設計規格與教學**：[docs/design](docs/design/README.md)（為什麼這樣設計）、[tutorial](tutorial/README.md)（從零學航電）。

### 動機
小火箭課程每學期都要重新做一套航電，經驗很難傳承。公版航電把「一套能飛、能開傘、能收數據」的系統做成範例：各隊直接借用，有興趣的人照著 repo 從電路、韌體到地面站完整走一遍。

### 流程
```text
設計規格（docs/design）─► 電路（KiCad）與航電艙（SolidWorks）─► 洞洞板製作
      │                                                            │
      └─► protocol.yaml ─► 韌體（Arduino）＋地面站（Python / HTML）◄─┘
                                   │
OpenRocket 模擬 ─► SIL（電腦）─► HIL（實機、桌上）─► 實際測試 ─► 實際飛行 ─► 回放與比對
```

### 成果（2026-12-12）
- 韌體可編譯（Flash 87%）；地面站以 SIL 完整跑過「建立任務 → ARM → 飛行 → 結束任務 → 下載存檔 → 回放」。
- 實機尚未驗證：驗證項目列在 [VERIFICATION.md](VERIFICATION.md)（暫時文件，驗證完刪除）。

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
├─docs                          # 文件，見 docs/README.md
│  ├─design                     # 設計規格（實作以此為準）
│  ├─diagrams                   # 圖片原始檔（draw.io）與預覽 SVG
│  ├─images                     # README 與文件用的圖片
│  ├─assets                     # logo
│  └─readme-template.md         # README 格式範本
├─tutorial                      # 從 0 基礎開始的教學（由人撰寫）
├─hardware                      # 硬體設計，材料表 hardware/BOM.md
│  ├─electronics                # 原理圖與洞洞板（KiCad 10.0）
│  └─bay                        # 航電艙機構（SolidWorks 2018）
├─firmware                      # ESP32 韌體（avionics）與觀眾網頁（viewer）
├─ground-station                # 地面站：python ground-station/start.py
├─simulation                    # OpenRocket 模擬，每個模擬一個資料夾
├─data                          # 任務數據：flight / test / hil / sil
├─manual.md                     # 使用手冊
└─VERIFICATION.md               # 暫時：實機驗證清單
```

## 2. System Overview
系統方塊圖原始檔：[docs/diagrams/system-block-diagram.drawio](docs/diagrams/system-block-diagram.drawio)，可用 [draw.io](https://app.diagrams.net/) 開啟編輯；預覽圖：[system-block-diagram.svg](docs/diagrams/system-block-diagram.svg)。

```mermaid
flowchart LR
    subgraph PWR["Battery Module"]
        BAT["BT1<br/>1S LiPo ×2 疊（內建 PCM）"]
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
        Q2["Q2 IRLZ44N<br/>點火驅動"]
        VS["R3/R6 電壓偵測"]
        J1["J1 E-Match"]
    end
    BAT -- "A− / B+" --- SW1
    BAT -- "2S" --> VS
    BAT -- "2S" --> J1
    U3 -- "5V" --> U1
    U2 <-- I2C --> U1
    U5 <-- I2C --> U1
    U1 <-- SPI --> U4
    U1 -- IO25 --> BZ1
    U1 -- "IO32 RECOVERY" --> Q2 --> J1
    VS -- IO33 --> U1
    SW2 -- IO26 --> U1
    U1 -- IO27 --> D1
    U1 -- IO13 --> D2
```

## 3. Documents

| Document | Description | Status |
| :--- | :--- | :--- |
| [使用手冊](manual.md) | 充電、組裝、地面站操作、發射流程、結束任務與存檔、HIL / SIL、故障排除 | 草案（未經實機驗證） |
| 原理教學 `docs/theory.md` | 系統運作原理簡介 | 撰寫中 |
| [完整教學](tutorial/README.md) | 從 0 基礎開始的航電設計教學 | 撰寫中 |
| [設計規格](docs/design/README.md) | 架構、狀態機、參數、協定、地面站、電路的設計決定 | 草案 |
| [材料表](hardware/BOM.md) | 電子零件、航電艙材料、耗材與工具 | 草案 |
| [驗證清單](VERIFICATION.md) | 實機驗證項目（暫時） | 進行中 |
| [README 範本](docs/readme-template.md) | 本 repo 所有 README 的格式規範 | 完成 |

## 4. Contributors
| No. | Name | Email |
| :-: | :--- | :--- |
| 01 | 林冠宏 | [linkk.wisteria@gmail.com](mailto:linkk.wisteria@gmail.com) |
