"""OpenRocket CSV → 感測器層級數據（docs/design/06-archive.md §3），供 HIL / SIL 注入。

    python ground-station/openrocket.py simulation/small-rocket-1151/openrocket/<名稱>.csv --plot
    python ground-station/openrocket.py <csv> --extend-descent 6   # 模擬中止（沒有 GROUND_HIT）時，以 6 m/s 等速補齊下降段

輸入：simulation/<模擬>/openrocket/<名稱>.csv（OpenRocket 匯出，不修改）
輸出：simulation/<模擬>/sensor/<名稱>.csv（＋ --plot 的比對圖 plot/<名稱>.png）。
任務檔案室的「OpenRocket 模擬」也是呼叫這裡的 run()。匯出欄位見 ground-station/README.md §OpenRocket。
"""
import argparse
import math
import re
from datetime import datetime
from pathlib import Path

import numpy as np

import sensor_csv
from protocol import PROTOCOL as P

ROOT = Path(__file__).resolve().parents[1]
G = 9.80665
R_AIR = 287.05
IMU, BARO = P["sensors"]["imu"], P["sensors"]["baro"]
PARAM = {p["name"]: p for p in P["params"]}
AXES = [a["name"] for a in P["enums"]["axis"]]

# OpenRocket 欄位名稱（不含單位）→ 內部名稱；單位換算成 SI（角度維持 °）
COLS = {"Time": "t", "Altitude": "alt", "Vertical velocity": "vz", "Vertical acceleration": "az",
        "Roll rate": "roll", "Vertical orientation (zenith)": "zen", "Lateral orientation (azimuth)": "azi",
        "Mass": "mass", "Thrust": "thrust", "Drag force": "drag", "Air temperature": "temp", "Air pressure": "p"}
NEED = ["t", "alt", "vz", "az", "zen", "mass", "thrust", "drag", "temp", "p"]
UNIT = {"s": 1, "m": 1, "m/s": 1, "m/s²": 1, "°": 1, "°/s": 1, "°C": 1, "N": 1,
        "g": 1e-3, "kg": 1, "mbar": 100, "hPa": 100, "Pa": 1, "kPa": 1000}


def read_openrocket(path):
    """→ (cols {名稱: np.array（SI）}, events {事件: 第一次發生的時間 s})。"""
    names, events, data = None, {}, []
    for line in open(path, encoding="utf-8"):
        if m := re.match(r"# Event (\w+) occurred at t=([\d.eE+-]+) seconds", line):
            events.setdefault(m[1], float(m[2]))
        elif line.startswith("# Time"):
            names = [c.strip() for c in line[2:].split(",")]
        elif line.strip() and not line.startswith("#"):
            try:
                data.append([float(x) for x in line.split(",")])
            except ValueError:
                raise SystemExit("數據列無法解析（分隔符號要用逗號「,」，小數點用「.」）")
    if not names:
        raise SystemExit("找不到欄位說明行（OpenRocket 匯出時要勾選「Include field descriptions / 包含欄位說明」）")
    if not data:
        raise SystemExit("沒有數據列（請確認匯出的是模擬結果 CSV，分隔符號為逗號）")
    arr, cols = np.array(data), {}
    for i in range(1, len(arr)):                  # 模擬中止的最後一筆常是 NaN：沿用前一筆
        arr[i] = np.where(np.isnan(arr[i]), arr[i - 1], arr[i])
    for i, n in enumerate(names):
        label, _, unit = n.rpartition(" (")
        key = COLS.get(label)
        if key:
            unit = unit.rstrip(")")
            if unit not in UNIT:
                raise SystemExit(f"欄位「{n}」的單位 {unit} 不支援，請改用 SI / mbar")
            cols[key] = arr[:, i] * UNIT[unit]
    miss = [k for k in NEED if k not in cols]
    if miss:
        need = {v: k for k, v in COLS.items()}
        raise SystemExit("OpenRocket CSV 缺少欄位：" + "、".join(need[k] for k in miss))
    for k in ("roll", "azi"):
        cols.setdefault(k, np.zeros(len(arr)))
    if "LIFTOFF" not in events:
        raise SystemExit("找不到 LIFTOFF 事件（匯出時要勾選「包含飛行事件」）")
    return cols, events


def extend_descent(c, ev, rate):
    """模擬中止時：從最後一筆以 rate m/s 等速下降到地面，氣壓依靜力平衡外插。"""
    t0, h0, p0, temp = c["t"][-1], c["alt"][-1], c["p"][-1], c["temp"][-1]
    dt = np.arange(0.05, h0 / rate + 0.05, 0.05)
    h = np.maximum(h0 - rate * dt, 0.0)
    ext = {"t": t0 + dt, "alt": h, "vz": np.full(len(dt), -rate), "az": np.zeros(len(dt)),
           "p": p0 * np.exp((h0 - h) * G / (R_AIR * (temp + 273.15))), "drag": c["mass"][-1] * G * np.ones(len(dt))}
    for k in c:
        c[k] = np.concatenate([c[k], ext.get(k, np.full(len(dt), c[k][-1]))])
    c["thrust"][-len(dt):] = 0
    ev.setdefault("RECOVERY_DEVICE_DEPLOYMENT", t0)
    ev["GROUND_HIT"] = float(c["t"][-1])


def axis_vec(a):
    v = np.zeros(3)
    v[a // 2] = -1 if a % 2 else 1
    return v


def body_rates(c, t):
    """箭身角速度（°/s，機體座標 u、f、s）：由箭身軸方向（仰角、方位角）的變化計算，滾轉用 OpenRocket 的 Roll rate。
    不用匯出的 Pitch / Yaw rate：正負號會隨攻角方向反轉，積分後對不上仰角。"""
    z, a = np.radians(c["zen"]), np.radians(c["azi"])
    d = np.stack([np.cos(z) * np.sin(a), np.cos(z) * np.cos(a), np.sin(z)], 1)   # 東、北、上（方位角由北順時針）
    d = np.stack([np.interp(t, c["t"], d[:, k]) for k in range(3)], 1)           # 內插方向向量：通過垂直時方位角會跳 180°
    d /= np.linalg.norm(d, axis=1)[:, None]
    dt, roll = t[1] - t[0], np.radians(np.interp(t, c["t"], c["roll"]))
    f = np.array([0, 0, 1.0]) - d[0, 2] * d[0]                                   # 正面軸：發射架上朝上的一側（與側向比力一致）
    if np.linalg.norm(f) < 1e-6:                                                 # 垂直發射：任選一個水平方向
        f = np.array([0, 1.0, 0])
    w = np.zeros((len(t) - 1, 3))                                                # 每一段（i → i+1）的角速度
    for i in range(len(w)):
        u = d[i]
        f = f - (f @ u) * u
        f /= np.linalg.norm(f)
        n = np.cross(u, d[i + 1])
        sn = np.linalg.norm(n)
        if sn > 1e-12:
            n *= math.atan2(sn, u @ d[i + 1]) / sn
        w[i] = roll[i], n @ f / dt, n @ np.cross(u, f) / dt
        r = roll[i] * dt
        f = f + np.cross(n, f)                                                   # 正面軸跟著箭身轉，再繞箭身軸滾轉
        f = f * math.cos(r) + np.cross(d[i + 1], f) * math.sin(r)
    return np.degrees((np.vstack([w[:1], w]) + np.vstack([w, w[-1:]])) / 2)


def convert(c, ev, hz, axis_up, axis_fwd, noise=True, seed=1, still_s=10.0, pickup_s=3.0):
    """→ (rows, info)。機體座標：u = 箭頭方向，f = 正面軸（基準尾翼），s = u × f。"""
    eu, ef = axis_vec(axis_up), axis_vec(axis_fwd)
    if abs(eu @ ef) > 0:
        raise SystemExit("朝上軸與正面軸必須垂直")
    es = np.cross(eu, ef)
    lift, rod = ev["LIFTOFF"], ev.get("LAUNCHROD", ev["LIFTOFF"])
    dep, hit = ev.get("RECOVERY_DEVICE_DEPLOYMENT", math.inf), ev["GROUND_HIT"]

    # 1. 飛行段重新取樣到 hz（線性內插）
    t = np.arange(0, round(hit * hz) + 1) / hz
    x = {k: np.interp(t, c["t"], v) for k, v in c.items()}
    z = np.radians(x["zen"])
    pad, rail, chute = t < lift, (t >= lift) & (t < rod), t >= dep
    # 2. 比力（加速度計讀值，m/s²）：飛行中 = (推力 − 阻力) / 質量，沿箭體軸；重力不會被量到
    fu = (x["thrust"] - x["drag"]) / x["mass"]
    fu[pad] = G * np.sin(z[0])                     # 發射架上：支撐力 = 1 g，依發射角分到軸向與側向
    ff = np.where(pad | rail, G * np.cos(z), 0.0)  # 導軌上：側向由導軌支撐
    fu[chute] = x["az"][chute] + G                 # 開傘後：吊掛在傘下，箭體視為垂直
    fs = np.zeros(len(t))
    gyro = body_rates(c, t)
    gyro[pad | chute] = 0
    pin = (t >= lift).astype(int)
    p, temp = x["p"], x["temp"]

    # 3. 落地後：橫躺靜止 still_s 秒，再被拿起晃動 pickup_s 秒（測 LANDED / RECOVERED）
    n1, n2 = int(still_s * hz), int(pickup_s * hz)
    tau = np.arange(1, n2 + 1) / hz
    fu = np.concatenate([fu, np.zeros(n1), 0.5 * G * np.sin(2 * np.pi * 1.5 * tau)])
    ff = np.concatenate([ff, np.full(n1, G), G * (1.5 + 0.15 * np.sin(2 * np.pi * 2.3 * tau))])   # 拿起：持續偏離 1 g（地面取樣率 10 Hz 也判斷得到）
    fs = np.concatenate([fs, np.zeros(n1), 0.3 * G * np.sin(2 * np.pi * 1.1 * tau)])
    shake = np.stack([80 * np.sin(2 * np.pi * 0.9 * tau), 60 * np.sin(2 * np.pi * 1.3 * tau), 40 * np.cos(2 * np.pi * 0.7 * tau)], 1)
    gyro = np.concatenate([gyro, np.zeros((n1, 3)), shake])
    n = len(fu)
    p = np.concatenate([p, np.full(n - len(p), c["p"][0])])            # 落地點視為與發射點同高
    temp = np.concatenate([temp, np.full(n - len(temp), temp[-1])])
    pin = np.concatenate([pin, np.ones(n - len(pin), int)])

    # 4. 機體 → IMU 軸向；加雜訊（MPU6050 / BMP280 datasheet 典型值）
    acc = fu[:, None] * eu + ff[:, None] * ef + fs[:, None] * es
    gyr = gyro[:, :1] * eu + gyro[:, 1:2] * ef + gyro[:, 2:] * es
    rng = np.random.default_rng(seed)
    bias = np.zeros(3)
    if noise:
        acc += rng.normal(0, IMU["acc_noise_ug_rthz"] * 1e-6 * G * math.sqrt(IMU["acc_bw_hz"] * math.pi / 2), acc.shape)
        bias = rng.normal(0, 1.0, 3)                                    # 陀螺儀零點偏移（°/s），測機上零點修正
        gyr += bias + rng.normal(0, IMU["gyro_noise_mdps_rthz"] * 1e-3 * math.sqrt(IMU["gyro_bw_hz"] * math.pi / 2), gyr.shape)
        p = p + rng.normal(0, BARO["noise_pa"], n)
    i16 = lambda a: np.clip(np.round(a), -32768, 32767).astype(int)  # noqa: E731
    raw = np.column_stack([np.round(np.arange(n) * 1000 / hz).astype(int),
                           i16(acc / G * IMU["acc_lsb_per_g"]), i16(gyr * IMU["gyro_lsb_per_dps"]),
                           np.round(p * 256).astype(int), np.round(temp * 100).astype(int), pin])

    # 5. 摘要與建議參數（由使用者決定是否套用到 protocol.yaml / 參數表）
    launch_g = PARAM["LAUNCH_ACC_MG"]["default"] / 1000
    boost = t[np.argmax(fu[:len(t)] > launch_g * G)]
    apo = ev.get("APOGEE", t[np.argmax(x["alt"])])
    under = (t > dep + 1) & (t < hit)
    info = {"max_axial_g": round(float(fu.max() / G), 2), "apogee_m": round(float(x["alt"].max()), 1),
            "apogee_from_boost_ms": int((apo - boost) * 1000), "ground_hit_speed_ms": round(float(-x["vz"][-1]), 1),
            "chute_descent_ms": round(float(-x["vz"][under].mean()), 1) if under.any() else None,
            "gyro_bias_dps": [round(float(b), 2) for b in bias]}
    info["suggest"] = sensor_csv.suggest(info)
    return [tuple(r) for r in raw], info


def plot(png, c, ev, rows, hz, axis_up):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams["font.sans-serif"] = ["Microsoft JhengHei", "Noto Sans CJK TC", "DejaVu Sans"]
    plt.rcParams["axes.unicode_minus"] = False
    r = np.array(rows, dtype=float)
    t = r[:, 0] / 1000
    pa = r[:, 7] / 256
    alt = 44330 * (1 - (pa / pa[t <= ev["LIFTOFF"]].mean()) ** 0.1903)
    s = -1 if axis_up % 2 else 1
    fig, ax = plt.subplots(3, 1, sharex=True, figsize=(11, 8))
    ax[0].plot(c["t"], c["alt"], "k", lw=2, label="OpenRocket 高度")
    ax[0].plot(t, alt, lw=0.6, label="轉換後氣壓 → 高度")
    ax[1].plot(t, s * r[:, 1 + axis_up // 2] / IMU["acc_lsb_per_g"], lw=0.6, label="軸向比力（IMU 朝上軸）")
    ax[1].plot(c["t"], c["az"] / G + 1, "k--", lw=1, label="OpenRocket 垂直加速度 + 1 g")
    for i, k in enumerate("xyz"):
        ax[2].plot(t, r[:, 4 + i] / IMU["gyro_lsb_per_dps"], lw=0.6, label=f"g{k}")
    for a, lab in zip(ax, ["m", "g", "°/s"]):
        for name, te in ev.items():
            a.axvline(te, color="gray", lw=0.5, ls=":")
        a.set_ylabel(lab)
        a.legend(loc="upper right", fontsize=8)
        a.grid(alpha=0.3)
    for name, te in ev.items():
        ax[0].text(te, ax[0].get_ylim()[1], name, rotation=90, va="top", fontsize=7)
    ax[2].set_xlabel("t (s)")
    fig.tight_layout()
    fig.savefig(png, dpi=110)


def main():
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="OpenRocket CSV → 感測器層級 CSV（HIL / SIL）")
    ap.add_argument("csv", help="simulation/<模擬>/openrocket/ 內的 OpenRocket 匯出檔")
    ap.add_argument("-o", "--out", help="輸出檔（預設 simulation/<模擬>/sensor/<名稱>.csv）")
    ap.add_argument("--hz", type=int, default=PARAM["IMU_HZ_FLIGHT"]["default"], help="取樣率（預設 = IMU_HZ_FLIGHT）")
    ap.add_argument("--axis-up", default=AXES[PARAM["IMU_AXIS_UP"]["default"]], choices=AXES, help="IMU 朝上軸")
    ap.add_argument("--axis-fwd", default=AXES[PARAM["IMU_AXIS_FWD"]["default"]], choices=AXES, help="IMU 正面軸")
    ap.add_argument("--no-noise", action="store_true", help="不加感測器雜訊")
    ap.add_argument("--seed", type=int, default=1, help="雜訊亂數種子（同一種子結果相同）")
    ap.add_argument("--still", type=float, default=10.0, help="落地後靜止秒數（> LANDED_HOLD_MS）")
    ap.add_argument("--pickup", type=float, default=3.0, help="之後被拿起晃動的秒數（測 RECOVERED）")
    ap.add_argument("--extend-descent", type=float, metavar="M/S", help="沒有 GROUND_HIT 時以此速率補齊下降段（人工數據）")
    ap.add_argument("--plot", action="store_true", help="另存與原始 CSV 的比對圖")
    a = ap.parse_args()
    src = Path(a.csv).resolve()
    out = Path(a.out) if a.out else default_out(src)
    info = run(src, out, a.hz, a.axis_up, a.axis_fwd, not a.no_noise, a.seed, a.still, a.pickup, a.extend_descent,
               default_out(src, "plot", ".png") if a.plot else None)
    print(f"已輸出 {out}（{info['rows']} 筆，{info['rows'] / info['hz']:.1f} s，{info['hz']} Hz）")
    for k in ("max_axial_g", "apogee_m", "apogee_from_boost_ms", "chute_descent_ms", "ground_hit_speed_ms", "suggest"):
        print(f"  {k}: {info[k]}")
    for w in info["warnings"]:
        print(f"  ⚠ {w}")


def default_out(src, sub="sensor", ext=".csv"):
    """simulation/<模擬>/openrocket/<名稱>.csv → simulation/<模擬>/<sub>/<名稱><ext>"""
    return src.parent.parent / sub / (src.stem + ext)


def run(src, out, hz=None, axis_up=None, axis_fwd=None, noise=True, seed=1, still=10.0, pickup=3.0,
        extend_descent_mps=None, plot_png=None):
    """轉換一個 OpenRocket 匯出檔；格式錯誤時 raise SystemExit（訊息給使用者看）。→ 摘要 dict。"""
    src, out = Path(src), Path(out)
    hz = hz or PARAM["IMU_HZ_FLIGHT"]["default"]
    axis_up = axis_up or AXES[PARAM["IMU_AXIS_UP"]["default"]]
    axis_fwd = axis_fwd or AXES[PARAM["IMU_AXIS_FWD"]["default"]]
    c, ev = read_openrocket(src)
    synthetic = False
    if "GROUND_HIT" not in ev:
        if not extend_descent_mps:
            why = "SIM_ABORT" if "SIM_ABORT" in ev else "資料結束"
            raise SystemExit(f"模擬在 t = {c['t'][-1]:.2f} s 結束（{why}），沒有落地。請修正模擬後重新匯出，"
                             "或以等速補齊下降段（--extend-descent <m/s>）")
        extend_descent(c, ev, extend_descent_mps)
        synthetic = True
    up, fwd = AXES.index(axis_up), AXES.index(axis_fwd)
    rows, info = convert(c, ev, hz, up, fwd, noise, seed, still, pickup)
    try:
        rel = src.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        rel = src.name
    meta = {"source": rel, "created": datetime.now().isoformat(timespec="seconds"), "protocol_version": P["version"],
            "hz": hz, "axis_up": axis_up, "axis_fwd": axis_fwd, "noise": noise, "seed": seed,
            "still_s": still, "pickup_s": pickup,
            "synthetic_descent_mps": extend_descent_mps if synthetic else None,
            "events_ms": {k: int(round(v * 1000)) for k, v in sorted(ev.items(), key=lambda e: e[1])}, **info}
    sensor_csv.write(out, rows, meta)
    warn = []
    if synthetic:
        warn.append(f"下降段為人工補齊（{extend_descent_mps} m/s），不是 OpenRocket 的模擬結果")
    chute_lim = PARAM["CHUTE_SPEED_CMS"]["default"] / 100
    if info["chute_descent_ms"] and info["chute_descent_ms"] > chute_lim:
        warn.append(f"開傘下降速率 {info['chute_descent_ms']} m/s 高於 CHUTE_SPEED_CMS 預設 {chute_lim} m/s，航電會判定為自由落體")
    if plot_png:
        Path(plot_png).parent.mkdir(parents=True, exist_ok=True)
        plot(plot_png, c, ev, rows, hz, up)
    return {**info, "rows": len(rows), "hz": hz, "warnings": warn}


if __name__ == "__main__":
    main()
