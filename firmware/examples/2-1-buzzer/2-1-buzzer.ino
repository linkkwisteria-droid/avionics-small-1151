// 2-1 蜂鳴器：每 2 秒短響 0.1 秒。主動式蜂鳴器通電就會響，不需要產生頻率。
// 腳位與極性同正式韌體 firmware/config.h
#define PIN_BUZZER 25
#define BUZZER_ON  HIGH  // HIGH = 響

void setup() {
  pinMode(PIN_BUZZER, OUTPUT);
}

void loop() {
  digitalWrite(PIN_BUZZER, BUZZER_ON);
  delay(100);
  digitalWrite(PIN_BUZZER, !BUZZER_ON);
  delay(1900);
}
