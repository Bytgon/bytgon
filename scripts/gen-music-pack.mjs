// scripts/gen-music-pack.mjs — 🎁 Pack Bytgon v2 PRO (síntesis de estudio)
// Karplus-Strong (cuerdas), FM e-piano, supersaw, reverb FDN, 808 con drive,
// hats metálicos, claps por capas · 8 roles × 8 géneros + MIDIs de progresiones.
// 100% libre, generado localmente. Uso: node scripts/gen-music-pack.mjs [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { writeWav, osc, midiHz, SCALES, NOTE_NAMES, pcOf, diatonicChords, env } from '../lib/music-dsp.mjs';
import { expandProgression } from '../lib/music-progressions.mjs';

const OUT = process.argv[2] || path.join(process.cwd(), 'assets/music/pack');
const SR = 22050;
fs.mkdirSync(path.join(OUT, 'oneshots'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'loops'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'midi'), { recursive: true });
const index = [];
const save = (rel, buf, meta) => {
  fs.writeFileSync(path.join(OUT, rel), buf);
  index.push({ file: 'pack/' + rel.replace(/\\/g, '/'), bytes: buf.length, ...meta });
};
const normalize = (b, peak = 0.92) => {
  let p = 0; for (let i = 0; i < b.length; i += 3) { const a = Math.abs(b[i]); if (a > p) p = a; }
  if (p > peak) { const g = peak / p; for (let i = 0; i < b.length; i++) b[i] *= g; }
  return b;
};

/* ═══════════════ SÍNTESIS PRO ═══════════════ */
const TAU = Math.PI * 2;

/** Karplus-Strong: cuerdas/plucks reales por modelado físico. */
function ks(buf, { f, t0 = 0, dur, gain = 0.5, damp = 0.996, bright = 0.6, body = 0 }) {
  const N = Math.max(2, Math.round(SR / f));
  const d = new Float32Array(N);
  let lp = 0;
  for (let i = 0; i < N; i++) { const w = Math.random() * 2 - 1; lp += bright * (w - lp); d[i] = lp; }
  const n0 = Math.floor(t0 * SR), n1 = Math.min(buf.length, Math.floor((t0 + dur) * SR));
  let idx = 0;
  for (let i = n0; i < n1; i++) {
    const cur = d[idx], nxt = d[(idx + 1) % N];
    d[idx] = (cur + nxt) * 0.5 * damp;
    idx = (idx + 1) % N;
    let v = cur;
    if (body) v += body * Math.sin(TAU * f * 0.5 * (i - n0) / SR) * Math.exp(-8 * (i - n0) / SR);
    const fadeOut = Math.min(1, (n1 - i) / (0.015 * SR));
    buf[i] += v * gain * fadeOut;
  }
}

/** FM e-piano (2 operadores + "tine"): el Rhodes del pack. */
function fmEp(buf, { f, t0 = 0, dur, gain = 0.32, hard = 0 }) {
  const n0 = Math.floor(t0 * SR), n1 = Math.min(buf.length, Math.floor((t0 + dur) * SR));
  let phC = Math.random() * TAU, phM = 0, phT = 0;
  for (let i = n0; i < n1; i++) {
    const t = (i - n0) / SR;
    const idx = (2.4 + hard * 2) * Math.exp(-5.5 * t);
    phM += TAU * f / SR; phC += TAU * f / SR; phT += TAU * f * 4 / SR;
    let v = Math.sin(phC + Math.sin(phM) * idx);
    v += 0.14 * Math.sin(phT) * Math.exp(-10 * t);          // campanita del martillo
    buf[i] += v * gain * env(t, 0.004, 0.22, 0.55, Math.min(0.3, dur * 0.4), dur);
  }
}

/** Supersaw 7 voces desafinadas + sub: el pad/lead de EDM. */
function supersaw(buf, { f, t0 = 0, dur, gain = 0.16, spread = 16, sub = 0.25, a = 0.05, r = 0.35 }) {
  const dets = [-1, -0.62, -0.3, 0, 0.3, 0.62, 1].map((x) => x * spread);
  const phs = dets.map(() => Math.random() * TAU);
  const n0 = Math.floor(t0 * SR), n1 = Math.min(buf.length, Math.floor((t0 + dur) * SR));
  let phS = 0;
  for (let i = n0; i < n1; i++) {
    const t = (i - n0) / SR;
    let s = 0;
    for (let k = 0; k < 7; k++) {
      phs[k] += TAU * (f * Math.pow(2, dets[k] / 1200)) / SR;
      s += ((phs[k] / Math.PI) % 2) - 1;
    }
    phS += TAU * (f / 2) / SR;
    const e = env(t, a, 0.2, 0.82, r, dur);
    buf[i] += (s / 7) * gain * e + Math.sin(phS) * gain * sub * e;
  }
}

/** Reverb FDN-lite (4 combs + 2 allpass) — cola de estudio, in-place. */
function reverbize(buf, { mix = 0.2, decay = 0.74 } = {}) {
  const mk = (n) => ({ b: new Float32Array(Math.max(4, Math.round(n * SR / 44100))), i: 0 });
  const combs = [1116, 1188, 1277, 1356].map(mk);
  const aps = [556, 441].map(mk);
  const wet = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i]; let s = 0;
    for (const c of combs) { const y = c.b[c.i]; c.b[c.i] = x + y * decay; c.i = (c.i + 1) % c.b.length; s += y; }
    s /= combs.length;
    for (const a2 of aps) { const y = a2.b[a2.i]; const o = -s + y; a2.b[a2.i] = s + y * 0.5; a2.i = (a2.i + 1) % a2.b.length; s = o; }
    wet[i] = s;
  }
  for (let i = 0; i < buf.length; i++) buf[i] = buf[i] * (1 - mix * 0.35) + wet[i] * mix;
}

/** Eco simple (para leads). */
function echo(buf, { time, fb = 0.32, mix = 0.28 }) {
  const N = Math.max(8, Math.round(time * SR));
  const d = new Float32Array(N); let i2 = 0;
  for (let i = 0; i < buf.length; i++) {
    const y = d[i2];
    d[i2] = buf[i] + y * fb;
    i2 = (i2 + 1) % N;
    buf[i] += y * mix;
  }
}

/* ─────────── percusión v2 ─────────── */
const D2 = {
  kick808: (b, t) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor(0.9 * SR));
    let ph = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
      const f = 36 + 150 * Math.exp(-tt * 26);
      ph += TAU * f / SR;
      const body = Math.tanh(Math.sin(ph) * 1.9) * Math.exp(-tt * 3.4);
      const click = tt < 0.012 ? (Math.random() * 2 - 1) * (1 - tt / 0.012) * 0.5 : 0;
      b[i] += (body * 0.95 + click); } },
  kick909: (b, t) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor(0.32 * SR));
    let ph = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
      const f = 52 + 170 * Math.exp(-tt * 55);
      ph += TAU * f / SR;
      b[i] += Math.tanh(Math.sin(ph) * 2.4) * Math.exp(-tt * 11) * 0.9 + (tt < 0.006 ? (Math.random() * 2 - 1) * 0.5 : 0); } },
  kickAc: (b, t) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor(0.24 * SR));
    let ph = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
      const f = 55 + 90 * Math.exp(-tt * 40);
      ph += TAU * f / SR;
      b[i] += Math.sin(ph) * Math.exp(-tt * 16) * 0.85 + (tt < 0.02 ? (Math.random() * 2 - 1) * Math.exp(-tt * 180) * 0.35 : 0); } },
  snare: (b, t) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor(0.26 * SR));
    let p1 = 0, p2 = 0, hp = 0, pv = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
      p1 += TAU * 182 / SR; p2 += TAU * 332 / SR;
      const tone = (Math.sin(p1) * 0.6 + Math.sin(p2) * 0.35) * Math.exp(-tt * 26);
      let nz = Math.random() * 2 - 1; const h = nz - pv * 0.7; pv = nz; hp += 0.45 * (h - hp);
      b[i] += Math.tanh((tone + hp * Math.exp(-tt * 15) * 1.1) * 1.3) * 0.62; } },
  clap: (b, t) => { for (const [dt, g, dec] of [[0, 0.35, 110], [0.011, 0.4, 95], [0.024, 0.42, 80], [0.04, 0.62, 17]]) {
      const n0 = Math.floor((t + dt) * SR), n1 = Math.min(b.length, n0 + Math.floor(0.24 * SR));
      let lp = 0, pv = 0;
      for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
        let nz = Math.random() * 2 - 1; lp += 0.32 * (nz - lp); const bp = lp - pv * 0.55; pv = lp;
        b[i] += bp * g * Math.exp(-dec * tt) * 2.1; } } },
  hat: (b, t, open = false) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor((open ? 0.5 : 0.08) * SR));
    const fr = [263, 400, 421, 474, 587, 845].map((f) => f * 1.4);
    const ph = fr.map(() => Math.random() * TAU);
    let pv = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR;
      let s = 0;
      for (let k = 0; k < 6; k++) { ph[k] += TAU * fr[k] / SR; s += Math.sign(Math.sin(ph[k])); }
      s = s / 6 + (Math.random() * 2 - 1) * 0.4;
      const h = s - pv * 0.92; pv = s;
      b[i] += h * (open ? 0.34 : 0.4) * Math.exp(-(open ? 7 : 55) * tt); } },
  openhat: (b, t) => D2.hat(b, t, true),
  perc: (b, t) => osc(b, SR, { f: 660, glideTo: 470, t0: t, dur: 0.12, gain: 0.34, wave: 'tri', a: 0.001, d: 0.1, s: 0, r: 0.02 }),
  rim: (b, t) => { osc(b, SR, { f: 1720, t0: t, dur: 0.04, gain: 0.3, wave: 'square', a: 0.0005, d: 0.035, s: 0, r: 0.004 });
    osc(b, SR, { f: 460, t0: t, dur: 0.03, gain: 0.22, wave: 'sine', a: 0.0005, d: 0.03, s: 0, r: 0.004 }); },
  shaker: (b, t) => { const n0 = Math.floor(t * SR), n1 = Math.min(b.length, n0 + Math.floor(0.1 * SR));
    let pv = 0;
    for (let i = n0; i < n1; i++) { const tt = (i - n0) / SR; const nz = Math.random() * 2 - 1; const h = nz - pv * 0.88; pv = nz;
      b[i] += h * 0.22 * Math.exp(-34 * tt) * (tt < 0.012 ? tt / 0.012 : 1); } },
};

/* one-shots: 3 kits v2 */
const KITS = {
  '808': { kick: 'kick808', snare: 'snare', clap: 'clap', hat: 'hat', openhat: 'openhat', perc: 'perc' },
  '909': { kick: 'kick909', snare: 'snare', clap: 'clap', hat: 'hat', openhat: 'openhat', rim: 'rim' },
  acustico: { kick: 'kickAc', snare: 'snare', hat: 'hat', openhat: 'openhat', shaker: 'shaker', rim: 'rim' },
};
for (const [kit, pads] of Object.entries(KITS)) {
  for (const [pad, fn] of Object.entries(pads)) {
    const dur = pad === 'kick' && kit === '808' ? 1.0 : pad === 'openhat' ? 0.6 : 0.5;
    const buf = new Float32Array(Math.ceil(dur * SR));
    D2[fn](buf, 0);
    save(path.join('oneshots', `${kit}-${pad}.wav`), writeWav(normalize(buf), SR),
      { name: `${pad} ${kit} v2`, kind: 'oneshot', kit, pad });
  }
}

/* ═══════════════ GÉNEROS · 8 roles cada uno ═══════════════ */
const GENRES = {
  trap:      { bpm: 140, key: 'F',  scale: 'minor', kit: '808', prog: 'epic-minor', bassKind: 'sub',
    steps: { kick: 'x-----x---x----x', snare: '----x-------x---', hat: 'x-xxx-xxx-xx-xxx', openhat: '------x-------x-' } },
  hiphop:    { bpm: 90,  key: 'F#', scale: 'minor', kit: 'acustico', prog: 'westcoast', bassKind: 'ks',
    steps: { kick: 'x-----x---x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-' } },
  house:     { bpm: 124, key: 'A',  scale: 'minor', kit: '909', prog: 'deep-house', bassKind: 'sub',
    steps: { kick: 'x---x---x---x---', clap: '----x-------x---', hat: '--x---x---x---x-', openhat: '--x---x---x---x-' } },
  edm:       { bpm: 128, key: 'G',  scale: 'minor', kit: '909', prog: 'edm-lift', bassKind: 'saw',
    steps: { kick: 'x---x---x---x---', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-' } },
  reggaeton: { bpm: 95,  key: 'B',  scale: 'minor', kit: '808', prog: 'reggaeton-2', bassKind: 'sub',
    steps: { kick: 'x--x--x-x--x--x-', snare: '---x--x----x--x-', hat: 'x-x-x-x-x-x-x-x-' } },
  lofi:      { bpm: 80,  key: 'D',  scale: 'minor', kit: 'acustico', prog: 'lofi-visc', bassKind: 'ks',
    steps: { kick: 'x-----x---x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', shaker: '--x---x---x---x-' } },
  dnb:       { bpm: 174, key: 'E',  scale: 'minor', kit: '909', prog: 'melodic-tech', bassKind: 'saw',
    steps: { kick: 'x---------x-----', snare: '----x-------x---', hat: 'x-xx-x-xx-x-x-xx' } },
  pop:       { bpm: 100, key: 'C',  scale: 'major', kit: 'acustico', prog: 'axis', bassKind: 'ks',
    steps: { kick: 'x-------x---x---', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', clap: '----x-------x---' } },
};

const rndOf = (seed) => () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;

for (const [genre, G] of Object.entries(GENRES)) {
  const keyPc = pcOf(G.key), spb = 60 / G.bpm, bars = 4, total = bars * 4 * spb;
  // progresión maestra en modo relativo correcto
  let kp = keyPc, sc = G.scale;
  const romanFirst = (expandProgression(G.prog, 0, 'major')[0]?.roman || 'I');
  const progMinor = romanFirst[0] === romanFirst[0].toLowerCase() && romanFirst.replace(/^b/, '')[0] !== 'I';
  if (progMinor !== (G.scale === 'minor')) { if (G.scale === 'minor') { kp = (kp + 3) % 12; sc = 'major'; } else { kp = (kp + 9) % 12; sc = 'minor'; } }
  const prog = expandProgression(G.prog, kp, sc);
  const progStr = prog.map((c) => c.root + (/min/.test(c.type) ? 'm' : '')).join('–');
  const mk = (barsN = bars) => new Float32Array(Math.ceil(barsN * 4 * spb * SR) + 1);
  const meta = (role, extra = {}) => ({ name: `${genre} · ${extra.nm || role}`, kind: 'loop', role, genre, bpm: G.bpm, bars, key: G.key, scale: G.scale, prog: progStr, ...extra, nm: undefined });

  // 1) drums v2
  { const b = mk();
    for (let bar = 0; bar < bars; bar++) for (const [pad, patt] of Object.entries(G.steps)) {
      const fn = D2[KITS[G.kit][pad] || pad]; if (!fn) continue;
      for (let st = 0; st < 16; st++) if (patt[st] === 'x') fn(b, bar * 4 * spb + st * spb / 4);
    }
    save(path.join('loops', `${genre}-drums-${G.bpm}bpm.wav`), writeWav(normalize(b), SR), { ...meta('drums'), key: undefined, scale: undefined, prog: undefined, kit: G.kit }); }

  // 2) bass v2 (KS real o saw+sub según género)
  { const b = mk();
    prog.forEach((c, bar) => {
      const root = 12 * 2 + c.rootPc;
      const patt = [0, 0.75, 1.5, 2, 2.75, 3.25, 3.5];
      for (const t of patt) {
        const oct = t === 2 ? 12 : 0;
        if (G.bassKind === 'ks') ks(b, { f: midiHz(root + oct), t0: (bar * 4 + t) * spb, dur: 0.55 * spb, gain: 0.62, damp: 0.994, bright: 0.35, body: 0.4 });
        else if (G.bassKind === 'saw') osc(b, SR, { f: midiHz(root + oct), t0: (bar * 4 + t) * spb, dur: 0.5 * spb, gain: 0.5, wave: 'saw', a: 0.004, d: 0.1, s: 0.5, r: 0.05, drive: 0.7 });
        else { osc(b, SR, { f: midiHz(root + oct), t0: (bar * 4 + t) * spb, dur: 0.55 * spb, gain: 0.5, wave: 'sine', a: 0.004, d: 0.2, s: 0.7, r: 0.06, drive: 0.4 });
               osc(b, SR, { f: midiHz(root + oct + 12), t0: (bar * 4 + t) * spb, dur: 0.4 * spb, gain: 0.12, wave: 'saw', a: 0.004, d: 0.08, s: 0.3, r: 0.05 }); }
      } });
    save(path.join('loops', `${genre}-bass-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('bass')); }

  // 3) chords v2 (FM e-piano + supersaw suave + reverb)
  { const b = mk();
    prog.forEach((c, bar) => {
      for (const m of c.midis) fmEp(b, { f: midiHz(m), t0: bar * 4 * spb + 0.01, dur: 4 * spb, gain: 0.2 });
      supersaw(b, { f: midiHz(c.midis[0]), t0: bar * 4 * spb, dur: 4 * spb, gain: 0.05, spread: 10, sub: 0.5, a: 0.08, r: 0.5 });
    });
    reverbize(b, { mix: 0.16 });
    save(path.join('loops', `${genre}-chords-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('chords', { progRoman: prog.map((c) => c.roman) })); }

  // 4) melody v2 (lead con eco)
  { const b = mk();
    const pcs = (sc === 'major' ? SCALES.pent_major : SCALES.pent_minor).map((x) => (x + kp) % 12);
    const rnd = rndOf(genre.length * 7 + G.bpm);
    prog.forEach((c, bar) => {
      for (let e = 0; e < 8; e++) {
        if (rnd() < 0.3) continue;
        const pc = rnd() < 0.45 ? c.rootPc : pcs[Math.floor(rnd() * pcs.length)];
        const m = 12 * 5 + pc + (rnd() < 0.2 ? 12 : 0);
        if (['lofi', 'hiphop', 'pop'].includes(genre)) fmEp(b, { f: midiHz(m), t0: (bar * 4 + e * 0.5) * spb, dur: 0.42 * spb, gain: 0.3, hard: 0.4 });
        else osc(b, SR, { f: midiHz(m), t0: (bar * 4 + e * 0.5) * spb, dur: 0.4 * spb, gain: 0.24, wave: 'square', a: 0.004, d: 0.08, s: 0.5, r: 0.07 });
      } });
    echo(b, { time: spb * 0.75, fb: 0.3, mix: 0.24 });
    save(path.join('loops', `${genre}-melody-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('melody')); }

  // 5) pad v2 (supersaw cine)
  { const b = mk();
    prog.forEach((c, bar) => { for (const m of c.midis) supersaw(b, { f: midiHz(m), t0: bar * 4 * spb, dur: 4 * spb, gain: 0.085, spread: 20, sub: m === c.midis[0] ? 0.6 : 0, a: 0.25, r: 0.9 }); });
    reverbize(b, { mix: 0.26, decay: 0.8 });
    save(path.join('loops', `${genre}-pad-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('pad')); }

  // 6) pluck v2 (Karplus-Strong melódico)
  { const b = mk();
    const rnd = rndOf(genre.length * 13 + 7);
    prog.forEach((c, bar) => {
      const tones = [...c.midis, c.midis[0] + 12];
      for (let e = 0; e < 8; e++) {
        if (rnd() < 0.22) continue;
        const m = tones[Math.floor(rnd() * tones.length)];
        ks(b, { f: midiHz(m), t0: (bar * 4 + e * 0.5) * spb, dur: 0.9 * spb, gain: 0.4, damp: 0.9965, bright: 0.75 });
      } });
    reverbize(b, { mix: 0.14 });
    save(path.join('loops', `${genre}-pluck-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('pluck')); }

  // 7) arp v2 (semicorcheas sube-baja por el acorde)
  { const b = mk();
    prog.forEach((c, bar) => {
      const seq = [...c.midis, c.midis[0] + 12, c.midis[2], c.midis[1], c.midis[0]];
      for (let st = 0; st < 16; st++) {
        const m = seq[st % seq.length] + (st >= 8 ? 12 : 0);
        ks(b, { f: midiHz(m), t0: (bar * 4 + st * 0.25) * spb, dur: 0.35 * spb, gain: 0.3, damp: 0.995, bright: 0.85 });
      } });
    echo(b, { time: spb * 0.375, fb: 0.28, mix: 0.2 });
    save(path.join('loops', `${genre}-arp-${G.bpm}bpm-${G.key}${G.scale === 'minor' ? 'm' : ''}.wav`), writeWav(normalize(b), SR), meta('arp')); }

  // 8) riser (2 compases: barrido + subida)
  { const risBars = 2, b = mk(risBars);
    const n1 = b.length - 1;
    let lp = 0, ph = 0;
    for (let i = 0; i < n1; i++) {
      const t = i / n1;
      const nz = Math.random() * 2 - 1;
      lp += (0.02 + 0.75 * t * t) * (nz - lp);
      ph += TAU * midiHz(12 * 3 + keyPc) * (1 + 3 * t) / SR;
      b[i] += lp * (0.15 + 0.75 * t) + Math.sin(ph) * 0.14 * t;
    }
    reverbize(b, { mix: 0.2 });
    save(path.join('loops', `${genre}-riser-${G.bpm}bpm.wav`), writeWav(normalize(b), SR),
      { name: `${genre} · riser`, kind: 'loop', role: 'riser', genre, bpm: G.bpm, bars: risBars, key: G.key, scale: G.scale }); }
}

/* ═══════════════ MIDIs de progresiones maestras ═══════════════ */
function writeMid(chords, bpm = 100) {
  const DIV = 480;
  const vlq = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const ev = [];
  const usPerBeat = Math.round(60000000 / bpm);
  ev.push([0, [0xff, 0x51, 0x03, (usPerBeat >> 16) & 255, (usPerBeat >> 8) & 255, usPerBeat & 255]]);
  let t = 0;
  for (const c of chords) {
    const notes = [...c.midis, c.midis[0] - 12];
    for (const m of notes) ev.push([t, [0x90, m, 88]]);
    t += c.len * DIV;
    for (const m of notes) ev.push([t, [0x80, m, 0]]);
  }
  ev.push([t, [0xff, 0x2f, 0x00]]);
  const bytes = [];
  let last = 0;
  for (const [tt, data] of ev) { bytes.push(...vlq(tt - last), ...data); last = tt; }
  const trk = [0x4d, 0x54, 0x72, 0x6b, (bytes.length >> 24) & 255, (bytes.length >> 16) & 255, (bytes.length >> 8) & 255, bytes.length & 255, ...bytes];
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (DIV >> 8) & 255, DIV & 255];
  return Buffer.from([...hdr, ...trk]);
}
const MIDI_IDS = ['axis', 'sensitive', 'doo-wop', 'epic-minor', 'andaluza', 'trap-basic', 'lofi-visc', 'neo-soul', 'reggaeton-1', 'edm-lift', 'circle-4', 'creep'];
for (const id of MIDI_IDS) {
  const exM = expandProgression(id, 0, 'major');
  const first = exM[0]?.roman || 'I';
  const minorMode = first[0] === first[0].toLowerCase() && first.replace(/^b/, '')[0] !== 'I';
  const ex = minorMode ? expandProgression(id, 9, 'minor') : exM;
  save(path.join('midi', `${id}.mid`), writeMid(ex, 100),
    { name: 'MIDI · ' + id, kind: 'midi', prog: ex.map((c) => c.roman).join('–'), key: minorMode ? 'Am' : 'C' });
}

fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ v: 2, generated: new Date().toISOString(), sampleRate: SR, items: index }, null, 1));
fs.writeFileSync(path.join(OUT, 'LEEME.txt'), 'Pack Bytgon v2 PRO: síntesis de estudio (Karplus-Strong, FM, supersaw, FDN)\ngenerada localmente, 100% libre. Cada loop lleva bpm/key/scale/prog en index.json\npara clavarse a tu proyecto. Regenerar: node scripts/gen-music-pack.mjs\n');
console.log(`✓ pack v2: ${index.length} archivos en ${OUT}`);
