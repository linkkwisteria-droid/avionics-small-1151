// 大螢幕各區塊點進去的視窗（05 §4.1）：任務設定（詳細資訊＋模擬狀態＋任務操作）、任務剖面、圖表顯示設定、3D 姿態；通知區塊開終端機。
// 顯示設定只影響這台電腦的 MCC 畫面（VIEW，存在 localStorage），不改航電參數。
"use strict";

function buildScreen() {
  const on = (id, fn) => { const b = $(id); b.classList.add("click"); b.onclick = fn; };
  on("#b-mission", missionDialog);
  on("#b-profile", profileDialog);
  on("#b-acc", () => chartDialog("acc", "三軸加速度 ACCELERATION"));
  on("#b-gyro", () => chartDialog("gyro", "三軸角速度 GYRO"));
  on("#b-baro", () => chartDialog("baro", "氣壓與海拔 BAROMETER & ALTITUDE"));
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
// 1 任務狀態 → 任務設定：詳細資訊、模擬狀態（HIL / SIL）、任務操作（建立、結束、存檔、密碼、參數）
// ---------------------------------------------------------------------------
function missionDialog() {
  const build = () => {
    const h = S.header, st = stateId(), mode = S.status ? EN.mode[S.status.mode] : null;
    return el("div", { class: "cols" },
      el("div", {}, section("任務"), kv([["名稱", S.texts.find((t) => t.field === 0)?.text ?? (h ? "（未命名）" : "沒有任務")], ...missionRows(),
        ["建立時間", h ? new Date(Number(h.mission_created)).toLocaleString("zh-TW", { hour12: false }) : null]]),
        section("模擬 HIL / SIL"), kv([["播放", `${HIL_PHASE[S.hil?.phase] ?? "—"}${S.hil?.t_s != null ? `　${S.hil.t_s} / ${S.hil.duration_s} s` : ""}`]]), hilSummary(),
        section("天氣與 QNH"), kv([["天氣", wxShow()], ["QNH", `${pv("QNH") != null ? fmtParam(PN.QNH, pv("QNH")) : "—"}（${WX.manual ? "手動" : "自動"}）`]])),
      el("div", {},
        section("時間"), kv([["電腦時間", new Date().toLocaleString("zh-TW", { hour12: false })], ["任務時間", S.t != null ? fmtT(S.t) : null],
          ["已進行", S.t != null ? `${Math.floor(S.t / 60000)} 分 ${Math.floor(S.t / 1000) % 60} 秒` : null],
          ["本狀態已持續", st != null && STATE_T[st] != null && S.t != null ? `${((S.t - STATE_T[st]) / 1000).toFixed(0)} s` : null]]),
        section("航電"), kv([["狀態", st != null ? `${stateName(st)} ${EN.state[st].zh}` : null], ["感測器來源", mode ? `${mode.name} ${mode.zh}` : null],
          ["電池", S.vbat != null ? `${(S.vbat / 1000).toFixed(2)} V` : null], ["旗標", statusBits().filter(flag).join(" ") || null],
          ["異常元件", S.status ? faults().map(([, zh]) => zh).join("、") || "無" : null], ["未校準參數", S.status ? calDefaults().map((p) => p.name).join("、") || "無" : null]]),
        section("連線"), kv([["目前", S.link.active === "NONE" ? "未連線" : `${S.link.active}${S.is_mcc ? "" : "（非 MCC）"}`],
          ["Port", S.link.port ?? "—"], ["裝置名稱", S.device?.device_name ?? "—"], ["航電 WiFi", S.status ? (flag("WIFI_ON") ? "開啟" : "關閉") : "—"],
          ["接收", `${rxRate} 筆 / s`]])));
  };
  const st = stateId();
  const btn = (label, fn, c, cls = "") => {
    const b = el("button", { class: cls, onclick: async () => { closeModal(); await fn(); } }, label);
    if (c && !allowed(c)) { b.disabled = true; b.title = `${st == null ? "未連線" : stateName(st) + " 狀態"}不可使用`; }
    return b;
  };
  liveModal(build, el("h2", {}, "任務設定 MISSION"),
    el("div", { class: "msg" }, "HIL / SIL 任務在「建立任務」選擇 OpenRocket 模擬；OpenRocket 匯出檔的管理在任務檔案室。"),
    el("div", { class: "actions" },
      btn("建立任務", missionNewDialog, null, "primary"),
      btn("結束任務", endMission, "MISSION_END", "danger"),
      st === EN_STATE("COMPLETE") ? btn("下載並存檔", finishDialog, null, "primary") : null,
      btn("修改密碼", passwordDialog, "MISSION_PASSWORD"),
      btn("恢復預設參數", () => doCommand("PARAM_DEFAULT", "恢復預設參數"), "PARAM_DEFAULT"),
      btn("載入上次參數", () => doCommand("PARAM_LAST", "載入上次參數"), "PARAM_LAST"),
      btn("匯出參數檔…", paramExportDialog),
      el("button", { onclick: () => closeModal() }, "關閉")));
}

// ---------------------------------------------------------------------------
// 2 任務剖面 → 大剖面圖＋每個狀態的說明（說明來自 protocol.yaml 的 state note / exit）
// ---------------------------------------------------------------------------
// 說明文字裡的參數名稱後面補上目前的值
const withParams = (text) => (text ?? "").replace(/\b[A-Z][A-Z0-9_]{3,}\b/g, (n) => PN[n] ? `${n}（${fmtParam(PN[n], S.params[PN[n].id] ?? PN[n].default)}）` : n);
function profileDialog() {
  const svg = sv("svg", { class: "profile big", viewBox: "0 0 600 160" });   // 下方留空間給最下排的字
  buildProfile(svg, true);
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
    el("div", { class: "msg" }, "只影響這台電腦的顯示；機上的濾波在桌面「數據與濾波」參數。縱軸放大立即、縮小緩慢，避免畫面跳動。"),
    el("div", { class: "actions" }, reset, el("button", { onclick: () => closeModal() }, "關閉"))).then(() => { ch.preview = null; });
  setTimeout(apply, 0);
}

// ---------------------------------------------------------------------------
// 7 即時 3D 姿態：拖曳畫面旋轉視角，標題列的「預設視角」還原（方位 45°、俯角 15°）；視窗裡可重新對齊
// ---------------------------------------------------------------------------
function r3dDialog() {
  openModal(el("h2", {}, "即時姿態 3D ATTITUDE"),
    el("ul", { class: "help" },
      el("li", {}, "世界座標 = 發射架上的 IMU 軸向：垂直軸是 IMU 朝上軸（IMU_AXIS_UP）、水平軸是正面軸（IMU_AXIS_FWD）與第三軸，軸名依參數標示（例如 +y、+x、−z）。"),
      el("li", {}, "三面網格是三個正方向平面，火箭在中央。拖曳畫面旋轉視角；標題列的「預設視角」回到方位角 45°、俯角 15°。"),
      el("li", {}, "火箭中央：感測器的 x / y / z 軸（紅 / 綠 / 藍）、G 值向量（黃）；G 值寫在上方，下方是箭體軸的俯仰角。"),
      el("li", {}, "左右兩條：垂直速度（左）與垂直加速度（右），箭頭從中間朝上或朝下。BOOST 時尾部噴火、開傘後顯示降落傘。"),
      el("li", {}, "沒有磁力計與 GPS：方位角、水平速度與攻角量不到，所以不顯示；畫面上火箭的水平朝向會慢慢漂移。"),
      el("li", {}, "BOOST 到 APOGEE 的傾角只用陀螺儀積分（飛行中加速度計量不到重力）；其他狀態用重力方向修正。")),
    el("div", { class: "actions" }, el("button", { onclick: () => { R3D.reset(); closeModal(); } }, "重新對齊（靜止時以重力方向重設姿態）"), el("button", { onclick: () => closeModal() }, "關閉")));
}
