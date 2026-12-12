// lib/an-store.js — Bytgon Analytics 2 · v195 · ALMACÉN (disco primero, sin dependencias, compatible con los datos v191)
// =====================================================================
// Webs (data/analytics/sites.json) · ingesta de los lotes del script (formatos v1 y v2) · sesiones por día
// (sites/<id>/days/AAAA-MM-DD.json: la unidad de análisis) · visitantes (fragmentados en 16 archivos) · rollups diarios con
// HyperLogLog (rangos largos al instante) · tiempo real con bus de eventos (SSE) · grabaciones comprimidas (replay/<día>/<sid>.ndjson.gz)
// · instantáneas de página para los mapas de calor · objetivos · limpieza por retención · guardia de disco.
// Privacidad: nunca se guarda la IP (país en memoria; hash diario con sal en modo sin identificador), nunca lo tecleado,
// errores recortados, URLs limpias de parámetros sensibles.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import U, { S, num, clamp, newId, nowIso, readJson, writeJson, appendNdjsonGz, readNdjsonGz, readNdjson, cleanPath, visitorHash, hllNew, hllAdd, hllToB64, matchRule, localParts, addDays, md5, writeJsonGz, readJsonGz } from './an-util.js';
import UA from './an-ua.js';
import GEO from './an-geo.js';

export const VERSION = 2;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const BASE = () => path.join(ROOT(), 'data', 'analytics');
const SITES_FILE = () => path.join(BASE(), 'sites.json');
export const siteDir = (id) => path.join(BASE(), 'sites', String(id));
const dayFile = (id, d) => path.join(siteDir(id), 'days', d + '.json');
const rollFile = (id, d) => path.join(siteDir(id), 'rollups', d + '.json');
export const GEO_DIR = () => path.join(BASE(), 'geo');
export const LIMITS = { batch_bytes: 1024 * 1024, events_per_batch: 150, sessions_per_day: 300000, timeline_per_session: 400, clicks_per_page_day: 4000, vitals_per_page_day: 500, replay_bytes_per_session: 6 * 1024 * 1024, replays_per_day: 400, errors_per_day: 500, pages_per_session: 300, events_per_session: 300, event_name_len: 64, text_len: 80, url_len: 300, snapshot_bytes: 1200000, min_free_bytes_replay: 1.2 * 1024 * 1024 * 1024 };
const SESSION_GAP_MS = 30 * 60e3;

/* ───────────────────────── webs ───────────────────────── */
let SITES = null; let SITES_DIRTY = false;
export const DEFAULT_SETTINGS = () => ({
  mode: 'persistent', replay: true, replay_sample: 100, replay_days: 30, replay_mask_text: false, heatmaps: true, retention_days: 365, respect_dnt: false, respect_gpc: false,
  exclude_paths: [], exclude_ips: [], exclude_hosts: [], timezone: 'Europe/Madrid', currency: 'EUR', goals: [], funnels: [], segments: [],
  alerts: { enabled: true, email: '', telegram: false, rules: { traffic_spike: true, traffic_drop: true, errors: true, vitals: true, silent: true, new_referrer: true, goal: false }, min_sessions: 20 },
  digest: { daily: false, weekly: true, day: 1, hour: 8, email: '', telegram: false },
  public_share: { enabled: false, token: '' },
  track: { clicks: true, scroll: true, outbound: true, downloads: true, forms: true, errors: true, vitals: true, hash: false },
});
function migrateSettings(st) {
  const d = DEFAULT_SETTINGS(); const s = { ...d, ...(st || {}) };
  if (st && st.cookieless === true && !st.mode) s.mode = 'cookieless'; if (s.mode !== 'cookieless') s.mode = 'persistent'; delete s.cookieless;
  if (st && st.replay && typeof st.replay === 'object') { s.replay = st.replay.enabled !== false; s.replay_sample = num(st.replay.sample_pct, 100); }
  s.alerts = { ...d.alerts, ...(st && st.alerts && typeof st.alerts === 'object' ? st.alerts : {}) }; s.alerts.rules = { ...d.alerts.rules, ...(s.alerts.rules || {}) };
  if (st && st.alerts && typeof st.alerts.traffic_drop_pct === 'number') { delete s.alerts.traffic_drop_pct; delete s.alerts.traffic_spike_pct; delete s.alerts.error_spike; }
  s.digest = { ...d.digest, ...(st && st.digest && typeof st.digest === 'object' ? st.digest : {}) };
  s.public_share = { ...d.public_share, ...(st && st.public_share && typeof st.public_share === 'object' ? st.public_share : {}) }; if (st && typeof st.public_dashboard === 'boolean') { delete s.public_dashboard; }
  s.track = { ...d.track, ...(st && st.track && typeof st.track === 'object' ? st.track : {}) };
  s.goals = (Array.isArray(s.goals) ? s.goals : []).slice(0, 100).map(normGoal).filter(Boolean); s.funnels = (Array.isArray(s.funnels) ? s.funnels : []).slice(0, 30).map(normFunnel).filter(Boolean); s.segments = (Array.isArray(s.segments) ? s.segments : []).slice(0, 50).map(normSegment).filter(Boolean);
  s.exclude_paths = (Array.isArray(s.exclude_paths) ? s.exclude_paths : []).slice(0, 100).map((x) => S(x, 200)).filter(Boolean); s.exclude_ips = (Array.isArray(s.exclude_ips) ? s.exclude_ips : []).slice(0, 100).map((x) => S(x, 60)).filter(Boolean); s.exclude_hosts = (Array.isArray(s.exclude_hosts) ? s.exclude_hosts : []).slice(0, 50).map((x) => S(x, 120).toLowerCase()).filter(Boolean);
  s.retention_days = clamp(num(s.retention_days, 365), 7, 3650); s.replay_days = clamp(num(s.replay_days, 30), 1, 365); s.replay_sample = clamp(num(s.replay_sample, 100), 0, 100);
  if (!U.validTz(s.timezone)) s.timezone = 'Europe/Madrid';
  return s;
}
export function sites() { if (!SITES) { SITES = readJson(SITES_FILE(), { sites: [] }); if (!Array.isArray(SITES.sites)) SITES.sites = []; for (const s of SITES.sites) { s.settings = migrateSettings(s.settings); s.status = s.status || {}; } } return SITES.sites; }
export function saveSites() { writeJson(SITES_FILE(), { sites: sites(), updated_at: nowIso(), v: VERSION }); SITES_DIRTY = false; }
export function siteById(id) { return sites().find((s) => s.id === String(id || '')) || null; }
export function siteByKey(key) { return sites().find((s) => s.key === String(key || '')) || null; }
export function siteByHost(host) { const h = String(host || '').replace(/^www\./, '').toLowerCase(); return sites().find((s) => s.host === h || (s.settings.exclude_hosts || []).includes(h) === false && false) || sites().find((s) => h.endsWith('.' + s.host)) || null; }
export function createSite({ name = '', url = '', origin = '', method = 'snippet', root = '', vhost = '', demo = false, settings = null } = {}) {
  const list = sites(); if (list.length >= 500) throw new Error('Máximo 500 webs.');
  const host = U.hostOf(url); if (!host) throw new Error('Pon la URL de la web (por ejemplo https://miweb.com).');
  if (list.some((s) => s.host === host && !s.demo)) throw new Error('Esa web ya está añadida: ' + host);
  const site = { id: newId('s'), key: crypto.randomBytes(9).toString('base64url'), name: S(name, 80) || host, url: /^https?:\/\//i.test(url) ? S(url, 300).replace(/\/+$/, '') : 'https://' + host, host, origin: S(origin, 200), method: S(method, 20), root: S(root, 400), vhost: S(vhost, 300), demo: !!demo, created_at: nowIso(), settings: migrateSettings(settings), status: { last_event_at: null, events: 0, verified_at: null, verified: null, injected_at: null, injected_files: 0, script_version: null } };
  list.push(site); saveSites(); return site;
}
export function updateSite(id, patch = {}) {
  const s = siteById(id); if (!s) throw new Error('Web no encontrada.');
  for (const k of ['name', 'url', 'origin', 'method', 'root', 'vhost', 'color']) if (patch[k] !== undefined) s[k] = S(patch[k], k === 'root' ? 400 : 300);
  if (patch.url) { s.url = s.url.replace(/\/+$/, ''); const h = U.hostOf(s.url); if (h) s.host = h; }
  if (patch.settings && typeof patch.settings === 'object') s.settings = migrateSettings({ ...(s.settings || {}), ...patch.settings });
  if (patch.status && typeof patch.status === 'object') s.status = { ...(s.status || {}), ...patch.status };
  s.updated_at = nowIso(); saveSites(); return s;
}
export function deleteSite(id) { const list = sites(); const i = list.findIndex((s) => s.id === String(id)); if (i < 0) return false; list.splice(i, 1); saveSites(); try { fs.rmSync(siteDir(String(id)), { recursive: true, force: true }); } catch {} for (const k of [...DAYS.keys()]) if (k.startsWith(String(id) + ':')) { DAYS.delete(k); DIRTY.delete(k); ROLL_DIRTY.delete(k); ROLLS.delete(k); } VISITORS.delete(String(id)); LIVE.delete(String(id)); return true; }
export function normGoal(g) { if (!g || typeof g !== 'object') return null; const type = ['path', 'event', 'outbound', 'download', 'form', 'click', 'duration', 'scroll', 'pages'].includes(g.type) ? g.type : 'path'; return { id: S(g.id, 40) || newId('g'), name: S(g.name, 80) || 'Objetivo', type, match: S(g.match, 200), op: ['is', 'contains', 'starts', 'ends', 'regex', 'glob'].includes(g.op) ? g.op : 'contains', value: num(g.value, 0), worth: num(g.worth, 0), created_at: S(g.created_at, 40) || nowIso() }; }
export function normFunnel(f) { if (!f || typeof f !== 'object') return null; const steps = (Array.isArray(f.steps) ? f.steps : []).slice(0, 12).map((st) => ({ name: S(st.name, 80) || 'Paso', type: ['path', 'event', 'outbound', 'download', 'form', 'goal'].includes(st.type) ? st.type : 'path', match: S(st.match, 200), op: ['is', 'contains', 'starts', 'ends', 'regex', 'glob'].includes(st.op) ? st.op : 'contains' })); if (steps.length < 2) return null; return { id: S(f.id, 40) || newId('f'), name: S(f.name, 80) || 'Embudo', steps, strict: !!f.strict }; }
export function normSegment(sg) { if (!sg || typeof sg !== 'object') return null; const filters = sg.filters && typeof sg.filters === 'object' ? Object.fromEntries(Object.entries(sg.filters).slice(0, 12).map(([k, v]) => [S(k, 30), Array.isArray(v) ? v.slice(0, 20).map((x) => S(x, 120)) : S(v, 120)])) : {}; return { id: S(sg.id, 40) || newId('sg'), name: S(sg.name, 80) || 'Segmento', filters, color: S(sg.color, 20) }; }
export function publicSite(s) { if (!s) return null; const { key, ...rest } = s; return { ...rest, key }; }

/* ───────────────────────── disco ───────────────────────── */
let diskCache = { t: 0, free: Infinity };
export function freeBytes() { const now = Date.now(); if (now - diskCache.t < 30000) return diskCache.free; try { const st = fs.statfsSync(BASE()); diskCache = { t: now, free: st.bavail * st.bsize }; } catch { try { fs.mkdirSync(BASE(), { recursive: true }); const st = fs.statfsSync(BASE()); diskCache = { t: now, free: st.bavail * st.bsize }; } catch { diskCache = { t: now, free: Infinity }; } } return diskCache.free; }
export const replayAllowedByDisk = () => freeBytes() > LIMITS.min_free_bytes_replay;

/* ───────────────────────── días (índice de sesiones) ───────────────────────── */
const DAYS = new Map();        // siteId:day → día
const DIRTY = new Set();       // días pendientes de volcado
const ROLL_DIRTY = new Set();  // días cuyo rollup hay que recalcular
const ROLLS = new Map();       // siteId:day → rollup
const VISITORS = new Map();    // siteId → { shards: Map(hex → {map, dirty}) }
const LIVE = new Map();        // siteId → { active: Map(sid → ...), feed: [], minutes: Map(minuteTs → Set(sid)) }
const SID2DAY = new Map();     // siteId:sid → day (sesiones que cruzan medianoche)
export function blankDay(d) { return { d, v: VERSION, sessions: {}, clicks: {}, vitals: {}, errors: {}, nf: {}, replays: [], n: { events: 0, bots: 0, dropped: 0 } }; }
function normalizeDay(obj, d, siteId = null) { if (!obj || typeof obj !== 'object') return blankDay(d); if (!obj.sessions) obj.sessions = {}; if (!obj.clicks) obj.clicks = {}; if (!obj.vitals) obj.vitals = {}; if (!obj.errors) obj.errors = {}; if (!obj.nf) obj.nf = {}; if (!Array.isArray(obj.replays)) obj.replays = []; if (!obj.n) obj.n = { events: 0, bots: 0, dropped: 0 }; obj.d = d; if (obj.v !== VERSION) { const site = siteId ? siteById(siteId) : null; const tz = (site && site.settings.timezone) || 'UTC'; for (const se of Object.values(obj.sessions)) { if (se.hp == null) { const lp = localParts(se.st, tz); se.hp = lp.hour; se.wd = lp.weekday; } if (se.nth == null) se.nth = se.new ? 1 : 2; if (!se.conv) se.conv = []; if (!se.tl) se.tl = []; if (!se.ev) se.ev = []; if (!se.pages) se.pages = []; } obj.v = VERSION; } return obj; }
export function loadDay(siteId, d, { create = false } = {}) {
  const k = siteId + ':' + d; if (DAYS.has(k)) return DAYS.get(k);
  const f = dayFile(siteId, d); let obj = fs.existsSync(f) ? readJson(f, null) : null; if (!obj && !create) return null; obj = normalizeDay(obj, d, siteId);
  if (DAYS.size > 500) { for (const first of DAYS.keys()) { if (!DIRTY.has(first) && !ROLL_DIRTY.has(first)) { DAYS.delete(first); break; } } }
  DAYS.set(k, obj); return obj;
}
export function listDays(siteId) { try { return fs.readdirSync(path.join(siteDir(siteId), 'days')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch { return []; } }
export function dayExists(siteId, d) { return DAYS.has(siteId + ':' + d) || fs.existsSync(dayFile(siteId, d)); }

/* ───────────────────────── visitantes (16 fragmentos) ───────────────────────── */
function shardOf(vid) { return md5(vid)[0]; }
function visitorsOf(siteId) { if (!VISITORS.has(siteId)) { VISITORS.set(siteId, { shards: new Map(), migrated: false }); } return VISITORS.get(siteId); }
function shard(siteId, vid) {
  const V = visitorsOf(siteId); const h = shardOf(vid);
  if (!V.migrated) { V.migrated = true; const legacy = path.join(siteDir(siteId), 'visitors.json'); const dir = path.join(siteDir(siteId), 'visitors'); if (fs.existsSync(legacy) && !fs.existsSync(dir)) { const all = readJson(legacy, {}); const by = {}; for (const [k, v] of Object.entries(all)) { const s = shardOf(k); (by[s] = by[s] || {})[k] = v; } fs.mkdirSync(dir, { recursive: true }); for (const [s, m] of Object.entries(by)) writeJson(path.join(dir, s + '.json'), m); try { fs.renameSync(legacy, legacy + '.migrated'); } catch {} } }
  if (!V.shards.has(h)) V.shards.set(h, { map: readJson(path.join(siteDir(siteId), 'visitors', h + '.json'), {}), dirty: false });
  return V.shards.get(h);
}
export function visitorGet(siteId, vid) { return shard(siteId, vid).map[vid] || null; }
function visitorTouch(siteId, vid, day, sess) { const sh = shard(siteId, vid); const prev = sh.map[vid]; sh.map[vid] = { f: prev ? prev.f : day, l: day, n: (prev ? num(prev.n) : 0) + 1, fs: prev ? (prev.fs || sess.src) : sess.src, fc: prev ? (prev.fc || sess.ch) : sess.ch, fe: prev ? (prev.fe || sess.entry) : sess.entry, co: sess.co || (prev && prev.co) || '' }; sh.dirty = true; if (Object.keys(sh.map).length > 40000) { for (const k of Object.keys(sh.map).slice(0, 5000)) delete sh.map[k]; } return { isNew: !prev, nth: sh.map[vid].n, prev }; }
export function visitorsAll(siteId) { const out = {}; const dir = path.join(siteDir(siteId), 'visitors'); const V = visitorsOf(siteId); for (const h of '0123456789abcdef') { const sh = V.shards.get(h); const m = sh ? sh.map : readJson(path.join(dir, h + '.json'), null); if (m) Object.assign(out, m); } if (!Object.keys(out).length) { const legacy = readJson(path.join(siteDir(siteId), 'visitors.json'), null); if (legacy) Object.assign(out, legacy); } return out; }

/* ───────────────────────── volcado ───────────────────────── */
let flushTimer = null;
export function flush({ rollups = true } = {}) {
  let n = 0;
  for (const k of [...DIRTY]) { const obj = DAYS.get(k); if (!obj) { DIRTY.delete(k); continue; } const i = k.indexOf(':'); const siteId = k.slice(0, i), d = k.slice(i + 1); try { writeJson(dayFile(siteId, d), obj); DIRTY.delete(k); n++; } catch (e) { console.error('[analytics] flush', k, e.message); } }
  for (const [siteId, V] of VISITORS) for (const [h, sh] of V.shards) if (sh.dirty) { try { writeJson(path.join(siteDir(siteId), 'visitors', h + '.json'), sh.map); sh.dirty = false; } catch {} }
  if (SITES_DIRTY) { try { saveSites(); } catch {} }
  if (rollups) for (const k of [...ROLL_DIRTY]) { const i = k.indexOf(':'); try { buildRollup(k.slice(0, i), k.slice(i + 1), { save: true }); } catch (e) { console.error('[analytics] rollup', k, e.message); } ROLL_DIRTY.delete(k); }
  return n;
}
export function startFlusher(ms = 10000) { if (flushTimer) return; flushTimer = setInterval(() => { try { flush(); } catch {} try { liveSweep(); } catch {} }, ms); flushTimer.unref(); for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { try { flush(); } catch {} }); process.on('beforeExit', () => { try { flush(); } catch {} }); }

/* ───────────────────────── rollups diarios (agregados + HLL) ───────────────────────── */
const DIMS = ['page', 'entry', 'exit', 'channel', 'source', 'referrer', 'country', 'device', 'browser', 'os', 'lang', 'screen', 'utm_source', 'utm_medium', 'utm_campaign', 'event', 'goal', 'visitor_type'];
export function sessionDim(s, dim) {
  switch (dim) {
    case 'entry': return s.entry || '/'; case 'exit': return s.exit || '/'; case 'channel': return s.ch || 'direct'; case 'source': return s.src || 'Directo'; case 'referrer': return s.ref || '(directo)';
    case 'country': return s.co || '??'; case 'device': return s.dev || 'desktop'; case 'browser': return s.br || 'Otro'; case 'browser_version': return (s.br || 'Otro') + (s.brv ? ' ' + s.brv : ''); case 'os': return s.os || 'Otro'; case 'lang': return UA.baseLanguage(s.lang) || 'desconocido'; case 'language': return s.lang || 'desconocido';
    case 'screen': return s.scr || 'desconocida'; case 'resolution': return s.sw ? s.sw + 'x' + s.sh : 'desconocida'; case 'utm_source': return (s.utm && s.utm.s) || ''; case 'utm_medium': return (s.utm && s.utm.m) || ''; case 'utm_campaign': return (s.utm && s.utm.c) || ''; case 'utm_content': return (s.utm && s.utm.n) || ''; case 'utm_term': return (s.utm && s.utm.t) || '';
    case 'visitor_type': return s.new ? 'nuevo' : 'recurrente'; case 'hour': return String(s.hp == null ? 0 : s.hp); case 'weekday': return String(s.wd == null ? 0 : s.wd); case 'timezone': return s.tz || ''; case 'continent': return UA.continentOf(s.co); case 'connection': return s.cn || ''; case 'consent': return s.cs || 'sin indicar';
    default: return '';
  }
}
const isBounce = (s) => s.pv <= 1 && (s.eng || 0) < 10 && !(s.ev && s.ev.length) && !(s.conv && s.conv.length);
export function buildRollup(siteId, d, { save = true } = {}) {
  const D = loadDay(siteId, d); if (!D) return null; const site = siteById(siteId); const tz = (site && site.settings.timezone) || 'UTC';
  const hours = Array.from({ length: 24 }, () => ({ s: 0, pv: 0, b: 0, eng: 0, conv: 0, v: 0 })); const hv = Array.from({ length: 24 }, () => new Set());
  const tot = { s: 0, pv: 0, b: 0, eng: 0, conv: 0, convv: 0, err: 0, rage: 0, dead: 0, out: 0, dl: 0, forms: 0, new: 0, rp: 0, nf: 0 }; const hll = hllNew(); const dims = {}; for (const k of DIMS) dims[k] = {};
  const add = (dim, key, s, w = 1) => { if (!key) return; const o = dims[dim][key] = dims[dim][key] || { s: 0, pv: 0, b: 0, eng: 0, conv: 0 }; o.s += w; o.pv += s.pv; if (isBounce(s)) o.b += w; o.eng += s.eng || 0; o.conv += (s.conv || []).length; };
  for (const s of Object.values(D.sessions)) {
    const h = s.hp == null ? localParts(s.st, tz).hour : s.hp; const H = hours[h]; H.s++; H.pv += s.pv; H.eng += s.eng || 0; H.conv += (s.conv || []).length; if (isBounce(s)) H.b++; hv[h].add(s.v);
    tot.s++; tot.pv += s.pv; tot.eng += s.eng || 0; tot.conv += (s.conv || []).length; tot.convv += s.convv || 0; tot.err += s.err || 0; tot.rage += s.rage || 0; tot.dead += s.dead || 0; tot.out += s.out || 0; tot.dl += s.dl || 0; tot.forms += s.forms || 0; if (s.new) tot.new++; if (s.rp) tot.rp++; if (isBounce(s)) tot.b++; hllAdd(hll, s.v);
    for (const dim of ['entry', 'exit', 'channel', 'source', 'referrer', 'country', 'device', 'browser', 'os', 'lang', 'screen', 'utm_source', 'utm_medium', 'utm_campaign', 'visitor_type']) add(dim, sessionDim(s, dim), s);
    const seen = new Set(); for (const pg of s.pages || []) { const o = dims.page[pg.p] = dims.page[pg.p] || { pv: 0, s: 0, eng: 0, scs: 0, scn: 0, en: 0, ex: 0, b: 0, t: 0, ti: {} }; o.pv++; if (pg.title) o.ti[pg.title] = (o.ti[pg.title] || 0) + 1; o.eng += pg.d || 0; if (pg.sc) { o.scs += pg.sc; o.scn++; } if (!seen.has(pg.p)) { seen.add(pg.p); o.s++; } }
    if (s.pages && s.pages.length) { const en = dims.page[s.pages[0].p]; if (en) { en.en++; if (isBounce(s)) en.b++; } const ex = dims.page[s.pages[s.pages.length - 1].p]; if (ex) ex.ex++; }
    const evSeen = new Set(); for (const e of s.ev || []) { const o = dims.event[e.n] = dims.event[e.n] || { n: 0, s: 0 }; o.n++; if (!evSeen.has(e.n)) { evSeen.add(e.n); o.s++; } }
    for (const g of s.conv || []) { const o = dims.goal[g] = dims.goal[g] || { n: 0, v: 0 }; o.n++; } if (s.convd) for (const [g, v] of Object.entries(s.convd)) { const o = dims.goal[g] = dims.goal[g] || { n: 0, v: 0 }; o.v += v; }
  }
  for (let h = 0; h < 24; h++) hours[h].v = hv[h].size; tot.nf = Object.values(D.nf || {}).reduce((a, b) => a + b, 0);
  for (const o of Object.values(dims.page)) { if (o.ti) { const best = Object.entries(o.ti).sort((a, b) => b[1] - a[1])[0]; o.title = best ? best[0] : ''; delete o.ti; } }
  for (const dim of Object.keys(dims)) { const ents = Object.entries(dims[dim]); if (ents.length > 3000) dims[dim] = Object.fromEntries(ents.sort((a, b) => (b[1].s || b[1].n || b[1].pv || 0) - (a[1].s || a[1].n || a[1].pv || 0)).slice(0, 3000)); }
  const roll = { d, v: VERSION, built_at: nowIso(), hours, tot, hll: hllToB64(hll), dims, n: D.n, replays: D.replays.length, errors: Object.keys(D.errors).length };
  ROLLS.set(siteId + ':' + d, roll); if (save) { try { writeJson(rollFile(siteId, d), roll); } catch {} }
  return roll;
}
export function rollupOf(siteId, d) { const k = siteId + ':' + d; if (ROLLS.has(k) && !ROLL_DIRTY.has(k)) return ROLLS.get(k); if (ROLL_DIRTY.has(k)) { ROLL_DIRTY.delete(k); return buildRollup(siteId, d, { save: true }); } const f = rollFile(siteId, d); const r = fs.existsSync(f) ? readJson(f, null) : null; if (r && r.v === VERSION) { if (ROLLS.size > 800) ROLLS.delete(ROLLS.keys().next().value); ROLLS.set(k, r); return r; } if (dayExists(siteId, d)) return buildRollup(siteId, d, { save: true }); return null; }

/* ───────────────────────── tiempo real ───────────────────────── */
const BUS = new Set();
export function subscribe(fn) { BUS.add(fn); return () => BUS.delete(fn); }
function emit(siteId, ev) { for (const fn of BUS) { try { fn(siteId, ev); } catch {} } }
function liveOf(siteId) { if (!LIVE.has(siteId)) LIVE.set(siteId, { active: new Map(), feed: [], minutes: new Map() }); return LIVE.get(siteId); }
function liveTouch(siteId, sess, ev, day) {
  const L = liveOf(siteId); L.active.set(sess.id, { sid: sess.id, day, t: ev.t, path: ev.path || sess.exit, title: ev.title || (sess.pages.length ? sess.pages[sess.pages.length - 1].title : ''), co: sess.co, dev: sess.dev, ch: sess.ch, src: sess.src, ref: sess.ref, pv: sess.pv, v: sess.v, br: sess.br, os: sess.os, new: sess.new, st: sess.st, eng: sess.eng, conv: (sess.conv || []).length, rp: !!sess.rp, entry: sess.entry });
  if (L.active.size > 8000) { const old = [...L.active.entries()].sort((a, b) => a[1].t - b[1].t).slice(0, 2000); for (const [k] of old) L.active.delete(k); }
  const mk = Math.floor(ev.t / 60000) * 60000; if (!L.minutes.has(mk)) L.minutes.set(mk, new Set()); L.minutes.get(mk).add(sess.id);
  if (ev.type !== 'ping' && ev.type !== 'rp' && ev.type !== 'wv' && ev.type !== 'sc' && ev.type !== 'id' && ev.type !== 'vis') { const item = { t: ev.t, type: ev.type, path: ev.path || sess.exit, co: sess.co, dev: sess.dev, src: sess.src, ch: sess.ch, sid: sess.id, day, name: ev.name || null, text: ev.text || null, new: sess.new }; L.feed.push(item); if (L.feed.length > 400) L.feed.splice(0, L.feed.length - 400); emit(siteId, { kind: 'feed', item }); }
}
function liveSweep() { const cutoff = Date.now() - 60 * 60e3; for (const L of LIVE.values()) { for (const [k, s] of L.minutes) if (k < cutoff) L.minutes.delete(k); for (const [k, a] of L.active) if (a.t < cutoff) L.active.delete(k); } }
export function realtime(siteId, { minutes = 5 } = {}) {
  const L = liveOf(siteId); const now = Date.now(); const since = now - minutes * 60e3; const act = [...L.active.values()].filter((a) => a.t >= since);
  const by = (k, map = null) => { const m = {}; for (const a of act) { const key = (map ? map(a) : a[k]) || '—'; m[key] = (m[key] || 0) + 1; } return Object.entries(m).sort((x, y) => y[1] - x[1]).slice(0, 15).map(([key, n]) => ({ key, n })); };
  const series = []; for (let i = 29; i >= 0; i--) { const mk = Math.floor((now - i * 60000) / 60000) * 60000; series.push({ t: mk, n: L.minutes.has(mk) ? L.minutes.get(mk).size : 0 }); }
  return { active: act.length, pages: by('path'), countries: by('co'), devices: by('dev'), sources: by('src'), channels: by('ch'), browsers: by('br'), referrers: by('ref'), feed: L.feed.slice(-80).reverse(), minute_series: series, visitors: act.sort((a, b) => b.t - a.t).slice(0, 60), ts: now };
}
export function liveCounts(minutes = 5) { const since = Date.now() - minutes * 60e3; const out = {}; for (const s of sites()) { const L = LIVE.get(s.id); let n = 0; if (L) for (const a of L.active.values()) if (a.t >= since) n++; out[s.id] = n; } return out; }

/* ───────────────────────── objetivos ───────────────────────── */
export function goalHit(goal, ctx = {}) {
  if (!goal) return false; const { path = null, event = null, outbound = null, download = null, form = null, click = null, session = null } = ctx;
  switch (goal.type) {
    case 'path': return path != null && matchRule(path, goal.op, goal.match);
    case 'event': return event != null && matchRule(event, goal.op, goal.match);
    case 'outbound': return outbound != null && matchRule(outbound, goal.op, goal.match);
    case 'download': return download != null && matchRule(download, goal.op, goal.match);
    case 'form': return form != null && (goal.match ? matchRule(form, goal.op, goal.match) : true);
    case 'click': return click != null && (matchRule(click.sel, goal.op, goal.match) || matchRule(click.text, goal.op, goal.match) || matchRule(click.href, goal.op, goal.match));
    case 'duration': return !!session && (session.eng || 0) >= num(goal.value, 60);
    case 'scroll': return !!session && (session.scmax || 0) >= num(goal.value, 75);
    case 'pages': return !!session && (session.pv || 0) >= num(goal.value, 3);
  }
  return false;
}
function evalGoals(site, sess, ctx) { const goals = site.settings.goals || []; for (const g of goals) { if (sess.conv.includes(g.id)) continue; if (goalHit(g, { ...ctx, session: sess })) { sess.conv.push(g.id); const worth = num(ctx.value, 0) || num(g.worth, 0); if (worth) { sess.convv = (sess.convv || 0) + worth; sess.convd = sess.convd || {}; sess.convd[g.id] = (sess.convd[g.id] || 0) + worth; } if (sess.tl.length < LIMITS.timeline_per_session) sess.tl.push([ctx.t || sess.en, 'conv', g.name]); return g; } } return null; }

/* ───────────────────────── ingesta ───────────────────────── */
const RATE = new Map();
export function rateOk(ip, limit = 2400, windowMs = 600e3) { const now = Date.now(); let r = RATE.get(ip); if (!r || now - r.t0 > windowMs) { r = { t0: now, n: 0 }; RATE.set(ip, r); } r.n++; if (RATE.size > 50000) RATE.clear(); return r.n <= limit; }
function ipExcluded(list, ip) { if (!list || !list.length || !ip) return false; for (const x of list) { if (x === ip) return true; if (x.endsWith('*') && ip.startsWith(x.slice(0, -1))) return true; const m = /^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/.exec(x); if (m && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) { const bits = Number(m[2]); const toN = (s) => s.split('.').reduce((a, b) => (a << 8) + Number(b), 0) >>> 0; const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0; if ((toN(ip) & mask) === (toN(m[1]) & mask)) return true; } } return false; }
function clientHints(headers) { const h = headers || {}; const ua = String(h['sec-ch-ua'] || ''); if (!ua) return null; const brands = [...ua.matchAll(/"([^"]+)";v="(\d+)"/g)].map((m) => ({ b: m[1], v: m[2] })).filter((b) => !/Not.?A.?Brand/i.test(b.b)); const pick = brands.find((b) => !/Chromium/i.test(b.b)) || brands[0]; const fv = String(h['sec-ch-ua-full-version'] || '').replace(/"/g, ''); return { b: pick ? pick.b : '', v: fv || (pick ? pick.v : ''), p: String(h['sec-ch-ua-platform'] || '').replace(/"/g, ''), pv: String(h['sec-ch-ua-platform-version'] || '').replace(/"/g, ''), m: String(h['sec-ch-ua-mobile'] || '') === '?1' ? 1 : 0 }; }
export function resolveCountry({ ip = '', headers = null, tz = '' } = {}) { const h = headers || {}; let co = String(h['cf-ipcountry'] || h['x-country'] || h['x-geo-country'] || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2); if (co && co !== 'XX' && co !== 'T1') return co; try { co = GEO.lookup(ip, GEO_DIR()); } catch { co = ''; } return co || UA.countryFromTimezone(tz) || ''; }
/**
 * Ingesta de un lote. v1: { k, v, s, e:[...] } · v2: { x:2, k, v, s, n, c (consentimiento), e:[...] }
 * Eventos por `ty`: pv lv ping sc cl ev id out dl fs fi err wv rp vis cs md nf
 */
export function ingest(batch, { ip = '', ua = '', headers = null, now = Date.now() } = {}) {
  if (!batch || typeof batch !== 'object') return { ok: false, error: 'lote inválido', status: 400 };
  const site = siteByKey(batch.k); if (!site) return { ok: false, error: 'web desconocida', status: 404 };
  const st = site.settings; const tz = st.timezone || 'UTC'; const v2 = num(batch.x) >= 2;
  const evs = (Array.isArray(batch.e) ? batch.e : []).slice(0, LIMITS.events_per_batch); if (!evs.length) return { ok: true, n: 0 };
  const firstPv = evs.find((e) => e && e.ty === 'pv'); const hints = (firstPv && firstPv.ua && typeof firstPv.ua === 'object') ? firstPv.ua : clientHints(headers);
  if (UA.isBot(ua, { webdriver: !!batch.wd || !!(firstPv && firstPv.wd), hints: firstPv && firstPv.sw != null ? { sw: num(firstPv.sw), sh: num(firstPv.sh) } : null })) { const d = loadDay(site.id, U.dayOf(now, tz), { create: true }); d.n.bots++; DIRTY.add(site.id + ':' + d.d); return { ok: true, bot: true }; }
  if (ipExcluded(st.exclude_ips, ip)) return { ok: true, excluded: true };
  if (st.exclude_hosts && st.exclude_hosts.length && batch.h && st.exclude_hosts.includes(String(batch.h).toLowerCase())) return { ok: true, excluded: true };
  const sid = S(batch.s, 40).replace(/[^A-Za-z0-9_-]/g, '') || newId('x'); const parsed = UA.parseUA(ua, hints);
  let day = SID2DAY.get(site.id + ':' + sid) || U.dayOf(now, tz); let D = loadDay(site.id, day, { create: true }); if (!D.sessions[sid] && day !== U.dayOf(now, tz)) { day = U.dayOf(now, tz); D = loadDay(site.id, day, { create: true }); }
  const dk = site.id + ':' + day; let sess = D.sessions[sid]; let processed = 0; let convHit = null;
  const consent = S(batch.c, 10) || (sess && sess.cs) || ''; const useHash = st.mode === 'cookieless' || !batch.v || consent === 'denied';
  const vid = useHash ? visitorHash(path.join(BASE(), 'salts.json'), site.key, ip, ua, day) : S(batch.v, 40).replace(/[^A-Za-z0-9_-]/g, '');
  for (const raw of evs) {
    if (!raw || typeof raw !== 'object') continue; const type = S(raw.ty, 5); const t = clamp(num(raw.t, now), now - 86400e3, now + 60e3);
    const pathNow = raw.p != null ? cleanPath(raw.p) : (sess ? sess.exit : '/');
    if (st.exclude_paths && st.exclude_paths.some((x) => matchRule(pathNow, x.includes('*') ? 'glob' : 'starts', x))) continue;
    if (!sess) {
      if (Object.keys(D.sessions).length >= LIMITS.sessions_per_day) { D.n.dropped++; continue; }
      const q = raw.q && typeof raw.q === 'object' ? raw.q : {}; const utm = { s: S(q.s, 80), m: S(q.m, 80), c: S(q.c, 120), t: S(q.t, 80), n: S(q.n, 80) }; const click = q.g ? 'gclid' : q.f ? 'fbclid' : q.ms ? 'msclkid' : q.tt ? 'ttclid' : (q.cid ? S(q.cid, 20) : null);
      const cls = UA.classifyReferrer({ referrer: S(raw.r, 300), host: site.host, utm: { source: utm.s, medium: utm.m }, click });
      const ttz = S(raw.z, 60); const co = resolveCountry({ ip, headers, tz: ttz }); const sw = num(raw.sw), sh = num(raw.sh); const lp = localParts(t, tz);
      sess = { id: sid, v: vid, st: t, en: t, eng: 0, pv: 0, pages: [], entry: pathNow, exit: pathNow, ref: cls.referrer_host, refu: S(raw.r, 300), ch: cls.channel, src: cls.source, utm: (utm.s || utm.m || utm.c) ? utm : null, click: click || null, co, tz: ttz, dev: UA.deviceByScreen(parsed, sw, sh), br: parsed.browser, brv: parsed.browser_version, os: parsed.os, scr: UA.screenClass(sw, sh), sw, sh, vw: num(raw.vw), vh: num(raw.vh), dpr: num(raw.dpr, 1), lang: S(raw.l, 20), cn: S(raw.cn, 10), new: true, nth: 1, hp: lp.hour, wd: lp.weekday, ev: [], out: 0, dl: 0, err: 0, rage: 0, dead: 0, forms: 0, fi: 0, conv: [], convv: 0, rp: false, scmax: 0, tl: [], props: {}, cs: consent || '', x: v2 ? 2 : 1 };
      const vt = visitorTouch(site.id, vid, day, sess); sess.new = vt.isNew; sess.nth = vt.nth; if (vt.prev) { sess.fsrc = vt.prev.fs || ''; sess.fch = vt.prev.fc || ''; sess.first_day = vt.prev.f; }
      D.sessions[sid] = sess; SID2DAY.set(site.id + ':' + sid, day); if (SID2DAY.size > 100000) { for (const k of [...SID2DAY.keys()].slice(0, 20000)) SID2DAY.delete(k); }
    }
    sess.en = Math.max(sess.en, t); processed++; D.n.events++;
    const tl = (kind, detail) => { if (sess.tl.length < LIMITS.timeline_per_session) sess.tl.push([t, kind, detail]); };
    let live = { t, type, path: pathNow };
    if (type === 'pv') {
      if (sess.pages.length >= LIMITS.pages_per_session) continue;
      const pg = { p: pathNow, t, title: S(raw.i, 120), d: 0, sc: 0 }; sess.pages.push(pg); sess.pv++; sess.exit = pathNow; tl('pv', pathNow); live.title = pg.title;
      if (raw.nf) { D.nf[pathNow] = (D.nf[pathNow] || 0) + 1; pg.nf = 1; tl('nf', pathNow); }
      if (raw.pt && typeof raw.pt === 'object') { const vit = D.vitals[pathNow] = D.vitals[pathNow] || {}; for (const [k, v] of Object.entries(raw.pt)) { if (!/^(ttfb|fcp|dom|load)$/.test(k)) continue; const n = num(v, -1); if (n < 0 || n > 120000) continue; const arr = vit[k] = vit[k] || []; if (arr.length < LIMITS.vitals_per_page_day) arr.push(Math.round(n)); } }
      convHit = evalGoals(site, sess, { path: pathNow, t }) || convHit;
    } else if (type === 'ping' || type === 'lv') {
      const pg = sess.pages[sess.pages.length - 1]; const add = clamp(num(raw.d), 0, 120); const sc = clamp(num(raw.sc), 0, 100); if (pg) { pg.d += add; pg.sc = Math.max(pg.sc, sc); } sess.eng += add; sess.scmax = Math.max(sess.scmax, sc);
      if (type === 'lv') tl('lv', pathNow); convHit = evalGoals(site, sess, { t }) || convHit;
    } else if (type === 'cl') {
      if (st.track.clicks === false) continue;
      const sel = S(raw.sel, 160); const text = S(raw.tx, LIMITS.text_len); const list = D.clicks[pathNow] = D.clicks[pathNow] || []; const vw = num(raw.vw); const x = num(raw.x), y = num(raw.y); const devI = sess.dev === 'mobile' ? 1 : sess.dev === 'tablet' ? 2 : 0;
      if (list.length < LIMITS.clicks_per_page_day) list.push([Math.round(x), Math.round(y), vw, sel, text, raw.rg ? 1 : 0, raw.dd ? 1 : 0, S(raw.tg, 12), S(raw.hr, 160), raw.rx != null ? Math.round(num(raw.rx) * 1000) / 1000 : null, raw.ry != null ? Math.round(num(raw.ry) * 1000) / 1000 : null, devI, Math.round((t - sess.st) / 1000)]);
      if (raw.rg) sess.rage++; if (raw.dd) sess.dead++; tl('cl', (text || sel || '').slice(0, 60) + (raw.rg ? ' (clic de rabia)' : raw.dd ? ' (clic sin respuesta)' : '')); live.text = text.slice(0, 40);
      convHit = evalGoals(site, sess, { click: { sel, text, href: S(raw.hr, 160) }, t }) || convHit;
    } else if (type === 'sc') { const pg = sess.pages[sess.pages.length - 1]; const d = clamp(num(raw.d), 0, 100); if (pg) pg.sc = Math.max(pg.sc, d); sess.scmax = Math.max(sess.scmax, d); }
    else if (type === 'ev') { const name = S(raw.n, LIMITS.event_name_len); if (!name) continue; const props = raw.pr && typeof raw.pr === 'object' ? Object.fromEntries(Object.entries(raw.pr).slice(0, 12).map(([k, v]) => [S(k, 30), typeof v === 'number' ? v : S(v, 100)])) : null; if (sess.ev.length < LIMITS.events_per_session) sess.ev.push({ n: name, t, p: pathNow, ...(props ? { pr: props } : {}) }); tl('ev', name + (props && props.value != null ? ' (' + props.value + ')' : '')); live.name = name; convHit = evalGoals(site, sess, { event: name, t, value: props && props.value }) || convHit; }
    else if (type === 'err') { if (st.track.errors === false) continue; const msg = S(raw.m, 240); if (!msg) continue; const key = md5(msg.replace(/\d+/g, '#') + '|' + S(raw.src, 100)).slice(0, 10); if (!D.errors[key] && Object.keys(D.errors).length >= LIMITS.errors_per_day) continue; const e = D.errors[key] = D.errors[key] || { msg, src: S(raw.src, 160), ln: num(raw.ln), col: num(raw.col), stack: S(raw.st, 600), n: 0, pages: {}, first: t, last: t, br: {}, sids: [] }; e.n++; e.last = t; e.pages[pathNow] = (e.pages[pathNow] || 0) + 1; const bk = (sess.br || 'Otro') + ' ' + (sess.brv || ''); e.br[bk] = (e.br[bk] || 0) + 1; if (e.sids.length < 20 && !e.sids.includes(sid)) e.sids.push(sid); sess.err++; tl('err', msg.slice(0, 80)); live.text = msg.slice(0, 60); }
    else if (type === 'wv') { if (st.track.vitals === false) continue; const n = S(raw.n, 6).toLowerCase(); if (!/^(lcp|cls|inp|fcp|ttfb)$/.test(n)) continue; const v = num(raw.v, -1); if (v < 0) continue; const vit = D.vitals[pathNow] = D.vitals[pathNow] || {}; const arr = vit[n] = vit[n] || []; const val = n === 'cls' ? Math.round(v * 1000) / 1000 : Math.round(v); if (arr.length < LIMITS.vitals_per_page_day) arr.push(val); const dv = vit.by_dev = vit.by_dev || {}; const dd = dv[sess.dev] = dv[sess.dev] || {}; const da = dd[n] = dd[n] || []; if (da.length < 250) da.push(val); if (n === 'lcp' && raw.el) { vit.lcp_el = vit.lcp_el || {}; const k = S(raw.el, 120); vit.lcp_el[k] = (vit.lcp_el[k] || 0) + 1; } }
    else if (type === 'out') { if (st.track.outbound === false) continue; const u = S(raw.u, 300); sess.out++; tl('out', u); if (sess.ev.length < LIMITS.events_per_session) sess.ev.push({ n: 'outbound', t, p: pathNow, pr: { url: u, text: S(raw.tx, 60) } }); live.text = u.slice(0, 60); convHit = evalGoals(site, sess, { outbound: u, t }) || convHit; }
    else if (type === 'dl') { if (st.track.downloads === false) continue; const u = S(raw.u, 300); sess.dl++; tl('dl', u); if (sess.ev.length < LIMITS.events_per_session) sess.ev.push({ n: 'download', t, p: pathNow, pr: { url: u } }); live.text = u.slice(0, 60); convHit = evalGoals(site, sess, { download: u, t }) || convHit; }
    else if (type === 'fs') { if (st.track.forms === false) continue; sess.forms++; const fid = S(raw.id || raw.n, 60) || 'formulario'; tl('fs', fid); if (sess.ev.length < LIMITS.events_per_session) sess.ev.push({ n: 'form:' + fid, t, p: pathNow }); live.name = 'form:' + fid; convHit = evalGoals(site, sess, { form: fid, event: 'form:' + fid, t }) || convHit; }
    else if (type === 'fi') { if (st.track.forms === false) continue; sess.fi++; const fid = S(raw.id || raw.n, 60) || 'formulario'; tl('fi', fid); }
    else if (type === 'rp') { if (st.replay === false || !sess.rp && !replayAllowedByDisk()) continue; if (!sess.rp) { if (D.replays.length >= LIMITS.replays_per_day) continue; D.replays.push(sid); sess.rp = true; sess.rpb = 0; } const chunk = raw.v2 || raw.k ? { t: num(raw.b || raw.t, t), k: S(raw.k, 8), p: pathNow, d: raw.d, vp: raw.vp, u: raw.u } : { t: num(raw.t || raw.b, t), p: pathNow, vp: raw.vp, m: raw.m, s: raw.s, c: raw.c, u: raw.u, snap: (typeof raw.snap === 'string' && raw.snap.length < 820000) ? raw.snap : undefined }; const size = JSON.stringify(chunk).length; if ((sess.rpb || 0) + size > LIMITS.replay_bytes_per_session) continue; sess.rpb = (sess.rpb || 0) + size; try { if (raw.k) appendNdjsonGz(path.join(siteDir(site.id), 'replay', day, sid + '.ndjson.gz'), chunk); else fs.appendFileSync((() => { const f = path.join(siteDir(site.id), 'replay', day, sid + '.ndjson'); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; })(), JSON.stringify(chunk) + '\n'); } catch {} if (raw.k === 'snap' && raw.full && st.heatmaps !== false) saveSnapshot(site, pathNow, sess.dev, raw.d, raw.vp); }
    else if (type === 'vis') { tl('vis', S(raw.s, 10)); }
    else if (type === 'cs') { const s = S(raw.s, 10); sess.cs = s; tl('cs', s); }
    else if (type === 'md') { const u = S(raw.u, 200); const a = S(raw.a, 10); tl('md', a + ' ' + u); if (sess.ev.length < LIMITS.events_per_session) sess.ev.push({ n: 'media:' + a, t, p: pathNow, pr: { url: u } }); live.name = 'media:' + a; }
    else if (type === 'id') { const props = raw.pr && typeof raw.pr === 'object' ? Object.fromEntries(Object.entries(raw.pr).slice(0, 12).map(([k, v]) => [S(k, 30), S(v, 80)])) : {}; sess.props = { ...(sess.props || {}), ...props }; }
    else continue;
    liveTouch(site.id, sess, live, day);
    if (convHit && live.type !== 'ping') { emit(site.id, { kind: 'goal', goal: convHit.name, sid, day, t }); convHit = null; }
  }
  if (processed) { DIRTY.add(dk); ROLL_DIRTY.add(dk); site.status = site.status || {}; site.status.last_event_at = nowIso(); site.status.events = (site.status.events || 0) + processed; if (v2) site.status.script_version = 2; SITES_DIRTY = true; }
  return { ok: true, n: processed, sid, day, new: sess ? sess.new : false };
}

/* ───────────────────────── instantáneas de página (mapas de calor) ───────────────────────── */
const SNAP_AT = new Map();
export const snapKey = (p, dev) => md5(p).slice(0, 12) + '-' + (dev || 'desktop');
function saveSnapshot(site, p, dev, data, vp) { try { if (!data || typeof data !== 'object') return; const k = site.id + ':' + snapKey(p, dev); const last = SNAP_AT.get(k) || 0; if (Date.now() - last < 6 * 3600e3) return; if (!replayAllowedByDisk()) return; const js = JSON.stringify(data); if (js.length > LIMITS.snapshot_bytes) return; SNAP_AT.set(k, Date.now()); writeJsonGz(path.join(siteDir(site.id), 'snapshots', snapKey(p, dev) + '.json.gz'), { p, dev, vp, t: Date.now(), d: data }); } catch {} }
export function snapshotOf(siteId, p, dev) { const tryDev = [dev, 'desktop', 'mobile', 'tablet'].filter(Boolean); for (const d of tryDev) { const f = path.join(siteDir(siteId), 'snapshots', snapKey(p, d) + '.json.gz'); if (fs.existsSync(f)) { const o = readJsonGz(f, null); if (o) return o; } } return null; }
export function listSnapshots(siteId) { const dir = path.join(siteDir(siteId), 'snapshots'); try { return fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).map((f) => { const o = readJsonGz(path.join(dir, f), null); return o ? { p: o.p, dev: o.dev, t: o.t } : null; }).filter(Boolean); } catch { return []; } }

/* ───────────────────────── grabaciones ───────────────────────── */
export function replayOf(siteId, day, sid) {
  const d = String(day).replace(/[^0-9-]/g, ''); const s = String(sid).replace(/[^A-Za-z0-9_-]/g, ''); const dir = path.join(siteDir(siteId), 'replay', d);
  const f2 = path.join(dir, s + '.ndjson.gz'); const f1 = path.join(dir, s + '.ndjson');
  if (fs.existsSync(f2)) { const chunks = readNdjsonGz(f2, 48 * 1024 * 1024) || []; return { format: 2, chunks: chunks.sort((a, b) => a.t - b.t) }; }
  if (fs.existsSync(f1)) { const chunks = readNdjson(f1, 16 * 1024 * 1024) || []; return { format: 1, chunks: chunks.sort((a, b) => a.t - b.t) }; }
  return null;
}
export function replayBytes(siteId, day, sid) { const d = String(day).replace(/[^0-9-]/g, ''); const s = String(sid).replace(/[^A-Za-z0-9_-]/g, ''); const dir = path.join(siteDir(siteId), 'replay', d); return U.fileSize(path.join(dir, s + '.ndjson.gz')) || U.fileSize(path.join(dir, s + '.ndjson')); }

/* ───────────────────────── limpieza ───────────────────────── */
export function prune(site) {
  const st = site.settings; const keepDays = num(st.retention_days, 365); const keepReplay = num(st.replay_days, 30); let removed = 0; const tz = st.timezone || 'UTC';
  const today = U.dayOf(Date.now(), tz); const cutoff = addDays(today, -keepDays), cutoffR = addDays(today, -keepReplay), cutoffS = Date.now() - 120 * 86400e3;
  for (const d of listDays(site.id)) if (d < cutoff) { try { fs.unlinkSync(dayFile(site.id, d)); } catch {} try { fs.unlinkSync(rollFile(site.id, d)); } catch {} DAYS.delete(site.id + ':' + d); DIRTY.delete(site.id + ':' + d); ROLLS.delete(site.id + ':' + d); removed++; }
  try { for (const d of fs.readdirSync(path.join(siteDir(site.id), 'replay'))) if (d < cutoffR) { fs.rmSync(path.join(siteDir(site.id), 'replay', d), { recursive: true, force: true }); removed++; } } catch {}
  try { const sd = path.join(siteDir(site.id), 'snapshots'); for (const f of fs.readdirSync(sd)) { const p = path.join(sd, f); if (fs.statSync(p).mtimeMs < cutoffS) { fs.unlinkSync(p); removed++; } } } catch {}
  const vc = addDays(today, -400); for (const h of '0123456789abcdef') { const sh = shard(site.id, h + 'x'); let ch = false; for (const [k, v] of Object.entries(sh.map)) if (v.l < vc) { delete sh.map[k]; ch = true; } if (ch) sh.dirty = true; }
  return removed;
}
export function pruneAll() { let n = 0; for (const s of sites()) { try { n += prune(s); } catch {} } return n; }
export function storageStats(siteId) { const dir = siteDir(siteId); return { total: U.dirSize(dir), days: U.dirSize(path.join(dir, 'days')), rollups: U.dirSize(path.join(dir, 'rollups')), replay: U.dirSize(path.join(dir, 'replay')), snapshots: U.dirSize(path.join(dir, 'snapshots')), visitors: U.dirSize(path.join(dir, 'visitors')), free: freeBytes() }; }
export function visitorStats(siteId, tz = 'UTC') { const all = visitorsAll(siteId); const vals = Object.values(all); const today = U.dayOf(Date.now(), tz); const week = addDays(today, -7); const month = addDays(today, -30); return { total: vals.length, returning: vals.filter((v) => v.n > 1).length, active_week: vals.filter((v) => v.l >= week).length, active_month: vals.filter((v) => v.l >= month).length, new_today: vals.filter((v) => v.f === today).length }; }
export function dirtyCount() { return DIRTY.size; }
export function _resetForTests() { DAYS.clear(); DIRTY.clear(); ROLL_DIRTY.clear(); ROLLS.clear(); VISITORS.clear(); LIVE.clear(); SID2DAY.clear(); SITES = null; RATE.clear(); SNAP_AT.clear(); diskCache = { t: 0, free: Infinity }; }
export default { VERSION, BASE, siteDir, GEO_DIR, LIMITS, DEFAULT_SETTINGS, sites, saveSites, siteById, siteByKey, siteByHost, createSite, updateSite, deleteSite, normGoal, normFunnel, normSegment, publicSite, freeBytes, replayAllowedByDisk, blankDay, loadDay, listDays, dayExists, visitorGet, visitorsAll, flush, startFlusher, sessionDim, buildRollup, rollupOf, subscribe, realtime, liveCounts, goalHit, rateOk, resolveCountry, ingest, snapKey, snapshotOf, listSnapshots, replayOf, replayBytes, prune, pruneAll, storageStats, visitorStats, dirtyCount, _resetForTests };
