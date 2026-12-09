// mission.h — 任務：建立、文字、開機續寫、結束；NVS 只存任務檔名與密碼雜湊。
#pragma once
#include <time.h>

#define NVS_MISSION "mission"
struct MissionNv {
  char name[16];      // YYYYMMDDhhmmss
  uint32_t password;  // 任務密碼雜湊（CRC32，由 MCC 計算）；危險指令需要
} g_mission;
volatile bool g_missionActive;

uint8_t g_hdr[HEADER_BUF_BYTES];   // HEADER + HEADER_TEXT 原始 record，重新連線時重送
uint16_t g_hdrLen;

void hdrAppend(const uint8_t* f) {
  uint16_t n = f[2] + 5;
  if (g_hdrLen + n <= sizeof g_hdr) { memcpy(g_hdr + g_hdrLen, f, n); g_hdrLen += n; }
}

void hdrReplay(uint8_t dest, uint8_t client) {
  for (uint16_t i = 0; i < g_hdrLen; i += g_hdr[i + 2] + 5) emitFrame(g_hdr + i, g_hdr[i + 2] + 5, dest, client);
}

void missionSaveNv() { g_nvs.putBytes(NVS_MISSION, &g_mission, sizeof g_mission); }

// 開機：NVS 有任務就開啟同一個檔案續寫，任務時間從檔尾的 t 接續
void missionBoot() {
  setMissionTime(0);
  if (g_nvs.getBytes(NVS_MISSION, &g_mission, sizeof g_mission) != sizeof g_mission || !g_mission.name[0]) return;
  if (!g_sdOk) return;   // 留著 NVS，下次插好 SD 卡再續寫
  char path[40];
  missionPath(path, g_mission.name);
  if (!SD.exists(path)) {
    raiseError(E_MISSION_FILE_MISSING);
    g_nvs.remove(NVS_MISSION);
    return;
  }
  setMissionTime(logLastTime(path) + 1);
  logReadHead(path, hdrAppend);
  if (!logOpen(g_mission.name, false)) return;
  g_missionActive = true;
  g_state = STATE_STANDBY;
}

// 建立任務（link task）：檔案最前面依序為 HEADER、TIME_SYNC、PARAM_DUMP、MISSION_START
uint8_t missionNew(const ArgsMissionNew& a, uint32_t password, char* nameOut) {
  if (!g_sdOk) return RES_NO_SD;
  if (a.purpose >= PURPOSE_COUNT || a.param_source >= PSRC_COUNT || !password) return RES_OUT_OF_RANGE;   // 密碼必填
  time_t sec = (time_t)(a.unix_ms / 1000) + a.utc_offset_min * 60;
  struct tm tm;
  gmtime_r(&sec, &tm);
  strftime(nameOut, 16, "%Y%m%d%H%M%S", &tm);
  if (!logOpen(nameOut, true)) return RES_BUSY;   // 同名檔案已存在或無法建立

  if (a.param_source == PSRC_DEFAULT) { paramDefaults(); paramSave(NVS_PARAMS); }
  strlcpy(g_mission.name, nameOut, sizeof g_mission.name);
  g_mission.password = password;
  missionSaveNv();

  lockEmit();
  setMissionTime(0);
  RecHeader h{PROTOCOL_VERSION, a.unix_ms, a.utc_offset_min, a.purpose,
              SENS_IMU_ACC_FS_G, SENS_IMU_GYRO_FS_DPS, SENS_IMU_DLPF_CFG, BARO_CTRL_MEAS, BARO_CONFIG};
  uint8_t f[FRAME_MAX];
  size_t n = encodeFrame(f, REC_HEADER, 0, &h, sizeof h);
  g_hdrLen = 0;
  hdrAppend(f);
  emitFrame(f, n, defaultDest(REC_HEADER));
  RecTimeSync ts{a.unix_ms};
  emit(REC_TIME_SYNC, &ts, sizeof ts);
  paramDump(defaultDest(REC_PARAM_DUMP));
  event(EV_MISSION_START, 0);
  unlockEmit();
  g_missionActive = true;
  return RES_OK;
}

// 任務文字（名稱、地點、負責人）：一項一筆 HEADER_TEXT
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

void missionClose() {   // COMPLETE → IDLE（flight task）
  g_missionActive = false;
  g_mission = {};
  g_hdrLen = 0;
  g_nvs.remove(NVS_MISSION);
}
