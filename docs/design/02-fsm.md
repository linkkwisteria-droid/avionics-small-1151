# 02 Finite State Machine

> 狀態：已實作（協定 v8）。狀態代號為 uint8，最終以 `protocol.yaml` 為準。

## 1. 狀態一覽
| Code | State | 中文 | 說明 |
| :-: | :--- | :--- | :--- |
| 0 | `IDLE` | 閒置 | 沒有任務；只等待建立任務（有線或無線皆可） |
| 1 | `STANDBY` | 待發 | 有任務，等待上架；可設定參數、校準、測試點火 |
| 2 | `ARMED` | 待射 | ARM（任務密碼）解鎖；隨時可發射，參數全部鎖定 |
| 3 | `BOOST` | 動力飛行 | 馬達推進中 |
| 4 | `COAST` | 慣性爬升 | 推進結束，仍在上升 |
| 5 | `APOGEE` | 頂點 | 到達最高點，**唯一允許點火的狀態**；確認真的開始下降才離開 |
| 6 | `DESCENT_FREEFALL` | 下降：自由落體 | 只能單向進入 7（v8） |
| 7 | `DESCENT_CHUTE` | 下降：開傘 | 由 6 單向進入，或從 5 直接進入；之後不再回到 6（v8）。預設參數下幾乎都是從 5 直接進入，見 [07 #51](07-open-questions.md) |
| 8 | `LANDED` | 落地 | 高度不再劇烈變化，加速度只剩重力 |
| 9 | `RECOVERED` | 已回收 | 落地後偵測到被拿起 |
| 10 | `COMPLETE` | 任務結束 | 收到「結束任務」指令；等地面站下載並確認任務檔（`MISSION_DONE`）後回到 `IDLE` |

**有線 / 無線不是狀態。** serial 與 WiFi 隨時都能接收指令；連線方式只影響 WiFi 開關（`link_mode`，[01-architecture §3](01-architecture.md#3-運作模式)）：serial 收到地面站心跳、或任務是 HIL 時關閉 WiFi，心跳中斷 `network.link_timeout_ms` 後重新開啟。原本的 `TETHERED` 因此併入 `STANDBY`。

## 2. 狀態圖
```text
 IDLE ═[建立任務]═► STANDBY ═[ARM＋確認]═► ARMED ─[加速度]─► BOOST ─► COAST ─► APOGEE ─► DESCENT ─► LANDED ─► RECOVERED
                       ▲                     │                                            ├ FREEFALL ─► CHUTE
                       └════[NO-GO / DISARM]═══┘
                                              └──────────── 不可回溯，NO-GO 無效 ───────────────┘
 任何任務狀態 ═[結束任務＋確認]═► COMPLETE ═[地面站下載、檢查、MISSION_DONE]═► IDLE
```

## 3. 轉換規則
| From → To | 條件 | 任務密碼 |
| :--- | :--- | :--- |
| `IDLE` → `STANDBY` | 建立任務（有線或無線；設定負責人與密碼） | — |
| `STANDBY` → `ARMED` | ARM 指令；ARM 按鈕＋確認視窗（含參數表最終確認、未校準提醒）。航電另檢查：任務檔已開啟；實測模式下 IMU 與氣壓計正常 | 需要 |
| `ARMED` → `STANDBY` | NO-GO（立即生效、不跳視窗）或 DISARM 指令（確認視窗） | 不需要 |
| `ARMED` → `BOOST` | 軸向加速度超過 `LAUNCH_ACC_MG` 持續 `LAUNCH_HOLD_MS`；或（v8 備援）氣壓高度超過 `LAUNCH_ALT_CM`（預設 10 m，0 = 關閉）持續 `LAUNCH_HOLD_MS`，記錄 `EVENT LAUNCH_BARO` | 自動 |
| `BOOST` → `COAST` | 軸向加速度低於門檻並持續 N ms | 自動 |
| `COAST` → `APOGEE` | 氣壓高度由升轉降（濾波後），或備援計時器到（§4.1） | 自動 |
| `APOGEE` → `DESCENT_*` | 確認連續下降，非數據浮動 | 自動 |
| `DESCENT_FREEFALL` → `DESCENT_CHUTE` | 下降速率低於 `CHUTE_SPEED_CMS − CHUTE_HYST_CMS` 持續 `CHUTE_HOLD_MS`（`config.h`，300 ms）。**單向**（v8）：實測數據在門檻附近來回跳，開傘後不再回到 FREEFALL | 自動 |
| `DESCENT_*` → `LANDED` | 高度穩定＋加速度 ≈ 1 g，持續 N s | 自動 |
| `LANDED` → `RECOVERED` | 偵測到被拿起（加速度 / 姿態變化） | 自動 |
| 任何任務狀態 → `COMPLETE` | 結束任務指令（有線或無線；用於組裝後出問題、需要不拆箭重啟任務） | 需要 |
| `COMPLETE` → `IDLE` | 地面站下載任務檔、比對大小與 CRC32 後送 `MISSION_DONE`（§6） | 需要 |

**NO-GO 鎖定**（`STATUS.flags.NOGO_LATCHED`，實作：`fsm.h`）：`ARMED` 時收到 `NOGO` 才設定（`DISARM` 不設定，兩者都回 `STANDBY`，`EVENT NOGO` 的值區分來源）；之後一直保持，經過 `STANDBY`、結束任務、新任務都不清除，直到**下一次進入 `ARMED`** 才清除。不存 NVS / RTC，重開機也會清除。MCC 的 NO-GO 按鈕依此顯示「已按下 NO-GO」。

## 4. 點火（回收）邏輯
離架插銷**不參與**發射判定，它只是開傘專用的實體保險。

`RECOVERY`（IO32）只有兩種情況可以輸出，其餘一律 LOW（實作：`firmware/pyro.h`）。

| | 飛行點火 | 測試點火 |
| :--- | :--- | :--- |
| 狀態 | 只在 `APOGEE`，進入後延遲 `PYRO_DELAY_MS` | 只在 `STANDBY` |
| 實體保險 | 離架插銷已拔出 | 離架插銷已拔出（否則回 `SAFETY`） |
| 軟體保險 | `RECOVERY_ENABLE` 開啟 | 不需要 |
| 操作 | 自動 | 任務密碼（有任務時），有線或無線皆可 |
| HIL | **不看實體插銷**，只看 `RECOVERY_ENABLE`（v7） | 不變：`STANDBY`＋實體插銷 |
| 次數 | 每次飛行只決定一次（`PYRO_DONE`），重開機後也不重試 | 每次指令一次 |
| 結果 | 輸出 → `RECOVERY_FIRE`；任一保險不滿足 → 只寫 `RECOVERY_WOULD_FIRE`（bit0 實體插銷、bit1 `RECOVERY_ENABLE`；bit2 已刪除） | `TEST_FIRE` |

```text
應點火 = (state == APOGEE) 且 已過 PYRO_DELAY_MS 且 本次飛行尚未決定
真點火 = 應點火 且 RECOVERY_ENABLE 且（HIL 任務 或 實體插銷已拔出）
```
- 點火持續時間 `PYRO_FIRE_MS`，由 `esp_timer` 硬體計時拉回 LOW，不依賴飛行迴圈。**先啟動計時器，成功才輸出**；計時器無法使用時 ARM 會被拒絕（`SAFETY`），飛行中則不輸出並記錄 `RECOVERY_WOULD_FIRE` = 0。
- 第二層保護（飛行迴圈每圈檢查）：非點火期間讀到 HIGH，或輸出超過 `PYRO_FIRE_MS`＋100 ms 還沒關閉，立刻拉回並送 `PYRO_STUCK`。
- 提早關閉輸出（結束任務、重開機）時一併停掉計時器，避免影響下一次點火。
- 點火決定完成前不離開 `APOGEE`。
- HIL 任務不看實體插銷（2026-12-12 改，協定 v7；原本 v3 起看實體插銷）：HIL 是「整套航電照飛行條件跑一次」，插銷在桌上不會被拔，看它就永遠測不到點火輸出。改成只看 `RECOVERY_ENABLE`：桌上 HIL 預設關閉 → 只記錄 `RECOVERY_WOULD_FIRE`（bit0 不檢查）；要測輸出時打開，並接一顆真的 e-match（放在安全處，不裝進傘艙）。HIL 是任務類型（建立任務時決定），不能在飛行任務中途切換，所以真實飛行一定看實體插銷。
- SIL 在電腦上執行（`ground-station/sil.py`），規則與 HIL 相同，沒有實體輸出。
- 測試點火用來在裝箭前確認 e-match 線路。

### 4.1 備援計時器
氣壓計可能因故障、艙內氣流或通氣孔設計不良而判斷不到頂點。備援計時器從進入 `BOOST` 開始計時，時間到時即使頂點條件沒成立也進入 `APOGEE`（仍受雙保險約束）。預設值為「OpenRocket 預測頂點時間＋`BACKUP_DELAY_MS`」，寧可晚一點開傘，也不要在高速上升中開傘。
- 參數：`BACKUP_TIMER_ENABLE`（開關）、`APOGEE_PREDICT_MS`（預測頂點時間，從 `BOOST` 起算，可由 OpenRocket 帶入）、`BACKUP_DELAY_MS`（預設 1000）。觸發時間 = 兩者相加，GUI 顯示總和。
- **絕對不可以設成從 `BOOST` 起算 2 s**，那會在動力飛行中開傘。

## 5. 各狀態資源配置
感測器取樣率分 IMU 與氣壓兩個參數，每個狀態各一組。**記錄率 = 兩者中較小的那個**；較高頻的樣本只給狀態判斷使用，不進 SD 緩衝區。

| 狀態 | 感測器取樣 | SD 寫入 | 無線 |
| :--- | :--- | :--- | :--- |
| `IDLE` | 地面取樣率 | 不寫 `SENSOR` | 降到 `TLM_HZ_IDLE`（預設 5 Hz） |
| `STANDBY` | 地面取樣率 | 不寫 `SENSOR`；`STATUS` / `POWER` / `EVENT` 照寫，`FLUSH_GROUND_S` flush | `TLM_HZ_GROUND` |
| `ARMED` | 高頻 | 只進環形緩衝（保留 `PRETRIGGER_MS`，預設 2 s） | `TLM_HZ_ARMED` |
| `BOOST`→`LANDED` 後 `POSTLAND_LOG_MS` | 最高頻 | `SENSOR` 全部寫入，`FLUSH_FLIGHT_MS` flush | `TLM_HZ_FLIGHT` |
| `LANDED` / `RECOVERED`（之後） | 低頻 | 不寫 `SENSOR` | `TLM_HZ_GROUND`，方便找箭 |
| `COMPLETE` | 停止 | 已關檔，等待下載 | 1 Hz 狀態 |

- 進入 `BOOST` 時，把環形緩衝內的數據一次寫進 SD，保留發射前的資料。
- **姿態數據（`SENSOR`）只在飛行段寫 SD**（v7，取代 `LOG_ENABLE`）：`BOOST` 前 `PRETRIGGER_MS`（環形緩衝補寫）到 `LANDED` 後 `POSTLAND_LOG_MS`（預設 3 s）。其餘時間 `SENSOR` 只在地面站以 serial 連線時送出（`IDLE` 再降到 `TLM_HZ_IDLE`），讓 MCC 看得到數值。`STATUS`、`POWER`、`EVENT`、`PARAM` 整個任務都寫，SD 檔因此小很多、下載快。`COMPLETE` 停止取樣。
- 環形緩衝固定 `PRETRIG_SLOTS` 筆（`config.h`，預設 512 筆 × 27 B）。實際保留時間 = 筆數 ÷ 待射記錄率，`PRETRIGGER_MS` 超過時自動截短。補寫的數據時間戳早於 `BOOST` 之後的數據，檔案內**不保證依時間排序**，由地面站轉檔（`export.py`）排序。
- 飛行迴圈以 IMU 取樣率執行（1 kHz 以下、整數 ms 週期）；氣壓取樣率不會超過 IMU 取樣率，每個氣壓樣本產生一筆 `SENSOR`（= 記錄率）。

## 6. 結束任務（`COMPLETE`）
- 允許從任何任務狀態進入，有線、無線皆可。
- **風險**：真實飛行中誤觸會停止回收程序。確認視窗須顯示目前狀態、警告與相關參數表，並要求任務密碼。
- 結束檢查（依序）：`RECOVERY` 拉 LOW 並讀回腳位、寫 `POWER`（電池電壓）與 `STATUS`（最終時間戳）、SD 寫完並關檔、掃描整個檔案（CRC、大小、CRC32、統計）、在檔尾補寫 `MISSION_END`（bit0 腳位 LOW、bit1 寫入成功、bit2 CRC 全對）。NVS 記下 `complete`：重開機後仍停在 `COMPLETE`。
- **下載與確認**（v7，取代 `COMPLETE_HOLD_MS` 自動回 `IDLE`）：地面站以目前的連線（serial / WiFi）用 `FILE_GET` 下載任務檔 → 存到 `data/<類別>/<任務編號>/<任務編號>.bin.part` → 檢查格式 → 送 `MISSION_DONE`（大小、CRC32，任務密碼）→ 航電與自己的統計比對：
  - 相符：把重要參數與統計寫進裝置歷史紀錄 `/missions/history.jsonl`、刪除 SD 上的任務檔、清除 NVS 任務、回到 `IDLE`（`EVENT MISSION_DONE`）。地面站把 `.part` 改名並轉出 CSV＋JSON。
  - 不符：回 `MISMATCH`，地面站重新下載一次；仍不符就停下來，檔案留在 SD 上。v8 刪除 `keep`：一律比對，相符就刪除。
- 下載期間地面站顯示不可關閉的「下載中」視窗，關閉分頁前也會詢問。
- `COMPLETE` 停止取樣；mode 維持不變，`MISSION_DONE` 確認後回到 `IDLE` 時才切回 `LIVE`。MCC 停用所有感測器儀表。

## 7. 關機（沒有休眠）
- v7 刪除休眠（`SLEEP`、`SLEEP_TIMED`、`SLEEP_WAKE_S`）：不使用時直接把 SW1 切到 OFF。理由：休眠仍耗電、醒來等於重開機，且多一種狀態要測；關電源最簡單也最省電。
- 重新開機後由 NVS 的任務檔名找回 SD 上的任務，寫入 `BOOT` 事件；地面站重新握手時補記 `TIME_SYNC`，回放可推算每次開機的電腦時間與關機多久（[04 §6](04-protocol.md)）。

## 8. 指示燈與蜂鳴器
圖樣以 2 s 為一輪（實作：`indicator.h`）。

| 狀態 | 綠燈 `LED_STATUS`（IO13） | 蜂鳴器 |
| :--- | :--- | :--- |
| `IDLE` | 1 Hz 慢閃 | — |
| `STANDBY` | 恆亮 | — |
| `ARMED` | 5 Hz 快閃 | 每 2 s 短響 |
| `BOOST`→`DESCENT` | 恆亮 | — |
| `LANDED` | 每 2 s 雙閃 | 每 2 s 長響（找箭） |
| `RECOVERED` | 每 2 s 雙閃 | 完全靜音（拿起來後不再響，提示音也不響；v8） |
| `COMPLETE` | 每 2 s 短閃 | — |

- 紅燈 `LED_LIFTOFF`（IO27）：實體離架插銷拔出時亮。
- 提示音優先於圖樣：開機 1 聲；錯誤 `ADVISORY` 1 聲、`CAUTION` 2 聲、`WARNING` 3 聲。`BUZZER_ENABLE` 關閉時全部靜音。
- `STATUS.flags` 的 LED 位元為當下輸出；LED 閃爍不觸發 `STATUS`。

## 9. 非預期重開機
看門狗（飛行迴圈卡住）、panic 或 brownout（例如點火瞬間掉壓）造成重開機時，韌體從 RTC 記憶體恢復 `ARMED`→`RECOVERED` 的狀態、`BOOST` 時刻、地面氣壓、最高高度與 `PYRO_DONE`，並送 `FLIGHT_RESUMED` 與 `RESET_IN_FLIGHT`。
- 看門狗只監控飛行迴圈，逾時 `FLIGHT_WDT_S`（3 s，`config.h`）；不監控 idle task，傳檔忙碌不會造成重開機。
- 狀態每圈保存，兩份輪流寫（含編號與 CRC）：寫到一半重開機時，另一份仍然完整，最多退回一圈。
- 上電、`REBOOT` 指令不恢復（RTC 記憶體斷電即消失）。
- `PYRO_DONE` 在輸出**之前**就保存，並一併恢復：點火瞬間掉壓重開機後**不會再點一次**。
- `ARMED` 也會恢復：在發射架上意外重開機後仍能偵測發射。
