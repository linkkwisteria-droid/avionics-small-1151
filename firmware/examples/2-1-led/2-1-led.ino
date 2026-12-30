// 2-1 LED：紅燈與綠燈輪流亮 0.5 秒。
// 腳位與極性同正式韌體 firmware/config.h
#define PIN_LED_LIFTOFF 27    // 紅燈
#define PIN_LED_STATUS  13    // 綠燈
#define LED_ON          HIGH  // HIGH = 亮

void setup() {
  pinMode(PIN_LED_LIFTOFF, OUTPUT);
  pinMode(PIN_LED_STATUS, OUTPUT);
}

void loop() {
  digitalWrite(PIN_LED_LIFTOFF, LED_ON);
  digitalWrite(PIN_LED_STATUS, !LED_ON);
  delay(500);
  digitalWrite(PIN_LED_LIFTOFF, !LED_ON);
  digitalWrite(PIN_LED_STATUS, LED_ON);
  delay(500);
}
