// lib/pc2-devices.js — CONTROL 2 · LOS DISPOSITIVOS Y SUS CREDENCIALES
// =====================================================================================================================
// Cada aparato que el agente puede manejar (un PC con su Puente, una extensión, un teléfono) tiene SU credencial:
//   · se obtiene emparejando con un código de un solo uso que da el dueño (8 símbolos, 10 minutos, pocos intentos);
//   · el secreto solo lo guarda el aparato: aquí queda su huella (sha256 con sal), nunca el secreto;
//   · se revoca un aparato sin tocar los demás, y caduca si deja de usarse.
// Con esa credencial solo se puede hablar por el canal del dispositivo (api/pc2-device.js) y solo como ese aparato:
// no abre tareas, no lee nada del dueño, no ve otros aparatos.
// El Puente v224, que no sabe salir a internet, usa de «porteador» la pestaña del panel: el dueño (con su sesión) pide para
// ella una credencial corta (12 h) con carrier().
// Datos: data/pc2/devices.json (0600; del dueño: no borrar; fuera de git, de semillas y de actualizaciones).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEVICES_BUILD = 'pc2-1';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const baseDir = () => process.env.BYTGON_PC2_DIR || path.join(ROOT(), 'data', 'pc2');
const FILE = () => path.join(baseDir(), 'devices.json');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   /* sin 0/O ni 1/I: se dicta y se teclea sin dudas */
const KINDS = new Set(['pc', 'android', 'iphone', 'browser', 'other']);
const PLATFORMS = new Set(['win32', 'darwin', 'linux', 'android', 'ios', 'chrome', 'other']);
const CODE_MS = 10 * 60000, CODE_TRIES = 5, MAX_DEVICES = 40;
const TOKEN_MS = 180 * 24 * 3600000;          /* una credencial sin usar 180 días deja de valer (cada uso la renueva) */
const CARRIER_MS = 12 * 3600000;              /* la de una pestaña porteadora: 12 horas */
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const clean = (t, n) => String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const err = (code, error, status = 400) => Object.assign(new Error(error), { code, status });

export function createDevices({ now = Date.now, file = null } = {}) {
  const F = () => file || FILE();
  let cache = null, dirtySeen = false, flushTimer = null;
  const codes = new Map();                    /* huella del código → { exp, tries, by } (solo en memoria) */
  let badRedeems = 0;

  function load() {
    if (cache) return cache;
    try { const j = JSON.parse(fs.readFileSync(F(), 'utf8')); cache = j && typeof j === 'object' && j.devices && typeof j.devices === 'object' ? j : { v: 1, devices: {} }; }
    catch { cache = { v: 1, devices: {} }; }
    return cache;
  }
  function save() {
    const f = F(); const dir = path.dirname(f);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = f + '.' + process.pid + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, f); try { fs.chmodSync(f, 0o600); } catch { /* Windows */ }
    dirtySeen = false;
  }
  /* «visto por última vez» cambia en cada sondeo: se apunta en memoria y se lleva al disco como mucho cada 5 minutos */
  function seen(d) { d.last_seen = now(); if (!d.carrier) d.expires = d.last_seen + TOKEN_MS; dirtySeen = true; if (!flushTimer) { flushTimer = setTimeout(() => { flushTimer = null; if (dirtySeen) { try { save(); } catch { /* se reintenta en el siguiente */ } } }, 5 * 60000); if (flushTimer.unref) flushTimer.unref(); } }
  const pub = (d) => ({ id: d.id, name: d.name, kind: d.kind, platform: d.platform, agent: d.agent, agent_version: d.agent_version, created: d.created, last_seen: d.last_seen || 0, expires: d.expires || 0,
    enabled: d.enabled !== false, unattended: d.unattended === true, talk: d.talk === true, carrier: d.carrier === true, revoked: d.revoked === true });
  const mint = () => { const secret = crypto.randomBytes(32).toString('base64url'); const salt = crypto.randomBytes(12).toString('hex'); return { secret, salt, hash: sha(salt + ':' + secret) }; };
  function describe(input = {}) {
    const kind = KINDS.has(input.kind) ? input.kind : 'other'; const platform = PLATFORMS.has(input.platform) ? input.platform : 'other';
    return { name: clean(input.name, 60) || ({ pc: 'Ordenador', android: 'Teléfono Android', iphone: 'iPhone', browser: 'Navegador', other: 'Dispositivo' })[kind], kind, platform, agent: clean(input.agent, 40), agent_version: clean(input.agent_version, 20) };
  }

  /* ───────── emparejar ───────── */
  /** El dueño pide un código. Devuelve el código en claro UNA vez (aquí solo queda su huella). */
  /** `talk`: el aparato que canjee ESTE código nace con permiso para hablar con Bytgon (lo decide el dueño al pedir el código). */
  function pairStart({ by = '', talk = false } = {}) {
    const t = now(); for (const [k, c] of codes) if (c.exp <= t) codes.delete(k);
    if (codes.size >= 5) throw err('too_many', 'Ya hay cinco códigos de emparejado abiertos: usa uno o espera a que caduquen.', 429);
    let code = ''; const rnd = crypto.randomBytes(8); for (let i = 0; i < 8; i++) code += ALPHABET[rnd[i] % 32];
    codes.set(sha('pair:' + code), { exp: t + CODE_MS, tries: 0, by: clean(by, 80), talk: talk === true });
    return { code, pretty: code.slice(0, 4) + '-' + code.slice(4), expires: t + CODE_MS, ttl_s: CODE_MS / 1000, talk: talk === true };
  }
  function pairCancel() { const n = codes.size; codes.clear(); return { ok: true, cancelled: n }; }
  const pairOpen = () => { const t = now(); let n = 0; for (const c of codes.values()) if (c.exp > t) n++; return n; };
  /** El aparato canjea el código → su credencial (se enseña UNA vez). */
  function pairRedeem({ code = '', device = {} } = {}) {
    const t = now(); const norm = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const key = sha('pair:' + norm); const c = codes.get(key);
    if (!c || c.exp <= t || norm.length !== 8) {
      /* un código equivocado gasta un intento de TODOS los abiertos: con 5 fallos por código abierto se anulan (nadie adivina 40 bits en 5 intentos) */
      badRedeems++; let alive = 0; for (const [k, x] of codes) { if (x.exp <= t) { codes.delete(k); continue; } x.tries++; if (x.tries >= CODE_TRIES) codes.delete(k); else alive++; }
      throw err('bad_code', alive ? 'Ese código no vale. Míralo otra vez en el panel.' : 'Ese código no vale o ha caducado: pide otro en el panel.', 403);
    }
    codes.delete(key);                                     /* un solo uso, también si lo que sigue falla */
    const db = load(); const live = Object.values(db.devices).filter((d) => !d.revoked);
    if (live.length >= MAX_DEVICES) throw err('too_many', 'Hay demasiados dispositivos emparejados: quita alguno.', 409);
    const m = mint(); const id = 'dv_' + crypto.randomBytes(8).toString('hex').slice(0, 12);
    const d = { id, ...describe(device), salt: m.salt, hash: m.hash, created: t, last_seen: 0, expires: t + TOKEN_MS, enabled: true, unattended: false, talk: c.talk === true, carrier: false, revoked: false, paired_by: c.by };
    db.devices[id] = d; save();
    return { device: pub(d), token: id + '.' + m.secret };
  }
  /** La pestaña del panel hace de porteador de un Puente v224: credencial de 12 h para ESE equipo (el mismo equipo conserva su ficha). */
  function carrier({ bridge = {}, by = '' } = {}) {
    const t = now(); const db = load();
    const host = clean(bridge.host, 80); const home = clean(bridge.home, 200); const platform = PLATFORMS.has(bridge.os) ? bridge.os : 'other';
    const ckey = sha('carrier:' + host + '|' + home + '|' + platform).slice(0, 24);
    let d = Object.values(db.devices).find((x) => x.carrier && x.carrier_key === ckey && !x.revoked);
    const m = mint();
    if (!d) {
      if (Object.values(db.devices).filter((x) => !x.revoked).length >= MAX_DEVICES) throw err('too_many', 'Hay demasiados dispositivos emparejados: quita alguno.', 409);
      const id = 'dv_' + crypto.randomBytes(8).toString('hex').slice(0, 12);
      d = { id, ...describe({ name: host || 'Este ordenador', kind: 'pc', platform, agent: 'bytgon-bridge', agent_version: clean(bridge.version, 20) }), created: t, enabled: true, unattended: false, carrier: true, carrier_key: ckey, revoked: false, paired_by: clean(by, 80) };
      db.devices[id] = d;
    } else d.agent_version = clean(bridge.version, 20) || d.agent_version;
    d.salt = m.salt; d.hash = m.hash; d.expires = t + CARRIER_MS; d.last_seen = t;
    save();
    return { device: pub(d), token: d.id + '.' + m.secret, expires: d.expires };
  }

  /* ───────── comprobar ───────── */
  /** La credencial que presenta un aparato → su ficha, o null. Comparación en tiempo constante. */
  function verify(token) {
    const s = String(token || ''); const dot = s.indexOf('.'); if (dot < 4 || s.length > 200) return null;
    const id = s.slice(0, dot); const secret = s.slice(dot + 1); if (!/^dv_[a-f0-9]{12}$/.test(id) || secret.length < 20) return null;
    const d = load().devices[id]; if (!d || d.revoked || !d.hash) return null;
    const a = Buffer.from(sha(d.salt + ':' + secret), 'hex'); const b = Buffer.from(d.hash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    if (d.expires && d.expires <= now()) return null;
    seen(d);
    return pub(d);
  }

  /* ───────── gestionar (lo hace el dueño) ───────── */
  const list = () => Object.values(load().devices).filter((d) => !d.revoked).map(pub).sort((a, b) => (b.last_seen || b.created) - (a.last_seen || a.created));
  const get = (id) => { const d = load().devices[String(id || '')]; return d && !d.revoked ? pub(d) : null; };
  /** Busca por id o por nombre (sin distinguir mayúsculas ni tildes). Devuelve la ficha, null, o { ambiguous:[…] }. */
  function find(ref) {
    const r = String(ref || '').trim(); if (!r) return null; const direct = get(r); if (direct) return direct;
    const f = (t) => String(t).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const all = list(); const exact = all.filter((d) => f(d.name) === f(r)); if (exact.length === 1) return exact[0];
    const part = all.filter((d) => f(d.name).includes(f(r))); if (part.length === 1) return part[0];
    return part.length > 1 ? { ambiguous: part } : null;
  }
  function must(id) { const d = load().devices[String(id || '')]; if (!d || d.revoked) throw err('not_found', 'Ese dispositivo no existe.', 404); return d; }
  function rename(id, name) { const d = must(id); const n = clean(name, 60); if (!n) throw err('bad_request', 'Falta el nombre.'); d.name = n; save(); return pub(d); }
  /* talk = puede HABLAR con Bytgon (abrir un turno acotado, leer la conversación para seguirla); de fábrica, no */
  function setFlags(id, { enabled, unattended, talk } = {}) { const d = must(id); if (typeof enabled === 'boolean') d.enabled = enabled; if (typeof unattended === 'boolean') d.unattended = unattended; if (typeof talk === 'boolean') d.talk = talk; save(); return pub(d); }
  /** Revocar: su credencial deja de valer en el acto. La ficha se conserva (marcada) para el registro. */
  function revoke(id) { const d = must(id); d.revoked = true; d.hash = ''; d.salt = ''; d.revoked_at = now(); save(); return { ok: true, id: d.id }; }
  return { pairStart, pairCancel, pairOpen, pairRedeem, carrier, verify, list, get, find, rename, setFlags, revoke, flush: () => { if (dirtySeen) save(); }, _reload: () => { cache = null; }, _stats: () => ({ badRedeems, codes: codes.size }) };
}

let DEV = null;
export function devices() { if (!DEV) DEV = createDevices(); return DEV; }
export default { DEVICES_BUILD, baseDir, createDevices, devices };
