// avionics.ino — 115-1 小火箭公版航電（NodeMCU-32S / ESP32）
//
// 開發板：NodeMCU-32S（ESP32 Arduino core 3.x 以上），不需安裝其他函式庫。
// 設計文件：docs/design/；協定：protocol.yaml（修改後執行 protocol_gen.py）。
//
// 三個 FreeRTOS task：
//   flightTask（core 1，優先 5）取樣、狀態機、點火、記錄決策   → fsm.h
//   loggerTask（core 1，優先 2）寫 SD                          → logger.h
//   linkTask  （core 0，優先 3）serial、WiFi、指令、燈號       → link.h、wifi_link.h
#include "config.h"
#include "protocol_gen.h"
#include "core.h"
#include "params.h"
#include "indicator.h"
#include "pyro.h"
#include "sensors.h"
#include "logger.h"
#include "mission.h"
#include "fsm.h"
#include "wifi_link.h"
#include "link.h"

void setup() {
  pyroInit();            // ⚠ 第一件事：點火腳輸出 LOW
  indicatorInit();
  setCpuFrequencyMhz(CPU_MHZ);
  Serial.setTxBufferSize(SERIAL_TX_BUF);
  Serial.setRxBufferSize(SERIAL_RX_BUF);
  Serial.begin(SERIAL_BAUD);

  coreInit();
  g_sdMutex = xSemaphoreCreateMutex();
  g_reqQ = xQueueCreate(8, 1);
  paramsBoot();
  sensorsInit();
  sdMount();
  missionBoot();         // 有未結束的任務就續寫（STANDBY）
  flightResume();        // 飛行中被重開機 → 從 RTC 記憶體恢復狀態
  linkInit();
  event(EV_BOOT, esp_reset_reason());

  xTaskCreatePinnedToCore(flightTask, "flight", 8192, nullptr, 5, nullptr, 1);
  xTaskCreatePinnedToCore(loggerTask, "logger", 6144, nullptr, 2, nullptr, 1);
  xTaskCreatePinnedToCore(linkTask, "link", 8192, nullptr, 3, nullptr, 0);
}

void loop() { vTaskDelete(nullptr); }   // 工作全部在上面三個 task
