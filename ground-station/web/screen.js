// 大螢幕各區塊點進去的視窗（05 §4.1）：任務詳細資訊、任務剖面、圖表顯示設定、3D 視角設定；通知區塊開終端機。
// 顯示設定只影響這台電腦的 MCC 畫面（VIEW，存在 localStorage），不改航電參數。
"use strict";

function buildScreen() {
  const on = (id, fn) => { const b = $(id); b.classList.add("click"); b.onclick = fn; };
  on("#b-mission", missionInfoDialog);
  on("#b-profile", profileDialog);
  on("#b-acc", () => chartDialog("acc", "三軸加速度 ACCELERATION"));
  on("#b-gyro", () => chartDialog("gyro", "三軸角速度 GYRO"));
  on("#b-baro", () => chartDialog("baro", "氣壓 BAROMETER"));
  on("#b-alerts", () => openTerm());
  on("#b-3d", r3dDialog);
}

// 視窗開著時每秒更新內容；關閉後停止
async function liveModal(build, ...rest) {
  const box = el("div", {}, build());
  const timer = setInterval(() => box.replaceChildren(build()), 1000);
  await openModal(...rest.slice(0, 1), box, ...rest.slice(1));
  clearInterval(timer);
}
const kv = (rows) => el("div", { class: "form" }, rows.flatMap(([k, v]) => [el("label", {}, k), el("span", {}, v ?? "—")]));
const section = (title) => el("h3", {}, title);

// ---------------------------------------------------------------------------
// 1 任務狀態 → 詳細資訊
// ---------------------------------------------------------------------------
function missionInfoDialog() {
  const build = () => {
    const h = S.header, st = stateId(), mode = S.status ? EN.mode[S.status.mode] : null;
    return el("div", { class: "cols" },
      el("div", {}, section("任務"), kv([["名稱", S.texts.find((t) => t.field === 0)?.text ?? (h ? "（未命名）" : "沒有任務")], ...missionRows(),
        ["建立時間", h ? new Date(Number(h.mission_created)).toLocaleString("zh-TW", { hour12: false }) : null]])),
      el("div", {},
        section("時間"), kv([["電腦時間", new Date().toLocaleString("zh-TW", { hour12: false })], ["任務時間", S.t != null ? fmtT(S.t) : null],
          ["已進行", S.t != null ? `${Math.floor(S.t / 60000)} 分 ${Math.floor(S.t / 1000) % 60} 秒` : null],
          ["本狀態已持續", st != null && STATE_T[st] != null && S.t != null ? `${((S.t - STATE_T[st]) / 1000).toFixed(0)} s` : null]]),
        section("航電"), kv([["狀態", st != null ? `${stateName(st)} ${EN.state[st].zh}` : null], ["感測器來源", mode ? `${mode.name} ${mode.zh}` : null],
          ["電池", S.vbat != null ? `${(S.vbat / 1000).toFixed(2)} V` : null], ["旗標", statusBits().filter(flag).join(" ") || null],
          ["異常元件", S.status ? faults().map(([, zh]) => zh).join("、") || "無" : null], ["未校準參數", S.status ? calDefaults().map((p) => p.name).join("、") || "無" : null]]),
        section("連線"), kv([["目前", S.link.active === "NONE" ? "未連線" : `${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}`],
          ["Port", S.link.port ?? "—"], ["裝置名稱", S.device?.device_name ?? "—"], ["航電 WiFi", S.status ? (flag("WIFI_ON") ? "開啟" : "關閉") : "—"],
          ["接收", `${rxRate} 筆 / s`], ["HIL", S.hil && S.hil.phase !== "idle" ? `${HIL_PHASE[S.hil.phase]} ${S.hil.t_s ?? ""} s（${S.hil.file}）` : "停止"]]),
        section("天氣"), el("div", { class: "row" }, el("span", {}, WX.text), el("button", { onclick: getWeather }, "重新取得"))));
  };
  liveModal(build, el("h2", {}, "任務狀態 MISSION"),
    el("div", { class: "actions" }, el("button", { onclick: () => { closeModal(); missionDialog(); } }, "任務設定…"), el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 2 任務剖面 → 大剖面圖＋每個狀態的說明（說明來自 protocol.yaml 的 state note / exit）
// ---------------------------------------------------------------------------
// 說明文字裡的參數名稱後面補上目前的值
const withParams = (text) => (text ?? "").replace(/\b[A-Z][A-Z0-9_]{3,}\b/g, (n) => PN[n] ? `${n}（${fmtParam(PN[n], S.params[PN[n].id] ?? PN[n].default)}）` : n);
function profileDialog() {
  const svg = sv("svg", { class: "profile big", viewBox: "0 0 600 160" });   // 下方留空間給最下排的字
  buildProfile(svg);
  const build = () => {
    const now = stateId();
    return el("table", { class: "wrap states" }, el("tr", {}, ["", "狀態", "說明", "離開條件", "進入時間"].map((x) => el("th", {}, x))),
      PR.enums.state.map((s) => el("tr", { class: s.id === now ? "now" : now != null && s.id < now ? "done" : "" },
        el("td", {}, s.id), el("td", {}, el("b", {}, s.name), el("br"), s.zh), el("td", {}, withParams(s.note)), el("td", {}, withParams(s.exit)),
        el("td", { class: "en" }, STATE_T[s.id] != null ? fmtT(STATE_T[s.id]) : ""))));
  };
  renderProfile();
  liveModal(build, [el("h2", {}, "任務剖面 MISSION PROFILE"), svg], el("div", { class: "msg" }, "參數後面括號內是目前的值；NO-GO / DISARM 只在 ARMED 有效，結束任務在任何任務狀態都可以。"),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 3–5 圖表 → 顯示哪些軸（顏色固定：x / y / z ＝ 紅 / 綠 / 藍）、地面站平滑、更新頻率、時間長度
// ---------------------------------------------------------------------------
function chartDialog(key, title) {
  const ch = charts[key], v = VIEW.charts[key], prev = el("canvas", { class: "preview" });
  const apply = () => { saveView(); ch.dirty = true; ch.last = 0; R3D.touch(); };
  ch.preview = prev; ch.dirty = true;
  const axes = ch.names.map((n, i) => el("label", { class: "row" },
    el("input", { type: "checkbox", checked: !!v.show[i], onchange: (e) => { v.show[i] = e.target.checked ? 1 : 0; apply(); } }),
    el("i", { class: "swatch", style: `background:${ch.colors[i]}` }), ` ${n}`));
  const out = el("b", {}, v.smooth.toFixed(2));
  const smooth = el("input", { type: "range", min: 0, max: 0.95, step: 0.05, value: v.smooth, oninput: (e) => { v.smooth = +e.target.value; out.textContent = v.smooth.toFixed(2); apply(); } });
  const pick = (prop, opts, unit) => el("select", { onchange: (e) => { v[prop] = +e.target.value; apply(); } }, opts.map((o) => el("option", { value: o, selected: o === v[prop] }, `${o} ${unit}`)));
  const reset = el("button", { onclick: () => { Object.assign(v, structuredClone(VIEW_DEFAULT.charts[key])); apply(); closeModal(); chartDialog(key, title); } }, "恢復預設");
  openModal(el("h2", {}, title), prev,
    el("div", { class: "form" },
      el("label", {}, "顯示"), el("div", { class: "row" }, axes),
      el("label", {}, "地面站平滑"), el("div", { class: "row" }, smooth, out, el("span", { class: "u" }, "0 = 原始數據；越大越平滑、延遲越大")),
      el("label", {}, "畫面更新"), pick("hz", [2, 5, 10, 20, 30, 60], "Hz"),
      el("label", {}, "時間長度"), pick("window", [10, 30, 60, 120], "s")),
    el("div", { class: "msg" }, "只影響這台電腦的顯示；機上的濾波在桌面「濾波器」參數。縱軸放大立即、縮小緩慢，避免畫面跳動。"),
    el("div", { class: "actions" }, reset, el("button", { onclick: () => closeModal() }, "關閉"))).then(() => { ch.preview = null; });
  setTimeout(apply, 0);
}

// ---------------------------------------------------------------------------
// 7 即時 3D 姿態 → 視角、背景、XYZ 軸、視覺特效
// ---------------------------------------------------------------------------
function r3dDialog() {
  const v = VIEW.r3d, prev = el("canvas", { class: "preview", id: "r3d-preview" });
  const apply = () => { saveView(); R3D.touch(); };
  const sync = {};   // 拖曳預覽時同步滑桿
  const slider = (prop, min, max, step, unit) => {
    const out = el("b", {}, `${v[prop]}${unit}`);
    const inp = el("input", { type: "range", min, max, step, value: v[prop], oninput: (e) => { v[prop] = +e.target.value; out.textContent = `${v[prop]}${unit}`; apply(); } });
    sync[prop] = () => { inp.value = v[prop]; out.textContent = `${v[prop]}${unit}`; };
    return el("div", { class: "row" }, inp, out);
  };
  const check = (prop, text) => el("label", { class: "row" }, el("input", { type: "checkbox", checked: v[prop], onchange: (e) => { v[prop] = e.target.checked; apply(); } }), text);
  const bg = el("select", { onchange: (e) => { v.bg = e.target.value; apply(); } },
    [["grid", "地面格線"], ["sky", "天空與地面"], ["none", "無（純黑）"]].map(([k, zh]) => el("option", { value: k, selected: v.bg === k }, zh)));
  // 在預覽上拖曳也可以轉視角
  prev.onpointerdown = (e) => {
    const x0 = e.clientX, y0 = e.clientY, a0 = v.az, e0 = v.el;
    prev.setPointerCapture(e.pointerId);
    prev.onpointermove = (m) => {
      v.az = Math.round(((a0 - (m.clientX - x0) * 0.5 + 540) % 360) - 180); v.el = Math.round(Math.max(-10, Math.min(85, e0 + (m.clientY - y0) * 0.4)));
      sync.az(); sync.el(); apply();
    };
    prev.onpointerup = () => { prev.onpointermove = null; };
  };
  const reset = el("button", { onclick: () => { Object.assign(v, structuredClone(VIEW_DEFAULT.r3d)); apply(); closeModal(); r3dDialog(); } }, "恢復預設");
  openModal(el("h2", {}, "即時姿態 3D ATTITUDE"), prev,
    el("div", { class: "form" },
      el("label", {}, "方位角"), slider("az", -180, 180, 5, "°"),
      el("label", {}, "仰角"), slider("el", -10, 85, 5, "°"),
      el("label", {}, "縮放"), slider("zoom", 0.5, 2.5, 0.1, "×"),
      el("label", {}, "背景"), bg,
      el("label", {}, "顯示"), el("div", {}, check("axes", " IMU 的 x / y / z 軸（紅 / 綠 / 藍，與圖表相同）"), check("fx", " 視覺特效（噴火、開傘）"), check("vec", " 加速度（綠）與垂直速度（藍）箭頭，長度依大小"))),
    el("div", { class: "msg" }, "在預覽上拖曳也可以轉視角。沒有磁力計，方位會漂移；靜止時按「重新對齊」以重力方向重設姿態。"),
    el("div", { class: "actions" }, el("button", { onclick: () => R3D.reset() }, "重新對齊"), reset, el("button", { onclick: () => closeModal() }, "關閉")));
  setTimeout(apply, 0);
}
