// logger.h — SD 卡：任務檔（append）、512 B 磁區寫入、依狀態 flush、發射前環形緩衝補寫、結束檢查。
// 只有 logger task 寫任務檔；其他 task 讀寫 SD 時一律先取得 g_sdMutex。
#pragma once
#include <SD.h>
#include <SPI.h>

#define MISSION_DIR "/missions"
#define PARAMS_FILE "/params.bin"
#define SENSOR_FRAME_BYTES (9 + sizeof(RecSensor))   // 27

SemaphoreHandle_t g_sdMutex;
File g_logFile;
char g_logPath[40];
bool g_sdWriteFailed;

// 發射前環形緩衝：ARMED 時沒寫進 SD 的 SENSOR，BOOST 時補寫
uint8_t g_pre[PRETRIG_SLOTS][SENSOR_FRAME_BYTES];
uint16_t g_preHead, g_preCount;
volatile uint32_t g_preCutoff;               // 只補寫 t ≥ cutoff 的筆數
volatile bool g_preDumpReq, g_logEndReq, g_logEndDone, g_logFlushReq;
volatile uint8_t g_logEndMask;

void sdLock() { xSemaphoreTake(g_sdMutex, portMAX_DELAY); }
void sdUnlock() { xSemaphoreGive(g_sdMutex); }

bool sdMount() {
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_SD_CS);
  g_sdOk = SD.begin(PIN_SD_CS, SPI, SD_SPI_HZ);
  if (!g_sdOk) { raiseError(E_SD_MOUNT_FAIL); return false; }
  if (!SD.exists(MISSION_DIR)) SD.mkdir(MISSION_DIR);
  if (SD.totalBytes() - SD.usedBytes() < 16ULL * 1024 * 1024) raiseError(E_SD_SPACE_LOW);
  return true;
}

void missionPath(char* out, const char* name) { snprintf(out, 40, MISSION_DIR "/%s.bin", name); }

// 開啟任務檔；create = true 時檔案必須不存在
bool logOpen(const char* name, bool create) {
  sdLock();
  missionPath(g_logPath, name);
  bool ok = g_sdOk && (create ? !SD.exists(g_logPath) : SD.exists(g_logPath));
  if (ok) g_logFile = SD.open(g_logPath, FILE_APPEND);
  ok = ok && g_logFile;
  sdUnlock();
  g_logOpen = ok;
  return ok;
}

// 掃描一段檔案內容，對每筆 CRC 正確的 record 呼叫 fn；回傳 CRC 錯誤（找不到下一個 SYNC 前跳過）的次數
template <typename F>
uint32_t scanFrames(const uint8_t* buf, size_t n, F fn) {
  uint32_t bad = 0;
  for (size_t i = 0; i < n;) {
    if (buf[i] != PROTO_SYNC) { i++; continue; }
    if (i + 9 > n || i + buf[i + 2] + 5u > n) break;   // 不完整（交給下一段）
    if (frameValid(buf + i, n - i)) { fn(buf + i); i += buf[i + 2] + 5; }
    else { bad++; i++; }
  }
  return bad;
}

// 讀任務檔尾端最後一筆有效 record 的 t
uint32_t logLastTime(const char* path) {
  uint8_t buf[1024];
  uint32_t t = 0;
  sdLock();
  File f = SD.open(path, FILE_READ);
  if (f) {
    size_t sz = f.size(), start = sz > sizeof buf ? sz - sizeof buf : 0;
    f.seek(start);
    size_t n = f.read(buf, sizeof buf);
    f.close();
    scanFrames(buf, n, [&](const uint8_t* fr) { t = frameTime(fr); });
  }
  sdUnlock();
  return t;
}

// 讀任務檔開頭的 HEADER / HEADER_TEXT，供重新連線時重送
template <typename F>
void logReadHead(const char* path, F fn) {
  uint8_t buf[2048];
  sdLock();
  File f = SD.open(path, FILE_READ);
  size_t n = f ? f.read(buf, sizeof buf) : 0;
  if (f) f.close();
  sdUnlock();
  scanFrames(buf, n, [&](const uint8_t* fr) { if (fr[1] == REC_HEADER || fr[1] == REC_HEADER_TEXT) fn(fr); });
}

// 檢查整個檔案的 CRC（結束任務時）；回傳 true = 沒有錯誤
bool logVerify(const char* path) {
  static uint8_t buf[2048];
  uint32_t bad = 0;
  sdLock();
  File f = SD.open(path, FILE_READ);
  if (!f) { sdUnlock(); return false; }
  size_t keep = 0;
  while (true) {
    size_t n = keep + f.read(buf + keep, sizeof buf - keep);
    if (n == keep) break;
    size_t used = 0;
    bad += scanFrames(buf, n, [&](const uint8_t* fr) { used = fr - buf + fr[2] + 5; });
    // 從最後一筆完整 record 之後保留未處理的尾巴
    if (used == 0) used = n > 260 ? n - 260 : 0;
    keep = n - used;
    memmove(buf, buf + used, keep);
    vTaskDelay(1);
  }
  f.close();
  sdUnlock();
  return bad == 0;
}

void paramsToSd() {   // /params.bin = 目前參數（PARAM_DUMP record）
  if (!g_sdOk) return;
  uint8_t f[FRAME_MAX], p[PAYLOAD_MAX];
  sdLock();
  File file = SD.open(PARAMS_FILE, FILE_WRITE);
  for (int i = 0; file && i < PARAM_COUNT;) {
    uint8_t cnt = 0;
    while (i < PARAM_COUNT && cnt < 50) {
      p[1 + cnt * 5] = PARAM_DEFS[i].id;
      memcpy(p + 2 + cnt * 5, &g_param[i], 4);
      cnt++, i++;
    }
    p[0] = cnt;
    file.write(f, encodeFrame(f, REC_PARAM_DUMP, missionTime(), p, 1 + cnt * 5));
  }
  if (file) file.close();
  sdUnlock();
}

// ---------------------------------------------------------------------------
// logger task
// ---------------------------------------------------------------------------
uint8_t g_sec[512];
size_t g_secFill;

bool secWrite(bool flush) {   // 寫出磁區緩衝；flush = 同時更新 FAT
  if (!g_logFile) return false;
  sdLock();
  bool ok = g_logFile.write(g_sec, g_secFill) == g_secFill;
  if (flush) g_logFile.flush();
  sdUnlock();
  g_secFill = 0;
  if (!ok && !g_sdWriteFailed) { g_sdWriteFailed = true; raiseError(E_SD_WRITE_FAIL); }
  return ok;
}

void secAppend(const uint8_t* f, size_t n) {
  while (n) {
    size_t k = min(n, sizeof g_sec - g_secFill);
    memcpy(g_sec + g_secFill, f, k);
    g_secFill += k, f += k, n -= k;
    if (g_secFill == sizeof g_sec) secWrite(false);
  }
}

void preDump() {   // 依時間順序補寫環形緩衝
  uint16_t start = (g_preHead + PRETRIG_SLOTS - g_preCount) % PRETRIG_SLOTS;
  for (uint16_t k = 0; k < g_preCount; k++) {
    const uint8_t* f = g_pre[(start + k) % PRETRIG_SLOTS];
    if (frameTime(f) >= g_preCutoff) secAppend(f, SENSOR_FRAME_BYTES);
  }
  g_preCount = 0;
}

uint32_t flushInterval() {
  uint8_t s = g_state;
  return (s >= STATE_BOOST && s <= STATE_DESCENT_CHUTE) ? PV(FLUSH_FLIGHT_MS) : PV(FLUSH_GROUND_S) * 1000UL;
}

void loggerTask(void*) {
  uint32_t lastFlush = millis();
  for (;;) {
    size_t n = xStreamBufferReceive(g_logSb, g_sec + g_secFill, sizeof g_sec - g_secFill, pdMS_TO_TICKS(20));
    g_secFill += n;
    if (g_secFill == sizeof g_sec) secWrite(false);
    if (g_preDumpReq) { preDump(); g_preDumpReq = false; }

    uint32_t now = millis();
    if (g_logOpen && (g_logFlushReq || now - lastFlush >= flushInterval())) {
      secWrite(true);
      lastFlush = now;
      g_logFlushReq = false;
    }
    if (g_logDropped) {   // 緩衝溢出：記錄遺失筆數
      uint32_t d = g_logDropped;
      g_logDropped = 0;
      event(EV_LOG_DROPPED, d);
      raiseError(E_LOG_OVERFLOW);
    }
    if (g_logEndReq) {    // 結束任務：寫完、關檔、檢查 CRC、補寫 MISSION_END
      while ((n = xStreamBufferReceive(g_logSb, g_sec + g_secFill, sizeof g_sec - g_secFill, 0))) {
        g_secFill += n;
        if (g_secFill == sizeof g_sec) secWrite(false);
      }
      bool wrote = secWrite(true) && !g_sdWriteFailed;
      g_logOpen = false;
      sdLock();
      if (g_logFile) g_logFile.close();
      sdUnlock();
      uint8_t mask = g_logEndMask | (wrote ? 2 : 0) | (logVerify(g_logPath) ? 4 : 0);
      if (!(mask & 4)) raiseError(E_FILE_CRC_ERROR);
      RecEvent e{EV_MISSION_END, mask};
      uint8_t f[FRAME_MAX];
      size_t len = encodeFrame(f, REC_EVENT, missionTime(), &e, sizeof e);
      sdLock();
      File file = SD.open(g_logPath, FILE_APPEND);
      if (file) { file.write(f, len); file.close(); }
      sdUnlock();
      emitFrame(f, len, D_SERIAL | D_WS_MCC | D_WS_VIEW);
      g_logEndReq = false;
      g_logEndDone = true;
    }
  }
}

// 其他 task 要求立刻寫入（休眠、重開機前）；最多等 1 s
void logFlushNow() {
  if (!g_logOpen) return;
  g_logFlushReq = true;
  for (int i = 0; i < 50 && g_logFlushReq; i++) delay(20);
}
