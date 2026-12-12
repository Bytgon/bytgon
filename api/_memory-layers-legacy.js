// /api/_memory-layers-legacy.js — las «4 capas» anteriores, tal cual. Desde la v205 solo se usa en alojamientos SIN disco
// (serverless). En un VPS u ordenador atiende lib/mm-engine.js (Memoria 2).
// /api/admin-memory-layers.js — Memoria de 4 capas con embeddings vectoriales
//
// Arquitectura (memoria de 4 capas):
//   - Working Memory  : contexto inmediato de la sesión actual (RAM only, last N).
//   - Episodic Memory : historial de interacciones, chunked + embeddings.
//   - Semantic Memory : knowledge graph personal (concepto -> hechos).
//   - Skill Memory    : tareas completadas convertidas en documentos reutilizables.
//
// Búsqueda híbrida: vectorial (cosine) + keywords (FTS lite) + grafo.
// El agente NUNCA carga toda la memoria — sólo los chunks relevantes a la query.
//
// Almacenamiento (sin BBDD): archivos JSON en repo bajo memory/layers/
//   memory/layers/working.json      (volátil, last N turnos)
//   memory/layers/episodic.jsonl    (1 línea por chunk con embedding)
//   memory/layers/semantic.json     (graph: {nodes, edges, facts})
//   memory/layers/skill.json        (lista de skills/procedimientos)
//
// Embeddings: Lovable AI Gateway si hay LOVABLE_API_KEY, fallback hash-vector
// determinístico (no rompe nada cuando no hay clave).
//
// Endpoints:
//   GET    ?action=layers                        -> stats + recent
//   POST   ?action=remember                      -> {layer, text, meta}  -> chunk + embed + persist
//   GET    ?action=recall&q=...&k=8&layer=*      -> chunks relevantes (vector+keyword+graph)
//   GET    ?action=graph                         -> semantic graph
//   POST   ?action=link                          -> {from, to, rel}
//   POST   ?action=skill                         -> {name, steps[], tags[]}
//   POST   ?action=dream                         -> consolidación (REM): comprime episodic -> semantic
//   DELETE ?action=forget&id=...                 -> borrar chunk
//
// Auth: Firebase ID token + ADMIN_EMAILS.

export const config = { runtime: 'nodejs', maxDuration: 60 };

/* ===================== Firebase verify ===================== */
let _keysCache = { at: 0, keys: null };
async function getGoogleKeys() {
  const now = Date.now();
  if (_keysCache.keys && now - _keysCache.at < 60 * 60 * 1000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('Cannot fetch Google public keys');
  const keys = await r.json();
  _keysCache = { at: now, keys };
  return keys;
}
function b64urlToBuf(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4)s+='='; return Buffer.from(s,'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  const keys = await getGoogleKeys();
  const certPem = keys[header.kid];
  if (!certPem) throw new Error('Unknown key id');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const pub = createPublicKey(certPem);
  const v = createVerify('RSA-SHA256');
  v.update(parts[0] + '.' + parts[1]); v.end();
  if (!v.verify(pub, sig)) throw new Error('Bad signature');
  const now = Math.floor(Date.now()/1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  return payload;
}

/* ===================== GitHub helpers ===================== */
async function gh(path, { method='GET', body, token, accept } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': accept || 'application/vnd.github+json',
      'User-Agent': 'bytgon-mem4',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const e = new Error(`GH ${method} ${path} -> ${r.status}: ${typeof data==='string'?data.slice(0,300):data?.message||''}`);
    e.status = r.status; throw e;
  }
  return data;
}
async function ghGet(repo, branch, path, token) {
  const data = await gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`, { token });
  return { content: Buffer.from(data.content || '', 'base64').toString('utf8'), sha: data.sha };
}
async function ghPut(repo, branch, path, content, token, sha, msg) {
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  return gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT', token,
    body: { message: msg + ' [skip ci]', content: b64, branch, ...(sha?{sha}:{}) }
  });
}
async function loadJson(repo, branch, path, token, fallback) {
  try { const f = await ghGet(repo, branch, path, token); return { data: JSON.parse(f.content), sha: f.sha }; }
  catch (e) { if (e.status === 404) return { data: fallback, sha: null }; throw e; }
}
async function saveJson(repo, branch, path, token, data, msg) {
  let sha = null;
  try { sha = (await ghGet(repo, branch, path, token)).sha; } catch (e) { if (e.status !== 404) throw e; }
  return ghPut(repo, branch, path, JSON.stringify(data, null, 2), token, sha, msg);
}
async function loadJsonl(repo, branch, path, token) {
  try {
    const f = await ghGet(repo, branch, path, token);
    const lines = f.content.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    return { items: lines, sha: f.sha };
  } catch (e) { if (e.status === 404) return { items: [], sha: null }; throw e; }
}
async function saveJsonl(repo, branch, path, token, items, msg) {
  let sha = null;
  try { sha = (await ghGet(repo, branch, path, token)).sha; } catch (e) { if (e.status !== 404) throw e; }
  const body = items.map(i => JSON.stringify(i)).join('\n') + '\n';
  return ghPut(repo, branch, path, body, token, sha, msg);
}

/* ===================== Embeddings ===================== */
const EMBED_DIM = 256;            // dimensión del fallback determinístico
const LOVABLE_MODEL = 'google/gemini-embedding-001';

async function embedTexts(texts) {
  const key = process.env.LOVABLE_API_KEY;
  if (key) {
    try {
      const r = await fetch('https://ai.gateway.lovable.dev/v1/embeddings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Lovable-API-Key': key },
        body: JSON.stringify({ model: LOVABLE_MODEL, input: texts })
      });
      if (r.ok) {
        const d = await r.json();
        return d.data.map(x => x.embedding);
      }
      console.warn('embeddings gateway failed:', r.status);
    } catch (e) { console.warn('embeddings exception:', e.message); }
  }
  // Fallback: hash determinístico (proyección a EMBED_DIM)
  return texts.map(hashEmbed);
}
function hashEmbed(text) {
  const v = new Float32Array(EMBED_DIM);
  const tokens = String(text || '').toLowerCase().split(/[^a-záéíóúüñ0-9_]+/i).filter(Boolean);
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i=0;i<tok.length;i++) { h ^= tok.charCodeAt(i); h = Math.imul(h, 16777619); }
    const idx = Math.abs(h) % EMBED_DIM;
    v[idx] += 1;
    const idx2 = Math.abs(h>>>8) % EMBED_DIM;
    v[idx2] += 0.5;
  }
  let n=0; for (let i=0;i<EMBED_DIM;i++) n += v[i]*v[i];
  n = Math.sqrt(n) || 1;
  const out = new Array(EMBED_DIM); for (let i=0;i<EMBED_DIM;i++) out[i] = v[i]/n;
  return out;
}
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let s=0, na=0, nb=0;
  for (let i=0;i<a.length;i++){ s += a[i]*b[i]; na += a[i]*a[i]; nb += b[i]*b[i]; }
  return s / (Math.sqrt(na)*Math.sqrt(nb) || 1);
}

/* ===================== Chunking ===================== */
function chunkText(text, max=800, overlap=120) {
  const s = String(text || '').replace(/\s+/g,' ').trim();
  if (s.length <= max) return [s];
  const out = [];
  let i = 0;
  while (i < s.length) {
    const end = Math.min(s.length, i + max);
    out.push(s.slice(i, end));
    if (end === s.length) break;
    i = end - overlap;
  }
  return out;
}
function tokenizeForKw(text) {
  return new Set(String(text||'').toLowerCase().split(/[^a-záéíóúüñ0-9_]+/i).filter(w=>w.length>=4));
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2,9); }

/* ===================== Handler ===================== */
const PATHS = {
  working: 'memory/layers/working.json',
  episodic:'memory/layers/episodic.jsonl',
  semantic:'memory/layers/semantic.json',
  skill:   'memory/layers/skill.json'
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Access-Control-Allow-Methods','GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    return res.status(204).end();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  const token  = process.env.GITHUB_TOKEN;
  const repo   = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!projectId || !allowed.length || !token || !repo) return res.status(500).json({ error:'Server not configured' });

  // v47.0 — Auth de servicio (agente/scheduler) además del Firebase del panel.
  const _cronS = process.env.CRON_SECRET || '';
  const _gotC = req.headers['x-cron-secret'] || '';
  let email;
  if (_cronS && _gotC && _gotC === _cronS) {
    email = 'service@system';
  } else {
    const authH = req.headers.authorization || '';
    const m = authH.match(/^Bearer\s+(.+)$/i);
    if (!m) return res.status(401).json({ error:'Missing bearer token' });
    let claims;
    try { claims = await verifyFirebaseIdToken(m[1], projectId); }
    catch (e) { return res.status(401).json({ error:'Invalid token: '+e.message }); }
    email = (claims.email||'').toLowerCase();
    if (!claims.email_verified || !allowed.includes(email)) return res.status(403).json({ error:'Not allowed: '+email });
  }

  const url = new URL(req.url, 'http://x');
  const action = (url.searchParams.get('action')||'').toLowerCase();

  async function readBody() {
    if (req.body && typeof req.body === 'object') return req.body;
    const chunks = []; for await (const c of req) chunks.push(c);
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
  }

  try {
    /* ---- STATS ---- */
    if (action === 'layers' && req.method === 'GET') {
      const [work, ep, sem, sk] = await Promise.all([
        loadJson(repo, branch, PATHS.working, token, { turns: [] }),
        loadJsonl(repo, branch, PATHS.episodic, token),
        loadJson(repo, branch, PATHS.semantic, token, { nodes: [], edges: [], facts: [] }),
        loadJson(repo, branch, PATHS.skill, token, { skills: [] }),
      ]);
      return res.status(200).json({
        ok: true,
        stats: {
          working: work.data.turns.length,
          episodic: ep.items.length,
          semantic_nodes: sem.data.nodes.length,
          semantic_facts: sem.data.facts.length,
          skills: sk.data.skills.length,
          embedding_model: process.env.LOVABLE_API_KEY ? LOVABLE_MODEL : 'hash-fallback',
        },
        working: work.data.turns.slice(-20),
        recent_episodic: ep.items.slice(-12).map(x => ({ id:x.id, text:x.text.slice(0,160), ts:x.ts, meta:x.meta })),
        skills: sk.data.skills.slice(-12),
        semantic_sample: { nodes: sem.data.nodes.slice(0,30), facts: sem.data.facts.slice(-12) }
      });
    }

    /* ---- REMEMBER ---- */
    if (action === 'remember' && req.method === 'POST') {
      const body = await readBody();
      const layer = (body.layer || 'episodic').toLowerCase();
      const text  = String(body.text || '').trim();
      const meta  = body.meta || {};
      if (!text) return res.status(400).json({ error:'Missing text' });

      if (layer === 'working') {
        const cur = await loadJson(repo, branch, PATHS.working, token, { turns: [] });
        cur.data.turns.push({ id: uid(), text, meta, ts: new Date().toISOString(), by: email });
        cur.data.turns = cur.data.turns.slice(-50); // ventana
        await saveJson(repo, branch, PATHS.working, token, cur.data, `mem4: working push (${email})`);
        return res.status(200).json({ ok:true, layer, count: cur.data.turns.length });
      }
      if (layer === 'skill') {
        const cur = await loadJson(repo, branch, PATHS.skill, token, { skills: [] });
        cur.data.skills.push({ id: uid(), name: meta.name || text.slice(0,60), steps: meta.steps || [text], tags: meta.tags || [], ts: new Date().toISOString(), by: email });
        await saveJson(repo, branch, PATHS.skill, token, cur.data, `mem4: skill add (${email})`);
        return res.status(200).json({ ok:true, layer, count: cur.data.skills.length });
      }
      // Episodic (default): chunk + embed + append
      const chunks = chunkText(text);
      const embs = await embedTexts(chunks);
      const cur = await loadJsonl(repo, branch, PATHS.episodic, token);
      const ts = new Date().toISOString();
      // v47.0 — importancia (1-5) y pin: los recuerdos importantes/fijados
      // ganan prioridad en recall y sobreviven a la consolidación.
      const imp = Math.min(5, Math.max(1, parseInt(meta.importance, 10) || 2));
      const added = chunks.map((c, i) => ({
        id: uid(), text: c, embedding: embs[i], meta, ts, by: email,
        imp, ...(meta.pinned ? { pin: true } : {}),
        kws: [...tokenizeForKw(c)].slice(0, 40)
      }));
      const items = [...cur.items, ...added].slice(-5000); // tope
      await saveJsonl(repo, branch, PATHS.episodic, token, items, `mem4: episodic +${added.length} (${email})`);
      return res.status(200).json({ ok:true, layer:'episodic', added: added.length, total: items.length });
    }

    /* ---- RECALL ---- */
    if (action === 'recall' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const k = Math.min(20, parseInt(url.searchParams.get('k') || '8', 10));
      const layer = (url.searchParams.get('layer') || '*').toLowerCase();
      if (!q.trim()) return res.status(400).json({ error:'Missing q' });

      const [qEmb] = await embedTexts([q]);
      const qKw = tokenizeForKw(q);
      const touch = url.searchParams.get('touch') === '1';
      // v47.0 — scoring cognitivo: similitud + keywords + RECENCIA (decae ~30d)
      // + IMPORTANCIA + refuerzo por recuerdos ya evocados (rc) + pin.
      const now = Date.now();
      const recency = (ts, halfDays = 30) => { const d = (now - new Date(ts||0).getTime()) / 86400_000; return Math.exp(-Math.max(0, d) / halfDays); };

      const results = [];
      let epState = null;

      if (layer === '*' || layer === 'episodic') {
        const ep = await loadJsonl(repo, branch, PATHS.episodic, token);
        epState = ep;
        const scored = ep.items.map(it => {
          const vec = cosine(qEmb, it.embedding);
          const kwOverlap = (it.kws||[]).filter(w => qKw.has(w)).length;
          const score = vec * 0.62 + Math.min(1, kwOverlap/4) * 0.20 + recency(it.ts) * 0.10
                      + ((it.imp || 2) / 5) * 0.08 + (it.pin ? 0.15 : 0) + Math.min(0.06, (it.rc || 0) * 0.01);
          return { layer:'episodic', id: it.id, text: it.text, score, vec, kwOverlap, ts: it.ts, meta: it.meta, imp: it.imp || 2, pin: !!it.pin, rc: it.rc || 0 };
        });
        scored.sort((a,b)=>b.score-a.score);
        results.push(...scored.slice(0, k));
      }
      if (layer === '*' || layer === 'semantic') {
        const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
        const facts = sem.data.facts || [];
        // v47.0 — usa embeddings ALMACENADOS; solo embebe los que falten (legado)
        const missing = facts.map((f, i) => f.emb ? null : i).filter(i => i != null);
        let missEmbs = [];
        if (missing.length) { try { missEmbs = await embedTexts(missing.map(i => `${facts[i].subject} ${facts[i].predicate} ${facts[i].object}`)); } catch {} }
        const scored = facts.map((f, i) => {
          const txt = `${f.subject} ${f.predicate} ${f.object}`;
          const emb = f.emb || missEmbs[missing.indexOf(i)] || null;
          const vec = emb ? cosine(qEmb, emb) : 0;
          const kwOverlap = [...tokenizeForKw(txt)].filter(w => qKw.has(w)).length;
          return { layer:'semantic', id:f.id, text:txt, score: vec * 0.78 + Math.min(1, kwOverlap/3) * 0.14 + recency(f.ts, 60) * 0.08, ts:f.ts, meta:{ subject:f.subject, predicate:f.predicate, object:f.object } };
        }).sort((a,b)=>b.score-a.score).slice(0, Math.max(3, Math.floor(k/2)));
        results.push(...scored);
      }
      if (layer === '*' || layer === 'skill') {
        const sk = await loadJson(repo, branch, PATHS.skill, token, { skills: [] });
        const skills = sk.data.skills || [];
        const missing = skills.map((x, i) => x.emb ? null : i).filter(i => i != null);
        let missEmbs = [];
        if (missing.length) { try { missEmbs = await embedTexts(missing.map(i => `${skills[i].name} :: ${(skills[i].steps||[]).join(' ')} :: ${(skills[i].tags||[]).join(' ')}`)); } catch {} }
        const scored = skills.map((x, i) => {
          const emb = x.emb || missEmbs[missing.indexOf(i)] || null;
          const vec = emb ? cosine(qEmb, emb) : 0;
          return { layer:'skill', id:x.id, text:x.name, score: vec * 0.85 + recency(x.ts, 90) * 0.15, ts:x.ts, meta:x };
        }).sort((a,b)=>b.score-a.score).slice(0, 3);
        results.push(...scored);
      }

      results.sort((a,b)=>b.score-a.score);
      const top = results.slice(0, k);
      // v47.0 — REFUERZO: los recuerdos evocados se consolidan (como un humano).
      if (touch && epState) {
        try {
          const topIds = new Set(top.filter(h => h.layer === 'episodic').slice(0, 3).map(h => h.id));
          if (topIds.size) {
            let changed = false;
            for (const it of epState.items) if (topIds.has(it.id)) { it.rc = (it.rc || 0) + 1; it.lr = new Date().toISOString(); changed = true; }
            if (changed) await saveJsonl(repo, branch, PATHS.episodic, token, epState.items, `mem4: reinforce ${topIds.size} (${email})`);
          }
        } catch {}
      }
      return res.status(200).json({ ok:true, q, k, hits: top });
    }

    /* ---- SEMANTIC GRAPH ---- */
    if (action === 'graph' && req.method === 'GET') {
      const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
      return res.status(200).json({ ok:true, ...sem.data });
    }
    if (action === 'link' && req.method === 'POST') {
      const { from, to, rel } = await readBody();
      if (!from || !to) return res.status(400).json({ error:'Missing from/to' });
      const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
      const nodes = new Set(sem.data.nodes.map(n=>n.id));
      if (!nodes.has(from)) sem.data.nodes.push({ id: from });
      if (!nodes.has(to))   sem.data.nodes.push({ id: to });
      sem.data.edges.push({ a: from, b: to, rel: rel || 'related', ts: new Date().toISOString() });
      const _ftxt = `${from} ${rel||'related'} ${to}`;
      let _femb = null; try { [_femb] = await embedTexts([_ftxt]); } catch {}
      sem.data.facts.push({ id: uid(), subject: from, predicate: rel||'related', object: to, ts: new Date().toISOString(), ...(_femb?{emb:_femb}:{}) });
      await saveJson(repo, branch, PATHS.semantic, token, sem.data, `mem4: link (${email})`);
      return res.status(200).json({ ok:true, nodes: sem.data.nodes.length, edges: sem.data.edges.length });
    }

    /* ---- SKILL ---- */
    if (action === 'skill' && req.method === 'POST') {
      const { name, steps, tags } = await readBody();
      if (!name) return res.status(400).json({ error:'Missing name' });
      const cur = await loadJson(repo, branch, PATHS.skill, token, { skills: [] });
      const _stxt = `${name} :: ${(steps||[]).join(' ')} :: ${(tags||[]).join(' ')}`;
      let _semb = null; try { [_semb] = await embedTexts([_stxt]); } catch {}
      cur.data.skills.push({ id: uid(), name, steps: steps||[], tags: tags||[], ts: new Date().toISOString(), by: email, ...(_semb?{emb:_semb}:{}) });
      await saveJson(repo, branch, PATHS.skill, token, cur.data, `mem4: skill add (${email})`);
      return res.status(200).json({ ok:true, count: cur.data.skills.length });
    }

    /* ---- DREAM (REM) ---- */
    if (action === 'dream' && req.method === 'POST') {
      // Compacta episodic: agrupa chunks por keyword dominante y promueve a semantic facts.
      const ep = await loadJsonl(repo, branch, PATHS.episodic, token);
      const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
      const kwCount = new Map();
      for (const it of ep.items) for (const w of (it.kws||[])) kwCount.set(w, (kwCount.get(w)||0)+1);
      const hot = [...kwCount.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 30);
      const existing = new Set(sem.data.nodes.map(n=>n.id));
      for (const [w, c] of hot) {
        if (!existing.has(w)) sem.data.nodes.push({ id: w, value: c });
        sem.data.facts.push({ id: uid(), subject: w, predicate: 'observed_times', object: String(c), ts: new Date().toISOString() });
      }
      await saveJson(repo, branch, PATHS.semantic, token, sem.data, `mem4: dream consolidation (${email})`);
      return res.status(200).json({ ok:true, promoted: hot.length, semantic_nodes: sem.data.nodes.length });
    }

    /* ---- v47.0 REFLECT (consolidación cognitiva) ---- */
    if (action === 'reflect' && req.method === 'POST') {
      // 1) Dedupe de episódicos casi idénticos (cosine > 0.93): conserva el más
      //    reciente/pineado, hereda importancia máxima y suma refuerzos.
      const ep = await loadJsonl(repo, branch, PATHS.episodic, token);
      const items = ep.items.slice();
      const removed = [];
      for (let i = items.length - 1; i >= 0; i--) {
        const a = items[i]; if (!a || a.pin) continue;
        for (let j = i - 1; j >= 0; j--) {
          const b = items[j]; if (!b) continue;
          if (!a.embedding || !b.embedding) continue;
          if (cosine(a.embedding, b.embedding) > 0.93) {
            const keep = (b.pin || new Date(b.ts) >= new Date(a.ts)) ? b : a;
            const drop = keep === b ? a : b;
            keep.imp = Math.max(keep.imp || 2, drop.imp || 2);
            keep.rc  = (keep.rc || 0) + (drop.rc || 0);
            removed.push(drop.id);
            const di = items.indexOf(drop); if (di >= 0) items.splice(di, 1);
            break;
          }
        }
      }
      // 2) Promoción de HECHOS estables a memoria semántica (patrones naturales)
      const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
      const factKey = (f) => `${f.subject}|${f.predicate}|${f.object}`.toLowerCase();
      const existing = new Set((sem.data.facts||[]).map(factKey));
      const FACT_RE = /([A-ZÁÉÍÓÚÑ][\wáéíóúüñ' -]{2,40})\s+(es|son|se llama|prefiere|vive en|trabaja en|le gusta|odia|siempre|nunca|cumple|usa|tiene)\s+([^.;\n]{3,90})/g;
      const newFacts = [];
      for (const it of items) {
        let m; FACT_RE.lastIndex = 0;
        while ((m = FACT_RE.exec(it.text)) && newFacts.length < 25) {
          const f = { id: uid(), subject: m[1].trim(), predicate: m[2].trim(), object: m[3].trim(), ts: it.ts, src: it.id };
          if (existing.has(factKey(f))) continue;
          existing.add(factKey(f));
          newFacts.push(f);
        }
      }
      if (newFacts.length) {
        try { const embs = await embedTexts(newFacts.map(f => `${f.subject} ${f.predicate} ${f.object}`)); newFacts.forEach((f,i)=>{ if (embs[i]) f.emb = embs[i]; }); } catch {}
        sem.data.facts.push(...newFacts);
        const nodeIds = new Set(sem.data.nodes.map(n=>n.id));
        for (const f of newFacts) if (!nodeIds.has(f.subject)) { sem.data.nodes.push({ id: f.subject }); nodeIds.add(f.subject); }
      }
      if (removed.length) await saveJsonl(repo, branch, PATHS.episodic, token, items, `mem4: reflect dedupe -${removed.length} (${email})`);
      if (newFacts.length) await saveJson(repo, branch, PATHS.semantic, token, sem.data, `mem4: reflect +${newFacts.length} hechos (${email})`);
      return res.status(200).json({ ok:true, deduped: removed.length, promoted_facts: newFacts.length, episodic_total: items.length, facts_total: sem.data.facts.length });
    }

    /* ---- FORGET ---- */
    if (action === 'forget' && req.method === 'DELETE') {
      const id = url.searchParams.get('id');
      const layerQ = (url.searchParams.get('layer') || 'episodic').toLowerCase();
      if (!id) return res.status(400).json({ error:'Missing id' });
      if (layerQ === 'semantic') {
        const sem = await loadJson(repo, branch, PATHS.semantic, token, { nodes:[], edges:[], facts:[] });
        const before = sem.data.facts.length;
        sem.data.facts = sem.data.facts.filter(f => f.id !== id);
        await saveJson(repo, branch, PATHS.semantic, token, sem.data, `mem4: forget fact ${id} (${email})`);
        return res.status(200).json({ ok:true, layer:'semantic', remaining: sem.data.facts.length, removed: before - sem.data.facts.length });
      }
      if (layerQ === 'skill') {
        const sk = await loadJson(repo, branch, PATHS.skill, token, { skills: [] });
        const before = sk.data.skills.length;
        sk.data.skills = sk.data.skills.filter(x => x.id !== id);
        await saveJson(repo, branch, PATHS.skill, token, sk.data, `mem4: forget skill ${id} (${email})`);
        return res.status(200).json({ ok:true, layer:'skill', remaining: sk.data.skills.length, removed: before - sk.data.skills.length });
      }
      const ep = await loadJsonl(repo, branch, PATHS.episodic, token);
      const items = ep.items.filter(x => x.id !== id);
      await saveJsonl(repo, branch, PATHS.episodic, token, items, `mem4: forget ${id} (${email})`);
      return res.status(200).json({ ok:true, layer:'episodic', remaining: items.length });
    }

    return res.status(400).json({ error:'Unknown action' });
  } catch (e) {
    console.error('admin-memory-layers error:', e);
    return res.status(e.status || 500).json({ error: e.message });
  }
}
