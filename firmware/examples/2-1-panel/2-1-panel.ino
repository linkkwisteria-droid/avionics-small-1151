// 2-1 面板：綠燈閃爍；拔出離架插銷時紅燈亮、蜂鳴器響一聲，並計算拔出次數。
// 全部用 millis() 計時，不用 delay()，所以閃燈、讀插銷、蜂鳴器互不影響。
// 腳位與極性同正式韌體 firmware/config.h
#define PIN_LED_LIFTOFF 27    // 紅燈
#define PIN_LED_STATUS  13    // 綠燈
#define PIN_BUZZER      25
#define PIN_LIFTOFF     26
#define LED_ON          HIGH
#define BUZZER_ON       HIGH
#define LIFTOFF_PULLED  HIGH  // 插入時接 GND = LOW；拔出時由內建上拉電阻拉到 HIGH

bool pulled;               // 目前的插銷狀態：true = 已拔出
bool green;                // 綠燈是否亮著
int diff;                  // 連續幾次讀到和目前狀態不同
int count;                 // 累計拔出次數
unsigned long tBlink, tRead, tBeep;   // 上次閃燈、讀插銷、開始響的時間

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_LIFTOFF, OUTPUT);
  pinMode(PIN_LED_STATUS, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_LIFTOFF, INPUT_PULLUP);
  delay(10);               // 等上拉電阻把腳位拉到穩定
  pulled = digitalRead(PIN_LIFTOFF) == LIFTOFF_PULLED;   // 開機時的狀態，不算一次拔出
  digitalWrite(PIN_LED_LIFTOFF, pulled ? LED_ON : !LED_ON);
}

void loop() {
  unsigned long now = millis();

  if (now - tBlink >= 500) {   // 綠燈每 500 ms 切換
    tBlink = now;
    green = !green;
    digitalWrite(PIN_LED_STATUS, green ? LED_ON : !LED_ON);
  }

  if (now - tRead >= 10) {     // 每 10 ms 讀一次插銷，連續 3 次不同才改變（去彈跳）
    tRead = now;
    bool raw = digitalRead(PIN_LIFTOFF) == LIFTOFF_PULLED;
    diff = raw == pulled ? 0 : diff + 1;
    if (diff == 3) {
      diff = 0;
      pulled = raw;
      changed(now);
    }
  }

  if (now - tBeep >= 100) digitalWrite(PIN_BUZZER, !BUZZER_ON);   // 響 100 ms 後關閉
}

void changed(unsigned long now) {   // 插銷狀態改變時執行一次
  digitalWrite(PIN_LED_LIFTOFF, pulled ? LED_ON : !LED_ON);
  if (pulled) {
    count++;
    tBeep = now;
    digitalWrite(PIN_BUZZER, BUZZER_ON);
  }
  Serial.printf("%s，累計拔出 %d 次\n", pulled ? "插銷已拔出" : "插銷已插入", count);
}
