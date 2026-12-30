# avionics-small-1151/bay

## Overview
航電艙機構：航電艙本體 `bay` 與箭身鑽孔治具 `drill-jig`。列印用 `.stl`，修改用 `.SLDPRT`。

**Notes**
- 使用 **SolidWorks 2018** 設計。SolidWorks 無法向下相容，請勿以新版覆蓋原始檔。
- 修改 `.SLDPRT` 後要重新匯出同名的 `.stl`。
- 適用箭身：外徑 56 mm、內徑 50 mm。
- 不放組合件：與電路板的干涉檢查用 `electronics/exports/` 的 STEP（原點在板子底邊中央），結果見 [electronics §7](../electronics/README.md#7-known-issues)。

## Links
- 教學：[4-1 整體設計](../tutorial/4-1-整體設計.md)、[4-6 完成航電艙](../tutorial/4-6-完成航電艙.md)

## Contents
1. [File Structure](#1-file-structure)
2. [Parts](#2-parts)
3. [3D Printing](#3-3d-printing)
4. [Drill Jig](#4-drill-jig)
5. [Assembly](#5-assembly)

---

## 1. File Structure
```text
bay
├─bay.SLDPRT / bay.stl              # 航電艙本體
├─drill-jig.SLDPRT / drill-jig.stl  # 箭身鑽孔治具
└─README.md
```

## 2. Parts

| Part | Size (mm) | Note |
| :--- | :--- | :--- |
| `bay` | Ø44 × 108 | 紙箭身鑽孔後孔緣會往內凸約 5 mm，所以外徑比箭身內徑小 6 mm |
| `drill-jig` | 寬 24、長 114，厚約 3（導套凸出 9） | 一條弧片，貼在箭身靠窗口的一側；約 8 cm³ |

`bay` 的特徵：

| 特徵 | 用途 |
| :--- | :--- |
| 上下卡槽（寬 1.6 mm） | 主板由側面滑入（洞洞板厚 1.4 mm） |
| 下半段側面卡槽 | 艙門板由旁邊滑入，開關與 LED 朝外 |
| 上方彎曲握把 | 綁傘繩；上方竹筷從握把下方穿過 |

![航電艙爆炸圖](../docs/images/assembly/exploded.png)

## 3. 3D Printing

| Item | Setting |
| :--- | :--- |
| Material | PLA |
| Infill | 20% |
| Walls | 4 |

## 4. Drill Jig
治具貼在箭身外側，定出艙門窗口與兩支竹筷的孔，每支箭身只做一次。

![鑽孔治具](../docs/images/assembly/drill-jig.png)

| 特徵 | 尺寸 | 位置（以航電艙底面為 0，往鼻錐為正） |
| :--- | :--- | :--- |
| 下方竹筷孔 | Ø6.4 | −3.2 mm |
| 艙門窗口 | 寬 15、高 45 mm | 4–49 mm |
| 上方竹筷孔 | Ø6.4 | 93.3 mm |

1. 治具貼在箭身上，**靠近窗口的那一端朝尾翼**，移到要裝航電艙的位置，和箭身平行，用膠帶上下綁緊。
2. 沿窗口內緣畫線；從兩個導套鑽孔，**不停，直直鑽到對側穿出**（導套會讓鑽頭對準箭身中心）。
3. 取下治具，切開窗口，把孔內側凸起的紙邊修平。

上下兩支竹筷都要從**窗口那一側穿到正對面**：握把橫跨在側面，換成垂直方向會被握把擋住。治具尚未列印試裝，第一次使用先貼在廢箭身上確認對側的孔位。

> 〔待補照片 P6〕治具貼在箭身上鑽孔 → `docs/images/photos/drill-jig.jpg`

## 5. Assembly
完整步驟見 [manual §3.4](../docs/manual.md#34-組裝進航電艙與火箭)，材料見 [bom](../bom/README.md)。
