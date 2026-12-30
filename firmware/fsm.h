// fsm.h — 飛行 task：取樣、高度 / 速度估計、狀態機、點火時機、SD 記錄決策、校準、RTC 恢復。
// 狀態只由這個 task 改變；其他 task 用 requestState() 提出要求，這裡再檢查一次狀態後執行。
#pragma once
#include <esp_task_wdt.h>

// ---------------------------------------------------------------------------
// 其他 task 的狀態要求
// ---------------------------------------------------------------------------
enum : uint8_t { REQ_MISSION_NEW = 1, REQ_ARM, REQ_DISARM, REQ_NOGO, REQ_END, REQ_DONE };
QueueHandle_t g_reqQ;
void requestState(uint8_t r) { xQueueSend(g_reqQ, &r, 0); }

// ---------------------------------------------------------------------------
// 導航估計（float 只在機上使用；記錄與傳輸一律是原始整數）
// ---------------------------------------------------------------------------
struct {
  float axial;        // 軸向比力 mg（濾波後，靜置於發射架約 +1000）
  float mag;          // 比力大小 mg
  float pFilt;        // 濾波後氣壓 Pa
  float pGround;      // 地面氣壓 Pa
  float alt, altMax;  // 相對地面高度 m
  float vel;          // 垂直速度 m/s，向上為正
  uint32_t tBaro;
  bool baroInit;
} g_nav;

uint32_t g_tState, g_tBoost, g_tHold, g_tHoldAlt, g_tLanded, g_tTouchdown;
float g_landRef;
uint8_t g_vbatLevel;   // 0 正常、1 偏低、2 過低（只在變差時報錯）

float altitudeOf(float pa) {   // ISA：以 QNH 為基準的氣壓高度 m
  return 44330.f * (1.f - powf(pa / (PV(QNH) * 10.f), 0.190295f));
}

float accMg(const Sample& s, uint8_t i) {   // 扣偏移、乘比例後的 mg（P_ACC_OFS_X..Z、P_ACC_GAIN_X..Z 為連續編號）
  // HIL：注入的是模擬的理想數據，不套用這塊板子的加速度計校準（03 §4）
  if (g_mode == MODE_HIL) return s.a[i] * (1000.f / SENS_IMU_ACC_LSB_PER_G);
  return (s.a[i] - g_param[P_ACC_OFS_X + i]) * (g_param[P_ACC_GAIN_X + i] / 10000.f) * (1000.f / SENS_IMU_ACC_LSB_PER_G);
}

void navImu(const Sample& s, float dt) {
  float mg[3];
  for (uint8_t i = 0; i < 3; i++) mg[i] = accMg(s, i);
  uint8_t up = PV(IMU_AXIS_UP);
  float ax = (up & 1) ? -mg[up / 2] : mg[up / 2];
  g_nav.axial += PV(ACC_FILTER_ALPHA) / 256.f * (ax - g_nav.axial);
  g_nav.mag = sqrtf(mg[0] * mg[0] + mg[1] * mg[1] + mg[2] * mg[2]);
  if (dt > 0 && dt < 0.5f) g_nav.vel += (g_nav.axial - 1000.f) * 9.80665e-3f * dt;   // 假設箭體垂直
}

// 剔除氣壓突波：最近 5 筆取中間值，可擋掉連續 2 筆以內的跳動（實體 BMP280 約每 25 筆跳一次，海拔多出 3–18 m，會墊高 altMax 而提早判定頂點）。
// 只用於機上判斷，SENSOR 仍記錄原始值；高度晚 2 筆（02 §4.2）
float baroMedian(float p, bool reset) {
  static float w[5];
  static uint8_t i;
  if (reset) for (float& x : w) x = p;
  w[i] = p;
  i = (i + 1) % 5;
  float v[5];
  memcpy(v, w, sizeof v);
  for (uint8_t a = 1; a < 5; a++)
    for (uint8_t b = a; b && v[b] < v[b - 1]; b--) { float t = v[b]; v[b] = v[b - 1]; v[b - 1] = t; }
  return v[2];
}

bool g_still;
void navBaro(const Sample& s, uint32_t now) {
  static uint8_t lastMode = 0xFF;   // 開機（含任務續寫）時不重設，之後切換 LIVE ↔ HIL 才重設
  if (lastMode != 0xFF && lastMode != g_mode) g_nav.baroInit = false, g_nav.pGround = 0;   // HIL：地面氣壓改用注入的第一筆，不沿用實體 BMP280
  lastMode = g_mode;
  float p = baroMedian(s.p / 256.f, !g_nav.baroInit);
  if (!g_nav.baroInit) {
    g_nav.pFilt = p;
    if (g_nav.pGround <= 0) g_nav.pGround = p;
    g_nav.tBaro = now;
    g_nav.baroInit = true;
  }
  g_nav.pFilt += PV(BARO_FILTER_ALPHA) / 256.f * (p - g_nav.pFilt);
  if (g_state <= STATE_ARMED && g_still) g_nav.pGround += 0.01f * (g_nav.pFilt - g_nav.pGround);   // 靜止時慢慢追蹤地面氣壓
  float alt = altitudeOf(g_nav.pFilt) - altitudeOf(g_nav.pGround);
  float dt = (now - g_nav.tBaro) / 1000.f;
  g_nav.tBaro = now;
  if (dt > 0) {   // 互補濾波：加速度積分（短期）＋氣壓微分（長期）
    float k = PV(VEL_FUSION_ALPHA) / 256.f;
    g_nav.vel = k * g_nav.vel + (1 - k) * (alt - g_nav.alt) / dt;
  }
  g_nav.alt = alt;
  if (g_state >= STATE_BOOST && alt > g_nav.altMax) g_nav.altMax = alt;
}

// ---------------------------------------------------------------------------
// RTC 記憶體：看門狗或 brownout 重開機時保留飛行狀態（斷電則消失）
// ---------------------------------------------------------------------------
#define RTC_MAGIC 0xA5115100u
struct RtcState {
  uint32_t magic, seq, t, tBoostT;   // seq：每次保存加 1，較大的是較新的一份
  float pGround, altMax;
  uint8_t state, mode, pyroDone, pad;
  uint16_t crc;
};
// 兩份輪流寫：寫到一半重開機時，另一份（上一圈）仍然完整
RTC_NOINIT_ATTR RtcState g_rtc[2];
uint32_t g_rtcSeq, g_tBoostT;   // 保存次數；進入 BOOST 的任務時間

bool rtcValid(const RtcState& r) { return r.magic == RTC_MAGIC && r.crc == crc16((const uint8_t*)&r, offsetof(RtcState, crc)); }

const RtcState* rtcNewest() {   // 兩份都壞 → nullptr
  bool a = rtcValid(g_rtc[0]), b = rtcValid(g_rtc[1]);
  if (a && b) return &g_rtc[(int32_t)(g_rtc[1].seq - g_rtc[0].seq) > 0];
  return a ? &g_rtc[0] : b ? &g_rtc[1] : nullptr;
}

void rtcSave() {   // 只由 flight task 呼叫
  RtcState r = {RTC_MAGIC, ++g_rtcSeq, missionTime(), g_tBoostT, g_nav.pGround, g_nav.altMax, g_state, g_mode, g_pyroDone, 0, 0};
  r.crc = crc16((const uint8_t*)&r, offsetof(RtcState, crc));
  g_rtc[g_rtcSeq & 1] = r;
}

void rtcClear() { g_rtc[0].magic = g_rtc[1].magic = 0; }   // 主動重開機前呼叫：不要恢復

void flightResume() {   // setup() 中、missionBoot() 之後
  esp_reset_reason_t r = esp_reset_reason();
  const RtcState* p = rtcNewest();
  if (p) g_rtcSeq = p->seq;   // 接續編號：下一次先覆寫較舊的那份
  // 只在非預期的重開機（看門狗、panic、brownout）恢復；上電、REBOOT 指令不恢復
  if (!p || !g_missionActive || g_mission.complete || r == ESP_RST_POWERON || r == ESP_RST_SW) return;
  const RtcState s = *p;
  if (s.state < STATE_ARMED || s.state > STATE_RECOVERED) return;
  g_state = s.state;
  g_mode = s.mode;
  g_pyroDone = s.pyroDone;
  g_nav.pGround = s.pGround;
  g_nav.altMax = s.altMax;
  if (s.state >= STATE_BOOST) g_nav.alt = s.altMax;   // 讀到第一筆氣壓前視為沒有下降；留在 0 會被當成已經下降而提早點火
  // 補上最後一次保存後經過的時間，備援計時器才不會變晚。只加一定已經過的：開機後的時間；看門狗另加逾時。
  // 其他原因（panic、brownout）卡了多久不知道，不加 → 只會稍晚，不會提早
  uint32_t t = s.t + millis() + (r == ESP_RST_TASK_WDT ? FLIGHT_WDT_S * 1000 : 0);
  if (t > missionTime()) setMissionTime(t);
  g_tBoostT = s.tBoostT;
  g_tBoost = millis() - (missionTime() - g_tBoostT);
  g_tState = g_tTouchdown = millis();
  event(EV_FLIGHT_RESUMED, g_state);
  raiseError(E_RESET_IN_FLIGHT);
}

// ---------------------------------------------------------------------------
// 狀態轉換
// ---------------------------------------------------------------------------
volatile bool g_statusDirty;

void setState(uint8_t s) {
  if (s == g_state) return;
  uint32_t now = millis();
  g_state = s;
  g_tState = now;
  g_tHold = g_tHoldAlt = 0;
  event(EV_STATE_CHANGE, s);
  switch (s) {
    case STATE_ARMED:
      g_preCount = 0;
      g_pyroDone = false;
      g_nogoLatched = false;
      event(EV_GROUND_ZERO, (int32_t)g_nav.pGround);
      if (g_liftoffPulled && g_mode == MODE_LIVE) raiseError(E_LIFTOFF_PIN_IN);   // HIL 任務不看插銷
      break;
    case STATE_BOOST:
      g_tBoost = now;
      g_tBoostT = missionTime();
      g_nav.altMax = g_nav.alt;
      {   // 補寫發射判定前 PRETRIGGER_MS + LAUNCH_HOLD_MS 的數據
        uint32_t t = missionTime(), back = PV(PRETRIGGER_MS) + PV(LAUNCH_HOLD_MS);
        g_preCutoff = t > back ? t - back : 0;
      }
      g_preDumpReq = true;
      break;
    case STATE_APOGEE:
      event(EV_APOGEE_ALT, (int32_t)(g_nav.altMax * 100));
      break;
    case STATE_DESCENT_FREEFALL:
    case STATE_DESCENT_CHUTE:
      g_landRef = g_nav.alt;
      g_tLanded = now;
      break;
    case STATE_LANDED:
      g_tTouchdown = now;   // 之後再記錄 POSTLAND_LOG_MS
      break;
    case STATE_COMPLETE: {
      pyroOff();
      missionMarkComplete();
      RecPower pw{g_vbat};
      emit(REC_POWER, &pw, sizeof pw);
      g_logEndMask = recoveryPinHigh() ? 0 : 1;
      g_logEndDone = !g_logOpen;
      g_logEndReq = g_logOpen;
      break;
    }
    default: break;
  }
  g_statusDirty = true;
}

void handleRequests() {
  uint8_t r;
  while (xQueueReceive(g_reqQ, &r, 0)) {
    uint8_t s = g_state;
    switch (r) {
      case REQ_MISSION_NEW: if (s == STATE_IDLE) setState(STATE_STANDBY); break;
      case REQ_ARM:         if (s == STATE_STANDBY) setState(STATE_ARMED); break;
      case REQ_NOGO:
      case REQ_DISARM:
        if (s != STATE_ARMED) break;
        g_nogoLatched = r == REQ_NOGO;
        event(EV_NOGO, r == REQ_DISARM);
        setState(STATE_STANDBY);
        break;
      case REQ_END:         if (s != STATE_IDLE && s != STATE_COMPLETE) setState(STATE_COMPLETE); break;
      case REQ_DONE:        // MISSION_DONE 已確認（link task）→ 關閉任務、回到 IDLE
        if (s != STATE_COMPLETE) break;
        missionClose();
        g_mode = MODE_LIVE;
        setState(STATE_IDLE);
        break;
    }
  }
}

bool held(bool cond, uint32_t now, uint32_t ms, uint32_t& t = g_tHold) {   // 條件連續成立 ms 毫秒；t = 計時起點（同一狀態有兩個條件時各用一個）
  if (!cond) { t = 0; return false; }
  if (!t) t = now | 1;
  return (int32_t)(now - t) >= (int32_t)ms;   // 有號差：t = now | 1 可能比 now 大 1
}

bool backupTimer(uint32_t now) {   // BOOST 起算 APOGEE_PREDICT_MS + BACKUP_DELAY_MS
  if (!PV(BACKUP_TIMER_ENABLE) || now - g_tBoost < (uint32_t)(PV(APOGEE_PREDICT_MS) + PV(BACKUP_DELAY_MS))) return false;
  event(EV_BACKUP_TIMER, now - g_tBoost);
  raiseError(E_BACKUP_TIMER_FIRED);
  setState(STATE_APOGEE);
  return true;
}

void fsmStep(uint32_t now) {
  float drop = (g_nav.altMax - g_nav.alt) * 100;   // cm
  float sink = -g_nav.vel * 100;                   // 下降速率 cm/s
  switch (g_state) {
    case STATE_IDLE:
    case STATE_STANDBY:
      if (held(g_nav.axial > PV(LAUNCH_ACC_MG), now, PV(LAUNCH_HOLD_MS))) raiseError(E_UNEXPECTED_BOOST);
      break;
    case STATE_ARMED:   // 發射判定：軸向加速度；IMU 故障時由氣壓高度備援（LAUNCH_ALT_CM = 0 關閉）
      if (held(g_nav.axial > PV(LAUNCH_ACC_MG), now, PV(LAUNCH_HOLD_MS))) setState(STATE_BOOST);
      else if (PV(LAUNCH_ALT_CM) && held(g_nav.alt * 100 > PV(LAUNCH_ALT_CM), now, PV(LAUNCH_HOLD_MS), g_tHoldAlt)) {
        event(EV_LAUNCH_BARO, (int32_t)(g_nav.alt * 100));
        setState(STATE_BOOST);
      }
      break;
    case STATE_BOOST:
      if (backupTimer(now)) break;
      if (held(g_nav.axial < PV(BURNOUT_ACC_MG), now, PV(BURNOUT_HOLD_MS))) setState(STATE_COAST);
      // IMU 故障：看不到推進結束，過了頂點鎖定時間就進 COAST，由氣壓判斷頂點（條件與正常飛行相同）
      else if (g_mode == MODE_LIVE && !g_imuOk && now - g_tBoost >= (uint32_t)PV(APOGEE_LOCKOUT_MS)) setState(STATE_COAST);
      break;
    case STATE_COAST:
      if (backupTimer(now)) break;
      if (now - g_tBoost >= (uint32_t)PV(APOGEE_LOCKOUT_MS) && held(drop > PV(APOGEE_DROP_CM), now, PV(APOGEE_HOLD_MS)))
        setState(STATE_APOGEE);
      break;
    case STATE_APOGEE:   // 唯一允許點火的狀態；點火決定完成前不離開
      if (!g_pyroDone && now - g_tState >= (uint32_t)PV(PYRO_DELAY_MS)) pyroFlight();
      if (g_pyroDone && drop > PV(DESCENT_CONFIRM_CM))
        setState(sink < PV(CHUTE_SPEED_CMS) ? STATE_DESCENT_CHUTE : STATE_DESCENT_FREEFALL);
      break;
    case STATE_DESCENT_FREEFALL:
    case STATE_DESCENT_CHUTE:
      // 自由落體 → 開傘只走一次：下降速率低於門檻持續 CHUTE_HOLD_MS 才切換，之後不再回到自由落體（氣壓微分雜訊大，避免來回跳）
      if (g_state == STATE_DESCENT_FREEFALL && held(sink < PV(CHUTE_SPEED_CMS) - PV(CHUTE_HYST_CMS), now, CHUTE_HOLD_MS)) { setState(STATE_DESCENT_CHUTE); break; }
      if (fabsf(g_nav.alt - g_landRef) * 100 > PV(LANDED_ALT_CM) || fabsf(g_nav.mag - 1000) > PV(LANDED_ACC_TOL_MG)) {
        g_landRef = g_nav.alt;
        g_tLanded = now;
      } else if (now - g_tLanded >= (uint32_t)PV(LANDED_HOLD_MS)) {
        setState(STATE_LANDED);
      }
      break;
    case STATE_LANDED:
      if (held(fabsf(g_nav.mag - 1000) > PV(RECOVERED_ACC_MG), now, RECOVERED_HOLD_MS)) setState(STATE_RECOVERED);
      break;
    default: break;   // COMPLETE：等 MISSION_DONE（REQ_DONE）
  }
}

// ---------------------------------------------------------------------------
// 靜止偵測、陀螺儀零點、校準工作
// ---------------------------------------------------------------------------
// 靜止＝窗內每軸原始讀值的變動（峰對峰）夠小：陀螺儀 ≤ STILL_GYRO_LSB、加速度計 ≤ STILL_ACC_TOL_MG。
// 不看「加速度大小 ≈ 1 g」：校準前加速度計的零點可能差上百 mg，那樣會永遠判定為未靜止。
struct Window {   // 一段時間內的平均與變動範圍
  int32_t sum[3];
  int16_t mn[6], mx[6];   // 0..2 陀螺儀、3..5 加速度計（原始 LSB）
  uint16_t n;
  uint32_t t0;
  bool moved;
  void reset(uint32_t now) { *this = {}; t0 = now; }
  void add(const int16_t* v, const Sample& s) {
    int32_t accTol = PV(STILL_ACC_TOL_MG) * SENS_IMU_ACC_LSB_PER_G / 1000;
    for (uint8_t i = 0; i < 6; i++) {
      int16_t x = i < 3 ? s.g[i] : s.a[i - 3];
      if (i < 3) sum[i] += v[i];
      if (!n || x < mn[i]) mn[i] = x;
      if (!n || x > mx[i]) mx[i] = x;
      if (mx[i] - mn[i] > (i < 3 ? STILL_GYRO_LSB : accTol)) moved = true;
    }
    n++;
  }
  int16_t avg(uint8_t i) const { return n ? sum[i] / n : 0; }
} g_stillWin;

int32_t packBias(const int16_t* b) {
  return (b[0] & 0x3FF) | (int32_t)(b[1] & 0x3FF) << 10 | (int32_t)(b[2] & 0x3FF) << 20;
}

void setGyroBias(const int16_t* b) {
  for (uint8_t i = 0; i < 3; i++) paramSet(P_GYRO_BIAS_X + i, constrain(b[i], -511, 511));
  int16_t v[3] = {(int16_t)PV(GYRO_BIAS_X), (int16_t)PV(GYRO_BIAS_Y), (int16_t)PV(GYRO_BIAS_Z)};
  event(EV_GYRO_BIAS, packBias(v));
}

void stillStep(const Sample& s, uint32_t now) {   // IDLE..ARMED 靜止 STILL_TIME_MS 就更新零點
  if (g_state > STATE_ARMED) { g_still = false; g_stillWin.reset(now); return; }
  g_stillWin.add(s.g, s);
  if (g_stillWin.moved) { g_still = false; g_stillWin.reset(now); return; }
  if (now - g_stillWin.t0 < STILL_TIME_MS) return;
  g_still = true;
  int16_t b[3];
  bool changed = false;
  for (uint8_t i = 0; i < 3; i++) {
    b[i] = constrain(g_stillWin.avg(i), -511, 511);
    if (abs(b[i] - g_param[P_GYRO_BIAS_X + i]) >= 2) changed = true;
  }
  if (changed && g_state != STATE_ARMED) setGyroBias(b);   // ARMED 參數已鎖定，只用於判斷靜止
  g_stillWin.reset(now);
}

struct {
  volatile uint8_t cmd;   // CMD_CAL_GYRO / CMD_CAL_ACC_SAMPLE；0 = 沒有工作
  uint8_t link, seq;
  Window w;
  volatile bool done;
  uint8_t result;
  int16_t out[3];
} g_cal;

void calStep(const Sample& s, uint32_t now) {
  if (!g_cal.cmd || g_cal.done) return;
  if (!g_cal.w.n) g_cal.w.reset(now);
  g_cal.w.add(g_cal.cmd == CMD_CAL_GYRO ? s.g : s.a, s);
  if (now - g_cal.w.t0 < CAL_TIME_MS) return;
  for (uint8_t i = 0; i < 3; i++) g_cal.out[i] = g_cal.w.avg(i);
  g_cal.result = g_cal.w.moved ? RES_NOT_STILL : RES_OK;
  if (g_cal.w.moved) raiseError(E_NOT_STILL);
  else if (g_cal.cmd == CMD_CAL_GYRO) setGyroBias(g_cal.out);
  g_cal.done = true;
}

// ---------------------------------------------------------------------------
// 記錄、電源、狀態
// ---------------------------------------------------------------------------
uint32_t g_nextSerialSensor, g_nextPower, g_nextStatus;
extern uint8_t g_activeLink;   // link.h

// SD 只記錄飛行段的 SENSOR：ARMED 進環形緩衝（BOOST 時補寫 PRETRIGGER_MS），BOOST..DESCENT 與 LANDED 後 POSTLAND_LOG_MS 直接寫入。
// 其他時間只在 serial 連線時送 serial（顯示用；IDLE 降到 TLM_HZ_IDLE 省電）。
void logStep(const Sample& s, uint32_t now) {   // 每個氣壓樣本一次 = 記錄率
  uint8_t st = g_state;
  g_logging = (st >= STATE_BOOST && st <= STATE_DESCENT_CHUTE) ||
              (st == STATE_LANDED && now - g_tTouchdown < (uint32_t)PV(POSTLAND_LOG_MS));
  if (st == STATE_COMPLETE) return;
  RecSensor r;
  memcpy(&r.ax, s.a, 6);
  memcpy(&r.gx, s.g, 6);
  r.pressure = s.p;
  r.temperature = s.temp;
  if (g_logging) { emit(REC_SENSOR, &r, sizeof r); return; }   // SD + serial
  if (st == STATE_ARMED) {
    encodeFrame(g_pre[g_preHead], REC_SENSOR, missionTime(), &r, sizeof r);
    g_preHead = (g_preHead + 1) % PRETRIG_SLOTS;
    if (g_preCount < PRETRIG_SLOTS) g_preCount++;
  }
  if (g_activeLink != LINK_SERIAL) return;
  if (st == STATE_IDLE) {
    if ((int32_t)(now - g_nextSerialSensor) < 0) return;
    g_nextSerialSensor = now + 1000 / PV(TLM_HZ_IDLE);
  }
  emit(REC_SENSOR, &r, sizeof r, D_SERIAL);
}

void powerStep(uint32_t now) {
  if ((int32_t)(now - g_nextPower) < 0) return;
  g_nextPower = now + POWER_PERIOD_MS;
  g_vbat = vbatFromPin(vbatPinMv());
  RecPower r{g_vbat};
  emit(REC_POWER, &r, sizeof r);
  uint8_t level = g_vbat < PV(VBAT_WARNING_MV) ? 2 : g_vbat < PV(VBAT_CAUTION_MV) ? 1 : 0;
  if (level > g_vbatLevel) raiseError(level == 2 ? E_VBAT_CRITICAL : E_VBAT_LOW);
  g_vbatLevel = level;
}

uint16_t statusFlags() {
  uint16_t f = 0;
  if (g_liftoffPulled) f |= SF_LIFTOFF_PIN;
  if (g_ledLift) f |= SF_LED_LIFTOFF;
  if (g_ledStat) f |= SF_LED_STATUS;
  if (g_pyroOn) f |= SF_RECOVERY_OUT;
  if (PV(RECOVERY_ENABLE)) f |= SF_RECOVERY_ENABLE;
  if (g_logging) f |= SF_LOGGING;
  if (g_nogoLatched) f |= SF_NOGO_LATCHED;
  if (g_sdOk) f |= SF_SD_OK;
  if (g_imuOk) f |= SF_IMU_OK;
  if (g_baroOk) f |= SF_BARO_OK;
  if (calDefault()) f |= SF_CAL_DEFAULT;
  if (g_pyroDone) f |= SF_PYRO_DONE;
  if (g_wifiOn) f |= SF_WIFI_ON;
  return f;
}

void statusStep(uint32_t now) {   // 改變時立即送（LED 閃爍不算），另外每 STATUS_PERIOD_MS 一次
  static uint16_t lastFlags;
  static uint8_t lastMode = 0xFF;
  const uint16_t LEDS = SF_LED_LIFTOFF | SF_LED_STATUS;
  uint16_t f = statusFlags();
  if (!g_statusDirty && g_mode == lastMode && (f & ~LEDS) == (lastFlags & ~LEDS) && (int32_t)(now - g_nextStatus) < 0) return;
  RecStatus r{g_state, g_mode, f};
  emit(REC_STATUS, &r, sizeof r);
  g_statusDirty = false;
  lastFlags = f;
  lastMode = g_mode;
  g_nextStatus = now + STATUS_PERIOD_MS;
}

// ---------------------------------------------------------------------------
// 飛行 task（core 1，最高優先）
// ---------------------------------------------------------------------------
void rates(uint8_t st, uint16_t& imu, uint16_t& baro) {
  if (st == STATE_ARMED) imu = PV(IMU_HZ_ARMED), baro = PV(BARO_HZ_ARMED);
  else if (st >= STATE_BOOST && st <= STATE_DESCENT_CHUTE) imu = PV(IMU_HZ_FLIGHT), baro = PV(BARO_HZ_FLIGHT);
  else imu = PV(IMU_HZ_GROUND), baro = PV(BARO_HZ_GROUND);
  if (baro > imu) baro = imu;   // 迴圈以 IMU 取樣率執行，氣壓取樣率不超過它
}

void flightTask(void*) {
  esp_task_wdt_config_t wdt = {FLIGHT_WDT_S * 1000, 0, true};   // 只監控飛行迴圈，不監控 idle task（傳檔忙碌時不該重開機）
  if (esp_task_wdt_reconfigure(&wdt) != ESP_OK) esp_task_wdt_init(&wdt);   // core 開機時已用 5 s 啟用，改成我們的設定
  esp_task_wdt_add(NULL);
  TickType_t wake = xTaskGetTickCount();
  uint32_t lastImu = millis(), nextBaro = 0;
  Sample s = {};
  for (;;) {
    uint16_t imuHz, baroHz;
    rates(g_state, imuHz, baroHz);
    xTaskDelayUntil(&wake, pdMS_TO_TICKS(max(1, 1000 / imuHz)));
    esp_task_wdt_reset();
    uint32_t now = millis();

    handleRequests();
    pyroCheck();
    liftoffStep();

    if (g_state != STATE_COMPLETE) {   // COMPLETE 停止取樣
      float dt = (now - lastImu) / 1000.f;
      lastImu = now;
      if (readImu(s, now)) {
        navImu(s, dt);
        stillStep(s, now);
        calStep(s, now);
      } else g_nav.mag = 1000;   // 讀不到 IMU：合加速度當作 1 g → 落地只看高度，也不會誤判被拿起（mag 只用在這兩處，不影響點火）
      bool baroNew = false;
      if ((int32_t)(now - nextBaro) >= 0) {
        nextBaro = now + 1000 / baroHz;
        baroNew = readBaro(s, now);
        if (baroNew) navBaro(s, now);
      }
      portENTER_CRITICAL(&g_lastMux);
      g_last = s;
      portEXIT_CRITICAL(&g_lastMux);
      if (baroNew) logStep(s, now);
    }
    fsmStep(now);
    powerStep(now);
    statusStep(now);
    rtcSave();
  }
}
