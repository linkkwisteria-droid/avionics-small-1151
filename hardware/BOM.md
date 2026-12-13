# avionics-small-1151/hardware/BOM

## Overview
做一套航電需要的材料、耗材與工具。電子零件與 [原理圖](electronics/kicad/avionics.kicad_sch) 的編號（Ref）一致；改原理圖時同步更新這份清單。數量為一套；「建議備品」欄是第一次製作時建議多買的數量。

**Notes**
- 價格與購買連結會變動，不列在這裡；以零件名稱或規格搜尋即可。
- 尚未確認的項目標「待確認」，並記在 [07-open-questions](../docs/design/07-open-questions.md)。

## Contents
1. [Electronics](#1-electronics)
2. [Optional Charger](#2-optional-charger)
3. [Bay](#3-bay)
4. [Consumables](#4-consumables)
5. [Tools](#5-tools)

---

## 1. Electronics

| Ref | 品名 | 規格 | 數量 | 建議備品 | 備註 |
| :--- | :--- | :--- | ---: | ---: | :--- |
| U1 | NodeMCU-32S 開發板 | Ai-Thinker ESP32-S，38 腳 | 1 | 1 | 插在 2 排 1×19 母排座上 |
| U2 | GY-BMP280 氣壓計模組 | BMP280，3.3 V 版 | 1 | 1 | |
| U5 | GY-521 IMU 模組 | MPU-6050 | 1 | 1 | |
| U4 | MicroSD 卡模組 | SPI，含 AMS1117-3.3 與 74HC125（實物確認） | 1 | 0 | |
| — | MicroSD 卡 | 1–32 GB，FAT32 | 1 | 1 | |
| U3 | Mini560 降壓模組 | **5 V 輸出版** | 1 | 1 | 3.3 V 版會讓 NodeMCU 開不了機 |
| BT1 | 1S 鋰聚合物電池 | 303040（3.7 V 300 mAh，內建保護板） | 2 | 0 | 兩顆疊成一組，經 SW1 串成 2S |
| Q2 | N-MOSFET | IRLZ44N（TO-220，邏輯準位） | 1 | 1 | 點火開關 |
| BZ1 | 主動式蜂鳴器 | 5 V，約 12 mm | 1 | 0 | |
| D1 | LED | 5 mm 紅 | 1 | 2 | 離架指示 |
| D2 | LED | 5 mm 綠 | 1 | 2 | 狀態指示 |
| R1, R2 | 電阻 | 220 Ω 1/4 W | 2 | 2 | |
| R3 | 電阻 | 100 kΩ 1/4 W | 1 | 1 | 電池分壓 |
| R6 | 電阻 | 47 kΩ 1/4 W | 1 | 1 | 電池分壓 |
| R5 | 電阻 | 10 kΩ 1/4 W | 1 | 1 | 閘極下拉 |
| SW1 | 滑動開關 | 3 腳，2.54 mm | 1 | 1 | 主電源 |
| — | 電阻（充電模組用） | 4.7 kΩ 0603 或 1/4 W | 2 | 0 | 選配充電器的 R_PROG（見 §2） |
| SW2 | 離架插銷 | 1×3 排針＋跳線帽／插銷 | 1 | 1 | 兼作點火保險 |
| J1 | e-match 接頭 | 2 腳（公） | 1 | 1 | 回收點火輸出 |
| J2 | Molex 4P 接頭（母） | 2.54 mm 線對線，4 腳 | 1 | 1 | 唯一的外接接頭：1 A+、2 A−、3 B+、4 B−（充電用） |
| — | 洞洞板 | 2.54 mm 單面 | 1 | 1 | 裁成 MAIN（14 孔寬）與 HATCH（5 孔寬） |
| — | 母排座 | 1×19、1×8、1×6 | 2、1、2 | 1 | NodeMCU、GY-521、GY-BMP280、SD 模組 |

## 2. Optional Charger
選配，不在航電上。電路圖：[electronics/kicad/charger.kicad_sch](electronics/kicad/charger.kicad_sch)（[PDF](electronics/exports/charger.pdf)）。

| Ref | 品名 | 規格 | 數量 | 備註 |
| :--- | :--- | :--- | ---: | :--- |
| J1 | Molex 4P 接頭（公） | 2.54 mm，與航電 J2 對插 | 1 | |
| U1, U2 | USB-C 1S 鋰電池充電模組 | TP4056 類，4.2 V，附保護 | 2 | 一顆電芯一個模組，不需要平衡板；**R_PROG 換成 4.7 kΩ**（約 250 mA，≤ 1C） |
| — | USB-C 線＋USB 充電器 | **2 個各自獨立的充電頭** | 2 | 不可共用同一個充電頭或電腦（共地會短路電芯 B），見 [electronics/README §6](electronics/README.md#6-charging) |

## 3. Bay

| 品名 | 規格 | 數量 | 備註 |
| :--- | :--- | ---: | :--- |
| 航電艙本體 | PLA 列印，[bay.stl](bay/3d-print/bay.stl) | 1 | 列印設定見 [bay/README](bay/README.md#3-3d-printing) |
| 鑽孔治具 | PLA 列印，[jig-drill.stl](bay/3d-print/jig-drill.stl) | 1 | 只在加工箭身時使用 |
| 免洗筷 | 竹筷 | 依組裝 | 固定航電艙與板子用（數量、長度依實際組裝裁切） |
| 箭身 | 外徑 56 mm、內徑 50 mm | — | 火箭本體，不屬於航電 |

## 4. Consumables

| 品名 | 規格 | 備註 |
| :--- | :--- | :--- |
| 單芯線 | 22–24 AWG，至少紅、黑、另一色 | 洞洞板配線與飛線 |
| 焊錫 | 0.6–0.8 mm，含松香 | |
| 助焊劑 | 膏狀或筆型 | 選用 |
| 熱縮套管 | 2–5 mm | 包覆接頭與飛線 |
| 雙面膠／熱熔膠 | — | 黏電池與降壓模組 |
| PLA 線材 | 1.75 mm | 航電艙列印 |
| e-match | 依回收系統 | 測試點火直接用真的 e-match（同時確認電流足夠點燃）；每次點火消耗一顆，多備幾顆 |

## 5. Tools

| 品名 | 備註 |
| :--- | :--- |
| 烙鐵＋烙鐵架 | 可調溫，約 330 °C |
| 吸錫線／吸錫器 | 修正錯誤用 |
| 斜口鉗、剝線鉗 | |
| 三用電表 | 檢查短路、電池電壓校準（見 [manual](../manual.md)） |
| 3D 印表機 | PLA，列印航電艙 |
| 電鑽 | 搭配鑽孔治具在箭身上開孔 |
| USB 傳輸線（Micro-USB） | NodeMCU 燒錄與 serial 連線 |
| 電腦 | 燒錄韌體、執行地面站（見 [ground-station/README](../ground-station/README.md)） |
