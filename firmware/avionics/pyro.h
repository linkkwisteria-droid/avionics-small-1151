// pyro.h — 回收點火（RECOVERY，IO32）。⚠ 安全相關，修改前先讀 docs/design/02-fsm.md §4。
//
// 規則（同 CLAUDE.md）：
//   飛行點火：只在 APOGEE、只決定一次；實體插銷已拔出 且 RECOVERY_ENABLE 才輸出，
//             HIL 也一樣看實體插銷（桌上插著插銷就不會點火）。任一不滿足只寫 RECOVERY_WOULD_FIRE。
//   測試點火：只在 STANDBY；任務密碼＋確認碼（link.h 檢查）＋實體插銷已拔出；不需 RECOVERY_ENABLE。
//   輸出時間到由 esp_timer 硬體計時拉回 LOW，不依賴飛行迴圈。
#pragma once
#include <esp_timer.h>
#include <driver/gpio.h>

esp_timer_handle_t g_pyroTimer;

void pyroOff() {
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  g_pyroOn = false;
}

void pyroTimerCb(void*) { pyroOff(); }

void pyroInit() {   // setup() 第一件事
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  pinMode(PIN_RECOVERY, OUTPUT);
  gpio_set_direction((gpio_num_t)PIN_RECOVERY, GPIO_MODE_INPUT_OUTPUT);  // 可讀回腳位實際電位
  digitalWrite(PIN_RECOVERY, !RECOVERY_ON);
  esp_timer_create_args_t a = {};
  a.callback = pyroTimerCb;
  a.name = "pyro";
  esp_timer_create(&a, &g_pyroTimer);
}

bool recoveryPinHigh() { return digitalRead(PIN_RECOVERY) == RECOVERY_ON; }

bool liftoffPinPulled() {   // 連續 3 次讀到拔出才算（外部 RC 已濾彈跳）
  for (uint8_t i = 0; i < 3; i++) {
    if (digitalRead(PIN_LIFTOFF) != LIFTOFF_PULLED) return false;
    delayMicroseconds(50);
  }
  return true;
}

bool pyroPulse(uint16_t ms) {
  if (g_pyroOn) return false;
  g_pyroOn = true;
  digitalWrite(PIN_RECOVERY, RECOVERY_ON);
  esp_timer_start_once(g_pyroTimer, (uint64_t)ms * 1000);
  return true;
}

// 飛行點火：flight task 在 APOGEE 且延遲到時呼叫；不論結果都只做一次
void pyroFlight() {
  if (g_pyroDone || g_state != STATE_APOGEE) return;
  g_pyroDone = true;
  uint8_t mask = 0;
  if (!liftoffPinPulled()) mask |= 1;
  if (!PV(RECOVERY_ENABLE)) mask |= 2;
  if (mask) { event(EV_RECOVERY_WOULD_FIRE, mask); return; }
  pyroPulse(PV(PYRO_FIRE_MS));
  event(EV_RECOVERY_FIRE, PV(PYRO_FIRE_MS));
}

// 測試點火：link task 在權限與確認碼通過後呼叫
uint8_t pyroTest() {
  if (g_state != STATE_STANDBY) return RES_BAD_STATE;
  if (!liftoffPinPulled()) return RES_SAFETY;
  if (!pyroPulse(PV(PYRO_FIRE_MS))) return RES_BUSY;
  event(EV_TEST_FIRE, PV(PYRO_FIRE_MS));
  return RES_OK;
}

void pyroCheck() {   // 每圈：沒有在點火但腳位為 HIGH → 立刻拉回並報錯
  if (!g_pyroOn && recoveryPinHigh()) {
    pyroOff();
    raiseError(E_PYRO_STUCK);
  }
}
