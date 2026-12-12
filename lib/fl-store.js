// lib/fl-store.js — v218 · FILES LAB 2: el ESCRITORIO guardado en el servidor (igual en el ordenador y en el móvil)
// =====================================================================================================================
// data/files/desk.json (solo para el dueño, 0600; fuera de git, de las semillas y de las actualizaciones):
//   pins    lo que el usuario ha fijado en su escritorio, en SU orden:
//             { id:'p_…', root, path, k:'d'|'f', t? }      una carpeta o un archivo (t = nombre propio opcional)
//             { id:'u_…', t, href }                         un enlace (http(s) o una ruta de la casa)
//             { id:'f_…', t, items:[ …fichas… ] }           un grupo (un nivel)
//   recents lo último abierto (carpetas y archivos), sin repetir, lo más nuevo primero (40)
//   usage   cuántas veces y cuándo se ha abierto cada carpeta → «Más usadas» (400)
//   prefs   vista, orden, ocultos, por dónde se entra y la última carpeta
// Todo lo que entra se valida campo a campo: nunca se guarda una ruta con «..», una ubicación desconocida ni un enlace `javascript:`.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataDir, roots, cleanSegs } from './fl-paths.js';

export const DESK_V = 1;
const MAX_PINS = 120, MAX_GROUP = 60, MAX_RECENTS = 40, MAX_USAGE = 400;
const file = () => path.join(dataDir(), 'desk.json');

const str = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const rid = (p) => p + '_' + crypto.randomBytes(5).toString('hex');
function safeHref(h) { const s = str(h, 600); if (/^https?:\/\/[^\s]+$/i.test(s)) return s; if (/^\/(?!\/)[^\s]*$/.test(s)) return s; return ''; }
function cleanPath(p) { try { return cleanSegs(p).join('/'); } catch { return null; } }

function cleanPin(x, depth = 0) {
  if (!x || typeof x !== 'object') return null;
  const id = str(x.id, 24);
  if (Array.isArray(x.items)) {
    if (depth > 0) return null;
    const items = x.items.map((y) => cleanPin(y, 1)).filter(Boolean).slice(0, MAX_GROUP);
    return { id: /^f_[a-z0-9]{4,20}$/.test(id) ? id : rid('f'), t: str(x.t, 40) || 'Grupo', items };
  }
  if (x.href != null) {
    const href = safeHref(x.href); if (!href) return null;
    return { id: /^u_[a-z0-9]{4,20}$/.test(id) ? id : rid('u'), t: str(x.t, 40) || href.replace(/^https?:\/\//, '').slice(0, 40), href };
  }
  const root = str(x.root, 12); if (!roots()[root]) return null;
  const p = cleanPath(x.path); if (p == null) return null;
  const out = { id: /^p_[a-z0-9]{4,20}$/.test(id) ? id : rid('p'), root, path: p, k: x.k === 'f' ? 'f' : 'd' };
  const t = str(x.t, 60); if (t) out.t = t;
  return out;
}
export function cleanPins(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set(); const out = [];
  for (const x of list) { const p = cleanPin(x); if (!p || seen.has(p.id)) continue; seen.add(p.id); out.push(p); if (out.length >= MAX_PINS) break; }
  return out;
}
const VIEWS = ['grid', 'list'], SORTS = ['name', 'date', 'size', 'type'], STARTS = ['desk', 'last'];
function cleanPrefs(p, base) {
  const o = { ...base }; if (!p || typeof p !== 'object') return o;
  if (VIEWS.includes(p.view)) o.view = p.view;
  if (SORTS.includes(p.sort)) o.sort = p.sort;
  if (p.dir === 1 || p.dir === -1) o.dir = p.dir;
  if (typeof p.hidden === 'boolean') o.hidden = p.hidden;
  if (STARTS.includes(p.start)) o.start = p.start;
  if (typeof p.intro === 'boolean') o.intro = p.intro;
  if (p.last && typeof p.last === 'object' && roots()[p.last.root]) { const lp = cleanPath(p.last.path); if (lp != null) o.last = { root: p.last.root, path: lp }; }
  return o;
}
const PREFS0 = { view: 'grid', sort: 'name', dir: 1, hidden: false, start: 'desk', intro: false, last: null };
const blank = () => ({ v: DESK_V, pins: null, recents: [], usage: {}, prefs: { ...PREFS0 }, updatedAt: 0 });

export function read() {
  let j = null; try { j = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { /* sin archivo: de fábrica */ }
  const d = blank(); if (!j || typeof j !== 'object') return d;
  d.pins = j.pins === null || j.pins === undefined ? null : cleanPins(j.pins);
  if (Array.isArray(j.recents)) d.recents = j.recents.map((r) => { if (!r || !roots()[r.root]) return null; const p = cleanPath(r.path); if (p == null) return null; return { root: r.root, path: p, k: r.k === 'f' ? 'f' : 'd', at: Number(r.at) || 0 }; }).filter(Boolean).slice(0, MAX_RECENTS);
  if (j.usage && typeof j.usage === 'object') for (const [k, u] of Object.entries(j.usage)) { if (!/^(home|project):/.test(k) || !u) continue; d.usage[k] = { n: Math.max(0, Math.min(1e6, Number(u.n) || 0)), at: Number(u.at) || 0 }; }
  d.prefs = cleanPrefs(j.prefs, PREFS0); d.updatedAt = Number(j.updatedAt) || 0;
  return d;
}
function write(d) {
  d.updatedAt = Date.now(); const f = file(); fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(d), { mode: 0o600 }); fs.renameSync(tmp, f);
  return d;
}

/** Guarda lo que venga: { pins?: [...]|null, prefs?: {...} }.  pins:null = volver al escritorio de fábrica. */
export function patch(body = {}) {
  const d = read();
  if ('pins' in body) d.pins = body.pins === null ? null : cleanPins(body.pins);
  if (body.prefs) d.prefs = cleanPrefs(body.prefs, d.prefs);
  return write(d);
}
/** Anota que se ha abierto una carpeta o un archivo (recientes; y, para carpetas, uso). */
export function touch(root, rel, kind = 'd') {
  if (!roots()[root]) return null; const p = cleanPath(rel); if (p == null) return null; const k = kind === 'f' ? 'f' : 'd';
  const d = read(); const now = Date.now();
  if (p) d.recents = [{ root, path: p, k, at: now }, ...d.recents.filter((r) => !(r.root === root && r.path === p))].slice(0, MAX_RECENTS);   /* la ubicación entera no es un «reciente» */
  if (k === 'd' && p) {
    const key = root + ':' + p; const u = d.usage[key] || { n: 0, at: 0 }; d.usage[key] = { n: u.n + 1, at: now };
    const keys = Object.keys(d.usage); if (keys.length > MAX_USAGE) { keys.sort((a, b) => d.usage[a].at - d.usage[b].at).slice(0, keys.length - MAX_USAGE).forEach((x) => delete d.usage[x]); }
  }
  d.prefs.last = { root, path: k === 'd' ? p : p.split('/').slice(0, -1).join('/') };
  return write(d);
}
/** Cuando algo se mueve, se renombra o se tira: sus fichas, recientes y contadores le siguen (o se van). `to` = null → se quitan. */
export function follow(root, from, toRoot = null, to = null) {
  const d = read(); const pre = from + '/'; let hit = false;
  const map = (r, p) => { if (r !== root) return undefined; if (p === from) return to; if (p.startsWith(pre)) return to == null ? null : to + '/' + p.slice(pre.length); return undefined; };
  const fixPins = (list) => list.map((x) => { if (x.items) { x.items = fixPins(x.items); return x; } if (!x.root) return x; const m = map(x.root, x.path); if (m === undefined) return x; hit = true; if (m === null) return null; return { ...x, root: toRoot || x.root, path: m }; }).filter(Boolean);
  if (d.pins) d.pins = fixPins(d.pins);
  d.recents = d.recents.map((r) => { const m = map(r.root, r.path); if (m === undefined) return r; hit = true; return m === null ? null : { ...r, root: toRoot || r.root, path: m }; }).filter(Boolean);
  for (const key of Object.keys(d.usage)) { const i = key.indexOf(':'); const m = map(key.slice(0, i), key.slice(i + 1)); if (m === undefined) continue; hit = true; const u = d.usage[key]; delete d.usage[key]; if (m !== null) d.usage[(toRoot || root) + ':' + m] = u; }
  if (d.prefs.last) { const m = map(d.prefs.last.root, d.prefs.last.path); if (m !== undefined) { hit = true; d.prefs.last = m === null ? null : { root: toRoot || root, path: m }; } }
  return hit ? write(d) : d;
}
/** «Más usadas»: carpetas por uso reciente (cada 14 días sin abrirse, la mitad). */
export function mostUsed(d, n = 8) {
  const now = Date.now();
  return Object.entries(d.usage).map(([key, u]) => { const i = key.indexOf(':'); return { root: key.slice(0, i), path: key.slice(i + 1), n: u.n, at: u.at, score: u.n * Math.pow(0.5, (now - u.at) / (14 * 864e5)) }; })
    .filter((x) => x.n >= 2).sort((a, b) => b.score - a.score).slice(0, n);
}

export default { DESK_V, read, patch, touch, follow, mostUsed, cleanPins };
