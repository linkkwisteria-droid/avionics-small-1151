// App shell: state, menus, panels, keyboard and mouse tools.
import {
  LAYERS, LAYER, VIS_LEVELS, newDoc, normalize, serialize, History, connectivity,
  holeLine, pinHoles,
} from './doc.js';
import { View, orthoNext } from './view.js';
import { loadPrefs, applyPrefs, PAL } from './prefs.js';
import * as dlg from './dialogs.js';

const $ = s => document.querySelector(s);
const AUTOSAVE = 'perfboard-autosave';

// ------------------------------------------------------------ state

export const app = {
  doc: newDoc(),
  path: null,
  dirty: false,
  history: new History(),
  conn: null,
  sel: { ref: null, wire: -1 },
  highlight: { nets: new Set(), anchors: [] },
  tool: 'select',
  draft: null,
  hover: null,
  hoverCorner: null,
  leftTab: 'comps',
  status: null,

  comp(ref) { return this.doc.components.find(c => c.ref === ref) || null; },

  highlightRoots() {
    const roots = new Set();
    if (!this.conn) return roots;
    for (const p of this.conn.pins) if (this.highlight.nets.has(p.net)) roots.add(p.root);
    for (const a of this.highlight.anchors) roots.add(this.conn.rootOfHole(a.c, a.r, a.side));
    return roots;
  },

  // Every document edit goes through here so undo, dirty flag and checks stay in step.
  change(fn) {
    this.history.push(this.doc);
    fn(this.doc);
    this.touched();
  },
  touched() {
    this.dirty = true;
    this.refresh();
    autosave();
  },
  refresh() {
    this.conn = connectivity(this.doc);
    if (this.sel.wire >= this.doc.wires.length) this.sel.wire = -1;
    if (this.sel.ref && !this.comp(this.sel.ref)) this.sel.ref = null;
    renderLists();
    renderInfo();
    renderTitle();
    renderTools();
    redraw();
  },
};
window.app = app;
app.autosave = () => autosave();

const view = new View($('#cv'), app);
app.view = view;

let frame = 0;
export function redraw() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; view.draw(); renderHud(); });
}
app.redraw = redraw;

export function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (err ? ' err' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.className = err ? 'err' : ''), err ? 6000 : 2500);
}
app.toast = toast;

function autosave() {
  try {
    app.doc.view.pan = [view.ox, view.oy];
    localStorage.setItem(AUTOSAVE, JSON.stringify({ path: app.path, dirty: app.dirty, doc: app.doc }));
  } catch (e) { /* storage full: ignore */ }
}

export function loadDoc(doc, path, dirty = false) {
  app.doc = normalize(doc);
  app.path = path;
  app.dirty = dirty;
  app.history.clear();
  app.sel = { ref: null, wire: -1 };
  app.highlight = { nets: new Set(), anchors: [] };
  app.draft = null;
  setTool('select');
  syncViewControls();
  if (app.doc.view.pan) { [view.ox, view.oy] = app.doc.view.pan; } else view.fit();
  app.refresh();
  autosave();
}
app.loadDoc = loadDoc;

// ------------------------------------------------------------ tools

const TOOL_NAMES = {
  select: '選取', outline: '繪製邊框', place: '放置元件',
  F1: '焊錫（正面）', B1: '焊錫（背面）',
  F2: '佈線 正面 2 有皮線（下）', F3: '佈線 正面 3 有皮線（上）', B2: '佈線 背面 2 有皮線（下）', B3: '佈線 背面 3 有皮線（上）',
};

function selectWire(wi) {
  const w = app.doc.wires[wi];
  app.sel = { ref: null, wire: wi };
  app.highlight = { nets: new Set(), anchors: [{ c: w.points[0][0], r: w.points[0][1], side: LAYER[w.layer].side }] };
}

// Which layer wins clicks and is drawn on top. Picking a wire/solder tool switches to its layer.
export function setActive(id) {
  app.doc.view.active = id;
  renderLayers();
  renderHud();
  redraw();
}

export function setTool(t) {
  if (LAYER[t] && app.doc.view.active !== t) setActive(t);
  if (app.draft && app.draft.type !== 'place') app.draft = null;
  if (t !== 'place' && app.draft && app.draft.type === 'place') app.draft = null;
  app.tool = t;
  $('#cv').style.cursor = t === 'select' ? 'default' : 'crosshair';
  renderTools();
  renderMenus();
  redraw();
}
app.setTool = setTool;

function undo() {
  app.draft = null;
  if (app.history.doUndo(app.doc)) { app.touched(); toast('復原'); }
}
function redo() {
  app.draft = null;
  if (app.history.doRedo(app.doc)) { app.touched(); toast('重作'); }
}

function deleteSelection() {
  if (app.sel.wire >= 0) {
    const i = app.sel.wire;
    app.change(d => d.wires.splice(i, 1));
    app.sel.wire = -1;
    app.highlight.anchors = [];
    redraw();
  } else if (app.sel.ref) {
    const ref = app.sel.ref;
    app.change(d => { d.components.find(c => c.ref === ref).placed = false; });
    toast(ref + ' 已從板子上移除（仍在元件表中）');
  }
}

function rotateSelection() {
  if (app.draft && (app.draft.type === 'place')) { app.draft.rot = (app.draft.rot + 1) % 4; redraw(); return; }
  if (app.sel.ref) {
    const ref = app.sel.ref;
    app.change(d => { const c = d.components.find(c => c.ref === ref); c.rot = (c.rot + 1) % 4; });
  }
}

export function startPlace(c) {
  if (!c.onBoard) { toast(c.ref + ' 設定為「不上板」，要放上去請先在編輯元件中勾選「放在板子上」', true); return; }
  setTool('place');
  app.draft = { type: 'place', comp: c, pos: app.hover || [0, 0], rot: c.rot };
  app.sel = { ref: c.ref, wire: -1 };
  highlightComp(c);
  redraw();
}
app.startPlace = startPlace;

function compNets(c) {
  const s = new Set();
  for (const n of app.doc.nets) if (n.nodes.some(x => x[0] === c.ref)) s.add(n.name);
  return s;
}
function highlightComp(c) { app.highlight = { nets: compNets(c), anchors: [] }; }

function finishRoute() {
  const dr = app.draft;
  if (!dr || dr.type !== 'route') return;
  const pts = dr.points.filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
  app.draft = null;
  if (pts.length >= 2) app.change(d => d.wires.push({ layer: dr.layer, points: pts }));
  else redraw();
}

function finishOutline() {
  const dr = app.draft;
  if (!dr || dr.type !== 'outline') return;
  let pts = dr.points.slice();
  app.draft = null;
  if (pts.length < 3) { toast('邊框至少要三個角', true); redraw(); return; }
  const first = pts[0], last = pts[pts.length - 1];
  if (first[0] !== last[0] && first[1] !== last[1]) pts.push([last[0], first[1]]);
  // drop collinear points
  const n = pts.length;
  pts = pts.filter((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    return !((a[0] === p[0] && p[0] === b[0]) || (a[1] === p[1] && p[1] === b[1]));
  });
  if (pts.length < 4) { toast('邊框面積為零', true); redraw(); return; }
  app.change(d => { d.outline = pts; });
  toast('邊框完成');
  setTool('select');
}

// ------------------------------------------------------------ mouse

const cv = $('#cv');
let mouse = null;     // current drag
let spaceDown = false;

function evPos(e) { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }

cv.addEventListener('contextmenu', e => e.preventDefault());

cv.addEventListener('pointerdown', e => {
  closeMenus();
  const [px, py] = evPos(e);
  const hole = view.hole(px, py);
  cv.setPointerCapture(e.pointerId);

  if (e.button === 1 || (e.button === 0 && spaceDown) || (e.button === 2 && app.tool === 'select')) {
    mouse = { type: 'pan', px, py, ox: view.ox, oy: view.oy };
    return;
  }
  if (e.button === 2) {
    if (app.draft && app.draft.type === 'route') finishRoute();
    else if (app.draft && app.draft.type === 'outline') finishOutline();
    else if (app.draft && app.draft.type === 'place') rotateSelection();
    else mouse = { type: 'pan', px, py, ox: view.ox, oy: view.oy };
    return;
  }
  if (e.button !== 0) return;
  const t = app.tool;

  if (t === 'select') {
    // a wire on the active layer wins over the component under it
    const active = app.doc.view.active;
    const first = LAYER[active] ? view.hitWire(px, py, active) : -1;
    if (first >= 0) {
      selectWire(first);
      renderLists(); renderInfo(); redraw();
      return;
    }
    const pin = view.hitPin(px, py);
    const comp = pin ? pin.comp : view.hitComp(px, py);
    if (comp) {
      app.sel = { ref: comp.ref, wire: -1 };
      if (pin) app.highlight = { nets: new Set(pin.net != null ? [pin.net] : []), anchors: pin.net == null ? [{ c: pin.c, r: pin.r, side: 0 }] : [] };
      else highlightComp(comp);
      mouse = { type: 'move', comp, start: hole, moved: false };
    } else {
      const wi = view.hitWire(px, py);
      if (wi >= 0) selectWire(wi);
      else {
        app.sel = { ref: null, wire: -1 };
        app.highlight = { nets: new Set(), anchors: [] };
      }
    }
    renderLists(); renderInfo(); redraw();
    return;
  }

  if (t === 'place' && app.draft) {
    const { comp, rot } = app.draft;
    const pos = hole;
    const ref = comp.ref;
    app.draft = null;
    app.change(d => { const c = d.components.find(c => c.ref === ref); c.placed = true; c.pos = pos; c.rot = rot; });
    setTool('select');
    return;
  }

  if (LAYER[t] && LAYER[t].kind === 'solder') {
    app.draft = { type: 'solder', layer: t, points: [hole] };
    mouse = { type: 'solder' };
    redraw();
    return;
  }

  if (LAYER[t]) {   // wire
    if (!app.draft) {
      app.draft = { type: 'route', layer: t, points: [hole] };
      const pin = app.conn.pins.find(p => p.c === hole[0] && p.r === hole[1]);
      app.highlight = pin && pin.net != null
        ? { nets: new Set([pin.net]), anchors: [] }
        : { nets: new Set(), anchors: [{ c: hole[0], r: hole[1], side: LAYER[t].side }] };
    } else {
      const last = app.draft.points[app.draft.points.length - 1];
      if (last[0] === hole[0] && last[1] === hole[1]) finishRoute();
      else app.draft.points.push(hole);
    }
    redraw();
    return;
  }

  if (t === 'outline') {
    const cn = view.corner(px, py);
    if (!app.draft) app.draft = { type: 'outline', points: [cn] };
    else {
      const pts = app.draft.points;
      const p = orthoNext(pts[pts.length - 1], cn);
      const last = pts[pts.length - 1];
      if (p[0] === last[0] && p[1] === last[1]) { if (pts.length >= 3) finishOutline(); }
      else if (pts.length >= 3 && p[0] === pts[0][0] && p[1] === pts[0][1]) finishOutline();
      else pts.push(p);
    }
    redraw();
  }
});

cv.addEventListener('pointermove', e => {
  const [px, py] = evPos(e);
  const hole = view.hole(px, py);
  const changed = !app.hover || app.hover[0] !== hole[0] || app.hover[1] !== hole[1];
  app.hover = hole;
  app.hoverCorner = view.corner(px, py);
  app.hoverPx = [px, py];

  if (mouse && mouse.type === 'pan') {
    view.ox = mouse.ox + px - mouse.px;
    view.oy = mouse.oy + py - mouse.py;
    redraw();
    return;
  }
  if (mouse && mouse.type === 'move') {
    const dx = hole[0] - mouse.start[0], dy = hole[1] - mouse.start[1];
    if (dx || dy || mouse.moved) {
      mouse.moved = true;
      app.draft = { type: 'move', comp: mouse.comp, pos: [mouse.comp.pos[0] + dx, mouse.comp.pos[1] + dy] };
    }
  }
  if (mouse && mouse.type === 'solder' && app.draft && changed) {
    const pts = app.draft.points;
    const last = pts[pts.length - 1];
    for (const p of holeLine(last, hole).slice(1)) pts.push(p);
  }
  if (app.draft && app.draft.type === 'place') app.draft.pos = hole;
  redraw();
});

cv.addEventListener('pointerup', e => {
  const m = mouse;
  mouse = null;
  if (!m) return;
  if (m.type === 'move' && m.moved && app.draft) {
    const pos = app.draft.pos, ref = m.comp.ref;
    app.draft = null;
    if (pos[0] !== m.comp.pos[0] || pos[1] !== m.comp.pos[1]) app.change(d => { d.components.find(c => c.ref === ref).pos = pos; });
    else redraw();
  }
  if (m.type === 'solder' && app.draft) {
    const dr = app.draft;
    app.draft = null;
    const pts = dr.points.filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
    app.change(d => d.wires.push({ layer: dr.layer, points: pts }));
  }
});

cv.addEventListener('pointerleave', () => { app.hover = null; app.hoverCorner = null; redraw(); });

cv.addEventListener('wheel', e => {
  e.preventDefault();
  const [px, py] = evPos(e);
  view.zoomAt(app.doc.view.zoom * Math.pow(1.0015, -e.deltaY), px, py);
  syncViewControls();
  redraw();
}, { passive: false });

// ------------------------------------------------------------ keyboard

window.addEventListener('keydown', e => {
  if (dlg.isOpen()) { if (e.key === 'Escape') dlg.closeTop(); return; }
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  const k = e.key.toLowerCase();
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl) {
    if (k === 'z' && !e.shiftKey) undo();
    else if (k === 'y' || (k === 'z' && e.shiftKey)) redo();
    else if (k === 's' && e.shiftKey) dlg.saveAs();
    else if (k === 's') dlg.save();
    else if (k === 'o') dlg.openFile();
    else if (k === 'n') dlg.newFile();
    else return;
    e.preventDefault();
    return;
  }
  if (e.key === ' ') { spaceDown = true; cv.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Escape') {
    closeMenus();
    if (app.draft) { app.draft = null; if (app.tool === 'place') setTool('select'); redraw(); }
    else if (app.tool !== 'select') setTool('select');
    else { app.sel = { ref: null, wire: -1 }; app.highlight = { nets: new Set(), anchors: [] }; app.refresh(); }
    return;
  }
  if (e.key === 'Enter') { finishRoute(); finishOutline(); return; }
  if (e.key === 'Backspace' && app.draft && (app.draft.type === 'route' || app.draft.type === 'outline')) {
    app.draft.points.pop();
    if (!app.draft.points.length) app.draft = null;
    redraw(); e.preventDefault(); return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteSelection(); e.preventDefault(); return; }
  if (e.key === 'F1') { dlg.help(); e.preventDefault(); return; }
  const map = { v: 'select', o: 'outline', 1: 'F1', 2: 'F2', 3: 'F3', 4: 'B1', 5: 'B2', 6: 'B3' };
  if (map[k]) { setTool(map[k]); return; }
  if (k === 'r') rotateSelection();
  else if (k === 'e') { const c = app.comp(app.sel.ref); if (c) dlg.editComponent(c); }
  else if (k === 'b') setFlip(!app.doc.view.flip);
  else if (k === 'f') { view.fit(); syncViewControls(); redraw(); }
});
window.addEventListener('keyup', e => {
  if (e.key === ' ') { spaceDown = false; cv.style.cursor = app.tool === 'select' ? 'default' : 'crosshair'; }
});
window.addEventListener('beforeunload', e => { if (app.dirty) { e.preventDefault(); e.returnValue = ''; } });

// ------------------------------------------------------------ menus

const MENUS = () => [
  { title: '檔案', items: [
    { label: '開新檔案…', key: 'Ctrl+N', run: dlg.newFile },
    { label: '開啟舊檔…', key: 'Ctrl+O', run: dlg.openFile },
    { sep: true },
    { label: '儲存', key: 'Ctrl+S', run: dlg.save },
    { label: '另存新檔…', key: 'Ctrl+Shift+S', run: dlg.saveAs },
  ] },
  { title: '編輯', items: [
    { label: '復原', key: 'Ctrl+Z', run: undo, enabled: () => app.history.undo.length > 0 },
    { label: '重作', key: 'Ctrl+Y', run: redo, enabled: () => app.history.redo.length > 0 },
    { sep: true },
    { label: '選取 / 移動', key: 'V', run: () => setTool('select'), check: () => app.tool === 'select' },
    { label: '佈線', sub: ['F2', 'F3', 'B2', 'B3'].map(id => ({
      label: LAYER[id].name, key: String(LAYERS.indexOf(LAYER[id]) + 1), run: () => setTool(id), check: () => app.tool === id, color: LAYER[id].color })) },
    { label: '放置焊錫', sub: ['F1', 'B1'].map(id => ({
      label: LAYER[id].name, key: String(LAYERS.indexOf(LAYER[id]) + 1), run: () => setTool(id), check: () => app.tool === id, color: LAYER[id].color })) },
    { label: '繪製邊框', key: 'O', run: () => setTool('outline'), check: () => app.tool === 'outline' },
    { label: '清除邊框', run: () => app.change(d => { d.outline = []; }), enabled: () => app.doc.outline.length > 0 },
    { sep: true },
    { label: '旋轉選取的元件', key: 'R', run: rotateSelection, enabled: () => !!app.sel.ref },
    { label: '刪除選取', key: 'Del', run: deleteSelection, enabled: () => !!app.sel.ref || app.sel.wire >= 0 },
    { sep: true },
    { label: '板子設定…', run: dlg.boardSettings },
  ] },
  { title: '工具', items: [
    { label: '匯入 KiCad 原理圖…', run: dlg.importSchematic },
    { label: '編輯元件…', key: 'E', run: () => { const c = app.comp(app.sel.ref); c ? dlg.editComponent(c) : dlg.pickComponent(); } },
    { label: '新增自訂元件…', run: dlg.newComponent },
    { sep: true },
    { label: '匯出板子 3D 檔…', run: dlg.export3d },
  ] },
  { title: '偏好設定', run: dlg.preferences },
  { title: '使用教學', run: dlg.help },
];

let openMenu = null;
function closeMenus() { document.querySelectorAll('.menu.open').forEach(m => m.classList.remove('open')); openMenu = null; }

function buildItems(items) {
  const dd = document.createElement('div');
  dd.className = 'dropdown';
  for (const it of items) {
    if (it.sep) { dd.appendChild(Object.assign(document.createElement('div'), { className: 'sep' })); continue; }
    const el = document.createElement('div');
    const enabled = !it.enabled || it.enabled();
    el.className = 'item' + (enabled ? '' : ' disabled') + (it.check && it.check() ? ' check' : '') + (it.sub ? ' sub' : '');
    el.innerHTML = `<span>${it.color ? `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:${it.color};margin-right:6px"></span>` : ''}${it.label}</span><span class="key">${it.sub ? '▸' : (it.key || '')}</span>`;
    if (it.sub) el.appendChild(buildItems(it.sub));
    else el.addEventListener('click', ev => { ev.stopPropagation(); if (!enabled) return; closeMenus(); it.run(); });
    dd.appendChild(el);
  }
  return dd;
}

function renderMenus() {
  const bar = $('#menus');
  const wasOpen = openMenu;
  bar.innerHTML = '';
  for (const m of MENUS()) {
    const el = document.createElement('div');
    el.className = 'menu';
    el.innerHTML = `<div class="title">${m.title}</div>`;
    if (m.items) el.appendChild(buildItems(m.items));
    el.querySelector('.title').addEventListener('click', ev => {
      ev.stopPropagation();
      if (m.run) { closeMenus(); m.run(); return; }
      const open = el.classList.contains('open');
      closeMenus();
      if (!open) { renderMenus(); bar.children[[...MENUS()].findIndex(x => x.title === m.title)].classList.add('open'); openMenu = m.title; }
    });
    el.querySelector('.title').addEventListener('mouseenter', () => {
      if (openMenu && openMenu !== m.title && m.items) { closeMenus(); renderMenus(); bar.children[MENUS().findIndex(x => x.title === m.title)].classList.add('open'); openMenu = m.title; }
    });
    bar.appendChild(el);
  }
  if (wasOpen) { /* keep closed after rebuild unless reopened explicitly */ }
}
document.addEventListener('click', closeMenus);

// ------------------------------------------------------------ left panel

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  app.leftTab = t.dataset.tab;
  renderLists();
}));

const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });

function compBadge(c) {
  if (!c.onBoard) return '<span class="badge no">不上板</span>';
  if (!c.placed) return '<span class="badge no">未放置</span>';
  const st = app.conn.comps.get(c.ref);
  const out = [];
  if (st.short) out.push('<span class="badge bad">短路</span>');
  if (st.clash) out.push('<span class="badge bad">腳位重疊</span>');
  if (st.outside) out.push('<span class="badge part">超出邊框</span>');
  if (st.total === 0) out.push('<span class="badge ok">無需連線</span>');
  else if (st.done === st.total) out.push('<span class="badge ok">連線完成</span>');
  else out.push(`<span class="badge part">連線 ${st.done}/${st.total}</span>`);
  return out.join(' ');
}

function renderLists() {
  if (!app.conn) return;
  const list = $('#list');
  const comps = app.doc.components.slice().sort((a, b) => natural(a.ref, b.ref));
  const onb = comps.filter(c => c.onBoard);
  const placed = onb.filter(c => c.placed).length;
  const doneC = onb.filter(c => { const s = app.conn.comps.get(c.ref); return c.placed && s.done === s.total && !s.short; }).length;
  const nets = [...app.conn.nets.values()].filter(n => n.total >= 2);
  const netsDone = nets.filter(n => n.done).length;
  const shorts = app.conn.shortNets.size;
  $('#summary').innerHTML =
    `元件 已放置 <b>${placed}/${onb.length}</b>　連線完成 <b>${doneC}/${onb.length}</b><br>` +
    `網路 完成 <b>${netsDone}/${nets.length}</b>` + (shorts ? `　<span class="bad">短路 ${shorts} 個網路</span>` : '') +
    (app.doc.components.length ? '' : '<br>工具 → 匯入 KiCad 原理圖 開始');

  list.innerHTML = '';
  if (app.leftTab === 'comps') {
    for (const c of comps) {
      const el = document.createElement('div');
      el.className = 'li' + (app.sel.ref === c.ref ? ' sel' : '') + (c.onBoard ? '' : ' off');
      el.title = [c.value, c.footprint, c.description].filter(Boolean).join('\n') + '\n\n單擊：選取／放置　雙擊：編輯元件';
      el.innerHTML = `<span class="dot ${c.placed && c.onBoard ? 'on' : ''}"></span><span class="ref">${c.ref}</span><span class="val">${c.value || ''}</span><span>${compBadge(c)}</span>`;
      el.addEventListener('click', () => {
        if (!c.placed && c.onBoard) { startPlace(c); renderLists(); return; }
        app.sel = { ref: c.ref, wire: -1 };
        highlightComp(c);
        if (c.placed) centerOn(c.pos);
        renderLists(); renderInfo(); redraw();
      });
      el.addEventListener('dblclick', () => dlg.editComponent(c));
      list.appendChild(el);
    }
  } else {
    const all = [...app.conn.nets.values()].sort((a, b) => (a.name.startsWith('unconnected') - b.name.startsWith('unconnected')) || natural(a.name, b.name));
    for (const n of all) {
      if (n.total < 2) continue;
      const el = document.createElement('div');
      el.className = 'li net' + (app.highlight.nets.has(n.name) && app.highlight.nets.size === 1 ? ' sel' : '');
      let b;
      if (app.conn.shortNets.has(n.name)) b = '<span class="badge bad">短路</span>';
      else if (n.done) b = '<span class="badge ok">完成</span>';
      else if (n.missing) b = `<span class="badge no">缺 ${n.missing} 腳未放</span>`;
      else b = `<span class="badge part">${n.groups.size} 段未接</span>`;
      el.innerHTML = `<span class="ref">${n.name}</span><span>${b}</span>`;
      el.title = app.doc.nets.find(x => x.name === n.name).nodes.map(x => `${x[0]}.${x[1]}${x[2] ? ' ' + x[2] : ''}`).join('\n');
      el.addEventListener('click', () => {
        app.sel = { ref: null, wire: -1 };
        app.highlight = { nets: new Set([n.name]), anchors: [] };
        renderLists(); renderInfo(); redraw();
      });
      list.appendChild(el);
    }
  }
}

function centerOn([c, r]) {
  const x = view.sx(c), y = view.sy(r);
  if (x > 40 && x < view.w - 40 && y > 40 && y < view.h - 40) return;
  view.ox += view.w / 2 - x;
  view.oy += view.h / 2 - y;
}

// ------------------------------------------------------------ right panel

function syncViewControls() {
  const v = app.doc.view;
  $('#zoom').value = v.zoom;
  $('#zoomval').textContent = Math.round(v.zoom * 100) + '%';
  $('#flipview').checked = v.flip;
  $('#ratsnest').checked = v.ratsnest;
  renderLayers();
}
app.syncViewControls = syncViewControls;

$('#zoom').addEventListener('input', e => {
  view.zoomAt(+e.target.value, view.w / 2, view.h / 2);
  $('#zoomval').textContent = Math.round(app.doc.view.zoom * 100) + '%';
  redraw();
});
function setFlip(on) {
  // keep the point at the centre of the screen where it is when mirroring
  const cx = view.wx(view.w / 2);
  app.doc.view.flip = on;
  view.ox += view.w / 2 - view.sx(cx);
  $('#flipview').checked = on;
  redraw();
}
$('#flipview').addEventListener('change', e => setFlip(e.target.checked));
$('#ratsnest').addEventListener('change', e => { app.doc.view.ratsnest = e.target.checked; redraw(); });
$('#fit').addEventListener('click', () => { view.fit(); syncViewControls(); redraw(); });

const LAYER_ROWS = () => [
  { id: 'board', name: '洞洞板', color: PAL.board },
  ...LAYERS.map(l => ({ id: l.id, name: l.name, color: l.color })),
  { id: 'comp', name: '元件範圍框', color: PAL.comp },
];

function renderLayers() {
  const box = $('#layers');
  box.innerHTML = '';
  for (const row of LAYER_ROWS()) {
    const el = document.createElement('div');
    const canActive = row.id !== 'board';
    const isActive = app.doc.view.active === row.id;
    el.className = 'layer' + (isActive ? ' active' : '');
    el.innerHTML = `<span class="sw" style="background:${row.color}"></span><span class="nm">${row.name}</span>` +
      (canActive ? `<label class="act" title="以這一層為主：點選時先選到這一層，並畫在最上面"><input type="radio" name="active-layer" ${isActive ? 'checked' : ''}>主</label>` : '<span></span>') +
      '<div class="seg"></div>';
    if (canActive) {
      el.querySelector('.act input').addEventListener('change', () => setActive(row.id));
      el.querySelector('.nm').addEventListener('click', () => setActive(row.id));
    }
    const seg = el.querySelector('.seg');
    for (const lv of VIS_LEVELS) {
      const b = document.createElement('button');
      b.textContent = lv.name;
      b.title = { solid: '實體', semi: '半透明', faint: '幾乎透明', hidden: '完全隱藏' }[lv.id];
      if (app.doc.view.vis[row.id] === lv.id) b.classList.add('on');
      b.addEventListener('click', () => { app.doc.view.vis[row.id] = lv.id; renderLayers(); redraw(); });
      seg.appendChild(b);
    }
    box.appendChild(el);
  }
}

// Toolbar next to the menus: undo/redo, drawing tools, actions on the selection.
const TOOLBAR = () => [
  { act: 'undo', icon: '↶', label: '復原', k: 'Ctrl+Z', run: undo, ok: app.history.undo.length > 0 },
  { act: 'redo', icon: '↷', label: '重作', k: 'Ctrl+Y', run: redo, ok: app.history.redo.length > 0 },
  { div: true },
  { t: 'select', label: '選取', k: 'V' },
  { t: 'outline', label: '邊框', k: 'O' },
  { div: true },
  { grp: '正面' },
  { t: 'F1', label: '焊錫', k: '1' }, { t: 'F2', label: '線 2', k: '2' }, { t: 'F3', label: '線 3', k: '3' },
  { grp: '背面' },
  { t: 'B1', label: '焊錫', k: '4' }, { t: 'B2', label: '線 2', k: '5' }, { t: 'B3', label: '線 3', k: '6' },
  { div: true },
  { act: 'rotate', label: '旋轉', k: 'R', run: rotateSelection, ok: !!app.sel.ref || (app.draft && app.draft.type === 'place') },
  { act: 'delete', label: '刪除', k: 'Del', run: deleteSelection, ok: !!app.sel.ref || app.sel.wire >= 0 },
  { act: 'edit', label: '編輯元件', k: 'E', run: () => { const c = app.comp(app.sel.ref); c ? dlg.editComponent(c) : dlg.pickComponent(); }, ok: true },
  { act: 'clear', label: '清除邊框', k: '', run: () => app.change(d => { d.outline = []; }), ok: app.doc.outline.length > 0 },
];

function renderTools() {
  const box = $('#toolbar');
  const scroll = box.scrollLeft;
  box.innerHTML = '';
  for (const b of TOOLBAR()) {
    if (b.div) { box.appendChild(Object.assign(document.createElement('span'), { className: 'div' })); continue; }
    if (b.grp) { box.appendChild(Object.assign(document.createElement('span'), { className: 'grp', textContent: b.grp })); continue; }
    const el = document.createElement('button');
    if (b.t) {
      if (app.tool === b.t) el.classList.add('on');
      const L = LAYER[b.t];
      el.innerHTML = (L ? `<span class="sw" style="background:${L.color}"></span>` : '') + b.label;
      el.title = `${TOOL_NAMES[b.t]}（${b.k}）`;
      el.dataset.tool = b.t;
      el.addEventListener('click', () => setTool(b.t));
    } else {
      el.disabled = !b.ok;
      el.innerHTML = (b.icon ? `<span class="ico">${b.icon}</span>` : '') + b.label;
      el.title = b.label + (b.k ? `（${b.k}）` : '');
      el.dataset.act = b.act;
      el.addEventListener('click', b.run);
    }
    box.appendChild(el);
  }
  box.scrollLeft = scroll;
}

function renderInfo() {
  const box = $('#info');
  const c = app.comp(app.sel.ref);
  const lines = [];
  if (c) {
    const st = app.conn.comps.get(c.ref) || {};
    lines.push(`<b>${c.ref}</b>  ${c.value || ''}`);
    if (c.footprint) lines.push(c.footprint);
    lines.push(`${c.pins.length} 腳　${c.back ? '背面安裝（鏡像）' : '正面安裝'}　轉 ${c.rot * 90}°`);
    if (c.placed) lines.push(`位置 (${c.pos[0]}, ${c.pos[1]})`);
    if (st.total) lines.push(`網路完成 ${st.done}/${st.total}`);
    if (st.short) lines.push('<span class="bad">有短路</span>');
  } else if (app.sel.wire >= 0) {
    const w = app.doc.wires[app.sel.wire];
    lines.push(`<b>${LAYER[w.layer].name}</b>`);
    lines.push(`${w.points.length} 個點　按 Del 刪除`);
  }
  if (app.highlight.nets.size === 1) lines.push(`網路：<b>${[...app.highlight.nets][0]}</b>`);
  if (!lines.length) lines.push('<span class="hint">點元件會亮起它所有的網路；點腳位只亮那一條。</span>');
  box.innerHTML = lines.join('\n');
}

function renderHud() {
  const act = app.doc.view.active;
  const parts = [TOOL_NAMES[app.tool] || app.tool, '主：' + (LAYER[act] ? LAYER[act].name : '元件')];
  if (app.hover) {
    parts.push(`(${app.hover[0]}, ${app.hover[1]})`);
    const pin = app.conn && app.conn.pins.find(p => p.c === app.hover[0] && p.r === app.hover[1]);
    if (pin) parts.push(`${pin.ref}.${pin.num}${pin.name ? ' ' + pin.name : ''}　網路 ${pin.net ?? '—'}`);
  }
  if (app.draft && app.draft.type === 'route') parts.push('點同一點／右鍵／Enter 結束，Esc 取消，Backspace 退一點');
  if (app.draft && app.draft.type === 'outline') parts.push('只能直角；點回起點／右鍵／Enter 閉合');
  if (app.draft && app.draft.type === 'place') parts.push('左鍵放下，R 或右鍵旋轉，Esc 取消');
  if (app.tool === 'F1' || app.tool === 'B1') parts.push('按住拖曳拉焊錫，單點 = 填滿一個焊盤');
  $('#hud').textContent = parts.join('　');
}

function renderTitle() {
  const name = app.path ? app.path.split('/').pop() : '未命名';
  $('#docname').innerHTML = (app.dirty ? '<span class="dirty">● </span>' : '') + (app.path ? name : '未命名（尚未儲存）');
  $('#docname').title = app.path || '';
  document.title = (app.dirty ? '● ' : '') + name + ' — 洞洞板編輯器';
}

// ------------------------------------------------------------ boot

// Re-apply theme, font size and colours, then redraw everything that shows them.
app.applyPrefs = () => {
  applyPrefs();
  renderMenus();
  renderLayers();
  app.refresh();
};

loadPrefs();
new ResizeObserver(() => { view.resize(); redraw(); }).observe($('#work'));
view.resize();
renderMenus();

(function boot() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(AUTOSAVE) || 'null'); } catch (e) { /* ignore */ }
  if (saved && saved.doc) {
    try {
      loadDoc(saved.doc, saved.path, saved.dirty);
      if (saved.dirty) toast('已還原上次關閉前未儲存的內容');
      return;
    } catch (e) { console.warn(e); }
  }
  loadDoc(newDoc(), null);
  view.fit();
  redraw();
})();

export { pinHoles, serialize, renderMenus };
