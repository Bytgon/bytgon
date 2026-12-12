// lib/bytgon-cloud.js — Bytgon · cliente de «Bytgon Cloud» (api.bytgon.com) v171
// =====================================================================
// Lo que hace que una SEMILLA recién plantada funcione de serie SIN que el
// usuario configure nada: la semilla se registra sola en api.bytgon.com y a
// cambio recibe (a) el relay de correo para los códigos de 6 dígitos del
// 🎫 Pase de Casa y (b) el broker OAuth «Bytgon ID» para «Continuar con
// Google». Todo best-effort, con timeouts cortos y errores tipados: si el
// cloud no responde, Bytgon sigue funcionando (contraseña, Resend propio…).
//
// Contrato (base = BYTGON_CLOUD_URL || https://api.bytgon.com/api/cloud):
//   POST {action:'seed-register', install_id, domain, version, node, os}
//        → { ok, seed_id, seed_secret }   (idempotente por install_id)
//   POST {action:'seed-ping', seed_id, seed_secret, version, domain}
//        → { ok, latest_version }
//   POST {action:'mail-code', seed_id, seed_secret, to, code, app, origin}
//        → { ok } | { ok:false, code:'rate-limited'|'unregistered' }
//   GET  ?action=auth-google-start&seed_id&return_to&nonce → 302 a Google
//        (o JSON { ok:false, code:'google-not-configured' })
//        … → 302 a return_to?bytgon_id_token=<JWT EdDSA/Ed25519>
//   GET  ?action=jwks → { keys:[{kty:'OKP',crv:'Ed25519',x,kid,alg,use}] }
//
// Estado local: .bytgon-sync/cloud.json (0600; carpeta runtime, jamás viaja
// en semillas): { install_id, seed_id, seed_secret, registered_at, … }.
// Desactivable con BYTGON_CLOUD=0. Nunca se imprime ningún secreto.
// =====================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { isServerless } from './vps-detect.js';

const DEFAULT_URL = 'https://api.bytgon.com/api/cloud';
const OFFICIAL_ISS = 'https://api.bytgon.com';
const REGISTER_TIMEOUT_MS = 6000;
const CALL_TIMEOUT_MS = 8000;
const PROBE_TIMEOUT_MS = 3500;
const JWKS_TTL_MS = 60 * 60 * 1000;          // 1 h (contrato)
const GOOGLE_PROBE_TTL_MS = 10 * 60 * 1000;   // 10 min
const FAIL_BACKOFF_MS = 60 * 1000;            // tras un fallo de red: 60 s sin reintentar
const PING_EVERY_MS = 24 * 60 * 60 * 1000;    // latido diario

/* ------------------------------------------------------------------ */
/* errores tipados                                                     */
/* ------------------------------------------------------------------ */

export class CloudError extends Error {
  constructor(code, message, extra = {}) {
    super(message || code);
    this.name = 'CloudError';
    this.code = code;
    Object.assign(this, extra);
  }
}

/* ------------------------------------------------------------------ */
/* configuración                                                       */
/* ------------------------------------------------------------------ */

export function cloudUrl() {
  return String(process.env.BYTGON_CLOUD_URL || DEFAULT_URL).trim().replace(/\/+$/, '');
}

export function cloudEnabled() {
  if (String(process.env.BYTGON_CLOUD || '').trim() === '0') return false;
  if (isServerless()) return false;
  return true;
}

function root() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function stateFile() { return path.join(root(), '.bytgon-sync', 'cloud.json'); }

export function readCloudState() {
  try {
    const j = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return (j && typeof j === 'object') ? j : {};
  } catch { return {}; }
}

function writeCloudState(obj) {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
  return obj;
}

/* ------------------------------------------------------------------ */
/* datos de la semilla (versión, dominio)                              */
/* ------------------------------------------------------------------ */

let _version = null;
/** Versión de esta Bytgon: BYTGON_VERSION · el CHANGELOG_v### más alto · VERSION del manifiesto. */
export function detectVersion() {
  if (_version !== null) return _version;
  let v = parseInt(String(process.env.BYTGON_VERSION || '').replace(/[^0-9]/g, ''), 10) || 0;
  /* v252 · la misma versión que usa el actualizador: la de VERSION-SEMILLA.json (una semilla puede no llevar changelogs) */
  if (!v) { try { v = parseInt(String(JSON.parse(fs.readFileSync(path.join(root(), 'VERSION-SEMILLA.json'), 'utf8')).version), 10) || 0; } catch {} }
  if (!v) {
    try {
      for (const n of fs.readdirSync(root())) {
        const m = /^CHANGELOG_v(\d+)/i.exec(n);
        if (m) v = Math.max(v, parseInt(m[1], 10) || 0);
      }
    } catch {}
  }
  if (!v) {
    try {
      const m = /VERSION\s*=\s*(\d+)/.exec(fs.readFileSync(path.join(root(), 'assets', 'bytgon-manifest.js'), 'utf8'));
      if (m) v = parseInt(m[1], 10) || 0;
    } catch {}
  }
  _version = v;
  return v;
}

function hostFromUrl(u) {
  try { return new URL(/^https?:/i.test(u) ? u : 'https://' + u).hostname; } catch { return ''; }
}

/** Dominio público de esta semilla: instalacion.json → BYTGON_PUBLIC_URL → pista de la petición → hostname. */
export function detectDomain(hint = '') {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(root(), '.bytgon-sync', 'instalacion.json'), 'utf8'));
    for (const k of ['url_dominio', 'url_https', 'url']) {
      const h = hostFromUrl(String(j[k] || ''));
      if (h) return h;
    }
  } catch {}
  for (const k of ['BYTGON_PUBLIC_URL', 'PUBLIC_BASE_URL']) {
    const h = hostFromUrl(String(process.env[k] || ''));
    if (h) return h;
  }
  const hh = String(hint || '').split(',')[0].trim().split(':')[0].toLowerCase();
  if (hh && hh !== 'localhost' && hh !== '127.0.0.1') return hh;
  return 'local';      /* v252 · privacidad: el nombre del equipo no se declara */
}

/* ------------------------------------------------------------------ */
/* transporte                                                          */
/* ------------------------------------------------------------------ */

let _lastNetFailAt = 0;
function inBackoff() { return _lastNetFailAt && (Date.now() - _lastNetFailAt) < FAIL_BACKOFF_MS; }
/** Solo para bancos de pruebas: olvida el backoff/cachés. */
export function _resetCaches() { _lastNetFailAt = 0; _jwks = { at: 0, keys: null }; _google = { at: 0, value: null }; _version = null; _registering = null; }

async function callCloud(action, body = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
  const ac = new AbortController();
  const t = setTimeout(() => { try { ac.abort(); } catch {} }, timeoutMs);
  try {
    const r = await fetch(cloudUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bytgon-source': 'bytgon-seed' },
      body: JSON.stringify({ action, ...body }),
      signal: ac.signal,
    });
    const text = await r.text();
    let j = null;
    try { j = text ? JSON.parse(text) : null; } catch {}
    if (!j || typeof j !== 'object') throw new CloudError('bad-response', `Bytgon Cloud respondió ${r.status} sin JSON`, { status: r.status });
    if (j.ok === false && !j.code) j.code = r.status === 429 ? 'rate-limited' : (r.status === 401 || r.status === 403 ? 'unregistered' : 'error');
    return { status: r.status, json: j };
  } catch (e) {
    if (e instanceof CloudError) throw e;
    _lastNetFailAt = Date.now();
    throw new CloudError('network', 'Bytgon Cloud no responde: ' + String(e?.name === 'AbortError' ? 'tiempo de espera agotado' : (e?.message || e)).slice(0, 160));
  } finally { clearTimeout(t); }
}

/* ------------------------------------------------------------------ */
/* registro de la semilla                                              */
/* ------------------------------------------------------------------ */

let _registering = null;

/** Garantiza install_id (uuid local) y, si el cloud está activo, seed_id/seed_secret. Jamás lanza. */
export async function ensureRegistered({ domain = '' } = {}) {
  let st = readCloudState();
  if (!st.install_id) {
    st.install_id = crypto.randomUUID();
    st.created_at = new Date().toISOString();
    try { writeCloudState(st); } catch (e) { return { ok: false, code: 'fs', error: String(e?.message || e), install_id: st.install_id }; }
  }
  if (!cloudEnabled()) return { ok: false, code: 'disabled', install_id: st.install_id, registered: false };
  if (st.seed_id && st.seed_secret) return { ok: true, code: 'registered', install_id: st.install_id, seed_id: st.seed_id, registered: true, cached: true };
  if (inBackoff()) return { ok: false, code: 'backoff', install_id: st.install_id, registered: false };
  if (_registering) return _registering;
  _registering = (async () => {
    try {
      const { json } = await callCloud('seed-register', {
        install_id: st.install_id,
        domain: detectDomain(domain),
        version: detectVersion(),
        node: process.version,
        os: `${os.platform()} ${os.release()}`,
      }, { timeoutMs: REGISTER_TIMEOUT_MS });
      if (!json.ok || !json.seed_id) return { ok: false, code: json.code || 'rejected', error: json.error || 'registro rechazado', install_id: st.install_id, registered: false };
      st = readCloudState();
      st.seed_id = String(json.seed_id);
      if (json.seed_secret) st.seed_secret = String(json.seed_secret);
      st.registered_at = new Date().toISOString();
      writeCloudState(st);
      if (!st.seed_secret) return { ok: false, code: 'no-secret', error: 'el cloud ya conocía este install_id pero no reenvía el secreto', install_id: st.install_id, seed_id: st.seed_id, registered: false };
      return { ok: true, code: 'registered', install_id: st.install_id, seed_id: st.seed_id, registered: true };
    } catch (e) {
      return { ok: false, code: e.code || 'error', error: e.message, install_id: st.install_id, registered: false };
    } finally { _registering = null; }
  })();
  return _registering;
}

/** Si el cloud dice «unregistered», olvidamos el par y dejamos que se vuelva a registrar (mismo install_id). */
function forgetRegistration() {
  try { const st = readCloudState(); delete st.seed_id; delete st.seed_secret; delete st.registered_at; writeCloudState(st); } catch {}
}

function creds() {
  const st = readCloudState();
  return (st.seed_id && st.seed_secret) ? { seed_id: st.seed_id, seed_secret: st.seed_secret } : null;
}

/* ------------------------------------------------------------------ */
/* latido                                                              */
/* ------------------------------------------------------------------ */

/** Latido (diario, o `force`). Best-effort: devuelve { ok, latest_version } o { ok:false, code }. */
export async function ping({ domain = '', force = false } = {}) {
  if (!cloudEnabled()) return { ok: false, code: 'disabled' };
  const reg = await ensureRegistered({ domain });
  if (!reg.ok) return { ok: false, code: reg.code, error: reg.error };
  let st = readCloudState();
  if (!force && st.last_ping_at && (Date.now() - Date.parse(st.last_ping_at)) < PING_EVERY_MS) return { ok: true, skipped: true, latest_version: st.latest_version || null };
  if (inBackoff()) return { ok: false, code: 'backoff' };
  try {
    const c = creds();
    const { json } = await callCloud('seed-ping', { ...c, version: detectVersion(), domain: detectDomain(domain) });
    if (json.ok === false && json.code === 'unregistered') { forgetRegistration(); return { ok: false, code: 'unregistered' }; }
    st = readCloudState();
    st.last_ping_at = new Date().toISOString();
    if (json.latest_version != null) st.latest_version = json.latest_version;
    writeCloudState(st);
    return { ok: !!json.ok, latest_version: json.latest_version ?? null, code: json.ok ? undefined : (json.code || 'error') };
  } catch (e) { return { ok: false, code: e.code || 'error', error: e.message }; }
}

/** Latido sin esperar (para el panel): nunca lanza, nunca bloquea. */
export function pingInBackground(opts = {}) {
  try { ping(opts).catch(() => {}); } catch {}
}

/* ------------------------------------------------------------------ */
/* relay de correo: códigos de 6 dígitos                               */
/* ------------------------------------------------------------------ */

/**
 * Manda el código (generado LOCALMENTE por owner-store) por el relay del
 * cloud (plantilla fija del relay). Devuelve, sin lanzar:
 *   { ok:true, provider:'bytgon-cloud' }
 *   { ok:false, code:'disabled'|'unregistered'|'rate-limited'|'network'|…, detail, hint }
 */
export async function sendCode({ to, code, app = 'bytgon-pase', origin = '' } = {}) {
  const dest = String(to || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dest)) return { ok: false, code: 'destino', detail: 'correo destino inválido', hint: 'Escribe un correo válido.' };
  if (!/^\d{6}$/.test(String(code || ''))) return { ok: false, code: 'codigo', detail: 'el código debe tener 6 dígitos', hint: '' };
  if (!cloudEnabled()) return { ok: false, code: 'disabled', detail: 'Bytgon Cloud desactivado (BYTGON_CLOUD=0)', hint: 'Configura tu propio Resend en Opciones avanzadas o entra con contraseña.' };
  const send = async () => {
    const reg = await ensureRegistered();
    if (!reg.ok) return { ok: false, code: reg.code, detail: reg.error || 'la semilla no está registrada en Bytgon Cloud', hint: reg.code === 'network' || reg.code === 'backoff' ? 'El servidor no llega a api.bytgon.com ahora mismo. Reintenta en un minuto o entra con contraseña.' : 'Reintenta en unos segundos; si persiste, configura tu propio Resend en Opciones avanzadas.' };
    const { json } = await callCloud('mail-code', { ...creds(), to: dest, code: String(code), app, origin: String(origin || '') });
    return json;
  };
  try {
    let r = await send();
    if (r && r.ok === false && r.code === 'unregistered') { forgetRegistration(); r = await send(); }
    if (r && r.ok) return { ok: true, provider: 'bytgon-cloud', from: 'Bytgon Cloud', id: r.id || null };
    const c = (r && r.code) || 'error';
    if (c === 'rate-limited') return { ok: false, code: c, detail: 'Bytgon Cloud limita los envíos (5 por hora por Bytgon, 3 por destinatario)', hint: 'Espera un rato y vuelve a pedir el código, o entra con contraseña.' };
    return { ok: false, code: c, detail: (r && (r.detail || r.error)) || ('Bytgon Cloud respondió ' + c), hint: (r && r.hint) || 'Reintenta en unos segundos; si persiste, configura tu propio Resend en Opciones avanzadas.' };
  } catch (e) {
    return { ok: false, code: e.code || 'error', detail: e.message, hint: 'El servidor no llega a api.bytgon.com ahora mismo. Reintenta en un minuto o entra con contraseña.' };
  }
}

/* ------------------------------------------------------------------ */
/* Google (broker OAuth «Bytgon ID»)                                   */
/* ------------------------------------------------------------------ */

export function googleStartUrl({ seedId = '', returnTo, nonce } = {}) {
  const sid = seedId || (readCloudState().seed_id || '');
  const q = new URLSearchParams({ action: 'auth-google-start', seed_id: sid, return_to: String(returnTo || ''), nonce: String(nonce || '') });
  return cloudUrl() + '?' + q.toString();
}

let _google = { at: 0, value: null };
/**
 * ¿Tiene el broker Google configurado? true · false · null (no se pudo saber).
 * Sonda con redirect manual (no consume nada): 3xx = sí; JSON google-not-configured = no.
 * Cacheado 10 min; `force` la repite.
 */
export async function googleAvailable({ force = false } = {}) {
  if (!cloudEnabled()) return false;
  if (!force && _google.at && (Date.now() - _google.at) < GOOGLE_PROBE_TTL_MS) return _google.value;
  if (!force && inBackoff()) return _google.value;
  const ac = new AbortController();
  const t = setTimeout(() => { try { ac.abort(); } catch {} }, PROBE_TIMEOUT_MS);
  try {
    const url = googleStartUrl({ returnTo: 'https://probe.invalid/api/owner?action=google-callback', nonce: 'probe-' + crypto.randomBytes(6).toString('hex') });
    const r = await fetch(url, { redirect: 'manual', signal: ac.signal, headers: { 'x-bytgon-source': 'bytgon-seed-probe' } });
    let value = null;
    if (r.status >= 300 && r.status < 400) value = true;
    else {
      let j = null; try { j = JSON.parse(await r.text()); } catch {}
      if (j && j.code === 'google-not-configured') value = false;
      else if (j && j.ok === false) value = false;
    }
    _google = { at: Date.now(), value };
    return value;
  } catch {
    _lastNetFailAt = Date.now();
    _google = { at: Date.now(), value: null };
    return null;
  } finally { clearTimeout(t); }
}

let _jwks = { at: 0, keys: null };
export async function fetchJwks({ force = false } = {}) {
  if (!force && _jwks.keys && (Date.now() - _jwks.at) < JWKS_TTL_MS) return _jwks.keys;
  const ac = new AbortController();
  const t = setTimeout(() => { try { ac.abort(); } catch {} }, CALL_TIMEOUT_MS);
  try {
    const r = await fetch(cloudUrl() + '?action=jwks', { signal: ac.signal, headers: { 'x-bytgon-source': 'bytgon-seed' } });
    const j = await r.json();
    if (!j || !Array.isArray(j.keys)) throw new CloudError('bad-response', 'JWKS inválido');
    _jwks = { at: Date.now(), keys: j.keys };
    return j.keys;
  } catch (e) {
    if (_jwks.keys) return _jwks.keys;               // mejor viejas que ninguna
    if (e instanceof CloudError) throw e;
    _lastNetFailAt = Date.now();
    throw new CloudError('network', 'no se pudo descargar el JWKS de Bytgon Cloud: ' + String(e?.message || e).slice(0, 120));
  } finally { clearTimeout(t); }
}

function b64urlToBuf(s) {
  let t = String(s || '').split('-').join('+').split('_').join('/');
  while (t.length % 4) t += '=';
  return Buffer.from(t, 'base64');
}

/**
 * Verifica el JWT del broker (EdDSA/Ed25519): firma vía JWKS (cacheado 1 h,
 * recarga una vez si el kid es nuevo), iss, aud (origen propio), nonce, exp.
 * Lanza CloudError con code: malformed · alg · unknown-kid · bad-signature ·
 * expired · iss · aud · nonce · email. Devuelve el payload.
 */
export async function verifyBrokerToken(jwt, { aud, nonce, now = Date.now() } = {}) {
  const parts = String(jwt || '').split('.');
  if (parts.length !== 3) throw new CloudError('malformed', 'token mal formado');
  let header, payload;
  try {
    header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
    payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  } catch { throw new CloudError('malformed', 'token mal formado'); }
  if (!header || header.alg !== 'EdDSA') throw new CloudError('alg', 'algoritmo no admitido');
  let keys = await fetchJwks();
  let k = keys.find((x) => x && x.kid === header.kid && x.kty === 'OKP' && x.crv === 'Ed25519' && x.x);
  if (!k) { keys = await fetchJwks({ force: true }); k = keys.find((x) => x && x.kid === header.kid && x.kty === 'OKP' && x.crv === 'Ed25519' && x.x); }
  if (!k) throw new CloudError('unknown-kid', 'clave de firma desconocida');
  let pub;
  try { pub = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: k.x }, format: 'jwk' }); }
  catch { throw new CloudError('unknown-kid', 'clave de firma inválida'); }
  let good = false;
  try { good = crypto.verify(null, Buffer.from(parts[0] + '.' + parts[1]), pub, b64urlToBuf(parts[2])); } catch { good = false; }
  if (!good) throw new CloudError('bad-signature', 'firma inválida');
  const nowS = Math.floor(now / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < nowS) throw new CloudError('expired', 'token caducado');
  if (typeof payload.iat === 'number' && payload.iat > nowS + 120) throw new CloudError('expired', 'token emitido en el futuro');
  const issOk = [OFFICIAL_ISS];
  try { issOk.push(new URL(cloudUrl()).origin); } catch {}
  if (!issOk.includes(String(payload.iss || ''))) throw new CloudError('iss', 'emisor desconocido');
  if (!aud || String(payload.aud || '') !== String(aud)) throw new CloudError('aud', 'el token no es para este Bytgon');
  if (!nonce || String(payload.nonce || '') !== String(nonce)) throw new CloudError('nonce', 'nonce incorrecto (¿sesión caducada?)');
  const email = String(payload.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new CloudError('email', 'el token no trae un correo válido');
  return { ...payload, email };
}

/* ------------------------------------------------------------------ */
/* foto para el instalador / pase (sin secretos)                       */
/* ------------------------------------------------------------------ */

/**
 * { enabled, available, registered, google, url_host, latest_version }
 *  · available = activo y (registrado o sondeado con éxito)
 *  · google    = true | false | null (no se pudo saber)
 * Con `probe`, registra si hace falta, sondea Google (caché) y late (diario).
 */
export async function cloudStatus({ domain = '', probe = true } = {}) {
  const enabled = cloudEnabled();
  let host = '';
  try { host = new URL(cloudUrl()).host; } catch {}
  const out = { enabled, available: false, registered: false, google: null, url_host: host, latest_version: null };
  if (!enabled) { out.google = false; return out; }
  let reg = { ok: false };
  try { reg = probe ? await ensureRegistered({ domain }) : { ok: !!creds() }; } catch {}
  out.registered = !!reg.ok;
  if (probe) { try { out.google = await googleAvailable(); } catch { out.google = null; } if (out.registered) pingInBackground({ domain }); }
  else out.google = _google.value;
  const st = readCloudState();
  out.latest_version = st.latest_version || null;
  out.available = out.registered || out.google !== null;
  return out;
}

export default {
  cloudUrl, cloudEnabled, readCloudState, detectVersion, detectDomain,
  ensureRegistered, ping, pingInBackground, sendCode,
  googleStartUrl, googleAvailable, fetchJwks, verifyBrokerToken, cloudStatus, CloudError,
};
