// /api/panel.js — v216 · INICIO de Bytgon: lo que necesita la portada en UNA petición, sus preferencias y su buscador
// =====================================================================================================================
//   GET  /api/panel?action=boot            → { ok, build, user, exist, prefs, usage, recents, active, search }
//   GET  /api/panel?action=mascota[&etag=] → { ok, etag, doc, docEtag, name, decided, palette, user, at } | { ok, same:true, etag }   (v281 · la mascota,
//        una sola: el dibujo del Pixel Lab —o null: el dragón de la casa— y sus colores; lib/mc-mascota.js. POST prefs admite { mascot: { palette, user } })
//   GET  /api/panel?action=side            → { ok, build, side, desk }   (v234 · el sidebar del chat: sus preferencias y los accesos del Inicio; ligera)
//        exist   = qué páginas del registro (assets/bytgon-apps.js) existen de verdad en esta instalación
//        prefs   = { entry: 'home'|'chat', desk: [...]|null, intro }      (lib/pn-store.js, data/panel/prefs.json)
//        recents = las últimas conversaciones del índice del servidor (history/conv-index.json): id, título, mensajes, fecha
//        search  = con qué motor se buscará en la web ('brave' | 'serper' | 'tavily' | 'libre')
//   GET  /api/panel?action=search&q=…&n=8  → { ok, q, provider, results: [{ title, url, snippet, host }], note? }
//        el mismo buscador que usa el agente (Brave → Serper → Tavily si hay clave; sin clave, DuckDuckGo y Wikipedia)
//   GET  /api/panel?action=history&lang=es  → { ok, h, total, entries: [{ p, t, n, s, f }] }   (v217 · lib/pn-history.js)
//        el índice del historial del repositorio (título, mensajes y huella de cada conversación guardada), calculado en el servidor:
//        el panel ya no lee 60 archivos enteros para pintar la lista. Lleva ETag: sin cambios, 304 sin cuerpo. Si el historial no
//        vive en el disco (GitHub como almacén, serverless): { ok:false, reason } y el panel usa el método de siempre.
//   POST /api/panel  { action: 'prefs', home: { entry?, desk?, intro? } }   → { ok, prefs }
//   POST /api/panel  { action: 'used', id }                                 → { ok }
// Todo pide la sesión del dueño. No gasta saldo: la búsqueda con clave propia consume la cuota de esa clave.
// =====================================================================================================================
export const config = { runtime: 'nodejs' };

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import store, { PN_BUILD } from '../lib/pn-store.js';
import { historyIndex, HIST_BUILD } from '../lib/pn-history.js';
import { mascotaDeLaCasa, MC_BUILD } from '../lib/mc-mascota.js';   /* v281 */

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-panel-build', PN_BUILD); res.setHeader('x-panel-hist', HIST_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 256 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0, over = false;
  /* un cuerpo demasiado grande se deja pasar sin guardarlo (así el navegador recibe su 413 en vez de un corte de conexión); si es
     descomunal, se corta */
  for await (const c of req) { size += c.length; if (size > limit) { over = true; chunks.length = 0; if (size > limit * 64) { try { req.destroy(); } catch { /* ya cerrada */ } break; } continue; } chunks.push(c); }
  if (over) { const e = new Error('cuerpo demasiado grande'); e.status = 413; throw e; }
  const raw = Buffer.concat(chunks).toString('utf8'); if (!raw) return {};
  try { const j = JSON.parse(raw); return j && typeof j === 'object' ? j : {}; } catch { const e = new Error('el cuerpo no es JSON'); e.status = 400; throw e; }
}

/* ── qué páginas del registro existen en esta instalación (el registro es un guion de navegador: se evalúa aislado, una vez por versión) ── */
let regCache = { mtime: 0, files: [] };
export function registryFiles() {
  const f = path.join(ROOT(), 'assets', 'bytgon-apps.js');
  try { const st = fs.statSync(f); if (st.mtimeMs === regCache.mtime) return regCache.files;
    const sandbox = { window: {} }; vm.runInNewContext(fs.readFileSync(f, 'utf8'), sandbox, { timeout: 500, filename: 'bytgon-apps.js' });
    const list = sandbox.window.BytgonApps && typeof sandbox.window.BytgonApps.files === 'function' ? sandbox.window.BytgonApps.files() : [];
    regCache = { mtime: st.mtimeMs, files: Array.from(list).filter((x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._\/-]{0,120}$/.test(x) && !x.includes('..')) };
  } catch { regCache = { mtime: 0, files: [] }; }
  return regCache.files;
}
export function existing() { const root = ROOT(), out = {}; for (const f of registryFiles()) { try { if (fs.statSync(path.join(root, f)).isFile()) out[f] = true; } catch { /* no está en esta instalación */ } } return out; }

/* ── conversaciones recientes, del índice que ya lleva el servidor (sin abrir ninguna conversación) ── */
async function recents(n = 8) {
  try { const cs = await import('../lib/conv-store.js'); const idx = await cs.readIndex();
    const list = Object.values((idx && idx.conversations) || {}).filter((e) => e && e.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, n)
      .map((e) => ({ id: String(e.id), title: String(e.summary || 'Conversación').slice(0, 90), count: Number(e.count) || 0, updatedAt: Number(e.updatedAt) || 0 }));
    return { list, active: (idx && idx.active && idx.active.id) || null };
  } catch { return { list: [], active: null }; }
}
const searchEngine = () => (process.env.BRAVE_API_KEY || process.env.BRAVE_SEARCH_API_KEY) ? 'brave' : process.env.SERPER_API_KEY ? 'serper' : process.env.TAVILY_API_KEY ? 'tavily' : 'libre';

/* ── búsqueda web: la del agente; con memoria corta para que volver atrás no repita la consulta ── */
const memo = new Map(); const MEMO_MS = 5 * 60 * 1000;
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const clean = (s, n) => String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
export async function webSearch(q, n = 8) {
  q = clean(q, 300); n = Math.max(1, Math.min(10, parseInt(n, 10) || 8)); if (q.length < 2) return { ok: false, code: 'short', error: 'Escribe al menos dos letras.' };
  const key = n + '|' + q.toLowerCase(), hit = memo.get(key); if (hit && Date.now() - hit.at < MEMO_MS) return { ...hit.out, cached: true };
  let r;
  try {
    /* PN_SEARCH_URL: un buscador simulado para los bancos (solo se acepta en 127.0.0.1); sin él, el buscador del agente */
    const sim = process.env.PN_SEARCH_URL || '';
    if (/^http:\/\/127\.0\.0\.1:\d+\//.test(sim)) { const rr = await fetch(sim + (sim.includes('?') ? '&' : '?') + 'q=' + encodeURIComponent(q) + '&n=' + n); if (!rr.ok) throw new Error('HTTP ' + rr.status); r = await rr.json(); }
    else { const ai = await import('./admin-ai.js'); r = await ai.aiWebSearch({ query: q, max_results: n }); }
  } catch (e) { return { ok: false, code: 'failed', error: 'El buscador no ha respondido: ' + String(e && e.message || e).slice(0, 140) }; }
  const results = (r && Array.isArray(r.results) ? r.results : []).filter((x) => x && /^https?:\/\//i.test(String(x.url || ''))).slice(0, n)
    .map((x) => ({ title: clean(x.title, 160) || hostOf(x.url), url: String(x.url).slice(0, 600), snippet: clean(x.snippet, 320), host: hostOf(x.url) }));
  if (!results.length) return { ok: false, code: 'empty', q, error: 'No he encontrado resultados para esa búsqueda.', tried: (r && r.tried ? r.tried : []).map((t) => t.provider).filter(Boolean) };
  const out = { ok: true, q, provider: String(r.provider || ''), results, note: r.provider === 'wikipedia' ? 'Solo ha respondido la enciclopedia. Con una clave de Brave, Serper o Tavily (Keys de herramientas) salen resultados de toda la web.' : undefined };
  if (memo.size > 60) memo.delete(memo.keys().next().value); memo.set(key, { at: Date.now(), out });
  return out;
}

export default async function handler(req, res) {
  try { res.setHeader('x-panel-mascota', MC_BUILD); } catch { /* sin cabeceras */ }   /* v281 · también en el 401: quien mira SIN sesión (el guion de reinicios) sabe si este servidor ya conoce la mascota */
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
  let who;
  try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String(e && e.message || e) }); }
  try {
    if (req.method === 'GET') {
      const action = String((req.query && req.query.action) || 'boot');
      if (action === 'boot') {
        const p = store.read(), rc = await recents(8);
        return json(res, 200, { ok: true, build: PN_BUILD, user: { email: who.email || '' }, exist: existing(), prefs: p.home, usage: p.usage, recents: rc.list, active: rc.active, search: searchEngine() });
      }
      if (action === 'side') { const p = store.read(); return json(res, 200, { ok: true, build: PN_BUILD, side: p.side || null, desk: p.home.desk }); }   /* v234 */
      if (action === 'mascota') {   /* v281 · la mascota, una sola: quien ya la tiene (misma huella) no la baja otra vez */
        const m = await mascotaDeLaCasa(), tiene = String((req.query && req.query.etag) || '');
        return json(res, 200, tiene && tiene === m.etag ? { ok: true, same: true, etag: m.etag } : { ok: true, ...m });
      }
      if (action === 'history') {
        const out = await historyIndex({ lang: String((req.query && req.query.lang) || '').slice(0, 24) });
        if (!out.ok) return json(res, 200, out);
        /* la respuesta se guarda en el navegador y se revalida: sin cambios en el historial, 304 sin cuerpo */
        const etag = '"' + out.h + '"'; const inm = String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim().replace(/^W\//, ''));
        res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('x-panel-build', PN_BUILD); res.setHeader('x-panel-hist', HIST_BUILD);
        if (inm.includes(etag)) { res.statusCode = 304; return res.end(); }
        res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); return res.end(JSON.stringify(out));
      }
      if (action === 'search') { const out = await webSearch(req.query && req.query.q, req.query && req.query.n); return json(res, out.ok ? 200 : out.code === 'short' ? 400 : out.code === 'empty' ? 200 : 502, out); }
      return json(res, 400, { ok: false, error: 'acción desconocida' });
    }
    const body = await readBody(req); const action = String(body.action || '');
    if (action === 'prefs') { const p = store.patch(body); return json(res, 200, { ok: true, prefs: p.home, side: p.side || null, mascot: p.mascot || null }); }   /* v281 · mascot */
    if (action === 'used') { const u = store.used(body.id); return json(res, u ? 200 : 400, u ? { ok: true } : { ok: false, error: 'id no válido' }); }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
}
