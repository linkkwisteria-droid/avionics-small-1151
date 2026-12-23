# CLAUDE.md

115-1 小火箭公版航電。範例＋教學專案，所有文件與 GUI 使用繁體中文（程式碼識別字用英文）。

## 先讀
- 設計規格：[docs/design/](docs/design/README.md)，實作以此為準。
- 介面與協定的唯一來源：[firmware/protocol.yaml](firmware/protocol.yaml)。
- 硬體與腳位：[electronics/README.md](electronics/README.md#3-pin-assignment)。
- README 格式：[docs/README.md](docs/README.md#2-readme-格式)。

## 規則
- **協定只改 `protocol.yaml`**：參數、record、指令、事件、錯誤碼都在這裡定義，再用 `protocol_gen.py` 產生 C / Python / JS / Markdown。不要手動修改產生出來的檔案，也不要在程式中另外寫一份對照表。
- 修改 record 欄位、參數型別或編號時，`protocol.yaml` 的 `version` 加 1；只能新增編號，不可重複使用。
- **設計有變就同步更新 `docs/design/`**；尚未定案的事項寫進 `docs/design/07-open-questions.md`。
- 程式碼越小越好、不重複：相同功能只寫一次（例如 SD、serial、WiFi 共用同一個 record 編碼器；參數一律走查表）。
- 原始數據（SD 卡與 `data/<類別>/<任務編號>/` 的 `.bin`、`simulation/*/openrocket/` 的 OpenRocket 匯出檔）永不修改；處理結果另存（CSV＋JSON、`sensor/`、`plot/`）。
- 安全：`RECOVERY`（IO32）只有以下兩種情況可以輸出，其餘一律 LOW。動到點火相關程式碼（`pyro.h`、`fsm.h`）時要特別說明。
  - **飛行點火**：只在 `APOGEE`、每次飛行只決定一次；實體離架插銷已拔出且 `RECOVERY_ENABLE` 開啟（雙保險）才輸出，否則只記錄 `RECOVERY_WOULD_FIRE`。**HIL 任務不看實體插銷，只看 `RECOVERY_ENABLE`**（v7 起；離架與飛行都靠注入的數據判斷）：桌上 HIL 只要 `RECOVERY_ENABLE` 關閉就不會點火，要測輸出時打開並接一顆真的 e-match（放在安全處、不裝進傘艙）。SIL 在電腦上執行，沒有實體輸出。
  - **測試點火**：只在 `STANDBY`；任務密碼（有任務時）＋實體離架插銷已拔出；不需要 `RECOVERY_ENABLE`。
  - 輸出時間一律為 `PYRO_FIRE_MS`，由硬體計時器拉回 LOW。

## 資料夾
| 路徑 | 內容 |
| :--- | :--- |
| `electronics/` | 電路（KiCad 10）：`kicad/`、`exports/`、`datasheets/` |
| `bom/` | 材料與工具清單：`parts.csv`、`tools.csv`；改原理圖時同步更新 |
| `bay/` | 航電艙與鑽孔治具：`.SLDPRT`（SolidWorks 2018）＋`.stl`，不放組合件 |
| `firmware/` | 正式韌體（Arduino sketch，`firmware.ino`） |
| `ground-station/` | 地面站（Python + HTML）：`start.py` 開啟大廳 → 飛行控制室（MCC）、任務檔案室（回放、OpenRocket 模擬）；SIL 虛擬航電 `sil.py` |
| `simulation/` | 每個模擬一個資料夾：`.ork`、推進器 `.eng`、`openrocket/`（OpenRocket 匯出，原始）、`sensor/`、`plot/` |
| `data/` | `flight` / `test` / `hil` / `sil` 四類，每個任務一個資料夾（任務編號 = 建立時間）：`.bin`＋CSV＋JSON |
| `params/` | 參數檔 `<名稱>.params.json`（MCC 匯出、建立任務時匯入；可手動編輯） |
| `docs/` | 使用手冊、驗證清單、`design/`（設計規格）、`images/` |
| `tutorial/` | 教學（HackMD 同步備份）：章節、`images/`、`sync.py` |
| `IMAGES-TODO.md` | 還缺的圖片；補上圖片或新增佔位時同步更新 |
| `bay_claude/` | 本機實驗，不 commit、不處理 |

## 協作
- 教學由人在 HackMD 撰寫，`tutorial/sync.py` 單向同步回 repo，不要手動改章節檔；Claude 只提供大綱與審閱。
- 只在使用者要求時 commit。
