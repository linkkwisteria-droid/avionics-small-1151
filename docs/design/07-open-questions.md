# 07 Open Questions

> 尚未定案的問題。定案後把決定寫回對應文件，並從此表刪除。

| No. | 主題 | 問題 | 目前做法 | 相關 |
| :-: | :--- | :--- | :--- | :--- |
| 1 | 參數 | 飛行邏輯門檻仍未經實機驗證 | v5（2026-12-10）依 `2026-12-09_sim-deploy-delay` 修正預設值：`APOGEE_PREDICT_MS` 3400、`BACKUP_DELAY_MS` 1000、`LAUNCH_ACC_MG` 2500、`LAUNCH_HOLD_MS` 50、`APOGEE_LOCKOUT_MS` 2000、`APOGEE_DROP_CM` 100、`APOGEE_HOLD_MS` 100。這份模擬用原始推力檔、開傘較晚（#27），`CHUTE_SPEED_CMS` 等下降段門檻未改；用 processed 推力檔重新模擬後再修，最後以實機 HIL 確認 | protocol.yaml params 5、6、20–34 |
| 2 | 參數 | 取樣率、遙測頻率預設值是假設值 | 實測 SD 寫入速度與耗電後修正 | protocol.yaml params 61–70、82–84 |
| 4 | MCC | 背景音樂 | 之後提供（優先度低） | 05 §5.1 |
| 5 | SIL | `sil.py` 是 `fsm.h` 的 Python 移植，兩份要手動保持一致；Python 計時約 40 Hz，低於韌體飛行取樣率，門檻（尤其 `LAUNCH_HOLD_MS`、`APOGEE_HOLD_MS`）在 SIL 與實機的反應時間會不同 | 改 `fsm.h` 時一併改 `sil.py`；門檻最後仍以實機 HIL 確認 | sil.py、fsm.h |
| 6 | 電路 | 5 V 與點火瞬間的電流預算、線徑尚未計算 | 下一階段計算（含點火脈衝與 WiFi 峰值）；300 mAh 電池續航估約 1.5–2 h，待實測 | 09 §2 |
| 7 | 電路 | e-match 點火電流（1–2 A，對 300 mAh 電芯約 3–7C）可能觸發電芯 PCM 過流保護而斷電 | 實測；必要時串約 3.3 Ω / 2 W 限流電阻，點火時間 0.5–1 s | 09 §3、§7 |
| 8 | 電路 | 離架插銷只由軟體讀取，未在硬體上串進點火迴路 | 依軟體雙保險；是否加硬體連鎖待決定 | 09 §3、02 §4 |
| 9 | 電路 | SW1 型號未定（需 ≥ 3 A，承載點火電流） | footprint 暫用 Würth WS-SLTV | 09 §2 |
| 10 | 電路 | BZ1 由 GPIO 直接驅動，電流可能超過 GPIO 能力 | 實測電流與音量，必要時加電晶體 | 09 §5 |
| 11 | 電路 | GY-BMP280、GY-521、MicroSD、Mini560 實際尺寸與排針位置未量測 | footprint 外形為估計值 | 09 §6 |
| 12 | 電路 | HATCH ↔ MAIN 之間的飛線沒有接頭，HATCH 板高度未定 | 直接焊線 | 09 §1 |
| 13 | 韌體 | **韌體只通過編譯，尚未在實機上執行**；感測器、SD、WiFi、點火輸出都未實測 | 依 09 §7 上電驗證後，用燈泡代替 e-match 測試點火 | firmware/avionics |
| 15 | 安全 | 發射判定只看加速度：IMU 故障時 `ARMED` 不會進入 `BOOST`，備援計時器也不會開始，等於不開傘 | 是否加氣壓上升的備援發射判定？ | 02 §3、fsm.h |
| 16 | 韌體 | 程式占 1.15 MB / 1.31 MB（87%，預設分割表），主要是 WiFi 協定堆疊 | 需要更多空間時在 sketch 資料夾加 `partitions.csv`（不用 OTA 可給 app 約 3 MB） | — |
| 17 | 韌體 | 垂直速度假設箭體垂直（加速度積分）＋氣壓微分；下降段雜訊大，`DESCENT_FREEFALL` / `CHUTE` 判定可能跳動 | HIL 用 OpenRocket 數據調整 `VEL_FUSION_ALPHA`、`BARO_FILTER_ALPHA`、`CHUTE_HYST_CMS` | fsm.h |
| 18 | 韌體 | SD 寫入失敗後只報 `SD_WRITE_FAIL`，不會重新掛載（開機時沒掛上的卡，建立任務與檔案清單前會再試一次，20 MHz 失敗改 4 MHz） | 實測振動下是否發生，再決定飛行中要不要自動重掛 | logger.h |
| 19 | 韌體 | HTTP `/files` 下載不驗證密碼，只靠 AP 密碼；任務密碼雜湊用 CRC32，且 v5 起「忘記密碼」（`MISSION_PASSWORD`）不需舊密碼就能改，密碼只防誤觸、不防人 | 目前可接受（AP 密碼在 `config.h`；改密碼會記錄 `PASSWORD_CHANGED`） | 04 §8 |
| 20 | 參數 | 任務目的（測試 / 飛行 / 模擬）各自的預設參數組尚未定義；`PSRC_DEFAULT` 一律用韌體預設值 | 有需要再在 yaml 加 `defaults_by_purpose` | 03 §2.1 |
| 21 | 電源 | WiFi 發射功率 11 dBm、CPU 160 MHz 是否足夠（距離、溫度） | 實測找箭距離與 ESP32 溫度後調整 `config.h` | 01 §6 |
| 22 | 韌體 | GY-521 副廠晶片 `WHO_AM_I` 可能不是 0x68；目前接受 0x68 / 0x70 / 0x72 / 0x98 | 確認手上模組的值 | sensors.h |
| 24 | 地面站 | v7 地面站只用 SIL 測過完整流程（建立任務 → ARM → 飛行 → END → 下載 → `MISSION_DONE` → 轉檔 → 回放），尚未接實機 | 依根目錄 `VERIFICATION.md` 逐項實測：serial 掃描（`HELLO` 探測時不拉 DTR / RTS 是否不會讓 NodeMCU 重開機）、WiFi 開關、強制入口網頁、WiFi 下載速度 | mcc.py |
| 26 | 模擬 | `UNO-12_R.eng` 是靜態測試原始紀錄：0–8.95 s 與 10.15–14.2 s 有 0–1.2 N 雜訊；`UNO-12_R_processed.eng` 只留 8.95–10.15 s，總衝量 24.1 → 20.9 N·s | 請確認前段確實是點火前雜訊、尾段不是真實餘燒；確認後模擬一律用 processed | simulation/README.md |
| 27 | 模擬 | 目前可用的模擬（`2026-12-09_sim-deploy-delay`）用原始推力檔、頂點後 1.8 s 才開傘，與航電「偵測到頂點就點火」的時序不同；推力雜訊也讓 10–14.2 s 多了約 3 N·s 的假推力。開傘後下降 12.1 m/s（落地速度偏快）。repo 的 `rocket.ork` 只是佔位檔 | 用 `UNO12R-P` 推力檔、頂點直接開傘重新模擬；確認降落傘尺寸；把實際 `.ork` 更新進 repo | data/README.md §3 |
| 28 | 模擬 | OpenRocket 比力模型的簡化：忽略氣動側向力、開傘瞬間衝擊不模擬、開傘後箭體視為垂直吊掛、落地點與發射點同高、加速度計沒有偏移與比例誤差 | 實機數據回來後比對，有需要再加 | 06 §3 |
| 29 | 回放 | 水平位置由加速度積分（陀螺儀姿態、無磁力計），誤差隨時間累積，只能看趨勢 | 實機數據回來後比對 OpenRocket；有需要再加 GPS 或限制顯示時間 | 06 §3 |
| 30 | 電路 | 為減重拿掉 R4、C4、R7、R8、C1：`HATCH_LIFTOFF` 只靠 IO26 內建上拉（約 45 kΩ）、沒有 RC 濾波，飛線上的雜訊可能讓「已拔出」讀成 LOW（韌體已改為跨迴圈去彈跳，連續 3 圈才改變狀態，單次雜訊不影響點火判定）；`VBAT_SENSE` 沒有 ADC 電容，讀值誤差變大 | 實機在馬達與點火時以示波器看 IO26；雜訊若持續超過去彈跳時間，加大 `LIFTOFF_DEBOUNCE` 或補回 R4。VBAT 用 `CMD_CAL_VBAT_SAMPLE` 校正（轉換函數 k、b） | 09 §4、§5、pyro.h |
| 31 | 電路 | 全板拿掉電容（C2、C3），電池直接焊在板上：SD 寫入、WiFi 發射時 5 V 是否掉壓重啟未驗證；航電負載一直接在 +BATT / GND，兩個充電器共地時會從充電器 A 抽電 | 實機用示波器看 +5V；觸發 brownout 再補回 C2。充電建議用兩個獨立 USB 電源 | 09 §2、README §6 |
| 32 | 韌體 | 電池電壓轉換函數用線性 `k × pin + b`；ESP32 ADC 在 11 dB 衰減下 6.0–8.4 V 範圍是否夠線性、單點校準（只改 k）誤差多大都未實測；沒有 ADC 電容時 8 次平均是否夠穩也未知 | 實機用可調電源掃 6.0–8.4 V 比對三用電表；誤差 > 0.05 V 再考慮二次項或增加平均次數 | 03 §4.1、sensors.h |
| 33 | 硬體 | 航電艙材料（免洗筷支架的數量與長度）、Molex 4P 型號（Micro-Fit / Mini-Fit / KK）未定 | `hardware/BOM.md` 標「待確認」 | hardware/BOM.md |
| 34 | 韌體 | `MISSION_DONE` 刪除 SD 任務檔前只比對大小與 CRC32；若地面站存檔後硬碟壞掉，SD 上已無備份 | 重要飛行可用 `keep`（保留在 SD 卡）或另外複製 SD 卡 | 02 §6 |
| 35 | 韌體 | HIL 任務不看實體插銷：若誤把真實飛行建立成 HIL 任務，點火只剩 `RECOVERY_ENABLE` 一道保險（HIL 任務也不讀真實感測器，實際上不會在頂點判定） | 建立任務視窗以不同顏色標示任務類型；ARM 確認頁顯示任務類型 | 02 §4 |
