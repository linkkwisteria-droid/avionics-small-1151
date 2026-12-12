// 任務檔案室（06 §1）：桌子＋螢幕＋4 個抽屜。抽屜 = 一類任務（data/<類別>/），螢幕 = OpenRocket 模擬（simulation/）。
"use strict";
const SVGNS = "http://www.w3.org/2000/svg";
const sv = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (k.startsWith("on")) e[k] = v; else e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
const CAT_ZH = { flight: "實際發射", test: "實際測試", hil: "HIL 硬體迴路", sil: "SIL 軟體迴路" };
const MOVE_TO = { flight: "test", test: "flight", hil: "sil", sil: "hil" };   // 只能在同一組之間移動
const close = () => el("button", { onclick: () => closeModal() }, "關閉");

async function buildRoom() {
  const counts = (await http("counts")).counts ?? {};
  const svg = $("#room");
  svg.replaceChildren(
    sv("rect", { class: "stand", x: 520, y: 250, width: 60, height: 50 }),
    sv("g", { class: "click", onclick: simsDialog },
      sv("rect", { class: "mon", x: 360, y: 20, width: 380, height: 235, rx: 6 }),
      sv("text", { class: "scr", x: 384, y: 62 }, "> OpenRocket 模擬"),
      sv("text", { class: "scr", x: 384, y: 92 }, "> 轉換、比對圖、建議參數"),
      sv("text", { class: "scr", x: 384, y: 122 }, "> 哪些還沒有 HIL / SIL 測試"),
      sv("text", { class: "sm", x: 550, y: 230 }, "點螢幕開啟")),
    sv("rect", { class: "desk", x: 60, y: 300, width: 980, height: 26 }),
    sv("rect", { class: "leg", x: 80, y: 326, width: 22, height: 220 }), sv("rect", { class: "leg", x: 998, y: 326, width: 22, height: 220 }),
    [["flight", 130, 340], ["test", 130, 440], ["hil", 690, 340], ["sil", 690, 440]].map(([cat, x, y]) =>
      sv("g", { class: "drawer click", onclick: () => drawer(cat) },
        sv("rect", { x, y, width: 280, height: 90, rx: 3 }), sv("rect", { class: "knob", x: x + 110, y: y + 60, width: 60, height: 10, rx: 5 }),
        sv("text", { x: x + 140, y: y + 38 }, CAT_ZH[cat]), sv("text", { class: "sm", x: x + 140, y: y + 56 }, `data/${cat}/ · ${counts[cat] ?? 0} 個任務`))));
}

// ---------------------------------------------------------------------------
// 抽屜：一類任務的表格
// ---------------------------------------------------------------------------
async function drawer(cat) {
  const r = await http("list", { cat }), m = msgBox(), sim = cat === "hil" || cat === "sil";
  const yes = (ok) => el("td", { class: ok ? "has" : "miss" }, ok ? "✓" : "—");
  const act = async (op, q, after) => { const x = await http(op, q); if (x.result !== "OK") return setMsg(m, x.zh); after?.(x); drawer(cat); buildRoom(); };
  const rows = (r.rows ?? []).map((x) => el("tr", {},
    el("td", { class: "no" }, x.no), el("td", { class: "en" }, x.time), el("td", {}, x.name || "（未命名）"),
    yes(x.bin), x.csv ? yes(true) : el("td", { class: "miss" }, x.bin ? el("button", { onclick: () => act("convert", { id: x.id }) }, "轉出") : "—"),
    sim ? el("td", { class: "en" }, x.sim_folder ? `${x.sim_folder}/${x.sim_name}` : "—") : null,
    el("td", { class: "en" }, cat === "sil" ? "SIL" : x.device || "—"),
    el("td", {}, el("button", { onclick: () => moveDialog(x, cat) }, `移到${CAT_ZH[MOVE_TO[cat]].slice(0, 4)}`)),
    el("td", {}, el("button", { onclick: () => renameDialog(x, cat) }, "重新命名")),
    el("td", {}, el("a", { class: "button primary", href: `/replay?id=${x.id}` }, "回放"))));
  openModal(el("h2", {}, `${CAT_ZH[cat]}　data/${cat}/`),
    rows.length ? el("table", { class: "dtable" }, el("tr", {}, ["#", "日期時間（任務編號）", "任務名稱", "bin", "csv", sim ? "OpenRocket 模擬" : null, "裝置名稱", "", "", ""].filter((h) => h != null).map((h) => el("th", {}, h))), rows)
      : el("div", { class: "msg" }, "這個抽屜是空的。結束任務後地面站會把任務檔存到這裡。"),
    el("div", { class: "msg" }, "任務資料夾名稱 = 建立任務時的電腦時間；.bin 是原始任務檔，永不修改；CSV＋JSON 由 .bin 轉出（重新命名只改 JSON）。"),
    m, el("div", { class: "actions" }, close()));
}
async function moveDialog(x, cat) {
  const to = MOVE_TO[cat];
  const ok = await openModal(el("h2", {}, "移動任務"), el("div", {}, `確定把「${x.name || x.id}」從「${CAT_ZH[cat]}」移動到「${CAT_ZH[to]}」嗎？`),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal(false) }, "取消"), el("button", { class: "primary", onclick: () => closeModal(true) }, "移動")));
  if (ok) { const r = await http("move", { id: x.id, to }); if (r.result !== "OK") alert(r.zh); buildRoom(); }
  drawer(ok ? to : cat);
}
async function renameDialog(x, cat) {
  const inp = el("input", { value: x.name, size: 30 });
  setTimeout(() => inp.focus(), 0);
  inp.onkeydown = (e) => { if (e.key === "Enter") closeModal(inp.value); };
  const name = await openModal(el("h2", {}, "重新命名"), el("div", { class: "form" }, el("label", {}, "任務名稱"), inp),
    el("div", { class: "msg" }, "只修改任務 JSON；原始 .bin 裡的名稱不變。"),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal(null) }, "取消"), el("button", { class: "primary", onclick: () => closeModal(inp.value) }, "確定")));
  if (name != null && name.trim()) await http("rename", { id: x.id, name });
  drawer(cat);
}

// ---------------------------------------------------------------------------
// 螢幕：OpenRocket 模擬（一個 .ork 可以匯出多個模擬 CSV）
// ---------------------------------------------------------------------------
async function simsDialog() {
  const r = await http("sims"), m = msgBox();
  const groups = {};
  for (const s of r.sims ?? []) (groups[s.folder] ??= []).push(s);
  const body = Object.entries(groups).map(([folder, list]) => [
    el("h3", {}, `${folder}　${list[0].ork ?? "（沒有 .ork）"}`),
    el("table", {}, el("tr", {}, ["模擬", "頂點", "最大軸向", "開傘下降", "HIL / SIL 任務", ""].map((h) => el("th", {}, h))),
      list.map((s) => el("tr", {},
        el("td", { class: "en" }, s.sim, s.used_by.length ? null : el("span", { class: "tag" }, "未經 HIL/SIL 測試")),
        el("td", {}, s.info.apogee_m != null ? `${s.info.apogee_m} m` : "—"), el("td", {}, s.info.max_axial_g != null ? `${s.info.max_axial_g} g` : "—"),
        el("td", {}, s.info.chute_descent_ms != null ? `${s.info.chute_descent_ms} m/s` : "—"),
        el("td", {}, s.used_by.length ? s.used_by.map((u) => el("a", { href: `/replay?id=${u.id}`, style: "margin-right:6px" }, `${u.cat.toUpperCase()} ${u.id.slice(4, 12)}`)) : "—"),
        el("td", {}, el("button", { onclick: () => simDetail(s) }, s.sensor ? "比對圖" : "轉換…")))))]);
  openModal(el("h2", {}, "OpenRocket 模擬　simulation/"),
    body.length ? body.flat() : el("div", { class: "msg" }, "simulation/ 裡沒有 OpenRocket 匯出檔"),
    el("div", { class: "msg" }, "新增模擬：在 simulation/<名稱>/ 放 .ork 與推進器 .eng，OpenRocket 匯出的 CSV 放 openrocket/。轉換結果（感測器層級 CSV、比對圖）另存在 sensor/、plot/，不修改原始匯出檔。"),
    m, el("div", { class: "actions" }, el("button", { onclick: () => orHelp("（說明）", (...x) => openModal(...x, el("div", { class: "actions" }, el("button", { onclick: simsDialog }, "返回")))) }, "匯出格式說明"), close()));
}
async function simDetail(s) {
  const m = msgBox(), ext = el("input", { type: "number", step: 0.5, min: 0, size: 5, placeholder: "例如 6" });
  const img = s.plot ? el("img", { class: "simplot", src: `/sim-plot/${s.folder}/${s.sim}.png?${Date.now()}` }) : null;
  const go = el("button", { class: "primary", onclick: async () => {
    go.disabled = true; setMsg(m, "轉換中…", true);
    const r = await http("sim_convert", { folder: s.folder, sim: s.sim, extend: ext.value });
    go.disabled = false;
    if (r.result === "FORMAT") return orHelp(r.zh, (...x) => openModal(...x, el("div", { class: "actions" }, el("button", { onclick: simsDialog }, "返回"))));
    if (r.result !== "OK") return setMsg(m, r.zh);
    const again = (await http("sims")).sims.find((x) => x.folder === s.folder && x.sim === s.sim);
    simDetail(again ?? s);
  } }, s.sensor ? "重新轉換" : "轉換");
  const i = s.info ?? {};
  openModal(el("h2", {}, `${s.folder} / ${s.sim}`),
    el("div", { class: "form" },
      el("label", {}, "頂點"), el("span", {}, i.apogee_m != null ? `${i.apogee_m} m（BOOST 後 ${(i.apogee_from_boost_ms / 1000).toFixed(2)} s）` : "尚未轉換"),
      el("label", {}, "建議參數"), el("span", {}, Object.entries(i.suggest ?? {}).map(([k, v]) => `${k} = ${v}`).join("、") || "—"),
      el("label", {}, "事件"), el("span", {}, Object.entries(i.events_ms ?? {}).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)} s`).join("、") || "—"),
      el("label", {}, "補齊下降"), el("div", { class: "row" }, ext, el("span", { class: "u" }, "m/s（OpenRocket 模擬中止、沒有落地時才需要）"))),
    img, m, el("div", { class: "actions" }, el("button", { onclick: simsDialog }, "返回"), go, close()));
}

$("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
buildRoom();
if (location.hash === "#sim") simsDialog();
