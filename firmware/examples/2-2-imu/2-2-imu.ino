// 2-2 IMU：先讀 WHO_AM_I，再每 0.1 秒印一次六軸。
// 接線：GY-521 的 VCC → 3V3、GND → GND、SCL → P22、SDA → P21
// 預期：WHO_AM_I = 0x68（相容晶片 0x70、0x72、0x98 也可以）；平放時一軸接近 +1 g，角速度接近 0
// 不對先查：先用 2-2-i2c-scan 看找不找得到 0x68
// Serial Plotter 只想看加速度時，把 gx、gy、gz 的勾取消
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define IMU         0x68   // 掃到 0x69 就改成 0x69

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

float a[3], g[3];   // 加速度（g）、角速度（°/s），順序 X、Y、Z

void imuInit() {
  i2cWrite(IMU, 0x6B, 0x80);   // PWR_MGMT_1：全部重設
  delay(100);
  i2cWrite(IMU, 0x6B, 0x01);   // 喚醒
  i2cWrite(IMU, 0x1A, 2);      // CONFIG：晶片內的低通，94 Hz
  i2cWrite(IMU, 0x1B, 3 << 3); // GYRO_CONFIG：±2000 °/s
  i2cWrite(IMU, 0x1C, 3 << 3); // ACCEL_CONFIG：±16 g
}

bool imuRead() {   // 從 0x3B 開始 14 bytes：加速度 XYZ、溫度、角速度 XYZ
  uint8_t b[14];
  if (!i2cRead(IMU, 0x3B, b, 14)) return false;
  for (int i = 0; i < 3; i++) {
    a[i] = (int16_t)(b[i * 2] << 8 | b[i * 2 + 1]) / 2048.0;
    g[i] = (int16_t)(b[8 + i * 2] << 8 | b[9 + i * 2]) / 16.4;
  }
  return true;
}

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  uint8_t id = 0;
  if (i2cRead(IMU, 0x75, &id, 1)) Serial.printf("WHO_AM_I = 0x%02X\n", id);
  imuInit();
}

void loop() {
  if (imuRead()) Serial.printf("ax:%.2f,ay:%.2f,az:%.2f,gx:%.1f,gy:%.1f,gz:%.1f\n", a[0], a[1], a[2], g[0], g[1], g[2]);
  else Serial.println("讀不到 IMU");
  delay(100);
}
