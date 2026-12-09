# 02 Finite State Machine

> 狀態：草案。狀態代號為 uint8，最終以 `protocol.yaml` 為準。

## 1. 狀態一覽
| Code | State | 中文 | 說明 |
| :-: | :--- | :--- | :--- |
| 0 | `IDLE` | 閒置 | 沒有任務；只等待建立任務（有線或無線皆可） |
| 1 | `STANDBY` | 待發 | 有任務，等待上架；可設定參數、校準、測試點火 |
| 2 | `ARMED` | 待射 | ARM（密碼＋確認碼）解鎖；隨時可發射，參數全部鎖定 |
| 3 | `BOOST` | 動力飛行 | 馬達推進中 |
| 4 | `COAST` | 慣性爬升 | 推進結束，仍在上升 |
| 5 | `APOGEE` | 頂點 | 到達最高點，**唯一允許點火的狀態**；確認真的開始下降才離開 |
| 6 | `DESCENT_FREEFALL` | 下降：自由落體 | 與 7 可互相切換 |
| 7 | `DESCENT_CHUTE` | 下降：開傘 | 與 6 可互相切換（傘晚開或斷傘） |
| 8 | `LANDED` | 落地 | 高度不再劇烈變化，加速度只剩重力 |
| 9 | `RECOVERED` | 已回收 | 落地後偵測到被拿起 |
| 10 | `COMPLETE` | 任務結束 | 收到「結束任務」指令，檢查後數秒回到 `IDLE` |

**有線 / 無線不是狀態。** ESP32 不偵測 serial 是否連上：serial 永遠持續輸出，WiFi 依狀態輸出，兩者隨時都能接收指令。連線方式只是一個旗標，由 MCC 判斷（見 [01-architecture.md](01-architecture.md#3-運作模式)）。原本的 `TETHERED` 因此併入 `STANDBY`。

## 2. 狀態圖
```text
 IDLE ═[建立任務]═► STANDBY ═[ARM＋確認]═► ARMED ─[加速度]─► BOOST ─► COAST ─► APOGEE ─► DESCENT ─► LANDED ─► RECOVERED ─► COMPLETE ─► IDLE
                       ▲                     │                                            ├ FREEFALL ⇄ CHUTE
                       └════[NO-GO / DISARM]═══┘
                                              └──────────── 不可回溯，NO-GO 無效 ───────────────┘
 任何任務狀態 ═[結束任務＋確認]═► COMPLETE          （有線、無線都可以）
```

## 3. 轉換規則
| From → To | 條件 | 密碼＋確認碼 |
| :--- | :--- | :--- |
| `IDLE` → `STANDBY` | 建立任務（有線或無線；設定負責人與密碼） | — |
| `STANDBY` → `ARMED` | ARM 指令；ARM 按鈕＋確認視窗（含參數表最終確認、未校準提醒）。航電另檢查：任務檔已開啟；實測模式下 IMU 與氣壓計正常 | 需要 |
| `ARMED` → `STANDBY` | NO-GO（立即生效、不跳視窗）或 DISARM 指令（確認視窗） | 不需要 |
| `ARMED`..`RECOVERED` → `STANDBY` | HIL 中送 `HIL_STOP`（整段都是模擬，可回溯） | 不需要 |
| `ARMED` → `BOOST` | **只看軸向加速度**：超過門檻並持續 N ms | 自動 |
| `BOOST` → `COAST` | 軸向加速度低於門檻並持續 N ms | 自動 |
| `COAST` → `APOGEE` | 氣壓高度由升轉降（濾波後），或備援計時器到（§4.1） | 自動 |
| `APOGEE` → `DESCENT_*` | 確認連續下降，非數據浮動 | 自動 |
| `DESCENT_FREEFALL` ⇄ `DESCENT_CHUTE` | 依下降速率區間 | 自動 |
| `DESCENT_*` → `LANDED` | 高度穩定＋加速度 ≈ 1 g，持續 N s | 自動 |
| `LANDED` → `RECOVERED` | 偵測到被拿起（加速度 / 姿態變化） | 自動 |
| 任何任務狀態 → `COMPLETE` | 結束任務指令（有線或無線；用於組裝後出問題、需要不拆箭重啟任務） | 需要 |
| `COMPLETE` → `IDLE` | 結束檢查完成後數秒 | 自動 |

**NO-GO 鎖定**（`STATUS.flags.NOGO_LATCHED`，實作：`fsm.h`）：`ARMED` 時收到 `NOGO` 才設定（`DISARM` 不設定，兩者都回 `STANDBY`，`EVENT NOGO` 的值區分來源）；之後一直保持，經過 `STANDBY`、結束任務、新任務都不清除，直到**下一次進入 `ARMED`** 才清除。不存 NVS / RTC，重開機也會清除。MCC 的 NO-GO 按鈕與觀眾網頁依此顯示「已按下 NO-GO」。

## 4. 點火（回收）邏輯
離架插銷**不參與**發射判定，它只是開傘專用的實體保險。

`RECOVERY`（IO32）只有兩種情況可以輸出，其餘一律 LOW（實作：`firmware/avionics/pyro.h`）。

| | 飛行點火 | 測試點火 |
| :--- | :--- | :--- |
| 狀態 | 只在 `APOGEE`，進入後延遲 `PYRO_DELAY_MS` | 只在 `STANDBY` |
| 實體保險 | 離架插銷已拔出 | 離架插銷已拔出（否則回 `SAFETY`） |
| 軟體保險 | `RECOVERY_ENABLE` 開啟 | 不需要 |
| 操作 | 自動 | 任務密碼＋確認碼，有線或無線皆可 |
| HIL | 不另外鎖定，條件相同（**實體**插銷＋`RECOVERY_ENABLE`）；HIL 不注入插銷 | 同左（實體插銷） |
| 次數 | 每次飛行只決定一次（`PYRO_DONE`），重開機後也不重試 | 每次指令一次 |
| 結果 | 輸出 → `RECOVERY_FIRE`；任一保險不滿足 → 只寫 `RECOVERY_WOULD_FIRE`（bit0 實體插銷、bit1 `RECOVERY_ENABLE`；bit2 已刪除） | `TEST_FIRE` |

```text
應點火 = (state == APOGEE) 且 已過 PYRO_DELAY_MS 且 本次飛行尚未決定
真點火 = 應點火 且 實體插銷已拔出 且 RECOVERY_ENABLE        （LIVE、HIL 相同）
```
- 點火持續時間 `PYRO_FIRE_MS`，由 `esp_timer` 硬體計時拉回 LOW，不依賴飛行迴圈；每圈另外檢查腳位，非點火期間讀到 HIGH 立刻拉回並送 `PYRO_STUCK`。
- 點火決定完成前不離開 `APOGEE`。
- HIL 時實體插銷仍是最後一道保險（2026-12-09 定案；協定 v3 刪除注入插銷，HIL 離架只靠注入的加速度判斷）：桌上模擬時插銷插著就不會輸出，只記錄 `RECOVERY_WOULD_FIRE`；要測試輸出時拔掉插銷並以燈泡或電阻代替 e-match。
- 測試點火用來在裝箭前確認 e-match 線路。

### 4.1 備援計時器
氣壓計可能因故障、艙內氣流或通氣孔設計不良而判斷不到頂點。備援計時器從進入 `BOOST` 開始計時，時間到時即使頂點條件沒成立也進入 `APOGEE`（仍受雙保險約束）。預設值為「OpenRocket 預測頂點時間＋2 s」，寧可晚一點開傘，也不要在高速上升中開傘。
- 參數：`BACKUP_TIMER_ENABLE`（開關）、`APOGEE_PREDICT_MS`（預測頂點時間，從 `BOOST` 起算，可由 OpenRocket 帶入）、`BACKUP_DELAY_MS`（預設 2000）。觸發時間 = 兩者相加，GUI 顯示總和。
- **絕對不可以設成從 `BOOST` 起算 2 s**，那會在動力飛行中開傘。

## 5. 各狀態資源配置（預設值 TBD）
感測器取樣率分 IMU 與氣壓兩個參數，每個狀態各一組。**記錄率 = 兩者中較小的那個**；較高頻的樣本只給狀態判斷使用，不進 SD 緩衝區。

| 狀態 | 感測器取樣 | SD 寫入 | 無線 |
| :--- | :--- | :--- | :--- |
| `IDLE` / `STANDBY` | 依參數，可關閉記錄 | 每 10–30 s flush | 完整，依參數 |
| `ARMED` | 高頻（強制開啟） | 環形緩衝保留離架前 N 秒（參數，預設 1 s）；SD 只寫降頻數據，10–30 s flush | 降頻 |
| `BOOST`→`LANDED` 前 | 最高頻 | 全部寫入，**≤ 5 s flush 一次** | 極低頻，仍送少量飛行數據 |
| `LANDED` / `RECOVERED` | 低頻 | 10–30 s flush | 恢復，方便找箭 |
| `COMPLETE` | 停止 | 關檔 | 只送參數與狀態 |

- 進入 `BOOST` 時，把環形緩衝內的數據一次寫進 SD，保留發射前的資料。
- 「是否記錄數據」關閉時只停止記錄（`SENSOR` 不寫 SD），感測器仍以地面取樣率讀取供 FSM 使用，並以記錄率**只送 serial**，讓 MCC 在開始記錄前也看得到數值；時間戳與 FSM 照常運作；`ARMED` 起強制開啟。`COMPLETE` 停止取樣。
- 環形緩衝固定 `PRETRIG_SLOTS` 筆（`config.h`，預設 512 筆 × 27 B）。實際保留時間 = 筆數 ÷ 待射記錄率，`PRETRIGGER_MS` 超過時自動截短。補寫的數據時間戳早於 `BOOST` 之後的數據，檔案內**不保證依時間排序**，由 Data Center 排序。
- 飛行迴圈以 IMU 取樣率執行（1 kHz 以下、整數 ms 週期）；氣壓取樣率不會超過 IMU 取樣率，每個氣壓樣本產生一筆 `SENSOR`（= 記錄率）。

## 6. 結束任務（`COMPLETE`）
- 允許從任何任務狀態進入，有線、無線皆可。
- **風險**：真實飛行中誤觸會停止回收程序。確認視窗須顯示目前狀態、警告與相關參數表，並要求密碼＋確認碼。
- 結束檢查（依序）：`RECOVERY` 拉 LOW 並讀回腳位、寫 `POWER`（電池電壓）與 `STATUS`（最終時間戳）、SD 寫完並關檔、掃描整個檔案的 CRC、在檔尾補寫 `MISSION_END`（bit0 腳位 LOW、bit1 寫入成功、bit2 CRC 全對）、`COMPLETE_HOLD_MS`（3 s）後清除 NVS 任務並回到 `IDLE`。
- `COMPLETE` 停止取樣；mode 回到 `LIVE`。
- `COMPLETE` 時 MCC 停用所有感測器儀表；`COMPLETE` 只停留數秒，參數修改照一般規則。

## 7. 休眠
- 只允許在 `IDLE`、`STANDBY`。
- 一般休眠：deep sleep，定時醒來數秒，嘗試與 MCC 連線（serial 與 WiFi），沒有回應就繼續睡，期間不發送封包。
- 定時休眠：睡到時間到才醒，中途不檢查；需密碼＋確認碼。
- 醒來等同重開機（RAM 清空），由 NVS 的任務檔名找回 SD 上的任務，寫入 `BOOT` 事件。
- 一般休眠醒來後等待 `SLEEP_LISTEN_MS`（`config.h`，5 s），期間收到 `HELLO` 或 `HEARTBEAT` 就保持清醒，否則再睡 `SLEEP_WAKE_S`。

## 8. 指示燈與蜂鳴器
圖樣以 2 s 為一輪（實作：`indicator.h`）。

| 狀態 | 綠燈 `LED_STATUS`（IO13） | 蜂鳴器 |
| :--- | :--- | :--- |
| `IDLE` | 1 Hz 慢閃 | — |
| `STANDBY` | 恆亮 | — |
| `ARMED` | 5 Hz 快閃 | 每 2 s 短響 |
| `BOOST`→`DESCENT` | 恆亮 | — |
| `LANDED` / `RECOVERED` | 每 2 s 雙閃 | 每 2 s 長響（找箭） |
| `COMPLETE` | 每 2 s 短閃 | — |

- 紅燈 `LED_LIFTOFF`（IO27）：實體離架插銷拔出時亮。
- 提示音優先於圖樣：開機 1 聲；錯誤 `ADVISORY` 1 聲、`CAUTION` 2 聲、`WARNING` 3 聲。`BUZZER_ENABLE` 關閉時全部靜音。
- `STATUS.flags` 的 LED 位元為當下輸出；LED 閃爍不觸發 `STATUS`。

## 9. 非預期重開機
看門狗（飛行迴圈卡住）、panic 或 brownout（例如點火瞬間掉壓）造成重開機時，韌體從 RTC 記憶體恢復 `ARMED`→`RECOVERED` 的狀態、`BOOST` 時刻、地面氣壓、最高高度與 `PYRO_DONE`，並送 `FLIGHT_RESUMED` 與 `RESET_IN_FLIGHT`。
- 上電、休眠醒來、`REBOOT` 指令不恢復（RTC 記憶體斷電即消失）。
- `PYRO_DONE` 一併恢復：點火瞬間掉壓重開機後**不會再點一次**。
- `ARMED` 也會恢復：在發射架上意外重開機後仍能偵測發射。
