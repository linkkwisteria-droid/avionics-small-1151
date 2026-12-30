"""教學 5-2：把任務的 CSV 畫成高度與加速度圖。原始檔不會被改。

python tutorial/tools/plot_flight.py data/sil/20261229215115/20261229215115.csv
"""
import csv
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

if len(sys.argv) != 2:
    sys.exit(__doc__)
path = Path(sys.argv[1])
rows = list(csv.DictReader(path.open(encoding="utf-8-sig")))
if not rows:
    sys.exit("這個 CSV 沒有感測器數據")

info = path.with_suffix(".json")   # 地面站轉檔時一起存的，裡面有判定起飛的時間
t0 = json.loads(info.read_text(encoding="utf-8"))["summary"].get("boost_t_ms") if info.exists() else None
t0 = float(rows[0]["t_s"]) if t0 is None else t0 / 1000
t = [float(r["t_s"]) - t0 for r in rows]
alt = [float(r["altitude_m"]) for r in rows]
acc = [sum(float(r[k]) ** 2 for k in ("ax_g", "ay_g", "az_g")) ** 0.5 for r in rows]

fig, (a, b) = plt.subplots(2, 1, sharex=True, figsize=(9, 6))
a.plot(t, alt)
a.set_ylabel("altitude (m)")
b.plot(t, acc)
b.set_ylabel("acceleration (g)")
b.set_xlabel("time after launch detected (s)")
for i, r in enumerate(rows):   # 狀態改變的地方畫直線
    if i and r["state"] != rows[i - 1]["state"]:
        for ax in (a, b):
            ax.axvline(t[i], color="gray", lw=0.8)
        a.text(t[i], 1.02, r["state"], transform=a.get_xaxis_transform(), rotation=60, fontsize=8)
out = path.with_name(path.stem + "-plot.png")
fig.savefig(out, dpi=150, bbox_inches="tight")
print("已存成", out)
