// lib/pv-chatgpt.js — 🐲 Bytgon · v207 · «SIGN IN WITH CHATGPT»: usar TU plan de ChatGPT en tu Bytgon, sin saldo de API
// =====================================================================
// Vía OFICIAL de OpenAI para aplicaciones de código abierto y autoalojadas (developers.openai.com/siwc/token-sharing-open-source,
// leída el 13-nov-2026). No usa trucos ni el cliente de otra aplicación: cada instalación registra SU cliente la primera vez
// (client_id=dynamic_agent_client → OpenAI devuelve un «oaiapp_…» ligado al usuario y a su espacio de trabajo), con PKCE y sin
// secreto. El usuario lo ve y lo controla desde ChatGPT → Ajustes → Uso / Seguridad e inicio de sesión.
//
//   start()      prepara un intento (state, nonce, PKCE) y la dirección de autorización de auth.openai.com
//   complete()   recibe el regreso —por el receptor local o pegando la dirección de la pestaña—, canjea el código, VERIFICA el
//                token de identidad (firma RS256 contra el JWKS, emisor, audiencia, caducidad, nonce) y comprueba que el permiso
//                «chatgpt.tokens.use.direct» está concedido antes de dar la cuenta por utilizable
//   accessToken() devuelve un token válido; lo renueva cerca de la caducidad, en serie (el token de renovación rota)
//   call()       una llamada del agente por la Responses API pública (lib/pv-responses.js), con el contrato de siempre
//   models() · signOut() (revoca en OpenAI) · importCredential() (procedimiento oficial para máquinas remotas) · test()
//
// La redirección de OpenAI es fija: http://127.0.0.1:<puerto>/auth/callback. En un ordenador (panel abierto en el mismo equipo) la
// recibe un receptor local y todo es un clic. En un servidor remoto esa dirección apunta al ordenador del usuario, donde no hay
// nadie escuchando: la pestaña «no carga», el usuario copia su dirección y la pega en el panel (es lo que hacen las integraciones
// de código abierto que OpenAI lista; el código es de un solo uso y sin el verificador PKCE —que no sale del servidor— no sirve).
// Las credenciales viven en lib/pv-store.js (0600, fuera de git y del espejo). Nunca se devuelven ni se registran.
// =====================================================================
import http from 'node:http';
import crypto from 'node:crypto';
import store from './pv-store.js';
import OA, { OAuthError } from './pv-oauth.js';
import RSP, { PlanError, USAGE_URL } from './pv-responses.js';

export const PV_CHATGPT_BUILD = '209.0';
export const PROVIDER = 'chatgpt_plan';
export const LABEL = 'ChatGPT · tu plan';
export { USAGE_URL };
/* OpenAI documenta el enlace de Uso; para desconectar una aplicación solo da la ruta dentro de ChatGPT (no se inventa un enlace). */
export const SECURITY_PATH = 'ChatGPT → Ajustes → Seguridad e inicio de sesión → Sign in with ChatGPT';
const AGENT_NAME = 'Bytgon';
const REG_CLIENT = 'dynamic_agent_client';
const SHARE_SCOPE = 'chatgpt.tokens.use.direct';
const SCOPES = 'openid profile email offline_access resource.invoke ' + SHARE_SCOPE;
const UA = { 'User-Agent': 'Bytgon/207 (self-hosted; sign-in-with-chatgpt)' };
/* Lista de respaldo SOLO para pintar el selector si /v1/models no responde (la que lleva la integración de referencia). La lista
   real es la de la cuenta; que un modelo esté aquí no garantiza que tu plan lo incluya. */
export const FALLBACK_MODELS = ['gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6-sol', 'gpt-6-astra', 'gpt-6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna'];

/* Destinos. Los de verdad son fijos; solo se pueden desviar a un simulador en 127.0.0.1 (bancos de prueba sin coste). */
const loop = (v) => { const s = String(v || '').trim().replace(/\/+$/, ''); return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(s) ? s : ''; };
export function endpoints() {
  const issuer = loop(process.env.BYTGON_SIWC_ISSUER) || 'https://auth.openai.com';
  const resource = loop(process.env.BYTGON_SIWC_RESOURCE) || 'https://api.openai.com/v1';
  return { issuer, resource, authorize: issuer + '/api/accounts/authorize', token: issuer + '/api/accounts/oauth/token', revoke: issuer + '/api/accounts/oauth/revoke', jwks: issuer + '/.well-known/jwks.json', simulated: issuer !== 'https://auth.openai.com' || resource !== 'https://api.openai.com/v1' };
}
const sleep = (ms, signal) => new Promise((res, rej) => { const t = setTimeout(res, ms); t.unref && t.unref(); if (signal) signal.addEventListener('abort', () => { clearTimeout(t); rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); }, { once: true }); });
const nowIso = () => new Date().toISOString();
const parseWhen = (v) => { if (v == null || v === '') return null; if (typeof v === 'number' && isFinite(v)) return v < 1e12 ? v * 1000 : v; const n = Number(v); if (isFinite(n) && String(v).trim() !== '') return n < 1e12 ? n * 1000 : n; const d = Date.parse(String(v)); return isFinite(d) ? d : null; };
const scopeList = (s) => String(s || '').split(/[\s+,]+/).map((x) => x.trim()).filter(Boolean);

/* ───── receptor local (solo cuando el panel se abre en el mismo equipo que el servidor) ───── */
const page = (ok, title, text) => `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>html{color-scheme:light dark}body{font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f7f9;color:#14171c}@media(prefers-color-scheme:dark){body{background:#0f1115;color:#e9ecf1}.c{background:#181b21!important;border-color:#2a2f38!important}}.c{max-width:440px;margin:24px;padding:28px 26px;border:1px solid #e3e6eb;border-radius:16px;background:#fff;text-align:center}.i{width:44px;height:44px;border-radius:50%;display:inline-grid;place-items:center;font-size:22px;margin-bottom:10px;color:#fff;background:${ok ? '#12855a' : '#b3261e'}}h1{font-size:19px;margin:0 0 8px}p{margin:0;opacity:.8}</style></head><body><div class="c"><div class="i">${ok ? '✓' : '!'}</div><h1>${title}</h1><p>${text}</p></div></body></html>`;
const escHtml = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function startLoopback() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let u; try { u = new URL(req.url || '/', 'http://127.0.0.1'); } catch { res.writeHead(400); return res.end(); }
      if (req.method !== 'GET' || u.pathname !== '/auth/callback') { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('No encontrado'); }
      const send = (ok, title, text) => { res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(page(ok, escHtml(title), escHtml(text))); };
      complete({ params: u.searchParams }).then(() => send(true, 'Cuenta de ChatGPT conectada', 'Ya puedes cerrar esta pestaña y volver a Bytgon.'), (e) => send(false, 'No se pudo conectar', (e && e.message) || 'Vuelve a Bytgon e inténtalo de nuevo.'));
    });
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const a = srv.address(); if (!a || typeof a === 'string') { srv.close(); return reject(new Error('sin puerto local')); } srv.unref(); resolve({ port: a.port, close: () => { try { srv.close(); } catch {} } }); });
  });
}

/* ───── iniciar ───── */
/**
 * Prepara un inicio de sesión. `accountId` = volver a autorizar una cuenta guardada (reutiliza su client_id emitido).
 * `local` = el panel está abierto en el mismo equipo que el servidor: se arranca el receptor y no hace falta pegar nada.
 * Devuelve { attempt, url, redirect, mode:'local'|'paste', expires_at, returning }.
 */
export async function start({ accountId = null, local = false } = {}) {
  const ep = endpoints();
  const acc = accountId ? store.get(accountId) : null;
  if (accountId && (!acc || acc.provider !== PROVIDER)) throw new OAuthError('account_unknown', 'Esa cuenta ya no existe en este Bytgon.');
  const saved = acc && acc.client_id && acc.client_id !== REG_CLIENT ? acc.client_id : null;
  const host = store.hostId();
  const { verifier, challenge } = OA.pkce(); const state = OA.randomToken(32); const nonce = OA.randomToken(32);
  let listener = null; let port = 0;
  if (local) { try { listener = await startLoopback(); port = listener.port; } catch { listener = null; } }
  if (!port) port = 49152 + crypto.randomInt(16000);   /* nadie escucha ahí: la pestaña no cargará y el usuario pegará su dirección */
  const redirect = `http://127.0.0.1:${port}/auth/callback`;
  const q = new URLSearchParams({ client_id: saved || REG_CLIENT, ...(saved ? {} : { agent_name_hint: AGENT_NAME }), ext_agent_host_id: host, response_type: 'code', redirect_uri: redirect, scope: SCOPES, resource: ep.resource, state, nonce, code_challenge_method: 'S256', code_challenge: challenge });
  if (saved && acc.email) q.set('login_hint', acc.email);
  const at = OA.addAttempt({ provider: PROVIDER, state, nonce, verifier, redirect, savedClient: saved, accountId: saved ? acc.id : null, cleanup: listener ? listener.close : null });
  return { attempt: at.id, url: ep.authorize + '?' + q.toString(), redirect, mode: listener ? 'local' : 'paste', expires_at: OA.attemptExpiresAt(at), returning: !!saved };
}
export function attemptStatus(id) { const at = OA.attemptById(id); if (!at || at.provider !== PROVIDER) return { status: 'gone' }; return { status: at.status, error: at.error, account: at.result || null, expires_at: OA.attemptExpiresAt(at) }; }
export function cancel(id) { const at = OA.attemptById(id); if (at && at.provider === PROVIDER && at.status === 'pending') OA.cancelAttempt(at); return { ok: true }; }

/* ───── completar ───── */
function tokenFields(t, prevScopes = []) {
  const scopes = t.scope ? scopeList(t.scope) : (() => { const d = OA.decodeJwtUnsafe(t.access_token); return d && d.payload && d.payload.scope ? scopeList(d.payload.scope) : prevScopes; })();
  return { access_token: String(t.access_token), ...(t.refresh_token ? { refresh_token: String(t.refresh_token) } : {}), token_type: t.token_type || 'Bearer', expires_at: Date.now() + Math.max(60, Number(t.expires_in) || 3600) * 1000, earliest_refresh_at: parseWhen(t.earliest_refresh_at), scopes };
}
/** Termina un intento con lo que volvió de OpenAI: { pasted:'http://127.0.0.1…?code=…&state=…' } o { params: URLSearchParams }. */
export async function complete(input = {}) {
  const ep = endpoints();
  const params = input.params || OA.parsePastedRedirect(input.pasted);
  const at = OA.attemptByState(params.get('state'));
  if (!at || at.provider !== PROVIDER) throw new OAuthError('state_unknown', 'Esa dirección es de otro intento o ya caducó (cada intento vale 15 minutos). Pulsa otra vez «Continue with ChatGPT» y pega la dirección nueva.');
  if (at.status === 'done') return at.result;
  if (at.status !== 'pending' || at.busy) throw new OAuthError('state_used', 'Ese intento ya se está procesando o terminó. Si no ves la cuenta conectada, empieza uno nuevo.');
  at.busy = true;
  try {
    const oerr = params.get('error');
    if (oerr) throw new OAuthError(oerr === 'access_denied' ? 'access_denied' : 'authorize_error', oerr === 'access_denied' ? 'No se concedió el permiso (cancelaste o tu cuenta no lo permite). No se ha conectado nada.' : 'ChatGPT devolvió un error al autorizar: ' + String(params.get('error_description') || oerr).slice(0, 200));
    const code = params.get('code'); if (!code) throw new OAuthError('paste_invalid', 'A esa dirección le falta «code=»: cópiala entera desde la barra del navegador.');
    const cb = params.get('client_id');
    let clientId;
    if (at.savedClient) { if (cb && cb !== at.savedClient) throw new OAuthError('client_mismatch', 'ChatGPT devolvió un cliente distinto del de esta cuenta. No se ha cambiado nada: vuelve a intentarlo o añádela como cuenta nueva.'); clientId = at.savedClient; }
    else { if (!cb || cb === REG_CLIENT) throw new OAuthError('registration_incomplete', 'El registro no se completó: ChatGPT no devolvió el identificador de cliente. Empieza de nuevo.'); if (!/^[A-Za-z0-9_.:\-]{4,200}$/.test(cb)) throw new OAuthError('registration_incomplete', 'ChatGPT devolvió un identificador de cliente con un formato inesperado.'); clientId = cb; }
    const tk = await OA.postForm(ep.token, { grant_type: 'authorization_code', client_id: clientId, code, code_verifier: at.verifier, redirect_uri: at.redirect, resource: ep.resource }, { headers: UA });
    if (!tk.ok || !tk.json || !tk.json.access_token) {
      const c = OA.oauthErrorCode(tk.json);
      if (c === 'invalid_grant') throw new OAuthError('invalid_grant', 'Ese código ya se usó o caducó (dura muy poco). Pulsa otra vez «Continue with ChatGPT» y pega la dirección nueva en cuanto aparezca.');
      throw new OAuthError(c || 'token_error', 'OpenAI no aceptó el canje del código (' + tk.status + (c ? ' · ' + c : '') + '). ' + OA.oauthErrorText(tk.json, tk.text), { retryable: tk.status >= 500 });
    }
    const t = tk.json;
    if (!t.id_token) throw new OAuthError('id_token_missing', 'OpenAI no devolvió el token de identidad; no se puede comprobar de quién es la cuenta.');
    const claims = await OA.verifyIdToken(t.id_token, { jwksUrl: ep.jwks, issuer: ep.issuer, audience: clientId, nonce: at.nonce });
    const prev = at.accountId ? store.get(at.accountId) : null;
    if (prev && prev.subject && prev.subject !== claims.sub) throw new OAuthError('identity_mismatch', 'Has iniciado sesión con una cuenta de ChatGPT distinta de la que querías renovar' + (prev.email ? ' (' + prev.email + ')' : '') + '. No se ha cambiado nada. Para usar otra cuenta, elige «Añadir otra cuenta».');
    const tf = tokenFields(t, []);
    const planEnabled = tf.scopes.includes(SHARE_SCOPE);
    if (planEnabled && !tf.refresh_token) throw new OAuthError('no_refresh', 'OpenAI no devolvió el token de renovación; sin él la conexión duraría una hora. Vuelve a intentarlo.');
    const rec = {
      ...(prev || {}), id: prev ? prev.id : store.newId('chatgpt'), provider: PROVIDER,
      email: String(claims.email || (prev && prev.email) || '').slice(0, 200), name: String(claims.name || (prev && prev.name) || '').slice(0, 120),
      issuer: ep.issuer, subject: claims.sub, client_id: clientId, ...tf, refresh_token: tf.refresh_token || null,
      plan_enabled: planEnabled, needs_login: false, signed_out: false, imported: false,
      created_at: (prev && prev.created_at) || nowIso(), saved_at: nowIso(), welcome_pending: prev ? !!prev.welcome_pending : planEnabled,
      last_error: null, last_error_code: null, last_error_at: null, limited_at: null,
    };
    store.put(rec);
    const pub = store.publicView(store.get(rec.id), { activeId: store.activeId(PROVIDER) });
    OA.finishAttempt(at, { result: pub });
    console.log('[proveedores] ChatGPT: cuenta ' + rec.id + (planEnabled ? ' conectada con uso del plan' : ' conectada SIN permiso de uso del plan') + (prev ? ' (renovada)' : ''));
    refreshModels(rec.id).catch(() => {});
    return pub;
  } catch (e) {
    /* un pegado incompleto o un fallo de red no gastan el intento: se puede volver a pegar o reintentar */
    const fatal = !(e instanceof OAuthError) || !(e.code === 'paste_invalid' || e.retryable);
    if (fatal) OA.finishAttempt(at, { error: e }); else at.busy = false;
    throw e;
  }
}

/* ───── tokens ───── */
const _locks = new Map();
function withLock(key, fn) { const prev = _locks.get(key) || Promise.resolve(); const run = prev.catch(() => {}).then(fn); const tail = run.catch(() => {}); _locks.set(key, tail); tail.then(() => { if (_locks.get(key) === tail) _locks.delete(key); }); return run; }
const TERMINAL_REFRESH = new Set(['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused']);
function reauthError(acc, why) { return new PlanError('reauth', `ChatGPT (tu plan) [401]: ${why} Vuelve a conectar tu cuenta de ChatGPT en Proveedores → Cuentas${acc && acc.email ? ' (' + acc.email + ')' : ''}.`, { account: acc && acc.id }); }
async function doRefresh(acc) {
  const ep = endpoints();
  let r;
  try { r = await OA.postForm(ep.token, { grant_type: 'refresh_token', client_id: acc.client_id, refresh_token: acc.refresh_token, resource: ep.resource }, { headers: UA }); }
  catch (e) { throw new PlanError('network', 'ChatGPT (tu plan): no se pudo renovar la sesión por un problema de red (network). Se conservan las credenciales; inténtalo de nuevo.', { retryable: true }); }
  if (r.ok && r.json && r.json.access_token) { const tf = tokenFields(r.json, acc.scopes || []); return store.patch(acc.id, { ...tf, refresh_token: tf.refresh_token || acc.refresh_token, saved_at: nowIso(), needs_login: false, last_error: null, last_error_code: null, last_error_at: null }); }
  const code = OA.oauthErrorCode(r.json);
  if (TERMINAL_REFRESH.has(code) || code === 'invalid_client') {
    const why = code === 'invalid_client' ? 'OpenAI ya no reconoce el registro de esta aplicación en tu cuenta.' : 'La sesión caducó o se desconectó desde ChatGPT.';
    store.patch(acc.id, { access_token: null, refresh_token: null, needs_login: true, last_error: why, last_error_code: code, last_error_at: nowIso() });
    throw reauthError(acc, why);
  }
  if (r.status >= 500 || r.status === 429) throw new PlanError('unavailable', `ChatGPT (tu plan) [${r.status}]: OpenAI no pudo renovar la sesión ahora mismo (service unavailable). Se conservan las credenciales.`, { retryable: true });
  throw new PlanError('invalid', `ChatGPT (tu plan) [${r.status}]: OpenAI rechazó la renovación de la sesión${code ? ' (' + code + ')' : ''}. ${OA.oauthErrorText(r.json, r.text)}`, { status: r.status, code });
}
/** Token de acceso vigente de una cuenta (lo renueva si le quedan menos de 5 minutos). `force` = renovar ya (tras un 401). */
export function accessToken(id, { force = false } = {}) {
  return withLock('tok:' + id, async () => {
    const acc = store.get(id);   /* siempre lo último del disco: otro proceso pudo rotar el token */
    if (!acc || acc.provider !== PROVIDER) throw new PlanError('not_connected', 'ChatGPT (tu plan): esa cuenta ya no está en este Bytgon.');
    if (!acc.refresh_token || acc.needs_login) throw reauthError(acc, acc.signed_out ? 'Cerraste la sesión de esta cuenta.' : 'La sesión caducó o se desconectó.');
    const now = Date.now(); const left = (acc.expires_at || 0) - now;
    const mayRefresh = !acc.earliest_refresh_at || now >= acc.earliest_refresh_at || left <= 0;
    if (acc.access_token && !force && (left > 5 * 60e3 || (left > 20e3 && !mayRefresh))) return acc.access_token;
    const next = await doRefresh(acc);
    return next.access_token;
  });
}

/* ───── modelos ───── */
function normModels(json) {
  const arr = (json && (Array.isArray(json.models) ? json.models : (Array.isArray(json.data) ? json.data : null))) || [];
  const out = [];
  for (const m of arr) {
    if (!m || typeof m !== 'object') continue; const id = String(m.slug || m.id || '').trim(); if (!id) continue;
    if (m.visibility !== undefined && m.visibility !== 'list') continue; if (m.supported_in_api === false) continue;
    const mods = Array.isArray(m.input_modalities) ? m.input_modalities.map(String) : [];
    out.push({ id, name: String(m.display_name || id).slice(0, 80), ctx: Number(m.context_window) > 1 ? Number(m.context_window) : null, vision: mods.includes('image'), efforts: Array.isArray(m.supported_reasoning_levels) ? m.supported_reasoning_levels.map((x) => String((x && x.effort) || x || '')).filter(Boolean).slice(0, 8) : [] });
  }
  return out.slice(0, 80);
}
export async function refreshModels(id) {
  const ep = endpoints(); const token = await accessToken(id);
  const r = await OA.getJson(ep.resource + '/models', { headers: { Authorization: 'Bearer ' + token, ...UA } });
  if (r.status === 401) { const t2 = await accessToken(id, { force: true }); const r2 = await OA.getJson(ep.resource + '/models', { headers: { Authorization: 'Bearer ' + t2, ...UA } }); if (!r2.ok) throw RSP.errorFrom({ status: r2.status, json: r2.json, text: r2.text }); const l2 = normModels(r2.json); if (l2.length) store.patch(id, { models_cache: { at: Date.now(), list: l2 } }); return l2; }
  if (!r.ok) throw RSP.errorFrom({ status: r.status, json: r.json, text: r.text });
  const list = normModels(r.json); if (list.length) store.patch(id, { models_cache: { at: Date.now(), list } });
  return list;
}
/** Modelos del plan para pintar selectores: { ok, models:[{id,name,ctx,vision,efforts}], source:'live'|'cache'|'fallback', error }. Nunca lanza. */
export async function models({ accountId = null, fresh = false } = {}) {
  const acc = accountId ? store.get(accountId) : pickAccount();
  const fb = () => ({ ok: !!acc, models: FALLBACK_MODELS.map((id) => ({ id, name: id, ctx: null, vision: true, efforts: [] })), source: 'fallback' });
  if (!acc) return { ...fb(), ok: false, error: 'sin cuenta conectada' };
  const cached = acc.models_cache && Array.isArray(acc.models_cache.list) && acc.models_cache.list.length ? acc.models_cache : null;
  if (cached && !fresh && Date.now() - cached.at < 20 * 60e3) return { ok: true, models: cached.list, source: 'cache', at: cached.at };
  if (!store.usable(acc)) return cached ? { ok: true, models: cached.list, source: 'cache', at: cached.at } : fb();
  try { const list = await refreshModels(acc.id); if (list.length) return { ok: true, models: list, source: 'live', at: Date.now() }; return cached ? { ok: true, models: cached.list, source: 'cache', at: cached.at, error: 'OpenAI devolvió una lista vacía' } : { ...fb(), error: 'OpenAI devolvió una lista vacía' }; }
  catch (e) { const error = String((e && e.message) || e).slice(0, 200); return cached ? { ok: true, models: cached.list, source: 'cache', at: cached.at, error } : { ...fb(), error }; }
}
export function defaultModel(acc = pickAccount()) {
  const pref = String(store.settings().chatgpt_model || '').trim();
  const list = acc && acc.models_cache && Array.isArray(acc.models_cache.list) ? acc.models_cache.list : [];
  if (pref && (!list.length || list.some((m) => m.id === pref))) return pref;
  return (list[0] && list[0].id) || FALLBACK_MODELS[0];
}
function effortsOf(acc, model) { const m = acc && acc.models_cache && Array.isArray(acc.models_cache.list) ? acc.models_cache.list.find((x) => x.id === model) : null; return m && m.efforts && m.efforts.length ? m.efforts : null; }

/* ───── cuenta en uso ───── */
/** La cuenta que se usa: la activa si sirve; si no, cualquier otra utilizable (nunca se rota entre cuentas para esquivar límites). */
export function pickAccount() { const a = store.active(PROVIDER); if (store.usable(a)) return a; return a || null; }
export function ready() {
  const a = store.active(PROVIDER);
  if (!a) return { ok: false, code: 'not_connected', reason: 'No hay ninguna cuenta de ChatGPT conectada. Conéctala en Proveedores → Cuentas («Continue with ChatGPT»).' };
  if (a.plan_enabled === false) return { ok: false, code: 'plan_disabled', reason: 'Iniciaste sesión en ChatGPT pero sin conceder «Usar tu plan de ChatGPT». Actívalo en Proveedores → Cuentas.' };
  if (!store.usable(a)) return { ok: false, code: 'reauth', reason: 'La sesión de ChatGPT' + (a.email ? ' (' + a.email + ')' : '') + ' caducó o se cerró. Vuelve a conectarla en Proveedores → Cuentas.' };
  return { ok: true, account: a.id, email: a.email || '' };
}
export const connected = () => store.hasAccount(PROVIDER);

/* razonamiento cifrado de cada paso con herramientas: se devuelve al modelo en la vuelta siguiente (misma conversación, mismo modelo)
   para que no tenga que volver a pensar lo ya pensado. Solo en memoria, acotado; si falta, la petición sigue siendo válida. */
const _reasoning = new Map();
function rememberReasoning(callIds, model, items) { if (!callIds.length || !items.length) return; let size = 0; for (const it of items) size += (it.encrypted_content || '').length; if (size > 512 * 1024) return; const entry = { model, items, at: Date.now() }; for (const id of callIds) _reasoning.set(id, entry); while (_reasoning.size > 600) _reasoning.delete(_reasoning.keys().next().value); }
function reasoningFor(callIds, model) { for (const id of callIds) { const e = _reasoning.get(id); if (e && e.model === model && Date.now() - e.at < 6 * 3600e3) return e.items; } return []; }

const _touch = new Map();
function noteOk(acc) { const last = _touch.get(acc.id) || 0; if (Date.now() - last < 5 * 60e3 && !acc.last_error && !acc.limited_at) return; _touch.set(acc.id, Date.now()); try { store.patch(acc.id, { last_ok_at: nowIso(), last_error: null, last_error_code: null, last_error_at: null, limited_at: null }); } catch {} }
function noteError(acc, e) { try { const f = { last_error: String(e.message || e).slice(0, 300), last_error_code: e.code || e.kind || 'error', last_error_at: nowIso() }; if (e.kind === 'limit') f.limited_at = nowIso(); if (e.kind === 'reauth' && e.status === 401) { /* la sesión sigue guardada: puede ser un rechazo puntual; solo la renovación fallida la da por perdida */ } store.patch(acc.id, f); _touch.delete(acc.id); } catch {} }

/**
 * UNA llamada del agente con el plan de ChatGPT. Mismo contrato que los demás adaptadores:
 *   entrada  { messages, tools:[{name,description,parameters}], model, effort, signal, onDelta, onThinking, conv, webSearch }
 *            webSearch (v209): añade la búsqueda web alojada, hecha por el modelo con el plan; si el servicio la rechaza para esta
 *            cuenta o modelo, se retira sola, la llamada sigue sin ella y el perfil lo recuerda.
 *   salida   { text, toolCalls:[{id,name,args}], usage:{in,out,cache_read?,think?,cost:0,exact:true,plan:'chatgpt'} }
 * Lanza PlanError (con .kind) o AbortError si el usuario pausa.
 */
export async function call({ messages, tools = [], model = '', effort = null, signal = null, onDelta = null, onThinking = null, conv = null, webSearch = false } = {}) {
  const st = ready(); if (!st.ok) throw new PlanError(st.code === 'not_connected' ? 'not_connected' : (st.code === 'plan_disabled' ? 'policy' : 'reauth'), 'ChatGPT (tu plan) [401]: ' + st.reason);
  const acc = store.get(st.account); const ep = endpoints();
  const m = String(model || '').trim() || defaultModel(acc);
  let token = await accessToken(acc.id);
  let profile = RSP.normalizeProfile(acc.profiles && acc.profiles[m], m); const before = JSON.stringify(RSP.profileToStore(profile));
  const fn = RSP.functionTools(tools); const known = new Set(fn.map((t) => t.name));
  const sid = conv ? crypto.createHash('sha256').update('bytgon-conv:' + String(conv)).digest('hex').slice(0, 32) : crypto.randomBytes(16).toString('hex');
  const headers = { ...UA, 'session-id': sid, 'x-client-request-id': sid };
  let refreshed = false; let waits = 0;
  for (let attempt = 0; attempt < 10; attempt++) {
    const body = RSP.buildBody({ messages, tools, model: m, effort, supportedEfforts: effortsOf(acc, m), profile, wantSummary: !!onThinking, reasoningFor: (ids) => reasoningFor(ids, m), webSearch });
    const hadWeb = !!(webSearch && profile.web);
    try {
      const out = await RSP.sendResponses({ url: ep.resource + '/responses', token, body, headers, signal, onDelta, onThinking, zstd: profile.zstd, knownTools: known });
      if (out.toolCalls.length && out.reasoning.length) rememberReasoning(out.toolCalls.map((c) => c.id), m, out.reasoning);
      const after = JSON.stringify(RSP.profileToStore(profile));
      if (after !== before) { try { const cur = store.get(acc.id); if (cur) store.patch(acc.id, { profiles: { ...(cur.profiles || {}), [m]: RSP.profileToStore(profile) } }); } catch {} }
      noteOk(acc);
      return { text: out.text, toolCalls: out.toolCalls, usage: out.usage, ...(out.incomplete ? { incomplete: out.incomplete } : {}), ...(out.web_searches ? { web_searches: out.web_searches } : {}) };
    } catch (e) {
      if (!e || e.name === 'AbortError' || !(e instanceof PlanError)) throw e;
      if (!e.started) {
        if (e.status === 401 && !refreshed) { refreshed = true; token = await accessToken(acc.id, { force: true }); continue; }
        const adj = RSP.adjustProfile(profile, e, { hadTools: fn.length > 0, sentEffort: (body.reasoning && body.reasoning.effort) || null, compressed: !!e.compressed, hadWeb });
        if (adj) { profile = adj; continue; }
        if (e.retryable && waits < 2 && (e.kind === 'unavailable' || e.kind === 'network' || (e.kind === 'limit' && e.retryAfter && e.retryAfter <= 20))) { await sleep(e.retryAfter ? Math.min(20, e.retryAfter) * 1000 : [1500, 4000][waits], signal); waits++; continue; }
      }
      noteError(acc, e);
      throw e;
    }
  }
  throw new PlanError('invalid', 'ChatGPT (tu plan): no se encontró una forma de petición que OpenAI acepte para este modelo. Prueba con otro modelo de tu plan.');
}

/** v209 · búsqueda web del plan: modelos de la cuenta activa en los que el servicio la rechazó, y volver a intentarlo (al reactivarla). */
export function webRejected() { try { const a = store.active(PROVIDER); return a && a.profiles ? Object.entries(a.profiles).filter(([, p]) => p && p.web === false).map(([m]) => m) : []; } catch { return []; } }
export function resetWeb() { try { for (const a of store.list(PROVIDER)) { if (!a.profiles) continue; const next = {}; let ch = false; for (const [m, p] of Object.entries(a.profiles)) { if (p && p.web === false) { const { web, ...rest } = p; next[m] = rest; ch = true; } else next[m] = p; } if (ch) store.patch(a.id, { profiles: next }); } return true; } catch { return false; } }

/** Prueba real y mínima («di ok»): gasta una petición muy pequeña del plan. Devuelve { ok, ms, model, text } o { ok:false, error, kind }. */
export async function test({ model = '' } = {}) {
  const t0 = Date.now();
  try { const m = model || defaultModel(); const r = await call({ messages: [{ role: 'user', content: 'Responde solo con la palabra: ok' }], tools: [], model: m, effort: 'low' }); return { ok: true, ms: Date.now() - t0, model: m, text: String(r.text || '').trim().slice(0, 80), usage: { in: r.usage.in, out: r.usage.out } }; }
  catch (e) { return { ok: false, ms: Date.now() - t0, error: String((e && e.message) || e).slice(0, 400), kind: (e && e.kind) || 'error', code: (e && e.code) || null }; }
}

/* ───── cerrar sesión / olvidar ───── */
/**
 * Cierra la sesión de una cuenta: REVOCA el token de renovación en OpenAI y borra los tokens locales. Conserva el registro
 * (client_id e identidad) para poder volver a entrar sin registrarse de nuevo, salvo `forget:true`, que lo olvida todo.
 * Devuelve { ok, revoked } — revoked:false = no se pudo confirmar con OpenAI (se indica al usuario cómo desconectar desde ChatGPT).
 */
export async function signOut(id, { forget = false } = {}) {
  return withLock('tok:' + id, async () => {
    const acc = store.get(id); if (!acc || acc.provider !== PROVIDER) return { ok: true, revoked: true, gone: true };
    const ep = endpoints(); let revoked = !acc.refresh_token;
    for (let i = 0; i < 3 && !revoked; i++) {
      try { const r = await OA.postForm(ep.revoke, { token: acc.refresh_token, token_type_hint: 'refresh_token', client_id: acc.client_id }, { headers: UA, timeoutMs: 10000 }); if (r.status === 200) { revoked = true; break; } if (r.status < 500) break; }
      catch {}
      await sleep(500 * (i + 1));
    }
    _reasoning.clear();   /* el razonamiento conservado es de la sesión que se cierra */
    if (forget) store.remove(id);
    else store.patch(id, { access_token: null, refresh_token: null, needs_login: true, signed_out: true, saved_at: nowIso(), last_error: null, last_error_code: null, limited_at: null, welcome_pending: false });
    console.log('[proveedores] ChatGPT: sesión cerrada en la cuenta ' + id + (revoked ? ' (revocada en OpenAI)' : ' (sin confirmar la revocación remota)') + (forget ? ' y olvidada' : ''));
    return { ok: true, revoked, forgotten: !!forget };
  });
}

/* ───── importar credenciales (procedimiento de OpenAI para máquinas remotas: «Self-hosted VMs») ───── */
/**
 * Acepta el registro de credenciales que la guía de OpenAI describe (email, issuer, subject, client_id, access_token, refresh_token,
 * scopes…), obtenido al completar el inicio de sesión en un ordenador con esta misma aplicación. Aquí se comprueba, se RENUEVA en el
 * acto (así este servidor pasa a ser quien lleva las renovaciones, con su propio identificador de equipo) y solo entonces se guarda.
 */
export async function importCredential(input) {
  let j = input; if (typeof j === 'string') { try { j = JSON.parse(j); } catch { throw new OAuthError('import_invalid', 'Eso no es un JSON válido. Pega el registro de credenciales completo.'); } }
  if (j && typeof j === 'object' && j.accounts && typeof j.accounts === 'object') { const list = Object.values(j.accounts).filter((a) => a && a.provider === PROVIDER && a.refresh_token); if (list.length !== 1) throw new OAuthError('import_invalid', list.length ? 'Ese archivo trae varias cuentas: pega solo el registro de la que quieres traer.' : 'Ese archivo no trae ninguna cuenta de ChatGPT con sesión.'); j = list[0]; }
  if (!j || typeof j !== 'object') throw new OAuthError('import_invalid', 'Falta el registro de credenciales.');
  const ep = endpoints();
  const clientId = String(j.client_id || '').trim(); const refresh = String(j.refresh_token || '').trim();
  if (!/^[A-Za-z0-9_.:\-]{4,200}$/.test(clientId) || clientId === REG_CLIENT) throw new OAuthError('import_invalid', 'Falta el client_id EMITIDO para tu cuenta (empieza por «oaiapp_»); «dynamic_agent_client» no vale.');
  if (refresh.length < 8) throw new OAuthError('import_invalid', 'Falta el refresh_token: sin él no se puede mantener la sesión.');
  if (j.issuer && String(j.issuer).replace(/\/+$/, '') !== ep.issuer) throw new OAuthError('import_invalid', 'Esas credenciales no son de auth.openai.com.');
  let sub = String(j.subject || '').trim(); let email = String(j.email || '').trim().slice(0, 200); let name = '';
  if (j.id_token) { const c = await OA.verifyIdToken(String(j.id_token), { jwksUrl: ep.jwks, issuer: ep.issuer, audience: clientId, allowExpired: true }); if (sub && sub !== c.sub) throw new OAuthError('import_invalid', 'El token de identidad no corresponde al «subject» indicado.'); sub = c.sub; email = String(c.email || email).slice(0, 200); name = String(c.name || '').slice(0, 120); }
  if (!sub) throw new OAuthError('import_invalid', 'Falta la identidad verificada de la cuenta («subject» o «id_token»).');
  const dup = store.list(PROVIDER).find((a) => a.subject === sub && a.client_id === clientId);
  /* renovar YA con lo importado: demuestra que sirve y deja a este servidor como dueño de las renovaciones */
  const r = await OA.postForm(ep.token, { grant_type: 'refresh_token', client_id: clientId, refresh_token: refresh, resource: ep.resource }, { headers: UA });
  if (!r.ok || !r.json || !r.json.access_token) { const c = OA.oauthErrorCode(r.json); throw new OAuthError(c || 'import_refused', TERMINAL_REFRESH.has(c) ? 'OpenAI no acepta esas credenciales: el token de renovación caducó, ya se usó en otro equipo o se revocó. Genera unas nuevas iniciando sesión otra vez.' : 'OpenAI no aceptó las credenciales (' + r.status + (c ? ' · ' + c : '') + ').', { retryable: r.status >= 500 }); }
  const tf = tokenFields(r.json, Array.isArray(j.scopes) ? j.scopes.map(String) : scopeList(j.scope));
  const planEnabled = tf.scopes.includes(SHARE_SCOPE);
  const rec = { ...(dup || {}), id: dup ? dup.id : store.newId('chatgpt'), provider: PROVIDER, email, name: name || (dup && dup.name) || '', issuer: ep.issuer, subject: sub, client_id: clientId, ...tf, refresh_token: tf.refresh_token || refresh, plan_enabled: planEnabled, needs_login: false, signed_out: false, imported: true, created_at: (dup && dup.created_at) || nowIso(), saved_at: nowIso(), welcome_pending: dup ? !!dup.welcome_pending : planEnabled, last_error: null, last_error_code: null, last_error_at: null, limited_at: null };
  store.put(rec);
  console.log('[proveedores] ChatGPT: credenciales importadas en la cuenta ' + rec.id);
  refreshModels(rec.id).catch(() => {});
  return store.publicView(store.get(rec.id), { activeId: store.activeId(PROVIDER) });
}

/* ───── estado público ───── */
export function setActive(id) { const a = store.get(id); if (!a || a.provider !== PROVIDER) throw new OAuthError('account_unknown', 'Esa cuenta ya no existe.'); if (!store.setActive(PROVIDER, id)) throw new OAuthError('account_unknown', 'No se pudo activar esa cuenta.'); return store.publicList(PROVIDER); }
export function rename(id, label) { const a = store.get(id); if (!a || a.provider !== PROVIDER) throw new OAuthError('account_unknown', 'Esa cuenta ya no existe.'); store.patch(id, { label: String(label || '').replace(/\s+/g, ' ').trim().slice(0, 40) }); return store.publicList(PROVIDER); }
export function ackWelcome(id) { const a = store.get(id); if (a && a.provider === PROVIDER && a.welcome_pending) store.patch(id, { welcome_pending: false }); return { ok: true }; }
export function setDefaultModel(model) { store.setSettings({ chatgpt_model: String(model || '').trim().slice(0, 120) || undefined }); return { ok: true, model: defaultModel() }; }
export function status() {
  const accounts = store.publicList(PROVIDER); const r = ready(); const ep = endpoints();
  return { provider: PROVIDER, label: LABEL, connected: r.ok, reason: r.ok ? null : r.reason, code: r.ok ? null : r.code, accounts, active: store.activeId(PROVIDER), default_model: accounts.length ? defaultModel() : null, usage_url: USAGE_URL, security_path: SECURITY_PATH, simulated: ep.simulated };
}
export function _reset() { _reasoning.clear(); _touch.clear(); _locks.clear(); OA._resetAttempts(); OA._resetJwks(); store._resetCache(); }

export default { PV_CHATGPT_BUILD, PROVIDER, LABEL, USAGE_URL, SECURITY_PATH, FALLBACK_MODELS, endpoints, start, attemptStatus, cancel, complete, accessToken, refreshModels, models, defaultModel, pickAccount, ready, connected, call, test, signOut, importCredential, setActive, rename, ackWelcome, setDefaultModel, status, _reset , webRejected, resetWeb };
