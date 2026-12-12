// assets/gestoria/qr.js — Bytgon Gestoría · v201 · generador de códigos QR isomorfo (modo byte, versiones 1-15, niveles L/M/Q),
// Reed-Solomon y selección de máscara por penalización. Para los QR de Verifactu y de las facturas (URL de verificación).
// Devuelve una matriz booleana; toSVG() la pinta. Sin dependencias.
const EC_CODEWORDS = { L: [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22], M: [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24], Q: [13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30] };
const BLOCKS = { L: [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6], M: [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10], Q: [1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12] };
const TOTAL_CW = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655];
const ALIGN = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50], [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70]];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256); (() => { let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; })();
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsGenerator(n) { let g = [1]; for (let i = 0; i < n; i++) { const ng = new Array(g.length + 1).fill(0); for (let j = 0; j < g.length; j++) { ng[j] ^= g[j]; ng[j + 1] ^= gmul(g[j], EXP[i]); } g = ng; } return g; }
function rsEncode(data, n) { const g = rsGenerator(n); const res = new Array(n).fill(0); for (const d of data) { const f = d ^ res[0]; res.shift(); res.push(0); if (f) for (let j = 0; j < n; j++) res[j] ^= gmul(g[j + 1], f); } return res; }
const ECL_BITS = { L: 1, M: 0, Q: 3, H: 2 };
export function encode(text, { ecl = 'M', minVersion = 1 } = {}) {
  const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : text; let v = -1;
  for (let i = Math.max(1, minVersion); i <= 15; i++) { const cap = TOTAL_CW[i - 1] - EC_CODEWORDS[ecl][i - 1]; const headerBits = 4 + (i < 10 ? 8 : 16); if (Math.floor((cap * 8 - headerBits) / 8) >= bytes.length) { v = i; break; } }
  if (v < 0) throw new Error('texto demasiado largo para QR v15 (' + bytes.length + ' bytes)');
  const bits = []; const push = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >> i) & 1); };
  push(4, 4); push(bytes.length, v < 10 ? 8 : 16); for (const b of bytes) push(b, 8);
  const dataCW = TOTAL_CW[v - 1] - EC_CODEWORDS[ecl][v - 1]; const capBits = dataCW * 8; for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0); while (bits.length % 8) bits.push(0); const pads = [0xec, 0x11]; for (let i = 0; bits.length < capBits; i++) push(pads[i % 2], 8);
  const data = []; for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  const nb = BLOCKS[ecl][v - 1]; const ecPerBlock = EC_CODEWORDS[ecl][v - 1] / nb; const shortLen = Math.floor(dataCW / nb); const longBlocks = dataCW % nb; const blocks = []; let off = 0; for (let b = 0; b < nb; b++) { const len = shortLen + (b >= nb - longBlocks ? 1 : 0); const d = data.slice(off, off + len); off += len; blocks.push({ d, e: rsEncode(d, ecPerBlock) }); }
  const seq = []; const maxD = shortLen + (longBlocks ? 1 : 0); for (let i = 0; i < maxD; i++) for (const b of blocks) if (i < b.d.length) seq.push(b.d[i]); for (let i = 0; i < ecPerBlock; i++) for (const b of blocks) seq.push(b.e[i]);
  const size = v * 4 + 17; const m = Array.from({ length: size }, () => new Array(size).fill(null)); const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (r, c, val) => { m[r][c] = val ? 1 : 0; fixed[r][c] = true; };
  const finder = (r0, c0) => { for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) { const rr = r0 + r, cc = c0 + c; if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue; const on = r >= 0 && r <= 6 && c >= 0 && c <= 6 && (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)); set(rr, cc, on); } };
  finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const al = ALIGN[v - 1]; for (const r of al) for (const c of al) { if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) continue; for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1); }
  for (let i = 0; i < 8; i++) { set(8, i < 6 ? i : i + 1, false); set(i < 6 ? i : i + 1, 8, false); set(8, size - 1 - i, false); set(size - 1 - i, 8, false); } set(8, 8, false); set(size - 8, 8, true);
  if (v >= 7) { let vb = v << 12; for (let i = 0; i < 6; i++) if ((vb >> (17 - i)) & 1) vb ^= 0x1f25 << (5 - i); const vinfo = (v << 12) | vb; for (let i = 0; i < 18; i++) { const bit = (vinfo >> i) & 1; const r = Math.floor(i / 3), c = i % 3; set(r, size - 11 + c, bit); set(size - 11 + c, r, bit); } }
  let bi = 0; const total = seq.length * 8; let dir = -1; for (let col = size - 1; col > 0; col -= 2) { if (col === 6) col = 5; for (let k = 0; k < size; k++) { const row = dir < 0 ? size - 1 - k : k; for (const c of [col, col - 1]) { if (fixed[row][c]) continue; const bit = bi < total ? (seq[bi >> 3] >> (7 - (bi & 7))) & 1 : 0; m[row][c] = bit; bi++; } } dir = -dir; }
  const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0, (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0, (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];
  let best = null, bestPen = Infinity;
  for (let mk = 0; mk < 8; mk++) { const g = m.map((row, r) => row.map((val, c) => (fixed[r][c] ? val : val ^ (MASKS[mk](r, c) ? 1 : 0)))); const fmt = formatBits(ECL_BITS[ecl], mk); for (let i = 0; i < 15; i++) { const bit = (fmt >> i) & 1; if (i < 6) g[8][i] = bit; else if (i < 8) g[8][i + 1] = bit; else g[8][size - 15 + i] = bit; if (i < 8) g[size - 1 - i][8] = bit; else if (i < 9) g[7][8] = bit; else g[14 - i][8] = bit; } g[size - 8][8] = 1; const pen = penalty(g); if (pen < bestPen) { bestPen = pen; best = g; } }
  return { size, modules: best.map((row) => row.map((x) => !!x)), version: v, ecl };
}
function formatBits(ecl, mask) { const data = (ecl << 3) | mask; let rem = data; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) & 1 ? 0x537 : 0); return ((data << 10) | (rem & 0x3ff)) ^ 0x5412; }
function penalty(g) { const n = g.length; let p = 0; for (let r = 0; r < n; r++) { let run = 1; for (let c = 1; c < n; c++) { if (g[r][c] === g[r][c - 1]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } } for (let c = 0; c < n; c++) { let run = 1; for (let r = 1; r < n; r++) { if (g[r][c] === g[r - 1][c]) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; } } for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) { const v = g[r][c]; if (v === g[r][c + 1] && v === g[r + 1][c] && v === g[r + 1][c + 1]) p += 3; } let dark = 0; for (const row of g) for (const v of row) dark += v; const k = Math.floor(Math.abs(dark * 100 / (n * n) - 50) / 5); p += k * 10; return p; }
export function toSVG(text, { size = 160, margin = 2, dark = '#000', light = '#fff', ecl = 'M' } = {}) { const q = typeof text === 'object' && text.modules ? text : encode(text, { ecl }); const n = q.size + margin * 2; let d = ''; for (let r = 0; r < q.size; r++) for (let c = 0; c < q.size; c++) if (q.modules[r][c]) d += `M${c + margin} ${r + margin}h1v1h-1z`; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${size}" height="${size}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="${light}"/><path d="${d}" fill="${dark}"/></svg>`; }
export default { encode, toSVG };
