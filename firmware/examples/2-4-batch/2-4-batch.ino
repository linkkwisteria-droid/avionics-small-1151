// 2-4 湊滿再寫：每秒 50 筆錄一分鐘，比較「每筆都寫」和「湊滿 512 bytes 再寫」。
// 接線：GY-BMP280 同 2-2-baro（VCC → 3V3）；SD 模組同 2-4-sd（VCC → 5V）
// 用法：BATCH 改 0 或 1 各上傳一次；開機就開始錄，每次存成新檔案，不會蓋掉舊的
// 預期：最後印出兩筆之間最長的間隔，應該是 20 ms 左右；每筆都寫的會比較長
// 不對先查：先分別跑 2-2-baro 和 2-4-sd
#include <SD.h>
#include <Wire.h>
#define BATCH       1      // 0 = 每筆都寫；1 = 湊滿 512 bytes 再寫
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define PIN_SPI_SCK  18
#define PIN_SPI_MISO 19
#define PIN_SPI_MOSI 23
#define PIN_SD_CS    5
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

void stop(const char* why) {   // 印出原因，不再往下做
  Serial.println(why);
  while (true) delay(1000);
}

File f;
char sec[512];     // 512 = SD 卡一個磁區的大小
size_t fill;       // 目前湊了幾 bytes

void secWrite() {
  f.write((uint8_t*)sec, fill);
  f.flush();
  fill = 0;
}

void secAppend(const char* s, size_t n) {   // 同正式韌體 logger.h 的 secAppend
  while (n) {
    size_t k = min(n, sizeof sec - fill);
    memcpy(sec + fill, s, k);
    fill += k, s += k, n -= k;
    if (fill == sizeof sec) secWrite();
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);
  if (!baroInit()) stop("找不到 BMP280");
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_SD_CS);
  if (!SD.begin(PIN_SD_CS)) stop("SD 卡掛載失敗");
  char path[24];
  int i = 1;
  do snprintf(path, sizeof path, "/%s_%d.csv", BATCH ? "batch" : "each", i++);
  while (SD.exists(path));
  f = SD.open(path, FILE_WRITE);
  if (!f) stop("開不了檔案");
  Serial.printf("開始錄 %s，一分鐘\n", path);

  const char* head = "time_ms,pressure_pa,altitude_m\n";
  secAppend(head, strlen(head));
  unsigned long start = millis(), last = start, longest = 0;
  while (millis() - start < 60000) {
    unsigned long now = millis();
    if (now - last < 20) continue;     // 每 20 ms 一筆
    longest = max(longest, now - last);
    last = now;
    if (!baroRead()) continue;
    char row[48];
    int n = snprintf(row, sizeof row, "%lu,%.1f,%.2f\n", now - start, pressure, altitude());   // 存原始的，沒有濾波
    secAppend(row, n);
    if (!BATCH) secWrite();
  }
  secWrite();                          // 剩下不滿 512 bytes 的也要寫
  f.close();
  Serial.printf("錄完了，可以拔卡。兩筆之間最長 %lu ms\n", longest);
}

void loop() {}
