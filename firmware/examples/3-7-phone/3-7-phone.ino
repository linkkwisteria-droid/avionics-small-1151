// 3-7 手機網頁：ESP32 自己當熱點，手機看加速度和高度，還可以開關綠燈。
// 接線：兩個感測器同 2-2（VCC → 3V3、SCL → P22、SDA → P21）；綠燈同 2-1（P13）
// 用法：手機 WiFi 連 avionics-practice（沒有密碼），瀏覽器打開 http://192.168.4.1
// 預期：數字每半秒更新；感測器沒接好時顯示 null
// 不對先查：手機有沒有跳回原本的 WiFi、有沒有選「保持連線」；先跑 2-2-imu 和 2-2-baro
// ⚠ 只是練習。網頁上不要放點火的按鈕；正式韌體的熱點一定要有密碼
#include <WebServer.h>
#include <WiFi.h>
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define PIN_LED_STATUS 13  // 綠燈
#define LED_ON      HIGH
#define IMU         0x68   // 掃到 0x69 就改成 0x69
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

const char PAGE[] = R"HTML(<!DOCTYPE html>
<html lang="zh-Hant">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>航電練習</title>
<body style="font-family:sans-serif;font-size:24px;text-align:center">
<h1>航電練習</h1>
<p>加速度 <b id="acc">-</b> g</p>
<p>海拔 <b id="alt">-</b> m</p>
<button style="font-size:24px" onclick="fetch('/led')">開關 LED</button>
<script>
setInterval(async () => {
  const d = await (await fetch("/data")).json();
  acc.textContent = d.acc;
  alt.textContent = d.alt;
}, 500);
</script>
)HTML";

WebServer server(80);
bool baroOk, led;

String readings() {   // 例如 {"acc":1.01,"alt":23.4}
  String acc = imuRead() ? String(sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]), 2) : "null";
  String alt = baroOk && baroRead() ? String(altitude(), 1) : "null";
  return "{\"acc\":" + acc + ",\"alt\":" + alt + "}";
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_STATUS, OUTPUT);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  imuInit();
  baroOk = baroInit();
  WiFi.softAP("avionics-practice");
  server.on("/", []() { server.send(200, "text/html", PAGE); });
  server.on("/data", []() { server.send(200, "application/json", readings()); });
  server.on("/led", []() {
    led = !led;
    digitalWrite(PIN_LED_STATUS, led ? LED_ON : !LED_ON);
    server.send(200, "text/plain", "ok");
  });
  server.begin();
  Serial.print("打開 http://");
  Serial.println(WiFi.softAPIP());
}

void loop() { server.handleClient(); }
