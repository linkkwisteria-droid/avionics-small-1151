# avionics-small-1151/tutorial

## Overview
從 0 基礎開始的航電教學，內容來自 [HackMD 教學書](https://hackmd.io/@linkk-wisteria/small-avionics-1151)，本資料夾是它的備份，方便離線閱讀、和程式一起保存版本。

**Notes**
- **教學正在重新編排**：原本的章節與圖片已移到 `old/`，內容是舊版，腳位與點火電路請勿照做。
- **重新編排期間先不要執行同步**：HackMD 目前還是舊章節，執行後會把它們重新下載到本資料夾。
- **文字以 HackMD 為準**：要改內容請到 HackMD 改，再執行同步；直接改這裡的章節檔，下次同步會被覆蓋。
- 同步（只用 Python 標準函式庫，不需要帳號或 token；書必須維持公開）：
  ```powershell
  python tutorial/sync.py
  ```
  加上 `--check` 只列出差異，不寫檔。
- 章節檔名為 `章-序號-標題.md`，由書的目錄自動產生；書中刪除或改名的章節，同步時也會跟著刪除或改名。
- HackMD 專用語法（`:::info` 等）在 GitHub 上會顯示成純文字，建議直接在 HackMD 閱讀。
- 圖片在同步時下載到 `images/`。

## Links
- [HackMD 教學書](https://hackmd.io/@linkk-wisteria/small-avionics-1151)
- [使用手冊](../docs/manual.md)：公版航電怎麼操作
- [設計規格](../docs/design/README.md)：為什麼這樣設計

## Contents
1. [Chapters](#1-chapters)

---

## 1. Chapters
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
