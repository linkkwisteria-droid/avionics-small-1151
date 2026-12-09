# avionics-small-1151/ground-station

## Overview
地面站程式：**Mission Control Center（MCC）** 連線航電做即時監控與控制；**Data Center** 負責轉檔與 `data/` 的任務化管理（目前只有 OpenRocket 轉換）。從各子資料夾的 README 開始。

**Notes**
- 語言為 Python（後端）＋ HTML（前端）；協定一律來自 [firmware/avionics/protocol.yaml](../firmware/avionics/protocol.yaml)，`protocol_gen.py` 會在 `mission-control-center/` 與 `data-center/` 內產生 `protocol.py`（資料夾存在時才產生）。
- 給開發者用的工具放 [tools/](../tools/)，不放這裡。
- 設計見 [docs/design/](../docs/design/README.md)：05（MCC）、06（Data Center）。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)

---

## 1. File Structure
```text
ground-station
├─mission-control-center        # MCC（FCR，介面已定案）：python mcc.py
├─data-center                   # Data Center：目前只有 OpenRocket → 感測器層級數據（openrocket.py）
└─README.md
```
