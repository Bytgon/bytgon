// /api/plataformas.js — v236 · MIS PLATAFORMAS · la cuenta del Bytgon Router, lo creado con ella y el chat de soporte, vistos desde tu Bytgon
// ============================================================================================================
//   GET  ?action=status                          → { router:{…cuenta, saldo, gasto de este Bytgon…}, chat:{…clave, agentes, pendientes…}, ai:{…}, tk }
//   GET  ?action=creations&kind=&limit=&before=   → lo generado por la cuenta (también desde ai.bytgon.com), con miniatura y vista
//   GET  ?action=thumb&id=&tk=                    → miniatura WebP de una creación (caché en data/plataformas/thumbs/)
//   GET  ?action=file&id=&tk=[&download=1]        → el archivo de una creación, servido por tu Bytgon (el navegador nunca ve la clave)
//   GET  ?action=inbox[&agent=&needs_human=1]     → conversaciones del chat de soporte · ?action=conversation&agent=&id=
//   POST {action:'save', id, folder?, name?}      → baja una creación a Mis archivos → Creaciones
//   POST {action:'chat_key', key}                 → guarda la clave del chat (la comprueba antes contra el chat) · {action:'chat_key_remove'}
// Todo pide la sesión del dueño; `thumb` y `file` aceptan además un pase de lectura firmado de 12 h (para <img> y <video>).
// Nada de aquí mueve dinero ni devuelve una clave. Lo que viene de las plataformas se sirve como dato: tipos de archivo que un navegador
// ejecutaría (HTML, SVG, guiones) salen como descarga, con `nosniff` y CSP `sandbox`.
// ============================================================================================================
export const config = { runtime: 'nodejs', maxDuration: 120 };
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import BC from '../lib/bc-client.js';
import { saveCreation } from '../lib/bc-agent.js';
import vault from '../lib/provider-keys.js';

const BUILD = BC.BC_BUILD;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const DATA = () => path.join(ROOT(), 'data', 'plataformas');
const SCOPE = 'plataformas';
const THUMB_SRC_MAX = 40 * 1024 * 1024, VIDEO_HEAD = 6 * 1024 * 1024;
const SAFE_INLINE = /^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|wav|x-wav|ogg|flac|mp4|webm))$/i;

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-plataformas-build', BUILD); res.end(JSON.stringify(body)); }
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 64 * 1024) throw Object.assign(new Error('Petición demasiado grande.'), { status: 413 }); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8'); if (!s) return {}; try { const j = JSON.parse(s); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('JSON no válido.'), { status: 400 }); }
}
let _sign = null; async function signer() { if (_sign) return _sign; try { _sign = (await import('../lib/fl-sign.js')).default; } catch { _sign = { sign: () => '', verify: () => false }; } return _sign; }
const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');

/* ───────────────────────── estado ───────────────────────── */
async function chatState(env) {
  const key = BC.chatKey({}, env); const panel = BC.chatBase(env) + '/app';
  if (!key) return { connected: false, panel_url: panel, keys_url: panel + '#ajustes', how: 'Crea una clave en tu chat de soporte (Ajustes → API; empieza por «bck_») y pégala aquí.' };
  const r = await BC.chatAgents({ key, env });
  if (!r.ok) return { connected: r.code === 'auth' ? false : null, key_prefix: BC.maskKey(key), error: r.error, code: r.code, panel_url: panel };
  return { connected: true, key_prefix: BC.maskKey(key), agents: r.agents, open: r.agents.reduce((n, a) => n + a.open, 0), waiting: r.agents.reduce((n, a) => n + a.needs_human, 0), panel_url: panel };
}
async function status(env, fresh) {
  const [a, c, S] = await Promise.all([BC.account({ key: BC.routerKey({}, env), env, fresh }), chatState(env), signer()]);
  const router = a.ok ? { connected: true, account: a.user, status: a.status, currency: a.currency, balance: a.balance, available: a.available, reserved: a.reserved, balance_text: a.balance_text, this_bytgon: a.this_bytgon, panel_url: a.panel_url, recharge_url: a.recharge_url }
    : { connected: a.code === 'not-connected' || a.code === 'auth' ? false : null, error: a.error, code: a.code, panel_url: a.panel_url || BC.routerSite(env) + '/panel' };
  return { ok: true, build: BUILD, router, chat: c, ai: { site: BC.aiSite(env), note: 'Lo que creas en ai.bytgon.com con esta cuenta aparece abajo, en Creaciones.' }, tk: S.sign(SCOPE) };
}

/* ───────────────────────── miniaturas y archivos de las creaciones ───────────────────────── */
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };
const inflight = new Map();
async function makeThumb(id, env) {
  const out = path.join(DATA(), 'thumbs', id + '.webp');
  try { const st = fs.statSync(out); if (st.size > 0) return out; if (Date.now() - st.mtimeMs < 6 * 3600e3) return null; } catch { /* aún no existe */ }   /* un archivo vacío = «no tiene miniatura» (se reintenta a las 6 h) */
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    const key = BC.routerKey({}, env); if (!key) return null;
    fs.mkdirSync(path.dirname(out), { recursive: true }); const none = () => { try { fs.writeFileSync(out, ''); } catch { /* sin caché */ } return null; };
    const meta = await BC.call(BC.mediaUrl(id, { env }) + '/meta', { key, timeoutMs: 12000 }); if (!meta.ok) return meta.code === 'not-found' ? none() : null;
    const mime = String((meta.j && meta.j.mime) || '').toLowerCase(); const kind = String((meta.j && meta.j.kind) || ''); const ext = EXT[mime]; if (!ext || (kind !== 'image' && kind !== 'video')) return none();
    if (kind === 'image' && Number(meta.j.size) > THUMB_SRC_MAX) return none();
    let TH; try { TH = (await import('../lib/fl-thumbs.js')).default; } catch { return null; }
    const src = path.join(DATA(), 'tmp', id + '.' + ext); fs.mkdirSync(path.dirname(src), { recursive: true });
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 45000);
    try {
      const r = await fetch(BC.mediaUrl(id, { env }), { headers: { Authorization: 'Bearer ' + key, 'x-bytgon-source': 'bytgon-superagent', ...(kind === 'video' ? { Range: 'bytes=0-' + (VIDEO_HEAD - 1) } : {}) }, signal: ac.signal, redirect: 'error' });
      if (!r.ok || !r.body) return null;
      let n = 0; const cap = kind === 'video' ? VIDEO_HEAD : THUMB_SRC_MAX; const guard = new TransformStream({ transform(chunk, ctl) { n += chunk.byteLength; if (n > cap) ctl.terminate(); else ctl.enqueue(chunk); } });
      await pipeline(Readable.fromWeb(r.body.pipeThrough(guard)), fs.createWriteStream(src, { mode: 0o600 }));
      const st = fs.statSync(src); const th = await TH.thumbFor(src, st, 320, 'x.' + ext);
      if (!th || !th.file) return none();
      fs.copyFileSync(th.file, out + '.tmp'); fs.renameSync(out + '.tmp', out); return out;
    } catch { return null; } finally { clearTimeout(t); try { fs.unlinkSync(src); } catch { /* ya no está */ } }
  })();
  inflight.set(id, job); try { return await job; } finally { inflight.delete(id); }
}
async function sendThumb(req, res, id, env) {
  const f = await makeThumb(id, env);
  if (!f) { res.statusCode = 404; res.setHeader('Cache-Control', 'private, max-age=300'); res.setHeader('x-plataformas-build', BUILD); return res.end(); }
  const st = fs.statSync(f); const etag = '"' + id + '-' + st.size + '"';
  res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.setHeader('x-plataformas-build', BUILD);
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  res.statusCode = 200; res.setHeader('Content-Type', 'image/webp'); res.setHeader('Content-Length', String(st.size)); if (req.method === 'HEAD') return res.end();
  await pipeline(fs.createReadStream(f), res);
}
/** el archivo de una creación, del Router al navegador pasando por aquí (con rangos, para que un vídeo se pueda adelantar) */
async function sendFile(req, res, id, env, download) {
  const key = BC.routerKey({}, env); if (!key) return json(res, 409, { ok: false, code: 'not-connected', error: 'Este Bytgon no está conectado a una cuenta del Bytgon Router.' });
  const ac = new AbortController(); req.on('close', () => { try { ac.abort(); } catch { /* ya cerrado */ } });
  let r; try { r = await fetch(BC.mediaUrl(id, { env, web: !download }), { headers: { Authorization: 'Bearer ' + key, 'x-bytgon-source': 'bytgon-superagent', ...(req.headers.range ? { Range: String(req.headers.range) } : {}) }, signal: ac.signal, redirect: 'error' }); }
  catch { return json(res, 502, { ok: false, code: 'unreachable', error: 'No se ha podido conectar con el Router.' }); }
  if (!r.ok && r.status !== 206) { try { await r.body.cancel(); } catch { /* nada que cancelar */ } return json(res, r.status === 404 || r.status === 410 ? 404 : 502, { ok: false, code: r.status === 404 || r.status === 410 ? 'not-found' : 'platform', error: r.status === 404 || r.status === 410 ? 'Esa creación ya no está en la cuenta (caducó o se borró).' : 'El Router no ha entregado el archivo (HTTP ' + r.status + ').' }); }
  const mime = String(r.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase(); const inline = !download && SAFE_INLINE.test(mime);
  res.statusCode = r.status; res.setHeader('Content-Type', inline ? mime : 'application/octet-stream');
  for (const h of ['content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(h); if (v) res.setHeader(h, v); }
  res.setHeader('Content-Disposition', (inline ? 'inline' : 'attachment') + '; filename="' + id + '.' + (EXT[mime] || mime.split('/')[1] || 'bin').replace(/[^a-z0-9]/gi, '').slice(0, 8) + '"');
  res.setHeader('Cache-Control', 'private, max-age=3600'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; media-src 'self'; img-src 'self'"); res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.setHeader('X-Accel-Buffering', 'no'); res.setHeader('x-plataformas-build', BUILD);
  if (req.method === 'HEAD' || !r.body) { try { if (r.body) await r.body.cancel(); } catch { /* nada */ } return res.end(); }
  try { await pipeline(Readable.fromWeb(r.body), res); } catch { /* el navegador cerró antes de tiempo */ }
}

/* ───────────────────────── manejador ───────────────────────── */
export default async function handler(req, res) {
  const env = process.env; const method = String(req.method || 'GET').toUpperCase(); const q = req.query || {}; const S = await signer();
  if (method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const qa = String(q.action || '');
  const pass = (qa === 'thumb' || qa === 'file') && (method === 'GET' || method === 'HEAD') && S.verify(String(q.tk || ''), SCOPE);
  if (!pass) { try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, (e && e.status) || 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || 'no autorizado').slice(0, 200) }); } }
  try {
    if (method === 'GET' || method === 'HEAD') {
      const action = qa || 'status';
      if (action === 'status') return json(res, 200, await status(env, q.fresh === '1'));
      if (action === 'creations') {
        const r = await BC.creations({ key: BC.routerKey({}, env), env, kind: q.kind || null, limit: Math.max(1, Math.min(60, Number(q.limit) || 24)), before: q.before || null });
        if (!r.ok) return json(res, r.code === 'not-connected' ? 409 : 502, { ok: false, code: r.code, error: r.error });
        const tk = S.sign(SCOPE);
        return json(res, 200, { ok: true, items: r.items.map((m) => ({ ...m, ...(m.kind === 'image' || m.kind === 'video' ? { thumb: '/api/plataformas?' + qs({ action: 'thumb', id: m.id, tk }) } : {}), view: '/api/plataformas?' + qs({ action: 'file', id: m.id, tk }), download: '/api/plataformas?' + qs({ action: 'file', id: m.id, tk, download: 1 }) })), more: r.more, next_before: r.next_before, stored: r.stored });
      }
      if (action === 'thumb' || action === 'file') {
        const id = String(q.id || ''); if (!BC.isMediaId(id)) return json(res, 400, { ok: false, code: 'bad-id', error: 'Identificador no válido.' });
        return action === 'thumb' ? await sendThumb(req, res, id, env) : await sendFile(req, res, id, env, q.download === '1');
      }
      if (action === 'inbox') {
        const key = BC.chatKey({}, env); if (!key) return json(res, 409, { ok: false, code: 'no-key', error: 'Falta la clave del chat de soporte.' });
        let agents = [];
        if (q.agent) { if (!BC.isAgentId(q.agent)) return json(res, 400, { ok: false, code: 'bad-agent', error: 'Agente no válido.' }); agents = [{ id: String(q.agent) }]; }
        else { const a = await BC.chatAgents({ key, env }); if (!a.ok) return json(res, a.code === 'auth' ? 409 : 502, { ok: false, code: a.code, error: a.error }); agents = a.agents.slice(0, 6); }
        const all = []; for (const a of agents) { const r = await BC.chatInbox({ key, env, agent: a.id, status: q.status || null, needs_human: q.needs_human === '1', limit: Math.max(1, Math.min(40, Number(q.limit) || 20)) }); if (!r.ok) return json(res, 502, { ok: false, code: r.code, error: r.error }); for (const c of r.conversations) all.push({ agent: a.id, agent_name: a.name || '', ...c }); }
        all.sort((x, y) => String(y.last_at || '').localeCompare(String(x.last_at || '')));
        return json(res, 200, { ok: true, conversations: all.slice(0, 40), panel_url: BC.chatBase(env) + '/app' });
      }
      if (action === 'conversation') {
        const r = await BC.chatConversation({ key: BC.chatKey({}, env), env, agent: q.agent, id: q.id, max: 120 });
        return json(res, r.ok ? 200 : r.code === 'not-found' ? 404 : r.code === 'bad-id' ? 400 : r.code === 'no-key' ? 409 : 502, r.ok ? { ok: true, conversation: r.conversation, messages: r.messages, total_messages: r.total_messages, reply_in: BC.chatBase(env) + '/app' } : { ok: false, code: r.code, error: r.error });
      }
      return json(res, 400, { ok: false, code: 'bad-action', error: 'Acción desconocida.' });
    }
    if (method !== 'POST') return json(res, 405, { ok: false, code: 'method', error: 'Método no admitido.' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, code: 'json', error: 'Los cambios se mandan en JSON.' });
    const body = await readBody(req); const action = String(body.action || '');
    if (action === 'save') {
      const r = await saveCreation({ key: BC.routerKey({}, env), env, id: body.id, folder: body.folder || undefined, name: body.name || '' });
      return json(res, r.ok ? 200 : r.code === 'not-found' ? 404 : r.code === 'not-connected' ? 409 : 400, r.ok ? { ok: true, ...r.saved } : { ok: false, code: r.code, error: r.error });
    }
    if (action === 'chat_key') {
      const key = String(body.key || '').trim();
      if (!/^bck_[A-Za-z0-9_-]{8,200}$/.test(key)) return json(res, 400, { ok: false, code: 'bad-key', error: 'Eso no parece una clave del chat: empieza por «bck_» y se crea en Ajustes → API.' });
      const probe = await BC.chatAgents({ key, env });
      if (!probe.ok) return json(res, probe.code === 'auth' ? 400 : 502, { ok: false, code: probe.code === 'auth' ? 'rejected' : probe.code, error: probe.code === 'auth' ? 'El chat no reconoce esa clave. Cópiala entera, nada más crearla.' : 'No se ha podido comprobar la clave: ' + probe.error });
      try { vault.removeAll('bytgon_chat'); vault.add('bytgon_chat', key, { label: 'Mis plataformas', primary: true }); } catch (e) { return json(res, 500, { ok: false, code: 'store', error: 'No se ha podido guardar la clave: ' + String((e && e.message) || e).slice(0, 160) }); }
      return json(res, 200, { ok: true, chat: await chatState(env) });
    }
    if (action === 'chat_key_remove') { try { vault.removeAll('bytgon_chat'); } catch (e) { return json(res, 500, { ok: false, code: 'store', error: String((e && e.message) || e).slice(0, 160) }); } return json(res, 200, { ok: true, chat: await chatState(env) }); }
    return json(res, 400, { ok: false, code: 'bad-action', error: 'Acción desconocida.' });
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch { /* ya cerrado */ } return; }
    return json(res, (e && e.status) || 500, { ok: false, code: 'error', error: String((e && e.message) || e).slice(0, 200) });
  }
}
