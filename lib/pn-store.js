// lib/pn-store.js — v216 · PREFERENCIAS DEL PANEL EN EL SERVIDOR (Inicio: escritorio, «entrar siempre al chat», uso de cada lab)
// =====================================================================================================================
// Por qué en el servidor: hasta la v215 todo lo de interfaz vivía en el localStorage del navegador, que en el panel está al límite de
// su cuota y se purga («rescate de cuota»): un escritorio guardado ahí se pierde, y además no lo ve el móvil. Aquí vive en
// data/panel/prefs.json (datos del dueño: fuera de git y de las actualizaciones; no borrar).
//
//   read()            → { v, updatedAt, home: { entry, desk, intro }, usage: { <id>: { n, last } }, side }
//                        side (v234, el sidebar del chat) = null | { wide?: P, narrow?: P } — un perfil por tipo de pantalla;
//                        P = { open: { <id de sección>: bool }, order: [ids], cfg: true|false|null, av: 'min'|'max', avSize?: 'full'|'mid'|'min', avPos?: 'top'|'bottom', at }   (avSize y avPos: v238)
//   patch({ home, side }) → fusiona y guarda lo que venga, validado campo a campo (lo que no se entiende se descarta, no se guarda)
//   used(id)          → suma un uso al lab (para «lo que más usas»)
//
// Escritorio (home.desk): lista ordenada de
//   { id: '<id del registro>' }                               un acceso a un lab, estudio o herramienta
//   { id: 'l_xxxxxx', t: 'Nombre', href: 'https://…', i? }    un enlace propio
//   { id: 'f_xxxxxx', t: 'Nombre', items: [ …accesos… ] }     una carpeta (un nivel)
// home.desk === null → «de fábrica» (lo decide el registro de apps); una lista vacía es un escritorio vacío a propósito.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';

export const PN_BUILD = '234.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const FILE = () => path.join(ROOT(), 'data', 'panel', 'prefs.json');
const MAX_DESK = 120, MAX_FOLDER = 60, MAX_USAGE = 400;
const APP_ID = /^[a-z0-9][a-z0-9-]{0,40}$/, LINK_ID = /^l_[a-z0-9]{4,14}$/, FOLDER_ID = /^f_[a-z0-9]{4,14}$/, ICON = /^[a-z0-9][a-z0-9-]{0,40}$/;

const blank = () => ({ v: 1, updatedAt: 0, home: { entry: 'home', desk: null, intro: false }, usage: {}, side: null, mascot: null });
/* v234 · el sidebar del chat: qué secciones están abiertas, en qué orden, el grupo «Configuración» y el avatar (pequeño o grande) */
const SEC_ID = /^[A-Za-z][A-Za-z0-9_-]{0,48}$/, MAX_SIDE = 80;
function cleanProfile(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const open = {}; let n = 0; const o = x.open && typeof x.open === 'object' && !Array.isArray(x.open) ? x.open : {};
  for (const k of Object.keys(o)) { if (n >= MAX_SIDE) break; if (!SEC_ID.test(k) || typeof o[k] !== 'boolean') continue; open[k] = o[k]; n++; }
  const order = []; for (const k of (Array.isArray(x.order) ? x.order : [])) { if (order.length >= MAX_SIDE) break; if (typeof k === 'string' && SEC_ID.test(k) && !order.includes(k)) order.push(k); }
  const at = Number(x.at); const now = Date.now();
  const prof = { open, order, cfg: x.cfg === true || x.cfg === false ? x.cfg : null, av: x.av === 'max' ? 'max' : 'min', at: Number.isFinite(at) && at > 0 ? Math.min(Math.floor(at), now + 86400000) : now };
  /* v238 · el avatar del sidebar: tamaño y sitio (lo que no venga o no se entienda, no se guarda: manda la fábrica = arriba y a todo el ancho) */
  if (x.avSize === 'full' || x.avSize === 'mid' || x.avSize === 'min') prof.avSize = x.avSize;
  if (x.avPos === 'top' || x.avPos === 'bottom') prof.avPos = x.avPos;
  return prof;
}
export function cleanSide(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null; const out = {};
  for (const k of ['wide', 'narrow']) { const c = cleanProfile(x[k]); if (c) out[k] = c; }
  return Object.keys(out).length ? out : null;
}
/* v281 · la mascota: los ocho colores del dragón de la casa (los elige el dueño en el panel, o salen de su avatar) para que sea la MISMA en
   todos sus aparatos, en los labs y en la extensión. Solo colores #hex: acaban pintados en la página de quien los lee.
   user = los eligió alguien a mano · at = cuándo se guardaron (lo pone este servidor; con él se sabe quién va por delante) */
const MASCOT_KEYS = ['primary', 'mid', 'dark', 'cyan', 'accent', 'accent2', 'white', 'outline'], MASCOT_HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
export function cleanMascot(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const src = x.palette; if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
  const palette = {};
  for (const k of MASCOT_KEYS) { const c = src[k]; if (typeof c !== 'string' || !MASCOT_HEX.test(c)) return null; palette[k] = c.toLowerCase(); }
  const at = Number(x.at), now = Date.now();
  return { palette, user: x.user === true, at: Number.isFinite(at) && at > 0 ? Math.min(Math.floor(at), now + 86400000) : now };
}
const text = (s, n = 60) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/* un enlace propio solo puede ser http(s) o una ruta de esta misma casa (nunca javascript:, data:, etc.) */
export function safeHref(h) {
  const s = String(h == null ? '' : h).trim().slice(0, 600); if (!s) return '';
  if (/^\/(?!\/)[^\s<>"'\\]*$/.test(s)) return s;
  try { const u = new URL(s); if (u.protocol === 'http:' || u.protocol === 'https:') return u.href.slice(0, 600); } catch { /* no es una dirección */ }
  return '';
}
function cleanShortcut(x) {
  if (!x || typeof x !== 'object') return null; const id = String(x.id || '');
  if (LINK_ID.test(id)) { const href = safeHref(x.href), t = text(x.t); if (!href || !t) return null; const o = { id, t, href }; if (ICON.test(String(x.i || ''))) o.i = String(x.i); return o; }
  if (APP_ID.test(id) && !/^[lf]_/.test(id)) return { id };
  return null;
}
export function cleanDesk(desk) {
  if (desk === null) return null; if (!Array.isArray(desk)) return undefined;
  const out = [], seen = new Set();
  const take = (x) => { const c = cleanShortcut(x); if (!c || seen.has(c.id)) return null; seen.add(c.id); return c; };
  for (const x of desk) { if (out.length >= MAX_DESK) break; if (!x || typeof x !== 'object') continue;
    if (FOLDER_ID.test(String(x.id || ''))) { if (seen.has(x.id)) continue; seen.add(x.id); const items = []; for (const y of (Array.isArray(x.items) ? x.items : [])) { if (items.length >= MAX_FOLDER) break; const c = take(y); if (c) items.push(c); } out.push({ id: x.id, t: text(x.t) || 'Carpeta', items }); continue; }
    const c = take(x); if (c) out.push(c); }
  return out;
}
function normalize(raw) {
  const b = blank(); if (!raw || typeof raw !== 'object') return b;
  const h = raw.home && typeof raw.home === 'object' ? raw.home : {};
  b.updatedAt = Number(raw.updatedAt) || 0;
  b.home.entry = h.entry === 'chat' ? 'chat' : 'home';
  const d = cleanDesk(h.desk === undefined ? null : h.desk); b.home.desk = d === undefined ? null : d;
  b.home.intro = h.intro === true;
  b.side = raw.side ? cleanSide(raw.side) : null;
  b.mascot = raw.mascot ? cleanMascot(raw.mascot) : null;   /* v281 */
  const u = raw.usage && typeof raw.usage === 'object' ? raw.usage : {};
  for (const k of Object.keys(u).slice(0, MAX_USAGE)) { if (!APP_ID.test(k) && !LINK_ID.test(k)) continue; const n = Math.max(0, Math.min(1e9, Math.floor(Number(u[k] && u[k].n) || 0))); if (n) b.usage[k] = { n, last: Number(u[k].last) || 0 }; }
  return b;
}
export function read() {
  try { return normalize(JSON.parse(fs.readFileSync(FILE(), 'utf8'))); } catch { return blank(); }
}
function write(p) {
  const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true });
  p.updatedAt = Date.now(); const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(p), { mode: 0o600 }); fs.renameSync(tmp, f);
  return p;
}
/* fusiona solo lo que viene y se entiende; devuelve las preferencias completas ya guardadas */
export function patch(body) {
  const p = read(); const h = body && typeof body.home === 'object' && body.home ? body.home : null; let changed = false;
  if (h) {
    if (h.entry === 'chat' || h.entry === 'home') { if (p.home.entry !== h.entry) changed = true; p.home.entry = h.entry; }
    if (h.desk !== undefined) { const d = cleanDesk(h.desk); if (d !== undefined) { p.home.desk = d; changed = true; } }
    if (typeof h.intro === 'boolean') { if (p.home.intro !== h.intro) changed = true; p.home.intro = h.intro; }
  }
  if (body && body.side !== undefined && body.side !== null) { const c = cleanSide(body.side); if (c) { const next = { ...(p.side || {}), ...c }; if (JSON.stringify(next) !== JSON.stringify(p.side)) { p.side = next; changed = true; } } }   /* v234 · se funde por perfil */
  /* v281 · los colores de la mascota: se guardan enteros o no se guardan; la fecha la pone ESTE servidor; guardar los mismos no reescribe nada */
  if (body && body.mascot && typeof body.mascot === 'object') { const c = cleanMascot({ palette: body.mascot.palette, user: body.mascot.user, at: Date.now() }); if (c && (!p.mascot || c.user !== p.mascot.user || JSON.stringify(c.palette) !== JSON.stringify(p.mascot.palette))) { p.mascot = c; changed = true; } }
  return changed ? write(p) : p;
}
export function used(id) {
  id = String(id || ''); if (!APP_ID.test(id) && !LINK_ID.test(id)) return null;
  const p = read(); const keys = Object.keys(p.usage);
  if (!p.usage[id] && keys.length >= MAX_USAGE) { const oldest = keys.sort((a, b) => (p.usage[a].last || 0) - (p.usage[b].last || 0))[0]; delete p.usage[oldest]; }
  const cur = p.usage[id] || { n: 0, last: 0 }; p.usage[id] = { n: cur.n + 1, last: Date.now() };
  write(p); return p.usage[id];
}
export const PN_MASCOT = '281.0';   /* v281 · las preferencias guardan los colores de la mascota (PN_BUILD no se toca: lo comparan los bancos del sidebar) */
export const get = read;            /* v281 · otro nombre para read(): así lo pide quien da la mascota a un dispositivo */
export default { PN_BUILD, PN_MASCOT, read, get, patch, used, cleanDesk, cleanSide, cleanMascot, safeHref };
