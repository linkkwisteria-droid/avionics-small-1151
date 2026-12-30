// config.h — 編譯時設定：改了必須重新編譯燒錄，不開放地面站修改。
// 可由地面站修改的設定是「參數」，定義在 protocol.yaml。
#pragma once

// ===========================================================================
// 裝置
// ===========================================================================
#define DEVICE_NAME      "avionics-small-1151"   // WiFi SSID、地面站連線清單與任務檔都用這個名稱；多台航電時改成不同名稱
#define WIFI_PASSWORD    "12345678"              // WiFi 密碼（至少 8 字元）；地面站連線用，不是任務密碼。⚠ 這個 repo 是公開的，自己做的一定要換掉

// ===========================================================================
// 腳位（依 electronics/kicad/avionics.kicad_sch；改電路時只改這裡）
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
#define LIFTOFF_DEBOUNCE 3     // 離架插銷：連續幾圈飛行迴圈讀值相同才改變狀態（預設取樣率：地面 20 Hz ≈ 0.15 s、待射 200 Hz ≈ 15 ms、飛行 500 Hz ≈ 6 ms）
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
#define SD_SPI_SLOW_HZ   4000000   // 20 MHz 掛載失敗時改用（洞洞板飛線、模組電平轉換較慢）
#define SERIAL_BAUD      PROTO_SERIAL_BAUD   // 921600，定義在 protocol.yaml
#define SERIAL_TX_BUF    8192  // 緩衝滿時丟棄 record，不阻塞飛行迴圈
#define SERIAL_RX_BUF    1024

// ===========================================================================
// WiFi（IP 與 port 固定，定義在 protocol.yaml 的 network）
// ===========================================================================
#define WIFI_CHANNEL     6
// 發射功率是參數：WIFI_TX_GROUND（地面）、WIFI_TX_FLIGHT（BOOST 到 LANDED 前）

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
// 心跳逾時（serial 斷線、開 WiFi 前的等待）＝ protocol.yaml network.link_timeout_ms
#define STILL_TIME_MS      2000   // 連續靜止多久估計一次陀螺儀零點
#define STILL_GYRO_LSB     100    // 靜止判定：窗內每軸角速度的峰對峰變動（約 6 °/s）
#define CAL_TIME_MS        1000   // 校準取樣時間
#define RECOVERED_HOLD_MS  200    // 落地後超過回收判定加速度多久算被拿起
#define CHUTE_HOLD_MS      300    // 下降速率低於開傘門檻持續多久才算開傘（之後不再回到自由落體）
#define BARO_SETTLE_MS     50     // 氣壓計重新初始化後等第一筆數據的時間（第一次量測約 7.5 ms）
#define SD_RETRY_GROUND_MS 5000   // SD 寫入失敗後重新掛載的間隔：地面
#define SD_RETRY_FLIGHT_MS 500    //                               飛行（BOOST..LANDED 記錄段）
#define FLIGHT_WDT_S       3      // 看門狗逾時（s）：飛行迴圈卡住這麼久就重開機，再由 RTC 記憶體恢復
#define ERROR_REPEAT_MS    1000   // 同一個錯誤碼最快多久送一次
