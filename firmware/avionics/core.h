// core.h — 共用狀態、任務時間、record 編碼 / 解析、輸出分流、事件與錯誤。
// SD、serial、WiFi 共用這裡唯一的 record 編碼器（emit）。
#pragma once
#include <freertos/stream_buffer.h>
#include <freertos/ringbuf.h>

// ---------------------------------------------------------------------------
// 共用狀態（寫入者寫在註解中；其他 task 只讀）
// ---------------------------------------------------------------------------
struct Sample {           // 感測器原始值，與 SENSOR record 相同
  int16_t a[3], g[3];
  uint32_t p;             // Pa × 256（Bosch Q24.8）
  int16_t temp;           // 0.01 °C
};

volatile uint8_t g_state = STATE_IDLE;  // 寫入：flight task（setState）
volatile uint8_t g_mode = MODE_LIVE;    // 寫入：建立任務（HIL 任務 = MODE_HIL）、開機續寫、任務結束
volatile bool g_imuOk, g_baroOk, g_sdOk, g_wifiOn, g_logOpen, g_logging, g_nogoLatched;
// g_logging = SENSOR 正在寫入 SD（飛行段：BOOST 前 PRETRIGGER_MS 到 LANDED 後 POSTLAND_LOG_MS）
volatile bool g_liftoffPulled;          // 實體離架插銷（debounce 後）
volatile bool g_ledLift, g_ledStat;     // LED 目前輸出
volatile bool g_pyroOn, g_pyroDone;     // 點火輸出中 / 本次飛行已做過點火決定
volatile uint16_t g_vbat;               // mV

Sample g_last;                          // 最新樣本（flight task 寫，link task 讀 TLM）
portMUX_TYPE g_lastMux = portMUX_INITIALIZER_UNLOCKED;

// 跨模組函式（定義在後面的檔案）
uint16_t statusFlags();
void indicatorAlert(uint8_t severity);
void wsPush(const uint8_t* f, size_t n, uint8_t dest, uint8_t client);

// ---------------------------------------------------------------------------
// 任務時間：t = 基準 + 開機後經過的 ms；跨重開機由任務檔尾端的 t 接續
// ---------------------------------------------------------------------------
uint32_t g_tBase, g_tRef;
uint32_t missionTime() { return g_tBase + (millis() - g_tRef); }
void setMissionTime(uint32_t t) { g_tRef = millis(); g_tBase = t; }

// ---------------------------------------------------------------------------
// Record：[SYNC][TYPE][LEN][t u32 + payload][CRC16]
// ---------------------------------------------------------------------------
#define FRAME_MAX 260
#define PAYLOAD_MAX 251     // 不含 t

uint16_t crc16(const uint8_t* d, size_t n) {   // CRC-16/CCITT-FALSE
  uint16_t c = 0xFFFF;
  while (n--) {
    c ^= (uint16_t)*d++ << 8;
    for (uint8_t i = 0; i < 8; i++) c = (c & 0x8000) ? (c << 1) ^ 0x1021 : c << 1;
  }
  return c;
}

size_t encodeFrame(uint8_t* out, uint8_t type, uint32_t t, const void* p, uint8_t n) {
  out[0] = PROTO_SYNC;
  out[1] = type;
  out[2] = n + 4;
  memcpy(out + 3, &t, 4);
  if (n) memcpy(out + 7, p, n);
  uint16_t c = crc16(out + 1, n + 6);
  out[7 + n] = c & 0xFF;
  out[8 + n] = c >> 8;
  return n + 9;
}

bool frameValid(const uint8_t* f, size_t avail) {  // f[0] 為 SYNC
  if (avail < 9 || f[0] != PROTO_SYNC || f[2] < 4) return false;
  size_t n = f[2] + 5;
  return n <= avail && (f[n - 2] | f[n - 1] << 8) == crc16(f + 1, f[2] + 2);
}

uint32_t frameTime(const uint8_t* f) { uint32_t t; memcpy(&t, f + 3, 4); return t; }

uint32_t crc32Update(uint32_t c, const uint8_t* d, size_t n) {   // CRC-32（同 zlib.crc32，可分段接續）
  c = ~c;
  while (n--) {
    c ^= *d++;
    for (uint8_t i = 0; i < 8; i++) c = (c >> 1) ^ (0xEDB88320u & -(c & 1));
  }
  return ~c;
}

struct Parser {             // byte stream → 完整 record（serial、WebSocket 共用）
  uint8_t buf[FRAME_MAX];
  uint16_t n = 0;
  bool feed(uint8_t b) {    // 回傳 true 時 buf 內為一筆 CRC 正確的 record
    if (n == 0 && b != PROTO_SYNC) return false;
    buf[n++] = b;
    if (n == 3 && b < 4) { n = 0; return false; }
    if (n >= 3 && n == buf[2] + 5u) { n = 0; return frameValid(buf, FRAME_MAX); }
    return false;
  }
};

// ---------------------------------------------------------------------------
// 輸出分流：一個 record 依 protocol.yaml 的 log / wifi 送往 SD、serial、WiFi
// ---------------------------------------------------------------------------
enum : uint8_t { D_SD = 1, D_SERIAL = 2, D_WS_MCC = 4, D_WS_VIEW = 8, D_DEFAULT = 0xFF };

SemaphoreHandle_t g_emitMutex;      // 遞迴互斥：保證多個 task 輸出的 record 不交錯
StreamBufferHandle_t g_logSb;       // → logger task → SD
uint32_t g_logDropped, g_serialDropped;

uint8_t defaultDest(uint8_t type) {
  uint8_t f = recFlags(type), d = 0;
  if (f & RF_LOG) d |= D_SD | D_SERIAL;
  if (f & RF_WIFI_ALL) d |= D_WS_MCC | D_WS_VIEW;
  if (f & RF_WIFI_MCC) d |= D_WS_MCC;
  return d;
}

void lockEmit() { xSemaphoreTakeRecursive(g_emitMutex, portMAX_DELAY); }
void unlockEmit() { xSemaphoreGiveRecursive(g_emitMutex); }

// client：0 = 依 dest 廣播；1..8 = 只送給該 WebSocket 連線
void emitFrame(const uint8_t* f, size_t n, uint8_t dest, uint8_t client = 0) {
  lockEmit();
  if ((dest & D_SD) && g_logOpen) {
    if (xStreamBufferSpacesAvailable(g_logSb) >= n) xStreamBufferSend(g_logSb, f, n, 0);
    else g_logDropped++;
  }
  if (dest & D_SERIAL) {
    if (Serial.availableForWrite() >= (int)n) Serial.write(f, n);
    else g_serialDropped++;
  }
  if (g_wifiOn && (client || (dest & (D_WS_MCC | D_WS_VIEW)))) wsPush(f, n, dest, client);
  unlockEmit();
}

void emit(uint8_t type, const void* p, uint8_t n, uint8_t dest = D_DEFAULT, uint8_t client = 0) {
  uint8_t f[FRAME_MAX];
  lockEmit();   // 時間戳在鎖內取得，同一個輸出流的 t 不會倒退
  size_t len = encodeFrame(f, type, missionTime(), p, n);
  emitFrame(f, len, dest == D_DEFAULT ? defaultDest(type) : dest, client);
  unlockEmit();
}

// 回覆給指定連線：0 = serial，1..8 = WebSocket
#define LINK_ID_SERIAL 0
void emitTo(uint8_t link, uint8_t type, const void* p, uint8_t n) {
  if (link == LINK_ID_SERIAL) emit(type, p, n, D_SERIAL);
  else emit(type, p, n, 0, link);
}

// ---------------------------------------------------------------------------
// 事件與錯誤
// ---------------------------------------------------------------------------
void event(uint8_t code, int32_t value) {
  RecEvent e{code, value};
  emit(REC_EVENT, &e, sizeof e);
}

uint32_t g_errLast[ERR_COUNT];
void raiseError(uint8_t e) {   // 同一錯誤 ERROR_REPEAT_MS 內只送一次
  uint32_t now = millis() | 1;
  if (g_errLast[e] && now - g_errLast[e] < ERROR_REPEAT_MS) return;
  g_errLast[e] = now;
  event(EV_ERROR, ERR_CODES[e]);
  indicatorAlert(ERR_SEVERITY(ERR_CODES[e]));
}

void coreInit() {
  g_emitMutex = xSemaphoreCreateRecursiveMutex();
  g_logSb = xStreamBufferCreate(LOG_RING_BYTES, 1);
}
