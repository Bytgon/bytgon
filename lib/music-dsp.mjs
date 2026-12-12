// ═══════════════════════════════════════════════════════════════════════════
// lib/music-dsp.mjs — DSP y teoría musical PUROS (Node y navegador) · v51
//
//  • WAV: writeWav / readWavMono (PCM16)
//  • Síntesis: osc, noiseBurst, env, mixInto (para el pack de samples)
//  • Detección: detectBpm (autocorrelación de energía), detectKey
//    (perfiles Krumhansl sobre cromagrama Goertzel) y detectChords
//    (cromagrama POR COMPÁS contra plantillas mayor/menor)
//  • Teoría: SCALES, diatonicChords (la guía de acordes compatibles),
//    keyDiffSemis (clavar un loop a la tonalidad del proyecto)
// Sin dependencias. Compartido por api/music-studio.js, los tests y el editor.
// ═══════════════════════════════════════════════════════════════════════════

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
  harm_minor: [0, 2, 3, 5, 7, 8, 11], dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
  pent_major: [0, 2, 4, 7, 9], pent_minor: [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
export const pcOf = (name) => NOTE_NAMES.indexOf(String(name || 'C').replace(/b/, '#').toUpperCase().slice(0, 2)) >= 0
  ? NOTE_NAMES.indexOf(String(name).toUpperCase().replace('DB', 'C#').replace('EB', 'D#').replace('GB', 'F#').replace('AB', 'G#').replace('BB', 'A#').slice(0, 2))
  : Math.max(0, NOTE_NAMES.indexOf(String(name || 'C')[0]?.toUpperCase() || 'C'));

/* ───────────────────────── teoría: guía de acordes ───────────────────────── */
/** Acordes diatónicos de una tonalidad (la GUÍA de compatibilidad).
 *  Devuelve [{degree, roman, rootPc, root, type}] — type: 'maj'|'min'|'dim'. */
export function diatonicChords(keyPc, scale = 'major') {
  const pcs = SCALES[scale] || SCALES.major;
  const inScale = new Set(pcs.map((x) => (x + keyPc) % 12));
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const out = [];
  for (let d = 0; d < Math.min(7, pcs.length); d++) {
    const rootPc = (keyPc + pcs[d]) % 12;
    const has = (semi) => inScale.has((rootPc + semi) % 12);
    let type = null;
    if (has(4) && has(7)) type = 'maj';
    else if (has(3) && has(7)) type = 'min';
    else if (has(3) && has(6)) type = 'dim';
    if (!type) continue;
    const roman = type === 'maj' ? ROMAN[d] : type === 'min' ? ROMAN[d].toLowerCase() : ROMAN[d].toLowerCase() + '°';
    out.push({ degree: d + 1, roman, rootPc, root: NOTE_NAMES[rootPc], type });
  }
  return out;
}
/** Semitonos mínimos (−6..+5) para llevar la tonalidad de un sample a la del proyecto. */
export function keyDiffSemis(fromPc, toPc) {
  let d = ((toPc - fromPc) % 12 + 12) % 12;
  if (d > 6) d -= 12;
  return d;
}

/* ───────────────────────────── WAV PCM16 ───────────────────────────── */
export function writeWav(samples, sampleRate = 44100, channels = 1) {
  const n = samples.length, bytes = 44 + n * 2;
  const b = Buffer.alloc(bytes);
  b.write('RIFF', 0); b.writeUInt32LE(bytes - 8, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(channels, 22); b.writeUInt32LE(sampleRate, 24);
  b.writeUInt32LE(sampleRate * channels * 2, 28); b.writeUInt16LE(channels * 2, 32);
  b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    b.writeInt16LE((v * 32767) | 0, 44 + i * 2);
  }
  return b;
}
export function readWavMono(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('no es WAV');
  const channels = buf.readUInt16LE(22), sampleRate = buf.readUInt32LE(24), bits = buf.readUInt16LE(34);
  let off = 12;
  while (off < buf.length - 8) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4);
    if (id === 'data') {
      const bytesPer = bits / 8, frames = Math.floor(size / bytesPer / channels);
      const out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let s = 0;
        for (let c = 0; c < channels; c++) {
          const p = off + 8 + (i * channels + c) * bytesPer;
          s += bits === 16 ? buf.readInt16LE(p) / 32768 : bits === 32 ? buf.readFloatLE(p) : (buf.readUInt8(p) - 128) / 128;
        }
        out[i] = s / channels;
      }
      return { data: out, sampleRate };
    }
    off += 8 + size + (size % 2);
  }
  throw new Error('WAV sin data');
}

/* ─────────────────────────── síntesis (pack) ─────────────────────────── */
export const midiHz = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
export function env(t, a, d, s, r, dur) {
  if (t < a) return t / Math.max(1e-4, a);
  if (t < a + d) return 1 + (s - 1) * ((t - a) / Math.max(1e-4, d));
  if (t < dur - r) return s;
  return s * Math.max(0, (dur - t) / Math.max(1e-4, r));
}
/** Añade un tono a un buffer. wave: sine|saw|square|tri. */
export function osc(buf, sr, { f, t0 = 0, dur, gain = 0.3, wave = 'saw', a = 0.005, d = 0.08, s = 0.7, r = 0.08, glideTo = 0, drive = 0 }) {
  const n0 = Math.floor(t0 * sr), n1 = Math.min(buf.length, Math.floor((t0 + dur) * sr));
  let ph = 0;
  for (let i = n0; i < n1; i++) {
    const t = (i - n0) / sr;
    const ff = glideTo ? f + (glideTo - f) * Math.min(1, t / dur) : f;
    ph += (2 * Math.PI * ff) / sr;
    let v = wave === 'sine' ? Math.sin(ph)
      : wave === 'square' ? Math.sign(Math.sin(ph))
      : wave === 'tri' ? Math.asin(Math.sin(ph)) * (2 / Math.PI)
      : ((ph / Math.PI) % 2) - 1; // saw
    if (drive) v = Math.tanh(v * (1 + drive * 4));
    buf[i] += v * gain * env(t, a, d, s, r, dur);
  }
}
export function noiseBurst(buf, sr, { t0 = 0, dur = 0.1, gain = 0.3, hp = 0, lp = 1, decay = 18 }) {
  const n0 = Math.floor(t0 * sr), n1 = Math.min(buf.length, Math.floor((t0 + dur) * sr));
  let lpS = 0, hpS = 0, prev = 0;
  for (let i = n0; i < n1; i++) {
    const t = (i - n0) / sr;
    let v = Math.random() * 2 - 1;
    lpS += lp * (v - lpS); v = lpS;                     // low-pass simple
    hpS += 0.02 + hp * 0.5; const h = v - prev * (hp); prev = v; if (hp) v = h;
    buf[i] += v * gain * Math.exp(-decay * t);
  }
}

/* ─────────────────────── cromagrama (Goertzel) ─────────────────────── */
function chromaOf(data, sr, i0, i1, mLo = 45, mHi = 88, agg = 'sum') {
  const chroma = new Float32Array(12);
  const N = Math.min(8192, i1 - i0);
  if (N < 512) return chroma;
  const wins = [];
  for (let w = i0; w + N <= i1; w += N) {
    const cw = new Float32Array(12);
    for (let midi = mLo; midi <= mHi; midi++) {   // por defecto desde A2 (esquiva bombos)
      const f = midiHz(midi);
      const k = Math.round((f / sr) * N);
      const wr = 2 * Math.PI * k / N;
      const cs = Math.cos(wr), c2 = 2 * cs;
      let s0 = 0, s1 = 0, s2 = 0;
      for (let i = 0; i < N; i++) { s0 = data[w + i] + c2 * s1 - s2; s2 = s1; s1 = s0; }
      const mag = Math.sqrt(Math.max(0, s1 * s1 + s2 * s2 - c2 * s1 * s2));
      cw[midi % 12] += Math.sqrt(mag);
    }
    wins.push(cw);
  }
  if (!wins.length) return chroma;
  if (agg === 'median') {
    for (let pc = 0; pc < 12; pc++) {
      const vals = wins.map((w) => w[pc]).sort((a, b) => a - b);
      chroma[pc] = vals[Math.floor(vals.length / 2)];
    }
  } else {
    for (const w of wins) for (let pc = 0; pc < 12; pc++) chroma[pc] += w[pc];
  }
  return chroma;
}

/* ───────────────────────── detección de KEY ───────────────────────── */
const KRUM_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const KRUM_MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function detectKeyFromChroma(chroma) {
  let best = { score: -1, pc: 0, scale: 'major' };
  for (const [scale, prof] of [['major', KRUM_MAJ], ['minor', KRUM_MIN]]) {
    for (let rot = 0; rot < 12; rot++) {
      let s = 0;
      for (let i = 0; i < 12; i++) s += prof[i] * chroma[(i + rot) % 12];
      if (s > best.score) best = { score: s, pc: rot, scale };
    }
  }
  return { keyPc: best.pc, key: NOTE_NAMES[best.pc], scale: best.scale };
}
export function detectKey(data, sr) {
  return detectKeyFromChroma(chromaOf(data, sr, 0, data.length, 45, 88, 'sum'));
}

/* ───────────────────── detección de ACORDES por compás ───────────────────── */
export function detectChords(data, sr, bpm, { beatsPerBar = 4, maxBars = 64 } = {}) {
  const spb = (60 / Math.max(40, Math.min(220, bpm))) * sr;   // samples por beat
  const bar = spb * beatsPerBar;
  const nBars = Math.min(maxBars, Math.max(1, Math.floor(data.length / bar)));
  const out = [];
  for (let b = 0; b < nBars; b++) {
    const ch = chromaOf(data, sr, Math.floor(b * bar), Math.floor((b + 1) * bar), 41, 88, 'median');
    const sum = ch.reduce((a, x) => a + x, 0) || 1;
    let best = { score: -1, root: 0, type: 'maj' };
    for (let root = 0; root < 12; root++) {
      for (const [type, ivs] of [['maj', [0, 4, 7]], ['min', [0, 3, 7]]]) {
        let s = 0;
        for (const iv of ivs) s += ch[(root + iv) % 12];
        s -= 0.35 * (sum - s) / 9;                            // penaliza energía fuera de la tríada
        if (s > best.score) best = { score: s, root, type };
      }
    }
    out.push({ start: b * beatsPerBar, len: beatsPerBar, root: NOTE_NAMES[best.root], rootPc: best.root, type: best.type, conf: Math.round(100 * best.score / sum) / 100 });
  }
  // compacta compases repetidos consecutivos
  const compact = [];
  for (const c of out) {
    const last = compact[compact.length - 1];
    if (last && last.root === c.root && last.type === c.type) last.len += c.len;
    else compact.push({ ...c });
  }
  return { bars: nBars, chords: compact, raw: out };
}

/* ─────────────────────────── detección de BPM ─────────────────────────── */
export function detectBpm(data, sr, { min = 60, max = 190 } = {}) {
  const hop = Math.floor(sr / 100);                            // envolvente a 100 Hz
  const env100 = new Float32Array(Math.floor(data.length / hop));
  for (let i = 0; i < env100.length; i++) {
    let s = 0;
    for (let j = i * hop; j < (i + 1) * hop && j < data.length; j++) s += data[j] * data[j];
    env100[i] = Math.sqrt(s / hop);
  }
  const onset = new Float32Array(env100.length);
  for (let i = 1; i < env100.length; i++) onset[i] = Math.max(0, env100[i] - env100[i - 1]);
  let best = { bpm: 120, score: -1 };
  for (let bpm = min; bpm <= max; bpm += 0.5) {
    const lag = Math.round(6000 / bpm);                        // frames de 10ms por beat
    let s = 0, n = 0;
    for (let i = 0; i + lag < onset.length; i++) { s += onset[i] * onset[i + lag]; n++; }
    s = n ? s / n : 0;
    if (s > best.score) best = { bpm, score: s };
  }
  // dobla/mitad hacia 80-160 si procede
  let bpm = best.bpm;
  if (bpm < 80 && bpm * 2 <= max) bpm *= 2;
  if (bpm > 160 && bpm / 2 >= min) bpm /= 2;
  return { bpm: Math.round(bpm * 2) / 2 };
}

/* análisis todo-en-uno */
export function analyzeAudio(data, sr, { bpmHint } = {}) {
  const { bpm } = bpmHint ? { bpm: bpmHint } : detectBpm(data, sr);
  const key = detectKey(data, sr);
  const ch = detectChords(data, sr, bpm);
  return { bpm, ...key, chords: ch.chords, bars: ch.bars };
}

/* ═══════════════════ v52 · CAMELOT WHEEL ═══════════════════ */
// Rueda Camelot: 1A..12A (menores) · 1B..12B (mayores). 8B=C mayor, 8A=La menor.
const CAMELOT_MAJ_PCS = [11, 6, 1, 8, 3, 10, 5, 0, 7, 2, 9, 4];   // 1B=B ... 8B=C ... 12B=E
export function camelotOf(keyPc, scale = 'major') {
  const minor = String(scale).includes('min');
  const majPc = minor ? (keyPc + 3) % 12 : keyPc;       // relativo mayor
  const num = CAMELOT_MAJ_PCS.indexOf(((majPc % 12) + 12) % 12) + 1;
  return num + (minor ? 'A' : 'B');
}
export function camelotToKey(code) {
  const m = /^(\d{1,2})([ABab])$/.exec(String(code || '').trim());
  if (!m) return null;
  const num = Math.min(12, Math.max(1, +m[1]));
  const majPc = CAMELOT_MAJ_PCS[num - 1];
  const minor = m[2].toUpperCase() === 'A';
  const pc = minor ? (majPc + 9) % 12 : majPc;
  return { keyPc: pc, rootPc: pc, scale: minor ? 'minor' : 'major', code: num + (minor ? 'A' : 'B') };
}
export function camelotNeighbors(code) {
  const k = camelotToKey(code); if (!k) return null;
  const num = +String(code).slice(0, -1), L = String(code).slice(-1).toUpperCase();
  const wrap = (n) => ((n - 1 + 12) % 12) + 1;
  return { same: num + L, relative: num + (L === 'A' ? 'B' : 'A'),
           down: wrap(num - 1) + L, up: wrap(num + 1) + L,
           diagUp: wrap(num + 1) + (L === 'A' ? 'B' : 'A'), diagDown: wrap(num - 1) + (L === 'A' ? 'B' : 'A') };
}

/* ═══════════ v52 · ROMANOS EXTENDIDOS (maj7/m7/7/sus/dim/aug/add9) ═══════════ */
export const CHORD_IVS = { maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8],
  maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], dom7: [0, 4, 7, 10], sus2: [0, 2, 7], sus4: [0, 5, 7],
  add9: [0, 4, 7, 14], m_add9: [0, 3, 7, 14], dim7: [0, 3, 6, 9], m7b5: [0, 3, 6, 10] };
const ROMAN_VAL = { I: 0, II: 1, III: 2, IV: 3, V: 4, VI: 5, VII: 6 };
/** parseRoman("bVII"|"ii"|"V7"|"IVmaj7"|"vsus4"...) sobre una tonalidad → acorde. */
export function parseRoman(sym, keyPc, scale = 'major') {
  const s = String(sym || '').trim().replace(/º/g, '°');
  const m = /^(b|#)?([ivIV]+)(°7|°|dim7|dim|aug|\+|maj7|m7b5|m7|7|sus2|sus4|add9)?$/.exec(s);
  if (!m) return null;
  const acc = m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0;
  const deg = ROMAN_VAL[m[2].toUpperCase()];
  if (deg == null) return null;
  const pcs = SCALES[scale] || SCALES.major;
  const rootPc = ((keyPc + (pcs[deg] ?? SCALES.major[deg]) + acc) % 12 + 12) % 12;
  const isLower = m[2] === m[2].toLowerCase();
  let q = m[3] || (isLower ? 'min' : 'maj');
  const map = { '°': 'dim', '°7': 'dim7', dim: 'dim', dim7: 'dim7', aug: 'aug', '+': 'aug',
    maj7: 'maj7', m7: 'min7', m7b5: 'm7b5', 7: isLower ? 'min7' : 'dom7',
    sus2: 'sus2', sus4: 'sus4', add9: isLower ? 'm_add9' : 'add9', min: 'min', maj: 'maj' };
  q = map[q] || q;
  return { degree: deg + 1, flat: acc, rootPc, quality: q,
           ivs: CHORD_IVS[q] || CHORD_IVS.maj, root: NOTE_NAMES[rootPc] };
}
export function chordMidisOf(rootPc, quality = 'maj', oct = 4) {
  const ivs = CHORD_IVS[quality] || CHORD_IVS.maj;
  const base = 12 * (oct + 1) + (((rootPc % 12) + 12) % 12);
  return ivs.map((iv) => base + iv);
}

/* ═══════════ v52 · LUFS integrado (ITU-R BS.1770 aprox mono) ═══════════ */
export function lufsIntegrated(data, sr) {
  const bq = (b0, b1, b2, a1, a2) => { let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    return (x) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; }; };
  // coeficientes del estándar @48k (aprox suficiente a otras sr para medición relativa)
  const f1 = bq(1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
  const f2 = bq(1.0, -2.0, 1.0, -1.99004745483398, 0.99007225036621);
  const blockN = Math.max(1, Math.round(0.4 * sr)), hopN = Math.max(1, Math.round(0.1 * sr));
  const w = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) w[i] = f2(f1(data[i]));
  const blocks = [];
  for (let i = 0; i + blockN <= w.length; i += hopN) {
    let s = 0; for (let j = i; j < i + blockN; j++) s += w[j] * w[j];
    blocks.push(-0.691 + 10 * Math.log10(s / blockN + 1e-12));
  }
  if (!blocks.length) return -70;
  const mean = (arr) => -0.691 + 10 * Math.log10(arr.reduce((a, l) => a + Math.pow(10, (l + 0.691) / 10), 0) / arr.length);
  const abs = blocks.filter((l) => l > -70);
  if (!abs.length) return -70;
  const gate = mean(abs) - 10;
  const rel = abs.filter((l) => l > gate);
  return Math.round(mean(rel.length ? rel : abs) * 10) / 10;
}
export function peakDb(data) { let p = 0; for (let i = 0; i < data.length; i++) { const a = Math.abs(data[i]); if (a > p) p = a; } return Math.round(20 * Math.log10(p + 1e-9) * 10) / 10; }

/* ═══════════ v52 · segmentación de notas (editor vocal nota a nota) ═══════════ */
function pitchAt(data, sr, i0, N = 1024) {
  const maxL = Math.floor(sr / 70), minL = Math.floor(sr / 800);
  let e = 0; for (let i = i0; i < i0 + N; i++) e += data[i] * data[i];
  if (e / N < 1e-6) return 0;
  const scores = new Float32Array(maxL + 1);
  let best = -1;
  for (let lag = minL; lag <= maxL; lag++) {
    let s = 0;
    for (let i = i0; i < i0 + N; i++) s += data[i] * data[i + lag];
    scores[lag] = s;
    if (s > best) best = s;
  }
  if (best <= 0) return 0;
  for (let lag = minL + 1; lag < maxL; lag++) {      // fundamental primero:
    if (scores[lag] >= 0.95 * best &&
        scores[lag] >= scores[lag - 1] && scores[lag] >= scores[lag + 1]) {
      const a = scores[lag - 1], b = scores[lag], c = scores[lag + 1];
      const den = a - 2 * b + c;
      const d = den ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * den))) : 0;
      return sr / (lag + d);                          // pico local + parábola sub-muestra
    }
  }
  return 0;
}
export function segmentPitchNotes(data, sr, { hop = 0.03, minDur = 0.09 } = {}) {
  const H = Math.max(64, Math.floor(hop * sr)), N = 1024;
  const frames = [];
  for (let i = 0; i + N + Math.floor(sr / 70) < data.length; i += H) {
    const f = pitchAt(data, sr, i, N);
    frames.push({ t: i / sr, midi: f > 0 ? 69 + 12 * Math.log2(f / 440) : 0 });
  }
  const segs = []; let cur = null;
  for (const fr of frames) {
    if (fr.midi <= 0) { if (cur) { segs.push(cur); cur = null; } continue; }
    if (cur && Math.abs(fr.midi - cur.mAvg) < 0.7) {
      cur.t1 = fr.t + hop; cur.samples.push(fr.midi);
      cur.mAvg = cur.samples.reduce((a, b) => a + b, 0) / cur.samples.length;
    } else { if (cur) segs.push(cur); cur = { t0: fr.t, t1: fr.t + hop, samples: [fr.midi], mAvg: fr.midi }; }
  }
  if (cur) segs.push(cur);
  return segs.filter((s) => s.t1 - s.t0 >= minDur).map((s) => {
    const arr = [...s.samples].sort((a, b) => a - b);
    const med = arr[Math.floor(arr.length / 2)];
    const midi = Math.round(med);
    return { t0: Math.round(s.t0 * 1000) / 1000, t1: Math.round(s.t1 * 1000) / 1000, midi,
             note: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1),
             cents: Math.round((med - midi) * 100) };
  });
}
