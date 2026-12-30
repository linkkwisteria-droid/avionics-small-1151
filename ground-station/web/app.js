// 飛行控制室 FCR（MCC 前端）。狀態以後端（= 航電）為準；所有名稱、範圍、單位都從 /protocol.json（protocol.yaml）查表。
"use strict";
// $、el、col、XYZ、esc、http 在 shared.js

// ---------------------------------------------------------------------------
// 協定查表
// ---------------------------------------------------------------------------
let PR, S = { params: {}, texts: [], link: { active: "NONE" } };
const P = {}, PN = {}, CMD = {}, EN = {}, ENI = {};
const LOCK_STATES = [2, 3, 4, 5, 6, 7, 8, 9];      // ARMED..RECOVERED（params.lock）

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
const text = (name) => S.texts.find((t) => t.field === PR.enums.text_field.find((f) => f.name === name)?.id)?.text;   // 任務文字（LEAD …）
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
  sock = new WebSocket(`ws://${location.host}/ws?page=fcr`);
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.k === "reply") { waiting[m.rid]?.(m); delete waiting[m.rid]; return; }
    for (const it of m.items) onItem(it);
  };
  sock.onclose = () => { termLog("WARNING", "與 MCC 後端的連線中斷（python ground-station/start.py 是否還在執行？），2 s 後重試"); setTimeout(connectBackend, 2000); };
}

function onItem(it) {
  if (it.k === "state") { S = it; renderAll(); onScan(); onJob(); return; }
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
    termLine(r.t, "INFO", "CONFIG", p?.name ?? r.param_id, `${p?.zh ?? ""} ${p ? fmtParam(p, r.old) : r.old} → ${p ? fmtParam(p, r.new) : r.new}`);
  } else if (r.type === "POWER") { S.vbat = r.vbat; renderGauges(); }
  else if (window.TERM?.raw) termRaw(r);
}

// ---------------------------------------------------------------------------
// 警報（05 §5）：環境光＋主警示燈；CAUTION 提示音、WARNING 持續警報直到按「警報確認」（沒有靜音）
// ---------------------------------------------------------------------------
const SEV = ["INFO", "ADVISORY", "CAUTION", "WARNING"];
let ambient = 0, alarmTimer;
function beep(freq, ms, vol = 0.15) {   // AudioContext 與操作音效共用（sound.js）
  try {
    const audio = SND.ac(), o = audio.createOscillator(), g = audio.createGain();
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
// 大螢幕的小剖面圖只有線與圓（不寫字）；點進去的大剖面圖才標狀態名稱
function buildProfile(svg = $("#profile"), labels = false) {
  svg.innerHTML = `<path class="line" d="M10 130 H130 Q300 -70 470 130 H590"/>` +
    PR.enums.state.map((s, i) => `<g class="st" data-id="${s.id}"><circle cx="${PROFILE_POS[i][0]}" cy="${PROFILE_POS[i][1]}" r="${labels ? 8 : 13}"/>` +
      (labels ? `<text x="${PROFILE_POS[i][0]}" y="${PROFILE_POS[i][1] + (i >= 3 && i <= 7 ? -14 : 22)}">${esc(s.zh.replace("下降：", ""))}</text>` : "") + `</g>`).join("");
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
// 顏色固定：綜合 G 值＝白、軸向加速度＝黃；氣壓＝黃、海拔＝白（各自的縱軸：氣壓在左、海拔在右）
const VIEW_DEFAULT = {
  charts: {
    acc: { show: [1, 1], smooth: 0, hz: 30, window: 30 },
    baro: { show: [1], smooth: 0, hz: 30, window: 30 },
  },
};
const VIEW = (() => {
  try {
    const v = JSON.parse(localStorage.getItem("mcc.view"));
    return Object.keys(VIEW_DEFAULT.charts).every((k) => v?.charts?.[k]?.show?.length === VIEW_DEFAULT.charts[k].show.length) ? v : structuredClone(VIEW_DEFAULT);
  } catch { return structuredClone(VIEW_DEFAULT); }
})();
const saveView = () => localStorage.setItem("mcc.view", JSON.stringify(VIEW));
const KEEP_MS = 120000;   // 最長可顯示的時間
class Chart {
  // 多條線共用一條縱軸；mark() 回傳要畫虛線的門檻（屬於最後一條線，同色）。baro：只畫一條海拔的線，右軸寫海拔（m），左軸在同一條格線寫對應的氣壓（hPa，由目前的 QNH 換算，上低下高）
  constructor(key, id, names, dec, baro = false) { this.key = key; this.dec = dec; this.c = $(id); this.names = names; this.baro = baro; this.data = []; this.last = 0; this.qnh = null; }
  get v() { return VIEW.charts[this.key]; }
  get colors() { return [col("text"), col("amber")]; }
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
    for (const c of [this.c, this.preview]) if (c?.isConnected && c.clientWidth && c.clientHeight) this.paint(c);   // 看不見的畫布不畫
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
    const axes = [this.names.map((_, i) => i)];
    const PL = 68, PR_ = this.baro ? 68 : 0, X = (t) => (t - t0) / win * (w - PL - PR_) + PL, k = c === this.c ? 0 : 1;
    g.font = `${col("fs-g")} monospace`; g.strokeStyle = col("k3");
    axes.forEach((idx, a) => {
      if (!idx.some((i) => v.show[i])) return;
      let lo = Infinity, hi = -Infinity;
      for (const [, x] of pts) for (const i of idx) if (v.show[i] && x[i] != null) { lo = Math.min(lo, x[i]); hi = Math.max(hi, x[i]); }
      if (!isFinite(lo)) return;
      const mark = v.show[this.names.length - 1] ? this.mark?.() : null;
      if (mark != null) { lo = Math.min(lo, mark); hi = Math.max(hi, mark); }   // 門檻永遠看得到
      if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
      // 縱軸：放大立刻、縮小慢慢來，避免畫面一直跳
      const rs = ((this.range ??= [[], []])[k]), r = rs[a];
      if (r) { lo = Math.min(lo, r[0] + (lo - r[0]) * 0.05); hi = Math.max(hi, r[1] + (hi - r[1]) * 0.05); }
      rs[a] = [lo, hi];
      const pad = (hi - lo) * 0.1, L = lo - pad, H = hi + pad, Y = (y) => h - 12 - (y - L) / (H - L) * (h - 22);
      for (const y of [lo, (lo + hi) / 2, hi]) {
        g.beginPath(); g.moveTo(PL, Y(y)); g.lineTo(w - PR_, Y(y)); g.stroke();
        if (this.baro) {   // 左：氣壓（黃），右：海拔（白）
          const p = this.qnh ? altToHpa(y, this.qnh).toFixed(1) : "—", s = y.toFixed(1);
          g.fillStyle = col("amber"); g.fillText(p, 0, Y(y) + 5); g.fillStyle = col("text"); g.fillText(s, w - g.measureText(s).width, Y(y) + 5);
        } else { g.fillStyle = col("dim"); g.fillText(y.toFixed(this.dec ?? (Math.abs(y) < 10 ? 2 : 0)), 0, Y(y) + 5); }
      }
      if (mark != null) { g.strokeStyle = col("amber"); g.setLineDash([6, 6]); g.beginPath(); g.moveTo(PL, Y(mark)); g.lineTo(w - PR_, Y(mark)); g.stroke(); g.setLineDash([]);
        g.fillStyle = col("amber"); g.fillText(`發射門檻 ${mark.toFixed(1)}`, PL + 4, Y(mark) - 5); }
      for (const i of idx) {
        if (!v.show[i]) continue;
        g.strokeStyle = this.colors[i]; g.lineWidth = 1.4; g.beginPath();
        pts.forEach(([t, y], j) => (j ? g.lineTo : g.moveTo).call(g, X(t), Y(y[i])));
        g.stroke(); g.lineWidth = 1; g.strokeStyle = col("k3");
      }
    });
    if (this.baro) { g.fillStyle = col("amber"); g.fillText("氣壓 hPa", PL + 4, 16); const s = "海拔 m"; g.fillStyle = col("text"); g.fillText(s, w - PR_ - g.measureText(s).width - 4, 16); }
    else this.names.forEach((n, i) => { if (v.show[i]) { g.fillStyle = this.colors[i]; g.fillText(n, w - PR_ - g.measureText(this.names.slice(i).join("  ")).width - 4, 16); } });
  }
}
let charts;
const PEAK = { t: 0, st: null, alt: null, g: null };   // 進入 ARMED 之後的最大值（即時數據，頻率比 SD 記錄低，準確值看回放）
function onSensor(r, u) {
  if (u.pressure_hpa != null && u.alt_m != null) { charts.baro.push(r.t, [u.alt_m]); charts.baro.qnh = hpaToQnh(u.pressure_hpa, u.alt_m); }
  charts.acc.push(r.t, [u.g_total, u.axial_g]);
  const st = stateId();
  if (r.t < PEAK.t || (st === ENI.state.ARMED && PEAK.st !== st)) PEAK.alt = PEAK.g = null;   // 重開機、新任務、進入 ARMED：重新開始
  PEAK.t = r.t; PEAK.st = st;
  PEAK.alt = Math.max(PEAK.alt ?? -Infinity, u.alt_m); PEAK.g = Math.max(PEAK.g ?? -Infinity, u.g_total);
  S.sensor = u;
  gaugesDirty = true;
}
// 先排下一格再畫：任何一個區塊出錯都不能讓整個大螢幕停止更新（錯誤只在終端機記一次）
let frameErr = false;
function frame() {
  requestAnimationFrame(frame);
  try { for (const c of Object.values(charts)) c.draw(); if (gaugesDirty) { gaugesDirty = false; renderGauges(); } }
  catch (e) { if (!frameErr) { frameErr = true; console.error(e); termLog("WARNING", `大螢幕繪圖錯誤：${e.message}（畫面會繼續更新）`); } }
}

// ---------------------------------------------------------------------------
// 儀表盤
// ---------------------------------------------------------------------------
let gaugesDirty = false;
// 儀表盤（05 §4.2）：海拔、垂直速度、綜合 G 值；沒有校正，姿態、傾角、角速度不準，不顯示；說明牌在儀表上方（與指示燈相同），儀表內上方寫單位、下方只有數值
// 高度＝海拔（氣壓計＋天氣的 QNH）；高度計式：指針一圈 100 m。垂直速度：指針朝上為 0，左負右正；G 值：左下 0 → 右下 10 g
const GAUGES = [
  ["alt", "海拔", "m", "alti", 100, (u) => u.alt_m, 1],
  ["vel", "垂直速度", "m/s", "pm", 60, (u) => u.vel_ms, 1],         // 氣壓高度微分（codec.Units），上升正、下降負
  ["g", "綜合 G 值", "g", "pos", 10, (u) => u.g_total, 1],          // 三軸合成的大小：不受安裝方向影響，靜止 1 g
];
const READOUTS = [
  ["axial", "軸向加速度", "g", () => S.sensor?.axial_g, 1, "狀態判定用：航電用箭身軸向加速度判斷發射與燃畢。直立靜止應接近 +1 g"],
  ["altmax", "最大海拔", "m", () => PEAK.alt, 1, "進入 ARMED 之後的最大值"],
  ["gmax", "最大 G 值", "g", () => PEAK.g, 1, "進入 ARMED 之後的最大綜合 G 值；即時數據的頻率較低，準確值看回放"],
  ["baro", "氣壓", "hPa", () => S.sensor?.pressure_hpa, 1],
  ["temp", "溫度", "°C", () => S.sensor?.temp_c, 1],
  ["vbat", "電池電壓", "V", () => S.vbat == null ? null : S.vbat / 1000, 2],
];
function buildGauges() {
  const pol = (a, r) => [50 + r * Math.sin(a * Math.PI / 180), 50 - r * Math.cos(a * Math.PI / 180)];
  const tick = (a, r0, r1) => { const [x1, y1] = pol(a, r0), [x2, y2] = pol(a, r1); return `<line class="tick" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`; };
  const html = GAUGES.map(([id, label, unit, kind]) => {
    // 高度計：10 格一圈（每格 10 m，標 0–9）；其他：−135°…+135° 共 10 格，0 的刻度較長（pm 在正上方、pos 在左下）
    const ticks = kind === "alti"
      ? Array.from({ length: 10 }, (_, i) => tick(i * 36, 38, 45) + `<text class="tn" x="${pol(i * 36, 31)[0]}" y="${pol(i * 36, 31)[1] + 3}">${i}</text>`).join("")
      : Array.from({ length: 11 }, (_, i) => tick(-135 + i * 27, i === (kind === "pm" ? 5 : 0) ? 34 : 40, 45)).join("");
    return `<div class="gauge"><div class="plate">${label}</div><svg viewBox="0 0 100 100"><circle class="face" cx="50" cy="50" r="47"/>${ticks}
      <text class="u" x="50" y="${kind === "alti" ? 42 : 30}">${unit}</text>
      <line class="needle" id="n-${id}" x1="50" y1="50" x2="50" y2="12" style="transform-origin:50px 50px;transform:rotate(0deg)"/>
      <circle class="hub" cx="50" cy="50" r="4"/>
      <text class="num" id="v-${id}" x="50" y="80">—</text></svg></div>`;
  });
  $("#gauges").innerHTML = html.join("");
}
function renderGauges() {
  const u = S.sensor;
  for (const [id, , , kind, max, f, d] of GAUGES) {
    const v = u ? f(u) : null;
    $(`#v-${id}`).textContent = fixw(v, d);
    const a = v == null ? (kind === "pos" ? -135 : 0) : kind === "pos" ? -135 + 270 * Math.max(0, Math.min(1, v / max)) : kind === "alti" ? (((v % max) + max) % max) / max * 360 : 135 * Math.max(-1, Math.min(1, v / max));
    $(`#n-${id}`).style.transform = `rotate(${a}deg)`;
  }
  for (const [id, , , f, d] of READOUTS) $(`#ro-${id}`).textContent = fixw(f(), d);
}
function renderDash() {
  renderLamps();
  renderDesk();
  $("#m-name").textContent = S.texts.find((t) => t.field === 0)?.text ?? (S.header ? "（未命名任務）" : "沒有任務");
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
    ["任務編號", S.mission?.id ?? "—"],
    ["目的", h ? EN.purpose[h.purpose]?.zh : "—"],
    ["地點", loc ?? "—"],
    ["負責人", text("LEAD") ?? "—"],
    ["協定", h && h.format_version !== PR.version ? `⚠ 任務 v${h.format_version} ≠ MCC v${PR.version}` : `v${PR.version}`],
  ];
}
// 大螢幕「任務狀態」：名稱、時間、連線、天氣與 QNH、模擬（每秒更新）；點進去是任務設定（screen.js missionDialog）
function renderInfo() {
  const h = S.header, loc = S.texts.find((t) => t.field === 1)?.text;
  $("#m-sub").textContent = h ? `${EN.purpose[h.purpose]?.zh ?? ""}${loc ? " · " + loc : ""}` : S.link.active === "NONE" ? "未連線：自動尋找航電中；也可直接建立 SIL 任務" : "建立任務：點這個區塊或輸入 mission new";
  const mode = S.status ? EN.mode[S.status.mode]?.name : null;
  const link = S.link.active === "NONE" ? (S.scan?.state === "scanning" ? "尋找航電中…" : "未連線") : `${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}${mode ? " · " + mode : ""}`;
  const hm = S.hil?.meta, hp = S.hil?.file ? `${HIL_PHASE[S.hil.phase] ?? "—"}${S.hil.t_s != null ? ` ${S.hil.t_s} / ${S.hil.duration_s} s` : ""}` : null;
  const rows = [
    ["電腦時間", new Date().toLocaleTimeString("zh-TW", { hour12: false })],
    ["任務時間", S.t != null ? fmtT(S.t).slice(0, -4) : "—"],
    ["已進行", S.t != null ? `${Math.floor(S.t / 60000)} 分 ${Math.floor(S.t / 1000) % 60} 秒` : "—"],
    ["連線", link],
    ["天氣", wxShow()],
    ["QNH", `${pv("QNH") != null ? fmtParam(PN.QNH, pv("QNH")) : "—"}（${WX.manual ? "手動" : "自動"}）`],
    ["模擬", hp ? `${hp}` : "—"],
    ["模擬數據", S.hil?.file ? `${S.hil.file}${hm?.apogee_m != null ? `　頂點 ${hm.apogee_m} m` : ""}` : "—"],
  ];
  $("#m-grid").replaceChildren(...rows.flatMap(([k, v]) => [el("span", {}, k), el("b", {}, v)]));
}

// 天氣（05 §1）：Open-Meteo（免 API key），位置向瀏覽器要一次。開頁先抓一次、之後每 10 分鐘；
// 沒抓到且 QNH 不是手動時每分鐘重試。HIL / SIL 任務不抓（注入的是 OpenRocket 的標準大氣，QNH 應維持 1013.2 hPa）。
// 抓到後自動把海平面氣壓寫進 QNH（連線中、ARMED 前、相差 ≥ 0.1 hPa）；手動改過 QNH 就不覆蓋，直到按「改回自動」。
// 更新失敗（沒網路）時保留上一次的天氣與 QNH，並標上取得時間；上一次的資料存在 localStorage，重開頁面 12 h 內仍沿用。
const WX = { text: "取得中…", got: false, qnh: null, t: 0, manual: localStorage.getItem("mcc.qnhManual") === "1", pos: null, next: 0, busy: false, paused: false, tried: null };
try { const o = JSON.parse(localStorage.getItem("mcc.weather")); if (Date.now() - o.t < 43200000) Object.assign(WX, { text: o.text, qnh: o.qnh, t: o.t, got: true }); } catch { }
const wxShow = (paused = "HIL / SIL 任務：停止更新") => WX.paused ? paused
  : WX.text + (WX.stale ? `（${new Date(WX.t).toTimeString().slice(0, 5)} 的資料，更新失敗）` : "");
const WMO = [[0, "☀"], [3, "⛅"], [48, "🌫"], [67, "🌧"], [77, "🌨"], [82, "🌦"], [99, "⛈"]];
const simMission = () => S.link.active === "SIL" || ["HIL", "SIL"].includes(EN.purpose?.[S.header?.purpose]?.name);
function weatherTick() {
  WX.paused = simMission();
  if (WX.paused) return;
  if (!WX.busy && Date.now() >= WX.next) getWeather();
  applyQnh();
}
function setQnhManual(on) {
  WX.manual = on; localStorage.setItem("mcc.qnhManual", on ? "1" : "0");
  if (!on) { WX.tried = null; WX.next = 0; weatherTick(); }
  renderInfo();
}
const locate = () => WX.pos ? Promise.resolve(WX.pos) : new Promise((res, rej) => navigator.geolocation
  ? navigator.geolocation.getCurrentPosition((p) => res(WX.pos = p.coords), rej, { timeout: 10000 }) : rej(new Error("no geolocation")));
async function getWeather() {
  WX.busy = true;
  try {
    const { latitude: la, longitude: lo } = await locate();
    const j = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${la.toFixed(2)}&longitude=${lo.toFixed(2)}&current=temperature_2m,wind_speed_10m,wind_direction_10m,pressure_msl,weather_code&wind_speed_unit=ms`)).json();
    const c = j.current, icon = WMO.find(([k]) => c.weather_code <= k)?.[1] ?? "";
    WX.got = true; WX.qnh = c.pressure_msl; WX.tried = null; WX.t = Date.now(); WX.stale = false;
    WX.text = `${icon} ${c.temperature_2m.toFixed(0)}°C  風 ${c.wind_speed_10m.toFixed(1)} m/s ${c.wind_direction_10m}°  ${c.pressure_msl.toFixed(1)} hPa`;
    localStorage.setItem("mcc.weather", JSON.stringify({ text: WX.text, qnh: WX.qnh, t: WX.t }));
    WX.next = Date.now() + 600000;
  } catch {
    WX.stale = WX.got;   // 已有天氣：保留舊資料（含 QNH），只標註更新失敗
    if (!WX.got) WX.text = WX.pos ? "無法取得天氣（沒有網路？）" : "無法定位（瀏覽器未允許位置？）";
    WX.next = Date.now() + (WX.manual ? 600000 : 60000);
  }
  WX.busy = false; renderInfo(); applyQnh();
}
// 把天氣的海平面氣壓寫進 QNH（不需確認；航電記錄一筆 PARAM）。同一個值失敗過就不重送，等下一次天氣
async function applyQnh() {
  const p = PN.QNH, raw = WX.qnh == null ? null : Math.round(WX.qnh * 10), cur = S.params[p.id];
  if (WX.manual || WX.paused || raw == null || WX.tried === raw || cur == null || raw === cur || locked(p) || !S.is_mcc || raw < p.min || raw > p.max) return;
  WX.tried = raw;
  await run(`QNH = ${(raw / 10).toFixed(1)} hPa（天氣自動）`, "SET_PARAM", { param_id: p.id, value: raw }, {});
}

// ---------------------------------------------------------------------------
// 控制台區塊：桌面上的參數按鍵（左 2、右 2），點擊開啟參數視窗
// ---------------------------------------------------------------------------
// top：放在參數表上方的工具；tools：放在下方的工具（system.js）
const BLOCKS = [
  { id: "data", zh: "數據與濾波", en: "DATA", groups: ["log", "filter"], tools: () => sdTools() },
  { id: "link", zh: "通訊設定", en: "LINK", groups: ["link"], open: linkDialog },
  { id: "flight", zh: "飛行與安全", en: "FLIGHT", groups: ["flight", "safety"], top: (rows) => simPicker(rows), tools: () => fireTools() },
  { id: "cal", zh: "校準系統", en: "CAL / SYS", groups: ["cal", "sys"], top: () => [calTools(), qnhTools(), soundTools()] },
];
const groupParams = (g) => { const G = PR.param_groups.find((x) => x.name === g); return PR.params.filter((p) => p.id >= G.from && p.id <= G.to); };

function renderAll() { renderDash(); renderProfile(); renderInfo(); renderGauges(); }

// ---------------------------------------------------------------------------
// 視窗
// ---------------------------------------------------------------------------
// openModal、closeModal、msgBox、setMsg 在 shared.js

// 確認視窗。危險指令（protocol.yaml 的 password）：有任務時輸入任務密碼；沒有任務只按確認。回傳 {password} 或 null
async function authorize({ title, danger, body = [] }) {
  const needPw = !!danger && missionActive();
  const pw = el("input", { type: "password", placeholder: "建立任務時設定的密碼", autocomplete: "off" });
  const m = msgBox(), ok = el("button", { class: danger ? "danger" : "primary" }, "確認"), cancel = el("button", { onclick: () => closeModal(null) }, "取消");
  ok.onclick = () => {
    if (needPw && !pw.value) return setMsg(m, "請輸入密碼");
    closeModal({ password: needPw ? pw.value : "" });
  };
  pw.onkeydown = (e) => { if (e.key === "Enter") ok.onclick(); };
  // 忘記密碼：就地換成「新密碼」欄位，送出後直接生效並填回密碼欄
  const forgot = el("button", { class: "link", onclick: () => forgotConfirm(form, () => form.replaceChildren(...passwordForm((p) => {
    pw.value = p; form.replaceChildren(el("label", {}, "密碼"), el("div", { class: "row" }, pw, forgot)); setMsg(m, "密碼已修改並填入，按確認送出", true); pw.focus();
  }))) }, "忘記密碼");
  const form = el("div", { class: "form" }, !danger ? [] : needPw ? [el("label", {}, "密碼"), el("div", { class: "row" }, pw, forgot)] : [el("label", {}, "密碼"), el("span", {}, "沒有任務，不需要密碼")]);
  if (needPw) setTimeout(() => pw.focus(), 0);
  return openModal(el("h2", {}, title), ...body, form, m, el("div", { class: "actions" }, cancel, ok));
}

// 忘記密碼：先連續確認兩次（就地顯示在表單裡），才出現新密碼欄位
function forgotConfirm(box, then) {
  const ask = (text, next) => box.replaceChildren(el("span"), el("div", { class: "warnbox" }, text,
    el("div", { class: "row" }, el("button", { class: "danger", onclick: next }, "確定"), el("button", { onclick: () => closeModal() }, "取消"))));
  ask("確定要重設任務密碼嗎？", () => ask("再確認一次：重設後舊密碼立即失效（航電記錄 PASSWORD_CHANGED）。", then));
}
// 設定新的任務密碼（忘記密碼）：不需要舊密碼，按下就送 MISSION_PASSWORD。回傳表單欄位（.form 的子元素）
function passwordForm(done) {
  const p1 = el("input", { type: "password", autocomplete: "new-password" }), p2 = el("input", { type: "password", autocomplete: "new-password" });
  const m = el("span", { class: "msg" }), go = el("button", { class: "primary" }, "設定新密碼");
  go.onclick = async () => {
    if (!p1.value) return setMsg(m, "請輸入新密碼");
    if (p1.value !== p2.value) return setMsg(m, "兩次密碼不同");
    if (!allowed("MISSION_PASSWORD")) return setMsg(m, `${stateName(stateId())} 狀態不可修改密碼（需要有任務）`);
    go.disabled = true;
    const r = await run("修改任務密碼", "MISSION_PASSWORD", undefined, { password: p1.value });
    go.disabled = false;
    if (r.result !== "OK") return setMsg(m, `${r.result}：${r.zh}`);
    done(p1.value);
  };
  p2.onkeydown = (e) => { if (e.key === "Enter") go.onclick(); };
  setTimeout(() => p1.focus(), 0);
  return [el("label", {}, "新密碼"), p1, el("label", {}, "再輸入一次"), el("div", { class: "row" }, p2, go), el("span"), m];
}
// 任務設定、終端機 mission password：只改密碼的視窗
function passwordDialog() {
  const form = el("div", { class: "form" });
  forgotConfirm(form, () => form.replaceChildren(...passwordForm(() => { closeModal(); })));
  return openModal(el("h2", {}, "修改任務密碼"), el("div", { class: "msg" }, "忘記密碼時使用：不需要舊密碼，送出後新密碼立即生效（航電記錄 PASSWORD_CHANGED）。"),
    form, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消")));
}

// 匯出參數檔（任務設定）：目前航電的參數 → params/<名稱>.params.json；名稱預設為任務名稱。同名時再按一次「覆蓋」
function paramExportDialog() {
  const d = new Date(), ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const name = el("input", { size: 30, value: S.texts.find((t) => t.field === 0)?.text || `未命名-${ymd}` });
  const note = el("input", { size: 40, placeholder: "例如：第二次靜態測試後調整發射門檻" });
  const m = msgBox(), ok = el("button", { class: "primary" }, "匯出");
  let overwrite = false;
  name.oninput = () => { overwrite = false; ok.textContent = "匯出"; ok.className = "primary"; setMsg(m, ""); };
  ok.onclick = async () => {
    const r = await api({ k: "param_export", name: name.value, note: note.value, overwrite });
    if (r.result === "EXISTS") { overwrite = true; ok.textContent = "覆蓋"; ok.className = "danger"; return setMsg(m, `${r.zh}，再按一次「覆蓋」取代舊檔`); }
    if (r.result !== "OK") return setMsg(m, `${r.result}：${r.zh}`);
    termLog("ok", r.zh);
    closeModal();
  };
  setTimeout(() => name.select(), 0);
  return openModal(el("h2", {}, "匯出參數檔"),
    el("div", { class: "form" }, el("label", {}, "檔名"), el("div", { class: "row" }, name, el("span", { class: "en" }, ".params.json")),
      el("label", {}, "備註"), note),
    el("div", { class: "msg" }, `存到 params/（共用的參數組合，可以 commit）。內容是航電目前的全部 ${Object.keys(S.params).length} 個參數；建立任務時「參數來源 = 參數檔」可以再匯入。`),
    m, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消"), ok));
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
  const table = el("table", {}, el("tr", {}, ["參數", "中文", "值", "單位", "預設", "範圍", ""].map((h) => el("th", {}, h))));
  for (const g of b.groups) for (const p of groupParams(g)) {
    const raw = S.params[p.id], inp = paramInput(p, raw);
    const tr = el("tr", { class: p.cal && raw === p.default ? "caldef" : "", title: p.note ?? "" },
      el("td", { class: "en" }, p.name), el("td", {}, p.zh), el("td", {}, inp), el("td", {}, p.unit ?? ""),
      el("td", {}, fmtParam(p, p.default)), el("td", {}, p.min != null ? `${fmtParam({ ...p, unit: "" }, p.min)}–${fmtParam({ ...p, unit: "" }, p.max)}` : ""),
      el("td", {}, `${p.password ? "🔑" : ""}${locked(p) ? "🔒" : ""}`));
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
  await openModal(el("h2", {}, `${b.zh} ${b.en}`), b.top?.(rows), el("div", { class: "msg" }, "黃色名稱 = 仍為預設值的校準參數；🔑 = 危險參數，有任務時需要任務密碼；🔒 = ARMED 後鎖定"), table, m, b.tools?.(rows), el("div", { class: "actions" }, cancel, ok));
}

// 修改參數：一般參數直接送出（參數視窗已按過確認）；危險參數各自要確認＋任務密碼
// 使用者改 QNH（參數視窗、終端機）= 手動：之後天氣不再自動覆蓋
async function setParams(changes) {
  if (changes.some(({ p }) => p === PN.QNH)) setQnhManual(true);
  for (const { p, v } of [...changes.filter((c) => !c.p.password), ...changes.filter((c) => c.p.password)]) {
    const a = p.password ? await authorize({ title: `修改 ${p.name}`, danger: true, body: [el("div", {}, `${p.zh}：${fmtParam(p, S.params[p.id])} → ${fmtParam(p, v)}`)] }) : {};
    if (a) await run(`${p.name} = ${fmtParam(p, v)}`, "SET_PARAM", { param_id: p.id, value: v }, a);
  }
}

// --- 任務（任務設定在大螢幕「任務狀態」區塊裡，見 screen.js missionDialog） ---
const EN_STATE = (n) => ENI.state[n];

// 建立任務（05 §2）：實際飛行 / 實際測試 / HIL / SIL；未連線時只能 SIL。開著時暫停自動掃描，關閉後恢復
async function missionNewDialog() {
  api({ k: "scan", op: "pause" });
  const linked = S.link.active !== "NONE" && S.link.active !== "SIL";
  const sims = (await api({ k: "sims" })).sims ?? [];
  const files = (await api({ k: "param_files" })).files ?? [];
  const order = ["FLIGHT", "TEST", "HIL", "SIL"];
  const f = {
    name: el("input", { size: 30, placeholder: "可中文" }), location: el("input", { size: 30 }),
    purpose: el("select", {}, order.map((n) => PR.enums.purpose.find((p) => p.name === n)).map((p) =>
      el("option", { value: p.name, disabled: !linked && p.name !== "SIL", selected: !linked && p.name === "SIL" }, p.zh))),
    sim: el("select", {}, sims.map((x, i) => el("option", { value: i }, `${x.folder} / ${x.sim}${x.sensor ? "" : "（尚未轉換）"}${x.used_by.length ? "" : "　· 未經 HIL/SIL 測試"}`))),
    lead: el("input", { size: 30, placeholder: "全名" }), password: el("input", { type: "password", autocomplete: "new-password" }),
    password2: el("input", { type: "password", autocomplete: "new-password" }),
    // 參數來源：OPENROCKET、FILE 是地面站的選項（以韌體預設值建立任務，再送 OpenRocket 算出的參數 / params/ 參數檔的參數）
    source: el("select", {}, [["OPENROCKET", "OpenRocket 匯入並計算"], ["FILE", "參數檔"], ["DEFAULT", "韌體預設值"], ["CURRENT", "使用韌體內的參數"]]
      .map(([v, zh]) => el("option", { value: v, selected: v === (sims.length ? "OPENROCKET" : "CURRENT"),
        disabled: (v === "OPENROCKET" && !sims.length) || (v === "FILE" && !files.length) }, zh))),
    file: el("select", {}, files.map((x) => el("option", { value: x.name },
      `${x.name}　· ${x.source?.mission_name || "（沒有任務）"}　${x.exported.slice(0, 16).replace("T", " ")}${x.note ? `　· ${x.note}` : ""}`))),
    cal: el("input", { type: "checkbox" }),
  };
  const simRow = [el("label", {}, "OpenRocket 模擬"), el("div", { class: "row" }, f.sim, el("a", { href: "/archive#sim", target: "_blank" }, "管理模擬…"))];
  const fileRows = [el("label", {}, "參數檔"), f.file, el("span"),
    el("label", { class: "row" }, f.cal, "包含校準參數（IMU 方向、加速度計、電池電壓：跟著板子，換板子不要勾）")];
  // 用 style.display 隱藏：.row 有自己的 display，hidden 屬性蓋不掉，格線會錯位（實際飛行 / 實際測試時版面跑掉）
  const needSim = () => ["HIL", "SIL"].includes(f.purpose.value) || f.source.value === "OPENROCKET";
  const showSim = () => {
    simRow.forEach((e) => (e.style.display = needSim() ? "" : "none"));
    fileRows.forEach((e) => (e.style.display = f.source.value === "FILE" ? "" : "none"));
  };
  f.purpose.onchange = f.source.onchange = showSim;
  const m = msgBox(), ok = el("button", { class: "primary" }, "建立"), cancel = el("button", { onclick: () => closeModal() }, "取消");
  ok.onclick = async () => {
    const purpose = f.purpose.value, sim = needSim() ? sims[+f.sim.value] : null;
    if (!f.name.value.trim()) return setMsg(m, "請輸入任務名稱");
    if (!f.lead.value.trim()) return setMsg(m, "請輸入負責人");
    if (!f.password.value) return setMsg(m, "請設定密碼（危險操作時需要）");
    if (f.password.value !== f.password2.value) return setMsg(m, "兩次密碼不同");
    if (needSim()) {
      if (!sim) return setMsg(m, "simulation/ 沒有 OpenRocket 匯出檔，請先到任務檔案室加入模擬");
      if (!sim.sensor) {
        setMsg(m, "轉換 OpenRocket 數據中…", true);
        const c = await api({ k: "sim_convert", folder: sim.folder, sim: sim.sim });
        if (c.result === "FORMAT") return orHelp(c.zh, (...x) => { closeModal(); openModal(...x, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉"))); });
        if (c.result !== "OK") return setMsg(m, `${c.result}：${c.zh}`);
      }
    }
    ok.disabled = true; setMsg(m, "建立中…", true);
    const r = await api({
      k: "mission_new", name: f.name.value.trim(), location: f.location.value.trim(), purpose, lead: f.lead.value.trim(),
      password: f.password.value, param_source: f.source.value, sim: sim && { folder: sim.folder, sim: sim.sim },
      param_file: f.source.value === "FILE" ? f.file.value : undefined, include_cal: f.cal.checked,
      weather: WX.got ? WX.text : "",   // 大螢幕取得的天氣（只存進任務 JSON，回放時顯示）
    });
    ok.disabled = false;
    if (r.result !== "OK") return setMsg(m, `${r.result}：${r.zh}`);
    termLog("ok", r.zh);
    closeModal();
  };
  showSim();
  await openModal(el("h2", {}, "建立任務"), el("div", { class: "form" },
    el("label", {}, "任務類型"), f.purpose, ...simRow,
    el("label", {}, "任務名稱"), f.name, el("label", {}, "時間"), el("span", {}, `${new Date().toLocaleString()}（電腦時間）`),
    el("label", {}, "地點"), f.location, el("label", {}, "負責人"), f.lead,
    el("label", {}, "密碼"), f.password, el("label", {}, "再輸入一次"), f.password2, el("label", {}, "參數來源"), f.source, ...fileRows),
    el("div", { class: "msg" }, "參數檔不會帶入 RECOVERY_ENABLE（一律關閉，要用時手動打開）、QNH（天氣或模擬自動設定）與陀螺儀零點（航電自動估計）。"),
    el("div", { class: "msg" }, linked ? "危險操作（ARM、測試點火、回收致能、結束任務、重新開機等）需要輸入這組密碼。"
      : "目前沒有連線航電，只能建立 SIL（軟體迴路模擬）任務；關閉這個視窗後會重新尋找航電。"),
    el("div", { class: "msg" }, "HIL：航電使用注入的感測器數據，不看實體離架插銷，點火只看 RECOVERY_ENABLE。SIL：電腦上的虛擬航電，不需要硬體。"),
    m, el("div", { class: "actions" }, cancel, ok));
  api({ k: "scan", op: "resume" });
}

// 結束任務（控制台的 END MISSION 按鈕）：MISSION_END → COMPLETE → 地面站自動下載、檢查、通知航電、轉檔
const endMission = () => doCommand("MISSION_END", "結束任務 END MISSION", undefined,
  [el("div", { class: "warnbox" }, "結束後航電進入 COMPLETE，地面站會下載任務檔、檢查無誤後通知航電刪除 SD 卡上的檔案並回到 IDLE。下載期間不要關閉瀏覽器。")]);
async function finishDialog() {   // 地面站重開等原因沒有自動下載時，手動開始（需要任務密碼）
  const a = await authorize({ title: "下載並存檔", danger: true, body: [el("div", { class: "msg" }, "下載任務檔 → 檢查 → 通知航電 → 轉出 CSV＋JSON")] });
  if (a) { const r = await api({ k: "finish", password: a.password }); if (r.result !== "OK") termLog("err", `存檔：${r.zh}`); }
}

// 下載與存檔進度（不可關閉的視窗；關閉分頁前也會詢問）
const JOB_ZH = { download: "下載任務檔中", verify: "檢查檔案中", export: "轉出 CSV＋JSON 中" };
let jobShown = null;
window.addEventListener("beforeunload", (e) => { if (S.job && JOB_ZH[S.job.phase]) { e.preventDefault(); e.returnValue = ""; } });
function onJob() {
  const j = S.job, phase = j?.phase ?? null;
  if (phase === jobShown && !(phase === "download")) return;
  if (JOB_ZH[phase]) {
    const pct = j.size ? Math.floor(j.got / j.size * 100) : 0;
    const body = [el("h2", {}, JOB_ZH[phase] + "…"), el("div", { class: "warnbox" }, "請不要關閉瀏覽器或拔掉連線"),
      phase === "download" ? el("div", { class: "row" }, el("progress", { max: 100, value: pct }), el("span", {}, `${pct}%　${(j.got / 1024).toFixed(1)} / ${(j.size / 1024).toFixed(1)} kB`)) : null,
      el("div", { class: "msg" }, `任務 ${j.id} → data/${j.cat}/${j.id}/`)];
    if (jobShown && JOB_ZH[jobShown]) $("#modal-box").replaceChildren(...body.filter(Boolean));
    else { closeModal(); openModal(...body).then(() => {}); modalLocked = true; }
  } else if (phase === "done" || phase === "error") {
    modalLocked = false; closeModal();
    const done = phase === "done";
    openModal(el("h2", {}, done ? "任務已存檔" : "存檔失敗"),
      el("div", { class: done ? "msg good" : "warnbox" }, done ? `任務 ${j.id} 已存到 data/${j.cat}/${j.id}/（.bin＋CSV＋JSON），航電已回到 IDLE。${j.bad ? `（有 ${j.bad} 個損壞的 frame）` : ""}` : j.error),
      el("div", { class: "actions" },
        done ? el("a", { class: "button primary", href: `/archive?id=${j.id}`, onclick: () => api({ k: "job_clear" }) }, "到任務檔案室回放") : el("button", { class: "primary", onclick: () => { api({ k: "job_clear" }); closeModal(); finishDialog(); } }, "重試"),
        el("button", { onclick: () => { api({ k: "job_clear" }); closeModal(); } }, "關閉")));
  }
  jobShown = phase;
}

// 自動掃描找到多台航電：讓使用者選（也可以跳過、直接設定任務）
let scanShown = false;
function onScan() {
  const sc = S.scan ?? {};
  if (sc.state !== "choosing") { if (scanShown) { scanShown = false; closeModal(); } return; }
  if (scanShown || modalClose) return;
  scanShown = true;
  const pick = async (port) => { scanShown = false; closeModal(); const r = await api({ k: "scan", op: "choose", port }); termLog(r.result === "OK" ? "ok" : "err", r.zh); };
  openModal(el("h2", {}, `找到 ${sc.found.length} 台航電`),
    el("table", {}, el("tr", {}, ["任務名稱", "任務建立時間（電腦）", "Port", "裝置名稱", ""].map((h) => el("th", {}, h))),
      sc.found.map((d) => el("tr", {}, el("td", {}, d.mission_name || "（沒有任務）"),
        el("td", {}, Number(d.mission_created) ? new Date(Number(d.mission_created)).toLocaleString("zh-TW", { hour12: false }) : "—"),
        el("td", { class: "en" }, d.port), el("td", { class: "en" }, d.device_name),
        el("td", {}, el("button", { class: "primary", onclick: () => pick(d.port) }, "連線"))))),
    el("div", { class: "actions" },
      el("button", { onclick: async () => { scanShown = false; closeModal(); await api({ k: "scan", op: "skip" }); missionNewDialog(); } }, "跳過，直接設定任務"),
      el("button", { onclick: () => { scanShown = false; closeModal(); api({ k: "scan", op: "pause" }).then(() => api({ k: "scan", op: "resume" })); } }, "重新掃描")));
}

// 指令確認視窗；危險指令（protocol.yaml 的 password）有任務時另外要任務密碼
async function doCommand(name, label, args, body = []) {
  const c = CMD[name];
  if (!allowed(name)) return termLog("err", `${label}：${stateName(stateId())} 狀態不可使用（允許：${c.states.join("、")}）`);
  const auth = await authorize({ title: label, danger: !!c.password, body });
  if (auth) return run(label, name, args, auth);
}

// --- ARM / NO-GO ---
function safetyTable() {
  const cal = calDefaults(), ax = S.sensor?.axial_g;
  return [
    el("table", {}, groupParams("safety").map((p) => el("tr", {}, el("td", { class: "en" }, p.name), el("td", {}, p.zh), el("td", {}, fmtParam(p, S.params[p.id]))))),
    flag("LIFTOFF_PIN") ? el("div", { class: "warnbox" }, "⚠ 離架插銷目前是「已拔出」狀態") : null,
    !pv("RECOVERY_ENABLE") ? el("div", { class: "warnbox" }, "RECOVERY_ENABLE 關閉：頂點時只記錄 RECOVERY_WOULD_FIRE，不會點火") : null,
    !pv("BACKUP_TIMER_ENABLE") ? el("div", { class: "warnbox" }, EN.purpose?.[S.header?.purpose]?.name === "FLIGHT"
      ? "⚠ 備援計時器關閉：實際飛行任務不能 ARM（航電會回 SAFETY），請先打開"
      : "⚠ 備援計時器關閉：氣壓計故障時不會點火") : null,
    ax != null && Math.abs(ax - 1) > 0.3 ? el("div", { class: "warnbox" }, `⚠ 軸向加速度 ${ax.toFixed(1)} g：火箭直立靜止時應接近 +1 g。請確認火箭已直立、IMU_AXIS_UP 設定正確，否則可能偵測不到發射`) : null,
    cal.length ? el("div", { class: "warnbox" }, `仍為預設值的校準參數：${cal.map((p) => p.name).join("、")}`) : null,
  ];
}
// ARM 按鈕：直接跳出確認＋密碼視窗（ARMED 時改為 DISARM）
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
// 模擬狀態（05 §3.2）：HIL / SIL 在建立任務時選 OpenRocket 模擬；顯示在大螢幕「任務狀態」與任務設定視窗
// ARMED 後 MCC 倒數 3 s 自動播放飛行段（hil.py）
// ---------------------------------------------------------------------------
const HIL_PHASE = { idle: "停止", pad: "發射架段", countdown: "發射倒數", flight: "飛行播放", hold: "播放完畢" };
function hilSummary(h = S.hil) {
  const m = h?.meta;
  if (!h?.file || !m) return el("div", { class: "msg" }, "沒有載入模擬數據（建立 HIL / SIL 任務時選擇）");
  const ev = Object.entries(m.events_ms ?? {}).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)} s`).join("、");
  const rows = [["檔案", h.file], ["來源", m.source], ["長度", `${h.duration_s} s，IMU ${m.hz} Hz`],
    ["軸向", `朝上 ${m.axis_up}、正面 ${m.axis_fwd}（目前參數：${fmtParam(PN.IMU_AXIS_UP, pv("IMU_AXIS_UP"))}、${fmtParam(PN.IMU_AXIS_FWD, pv("IMU_AXIS_FWD"))}）`],
    ["雜訊", m.noise ? "有" : "無"], ["頂點", `${m.apogee_m} m`], ["最大軸向比力", `${m.max_axial_g} g`],
    ["開傘下降", m.chute_descent_ms != null ? `${m.chute_descent_ms} m/s` : "—"], ["事件", ev],
    ["建議參數", Object.entries(m.suggest ?? {}).map(([k, v]) => `${k} = ${v}（目前 ${pv(k) ?? "—"}）`).join("、")]];
  return [el("table", { class: "wrap" }, rows.map(([k, v]) => el("tr", {}, el("td", {}, k), el("td", {}, String(v ?? "—"))))),
    m.synthetic_descent_mps ? el("div", { class: "warnbox" }, `⚠ 下降段為人工補齊（${m.synthetic_descent_mps} m/s），不是 OpenRocket 的模擬結果`) : null];
}

// 飛行與安全：最上方「從 OpenRocket 模擬帶入」— 選了就自動轉換（還沒轉換時）並把建議值填進參數表（黃底），按確認才送出
function simPicker(rows) {
  const sel = el("select", {}, el("option", { value: "" }, "（選擇模擬）")), info = el("div", { class: "msg" });
  let sims = [];
  api({ k: "sims" }).then((r) => { sims = r.sims ?? []; sel.append(...sims.map((x, i) => el("option", { value: i }, `${x.folder} / ${x.sim}${x.sensor ? "" : "（尚未轉換）"}`))); });
  sel.onchange = async () => {
    let x = sims[+sel.value];
    if (!x) return info.replaceChildren();
    if (!x.sensor) {
      setMsg(info, "轉換 OpenRocket 數據中…", true);
      const c = await api({ k: "sim_convert", folder: x.folder, sim: x.sim });
      if (c.result !== "OK") return setMsg(info, `${c.result}：${c.zh}`);
      x = sims[+sel.value] = (await api({ k: "sims" })).sims.find((y) => y.folder === x.folder && y.sim === x.sim) ?? x;
    }
    const i = x.info ?? {}, filled = [];
    for (const [k, v] of Object.entries(i.suggest ?? {})) {
      const r = rows.find((y) => y.p.name === k); if (!r || locked(r.p)) continue;
      r.inp.value = +(v * (r.p.scale ?? 1)).toFixed(decimals(r.p.scale ?? 1)); r.inp.oninput(); filled.push(`${k} ${v}`);
    }
    setMsg(info, `頂點 ${i.apogee_m ?? "—"} m、最大軸向 ${i.max_axial_g ?? "—"} g、開傘下降 ${i.chute_descent_ms ?? "—"} m/s。` +
      (filled.length ? `已填入：${filled.join("、")}（黃底；按確認才送出）` : "沒有可以填入的建議值"), true);
  };
  return el("div", { class: "tools" }, el("h3", {}, "從 OpenRocket 模擬帶入"), el("div", { class: "row wrap" }, sel), info);
}

// ---------------------------------------------------------------------------
// 連線控制
// ---------------------------------------------------------------------------
// 重新讀取參數：送 GET_ALL，航電回 PARAM_DUMP（連線時航電本來就會主動送；這是畫面與航電不同步時手動補救）
const paramRefresh = () => run("重新讀取參數", "GET_ALL", undefined, {});
const SCAN_ZH = { idle: "等待中（每 3 s 掃描一次）", scanning: "掃描中…", choosing: "找到多台，等待選擇", connected: "已連線" };
async function linkDialog(b) {
  const ports = (await api({ k: "ports" })).ports ?? [];
  const sel = el("select", {}, el("option", { value: "" }, "（選擇 serial port）"), ports.map((p) => el("option", { value: p.device }, `${p.device} ${p.desc}`)));
  const m = msgBox(), on = S.link.active !== "NONE";
  const act = (label, msg) => el("button", { onclick: async () => { const r = await api(msg()); r.result === "OK" ? closeModal() : setMsg(m, r.zh); } }, label);
  await openModal(el("h2", {}, "通訊設定 LINK"),
    el("div", { class: "form" },
      el("label", {}, "目前"), el("span", {}, on ? `${S.link.active} ${S.link.port ?? ""}${S.is_mcc ? "" : "（非 MCC）"}　${S.device?.device_name ?? ""}` : "未連線"),
      el("label", {}, "自動掃描"), el("span", {}, S.scan?.paused ? "暫停" : SCAN_ZH[S.scan?.state] ?? "—"),
      el("label", {}, "手動 serial"), el("div", { class: "row" }, sel, act("連線", () => ({ k: "serial", port: sel.value }))),
      el("label", {}, "手動 WiFi"), el("div", { class: "row" }, el("span", {}, `${PR.network.ap_ip}（熱點：裝置名稱，密碼在 config.h）`), act("連線", () => ({ k: "wifi" })))),
    el("div", { class: "msg" }, `未連線時地面站自動尋找航電：先試 WiFi ${PR.network.ap_ip}，再掃描所有 serial port。serial 連線時每 ${PR.network.heartbeat_ms} ms 送心跳，航電收到後關閉 WiFi；心跳中斷 ${PR.network.link_timeout_ms / 1000} s 後重新開啟。`),
    m, el("div", { class: "actions" },
      el("button", { disabled: !on, onclick: async () => { closeModal(); await api({ k: "disconnect" }); } }, "中斷連線"),
      el("button", { disabled: !on, title: "向航電重新讀取全部參數（GET_ALL）", onclick: async () => { closeModal(); await paramRefresh(); } }, "重新讀取參數"),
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
function fitStage() { fitK(); for (const c of Object.values(charts ?? {})) c.dirty = true; }

// 終端機視窗：桌面中央的終端機、` 開啟；Esc 關閉
function openTerm() { $("#term").hidden = false; $("#term-input").focus(); const o = $("#term-out"); o.scrollTop = o.scrollHeight; }
function closeTerm() { $("#term").hidden = true; $("#term-input").blur(); }



async function boot() {
  PR = await (await fetch("/protocol.json")).json();
  indexProtocol();
  charts = { baro: new Chart("baro", "#ch-baro", ["海拔"], 1, true), acc: new Chart("acc", "#ch-acc", ["綜合", "軸向"], 1) };
  charts.acc.mark = () => pv("LAUNCH_ACC_MG") == null ? null : pv("LAUNCH_ACC_MG") / 1000;   // 航電以軸向加速度超過這條線判斷發射
  fitStage(); addEventListener("resize", fitStage);
  $("#term-close").onclick = closeTerm;
  buildProfile(); buildGauges(); buildConsole(); buildScreen();
  $("#stage").append(banner("fcr"));
  $("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };   // 不可回傳 false：會取消視窗內 checkbox 的點擊
  document.addEventListener("keydown", (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName);
    if (e.key === "Escape") { if (modalClose) closeModal(); else closeTerm(); }
    else if (e.code === "Space" && !typing && !modalClose) { e.preventDefault(); nogo(); }
    else if (e.key === "`" && !modalClose) { e.preventDefault(); toggleTerm(); }
  });
  document.addEventListener("click", () => SND.ac(), { once: true });   // 瀏覽器要求使用者操作後才能發聲
  renderAll();
  connectBackend();
  setInterval(() => { weatherTick(); renderInfo(); }, 1000);
  requestAnimationFrame(frame);
}
window.addEventListener("load", boot);
