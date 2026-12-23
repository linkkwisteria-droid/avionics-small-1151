// logger.h — SD 卡：任務檔（append）、512 B 磁區寫入、依狀態 flush、發射前環形緩衝補寫、結束檢查、寫入失敗自動重新掛載。
// 只有 logger task 寫任務檔；其他 task 讀寫 SD 時一律先取得 g_sdMutex。
#pragma once
#include <SD.h>
#include <SPI.h>

#define MISSION_DIR "/missions"
#define HISTORY_FILE MISSION_DIR "/history.jsonl"   // 裝置紀錄：每個確認過的任務一行（MISSION_DONE）
#define PARAMS_FILE "/params.bin"
#define SENSOR_FRAME_BYTES (9 + sizeof(RecSensor))   // 27

SemaphoreHandle_t g_sdMutex;
File g_logFile;
char g_logPath[40];
bool g_sdWriteFailed;      // 本任務曾經寫入失敗（結束檢查 bit1）
bool g_sdBroken;           // 目前寫不進去：丟棄數據，logger task 定期重新掛載
uint16_t g_sdRetries;

// 發射前環形緩衝：ARMED 時沒寫進 SD 的 SENSOR，BOOST 時補寫
uint8_t g_pre[PRETRIG_SLOTS][SENSOR_FRAME_BYTES];
uint16_t g_preHead, g_preCount;
volatile uint32_t g_preCutoff;               // 只補寫 t ≥ cutoff 的筆數
volatile bool g_preDumpReq, g_logEndReq, g_logEndDone, g_logFlushReq;
volatile uint8_t g_logEndMask;

void sdLock() { xSemaphoreTake(g_sdMutex, portMAX_DELAY); }
void sdUnlock() { xSemaphoreGive(g_sdMutex); }

// 掛載 SD 卡：開機時呼叫；之後沒掛上時，建立任務與檔案清單前會再試一次（卡片晚插、開機時接觸不良）
bool sdMount(bool report = true) {
  if (g_sdOk) return true;
  SPI.begin(PIN_SPI_SCK, PIN_SPI_MISO, PIN_SPI_MOSI, PIN_SD_CS);
  SD.end();
  g_sdOk = SD.begin(PIN_SD_CS, SPI, SD_SPI_HZ) || (SD.end(), SD.begin(PIN_SD_CS, SPI, SD_SPI_SLOW_HZ));
  if (!g_sdOk) { if (report) raiseError(E_SD_MOUNT_FAIL); return false; }
  if (!SD.exists(MISSION_DIR)) SD.mkdir(MISSION_DIR);
  if (SD.totalBytes() - SD.usedBytes() < 16ULL * 1024 * 1024) raiseError(E_SD_SPACE_LOW);
  return true;
}

bool sdReady() { sdLock(); bool ok = sdMount(); sdUnlock(); return ok; }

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
  if (ok) g_sdWriteFailed = g_sdBroken = false, g_sdRetries = 0;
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

// 任務檔統計（結束檢查時掃描整個檔案得到）：MISSION_DONE 比對大小與 CRC32，並寫進裝置紀錄
struct LogStat {
  bool valid;
  uint32_t size, crc32, bad, boots, errors;
  int32_t tState[STATE_COUNT];   // 第一次進入各狀態的任務時間 ms；-1 = 沒有
  int32_t apogeeCm, pyro;        // 最高高度；點火：> 0 點火 ms、< 0 未點火的保險 mask、0 沒有點火決定
} g_stat;

void statFrame(const uint8_t* fr) {
  if (fr[1] != REC_EVENT) return;
  int32_t v;
  memcpy(&v, fr + 8, 4);
  int32_t t = frameTime(fr);
  switch (fr[7]) {
    case EV_BOOT: g_stat.boots++; break;
    case EV_ERROR: g_stat.errors++; break;
    case EV_STATE_CHANGE: if (v >= 0 && v < STATE_COUNT && g_stat.tState[v] < 0) g_stat.tState[v] = t; break;
    case EV_APOGEE_ALT: g_stat.apogeeCm = v; break;
    case EV_RECOVERY_FIRE: g_stat.pyro = v; break;
    case EV_RECOVERY_WOULD_FIRE: g_stat.pyro = -v; break;
  }
}

// 檢查整個檔案的 CRC 並統計（結束任務時）；回傳 true = 沒有錯誤
bool logVerify(const char* path) {
  static uint8_t buf[2048];
  g_stat = {};
  for (auto& t : g_stat.tState) t = -1;
  sdLock();
  File f = SD.open(path, FILE_READ);
  if (!f) { sdUnlock(); return false; }
  size_t keep = 0;
  while (true) {
    size_t got = f.read(buf + keep, sizeof buf - keep);
    g_stat.crc32 = crc32Update(g_stat.crc32, buf + keep, got);
    g_stat.size += got;
    size_t n = keep + got;
    if (n == keep) break;
    size_t used = 0;
    g_stat.bad += scanFrames(buf, n, [&](const uint8_t* fr) { statFrame(fr); used = fr - buf + fr[2] + 5; });
    // 從最後一筆完整 record 之後保留未處理的尾巴
    if (used == 0) used = n > 260 ? n - 260 : 0;
    keep = n - used;
    memmove(buf, buf + used, keep);
    vTaskDelay(1);
  }
  f.close();
  sdUnlock();
  g_stat.valid = true;
  return g_stat.bad == 0;
}

// 裝置紀錄（JSON Lines）：任務確認後保留重要統計與參數，任務檔本身可刪除
void historyAppend(const char* name, uint8_t purpose, uint64_t created) {
  String s;
  s.reserve(1200);
  s += "{\"mission\":\"" + String(name) + "\",\"device\":\"" DEVICE_NAME "\",\"purpose\":" + purpose +
       ",\"created_unix_ms\":" + String((double)created, 0) + ",\"format_version\":" + PROTOCOL_VERSION +
       ",\"size\":" + g_stat.size + ",\"crc32\":" + g_stat.crc32 + ",\"bad_frames\":" + g_stat.bad +
       ",\"boots\":" + g_stat.boots + ",\"errors\":" + g_stat.errors + ",\"apogee_cm\":" + g_stat.apogeeCm +
       ",\"pyro\":" + g_stat.pyro + ",\"state_t_ms\":[";
  for (uint8_t i = 0; i < STATE_COUNT; i++) s += String(i ? "," : "") + g_stat.tState[i];
  s += "],\"params\":{";
  for (int i = 0, k = 0; i < PARAM_COUNT; i++)
    if (PARAM_DEFS[i].flags & PF_NVS) s += String(k++ ? "," : "") + "\"" + PARAM_DEFS[i].id + "\":" + g_param[i];
  s += "}}\n";
  sdLock();
  File f = SD.open(HISTORY_FILE, FILE_APPEND);
  if (f) { f.print(s); f.close(); }
  sdUnlock();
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
  if (!g_logFile || g_sdBroken) { g_secFill = 0; return false; }   // 重新掛載前的數據丟棄
  sdLock();
  bool ok = g_logFile.write(g_sec, g_secFill) == g_secFill;
  if (flush) g_logFile.flush();
  sdUnlock();
  g_secFill = 0;
  if (!ok) {
    g_sdBroken = true;
    if (!g_sdWriteFailed) { g_sdWriteFailed = true; raiseError(E_SD_WRITE_FAIL); }
  }
  return ok;
}

// 寫入失敗後重新掛載並以 append 重新開啟任務檔（logger task；不影響飛行 task）。
// 間隔：記錄段（BOOST..LANDED）SD_RETRY_FLIGHT_MS，其餘 SD_RETRY_GROUND_MS
void sdRetry(uint32_t now) {
  static uint32_t last;
  uint8_t s = g_state;
  uint32_t gap = (s >= STATE_BOOST && s <= STATE_LANDED) ? SD_RETRY_FLIGHT_MS : SD_RETRY_GROUND_MS;
  if (!g_sdBroken || now - last < gap) return;
  last = now;
  g_sdRetries++;
  sdLock();
  if (g_logFile) g_logFile.close();
  g_sdOk = false;
  if (sdMount(false)) g_logFile = SD.open(g_logPath, FILE_APPEND);
  bool ok = g_sdOk && g_logFile;
  sdUnlock();
  if (!ok) return;
  g_sdBroken = false;
  event(EV_SD_REMOUNTED, g_sdRetries);
  g_sdRetries = 0;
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
    if (g_logOpen) sdRetry(now);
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
      emitFrame(f, len, D_SERIAL | D_WS_MCC);
      g_logEndReq = false;
      g_logEndDone = true;
    }
  }
}

// 其他 task 要求立刻寫入（重開機前）；最多等 1 s
void logFlushNow() {
  if (!g_logOpen) return;
  g_logFlushReq = true;
  for (int i = 0; i < 50 && g_logFlushReq; i++) delay(20);
}
