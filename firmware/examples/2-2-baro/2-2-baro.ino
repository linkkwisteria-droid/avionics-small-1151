// 2-2 氣壓計：每 0.1 秒印一次氣壓（hPa）、溫度（°C）、海拔（m）。
// 接線：GY-BMP280 的 VCC → 3V3（接 5 V 會壞）、GND → GND、SCL → P22、SDA → P21
// 預期：氣壓約 1000 hPa；拿高一公尺，海拔的平均多約 1
// 不對先查：先用 2-2-i2c-scan 看找不找得到 0x76；海拔差幾十公尺是 QNH 不準
// Serial Plotter 只想看高度時，把 hPa、temp 的勾取消
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define BARO        0x76   // 掃到 0x77 就改成 0x77
#define QNH         1013.2 // 當天的海平面氣壓（hPa），查氣象署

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

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  while (!baroInit()) {
    Serial.println("找不到 BMP280");
    delay(1000);
  }
}

void loop() {
  if (baroRead()) Serial.printf("hPa:%.2f,temp:%.1f,alt:%.2f\n", pressure / 100, temperature, altitude());
  else Serial.println("讀不到氣壓計");
  delay(100);
}
