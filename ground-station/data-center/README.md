# avionics-small-1151/ground-station/data-center

## Overview
Data Center：`data/` 的轉檔與管理。目前只有第一個模組 **OpenRocket → 感測器層級數據**（`openrocket.py`），輸出給 MCC 的 HIL 注入與之後的 MER 回放；SD `.bin` 轉檔、任務化管理與 HTML 介面尚未開始。

**Notes**
- 需要 Python 3.8 以上、`numpy`；`--plot` 另需 `matplotlib`（`pip install numpy matplotlib`）。
- `protocol.py` 由 [firmware/avionics/protocol_gen.py](../../firmware/avionics/protocol_gen.py) 產生，**勿手動修改**；感測器量程、LSB、雜訊、參數預設值都從這裡查。
- 原始 CSV（`data/openrocket/`）**永不修改**；結果另存到 `data/sim/`。
- 設計見 [docs/design/06-data-center.md](../../docs/design/06-data-center.md) §3；輸出格式見 [data/README.md](../../data/README.md#2-csv-format)。

## Links
- [OpenRocket](https://openrocket.info/)：模擬與 CSV 匯出
- MPU-6050 Product Specification Rev 3.4、BMP280 Datasheet Rev 1.26：雜訊與量程（[hardware/electronics/datasheets](../../hardware/electronics/datasheets/)）

## Contents
1. [File Structure](#1-file-structure)
2. [OpenRocket 轉換](#2-openrocket-轉換)

---

## 1. File Structure
```text
data-center
├─openrocket.py     # OpenRocket CSV → 感測器層級 CSV（＋比對圖）
├─sensor_csv.py     # 感測器層級 CSV 讀寫（只用標準函式庫；MCC 的 HIL 也引用）
├─protocol.py       # 由 protocol.yaml 產生，勿手動修改
└─README.md
```

## 2. OpenRocket 轉換
**匯出**（OpenRocket → Export simulation data → CSV）：
- 勾選「欄位說明」與「飛行事件」，欄位分隔用逗號，單位用 SI（氣壓可用 mbar）。
- 必要欄位：Time、Altitude、Vertical velocity、Vertical acceleration、Vertical orientation (zenith)、Mass、Thrust、Drag force、Air temperature、Air pressure；建議再加 Roll / Pitch / Yaw rate。
- 檔案放 `data/openrocket/YYYY-MM-DD_<事件>_<補充>.csv`。

**轉換**：
```powershell
python ground-station/data-center/openrocket.py data/openrocket/2026-12-09_sim-nominal.csv --plot
```
- 輸出 `data/sim/<原檔名>_sensor.csv`；`--plot` 另存同名 `.png`，與原始高度、加速度比對。
- 常用選項：`--hz`（預設 `IMU_HZ_FLIGHT`）、`--axis-up` / `--axis-fwd`（預設參數表的 `IMU_AXIS_UP` / `FWD`，要和航電設定一致）、`--no-noise`、`--seed`、`--still`（落地後靜止秒數）、`--pickup`（拿起晃動秒數）。
- `--extend-descent <m/s>`：模擬中止（沒有 `GROUND_HIT`）時以等速補齊下降段；這是**人工數據**，檔頭會記錄，MCC 也會顯示警告。
- 終端機會印出摘要與建議參數（例如 `APOGEE_PREDICT_MS`）；是否套用由使用者決定。
- 換算方式見 06 §3。
