// lib/owner-store.js — Bytgon · Registro de dueños (device / IP / email) v49
// =====================================================================
// "Capa 0/1/2" del arranque en capas. NO cambia nada del login Google
// de siempre ni del modo local de Desktop. Solo añade una forma de que
// el DUEÑO de un VPS/servidor remoto (o un segundo dispositivo) pueda
// obtener la MISMA sesión local que ya aceptan todos los endpoints admin
// (ver lib/desktop-local.js), sin depender de ninguna cuenta externa.
//
// Modelo "trust on first use" (TOFU):
//   · Si NADIE ha reclamado todavía este Bytgon → el primer visitante
//     puede pulsar "Empieza ahora" y queda registrado como dueño
//     (cookie de dispositivo firmada + opcionalmente su IP). A partir de
//     ahí la reclamación se cierra: solo los dueños ya registrados
//     pueden entrar o añadir más dueños.
//   · El dueño puede añadir/quitar más dispositivos, IPs o cuentas de
//     email desde el panel, o editando este archivo privado a mano.
//
// Persistencia: memory/.desktop/owners.json  (0600, en .gitignore →
// nunca se sincroniza ni se sube a GitHub). Secreto de firma: reutiliza
// el secreto de la identidad local ya existente (memory/.desktop/
// identity.json) — cero configuración nueva.
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getLocalIdentity } from './desktop-local.js';

const FILE_VERSION = 1;
const DEVICE_COOKIE = 'bytgon_device';

function projectRoot(root) {
  return root || process.env.BYTGON_PROJECT_ROOT || process.cwd();
}

function ownersFile(root) {
  return path.join(projectRoot(root), 'memory', '.desktop', 'owners.json');
}

function nowIso() { return new Date().toISOString(); }

function readJsonSafe(file, fb = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fb; }
}

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

/* ------------------------------------------------------------------ */
/* carga / guardado                                                    */
/* ------------------------------------------------------------------ */

/* ═══ v237 · UNA CASA QUE TUVO DUEÑO NO QUEDA LIBRE POR PERDER UN ARCHIVO ═══
   Si el registro de dueños faltaba o no se podía leer, se devolvía uno nuevo y ABIERTO: el primero que llegara desde internet se
   quedaba la casa (y bastaba que el archivo desapareciera, se estropeara o fallara una lectura). Ahora:
   · cuando la casa tiene dueño se deja una marca al lado (`claimed.flag`);
   · si el registro no se puede leer y está esa marca —o el archivo existe pero no se entiende—, la casa queda CERRADA: nadie puede
     reclamarla desde fuera; el dueño la recupera desde el propio equipo (ahí no se pide pase) y vuelve a crear su acceso;
   · un registro «perdido» y vacío no se escribe nunca encima del archivo que hubiera (un fallo pasajero de lectura no lo borra).
   Para dejar una casa sin dueño A PROPÓSITO hay que borrar los dos: `owners.json` y `claimed.flag`. */
const claimedFlagFile = (file) => path.join(path.dirname(file), 'claimed.flag');
const FLAGGED_237 = new Set(); let LOST_WARNED_237 = false;
function ownersCount(data) { return (data && Array.isArray(data.devices) ? data.devices.length : 0) + (data && Array.isArray(data.ips) ? data.ips.length : 0) + (data && Array.isArray(data.emails) ? data.emails.length : 0); }
function hadOwner(file) {
  try { if (fs.existsSync(claimedFlagFile(file))) return true; } catch {}
  try { fs.statSync(file); return true; } catch {}        // el archivo está, pero no se entiende: no es una casa recién instalada
  return false;
}
function ensureClaimedFlag(file, data) {
  if (!data || data.lost || FLAGGED_237.has(file)) return;
  if (!(data.claimClosed === true || ownersCount(data) > 0)) return;
  const flag = claimedFlagFile(file);
  if (!fs.existsSync(flag)) { fs.mkdirSync(path.dirname(flag), { recursive: true }); fs.writeFileSync(flag, 'Esta casa tiene dueño (marca puesta el ' + nowIso() + ').\nSi el registro de dueños se pierde, la casa queda cerrada, no libre. Para dejarla sin dueño a propósito, borra este archivo y owners.json.\n', { mode: 0o600 }); }
  FLAGGED_237.add(file);
}

export function loadOwners(root) {
  const file = ownersFile(root);
  let data = readJsonSafe(file);
  if (!data || typeof data !== 'object') {
    const lost237 = hadOwner(file);
    if (lost237 && !LOST_WARNED_237) { LOST_WARNED_237 = true; try { console.warn('[pase] el registro de dueños falta o no se puede leer: la casa queda CERRADA (no libre). Se recupera entrando desde el propio equipo.'); } catch {} }
    data = {
      v: FILE_VERSION,
      createdAt: nowIso(),
      claimClosed: lost237,    // TOFU: se cierra tras la primera reclamación (v237: y sigue cerrada si el registro se perdió)
      lost: lost237 || undefined,
      secretSalt: crypto.randomBytes(16).toString('hex'),
      devices: [],
      ips: [],
      emails: [],
    };
  }
  // Migración defensiva de campos que pudieran faltar.
  data.v = FILE_VERSION;
  if (!Array.isArray(data.devices)) data.devices = [];
  if (!Array.isArray(data.ips)) data.ips = [];
  if (!Array.isArray(data.emails)) data.emails = [];
  if (typeof data.secretSalt !== 'string' || !data.secretSalt) data.secretSalt = crypto.randomBytes(16).toString('hex');
  if (typeof data.claimClosed !== 'boolean') data.claimClosed = (data.devices.length + data.ips.length + data.emails.length) > 0;
  /* v176 — seguridad: { google_only } (solo entra quien inicie sesión con una cuenta de Google ya usada aquí) */
  if (!data.security || typeof data.security !== 'object') data.security = { google_only: false };
  data.security.google_only = !!data.security.google_only;
  data.security.sessions_since = Number(data.security.sessions_since || 0) || 0;   /* sesiones locales anteriores a este instante quedan revocadas */
  if (!Array.isArray(data.events)) data.events = [];   /* v176 — actividad de acceso (últimos 400) */
  try { ensureClaimedFlag(file, data); } catch {}
  return data;
}

export function saveOwners(data, root) {
  const file = ownersFile(root);
  /* v237 · un registro «perdido» no se escribe mientras siga vacío; cuando el dueño vuelve a crear su acceso, lo que hubiera se aparta */
  if (data && data.lost) {
    if (!ownersCount(data)) return data;
    try { if (fs.existsSync(file)) fs.copyFileSync(file, file + '.ilegible-' + Date.now()); } catch {}
    delete data.lost;
  }
  writeJsonAtomic(file, data);
  try { ensureClaimedFlag(file, data); } catch {}
  return data;
}

/* ------------------------------------------------------------------ */
/* firma (HMAC con el secreto local + salt del registro)               */
/* ------------------------------------------------------------------ */

function hmacKey(data) {
  let base = data && data.secretSalt ? String(data.secretSalt) : '';
  try { base += '|' + getLocalIdentity().secret; } catch {}
  if (!base) base = 'bytgon-owner-fallback';
  return crypto.createHash('sha256').update(base).digest();
}

function hmac(data, value) {
  return crypto.createHmac('sha256', hmacKey(data)).update(String(value)).digest('hex');
}

function timingEq(a, b) {
  const aa = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (aa.length !== bb.length || aa.length === 0) return false;
  return crypto.timingSafeEqual(aa, bb);
}

/* ------------------------------------------------------------------ */
/* estado de reclamación                                               */
/* ------------------------------------------------------------------ */

export function isClaimed(data) {
  return !!(data && (data.claimClosed || (data.devices.length + data.ips.length + data.emails.length) > 0));
}

/** TOFU: la reclamación está abierta solo si nadie ha reclamado aún. */
export function isClaimOpen(data) {
  return !isClaimed(data);
}

/* ------------------------------------------------------------------ */
/* dispositivos (cookie firmada)                                       */
/* ------------------------------------------------------------------ */

/**
 * Registra un dispositivo nuevo y devuelve el token en claro (va en la
 * cookie httpOnly). Solo se guarda su HMAC → si te roban el archivo no
 * pueden falsificar cookies sin el secreto local.
 */
export function addDevice(data, { label = '', ip = '', ua = '', addedBy = 'claim' } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const h = hmac(data, token);
  const device = {
    id: h.slice(0, 12),
    hash: h,
    label: String(label || '').slice(0, 80),
    ip: String(ip || '').slice(0, 64),
    ua: String(ua || '').slice(0, 200),
    addedAt: nowIso(),
    addedBy: String(addedBy || '').slice(0, 80),
  };
  data.devices.push(device);
  data.claimClosed = true;
  return { token, device };
}

export function verifyDeviceToken(data, token) {
  if (!token) return null;
  const h = hmac(data, token);
  for (const d of data.devices) {
    if (timingEq(d.hash, h)) return d;
  }
  return null;
}

export function removeDevice(data, id) {
  const before = data.devices.length;
  data.devices = data.devices.filter((d) => d.id !== id);
  return data.devices.length !== before;
}

/* ------------------------------------------------------------------ */
/* IPs                                                                 */
/* ------------------------------------------------------------------ */

export function addIp(data, value, { label = '', addedBy = '' } = {}) {
  const v = normalizeIp(value);
  if (!v) return false;
  if (data.ips.some((x) => x.value === v)) { data.claimClosed = true; return true; }
  data.ips.push({ value: v, label: String(label || '').slice(0, 80), addedAt: nowIso(), addedBy: String(addedBy || '').slice(0, 80) });
  data.claimClosed = true;
  return true;
}

export function removeIp(data, value) {
  const v = normalizeIp(value);
  const before = data.ips.length;
  data.ips = data.ips.filter((x) => x.value !== v);
  return data.ips.length !== before;
}

export function matchIp(data, ip) {
  const v = normalizeIp(ip);
  if (!v) return false;
  return data.ips.some((x) => x.value === v);
}

/* ------------------------------------------------------------------ */
/* cuentas email (scrypt) — "capa" de protección opcional              */
/* ------------------------------------------------------------------ */

function normEmail(e) { return String(e || '').trim().toLowerCase(); }

export function findEmail(data, email) {
  const e = normEmail(email);
  return data.emails.find((x) => x.email === e) || null;
}

/**
 * Alta de cuenta email. Password OPCIONAL: si se define, se guarda solo
 * su hash scrypt. Si no, la cuenta es solo una etiqueta (la protección
 * real la da la cookie de dispositivo / IP). Añadir email cierra TOFU.
 */
export function registerEmail(data, email, password = '', { label = '', update = false, google = false } = {}) {
  const e = normEmail(email);
  if (!e || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, error: 'email inválido' };
  const existing = findEmail(data, e);
  if (existing) {
    /* v167 — «si pongo el correo o contraseña no lo guarda»: antes un correo ya
       registrado devolvía error y NO había manera de ponerle contraseña. Ahora
       el dueño puede actualizar etiqueta y contraseña de su correo (update). */
    if (!update) return { ok: false, error: 'ese email ya está registrado', exists: true };
    if (label) existing.label = String(label).slice(0, 80);
    if (google) { existing.google = true; existing.googleAt = existing.googleAt || nowIso(); }
    if (password) {
      const r = setEmailPassword(data, e, password);
      if (!r.ok) return r;
    }
    existing.updatedAt = nowIso();
    return { ok: true, email: e, updated: true, hasPassword: !!existing.hash };
  }
  const rec = { email: e, label: String(label || '').slice(0, 80), addedAt: nowIso() };
  if (google) { rec.google = true; rec.googleAt = nowIso(); }
  if (password) {
    const p = String(password);
    if (p.length < 6) return { ok: false, error: 'la contraseña debe tener al menos 6 caracteres' };
    const salt = crypto.randomBytes(16).toString('hex');
    rec.salt = salt;
    rec.hash = crypto.scryptSync(p, salt, 64).toString('hex');
  }
  data.emails.push(rec);
  data.claimClosed = true;
  return { ok: true, email: e, hasPassword: !!rec.hash };
}

/* v176 — este correo ha entrado con Google (identidad verificada por Google vía Bytgon ID): es candidato a única llave. */
export function markGoogleEmail(data, email) {
  const rec = findEmail(data, email);
  if (!rec) return false;
  rec.google = true; rec.googleAt = rec.googleAt || nowIso();
  return true;
}
/* v176 — «solo Google»: cierra código al correo y contraseña. Solo se puede activar si al menos un correo ha entrado ya con Google
   (así el dueño nunca se queda fuera); los dispositivos que ya tienen el pase siguen entrando. */
export function hasGoogleEmail(data) { return (data.emails || []).some((e) => !!e.google); }
export function setGoogleOnly(data, on, { by = '', keepDevices = false } = {}) {
  if (!data.security || typeof data.security !== 'object') data.security = { google_only: false };
  if (on && !hasGoogleEmail(data)) return { ok: false, code: 'no-google-email', error: 'Entra primero con Google al menos una vez (Continuar con Google en el pase): así sabemos qué cuenta será la llave.' };
  const revoked = { devices: 0, ips: 0 };
  if (on && !keepDevices) {
    /* SACA A TODOS (por defecto): fuera todos los pases de dispositivo, IPs y códigos pendientes, y las sesiones locales
       emitidas hasta ahora dejan de valer (sessions_since). Solo vuelve a entrar quien pase por Google. */
    revoked.devices = data.devices.length; revoked.ips = data.ips.length;
    data.devices = []; data.ips = []; data.codes = [];
    data.security.sessions_since = Date.now();
  }
  data.security.google_only = !!on;
  data.security.updatedAt = nowIso();
  data.security.by = String(by || '').slice(0, 80);
  return { ok: true, google_only: !!on, revoked };
}
/* v176 — instante (ms) a partir del cual valen las sesiones locales; 0 = sin revocaciones. Lo consulta api/_bytgon_auth.js. */
export function sessionsSince(root) {
  try { return Number(loadOwners(root).security.sessions_since || 0) || 0; } catch { return 0; }
}
/* v176 — actividad de acceso: quién intentó entrar, cómo y si pudo (últimos 400). Sin secretos. */
export function logEvent(data, { kind = '', ok = false, email = '', ip = '', ua = '', via = '', detail = '' } = {}) {
  if (!Array.isArray(data.events)) data.events = [];
  data.events.push({ at: nowIso(), kind: String(kind).slice(0, 24), ok: !!ok, email: normEmail(email) || undefined, ip: String(ip || '').slice(0, 64) || undefined, ua: String(ua || '').slice(0, 120) || undefined, via: String(via || '').slice(0, 24) || undefined, detail: String(detail || '').slice(0, 120) || undefined });
  if (data.events.length > 400) data.events = data.events.slice(-400);
}
/* v176 — último uso de un dispositivo con pase */
export function touchDevice(data, device, { ip = '', ua = '' } = {}) {
  if (!device) return;
  device.lastSeenAt = nowIso();
  if (ip) device.lastIp = String(ip).slice(0, 64);
  if (ua) device.ua = String(ua).slice(0, 200);
  device.uses = (Number(device.uses) || 0) + 1;
}

/** v167 — pone o cambia la contraseña de un correo de dueño ya registrado. */
export function setEmailPassword(data, email, password) {
  const rec = findEmail(data, email);
  if (!rec) return { ok: false, error: 'ese email no está registrado como dueño' };
  const p = String(password || '');
  if (p.length < 6) return { ok: false, error: 'la contraseña debe tener al menos 6 caracteres' };
  const salt = crypto.randomBytes(16).toString('hex');
  rec.salt = salt;
  rec.hash = crypto.scryptSync(p, salt, 64).toString('hex');
  rec.passwordAt = nowIso();
  return { ok: true, email: rec.email, hasPassword: true };
}

export function verifyEmail(data, email, password = '') {
  const rec = findEmail(data, email);
  if (!rec) return false;
  // Una cuenta SIN password no es una credencial: no puede iniciar sesión
  // (el email no es secreto). Solo sirve de etiqueta; el acceso lo da la
  // cookie de dispositivo. Para entrar desde otro dispositivo hace falta password.
  if (!rec.hash) return false;
  if (!password) return false;
  let calc;
  try { calc = crypto.scryptSync(String(password), rec.salt, 64).toString('hex'); }
  catch { return false; }
  return timingEq(calc, rec.hash);
}

/** v222 — como verifyEmail, pero sin bloquear el servidor mientras calcula (scrypt en el grupo de hilos). */
export function verifyEmailAsync(data, email, password = '') {
  const rec = findEmail(data, email);
  if (!rec || !rec.hash || !password) return Promise.resolve(false);
  return new Promise((resolve) => { try { crypto.scrypt(String(password), rec.salt, 64, (e, buf) => resolve(!e && timingEq(buf.toString('hex'), rec.hash))); } catch { resolve(false); } });
}

export function removeEmail(data, email) {
  const e = normEmail(email);
  const before = data.emails.length;
  data.emails = data.emails.filter((x) => x.email !== e);
  return data.emails.length !== before;
}

/* ------------------------------------------------------------------ */
/* v163 · códigos de 6 dígitos al correo — entrar SIN contraseña       */
/* ------------------------------------------------------------------ */
/* El paso que faltaba del arranque en capas: un dueño con email
 * registrado (CON o SIN contraseña) puede entrar desde un dispositivo
 * nuevo pidiendo un código de 6 dígitos a su correo (lib/mailer.js →
 * Resend). Solo se guarda el HMAC del código; caduca en 10 min; máx 5
 * intentos; 60 s entre envíos. Esto arregla además el callejón de las
 * cuentas sin contraseña («esa cuenta no tiene contraseña»). */

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_MS = 60 * 1000;
const CODE_MAX_TRIES = 5;

export function issueLoginCode(data, email) {
  const e = normEmail(email);
  const rec = findEmail(data, e);
  if (!rec) return { ok: false, error: 'ese email no está registrado como dueño' };
  const now = Date.now();
  if (!Array.isArray(data.codes)) data.codes = [];
  data.codes = data.codes.filter((c) => c.exp > now);
  const last = data.codes.filter((c) => c.emailLower === e).sort((a, b) => b.at - a.at)[0];
  if (last && now - last.at < CODE_RESEND_MS) return { ok: false, error: 'espera un momento antes de pedir otro código', retry: true };
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  data.codes = data.codes.filter((c) => c.emailLower !== e);
  data.codes.push({ emailLower: e, hash: hmac(data, 'owner-code|' + e + '|' + code), exp: now + CODE_TTL_MS, tries: 0, at: now });
  return { ok: true, code, email: e };
}

export function verifyLoginCode(data, email, code) {
  const e = normEmail(email);
  const now = Date.now();
  if (!Array.isArray(data.codes)) data.codes = [];
  const rec = data.codes.find((c) => c.emailLower === e && c.exp > now);
  if (!rec) return { ok: false, error: 'código caducado o no pedido — pide uno nuevo' };
  rec.tries = (rec.tries || 0) + 1;
  if (rec.tries > CODE_MAX_TRIES) {
    data.codes = data.codes.filter((c) => c !== rec);
    return { ok: false, error: 'demasiados intentos — pide un código nuevo' };
  }
  const good = timingEq(rec.hash, hmac(data, 'owner-code|' + e + '|' + String(code || '').trim()));
  if (good) data.codes = data.codes.filter((c) => c !== rec);
  return good ? { ok: true, email: e } : { ok: false, error: 'código incorrecto' };
}

/* ------------------------------------------------------------------ */
/* petición → ¿es un dueño?                                            */
/* ------------------------------------------------------------------ */

export function normalizeIp(ip) {
  let v = String(ip || '').trim();
  if (!v) return '';
  v = v.replace(/^::ffff:/i, '');       // IPv4 mapeada en IPv6
  if (v === '::1') v = '127.0.0.1';
  return v.split('%')[0];               // quita zona IPv6 (fe80::1%eth0)
}

export function isPrivateOrLoopback(ip) {
  const v = normalizeIp(ip);
  if (!v) return true;                              // sin peer conocido → local
  if (v === '127.0.0.1' || v.startsWith('127.') || v === '::1') return true;
  if (v.startsWith('10.') || v.startsWith('192.168.')) return true;
  const m = v.match(/^172\.(\d+)\./); if (m) { const o = +m[1]; if (o >= 16 && o <= 31) return true; }
  if (/^(fc|fd)/i.test(v)) return true;             // ULA IPv6
  if (/^fe80:/i.test(v)) return true;               // link-local IPv6
  return false;
}

/**
 * IP real del cliente, resistente a spoofing de X-Forwarded-For.
 * Solo confiamos en XFF si el peer inmediato (socket) es un proxy
 * local/privado (p.ej. nginx en el mismo host). Ese proxy AÑADE el IP real
 * al FINAL de la cadena con $proxy_add_x_forwarded_for, así que tomamos el
 * ÚLTIMO valor — un atacante puede prepender valores, pero no controlar ese.
 * Si el peer es público (exposición directa) ignoramos XFF y usamos el socket.
 */
export function clientIp(req) {
  const h = (req && req.headers) || {};
  const ra = normalizeIp((req && req.socket && req.socket.remoteAddress) || '');
  const xff = h['x-forwarded-for'];
  if (xff && isPrivateOrLoopback(ra)) {
    const list = String(xff).split(',').map((x) => normalizeIp(x)).filter(Boolean);
    if (list.length) return list[list.length - 1];
  }
  return ra;
}

export function parseCookies(req) {
  const raw = (req && req.headers && req.headers.cookie) || '';
  const out = {};
  raw.split(/;\s*/).forEach((kv) => {
    const i = kv.indexOf('=');
    if (i > 0) out[kv.slice(0, i).trim()] = decodeURIComponent(kv.slice(i + 1));
  });
  return out;
}

/** Token de dispositivo desde cookie o cabecera (fallback sin cookies). */
export function deviceTokenFromReq(req) {
  const c = parseCookies(req);
  if (c[DEVICE_COOKIE]) return c[DEVICE_COOKIE];
  const h = (req && req.headers) || {};
  return h['x-bytgon-device'] ? String(h['x-bytgon-device']) : '';
}

/**
 * ¿La petición viene de un dueño ya registrado?
 * Devuelve { ok, via, device } sin lanzar.
 */
/* ═══ v237 · EL PASE SOLO VALE DESDE LA PROPIA CASA ═══
   La cookie del pase la manda el navegador solo. Con ella, una página de OTRO sitio podía hacer peticiones «como el dueño»: desde
   otro subdominio del mismo dominio (la cookie se comparte con ellos) o, si hay una IP de confianza, desde cualquier web abierta
   en ese navegador. El navegador dice de dónde sale cada petición (Sec-Fetch-Site, que una página no puede falsear):
   · una petición que CAMBIA algo (no es GET ni HEAD) y viene de otro sitio no cuenta con la cookie;
   · la IP de confianza no vale para nada que venga de otro sitio (ahí no hay ni cookie que proteger, y la respuesta se podía leer).
   El testigo que el propio panel manda en la cabecera x-bytgon-device sigue valiendo siempre (una página ajena no lo tiene), y lo
   que no es un navegador (consola, aplicaciones, tareas) no manda esa cabecera y sigue igual. BYTGON_SAMEORIGIN_OFF=1 lo apaga. */
function fromOtherSite(req) {
  try {
    if (String(process.env.BYTGON_SAMEORIGIN_OFF || '') === '1') return false;
    const s = String(((req && req.headers) || {})['sec-fetch-site'] || '').toLowerCase();
    return s === 'cross-site' || s === 'same-site';
  } catch { return false; }
}
function changesThings(req) { const m = String((req && req.method) || 'GET').toUpperCase(); return !(m === 'GET' || m === 'HEAD' || m === 'OPTIONS'); }

export function isOwnerRequest(data, req) {
  const other = fromOtherSite(req);
  const h = (req && req.headers) || {};
  const ck = parseCookies(req)[DEVICE_COOKIE] || '';
  const hdr = h['x-bytgon-device'] ? String(h['x-bytgon-device']) : '';
  const toks = [];
  if (ck && !(other && changesThings(req))) toks.push(ck);
  if (hdr && hdr !== ck) toks.push(hdr);
  for (const tok of toks) {
    const dev = verifyDeviceToken(data, tok);
    if (dev) return { ok: true, via: 'device', device: dev };
  }
  const ip = clientIp(req);
  if (ip && !other && matchIp(data, ip)) return { ok: true, via: 'ip', ip };
  return { ok: false, via: null };
}

/* ------------------------------------------------------------------ */
/* cookie helper                                                       */
/* ------------------------------------------------------------------ */

/* v167 — sufijos públicos de dos niveles más comunes: una cookie con
   Domain=.com.br (o la de un proveedor de VPS) la RECHAZA el navegador (y el pase
   «no se guardaba» al entrar por esos hosts). Para ellos el dominio padre
   son TRES etiquetas (p. ej. .miempresa.com.br). */
const TWO_LEVEL_SUFFIX = /^(co\.uk|org\.uk|me\.uk|ac\.uk|gov\.uk|com\.br|net\.br|org\.br|com\.ar|com\.mx|com\.co|com\.pe|com\.ve|com\.ec|com\.uy|com\.py|com\.bo|com\.cl|com\.au|net\.au|org\.au|co\.nz|co\.za|co\.jp|co\.kr|com\.tr|com\.es|nom\.es|org\.es|com\.pt|hstgr\.cloud|vercel\.app|netlify\.app|herokuapp\.com|github\.io|pages\.dev|workers\.dev|fly\.dev|onrender\.com|railway\.app|ngrok\.io|ngrok-free\.app|trycloudflare\.com|amazonaws\.com|cloudfront\.net|azurewebsites\.net|firebaseapp\.com|web\.app|user3g\.veloxzone\.com\.br|no-ip\.org|ddns\.net|duckdns\.org)$/i;

/** Dominio padre para la cookie compartida de la casa, o '' si no procede
 *  (IP, localhost, host de una sola etiqueta, sufijo público). */
export function cookieParentDomain(host) {
  try {
    const h = String(host || '').split(':')[0].trim().toLowerCase();
    if (!h || /^\d+\.\d+\.\d+\.\d+$/.test(h) || h === 'localhost' || !h.includes('.') || h.startsWith('[')) return '';
    const p = h.split('.');
    if (p.length < 2) return '';
    const last2 = p.slice(-2).join('.');
    const last3 = p.slice(-3).join('.');
    if (TWO_LEVEL_SUFFIX.test(last2)) {
      /* v171 — sufijo público de CUATRO etiquetas (user3g.veloxzone.com.br): el
         host de 5 etiquetas es él mismo el dominio registrable → sin Domain. */
      if (p.length >= 4 && TWO_LEVEL_SUFFIX.test(p.slice(-4).join('.'))) return p.length >= 6 ? '.' + p.slice(-5).join('.') : '';
      /* el registrable (miempresa.com.br) va sin Domain; sus subdominios comparten .miempresa.com.br */
      return p.length >= 4 && !TWO_LEVEL_SUFFIX.test(last3) ? '.' + last3 : '';
    }
    if (TWO_LEVEL_SUFFIX.test(last3)) return p.length >= 4 ? '.' + p.slice(-4).join('.') : '';
    return '.' + last2;
  } catch { return ''; }
}

function cookieParts(token, { secure = false, days = 400 } = {}) {
  const maxAge = Math.round(days * 24 * 60 * 60);
  const parts = [`${DEVICE_COOKIE}=${token}`, 'HttpOnly', 'SameSite=Lax', 'Path=/', `Max-Age=${maxAge}`];
  if (secure) parts.push('Secure');
  return parts;
}

export function buildDeviceCookie(token, { secure = false, days = 400, host = '' } = {}) {
  const parts = cookieParts(token, { secure, days });
  /* v147 — un solo pase para TODA la casa: si entras por un subdominio
     (panel.midominio.com, git.midominio.com…) la cookie se emite para el
     dominio padre (.midominio.com) y vale en todos. IPs y localhost: sin Domain. */
  const dom = cookieParentDomain(host);
  if (dom) parts.splice(4, 0, 'Domain=' + dom);
  return parts.join('; ');
}

/** v167 — DOS cookies a la vez: una solo para este host (el navegador la
 *  acepta SIEMPRE) y otra para el dominio padre (vale en todos los
 *  subdominios). Así el pase queda guardado aunque el dominio padre sea un
 *  sufijo público que el navegador rechace. */
export function buildDeviceCookies(token, opts = {}) {
  const out = [cookieParts(token, opts).join('; ')];
  const dom = cookieParentDomain(opts.host);
  if (dom) out.push(buildDeviceCookie(token, opts));
  return out;
}

export function clearDeviceCookie(host = '') {
  const base = `${DEVICE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
  const dom = cookieParentDomain(host);
  return dom ? [base, `${DEVICE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Domain=${dom}; Max-Age=0`] : base;
}

/* ------------------------------------------------------------------ */
/* resumen público (sin secretos) para el panel/instalador             */
/* ------------------------------------------------------------------ */

export function publicSummary(data, { currentDeviceId = '' } = {}) {
  return {
    claimed: isClaimed(data),
    claim_open: isClaimOpen(data),
    devices: data.devices.map((d) => ({ id: d.id, label: d.label, ip: d.ip, ua: d.ua, addedAt: d.addedAt, addedBy: d.addedBy, lastSeenAt: d.lastSeenAt || null, lastIp: d.lastIp || null, uses: Number(d.uses) || 0, current: !!currentDeviceId && d.id === currentDeviceId })),
    ips: data.ips.map((x) => ({ value: x.value, label: x.label, addedAt: x.addedAt })),
    emails: data.emails.map((x) => ({ email: x.email, label: x.label, hasPassword: !!x.hash, addedAt: x.addedAt, passwordAt: x.passwordAt || null, google: !!x.google, googleAt: x.googleAt || null })),
    security: { google_only: !!(data.security && data.security.google_only), sessions_since: Number(data.security && data.security.sessions_since) || 0 },
    events: (data.events || []).slice(-120).reverse(),
  };
}

export const OWNER_CONST = { DEVICE_COOKIE };
