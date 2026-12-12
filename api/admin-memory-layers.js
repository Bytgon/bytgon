// /api/admin-memory-layers.js — 🐲 Bytgon · v205 · CAPA DE COMPATIBILIDAD de las «4 capas»
// =====================================================================================================================
// Las acciones de siempre (layers · remember · recall · graph · link · skill · dream · reflect · forget) siguen
// respondiendo con la misma forma —las usan el modelo local del panel y la versión clásica del Cerebro—, pero leen y
// escriben la memoria unificada (lib/mm-*.js): en disco, sin GitHub y sin servicios de embeddings.
// En un alojamiento sin disco (serverless) atiende la versión anterior (api/_memory-layers-legacy.js).
// =====================================================================================================================
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };
const serverless = () => !!(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY || process.env.CF_PAGES);
const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function readBody(req) { if (req.body && typeof req.body === 'object') return req.body; const chunks = []; for await (const c of req) chunks.push(c); try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; } }

export default async function handler(req, res) {
  if (serverless()) return (await import('./_memory-layers-legacy.js')).default(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let email = 'service@system';
  try { const cs = process.env.CRON_SECRET || '', got = req.headers['x-cron-secret'] || ''; if (!(cs && got && safeEq(got, cs))) { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email || 'local@bytgon'; } }
  catch (e) { return json(res, 401, { error: String((e && e.message) || 'No autorizado') }); }
  const url = new URL(req.url, 'http://x'); const action = (url.searchParams.get('action') || '').toLowerCase(); const q = (k) => url.searchParams.get(k) || '';
  try {
    const [{ default: ENG }, { default: ST }, { default: R }] = await Promise.all([import('../lib/mm-engine.js'), import('../lib/mm-store.js'), import('../lib/mm-recall.js')]);
    ENG.start(); const ctx = { by: email, src: 'panel' }; const live = () => ST.items().filter((it) => ST.isLive(it));
    if (action === 'layers' && req.method === 'GET') {
      const l = live(); const ep = l.filter((x) => x.type === 'episodic'), fa = l.filter((x) => x.type === 'fact'), sk = l.filter((x) => x.type === 'skill'); const byTs = (a, b) => (Date.parse(a.ts) || 0) - (Date.parse(b.ts) || 0);
      return json(res, 200, { ok: true, stats: { working: 0, episodic: ep.length, semantic_nodes: new Set(fa.map((f) => f.subject)).size, semantic_facts: fa.length, skills: sk.length, embedding_model: 'local (sin servicios externos)' }, working: [],
        recent_episodic: ep.sort(byTs).slice(-12).map((x) => ({ id: x.id, text: x.text.slice(0, 160), ts: x.ts, meta: { tags: x.tags } })), skills: sk.sort(byTs).slice(-12).map((x) => ({ id: x.id, name: x.name, steps: x.steps, tags: x.tags, ts: x.ts })), semantic_sample: { nodes: [...new Set(fa.map((f) => f.subject))].slice(0, 30).map((id) => ({ id })), facts: fa.sort(byTs).slice(-12).map((f) => ({ id: f.id, subject: f.subject, predicate: f.predicate, object: f.object, ts: f.ts })) } });
    }
    if (action === 'remember' && req.method === 'POST') {
      const b = await readBody(req); const layer = String(b.layer || 'episodic').toLowerCase(); const meta = b.meta || {}; const text = String(b.text || '').trim(); if (!text) return json(res, 400, { error: 'Missing text' });
      const r = layer === 'skill' ? ST.addItem({ type: 'skill', name: meta.name || text.slice(0, 60), steps: meta.steps || [text], tags: meta.tags }, ctx) : ST.addItem({ type: 'episodic', text, importance: meta.importance, pinned: meta.pinned, tags: meta.tags, kind: meta.source === 'bytgon-cc' ? 'note' : undefined }, { by: meta.source || email, src: 'panel' });
      if (r.error) return json(res, 400, { error: r.error }); return json(res, 200, { ok: true, layer: layer === 'skill' ? 'skill' : 'episodic', added: r.same ? 0 : 1, id: r.item.id, total: ST.counts().live });
    }
    if (action === 'recall' && req.method === 'GET') {
      const qq = q('q'); if (!qq.trim()) return json(res, 400, { error: 'Missing q' }); const k = Math.min(20, parseInt(q('k') || '8', 10)); const layer = (q('layer') || '*').toLowerCase();
      const types = layer === 'episodic' ? ['episodic', 'diary'] : layer === 'semantic' ? ['fact'] : layer === 'skill' ? ['skill'] : null; const hits = R.recall(qq, { k, types, min: 0.03 });
      if (q('touch') === '1' && hits.length) ST.logRecall({ q: qq, hits, auto: false });
      return json(res, 200, { ok: true, q: qq, k, hits: hits.map((h) => ({ layer: h.layer, id: h.id, text: h.text, score: h.score, ts: h.ts, imp: h.imp, pin: h.pin, meta: {} })) });
    }
    if (action === 'graph' && req.method === 'GET') { const fa = live().filter((x) => x.type === 'fact'); return json(res, 200, { ok: true, nodes: [...new Set(fa.flatMap((f) => [f.subject]))].map((id) => ({ id })), edges: [], facts: fa.map((f) => ({ id: f.id, subject: f.subject, predicate: f.predicate, object: f.object, ts: f.ts })) }); }
    if (action === 'link' && req.method === 'POST') { const b = await readBody(req); if (!b.from || !b.to) return json(res, 400, { error: 'Missing from/to' }); const r = ST.addItem({ type: 'fact', subject: b.from, predicate: b.rel || 'related', object: b.to }, ctx); return r.error ? json(res, 400, { error: r.error }) : json(res, 200, { ok: true, nodes: 0, edges: 0, id: r.item.id }); }
    if (action === 'skill' && req.method === 'POST') { const b = await readBody(req); if (!b.name) return json(res, 400, { error: 'Missing name' }); const r = ST.addItem({ type: 'skill', name: b.name, steps: b.steps || [], tags: b.tags || [] }, ctx); return r.error ? json(res, 400, { error: r.error }) : json(res, 200, { ok: true, count: ST.counts().skill }); }
    if ((action === 'dream' || action === 'reflect') && req.method === 'POST') { const r = R.consolidate({ by: email }); return json(res, 200, { ok: true, promoted: 0, deduped: r.done.merge, promoted_facts: 0, archived: r.done.archive, episodic_total: ST.counts().episodic, facts_total: ST.counts().fact, semantic_nodes: 0 }); }
    if (action === 'forget' && req.method === 'DELETE') { const r = ST.forgetItem(q('id'), ctx); return r.error ? json(res, 404, { error: r.error }) : json(res, 200, { ok: true, layer: q('layer') || 'episodic', remaining: ST.counts().live, removed: 1 }); }
    return json(res, 400, { error: 'Unknown action' });
  } catch (e) { return json(res, (e && e.status) || 500, { error: String((e && e.message) || e).slice(0, 300) }); }
}
