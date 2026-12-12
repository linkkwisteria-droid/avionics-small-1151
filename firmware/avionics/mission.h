// mission.h — 任務：建立、文字、開機續寫、結束後確認（MISSION_DONE）；NVS 只存任務檔名、類型、密碼雜湊。
#pragma once
#include <time.h>

#define NVS_MISSION "mission"
struct MissionNv {
  char name[16];      // YYYYMMDDhhmmss
  uint32_t password;  // 任務密碼雜湊（CRC32，由 MCC 計算）；危險指令需要
  uint8_t purpose;    // PURPOSE_*；HIL 任務整個任務都是 MODE_HIL
  uint8_t complete;   // 已進入 COMPLETE，等待地面站下載（重開機後仍停在 COMPLETE）
} g_mission;
volatile bool g_missionActive;
uint8_t missionInfo(uint8_t field, const uint8_t* text, uint8_t len);

uint8_t g_hdr[HEADER_BUF_BYTES];   // HEADER + HEADER_TEXT 原始 record，重新連線時重送
uint16_t g_hdrLen;

void hdrAppend(const uint8_t* f) {
  uint16_t n = f[2] + 5;
  if (g_hdrLen + n <= sizeof g_hdr) { memcpy(g_hdr + g_hdrLen, f, n); g_hdrLen += n; }
}

void hdrReplay(uint8_t dest, uint8_t client) {
  for (uint16_t i = 0; i < g_hdrLen; i += g_hdr[i + 2] + 5) emitFrame(g_hdr + i, g_hdr[i + 2] + 5, dest, client);
}

// HELLO 回覆用：任務建立時間與任務名稱（HEADER、HEADER_TEXT MISSION_NAME）
uint64_t hdrCreated() {
  for (uint16_t i = 0; i < g_hdrLen; i += g_hdr[i + 2] + 5)
    if (g_hdr[i + 1] == REC_HEADER) { RecHeader h; memcpy(&h, g_hdr + i + 7, sizeof h); return h.mission_created; }
  return 0;
}

uint8_t hdrMissionName(char* out) {   // 回傳長度（不含結尾），最長 64
  uint8_t n = 0;
  for (uint16_t i = 0; i < g_hdrLen; i += g_hdr[i + 2] + 5)
    if (g_hdr[i + 1] == REC_HEADER_TEXT && g_hdr[i + 7] == TF_MISSION_NAME) {
      n = min<uint8_t>(g_hdr[i + 8], 64);
      memcpy(out, g_hdr + i + 9, n);
    }
  return n;
}

void missionSaveNv() { g_nvs.putBytes(NVS_MISSION, &g_mission, sizeof g_mission); }

// 開機：NVS 有任務就開啟同一個檔案續寫，任務時間從檔尾的 t 接續；已結束（COMPLETE）的任務只等下載
void missionBoot() {
  setMissionTime(0);
  if (g_nvs.getBytes(NVS_MISSION, &g_mission, sizeof g_mission) != sizeof g_mission || !g_mission.name[0]) { g_mission = {}; return; }
  if (!g_sdOk) return;   // 留著 NVS，下次插好 SD 卡再續寫
  char path[40];
  missionPath(path, g_mission.name);
  if (!SD.exists(path)) {
    raiseError(E_MISSION_FILE_MISSING);
    g_nvs.remove(NVS_MISSION);
    g_mission = {};
    return;
  }
  strlcpy(g_logPath, path, sizeof g_logPath);
  setMissionTime(logLastTime(path) + 1);
  logReadHead(path, hdrAppend);
  g_mode = g_mission.purpose == PURPOSE_HIL ? MODE_HIL : MODE_LIVE;
  if (g_mission.complete) {   // 已關檔：不再寫入，等 MISSION_DONE
    g_missionActive = true;
    g_logEndDone = true;
    g_state = STATE_COMPLETE;
    return;
  }
  if (!logOpen(g_mission.name, false)) return;
  g_missionActive = true;
  g_state = STATE_STANDBY;
}

// 建立任務（link task）：檔案最前面依序為 HEADER、HEADER_TEXT DEVICE_NAME、TIME_SYNC、PARAM_DUMP、MISSION_START
uint8_t missionNew(const ArgsMissionNew& a, uint32_t password, char* nameOut) {
  if (!sdReady()) return RES_NO_SD;
  if (a.purpose >= PURPOSE_COUNT || !(PURPOSE_VALID >> a.purpose & 1) || a.purpose == PURPOSE_SIL ||
      a.param_source >= PSRC_COUNT || !password)
    return RES_OUT_OF_RANGE;   // 密碼必填；SIL 只在地面站執行
  time_t sec = (time_t)(a.unix_ms / 1000) + a.utc_offset_min * 60;
  struct tm tm;
  gmtime_r(&sec, &tm);
  strftime(nameOut, 16, "%Y%m%d%H%M%S", &tm);
  if (!logOpen(nameOut, true)) return RES_BUSY;   // 同名檔案已存在或無法建立（地面站加 1 s 重試）

  if (a.param_source == PSRC_DEFAULT) { paramDefaults(); paramSave(NVS_PARAMS); }
  g_mission = {};
  strlcpy(g_mission.name, nameOut, sizeof g_mission.name);
  g_mission.password = password;
  g_mission.purpose = a.purpose;
  missionSaveNv();
  g_mode = a.purpose == PURPOSE_HIL ? MODE_HIL : MODE_LIVE;
  if (g_mode == MODE_HIL) {   // 清掉上一次 HIL 留下的注入值：收到第一筆 HIL_BARO 前不做氣壓導航（readBaro 回 false）
    portENTER_CRITICAL(&g_hilMux);
    memset(&g_hil, 0, sizeof g_hil);
    portEXIT_CRITICAL(&g_hilMux);
  }

  lockEmit();
  setMissionTime(0);
  RecHeader h{PROTOCOL_VERSION, a.unix_ms, a.utc_offset_min, a.purpose,
              SENS_IMU_ACC_FS_G, SENS_IMU_GYRO_FS_DPS, SENS_IMU_DLPF_CFG, BARO_CTRL_MEAS, BARO_CONFIG};
  uint8_t f[FRAME_MAX];
  size_t n = encodeFrame(f, REC_HEADER, 0, &h, sizeof h);
  g_hdrLen = 0;
  hdrAppend(f);
  emitFrame(f, n, defaultDest(REC_HEADER));
  missionInfo(TF_DEVICE_NAME, (const uint8_t*)DEVICE_NAME, strlen(DEVICE_NAME));
  RecTimeSync ts{a.unix_ms};
  emit(REC_TIME_SYNC, &ts, sizeof ts);
  paramDump(defaultDest(REC_PARAM_DUMP));
  event(EV_MISSION_START, 0);
  if (g_mode == MODE_HIL) event(EV_HIL_START, 0);
  unlockEmit();
  g_missionActive = true;
  return RES_OK;
}

// 任務文字（名稱、地點、負責人、裝置名稱）：一項一筆 HEADER_TEXT
uint8_t missionInfo(uint8_t field, const uint8_t* text, uint8_t len) {
  if (field >= TF_COUNT || !(TF_VALID >> field & 1) || len > 200) return RES_OUT_OF_RANGE;   // 2、3 已刪除
  uint8_t p[2 + 200], f[FRAME_MAX];
  p[0] = field, p[1] = len;
  memcpy(p + 2, text, len);
  size_t n = encodeFrame(f, REC_HEADER_TEXT, missionTime(), p, 2 + len);
  hdrAppend(f);
  emitFrame(f, n, defaultDest(REC_HEADER_TEXT));
  return RES_OK;
}

// 修改任務密碼（忘記密碼）：不檢查舊密碼；寫回 NVS，並在任務檔記錄 PASSWORD_CHANGED
uint8_t missionPassword(uint32_t password) {
  if (!g_missionActive) return RES_BAD_STATE;
  if (!password) return RES_OUT_OF_RANGE;   // 密碼必填
  g_mission.password = password;
  missionSaveNv();
  event(EV_PASSWORD_CHANGED, 0);
  return RES_OK;
}

void missionMarkComplete() {   // 進入 COMPLETE（flight task）：重開機後仍停在 COMPLETE
  g_mission.complete = 1;
  missionSaveNv();
}

// MISSION_DONE（link task）：地面站下載並檢查完成。大小與 CRC32 相同才刪除任務檔；keep = 不比對、保留檔案。
// 兩種情況都寫一行裝置紀錄，然後回到 IDLE。
uint8_t missionDone(const ArgsMissionDone& a) {
  if (!g_missionActive || !g_logEndDone) return RES_BUSY;   // 還在關檔檢查
  if (!g_stat.valid) logVerify(g_logPath);                  // 重開機後的 COMPLETE：重新掃描一次
  if (!a.keep && (a.size != g_stat.size || a.crc32 != g_stat.crc32)) return RES_MISMATCH;
  historyAppend(g_mission.name, g_mission.purpose, hdrCreated(), a.keep);
  if (!a.keep) { sdLock(); SD.remove(g_logPath); sdUnlock(); }
  event(EV_MISSION_DONE, a.keep ? 1 : 0);
  return RES_OK;
}

void missionClose() {   // COMPLETE → IDLE（flight task）
  g_missionActive = false;
  g_mission = {};
  g_hdrLen = 0;
  g_stat = {};
  g_nvs.remove(NVS_MISSION);
}
