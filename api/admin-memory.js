// /api/admin-memory.js — 🐲 Bytgon · v205 · CAPA DE COMPATIBILIDAD del Cerebro anterior
// =====================================================================================================================
// La suite de memoria nueva habla con /api/memory. Esta ruta se conserva para lo que aún la llame (una pestaña del
// Cerebro antiguo que quedó abierta, la versión clásica, integraciones): responde con las formas de siempre, pero
// los datos salen del motor nuevo (lib/mm-*.js), en disco y sin GitHub. Ya no indexa nada en el hilo del servidor.
// En un alojamiento sin disco (serverless) atiende el Cerebro anterior tal cual (api/_memory-legacy.js).
// =====================================================================================================================
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };
const serverless = () => !!(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY || process.env.CF_PAGES);
/** (compatibilidad) búsqueda del Cerebro anterior: solo se usa en serverless */
export async function brainSearchCore(args) { const m = await import('./_memory-legacy.js'); return m.brainSearchCore(args); }

const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function readBody(req) { if (req.body && typeof req.body === 'object') return req.body; const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 12 * 1024 * 1024) break; chunks.push(c); } try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; } }
const KIND = { chat: 'conversation', note: 'note', mem: 'memory', doc: 'file', code: 'file', tool: 'file' };

export default async function handler(req, res) {
  if (serverless()) return (await import('./_memory-legacy.js')).default(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let email = 'service@system';
  try { const cs = process.env.CRON_SECRET || '', got = req.headers['x-cron-secret'] || ''; if (!(cs && got && safeEq(got, cs))) { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email || 'local@bytgon'; } }
  catch (e) { return json(res, 401, { error: String((e && e.message) || 'No autorizado') }); }
  const url = new URL(req.url, 'http://x'); const action = (url.searchParams.get('action') || '').toLowerCase(); const q = (k) => url.searchParams.get(k) || '';
  try {
    const [{ default: ENG }, { default: ST }, { default: IDX }, { default: N }, { default: T }] = await Promise.all([import('../lib/mm-engine.js'), import('../lib/mm-store.js'), import('../lib/mm-index.js'), import('../lib/mm-notes.js'), import('../lib/mm-text.js')]);
    ENG.start(); const ctx = { by: email, src: 'panel' };
    const ready = () => Promise.race([IDX.ensure({ maxAgeMs: 60000 }), new Promise((r) => setTimeout(r, 20000))]);
    const kw = () => { const c = ST.readJson(ST.P.keywords(), {}) || {}; return { pins: c.pins || [], banned: c.banned || [], aliases: c.aliases || {} }; };

    /* ───── red de ideas, con la forma antigua ───── */
    if (action === 'brain' || action === 'rebuild') {
      await ready(); const g = await IDX.graph({ sources: ['chat', 'note', 'mem'], nodes: Math.min(600, parseInt(q('nodes'), 10) || 300) }); const st = await IDX.status();
      return json(res, 200, { nodes: g.nodes.map((n) => ({ id: n.id, value: n.df, ...(n.pin ? { pin: true } : {}), ...(n.t === 'tag' ? { t: 'tag' } : n.t === 'wl' ? { t: 'wl' } : {}) })), edges: g.edges.map(([a, b, w, c]) => ({ a: g.nodes[a].id, b: g.nodes[b].id, w: c || 1 })), occurrences: {}, files: {}, duplicates: [], config: kw(), nodes_top: g.nodes.length,
        stats: { scanned_files: g.docs, requested_files: g.docs, duplicates: 0, unique_words: g.candidates, indexed_words: st.index ? st.index.terms : 0, total_files: g.docs, total_edges: g.edges.length, head_sha: 'memoria2:' + g.version, partial: false, generated_at: new Date().toISOString() }, _source: 'memoria2' });
    }
    if (action === 'brain_index') { const st = await IDX.status(); return json(res, 200, { head_sha: 'memoria2:' + (st.index ? st.index.version : 0), total: 0, truncated: false, targets: [] }); }
    if (action === 'brain_shard') return json(res, 200, { freq: {}, occurrences: {}, cooc: {}, files: {}, inv: {}, wl: {}, tags: {}, duplicates: [], stats: { processed: 0, requested: 0, partial: false, build_ms: 0 } });
    if (action === 'brain_finalize') return json(res, 200, { ok: true, stats: {} });
    if (action === 'occurrences' || action === 'files_for') {
      await ready(); const k = await IDX.keyword({ key: q('kw'), sources: ['chat', 'note', 'mem'], limit: 40 });
      const hits = (k.contexts || []).map((c) => ({ path: c.path || '', when: c.ts ? new Date(c.ts).toISOString() : null, snippet: c.snippet, count: c.n, line: c.line || 1 }));
      return json(res, 200, action === 'files_for' ? { kw: q('kw'), files: hits.map((h) => ({ path: h.path, count: h.count, when: h.when })) } : { kw: q('kw'), count: hits.length, hits, in_index: !!k.found });
    }
    if (action === 'activity') return json(res, 200, { ok: true, ticks: [], heartbeat: null, last_conv: null, keywords: [], now: new Date().toISOString() });
    if (action === 'search') {
      await ready(); const out = await IDX.search({ q: q('q'), k: Math.min(60, parseInt(q('k'), 10) || 20) });
      return json(res, 200, { ok: true, q: q('q'), hits: out.hits.map((h) => ({ kind: h.type === 'mem' ? 'layer:' + (h.role === 'fact' ? 'semantic' : h.role === 'skill' ? 'skill' : 'episodic') : (KIND[h.type] || 'file'), path: h.path, line: h.line || 1, id: h.ref, snippet: h.snippet, when: h.ts ? new Date(h.ts).toISOString() : null, role: h.type === 'chat' ? h.role : undefined, score: h.score })), took_ms: out.took_ms, matched_words: out.query.terms, live_fallback: false, indexed: true });
    }
    if (action === 'keywords_of' || action === 'backlinks') {
      const p = q('path'); let info = { ideas: [], similar: [] }; try { info = await IDX.docinfo({ path: p }); } catch {}
      if (action === 'keywords_of') return json(res, 200, { path: p, keywords: (info.ideas || []).map((i) => i.id), when: null });
      let wl = []; try { wl = N.get(p).backlinks.map((b) => b.path); } catch {}
      return json(res, 200, { path: p, backlinks: (info.similar || []).map((s) => ({ path: s.path, shared: [], count: s.n })), wikilink_refs: wl });
    }
    if (action === 'open_at') return json(res, 200, { kw: q('kw'), path: q('path'), line: 1, snippet: '' });

    /* ───── palabras fijadas / ignoradas / fusionadas ───── */
    if (action === 'config' && req.method === 'GET') return json(res, 200, { ok: true, config: kw() });
    if (action === 'config' && req.method === 'POST') {
      const b = await readBody(req); const c = b.config && typeof b.config === 'object' ? { pins: b.config.pins || [], banned: b.config.banned || [], aliases: b.config.aliases || {} } : kw(); const w = T.norm(String(b.word || '')).trim();
      if (b.op && w) { if (b.op === 'pin') { if (!c.pins.includes(w)) c.pins.push(w); c.banned = c.banned.filter((x) => x !== w); } if (b.op === 'unpin') c.pins = c.pins.filter((x) => x !== w); if (b.op === 'ban') { if (!c.banned.includes(w)) c.banned.push(w); c.pins = c.pins.filter((x) => x !== w); } if (b.op === 'unban') c.banned = c.banned.filter((x) => x !== w); if (b.op === 'alias') { const to = T.norm(String(b.to || '')).trim(); if (to && to !== w) c.aliases[w] = to; } if (b.op === 'unalias') delete c.aliases[w]; }
      ST.writeAtomic(ST.P.keywords(), JSON.stringify(c, null, 2)); ST.bus.emit('change', { what: 'keywords' }); return json(res, 200, { ok: true, config: c });
    }

    /* ───── notas, archivos y conocimiento ───── */
    if (action === 'notes') return json(res, 200, { ok: true, notes: N.list({}).map((n) => ({ path: n.path, when: new Date(n.updated).toISOString() })) });
    if (action === 'note' && req.method === 'POST') { const b = await readBody(req); const r = N.save({ path: b.path || undefined, title: b.title || undefined, content: b.content || '' }, ctx); return json(res, 200, { ok: true, path: r.note.path }); }
    if (action === 'note' && req.method === 'DELETE') { N.remove(q('path'), ctx); return json(res, 200, { ok: true, deleted: q('path') }); }
    if (action === 'file' && req.method === 'GET') {
      const p = q('path'); if (!p || p.includes('..') || p.startsWith('/')) return json(res, 400, { error: 'Bad path' });
      if (p.startsWith('memory/notes/')) { const n = N.get(p); return json(res, 200, { ok: true, path: p, content: n.content, sha: null, size: n.size, src: 'vps' }); }
      return json(res, 410, { error: 'El Cerebro se ha renovado: recarga la página para abrir archivos con la versión nueva.' });
    }
    if (action === 'file' && req.method === 'POST') { const b = await readBody(req); if (String(b.path || '').startsWith('memory/notes/')) { const r = N.save({ path: b.path, content: String(b.content || '') }, ctx); return json(res, 200, { ok: true, path: r.note.path, src: 'vps' }); } return json(res, 410, { error: 'Desde la memoria solo se editan notas. Para otros archivos usa Files Lab (recarga la página para ver la versión nueva).' }); }
    if (action === 'knowledge' && req.method === 'GET') return json(res, 200, { ok: true, items: N.knowledge().map((k) => ({ name: k.name, path: k.path, size: k.size, type: k.type, url: k.url || null })) });
    if (action === 'knowledge' && req.method === 'DELETE') { N.knowledgeRemove(q('path'), ctx); return json(res, 200, { ok: true }); }
    if (action === 'ingest' && req.method === 'POST') { const b = await readBody(req); const r = N.knowledgeAdd(b.kind === 'url' || b.kind === 'video' ? { name: b.name, url: b.url, note: b.note, kind: b.kind } : { name: b.name, base64: /^data:[^;]+;base64,/.test(String(b.content || '')) ? b.content : null, content: /^data:[^;]+;base64,/.test(String(b.content || '')) ? null : b.content }, ctx); return json(res, 200, { ok: true, path: r.path, sha: null }); }

    /* ───── identidad: ahora es el bloque «Quién soy» de la memoria esencial (el que el agente SÍ lleva consigo) ───── */
    if (action === 'identity') {
      const lines = () => ST.core().blocks.identity.entries.map((e) => e.text);
      if (req.method === 'GET') { const l = lines(); const pick = (re) => { const x = l.find((t) => re.test(t)); return x ? x.replace(re, '').trim() : ''; }; return json(res, 200, { ok: true, identity: { name: pick(/^te llamas\s+/i).replace(/\.$/, ''), purpose: pick(/^tu prop[oó]sito:\s*/i), personality: pick(/^tu personalidad:\s*/i), modes: {}, memory_rules: ST.core().blocks.instructions.entries.map((e) => e.text) }, sha: null }); }
      if (req.method === 'POST') { const b = await readBody(req); const id = b.identity || {}; const entries = []; if (id.name) entries.push({ text: 'Te llamas ' + String(id.name).trim() + '.' }); if (id.purpose) entries.push({ text: 'Tu propósito: ' + String(id.purpose).trim() }); if (id.personality) entries.push({ text: 'Tu personalidad: ' + String(id.personality).trim() }); const keep = ST.core().blocks.identity.entries.filter((e) => !/^(te llamas|tu prop[oó]sito:|tu personalidad:)/i.test(e.text)).map((e) => ({ id: e.id, text: e.text })); const r = ST.coreSet('identity', [...entries, ...keep], ctx); if (r.error) return json(res, 400, { error: r.error }); return json(res, 200, { ok: true, sha: null }); }
      return json(res, 405, { error: 'Method not allowed' });
    }
    return json(res, 400, { error: 'Unknown action' });
  } catch (e) { return json(res, (e && e.status) || 500, { error: String((e && e.message) || e).slice(0, 300) }); }
}
