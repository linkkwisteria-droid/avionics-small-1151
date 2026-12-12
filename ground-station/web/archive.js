// 任務檔案室（06 §1）：一台電腦，螢幕裡是一個視窗。首頁 5 個區塊：4 類任務（data/<類別>/）＋ OpenRocket 模擬檔案管理（simulation/）。
// 視窗上方橫幅：左＝上一頁 / 下一頁 / 首頁（像瀏覽器），中＝目前路徑或開啟的任務，右＝✕ 離開檔案室。回放也在這個視窗裡（replay.html?embed=1）。
"use strict";
const CATS = ["flight", "test", "hil", "sil"];
const CAT_ZH = { flight: "實際飛行", test: "實際測試", hil: "HIL 硬體迴路", sil: "SIL 軟體迴路" };
const MOVE_TO = { flight: "test", test: "flight", hil: "sil", sil: "hil" };   // 只能在同一組之間移動
const close = () => el("button", { onclick: () => closeModal() }, "關閉");

// ---------------------------------------------------------------------------
// 視窗與瀏覽紀錄：route = {v: "home"} | {v: "list", cat} | {v: "sims"} | {v: "replay", id, cat, name}
// ---------------------------------------------------------------------------
const HIST = { list: [], i: -1 };
let TOK = 0;   // 每次換頁加 1；還在讀取的舊頁面不會蓋掉新頁面
function go(route, push = true) {
  route = { ...route, t: ++TOK };
  if (push) { HIST.list.splice(HIST.i + 1); HIST.list.push(route); HIST.i = HIST.list.length - 1; }
  $("#w-back").disabled = HIST.i <= 0;
  $("#w-fwd").disabled = HIST.i >= HIST.list.length - 1;
  $("#w-path").textContent = pathOf(route);
  history.replaceState(null, "", route.v === "replay" ? `/archive?id=${route.id}` : route.v === "home" ? "/archive" : `/archive#${route.v === "list" ? route.cat : "sim"}`);
  ({ home, list, sims, replay })[route.v](route);
}
const pathOf = (r) => "任務檔案室" + (r.v === "list" ? ` / ${CAT_ZH[r.cat]}` : r.v === "sims" ? " / OpenRocket 模擬" :
  r.v === "replay" ? ` / ${CAT_ZH[r.cat] ?? ""} / ${r.name || "（未命名）"}（${fmtId(r.id)}）` : "");
const body = (r, ...kids) => { if (r.t === TOK) $("#wbody").replaceChildren(...kids.flat().filter(Boolean)); };
const refresh = () => go(HIST.list[HIST.i], false);

// ---------------------------------------------------------------------------
// 首頁：5 個區塊
// ---------------------------------------------------------------------------
async function home(rt) {
  const counts = (await http("counts")).counts ?? {}, nsim = ((await http("sims")).sims ?? []).length;
  body(rt, el("div", { class: "tiles5" },
    CATS.map((cat) => el("button", { class: "tile5", onclick: () => go({ v: "list", cat }) },
      el("b", {}, CAT_ZH[cat]), el("span", {}, `data/${cat}/`), el("i", {}, `${counts[cat] ?? 0} 個任務`))),
    el("button", { class: "tile5", onclick: () => go({ v: "sims" }) },
      el("b", {}, "OpenRocket 模擬"), el("span", {}, "simulation/"), el("i", {}, `${nsim} 個匯出檔`))));
}

// ---------------------------------------------------------------------------
// 一類任務：可上下捲動的表格，由新到舊；勾選後可一次刪除
// ---------------------------------------------------------------------------
async function list(rt) {
  const { cat } = rt;
  const r = await http("list", { cat }), rows = r.rows ?? [], sim = cat === "hil" || cat === "sil";
  const picks = new Set(), del = el("button", { class: "danger", disabled: true, onclick: () => deleteDialog([...picks], cat) }, "刪除選取");
  const upd = () => { del.disabled = !picks.size; del.textContent = picks.size ? `刪除選取（${picks.size}）` : "刪除選取"; };
  const box = (x) => el("input", { type: "checkbox", onchange: (e) => { e.target.checked ? picks.add(x.id) : picks.delete(x.id); upd(); } });
  const all = el("input", { type: "checkbox", title: "全選", onchange: (e) => {
    for (const c of document.querySelectorAll("#wbody td.sel input")) c.checked = e.target.checked;
    rows.forEach((x) => e.target.checked ? picks.add(x.id) : picks.delete(x.id)); upd();
  } });
  body(rt, el("div", { class: "wtool" }, el("h2", {}, `${CAT_ZH[cat]}　data/${cat}/`), el("span", { class: "u" }, `${rows.length} 個任務，由新到舊`), del),
    rows.length ? el("table", { class: "wtable" },
      el("tr", {}, el("th", { class: "sel" }, all), ["編號", "任務名稱", "任務時間", sim ? "OpenRocket 輸出" : null, "", ""].filter((h) => h != null).map((h) => el("th", {}, h))),
      rows.map((x) => el("tr", {},
        el("td", { class: "sel" }, box(x)), el("td", { class: "no" }, x.no), el("td", {}, x.name || "（未命名）"), el("td", { class: "en" }, x.time),
        sim ? el("td", { class: "en" }, x.sim_folder ? `${x.sim_folder} / ${x.sim_name}.csv` : "—") : null,
        el("td", {}, el("button", { onclick: () => editDialog(x, cat) }, "編輯")),
        el("td", {}, el("button", { class: "primary", onclick: () => go({ v: "replay", id: x.id, cat, name: x.name }) }, "回放")))))
      : el("div", { class: "msg" }, "這一類還沒有任務。結束任務後地面站會把任務檔存到這裡。"));
}

// 編輯任務：改名、移動（實際飛行 ↔ 實際測試、HIL ↔ SIL）、開啟資料夾、刪除
function editDialog(x, cat) {
  const to = MOVE_TO[cat], m = msgBox(), name = el("input", { value: x.name, size: 30 });
  const act = async (op, q, done) => { const r = await http(op, q); if (r.result !== "OK") return setMsg(m, r.zh); done?.(r); };
  openModal(el("h2", {}, `編輯任務　${x.name || "（未命名）"}`),
    el("div", { class: "form" },
      el("label", {}, "任務編號"), el("span", { class: "en" }, `${x.id}（建立時間 ${x.time}）`),
      el("label", {}, "任務名稱"), el("div", { class: "row" }, name, el("button", { onclick: () => act("rename", { id: x.id, name: name.value }, () => { closeModal(); refresh(); }) }, "改名")),
      el("label", {}, "位置"), el("div", { class: "row" }, el("span", {}, `data/${cat}/${x.id}/`),
        el("button", { onclick: () => act("open", { id: x.id }, (r) => setMsg(m, r.zh, true)) }, "開啟資料夾"))),
    el("div", { class: "msg" }, "改名只修改任務 JSON；原始 .bin 裡的名稱不變。"),
    m, el("div", { class: "actions" },
      el("button", { class: "danger", onclick: () => deleteDialog([x.id], cat) }, "刪除"),
      el("button", { onclick: async () => { closeModal(); await moveDialog(x, cat); } }, `移到${CAT_ZH[to]}`),
      close()));
}
async function moveDialog(x, cat) {
  const to = MOVE_TO[cat];
  const ok = await openModal(el("h2", {}, "移動任務"), el("div", {}, `確定把「${x.name || x.id}」從「${CAT_ZH[cat]}」移動到「${CAT_ZH[to]}」嗎？`),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal(false) }, "取消"), el("button", { class: "primary", onclick: () => closeModal(true) }, "移動")));
  if (!ok) return;
  const r = await http("move", { id: x.id, to });
  if (r.result !== "OK") return openModal(el("h2", {}, "無法移動"), el("div", { class: "warnbox" }, r.zh), el("div", { class: "actions" }, close()));
  refresh();
}
async function deleteDialog(ids, cat) {
  closeModal();
  const ok = await openModal(el("h2", {}, `刪除 ${ids.length} 個任務`),
    el("div", { class: "warnbox" }, `任務資料夾（.bin＋CSV＋JSON）會移到 data/.trash/${cat}/，檔案室不再顯示；需要時可以從那裡手動搬回 data/${cat}/。`),
    el("div", { class: "actions" }, el("button", { onclick: () => closeModal(false) }, "取消"), el("button", { class: "danger", onclick: () => closeModal(true) }, "刪除")));
  if (!ok) return;
  const r = await http("delete", { ids: ids.join(",") });
  if (r.result !== "OK") openModal(el("h2", {}, "無法刪除"), el("div", { class: "warnbox" }, r.zh), el("div", { class: "actions" }, close()));
  refresh();
}

// ---------------------------------------------------------------------------
// OpenRocket 模擬檔案管理：每個匯出檔一列（.ork、匯出的 CSV、用過它的任務）
// ---------------------------------------------------------------------------
async function sims(rt) {
  const list = (await http("sims")).sims ?? [], m = msgBox();
  body(rt, el("div", { class: "wtool" }, el("h2", {}, "OpenRocket 模擬　simulation/"), el("span", { class: "u" }, `${list.length} 個匯出檔`),
    el("button", { onclick: () => orHelp("（說明）", (...x) => openModal(...x, el("div", { class: "actions" }, close()))) }, "匯出格式說明")),
    m,
    list.length ? el("table", { class: "wtable" },
      el("tr", {}, ["OpenRocket 檔案", "匯出的 CSV", "使用的任務", "", ""].map((h) => el("th", {}, h))),
      list.map((s) => el("tr", {},
        el("td", { class: "en" }, `${s.folder} / ${s.ork ?? "（沒有 .ork）"}`),
        el("td", { class: "en" }, `${s.sim}.csv`),
        el("td", {}, s.used_by.length ? s.used_by.map((u) => el("a", { class: "used", href: "#", onclick: (e) => { e.preventDefault(); go({ v: "replay", id: u.id, cat: u.cat, name: u.name }); } },
          `${u.name || "（未命名）"}（${u.cat.toUpperCase()}）`)) : el("span", { class: "tag" }, "未經 HIL/SIL 測試")),
        el("td", {}, el("button", { onclick: async () => { const r = await http("open_sim", { folder: s.folder, sim: s.sim }); setMsg(m, r.zh, r.result === "OK"); } }, "開啟 CSV")),
        el("td", {}, el("button", { onclick: () => simDetail(s) }, "比對圖")))))
      : el("div", { class: "msg" }, "simulation/ 裡沒有 OpenRocket 匯出檔。新增模擬：複製 simulation/template/，OpenRocket 匯出的 CSV 放 openrocket/。"));
}
// 比對圖：還沒轉換就先轉換（感測器層級 CSV＋比對圖另存在 sensor/、plot/，不修改原始匯出檔）
async function simDetail(s) {
  const m = msgBox(), ext = el("input", { type: "number", step: 0.5, min: 0, size: 5, placeholder: "例如 6" });
  const conv = async () => {
    setMsg(m, "轉換中…", true);
    const r = await http("sim_convert", { folder: s.folder, sim: s.sim, extend: ext.value });
    if (r.result === "FORMAT") return orHelp(r.zh, (...x) => openModal(...x, el("div", { class: "actions" }, close())));
    if (r.result !== "OK") return setMsg(m, r.zh);
    simDetail((await http("sims")).sims.find((x) => x.folder === s.folder && x.sim === s.sim) ?? s);
  };
  const i = s.info ?? {};
  openModal(el("h2", {}, `${s.folder} / ${s.sim}`),
    el("div", { class: "form" },
      el("label", {}, "頂點"), el("span", {}, i.apogee_m != null ? `${i.apogee_m} m（BOOST 後 ${(i.apogee_from_boost_ms / 1000).toFixed(2)} s）` : "尚未轉換"),
      el("label", {}, "建議參數"), el("span", {}, Object.entries(i.suggest ?? {}).map(([k, v]) => `${k} = ${v}`).join("、") || "—"),
      el("label", {}, "事件"), el("span", {}, Object.entries(i.events_ms ?? {}).map(([k, v]) => `${k} ${(v / 1000).toFixed(2)} s`).join("、") || "—"),
      el("label", {}, "補齊下降"), el("div", { class: "row" }, ext, el("span", { class: "u" }, "m/s（OpenRocket 模擬中止、沒有落地時才需要）"))),
    s.plot ? el("img", { class: "simplot", src: `/sim-plot/${s.folder}/${s.sim}.png?${Date.now()}` }) : null,
    m, el("div", { class: "actions" }, el("button", { class: "primary", onclick: conv }, s.sensor ? "重新轉換" : "轉換"), close()));
  if (!s.sensor) conv();
}

// ---------------------------------------------------------------------------
// 回放：在這個視窗裡開 replay.html
// ---------------------------------------------------------------------------
function replay(rt) {
  const { id } = rt;
  body(rt, el("iframe", { id: "rp-frame", src: `/replay?id=${id}&embed=1`, title: "回放" }));
}

// ---------------------------------------------------------------------------
$("#w-back").onclick = () => { if (HIST.i > 0) go(HIST.list[--HIST.i], false); };
$("#w-fwd").onclick = () => { if (HIST.i < HIST.list.length - 1) go(HIST.list[++HIST.i], false); };
$("#w-home").onclick = () => go({ v: "home" });
$("#w-close").onclick = () => { location.href = "/"; };
$("#modal").onclick = (e) => { if (e.target.id === "modal") closeModal(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
document.body.append(banner("archive"));
(async () => {   // 網址：?id=<任務編號> 直接回放；#flight / #test / #hil / #sil / #sim 直接開該頁
  const id = new URLSearchParams(location.search).get("id"), h = location.hash.slice(1);
  go({ v: "home" });
  if (id) {
    for (const cat of CATS) {
      const x = ((await http("list", { cat })).rows ?? []).find((r) => r.id === id);
      if (x) return go({ v: "replay", id, cat, name: x.name });
    }
  } else if (CATS.includes(h)) go({ v: "list", cat: h });
  else if (h === "sim") go({ v: "sims" });
})();
