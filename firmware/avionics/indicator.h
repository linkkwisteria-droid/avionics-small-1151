// indicator.h — LED 與蜂鳴器。圖樣以 20 格 × 100 ms（2 s 一輪）的位元表示，bit0 為第一格。
#pragma once

#define PAT_SLOTS 20
#define PAT_SLOT_MS 100

// 綠燈 LED_STATUS：依狀態
const uint32_t LED_STATUS_PATTERN[STATE_COUNT] = {
  0x003E0 | 0x0001F,  // IDLE              1 Hz 慢閃
  0xFFFFF,            // STANDBY           恆亮
  0x55555,            // ARMED             5 Hz 快閃
  0xFFFFF,            // BOOST             恆亮
  0xFFFFF,            // COAST
  0xFFFFF,            // APOGEE
  0xFFFFF,            // DESCENT_FREEFALL
  0xFFFFF,            // DESCENT_CHUTE
  0x00005,            // LANDED            每 2 s 雙閃
  0x00005,            // RECOVERED
  0x00001,            // COMPLETE          每 2 s 短閃
};

// 蜂鳴器：ARMED 每 2 s 短響；LANDED 每 2 s 長響方便找箭；拿起來（RECOVERED）後完全靜音
const uint32_t BUZZER_PATTERN[STATE_COUNT] = {
  0, 0, 0x00001, 0, 0, 0, 0, 0, 0x0001F, 0, 0,
};

uint8_t g_beeps;             // 待響的短嗶聲數（錯誤提示、開機）
uint32_t g_beepNext;
bool g_beepOn;

void indicatorAlert(uint8_t severity) {   // ADVISORY 1 聲、CAUTION 2 聲、WARNING 3 聲
  if (severity >= SEVERITY_ADVISORY && g_beeps < severity) g_beeps = severity;
}

void indicatorInit() {
  for (uint8_t pin : {PIN_LED_LIFTOFF, PIN_LED_STATUS, PIN_BUZZER}) {
    digitalWrite(pin, !LED_ON);
    pinMode(pin, OUTPUT);
  }
  pinMode(PIN_LIFTOFF, INPUT_PULLUP);   // 內建上拉（約 45 kΩ），無外部電阻
  g_beeps = 1;                   // 開機響一聲
}

void indicatorUpdate(uint32_t now) {   // link task 每圈呼叫
  uint8_t slot = (now / PAT_SLOT_MS) % PAT_SLOTS;
  g_ledStat = LED_STATUS_PATTERN[g_state] >> slot & 1;
  g_ledLift = g_liftoffPulled;        // 紅燈：插銷拔出（實體保險解除）時亮
  digitalWrite(PIN_LED_STATUS, g_ledStat ? LED_ON : !LED_ON);
  digitalWrite(PIN_LED_LIFTOFF, g_ledLift ? LED_ON : !LED_ON);

  bool buzz = BUZZER_PATTERN[g_state] >> slot & 1;
  if (g_beeps || g_beepOn) {          // 提示音優先：響 100 ms、停 100 ms
    if ((int32_t)(now - g_beepNext) >= 0) {
      g_beepOn = !g_beepOn;
      if (!g_beepOn && g_beeps) g_beeps--;
      g_beepNext = now + 100;
    }
    buzz = g_beepOn;
  }
  if (g_state == STATE_RECOVERED) buzz = false;   // 拿起來後連提示音也不響
  digitalWrite(PIN_BUZZER, (buzz && PV(BUZZER_ENABLE)) ? BUZZER_ON : !BUZZER_ON);
}

void indicatorOff() {
  digitalWrite(PIN_LED_STATUS, !LED_ON);
  digitalWrite(PIN_LED_LIFTOFF, !LED_ON);
  digitalWrite(PIN_BUZZER, !BUZZER_ON);
}
