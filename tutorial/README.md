# avionics-small-1151/tutorial

## Overview
從 0 基礎開始的航電教學，內容來自 [HackMD 教學書](https://hackmd.io/@linkk-wisteria/small-avionics-1151)，本資料夾是它的備份，方便離線閱讀、和程式一起保存版本。

**Notes**
- **教學正在重新撰寫**：新架構（5 篇 32 頁）見 [SYLLABUS.md](SYLLABUS.md)。原本的章節與圖片已移到 `old/`，內容是舊版，腳位與點火電路請勿照做。
- **放上 HackMD 之前以這裡為準，放上之後以 HackMD 為準**：之後要改內容請到 HackMD 改，再同步回來；直接改這裡的章節檔，下次同步會被覆蓋。
- 兩支程式都只用 Python 標準函式庫：
  ```powershell
  python tutorial/publish.py --upload
  ```
  repo → HackMD。把相對路徑換成網址再上傳，所以要先把 repo push 到 GitHub。需要 HackMD 的 API token（執行時輸入，不會存檔）。最後會印出書的目錄，貼到書的那篇筆記。筆記代碼記在 `hackmd.json`（第一次上傳後產生，要 commit）；中斷了再執行一次會接著做，在 HackMD 上改過的筆記不會被覆蓋。不加參數只檢查連結；`--out 資料夾` 輸出檔案，自己貼。
  ```powershell
  python tutorial/sync.py
  ```
  HackMD → repo。不需要 token，但是書必須公開；加 `--check` 只列出差異。書的目錄還是舊版時不會執行。
- 章節檔名為 `章-序號-標題.md`，由書的目錄產生，所以目錄裡的標題要保留「1-1」這種編號；書中刪除或改名的章節，同步時也會跟著刪除或改名。
- HackMD 專用語法（`:::info` 等）在 GitHub 上會顯示成純文字，建議直接在 HackMD 閱讀。
- 圖片在同步時下載到 `images/`。新初稿自己畫的圖也在這裡，檔名用頁碼開頭；要改圖請改 `.svg`，再重新輸出同名的 `.png`。

## Links
- [課綱](SYLLABUS.md)：每頁教什麼、做出什麼、花多久
- [HackMD 教學書](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
- [使用手冊](../docs/manual.md)：公版航電怎麼操作
- [設計規格](../docs/design/README.md)：為什麼這樣設計

## Contents
1. [Chapters](#1-chapters)

---

## 1. Chapters
新版初稿（還沒放上 HackMD）：

| 頁 | 狀態 |
| :--- | :--- |
| [0 封面與大綱](0-0-小火箭航電教學.md) | 初稿，有待補 |
| [1-1 你收到一個任務](1-1-你收到一個任務.md) | 初稿，有待補 |
| [1-2 建立你的 repo](1-2-建立你的-repo.md) | 初稿 |
| [1-3 火箭怎麼飛](1-3-火箭怎麼飛.md) | 初稿，有待補 |
| [1-4 怎麼開傘、怎麼組裝](1-4-怎麼開傘、怎麼組裝.md) | 初稿，有待補 |
| [1-5 需求、方塊圖與 BOM](1-5-需求、方塊圖與-BOM.md) | 初稿 |
| [1-6 準備工具與軟體](1-6-準備工具與軟體.md) | 初稿，有待補 |
| [2-1 微控制器與麵包板](2-1-微控制器與麵包板.md) | 初稿，有待補 |
| [2-2 感測器與 I2C](2-2-感測器與-I2C.md) | 初稿 |
| [2-3 姿態、軌跡與誤差](2-3-姿態、軌跡與誤差.md) | 初稿，有待補 |
| [2-4 資料處理、濾波與儲存](2-4-資料處理、濾波與儲存.md) | 初稿 |
| [2-5 鋰電池與電壓量測](2-5-鋰電池與電壓量測.md) | 初稿，有待補 |
| [2-6 降壓、供電與充電](2-6-降壓、供電與充電.md) | 初稿 |
| [2-7 點火電路與完整原理圖](2-7-點火電路與完整原理圖.md) | 初稿 |
| [3-1 FreeRTOS 與韌體骨架](3-1-FreeRTOS-與韌體骨架.md) | 初稿，有待補 |
| [3-2 協定與參數](3-2-協定與參數.md) | 初稿 |
| [3-3 感測與指示](3-3-感測與指示.md) | 初稿 |
| [3-4 記錄與任務](3-4-記錄與任務.md) | 初稿 |
| [3-5 狀態機](3-5-狀態機.md) | 初稿 |
| [3-6 開傘](3-6-開傘.md) | 初稿 |
| [3-7 WiFi 與通訊](3-7-WiFi-與通訊.md) | 初稿 |
| [3-8 故障與重開機](3-8-故障與重開機.md) | 初稿 |
| [3-9 地面站](3-9-地面站.md) | 初稿 |
| [3-10 SIL 與 HIL](3-10-SIL-與-HIL.md) | 初稿，有待補 |
| [4-1 整體設計](4-1-整體設計.md) | 初稿，有待補 |
| [4-2 封裝與 3D 模型](4-2-封裝與-3D-模型.md) | 初稿，有待補 |
| [4-3 洞洞板佈線](4-3-洞洞板佈線.md) | 初稿，有待補 |
| [4-4 切板與練習焊接](4-4-切板與練習焊接.md) | 初稿，有待補 |
| [4-5 焊接與上電檢查](4-5-焊接與上電檢查.md) | 初稿，有待補 |
| [4-6 完成航電艙](4-6-完成航電艙.md) | 初稿，有待補 |
| [4-7 組裝與整機測試](4-7-組裝與整機測試.md) | 初稿，有待補 |
| [5-1 發射](5-1-發射.md) | 初稿，有待補 |
| [5-2 看數據並改進](5-2-看數據並改進.md) | 初稿，有待補 |

教學專用的小工具在 [tools/](tools/)；小程式在 [firmware/examples/](../firmware/examples/)。

舊版章節：

<!-- toc -->
| 章 | 筆記 | HackMD |
| :--- | :--- | :--- |
| 首頁 | [Small Avionics 1151](old/0-0-Small-Avionics-1151.md) | [開啟](https://hackmd.io/OezEj7JjQD62Q5Z6u7vOaw) |
| 準備 | [準備](old/1-0-%E6%BA%96%E5%82%99.md) | [開啟](https://hackmd.io/p2RcHRtqSHeqjdYWvnESxw) |
|  | [火箭航電概論](old/1-1-%E7%81%AB%E7%AE%AD%E8%88%AA%E9%9B%BB%E6%A6%82%E8%AB%96.md) | [開啟](https://hackmd.io/kVmUzCfgQJmw9tdANKc7Mg) |
|  | [安裝軟體](old/1-2-%E5%AE%89%E8%A3%9D%E8%BB%9F%E9%AB%94.md) | [開啟](https://hackmd.io/rIzyjToZQWSwT187c9izEw) |
|  | [準備工具](old/1-3-%E6%BA%96%E5%82%99%E5%B7%A5%E5%85%B7.md) | [開啟](https://hackmd.io/tfntTvSXQ3K7Yo88ZedeSA) |
|  | [系統工程](old/1-4-%E7%B3%BB%E7%B5%B1%E5%B7%A5%E7%A8%8B.md) | [開啟](https://hackmd.io/L6yZRgddQU2kf532cFXA0Q) |
| 設計 | [設計](old/2-0-%E8%A8%AD%E8%A8%88.md) | [開啟](https://hackmd.io/e-65ftvjQ6eVS_CMgQN4mA) |
|  | [主要元件](old/2-1-%E4%B8%BB%E8%A6%81%E5%85%83%E4%BB%B6.md) | [開啟](https://hackmd.io/ZYHmBZdsQFuSVsVRMsfMKg) |
|  | [其他元件](old/2-2-%E5%85%B6%E4%BB%96%E5%85%83%E4%BB%B6.md) | [開啟](https://hackmd.io/kv4y-wBaS4OMT3d6E9oPiA) |
|  | [讀取感測器](old/2-3-%E8%AE%80%E5%8F%96%E6%84%9F%E6%B8%AC%E5%99%A8.md) | [開啟](https://hackmd.io/Kz401NydSk-x3rzzOgPnUA) |
|  | [編寫韌體(舊版)](old/2-4-%E7%B7%A8%E5%AF%AB%E9%9F%8C%E9%AB%94%28%E8%88%8A%E7%89%88%29.md) | [開啟](https://hackmd.io/kDk0JDbHSuOwVMo-QrYhvw) |
| 製作 | [note](old/3-0-note.md) | [開啟](https://hackmd.io/UbMB7fyZRHy72uYEVef9Hw) |
|  | [製作](old/3-1-%E8%A3%BD%E4%BD%9C.md) | [開啟](https://hackmd.io/-_Y0txRvTRKn7BVbxe0DFA) |
|  | [焊接電路](old/3-2-%E7%84%8A%E6%8E%A5%E9%9B%BB%E8%B7%AF.md) | [開啟](https://hackmd.io/zXKpneLAQc-vYw6nFkxrWQ) |
|  | [繪製航電艙](old/3-3-%E7%B9%AA%E8%A3%BD%E8%88%AA%E9%9B%BB%E8%89%99.md) | [開啟](https://hackmd.io/OC7WOY1zTvqQcE3vdJirQA) |
|  | [完整範例韌體](old/3-4-%E5%AE%8C%E6%95%B4%E7%AF%84%E4%BE%8B%E9%9F%8C%E9%AB%94.md) | [開啟](https://hackmd.io/1fIEhVSNQ8eqGTWNvCbOUw) |
<!-- /toc -->
