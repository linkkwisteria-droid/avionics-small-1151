// link.h — 指令處理（任務密碼、狀態檢查全部查 CMD_DEFS 表）、serial、MCC 連線判定與 WiFi 開關（link mode）、TLM、下載。
// link task 在 core 0（WiFi 協定堆疊所在），與飛行 task 分開。
#pragma once

// ---------------------------------------------------------------------------
// 連線狀態
// ---------------------------------------------------------------------------
uint32_t g_serialLast;          // 最近一次從 serial 收到 HEARTBEAT（HELLO 不算：地面站掃描 port 時不影響 WiFi）
uint8_t g_activeLink = LINK_NONE;
bool g_timeSynced;              // 本次開機已寫過 TIME_SYNC（建立任務或第一次 HELLO）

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
  if (!sdReady()) return RES_NO_SD;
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
// 重開機（沒有休眠功能：不用時直接關電源）
// ---------------------------------------------------------------------------
void prepareShutdown() {
  pyroOff();
  logFlushNow();
  fileStop();
  rtcClear();
  indicatorOff();
  Serial.flush();
}

// HELLO 回覆：ReplyHello 之後接兩個 str8（裝置名稱、任務名稱）
void helloReply(uint8_t link, uint8_t seq, bool mcc) {
  uint8_t p[PAYLOAD_MAX - sizeof(RecAck)];
  ReplyHello r{mcc, PROTOCOL_VERSION, g_state, g_mission.purpose, g_missionActive ? hdrCreated() : 0};
  size_t n = sizeof r;
  memcpy(p, &r, n);
  p[n] = strlen(DEVICE_NAME);
  memcpy(p + n + 1, DEVICE_NAME, p[n]);
  n += 1 + p[n];
  char name[64];
  p[n] = g_missionActive ? hdrMissionName(name) : 0;
  memcpy(p + n + 1, name, p[n]);
  n += 1 + p[n];
  ack(link, seq, CMD_HELLO, RES_OK, p, n);
}

// ---------------------------------------------------------------------------
// 指令
// ---------------------------------------------------------------------------
const CmdDef* cmdDef(uint8_t id) {
  for (const CmdDef& d : CMD_DEFS) if (d.id == id) return &d;
  return nullptr;
}

// 危險指令的密碼：有任務時須等於任務密碼；還沒有任務就不檢查（MCC 仍會跳確認視窗）
bool passwordOk(const RecCmd& c) { return !g_missionActive || c.password == g_mission.password; }

void handleCmd(uint8_t link, const uint8_t* f) {
  uint8_t len = f[2] - 4;
  if (len < sizeof(RecCmd)) return;
  RecCmd c;
  memcpy(&c, f + 7, sizeof c);
  const uint8_t* args = f + 7 + sizeof c;
  uint8_t an = len - sizeof c;

  // 不是 MCC 的 WiFi 連線只能送 HELLO
  if (link != LINK_ID_SERIAL && c.cmd_id != CMD_HELLO && !g_ws[link - 1].mcc) return ack(link, c.seq, c.cmd_id, RES_DENIED);
  const CmdDef* d = cmdDef(c.cmd_id);
  if (!d) return ack(link, c.seq, c.cmd_id, RES_UNKNOWN);
  if (!(d->states >> g_state & 1)) return ack(link, c.seq, c.cmd_id, RES_BAD_STATE);

  uint8_t needPw = d->flags & CF_PASSWORD;
  int pi = -1;
  if (c.cmd_id == CMD_SET_PARAM) {
    if (an < sizeof(ArgsSetParam)) return ack(link, c.seq, c.cmd_id, RES_OUT_OF_RANGE);
    pi = paramIndex(args[0]);
    if (pi < 0) return ack(link, c.seq, c.cmd_id, RES_UNKNOWN);
    needPw = PARAM_DEFS[pi].flags & PF_PASSWORD;
  }
  if (needPw && !passwordOk(c)) return ack(link, c.seq, c.cmd_id, RES_DENIED);

  uint8_t res = RES_OK;
  switch (c.cmd_id) {
    case CMD_HELLO: {
      ArgsHello a{};
      memcpy(&a, args, min<size_t>(an, sizeof a));
      if (a.protocol_version != PROTOCOL_VERSION) raiseError(E_PROTOCOL_MISMATCH);
      bool mcc = true;   // serial 一律可以；WiFi 上第一個成為 MCC，其餘都不是 MCC
      if (link != LINK_ID_SERIAL) {
        if (!g_wsMcc || g_wsMcc == link) { g_wsMcc = link; g_ws[link - 1].mcc = true; event(EV_MCC_CLAIM, LINK_WIFI); }
        else { mcc = false; raiseError(E_MCC_CLAIM_REJECTED); }
      }
      if (mcc && a.unix_ms && !g_timeSynced) {   // 本次開機第一次：記錄電腦時間（回放推算每段開機的時間）
        RecTimeSync t{a.unix_ms};
        emit(REC_TIME_SYNC, &t, sizeof t);
        g_timeSynced = true;
      }
      helloReply(link, c.seq, mcc);
      if (mcc) sendSnapshot(link);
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
      res = paramSet(pi, a.value);
      if (res == RES_OK && (PARAM_DEFS[pi].flags & PF_NVS)) { paramSave(NVS_PARAMS); paramsToSd(); }
      if ((pi == P_IMU_AXIS_UP || pi == P_IMU_AXIS_FWD) && PV(IMU_AXIS_UP) / 2 == PV(IMU_AXIS_FWD) / 2) raiseError(E_AXIS_INVALID);
      break;
    }
    case CMD_PARAM_DEFAULT:
      paramSave(NVS_PARAMS_LAST);
      for (int i = 0; i < PARAM_COUNT; i++) paramSet(i, PARAM_DEFS[i].def);
      paramSave(NVS_PARAMS);
      paramsToSd();
      break;
    case CMD_PARAM_LAST:
      if (g_nvs.isKey(NVS_PARAMS_LAST)) { paramLoad(NVS_PARAMS_LAST, true); paramSave(NVS_PARAMS); paramsToSd(); }
      break;
    case CMD_MISSION_NEW: {
      if (an < sizeof(ArgsMissionNew)) { res = RES_OUT_OF_RANGE; break; }
      ArgsMissionNew a;
      memcpy(&a, args, sizeof a);
      char name[17] = {(char)14};
      res = missionNew(a, c.password, name + 1);
      if (res != RES_OK) break;
      g_timeSynced = true;   // 任務檔開頭已有 TIME_SYNC
      requestState(REQ_MISSION_NEW);
      return ack(link, c.seq, c.cmd_id, RES_OK, name, 15);   // str8：長度 14 + 檔名
    }
    case CMD_MISSION_INFO:   // MISSION_NEW 後狀態可能還沒切到 STANDBY，以任務是否開啟為準
      if (!g_missionActive) { res = RES_BAD_STATE; break; }
      if (an < 2 || args[1] + 2 > an) { res = RES_OUT_OF_RANGE; break; }
      res = missionInfo(args[0], args + 2, args[1]);
      break;
    case CMD_MISSION_END: requestState(REQ_END); break;
    case CMD_MISSION_DONE: {   // 地面站下載並檢查完成：比對大小與 CRC32 → 刪檔、寫裝置紀錄 → IDLE
      if (an < sizeof(ArgsMissionDone)) { res = RES_OUT_OF_RANGE; break; }
      ArgsMissionDone a;
      memcpy(&a, args, sizeof a);
      fileStop();
      res = missionDone(a);
      if (res == RES_OK) requestState(REQ_DONE);
      break;
    }
    case CMD_MISSION_PASSWORD:   // 忘記密碼：不檢查舊密碼，直接換成新密碼（只防誤觸，見 07 #19）
      res = missionPassword(c.password);
      break;
    case CMD_ARM:   // 實測模式需感測器正常；任務檔必須開著（飛行數據一定要記錄）
      if (!g_logOpen) res = RES_NO_SD;
      else if (g_mode == MODE_LIVE && (!g_imuOk || !g_baroOk)) res = RES_BAD_STATE;
      else if (!pyroReady()) res = RES_SAFETY;   // 點火計時器無法使用：到頂點也不會點火，不能發射
      else if (g_mission.purpose == PURPOSE_FLIGHT && !PV(BACKUP_TIMER_ENABLE)) res = RES_SAFETY;   // 實際飛行一定要開備援計時器：氣壓計故障時只能靠它點火
      else requestState(REQ_ARM);
      break;
    case CMD_DISARM: requestState(REQ_DISARM); break;
    case CMD_NOGO: requestState(REQ_NOGO); break;
    case CMD_TEST_FIRE: res = pyroTest(); break;   // ⚠ 點火：STANDBY＋插銷已拔出，見 pyro.h
    case CMD_FILE_LIST:
      if (!sdReady()) { res = RES_NO_SD; break; }
      return fileList(link, c.seq, an ? args[0] : 0);
    case CMD_FILE_GET: {
      uint32_t size = 0;
      res = fileGet(link, args, an, size);
      ReplyFileGet r{size};
      if (res == RES_OK) return ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
      break;
    }
    case CMD_FILE_STOP: fileStop(); break;
    case CMD_REBOOT:
      ack(link, c.seq, c.cmd_id, RES_OK);
      prepareShutdown();
      ESP.restart();
      return;
    case CMD_CAL_GYRO:
    case CMD_CAL_ACC_SAMPLE:
      if (g_cal.cmd) { res = RES_BUSY; break; }
      if (g_mode == MODE_LIVE && !g_imuOk) { res = RES_BAD_STATE; break; }
      g_cal.link = link, g_cal.seq = c.seq;
      g_cal.w = {};
      g_cal.done = false;
      g_cal.cmd = c.cmd_id;
      return;   // ACK 在 calPoll()
    case CMD_CAL_VBAT_SAMPLE: {
      uint16_t pin = vbatPinMv();
      ReplyCalVbatSample r{pin, vbatFromPin(pin)};
      return ack(link, c.seq, c.cmd_id, RES_OK, &r, sizeof r);
    }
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
  switch (f[1]) {
    case REC_CMD: handleCmd(link, f); break;
    case REC_HEARTBEAT: if (link == LINK_ID_SERIAL) g_serialLast = millis() | 1; break;   // WiFi 的心跳只更新 lastRx
    case REC_HIL_IMU:
      if (f[2] >= 4 + sizeof(RecHilImu)) { RecHilImu r; memcpy(&r, f + 7, sizeof r); hilInjectImu(r); }
      break;
    case REC_HIL_BARO:
      if (f[2] >= 4 + sizeof(RecHilBaro)) { RecHilBaro r; memcpy(&r, f + 7, sizeof r); hilInjectBaro(r); }
      break;
  }
}

// ---------------------------------------------------------------------------
// MCC 連線判定（serial 優先，其次 WiFi 上的 MCC）與 link mode（WiFi 開關）
//   serial 收到心跳或 HIL 任務 → 立刻關 WiFi（省電、避免兩條連線）；
//   兩者都不成立持續 link_timeout_ms → 開 WiFi（開機後也等這麼久，USB 接著 MCC 時不會先開再關）
// ---------------------------------------------------------------------------
void linkStatusStep(uint32_t now) {
  static uint32_t wantSince;
  // 有號差：g_serialLast 可能在本輪 now 之後才寫入（晚 1 ms），無號相減會變成 ~49 天而誤判斷線
  bool serial = g_serialLast && (int32_t)(now - g_serialLast) < NET_LINK_TIMEOUT_MS;
  uint8_t l = serial ? LINK_SERIAL : g_wsMcc ? LINK_WIFI : LINK_NONE;
  if (l != g_activeLink) {
    if (l == LINK_NONE) raiseError(E_MCC_LOST);
    g_activeLink = l;
    event(EV_LINK_CHANGE, l);
  }
  if (serial || g_mode == MODE_HIL) {
    wantSince = 0;
    if (g_wifiOn) { wifiStop(); event(EV_WIFI, 0); }
    return;
  }
  if (!wantSince) wantSince = now | 1;
  if (!g_wifiOn && (int32_t)(now - wantSince) >= NET_LINK_TIMEOUT_MS) { wifiStart(); event(EV_WIFI, 1); }
}

uint8_t tlmHz(uint8_t s) {   // WiFi 遙測：每個狀態都送，與是否記錄無關
  if (s == STATE_IDLE) return PV(TLM_HZ_IDLE);
  if (s == STATE_ARMED) return PV(TLM_HZ_ARMED);
  if (s >= STATE_BOOST && s <= STATE_DESCENT_CHUTE) return PV(TLM_HZ_FLIGHT);
  return s == STATE_COMPLETE ? 1 : PV(TLM_HZ_GROUND);   // STANDBY、LANDED、RECOVERED（找箭）；COMPLETE 已停止取樣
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
  emit(REC_TLM, &t, sizeof t, D_WS_MCC);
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
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

void linkInit() { wifiInit(); }   // WiFi 由 linkStatusStep 依 link mode 開啟
