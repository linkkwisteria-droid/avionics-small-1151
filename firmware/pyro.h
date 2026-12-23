// pyro.h — 回收點火（RECOVERY，IO32）。⚠ 安全相關，修改前先讀 docs/design/02-fsm.md §4。
//
// 規則（同 CLAUDE.md）：
//   飛行點火：只在 APOGEE、只決定一次；實體插銷已拔出 且 RECOVERY_ENABLE 才輸出。
//             HIL 任務不看實體插銷（離架只靠注入數據），只要 RECOVERY_ENABLE——桌上測試要點火才打開它。
//             任一不滿足只寫 RECOVERY_WOULD_FIRE。
//   測試點火：只在 STANDBY；任務密碼（有任務時，link.h 檢查）＋實體插銷已拔出；不需 RECOVERY_ENABLE。
//   輸出時間到由 esp_timer 硬體計時拉回 LOW，不依賴飛行迴圈；計時器沒有啟動成功就不輸出。
#pragma once
#include <esp_timer.h>
#include <driver/gpio.h>

#define PYRO_LATE_MS 100   // 硬體計時器逾時這麼久還沒關閉 → 飛行迴圈強制拉回（第二層保護）

esp_timer_handle_t g_pyroTimer;
uint32_t g_pyroT0, g_pyroMs;   // 本次輸出的開始時刻與長度

void rtcSave();   // fsm.h

void pyroOff() {
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  esp_timer_stop(g_pyroTimer);   // 提早關閉時停掉計時器，否則下一次會啟動失敗；沒在計時則無作用
  g_pyroOn = false;
}

void pyroTimerCb(void*) { pyroOff(); }

bool pyroReady() {   // 計時器可用；開機時沒建立成功就再試一次。ARM 前也會檢查（link.h）
  if (g_pyroTimer) return true;
  esp_timer_create_args_t a = {};
  a.callback = pyroTimerCb;
  a.name = "pyro";
  return esp_timer_create(&a, &g_pyroTimer) == ESP_OK;
}

void pyroInit() {   // setup() 第一件事
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  pinMode(PIN_RECOVERY, OUTPUT);
  gpio_set_direction((gpio_num_t)PIN_RECOVERY, GPIO_MODE_INPUT_OUTPUT);  // 可讀回腳位實際電位
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  pyroReady();
}

bool recoveryPinHigh() { return digitalRead(PIN_RECOVERY) == RECOVERY_ON; }

// 離架插銷去彈跳（無外部 RC）：flight task 每圈讀一次，連續 LIFTOFF_DEBOUNCE 圈都和目前狀態不同才改變。
// 插入時腳位直接接 GND，雜訊讀不成 HIGH；單次雜訊也不會讓「已拔出」在頂點那一刻變成未拔出。
void liftoffStep() {
  static uint8_t n;
  bool raw = digitalRead(PIN_LIFTOFF) == LIFTOFF_PULLED;
  if (raw == g_liftoffPulled) n = 0;
  else if (++n >= LIFTOFF_DEBOUNCE) { g_liftoffPulled = raw; n = 0; }
}

bool pyroPulse(uint16_t ms) {   // 先啟動關閉用的計時器，成功才輸出
  if (g_pyroOn || !pyroReady() || esp_timer_start_once(g_pyroTimer, (uint64_t)ms * 1000) != ESP_OK) return false;
  g_pyroT0 = millis();
  g_pyroMs = ms;
  g_pyroOn = true;
  digitalWrite(PIN_RECOVERY, RECOVERY_ON);
  return true;
}

// 飛行點火：flight task 在 APOGEE 且延遲到時呼叫；不論結果都只做一次
void pyroFlight() {
  if (g_pyroDone || g_state != STATE_APOGEE) return;
  g_pyroDone = true;
  rtcSave();   // 輸出前先記下「已決定」：點火瞬間掉壓重開機也不會再點一次
  uint8_t mask = 0;
  if (g_mode == MODE_LIVE && !g_liftoffPulled) mask |= 1;   // 去彈跳後的狀態（liftoffStep）；HIL 任務不看插銷
  if (!PV(RECOVERY_ENABLE)) mask |= 2;
  if (mask || !pyroPulse(PV(PYRO_FIRE_MS))) { event(EV_RECOVERY_WOULD_FIRE, mask); return; }   // mask = 0：計時器無法啟動
  event(EV_RECOVERY_FIRE, PV(PYRO_FIRE_MS));
}

// 測試點火：link task 在任務密碼通過後呼叫
uint8_t pyroTest() {
  if (g_state != STATE_STANDBY) return RES_BAD_STATE;
  // 去彈跳狀態與當下讀值都要是已拔出：插銷剛插回去、狀態還沒更新時也不會點火
  if (!g_liftoffPulled || digitalRead(PIN_LIFTOFF) != LIFTOFF_PULLED) return RES_SAFETY;
  if (!pyroPulse(PV(PYRO_FIRE_MS))) return RES_BUSY;
  event(EV_TEST_FIRE, PV(PYRO_FIRE_MS));
  return RES_OK;
}

void pyroCheck() {   // 每圈：沒有在點火但腳位為 HIGH，或超過時間還沒關閉 → 立刻拉回並報錯
  if (g_pyroOn ? millis() - g_pyroT0 > g_pyroMs + PYRO_LATE_MS : recoveryPinHigh()) {
    pyroOff();
    raiseError(E_PYRO_STUCK);
  }
}
