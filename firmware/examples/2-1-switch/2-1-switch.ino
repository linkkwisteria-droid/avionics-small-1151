// 2-1 開關：讀取離架插銷，把狀態印到序列埠監控視窗（115200 baud）。
// 腳位與極性同正式韌體 firmware/config.h
#define PIN_LIFTOFF    26
#define LIFTOFF_PULLED HIGH  // 插入時接 GND = LOW；拔出時由內建上拉電阻拉到 HIGH

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LIFTOFF, INPUT_PULLUP);
}

void loop() {
  bool pulled = digitalRead(PIN_LIFTOFF) == LIFTOFF_PULLED;
  Serial.println(pulled ? "插銷已拔出" : "插銷已插入");
  delay(200);
}
