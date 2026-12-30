// 2-2 I2C 掃描：把每個位址都叫一次，看誰有回答。
// 接線：兩個模組都是 VCC → 3V3、GND → GND、SCL → P22、SDA → P21（GY-BMP280 只能接 3.3 V）
// 預期：找到 0x68（GY-521）和 0x76（GY-BMP280）；0x69、0x77 也正常
// 不對先查：VCC、GND 有沒有接到，再查 SCL、SDA 有沒有接反
#include <Wire.h>
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22

void setup() {
  Serial.begin(115200);
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
}

void loop() {
  int n = 0;
  for (int addr = 1; addr < 127; addr++) {
    Wire.beginTransmission(addr);
    if (Wire.endTransmission() == 0) {   // 0 = 有回答
      Serial.printf("找到 0x%02X\n", addr);
      n++;
    }
  }
  if (n == 0) Serial.println("都沒有找到");
  Serial.println();
  delay(3000);
}
