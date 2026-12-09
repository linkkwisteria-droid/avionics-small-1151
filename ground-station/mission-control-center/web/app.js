// MCC 最小版前端。狀態以後端（= 航電）為準；所有名稱、範圍、單位都從 /protocol.json（protocol.yaml）查表。
"use strict";
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e[k] = v; else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
// 顏色一律來自 style.css 的 :root（canvas 也一樣），JS 不另外寫色碼
const col = (n) => (col[n] ??= getComputedStyle(document.documentElement).getPropertyValue("--" + n).trim());
const XYZ = () => ["red", "green", "blue"].map(col);   // x / y / z 軸：大螢幕圖表、3D 共用
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ---------------------------------------------------------------------------
// 協定查表
// ---------------------------------------------------------------------------
let PR, S = { params: {}, texts: [], link: { active: "NONE" } };
const P = {}, PN = {}, CMD = {}, EN = {}, ENI = {};
const LOCK_STATES = [2, 3, 4, 5, 6, 7, 8, 9];      // ARMED..RECOVERED（params.lock）
const COMMANDER = 0xff;

function indexProtocol() {
  for (const p of PR.params) { P[p.id] = p; PN[p.name] = p; }
  for (const c of PR.commands) CMD[c.name] = c;
  for (const [k, vs] of Object.entries(PR.enums)) { EN[k] = {}; ENI[k] = {}; for (const v of vs) { EN[k][v.id] = v; ENI[k][v.name] = v.id; } }
}
const statusBits = () => PR.records.find((r) => r.name === "STATUS").fields.find((f) => f.name === "flags").bits;
const flag = (name) => S.status ? !!(S.status.flags >> statusBits().indexOf(name) & 1) : false;
const stateId = () => S.status ? S.status.state : null;
const stateName = (id) => EN.state[id]?.name ?? "—";
const pv = (name) => S.params[PN[name].id] ?? null;
const locked = (p) => p.lock && LOCK_STATES.includes(stateId());
const missionActive = () => !!S.header && stateId() != null && stateId() !== 0 && stateId() !== 10;
const authOn = () => missionActive() && !!S.header.auth_enabled;
const operators = () => S.texts.filter((t) => t.field === 3).map((t, i) => ({ id: i + 1, name: t.text }));
const opName = (id) => id === COMMANDER ? "指揮組" : id === 0 ? "系統" : operators().find((o) => o.id === id)?.name ?? `#${id}`;
const allowed = (cmd) => { const c = CMD[cmd]; return !c?.states || c.states.includes(stateName(stateId())); };

function decimals(scale) { return !scale || scale >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(scale))); }
function fmtParam(p, raw) {
  if (raw == null) return "—";
  if (p.type === "bool") return raw ? "ON" : "OFF";
  if (String(p.type).startsWith("enum:")) return EN[p.type.slice(5)][raw]?.zh ?? raw;
  const v = p.scale ? (raw * p.scale).toFixed(decimals(p.scale)) : raw;
  return p.unit ? `${v} ${p.unit}` : String(v);
}

// ---------------------------------------------------------------------------
// 後端連線
// ---------------------------------------------------------------------------
let sock, rid = 0;
const waiting = {};
function api(msg) {
  return new Promise((res) => {
    if (!sock || sock.readyState !== 1) return res({ result: "NO_LINK", zh: "MCC 後端未連線" });
    msg.rid = ++rid; waiting[rid] = res; sock.send(JSON.stringify(msg));
  });
}
const cmd = (name, args, auth = {}) => api({ k: "cmd", name, args, ...auth });

function connectBackend() {
  sock = new WebSocket(`ws://${location.host}/ws`);
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.k === "reply") { waiting[m.rid]?.(m); delete waiting[m.rid]; return; }
    for (const it of m.items) onItem(it);
  };
  sock.onclose = () => { termLog("WARNING", "與 MCC 後端的連線中斷（python mcc.py 是否還在執行？），2 s 後重試"); setTimeout(connectBackend, 2000); };
}

function onItem(it) {
  if (it.k === "state") { S = it; renderAll(); return; }
  if (it.k === "log") return termLog(it.severity, it.text);
  countRecord(it);
  const r = it.r;
  if (it.u) onSensor(r, it.u);
  if (r.type === "EVENT") {
    termEvent(r.t, it.ev); alarm(it.ev.severity);
    if (it.ev.name === "STATE_CHANGE") { for (const k in STATE_T) if (+k >= r.value) delete STATE_T[k]; STATE_T[r.value] = r.t; }
  }
  else if (r.type === "PARAM") {
    const p = P[r.param_id];
    termLine(r.t, "INFO", "CONFIG", p?.name ?? r.param_id, `${p?.zh ?? ""} ${p ? fmtParam(p, r.old) : r.old} → ${p ? fmtParam(p, r.new) : r.new}（${opName(r.operator)}）`);
  } else if (r.type === "POWER") { S.vbat = r.vbat; renderGauges(); }
  else if (window.TERM?.raw) termRaw(r);
}

// ---------------------------------------------------------------------------
// 警報（05 §5）：環境光＋主警示燈；CAUTION 提示音、WARNING 持續警報直到確認
// ---------------------------------------------------------------------------
const SEV = ["INFO", "ADVISORY", "CAUTION", "WARNING"];
let ambient = 0, audio, alarmTimer;
function beep(freq, ms, vol = 0.15) {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; o.type = "square"; g.gain.value = vol;
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + ms / 1000);
  } catch { /* 瀏覽器還不允許發聲 */ }
}
function alarm(sev) {
  const lv = SEV.indexOf(sev);
  if (lv < 1 || lv < ambient) return;
  ambient = lv;
  document.body.className = `amb-${sev}`;
  renderControls();
  if (muted) return;
  if (lv === 2) { beep(880, 120); setTimeout(() => beep(660, 160), 160); }
  if (lv === 3 && !alarmTimer) alarmTimer = setInterval(() => { beep(1000, 180); setTimeout(() => beep(750, 180), 220); }, 700);
}
function ackAlarm() {
  ambient = 0; document.body.className = "";
  clearInterval(alarmTimer); alarmTimer = null;
  renderControls();
}

// ---------------------------------------------------------------------------
// 任務剖面
// ---------------------------------------------------------------------------
const PROFILE_POS = [[30, 130], [80, 130], [130, 130], [190, 95], [250, 45], [300, 25], [350, 45], [410, 95], [470, 130], [520, 130], [570, 130]];
const STATE_T = {};   // 各狀態的進入時間（任務時間 ms，來自 STATE_CHANGE 事件）
function buildProfile(svg = $("#profile")) {
  svg.innerHTML = `<path class="line" d="M10 130 H130 Q300 -70 470 130 H590"/>` +
    PR.enums.state.map((s, i) => `<g class="st" data-id="${s.id}"><circle cx="${PROFILE_POS[i][0]}" cy="${PROFILE_POS[i][1]}" r="8"/>` +
      `<text x="${PROFILE_POS[i][0]}" y="${PROFILE_POS[i][1] + (i >= 3 && i <= 7 ? -14 : 22)}">${esc(s.zh.replace("下降：", ""))}</text></g>`).join("");
}
function renderProfile() {
  const now = stateId();
  const nm = (id) => EN.state[id]?.name ?? "";
  $("#st-now").textContent = now == null ? "—" : nm(now);
  $("#st-prev").textContent = now == null ? "" : nm(now - 1);
  $("#st-next").textContent = now == null ? "" : nm(now + 1);
  $("#st-zh").textContent = now == null ? (S.link.active === "NONE" ? "尚未連線" : "等待狀態") : EN.state[now].zh;
  for (const g of document.querySelectorAll("svg.profile .st")) {
    const id = +g.dataset.id;
    g.classList.toggle("now", id === now);
    g.classList.toggle("done", now != null && id < now);
  }
}

// ---------------------------------------------------------------------------
// 圖表（canvas，最近 WINDOW_MS）
// ---------------------------------------------------------------------------
// 每張圖的顯示設定（大螢幕區塊點進去修改，存在瀏覽器 localStorage）：顯示哪些軸、地面站平滑、更新頻率、時間長度
// 顏色固定：x / y / z ＝ 紅 / 綠 / 藍（XYZ），氣壓＝黃
const VIEW_DEFAULT = {
  charts: {
    acc: { show: [1, 1, 1], smooth: 0, hz: 30, window: 30 },
    gyro: { show: [1, 1, 1], smooth: 0, hz: 30, window: 30 },
    baro: { show: [1], smooth: 0, hz: 30, window: 30 },
  },
  r3d: { az: -35, el: 15, zoom: 1, bg: "grid", axes: false, fx: true },
};
const VIEW = (() => { try { const v = JSON.parse(localStorage.getItem("mcc.view")); return v?.charts && v?.r3d ? v : structuredClone(VIEW_DEFAULT); } catch { return structuredClone(VIEW_DEFAULT); } })();
const saveView = () => localStorage.setItem("mcc.view", JSON.stringify(VIEW));
const KEEP_MS = 120000;   // 最長可顯示的時間
class Chart {
  constructor(key, id, names, dec) { this.key = key; this.dec = dec; this.c = $(id); this.names = names; this.data = []; this.last = 0; }
  get v() { return VIEW.charts[this.key]; }
  get colors() { return this.names.length === 3 ? XYZ() : [col("amber")]; }
  push(t, vals) {
    if (this.data.length && t < this.data[this.data.length - 1][0]) this.data = [];   // 重開機 / 新任務
    this.data.push([t, vals]);
    while (this.data.length && this.data[0][0] < t - KEEP_MS) this.data.shift();
    this.dirty = true;
  }
  draw() {   // 依設定的更新頻率重畫（主畫面＋設定視窗裡的預覽）
    const now = performance.now();
    if (!this.dirty || now - this.last < 1000 / this.v.hz) return;
    this.dirty = false; this.last = now;
    for (const c of [this.c, this.preview]) if (c?.isConnected) this.paint(c);
  }
  paint(c) {
    const v = this.v, win = v.window * 1000, dpr = devicePixelRatio * (c === this.c ? window.K || 1 : 1), w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    if (this.data.length < 2) return;
    const t1 = this.data[this.data.length - 1][0], t0 = t1 - win;
    // 地面站平滑（指數平滑，只影響顯示）
    let f = null;
    const pts = [];
    for (const [t, x] of this.data) { f = f ? f.map((y, i) => y * v.smooth + x[i] * (1 - v.smooth)) : x.slice(); if (t >= t0) pts.push([t, f]); }
    let lo = Infinity, hi = -Infinity;
    for (const [, x] of pts) x.forEach((y, i) => { if (v.show[i]) { lo = Math.min(lo, y); hi = Math.max(hi, y); } });
    if (!isFinite(lo)) return;
    if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
    // 縱軸：放大立刻、縮小慢慢來，避免畫面一直跳
    const r = this.range?.[c === this.c ? 0 : 1];
    if (r) { lo = Math.min(lo, r[0] + (lo - r[0]) * 0.05); hi = Math.max(hi, r[1] + (hi - r[1]) * 0.05); }
    (this.range ??= [])[c === this.c ? 0 : 1] = [lo, hi];
    const pad = (hi - lo) * 0.1, L = lo - pad, H = hi + pad;
    const X = (t) => (t - t0) / win * (w - 68) + 68, Y = (y) => h - 12 - (y - L) / (H - L) * (h - 22);
    g.font = `${col("fs-g")} monospace`; g.fillStyle = col("dim"); g.strokeStyle = col("k3");
    for (const y of [lo, (lo + hi) / 2, hi]) { g.beginPath(); g.moveTo(68, Y(y)); g.lineTo(w, Y(y)); g.stroke(); g.fillText(y.toFixed(this.dec ?? (Math.abs(y) < 10 ? 2 : 0)), 0, Y(y) + 5); }
    this.names.forEach((n, i) => {
      if (!v.show[i]) return;
      g.strokeStyle = this.colors[i]; g.lineWidth = 1.4; g.beginPath();
      pts.forEach(([t, y], k) => (k ? g.lineTo : g.moveTo).call(g, X(t), Y(y[i])));
      g.stroke(); g.fillStyle = this.colors[i]; g.fillText(n, w - 20 * (this.names.length - i), 16);
    });
  }
}
let charts;
function onSensor(r, u) {
  if (u.pressure_hpa != null) charts.baro.push(r.t, [u.pressure_hpa]);
  R3D.feed(r.t, u);
  charts.acc.push(r.t, u.acc_g);
  charts.gyro.push(r.t, u.gyro_dps);
  S.sensor = u;
  gaugesDirty = true;
}
function frame() { for (const c of Object.values(charts)) c.draw(); R3D.draw(stateId() === 3); if (gaugesDirty) { gaugesDirty = false; renderGauges(); } requestAnimationFrame(frame); }

// ---------------------------------------------------------------------------
// 儀表盤
// ---------------------------------------------------------------------------
let gaugesDirty = false;   // 高度：有 GROUND_ZERO 時為離地高度，否則為 QNH 標準大氣高度
// 圓形儀表 4 顆＋姿態球（rocket3d.js）；其餘數值改成面板上的數字顯示（READOUTS），和狀態燈放在一起
const GAUGES = [
  ["alt", "高度", "m", 0, 1000, (u) => u.agl_m ?? u.alt_m, 1],
  ["vel", "垂直速度", "m/s", -100, 300, (u) => u.vel_ms, 1],
  ["vacc", "垂直加速度", "g", -5, 15, (u) => R3D.vertAcc(u.acc_g), 2],   // 世界座標的垂直加速度（扣掉重力），用姿態估算
  ["g", "G 值", "g", 0, 16, (u) => u.g_total, 2],
];
const READOUTS = [
  ["baro", "氣壓", "hPa", () => S.sensor?.pressure_hpa, 1],
  ["temp", "溫度", "°C", () => S.sensor?.temp_c, 1],
  ["vbat", "電池", "V", () => S.vbat == null ? null : S.vbat / 1000, 2],
];
function buildGauges() {
  const html = GAUGES.map(([id, label, unit]) => {
    const ticks = Array.from({ length: 11 }, (_, i) => { const a = (-135 + i * 27) * Math.PI / 180; return `<line class="tick" x1="${50 + 40 * Math.sin(a)}" y1="${50 - 40 * Math.cos(a)}" x2="${50 + 45 * Math.sin(a)}" y2="${50 - 45 * Math.cos(a)}"/>`; }).join("");
    // 說明文字在儀表盤內、指針中央正上方的空位
    return `<div class="gauge"><svg viewBox="0 0 100 100"><circle class="face" cx="50" cy="50" r="47"/>${ticks}
      <text class="lbl" x="50" y="34">${label}</text>
      <line class="needle" id="n-${id}" x1="50" y1="50" x2="50" y2="12" style="transform-origin:50px 50px;transform:rotate(-135deg)"/>
      <circle class="hub" cx="50" cy="50" r="4"/>
      <text class="num" id="v-${id}" x="46" y="77">—</text><text class="u" x="84" y="77">${unit}</text></svg></div>`;
  });
  html.splice(2, 0, `<div class="gauge"><canvas id="fdai"></canvas></div>`);   // 姿態球放中間（不加文字）
  $("#gauges").innerHTML = html.join("");
}
function renderGauges() {
  const u = S.sensor;
  for (const [id, , , lo, hi, f, d] of GAUGES) {
    const v = u ? f(u) : null;
    $(`#v-${id}`).textContent = v == null ? "—" : v.toFixed(d);
    const a = v == null ? -135 : -135 + 270 * Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    $(`#n-${id}`).style.transform = `rotate(${a}deg)`;
  }
  for (const [id, , , f, d] of READOUTS) { const v = f(); $(`#ro-${id}`).textContent = v == null ? "—" : v.toFixed(d); }
}
function renderDash() {
  renderLamps();
  renderDesk();
  const name = S.texts.find((t) => t.field === 0)?.text ?? (S.header ? "（未命名任務）" : "沒有任務");
  $("#m-name").textContent = name;
  $("#rail-mission").textContent = name;
}
function fmtT(t) {
  const s = Math.floor(t / 1000), ms = String(t % 1000).padStart(3, "0");
  return `T+${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}.${ms}`;
}

// ---------------------------------------------------------------------------
// 任務資訊
// ---------------------------------------------------------------------------
function missionRows() {
  const h = S.header, loc = S.texts.find((t) => t.field === 1)?.text;
  return [
    ["檔案", S.mission_file ?? (h ? new Date(Number(h.mission_created)).toLocaleString() : "—")],
    ["目的", h ? EN.purpose[h.purpose]?.zh : "—"],
    ["地點", loc ?? "—"],
    ["權限管理", h ? (h.auth_enabled ? "開啟" : "關閉") : "—"],
    ["指揮組", S.texts.filter((t) => t.field === 2).map((t) => `${t.text}（${EN.role[t.role]?.name}）`).join("、") || "—"],
    ["操作員", operators().map((o) => o.name).join("、") || "—"],
    ["協定", h && h.format_version !== PR.version ? `⚠ 任務 v${h.format_version} ≠ MCC v${PR.version}` : `v${PR.version}`],
  ];
}
// 大螢幕 1：名稱、時間、天氣、任務持續多久（每秒更新）
function renderInfo() {
  const h = S.header, loc = S.texts.find((t) => t.field === 1)?.text;
  $("#m-sub").textContent = h ? `${EN.purpose[h.purpose]?.zh ?? ""}${loc ? " · " + loc : ""}` : "建立任務：點「任務設定」或輸入 mission new";
  const mode = S.status ? EN.mode[S.status.mode]?.name : null;
  const link = S.link.active === "NONE" ? "未連線" : `${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}${mode ? " · " + mode : ""}`;
  const hp = S.hil && S.hil.phase !== "idle" ? `HIL ${HIL_PHASE[S.hil.phase]} ${S.hil.t_s ?? ""} s` : null;
  const rows = [
    ["電腦時間", new Date().toLocaleTimeString("zh-TW", { hour12: false })],
    ["任務時間", S.t != null ? fmtT(S.t).slice(0, -4) : "—"],
    ["已進行", S.t != null ? `${Math.floor(S.t / 60000)} 分 ${Math.floor(S.t / 1000) % 60} 秒` : "—"],
    ["連線", hp ? `${link} · ${hp}` : link],
    ["天氣", WX.text],
  ];
  $("#m-grid").replaceChildren(...rows.flatMap(([k, v]) => [el("span", {}, k), el("b", { class: k === "天氣" ? "click" : "", onclick: k === "天氣" ? getWeather : null }, v)]));
}
// 天氣（05 §1）：點一下才向瀏覽器要位置，再查 Open-Meteo（免 API key）；只顯示，QNH 仍需手動設定
const WX = { text: "點擊取得" };
const WMO = [[0, "☀"], [3, "⛅"], [48, "🌫"], [67, "🌧"], [77, "🌨"], [82, "🌦"], [99, "⛈"]];
function getWeather() {
  if (!navigator.geolocation) { WX.text = "瀏覽器不支援定位"; return renderInfo(); }
  WX.text = "定位中…"; renderInfo();
  navigator.geolocation.getCurrentPosition(async (pos) => {
    try {
      const { latitude: la, longitude: lo } = pos.coords;
      const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la.toFixed(2)}&longitude=${lo.toFixed(2)}&current=temperature_2m,wind_speed_10m,wind_direction_10m,pressure_msl,weather_code&wind_speed_unit=ms`)).json();
      const c = j.current, icon = WMO.find(([k]) => c.weather_code <= k)?.[1] ?? "";
      WX.text = `${icon} ${c.temperature_2m.toFixed(0)}°C  風 ${c.wind_speed_10m.toFixed(1)} m/s ${c.wind_direction_10m}°  ${c.pressure_msl.toFixed(1)} hPa`;
    } catch { WX.text = "無法取得天氣（沒有網路？）"; }
    renderInfo();
  }, () => { WX.text = "無法定位"; renderInfo(); }, { timeout: 10000 });
}

// ---------------------------------------------------------------------------
// 控制台區塊：小螢幕＋點擊開啟參數視窗
// ---------------------------------------------------------------------------
// 參數按鍵（桌面上的黑色長方形）：左 4、右 4
const BLOCKS = [
  { id: "mission", zh: "任務設定", en: "MISSION", open: missionDialog },
  { id: "data", zh: "數據設定", en: "DATA LOG", groups: ["log"], tools: () => sdTools() },
  { id: "hil", zh: "模擬設定", en: "HIL", open: hilDialog },
  { id: "safety", zh: "安全設定", en: "SAFETY", groups: ["safety"], tools: () => fireTools() },
  { id: "flight", zh: "飛行邏輯", en: "FLIGHT", groups: ["flight"] },
  { id: "filter", zh: "濾波器", en: "FILTER", groups: ["filter"] },
  { id: "link", zh: "通訊設定", en: "LINK", groups: ["link"], open: linkDialog },
  { id: "cal", zh: "校準系統", en: "CAL / SYS", groups: ["cal", "sys"], tools: () => calTools() },   // tools：參數表下方的工具區（system.js）
];
const groupParams = (g) => { const G = PR.param_groups.find((x) => x.name === g); return PR.params.filter((p) => p.id >= G.from && p.id <= G.to); };

function renderAll() { renderDash(); renderProfile(); renderInfo(); renderGauges(); R3D.touch(); }

// ---------------------------------------------------------------------------
// 視窗
// ---------------------------------------------------------------------------
let modalClose = null;
function openModal(...content) {
  const box = $("#modal-box"); box.replaceChildren(...content.flat().filter(Boolean)); $("#modal").hidden = false;
  return new Promise((res) => { modalClose = (v) => { $("#modal").hidden = true; modalClose = null; res(v); }; });
}
const closeModal = (v = null) => modalClose?.(v);
const msgBox = () => el("div", { class: "msg" });
function setMsg(m, text, good) { m.textContent = text; m.className = "msg " + (good ? "good" : "bad"); }

// 權限步驟：選操作員 / 輸入指揮組密碼，再視需要索取並輸入確認碼。回傳 {operator, password, confirm} 或 null
async function authorize({ title, level, confirmCmd, body = [] }) {
  const needAuth = authOn() && level >= 2;
  const sel = el("select", {}, level < 3 ? operators().map((o) => el("option", { value: o.id }, o.name)) : [],
    el("option", { value: COMMANDER }, "指揮組（需密碼）"));
  const pw = el("input", { type: "password", placeholder: "指揮組密碼", autocomplete: "off" });
  const pwRow = [el("label", {}, "密碼"), pw];
  const sync = () => pwRow.forEach((n) => n.style.display = +sel.value === COMMANDER ? "" : "none");
  sel.onchange = sync;
  const m = msgBox(), ok = el("button", { class: "primary" }, "確認"), cancel = el("button", { onclick: () => closeModal(null) }, "取消");
  const form = el("div", { class: "form" }, needAuth ? [el("label", {}, "操作員"), sel, ...pwRow] : [el("label", {}, "權限"), el("span", {}, missionActive() ? "此任務未開啟權限管理" : "沒有任務，不檢查權限")]);
  let code = null;
  ok.onclick = async () => {
    const auth = needAuth ? { operator: +sel.value, password: +sel.value === COMMANDER ? pw.value : "" } : { operator: level >= 3 ? COMMANDER : 0, password: "" };
    if (needAuth && auth.operator === COMMANDER && !pw.value) return setMsg(m, "請輸入指揮組密碼");
    if (!confirmCmd) return closeModal(auth);
    if (code == null) {   // 第一次按：向航電索取確認碼（30 s、只能用一次）
      ok.disabled = true;
      const r = await cmd("REQUEST_CONFIRM", { for_cmd: CMD[confirmCmd].id });
      ok.disabled = false;
      if (r.result !== "OK") return setMsg(m, `無法取得確認碼：${r.zh}`);
      code = r.reply.code;
      form.append(el("label", {}, "確認碼"), el("div", { class: "code" }, String(code)), el("label", {}, "請輸入"), codeIn);
      setMsg(m, "請在 30 秒內輸入上方的 6 位數確認碼", true); codeIn.focus(); ok.textContent = "送出"; ok.className = "danger";
      return;
    }
    if (codeIn.value.trim() !== String(code)) return setMsg(m, "確認碼不符");
    closeModal({ ...auth, confirm: +codeIn.value });
  };
  const codeIn = el("input", { inputmode: "numeric", maxlength: 6, size: 8, onkeydown: (e) => { if (e.key === "Enter") ok.onclick(); } });
  pw.onkeydown = (e) => { if (e.key === "Enter") ok.onclick(); };
  setTimeout(() => sync(), 0);
  return openModal(el("h2", {}, title), ...body, form, m, el("div", { class: "actions" }, cancel, ok));
}

// 送出並在終端機顯示結果
async function run(label, name, args, auth) {
  const r = await cmd(name, args, auth);
  termLog(r.result === "OK" ? "ok" : "err", `${label}：${r.result === "OK" ? "OK" : `${r.result} ${r.zh}`}`);
  return r;
}

// --- 參數視窗 ---
function paramInput(p, raw) {
  const dis = locked(p);
  if (p.type === "bool") return el("input", { type: "checkbox", checked: !!raw, disabled: dis });
  if (String(p.type).startsWith("enum:")) return el("select", { disabled: dis }, PR.enums[p.type.slice(5)].map((v) => el("option", { value: v.id, selected: v.id === raw }, v.zh)));
  const s = p.scale ?? 1;
  return el("input", { type: "number", step: s, min: p.min * s, max: p.max * s, value: raw == null ? "" : +(raw * s).toFixed(decimals(s)), disabled: dis });
}
const inputRaw = (p, inp) => p.type === "bool" ? (inp.checked ? 1 : 0) : String(p.type).startsWith("enum:") ? +inp.value : Math.round(+inp.value / (p.scale ?? 1));

async function paramDialog(b) {
  const rows = [], m = msgBox();
  const table = el("table", {}, el("tr", {}, ["參數", "中文", "值", "單位", "預設", "範圍", "權限"].map((h) => el("th", {}, h))));
  for (const g of b.groups) for (const p of groupParams(g)) {
    const raw = S.params[p.id], inp = paramInput(p, raw);
    const tr = el("tr", { class: p.cal && raw === p.default ? "caldef" : "", title: p.note ?? "" },
      el("td", { class: "en" }, p.name), el("td", {}, p.zh), el("td", {}, inp), el("td", {}, p.unit ?? ""),
      el("td", {}, fmtParam(p, p.default)), el("td", {}, p.min != null ? `${fmtParam({ ...p, unit: "" }, p.min)}–${fmtParam({ ...p, unit: "" }, p.max)}` : ""),
      el("td", {}, `${p.level}${p.confirm ? " ＋確認碼" : ""}${locked(p) ? " 🔒" : ""}`));
    inp.oninput = inp.onchange = () => tr.classList.toggle("changed", inputRaw(p, inp) !== raw);
    rows.push({ p, inp, raw }); table.append(tr);
  }
  const ok = el("button", { class: "primary" }, "確認"), cancel = el("button", { onclick: () => closeModal() }, "取消");
  ok.onclick = async () => {
    const changes = rows.filter((x) => inputRaw(x.p, x.inp) !== x.raw).map((x) => ({ p: x.p, v: inputRaw(x.p, x.inp) }));
    if (!changes.length) return closeModal();
    const bad = changes.find(({ p, v }) => p.min != null && (v < p.min || v > p.max));
    if (bad) return setMsg(m, `${bad.p.name} 超出範圍`);
    closeModal();
    await setParams(changes);
  };
  await openModal(el("h2", {}, `${b.zh} ${b.en}`), el("div", { class: "msg" }, "黃色名稱 = 仍為預設值的校準參數；🔒 = ARMED 後鎖定"), table, m, b.tools?.(), el("div", { class: "actions" }, cancel, ok));
}

// 修改參數：一次選人 / 密碼；需要確認碼的參數各自索取
async function setParams(changes) {
  const level = Math.max(...changes.map((c) => c.p.level));
  const plain = changes.filter((c) => !c.p.confirm), conf = changes.filter((c) => c.p.confirm);
  const list = el("table", {}, changes.map(({ p, v }) => el("tr", {}, el("td", { class: "en" }, p.name), el("td", {}, p.zh),
    el("td", {}, `${fmtParam(p, S.params[p.id])} → ${fmtParam(p, v)}`))));
  const auth = await authorize({ title: "修改參數", level, confirmCmd: plain.length ? null : "SET_PARAM", body: [list] });
  if (!auth) return;
  for (const [i, { p, v }] of [...plain, ...conf].entries()) {
    let a = auth;
    if (p.confirm && !(i === 0 && !plain.length)) {   // 第一個 confirm 參數已在上面取得確認碼
      a = await authorize({ title: `${p.name} 需要確認碼`, level: p.level, confirmCmd: "SET_PARAM", body: [el("div", {}, `${p.zh}：${fmtParam(p, S.params[p.id])} → ${fmtParam(p, v)}`)] });
      if (!a) continue;
    }
    await run(`${p.name} = ${fmtParam(p, v)}`, "SET_PARAM", { param_id: p.id, value: v }, a);
  }
}

// --- 任務 ---
async function missionDialog() {
  const st = stateId(), m = msgBox();
  const btn = (label, fn, cls = "") => el("button", { class: cls, onclick: async () => { closeModal(); await fn(); } }, label);
  const acts = el("div", { class: "actions" },
    btn("建立任務", missionNewDialog, "primary"),
    btn("結束任務", () => doCommand("MISSION_END", "結束任務"), "danger"),
    btn("恢復預設參數", () => doCommand("PARAM_DEFAULT", "恢復預設參數")),
    btn("載入上次參數", () => doCommand("PARAM_LAST", "載入上次參數")),
    btn("同步電腦時間", () => run("時間同步", "TIME_SYNC", { unix_ms: Date.now() }, {})),
    el("button", { onclick: () => closeModal() }, "關閉"));
  for (const b of acts.children) {
    const c = { 建立任務: "MISSION_NEW", 結束任務: "MISSION_END", 恢復預設參數: "PARAM_DEFAULT", 載入上次參數: "PARAM_LAST" }[b.textContent];
    if (c && !allowed(c)) { b.disabled = true; b.title = `${stateName(st)} 狀態不可使用`; }
  }
  const info = el("div", { class: "form" }, missionRows().flatMap(([k, v]) => [el("label", {}, k), el("span", {}, v)]));
  await openModal(el("h2", {}, "任務設定 MISSION"), info, m, acts);
}

async function missionNewDialog() {
  const f = {
    name: el("input", { size: 30, placeholder: "可中文" }), location: el("input", { size: 30 }),
    purpose: el("select", {}, PR.enums.purpose.map((p) => el("option", { value: p.id }, `${p.zh}（${p.name}）`))),
    auth: el("input", { type: "checkbox", checked: true }), password: el("input", { type: "password", autocomplete: "new-password" }),
    password2: el("input", { type: "password", autocomplete: "new-password" }),
    operators: el("textarea", { rows: 3, cols: 30, placeholder: "一行一位，全名" }),
    source: el("select", {}, PR.enums.param_source.map((p) => el("option", { value: p.id }, p.zh))),
  };
  const cmdRows = el("div", {});
  const addCmd = () => cmdRows.append(el("div", { class: "row" }, el("input", { size: 14, placeholder: "全名" }),
    el("select", {}, PR.enums.role.map((r) => el("option", { value: r.id }, `${r.name} ${r.zh}`)))));
  addCmd();
  const m = msgBox(), ok = el("button", { class: "primary" }, "建立"), cancel = el("button", { onclick: () => closeModal() }, "取消");
  ok.onclick = async () => {
    if (!f.name.value.trim()) return setMsg(m, "請輸入任務名稱");
    if (f.auth.checked && !f.password.value) return setMsg(m, "權限管理開啟時需要指揮組密碼");
    if (f.password.value !== f.password2.value) return setMsg(m, "兩次密碼不同");
    ok.disabled = true; setMsg(m, "建立中…", true);
    const r = await api({
      k: "mission_new", name: f.name.value.trim(), location: f.location.value.trim(), purpose: +f.purpose.value,
      auth_enabled: f.auth.checked, password: f.auth.checked ? f.password.value : "", param_source: +f.source.value,
      commanders: [...cmdRows.children].map((r) => ({ name: r.children[0].value.trim(), role: +r.children[1].value })).filter((c) => c.name),
      operators: f.operators.value.split("\n").map((s) => s.trim()).filter(Boolean),
    });
    ok.disabled = false;
    if (r.result !== "OK") return setMsg(m, `${r.result}：${r.zh}`);
    termLog("ok", `任務已建立：${r.reply.file_name}.bin`);
    closeModal();
  };
  await openModal(el("h2", {}, "建立任務"), el("div", { class: "form" },
    el("label", {}, "任務名稱"), f.name, el("label", {}, "時間"), el("span", {}, `${new Date().toLocaleString()}（電腦時間）`),
    el("label", {}, "地點"), f.location, el("label", {}, "目的"), f.purpose,
    el("label", {}, "權限管理"), f.auth, el("label", {}, "指揮組密碼"), f.password, el("label", {}, "再輸入一次"), f.password2,
    el("label", {}, "指揮組"), el("div", {}, cmdRows, el("button", { onclick: addCmd }, "＋ 指揮組成員")),
    el("label", {}, "操作員名單"), f.operators, el("label", {}, "參數來源"), f.source),
    el("div", { class: "msg" }, "建立後不會立刻記錄數據，請在「數據設定」開啟 LOG_ENABLE。"), m, el("div", { class: "actions" }, cancel, ok));
}

// 一般需要權限的指令（依 protocol.yaml 的 level / confirm）
async function doCommand(name, label, args, body = []) {
  const c = CMD[name];
  if (!allowed(name)) return termLog("err", `${label}：${stateName(stateId())} 狀態不可使用（允許：${c.states.join("、")}）`);
  const auth = await authorize({ title: label, level: c.level === "param" ? 2 : c.level, confirmCmd: c.confirm ? name : null, body });
  if (auth) return run(label, name, args, auth);
}

// --- ARM / NO-GO ---
function safetyTable() {
  const cal = calDefaults();
  return [
    el("table", {}, groupParams("safety").map((p) => el("tr", {}, el("td", { class: "en" }, p.name), el("td", {}, p.zh), el("td", {}, fmtParam(p, S.params[p.id]))))),
    flag("LIFTOFF_PIN") ? el("div", { class: "warnbox" }, "⚠ 離架插銷目前是「已拔出」狀態") : null,
    !pv("RECOVERY_ENABLE") ? el("div", { class: "warnbox" }, "RECOVERY_ENABLE 關閉：頂點時只記錄 RECOVERY_WOULD_FIRE，不會點火") : null,
    cal.length ? el("div", { class: "warnbox" }, `仍為預設值的校準參數：${cal.map((p) => p.name).join("、")}`) : null,
  ];
}
// ARM 按鈕：直接跳出確認＋權限視窗（ARMED 時改為 DISARM）
const armSwitch = () => stateId() === 2 ? doCommand("DISARM", "解除待射 DISARM") : doCommand("ARM", "進入待射 ARM", undefined, safetyTable());

// 面板右側兩顆可點的燈：異常（感測器／SD）、未校準
const FAULTS = [["IMU_OK", "IMU 慣性感測器"], ["BARO_OK", "BARO 氣壓計"], ["SD_OK", "SD 卡"]];
const faults = () => S.status ? FAULTS.filter(([b]) => !flag(b)) : [];
const calDefaults = () => PR.params.filter((p) => p.cal && S.params[p.id] === p.default);
const calBlock = () => BLOCKS.find((b) => b.id === "cal");
function faultDialog() {
  openModal(el("h2", {}, "元件狀態"),
    S.status ? el("table", {}, FAULTS.map(([b, zh]) => el("tr", {}, el("td", {}, zh), el("td", { class: flag(b) ? "ok" : "WARNING" }, flag(b) ? "正常" : "異常"))))
      : el("div", { class: "msg" }, "尚未收到 STATUS（未連線）"),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉")));
}
function calDialog() {
  const list = calDefaults();
  openModal(el("h2", {}, "未校準的參數"),
    list.length ? el("table", {}, el("tr", {}, el("th", {}, "參數"), el("th", {}, "說明"), el("th", {}, "目前（＝預設）")),
      list.map((p) => el("tr", {}, el("td", { class: "en" }, p.name), el("td", {}, p.zh), el("td", {}, fmtParam(p, S.params[p.id])))))
      : el("div", { class: "msg" }, !S.status ? "尚未收到 STATUS（未連線）" : flag("CAL_DEFAULT") ? "航電回報仍有校準參數為預設值，但 MCC 尚未讀到參數表" : "所有校準參數都已設定"),
    el("div", { class: "actions" }, el("button", { onclick: () => { closeModal(); openBlock(calBlock()); } }, "校準設定…"), el("button", { onclick: () => closeModal() }, "關閉")));
}
const nogo = () => run("NO-GO", "NOGO", undefined, {});

// ---------------------------------------------------------------------------
// 模擬設定 HIL（05 §3.2）：載入 data/sim/ 的感測器層級數據 → GO（護蓋＋權限＋確認碼）→ 倒數 → HIL_START
// 之後照常 ARM；ARMED 後 MCC 倒數 3 s 自動播放飛行段（hil.py）
// ---------------------------------------------------------------------------
const HIL_PHASE = { idle: "停止", pad: "發射架段", countdown: "發射倒數", flight: "飛行播放", hold: "播放完畢" };
function hilSummary(h = S.hil) {
  const m = h?.meta;
  if (!h?.file || !m) return el("div", { class: "msg" }, "尚未載入數據");
  const ev = Object.entries(m.events_ms ?? {}).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)} s`).join("、");
  const rows = [["檔案", h.file], ["來源", m.source], ["長度", `${h.duration_s} s，IMU ${m.hz} Hz`],
    ["軸向", `朝上 ${m.axis_up}、正面 ${m.axis_fwd}（目前參數：${fmtParam(PN.IMU_AXIS_UP, pv("IMU_AXIS_UP"))}、${fmtParam(PN.IMU_AXIS_FWD, pv("IMU_AXIS_FWD"))}）`],
    ["雜訊", m.noise ? "有" : "無"], ["頂點", `${m.apogee_m} m`], ["最大軸向比力", `${m.max_axial_g} g`],
    ["開傘下降", m.chute_descent_ms != null ? `${m.chute_descent_ms} m/s` : "—"], ["事件", ev],
    ["建議參數", Object.entries(m.suggest ?? {}).map(([k, v]) => `${k} = ${v}（目前 ${pv(k) ?? "—"}）`).join("、")]];
  return [el("table", { class: "wrap" }, rows.map(([k, v]) => el("tr", {}, el("td", {}, k), el("td", {}, String(v ?? "—"))))),
    m.synthetic_descent_mps ? el("div", { class: "warnbox" }, `⚠ 下降段為人工補齊（${m.synthetic_descent_mps} m/s），不是 OpenRocket 的模擬結果`) : null];
}
async function hilLoad(file) {
  const r = await api({ k: "hil", op: "load", file });
  termLog(r.result === "OK" ? "ok" : "err", `HIL 載入 ${file}：${r.result === "OK" ? r.zh : `${r.result} ${r.zh}`}`);
  return r;
}
async function hilGo(baroHz) {
  if (!S.hil?.file) return termLog("err", "HIL：先載入數據（hil load <檔名>）");
  if (!allowed("HIL_START")) return termLog("err", `HIL：${stateName(stateId())} 狀態不可開始（需 STANDBY）`);
  const auth = await authorize({ title: "開始硬體模擬 HIL", level: CMD.HIL_START.level, confirmCmd: "HIL_START",
    body: [hilSummary(), el("div", { class: "warnbox" }, "HIL 不鎖定點火：RECOVERY_ENABLE 開啟且實體插銷＋注入插銷都已拔出時會真的輸出。桌上模擬請插著實體插銷。")] });
  if (!auth) return;
  for (let s = 3; s > 0; s--) { termLog("CAUTION", `HIL 倒數 ${s}`); beep(700, 80); await new Promise((r) => setTimeout(r, 1000)); }
  const r = await api({ k: "hil", op: "start", ...auth, baro_hz: baroHz });
  termLog(r.result === "OK" ? "ok" : "err", `HIL_START：${r.result === "OK" ? "OK，送出發射架段數據；ARM 後倒數 3 s 自動發射" : `${r.result} ${r.zh}`}`);
}
async function hilStop() {
  const r = await api({ k: "hil", op: "stop" });
  termLog(r.result === "OK" ? "ok" : "err", `HIL_STOP：${r.result === "OK" ? "OK" : `${r.result} ${r.zh}`}`);
}
async function hilDialog() {
  const h = (await api({ k: "hil" })).hil ?? S.hil ?? {};   // 最新的檔案清單
  const m = msgBox(), info = el("div", {}, hilSummary(h));
  const sel = el("select", {}, (h.files ?? []).map((f) => el("option", { value: f, selected: f === h.file }, f)));
  const baro = el("input", { type: "number", min: 10, max: 100, value: h.baro_hz ?? 50, size: 5 });
  const cover = el("input", { type: "checkbox" });
  const go = el("button", { class: "danger", disabled: true }, "GO");
  cover.onchange = () => { go.disabled = !cover.checked; };
  const load = el("button", { onclick: async () => {
    if (!sel.value) return setMsg(m, "data/sim/ 沒有 *_sensor.csv，先用 Data Center 轉換 OpenRocket 數據");
    const r = await hilLoad(sel.value);
    setMsg(m, r.zh, r.result === "OK");
    if (r.hil) info.replaceChildren(...[hilSummary(r.hil)].flat().filter(Boolean));
  } }, "載入");
  go.onclick = async () => { closeModal(); await hilGo(+baro.value); };
  const stop = el("button", { onclick: async () => { closeModal(); await hilStop(); } }, "停止 HIL");
  await openModal(el("h2", {}, "模擬設定 HIL"),
    el("div", { class: "form" }, el("label", {}, "數據檔"), el("div", { class: "row" }, sel, load),
      el("label", {}, "氣壓注入率"), el("div", {}, baro, " Hz（IMU 依數據檔取樣率）"),
      el("label", {}, "狀態"), el("span", {}, HIL_PHASE[h.phase] ?? "—"), el("label", {}, "GO 護蓋"), el("label", {}, cover, " 打開護蓋")),
    info, m, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉"), stop, go));
}


// ---------------------------------------------------------------------------
// 連線控制
// ---------------------------------------------------------------------------
// 重新讀取參數：送 GET_ALL，航電回 PARAM_DUMP（連線時航電本來就會主動送；這是畫面與航電不同步時手動補救）
const paramRefresh = () => run("重新讀取參數", "GET_ALL", undefined, {});
async function linkDialog(b) {
  const ports = (await api({ k: "ports" })).ports ?? [];
  const sel = el("select", {}, el("option", { value: "" }, "（選擇 serial port）"), ports.map((p) => el("option", { value: p.device, selected: p.device === S.link.serial }, `${p.device} ${p.desc}`)));
  const host = el("input", { value: S.link.wifi ?? "192.168.4.1", size: 16 });
  const m = msgBox();
  const ser = el("button", { onclick: async () => {
    const port = S.link.serial ? null : sel.value;
    if (!S.link.serial && !port) return setMsg(m, "請先選擇 serial port（假航電：終端機輸入 link serial socket://127.0.0.1:7000）");
    const r = await api({ k: "serial", port }); r.result === "OK" ? closeModal() : setMsg(m, r.zh);
  } }, S.link.serial ? "中斷 serial" : "連線 serial");
  const wifi = el("button", { onclick: async () => {
    const r = await api({ k: "wifi", host: S.link.wifi ? null : host.value.trim() }); r.result === "OK" ? closeModal() : setMsg(m, r.zh);
  } }, S.link.wifi ? "中斷 WiFi" : "連線 WiFi");
  const lamp = (on, sb) => el("span", { class: `lamp-s ${on ? "on" : sb ? "standby" : ""}` });
  await openModal(el("h2", {}, "通訊設定 LINK"),
    el("div", { class: "form" },
      el("label", {}, "Serial"), el("div", { class: "row" }, lamp(S.link.active === "SERIAL", S.link.serial), sel, ser),
      el("label", {}, "WiFi"), el("div", { class: "row" }, lamp(S.link.active === "WIFI", S.link.wifi_connected), host, wifi),
      el("label", {}, "目前"), el("span", {}, S.link.active === "NONE" ? "未連線" : `${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}；serial 優先`)),
    m, el("div", { class: "actions" },
      el("button", { disabled: S.link.active === "NONE", title: "向航電重新讀取全部參數（GET_ALL）", onclick: async () => { closeModal(); await paramRefresh(); } }, "重新讀取參數"),
      el("button", { onclick: () => { closeModal(); paramDialog(b); } }, "通訊參數…"), el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 開機
// ---------------------------------------------------------------------------
const STATS = {};   // 每秒收到的 record 數（任務詳細資訊的「接收」）
let rxRate = 0;
function countRecord(it) { if (it.r) STATS[it.r.type] = (STATS[it.r.type] ?? 0) + 1; }
setInterval(() => { rxRate = Object.values(STATS).reduce((a, b) => a + b, 0); for (const k in STATS) delete STATS[k]; }, 1000);

// 舞台：1920×1080 等比例縮放到視窗
function fitStage() { window.K = Math.min(innerWidth / 1920, innerHeight / 1080); document.documentElement.style.setProperty("--k", K); for (const c of Object.values(charts ?? {})) c.dirty = true; R3D.touch(); }

// 終端機視窗：桌面中央的終端機、` 開啟；Esc 關閉
function openTerm() { $("#term").hidden = false; $("#term-input").focus(); const o = $("#term-out"); o.scrollTop = o.scrollHeight; }
function closeTerm() { $("#term").hidden = true; $("#term-input").blur(); }



async function boot() {
  PR = await (await fetch("/protocol.json")).json();
  indexProtocol();
  charts = { baro: new Chart("baro", "#ch-baro", ["p"], 1), acc: new Chart("acc", "#ch-acc", ["x", "y", "z"]), gyro: new Chart("gyro", "#ch-gyro", ["x", "y", "z"]) };
  fitStage(); addEventListener("resize", fitStage);
  $("#term-close").onclick = closeTerm;
  buildProfile(); buildGauges(); buildConsole(); buildScreen();
  $("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };   // 不可回傳 false：會取消視窗內 checkbox 的點擊
  document.addEventListener("keydown", (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (e.key === "Escape") { if (modalClose) closeModal(); else closeTerm(); }
    else if (e.code === "Space" && !typing && !modalClose) { e.preventDefault(); nogo(); }
    else if (e.key === "`" && !modalClose) { e.preventDefault(); toggleTerm(); }
  });
  document.addEventListener("click", () => { audio ??= new AudioContext(); }, { once: true });
  renderAll();
  connectBackend();
  setInterval(renderInfo, 1000);
  requestAnimationFrame(frame);
}
window.addEventListener("load", boot);
