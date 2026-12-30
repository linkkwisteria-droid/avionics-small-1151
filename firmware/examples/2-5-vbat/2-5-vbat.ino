// 2-5 電池電壓：讀分壓後的 P33，換回電池電壓，再查表換成大概的百分比。
// 接線：電池正極 → 100k → P33 → 47k → GND；電池負極也要接到開發板的 GND
// ⚠ 接到 P33 之前先用電表量分壓中間那點，要小於 3.3 V
// 預期：和電表量到的差不多；差一點就把 RATIO 改成 3.1277 × 電表 ÷ 程式
// 不對先查：有沒有共用 GND、兩顆電阻有沒有放反
#define PIN_VBAT 33
#define RATIO    3.1277   // (100 + 47) / 47

// 兩顆串聯的電壓 → 百分比，只是大概的數字，接著負載時會偏低
const float TABLE[][2] = {
  {6.54, 0}, {7.22, 5}, {7.38, 10}, {7.46, 20}, {7.60, 40}, {7.74, 60}, {8.04, 80}, {8.40, 100},
};
const int N = sizeof TABLE / sizeof TABLE[0];

uint16_t vbatPinMv() {   // 讀 8 次平均，比較不會跳
  uint32_t sum = 0;
  for (uint8_t i = 0; i < 8; i++) sum += analogReadMilliVolts(PIN_VBAT);
  return sum / 8;
}

float percent(float v) {
  if (v <= TABLE[0][0]) return 0;
  for (int i = 1; i < N; i++)
    if (v < TABLE[i][0]) {   // 落在 i-1 和 i 之間，用比例算
      float k = (v - TABLE[i - 1][0]) / (TABLE[i][0] - TABLE[i - 1][0]);
      return TABLE[i - 1][1] + k * (TABLE[i][1] - TABLE[i - 1][1]);
    }
  return 100;
}

void setup() {
  Serial.begin(115200);
}

void loop() {
  uint16_t pin = vbatPinMv();
  float v = pin * RATIO / 1000;
  Serial.printf("P33 %u mV，電池 %.2f V，約 %.0f %%\n", pin, v, percent(v));
  delay(1000);
}
