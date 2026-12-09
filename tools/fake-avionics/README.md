# avionics-small-1151/tools/fake-avionics

## Overview
**暫時性工具**：在電腦上模擬航電的 record 串流，讓 [MCC](../../ground-station/mission-control-center/README.md) 不接硬體也能測試。從 `fake_avionics.py` 啟動。

**Notes**
- ⚠ 正式的軟體模擬（SIL，見 [01-architecture.md](../../docs/design/01-architecture.md#3-運作模式)）完成後，**刪除整個資料夾**。
- 只模擬 MCC 看得到的行為：指令、權限、確認碼、狀態切換、感測器、事件。飛行是一維垂直、無阻力的簡化模型，**不是韌體邏輯的替代品**，不能拿來驗證門檻或點火條件。
- 直接引用 MCC 的 `codec.py`、`ws.py` 與 `protocol.py`，不另寫協定。

## Links
- 無

## Contents
1. [File Structure](#1-file-structure)
2. [使用方式](#2-使用方式)

---

## 1. File Structure
```text
fake-avionics
├─fake_avionics.py  # 假航電：TCP 7000 模擬 serial、WebSocket 8081 模擬 WiFi
└─README.md
```

## 2. 使用方式
```powershell
python tools/fake-avionics/fake_avionics.py --auto-launch 5
```
```powershell
python ground-station/mission-control-center/mcc.py --serial socket://127.0.0.1:7000
```
- `--auto-launch N`：ARM 之後 N 秒自動發射；0（預設）= 手動。
- WiFi 路徑：MCC 終端機輸入 `link wifi 127.0.0.1:8081`。
- 執行中可在假航電的視窗輸入：

| 指令 | 效果 |
| :--- | :--- |
| `launch` | 發射（只在 `ARMED`），同時拔出離架插銷 |
| `pin` | 切換離架插銷（測試點火需要已拔出） |
| `pickup` | `LANDED` → `RECOVERED` |
| `err <名稱>` | 送出錯誤事件，例如 `err VBAT_LOW`、`err PYRO_STUCK`（測試警報） |
| `reboot` | 模擬重開機（送 `BOOT`） |

- **HIL**：收到 `HIL_IMU` / `HIL_BARO` 後，HIL 模式下的 `SENSOR` / `TLM` 改回傳注入值，`ARMED` 時注入加速度大小超過 `LAUNCH_ACC_MG` 就發射（簡化，不計持續時間）；點火看實體插銷（`pin`）與 `RECOVERY_ENABLE`；之後的狀態仍照簡化時間表切換，不看注入數據（見 07 #29）。用來測 MCC 的 HIL 流程，不能驗證門檻。
