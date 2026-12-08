# avionics-small-1151/simulation

## Overview
飛行模擬原始檔。`openrocket/` 存放 OpenRocket 火箭模型，`motors/` 存放模擬使用的馬達推力曲線。模擬結果匯出後放入 [data/simulation](../data/README.md)。

**Notes**
- 本資料夾目前僅有此 README，模型與馬達檔將陸續加入。
- `.ork` 引用 `.eng` 時請使用相對路徑，確保 clone 後可直接開啟。
- 修改 `.ork` 後，須重新匯出 CSV 至 `data/simulation/`，並經地面站轉換程式轉為統一格式。
- 請於下方記錄使用的 OpenRocket 版本；不同版本的模擬結果可能不同。

## Links
- [OpenRocket 下載](https://openrocket.info/downloads.html)
- [ThrustCurve](https://www.thrustcurve.org/)：馬達推力曲線（`.eng`）資料庫

## Contents
1. [File Structure](#1-file-structure)
2. [Simulations](#2-simulations)

---

## 1. File Structure
```text
simulation                      # 規劃中
├─openrocket
│  └─rocket.ork                 # OpenRocket 火箭模型
├─motors
│  └─UNO-12_R.eng               # 馬達推力曲線
└─README.md
```

## 2. Simulations

| Item | Value |
| :--- | :--- |
| OpenRocket Version | <待填> |
| Motor | <待填> |

| Simulation | Description | Output |
| :--- | :--- | :--- |
| <模擬名稱> | <發射條件，例如風速、發射角> | `data/simulation/<檔名>.csv` |
