// params.h — 參數：全部走 protocol_gen.h 的 PARAM_DEFS 查表（範圍、權限、鎖定、NVS），不為個別參數寫程式。
#pragma once
#include <Preferences.h>

int32_t g_param[PARAM_COUNT];          // 目前值，一律以 int32 保存
#define PV(name) (g_param[P_##name])   // 例：PV(PYRO_FIRE_MS)

Preferences g_nvs;                     // namespace "avionics"
#define NVS_PARAMS "params"            // 目前參數
#define NVS_PARAMS_LAST "plast"        // PARAM_DEFAULT 之前的參數（PARAM_LAST 用）

int paramIndex(uint8_t id) {
  for (int i = 0; i < PARAM_COUNT; i++)
    if (PARAM_DEFS[i].id == id) return i;
  return -1;
}

bool paramLocked(int i) {   // ARMED..RECOVERED 時鎖定
  return (PARAM_DEFS[i].flags & PF_LOCK) && g_state >= STATE_ARMED && g_state <= STATE_RECOVERED;
}

bool calDefault() {         // 還有校準參數等於預設值（HIL 不套用加速度計校準，不列入）
  for (int i = 0; i < PARAM_COUNT; i++)
    if ((PARAM_DEFS[i].flags & PF_CAL) && g_param[i] == PARAM_DEFS[i].def
        && !(g_mode == MODE_HIL && i >= P_ACC_OFS_X && i <= P_ACC_GAIN_Z)) return true;
  return false;
}

void paramDefaults() {
  for (int i = 0; i < PARAM_COUNT; i++) g_param[i] = PARAM_DEFS[i].def;
}

// 修改單一參數並寫一筆 PARAM record；不檢查密碼與鎖定（由 link.h 負責）
uint8_t paramSet(int i, int32_t v) {
  if (i < 0) return RES_UNKNOWN;
  if (v < PARAM_DEFS[i].min || v > PARAM_DEFS[i].max) return RES_OUT_OF_RANGE;
  int32_t old = g_param[i];
  if (old == v) return RES_OK;
  g_param[i] = v;
  RecParam r{PARAM_DEFS[i].id, old, v};
  emit(REC_PARAM, &r, sizeof r);
  return RES_OK;
}

// NVS 格式：[version u16][(id u8, value i32) × N]，只存 store: nvs 的參數
void paramSave(const char* key) {
  uint8_t buf[2 + PARAM_COUNT * 5];
  uint16_t v = PROTOCOL_VERSION;
  size_t n = 2;
  memcpy(buf, &v, 2);
  for (int i = 0; i < PARAM_COUNT; i++) {
    if (!(PARAM_DEFS[i].flags & PF_NVS)) continue;
    buf[n] = PARAM_DEFS[i].id;
    memcpy(buf + n + 1, &g_param[i], 4);
    n += 5;
  }
  g_nvs.putBytes(key, buf, n);
}

// 讀回 NVS；record = false 為開機載入（不寫 PARAM record），否則逐一 paramSet
bool paramLoad(const char* key, bool record) {
  uint8_t buf[2 + PARAM_COUNT * 5];
  size_t n = g_nvs.getBytes(key, buf, sizeof buf);
  if (n < 2) return false;
  bool ok = true;
  for (size_t k = 2; k + 5 <= n; k += 5) {
    int i = paramIndex(buf[k]);
    int32_t v;
    memcpy(&v, buf + k + 1, 4);
    if (i < 0) continue;   // 舊版韌體存的、已刪除的參數（例如 v8 刪除的 WIFI_MAX_CLIENTS）：略過
    if (!(PARAM_DEFS[i].flags & PF_NVS) || v < PARAM_DEFS[i].min || v > PARAM_DEFS[i].max) { ok = false; continue; }
    if (record) paramSet(i, v);
    else g_param[i] = v;
  }
  return ok;
}

// PARAM_DUMP：每筆最多 50 個參數（4 + 1 + 50 × 5 = 255 bytes）
void paramDump(uint8_t dest, uint8_t client = 0) {
  uint8_t p[PAYLOAD_MAX];
  for (int i = 0; i < PARAM_COUNT;) {
    uint8_t cnt = 0;
    while (i < PARAM_COUNT && cnt < 50) {
      p[1 + cnt * 5] = PARAM_DEFS[i].id;
      memcpy(p + 2 + cnt * 5, &g_param[i], 4);
      cnt++, i++;
    }
    p[0] = cnt;
    emit(REC_PARAM_DUMP, p, 1 + cnt * 5, dest, client);
  }
}

void paramsBoot() {
  paramDefaults();
  g_nvs.begin("avionics", false);
  if (g_nvs.isKey(NVS_PARAMS) && !paramLoad(NVS_PARAMS, false)) raiseError(E_NVS_INVALID);
}
