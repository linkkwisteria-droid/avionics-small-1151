// 3-1 兩個 task：一個每 10 ms 跑一次，另一個每次故意卡 200 ms。
// 接線：只要 USB
// 預期：卡住的時候，10 ms 的 task 還是照跑約 20 次，間隔都是 10 ms 左右
// 試試看：把兩個優先權對調，10 ms 的 task 就會被擋住，最長間隔變成 200 ms 以上；
//         再把 slowTask 的 vTaskDelay 拿掉，它就完全不會跑
volatile int runs;              // 10 ms 的 task 跑了幾次
volatile float shortest = 1e9, longest;   // 間隔（ms）

void fastTask(void*) {
  TickType_t wake = xTaskGetTickCount();
  unsigned long last = micros();
  for (;;) {
    xTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
    unsigned long now = micros();
    float ms = (now - last) / 1000.0;
    last = now;
    if (ms < shortest) shortest = ms;
    if (ms > longest) longest = ms;
    runs = runs + 1;
  }
}

void slowTask(void*) {
  for (;;) {
    unsigned long t0 = millis();
    while (millis() - t0 < 200) {}   // 故意一直佔著，不讓出來
    if (runs) Serial.printf("卡了 200 ms，10 ms 的 task 跑了 %d 次，間隔 %.1f 到 %.1f ms\n", runs, shortest, longest);
    else Serial.println("卡了 200 ms，10 ms 的 task 一次都沒有跑");
    runs = 0, shortest = 1e9, longest = 0;
    vTaskDelay(pdMS_TO_TICKS(20));
  }
}

void setup() {
  Serial.begin(115200);
  //                      函式      名稱    記憶體 參數     優先權  代號     核心
  xTaskCreatePinnedToCore(fastTask, "fast", 4096, nullptr, 5, nullptr, 1);
  xTaskCreatePinnedToCore(slowTask, "slow", 4096, nullptr, 2, nullptr, 1);
}

void loop() { delay(1000); }
