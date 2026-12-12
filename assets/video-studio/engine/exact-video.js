// assets/video-studio/engine/exact-video.js — Bytgon Video Studio 3 (v208) · fotogramas EXACTOS y en secuencia para el render
// =====================================================================================
// La página de render (motor «navegador» y el opcional) pedía cada fotograma BUSCANDO en un <video>: cada búsqueda vuelve al
// fotograma clave anterior y decodifica hasta el pedido (~350 ms por fotograma con un 1080×1920 a 30 Mb/s) y depende de la
// precisión de búsqueda del navegador. Aquí se lee el MP4/MOV directamente (tablas de muestras del átomo moov), se decodifica
// con WebCodecs UNA vez cada fotograma, en orden, y se entrega el que toca: el último cuya marca de presentación ≤ t, que es
// exactamente el que enseña un <video> en ese instante (la regla del visor).
// Alcance deliberado: MP4/MOV no fragmentado, H.264 / HEVC / VP9 / AV1 de 8 bits, sin rotación en la pista y con una sola
// edición. Todo lo demás lanza un error al abrir y el proveedor de medios usa el <video> de siempre para ese medio.
// =====================================================================================
const u32 = (b, o) => (b[o] * 16777216) + (b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]);
const u64 = (b, o) => u32(b, o) * 4294967296 + u32(b, o + 4);
const i32 = (b, o) => { const v = u32(b, o); return v > 0x7fffffff ? v - 4294967296 : v; };
const i64 = (b, o) => { const hi = i32(b, o), lo = u32(b, o + 4); return hi * 4294967296 + lo; };
const fourcc = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const hex2 = (n) => n.toString(16).padStart(2, '0');
class Unsupported extends Error { constructor(m) { super(m); this.unsupported = true; } }
/** lector por rangos HTTP con ventana de lectura adelantada */
class RangeReader {
  constructor(url) { this.url = url; this.size = null; this.buf = null; this.start = 0; }
  async fetchRange(a, b) { const r = await fetch(this.url, { headers: { Range: `bytes=${a}-${b}` } }); if (r.status !== 206 && r.status !== 200) throw new Error('HTTP ' + r.status); const cr = r.headers.get('Content-Range'); const m = cr && /\/(\d+)\s*$/.exec(cr); if (m) this.size = Number(m[1]); const data = new Uint8Array(await r.arrayBuffer()); if (r.status === 200) { /* el servidor no admite rangos: el archivo entero, una sola vez */ this.full = data; this.size = data.length; return data.subarray(a, Math.min(data.length, b + 1)); } return data; }
  async read(off, len, ahead = 0) { if (this.full) { if (off + len > this.full.length) throw new Error('lectura fuera del archivo'); return this.full.subarray(off, off + len); } if (this.buf && off >= this.start && off + len <= this.start + this.buf.length) return this.buf.subarray(off - this.start, off - this.start + len); const end = Math.min((this.size ?? Infinity) - 1, off + Math.max(len, ahead) - 1); const data = await this.fetchRange(off, end); this.buf = data; this.start = off; if (data.length < len) throw new Error('lectura corta'); return data.subarray(0, len); }
}
function children(b, start, end) { const out = []; let p = start; while (p + 8 <= end) { let size = u32(b, p); const type = fourcc(b, p + 4); let hdr = 8; if (size === 1) { size = u64(b, p + 8); hdr = 16; } else if (size === 0) size = end - p; if (size < hdr || p + size > end) break; out.push({ type, start: p + hdr, end: p + size }); p += size; } return out; }
const find = (list, type) => list.find((x) => x.type === type) || null;
function hevcCodec(type, c) { const space = ['', 'A', 'B', 'C'][c[1] >> 6]; const tier = (c[1] >> 5) & 1; const profile = c[1] & 31; let compat = u32(c, 2), rev = 0; for (let i = 0; i < 32; i++) { rev = (rev * 2) + (compat & 1); compat = Math.floor(compat / 2); } const cons = [...c.subarray(6, 12)]; while (cons.length && cons[cons.length - 1] === 0) cons.pop(); return `${type}.${space}${profile}.${rev.toString(16)}.${tier ? 'H' : 'L'}${c[12]}${cons.length ? '.' + cons.map((x) => x.toString(16)).join('.') : ''}`; }
/** analiza moov → { codec, description, width, height, samples:{offset,size,pts,dur,sync}, order, colorSpace } */
function parseMoov(b, start, end) {
  const top = children(b, start, end); if (find(top, 'mvex')) throw new Unsupported('MP4 fragmentado'); const mvhd = find(top, 'mvhd'); if (!mvhd) throw new Unsupported('sin mvhd'); const movieScale = b[mvhd.start] === 1 ? u32(b, mvhd.start + 20) : u32(b, mvhd.start + 12);
  for (const trak of top.filter((x) => x.type === 'trak')) {
    const tk = children(b, trak.start, trak.end); const mdia = find(tk, 'mdia'); if (!mdia) continue; const md = children(b, mdia.start, mdia.end); const hdlr = find(md, 'hdlr'); if (!hdlr || fourcc(b, hdlr.start + 8) !== 'vide') continue;
    const tkhd = find(tk, 'tkhd'); if (tkhd) { const mo = tkhd.start + (b[tkhd.start] === 1 ? 52 : 40); const a = i32(b, mo), bb = i32(b, mo + 4), c = i32(b, mo + 12), d = i32(b, mo + 16); if (a !== 0x10000 || bb !== 0 || c !== 0 || d !== 0x10000) throw new Unsupported('pista con rotación'); }
    const mdhd = find(md, 'mdhd'); const scale = b[mdhd.start] === 1 ? u32(b, mdhd.start + 20) : u32(b, mdhd.start + 12); if (!scale) throw new Unsupported('timescale 0');
    let mediaStart = 0, delay = 0; const edts = find(tk, 'edts'); if (edts) { const elst = find(children(b, edts.start, edts.end), 'elst'); if (elst) { const v = b[elst.start]; const n = u32(b, elst.start + 4); let p = elst.start + 8; let real = 0; for (let i = 0; i < n; i++) { const dur = v === 1 ? u64(b, p) : u32(b, p); const mt = v === 1 ? i64(b, p + 8) : i32(b, p + 4); p += v === 1 ? 20 : 12; if (mt < 0) { if (real === 0) delay += dur / movieScale; continue; } real++; if (real === 1) mediaStart = mt; } if (real > 1) throw new Unsupported('lista de ediciones múltiple'); } }
    const minf = find(md, 'minf'); const stbl = minf && find(children(b, minf.start, minf.end), 'stbl'); if (!stbl) throw new Unsupported('sin stbl'); const st = children(b, stbl.start, stbl.end);
    const stsd = find(st, 'stsd'); const entry = children(b, stsd.start + 8, stsd.end)[0]; if (!entry) throw new Unsupported('sin descripción de muestra'); const width = (b[entry.start + 24] << 8) | b[entry.start + 25], height = (b[entry.start + 26] << 8) | b[entry.start + 27]; const sub = children(b, entry.start + 78, entry.end);
    let codec = null, description = null; const t = entry.type;
    if (t === 'avc1' || t === 'avc3') { const c = find(sub, 'avcC'); if (!c) throw new Unsupported('sin avcC'); const d = b.subarray(c.start, c.end); if (![66, 77, 88, 100].includes(d[1])) throw new Unsupported('perfil H.264 ' + d[1]); codec = `${t}.${hex2(d[1])}${hex2(d[2])}${hex2(d[3])}`; description = d.slice(); }
    else if (t === 'hvc1' || t === 'hev1') { const c = find(sub, 'hvcC'); if (!c) throw new Unsupported('sin hvcC'); const d = b.subarray(c.start, c.end); if ((d[17] & 7) !== 0) throw new Unsupported('HEVC de más de 8 bits'); codec = hevcCodec(t, d); description = d.slice(); }
    else if (t === 'vp09') { const c = find(sub, 'vpcC'); if (!c) throw new Unsupported('sin vpcC'); const d = b.subarray(c.start + 4, c.end); if ((d[2] >> 4) !== 8) throw new Unsupported('VP9 de más de 8 bits'); codec = `vp09.${String(d[0]).padStart(2, '0')}.${String(d[1]).padStart(2, '0')}.08`; }
    else if (t === 'av01') { const c = find(sub, 'av1C'); if (!c) throw new Unsupported('sin av1C'); const d = b.subarray(c.start, c.end); if (d[2] & 0x40) throw new Unsupported('AV1 de más de 8 bits'); codec = `av01.${d[1] >> 5}.${String(d[1] & 31).padStart(2, '0')}${d[2] & 0x80 ? 'H' : 'M'}.08`; description = d.slice(); }
    else throw new Unsupported('códec ' + t);
    let colorSpace = null; const colr = find(sub, 'colr'); if (colr && fourcc(b, colr.start) === 'nclx') { const P = { 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020' }, T = { 1: 'bt709', 6: 'smpte170m', 13: 'iec61966-2-1', 16: 'pq', 18: 'hlg' }, X = { 0: 'rgb', 1: 'bt709', 5: 'bt470bg', 6: 'smpte170m', 9: 'bt2020-ncl' }; const pr = (b[colr.start + 4] << 8) | b[colr.start + 5], tr = (b[colr.start + 6] << 8) | b[colr.start + 7], mx = (b[colr.start + 8] << 8) | b[colr.start + 9]; if (tr === 16 || tr === 18) throw new Unsupported('HDR'); colorSpace = { primaries: P[pr] || null, transfer: T[tr] || null, matrix: X[mx] || null, fullRange: !!(b[colr.start + 10] & 0x80), declared: true }; }
    /* tablas de muestras */
    const stsz = find(st, 'stsz'); const uniform = u32(b, stsz.start + 4); const N = u32(b, stsz.start + 8); if (!N) throw new Unsupported('sin muestras'); const size = new Uint32Array(N); if (uniform) size.fill(uniform); else for (let i = 0; i < N; i++) size[i] = u32(b, stsz.start + 12 + i * 4);
    const co = find(st, 'stco') || find(st, 'co64'); const co64 = co.type === 'co64'; const nChunks = u32(b, co.start + 4); const chunkOff = new Float64Array(nChunks); for (let i = 0; i < nChunks; i++) chunkOff[i] = co64 ? u64(b, co.start + 8 + i * 8) : u32(b, co.start + 8 + i * 4);
    const stsc = find(st, 'stsc'); const nsc = u32(b, stsc.start + 4); const offset = new Float64Array(N); { let s = 0; for (let e = 0; e < nsc && s < N; e++) { const first = u32(b, stsc.start + 8 + e * 12), per = u32(b, stsc.start + 12 + e * 12); const next = e + 1 < nsc ? u32(b, stsc.start + 8 + (e + 1) * 12) : nChunks + 1; for (let ch = first; ch < next && s < N; ch++) { let o = chunkOff[ch - 1]; for (let k = 0; k < per && s < N; k++) { offset[s] = o; o += size[s]; s++; } } } if (s < N) throw new Unsupported('stsc incompleto'); }
    const stts = find(st, 'stts'); const dts = new Float64Array(N), dur = new Float64Array(N); { let s = 0, tt = 0; const n = u32(b, stts.start + 4); for (let e = 0; e < n && s < N; e++) { const cnt = u32(b, stts.start + 8 + e * 8), delta = u32(b, stts.start + 12 + e * 8); for (let k = 0; k < cnt && s < N; k++) { dts[s] = tt; dur[s] = delta; tt += delta; s++; } } }
    const ctts = find(st, 'ctts'); const pts = new Float64Array(N); if (ctts) { const v = b[ctts.start]; let s = 0; const n = u32(b, ctts.start + 4); for (let e = 0; e < n && s < N; e++) { const cnt = u32(b, ctts.start + 8 + e * 8), off = v === 1 ? i32(b, ctts.start + 12 + e * 8) : u32(b, ctts.start + 12 + e * 8); for (let k = 0; k < cnt && s < N; k++) { pts[s] = (dts[s] + off - mediaStart) / scale + delay; s++; } } for (; s < N; s++) pts[s] = (dts[s] - mediaStart) / scale + delay; } else for (let s = 0; s < N; s++) pts[s] = (dts[s] - mediaStart) / scale + delay;
    const stss = find(st, 'stss'); const sync = new Uint8Array(N); if (stss) { const n = u32(b, stss.start + 4); for (let i = 0; i < n; i++) { const k = u32(b, stss.start + 8 + i * 4) - 1; if (k >= 0 && k < N) sync[k] = 1; } } else sync.fill(1); if (!sync[0]) sync[0] = 1;
    for (let s = 0; s < N; s++) dur[s] /= scale;
    const order = Array.from({ length: N }, (_, i) => i).sort((x, y) => pts[x] - pts[y] || x - y); const ptsSorted = new Float64Array(N); const rank = new Uint32Array(N); order.forEach((s, r) => { ptsSorted[r] = pts[s]; rank[s] = r; });
    return { codec, description, width, height, colorSpace, N, offset, size, pts, dur, sync, order, ptsSorted, rank };
  }
  throw new Unsupported('sin pista de vídeo');
}
export class ExactVideo {
  /** abre el archivo (lanza si no se puede leer así: el llamador vuelve al <video>) */
  static async open(url, { meta = null } = {}) {
    if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') throw new Unsupported('WebCodecs no disponible');
    const rd = new RangeReader(url); let pos = 0, moov = null; const head = await rd.read(0, 16, 64); if (!['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip', 'styp'].includes(fourcc(head, 4))) throw new Unsupported('no es MP4/MOV');
    for (let guard = 0; guard < 64; guard++) { if (rd.size != null && pos + 8 > rd.size) break; const h = await rd.read(pos, Math.min(16, (rd.size ?? 1e15) - pos), 64); let size = u32(h, 0); const type = fourcc(h, 4); let hdr = 8; if (size === 1) { size = u64(h, 8); hdr = 16; } else if (size === 0) size = rd.size - pos; if (type === 'moof') throw new Unsupported('MP4 fragmentado'); if (type === 'moov') { if (size > 96e6) throw new Unsupported('moov enorme'); const all = await rd.read(pos, size, size); moov = parseMoov(all, hdr, size); break; } if (size < hdr) throw new Unsupported('caja inválida'); pos += size; }
    if (!moov) throw new Unsupported('sin moov');
    /* espacio de color: si el archivo no lo declara se aplica la misma regla que el visor y el compilador (bt709 a partir de 720 px) */
    let cs = moov.colorSpace && moov.colorSpace.matrix ? { primaries: moov.colorSpace.primaries || 'bt709', transfer: moov.colorSpace.transfer || 'bt709', matrix: moov.colorSpace.matrix, fullRange: moov.colorSpace.fullRange } : null;
    if (!cs && meta && !meta.colorspace) { const k = (meta.height || moov.height) >= 720 ? 'bt709' : 'smpte170m'; cs = { primaries: k, transfer: k, matrix: k, fullRange: false }; }
    const config = { codec: moov.codec, codedWidth: moov.width, codedHeight: moov.height, hardwareAcceleration: 'prefer-software', ...(moov.description ? { description: moov.description } : {}), ...(cs ? { colorSpace: cs } : {}) };
    let sup = null; try { sup = await VideoDecoder.isConfigSupported(config); } catch {} if (!sup || !sup.supported) { const c2 = { ...config }; delete c2.hardwareAcceleration; try { sup = await VideoDecoder.isConfigSupported(c2); } catch {} if (!sup || !sup.supported) throw new Unsupported('el navegador no decodifica ' + moov.codec); delete config.hardwareAcceleration; }
    const ev = new ExactVideo(); Object.assign(ev, { url, rd, m: moov, config, meta, fed: 0, floor: 0, out: [], cur: null, flushed: false, flushDone: false, error: null, waiters: [], version: 0, decoded: 0, restarts: 0 }); ev.rd.buf = null; ev.start(); return ev;
  }
  start() { this.dec = new VideoDecoder({ output: (f) => { const r = this.tsRank.get(f.timestamp); if (r == null) { f.close(); return; } this.out.push({ rank: r, frame: f }); this.decoded++; this.wake(); }, error: (e) => { this.error = e; this.wake(); } }); this.dec.configure(this.config); if (!this.tsRank) { this.tsRank = new Map(); for (let s = 0; s < this.m.N; s++) this.tsRank.set(Math.round(this.m.pts[s] * 1e6), this.m.rank[s]); } }
  wake() { const w = this.waiters; this.waiters = []; for (const f of w) f(); }
  wait(ms = 4000) { return new Promise((res) => { const t = setTimeout(res, ms); this.waiters.push(() => { clearTimeout(t); res(); }); }); }
  /** puesto (en orden de presentación) del fotograma visible en el instante s */
  rankAt(s) { const a = this.m.ptsSorted; let lo = 0, hi = a.length - 1, ans = 0; const x = s + 1e-7; while (lo <= hi) { const mid = (lo + hi) >> 1; if (a[mid] <= x) { ans = mid; lo = mid + 1; } else hi = mid - 1; } return ans; }
  restart(from) { for (const o of this.out) { try { o.frame.close(); } catch {} } this.out = []; try { this.dec.reset(); this.dec.configure(this.config); } catch { try { this.dec.close(); } catch {} this.start(); } this.fed = from; this.floor = this.m.rank[from]; this.flushed = false; this.flushDone = false; this.restarts++; }
  keyBefore(i) { const s = this.m.sync; let k = i; while (k > 0 && !s[k]) k--; return k; }
  /** VideoFrame del instante s (propiedad de este objeto: válido hasta la siguiente petición).
   *  `floor` = primer puesto que aún puede salir sin volver atrás: lo anterior ya se entregó y se soltó. */
  async frameAt(s) {
    if (this.error) throw this.error; const m = this.m; const want = this.rankAt(s); if (this.cur && this.cur.rank === want) return this.cur.frame; const target = m.order[want];
    const have = () => this.out.findIndex((o) => o.rank === want);
    if (have() < 0) { const key = this.keyBefore(target); if (want < this.floor || key > this.fed) this.restart(key); }
    const t0 = performance.now();
    for (;;) { if (this.error) throw this.error; const i = have();
      if (i >= 0) { const hit = this.out[i]; for (const o of this.out.splice(0, i)) { try { o.frame.close(); } catch {} } this.out.shift(); if (this.cur) { try { this.cur.frame.close(); } catch {} } this.cur = hit; this.floor = Math.max(this.floor, hit.rank + 1); this.version++; return hit.frame; }
      while (this.out.length && this.out[0].rank < want) { try { this.out.shift().frame.close(); } catch {} } this.floor = Math.max(this.floor, want);
      let fedNow = 0; while (this.fed < m.N && this.dec.decodeQueueSize < 8 && this.out.length < 12 && fedNow < 16) { const k = this.fed; const data = await this.rd.read(m.offset[k], m.size[k], 6 * 1048576); this.dec.decode(new EncodedVideoChunk({ type: m.sync[k] ? 'key' : 'delta', timestamp: Math.round(m.pts[k] * 1e6), duration: Math.round(m.dur[k] * 1e6), data })); this.fed++; fedNow++; }
      if (this.fed >= m.N && !this.flushed) { this.flushed = true; this.flushDone = false; this.dec.flush().then(() => { this.flushDone = true; this.wake(); }, (e) => { this.error = e; this.wake(); }); }
      if (have() >= 0) continue; if (this.flushed && this.flushDone) throw new Error('fotograma no encontrado en el flujo'); if (performance.now() - t0 > 20000) throw new Error('el decodificador no entrega el fotograma');
      await this.wait(fedNow ? 50 : 1500); }
  }
  close() { for (const o of this.out) { try { o.frame.close(); } catch {} } this.out = []; if (this.cur) { try { this.cur.frame.close(); } catch {} this.cur = null; } try { this.dec.close(); } catch {} this.rd.buf = null; }
}
export const isUnsupported = (e) => !!(e && e.unsupported);
