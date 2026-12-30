# avionics-small-1151/electronics

## Overview
航電電路設計，分為 **Battery Module**（電池、降壓與線束）、**HATCH BOARD**（艙門板）與 **MAIN BOARD**（主板）三部分，HATCH 與 MAIN 以洞洞板製作。KiCad 專案位於 `kicad/`，從 `avionics.kicad_pro` 開啟；匯出的圖檔位於 `exports/`；系統方塊圖見[根目錄 README §2](../README.md#2-system-overview)。

**Notes**
- 使用 KiCad 10.0 編輯，舊版 KiCad 無法開啟。
- 原理圖分兩層：**實線框**為電路板（Battery Module、HATCH BOARD、MAIN BOARD），**虛線框**為板內功能區塊。
- 原理圖使用的所有符號（含電源符號）皆存放於專案符號庫 `avionics.kicad_sym`，footprint 存放於 `avionics.pretty/`，3D 模型存放於 `3dmodels/`，皆不依賴全域庫；新增元件時請一併存入。
- 電池 BT1 與降壓模組 U3 **黏在主板上**並放進 PCB（BT1 在背面、U3 在正面）：BT1 是兩顆電芯疊成的一個符號／封裝（四隻腳：1 = A+、2 = A−、3 = B+、4 = B−），U3 的焊盤對到最近的洞洞板孔，用短線穿過模組孔與板孔焊接。接頭 J1（e-match）、J2（充電口，Molex 4P 母）是飛線接頭，設為 **不放上電路板**（`on_board no`）。
- **正反面**：U5（GY-521）、U4（MicroSD）、BT1（電池，夾在 U4 與主板之間）在主板**背面**，其餘在正面。插排母的模組除 U1 外（U2、U4、U5），裝上後**元件面朝主板**。
- 四大模組（U1 NodeMCU-32S、U2 GY-BMP280、U5 GY-521、U4 MicroSD）以排母插在洞洞板上，footprint 只保留排母腳位，模組外形畫在 F.Fab 層供擺位參考。
- 修改原理圖後，須重新匯出 PDF / SVG / DXF / PS 至 `exports/`，確保與原始檔一致；ERC 應為 0 錯誤、0 警告。
- 回收點火為 **Active-High**：`RECOVERY`（IO32）直接驅動 Q2 閘極，HIGH 時 Q2 導通，+BATT 經 J1 驅動 e-match；R5 10k 將閘極下拉，ESP32 開機或未插電時 Q2 保持關閉。
- 點火保險為離架插銷 SW2：插銷插入時 `HATCH_LIFTOFF` 為 LOW，拔出（離架）後由 IO26 內建上拉為 HIGH。
- **減重原則**：除點火閘極下拉 R5 外不用外部上下拉（改用 ESP32 內建），不用電容，閘極不串電阻，板間不用接頭；感測器只接 VCC、GND、SCL、SDA。
- SW1 串在電芯 A− 與 B+ 之間（BT1 腳 2、3；直接焊線），OFF 時 2S 斷開，5V 與點火電源同時切斷。

## Links
- [KiCad 下載](https://www.kicad.org/download/)

## Contents
1. [File Structure](#1-file-structure)
2. [Circuit Overview](#2-circuit-overview)
3. [Pin Assignment](#3-pin-assignment)
4. [Symbol & Footprint Library](#4-symbol--footprint-library)
5. [Board Size](#5-board-size)
6. [Charging](#6-charging)
7. [Known Issues](#7-known-issues)

---

## 1. File Structure
```text
electronics
├─kicad                         # KiCad 專案
│  ├─avionics.kicad_pro         # 專案檔，從此開啟（原理圖 .kicad_sch、PCB .kicad_pcb 同名）
│  ├─avionics.kicad_sym         # 專案符號庫
│  ├─avionics.pretty            # 專案 footprint 庫（2.54 mm 洞洞板格點）
│  ├─3dmodels                   # 元件 3D 模型（STEP），以 ${KIPRJMOD}/3dmodels 引用
│  ├─charger.kicad_pro / .kicad_sch  # 選配充電器（Molex 4P 公頭＋兩個 USB-C 1S 充電模組）
│  └─sym-lib-table / fp-lib-table    # 專案庫設定
├─exports                       # 匯出檔
│  ├─avionics.pdf / .svg / .dxf / .ps     # 原理圖
│  ├─avionics-main.step / avionics-hatch.step  # 主板、艙門板 3D（不含走線；各自一個檔，原點在底邊中央，長邊為 Y）
│  └─charger.pdf / .svg         # 選配充電器
├─datasheets                    # 元件規格書，見 datasheets/README.md
└─README.md
```

## 2. Circuit Overview

### Battery Module（黏在主板上）
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Cells & Harness | BT1 | LiPo_2S_30x42 | 兩顆 303040 1S 鋰電池（各 3.7 V 300 mAh 1.11 Wh、3 × 30 × 40 mm，內建 PCM）疊成 6 mm 一組，經 SW1 串聯為 2S；A 為下層、B 為上層 |
| 5V Buck | U3 | Mini560_5V | 2S → 5V 降壓模組，元件面朝上黏在主板上；**必須是 5 V 版**（3.3 V 版會讓 NodeMCU 開不了機） |

### HATCH BOARD
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Power Switch | SW1 | SW_Power | 主電源開關，串在兩顆電芯之間 |
| Lift-off Pin | SW2 | Liftoff_Pin | 離架插銷，兼作點火保險；腳 2 = SIG，腳 1、3 = GND |
| Indicator LEDs | D1 | LED_Red | 離架指示燈（`HATCH_LED_LIFTOFF`） |
| Indicator LEDs | D2 | LED_Green | 狀態指示燈（`HATCH_LED_STATUS`） |

HATCH 與主板之間以飛線連接 `HATCH_LIFTOFF`、`HATCH_LED_LIFTOFF`、`HATCH_LED_STATUS` 與 GND。

### MAIN BOARD
| Block | Ref | Value | Description |
| :--- | :--- | :--- | :--- |
| Charge Port | J2 | Molex_4P_F | 唯一的外接接頭：1 = A+（+BATT）、2 = A−（`BAT_SW_A`）、3 = B+（`BAT_SW_B`）、4 = B−（GND）；兩顆電芯各自充電 |
| MCU | U1 | NodeMCU-32S | 主控制器（ESP32），5V 輸入，板載 LDO 輸出 3.3V 給 U2、U5 |
| Hatch I/O | R1, R2 | 220 | D1、D2 限流電阻 |
| Barometer | U2 | GY-BMP280 | 氣壓計，I2C；只接 VCC、GND、SCL、SDA；CSB / SDO 不接（靠模組板載電阻）→ 位址 0x76 |
| IMU | U5 | GY-521 | MPU6050 六軸 IMU，I2C；AD0 不接（模組板載下拉）→ 位址 0x68 |
| Micro SD Card | U4 | MicroSD_Module | 飛行資料記錄，SPI，5V 供電 |
| Buzzer | BZ1 | Buzzer_Active | 主動式蜂鳴器，GPIO 直接驅動 |
| Recovery Driver | Q2 | IRLZ44N | TO-220 邏輯準位 N-MOS，低側點火開關，源極接 GND |
| Recovery Driver | R5 | 10k | 閘極下拉電阻 |
| Recovery Driver | J1 | PIN_2_M | e-match 接頭，腳 1 接 +BATT、腳 2 接 Q2 汲極 |
| Battery Voltage Sense | R3, R6 | 100k, 47k | +BATT 分壓（× 0.32，8.4V → 2.69V） |

## 3. Pin Assignment
教學：[2-1 微控制器與麵包板](../tutorial/2-1-微控制器與麵包板.md)、[2-2 感測器與 I2C](../tutorial/2-2-感測器與-I2C.md)、[2-3 姿態、軌跡與誤差](../tutorial/2-3-姿態、軌跡與誤差.md)、[2-4 資料處理、濾波與儲存](../tutorial/2-4-資料處理、濾波與儲存.md)、[2-5 鋰電池與電壓量測](../tutorial/2-5-鋰電池與電壓量測.md)

| ESP32 GPIO | NodeMCU Pin | Signal | Dir | Connected To |
| :--- | :--- | :--- | :--- | :--- |
| IO21 | 33 | `I2C_SDA` | 雙向 | U2、U5 |
| IO22 | 36 | `I2C_SCL` | 輸出 | U2、U5 |
| IO23 | 37 | `SPI_MOSI` | 輸出 | U4 |
| IO19 | 31 | `SPI_MISO` | 輸入 | U4 |
| IO18 | 30 | `SPI_SCK` | 輸出 | U4 |
| IO5 | 29 | `SPI_CS` | 輸出 | U4（開機時內建上拉） |
| IO32 | 7 | `RECOVERY` | 輸出 | Q2 閘極（R5 下拉），HIGH 點火 |
| IO25 | 9 | `BUZZER` | 輸出 | BZ1 |
| IO27 | 11 | `LED_LIFTOFF` | 輸出 | R1 → D1（紅） |
| IO13 | 15 | `LED_STATUS` | 輸出 | R2 → D2（綠） |
| IO26 | 10 | `HATCH_LIFTOFF` | 輸入 | SW2 腳 2，內建上拉（`INPUT_PULLUP`） |
| IO33 | 8 | `VBAT_SENSE` | 輸入（ADC1_CH5） | R3 / R6 分壓 |

其餘 GPIO 標示為不連接（no-connect）；IO6–IO11（SD0–SD3、CMD、CLK）接模組內部 flash，不可使用。

韌體的腳位定義在 [firmware/config.h](../firmware/config.h)；修改電路時須同步修改該檔與本表。

## 4. Symbol & Footprint Library
教學：[4-2 封裝與 3D 模型](../tutorial/4-2-封裝與-3D-模型.md)

符號依 datasheet 與 [datasheets/README.md](datasheets/README.md) 重新建立；腳位電氣類型（input / output / bidirectional / tri_state / power）與 global label 形狀一致。

| Symbol | Ref | Footprint（`avionics:`） | 3D Model |
| :--- | :--- | :--- | :--- |
| `NodeMCU-32S` | U | `Module_NodeMCU-32S_Socket`（2 × 19 排母，列距 22.86 mm） | `PinSocket_1x19` × 2 |
| `GY-BMP280` | U | `Module_GY-BMP280_Socket`（1 × 6 排母） | `PinSocket_1x06` |
| `GY-521_MPU6050` | U | `Module_GY-521_Socket`（1 × 8 排母） | `PinSocket_1x08` |
| `MicroSD_Card_Module` | U | `Module_MicroSD_SPI_Socket`（1 × 6 排母） | `PinSocket_1x06` |
| `Mini560` | U | `Module_Mini560`（黏在板上；焊盤取最近的孔：橫 0 / 25.4、直 0 / 2.54 / 12.7 / 15.24 mm，F.Fab 小圓為模組實際孔位） | `Module_Mini560`（自製簡化） |
| `Battery_2S_Stack` | BT | `Battery_LiPo_2S_30x42_Leads`（四隻腳在 30 mm 邊，間距 5.08 mm） | `Battery_LiPo_2S_30x42`（自製簡化） |
| `IRLZ44N` | Q | `TO-220-3_Horizontal_TabUp`（1 = G、2 = D、3 = S，腳距 2.54 mm；彎下平躺，不鑽固定孔） | KiCad 標準 |
| `Liftoff_Pin` | SW | `PinHeader_1x03_P2.54mm_Vertical` | KiCad 標準 |
| `SW_SPST` | SW | `SW_Slide-03_Wuerth-WS-SLTV_10x2.5x6.4_P2.54mm`（暫定） | 自製簡化 |
| `R` | R | `R_Axial_DIN0204_L3.6mm_D1.6mm_P2.54mm_Vertical` | KiCad 標準 |
| `C` | C | `C_Disc_D5.0mm_W2.5mm_P5.08mm` | KiCad 標準 |
| `C_Polarized` | C | `CP_Radial_D5.0mm_P2.54mm` | KiCad 標準 |
| `LED` | D | `LED_D5.0mm`（D1 紅）、`LED_D5.0mm_Green`（D2 綠） | KiCad 標準，綠色版只改顏色 |
| `Buzzer_Active` | BZ | `Buzzer_12x9.5mm_P7.62mm` | KiCad 標準 |
| `Conn_2P_Polarized` | J | 無（飛線接頭，不進 PCB）；腳 1 = +、腳 2 = −，型號寫在 Value | — |
| `+3.3V`、`+5V`、`+BATT`、`GND`、`PWR_FLAG` | #PWR / #FLG | — | — |

電容、電解電容與蜂鳴器 footprint 的腳距已改為 2.54 mm 的整數倍，以對齊洞洞板孔位。

## 5. Board Size
教學：[4-3 洞洞板佈線](../tutorial/4-3-洞洞板佈線.md)

| Board | Width | Length / Height |
| :--- | :--- | :--- |
| MAIN BOARD | 28 mm | 80 mm |
| HATCH BOARD | 13.6 mm | 46.4 mm |
| Battery Module | — | 黏在 MAIN BOARD 上（BT1 30 × 40 mm（303040 ×2）、U3 30 × 18 mm） |

使用雙面洞洞板（兩面都可焊），厚 1.4 mm（航電艙卡槽 1.6 mm）。3D 模型不畫洞洞板的孔（孔只影響外觀，檔案會大很多），孔位看下面的佈局圖。尺寸為 2026-12-29 實量，PCB 外框相同。

**同一個孔的正反面要「把孔填滿焊錫」才會導通**，只在一面點錫不算。換一批洞洞板時，先拿一個孔試。

![洞洞板佈局](../docs/images/electronics/perfboard-layout.svg)

照下面的佈線圖焊接（與 KiCad PCB 相同）：

![洞洞板佈線](../docs/images/electronics/perfboard-wiring.svg)

- **黃色有編號的孔共 17 個，要填滿焊錫**；焊完每一個都用電表確認正反面導通。13 號就是 R5 的腳 1。
- 正面零件（U1、U2、U3、Q2、BZ1）的腳從背面焊，背面的 U4、U5 從正面焊，因為另一面被插座或零件擋住。
- **順序**：先焊 U4、U5 的排母與正面的線（含 1–17 號孔），再裝 BZ1、Q2、U3。這些零件會蓋住部分焊點與孔 1–3；`+BATT` 有一段從 U3 下方經過，要用有皮的線並貼絕緣膠帶。
- **點火電流走粗線**：電池 A+ → J1 → Q2.D，以及 Q2.S → 電池 B−，都用粗的絕緣線直接接，不經過填錫孔。
- 走在兩排孔中間的線要用有皮的線。
- 圖上每一面的線都不交叉，只有 Q2.S → 電池 B− 的粗線從其他線上面跨過。

飛線接線圖由原理圖網表產生，線只表示「哪兩點要接」，不是走線路徑；畫成彎的是為了避開其他焊點，實際走線自行決定。4、5、14 號與電池、J1、J2 的線沒有畫在圖上，請照圖右側的接線表接：

![飛線接線圖](../docs/images/electronics/wiring-airwires.svg)

在 KiCad 裡也能看飛線：PCB 編輯器右側「外觀 → 物件 → 飛線」打開後，還沒接的焊點之間會顯示細線。

> 〔待補照片 P2〕主板正面 → `docs/images/photos/main-front.jpg`

> 〔待補照片 P3〕主板背面（焊點、飛線、電池） → `docs/images/photos/main-back.jpg`

> 〔待補照片 P4〕艙門板 → `docs/images/photos/hatch.jpg`

## 6. Charging
教學：[2-6 降壓、供電與充電](../tutorial/2-6-降壓、供電與充電.md)

充電器為地面設備，不在航電原理圖內；選配充電器另畫在 [kicad/charger.kicad_sch](kicad/charger.kicad_sch)（[PDF](exports/charger.pdf)）。

- 使用兩個 Type-C 充電模組，各充一顆電芯。
- 電池直接焊在板上，充電口為 J2（Molex 4P 母），兩顆電芯各自用一個 1S 充電模組充電，不需要平衡板。
- 充電前先把 SW1 切到 OFF，並拔掉 e-match（J1）。
- 充電器 A（電芯 A）：+ → J2 腳 1（+BATT），− → J2 腳 2（`BAT_SW_A`）。
- 充電器 B（電芯 B）：+ → J2 腳 3（`BAT_SW_B`），− → J2 腳 4（GND）。
- 選配充電器：Molex 4P 公頭接兩個 USB-C 1S 充電模組；材料見 [bom](../bom/README.md)。
- **禁止在 SW1 ON 時充電**：串聯狀態下兩個充電器若共用 USB 地（同一個充電頭或電腦），會把電芯 B 短路。
- 航電負載一直接在 +BATT / GND 上：兩個充電器共地時，A− 與 GND 相連，航電會由電芯 A（約 4 V）供電、從充電器 A 抽電，可能無法正常結束充電。建議兩個充電器用各自獨立的 USB 電源。
- 充電電流須 ≤ 1C（300 mA）：TP4056 類模組預設 1 A（R_PROG 1.2 kΩ）超過 3C，**須把 R_PROG 換成 4.7 kΩ（約 250 mA）**，或改用可設定電流的充電模組。

## 7. Known Issues
- **U4、U5 的背面安裝**：PCB 焊盤的腳位順序正確（2026-12-29 確認），照 PCB 編號接線即可。模組元件面朝主板。KiCad 3D 只有排母、沒有模組本體；插上前仍要對照模組印字的 VCC / GND，插反會接錯電源。
- **干涉檢查（2026-12-23，板厚 1.4 mm，KiCad 3D 對 `bay.stl`）**：模組之間、模組與航電艙沒有干涉，最外緣半徑 21.5 mm（箭身內半徑 25 mm；LED 頭伸出到 24.5 mm）。要注意四點：
  - 電池底邊要離主板底邊 2 mm 以上（下方卡槽會碰到），並往遠離艙門板的方向移 1.3 mm。
  - 正面零件的焊腳會從背面凸出約 1.6 mm，剛好在電池下方：剪短並貼絕緣膠帶，不可刺到電芯。
  - U4 元件面朝向電池：KiCad 3D 沒有模組本體，U4 元件與電池的間隙要用實物確認，不可壓到電芯。
  - 蜂鳴器頂端與上方卡槽重疊約 0.5 mm，往下移一格（2.54 mm）即可；現在的佈線沒有移動 BZ1，要移的話需重接 BZ1 的兩條線並重畫 PCB。
- **Q2 往上彎**（背離 U3）：往下彎會壓到降壓模組。散熱片與汲極相通，要貼絕緣膠帶，不可碰到 U4 的焊點。
- **KiCad PCB 的層**：`F.Solder` / `B.Solder` 是主板正面與背面的線；`F.Wire` / `B.Wire` 只用來畫板間飛線與 Q2.S → 電池 B− 的粗線，板間的路徑只是示意。
- **SW1 只規定類型**：滑動開關（3 腳、2.54 mm），承載全部電池電流（含 e-match 點火電流），選額定 ≥ 3 A 的即可；不指定型號，footprint 為代表。
- **模組尺寸未實測**：GY-BMP280、GY-521、MicroSD 模組的排針位置與外形須以實物量測確認；Mini560 孔位取自商品圖（EN 腳未畫）。
- **BT1 封裝尺寸沿用舊值**：實際電芯為 303040（30 × 40 mm），KiCad 封裝與 3D 模型仍是 30 × 42 mm（`LiPo_2S_30x42`），多 2 mm 不影響擺位與干涉檢查；四隻腳的位置（30 mm 邊、間距 5.08 mm）為假設，焊上前對照實物。
- **蜂鳴器腳距**假設 7.62 mm、LED 假設 5 mm，須以實物確認。
- **BZ1 由 GPIO 直接驅動**（3.3 V）：實測音量正常。
- **e-match 點火與電芯 PCM**：2026-12-12 實測以真的 e-match 測試點火，航電沒有斷線或重開機，PCM 沒有跳脫；點火迴路不串限流電阻。
- **PCB 已接完**（2026-12-29，KiCad 10.0.8）：未連接 0、ERC 0；線與線、線與焊盤的間距沒有錯誤。照這份佈線的實體板還沒有焊過。DRC 剩下 107 個錯誤、38 個警告，沒有關閉任何規則：
  - 零件外框重疊 23 個、焊腳在別的零件外框內 64 個：KiCad 把 U4、U5、BT1 當成在正面，但實際在背面；U1 下方本來就會放零件。能否放得下看干涉檢查。
  - 銅線離板邊太近 20 個：都是跨出板邊的線，即板間飛線、電池引線（BT1 的腳畫在板外）。
  - 絲印重疊或太靠近 38 個警告：洞洞板沒有絲印。
