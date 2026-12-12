// lib/rs-oauth.js — 🐲 Bytgon · v213 · REDES 2 · conectar una red (ventana de autorización, datos pegados, renovación)
// =====================================================================
//   begin(network, {way?, client_id?, client_secret?, opts?}, req) → guarda la app si viene escrita y devuelve la dirección de la ventana
//                                                         (un «pase» de un solo uso: la ventana no puede llevar la sesión del dueño)
//   startUrl(ticket)                                    → la dirección del proveedor a la que se redirige
//   finish(req.query)                                   → el retorno: cambia el código por tokens, averigua la cuenta y la guarda
//   connectToken(network, campos, way?)                 → vías «de pegar» (Telegram, Discord, Bluesky, Mastodon, token de Instagram o de
//                                                         LinkedIn): comprueba el dato contra la red y guarda la cuenta
//   v213 · vías «instaladas» (YouTube con el proyecto de Google del usuario, sin dominio ni dirección de retorno):
//     begin(...) devuelve { mode:'device', user_code, verification_url } si el cliente es «TVs y dispositivos de entrada limitada»,
//                o { mode:'loopback', url, paste } si es «App de escritorio» (Google vuelve a http://127.0.0.1 y se pega esa dirección)
//     devicePoll(network)   → ¿ya ha escrito el código en google.com/device?      pasteReturn(texto) → la dirección pegada
//   fresh(network)                                      → la cuenta con el token al día (lo renueva si la red lo permite)
//   keepAlive()                                         → alarga los tokens de 60 días de Instagram y Threads aunque no se publique
// Cada red tiene sus rarezas; están todas aquí, juntas y comentadas. Nada de esto se ha podido probar contra cuentas reales desde el
// banco: se prueba contra simuladores escritos con la documentación oficial (scripts/rs-sim.mjs).
// =====================================================================
import crypto from 'node:crypto';
import store from './rs-store.js';
import { NETWORKS, getNetwork, GRAPH, wayOf, oauthWay } from './rs-networks.js';
import { http, why, fail, redirectUri, svc } from './rs-core.js';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const now = () => Date.now();
const DAY = 86400e3;
const expAt = (sec) => (Number(sec) > 0 ? now() + Number(sec) * 1000 : null);
const G = 'https://graph.facebook.com/' + GRAPH;
const IG = 'https://graph.instagram.com';
const TH = 'https://graph.threads.com';
const igAccount = (id, u) => ({ id, name: u.name || u.username || 'Instagram', handle: u.username ? '@' + u.username : null, url: u.username ? 'https://www.instagram.com/' + u.username + '/' : null, type: u.account_type || null });

/* ───────── 1 · empezar ───────── */
export function begin(network, { way, client_id, client_secret, opts, paste } = {}, req) {
  const n = getNetwork(network); const w = way ? wayOf(n, way) : oauthWay(n);
  if (!w || w.kind !== 'oauth') throw fail(n.label + ' no usa ventana de autorización: rellena sus datos y pulsa Conectar.');
  if (client_id || client_secret) {
    if (!String(client_id || '').trim() || !String(client_secret || '').trim()) throw fail('Faltan datos de la app.', { hint: 'Rellena los dos campos (' + w.app_fields.id + ' y ' + w.app_fields.secret + ').' });
    store.setApp(w.family, { client_id, client_secret });
  }
  const app = store.appOf(w.family);
  if (!app) throw fail('Aún no has puesto los datos de la app de ' + n.label + '.', { hint: 'Pega ' + w.app_fields.id + ' y ' + w.app_fields.secret + ' y pulsa Conectar.', code: 'no_app' });
  if (w.flow === 'installed') return beginInstalled(n, w, app, req, paste === true);          /* sin dominio ni dirección de retorno (devuelve una promesa) */
  const ru = redirectUri(req);
  if (/^http:\/\//.test(ru) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(ru)) throw fail('Esta instalación se está abriendo sin https (' + ru.split('/api/')[0] + ').', { hint: 'Las redes sociales solo aceptan volver a una dirección https (o a localhost). Abre el panel por su dirección https' + (n.ways.some((x) => x.kind === 'paste') ? ', o usa la vía «Pegar un token», que no necesita dirección de retorno.' : '.') });
  const want = new Set(Array.isArray(opts) ? opts.map(String) : []);
  const scopes = [...w.scopes, ...(w.optional || []).filter((o) => want.has(o.key)).map((o) => o.scope)];
  const extra = { redirect_uri: ru, way: w.id, scopes };
  if (w.pkce) extra.verifier = b64u(crypto.randomBytes(48));
  const state = store.newPending(n.id, extra);
  return { ok: true, url: '/api/social?go=' + encodeURIComponent(state), redirect_uri: ru };
}

/* v213 · conectar con un cliente de Google «instalado». Dos tipos de cliente sirven y se distinguen preguntando a Google:
     · «TVs y dispositivos de entrada limitada» → Google da un código corto; el usuario lo escribe en google.com/device y aquí se pregunta
       hasta que acepta. No hay ninguna dirección que registrar ni que copiar.
     · «App de escritorio» → Google devuelve el permiso a una dirección del PROPIO equipo (http://127.0.0.1…), que no hay que dar de alta.
       Si Bytgon se abre en ese mismo equipo (localhost), la vuelta llega sola; si es un servidor, esa página no carga y el usuario pega
       su dirección (lleva dentro el código).
   Fuentes (19-nov-2026): developers.google.com/identity/protocols/oauth2/limited-input-device (ámbitos permitidos: youtube y
   youtube.readonly) y …/oauth2/native-app (dirección de bucle local; PKCE). */
export const LOOPBACK = 'http://127.0.0.1:53682';
async function beginInstalled(n, w, app, req, forcePaste) {
  const d = await http(w.device_url, { method: 'POST', form: { client_id: app.client_id, scope: (w.device_scopes || w.scopes).join(' ') } }).catch(() => null);
  if (d && d.ok && d.json && d.json.device_code && d.json.user_code) {
    const interval = Math.min(30, Math.max(3, Number(d.json.interval) || 5)); const ttl = Math.min(1800, Math.max(60, Number(d.json.expires_in) || 1800));
    store.newPending(n.id, { way: w.id, mode: 'device', device_code: String(d.json.device_code), interval, expires_at: now() + ttl * 1000 });
    return { ok: true, mode: 'device', network: n.id, user_code: String(d.json.user_code), verification_url: String(d.json.verification_url || 'https://www.google.com/device'), interval, expires_in: ttl };
  }
  const host = req && req.headers ? String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() : '';
  const local = !forcePaste && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);   /* `paste`: la salida si la vuelta automática no llega (se pega la dirección) */
  const ru = local ? 'http://' + host + '/api/social-oauth-callback' : LOOPBACK;
  const state = store.newPending(n.id, { way: w.id, mode: 'loopback', redirect_uri: ru, scopes: w.scopes, verifier: b64u(crypto.randomBytes(48)) });
  return { ok: true, mode: 'loopback', network: n.id, url: '/api/social?go=' + encodeURIComponent(state), redirect_uri: ru, paste: !local };
}
/** La dirección que el usuario pega (la de la página que no carga tras aceptar en Google): lleva `state` y `code`. */
export async function pasteReturn(text) {
  const raw = String(text || '').trim(); let q = {};
  try { q = Object.fromEntries(new URL(raw).searchParams); } catch { try { q = Object.fromEntries(new URLSearchParams(raw.replace(/^[^?]*\?/, ''))); } catch { q = {}; } }
  if (!q.state || !(q.code || q.error)) throw fail('Esa no es la dirección que hace falta.', { hint: 'Copia ENTERA la dirección de la página que no carga tras aceptar en Google: empieza por http://127.0.0.1 y lleva dentro «code=».' });
  return finish(q);
}
/** ¿Ya ha escrito el código en google.com/device? (el panel pregunta cada pocos segundos) */
export async function devicePoll(network) {
  const n = getNetwork(network); const p = store.findPending(n.id, (v) => v.mode === 'device' && !!v.device_code);
  if (!p) { const acc = store.accountOf(n.id); return acc ? { ok: true, connected: true, network: n.id, label: n.label, account: acc.account || null } : { ok: true, connected: false, network: n.id, status: 'NONE' }; }
  const w = wayOf(n, p.way); const app = store.appOf(w.family);
  const stop = (msg, hint) => { store.takePending(p.state); return fail(msg, { hint, code: 'connect_failed' }); };
  if (!app) throw stop('Faltan los datos de la app de ' + n.label + '.', 'Pégalos y pulsa Conectar otra vez.');
  if (now() > (Number(p.expires_at) || 0)) throw stop('El código ha caducado.', 'Pulsa Conectar otra vez para que Google te dé otro.');
  const r = await http(w.token_url, { method: 'POST', form: { client_id: app.client_id, client_secret: app.client_secret, device_code: p.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' } });
  const err = r.json && typeof r.json.error === 'string' ? r.json.error : '';
  if (r.ok && r.json && r.json.access_token) {
    try { const acc = await youtubeAccount(r.json); store.setAccount(n.id, { ...acc, way: w.id, client: 'tv', connected_at: new Date().toISOString() }); store.takePending(p.state); return { ok: true, connected: true, network: n.id, label: n.label, account: acc.account || null }; }
    catch (e) { store.takePending(p.state); if (e && !e.code) e.code = 'connect_failed'; throw e; }
  }
  if (err === 'authorization_pending' || r.status === 428) return { ok: true, connected: false, network: n.id, status: 'WAITING' };
  if (err === 'slow_down') return { ok: true, connected: false, network: n.id, status: 'WAITING', slow: true };
  if (err === 'access_denied') throw stop('Google no ha dado el permiso: o se ha rechazado en su pantalla, o tu cuenta no está entre los usuarios de prueba del proyecto.', 'Si el proyecto está en «Pruebas», añade tu cuenta en Público → Usuarios de prueba (o publica la app) y pulsa Conectar otra vez.');
  if (err === 'expired_token' || err === 'invalid_grant') throw stop('El código ha caducado o ya se usó.', 'Pulsa Conectar otra vez.');
  throw stop('Google no ha aceptado la conexión: ' + why(r) + '.', /secret|client/i.test(err + ' ' + why(r)) ? 'Revisa el secreto de cliente (tiene que ser el de ese mismo ID de cliente) y pulsa Conectar otra vez.' : 'Pulsa Conectar otra vez.');
}

/* ───────── 2 · la dirección del proveedor ───────── */
export function startUrl(ticket) {
  const p = store.peekPending(ticket);
  if (!p) throw fail('Este enlace de conexión ha caducado.', { hint: 'Vuelve al panel y pulsa Conectar otra vez.', status: 410 });
  const n = getNetwork(p.network); const w = wayOf(n, p.way || (oauthWay(n) || {}).id); const app = store.appOf(w.family);
  if (!app) throw fail('Faltan los datos de la app de ' + n.label + '.', { code: 'no_app' });
  const q = new URLSearchParams();
  q.set(w.client_id_param || 'client_id', app.client_id);
  q.set('redirect_uri', p.redirect_uri);
  q.set('response_type', 'code');
  q.set('scope', (Array.isArray(p.scopes) && p.scopes.length ? p.scopes : w.scopes).join(w.scope_sep || ' '));
  q.set('state', ticket);
  for (const [k, v] of Object.entries(w.extra_auth_params || {})) q.set(k, v);
  if (w.pkce && p.verifier) { q.set('code_challenge', b64u(crypto.createHash('sha256').update(p.verifier).digest())); q.set('code_challenge_method', 'S256'); }
  return svc(w.auth_url + '?' + q.toString());   /* svc() solo cambia algo en los bancos (simulador) */
}

/* ───────── 3 · el retorno ───────── */
function tokenFail(n, r) { return fail(n.label + ' no ha aceptado la autorización: ' + why(r) + '.', { hint: /redirect/i.test(why(r)) ? 'La dirección de retorno de la app no coincide: cópiala del panel y pégala EXACTAMENTE en la app.' : (/secret|client/i.test(why(r)) ? 'Revisa el identificador y el secreto de la app.' : '') }); }
/* Meta: código → token de usuario → token largo (~60 días). Los tokens de PÁGINA que salen de uno largo no caducan. */
async function metaUserToken(n, w, app, code, p) {
  const r = await http(w.token_url + '?' + new URLSearchParams({ client_id: app.client_id, client_secret: app.client_secret, redirect_uri: p.redirect_uri, code }));
  if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
  let user = r.json.access_token, exp = expAt(r.json.expires_in);
  const l = await http(G + '/oauth/access_token?' + new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: app.client_id, client_secret: app.client_secret, fb_exchange_token: user }));
  if (l.ok && l.json && l.json.access_token) { user = l.json.access_token; exp = expAt(l.json.expires_in) || (now() + 60 * DAY); }
  return { user, exp };
}

const EXCHANGE = {
  async youtube(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', form: { code, client_id: app.client_id, client_secret: app.client_secret, redirect_uri: p.redirect_uri, grant_type: 'authorization_code', ...(p.verifier ? { code_verifier: p.verifier } : {}) } });
    if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
    return { ...(await youtubeAccount(r.json)), ...(p.mode === 'loopback' ? { client: 'desktop' } : {}) };
  },
  async facebook(n, w, app, code, p) {
    const { user, exp } = await metaUserToken(n, w, app, code, p);
    const pg = await http(G + '/me/accounts?' + new URLSearchParams({ fields: 'id,name,access_token,category', limit: '100', access_token: user }));
    const pages = (pg.json && Array.isArray(pg.json.data) ? pg.json.data : []).filter((x) => x && x.id && x.access_token);
    if (!pages.length) throw fail('Facebook no ha devuelto ninguna página.', { hint: 'En la ventana de Facebook tienes que marcar la página en la que quieres publicar (y ser su administrador). Pulsa Conectar otra vez y elige «Editar acceso».' });
    const prev = store.getAccount('facebook'); const keep = prev && pages.find((x) => x.id === prev.page_id); const sel = keep || pages[0];
    const me = await http(G + '/me?' + new URLSearchParams({ fields: 'id,name', access_token: user }));
    return { access_token: user, expires_at: exp, pages: pages.map((x) => ({ id: x.id, name: x.name, category: x.category || null, token: x.access_token })), page_id: sel.id, page_token: sel.access_token, account: { id: sel.id, name: sel.name, url: 'https://www.facebook.com/' + sel.id }, user: me.json && me.json.id ? { id: me.json.id, name: me.json.name } : null };
  },
  /* Instagram con su propio inicio de sesión (sin página de Facebook) */
  async instagram(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', form: { client_id: app.client_id, client_secret: app.client_secret, grant_type: 'authorization_code', redirect_uri: p.redirect_uri, code: String(code).replace(/#_$/, '') } });
    const first = r.json && (Array.isArray(r.json.data) ? r.json.data[0] : r.json);
    if (!r.ok || !first || !first.access_token) throw tokenFail(n, r);
    let tok = first.access_token, exp = now() + 3600e3;
    const l = await http(IG + '/access_token?' + new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: app.client_secret, access_token: tok }));
    if (l.ok && l.json && l.json.access_token) { tok = l.json.access_token; exp = expAt(l.json.expires_in) || (now() + 60 * DAY); }
    const me = await http(IG + '/' + GRAPH + '/me?' + new URLSearchParams({ fields: 'user_id,username,name,account_type', access_token: tok }));
    const u = me.json || {}; const id = String(u.user_id || u.id || first.user_id || '');
    if (!id) throw fail('Instagram no ha dicho qué cuenta es: ' + why(me) + '.', { hint: 'La cuenta tiene que ser profesional (creador o empresa).' });
    return { flow: 'instagram', access_token: tok, expires_at: exp, refreshed_at: now(), ig_id: id, account: igAccount(id, u) };
  },
  /* Instagram por la página de Facebook (la vía de antes: misma app de Meta que Facebook) */
  async instagram_fb(n, w, app, code, p) {
    const { user, exp } = await metaUserToken(n, w, app, code, p);
    const pg = await http(G + '/me/accounts?' + new URLSearchParams({ fields: 'id,name,access_token,instagram_business_account{id,username,name}', limit: '100', access_token: user }));
    const list = (pg.json && Array.isArray(pg.json.data) ? pg.json.data : []).filter((x) => x && x.access_token && x.instagram_business_account && x.instagram_business_account.id)
      .map((x) => ({ ig_id: String(x.instagram_business_account.id), username: x.instagram_business_account.username || null, name: x.instagram_business_account.name || null, page_id: x.id, page_name: x.name, token: x.access_token }));
    if (!list.length) throw fail('Ninguna de las páginas de Facebook que has marcado tiene una cuenta de Instagram profesional enlazada.', { hint: 'Enlaza tu Instagram a la página (en la página: Configuración → Cuentas vinculadas), o usa la vía «Pegar un token», que no necesita página de Facebook.' });
    const prev = store.getAccount('instagram'); const sel = (prev && list.find((x) => x.ig_id === prev.ig_id)) || list[0];
    return { flow: 'facebook', access_token: user, expires_at: exp, accounts: list, ig_id: sel.ig_id, page_id: sel.page_id, page_token: sel.token, account: igAccount(sel.ig_id, sel) };
  },
  async threads(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', form: { client_id: app.client_id, client_secret: app.client_secret, grant_type: 'authorization_code', redirect_uri: p.redirect_uri, code: String(code).replace(/#_$/, '') } });
    if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
    let tok = r.json.access_token, exp = now() + 3600e3; const uid = String(r.json.user_id || '');
    const l = await http(TH + '/access_token?' + new URLSearchParams({ grant_type: 'th_exchange_token', client_secret: app.client_secret, access_token: tok }));
    if (l.ok && l.json && l.json.access_token) { tok = l.json.access_token; exp = expAt(l.json.expires_in) || (now() + 60 * DAY); }
    const me = await http(TH + '/v1.0/me?' + new URLSearchParams({ fields: 'id,username,name', access_token: tok }));
    const u = me.json || {}; const id = String(u.id || uid || '');
    if (!id) throw fail('Threads no ha dicho qué cuenta es: ' + why(me) + '.', { hint: 'Añade tu cuenta como «Evaluador de Threads» en los roles de la app y acepta la invitación en Threads.' });
    return { access_token: tok, expires_at: exp, refreshed_at: now(), user_id: id, account: { id, name: u.name || u.username || 'Threads', handle: u.username ? '@' + u.username : null, url: u.username ? 'https://www.threads.com/@' + u.username : null } };
  },
  async tiktok(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', headers: { 'Cache-Control': 'no-cache' }, form: { client_key: app.client_id, client_secret: app.client_secret, code, grant_type: 'authorization_code', redirect_uri: p.redirect_uri } });
    if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
    /* la duración la dice TikTok en cada respuesta (su documentación da 2 h / 180 días y sus ejemplos 24 h / 365): no se supone */
    const t = r.json; const acc = { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_at: expAt(t.expires_in), refresh_expires_at: expAt(t.refresh_expires_in), open_id: t.open_id || null, scopes: String(t.scope || (p.scopes || []).join(',')) };
    const me = await http('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url', { headers: { Authorization: 'Bearer ' + acc.access_token } });
    const u = (me.json && me.json.data && me.json.data.user) || {};
    acc.account = { id: u.open_id || acc.open_id || 'tiktok', name: u.display_name || 'TikTok', handle: null, url: null };
    return acc;
  },
  async linkedin(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', form: { grant_type: 'authorization_code', code, redirect_uri: p.redirect_uri, client_id: app.client_id, client_secret: app.client_secret } });
    if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
    const t = r.json; const acc = { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_at: expAt(t.expires_in) || (now() + 60 * DAY) };
    return { ...acc, ...(await linkedinProfile(acc.access_token)) };
  },
  async x(n, w, app, code, p) {
    const r = await http(w.token_url, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(app.client_id + ':' + app.client_secret).toString('base64') }, form: { code, grant_type: 'authorization_code', redirect_uri: p.redirect_uri, code_verifier: p.verifier || '', client_id: app.client_id } });
    if (!r.ok || !r.json || !r.json.access_token) throw tokenFail(n, r);
    const t = r.json; const acc = { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_at: expAt(t.expires_in), scopes: String(t.scope || '') };
    const me = await http('https://api.x.com/2/users/me', { headers: { Authorization: 'Bearer ' + acc.access_token } });
    const u = (me.json && me.json.data) || {};
    acc.account = { id: u.id || 'x', name: u.name || u.username || 'X', handle: u.username ? '@' + u.username : null, url: u.username ? 'https://x.com/' + u.username : null };
    return acc;
  },
};
/** De la respuesta de tokens de Google a la cuenta: guarda el token de renovación (Google solo lo da la primera vez) y averigua el canal. */
async function youtubeAccount(t) {
  const acc = { access_token: t.access_token, refresh_token: t.refresh_token || null, expires_at: expAt(t.expires_in), scopes: String(t.scope || '') };
  const prev = store.getAccount('youtube'); if (!acc.refresh_token && prev && prev.refresh_token && !prev.broker) acc.refresh_token = prev.refresh_token;
  const c = await http('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: 'Bearer ' + acc.access_token } });
  const ch = c.json && Array.isArray(c.json.items) && c.json.items[0];
  if (!ch) throw fail(c.status === 403 ? 'Google no deja usar la API de YouTube con ese proyecto: ' + why(c) + '.' : 'Esa cuenta de Google no tiene ningún canal de YouTube.', { hint: c.status === 403 ? 'Activa «YouTube Data API v3» en el proyecto de Google Cloud y pulsa Conectar otra vez.' : 'Entra en YouTube con esa cuenta y crea el canal, o elige otra cuenta en la ventana de Google.' });
  acc.account = { id: ch.id, name: (ch.snippet && ch.snippet.title) || 'Canal', handle: (ch.snippet && ch.snippet.customUrl) || null, url: 'https://www.youtube.com/channel/' + ch.id };
  return acc;
}
async function linkedinProfile(tok) {
  const me = await http('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: 'Bearer ' + tok } });
  const u = me.json || {}; if (!me.ok || !u.sub) throw fail('LinkedIn no ha dicho qué perfil es: ' + why(me) + '.', { hint: 'La app de LinkedIn tiene que tener el producto «Sign In with LinkedIn using OpenID Connect», y el token los permisos openid, profile y w_member_social.' });
  return { author: 'urn:li:person:' + u.sub, account: { id: u.sub, name: u.name || [u.given_name, u.family_name].filter(Boolean).join(' ') || 'LinkedIn', handle: null, url: null } };
}

/** El retorno del proveedor. Devuelve { ok, network, account } o lanza un error legible. */
export async function finish(query = {}) {
  const state = String(query.state || ''); const code = String(query.code || '');
  if (query.error || query.error_code) { const p0 = state ? store.takePending(state) : null; const lab = p0 && NETWORKS[p0.network] ? NETWORKS[p0.network].label : 'La red'; const reason = String(query.error_description || query.error_message || query.error_reason || query.error || '').replace(/\+/g, ' ').slice(0, 200); throw Object.assign(fail(/denied|cancel/i.test(reason + query.error) ? 'Has cancelado la autorización.' : lab + ' ha rechazado la conexión: ' + reason + '.', { hint: /scope/i.test(reason + query.error) ? 'A la app le falta alguno de los permisos que se piden: añádelos en la consola de la red (están en la guía) y pulsa Conectar otra vez.' : '' }), { network: p0 && p0.network }); }
  if (!state || !code) throw fail('La red no ha devuelto el código de autorización.', { hint: 'Vuelve al panel y pulsa Conectar otra vez.' });
  const p = store.takePending(state);
  if (!p) throw fail('Esta autorización ha caducado o ya se usó.', { hint: 'Vuelve al panel y pulsa Conectar otra vez.' });
  const n = getNetwork(p.network); const w = wayOf(n, p.way || (oauthWay(n) || {}).id); const app = store.appOf(w.family);
  if (!app) throw Object.assign(fail('Faltan los datos de la app de ' + n.label + '.'), { network: n.id });
  try {
    const acc = await EXCHANGE[w.exchange](n, w, app, code, p);
    store.setAccount(n.id, { ...acc, way: w.id, connected_at: new Date().toISOString() });
    return { ok: true, network: n.id, label: n.label, account: acc.account || null };
  } catch (e) { e.network = n.id; throw e; }
}

/* ───────── vías «de pegar» ───────── */
const cleanTok = (v) => String(v || '').trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
const PASTE = {
  async telegram(f) {
    const tok = String(f.bot_token || '').trim(); let chat = String(f.chat || '').trim();
    if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(tok)) throw fail('Ese token de bot no tiene la forma correcta.', { hint: 'Es algo como 123456789:AAH… y te lo da @BotFather.' });
    if (!chat) throw fail('Falta el canal o grupo.', { hint: 'Escribe el @nombre de tu canal.' });
    const m = /(?:t\.me\/|^@?)([A-Za-z][A-Za-z0-9_]{3,})$/.exec(chat); if (m && !/^-?\d+$/.test(chat)) chat = '@' + m[1];
    const me = await http('https://api.telegram.org/bot' + tok + '/getMe');
    if (!me.ok || !me.json || !me.json.ok) throw fail('Telegram no reconoce ese token de bot.', { hint: 'Cópialo otra vez de @BotFather (/mybots → API Token).' });
    const bot = me.json.result || {};
    const c = await http('https://api.telegram.org/bot' + tok + '/getChat?' + new URLSearchParams({ chat_id: chat }));
    if (!c.ok || !c.json || !c.json.ok) throw fail('El bot no encuentra «' + chat + '».', { hint: 'Añade el bot @' + (bot.username || 'tu_bot') + ' como administrador del canal y comprueba el nombre.' });
    const ch = c.json.result || {};
    if (ch.type === 'channel' || ch.type === 'supergroup') { const mem = await http('https://api.telegram.org/bot' + tok + '/getChatMember?' + new URLSearchParams({ chat_id: chat, user_id: String(bot.id) })); const st = mem.json && mem.json.result && mem.json.result.status; if (mem.ok && st && !/^(administrator|creator)$/.test(st)) throw fail('El bot está en «' + (ch.title || chat) + '» pero no es administrador.', { hint: 'En el canal: Administradores → Añadir administrador → @' + (bot.username || 'tu_bot') + ', con permiso de publicar.' }); }
    return { bot_token: tok, chat: ch.id != null ? String(ch.id) : chat, chat_username: ch.username || (chat.startsWith('@') ? chat.slice(1) : null), bot_username: bot.username || null, account: { id: String(ch.id != null ? ch.id : chat), name: ch.title || chat, handle: ch.username ? '@' + ch.username : null, url: ch.username ? 'https://t.me/' + ch.username : null } };
  },
  async discord(f) {
    const url = String(f.webhook_url || '').trim();
    let u; try { u = new URL(url); } catch { throw fail('Eso no es una dirección de webhook.', { hint: 'Tiene que empezar por https://discord.com/api/webhooks/…' }); }
    if (!/^(discord\.com|discordapp\.com|canary\.discord\.com|ptb\.discord\.com)$/.test(u.hostname) || !/^\/api\/(v\d+\/)?webhooks\/\d+\/[\w-]+/.test(u.pathname)) throw fail('Eso no es una dirección de webhook de Discord.', { hint: 'Cópiala desde Ajustes del canal → Integraciones → Webhooks.' });
    const clean = 'https://discord.com' + u.pathname.replace(/\/(slack|github)$/, '');
    const r = await http(clean);
    if (!r.ok || !r.json || !r.json.id) throw fail('Discord no reconoce ese webhook (puede que lo hayan borrado).', { hint: 'Crea uno nuevo y copia su URL.' });
    return { webhook_url: clean, guild_id: r.json.guild_id || null, channel_id: r.json.channel_id || null, account: { id: String(r.json.id), name: r.json.name || 'Webhook', handle: null, url: r.json.guild_id && r.json.channel_id ? 'https://discord.com/channels/' + r.json.guild_id + '/' + r.json.channel_id : null } };
  },
  async bluesky(f) {
    const handle = String(f.handle || '').trim().replace(/^@/, '').toLowerCase(); const pw = String(f.app_password || '').trim();
    if (!handle || !pw) throw fail('Faltan el usuario y la contraseña de aplicación.');
    const id = handle.includes('.') || handle.startsWith('did:') ? handle : handle + '.bsky.social';
    const s = await blueskySession({ handle: id, app_password: pw, pds: String(f.pds || '').trim() || null });
    return { handle: s.handle || id, did: s.did, app_password: pw, pds: s.pds, account: { id: s.did, name: s.handle || id, handle: '@' + (s.handle || id), url: 'https://bsky.app/profile/' + (s.handle || id) } };
  },
  async mastodon(f) {
    let inst = String(f.instance || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase(); const tok = String(f.access_token || '').trim();
    if (!inst || !/^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(inst)) throw fail('Esa dirección de servidor no parece válida.', { hint: 'Por ejemplo: mastodon.social' });
    if (!tok) throw fail('Falta el token de acceso.');
    const r = await http('https://' + inst + '/api/v1/accounts/verify_credentials', { headers: { Authorization: 'Bearer ' + tok } });
    if (!r.ok || !r.json || !r.json.id) throw fail('El servidor ' + inst + ' no acepta ese token' + (r.status === 401 ? '.' : ' (' + why(r) + ').'), { hint: 'Copia «Tu token de acceso» de Preferencias → Desarrollo → tu aplicación.' });
    return { instance: inst, access_token: tok, account: { id: String(r.json.id), name: r.json.display_name || r.json.acct, handle: '@' + r.json.acct + '@' + inst.replace(/:\d+$/, ''), url: r.json.url || null } };
  },
  /* Instagram: el token de 60 días que da «Generar token» en el panel de Meta. No hace falta app ni secreto para renovarlo. */
  async instagram_token(f) {
    const tok = cleanTok(f.access_token);
    if (tok.length < 40) throw fail('Ese token está incompleto.', { hint: 'Copia entero el token que da «Generar token» en el panel de Meta.' });
    const me = await http(IG + '/' + GRAPH + '/me?' + new URLSearchParams({ fields: 'user_id,username,name,account_type', access_token: tok }));
    const u = me.json || {}; const id = String(u.user_id || u.id || '');
    if (!me.ok || !id) throw fail('Instagram no acepta ese token: ' + why(me) + '.', { hint: 'Tiene que ser el de «Configuración de la API con inicio de sesión de Instagram» → Generar token (no vale el de la app de Meta ni uno de Facebook).' });
    /* no se sabe cuándo se generó: se da por bueno 60 días y se alarga en cuanto Instagram lo permite (a las 24 h), que es cuando dice la fecha real */
    return { flow: 'instagram', pasted: true, token_at: now(), access_token: tok, expires_at: now() + 60 * DAY, ig_id: id, account: igAccount(id, u) };
  },
  /* LinkedIn: el token del «Token Generator» de su portal (60 días, sin renovación) */
  async linkedin_token(f) {
    const tok = cleanTok(f.access_token);
    if (tok.length < 40) throw fail('Ese token está incompleto.', { hint: 'Copia entero el token del generador de LinkedIn.' });
    return { pasted: true, token_at: now(), access_token: tok, refresh_token: null, expires_at: now() + 59 * DAY, ...(await linkedinProfile(tok)) };
  },
};
/** Sesión de Bluesky a partir de la contraseña de aplicación → { accessJwt, did, handle, pds } */
export async function blueskySession(acc) {
  const entry = acc.pds || 'https://bsky.social';
  const r = await http(entry + '/xrpc/com.atproto.server.createSession', { method: 'POST', json: { identifier: acc.handle, password: acc.app_password } });
  if (!r.ok || !r.json || !r.json.accessJwt) throw fail('Bluesky no acepta ese usuario o esa contraseña de aplicación' + (r.json && r.json.message ? ' (' + String(r.json.message).slice(0, 120) + ')' : '') + '.', { hint: 'Usa una contraseña de APLICACIÓN (Ajustes → Privacidad y seguridad), no la de tu cuenta.' });
  let pds = entry; try { const svcs = (r.json.didDoc && r.json.didDoc.service) || []; const s = svcs.find((x) => x && (x.id === '#atproto_pds' || x.type === 'AtprotoPersonalDataServer')); if (s && /^https:\/\//.test(s.serviceEndpoint)) pds = String(s.serviceEndpoint).replace(/\/+$/, ''); } catch { /* el de entrada */ }
  return { accessJwt: r.json.accessJwt, did: r.json.did, handle: r.json.handle, pds };
}
/** Conecta por una vía «de pegar». Sin decir cuál, la primera de ese tipo que tenga la red. */
export async function connectToken(network, fields = {}, way) {
  const n = getNetwork(network); const w = way ? wayOf(n, way) : n.ways.find((x) => x.kind === 'paste');
  if (!w || w.kind !== 'paste') throw fail(n.label + ' se conecta con el botón Conectar (ventana de autorización).');
  const acc = await PASTE[w.connect](fields || {});
  store.setAccount(n.id, { ...acc, way: w.id, connected_at: new Date().toISOString() });
  return { ok: true, network: n.id, label: n.label, account: acc.account || null };
}

/* ───────── token al día ───────── */
const SOON = 5 * 60e3;
const REFRESH = {
  async youtube(acc, app, w) { if (!acc.refresh_token) return null; const r = await http(w.token_url, { method: 'POST', form: { client_id: app.client_id, client_secret: app.client_secret, refresh_token: acc.refresh_token, grant_type: 'refresh_token' } }); if (!r.ok || !r.json || !r.json.access_token) return { error: why(r), dead: r.status === 400 || r.status === 401 }; return { access_token: r.json.access_token, expires_at: expAt(r.json.expires_in) }; },
  async tiktok(acc, app, w) { if (!acc.refresh_token) return null; const r = await http(w.token_url, { method: 'POST', form: { client_key: app.client_id, client_secret: app.client_secret, grant_type: 'refresh_token', refresh_token: acc.refresh_token } }); if (!r.ok || !r.json || !r.json.access_token) return { error: why(r), dead: true }; return { access_token: r.json.access_token, refresh_token: r.json.refresh_token || acc.refresh_token, expires_at: expAt(r.json.expires_in), refresh_expires_at: expAt(r.json.refresh_expires_in) || acc.refresh_expires_at || null }; },
  async x(acc, app, w) { if (!acc.refresh_token) return null; const r = await http(w.token_url, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(app.client_id + ':' + app.client_secret).toString('base64') }, form: { refresh_token: acc.refresh_token, grant_type: 'refresh_token', client_id: app.client_id } }); if (!r.ok || !r.json || !r.json.access_token) return { error: why(r), dead: true }; return { access_token: r.json.access_token, refresh_token: r.json.refresh_token || acc.refresh_token, expires_at: expAt(r.json.expires_in) }; },
};
/* Instagram (con su inicio de sesión) y Threads: el token largo (60 días) se alarga otros 60 con una llamada, si tiene más de un día y
   no ha caducado. Se hace cuando le quedan menos de 20 días; un token PEGADO, en cuanto pasan 24 h (así se sabe su fecha real). */
const usesMetaRefresh = (id, acc) => !acc.broker && ((id === 'instagram' && acc.flow === 'instagram') || id === 'threads');
function dueMeta(acc) {
  const left = (Number(acc.expires_at) || 0) - now(); if (!(left > 0)) return false;
  if (now() - Math.max(Number(acc.refreshed_at) || 0, Number(acc.refresh_tried_at) || 0) < DAY) return false;
  if (acc.pasted && !acc.refreshed_at) return now() - (Number(acc.token_at) || 0) > DAY;
  return left < 20 * DAY;
}
async function extendMeta(network, acc) {
  if (!dueMeta(acc)) return null;
  const url = network === 'threads' ? TH + '/refresh_access_token?' + new URLSearchParams({ grant_type: 'th_refresh_token', access_token: acc.access_token }) : IG + '/refresh_access_token?' + new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: acc.access_token });
  const r = await http(url).catch(() => null);
  if (!r || !r.ok || !r.json || !r.json.access_token) { store.patchAccount(network, { refresh_tried_at: now() }); return null; }
  const up = { access_token: r.json.access_token, expires_at: expAt(r.json.expires_in) || (now() + 60 * DAY), refreshed_at: now() };
  store.patchAccount(network, up); return up;
}
/** Alarga lo que haga falta aunque no se publique (lo llama un reloj del servidor). Devuelve las redes alargadas. */
export async function keepAlive() {
  const done = [];
  for (const id of ['instagram', 'threads']) { try { const acc = store.accountOf(id); if (acc && !acc.legacy && !acc.broker && usesMetaRefresh(id, acc) && (await extendMeta(id, acc))) done.push(id); } catch { /* la próxima vez */ } }
  return done;
}
/** La cuenta de una red con el token utilizable. Lanza un error claro si no está conectada o hay que volver a conectar. */
export async function fresh(network) {
  const n = getNetwork(network); let acc = store.accountOf(n.id);
  if (!acc) throw fail(n.label + ' no está conectado.', { hint: 'Conéctalo en el panel: Redes sociales → ' + n.label + '.', code: 'not_connected' });
  if (n.kind === 'token') return acc;
  if (acc.broker) return acc;                                                   /* v212 · por Composio: los tokens los guarda y los renueva él */
  /* una conexión heredada de variables de entorno (versión anterior) se renueva igual y, al hacerlo, pasa al almacén */
  const save = (up) => { try { if (acc.legacy) store.setAccount(n.id, { ...acc, ...up, legacy: undefined, from_env: true, way: n.id === 'instagram' ? 'facebook' : ((oauthWay(n) || {}).id || null) }); else store.patchAccount(n.id, up); } catch { /* sin disco donde guardar: sigue valiendo para esta publicación */ } };
  if (usesMetaRefresh(n.id, acc)) { const up = await extendMeta(n.id, acc); if (up) acc = { ...acc, ...up }; }
  const exp = Number(acc.expires_at) || 0;
  if (exp && exp - now() > SOON) return acc;
  if (n.id === 'facebook' || (n.id === 'instagram' && acc.flow === 'facebook')) return acc;      /* se usa el token de página, que no caduca */
  const w = n.ways.find((x) => x.id === acc.way) || oauthWay(n); const fn = REFRESH[n.id];
  if (fn && w && w.kind === 'oauth') {
    const app = store.appOf(w.family); const up = app ? await fn(acc, app, w) : null;
    if (up && up.access_token) { save(up); return { ...acc, ...up, legacy: undefined }; }
    if (exp && exp > now()) return acc;
    throw fail('La conexión con ' + n.label + ' ha caducado' + (up && up.error ? ' (' + up.error + ')' : '') + '.', { hint: 'Pulsa Conectar otra vez en el panel.' + (n.id === 'youtube' ? ' Si te pasa cada 7 días, tu proyecto de Google está en «Pruebas»: publícalo («En producción») o créalo en modo Personal.' : ''), code: 'expired' });
  }
  if (exp && exp <= now()) throw fail('La conexión con ' + n.label + ' ha caducado.', { hint: usesMetaRefresh(n.id, acc) ? 'Conecta otra vez en el panel (llevaba más de 60 días sin poder renovarse).' : 'Conecta otra vez en el panel (' + n.label + ' no deja renovarla sola).', code: 'expired' });
  return acc;
}

export default { begin, startUrl, finish, connectToken, fresh, keepAlive, blueskySession, pasteReturn, devicePoll, LOOPBACK };
