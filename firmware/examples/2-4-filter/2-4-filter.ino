// 2-4 濾波：每秒 50 次，把原始的海拔和濾過的海拔畫成兩條線。
// 接線：GY-BMP280 的 VCC → 3V3（接 5 V 會壞）、GND → GND、SCL → P22、SDA → P21
// 預期：Serial Plotter 上 filtered 比 raw 平；拿高再放低，filtered 會慢一點
// 不對先查：先用 2-2-baro 看海拔正不正常
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define BARO        0x76   // 掃到 0x77 就改成 0x77
#define QNH         1013.2 // 當天的海平面氣壓（hPa），查氣象署
#define ALPHA       0.2    // 0 到 1：越小越平，也越慢；1 = 沒有低通

bool i2cWrite(uint8_t addr, uint8_t reg, uint8_t v) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  Wire.write(v);
  return Wire.endTransmission() == 0;
}

bool i2cRead(uint8_t addr, uint8_t reg, uint8_t* buf, uint8_t n) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(addr, n) != n) return false;
  for (uint8_t i = 0; i < n; i++) buf[i] = Wire.read();
  return true;
}

float pressure, temperature;   // Pa、°C

// 出廠校正係數與換算公式：照抄規格書（同正式韌體 sensors.h）
struct { uint16_t T1; int16_t T2, T3; uint16_t P1; int16_t P2, P3, P4, P5, P6, P7, P8, P9; } cal;

bool baroInit() {
  uint8_t id = 0;
  if (!i2cRead(BARO, 0xD0, &id, 1) || id != 0x58) return false;
  i2cWrite(BARO, 0xE0, 0xB6);   // 全部重設
  delay(5);
  if (!i2cRead(BARO, 0x88, (uint8_t*)&cal, 24)) return false;
  i2cWrite(BARO, 0xF5, 0);      // 不用晶片內的濾波
  i2cWrite(BARO, 0xF4, 1 << 5 | 2 << 2 | 3);   // 溫度 ×1、氣壓 ×2、連續量測
  delay(20);                    // 等第一筆量完
  return true;
}

bool baroRead() {
  uint8_t b[6];
  if (!i2cRead(BARO, 0xF7, b, 6)) return false;
  int32_t adcP = (int32_t)b[0] << 12 | b[1] << 4 | b[2] >> 4;
  int32_t adcT = (int32_t)b[3] << 12 | b[4] << 4 | b[5] >> 4;
  if (adcP == 0x80000 || adcT == 0x80000) return false;   // 還沒量好

  int32_t v1 = (((adcT >> 3) - ((int32_t)cal.T1 << 1)) * cal.T2) >> 11;
  int32_t v2 = (((((adcT >> 4) - (int32_t)cal.T1) * ((adcT >> 4) - (int32_t)cal.T1)) >> 12) * cal.T3) >> 14;
  int32_t tFine = v1 + v2;
  temperature = ((tFine * 5 + 128) >> 8) / 100.0;

  int64_t x = (int64_t)tFine - 128000;
  int64_t y = x * x * cal.P6;
  y += (x * cal.P5) << 17;
  y += (int64_t)cal.P4 << 35;
  x = ((x * x * cal.P3) >> 8) + ((x * cal.P2) << 12);
  x = (((int64_t)1 << 47) + x) * cal.P1 >> 33;
  if (x == 0) return false;
  int64_t p = 1048576 - adcP;
  p = (((p << 31) - y) * 3125) / x;
  int64_t p1 = ((int64_t)cal.P9 * (p >> 13) * (p >> 13)) >> 25;
  int64_t p2 = ((int64_t)cal.P8 * p) >> 19;
  pressure = (((p + p1 + p2) >> 8) + ((int64_t)cal.P7 << 4)) / 256.0;
  return true;
}

float altitude() {   // 海拔（公尺）
  return 44330 * (1 - pow(pressure / 100 / QNH, 0.190295));
}

float median5(float x) {   // 最近 5 筆排順序，拿中間那個：擋掉突然跳很高的一兩筆
  static float w[5];
  static int count;
  w[count++ % 5] = x;
  int n = min(count, 5);   // 剛開機還不滿 5 筆
  float s[5];
  memcpy(s, w, sizeof s);
  for (int i = 1; i < n; i++)
    for (int j = i; j > 0 && s[j] < s[j - 1]; j--) { float t = s[j]; s[j] = s[j - 1]; s[j - 1] = t; }
  return s[n / 2];
}

float filtered;

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  while (!baroInit() || !baroRead()) {
    Serial.println("找不到 BMP280");
    delay(1000);
  }
  filtered = altitude();   // 從第一筆開始，不要從 0 慢慢爬上來
}

void loop() {
  delay(20);
  if (!baroRead()) return;
  float raw = altitude();
  filtered += ALPHA * (median5(raw) - filtered);
  Serial.printf("raw:%.2f,filtered:%.2f\n", raw, filtered);
}
