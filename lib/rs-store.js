// lib/rs-store.js — 🐲 Bytgon · v211 (v212: + intermediarios) · REDES 2 · almacén PRIVADO de las redes sociales conectadas
// =====================================================================
// Hasta la v210 las credenciales de las redes (la app de desarrollador y los tokens de cada cuenta) solo vivían en la memoria del proceso
// (process.env) y, si había GitHub o Vercel configurados, en el `.env` del repositorio o en las variables de Vercel. En un servidor
// propio sin GitHub ni Vercel («lo local prevalece», v205) no se guardaban en ningún sitio: un reinicio las borraba.
//
//   data/social/accounts.local.json     permisos 0600 · escritura atómica · fuera de git (su propio .gitignore «*») y fuera del espejo
//                                       (lib/bytgon-sync.js ignora todo «*.local.json») · /data/ nunca se sirve como estático
//
// Qué guarda: apps{} (client id/secret de la app de desarrollador, por familia: google · meta · tiktok · x · linkedin · …),
// accounts{} (por red: tokens, caducidad, la cuenta/página/canal elegido y los disponibles), pending{} (autorizaciones OAuth en curso,
// de un solo uso y 15 minutos) y, desde la v212, brokers{} (la clave de un intermediario como Composio, que pone él la app aprobada y
// guarda él los tokens: aquí solo queda su clave y el identificador de cada conexión). NADA de esto sale del servidor: la interfaz y el
// agente solo ven publicView().
// Compatibilidad: lo que una instalación anterior tuviera en variables de entorno (YOUTUBE_CLIENT_ID, FACEBOOK_PAGE_ACCESS_TOKEN…) se
// sigue leyendo como respaldo (legacy()), sin borrarlo ni moverlo.
// Sin dependencias. Síncrono a propósito (lecturas con caché por mtime).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const RS_STORE_BUILD = '212.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const dir = () => path.join(ROOT(), 'data', 'social');
export const file = () => path.join(dir(), 'accounts.local.json');

const EMPTY = () => ({ version: 1, apps: {}, accounts: {}, pending: {}, settings: {}, brokers: {}, log: [] });
let _cache = { key: '', doc: null };

function readDisk() {
  const f = file();
  let st = null; try { st = fs.statSync(f); } catch { return { doc: EMPTY(), key: 'none' }; }
  const key = f + '|' + st.mtimeMs + '|' + st.size;
  if (_cache.key === key && _cache.doc) return { doc: _cache.doc, key };
  let doc = null;
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && typeof j === 'object') { doc = { ...EMPTY(), ...j }; for (const k of ['apps', 'accounts', 'pending', 'settings', 'brokers']) if (!doc[k] || typeof doc[k] !== 'object' || Array.isArray(doc[k])) doc[k] = {}; if (!Array.isArray(doc.log)) doc.log = []; } }
  catch (e) {
    /* archivo ilegible: NO se pisa (podría tener credenciales recuperables a mano). Se aparta y se sigue en blanco. */
    try { fs.renameSync(f, f + '.ilegible-' + Date.now()); } catch { /* sin permisos: se deja */ }
    console.warn('[redes] el archivo de cuentas no se podía leer y se ha apartado:', e && e.message);
  }
  if (!doc) doc = EMPTY();
  _cache = { key, doc };
  return { doc, key };
}
/** La carpeta: solo para el dueño del proceso y con su PROPIO .gitignore («*»), para que tampoco entre en git en una instalación cuyo
 *  .gitignore general no la nombre. */
export function ensureDir() {
  const d = dir(); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(d, 0o700); } catch { /* otro dueño */ }
  try { const gi = path.join(d, '.gitignore'); if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# credenciales de las redes sociales conectadas: nunca a git\n*\n', { mode: 0o600 }); } catch { /* opcional */ }
  return d;
}
function writeDisk(doc) {
  const d = ensureDir(); const f = file();
  const tmp = path.join(d, '.accounts.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex'));
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch { /* otro dueño */ }
  _cache = { key: '', doc: null };
}
const clone = (o) => JSON.parse(JSON.stringify(o));
/** Lee, deja que `fn` cambie una copia y la escribe. Devuelve lo que devuelva fn. */
function mutate(fn) {
  const doc = clone(readDisk().doc); const out = fn(doc);
  try { writeDisk(doc); }
  catch (e) { const err = new Error('No se pueden guardar las redes sociales en este equipo (' + String((e && (e.code || e.message)) || e).slice(0, 60) + '). Hace falta un servidor u ordenador con disco propio y permiso de escritura en data/social.'); err.status = 507; err.userFacing = true; throw err; }
  return out;
}
const clean = (s, n = 4000) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
const nowIso = () => new Date().toISOString();

/* ───────── apps de desarrollador (client id / secret), por familia ───────── */
export function getApp(family) { const a = readDisk().doc.apps[String(family)]; return a && a.client_id && a.client_secret ? { client_id: a.client_id, client_secret: a.client_secret, saved_at: a.saved_at || null } : null; }
export function setApp(family, { client_id, client_secret }) {
  const id = clean(client_id, 400), sec = clean(client_secret, 400);
  if (!id || !sec) throw new Error('Faltan el identificador y el secreto de la app.');
  return mutate((d) => { d.apps[String(family)] = { client_id: id, client_secret: sec, saved_at: nowIso() }; return true; });
}
export function clearApp(family) { return mutate((d) => { const had = !!d.apps[String(family)]; delete d.apps[String(family)]; return had; }); }

/* ───────── intermediarios (v212): la clave de API de Composio, puesta desde la pantalla de Redes ───────── */
export function getBroker(name) { const b = readDisk().doc.brokers[String(name)]; return b && b.api_key ? { api_key: b.api_key, user_id: b.user_id || null, saved_at: b.saved_at || null } : null; }
export function setBroker(name, { api_key, user_id }) {
  const key = clean(api_key, 400); if (!key) throw new Error('Falta la clave.');
  return mutate((d) => { const cur = d.brokers[String(name)] || {}; d.brokers[String(name)] = { ...cur, api_key: key, ...(user_id ? { user_id: clean(user_id, 200) } : {}), saved_at: nowIso() }; return true; });
}
export function clearBroker(name) { return mutate((d) => { const had = !!d.brokers[String(name)]; delete d.brokers[String(name)]; return had; }); }

/* ───────── cuentas conectadas, por red ───────── */
export function getAccount(network) { const a = readDisk().doc.accounts[String(network)]; return a && typeof a === 'object' ? clone(a) : null; }
export function setAccount(network, acc) { if (!acc || typeof acc !== 'object') throw new Error('cuenta no válida'); return mutate((d) => { d.accounts[String(network)] = { ...acc, updated_at: nowIso(), connected_at: acc.connected_at || (d.accounts[String(network)] && d.accounts[String(network)].connected_at) || nowIso() }; return true; }); }
export function patchAccount(network, patch) { return mutate((d) => { const cur = d.accounts[String(network)]; if (!cur) return false; d.accounts[String(network)] = { ...cur, ...patch, updated_at: nowIso() }; return true; }); }
export function clearAccount(network) { return mutate((d) => { const had = !!d.accounts[String(network)]; delete d.accounts[String(network)]; return had; }); }
export function listAccounts() { return Object.keys(readDisk().doc.accounts); }

/* ───────── autorizaciones OAuth en curso: de un solo uso, 15 minutos ───────── */
const PENDING_MS = 15 * 60e3;
export function newPending(network, extra = {}) {
  const state = crypto.randomBytes(18).toString('base64url') + '.' + String(network).replace(/[^a-z0-9_]/gi, '');
  mutate((d) => { const now = Date.now(); for (const [k, v] of Object.entries(d.pending)) if (!v || now - (v.at || 0) > PENDING_MS) delete d.pending[k]; d.pending[state] = { network: String(network), at: now, ...extra }; });
  return state;
}
/** Mira una autorización en curso sin gastarla (para arrancar la ventana del proveedor). */
export function peekPending(state) { const p = readDisk().doc.pending[String(state || '')]; if (!p || Date.now() - (p.at || 0) > PENDING_MS) return null; return clone(p); }
/** Añade datos a una autorización en curso (el identificador que da el intermediario al crear el enlace). */
export function patchPending(state, patch) { return mutate((d) => { const p = d.pending[String(state || '')]; if (!p) return false; d.pending[String(state)] = { ...p, ...patch }; return true; }); }
/** La autorización en curso más reciente de una red (para preguntar cómo va sin esperar al retorno). */
export function findPending(network, filter) { let best = null; for (const [k, v] of Object.entries(readDisk().doc.pending)) { if (!v || v.network !== String(network) || Date.now() - (v.at || 0) > PENDING_MS) continue; if (filter && !filter(v)) continue; if (!best || (v.at || 0) > (best.at || 0)) best = { ...clone(v), state: k }; } return best; }
/** La gasta: devuelve sus datos una sola vez (el retorno del proveedor). */
export function takePending(state) { return mutate((d) => { const p = d.pending[String(state || '')]; if (!p) return null; delete d.pending[String(state)]; if (Date.now() - (p.at || 0) > PENDING_MS) return null; return p; }); }

/* ───────── ajustes sueltos (p. ej. la última dirección pública con la que el dueño abrió el panel) ───────── */
export function setting(k) { const v = readDisk().doc.settings[String(k)]; return v === undefined ? null : v; }
export function setSetting(k, v) { if (setting(k) === v) return false; return mutate((d) => { d.settings[String(k)] = v; return true; }); }

/* ───────── diario corto de publicaciones (las 60 últimas; sin tokens) ───────── */
export function logPublish(entry) { try { mutate((d) => { d.log.push({ at: nowIso(), ...entry }); if (d.log.length > 60) d.log = d.log.slice(-60); }); } catch { /* el diario nunca rompe una publicación */ } }
export function recentLog(n = 20) { return clone(readDisk().doc.log.slice(-Math.max(1, Math.min(60, n))).reverse()); }

/* ───────── respaldo: lo que una instalación anterior tenía en variables de entorno ───────── */
const env = (k) => { const v = process.env[k]; return v && String(v).trim() ? String(v).trim() : null; };
export const LEGACY = {
  apps: { google: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'], meta: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'], tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'] },
  accounts: {
    youtube: { access_token: 'YOUTUBE_ACCESS_TOKEN', refresh_token: 'YOUTUBE_REFRESH_TOKEN', expires_at: 'YOUTUBE_TOKEN_EXPIRES_AT' },
    facebook: { access_token: 'FACEBOOK_ACCESS_TOKEN', expires_at: 'FACEBOOK_TOKEN_EXPIRES_AT', page_id: 'FACEBOOK_PAGE_ID', page_token: 'FACEBOOK_PAGE_ACCESS_TOKEN' },
    instagram: { access_token: 'INSTAGRAM_ACCESS_TOKEN', expires_at: 'INSTAGRAM_TOKEN_EXPIRES_AT', page_id: 'INSTAGRAM_PAGE_ID', page_token: 'INSTAGRAM_PAGE_ACCESS_TOKEN', ig_id: 'INSTAGRAM_BUSINESS_ACCOUNT_ID' },
    tiktok: { access_token: 'TIKTOK_ACCESS_TOKEN', refresh_token: 'TIKTOK_REFRESH_TOKEN', expires_at: 'TIKTOK_TOKEN_EXPIRES_AT' },
  },
};
export function legacyApp(family) { const k = LEGACY.apps[family]; if (!k) return null; const id = env(k[0]), sec = env(k[1]); return id && sec ? { client_id: id, client_secret: sec, legacy: true } : null; }
export function legacyAccount(network) {
  const map = LEGACY.accounts[network]; if (!map) return null; const out = {}; for (const [f, k] of Object.entries(map)) { const v = env(k); if (v) out[f] = f === 'expires_at' ? (Number(v) || null) : v; }
  if (!out.access_token && !out.page_token) return null;
  if (network === 'facebook' && !(out.page_id && out.page_token)) return null;
  if (network === 'instagram' && !(out.ig_id && (out.page_token || out.access_token))) return null;
  return { ...out, legacy: true, flow: network === 'instagram' ? 'facebook' : undefined };
}
/** La app y la cuenta EFECTIVAS: lo guardado aquí manda; si no hay, lo que hubiera en el entorno. */
export function appOf(family) { return getApp(family) || legacyApp(family); }
export function accountOf(network) { const a = getAccount(network); if (a) return a.disconnected ? null : a;   /* «desconectada» a mano tapa lo que hubiera en el entorno */ return legacyAccount(network); }

export function _resetCacheForTests() { _cache = { key: '', doc: null }; }
export default { RS_STORE_BUILD, dir, file, ensureDir, getApp, setApp, clearApp, getBroker, setBroker, clearBroker, patchPending, findPending, getAccount, setAccount, patchAccount, clearAccount, listAccounts, newPending, peekPending, takePending, logPublish, recentLog, setting, setSetting, legacyApp, legacyAccount, appOf, accountOf, LEGACY, _resetCacheForTests };
