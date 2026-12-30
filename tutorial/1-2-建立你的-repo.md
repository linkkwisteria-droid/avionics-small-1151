1-2. 建立你的 repo
===
開一個空的專案，之後三十頁做的東西全部放進去。
---

Git 是一個好東西，會把你每次改的內容存起來，改壞了可以拿回以前的版本。這一頁先把它裝好，再開一個跟 1151 一樣的 repo。

做完這一頁，你會有一個自己的 repo，裡面有九個資料夾和 README。後面每一頁都是往裡面加東西。

---

:::info
首頁（Homepage）：[Small Avionics 1151](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
:::

**對應的 repo 檔案**：[README 格式](../docs/README.md#2-readme-格式)、[首頁 README](../README.md)

### 目錄
1. 安裝 Git 和註冊 GitHub
2. 開一個空的 repo
3. 存檔、上傳、救回來
4. 不要上傳的東西
5. 寫 README
6. 哪些事要寫下來
7. 同一件事只寫一個地方
8. 數據怎麼放
9. 工程師的習慣
10. 每頁結束都做一次
11. 做完檢查

---

## 1. 安裝 Git 和註冊 GitHub

Git 裝在你的電腦裡，負責記錄每次改了什麼。GitHub 是網站，把這些紀錄放到網路上，別人才看得到，電腦壞掉也還有一份。

打開 PowerShell，輸入：

```powershell
winget install --id Git.Git -e --source winget
```

裝完把 PowerShell 關掉重開，輸入 `git --version`，有跑出版本就是好了。winget 不能用的話就去 [git-scm.com](https://git-scm.com/install/windows) 下載安裝檔，選項看不懂就用預設的。

然後去 [GitHub](https://github.com/) 註冊帳號，再告訴 Git 你是誰：

```powershell
git config --global user.name "你的名字"
```
```powershell
git config --global user.email "你的信箱"
```

這個信箱會寫進每一次的紀錄，repo 公開的話所有人都看得到。不想公開就去 GitHub 的 Settings → Emails，勾選隱藏信箱，用它給你的那個 `noreply` 信箱。

---

## 2. 開一個空的 repo

在 GitHub 右上角按 `+` → New repository。名稱用小寫和連字號，例如 `avionics-small-1152`，選 Public，勾選 Add a README file，然後建立。

回到電腦，先 `cd` 到你要放專案的資料夾，再把它抓下來：

```powershell
git clone https://github.com/你的帳號/avionics-small-1152.git
```

不要放在 OneDrive 或 Google Drive 會自動同步的資料夾裡，兩邊會同時去動 Git 的檔案。

接著建立跟 1151 一樣的資料夾：

```text
avionics-small-1152
├─bom             # 材料與工具
├─electronics     # 電路
├─firmware        # 韌體
├─ground-station  # 地面站
├─simulation      # 飛行模擬
├─params          # 航電設定
├─data            # 測試與飛行的數據
├─bay             # 航電艙
├─docs            # 文件
└─README.md
```

Git 不會記錄空的資料夾，直接上傳的話 GitHub 上什麼都沒有。在每個資料夾裡放一個 `README.md`，寫一句話說這裡要放什麼。

---

## 3. 存檔、上傳、救回來

先在最外層的 `README.md` 裡隨便加一行，然後：

```powershell
git status
```

它會列出哪些檔案是新的、哪些被改過。確認沒有不該傳的東西，就全部加進來（只要加一個檔案的話，把點換成檔名）：

```powershell
git add .
```

存成一個版本，後面的訊息寫這次做了什麼：

```powershell
git commit -m "docs: add folders and README"
```

上傳到 GitHub：

```powershell
git push
```

第一次會跳出視窗叫你登入。重新整理 GitHub 的網頁，剛剛那行字就在上面了。

`commit` 只存在你的電腦，`push` 之後才會上傳。換一台電腦找不到檔案的話，先想想是不是忘記 push。

訊息不能亂寫，不要寫「更新」或「111」，之後要找某個版本會找不到。寫這次改了什麼，中文也可以。

### 3-1. 故意弄壞

打開 `README.md`，把裡面全部刪光，存檔。然後：

```powershell
git restore README.md
```

再打開來看，內容就回來了。`restore` 是回到上一次 commit 的樣子，**還沒 commit 的東西會真的不見**，下指令之前先用 `git diff` 看一下改了什麼。

想看以前的版本用 `git log --oneline`，每一行前面那串英數字就是版本的編號。要把某個檔案拿回那個時候的樣子：

```powershell
git restore --source=編號 README.md
```

其他指令和 Git 怎麼運作的這裡不贅述，可以看[30 天精通 Git 版本控管](https://github.com/doggy8088/Learn-Git-in-30-days/blob/master/zh-tw/README.md)。branch 和 PR 到 5-2 才會用到。

---

## 4. 不要上傳的東西

在最外層建一個叫 `.gitignore` 的檔案，前面有一個點，寫在裡面的檔案 Git 就會當作沒看到：

```text
# KiCad
*-backups/
*.kicad_prl
~*.lck

# Python
__pycache__/

# 系統
Thumbs.db
.DS_Store
```

這些是軟體自己產生的，不用傳。

密碼和 token 也不要傳。如果不小心 push 上去了，刪掉檔案再 commit 是沒有用的，舊的版本裡還找得到，要直接去把那組密碼換掉。

---

## 5. 寫 README

README 是別人打開 repo 第一個看到的東西。用 Markdown 寫，語法很少：`#` 是標題，`-` 是條列，`[文字](網址)` 是連結，`![說明](圖片路徑)` 是圖片，表格用 `|` 隔開。

先寫這幾件事：

```markdown
# avionics-small-1152

115-2 小火箭航電，記錄飛行數據並在頂點開傘。

## 目前狀態
2027-01-05：只有空的資料夾。

## 資料夾
- firmware/：燒進 ESP32 的程式
- electronics/：KiCad 電路圖
```

「目前狀態」要寫日期。沒測過就寫沒測過，不要寫完成。

1151 每個資料夾的 README 都用一樣的順序：標題、Overview、Links、Contents，再來才是內容。格式寫在 [docs/README.md](../docs/README.md#2-readme-格式)，可以直接拿去用。

---

## 6. 哪些事要寫下來

做決定的時候寫下選了什麼、為什麼選它，放在 `docs/design/` 裡面。例如 1151 的韌體只認得 BMP280，買成 BME280 就不能用，這種事看電路圖是看不出來的。1151 的決定都整理在[這裡](../docs/design/README.md#3-decisions-summary)。

另外開一個 `docs/log.md` 當工作紀錄，每次做完寫幾句，格式像這樣：

```markdown
## 2027-01-05
- 建立 repo，練習 restore。
- 卡住：push 的時候一直叫我登入，換成用瀏覽器登入就好了。
- 下次：裝 OpenRocket。
```

卡住的地方和怎麼解決的一定要寫。

---

## 7. 同一件事只寫一個地方

假設紅色 LED 接在 27 腳。你在電路圖寫了一次，程式開頭寫了一次，README 又寫了一次。後來改到 14 腳，電路圖和程式都改了，README 忘記改，然後有人照著 README 去接線。

所以腳位選一個地方寫就好，其他地方放連結。1151 的程式裡腳位全部寫在 [config.h](../firmware/config.h)，其他程式都從那裡拿。

---

## 8. 數據怎麼放

之後會有很多測試的數據，先把規則定好：

- 原始檔不要改。要刪掉怪怪的點、要換單位，都另外存一份新的。
- 檔名放日期，例如 `2027-01-05-bmp280-stairs.csv`。不要叫 `test2_final_新.csv`。
- 旁邊寫怎麼量的：哪一塊板子、哪一版程式、多久取樣一次、當時在做什麼。

練習一下，把這幾個檔名改成一個月後還看得懂的樣子：

```text
data.csv
data(1).csv
data最新.csv
爬樓梯.csv
```

不知道內容是什麼的就寫「不知道」，不要用猜的。

---

## 9. 工程師的習慣

接線之前先打開規格書看腳位和電壓，網路上找到的圖有可能是另一個版本的模組。

一次做一小步，感測器讀得到了再去寫 SD 卡，兩個都會動了再合在一起。不要全部寫完才第一次上傳，到時候會不知道錯在哪裡。設計的時候也順便想一下，這條線如果斷掉、這顆感測器如果壞掉會怎樣，第三篇的開傘會用到。

卡住超過一個小時就先休息，或是找人問。問的時候附上你做了什麼、看到什麼、試過什麼，錯誤訊息整段複製，不要只說「不會動」。

---

## 10. 每頁結束都做一次

之後每一頁做完都要存，動作都一樣：

1. 在 `docs/log.md` 補幾句，今天做了什麼、卡在哪裡。
2. `git status`，看有沒有不該傳的檔案。
3. `git add .`
4. `git commit -m "這次做了什麼"`
5. `git push`
6. 打開 GitHub 重新整理，看到剛剛的訊息才算存好。

每一頁最後會給一行訊息當範例。前面的英文是分類，`feat` 是加了新東西，`fix` 是修好壞掉的，`docs` 是文件，`test` 是測試紀錄。

**沒過就寫沒過。** 東西壞掉也可以 commit，訊息寫「未通過」或「未測」就好。沒測過卻寫測過，之後別人會照著你寫的去接 e-match。

### 10-1. 忘記 commit

想起來的時候補就好，東西還在你的電腦裡。已經混了好幾頁的話，一次只 `git add` 一頁的檔案，分成幾次 commit。

### 10-2. push 被拒絕

看到 `rejected`，是因為 GitHub 上有你電腦沒有的東西，通常是在網頁上改過，或是用另一台電腦傳過。先確定自己的都 commit 了，再執行：

```powershell
git pull --rebase
```
```powershell
git push
```

出現 `CONFLICT` 的話就是兩邊改到同一行，先執行 `git rebase --abort` 回到剛剛的樣子，找會的人一起看，5-2 會教怎麼處理。不要照網路上的用 `git push --force`，會把 GitHub 上的蓋掉。

---

## 11. 做完檢查

請一個朋友打開你的 GitHub 網址，要看得到 README 和九個資料夾。如果他看到 404，就是 repo 設成 Private 了，或是網址貼錯。

然後確認你真的有把檔案弄壞再救回來過，還有 `docs/log.md` 有第一篇。

### 存進 repo

要存的東西：九個資料夾的 `README.md`、最外層的 `README.md`、`.gitignore` 和 `docs/log.md`。

```text
docs: 寫好 README，加入 .gitignore 與工作紀錄
```

把第 10 節的步驟從頭做一次，朋友看得到才算好。

---
專案開好了，下一頁來讓火箭先在電腦裡飛一次！
---

### 點擊左側側欄選擇章節

1-1. 你收到一個任務 $\rightarrow$ **1-2. 建立你的 repo** $\rightarrow$ 1-3. 火箭怎麼飛

### 參考資料

|標題|作者|網址或ISBN|
|-|-|-|
|30 天精通 Git 版本控管|doggy8088|https://github.com/doggy8088/Learn-Git-in-30-days|
|Git 官方文件|git-scm|https://git-scm.com/docs|
