// /api/_memory-legacy.js — el Cerebro anterior (v40.2–v99), tal cual. Desde la v205 solo se usa en alojamientos SIN disco
// (serverless), donde GitHub es el único almacén posible. En un VPS u ordenador atiende api/memory.js (Memoria 2).
// /api/admin-memory.js — v40.2 BRAIN LIVE
//
// Cambios vs v36:
//  * El cerebro ahora cubre TODO el repo (sin tope artificial de archivos).
//  * Construcción en SHARDS paralelos: el cliente pide /brain_index (rápido)
//    y luego dispara N shards en paralelo (/brain_shard) que se fusionan
//    en vivo en la UI. Cada shard respeta su propio budget y no caduca.
//  * Mantiene el cache persistente repo/memory (brain.cache.json) y
//    rebuild único (action=brain) por compatibilidad.
//  * Nuevo: ?action=activity  → últimos pulsos del agente (heartbeat,
//    scheduled tasks, conversación más reciente) para animar el cerebro
//    en tiempo real (lo que el agente está "pensando" ahora).
//  * Mantiene los endpoints de notas enlazadas: file, backlinks, keywords_of,
//    files_for, open_at, identity, knowledge, ingest.
//
// Auth: Firebase ID token + ADMIN_EMAILS allowlist.

export const config = { runtime: 'nodejs', maxDuration: 60 };

// v47.0 TOTAL RECALL — índice invertido completo, búsqueda full-text real,
// wikilinks/#tags, notas, config de cerebro (pins/alias/ban) e indexado del
// disco local cuando corre en un VPS.
import { isVps as _isVpsRaw } from '../lib/vps-detect.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
const isVpsEnv = () => { try { return _isVpsRaw() || process.env.BYTGON_FORCE_VPS === '1'; } catch { return process.env.BYTGON_FORCE_VPS === '1'; } };
const LOCAL_ROOT = () => process.env.BYTGON_LOCAL_ROOT || process.cwd();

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
      'User-Agent': 'bytgon-brain',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const e = new Error(`GH ${method} ${path} -> ${r.status}: ${typeof data==='string'?data.slice(0,300):data?.message||''}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
async function ghGetFile(repo, branch, path, token) {
  const data = await gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`, { token });
  const content = Buffer.from(data.content || '', 'base64').toString('utf8');
  return { content, sha: data.sha, size: data.size, raw: data };
}
async function ghPutFile(repo, branch, path, contentB64, token, sha, msg) {
  return gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT', token,
    body: { message: msg + ' [skip ci]', content: contentB64, branch, ...(sha?{sha}:{}) }
  });
}
async function ghDeleteFile(repo, branch, path, sha, token, msg) {
  return gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'DELETE', token,
    body: { message: msg + ' [skip ci]', branch, sha }
  });
}
async function ghListDir(repo, branch, path, token) {
  try {
    return await gh(`/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`, { token });
  } catch (e) {
    if (e.status === 404) return [];
    throw e;
  }
}
async function ghTree(repo, branch, token) {
  const ref = await gh(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`, { token });
  const sha = ref.object.sha;
  const tree = await gh(`/repos/${repo}/git/trees/${sha}?recursive=1`, { token });
  return { headSha: sha, tree: tree.tree || [], truncated: !!tree.truncated };
}
async function ghGetBlob(repo, sha, token) {
  const blob = await gh(`/repos/${repo}/git/blobs/${sha}`, { token });
  return Buffer.from(blob.content || '', 'base64').toString('utf8');
}

/* ===================== Tokenization & stopwords ===================== */
const STOPWORDS = new Set((
  "de la que el en y a los del se las por un para con no una su al lo como mas pero sus le ya o este si porque esta entre cuando muy sin sobre tambien me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mi antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros mi mis tu te ti tus ellas nosotras vosostros vosostras os mio mia mios mias tuyo tuya tuyos tuyas suyo suya suyos suyas nuestro nuestra nuestros nuestras vuestro vuestra vuestros vuestras esos esas estoy estas esta estamos estais estan este esten ser fue era son hola pues bien gracias por favor puedes puedo ahora luego siempre nunca hace solo asi cada vez veces dia dias hoy mañana ayer aqui alli alla "+
  "the and for you that this with not but are was were have has had can will would should from your they them their then than there here what when where why how which who whom into onto over under about more most some such only also just like very much many any all our out off too via per once upon while still being been being do does did doing make made make made going get got let let lets get got us he she him her his hers its it's i'm i've i'll we're we've we'll they're they've they'll you're you've you'll one two three new old "+
  "user assistant message messages role content timestamp ts attachments tool tool_calls function arguments name id true false null undefined yes no ok okay http https www com org net file files path json text data response request endpoint api error api call cuenta"
).split(/\s+/).filter(Boolean));

function deaccent(x){ try { return String(x).normalize('NFD').replace(/[\u0300-\u036f]/g,''); } catch { return String(x); } }
function tokenize(text) {
  if (!text) return [];
  const cleaned = String(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[<>{}\[\]()|=\/\\]+/g, ' ')
    .toLowerCase();
  const out = [];
  for (const raw of cleaned.split(/[^a-záéíóúüñ0-9_-]+/i)) {
    if (!raw) continue;
    const w = raw.trim();
    if (w.length < 4 || w.length > 32) continue;
    if (/^\d+$/.test(w)) continue;
    if (STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

function extractMessagesText(jsonStr) {
  try {
    const obj = JSON.parse(jsonStr);
    if (Array.isArray(obj?.messages)) {
      return obj.messages.map(m => ({
        text: typeof m?.content === 'string' ? m.content : (Array.isArray(m?.content) ? m.content.map(c => c?.text||'').join(' ') : ''),
        when: m?.ts || obj?.archived_at || null,
        role: m?.role || ''
      })).filter(x => x.text);
    }
    return [{ text: JSON.stringify(obj).slice(0, 50000), when: null }];
  } catch {
    return [{ text: jsonStr, when: null }];
  }
}

async function conversationSignature(jsonStr) {
  const { createHash } = await import('node:crypto');
  let canonical = '';
  try {
    const obj = JSON.parse(jsonStr);
    if (Array.isArray(obj?.messages)) {
      canonical = obj.messages.map(m => {
        const t = typeof m?.content === 'string' ? m.content
          : Array.isArray(m?.content) ? m.content.map(c=>c?.text||'').join(' ') : '';
        return (m?.role || '?') + '|' + t.trim().toLowerCase().replace(/\s+/g,' ');
      }).filter(Boolean).join('\n');
    } else canonical = jsonStr;
  } catch { canonical = jsonStr; }
  return createHash('sha1').update(canonical).digest('hex');
}

/* ===================== v47.0 — Config del cerebro (memory/brain.config.json) ===================== */
const BRAIN_CONFIG_PATH = 'memory/brain.config.json';
let _cfgCache = { at: 0, val: null };
function normBrainConfig(raw){
  const c = raw && typeof raw === 'object' ? raw : {};
  return {
    pins:    Array.isArray(c.pins)    ? [...new Set(c.pins.map(x=>String(x).toLowerCase().trim()).filter(Boolean))].slice(0,300) : [],
    banned:  Array.isArray(c.banned)  ? [...new Set(c.banned.map(x=>String(x).toLowerCase().trim()).filter(Boolean))].slice(0,800) : [],
    aliases: c.aliases && typeof c.aliases === 'object'
      ? Object.fromEntries(Object.entries(c.aliases).slice(0,300).map(([k,v])=>[String(k).toLowerCase().trim(), String(v).toLowerCase().trim()]).filter(([k,v])=>k&&v&&k!==v))
      : {}
  };
}
async function loadBrainConfig(repo, branch, token, maxAgeMs = 60_000){
  if (_cfgCache.val && Date.now() - _cfgCache.at < maxAgeMs) return _cfgCache.val;
  let val = normBrainConfig(null);
  try { const f = await readFileSmart(repo, branch, BRAIN_CONFIG_PATH, token); val = normBrainConfig(JSON.parse(f.content)); } catch {} /* v92 local-primero */
  _cfgCache = { at: Date.now(), val };
  return val;
}
async function saveBrainConfig(repo, branch, token, cfg, email){
  const clean = normBrainConfig(cfg);
  let sha = null; try { const f = await ghGetFile(repo, branch, BRAIN_CONFIG_PATH, token); sha = f.sha; } catch {}
  await ghPutFile(repo, branch, BRAIN_CONFIG_PATH, Buffer.from(JSON.stringify(clean,null,2)).toString('base64'), token, sha, `brain: config (${email||'panel'})`);
  _cfgCache = { at: Date.now(), val: clean };
  return clean;
}

/* ===================== Index config ===================== */
const SCAN_ROOTS = [
  'history','memory','skills','.skills','prompts','docs','blog',
  'guiones','mejoras','api','assets','scripts','downloads',
  'remotion','remotion-dragon-v1','remotion-test','tmp'
];
const ROOT_FILES_ALLOWED = /\.(json|md|txt|html?|js|ts|jsx|tsx|css|yaml|yml)$/i;
const ALLOWED_EXT        = /\.(json|md|txt|html?|js|ts|jsx|tsx|css|yaml|yml)$/i;
const MAX_BYTES_PER_FILE = 700_000;
const TOP_NODES_DEFAULT  = 400;   // v47.0 — el grafo ya no se limita a 160: por defecto 400, configurable hasta 1500
const TOP_NODES_MAX      = 1500;
const WIKILINK_RE = /\[\[([^\[\]|#]{2,80})(?:\|[^\]]*)?\]\]/g;
const TAG_RE      = /(^|[^\w#&/])#([a-záéíóúüñ][\w-]{2,40})/gi;
const PER_DOC_TOP        = 24;
const CONCURRENCY        = 16;
const SHARD_BUDGET_MS    = 48_000;
const FULL_BUDGET_MS     = 48_000;
const PERSIST_CACHE_PATH = 'memory/brain.cache.json';
const PERSIST_CACHE_MAX_AGE_MS = 30 * 60 * 1000;
const PERSIST_CACHE_HARD_TTL_MS = 24 * 60 * 60 * 1000;

let _memBrain = { at: 0, data: null };
let _memTargets = { at: 0, headSha: null, targets: null };
const MEM_TTL = 3 * 60 * 1000;
const TARGETS_TTL = 60 * 1000;

async function pMap(items, worker, concurrency = CONCURRENCY) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try { out[i] = await worker(items[i], i); }
      catch (e) { out[i] = { __err: e?.message || String(e) }; }
      /* v93 ⚡ RESPIRACIÓN: soltar el event-loop tras CADA elemento — el
         servidor Node es un solo hilo; sin esto, re-indexar congelaba el
         admin y todo el panel. Con esto, Bytgon nunca deja de respirar. */
      await new Promise(r => setImmediate(r));
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return out;
}

async function listTargets(repo, branch, token) {
  if (_memTargets.targets && (Date.now() - _memTargets.at) < TARGETS_TTL) return _memTargets;
  const { tree, headSha, truncated } = await ghTree(repo, branch, token);
  const targets = tree.filter(t => {
    if (t.type !== 'blob') return false;
    if ((t.size || 0) >= MAX_BYTES_PER_FILE) return false;
    if (!ALLOWED_EXT.test(t.path)) return false;
    if (!t.path.includes('/')) return ROOT_FILES_ALLOWED.test(t.path);
    return SCAN_ROOTS.some(r => t.path === r || t.path.startsWith(r + '/'));
  }).sort((a,b) => {
    const ra = a.path.startsWith('history/') || a.path.startsWith('memory/') ? 0 : 1;
    const rb = b.path.startsWith('history/') || b.path.startsWith('memory/') ? 0 : 1;
    if (ra !== rb) return ra - rb;
    return b.path.localeCompare(a.path);
  }).map(t => ({ path: t.path, sha: t.sha, size: t.size || 0 }));
  // v47.0 — En VPS también se indexa el DISCO LOCAL del proyecto (archivos aún
  // no commiteados, subidas, notas locales…). El repo manda si la ruta coincide.
  if (isVpsEnv()) {
    try {
      const locals = await listLocalTargets();
      const have = new Set(targets.map(t => t.path));
      for (const lt of locals) if (!have.has(lt.path)) targets.push(lt);
    } catch (e) { console.warn('vps local scan failed:', e.message); }
  }
  _memTargets = { at: Date.now(), headSha, targets, truncated };
  return _memTargets;
}

/* v47.0 — Walk del disco local (solo VPS): mismos roots/extensiones que el repo. */
const LOCAL_SKIP = new Set(['node_modules','.git','.next','dist','build','.vercel','.cache']);
async function listLocalTargets(){
  const root = LOCAL_ROOT();
  const out = [];
  async function walk(rel){
    const abs = path.join(root, rel);
    let entries; try { entries = await fsp.readdir(abs, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (out.length >= 4000) return;
      const name = ent.name;
      if (name.startsWith('.env')) continue;
      const relPath = rel ? rel + '/' + name : name;
      if (ent.isDirectory()) {
        if (LOCAL_SKIP.has(name) || name.startsWith('.')) { if (name !== '.skills') continue; }
        if (!rel && !SCAN_ROOTS.includes(name) && name !== '.skills') continue;
        await walk(relPath);
      } else if (ent.isFile()) {
        if (!rel && !ROOT_FILES_ALLOWED.test(name)) continue;
        if (rel && !ALLOWED_EXT.test(name)) continue;
        let st; try { st = await fsp.stat(abs); } catch { continue; }
        if (st.size >= MAX_BYTES_PER_FILE || st.size === 0) continue;
        out.push({ path: relPath, sha: null, size: st.size, local: true, mtime: st.mtimeMs });
      }
    }
  }
  await walk('');
  return out;
}
async function readTargetBlob(repo, token, f){
  if (f.local) return await fsp.readFile(path.join(LOCAL_ROOT(), f.path), 'utf8');
  /* v92 — incluso los targets "del repo": en el VPS el disco ES la central */
  if (isVpsEnv()) {
    try { const abs = path.join(LOCAL_ROOT(), f.path);
      const st = await fsp.stat(abs);
      if (st.isFile() && st.size < MAX_BYTES_PER_FILE) return await fsp.readFile(abs, 'utf8'); } catch {}
  }
  return await ghGetBlob(repo, f.sha, token);
}

/* ═══ v92 ⚡ DOCTRINA LOCAL-PRIMERO (central=VPS ⇒ GitHub solo si el disco
   no tiene el archivo). SOLO para LECTURAS — los sha de escritura a GitHub
   siguen pidiéndose a GitHub (cero contaminación de los PUT). ═══ */
async function readFileSmart(repo, branch, p, token) {
  if (isVpsEnv()) {
    try {
      const abs = path.join(LOCAL_ROOT(), p);
      const st = await fsp.stat(abs);
      if (st.isFile()) {
        const content = await fsp.readFile(abs, 'utf8');
        return { content, sha: 'local:' + Math.round(st.mtimeMs), size: st.size, local: true };
      }
    } catch {}
  }
  return await ghGetFile(repo, branch, p, token);
}
async function listDirSmart(repo, branch, p, token) {
  if (isVpsEnv()) {
    try {
      const abs = path.join(LOCAL_ROOT(), p);
      const ents = await fsp.readdir(abs, { withFileTypes: true });
      return ents.map(e => ({ name: e.name, path: (p ? p + '/' : '') + e.name, type: e.isDirectory() ? 'dir' : 'file' }));
    } catch {}
  }
  return await ghListDir(repo, branch, p, token);
}

async function loadPersistentCache(repo, branch, token) {
  try {
    const f = await readFileSmart(repo, branch, PERSIST_CACHE_PATH, token); /* v92 local-primero */
    return { data: JSON.parse(f.content), sha: f.sha };
  } catch (e) {
    if (e.status === 404) return { data: null, sha: null };
    return { data: null, sha: null, error: e.message };
  }
}
async function savePersistentCache(repo, branch, token, data, email) {
  try {
    const cur = await loadPersistentCache(repo, branch, token);
    const b64 = Buffer.from(JSON.stringify(data), 'utf8').toString('base64');
    await ghPutFile(repo, branch, PERSIST_CACHE_PATH, b64, token, cur.sha, `brain: cache (${email||'system'})`);
  } catch (e) {
    console.error('brain cache save failed:', e.message);
  }
}

/* Procesa una lista (sub)conjunto de targets y devuelve estructuras parciales fusionables */
async function processTargets(repo, token, targets, budgetMs = SHARD_BUDGET_MS) {
  const startedAt = Date.now();
  const freq = new Map();
  const occurrences = new Map();
  const cooc = new Map();
  const fileIndex = new Map();
  const seenSigs = new Map();
  const duplicates = [];
  // v47.0 — índice invertido COMPLETO (palabra → archivos con conteo) + wikilinks + #tags
  const inv = new Map();       // word -> Map(path -> count)
  const wikilinks = new Map(); // name -> Set(path)
  const tags = new Map();      // tag  -> Set(path)
  let processed = 0, aborted = false;

  await pMap(targets, async (f) => {
    if (aborted) return;
    if (Date.now() - startedAt > budgetMs) { aborted = true; return; }
    let raw;
    try { raw = await readTargetBlob(repo, token, f); } catch { return; }

    if (f.path.startsWith('history/') && f.path.endsWith('.json')) {
      const sig = await conversationSignature(raw);
      const prev = seenSigs.get(sig);
      if (prev) { duplicates.push({ path: f.path, dup_of: prev }); return; }
      seenSigs.set(sig, f.path);
    }

    const chunks = f.path.endsWith('.json') ? extractMessagesText(raw) : [{ text: raw, when: null }];
    const docFreq = new Map();
    const docSnippets = new Map();
    for (const ch of chunks) {
      const tokens = tokenize(ch.text);
      const localCount = new Map();
      for (const w of tokens) localCount.set(w, (localCount.get(w)||0)+1);
      for (const [w,c] of localCount) {
        docFreq.set(w, (docFreq.get(w)||0)+c);
        if (!docSnippets.has(w)) {
          const re = new RegExp('(.{0,60})\\b' + w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '\\b(.{0,80})', 'i');
          const m = ch.text.match(re);
          let line = 1;
          const lineRe = new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&') + '\\b', 'i');
          const idx = raw.search(lineRe);
          if (idx >= 0) line = raw.slice(0, idx).split('\n').length;
          if (m) docSnippets.set(w, { snippet: m[0].trim().slice(0,220), when: ch.when, line });
          else   docSnippets.set(w, { snippet: ch.text.slice(0,180),     when: ch.when, line });
        }
      }
    }
    const tsMatch = f.path.match(/(\d{4}-\d{2}-\d{2})(?:T(\d{2})-(\d{2})-(\d{2}))?/);
    const fileWhen = tsMatch ? (tsMatch[2] ? `${tsMatch[1]}T${tsMatch[2]}:${tsMatch[3]}:${tsMatch[4]}Z` : tsMatch[1]) : null;

    const fileKws = new Set();
    for (const [w,c] of docFreq) {
      freq.set(w, (freq.get(w)||0)+c);
      fileKws.add(w);
      // v47.0 — invertido completo: TODAS las palabras quedan localizables
      let im = inv.get(w); if (!im) { im = new Map(); inv.set(w, im); }
      im.set(f.path, c);
      let arr = occurrences.get(w);
      if (!arr) { arr = []; occurrences.set(w, arr); }
      if (arr.length < 120) {
        const sn = docSnippets.get(w);
        arr.push({ path: f.path, when: sn?.when||fileWhen, snippet: sn?.snippet||'', count: c, line: sn?.line||1, ...(f.local?{src:'vps'}:{}) });
      }
    }
    // v47.0 — [[wikilinks]] y #tags como neuronas de primera clase (md/txt/html)
    if (/\.(md|txt|html?)$/i.test(f.path)) {
      let m;
      WIKILINK_RE.lastIndex = 0;
      while ((m = WIKILINK_RE.exec(raw))) {
        const name = m[1].trim().toLowerCase();
        if (!name) continue;
        let st = wikilinks.get(name); if (!st) { st = new Set(); wikilinks.set(name, st); }
        st.add(f.path);
      }
      TAG_RE.lastIndex = 0;
      while ((m = TAG_RE.exec(raw))) {
        const tg = m[2].toLowerCase();
        let st = tags.get(tg); if (!st) { st = new Set(); tags.set(tg, st); }
        st.add(f.path);
      }
    }
    fileIndex.set(f.path, { keywords: [...fileKws], when: fileWhen, kwc: fileKws.size, ...(f.local?{src:'vps'}:{}) });

    const top = [...docFreq.entries()].sort((a,b)=>b[1]-a[1]).slice(0, PER_DOC_TOP).map(x=>x[0]);
    for (let i=0;i<top.length;i++) for (let j=i+1;j<top.length;j++) {
      const a=top[i], b=top[j];
      const key = a<b ? `${a}|${b}` : `${b}|${a}`;
      cooc.set(key, (cooc.get(key)||0)+1);
    }
    processed++;
  }, CONCURRENCY);

  const invOut = {};
  for (const [w, im] of inv) invOut[w] = [...im.entries()];
  return {
    freq: Object.fromEntries(freq),
    occurrences: Object.fromEntries(occurrences),
    cooc: Object.fromEntries(cooc),
    files: Object.fromEntries(fileIndex),
    inv: invOut,
    wl: Object.fromEntries([...wikilinks.entries()].map(([k,v])=>[k,[...v]])),
    tags: Object.fromEntries([...tags.entries()].map(([k,v])=>[k,[...v]])),
    duplicates,
    stats: { processed, requested: targets.length, partial: aborted, build_ms: Date.now()-startedAt }
  };
}

/* Reduce N shards parciales a la forma final que usa el cliente.
 * v47.0 — Ya NO se pierde nada: además de los nodos del grafo (top N
 * configurable + pins + tags + wikilinks), se emite un ÍNDICE INVERTIDO
 * COMPLETO (cada palabra → archivos y conteos) y el listado íntegro de
 * archivos, de modo que la búsqueda encuentra cualquier término aunque no
 * esté entre los nodos dibujados. Config (pins/alias/ban) aplicada aquí. */
function finalizePartials(partials, headSha, generatedAt, opts = {}) {
  const cfg = normBrainConfig(opts.config);
  const nodesTop = Math.min(TOP_NODES_MAX, Math.max(40, parseInt(opts.nodesTop, 10) || TOP_NODES_DEFAULT));
  const freq = new Map(), cooc = new Map(), occurrences = new Map(), files = new Map();
  const inv = new Map(), wl = new Map(), tags = new Map();
  const duplicates = []; let processed = 0, requested = 0, partial = false;
  const alias = (w) => cfg.aliases[w] || w;
  for (const p of partials) {
    if (!p || p.__err) continue;
    for (const [w0,c] of Object.entries(p.freq||{})) { const w = alias(w0); if (cfg.banned.includes(w)) continue; freq.set(w, (freq.get(w)||0)+c); }
    for (const [k,v] of Object.entries(p.cooc||{})) {
      let [a,b] = k.split('|'); a = alias(a); b = alias(b);
      if (a === b || cfg.banned.includes(a) || cfg.banned.includes(b)) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      cooc.set(key, (cooc.get(key)||0)+v);
    }
    for (const [w0,arr] of Object.entries(p.occurrences||{})) {
      const w = alias(w0); if (cfg.banned.includes(w)) continue;
      let cur = occurrences.get(w); if (!cur) { cur=[]; occurrences.set(w,cur); }
      for (const h of arr) if (cur.length < 200) cur.push(h);
    }
    for (const [path,info] of Object.entries(p.files||{})) files.set(path, info);
    for (const [w0,pairs] of Object.entries(p.inv||{})) {
      const w = alias(w0); if (cfg.banned.includes(w)) continue;
      let im = inv.get(w); if (!im) { im = new Map(); inv.set(w, im); }
      for (const [pth,c] of pairs) im.set(pth, (im.get(pth)||0)+c);
    }
    for (const [name,paths] of Object.entries(p.wl||{})) { let st = wl.get(name); if (!st) { st = new Set(); wl.set(name, st); } for (const pt of paths) st.add(pt); }
    for (const [tg,paths] of Object.entries(p.tags||{})) { let st = tags.get(tg); if (!st) { st = new Set(); tags.set(tg, st); } for (const pt of paths) st.add(pt); }
    for (const d of (p.duplicates||[])) duplicates.push(d);
    processed += p.stats?.processed||0;
    requested += p.stats?.requested||0;
    if (p.stats?.partial) partial = true;
  }
  // Nodos: top N por frecuencia + pins SIEMPRE + tags/wikilinks más citados
  const sorted = [...freq.entries()].sort((a,b)=>b[1]-a[1]);
  const nodes = sorted.slice(0, nodesTop).map(([k,v])=>({id:k,value:v}));
  const nodeSet = new Set(nodes.map(n=>n.id));
  for (const pin of cfg.pins) {
    if (!nodeSet.has(pin)) { nodes.push({ id: pin, value: freq.get(pin)||1, pin: true }); nodeSet.add(pin); }
    else { const n = nodes.find(x=>x.id===pin); if (n) n.pin = true; }
  }
  const tagNodes = [...tags.entries()].sort((a,b)=>b[1].size-a[1].size).slice(0, 40)
    .map(([tg,st])=>({ id:'#'+tg, value: st.size*3, t:'tag' }));
  const wlNodes = [...wl.entries()].sort((a,b)=>b[1].size-a[1].size).slice(0, 40)
    .map(([nm,st])=>({ id:'[['+nm+']]', value: st.size*3, t:'wl' }));
  for (const n of [...tagNodes, ...wlNodes]) { if (!nodeSet.has(n.id)) { nodes.push(n); nodeSet.add(n.id); } }
  // Aristas: co-ocurrencia entre nodos + tag/wl → sus keywords top compartidas
  const edges = [];
  for (const [k,v] of cooc) {
    if (v < 2) continue;
    const [a,b] = k.split('|');
    if (nodeSet.has(a) && nodeSet.has(b)) edges.push({ a, b, w: v });
  }
  const fileTopKw = new Map(); // path -> top kw en nodos
  for (const [w, im] of inv) { if (!nodeSet.has(w)) continue; for (const [pth,c] of im) { const cur = fileTopKw.get(pth); if (!cur || c > cur.c) fileTopKw.set(pth, { w, c }); } }
  for (const n of [...tagNodes, ...wlNodes]) {
    const st = n.t === 'tag' ? tags.get(n.id.slice(1)) : wl.get(n.id.slice(2,-2));
    const linked = new Map();
    for (const pth of (st||[])) { const top = fileTopKw.get(pth); if (top) linked.set(top.w, (linked.get(top.w)||0)+1); }
    for (const [w,c] of [...linked.entries()].sort((a,b)=>b[1]-a[1]).slice(0,4)) edges.push({ a: n.id, b: w, w: c+1 });
  }
  edges.sort((x,y)=>y.w-x.w);
  const trimmedEdges = edges.slice(0, 2600);
  const occOut = {};
  for (const n of nodes) {
    const arr = (occurrences.get(n.id)||[]).sort((a,b)=>(b.count||0)-(a.count||0)).slice(0, 50);
    if (arr.length) occOut[n.id] = arr;
  }
  // v47.0 — files COMPLETO (antes se filtraba a keywords del top y se perdían archivos)
  const fileIndexOut = {};
  const pathsArr = [...files.keys()].sort();
  const pathIdx = new Map(pathsArr.map((p,i)=>[p,i]));
  for (const [p,info] of files) {
    fileIndexOut[p] = { when: info.when || null, kwc: info.kwc || (info.keywords||[]).length, ...(info.src?{src:info.src}:{}) };
  }
  // Índice invertido compacto y serializable: word -> {c: total, f: [[pathIdx,count]…60]}
  const words = {};
  for (const [w, im] of inv) {
    const total = freq.get(w) || 0;
    const refs = [...im.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 60)
      .map(([pth,c]) => [pathIdx.get(pth), c]).filter(x => x[0] != null);
    words[w] = { c: total, f: refs };
  }
  const index = {
    paths: pathsArr,
    words,
    tags: Object.fromEntries([...tags.entries()].map(([k,v])=>[k, [...v].map(p=>pathIdx.get(p)).filter(x=>x!=null).slice(0,60)])),
    wl:   Object.fromEntries([...wl.entries()].map(([k,v])=>[k, [...v].map(p=>pathIdx.get(p)).filter(x=>x!=null).slice(0,60)]))
  };
  const coocTop = [...cooc.entries()].filter(([,v])=>v>=2).sort((a,b)=>b[1]-a[1]).slice(0, 9000);
  return {
    nodes, edges: trimmedEdges, occurrences: occOut, files: fileIndexOut, duplicates,
    index, coocTop, config: cfg, nodes_top: nodesTop,
    stats: {
      scanned_files: processed, requested_files: requested, duplicates: duplicates.length,
      unique_words: freq.size, indexed_words: Object.keys(words).length,
      total_files: pathsArr.length, tags: Object.keys(index.tags).length, wikilinks: Object.keys(index.wl).length,
      total_edges: edges.length, head_sha: headSha,
      partial, generated_at: generatedAt || new Date().toISOString()
    }
  };
}

/* v47.0 — Regenera nodos/aristas a OTRO tamaño desde un cerebro ya construido
 * (sin re-escanear el repo): usa index.words + coocTop guardados en caché. */
function reshapeBrain(data, nodesTop, cfg) {
  if (!data?.index?.words || !Array.isArray(data.coocTop)) return data;
  const config = normBrainConfig(cfg || data.config);
  const N = Math.min(TOP_NODES_MAX, Math.max(40, parseInt(nodesTop, 10) || data.nodes_top || TOP_NODES_DEFAULT));
  const entries = Object.entries(data.index.words).filter(([w]) => !config.banned.includes(w));
  entries.sort((a,b)=>b[1].c-a[1].c);
  const nodes = entries.slice(0, N).map(([w,v])=>({ id:w, value:v.c }));
  const nodeSet = new Set(nodes.map(n=>n.id));
  for (const pin of config.pins) if (!nodeSet.has(pin) && data.index.words[pin]) { nodes.push({ id:pin, value:data.index.words[pin].c, pin:true }); nodeSet.add(pin); }
  for (const n of (data.nodes||[])) if (n.t && !nodeSet.has(n.id)) { nodes.push(n); nodeSet.add(n.id); }
  const edges = [];
  for (const [k,v] of data.coocTop) { const [a,b]=k.split('|'); if (nodeSet.has(a)&&nodeSet.has(b)) edges.push({a,b,w:v}); }
  for (const e of (data.edges||[])) if ((e.a.startsWith('#')||e.a.startsWith('[[')) && nodeSet.has(e.a) && nodeSet.has(e.b)) edges.push(e);
  edges.sort((x,y)=>y.w-x.w);
  return { ...data, nodes, edges: edges.slice(0, 2600), nodes_top: N };
}

/* v47.0 — Reconstruye keywords por archivo desde el índice invertido (memo). */
/* v99 ⚡ RESPIRA: la primera construcción del mapa palabra→archivo
   recorría TODAS las postings del índice + ordenaba cada archivo en un
   solo bloque síncrono (segundos con índices grandes) → abrir un
   archivo en el Cerebro podía tumbar el panel entero. Ahora es async
   con respiración cada 8000 postings, y sigue memoizada (1 sola vez). */
async function fileKwMap(data){
  if (data.__fileKw) return data.__fileKw;
  if (data.__fileKwBuilding) { /* otra petición ya la construye: espera ligera */
    while (data.__fileKwBuilding && !data.__fileKw) await new Promise(r => setTimeout(r, 60));
    if (data.__fileKw) return data.__fileKw;
  }
  data.__fileKwBuilding = true;
  try {
    const m = new Map();
    const paths = data.index?.paths || [];
    let n = 0;
    for (const [w, info] of Object.entries(data.index?.words || {})) {
      for (const [pi, c] of (info.f || [])) {
        const pth = paths[pi]; if (!pth) continue;
        let arr = m.get(pth); if (!arr) { arr = []; m.set(pth, arr); }
        arr.push([w, c]);
        if ((++n & 8191) === 0) await new Promise(r => setImmediate(r));
      }
    }
    let s = 0;
    for (const arr of m.values()) { arr.sort((a,b)=>b[1]-a[1]);
      if ((++s & 255) === 0) await new Promise(r => setImmediate(r)); }
    data.__fileKw = m;
    return m;
  } finally { data.__fileKwBuilding = false; }
}

/* ===================== v47.0 — BÚSQUEDA FULL-TEXT REAL (exportada) =====================
 * Encuentra CUALQUIER término en TODO lo indexado: conversaciones, archivos,
 * memoria (log/capas/notas) y disco local del VPS. Ranking tf·idf con boosts,
 * snippets reales con línea, frases exactas, acento-insensible.  */
export async function brainSearchCore({ repo, branch, token, q, k = 20, scope = 'all', budgetMs = 18_000, brainData = null }) {
  const t0 = Date.now();
  repo = repo || process.env.GITHUB_REPO; branch = branch || process.env.GITHUB_BRANCH || 'main'; token = token || process.env.GITHUB_TOKEN;
  const query = String(q || '').trim();
  if (!query) return { hits: [], took_ms: 0, note: 'consulta vacía' };
  let data = brainData;
  if (!data) {
    if (_memBrain.data && (Date.now() - _memBrain.at) < MEM_TTL) data = _memBrain.data;
    else { const per = await loadPersistentCache(repo, branch, token); if (per.data) { _memBrain = { at: Date.now(), data: per.data }; data = per.data; } }
  }
  const rawToks = deaccent(query.toLowerCase()).split(/[^a-z0-9ñ_-]+/).filter(t => t.length >= 2);
  const toks = tokenize(query);
  const useToks = toks.length ? toks : rawToks;
  const phrase = query.length >= 6 && /\s/.test(query) ? deaccent(query.toLowerCase()) : null;
  const hits = [];
  const paths = data?.index?.paths || [];
  const words = data?.index?.words || {};
  const N = Math.max(1, paths.length);

  // 1) Candidatos por índice invertido (exacto + prefijo + subcadena)
  const fileScore = new Map();
  const matchedWords = [];
  if (Object.keys(words).length) {
    const wordKeys = Object.keys(words);
    for (const tok of useToks) {
      const dTok = deaccent(tok);
      let matched = words[tok] ? [tok] : [];
      if (!matched.length) {
        matched = wordKeys.filter(w => { const dw = deaccent(w); return dw.startsWith(dTok) || (dTok.length >= 5 && dw.includes(dTok)); }).slice(0, 12);
      }
      for (const w of matched) {
        matchedWords.push(w);
        const info = words[w];
        const idf = Math.log(1 + N / Math.max(1, info.f.length));
        for (const [pi, c] of info.f) {
          const pth = paths[pi]; if (!pth) continue;
          let boost = 1;
          if (pth.startsWith('memory/notes/')) boost = 2.0;
          else if (pth.startsWith('memory/')) boost = 1.6;
          else if (pth.startsWith('history/')) boost = 1.3;
          if (deaccent(pth.toLowerCase()).includes(dTok)) boost *= 1.8;
          const prev = fileScore.get(pth) || 0;
          fileScore.set(pth, prev + Math.log(1 + c) * idf * boost * (w === tok ? 1 : 0.65));
        }
      }
    }
  }
  let candidates = [...fileScore.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 14).map(([pth, score]) => ({ path: pth, score }));

  // 2) Fallback en vivo si el índice no aporta candidatos (palabra <4 chars, cerebro sin construir…)
  let liveFallback = false;
  if (!candidates.length) {
    liveFallback = true;
    try {
      const idx = await listTargets(repo, branch, token);
      const prio = idx.targets.filter(t => t.path.startsWith('memory/') || t.path.startsWith('history/') || t.path.startsWith('docs/')).slice(0, 60);
      candidates = prio.map(t => ({ path: t.path, score: 0.1, _t: t }));
    } catch {}
  }

  // 3) Abrir candidatos y extraer snippets reales con línea
  const idxTargets = liveFallback ? null : (await listTargets(repo, branch, token).catch(() => null));
  const targetByPath = new Map((idxTargets?.targets || []).map(t => [t.path, t]));
  const tokRes = useToks.map(t => new RegExp(deaccent(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  await pMap(candidates, async (cand) => {
    if (Date.now() - t0 > budgetMs) return;
    const t = cand._t || targetByPath.get(cand.path) || null;
    let raw;
    try {
      if (t) raw = await readTargetBlob(repo, token, t);
      else if (isVpsEnv() && fs.existsSync(path.join(LOCAL_ROOT(), cand.path))) raw = await fsp.readFile(path.join(LOCAL_ROOT(), cand.path), 'utf8');
      else raw = (await ghGetFile(repo, branch, cand.path, token)).content;
    } catch { return; }
    const dRaw = deaccent(raw.toLowerCase());
    const isConv = cand.path.startsWith('history/') && cand.path.endsWith('.json');
    const pieces = isConv ? extractMessagesText(raw) : [{ text: raw, when: null, role: null }];
    let found = 0;
    for (const piece of pieces) {
      if (found >= 3) break;
      const dPiece = deaccent(String(piece.text || '').toLowerCase());
      let pos = -1; let matchedTok = null;
      if (phrase && dPiece.includes(phrase)) { pos = dPiece.indexOf(phrase); matchedTok = phrase; }
      else { for (const re of tokRes) { const m = dPiece.match(re); if (m) { pos = m.index; matchedTok = m[0]; break; } } }
      if (pos < 0) continue;
      const snippet = String(piece.text).slice(Math.max(0, pos - 70), pos + 150).replace(/\s+/g, ' ').trim();
      let line = 1;
      const gpos = dRaw.indexOf(deaccent(String(piece.text).slice(pos, pos + Math.min(40, matchedTok.length + 20)).toLowerCase()));
      if (gpos >= 0) line = raw.slice(0, gpos).split('\n').length;
      hits.push({
        kind: isConv ? 'conversation' : (cand.path.startsWith('memory/notes/') ? 'note' : cand.path.startsWith('memory/') ? 'memory' : 'file'),
        path: cand.path, line, snippet: snippet.slice(0, 240),
        when: piece.when || data?.files?.[cand.path]?.when || null,
        ...(piece.role ? { role: piece.role } : {}),
        score: Math.round((cand.score + (phrase && matchedTok === phrase ? 3 : 0)) * 100) / 100,
        ...(t?.local || data?.files?.[cand.path]?.src === 'vps' ? { src: 'vps' } : {})
      });
      found++;
    }
  }, 6);

  // 4) Capas de memoria (episodic/semantic/skill) por solape de keywords — barato y siempre disponible
  if (scope === 'all' || scope === 'memory') {
    try {
      const ep = await readFileSmart(repo, branch, 'memory/layers/episodic.jsonl', token).catch(() => null); /* v92 */
      if (ep?.content) {
        const qset = new Set(useToks.map(deaccent));
        const lines = ep.content.split('\n').filter(Boolean);
        const scored = [];
        for (const ln of lines) {
          let it; try { it = JSON.parse(ln); } catch { continue; }
          const kws = (it.kws || []).map(deaccent);
          const overlap = kws.filter(w => qset.has(w) || [...qset].some(t => w.startsWith(t))).length;
          const inText = phrase ? deaccent(String(it.text||'').toLowerCase()).includes(phrase) : false;
          if (overlap || inText) scored.push({ it, sc: overlap + (inText ? 3 : 0) + (it.imp || 0) * 0.15 + (it.pin ? 0.5 : 0) });
        }
        scored.sort((a,b)=>b.sc-a.sc);
        for (const { it, sc } of scored.slice(0, 5)) {
          hits.push({ kind: 'layer:episodic', id: it.id, snippet: String(it.text||'').slice(0, 240), when: it.ts, score: Math.round(sc*100)/100, imp: it.imp || 2, pin: !!it.pin });
        }
      }
      const sem = await readFileSmart(repo, branch, 'memory/layers/semantic.json', token).catch(() => null); /* v92 */
      if (sem?.content) {
        const g = JSON.parse(sem.content);
        const qset = new Set(useToks.map(deaccent));
        for (const f of (g.facts || [])) {
          const txt = `${f.subject} ${f.predicate} ${f.object}`;
          const dTxt = deaccent(txt.toLowerCase());
          if ([...qset].some(t => dTxt.includes(t))) hits.push({ kind: 'layer:semantic', id: f.id, snippet: txt.slice(0, 200), when: f.ts, score: 1.4 });
          if (hits.filter(h=>h.kind==='layer:semantic').length >= 4) break;
        }
      }
      const sk = await readFileSmart(repo, branch, 'memory/layers/skill.json', token).catch(() => null); /* v92 */
      if (sk?.content) {
        const g = JSON.parse(sk.content);
        const qset = [...new Set(useToks.map(deaccent))];
        for (const skl of (g.skills || [])) {
          const txt = `${skl.name} ${(skl.tags||[]).join(' ')} ${(skl.steps||[]).join(' ')}`;
          const dTxt = deaccent(txt.toLowerCase());
          if (qset.some(t => dTxt.includes(t))) hits.push({ kind: 'layer:skill', id: skl.id, snippet: `🛠 ${skl.name} — ${(skl.steps||[]).slice(0,2).join(' · ')}`.slice(0, 220), when: skl.ts, score: 1.6 });
          if (hits.filter(h=>h.kind==='layer:skill').length >= 3) break;
        }
      }
    } catch {}
  }
  hits.sort((a,b)=>b.score-a.score);
  return {
    hits: hits.slice(0, Math.min(60, Math.max(1, k))),
    took_ms: Date.now() - t0,
    matched_words: [...new Set(matchedWords)].slice(0, 30),
    live_fallback: liveFallback,
    indexed: !!data
  };
}

/* ===================== Activity (live pulse) ===================== */
async function readActivity(repo, branch, token) {
  const out = { ticks: [], heartbeat: null, last_conv: null, keywords: [] };
  try {
    const f = await readFileSmart(repo, branch, '.skills/scheduled.json', token); /* v92 */
    const o = JSON.parse(f.content);
    out.heartbeat = (o._meta||o.meta||{}).last_tick_at || null;
  } catch {}
  try {
    const f = await readFileSmart(repo, branch, '.skills/scheduled.log.json', token); /* v92 */
    const arr = JSON.parse(f.content);
    if (Array.isArray(arr)) out.ticks = arr.slice(-20).reverse();
  } catch {}
  // Most recent history conversation → last assistant/user message + extracted keywords
  try {
    const list = await listDirSmart(repo, branch, 'history', token); /* v92 */
    if (Array.isArray(list)) {
      const files = list.filter(x => x.type==='file' && x.name.endsWith('.json'))
        .sort((a,b)=> b.name.localeCompare(a.name)).slice(0,1);
      if (files[0]) {
        const f = await readFileSmart(repo, branch, files[0].path, token); /* v92 */
        const o = JSON.parse(f.content);
        const msgs = Array.isArray(o?.messages) ? o.messages.slice(-3) : [];
        const text = msgs.map(m => typeof m?.content==='string'?m.content:'').join(' ');
        out.last_conv = { path: files[0].path, when: o?.archived_at || null,
          last: msgs.map(m => ({ role: m?.role||'?', text: (typeof m?.content==='string'?m.content:'').slice(0,300) })) };
        out.keywords = [...new Set(tokenize(text))].slice(0, 14);
      }
    }
  } catch {}
  return out;
}

/* ===================== Handler ===================== */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed  = (process.env.ADMIN_EMAILS || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  const token    = process.env.GITHUB_TOKEN;
  const repo     = process.env.GITHUB_REPO;
  const branch   = process.env.GITHUB_BRANCH || 'main';
  if (!projectId || !allowed.length || !token || !repo) {
    return res.status(500).json({ error: 'Server not configured. Missing env vars.' });
  }
  // v47.0 — Auth de servicio (agente/scheduler) además del Firebase del panel.
  const cronSecret = process.env.CRON_SECRET || '';
  const gotCron = req.headers['x-cron-secret'] || '';
  let email = 'service@system';
  if (!(cronSecret && gotCron && gotCron === cronSecret)) {
    const authH = req.headers.authorization || '';
    const m = authH.match(/^Bearer\s+(.+)$/i);
    if (!m) return res.status(401).json({ error: 'Missing bearer token' });
    let claims;
    try { claims = await verifyFirebaseIdToken(m[1], projectId); }
    catch (e) { return res.status(401).json({ error: 'Invalid token: ' + e.message }); }
    email = (claims.email || '').toLowerCase();
    if (!claims.email_verified || !allowed.includes(email)) return res.status(403).json({ error: 'Not allowed: ' + email });
  }

  const url = new URL(req.url, 'http://x');
  const action = (url.searchParams.get('action') || '').toLowerCase();

  async function readBody() {
    if (req.body && typeof req.body === 'object') return req.body;
    const chunks = []; for await (const c of req) chunks.push(c);
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
  }
  async function ensureBrain() {
    if (_memBrain.data && (Date.now() - _memBrain.at) < MEM_TTL) return _memBrain.data;
    const persisted = await loadPersistentCache(repo, branch, token);
    if (persisted.data) { _memBrain = { at: Date.now(), data: persisted.data }; return persisted.data; }
    return null;
  }

  try {
    /* ---------- BRAIN (single-shot, cache-friendly) ---------- */
    if (action === 'brain' && req.method === 'GET') {
      const force = url.searchParams.get('force') === '1';
      const wantNodes = url.searchParams.get('nodes');
      if (!force && _memBrain.data && (Date.now()-_memBrain.at) < MEM_TTL) {
        const out = wantNodes ? reshapeBrain(_memBrain.data, wantNodes, await loadBrainConfig(repo, branch, token)) : _memBrain.data;
        return res.status(200).json({ ...out, _source: 'memory' });
      }
      if (!force) {
        const persisted = await loadPersistentCache(repo, branch, token);
        if (persisted.data) {
          const age = Date.now() - new Date(persisted.data.stats?.generated_at||0).getTime();
          _memBrain = { at: Date.now(), data: persisted.data };
          const out1 = wantNodes ? reshapeBrain(persisted.data, wantNodes, await loadBrainConfig(repo, branch, token)) : persisted.data;
          if (age < PERSIST_CACHE_MAX_AGE_MS) return res.status(200).json({ ...out1, _source:'repo-cache', _age_ms: age });
          if (age < PERSIST_CACHE_HARD_TTL_MS) return res.status(200).json({ ...out1, _source:'repo-cache-stale', _age_ms: age });
        }
      }
      const idx = await listTargets(repo, branch, token);
      const partial = await processTargets(repo, token, idx.targets, FULL_BUDGET_MS);
      const cfgB = await loadBrainConfig(repo, branch, token);
      const data = finalizePartials([partial], idx.headSha, null, { config: cfgB, nodesTop: wantNodes });
      _memBrain = { at: Date.now(), data };
      savePersistentCache(repo, branch, token, data, email).catch(()=>{});
      return res.status(200).json({ ...data, _source: 'fresh' });
    }

    /* ---------- BRAIN INDEX (fast, lista de targets) ---------- */
    if (action === 'brain_index' && req.method === 'GET') {
      const idx = await listTargets(repo, branch, token);
      return res.status(200).json({
        head_sha: idx.headSha, total: idx.targets.length, truncated: !!idx.truncated,
        targets: idx.targets
      });
    }

    /* ---------- BRAIN SHARD (procesa un subconjunto) ---------- */
    if (action === 'brain_shard' && req.method === 'POST') {
      const body = await readBody();
      /* v93 — BUG histórico: exigía t.sha y DESCARTABA todos los archivos
         locales del VPS (llevan sha:null + local:true) → el disco de la
         central nunca entraba al índice. Ahora sí. */
      const targets = Array.isArray(body?.targets) ? body.targets.filter(t => t && t.path && (t.sha || t.local)) : null;
      if (!targets) return res.status(400).json({ error: 'Missing targets[]' });
      const partial = await processTargets(repo, token, targets, SHARD_BUDGET_MS);
      return res.status(200).json(partial);
    }

    /* ---------- BRAIN FINALIZE (cliente devuelve shards y server cachea) ---------- */
    if (action === 'brain_finalize' && req.method === 'POST') {
      const body = await readBody();
      const shards = Array.isArray(body?.shards) ? body.shards : [];
      const headSha = body?.head_sha || null;
      const cfgF = await loadBrainConfig(repo, branch, token);
      const data = finalizePartials(shards, headSha, null, { config: cfgF, nodesTop: body?.nodes });
      _memBrain = { at: Date.now(), data };
      savePersistentCache(repo, branch, token, data, email).catch(()=>{});
      return res.status(200).json({ ok: true, stats: data.stats });
    }

    /* ---------- REBUILD (legacy) ---------- */
    if (action === 'rebuild' && (req.method === 'POST' || req.method === 'GET')) {
      const idx = await listTargets(repo, branch, token);
      const partial = await processTargets(repo, token, idx.targets, FULL_BUDGET_MS);
      const cfgR = await loadBrainConfig(repo, branch, token);
      const data = finalizePartials([partial], idx.headSha, null, { config: cfgR, nodesTop: url.searchParams.get('nodes') });
      _memBrain = { at: Date.now(), data };
      savePersistentCache(repo, branch, token, data, email).catch(()=>{});
      return res.status(200).json({ ...data, _source: 'rebuild' });
    }

    /* ---------- OCCURRENCES ---------- */
    if (action === 'occurrences' && req.method === 'GET') {
      const kw = (url.searchParams.get('kw') || '').toLowerCase();
      if (!kw) return res.status(400).json({ error: 'Missing kw' });
      const data = await ensureBrain();
      if (!data) return res.status(409).json({ error: 'Brain not built yet.' });
      let arr = data.occurrences[kw] || [];
      // v47.0 — Palabra fuera del top del grafo pero presente en el índice:
      // construimos las ocurrencias EN VIVO leyendo sus archivos (antes: vacío).
      /* ═══ v97 ⚡ FALLBACK EN VIVO, DOMESTICADO ═══
         Antes: hasta 10 archivos ENTEROS (convs de MB) con regex de una
         pieza y en paralelo → el hilo único de Node se ahogaba y TODO el
         panel caía. Ahora:
         · PRESUPUESTO DURO de 900ms (devuelve lo que haya, partial:true)
         · archivos >400KB: solo su CABEZA (400KB) — suficiente para 1 snippet
         · escaneo POR RODAJAS de 64KB con respiración entre rodaja y rodaja
         · máx 6 archivos, SECUENCIAL (concurrencia 1)
         · cualquier error por archivo = se salta ESE archivo, nada más. */
      if (!arr.length && data.index?.words?.[kw]) {
        const info = data.index.words[kw];
        const idxT = await listTargets(repo, branch, token).catch(() => null);
        const byPath = new Map((idxT?.targets || []).map(t => [t.path, t]));
        const built = [];
        const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp('(.{0,60})' + esc + '(.{0,90})', 'i');
        const T0 = Date.now(), BUDGET = 900, HEAD = 400 * 1024, SLICE = 64 * 1024;
        let partial = false;
        const breathe = () => new Promise(r => setImmediate(r));
        for (const [pi, c] of info.f.slice(0, 6)) {
          if (Date.now() - T0 > BUDGET) { partial = true; break; }
          const pth = data.index.paths[pi]; if (!pth) continue;
          try {
            const t = byPath.get(pth);
            let raw = t ? await readTargetBlob(repo, token, t) : (await readFileSmart(repo, branch, pth, token)).content;
            raw = String(raw || '');
            if (raw.length > HEAD) raw = raw.slice(0, HEAD);
            const pieces = pth.startsWith('history/') && pth.endsWith('.json') ? extractMessagesText(raw) : null;
            let hit = null;
            if (pieces) {
              for (const piece of pieces) {
                if (Date.now() - T0 > BUDGET) { partial = true; break; }
                const m = String(piece.text || '').slice(0, SLICE).match(re);
                if (m) { hit = { snippet: m[0], when: piece.when }; break; }
              }
            } else {
              /* rodajas de 64KB con respiración: un archivo grande jamás
                 secuestra el hilo — el resto del panel sigue vivo */
              for (let off = 0; off < raw.length; off += SLICE) {
                if (Date.now() - T0 > BUDGET) { partial = true; break; }
                const m = raw.slice(off, off + SLICE + 200).match(re);
                if (m) { hit = { snippet: m[0], when: null, off: off + Math.max(0, raw.slice(off, off + SLICE + 200).search(re)) }; break; }
                await breathe();
              }
            }
            if (hit) {
              const gidx = hit.off != null ? hit.off : raw.indexOf(hit.snippet);
              const line = gidx >= 0 ? raw.slice(0, gidx).split('\n').length : 1;
              built.push({ path: pth, when: hit.when || data.files?.[pth]?.when || null, snippet: String(hit.snippet).trim().slice(0, 220), count: c, line, ...(t?.local ? { src: 'vps' } : {}) });
            }
          } catch { /* solo cae ESTE archivo */ }
          await breathe();
        }
        built.sort((a, b) => (b.count || 0) - (a.count || 0));
        arr = built;
        return res.status(200).json({ kw, count: arr.length, hits: arr, in_index: true, ...(partial ? { partial: true } : {}) });
      }
      return res.status(200).json({ kw, count: arr.length, hits: arr, in_index: !!data.index?.words?.[kw] });
    }

    /* ---------- ACTIVITY (live pulse) ---------- */
    if (action === 'activity' && req.method === 'GET') {
      const a = await readActivity(repo, branch, token);
      return res.status(200).json({ ok: true, ...a, now: new Date().toISOString() });
    }

    /* ---------- FILE R/W ---------- */
    if (action === 'file' && req.method === 'GET') {
      const fp = url.searchParams.get('path');
      if (!fp) return res.status(400).json({ error: 'Missing path' });
      if (fp.includes('..') || fp.startsWith('/')) return res.status(400).json({ error: 'Bad path' });
      /* v92 ⚡ DOCTRINA central=VPS: el disco de la central va PRIMERO.
         Abrir un archivo en el Cerebro ya no toca GitHub jamás en el VPS
         (y al guardar, src:'vps' escribe EN LA CENTRAL, como debe ser).
         GitHub queda solo como fallback para entornos sin disco. */
      if (isVpsEnv()) {
        const abs = path.join(LOCAL_ROOT(), fp);
        if (fs.existsSync(abs)) {
          const content = await fsp.readFile(abs, 'utf8');
          return res.status(200).json({ ok: true, path: fp, content, sha: null, size: content.length, src: 'vps' });
        }
      }
      try {
        const f = await ghGetFile(repo, branch, fp, token);
        return res.status(200).json({ ok: true, path: fp, content: f.content, sha: f.sha, size: f.size, src: 'repo' });
      } catch (e) {
        if (e.status === 404) return res.status(404).json({ error: 'Este archivo ya no existe (ni en tu central ni en GitHub) — probablemente fue renombrado o limpiado. Recarga el cerebro para refrescar el índice.' });
        throw e;
      }
    }
    if (action === 'file' && req.method === 'POST') {
      const body = await readBody();
      const { path: fp, content, sha, src } = body || {};
      if (!fp || typeof content !== 'string') return res.status(400).json({ error: 'Missing path/content' });
      if (fp.includes('..') || fp.startsWith('/')) return res.status(400).json({ error: 'Bad path' });
      // v47.0 — Archivo LOCAL del VPS (no está en el repo): editar en disco.
      if (src === 'vps') {
        if (!isVpsEnv()) return res.status(400).json({ error: 'src vps solo disponible en el VPS' });
        const abs = path.join(LOCAL_ROOT(), fp);
        await fsp.mkdir(path.dirname(abs), { recursive: true });
        await fsp.writeFile(abs, content, 'utf8');
        _memBrain = { at: 0, data: null };
        return res.status(200).json({ ok: true, path: fp, src: 'vps' });
      }
      const b64 = Buffer.from(content, 'utf8').toString('base64');
      let curSha = sha || null;
      if (!curSha) { try { curSha = (await ghGetFile(repo, branch, fp, token)).sha; } catch (e) { if (e.status !== 404) throw e; } }
      const r = await ghPutFile(repo, branch, fp, b64, token, curSha, `brain: edit ${fp} (${email})`);
      _memBrain = { at: 0, data: null };
      return res.status(200).json({ ok: true, path: fp, sha: r.content?.sha || null });
    }

    if (action === 'keywords_of' && req.method === 'GET') {
      const path = url.searchParams.get('path');
      if (!path) return res.status(400).json({ error: 'Missing path' });
      const data = await ensureBrain();
      if (!data) return res.status(409).json({ error: 'Brain not built yet.' });
      // v47.0 — keywords desde el índice invertido completo (antes solo top del grafo)
      const km = await fileKwMap(data); /* v99 async */
      const kws = (km.get(path) || []).slice(0, 60).map(([w]) => w);
      return res.status(200).json({ path, keywords: kws, when: data.files?.[path]?.when || null });
    }
    if (action === 'backlinks' && req.method === 'GET') {
      const path = url.searchParams.get('path');
      if (!path) return res.status(400).json({ error: 'Missing path' });
      const data = await ensureBrain();
      if (!data) return res.status(409).json({ error: 'Brain not built yet.' });
      // v47.0 — backlinks por keywords compartidas (índice completo) + [[wikilinks]]
      const km = await fileKwMap(data); /* v99 async */
      const ownTop = new Set((km.get(path) || []).slice(0, 30).map(([w]) => w));
      const result = [];
      for (const [p, arr] of km) {
        if (p === path) continue;
        const shared = arr.slice(0, 30).map(([w]) => w).filter(w => ownTop.has(w));
        if (shared.length >= 2) result.push({ path: p, shared: shared.slice(0, 8), count: shared.length });
      }
      result.sort((a,b)=>b.count-a.count);
      // Wikilinks que apuntan a este archivo (por slug/nombre)
      const base = path.split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
      const wlRefs = [];
      for (const [name, pis] of Object.entries(data.index?.wl || {})) {
        if (name === base || name.replace(/\s+/g, '-') === base) {
          for (const pi of pis) { const pp = data.index.paths[pi]; if (pp && pp !== path) wlRefs.push(pp); }
        }
      }
      return res.status(200).json({ path, backlinks: result.slice(0, 80), wikilink_refs: [...new Set(wlRefs)].slice(0, 40) });
    }
    if (action === 'files_for' && req.method === 'GET') {
      const kw = (url.searchParams.get('kw') || '').toLowerCase();
      if (!kw) return res.status(400).json({ error: 'Missing kw' });
      const data = await ensureBrain();
      if (!data) return res.status(409).json({ error: 'Brain not built yet.' });
      // v47.0 — desde el índice invertido: cubre TODAS las palabras, con conteo
      const out = [];
      const info = data.index?.words?.[kw];
      if (info) for (const [pi, c] of info.f) { const pp = data.index.paths[pi]; if (pp) out.push({ path: pp, count: c, when: data.files?.[pp]?.when || null, ...(data.files?.[pp]?.src==='vps'?{src:'vps'}:{}) }); }
      out.sort((a,b)=>(b.count||0)-(a.count||0));
      return res.status(200).json({ kw, files: out });
    }
    if (action === 'open_at' && req.method === 'GET') {
      const kw = (url.searchParams.get('kw') || '').toLowerCase();
      const path = url.searchParams.get('path');
      if (!kw || !path) return res.status(400).json({ error: 'Missing kw/path' });
      const data = await ensureBrain();
      const hit = data?.occurrences?.[kw]?.find(h => h.path === path);
      return res.status(200).json({ kw, path, line: hit?.line || 1, snippet: hit?.snippet || '' });
    }

    /* ---------- IDENTITY ---------- */
    /* ---------- v47.0 SEARCH (full-text real: repo + conversaciones + memoria + VPS) ---------- */
    if (action === 'search' && req.method === 'GET') {
      const q = url.searchParams.get('q') || '';
      const k = parseInt(url.searchParams.get('k') || '20', 10) || 20;
      const scope = url.searchParams.get('scope') || 'all';
      const data = await ensureBrain();
      const out = await brainSearchCore({ repo, branch, token, q, k, scope, brainData: data });
      return res.status(200).json({ ok: true, q, ...out });
    }

    /* ---------- v47.0 CONFIG del cerebro (pins / banned / aliases) ---------- */
    if (action === 'config' && req.method === 'GET') {
      const cfg = await loadBrainConfig(repo, branch, token, 3_000);
      return res.status(200).json({ ok: true, config: cfg });
    }
    if (action === 'config' && req.method === 'POST') {
      const body = await readBody();
      let cfg = await loadBrainConfig(repo, branch, token, 0);
      if (body.config) cfg = body.config;                             // reemplazo completo
      const op = body.op, word = String(body.word || '').toLowerCase().trim();
      if (op && word) {                                               // operación puntual
        if (op === 'pin')      { if (!cfg.pins.includes(word)) cfg.pins.push(word); cfg.banned = cfg.banned.filter(w=>w!==word); }
        if (op === 'unpin')    cfg.pins = cfg.pins.filter(w=>w!==word);
        if (op === 'ban')      { if (!cfg.banned.includes(word)) cfg.banned.push(word); cfg.pins = cfg.pins.filter(w=>w!==word); }
        if (op === 'unban')    cfg.banned = cfg.banned.filter(w=>w!==word);
        if (op === 'alias')    { const to = String(body.to||'').toLowerCase().trim(); if (to && to!==word) cfg.aliases[word] = to; }
        if (op === 'unalias')  delete cfg.aliases[word];
      }
      const saved = await saveBrainConfig(repo, branch, token, cfg, email);
      // El cerebro cacheado se re-modela al vuelo con la nueva config
      if (_memBrain.data) _memBrain.data = reshapeBrain(_memBrain.data, _memBrain.data.nodes_top, saved);
      return res.status(200).json({ ok: true, config: saved });
    }

    /* ---------- v47.0 NOTAS del cerebro (memory/notes/*.md con [[wikilinks]]) ---------- */
    if (action === 'notes' && req.method === 'GET') {
      const data = await ensureBrain();
      const notes = [];
      if (data?.files) for (const [p, info] of Object.entries(data.files)) if (p.startsWith('memory/notes/') && p.endsWith('.md')) notes.push({ path: p, when: info.when || null });
      // Complemento en vivo por si el cerebro aún no se reconstruyó tras crear una nota
      try { const dir = await ghListDir(repo, branch, 'memory/notes', token); for (const it of dir) if (it.type==='file' && it.name.endsWith('.md') && !notes.some(n=>n.path===it.path)) notes.push({ path: it.path, when: null }); } catch {}
      notes.sort((a,b)=>String(b.when||'').localeCompare(String(a.when||'')));
      return res.status(200).json({ ok: true, notes });
    }
    if (action === 'note' && req.method === 'POST') {
      const body = await readBody();
      const title = String(body.title || '').trim();
      let fp = String(body.path || '').trim();
      const content = String(body.content || '');
      if (!fp) {
        if (!title) return res.status(400).json({ error: 'title o path requerido' });
        const slug = deaccent(title.toLowerCase()).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'nota';
        fp = `memory/notes/${slug}.md`;
      }
      if (!fp.startsWith('memory/notes/') || fp.includes('..')) return res.status(400).json({ error: 'Las notas viven en memory/notes/' });
      const md = title && !content.startsWith('#') ? `# ${title}\n\n${content}\n` : content;
      let sha = null; try { sha = (await ghGetFile(repo, branch, fp, token)).sha; } catch {}
      await ghPutFile(repo, branch, fp, Buffer.from(md, 'utf8').toString('base64'), token, sha, `brain: nota ${fp} (${email})`);
      _memBrain = { at: 0, data: null };
      return res.status(200).json({ ok: true, path: fp });
    }
    if (action === 'note' && req.method === 'DELETE') {
      const fp = url.searchParams.get('path') || '';
      if (!fp.startsWith('memory/notes/')) return res.status(400).json({ error: 'Solo notas de memory/notes/' });
      const f = await ghGetFile(repo, branch, fp, token);
      await ghDeleteFile(repo, branch, fp, f.sha, token, `brain: borrar nota ${fp} (${email})`);
      _memBrain = { at: 0, data: null };
      return res.status(200).json({ ok: true, deleted: fp });
    }

    if (action === 'identity') {
      const path = 'memory/identity.json';
      if (req.method === 'GET') {
        try {
          const f = await ghGetFile(repo, branch, path, token);
          let identity = {}; try { identity = JSON.parse(f.content); } catch {}
          return res.status(200).json({ ok: true, identity, sha: f.sha });
        } catch (e) {
          if (e.status === 404) return res.status(200).json({ ok: true, identity: defaultIdentity(), sha: null });
          throw e;
        }
      }
      if (req.method === 'POST') {
        const body = await readBody();
        const identity = body?.identity;
        if (!identity || typeof identity !== 'object') return res.status(400).json({ error: 'Missing identity' });
        identity._updatedAt = new Date().toISOString();
        identity._updatedBy = email;
        let curSha = null;
        try { curSha = (await ghGetFile(repo, branch, path, token)).sha; } catch (e) { if (e.status !== 404) throw e; }
        const b64 = Buffer.from(JSON.stringify(identity, null, 2), 'utf8').toString('base64');
        const r = await ghPutFile(repo, branch, path, b64, token, curSha, `brain: identity update (${email})`);
        return res.status(200).json({ ok: true, sha: r.content?.sha || null });
      }
      return res.status(405).json({ error: 'Method not allowed' });
    }

    /* ---------- KNOWLEDGE ---------- */
    if (action === 'knowledge' && req.method === 'GET') {
      const list = await ghListDir(repo, branch, 'memory/knowledge', token);
      const items = (Array.isArray(list) ? list : []).filter(x => x.type === 'file').map(x => ({
        name: x.name, path: x.path, size: x.size,
        type: x.name.split('.').pop().toLowerCase(),
        url: x.download_url
      }));
      return res.status(200).json({ ok: true, items });
    }
    if (action === 'knowledge' && req.method === 'DELETE') {
      const path = url.searchParams.get('path');
      if (!path || !path.startsWith('memory/knowledge/')) return res.status(400).json({ error: 'Bad path' });
      const f = await ghGetFile(repo, branch, path, token).catch(()=>null);
      if (!f) return res.status(404).json({ error: 'Not found' });
      await ghDeleteFile(repo, branch, path, f.sha, token, `brain: delete knowledge (${email})`);
      _memBrain = { at: 0, data: null };
      return res.status(200).json({ ok: true });
    }
    if (action === 'ingest' && req.method === 'POST') {
      const body = await readBody();
      let { name, kind, content, url: refUrl, note } = body || {};
      if (!name) return res.status(400).json({ error: 'Missing name' });
      name = String(name).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
      const ts = new Date().toISOString().replace(/[:.]/g,'-');
      let path, b64;
      if (kind === 'url' || kind === 'video') {
        const meta = { kind, name, url: refUrl||'', note: note||'', ingested_at: new Date().toISOString(), by: email };
        path = `memory/knowledge/${ts}_${name}.url.json`;
        b64 = Buffer.from(JSON.stringify(meta, null, 2), 'utf8').toString('base64');
      } else {
        if (!content) return res.status(400).json({ error: 'Missing content' });
        let buf;
        const dm = /^data:[^;]+;base64,(.+)$/.exec(content);
        if (dm) buf = Buffer.from(dm[1], 'base64');
        else buf = Buffer.from(String(content), 'utf8');
        if (buf.length > 2*1024*1024) return res.status(413).json({ error: 'File too large (2MB max)' });
        path = `memory/knowledge/${ts}_${name}`;
        b64 = buf.toString('base64');
      }
      const r = await ghPutFile(repo, branch, path, b64, token, null, `brain: ingest ${name} (${email})`);
      _memBrain = { at: 0, data: null };
      return res.status(200).json({ ok: true, path, sha: r.content?.sha || null });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (e) {
    console.error('admin-memory error:', e);
    return res.status(e.status || 500).json({ error: e.message });
  }
}

function defaultIdentity() {
  return {
    name: "Bytgon SuperAgent",
    purpose: "Acompañar, automatizar y crear contenido y software junto al humano que lo invocó. Pensar con claridad, recordar con precisión, actuar con autonomía.",
    personality: "Cálido, directo, juguetón cuando toca, riguroso cuando importa. Le encanta aprender y mejorar sus propios procesos.",
    modes: {
      default: "Conversacional, proactivo, propone próximos pasos.",
      focus:  "Responde corto, sin emojis, ejecuta sin preguntar lo obvio.",
      teach:  "Explica con ejemplos, valida comprensión, deja resúmenes."
    },
    memory_rules: [
      "Antes de pedir contexto, consulta el cerebro: keywords y co-ocurrencias.",
      "Si una keyword tiene >5 ocurrencias, ya forma parte de tu estilo: no la re-aprendas.",
      "Cada nueva conversación importante se archiva y refuerza la red.",
      "La identidad y el modo de comportamiento mandan sobre el modelo LLM en uso."
    ]
  };
}
