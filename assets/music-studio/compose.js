// assets/music-studio/compose.js — Bytgon Music Studio 2 · compositor algorítmico consciente de tonalidad y progresión
// (batería por estilos, acordes, bajo, arpegios, melodía con motivo), reproducible por semilla, sobre el modelo mus-2 (ticks).
// Lo usan la op `generate` del agente, las plantillas y el botón «Componer» del editor. Isomorfo (sin DOM).
import * as M from './model.js';
import * as H from './harmony.js';
export function rng(seed) { let t = (Number(seed) || 1) >>> 0; return function () { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; }
export function pickWeighted(r, items) { const total = items.reduce((s, x) => s + x[1], 0); let v = r() * total; for (const [it, w] of items) { v -= w; if (v <= 0) return it; } return items[items.length - 1][0]; }
export const DRUM_STYLES = {
  trap: { kick: 'x--x--x---x--x--', snare: '----x-------x---', hat: 'xxxxxxxxxxxxxxxx', openhat: '------x-------x-', hatRolls: true },
  house: { kick: 'x---x---x---x---', snare: '----x-------x---', hat: '--x---x---x---x-', openhat: '--x---x---x---x-', clap: '----x-------x---' },
  techno: { kick: 'x---x---x---x---', snare: '--------x-------', hat: '-x-x-x-x-x-x-x-x', perc: '---x------x-----' },
  edm: { kick: 'x---x---x---x---', clap: '----x-------x---', hat: '-x-x-x-x-x-x-x-x', crash: 'x---------------' },
  reggaeton: { kick: 'x---x---x---x---', snare: '---x--x----x--x-', hat: 'x-x-x-x-x-x-x-x-' },
  reggae: { kick: '--------x-------', snare: '--------x-------', rim: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', openhat: '--x---x---x---x-' },
  hiphop: { kick: 'x-----x---x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-' },
  lofi: { kick: 'x------x--x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-xxx-x-' },
  dnb: { kick: 'x---------x-----', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', ride: 'x---x---x---x---' },
  pop: { kick: 'x-------x---x---', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', clap: '----x-------x---' },
  futurebass: { kick: 'x------x----x---', snare: '----x-------x---', hat: 'xx-xx-xx-xx-xxxx', openhat: '--x-------x-----' },
  ballad: { kick: 'x-------x-------', snare: '----x-------x---', hat: 'x---x---x---x---' },
  rock: { kick: 'x-----x-x-------', snare: '----x-------x---', hat: 'x-x-x-x-x-x-x-x-', crash: 'x---------------' },
  bossa: { kick: 'x--x--x-x--x--x-', rim: '--x--x----x--x--', hat: 'x-x-x-x-x-x-x-x-', shaker: 'xxxxxxxxxxxxxxxx' },
  afrobeat: { kick: 'x--x----x--x--x-', snare: '----x------x----', hat: 'x-xxx-xxx-xxx-xx', perc: '--x---x---x---x-', shaker: 'x-x-x-x-x-x-x-x-' },
};
export const DRUM_STYLE_NAMES = Object.keys(DRUM_STYLES);
const IMPLICIT = { minor: [['i', 'VI', 'III', 'VII'], ['i', 'iv', 'VII', 'III'], ['i', 'VII', 'VI', 'VII'], ['i', 'iv', 'v', 'i'], ['i', 'VI', 'VII', 'v']], major: [['I', 'V', 'vi', 'IV'], ['I', 'IV', 'V', 'IV'], ['vi', 'IV', 'I', 'V'], ['I', 'vi', 'ii', 'V'], ['I', 'iii', 'IV', 'V']] };
/** acorde (rootPc, type, numeral) en un tick del patrón: progresión del proyecto; si no hay, una implícita por compás según la semilla */
export function chordForTick(p, tick, { seed = 7, timeline = null, key: fixedKey = null } = {}) { const tl = timeline || M.chordTimeline(p, { untilTick: tick + 1, voiced: false, key: fixedKey }); const c = M.chordAt(p, tick, tl); if (c) return c; const key = fixedKey || M.keyAt(p, tick); const ts = M.timeSigAt(p, tick); const bar = Math.floor(tick / (ts.num * (p.ppq || M.PPQ) * 4 / ts.den)); const bank = IMPLICIT[H.isMinorish(key.scale) ? 'minor' : 'major']; const prog = bank[Math.abs(Math.floor(seed)) % bank.length]; const ch = H.numeralToChord(prog[bar % prog.length], key.tonic, key.scale); return { ...ch, tick, implicit: true }; }
/**
 * Genera notas en un patrón para un instrumento. a: {kind:'drums'|'chords'|'bass'|'arp'|'melody', style, bars, seed, density, octave, replace}
 * Devuelve {ok, kind, generated, patternId, instrumentId}. Todas las posiciones en ticks; usa la tonalidad del patrón (keyRef) y la progresión.
 */
export function generateInto(p, a = {}) {
  const pat = M.findPattern(p, a.patternId); if (!pat) return { ok: false, error: 'patrón no encontrado' };
  const inst = M.findInstrument(p, a.instrumentId); if (!inst) return { ok: false, error: 'instrumento no encontrado' };
  const kind = a.kind || (inst.role === 'percussive' ? 'drums' : inst.role === 'bass' ? 'bass' : inst.role === 'harmonic' ? 'chords' : 'melody');
  const seed = a.seed ?? (p.seed || 7); const r = rng(seed); const ppq = p.ppq || M.PPQ; const ts = M.timeSigAt(p, 0); const bpb = ts.num * 4 / ts.den; const B = (beats) => Math.round(beats * ppq);
  const bars = M.clampInt(a.bars || Math.max(1, Math.round(pat.length / (bpb * ppq))) || 4, 1, 128); const totalBeats = bars * bpb;
  const key = pat.keyRef || M.keyAt(p, 0); const tonic = key.tonic, scale = key.scale; const density = M.clamp(a.density ?? 0.6, 0.05, 1);
  const tl = M.chordTimeline(p, { untilTick: B(totalBeats) + 1, voiced: false, key }); const chordFor = (beat) => chordForTick(p, B(beat), { seed, timeline: tl, key }); // todo en el espacio de la tonalidad de referencia del patrón (keyRef)
  const notes = []; const push = (beat, lenBeats, midi, vel, extra = {}) => notes.push(M.makeNote({ tick: B(beat), dur: Math.max(1, B(lenBeats)), midi: M.clamp(Math.round(midi), 0, 127), vel: M.clamp(vel, 0.05, 1), ...extra }));
  if (kind === 'drums') {
    const style = DRUM_STYLES[a.style] || DRUM_STYLES[pickWeighted(r, [['trap', 2], ['house', 2], ['pop', 2], ['hiphop', 1], ['edm', 1]])];
    for (const [pad, patStr] of Object.entries(style)) { if (pad === 'hatRolls') continue; const midi = M.DRUM_PITCHES[pad] ?? M.DRUM_PITCHES.perc; for (let bar = 0; bar < bars; bar++) { for (let i = 0; i < 16; i++) { if (patStr[i % patStr.length] !== 'x') continue; if (r() > 0.85 + density * 0.15) continue; const vel = pad === 'hat' ? 0.5 + 0.25 * (i % 4 === 0 ? 1 : r()) : i % 8 === 0 ? 0.95 : 0.8 + 0.15 * r(); push(bar * bpb + i * 0.25, 0.25, midi, vel); } if (style.hatRolls && r() < 0.6) { const st = bar * bpb + (bpb - 1) + 0.5; const div = pickWeighted(r, [[8, 2], [6, 1], [12, 1]]); for (let k = 0; k < div / 2; k++) push(st + k * (1 / (div / 2)) * 0.5, 0.1, M.DRUM_PITCHES.hat, 0.4 + 0.4 * (k / (div / 2))); } } }
  } else if (kind === 'chords') {
    const baseOct = M.clampInt(a.octave ?? 4, 1, 7); const rhythm = a.style === 'stabs' ? [0, 1.5, 3] : a.style === 'pump' ? [0, 1, 2, 3] : a.style === 'offbeat' ? [0.5, 1.5, 2.5, 3.5] : [0]; const voiced = H.voiceLead(Array.from({ length: bars }, (_, bar) => chordFor(bar * bpb)), { range: [(baseOct + 1) * 12 - 5, (baseOct + 2) * 12 + 7] });
    for (let bar = 0; bar < bars; bar++) { const beat0 = bar * bpb; const ch = voiced[bar]; let mids = ch.notes.slice(); if (r() < 0.35 && H.CHORD_TYPES[ch.type] && H.CHORD_TYPES[ch.type].length === 3) { const rootMidi = mids.find((m) => H.mod12(m) === ch.rootPc) ?? mids[0]; let sev = rootMidi + H.diatonicSeventh(ch.rootPc, ch.type, tonic, scale); while (sev > Math.max(...mids) + 7) sev -= 12; mids.push(sev); } for (const rb of rhythm) { if (rb >= bpb) continue; const len = a.style === 'stabs' ? 0.5 : a.style === 'pump' ? 0.9 : a.style === 'offbeat' ? 0.45 : bpb; mids.forEach((m, vi) => push(beat0 + rb, len, m, 0.62 + 0.06 * vi + 0.08 * r())); } }
  } else if (kind === 'bass') {
    const baseOct = M.clampInt(a.octave ?? 2, 0, 4); const patStyle = a.style || pickWeighted(r, [['pulse', 2], ['offbeat', 2], ['walk', 1], ['long', 1], ['reggae', 1]]);
    for (let bar = 0; bar < bars; bar++) { const beat0 = bar * bpb; const { rootPc, type } = chordFor(beat0); const root = (baseOct + 1) * 12 + rootPc; const fifth = root + 7, third = root + (H.chordIsMinor(type) ? 3 : 4);
      if (patStyle === 'long') push(beat0, bpb, root, 0.85);
      else if (patStyle === 'offbeat') { for (let b = 0; b < bpb; b++) push(beat0 + b + 0.5, 0.45, root, 0.8); }
      else if (patStyle === 'reggae') { push(beat0, 0.9, root, 0.86); push(beat0 + 1.5, 0.45, fifth, 0.7); push(beat0 + 2, 0.9, root, 0.82); if (r() < 0.6) push(beat0 + 3.5, 0.45, third, 0.68); }
      else if (patStyle === 'walk') { let cur = root; for (let b = 0; b < bpb; b++) { push(beat0 + b, 0.9, cur, 0.82); const dir = r() < 0.5 ? 1 : -1; cur = H.snapToScale(M.clamp(cur + dir * pickWeighted(r, [[1, 2], [2, 2], [3, 1]]), root - 7, root + 9), tonic, scale); } }
      else { for (let i = 0; i < bpb * 2; i++) { if (r() > density + 0.3) continue; const oct8 = i % 4 === 2 && r() < 0.3 ? 12 : 0; push(beat0 + i * 0.5, 0.42, root + oct8, i % 2 === 0 ? 0.88 : 0.7); } } }
  } else if (kind === 'arp') {
    const baseOct = M.clampInt(a.octave ?? 4, 1, 7); const div = a.style === 'fast' ? 0.25 : a.style === 'triplet' ? 1 / 3 : 0.5; const mode = ['up', 'down', 'updown', 'random'].includes(a.style) ? a.style : pickWeighted(r, [['up', 2], ['updown', 2], ['random', 1]]);
    for (let bar = 0; bar < bars; bar++) { const beat0 = bar * bpb; const { rootPc, type } = chordFor(beat0); const mids = H.chordMidis(rootPc, type, baseOct).concat(H.chordMidis(rootPc, type, baseOct + 1).slice(0, 1)); let seq = mids.slice(); if (mode === 'down') seq = mids.slice().reverse(); if (mode === 'updown') seq = mids.concat(mids.slice(1, -1).reverse()); for (let i = 0; i * div < bpb - 1e-9; i++) { const m = mode === 'random' ? mids[Math.floor(r() * mids.length)] : seq[i % seq.length]; push(beat0 + i * div, div * 0.9, M.clamp(m, 24, 108), 0.6 + 0.2 * r()); } }
  } else {
    const baseOct = M.clampInt(a.octave ?? 4, 1, 7); const tonicPc = H.asPc(tonic); let cur = (baseOct + 1) * 12 + tonicPc + (r() < 0.5 ? 0 : 7); const motif = []; { let t = 0; while (t < bpb) { const d = pickWeighted(r, [[0.5, 4], [0.25, density > 0.6 ? 3 : 1], [1, 2], [1.5, 1]]); if (t + d > bpb) break; motif.push([t, d]); t += d + (r() < (1 - density) * 0.5 ? 0.5 : 0); } if (!motif.length) motif.push([0, 1]); }
    for (let bar = 0; bar < bars; bar++) { const beat0 = bar * bpb; const { rootPc, type } = chordFor(beat0); const chordSet = H.chordPcs(rootPc, type); const vary = bar > 0 && r() < 0.4; for (const [t, d] of motif) { if (vary && r() < 0.25) continue; const strong = t % 1 === 0; let target; if (strong && r() < 0.7) { const pc = chordSet[Math.floor(r() * chordSet.length)]; target = cur + (((pc - cur) % 12) + 12) % 12; if (target - cur > 6) target -= 12; } else { target = cur + pickWeighted(r, [[1, 4], [2, 3], [-1, 4], [-2, 3], [4, 1], [-4, 1], [0, 1]]); } target = H.snapToScale(M.clamp(target, baseOct * 12 + 12, (baseOct + 2) * 12 + 16), tonic, scale); cur = target; push(beat0 + t, Math.min(d * 0.95, 2), cur, strong ? 0.8 + 0.12 * r() : 0.6 + 0.15 * r()); } if (bar % 4 === 3) cur = (baseOct + 1) * 12 + tonicPc + (r() < 0.6 ? 0 : 7); }
  }
  if (a.replace !== false) pat.notes[inst.id] = []; pat.notes[inst.id] = (pat.notes[inst.id] || []).concat(notes).sort((x, y) => x.tick - y.tick || x.midi - y.midi); const need = B(totalBeats); if (need > pat.length) pat.length = need;
  return { ok: true, kind, generated: notes.length, patternId: pat.id, instrumentId: inst.id, seed };
}
/* ── plantillas de proyecto (mismas 12 claves que la API antigua + nuevas) ── */
export const TEMPLATES = {
  vacio: { name: 'Vacío', bpm: 120, key: 'A', scale: 'minor' },
  trap: { name: 'Trap', bpm: 140, key: 'C#', scale: 'minor', style: 'trap', numerals: ['i', 'VI', 'III', 'VII'] },
  house: { name: 'House', bpm: 124, key: 'A', scale: 'minor', style: 'house', numerals: ['i', 'VII', 'VI', 'VII'] },
  edm: { name: 'EDM Drop', bpm: 128, key: 'F', scale: 'minor', style: 'edm', numerals: ['i', 'VI', 'III', 'VII'] },
  reggaeton: { name: 'Reggaetón', bpm: 95, key: 'D', scale: 'minor', style: 'reggaeton', numerals: ['i', 'VI', 'VII', 'i'] },
  reggae: { name: 'Reggae roots', bpm: 76, key: 'F', scale: 'major', style: 'reggae', bass: 'reggae', chords: 'offbeat', numerals: ['I', 'IV', 'V', 'IV'] },
  lofi: { name: 'Lo-Fi Chill', bpm: 82, key: 'D', scale: 'dorian', style: 'lofi', numerals: ['i7', 'IV7', 'i7', 'VII'] },
  futurebass: { name: 'Future Bass', bpm: 150, key: 'G', scale: 'major', style: 'futurebass', numerals: ['vi', 'IV', 'I', 'V'] },
  pop: { name: 'Pop', bpm: 100, key: 'C', scale: 'major', style: 'pop', numerals: ['I', 'V', 'vi', 'IV'] },
  hiphop: { name: 'Hip-Hop Boom Bap', bpm: 90, key: 'F#', scale: 'minor', style: 'hiphop', numerals: ['i', 'iv', 'VII', 'III'] },
  dnb: { name: 'Drum & Bass', bpm: 174, key: 'E', scale: 'minor', style: 'dnb', numerals: ['i', 'VI', 'VII', 'v'] },
  cinematic: { name: 'Banda sonora', bpm: 80, key: 'D', scale: 'minor', style: 'ballad', chords: 'pad', numerals: ['i', 'bVI', 'bIII', 'bVII'] },
  ballad: { name: 'Balada', bpm: 72, key: 'G', scale: 'major', style: 'ballad', numerals: ['I', 'vi', 'IV', 'V'] },
  afrobeat: { name: 'Afrobeat', bpm: 104, key: 'E', scale: 'minor', style: 'afrobeat', numerals: ['i', 'iv', 'VII', 'VI'] },
  bossa: { name: 'Bossa nova', bpm: 128, key: 'F', scale: 'major', style: 'bossa', chords: 'stabs', numerals: ['Imaj7', 'ii7', 'V7', 'Imaj7'] },
  a432: { name: 'A = 432 Hz', bpm: 110, key: 'A', scale: 'minor', style: 'ballad', refHz: 432, numerals: ['i', 'VI', 'III', 'VII'] },
};
export function buildTemplate(kind, name, overrides = {}) {
  const t = TEMPLATES[kind] || TEMPLATES.vacio; const p = M.defaultProject({ name: name || t.name, bpm: overrides.bpm || t.bpm, tonic: overrides.key || overrides.tonic || t.key, scale: overrides.scale || t.scale, refHz: overrides.refHz || t.refHz || 440 });
  p.template = kind in TEMPLATES ? kind : 'vacio';
  if (t.style) { const ppq = p.ppq; const ts = M.timeSigAt(p, 0); const bpb = ts.num * 4 / ts.den; const pat = p.patterns[0]; const drums = p.instruments.find((i) => i.kind === 'drums'); const bass = p.instruments.find((i) => i.role === 'bass'); const keys = p.instruments.find((i) => i.role === 'harmonic'); const seed = 12345; p.seed = seed;
    p.progression.numerals = (t.numerals || ['i', 'VI', 'III', 'VII']).slice(); p.progression.durations = p.progression.numerals.map(() => bpb);
    if (drums) generateInto(p, { patternId: pat.id, instrumentId: drums.id, kind: 'drums', style: t.style, bars: 4, seed });
    if (bass) generateInto(p, { patternId: pat.id, instrumentId: bass.id, kind: 'bass', bars: 4, seed, style: t.bass || 'pulse' });
    if (keys) generateInto(p, { patternId: pat.id, instrumentId: keys.id, kind: 'chords', bars: 4, seed, style: t.chords || null });
    const len = 4 * bpb * ppq; p.tracks[0].clips.push(M.makeClip('pattern', { patternId: pat.id, tick: 0, dur: len })); p.loop = { start: 0, end: len, on: true }; }
  return M.normalize(p);
}
