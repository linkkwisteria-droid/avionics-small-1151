// 3-8 看門狗：task 卡住 3 秒，ESP32 就自己重開機。
// 接線：只要 USB
// 用法：在 Serial Monitor 送 x
// 預期：「執行中」停掉，約 3 秒後重開機，印出原因是看門狗；按 EN 或重插 USB 的原因不一樣
#include <esp_task_wdt.h>
#define WDT_S 3            // 同正式韌體的 FLIGHT_WDT_S

volatile bool stuck;       // 收到 x 就變成 true

const char* reason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON:  return "上電，或按了 EN";
    case ESP_RST_TASK_WDT: return "看門狗：有 task 卡住";
    case ESP_RST_PANIC:    return "程式當掉";
    case ESP_RST_BROWNOUT: return "電壓太低";
    case ESP_RST_SW:       return "程式自己要求重開";
    default:               return "其他";
  }
}

void flightTask(void*) {
  esp_task_wdt_config_t wdt = {WDT_S * 1000, 0, true};   // 逾時 ms；不看 idle task；逾時就重開機
  if (esp_task_wdt_reconfigure(&wdt) != ESP_OK) esp_task_wdt_init(&wdt);
  esp_task_wdt_add(NULL);          // 看著這個 task
  for (int i = 0; ; i++) {
    esp_task_wdt_reset();          // 每一圈都要重設倒數
    if (i % 10 == 0) Serial.println("執行中");
    while (stuck) {}               // 故意卡死
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}

void setup() {
  Serial.begin(115200);
  Serial.printf("\n開機原因：%s（%d）\n", reason(), esp_reset_reason());
  xTaskCreatePinnedToCore(flightTask, "flight", 4096, nullptr, 5, nullptr, 1);
}

void loop() {
  if (Serial.read() == 'x') {
    Serial.println("卡住了，等 3 秒");
    Serial.flush();                // 先送完再卡住
    stuck = true;
  }
  delay(10);
}
