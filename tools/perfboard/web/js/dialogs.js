// Modal dialogs: files, import, component editor, 3D export, board settings, help.
import { app } from './main.js';
import { newDoc, serialize, xform } from './doc.js';
import { markdown } from './md.js';
import { prefs, savePrefs, COLOR_ROWS, THEME_NAMES, FONT_MIN, FONT_MAX, color, defaultColor } from './prefs.js';

const PITCH = 2.54;
const stack = [];

export const isOpen = () => stack.length > 0;
export function closeTop() { const m = stack.pop(); if (m) { if (m.onCancel) m.onCancel(); m.remove(); } }

function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function modal(title, bodyHtml, buttons = []) {
  const ov = h(`<div class="overlay"><div class="modal"><h2>${title}</h2><div class="body"></div><div class="foot"></div></div></div>`);
  const body = ov.querySelector('.body');
  if (typeof bodyHtml === 'string') body.innerHTML = bodyHtml; else body.appendChild(bodyHtml);
  const foot = ov.querySelector('.foot');
  for (const b of buttons) {
    const el = h(`<button class="${b.primary ? 'primary' : ''}">${b.label}</button>`);
    el.addEventListener('click', async () => {
      if (!b.run) return closeTop();
      el.disabled = true;
      try { if ((await b.run(body)) !== false) close(); } finally { el.disabled = false; }
    });
    foot.appendChild(el);
  }
  if (!buttons.length) foot.remove();
  ov.addEventListener('mousedown', e => { if (e.target === ov) { if (ov.onCancel) ov.onCancel(); close(); } });
  document.getElementById('modal-root').appendChild(ov);
  stack.push(ov);
  function close() { const i = stack.indexOf(ov); if (i >= 0) stack.splice(i, 1); ov.remove(); }
  ov.close = close;
  return ov;
}

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  let j;
  try { j = await r.json(); } catch (e) { throw new Error('伺服器沒有回應（serve.py 有在跑嗎？）'); }
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}

function confirmDiscard() {
  return !app.dirty || confirm('目前的修改還沒儲存，確定要放棄嗎？');
}

function fileList(files, onPick, onDouble) {
  const box = h('<div class="filelist"></div>');
  if (!files.length) box.innerHTML = '<div class="hint">（沒有檔案）</div>';
  for (const f of files) {
    const el = h(`<div>${esc(f)}</div>`);
    el.addEventListener('click', () => { box.querySelectorAll('.sel').forEach(x => x.classList.remove('sel')); el.classList.add('sel'); onPick(f); });
    if (onDouble) el.addEventListener('dblclick', () => onDouble(f));
    box.appendChild(el);
  }
  return box;
}

// ------------------------------------------------------------ files

export function newFile() {
  if (!confirmDiscard()) return;
  const m = modal('開新檔案', `
    <div class="form">
      <span>洞洞板格數（寬）</span><input id="nf-c" type="number" value="50" min="5" max="300">
      <span>洞洞板格數（高）</span><input id="nf-r" type="number" value="36" min="5" max="300">
      <span></span><span class="hint">這是工作區的大小，實際板子的形狀之後用「繪製邊框」畫。間距固定 2.54 mm。</span>
    </div>`, [
    { label: '取消' },
    { label: '建立', primary: true, run: b => {
      const d = newDoc(+b.querySelector('#nf-c').value || 50, +b.querySelector('#nf-r').value || 36);
      // keep the imported schematic data if there was any? No: a new file is empty.
      app.loadDoc(d, null);
      app.view.fit(); app.syncViewControls(); app.redraw();
    } },
  ]);
  m.querySelector('#nf-c').focus();
}

export async function openFile() {
  if (!confirmDiscard()) return;
  let files = [];
  try { files = (await api('/api/files?ext=.perfboard.json')).files; } catch (e) { app.toast(e.message, true); }
  let picked = null;
  const body = h(`<div><div class="hint">專案裡的 .perfboard.json：</div></div>`);
  const doOpen = async path => {
    try {
      const j = await api('/api/load?path=' + encodeURIComponent(path));
      app.loadDoc(JSON.parse(j.text), j.path);
      app.toast('已開啟 ' + j.path);
      return true;
    } catch (e) { app.toast('開啟失敗：' + e.message, true); return false; }
  };
  const m = modal('開啟舊檔', body, [
    { label: '從電腦選檔…', run: () => { pickLocal(); return false; } },
    { label: '取消' },
    { label: '開啟', primary: true, run: async () => picked ? await doOpen(picked) : false },
  ]);
  body.appendChild(fileList(files, f => (picked = f), async f => { if (await doOpen(f)) m.close(); }));
  function pickLocal() {
    const inp = h('<input type="file" accept=".json">');
    inp.addEventListener('change', async () => {
      const f = inp.files[0];
      if (!f) return;
      try {
        app.loadDoc(JSON.parse(await f.text()), null, true);
        app.toast('已開啟 ' + f.name + '（不在專案內，請用「另存新檔」存回專案）');
        m.close();
      } catch (e) { app.toast('開啟失敗：' + e.message, true); }
    });
    inp.click();
  }
}

export async function save() {
  if (!app.path) return saveAs();
  return writeTo(app.path);
}

async function writeTo(path) {
  try {
    app.doc.view.pan = [app.view.ox, app.view.oy];
    const j = await api('/api/save', { path, text: serialize(app.doc) });
    app.path = j.path;
    app.dirty = false;
    app.refresh();
    app.autosave();
    app.toast('已儲存 ' + j.path);
    return true;
  } catch (e) { app.toast('儲存失敗：' + e.message, true); return false; }
}

export async function saveAs() {
  let files = [];
  try { files = (await api('/api/files?ext=.perfboard.json')).files; } catch (e) { /* offline */ }
  const def = app.path || 'hardware/electronics/perfboard/avionics.perfboard.json';
  const body = h(`<div>
    <div class="form"><span>儲存到</span><input id="sa-p" type="text" style="width:440px" value="${esc(def)}"></div>
    <div class="hint" style="margin-top:6px">路徑相對於專案根目錄，副檔名 .perfboard.json。點下面的檔案可以覆蓋它。</div>
  </div>`);
  const inp = body.querySelector('#sa-p');
  body.appendChild(fileList(files, f => (inp.value = f)));
  modal('另存新檔', body, [
    { label: '取消' },
    { label: '儲存', primary: true, run: async () => {
      let p = inp.value.trim().replace(/\\/g, '/');
      if (!p.endsWith('.perfboard.json')) p = p.replace(/\.json$/, '') + '.perfboard.json';
      if (p !== app.path && files.includes(p) && !confirm(p + ' 已存在，要覆蓋嗎？')) return false;
      return writeTo(p);
    } },
  ]);
  inp.focus();
  inp.setSelectionRange(inp.value.lastIndexOf('/') + 1, inp.value.length - '.perfboard.json'.length);
}

export function boardSettings() {
  const b = app.doc.board;
  modal('板子設定', `
    <div class="form">
      <span>工作區寬（格）</span><input id="bs-c" type="number" value="${b.cols}" min="5" max="300">
      <span>工作區高（格）</span><input id="bs-r" type="number" value="${b.rows}" min="5" max="300">
      <span>雙面鍍通孔</span><label><input id="bs-p" type="checkbox" ${b.plated ? 'checked' : ''}> 正面和背面的焊盤在同一個孔是相通的</label>
      <span></span><span class="hint">不勾：單面板／孔沒有鍍銅，正面和背面只有插了元件腳的孔才相通。</span>
      <span>板厚（mm）</span><input id="bs-t" type="number" value="${b.thickness_mm ?? 1.6}" min="0.2" max="5" step="0.1">
      <span></span><span class="hint">只影響匯出的 3D 檔。</span>
    </div>`, [
    { label: '取消' },
    { label: '確定', primary: true, run: body => {
      const cols = +body.querySelector('#bs-c').value, rows = +body.querySelector('#bs-r').value, plated = body.querySelector('#bs-p').checked;
      const t = +body.querySelector('#bs-t').value;
      if (!(t >= 0.2 && t <= 5)) { app.toast('板厚要在 0.2 到 5 mm 之間', true); return false; }
      app.change(d => { d.board.cols = cols; d.board.rows = rows; d.board.plated = plated; d.board.thickness_mm = t; });
    } },
  ]);
}

// ------------------------------------------------------------ import

export async function importSchematic() {
  let files = [];
  try { files = (await api('/api/files?ext=.kicad_sch')).files; } catch (e) { app.toast(e.message, true); return; }
  let picked = app.doc.source.schematic || files.find(f => /avionics\.kicad_sch$/.test(f)) || files[0];
  const body = h(`<div>
    <div class="hint">選擇原理圖（用 kicad-cli 匯出 netlist）。已經放好的元件會保留位置和你改過的腳位。</div>
  </div>`);
  const list = fileList(files, f => (picked = f));
  body.appendChild(list);
  [...list.children].forEach(el => { if (el.textContent === picked) el.classList.add('sel'); });
  const log = h('<pre class="log" style="display:none"></pre>');
  body.appendChild(log);
  modal('匯入 KiCad 原理圖', body, [
    { label: '關閉' },
    { label: '匯入', primary: true, run: async () => {
      if (!picked) return false;
      log.style.display = 'block';
      log.textContent = '執行 kicad-cli …';
      try {
        const data = await api('/api/import', { schematic: picked });
        log.textContent = mergeImport(data).join('\n');
      } catch (e) { log.textContent = '失敗：' + e.message; }
      return false;
    } },
  ]);
}

function pinNames(data) {
  const m = new Map();
  for (const n of data.nets) for (const [ref, pin, fn] of n.nodes) if (fn) m.set(ref + '\0' + pin, fn);
  return m;
}

function pinsFromFootprint(fp, ref, names, report) {
  const seen = new Set();
  const pins = [];
  let off = 0;
  for (const p of fp.pads) {
    if (seen.has(p.num)) continue;
    seen.add(p.num);
    const gx = p.x / PITCH, gy = p.y / PITCH;
    const at = [Math.round(gx), Math.round(gy)];
    if (Math.abs(gx - at[0]) > 0.15 || Math.abs(gy - at[1]) > 0.15) off++;
    pins.push({ num: p.num, name: names.get(ref + '\0' + p.num) || '', at });
  }
  if (off && report) report.push(`  ⚠ ${ref}：${off} 個腳位不在 2.54 mm 格點上，已取最近的孔，請到「編輯元件」確認`);
  return pins;
}

function compFromImport(nc, names, report) {
  const c = {
    ref: nc.ref, value: nc.value, footprint: nc.footprint, description: nc.description,
    onBoard: !!nc.footprint && !nc.exclude, placed: false, pos: [0, 0], rot: 0, back: false,
    pins: [], body: null, model: null, fpModel: '',
  };
  if (nc.fp && nc.fp.pads.length) {
    c.pins = pinsFromFootprint(nc.fp, nc.ref, names, report);
    if (nc.fp.body) c.body = nc.fp.body.map(v => Math.round(v / PITCH * 100) / 100);
    c.fpModel = (nc.fp.models[0] || {}).file || '';
  } else {
    c.pins = nc.pins.map((num, i) => ({ num, name: names.get(nc.ref + '\0' + num) || '', at: [i, 0] }));
    if (nc.footprint) report.push(`  ⚠ ${nc.ref}：找不到封裝 ${nc.footprint}，腳位先排成一排`);
  }
  return c;
}

function mergeImport(data) {
  const report = [`原理圖：${data.schematic}`, `元件 ${data.components.length} 個，網路 ${data.nets.length} 個`];
  const names = pinNames(data);
  const added = [], changed = [], removed = [], orphan = [];
  app.change(d => {
    const byRef = new Map(d.components.map(c => [c.ref, c]));
    const incoming = new Set();
    for (const nc of data.components) {
      incoming.add(nc.ref);
      const fresh = compFromImport(nc, names, report);
      const old = byRef.get(nc.ref);
      if (!old) { d.components.push(fresh); added.push(nc.ref); continue; }
      old.value = nc.value; old.description = nc.description;
      old.fpModel = fresh.fpModel;
      old.orphan = false;
      if (old.footprint !== nc.footprint) {
        old.footprint = nc.footprint; old.pins = fresh.pins; old.body = fresh.body;
        changed.push(nc.ref + '（封裝改了，腳位已重新載入）');
      } else {
        for (const p of old.pins) p.name = names.get(nc.ref + '\0' + p.num) || p.name || '';
        const have = new Set(old.pins.map(p => p.num));
        const miss = nc.pins.filter(p => !have.has(p));
        if (miss.length) changed.push(`${nc.ref}（原理圖有、這裡沒有的腳：${miss.join(', ')}）`);
      }
    }
    d.components = d.components.filter(c => {
      if (incoming.has(c.ref) || c.custom) return true;
      if (c.placed) { c.orphan = true; orphan.push(c.ref); return true; }
      removed.push(c.ref);
      return false;
    });
    d.nets = data.nets.map(n => ({ name: n.name, nodes: n.nodes }));
    d.source.schematic = data.schematic;
  });
  if (added.length) report.push('新增：' + added.join(' '));
  if (changed.length) report.push('變更：\n  ' + changed.join('\n  '));
  if (removed.length) report.push('原理圖已刪除（未放置，已移除）：' + removed.join(' '));
  if (orphan.length) report.push('⚠ 原理圖已刪除但已放在板上（保留，請自行處理）：' + orphan.join(' '));
  const off = data.components.filter(c => !c.footprint || c.exclude).map(c => c.ref);
  if (off.length) report.push('沒有封裝／不上板：' + off.join(' '));
  report.push('', '完成。點左邊元件表裡「未放置」的元件就可以放到板子上。');
  return report;
}

// ------------------------------------------------------------ component editor

export function pickComponent() {
  const comps = app.doc.components.slice().sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
  if (!comps.length) { app.toast('還沒有元件：先匯入原理圖或新增自訂元件', true); return; }
  let picked = null;
  const body = h('<div></div>');
  const m = modal('編輯哪個元件？', body, [
    { label: '取消' },
    { label: '編輯', primary: true, run: () => { if (!picked) return false; editComponent(app.comp(picked)); } },
  ]);
  body.appendChild(fileList(comps.map(c => c.ref + '  ' + (c.value || '')), f => (picked = f.split('  ')[0]),
    f => { m.close(); editComponent(app.comp(f.split('  ')[0])); }));
}

export function newComponent() {
  let n = 1;
  while (app.comp('X' + n)) n++;
  editComponent({
    ref: 'X' + n, value: '', footprint: '', description: '', onBoard: true, placed: false, pos: [0, 0], rot: 0,
    back: false, pins: [{ num: '1', name: '', at: [0, 0] }, { num: '2', name: '', at: [1, 0] }], body: null, model: null, custom: true,
  }, true);
}

export function editComponent(orig, isNew = false) {
  const c = JSON.parse(JSON.stringify(orig));
  if (!c.model) c.model = { file: '', offset: [0, 0, 0], rotate: [0, 0, 0], scale: [1, 1, 1] };
  let selPin = 0;
  const netOf = new Map();
  const schPins = new Set();
  for (const n of app.doc.nets) for (const [ref, pin] of n.nodes) if (ref === orig.ref) { netOf.set(pin, n.name); schPins.add(pin); }
  const refs = [...new Set(app.doc.nets.flatMap(n => n.nodes.map(x => x[0])))].sort();

  const body = h(`<div class="ce">
    <div>
      <div class="form">
        <span>編號 Ref</span><span><input id="ce-ref" type="text" list="ce-refs" value="${esc(c.ref)}" style="width:90px"> <span class="hint">對應原理圖的編號</span></span>
        <span>數值</span><input id="ce-val" type="text" value="${esc(c.value)}">
        <span>封裝</span><span><input id="ce-fp" type="text" value="${esc(c.footprint)}" style="width:230px"> <button id="ce-load">從封裝載入腳位</button></span>
        <span></span><label><input id="ce-on" type="checkbox" ${c.onBoard ? 'checked' : ''}> 放在板子上</label>
        <span></span><label><input id="ce-back" type="checkbox" ${c.back ? 'checked' : ''}> 背面安裝（洞洞板只有通孔，所以只是腳位左右鏡像）</label>
      </div>
      <datalist id="ce-refs">${refs.map(r => `<option value="${esc(r)}">`).join('')}</datalist>
      <fieldset><legend>腳位（格數，相對元件原點；點右邊的格子改選取腳位的位置）</legend>
        <div class="pins"><table><thead><tr><th>腳號</th><th>名稱</th><th>x</th><th>y</th><th>網路</th><th></th></tr></thead><tbody id="ce-pins"></tbody></table></div>
        <button id="ce-add" style="margin-top:4px">＋ 新增腳位</button>
        <div id="ce-check" class="hint" style="margin-top:4px"></div>
      </fieldset>
      <fieldset><legend>3D 模型</legend>
        <div class="form xyz">
          <span>檔案</span><input id="ce-mf" type="text" style="width:260px" value="${esc(c.model.file)}" placeholder="留空 = 用封裝內建的模型">
          <span></span><span class="hint">${c.fpModel ? '封裝內建：' + esc(c.fpModel) : '這個元件沒有封裝內建的模型'}<br>可以用 \${KIPRJMOD}/3dmodels/xxx.step 或相對專案根目錄的路徑</span>
          <span>位移 mm</span><span>${['x', 'y', 'z'].map((a, i) => `<input type="number" step="0.1" data-k="offset" data-i="${i}" value="${c.model.offset[i]}">`).join(' ')}</span>
          <span>旋轉 °</span><span>${['x', 'y', 'z'].map((a, i) => `<input type="number" step="90" data-k="rotate" data-i="${i}" value="${c.model.rotate[i]}">`).join(' ')}</span>
          <span>縮放</span><span>${['x', 'y', 'z'].map((a, i) => `<input type="number" step="0.1" data-k="scale" data-i="${i}" value="${c.model.scale[i]}">`).join(' ')}</span>
        </div>
      </fieldset>
    </div>
    <div>
      <canvas id="ce-cv" width="340" height="340"></canvas>
      <div class="hint">■ = 1 號腳，黃色 = 選取中的腳。點格子把它移過去，然後自動跳到下一隻腳。<br>預覽是從正面看、未旋轉；背面安裝的鏡像在板子上才套用。</div>
      <div class="form" style="margin-top:6px">
        <span>範圍（格）</span><span class="xyz">
          <input id="ce-b0" type="number" step="0.5" value="${c.body ? c.body[0] : ''}">
          <input id="ce-b1" type="number" step="0.5" value="${c.body ? c.body[1] : ''}">
          <input id="ce-b2" type="number" step="0.5" value="${c.body ? c.body[2] : ''}">
          <input id="ce-b3" type="number" step="0.5" value="${c.body ? c.body[3] : ''}"></span>
        <span></span><span class="hint">左 上 右 下；全部留空 = 依腳位自動</span>
      </div>
    </div>
  </div>`);
  const $ = s => body.querySelector(s);
  const tbody = $('#ce-pins');
  const cvs = $('#ce-cv');

  function renderPins() {
    tbody.innerHTML = '';
    c.pins.forEach((p, i) => {
      const tr = h(`<tr class="${i === selPin ? 'sel' : ''}"><td><input type="text" value="${esc(p.num)}" data-f="num"></td>
        <td><input type="text" value="${esc(p.name)}" data-f="name"></td>
        <td><input type="number" value="${p.at[0]}" data-f="x"></td><td><input type="number" value="${p.at[1]}" data-f="y"></td>
        <td class="hint net" title="${esc(netOf.get(p.num) || '')}">${esc(netOf.get(p.num) || '')}</td><td><button title="刪除">✕</button></td></tr>`);
      tr.addEventListener('click', () => { if (selPin !== i) { selPin = i; renderPins(); } });
      tr.querySelectorAll('input').forEach(inp => inp.addEventListener('change', () => {
        const f = inp.dataset.f;
        if (f === 'num') p.num = inp.value.trim();
        else if (f === 'name') p.name = inp.value;
        else if (f === 'x') p.at[0] = Math.round(+inp.value);
        else p.at[1] = Math.round(+inp.value);
        renderPins();
      }));
      tr.querySelector('button').addEventListener('click', ev => { ev.stopPropagation(); c.pins.splice(i, 1); selPin = Math.min(selPin, c.pins.length - 1); renderPins(); });
      tbody.appendChild(tr);
    });
    // compare with the schematic
    const mine = new Set(c.pins.map(p => p.num));
    const dup = c.pins.map(p => p.num).filter((n, i, a) => a.indexOf(n) !== i);
    const missing = [...schPins].filter(p => !mine.has(p));
    const extra = c.pins.map(p => p.num).filter(p => schPins.size && !schPins.has(p));
    const msg = [];
    if (missing.length) msg.push(`<span class="warn">原理圖有、這裡沒有：${missing.map(esc).join(', ')}</span>`);
    if (extra.length) msg.push(`原理圖沒有的腳（不會連到網路）：${extra.map(esc).join(', ')}`);
    if (dup.length) msg.push(`<span class="bad">腳號重複：${dup.map(esc).join(', ')}</span>`);
    if (!msg.length && schPins.size) msg.push('<span style="color:var(--ok)">腳號和原理圖一致</span>');
    $('#ce-check').innerHTML = msg.join('<br>');
    drawPreview();
  }

  let grid = { s: 20, ox: 0, oy: 0 };
  function drawPreview() {
    const ctx = cvs.getContext('2d');
    const W = cvs.width, H = cvs.height;
    const xs = c.pins.map(p => p.at[0]).concat([0]), ys = c.pins.map(p => p.at[1]).concat([0]);
    const b = readBody();
    if (b) { xs.push(b[0], b[2]); ys.push(b[1], b[3]); }
    const minx = Math.floor(Math.min(...xs)) - 2, maxx = Math.ceil(Math.max(...xs)) + 2;
    const miny = Math.floor(Math.min(...ys)) - 2, maxy = Math.ceil(Math.max(...ys)) + 2;
    const s = Math.max(6, Math.min(28, Math.floor(Math.min(W / (maxx - minx + 1), H / (maxy - miny + 1)))));
    grid = { s, ox: (W - (maxx - minx) * s) / 2 - minx * s, oy: (H - (maxy - miny) * s) / 2 - miny * s, minx, maxx, miny, maxy };
    ctx.fillStyle = '#111318'; ctx.fillRect(0, 0, W, H);
    for (let y = miny; y <= maxy; y++) for (let x = minx; x <= maxx; x++) {
      ctx.fillStyle = x === 0 && y === 0 ? '#556' : '#3a3f4a';
      ctx.beginPath(); ctx.arc(grid.ox + x * s, grid.oy + y * s, s * 0.28, 0, 7); ctx.fill();
    }
    const bb = b || (c.pins.length ? [Math.min(...c.pins.map(p => p.at[0])) - 0.6, Math.min(...c.pins.map(p => p.at[1])) - 0.6, Math.max(...c.pins.map(p => p.at[0])) + 0.6, Math.max(...c.pins.map(p => p.at[1])) + 0.6] : null);
    if (bb) {
      ctx.strokeStyle = '#d0d4dc'; ctx.setLineDash(b ? [] : [4, 3]);
      ctx.strokeRect(grid.ox + bb[0] * s, grid.oy + bb[1] * s, (bb[2] - bb[0]) * s, (bb[3] - bb[1]) * s);
      ctx.setLineDash([]);
    }
    c.pins.forEach((p, i) => {
      const x = grid.ox + p.at[0] * s, y = grid.oy + p.at[1] * s, r = s * 0.34;
      ctx.fillStyle = i === selPin ? '#ffe066' : '#e3c07a';
      ctx.beginPath();
      if (p.num === '1') ctx.rect(x - r, y - r, 2 * r, 2 * r); else ctx.arc(x, y, r, 0, 7);
      ctx.fill();
      if (s >= 14) { ctx.fillStyle = '#111'; ctx.font = `${Math.round(s * 0.42)}px sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(p.num, x, y); }
    });
  }
  cvs.addEventListener('click', e => {
    if (!c.pins.length) return;
    const r = cvs.getBoundingClientRect();
    const x = Math.round((e.clientX - r.left - grid.ox) / grid.s), y = Math.round((e.clientY - r.top - grid.oy) / grid.s);
    c.pins[selPin].at = [x, y];
    selPin = (selPin + 1) % c.pins.length;   // next pin, for quick entry
    renderPins();
  });

  function readBody() {
    const v = [0, 1, 2, 3].map(i => $('#ce-b' + i).value);
    if (v.every(x => x === '')) return null;
    return v.map(x => +x || 0);
  }
  [0, 1, 2, 3].forEach(i => $('#ce-b' + i).addEventListener('input', drawPreview));

  $('#ce-add').addEventListener('click', () => {
    const nums = c.pins.map(p => +p.num).filter(n => !isNaN(n));
    const last = c.pins[c.pins.length - 1];
    c.pins.push({ num: String((nums.length ? Math.max(...nums) : 0) + 1), name: '', at: last ? [last.at[0] + 1, last.at[1]] : [0, 0] });
    selPin = c.pins.length - 1;
    renderPins();
  });

  $('#ce-load').addEventListener('click', async () => {
    const lib = $('#ce-fp').value.trim();
    try {
      const fp = await api('/api/footprint', { lib_id: lib, schematic: app.doc.source.schematic });
      const names = new Map(c.pins.map(p => [orig.ref + '\0' + p.num, p.name]));
      for (const n of app.doc.nets) for (const [ref, pin, fn] of n.nodes) if (ref === orig.ref && fn) names.set(ref + '\0' + pin, fn);
      const report = [];
      c.pins = pinsFromFootprint(fp, orig.ref, names, report);
      if (fp.body) [0, 1, 2, 3].forEach(i => ($('#ce-b' + i).value = Math.round(fp.body[i] / PITCH * 100) / 100));
      c.fpModel = (fp.models[0] || {}).file || '';
      selPin = 0;
      renderPins();
      app.toast(`從 ${fp.name} 載入 ${c.pins.length} 個腳位` + (report.length ? '；' + report.join(' ').trim() : ''));
    } catch (e) { app.toast(e.message, true); }
  });

  const buttons = [
    { label: '取消' },
    { label: '儲存', primary: true, run: () => {
      const ref = $('#ce-ref').value.trim();
      if (!ref) { app.toast('編號不能空白', true); return false; }
      if (ref !== orig.ref && app.comp(ref)) { app.toast('已經有 ' + ref + ' 了', true); return false; }
      const nums = c.pins.map(p => p.num);
      if (nums.some((n, i) => nums.indexOf(n) !== i)) { app.toast('腳號重複', true); return false; }
      c.ref = ref;
      c.value = $('#ce-val').value;
      c.footprint = $('#ce-fp').value.trim();
      c.onBoard = $('#ce-on').checked;
      c.back = $('#ce-back').checked;
      c.body = readBody();
      body.querySelectorAll('.xyz input[data-k]').forEach(inp => { c.model[inp.dataset.k][+inp.dataset.i] = +inp.value; });
      c.model.file = $('#ce-mf').value.trim();
      const m = c.model;
      if (!m.file && m.offset.every(v => !v) && m.rotate.every(v => !v) && m.scale.every(v => v === 1)) c.model = null;
      if (!c.onBoard) c.placed = false;
      app.change(d => {
        if (isNew) { d.components.push(c); return; }
        const i = d.components.findIndex(x => x.ref === orig.ref);
        d.components[i] = c;
      });
      app.sel.ref = c.ref;
      app.refresh();
      if (isNew) app.startPlace(app.comp(c.ref));
    } },
  ];
  if (!isNew) buttons.unshift({ label: '刪除元件', run: () => {
    if (!confirm(`從這份洞洞板刪除 ${orig.ref}？（重新匯入原理圖時會再出現）`)) return false;
    app.change(d => { d.components = d.components.filter(x => x.ref !== orig.ref); });
  } });
  modal((isNew ? '新增元件 ' : '編輯元件 ') + esc(orig.ref), body, buttons);
  renderPins();
}

// ------------------------------------------------------------ 3D export

export function export3d() {
  const base = app.path ? app.path.split('/').pop().replace('.perfboard.json', '') : 'perfboard';
  // the kept .kicad_pcb goes into the KiCad project folder, next to the schematic
  const sch = app.doc.source.schematic;
  const pcbDefault = (sch ? sch.slice(0, sch.lastIndexOf('/') + 1) : 'hardware/electronics/kicad/') + `perfboard_${base}.kicad_pcb`;
  const body = h(`<div>
    <div class="form">
      <span>格式</span><select id="ex-f"><option value="step">STEP（.step，給 SolidWorks）</option><option value="glb">GLB（.glb）</option><option value="stl">STL（.stl）</option><option value="vrml">VRML（.wrl）</option></select>
      <span>輸出到</span><input id="ex-p" type="text" style="width:420px" value="hardware/electronics/exports/${esc(base)}.step">
      <span></span><label><input id="ex-h" type="checkbox" checked> 畫出洞洞板上的每個孔（孔很多時會比較慢）</label>
      <span></span><label><input id="ex-k" type="checkbox"> 同時保留產生的 .kicad_pcb（可以用 KiCad 打開檢查）</label>
      <span>板子存到</span><input id="ex-kp" type="text" style="width:420px" value="${esc(pcbDefault)}" disabled>
    </div>
    <div class="hint" style="margin-top:6px">做法：把目前的佈局轉成一塊暫時的 KiCad 板子（元件用原本的封裝和 3D 模型，線和焊錫變成銅箔），再用 kicad-cli 匯出。</div>
    <pre class="log" style="display:none"></pre>
  </div>`);
  const $ = s => body.querySelector(s);
  $('#ex-f').addEventListener('change', () => {
    const ext = { step: '.step', glb: '.glb', stl: '.stl', vrml: '.wrl' }[$('#ex-f').value];
    $('#ex-p').value = $('#ex-p').value.replace(/\.[a-z]+$/, ext);
  });
  $('#ex-k').addEventListener('change', () => { $('#ex-kp').disabled = !$('#ex-k').checked; });
  const log = body.querySelector('pre');
  modal('匯出板子 3D 檔', body, [
    { label: '關閉' },
    { label: '匯出', primary: true, run: async () => {
      log.style.display = 'block';
      log.textContent = '匯出中…（STEP 可能要幾十秒）';
      try {
        const j = await api('/api/export3d', { doc: app.doc, out: $('#ex-p').value.trim(), format: $('#ex-f').value, holes: $('#ex-h').checked, keep_pcb: $('#ex-k').checked, pcb_out: $('#ex-kp').value.trim() });
        log.textContent = '完成：' + j.path + '\n\n' + j.log.trim();
        app.toast('已匯出 ' + j.path);
      } catch (e) { log.textContent = '失敗：' + e.message; }
      return false;
    } },
  ]);
}

// ------------------------------------------------------------ preferences

export function preferences() {
  const before = JSON.stringify(prefs);
  const div = h(`<div class="prefs">
    <div class="form">
      <span>主題</span>
      <span>${Object.entries(THEME_NAMES).map(([k, n]) => `<label><input type="radio" name="pf-theme" value="${k}" ${prefs.theme === k ? 'checked' : ''}> ${n}</label>`).join('　')}</span>
      <span>字體大小</span>
      <span class="row" style="margin:0"><input id="pf-fs" type="range" min="${FONT_MIN}" max="${FONT_MAX}" step="1" value="${prefs.fontSize}"><span id="pf-fsv">${prefs.fontSize}px</span></span>
    </div>
    <h4>圖層顏色</h4>
    <div class="colors"></div>
    <p class="hint">改動會馬上套用；按「取消」還原。偏好設定存在這台電腦的瀏覽器裡，不會寫進板子檔案。</p>
  </div>`);
  const box = div.querySelector('.colors');
  const apply = () => app.applyPrefs();

  function renderColors() {
    box.innerHTML = '';
    for (const row of COLOR_ROWS) {
      const custom = !!prefs.colors[row.id];
      box.appendChild(h(`<span>${esc(row.name)}</span>`));
      const inp = h(`<input type="color" value="${color(row.id)}">`);
      inp.addEventListener('input', () => {
        if (inp.value.toLowerCase() === defaultColor(row.id).toLowerCase()) delete prefs.colors[row.id];
        else prefs.colors[row.id] = inp.value;
        reset.disabled = !prefs.colors[row.id];
        apply();
      });
      box.appendChild(inp);
      const reset = h(`<button class="reset" title="恢復預設顏色" ${custom ? '' : 'disabled'}>預設</button>`);
      reset.addEventListener('click', () => { delete prefs.colors[row.id]; apply(); renderColors(); });
      box.appendChild(reset);
    }
  }
  renderColors();

  div.querySelectorAll('input[name=pf-theme]').forEach(r => r.addEventListener('change', () => {
    prefs.theme = r.value; apply(); renderColors();
  }));
  const fs = div.querySelector('#pf-fs');
  fs.addEventListener('input', () => {
    prefs.fontSize = +fs.value;
    div.querySelector('#pf-fsv').textContent = fs.value + 'px';
    apply();
  });

  const restore = () => { Object.assign(prefs, JSON.parse(before)); apply(); };
  const m = modal('偏好設定', div, [
    { label: '全部恢復預設', run: () => {
      prefs.theme = 'dark'; prefs.fontSize = 13; prefs.colors = {};
      apply(); m.close(); savePrefs(); preferences();
    } },
    { label: '取消', run: () => { restore(); } },
    { label: '確定', primary: true, run: () => { savePrefs(); } },
  ]);
  m.onCancel = restore;   // Esc or clicking outside = cancel
}

// ------------------------------------------------------------ help

export async function help() {
  try {
    const j = await api('/api/help');
    const div = h('<div class="md"></div>');
    div.innerHTML = markdown(j.text);
    modal('使用教學', div, [{ label: '關閉' }]);
  } catch (e) { app.toast(e.message, true); }
}

export { xform };
