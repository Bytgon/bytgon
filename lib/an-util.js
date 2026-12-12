// lib/an-util.js — Bytgon Analytics 2 · v195 · utilidades compartidas (sin dependencias)
// =====================================================================
// Texto acotado y sin control, números seguros, días en la zona horaria de la web, escritura atómica, JSON/NDJSON (gz),
// identificadores, hash de visitante con sal diaria, HyperLogLog (visitantes únicos en rangos largos), CSV y percentiles.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

const CTRL = /[\u0000-\u001f\u007f]/g;
/** cadena limpia (sin caracteres de control) y acotada */
export const S = (v, max = 200) => (v == null ? '' : String(v)).replace(CTRL, ' ').trim().slice(0, max);
export const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export const nowIso = () => new Date().toISOString();
export const newId = (p = '') => p + Date.now().toString(36) + crypto.randomBytes(5).toString('hex');
export const md5 = (s) => crypto.createHash('md5').update(String(s)).digest('hex');
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('base64url');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ───────── fechas en la zona horaria de la web ───────── */
const DTF = new Map();
function dtf(tz) { if (!DTF.has(tz)) { try { DTF.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })); } catch { DTF.set(tz, null); } } return DTF.get(tz); }
/** partes locales {day:'AAAA-MM-DD', hour:0-23, minute} de un instante en una zona horaria (IANA); si la zona no vale, UTC */
export function localParts(ts, tz = 'UTC') {
  const d = new Date(ts); const f = dtf(tz);
  if (!f) return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours(), minute: d.getUTCMinutes(), weekday: d.getUTCDay() };
  const parts = {}; for (const p of f.formatToParts(d)) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24; const day = `${parts.year}-${parts.month}-${parts.day}`;
  return { day, hour, minute: Number(parts.minute), weekday: weekdayOf(day) };
}
export const dayOf = (ts, tz = 'UTC') => localParts(ts, tz).day;
export function weekdayOf(day) { const [y, m, d] = String(day).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); }
export function addDays(day, n) { const [y, m, d] = String(day).split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
export function daysBetween(from, to) { const out = []; let d = from; let guard = 0; while (d <= to && guard++ < 4000) { out.push(d); d = addDays(d, 1); } return out; }
export function diffDays(from, to) { const a = Date.UTC(...from.split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))); const b = Date.UTC(...to.split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x)))); return Math.round((b - a) / 86400e3); }
/** instante UTC (ms) del inicio de un día local en una zona horaria */
export function dayStartTs(day, tz = 'UTC') { const [y, m, d] = String(day).split('-').map(Number); let guess = Date.UTC(y, m - 1, d, 0, 0, 0); for (let i = 0; i < 3; i++) { const p = localParts(guess, tz); const off = (p.day === day ? 0 : (p.day < day ? 1 : -1)); if (p.day === day && p.hour === 0 && p.minute === 0) return guess; const minutesLocal = p.hour * 60 + p.minute + off * -1440; guess -= minutesLocal * 60e3; } return guess; }
export const weekOf = (day) => { const [y, m, d] = day.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d)); const wd = (t.getUTCDay() + 6) % 7; t.setUTCDate(t.getUTCDate() - wd); return t.toISOString().slice(0, 10); };
export const monthOf = (day) => String(day).slice(0, 7);
export function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }

/* ───────── archivos ───────── */
export function readJson(f, d) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } }
export function writeJson(f, obj) { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2, 7); fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, f); }
export function readJsonGz(f, d) { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(f)).toString('utf8')); } catch { return d; } }
export function writeJsonGz(f, obj) { fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, zlib.gzipSync(Buffer.from(JSON.stringify(obj)), { level: 6 })); fs.renameSync(tmp, f); }
/** añade una línea a un NDJSON comprimido: cada línea es un miembro gzip independiente (concatenables; gunzip los lee todos) */
export function appendNdjsonGz(f, obj) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, zlib.gzipSync(Buffer.from(JSON.stringify(obj) + '\n'), { level: 6 })); }
export function readNdjsonGz(f, maxBytes = 64 * 1024 * 1024) { try { const st = fs.statSync(f); if (st.size > maxBytes) return null; const txt = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'); return txt.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return null; } }
export function readNdjson(f, maxBytes = 64 * 1024 * 1024) { try { const st = fs.statSync(f); if (st.size > maxBytes) return null; return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return null; } }
export function fileSize(f) { try { return fs.statSync(f).size; } catch { return 0; } }
export function dirSize(dir) { let n = 0; const walk = (d, depth) => { if (depth > 8) return; let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of ents) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, depth + 1); else { try { n += fs.statSync(p).size; } catch {} } } }; walk(dir, 0); return n; }
export function listFiles(dir, re) { try { return fs.readdirSync(dir).filter((f) => !re || re.test(f)).sort(); } catch { return []; } }

/* ───────── URLs ───────── */
const SENSITIVE_Q = /token|key|secret|session|password|pass|auth|email|phone|tel|code|otp|sig|^utm_|gclid|fbclid|msclkid|ttclid|mc_cid|mc_eid|^_ga|^_gl|yclid|dclid|li_fat_id|twclid|wbraid|gbraid|ref|refer|source|campaign/i;
/** limpia una ruta: sin credenciales ni parámetros sensibles o de campaña (se guardan aparte), sin barra final, acotada */
export function cleanPath(u, max = 300) { let p = S(u, max).replace(/^\/{2,}/, "/"); try { const x = new URL(p, 'http://x'); const q = new URLSearchParams(x.search); for (const k of [...q.keys()]) if (SENSITIVE_Q.test(k)) q.delete(k); const qs = q.toString(); p = x.pathname + (qs ? '?' + qs : ''); } catch {} p = p.replace(/\/{2,}/g, '/'); if (p.length > 1) p = p.replace(/\/+(\?|$)/, '$1'); return p || '/'; }
export function hostOf(url) { try { return new URL(/^https?:\/\//i.test(url) ? url : 'https://' + url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }

/* ───────── hash de visitante sin cookies (sal diaria, nunca se guarda la IP) ───────── */
let SALTS = null; let SALT_FILE = '';
export function visitorHash(saltFile, siteKey, ip, ua, day) {
  if (SALT_FILE !== saltFile) { SALTS = readJson(saltFile, {}); SALT_FILE = saltFile; }
  if (!SALTS[day]) { for (const k of Object.keys(SALTS)) if (k < addDays(day, -2)) delete SALTS[k]; SALTS[day] = crypto.randomBytes(16).toString('hex'); try { writeJson(saltFile, SALTS); } catch {} }
  return crypto.createHash('sha256').update(SALTS[day] + '|' + siteKey + '|' + ip + '|' + ua).digest('base64url').slice(0, 16);
}
/** anonimiza una IP para registros (último octeto / últimos 80 bits fuera) */
export function anonIp(ip) { const s = String(ip || ''); if (/^\d+\.\d+\.\d+\.\d+$/.test(s)) return s.replace(/\.\d+$/, '.0'); if (s.includes(':')) return s.split(':').slice(0, 3).join(':') + '::'; return ''; }

/* ───────── HyperLogLog (2^12 registros, ±1,6 %) para visitantes únicos en rangos largos ───────── */
export const HLL_P = 12; const HLL_M = 1 << HLL_P;
export function hllNew() { return new Uint8Array(HLL_M); }
export function hllAdd(reg, str) {
  const h = crypto.createHash('sha1').update(String(str)).digest();
  const idx = ((h[0] << 4) | (h[1] >> 4)) & (HLL_M - 1);
  let w = ((h[1] & 15) << 28) | (h[2] << 20) | (h[3] << 12) | (h[4] << 4) | (h[5] >> 4); // 32 bits restantes
  let rho = 1; while (rho <= 32 && !(w & 0x80000000)) { w = (w << 1) >>> 0; rho++; }
  if (rho > reg[idx]) reg[idx] = rho;
}
export function hllMerge(a, b) { for (let i = 0; i < HLL_M; i++) if (b[i] > a[i]) a[i] = b[i]; return a; }
export function hllCount(reg) {
  let sum = 0, zeros = 0; for (let i = 0; i < HLL_M; i++) { sum += Math.pow(2, -reg[i]); if (!reg[i]) zeros++; }
  const alpha = 0.7213 / (1 + 1.079 / HLL_M); let e = alpha * HLL_M * HLL_M / sum;
  if (e <= 2.5 * HLL_M && zeros) e = HLL_M * Math.log(HLL_M / zeros);
  return Math.round(e);
}
export const hllToB64 = (reg) => Buffer.from(reg).toString('base64');
export const hllFromB64 = (s) => { try { const b = Buffer.from(String(s || ''), 'base64'); return b.length === HLL_M ? new Uint8Array(b) : hllNew(); } catch { return hllNew(); } };

/* ───────── estadística ───────── */
export function percentile(arr, p) { if (!arr || !arr.length) return null; const a = [...arr].sort((x, y) => x - y); const i = (a.length - 1) * p; const lo = Math.floor(i), hi = Math.ceil(i); return lo === hi ? a[lo] : a[lo] + (a[hi] - a[lo]) * (i - lo); }
export function median(arr) { return percentile(arr, 0.5); }
export function mean(arr) { return arr && arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
export function stddev(arr) { if (!arr || arr.length < 2) return 0; const m = mean(arr); return Math.sqrt(arr.reduce((a, b) => a + (b - m) * (b - m), 0) / (arr.length - 1)); }
export const pct = (a, b, d = 1) => (b ? Math.round((a / b) * 100 * Math.pow(10, d)) / Math.pow(10, d) : 0);
export const delta = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 1000) / 10 : (cur ? null : 0));
export const round = (n, d = 0) => Math.round(num(n) * Math.pow(10, d)) / Math.pow(10, d);

/* ───────── reglas de coincidencia (objetivos, embudos, segmentos) ───────── */
export function matchRule(value, op, match) { const v = String(value == null ? '' : value); const m = String(match == null ? '' : match); if (!m) return false; if (op === 'is') return v === m; if (op === 'starts') return v.startsWith(m); if (op === 'ends') return v.endsWith(m); if (op === 'regex') { try { return new RegExp(m, 'i').test(v); } catch { return false; } } if (op === 'glob') { try { return new RegExp('^' + m.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$', 'i').test(v); } catch { return false; } } return v.toLowerCase().includes(m.toLowerCase()); }

/* ───────── CSV ───────── */
export function toCsv(rows, columns = null) { if (!rows || !rows.length) return ''; const cols = columns || [...new Set(rows.flatMap((r) => Object.keys(r)))]; const esc = (v) => { if (v == null) return ''; let s = typeof v === 'object' ? JSON.stringify(v) : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }; return cols.join(';') + '\n' + rows.map((r) => cols.map((c) => esc(r[c])).join(';')).join('\n'); }

/* ───────── varios ───────── */
export function topN(map, n = 10, key = 'key') { return Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ [key]: k, n: v })); }
export function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export function fmtDur(s) { s = Math.round(num(s)); if (s < 60) return s + ' s'; const m = Math.floor(s / 60); const r = s % 60; if (m < 60) return m + ' min' + (r ? ' ' + r + ' s' : ''); return Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
export function fmtInt(n) { return new Intl.NumberFormat('es-ES').format(Math.round(num(n))); }
export function hmac(secret, s) { return crypto.createHmac('sha256', secret).update(String(s)).digest('base64url'); }
export function safeEq(a, b) { try { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); } catch { return false; } }
export default { S, num, clamp, nowIso, newId, md5, sha256, sleep, localParts, dayOf, weekdayOf, addDays, daysBetween, diffDays, dayStartTs, weekOf, monthOf, validTz, readJson, writeJson, readJsonGz, writeJsonGz, appendNdjsonGz, readNdjsonGz, readNdjson, fileSize, dirSize, listFiles, cleanPath, hostOf, visitorHash, anonIp, hllNew, hllAdd, hllMerge, hllCount, hllToB64, hllFromB64, percentile, median, mean, stddev, pct, delta, round, matchRule, toCsv, topN, esc, fmtDur, fmtInt, hmac, safeEq };
