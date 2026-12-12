// lib/rs-api.js — 🐲 Bytgon · v213 · REDES 2 · lo que hacen las rutas /api/social* (una sola lógica para la ruta nueva y las antiguas)
// =====================================================================
//   GET  /api/social                       estado para el panel (sesión del dueño): redes, vías, cuál está conectada y como quién, avisos
//   GET  /api/social?go=<pase>             la ventana de autorización: redirige a la red (el pase lo da «begin», con la sesión del dueño)
//   POST /api/social  { action, … }        begin · connect · save_app · forget_app · disconnect · select · check · publish · post
//                                          v212 (Composio): begin con la vía «composio» · broker_key · broker_forget · broker_poll
//                                          v213: broker_info (qué ofrece SU Composio para esa red) · device_poll y paste_return
//                                          (YouTube con el proyecto de Google del usuario, sin dominio ni dirección de retorno)
//   GET  /api/social-oauth-callback        el retorno de la red (la dirección que cada usuario registró en su app: no cambia)
//   …y las rutas de la v38 (social-config, social-keys, social-disconnect, social-publish, social-oauth-start) siguen existiendo sobre
//   esta misma lógica.
// Quién puede: el dueño (su sesión) y, para publicar, también el propio servidor (el planificador y el agente, con su secreto interno).
//
// «Actualizado sin reiniciar»: el servidor carga cada archivo de api/ la primera vez que se pide y lo guarda. Tras instalar esta versión
// sin reiniciar, /api/social es nueva (funciona al momento) pero una ruta antigua que ya se hubiera pedido sigue con el código anterior.
// `staleHandlers` lo averigua preguntando a cada una (las nuevas contestan con la cabecera x-rs-build) y el panel lo dice claro.
// =====================================================================
import store from './rs-store.js';
import { NETWORKS, ORDER, CHECKED, GRAPH, getNetwork, publicNetwork, publicWay, wayOf, oauthWay } from './rs-networks.js';
import composio from './rs-composio.js';
import oauth from './rs-oauth.js';
import pub from './rs-publish.js';
import { readBody, whoCalls, sendJson, sendHtml, esc, publicBase, rememberBase, isPublicBase, redirectUri, siteDomain, fail, http } from './rs-core.js';

export const RS_API_BUILD = '213.0';
const tail = (s) => { const t = String(s || ''); return t.length > 6 ? '…' + t.slice(-4) : (t ? '…' : ''); };
const DAY = 86400e3;

/** Lo que el panel puede saber de una cuenta conectada (sin tokens). */
function publicAccount(n, acc) {
  if (!acc) return { connected: false };
  const exp = Number(acc.expires_at) || null; const left = exp ? Math.floor((exp - Date.now()) / DAY) : null;
  /* ¿se renueva sola? YouTube/TikTok/X con su token de renovación; Facebook e Instagram-por-página usan el token de página (no caduca);
     Instagram y Threads se alargan solos; LinkedIn no: hay que volver a conectar cada 60 días. */
  const renewable = n.kind === 'token' || !!acc.broker || (n.id === 'youtube' || n.id === 'tiktok' || n.id === 'x' ? !!acc.refresh_token : n.id !== 'linkedin');   /* por Composio: los renueva él */
  const out = { connected: true, account: acc.account ? { name: acc.account.name || null, handle: acc.account.handle || null, url: acc.account.url || null } : null, since: acc.connected_at || null, way: acc.way || null, via: acc.broker || null, legacy: !!acc.legacy || undefined,
    expires_at: renewable ? null : exp, days_left: renewable ? null : left, needs_reconnect: !acc.broker && exp != null && exp <= Date.now() && (!renewable || n.id === 'instagram' || n.id === 'threads') && !(n.id === 'instagram' && acc.flow === 'facebook') };
  if (n.id === 'facebook' && Array.isArray(acc.pages)) { out.choices = acc.pages.map((p) => ({ id: p.id, name: p.name })); out.choice = acc.page_id || null; out.pages = out.choices; out.page_id = out.choice; }
  if (n.id === 'instagram' && Array.isArray(acc.accounts) && acc.accounts.length > 1) { out.choices = acc.accounts.map((a) => ({ id: a.ig_id, name: (a.username ? '@' + a.username : a.name || a.ig_id) + (a.page_name ? ' · ' + a.page_name : '') })); out.choice = acc.ig_id || null; }
  if (n.id === 'tiktok' && !acc.broker) { const sc = String(acc.scopes || ''); out.tiktok = { direct: sc ? /video\.publish/.test(sc) : true, inbox: sc ? /video\.upload/.test(sc) : true }; }
  return out;
}
export function stateOf(req) {
  const base = publicBase(req); const networks = []; const bk = composio.publicKeyInfo(); const dom = siteDomain(redirectUri(req));
  const fill = (t) => String(t).replace('{{dominio}}', dom ? '<code>' + esc(dom) + '</code>' : 'el dominio principal de esa dirección (por ejemplo <code>tudominio.com</code>)');
  for (const id of ORDER) {
    const n = NETWORKS[id]; const acc = store.accountOf(id); const pn = publicNetwork(n);
    pn.ways = n.ways.map((w) => { const pw = publicWay(w); if (w.kind === 'broker') return { ...pw, ...bk }; if (w.kind !== 'oauth') return pw; pw.steps = pw.steps.map(fill); const app = store.appOf(w.family); const shared = ORDER.filter((x) => x !== id && NETWORKS[x].ways.some((y) => y.family === w.family)).map((x) => NETWORKS[x].label); return { ...pw, has_app: !!app, app_hint: app ? tail(app.client_id) : null, shared_with: shared }; });
    const firstApp = pn.ways.find((w) => w.kind === 'oauth' && w.has_app);
    networks.push({ ...pn, ...publicAccount(n, acc), has_app: n.kind === 'oauth' ? !!firstApp : undefined, app_hint: firstApp ? firstApp.app_hint : undefined, has_broker: n.ways.some((w) => w.kind === 'broker' && !w.conditional),   /* «un clic» de verdad: la condicional de TikTok no cuenta */ ...(acc && acc.broker ? { needs_public_url: false } : {}) });
  }
  return { ok: true, build: RS_API_BUILD, checked: CHECKED, redirect_uri: redirectUri(req), base, public: isPublicBase(base), https: /^https:\/\//.test(redirectUri(req)) || /^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/.test(redirectUri(req)), networks, recent: store.recentLog(8), stale: [], site_domain: dom || null, composio: { ...bk, links: composio.LINKS, checked: composio.DOCS_CHECKED } };
}

/* ───────── ¿falta reiniciar? ───────── */
const LEGACY = ['social-config', 'social-keys', 'social-disconnect', 'social-publish', 'social-oauth-start', 'social-oauth-callback'];
let _probe = null;
export async function staleHandlers(req) {
  if (_probe && (!_probe.stale.length || Date.now() - _probe.at < 60e3)) return _probe.stale;       /* todo al día: ya no cambia en este proceso */
  const port = req && req.socket && req.socket.localPort; if (!port || process.env.RS_NO_PROBE === '1') return [];
  const stale = [];
  await Promise.all(LEGACY.map(async (name) => { try { const r = await fetch('http://127.0.0.1:' + port + '/api/' + name + '?rs_probe=1', { headers: { 'x-rs-probe': '1' }, redirect: 'manual', signal: AbortSignal.timeout(5000) }); if (!r.headers.get('x-rs-build')) stale.push(name); try { await r.arrayBuffer(); } catch { /* da igual */ } } catch { /* sin respuesta: no se afirma nada */ } }));
  _probe = { at: Date.now(), stale: stale.sort() }; return _probe.stale;
}
const isProbe = (req) => !!(req && req.query && req.query.rs_probe);
const probeOut = (res) => { res.setHeader('x-rs-build', RS_API_BUILD); return sendJson(res, 200, { rs: RS_API_BUILD }); };

/** Comprobación ligera de que la conexión sigue viva (no publica nada y no gasta nada). */
async function check(network) {
  const n = getNetwork(network); const acc = await oauth.fresh(n.id); let r = null; const B = (t) => ({ headers: { Authorization: 'Bearer ' + t } });
  if (acc.broker === 'composio') return composio.check(n, acc);
  if (n.id === 'telegram') r = await http('https://api.telegram.org/bot' + acc.bot_token + '/getChat?' + new URLSearchParams({ chat_id: acc.chat }));
  else if (n.id === 'discord') r = await http(acc.webhook_url);
  else if (n.id === 'bluesky') { await oauth.blueskySession(acc); return { ok: true, network: n.id }; }
  else if (n.id === 'mastodon') r = await http('https://' + acc.instance + '/api/v1/accounts/verify_credentials', B(acc.access_token));
  else if (n.id === 'youtube') r = await http('https://www.googleapis.com/youtube/v3/channels?part=id&mine=true', B(acc.access_token));
  else if (n.id === 'facebook') r = await http('https://graph.facebook.com/' + GRAPH + '/' + acc.page_id + '?' + new URLSearchParams({ fields: 'id,name', access_token: acc.page_token || '' }));
  else if (n.id === 'instagram') r = acc.flow === 'instagram' ? await http('https://graph.instagram.com/' + GRAPH + '/me?' + new URLSearchParams({ fields: 'user_id,username', access_token: acc.access_token })) : await http('https://graph.facebook.com/' + GRAPH + '/' + acc.ig_id + '?' + new URLSearchParams({ fields: 'id,username', access_token: acc.page_token || acc.access_token || '' }));
  else if (n.id === 'threads') r = await http('https://graph.threads.com/v1.0/me?' + new URLSearchParams({ fields: 'id,username', access_token: acc.access_token }));
  else if (n.id === 'linkedin') r = await http('https://api.linkedin.com/v2/userinfo', B(acc.access_token));
  else if (n.id === 'tiktok') r = await http('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', B(acc.access_token));
  else return { ok: true, network: n.id, note: n.id === 'x' ? 'La conexión está guardada. No se consulta a X porque cobra cada llamada.' : 'La conexión está guardada.' };
  if (!r.ok) throw fail(n.label + ' ya no acepta la conexión guardada.', { hint: 'Conecta otra vez.', code: 'expired' });
  return { ok: true, network: n.id };
}

const errOut = (e) => ({ ok: false, error: String((e && e.message) || e || 'Error').slice(0, 500), ...(e && e.code ? { code: e.code } : {}), ...(e && e.hint ? { hint: e.hint } : {}) });
const errStatus = (e) => (e && Number(e.status) >= 400 && Number(e.status) < 600 ? Number(e.status) : (e && e.userFacing ? 400 : 500));

/** Publica lo mismo en varias redes, una tras otra. Nunca lanza por una red que falle: devuelve el resultado de cada una. */
export async function postMany(body = {}, ctx = {}) {
  const nets = [...new Set((Array.isArray(body.networks) ? body.networks : [body.network]).map((x) => String(x || '').toLowerCase().trim()).filter(Boolean))];
  if (!nets.length) throw fail('Elige al menos una red.');
  const results = [];
  for (const net of nets) {
    const per = (body.per_network && typeof body.per_network === 'object' && body.per_network[net]) || {};
    try { results.push(await pub.publish({ ...body, ...per, network: net }, ctx)); }
    catch (e) { if (!(e && (e.userFacing || e.network))) console.warn('[redes]', net, e && e.stack || e); results.push({ network: net, label: NETWORKS[net] ? NETWORKS[net].label : net, ...errOut(e) }); }
  }
  const good = results.filter((r) => r.ok).length;
  return { ok: good === results.length, published: good, failed: results.length - good, results };
}

/** Una acción del panel, del planificador o del agente. `who` = { kind:'owner'|'internal' } */
export async function act(action, body, req, who) {
  const a = String(action || '').toLowerCase(); body = body || {};
  if (a === 'publish') return pub.publish(body, { base: publicBase(req), by: who.kind });
  if (a === 'post') return postMany(body, { base: publicBase(req), by: who.kind });
  if (who.kind !== 'owner') throw fail('Esta acción solo la puede hacer el dueño desde el panel.', { status: 403 });
  rememberBase(req);
  if (a === 'state') return stateOf(req);
  if (a === 'broker_key') return composio.saveKey(body.api_key);                 /* la clave de Composio: se comprueba contra Composio antes de guardarla */
  if (a === 'broker_forget') return composio.forgetKey();
  const n = getNetwork(String(body.network || '').toLowerCase());
  const ow = () => { const w = body.way ? wayOf(n, body.way) : oauthWay(n); if (!w || w.kind !== 'oauth') throw fail(n.label + ' no usa app de desarrollador' + (body.way ? ' por esa vía.' : '.')); return w; };
  if (a === 'save_app') { const w = ow(); if (!String(body.client_id || '').trim() || !String(body.client_secret || '').trim()) throw fail('Faltan datos.', { hint: 'Rellena ' + w.app_fields.id + ' y ' + w.app_fields.secret + '.' }); store.setApp(w.family, { client_id: body.client_id, client_secret: body.client_secret }); return { ok: true, saved: true, network: n.id, way: w.id }; }
  if (a === 'forget_app') { const w = ow(); store.clearApp(w.family); return { ok: true, network: n.id, way: w.id }; }
  if (a === 'begin') { const bw = body.way ? wayOf(n, body.way) : null; if (bw && bw.kind === 'broker') return composio.begin(n.id, { way: bw.id, api_key: body.api_key, fresh: body.fresh === true }, req); return oauth.begin(n.id, { way: body.way, client_id: body.client_id, client_secret: body.client_secret, opts: body.opts, paste: body.paste === true }, req); }
  if (a === 'broker_poll') return composio.poll(n.id);
  if (a === 'broker_info') return composio.brokerInfo(n.id);                      /* lo que dice SU Composio: ¿pone él la app de esa red? */
  if (a === 'device_poll') return oauth.devicePoll(n.id);                         /* ¿ya escribió el código en google.com/device? */
  if (a === 'paste_return') return oauth.pasteReturn(body.url);                   /* la dirección de la página que no carga (http://127.0.0.1…) */
  if (a === 'connect') return oauth.connectToken(n.id, body.fields || body, body.way);
  if (a === 'disconnect') { const cur = store.accountOf(n.id); const had = !!cur; if (store.legacyAccount(n.id)) store.setAccount(n.id, { disconnected: true }); else store.clearAccount(n.id); return { ok: true, network: n.id, was_connected: had, ...(cur && cur.broker ? { note: 'Bytgon ya no publicará en ' + n.label + '. La autorización sigue guardada en tu cuenta de Composio: si quieres retirarla del todo, quítala en su panel.' } : {}) }; }
  if (a === 'select') {
    const want = String(body.id || body.page_id || body.ig_id || '');
    if (n.id === 'facebook') { const acc = store.getAccount('facebook'); const pg = acc && Array.isArray(acc.pages) ? acc.pages.find((x) => x.id === want) : null; if (!pg) throw fail('No encuentro esa página.', { hint: 'Conecta Facebook otra vez y márcala.' }); store.patchAccount('facebook', { page_id: pg.id, page_token: pg.token, account: { id: pg.id, name: pg.name, url: 'https://www.facebook.com/' + pg.id } }); return { ok: true, network: 'facebook', id: pg.id, page_id: pg.id }; }
    if (n.id === 'instagram') { const acc = store.getAccount('instagram'); const it = acc && Array.isArray(acc.accounts) ? acc.accounts.find((x) => x.ig_id === want) : null; if (!it) throw fail('No encuentro esa cuenta de Instagram.', { hint: 'Conecta Instagram otra vez y márcala.' }); store.patchAccount('instagram', { ig_id: it.ig_id, page_id: it.page_id, page_token: it.token, account: { id: it.ig_id, name: it.name || it.username || 'Instagram', handle: it.username ? '@' + it.username : null, url: it.username ? 'https://www.instagram.com/' + it.username + '/' : null } }); return { ok: true, network: 'instagram', id: it.ig_id }; }
    throw fail(n.label + ' no tiene varias cuentas entre las que elegir.');
  }
  if (a === 'check') return check(n.id);
  throw fail('No conozco la acción «' + a.slice(0, 40) + '».');
}

/* ───────── manejadores HTTP ───────── */
export async function handleSocial(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (isProbe(req)) return probeOut(res);
  if (req.method === 'GET' && req.query && req.query.go) return handleOAuthStart(req, res, String(req.query.go));   /* la ventana: el pase es el permiso */
  try {
    const who = await whoCalls(req);
    if (req.method === 'GET') { if (who.kind !== 'owner') throw fail('Solo el dueño.', { status: 403 }); rememberBase(req); const st = stateOf(req); st.stale = await staleHandlers(req).catch(() => []); return sendJson(res, 200, st); }
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Solo GET y POST.' });
    const body = await readBody(req); const action = body.action || (req.query && req.query.action) || '';
    return sendJson(res, 200, await act(action, body, req, who));
  } catch (e) { if (!(e && (e.userFacing || e.status))) console.warn('[redes]', e && e.stack || e); return sendJson(res, errStatus(e), errOut(e)); }
}
/** Rutas de la v38 que siguen llamando otras piezas (el planificador publica por /api/social-publish). */
export async function handleLegacy(kind, req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (isProbe(req)) return probeOut(res);
  try {
    if (kind === 'config') {   /* estado mínimo y sin sesión (como siempre): solo «conectada sí/no», nunca nombres ni credenciales */
      const out = { ok: true, redirect_uri: redirectUri(req), networks: {} };
      for (const id of ORDER) { const n = NETWORKS[id]; const acc = store.accountOf(id); const w = oauthWay(n); out.networks[id] = { label: n.label, connected: !!acc, has_client: n.kind === 'oauth' ? n.ways.some((x) => x.kind === 'oauth' && !!store.appOf(x.family)) : !!acc, scopes: (w && w.scopes) || [], kind: n.kind }; }
      return sendJson(res, 200, out);
    }
    const who = await whoCalls(req).catch(() => { throw fail('Esta pantalla es de una versión anterior: recarga la página (Ctrl+F5) y vuelve a intentarlo.', { status: 401, code: 'reload' }); });
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'POST only' });
    const body = await readBody(req);
    if (kind === 'keys') return sendJson(res, 200, { ...(await act('save_app', body, req, who)), persisted: { ok: true, local: true } });
    if (kind === 'disconnect') return sendJson(res, 200, await act('disconnect', body, req, who));
    if (kind === 'publish') return sendJson(res, 200, await act(Array.isArray(body.networks) ? 'post' : 'publish', body, req, who));
    return sendJson(res, 404, { ok: false, error: 'no existe' });
  } catch (e) { if (!(e && (e.userFacing || e.status))) console.warn('[redes]', e && e.stack || e); const st = kind === 'publish' && errStatus(e) >= 500 ? 400 : errStatus(e); return sendJson(res, st, errOut(e)); }
}

/* ───────── la ventana de autorización ───────── */
function page({ title, ok, body, msg, origin }) {
  const color = ok ? '#16a34a' : '#dc2626';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)}</title><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<style>body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f7fd;color:#0b1a3a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px;text-align:center}
.card{max-width:460px;background:#fff;border:1px solid #dfe7f5;border-radius:16px;padding:28px 24px;box-shadow:0 12px 40px rgba(12,54,173,.10)}h1{font-size:20px;margin:0 0 10px;color:${color}}p{line-height:1.55;margin:8px 0;font-size:14.5px}small{color:#6b7a99}
button{margin-top:16px;padding:11px 20px;border-radius:999px;border:0;background:#0c36ad;color:#fff;font:600 14px system-ui;cursor:pointer}</style></head>
<body><div class="card"><h1>${ok ? '✓ ' : ''}${esc(title)}</h1>${body}<button onclick="window.close()">Cerrar esta ventana</button></div>
<script>(function(){var m=${JSON.stringify(msg).replace(/</g, '\\u003c')};try{if(window.opener&&!window.opener.closed){window.opener.postMessage(m,${JSON.stringify(origin || '*')});}}catch(e){}${ok ? 'setTimeout(function(){try{window.close()}catch(e){}},1500);' : ''}})();</script></body></html>`;
}
export async function handleOAuthStart(req, res, ticketArg) {
  if (isProbe(req)) return probeOut(res);
  const origin = publicBase(req);
  try {
    const ticket = String(ticketArg || (req.query && req.query.ticket) || '');
    if (!ticket) return sendHtml(res, 400, page({ title: 'Abre la conexión desde el panel', ok: false, body: '<p>Esta dirección ya no se abre sola: vuelve al panel de Bytgon, entra en <b>Redes sociales</b> y pulsa <b>Conectar</b>.</p><p><a href="/admin.html?tab=ai&amp;redes=' + esc(NETWORKS[String((req.query && req.query.network) || '').toLowerCase()] ? String(req.query.network).toLowerCase() : 'todas') + '" target="_top" style="color:#0c36ad;font-weight:700">Abrir Redes sociales en el panel</a></p><p><small>Si acabas de actualizar, recarga el panel (Ctrl+F5).</small></p>', msg: { type: 'social-oauth', ok: false, error: 'Recarga el panel y pulsa Conectar.' }, origin }));
    const url = oauth.startUrl(ticket);
    res.statusCode = 302; res.setHeader('Location', url); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Referrer-Policy', 'no-referrer'); return res.end();
  } catch (e) { return sendHtml(res, errStatus(e), page({ title: 'No se ha podido abrir la conexión', ok: false, body: '<p>' + esc(String(e && e.message || e)) + '</p>', msg: { type: 'social-oauth', ok: false, error: String(e && e.message || e) }, origin })); }
}
export async function handleOAuthCallback(req, res) {
  if (isProbe(req)) return probeOut(res);
  const origin = publicBase(req);
  try {
    const out = req.query && req.query.cx ? await composio.finish(req.query) : await oauth.finish(req.query || {});
    const who = out.account ? (out.account.name || '') + (out.account.handle ? ' (' + out.account.handle + ')' : '') : '';
    return sendHtml(res, 200, page({ title: out.label + ' conectado', ok: true, body: '<p>' + (who ? 'Conectado como <b>' + esc(who) + '</b>.' : 'Tu cuenta se ha conectado.') + '</p><p><small>Ya puedes pedirle al agente que publique. Esta ventana se cierra sola.</small></p>', msg: { type: 'social-oauth', ok: true, network: out.network, account: out.account || null }, origin }));
  } catch (e) {
    if (!(e && e.userFacing)) console.warn('[redes] retorno de la autorización:', e && e.stack || e);
    const m = String(e && e.message || e).slice(0, 500);
    return sendHtml(res, 200, page({ title: 'No se ha podido conectar', ok: false, body: '<p>' + esc(m) + '</p>', msg: { type: 'social-oauth', ok: false, network: (e && e.network) || null, error: m }, origin }));
  }
}

/* ───────── reloj: los tokens de 60 días de Instagram y Threads se alargan aunque no se publique ───────── */
if (process.env.RS_KEEPALIVE !== '0' && !globalThis.__bytgonRedesClock) {
  globalThis.__bytgonRedesClock = true;
  const tick = () => { oauth.keepAlive().then((d) => { if (d && d.length) console.log('[redes] conexión alargada: ' + d.join(', ')); }).catch(() => {}); };
  try { setTimeout(tick, 90e3).unref(); setInterval(tick, 6 * 3600e3).unref(); } catch { /* sin reloj: se alarga al publicar */ }
}

export default { RS_API_BUILD, stateOf, staleHandlers, postMany, act, handleSocial, handleLegacy, handleOAuthStart, handleOAuthCallback };
