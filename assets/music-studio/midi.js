// assets/music-studio/midi.js — Bytgon Music Studio 2 · Standard MIDI File (SMF 0/1) leer y escribir, isomorfo y sin dependencias.
// parseSMF(bytes) → { ppq, tempos:[{tick,bpm}], timeSigs:[{tick,num,den}], keySigs:[{tick,sf,minor}], tracks:[{ name, channel, program, notes:[{tick,dur,midi,vel,ch}], cc:[{tick,ch,n,v}], bends:[{tick,ch,v}] }], durationTicks }
// writeSMF({ ppq, tempos, timeSigs, tracks:[{ name, channel, program, notes }] }) → Uint8Array. Los ticks se re-escalan a PPQ destino con rescaleTicks().
const u8 = (arr) => new Uint8Array(arr);
function vlq(n) { const out = [n & 0x7f]; n >>= 7; while (n > 0) { out.unshift((n & 0x7f) | 0x80); n >>= 7; } return out; }
function be32(n) { return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]; }
function be16(n) { return [(n >>> 8) & 255, n & 255]; }
export function parseSMF(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input.buffer ? input.buffer : input); let pos = 0; const rd32 = () => { const v = ((b[pos] << 24) | (b[pos + 1] << 16) | (b[pos + 2] << 8) | b[pos + 3]) >>> 0; pos += 4; return v; }; const rd16 = () => { const v = (b[pos] << 8) | b[pos + 1]; pos += 2; return v; };
  const tag = String.fromCharCode(b[0], b[1], b[2], b[3]); if (tag !== 'MThd') throw new Error('no es un archivo MIDI (MThd)'); pos = 4; const hlen = rd32(); const format = rd16(); const ntracks = rd16(); const div = rd16(); pos = 8 + hlen;
  let ppq = 480; if (div & 0x8000) { const fps = 256 - (div >> 8), tpf = div & 255; ppq = Math.round(fps * tpf / 2); } else ppq = div || 480;
  const tempos = [], timeSigs = [], keySigs = [], tracks = []; let durationTicks = 0;
  for (let t = 0; t < ntracks && pos + 8 <= b.length; t++) { const ctag = String.fromCharCode(b[pos], b[pos + 1], b[pos + 2], b[pos + 3]); pos += 4; const len = rd32(); const end = pos + len; if (ctag !== 'MTrk') { pos = end; continue; }
    const tr = { name: '', channel: null, program: null, notes: [], cc: [], bends: [], lyrics: [] }; const open = new Map(); let tick = 0, running = 0;
    const vl = () => { let v = 0; for (;;) { const c = b[pos++]; v = (v << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return v; };
    while (pos < end) { tick += vl(); let st = b[pos]; if (st < 0x80) st = running; else { pos++; if (st < 0xf0) running = st; }
      if (st === 0xff) { const type = b[pos++]; const l = vl(); const data = b.subarray(pos, pos + l); pos += l; if (type === 0x51 && l === 3) tempos.push({ tick, bpm: 60e6 / ((data[0] << 16) | (data[1] << 8) | data[2]) }); else if (type === 0x58 && l >= 2) timeSigs.push({ tick, num: data[0], den: 1 << data[1] }); else if (type === 0x59 && l >= 2) keySigs.push({ tick, sf: (data[0] << 24) >> 24, minor: data[1] === 1 }); else if (type === 0x03) tr.name = tr.name || new TextDecoder().decode(data); else if (type === 0x05 || type === 0x01) tr.lyrics.push({ tick, text: new TextDecoder().decode(data) }); continue; }
      if (st === 0xf0 || st === 0xf7) { const l = vl(); pos += l; continue; }
      const ch = st & 0x0f, hi = st & 0xf0; const d1 = b[pos++]; const d2 = hi === 0xc0 || hi === 0xd0 ? 0 : b[pos++];
      if (hi === 0x90 && d2 > 0) { if (tr.channel == null) tr.channel = ch; const k = ch * 128 + d1; if (open.has(k)) { const n = open.get(k); n.dur = Math.max(1, tick - n.tick); } open.set(k, { tick, dur: 0, midi: d1, vel: d2 / 127, ch }); tr.notes.push(open.get(k)); }
      else if (hi === 0x80 || (hi === 0x90 && d2 === 0)) { const k = ch * 128 + d1; const n = open.get(k); if (n) { n.dur = Math.max(1, tick - n.tick); open.delete(k); } }
      else if (hi === 0xb0) tr.cc.push({ tick, ch, n: d1, v: d2 });
      else if (hi === 0xe0) tr.bends.push({ tick, ch, v: ((d2 << 7) | d1) - 8192 });
      else if (hi === 0xc0) { if (tr.program == null) tr.program = d1; }
      durationTicks = Math.max(durationTicks, tick); }
    for (const n of open.values()) if (!n.dur) n.dur = Math.max(1, Math.round(ppq / 4)); tracks.push(tr); pos = end; }
  tempos.sort((a, c) => a.tick - c.tick); timeSigs.sort((a, c) => a.tick - c.tick); if (!tempos.length) tempos.push({ tick: 0, bpm: 120 }); if (!timeSigs.length) timeSigs.push({ tick: 0, num: 4, den: 4 });
  return { format, ppq, tempos, timeSigs, keySigs, tracks: tracks.filter((t) => t.notes.length || t.cc.length || t.name), durationTicks };
}
export const rescaleTicks = (tick, fromPpq, toPpq) => Math.round(tick * toPpq / fromPpq);
export function writeSMF({ ppq = 192, tempos = [{ tick: 0, bpm: 120 }], timeSigs = [{ tick: 0, num: 4, den: 4 }], tracks = [] }) {
  const chunks = []; const meta = []; const ev = (arr, tick, bytes) => arr.push({ tick, bytes });
  for (const t of tempos) { const us = Math.round(60e6 / Math.max(1, t.bpm)); ev(meta, t.tick, [0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255]); }
  for (const s of timeSigs) ev(meta, s.tick, [0xff, 0x58, 4, s.num & 255, Math.round(Math.log2(s.den || 4)) & 255, 24, 8]);
  ev(meta, 0, [0xff, 0x03, ...vlq(6), ...[...'Bytgon'].map((c) => c.charCodeAt(0))]); chunks.push(encodeTrack(meta));
  tracks.forEach((tr, i) => { const evs = []; const ch = Math.max(0, Math.min(15, tr.channel ?? (i === 9 ? 10 : i) % 16)); if (tr.name) { const nb = [...new TextEncoder().encode(String(tr.name).slice(0, 60))]; ev(evs, 0, [0xff, 0x03, ...vlq(nb.length), ...nb]); } if (tr.program != null) ev(evs, 0, [0xc0 | ch, tr.program & 127]);
    for (const n of tr.notes) { const v = Math.max(1, Math.min(127, Math.round((n.vel ?? 0.8) * 127))); const midi = Math.max(0, Math.min(127, Math.round(n.midi))); ev(evs, n.tick, [0x90 | ch, midi, v]); ev(evs, n.tick + Math.max(1, n.dur), [0x80 | ch, midi, 0]); }
    for (const c of tr.cc || []) ev(evs, c.tick, [0xb0 | ch, c.n & 127, c.v & 127]); for (const bd of tr.bends || []) { const v = Math.max(0, Math.min(16383, Math.round(bd.v + 8192))); ev(evs, bd.tick, [0xe0 | ch, v & 127, (v >> 7) & 127]); }
    chunks.push(encodeTrack(evs)); });
  const head = [...'MThd'].map((c) => c.charCodeAt(0)).concat(be32(6), be16(1), be16(chunks.length), be16(ppq)); let total = head.length; for (const c of chunks) total += c.length; const out = new Uint8Array(total); out.set(head, 0); let o = head.length; for (const c of chunks) { out.set(c, o); o += c.length; } return out;
}
function encodeTrack(evs) { evs.sort((a, b) => a.tick - b.tick || (a.bytes[0] & 0xf0) - (b.bytes[0] & 0xf0)); const body = []; let last = 0; for (const e of evs) { body.push(...vlq(Math.max(0, e.tick - last)), ...e.bytes); last = Math.max(last, e.tick); } body.push(0, 0xff, 0x2f, 0); return u8([...'MTrk'].map((c) => c.charCodeAt(0)).concat(be32(body.length), body)); }
/** proyecto mus-2 → SMF (una pista por instrumento con notas de los clips del playlist, o del patrón si patternId) */
export function projectToSMF(p, M, { patternId = null, effective = true } = {}) {
  const ppq = p.ppq || 192; const tracks = []; const byInst = new Map(); const add = (inst, note, tick, pattern, track) => { if (!byInst.has(inst.id)) byInst.set(inst.id, { name: inst.name, channel: inst.role === 'percussive' ? 9 : byInst.size % 15 >= 9 ? byInst.size % 15 + 1 : byInst.size % 15, program: inst.role === 'bass' ? 38 : inst.role === 'harmonic' ? 4 : 80, notes: [] }); const midi = effective ? M.effectiveMidi(p, { note, pattern, track, instrument: inst, tick }) : note.midi; byInst.get(inst.id).notes.push({ tick, dur: note.dur, midi, vel: note.vel }); };
  if (patternId) { const pat = M.findPattern(p, patternId); if (pat) for (const [iid, arr] of Object.entries(pat.notes)) { const inst = M.findInstrument(p, iid); if (inst) for (const n of arr) add(inst, n, n.tick, pat, null); } }
  else for (const t of p.tracks) for (const c of t.clips) { if (c.type !== 'pattern') continue; const pat = M.findPattern(p, c.patternId); if (!pat) continue; for (let off = 0; off < c.dur; off += pat.length) for (const [iid, arr] of Object.entries(pat.notes)) { const inst = M.findInstrument(p, iid); if (!inst) continue; for (const n of arr) { const rel = n.tick - c.offset + off; if (rel < 0 || rel >= c.dur) continue; add(inst, n, c.tick + rel, pat, t); } } }
  for (const tr of byInst.values()) tracks.push(tr);
  return writeSMF({ ppq, tempos: p.tempoMap.map((e) => ({ tick: e.tick, bpm: e.bpm })), timeSigs: p.timeSigMap.map((e) => ({ tick: e.tick, num: e.num, den: e.den })), tracks });
}
