// 2-4 SD 卡：寫一個檔案、讀回來、接著寫，最後量每次寫入花多久。
// 接線：VCC → 5V、GND → GND、SCK → P18、MISO → P19、MOSI → P23、CS → P5
// 預期：印出 4 行內容，再印 200 次寫入的時間；大部分很快，偶爾有一次特別久
// 不對先查：卡片有沒有插到底、是不是 FAT32，再看 MOSI、MISO 有沒有接反
// 注意：會蓋掉卡片裡的 /log.csv
#include <SD.h>
#define PIN_SPI_SCK  18
#define PIN_SPI_MISO 19
#define PIN_SPI_MOSI 23
#define PIN_SD_CS    5

void stop(const char* why) {   // 印出原因，不再往下做
  Serial.println(why);
  while (true) delay(1000);
}

void show(const char* path) {
  File f = SD.open(path);
  while (f.available()) Serial.write(f.read());
  f.close();
}

void setup() {
  Serial.begin(115200);
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_SD_CS);
  if (!SD.begin(PIN_SD_CS)) stop("掛載失敗");

  File f = SD.open("/log.csv", FILE_WRITE);    // 從頭寫，原本的內容會不見
  if (!f) stop("開不了檔案");
  f.println("time,altitude");
  f.println("0,12.3");
  f.close();                                   // 關掉才算真的存好
  f = SD.open("/log.csv", FILE_APPEND);        // 接在後面寫
  f.println("20,12.4");
  f.println("40,12.6");
  f.close();
  Serial.println("讀回 /log.csv：");
  show("/log.csv");

  Serial.println("每次寫入 512 bytes 花的時間（ms）：");
  static uint8_t data[512];
  float longest = 0;
  f = SD.open("/speed.bin", FILE_WRITE);
  for (int i = 0; i < 200; i++) {
    unsigned long t0 = micros();
    f.write(data, sizeof data);
    f.flush();                                 // 真的寫進卡片
    float ms = (micros() - t0) / 1000.0;
    longest = max(longest, ms);
    Serial.printf("%.1f%s", ms, i % 20 == 19 ? "\n" : " ");
  }
  f.close();
  SD.remove("/speed.bin");
  Serial.printf("最久的一次 %.1f ms\n", longest);
}

void loop() {}
