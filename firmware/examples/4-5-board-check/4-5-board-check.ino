// 4-5 板子檢查：焊好之後把每個零件看一次。不會碰點火腳（P32）。
// 接線：焊好的主板與艙門板；J1 什麼都不要接，電池開關先關，用 USB 供電
// 預期：前面四項都是「OK」；紅燈、綠燈、蜂鳴器依序動作 1 秒；之後每秒印插銷和電池電壓
// 不對先查：那個零件的 VCC、GND，再查訊號線；麵包板上會動的話，就是有線焊錯
#include <SD.h>
#include <Wire.h>
#define PIN_LED_LIFTOFF 27  // 紅燈
#define PIN_LED_STATUS  13  // 綠燈
#define PIN_BUZZER      25
#define PIN_LIFTOFF     26
#define PIN_VBAT        33
#define LED_ON          HIGH
#define BUZZER_ON       HIGH
#define LIFTOFF_PULLED  HIGH
#define VBAT_RATIO      3.1277
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define PIN_SPI_SCK  18
#define PIN_SPI_MISO 19
#define PIN_SPI_MOSI 23
#define PIN_SD_CS    5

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

void check(const char* name, bool ok) {
  Serial.printf("%s  %s\n", ok ? "OK  " : "失敗", name);
}

uint8_t find(uint8_t addr, uint8_t reg, uint8_t& id) {   // 試 addr 和下一個位址，回傳找到的；0 = 沒有
  for (uint8_t x : {addr, (uint8_t)(addr + 1)})
    if (i2cRead(x, reg, &id, 1)) return x;
  return 0;
}

bool gravityOk(uint8_t imu) {   // 放著不動，三軸合起來要接近 1 g
  uint8_t b[6];
  i2cWrite(imu, 0x6B, 0x01);       // 喚醒
  i2cWrite(imu, 0x1C, 3 << 3);     // ±16 g
  delay(100);
  if (!i2cRead(imu, 0x3B, b, 6)) return false;
  float sum = 0;
  for (int i = 0; i < 3; i++) {
    float a = (int16_t)(b[i * 2] << 8 | b[i * 2 + 1]) / 2048.0;
    sum += a * a;
  }
  Serial.printf("      加速度合起來 %.2f g\n", sqrt(sum));
  return sqrt(sum) > 0.9 && sqrt(sum) < 1.1;
}

bool sdOk() {   // 寫一個檔案再讀回來
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_SD_CS);
  if (!SD.begin(PIN_SD_CS)) return false;
  File f = SD.open("/check.txt", FILE_WRITE);
  f.print("1151");
  f.close();
  f = SD.open("/check.txt");
  bool ok = f.readString() == "1151";
  f.close();
  SD.remove("/check.txt");
  return ok;
}

void blink(const char* name, int pin, int on) {
  Serial.printf("看／聽  %s\n", name);
  digitalWrite(pin, on);
  delay(1000);
  digitalWrite(pin, !on);
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_LED_LIFTOFF, OUTPUT);
  pinMode(PIN_LED_STATUS, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_LIFTOFF, INPUT_PULLUP);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL, 400000);

  uint8_t id = 0;
  uint8_t imu = find(0x68, 0x75, id);
  check("IMU 有回答", imu);
  check("IMU 量到 1 g（板子不要動）", imu && gravityOk(imu));
  id = 0;
  check("氣壓計有回答", find(0x76, 0xD0, id) && id == 0x58);
  check("SD 卡寫入再讀回", sdOk());
  blink("紅燈", PIN_LED_LIFTOFF, LED_ON);
  blink("綠燈", PIN_LED_STATUS, LED_ON);
  blink("蜂鳴器", PIN_BUZZER, BUZZER_ON);
  Serial.println("拔插插銷看看；電池開關關著時，電壓接近 0 是正常的");
}

void loop() {
  bool pulled = digitalRead(PIN_LIFTOFF) == LIFTOFF_PULLED;
  digitalWrite(PIN_LED_LIFTOFF, pulled ? LED_ON : !LED_ON);
  Serial.printf("插銷%s，電池 %.2f V\n", pulled ? "已拔出" : "已插入", analogReadMilliVolts(PIN_VBAT) * VBAT_RATIO / 1000);
  delay(1000);
}
