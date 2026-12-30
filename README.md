# avionics-small-1151

| Item | Description |
| :--- | :--- |
| **Project** | 115-1 小火箭公版航電 |
| **Author** | 航電組 |
| **Built Date** | 2026-10-01 |
| **Summary** | 115 學年第 1 學期小火箭公版航電，負責收集飛行數據與點火開傘回收。 |

## Overview
115-1 小火箭公版航電的完整設計資料：電路、航電艙、韌體、地面站與文件。航電製作一套、由各隊輪流使用，同時作為範例，供其他人從零學習航電設計流程。本 repo 公開後以封存為主，不接受外部 push 或 PR。

- **任務**：記錄飛行期間的氣壓高度、加速度與角速度，並在頂點點燃 e-match 開傘回收。
- **目前狀態（2026-12-30）**：設計、電路、韌體、地面站都已完成，教學初稿寫完、還在校稿。單項實機測試做過（感測器、SD、WiFi、點火、續航），完整流程以**數據模擬（SIL）**驗證過；HIL 與點火開傘測試用較早的韌體做過、結果正常（使用者回報，沒有留下紀錄檔），**最新韌體還沒做過 HIL**，只跑過 SIL；**還沒有實際發射過**。待驗證項目見 [VERIFICATION.md](docs/VERIFICATION.md)。

| 我想… | 看這裡 |
| :--- | :--- |
| 從零開始學 | [教學](tutorial/README.md)（初稿，校稿中） |
| 操作航電、準備發射 | [使用手冊](docs/manual.md) |
| 自己做一套 | [材料表](bom/README.md) → [電路](electronics/README.md) → [航電艙](bay/README.md) → [韌體](firmware/README.md) |
| 不用硬體先試玩 | [地面站](ground-station/README.md) 的 SIL 模擬 |
| 了解為什麼這樣設計 | [設計規格](docs/design/README.md) |

> 〔待補照片 P1〕航電完成品 → `docs/images/photos/avionics.jpg`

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

## Links
- 教學：[1-1 你收到一個任務](tutorial/1-1-你收到一個任務.md)、[1-2 建立你的 repo](tutorial/1-2-建立你的-repo.md)
- [Google Drive 共用資料夾](https://drive.google.com/drive/folders/1i1A2Rts9URNgJG4tcfv40mQdXq0eDGfq?usp=drive_link)：專案相關資料。

## Contents
1. [File Structure](#1-file-structure)
2. [System Overview](#2-system-overview)
3. [Documents](#3-documents)
4. [Contributors](#4-contributors)
5. [License](#5-license)

---

## 1. File Structure
```text
avionics-small-1151
├─tutorial                      # 教學：從零開始學（初稿，校稿中）
├─electronics                   # 電路：原理圖、洞洞板、3D 模型（KiCad 10.0）
├─bom                           # 材料與工具清單（CSV）
├─bay                           # 航電艙與鑽孔治具（SolidWorks 2018、STL）
├─firmware                      # ESP32 韌體（Arduino），協定定義 protocol.yaml
├─ground-station                # 地面站：python ground-station/start.py
├─simulation                    # OpenRocket 模擬，每個模擬一個資料夾
├─params                        # 參數檔：地面站匯出的一組航電設定，建立任務時可匯入
├─data                          # 任務數據：flight / test / hil / sil
├─docs                          # 使用手冊、驗證清單、設計規格、圖片
├─CLAUDE.md                     # 給 AI 助手的專案規則
├─IMAGES-TODO.md                # 還缺的圖片清單
└─README.md
```

## 2. System Overview
![系統方塊圖](docs/images/system-block-diagram.svg)

原始檔 [system-block-diagram.drawio](docs/images/system-block-diagram.drawio) 可用 [draw.io](https://app.diagrams.net/) 編輯。航電艙的零件位置：

![航電艙爆炸圖](docs/images/assembly/exploded.png)

地面站的飛行控制室（SIL 模擬飛行中）：

![飛行控制室](docs/images/ground-station/fcr-flight.png)

## 3. Documents

| Document | Description | Status |
| :--- | :--- | :--- |
| [教學](tutorial/README.md) | 從 0 基礎開始的航電教學，校稿後放上 HackMD 並同步 | 初稿完成，校稿中 |
| [使用手冊](docs/manual.md) | 簡單原理、操作、發射流程、錯誤處理（含電表量測） | 完成，待實際飛行驗證 |
| [材料表](bom/README.md) | 材料與工具清單（CSV）、容易買錯的零件 | 完成 |
| [設計規格](docs/design/README.md) | 架構、狀態機、參數、協定、地面站、電路的設計決定 | 完成，[開放問題](docs/design/07-open-questions.md) 另列 |
| [驗證清單](docs/VERIFICATION.md) | 實機驗證項目（暫時，驗證完刪除） | 進行中 |

## 4. Contributors
| No. | Name | Email |
| :-: | :--- | :--- |
| 01 | 林冠宏 | [linkk.wisteria@gmail.com](mailto:linkk.wisteria@gmail.com) |

## 5. License
| 範圍 | 授權 |
| :--- | :--- |
| 程式：`firmware/`、`ground-station/`、`tutorial/` 的程式 | [MIT](LICENSE) |
| 電路與機構：`electronics/`、`bay/` | [CERN-OHL-P 2.0](https://spdx.org/licenses/CERN-OHL-P-2.0.html) |
| 文件、教學、圖片與數據：其他內容 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

- 第三方資料（元件規格書、廠商圖片與 3D 模型等）不在授權範圍內，權利屬於原作者。
- ⚠ 本專案會控制火工品，依現狀提供、不保證安全。使用者要自行驗證並遵守當地規定。
