// 3-2 封包：包一筆、改壞一個 byte、再各解一次。
// 接線：只要 USB
// 預期：第一筆解得出來，改壞的那筆被丟掉
// 格式：0xA5｜類型｜長度｜時間 4 bytes｜內容｜檢查碼 2 bytes（同正式韌體 core.h）
#define SYNC 0xA5

struct __attribute__((packed)) Data { int16_t altitude; int16_t temperature; };   // 內容：高度 cm、溫度 0.01 °C

uint16_t crc16(const uint8_t* d, size_t n) {   // CRC-16/CCITT-FALSE
  uint16_t c = 0xFFFF;
  while (n--) {
    c ^= (uint16_t)*d++ << 8;
    for (uint8_t i = 0; i < 8; i++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : c << 1;
  }
  return c;
}

size_t encodeFrame(uint8_t* out, uint8_t type, uint32_t t, const void* p, uint8_t n) {
  out[0] = SYNC;
  out[1] = type;
  out[2] = n + 4;               // 長度 = 時間 + 內容
  memcpy(out + 3, &t, 4);
  memcpy(out + 7, p, n);
  uint16_t c = crc16(out + 1, n + 6);
  out[7 + n] = c & 0xFF;
  out[8 + n] = c >> 8;
  return n + 9;
}

bool frameValid(const uint8_t* f, size_t avail) {
  if (avail < 9 || f[0] != SYNC || f[2] < 4) return false;
  size_t n = f[2] + 5;
  return n <= avail && (f[n - 2] | f[n - 1] << 8) == crc16(f + 1, f[2] + 2);
}

void receive(const char* name, const uint8_t* f, size_t n) {
  Serial.printf("%s：", name);
  for (size_t i = 0; i < n; i++) Serial.printf("%02X ", f[i]);
  if (!frameValid(f, n)) {
    Serial.println("→ 檢查碼不對，丟掉");
    return;
  }
  uint32_t t;
  Data d;
  memcpy(&t, f + 3, 4);
  memcpy(&d, f + 7, sizeof d);
  Serial.printf("→ 時間 %lu ms，高度 %.2f m，溫度 %.2f °C\n", (unsigned long)t, d.altitude / 100.0, d.temperature / 100.0);
}

void setup() {
  Serial.begin(115200);
  Data d = {4420, 2534};        // 44.20 m、25.34 °C
  uint8_t f[32];
  size_t n = encodeFrame(f, 1, 3400, &d, sizeof d);
  receive("原本的", f, n);
  f[7] ^= 0x01;                 // 只改一個 bit
  receive("改壞的", f, n);
}

void loop() {}
