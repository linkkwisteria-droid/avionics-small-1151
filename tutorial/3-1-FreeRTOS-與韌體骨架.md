3-1. FreeRTOS 與韌體骨架
===
把工作分成三份，存檔的時候感測器照樣在讀。
---

從這一頁開始寫正式的韌體，放在你 repo 的 `firmware/`。麵包板維持第二篇接好的樣子。

做完這一頁，repo 會多出正式韌體的骨架，`config.h` 和 `firmware.ino`。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

**對應的 repo 檔案**：[firmware.ino](../firmware/firmware.ino)、[config.h](../firmware/config.h)、[系統架構](../docs/design/01-architecture.md)

### 目錄
1. 一個迴圈不夠用
2. 先玩兩個 task
3. 1151 的三個 task
4. config.h
5. firmware.ino
6. 做完檢查

---

## 1. 一個迴圈不夠用

翻一下 2-4 的紀錄，寫 SD 卡最久的一次是幾毫秒？那段時間裡 `loop()` 停在那一行，感測器沒有人讀，如果剛好是頂點就錯過了。

FreeRTOS 可以讓好幾個迴圈看起來同時在跑，每一個叫做一個 task。你用的 Arduino 開發環境裡面本來就有它，不用另外裝。

---

## 2. 先玩兩個 task

上傳 `3-1-tasks`，裡面有兩個 task，一個每 10 ms 記一次時間，另一個每次故意卡 200 ms。看 Serial 印出來的間隔，另一個卡住的時候，第一個還是 10 ms。

建立一個 task 長這樣：

```cpp
void flightTask(void*) {
  TickType_t wake = xTaskGetTickCount();
  for (;;) {
    xTaskDelayUntil(&wake, pdMS_TO_TICKS(10));
    // 每 10 ms 做一次的事
  }
}

xTaskCreatePinnedToCore(flightTask, "flight", 8192, nullptr, 5, nullptr, 1);
```

後面那串數字是記憶體 8192 bytes、優先權 5、跑在核心 1（ESP32 有兩個核心，編號 0 和 1）。優先權數字大的先跑，它醒來的時候會把別人插隊。

`xTaskDelayUntil` 跟 `delay` 不一樣，它是從上一次醒來的時間開始算，所以中間做事花了 3 ms，它就只再等 7 ms，週期不會越拖越長。

task 裡面一定要有等待。忘記寫的話它會一直佔著核心，優先權比它低的全部不會動，把兩個 task 的優先權對調、拿掉等待，自己看一次。

兩個 task 要交換資料的時候，用佇列（queue），一個放進去另一個拿出來。兩個都要用同一個東西，例如 SD 卡，用互斥鎖（mutex），拿到鎖的才能用，用完還回去。先知道這兩個就夠了。

***詳細介紹請參考[「Avionic 101」：FreeRTOS 小航電](https://hackmd.io/@linkk-wisteria/freertos_small_avionics)。***那一篇是用舊韌體寫的，有 5 個 task，現在改成 3 個，觀念一樣。

---

## 3. 1151 的三個 task

![三個 task](images/3-1-tasks.png)
圖3-1. 三個 task 與數據的走法

|task|做什麼|優先權|核心|
|-|-|-|-|
|飛行|讀感測器、判斷狀態、開傘|5|1|
|連線|USB、WiFi、指令、燈號|3|0|
|記錄|寫 SD 卡|2|1|

飛行最高，什麼都不能擋到它。記錄最低，數據先放在緩衝裡，等它有空再寫。連線放在另一個核心，因為 WiFi 本來就在核心 0 上面跑。

把這張圖重新畫一次放進 `docs/design/`，畫你自己的版本，之後加東西的時候跟著改。

---

## 4. config.h

腳位全部放在同一個檔案，之後換腳只改這裡。

```cpp=14
#define PIN_I2C_SDA      21   // I2C_SDA      → U2 BMP280、U5 MPU6050
#define PIN_I2C_SCL      22   // I2C_SCL
#define PIN_SPI_SCK      18   // SPI_SCK      → U4 MicroSD（VSPI）
#define PIN_SPI_MISO     19   // SPI_MISO
#define PIN_SPI_MOSI     23   // SPI_MOSI
#define PIN_SD_CS        5    // SPI_CS（strapping pin，開機時內建上拉 = HIGH）
#define PIN_RECOVERY     32   // RECOVERY     → Q2 閘極（R5 下拉）
#define PIN_BUZZER       25   // BUZZER       → BZ1 主動式蜂鳴器
#define PIN_LED_LIFTOFF  27   // LED_LIFTOFF  → R1 → D1 紅
#define PIN_LED_STATUS   13   // LED_STATUS   → R2 → D2 綠
#define PIN_LIFTOFF      26   // HATCH_LIFTOFF ← SW2 離架插銷（內建上拉）
#define PIN_VBAT         33   // VBAT_SENSE   ← R3 / R6 分壓（ADC1_CH5）
```
程式4-1. 摘錄自 [config.h](../firmware/config.h)

對照你的腳位表打一次。裝置名稱改成你自己的，不然發射場上會有好幾台都叫 `avionics-small-1151`。

---

## 5. firmware.ino

```cpp=42
  xTaskCreatePinnedToCore(flightTask, "flight", 8192, nullptr, 5, nullptr, 1);
  xTaskCreatePinnedToCore(loggerTask, "logger", 6144, nullptr, 2, nullptr, 1);
  xTaskCreatePinnedToCore(linkTask, "link", 8192, nullptr, 3, nullptr, 0);
}

void loop() {
  vTaskDelete(nullptr);
}  // 工作全部在上面三個 task
```
程式5-1. 摘錄自 [firmware.ino](../firmware/firmware.ino)

你的第一版只需要 `config.h`、`setup()` 和三個只會印字的 task。`setup()` 的第一件事是 2-7 那幾行，把點火腳設成 LOW，現在就寫上去。

之後每一頁會多一兩個檔案。1151 的檔案會互相呼叫，例如 `core.h` 會用到 WiFi 的函式，可是 WiFi 要到 3-7 才寫。這時候先在 `firmware.ino` 放一個什麼都不做的空函式頂著，寫到那一頁再刪掉。每一頁結束都要能編譯，不要累積到最後才一起編譯。

:::info
待補：每一頁可以直接編譯的版本。各頁列的空函式清單是讀程式整理的，還沒有逐頁編譯過。
:::

---

## 6. 做完檢查

讓記錄 task 每次卡 200 ms，飛行 task 印出來的間隔沒有變長。

### 存進 repo

要存的東西：`firmware/config.h`、`firmware/firmware.ino`，三個 task 的圖放 `docs/design/01-architecture.md`。

```text
feat(firmware): 建立三個 task 的骨架
```

**這頁做完記得 commit 和 push**，步驟在 [1-2 第 10 節](1-2-建立你的-repo.md#10-每頁結束都做一次)，`docs/log.md` 也補幾句。

---
有骨架了，下一頁決定航電跟電腦之間要傳什麼。
---

### 點擊左側側欄選擇章節

2-7. 點火電路與完整原理圖 $\rightarrow$ **3-1. FreeRTOS 與韌體骨架** $\rightarrow$ 3-2. 協定與參數

### 參考資料

|標題|作者|網址或ISBN|
|-|-|-|
|Avionic 101：FreeRTOS 小航電|林冠宏|https://hackmd.io/@linkk-wisteria/freertos_small_avionics|
|FreeRTOS（ESP-IDF）|Espressif|https://docs.espressif.com/projects/esp-idf/en/stable/esp32/api-reference/system/freertos_idf.html|
