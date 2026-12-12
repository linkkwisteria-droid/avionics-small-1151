// 大螢幕「即時姿態」：陀螺儀積分＋加速度計修正傾角（互補濾波），在 canvas 上畫簡單的 3D 火箭（05 §4.3）。
// 沒有磁力計：方位（繞垂直軸）會漂移，只有傾角可信。
"use strict";
const R3D = (() => {
  const AX = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];   // enum axis
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
  const qmul = (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
  const qrot = (q, v) => { const r = qmul(qmul(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]); return [r[1], r[2], r[3]]; };
  const qfrom = (a, b) => {   // 把 a 轉到 b 的最小旋轉
    const c = cross(a, b), d = dot(a, b);
    if (d < -0.9999) return [0, ...norm(Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]))];
    return norm([1 + d, ...c]);
  };
  const Z = [0, 0, 1];
  let q = null, lastT = null, dirty = true, tilt = null, rate = 0, last = null;

  const axes = () => {
    const up = AX[pv("IMU_AXIS_UP") ?? 2], f0 = AX[pv("IMU_AXIS_FWD") ?? 0];
    const fwd = Math.abs(dot(up, f0)) > 0.5 ? norm(cross(up, [up[1], up[2], up[0]])) : f0;
    return { up, fwd, side: cross(up, fwd) };
  };
  function feed(t, u) {
    const a = u.acc_g, g = u.gyro_dps;
    if (!a || !g) return;
    last = u;
    if (!q || lastT == null || t < lastT) { q = qfrom(norm(a), Z); lastT = t; dirty = true; return; }
    const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
    const w = g.map((x) => x * Math.PI / 180 * dt / 2);
    q = norm(qmul(q, [1, ...w]));
    const an = Math.hypot(...a);
    if (Math.abs(an - 1) < 0.15) {   // 接近 1 g（靜止或等速）時用重力方向修正傾角
      const e = cross(qrot(q, a.map((x) => x / an)), Z);
      q = norm(qmul([1, ...e.map((x) => x * 0.02)], q));
    }
    tilt = Math.acos(Math.max(-1, Math.min(1, qrot(q, axes().up)[2]))) * 180 / Math.PI;
    rate = Math.hypot(...g);
    dirty = true;
  }

  // 火箭模型（火箭座標：x = 正面、y = 側面、z = 箭身軸向；單位 m）：Ø56 × 800 mm、切線 ogive 鼻錐、四片梯形尾翼
  const L = 0.8, R = 0.028, NOSE = 0.17, N = 16;
  function mesh() {
    const faces = [], z0 = -L / 2, zb = L / 2 - NOSE;
    const ring = (z, r) => Array.from({ length: N }, (_, i) => [r * Math.cos(i * 2 * Math.PI / N), r * Math.sin(i * 2 * Math.PI / N), z]);
    const body = "amber", red = "red";   // 色名（style.css :root）：箭身黃、鼻錐與尾翼紅，純色不打光
    const rings = [ring(z0, R), ring(zb, R)];
    for (let k = 1; k <= 5; k++) { const s = k / 5; rings.push(ring(zb + NOSE * s, R * Math.sqrt(Math.max(0, 1 - s * s)) * (1 - 0.15 * s))); }
    for (let k = 0; k < rings.length - 1; k++)
      for (let i = 0; i < N; i++) faces.push({ p: [rings[k][i], rings[k][(i + 1) % N], rings[k + 1][(i + 1) % N], rings[k + 1][i]], c: k ? red : body });
    faces.push({ p: rings[0].slice().reverse(), c: body });
    for (let i = 0; i < 4; i++) {
      const d = [Math.cos(i * Math.PI / 2), Math.sin(i * Math.PI / 2)], P = (r, z) => [d[0] * r, d[1] * r, z];
      faces.push({ p: [P(R, z0), P(R, z0 + 0.12), P(R + 0.06, z0 + 0.05), P(R + 0.06, z0 - 0.01)], c: red, fin: true });
    }
    return faces;
  }
  const MESH = mesh();

  // 主畫面與設定視窗裡的預覽共用；視角、背景、XYZ 軸、特效由 VIEW.r3d 決定（大螢幕 7 點進去修改）
  function draw(force) {
    if (!(dirty || force)) return; dirty = false;
    for (const c of [$("#rocket3d"), $("#r3d-preview")]) if (c?.clientWidth && c.clientHeight) paint(c);   // 看不見（大小 0）的畫布不畫
    drawBall();
    $("#r3d-info").textContent = tilt == null ? "等待感測器數據" : `傾角 ${tilt.toFixed(1)}°  ·  角速度 ${rate.toFixed(0)} °/s  ·  無磁力計，方位會漂移`;
  }
  function paint(c) {
    const V = VIEW.r3d, dpr = devicePixelRatio * (c.id === "rocket3d" ? window.K || 1 : 1), w = c.clientWidth, h = c.clientHeight;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const { up, fwd, side } = axes();
    const qq = q ?? qfrom(up, Z);
    const toWorld = (p) => qrot(qq, [0, 1, 2].map((k) => p[0] * fwd[k] + p[1] * side[k] + p[2] * up[k]));
    const az = V.az * Math.PI / 180, el = V.el * Math.PI / 180, D = 2.2, sc = h * 0.95 * V.zoom, cx = w / 2, cy = h * 0.5;
    const view = (p) => {
      const x = p[0] * Math.cos(az) - p[1] * Math.sin(az), y = p[0] * Math.sin(az) + p[1] * Math.cos(az);
      const d = y * Math.cos(el) + p[2] * Math.sin(el), zz = -y * Math.sin(el) + p[2] * Math.cos(el), f = D / Math.max(0.3, D + d);
      return [cx + x * f * sc, cy - zz * f * sc, d];
    };
    const line = (a, b, color, dash = []) => { const A = view(a), B = view(b); g.strokeStyle = color; g.setLineDash(dash); g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.stroke(); g.setLineDash([]); };
    // 背景
    if (V.bg === "sky") {
      const hz = view([0, 4, -0.46])[1], gr = g.createLinearGradient(0, 0, 0, h);
      const k = Math.min(0.99, Math.max(0.01, hz / h));
      gr.addColorStop(0, "#0d2238"); gr.addColorStop(k, "#2d5b84"); gr.addColorStop(k, "#3a2c1e"); gr.addColorStop(1, "#1a140e");
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
    }
    if (V.bg === "grid" || V.bg === "sky") {
      g.lineWidth = 1;
      for (let i = -3; i <= 3; i++) { line([i * 0.15, -0.45, -0.46], [i * 0.15, 0.45, -0.46], V.bg === "sky" ? "#5a4630" : col("k4")); line([-0.45, i * 0.15, -0.46], [0.45, i * 0.15, -0.46], V.bg === "sky" ? "#5a4630" : col("k4")); }
      line([0, 0, -0.46], [0, 0, 0.48], col("k6"), [4, 4]);
    }
    // 火箭：依深度由遠到近填色（純色，不打光）
    const st = stateId();
    const faces = MESH.map((f) => { const vp = f.p.map(toWorld).map(view); return { vp, d: vp.reduce((s, p) => s + p[2], 0) / vp.length, c: f.c }; });
    if (V.fx && st === 3) {   // BOOST：噴火
      const tail = [0, 0, -L / 2 - 0.12 - Math.random() * 0.06];
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3, b = a + Math.PI / 3, r = R * 0.8;
        faces.push({ vp: [[r * Math.cos(a), r * Math.sin(a), -L / 2], [r * Math.cos(b), r * Math.sin(b), -L / 2], tail].map(toWorld).map(view), d: -9, c: "amber" });
      }
    }
    faces.sort((a, b) => b.d - a.d);
    if (V.fx && st === 3) { const t = view(toWorld([0, 0, -L / 2 - 0.08])); const gl = g.createRadialGradient(t[0], t[1], 0, t[0], t[1], 60 * V.zoom); gl.addColorStop(0, col("amber") + "88"); gl.addColorStop(1, col("amber") + "00"); g.fillStyle = gl; g.fillRect(0, 0, w, h); }
    for (const f of faces) {
      g.beginPath(); f.vp.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p[0], p[1])); g.closePath();
      g.fillStyle = g.strokeStyle = col(f.c); g.fill(); g.stroke();   // 同色描邊，避免面與面之間出現縫
    }
    if (V.fx && st === 7) {   // 開傘：鼻錐上方的小傘（世界座標，傘永遠在上）
      const nose = toWorld([0, 0, L / 2]), top = view([nose[0], nose[1], nose[2] + 0.28]), n2 = view(nose);
      g.strokeStyle = col("dim"); g.beginPath(); g.moveTo(n2[0], n2[1]); g.lineTo(top[0] - 30, top[1] + 4); g.moveTo(n2[0], n2[1]); g.lineTo(top[0] + 30, top[1] + 4); g.stroke();
      g.fillStyle = col("text"); g.beginPath(); g.ellipse(top[0], top[1] + 4, 32, 20, 0, Math.PI, 0); g.fill();
    }
    if (V.vec !== false && q && last) {   // 加速度（綠，世界座標、扣掉重力）與垂直速度（藍）箭頭：長度依大小（飽和曲線）
      const arrow = (v, mag, k, c, label) => {
        if (!(mag > 0.05)) return;
        const n = norm(v), len = 0.08 + 0.32 * Math.tanh(mag / k), tip = n.map((x) => x * len);
        g.lineWidth = 3; line([0, 0, 0], tip, c);
        const T = view(tip), B = view(n.map((x) => x * (len - 0.04))), dx = T[0] - B[0], dy = T[1] - B[1], d = Math.hypot(dx, dy) || 1;
        g.fillStyle = c; g.beginPath(); g.moveTo(T[0], T[1]); g.lineTo(B[0] - dy / d * 6, B[1] + dx / d * 6); g.lineTo(B[0] + dy / d * 6, B[1] - dx / d * 6); g.fill();
        g.font = `bold ${col("fs-g")} monospace`; g.fillText(`${label} ${mag.toFixed(1)}`, T[0] + 6, T[1] - 6);
      };
      const aw = qrot(q, last.acc_g); aw[2] -= 1;
      arrow(aw, Math.hypot(...aw), 3, col("green"), "a g");
      if (last.vel_ms != null) arrow([0, 0, Math.sign(last.vel_ms) || 1], Math.abs(last.vel_ms), 40, col("blue"), "v m/s");
      g.lineWidth = 1;
    }
    if (V.axes) {   // IMU 的 x / y / z 軸（顏色與加速度、角速度圖相同）
      g.lineWidth = 2.5; g.font = `bold ${col("fs-g")} monospace`;
      ["x", "y", "z"].forEach((n, k) => {
        const e = [0, 0, 0]; e[k] = 1;
        const tip = qrot(qq, e.map((x) => x * 0.3)), c = XYZ()[k];
        line([0, 0, 0], tip, c); const T = view(tip); g.fillStyle = c; g.fillText(n, T[0] + 4, T[1] - 4);
      });
      g.lineWidth = 1;
    }
  }
  // 世界座標的垂直加速度（g，扣掉重力）；還沒有姿態時用 null
  const vertAcc = (a) => q && a ? qrot(q, a)[2] - 1 : null;

  // 姿態球（05 §4.2.1）：從鼻錐往前看；球面以世界的天空 / 地面上色，中央固定的 V 字 = 火箭軸心，尖端 = 正面
  const ball = document.createElement("canvas"); ball.width = ball.height = 128;
  function drawBall() {
    const c = $("#fdai"); if (!c) return;
    const dpr = devicePixelRatio * (window.K || 1), w = c.clientWidth, h = c.clientHeight, size = Math.min(w, h);
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const { up, fwd, side } = axes(), qq = q ?? qfrom(up, Z);
    const S_ = qrot(qq, side), F = qrot(qq, fwd), U = qrot(qq, up);   // 畫面右、上、朝外 在世界座標的方向
    const n = ball.width, img = ball.getContext("2d").createImageData(n, n), px = img.data, step = 30 * Math.PI / 180;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = (i + 0.5) / n * 2 - 1, y = 1 - (j + 0.5) / n * 2, r2 = x * x + y * y, o = (j * n + i) * 4;
      if (r2 > 1) { px[o + 3] = 0; continue; }
      const z = Math.sqrt(1 - r2), wz = x * S_[2] + y * F[2] + z * U[2];
      const wx = x * S_[0] + y * F[0] + z * U[0], wy = x * S_[1] + y * F[1] + z * U[1];
      const e = Math.asin(Math.max(-1, Math.min(1, wz))), az = Math.atan2(wy, wx);
      const de = Math.abs(e - Math.round(e / step) * step), da = Math.abs(az - Math.round(az / (step * 1.5)) * step * 1.5) * Math.cos(e);
      let col = wz >= 0 ? [60, 130, 205] : [190, 110, 50];
      if (Math.abs(e) < 0.02) col = [240, 240, 240];
      else if (de < 0.018 || (da < 0.018 && Math.abs(e) < 1.3)) col = col.map((v) => v * 0.55 + 100);
      const l = 1;   // 純色（不做光影）
      px[o] = col[0] * l; px[o + 1] = col[1] * l; px[o + 2] = col[2] * l; px[o + 3] = 255;
    }
    ball.getContext("2d").putImageData(img, 0, 0);
    const cx = w / 2, cy = h / 2, R = size / 2 - 6;
    g.imageSmoothingEnabled = true; g.drawImage(ball, cx - R, cy - R, 2 * R, 2 * R);
    g.lineWidth = 6; g.strokeStyle = col("D"); g.beginPath(); g.arc(cx, cy, R + 2, 0, 2 * Math.PI); g.stroke();
    // 加速度方向（黃）或其反向端（深藍，加速度指向球的背面時）
    const a = S.sensor?.acc_g;
    if (a) {
      const an = Math.hypot(...a) || 1, as = dot(a, side) / an, af = dot(a, fwd) / an, aa = dot(a, up) / an;
      const sx = cx + (aa >= 0 ? as : -as) * R, sy = cy - (aa >= 0 ? af : -af) * R;
      g.strokeStyle = aa >= 0 ? col("green") : col("blue"); g.lineWidth = 2.5;
      g.beginPath(); g.arc(sx, sy, 7, 0, 2 * Math.PI); g.stroke();
      for (const t of [0, 2.094, 4.189]) { g.beginPath(); g.moveTo(sx + 7 * Math.cos(t), sy + 7 * Math.sin(t)); g.lineTo(sx + 12 * Math.cos(t), sy + 12 * Math.sin(t)); g.stroke(); }
    }
    // 火箭軸心：固定的橘色 V 字＋點
    g.strokeStyle = g.fillStyle = col("amber"); g.lineWidth = 4; g.lineCap = "round";
    g.beginPath(); g.moveTo(cx - R * 0.35, cy + R * 0.18); g.lineTo(cx, cy - R * 0.12); g.lineTo(cx + R * 0.35, cy + R * 0.18); g.stroke();
    g.beginPath(); g.arc(cx, cy, 3.5, 0, 2 * Math.PI); g.fill();
  }
  const reset = () => { q = null; lastT = null; dirty = true; };   // 重新以重力方向對齊
  const world = (v) => q ? qrot(q, v) : null;   // 機體座標 → 世界座標（回放的軌跡估算用）
  return { feed, draw, vertAcc, world, reset, touch: () => { dirty = true; } };
})();
