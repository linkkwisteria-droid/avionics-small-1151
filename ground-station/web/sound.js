// 音效（05 §5.1、06 §3）：全部用 WebAudio 即時合成，沒有音檔。
// - 操作音效：按下按鈕、選單、勾選框時「喀」一聲（飛行控制室、任務檔案室、大廳共用；可在「校準系統」關閉，存在瀏覽器）
// - 回放音效：BOOST 發動機聲、開傘瞬間的「砰」＋傘布拍動聲、風聲（音量與音高隨速度改變）
// - 警報音（app.js beep）共用同一個 AudioContext
"use strict";
const SND = (() => {
  let ctx, white, brown, bed;
  const ac = () => {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  };
  const buffer = (kind) => {   // 2 s 雜訊：white = 白雜訊、brown = 低頻較多（發動機）
    const a = ac(), b = a.createBuffer(1, a.sampleRate * 2, a.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = kind === "white" ? w : (last = (last + 0.02 * w) / 1.02) * 3.5;
    }
    return b;
  };
  const noise = (kind = "white") => {
    const s = ac().createBufferSource();
    s.buffer = kind === "white" ? (white ??= buffer("white")) : (brown ??= buffer("brown"));
    s.loop = true;
    return s;
  };
  const filter = (type, freq, q = 0.7) => { const f = ac().createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; };
  const gain = (v = 0) => { const g = ac().createGain(); g.gain.value = v; return g; };

  // --- 操作音效 ---
  const clickOn = () => localStorage.getItem("snd.click") !== "0";
  const setClick = (on) => localStorage.setItem("snd.click", on ? "1" : "0");
  function click() {
    try {
      const a = ac(), t = a.currentTime, out = gain(0);
      out.connect(a.destination);
      out.gain.setValueAtTime(0.18, t);
      out.gain.exponentialRampToValueAtTime(0.001, t + 0.035);
      const n = noise(); n.connect(filter("bandpass", 3200, 1.5)).connect(out);   // 金屬接點的「喀」
      const o = a.createOscillator(); o.type = "triangle";                          // 按鍵本體的短促低音
      o.frequency.setValueAtTime(900, t); o.frequency.exponentialRampToValueAtTime(300, t + 0.03);
      const og = gain(0.5); o.connect(og).connect(out);
      n.start(t); n.stop(t + 0.04); o.start(t); o.stop(t + 0.04);
    } catch { /* 瀏覽器還不允許發聲 */ }
  }
  document.addEventListener("pointerdown", (e) => {
    if (clickOn() && e.target.closest?.("button, .key, select, a.button, input[type=checkbox], input[type=radio]")) click();
  }, true);

  // --- 回放音效：常駐的發動機與風聲兩軌，依每個畫面的狀態調整音量 ---
  function bedInit() {
    const a = ac(), master = gain(0);
    master.connect(a.destination);
    // 發動機：低頻雜訊＋帶抖動的鋸齒波
    const engG = gain(0), eng = noise("brown"), saw = a.createOscillator(), sawG = gain(0.25), lfo = a.createOscillator(), lfoG = gain(8);
    saw.type = "sawtooth"; saw.frequency.value = 62;
    lfo.frequency.value = 13; lfo.connect(lfoG).connect(saw.frequency);
    eng.connect(filter("lowpass", 500)).connect(engG);
    saw.connect(filter("lowpass", 220)).connect(sawG).connect(engG);
    engG.connect(master);
    // 風聲：白雜訊經帶通，中心頻率隨速度升高；慢速 LFO 做出陣風
    const windG = gain(0), windF = filter("bandpass", 400, 0.6), gust = a.createOscillator(), gustG = gain(0.25), gustN = gain(0.75), wind = noise();
    gust.frequency.value = 0.4; gust.connect(gustG).connect(gustN.gain);   // 陣風在 windG 之前：速度 0 時完全無聲
    wind.connect(windF).connect(gustN).connect(windG).connect(master);
    for (const s of [eng, saw, lfo, wind, gust]) s.start();
    bed = { master, engG, windG, windF };
  }
  // engine：true/false；wind：0..1（速度比例）；vol：總音量 0..1
  function flight({ engine = false, wind = 0, vol = 0.6 }) {
    try {
      bed ?? bedInit();
      const t = ac().currentTime, k = 0.08;
      bed.master.gain.setTargetAtTime(vol, t, k);
      bed.engG.gain.setTargetAtTime(engine ? 0.9 : 0, t, engine ? 0.03 : 0.15);
      bed.windG.gain.setTargetAtTime(Math.min(1, wind) * 0.8, t, k);
      bed.windF.frequency.setTargetAtTime(300 + 2200 * Math.min(1, wind), t, k);
    } catch { /* 瀏覽器還不允許發聲 */ }
  }
  const stop = () => { if (bed) bed.master.gain.setTargetAtTime(0, ac().currentTime, 0.05); };
  // 開傘：「砰」（短雜訊＋下滑低音）接著約 1.5 s 的傘布拍動聲
  function chute(vol = 0.6) {
    try {
      const a = ac(), t = a.currentTime, out = gain(vol);
      out.connect(a.destination);
      const pop = noise(), popG = gain(0);
      popG.gain.setValueAtTime(1, t); popG.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
      pop.connect(filter("highpass", 1200)).connect(popG).connect(out);
      const thump = a.createOscillator(), thG = gain(0);
      thump.frequency.setValueAtTime(140, t); thump.frequency.exponentialRampToValueAtTime(45, t + 0.18);
      thG.gain.setValueAtTime(0.9, t); thG.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
      thump.connect(thG).connect(out);
      const flap = noise(), flapG = gain(0), am = a.createOscillator(), amG = gain(0.35);
      am.type = "square"; am.frequency.value = 17; am.connect(amG).connect(flapG.gain);
      flapG.gain.setValueAtTime(0.4, t + 0.05); flapG.gain.exponentialRampToValueAtTime(0.001, t + 1.6);
      flap.connect(filter("bandpass", 650, 0.9)).connect(flapG).connect(out);
      for (const s of [pop, thump]) { s.start(t); s.stop(t + 0.3); }
      for (const s of [flap, am]) { s.start(t); s.stop(t + 1.7); }
    } catch { /* 瀏覽器還不允許發聲 */ }
  }
  return { ac, click, clickOn, setClick, flight, stop, chute };
})();
