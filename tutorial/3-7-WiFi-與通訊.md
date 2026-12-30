3-7. WiFi 與通訊
===
先用手機看感測器，再做出正式的連線和指令。
---

火箭裝好之後 USB 插不進去，在發射場只能靠 WiFi。

做完這一頁，repo 會多出 `link.h` 和 `wifi_link.h`，韌體的檔案到這裡就齊了。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

**對應的 repo 檔案**：[wifi_link.h](../firmware/wifi_link.h)、[link.h](../firmware/link.h)、[協定設計](../docs/design/04-protocol.md)、[終端機指令](../docs/design/08-terminal.md)

### 目錄
1. 用手機看
2. WebSocket
3. 一個指令怎麼走
4. 什麼時候開 WiFi
5. 送檔案
6. 密碼
7. 編譯和燒錄
8. 接上地面站
9. 把前面的測完
10. 做完檢查

---

## 1. 用手機看

ESP32 可以自己當熱點，不需要旁邊有網路。上傳 `3-7-phone`，手機的 WiFi 會多一個 `avionics-practice`，沒有密碼，連上去，用瀏覽器打開 `http://192.168.4.1`。

手機說這個網路沒有辦法上網，選「保持連線」。

你會看到加速度和高度，還有一個按鈕可以開關 LED。手機問 `/`，ESP32 就給它網頁，問 `/data` 就給它數字：

```cpp
server.on("/", []() { server.send(200, "text/html", PAGE); });
server.on("/data", []() { server.send(200, "application/json", readings()); });
```

`PAGE` 是一段 HTML，改一下裡面的字和顏色再上傳，看有沒有變。

手機跟 ESP32 分別拿到走廊兩端，看多遠會斷。

**手機網頁上不要放點火的按鈕。** 這支只是練習，不會放進正式韌體。

---

## 2. WebSocket

剛剛的網頁每半秒問一次「現在多少」。每次問都要重新連線，慢而且浪費。

WebSocket 是連上之後就不掛斷，有新的數據直接推過去，兩邊隨時都能說話。正式的 `wifi_link.h` 用這個，推的內容就是 3-2 的封包。

飛行 task 呼叫 `emit()`，最後會走到這裡：

```cpp=32
void wsPush(const uint8_t* f, size_t n, uint8_t dest, uint8_t client) {
  uint8_t item[FRAME_MAX + 1];
  item[0] = client ? client : 0x80;
  memcpy(item + 1, f, n);
  xRingbufferSend(g_wsRing, item, n + 1, 0);   // 滿了就丟（遙測只保留最新值）
}
```
程式2-1. 摘錄自 [wifi_link.h](../firmware/wifi_link.h)

它只是把東西丟進佇列就走了，最後那個 `0` 的意思是滿了也不等。真的送出去是連線 task 的事，所以手機走遠、訊號很爛，飛行 task 完全不知道。

WiFi 掉了幾筆沒關係，完整的在 SD 卡裡。

WiFi 只服務一台電腦，第二台會被拒絕，才不會兩個人同時下指令。

`wifi_link.h` 有 260 行，大部分是 WebSocket 的細節，看 repo 就好，不用自己從頭寫。

---

## 3. 一個指令怎麼走

以 ARM 來說：

1. 電腦包一個封包，裡面有指令編號、密碼和一個流水號。
2. USB 或 WiFi 收到，都交給同一個 `handleCmd()`。
3. 檢查，都過了才做。
4. 回一個 ACK（收到了的意思），帶著同一個流水號和結果。

檢查的順序是有沒有這個指令、現在的狀態能不能用、密碼對不對，最後才是這個指令自己的條件：

```cpp=237
    case CMD_ARM:   // 實測模式需感測器正常；任務檔必須開著（飛行數據一定要記錄）
      if (!g_logOpen) res = RES_NO_SD;
      else if (g_mode == MODE_LIVE && (!g_imuOk || !g_baroOk)) res = RES_BAD_STATE;
      else if (!pyroReady()) res = RES_SAFETY;   // 點火計時器無法使用：到頂點也不會點火，不能發射
      else if (g_mission.purpose == PURPOSE_FLIGHT && !PV(BACKUP_TIMER_ENABLE)) res = RES_SAFETY;   // 實際飛行一定要開備援計時器：氣壓計故障時只能靠它點火
      else requestState(REQ_ARM);
      break;
```
程式3-1. 摘錄自 [link.h](../firmware/link.h)

最後一行是「請求」，不是直接改狀態。狀態只有飛行 task 可以改，它收到請求會自己再檢查一次。兩個 task 都能改的話，可能會在很奇怪的時間點換過去。

每個指令都一定要有回答，拒絕也要說為什麼。不然在發射場按了沒反應，你不知道是沒送到還是被拒絕。

哪個指令在什麼狀態能用、要不要密碼，都寫在 `protocol.yaml`，所以 `handleCmd` 不用每個都寫一次。

---

## 4. 什麼時候開 WiFi

電腦用 USB 連著的時候，每秒會送一次心跳。航電收到就把 WiFi 關掉，省電，也不會兩條線同時有人在控制。心跳停了 3 秒，WiFi 又會打開。

所以拔掉 USB，等一下，電腦就能從 WiFi 連上。

---

## 5. 送檔案

任務檔從 WiFi 或 USB 都能拿。一段最多 240 bytes，一直送到長度是 0 就是結束。中途斷掉的話，電腦說「我從第幾個 byte 開始要」，就能接下去，不用重來。

---

## 6. 密碼

`config.h` 裡面 1151 的 WiFi 密碼是 `12345678`，你的要換掉，至少 8 個字。repo 是公開的，大家都看得到這個檔案，所以不要用你平常在用的密碼。

---

## 7. 編譯和燒錄

韌體的檔案到這裡都有了，現在才第一次編譯。

:::danger
第一次燒錄的時候**點火輸出（J1）不接**，電池也先不接，只用 USB。真的 e-match 這一篇都不會用到。
:::

1. 檔案對一次，`firmware/` 裡的 `.h` 要跟 1151 的一樣多，`firmware.ino` 的 `#include` 順序也要一樣。
2. Arduino IDE 打開 `firmware.ino`，按 Verify。
3. 一次寫這麼多，有錯是正常的。**從第一個紅字開始看**，後面的常常是被它帶出來的，改完一個就再按一次。
4. 找不到原因就打開 1151 的同一個檔案，跟你的放在一起比。
5. 編譯過了再上傳。綠燈慢閃就是有在跑。
6. 用電表量 P32 對 GND，要是 0 V。按 EN 再看一次，還是 0 V。

---

## 8. 接上地面站

地面站 3-9 才會做，這裡先用 1151 的：

```powershell
pip install pyserial
```
```powershell
python ground-station/start.py
```

進飛行控制室，插著 USB，它會自己找到你的航電。找不到的話看一下 Serial Monitor 是不是還開著。

在你的航電上走一遍：建立任務（類型選「實際測試」）、ARM、NO-GO。每個都試一次故意做錯的，例如密碼打錯、待射的時候改參數，看它回答什麼。

然後拔掉 USB，把 Mini560 的 OUT+ 接回開發板的 5V 改用電池，電腦連上航電的 WiFi，再做一次。要插回 USB 之前記得先拔掉 OUT+ 那條。

---

## 9. 把前面的測完

前面幾頁沒辦法測的，現在照順序做。有一項不對就先修好，不要往下做。

|順序|做什麼|要看到|
|-|-|-|
|1|改一個參數，斷電再開|還是新的值|
|2|拔氣壓計的 VCC 再插回去，IMU 也做一次|出現錯誤碼，另一個照常，插回去自己恢復|
|3|[3-4 第 7 節](3-4-記錄與任務.md#7-之後怎麼測)，重置和拔 SD 卡|同一個檔案接著寫，時間往上|
|4|[3-5 第 8 節](3-5-狀態機.md#8-之後拿去爬樓梯)，爬樓梯|狀態只往前走|
|5|[3-6 第 6 節](3-6-開傘.md#6-之後怎麼測)，點火|兩張表都跟預期一樣|

前四項 J1 都不接。第五項才接**模擬 e-match**，接之前先確認前面改過的參數都改回來了。

用 `read_records.py` 讀 USB 的時候要先關掉地面站，同一個 COM 埠一次只能給一個程式用。

---

## 10. 做完檢查

- 正式韌體編譯得過，開機的時候 P32 是 0 V。
- 第 9 節五項都過了，改過的參數都改回來，`RECOVERY_ENABLE` 關著。
- 手機或電腦走遠斷線的時候，SD 裡的數據間隔沒有變。
- 錯誤的操作都有拒絕的理由。

:::info
寫一篇 avionic 101 講 WiFi、HTTP 與 WebSocket。
:::

### 存進 repo

要存的東西：`firmware/link.h`、`firmware/wifi_link.h`、編譯的時候改過的檔案、`firmware/examples/3-7-phone/`。測試錄的 `.bin` 放 `data/test/`，3-6 的兩張表填進 `docs/VERIFICATION.md`，寫上日期，還沒測的寫「未測」。先看一次 `config.h`，WiFi 密碼會跟著公開。

```text
feat(firmware): 加入 USB 與 WiFi 連線，整份韌體編譯通過
```

**這頁做完記得 commit 和 push**，步驟在 [1-2 第 10 節](1-2-建立你的-repo.md#10-每頁結束都做一次)，`docs/log.md` 也補幾句。

---
連得上了，下一頁來把它弄壞。
---

### 點擊左側側欄選擇章節

3-6. 開傘 $\rightarrow$ **3-7. WiFi 與通訊** $\rightarrow$ 3-8. 故障與重開機

### 參考資料

|標題|作者|網址或ISBN|
|-|-|-|
|RFC 6455：The WebSocket Protocol|IETF|https://www.rfc-editor.org/rfc/rfc6455|
|Arduino-ESP32 WiFi API|Espressif|https://docs.espressif.com/projects/arduino-esp32/en/latest/api/wifi.html|
