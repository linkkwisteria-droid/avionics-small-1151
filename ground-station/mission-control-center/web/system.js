// 參數視窗下方的工具區（05 §3）：安全設定＝測試點火；數據設定＝SD 卡檔案下載；校準系統＝校準精靈、休眠、重開機。
// 終端機的 fire test、file get、cal gyro / acc / vbat、sleep、reboot 呼叫同一組函式。
"use strict";

const toolBox = (title, ...kids) => el("div", { class: "tools" }, el("h3", {}, title), el("div", { class: "row wrap" }, kids));
// 工具按鈕：先關掉參數視窗再開下一個視窗；目前狀態不允許的指令直接停用
function toolBtn(label, fn, cmdName, cls = "") {
  const b = el("button", { class: cls, onclick: () => { closeModal(); fn(); } }, label);
  if (cmdName && !allowed(cmdName)) { b.disabled = true; b.title = `${stateName(stateId())} 狀態不可使用（允許：${CMD[cmdName].states.join("、")}）`; }
  return b;
}

// ---------------------------------------------------------------------------
// 安全設定：測試點火
// ---------------------------------------------------------------------------
const fireTools = () => toolBox("測試點火 TEST FIRE",
  toolBtn("測試點火…", fireTest, "TEST_FIRE", "danger"),
  el("span", { class: "u" }, `只在 STANDBY；離架插銷目前${flag("LIFTOFF_PIN") ? "已拔出" : "插著（會回 SAFETY）"}；輸出 ${fmtParam(PN.PYRO_FIRE_MS, pv("PYRO_FIRE_MS"))}；不需要 RECOVERY_ENABLE`));
async function fireTest() {
  if (!flag("LIFTOFF_PIN")) termLog("CAUTION", "離架插銷目前未拔出，航電會回 SAFETY");
  await doCommand("TEST_FIRE", "測試點火 TEST_FIRE", undefined, [el("div", { class: "warnbox" }, `⚠ 點火輸出 ${fmtParam(PN.PYRO_FIRE_MS, pv("PYRO_FIRE_MS"))}，確認 e-match / 假負載已接好、人員已遠離`)]);
}

// ---------------------------------------------------------------------------
// 數據設定：SD 卡檔案清單與下載（MCC 後端寫到 data/raw/，先存 .part，完成才改名；中斷後再下載會續傳）
// ---------------------------------------------------------------------------
const kb = (n) => `${(n / 1024).toFixed(1)} kB`;
function dlStatus() {
  const d = S.dl;
  if (!d) return el("div", { class: "msg" }, "沒有下載中的檔案");
  return el("div", { class: "row" }, el("progress", { max: d.size || 1, value: d.got }),
    el("span", {}, `${d.name}  ${kb(d.got)} / ${kb(d.size)}${d.done ? "　完成 → data/raw/" : ""}`),
    d.done ? null : el("button", { onclick: () => api({ k: "download", op: "stop" }) }, "停止下載"));
}
const sdTools = () => toolBox("SD 卡", toolBtn("檔案清單與下載…", fileDialog, "FILE_LIST"), dlStatus());
async function fileDialog() {
  const auth = await authorize({ title: "SD 卡檔案", level: CMD.FILE_LIST.level });
  if (!auth) return;
  const entries = [];
  for (let total = 1; entries.length < total;) {   // 一個回覆放不下時分頁讀
    const r = await cmd("FILE_LIST", { start: entries.length }, auth);
    if (r.result !== "OK") return termLog("err", `檔案清單：${r.result} ${r.zh}`);
    total = r.reply.total;
    if (!r.reply.entries?.length) break;
    entries.push(...r.reply.entries);
  }
  const m = msgBox();
  const get = async (name) => { const r = await api({ k: "download", name, ...auth }); setMsg(m, r.result === "OK" ? `開始下載 ${name}` : `${r.result}：${r.zh}`, r.result === "OK"); };
  const build = () => el("div", {},
    entries.length ? el("table", {}, el("tr", {}, el("th", {}, "檔案"), el("th", {}, "大小"), el("th", {})),
      entries.map((e) => el("tr", {}, el("td", { class: "en" }, e.name), el("td", {}, kb(e.size)),
        el("td", {}, el("button", { disabled: !!S.dl && !S.dl.done, onclick: () => get(e.name) }, "下載")))))
      : el("div", { class: "msg" }, "SD 卡上沒有任務檔"),
    el("h3", {}, "下載"), dlStatus());
  liveModal(build, el("h2", {}, "SD 卡檔案"),
    el("div", { class: "msg" }, "下載到 data/raw/（原始數據，不覆蓋同名檔）；中斷後再按下載會從斷點續傳。WiFi 較慢，建議用 serial。"), m,
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉")));
}
async function fileGet(name) {
  const auth = await authorize({ title: `下載 ${name}`, level: CMD.FILE_GET.level });
  if (!auth) return;
  const r = await api({ k: "download", name, ...auth });
  termLog(r.result === "OK" ? "ok" : "err", `下載 ${name}：${r.result === "OK" ? `OK，${kb(r.reply.size)} → data/raw/` : `${r.result} ${r.zh}`}`);
}

// ---------------------------------------------------------------------------
// 校準系統：陀螺儀零點、加速度計六面、電池電壓；休眠、定時休眠、重新開機
// ---------------------------------------------------------------------------
function calTools() {
  const sec = el("input", { type: "number", min: 1, value: 600, size: 6 });
  const timed = toolBtn("定時休眠", () => doCommand("SLEEP_TIMED", `定時休眠 ${+sec.value} s`, { seconds: +sec.value }), "SLEEP_TIMED");
  return [
    toolBox("校準", toolBtn("陀螺儀零點校正", calGyro, "CAL_GYRO"), toolBtn("加速度計六面校準…", accWizard, "CAL_ACC_SAMPLE"), toolBtn("電池電壓校準…", vbatWizard, "CAL_VBAT_SAMPLE")),
    toolBox("系統", toolBtn("休眠", () => doCommand("SLEEP", "休眠", undefined, [el("div", { class: "warnbox" }, `休眠後每 ${fmtParam(PN.SLEEP_WAKE_S, pv("SLEEP_WAKE_S"))} 醒來檢查一次；連線會中斷`)]), "SLEEP"),
      timed, sec, el("span", { class: "u" }, "s"), toolBtn("重新開機", () => doCommand("REBOOT", "重新開機"), "REBOOT", "danger")),
  ];
}
async function calGyro() {
  const r = await doCommand("CAL_GYRO", "陀螺儀零點校正", undefined, [el("div", { class: "warnbox" }, "請讓火箭完全靜止，取樣 1 秒")]);
  if (r?.result === "OK") termLog("ok", `陀螺儀零點：x ${r.reply.gx}、y ${r.reply.gy}、z ${r.reply.gz} LSB（航電已套用）`);
}

// 加速度計六面校準：每面朝上靜止取 1 s 原始平均 → 每軸 偏移 = (正 + 負) / 2、比例 = 2 g / (正 − 負)
async function accWizard() {
  const auth = await authorize({ title: "加速度計六面校準", level: CMD.CAL_ACC_SAMPLE.level,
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

// 電池電壓校準：輸入三用電表量到的電池電壓並取樣。1 點只修正比例；2 點（不同電壓，最好用可調電源）同時修正比例與偏移。
// 航電：vbat = (pin × GAIN / 10000 + OFS) × (R_TOP + R_BOTTOM) / R_BOTTOM（sensors.h vbatFromPin）
async function vbatWizard() {
  const auth = await authorize({ title: "電池電壓校準", level: CMD.CAL_VBAT_SAMPLE.level,
    body: [el("div", { class: "msg" }, `先確認分壓電阻值已實測填入：R_TOP ${fmtParam(PN.VBAT_R_TOP, pv("VBAT_R_TOP"))}、R_BOTTOM ${fmtParam(PN.VBAT_R_BOTTOM, pv("VBAT_R_BOTTOM"))}`)] });
  if (!auth) return;
  const rt = pv("VBAT_R_TOP"), rb = pv("VBAT_R_BOTTOM"), pts = [], m = msgBox(), list = el("div"), result = el("div");
  const meas = el("input", { type: "number", step: 0.01, min: 0, placeholder: "例如 7.95", size: 8 });
  const apply = el("button", { class: "primary", disabled: true }, "寫入參數…");
  const target = (p) => p.meas * rb / (rt + rb);   // 腳位應有的（修正後）電壓 mV
  const calc = () => {
    if (!pts.length) return null;
    const a = pts[0], b = pts[pts.length - 1];
    if (pts.length > 1 && Math.abs(b.pin - a.pin) >= 50) {
      const g = (target(b) - target(a)) / (b.pin - a.pin);
      return { gain: Math.round(g * 10000), ofs: Math.round(target(a) - a.pin * g) };
    }
    const ofs = pv("VBAT_ADC_OFS");
    return { gain: Math.round((target(b) - ofs) / b.pin * 10000), ofs };
  };
  const update = () => {
    list.replaceChildren(el("table", {}, el("tr", {}, el("th", {}, "電表"), el("th", {}, "腳位（原始）"), el("th", {}, "航電目前算出")),
      pts.map((p) => el("tr", {}, el("td", {}, `${(p.meas / 1000).toFixed(2)} V`), el("td", {}, `${p.pin} mV`), el("td", {}, `${(p.now / 1000).toFixed(2)} V`)))));
    const c = calc();
    result.textContent = c ? `ADC 比例 ${(c.gain / 10000).toFixed(4)}、ADC 偏移 ${c.ofs} mV${pts.length > 1 && c.ofs === pv("VBAT_ADC_OFS") ? "（兩點電壓太接近，只修正比例）" : ""}` : "尚未取樣";
    apply.disabled = !c;
  };
  const sample = el("button", { onclick: async () => {
    const v = +meas.value;
    if (!(v > 0)) return setMsg(m, "請先輸入三用電表量到的電池電壓");
    sample.disabled = true;
    const r = await cmd("CAL_VBAT_SAMPLE", undefined, auth);
    sample.disabled = false;
    if (r.result !== "OK") return setMsg(m, `取樣：${r.result} ${r.zh}`);
    pts.push({ meas: Math.round(v * 1000), pin: r.reply.pin_mv, now: r.reply.vbat_mv });
    meas.value = ""; setMsg(m, `已取樣 ${pts.length} 點`, true); update();
  } }, "取樣");
  apply.onclick = async () => {
    const c = calc(), ch = [{ p: PN.VBAT_ADC_GAIN, v: c.gain }, { p: PN.VBAT_ADC_OFS, v: c.ofs }].filter(({ p, v }) => v !== S.params[p.id]);
    const bad = ch.find(({ p, v }) => v < p.min || v > p.max);
    if (bad) return setMsg(m, `${bad.p.name} = ${bad.v} 超出範圍，請先確認分壓電阻值（校準系統參數）`);
    closeModal(); if (ch.length) await setParams(ch);
  };
  update();
  await openModal(el("h2", {}, "電池電壓校準"),
    el("div", { class: "form" }, el("label", {}, "電表讀數"), el("div", { class: "row" }, meas, el("span", {}, "V"), sample)),
    el("div", { class: "msg" }, "1 點：只修正比例。2 點：在不同電壓各取樣一次（最好用可調電源），同時修正比例與偏移。"),
    list, el("h3", {}, "計算結果"), result, m, el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "取消"), apply));
}
