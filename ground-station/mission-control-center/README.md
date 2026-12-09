# avionics-small-1151/ground-station/mission-control-center

## Overview
Mission Control Center（MCC）：從 `mcc.py` 啟動，經 serial 或 WiFi 連上航電，在瀏覽器裡監控與控制；每個航電指令都有 GUI 與終端機兩種入口。目前只有 FCR（Flight Control Room），介面已定案（2026-12-09）。

**Notes**
- 需要 Python 3.8 以上與 `pyserial`（`pip install pyserial`）；其餘只用標準函式庫，瀏覽器不需要網路（發射場可能沒有網路）。
- `protocol.py` 由 [firmware/avionics/protocol_gen.py](../../firmware/avionics/protocol_gen.py) 產生，**勿手動修改**；`protocol.yaml` 改過就在 `firmware/avionics/` 執行 `python protocol_gen.py`。
- 狀態以航電為準：MCC 關掉重開、重新連線後，航電會重送 `HEADER` → `PARAM_DUMP` → `STATUS`，畫面就會恢復。
- 收到的原始 record 另存在 `logs/`（不進 git）；正式數據以 SD 卡為準。
- 設計見 [docs/design/05-mission-control-center.md](../../docs/design/05-mission-control-center.md)（還沒做的功能列在 §0）；指令與 GUI 位置對照見 [08-terminal.md](../../docs/design/08-terminal.md)。
- 顏色與字級全部在 `web/style.css` 的 `:root`（A / B / C / D 四個主色、紅黃綠、白灰字級），canvas 也從那裡讀；改顏色只改這裡。

## Links
- [pyserial](https://pyserial.readthedocs.io/)：serial 連線（也支援 `socket://` 網址，假航電用）
- [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455)：WebSocket（`ws.py` 自己實作）

## Contents
1. [File Structure](#1-file-structure)
2. [使用方式](#2-使用方式)
3. [架構](#3-架構)
4. [不接硬體測試](#4-不接硬體測試)

---

## 1. File Structure
```text
mission-control-center
├─mcc.py            # 主程式：HTTP + 瀏覽器 WebSocket、serial / WiFi 連線、指令與 ACK 配對、原始數據存檔
├─codec.py          # record 編碼 / 解碼、CRC16、密碼雜湊、事件說明、單位換算（全部查 protocol.py）
├─hil.py            # HIL 注入：讀 data/sim/ 的感測器層級 CSV，依航電狀態播放並送出 HIL_IMU / HIL_BARO
├─ws.py             # 最小的 WebSocket（伺服器端給瀏覽器、客戶端連 ESP32）
├─protocol.py       # 由 protocol.yaml 產生，勿手動修改
├─web               # 前端（純 HTML / JS / CSS，不用編譯）
│  ├─index.html     # FCR 版面：大螢幕 65%、直立面板 25%、桌面 10%（05 §3）
│  ├─style.css      # 顏色（A / B / C / D、紅黃綠）、字級全部在 :root；版面
│  ├─console.js     # 中央控制台：直立面板（指示燈、數字顯示）、透視桌面、直接控制、通知
│  ├─rocket3d.js    # 姿態估算（互補濾波）、大螢幕 3D 火箭、面板姿態球
│  ├─screen.js      # 大螢幕各區塊點進去的視窗：任務詳細資訊、任務剖面說明、圖表與 3D 顯示設定
│  ├─system.js      # 參數視窗內的工具：測試點火、SD 檔案下載、校準精靈、休眠 / 重開機
│  ├─app.js         # 狀態、儀表、圖表、任務剖面、警報、視窗（密碼、確認碼、參數、建立任務、ARM）
│  └─term.js        # 終端機：指令表、輸入輔助、模糊比對
├─logs              # 收到的原始 record（mcc-YYYYMMDD-HHMMSS.bin），不進 git
└─README.md
```

## 2. 使用方式
```powershell
pip install pyserial
python ground-station/mission-control-center/mcc.py
```
- 會自動開啟瀏覽器 `http://127.0.0.1:8150`。參數：`--serial COM5`（啟動就連線）、`--wifi 192.168.4.1`、`--port 8150`、`--no-browser`。
- **有線**：點桌面的「通訊設定」按鍵 → 選 serial port → 連線（921600 baud）。開啟 port 時不拉 DTR / RTS，避免 NodeMCU 自動重開機。
- **無線**：電腦加入 `AVIONICS-xxxx` 熱點 → 「通訊設定」→ 連線 WiFi（`192.168.4.1:81`）。
- serial 有資料時一律以 serial 為準，WiFi 收到的封包全部忽略；serial 3 s 沒資料就改用 WiFi，並重新宣告 MCC（`HELLO`）。
- 常用操作：

| 操作 | GUI | 終端機 |
| :--- | :--- | :--- |
| 建立任務 | 任務設定 → 建立任務 | `mission new` |
| 開始記錄 | 桌面「記錄」按鈕（記錄中會亮），或數據設定 → `LOG_ENABLE` | `log on` |
| 修改參數 | 點桌面上的參數按鍵或它上方的說明牌 | `param set <參數> <值>` |
| 重新讀取參數 | 通訊設定 → 重新讀取參數 | `param refresh` |
| ARM / DISARM | 紅色 ARM 按鈕 → 確認＋密碼視窗（ARMED 時為 DISARM，不需密碼） | `arm` / `disarm` |
| NO-GO | 紅色 NO-GO 按鈕、`Space` | `nogo` |
| 測試點火 | 安全設定 → 測試點火 | `fire test` |
| 下載 SD 檔案 | 數據設定 → SD 卡檔案 → 下載（存到 `data/raw/`） | `file list`、`file get <檔名>`、`file stop` |
| 校準 | 校準系統 → 陀螺儀 / 加速度計六面 / 電池電壓 | `cal gyro`、`cal acc`、`cal vbat` |
| HIL | 模擬設定 → 載入 → 打開護蓋 → GO | `hil load [檔名]`、`hil start`、`hil stop`、`hil status` |
| 開終端機 | 桌面中央的終端機、`` ` ``；`Esc` 關閉 | — |

- 沒有權限分級：建立任務時只填負責人與密碼。危險操作（ARM、測試點火、結束任務、恢復預設參數、定時休眠、重新開機、開始 HIL、修改 `RECOVERY_ENABLE`，參數表與終端機以 🔑 標示）會要求輸入這組密碼，並向航電索取 6 位數確認碼、重新輸入後才送出；還沒有任務時只要確認碼。
- 警報：`CAUTION` / `WARNING` 時桌面「警報確認」按鈕閃爍、環境光變色；按下確認。**預設靜音**，要聲音請點面板左側的「靜音」燈關閉靜音。
- **HIL**：先用 [Data Center](../data-center/README.md) 把 OpenRocket CSV 轉到 `data/sim/`，再在 STANDBY 按 GO。之後照常 ARM，`ARMED` 後倒數 3 s 自動播放飛行段；流程見 05 §9.1。HIL 時離架只看注入的加速度；點火仍看**實體**插銷＋`RECOVERY_ENABLE`，桌上模擬插著實體插銷就只會記錄 `RECOVERY_WOULD_FIRE`。

## 3. 架構
```text
ESP32 ─serial / WiFi WS─► mcc.py ─JSON over WS (/ws)─► 瀏覽器（web/）
        binary record      │ codec.py：解碼、單位換算、事件說明
                           │ 指令：瀏覽器送 {name, args, password, confirm}
                           │       → 密碼轉 CRC32 → CMD record → 等 ACK（5 s）→ 回覆瀏覽器
                           └ logs/*.bin：收到的原始 record
```
- **解碼只寫一次**：全部在 Python（`codec.py`），瀏覽器只收 JSON；名稱、範圍、單位都從 `/protocol.json`（= `protocol.py`）查表，沒有另寫對照表。
- **單位換算**（`codec.Units`）：加速度扣 `ACC_OFS_*` 乘 `ACC_GAIN_*`、陀螺儀扣 `GYRO_BIAS_*`、軸向加速度依 `IMU_AXIS_UP`、高度用 `QNH` 的標準大氣公式；收到 `GROUND_ZERO` 事件後高度改為離地高度。速度為高度微分加上顯示用濾波（只影響畫面）。
- **任務密碼**：MCC 送出 UTF-8 字串的 CRC32（zlib）；只防誤觸，不是加密（見 07 #19）。

## 4. 不接硬體測試
用暫時性的假航電 [tools/fake-avionics](../../tools/fake-avionics/README.md)（正式 SIL 完成後刪除）：
```powershell
python tools/fake-avionics/fake_avionics.py --auto-launch 5
```
```powershell
python ground-station/mission-control-center/mcc.py --serial socket://127.0.0.1:7000
```
WiFi 路徑：在 MCC 終端機輸入 `link wifi 127.0.0.1:8081`。
