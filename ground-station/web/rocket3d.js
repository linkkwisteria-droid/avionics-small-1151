// 火箭 3D 姿態（05 §4.3）：陀螺儀積分＋加速度計修正傾角（互補濾波），在 canvas 上畫 3D 火箭。飛行控制室與回放共用。
// 沒有磁力計：方位（繞垂直軸）會漂移，只有傾角可信。
// 世界座標 = 發射架上的 IMU 軸向：X = 正面軸（IMU_AXIS_FWD）、Z = 朝上軸（IMU_AXIS_UP）、Y = 朝上 × 正面；
// 軸名依參數標示（例如朝上 +y、正面 +x、第三軸 −z），開機對齊時把正面軸轉到 +X。
// 畫面：黑底、三面網格（三個正方向平面），火箭在第一象限中央；預設視角方位角 45°、俯角 15°，可拖曳旋轉、按「預設視角」還原。
// 左右兩條細區塊：垂直速度（左）、垂直加速度（右），白色箭頭從中間朝上或朝下。
"use strict";
const R3D = (() => {
  const AX = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];   // enum axis
  const G0 = 9.80665;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const mul = (a, k) => a.map((x) => x * k);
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
  // 地面站估算的速度向量（世界座標 m/s）：垂直＝航電的垂直速度；水平＝BOOST、COAST 把加速度轉到世界座標後積分，
  // 過頂點後（傘下多半只是隨風飄，積分誤差又越來越大）以 3 s 時間常數衰減到 0，在地面歸零
  let vh = [0, 0], mot = { v: null, speed: null, aoa: null };
  const flying = () => { const s = stateId(); return s != null && s >= 3 && s <= 7; };   // BOOST … DESCENT

  const axes = () => {
    const up = AX[pv("IMU_AXIS_UP") ?? 2], f0 = AX[pv("IMU_AXIS_FWD") ?? 0];
    const fwd = Math.abs(dot(up, f0)) > 0.5 ? norm(cross(up, [up[1], up[2], up[0]])) : f0;
    return { up, fwd, side: cross(up, fwd) };
  };
  function feed(t, u) {
    const a = u.acc_g, g = u.gyro_dps;
    if (!a || !g) return;
    last = u;
    if (!q || lastT == null || t < lastT) { q = align(a); lastT = t; vh = [0, 0]; dirty = true; return; }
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
    // 速度與攻角
    if (!flying()) vh = [0, 0];
    else if (stateId() < 5) { const aw = qrot(q, a); vh = [vh[0] + aw[0] * G0 * dt, vh[1] + aw[1] * G0 * dt]; }
    else vh = mul(vh, Math.exp(-dt / 3));
    const v = [vh[0], vh[1], u.vel_ms ?? 0], m = Math.hypot(...v);
    const U = qrot(q, axes().up);
    mot = { v, speed: (v[2] < 0 ? -1 : 1) * m, aoa: m < 3 ? null : Math.acos(Math.max(-1, Math.min(1, dot(v, U) / m))) * 180 / Math.PI };
    dirty = true;
  }

  // 對齊：重力方向 → +Z，再繞 Z 把正面軸的水平分量轉到 +X（世界座標 = 發射架上的 IMU 軸向）
  function align(a) {
    let r = qfrom(norm(a), Z);
    const f = qrot(r, axes().fwd);
    if (Math.hypot(f[0], f[1]) > 0.1) { const h = -Math.atan2(f[1], f[0]) / 2; r = norm(qmul([Math.cos(h), 0, 0, Math.sin(h)], r)); }
    return r;
  }
  // 世界軸的名稱與顏色：X、Y、Z 對應到 IMU 的哪一軸（含正負號）
  const SIGNED = ["+x", "−x", "+y", "−y", "+z", "−z"];
  const axisName = (v) => { const i = AX.findIndex((e) => dot(e, v) > 0.9); return i < 0 ? ["?", col("dim")] : [SIGNED[i], XYZ()[i >> 1]]; };
  const neg = (s) => (s[0] === "+" ? "−" : "+") + s.slice(1);
  const worldAxes = () => { const { up, fwd, side } = axes(); return [axisName(fwd), axisName(side), axisName(up)]; };   // [X, Y, Z]

  // 相機（可拖曳）：view = {az, el}（度）；回傳 世界點 → [右, 上, 朝相機] 的函式
  const DEFAULT_VIEW = { az: 45, el: 15 };
  const camOf = (view, center) => {
    const az = view.az * Math.PI / 180, el = view.el * Math.PI / 180;
    const CAM = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)];
    const RIGHT = norm(cross(mul(CAM, -1), Z)), UPV = cross(RIGHT, mul(CAM, -1));
    return (p) => { const d = add(p, mul(center, -1)); return [dot(d, RIGHT), dot(d, UPV), dot(d, CAM)]; };
  };
  // 在畫布上拖曳旋轉（左右＝方位角、上下＝俯角）；點擊不會傳到外層區塊
  function drag(cv, view, redraw) {
    cv.onpointerdown = (e) => {
      e.stopPropagation();
      const x0 = e.clientX, y0 = e.clientY, a0 = view.az, e0 = view.el;
      cv.setPointerCapture(e.pointerId);
      cv.onpointermove = (m) => { view.az = ((a0 - (m.clientX - x0) * 0.5) % 360 + 360) % 360; view.el = Math.max(-10, Math.min(89, e0 + (m.clientY - y0) * 0.4)); redraw(); };
      cv.onpointerup = () => { cv.onpointermove = null; };
    };
    cv.onclick = (e) => e.stopPropagation();
    cv.style.cursor = "grab";
  }
  const VIEW3 = { ...DEFAULT_VIEW };   // 姿態圖的視角

  // 火箭模型（火箭座標：x = 正面、y = 側面、z = 箭身軸向；單位 m）：Ø56 × 800 mm、切線 ogive 鼻錐、四片梯形尾翼
  // 顏色：箭身＝灰字的灰（dim）、鼻錐與尾翼＝白字的白（text），純色不打光
  const L = 0.8, R = 0.028, NOSE = 0.17, N = 16;
  function mesh() {
    const faces = [], z0 = -L / 2, zb = L / 2 - NOSE;
    const ring = (z, r) => Array.from({ length: N }, (_, i) => [r * Math.cos(i * 2 * Math.PI / N), r * Math.sin(i * 2 * Math.PI / N), z]);
    const body = "dim", tip = "text";
    const rings = [ring(z0, R), ring(zb, R)];
    for (let k = 1; k <= 5; k++) { const s = k / 5; rings.push(ring(zb + NOSE * s, R * Math.sqrt(Math.max(0, 1 - s * s)) * (1 - 0.15 * s))); }
    for (let k = 0; k < rings.length - 1; k++)
      for (let i = 0; i < N; i++) faces.push({ p: [rings[k][i], rings[k][(i + 1) % N], rings[k + 1][(i + 1) % N], rings[k + 1][i]], c: k ? tip : body });
    faces.push({ p: rings[0].slice().reverse(), c: body });
    for (let i = 0; i < 4; i++) {
      const d = [Math.cos(i * Math.PI / 2), Math.sin(i * Math.PI / 2)], P = (r, z) => [d[0] * r, d[1] * r, z];
      faces.push({ p: [P(R, z0), P(R, z0 + 0.12), P(R + 0.06, z0 + 0.05), P(R + 0.06, z0 - 0.01)], c: tip });
    }
    return faces;
  }
  const MESH = mesh();

  // 箱子 0..1、中心 C；相機距離 DIST（透視）
  const BOX = 1, C = [0.5, 0.5, 0.5], DIST = 3.2;
  const CORNERS = [0, 1].flatMap((x) => [0, 1].flatMap((y) => [0, 1].map((z) => [x, y, z])));

  function draw(force) {
    if (!(dirty || force)) return; dirty = false;
    const c = $("#rocket3d"); if (c?.clientWidth && c.clientHeight) paint(c);   // 看不見（大小 0）的畫布不畫
    drawBall();
    const info = $("#r3d-info");
    if (info) info.textContent = tilt == null ? "等待感測器數據" : `傾角 ${tilt.toFixed(1)}°  ·  角速度 ${rate.toFixed(0)} °/s  ·  無磁力計，方位會漂移`;
  }
  function arrowHead(g, A, B, size) {   // 在 B 畫箭頭（A → B）
    const dx = B[0] - A[0], dy = B[1] - A[1], d = Math.hypot(dx, dy) || 1, ux = dx / d, uy = dy / d;
    g.beginPath(); g.moveTo(B[0], B[1]); g.lineTo(B[0] - ux * size - uy * size * 0.55, B[1] - uy * size + ux * size * 0.55);
    g.lineTo(B[0] - ux * size + uy * size * 0.55, B[1] - uy * size - ux * size * 0.55); g.fill();
  }
  function paint(c) {
    const dpr = devicePixelRatio * (c.closest("#stage") ? window.K || 1 : 1), w = c.clientWidth, h = c.clientHeight;   // 飛行控制室的畫面有縮放
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext("2d"); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const font = col("fs-g");
    // 版面：左細條（垂直速度）｜3D（長方形）｜右細條（垂直加速度）
    const SW = Math.max(44, Math.round(w * 0.11)), GAP = 6, X0 = SW + GAP, W3 = w - 2 * (SW + GAP);
    g.fillStyle = col("k0");
    g.fillRect(0, 0, SW, h); g.fillRect(w - SW, 0, SW, h); g.fillRect(X0, 0, W3, h);

    // --- 3D ---
    g.save(); g.beginPath(); g.rect(X0, 0, W3, h); g.clip();
    const cam = camOf(VIEW3, C), persp = (p) => { const [x, y, d] = cam(p), f = DIST / (DIST - d); return [x * f, y * f, d]; };
    const xs = [-1, 1], ys = [-1, 1];   // 以箱子的外接球決定比例（旋轉時大小不變）
    const TXT = 26, H3 = h - 2 * TXT;   // 上方一行數值、下方一行方位角與俯仰角
    const sc = Math.min(W3 / (Math.max(...xs) - Math.min(...xs)), H3 / (Math.max(...ys) - Math.min(...ys))) * 0.92;
    const ox = X0 + W3 / 2 - (Math.max(...xs) + Math.min(...xs)) / 2 * sc, oy = h / 2 + (Math.max(...ys) + Math.min(...ys)) / 2 * sc;
    const view = (p) => { const [x, y, d] = persp(p); return [ox + x * sc, oy - y * sc, d]; };
    const line = (a, b, color, wdt = 1) => { const A = view(a), B = view(b); g.strokeStyle = color; g.lineWidth = wdt; g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.stroke(); };
    // 三面網格（x–y 地面、y–z、x–z），顏色＝控制台底色；邊緣的座標軸用 x / y / z 的顏色
    for (let i = 0; i <= 10; i++) {
      const s = i / 10 * BOX;
      line([s, 0, 0], [s, BOX, 0], col("A")); line([0, s, 0], [BOX, s, 0], col("A"));   // x–y
      line([0, s, 0], [0, s, BOX], col("A")); line([0, 0, s], [0, BOX, s], col("A"));   // y–z
      line([s, 0, 0], [s, 0, BOX], col("A")); line([0, 0, s], [BOX, 0, s], col("A"));   // x–z
    }
    g.font = `bold ${font} monospace`;
    worldAxes().forEach(([n, cc], k) => { const e = [0, 0, 0]; e[k] = BOX; line([0, 0, 0], e, cc, 2); const T = view(e.map((x) => x * 1.06)); g.fillStyle = cc; g.fillText(n, T[0] - 8, T[1] + 5); });

    // 火箭：依深度由遠到近填色
    const { up, fwd, side } = axes();
    const qq = q ?? qfrom(up, Z);
    const toWorld = (p) => add(C, qrot(qq, [0, 1, 2].map((k) => p[0] * fwd[k] + p[1] * side[k] + p[2] * up[k])));
    const st = stateId();
    const faces = MESH.map((f) => { const vp = f.p.map(toWorld).map(view); return { vp, d: vp.reduce((s, p) => s + p[2], 0) / vp.length, c: f.c }; });
    if (st === 3) {   // BOOST：尾部噴火（黃）
      const tail = [0, 0, -L / 2 - 0.12 - Math.random() * 0.06];
      for (let i = 0; i < 6; i++) {
        const a = i * Math.PI / 3, b = a + Math.PI / 3, r = R * 0.8;
        faces.push({ vp: [[r * Math.cos(a), r * Math.sin(a), -L / 2], [r * Math.cos(b), r * Math.sin(b), -L / 2], tail].map(toWorld).map(view), d: -9, c: "amber" });
      }
      const t = view(toWorld([0, 0, -L / 2 - 0.08])), gl = g.createRadialGradient(t[0], t[1], 0, t[0], t[1], sc * 0.12);
      gl.addColorStop(0, col("amber") + "88"); gl.addColorStop(1, col("amber") + "00"); g.fillStyle = gl; g.fillRect(X0, 0, W3, h);
    }
    faces.sort((a, b) => a.d - b.d);
    for (const f of faces) {
      g.beginPath(); f.vp.forEach((p, i) => (i ? g.lineTo : g.moveTo).call(g, p[0], p[1])); g.closePath();
      g.fillStyle = g.strokeStyle = col(f.c); g.lineWidth = 1; g.fill(); g.stroke();   // 同色描邊，避免面與面之間出現縫
    }
    if (st === 7) {   // 開傘：火箭上方的降落傘（黃，世界座標，傘永遠在上）
      const nose = view(toWorld([0, 0, L / 2])), top = view(add(C, [0, 0, 0.42])), rw = sc * 0.14;
      g.strokeStyle = col("dim"); g.lineWidth = 1; g.beginPath();
      g.moveTo(nose[0], nose[1]); g.lineTo(top[0] - rw, top[1]); g.moveTo(nose[0], nose[1]); g.lineTo(top[0] + rw, top[1]); g.stroke();
      g.fillStyle = col("amber"); g.beginPath(); g.ellipse(top[0], top[1], rw, rw * 0.6, 0, Math.PI, 0); g.fill();
    }
    // 中央的向量：感測器 x / y / z 軸（只標軸名）、G 值（黃）、速度（白）；長度依大小（飽和曲線）。數值寫在上方
    const O = view(C);
    const vec = (dir, len, color, label, wdt = 3) => {
      const T = view(add(C, mul(norm(dir), len)));
      g.strokeStyle = g.fillStyle = color; g.lineWidth = wdt;
      g.beginPath(); g.moveTo(O[0], O[1]); g.lineTo(T[0], T[1]); g.stroke(); arrowHead(g, O, T, 11);
      if (label) { g.font = `bold ${font} monospace`; g.fillText(label, T[0] + 6, T[1] - 6); }
    };
    let gm = null, mv = null;
    if (q) {
      ["x", "y", "z"].forEach((n, k) => { const e = [0, 0, 0]; e[k] = 1; vec(qrot(qq, e), 0.3, XYZ()[k], n, 2); });
      if (last?.acc_g) { const a = qrot(q, last.acc_g); gm = Math.hypot(...a); if (gm > 0.02) vec(a, 0.12 + 0.36 * Math.tanh(gm / 3), col("amber")); }
      mv = mot.v && Math.hypot(...mot.v);
      if (mv > 0.3) vec(mot.v, 0.12 + 0.36 * Math.tanh(mv / 30), col("text"));
    }
    g.restore();
    // 上方：G 值（黃）、速度（白）、攻角；下方：箭體軸的方位角與俯仰角（沒有磁力計，方位角只是相對於開機時）
    const row = (y, parts) => {   // 一行置中；放不下時縮小字（回放的小方塊）
      const fs0 = parseFloat(font) || 16, measure = (fs) => { g.font = `bold ${fs}px monospace`; return parts.map(([t]) => g.measureText(t).width); };
      let ws = measure(fs0), gap = 18, tot = ws.reduce((s, v) => s + v, 0) + gap * (parts.length - 1);
      if (tot > W3 - 8) { const fs = Math.max(8, fs0 * (W3 - 8) / tot); gap *= fs / fs0; ws = measure(fs); tot = ws.reduce((s, v) => s + v, 0) + gap * (parts.length - 1); }
      let x = X0 + (W3 - tot) / 2;
      parts.forEach(([t, c], i) => { g.fillStyle = c; g.fillText(t, x, y); x += ws[i] + gap; });
    };
    const f1 = (v, d, u) => v == null ? "—" : `${v.toFixed(d)} ${u}`;
    row(TXT - 8, [[`G ${f1(gm, 2, "g")}`, col("amber")], [`速度 ${f1(mv, 1, "m/s")}`, col("text")],
      [`攻角 ${mot.aoa != null ? mot.aoa.toFixed(0) + "°" : "—"}`, col("text")]]);
    const { az, el: el_ } = attitude();
    row(h - 9, [[`方位角 ${az == null ? "—" : az.toFixed(0) + "°"}`, col("dim")], [`俯仰角 ${el_ == null ? "—" : el_.toFixed(1) + "°"}`, col("dim")]]);

    // --- 左右細條：垂直速度、垂直加速度（白色箭頭從中間朝上或朝下） ---
    const strip = (x, name, unit, v, k, d) => {
      const cx = x + SW / 2, cy = h / 2, maxL = h / 2 - 34;
      g.fillStyle = col("dim"); g.font = `${font} monospace`; g.textAlign = "center";
      g.fillText(name, cx, 18); g.fillText(unit, cx, h - 8);
      g.strokeStyle = col("A"); g.lineWidth = 1; g.beginPath(); g.moveTo(x + 6, cy); g.lineTo(x + SW - 6, cy); g.stroke();
      if (v != null) {
        const len = maxL * Math.tanh(Math.abs(v) / k), s = v < 0 ? 1 : -1, ty = cy + s * len;
        g.strokeStyle = g.fillStyle = col("text"); g.lineWidth = 3;
        if (len > 2) { g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx, ty); g.stroke(); arrowHead(g, [cx, cy], [cx, ty], 9); }
        g.font = `bold ${font} monospace`; g.fillText(v.toFixed(d), cx, ty + (s < 0 ? -8 : 20));
      }
      g.textAlign = "left";
    };
    strip(0, "Vz", "m/s", last?.vel_ms ?? null, 30, 1);
    strip(w - SW, "Az", "g", vertAcc(last?.acc_g), 3, 2);
  }
  // 世界座標的垂直加速度（g，扣掉重力）；還沒有姿態時用 null
  const vertAcc = (a) => q && a ? qrot(q, a)[2] - 1 : null;

  // 姿態球（05 §4.2.1）：從鼻錐往前看；球面以世界的天空 / 地面上色，中央固定的 V 字 = 火箭軸心，尖端 = 正面
  const ball = document.createElement("canvas"); ball.width = ball.height = 128;
  function drawBall() {
    const c = $("#fdai"); if (!c) return;
    const dpr = devicePixelRatio * (window.K || 1), w = c.clientWidth, h = c.clientHeight, size = Math.min(w, h);
    if (!size) return;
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
      let cc = wz >= 0 ? [60, 130, 205] : [190, 110, 50];
      if (Math.abs(e) < 0.02) cc = [240, 240, 240];
      else if (de < 0.018 || (da < 0.018 && Math.abs(e) < 1.3)) cc = cc.map((v) => v * 0.55 + 100);
      px[o] = cc[0]; px[o + 1] = cc[1]; px[o + 2] = cc[2]; px[o + 3] = 255;   // 純色（不做光影）
    }
    ball.getContext("2d").putImageData(img, 0, 0);
    const cx = w / 2, cy = h / 2, R_ = size / 2 - 6;
    g.imageSmoothingEnabled = true; g.drawImage(ball, cx - R_, cy - R_, 2 * R_, 2 * R_);
    g.lineWidth = 6; g.strokeStyle = col("D"); g.beginPath(); g.arc(cx, cy, R_ + 2, 0, 2 * Math.PI); g.stroke();
    // 加速度方向（綠）或其反向端（藍，加速度指向球的背面時）
    const a = S.sensor?.acc_g;
    if (a) {
      const an = Math.hypot(...a) || 1, as = dot(a, side) / an, af = dot(a, fwd) / an, aa = dot(a, up) / an;
      const sx = cx + (aa >= 0 ? as : -as) * R_, sy = cy - (aa >= 0 ? af : -af) * R_;
      g.strokeStyle = aa >= 0 ? col("green") : col("blue"); g.lineWidth = 2.5;
      g.beginPath(); g.arc(sx, sy, 7, 0, 2 * Math.PI); g.stroke();
      for (const t of [0, 2.094, 4.189]) { g.beginPath(); g.moveTo(sx + 7 * Math.cos(t), sy + 7 * Math.sin(t)); g.lineTo(sx + 12 * Math.cos(t), sy + 12 * Math.sin(t)); g.stroke(); }
    }
    // 火箭軸心：固定的黃色 V 字＋點
    g.strokeStyle = g.fillStyle = col("amber"); g.lineWidth = 4; g.lineCap = "round";
    g.beginPath(); g.moveTo(cx - R_ * 0.35, cy + R_ * 0.18); g.lineTo(cx, cy - R_ * 0.12); g.lineTo(cx + R_ * 0.35, cy + R_ * 0.18); g.stroke();
    g.beginPath(); g.arc(cx, cy, 3.5, 0, 2 * Math.PI); g.fill(); g.lineCap = "butt";
  }
  // 箭體軸的方位角（世界 X 起算、往 Y 為正，0–360°）與俯仰角（相對水平面）
  function attitude() {
    const U = q ? qrot(q, axes().up) : null;
    return { az: U && Math.hypot(U[0], U[1]) > 1e-3 ? (Math.atan2(U[1], U[0]) * 180 / Math.PI + 360) % 360 : null,
      el: U ? Math.asin(Math.max(-1, Math.min(1, U[2]))) * 180 / Math.PI : null };
  }
  const reset = () => { q = null; lastT = null; vh = [0, 0]; mot = { v: null, speed: null, aoa: null }; dirty = true; };   // 重新以重力方向對齊
  const world = (v) => q ? qrot(q, v) : null;   // 機體座標 → 世界座標（回放的軌跡估算用）
  const touch = () => { dirty = true; };
  const bind = (cv) => drag(cv, VIEW3, () => { dirty = true; draw(); });   // 姿態圖可拖曳
  const home = () => { Object.assign(VIEW3, DEFAULT_VIEW); dirty = true; draw(); };   // 回到預設視角
  return { feed, draw, vertAcc, world, reset, motion: () => mot, attitude, touch, bind, home, drag, camOf, worldAxes, neg, arrowHead, DEFAULT_VIEW };
})();
