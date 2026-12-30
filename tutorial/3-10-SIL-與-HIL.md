3-10. SIL 與 HIL
===
先在電腦上飛，再讓真的板子以為自己在飛。
---

爬樓梯可以測狀態會不會換，可是沒有 7 g，也沒有 44 公尺。這一頁把 1-3 的模擬餵給航電。

做完這一頁，repo 會多出 SIL 和 HIL 的任務紀錄。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

**對應的 repo 檔案**：[sil.py](../ground-station/sil.py)、[hil.py](../ground-station/hil.py)、[openrocket.py](../ground-station/openrocket.py)、[simulation/](../simulation/README.md)、[HIL 操作](../docs/manual.md#6-hil--sil-模擬)

### 目錄
1. 兩種
2. 把模擬變成感測器的數字
3. 叫 AI 把狀態機搬到 Python
4. SIL 飛三次
5. HIL 飛兩次
6. 兩邊比一比
7. 測不到的
8. 做完檢查

---

## 1. 兩種

![SIL 和 HIL](images/3-10-sil-hil.png)
圖1-1. 輸入一樣，差在誰在算

SIL（Software-in-the-Loop）是把狀態機用 Python 再寫一次，全部在電腦上跑，很快，壞了也沒關係。

HIL（Hardware-in-the-Loop）是真的航電、真的韌體，只有感測器的數字是電腦送的。

---

## 2. 把模擬變成感測器的數字

OpenRocket 給的是高度幾公尺、加速度幾 m/s²，感測器給的是一堆整數，中間要換：高度換成氣壓，加速度換成 g 再乘 2048，再加上雜訊和零點誤差，不然會太完美。

把 1-3 自己的模擬匯出成 CSV，照 [simulation/README.md](../simulation/README.md) 說的勾選欄位，再執行：

```powershell
python ground-station/openrocket.py simulation/你的火箭/openrocket/你的火箭.csv --plot
```

會在 `sensor/` 多一個檔案，`plot/` 多一張圖，看一下頂點的時間和高度跟 OpenRocket 一不一樣。

---

## 3. 叫 AI 把狀態機搬到 Python

把 C++ 搬成 Python 可以叫 AI 做，但是要跟它說不能順便「改進」。

```text
附上 fsm.h 和 protocol.yaml。請把 fsmStep、navImu、navBaro、baroMedian、held、
backupTimer、pyroFlight 移植成 Python 的一個 class。
限制：
- 逐行對照，每個狀態用同樣的條件和同樣的順序，不要簡化也不要加判斷。
- 門檻一律從參數表拿，不要把數字寫死。
- 不要做點火的硬體輸出，只記錄事件。
- 注意整數除法、單位（mg、cm、cm/s、ms）和濾波係數要除以 256。
最後列一張表：C++ 第幾行對應 Python 第幾行，還有你覺得兩邊可能不一樣的地方。
```

拿到之後先不要相信它。把 3-5 `3-5-fsm-table` 的那幾組數字也餵給它，每一組換到的狀態都要一樣。

頂點那段兩邊放在一起看：

```python=299
        elif st == ST["COAST"]:
            if not self.backup(now) and now - self.t_boost >= pv("APOGEE_LOCKOUT_MS") and \
                    self.held(drop > pv("APOGEE_DROP_CM"), now, pv("APOGEE_HOLD_MS")):
                self.set_state(ST["APOGEE"])
```
程式3-1. 摘錄自 [sil.py](../ground-station/sil.py)，跟 3-5 的程式5-1 比較

不想自己做可以直接用 1151 的 `sil.py`，但是還是要會對照。以後改 `fsm.h`，`sil.py` 一定要跟著改，不然 SIL 測的就是舊的邏輯。

---

## 4. SIL 飛三次

啟動地面站，不用接航電。建立任務選 SIL，模擬選你的火箭，參數來源選「OpenRocket 匯入並計算」：

![建立任務](../docs/images/ground-station/mission-new.png)
圖4-1. 建立 SIL 任務

ARM，倒數 3 秒就起飛。飛的時候看左下角的任務剖面，狀態會一個一個往右走：

![飛行中](../docs/images/ground-station/fcr-flight.png)
圖4-2. 飛到 COAST，引擎燒完還在往上

![落地](../docs/images/ground-station/fcr-landed.png)
圖4-3. 落地。`RECOVERY_ENABLE` 沒開，所以右上角是 `RECOVERY_WOULD_FIRE`

「點火」燈這時候是黃色，意思是到了頂點，但是沒有輸出。真的有輸出的話會亮紅色，事件是 `RECOVERY_FIRE`。

飛完按 END 存檔，再看回放。

1151 用 OpenRocket 帶入的參數飛出來是這樣：

![SIL 飛行](images/3-10-sil-plot.png)
圖4-4. SIL 的高度和加速度（模擬，不是實際飛行）

然後改參數再飛。這是我們改幾個參數的結果，模擬真正的頂點在 3.39 秒：

|參數|幾秒判斷到頂點|
|-|-|
|預設|4.03|
|`BARO_FILTER_ALPHA` 51 → 10|4.22|
|`APOGEE_DROP_CM` 100 → 300|4.40|
|備援計時器改成起飛後 2 秒|2.14|

表 4-1. 從模擬的點火開始算，前三種各飛三次以上，同一種每次差不到 0.05 秒；備援計時器飛一次

最後一個要特別看，2.14 秒的時候火箭還在往上衝，傘就開了。所以換了推進器一定要重新算這個時間。

你自己的火箭也做一張這樣的表。

---

## 5. HIL 飛兩次

:::danger
HIL **不看插銷**，只看 `RECOVERY_ENABLE`。因為板子在桌上，插銷有沒有拔沒有意義。所以打開 `RECOVERY_ENABLE` 的話，到頂點就一定會輸出。**HIL 不接真的 e-match**，J1 空著或接模擬的就好，全部通過了也一樣。

真的 e-match 只有測試點火（4-7）和實際發射（5-1）才會用到，條件寫在那兩頁。
:::

航電用 USB 接電腦，建立任務選 HIL，選同一個模擬。

第一次 `RECOVERY_ENABLE` 關著，頂點只能看到 `RECOVERY_WOULD_FIRE`，後面的數字是 2，模擬 e-match 不亮。

第二次打開它，頂點要亮 1 秒，事件是 `RECOVERY_FIRE`。做完馬上關掉。

:::info
待補：1151 較早的韌體做過 HIL，結果正常，但是沒有留下紀錄檔。最新的韌體還沒做過 HIL，只跑過 SIL。做完之後把實際的時間、SIL 和 HIL 的差別、遇到的問題補在這裡。你做的時候記得存檔。
:::

---

## 6. 兩邊比一比

|事件|SIL|HIL|差|
|-|-|-|-|
|起飛||||
|燃燒結束||||
|頂點||||
|落地||||

順序要一樣，時間差一點點是正常的，Python 的迴圈跑得比較慢，HIL 還有 USB 傳送的時間。差很多就是有一邊寫錯了，先找第一個不一樣的地方，後面的通常是被它帶歪的。

---

## 7. 測不到的

HIL 過了只代表程式的判斷是對的。感測器在震動下準不準、線會不會掉、電池點火的時候夠不夠力、傘會不會卡住，這些都沒測到。這些留到 4-7。

:::info
待補：其他航電的實際飛行數據，拿來餵給 SIL 看看。會寫明不是 1151 的數據。
:::

---

## 8. 做完檢查

- `data/sil/` 三個任務、`data/hil/` 兩個任務。
- SIL 和 HIL 的狀態順序一樣，差別說得出原因。
- `RECOVERY_ENABLE` 已經關掉。
- 韌體到這裡先不要再改了，第四篇做硬體用的就是這一版。

### 存進 repo

要存的東西：`ground-station/sil.py`、`ground-station/hil.py`，`simulation/<你的火箭>/` 的 `sensor/` 和 `plot/`，`data/sil/` 和 `data/hil/` 的任務，比較的表放 `docs/VERIFICATION.md`。

```text
test: 完成 SIL 三次、HIL 兩次
```

**這頁做完記得 commit 和 push**，步驟在 [1-2 第 10 節](1-2-建立你的-repo.md#10-每頁結束都做一次)，`docs/log.md` 也補幾句。

HIL 還沒做就寫「HIL 未測」，不要用 SIL 的結果代替。

---
程式都測完了，下一篇把麵包板變成一塊真的能裝進火箭的板子。
---

### 點擊左側側欄選擇章節

3-9. 地面站 $\rightarrow$ **3-10. SIL 與 HIL** $\rightarrow$ 4-1. 整體設計

### 參考資料

|標題|作者|網址或ISBN|
|-|-|-|
|OpenRocket|OpenRocket|https://openrocket.info/|
