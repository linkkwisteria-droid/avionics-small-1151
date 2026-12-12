# avionics-small-1151/hardware/bay

## Overview
航電艙機構設計。`solidworks/` 存放 SolidWorks 原始檔，從 `solidworks/asm-bay.SLDASM` 開啟完整組合件；`3d-print/` 存放匯出的 3D 列印檔。

**Notes**
- 第一次來：3D 列印檔在 `3d-print/`，原始檔從 `solidworks/asm-bay.SLDASM` 開啟；材料清單在 [hardware/BOM.md](../BOM.md)。
- 使用 **SolidWorks 2018** 設計。SolidWorks 無法向下相容，以較新版本存檔後 2018 將無法開啟，請勿以新版覆蓋原始檔。
- 零件須與組合件放在同一資料夾；請勿在 SolidWorks 外直接重新命名零件，否則組合件會找不到參考檔，須使用 SolidWorks 的 **Pack and Go** 或 **Rename** 功能。
- 修改零件後，須重新匯出對應的 `.stl` / `.3mf` 至 `3d-print/`，檔名與零件相同。
- 適用箭身：外徑 56 mm、內徑 50 mm。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)
2. [Naming Convention](#2-naming-convention)
3. [3D Printing](#3-3d-printing)
4. [Assembly](#4-assembly)

---

## 1. File Structure
```text
bay
├─solidworks                        # SolidWorks 2018 原始檔
│  ├─asm-bay.SLDASM                 # 正式完整組合件，從此開啟
│  ├─asm-bay-no-hatch.SLDASM        # 無艙門窗口版本組合件
│  ├─bay.SLDPRT                     # 航電艙本體（列印）
│  ├─jig-drill.SLDPRT               # 鑽孔治具，套在箭身上輔助鑽孔（列印）
│  ├─ref-airframe.SLDPRT            # 局部箭身（含艙門窗口）
│  ├─ref-airframe-no-hatch.SLDPRT   # 局部箭身（無艙門窗口）
│  ├─ref-battery.SLDPRT             # 電池，檢查干涉用
│  ├─ref-board-main.SLDPRT          # 主板
│  └─ref-board-hatch.SLDPRT         # 艙門窗口板
└─3d-print                          # 3D 列印檔
   ├─bay.stl / bay.3mf              # 航電艙本體
   └─jig-drill.stl / jig-drill.3mf  # 鑽孔治具
```

## 2. Naming Convention

| Prefix | Meaning |
| :--- | :--- |
| `asm-` | 組合件 |
| `ref-` | 參考模型，不列印，用於檢查干涉與對位 |
| `jig-` | 治具，需列印，輔助加工 |
| 無前綴 | 需列印的正式零件 |

## 3. 3D Printing

| Item | Setting |
| :--- | :--- |
| Material | PLA |
| Infill | 20% |
| Walls | 4 |

| Part | Size (mm) | Note |
| :--- | :--- | :--- |
| `bay` | Ø48.8 × 153.2 | 與箭身內徑 50 mm 單邊間隙約 0.6 mm |
| `jig-drill` | 外徑 60、內徑 57、長 153.2 | 套在箭身外徑 56 mm 上，單邊間隙約 0.5 mm |

## 4. Assembly
材料（含免洗筷支架、耗材與工具）見 [hardware/BOM.md](../BOM.md#3-bay)。組裝步驟摘要（完整操作見 [manual.md §3.4](../../manual.md#34-組裝進航電艙與火箭)，照片待補，放在 `docs/images/bay/`）：
1. 列印 `bay` 與 `jig-drill`（§3）。
2. `jig-drill` 套在箭身上，鑽艙門窗口與固定孔（每支箭身只做一次）。
3. 主板（含電池、Mini560）放進 `bay`，以免洗筷支架固定；艙門板對準窗口。
4. 確認 SW1、離架插銷、LED 從窗口可操作與可見；J2 充電口拉到可插拔的位置。
