// config.h — 編譯時設定：改了必須重新編譯燒錄，不開放地面站修改。
// 可由地面站修改的設定是「參數」，定義在 protocol.yaml。
#pragma once

// ===========================================================================
// 腳位（依 hardware/electronics/kicad/avionics.kicad_sch；改電路時只改這裡）
// ===========================================================================
#define PIN_I2C_SDA      21   // I2C_SDA      → U2 BMP280、U5 MPU6050
#define PIN_I2C_SCL      22   // I2C_SCL
#define PIN_SPI_SCK      18   // SPI_SCK      → U4 MicroSD（VSPI）
#define PIN_SPI_MISO     19   // SPI_MISO
#define PIN_SPI_MOSI     23   // SPI_MOSI
#define PIN_SD_CS        5    // SPI_CS（strapping pin，開機時內建上拉 = HIGH）
#define PIN_RECOVERY     32   // RECOVERY     → Q2 閘極（R5 下拉）
#define PIN_BUZZER       25   // BUZZER       → BZ1 主動式蜂鳴器
#define PIN_LED_LIFTOFF  27   // LED_LIFTOFF  → R1 → D1 紅
#define PIN_LED_STATUS   13   // LED_STATUS   → R2 → D2 綠
#define PIN_LIFTOFF      26   // HATCH_LIFTOFF ← SW2 離架插銷（內建上拉）
#define PIN_VBAT         33   // VBAT_SENSE   ← R3 / R6 分壓（ADC1_CH5）

// 極性
#define RECOVERY_ON      HIGH  // Active-High：HIGH 時 Q2 導通點火
#define LIFTOFF_PULLED   HIGH  // 插銷插入接 GND = LOW；拔出由內建上拉 = HIGH
#define LIFTOFF_DEBOUNCE 3     // 離架插銷：連續幾圈飛行迴圈讀值相同才改變狀態（地面 10 Hz ≈ 0.3 s、飛行 200 Hz ≈ 15 ms）
#define LED_ON           HIGH
#define BUZZER_ON        HIGH

// ===========================================================================
// 匯流排
// ===========================================================================
#define I2C_ADDR_IMU     0x68  // MPU6050，AD0 不接（GY-521 板載下拉）；找不到時改試 0x69
#define I2C_ADDR_BARO    0x76  // BMP280，SDO 不接（靠模組板載電阻）；找不到時改試 0x77
#define I2C_HZ           400000
#define I2C_TIMEOUT_MS   5     // 單次傳輸逾時，避免匯流排卡住整個飛行迴圈
#define SD_SPI_HZ        20000000
#define SERIAL_BAUD      PROTO_SERIAL_BAUD   // 921600，定義在 protocol.yaml
#define SERIAL_TX_BUF    8192  // 緩衝滿時丟棄 record，不阻塞飛行迴圈
#define SERIAL_RX_BUF    1024

// ===========================================================================
// WiFi
// ===========================================================================
#define WIFI_SSID_PREFIX "AVIONICS-"   // 後面接 MAC 末 4 碼，例如 AVIONICS-3A7F
#define WIFI_PASSWORD    "ncku1151"    // 至少 8 字元
#define WIFI_CHANNEL     6
#define WIFI_TX_POWER    WIFI_POWER_11dBm  // 降低發射功率以減少耗電與發熱；距離不夠再調高
#define HTTP_PORT        80            // 觀眾網頁與 /files 下載
#define WS_PORT          81            // WebSocket（binary record）

// ===========================================================================
// 電源與溫度
// ===========================================================================
#define CPU_MHZ          160   // 240 → 160 MHz：運算量足夠，耗電與發熱較低（WiFi 需 ≥ 80）

// ===========================================================================
// 記憶體
// ===========================================================================
#define LOG_RING_BYTES   24576 // 送往 SD 的 record 緩衝；SD 卡偶發延遲時不掉資料
#define WS_RING_BYTES    8192  // 送往 WiFi 的 record 緩衝
#define PRETRIG_SLOTS    512   // 發射前環形緩衝（SENSOR 筆數）；PRETRIGGER_MS 上限 = 筆數 ÷ 待射記錄率
#define HEADER_BUF_BYTES 1536  // HEADER + HEADER_TEXT 副本，重新連線時重送

// ===========================================================================
// 時間（ms）
// ===========================================================================
#define STATUS_PERIOD_MS   1000   // STATUS 心跳
#define POWER_PERIOD_MS    1000   // POWER 記錄
#define MCC_TIMEOUT_MS     3000   // 多久沒收到 HEARTBEAT 視為 MCC 斷線
#define CONFIRM_VALID_MS   30000  // 確認碼有效時間
#define COMPLETE_HOLD_MS   3000   // COMPLETE 停留多久回到 IDLE
#define SLEEP_LISTEN_MS    5000   // 一般休眠醒來後等待 MCC 的時間
#define STILL_TIME_MS      2000   // 連續靜止多久估計一次陀螺儀零點
#define STILL_GYRO_LSB     50     // 靜止判定的角速度門檻（約 3 °/s）
#define CAL_TIME_MS        1000   // 校準取樣時間
#define RECOVERED_HOLD_MS  200    // 落地後超過回收判定加速度多久算被拿起
#define FLIGHT_WDT_S       3      // 看門狗逾時（s）；Arduino core 已啟用看門狗時沿用 core 的設定（預設 5 s）
#define ERROR_REPEAT_MS    1000   // 同一個錯誤碼最快多久送一次
