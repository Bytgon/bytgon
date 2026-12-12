// lib/rs-composio.js — 🐲 Bytgon · v213 · REDES · conectar y publicar a través de Composio («un clic», sin app de desarrollador)
// =====================================================================
// Por qué existe: conectar YouTube, Facebook o Instagram «a mano» obliga a cada usuario a crear una app de desarrollador en la consola de
// la red (un usuario, 19-nov-2026: «en ninguna de las 4 redes he conseguido instalarlo»). Composio tiene esas apps YA APROBADAS: el usuario solo
// autoriza en una ventana. Aquí Composio hace de intermediario: él guarda los tokens y firma cada llamada; Bytgon nunca los ve.
//
// Es la integración que su documentación llama «managed authentication for your own tools» (Connect Link + Proxy Execute), pensada para
// código de servidor sin modelo ni MCP. Todo lo que hay aquí sale de su documentación y de su especificación OpenAPI v3.1, leídas el
// 19-nov-2026 (copias en preparacion-redes/investigacion/composio-raw/):
//   clave      cabecera  x-api-key: <clave de API del proyecto, «ak_…»>      (la «ck_» de «AI clients» es otra cosa: solo sirve para el MCP)
//   conectar   POST /tool_router/session {user_id, toolkits:{enable:[red]}}  → session_id
//              POST /tool_router/session/{id}/link {toolkit, callback_url}   → redirect_url (la ventana) + connected_account_id
//              Composio vuelve a callback_url añadiendo  status=success|failed  y  connected_account_id
//              GET  /connected_accounts/{id}                                 → status: INITIALIZING · INITIATED · ACTIVE · FAILED · EXPIRED · INACTIVE · REVOKED
//   llamar     POST /tools/execute/proxy {connected_account_id, user_id, endpoint, method, body?, parameters?[{name,value,type}]}
//                                                                            → { status, data, headers } de la red (Composio pone la autorización)
//              POST /tools/execute/{HERRAMIENTA} {connected_account_id, user_id, arguments}   → { successful, data, error }
//   archivos   POST /files/upload/request {toolkit_slug, tool_slug, filename, mimetype, md5} → { key, new_presigned_url }; PUT del archivo a
//              esa dirección; y a la herramienta se le pasa { name, mimetype, s3key: key }
// Qué redes: las que tienen app de Composio («composio_managed_auth_schemes»): YouTube, Facebook e Instagram.
// v213 · PROBADO CON CUENTA REAL el 19-nov-2026: Instagram y Facebook conectan y publican. YouTube conecta, pero su primera subida
// la rechazó YouTube por cupo: el cupo de subidas es por proyecto de Google y el de Composio lo comparten todos sus usuarios.
// v213 · TikTok: Composio tiene el conector «Tiktok» (Upload video, Publish video, Post photo…), y su documentación dice que para él no
// pone la app («Composio-managed OAuth available? No»); la que conecta con un clic es «TikTok Ads» (anuncios). Aquí no se decide por la
// documentación: toolkitInfo() se lo pregunta a Composio con la clave del usuario y begin() le pide el enlace; manda lo que conteste.
// La clave: la que el usuario pegue en la pantalla de Redes (data/social/accounts.local.json) o, si ya la tenía, la del conector «Composio»
// de Conectores (.skills/mcp_tokens/composio.json, cifrada con el mismo esquema que api/admin-mcp.js): así quien ya usaba Composio no
// tiene que pegar nada.
// Límites del plan gratuito de Composio (su página de precios, 19-nov-2026): 20.000 llamadas al mes en apps suyas, 10.000 ejecuciones
// directas de herramientas y 1.000 por el proxy. Por eso el proxy se usa lo justo: una llamada al conectar (quién es la cuenta), una por
// vídeo de YouTube (abrir la subida) y una por publicación de Instagram (leer su enlace); nunca para sondear.
// SIN PROBAR CON UNA CUENTA REAL (no hay cuenta de pruebas): se ejercita contra scripts/rs-sim.mjs, que imita estas rutas.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import store from './rs-store.js';
import { getNetwork, wayOf, brokerWay } from './rs-networks.js';
import { http, why, fail, publicBase, isPublicBase, sleep, sendFile, md5File } from './rs-core.js';

export const RS_COMPOSIO_BUILD = '213.0';
export const API = 'https://backend.composio.dev/api/v3.1';
export const DOCS_CHECKED = '2026-11-19';
/** Dónde se saca la clave (para la guía de la pantalla). */
export const LINKS = { signup: 'https://dashboard.composio.dev', keys: 'https://dashboard.composio.dev/~/project/settings/api-keys', accounts: 'https://dashboard.composio.dev' };

const ROOT = () => path.resolve(process.env.BYTGON_PROJECT_ROOT || process.cwd());
const tail = (s) => { const t = String(s || ''); return t.length > 6 ? '…' + t.slice(-4) : (t ? '…' : ''); };
const isConsumerKey = (k) => /^ck_/i.test(String(k || '').trim());
const WAIT = () => Math.max(50, Number(process.env.RS_POLL_MS) || 1500);

/* ───────── la clave ───────── */
/* Lo que guardó el conector «Composio» de Conectores: AES-256-GCM con la misma clave derivada que api/admin-mcp.js (_encKey). Solo se LEE. */
function decryptConnector(blob) {
  if (!blob || typeof blob !== 'object' || !blob.iv || !blob.ct || !blob.tag) return null;
  try {
    const k = crypto.createHash('sha256').update(String(process.env.MCP_ENCRYPTION_KEY || process.env.SESSION_SECRET || process.env.GITHUB_TOKEN || 'bytgon-mcp-fallback-key')).digest();
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(blob.iv, 'base64')); d.setAuthTag(Buffer.from(blob.tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(blob.ct, 'base64')), d.final()]).toString('utf8');
  } catch { return null; }
}
function connectorKey() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(ROOT(), '.skills', 'mcp_tokens', 'composio.json'), 'utf8'));
    for (const b of [j.rest_api_key_enc, j.project_api_key_enc, j.api_key_enc]) { const k = decryptConnector(b); if (k && k.trim() && !isConsumerKey(k)) return { key: k.trim(), user_id: j.user_id ? String(j.user_id) : null }; }
  } catch { /* sin conector, o ilegible */ }
  return null;
}
/** La clave que se usará y de dónde sale: 'redes' (puesta aquí) · 'conector' (la de Conectores → Composio) · 'entorno'. */
export function keyInfo() {
  const own = store.getBroker('composio'); if (own) return { key: own.api_key, source: 'redes', user_id: own.user_id || null };
  const c = connectorKey(); if (c) return { key: c.key, source: 'conector', user_id: c.user_id };
  for (const e of ['COMPOSIO_PROJECT_API_KEY', 'COMPOSIO_REST_API_KEY', 'COMPOSIO_API_KEY']) { const k = String(process.env[e] || '').trim(); if (k && !isConsumerKey(k)) return { key: k, source: 'entorno', user_id: process.env.COMPOSIO_USER_ID || null }; }
  return null;
}
export function publicKeyInfo() { const k = keyInfo(); return k ? { has_key: true, key_hint: tail(k.key), key_source: k.source } : { has_key: false, key_hint: null, key_source: null }; }
/** El «usuario» de Composio al que se cuelgan las conexiones: el mismo que usa el panel de Conectores (así se comparten); si no hay, «default». */
export function userId() { const k = keyInfo(); return String((k && k.user_id) || 'default').toLowerCase().replace(/[^a-z0-9_.@-]+/g, '_').slice(0, 120) || 'default'; }

/* ───────── llamadas a Composio ───────── */
function cFail(r, what) {
  const e0 = r && r.json && r.json.error; const st = r ? r.status : 0;
  const msg = (e0 && typeof e0 === 'object' ? [e0.message, e0.suggested_fix].filter(Boolean).join(' · ') : (typeof e0 === 'string' ? e0 : '')) || why(r);
  const hint = st === 401 ? 'Composio no reconoce la clave: copia otra vez tu clave de API (empieza por «ak_») y pégala con «Cambiar la clave».'
    : st === 403 ? 'La clave no tiene permiso para esto. Si es una clave limitada, actívale «Session management», «Connected accounts», «Tool execution» y «Proxy execute», o usa la clave completa del proyecto.'
      : st === 429 ? 'Composio limita las llamadas por minuto: espera un momento y vuelve a intentarlo.'
        : st === 402 ? 'Tu plan de Composio ha llegado a su límite: míralo en su panel.' : '';
  const e = fail('Composio no ha aceptado ' + what + ': ' + String(msg || 'HTTP ' + st).slice(0, 260).replace(/\.+$/, '') + '.', { hint, status: 502, code: st === 401 ? 'bad_key' : '' });
  e.composio = true; e.composioStatus = st; return e;
}
async function api(pathname, { method = 'GET', body, key, timeoutMs = 60000 } = {}) {
  const k = key || (keyInfo() || {}).key;
  if (!k) throw fail('Falta tu clave de API de Composio.', { hint: 'Pégala en la pantalla de la red, en la vía «Con Composio».', code: 'no_key' });
  try { return await http(API + pathname, { method, headers: { 'x-api-key': k, Accept: 'application/json' }, ...(body !== undefined ? { json: body } : {}), timeoutMs }); }
  catch (e) {
    if (!(e && e.network)) throw e;
    const slow = /tard/.test(String(e.message)); const x = fail(slow ? 'Composio tardó demasiado en contestar.' : 'No se pudo contactar con Composio.', { hint: slow ? '' : 'Comprueba la conexión a internet de este equipo y vuelve a intentarlo.', status: 502 });
    x.composio = true; x.ambiguous = slow; throw x;
  }
}
/** Guarda la clave que el usuario ha escrito, después de comprobarla contra Composio (lee una conexión: es justo el permiso que hace falta). */
export async function saveKey(raw) {
  const key = String(raw || '').trim().replace(/^["'`]+|["'`]+$/g, '');
  if (key.length < 12 || /\s/.test(key)) throw fail('Esa clave no parece completa.', { hint: 'Copia entera la clave de API de Composio (empieza por «ak_»).' });
  if (isConsumerKey(key)) throw fail('Esa clave empieza por «ck_»: es la de «AI clients» y solo sirve para el conector del agente.', { hint: 'Para conectar redes hace falta la clave de API del proyecto, que empieza por «ak_» (en el panel de Composio: Settings → API Keys).' });
  const r = await api('/connected_accounts?limit=1', { key });
  if (!r.ok) throw cFail(r, 'la clave');
  const prev = store.getBroker('composio'); const c = connectorKey();
  store.setBroker('composio', { api_key: key, user_id: (prev && prev.user_id) || (c && c.key === key ? c.user_id : null) || undefined });
  return { ok: true, saved: true, ...publicKeyInfo() };
}
export function forgetKey() { store.clearBroker('composio'); return { ok: true, ...publicKeyInfo() }; }

/** Una llamada a la API de la red, firmada por Composio. Devuelve lo mismo que http(): { ok, status, json, text, headers.get() } de la RED.
 *  Lanza (e.composio) solo si es Composio quien falla; un 4xx de la red vuelve como respuesta normal. `endpoint`: ruta relativa a la API de
 *  la red o dirección completa de su mismo dominio (Composio rechaza las de otro dominio). */
export async function proxy(acc, { endpoint, method = 'GET', body, query, headers, timeoutMs = 90000 } = {}) {
  const parameters = [...Object.entries(query || {}).map(([name, value]) => ({ name, value: String(value), type: 'query' })), ...Object.entries(headers || {}).map(([name, value]) => ({ name, value: String(value), type: 'header' }))];
  const r = await api('/tools/execute/proxy', { method: 'POST', timeoutMs, body: { connected_account_id: acc.connected_account_id, user_id: acc.user_id, endpoint, method, ...(body !== undefined ? { body } : {}), ...(parameters.length ? { parameters } : {}) } });
  if (!r.ok || !r.json || typeof r.json.status !== 'number') throw cFail(r, 'la llamada a la red');
  let data = r.json.data; if (typeof data === 'string') { try { data = JSON.parse(data); } catch { /* texto */ } }
  const hd = new Map(Object.entries(r.json.headers || {}).map(([k, v]) => [String(k).toLowerCase(), String(v)]));
  return { ok: r.json.status >= 200 && r.json.status < 300, status: r.json.status, json: data && typeof data === 'object' ? data : null, text: typeof data === 'string' ? data : '', headers: { get: (k) => hd.get(String(k).toLowerCase()) || null } };
}
/** Ejecuta una herramienta de Composio. Devuelve su `data`. Lanza un error legible si Composio o la red la rechazan (e.tool = lo dijo la herramienta). */
export async function tool(acc, slug, args, { timeoutMs = 10 * 60e3, label = 'La red' } = {}) {
  const r = await api('/tools/execute/' + encodeURIComponent(slug), { method: 'POST', timeoutMs, body: { connected_account_id: acc.connected_account_id, user_id: acc.user_id, arguments: args } });
  if (r.status === 408) { const e = fail(label + ' (por Composio) tardó más de lo que Composio permite.', { hint: 'Puede que la publicación haya salido igualmente: míralo en la red antes de repetirla.', status: 502 }); e.composio = true; e.ambiguous = true; throw e; }
  if (!r.ok || !r.json) throw cFail(r, 'la operación');
  if (r.json.successful === false || (r.json.error && r.json.successful !== true)) {
    const raw = typeof r.json.error === 'string' ? r.json.error : JSON.stringify(r.json.error || r.json.data || {});
    const e = fail(label + ' no lo ha aceptado: ' + String(raw).replace(/\s+/g, ' ').slice(0, 300).replace(/\.+$/, '') + '.', { status: 502, hint: /expired|invalid.*token|reconnect|re-?auth|revoked|OAuthException.*190/i.test(raw) ? 'Puede que la conexión haya caducado o se haya retirado el permiso: pulsa «Conectar otra cuenta» en el panel.' : (/quota|rate limit|limit exceeded/i.test(raw) ? 'Se ha llegado a un límite de la red o de la app de Composio (que comparten todos sus usuarios): prueba más tarde.' : '') });
    e.tool = true; e.raw = raw; throw e;
  }
  return r.json.data && typeof r.json.data === 'object' ? r.json.data : {};
}
/** Deja un archivo de este equipo en el almacén de Composio para dárselo a una herramienta → { name, mimetype, s3key } */
export async function stage(file, toolkit, toolSlug) {
  const name = (path.basename(file.abs).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+/, '') || 'archivo').slice(-80);
  const r = await api('/files/upload/request', { method: 'POST', body: { toolkit_slug: toolkit, tool_slug: toolSlug, filename: name, mimetype: file.mime || 'application/octet-stream', md5: await md5File(file.abs) } });
  const url = r.json && (r.json.new_presigned_url || r.json.newPresignedUrl);
  if (!r.ok || !r.json || !r.json.key || !url) throw cFail(r, 'el archivo');
  /* la dirección de subida viene en una respuesta: solo se manda el archivo a una dirección https de internet (nunca a una interna) */
  let okUrl = false; try { okUrl = isPublicBase(new URL(url).origin); } catch { okUrl = false; }
  if (!okUrl) { const e = fail('Composio ha devuelto una dirección de subida que no es válida.', { status: 502 }); e.composio = true; throw e; }
  const azure = r.json.metadata && r.json.metadata.storage_backend === 'azure_blob_storage';
  const up = await sendFile(url, { method: 'PUT', headers: { 'Content-Type': file.mime || 'application/octet-stream', ...(azure ? { 'x-ms-blob-type': 'BlockBlob' } : {}) }, file });
  if (!up.ok) { const e = fail('No se pudo dejar el archivo en el almacén de Composio (' + up.status + ').', { hint: 'Vuelve a intentarlo; si el archivo es muy grande, redúcelo.', status: 502 }); e.composio = true; throw e; }
  return { name, mimetype: file.mime || 'application/octet-stream', s3key: r.json.key };
}
/** El primer valor de alguna de esas claves, mirando hacia dentro (las herramientas de Composio no documentan la forma exacta de `data`). */
export function dig(o, keys, depth = 4) {
  if (!o || typeof o !== 'object' || depth < 0) return null;
  for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v.trim()) return v.trim(); if (typeof v === 'number' && Number.isFinite(v)) return String(v); }
  for (const v of (Array.isArray(o) ? o : Object.values(o))) { if (v && typeof v === 'object') { const x = dig(v, keys, depth - 1); if (x) return x; } }
  return null;
}
/** El primer valor de esa clave que sea una lista, aunque esté vacía (p. ej. `items` de YouTube: vacía = el vídeo ya no existe). */
export function digArray(o, key, depth = 4) {
  if (!o || typeof o !== 'object' || depth < 0) return null;
  if (!Array.isArray(o) && Array.isArray(o[key])) return o[key];
  for (const v of (Array.isArray(o) ? o : Object.values(o))) { if (v && typeof v === 'object') { const x = digArray(v, key, depth - 1); if (x) return x; } }
  return null;
}
/** La primera lista de objetos con `id` que haya dentro (páginas de Facebook, canales…). */
function digList(o, depth = 4) {
  if (!o || typeof o !== 'object' || depth < 0) return null;
  if (Array.isArray(o)) return o.length && o.every((x) => x && typeof x === 'object' && x.id != null) ? o : null;
  for (const v of Object.values(o)) { const x = digList(v, depth - 1); if (x) return x; }
  return null;
}

/** Lo que Composio dice HOY, con la clave de este usuario, sobre un conector: ¿pone él la app (un clic) o pide la del usuario? */
export async function toolkitInfo(slug) {
  const r = await api('/toolkits/' + encodeURIComponent(slug));
  if (!r.ok || !r.json) throw cFail(r, 'la consulta del conector «' + slug + '»');
  const m = Array.isArray(r.json.composio_managed_auth_schemes) ? r.json.composio_managed_auth_schemes : [];
  return { slug, name: r.json.name || slug, managed: m.length > 0, schemes: m };
}
/** Para la pantalla: qué ofrece el Composio de este usuario para una red (y, en TikTok, para «TikTok Ads», con el que se confunde). */
export async function brokerInfo(network) {
  const n = getNetwork(network); const w = brokerWay(n); if (!w) throw fail(n.label + ' no tiene vía de Composio.');
  const main = await toolkitInfo(w.toolkit); let related = null;
  if (w.toolkit === 'tiktok') { try { related = await toolkitInfo('tiktok_ads'); } catch { related = null; } }
  return { ok: true, network: n.id, toolkit: w.toolkit, managed: main.managed, user_id: userId(), ...(related ? { related: { slug: related.slug, name: related.name, managed: related.managed } } : {}) };
}

/* ───────── quién es la cuenta conectada (dos caminos por red: la API de la red por el proxy y la herramienta de Composio) ───────── */
const quiet = async (fn) => { try { return await fn(); } catch (e) { return { failed: e }; } };
const IDENT = {
  async youtube(acc) {
    const got = (ch) => ({ account: { id: String(ch.id), name: (ch.snippet && ch.snippet.title) || 'Canal de YouTube', handle: (ch.snippet && ch.snippet.customUrl) || null, url: 'https://www.youtube.com/channel/' + ch.id } });
    const a = await quiet(() => proxy(acc, { endpoint: 'https://www.googleapis.com/youtube/v3/channels', query: { part: 'snippet', mine: 'true' } }));
    if (a.ok) { const ch = a.json && Array.isArray(a.json.items) && a.json.items[0]; if (ch && ch.id) return got(ch); throw fail('Esa cuenta de Google no tiene ningún canal de YouTube.', { hint: 'Entra en YouTube con esa cuenta y crea el canal, o pulsa «Conectar otra cuenta» y elige otra.' }); }
    const b = await quiet(() => tool(acc, 'YOUTUBE_LIST_CHANNELS', { mine: true, part: 'snippet' }, { label: 'YouTube' }));
    const list = !b.failed && digList(b); if (list && list[0]) return got(list[0]);
    /* no se ha podido preguntar (rareza del intermediario): la conexión vale igual para subir vídeos; se sigue con un nombre genérico */
    return { account: { id: 'youtube', name: 'Tu canal de YouTube', handle: null, url: 'https://www.youtube.com/' }, ident_unknown: true };
  },
  async facebook(acc) {
    const norm = (l) => (l || []).filter((x) => x && x.id != null).map((x) => ({ id: String(x.id), name: x.name || String(x.id), category: x.category || null }));
    let pages = [];
    const a = await quiet(() => proxy(acc, { endpoint: '/me/accounts', query: { fields: 'id,name,category', limit: '100' } }));
    if (a.ok && a.json && Array.isArray(a.json.data)) pages = norm(a.json.data);
    if (!pages.length) { const b = await quiet(() => tool(acc, 'FACEBOOK_LIST_MANAGED_PAGES', { fields: 'id,name,category', limit: 100 }, { label: 'Facebook' })); if (!b.failed) pages = norm(digList(b)); else if (a.failed) throw b.failed; }
    if (!pages.length) throw fail('Facebook no ha devuelto ninguna página.', { hint: 'En la ventana de Facebook hay que marcar la página en la que quieres publicar (y ser su administrador). Pulsa «Conectar otra cuenta» y márcala.' });
    const prev = store.getAccount('facebook'); const sel = (prev && pages.find((x) => x.id === prev.page_id)) || pages[0];
    return { pages, page_id: sel.id, account: { id: sel.id, name: sel.name, url: 'https://www.facebook.com/' + sel.id } };
  },
  async tiktok(acc) {
    const a = await quiet(() => proxy(acc, { endpoint: 'https://open.tiktokapis.com/v2/user/info/', query: { fields: 'open_id,display_name' } }));
    const u = a.ok && a.json && a.json.data && a.json.data.user;
    if (u && (u.display_name || u.open_id)) return { account: { id: String(u.open_id || 'tiktok'), name: u.display_name || 'TikTok', handle: null, url: null } };
    const b = await quiet(() => tool(acc, 'TIKTOK_GET_USER_STATS', { fields: ['display_name', 'open_id'] }, { label: 'TikTok' }));
    const name = !b.failed && dig(b, ['display_name']);
    if (name) return { account: { id: dig(b, ['open_id']) || 'tiktok', name, handle: null, url: null } };
    return { account: { id: 'tiktok', name: 'Tu cuenta de TikTok', handle: null, url: null }, ident_unknown: true };   /* conectada, pero sin poder leer el nombre */
  },
  async instagram(acc) {
    const got = (u) => { const id = String(u.user_id || u.id || ''); const alt = u.user_id && u.id && String(u.id) !== String(u.user_id) ? String(u.id) : null; return id ? { ig_id: id, ...(alt ? { ig_alt: alt } : {}), account: { id, name: u.name || u.username || 'Instagram', handle: u.username ? '@' + u.username : null, url: u.username ? 'https://www.instagram.com/' + u.username + '/' : null, type: u.account_type || null } } : null; };
    const b = await quiet(() => tool(acc, 'INSTAGRAM_GET_USER_INFO', { ig_user_id: 'me', fields: 'id,user_id,username,name,account_type' }, { label: 'Instagram' }));
    if (!b.failed) { const id = dig(b, ['user_id', 'id']); if (id) { const r = got({ user_id: dig(b, ['user_id']), id: dig(b, ['id']), username: dig(b, ['username']), name: dig(b, ['name']), account_type: dig(b, ['account_type']) }); if (r) return r; } }
    const a = await quiet(() => proxy(acc, { endpoint: '/me', query: { fields: 'id,user_id,username,name,account_type' } }));
    if (a.ok && a.json) { const r = got(a.json); if (r) return r; }
    throw fail('Instagram no ha dicho qué cuenta es' + (b.failed && b.failed.message ? ': ' + String(b.failed.message).slice(0, 200) : '.'), { hint: 'La cuenta tiene que ser profesional (creador o empresa). Cámbiala en Instagram → Ajustes → Tipo de cuenta y pulsa Conectar otra vez.' });
  },
};

/* ───────── conectar ───────── */
const STATUS = (a) => String((a && a.status) || '').toUpperCase();
async function readAccount(id) { const r = await api('/connected_accounts/' + encodeURIComponent(id)); if (!r.ok || !r.json) throw cFail(r, 'la consulta de la conexión'); return r.json; }
/** ¿Hay ya una conexión ACTIVA de esa red en su Composio? Es una comodidad (conectar sin abrir ventana): si la consulta no sale —salvo que
 *  sea la clave—, se sigue como si no hubiera ninguna y se abre el enlace de conexión. */
async function findActive(toolkit, uid) {
  let r = await api('/connected_accounts?' + new URLSearchParams({ toolkit_slugs: toolkit, user_ids: uid, statuses: 'ACTIVE', limit: '20', order_by: 'created_at', order_direction: 'desc' }));
  if (!r.ok && r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 403 && r.status !== 429) r = await api('/connected_accounts?' + new URLSearchParams({ toolkit_slugs: toolkit, user_ids: uid }));
  if (r.status === 401 || r.status === 403) throw cFail(r, 'la lista de conexiones');
  if (!r.ok) return null;
  const items = (r.json && Array.isArray(r.json.items) ? r.json.items : []).filter((a) => a && a.id && STATUS(a) === 'ACTIVE' && !a.is_disabled && String((a.toolkit && a.toolkit.slug) || '').toLowerCase() === toolkit && (!a.user_id || String(a.user_id).toLowerCase() === uid));
  items.sort((x, y) => String(y.created_at || '').localeCompare(String(x.created_at || '')));   /* la más reciente primero, venga como venga */
  return items[0] || null;
}
/** Da por buena una conexión de Composio: comprueba que está activa y que es de esa red, averigua la cuenta y la guarda. Devuelve la
 *  cuenta, o null si aún no está activa pasado `waitMs`. */
async function adopt(n, w, caId, uid, { waitMs = 0 } = {}) {
  const until = Date.now() + waitMs; let a = null;
  for (;;) {
    a = await readAccount(caId); const st = STATUS(a);
    if (st === 'ACTIVE') break;
    if (st === 'FAILED' || st === 'EXPIRED' || st === 'REVOKED') throw fail('No se ha completado la autorización en ' + n.label + (a.status_reason ? ' (' + String(a.status_reason).slice(0, 160) + ')' : '') + '.', { hint: 'Pulsa Conectar otra vez y termina los pasos de la ventana.' });
    if (Date.now() >= until) return null;
    await sleep(WAIT());
  }
  const slug = String((a.toolkit && a.toolkit.slug) || '').toLowerCase();
  if (slug && slug !== w.toolkit) throw fail('Esa conexión de Composio es de otra aplicación (' + slug + '), no de ' + n.label + '.');
  const base = { broker: 'composio', way: w.id, connected_account_id: String(a.id || caId), user_id: uid, managed: !!(a.auth_config && a.auth_config.is_composio_managed) };
  const who = await IDENT[n.id](base);
  const acc = { ...base, ...who, connected_at: new Date().toISOString() };
  store.setAccount(n.id, acc);
  return acc;
}
const out = (n, acc) => ({ ok: true, connected: true, network: n.id, label: n.label, account: acc.account || null });
/** Pide a Composio el enlace de conexión de una red → { redirect_url, connected_account_id }. Dos cosas que su documentación no fija se
 *  resuelven probando, sin riesgo (pedir un enlace no conecta nada): el modo de varias cuentas (hace falta para enlazar una segunda cuenta de
 *  la misma red; se pide cuando toca y, si lo rechaza, se prueba al revés) y la dirección de retorno (si no la admite, se pide sin ella). */
async function linkFor(toolkit, uid, callback, multiFirst) {
  const again = (r) => r.status >= 400 && r.status < 500 && r.status !== 401 && r.status !== 403 && r.status !== 429; let last = null;
  for (const multi of [multiFirst, !multiFirst]) {
    const s = await api('/tool_router/session', { method: 'POST', body: { user_id: uid, toolkits: { enable: [toolkit] }, ...(multi ? { multi_account: { enable: true } } : {}) } });
    const sid = s.json && (s.json.session_id || s.json.id);
    if (!s.ok || !sid) { last = cFail(s, 'abrir la conexión'); if (again(s)) continue; throw last; }
    const link = '/tool_router/session/' + encodeURIComponent(sid) + '/link';
    let l = await api(link, { method: 'POST', body: { toolkit, ...(callback ? { callback_url: callback } : {}) } });
    if (!l.ok && callback && again(l) && /callback|redirect|url|uri/i.test(JSON.stringify(l.json || l.text || ''))) l = await api(link, { method: 'POST', body: { toolkit } });
    if (l.ok && l.json && l.json.redirect_url && l.json.connected_account_id) return l.json;
    last = cFail(l, 'crear el enlace de conexión'); if (!again(l)) throw last;
  }
  throw last;
}

/** «Conectar con Composio»: guarda la clave si viene escrita; si esa red ya está conectada en su Composio la usa sin abrir nada; si no,
 *  devuelve la dirección de la ventana de autorización. `fresh` fuerza una conexión nueva (otra cuenta). */
export async function begin(network, { way, api_key, fresh = false } = {}, req) {
  const n = getNetwork(network); const w = way ? wayOf(n, way) : brokerWay(n);
  if (!w || w.kind !== 'broker' || !IDENT[n.id]) throw fail(n.label + ' no se puede conectar con Composio.', { hint: n.broker_note || 'Usa la vía con tu propia app.' });
  if (String(api_key || '').trim()) await saveKey(api_key);
  if (!keyInfo()) throw fail('Falta tu clave de API de Composio.', { hint: 'Pégala arriba y pulsa Conectar.', code: 'no_key' });
  const uid = userId(); let unusable = null;
  if (!fresh) {
    const ex = await findActive(w.toolkit, uid);
    if (ex) { try { const acc = await adopt(n, w, ex.id, uid); if (acc) return { ...out(n, acc), reused: true }; } catch (e) { if (e && e.composio) throw e; unusable = e; } }   /* la que había no sirve (sin canal, sin páginas…): se abre una nueva */
  }
  const ticket = store.newPending(n.id, { broker: 'composio', way: w.id, user_id: uid });
  const base = publicBase(req); let lk;
  try { lk = await linkFor(w.toolkit, uid, base ? base + '/api/social-oauth-callback?cx=' + encodeURIComponent(ticket) : '', fresh || !!unusable); }
  catch (e) {
    store.takePending(ticket);
    /* una vía «condicional» (TikTok): si Composio no da el enlace, se enseña SU respuesta y lo que significa */
    if (w.conditional && e && e.composio && e.composioStatus >= 400 && e.composioStatus < 500 && e.composioStatus !== 401 && e.composioStatus !== 429) {
      const x = fail('Tu Composio no ha dado el enlace para conectar ' + n.label + '. Su respuesta: «' + String(e.message).replace(/^Composio no ha aceptado [^:]*:\s*/, '').replace(/\.\s.*$/, '').slice(0, 220) + '».', { hint: 'Suele significar que para este conector Composio no pone su propia app y pide los datos de TU app de ' + n.label + ' (Client key y Client secret). Si ya lo has conectado en la web de Composio, tiene que estar en el proyecto de esta misma clave y con el usuario «' + uid + '»: entonces Bytgon lo encuentra al pulsar el botón. Si no, esta vía no ahorra nada frente a «Con tu propia app».', status: 502, code: 'broker_needs_app' });
      x.composio = true; throw x;
    }
    throw e;
  }
  const url = lk.redirect_url; const caId = lk.connected_account_id;
  if (!/^https:\/\//i.test(url) && !(process.env.RS_SIM && /^http:\/\/127\.0\.0\.1[:/]/.test(url))) { store.takePending(ticket); throw fail('Composio ha devuelto un enlace de conexión que no es https.', { status: 502 }); }
  store.patchPending(ticket, { connected_account_id: String(caId) });
  let shown = url; try { const u = new URL(url); if (!u.searchParams.has('locale')) u.searchParams.set('locale', 'es'); shown = u.toString(); } catch { /* tal cual */ }   /* la página de Composio, en castellano */
  return { ok: true, connected: false, network: n.id, url: shown, broker: 'composio' };
}
/** El retorno de Composio (…/api/social-oauth-callback?cx=<pase>&status=…&connected_account_id=…). El identificador que vale es el que dio
 *  Composio al crear ESTE enlace (guardado con el pase), no el que venga en la dirección. */
export async function finish(query = {}) {
  const ticket = String(query.cx || ''); const p = store.peekPending(ticket);
  if (!p || p.broker !== 'composio' || !p.connected_account_id) throw fail('Esta conexión ha caducado o ya se usó.', { hint: 'Vuelve al panel y pulsa Conectar otra vez.' });
  const n = getNetwork(p.network); const w = wayOf(n, p.way);
  /* un retorno que nombra OTRA conexión no es de este intento: se rechaza sin gastar el pase (el retorno bueno aún puede llegar) */
  if (query.connected_account_id && String(query.connected_account_id) !== String(p.connected_account_id)) { const e = fail('El retorno de Composio no corresponde a esta conexión.', { hint: 'Pulsa Conectar otra vez desde el panel.' }); e.network = n.id; throw e; }
  try {
    if (String(query.status || '').toLowerCase() === 'failed') throw fail('No se ha completado la autorización en ' + n.label + '.', { hint: 'Pulsa Conectar otra vez y acepta los permisos en la ventana.' });
    const acc = await adopt(n, w, p.connected_account_id, p.user_id, { waitMs: 40e3 });
    if (!acc) { const e = fail('Composio todavía no da la conexión por terminada.', { hint: 'Espera unos segundos: el panel lo comprueba solo. Si no cambia, pulsa Conectar otra vez.' }); e.keep = true; throw e; }
    store.takePending(ticket);
    return out(n, acc);
  } catch (e) { if (!(e && (e.composio || e.keep))) store.takePending(ticket); e.network = n.id; throw e; }   /* un «no» definitivo (rechazada, sin canal, sin páginas) gasta el pase; un fallo de Composio o una espera, no */
}
/** ¿Cómo va la conexión en curso de esa red? (el panel pregunta mientras la ventana está abierta, por si el retorno no llega). */
export async function poll(network) {
  const n = getNetwork(network); const p = store.findPending(n.id, (v) => v.broker === 'composio' && !!v.connected_account_id);
  if (!p) { const acc = store.accountOf(n.id); return acc && acc.broker === 'composio' ? out(n, acc) : { ok: true, connected: false, network: n.id, status: 'NONE' }; }
  let acc = null;
  try { acc = await adopt(n, wayOf(n, p.way), p.connected_account_id, p.user_id); }
  catch (e) { if (!(e && e.composio)) { store.takePending(p.state); if (!e.code) e.code = 'connect_failed'; } throw e; }   /* definitivo: el panel deja de preguntar y lo enseña */
  if (!acc) return { ok: true, connected: false, network: n.id, status: 'WAITING' };
  store.takePending(p.state);
  return out(n, acc);
}
/** ¿Sigue viva la conexión? (no publica ni gasta nada en la red). */
export async function check(n, acc) {
  const a = await readAccount(acc.connected_account_id);
  if (STATUS(a) !== 'ACTIVE') throw fail('Composio dice que la conexión con ' + n.label + ' ya no está activa (' + (STATUS(a) || 'sin estado').toLowerCase() + ').', { hint: 'Pulsa «Conectar otra cuenta» para autorizarla de nuevo.', code: 'expired' });
  return { ok: true, network: n.id, note: 'Conexión activa en Composio.' };
}

export default { RS_COMPOSIO_BUILD, API, LINKS, DOCS_CHECKED, keyInfo, publicKeyInfo, userId, saveKey, forgetKey, proxy, tool, stage, dig, digArray, toolkitInfo, brokerInfo, begin, finish, poll, check };
