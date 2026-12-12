// lib/ag-memory.js — 🐲 Bytgon · v204 «Motor 2» · MEMORIA CON FECHA Y VIGENCIA: un recuerdo es un apunte de entonces
// =====================================================================================================================
// Qué fallaba (auditoría del 12-nov-2026 sobre memory/layers/*):
//   · un hecho nuevo NUNCA sustituía al viejo: «el plan es el básico» (sep) convivía con «ahora tengo el plan pro» (nov),
//     y el viejo, además, fijado con 📌 (+0,3 de puntuación) → salía primero;
//   · lo evocado se inyectaba SIN fecha ni origen («• [episodic id] texto») y el prompt lo presentaba como «hechos
//     estables» y «tus propios recuerdos»; las recetas, con un «reúsalas»;
//   · estados de un momento («el servidor corre código viejo», «pendiente de reinicio», incidentes ya
//     cerrados) se guardaban con importancia 5 y volvían meses después como si siguieran siendo verdad;
//   · trozos de 800 caracteres cortados a mitad se evocaban sin su contexto.
//
// Qué hace este módulo (funciones puras: quien lee y escribe los archivos es api/admin-ai.js):
//   · VOLATILIDAD: cada nota se clasifica al guardarla (estable · con versión · volátil) por lo que dice, o por lo que
//     declare el agente (`volatile:true`). De ella sale su «vida media»: una preferencia del usuario pesa igual un año
//     después; un PID, tres días.
//   · SUSTITUCIÓN, no acumulación: un hecho con el mismo sujeto y predicado que otro lo sustituye (el viejo queda como
//     historia: `status:'superseded'`, quién y cuándo lo sustituyó); un recuerdo puede declarar `supersedes:<id>`; los
//     casi idénticos se funden. Nada se borra: se deja de presentar como vigente.
//   · EVOCACIÓN HONESTA: lo sustituido no se inyecta; lo volátil o viejo baja en la clasificación (un 📌 ya no vence a la
//     fecha) y se etiqueta («dato volátil», «antiguo: verifícalo»); cada nota viaja con su fecha y su edad. Si dos notas
//     vigentes hablan de lo mismo con fechas distintas, la reciente va primero y la otra lleva el aviso.
//   · REVISIÓN (`review`): lista duplicados, contradicciones y estados caducados para que el agente o el usuario decidan.
// Sin dependencias. Español.
// =====================================================================================================================

export const MEMORY_BUILD = 204;
const DAY = 86400000;

/* ───────────── volatilidad ───────────── */
const RE_VOLATILE = /\b(pid\s*\d{3,}|proceso\s+\d{3,}|pendiente de\b|pendiente:|en curso\b|ahora mismo\b|actualmente\b|a d[ií]a de hoy\b|de momento\b|por ahora\b|temporal(mente)?\b|est[aá] ca[ií]d[oa]\b|sigue ca[ií]d[oa]\b|corre c[oó]digo viejo|c[oó]digo viejo en memoria|falta reiniciar|sin reiniciar|[uú]ltima actividad\b|tarea viva\b|sesi[oó]n (activa|viva|abierta)\b|estado en vivo\b|saldo (actual|de hoy|restante)\b|quedan? \d+[.,]?\d*\s*(\$|usd|€|eur|d[oó]lares)|incidente\b|en mantenimiento\b|bloquead[oa] (hoy|ahora)|running now|currently\b|right now\b|in progress\b|pending\b|as of today)/i;
const RE_VERSIONED = /\b(v\d{2,3}(\.\d+)*\b|versi[oó]n\s+\d|\d+\.\d+(\.\d+)?\b|claude-[a-z]+-\d|fable\s*\d|opus\s*\d|sonnet\s*\d|haiku\s*\d|gpt-?\d|gemini\s*\d|modelo (por defecto|actual|nuevo)|precio|tarifa|cuesta\b|\$\s?\d|\d+\s?\$|€|l[ií]mite de\b|cuota\b|endpoint\b|puerto\s+\d{2,5}|dominio\b|dns\b|\bip\b|token\b|api key\b|caduca\b|expira\b)/i;
export const HALF_LIFE_DAYS = { volatile: 3, versioned: 60, stable: 400 };
export function classifyVolatility(text, declared = null) {
  if (declared === true || declared === 'volatile') return 'volatile';
  if (declared === 'stable') return 'stable';
  const t = String(text || '');
  if (RE_VOLATILE.test(t)) return 'volatile';
  if (RE_VERSIONED.test(t)) return 'versioned';
  return 'stable';
}
export const ageDays = (ts, now = Date.now()) => { const t = new Date(ts || 0).getTime(); return t ? Math.max(0, (now - t) / DAY) : 9999; };
/** Frescura 0–1 según la clase de la nota (exponencial con su vida media). */
export function freshness(item, now = Date.now()) {
  const vol = item.vol || classifyVolatility(item.text || `${item.subject || ''} ${item.predicate || ''} ${item.object || ''}`);
  return Math.exp(-ageDays(item.ts, now) / (HALF_LIFE_DAYS[vol] || 400) * Math.LN2);
}
/** ¿Hay que avisar de que puede estar desfasada? */
export function isStale(item, now = Date.now()) {
  const vol = item.vol || classifyVolatility(item.text || `${item.subject || ''} ${item.predicate || ''} ${item.object || ''}`);
  const age = ageDays(item.ts, now);
  return vol === 'volatile' ? age > 2 : vol === 'versioned' ? age > 45 : age > 365;
}
export const isActive = (item) => !item || !item.status || item.status === 'active';

/* ───────────── sustitución ───────────── */
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOPW = new Set('el la los las un una de del al en con por para que se su es son fue era como y o e u the a an of to in on for is are was be'.split(' '));
const sigWords = (s) => new Set(norm(s).split(' ').filter((w) => w.length >= 3 && !STOPW.has(w)));
export function jaccard(a, b) { const A = sigWords(a), B = sigWords(b); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / (A.size + B.size - n); }

/**
 * Añade un HECHO (sujeto–predicado–objeto) aplicando sustitución. Muta `facts` y devuelve { fact, superseded:[…], same }.
 *   · mismo sujeto y predicado y mismo objeto → no duplica: refresca la fecha de confirmación (`seen`);
 *   · mismo sujeto y predicado, otro objeto → el anterior queda sustituido;
 *   · `supersedes` (id) → sustituye a ese aunque el sujeto no coincida.
 */
export function upsertFact(facts, fact, { supersedes = '', now = Date.now() } = {}) {
  const ns = norm(fact.subject), np = norm(fact.predicate), no = norm(fact.object);
  const superseded = [];
  for (const f of facts) {
    if (!isActive(f)) continue;
    const sameSP = norm(f.subject) === ns && norm(f.predicate) === np;
    if (sameSP && norm(f.object) === no) { f.seen = new Date(now).toISOString(); f.confirmations = (f.confirmations || 1) + 1; return { fact: f, superseded, same: true }; }
    if (sameSP || (supersedes && f.id === supersedes)) { f.status = 'superseded'; f.superseded_by = fact.id; f.superseded_at = new Date(now).toISOString(); superseded.push({ id: f.id, was: `${f.subject} ${f.predicate} ${f.object}`.slice(0, 200), ts: f.ts }); }
  }
  if (superseded.length) fact.supersedes = superseded.map((s) => s.id);
  facts.push(fact);
  return { fact, superseded, same: false };
}

/**
 * Añade RECUERDOS episódicos (ya troceados) aplicando sustitución. Muta `items` y devuelve { added, superseded, merged }.
 *   · casi idéntico a uno vigente (≥ 0,82 de solapamiento) → no duplica: refresca su fecha de confirmación y conserva el id;
 *   · `supersedes` (id o lista) → marca esos como sustituidos (y todos los trozos del mismo grupo).
 */
export function upsertEpisodic(items, added, { supersedes = null, now = Date.now() } = {}) {
  const sup = new Set((Array.isArray(supersedes) ? supersedes : supersedes ? [supersedes] : []).map(String));
  const superseded = []; const merged = []; const out = [];
  if (sup.size) {
    const groups = new Set(items.filter((it) => sup.has(String(it.id))).map((it) => it.grp).filter(Boolean));
    for (const it of items) if (isActive(it) && (sup.has(String(it.id)) || (it.grp && groups.has(it.grp)))) { it.status = 'superseded'; it.superseded_by = added[0] ? added[0].id : ''; it.superseded_at = new Date(now).toISOString(); delete it.pin; superseded.push({ id: it.id, was: String(it.text || '').slice(0, 160), ts: it.ts }); }
  }
  for (const a of added) {
    const twin = items.find((it) => isActive(it) && jaccard(it.text, a.text) >= 0.82);
    if (twin) { twin.seen = new Date(now).toISOString(); twin.confirmations = (twin.confirmations || 1) + 1; if ((a.imp || 0) > (twin.imp || 0)) twin.imp = a.imp; merged.push(twin.id); continue; }
    if (superseded.length) a.supersedes = superseded.map((s) => s.id);
    items.push(a); out.push(a);
  }
  return { added: out, superseded, merged };
}

/* ───────────── evocación ───────────── */
const kws = (text) => { const out = new Set(); for (const w of String(text).toLowerCase().split(/[^a-záéíóúüñ0-9_-]+/i)) if (w.length >= 4 && w.length <= 32 && !/^\d+$/.test(w)) out.add(w); return out; };
/**
 * Evoca notas para un mensaje del usuario (sin red, sin embeddings: tiene que ser instantáneo).
 *   episodic: [{id,text,ts,imp,pin,kws,status,vol,grp}] · facts: [{id,subject,predicate,object,ts,status}] · skills: [{id,name,steps,ts}]
 * Devuelve [{layer,id,text,ts,status,volatile,stale,pin,note,score}] ordenadas; lo sustituido no entra.
 */
export function recallForTurn({ userText, episodic = [], facts = [], skills = [], now = Date.now(), max = 5 } = {}) {
  const q = kws(userText); if (q.size < 1 || String(userText || '').trim().length < 12) return [];
  const out = [];
  for (const it of episodic) {
    if (!isActive(it)) continue;
    const words = Array.isArray(it.kws) && it.kws.length ? it.kws : [...kws(it.text)];
    const hit = words.filter((w) => q.has(w)).length; if (!hit) continue;
    const vol = it.vol || classifyVolatility(it.text);
    const fresh = freshness({ ...it, vol }, now);
    /* la fecha manda: un 📌 suma poco y solo si la nota sigue fresca; lo volátil caducado casi no puntúa */
    const score = Math.min(1, hit / 4) * 0.55 + fresh * 0.25 + ((it.imp || 2) / 5) * 0.12 + (it.pin ? 0.08 * fresh : 0) - (vol === 'volatile' && fresh < 0.25 ? 0.35 : 0);
    out.push({ layer: 'episodic', id: it.id, text: it.text, ts: it.seen || it.ts, first_ts: it.ts, status: 'active', volatile: vol === 'volatile', stale: isStale({ ...it, vol }, now), pin: !!it.pin, score, _topic: sigWords(it.text) });
  }
  for (const f of facts) {
    if (!isActive(f)) continue;
    const txt = `${f.subject} ${f.predicate} ${f.object}`;
    const hit = [...kws(txt)].filter((w) => q.has(w)).length; if (!hit) continue;
    const vol = f.vol || classifyVolatility(txt);
    const fresh = freshness({ ...f, vol, text: txt }, now);
    out.push({ layer: 'semantic', id: f.id, text: txt, ts: f.seen || f.ts, first_ts: f.ts, status: 'active', volatile: vol === 'volatile', stale: isStale({ ...f, vol, text: txt }, now), score: Math.min(1, hit / 3) * 0.6 + fresh * 0.3, _topic: sigWords(txt) });
  }
  for (const s of skills) {
    if (!isActive(s)) continue;
    const txt = `${s.name} ${(s.tags || []).join(' ')} ${(s.steps || []).join(' ')}`;
    const hit = [...kws(txt)].filter((w) => q.has(w)).length; if (hit < 2) continue;
    const fresh = freshness({ ts: s.ts, vol: 'versioned', text: txt }, now);
    out.push({ layer: 'skill', id: s.id, text: `«${s.name}»: ${(s.steps || []).slice(0, 4).join(' → ')}`, ts: s.ts, status: 'active', volatile: false, stale: ageDays(s.ts, now) > 90, note: 'receta de entonces: comprueba que los comandos siguen valiendo antes de reutilizarla', score: Math.min(1, hit / 4) * 0.5 + fresh * 0.2, _topic: sigWords(txt) });
  }
  out.sort((a, b) => b.score - a.score);
  /* dos notas vigentes sobre lo mismo: la más reciente primero; la antigua lleva aviso (o se queda fuera si no cabe) */
  const picked = [];
  for (const c of out) {
    if (picked.length >= max) break;
    const rival = picked.find((p) => p.layer !== 'skill' && c.layer !== 'skill' && overlap(p._topic, c._topic) >= 0.5);
    if (rival) { const newer = new Date(c.ts) > new Date(rival.ts) ? c : rival; const older = newer === c ? rival : c; older.note = 'hay una nota más reciente sobre lo mismo: si se contradicen, vale la reciente'; older.stale = true; if (newer === c) { picked.splice(picked.indexOf(rival), 0, c); } else picked.push(c); continue; }
    picked.push(c);
  }
  return picked.slice(0, max).map(({ _topic, ...m }) => ({ ...m, score: Math.round(m.score * 100) / 100 }));
}
function overlap(A, B) { if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); }

/** Añade a un resultado de recall_memory lo que el agente necesita para no tomarlo por verdad eterna. */
export function decorateHit(hit, item, now = Date.now()) {
  const text = item ? (item.text || `${item.subject || ''} ${item.predicate || ''} ${item.object || ''}`) : hit.text;
  const vol = (item && item.vol) || classifyVolatility(text);
  const age = Math.round(ageDays(hit.ts, now));
  return { ...hit, age_days: age, kind: vol, ...(item && item.status && item.status !== 'active' ? { status: item.status, superseded_by: item.superseded_by } : {}), ...(isStale({ ts: hit.ts, vol, text }, now) ? { caution: vol === 'volatile' ? 'estado de un momento concreto: casi seguro que ya cambió; compruébalo' : 'nota antigua: verifícala antes de apoyarte en ella' } : {}) };
}

/* ───────────── revisión ───────────── */
/** Informe de higiene: duplicados, hechos en conflicto, estados volátiles caducados, fijados antiguos. No modifica nada. */
export function review({ episodic = [], facts = [], now = Date.now() } = {}) {
  const active = episodic.filter(isActive); const out = { duplicates: [], conflicts: [], expired_volatile: [], old_pins: [], counts: { episodic: episodic.length, active: active.length, superseded: episodic.length - active.length, facts: facts.length } };
  for (let i = 0; i < active.length; i++) for (let j = i + 1; j < active.length; j++) { const s = jaccard(active[i].text, active[j].text); if (s >= 0.82) out.duplicates.push({ keep: new Date(active[i].ts) >= new Date(active[j].ts) ? active[i].id : active[j].id, drop: new Date(active[i].ts) >= new Date(active[j].ts) ? active[j].id : active[i].id, similarity: Math.round(s * 100) / 100, text: String(active[i].text).slice(0, 120) }); }
  const by = new Map();
  for (const f of facts.filter(isActive)) { const k = norm(f.subject) + '|' + norm(f.predicate); if (!by.has(k)) by.set(k, []); by.get(k).push(f); }
  for (const [, list] of by) if (list.length > 1) out.conflicts.push(list.sort((a, b) => new Date(b.ts) - new Date(a.ts)).map((f) => ({ id: f.id, ts: f.ts, text: `${f.subject} ${f.predicate} ${f.object}`.slice(0, 160) })));
  for (const it of active) {
    const vol = it.vol || classifyVolatility(it.text);
    if (vol === 'volatile' && ageDays(it.ts, now) > 7) out.expired_volatile.push({ id: it.id, ts: it.ts, age_days: Math.round(ageDays(it.ts, now)), text: String(it.text).slice(0, 140), pin: !!it.pin });
    else if (it.pin && ageDays(it.ts, now) > 60 && vol !== 'stable') out.old_pins.push({ id: it.id, ts: it.ts, age_days: Math.round(ageDays(it.ts, now)), text: String(it.text).slice(0, 140) });
  }
  return out;
}

export default { MEMORY_BUILD, HALF_LIFE_DAYS, classifyVolatility, ageDays, freshness, isStale, isActive, jaccard, upsertFact, upsertEpisodic, recallForTurn, decorateHit, review };
