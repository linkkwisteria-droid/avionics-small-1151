// 終端機（docs/design/08-terminal.md）：與 GUI 按鈕走同一條路徑（doCommand / setParams / authorize）。
"use strict";
const TERM = { raw: false, minSev: 0, hist: [], hi: -1, sel: 0, cands: [] };
window.TERM = TERM;
const out = () => $("#term-out");
const clock = () => new Date().toLocaleTimeString("zh-TW", { hour12: false });

function termWrite(cls, text) {
  const o = out(), stick = o.scrollTop + o.clientHeight >= o.scrollHeight - 4;
  o.append(el("div", { class: cls }, text));
  while (o.childElementCount > 2000) o.firstChild.remove();
  if (stick) o.scrollTop = o.scrollHeight;
  sideList(cls, text);
  notify(cls, text);   // 重要通知上大螢幕，其餘在桌面終端機閃一下
}
// 終端機視窗兩側：左＝錯誤（CAUTION / WARNING / 指令失敗），右＝通知（INFO / ADVISORY 事件）；最新在上
const clearSide = (k) => { $(`#term-${k}`).replaceChildren(); $(`#n-${k}`).textContent = 0; };
const SIDE = { CAUTION: "errs", WARNING: "errs", err: "errs", INFO: "notes", ADVISORY: "notes" };
function sideList(cls, text) {
  const box = $(`#term-${SIDE[cls]}`);
  if (!box) return;
  const m = text.match(/^(T\S+)\s+(\S+)\s+(?:\[\w+\]\s+)?(.*)$/s);
  box.prepend(el("div", { class: cls }, el("small", {}, m ? `${m[2]}  ${m[1]}` : clock()), m ? m[3] : text));
  while (box.childElementCount > 300) box.lastChild.remove();
  $(`#n-${SIDE[cls]}`).textContent = box.childElementCount;
}
function termLog(sev, text) {
  if (SEV.includes(sev) && SEV.indexOf(sev) < TERM.minSev) return;
  termWrite(sev, `${S.t != null ? fmtT(S.t) : "T+--:--:--.---"}  ${clock()}  ${SEV.includes(sev) ? `[${sev}]  ` : ""}${text}`);
}
function termLine(t, sev, domain, name, zh) {
  if (SEV.indexOf(sev) < TERM.minSev) return;
  termWrite(sev, `${fmtT(t)}  ${clock()}  [${sev}]  ${domain}  ${name}  ${zh}`);
}
const termEvent = (t, ev) => termLine(t, ev.severity, ev.domain, ev.name, ev.zh);
function termRaw(r) {
  const { type, t, ...rest } = r;
  termWrite("raw", `${fmtT(t)}  ${type}  ${JSON.stringify(rest)}`);
}
const toggleTerm = () => $("#term").hidden ? openTerm() : closeTerm();

// ---------------------------------------------------------------------------
// 參數名稱與數值（英文名、編號或中文都可以；數值可帶單位）
// ---------------------------------------------------------------------------
function findParams(q) {
  if (!q) return PR.params;
  const u = q.toUpperCase();
  return PR.params.filter((p) => p.name.includes(u) || String(p.id) === q || p.zh.includes(q));
}
function findParam(q) {
  const list = findParams(q);
  return list.find((p) => p.name === q.toUpperCase() || String(p.id) === q || p.zh === q) ?? (list.length === 1 ? list[0] : null);
}
const UNIT_MUL = { "ms:s": 1000, "mV:V": 1000, "cm:m": 100, "cm/s:m/s": 100, "Ω:kΩ": 1000 };
function parseValue(p, text) {   // → 原始整數；錯誤時丟出說明
  const s = text.trim();
  if (p.type === "bool") {
    if (/^(on|1|true|開)$/i.test(s)) return 1;
    if (/^(off|0|false|關)$/i.test(s)) return 0;
    throw "請輸入 on / off";
  }
  if (String(p.type).startsWith("enum:")) {
    const v = PR.enums[p.type.slice(5)].find((e) => e.zh === s || e.name === s.toUpperCase() || String(e.id) === s);
    if (!v) throw `可選值：${PR.enums[p.type.slice(5)].map((e) => e.zh).join(" ")}`;
    return v.id;
  }
  const m = s.match(/^(-?[\d.]+)\s*(\S*)$/);
  if (!m) throw "請輸入數字（可帶單位）";
  let v = +m[1];
  const unit = m[2];
  if (unit && unit !== p.unit) {
    const k = UNIT_MUL[`${p.unit}:${unit}`];
    if (!k) throw `單位應為 ${p.unit ?? "（無）"}`;
    v *= k;
  }
  const raw = Math.round(v / (p.scale ?? 1));
  if (p.min != null && (raw < p.min || raw > p.max)) throw `超出範圍 ${fmtParam(p, p.min)}–${fmtParam(p, p.max)}`;
  return raw;
}
const hintFor = (p) => `${p.name}  ${p.type}  ${p.min != null ? `${fmtParam(p, p.min)}–${fmtParam(p, p.max)}` : ""}  目前 ${fmtParam(p, S.params[p.id])}  預設 ${fmtParam(p, p.default)}  權限 ${p.level}${p.confirm ? "＋確認碼" : ""}`;

// ---------------------------------------------------------------------------
// 指令表：cmd = 對應的 protocol 指令（用來顯示權限與狀態限制）
// ---------------------------------------------------------------------------
const say = (cls, t) => termLog(cls, t);
const COMMANDS = [
  { c: "help", a: "[指令]", h: "列出指令或單一指令的說明", lv: 1, run: (x) => help(x) },
  { c: "status", h: "狀態、連線、電池、感測器、任務時間", lv: 1, run: status },
  { c: "param list", a: "[群組]", h: "列出參數；群組：safety flight filter log link cal sys", lv: 1, run: (g) => paramList(g) },
  { c: "param get", a: "<參數>", h: "顯示單一參數", lv: 1, run: (q) => { const p = findParam(q); p ? say("ok", hintFor(p)) : say("err", `找不到參數「${q}」`); } },
  { c: "param set", a: "<參數> <值>", h: "修改參數（開啟確認視窗）", lv: 2, cmd: "SET_PARAM", run: paramSet },
  { c: "param default", h: "全部恢復預設值", lv: 3, cmd: "PARAM_DEFAULT", run: () => doCommand("PARAM_DEFAULT", "恢復預設參數") },
  { c: "param last", h: "載入上次的參數（NVS）", lv: 2, cmd: "PARAM_LAST", run: () => doCommand("PARAM_LAST", "載入上次參數") },
  { c: "param refresh", h: "向航電重新讀取全部參數（畫面與航電不同步時用）", lv: 1, cmd: "GET_ALL", run: () => paramRefresh() },
  { c: "param diff", h: "列出與預設值不同的參數；黃色 = 未校準", lv: 1, run: paramDiff },
  { c: "mission new", h: "開啟建立任務精靈", lv: 1, cmd: "MISSION_NEW", run: () => missionNewDialog() },
  { c: "mission info", h: "任務名稱、目的、地點、名單、任務時間", lv: 1, run: () => missionRows().forEach(([k, v]) => say("ok", `${k}：${v}`)) },
  { c: "mission end", h: "結束任務", lv: 3, cmd: "MISSION_END", run: () => doCommand("MISSION_END", "結束任務") },
  { c: "time sync", h: "送出電腦時間", lv: 1, cmd: "TIME_SYNC", run: () => run("時間同步", "TIME_SYNC", { unix_ms: Date.now() }, {}) },
  { c: "arm", h: "進入待射", lv: 3, cmd: "ARM", run: () => doCommand("ARM", "進入待射 ARM", undefined, safetyTable()) },
  { c: "disarm", h: "解除待射", lv: 3, cmd: "DISARM", run: () => doCommand("DISARM", "解除待射 DISARM") },
  { c: "nogo", h: "中止（同 Space）", lv: 1, cmd: "NOGO", run: nogo },
  { c: "recovery on", h: "回收致能 = param set RECOVERY_ENABLE on", lv: 3, cmd: "SET_PARAM", run: () => setParams([{ p: PN.RECOVERY_ENABLE, v: 1 }]) },
  { c: "recovery off", h: "關閉回收致能", lv: 3, cmd: "SET_PARAM", run: () => setParams([{ p: PN.RECOVERY_ENABLE, v: 0 }]) },
  { c: "fire test", h: "測試點火（只在 STANDBY，離架插銷必須已拔出）", lv: 3, cmd: "TEST_FIRE", run: fireTest },
  { c: "log on", h: "開始記錄 = param set LOG_ENABLE on", lv: 2, cmd: "SET_PARAM", run: () => setParams([{ p: PN.LOG_ENABLE, v: 1 }]) },
  { c: "log off", h: "停止記錄", lv: 2, cmd: "SET_PARAM", run: () => setParams([{ p: PN.LOG_ENABLE, v: 0 }]) },
  { c: "file list", h: "SD 卡任務檔清單", lv: 2, cmd: "FILE_LIST", run: fileList },
  { c: "file get", a: "<檔名>", h: "下載 SD 卡檔案到 data/raw/（中斷後再下一次會續傳）", lv: 2, cmd: "FILE_GET", run: (n) => fileGet(n) },
  { c: "file stop", h: "停止下載", lv: 1, cmd: "FILE_STOP", run: () => api({ k: "download", op: "stop" }).then((r) => say(r.result === "OK" ? "ok" : "err", `停止下載：${r.result}`)) },
  { c: "cal gyro", h: "陀螺儀零點校正（須靜止）", lv: 2, cmd: "CAL_GYRO", run: () => calGyro() },
  { c: "cal acc", h: "加速度計六面校準精靈", lv: 2, cmd: "CAL_ACC_SAMPLE", run: () => accWizard() },
  { c: "cal vbat", h: "電池電壓校準精靈（需要三用電表）", lv: 2, cmd: "CAL_VBAT_SAMPLE", run: () => vbatWizard() },
  { c: "sleep", h: "一般休眠", lv: 2, cmd: "SLEEP", run: () => doCommand("SLEEP", "休眠") },
  { c: "sleep timed", a: "<秒>", h: "定時休眠", lv: 3, cmd: "SLEEP_TIMED", run: (s) => +s > 0 ? doCommand("SLEEP_TIMED", `定時休眠 ${+s} s`, { seconds: +s }) : say("err", "請輸入秒數") },
  { c: "hil load", a: "[檔名]", h: "載入 data/sim/ 的模擬數據；不加檔名 = 列出檔案", lv: 2, run: hilLoadCmd },
  { c: "hil start", h: "開始 HIL（GO：權限＋確認碼＋倒數）", lv: 3, cmd: "HIL_START", run: () => hilGo() },
  { c: "hil stop", h: "停止 HIL", lv: 1, run: hilStop },
  { c: "hil status", h: "HIL 數據與播放狀態", lv: 1, run: () => { const h = S.hil ?? {}; say("ok", `${h.file ?? "未載入"}  ${HIL_PHASE[h.phase] ?? ""}  ${h.t_s ?? "—"} / ${h.duration_s ?? "—"} s  氣壓 ${h.baro_hz} Hz`); } },
  { c: "reboot", h: "重新開機", lv: 3, cmd: "REBOOT", run: () => doCommand("REBOOT", "重新開機") },
  { c: "link serial", a: "<port>", h: "連線 serial，例如 COM5；假航電 socket://127.0.0.1:7000", lv: 1, run: (p) => api({ k: "serial", port: p }).then((r) => say(r.result === "OK" ? "ok" : "err", r.zh)) },
  { c: "link wifi", a: "[位址]", h: "連線 ESP32 熱點（預設 192.168.4.1）", lv: 1, run: (h) => api({ k: "wifi", host: h || "192.168.4.1" }).then((r) => say("ok", r.zh)) },
  { c: "link off", h: "中斷所有連線", lv: 1, run: async () => { await api({ k: "serial", port: null }); await api({ k: "wifi", host: null }); say("ok", "已中斷"); } },
  { c: "clear", h: "清除畫面", lv: 1, run: () => out().replaceChildren() },
  { c: "show", a: "<severity>", h: "只顯示某嚴重度以上：info advisory caution warning", lv: 1, run: (s) => { const i = SEV.indexOf(s.toUpperCase()); i < 0 ? say("err", "info / advisory / caution / warning") : (TERM.minSev = i, say("ok", `顯示 ${SEV[i]} 以上`)); } },
  { c: "raw on", h: "同時顯示每筆 record 的內容", lv: 1, run: () => { TERM.raw = true; say("ok", "raw on"); } },
  { c: "raw off", h: "", lv: 1, run: () => { TERM.raw = false; say("ok", "raw off"); } },
];
const LV_ICON = { 1: "👁", 2: "🔧", 3: "★" };
const unavailable = (d) => d.cmd && !allowed(d.cmd) ? `${stateName(stateId())} 不可用` : "";

function help(x) {
  const list = x ? COMMANDS.filter((d) => d.c.startsWith(x)) : COMMANDS;
  if (!list.length) return say("err", `沒有「${x}」這個指令`);
  for (const d of list) say("ok", `${LV_ICON[d.lv]} ${(d.c + (d.a ? " " + d.a : "")).padEnd(26)} ${d.h}`);
  if (!x) say("ok", "👁 觀測員　🔧 操作員　★ 指揮組；參數可用英文名、編號或中文");
}
function status() {
  const u = S.sensor;
  say("ok", `狀態 ${stateName(stateId())}  連線 ${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}  任務時間 ${S.t != null ? fmtT(S.t) : "—"}`);
  say("ok", `電池 ${S.vbat != null ? (S.vbat / 1000).toFixed(2) + " V" : "—"}  旗標 ${statusBits().filter(flag).join(" ") || "—"}`);
  if (u) say("ok", `氣壓 ${u.pressure_hpa} hPa  溫度 ${u.temp_c} °C  加速度 ${u.acc_g.join(" / ")} g  角速度 ${u.gyro_dps.join(" / ")} °/s`);
}
function paramList(g) {
  const groups = g ? PR.param_groups.filter((x) => x.name === g) : PR.param_groups;
  if (!groups.length) return say("err", `群組：${PR.param_groups.map((x) => x.name).join(" ")}`);
  for (const G of groups) {
    say("ok", `── ${G.name} ${G.zh}`);
    for (const p of groupParams(G.name)) say(p.cal && S.params[p.id] === p.default ? "CAUTION" : "ok",
      `${String(p.id).padStart(3)}  ${p.name.padEnd(20)} ${fmtParam(p, S.params[p.id]).padEnd(12)} 預設 ${fmtParam(p, p.default).padEnd(10)} ${locked(p) ? "🔒 " : ""}${p.zh}`);
  }
}
function paramDiff() {
  const d = PR.params.filter((p) => S.params[p.id] != null && S.params[p.id] !== p.default);
  if (!d.length) say("ok", "全部都是預設值");
  for (const p of d) say("ok", `${p.name.padEnd(20)} ${fmtParam(p, S.params[p.id]).padEnd(12)} 預設 ${fmtParam(p, p.default)}`);
  const cal = PR.params.filter((p) => p.cal && S.params[p.id] === p.default);
  if (cal.length) say("CAUTION", `未校準：${cal.map((p) => p.name).join(" ")}`);
}
function paramSet(rest) {
  const m = rest.match(/^(\S+)\s+(.+)$/);
  if (!m) return say("err", "用法：param set <參數> <值>");
  const p = findParam(m[1]);
  if (!p) return say("err", `找不到參數「${m[1]}」`);
  if (locked(p)) return say("err", "LOCKED：ARMED 中無法修改，先按 NO-GO 回到 STANDBY");
  try { setParams([{ p, v: parseValue(p, m[2]) }]); } catch (e) { say("err", `${p.name}：${e}`); }
}
async function hilLoadCmd(name) {
  if (name) return hilLoad(name);
  const r = await api({ k: "hil" });
  const fs = r.hil?.files ?? [];
  if (!fs.length) say("err", "data/sim/ 沒有 *_sensor.csv（用 ground-station/data-center/openrocket.py 轉換）");
  for (const f of fs) say("ok", `${f === r.hil.file ? "▶" : " "} ${f}`);
}
async function fileList() {
  const auth = await authorize({ title: "SD 卡檔案清單", level: 2 });
  if (!auth) return;
  const r = await run("檔案清單", "FILE_LIST", { start: 0 }, auth);
  if (r.result === "OK") for (const e of r.reply.entries ?? []) say("ok", `${e.name.padEnd(24)} ${(e.size / 1024).toFixed(1)} kB`);
  if (r.result === "OK") say("ok", "下載：file get <檔名>，或「數據設定」→ SD 卡");
}

// ---------------------------------------------------------------------------
// 輸入輔助：候選清單、提示列、歷史、模糊比對
// ---------------------------------------------------------------------------
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
function parse(line) {   // → {d, rest}：最長符合的指令
  const s = line.trim().replace(/\s+/g, " ");
  const d = COMMANDS.filter((x) => s === x.c || s.startsWith(x.c + " ")).sort((a, b) => b.c.length - a.c.length)[0];
  return d ? { d, rest: s.slice(d.c.length).trim() } : null;
}
function suggest() {
  const inp = $("#term-input"), v = inp.value, box = $("#term-suggest"), hint = $("#term-hint");
  hint.textContent = ""; TERM.cands = [];
  const p = parse(v);
  if (p && /^param (set|get)$/.test(p.d.c)) {
    const [q, ...val] = p.rest.split(" ");
    const prm = findParam(q || "");
    if (val.length || (prm && v.endsWith(" ") && q)) {
      if (prm) {
        hint.textContent = hintFor(prm) + (String(prm.type).startsWith("enum:") ? `  [${PR.enums[prm.type.slice(5)].map((e) => e.zh).join("] [")}]` : "");
        if (val.join(" ")) try { parseValue(prm, val.join(" ")); } catch (e) { hint.textContent += `  ✗ ${e}`; }
      }
    } else {
      TERM.cands = findParams(q).slice(0, 8).map((x) => ({ text: `${p.d.c} ${x.name} `, label: x.name, note: `${x.id} ${x.zh}  ${fmtParam(x, S.params[x.id])}` }));
    }
  } else if (v.trim() && !p) {
    const s = v.trimStart();
    TERM.cands = COMMANDS.filter((d) => d.c.startsWith(s) || d.h.includes(s)).slice(0, 8)
      .map((d) => ({ text: d.c + (d.a ? " " : ""), label: `${LV_ICON[d.lv]} ${d.c} ${d.a ?? ""}`, note: unavailable(d) || d.h, off: !!unavailable(d) }));
  }
  TERM.sel = Math.min(TERM.sel, Math.max(0, TERM.cands.length - 1));
  box.replaceChildren(...TERM.cands.map((c, i) => el("div", { class: (i === TERM.sel ? "sel " : "") + (c.off ? "off" : ""), onmousedown: (e) => { e.preventDefault(); complete(i); } },
    c.label, el("small", {}, c.note))));
}
function complete(i) {
  const c = TERM.cands[i];
  if (!c) return false;
  $("#term-input").value = c.text; TERM.sel = 0; suggest(); return true;
}
async function execLine(line) {
  line = line.trim();
  if (!line) return;
  TERM.hist.unshift(line); TERM.hi = -1;
  termWrite("me", `> ${line}`);
  const p = parse(line);
  if (!p) {
    const head = line.split(" ").slice(0, 2).join(" ");
    const near = COMMANDS.map((d) => [lev(d.c, head), d.c]).sort((a, b) => a[0] - b[0])[0];
    return say("err", near[0] <= 2 ? `你是不是要輸入「${near[1]}」？` : "沒有這個指令，輸入 help 查看");
  }
  if (p.d.a?.startsWith("<") && !p.rest) return say("err", `用法：${p.d.c} ${p.d.a}`);
  try { await p.d.run(p.rest); } catch (e) { say("err", String(e)); }
}

function initTerm() {
  const inp = $("#term-input");
  inp.addEventListener("input", () => { TERM.sel = 0; suggest(); });
  inp.addEventListener("keydown", (e) => {
    const n = TERM.cands.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      if (n) { TERM.sel = (TERM.sel + d + n) % n; suggest(); return; }
      TERM.hi = Math.max(-1, Math.min(TERM.hist.length - 1, TERM.hi - d));
      inp.value = TERM.hi < 0 ? "" : TERM.hist[TERM.hi];
    } else if (e.key === "Tab") { e.preventDefault(); complete(TERM.sel); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const c = TERM.cands[TERM.sel];
      if (c && c.text.trim() !== inp.value.trim()) {
        if (c.text.endsWith(" ")) return complete(TERM.sel);       // 還需要參數：只補完
        inp.value = c.text;                                         // 不需要參數：補完並執行
      }
      const line = inp.value; inp.value = ""; TERM.cands = []; suggest(); execLine(line);
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (TERM.cands.length) { TERM.cands = []; $("#term-suggest").replaceChildren(); } else closeTerm();
    } else if (e.key === "`") { e.preventDefault(); e.stopPropagation(); closeTerm(); }
  });
  termLog("ok", "Mission Control Center（最小版）。輸入 help 查看指令；` 開關終端機，Space = NO-GO");
}
window.addEventListener("load", initTerm);
