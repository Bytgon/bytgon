// lib/mm-recall.js — 🐲 Bytgon · v205 «Memoria 2» · EVOCACIÓN: qué recuerdos vienen al caso, al instante y diciendo por qué
// =====================================================================================================================
// Qué fallaba: la evocación automática casaba palabras sueltas de 4 letras contra una lista «kws» (sin plurales, sin
// peso: «para» valía lo mismo que «metricool»), la búsqueda semántica dependía de un servicio externo que ya no responde
// (y mezclaba vectores de tamaños distintos), el diario antiguo y las recetas iban por otro camino, y nadie podía ver
// por qué el agente había recordado una cosa y no otra.
//
// Qué hace este módulo (sin red, sin dependencias, pensado para ejecutarse en cada turno en menos de 5 ms):
//   · ÍNDICE EN MEMORIA de todos los recuerdos vigentes (y del diario antiguo), rehecho solo cuando la memoria cambia.
//   · PUNTUACIÓN BM25 por campos (texto, etiquetas, sujeto/nombre) con dos niveles de coincidencia: palabra exacta y raíz
//     («publicar» ↔ «publicado», «tareas» ↔ «tarea»). Una palabra rara pesa mucho; una que sale en todas partes, casi nada.
//   · ASOCIACIÓN (opcional): el índice de conversaciones presta «palabras vecinas» aprendidas de TUS conversaciones, de
//     modo que «factura» también despierta lo guardado sobre «gestoría» si en tus chats suelen ir juntas.
//   · VIGENCIA: lo sustituido o caducado no entra; lo volátil viejo baja; un 📌 solo suma mientras la nota sigue fresca;
//     si dos notas vigentes hablan de lo mismo, va primero la reciente y la otra lleva aviso.
//   · EXPLICACIÓN: cada resultado dice qué palabras casaron y cuánto aportó cada parte de la puntuación.
//   · REPASO sin coste: duplicados, hechos en conflicto, estados caducados, fijados antiguos, secretos, notas que nunca
//     se han usado. `consolidate` solo cambia estados (reversible); no borra nada.
// =====================================================================================================================
import T from './mm-text.js';
import ST from './mm-store.js';
import AGM from './ag-memory.js';

export const RECALL_BUILD = 205;
const K1 = 1.2, B = 0.6;

/* ───────────── índice ───────────── */
let IX = { rev: -1, diary: '', docs: [], df: new Map(), sdf: new Map(), avg: 1, n: 0 };
let BG = null;      /* { n, df: Map(term → nº de mensajes) } — frecuencia en las conversaciones (opcional) */
let ASSOC = null;   /* Map(term → [[vecina, peso 0–1], …]) — opcional */
export function setBackground(bg) { BG = bg && bg.df instanceof Map ? bg : (bg && bg.df ? { n: bg.n || 1, df: new Map(Object.entries(bg.df)) } : null); IX.rev = -1; }
export function setAssociations(a) { ASSOC = a instanceof Map ? a : (a ? new Map(Object.entries(a)) : null); }

function docOf(it) {
  const tf = new Map(), sf = new Map(); let len = 0;
  const add = (text, w) => { for (const t of T.contentTokens(text, { clean: false })) { tf.set(t, (tf.get(t) || 0) + w); const s = T.stem(t); sf.set(s, (sf.get(s) || 0) + w); len += 1; } };
  if (it.type === 'fact') { add(it.subject, 1.6); add(it.predicate, 0.8); add(it.object, 1); }
  else if (it.type === 'skill') { add(it.name, 2.2); add((it.steps || []).join('\n').slice(0, 6000), 0.8); }
  else add(String(it.text || '').slice(0, 8000), 1);
  for (const tag of (it.tags || [])) add(String(tag).replace(/[/_-]/g, ' '), 2);
  /* de qué trata: el asunto de un hecho («el modelo del agente») o el nombre de una receta. Si el mensaje lo nombra entero, viene al caso
     aunque sus palabras sean corrientes («modelo», «agente») y por separado no pesen. */
  const key = it.type === 'fact' ? keyTokens(it.subject) : it.type === 'skill' ? T.contentTokens(String(it.name || ''), { clean: false }) : null;
  return { it, tf, sf, len: Math.max(1, len), key: key && key.length ? [...new Set(key)] : null };
}
const HARD = new Set(['para', 'como', 'esta', 'este', 'esto', 'esos', 'esas', 'estos', 'estas', 'desde', 'sobre', 'entre', 'hasta', 'donde', 'cuando', 'porque', 'pero', 'tiene', 'tener', 'hacer', 'todo', 'toda', 'todos', 'todas', 'cada', 'otro', 'otra', 'with', 'from', 'that', 'this', 'what', 'when', 'your', 'have']);
const keyTokens = (text) => T.allTokens(String(text || '')).filter((t) => t.length >= 4 && !HARD.has(t) && !/^\d+$/.test(t));
function index() {
  const rev = ST.rev(); const dsig = ST.diaryDays().length + ':' + ((ST.diaryDays()[0] || {}).updatedAt || '');
  if (IX.rev === rev && IX.diary === dsig) return IX;
  const docs = [];
  for (const it of ST.items()) docs.push(docOf(it));
  for (const d of ST.diaryEntries()) docs.push(docOf({ id: d.id, type: 'diary', text: d.text, tags: (d.keywords || []).slice(0, 6), kind: d.role === 'recipe' || d.role === 'success' ? 'recipe' : d.role === 'failure' ? 'lesson' : d.role === 'user_pref' ? 'preference' : d.role === 'decision' ? 'decision' : 'note', imp: 3, pin: false, vol: AGM.classifyVolatility(d.text) === 'volatile' ? 'volatile' : 'versioned', status: 'active', ts: d.ts, seen: '', until: '', rc: 0, date: d.date, chunk: d.chunk }));
  const df = new Map(), sdf = new Map(); let total = 0;
  for (const d of docs) { total += d.len; for (const t of d.tf.keys()) df.set(t, (df.get(t) || 0) + 1); for (const s of d.sf.keys()) sdf.set(s, (sdf.get(s) || 0) + 1); }
  IX = { rev, diary: dsig, docs, df, sdf, avg: total / Math.max(1, docs.length), n: docs.length };
  return IX;
}
const idf = (n, d) => Math.log(1 + (n - d + 0.5) / (d + 0.5));
/* lo que es moneda corriente en las conversaciones del usuario informa poco aunque sea raro en la memoria */
function commonness(term) { if (!BG || !BG.n) return 1; const d = BG.df.get(term) || 0; const share = d / BG.n; return share > 0.25 ? 0.35 : share > 0.12 ? 0.55 : share > 0.05 ? 0.8 : 1; }

/* ───────────── consulta ───────────── */
function queryOf(text, { expand = true } = {}) {
  const raw = String(text || ''); const toks = T.contentTokens(raw.length > 6000 ? raw.slice(0, 3000) + ' ' + raw.slice(-3000) : raw);
  const ix = index(); const terms = new Map();
  for (const t of toks) { if (terms.has(t)) { terms.get(t).qf++; continue; } const d = ix.df.get(t) || 0; const s = T.stem(t); const sd = ix.sdf.get(s) || 0; terms.set(t, { t, s, qf: 1, w: 1, idf: idf(ix.n, d) * commonness(t), sidf: idf(ix.n, Math.max(sd, d)) * commonness(t), known: d > 0 || sd > 0 }); }
  if (expand && ASSOC && terms.size && terms.size <= 40) {
    const base = [...terms.values()].filter((q) => q.known || ASSOC.has(q.t)).sort((a, b) => b.idf - a.idf).slice(0, 10);
    for (const q of base) for (const [nb, w] of (ASSOC.get(q.t) || []).slice(0, 5)) { if (terms.has(nb) || T.isStop(nb)) continue; const d = ix.df.get(nb) || 0; if (!d) continue; terms.set(nb, { t: nb, s: T.stem(nb), qf: 1, w: 0.3 * Math.min(1, w), idf: idf(ix.n, d) * commonness(nb), sidf: idf(ix.n, d) * commonness(nb), known: true, via: q.t }); }
  }
  return [...terms.values()];
}
function scoreDoc(d, q, ix) {
  let s = 0, exact = 0, loose = 0; const why = []; const norm = 1 - B + B * (d.len / ix.avg);
  for (const t of q) {
    let tf = d.tf.get(t.t) || 0; let part = 0;
    if (tf) { part = t.idf * (tf * (K1 + 1)) / (tf + K1 * norm) * t.w; if (!t.via) exact++; why.push(t.via ? `${t.t} (≈${t.via})` : t.t); }
    else { tf = d.sf.get(t.s) || 0; if (tf && t.s.length >= 3) { part = 0.55 * t.sidf * (tf * (K1 + 1)) / (tf + K1 * norm) * t.w; if (!t.via) loose++; why.push(t.t + '~'); } }
    s += part;
  }
  return { s, exact, loose, why };
}
const SAT = (K1 + 1) / (1 + K1 * 0.7);
/* techo de la puntuación léxica: las 4 palabras más informativas de la consulta… y nunca menos que «dos palabras raras»,
   para que una consulta de una o dos palabras corrientes no parezca una coincidencia perfecta */
function ceiling(q, ix, floor = true) { const top = q.filter((t) => !t.via).map((t) => t.idf * SAT).sort((a, b) => b - a).slice(0, 4); const c = top.reduce((a, b) => a + b, 0) || 1; return floor ? Math.max(c, 2 * idf(ix.n, 1) * SAT) : c; }

/**
 * Evoca recuerdos para un texto.
 *   opts: { k=6, min (puntuación mínima), types:['episodic','fact','skill','diary'], includeOld=false, auto=false, now }
 * Devuelve [{ id, layer, type, kind, text, ts, first_ts, status, volatile, stale, pin, imp, note, score, why:[…], parts:{rel,fresh,imp,pin,use} }]
 * `layer` usa los nombres de siempre (episodic · semantic · skill) para quien ya los conoce.
 */
export function recall(text, opts = {}) {
  const now = opts.now || Date.now(); const k = Math.min(30, Math.max(1, opts.k || 6)); const auto = !!opts.auto;
  const q = queryOf(text, { expand: opts.expand !== false }); if (!q.length) return [];
  const ix = index(); const top = ceiling(q, ix, auto); const types = opts.types && opts.types.length ? new Set(opts.types) : null; const cand = [];
  const rare = (t) => (ix.df.get(t.t) || 0) <= Math.max(3, ix.n * 0.03);
  const qAll = new Set(T.allTokens(String(text || '').slice(0, 6000))); const qStems = new Set([...qAll].map((t) => T.stem(t)));
  const named = (d) => { const k = d.key; if (!k) return 0; let n = 0; for (const t of k) if (qAll.has(t) || qStems.has(T.stem(t))) n++; if (d.it.type === 'fact') return n === k.length && (k.length >= 2 || (k[0].length >= 5 && !T.isStop(k[0]) && !T.isGeneric(k[0]))) ? (k.length >= 2 ? 0.6 : 0.45) : 0; return k.length >= 2 && n >= 2 && n / k.length >= 0.75 ? 0.55 : 0; };
  for (const d of ix.docs) {
    const it = d.it; if (types && !types.has(it.type)) continue;
    const live = it.type === 'diary' ? true : ST.isLive(it, now); if (!live && !opts.includeOld) continue;
    const r = scoreDoc(d, q, ix); const about = named(d); if (!r.s && !about) continue;
    if (about) r.why.push(it.type === 'fact' ? 'asunto: ' + String(it.subject || '').toLowerCase() : 'receta: ' + String(it.name || '').toLowerCase());
    /* una sola coincidencia solo vale si es una palabra rara y exacta (un nombre, un producto): «para» no evoca nada */
    if (auto && !about && r.exact + r.loose < 2) { const only = q.find((t) => !t.via && (d.tf.has(t.t))); if (!(only && r.exact === 1 && rare(only) && only.t.length >= 5 && commonness(only.t) === 1)) continue; }
    const rel = Math.max(about, Math.min(1, r.s / top));
    const vol = it.vol || 'stable'; const fresh = AGM.freshness({ ts: it.seen || it.ts, vol, text: it.text }, now);
    const stale = AGM.isStale({ ts: it.seen || it.ts, vol, text: it.text }, now);
    /* la pertinencia manda: frescura, importancia, 📌 y uso solo modulan una nota que YA viene al caso (antes sumaban
       por su cuenta y una nota reciente e importante salía aunque no tuviera nada que ver) */
    const parts = { rel: rel * 0.62, fresh: rel * fresh * 0.18, imp: rel * ((it.imp || 2) / 5) * 0.1, pin: it.pin ? rel * 0.06 * fresh : 0, use: rel * Math.min(0.04, (it.rc || 0) * 0.005), pen: (vol === 'volatile' && fresh < 0.25 ? -0.3 * rel : 0) + (live ? 0 : -0.5 * rel) };
    const score = parts.rel + parts.fresh + parts.imp + parts.pin + parts.use + parts.pen;
    cand.push({ d, it, score, rel, parts, why: r.why, stale, vol, live });
  }
  cand.sort((a, b) => b.score - a.score);
  const min = opts.min != null ? opts.min : (auto ? ST.settings().recall_min : 0.05);
  const picked = [];
  for (const c of cand) {
    if (picked.length >= k) break; if (c.score < min || (auto && c.rel < 0.16)) continue;
    /* dos notas vigentes sobre lo mismo: la reciente primero; la antigua, con aviso */
    /* lo ya sustituido solo sale cuando se pide la historia (includeOld): entonces no compite con la nota vigente, la acompaña */
    if (!c.live) { picked.push(c); continue; }
    if (picked.some((p) => p.live && jaccard(p.d, c.d) >= 0.8)) continue;          /* casi la misma nota dos veces: basta la mejor */
    const rival = picked.find((p) => p.live && p.it.type !== 'skill' && c.it.type !== 'skill' && p.it.type !== 'diary' && c.it.type !== 'diary' && sameTopic(p.d, c.d));
    if (rival) { const tc = Date.parse(c.it.seen || c.it.ts) || 0, tr = Date.parse(rival.it.seen || rival.it.ts) || 0; const newer = tc > tr ? c : rival, older = newer === c ? rival : c; older.note = 'hay una nota más reciente sobre lo mismo: si se contradicen, vale la reciente'; older.stale = true; if (newer === c) picked.splice(picked.indexOf(rival), 0, c); else picked.push(c); continue; }
    picked.push(c);
  }
  return picked.slice(0, k).map((c) => present(c, now));
}
function jaccard(a, b) { if (a.sf.size < 3 || b.sf.size < 3) return 0; let n = 0; const small = a.sf.size <= b.sf.size ? a : b, big = small === a ? b : a; for (const k of small.sf.keys()) if (big.sf.has(k)) n++; return n / (a.sf.size + b.sf.size - n); }
function sameTopic(a, b) { let n = 0; const small = a.sf.size <= b.sf.size ? a : b, big = small === a ? b : a; if (small.sf.size < 3) return false; for (const s of small.sf.keys()) if (big.sf.has(s)) n++; return n / small.sf.size >= 0.6; }
function present(c, now) {
  const it = c.it; const layer = it.type === 'fact' ? 'semantic' : it.type === 'skill' ? 'skill' : 'episodic';
  const text = it.type === 'skill' ? `«${it.name}»: ${(it.steps || []).slice(0, 5).join(' → ')}` : it.text;
  const note = c.note || (it.type === 'skill' || (it.type === 'diary' && it.kind === 'recipe') ? 'receta de entonces: comprueba que los comandos siguen valiendo antes de reutilizarla' : '');
  return { id: it.id, layer, type: it.type, kind: it.kind || '', text, ts: it.seen || it.ts, first_ts: it.ts, status: c.live ? 'active' : (it.status === 'active' ? 'expired' : it.status), volatile: c.vol === 'volatile', stale: !!c.stale, pin: !!it.pin, imp: it.imp || 2, ...(note ? { note } : {}), ...(it.until ? { until: it.until } : {}), score: Math.round(c.score * 100) / 100, why: [...new Set(c.why)].slice(0, 8), parts: Object.fromEntries(Object.entries(c.parts).map(([k, v]) => [k, Math.round(v * 100) / 100])) };
}
/** Evocación automática del turno: registra qué se usó (para verlo en la suite y reforzar lo útil). */
export function recallForTurn(userText, { conv = '', max = null, log = true } = {}) {
  const s = ST.settings(); const k = max != null ? max : s.recall_max; if (!k || String(userText || '').trim().length < 8) return [];
  const hits = recall(userText, { k, auto: true });
  if (log && hits.length) ST.logRecall({ conv, q: userText, hits, auto: true });
  return hits;
}
/** Todo lo que puntuó (aunque no llegara al mínimo), para «Probar evocación» en la suite. */
export function explain(text, { k = 15 } = {}) { const q = queryOf(text); const ix = index(); return { terms: q.map((t) => ({ t: t.t, idf: Math.round(t.idf * 100) / 100, via: t.via || '', known: t.known })).sort((a, b) => b.idf - a.idf).slice(0, 40), min: ST.settings().recall_min, hits: recall(text, { k, min: 0.02 }), would: recall(text, { k: ST.settings().recall_max, auto: true }).map((h) => h.id), indexed: ix.n }; }

/* ───────────── repaso ───────────── */
/** Informe de higiene. No cambia nada. */
export function review({ now = Date.now() } = {}) {
  const all = ST.items(); const live = all.filter((it) => ST.isLive(it, now));
  const out = { counts: ST.counts(), duplicates: [], conflicts: [], expired_volatile: [], expired: [], old_pins: [], secrets: [], unused: [], core: ST.coreUsage() };
  /* los duplicados se buscan entre los 800 recuerdos más recientes: acota el coste en memorias muy grandes */
  const ep = live.filter((it) => it.type === 'episodic').sort((a, b) => (Date.parse(b.ts) || 0) - (Date.parse(a.ts) || 0)).slice(0, 800);
  const toks = new Map(ep.map((it) => [it.id, new Set(T.contentTokens(it.text, { clean: false }).map(T.stem))]));
  for (let i = 0; i < ep.length; i++) for (let j = i + 1; j < ep.length; j++) { const A = toks.get(ep[i].id), Bs = toks.get(ep[j].id); if (A.size < 4 || Bs.size < 4) continue; let n = 0; for (const w of A) if (Bs.has(w)) n++; const sim = n / (A.size + Bs.size - n); if (sim >= 0.78) { const newer = (Date.parse(ep[i].ts) || 0) >= (Date.parse(ep[j].ts) || 0) ? ep[i] : ep[j], older = newer === ep[i] ? ep[j] : ep[i]; out.duplicates.push({ keep: newer.id, drop: older.id, similarity: Math.round(sim * 100) / 100, text: older.text.slice(0, 160), keep_text: newer.text.slice(0, 160) }); } }
  const by = new Map(); for (const f of live.filter((it) => it.type === 'fact')) { const key = T.norm(f.subject).trim() + '|' + T.norm(f.predicate).trim(); if (!by.has(key)) by.set(key, []); by.get(key).push(f); }
  for (const list of by.values()) if (list.length > 1) out.conflicts.push(list.sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts)).map((f) => ({ id: f.id, ts: f.ts, text: f.text.slice(0, 200) })));
  for (const it of all) {
    if (it.status === 'active' && it.until && Date.parse(it.until) < now) out.expired.push({ id: it.id, until: it.until, text: it.text.slice(0, 160) });
    if (!ST.isLive(it, now)) continue; const age = AGM.ageDays(it.seen || it.ts, now);
    if (it.vol === 'volatile' && age > 7) out.expired_volatile.push({ id: it.id, ts: it.ts, age_days: Math.round(age), text: it.text.slice(0, 160), pin: !!it.pin });
    else if (it.pin && age > 60 && it.vol !== 'stable') out.old_pins.push({ id: it.id, ts: it.ts, age_days: Math.round(age), text: it.text.slice(0, 160) });
    if (ST.scrubSecrets(it.text).n) out.secrets.push({ id: it.id, text: ST.scrubSecrets(it.text).text.slice(0, 160) });
    if (it.type === 'episodic' && !it.pin && (it.imp || 2) <= 2 && age > 120 && !(it.rc > 0)) out.unused.push({ id: it.id, ts: it.ts, age_days: Math.round(age), text: it.text.slice(0, 160) });
  }
  out.total = out.duplicates.length + out.conflicts.length + out.expired_volatile.length + out.expired.length + out.old_pins.length + out.secrets.length;
  return out;
}
/**
 * Repaso que ordena sin borrar (todo reversible desde la suite): los duplicados quedan sustituidos por el más reciente,
 * los estados volátiles de hace más de `volatileDays` y lo caducado por fecha pasan a archivado, los secretos se tapan.
 * `dry` devuelve lo que haría.
 */
export function consolidate({ dry = false, volatileDays = 14, by = 'auto', now = Date.now(), scrub = true } = {}) {
  const rv = review({ now }); const plan = { merge: [], archive: [], scrub: [] }; const dropped = new Set();
  for (const d of rv.duplicates) { if (dropped.has(d.drop) || dropped.has(d.keep)) continue; dropped.add(d.drop); plan.merge.push({ keep: d.keep, drop: d.drop, text: d.text }); }
  for (const e of rv.expired_volatile) if (e.age_days > volatileDays && !dropped.has(e.id)) plan.archive.push({ id: e.id, why: 'estado de hace ' + e.age_days + ' días', text: e.text });
  for (const e of rv.expired) if (!dropped.has(e.id)) plan.archive.push({ id: e.id, why: 'caducó el ' + String(e.until).slice(0, 10), text: e.text });
  /* tapar un secreto cambia el texto y no tiene vuelta atrás: solo cuando lo pide una persona, nunca en el repaso automático */
  if (scrub) for (const s of rv.secrets) plan.scrub.push({ id: s.id, text: s.text });
  if (dry) return { ok: true, dry: true, plan, counts: { merge: plan.merge.length, archive: plan.archive.length, scrub: plan.scrub.length } };
  const ctx = { by, src: by === 'auto' ? 'auto' : 'panel' }; let done = { merge: 0, archive: 0, scrub: 0 };
  for (const m of plan.merge) { const keep = ST.getItem(m.keep), drop = ST.getItem(m.drop); if (!keep || !drop) continue; const imp = Math.max(keep.imp || 2, drop.imp || 2); if (imp !== keep.imp) ST.updateItem(keep.id, { imp }, ctx); const r = ST.updateItem(drop.id, { status: 'superseded' }, ctx); if (r.ok) done.merge++; }
  for (const a of plan.archive) { const r = ST.updateItem(a.id, { status: 'archived' }, ctx); if (r.ok) done.archive++; }
  for (const s of plan.scrub) { const it = ST.getItem(s.id); if (!it) continue; const r = it.type === 'episodic' ? ST.updateItem(it.id, { text: it.text }, ctx) : it.type === 'fact' ? ST.updateItem(it.id, { object: it.object + ' ' }, ctx) : { ok: false }; if (r.ok) done.scrub++; }
  ST.logEvent({ op: 'consolidate', by, src: ctx.src, text: `${done.merge} duplicados unidos · ${done.archive} archivados · ${done.scrub} secretos tapados` });
  return { ok: true, done, plan };
}

/* ───────────── búsqueda sencilla en la memoria (lista de la suite) ───────────── */
/** Filtra y ordena recuerdos para la lista: q (texto libre), type, state, kind, tag, pinned, sort. */
export function list({ q = '', type = '', state = 'active', kind = '', tag = '', pinned = false, by = '', sort = 'recent', limit = 300, offset = 0 } = {}) {
  let l = ST.items().map(ST.pub);
  if (type) l = l.filter((x) => x.type === type);
  if (state && state !== 'all') l = l.filter((x) => (state === 'old' ? x.state !== 'active' : state === 'stale' ? x.state === 'active' && x.stale : state === 'volatile' ? x.state === 'active' && x.vol === 'volatile' : x.state === state));
  if (kind) l = l.filter((x) => x.kind === kind); if (tag) l = l.filter((x) => (x.tags || []).includes(tag)); if (pinned) l = l.filter((x) => x.pin);
  if (by) l = l.filter((x) => (by === 'user' ? x.by && x.by !== 'agent' && x.by !== 'auto' && x.by !== 'import' : x.by === by));
  let scores = null;
  if (q && q.trim()) { const hits = recall(q, { k: 30, min: 0.01, includeOld: true, expand: false, types: ['episodic', 'fact', 'skill'] }); scores = new Map(hits.map((h) => [h.id, h.score])); const nq = T.norm(q.trim()); l = l.filter((x) => scores.has(x.id) || T.norm(x.text).includes(nq)); }
  const tsOf = (x) => Date.parse(x.seen || x.ts) || 0;
  if (scores && sort === 'recent') l.sort((a, b) => (scores.get(b.id) || 0) - (scores.get(a.id) || 0) || tsOf(b) - tsOf(a));
  else if (sort === 'used') l.sort((a, b) => (b.rc || 0) - (a.rc || 0) || tsOf(b) - tsOf(a));
  else if (sort === 'important') l.sort((a, b) => (b.pin ? 1 : 0) - (a.pin ? 1 : 0) || (b.imp || 0) - (a.imp || 0) || tsOf(b) - tsOf(a));
  else if (sort === 'old') l.sort((a, b) => tsOf(a) - tsOf(b));
  else l.sort((a, b) => tsOf(b) - tsOf(a));
  const total = l.length; return { total, items: l.slice(offset, offset + limit) };
}
export function facets() { const kinds = {}, tags = {}, by = {}; for (const it of ST.items()) { if (!ST.isLive(it)) continue; kinds[it.kind || 'note'] = (kinds[it.kind || 'note'] || 0) + 1; for (const t of (it.tags || [])) tags[t] = (tags[t] || 0) + 1; const who = !it.by || it.by === 'agent' ? 'agent' : (it.by === 'auto' || it.by === 'import') ? it.by : 'user'; by[who] = (by[who] || 0) + 1; } return { kinds, tags, by }; }

export default { RECALL_BUILD, setBackground, setAssociations, recall, recallForTurn, explain, review, consolidate, list, facets };
