// Canvas rendering and hit testing.
import { LAYER, LAYERS, VIS_ALPHA, pinHoles, bodyRect, insideOutline, distToSeg, ratsnest } from './doc.js';
import { PAL, rgba } from './prefs.js';

export const BASE_PX = 22;               // pixels per hole pitch at zoom 1
const WIDTH = { solder: 0.62, insulated: 0.3 };

export class View {
  constructor(canvas, app) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.app = app;
    this.ox = 40; this.oy = 40;
    this.dpr = 1;
    this.w = 0; this.h = 0;
  }

  get s() { return BASE_PX * this.app.doc.view.zoom; }
  get flip() { return this.app.doc.view.flip; }
  get cols() { return this.app.doc.board.cols; }

  resize() {
    const r = this.cv.getBoundingClientRect();
    this.dpr = window.devicePixelRatio || 1;
    this.w = r.width; this.h = r.height;
    this.cv.width = Math.round(r.width * this.dpr);
    this.cv.height = Math.round(r.height * this.dpr);
  }

  // world (hole units, float) <-> screen (css px)
  sx(x) { return this.ox + (this.flip ? (this.cols - 1 - x) : x) * this.s; }
  sy(y) { return this.oy + y * this.s; }
  wx(px) { const x = (px - this.ox) / this.s; return this.flip ? this.cols - 1 - x : x; }
  wy(py) { return (py - this.oy) / this.s; }
  hole(px, py) { return [Math.round(this.wx(px)), Math.round(this.wy(py))]; }
  corner(px, py) { return [Math.round(this.wx(px) + 0.5), Math.round(this.wy(py) + 0.5)]; }

  zoomAt(z, px, py) {
    const v = this.app.doc.view;
    z = Math.max(0.3, Math.min(6, z));
    const wx = (px - this.ox) / this.s, wy = (py - this.oy) / this.s;
    v.zoom = z;
    this.ox = px - wx * this.s;
    this.oy = py - wy * this.s;
  }

  fit() {
    const d = this.app.doc;
    let x0 = -0.5, y0 = -0.5, x1 = d.board.cols - 0.5, y1 = d.board.rows - 0.5;
    if (d.outline.length >= 3) {
      const xs = d.outline.map(p => p[0] - 0.5), ys = d.outline.map(p => p[1] - 0.5);
      x0 = Math.min(...xs); x1 = Math.max(...xs); y0 = Math.min(...ys); y1 = Math.max(...ys);
    }
    const z = Math.min((this.w - 60) / ((x1 - x0) * BASE_PX), (this.h - 60) / ((y1 - y0) * BASE_PX));
    d.view.zoom = Math.max(0.3, Math.min(6, z));
    const s = this.s;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const scx = (this.flip ? (this.cols - 1 - cx) : cx) * s;
    this.ox = this.w / 2 - scx;
    this.oy = this.h / 2 - cy * s;
  }

  // ---------------------------------------------------------------- drawing

  draw() {
    const { ctx, app } = this;
    const d = app.doc, conn = app.conn, v = d.view;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = PAL.canvas;
    ctx.fillRect(0, 0, this.w, this.h);

    const hl = app.highlightRoots();
    const order = v.flip
      ? ['F3', 'F2', 'F1', 'board', 'B1', 'B2', 'B3', 'comp']
      : ['B3', 'B2', 'B1', 'board', 'F1', 'F2', 'F3', 'comp'];
    // the active wire layer is drawn last, on top of the component frames
    if (LAYER[v.active]) { order.splice(order.indexOf(v.active), 1); order.push(v.active); }
    for (const item of order) {
      if (item === 'board') this.drawBoard();
      else if (item === 'comp') this.drawComponents(hl);
      else this.drawLayer(item, hl);
    }
    if (v.ratsnest) this.drawRatsnest();
    this.drawShorts(conn);
    this.drawDraft();
    this.drawHover();
  }

  drawBoard() {
    const { ctx, app } = this;
    const d = app.doc;
    const a = VIS_ALPHA[d.view.vis.board];
    const s = this.s;
    const ol = d.outline;
    // board body inside the outline
    if (ol.length >= 3) {
      ctx.beginPath();
      ol.forEach(([i, j], k) => { const x = this.sx(i - 0.5), y = this.sy(j - 0.5); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.fillStyle = rgba(PAL.board, 0.35 * a, -0.3);
      ctx.fill();
      ctx.strokeStyle = rgba(PAL.edge, Math.max(a, 0.35));
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    if (a <= 0) return;
    // visible hole range
    const c0 = Math.max(0, Math.floor(Math.min(this.wx(0), this.wx(this.w))) - 1);
    const c1 = Math.min(d.board.cols - 1, Math.ceil(Math.max(this.wx(0), this.wx(this.w))) + 1);
    const r0 = Math.max(0, Math.floor(this.wy(0)) - 1), r1 = Math.min(d.board.rows - 1, Math.ceil(this.wy(this.h)) + 1);
    const ring = s * 0.3, hole = s * 0.13;
    const inPath = new Path2D(), outPath = new Path2D(), holes = new Path2D();
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const x = this.sx(c), y = this.sy(r);
      const p = insideOutline(ol, c, r) ? inPath : outPath;
      p.moveTo(x + ring, y); p.arc(x, y, ring, 0, Math.PI * 2);
      holes.moveTo(x + hole, y); holes.arc(x, y, hole, 0, Math.PI * 2);
    }
    ctx.fillStyle = rgba(PAL.board, a);
    ctx.fill(inPath);
    ctx.fillStyle = rgba(PAL.board, a * 0.22);
    ctx.fill(outPath);
    ctx.fillStyle = rgba(PAL.canvas, Math.min(1, a * 1.5));
    ctx.fill(holes);
  }

  wireRoot(w) {
    const L = LAYER[w.layer];
    const [c, r] = w.points[0];
    return this.app.conn.rootOfHole(c, r, L.side);
  }

  drawLayer(id, hl) {
    const { ctx, app } = this;
    const L = LAYER[id];
    const a = VIS_ALPHA[app.doc.view.vis[id]];
    if (a <= 0) return;
    const s = this.s;
    const width = WIDTH[L.kind] * s;
    ctx.save();
    ctx.globalAlpha = a;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    app.doc.wires.forEach((w, idx) => {
      if (w.layer !== id || !w.points.length) return;
      const lit = hl.has(this.wireRoot(w));
      const sel = app.sel.wire === idx;
      const path = new Path2D();
      w.points.forEach(([c, r], k) => k ? path.lineTo(this.sx(c), this.sy(r)) : path.moveTo(this.sx(c), this.sy(r)));
      if (w.points.length === 1) {
        const [c, r] = w.points[0];
        path.moveTo(this.sx(c) + 0.01, this.sy(r));
      }
      if (lit || sel) {
        ctx.strokeStyle = sel ? PAL.sel : PAL.hl;
        ctx.lineWidth = width + Math.max(4, s * 0.16);
        ctx.stroke(path);
      }
      if (L.kind === 'insulated') {
        ctx.strokeStyle = shade(L.color, -0.35);
        ctx.lineWidth = width;
        ctx.stroke(path);
        ctx.strokeStyle = L.color;
        ctx.lineWidth = width * 0.62;
        ctx.stroke(path);
      } else {
        ctx.strokeStyle = L.color;
        ctx.lineWidth = width;
        ctx.stroke(path);
      }
      // wire ends are soldered to layer 1: mark them
      if (L.kind !== 'solder') {
        ctx.fillStyle = L.color;
        for (const p of [w.points[0], w.points[w.points.length - 1]]) {
          ctx.beginPath();
          ctx.arc(this.sx(p[0]), this.sy(p[1]), s * 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    });
    ctx.restore();
  }

  drawComponents(hl) {
    const { ctx, app } = this;
    const d = app.doc, s = this.s;
    const a = VIS_ALPHA[d.view.vis.comp];
    const hlNets = app.highlight.nets;
    const items = d.components.filter(c => c.placed && c.onBoard).map(c => ({ c, pos: c.pos, rot: c.rot }));
    if (app.draft && app.draft.type === 'place') items.push({ c: app.draft.comp, pos: app.draft.pos, rot: app.draft.rot, ghost: true });
    if (app.draft && app.draft.type === 'move') {
      const it = items.find(i => i.c === app.draft.comp);
      if (it) { it.pos = app.draft.pos; it.ghost = true; }
    }
    for (const { c, pos, rot, ghost } of items) {
      const sel = !ghost && app.sel.ref === c.ref;
      const st = app.conn.comps.get(c.ref) || {};
      const [x0, y0, x1, y1] = bodyRect(c, pos, rot);
      let X0 = this.sx(x0), X1 = this.sx(x1);
      if (X0 > X1) [X0, X1] = [X1, X0];
      const Y0 = this.sy(y0), Y1 = this.sy(y1);
      const fa = ghost ? Math.max(a, 0.6) : a;
      if (fa > 0 || sel) {
        ctx.save();
        ctx.globalAlpha = sel ? 1 : fa;
        ctx.fillStyle = rgba(c.back ? PAL.compBack : PAL.comp, c.back ? 0.12 : 0.10);
        ctx.fillRect(X0, Y0, X1 - X0, Y1 - Y0);
        ctx.strokeStyle = sel ? PAL.sel : (st.clash || st.outside ? PAL.warn : (c.back ? PAL.compBack : PAL.comp));
        ctx.lineWidth = sel ? 2 : 1.2;
        ctx.setLineDash(c.back ? [5, 4] : []);
        ctx.strokeRect(X0, Y0, X1 - X0, Y1 - Y0);
        ctx.setLineDash([]);
        const fs = Math.max(9, Math.min(s * 0.9, (X1 - X0) / Math.max(2, c.ref.length) * 1.4));
        ctx.font = `600 ${fs}px Segoe UI, sans-serif`;
        ctx.fillStyle = PAL.text;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(c.ref, (X0 + X1) / 2, (Y0 + Y1) / 2);
        ctx.restore();
      }
      // pads (always shown so routing stays possible)
      ctx.save();
      ctx.globalAlpha = ghost ? 0.7 : 1;
      const pr = s * 0.34;
      for (const p of pinHoles(c, pos, rot)) {
        const x = this.sx(p.c), y = this.sy(p.r);
        const pin = ghost ? null : app.conn.pins.find(q => q.comp === c && q.num === p.num);
        const lit = pin && (hlNets.has(pin.net) || hl.has(pin.root));
        if (lit) {
          ctx.fillStyle = PAL.hl;
          ctx.beginPath(); ctx.arc(x, y, pr + Math.max(3, s * 0.12), 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = c.back ? PAL.padBack : PAL.pad;
        ctx.beginPath();
        if (p.num === '1') ctx.rect(x - pr, y - pr, pr * 2, pr * 2);
        else ctx.arc(x, y, pr, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = PAL.canvas;
        ctx.beginPath(); ctx.arc(x, y, s * 0.12, 0, Math.PI * 2); ctx.fill();
        if (s >= 30) {
          ctx.font = `${Math.round(s * 0.3)}px Segoe UI, sans-serif`;
          ctx.fillStyle = PAL.pinText;
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.fillText(p.num, x + pr * 0.7, y + pr * 0.5);
        }
      }
      ctx.restore();
    }
  }

  drawRatsnest() {
    const { ctx, app } = this;
    const lines = ratsnest(app.conn);
    ctx.save();
    ctx.setLineDash([4, 4]);
    for (const l of lines) {
      const lit = app.highlight.nets.has(l.net);
      ctx.strokeStyle = lit ? PAL.hl : PAL.ratsnest;
      ctx.lineWidth = lit ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(this.sx(l.a.c), this.sy(l.a.r));
      ctx.lineTo(this.sx(l.b.c), this.sy(l.b.r));
      ctx.stroke();
    }
    ctx.restore();
  }

  drawShorts(conn) {
    if (!conn.shortRoots.size) return;
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = PAL.short;
    ctx.lineWidth = 2.5;
    for (const p of conn.pins) {
      if (!conn.shortRoots.has(p.root)) continue;
      ctx.beginPath();
      ctx.arc(this.sx(p.c), this.sy(p.r), this.s * 0.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawDraft() {
    const { ctx, app } = this;
    const dr = app.draft;
    if (!dr) return;
    const s = this.s;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (dr.type === 'route' || dr.type === 'solder') {
      const L = LAYER[dr.layer];
      const pts = dr.type === 'route' && app.hover ? [...dr.points, app.hover] : dr.points;
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = L.color;
      ctx.lineWidth = WIDTH[L.kind] * s;
      ctx.beginPath();
      pts.forEach(([c, r], k) => k ? ctx.lineTo(this.sx(c), this.sy(r)) : ctx.moveTo(this.sx(c), this.sy(r)));
      if (pts.length === 1) ctx.lineTo(this.sx(pts[0][0]) + 0.01, this.sy(pts[0][1]));
      ctx.stroke();
    } else if (dr.type === 'outline') {
      const pts = [...dr.points];
      if (app.hoverCorner && pts.length) pts.push(orthoNext(pts[pts.length - 1], app.hoverCorner));
      ctx.strokeStyle = PAL.edge;
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      pts.forEach(([i, j], k) => { const x = this.sx(i - 0.5), y = this.sy(j - 0.5); k ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = PAL.edge;
      for (const [i, j] of dr.points) { ctx.beginPath(); ctx.arc(this.sx(i - 0.5), this.sy(j - 0.5), 4, 0, Math.PI * 2); ctx.fill(); }
    } else if (dr.type === 'box') {
      ctx.strokeStyle = PAL.sel; ctx.globalAlpha = 0.6; ctx.setLineDash([4, 3]);
      ctx.strokeRect(dr.x0, dr.y0, dr.x1 - dr.x0, dr.y1 - dr.y0);
    }
    ctx.restore();
  }

  drawHover() {
    const { ctx, app } = this;
    if (app.tool === 'outline') {
      if (!app.hoverCorner) return;
      const [i, j] = app.hoverCorner;
      ctx.strokeStyle = PAL.edge;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(this.sx(i - 0.5), this.sy(j - 0.5), 6, 0, Math.PI * 2); ctx.stroke();
      return;
    }
    if (!app.hover || app.tool === 'select') return;
    const [c, r] = app.hover;
    const L = LAYER[app.tool];
    ctx.strokeStyle = L ? L.color : PAL.sel;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(this.sx(c), this.sy(r), this.s * 0.45, 0, Math.PI * 2); ctx.stroke();
  }

  // ---------------------------------------------------------------- hit testing

  hitPin(px, py) {
    const x = this.wx(px), y = this.wy(py);
    let best = null;
    for (const p of this.app.conn.pins) {
      const d = Math.hypot(p.c - x, p.r - y);
      if (d < 0.42 && (!best || d < best.d)) best = { d, pin: p };
    }
    return best && best.pin;
  }

  hitComp(px, py) {
    const x = this.wx(px), y = this.wy(py);
    let best = null;
    for (const c of this.app.doc.components) {
      if (!c.placed || !c.onBoard) continue;
      const [x0, y0, x1, y1] = bodyRect(c);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) {
        const area = (x1 - x0) * (y1 - y0);
        if (!best || area < best.area) best = { area, c };
      }
    }
    return best && best.c;
  }

  // only: limit the search to one layer id
  hitWire(px, py, only = null) {
    const app = this.app, v = app.doc.view;
    const x = this.wx(px), y = this.wy(py);
    const order = only ? [only] : v.flip ? ['B3', 'B2', 'B1', 'F1', 'F2', 'F3'] : ['F3', 'F2', 'F1', 'B1', 'B2', 'B3'];
    for (const id of order) {
      if (VIS_ALPHA[v.vis[id]] <= 0) continue;
      const L = LAYER[id];
      const tol = WIDTH[L.kind] / 2 + 0.12;
      for (let i = app.doc.wires.length - 1; i >= 0; i--) {
        const w = app.doc.wires[i];
        if (w.layer !== id) continue;
        const pts = w.points;
        if (pts.length === 1 && Math.hypot(pts[0][0] - x, pts[0][1] - y) < tol + 0.05) return i;
        for (let k = 1; k < pts.length; k++) if (distToSeg(x, y, pts[k - 1], pts[k]) < tol) return i;
      }
    }
    return -1;
  }
}

// Constrain the next outline corner to a horizontal or vertical step.
export function orthoNext(last, p) {
  return Math.abs(p[0] - last[0]) >= Math.abs(p[1] - last[1]) ? [p[0], last[1]] : [last[0], p[1]];
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = k => Math.max(0, Math.min(255, Math.round(((n >> k) & 255) * (1 + f))));
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

export { LAYERS };
