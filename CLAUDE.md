# CLAUDE.md

115-1 小火箭公版航電。範例＋教學專案，所有文件與 GUI 使用繁體中文（程式碼識別字用英文）。

## 先讀
- 設計規格：[docs/design/](docs/design/README.md)，實作以此為準。
- 介面與協定的唯一來源：[firmware/avionics/protocol.yaml](firmware/avionics/protocol.yaml)。
- 硬體與腳位：[hardware/electronics/README.md](hardware/electronics/README.md#3-pin-assignment)。
- README 格式：[docs/readme-template.md](docs/readme-template.md)。

## 規則
- **協定只改 `protocol.yaml`**：參數、record、指令、事件、錯誤碼都在這裡定義，再用 `protocol_gen.py` 產生 C / Python / JS / Markdown。不要手動修改產生出來的檔案，也不要在程式中另外寫一份對照表。
- 修改 record 欄位、參數型別或編號時，`protocol.yaml` 的 `version` 加 1；只能新增編號，不可重複使用。
- **設計有變就同步更新 `docs/design/`**；尚未定案的事項寫進 `docs/design/07-open-questions.md`。
- 程式碼越小越好、不重複：相同功能只寫一次（例如 SD、serial、WiFi 共用同一個 record 編碼器；參數一律走查表）。
- 原始數據（SD 卡 `.bin`、`data/raw/`、`data/openrocket/`）永不修改；處理結果另存。
- 安全：`RECOVERY`（IO32）只能在 `APOGEE`、雙保險都成立時輸出；HIL 時永遠鎖定。動到點火相關程式碼時要特別說明。

## 資料夾
| 路徑 | 內容 |
| :--- | :--- |
| `firmware/avionics/` | 正式韌體（Arduino sketch，`avionics.ino`） |
| `firmware/viewer/` | 觀眾網頁原始碼，打包成 header 嵌入韌體 |
| `firmware/` 其他 | 教學韌體（由人撰寫） |
| `ground-station/mission-control-center/` | MCC（Python + HTML） |
| `ground-station/data-center/` | Data Center（Python + HTML） |
| `tools/` | 硬體設計工具（perfboard 等），與飛行數據無關 |
| `data/` | raw / flight / test / sim / openrocket |
| `bay_claude/` | 本機實驗，不 commit、不處理 |

## 協作
- 教學文件（`docs/tutorial/`）由人撰寫；Claude 只提供大綱與審閱。
- 只在使用者要求時 commit。
