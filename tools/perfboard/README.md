# 洞洞板編輯器 (perfboard editor)

KiCad 的 PCB 編輯器是為印刷電路板設計的，用在洞洞板上很不順手。這個小工具專門用來規劃洞洞板的佈線：從 KiCad 原理圖匯入元件和網路，把元件放到 2.54 mm 的孔格上，用焊錫和跳線接起來，並且隨時檢查哪些網路還沒接、有沒有短路。

```
python tools/perfboard/serve.py
```

操作方式看 [HELP.md](HELP.md)（工具裡「使用教學」顯示的也是這份）。

## 需要

- Python 3.8 以上（只用標準函式庫）
- KiCad 8 以上：匯入原理圖用 `kicad-cli`，匯出 3D 用 KiCad 附的 Python（`pcbnew`）。會自動從登錄檔和 `Program Files` 找；找不到的話設定環境變數 `PERFBOARD_KICAD_BIN` 指到 KiCad 的 `bin` 資料夾。
- Chrome 或 Edge

## 檔案

| 檔案 | 內容 |
|---|---|
| `serve.py` | 本機伺服器：提供網頁，以及讀寫檔案、呼叫 kicad-cli 的 API。只開在 127.0.0.1，路徑限制在專案資料夾內 |
| `kicadlib.py` | 找 KiCad、解析 s-expression、netlist、封裝和 fp-lib-table |
| `export3d.py` | 用 KiCad 的 Python 把洞洞板轉成暫時的 `.kicad_pcb`，之後交給 `kicad-cli pcb export step/glb/...` |
| `web/` | 介面（純 HTML/JS，不用編譯）。`doc.js` 資料模型和連線計算、`view.js` 畫圖、`main.js` 介面和操作、`dialogs.js` 各種對話框、`prefs.js` 偏好設定（主題、字體大小、圖層顏色，存在瀏覽器的 localStorage） |
| `HELP.md` | 使用說明 |

設計檔建議放在 `hardware/electronics/perfboard/*.perfboard.json`，3D 輸出放 `hardware/electronics/exports/`（只放 STEP 等 3D 檔）；匯出時勾「保留 .kicad_pcb」的話，板子檔預設存到 KiCad 專案資料夾 `hardware/electronics/kicad/perfboard_<名稱>.kicad_pcb`，3D 模型路徑用 `${KIPRJMOD}`。

## 存檔格式（`.perfboard.json`，version 1）

```json
{
  "format": "perfboard",
  "version": 1,
  "board": { "cols": 50, "rows": 36, "pitch_mm": 2.54, "plated": true, "thickness_mm": 1.6 },
  "outline": [[5, 3], [30, 3], [30, 30], [5, 30]],
  "source": { "schematic": "hardware/electronics/kicad/avionics.kicad_sch" },
  "components": [
    { "ref": "C1", "value": "100n", "footprint": "avionics:C_Disc_...", "onBoard": true,
      "placed": true, "pos": [20, 15], "rot": 1, "back": false,
      "pins": [{"num": "1", "name": "", "at": [0, 0]}, {"num": "2", "name": "", "at": [2, 0]}],
      "body": [-0.41, -0.59, 2.38, 0.59], "model": null, "fpModel": "${KIPRJMOD}/3dmodels/..." }
  ],
  "nets": [{ "name": "GND", "nodes": [["C1", "2", ""], ["U1", "14", "GND_14"]] }],
  "wires": [
    {"layer": "B1", "points": [[20, 8], [20, 9], [20, 10]]},
    {"layer": "B2", "points": [[23, 8], [23, 17], [20, 17]]}
  ],
  "view": { "zoom": 1, "flip": false, "vis": { "board": "semi", "F1": "solid" } }
}
```

- 座標單位都是「孔」，孔 `(c, r)` 的中心在 `(c × 2.54, r × 2.54)` mm。
- `outline` 是角落座標，角落 `(i, j)` 在孔 `(i, j)` 左上方半格，所以每個孔都明確落在邊框內或外。
- 元件腳位 `at` 相對元件原點；先依 `back` 左右鏡像，再順時針轉 `rot × 90°`。
- `wires.layer`：`F1`/`B1` 焊錫（經過的孔全部相連），`F2`/`B2` 下層有皮線、`F3`/`B3` 上層有皮線（只有兩端相連）。
- `nets` 是匯入當下原理圖 netlist 的快照，原理圖改了就重新匯入。
