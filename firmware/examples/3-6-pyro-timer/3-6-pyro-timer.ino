// 3-6 用硬體計時器關閉點火：輸出後故意讓主程式卡死，1 秒後還是要熄掉。
// ⚠ 禁止接真的 e-match！只能接模擬 e-match（LED＋470 Ω，並聯 3–24 V 有源蜂鳴器）。
//   這支程式沒有插銷、密碼、RECOVERY_ENABLE 任何一道保險，不可以裝進火箭。
// 接線與上電順序同 2-7
// 用法：在 Serial Monitor 送 f；主程式卡死後不再回應，按 EN 重來
// 預期：亮 1 秒後熄掉，Serial 停在「主程式卡死」
#include <esp_timer.h>
#include <driver/gpio.h>
#define PIN_RECOVERY 32    // 腳位與極性同正式韌體 firmware/config.h
#define RECOVERY_ON  HIGH
#define FIRE_MS      1000  // 最長 1 秒，不可以再加長

esp_timer_handle_t timer;

void pyroOff(void*) { digitalWrite(PIN_RECOVERY, !RECOVERY_ON); }   // 時間到，由計時器執行

void pyroInit() {   // setup() 第一件事，寫法同正式韌體 pyro.h
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);   // 先寫 LOW，再把腳位變成輸出
  pinMode(PIN_RECOVERY, OUTPUT);
  gpio_set_direction((gpio_num_t)PIN_RECOVERY, GPIO_MODE_INPUT_OUTPUT);  // 可讀回腳位實際電位
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  esp_timer_create_args_t a = {};
  a.callback = pyroOff;
  a.name = "pyro";
  if (esp_timer_create(&a, &timer) != ESP_OK) timer = nullptr;
}

bool pyroPulse() {   // 先設好什麼時候關，成功了才輸出
  if (!timer || esp_timer_start_once(timer, FIRE_MS * 1000ULL) != ESP_OK) return false;   // 單位 µs
  digitalWrite(PIN_RECOVERY, RECOVERY_ON);
  return true;
}

void setup() {
  pyroInit();
  Serial.begin(115200);
  Serial.println("\n只接模擬 e-match。送 f 輸出 1 秒");
}

void loop() {
  if (Serial.read() != 'f') return;
  if (!pyroPulse()) { Serial.println("計時器沒有啟動，不輸出"); return; }
  Serial.println("輸出中，主程式卡死");
  while (true) {}          // 故意卡死：關閉要靠計時器
}
