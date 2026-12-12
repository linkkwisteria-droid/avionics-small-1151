// 回放（06 §2）：上半視覺化（任務資訊＋方格）、下半時間軸圖表；顏色與飛行控制室相同。
// 數據來自 data/<類別>/<任務編號>/<任務編號>.csv（export.py 轉出）與 .json（狀態、事件、開機、時間對照）。
// 所有濾波只在這個畫面（指數平滑），不改檔案。水平位置由加速度積分估算，誤差很大，只看趨勢。
"use strict";
const ID = new URLSearchParams(location.search).get("id");
const G0 = 9.80665;
let M, C, N = 0;                   // 任務 JSON、CSV 欄位陣列、筆數
let T0 = 0, T1 = 1, cur = 0;       // 顯示範圍與游標（任務時間 s）
let playing = false, speed = 1, lastFrame = 0;
const STATE_ID = {};

// --- 給 rocket3d.js 用的最小環境（與飛行控制室相同的 R3D） ---
const VIEW = { r3d: JSON.parse(localStorage.getItem("replay.r3d") ?? "null") ?? { az: -35, el: 15, zoom: 1, bg: "grid", axes: false, fx: true, vec: true } };
const S = { sensor: null };
const pv = (name) => M?.params?.final?.[name] ?? null;
const stateAt = (t) => { let s = null; for (const x of M.states) if (x.t_ms / 1000 <= t) s = x; else break; return s; };
const stateId = () => STATE_ID[stateAt(cur)?.state] ?? null;

// ---------------------------------------------------------------------------
// 數據與濾波
// ---------------------------------------------------------------------------
const SERIES = [   // key、名稱、單位、取值（第 i 筆）
  ["pressure_hpa", "氣壓", "hPa", (i) => C.pressure_hpa[i]],
  ["altitude_m", "高度", "m", (i) => C.altitude_m[i]],
  ["vel", "垂直速度", "m/s", (i) => D.vel[i]],
  ["vacc", "垂直加速度", "g", (i) => D.vacc[i]],
  ["gtot", "G 值", "g", (i) => D.g[i]],
  ["ax_g", "ax", "g", (i) => C.ax_g[i]], ["ay_g", "ay", "g", (i) => C.ay_g[i]], ["az_g", "az", "g", (i) => C.az_g[i]],
  ["gx_dps", "gx", "°/s", (i) => C.gx_dps[i]], ["gy_dps", "gy", "°/s", (i) => C.gy_dps[i]], ["gz_dps", "gz", "°/s", (i) => C.gz_dps[i]],
  ["temperature_c", "溫度", "°C", (i) => C.temperature_c[i]],
  ["vbat_v", "電池", "V", (i) => C.vbat_v[i]],
  ["px", "水平位移 x", "m", (i) => D.px[i]], ["py", "水平位移 y", "m", (i) => D.py[i]],
];
const PALETTE = ["amber", "green", "blue", "red", "cyan", "violet", "pink", "lime", "text", "dim"];
const CFG = JSON.parse(localStorage.getItem("replay.series") ?? "null") ?? { on: ["pressure_hpa"], alpha: {} };
const saveCfg = () => localStorage.setItem("replay.series", JSON.stringify(CFG));
let D = {}, F = {};               // 推導的數據、濾波後的數據

function derive() {
  const vel = [], vacc = [], g = [], px = [], py = [], aw = [];
  let vx = 0, vy = 0, x = 0, y = 0, alt0 = null, v = 0;
  const boost = (M.summary?.boost_t_ms ?? 0) / 1000;
  R3D.reset();
  for (let i = 0; i < N; i++) {
    const a = [C.ax_g[i], C.ay_g[i], C.az_g[i]], t = C.t_s[i], dt = i ? Math.min(0.1, t - C.t_s[i - 1]) : 0;
    R3D.feed(t * 1000, { acc_g: a, gyro_dps: [C.gx_dps[i], C.gy_dps[i], C.gz_dps[i]] });
    const w = R3D.world(a) ?? [0, 0, 1];
    w[2] -= 1; aw.push(w);
    g.push(Math.hypot(...a)); vacc.push(w[2]);
    if (t >= boost && dt > 0) { vx += w[0] * G0 * dt; vy += w[1] * G0 * dt; x += vx * dt; y += vy * dt; }
    px.push(x); py.push(y);
    const h = C.altitude_m[i];
    if (i && dt > 0 && h != null && alt0 != null) v = 0.8 * v + 0.2 * (h - alt0) / dt;   // 高度微分（再由畫面濾波）
    alt0 = h; vel.push(v);
  }
  R3D.reset();
  D = { vel, vacc, g, px, py, aw };
}
function filterAll() {   // 每個序列各自的指數平滑：y = α·y + (1 − α)·x
  F = {};
  for (const [k, , , get] of SERIES) {
    const a = CFG.alpha[k] ?? 0, out = new Array(N);
    let y = null;
    for (let i = 0; i < N; i++) { const x = get(i); if (x == null) { out[i] = null; continue; } y = y == null || (i && C.t_s[i] - C.t_s[i - 1] > 1) ? x : a * y + (1 - a) * x; out[i] = y; }
    F[k] = out;
  }
}
const idxAt = (t) => { let lo = 0, hi = N - 1; if (!N) return -1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (C.t_s[m] <= t) lo = m; else hi = m - 1; } return lo; };
const valAt = (k, t) => { const i = idxAt(t); return i < 0 || Math.abs(C.t_s[i] - t) > 0.5 ? null : F[k][i]; };

// 任務時間 → 電腦時間（每段開機各自的對照；算不出來回 null，畫面顯示 ?）
function pcTime(t) {
  const ms = t * 1000;
  let seg = null; for (const s of M.time_segments ?? []) if (s.from_ms <= ms) seg = s;
  return seg?.offset_ms != null ? new Date(seg.offset_ms + ms) : null;
}
const hms = (d) => d ? d.toLocaleTimeString("zh-TW", { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0").slice(0, 1) : "?";
const fmtT = (t) => `T+${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;

// ---------------------------------------------------------------------------
// 上半左：任務資訊與目前數值
// ---------------------------------------------------------------------------
function renderInfo() {
  const mi = M.mission ?? {}, st = stateAt(cur), u = S.sensor;
  const kv = (rows) => el("div", { class: "kv" }, rows.flatMap(([k, v]) => [el("span", {}, k), el("b", {}, v ?? "—")]));
  const val = (k, d, unit) => { const v = valAt(k, cur); return v == null ? "—" : `${v.toFixed(d)} ${unit}`; };
  $("#rp-info").replaceChildren(
    el("h1", { title: mi.name }, mi.name || "（未命名任務）"),
    el("div", { class: "sub" }, `${mi.purpose_zh ?? ""} · ${fmtId(M.id)}${mi.location ? " · " + mi.location : ""}`),
    kv([["天氣", mi.weather || "（未記錄）"], ["負責人", mi.lead], ["裝置", mi.device], ["模擬", M.simulation ? `${M.simulation.folder}/${M.simulation.sim}` : null]]),
    el("h3", {}, "時間"),
    kv([["任務時間", fmtT(cur)], ["電腦時間", hms(pcTime(cur))], ["狀態", st ? `${st.state} ${st.zh}` : "—"]]),
    el("h3", {}, "目前數值"),
    kv([["高度", val("altitude_m", 1, "m")], ["垂直速度", val("vel", 1, "m/s")], ["垂直加速度", val("vacc", 2, "g")], ["G 值", val("gtot", 2, "g")],
      ["氣壓", val("pressure_hpa", 2, "hPa")], ["溫度", val("temperature_c", 1, "°C")], ["電池", val("vbat_v", 2, "V")],
      ["加速度", u ? u.acc_g.map((x) => x.toFixed(2)).join(" / ") + " g" : "—"]]),
    (M.boots ?? []).length ? [el("h3", {}, "重開機"), kv(M.boots.map((b) => [fmtT(b.t_ms / 1000), `電腦 ${hms(b.pc_unix_ms != null ? new Date(b.pc_unix_ms) : null)}，關機 ${b.off_s ?? "?"} s`]))] : null,
    el("div", { id: "r3d-info" }));
}

// ---------------------------------------------------------------------------
// 上半右：方格（每格選一種畫面；「⤢」= 與右下 3 格合併成 2×2）
// ---------------------------------------------------------------------------
const VIEWS = { rocket: "火箭 3D", ball: "姿態球", traj3d: "3D 軌跡", traj2d: "地面 x / y / z 軌跡", vec: "加速度／速度／位移方向", gauge: "儀表", none: "（空白）" };
const LAYOUT = JSON.parse(localStorage.getItem("replay.tiles") ?? "null") ??
  [{ v: "rocket", big: 1 }, { v: "traj3d", big: 1 }, { v: "ball" }, { v: "gauge" }, { v: "traj2d" }, { v: "vec" }];
const TV = {};   // 每格的視角狀態
function buildTiles() {
  localStorage.setItem("replay.tiles", JSON.stringify(LAYOUT));
  $("#tiles").replaceChildren(...LAYOUT.map((t, i) => {
    const used = new Set(LAYOUT.filter((x, j) => j !== i).map((x) => x.v));
    const sel = el("select", { onchange: (e) => { t.v = e.target.value; buildTiles(); } },
      Object.entries(VIEWS).map(([k, zh]) => el("option", { value: k, selected: k === t.v, disabled: ["rocket", "ball"].includes(k) && used.has(k) }, zh)));
    const big = el("button", { title: "合併成 2×2 / 還原", onclick: () => { t.big = t.big ? 0 : 1; buildTiles(); } }, t.big ? "⤡" : "⤢");
    const add = el("button", { title: "新增一格", onclick: () => { LAYOUT.splice(i + 1, 0, { v: "none" }); buildTiles(); } }, "+");
    const del = el("button", { title: "刪除這一格", onclick: () => { LAYOUT.splice(i, 1); buildTiles(); } }, "×");
    const cv = el("canvas", { id: t.v === "rocket" ? "rocket3d" : t.v === "ball" ? "fdai" : null, "data-v": t.v, "data-i": i });
    const kids = [el("div", { class: "th" }, sel, big, add, del), cv];
    if (t.v === "traj2d") {
      TV[i] ??= { plane: "xz", zoom: 1 };
      kids[0].insertBefore(el("select", { onchange: (e) => { TV[i].plane = e.target.value; drawAll(); } },
        [["xz", "x–z"], ["yz", "y–z"], ["xy", "x–y（俯視）"]].map(([k, zh]) => el("option", { value: k, selected: TV[i].plane === k }, zh))), big);
      kids.push(el("input", { class: "vz", type: "range", min: 0.2, max: 5, step: 0.1, value: TV[i].zoom, title: "縮放", oninput: (e) => { TV[i].zoom = +e.target.value; drawAll(); } }));
    }
    if (t.v === "traj3d" || t.v === "rocket") drag(cv, i, t.v);
    return el("div", { class: "tile" + (t.big ? " big" : "") }, kids);
  }));
  R3D.touch(); drawAll();
}
function drag(cv, i, v) {   // 拖曳旋轉視角（3D 軌跡；火箭 3D 用 VIEW.r3d）
  cv.onpointerdown = (e) => {
    const o = v === "rocket" ? VIEW.r3d : (TV[i] ??= { az: -40, el: 25 }), x0 = e.clientX, y0 = e.clientY, a0 = o.az, e0 = o.el;
    cv.setPointerCapture(e.pointerId);
    cv.onpointermove = (m) => { o.az = ((a0 - (m.clientX - x0) * 0.5 + 540) % 360) - 180; o.el = Math.max(-10, Math.min(89, e0 + (m.clientY - y0) * 0.4)); R3D.touch(); drawAll(); };
    cv.onpointerup = () => { cv.onpointermove = null; localStorage.setItem("replay.r3d", JSON.stringify(VIEW.r3d)); };
  };
}
const ctx2d = (c) => {
  const dpr = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h];
};
function range(arr, i0, i1) { let lo = Infinity, hi = -Infinity; for (let i = i0; i <= i1; i++) { const v = arr[i]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } return isFinite(lo) ? [lo, hi] : [0, 1]; }
const P3 = () => [D.px, D.py, F.altitude_m];   // 位置（x、y 由加速度積分；z 用氣壓高度）

function drawTraj3d(c, i) {
  const [g, w, h] = ctx2d(c), o = (TV[i] ??= { az: -40, el: 25 }), [X, Y, Z] = P3(), k = idxAt(cur);
  if (!N) return;
  const span = Math.max(1, ...[X, Y, Z].map((a) => { const [lo, hi] = range(a, 0, N - 1); return hi - lo; }));
  const [zlo] = range(Z, 0, N - 1), az = o.az * Math.PI / 180, el_ = o.el * Math.PI / 180, sc = Math.min(w, h) * 0.7 / span;
  const pr = (x, y, z) => { const a = x * Math.cos(az) - y * Math.sin(az), b = x * Math.sin(az) + y * Math.cos(az); return [w / 2 + a * sc, h * 0.78 - (z * Math.cos(el_) - b * Math.sin(el_)) * sc]; };
  const L = (p, q, color, dash = []) => { g.strokeStyle = color; g.setLineDash(dash); g.beginPath(); g.moveTo(...p); g.lineTo(...q); g.stroke(); g.setLineDash([]); };
  const z0 = (j) => (Z[j] ?? zlo) - zlo;
  g.lineWidth = 1;   // 地面格線與座標軸
  for (let s = -2; s <= 2; s++) { L(pr(s * span / 4, -span / 2, 0), pr(s * span / 4, span / 2, 0), col("k4")); L(pr(-span / 2, s * span / 4, 0), pr(span / 2, s * span / 4, 0), col("k4")); }
  [["x", [span / 2, 0, 0], "red"], ["y", [0, span / 2, 0], "green"], ["z", [0, 0, span / 2], "blue"]].forEach(([n, e, cc]) => { L(pr(0, 0, 0), pr(...e), col(cc)); g.fillStyle = col(cc); g.fillText(n, ...pr(...e)); });
  g.lineWidth = 2; g.strokeStyle = col("amber"); g.beginPath();
  for (let j = 0; j <= Math.max(0, k); j++) (j ? g.lineTo : g.moveTo).call(g, ...pr(X[j], Y[j], z0(j)));
  g.stroke();
  for (const s of M.states) {   // 狀態改變的點
    const j = idxAt(s.t_ms / 1000);
    if (j < 0 || j > k || Math.abs(C.t_s[j] - s.t_ms / 1000) > 0.5) continue;
    const p = pr(X[j], Y[j], z0(j)); g.fillStyle = stateColor(s.state); g.beginPath(); g.arc(...p, 4, 0, 7); g.fill();
  }
  if (k >= 0) {   // 目前位置＋虛線投影到地面與兩個軸
    const p = pr(X[k], Y[k], z0(k)); g.lineWidth = 1;
    L(p, pr(X[k], Y[k], 0), col("dim"), [4, 4]); L(pr(X[k], Y[k], 0), pr(X[k], 0, 0), col("dim"), [2, 4]); L(pr(X[k], Y[k], 0), pr(0, Y[k], 0), col("dim"), [2, 4]);
    g.fillStyle = col("text"); g.beginPath(); g.arc(...p, 5, 0, 7); g.fill();
  }
}
function drawTraj2d(c, i) {
  const [g, w, h] = ctx2d(c), o = TV[i] ?? { plane: "xz", zoom: 1 }, [X, Y, Z] = P3(), k = idxAt(cur);
  if (!N) return;
  const A = { x: X, y: Y, z: Z }[o.plane[0]], B = { x: X, y: Y, z: Z }[o.plane[1]];
  const [alo, ahi] = range(A, 0, N - 1), [blo, bhi] = range(B, 0, N - 1), span = Math.max(1, ahi - alo, bhi - blo) / o.zoom, sc = Math.min(w, h) * 0.8 / span;
  const pr = (a, b) => [w / 2 + (a - (alo + ahi) / 2) * sc, h / 2 - (b - (blo + bhi) / 2) * sc];
  g.strokeStyle = col("k4"); g.strokeRect(8, 8, w - 16, h - 16);
  g.fillStyle = col("dim"); g.font = "12px monospace"; g.fillText(`${o.plane[0]} → / ${o.plane[1]} ↑　${(span / 4).toFixed(0)} m / 格`, 12, h - 12);
  g.strokeStyle = col("k6"); g.beginPath(); for (let j = 0; j < N; j++) (j ? g.lineTo : g.moveTo).call(g, ...pr(A[j] ?? 0, B[j] ?? 0)); g.stroke();
  g.strokeStyle = col("amber"); g.lineWidth = 2; g.beginPath(); for (let j = 0; j <= k; j++) (j ? g.lineTo : g.moveTo).call(g, ...pr(A[j] ?? 0, B[j] ?? 0)); g.stroke(); g.lineWidth = 1;
  if (k >= 0) { g.fillStyle = col("text"); g.beginPath(); g.arc(...pr(A[k] ?? 0, B[k] ?? 0), 5, 0, 7); g.fill(); }
}
function drawVec(c) {   // 地面座標的加速度（綠）、速度（藍）、位移（黃）方向，俯視＋側視
  const [g, w, h] = ctx2d(c), k = idxAt(cur);
  if (k < 0) return;
  const vel = [k ? (D.px[k] - D.px[k - 1]) / Math.max(1e-3, C.t_s[k] - C.t_s[k - 1]) : 0, k ? (D.py[k] - D.py[k - 1]) / Math.max(1e-3, C.t_s[k] - C.t_s[k - 1]) : 0, F.vel[k] ?? 0];
  const vecs = [["a", D.aw[k], "green", 3], ["v", vel, "blue", 30], ["d", [D.px[k], D.py[k], (F.altitude_m[k] ?? 0)], "amber", 50]];
  const half = [[w / 4, h / 2, "俯視 x–y", [0, 1]], [w * 3 / 4, h / 2, "側視 x–z", [0, 2]]];
  const R = Math.min(w / 4, h / 2) - 14;
  g.font = "12px monospace";
  for (const [cx, cy, label, [p, q]] of half) {
    g.strokeStyle = col("k4"); g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
    g.fillStyle = col("dim"); g.fillText(label, cx - R, cy - R + 2);
    for (const [n, v, cc, kk] of vecs) {
      const m = Math.hypot(v[p], v[q]); if (!(m > 1e-3)) continue;
      const len = R * Math.tanh(m / kk), x = cx + v[p] / m * len, y = cy - v[q] / m * len;
      g.strokeStyle = g.fillStyle = col(cc); g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.fillText(n, x + 3, y - 3);
    }
  }
  g.lineWidth = 1;
}
function drawGauge(c) {
  const [g, w, h] = ctx2d(c);
  const items = [["高度", "altitude_m", "m", 0, Math.max(10, M.summary?.max_alt_m ?? 100) * 1.1], ["垂直速度", "vel", "m/s", -30, Math.max(20, (M.summary?.max_vel_ms ?? 50) * 1.1)],
    ["G 值", "gtot", "g", 0, Math.max(3, (M.summary?.max_acc_g ?? 8) * 1.1)], ["垂直加速度", "vacc", "g", -3, 10]];
  const R = Math.min(w / 2, h / 2) / 2 - 10;
  items.forEach(([zh, k, unit, lo, hi], j) => {
    const cx = (j % 2 + 0.5) * w / 2, cy = (Math.floor(j / 2) + 0.5) * h / 2, v = valAt(k, cur);
    g.strokeStyle = col("k5"); g.lineWidth = 2; g.beginPath(); g.arc(cx, cy, R, 0.75 * Math.PI, 2.25 * Math.PI); g.stroke();
    const a = 0.75 * Math.PI + 1.5 * Math.PI * Math.min(1, Math.max(0, ((v ?? lo) - lo) / (hi - lo)));
    g.strokeStyle = col("amber"); g.lineWidth = 3; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + R * 0.85 * Math.cos(a), cy + R * 0.85 * Math.sin(a)); g.stroke();
    g.fillStyle = col("dim"); g.font = "12px sans-serif"; g.textAlign = "center"; g.fillText(zh, cx, cy - R * 0.35);
    g.fillStyle = col("text"); g.font = "14px monospace"; g.fillText(v == null ? "—" : `${v.toFixed(1)} ${unit}`, cx, cy + R * 0.6); g.textAlign = "left";
  });
  g.lineWidth = 1;
}

// ---------------------------------------------------------------------------
// 下半：時間軸圖表
// ---------------------------------------------------------------------------
const STATE_COL = { IDLE: "k6", STANDBY: "dim", ARMED: "amber", BOOST: "red", COAST: "pink", APOGEE: "violet", DESCENT_CHUTE: "blue", DESCENT_FREEFALL: "cyan", LANDED: "green", RECOVERED: "lime", COMPLETE: "k6" };
const stateColor = (s) => col(STATE_COL[s] ?? "dim");
const opt = (id) => $(id).checked;
const PADL = 64, PADR = 10, PADT = 18, PADB = 26;
const xOf = (t, w) => PADL + (t - T0) / (T1 - T0) * (w - PADL - PADR);
const tOf = (x, w) => T0 + (x - PADL) / (w - PADL - PADR) * (T1 - T0);
function drawChart() {
  const c = $("#rp-chart"), [g, w, h] = ctx2d(c), ph = h - PADT - PADB;
  g.font = "13px sans-serif";
  if (opt("#o-bg")) M.states.forEach((s, j) => {   // 狀態背景
    const a = Math.max(T0, s.t_ms / 1000), b = Math.min(T1, (s.end_ms ?? T1 * 1000) / 1000); if (b <= a) return;
    g.fillStyle = $("#o-bgmode").value === "color" ? stateColor(s.state) + "26" : (j % 2 ? "#ffffff0d" : "#ffffff1a");
    g.fillRect(xOf(a, w), PADT, xOf(b, w) - xOf(a, w), ph);
    if (opt("#o-lbl") && xOf(b, w) - xOf(a, w) > 40) { g.fillStyle = col("dim"); g.fillText(s.zh, xOf(a, w) + 4, PADT + 14); }
  });
  g.setLineDash([4, 4]); g.strokeStyle = col("k6");   // 狀態改變的虛線
  for (const s of M.states) { const x = xOf(s.t_ms / 1000, w); if (x > PADL && x < w - PADR) { g.beginPath(); g.moveTo(x, PADT); g.lineTo(x, PADT + ph); g.stroke(); } }
  g.setLineDash([]);
  if (opt("#o-err")) for (const e of M.events) {   // 錯誤（WARNING / CAUTION）與重開機
    const boot = e.name === "BOOT", bad = e.severity === "WARNING" || e.severity === "CAUTION";
    if (!boot && !bad) continue;
    const x = xOf(e.t_ms / 1000, w); if (x < PADL || x > w - PADR) continue;
    g.fillStyle = col(boot ? "blue" : e.severity === "WARNING" ? "red" : "amber");
    g.beginPath(); g.moveTo(x, PADT + ph); g.lineTo(x - 6, PADT + ph + 10); g.lineTo(x + 6, PADT + ph + 10); g.fill();
  }
  // 數據：每個序列各自縮放；左側刻度用第一個序列
  const i0 = Math.max(0, idxAt(T0)), i1 = Math.max(0, idxAt(T1));
  CFG.on.forEach((k, n) => {
    const arr = F[k]; if (!arr) return;
    let [lo, hi] = range(arr, i0, i1); if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.08, Y = (v) => PADT + ph - (v - lo + pad) / (hi - lo + 2 * pad) * ph;
    if (n === 0) {
      g.fillStyle = col("dim"); g.strokeStyle = col("k3");
      for (const v of [lo, (lo + hi) / 2, hi]) { g.beginPath(); g.moveTo(PADL, Y(v)); g.lineTo(w - PADR, Y(v)); g.stroke(); g.fillText(v.toFixed(Math.abs(hi) < 10 ? 2 : 1), 2, Y(v) + 4); }
    }
    g.strokeStyle = col(PALETTE[SERIES.findIndex((s) => s[0] === k) % PALETTE.length]); g.lineWidth = 1.5; g.beginPath();
    let pen = false;
    for (let i = i0; i <= i1; i++) {
      const v = arr[i]; if (v == null || (i > i0 && C.t_s[i] - C.t_s[i - 1] > 1)) { pen = false; if (v == null) continue; }
      const x = xOf(C.t_s[i], w); pen ? g.lineTo(x, Y(v)) : g.moveTo(x, Y(v)); pen = true;
    }
    g.stroke(); g.lineWidth = 1;
  });
  g.fillStyle = col("dim");   // 時間軸
  const step = [0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600].find((s) => (T1 - T0) / s < (w - PADL) / 90) ?? 1200;
  for (let t = Math.ceil(T0 / step) * step; t <= T1; t += step) {
    const x = xOf(t, w); g.fillText(opt("#o-pc") ? hms(pcTime(t)).slice(0, 8) : `${+t.toFixed(1)} s`, x - 14, h - 6);
    g.strokeStyle = col("k3"); g.beginPath(); g.moveTo(x, PADT + ph); g.lineTo(x, PADT + ph + 4); g.stroke();
  }
  const x = xOf(cur, w); g.strokeStyle = col("text"); g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, PADT - 4); g.lineTo(x, PADT + ph); g.stroke(); g.lineWidth = 1;   // 進度線
}
function renderLegend() {
  $("#rp-legend").replaceChildren(...CFG.on.map((k) => {
    const s = SERIES.find((x) => x[0] === k), v = valAt(k, cur);
    return el("div", { class: "li", title: "點一下調整濾波", onclick: seriesDialog },
      el("i", { style: `background:${col(PALETTE[SERIES.indexOf(s) % PALETTE.length])}` }), `${s[1]}${CFG.alpha[k] ? ` (α ${CFG.alpha[k]})` : ""}`,
      el("b", {}, v == null ? "—" : `${v.toFixed(2)} ${s[2]}`));
  }), el("div", { class: "msg" }, "點圖表跳到該時間；▲ 紅／黃 = 錯誤、藍 = 重開機"));
}
function seriesDialog() {
  const rows = SERIES.map(([k, zh, unit], i) => {
    const on = el("input", { type: "checkbox", checked: CFG.on.includes(k) });
    const out = el("b", {}, (CFG.alpha[k] ?? 0).toFixed(2));
    const a = el("input", { type: "range", min: 0, max: 0.98, step: 0.02, value: CFG.alpha[k] ?? 0, oninput: (e) => { out.textContent = (+e.target.value).toFixed(2); } });
    return { k, on, a, tr: el("tr", {}, el("td", {}, on), el("td", {}, el("i", { class: "swatch", style: `display:inline-block;width:14px;height:4px;background:${col(PALETTE[i % PALETTE.length])}` })),
      el("td", {}, zh), el("td", {}, unit), el("td", {}, el("div", { class: "row" }, a, out))) };
  });
  const apply = () => {
    CFG.on = rows.filter((r) => r.on.checked).map((r) => r.k);
    for (const r of rows) CFG.alpha[r.k] = +r.a.value;
    saveCfg(); filterAll(); drawAll(); closeModal();
  };
  openModal(el("h2", {}, "數據與濾波"), el("table", {}, el("tr", {}, ["", "", "數據", "單位", "濾波 α（0 = 原始，越大越平滑、延遲越大）"].map((x) => el("th", {}, x))), rows.map((r) => r.tr)),
    el("div", { class: "msg" }, "垂直加速度、水平位移由姿態估算（陀螺儀積分＋加速度修正）；垂直速度由氣壓高度微分。只影響畫面，不改檔案。"),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消"), el("button", { class: "primary", onclick: apply }, "套用")));
}

// ---------------------------------------------------------------------------
// 播放
// ---------------------------------------------------------------------------
let fed = -1;
function feedR3D() {   // 姿態依時間順序累積：往回跳時重新從頭計算
  const k = idxAt(cur);
  if (k < fed) { R3D.reset(); fed = -1; }
  for (let i = Math.max(0, fed + 1); i <= k; i++) {
    if (i && C.t_s[i] - C.t_s[i - 1] > 1) R3D.reset();
    R3D.feed(C.t_s[i] * 1000, { acc_g: [C.ax_g[i], C.ay_g[i], C.az_g[i]], gyro_dps: [C.gx_dps[i], C.gy_dps[i], C.gz_dps[i]], vel_ms: F.vel[i] });
  }
  fed = k;
  S.sensor = k >= 0 && Math.abs(C.t_s[k] - cur) < 0.5 ? { acc_g: [C.ax_g[k], C.ay_g[k], C.az_g[k]] } : null;
}
function drawAll() {
  feedR3D();
  renderInfo();   // 先建 #r3d-info，R3D.draw 會寫入
  R3D.draw(true);
  for (const c of document.querySelectorAll("#tiles canvas")) {
    const v = c.dataset.v, i = +c.dataset.i;
    if (v === "traj3d") drawTraj3d(c, i); else if (v === "traj2d") drawTraj2d(c, i); else if (v === "vec") drawVec(c); else if (v === "gauge") drawGauge(c);
  }
  drawChart(); renderLegend();
  $("#rp-time").textContent = `${fmtT(cur)}　${opt("#o-pc") ? hms(pcTime(cur)) : ""}`;
  $("#rp-slider").value = Math.round((cur - T0) / (T1 - T0) * 1000);
}
function seek(t) { cur = Math.max(T0, Math.min(T1, t)); drawAll(); }
function setRange() {
  const end = Math.max(...M.states.map((s) => (s.end_ms ?? 0) / 1000), N ? C.t_s[N - 1] : 1);
  if ($("#rp-range").value === "flight" && N) { T0 = Math.max(0, C.t_s[0] - 2); T1 = C.t_s[N - 1] + 2; } else { T0 = 0; T1 = end; }
  seek(cur < T0 || cur > T1 ? T0 : cur);
}
function loop(ts) {
  if (playing) { cur += (ts - lastFrame) / 1000 * speed; if (cur >= T1) { cur = T1; playing = false; $("#rp-play").textContent = "▶"; } drawAll(); }
  lastFrame = ts; requestAnimationFrame(loop);
}
const toggle = () => { if (cur >= T1) cur = T0; playing = !playing; $("#rp-play").textContent = playing ? "❚❚" : "▶"; };

async function boot() {
  if (!ID) return openModal(el("h2", {}, "沒有指定任務"), el("div", { class: "actions" }, el("a", { class: "button primary", href: "/archive" }, "到任務檔案室")));
  const pr = await (await fetch("/protocol.json")).json();
  for (const s of pr.enums.state) STATE_ID[s.name] = s.id;
  const r = await http("replay", { id: ID });
  if (r.result !== "OK") return openModal(el("h2", {}, "無法回放"), el("div", { class: "warnbox" }, r.zh), el("div", { class: "actions" }, el("a", { class: "button primary", href: "/archive" }, "到任務檔案室")));
  M = r.meta; C = r.cols; N = C.t_s.length;
  document.title = `回放 ${M.mission?.name ?? ID} — 任務檔案室`;
  derive(); filterAll();
  $("#rp-speed").append(...[0.25, 0.5, 1, 2, 4, 10].map((s) => el("option", { value: s, selected: s === 1 }, `${s}×`)));
  $("#rp-speed").onchange = (e) => { speed = +e.target.value; };
  $("#rp-play").onclick = toggle;
  $("#rp-back").onclick = () => seek(cur - 5);
  $("#rp-fwd").onclick = () => seek(cur + 5);
  $("#rp-slider").oninput = (e) => seek(T0 + (T1 - T0) * e.target.value / 1000);
  $("#rp-range").onchange = setRange;
  for (const id of ["#o-bg", "#o-bgmode", "#o-lbl", "#o-err", "#o-pc"]) $(id).onchange = drawAll;
  $("#rp-series").onclick = seriesDialog;
  const ch = $("#rp-chart");
  ch.onpointerdown = (e) => { const f = (m) => seek(tOf(m.offsetX, ch.clientWidth)); f(e); ch.setPointerCapture(e.pointerId); ch.onpointermove = f; ch.onpointerup = () => { ch.onpointermove = null; }; };
  $("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };
  document.addEventListener("keydown", (e) => {
    if (/INPUT|SELECT/.test(document.activeElement?.tagName) && e.key !== "Escape") return;
    if (e.key === " ") { e.preventDefault(); toggle(); } else if (e.key === "ArrowLeft") seek(cur - 5); else if (e.key === "ArrowRight") seek(cur + 5); else if (e.key === "Escape") closeModal();
  });
  addEventListener("resize", () => { R3D.touch(); drawAll(); });
  buildTiles(); setRange();
  requestAnimationFrame(loop);
}
boot();
