// sensors.h — MPU6050、BMP280 暫存器驅動（不用外部函式庫）、電池電壓、HIL 注入。
// 設定值來自 protocol.yaml 的 sensors 區塊（SENS_*）；暫存器位址依 datasheet。
#pragma once
#include <Wire.h>

// ---------------------------------------------------------------------------
// I2C
// ---------------------------------------------------------------------------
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

void i2cBegin() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, I2C_HZ);
  Wire.setTimeOut(I2C_TIMEOUT_MS);
}

// ---------------------------------------------------------------------------
// MPU6050（RM-MPU-6000A-00）
// ---------------------------------------------------------------------------
#define MPU_SMPLRT_DIV 0x19
#define MPU_CONFIG 0x1A
#define MPU_GYRO_CONFIG 0x1B
#define MPU_ACCEL_CONFIG 0x1C
#define MPU_ACCEL_XOUT_H 0x3B
#define MPU_PWR_MGMT_1 0x6B
#define MPU_WHO_AM_I 0x75

// 位址腳不接（靠模組板載電阻）：先試預設位址，讀不到再試另一個，找到後記住
uint8_t g_imuAddr = I2C_ADDR_IMU, g_baroAddr = I2C_ADDR_BARO;

bool i2cProbe(uint8_t& addr, uint8_t reg, uint8_t& id) {   // 0x68 ↔ 0x69、0x76 ↔ 0x77
  for (uint8_t a : {addr, (uint8_t)(addr ^ 1)})
    if (i2cRead(a, reg, &id, 1)) { addr = a; return true; }
  return false;
}

bool imuInit() {
  uint8_t id = 0;
  if (!i2cProbe(g_imuAddr, MPU_WHO_AM_I, id)) return false;
  // 正版 MPU6050 = 0x68；部分 GY-521 副廠晶片回傳 0x70 / 0x72 / 0x98，暫存器相容
  if (id != 0x68 && id != 0x70 && id != 0x72 && id != 0x98) return false;
  i2cWrite(g_imuAddr, MPU_PWR_MGMT_1, 0x80);   // DEVICE_RESET
  delay(100);
  uint8_t cfg = SENS_IMU_AFS_SEL << 3, back = 0;
  bool ok = i2cWrite(g_imuAddr, MPU_PWR_MGMT_1, 0x01)   // 喚醒，時脈用 X 軸陀螺儀 PLL
         && i2cWrite(g_imuAddr, MPU_SMPLRT_DIV, SENS_IMU_SMPLRT_DIV)
         && i2cWrite(g_imuAddr, MPU_CONFIG, SENS_IMU_DLPF_CFG)
         && i2cWrite(g_imuAddr, MPU_GYRO_CONFIG, SENS_IMU_FS_SEL << 3)
         && i2cWrite(g_imuAddr, MPU_ACCEL_CONFIG, cfg)
         && i2cRead(g_imuAddr, MPU_ACCEL_CONFIG, &back, 1);
  return ok && back == cfg;
}

bool imuRead(Sample& s) {   // 14 bytes：ACCEL XYZ、TEMP、GYRO XYZ，big-endian
  uint8_t b[14];
  if (!i2cRead(g_imuAddr, MPU_ACCEL_XOUT_H, b, 14)) return false;
  for (uint8_t i = 0; i < 3; i++) {
    s.a[i] = (int16_t)(b[i * 2] << 8 | b[i * 2 + 1]);
    s.g[i] = (int16_t)(b[8 + i * 2] << 8 | b[9 + i * 2]);
  }
  return true;
}

// ---------------------------------------------------------------------------
// BMP280（BST-BMP280-DS001 §3.11、§4）
// ---------------------------------------------------------------------------
#define BMP_CALIB 0x88
#define BMP_ID 0xD0
#define BMP_RESET 0xE0
#define BMP_CTRL_MEAS 0xF4
#define BMP_CONFIG 0xF5
#define BMP_PRESS_MSB 0xF7
const uint8_t BARO_CTRL_MEAS = SENS_BARO_OSRS_T << 5 | SENS_BARO_OSRS_P << 2 | SENS_BARO_MODE;
const uint8_t BARO_CONFIG = SENS_BARO_T_SB << 5 | SENS_BARO_FILTER << 2;

struct { uint16_t T1; int16_t T2, T3; uint16_t P1; int16_t P2, P3, P4, P5, P6, P7, P8, P9; } g_bmp;

bool baroInit() {
  uint8_t id = 0, c[24];
  if (!i2cProbe(g_baroAddr, BMP_ID, id) || id != 0x58) return false;
  i2cWrite(g_baroAddr, BMP_RESET, 0xB6);
  delay(5);
  if (!i2cRead(g_baroAddr, BMP_CALIB, c, 24)) return false;
  memcpy(&g_bmp, c, 24);   // dig_T1..dig_P9，little-endian，與結構順序相同
  return i2cWrite(g_baroAddr, BMP_CONFIG, BARO_CONFIG)     // config 須在 sleep mode 寫入
      && i2cWrite(g_baroAddr, BMP_CTRL_MEAS, BARO_CTRL_MEAS);
}

bool baroRead(Sample& s) {
  uint8_t b[6];
  if (!i2cRead(g_baroAddr, BMP_PRESS_MSB, b, 6)) return false;
  int32_t adcP = (int32_t)b[0] << 12 | b[1] << 4 | b[2] >> 4;
  int32_t adcT = (int32_t)b[3] << 12 | b[4] << 4 | b[5] >> 4;
  if (adcP == 0x80000 || adcT == 0x80000) return false;   // 尚未量測或被略過

  // Bosch 官方整數補償公式（datasheet §3.11.3）
  int32_t v1 = ((((adcT >> 3) - ((int32_t)g_bmp.T1 << 1))) * g_bmp.T2) >> 11;
  int32_t v2 = (((((adcT >> 4) - (int32_t)g_bmp.T1) * ((adcT >> 4) - (int32_t)g_bmp.T1)) >> 12) * g_bmp.T3) >> 14;
  int32_t tFine = v1 + v2;
  s.temp = (tFine * 5 + 128) >> 8;   // 0.01 °C

  int64_t a = (int64_t)tFine - 128000;
  int64_t b2 = a * a * g_bmp.P6;
  b2 += (a * g_bmp.P5) << 17;
  b2 += (int64_t)g_bmp.P4 << 35;
  a = ((a * a * g_bmp.P3) >> 8) + ((a * g_bmp.P2) << 12);
  a = (((int64_t)1 << 47) + a) * g_bmp.P1 >> 33;
  if (a == 0) return false;
  int64_t p = 1048576 - adcP;
  p = (((p << 31) - b2) * 3125) / a;
  int64_t a2 = ((int64_t)g_bmp.P9 * (p >> 13) * (p >> 13)) >> 25;
  int64_t b3 = ((int64_t)g_bmp.P8 * p) >> 19;
  s.p = (uint32_t)(((p + a2 + b3) >> 8) + ((int64_t)g_bmp.P7 << 4));   // Pa × 256
  return true;
}

// ---------------------------------------------------------------------------
// 電池電壓（IO33，ADC1；analogReadMilliVolts 已套用 eFuse 校正）
// ---------------------------------------------------------------------------
uint16_t vbatPinMv() {
  uint32_t sum = 0;
  for (uint8_t i = 0; i < 8; i++) sum += analogReadMilliVolts(PIN_VBAT);
  return sum / 8;
}

// 轉換函數 vbat = k × pin + b（k = VBAT_K / 10000，b = VBAT_B mV）；k、b 由 MCC 電池電壓校準算出
uint16_t vbatFromPin(uint16_t pinMv) {
  int32_t mv = (int32_t)pinMv * PV(VBAT_K) / 10000 + PV(VBAT_B);
  return constrain(mv, 0, 65535);
}

// ---------------------------------------------------------------------------
// HIL：link task 寫入注入值，flight task 讀取
// ---------------------------------------------------------------------------
Sample g_hil;
portMUX_TYPE g_hilMux = portMUX_INITIALIZER_UNLOCKED;

void hilInjectImu(const RecHilImu& r) {
  portENTER_CRITICAL(&g_hilMux);
  memcpy(g_hil.a, &r.ax, 6);
  memcpy(g_hil.g, &r.gx, 6);
  portEXIT_CRITICAL(&g_hilMux);
}

void hilInjectBaro(const RecHilBaro& r) {
  portENTER_CRITICAL(&g_hilMux);
  g_hil.p = r.pressure;
  g_hil.temp = r.temperature;
  portEXIT_CRITICAL(&g_hilMux);
}

// ---------------------------------------------------------------------------
// 統一入口：LIVE 讀實體感測器，HIL 讀注入值；失敗時保留上一筆並每秒嘗試重新初始化
// ---------------------------------------------------------------------------
uint32_t g_imuRetry, g_baroRetry;

void sensorsInit() {
  analogSetPinAttenuation(PIN_VBAT, ADC_11db);
  i2cBegin();
  g_imuOk = imuInit();
  g_baroOk = baroInit();
  if (!g_imuOk) raiseError(E_IMU_INIT_FAIL);
  if (!g_baroOk) raiseError(E_BARO_INIT_FAIL);
}

bool readImu(Sample& s, uint32_t now) {
  if (g_mode == MODE_HIL) {
    portENTER_CRITICAL(&g_hilMux);
    memcpy(s.a, g_hil.a, 6);
    memcpy(s.g, g_hil.g, 6);
    portEXIT_CRITICAL(&g_hilMux);
    return true;
  }
  if (g_imuOk && imuRead(s)) return true;
  if (g_imuOk) raiseError(E_IMU_READ_FAIL);
  g_imuOk = false;
  if (now - g_imuRetry > 1000) { g_imuRetry = now; g_imuOk = imuInit(); }
  return false;
}

bool readBaro(Sample& s, uint32_t now) {
  if (g_mode == MODE_HIL) {
    portENTER_CRITICAL(&g_hilMux);
    s.p = g_hil.p;
    s.temp = g_hil.temp;
    portEXIT_CRITICAL(&g_hilMux);
    return s.p != 0;
  }
  if (g_baroOk && baroRead(s)) return true;
  if (g_baroOk && now - g_baroRetry < BARO_SETTLE_MS) return false;   // 剛重新初始化，第一次量測還沒完成：不算故障，也不再重置
  if (g_baroOk) raiseError(E_BARO_READ_FAIL);
  g_baroOk = false;
  if (now - g_baroRetry > 1000) { g_baroRetry = now; g_baroOk = baroInit(); }
  return false;
}
