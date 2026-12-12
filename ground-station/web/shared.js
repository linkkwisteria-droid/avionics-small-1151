// 地面站各頁共用（大廳、飛行控制室、任務檔案室、回放）：DOM 小工具、顏色、HTTP API、OpenRocket 匯出教學。
"use strict";
const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e[k] = v; else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
// 顏色一律來自 style.css 的 :root（canvas 也一樣），JS 不另外寫色碼
const col = (n) => (col[n] ??= getComputedStyle(document.documentElement).getPropertyValue("--" + n).trim());
const XYZ = () => ["red", "green", "blue"].map(col);   // x / y / z 軸：大螢幕圖表、3D、回放共用
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const http = async (op, q = {}) => {
  try { return await (await fetch(`/api/${op}?${new URLSearchParams(q)}`)).json(); }
  catch { return { result: "FAIL", zh: "地面站沒有回應（start.py 是否還在執行？）" }; }
};
const homeLink = () => el("a", { class: "home", href: "/", title: "回到大廳" }, "⌂ 大廳");
const fmtId = (id) => id ? `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)} ${id.slice(8, 10)}:${id.slice(10, 12)}:${id.slice(12, 14)}` : "—";

// 視窗（每頁都有 #modal > #modal-box）
let modalClose = null;
function openModal(...content) {
  const box = $("#modal-box"); box.replaceChildren(...content.flat().filter(Boolean)); $("#modal").hidden = false;
  // 關閉時清掉內容：否則隱藏的預覽畫布仍在 DOM 裡，大螢幕繪圖會畫到大小為 0 的畫布而出錯（v5 修正大螢幕當機）
  return new Promise((res) => { modalClose = (v) => { $("#modal").hidden = true; box.replaceChildren(); modalClose = null; res(v); }; });
}
let modalLocked = false;   // 下載存檔中：不可關閉
const closeModal = (v = null) => { if (!modalLocked) modalClose?.(v); };
const msgBox = () => el("div", { class: "msg" });
function setMsg(m, text, good) { m.textContent = text; m.className = "msg " + (good ? "good" : "bad"); }

// OpenRocket CSV 格式錯誤時的教學（欄位清單來自 openrocket.py，不另寫一份）
async function orHelp(reason, show) {
  const f = await http("or_format");
  return show(el("h2", {}, "OpenRocket CSV 格式不正確"),
    el("div", { class: "warnbox" }, reason),
    el("ol", { class: "help" },
      el("li", {}, "在 OpenRocket 執行模擬，選該模擬 → Plot / export → 「Export data」分頁。"),
      el("li", {}, "勾選以下欄位（單位用 SI；氣壓可用 mbar / hPa）：", el("div", { class: "cols" }, (f.need ?? []).map((n) => el("code", {}, n)))),
      el("li", {}, "選填：", el("div", { class: "cols" }, (f.optional ?? []).map((n) => el("code", {}, n)))),
      el("li", {}, "Comment character「#」，勾選「Include field descriptions」與「Include flight events」。"),
      el("li", {}, "Field separator 用逗號「,」；小數點用「.」。"),
      el("li", {}, `存到 simulation/<模擬資料夾>/openrocket/<名稱>.csv（原始匯出檔，不要修改），再按「轉換」。`)));
}
