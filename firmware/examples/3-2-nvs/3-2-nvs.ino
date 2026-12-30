// 3-2 NVS：把開機次數存起來，斷電也不會消失。
// 接線：只要 USB
// 預期：每按一次 EN，或拔掉 USB 再插回來，次數加 1
#include <Preferences.h>

void setup() {
  Serial.begin(115200);
  Preferences nvs;
  nvs.begin("practice", false);              // 開一個叫 practice 的區域，false = 可以寫
  uint32_t boots = nvs.getUInt("boots", 0) + 1;   // 沒存過就從 0 開始
  nvs.putUInt("boots", boots);
  nvs.end();
  Serial.printf("第 %lu 次開機\n", (unsigned long)boots);
}

void loop() {}
