# avionics-small-1151/hardware/electronics

## Overview
航電電路設計，分為 **Battery Module**（電池、降壓與線束）、**HATCH BOARD**（艙門板）與 **MAIN BOARD**（主板）三部分，HATCH 與 MAIN 以洞洞板製作。KiCad 專案位於 `kicad/`，從 `avionics.kicad_pro` 開啟；匯出的圖檔位於 `exports/`；系統方塊圖見 [docs/diagrams/system-block-diagram.drawio](../../docs/diagrams/system-block-diagram.drawio)（[SVG](../../docs/diagrams/system-block-diagram.svg)）。

**Notes**
- 使用 KiCad 10.0 編輯，舊版 KiCad 無法開啟。
- 原理圖分兩層：**實線框**為電路板（Battery Module、HATCH BOARD、MAIN BOARD），**虛線框**為板內功能區塊。
- 原理圖使用的所有符號（含電源符號）皆存放於專案符號庫 `avionics.kicad_sym`，footprint 存放於 `avionics.pretty/`，3D 模型存放於 `3dmodels/`，皆不依賴全域庫；新增元件時請一併存入。
- Battery Module 的元件（BT1、BT2、U3）與所有接頭（J1–J7）設為 **不放上電路板**（`on_board no`），不會出現在 PCB 編輯器中；接頭以飛線焊在洞洞板上。
- 四大模組（U1 NodeMCU-32S、U2 GY-BMP280、U5 GY-521、U4 MicroSD）以排母插在洞洞板上，footprint 只保留排母腳位，模組外形畫在 F.Fab 層供擺位參考。
- 修改原理圖後，須重新匯出 PDF / SVG / DXF / PS 至 `exports/`，確保與原始檔一致；ERC 應為 0 錯誤、0 警告。
- 回收點火為 **Active-High**：`RECOVERY`（IO32）為 HIGH 時 Q2 導通，+BATT 經 J1 驅動 e-match；R5 10k 將閘極下拉，ESP32 開機或未插電時 Q2 保持關閉。
- 點火保險為離架插銷 SW2：插銷插入時 `HATCH_LIFTOFF` 為 LOW，拔出（離架）後由 R4 上拉為 HIGH。
- SW1 串在 BT1− 與 BT2+ 之間（經 J5 ↔ J7），OFF 時 2S 斷開，5V 與點火電源同時切斷。

## Links
- [KiCad 下載](https://www.kicad.org/download/)

## Contents
1. [File Structure](#1-file-structure)
2. [Circuit Overview](#2-circuit-overview)
3. [Pin Assignment](#3-pin-assignment)
4. [Symbol & Footprint Library](#4-symbol--footprint-library)
5. [Board Size](#5-board-size)
6. [Charging](#6-charging)
7. [Planned](#7-planned)
8. [Known Issues](#8-known-issues)

---

## 1. File Structure
```text
electronics
├─kicad                         # KiCad 專案
│  ├─avionics.kicad_pro         # 專案檔，從此開啟
│  ├─avionics.kicad_sch         # 原理圖
│  ├─avionics.kicad_pcb         # PCB（洞洞板元件擺放與 3D 檢視）
│  ├─avionics.kicad_sym         # 專案符號庫
│  ├─avionics.pretty            # 專案 footprint 庫（2.54 mm 洞洞板格點）
│  ├─3dmodels                   # 元件 3D 模型（STEP），以 ${KIPRJMOD}/3dmodels 引用
│  ├─sym-lib-table              # 專案符號庫設定
│  └─fp-lib-table               # 專案 footprint 庫設定
├─exports                       # 匯出圖檔
│  ├─avionics.pdf
│  ├─avionics.svg
│  ├─avionics.dxf
│  └─avionics.ps
├─perfboard                     # 洞洞板佈線規劃，用 tools/perfboard 編輯
│  ├─main.perfboard.json        # MAIN BOARD（已匯入元件與網路，尚未擺放）
│  └─hatch.perfboard.json       # HATCH BOARD（同上）
├─claude_perfboard              # Claude 自己擺放與佈線的版本，僅供參考，見 claude_perfboard/README.md
│  ├─main.perfboard.json
│  └─hatch.perfboard.json
├─datasheets                    # 元件原廠規格書，見 datasheets/README.md
└─README.md
```

## 2. Circuit Overview

### Battery Module（不進 PCB）
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Cells & Harness | BT1, BT2 | LiPo_304040 | 1S 300 mAh 鋰電池，保護板（PCM）內建於電芯，經 SW1 串聯為 2S |
| Cells & Harness | J4 | XT30_M | 2S 輸出（+BATT / GND），接主板 J2 |
| Cells & Harness | J5 | JST_SYP_M | 電源開關迴路（`BAT_SW_A` = BT1−、`BAT_SW_B` = BT2+），接 HATCH J7 |
| 5V Buck | U3 | Mini560_5V | 2S → 5V 降壓模組 |
| 5V Buck | J6 | JST_SM_M | 5V 輸出，接主板 J3 |

### HATCH BOARD
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Power Switch | J7 | JST_SYP_F | 接電池模組 J5 |
| Power Switch | SW1 | SW_Power | 主電源開關，串在兩顆電芯之間 |
| Lift-off Pin | SW2 | Liftoff_Pin | 離架插銷，兼作點火保險；腳 2 = SIG，腳 1、3 = GND |
| Indicator LEDs | D1 | LED_Red | 離架指示燈（`HATCH_LED_LIFTOFF`） |
| Indicator LEDs | D2 | LED_Green | 狀態指示燈（`HATCH_LED_STATUS`） |

HATCH 與主板之間以飛線連接 `HATCH_LIFTOFF`、`HATCH_LED_LIFTOFF`、`HATCH_LED_STATUS` 與 GND。

### MAIN BOARD
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Power Input | J2 | XT30_F | 2S 輸入（+BATT），接電池模組 J4 |
| Power Input | J3 | JST_SM_F | 5V 輸入，接電池模組 J6 |
| Power Input | C2, C3 | 47µ/16V, 100n | +5V 儲能與去耦 |
| MCU | U1 | NodeMCU-32S | 主控制器（ESP32），5V 輸入，板載 LDO 輸出 3.3V 給 U2、U5 與上拉電阻 |
| Hatch I/O | R1, R2 | 220 | D1、D2 限流電阻 |
| Hatch I/O | R4, C4 | 10k, 100n | `HATCH_LIFTOFF` 上拉與去彈跳濾波 |
| Barometer | U2 | GY-BMP280 | 氣壓計，I2C；CSB 接 3.3V 選 I2C，SDO 接 GND → 位址 0x76 |
| IMU | U5 | GY-521 | MPU6050 六軸 IMU，I2C；AD0 接 GND → 位址 0x68 |
| Micro SD Card | U4 | MicroSD_Module | 飛行資料記錄，SPI，5V 供電 |
| Micro SD Card | R8 | 10k | `SPI_CS` 上拉，開機時 SD 卡不被選取 |
| Buzzer | BZ1 | Buzzer_Active | 主動式蜂鳴器，GPIO 直接驅動 |
| Recovery Driver | Q2 | IRLU8721 | I-PAK（TO-251）邏輯準位 N-MOS，低側點火開關，源極接 GND |
| Recovery Driver | R7 | 100 | 閘極串聯電阻 |
| Recovery Driver | R5 | 10k | 閘極下拉電阻 |
| Recovery Driver | J1 | PIN_2_M | e-match 接頭，腳 1 接 +BATT、腳 2 接 Q2 汲極 |
| Battery Voltage Sense | R3, R6 | 100k, 47k | +BATT 分壓（× 0.32，8.4V → 2.69V） |
| Battery Voltage Sense | C1 | 100n | ADC 輸入濾波 |

## 3. Pin Assignment

| ESP32 GPIO | NodeMCU Pin | Signal | Dir | Connected To |
| :--- | :--- | :--- | :--- | :--- |
| IO21 | 33 | `I2C_SDA` | 雙向 | U2、U5 |
| IO22 | 36 | `I2C_SCL` | 輸出 | U2、U5 |
| IO23 | 37 | `SPI_MOSI` | 輸出 | U4 |
| IO19 | 31 | `SPI_MISO` | 輸入 | U4 |
| IO18 | 30 | `SPI_SCK` | 輸出 | U4 |
| IO5 | 29 | `SPI_CS` | 輸出 | U4，R8 上拉 |
| IO32 | 7 | `RECOVERY` | 輸出 | R7 → Q2 閘極，HIGH 點火 |
| IO4 | 26 | `BUZZER` | 輸出 | BZ1 |
| IO27 | 11 | `LED_LIFTOFF` | 輸出 | R1 → D1（紅） |
| IO13 | 15 | `LED_STATUS` | 輸出 | R2 → D2（綠） |
| IO25 | 9 | `HATCH_LIFTOFF` | 輸入 | SW2 腳 2，R4 上拉 |
| IO34 | 5 | `VBAT_SENSE` | 輸入（ADC1） | R3 / R6 分壓 |

其餘 GPIO 標示為不連接（no-connect）；IO6–IO11（SD0–SD3、CMD、CLK）接模組內部 flash，不可使用。

韌體的腳位定義在 [firmware/avionics/config.h](../../firmware/avionics/config.h)；修改電路時須同步修改該檔與本表。

## 4. Symbol & Footprint Library

符號依 datasheet 與 [datasheets/README.md](datasheets/README.md) 重新建立；腳位電氣類型（input / output / bidirectional / tri_state / power）與 global label 形狀一致。

| Symbol | Ref | Footprint（`avionics:`） | 3D Model |
| :--- | :--- | :--- | :--- |
| `NodeMCU-32S` | U | `Module_NodeMCU-32S_Socket`（2 × 19 排母，列距 22.86 mm） | `PinSocket_1x19` × 2 |
| `GY-BMP280` | U | `Module_GY-BMP280_Socket`（1 × 6 排母） | `PinSocket_1x06` |
| `GY-521_MPU6050` | U | `Module_GY-521_Socket`（1 × 8 排母） | `PinSocket_1x08` |
| `MicroSD_Card_Module` | U | `Module_MicroSD_SPI_Socket`（1 × 6 排母） | `PinSocket_1x06` |
| `Mini560` | U | `Module_Mini560`（不進 PCB） | `Module_Mini560`（自製簡化） |
| `Battery_Cell_PCM` | BT | `Battery_LiPo_304040_Leads`（不進 PCB） | `Battery_LiPo_304040`（自製簡化） |
| `IRLU8721PBF` | Q | `TO-251-3_Vertical_P2.54mm`（1 = G、2 = D、3 = S；腳距由 2.29 改為 2.54 mm，腳需稍微扳開） | KiCad 標準 |
| `Liftoff_Pin` | SW | `PinHeader_1x03_P2.54mm_Vertical` | KiCad 標準 |
| `SW_SPST` | SW | `SW_Slide-03_Wuerth-WS-SLTV_10x2.5x6.4_P2.54mm`（暫定） | 自製簡化 |
| `R` | R | `R_Axial_DIN0204_L3.6mm_D1.6mm_P2.54mm_Vertical` | KiCad 標準 |
| `C` | C | `C_Disc_D5.0mm_W2.5mm_P5.08mm` | KiCad 標準 |
| `C_Polarized` | C | `CP_Radial_D5.0mm_P2.54mm` | KiCad 標準 |
| `LED` | D | `LED_D5.0mm` | KiCad 標準 |
| `Buzzer_Active` | BZ | `Buzzer_12x9.5mm_P7.62mm` | KiCad 標準 |
| `Conn_2P_Polarized` | J | 無（飛線接頭，不進 PCB）；腳 1 = +、腳 2 = −，型號寫在 Value | — |
| `+3.3V`、`+5V`、`+BATT`、`GND`、`PWR_FLAG` | #PWR / #FLG | — | — |

電容、電解電容與蜂鳴器 footprint 的腳距已改為 2.54 mm 的整數倍，以對齊洞洞板孔位。

## 5. Board Size

| Board | Width | Length / Height |
| :--- | :--- | :--- |
| MAIN BOARD | 14 孔（NodeMCU 10 孔 + 邊框與焊接餘裕 4 孔） | 80 mm，實際孔數 TBC |
| HATCH BOARD | 5 孔 | TBD |
| Battery Module | — | 不進 PCB |

## 6. Charging

充電器為地面設備，不畫入原理圖（原理圖 Battery Module 的 *Charging (off-vehicle)* 區塊與系統方塊圖有相同備註）。

- 使用兩個 Type-C 充電模組，各充一顆電芯。
- 充電前先把 SW1 切到 OFF，並拔開 J4、J5。
- 充電器 A（BT1）：+ → J4 腳 1（+BATT），− → J5 腳 1（`BAT_SW_A`）。
- 充電器 B（BT2）：+ → J5 腳 2（`BAT_SW_B`），− → J4 腳 2（GND）。
- **禁止在串聯狀態下充電**：兩個充電器若共用 USB 地（同一個充電頭或電腦），串聯時會把 BT2 短路。
- 充電電流須 ≤ 1C（300 mA）；TP4056 類模組預設 1 A，須確認或更換 R_PROG。

## 7. Planned

| Path | Description |
| :--- | :--- |
| `kicad/avionics.kicad_pcb` | MAIN / HATCH 洞洞板接線圖（2.54 mm 格點） |

## 8. Known Issues
- **SW1 型號未定**：SW1 承載全部電池電流（含 e-match 點火電流），須選額定 ≥ 3 A 的開關；目前 footprint 為暫定。
- **模組尺寸未實測**：GY-BMP280、GY-521、MicroSD 模組的排針位置與外形，以及 Mini560 焊盤配置（EN 腳未畫）須以實物量測確認。
- **蜂鳴器腳距**假設 7.62 mm、LED 假設 5 mm，須以實物確認。
- **BZ1 由 GPIO 直接驅動**（3.3 V），若蜂鳴器電流 > 12 mA 或音量不足，須加電晶體驅動。
- **e-match 點火電流與電芯 PCM 過流保護**的關係未確認，點火瞬間可能觸發保護斷電。
