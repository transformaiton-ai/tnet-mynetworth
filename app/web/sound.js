/* TNet MyNetWorth: all of ALO's sounds are synthesized live with the Web Audio API – no audio files. */
const Sound = (() => {
  'use strict';
  let ctx = null, out = null, bus = null, noiseBuf = null;
  let enabled = true, voiceOn = true, volume = 0.8, voice = null;

  function ac() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      out = ctx.createGain();
      out.gain.value = volume;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12; comp.knee.value = 8; comp.ratio.value = 5;
      out.connect(comp); comp.connect(ctx.destination);
      bus = newBus();
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function newBus() { const g = ctx.createGain(); g.gain.value = 1; g.connect(out); return g; }
  const T = () => ac().currentTime + 0.03;

  /* Cut whatever is still ringing (e.g. the fail sequence after you hit Extend). */
  function stopAll() {
    try { if ('speechSynthesis' in window) speechSynthesis.cancel(); } catch (e) {}
    if (!ctx || !bus) return;
    const old = bus;
    old.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
    setTimeout(() => { try { old.disconnect(); } catch (e) {} }, 600);
    bus = newBus();
  }

  function env(p, t, attack, peak, hold, release) {
    peak = Math.max(peak, 0.0002);
    p.setValueAtTime(0.0001, t);
    p.exponentialRampToValueAtTime(peak, t + attack);
    p.setValueAtTime(peak, t + attack + hold);
    p.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  }

  function tone(freq, t, len, peak, o = {}) {
    const c = ac();
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.glide || len));
    if (o.detune) osc.detune.value = o.detune;
    const a = o.attack ?? 0.005, r = o.release ?? Math.min(0.2, len * 0.6);
    env(g.gain, t, a, peak, Math.max(0, len - a - r), r);
    osc.connect(g); g.connect(o.dest || bus);
    osc.start(t); osc.stop(t + len + 0.05);
    return osc;
  }

  function bell(freq, t, len = 0.9, peak = 0.22) {
    tone(freq, t, len, peak, { release: len * 0.85 });
    tone(freq * 2, t, len * 0.6, peak * 0.35, { release: len * 0.5 });
    tone(freq * 3.01, t, len * 0.35, peak * 0.12, { release: len * 0.3 });
  }

  function noise(t, len, peak, o = {}) {
    const c = ac();
    if (!noiseBuf) {
      noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = c.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = c.createBiquadFilter();
    f.type = o.filter || 'bandpass';
    f.frequency.setValueAtTime(o.freq || 1000, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + len);
    f.Q.value = o.q ?? 1;
    const g = c.createGain();
    const a = o.attack ?? 0.005, r = o.release ?? len * 0.7;
    env(g.gain, t, a, peak, Math.max(0, len - a - r), r);
    src.connect(f); f.connect(g); g.connect(o.dest || bus);
    src.start(t, Math.random() * 1.5); src.stop(t + len + 0.05);
  }

  /* ---------- little UI sounds ---------- */
  function start() { if (!enabled) return; const t = T(); bell(784, t, 0.5, 0.2); bell(1175, t + 0.12, 0.85, 0.2); }
  function click() { if (!enabled) return; tone(520, T(), 0.07, 0.12, { type: 'triangle', to: 360 }); }
  function pop() { if (!enabled) return; tone(420, T(), 0.1, 0.2, { to: 1000, glide: 0.07 }); }
  function chime(n = 1) { if (!enabled) return; const t = T(); for (let i = 0; i < n; i++) bell(1046.5, t + i * 0.18, 0.6, 0.15); }
  function nudge() { if (!enabled) return; const t = T(); bell(880, t, 0.35, 0.14); bell(880, t + 0.25, 0.5, 0.14); }

  function extend() {
    if (!enabled) return;
    const t = T();
    tone(260, t, 0.34, 0.08, { type: 'square', to: 1040, release: 0.08 });
    tone(390, t, 0.34, 0.07, { type: 'triangle', to: 1560, release: 0.08 });
    bell(1318.5, t + 0.34, 0.7, 0.18);
  }

  /* last-10-seconds beep, pitch climbs as it gets closer */
  function tick(n) {
    if (!enabled) return;
    const t = T();
    const f = 560 * Math.pow(1.065, 10 - n);
    const big = n <= 3;
    tone(f, t, big ? 0.16 : 0.1, big ? 0.17 : 0.12, { type: 'square', release: 0.07 });
    tone(f * 2, t, 0.08, 0.1);
  }

  /* ---------- time's up ---------- */
  function alarm() {
    if (!enabled) return;
    const t = T();
    for (let ring = 0; ring < 3; ring++) {
      for (let k = 0; k < 4; k++) {
        const s = t + ring * 0.6 + k * 0.105;
        tone(1318.5, s, 0.075, 0.16, { type: 'square', attack: 0.003, release: 0.02 });
        tone(1975.5, s, 0.075, 0.07, { attack: 0.003, release: 0.02 });
      }
    }
  }

  /* WOWA – the "wah wah wah waaah" sad trombone */
  function wowa(t0) {
    if (!enabled) return;
    const c = ac(), t = t0 ?? T();
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 7; lp.frequency.setValueAtTime(400, t);
    const g = c.createGain(); g.gain.value = 1;
    g.connect(lp); lp.connect(bus);
    const notes = [[293.66, 0, 0.42], [277.18, 0.46, 0.42], [261.63, 0.92, 0.42], [246.94, 1.38, 1.55]];
    for (const [f, st0, len] of notes) {
      const st = t + st0;
      for (const [type, mult, vol] of [['sawtooth', 1, 0.2], ['sawtooth', 1.006, 0.12], ['square', 0.5, 0.07]]) {
        const o = c.createOscillator(), og = c.createGain();
        o.type = type;
        o.frequency.setValueAtTime(f * mult, st);
        if (len > 1) {
          const lfo = c.createOscillator(), lg = c.createGain();
          lfo.frequency.value = 5.5;
          lg.gain.setValueAtTime(0, st);
          lg.gain.linearRampToValueAtTime(f * mult * 0.035, st + 0.45);
          lfo.connect(lg); lg.connect(o.frequency);
          lfo.start(st); lfo.stop(st + len + 0.1);
          o.frequency.linearRampToValueAtTime(f * mult * 0.93, st + len);
        }
        env(og.gain, st, 0.04, vol, len - 0.14, 0.1);
        o.connect(og); og.connect(g);
        o.start(st); o.stop(st + len + 0.1);
      }
      // the "wah": mute opens and closes on each note
      lp.frequency.setValueAtTime(380, st);
      lp.frequency.exponentialRampToValueAtTime(2300, st + 0.13);
      lp.frequency.exponentialRampToValueAtTime(520, st + 0.4);
      if (len > 1) {
        for (let k = 0; k < 3; k++) {
          const s2 = st + 0.4 + k * 0.36;
          lp.frequency.exponentialRampToValueAtTime(1900, s2 + 0.16);
          lp.frequency.exponentialRampToValueAtTime(460, s2 + 0.36);
        }
      }
    }
  }

  /* a little crowd going "boooo" */
  function boo(t0) {
    if (!enabled) return;
    const c = ac(), t = t0 ?? T(), len = 2.3;
    const into = c.createGain();
    const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 370; f1.Q.value = 3;
    const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 820; f2.Q.value = 5;
    const g2 = c.createGain(); g2.gain.value = 0.35;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const outG = c.createGain();
    env(outG.gain, t, 0.35, 1.5, len - 0.95, 0.6);
    into.connect(f1); into.connect(f2); f2.connect(g2);
    f1.connect(lp); g2.connect(lp); lp.connect(outG); outG.connect(bus);
    for (let i = 0; i < 10; i++) {
      const base = 95 + Math.random() * 115, st = t + Math.random() * 0.25;
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(base, st);
      o.frequency.linearRampToValueAtTime(base * 0.85, t + len);
      const lfo = c.createOscillator(), lg = c.createGain();
      lfo.frequency.value = 4 + Math.random() * 3; lg.gain.value = base * 0.03;
      lfo.connect(lg); lg.connect(o.frequency);
      const og = c.createGain(); og.gain.value = 0.16;
      o.connect(og); og.connect(into);
      o.start(st); lfo.start(st); o.stop(t + len + 0.1); lfo.stop(t + len + 0.1);
    }
    noise(t, len, 0.05, { freq: 420, q: 1.2, attack: 0.3, release: 0.7, dest: into });
  }

  function failSequence() {
    if (!enabled) return;
    const t = T();
    alarm();
    wowa(t + 1.9);
    boo(t + 3.65);
  }

  /* ---------- celebration ---------- */
  function fanfare() {
    if (!enabled) return;
    const t = T();
    const seq = [523.25, 659.25, 783.99, 1046.5];
    seq.forEach((f, i) => {
      tone(f, t + i * 0.1, 0.16, 0.1, { type: 'square', release: 0.08 });
      tone(f, t + i * 0.1, 0.2, 0.15, { type: 'triangle' });
    });
    const ct = t + 0.44;
    seq.forEach((f) => {
      tone(f, ct, 1.2, 0.085, { type: 'triangle', attack: 0.02, release: 0.8 });
      tone(f * 1.004, ct, 1.2, 0.04, { type: 'sawtooth', attack: 0.02, release: 0.8 });
    });
    for (let i = 0; i < 8; i++) bell(2000 + Math.random() * 2500, ct + 0.1 + i * 0.09, 0.3, 0.045);
  }
  function whoosh() {
    if (!enabled) return;
    const t = T();
    noise(t, 0.75, 0.08, { freq: 500, to: 3200, q: 2, attack: 0.05, release: 0.3 });
    tone(650, t, 0.6, 0.025, { to: 1900 });
  }
  function boom() {
    if (!enabled) return;
    const t = T();
    tone(140, t, 0.45, 0.32, { to: 40, release: 0.35 });
    noise(t, 0.5, 0.28, { filter: 'lowpass', freq: 1800, to: 280, q: 0.7, release: 0.45 });
    for (let i = 0; i < 10; i++) {
      noise(t + 0.12 + Math.random() * 0.6, 0.04, 0.06 + Math.random() * 0.07, { filter: 'highpass', freq: 3000, q: 0.5, release: 0.03 });
    }
  }

  /* ---------- money sounds (TNet MyNetWorth) ---------- */
  function chaChing() {
    if (!enabled) return;
    const t = T();
    noise(t, 0.09, 0.16, { filter: 'highpass', freq: 2500, q: 0.6, release: 0.06 });
    tone(140, t, 0.12, 0.12, { to: 70, type: 'triangle' });
    bell(2093, t + 0.1, 0.5, 0.16); bell(2637, t + 0.1, 0.55, 0.12);
    bell(3136, t + 0.27, 0.9, 0.16); bell(4186, t + 0.27, 0.8, 0.1);
    for (let i = 0; i < 6; i++) bell(3500 + Math.random() * 2600, t + 0.42 + i * 0.06, 0.25, 0.05);
  }
  function coin() { if (!enabled) return; const t = T(); bell(1975, t, 0.18, 0.12); bell(2637, t + 0.07, 0.45, 0.13); }
  function spend() { if (!enabled) return; const t = T(); tone(520, t, 0.16, 0.13, { to: 260, type: 'triangle' }); tone(330, t + 0.14, 0.26, 0.11, { to: 196, type: 'triangle' }); }

  /* ---------- voice ---------- */
  function pickVoice() {
    if (voice || !('speechSynthesis' in window)) return voice;
    const vs = speechSynthesis.getVoices();
    voice = vs.find((v) => /^en/i.test(v.lang) && /aria|jenny|guy|zira|samantha|google us english/i.test(v.name))
         || vs.find((v) => /^en/i.test(v.lang)) || null;
    return voice;
  }
  if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { voice = null; pickVoice(); };

  function say(text) {
    if (!enabled || !voiceOn || !('speechSynthesis' in window)) return;
    try {
      if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.15; u.pitch = 1.35; u.volume = Math.min(1, volume + 0.15);
      const v = pickVoice(); if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch (e) {}
  }

  function configure(s) {
    enabled = !!s.sound; voiceOn = !!s.voice; volume = +s.volume;
    if (out) out.gain.setTargetAtTime(volume, ctx.currentTime, 0.02);
    if (!enabled) stopAll();
  }
  function unlock() { try { ac(); } catch (e) {} }

  return { configure, unlock, stopAll, start, click, pop, chime, nudge, extend, tick, alarm, wowa, boo, failSequence, fanfare, whoosh, boom, say, chaChing, coin, spend };
})();
