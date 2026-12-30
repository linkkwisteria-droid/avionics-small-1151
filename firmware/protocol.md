# Protocol v8

> 由 firmware/protocol_gen.py 從 protocol.yaml 產生，勿手動修改。設計說明見 [docs/design/04-protocol.md](../docs/design/04-protocol.md)。

- Record：`[SYNC 0xA5][TYPE u8][LEN u8][PAYLOAD][CRC16]`，CRC-16/CCITT-FALSE，計算範圍 TYPE..PAYLOAD；little-endian。
- 每筆 payload 開頭都是 `t`（u32，任務時間 ms），下表不重複列出。
- Serial：921600 baud。
- Network：`ap_ip` = 192.168.4.1、`http_port` = 80、`ws_port` = 81、`heartbeat_ms` = 1000、`link_timeout_ms` = 3000。

## 1. Sensors

- **imu**：`afs_sel` = 3、`acc_fs_g` = 16、`acc_lsb_per_g` = 2048、`fs_sel` = 3、`gyro_fs_dps` = 2000、`gyro_lsb_per_dps` = 16.4、`dlpf_cfg` = 2、`smplrt_div` = 0、`acc_bw_hz` = 94、`gyro_bw_hz` = 98、`acc_noise_ug_rthz` = 400、`gyro_noise_mdps_rthz` = 5
- **baro**：`mode` = 3、`osrs_p` = 2、`osrs_t` = 1、`filter` = 0、`t_sb` = 0、`noise_pa` = 2.6

## 2. Records

| Type | Name | 中文 | 方向 | SD | WiFi | Bytes | Payload（不含 t） |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `0x01` | `HEADER` | 任務檔頭 | down | ✓ | mcc | 28 | `format_version` u16、`mission_created` u64、`utc_offset_min` i16、`purpose` enum:purpose、`acc_fs_g` u8、`gyro_fs_dps` u16、`imu_dlpf_cfg` u8、`baro_ctrl_meas` u8、`baro_config` u8 |
| `0x04` | `HEADER_TEXT` | 任務文字 | down | ✓ | mcc | 可變 | `field` enum:text_field、`text` str8 |
| `0x02` | `PARAM` | 參數修改 | down | ✓ | mcc | 18 | `param_id` u8、`old` i32、`new` i32 |
| `0x03` | `PARAM_DUMP` | 參數快照 | down | ✓ | mcc | 可變 | `entries` list8 of {param_id u8, value i32} |
| `0x10` | `SENSOR` | 感測器數據 | down | ✓ | none | 27 | `ax` i16、`ay` i16、`az` i16、`gx` i16、`gy` i16、`gz` i16、`pressure` u32、`temperature` i16 |
| `0x12` | `POWER` | 電源 | down | ✓ | none | 11 | `vbat` u16 |
| `0x13` | `STATUS` | 狀態 | down | ✓ | mcc | 13 | `state` enum:state、`mode` enum:mode、`flags` u16 |
| `0x14` | `TLM` | 遙測 | down |  | mcc | 32 | `ax` i16、`ay` i16、`az` i16、`gx` i16、`gy` i16、`gz` i16、`pressure` u32、`temperature` i16、`vbat` u16、`state` enum:state、`flags` u16 |
| `0x20` | `EVENT` | 事件 | down | ✓ | mcc | 14 | `code` u8、`value` i32 |
| `0x21` | `TIME_SYNC` | 電腦時間同步 | down | ✓ | mcc | 17 | `unix_ms` u64 |
| `0x80` | `CMD` | 指令 | up |  | none | 可變 | `seq` u8、`cmd_id` u8、`password` u32、`args` bytes |
| `0x81` | `HEARTBEAT` | MCC 心跳 | up |  | none | 10 | `link` enum:link |
| `0x82` | `ACK` | 指令回覆 | down |  | reply | 可變 | `seq` u8、`cmd_id` u8、`result` enum:ack_result、`data` bytes |
| `0x83` | `HIL_IMU` | HIL 注入 IMU | up |  | none | 21 | `ax` i16、`ay` i16、`az` i16、`gx` i16、`gy` i16、`gz` i16 |
| `0x84` | `HIL_BARO` | HIL 注入氣壓 | up |  | none | 15 | `pressure` u32、`temperature` i16 |
| `0x85` | `FILE_CHUNK` | 檔案分段 | down |  | reply | 可變 | `offset` u32、`data` bytes |

`STATUS.flags`：bit0 `LIFTOFF_PIN`、bit1 `LED_LIFTOFF`、bit2 `LED_STATUS`、bit3 `RECOVERY_OUT`、bit4 `RECOVERY_ENABLE`、bit5 `LOGGING`、bit6 `NOGO_LATCHED`、bit7 `SD_OK`、bit8 `IMU_OK`、bit9 `BARO_OK`、bit10 保留、bit11 `CAL_DEFAULT`、bit12 `PYRO_DONE`、bit13 保留、bit14 `WIFI_ON`

## 3. Parameters

### 安全 `safety`（1–19）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `RECOVERY_ENABLE` | 回收致能 | bool | 1 |  | 0–1 | 0 | 鎖定、NVS、任務密碼 | 軟體保險；與離架插銷構成雙保險 |
| 2 | `PYRO_FIRE_MS` | 點火持續時間 | u16 | 1 | ms | 100–3000 | 1000 | 鎖定、NVS |  |
| 3 | `PYRO_DELAY_MS` | 點火延遲 | u16 | 1 | ms | 0–5000 | 0 | 鎖定、NVS | 進入 APOGEE 後延遲多久點火；點火決定完成前不離開 APOGEE |
| 4 | `BACKUP_TIMER_ENABLE` | 備援計時器開關 | bool | 1 |  | 0–1 | 1 | 鎖定、NVS |  |
| 5 | `APOGEE_PREDICT_MS` | 預測頂點時間 | u16 | 1 | ms | 1000–60000 | 3400 | 鎖定、NVS | 從 BOOST 起算；由 OpenRocket 帶入（2026-12-09 模擬 3443 ms） |
| 6 | `BACKUP_DELAY_MS` | 備援延遲 | u16 | 1 | ms | 0–10000 | 1000 | 鎖定、NVS | 備援計時器 = 預測頂點時間 + 備援延遲 |

### 飛行邏輯 `flight`（20–49）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 20 | `LAUNCH_ACC_MG` | 發射加速度門檻 | u16 | 1 | mg | 1500–16000 | 2500 | 鎖定、NVS | 軸向比力（含 1 g） |
| 21 | `LAUNCH_HOLD_MS` | 發射判定持續時間 | u16 | 1 | ms | 20–1000 | 50 | 鎖定、NVS |  |
| 22 | `BURNOUT_ACC_MG` | 燃畢加速度門檻 | i16 | 1 | mg | -2000–2000 | 500 | 鎖定、NVS |  |
| 23 | `BURNOUT_HOLD_MS` | 燃畢判定持續時間 | u16 | 1 | ms | 20–1000 | 100 | 鎖定、NVS |  |
| 24 | `APOGEE_LOCKOUT_MS` | 頂點判定鎖定時間 | u16 | 1 | ms | 0–30000 | 2000 | 鎖定、NVS | BOOST 起算，這段時間內不判斷頂點 |
| 25 | `APOGEE_DROP_CM` | 頂點下降門檻 | u16 | 1 | cm | 10–2000 | 100 | 鎖定、NVS | 低於最高高度多少視為過頂點 |
| 26 | `APOGEE_HOLD_MS` | 頂點判定持續時間 | u16 | 1 | ms | 0–2000 | 100 | 鎖定、NVS |  |
| 27 | `DESCENT_CONFIRM_CM` | 下降確認門檻 | u16 | 1 | cm | 50–5000 | 300 | 鎖定、NVS | 低於最高高度多少離開 APOGEE |
| 28 | `CHUTE_SPEED_CMS` | 開傘下降速率門檻 | u16 | 1 | cm/s | 100–5000 | 1500 | 鎖定、NVS | 下降速率低於此值 = DESCENT_CHUTE |
| 29 | `CHUTE_HYST_CMS` | 開傘判定遲滯 | u16 | 1 | cm/s | 0–1000 | 200 | 鎖定、NVS |  |
| 30 | `LANDED_ALT_CM` | 落地高度變化門檻 | u16 | 1 | cm | 20–2000 | 500 | 鎖定、NVS |  |
| 31 | `LANDED_ACC_TOL_MG` | 落地加速度容許 | u16 | 1 | mg | 20–1000 | 500 | 鎖定、NVS | 與 1 g 的差；IMU 故障時不看 |
| 32 | `LANDED_HOLD_MS` | 落地判定持續時間 | u16 | 1 | ms | 500–30000 | 3000 | 鎖定、NVS |  |
| 33 | `RECOVERED_ACC_MG` | 回收判定加速度 | u16 | 1 | mg | 50–2000 | 500 | 鎖定、NVS | 與 1 g 的差超過此值視為被拿起 |
| 35 | `LAUNCH_ALT_CM` | 氣壓備援發射高度 | u16 | 1 | cm | 0–5000 | 1000 | 鎖定、NVS | ARMED 時高度高於地面此值持續 LAUNCH_HOLD_MS 也進入 BOOST（IMU 故障的備援）；0 = 關閉 |
| 34 | `STILL_ACC_TOL_MG` | 靜止判定加速度變動 | u16 | 1 | mg | 5–500 | 100 | 鎖定、NVS | 窗內每軸加速度的峰對峰變動；校準、陀螺儀零點修正與地面歸零用 |

### 機上濾波 `filter`（50–59）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 50 | `BARO_FILTER_ALPHA` | 氣壓濾波係數 | u8 | 0.00390625 |  | 1–255 | 51 | 鎖定、NVS | 新樣本權重；越小越平滑、延遲越大 |
| 51 | `ACC_FILTER_ALPHA` | 加速度濾波係數 | u8 | 0.00390625 |  | 1–255 | 128 | 鎖定、NVS |  |
| 52 | `VEL_FUSION_ALPHA` | 速度融合係數 | u8 | 0.00390625 |  | 1–255 | 230 | 鎖定、NVS | 加速度積分的權重；其餘為氣壓微分 |

### 取樣與記錄 `log`（60–79）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 61 | `IMU_HZ_GROUND` | IMU 取樣率（地面） | u16 | 1 | Hz | 1–1000 | 20 | 鎖定、NVS |  |
| 62 | `BARO_HZ_GROUND` | 氣壓取樣率（地面） | u8 | 1 | Hz | 1–100 | 20 | 鎖定、NVS |  |
| 63 | `IMU_HZ_ARMED` | IMU 取樣率（待射） | u16 | 1 | Hz | 10–1000 | 200 | 鎖定、NVS |  |
| 64 | `BARO_HZ_ARMED` | 氣壓取樣率（待射） | u8 | 1 | Hz | 10–100 | 100 | 鎖定、NVS |  |
| 65 | `IMU_HZ_FLIGHT` | IMU 取樣率（飛行） | u16 | 1 | Hz | 50–1000 | 500 | 鎖定、NVS |  |
| 66 | `BARO_HZ_FLIGHT` | 氣壓取樣率（飛行） | u8 | 1 | Hz | 10–100 | 100 | 鎖定、NVS |  |
| 68 | `PRETRIGGER_MS` | 發射前保留時間 | u16 | 1 | ms | 0–5000 | 2000 | 鎖定、NVS | ARMED 的數據只進環形緩衝，BOOST 時補寫這一段；實際上限 = 環形緩衝筆數 ÷ 待射記錄率 |
| 71 | `POSTLAND_LOG_MS` | 落地後記錄時間 | u16 | 1 | ms | 0–30000 | 3000 | 鎖定、NVS | 進入 LANDED 後繼續記錄 SENSOR 多久 |
| 69 | `FLUSH_GROUND_S` | 地面寫入間隔 | u8 | 1 | s | 5–60 | 20 | 鎖定、NVS |  |
| 70 | `FLUSH_FLIGHT_MS` | 飛行寫入間隔 | u16 | 1 | ms | 200–5000 | 500 | 鎖定、NVS |  |

### 通訊 `link`（80–89）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 82 | `TLM_HZ_GROUND` | 遙測頻率（地面） | u8 | 1 | Hz | 1–20 | 10 | 鎖定、NVS | STANDBY、LANDED、RECOVERED |
| 83 | `TLM_HZ_ARMED` | 遙測頻率（待射） | u8 | 1 | Hz | 1–20 | 10 | 鎖定、NVS |  |
| 84 | `TLM_HZ_FLIGHT` | 遙測頻率（飛行） | u8 | 1 | Hz | 1–10 | 2 | 鎖定、NVS |  |
| 85 | `TLM_HZ_IDLE` | 遙測頻率（閒置） | u8 | 1 | Hz | 1–20 | 5 | 鎖定、NVS | IDLE 省電；serial 的 SENSOR 也用這個頻率 |
| 86 | `WIFI_TX_GROUND` | WiFi 功率（地面） | u8 | 0.25 | dBm | 8–78 | 78 | 鎖定、NVS | BOOST 以外的狀態；ESP32 以 0.25 dBm 為單位（78 = 19.5 dBm 最大） |
| 87 | `WIFI_TX_FLIGHT` | WiFi 功率（飛行） | u8 | 0.25 | dBm | 8–78 | 8 | 鎖定、NVS | BOOST 到 LANDED 前；實際飛行不連線，只有展示時用（8 = 2 dBm 最小） |

### 校準 `cal`（90–119）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 90 | `IMU_AXIS_UP` | IMU 朝上軸 | enum:axis | 1 |  | 0–5 | 2 | 鎖定、NVS | 預設 +Y |
| 91 | `IMU_AXIS_FWD` | IMU 正面軸 | enum:axis | 1 |  | 0–5 | 0 | 鎖定、NVS | 指向基準尾翼；須與朝上軸垂直 |
| 92 | `ACC_OFS_X` | 加速度偏移 X | i16 | 1 | LSB | -2000–2000 | 0 | 鎖定、NVS、校準 |  |
| 93 | `ACC_OFS_Y` | 加速度偏移 Y | i16 | 1 | LSB | -2000–2000 | 0 | 鎖定、NVS、校準 |  |
| 94 | `ACC_OFS_Z` | 加速度偏移 Z | i16 | 1 | LSB | -2000–2000 | 0 | 鎖定、NVS、校準 |  |
| 95 | `ACC_GAIN_X` | 加速度比例 X | u16 | 0.0001 |  | 9000–11000 | 10000 | 鎖定、NVS、校準 |  |
| 96 | `ACC_GAIN_Y` | 加速度比例 Y | u16 | 0.0001 |  | 9000–11000 | 10000 | 鎖定、NVS、校準 |  |
| 97 | `ACC_GAIN_Z` | 加速度比例 Z | u16 | 0.0001 |  | 9000–11000 | 10000 | 鎖定、NVS、校準 |  |
| 98 | `GYRO_BIAS_X` | 陀螺儀零點 X | i16 | 1 | LSB | -511–511 | 0 | 鎖定 | 靜止時自動更新，不寫 NVS；±511 LSB ≈ ±31 °/s，涵蓋 datasheet 初始零點 ±20 °/s |
| 99 | `GYRO_BIAS_Y` | 陀螺儀零點 Y | i16 | 1 | LSB | -511–511 | 0 | 鎖定 |  |
| 100 | `GYRO_BIAS_Z` | 陀螺儀零點 Z | i16 | 1 | LSB | -511–511 | 0 | 鎖定 |  |
| 101 | `QNH` | 海平面氣壓 | u16 | 0.1 | hPa | 9000–11000 | 10132 | 鎖定、NVS | MCC 依 Open-Meteo 自動填入 |
| 106 | `VBAT_K` | 電壓換算斜率 k | u16 | 0.0001 |  | 20000–45000 | 31277 | 鎖定、NVS、校準 | vbat = k × 腳位電壓 + b；預設為分壓 (100k+47k)/47k，用「電池電壓校準」或直接輸入 |
| 107 | `VBAT_B` | 電壓換算截距 b | i16 | 1 | mV | -2000–2000 | 0 | 鎖定、NVS | 單點校準不改 b；兩點以上（腳位差 ≥ 100 mV）才一起算 |

### 系統 `sys`（120–139）

| ID | Name | 中文 | Type | Scale | Unit | Range | Default | Flags | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 120 | `BUZZER_ENABLE` | 蜂鳴器開關 | bool | 1 |  | 0–1 | 1 | 鎖定、NVS |  |
| 122 | `VBAT_CAUTION_MV` | 電池低電壓警告 | u16 | 1 | mV | 6000–8400 | 7000 | 鎖定、NVS |  |
| 123 | `VBAT_WARNING_MV` | 電池危險電壓 | u16 | 1 | mV | 6000–8400 | 6600 | 鎖定、NVS |  |

## 4. Commands

| ID | Name | 中文 | 任務密碼 | States | Args | Reply | Note |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `0x01` | `HELLO` | 握手 |  | 全部 | `protocol_version` u16、`unix_ms` u64 | `is_mcc` bool、`protocol_version` u16、`state` enum:state、`purpose` enum:purpose、`mission_created` u64、`device_name` str8、`mission_name` str8 | 地面站掃描 serial 與連線時送出；WiFi 上第一個成為 MCC，其餘拒絕（v8 起沒有觀眾）。回傳裝置與任務資訊（沒有任務時 mission_created = 0）；之後航電送 HEADER → PARAM_DUMP → STATUS。unix_ms ≠ 0 且為本次開機第一次時寫一筆 TIME_SYNC。serial 上 HELLO 不算連線，開始送 HEARTBEAT 才算 |
| `0x02` | `GET_ALL` | 讀取全部參數 |  | 全部 |  |  | 回 ACK 後送 PARAM_DUMP |
| `0x03` | `SET_PARAM` | 修改參數 |  | 全部 | `param_id` u8、`value` i32 |  | password 參數需任務密碼 |
| `0x04` | `PARAM_DEFAULT` | 恢復預設參數 | ✓ | IDLE、STANDBY |  |  | 恢復前的參數另存為「上次的參數」 |
| `0x05` | `PARAM_LAST` | 載入上次參數 |  | IDLE、STANDBY |  |  | 載入最近一次 PARAM_DEFAULT 前的參數；沒有就不變 |
| `0x10` | `MISSION_NEW` | 建立任務 |  | IDLE | `unix_ms` u64、`utc_offset_min` i16、`purpose` enum:purpose、`param_source` enum:param_source | `file_name` str8 | 新任務的密碼放在 CMD.password（不可為 0）；purpose = HIL 時整個任務為 HIL 模式，SIL 不接受；檔名重複回 BUSY（地面站加 1 s 重試）；之後用 MISSION_INFO 補上文字 |
| `0x13` | `MISSION_INFO` | 任務文字 |  | IDLE、STANDBY | `field` enum:text_field、`text` str8 |  | 每次一項；寫成一筆 HEADER_TEXT；必須已有任務 |
| `0x11` | `MISSION_END` | 結束任務 | ✓ | STANDBY、ARMED、BOOST、COAST、APOGEE、DESCENT_FREEFALL、DESCENT_CHUTE、LANDED、RECOVERED |  |  | → COMPLETE；地面站接著下載任務檔並送 MISSION_DONE |
| `0x15` | `MISSION_DONE` | 確認任務檔 | ✓ | COMPLETE | `size` u32、`crc32` u32 |  | 地面站下載並檢查完成後送出；大小與 CRC32（zlib）都相同才刪除任務檔（否則 MISMATCH）。之後寫一行裝置紀錄（history.jsonl）→ IDLE |
| `0x14` | `MISSION_PASSWORD` | 修改任務密碼 |  | STANDBY、ARMED、BOOST、COAST、APOGEE、DESCENT_FREEFALL、DESCENT_CHUTE、LANDED、RECOVERED、COMPLETE |  |  | 忘記密碼用；不檢查舊密碼，新密碼放在 CMD.password（不可為 0）；寫入 NVS 並記錄 PASSWORD_CHANGED |
| `0x20` | `ARM` | 進入待射 | ✓ | STANDBY |  |  | 需 IMU、氣壓計、SD 正常（HIL 時不檢查感測器）；實際飛行任務需開啟 BACKUP_TIMER_ENABLE（否則 SAFETY） |
| `0x21` | `DISARM` | 解除待射 |  | ARMED |  |  |  |
| `0x22` | `NOGO` | 中止 |  | ARMED |  |  | 立即生效，不需確認 |
| `0x23` | `TEST_FIRE` | 測試點火 | ✓ | STANDBY |  |  | 離架插銷必須已拔出（否則 SAFETY）；不需 RECOVERY_ENABLE；持續 PYRO_FIRE_MS |
| `0x30` | `FILE_LIST` | 檔案清單 |  | IDLE、STANDBY、LANDED、RECOVERED、COMPLETE | `start` u8 | `total` u8、`entries` list: size u32 + name str8，放得下幾筆就幾筆 |  |
| `0x31` | `FILE_GET` | 下載檔案 |  | IDLE、STANDBY、LANDED、RECOVERED、COMPLETE | `offset` u32、`name` str8 | `size` u32 | 之後連續送 FILE_CHUNK 給發出指令的連線；WiFi 也可用 HTTP GET /files/<name> |
| `0x32` | `FILE_STOP` | 停止下載 |  | 全部 |  |  |  |
| `0x42` | `REBOOT` | 重新開機 | ✓ | IDLE、STANDBY、LANDED、RECOVERED、COMPLETE |  |  |  |
| `0x50` | `CAL_GYRO` | 陀螺儀零點校正 |  | IDLE、STANDBY |  | `gx` i16、`gy` i16、`gz` i16 | 須靜止，取 1 s 平均 |
| `0x51` | `CAL_ACC_SAMPLE` | 加速度計取樣 |  | IDLE、STANDBY | `face` enum:axis | `ax` i16、`ay` i16、`az` i16 | 六面校準精靈每一面呼叫一次，回傳 1 s 原始平均值 |
| `0x52` | `CAL_VBAT_SAMPLE` | 電壓取樣 |  | IDLE、STANDBY |  | `pin_mv` u16、`vbat_mv` u16 | pin_mv 為 ADC 腳位電壓（8 次平均），vbat_mv 為目前 k、b 換算結果；MCC 用 pin_mv 與電表讀值算 k、b |

## 5. Events

| Code | Name | 中文 | Value |
| :--- | :--- | :--- | :--- |
| 1 | `BOOT` | 開機 | ESP32 reset reason（esp_reset_reason_t） |
| 2 | `STATE_CHANGE` | 狀態改變 | 新狀態 id |
| 3 | `LINK_CHANGE` | 連線改變 | link id |
| 4 | `ERROR` | 錯誤 | 錯誤碼 |
| 5 | `RECOVERY_FIRE` | 回收點火 | 點火持續時間 ms |
| 6 | `RECOVERY_WOULD_FIRE` | 應點火未點火 | 未滿足的保險 bit mask：bit0 實體插銷未拔出（HIL 任務不檢查）、bit1 RECOVERY_ENABLE 關閉（bit2 已刪除）；0 = 保險都滿足但點火計時器無法啟動 |
| 7 | `TEST_FIRE` | 測試點火 | 點火持續時間 ms |
| 8 | `NOGO` | 中止 | 0 NO-GO、1 DISARM |
| 9 | `GROUND_ZERO` | 地面歸零 | 地面氣壓 Pa |
| 10 | `GYRO_BIAS` | 陀螺儀零點更新 | x、y、z 各 10 bit 有號數（bit0–9 / 10–19 / 20–29） |
| 11 | `LOG_DROPPED` | 記錄遺失 | 遺失筆數 |
| 12 | `MISSION_START` | 任務開始 | 0 |
| 13 | `MISSION_END` | 任務結束 | 結束檢查 bit mask：bit0 RECOVERY 腳為 LOW、bit1 SD 寫入成功、bit2 檔案 CRC 全部正確 |
| 14 | `BACKUP_TIMER` | 備援計時器觸發 | 觸發時間 ms（BOOST 起算） |
| 15 | `HIL_START` | HIL 任務開始 | 0 |
| 17 | `MCC_CLAIM` | MCC 身分取得 | link id |
| 18 | `FLIGHT_RESUMED` | 重開機後恢復飛行狀態 | 恢復的狀態 id |
| 19 | `APOGEE_ALT` | 最高高度 | 最高高度 cm（相對地面） |
| 20 | `PASSWORD_CHANGED` | 任務密碼已修改 | 0 |
| 21 | `MISSION_DONE` | 任務檔已確認 | 0 比對相符並刪除 |
| 22 | `WIFI` | WiFi 開關 | 0 關閉（serial 連線中或 HIL 任務）、1 開啟 |
| 23 | `LAUNCH_BARO` | 氣壓備援判定發射 | 判定時的高度 cm（相對地面） |
| 24 | `SD_REMOUNTED` | SD 卡重新掛載 | 掛載前失敗的次數 |

## 6. Errors

u16 = `[domain 4 bit][severity 2 bit][code 10 bit]`

| Code | Domain | Severity | Name | 中文 |
| :--- | :--- | :--- | :--- | :--- |
| `0x0801` | SYS | CAUTION | `RESET_IN_FLIGHT` | 飛行中重開機，已從 RTC 記憶體恢復 |
| `0x1801` | PWR | CAUTION | `VBAT_LOW` | 電池電壓偏低 |
| `0x1C02` | PWR | WARNING | `VBAT_CRITICAL` | 電池電壓過低 |
| `0x2C01` | SENSOR | WARNING | `IMU_INIT_FAIL` | IMU 初始化失敗 |
| `0x2C02` | SENSOR | WARNING | `BARO_INIT_FAIL` | 氣壓計初始化失敗 |
| `0x2803` | SENSOR | CAUTION | `IMU_READ_FAIL` | IMU 讀取失敗 |
| `0x2804` | SENSOR | CAUTION | `BARO_READ_FAIL` | 氣壓計讀取失敗 |
| `0x2405` | SENSOR | ADVISORY | `NOT_STILL` | 校準時未靜止 |
| `0x3C01` | SD | WARNING | `SD_MOUNT_FAIL` | SD 卡無法掛載 |
| `0x3C02` | SD | WARNING | `SD_WRITE_FAIL` | SD 寫入失敗 |
| `0x3803` | SD | CAUTION | `LOG_OVERFLOW` | 記錄緩衝溢出 |
| `0x3804` | SD | CAUTION | `MISSION_FILE_MISSING` | 找不到任務檔 |
| `0x3405` | SD | ADVISORY | `SD_SPACE_LOW` | SD 剩餘空間不足 |
| `0x3806` | SD | CAUTION | `FILE_CRC_ERROR` | 任務檔有 CRC 錯誤的 record |
| `0x4401` | LINK | ADVISORY | `MCC_LOST` | MCC 連線中斷 |
| `0x4402` | LINK | ADVISORY | `MCC_CLAIM_REJECTED` | 已有 MCC，拒絕這條 WiFi 連線 |
| `0x4003` | LINK | INFO | `SERIAL_TX_DROP` | Serial 輸出緩衝已滿，丟棄部分 record |
| `0x5C01` | PYRO | WARNING | `PYRO_STUCK` | 點火腳未依預期回到 LOW |
| `0x5802` | PYRO | CAUTION | `LIFTOFF_PIN_IN` | 待射但離架插銷已拔出 |
| `0x6801` | FSM | CAUTION | `BACKUP_TIMER_FIRED` | 由備援計時器進入頂點 |
| `0x6C02` | FSM | WARNING | `UNEXPECTED_BOOST` | 非 ARMED 狀態偵測到發射加速度 |
| `0x7801` | CONFIG | CAUTION | `NVS_INVALID` | NVS 參數無效，改用預設值 |
| `0x7802` | CONFIG | CAUTION | `AXIS_INVALID` | IMU 朝上軸與正面軸不垂直 |
| `0x7403` | CONFIG | ADVISORY | `PROTOCOL_MISMATCH` | MCC 與韌體協定版本不同 |

## 7. Enums

### `state`

| ID | Name | 中文 | 說明 | 離開條件 |
| :--- | :--- | :--- | :--- | :--- |
| 0 | `IDLE` | 閒置 | 沒有任務，只等待建立任務（有線或無線） | 建立任務 → STANDBY |
| 1 | `STANDBY` | 待發 | 有任務、等待上架；可設定參數、校準、測試點火 | ARM＋任務密碼 → ARMED |
| 2 | `ARMED` | 待射 | 隨時可發射，參數全部鎖定 | 軸向比力超過 LAUNCH_ACC_MG 持續 LAUNCH_HOLD_MS → BOOST；NO-GO / DISARM → STANDBY |
| 3 | `BOOST` | 動力飛行 | 馬達推進中；備援計時器從這裡開始 | 軸向比力低於 BURNOUT_ACC_MG 持續 BURNOUT_HOLD_MS，或 IMU 故障且過了 APOGEE_LOCKOUT_MS → COAST；備援計時器 → APOGEE |
| 4 | `COAST` | 慣性爬升 | 推進結束，仍在上升 | BOOST 後 APOGEE_LOCKOUT_MS 起，高度比最高點低 APOGEE_DROP_CM 持續 APOGEE_HOLD_MS；或備援計時器 APOGEE_PREDICT_MS＋BACKUP_DELAY_MS → APOGEE |
| 5 | `APOGEE` | 頂點 | 唯一允許點火的狀態；延遲 PYRO_DELAY_MS 後決定一次（需離架插銷已拔出且 RECOVERY_ENABLE） | 點火決定完成且高度比最高點低 DESCENT_CONFIRM_CM → DESCENT |
| 6 | `DESCENT_FREEFALL` | 下降：自由落體 | 下降速率大，傘沒開或還沒開 | 下降速率低於 CHUTE_SPEED_CMS → DESCENT_CHUTE；高度穩定 → LANDED |
| 7 | `DESCENT_CHUTE` | 下降：開傘 | 下降速率在開傘範圍內（單向，不再回到 DESCENT_FREEFALL） | 高度變化小於 LANDED_ALT_CM 且加速度與 1 g 差小於 LANDED_ACC_TOL_MG 持續 LANDED_HOLD_MS → LANDED |
| 8 | `LANDED` | 落地 | 高度不再變化，加速度只剩重力 | 加速度與 1 g 差超過 RECOVERED_ACC_MG（被拿起） → RECOVERED |
| 9 | `RECOVERED` | 已回收 | 落地後被拿起 | 結束任務 → COMPLETE |
| 10 | `COMPLETE` | 任務結束 | 收到結束任務指令（任何任務狀態皆可）；關檔、檢查 CRC，等待地面站下載 | MISSION_DONE（地面站比對大小與 CRC32 後送出）→ 刪除任務檔、寫入裝置紀錄 → IDLE |

### `mode`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `LIVE` | 實測 |
| 1 | `HIL` | 硬體迴路模擬 |

### `link`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `NONE` | 無 |
| 1 | `SERIAL` | 有線 |
| 2 | `WIFI` | 無線 |

### `purpose`

| ID | Name | 中文 | 說明 |
| :--- | :--- | :--- | :--- |
| 1 | `FLIGHT` | 實際飛行 | 正式發射 |
| 0 | `TEST` | 實際測試 | 與正式任務相同，數據另外分類 |
| 4 | `HIL` | 硬體迴路模擬 | 航電改用地面站注入的感測器數據（mode = HIL） |
| 5 | `SIL` | 軟體迴路模擬 | 只在地面站執行（不送到航電） |

### `text_field`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `MISSION_NAME` | 任務名稱 |
| 1 | `LOCATION` | 地點 |
| 4 | `LEAD` | 負責人 |
| 5 | `DEVICE_NAME` | 裝置名稱 |

### `param_source`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `DEFAULT` | 韌體預設值 |
| 1 | `CURRENT` | 目前參數（= 上次的參數；設定檔由 MCC 之後逐一送 SET_PARAM） |

### `axis`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `X_POS` | +X |
| 1 | `X_NEG` | -X |
| 2 | `Y_POS` | +Y |
| 3 | `Y_NEG` | -Y |
| 4 | `Z_POS` | +Z |
| 5 | `Z_NEG` | -Z |

### `severity`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `INFO` | 資訊 |
| 1 | `ADVISORY` | 注意 |
| 2 | `CAUTION` | 警告 |
| 3 | `WARNING` | 危險 |

### `domain`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `SYS` | 系統 |
| 1 | `PWR` | 電源 |
| 2 | `SENSOR` | 感測器 |
| 3 | `SD` | 儲存 |
| 4 | `LINK` | 通訊 |
| 5 | `PYRO` | 點火 |
| 6 | `FSM` | 狀態機 |
| 7 | `CONFIG` | 參數 |

### `ack_result`

| ID | Name | 中文 |
| :--- | :--- | :--- |
| 0 | `OK` | 成功 |
| 1 | `DENIED` | 密碼錯誤，或非 MCC 的連線送出指令 |
| 3 | `LOCKED` | 參數已鎖定（ARMED 之後） |
| 4 | `OUT_OF_RANGE` | 超出範圍 |
| 5 | `BAD_STATE` | 目前狀態不允許 |
| 6 | `UNKNOWN` | 未知指令或參數 |
| 7 | `BUSY` | 忙碌中，稍後再試 |
| 8 | `SAFETY` | 安全條件未滿足（例如離架插銷未拔出、實際飛行時備援計時器關閉） |
| 9 | `NOT_STILL` | 未靜止，無法校準 |
| 10 | `NO_SD` | SD 卡無法使用 |
| 11 | `MISMATCH` | 檔案大小或 CRC32 與航電不符 |
