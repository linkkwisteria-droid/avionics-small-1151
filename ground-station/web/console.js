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

// 桌面上 15 樣東西等寬、等距排成一排，兩端留邊：參數按鍵 ×4、按鈕 ×3、終端機、按鈕 ×3、參數按鍵 ×4
const MARGIN = 0.03, GAP_K = 0.25, NSLOT = 15;                     // 兩端留邊（u）、間距 / 寬度
const SLOT = (2 - 2 * MARGIN) / (NSLOT + (NSLOT - 1) * GAP_K), HALF = SLOT / 2;
const slotU = (i) => -1 + MARGIN + HALF + i * SLOT * (1 + GAP_K);   // 第 i 格的中心
const KEY_U = [0, 1, 2, 3, 11, 12, 13, 14].map((i) => [slotU(i) - HALF, slotU(i) + HALF]);   // BLOCKS 的順序
const KEY_V = [0.14, 0.86];
const TERM_U = [-HALF, HALF], TERM_V = [0.1, 0.9];
// 直接控制項：按下去就有反應，不進參數視窗；說明牌在正上方的面板
// 左：靜音、警報確認（普通，黃）＋回收致能（紅，原本「記錄」的位置）；右：結束任務、NO-GO、ARM（重要，紅）
// 紅色按鈕都需要任務密碼（NO-GO 除外）
const CONTROLS = [
  { id: "mute", u: slotU(4), tone: "a", zh: "靜音", en: "MUTE", run: () => toggleMute() },
  { id: "master", u: slotU(5), tone: "a", zh: "警報確認", en: "MASTER", run: () => ackAlarm() },
  { id: "rec", u: slotU(6), tone: "r", zh: "回收致能", en: "RECOVERY", run: () => setParams([{ p: PN.RECOVERY_ENABLE, v: pv("RECOVERY_ENABLE") ? 0 : 1 }]) },
  { id: "end", u: slotU(8), tone: "r", zh: "結束任務", en: "END", run: () => endMission() },
  { id: "nogo", u: slotU(9), tone: "r", zh: "NO-GO", en: "SPACE", run: () => nogo() },   // 按下後亮著，直到重新 ARM
  { id: "arm", u: slotU(10), tone: "r", zh: "ARM", en: "待射／解除", run: () => armSwitch() },
];
const CTL_V = 0.42;
let muted = true;   // 預設靜音；面板左側的「靜音」燈可切換
function toggleMute() { muted = !muted; if (muted) { clearInterval(alarmTimer); alarmTimer = null; } renderControls(); }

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
  $("#c-end").classList.toggle("lit", st === ENI.state.COMPLETE);
  $("#c-mute").classList.toggle("lit", muted);
  $("#c-master").setAttribute("class", `ctl ${ambient >= 2 ? "lit " + SEV[ambient] : ""}`);
}

// ---------------------------------------------------------------------------
// 直立面板：狀態燈（每顆上方有說明牌）
// ---------------------------------------------------------------------------
// 每顆燈：[id, 說明, 狀態 → 亮燈的 class（r 紅＝重要、a 黃＝普通）, 點擊]；熄滅時是背景色
// 指示燈全在左側，數字顯示全在右側
const LAMPS = [
  ["pin", "離架插銷", () => flag("LIFTOFF_PIN") && "a"],
  ["rec", "回收致能", () => flag("RECOVERY_ENABLE") && "r"],
  ["fire", "點火", () => flag("RECOVERY_OUT") ? "r blink" : flag("PYRO_DONE") && "r"],   // 輸出中閃爍、完成後恆亮
  ["fault", "異常", () => faults().length > 0 && "r", () => faultDialog()],
  ["cal", "未校準", () => flag("CAL_DEFAULT") && "a", () => calDialog()],
  ["wifi", "WiFi", () => flag("WIFI_ON") && "a", () => openBlock(BLOCKS.find((b) => b.id === "link"))],   // serial 心跳時航電關閉 WiFi
];
function buildLamps() {
  $("#lamps").append(...LAMPS.map(([id, zh, , click]) => el("div", { class: "lampcell" + (click ? " click" : ""), onclick: click },
    el("div", { class: "plate" }, zh), el("i", { class: "lamp", id: `lamp-${id}` }))));
  $("#readouts").append(...READOUTS.map(([id, zh, unit]) => el("div", { class: "readout" },
    el("span", { class: "lbl" }, zh), el("b", { id: `ro-${id}` }, "—"), el("span", { class: "unit" }, unit))));
}
function renderLamps() {
  for (const [id, , on, , local] of LAMPS) $(`#lamp-${id}`).className = "lamp " + (((S.status || local) && on()) || "");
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
