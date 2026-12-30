// 2-3 軌跡：角度（°）加上加速度積分兩次的位置（m），給 Serial Plotter 或 attitude-viewer.html。
// 接線：GY-521 的 VCC → 3V3、GND → GND、SCL → P22、SDA → P21；模組正面朝上平放
// 預期：開機後前 3 秒不要碰它；之後放著不動，位置還是會越跑越快，這是正常的
// 不對先查：先用 2-2-imu 看六軸正不正常；要從原點重來就按 EN
// 方向：x 向前、y 向左、z 向上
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

void stop(const char* why) {   // 印出原因，不再往下做
  Serial.println(why);
  while (true) delay(1000);
}

float zero[3];             // 陀螺儀的零點（°/s）
float roll, pitch, yaw;    // 角度（弧度）
float v[3], pos[3];        // 速度（m/s）、位置（m）
unsigned long last;

float rollFromGravity() { return atan2(a[1], a[2]); }
float pitchFromGravity() { return atan2(-a[0], sqrt(a[1] * a[1] + a[2] * a[2])); }

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  imuInit();
  Serial.println("量零點 3 秒，不要碰它");
  int n = 0;
  for (unsigned long t0 = millis(); millis() - t0 < 3000; delay(5))
    if (imuRead()) {
      for (int i = 0; i < 3; i++) zero[i] += g[i];
      n++;
    }
  if (n == 0) stop("讀不到 IMU，檢查 VCC、GND、SCL、SDA");
  for (int i = 0; i < 3; i++) zero[i] /= n;
  roll = rollFromGravity();    // 從目前的傾斜開始
  pitch = pitchFromGravity();
  last = micros();
}

void loop() {
  delay(20);
  if (!imuRead()) return;
  unsigned long now = micros();
  float dt = (now - last) / 1e6;   // 秒
  last = now;

  // 1. 角度：陀螺儀是跟著板子轉的，先換成 roll、pitch、yaw 的變化再積分
  float gx = radians(g[0] - zero[0]), gy = radians(g[1] - zero[1]), gz = radians(g[2] - zero[2]);
  float turn = gy * sin(roll) + gz * cos(roll);
  float cp = max(0.05f, (float)fabs(cos(pitch)));   // 垂直朝上時會除以 0，限制最小值
  if (cos(pitch) < 0) cp = -cp;
  float dRoll = gx + turn * sin(pitch) / cp, dPitch = gy * cos(roll) - gz * sin(roll);
  yaw += turn / cp * dt;           // 重力看不出水平轉了多少，所以 yaw 只能一直積分
  roll += dRoll * dt;
  pitch += dPitch * dt;
  float r = rollFromGravity() - roll;
  if (r > PI) r -= 2 * PI;         // 差超過半圈就走另一邊，不然會轉一大圈
  if (r < -PI) r += 2 * PI;
  roll += 0.02 * r;                // 用重力拉回一點點（互補濾波）
  pitch += 0.02 * (pitchFromGravity() - pitch);
  if (roll > PI) roll -= 2 * PI;
  if (roll < -PI) roll += 2 * PI;

  // 2. 把加速度從板子的方向轉到地面的方向：先 roll、再 pitch、最後 yaw
  float y1 = a[1] * cos(roll) - a[2] * sin(roll), z1 = a[1] * sin(roll) + a[2] * cos(roll);
  float x2 = a[0] * cos(pitch) + z1 * sin(pitch), z2 = -a[0] * sin(pitch) + z1 * cos(pitch);
  float world[3] = {x2 * cos(yaw) - y1 * sin(yaw), x2 * sin(yaw) + y1 * cos(yaw), z2 - 1};   // z 減掉 1 g 的重力

  // 3. 積分兩次：加速度 → 速度 → 位置
  for (int i = 0; i < 3; i++) {
    v[i] += world[i] * 9.80665 * dt;
    pos[i] += v[i] * dt;
  }
  Serial.printf("roll:%.1f,pitch:%.1f,yaw:%.1f,x:%.2f,y:%.2f,z:%.2f\n",
                degrees(roll), degrees(pitch), degrees(yaw), pos[0], pos[1], pos[2]);
}
