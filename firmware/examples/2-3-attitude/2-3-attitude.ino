// 2-3 姿態：用三種方法算同一個角度（前後傾斜，X 軸抬起來多少度），畫成三條線。
//   raw   陀螺儀直接積分            → 放著不動也一直跑
//   bias  先扣掉零點再積分          → 好很多，久了還是會跑
//   fused 再用重力慢慢拉回來        → 不會跑掉
// 接線：GY-521 的 VCC → 3V3、GND → GND、SCL → P22、SDA → P21；模組正面朝上平放
// 預期：開機後前 3 秒不要碰它；之後打開 Serial Plotter 看三條線
// 不對先查：先用 2-2-imu 看六軸正不正常；bias 跑很快，就是量零點的時候有動到，按 EN 重來
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define IMU         0x68   // 掃到 0x69 就改成 0x69
#define TRUST_GYRO  0.98   // 多相信陀螺儀；改成 0.5 看看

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

void stop(const char* why) {   // 印出原因，不再往下做
  Serial.println(why);
  while (true) delay(1000);
}

float zero;                // 陀螺儀的零點（°/s）
float raw, bias, fused;    // 三種方法算出的角度（°）
unsigned long last;

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  imuInit();
  Serial.println("量零點 3 秒，不要碰它");
  int n = 0;
  for (unsigned long t0 = millis(); millis() - t0 < 3000; delay(5))
    if (imuRead()) {
      zero += -g[1];
      n++;
    }
  if (n == 0) stop("讀不到 IMU，檢查 VCC、GND、SCL、SDA");
  zero /= n;
  last = micros();
}

void loop() {
  delay(10);
  if (!imuRead()) return;
  unsigned long now = micros();
  float dt = (now - last) / 1e6;   // 秒
  last = now;

  float gyro = -g[1];              // 繞 Y 軸轉；加負號，方向才和下面的 pitch 一樣
  float pitch = atan2(a[0], sqrt(a[1] * a[1] + a[2] * a[2])) * 180 / PI;   // 從重力算

  raw += gyro * dt;
  bias += (gyro - zero) * dt;
  fused = TRUST_GYRO * (fused + (gyro - zero) * dt) + (1 - TRUST_GYRO) * pitch;
  Serial.printf("raw:%.2f,bias:%.2f,fused:%.2f\n", raw, bias, fused);
}
