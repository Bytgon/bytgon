// lib/an-geo.js — Bytgon Analytics 2 · v195 · país por IP sin servicios externos
// =====================================================================
// Base CC0 "geo-whois-asn-country" (proyecto ip-location-db), convertida a un binario compacto en data/analytics/geo/.
// La IP se usa SOLO en memoria para resolver el país y nunca se guarda. Si no hay base, se cae a la zona horaria del
// navegador (lib/an-ua.js countryFromTimezone). Descarga opcional desde jsDelivr (npm @ip-location-db/geo-whois-asn-country).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { readJson, writeJson } from './an-util.js';

const SRC = (fam) => `https://cdn.jsdelivr.net/npm/@ip-location-db/geo-whois-asn-country/geo-whois-asn-country-ipv${fam}-num.csv`;
let DB = { dir: '', v4: null, v6: null, loaded: false, error: '' };

function parseLine(line) { const i = line.indexOf(','); const j = line.indexOf(',', i + 1); if (i < 0 || j < 0) return null; return [line.slice(0, i), line.slice(i + 1, j), line.slice(j + 1).trim().toUpperCase()]; }
/** construye el binario de una familia a partir del CSV num (start,end,CC) */
function buildFamily(csvFile, fam, outFile) {
  const txt = fs.readFileSync(csvFile, 'utf8'); const lines = txt.split('\n'); const cc = []; const ccIdx = new Map();
  const starts = []; const ends = []; const codes = [];
  for (const l of lines) { if (!l) continue; const p = parseLine(l); if (!p || !/^[A-Z]{2}$/.test(p[2])) continue; if (!ccIdx.has(p[2])) { ccIdx.set(p[2], cc.length); cc.push(p[2]); } starts.push(p[0]); ends.push(p[1]); codes.push(ccIdx.get(p[2])); }
  const n = starts.length; const W = fam === 4 ? 4 : 8; const buf = Buffer.alloc(n * (W * 2 + 1));
  for (let i = 0; i < n; i++) {
    if (fam === 4) { buf.writeUInt32BE(Number(starts[i]) >>> 0, i * 4); buf.writeUInt32BE(Number(ends[i]) >>> 0, n * 4 + i * 4); }
    else { buf.writeBigUInt64BE(BigInt(starts[i]) >> 64n, i * 8); buf.writeBigUInt64BE(BigInt(ends[i]) >> 64n, n * 8 + i * 8); }
    buf[n * W * 2 + i] = codes[i];
  }
  const header = Buffer.from(JSON.stringify({ v: 1, fam, n, cc, built: new Date().toISOString() }) + '\n');
  fs.mkdirSync(path.dirname(outFile), { recursive: true }); const tmp = outFile + '.tmp'; fs.writeFileSync(tmp, Buffer.concat([header, buf])); fs.renameSync(tmp, outFile);
  return { n, countries: cc.length };
}
export function buildFromCsv({ v4, v6, outDir }) { const r = {}; if (v4) r.v4 = buildFamily(v4, 4, path.join(outDir, 'v4.bin')); if (v6) r.v6 = buildFamily(v6, 6, path.join(outDir, 'v6.bin')); writeJson(path.join(outDir, 'meta.json'), { built: new Date().toISOString(), source: 'ip-location-db geo-whois-asn-country (CC0)', ...r }); DB.loaded = false; return r; }
function loadFamily(file) {
  const buf = fs.readFileSync(file); const nl = buf.indexOf(10); const h = JSON.parse(buf.slice(0, nl).toString('utf8')); const body = buf.slice(nl + 1); const n = h.n; const W = h.fam === 4 ? 4 : 8;
  const starts = h.fam === 4 ? new Uint32Array(n) : new BigUint64Array(n); const ends = h.fam === 4 ? new Uint32Array(n) : new BigUint64Array(n);
  for (let i = 0; i < n; i++) { if (h.fam === 4) { starts[i] = body.readUInt32BE(i * 4); ends[i] = body.readUInt32BE(n * 4 + i * 4); } else { starts[i] = body.readBigUInt64BE(i * 8); ends[i] = body.readBigUInt64BE(n * 8 + i * 8); } }
  const cc = body.slice(n * W * 2, n * W * 2 + n); return { n, starts, ends, cc, names: h.cc };
}
export function load(dir) {
  if (DB.loaded && DB.dir === dir) return DB; DB = { dir, v4: null, v6: null, loaded: true, error: '' };
  try { if (fs.existsSync(path.join(dir, 'v4.bin'))) DB.v4 = loadFamily(path.join(dir, 'v4.bin')); } catch (e) { DB.error = 'v4: ' + e.message; }
  try { if (fs.existsSync(path.join(dir, 'v6.bin'))) DB.v6 = loadFamily(path.join(dir, 'v6.bin')); } catch (e) { DB.error += ' v6: ' + e.message; }
  return DB;
}
function bsearch(starts, ends, n, x) { let lo = 0, hi = n - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (starts[mid] > x) hi = mid - 1; else if (ends[mid] < x) lo = mid + 1; else return mid; } return -1; }
function ip4ToNum(ip) { const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip); if (!m) return null; const p = m.slice(1).map(Number); if (p.some((x) => x > 255)) return null; return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]; }
function ip6High64(ip) {
  let s = ip.toLowerCase(); if (s.includes('%')) s = s.split('%')[0];
  const m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s); if (m4) return { v4: ip4ToNum(m4[1]) };
  const halves = s.split('::'); if (halves.length > 2) return null;
  let head = halves[0] ? halves[0].split(':') : []; let tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const miss = 8 - head.length - tail.length; if (miss < 0) return null; const groups = [...head, ...Array(miss).fill('0'), ...tail];
  let v = 0n; for (let i = 0; i < 4; i++) { const g = parseInt(groups[i] || '0', 16); if (!Number.isFinite(g) || g < 0 || g > 0xffff) return null; v = (v << 16n) | BigInt(g); } return { v6: v };
}
/** país (ISO-2) de una IP, '' si no se sabe */
export function lookup(ip, dir) {
  if (dir) load(dir); if (!DB.loaded) return '';
  const s = String(ip || '').trim(); if (!s) return '';
  if (s.includes(':')) { const r = ip6High64(s); if (!r) return ''; if (r.v4 != null) return lookup4(r.v4); if (!DB.v6) return ''; const i = bsearch(DB.v6.starts, DB.v6.ends, DB.v6.n, r.v6); return i < 0 ? '' : DB.v6.names[DB.v6.cc[i]] || ''; }
  const n = ip4ToNum(s); if (n == null) return ''; return lookup4(n);
}
function lookup4(n) { if (!DB.v4) return ''; const i = bsearch(DB.v4.starts, DB.v4.ends, DB.v4.n, n); return i < 0 ? '' : DB.v4.names[DB.v4.cc[i]] || ''; }
export function status(dir) { const meta = readJson(path.join(dir, 'meta.json'), null); const d = DB.loaded && DB.dir === dir ? DB : null; return { installed: !!meta, built: meta && meta.built, ranges_v4: meta && meta.v4 && meta.v4.n, ranges_v6: meta && meta.v6 && meta.v6.n, loaded: !!(d && (d.v4 || d.v6)), error: (d && d.error) || '' }; }
/** descarga los CSV (≈26 MB) a una carpeta temporal, construye el binario (≈6 MB) y borra los CSV */
export async function download(dir, { fetchFn = fetch } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bytgon-geo-'));
  try {
    for (const fam of [4, 6]) { const r = await fetchFn(SRC(fam), { signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error('HTTP ' + r.status + ' al descargar ipv' + fam); fs.writeFileSync(path.join(tmp, 'v' + fam + '.csv'), Buffer.from(await r.arrayBuffer())); }
    const r = buildFromCsv({ v4: path.join(tmp, 'v4.csv'), v6: path.join(tmp, 'v6.csv'), outDir: dir }); load(dir); return { ok: true, ...r };
  } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
}
export default { buildFromCsv, load, lookup, status, download };
