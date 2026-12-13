// 參數視窗的工具區（05 §3）：飛行與安全＝測試點火；數據與濾波＝SD 卡檔案清單；校準系統＝校準精靈、QNH 自動／手動、重開機（放在最上方）。
// 終端機的 fire test、file list、cal gyro / acc / vbat、reboot 呼叫同一組函式。
"use strict";

const toolBox = (title, ...kids) => el("div", { class: "tools" }, el("h3", {}, title), el("div", { class: "row wrap" }, kids));
// 工具按鈕：先關掉參數視窗再開下一個視窗；目前狀態不允許的指令直接停用
function toolBtn(label, fn, cmdName, cls = "") {
  const b = el("button", { class: cls, onclick: () => { closeModal(); fn(); } }, label);
  if (cmdName && !allowed(cmdName)) { b.disabled = true; b.title = `${stateName(stateId())} 狀態不可使用（允許：${CMD[cmdName].states.join("、")}）`; }
  return b;
}

// ---------------------------------------------------------------------------
// 測試點火（桌面的「測試點火」按鈕、飛行與安全視窗、終端機 fire test）
// ---------------------------------------------------------------------------
const fireTools = () => toolBox("測試點火 TEST FIRE",
  toolBtn("測試點火…", fireTest, "TEST_FIRE", "danger"),
  el("span", { class: "u" }, `只在 STANDBY；離架插銷目前${flag("LIFTOFF_PIN") ? "已拔出" : "插著（會回 SAFETY）"}；輸出 ${fmtParam(PN.PYRO_FIRE_MS, pv("PYRO_FIRE_MS"))}；不需要 RECOVERY_ENABLE`));
async function fireTest() {
  if (!flag("LIFTOFF_PIN")) termLog("CAUTION", "離架插銷目前未拔出，航電會回 SAFETY");
  await doCommand("TEST_FIRE", "測試點火 TEST_FIRE", undefined, [
    el("div", { class: "msg" }, `這個按鈕會讓回收點火腳（RECOVERY）輸出 ${fmtParam(PN.PYRO_FIRE_MS, pv("PYRO_FIRE_MS"))}，用來在地面確認點火電路與 e-match 是否正常；直接接真的 e-match，能同時確認電流足夠點燃。`),
    el("div", { class: "msg" }, `只在 STANDBY 可用；離架插銷必須已拔出（目前${flag("LIFTOFF_PIN") ? "已拔出" : "插著，航電會回 SAFETY"}）；不需要 RECOVERY_ENABLE。航電記錄 TEST_FIRE 事件。`),
    el("div", { class: "warnbox" }, `⚠ 確認 e-match 已接好、放在遠離人與易燃物的地方（不要裝進傘艙）、人員已遠離`)]);
}

// ---------------------------------------------------------------------------
// 校準系統：QNH（海平面氣壓）自動／手動。自動 = 天氣抓到後寫入；在參數表手動改過就變成手動，不再被天氣覆蓋
// ---------------------------------------------------------------------------
const qnhTools = () => toolBox("QNH 海平面氣壓",
  el("span", {}, `目前 ${pv("QNH") != null ? fmtParam(PN.QNH, pv("QNH")) : "—"}（${WX.manual ? "手動" : "自動"}）　天氣：${wxShow("HIL / SIL 任務停止更新")}`),
  WX.manual ? el("button", { onclick: () => { closeModal(); setQnhManual(false); } }, "改回自動") : null,
  el("span", { class: "u" }, "所有高度都是海拔：氣壓計讀值以 QNH 換算（標準大氣）。手動修改參數表的 QNH 後，天氣不再自動覆蓋。"));

// ---------------------------------------------------------------------------
// 數據與濾波：SD 卡檔案清單（任務檔在結束任務後由地面站自動下載、檢查、存檔，見 app.js finish）
// ---------------------------------------------------------------------------
const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
const sdTools = () => toolBox("SD 卡", toolBtn("檔案清單…", fileDialog, "FILE_LIST"),
  el("span", { class: "u" }, `感測器數據只在飛行段記錄：BOOST 前 ${fmtParam(PN.PRETRIGGER_MS, pv("PRETRIGGER_MS"))} 到 LANDED 後 ${fmtParam(PN.POSTLAND_LOG_MS, pv("POSTLAND_LOG_MS"))}；狀態、電源、事件整個任務都記錄`));
async function fileDialog() {
  const entries = [];
  for (let total = 1; entries.length < total;) {   // 一個回覆放不下時分頁讀
    const r = await cmd("FILE_LIST", { start: entries.length });
    if (r.result !== "OK") return termLog("err", `檔案清單：${r.result} ${r.zh}`);
    total = r.reply.total;
    if (!r.reply.entries?.length) break;
    entries.push(...r.reply.entries);
  }
  openModal(el("h2", {}, "SD 卡檔案"),
    entries.length ? el("table", {}, el("tr", {}, el("th", {}, "檔案"), el("th", {}, "大小")),
      entries.map((e) => el("tr", {}, el("td", { class: "en" }, e.name), el("td", {}, kb(e.size))))) : el("div", { class: "msg" }, "SD 卡上沒有任務檔"),
    el("div", { class: "msg" }, "結束任務後地面站自動下載目前的任務檔到 data/<類型>/<任務編號>/，檢查無誤後航電才刪除。"),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 校準系統：陀螺儀零點、加速度計六面、電池電壓；重新開機（不使用時直接關電源，沒有休眠）
// ---------------------------------------------------------------------------
// 操作音效（sound.js）：按鈕「喀」聲開關，存在這台電腦的瀏覽器；警報音不受影響
const soundTools = () => toolBox("操作音效",
  el("span", {}, `按鈕音效：${SND.clickOn() ? "開" : "關"}`),
  el("button", { onclick: () => { SND.setClick(!SND.clickOn()); closeModal(); } }, SND.clickOn() ? "關閉" : "開啟"),
  el("span", { class: "u" }, "警報音（CAUTION、WARNING）不受這個開關影響。"));
function calTools() {
  return toolBox("校準精靈", toolBtn("陀螺儀零點校正", calGyro, "CAL_GYRO"), toolBtn("加速度計六面校準…", accWizard, "CAL_ACC_SAMPLE"),
    toolBtn("電池電壓校準…", vbatWizard, "CAL_VBAT_SAMPLE"), toolBtn("重新開機", () => doCommand("REBOOT", "重新開機"), "REBOOT", "danger"));
}
async function calGyro() {
  const r = await doCommand("CAL_GYRO", "陀螺儀零點校正", undefined, [el("div", { class: "warnbox" }, "請讓火箭完全靜止，取樣 1 秒")]);
  if (r?.result === "OK") termLog("ok", `陀螺儀零點：x ${r.reply.gx}、y ${r.reply.gy}、z ${r.reply.gz} LSB（航電已套用）`);
}

// 加速度計六面校準：每面朝上靜止取 1 s 原始平均 → 每軸 偏移 = (正 + 負) / 2、比例 = 2 g / (正 − 負)
async function accWizard() {
  const auth = await authorize({ title: "加速度計六面校準",
    body: [el("div", { class: "msg" }, "依序把 IMU 的六個方向各朝上放平、靜止，每面取樣 1 秒；全部完成後計算偏移與比例並寫入參數。")] });
  if (!auth) return;
  const lsb = PR.sensors.imu.acc_lsb_per_g, got = {}, m = msgBox(), result = el("div");
  const apply = el("button", { class: "primary", disabled: true }, "寫入參數…");
  const calc = () => [0, 1, 2].map((k) => {
    const p = got[2 * k]?.[k], n = got[2 * k + 1]?.[k];
    return p == null || n == null ? null : { ofs: Math.round((p + n) / 2), gain: Math.round(2 * lsb * 10000 / (p - n)) };
  });
  const update = () => {
    const c = calc();
    result.replaceChildren(el("table", {}, el("tr", {}, el("th", {}, "軸"), el("th", {}, "偏移 LSB"), el("th", {}, "比例")),
      c.map((x, k) => el("tr", {}, el("td", {}, "XYZ"[k]), el("td", {}, x ? x.ofs : "—"), el("td", {}, x ? (x.gain / 10000).toFixed(4) : "—")))));
    apply.disabled = c.some((x) => !x);
  };
  const rows = PR.enums.axis.map((f) => {
    const cell = el("td", {}, "—"), btn = el("button", {}, "取樣");
    btn.onclick = async () => {
      const all = [...rows.map((r) => r.querySelector("button")), apply];   // 一次只取樣一面
      all.forEach((b) => (b.disabled = true)); setMsg(m, `${f.zh} 朝上取樣中，請保持靜止…`, true);
      const r = await cmd("CAL_ACC_SAMPLE", { face: f.id }, auth);
      all.forEach((b) => (b.disabled = false)); update();
      if (r.result !== "OK") return setMsg(m, `${f.zh}：${r.result} ${r.zh}`);
      const a = [r.reply.ax, r.reply.ay, r.reply.az], k = f.id >> 1, sign = f.id % 2 ? -1 : 1;
      const ok = Math.abs(a[k] * sign - lsb) < 0.2 * lsb && a.every((v, i) => i === k || Math.abs(v) < 0.2 * lsb);
      cell.textContent = a.join(" / "); cell.className = ok ? "ok" : "WARNING";
      if (ok) got[f.id] = a; else delete got[f.id];
      setMsg(m, ok ? `${f.zh} 完成` : `${f.zh} 的數值不像「${f.zh} 朝上」，請確認擺放方向後重新取樣`, ok);
      update();
    };
    return el("tr", {}, el("td", {}, `${f.zh} 朝上`), el("td", {}, btn), cell);
  });
  apply.onclick = async () => {
    const ch = calc().flatMap((x, k) => [{ p: PN[`ACC_OFS_${"XYZ"[k]}`], v: x.ofs }, { p: PN[`ACC_GAIN_${"XYZ"[k]}`], v: x.gain }]);
    const bad = ch.find(({ p, v }) => v < p.min || v > p.max);
    if (bad) return setMsg(m, `${bad.p.name} = ${bad.v} 超出範圍（${bad.p.min}–${bad.p.max}），請檢查後重新取樣`);
    closeModal(); await setParams(ch);
  };
  update();
  await openModal(el("h2", {}, "加速度計六面校準"),
    el("table", {}, el("tr", {}, el("th", {}, "擺放"), el("th", {}), el("th", {}, "原始平均 x / y / z（LSB）")), rows),
    el("h3", {}, "計算結果"), result, m, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消"), apply));
}

// 電池電壓校準：航電換算 vbat = k × pin + b（sensors.h vbatFromPin；k = VBAT_K / 10000，b = VBAT_B mV）。
// 取樣腳位電壓 → 輸入三用電表量到的電池電壓 → 算 k、b。1 點（或各點腳位差 < 100 mV）：b 不變，只用最小平方算 k；
// 2 點以上且腳位差 ≥ 100 mV（不同電壓，最好用可調電源）：k、b 一起做最小平方直線擬合。
function vbatFit(pts, b0) {
  const n = pts.length, xs = pts.map((p) => p.pin), ys = pts.map((p) => p.meas);
  const both = n > 1 && Math.max(...xs) - Math.min(...xs) >= 100;
  let k, b = b0;
  if (both) {
    const mx = xs.reduce((s, x) => s + x, 0) / n, my = ys.reduce((s, y) => s + y, 0) / n;
    k = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    b = my - k * mx;
  } else k = xs.reduce((s, x, i) => s + x * (ys[i] - b0), 0) / xs.reduce((s, x) => s + x * x, 0);
  return { k: Math.round(k * 10000), b: Math.round(b), both };
}
async function vbatWizard() {
  const pts = [], m = msgBox(), list = el("div"), result = el("div"), now = el("div", { class: "msg" }, "取樣中…");
  const meas = el("input", { type: "number", step: 0.01, min: 0, placeholder: "例如 7.95", size: 8, disabled: true });
  const add = el("button", { class: "primary", disabled: true }, "加入這一點");
  const again = el("button", {}, "重新取樣");
  const apply = el("button", { class: "primary", disabled: true }, "寫入參數…");
  let pin = null, cur = null;
  const fmtK = (k) => (k / 10000).toFixed(4);
  const sample = async () => {
    pin = null; meas.disabled = add.disabled = again.disabled = true; now.textContent = "取樣中…";
    const r = await cmd("CAL_VBAT_SAMPLE");
    again.disabled = false;
    if (r.result !== "OK") return setMsg(m, `取樣：${r.result} ${r.zh}`);
    pin = r.reply.pin_mv; cur = r.reply.vbat_mv;
    now.textContent = `腳位電壓 ${pin} mV　目前換算 ${(cur / 1000).toFixed(2)} V　→ 請輸入三用電表量到的電池電壓`;
    meas.disabled = add.disabled = false; meas.focus();
  };
  const update = () => {
    list.replaceChildren(el("table", {}, el("tr", {}, el("th", {}, "電表"), el("th", {}, "腳位"), el("th", {}, "取樣時換算")),
      pts.map((p) => el("tr", {}, el("td", {}, `${(p.meas / 1000).toFixed(2)} V`), el("td", {}, `${p.pin} mV`), el("td", {}, `${(p.now / 1000).toFixed(2)} V`)))));
    const c = pts.length ? vbatFit(pts, pv("VBAT_B")) : null;
    result.textContent = c ? `vbat = ${fmtK(c.k)} × pin ${c.b < 0 ? "−" : "+"} ${Math.abs(c.b)} mV　（${c.both ? "k、b 一起擬合" : "b 不變，只算 k"}）` : "尚未加入取樣點";
    apply.disabled = !c;
    return c;
  };
  add.onclick = () => {
    const v = +meas.value;
    if (!(v > 0) || pin == null) return setMsg(m, "請輸入三用電表量到的電池電壓");
    pts.push({ meas: Math.round(v * 1000), pin, now: cur });
    meas.value = ""; setMsg(m, `已加入 ${pts.length} 點；換一個電壓後可按「重新取樣」再加一點`, true); update(); sample();
  };
  meas.onkeydown = (e) => { if (e.key === "Enter") add.onclick(); };
  again.onclick = sample;
  apply.onclick = async () => {
    const c = update(), ch = [{ p: PN.VBAT_K, v: c.k }, { p: PN.VBAT_B, v: c.b }].filter(({ p, v }) => v !== S.params[p.id]);
    const bad = ch.find(({ p, v }) => v < p.min || v > p.max);
    if (bad) return setMsg(m, `${bad.p.name} = ${fmtParam(bad.p, bad.v)} 超出範圍（${fmtParam(bad.p, bad.p.min)}–${fmtParam(bad.p, bad.p.max)}），請確認電表讀數後重新取樣`);
    closeModal(); if (ch.length) await setParams(ch);
  };
  update(); sample();
  await openModal(el("h2", {}, "電池電壓校準"),
    el("div", { class: "msg" }, `轉換函數 vbat = k × 腳位電壓 + b；目前 k = ${fmtParam(PN.VBAT_K, pv("VBAT_K"))}、b = ${fmtParam(PN.VBAT_B, pv("VBAT_B"))}（也可在參數表直接修改）`),
    now, el("div", { class: "form" }, el("label", {}, "電表讀數"), el("div", { class: "row" }, meas, el("span", {}, "V"), add, again)),
    el("div", { class: "msg" }, "1 點：b 不變，只算 k。2 點以上且電壓相差約 0.3 V 以上（最好用可調電源）：k、b 一起擬合。"),
    list, el("h3", {}, "計算結果"), result, m, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消"), apply));
}
