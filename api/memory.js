// /api/memory.js — 🐲 Bytgon · Memoria 2 (v205) · API de la suite de memoria
// =====================================================================================================================
// Todo lo que pinta y hace /brain.html. Lee y escribe en el disco de la central (lib/mm-*.js); no toca GitHub, Vercel ni
// ningún servicio externo. Las consultas pesadas (red de ideas, búsqueda, línea de tiempo) las resuelve un hilo aparte,
// así que esta API responde siempre aunque el índice esté trabajando.
//
//   GET  ?action=state | events (SSE) | core | items | item | explain | review | inbox | history | search | graph |
//        keyword | kwconfig | timeline | day | convs | conv | notes | note | note_names | notes_graph | daily |
//        template | knowledge | file | diary | kv | health | settings | export | suggest
//   POST {action:'item_add'|'item_update'|'item_forget'|'item_restore'|'items_bulk'|'core_set'|'core_add'|'core_remove'|
//         'consolidate'|'inbox_resolve'|'kwconfig'|'note_save'|'note_delete'|'note_restore'|'knowledge_add'|
//         'knowledge_delete'|'settings'|'sync'|'diagnose'|'import'|'clean_legacy'|'kv_delete'}
// Autenticación: la del panel (Firebase / Pase de Casa) o el secreto interno.
// =====================================================================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import ENG from '../lib/mm-engine.js';
import ST from '../lib/mm-store.js';
import R from '../lib/mm-recall.js';
import IDX from '../lib/mm-index.js';
import N from '../lib/mm-notes.js';
import T from '../lib/mm-text.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };
export const MEMORY_API_BUILD = '206.0';
const V206 = new Set(['neighbors', 'path', 'insights', 'series', 'ideas', 'live', 'guide', 'brain_report']);
const RESTART = 'Bytgon se ha actualizado y falta reiniciarlo: esta parte del Cerebro se activa al reiniciar el servicio.';

const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
class ApiError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }
async function auth(req) {
  const cs = process.env.CRON_SECRET || ''; const got = req.headers['x-cron-secret'] || '';
  if (cs && got && safeEq(got, cs)) return { email: 'cron@system', internal: true };
  const a = await verifyFirebaseHeaderOrThrow(req); return { email: a.email || 'local@bytgon' };
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 12 * 1024 * 1024) throw new ApiError('Petición demasiado grande', 413); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8'); if (!s) return {}; try { return JSON.parse(s); } catch { throw new ApiError('JSON no válido', 400); }
}
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
const num = (v, d = 0) => { const n = Number(v); return isFinite(n) ? n : d; };
const SOURCES = ['chat', 'note', 'mem', 'doc', 'code', 'tool'];
function graphArgs(q) { const sources = list(q.sources).filter((s) => SOURCES.includes(s)); const roles = list(q.roles).filter((r) => r === 'user' || r === 'assistant'); return { sources: sources.length ? sources : ['chat'], roles: roles.length ? roles : null, exts: list(q.exts).map((x) => x.toLowerCase().replace(/^\./, '')), since: num(q.since), until: num(q.until), conv: String(q.conv || ''), nodes: num(q.nodes, 140), common: q.common === 'hide' ? 'hide' : 'show', generic: q.generic === '1' || q.generic === true }; }
async function ready(maxAgeMs = 45000) { await Promise.race([IDX.ensure({ maxAgeMs }), new Promise((r) => setTimeout(r, 25000))]); }

/* ───────────── palabras fijadas, ignoradas y fusionadas (memory/brain.config.json) ───────────── */
function kwRead() { const c = ST.readJson(ST.P.keywords(), {}) || {}; return { pins: Array.isArray(c.pins) ? c.pins : [], banned: Array.isArray(c.banned) ? c.banned : [], aliases: c.aliases && typeof c.aliases === 'object' ? c.aliases : {} }; }
function kwOp(op, word, to) {
  const c = kwRead(); const w = T.norm(String(word || '')).trim(); if (!w) throw new ApiError('Falta la palabra');
  if (op === 'pin') { if (!c.pins.includes(w)) c.pins.push(w); c.banned = c.banned.filter((x) => x !== w); }
  else if (op === 'unpin') c.pins = c.pins.filter((x) => x !== w);
  else if (op === 'ban') { if (!c.banned.includes(w)) c.banned.push(w); c.pins = c.pins.filter((x) => x !== w); }
  else if (op === 'unban') c.banned = c.banned.filter((x) => x !== w);
  else if (op === 'alias') { const t = T.norm(String(to || '')).trim(); if (!t || t === w) throw new ApiError('Indica en qué palabra se funde'); c.aliases[w] = t; }
  else if (op === 'unalias') delete c.aliases[w];
  else if (op === 'ban_many') { for (const x of list(word)) { const y = T.norm(x); if (y && !c.banned.includes(y)) c.banned.push(y); } }
  else throw new ApiError('Operación desconocida');
  c.pins = c.pins.slice(0, 400); c.banned = c.banned.slice(0, 2000);
  ST.writeAtomic(ST.P.keywords(), JSON.stringify(c, null, 2)); ST.logEvent({ op: 'kw_' + op, id: w, by: 'user', src: 'panel', text: to ? '→ ' + to : '' }); ST.bus.emit('change', { what: 'keywords' }); return c;
}

/* ───────────── visor de archivos (solo lectura, solo texto, solo donde el índice puede mirar) ───────────── */
const VIEW_EXT = /\.(md|markdown|txt|rst|org|text|js|mjs|cjs|ts|tsx|jsx|py|sh|html?|css|json|ya?ml|sql|php|rb|go|rs)$/i;
function viewFile(p) {
  const raw = String(p || ''); if (!raw || raw.includes('\0')) throw new ApiError('Ruta no válida'); const root = ST.ROOT(); let abs;
  if (path.isAbsolute(raw)) { const allowed = (ST.settings().index.folders || []).map((f) => String((f && f.path) || f || '')).filter((x) => path.isAbsolute(x)).map((x) => path.resolve(x)); abs = path.resolve(raw); if (!allowed.some((a) => abs === a || abs.startsWith(a + path.sep))) throw new ApiError('Esa carpeta no está entre las que indexa la memoria', 403); }
  else { abs = path.resolve(root, raw); if (abs !== root && !abs.startsWith(root + path.sep)) throw new ApiError('Ruta no válida'); }
  const rel = path.relative(root, abs).split(path.sep).join('/'); const parts = rel.split('/');
  if (/(^|\/)\.env/.test(rel) || parts.some((x) => x === '.git' || x === 'node_modules' || x === '.bytgon-sync' || x === '.desktop' || x === 'mcp_tokens' || x === 'mcp_oauth_state' || x === 'mcp_connectors') || /^data\/(router|base|agent|gestoria|tasklab)\//.test(rel) || /\.(pem|key|sqlite|db)$/i.test(rel)) throw new ApiError('Ese archivo es privado', 403);
  if (!VIEW_EXT.test(abs)) throw new ApiError('Solo se pueden abrir archivos de texto');
  let st; try { st = fs.statSync(abs); } catch { throw new ApiError('Ese archivo ya no existe', 404); } if (!st.isFile()) throw new ApiError('No es un archivo'); if (st.size > 1_500_000) throw new ApiError('Archivo demasiado grande para verlo aquí (más de 1,5 MB)', 413);
  const content = fs.readFileSync(abs, 'utf8'); return { path: path.isAbsolute(raw) ? abs : rel, size: st.size, updated: Math.round(st.mtimeMs), lines: content.split('\n').length, content: ST.settings().scrub_secrets === false ? content : ST.scrubSecrets(content).text };
}

async function state(req) {
  const s = ST.settings(); const ov = await ENG.overview(); const index = await IDX.status();
  let conn = null; try { const cn = await import('../lib/connections.js'); const eff = cn.effectiveConnections(); conn = { github: { configured: eff.github.configured, enabled: eff.github.enabled, hot: eff.github.hot }, vercel: { configured: eff.vercel.configured, enabled: eff.vercel.enabled }, central: eff.central, env: eff.env }; } catch {}
  return { ok: true, build: MEMORY_API_BUILD, engine_build: ENG.ENGINE_BUILD, now: new Date().toISOString(), boot: !!globalThis.__bytgonMemoryBoot, agent_memory_build: agentBuild(), agent_loaded: globalThis.__bytgonAgentMemoryBuild !== undefined, settings: s, overview: ov, index, connections: conn, labels: { kinds: ST.KIND_LABEL, core: ST.CORE_LABEL, blocks: ST.CORE_BLOCKS } };
}

/* ¿El agente en marcha usa ya esta memoria? Sí, si su módulo lo ha dicho al cargarse; y también si el servidor ARRANCÓ con la memoria
   nueva y el agente todavía no ha recibido ninguna petición (su módulo se cargará del disco, ya nuevo). Solo es «no» cuando el
   proceso es anterior a la actualización: ahí hay módulos viejos en memoria y hace falta reiniciar. */
function agentBuild() { const b = globalThis.__bytgonAgentMemoryBuild; if (b) return b; if (b === undefined && globalThis.__bytgonMemoryBoot) return ENG.ENGINE_BUILD; return null; }

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let serverless = false; try { serverless = (await import('../lib/vps-detect.js')).isServerless(); } catch {}
  if (serverless) return json(res, 501, { ok: false, serverless: true, error: 'La memoria nueva vive en el disco de tu servidor u ordenador. En un alojamiento sin disco (serverless) sigue disponible la versión clásica.' });
  let who; try { who = await auth(req); } catch (e) { return json(res, 401, { ok: false, error: String((e && e.message) || 'No autorizado') }); }
  let body = {}; try { if (req.method === 'POST') body = await readBody(req); } catch (e) { return json(res, e.status || 400, { ok: false, error: e.message }); }
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const action = String(body.action || q.action || 'state'); const ctx = { by: who.email, src: who.internal ? 'agent' : 'panel' };
  try {
    ENG.start();

    /* ───── canal en vivo ───── */
    if (action === 'events') {
      res.statusCode = 200; res.setHeader('Content-Type', 'text/event-stream; charset=utf-8'); res.setHeader('Cache-Control', 'no-cache, no-transform'); res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no');
      try { res.flushHeaders && res.flushHeaders(); } catch {}
      const send = (ev, data) => { try { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch {} };
      send('hello', { build: MEMORY_API_BUILD, rev: ST.rev() });
      const onChange = (d) => send('change', d), onIndex = (d) => send('index', d), onCapture = (d) => send('capture', d), onLive = (d) => send('live', d), onPulse = (d) => send('pulse', d), onBrain = (d) => send('brain', d);   /* v206: pulso del agente y vista que mueve */
      ST.bus.on('change', onChange); ST.bus.on('index', onIndex); ST.bus.on('capture', onCapture); ST.bus.on('live', onLive); ST.bus.on('pulse', onPulse); ST.bus.on('brain', onBrain); ENG.clientIn();
      const hb = setInterval(() => { try { res.write(`: ping ${Date.now()}\n\n`); } catch {} }, 20000);
      let closed = false; const bye = () => { if (closed) return; closed = true; clearInterval(hb); ST.bus.off('change', onChange); ST.bus.off('index', onIndex); ST.bus.off('capture', onCapture); ST.bus.off('live', onLive); ST.bus.off('pulse', onPulse); ST.bus.off('brain', onBrain); ENG.clientOut(); try { res.end(); } catch {} };
      res.on('close', bye); req.on('close', bye);
      return;
    }

    /* ───── lecturas ───── */
    if (action === 'state') return json(res, 200, await state(req));
    if (action === 'core') return json(res, 200, { ok: true, core: ST.core(), usage: ST.coreUsage(), render: ST.coreRender(), fingerprint: ST.coreFingerprint(), personality: ST.personality(), labels: ST.CORE_LABEL });
    if (action === 'items' && req.method === 'GET') { const r = R.list({ q: q.q || '', type: q.type || '', state: q.state || 'active', kind: q.kind || '', tag: q.tag || '', pinned: q.pinned === '1', by: q.by || '', sort: q.sort || 'recent', limit: Math.min(500, num(q.limit, 200)), offset: num(q.offset) }); return json(res, 200, { ok: true, ...r, facets: R.facets(), counts: ST.counts(), rev: ST.rev() }); }
    if (action === 'item' && req.method === 'GET') {
      const it = ST.getItem(String(q.id || '')); if (!it) return json(res, 404, { ok: false, error: 'Ese recuerdo ya no existe' });
      const chain = []; for (const sid of (it.supersedes || [])) { const o = ST.getItem(sid); if (o) chain.push({ rel: 'sustituye a', ...ST.pub(o) }); } if (it.superseded_by) { const o = ST.getItem(it.superseded_by); if (o) chain.push({ rel: 'sustituido por', ...ST.pub(o) }); }
      return json(res, 200, { ok: true, item: ST.pub(it), chain, history: ST.events({ limit: 40, id: it.id }), uses: ST.recallLog({ limit: 20, id: it.id }) });
    }
    if (action === 'explain') return json(res, 200, { ok: true, ...R.explain(String(q.q || body.q || ''), { k: 15 }) });
    if (action === 'review') return json(res, 200, { ok: true, review: R.review(), plan: R.consolidate({ dry: true }) });
    if (action === 'inbox') { const all = ST.inbox(); return json(res, 200, { ok: true, pending: all.filter((x) => x.status === 'pending'), resolved: all.filter((x) => x.status !== 'pending').slice(0, 30) }); }
    if (action === 'history') return json(res, 200, { ok: true, events: ST.events({ limit: Math.min(400, num(q.limit, 120)), before: num(q.before), op: q.op || '' }).map((e) => { const { raw, ...rest } = e; return { ...rest, can_undo: e.op === 'forget' && Array.isArray(raw) && raw.length > 0 }; }), uses: q.uses === '1' ? ST.recallLog({ limit: 60 }) : undefined });
    if (action === 'search') { await ready(); const sources = list(q.sources || body.sources).filter((s) => SOURCES.includes(s)); return json(res, 200, { ok: true, ...(await IDX.search({ q: String(q.q || body.q || ''), k: Math.min(60, num(q.k, 30)), offset: num(q.offset), sources: sources.length ? sources : null })) }); }
    if (action === 'graph') { await ready(); return json(res, 200, { ok: true, ...(await IDX.graph(graphArgs(q))), config: kwRead() }); }
    /* v206 · el Cerebro: vecindario completo, camino entre dos ideas, descubrimientos, serie temporal y pulso en vivo.
       Si el proceso aún no se ha reiniciado tras actualizar (este manejador es nuevo pero las librerías en memoria son las de antes),
       se dice con claridad en vez de fallar. */
    if (V206.has(action) && (typeof ENG.liveSnapshot !== 'function' || typeof IDX.neighbors !== 'function')) return json(res, 409, { ok: false, restart: true, error: RESTART });
    if (action === 'neighbors') { await ready(); return json(res, 200, { ok: true, ...(await IDX.neighbors({ ...graphArgs(q), key: String(q.key || ''), limit: num(q.limit, 24) })) }); }
    if (action === 'path') { await ready(); return json(res, 200, { ok: true, ...(await IDX.pathBetween({ ...graphArgs(q), from: String(q.from || ''), to: String(q.to || '') })) }); }
    if (action === 'insights') { await ready(); return json(res, 200, { ok: true, ...(await IDX.insights(graphArgs(q))) }); }
    if (action === 'series') { await ready(); return json(res, 200, { ok: true, ...(await IDX.series({ ...graphArgs({ ...q, ...body }), ids: String(body.ids || q.ids || '').split('|').filter(Boolean).slice(0, 600) })) }); }
    if (action === 'ideas') { await ready(); return json(res, 200, { ok: true, ...(await IDX.ideaSuggest({ ...graphArgs(q), q: String(q.q || ''), limit: num(q.limit, 10) })) }); }
    if (action === 'live') return json(res, 200, { ok: true, ...ENG.liveSnapshot({ conv: String(q.conv || ''), beats: num(q.beats, 90) }) });
    if (action === 'keyword') { await ready(); const a = graphArgs(q); return json(res, 200, { ok: true, ...(await IDX.keyword({ ...a, key: String(q.key || ''), limit: num(q.limit, 30), offset: num(q.offset), order: q.order || 'recent' })) }); }
    if (action === 'kwconfig' && req.method === 'GET') return json(res, 200, { ok: true, config: kwRead() });
    if (action === 'timeline') { await ready(); return json(res, 200, { ok: true, ...(await IDX.timeline({ since: num(q.since), until: num(q.until), tz: num(q.tz) })) }); }
    if (action === 'day') { await ready(); return json(res, 200, { ok: true, ...(await IDX.day({ day: String(q.day || ''), tz: num(q.tz) })) }); }
    if (action === 'convs') { await ready(); return json(res, 200, { ok: true, ...(await IDX.convs({ limit: Math.min(200, num(q.limit, 60)), offset: num(q.offset), q: String(q.q || '') })) }); }
    if (action === 'conv') { await ready(); return json(res, 200, { ok: true, ...(await IDX.conv({ conv: String(q.conv || ''), mid: String(q.mid || ''), ts: num(q.ts), before: Math.min(40, num(q.before, 6)), after: Math.min(60, num(q.after, 8)) })) }); }
    if (action === 'suggest') return json(res, 200, { ok: true, ...(await IDX.suggest({ q: String(q.q || ''), limit: 10 }).catch(() => ({ items: [] }))) });
    if (action === 'notes') return json(res, 200, { ok: true, notes: N.list({ q: q.q || '', tag: q.tag || '', folder: q.folder == null ? null : String(q.folder), sort: q.sort || 'updated' }), tags: N.tags(), folders: N.folders(), templates: N.templates(), trash: N.trash().length, total: N.count() });
    if (action === 'note' && req.method === 'GET') { const n = N.get(String(q.path || '')); let info = null; try { info = await Promise.race([IDX.docinfo({ path: n.path }), new Promise((r) => setTimeout(() => r(null), 2500))]); } catch {} return json(res, 200, { ok: true, note: n, ideas: info && info.found ? info.ideas : [], similar: info && info.found ? info.similar : [] }); }
    if (action === 'note_names') return json(res, 200, { ok: true, names: N.names() });
    if (action === 'notes_graph') return json(res, 200, { ok: true, ...N.linkGraph() });
    if (action === 'notes_trash') return json(res, 200, { ok: true, trash: N.trash() });
    if (action === 'daily') return json(res, 200, { ok: true, note: N.daily(String(q.day || body.day || ''), ctx) });
    if (action === 'template') return json(res, 200, { ok: true, ...N.templateBody(String(q.id || '')) });
    if (action === 'knowledge' && req.method === 'GET') return json(res, 200, { ok: true, items: N.knowledge() });
    if (action === 'file') return json(res, 200, { ok: true, ...viewFile(q.path) });
    if (action === 'diary') return json(res, 200, { ok: true, days: ST.diaryDays(), entries: ST.diaryEntries().map((d) => ({ id: d.id, date: d.date, role: d.role, text: d.text, ts: d.ts, keywords: (d.keywords || []).slice(0, 8) })) });
    if (action === 'kv') return json(res, 200, { ok: true, keys: ST.kvList() });
    if (action === 'health') return json(res, 200, { ok: true, ...(await ENG.health()) });
    if (action === 'settings' && req.method === 'GET') return json(res, 200, { ok: true, settings: ST.settings(), defaults: ST.DEFAULT_SETTINGS });
    if (action === 'export') { res.setHeader('Content-Disposition', 'attachment; filename="bytgon-memoria-' + new Date().toISOString().slice(0, 10) + '.json"'); return json(res, 200, ENG.exportAll()); }

    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Esa acción necesita POST' });

    /* ───── recuerdos ───── */
    if (action === 'item_add') { const r = ST.addItem({ ...(body.item || {}), prov: 'user' }, ctx); return r.error ? json(res, 400, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'item_update') { const r = ST.updateItem(String(body.id || ''), body.patch || {}, ctx); return r.error ? json(res, 400, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'item_forget') { const r = ST.forgetItem(String(body.id || ''), ctx); return r.error ? json(res, 404, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'item_restore') { const r = ST.restoreItem(String(body.eid || ''), ctx); return r.error ? json(res, 404, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'items_bulk') {
      const ids = list(body.ids).slice(0, 500); const op = String(body.op || ''); let n = 0; const undo = [];
      for (const id of ids) { let r; if (op === 'forget') { r = ST.forgetItem(id, ctx); if (r.ok) undo.push(r.undo); } else if (op === 'archive') r = ST.updateItem(id, { status: 'archived' }, ctx); else if (op === 'activate') r = ST.updateItem(id, { status: 'active' }, ctx); else if (op === 'pin') r = ST.updateItem(id, { pin: true }, ctx); else if (op === 'unpin') r = ST.updateItem(id, { pin: false }, ctx); else if (op === 'confirm') r = ST.updateItem(id, { confirm: true }, ctx); else throw new ApiError('Operación desconocida'); if (r && r.ok) n++; }
      return json(res, 200, { ok: true, done: n, undo });
    }
    if (action === 'core_set') { const r = ST.coreSet(String(body.block || ''), body.entries, ctx); return r.error ? json(res, 400, { ok: false, ...r }) : json(res, 200, { ...r, usage: ST.coreUsage(), render: ST.coreRender() }); }
    if (action === 'core_add') { const r = ST.coreAdd(String(body.block || ''), body.text, ctx, { replace: body.replace || '' }); return r.error ? json(res, 400, { ok: false, ...r }) : json(res, 200, { ...r, usage: ST.coreUsage(), render: ST.coreRender() }); }
    if (action === 'core_remove') { const r = ST.coreRemove(String(body.block || ''), body.id || body.match, ctx); return r.error ? json(res, 400, { ok: false, ...r }) : json(res, 200, { ...r, usage: ST.coreUsage(), render: ST.coreRender() }); }
    if (action === 'consolidate') return json(res, 200, R.consolidate({ dry: body.dry === true, by: who.email }));
    if (action === 'inbox_resolve') { const r = ENG.inboxResolve(String(body.id || ''), body.do === 'accept' ? 'accept' : 'dismiss', ctx, body.edit || null); return r.error ? json(res, 400, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'kwconfig') return json(res, 200, { ok: true, config: kwOp(String(body.op || ''), body.word, body.to) });
    if (action === 'kv_delete') return json(res, 200, { ok: ST.kvDelete(String(body.key || '')) });

    /* ───── notas y archivos ───── */
    if (action === 'note_save') return json(res, 200, N.save(body.note || {}, ctx));
    if (action === 'note_delete') return json(res, 200, N.remove(String(body.path || ''), ctx));
    if (action === 'note_restore') return json(res, 200, N.restore(String(body.id || ''), ctx));
    if (action === 'knowledge_add') return json(res, 200, N.knowledgeAdd(body.file || {}, ctx));
    if (action === 'knowledge_delete') return json(res, 200, N.knowledgeRemove(String(body.path || ''), ctx));

    /* ───── ajustes y mantenimiento ───── */
    if (action === 'settings') { const s = ST.saveSettings(body.patch || {}); IDX.sync().catch(() => {}); return json(res, 200, { ok: true, settings: s }); }
    if (action === 'sync') { const r = await IDX.sync({ force: body.force === true }); return json(res, 200, { ok: true, ...r, index: await IDX.status() }); }
    if (action === 'guide') { const r = await ENG.guide({ conv: String(body.conv || ''), text: String(body.text || ''), kind: String(body.kind || 'guia'), by: who.email }); return json(res, r.error ? 400 : 200, r.error ? { ok: false, error: r.error } : r); }
    if (action === 'brain_report') { await ready(); const r = await ENG.brainReport({ key: String(body.key || ''), from: String(body.from || ''), to: String(body.to || ''), sources: body.sources }, { by: who.email }); return json(res, r.error ? 400 : 200, r.error ? { ok: false, error: r.error } : r); }
    if (action === 'diagnose') return json(res, 200, await ENG.diagnose());
    if (action === 'import') { const r = ENG.importAll(body.data, ctx); return r.error ? json(res, 400, { ok: false, error: r.error }) : json(res, 200, r); }
    if (action === 'clean_legacy') { const r = ENG.cleanLegacy(list(body.ids), String(body.confirm || '')); return r.error ? json(res, 400, { ok: false, error: r.error }) : json(res, 200, r); }

    return json(res, 400, { ok: false, error: 'Acción desconocida: ' + action });
  } catch (e) {
    if (!(e instanceof ApiError) && !(e && e.status)) console.error('[memoria] error en', action, e);
    return json(res, (e && e.status) || 500, { ok: false, error: String((e && e.message) || e).slice(0, 400) });
  }
}
