// lib/pv-store.js — 🐲 Bytgon · v207 · CUENTAS CONECTADAS (credenciales de las cuentas del dueño en proveedores de IA)
// =====================================================================
// Qué guarda. Cuando el dueño conecta SU cuenta de un proveedor (hoy: «Sign in with ChatGPT», la vía oficial de OpenAI para usar
// el plan de ChatGPT en aplicaciones de código abierto y autoalojadas; Hugging Face por OAuth), el proveedor entrega credenciales
// OAuth: un token de acceso de una hora, un token de renovación que rota y un token de identidad. Viven AQUÍ y solo aquí:
//
//   data/providers/accounts.local.json     permisos 0600 · escritura atómica · fuera de git (.gitignore) y fuera del espejo
//                                          (lib/bytgon-sync.js ignora todo «*.local.json») · /data/ nunca se sirve como estático
//
// Reglas de la casa (y de la documentación de OpenAI, «Credential security»):
//   · ningún token sale del servidor: la API y la interfaz solo ven publicView() (correo, estado, caducidad, 4 últimos del cliente);
//   · nunca en URL, registros, libro de uso, memoria del agente ni almacenamiento del navegador;
//   · cada cuenta conserva SU client_id emitido y SU identidad verificada; jamás se mezclan los de dos cuentas;
//   · el identificador de equipo (ext_agent_host_id) se crea una vez por instalación, es opaco (urn:uuid:…) y no es una credencial.
// Sin dependencias. Síncrono a propósito (lecturas con caché por mtime: hasAccount() se llama en caliente desde el registro).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PV_STORE_BUILD = '207.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const dir = () => path.join(ROOT(), 'data', 'providers');
export const file = () => path.join(dir(), 'accounts.local.json');

const EMPTY = () => ({ version: 1, host: null, accounts: {}, active: {}, settings: {} });
let _cache = { key: '', doc: null };

function readDisk() {
  const f = file();
  let st = null; try { st = fs.statSync(f); } catch { return { doc: EMPTY(), key: 'none' }; }
  const key = f + '|' + st.mtimeMs + '|' + st.size;
  if (_cache.key === key && _cache.doc) return { doc: _cache.doc, key };
  let doc = null;
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j && typeof j === 'object') doc = { ...EMPTY(), ...j, accounts: (j.accounts && typeof j.accounts === 'object') ? j.accounts : {}, active: (j.active && typeof j.active === 'object') ? j.active : {}, settings: (j.settings && typeof j.settings === 'object') ? j.settings : {} }; }
  catch (e) {
    /* archivo ilegible: NO se pisa (podría tener credenciales recuperables a mano). Se aparta y se sigue en blanco. */
    try { fs.renameSync(f, f + '.ilegible-' + Date.now()); } catch {}
    console.warn('[proveedores] el archivo de cuentas no se podía leer y se ha apartado:', e && e.message);
  }
  if (!doc) doc = EMPTY();
  _cache = { key, doc };
  return { doc, key };
}
/** La carpeta de credenciales: solo para el dueño del proceso y con su PROPIO .gitignore («*»), para que tampoco entre en git en una
 *  instalación cuyo .gitignore general no la nombre. */
export function ensureDir() {
  const d = dir(); fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(d, 0o700); } catch {}
  try { const gi = path.join(d, '.gitignore'); if (!fs.existsSync(gi)) fs.writeFileSync(gi, '# credenciales de cuentas conectadas: nunca a git\n*\n', { mode: 0o600 }); } catch {}
  return d;
}
function writeDisk(doc) {
  const d = ensureDir(); const f = file();
  const tmp = f + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 1) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch {}
  _cache = { key: '', doc: null };
}
const clone = (o) => JSON.parse(JSON.stringify(o));

/** Lectura (copia): el documento entero. Solo para el servidor. */
export function load() { return clone(readDisk().doc); }
/** Leer–modificar–escribir. `fn(draft)` devuelve lo que quiera; si devuelve `false` exacto no se escribe. */
export function mutate(fn) {
  const draft = clone(readDisk().doc);
  const out = fn(draft);
  if (out === false) return out;
  writeDisk(draft);
  return out;
}

/** Identificador estable de ESTA instalación para OpenAI (ext_agent_host_id). Se crea la primera vez y no cambia. */
export function hostId() {
  const cur = readDisk().doc.host;
  if (cur && typeof cur.id === 'string' && /^urn:uuid:[0-9a-f-]{36}$/.test(cur.id)) return cur.id;
  return mutate((d) => { if (!d.host || !/^urn:uuid:[0-9a-f-]{36}$/.test(String(d.host.id || ''))) d.host = { id: 'urn:uuid:' + crypto.randomUUID(), created_at: new Date().toISOString() }; return d.host.id; });
}

export function newId(provider) { return String(provider || 'acc').replace(/[^a-z0-9_]/gi, '').slice(0, 20) + '_' + crypto.randomBytes(6).toString('hex'); }
export function list(provider = null) { const d = readDisk().doc; return Object.values(d.accounts).filter((a) => a && (!provider || a.provider === provider)).map(clone); }
export function get(id) { const a = readDisk().doc.accounts[String(id || '')]; return a ? clone(a) : null; }
export function put(rec) { if (!rec || !rec.id || !rec.provider) throw new Error('cuenta sin id o sin proveedor'); return mutate((d) => { d.accounts[rec.id] = { ...rec }; if (!d.active[rec.provider] || !d.accounts[d.active[rec.provider]]) d.active[rec.provider] = rec.id; return clone(d.accounts[rec.id]); }); }
/** Cambia campos de una cuenta que sigue existiendo. Devuelve la cuenta o null si ya no está. */
export function patch(id, fields) { return mutate((d) => { const a = d.accounts[id]; if (!a) return false; Object.assign(a, fields); for (const k of Object.keys(a)) if (a[k] === undefined) delete a[k]; return clone(a); }) || null; }
export function remove(id) { return mutate((d) => { const a = d.accounts[id]; if (!a) return false; delete d.accounts[id]; if (d.active[a.provider] === id) { const next = Object.values(d.accounts).find((x) => x.provider === a.provider); if (next) d.active[a.provider] = next.id; else delete d.active[a.provider]; } return true; }) === true; }
export function activeId(provider) { const d = readDisk().doc; const id = d.active[provider]; return id && d.accounts[id] ? id : ((Object.values(d.accounts).find((a) => a.provider === provider) || {}).id || null); }
export function active(provider) { const id = activeId(provider); return id ? get(id) : null; }
export function setActive(provider, id) { return mutate((d) => { const a = d.accounts[id]; if (!a || a.provider !== provider) return false; d.active[provider] = id; return true; }) === true; }
/** ¿Hay una cuenta UTILIZABLE de ese proveedor? (con credenciales y permiso; no la que pide volver a iniciar sesión) */
export function usable(a) { return !!(a && a.refresh_token && a.access_token && !a.needs_login && a.plan_enabled !== false); }
export function hasAccount(provider) { try { const a = active(provider); if (usable(a)) return true; return list(provider).some(usable); } catch { return false; } }

export function settings() { return clone(readDisk().doc.settings || {}); }
export function setSettings(patchObj) { return mutate((d) => { d.settings = { ...(d.settings || {}), ...(patchObj || {}) }; for (const k of Object.keys(d.settings)) if (d.settings[k] === undefined || d.settings[k] === null) delete d.settings[k]; return clone(d.settings); }); }

const tail = (s, n = 4) => { const v = String(s || ''); return v.length > n ? '…' + v.slice(-n) : (v ? '…' : ''); };
/** Vista SIN secretos de una cuenta: lo único que puede salir del servidor. */
export function publicView(a, { activeId: act = null } = {}) {
  if (!a) return null;
  return {
    id: a.id, provider: a.provider, label: a.label || '', email: a.email || '', name: a.name || '',
    active: act ? act === a.id : undefined,
    usable: usable(a), plan_enabled: a.plan_enabled !== false, needs_login: !!a.needs_login,
    created_at: a.created_at || null, saved_at: a.saved_at || null, expires_at: a.expires_at || null,
    last_ok_at: a.last_ok_at || null, last_error: a.last_error ? String(a.last_error).slice(0, 240) : null, last_error_at: a.last_error_at || null, last_error_code: a.last_error_code || null,
    limited_at: a.limited_at || null, welcome_pending: !!a.welcome_pending,
    scopes: Array.isArray(a.scopes) ? a.scopes.slice(0, 20) : [], client_tail: tail(a.client_id), imported: !!a.imported,
    models: a.models_cache && Array.isArray(a.models_cache.list) ? a.models_cache.list.length : 0, models_at: (a.models_cache && a.models_cache.at) || null,
    calls: a.calls || 0,
  };
}
export function publicList(provider = null) { const d = readDisk().doc; return Object.values(d.accounts).filter((a) => a && (!provider || a.provider === provider)).sort((x, y) => String(x.created_at || '').localeCompare(String(y.created_at || ''))).map((a) => publicView(a, { activeId: d.active[a.provider] || null })); }
export function _resetCache() { _cache = { key: '', doc: null }; }

export default { PV_STORE_BUILD, dir, file, ensureDir, load, mutate, hostId, newId, list, get, put, patch, remove, activeId, active, setActive, usable, hasAccount, settings, setSettings, publicView, publicList, _resetCache };
