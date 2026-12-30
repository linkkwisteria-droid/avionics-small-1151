# avionics-small-1151/ground-station

## Overview
地面站：`python ground-station/start.py` 開啟瀏覽器到**大廳**，從大廳進入**飛行控制室**（連線航電、建立任務、即時監控與控制、HIL / SIL）或**任務檔案室**（`data/` 任務管理、回放、OpenRocket 模擬）。每一頁最下方的橫幅都能回大廳。

**Notes**
- 電腦需求：Windows / macOS / Linux，Python 3.8 以上，任何現代瀏覽器。套件：`pip install pyserial`（連線航電）；OpenRocket 比對圖另需 `pip install numpy matplotlib`。前端不用網路（發射場可能沒有網路），只有「天氣」會連 Open-Meteo。
- `protocol.py` 由 [firmware/protocol_gen.py](../firmware/protocol_gen.py) 產生，**勿手動修改**；`protocol.yaml` 改過就在 `firmware/` 執行 `python protocol_gen.py`。
- 狀態以航電為準：地面站關掉重開、重新連線後，航電會重送 `HEADER` → `PARAM_DUMP` → `STATUS`，畫面就會恢復。
- 正式數據是結束任務後下載的 `data/<類別>/<任務編號>/`；`logs/` 只是收到的原始 record 備份（不進 git）。
- 設計見 [docs/design/](../docs/design/README.md)：05（飛行控制室）、06（任務檔案室與回放）、08（終端機指令）。
- 顏色與字級全部在 `web/style.css` 的 `:root`（A / B / C / D 四個主色、紅黃綠、白灰字級），canvas 也從那裡讀；改顏色只改這裡。

## Links
- 教學：[3-9 地面站](../tutorial/3-9-地面站.md)
- [Python](https://www.python.org/downloads/)
- [pyserial](https://pyserial.readthedocs.io/)：serial 連線
- [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)：WebSocket（`ws.py` 自己實作）
- [OpenRocket](https://openrocket.info/)：模擬

## Contents
1. [File Structure](#1-file-structure)
2. [使用方式](#2-使用方式)
3. [架構](#3-架構)
4. [命令列工具](#4-命令列工具)

---

## 1. File Structure
```text
ground-station
├─start.py          # 入口：HTTP + WebSocket 伺服器（127.0.0.1:8150），大廳 /、飛行控制室 /fcr、任務檔案室 /archive、回放 /replay、/api
├─mcc.py            # 飛行控制室後端：自動找航電、心跳、指令與 ACK、建立任務、結束後下載 → 檢查 → MISSION_DONE → 轉檔
├─sil.py            # SIL 虛擬航電：韌體狀態機（fsm.h）的 Python 版本
├─hil.py            # HIL / SIL 數據播放：依航電狀態送出 HIL_IMU / HIL_BARO
├─archive.py        # 任務檔案室：data/ 四類任務、移動、改名、模擬清單
├─export.py         # 任務檔 .bin → CSV＋JSON（也可單獨執行）
├─openrocket.py     # OpenRocket 匯出 CSV → 感測器層級 CSV＋比對圖（也可單獨執行）
├─sensor_csv.py     # 感測器層級 CSV 讀寫
├─paramfile.py      # 參數檔 params/<名稱>.params.json：匯出、列出、匯入規則（03 §3.3）
├─codec.py          # record 編碼 / 解碼、CRC16、密碼雜湊、單位換算（全部查 protocol.py）
├─ws.py             # 最小的 WebSocket
├─protocol.py       # 由 protocol.yaml 產生，勿手動修改
├─web               # 前端（純 HTML / JS / CSS，不用編譯）
│  ├─index.html     # 大廳
│  ├─fcr.html       # 飛行控制室：大螢幕 65%、直立面板 25%、桌面 10%
│  ├─archive.html / archive.js   # 任務檔案室：一台電腦，視窗內有 4 類任務、OpenRocket 模擬與回放
│  ├─replay.html / replay.js     # 回放（在檔案室的視窗裡開啟）：任務資訊、數值、圖表、播放控制
│  ├─shared.js      # 各頁共用：視窗、http、底部橫幅、OpenRocket 匯出教學
│  ├─style.css / pages.css       # 顏色與字級（:root）/ 大廳、檔案室、回放版面
│  ├─app.js         # FCR：狀態、儀表、圖表、警報、任務（建立、結束、存檔）、連線、密碼
│  ├─console.js     # FCR 控制台：指示燈、數字顯示、透視桌面、直接控制按鈕
│  ├─screen.js      # FCR 大螢幕各區塊的詳細視窗
│  ├─sound.js       # 操作音效與警報聲（WebAudio 合成）
│  ├─system.js      # 參數視窗內的工具：測試點火、SD 清單、校準精靈
│  └─term.js        # 終端機：指令表、輸入輔助、模糊比對
├─logs              # 收到的原始 record（不進 git）
└─README.md
```

## 2. 使用方式
![飛行控制室](../docs/images/ground-station/fcr-flight.png)

```powershell
pip install pyserial numpy matplotlib
```
```powershell
python ground-station/start.py
```
- 自動開啟瀏覽器 `http://127.0.0.1:8150`。參數：`--port 8150`、`--no-browser`。
- 同一台電腦只跑一個地面站：已經在執行時再啟動，只會開瀏覽器到原本那個（要重新啟動，先在原本的視窗按 Ctrl+C）；port 被其他程式占用時會說明並結束，可改用 `--port`。
- **連線航電**：進入飛行控制室後自動尋找：先試航電 WiFi（電腦先加入熱點，SSID = 裝置名稱，預設 `avionics-small-1151`，密碼 `12345678`），再試每個 serial port。只有一台就直接連上；多台會跳出選擇視窗（任務名稱、建立時間、port、裝置名稱）。沒找到就繼續等，也可以在「通訊設定」手動連線。
- serial 連線時航電會關閉 WiFi（省電、避免兩個 MCC）；拔掉 USB 3 s 後 WiFi 自動重開。
- 常用操作：

| 操作 | GUI | 終端機 |
| :--- | :--- | :--- |
| 建立任務 | 大螢幕「任務狀態」→ 建立任務（選任務類型：實際飛行 / 實際測試 / HIL / SIL；沒連線時只能 SIL） | `mission new` |
| 修改參數 | 點桌面上的參數按鍵或它上方的說明牌 | `param set <參數> <值>` |
| 回收致能 | 桌面紅色 REC 按鈕 → 確認＋密碼 | `recovery on` / `recovery off` |
| ARM / DISARM | 紅色 ARM 按鈕 → 確認＋密碼（ARMED 時為 DISARM）；實際飛行任務的備援計時器關閉時，航電會拒絕 ARM（`SAFETY`） | `arm` / `disarm` |
| NO-GO | 紅色 NO-GO 按鈕、`Space` | `nogo` |
| 結束任務並存檔 | 紅色 END 按鈕 → 確認＋密碼 → 自動下載、檢查、存檔 | `mission end`（之後手動：`mission save`） |
| 測試點火 | 桌面「測試點火」按鈕，或飛行與安全 → 測試點火 | `fire test` |
| 校準 | 校準系統 → 校準精靈 | `cal gyro`、`cal acc`、`cal vbat` |
| 從 OpenRocket 帶入參數 | 飛行與安全 → 最上方選模擬（自動填入） | — |
| 開終端機 | 桌面中央的終端機、`` ` ``；`Esc` 關閉 | — |
| 回放 | 存檔完成視窗的「回放」，或任務檔案室 → 類別 → 回放 | — |

- 危險操作（🔑）有任務時要輸入建立任務時設定的密碼；忘記密碼按密碼欄旁的「忘記密碼」（確認兩次後直接設定新密碼）。
- 警報：`CAUTION` / `WARNING` 時「警報確認」按鈕閃爍、環境光變色、發出提示音或警報聲（沒有靜音），按「警報確認」停止。
- 天氣與 `QNH`：開啟飛行控制室就抓天氣（每 10 分鐘，失敗每分鐘重試），`ARMED` 前自動寫入 `QNH`；手動改 `QNH` 後不再自動覆蓋（校準系統 →「改回自動」）。HIL / SIL 任務不抓天氣。
- 高度一律是海拔（`QNH` 換算）。
- **HIL**：航電接 serial，建立 HIL 任務並選模擬，地面站立刻開始注入；照常 ARM，`ARMED` 後倒數 3 s 播放飛行段。HIL 點火只看 `RECOVERY_ENABLE`（不看實體插銷）：桌上測試保持關閉，要測輸出時才打開，J1 不接或只接模擬 e-match。
- **SIL**：不接航電也能練習整個流程：建立 SIL 任務 → ARM → 等飛行結束 → END → 存檔 → 回放。
- **OpenRocket 模擬**：任務檔案室 → OpenRocket 模擬 → 比對圖（自動轉換）。匯出格式不對時會跳出匯出教學；匯出方式也見 [simulation/README.md](../simulation/README.md)。

![任務檔案室](../docs/images/ground-station/archive-list.png)

## 3. 架構
```text
ESP32 ─serial / WiFi WS─► mcc.py ─JSON over WS (/ws)─► 瀏覽器（web/）
        binary record      │ codec.py：解碼、單位換算、事件說明
（或 sil.py 虛擬航電）       │ 指令：瀏覽器送 {name, args, password} → 密碼轉 CRC32 → CMD record → 等 ACK（5 s）
                           │ 結束任務：FILE_GET → data/<類別>/<編號>/.bin.part → export.verify → MISSION_DONE → export
                           └ archive.py / export.py / openrocket.py：任務檔案室與回放的 /api
```
- **解碼只寫一次**：全部在 Python（`codec.py`），瀏覽器只收 JSON；名稱、範圍、單位都從 `/protocol.json`（= `protocol.py`）查表，沒有另寫對照表。
- **單位換算**（`codec.Units`）：加速度扣偏移乘比例、陀螺儀扣零點、軸向依 `IMU_AXIS_UP`、高度先剔除氣壓突波（`Median5`，與韌體相同），再用 `QNH` 的標準大氣公式換成海拔；垂直速度由海拔微分。不計算姿態。
- **任務密碼**：地面站送出 UTF-8 字串的 CRC32（zlib）；只防誤觸，不是加密（07 #19）。

## 4. 命令列工具
不開網頁也能轉檔：
```powershell
python ground-station/export.py data/flight/20261212093000/20261212093000.bin
```
```powershell
python ground-station/openrocket.py simulation/small-rocket-1151/openrocket/<名稱>.csv --plot
```
- `export.py`：輸出 `<編號>.csv`、`<編號>.json` 在 `.bin` 旁邊（格式見 [data/README.md](../data/README.md)）。
- `openrocket.py`：輸出 `simulation/<模擬>/sensor/<名稱>.csv`，`--plot` 另存 `plot/<名稱>.png`；沒有落地事件時加 `--extend-descent <m/s>`。
