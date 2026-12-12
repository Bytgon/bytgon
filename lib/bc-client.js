// lib/bc-client.js — v236 · MIS PLATAFORMAS · cliente de api.bytgon.com y chat.bytgon.com con las claves que guarda el servidor
// ============================================================================================================
// Usa SOLO lo que las plataformas dejan hacer hoy con una clave:
//   · Router (la key de la conexión de un clic, BYTGON_ROUTER_API_KEY):  GET /v1/me · GET /v1/media · GET /v1/media/{id}
//   · Chat   (una key bck_… que el dueño crea en Ajustes → API y pega una vez, BYTGON_CHAT_API_KEY):  /api/v1/agents…
// Nada de aquí mueve dinero ni crea, cambia o borra claves. Las claves nunca salen en lo que se devuelve (solo un prefijo).
// Las direcciones son las de fábrica o las que el dueño puso en el entorno (BYTGON_ROUTER_BASE_URL, BYTGON_CHAT_BASE_URL).
// ============================================================================================================
import mr from './media-router.js';
import vault from './provider-keys.js';

export const BC_BUILD = '236.0';
const CHAT_DEFAULT = 'https://chat.bytgon.com';
const AI_DEFAULT = 'https://ai.bytgon.com';
const UNIT = 1_000_000;   /* micro-unidades del Router por 1 unidad de moneda */

const first = (v) => String(v || '').split(/[\n,;]+/)[0].trim();
export const routerBase = (env = process.env) => mr.routerBase(env);                                           /* …/v1 */
export const routerSite = (env = process.env) => { try { return new URL(routerBase(env)).origin; } catch { return 'https://api.bytgon.com'; } };
export const chatBase = (env = process.env) => String((env && env.BYTGON_CHAT_BASE_URL) || CHAT_DEFAULT).replace(/\/+$/, '');
export const aiSite = (env = process.env) => String((env && env.BYTGON_AI_BASE_URL) || AI_DEFAULT).replace(/\/+$/, '');
export function routerKey(userKeys = {}, env = process.env) {
  for (const c of [userKeys.bytgon_router, userKeys.bytgon_router_key, userKeys.bytgon_router_api_key, userKeys.BYTGON_ROUTER_API_KEY, env && env.BYTGON_ROUTER_API_KEY]) { const k = first(c); if (k) return k; }
  try { return vault.firstKey('bytgon_router') || null; } catch { return null; }
}
export function chatKey(userKeys = {}, env = process.env) {
  for (const c of [userKeys.bytgon_chat, userKeys.bytgon_chat_api_key, userKeys.BYTGON_CHAT_API_KEY, env && env.BYTGON_CHAT_API_KEY]) { const k = first(c); if (k) return k; }
  try { return vault.firstKey('bytgon_chat') || null; } catch { return null; }
}
export const maskKey = (k) => { const s = String(k || ''); return s ? s.slice(0, Math.min(8, Math.max(4, s.length - 6))) + '…' : ''; };

/** una llamada con clave: nunca lanza; { ok, status, j } o { ok:false, status, code, error } con la causa dicha */
export async function call(url, { key = '', method = 'GET', body = undefined, timeoutMs = 20000, headers = {} } = {}) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method, signal: ac.signal, redirect: 'error', headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), 'x-bytgon-source': 'bytgon-superagent', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
    if (r.ok && j && j.ok !== false) return { ok: true, status: r.status, j };
    const msg = (j && j.error && (j.error.message || (typeof j.error === 'string' ? j.error : ''))) || (j && j.message) || '';
    const code = r.status === 401 || r.status === 403 ? 'auth' : r.status === 402 ? 'no-credit' : r.status === 404 ? 'not-found' : r.status === 429 ? 'rate' : r.status >= 500 ? 'platform' : !j ? 'unexpected' : 'rejected';
    return { ok: false, status: r.status, code, error: String(msg || ('HTTP ' + r.status)).slice(0, 300) };
  } catch (e) {
    const aborted = e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
    return { ok: false, status: 0, code: aborted ? 'timeout' : 'unreachable', error: aborted ? 'La plataforma no ha contestado a tiempo.' : 'No se ha podido conectar con la plataforma (' + String((e && e.cause && e.cause.code) || (e && e.message) || e).slice(0, 80) + ').' };
  } finally { clearTimeout(t); }
}

/* ───────────────────────── Router: la cuenta ───────────────────────── */
const money = (u) => (Number.isFinite(Number(u)) ? Math.round(Number(u) / UNIT * 1e6) / 1e6 : null);
/** GET /v1/me → la cuenta, el saldo y lo que lleva gastado ESTA key (este Bytgon). `cache` evita repetir la consulta durante 30 s. */
let _me = { at: 0, key: '', base: '', v: null };
export async function account({ key, env = process.env, fresh = false } = {}) {
  const base = routerBase(env); const site = routerSite(env);
  if (!key) return { ok: false, code: 'not-connected', connected: false, error: 'Este Bytgon no está conectado a una cuenta del Bytgon Router.', panel_url: site + '/panel' };
  if (!fresh && _me.v && _me.key === key && _me.base === base && Date.now() - _me.at < 30000) return _me.v;
  const r = await call(base + '/me', { key, timeoutMs: 12000 });
  if (!r.ok) return { ok: false, connected: r.code !== 'auth' ? null : false, code: r.code, status: r.status, error: r.code === 'auth' ? 'El Router no acepta la clave guardada (¿se revocó?). Vuelve a conectar la cuenta.' : r.error, panel_url: site + '/panel' };
  const j = r.j || {}; const k = j.key || null; const cur = String(j.currency || j.unit || 'USD');
  const v = {
    ok: true, connected: true, currency: cur, status: String(j.status || (j.isValid === false ? 'disabled' : 'active')),
    user: { email: String((j.user && j.user.email) || ''), name: String((j.user && j.user.name) || '') },
    balance: Number.isFinite(Number(j.balance)) ? Number(j.balance) : money(j.balance_u), available: Number.isFinite(Number(j.remaining)) ? Number(j.remaining) : null, reserved: money(j.reserved_u || 0),
    balance_text: String(j.balance_fmt || ''),
    this_bytgon: k ? { key_name: String(k.name || ''), key_prefix: String(k.prefix || ''), spent_total: money(k.spent_u || 0), spent_this_month: money(k.month_spent_u || 0), requests: Number(k.requests) || 0, monthly_limit: k.monthly_limit_u ? money(k.monthly_limit_u) : null, last_used_at: k.last_used_at || null, created_at: k.created_at || null, only_models: Array.isArray(k.allowed_models) && k.allowed_models.length ? k.allowed_models.slice(0, 30) : null, disabled: !!k.disabled } : null,
    price_multiplier: Number.isFinite(Number(j.multiplier)) ? Number(j.multiplier) : null,
    panel_url: String(j.panel || (site + '/panel')), recharge_url: String(j.panel || (site + '/panel')) + '#recargar',
  };
  _me = { at: Date.now(), key, base, v }; return v;
}
export function _resetCache() { _me = { at: 0, key: '', base: '', v: null }; }

/* ───────────────────────── Router: lo que la cuenta ha creado (también desde ai.bytgon.com) ───────────────────────── */
const KINDS = ['image', 'video', 'audio', '3d'];
const pubMedia = (m) => ({ id: String(m.id || ''), kind: String(m.kind || ''), model: String(m.model || ''), title: m.title || null, prompt: String(m.prompt || '').slice(0, 600), mime: String(m.mime || ''), format: String(m.format || ''), size: Number(m.size) || 0, created_at: m.created_at || null, expires_at: m.expires_at || null, job_id: m.video_job_id || null, label: m.label || null,
  ...(m.video ? { video: { width: m.video.width || null, height: m.video.height || null, seconds: m.video.seconds != null ? Number(m.video.seconds) : null, plays_in_browser: m.video.web === 'ready' || m.video.web === true || m.video.web === 'native' } } : {}),
  ...(m.input ? { was_input: true } : {}) });
/** GET /v1/media → lo generado por la CUENTA en el periodo que guarda el Router (30 días de fábrica), lo más nuevo primero */
export async function creations({ key, env = process.env, kind = null, limit = 20, before = null } = {}) {
  if (!key) return { ok: false, code: 'not-connected', error: 'Este Bytgon no está conectado a una cuenta del Bytgon Router.' };
  const k = KINDS.includes(String(kind || '')) ? String(kind) : null; const n = Math.max(1, Math.min(100, Number(limit) || 20));
  const r = await call(routerBase(env) + '/media?limit=' + n + (k ? '&kind=' + encodeURIComponent(k) : '') + (before ? '&before=' + encodeURIComponent(String(before).slice(0, 40)) : ''), { key, timeoutMs: 25000 });
  if (!r.ok) return { ok: false, code: r.code, status: r.status, error: r.error };
  const data = Array.isArray(r.j && r.j.data) ? r.j.data : []; const u = (r.j && r.j.usage) || {};
  const items = data.filter((m) => m && m.id).map(pubMedia);
  return { ok: true, items, more: data.length >= n, next_before: items.length ? items[items.length - 1].created_at : null, stored: { items: Number(u.items) || 0, bytes: Number(u.bytes) || 0, max_mb: u.max_mb || null, kept_days: u.retention_days || null } };
}
/** la dirección (con clave) del archivo de una creación: para que el SERVIDOR la baje; nunca se le da al navegador */
export const mediaUrl = (id, { env = process.env, web = false } = {}) => routerBase(env) + '/media/' + encodeURIComponent(String(id || '')) + (web ? '?web=1' : '');
export const isMediaId = (id) => /^[A-Za-z0-9_-]{6,80}$/.test(String(id || ''));

/* ───────────────────────── Chat de soporte ───────────────────────── */
const AG = /^ag_[A-Za-z0-9]{4,40}$/, CV = /^cv_[A-Za-z0-9]{4,40}$/;
export const isAgentId = (s) => AG.test(String(s || '')); export const isConvId = (s) => CV.test(String(s || ''));
const noKey = (env) => ({ ok: false, code: 'no-key', error: 'Falta la clave de tu chat de soporte: créala en ' + chatBase(env) + ' → Ajustes → API y pégala en «Mis plataformas».', where: chatBase(env) + '/app' });
const chatErr = (r, env) => ({ ok: false, code: r.code, status: r.status, error: r.code === 'auth' ? 'El chat no acepta la clave guardada (¿se revocó?). Crea otra en ' + chatBase(env) + ' → Ajustes → API.' : r.error });
const pubAgent = (a) => ({ id: String(a.id || ''), name: String(a.name || ''), business: String(a.business || ''), status: String(a.status || ''), open: Number(a.open) || 0, needs_human: Number(a.needs_human) || 0, model: String(a.model || ''), channels: a.channels && typeof a.channels === 'object' ? Object.keys(a.channels).filter((c) => a.channels[c]) : [], knowledge: a.kb && typeof a.kb === 'object' ? { sources: Number(a.kb.sources) || 0, ready: Number(a.kb.ready) || 0, chars: Number(a.kb.chars) || 0 } : null, updated_at: a.updated_at || null });
export async function chatAgents({ key, env = process.env } = {}) {
  if (!key) return noKey(env);
  const r = await call(chatBase(env) + '/api/v1/agents', { key }); if (!r.ok) return chatErr(r, env);
  return { ok: true, agents: (Array.isArray(r.j.agents) ? r.j.agents : []).map(pubAgent), panel_url: chatBase(env) + '/app' };
}
const short = (s, n) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
const pubContact = (c) => (c && typeof c === 'object' ? { name: short(c.name, 80), email: short(c.email, 120), phone: short(c.phone, 40) } : null);
/* una conversación como la guarda el chat: id, canal, contacto, estado («open»…), modo («ai» o una persona), si pide una persona, nº de mensajes y un adelanto */
const pubConv = (c) => ({ id: String(c.id || ''), status: String(c.status || ''), channel: String(c.channel || ''), needs_human: !!c.needs_human, mode: c.mode || null, contact: pubContact(c.contact), started_at: c.started_at || c.created_at || null, last_at: c.last_at || null, messages: Number(c.msgs != null ? c.msgs : c.messages) || 0, unread: Number(c.unread) || 0, preview: short(c.preview || '', 200), page: c.page ? short(c.page, 200) : null, lang: c.lang || null, rating: c.rating != null ? c.rating : null, ...(Array.isArray(c.tags) && c.tags.length ? { tags: c.tags.slice(0, 8).map((t) => short(t, 30)) } : {}) });
export async function chatInbox({ key, env = process.env, agent, status = null, needs_human = null, limit = 20 } = {}) {
  if (!key) return noKey(env); if (!isAgentId(agent)) return { ok: false, code: 'bad-agent', error: 'Falta el agente (id «ag_…»; míralos con la operación «agents»).' };
  const q = new URLSearchParams(); q.set('limit', String(Math.max(1, Math.min(60, Number(limit) || 20)))); if (status) q.set('status', String(status).slice(0, 20)); if (needs_human) q.set('needs_human', '1');
  const r = await call(chatBase(env) + '/api/v1/agents/' + agent + '/conversations?' + q.toString(), { key }); if (!r.ok) return chatErr(r, env);
  let list = (Array.isArray(r.j.conversations) ? r.j.conversations : []).map(pubConv); if (needs_human) list = list.filter((c) => c.needs_human);
  return { ok: true, conversations: list };
}
const pubMsg = (m) => ({ role: String(m.role || m.from || ''), text: short(m.text != null ? m.text : m.content, 4000), at: m.at || m.created_at || m.ts || null, ...(m.by ? { by: short(m.by, 60) } : {}) });
export async function chatConversation({ key, env = process.env, agent, id, max = 60 } = {}) {
  if (!key) return noKey(env); if (!isAgentId(agent) || !isConvId(id)) return { ok: false, code: 'bad-id', error: 'Hacen falta el agente («ag_…») y la conversación («cv_…»).' };
  const r = await call(chatBase(env) + '/api/v1/agents/' + agent + '/conversations/' + id, { key }); if (!r.ok) return chatErr(r, env);
  const all = Array.isArray(r.j.messages) ? r.j.messages : []; const n = Math.max(1, Math.min(200, Number(max) || 60));
  return { ok: true, conversation: pubConv(r.j.conversation || {}), messages: all.slice(-n).map(pubMsg), total_messages: all.length, ...(all.length > n ? { note: 'Solo los últimos ' + n + ' mensajes.' } : {}) };
}
const pubLead = (l) => ({ id: String(l.id || ''), name: short(l.name, 80), email: short(l.email, 120), phone: short(l.phone, 40), status: String(l.status || ''), note: short(l.note || '', 300), channel: String(l.channel || ''), conversation: l.conv_id || l.conversation_id || null, at: l.created_at || l.at || null });
export async function chatContacts({ key, env = process.env, agent, limit = 50 } = {}) {
  if (!key) return noKey(env); if (!isAgentId(agent)) return { ok: false, code: 'bad-agent', error: 'Falta el agente (id «ag_…»).' };
  const r = await call(chatBase(env) + '/api/v1/agents/' + agent + '/leads', { key }); if (!r.ok) return chatErr(r, env);
  const all = Array.isArray(r.j.leads) ? r.j.leads : []; return { ok: true, contacts: all.slice(0, Math.max(1, Math.min(200, Number(limit) || 50))).map(pubLead), total: all.length };
}
/** POST …/sources: añade una fuente de conocimiento al agente de soporte. Tipos: «text» (un texto), «qa» (preguntas con su respuesta) y
    «page» (UNA página web que el chat lee). Rastrear un sitio entero («web») o subir archivos se hace en el panel del chat. */
export const SOURCE_TYPES = ['text', 'qa', 'page'];
export async function chatAddSource({ key, env = process.env, agent, type = 'text', title = '', text = '', url = '', qa = null } = {}) {
  if (!key) return noKey(env); if (!isAgentId(agent)) return { ok: false, code: 'bad-agent', error: 'Falta el agente (id «ag_…»).' };
  if (!SOURCE_TYPES.includes(String(type))) return { ok: false, code: 'bad-type', error: 'Tipo de fuente no admitido aquí: ' + SOURCE_TYPES.join(', ') + '.' };
  const body = { type: String(type), title: String(title || '').slice(0, 160) };
  if (type === 'page') body.url = String(url || ''); else if (type === 'qa') body.qa = qa; else body.text = String(text || '');
  const r = await call(chatBase(env) + '/api/v1/agents/' + agent + '/sources', { key, method: 'POST', body, timeoutMs: 45000 }); if (!r.ok) return chatErr(r, env);
  const s = r.j.source || {}; return { ok: true, source: { id: String(s.id || ''), type: String(s.type || type), title: String(s.title || title || ''), status: String(s.status || ''), ...(s.url ? { url: String(s.url) } : {}), ...(Number(s.chars) ? { chars: Number(s.chars) } : {}) } };
}

export default { BC_BUILD, SOURCE_TYPES, routerBase, routerSite, chatBase, aiSite, routerKey, chatKey, maskKey, call, account, creations, mediaUrl, isMediaId, isAgentId, isConvId, chatAgents, chatInbox, chatConversation, chatContacts, chatAddSource, _resetCache };
