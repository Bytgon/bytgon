// /api/router-connect.js — 🐲 Bytgon · v190 · CONEXIÓN DE UN CLIC con api.bytgon.com (⭐ Bytgon API Router)
// =====================================================================
// OAuth 2.1 «authorization code + PKCE» entre este Bytgon y el router, sin copiar keys y sin secretos compartidos:
//   1. POST ?action=start     → el servidor crea state + code_verifier (data/router-connect.json, 10 min) y devuelve la URL del
//                               panel del router: /panel?sso=1&app=bytgon&return=<este Bytgon>/api/router-connect?action=callback&state=…&code_challenge=…
//   2. el usuario entra en api.bytgon.com (si no lo estaba) y ACEPTA «Conectar con <este Bytgon>»; el router vuelve con ?code=…&state=…
//   3. GET ?action=callback   → se canjea el código (sso_exchange con code_verifier): el router crea una key «Bytgon · <host>» para
//                               esa cuenta y la devuelve UNA vez; se guarda en el .env (BYTGON_ROUTER_API_KEY, principal) y la cuenta
//                               (correo, nombre, saldo, prefijo de la key) en data/router-connect.json → redirección a /admin.html#router-connected
//   · GET  ?action=status     → cuenta conectada + saldo vivo (GET /v1/me del router con la key, caché 60 s)
//   · POST ?action=disconnect → retira la key del .env (y la revoca en el router) y olvida la cuenta
//   · «Conectar otra cuenta» = start otra vez: la key anterior de SSO se sustituye por la nueva.
// Auth: start/status/disconnect = admin del panel; callback = solo con un state válido (una vez, 10 min).
export const config = { runtime: 'nodejs', maxDuration: 30 };
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import vault from '../lib/provider-keys.js';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const STORE = () => path.join(ROOT(), 'data', 'router-connect.json');
const LABEL = 'Bytgon API Router (cuenta conectada)';

export function routerOrigin() {
  const base = String(process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').trim();
  try { const u = new URL(base); return u.origin; } catch { return 'https://api.bytgon.com'; }
}
function readStore() { try { const j = JSON.parse(fs.readFileSync(STORE(), 'utf8')); return j && typeof j === 'object' ? { pending: {}, account: null, ...j } : { pending: {}, account: null }; } catch { return { pending: {}, account: null }; } }
function writeStore(s) { const f = STORE(); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(s, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); }
function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }

/** Origen público de ESTE Bytgon (para el return): BYTGON_PUBLIC_URL → instalacion.json → cabeceras del proxy → host. */
export function publicOrigin(req) {
  const env = String(process.env.BYTGON_PUBLIC_URL || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(env)) return env;
  try { const j = JSON.parse(fs.readFileSync(path.join(ROOT(), '.bytgon-sync', 'instalacion.json'), 'utf8')); for (const k of ['url_dominio', 'url_https', 'url']) { const u = String(j[k] || '').trim(); if (/^https:\/\//i.test(u)) return u.replace(/\/+$/, ''); } } catch {}
  const h = req.headers || {};
  const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
  if (!host) return '';
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const proto = local ? (String(h['x-forwarded-proto'] || 'http').split(',')[0].trim()) : 'https';   /* fuera de local, siempre https (el router solo acepta https) */
  return `${proto}://${host}`;
}
/** v253 · ¿admitirá el Router la vuelta de «conectar con un clic» a esta dirección? Misma regla que su api/router.js (ssoAppFor): por
 *  https, siempre; por http, solo desde el propio equipo (localhost, 127.0.0.1, [::1]). Si no, se dice cómo seguir y, si se conoce,
 *  la dirección https de esta instalación. No pregunta nada a nadie: solo mira la dirección. */
export function retornoPara(origen) {
  const o = String(origen || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s?#@]+$/i.test(o)) return { posible: false, motivo: 'sin-direccion', texto: 'No sé la dirección de este Bytgon (define BYTGON_PUBLIC_URL en el .env).' };
  if (/^https:\/\//i.test(o) || /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(o)) return { posible: true, via: 'directa', origen: o };
  let alt = '';
  try { const env = String(process.env.BYTGON_PUBLIC_URL || process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, ''); if (/^https:\/\/[^/\s]+$/i.test(env)) alt = env; } catch {}
  if (!alt) { try { const j = JSON.parse(fs.readFileSync(path.join(ROOT(), '.bytgon-sync', 'instalacion.json'), 'utf8')); for (const k of ['url_dominio', 'url_https']) { const u = String(j[k] || '').trim().replace(/\/+$/, ''); if (/^https:\/\/[^/\s]+$/i.test(u)) { alt = u; break; } } } catch {} }
  return { posible: false, motivo: 'http', origen: o, ...(alt ? { alternativa: alt } : {}),
    texto: 'Desde esta dirección (' + o + ') no se puede conectar con un clic: Bytgon API solo devuelve la conexión a una dirección https o a este mismo equipo (http://127.0.0.1). '
      + (alt ? 'Abre Bytgon por ' + alt + ' y vuelve a pulsar «Conectar», o crea' : 'Crea') + ' tu clave gratuita en ' + routerOrigin() + '/panel y pégala aquí.' };
}
async function routerPost(action, body, ms = 20000) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(`${routerOrigin()}/api/router?action=${encodeURIComponent(action)}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bytgon-source': 'bytgon-superagent' }, body: JSON.stringify(body), signal: ac.signal });
    const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch { j = { raw: text.slice(0, 300) }; }
    return { status: r.status, ok: r.ok, j };
  } finally { clearTimeout(t); }
}
let _meCache = { at: 0, key: '', me: null };
export async function routerMe(key, { maxAgeMs = 60000 } = {}) {
  if (!key) return null;
  if (_meCache.me && _meCache.key === key && Date.now() - _meCache.at < maxAgeMs) return _meCache.me;
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 10000);
  try {
    const r = await fetch(`${routerOrigin()}/v1/me`, { headers: { Authorization: 'Bearer ' + key, 'x-bytgon-source': 'bytgon-superagent' }, signal: ac.signal });
    const j = await r.json().catch(() => null);
    if (!r.ok) return { error: (j && j.error && (j.error.message || j.error)) || `HTTP ${r.status}`, status: r.status };
    _meCache = { at: Date.now(), key, me: j }; return j;
  } catch (e) { return { error: e.message }; } finally { clearTimeout(t); }
}
function cleanPending(s) { const now = Date.now(); for (const [k, v] of Object.entries(s.pending || {})) if (!v || v.exp < now) delete s.pending[k]; }
function json(res, status, body) { res.statusCode = status; res.setHeader('content-type', 'application/json; charset=utf-8'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(body)); }
function redirect(res, to) { res.statusCode = 302; res.setHeader('Location', to); res.setHeader('cache-control', 'no-store'); res.end(); }
async function readBody(req) { if (req.body && typeof req.body === 'object') return req.body; return await new Promise((resolve) => { let s = ''; req.on('data', (c) => { s += c; }); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } }); req.on('error', () => resolve({})); }); }

export function ssoKeyEntry() { return vault.list('bytgon_router').find((k) => k.sso) || null; }
export function connectedAccount() { const s = readStore(); const k = ssoKeyEntry(); if (!s.account || !k) return null; return { ...s.account, key_prefix: k.prefix, key_id: k.id }; }

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Cron-Secret');
  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || '';

  /* ---- callback del router (navegador, sin cabecera de auth): solo state válido ---- */
  if (action === 'callback') {
    const code = String(url.searchParams.get('code') || ''); const state = String(url.searchParams.get('state') || '');
    const s = readStore(); cleanPending(s);
    const p = s.pending[state];
    const back = (hash) => redirect(res, '/admin.html#' + hash);
    if (!p) { writeStore(s); return back('router-error=' + encodeURIComponent('La conexión caducó o el enlace no es válido: vuelve a pulsar «Conectar».')); }
    delete s.pending[state]; writeStore(s);
    const err = String(url.searchParams.get('error') || '');
    if (err) return back('router-error=' + encodeURIComponent(err.slice(0, 200)));
    if (!code) return back('router-error=' + encodeURIComponent('El router no devolvió ningún código.'));
    let x;
    try { x = await routerPost('sso_exchange', { code, code_verifier: p.verifier, need_key: true, app_origin: p.origin, ip: String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() }); }
    catch (e) { return back('router-error=' + encodeURIComponent('No se pudo hablar con el router: ' + e.message)); }
    if (!x.ok || !x.j || !x.j.ok) return back('router-error=' + encodeURIComponent((x.j && (x.j.error || x.j.raw)) || `HTTP ${x.status}`));
    const u = x.j.user || {}; const key = x.j.key || null;
    if (!key || !key.key) return back('router-error=' + encodeURIComponent('El router no entregó ninguna key para esta app.'));
    try { vault.add('bytgon_router', key.key, { label: LABEL, by: 'router-sso', sso: true, account: u.email || '', primary: true, replace_sso: true }); }
    catch (e) { return back('router-error=' + encodeURIComponent('No se pudo guardar la key: ' + e.message)); }
    const s2 = readStore();
    s2.account = { id: u.id || null, email: u.email || '', name: u.name || '', connected_at: new Date().toISOString(), balance: x.j.balance ?? u.balance ?? null, currency: x.j.currency || null, panel: x.j.panel || (routerOrigin() + '/panel'), key_name: key.name || null, router: routerOrigin() };
    writeStore(s2); _meCache = { at: 0, key: '', me: null };
    return back('router-connected=' + encodeURIComponent(u.email || 'ok'));
  }

  /* ---- resto: admin del panel o cron ---- */
  const cronSecret = process.env.CRON_SECRET || ''; const gotCron = req.headers['x-cron-secret'] || '';
  let email = 'cron@system';
  if (!(cronSecret && gotCron && gotCron === cronSecret)) {
    try { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email; } catch (e) { return json(res, 401, { ok: false, error: e.message }); }
  }
  try {
    if (action === 'status') {
      const acc = connectedAccount(); const keys = vault.list('bytgon_router');
      let live = null;
      if (acc && url.searchParams.get('live') !== '0') { const k = vault.keysOf('bytgon_router').find((x) => vault.idOf(x) === acc.key_id); live = await routerMe(k, { maxAgeMs: url.searchParams.get('fresh') ? 0 : 60000 }); }
      return json(res, 200, { ok: true, router: routerOrigin(), panel: routerOrigin() + '/panel', connected: !!acc, account: acc, live: live && !live.error ? { balance: live.balance, remaining: live.remaining, balance_fmt: live.balance_fmt, currency: live.currency, status: live.status, email: live.user && live.user.email, name: live.user && live.user.name, key: live.key ? { name: live.key.name, prefix: live.key.prefix, monthly_limit: live.key.monthly_limit ?? null } : null } : null, live_error: live && live.error ? live.error : null, manual_keys: keys.filter((k) => !k.sso).length, origin: publicOrigin(req) });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' });
    const b = await readBody(req);
    if (action === 'start') {
      const origin = String(b.origin || '').trim() || publicOrigin(req);
      if (!/^https?:\/\/[^/\s]+$/i.test(origin)) return json(res, 400, { ok: false, error: 'No sé la dirección pública de este Bytgon (define BYTGON_PUBLIC_URL en el .env).' });
      /* v253 · el Router solo admite la vuelta por https o a este mismo equipo: se dice AQUÍ, antes de mandar a nadie a entrar y aceptar para nada */
      { const _rt = retornoPara(origin); if (!_rt.posible) return json(res, 400, { ok: false, code: 'origen', error: _rt.texto, ...(_rt.alternativa ? { alternativa: _rt.alternativa } : {}) }); }
      const s = readStore(); cleanPending(s);
      const state = b64url(crypto.randomBytes(24)); const verifier = b64url(crypto.randomBytes(48));
      const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
      s.pending[state] = { verifier, origin, exp: Date.now() + 10 * 60 * 1000, by: email, created_at: new Date().toISOString() };
      writeStore(s);
      const ret = origin + '/api/router-connect?action=callback';
      const authorize = `${routerOrigin()}/panel?sso=1&app=bytgon&return=${encodeURIComponent(ret)}&state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`;
      return json(res, 200, { ok: true, url: authorize, state, expires_in: 600, return: ret });
    }
    if (action === 'disconnect') {
      const acc = connectedAccount(); const entry = ssoKeyEntry();
      let revoked = null;
      if (entry) {
        const plain = vault.keysOf('bytgon_router').find((x) => vault.idOf(x) === entry.id);
        if (plain && b.revoke !== false) { try { const r = await routerPost('sso_revoke', { key: plain }, 8000); revoked = !!(r.ok && r.j && r.j.ok); } catch { revoked = false; } }
        try { vault.remove('bytgon_router', entry.id); } catch {}
      }
      const s = readStore(); s.account = null; writeStore(s); _meCache = { at: 0, key: '', me: null };
      return json(res, 200, { ok: true, was: acc ? acc.email : null, revoked, manual_keys: vault.list('bytgon_router').length });
    }
    return json(res, 400, { ok: false, error: 'Unknown action: ' + action });
  } catch (e) { return json(res, e.status || 500, { ok: false, error: e.message }); }
}
