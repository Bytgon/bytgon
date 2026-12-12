// lib/pv-oauth.js — 🐲 Bytgon · v207 · PIEZAS COMUNES DE OAUTH (PKCE, estado, firma del token de identidad, intentos en curso)
// =====================================================================
// Lo que comparten todos los «iniciar sesión con tu cuenta» de Proveedores: valores aleatorios, PKCE S256, verificación RS256 de un
// ID token contra el JWKS publicado por el emisor, envío de formularios al endpoint de tokens y el registro en memoria de los
// intentos en curso (cada intento vive 15 minutos y se consume una sola vez). Sin dependencias: node:crypto y fetch.
// Nada de aquí escribe en disco ni en los registros: los secretos de un intento (verificador PKCE, nonce) solo están en memoria.
// =====================================================================
import crypto from 'node:crypto';

export const b64u = (buf) => Buffer.from(buf).toString('base64url');
export const randomToken = (bytes = 32) => b64u(crypto.randomBytes(bytes));
/** PKCE S256: verificador de 64 caracteres (43–128 según RFC 7636) y su reto. */
export function pkce() { const verifier = b64u(crypto.randomBytes(48)); return { verifier, challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), method: 'S256' }; }
export const sha256hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');

export class OAuthError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'OAuthError'; this.code = code; Object.assign(this, extra); }
}

/* ───── red ───── */
async function withTimeout(ms, fn) { const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms); try { return await fn(ctrl.signal); } catch (e) { if (e && e.name === 'AbortError') throw new OAuthError('timeout', 'El servidor de inicio de sesión tarda demasiado en responder.', { retryable: true }); throw e; } finally { clearTimeout(t); } }
/** POST application/x-www-form-urlencoded → { status, ok, json, text }. Nunca lanza por un 4xx/5xx: quien llama decide. */
export async function postForm(url, fields, { timeoutMs = 20000, headers = {} } = {}) {
  const body = new URLSearchParams(); for (const [k, v] of Object.entries(fields || {})) if (v !== undefined && v !== null && v !== '') body.set(k, String(v));
  return withTimeout(timeoutMs, async (signal) => {
    let r; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...headers }, body: body.toString(), signal, redirect: 'error' }); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw new OAuthError('network', 'No se pudo contactar con el servidor de inicio de sesión (' + String(e && (e.cause && e.cause.code || e.message) || e).slice(0, 80) + ').', { retryable: true }); }
    const text = await r.text().catch(() => ''); let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    return { status: r.status, ok: r.ok, json, text: text.slice(0, 600) };
  });
}
export async function getJson(url, { timeoutMs = 12000, headers = {} } = {}) {
  return withTimeout(timeoutMs, async (signal) => {
    let r; try { r = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal, redirect: 'error' }); }
    catch (e) { if (e && e.name === 'AbortError') throw e; throw new OAuthError('network', 'Sin conexión con ' + (() => { try { return new URL(url).host; } catch { return 'el servidor'; } })() + '.', { retryable: true }); }
    const text = await r.text().catch(() => ''); let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
    return { status: r.status, ok: r.ok, json, text: text.slice(0, 600) };
  });
}
/** Código de error de una respuesta OAuth ({error:'x'} · {error:{code}} · {code}) en minúsculas, o ''. */
export function oauthErrorCode(json) { if (!json || typeof json !== 'object') return ''; const e = json.error; if (typeof e === 'string') return e.toLowerCase(); if (e && typeof e === 'object') return String(e.code || e.type || '').toLowerCase(); return String(json.code || '').toLowerCase(); }
export function oauthErrorText(json, text = '') { if (json && typeof json === 'object') { const e = json.error; const d = json.error_description || (e && typeof e === 'object' && e.message) || json.message || json.detail; if (d) return String(d).slice(0, 240); if (typeof e === 'string') return e; } return String(text || '').replace(/\s+/g, ' ').slice(0, 160); }

/* ───── JWT (ID token) ───── */
const _jwks = new Map();   // url → { at, keys }
async function jwksKeys(url, { fresh = false } = {}) {
  const hit = _jwks.get(url); if (!fresh && hit && Date.now() - hit.at < 6 * 3600e3) return hit.keys;
  const r = await getJson(url); if (!r.ok || !r.json || !Array.isArray(r.json.keys)) throw new OAuthError('jwks', 'No se pudieron leer las claves públicas del emisor (' + r.status + ').', { retryable: true });
  const keys = r.json.keys.filter((k) => k && k.kty === 'RSA' && k.n && k.e).slice(0, 20);
  _jwks.set(url, { at: Date.now(), keys }); if (_jwks.size > 6) _jwks.delete(_jwks.keys().next().value);
  return keys;
}
export function decodeJwtUnsafe(token) { const p = String(token || '').split('.'); if (p.length !== 3) return null; try { return { header: JSON.parse(Buffer.from(p[0], 'base64url').toString('utf8')), payload: JSON.parse(Buffer.from(p[1], 'base64url').toString('utf8')) }; } catch { return null; } }
/**
 * Verifica un ID token de OpenID Connect firmado con RS256: firma contra el JWKS del emisor, emisor exacto, audiencia (el client_id
 * emitido), caducidad, nonce de ESTE intento y sujeto. `allowExpired` sirve para un token conservado (importación de credenciales):
 * la firma, el emisor y la audiencia se comprueban igual. Devuelve las declaraciones verificadas.
 */
export async function verifyIdToken(token, { jwksUrl, issuer, audience, nonce = null, allowExpired = false, leewaySec = 90 } = {}) {
  const parts = String(token || '').split('.'); const dec = decodeJwtUnsafe(token);
  if (!dec) throw new OAuthError('id_token_invalid', 'El token de identidad no tiene el formato esperado.');
  if (dec.header.alg !== 'RS256') throw new OAuthError('id_token_invalid', 'El token de identidad no viene firmado con RS256.');
  const pick = (keys) => keys.find((k) => dec.header.kid && k.kid === dec.header.kid) || (!dec.header.kid && keys.length === 1 ? keys[0] : null);
  let jwk = pick(await jwksKeys(jwksUrl)); if (!jwk) jwk = pick(await jwksKeys(jwksUrl, { fresh: true }));
  if (!jwk) throw new OAuthError('id_token_invalid', 'El token de identidad viene firmado con una clave que el emisor no publica.');
  let ok = false;
  try { const pub = crypto.createPublicKey({ key: { kty: 'RSA', n: jwk.n, e: jwk.e }, format: 'jwk' }); ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), pub, Buffer.from(parts[2], 'base64url')); } catch { ok = false; }
  if (!ok) throw new OAuthError('id_token_invalid', 'La firma del token de identidad no es válida.');
  const c = dec.payload; const now = Math.floor(Date.now() / 1000);
  if (c.iss !== issuer) throw new OAuthError('id_token_invalid', 'El token de identidad no lo emite quien debería.');
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud]; if (!audience || !aud.includes(audience)) throw new OAuthError('id_token_invalid', 'El token de identidad es de otra aplicación (audiencia distinta).');
  if (typeof c.exp !== 'number') throw new OAuthError('id_token_invalid', 'El token de identidad no trae caducidad.');
  if (!allowExpired && c.exp + leewaySec < now) throw new OAuthError('id_token_invalid', 'El token de identidad ya ha caducado.');
  if (typeof c.nbf === 'number' && c.nbf - leewaySec > now) throw new OAuthError('id_token_invalid', 'El token de identidad todavía no es válido (revisa la hora del servidor).');
  if (nonce !== null && c.nonce !== nonce) throw new OAuthError('id_token_invalid', 'El token de identidad no corresponde a este intento de inicio de sesión.');
  if (typeof c.sub !== 'string' || !c.sub.trim()) throw new OAuthError('id_token_invalid', 'El token de identidad no identifica a nadie.');
  return c;
}
export function _resetJwks() { _jwks.clear(); }

/* ───── intentos en curso (memoria) ───── */
const ATTEMPT_TTL_MS = 15 * 60e3;
const _attempts = new Map();   // state → intento
function sweep() { const now = Date.now(); for (const [k, a] of _attempts) if (now - a.created > ATTEMPT_TTL_MS || a.consumed) { try { a.cleanup && a.cleanup(); } catch {} _attempts.delete(k); } }
/** Registra un intento. Devuelve el propio objeto (se le pueden colgar campos). `id` es público: no es el `state`. */
export function addAttempt(a) {
  sweep();
  const same = [..._attempts.values()].filter((x) => x.provider === a.provider);
  if (same.length >= 6) { const old = same.sort((x, y) => x.created - y.created)[0]; try { old.cleanup && old.cleanup(); } catch {} _attempts.delete(old.state); }
  const at = { ...a, id: 'at_' + crypto.randomBytes(8).toString('hex'), created: Date.now(), status: 'pending', result: null, error: null, consumed: false };
  _attempts.set(at.state, at); return at;
}
export function attemptByState(state) { sweep(); return _attempts.get(String(state || '')) || null; }
export function attemptById(id) { sweep(); for (const a of _attempts.values()) if (a.id === id) return a; return null; }
/** Marca el final de un intento (ok o error) y lo deja consultable un minuto para que la interfaz lo recoja. */
export function finishAttempt(at, { result = null, error = null } = {}) {
  at.status = error ? 'error' : 'done'; at.result = result; at.error = error ? { code: error.code || 'error', message: String(error.message || error).slice(0, 300) } : null;
  at.verifier = null; at.nonce = null;
  try { at.cleanup && at.cleanup(); } catch {} at.cleanup = null;
  setTimeout(() => { at.consumed = true; sweep(); }, 90e3).unref?.();
}
export function cancelAttempt(at) { if (!at) return; try { at.cleanup && at.cleanup(); } catch {} _attempts.delete(at.state); }
export const attemptExpiresAt = (at) => at.created + ATTEMPT_TTL_MS;
export function _resetAttempts() { for (const a of _attempts.values()) { try { a.cleanup && a.cleanup(); } catch {} } _attempts.clear(); }

/**
 * Lee lo que el usuario pega tras autorizar en otra pestaña: la URL completa de la barra de direcciones, solo su parte «?…» o
 * «code=…&state=…». Devuelve URLSearchParams o lanza con una frase que se puede enseñar tal cual.
 */
export function parsePastedRedirect(text) {
  let v = String(text || '').trim().replace(/^["'<\s]+|["'>\s]+$/g, '');
  if (!v) throw new OAuthError('paste_empty', 'Pega aquí la dirección completa de la pestaña que no cargó.');
  if (v.length > 8000) throw new OAuthError('paste_invalid', 'Eso no parece la dirección de la pestaña (es demasiado largo).');
  let params = null;
  if (/^https?:\/\//i.test(v)) { try { params = new URL(v).searchParams; } catch { throw new OAuthError('paste_invalid', 'No consigo leer esa dirección: cópiala entera desde la barra del navegador.'); } }
  else { const q = v.includes('?') ? v.slice(v.indexOf('?') + 1) : v; if (!/(^|&)(code|state|error)=/.test(q)) throw new OAuthError('paste_invalid', 'Falta la dirección completa: empieza por http://127.0.0.1… y contiene «code=» y «state=».'); params = new URLSearchParams(q.replace(/#.*$/, '')); }
  if (!params.get('state')) throw new OAuthError('paste_invalid', 'A esa dirección le falta «state=»: cópiala entera, sin recortar.');
  return params;
}

export default { b64u, randomToken, pkce, sha256hex, OAuthError, postForm, getJson, oauthErrorCode, oauthErrorText, decodeJwtUnsafe, verifyIdToken, addAttempt, attemptByState, attemptById, finishAttempt, cancelAttempt, attemptExpiresAt, parsePastedRedirect, _resetJwks, _resetAttempts };
