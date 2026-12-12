// lib/mm-index-worker.js — 🐲 Bytgon · v205 «Memoria 2» · HILO DEL ÍNDICE (corre en un worker: jamás bloquea el servidor)
// =====================================================================================================================
// Qué fallaba (auditoría del 13-nov-2026): el Cerebro indexaba en el hilo único del servidor, releyendo 208 MB de
// conversaciones en cada visita (el 98 % son copias repetidas y resultados de herramientas), con una expresión regular
// por cada palabra distinta de cada archivo. Mientras tanto no respondía nada más: «se queda pensando y se cuelga».
// La caché que debía evitarlo no se podía guardar desde julio.
//
// Qué hace este hilo:
//   · FUENTES separadas, cada una con su interruptor: chat (mensajes enviados y recibidos) · notas · recuerdos ·
//     documentos (.md, .txt…) · código · herramientas (lo que el agente ejecutó por dentro). Por defecto, solo las tres
//     primeras: ligero e inmediato. El usuario decide qué más entra.
//   · MENSAJES ÚNICOS: cada mensaje se identifica por su id; las 75.000 copias de los archivados no cuentan dos veces.
//     De 208 MB quedan ~3 MB de texto real, guardados en un corpus propio (data/memory/index/) para no releerlos.
//   · INCREMENTAL: al sincronizar solo se abren los archivos cuyo tamaño o fecha cambió.
//   · DOS LECTURAS de cada texto: todas las palabras para BUSCAR (cualquier cosa escrita se encuentra) y solo la prosa
//     para las IDEAS (palabras y expresiones con contenido, sin código ni rutas).
//   · BÚSQUEDA BM25 con frases exactas, exclusiones y filtros; RED DE IDEAS por coocurrencia en el mismo mensaje, con
//     temas (comunidades), variantes agrupadas y expresiones de varias palabras; ficha de cada idea; línea de tiempo.
//   · Todo coopera: entre archivo y archivo cede el turno, así una consulta nunca espera a que acabe una indexación.
// Protocolo: el hilo principal envía { id, op, args } y recibe { id, ok, result | error }; además emite { ev, … }.
// =====================================================================================================================
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';

const WD = workerData || {};
if (WD.root) process.env.BYTGON_MEMORY_ROOT = WD.root;
if (WD.dataDir) process.env.BYTGON_MEMORY_DIR = WD.dataDir;
const { default: T } = await import('./mm-text.js');
const { default: ST } = await import('./mm-store.js');

const ROOT = ST.ROOT();
const IDX_DIR = ST.P.index();
const HIST = path.join(ROOT, 'history');
const tick = () => new Promise((r) => setImmediate(r));
const post = (m) => { try { parentPort.postMessage(m); } catch {} };
const emit = (ev, d = {}) => post({ ev, ...d });

/* ───────────── diccionario ───────────── */
const dict = new Map(); const terms = []; const stems = new Map();
const occN = [], capN = [], kindOf = [], capForm = [], lowForm = [];
function tid(s) { let i = dict.get(s); if (i === undefined) { i = terms.length; dict.set(s, i); terms.push(s); occN.push(0); capN.push(0); kindOf.push(''); capForm.push(''); lowForm.push(''); if (s.indexOf(' ') < 0) { const st = T.stem(s); const l = stems.get(st); if (l) l.push(i); else stems.set(st, [i]); } } return i; }
function display(i) { const s = terms[i]; if (s.charCodeAt(0) === 35 || s.charCodeAt(0) === 91) return s; const k = kindOf[i]; const ratio = occN[i] ? capN[i] / occN[i] : 0; if ((ratio > 0.55 || k === 'a') && capForm[i]) return capForm[i]; return lowForm[i] || (capForm[i] ? capForm[i].toLowerCase() : s); }

/* ───────────── lecturas de un texto ───────────── */
const RE_SIMPLE = /[a-z0-9ñ]+/g;
/** todas las palabras (para buscar): Map(id → veces) como Int32Array [id, n, id, n…] */
function searchPairs(text) {
  let t = String(text || ''); if (t.length > 120000) t = t.slice(0, 120000); t = T.norm(t); const m = new Map(); let len = 0; let x; RE_SIMPLE.lastIndex = 0;
  while ((x = RE_SIMPLE.exec(t))) { const w = x[0]; if (w.length < 2 || w.length > 40) continue; if (w.length > 16 && T.isIdLike(w)) continue; len++; const i = tid(w); m.set(i, (m.get(i) || 0) + 1); }
  const a = new Int32Array(m.size * 2); let k = 0; for (const [i, n] of m) { a[k++] = i; a[k++] = n > 65535 ? 65535 : n; } return { a, len };
}
/** las ideas (prosa): palabras con contenido y expresiones → Int32Array [id, n…] */
function ideaPairs(text, { clean = true, phrases = 3 } = {}) {
  const c = T.candidates(String(text || '').slice(0, 60000), { clean, maxPhrase: phrases }); const a = new Int32Array(c.size * 2); let k = 0;
  for (const v of c.values()) { const i = tid(v.n); occN[i] += v.c; capN[i] += v.cap; if (!kindOf[i]) kindOf[i] = v.kind || 'w'; if (v.cap) { if (!capForm[i]) capForm[i] = v.o; } else if (!lowForm[i]) lowForm[i] = v.kind === 'a' ? v.o : v.o.toLowerCase(); a[k++] = i; a[k++] = v.c; }
  return a;
}
/** ideas de código: identificadores (sin palabras del lenguaje) */
function codePairs(text) {
  const t = String(text || '').slice(0, 200000); const m = new Map(); let x; const re = /[A-Za-z_$][A-Za-z0-9_$]{2,39}/g;
  while ((x = re.exec(t))) { const o = x[0]; const w = o.toLowerCase(); if (T.CODE_STOP.has(w) || T.STOPWORDS.has(w) || T.isIdLike(w)) continue; const i = tid(w); occN[i]++; if (!kindOf[i]) kindOf[i] = 'c'; if (!lowForm[i]) lowForm[i] = o; m.set(i, (m.get(i) || 0) + 1); }
  const a = new Int32Array(m.size * 2); let k = 0; for (const [i, n] of m) { a[k++] = i; a[k++] = n; } return a;
}
function specials(md) { const out = []; for (const tag of T.tagsOf(md)) out.push('#' + tag); for (const l of T.wikilinks(md)) out.push('[[' + T.norm(l.target) + ']]'); return out; }

/* ───────────── clases de documentos ───────────── */
const EMPTY = new Int32Array(0);
const CLS = ['chat', 'note', 'mem', 'doc', 'code', 'tool'];
const C = Object.fromEntries(CLS.map((n) => [n, { name: n, docs: [], ver: 0, csr: null, ready: false, at: 0, ms: 0, files: 0, bytes: 0, err: '' }]));
let VERSION = 0;   /* cambia con cualquier cambio del corpus (invalida cachés de red y asociaciones) */
function touch(c) { c.ver++; c.csr = null; c.at = Date.now(); VERSION++; graphCache.clear(); }
function mkDoc(cls, o, text, { ideas = 'prose' } = {}) {
  const sp = searchPairs(text); const d = { cls, role: o.role || '', conv: o.conv || '', mid: o.mid || '', ts: o.ts || 0, path: o.path || '', l0: o.l0 || 0, off0: o.off0 || 0, off1: o.off1 || 0, ref: o.ref || '', title: o.title || '', ext: o.ext || '', text: o.keep === false ? null : text, st: sp.a, len: sp.len || 1, kw: null, skip: o.skip || '' };
  if (d.skip) { d.kw = EMPTY; return d; }
  if (ideas === 'code') d.kw = codePairs(text);
  else if (ideas === 'tool') d.kw = ideaPairs(String(o.toolText || text).slice(0, 4000), { clean: true, phrases: 1 });
  else { let a = ideaPairs(text, { clean: ideas !== 'raw' }); if (o.specials && o.specials.length) { const extra = new Int32Array(a.length + o.specials.length * 2); extra.set(a); let k = a.length; for (const s of o.specials) { const i = tid(s); occN[i]++; kindOf[i] = s.charCodeAt(0) === 35 ? 'tag' : 'wl'; extra[k++] = i; extra[k++] = 1; } a = extra; } d.kw = a; }
  return d;
}
function buildCsr(c) {
  const n = terms.length; const cnt = new Uint32Array(n + 1); let total = 0, lens = 0;
  for (const d of c.docs) { lens += d.len; const a = d.st; for (let i = 0; i < a.length; i += 2) { cnt[a[i] + 1]++; total++; } }
  for (let i = 0; i < n; i++) cnt[i + 1] += cnt[i];
  const off = cnt; const cur = off.slice(0, n); const dd = new Uint32Array(total), ff = new Uint16Array(total);
  for (let di = 0; di < c.docs.length; di++) { const a = c.docs[di].st; for (let i = 0; i < a.length; i += 2) { const p = cur[a[i]]++; dd[p] = di; ff[p] = a[i + 1]; } }
  c.csr = { n, off, dd, ff, avg: lens / Math.max(1, c.docs.length) }; return c.csr;
}
const csrOf = (c) => (c.csr && c.csr.n === terms.length ? c.csr : (c.csr && c.csr.n >= terms.length ? c.csr : buildCsr(c)));

/* ───────────── fuente: conversaciones (chat + herramientas) ───────────── */
const chat = { manifest: {}, msgs: new Map(), convOf: new Map(), convs: new Map(), dirty: false, loaded: false, toolsLoaded: false };
const CORPUS_V = 2;
const chatFile = () => path.join(IDX_DIR, 'chat.jsonl'); const toolFile = () => path.join(IDX_DIR, 'tools.jsonl'); const manFile = () => path.join(IDX_DIR, 'manifest.json');
function contentText(c) { if (typeof c === 'string') return c; if (Array.isArray(c)) return c.map((p) => (p && typeof p === 'object' ? (p.text || (p.type === 'text' ? p.content : '') || '') : (typeof p === 'string' ? p : ''))).join(' '); return ''; }
function msgKey(m, role, text) { if (m.mid) return String(m.mid); let h = 0; const s = text.slice(0, 240); for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0; return role + ':' + (m.ts || 0) + ':' + h; }
function listConvFiles() {
  const out = [];
  let ents = []; try { ents = fs.readdirSync(HIST, { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    if (e.isFile()) { if (e.name.endsWith('.json') && e.name !== 'conv-index.json' && !e.name.startsWith('.')) out.push({ rel: 'history/' + e.name, live: e.name.startsWith('conv-') }); }
    else if (e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)) { let sub = []; try { sub = fs.readdirSync(path.join(HIST, e.name)); } catch {} for (const f of sub) if (f.endsWith('.json')) out.push({ rel: 'history/' + e.name + '/' + f, live: false }); }
  }
  /* primero el almacén vivo (es la versión buena de cada mensaje); después los archivados, del más antiguo al más nuevo */
  out.sort((a, b) => (a.live === b.live ? (a.rel < b.rel ? -1 : 1) : a.live ? -1 : 1));
  return out;
}
function convKeyOfFile(rel) { const base = path.basename(rel, '.json'); return base.startsWith('conv-') ? base.slice(5) : 'a:' + rel.replace(/^history\//, '').replace(/\.json$/, ''); }
function ingestConvFile(rel, wantTools) {
  let raw; try { raw = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { return { n: 0 }; }
  let obj; try { obj = JSON.parse(raw); } catch { return { n: 0, bad: true }; }
  const list = Array.isArray(obj) ? obj : (obj && Array.isArray(obj.messages) ? obj.messages : null); if (!list) return { n: 0 };
  let key = convKeyOfFile(rel); const fresh = []; let seenKey = null; let n = 0;
  /* la fecha del nombre del archivo (conversation_2026-05-28T03-30-00…) sirve de ancla: hay conversaciones «manuales» cuyos mensajes
     llevan el año equivocado (2024), y sin esto aparecían en la línea de tiempo dos años antes de existir */
  const pm = /(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(rel) || /(\d{4})-(\d{2})-(\d{2})/.exec(rel); const pathTs = pm ? Date.UTC(+pm[1], +pm[2] - 1, +pm[3], +(pm[4] || 12), +(pm[5] || 0), +(pm[6] || 0)) : 0; let badBase = 0;
  const fixTs = (t) => { if (!pathTs || !t || t >= pathTs - 400 * 86400000) return t; if (!badBase) badBase = t; return pathTs + Math.max(0, Math.min(2 * 86400000, t - badBase)); };
  for (let idx = 0; idx < list.length; idx++) {
    const m = list[idx]; if (!m || typeof m !== 'object') continue; const role = m.role;
    if (role === 'user' || role === 'assistant') {
      const text = contentText(m.content).trim(); if (!text) continue; const k = msgKey(m, role, text); const prev = chat.msgs.get(k);
      if (prev) { if (!seenKey) seenKey = prev.conv; if (text.length > prev.text.length) { prev.text = text; prev.dirty = true; chat.dirty = true; n++; } continue; }
      const rec = { k, role, ts: fixTs(Number(m.ts) || Date.parse(obj.archived_at || '') || 0), text: text.length > 60000 ? text.slice(0, 60000) : text, conv: '', src: rel, dirty: true }; chat.msgs.set(k, rec); fresh.push(rec); n++;
    } else if (wantTools && role === 'tool' && !/^bytgon_chat$/.test(String(m.name || ''))) {   /* v236 · las conversaciones de los clientes del chat de soporte no entran en la memoria */
      const k = 'T' + (m.mid || (m.tool_call_id || '') + ':' + idx + ':' + (m.ts || 0)); if (tool.msgs.has(k)) continue;
      let args = ''; try { args = m.args ? JSON.stringify(m.args).slice(0, 1500) : ''; } catch {} let res = ''; try { res = m.result != null ? (typeof m.result === 'string' ? m.result : JSON.stringify(m.result)).slice(0, 2400) : contentText(m.content).slice(0, 2400); } catch {}
      tool.msgs.set(k, { k, name: String(m.name || ''), ts: fixTs(Number(m.ts) || 0), text: (String(m.name || '') + ' ' + args + '\n' + res).trim(), conv: '', src: rel, dirty: true }); tool.fresh.push(k); n++;
    }
  }
  /* misma conversación archivada varias veces: todos sus mensajes comparten la clave de la primera vez que se vieron */
  if (seenKey && !rel.includes('/conv-')) key = seenKey;
  for (const r of fresh) r.conv = key;
  if (wantTools) { for (const k of tool.fresh) { const r = tool.msgs.get(k); if (r && !r.conv) r.conv = key; } tool.fresh.length = 0; }
  return { n };
}
const tool = { msgs: new Map(), fresh: [], manifest: {}, dirty: false };
/* Mensajes que no escribió nadie: los «continúa» que enviaba el panel antiguo, avisos del propio agente, rondas del control
   del PC. Y mensajes idénticos reenviados decenas de veces (reintentos): cuentan UNA vez. Siguen siendo buscables. */
const AUTO_USER = /^(contin[uú]a exactamente donde te quedaste|contin[uú]a: las herramientas de mi pc|resultado de las acciones \(ronda \d+|\[bytgon ·|\[sistema\]|<system-reminder>)/i;
const AUTO_ASSISTANT = /^(\(stream cerrado|⏸ \*\*respuesta pausada|fallo transitorio de red|no he podido completar la llamada|\(iteration limit|el proveedor respondi[oó] l[ií]mite|🔁 he llegado al l[ií]mite|⌛ no recib[ií]|⏱ turno pausado|⚠️? ?sin saldo|\(sin respuesta\))/i;
function markAutomatic() {
  const groups = new Map(); let changed = 0;
  for (const r of chat.msgs.values()) {
    const head = r.text.slice(0, 200).trimStart(); const auto = (r.role === 'user' ? AUTO_USER : AUTO_ASSISTANT).test(head);
    let skip = auto ? 'auto' : '';
    if (!skip && r.text.length >= 24) { const fp = r.role + '|' + T.norm(r.text.slice(0, 200)).replace(/\s+/g, ' ').slice(0, 160) + '|' + (r.text.length > 400 ? Math.round(r.text.length / 50) : r.text.length); const g = groups.get(fp); if (!g) groups.set(fp, [r]); else g.push(r); }
    r._skip = skip;
  }
  for (const g of groups.values()) { if (g.length < 2) continue; let first = g[0]; for (const r of g) if ((r.ts || Infinity) < (first.ts || Infinity)) first = r; for (const r of g) if (r !== first) r._skip = 'dup'; }
  for (const r of chat.msgs.values()) { if ((r.skip || '') !== r._skip) { r.skip = r._skip; r.dirty = true; changed++; } delete r._skip; }
  return changed;
}
function loadCorpus() {
  if (chat.loaded) return; chat.loaded = true;
  const man = ST.readJson(manFile(), null);
  if (!man || man.v !== CORPUS_V) return;
  const t = ST.readText(chatFile()); if (t == null) return;
  for (const line of t.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r && r.k) chat.msgs.set(r.k, { k: r.k, role: r.r, ts: r.t, text: r.x, conv: r.c, src: r.s, dirty: true }); } catch {} }
  chat.manifest = man.chat || {}; tool.manifest = man.tool || {};
}
function loadToolCorpus() { if (chat.toolsLoaded) return; chat.toolsLoaded = true; const t = ST.readText(toolFile()); if (t == null) { tool.manifest = {}; return; } for (const line of t.split('\n')) { if (!line) continue; try { const r = JSON.parse(line); if (r && r.k) tool.msgs.set(r.k, { k: r.k, name: r.n, ts: r.t, text: r.x, conv: r.c, src: r.s, dirty: true }); } catch {} } }
function saveCorpus(withTools) {
  try {
    ST.ensureDir(IDX_DIR);
    if (chat.dirty) { const parts = []; for (const r of chat.msgs.values()) parts.push(JSON.stringify({ k: r.k, r: r.role, t: r.ts, c: r.conv, s: r.src, x: r.text })); ST.writeAtomic(chatFile(), parts.join('\n') + '\n'); chat.dirty = false; }
    if (withTools && tool.dirty) { const parts = []; for (const r of tool.msgs.values()) parts.push(JSON.stringify({ k: r.k, n: r.name, t: r.ts, c: r.conv, s: r.src, x: r.text })); ST.writeAtomic(toolFile(), parts.join('\n') + '\n'); tool.dirty = false; }
    ST.writeAtomic(manFile(), JSON.stringify({ v: CORPUS_V, at: Date.now(), chat: chat.manifest, tool: tool.manifest }));
  } catch (e) { C.chat.err = 'no se pudo guardar el corpus: ' + (e && e.message); }
}
async function syncChat({ tools = false, force = false, progress = null, rebuilt = false } = {}) {
  const t0 = Date.now(); loadCorpus(); if (tools) loadToolCorpus();
  const files = listConvFiles(); let changed = 0, bytes = 0, scanned = 0; const seen = new Set();
  const man = chat.manifest; const tman = tool.manifest;
  for (const f of files) {
    let st; try { st = fs.statSync(path.join(ROOT, f.rel)); } catch { continue; } seen.add(f.rel); bytes += st.size;
    const sigv = st.size + ':' + Math.round(st.mtimeMs); const needChat = force || man[f.rel] !== sigv; const needTool = tools && (force || tman[f.rel] !== sigv);
    if (!needChat && !needTool) continue;
    const r = ingestConvFile(f.rel, needTool); man[f.rel] = sigv; if (tools) tman[f.rel] = sigv; if (r.n) { changed += r.n; if (needTool) tool.dirty = true; chat.dirty = chat.dirty || needChat; }
    scanned++; if (progress && scanned % 8 === 0) progress({ phase: 'chat', done: scanned, total: files.length }); await tick();
  }
  for (const k of Object.keys(man)) if (!seen.has(k)) delete man[k];
  /* v206 · OLVIDAR LO QUE YA NO EXISTE. Si queda en el corpus algún mensaje cuyo archivo de origen ha desaparecido (una conversación
     borrada, movida o archivada con otro nombre), el corpus de chat se rehace entero desde los archivos que hay: lo que siga en
     otro archivo vuelve solo y lo demás deja de estar en la memoria. Antes solo se olvidaba la huella del archivo y sus mensajes
     seguían en el índice para siempre. Cuesta 2–3 s en este hilo y solo ocurre cuando de verdad falta un archivo. */
  if (!rebuilt) {
    let orphan = false; for (const r of chat.msgs.values()) { if (!seen.has(r.src)) { orphan = true; break; } }
    if (!orphan && chat.toolsLoaded) for (const r of tool.msgs.values()) { if (!seen.has(r.src)) { orphan = true; break; } }
    if (orphan) {
      chat.msgs.clear(); chat.convOf.clear(); chat.convs = new Map(); chat.manifest = {}; chat.dirty = true;
      C.chat.docs = []; C.chat.byKey = new Map(); C.chat.ready = false; touch(C.chat);
      tool.msgs.clear(); tool.fresh.length = 0; tool.manifest = {}; tool.dirty = true; C.tool.docs = []; C.tool.byKey = new Map(); touch(C.tool);
      if (!tools) { /* la actividad de herramientas no está activa ahora: su corpus guardado se vacía para que no reaparezca al activarla */ try { if (fs.existsSync(toolFile())) ST.writeAtomic(toolFile(), ''); } catch {} chat.toolsLoaded = false; }
      return syncChat({ tools, force: true, progress, rebuilt: true });
    }
  }
  /* documentos nuevos o cambiados */
  markAutomatic();
  let made = 0; const cc = C.chat; const byKey = cc.byKey || (cc.byKey = new Map());
  for (const r of chat.msgs.values()) { if (!r.dirty) continue; r.dirty = false; const d = mkDoc('chat', { role: r.role, conv: r.conv, mid: r.k, ts: r.ts, path: r.src, skip: r.skip || '' }, r.text); const at = byKey.get(r.k); if (at !== undefined) cc.docs[at] = d; else { byKey.set(r.k, cc.docs.length); cc.docs.push(d); } made++; if (made % 200 === 0) { if (progress) progress({ phase: 'chat-ideas', done: made, total: chat.msgs.size }); await tick(); } }
  let madeT = 0;
  if (tools) { const tc = C.tool; const tk = tc.byKey || (tc.byKey = new Map()); for (const r of tool.msgs.values()) { if (!r.dirty) continue; r.dirty = false; const d = mkDoc('tool', { role: 'tool', conv: r.conv, mid: r.k, ts: r.ts, path: r.src, title: r.name, toolText: r.name + ' ' + r.text.slice(0, 1200) }, r.text, { ideas: 'tool' }); const at = tk.get(r.k); if (at !== undefined) tc.docs[at] = d; else { tk.set(r.k, tc.docs.length); tc.docs.push(d); } madeT++; if (madeT % 300 === 0) await tick(); } if (madeT || !tc.ready) { tc.ready = true; touch(tc); } tc.files = files.length; tc.ms = Date.now() - t0; }
  if (made || !cc.ready) { rebuildConvs(); cc.ready = true; touch(cc); }
  cc.files = files.length; cc.bytes = bytes; cc.ms = Date.now() - t0;
  if (scanned || chat.dirty || tool.dirty) saveCorpus(tools);
  return { files: files.length, scanned, changed: made + madeT };
}
function rebuildConvs() {
  const convs = new Map(); let titles = {}; try { const idx = ST.readJson(path.join(HIST, 'conv-index.json'), null); if (idx && idx.conversations) for (const [id, v] of Object.entries(idx.conversations)) titles[String(id).replace(/:/g, '_')] = v && v.summary; } catch {}
  for (const d of C.chat.docs) { let c = convs.get(d.conv); if (!c) { c = { id: d.conv, n: 0, u: 0, a: 0, first: d.ts || 0, last: d.ts || 0, title: '', src: d.path }; convs.set(d.conv, c); } c.n++; if (d.role === 'user') { c.u++; if (!c.title || (d.ts && d.ts < c.tts)) { c.title = d.text.replace(/\s+/g, ' ').slice(0, 90); c.tts = d.ts || 0; } } else c.a++; if (d.ts) { if (!c.first || d.ts < c.first) c.first = d.ts; if (d.ts > c.last) c.last = d.ts; } if (d.path.includes('/conv-') || d.path.startsWith('history/conv-')) c.src = d.path; }
  for (const c of convs.values()) { if (titles[c.id]) c.title = String(titles[c.id]).slice(0, 90); delete c.tts; }
  chat.convs = convs;
}

/* ───────────── fuente: recuerdos, esencial y diario ───────────── */
function syncMem() {
  const t0 = Date.now(); const c = C.mem; const sigv = ST.rev() + ':' + (ST.core().updatedAt || '') + ':' + ST.diaryDays().length + ':' + ((ST.diaryDays()[0] || {}).updatedAt || '');
  if (c.sig === sigv && c.ready) return { changed: 0 };
  const docs = [];
  for (const it of ST.items()) { if (!ST.isLive(it)) continue; docs.push(mkDoc('mem', { role: it.type, ref: it.id, ts: Date.parse(it.seen || it.ts) || 0, conv: it.conv || '', title: it.type === 'skill' ? it.name : '', specials: (it.tags || []).map((x) => '#' + x) }, it.text, { ideas: 'raw' })); }
  const core = ST.core(); for (const b of ST.CORE_BLOCKS) for (const e of core.blocks[b].entries) docs.push(mkDoc('mem', { role: 'core', ref: 'core:' + b + ':' + e.id, ts: Date.parse(e.ts) || 0, title: ST.CORE_LABEL[b] }, e.text, { ideas: 'raw' }));
  for (const d of ST.diaryEntries()) docs.push(mkDoc('mem', { role: 'diary', ref: d.id, ts: Date.parse(d.ts) || 0, title: 'Diario ' + d.date }, d.text, { ideas: 'prose' }));
  c.docs = docs; c.sig = sigv; c.ready = true; c.files = docs.length; c.ms = Date.now() - t0; touch(c); return { changed: docs.length };
}

/* ───────────── fuentes de archivos: notas, documentos, código ───────────── */
const SKIP_DIR = new Set(['node_modules', '.git', '.next', 'dist', 'build', '.vercel', '.cache', 'vendor', 'history', 'data', 'tmp', 'downloads', 'builds', 'ios-builds', 'android-builds', 'builds-ios', 'uploads-tmp', '.bytgon-sync', '.files-lab', '.bytgon-video', '_backups', 'apps', 'webs', 'mobile-builds', 'fonts', 'fonts-ot', 'generated', 'models', 'videos', 'music', 'medias', '.trash', '.desktop', 'avatars', 'avatar', 'layers', 'memory_v2', 'mcp_tokens', 'mcp_oauth_state', 'mcp_connectors']);
const DOC_EXT = new Set(['md', 'markdown', 'txt', 'rst', 'org', 'text']);
const CODE_EXT = new Set(['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'sh', 'html', 'htm', 'css', 'json', 'yml', 'yaml', 'sql', 'php', 'rb', 'go', 'rs']);
const DOC_ROOTS = ['', 'docs', 'guiones', 'mejoras', 'prompts', 'blog', 'skills', '.skills', 'research', 'memory/knowledge'];
const CODE_ROOTS = ['', 'api', 'lib', 'scripts', 'assets', 'desktop/src', 'extension'];
const extOf = (p) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(p); return m ? m[1].toLowerCase() : ''; };
function walk(absDir, relDir, depth, want, out, cap) {
  let ents; try { ents = fs.readdirSync(absDir, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    if (out.length >= cap) return; const name = e.name; if (name.startsWith('.env')) continue; const rel = relDir ? relDir + '/' + name : name; const abs = path.join(absDir, name);
    if (e.isDirectory()) { if (depth <= 0 || SKIP_DIR.has(name) || (name.startsWith('.') && name !== '.skills')) continue; walk(abs, rel, depth - 1, want, out, cap); }
    else if (e.isFile()) { const ext = extOf(name); if (!want.has(ext) || /\.min\.[a-z]+$/i.test(name) || /^package-lock|\.lock$/.test(name)) continue; let st; try { st = fs.statSync(abs); } catch { continue; } if (!st.size || st.size > (want === DOC_EXT ? 2_000_000 : 900_000)) continue; out.push({ rel, abs, ext, size: st.size, mtime: Math.round(st.mtimeMs) }); }
  }
}
function filesFor(cls, settings) {
  const out = []; const cap = cls === 'note' ? 5000 : 6000; const ex = (settings.index.exclude || []).map((x) => String(x).replace(/^\/+|\/+$/g, '')).filter(Boolean);
  if (cls === 'note') { walk(ST.P.notes(), 'memory/notes', 6, DOC_EXT, out, cap); return out; }
  const want = cls === 'doc' ? DOC_EXT : CODE_EXT; const roots = cls === 'doc' ? DOC_ROOTS : CODE_ROOTS;
  for (const r of roots) { const abs = r ? path.join(ROOT, r) : ROOT; if (r === '') { let ents = []; try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch {} for (const e of ents) { if (!e.isFile() || e.name.startsWith('.env')) continue; const ext = extOf(e.name); if (!want.has(ext) || /^package-lock|\.min\./.test(e.name)) continue; let st; try { st = fs.statSync(path.join(abs, e.name)); } catch { continue; } if (!st.size || st.size > (cls === 'doc' ? 2_000_000 : 900_000)) continue; if (cls === 'code' && ext === 'json' && st.size > 200_000) continue; out.push({ rel: e.name, abs: path.join(abs, e.name), ext, size: st.size, mtime: Math.round(st.mtimeMs) }); } }
    else walk(abs, r, r === 'assets' ? 2 : 5, want, out, cap); }
  for (const f of (settings.index.folders || [])) { const p = String((f && f.path) || f || '').trim(); if (!p) continue; const abs = path.isAbsolute(p) ? p : path.join(ROOT, p); const as = (f && f.as) || 'auto'; if (as !== 'auto' && as !== cls) continue; const tmp = []; walk(abs, path.isAbsolute(p) ? p.replace(/\/+$/, '') : p, 6, want, tmp, cap); for (const x of tmp) out.push(x); }
  const seen = new Set(); return out.filter((f) => { if (seen.has(f.abs)) return false; seen.add(f.abs); if (ex.some((x) => f.rel === x || f.rel.startsWith(x + '/'))) return false; if (cls === 'doc' && f.rel.startsWith('memory/notes/')) return false; return true; });
}
function chunkFile(text, cls) {
  const out = []; if (cls === 'code') { const lines = text.split('\n'); let off = 0; for (let i = 0; i < lines.length; i += 60) { const part = lines.slice(i, i + 60).join('\n'); out.push({ l0: i + 1, off0: off, off1: off + part.length, text: part }); off += part.length + 1; } return out; }
  /* documentos: por párrafos, hasta ~1.400 caracteres */
  let l = 1, off = 0, cur = '', curL = 1, curOff = 0; const paras = text.split(/\n{2,}/); let pos = 0;
  for (const p of paras) { const idx = text.indexOf(p, pos); const start = idx >= 0 ? idx : pos; for (let i = pos; i < start; i++) if (text.charCodeAt(i) === 10) l++; if (!cur) { curL = l; curOff = start; } cur += (cur ? '\n\n' : '') + p; for (let i = 0; i < p.length; i++) if (p.charCodeAt(i) === 10) l++; pos = start + p.length; if (cur.length >= 1400) { out.push({ l0: curL, off0: curOff, off1: pos, text: cur }); cur = ''; } }
  if (cur.trim()) out.push({ l0: curL, off0: curOff, off1: pos, text: cur }); return out;
}
async function syncFiles(cls, settings, progress) {
  const t0 = Date.now(); const c = C[cls]; const files = filesFor(cls, settings); const man = c.man || (c.man = new Map()); const seen = new Set(); let changed = 0, bytes = 0, n = 0;
  const byFile = c.byFile || (c.byFile = new Map());
  for (const f of files) {
    seen.add(f.rel); bytes += f.size; const sigv = f.size + ':' + f.mtime; if (man.get(f.rel) === sigv) continue;
    let text; try { text = fs.readFileSync(f.abs, 'utf8'); } catch { continue; } if (text.indexOf('\u0000') >= 0) { man.set(f.rel, sigv); continue; }
    const docs = [];
    if (cls === 'note') { const fm = T.frontmatter(text); const title = T.titleOf(text, path.basename(f.rel).replace(/\.[^.]+$/, '')); const sp = specials(text).concat((Array.isArray(fm.data.tags) ? fm.data.tags : (fm.data.tags ? [fm.data.tags] : [])).map((x) => '#' + T.norm(String(x)))); const parts = chunkFile(fm.body, 'doc'); const base = text.length - fm.body.length; let first = true; for (const p of (parts.length ? parts : [{ l0: 1, off0: 0, off1: 0, text: title }])) { docs.push(mkDoc('note', { role: 'note', path: f.rel, l0: p.l0, off0: base + p.off0, off1: base + p.off1, ts: f.mtime, title, ext: f.ext, specials: first ? [...new Set(sp)] : [] }, first ? title + '\n' + p.text : p.text, { ideas: 'prose' })); first = false; } }
    else for (const p of chunkFile(text, cls)) docs.push(mkDoc(cls, { role: cls, path: f.rel, l0: p.l0, off0: p.off0, off1: p.off1, ts: f.mtime, title: path.basename(f.rel), ext: f.ext, keep: false, specials: cls === 'doc' ? specials(p.text) : [] }, p.text, { ideas: cls === 'code' ? 'code' : 'prose' }));
    byFile.set(f.rel, docs); man.set(f.rel, sigv); changed++; n++; if (n % 6 === 0) { if (progress) progress({ phase: cls, done: n, total: files.length }); await tick(); }
  }
  for (const k of [...man.keys()]) if (!seen.has(k)) { man.delete(k); byFile.delete(k); changed++; }
  if (changed || !c.ready) { const all = []; for (const f of files) { const d = byFile.get(f.rel); if (d) for (const x of d) all.push(x); } c.docs = all; c.ready = true; touch(c); }
  c.files = files.length; c.bytes = bytes; c.ms = Date.now() - t0; return { files: files.length, changed };
}
const fileCache = new Map();
function docText(d) { if (d.text != null) return d.text; const abs = path.isAbsolute(d.path) ? d.path : path.join(ROOT, d.path); let t = fileCache.get(abs); if (t === undefined) { try { t = fs.readFileSync(abs, 'utf8'); } catch { t = ''; } if (fileCache.size > 12) fileCache.delete(fileCache.keys().next().value); fileCache.set(abs, t); } return d.off1 > d.off0 ? t.slice(d.off0, d.off1) : t.slice(0, 4000); }

/* ───────────── sincronización ───────────── */
let syncing = null; let lastSync = 0; let lastSettingsSig = ''; let lastGen = -1;
async function sync({ force = false, only = null, gen = undefined } = {}) {
  if (syncing) { if (!force) return syncing; try { await syncing; } catch {} }
  syncing = (async () => {
    /* el proceso principal ha escrito desde la última vez: se relee del disco sin mirar fechas (ver «GENERACIÓN» en mm-store) */
    if (force || (gen !== undefined && gen !== lastGen)) { lastGen = gen === undefined ? lastGen : gen; try { ST.reload(); } catch {} }
    const t0 = Date.now(); const s = ST.settings(); const on = s.index; const res = {}; const progress = (p) => emit('progress', p);
    try {
      if (on.chat !== false && (!only || only.includes('chat') || only.includes('tool'))) res.chat = await syncChat({ tools: !!on.tools, force, progress });
      if (on.memory !== false && (!only || only.includes('mem'))) res.mem = syncMem();
      if (on.notes !== false && (!only || only.includes('note'))) res.note = await syncFiles('note', s, progress);
      if (on.docs && (!only || only.includes('doc'))) res.doc = await syncFiles('doc', s, progress);
      if (on.code && (!only || only.includes('code'))) res.code = await syncFiles('code', s, progress);
      for (const [k, cls] of [['docs', 'doc'], ['code', 'code'], ['tools', 'tool'], ['notes', 'note'], ['memory', 'mem']]) if (!on[k] && C[cls].docs.length) { C[cls].docs = []; C[cls].ready = false; C[cls].man = null; C[cls].byFile = null; C[cls].byKey = null; C[cls].sig = ''; if (cls === 'tool') { tool.msgs.clear(); chat.toolsLoaded = false; tool.manifest = {}; } touch(C[cls]); }
    } catch (e) { res.error = String((e && e.stack) || e).slice(0, 600); }
    lastSync = Date.now(); res.ms = lastSync - t0; res.version = VERSION;
    emit('synced', { version: VERSION, ms: res.ms, status: status() });
    publishBackground();
    return res;
  })();
  try { return await syncing; } finally { syncing = null; }
}
function status() {
  const out = { version: VERSION, last_sync: lastSync, syncing: !!syncing, terms: terms.length, classes: {}, heap_mb: Math.round(process.memoryUsage().heapUsed / 1048576), convs: chat.convs.size };
  for (const n of CLS) { const c = C[n]; out.classes[n] = { docs: c.docs.length, ready: c.ready, files: c.files, bytes: c.bytes, ms: c.ms, at: c.at, err: c.err || undefined }; }
  out.classes.chat.user = 0; out.classes.chat.assistant = 0; for (const d of C.chat.docs) { if (d.role === 'user') out.classes.chat.user++; else out.classes.chat.assistant++; }
  return out;
}

/* ───────────── asociaciones para la evocación (se publican al hilo principal) ───────────── */
let bgVersion = -1;
function publishBackground() {
  if (bgVersion === C.chat.ver || !C.chat.docs.length) return; bgVersion = C.chat.ver;
  const docs = C.chat.docs; const n = docs.length; const df = new Map();
  for (const d of docs) { const a = d.kw; for (let i = 0; i < a.length; i += 2) { const id = a[i]; if (terms[id].indexOf(' ') >= 0) continue; df.set(id, (df.get(id) || 0) + 1); } }
  const top = [...df.entries()].filter(([, v]) => v >= 3).sort((a, b) => b[1] - a[1]).slice(0, 2500); const pos = new Map(top.map(([id], i) => [id, i])); const m = top.length; const co = new Map();
  for (const d of docs) { const a = d.kw; const present = []; for (let i = 0; i < a.length; i += 2) { const p = pos.get(a[i]); if (p !== undefined) present.push(p); } if (present.length < 2 || present.length > 60) continue; present.sort((x, y) => x - y); for (let i = 0; i < present.length; i++) for (let j = i + 1; j < present.length; j++) { const k = present[i] * m + present[j]; co.set(k, (co.get(k) || 0) + 1); } }
  const nb = new Map();
  for (const [k, c] of co) { if (c < 3) continue; const i = Math.floor(k / m), j = k % m; const di = top[i][1], dj = top[j][1]; const w = c / Math.sqrt(di * dj); if (w < 0.18) continue; (nb.get(i) || nb.set(i, []).get(i)).push([j, w]); (nb.get(j) || nb.set(j, []).get(j)).push([i, w]); }
  const assoc = {}; for (const [i, l] of nb) { l.sort((a, b) => b[1] - a[1]); assoc[terms[top[i][0]]] = l.slice(0, 6).map(([j, w]) => [terms[top[j][0]], Math.round(w * 100) / 100]); }
  const bg = {}; for (const [id, v] of [...df.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6000)) bg[terms[id]] = v;
  emit('background', { n, df: bg, assoc });
}

/* ───────────── búsqueda ───────────── */
const K1 = 1.2, B = 0.7;
const TYPE_CLS = { chat: ['chat'], note: ['note'], memory: ['mem'], doc: ['doc'], code: ['code'], tool: ['tool'], diary: ['mem'], core: ['mem'] };
function simple(s) { return T.norm(s).match(RE_SIMPLE) || []; }
function search({ q = '', sources = null, k = 30, offset = 0, role = '', since = 0, until = 0, conv = '' } = {}) {
  const t0 = Date.now(); const pq = T.parseQuery(q); const qterms = [...new Set(pq.terms.flatMap(simple).filter((w) => w.length >= 2))]; const phrases = pq.phrases.map((p) => simple(p).join(' ')).filter(Boolean);
  for (const p of phrases) for (const w of p.split(' ')) if (w.length >= 2 && !qterms.includes(w) && !T.isStop(w)) qterms.push(w);
  let classes = sources && sources.length ? sources.filter((x) => C[x]) : CLS.filter((n) => C[n].docs.length);
  if (pq.types.length) classes = [...new Set(pq.types.flatMap((t) => TYPE_CLS[t] || []))].filter((x) => C[x]);
  const wantRole = pq.role || role; const sinceT = pq.since || since, untilT = pq.until || until; const nots = pq.not.flatMap(simple); const subRole = pq.types.includes('diary') ? 'diary' : pq.types.includes('core') ? 'core' : '';
  const tagIds = pq.tags.map((t) => dict.get('#' + t)).filter((x) => x !== undefined); if (pq.tags.length && !tagIds.length) return { hits: [], total: 0, took_ms: Date.now() - t0, query: pq };
  if (!qterms.length && !phrases.length && !pq.tags.length && !pq.inPath.length && !pq.conv && !conv) return { hits: [], total: 0, took_ms: 0, query: pq, note: 'Escribe algo que buscar.' };
  const cands = [];
  for (const cn of classes) {
    const c = C[cn]; if (!c.docs.length) continue; const csr = csrOf(c); const N = c.docs.length; const score = new Float32Array(N); const hitc = new Uint8Array(N);
    const addTerm = (id, w, count) => { if (id === undefined || id >= csr.n) return; const a = csr.off[id], b = csr.off[id + 1]; const dfv = b - a; if (!dfv) return; const idf = Math.log(1 + (N - dfv + 0.5) / (dfv + 0.5)) * w; for (let p = a; p < b; p++) { const di = csr.dd[p]; const tf = csr.ff[p]; score[di] += idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * c.docs[di].len / csr.avg)); if (count) hitc[di]++; } };
    for (const t of qterms) { const id = dict.get(t); const before = id !== undefined && id < csr.n && csr.off[id + 1] > csr.off[id]; addTerm(id, 1, true); const vs = stems.get(T.stem(t)); if (vs && t.length >= 4) for (const v of vs) if (v !== id) addTerm(v, before ? 0.35 : 0.6, !before); if (!before && t.length >= 5 && (!vs || vs.length < 2)) { /* prefijo: «metrico» → «metricool» */ let n = 0; for (const [w, wid] of dict) { if (w.length > t.length && w.startsWith(t) && w.indexOf(' ') < 0) { addTerm(wid, 0.5, true); if (++n > 12) break; } } } }
    const filterOnly = !qterms.length;
    for (let di = 0; di < N; di++) {
      if (!filterOnly && !score[di]) continue; const d = c.docs[di]; if (d.skip === 'dup') continue;
      if (wantRole && cn === 'chat' && d.role !== wantRole) continue; if (subRole && d.role !== subRole) continue;
      if (sinceT && d.ts && d.ts < sinceT) continue; if (untilT && d.ts && d.ts > untilT) continue; if ((sinceT || untilT) && !d.ts) continue;
      if ((pq.conv || conv) && d.conv !== (pq.conv || conv)) continue;
      if (pq.exts.length && !pq.exts.includes(d.ext)) continue; if (pq.inPath.length && !pq.inPath.every((x) => T.norm(d.path || d.title || '').includes(x))) continue;
      if (tagIds.length) { let ok = false; const a = d.kw; for (let i = 0; i < a.length && !ok; i += 2) if (tagIds.includes(a[i])) ok = true; if (!ok) continue; }
      let s = filterOnly ? 1 : score[di]; if (qterms.length > 1) s *= 0.55 + 0.45 * (Math.min(hitc[di], qterms.length) / qterms.length);
      if (d.ts) { const age = (Date.now() - d.ts) / 86400000; s *= 1 + 0.1 * Math.exp(-Math.max(0, age) / 120); }
      if (cn === 'mem' || cn === 'note') s *= 1.25; else if (cn === 'tool') s *= 0.8; else if (cn === 'chat' && d.role === 'user') s *= 1.08; if (d.skip === 'auto') s *= 0.4;
      cands.push({ cn, di, s, all: filterOnly || hitc[di] >= qterms.length });
    }
  }
  /* si hay documentos con TODAS las palabras, solo esos; si no, los que tengan alguna (y se dice) */
  let mode = 'all'; let pool = cands.filter((x) => x.all); if (!pool.length) { pool = cands; mode = qterms.length > 1 ? 'any' : 'all'; }
  pool.sort((a, b) => b.s - a.s); const cands2 = pool;
  const out = []; let total = 0; const want = offset + k; const scanMax = Math.min(cands2.length, 1500); const seenFp = new Set(); const seenSn = new Set(); const byType = {};
  for (let i = 0; i < scanMax; i++) {
    const cd = cands2[i]; const d = C[cd.cn].docs[cd.di]; const text = docText(d);
    if (phrases.length || nots.length) { const low = T.normKeepLen(text).replace(/[^a-z0-9ñ]+/g, ' '); if (phrases.length && !phrases.every((p) => low.includes(p))) continue; if (nots.length && nots.some((nw) => (' ' + low + ' ').includes(' ' + nw + ' '))) continue; if (phrases.length) cd.s *= 1.5; }
    const fpx = cd.cn + '|' + text.slice(0, 120); if (seenFp.has(fpx)) continue; seenFp.add(fpx);
    total++; byType[cd.cn] = (byType[cd.cn] || 0) + 1; if (total <= offset || out.length >= k) continue;
    const sn = T.snippet(text, qterms, { size: 240, phrase: pq.phrases[0] || '' }); const cv = d.conv ? chat.convs.get(d.conv) : null;
    /* resultados gemelos: dos mensajes distintos que repiten el mismo pasaje (un resumen relanzado, una tarea diaria) salen una vez */
    const snKey = cd.cn + '|' + sn.text; let twin = seenSn.has(snKey); if (!twin && out.length < 60) { for (let q = out.length - 1; q >= 0 && q >= out.length - 12 && !twin; q--) { const o = out[q]; if (o.type === cd.cn && Math.abs(o.snippet.length - sn.text.length) < 90 && T.containment(o.snippet, sn.text) >= 0.75 && T.containment(sn.text, o.snippet) >= 0.75) twin = true; } }
    if (twin) { total--; byType[cd.cn]--; continue; } seenSn.add(snKey);
    out.push({ type: cd.cn, role: d.role, ...(d.skip ? { auto: true } : {}), conv: d.conv || undefined, conv_title: cv ? cv.title : undefined, mid: d.mid || undefined, ref: d.ref || undefined, path: d.path || undefined, line: d.path && cd.cn !== 'chat' && cd.cn !== 'tool' ? (d.l0 || 1) + sn.line - 1 : undefined, title: d.title || undefined, ts: d.ts || undefined, snippet: sn.text, marks: sn.marks, score: Math.round(cd.s * 100) / 100 });
  }
  if (cands2.length > scanMax) { total += cands2.length - scanMax; for (let i = scanMax; i < cands2.length; i++) byType[cands2[i].cn] = (byType[cands2[i].cn] || 0) + 1; }
  return { hits: out, total, mode, by_type: byType, took_ms: Date.now() - t0, query: { terms: qterms, phrases, not: nots, types: pq.types, role: wantRole, since: sinceT, until: untilT } };
}

/* ───────────── red de ideas ───────────── */
const graphCache = new Map();
function kwConfig() { const c = ST.readJson(ST.P.keywords(), {}) || {}; return { pins: new Set((c.pins || []).map((x) => T.norm(String(x)))), banned: new Set((c.banned || []).map((x) => T.norm(String(x)))), aliases: new Map(Object.entries(c.aliases || {}).map(([a, b]) => [T.norm(a), T.norm(String(b))])) }; }
function selectDocs({ sources = ['chat'], roles = null, exts = null, since = 0, until = 0, conv = '' } = {}) {
  const sel = []; const R = roles && roles.length ? new Set(roles) : null; const E = exts && exts.length ? new Set(exts.map((x) => String(x).toLowerCase().replace(/^\./, ''))) : null;
  for (const s of sources) { const c = C[s]; if (!c) continue; for (const d of c.docs) { if (s === 'chat' && R && !R.has(d.role)) continue; if (E && (s === 'doc' || s === 'code' || s === 'note') && !E.has(d.ext)) continue; if (since && (!d.ts || d.ts < since)) continue; if (until && (!d.ts || d.ts > until)) continue; if (conv && d.conv !== conv) continue; sel.push(d); } }
  return sel;
}
/** agrupa variantes: alias del usuario y singular/plural cuando ambos existen */
function grouper(dfOf, cfg) {
  const memo = new Map(); const has = (w) => { const i = dict.get(w); return i !== undefined && dfOf.has(i); };
  return (id) => { let g = memo.get(id); if (g !== undefined) return g; let s = terms[id]; const al = cfg.aliases.get(s); if (al) s = al; else if (s.indexOf(' ') < 0 && s.charCodeAt(0) !== 35 && s.charCodeAt(0) !== 91) s = T.singular(s, has); else if (s.indexOf(' ') > 0) { const parts = s.split(' '); const last = parts[parts.length - 1]; const sg = T.singular(last, has); if (sg !== last) { const alt = parts.slice(0, -1).concat(sg).join(' '); if (has(alt)) s = alt; } } g = tid(s); memo.set(id, g); return g; };
}
/** El UNIVERSO DE IDEAS de una selección de fuentes: lo que distingue unas conversaciones de otras, ordenado por peso. Lo comparten
 *  la red, el vecindario de una idea, los caminos, los descubrimientos y el pulso en vivo; se guarda mientras no cambie el corpus. */
const spaceCache = new Map();
function spaceKey(args) { return JSON.stringify([args.sources, args.roles, args.exts, args.since, args.until, args.conv, args.common || '', !!args.generic]); }
function ideaSpace(args = {}, { maxAgeMs = 0 } = {}) {
  const k0 = spaceKey(args); const kw = ST.readText(ST.P.keywords()) || ''; const hit = spaceCache.get(k0);
  if (hit && hit.kw === kw && (hit.version === VERSION || (maxAgeMs && Date.now() - hit.at < maxAgeMs))) return hit;
  const sel = selectDocs(args); const N = sel.length; const cfg = kwConfig(); const now = Date.now(); const recentT = now - 14 * 86400000;
  if (!N) return { sel, N: 0, U: 0, cfg, groupOf: (x) => x, G: new Map(), list: [], byG: new Map(), byS: new Map(), generic: 0, commons: [], COMMON: 1, recentDocs: 0, adj: null, version: VERSION, at: now, kw };
  const df0 = new Map(); for (const d of sel) { const a = d.kw; for (let i = 0; i < a.length; i += 2) df0.set(a[i], (df0.get(a[i]) || 0) + 1); }
  const groupOf = grouper(df0, cfg);
  const G = new Map();   /* grupo → { df, w (ponderado: lo que escribe el usuario pesa más), n, recent, last, forms:Set, cdf (en cuántas conversaciones o archivos) } */
  let recentDocs = 0; const unitId = new Map(); let U = 0;
  for (const d of sel) { const uk = d.conv || d.path || d.ref || ''; let u = unitId.get(uk); if (u === undefined) { u = U++; unitId.set(uk, u); } d._u = u; }
  for (const d of sel) {
    const a = d.kw; const seen = new Set(); const wt = d.cls === 'chat' ? (d.role === 'user' ? 1.3 : 1) : d.cls === 'mem' || d.cls === 'note' ? 1.4 : 1; const rec = d.ts >= recentT; if (rec) recentDocs++;
    for (let i = 0; i < a.length; i += 2) { const g = groupOf(a[i]); let e = G.get(g); if (!e) { e = { df: 0, w: 0, n: 0, recent: 0, last: 0, first: 0, u: 0, a: 0, forms: null, cdf: 0, us: null }; G.set(g, e); } e.n += a[i + 1]; if (a[i] !== g) (e.forms || (e.forms = new Set())).add(a[i]); if (seen.has(g)) continue; seen.add(g); e.df++; e.w += wt; if (rec) e.recent++; if (d.ts > e.last) e.last = d.ts; if (d.ts && (!e.first || d.ts < e.first)) e.first = d.ts; if (d.cls === 'chat') { if (d.role === 'user') e.u++; else e.a++; } if (e.cdf < 2) { if (e.cdf === 0) { e.cdf = 1; e.us = d._u; } else if (e.us !== d._u) { e.cdf = 2; e.us = new Set([e.us, d._u]); } } else if (!e.us.has(d._u)) { e.us.add(d._u); e.cdf++; } }
  }
  const minPhrase = N < 300 ? 2 : 3; const minWord = N < 60 ? 1 : 2; const cands = []; let generic = 0;
  for (const [g, e] of G) {
    const s = terms[g]; if (cfg.banned.has(s)) continue; const pinned = cfg.pins.has(s); const isPhrase = s.indexOf(' ') > 0; const k = kindOf[g] || 'w';
    if (!pinned && !isPhrase && !args.generic && T.isGeneric(s)) { generic++; continue; }
    if (!pinned) { if (isPhrase) { if (e.df < minPhrase) continue; let mn = Infinity; for (const p of s.split(' ')) { if (T.isStop(p)) continue; const pi = dict.get(p); const pe = pi !== undefined ? G.get(groupOf(pi)) : null; mn = Math.min(mn, pe ? pe.df : e.df); } if (!isFinite(mn) || e.df / mn < 0.22) continue; } else if (e.df < minWord) continue; }
    const ratio = occN[g] ? capN[g] / occN[g] : 0; const boost = isPhrase ? 1.35 : k === 'tag' || k === 'wl' ? 1.6 : k === 'd' ? 1.2 : k === 'a' ? 1.15 : ratio > 0.55 ? 1.25 : s.length <= 3 ? 0.75 : 1;
    /* una idea es lo que distingue unas conversaciones de otras: lo que aparece en casi todas («archivo», «error») baja;
       lo que solo salió en una, también un poco (fue cosa de un día) */
    const spread = U >= 8 ? Math.pow(Math.log(1 + U / e.cdf), 0.7) * (e.cdf === 1 ? 0.75 : 1) : 1;
    cands.push({ g, s, e, score: Math.pow(e.w, 0.85) * boost * spread, k: isPhrase ? 'p' : (ratio > 0.55 && k === 'w' ? 'e' : k), pinned, share: e.df / N });
  }
  /* una expresión que explica casi todas las apariciones de una palabra la sustituye («banana unboxed» → no hace falta «unboxed») */
  const byS = new Map(cands.map((c) => [c.s, c])); const hidden = new Set();
  for (const c of cands) { if (c.k !== 'p') continue; const parts = c.s.split(' '); for (const p of parts) { const w = byS.get(p) || byS.get(T.singular(p, (x) => byS.has(x))); if (w && w.k !== 'p' && !w.pinned && c.e.df >= 0.7 * w.e.df) hidden.add(w.g); } if (parts.length === 3) for (const sub of [parts.slice(0, 2).join(' '), parts.slice(1).join(' ')]) { const b = byS.get(sub); if (b && !b.pinned && c.e.df >= 0.8 * b.e.df) hidden.add(b.g); } }
  for (const c of cands) { if (c.k !== 'p' || hidden.has(c.g)) continue; const parts = c.s.split(' '); if (parts.length === 2) { /* «effort max» y «max effort»: se queda la más frecuente */ const rev = byS.get(parts[1] + ' ' + parts[0]); if (rev && rev !== c && rev.e.df > c.e.df) hidden.add(c.g); } }
  let list = cands.filter((c) => !hidden.has(c.g));
  const commonMode = args.common || 'show'; const COMMON = N >= 200 ? 0.16 : 0.3; const commons = list.filter((c) => c.share > COMMON && !c.pinned).sort((a, b) => b.share - a.share).slice(0, 30);
  if (commonMode === 'hide') { const cs = new Set(commons.map((c) => c.g)); list = list.filter((c) => !cs.has(c.g)); }
  list.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.score - a.score);
  const out = { sel, N, U, cfg, groupOf, G, list, byG: new Map(list.map((c) => [c.g, c])), byS: new Map(list.map((c) => [c.s, c])), generic, commons, COMMON, recentDocs, adj: null, version: VERSION, at: now, kw };
  if (spaceCache.size > 5) spaceCache.delete(spaceCache.keys().next().value); spaceCache.delete(k0); spaceCache.set(k0, out); return out;
}
function graph(args = {}) {
  const t0 = Date.now(); const nodesWanted = Math.min(600, Math.max(20, parseInt(args.nodes, 10) || 140));
  const key = JSON.stringify([VERSION, args.sources, args.roles, args.exts, args.since, args.until, args.conv, nodesWanted, args.common || '', !!args.generic, ST.readText(ST.P.keywords()) || '']);
  const hit = graphCache.get(key); if (hit) return { ...hit, cached: true, took_ms: 0 };
  const sp = ideaSpace(args); const { sel, N, groupOf, list, generic, commons, COMMON, recentDocs, U } = sp;
  if (!N) return { nodes: [], edges: [], clusters: [], docs: 0, took_ms: Date.now() - t0, empty: true };
  const totalCands = list.length; const top = list.slice(0, nodesWanted); const pos = new Map(top.map((c, i) => [c.g, i])); const M = top.length;
  /* aristas: ideas que aparecen en el mismo mensaje */
  const co = new Map();
  for (const d of sel) { const a = d.kw; let present = []; for (let i = 0; i < a.length; i += 2) { const p = pos.get(groupOf(a[i])); if (p !== undefined && !present.includes(p)) present.push(p); } if (present.length < 2) continue; if (present.length > 18) { present.sort((x, y) => x - y); present = present.slice(0, 18); } for (let i = 0; i < present.length; i++) for (let j = i + 1; j < present.length; j++) { const x = Math.min(present[i], present[j]), y = Math.max(present[i], present[j]); const kk = x * M + y; co.set(kk, (co.get(kk) || 0) + 1); } }
  const minCo = N < 120 ? 1 : 2; const adj = Array.from({ length: M }, () => []);
  for (const [kk, c] of co) { if (c < minCo) continue; const i = Math.floor(kk / M), j = kk % M; /* una expresión y sus propias palabras siempre van juntas: no es una relación */ const si = top[i].s, sj = top[j].s; if ((' ' + si + ' ').includes(' ' + sj + ' ') || (' ' + sj + ' ').includes(' ' + si + ' ')) continue; const w = c / Math.sqrt(top[i].e.df * top[j].e.df); adj[i].push([j, w, c]); adj[j].push([i, w, c]); }
  const keep = new Map(); const PER = M > 300 ? 3 : M > 160 ? 4 : 5;
  for (let i = 0; i < M; i++) { adj[i].sort((a, b) => b[1] - a[1]); for (const [j, w, c] of adj[i].slice(0, PER)) { const x = Math.min(i, j), y = Math.max(i, j); keep.set(x * M + y, [x, y, Math.round(w * 1000) / 1000, c]); } }
  const edges = [...keep.values()];
  /* temas: propagación de etiquetas con pesos (determinista) */
  const nb = Array.from({ length: M }, () => []); for (const [x, y, w] of edges) { nb[x].push([y, w]); nb[y].push([x, w]); }
  const label = new Int32Array(M); for (let i = 0; i < M; i++) label[i] = i;
  for (let round = 0; round < 14; round++) { let moved = 0; for (let i = 0; i < M; i++) { if (!nb[i].length) continue; const acc = new Map(); for (const [j, w] of nb[i]) acc.set(label[j], (acc.get(label[j]) || 0) + w); let best = label[i], bw = -1; for (const [l, w] of acc) if (w > bw + 1e-9 || (Math.abs(w - bw) <= 1e-9 && l < best)) { best = l; bw = w; } if (best !== label[i]) { label[i] = best; moved++; } } if (!moved) break; }
  const groups = new Map(); for (let i = 0; i < M; i++) { const l = nb[i].length ? label[i] : -1; (groups.get(l) || groups.set(l, []).get(l)).push(i); }
  const clusters = [...groups.entries()].filter(([l]) => l !== -1).map(([, ids]) => ids).sort((a, b) => b.length - a.length); const cOf = new Int32Array(M).fill(-1);
  const clOut = clusters.map((ids, ci) => { for (const i of ids) cOf[i] = ci; const best = ids.slice().sort((a, b) => top[b].score - top[a].score).slice(0, 3).map((i) => display(top[i].g)); return { id: ci, label: best.slice(0, 2).join(' · '), top: best, size: ids.length }; });
  const overall = recentDocs / N;
  const nodes = top.map((c, i) => ({ id: c.s, label: display(c.g), v: Math.round(c.score * 100) / 100, df: c.e.df, n: c.e.n, cv: c.e.cdf, t: c.k, c: cOf[i], ...(c.pinned ? { pin: true } : {}), ...(c.share > COMMON ? { common: true } : {}), ...(c.e.df >= 4 && overall > 0 && overall < 0.9 && (c.e.recent / c.e.df) / overall > 1.7 ? { up: true } : {}), last: c.e.last || undefined, ...(c.e.forms && c.e.forms.size ? { forms: [...c.e.forms].slice(0, 6).map((f) => terms[f]) } : {}) }));
  const bySource = {}; for (const d of sel) { const kk = d.cls === 'chat' ? 'chat:' + d.role : d.cls; bySource[kk] = (bySource[kk] || 0) + 1; }
  const out = { nodes, edges, clusters: clOut, docs: N, units: U, candidates: totalCands, generic_hidden: generic, by_source: bySource, commons: commons.map((c) => ({ id: c.s, label: display(c.g), share: Math.round(c.share * 100) })), version: VERSION, took_ms: Date.now() - t0 };
  if (graphCache.size > 24) graphCache.delete(graphCache.keys().next().value); graphCache.set(key, out); return out;
}

/* ───────────── ficha de una idea ───────────── */
function keyword(args = {}) {
  const t0 = Date.now(); const sel = selectDocs(args); const cfg = kwConfig(); const df0 = new Map(); for (const d of sel) { const a = d.kw; for (let i = 0; i < a.length; i += 2) df0.set(a[i], (df0.get(a[i]) || 0) + 1); }
  const groupOf = grouper(df0, cfg); const target = dict.get(T.norm(String(args.key || '')).trim());
  if (target === undefined) return { key: args.key, found: false, total: 0, contexts: [], related: [], timeline: [] };
  const g = groupOf(target); const ids = new Set([g]);
  const hits = []; const rel = new Map(); const gdf = new Map(); const months = new Map(); const by = {}; let first = 0, last = 0;
  for (const d of sel) {
    const a = d.kw; let n = 0; const groups = new Set();
    for (let i = 0; i < a.length; i += 2) { const og = groupOf(a[i]); if (og === g) { n += a[i + 1]; ids.add(a[i]); } groups.add(og); }
    for (const og of groups) gdf.set(og, (gdf.get(og) || 0) + 1);
    if (!n) continue; hits.push({ d, n }); const kk = d.cls === 'chat' ? d.role : d.cls; by[kk] = (by[kk] || 0) + 1;
    if (d.ts) { if (!first || d.ts < first) first = d.ts; if (d.ts > last) last = d.ts; const m = new Date(d.ts).toISOString().slice(0, 7); months.set(m, (months.get(m) || 0) + 1); }
    for (const og of groups) if (og !== g) rel.set(og, (rel.get(og) || 0) + 1);
  }
  const self = terms[g]; const selfParts = new Set(self.split(' '));
  const related = [...rel.entries()].filter(([og, c]) => c >= (hits.length > 20 ? 2 : 1) && !cfg.banned.has(terms[og]) && !selfParts.has(terms[og]) && !(' ' + terms[og] + ' ').includes(' ' + self + ' '))
    .map(([og, c]) => ({ id: terms[og], label: display(og), c, w: c / Math.sqrt(Math.max(1, gdf.get(og) || 1) * hits.length) })).filter((r) => r.w > 0.08 && !(r.id.indexOf(' ') < 0 && T.isGeneric(r.id))).sort((a, b) => b.w * Math.log(2 + b.c) - a.w * Math.log(2 + a.c)).slice(0, 40).filter((r, i, all) => { if (r.id.indexOf(' ') < 0) return !all.slice(0, i).some((p) => p.id.indexOf(' ') > 0 && (' ' + p.id + ' ').includes(' ' + r.id + ' ') && p.c >= r.c * 0.7); const ws = r.id.split(' '); return !all.slice(0, i).some((p) => p.id.indexOf(' ') > 0 && p.c >= r.c * 0.7 && ws.some((w) => (' ' + p.id + ' ').includes(' ' + w + ' '))); }).slice(0, 16).map((r) => ({ id: r.id, label: r.label, c: r.c }));
  const order = args.order === 'relevant' ? (a, b) => b.n - a.n || b.d.ts - a.d.ts : (a, b) => b.d.ts - a.d.ts; hits.sort(order);
  const qt = [...ids].map((i) => terms[i]).flatMap((x) => x.split(' ')).filter((w) => !T.isStop(w)); const lim = Math.min(80, args.limit || 30); const off = args.offset || 0;
  const contexts = hits.slice(off, off + lim).map(({ d, n }) => { const text = docText(d); const sn = T.snippet(text, [...new Set(qt)], { size: 230, phrase: self.indexOf(' ') > 0 ? self : '' }); const cv = d.conv ? chat.convs.get(d.conv) : null; return { type: d.cls, role: d.role, conv: d.conv || undefined, conv_title: cv ? cv.title : undefined, mid: d.mid || undefined, ref: d.ref || undefined, path: d.path || undefined, line: d.path && d.cls !== 'chat' && d.cls !== 'tool' ? (d.l0 || 1) + sn.line - 1 : undefined, title: d.title || undefined, ts: d.ts || undefined, n, snippet: sn.text, marks: sn.marks }; });
  const convSet = new Set(hits.map((h) => h.d.conv).filter(Boolean));
  return { key: self, label: display(g), found: true, total: hits.length, n: hits.reduce((x, h) => x + h.n, 0), convs: convSet.size, first, last, by, forms: [...ids].filter((i) => i !== g).map((i) => terms[i]).slice(0, 12), pinned: cfg.pins.has(self), banned: cfg.banned.has(self), contexts, related, timeline: [...months.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([m, c]) => ({ m, c })), took_ms: Date.now() - t0 };
}

/* ───────────── el cerebro: vecindario completo, caminos, descubrimientos, tiempo y pulso en vivo (v206) ───────────── */
function nodeOf(sp, c) { const overall = sp.N ? sp.recentDocs / sp.N : 0; return { id: c.s, label: display(c.g), v: Math.round(c.score * 100) / 100, df: c.e.df, n: c.e.n, cv: c.e.cdf, t: c.k, c: -1, ...(c.pinned ? { pin: true } : {}), last: c.e.last || undefined, first: c.e.first || undefined, u: c.e.u || undefined, a: c.e.a || undefined, ...(c.e.df >= 4 && overall > 0 && overall < 0.9 && (c.e.recent / c.e.df) / overall > 1.7 ? { up: true } : {}) }; }
/** de un texto cualquiera («Metricool», «reels de metricool») a su idea en el universo; también las que quedaron fuera por corrientes o raras */
function resolveIdea(sp, key) {
  const k = T.norm(String(key || '')).replace(/\s+/g, ' ').trim(); if (!k) return null; let c = sp.byS.get(k); if (c) return c;
  const id = dict.get(k); if (id === undefined) return null; const g = sp.groupOf(id); c = sp.byG.get(g); if (c) return c;
  const e = sp.G.get(g); if (!e) return null; const sg = terms[g];
  return { g, s: sg, e, score: Math.pow(e.w, 0.85), k: sg.indexOf(' ') > 0 ? 'p' : (kindOf[g] || 'w'), pinned: false, share: e.df / Math.max(1, sp.N), loose: true };
}
const related2 = (a, b) => (' ' + a + ' ').includes(' ' + b + ' ') || (' ' + b + ' ').includes(' ' + a + ' ');
/** quién va con quién en TODO el universo (no solo en lo que se dibuja): hasta 14 vecinos por idea. Se calcula una vez por selección. */
function adjacency(sp) {
  if (sp.adj) return sp.adj; const t0 = Date.now(); const list = sp.list; const M = list.length; const idx = new Map(); for (let i = 0; i < M; i++) idx.set(list[i].g, i);
  const co = new Map(); const present = [];
  for (const d of sp.sel) { const a = d.kw; present.length = 0; for (let i = 0; i < a.length; i += 2) { const p = idx.get(sp.groupOf(a[i])); if (p !== undefined && present.indexOf(p) < 0) present.push(p); } if (present.length < 2) continue; if (present.length > 16) { present.sort((x, y) => x - y); present.length = 16; }
    for (let i = 0; i < present.length; i++) for (let j = i + 1; j < present.length; j++) { const x = present[i] < present[j] ? present[i] : present[j], y = present[i] < present[j] ? present[j] : present[i]; const kk = x * M + y; co.set(kk, (co.get(kk) || 0) + 1); } }
  const minCo = sp.N < 120 ? 1 : 2; const nb = Array.from({ length: M }, () => []);
  for (const [kk, c] of co) { if (c < minCo) continue; const i = Math.floor(kk / M), j = kk % M; if (related2(list[i].s, list[j].s)) continue; const w = c / Math.sqrt(list[i].e.df * list[j].e.df); nb[i].push([j, w, c]); nb[j].push([i, w, c]); }
  const rank = (x) => x[1] * Math.log(2 + x[2]); const top = nb.map((l) => l.slice().sort((a, b) => rank(b) - rank(a)).slice(0, 14));
  /* simétrica: si A tiene a B entre sus 14, B también puede caminar hacia A */
  const sym = top.map((l) => l.slice()); for (let i = 0; i < M; i++) for (const [j, w, c] of top[i]) if (!sym[j].some((x) => x[0] === i)) sym[j].push([i, w, c]);
  sp.adj = { idx, nb: sym, ms: Date.now() - t0 }; return sp.adj;
}
/** TODO lo que va con una idea, esté o no entre las que se dibujan: para desplegar su vecindario completo. */
function neighbors(args = {}) {
  const t0 = Date.now(); const sp = ideaSpace(args); const me = resolveIdea(sp, args.key); if (!me) return { found: false, key: args.key };
  const g = me.g; const self = me.s; const limit = Math.min(48, Math.max(4, parseInt(args.limit, 10) || 24)); const rel = new Map(); const rows = []; let hits = 0;
  for (const d of sp.sel) { const a = d.kw; let has = false; const groups = []; for (let i = 0; i < a.length; i += 2) { const og = sp.groupOf(a[i]); if (og === g) has = true; else if (groups.indexOf(og) < 0) groups.push(og); } if (!has) continue; hits++; rows.push(groups); for (const og of groups) rel.set(og, (rel.get(og) || 0) + 1); }
  const minC = hits > 20 ? 2 : 1; let list = [];
  for (const [og, c] of rel) { if (c < minC) continue; const cand = sp.byG.get(og); if (!cand || related2(cand.s, self)) continue; const w = c / Math.sqrt(cand.e.df * Math.max(1, hits)); if (w < 0.06) continue; list.push({ cand, c, w }); }
  list.sort((a, b) => b.w * Math.log(2 + b.c) - a.w * Math.log(2 + a.c));
  /* una expresión ya elegida tapa a sus palabras sueltas («reels de metricool» → no hace falta «reels» si casi siempre van juntas) */
  const picked = []; for (const r of list) { if (picked.length >= limit) break; if (picked.some((p) => related2(p.cand.s, r.cand.s) && p.c >= r.c * 0.7)) continue; picked.push(r); }
  const pos = new Map(picked.map((r, i) => [r.cand.g, i])); const pc = new Map();
  for (const groups of rows) { const here = []; for (const og of groups) { const p = pos.get(og); if (p !== undefined) here.push(p); } for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) { const x = Math.min(here[i], here[j]), y = Math.max(here[i], here[j]); const kk = x * 64 + y; pc.set(kk, (pc.get(kk) || 0) + 1); } }
  const edges = []; for (const [kk, c] of pc) { if (c < 2) continue; const x = Math.floor(kk / 64), y = kk % 64; if (related2(picked[x].cand.s, picked[y].cand.s)) continue; const w = c / Math.sqrt(picked[x].c * picked[y].c); if (w >= 0.35) edges.push([x, y, Math.round(w * 1000) / 1000, c]); }
  edges.sort((a, b) => b[2] - a[2]);
  return { found: true, key: self, node: nodeOf(sp, me), total: hits, related: picked.map((r) => ({ ...nodeOf(sp, r.cand), co: r.c, w: Math.round(r.w * 1000) / 1000 })), edges: edges.slice(0, 60), more: Math.max(0, list.length - picked.length), took_ms: Date.now() - t0 };
}
/** EL CAMINO entre dos ideas: la cadena de asociaciones más fuerte que las une, con los mensajes que prueban cada salto. */
function pathBetween(args = {}) {
  const t0 = Date.now(); const sp = ideaSpace(args); const A = resolveIdea(sp, args.from), B = resolveIdea(sp, args.to);
  if (!A || !B) return { found: false, missing: !A ? 'from' : 'to', from: A ? nodeOf(sp, A) : null, to: B ? nodeOf(sp, B) : null };
  const { idx, nb } = adjacency(sp); const ia = idx.get(A.g), ib = idx.get(B.g); const from = nodeOf(sp, A), to = nodeOf(sp, B);
  if (ia === undefined || ib === undefined) { const X = ia === undefined ? A : B; return { found: false, reason: X.e.df < 3 ? 'rare' : 'common', which: ia === undefined ? 'from' : 'to', from, to }; }
  if (ia === ib) return { found: true, from, to, paths: [{ ideas: [from], hops: [], strength: 1 }], took_ms: Date.now() - t0 };
  const M = sp.list.length; const cost = (w) => 0.35 - Math.log(Math.min(1, w * 2.2) + 0.001);
  const run = (ban) => {
    const dist = new Float64Array(M).fill(Infinity), prev = new Int32Array(M).fill(-1), hop = new Uint8Array(M), done = new Uint8Array(M); dist[ia] = 0; const heap = [[0, ia]];
    const push = (x) => { heap.push(x); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0]; const last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = i * 2 + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) { const [du, u] = pop(); if (done[u]) continue; done[u] = 1; if (u === ib) break; if (hop[u] >= 6) continue; for (const [v, w] of nb[u]) { if (done[v] || (ban && ban.has(v))) continue; const nd = du + cost(w); if (nd < dist[v]) { dist[v] = nd; prev[v] = u; hop[v] = hop[u] + 1; push([nd, v]); } } }
    if (!isFinite(dist[ib])) return null; const seq = []; for (let x = ib; x !== -1; x = prev[x]) seq.push(x); seq.reverse(); return { seq, cost: dist[ib] };
  };
  const best = run(null); if (!best) return { found: false, reason: 'apart', from, to, took_ms: Date.now() - t0 };
  const found = [best]; const seenKey = new Set([best.seq.join('>')]);
  for (const x of best.seq.slice(1, -1)) { if (found.length >= 3) break; const alt = run(new Set([x])); if (alt && alt.cost <= best.cost * 1.9 + 0.6 && !seenKey.has(alt.seq.join('>'))) { seenKey.add(alt.seq.join('>')); found.push(alt); } }
  if (found.length < 3 && best.seq.length === 2) { /* unidas directamente: enseñar también el rodeo más corto, que suele explicar el porqué */ const direct = new Set(); const savedNb = nb[ia]; nb[ia] = savedNb.filter((x) => x[0] !== ib); const savedNb2 = nb[ib]; nb[ib] = savedNb2.filter((x) => x[0] !== ia); try { const alt = run(direct); if (alt && !seenKey.has(alt.seq.join('>'))) found.push(alt); } finally { nb[ia] = savedNb; nb[ib] = savedNb2; } }
  /* pruebas de cada salto, en una sola pasada por los documentos */
  const hopsOf = found.map((f) => f.seq.slice(0, -1).map((x, i) => { const y = f.seq[i + 1]; const e = nb[x].find((q) => q[0] === y) || nb[y].find((q) => q[0] === x) || [y, 0, 0]; return { x, y, ga: sp.list[x].g, gb: sp.list[y].g, w: e[1], c: e[2], total: 0, docs: [] }; }));
  const all = hopsOf.flat(); const need = new Set(); for (const h of all) { need.add(h.ga); need.add(h.gb); }
  for (const d of sp.sel) { const a = d.kw; let got = null; for (let i = 0; i < a.length; i += 2) { const og = sp.groupOf(a[i]); if (need.has(og)) (got || (got = new Set())).add(og); } if (!got || got.size < 2) continue; for (const h of all) { if (!got.has(h.ga) || !got.has(h.gb)) continue; h.total++; if (h.docs.length < 2) h.docs.push(d); else { const old = h.docs[0].ts <= h.docs[1].ts ? 0 : 1; if ((d.ts || 0) > (h.docs[old].ts || 0)) h.docs[old] = d; } } }
  const ev = (h) => h.docs.sort((p, q) => (q.ts || 0) - (p.ts || 0)).map((d) => { const words = [...new Set((sp.list[h.x].s + ' ' + sp.list[h.y].s).split(' ').filter((w) => !T.isStop(w)))]; const sn = T.snippet(docText(d), words, { size: 220 }); const cv = d.conv ? chat.convs.get(d.conv) : null; return { type: d.cls, role: d.role, conv: d.conv || undefined, conv_title: cv ? cv.title : undefined, mid: d.mid || undefined, ref: d.ref || undefined, path: d.path || undefined, title: d.title || undefined, ts: d.ts || undefined, snippet: sn.text, marks: sn.marks }; });
  const paths = found.map((f, pi) => ({ ideas: f.seq.map((x) => nodeOf(sp, sp.list[x])), hops: hopsOf[pi].map((h) => ({ a: sp.list[h.x].s, b: sp.list[h.y].s, w: Math.round(h.w * 1000) / 1000, c: h.c, total: h.total, evidence: ev(h) })), strength: Math.round(Math.exp(-(f.cost - 0.35 * (f.seq.length - 1)) / Math.max(1, f.seq.length - 1)) * 100) / 100 }));
  return { found: true, from, to, paths, took_ms: Date.now() - t0 };
}
/** DESCUBRIMIENTOS: lo que la red sabe de ti y no se ve a simple vista. Todo calculado aquí, sin modelo y sin coste. */
function insights(args = {}) {
  const t0 = Date.now(); const sp = ideaSpace(args); if (!sp.N) return { docs: 0, sections: [] };
  const now = Date.now(), day = 86400000; const overall = sp.recentDocs / sp.N; const it = (c, meta = {}) => ({ id: c.s, label: display(c.g), df: c.e.df, ...meta }); const top = sp.list.slice(0, 700);
  const rising = overall > 0 && overall < 0.9 ? top.filter((c) => c.e.df >= 4 && (c.e.recent / c.e.df) / overall > 1.7).sort((a, b) => b.e.recent - a.e.recent).slice(0, 8).map((c) => it(c, { n: c.e.recent })) : [];
  const fresh = top.filter((c) => c.e.first && now - c.e.first < 10 * day && c.e.df >= 2).sort((a, b) => b.score - a.score).slice(0, 8).map((c) => it(c, { since: c.e.first }));
  const asleep = sp.list.slice(0, 260).filter((c) => c.e.last && now - c.e.last > 30 * day && c.e.df >= 6).sort((a, b) => b.score - a.score).slice(0, 8).map((c) => it(c, { days: Math.round((now - c.e.last) / day) }));
  const yours = top.filter((c) => c.e.u >= 4 && c.e.u / Math.max(1, c.e.u + c.e.a) >= 0.72).sort((a, b) => b.e.u - a.e.u).slice(0, 8).map((c) => it(c, { u: c.e.u, a: c.e.a }));
  const agents = top.filter((c) => c.e.a >= 10 && c.e.u === 0).sort((a, b) => b.e.a - a.e.a).slice(0, 8).map((c) => it(c, { a: c.e.a }));
  const g = graph({ ...args, nodes: 220 }); const cl = g.nodes.map((n) => n.c); const bw = new Float32Array(g.nodes.length); const bset = g.nodes.map(() => new Set()); const deg = new Float32Array(g.nodes.length); const pairs = [];
  for (const [x, y, w, c] of g.edges) { deg[x] += w; deg[y] += w; if (cl[x] >= 0 && cl[y] >= 0 && cl[x] !== cl[y]) { bw[x] += w; bw[y] += w; bset[x].add(cl[y]); bset[y].add(cl[x]); pairs.push([x, y, w, c]); } }
  const cname = (ci) => (g.clusters[ci] ? g.clusters[ci].label : '');
  const bridges = g.nodes.map((n, i) => ({ n, i, s: bw[i] * (1 + bset[i].size) })).filter((x) => bset[x.i].size >= 1 && x.s > 0).sort((a, b) => b.s - a.s).slice(0, 8).map((x) => ({ id: x.n.id, label: x.n.label, df: x.n.df, links: [cname(cl[x.i]), ...[...bset[x.i]].slice(0, 3).map(cname)].filter(Boolean) }));
  const odd = pairs.sort((a, b) => b[2] * Math.log(2 + b[3]) - a[2] * Math.log(2 + a[3])).slice(0, 8).map(([x, y, w, c]) => ({ a: { id: g.nodes[x].id, label: g.nodes[x].label }, b: { id: g.nodes[y].id, label: g.nodes[y].label }, c, themes: [cname(cl[x]), cname(cl[y])] }));
  const hubs = g.nodes.map((n, i) => ({ n, d: deg[i] })).sort((a, b) => b.d - a.d).slice(0, 6).map((x) => ({ id: x.n.id, label: x.n.label, df: x.n.df }));
  const sections = [
    { id: 'rising', icon: 'trending-up', title: 'En alza estos días', hint: 'De lo que más hablas últimamente, comparado con lo habitual', items: rising },
    { id: 'fresh', icon: 'sparkles', title: 'Ideas nuevas', hint: 'Han aparecido por primera vez en los últimos 10 días', items: fresh },
    { id: 'bridges', icon: 'waypoints', title: 'Puentes', hint: 'Ideas que unen temas distintos: por ellas pasan tus proyectos de uno a otro', items: bridges },
    { id: 'pairs', icon: 'link', title: 'Uniones entre temas', hint: 'Dos ideas de temas distintos que aparecen juntas más de lo esperable', items: odd },
    { id: 'asleep', icon: 'moon', title: 'Dormidas', hint: 'Fueron importantes y llevan más de un mes sin salir', items: asleep },
    { id: 'yours', icon: 'user', title: 'Lo que sobre todo dices tú', hint: 'Tus palabras: el agente casi no las usa', items: yours },
    { id: 'agents', icon: 'bot', title: 'Lo que solo dice el agente', hint: 'Su jerga: tú nunca la has escrito', items: agents },
    { id: 'hubs', icon: 'circle-dot', title: 'Centros', hint: 'Las ideas con más uniones', items: hubs },
  ].filter((s) => s.items.length);
  return { docs: sp.N, ideas: sp.list.length, sections, took_ms: Date.now() - t0 };
}
/** cómo ha ido cambiando el peso de cada idea, semana a semana (para reproducir la vida del cerebro) */
function series(args = {}) {
  const t0 = Date.now(); const sp = ideaSpace(args); const want = new Map(); for (const id of (Array.isArray(args.ids) ? args.ids : String(args.ids || '').split('|')).slice(0, 600)) { const c = resolveIdea(sp, id); if (c) want.set(c.g, c.s); }
  let lo = Infinity, hi = 0; for (const d of sp.sel) { if (!d.ts) continue; if (d.ts < lo) lo = d.ts; if (d.ts > hi) hi = d.ts; } if (!isFinite(lo) || !want.size) return { buckets: [], rows: {}, max: 0 };
  const WEEK = 7 * 86400000; const span = hi - lo; const step = span > 400 * 86400000 ? 30.4375 * 86400000 : span > 21 * 86400000 ? WEEK : 86400000; const B = Math.min(160, Math.floor(span / step) + 1);
  const rows = new Map(); for (const sid of want.values()) rows.set(sid, new Array(B).fill(0)); const totals = new Array(B).fill(0); let max = 0;
  for (const d of sp.sel) { if (!d.ts) continue; const bi = Math.min(B - 1, Math.floor((d.ts - lo) / step)); totals[bi]++; const a = d.kw; const seen = []; for (let i = 0; i < a.length; i += 2) { const sid = want.get(sp.groupOf(a[i])); if (!sid || seen.indexOf(sid) >= 0) continue; seen.push(sid); const r = rows.get(sid); r[bi]++; if (r[bi] > max) max = r[bi]; } }
  return { step: step === WEEK ? 'week' : step > WEEK ? 'month' : 'day', buckets: totals.map((n, i) => ({ t: lo + i * step, n })), rows: Object.fromEntries(rows), max, took_ms: Date.now() - t0 };
}
/** buscar una idea por su nombre entre TODAS las del universo (no solo las que se dibujan) */
function ideaSuggest(args = {}) { const sp = ideaSpace(args); const q = T.norm(String(args.q || '')).replace(/\s+/g, ' ').trim(); const limit = Math.min(30, Math.max(1, parseInt(args.limit, 10) || 10)); if (q.length < 2) return { items: [] }; const a = [], b = []; for (const c of sp.list) { const at = c.s.indexOf(q); if (at < 0) continue; (at === 0 || c.s[at - 1] === ' ' ? a : b).push(c); if (a.length >= limit) break; } const pick = a.concat(b).slice(0, limit); if (!pick.length) { const c = resolveIdea(sp, q); if (c) pick.push(c); } return { items: pick.map((c) => ({ id: c.s, label: display(c.g), df: c.e.df, cv: c.e.cdf })) }; }
/** las ideas de un texto que acaba de decirse (pulso en vivo). No toca el diccionario: solo lee. */
function ideasOf(args = {}) {
  const sp = ideaSpace({ sources: ['chat'] }, { maxAgeMs: 90000 }); const max = Math.min(40, Math.max(1, parseInt(args.max, 10) || 14)); const c = T.candidates(String(args.text || '').slice(0, 12000), { clean: true, maxPhrase: 3 }); const out = [];
  for (const v of c.values()) {
    let sid = v.n, label = v.o, known = false, df = 0, kind = v.w > 1 ? 'p' : (v.kind || 'w'); const id0 = dict.get(v.n);
    if (id0 !== undefined) { const g = sp.groupOf(id0); const cand = sp.byG.get(g); sid = terms[g]; if (cand) { known = true; df = cand.e.df; label = display(g); kind = cand.k; } else { const e = sp.G.get(g); if (e) { df = e.df; label = display(g) || v.o; } } }
    const phrase = sid.indexOf(' ') > 0; const proper = v.cap > 0 || v.kind === 'a' || v.kind === 'd';
    if (sp.cfg.banned.has(sid)) continue;
    if (!known) { if (!phrase && (T.isGeneric(sid) || T.isStop(sid) || (sid.length < 4 && !proper))) continue; if (phrase && v.c < 2 && !proper) continue; if (/^\d/.test(sid) && !/[a-zñ]/.test(sid)) continue; }
    out.push({ id: sid, label: known ? label : (proper || phrase ? v.o : v.o.toLowerCase()), n: v.c, known, df, t: kind, ...(proper && !known ? { proper: true } : {}) });
  }
  /* una expresión tapa a las palabras sueltas que solo existen por ella */
  const phrases = out.filter((x) => x.id.indexOf(' ') > 0); const kept = out.filter((x) => x.id.indexOf(' ') > 0 || !phrases.some((p) => p.n >= x.n && (' ' + p.id + ' ').includes(' ' + x.id + ' ')));
  /* y una expresión de tres palabras, a las de dos que lleva dentro */
  for (let i = kept.length - 1; i >= 0; i--) { const x = kept[i]; if (x.id.split(' ').length === 2 && kept.some((p) => p !== x && p.id.split(' ').length === 3 && p.n >= x.n && (' ' + p.id + ' ').includes(' ' + x.id + ' '))) kept.splice(i, 1); }
  const merged = new Map(); for (const x of kept) { const m = merged.get(x.id); if (m) m.n += x.n; else merged.set(x.id, x); }
  return { ideas: [...merged.values()].sort((a, b) => (b.known ? 2 : 1) * b.n * (b.id.indexOf(' ') > 0 ? 1.3 : 1) - (a.known ? 2 : 1) * a.n * (a.id.indexOf(' ') > 0 ? 1.3 : 1)).slice(0, max) };
}

/* ───────────── línea de tiempo y conversaciones ───────────── */
function timeline({ since = 0, until = 0, tz = 0 } = {}) {
  const days = new Map(); const off = (Number(tz) || 0) * 60000; const add = (ts, f) => { if (!ts || (since && ts < since) || (until && ts > until)) return; const k = new Date(ts + off).toISOString().slice(0, 10); let d = days.get(k); if (!d) { d = { day: k, user: 0, assistant: 0, mem: 0, note: 0, convs: new Set() }; days.set(k, d); } f(d); };
  for (const d of C.chat.docs) add(d.ts, (x) => { x[d.role === 'user' ? 'user' : 'assistant']++; if (d.conv) x.convs.add(d.conv); });
  for (const d of C.mem.docs) if (d.role !== 'core') add(d.ts, (x) => { x.mem++; });
  const seenNote = new Set(); for (const d of C.note.docs) { if (seenNote.has(d.path)) continue; seenNote.add(d.path); add(d.ts, (x) => { x.note++; }); }
  return { days: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)).map((d) => ({ day: d.day, user: d.user, assistant: d.assistant, mem: d.mem, note: d.note, convs: d.convs.size })) };
}
function day({ day: dayStr = '', tz = 0 } = {}) {
  const off = (Number(tz) || 0) * 60000; const from = Date.parse(dayStr + 'T00:00:00Z') - off; const to = from + 86400000; if (!isFinite(from)) return { day: dayStr, convs: [], ideas: [], mem: [], notes: [] };
  const cv = new Map(); const df = new Map(); const sel = [];
  for (const d of C.chat.docs) { if (!(d.ts >= from && d.ts < to)) continue; sel.push(d); let c = cv.get(d.conv); if (!c) { const meta = chat.convs.get(d.conv) || {}; c = { id: d.conv, title: meta.title || '', n: 0, first: d.ts, last: d.ts, mid: d.mid, opener: '' }; cv.set(d.conv, c); } c.n++; if (d.ts < c.first) { c.first = d.ts; c.mid = d.mid; } if (d.ts > c.last) c.last = d.ts; if (d.role === 'user' && !c.opener) c.opener = d.text.replace(/\s+/g, ' ').slice(0, 160); const a = d.kw; for (let i = 0; i < a.length; i += 2) df.set(a[i], (df.get(a[i]) || 0) + 1); }
  const cfg = kwConfig(); const ideas = [...df.entries()].filter(([id, c]) => !cfg.banned.has(terms[id]) && c >= (sel.length > 30 ? 2 : 1)).map(([id, c]) => ({ id, c, sc: c * (terms[id].indexOf(' ') > 0 ? 1.5 : 1) * Math.log(2 + C.chat.docs.length / (1 + (csrDf(id) || c))) })).sort((a, b) => b.sc - a.sc).slice(0, 14).map((x) => ({ id: terms[x.id], label: display(x.id), c: x.c }));
  const mem = C.mem.docs.filter((d) => d.role !== 'core' && d.ts >= from && d.ts < to).map((d) => ({ ref: d.ref, role: d.role, title: d.title, text: (d.text || '').slice(0, 200), ts: d.ts }));
  const seenN = new Set(); const notes = []; for (const d of C.note.docs) { if (!(d.ts >= from && d.ts < to) || seenN.has(d.path)) continue; seenN.add(d.path); notes.push({ path: d.path, title: d.title, ts: d.ts }); }
  return { day: dayStr, messages: sel.length, convs: [...cv.values()].sort((a, b) => a.first - b.first), ideas, mem, notes };
}
function csrDf(id) { const csr = csrOf(C.chat); if (id >= csr.n) return 0; return csr.off[id + 1] - csr.off[id]; }
function convs({ limit = 60, offset = 0, q = '' } = {}) { let l = [...chat.convs.values()]; if (q) { const nq = T.norm(q); l = l.filter((c) => T.norm(c.title).includes(nq)); } l.sort((a, b) => b.last - a.last); return { total: l.length, convs: l.slice(offset, offset + limit) }; }
/** Mensajes de una conversación alrededor de uno dado (para «abrir en su contexto»). */
function convAround({ conv = '', mid = '', before = 6, after = 8, ts = 0 } = {}) {
  const list = C.chat.docs.filter((d) => d.conv === conv).sort((a, b) => (a.ts || 0) - (b.ts || 0)); if (!list.length) return { conv, messages: [], found: false };
  let at = mid ? list.findIndex((d) => d.mid === mid) : -1; if (at < 0 && ts) { at = list.findIndex((d) => d.ts >= ts); } if (at < 0) at = mid || ts ? 0 : list.length - 1;
  const a = Math.max(0, at - before), b = Math.min(list.length, at + after + 1); const meta = chat.convs.get(conv) || {};
  return { conv, title: meta.title || '', total: list.length, from: a, at: at - a, found: true, src: meta.src || list[0].path, messages: list.slice(a, b).map((d) => ({ mid: d.mid, role: d.role, ts: d.ts, ...(d.skip ? { auto: d.skip } : {}), text: d.text.length > 6000 ? d.text.slice(0, 6000) + '…' : d.text })) };
}
/** Ideas principales de un documento (nota, archivo) y otros documentos que las comparten. */
function docInfo({ path: p = '' } = {}) {
  const docs = []; for (const cn of ['note', 'doc', 'code']) for (const d of C[cn].docs) if (d.path === p) docs.push(d); if (!docs.length) return { path: p, found: false, ideas: [], similar: [] };
  const own = new Map(); for (const d of docs) { const a = d.kw; for (let i = 0; i < a.length; i += 2) own.set(a[i], (own.get(a[i]) || 0) + a[i + 1]); }
  const cls = docs[0].cls; const N = C[cls].docs.length; const dfm = new Map(); for (const d of C[cls].docs) { const a = d.kw; for (let i = 0; i < a.length; i += 2) if (own.has(a[i])) dfm.set(a[i], (dfm.get(a[i]) || 0) + 1); }
  let ideas = [...own.entries()].filter(([id]) => { const t = terms[id]; const c0 = t.charCodeAt(0); return c0 !== 35 && c0 !== 91 && !(t.indexOf(' ') < 0 && T.isGeneric(t)); }).map(([id, c]) => ({ id, c, sc: c * Math.log(1 + N / (dfm.get(id) || 1)) * (terms[id].indexOf(' ') > 0 ? 1.4 : 1) })).sort((a, b) => b.sc - a.sc).slice(0, 40);
  const phr = ideas.filter((x) => terms[x.id].indexOf(' ') > 0).map((x) => ' ' + terms[x.id] + ' '); ideas = ideas.filter((x) => terms[x.id].indexOf(' ') > 0 ? !phr.some((p) => p.length > terms[x.id].length + 2 && p.includes(' ' + terms[x.id] + ' ')) : !phr.some((p) => p.includes(' ' + terms[x.id] + ' '))).slice(0, 18);
  const topIds = new Set(ideas.slice(0, 16).map((x) => x.id)); const sim = new Map();
  for (const cn of ['note', 'doc']) for (const d of C[cn].docs) { if (d.path === p) continue; const a = d.kw; let n = 0; for (let i = 0; i < a.length; i += 2) if (topIds.has(a[i])) n++; if (n >= 3) { const e = sim.get(d.path) || { path: d.path, title: d.title, type: cn, n: 0 }; e.n = Math.max(e.n, n); sim.set(d.path, e); } }
  return { path: p, found: true, ideas: ideas.map((x) => ({ id: terms[x.id], label: display(x.id), c: x.c })), similar: [...sim.values()].sort((a, b) => b.n - a.n).slice(0, 12) };
}
function suggest({ q = '', limit = 10 } = {}) { const nq = T.norm(q).trim(); if (nq.length < 2) return { items: [] }; const out = []; const csr = csrOf(C.chat); for (const [w, id] of dict) { if (!w.startsWith(nq) || w === nq) continue; const dfv = id < csr.n ? csr.off[id + 1] - csr.off[id] : 0; const kwn = occN[id]; if (!dfv && !kwn) continue; out.push({ id: w, label: display(id), n: Math.max(dfv, kwn) }); if (out.length > 400) break; } out.sort((a, b) => b.n - a.n); return { items: out.slice(0, limit) }; }

/* ───────────── protocolo ───────────── */
const OPS = { status: async () => status(), sync: async (a) => sync(a || {}), search: async (a) => search(a || {}), graph: async (a) => graph(a || {}), keyword: async (a) => keyword(a || {}), timeline: async (a) => timeline(a || {}), day: async (a) => day(a || {}), convs: async (a) => convs(a || {}), conv: async (a) => convAround(a || {}), docinfo: async (a) => docInfo(a || {}), neighbors: async (a) => neighbors(a || {}), path: async (a) => pathBetween(a || {}), insights: async (a) => insights(a || {}), series: async (a) => series(a || {}), ideasOf: async (a) => ideasOf(a || {}), ideaSuggest: async (a) => ideaSuggest(a || {}), suggest: async (a) => suggest(a || {}), ping: async () => ({ pong: Date.now() }) };
if (parentPort) {
  parentPort.on('message', async (m) => {
    if (!m || typeof m !== 'object') return; const fn = OPS[m.op];
    if (!fn) return post({ id: m.id, ok: false, error: 'operación desconocida: ' + m.op });
    try { const result = await fn(m.args); post({ id: m.id, ok: true, result }); } catch (e) { post({ id: m.id, ok: false, error: String((e && e.stack) || e).slice(0, 800) }); }
  });
  emit('boot', { root: ROOT });
}
export default { OPS, status, sync, search, graph, keyword, neighbors, pathBetween, insights, series, ideasOf, timeline, day, convs, convAround, docInfo, suggest };
