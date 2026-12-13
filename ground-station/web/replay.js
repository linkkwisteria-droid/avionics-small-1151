// 回放（06 §3）：版面固定。上 3/5＝任務資訊、3D 軌跡、3D 姿態、數值；下 2/5＝圖表設定、播放控制、圖表、滑桿。顏色與飛行控制室相同。
// 數據來自 data/<類別>/<任務編號>/<任務編號>.csv（export.py 轉出）與 .json（狀態、事件、開機、時間對照）。
// 濾波只在這個畫面（任務資訊下方的平滑滑桿：指數平滑，套用到全部圖表、數值與 3D），不改檔案。
// 速度、攻角、姿態與 3D 飛行控制室相同（rocket3d.js 估算）；位移從離架（進入 BOOST）的發射點開始算，水平位移只是粗估。
"use strict";
const ID = new URLSearchParams(location.search).get("id");
let M, C, N = 0;                   // 任務 JSON、CSV 欄位陣列、筆數
let T0 = 0, T1 = 1, cur = 0;       // 顯示範圍與游標（任務時間 s）
let playing = false, speed = 1, lastFrame = 0;
let vol = +(localStorage.getItem("replay.vol") ?? 0.6), tDeploy = null;   // 回放音效音量、開傘時間（s）
const STATE_ID = {};

// --- 給 rocket3d.js 用的最小環境 ---
const S = { sensor: null };
let tNow = 0;                      // R3D 看到的「現在」（推導數據時逐筆前進，播放時 = cur）
const pv = (name) => M?.params?.final?.[name] ?? null;
const stateAt = (t) => { let s = null; for (const x of M.states) if (x.t_ms / 1000 <= t) s = x; else break; return s; };
const stateId = () => STATE_ID[stateAt(tNow)?.state] ?? null;

// ---------------------------------------------------------------------------
// 推導數據（每筆一次）與濾波
// ---------------------------------------------------------------------------
let D = {}, F = {};                // 推導的數據、濾波後的數據（key → 陣列）
let AXN = [];                      // 世界軸名稱 [[X], [Y], [Z]]（依 IMU 朝上 / 正面軸）
function derive() {
  const K = ["vel", "vacc", "spd", "g", "aoa", "pitch", "azi", "vx", "vy", "vz", "gx", "gy", "gz", "px", "py", "pz", "hd", "agl"];
  for (const k of K) D[k] = new Array(N).fill(null);
  const tL = (M.summary?.boost_t_ms ?? Infinity) / 1000;   // 離架（進入 BOOST）＝位移的原點
  const iL = Math.max(0, idxAt(tL));
  const altL = C.altitude_m[iL] ?? C.altitude_m.find((v) => v != null) ?? 0;
  let v = 0, x = 0, y = 0;
  R3D.reset();
  for (let i = 0; i < N; i++) {
    const t = C.t_s[i], dt = i ? Math.min(0.1, t - C.t_s[i - 1]) : 0, h = C.altitude_m[i];
    if (i && C.t_s[i] - C.t_s[i - 1] > 1) R3D.reset();
    if (i && dt > 0 && h != null && C.altitude_m[i - 1] != null) v = 0.8 * v + 0.2 * (h - C.altitude_m[i - 1]) / dt;   // 氣壓高度微分
    D.vel[i] = v;
    tNow = t;
    const a = [C.ax_g[i], C.ay_g[i], C.az_g[i]];
    R3D.feed(t * 1000, { acc_g: a, gyro_dps: [C.gx_dps[i], C.gy_dps[i], C.gz_dps[i]], vel_ms: v });
    const w = R3D.world(a) ?? [0, 0, 1], mo = R3D.motion(), at = R3D.attitude();
    [D.gx[i], D.gy[i], D.gz[i]] = w;
    D.vacc[i] = w[2] - 1; D.g[i] = Math.hypot(...a);
    D.spd[i] = mo.speed; D.aoa[i] = mo.aoa; D.pitch[i] = at.el; D.azi[i] = at.az;
    if (mo.v) [D.vx[i], D.vy[i], D.vz[i]] = mo.v;
    if (t >= tL && dt > 0 && mo.v) { x += mo.v[0] * dt; y += mo.v[1] * dt; }
    D.px[i] = x; D.py[i] = y; D.hd[i] = Math.hypot(x, y);
    D.agl[i] = h != null ? h - altL : null;
    D.pz[i] = t >= tL ? D.agl[i] : 0;
  }
  R3D.reset();
  AXN = R3D.worldAxes();
}
const raw = (k) => D[k] ?? C[k];
const CSV_NUM = ["ax_g", "ay_g", "az_g", "gx_dps", "gy_dps", "gz_dps", "pressure_hpa", "temperature_c", "altitude_m", "vbat_v"];
function filterAll() {   // 全部數據同一個指數平滑：y = α·y + (1 − α)·x（中斷超過 1 s 重新開始）
  const a = SMOOTH.a;
  F = {};
  for (const k of [...Object.keys(D), ...CSV_NUM]) {
    const src = raw(k), out = new Array(N);
    let y = null;
    for (let i = 0; i < N; i++) { const x = src[i]; if (x == null) { out[i] = null; continue; } y = y == null || (i && C.t_s[i] - C.t_s[i - 1] > 1) ? x : a * y + (1 - a) * x; out[i] = y; }
    F[k] = out;
  }
}
const idxAt = (t) => { let lo = 0, hi = N - 1; if (!N) return -1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (C.t_s[m] <= t) lo = m; else hi = m - 1; } return lo; };
const valAt = (k, t = cur) => { const i = idxAt(t); return i < 0 || Math.abs(C.t_s[i] - t) > 0.5 ? null : F[k]?.[i] ?? null; };
const fix = (v, d, unit = "") => v == null ? "—" : `${v.toFixed(d)}${unit ? " " + unit : ""}`;

// 任務時間 → 電腦時間（每段開機各自的對照；算不出來回 null，畫面顯示 ?）
function pcTime(t) {
  const ms = t * 1000;
  let seg = null; for (const s of M.time_segments ?? []) if (s.from_ms <= ms) seg = s;
  return seg?.offset_ms != null ? new Date(seg.offset_ms + ms) : null;
}
const hms = (d) => d ? d.toLocaleTimeString("zh-TW", { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0").slice(0, 1) : "?";
const fmtT = (t) => `T+${String(Math.floor(t / 60)).padStart(2, "0")}:${(t % 60).toFixed(2).padStart(5, "0")}`;

// ---------------------------------------------------------------------------
// 上：任務資訊（點開看詳細）
// ---------------------------------------------------------------------------
const kv = (rows) => el("div", { class: "kv" }, rows.flatMap(([k, v]) => [el("span", {}, k), el("b", {}, v ?? "—")]));
function renderInfo() {
  const mi = M.mission ?? {}, st = stateAt(cur);
  $("#rp-info").replaceChildren(
    el("h1", { title: mi.name }, mi.name || "（未命名任務）"),
    el("div", { class: "sub" }, `${mi.purpose_zh ?? ""} · ${fmtId(M.id)}`),
    kv([["地點", mi.location || null], ["負責人", mi.lead], ["裝置", mi.device], ["天氣", mi.weather || "（未記錄）"],
      ["模擬", M.simulation ? `${M.simulation.folder}/${M.simulation.sim}` : null],
      ["狀態", st ? `${st.zh}` : null], ["最高海拔", fix(M.summary?.max_alt_m, 1, "m")]]),
    el("div", { class: "u more" }, "點一下看詳細資訊"));
}
function infoDialog() {
  const mi = M.mission ?? {}, sm = M.summary ?? {}, fl = M.files ?? {};
  const dur = (s) => s.end_ms != null ? `${((s.end_ms - s.t_ms) / 1000).toFixed(2)} s` : "—";
  const bad = (M.events ?? []).filter((e) => e.severity === "WARNING" || e.severity === "CAUTION");
  openModal(el("h2", {}, `任務資訊　${mi.name || "（未命名）"}`),
    el("div", { class: "cols2" },
      el("div", {},
        el("h3", {}, "任務"),
        kv([["任務編號", M.id], ["類型", mi.purpose_zh], ["建立時間", fmtId(M.id)], ["地點", mi.location || null], ["負責人", mi.lead], ["裝置", mi.device],
          ["天氣", mi.weather || "（未記錄）"], ["模擬", M.simulation ? `${M.simulation.folder}/${M.simulation.sim}` : null]]),
        el("h3", {}, "統計"),
        kv([["任務長度", fix(sm.duration_s, 1, "s")], ["頂點（航電判定）", fix(sm.apogee_m, 1, "m")], ["最高海拔", fix(sm.max_alt_m, 1, "m")],
          ["最大垂直速度", fix(sm.max_vel_ms, 1, "m/s")], ["最大加速度", fix(sm.max_acc_g, 2, "g")], ["離架（BOOST）", sm.boost_t_ms != null ? fmtT(sm.boost_t_ms / 1000) : null],
          ["點火", sm.pyro ? `${sm.pyro.name}` : "沒有"]]),
        el("h3", {}, "檔案"),
        kv([["原始檔", `${fl.bin}（${((fl.bin_size ?? 0) / 1024).toFixed(1)} kB）`], ["CRC32", fl.bin_crc32?.toString(16)], ["損壞的 frame", fl.bad_frames], ["感測器筆數", fl.sensor_rows],
          ["匯出格式", M.format]])),
      el("div", {},
        el("h3", {}, "狀態"),
        el("table", {}, el("tr", {}, ["狀態", "開始", "持續"].map((h) => el("th", {}, h))),
          M.states.map((s) => el("tr", {}, el("td", {}, `${s.zh}（${s.state}）`), el("td", { class: "en" }, fmtT(s.t_ms / 1000)), el("td", { class: "en" }, dur(s))))),
        el("h3", {}, `錯誤與警告（${bad.length}）`),
        bad.length ? el("table", {}, bad.map((e) => el("tr", {}, el("td", { class: "en" }, fmtT(e.t_ms / 1000)), el("td", {}, e.severity), el("td", {}, e.zh)))) : el("div", { class: "u" }, "沒有"),
        (M.boots ?? []).length ? [el("h3", {}, "重開機"), kv(M.boots.map((b) => [fmtT(b.t_ms / 1000), `電腦 ${hms(b.pc_unix_ms != null ? new Date(b.pc_unix_ms) : null)}，關機 ${b.off_s ?? "?"} s`]))] : null)),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 上：數值（只有數值與單位）
// ---------------------------------------------------------------------------
const VALS = () => [   // 名稱、key、小數、單位
  ["海拔", "altitude_m", 1, "m"], ["離地高度", "agl", 1, "m"], ["氣壓", "pressure_hpa", 2, "hPa"], ["溫度", "temperature_c", 1, "°C"], ["電池電壓", "vbat_v", 2, "V"],
  ["垂直速度", "vel", 1, "m/s"], ["垂直加速度", "vacc", 2, "g"], ["速度", "spd", 1, "m/s"], ["G 值", "g", 2, "g"], ["攻角", "aoa", 0, "°"],
  ["加速度 x", "ax_g", 2, "g"], ["加速度 y", "ay_g", 2, "g"], ["加速度 z", "az_g", 2, "g"],
  ["角速度 x", "gx_dps", 1, "°/s"], ["角速度 y", "gy_dps", 1, "°/s"], ["角速度 z", "gz_dps", 1, "°/s"],
  ["俯仰角", "pitch", 1, "°"], ["方位角", "azi", 0, "°"],
  [`位移 ${AXN[0]?.[0] ?? "X"}`, "px", 1, "m"], [`位移 ${AXN[1]?.[0] ?? "Y"}`, "py", 1, "m"], ["垂直位移", "pz", 1, "m"],
];
function buildVals() {
  $("#rp-vals").replaceChildren(...VALS().map(([zh, k]) => el("div", { class: "vr" }, el("span", {}, zh), el("b", { id: `v-${k}` }), el("i", { id: `u-${k}` }))));
}
function renderVals() {
  for (const [, k, d, unit] of VALS()) { $(`#v-${k}`).textContent = fixw(valAt(k), d, 7); $(`#u-${k}`).textContent = unit; }
}

// ---------------------------------------------------------------------------
// 上：3D 軌跡（從發射點開始；與 3D 姿態同一個世界座標，軸名依 IMU 朝上 / 正面軸）
// ---------------------------------------------------------------------------
const TJ = { ...R3D.DEFAULT_VIEW, zoom: 1 };
const ctx2d = (c) => {
  const dpr = devicePixelRatio, w = c.clientWidth, h = c.clientHeight;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
  const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return [g, w, h];
};
function niceStep(span, n) { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((x) => x * p).find((x) => x >= raw); }
function drawTraj() {
  const c = $("#traj"), [g, w, h] = ctx2d(c), k = idxAt(cur);
  g.fillStyle = col("k0"); g.fillRect(0, 0, w, h);
  if (!N || !w || !h) return;
  const X = F.px, Y = F.py, Z = F.pz, fs = 13, TXT = 22;   // 軌跡與向量用平滑後的數據
  let lo = [0, 0, 0], hi = [0, 0, 0];
  for (let i = 0; i < N; i++) [X[i], Y[i], Z[i] ?? 0].forEach((v, j) => { lo[j] = Math.min(lo[j], v); hi[j] = Math.max(hi[j], v); });
  const ext = Math.max(5, ...hi.map((v, j) => v - lo[j]));
  hi = hi.map((v, j) => Math.max(v, lo[j] + ext * 0.2));
  const ctr = lo.map((v, j) => (v + hi[j]) / 2), R = Math.hypot(...hi.map((v, j) => (v - lo[j]) / 2)) || 1;
  const cam = R3D.camOf(TJ, ctr), H3 = h - 2 * TXT, sc = Math.min(w, H3) / (2 * R) * 0.95 * TJ.zoom;
  const pr = (p) => { const [x, y] = cam(p); return [w / 2 + x * sc, TXT + H3 / 2 - y * sc]; };
  const L = (a, b, color, wd = 1, dash = []) => { const A = pr(a), B = pr(b); g.strokeStyle = color; g.lineWidth = wd; g.setLineDash(dash); g.beginPath(); g.moveTo(...A); g.lineTo(...B); g.stroke(); g.setLineDash([]); };
  // 地面（水平面）網格，含原點
  const gx0 = Math.min(lo[0], 0), gx1 = Math.max(hi[0], 0), gy0 = Math.min(lo[1], 0), gy1 = Math.max(hi[1], 0);
  const st = niceStep(Math.max(gx1 - gx0, gy1 - gy0), 6), ax0 = Math.floor(gx0 / st) * st, ax1 = Math.ceil(gx1 / st) * st, ay0 = Math.floor(gy0 / st) * st, ay1 = Math.ceil(gy1 / st) * st;
  for (let v = ax0; v <= ax1 + 1e-9; v += st) L([v, ay0, 0], [v, ay1, 0], col("A"));
  for (let v = ay0; v <= ay1 + 1e-9; v += st) L([ax0, v, 0], [ax1, v, 0], col("A"));
  // 座標軸：水平兩軸畫正負兩邊，垂直軸只畫正向
  g.font = `bold ${fs}px monospace`;
  const lab = (p, s, cc) => { const P = pr(p); g.fillStyle = cc; g.fillText(s, P[0] + 3, P[1] - 3); };
  [[0, ax0, ax1], [1, ay0, ay1]].forEach(([j, a, b]) => {
    const [n, cc] = AXN[j], e0 = [0, 0, 0], e1 = [0, 0, 0]; e0[j] = a; e1[j] = b;
    L(e0, e1, cc, 2); lab(e1, n, cc); lab(e0, R3D.neg(n), cc);
  });
  const zt = Math.max(hi[2], st) * 1.05; L([0, 0, 0], [0, 0, zt], AXN[2][1], 2); lab([0, 0, zt], AXN[2][0], AXN[2][1]);
  g.fillStyle = col("dim"); g.font = `${fs}px monospace`; g.fillText(`格 ${+st.toFixed(2)} m`, 6, h - 6 - TXT);
  // 軌跡：全程灰、已經過的黃；狀態改變點
  const path = (i1, color, wd) => { g.strokeStyle = color; g.lineWidth = wd; g.beginPath(); for (let i = 0; i <= i1; i++) (i ? g.lineTo : g.moveTo).call(g, ...pr([X[i], Y[i], Z[i] ?? 0])); g.stroke(); };
  path(N - 1, col("k5"), 1); if (k >= 0) path(k, col("amber"), 2);
  for (const s of M.states) {
    const j = idxAt(s.t_ms / 1000); if (j < 0 || j > k || Math.abs(C.t_s[j] - s.t_ms / 1000) > 0.5) continue;
    const p = pr([X[j], Y[j], Z[j] ?? 0]); g.fillStyle = stateColor(s.state); g.beginPath(); g.arc(...p, 4, 0, 7); g.fill();
  }
  // 目前位置：投影到地面的虛線、速度（白）與 G 值（黃）向量
  let gm = null, vm = null;
  if (k >= 0) {
    const P = [X[k], Y[k], Z[k] ?? 0];
    L(P, [P[0], P[1], 0], col("dim"), 1, [4, 4]);
    const vec = (v, m, kk, color) => {
      if (!(m > 1e-3)) return;
      const len = R * 0.45 * Math.tanh(m / kk) / TJ.zoom, T = P.map((p, j) => p + v[j] / m * len), A = pr(P), B = pr(T);
      g.strokeStyle = g.fillStyle = color; g.lineWidth = 3; g.beginPath(); g.moveTo(...A); g.lineTo(...B); g.stroke(); R3D.arrowHead(g, A, B, 11);
    };
    const gv = [F.gx[k], F.gy[k], F.gz[k]], vv = [F.vx[k], F.vy[k], F.vz[k]];
    gm = F.g[k]; vm = vv[0] == null ? null : Math.hypot(...vv);
    if (gv[0] != null) vec(gv, Math.hypot(...gv), 3, col("amber"));
    if (vm != null) vec(vv, vm, 30, col("text"));
    g.fillStyle = col("text"); g.beginPath(); g.arc(...pr(P), 5, 0, 7); g.fill();
  }
  // 上方：數值；下方：水平兩軸的速度與位移分量
  const row = (y, parts) => {
    g.font = `bold ${fs}px monospace`;
    const gap = 16, ws = parts.map(([t]) => g.measureText(t).width), tot = ws.reduce((s, v) => s + v, 0) + gap * (parts.length - 1);
    const f = Math.min(1, (w - 8) / tot); g.font = `bold ${fs * f}px monospace`;
    let x = (w - tot * f) / 2; parts.forEach(([t, cc], i) => { g.fillStyle = cc; g.fillText(t, x, y); x += (ws[i] + gap) * f; });
  };
  row(TXT - 7, [[`G ${fix(gm, 2, "g")}`, col("amber")], [`速度 ${fix(vm, 1, "m/s")}`, col("text")], [`攻角 ${fix(k >= 0 ? F.aoa[k] : null, 0, "°")}`, col("text")]]);
  const comp = (j) => `${AXN[j][0]}　速度 ${fix(k >= 0 ? [F.vx, F.vy][j][k] : null, 1, "m/s")}　位移 ${fix(k >= 0 ? [X, Y][j][k] : null, 1, "m")}`;
  row(h - 7, [[comp(0), AXN[0][1]], [comp(1), AXN[1][1]]]);
}

// ---------------------------------------------------------------------------
// 下：圖表（7 種，按鈕切換；不同單位左右各一條縱軸，各自自動縮放）
// ---------------------------------------------------------------------------
const CHARTS = {   // 名稱、線：[key、名稱、單位、顏色（col 名稱或 x / y / z）]；baro：一條海拔線，左軸換算成氣壓
  baro: ["氣壓高度", [["altitude_m", "海拔", "m", "text"]], "baro"],
  vert: ["垂直速度、垂直加速度", [["vel", "垂直速度", "m/s", "amber"], ["vacc", "垂直加速度", "g", "text"]]],
  spdg: ["速度、G 值", [["spd", "速度", "m/s", "amber"], ["g", "G 值", "g", "text"]]],
  acc: ["三軸加速度", [["ax_g", "x", "g", "x"], ["ay_g", "y", "g", "y"], ["az_g", "z", "g", "z"]]],
  gyro: ["三軸角速度", [["gx_dps", "x", "°/s", "x"], ["gy_dps", "y", "°/s", "y"], ["gz_dps", "z", "°/s", "z"]]],
  tp: ["溫度、氣壓", [["temperature_c", "溫度", "°C", "amber"], ["pressure_hpa", "氣壓", "hPa", "text"]]],
  disp: ["水平位移、垂直位移", [["hd", "水平位移", "m", "amber"], ["pz", "垂直位移", "m", "text"]]],
};
const CHART = { k: localStorage.getItem("replay.chart") ?? "baro" };
if (!CHARTS[CHART.k]) CHART.k = "baro";
const SMOOTH = { a: +(localStorage.getItem("replay.smooth") ?? 0) };
const lineCol = (c) => ({ x: XYZ()[0], y: XYZ()[1], z: XYZ()[2] }[c] ?? col(c));
const STATE_COL = { IDLE: "k6", STANDBY: "dim", ARMED: "amber", BOOST: "red", COAST: "pink", APOGEE: "violet", DESCENT_CHUTE: "blue", DESCENT_FREEFALL: "cyan", LANDED: "green", RECOVERED: "lime", COMPLETE: "k6" };
const stateColor = (s) => col(STATE_COL[s] ?? "dim");
const PADT = 22, PADB = 26;
let PADL = 64, PADR = 64;
const xOf = (t, w) => PADL + (t - T0) / (T1 - T0) * (w - PADL - PADR);
const tOf = (x, w) => T0 + (x - PADL) / (w - PADL - PADR) * (T1 - T0);
function fit(keys, i0, i1) {   // 可見範圍內的最小、最大值，上下各留 10%
  let lo = Infinity, hi = -Infinity;
  for (const k of keys) for (let i = i0; i <= i1; i++) { const v = F[k][i]; if (v != null) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
  if (!isFinite(lo)) [lo, hi] = [0, 1];
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.1; return [lo - pad, hi + pad];
}
function drawChart() {
  const c = $("#rp-chart"), [g, w, h] = ctx2d(c), ph = h - PADT - PADB;
  if (!w || !h) return;
  const [, lines, mode] = CHARTS[CHART.k], unitsOf = [...new Set(lines.map((l) => l[2]))];
  const two = mode === "baro" || unitsOf.length > 1;
  PADL = 64; PADR = two ? 64 : 12;
  g.font = "13px sans-serif";
  M.states.forEach((s) => {   // 狀態背景與名稱（固定）
    const a = Math.max(T0, s.t_ms / 1000), b = Math.min(T1, (s.end_ms ?? T1 * 1000) / 1000); if (b <= a) return;
    g.fillStyle = stateColor(s.state) + "26"; g.fillRect(xOf(a, w), PADT, xOf(b, w) - xOf(a, w), ph);
    if (xOf(b, w) - xOf(a, w) > 40) { g.fillStyle = col("dim"); g.fillText(s.zh, xOf(a, w) + 4, PADT + 14); }
  });
  g.setLineDash([4, 4]); g.strokeStyle = col("k6");   // 狀態改變的虛線
  for (const s of M.states) { const x = xOf(s.t_ms / 1000, w); if (x > PADL && x < w - PADR) { g.beginPath(); g.moveTo(x, PADT); g.lineTo(x, PADT + ph); g.stroke(); } }
  g.setLineDash([]);
  for (const e of M.events) {   // 錯誤（WARNING / CAUTION）與重開機（固定）
    const boot = e.name === "BOOT", bad = e.severity === "WARNING" || e.severity === "CAUTION";
    if (!boot && !bad) continue;
    const x = xOf(e.t_ms / 1000, w); if (x < PADL || x > w - PADR) continue;
    g.fillStyle = col(boot ? "blue" : e.severity === "WARNING" ? "red" : "amber");
    g.beginPath(); g.moveTo(x, PADT + ph); g.lineTo(x - 6, PADT + ph + 10); g.lineTo(x + 6, PADT + ph + 10); g.fill();
  }
  // 縱軸：單位相同共用一條；不同單位左右各一條、各自縮放（線都落在圖中）。baro：右軸海拔、左軸同一條格線的氣壓
  const i0 = Math.max(0, idxAt(T0)), i1 = Math.max(0, idxAt(T1));
  const groups = mode === "baro" ? [lines] : unitsOf.map((u) => lines.filter((l) => l[2] === u));
  const qi = mode === "baro" ? C.pressure_hpa.findIndex((p, i) => p != null && C.altitude_m[i] != null) : -1;
  const qnh = qi >= 0 ? hpaToQnh(C.pressure_hpa[qi], C.altitude_m[qi]) : null;
  g.font = "13px monospace";
  groups.forEach((grp, a) => {
    const [L, H] = fit(grp.map((l) => l[0]), i0, i1), Y = (v) => PADT + (H - v) / (H - L) * ph;
    const st = niceStep(H - L, 4), dec = Math.max(0, -Math.floor(Math.log10(st) + 1e-9) + (st / 10 ** Math.floor(Math.log10(st)) === 2.5 ? 1 : 0));
    for (let v = Math.ceil(L / st) * st; v <= H + 1e-9; v += st) {
      const y = Y(v), s = v.toFixed(dec);
      if (a === 0) { g.strokeStyle = col("k3"); g.beginPath(); g.moveTo(PADL, y); g.lineTo(w - PADR, y); g.stroke(); }
      if (mode === "baro") {
        const p = qnh ? altToHpa(v, qnh).toFixed(1) : "—";
        g.fillStyle = col("amber"); g.fillText(p, 4, y + 4); g.fillStyle = col("text"); g.fillText(s, w - PADR + 6, y + 4);
      } else {
        g.fillStyle = two ? lineCol(grp[0][3]) : col("dim");
        g.fillText(s, a === 0 ? 4 : w - PADR + 6, y + 4);
      }
    }
    for (const [k, , , cc] of grp) {
      const arr = F[k]; g.strokeStyle = lineCol(cc); g.lineWidth = 1.6; g.beginPath();
      let pen = false;
      for (let i = i0; i <= i1; i++) {
        const v = arr[i]; if (v == null || (i > i0 && C.t_s[i] - C.t_s[i - 1] > 1)) { pen = false; if (v == null) continue; }
        const x = xOf(C.t_s[i], w); pen ? g.lineTo(x, Y(v)) : g.moveTo(x, Y(v)); pen = true;
      }
      g.stroke(); g.lineWidth = 1;
    }
  });
  // 軸單位（上方左右）
  g.font = "13px sans-serif";
  const ul = mode === "baro" ? ["hPa", "m"] : unitsOf, uc = mode === "baro" ? [col("amber"), col("text")] : groups.map((grp) => two ? lineCol(grp[0][3]) : col("dim"));
  g.fillStyle = uc[0]; g.fillText(ul[0], 4, 14);
  if (two) { g.fillStyle = uc[1]; g.fillText(ul[1], w - PADR + 6, 14); }
  // 時間軸：每個刻度都是任務時間
  g.fillStyle = col("dim"); g.font = "13px monospace";
  const step = [0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600].find((s) => (T1 - T0) / s < (w - PADL - PADR) / 80) ?? 1200;
  for (let t = Math.ceil(T0 / step) * step; t <= T1; t += step) {
    const x = xOf(t, w); g.fillText(`${+t.toFixed(1)} s`, x - 14, h - 6);
    g.strokeStyle = col("k3"); g.beginPath(); g.moveTo(x, PADT + ph); g.lineTo(x, PADT + ph + 4); g.stroke();
  }
  const x = xOf(cur, w); g.strokeStyle = col("text"); g.lineWidth = 1.5; g.beginPath(); g.moveTo(x, PADT - 4); g.lineTo(x, PADT + ph); g.stroke(); g.lineWidth = 1;   // 進度線
}
function renderLegend() {   // 圖例＋目前數值
  const [, lines, mode] = CHARTS[CHART.k];
  const rows = lines.map(([k, zh, unit, cc]) => el("div", { class: "li" }, el("i", { style: `background:${lineCol(cc)}` }), zh, el("b", {}, fix(valAt(k), unit === "°/s" ? 1 : 2, unit))));
  if (mode === "baro") rows.push(el("div", { class: "li" }, el("i", { style: `background:${col("amber")}` }), "氣壓（左軸）", el("b", {}, fix(valAt("pressure_hpa"), 2, "hPa"))));
  $("#rp-lines").replaceChildren(...rows);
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
    tNow = C.t_s[i];
    R3D.feed(C.t_s[i] * 1000, { acc_g: [F.ax_g[i], F.ay_g[i], F.az_g[i]], gyro_dps: [F.gx_dps[i], F.gy_dps[i], F.gz_dps[i]], vel_ms: F.vel[i] });   // 3D 也用平滑後的數據
  }
  fed = k; tNow = cur;
  S.sensor = k >= 0 && Math.abs(C.t_s[k] - cur) < 0.5 ? { acc_g: [F.ax_g[k], F.ay_g[k], F.az_g[k]] } : null;
}
function drawAll() {
  feedR3D();
  renderInfo(); renderVals();
  R3D.touch(); R3D.draw(true);
  drawTraj(); drawChart(); renderLegend();
  $("#rp-t").textContent = fmtT(cur);
  $("#rp-pc").textContent = hms(pcTime(cur));
  $("#rp-slider").value = Math.round((cur - T0) / (T1 - T0) * 1000);
}
function seek(t) { cur = Math.max(T0, Math.min(T1, t)); drawAll(); }
function setRange() {
  const end = Math.max(...M.states.map((s) => (s.end_ms ?? 0) / 1000), N ? C.t_s[N - 1] : 1);
  if ($("#rp-range").value === "flight" && N) { T0 = Math.max(0, C.t_s[0] - 2); T1 = C.t_s[N - 1] + 2; } else { T0 = 0; T1 = end; }
  seek(cur < T0 || cur > T1 ? T0 : cur);
}
// 回放音效（sound.js）：BOOST 發動機聲；飛行中（BOOST..DESCENT）風聲隨速度（60 m/s = 最大）；經過開傘時間「砰」一聲
const FLY = ["BOOST", "COAST", "APOGEE", "DESCENT_FREEFALL", "DESCENT_CHUTE"];
function sound(prev) {
  if (!playing || !vol) return SND.stop();
  const st = stateAt(cur)?.state, spd = Math.abs(valAt("spd") ?? valAt("vel") ?? 0);
  SND.flight({ engine: st === "BOOST", wind: FLY.includes(st) ? spd / 60 : 0, vol });
  if (tDeploy != null && prev < tDeploy && cur >= tDeploy && speed <= 4) SND.chute(vol);
}
function loop(ts) {
  if (playing) {
    const prev = cur;
    cur += (ts - lastFrame) / 1000 * speed;
    if (cur >= T1) { cur = T1; playing = false; $("#rp-play").textContent = "▶"; }
    sound(prev); drawAll();
  }
  lastFrame = ts; requestAnimationFrame(loop);
}
const toggle = () => { if (cur >= T1) cur = T0; playing = !playing; $("#rp-play").textContent = playing ? "❚❚" : "▶"; if (!playing) SND.stop(); };

async function boot() {
  if (!new URLSearchParams(location.search).has("embed")) return location.replace(ID ? `/archive?id=${ID}` : "/archive");   // 回放只在任務檔案室的螢幕裡
  const back = el("div", { class: "actions" }, el("a", { class: "button primary", href: "/archive", target: "_top" }, "到任務檔案室"));
  if (!ID) return openModal(el("h2", {}, "沒有指定任務"), back);
  const pr = await (await fetch("/protocol.json")).json();
  for (const s of pr.enums.state) STATE_ID[s.name] = s.id;
  const r = await http("replay", { id: ID });
  if (r.result !== "OK") return openModal(el("h2", {}, "無法回放"), el("div", { class: "warnbox" }, r.zh), back);
  M = r.meta; C = r.cols; N = C.t_s.length;
  document.title = `回放 ${M.mission?.name ?? ID} — 任務檔案室`;
  derive(); filterAll(); buildVals();
  // 開傘時間：點火事件（RECOVERY_FIRE；HIL / SIL 沒開 RECOVERY_ENABLE 時用 RECOVERY_WOULD_FIRE），沒有就用第一次進入 DESCENT_CHUTE
  const fire = M.events?.find((e) => e.name === "RECOVERY_FIRE") ?? M.events?.find((e) => e.name === "RECOVERY_WOULD_FIRE");
  const ch0 = M.states?.find((s) => s.state === "DESCENT_CHUTE");
  tDeploy = fire ? fire.t_ms / 1000 : ch0 ? ch0.t_ms / 1000 : null;
  const vs = $("#rp-vol"); vs.value = vol;
  vs.oninput = () => { vol = +vs.value; localStorage.setItem("replay.vol", vol); if (!vol) SND.stop(); };
  // 圖表設定：選圖表、平滑
  $("#rp-chartsel").append(...Object.entries(CHARTS).map(([k, [zh]]) => el("option", { value: k, selected: k === CHART.k }, zh)));
  $("#rp-chartsel").onchange = (e) => { CHART.k = e.target.value; localStorage.setItem("replay.chart", CHART.k); drawAll(); };
  const sm = $("#rp-smooth"), smv = $("#rp-smv"), showSm = () => { smv.textContent = SMOOTH.a ? `α ${SMOOTH.a.toFixed(2)}` : "原始"; };
  sm.value = SMOOTH.a; showSm();
  sm.oninput = () => { SMOOTH.a = +sm.value; localStorage.setItem("replay.smooth", SMOOTH.a); showSm(); filterAll(); R3D.reset(); fed = -1; drawAll(); };   // 3D 依平滑後的數據重算
  // 播放控制
  $("#rp-speed").append(...[0.25, 0.5, 1, 2, 4, 10].map((s) => el("option", { value: s, selected: s === 1 }, `${s}×`)));
  $("#rp-speed").onchange = (e) => { speed = +e.target.value; };
  $("#rp-play").onclick = toggle;
  $("#rp-back").onclick = () => seek(cur - 5);
  $("#rp-fwd").onclick = () => seek(cur + 5);
  $("#rp-slider").oninput = (e) => seek(T0 + (T1 - T0) * e.target.value / 1000);
  $("#rp-range").onchange = setRange;
  // 3D：拖曳旋轉、預設視角；軌跡另可縮放（按鈕或滾輪）
  R3D.bind($("#rocket3d"));
  $("#at-home").onclick = () => R3D.home();
  R3D.drag($("#traj"), TJ, drawTraj);
  const zoom = (f) => { TJ.zoom = Math.max(0.2, Math.min(20, TJ.zoom * f)); drawTraj(); };
  $("#tj-in").onclick = () => zoom(1.25); $("#tj-out").onclick = () => zoom(0.8);
  $("#traj").onwheel = (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.1 : 0.91); };
  $("#tj-home").onclick = () => { Object.assign(TJ, R3D.DEFAULT_VIEW, { zoom: 1 }); drawTraj(); };
  $("#rp-info").onclick = infoDialog;
  const ch = $("#rp-chart");
  ch.onpointerdown = (e) => { const f = (m) => seek(tOf(m.offsetX, ch.clientWidth)); f(e); ch.setPointerCapture(e.pointerId); ch.onpointermove = f; ch.onpointerup = () => { ch.onpointermove = null; }; };
  $("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };
  document.addEventListener("keydown", (e) => {
    if (/INPUT|SELECT/.test(document.activeElement?.tagName) && e.key !== "Escape") return;
    if (e.key === " ") { e.preventDefault(); toggle(); } else if (e.key === "ArrowLeft") seek(cur - 5); else if (e.key === "ArrowRight") seek(cur + 5); else if (e.key === "Escape") closeModal();
  });
  addEventListener("resize", drawAll);
  setRange();
  requestAnimationFrame(loop);
}
boot();
