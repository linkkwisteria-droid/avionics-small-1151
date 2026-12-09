// link.h — 指令處理（權限、確認碼、狀態檢查全部查 CMD_DEFS 表）、serial、MCC 連線判定、TLM、下載、休眠。
// link task 在 core 0（WiFi 協定堆疊所在），與飛行 task 分開。
#pragma once
#include <esp_sleep.h>

// ---------------------------------------------------------------------------
// 連線狀態
// ---------------------------------------------------------------------------
uint32_t g_serialLast;          // 最近一次從 serial 收到有效 record
uint8_t g_activeLink = LINK_NONE;
RTC_DATA_ATTR uint8_t g_sleepKind;   // 1 = 一般休眠（醒來聽 MCC）、2 = 定時休眠
bool g_sleepListen;
uint32_t g_bootMs;

struct { uint32_t code, expire; uint8_t forCmd; } g_confirm;

struct {                        // FILE_GET 串流
  File f;
  uint8_t link;
  uint32_t offset, size;
  bool active;
} g_dl;

// ---------------------------------------------------------------------------
// 回覆
// ---------------------------------------------------------------------------
void ack(uint8_t link, uint8_t seq, uint8_t cmd, uint8_t res, const void* data = nullptr, uint8_t n = 0) {
  uint8_t p[PAYLOAD_MAX];
  RecAck a{seq, cmd, res};
  memcpy(p, &a, sizeof a);
  if (n) memcpy(p + sizeof a, data, n);
  emitTo(link, REC_ACK, p, sizeof a + n);
}

uint8_t linkDest(uint8_t link) { return link == LINK_ID_SERIAL ? D_SERIAL : 0; }
uint8_t linkClient(uint8_t link) { return link == LINK_ID_SERIAL ? 0 : link; }

void sendSnapshot(uint8_t link) {   // 重新連線：HEADER → PARAM_DUMP → STATUS
  hdrReplay(linkDest(link), linkClient(link));
  paramDump(linkDest(link), linkClient(link));
  RecStatus r{g_state, g_mode, statusFlags()};
  emit(REC_STATUS, &r, sizeof r, linkDest(link), linkClient(link));
}

// ---------------------------------------------------------------------------
// 檔案
// ---------------------------------------------------------------------------
void fileList(uint8_t link, uint8_t seq, uint8_t start) {
  uint8_t p[PAYLOAD_MAX - sizeof(RecAck)];
  uint8_t n = 1, total = 0;
  sdLock();
  File dir = SD.open(MISSION_DIR);
  for (File f = dir ? dir.openNextFile() : File(); f; f = dir.openNextFile(), total++) {
    const char* name = f.name();
    uint8_t len = strlen(name);
    if (total < start || n + 5 + len > sizeof p) continue;
    uint32_t size = f.size();
    memcpy(p + n, &size, 4);
    p[n + 4] = len;
    memcpy(p + n + 5, name, len);
    n += 5 + len;
  }
  sdUnlock();
  p[0] = total;
  ack(link, seq, CMD_FILE_LIST, RES_OK, p, n);
}

void fileStop() {
  if (!g_dl.active) return;
  sdLock();
  g_dl.f.close();
  sdUnlock();
  g_dl.active = false;
}

uint8_t fileGet(uint8_t link, const uint8_t* args, uint8_t n, uint32_t& size) {
  if (n < 5 || args[4] + 5 > n) return RES_OUT_OF_RANGE;
  String name((const char*)args + 5, args[4]);
  if (!g_sdOk) return RES_NO_SD;
  if (!safeName(name)) return RES_UNKNOWN;
  fileStop();
  sdLock();
  g_dl.f = SD.open(String(MISSION_DIR "/") + name, FILE_READ);
  bool ok = g_dl.f;
  if (ok) { size = g_dl.f.size(); memcpy(&g_dl.offset, args, 4); g_dl.f.seek(g_dl.offset); }
  sdUnlock();
  if (!ok) return RES_UNKNOWN;
  g_dl.size = size;
  g_dl.link = link;
  g_dl.active = true;
  return RES_OK;
}

void fileStep() {   // 每圈送一段（serial 緩衝有空間時）
  if (!g_dl.active) return;
  if (g_dl.link == LINK_ID_SERIAL ? Serial.availableForWrite() < 512 : xRingbufferGetCurFreeSize(g_wsRing) < 1024) return;
  uint8_t p[4 + 240];
  memcpy(p, &g_dl.offset, 4);
  sdLock();
  int n = g_dl.f.read(p + 4, 240);
  sdUnlock();
  if (n < 0) n = 0;
  emitTo(g_dl.link, REC_FILE_CHUNK, p, 4 + n);
  g_dl.offset += n;
  if (n == 0) fileStop();   // 長度 0 的 FILE_CHUNK = 結束
}

// ---------------------------------------------------------------------------
// 休眠與重開機
// ---------------------------------------------------------------------------
void prepareShutdown() {
  pyroOff();
  logFlushNow();
  fileStop();
  rtcClear();
  indicatorOff();
  Serial.flush();
}

void enterSleep(uint32_t seconds, uint8_t kind) {
  prepareShutdown();
  g_sleepKind = kind;
  if (g_wifiOn) wifiStop();
  esp_sleep_enable_timer_wakeup((uint64_t)seconds * 1000000ULL);
  esp_deep_sleep_start();
}

// ---------------------------------------------------------------------------
// 指令
// ---------------------------------------------------------------------------
const CmdDef* cmdDef(uint8_t id) {
  for (const CmdDef& d : CMD_DEFS) if (d.id == id) return &d;
  return nullptr;
}

// 權限：任務開啟權限管理時，指揮組需密碼、操作員需在名單內；沒有任務或關閉權限管理時不檢查
bool authorized(uint8_t level, const RecCmd& c) {
  if (!g_missionActive || !g_mission.auth || level <= LEVEL_OBSERVER) return true;
  bool commander = c.operator_ == 0xFF && c.password == g_mission.password;
  if (level == LEVEL_COMMAND) return commander;
  return commander || (c.operator_ >= 1 && c.operator_ <= g_mission.operators);
}

bool confirmOk(uint8_t cmd, uint32_t code) {   // 6 位數、30 s、只能用一次、只對指定指令
  bool ok = g_confirm.code && code == g_confirm.code && cmd == g_confirm.forCmd && (int32_t)(millis() - g_confirm.expire) < 0;
  if (ok) g_confirm.code = 0;
  return ok;
}

void handleCmd(uint8_t link, const uint8_t* f) {
  uint8_t len = f[2] - 4;
  if (len < sizeof(RecCmd)) return;
  RecCmd c;
  memcpy(&c, f + 7, sizeof c);
  const uint8_t* args = f + 7 + sizeof c;
  uint8_t an = len - sizeof c;

  // 觀眾（非 MCC 的 WiFi 連線）只能送 HELLO
  if (link != LINK_ID_SERIAL && c.cmd_id != CMD_HELLO && !g_ws[link - 1].mcc) return ack(link, c.seq, c.cmd_id, RES_DENIED);
  const CmdDef* d = cmdDef(c.cmd_id);
  if (!d) return ack(link, c.seq, c.cmd_id, RES_UNKNOWN);
  if (!(d->states >> g_state & 1)) return ack(link, c.seq, c.cmd_id, RES_BAD_STATE);

  uint8_t level = d->level, needConfirm = d->flags & CF_CONFIRM;
  int pi = -1;
  if (c.cmd_id == CMD_SET_PARAM) {
    if (an < sizeof(ArgsSetParam)) return ack(link, c.seq, c.cmd_id, RES_OUT_OF_RANGE);
    pi = paramIndex(args[0]);
    if (pi < 0) return ack(link, c.seq, c.cmd_id, RES_UNKNOWN);
    level = PARAM_DEFS[pi].level;
    needConfirm = PARAM_DEFS[pi].flags & PF_CONFIRM;
  }
  if (!authorized(level, c)) return ack(link, c.seq, c.cmd_id, RES_DENIED);
  if (needConfirm && !confirmOk(c.cmd_id, c.confirm)) return ack(link, c.seq, c.cmd_id, RES_BAD_CONFIRM);

  uint8_t res = RES_OK;
  switch (c.cmd_id) {
    case CMD_HELLO: {
      ArgsHello a{};
      memcpy(&a, args, min<size_t>(an, sizeof a));
      if (a.protocol_version != PROTOCOL_VERSION) raiseError(E_PROTOCOL_MISMATCH);
      ReplyHello r{1};
      if (link == LINK_ID_SERIAL) { g_serialLast = millis(); event(EV_MCC_CLAIM, LINK_SERIAL); }
      else if (!g_wsMcc || g_wsMcc == link) { g_wsMcc = link; g_ws[link - 1].mcc = true; event(EV_MCC_CLAIM, LINK_WIFI); }
      else { r.is_mcc = 0; raiseError(E_MCC_CLAIM_REJECTED); }
      g_sleepListen = false;
      ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
      if (r.is_mcc) sendSnapshot(link);
      return;
    }
    case CMD_GET_ALL:
      ack(link, c.seq, c.cmd_id, RES_OK);
      paramDump(linkDest(link), linkClient(link));
      return;
    case CMD_SET_PARAM: {
      ArgsSetParam a;
      memcpy(&a, args, sizeof a);
      if (paramLocked(pi)) { res = RES_LOCKED; break; }
      res = paramSet(pi, a.value, c.operator_);
      if (res == RES_OK && (PARAM_DEFS[pi].flags & PF_NVS)) { paramSave(NVS_PARAMS); paramsToSd(); }
      if ((pi == P_IMU_AXIS_UP || pi == P_IMU_AXIS_FWD) && PV(IMU_AXIS_UP) / 2 == PV(IMU_AXIS_FWD) / 2) raiseError(E_AXIS_INVALID);
      break;
    }
    case CMD_PARAM_DEFAULT:
      paramSave(NVS_PARAMS_LAST);
      for (int i = 0; i < PARAM_COUNT; i++) paramSet(i, PARAM_DEFS[i].def, 0xFF);
      paramSave(NVS_PARAMS);
      paramsToSd();
      break;
    case CMD_PARAM_LAST:
      if (g_nvs.isKey(NVS_PARAMS_LAST)) { paramLoad(NVS_PARAMS_LAST, c.operator_); paramSave(NVS_PARAMS); paramsToSd(); }
      break;
    case CMD_MISSION_NEW: {
      if (an < sizeof(ArgsMissionNew)) { res = RES_OUT_OF_RANGE; break; }
      ArgsMissionNew a;
      memcpy(&a, args, sizeof a);
      char name[17] = {(char)14};
      res = missionNew(a, c.password, name + 1);
      if (res != RES_OK) break;
      requestState(REQ_MISSION_NEW);
      return ack(link, c.seq, c.cmd_id, RES_OK, name, 15);   // str8：長度 14 + 檔名
    }
    case CMD_MISSION_INFO:   // MISSION_NEW 後狀態可能還沒切到 STANDBY，以任務是否開啟為準
      if (!g_missionActive) { res = RES_BAD_STATE; break; }
      if (an < 3 || args[2] + 3 > an) { res = RES_OUT_OF_RANGE; break; }
      res = missionInfo(args[0], args[1], args + 3, args[2]);
      break;
    case CMD_MISSION_END: requestState(REQ_END); break;
    case CMD_TIME_SYNC: {
      if (an < sizeof(ArgsTimeSync)) { res = RES_OUT_OF_RANGE; break; }
      RecTimeSync t;
      memcpy(&t, args, sizeof t);
      emit(REC_TIME_SYNC, &t, sizeof t);
      break;
    }
    case CMD_ARM:   // 實測模式需感測器正常；任務檔必須開著（飛行數據一定要記錄）
      if (!g_logOpen) res = RES_NO_SD;
      else if (g_mode == MODE_LIVE && (!g_imuOk || !g_baroOk)) res = RES_BAD_STATE;
      else requestState(REQ_ARM);
      break;
    case CMD_DISARM: requestState(REQ_DISARM); break;
    case CMD_NOGO: requestState(REQ_NOGO); break;
    case CMD_TEST_FIRE: res = pyroTest(); break;   // ⚠ 點火：STANDBY＋插銷已拔出，見 pyro.h
    case CMD_REQUEST_CONFIRM: {
      g_confirm.code = 100000 + esp_random() % 900000;
      g_confirm.forCmd = an ? args[0] : 0;
      g_confirm.expire = millis() + CONFIRM_VALID_MS;
      ReplyRequestConfirm r{g_confirm.code};
      return ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
    }
    case CMD_FILE_LIST:
      if (!g_sdOk) { res = RES_NO_SD; break; }
      return fileList(link, c.seq, an ? args[0] : 0);
    case CMD_FILE_GET: {
      uint32_t size = 0;
      res = fileGet(link, args, an, size);
      ReplyFileGet r{size};
      if (res == RES_OK) return ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
      break;
    }
    case CMD_FILE_STOP: fileStop(); break;
    case CMD_SLEEP:
    case CMD_SLEEP_TIMED: {
      uint32_t sec = PV(SLEEP_WAKE_S);
      if (c.cmd_id == CMD_SLEEP_TIMED) {
        if (an < 4) { res = RES_OUT_OF_RANGE; break; }
        memcpy(&sec, args, 4);
      }
      ack(link, c.seq, c.cmd_id, RES_OK);
      delay(50);
      enterSleep(sec, c.cmd_id == CMD_SLEEP ? 1 : 2);
      return;
    }
    case CMD_REBOOT:
      ack(link, c.seq, c.cmd_id, RES_OK);
      prepareShutdown();
      ESP.restart();
      return;
    case CMD_CAL_GYRO:
    case CMD_CAL_ACC_SAMPLE:
      if (g_cal.cmd) { res = RES_BUSY; break; }
      if (g_mode == MODE_LIVE && !g_imuOk) { res = RES_BAD_STATE; break; }
      g_cal.link = link, g_cal.seq = c.seq, g_cal.op = c.operator_;
      g_cal.w = {};
      g_cal.done = false;
      g_cal.cmd = c.cmd_id;
      return;   // ACK 在 calPoll()
    case CMD_CAL_VBAT_SAMPLE: {
      uint16_t pin = vbatPinMv();
      ReplyCalVbatSample r{pin, vbatFromPin(pin)};
      return ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
    }
    case CMD_HIL_START:
      g_mode = MODE_HIL;
      event(EV_HIL_START, 0);
      break;
    case CMD_HIL_STOP:
      if (g_mode == MODE_HIL) { g_mode = MODE_LIVE; event(EV_HIL_STOP, 0); requestState(REQ_HIL_STOP); }
      break;
    default: res = RES_UNKNOWN;
  }
  ack(link, c.seq, c.cmd_id, res);
}

void calPoll() {
  if (!g_cal.cmd || !g_cal.done) return;
  ReplyCalGyro r{g_cal.out[0], g_cal.out[1], g_cal.out[2]};   // CAL_ACC_SAMPLE 的回覆格式相同
  ack(g_cal.link, g_cal.seq, g_cal.cmd, g_cal.result, &r, sizeof r);
  g_cal.cmd = 0;
}

// 所有收到的 record 從這裡進來（serial 與 WebSocket 共用）
void handleRecord(uint8_t link, const uint8_t* f) {
  if (link == LINK_ID_SERIAL) g_serialLast = millis();
  switch (f[1]) {
    case REC_CMD: handleCmd(link, f); break;
    case REC_HEARTBEAT: g_sleepListen = false; break;
    case REC_HIL_IMU:
      if (f[2] >= 4 + sizeof(RecHilImu)) { RecHilImu r; memcpy(&r, f + 7, sizeof r); hilInjectImu(r); }
      break;
    case REC_HIL_BARO:
      if (f[2] >= 4 + sizeof(RecHilBaro)) { RecHilBaro r; memcpy(&r, f + 7, sizeof r); hilInjectBaro(r); }
      break;
  }
}

// ---------------------------------------------------------------------------
// MCC 連線判定：serial 優先，其次 WiFi 上的 MCC
// ---------------------------------------------------------------------------
void linkStatusStep(uint32_t now) {
  uint8_t l = (g_serialLast && now - g_serialLast < MCC_TIMEOUT_MS) ? LINK_SERIAL : g_wsMcc ? LINK_WIFI : LINK_NONE;
  if (l == g_activeLink) return;
  if (l == LINK_NONE) raiseError(E_MCC_LOST);
  g_activeLink = l;
  event(EV_LINK_CHANGE, l);
}

uint8_t tlmHz(uint8_t s) {   // 每個狀態都送，與是否記錄無關
  if (s == STATE_ARMED) return PV(TLM_HZ_ARMED);
  if (s >= STATE_BOOST && s <= STATE_DESCENT_CHUTE) return PV(TLM_HZ_FLIGHT);
  if (s == STATE_IDLE || s == STATE_STANDBY) return PV(TLM_HZ_GROUND);
  return 1;   // LANDED / RECOVERED（找箭）、COMPLETE（已停止取樣，數值為最後一筆）
}

void tlmStep(uint32_t now) {
  static uint32_t next;
  uint8_t hz = tlmHz(g_state);
  if (!hz || !g_wifiOn || (int32_t)(now - next) < 0 || !wsAnyClient()) return;
  next = now + 1000 / hz;
  Sample s;
  portENTER_CRITICAL(&g_lastMux);
  s = g_last;
  portEXIT_CRITICAL(&g_lastMux);
  RecTlm t{s.a[0], s.a[1], s.a[2], s.g[0], s.g[1], s.g[2], s.p, s.temp, g_vbat, g_state, statusFlags()};
  emit(REC_TLM, &t, sizeof t, D_WS_MCC | D_WS_VIEW);
}

// ---------------------------------------------------------------------------
// link task（core 0）
// ---------------------------------------------------------------------------
Parser g_serialParser;

void linkTask(void*) {
  for (;;) {
    uint32_t now = millis();
    while (Serial.available())
      if (g_serialParser.feed(Serial.read())) handleRecord(LINK_ID_SERIAL, g_serialParser.buf);
    wifiLoop(now);
    calPoll();
    fileStep();
    linkStatusStep(now);
    tlmStep(now);
    indicatorUpdate(now);
    if (g_serialDropped) { g_serialDropped = 0; raiseError(E_SERIAL_TX_DROP); }
    if (g_sleepListen && now - g_bootMs > SLEEP_LISTEN_MS) enterSleep(PV(SLEEP_WAKE_S), 1);   // 沒有 MCC → 繼續睡
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

void linkInit() {
  g_bootMs = millis();
  g_sleepListen = g_sleepKind == 1 && esp_reset_reason() == ESP_RST_DEEPSLEEP;   // 只啟用計時喚醒
  g_sleepKind = 0;
  wifiInit();
}
