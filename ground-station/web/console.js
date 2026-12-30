// 中央控制台與控制室（05 §3）：直立面板、透視桌面、控制室背景。
// 原則：文字一律平面（HTML，不做 3D 變形）；只有形狀（桌面、按鍵、按鈕）依透視計算後用 SVG 畫。
"use strict";
const SVGNS = "http://www.w3.org/2000/svg";
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith("on")) e[k] = v; else e.setAttribute(k, v);
  for (const k of kids.flat()) if (k) e.append(k);
  return e;
};

// ---------------------------------------------------------------------------
// 桌面透視：u = -1（左）…1（右），v = 0（遠，靠面板）…1（近，桌緣）→ 舞台座標
// 版面：大螢幕 65%、直立面板 25%、桌面 10%（桌面只要放得下按鈕）
// ---------------------------------------------------------------------------
const DESK = { top: 972, h: 76, far: 810, near: 900, svgTop: 960 };
const hw = (v) => DESK.far + (DESK.near - DESK.far) * v;
const dp = (u, v) => [960 + u * hw(v), DESK.top + v * DESK.h];
const dpS = (u, v) => { const [x, y] = dp(u, v); return [x, y - DESK.svgTop]; };   // SVG 內座標
const quad = (u0, u1, v0, v1) => [dpS(u0, v0), dpS(u1, v0), dpS(u1, v1), dpS(u0, v1)].map((p) => p.join(",")).join(" ");

// 桌面上 13 樣東西等寬、等距排成一排，兩端留邊：參數按鍵 ×2、按鈕 ×4、終端機、按鈕 ×4、參數按鍵 ×2
const MARGIN = 0.03, GAP_K = 0.25, NSLOT = 13;                     // 兩端留邊（u）、間距 / 寬度
const SLOT = (2 - 2 * MARGIN) / (NSLOT + (NSLOT - 1) * GAP_K), HALF = SLOT / 2;
const slotU = (i) => -1 + MARGIN + HALF + i * SLOT * (1 + GAP_K);   // 第 i 格的中心
const KEY_U = [0, 1, 11, 12].map((i) => [slotU(i) - HALF, slotU(i) + HALF]);   // BLOCKS 的順序
const KEY_V = [0.14, 0.86];
const TERM_U = [-HALF, HALF], TERM_V = [0.1, 0.9];
// 直接控制項：按下去就有反應，不進參數視窗；說明牌在正上方的面板。開關類按鈕亮著 = ON
// 左：警報確認、蜂鳴器、備援計時（普通，黃）＋回收致能（紅）；右：測試點火、結束任務、NO-GO、ARM（重要，紅）
// 紅色按鈕都需要任務密碼（NO-GO 除外）
const toggleParam = (name) => setParams([{ p: PN[name], v: pv(name) ? 0 : 1 }]);
const CONTROLS = [
  { id: "master", u: slotU(2), tone: "a", zh: "警報確認", en: "MASTER", run: () => ackAlarm() },
  { id: "buzz", u: slotU(3), tone: "a", zh: "蜂鳴器", en: "BUZZER", run: () => toggleParam("BUZZER_ENABLE") },
  { id: "backup", u: slotU(4), tone: "a", zh: "備援計時", en: "BACKUP", run: () => backupSwitch() },
  { id: "rec", u: slotU(5), tone: "r", zh: "回收致能", en: "RECOVERY", run: () => toggleParam("RECOVERY_ENABLE") },
  { id: "fire", u: slotU(7), tone: "r", zh: "測試點火", en: "TEST FIRE", run: () => fireTest() },
  { id: "end", u: slotU(8), tone: "r", zh: "結束任務", en: "END", run: () => endMission() },
  { id: "nogo", u: slotU(9), tone: "r", zh: "NO-GO", en: "SPACE", run: () => nogo() },   // 按下後亮著，直到重新 ARM
  { id: "arm", u: slotU(10), tone: "r", zh: "ARM", en: "待射／解除", run: () => armSwitch() },
];
const CTL_V = 0.42;
// 備援計時器：關閉前先確認（關掉後只靠氣壓判斷頂點）；打開直接送出
async function backupSwitch() {
  const on = !!pv("BACKUP_TIMER_ENABLE");
  if (on && !await authorize({ title: "關閉備援計時器", body: [el("div", { class: "warnbox" },
    `關閉後，氣壓沒有判斷到頂點時不會在 ${fmtParam(PN.APOGEE_PREDICT_MS, pv("APOGEE_PREDICT_MS"))} + ${fmtParam(PN.BACKUP_DELAY_MS, pv("BACKUP_DELAY_MS"))} 後自動進入 APOGEE。`)] })) return;
  toggleParam("BACKUP_TIMER_ENABLE");
}

// 螢幕上代表文字的綠線（透視中的細長四邊形）
const BAR_W = [[0.8, 0.55, 0.7], [0.6, 0.85, 0.4], [0.75, 0.5, 0.65], [0.5, 0.7, 0.8], [0.85, 0.45, 0.6], [0.65, 0.8, 0.5], [0.7, 0.6, 0.75], [0.55, 0.75, 0.45]];
const bar = (u0, u1, v0, v1, k, frac) => {
  const pu = (u1 - u0) * 0.14, pv = (v1 - v0) * 0.2, rowH = (v1 - v0 - 2 * pv) / 3;
  const y0 = v0 + pv + k * rowH + rowH * 0.3;
  return quad(u0 + pu, u0 + pu + (u1 - u0 - 2 * pu) * frac, y0, y0 + rowH * 0.38);
};

function buildDesk() {
  const svg = $("#desk");
  svg.append(sv("polygon", { points: quad(-1, 1, 0, 1), class: "m-desk" }));   // 桌板（與直立面板同色，沒有外框）
  // 參數按鍵：小黑螢幕＋幾條綠線（不寫字）
  BLOCKS.forEach((b, i) => {
    const [u0, u1] = KEY_U[i], [v0, v1] = KEY_V;
    svg.append(sv("g", { class: "key", id: `key-${b.id}`, onclick: () => openBlock(b) },
      sv("polygon", { class: "scr", points: quad(u0, u1, v0, v1) }),
      BAR_W[i].map((f, k) => sv("polygon", { class: "bar", points: bar(u0, u1, v0, v1, k, f) }))));
  });
  // 真正的終端機：平常全黑；有通知時閃出幾條綠線
  svg.append(sv("g", { class: "key", id: "deskterm", onclick: () => toggleTerm() },
    sv("polygon", { class: "scr", points: quad(...TERM_U, ...TERM_V) }),
    [0, 1, 2].map((k) => sv("polygon", { class: "flash", id: `dt-${k}`, points: bar(...TERM_U, ...TERM_V, k, 0.6) }))));
  // 直接控制項：圓柱按鈕，外框（base）與參數按鍵同寬；按下時按帽沉到與桌面齊平（--h）
  for (const c of CONTROLS) {
    const [x, y] = dpS(c.u, CTL_V), R = HALF * hw(CTL_V), rx = R * 0.78, ry = rx * 0.42, h = rx * 0.32;
    svg.append(sv("g", { class: `ctl ${c.tone}`, id: `c-${c.id}`, style: `--h:${h}px`, onclick: c.run },
      sv("ellipse", { class: "base", cx: x, cy: y + h, rx: R, ry: R * 0.42 }),
      sv("path", { class: "side", d: `M${x - rx},${y} v${h} a${rx},${ry} 0 0 0 ${2 * rx},0 v${-h} Z` }),
      sv("ellipse", { class: "top", cx: x, cy: y, rx, ry })));
  }
  buildPanelLabels();
}

// 面板最下排的說明牌：解說正下方桌面上的東西；點牌子與點按鍵效果相同
function buildPanelLabels() {
  const box = $("#desk-labels"), x0 = 150;
  const plate = (u, zh, en, onclick) => {
    const [a] = dp(u - HALF, 0), [b] = dp(u + HALF, 0);
    box.append(el("div", { class: "plate click", style: `left:${a - x0}px;width:${b - a}px`, onclick }, el("b", {}, zh), el("span", {}, en)));
  };
  BLOCKS.forEach((b, i) => plate((KEY_U[i][0] + KEY_U[i][1]) / 2, b.zh, b.en, () => openBlock(b)));
  plate(0, "終端機", "TERMINAL", () => toggleTerm());
  for (const c of CONTROLS) plate(c.u, c.zh, c.en, c.run);
}

const openBlock = (b) => (b.open ?? paramDialog)(b);

function renderDesk() {
  for (const b of BLOCKS) $(`#key-${b.id}`).classList.toggle("locked", !!b.groups?.some((g) => groupParams(g).some(locked)));
  renderControls();
}
function renderControls() {
  const st = stateId();
  $("#c-arm").classList.toggle("lit", st != null && st >= 2 && st <= 8);   // ARMED … LANDED
  $("#c-nogo").classList.toggle("lit", flag("NOGO_LATCHED"));
  $("#c-rec").classList.toggle("lit", !!pv("RECOVERY_ENABLE"));
  $("#c-buzz").classList.toggle("lit", !!pv("BUZZER_ENABLE"));
  $("#c-backup").classList.toggle("lit", !!pv("BACKUP_TIMER_ENABLE"));
  $("#c-fire").classList.toggle("lit", flag("RECOVERY_OUT"));
  $("#c-end").classList.toggle("lit", st === ENI.state.COMPLETE);
  $("#c-master").setAttribute("class", `ctl ${ambient >= 2 ? "lit " + SEV[ambient] : ""}`);
}

// ---------------------------------------------------------------------------
// 直立面板：狀態燈（每顆上方有說明牌）
// ---------------------------------------------------------------------------
// 每顆燈：[id, 說明, 狀態 → 亮燈的 class（r 紅＝重要、a 黃＝普通）, 點擊]；燈是寫著說明的矩形（像飛機的警示燈板），熄滅時是背景色
// 指示燈全在左側（3×3），數字顯示全在右側；ON / OFF 參數（回收致能、備援計時、蜂鳴器）也各有一顆
const LAMPS = [
  ["pin", "離架插銷", () => flag("LIFTOFF_PIN") && "a"],
  ["rec", "回收致能", () => flag("RECOVERY_ENABLE") && "r"],
  ["fire", "點火", () => flag("RECOVERY_OUT") ? "r blink" : flag("PYRO_DONE") && (S.fired ? "r" : "a")],   // 輸出中紅閃；決定過之後：有輸出（收到 RECOVERY_FIRE）紅、沒輸出或沒收到黃
  ["backup", "備援計時", () => pv("BACKUP_TIMER_ENABLE") && "a"],
  ["buzz", "蜂鳴器", () => pv("BUZZER_ENABLE") && "a"],
  ["log", "記錄中", () => flag("LOGGING") && "a"],
  ["fault", "異常", () => faults().length > 0 && "r", () => faultDialog()],
  ["cal", "未校準", () => flag("CAL_DEFAULT") && "a", () => calDialog()],
  ["wifi", "WiFi", () => flag("WIFI_ON") && "a", () => openBlock(BLOCKS.find((b) => b.id === "link"))],   // serial 心跳時航電關閉 WiFi
];
function buildLamps() {
  $("#lamps").append(...LAMPS.map(([id, zh, , click]) => el("div", { class: "lamp" + (click ? " click" : ""), id: `lamp-${id}`, onclick: click }, zh)));
  $("#readouts").append(...READOUTS.map(([id, zh, unit, , , title]) => el("div", { class: "readout", title },
    el("div", { class: "plate" }, zh), el("div", { class: "rv" }, el("b", { id: `ro-${id}` }, "—"), el("span", { class: "unit" }, unit)))));
}
function renderLamps() {
  for (const [id, , on, click, local] of LAMPS) $(`#lamp-${id}`).className = "lamp " + (((S.status || local) && on()) || "") + (click ? " click" : "");
}

// ---------------------------------------------------------------------------
// 通知：CAUTION / WARNING → 大螢幕「錯誤碼與重要通知」；其餘 → 桌面終端機閃出幾行綠字
// ---------------------------------------------------------------------------
let flashK = 0;
function notify(cls, text) {
  if (cls === "raw") return;
  if (cls === "CAUTION" || cls === "WARNING") {
    const box = $("#alerts");
    box.querySelector(".none")?.remove();
    box.prepend(el("div", { class: cls }, text.replace(/^T\+\S+\s+/, "")));
    while (box.childElementCount > 30) box.lastChild.remove();
    return;
  }
  const k = flashK++ % 3, b = $(`#dt-${k}`);   // 桌面終端機：不寫字，只閃一條代表文字的綠線
  if (!b) return;
  b.setAttribute("points", bar(...TERM_U, ...TERM_V, k, 0.35 + Math.random() * 0.6));
  b.setAttribute("class", "flash");
  void b.getBoundingClientRect();
  b.setAttribute("class", `flash on ${cls === "err" ? "err" : ""}`);
}

function buildConsole() { buildLamps(); buildDesk(); }
