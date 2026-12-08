// Document model: data, layers, geometry, undo/redo, connectivity.

export const FORMAT = 'perfboard';
export const VERSION = 1;

// Layer 1 = solder on the pads, 2 = insulated wire (lower), 3 = insulated wire (upper).
// Front is red, back is blue; higher layers are lighter.
export const LAYERS = [
  { id: 'F1', side: 0, level: 1, kind: 'solder', name: '正面 1 焊錫', color: '#d32f2f' },
  { id: 'F2', side: 0, level: 2, kind: 'insulated', name: '正面 2 有皮線（下）', color: '#ec6b6b' },
  { id: 'F3', side: 0, level: 3, kind: 'insulated', name: '正面 3 有皮線（上）', color: '#f6aaaa' },
  { id: 'B1', side: 1, level: 1, kind: 'solder', name: '背面 1 焊錫', color: '#1e5fd1' },
  { id: 'B2', side: 1, level: 2, kind: 'insulated', name: '背面 2 有皮線（下）', color: '#5a8fe8' },
  { id: 'B3', side: 1, level: 3, kind: 'insulated', name: '背面 3 有皮線（上）', color: '#a3c1f4' },
];
export const LAYER = Object.fromEntries(LAYERS.map(l => [l.id, l]));

export const VIS_LEVELS = [
  { id: 'solid', name: '實', alpha: 1 },
  { id: 'semi', name: '半', alpha: 0.5 },
  { id: 'faint', name: '淡', alpha: 0.15 },
  { id: 'hidden', name: '隱', alpha: 0 },
];
export const VIS_ALPHA = Object.fromEntries(VIS_LEVELS.map(v => [v.id, v.alpha]));

export function defaultView() {
  return {
    zoom: 1, pan: null, flip: false, ratsnest: true,
    active: 'comp',   // layer that wins clicks and is drawn on top: 'comp' or F1..B3
    vis: { board: 'semi', F1: 'solid', F2: 'solid', F3: 'solid', B1: 'solid', B2: 'solid', B3: 'solid', comp: 'semi' },
  };
}

export function newDoc(cols = 50, rows = 36) {
  return {
    format: FORMAT, version: VERSION,
    board: { cols, rows, pitch_mm: 2.54, plated: true, thickness_mm: 1.6 },
    outline: [],
    source: { schematic: null },
    components: [],
    nets: [],
    wires: [],
    view: defaultView(),
  };
}

export function normalize(d) {
  if (d.format !== FORMAT) throw new Error('不是洞洞板檔案（format 不是 "perfboard"）');
  if (d.version > VERSION) throw new Error('檔案版本 ' + d.version + ' 比這個工具新');
  const n = newDoc();
  Object.assign(n.board, d.board || {});
  n.outline = d.outline || [];
  n.source = Object.assign(n.source, d.source || {});
  n.components = (d.components || []).map(c => Object.assign(
    { ref: '?', value: '', footprint: '', description: '', onBoard: true, placed: false, pos: [0, 0], rot: 0, back: false, pins: [], body: null, model: null },
    c));
  n.nets = d.nets || [];
  n.wires = d.wires || [];
  n.view = Object.assign(defaultView(), d.view || {});
  n.view.vis = Object.assign(defaultView().vis, (d.view || {}).vis || {});
  return n;
}

// ------------------------------------------------------------ serialization

// JSON with 2-space indent, but short number arrays ([3, 4]) and lists of
// them (wire points) stay on one line so git diffs stay readable.
export function serialize(doc) {
  let s = JSON.stringify(doc, null, 2);
  const atom = '(?:"(?:[^"\\\\]|\\\\.)*"|[-\\d.eE+]+|true|false|null)';
  const flat = new RegExp('\\[\\n\\s+(' + atom + '(?:,\\n\\s+' + atom + ')*)\\n\\s*\\]', 'g');
  s = s.replace(flat, (m, inner) => '[' + inner.replace(/,\n\s+/g, ', ') + ']');
  s = s.replace(/\[\n\s+((?:\[[^\[\]\n]*\],?\n\s+)+)\]/g, (m, inner) => '[' + inner.trim().replace(/,\n\s+/g, ', ') + ']');
  // small flat objects (pins, wires) on one line
  s = s.replace(/\{\n\s+([^{}]*?)\n\s*\}/g, (m, inner) => {
    if (/[\[{]\n/.test(inner)) return m;
    const one = '{' + inner.replace(/,\n\s+/g, ', ') + '}';
    return one.length <= 120 ? one : m;
  });
  return s + '\n';
}

// ------------------------------------------------------------ geometry

// Pin offset (in holes) relative to the component origin, after mirroring
// for back mounting and turning clockwise in quarter turns.
export function xform(x, y, rot, back) {
  if (back) x = -x;
  for (let i = 0; i < ((rot % 4) + 4) % 4; i++) [x, y] = [-y, x];
  return [x, y];
}

export function pinHoles(c, pos = c.pos, rot = c.rot) {
  return c.pins.map(p => {
    const [dx, dy] = xform(p.at[0], p.at[1], rot, c.back);
    return { num: p.num, name: p.name, c: pos[0] + dx, r: pos[1] + dy };
  });
}

export function bodyRect(c, pos = c.pos, rot = c.rot) {
  let b = c.body;
  if (!b) {
    if (!c.pins.length) b = [-0.5, -0.5, 0.5, 0.5];
    else {
      const xs = c.pins.map(p => p.at[0]), ys = c.pins.map(p => p.at[1]);
      b = [Math.min(...xs) - 0.6, Math.min(...ys) - 0.6, Math.max(...xs) + 0.6, Math.max(...ys) + 0.6];
    }
  }
  const pts = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => xform(x, y, rot, c.back));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return [pos[0] + Math.min(...xs), pos[1] + Math.min(...ys), pos[0] + Math.max(...xs), pos[1] + Math.max(...ys)];
}

// Outline corners are integer (i, j) at hole-space (i - .5, j - .5).
export function insideOutline(outline, c, r) {
  if (!outline || outline.length < 3) return false;
  const x = c + 0.5, y = r + 0.5;
  let res = false;
  for (let k = 0, n = outline.length; k < n; k++) {
    const [x1, y1] = outline[k], [x2, y2] = outline[(k + 1) % n];
    if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1)) res = !res;
  }
  return res;
}

// Holes visited by a straight move from a to b, stepping to 8-neighbours.
export function holeLine(a, b) {
  const out = [];
  let [x, y] = a;
  const [x2, y2] = b;
  const dx = Math.abs(x2 - x), dy = Math.abs(y2 - y), sx = x < x2 ? 1 : -1, sy = y < y2 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    out.push([x, y]);
    if (x === x2 && y === y2) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
  return out;
}

export function distToSeg(px, py, a, b) {
  const [x1, y1] = a, [x2, y2] = b;
  const vx = x2 - x1, vy = y2 - y1, l2 = vx * vx + vy * vy;
  let t = l2 ? ((px - x1) * vx + (py - y1) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

// ------------------------------------------------------------ undo / redo

export class History {
  constructor() { this.undo = []; this.redo = []; }
  snap(doc) {
    const { view, ...rest } = doc;
    return JSON.stringify(rest);
  }
  push(doc) {
    this.undo.push(this.snap(doc));
    if (this.undo.length > 300) this.undo.shift();
    this.redo.length = 0;
  }
  restore(doc, s) {
    const d = JSON.parse(s);
    for (const k of Object.keys(d)) doc[k] = d[k];
  }
  doUndo(doc) {
    if (!this.undo.length) return false;
    this.redo.push(this.snap(doc));
    this.restore(doc, this.undo.pop());
    return true;
  }
  doRedo(doc) {
    if (!this.redo.length) return false;
    this.undo.push(this.snap(doc));
    this.restore(doc, this.redo.pop());
    return true;
  }
  clear() { this.undo.length = 0; this.redo.length = 0; }
}

// ------------------------------------------------------------ connectivity

class UF {
  constructor(n) { this.p = new Int32Array(n); for (let i = 0; i < n; i++) this.p[i] = i; }
  find(a) { const p = this.p; while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; }
  union(a, b) { a = this.find(a); b = this.find(b); if (a !== b) this.p[a] = b; }
}

// Electrical model: every hole has a front node and a back node.
//  - plated holes, and holes with a component lead in them, join both sides;
//  - solder (layer 1) joins every hole it covers on its side;
//  - wires (layers 2/3) only connect at their two ends, on their own side.
export function connectivity(doc) {
  const { cols, rows, plated } = doc.board;
  const nHoles = cols * rows;
  const inGrid = (c, r) => c >= 0 && r >= 0 && c < cols && r < rows;
  const node = (c, r, side) => (r * cols + c) * 2 + side;
  const uf = new UF(nHoles * 2 + 1);
  const used = new Uint8Array(nHoles);
  const touch = (c, r) => { if (inGrid(c, r)) used[r * cols + c] = 1; };

  const pinNet = new Map();
  for (const n of doc.nets) for (const [ref, pin] of n.nodes) pinNet.set(ref + '\u0000' + pin, n.name);

  const pins = [];          // placed pins on the board
  const holePins = new Map();
  for (const c of doc.components) {
    if (!c.placed || !c.onBoard) continue;
    for (const p of pinHoles(c)) {
      const key = c.ref + '\u0000' + p.num;
      const pin = { ref: c.ref, num: p.num, name: p.name, c: p.c, r: p.r, net: pinNet.get(key) ?? null, comp: c };
      pins.push(pin);
      if (inGrid(p.c, p.r)) {
        uf.union(node(p.c, p.r, 0), node(p.c, p.r, 1));
        touch(p.c, p.r);
        const k = p.r * cols + p.c;
        if (!holePins.has(k)) holePins.set(k, []);
        holePins.get(k).push(pin);
      }
    }
  }
  for (const w of doc.wires) {
    const L = LAYER[w.layer];
    const pts = w.points.filter(([c, r]) => inGrid(c, r));
    if (!pts.length) continue;
    if (L.kind === 'solder') {
      for (const [c, r] of pts) touch(c, r);
      for (let i = 1; i < pts.length; i++) uf.union(node(...pts[i - 1], L.side), node(...pts[i], L.side));
    } else {
      const a = pts[0], b = pts[pts.length - 1];
      touch(...a); touch(...b);
      uf.union(node(...a, L.side), node(...b, L.side));
    }
  }
  if (plated) for (let k = 0; k < nHoles; k++) if (used[k]) uf.union(k * 2, k * 2 + 1);

  for (const p of pins) p.root = inGrid(p.c, p.r) ? uf.find(node(p.c, p.r, 0)) : -1 - pins.indexOf(p);

  // Per net: groups of pins that are already joined.
  const onBoard = new Set(doc.components.filter(c => c.onBoard).map(c => c.ref));
  const placedRefs = new Set(doc.components.filter(c => c.onBoard && c.placed).map(c => c.ref));
  const nets = new Map();
  for (const n of doc.nets) {
    const members = n.nodes.filter(([ref]) => onBoard.has(ref));
    nets.set(n.name, { name: n.name, total: members.length, placed: 0, groups: new Map(), missing: members.filter(([ref]) => !placedRefs.has(ref)).length });
  }
  for (const p of pins) {
    if (p.net == null || !nets.has(p.net)) continue;
    const n = nets.get(p.net);
    n.placed++;
    if (!n.groups.has(p.root)) n.groups.set(p.root, []);
    n.groups.get(p.root).push(p);
  }
  for (const n of nets.values()) n.done = n.missing === 0 && n.groups.size <= 1;

  // Shorts: one copper island touching pins of two different nets.
  const rootNets = new Map();
  for (const p of pins) {
    if (p.net == null) continue;
    if (!rootNets.has(p.root)) rootNets.set(p.root, new Set());
    rootNets.get(p.root).add(p.net);
  }
  const shortRoots = new Set([...rootNets].filter(([, s]) => s.size > 1).map(([r]) => r));
  const shortNets = new Set();
  for (const r of shortRoots) for (const n of rootNets.get(r)) shortNets.add(n);

  // Two leads in one hole.
  const clash = new Set();
  for (const list of holePins.values()) if (list.length > 1) for (const p of list) clash.add(p.ref);

  // Per component.
  const comps = new Map();
  for (const c of doc.components) {
    const my = pins.filter(p => p.comp === c);
    const myNets = new Set(my.map(p => p.net).filter(n => n != null));
    let done = 0, total = 0;
    for (const n of myNets) {
      const info = nets.get(n);
      if (!info || info.total < 2) continue;
      total++;
      if (info.done) done++;
    }
    comps.set(c.ref, {
      done, total,
      short: [...myNets].some(n => shortNets.has(n)),
      clash: clash.has(c.ref),
      outside: c.placed && c.onBoard && doc.outline.length >= 3 && my.some(p => !insideOutline(doc.outline, p.c, p.r)),
    });
  }

  const rootOfHole = (c, r, side) => inGrid(c, r) ? uf.find(node(c, r, side)) : -1;
  return { pins, nets, comps, shortRoots, shortNets, rootOfHole, rootNets, holePins };
}

// Unrouted connections: per net, a minimum spanning tree over its copper islands.
export function ratsnest(conn) {
  const lines = [];
  for (const n of conn.nets.values()) {
    const groups = [...n.groups.values()];
    if (groups.length < 2) continue;
    const inTree = [groups[0]];
    const rest = groups.slice(1);
    while (rest.length) {
      let best = null;
      for (let i = 0; i < rest.length; i++)
        for (const g of inTree)
          for (const a of g) for (const b of rest[i]) {
            const d = Math.hypot(a.c - b.c, a.r - b.r);
            if (!best || d < best.d) best = { d, a, b, i };
          }
      lines.push({ a: best.a, b: best.b, net: n.name });
      inTree.push(rest.splice(best.i, 1)[0]);
    }
  }
  return lines;
}
