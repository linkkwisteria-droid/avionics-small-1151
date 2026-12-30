// 2-7 點火電路：在 Serial Monitor 送 f，IO32 輸出 1 秒，模擬 e-match 會亮會叫。
// ⚠ 禁止接真的 e-match！只能接模擬 e-match（LED＋470 Ω，並聯 3–24 V 有源蜂鳴器）。
//   這支程式沒有插銷、密碼、RECOVERY_ENABLE 任何一道保險，不可以裝進火箭。
// 接線：IO32 → IRLZ44N 閘極（10 kΩ 接到 GND），電池負極和開發板 GND 接在一起
// 上電：先插 USB 燒好程式，拔掉 OUT+ 到 5V 的線，再打開電池
// 預期：重置、拔插 USB、上傳時都不亮；送 f 才亮 1 秒，然後自己熄掉
#include <driver/gpio.h>
#define PIN_RECOVERY 32    // 腳位與極性同正式韌體 firmware/config.h
#define RECOVERY_ON  HIGH
#define FIRE_MS      1000  // 最長 1 秒，不可以再加長

void pyroInit() {   // setup() 第一件事，寫法同正式韌體 pyro.h
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);   // 先寫 LOW，再把腳位變成輸出
  pinMode(PIN_RECOVERY, OUTPUT);
  gpio_set_direction((gpio_num_t)PIN_RECOVERY, GPIO_MODE_INPUT_OUTPUT);  // 可讀回腳位實際電位
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
}

void setup() {
  pyroInit();
  Serial.begin(115200);
  Serial.println("\n只接模擬 e-match。送 f 輸出 1 秒");
}

void loop() {
  if (Serial.read() != 'f') return;
  digitalWrite(PIN_RECOVERY, RECOVERY_ON);
  bool on = digitalRead(PIN_RECOVERY) == RECOVERY_ON;
  delay(FIRE_MS);                             // 卡在這裡當掉就沒有人關：3-6 改用硬體計時器
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  Serial.printf("輸出時 %s，現在 %s\n", on ? "HIGH" : "LOW", digitalRead(PIN_RECOVERY) ? "HIGH" : "LOW");
  while (Serial.available()) Serial.read();   // 這 1 秒內多送的 f 不算，不會連續輸出
}
