// lib/mm-store.js — 🐲 Bytgon · v205 «Memoria 2» · ALMACÉN: la memoria vive en el disco de la central, en archivos legibles
// =====================================================================================================================
// Qué fallaba (auditoría del 13-nov-2026):
//   · cada lectura y cada escritura de la memoria pasaba por la API de GitHub (o por su emulador), archivo entero cada
//     vez; evocar un recuerdo reescribía los 142 KB del archivo solo para sumar un contador;
//   · la identidad que se editaba en el Cerebro (memory/identity.json) no la leía nadie: el agente nunca la vio;
//   · el agente tenía cuatro memorias distintas (clave-valor, diario, capas, personalidad) y el Cerebro enseñaba una;
//   · no quedaba rastro de quién guardó, cambió o borró qué, ni forma de deshacerlo.
//
// Qué hace este módulo:
//   · LEE Y ESCRIBE DIRECTO EN DISCO (síncrono, atómico: temporal + rename). Sin red, sin GitHub, sin emulador.
//   · MISMOS ARCHIVOS de siempre (memory/layers/episodic.jsonl · semantic.json · skill.json): la versión anterior del
//     agente y esta leen lo mismo, volver atrás no pierde nada y no hay migración. Solo se reescribe lo que cambia y los
//     campos que no entiende se conservan tal cual. Antes de usar la copia en memoria comprueba si el archivo cambió.
//   · UN MODELO: recuerdo (episodic) · hecho (fact) · receta (skill), con fecha, origen, clase, vigencia y sustitución.
//   · MEMORIA ESENCIAL (memory/core.json): bloques cortos que el agente lleva SIEMPRE consigo (quién es, quién es el
//     usuario, instrucciones permanentes, contexto vigente), entrada a entrada, con tope de tamaño e historial.
//   · DIARIO DE CAMBIOS (data/memory/events.jsonl): cada alta, edición, sustitución y olvido con su «antes», para verlo y
//     para deshacerlo. Contadores de uso aparte (data/memory/stats.json): evocar ya no reescribe la memoria.
// Los datos derivados (índices, cachés, contadores) van a data/memory/ y se pueden borrar: se rehacen solos.
// Sin dependencias. Síncrono a propósito: son archivos pequeños y así no hay carreras.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import T from './mm-text.js';
import AGM from './ag-memory.js';

export const STORE_BUILD = 205;
export const bus = new EventEmitter(); bus.setMaxListeners(200);

/* ───────────── rutas ───────────── */
export const ROOT = () => process.env.BYTGON_MEMORY_ROOT || process.env.BYTGON_PROJECT_ROOT || process.cwd();
const J = (...p) => path.join(ROOT(), ...p);
export const P = {
  mem: () => J('memory'), layers: () => J('memory', 'layers'),
  episodic: () => J('memory', 'layers', 'episodic.jsonl'), semantic: () => J('memory', 'layers', 'semantic.json'), skill: () => J('memory', 'layers', 'skill.json'),
  core: () => J('memory', 'core.json'), notes: () => J('memory', 'notes'), knowledge: () => J('memory', 'knowledge'), keywords: () => J('memory', 'brain.config.json'),
  legacyIdentity: () => J('memory', 'identity.json'), personality: () => J('memory', 'memory_agent_personality.json'),
  kv: () => J('.skills', 'memory.json'), diary: () => J('.skills', 'memory_v2'),
  data: () => process.env.BYTGON_MEMORY_DIR || J('data', 'memory'),
  settings: () => path.join(P.data(), 'settings.json'), events: () => path.join(P.data(), 'events.jsonl'), stats: () => path.join(P.data(), 'stats.json'),
  inbox: () => path.join(P.data(), 'inbox.json'), recallLog: () => path.join(P.data(), 'recall-log.jsonl'), index: () => path.join(P.data(), 'index'),
};

/* ───────────── disco ───────────── */
let _owner;
function owner() { if (_owner !== undefined) return _owner; _owner = null; try { if (typeof process.getuid === 'function' && process.getuid() === 0) { const st = fs.statSync(ROOT()); if (st.uid !== 0) _owner = { uid: st.uid, gid: st.gid }; } } catch {} return _owner; }
export function chownSafe(p) { const o = owner(); if (!o) return; try { fs.chownSync(p, o.uid, o.gid); } catch {} }
export function ensureDir(dir) { if (fs.existsSync(dir)) return; const made = fs.mkdirSync(dir, { recursive: true }); if (made && owner()) { let d = dir; for (let i = 0; i < 8; i++) { chownSafe(d); if (d === made || d.length <= made.length) break; d = path.dirname(d); } } }
export function writeAtomic(abs, text) { ensureDir(path.dirname(abs)); const tmp = abs + '.' + process.pid + '.' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.tmp'; fs.writeFileSync(tmp, text); try { const st = fs.statSync(abs); fs.chmodSync(tmp, st.mode & 0o777); } catch {} chownSafe(tmp); fs.renameSync(tmp, abs); }
export function readText(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } }
export function readJson(abs, fb = null) { const t = readText(abs); if (t == null) return fb; try { const v = JSON.parse(t); return v == null ? fb : v; } catch { return fb; } }
export function appendLine(abs, obj) { ensureDir(path.dirname(abs)); const fresh = !fs.existsSync(abs); fs.appendFileSync(abs, JSON.stringify(obj) + '\n'); if (fresh) chownSafe(abs); }
const sig = (abs) => { try { const st = fs.statSync(abs); return st.mtimeMs + ':' + st.size; } catch { return '0'; } };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const nowIso = () => new Date().toISOString();
const clampImp = (v) => Math.min(5, Math.max(1, parseInt(v, 10) || 2));
const nrm = (s) => T.norm(String(s || '')).replace(/[^a-z0-9ñ]+/g, ' ').trim();

/* ───────────── ajustes ───────────── */
export const DEFAULT_SETTINGS = {
  capture: 'auto',                 // auto: guarda lo que el usuario pide recordar · ask: lo deja en la bandeja · off
  recall_max: 6,                   // notas evocadas por turno como mucho
  recall_min: 0.34,                // puntuación mínima para evocar sola una nota
  core_budget: { identity: 1400, user: 2400, instructions: 2400, context: 1800 },
  scrub_secrets: true,             // nunca guardar claves, tokens ni contraseñas en la memoria
  index: { chat: true, notes: true, memory: true, docs: false, code: false, tools: false, folders: [], exclude: [] },
  graph: { sources: ['chat'], roles: ['user', 'assistant'], nodes: 140, exts: [] },
  consolidate: { auto: false, hour: 4 },   // repaso nocturno (duplicados, caducados): apagado hasta que el usuario lo encienda
  embeddings: 'off',               // off: todo local · (reservado) proveedor que el usuario active
};
let _set = null, _setSig = '';
export function settings() {
  const s = sig(P.settings()); if (_set && s === _setSig) return _set;
  const raw = readJson(P.settings(), {}) || {};
  _set = { ...DEFAULT_SETTINGS, ...raw, core_budget: { ...DEFAULT_SETTINGS.core_budget, ...(raw.core_budget || {}) }, index: { ...DEFAULT_SETTINGS.index, ...(raw.index || {}) }, graph: { ...DEFAULT_SETTINGS.graph, ...(raw.graph || {}) }, consolidate: { ...DEFAULT_SETTINGS.consolidate, ...(raw.consolidate || {}) } };
  if (!['auto', 'ask', 'off'].includes(_set.capture)) _set.capture = 'auto';
  _set.recall_max = Math.min(12, Math.max(0, Number(_set.recall_max) || 0)); _set.recall_min = Math.min(0.9, Math.max(0.05, Number(_set.recall_min) || 0.34));
  _setSig = s; return _set;
}
export function saveSettings(patch = {}) {
  const cur = readJson(P.settings(), {}) || {}; const next = { ...cur };
  for (const [k, v] of Object.entries(patch || {})) { if (!(k in DEFAULT_SETTINGS)) continue; next[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...(cur[k] || {}), ...v } : v; }
  next.updatedAt = nowIso(); writeAtomic(P.settings(), JSON.stringify(next, null, 2)); _set = null; _gen++; bus.emit('change', { what: 'settings' }); return settings();
}

/* ───────────── diario de cambios ───────────── */
const EVENTS_MAX = 4 * 1024 * 1024;
export function logEvent(ev) {
  const e = { t: Date.now(), eid: uid(), ...ev };
  try { const f = P.events(); try { if (fs.statSync(f).size > EVENTS_MAX) fs.renameSync(f, f + '.1'); } catch {} appendLine(f, e); } catch {}
  bus.emit('event', e); return e;
}
export function events({ limit = 100, before = 0, id = '', op = '' } = {}) {
  const out = []; const files = [P.events(), P.events() + '.1'];
  for (const f of files) {
    const t = readText(f); if (!t) continue; const lines = t.split('\n');
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) { if (!lines[i]) continue; let e; try { e = JSON.parse(lines[i]); } catch { continue; } if (before && e.t >= before) continue; if (id && e.id !== id) continue; if (op && e.op !== op) continue; out.push(e); }
    if (out.length >= limit) break;
  }
  return out;
}

/* ───────────── recuerdos: carga compatible ───────────── */
const S = { sigE: '', sigF: '', sigS: '', rawE: [], sem: { nodes: [], edges: [], facts: [] }, sk: { skills: [] }, items: [], byId: new Map(), rev: 0, stats: null, statsSig: '' };
function loadStats() { const s = sig(P.stats()); if (S.stats && s === S.statsSig) return S.stats; S.stats = readJson(P.stats(), {}) || {}; S.statsSig = s; return S.stats; }
let _statsTimer = null;
function flushStats() { _statsTimer = null; try { writeAtomic(P.stats(), JSON.stringify(S.stats || {})); S.statsSig = sig(P.stats()); } catch {} }
/** cuenta una evocación (no reescribe la memoria: solo los contadores, con retardo) */
export function bump(ids = []) { const st = loadStats(); const now = Date.now(); for (const id of ids) { const c = st[id] || [0, 0]; st[id] = [c[0] + 1, now]; } if (!_statsTimer) { _statsTimer = setTimeout(flushStats, 4000); if (_statsTimer.unref) _statsTimer.unref(); } }
export function flush() { if (_statsTimer) { clearTimeout(_statsTimer); flushStats(); } }

function joinParts(parts) {
  if (parts.length === 1) return String(parts[0].text || '');
  let out = String(parts[0].text || '');
  for (let i = 1; i < parts.length; i++) { const t = String(parts[i].text || ''); let k = Math.min(160, out.length, t.length), cut = 0; for (; k >= 20; k--) if (out.endsWith(t.slice(0, k))) { cut = k; break; } out += cut ? t.slice(cut) : (/\s$/.test(out) ? '' : ' ') + t; }
  return out;
}
function episodicToItem(parts, st) {
  const a = parts[0]; const text = joinParts(parts); const c = st[a.id] || null;
  return { id: String(a.id), type: 'episodic', text, tags: Array.isArray(a.tags) ? a.tags : ((a.meta && Array.isArray(a.meta.tags)) ? a.meta.tags : []), kind: a.kind || (a.meta && a.meta.kind) || '', imp: clampImp(a.imp), pin: parts.some((p) => p.pin), vol: a.vol || AGM.classifyVolatility(text), status: parts.every((p) => AGM.isActive(p)) ? 'active' : (a.status || 'superseded'), supersedes: a.supersedes || [], superseded_by: a.superseded_by || '', superseded_at: a.superseded_at || '', ts: a.ts || '', seen: a.seen || '', confirmations: a.confirmations || 1, until: a.until || '', conv: a.conv || '', mid: a.mid || '', by: a.by || (a.meta && a.meta.by) || '', prov: a.prov || '', src: a.src || (a.meta && a.meta.source) || '', rc: Math.max(c ? c[0] : 0, ...parts.map((p) => p.rc || 0)), lr: c && c[1] ? new Date(c[1]).toISOString() : (a.lr || ''), parts: parts.length, _parts: parts };
}
function factToItem(f, st) { const c = st[f.id] || null; const text = `${f.subject} ${f.predicate} ${f.object}`; return { id: String(f.id), type: 'fact', text, subject: f.subject || '', predicate: f.predicate || '', object: f.object || '', tags: f.tags || [], kind: f.kind || '', imp: clampImp(f.imp || 3), pin: !!f.pin, vol: f.vol || AGM.classifyVolatility(text), status: AGM.isActive(f) ? 'active' : f.status, supersedes: f.supersedes || [], superseded_by: f.superseded_by || '', superseded_at: f.superseded_at || '', ts: f.ts || '', seen: f.seen || '', confirmations: f.confirmations || 1, until: f.until || '', conv: f.conv || '', mid: f.mid || '', by: f.by || f.src || '', prov: f.prov || '', src: '', rc: c ? c[0] : 0, lr: c && c[1] ? new Date(c[1]).toISOString() : '', _raw: f }; }
function skillToItem(k, st) { const c = st[k.id] || null; const steps = Array.isArray(k.steps) ? k.steps.map(String) : []; return { id: String(k.id), type: 'skill', text: `${k.name || ''}\n${steps.join('\n')}`, name: k.name || '', steps, tags: Array.isArray(k.tags) ? k.tags : [], kind: 'recipe', imp: clampImp(k.imp || 3), pin: !!k.pin, vol: k.vol || 'versioned', status: AGM.isActive(k) ? 'active' : k.status, supersedes: k.supersedes || [], superseded_by: k.superseded_by || '', superseded_at: k.superseded_at || '', ts: k.ts || '', seen: k.seen || '', confirmations: k.confirmations || 1, until: k.until || '', conv: k.conv || '', mid: k.mid || '', by: k.by || '', prov: k.prov || '', src: '', rc: c ? c[0] : 0, lr: c && c[1] ? new Date(c[1]).toISOString() : '', _raw: k }; }

/* vista unificada a partir de lo que hay en memoria (no toca el disco) */
function buildView(detectGroups = false) {
  const st = loadStats(); const items = []; const groups = new Map(); const order = [];
  for (let i = 0; i < S.rawE.length; i++) {
    const r = S.rawE[i]; let key = r.grp ? 'g:' + r.grp : (r._gk || null);
    /* trozos de un mismo recuerdo (el formato anterior cortaba cada 800 caracteres): se muestran y se evocan como UNO */
    if (!key && detectGroups) { const prev = S.rawE[i - 1]; if (prev && !prev.grp && prev.ts && prev.ts === r.ts && (prev.by || '') === (r.by || '') && String(prev.text || '').length >= 700 && overlapTail(prev.text, r.text)) key = prev._gk; }
    if (!key) key = 'i:' + r.id;
    if (r._gk !== key) Object.defineProperty(r, '_gk', { value: key, enumerable: false, writable: true, configurable: true });
    if (!groups.has(key)) { groups.set(key, []); order.push(key); } groups.get(key).push(r);
  }
  for (const k of order) items.push(episodicToItem(groups.get(k).slice().sort((a, b) => (a.part || 0) - (b.part || 0)), st));
  for (const f of S.sem.facts) if (f && f.id) items.push(factToItem(f, st));
  for (const k of S.sk.skills) if (k && k.id) items.push(skillToItem(k, st));
  S.items = items; S.byId = new Map(items.map((it) => [it.id, it])); S.rev++;
}
function load(force = false) {
  const sE = sig(P.episodic()), sF = sig(P.semantic()), sS = sig(P.skill()); const first = !S.rev;
  if (!force && !first && sE === S.sigE && sF === S.sigF && sS === S.sigS) return S;
  let changed = false;
  if (first || sE !== S.sigE) { const t = readText(P.episodic()) || ''; S.rawE = []; for (const l of t.split('\n')) { if (!l.trim()) continue; try { const o = JSON.parse(l); if (o && o.id) S.rawE.push(o); } catch {} } S.sigE = sE; changed = true; }
  if (first || sF !== S.sigF) { const o = readJson(P.semantic(), null); S.sem = o && typeof o === 'object' ? o : { nodes: [], edges: [], facts: [] }; if (!Array.isArray(S.sem.facts)) S.sem.facts = []; if (!Array.isArray(S.sem.nodes)) S.sem.nodes = []; if (!Array.isArray(S.sem.edges)) S.sem.edges = []; S.sigF = sF; changed = true; }
  if (first || sS !== S.sigS) { const o = readJson(P.skill(), null); S.sk = o && typeof o === 'object' ? o : { skills: [] }; if (!Array.isArray(S.sk.skills)) S.sk.skills = []; S.sigS = sS; changed = true; }
  if (changed) buildView(true);
  return S;
}
function overlapTail(a, b) { a = String(a || ''); b = String(b || ''); for (let k = Math.min(160, a.length, b.length); k >= 40; k--) if (a.endsWith(b.slice(0, k))) return true; return false; }
/* GENERACIÓN: sube con cada escritura de este proceso. El hilo del índice la recibe y relee sin fiarse de la fecha del archivo:
   en este disco la fecha de modificación avanza a saltos de varios milisegundos, y dos escrituras seguidas del mismo tamaño
   (olvidar un apunte y guardar otro igual de largo) dejaban la misma firma — el índice creía que no había cambiado nada. */
let _gen = 0; export const gen = () => _gen;
const saveE = () => { writeAtomic(P.episodic(), S.rawE.map((x) => JSON.stringify(x)).join('\n') + (S.rawE.length ? '\n' : '')); S.sigE = sig(P.episodic()); _gen++; };
const saveF = () => { writeAtomic(P.semantic(), JSON.stringify(S.sem, null, 2)); S.sigF = sig(P.semantic()); _gen++; };
const saveS = () => { writeAtomic(P.skill(), JSON.stringify(S.sk, null, 2)); S.sigS = sig(P.skill()); _gen++; };
const reindex = () => buildView(false);

/** vista pública de un recuerdo (sin los objetos internos) */
export function pub(it) { if (!it) return null; const { _parts, _raw, ...rest } = it; const now = Date.now(); const expired = !!(it.until && Date.parse(it.until) < now); const c = S.stats && S.stats[it.id]; if (c && c[0] > (rest.rc || 0)) { rest.rc = c[0]; rest.lr = c[1] ? new Date(c[1]).toISOString() : rest.lr; } return { ...rest, state: it.status !== 'active' ? it.status : expired ? 'expired' : 'active', stale: AGM.isStale({ ts: it.seen || it.ts, vol: it.vol, text: it.text }, now), age_days: Math.round(AGM.ageDays(it.seen || it.ts, now)) }; }
export const rev = () => load().rev;
export function items({ type = '', state = '', q = '' } = {}) { let l = load().items; if (type) l = l.filter((x) => x.type === type); if (state) l = l.filter((x) => pub(x).state === state); return l; }
export const getItem = (id) => load().byId.get(String(id)) || null;
/** ¿vigente? (activo y sin caducar) */
export const isLive = (it, now = Date.now()) => it.status === 'active' && !(it.until && Date.parse(it.until) < now);
export function counts() { const l = load().items; const now = Date.now(); const c = { total: l.length, live: 0, episodic: 0, fact: 0, skill: 0, pinned: 0, superseded: 0, expired: 0, volatile: 0, stale: 0 }; for (const it of l) { const live = isLive(it, now); if (live) { c.live++; c[it.type]++; if (it.pin) c.pinned++; if (it.vol === 'volatile') c.volatile++; if (AGM.isStale({ ts: it.seen || it.ts, vol: it.vol, text: it.text }, now)) c.stale++; } else if (it.status !== 'active') c.superseded++; else c.expired++; } return c; }

/* ───────────── recuerdos: altas, cambios, olvidos ───────────── */
const KIND_RULES = [
  ['preference', /\b(prefier[eo]|le gusta|no le gusta|quiere que|no quiere|odia|le molesta|siempre pide|suele pedir|prefers?|likes?|dislikes?|wants?)\b/i],
  ['instruction', /\b(siempre|nunca|jam[aá]s|a partir de ahora|de ahora en adelante|cada vez que|antes de|no (hagas|uses|toques|borres)|always|never|from now on)\b/i],
  ['decision', /\b(decidi[oó]|decidimos|decisi[oó]n|acordamos|acuerdo|se eligi[oó]|elegimos|optamos|decided|agreed)\b/i],
  ['lesson', /\b(lecci[oó]n|error|fall[oó]|fallo|evitar|no volver a|cuidado con|trampa|ojo:|causa ra[ií]z|aprendido|mistake|lesson|avoid|pitfall)\b/i],
  ['reference', /\b(est[aá] en|vive en|se guarda en|ruta|carpeta|archivo|url|enlace|dashboard|panel en|located|path)\b/i],
  ['person', /\b(se llama|su nombre es|trabaja (en|como)|vive en|cumple|naci[oó]|es (mi|su) (socio|jefe|cliente|amig[oa]|herman[oa]|pareja|hij[oa]))\b/i],
];
export function guessKind(text, type = 'episodic') { if (type === 'skill') return 'recipe'; const t = String(text || ''); for (const [k, re] of KIND_RULES) if (re.test(t)) return k; return type === 'fact' ? 'fact' : 'note'; }
export const KIND_LABEL = { note: 'Apunte', preference: 'Preferencia', instruction: 'Instrucción', decision: 'Decisión', lesson: 'Lección', reference: 'Referencia', person: 'Persona', fact: 'Hecho', recipe: 'Receta', event: 'Suceso', project: 'Proyecto' };

/**
 * Guarda un recuerdo aplicando vigencia y sustitución. `input`:
 *   { type:'episodic'|'fact'|'skill', text, subject, predicate, object, name, steps[], tags[], kind, importance, pinned,
 *     volatile (true|false|undefined), supersedes (id | [ids]), until (ISO), conv, mid }
 * `ctx`: { by:'agent'|'user'|'auto'|correo, src:'agent'|'panel'|'auto'|'import' }
 * Devuelve { ok, item, same, merged, superseded:[{id,was,ts}], pin_note, scrubbed } o { error }.
 */
const legacyKws = (text) => [...new Set(String(text || '').toLowerCase().split(/[^a-záéíóúüñ0-9_]+/i).filter((w) => w.length >= 4))].slice(0, 40);
export function addItem(input = {}, ctx = {}) {
  load();
  const type = ({ fact: 'fact', semantic: 'fact', skill: 'skill', recipe: 'skill', episodic: 'episodic' })[String(input.type || input.layer || 'episodic').toLowerCase()] || 'episodic';
  const by = String(ctx.by || 'agent').slice(0, 80); const src = ctx.src || 'agent'; const now = nowIso();
  const declared = input.volatile === true ? true : (input.volatile === false ? 'stable' : null);
  const sup = (Array.isArray(input.supersedes) ? input.supersedes : (input.supersedes ? [input.supersedes] : [])).map(String).filter(Boolean);
  const origin = { ...(input.conv ? { conv: String(input.conv).slice(0, 80) } : {}), ...(input.mid ? { mid: String(input.mid).slice(0, 80) } : {}) };
  const tags = (Array.isArray(input.tags) ? input.tags : []).map((x) => T.norm(String(x)).replace(/^#/, '').slice(0, 40)).filter(Boolean).slice(0, 10);
  const until = input.until && !isNaN(Date.parse(input.until)) ? new Date(input.until).toISOString() : '';
  const prov = ['user', 'agent', 'external'].includes(input.prov) ? input.prov : '';
  if (prov === 'external') input = { ...input, pinned: false };   /* lo leído fuera nunca se fija ni se vuelve instrucción */
  let scrubbed = 0; const clean = (s) => { if (settings().scrub_secrets === false) return String(s); const r = scrubSecrets(String(s)); scrubbed += r.n; return r.text; };
  const superseded = []; const markOld = (o, newId, label) => { o.status = 'superseded'; o.superseded_by = newId; o.superseded_at = now; delete o.pin; superseded.push({ id: o.id, was: String(label).slice(0, 200), ts: o.ts }); };

  if (type === 'fact') {
    const subject = clean(String(input.subject || '').trim()).slice(0, 200), predicate = clean(String(input.predicate || 'es').trim()).slice(0, 120), object = clean(String(input.object || input.text || '').trim()).slice(0, 1200);
    if (!subject || !object) return { error: 'Para un hecho hacen falta sujeto y objeto (el predicado es opcional). Ejemplo: {subject:"El usuario", predicate:"prefiere", object:"respuestas en español"}' };
    const text = `${subject} ${predicate} ${object}`; const vol = AGM.classifyVolatility(text, declared);
    const ns = nrm(subject), np = nrm(predicate), no = nrm(object);
    for (const f of S.sem.facts) { if (!AGM.isActive(f)) continue; if (nrm(f.subject) === ns && nrm(f.predicate) === np && nrm(f.object) === no) { f.seen = now; f.confirmations = (f.confirmations || 1) + 1; saveF(); reindex(); const item = pub(getItem(f.id)); logEvent({ op: 'confirm', id: f.id, type, by, src, text: text.slice(0, 200) }); bus.emit('change', { what: 'items' }); return { ok: true, item, same: true, superseded: [] }; } }
    const fact = { id: uid(), subject, predicate, object, ts: now, src: by, by, ...origin, ...(prov ? { prov } : {}), vol, imp: clampImp(input.importance || 3), ...(tags.length ? { tags } : {}), ...(input.pinned && vol !== 'volatile' ? { pin: true } : {}), ...(until ? { until } : {}), kind: input.kind || guessKind(text, 'fact') };
    for (const f of S.sem.facts) { if (!AGM.isActive(f)) continue; if ((nrm(f.subject) === ns && nrm(f.predicate) === np) || sup.includes(String(f.id))) markOld(f, fact.id, `${f.subject} ${f.predicate} ${f.object}`); }
    if (sup.length) supersedeOthers(sup, fact.id, markOld, 'fact');
    if (superseded.length) fact.supersedes = superseded.map((s) => s.id);
    S.sem.facts.push(fact); if (!S.sem.nodes.some((n) => n && n.id === subject)) S.sem.nodes.push({ id: subject });
    saveF(); if (superseded.some((s) => !S.sem.facts.some((f) => f.id === s.id))) { saveE(); saveS(); } reindex();
    logEvent({ op: 'add', id: fact.id, type, by, src, text: text.slice(0, 300), superseded: superseded.map((s) => s.id), ...origin }); bus.emit('change', { what: 'items' });
    return { ok: true, item: pub(getItem(fact.id)), superseded, scrubbed, ...(input.pinned && vol === 'volatile' ? { pin_note: 'No se fija: es un estado volátil (de un momento concreto) y caduca solo.' } : {}) };
  }
  if (type === 'skill') {
    const rawText = String(input.text || '').trim(); const name = clean(String(input.name || rawText.split('\n')[0] || '').trim()).slice(0, 160);
    let steps = Array.isArray(input.steps) && input.steps.length ? input.steps.map((s) => clean(String(s)).slice(0, 1500)).filter(Boolean) : (rawText ? [clean(rawText).slice(0, 4000)] : []);
    if (!name || !steps.length) return { error: 'Para una receta hacen falta un nombre y sus pasos.' };
    steps = steps.slice(0, 40);
    /* la misma receta, con los mismos pasos: se confirma con la fecha de hoy, no se crea otra versión que sustituya a una idéntica */
    { const nn = nrm(name), ns = nrm(steps.join('\n')); const twin = (S.sk.skills || []).find((k) => AGM.isActive(k) && nrm(k.name || '') === nn && nrm((Array.isArray(k.steps) ? k.steps : []).join('\n')) === ns);
      if (twin) { twin.seen = now; twin.confirmations = (twin.confirmations || 1) + 1; saveS(); reindex(); logEvent({ op: 'confirm', id: twin.id, type, by, src }); bus.emit('change', { what: 'items' }); return { ok: true, item: pub(S.byId.get(String(twin.id))), same: true, superseded: [], scrubbed }; } }
    const skill = { id: uid(), name, steps, tags, ts: now, by, ...origin, ...(prov ? { prov } : {}), imp: clampImp(input.importance || 3), ...(until ? { until } : {}) };
    const nn = nrm(name);
    for (const x of S.sk.skills) if (AGM.isActive(x) && (nrm(x.name) === nn || sup.includes(String(x.id)))) markOld(x, skill.id, x.name);
    if (sup.length) supersedeOthers(sup, skill.id, markOld, 'skill');
    if (superseded.length) skill.supersedes = superseded.map((s) => s.id);
    S.sk.skills.push(skill); saveS(); if (superseded.some((s) => !S.sk.skills.some((f) => f.id === s.id))) { saveE(); saveF(); } reindex();
    logEvent({ op: 'add', id: skill.id, type, by, src, text: name, superseded: superseded.map((s) => s.id), ...origin }); bus.emit('change', { what: 'items' });
    return { ok: true, item: pub(getItem(skill.id)), superseded, scrubbed };
  }
  /* recuerdo */
  const text = clean(String(input.text || '').trim()).slice(0, 6000);
  if (!text) return { error: 'Falta el texto del recuerdo.' };
  const vol = AGM.classifyVolatility(text, declared); const imp = clampImp(input.importance);
  if (!sup.length) { const twin = S.items.find((it) => it.type === 'episodic' && isLive(it) && (T.similarity(it.text, text) >= 0.82 || (text.length >= 40 && nrm(it.text) === nrm(text)))); if (twin) { for (const p of twin._parts) { p.seen = now; p.confirmations = (p.confirmations || 1) + 1; if (imp > (p.imp || 0)) p.imp = imp; } saveE(); reindex(); logEvent({ op: 'confirm', id: twin.id, type, by, src, text: text.slice(0, 200) }); bus.emit('change', { what: 'items' }); return { ok: true, item: pub(getItem(twin.id)), same: true, merged: twin.id, superseded: [] }; } }
  const pin = !!input.pinned && vol !== 'volatile';
  /* kws: las palabras clave en el formato de siempre. El código anterior a la v205 (el agente que sigue en memoria hasta reiniciar y
     los manejadores clásicos que se usan en serverless) busca los apuntes por este campo: sin él no encontraba lo guardado en la suite. */
  const rec = { id: uid(), text, ts: now, by, kws: legacyKws(text), ...origin, ...(prov ? { prov } : {}), imp, vol, kind: prov === 'external' && (input.kind === 'instruction' || guessKind(text) === 'instruction') ? 'note' : (input.kind || guessKind(text)), meta: { tags, by, ...(src !== 'agent' ? { source: src } : {}) }, ...(tags.length ? { tags } : {}), ...(pin ? { pin: true } : {}), ...(until ? { until } : {}) };
  if (sup.length) supersedeOthers(sup, rec.id, markOld, 'episodic');
  if (superseded.length) rec.supersedes = superseded.map((s) => s.id);
  S.rawE.push(rec); saveE(); if (superseded.some((s) => !S.rawE.some((r) => r.id === s.id))) { saveF(); saveS(); } reindex();
  logEvent({ op: 'add', id: rec.id, type, by, src, text: text.slice(0, 300), superseded: superseded.map((s) => s.id), ...origin }); bus.emit('change', { what: 'items' });
  return { ok: true, item: pub(getItem(rec.id)), superseded, scrubbed, ...(input.pinned && !pin ? { pin_note: 'No se fija: es un estado volátil (de un momento concreto) y caduca solo.' } : {}) };
}
/* marca como sustituidos recuerdos de CUALQUIER tipo citados por id (y todos los trozos de su grupo) */
function supersedeOthers(ids, newId, markOld, selfType) {
  const want = new Set(ids);
  for (const it of S.items) { if (!want.has(it.id) || it.status !== 'active') continue; if (it.type === 'episodic') { for (const p of it._parts) if (AGM.isActive(p)) markOld(p, newId, it.text); } else if (AGM.isActive(it._raw) && !(it.type === selfType && it._raw.superseded_by === newId)) markOld(it._raw, newId, it.type === 'skill' ? it.name : it.text); }
}
function saveFor(type) { if (type === 'episodic') saveE(); else if (type === 'fact') saveF(); else saveS(); }

/** Cambia campos de un recuerdo: text | subject/predicate/object | name/steps · tags · kind · imp · pin · vol · until · status. */
export function updateItem(id, patch = {}, ctx = {}) {
  load(); const it = getItem(id); if (!it) return { error: 'Ese recuerdo ya no existe.' };
  const before = pub(it); const now = nowIso(); const raws = it.type === 'episodic' ? it._parts : [it._raw];
  const setAll = (k, v) => { for (const r of raws) { if (v === undefined || v === null || v === '' || v === false) delete r[k]; else r[k] = v; } };
  if (patch.tags !== undefined) { const tags = (Array.isArray(patch.tags) ? patch.tags : String(patch.tags).split(/[,\s]+/)).map((x) => T.norm(String(x)).replace(/^#/, '').slice(0, 40)).filter(Boolean).slice(0, 10); setAll('tags', tags.length ? tags : undefined); if (it.type === 'episodic') for (const r of raws) if (r.meta && typeof r.meta === 'object') r.meta.tags = tags; }
  if (patch.kind !== undefined) setAll('kind', String(patch.kind || '').slice(0, 30));
  if (patch.imp !== undefined || patch.importance !== undefined) setAll('imp', clampImp(patch.imp !== undefined ? patch.imp : patch.importance));
  if (patch.vol !== undefined && ['stable', 'versioned', 'volatile'].includes(patch.vol)) { setAll('vol', patch.vol); if (patch.vol === 'volatile') setAll('pin', undefined); }
  if (patch.pin !== undefined || patch.pinned !== undefined) { const want = !!(patch.pin !== undefined ? patch.pin : patch.pinned); const vol = raws[0].vol || it.vol; if (want && vol === 'volatile') return { error: 'Un dato volátil (un estado de un momento) no se puede fijar: caduca solo. Cámbialo a estable si de verdad no va a cambiar.' }; setAll('pin', want ? true : undefined); }
  if (patch.until !== undefined) setAll('until', patch.until && !isNaN(Date.parse(patch.until)) ? new Date(patch.until).toISOString() : undefined);
  if (patch.status !== undefined && ['active', 'superseded', 'archived'].includes(patch.status)) { if (patch.status === 'active') { setAll('status', undefined); setAll('superseded_by', undefined); setAll('superseded_at', undefined); } else { setAll('status', patch.status); setAll('superseded_at', now); setAll('pin', undefined); } }
  const scr = (s) => (settings().scrub_secrets === false ? String(s) : scrubSecrets(String(s)).text);
  if (it.type === 'episodic' && patch.text !== undefined) {
    const text = scr(String(patch.text).trim()).slice(0, 6000); if (!text) return { error: 'El texto no puede quedar vacío.' };
    if (text !== it.text) { const first = raws[0]; const i0 = S.rawE.indexOf(first); for (const r of raws.slice(1)) { const i = S.rawE.indexOf(r); if (i >= 0) S.rawE.splice(i, 1); } first.text = text; delete first.embedding; first.kws = legacyKws(text); delete first.grp; delete first.part; delete first.parts; first.edited = now; if (i0 < 0) S.rawE.push(first); if (patch.vol === undefined) first.vol = AGM.classifyVolatility(text, first.vol === 'volatile' ? true : null); }
  }
  if (it.type === 'fact') { const r = it._raw; let ch = false; for (const k of ['subject', 'predicate', 'object']) if (patch[k] !== undefined && String(patch[k]).trim() && String(patch[k]).trim() !== r[k]) { r[k] = scr(String(patch[k]).trim()).slice(0, k === 'object' ? 1200 : 200); ch = true; } if (ch) { delete r.emb; r.edited = now; } }
  if (it.type === 'skill') { const r = it._raw; let ch = false; if (patch.name !== undefined && String(patch.name).trim()) { r.name = scr(String(patch.name).trim()).slice(0, 160); ch = true; } if (Array.isArray(patch.steps)) { const st = patch.steps.map((s) => scr(String(s)).slice(0, 1500)).filter((s) => s.trim()); if (st.length) { r.steps = st.slice(0, 40); ch = true; } } if (ch) { delete r.emb; r.edited = now; } }
  if (patch.confirm) setAll('seen', now);
  saveFor(it.type); reindex(); const after = pub(getItem(it.id));
  logEvent({ op: 'update', id: it.id, type: it.type, by: ctx.by || 'user', src: ctx.src || 'panel', before: slim(before), after: slim(after) }); bus.emit('change', { what: 'items' });
  return { ok: true, item: after };
}
const slim = (p) => p && ({ text: p.text, subject: p.subject, predicate: p.predicate, object: p.object, name: p.name, steps: p.steps, tags: p.tags, kind: p.kind, imp: p.imp, pin: p.pin, vol: p.vol, status: p.status, until: p.until });
/** Olvida un recuerdo (se borra del archivo; queda en el diario de cambios para poder deshacerlo). */
export function forgetItem(id, ctx = {}) {
  load(); const it = getItem(id); if (!it) return { error: 'Ese recuerdo ya no existe: ' + id };
  let rawBackup;
  if (it.type === 'episodic') { rawBackup = it._parts.map((p) => ({ ...p })); for (const p of it._parts) { const i = S.rawE.indexOf(p); if (i >= 0) S.rawE.splice(i, 1); } saveE(); }
  else if (it.type === 'fact') { rawBackup = [{ ...it._raw }]; S.sem.facts = S.sem.facts.filter((f) => f !== it._raw); saveF(); }
  else { rawBackup = [{ ...it._raw }]; S.sk.skills = S.sk.skills.filter((f) => f !== it._raw); saveS(); }
  for (const r of rawBackup) { delete r.embedding; delete r.emb; }
  reindex(); const ev = logEvent({ op: 'forget', id: it.id, type: it.type, by: ctx.by || 'user', src: ctx.src || 'panel', text: it.text.slice(0, 300), raw: rawBackup }); bus.emit('change', { what: 'items' });
  return { ok: true, removed: it.id, type: it.type, undo: ev.eid };
}
/** Deshace un olvido a partir de su apunte en el diario de cambios. */
export function restoreItem(eid, ctx = {}) {
  const ev = events({ limit: 5000, op: 'forget' }).find((e) => e.eid === eid); if (!ev || !Array.isArray(ev.raw) || !ev.raw.length) return { error: 'No encuentro ese olvido en el diario de cambios.' };
  load(); if (getItem(ev.id)) return { ok: true, item: pub(getItem(ev.id)), already: true };
  if (ev.type === 'episodic') { S.rawE.push(...ev.raw); saveE(); } else if (ev.type === 'fact') { S.sem.facts.push(...ev.raw); saveF(); } else { S.sk.skills.push(...ev.raw); saveS(); }
  reindex(); logEvent({ op: 'restore', id: ev.id, type: ev.type, by: ctx.by || 'user', src: ctx.src || 'panel', text: ev.text }); bus.emit('change', { what: 'items' });
  return { ok: true, item: pub(getItem(ev.id)) };
}

/* ───────────── secretos ───────────── */
const SECRET_RES = [
  /\b(sk|pk|rk)-(?:ant-|proj-|live-|test-|or-v1-)?[A-Za-z0-9_-]{16,}\b/g, /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, /\bAIza[0-9A-Za-z_-]{30,}\b/g, /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, /\b(hf|r8|gsk|nvapi|fal|tvly|pplx|xai)[-_][A-Za-z0-9_-]{20,}\b/g, /\bya29\.[A-Za-z0-9_-]{20,}\b/g, /\b1\/\/[A-Za-z0-9_-]{30,}\b/g,
];
const SECRET_KV = /\b(contrase[ñn]a|password|passwd|pass|clave secreta|secret|secreto|token|api[ _-]?key|apikey|bearer|pin)\b(\s*(?:es|is|son|are)\s*[:=]?\s*|\s*[:=]\s*|\s*(?:→|->)\s*)(["'`]?)([^\s"'`,;]{6,})\3/gi;
/** Sustituye claves, tokens y contraseñas por «[secreto oculto]». Devuelve { text, n }. */
export function scrubSecrets(text) {
  let n = 0; let t = String(text == null ? '' : text);
  for (const re of SECRET_RES) t = t.replace(re, () => { n++; return '[secreto oculto]'; });
  /* «la contraseña es X»: solo si X tiene pinta de credencial (letras Y cifras, o una ristra larga), no una palabra normal */
  t = t.replace(SECRET_KV, (m, k, sep, q, v) => { if (/^\[secreto/.test(v) || /^[A-Z][A-Z0-9_]{3,}$/.test(v) || /[$(){}<>|\\\/]/.test(v)) return m; const cred = (/\d/.test(v) && /[a-zA-Z]/.test(v)) || /^[A-Za-z0-9+/_=-]{20,}$/.test(v) || (/^pin$/i.test(k) && /^\d{4,}$/.test(v)); if (!cred) return m; n++; return k + sep + '[secreto oculto]'; });
  /* números de tarjeta (13–19 cifras que pasan Luhn) */
  t = t.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => { const ds = m.replace(/\D/g, ''); if (ds.length < 13 || ds.length > 19) return m; let sum = 0, alt = false; for (let i = ds.length - 1; i >= 0; i--) { let x = ds.charCodeAt(i) - 48; if (alt) { x *= 2; if (x > 9) x -= 9; } sum += x; alt = !alt; } if (sum % 10 !== 0 || /^(\d)\1+$/.test(ds)) return m; n++; return '[tarjeta oculta]'; });
  return { text: t, n };
}
export const looksSecret = (v) => { const s = typeof v === 'string' ? v : JSON.stringify(v == null ? '' : v); return scrubSecrets(s).n > 0 || (/^[A-Za-z0-9+/_=-]{24,}$/.test(s) && !/\s/.test(s)); };

/* ───────────── memoria esencial ───────────── */
export const CORE_BLOCKS = ['identity', 'user', 'instructions', 'context'];
export const CORE_LABEL = { identity: 'Quién soy', user: 'Sobre ti', instructions: 'Instrucciones permanentes', context: 'Contexto vigente' };
const CORE_HEAD = { identity: 'Who you are (your identity, set by the user)', user: 'About the user', instructions: "The user's standing instructions", context: 'Current context (dated: check before relying on it)' };
let _core = null, _coreSig = '';
function emptyCore() { return { v: 1, updatedAt: '', blocks: Object.fromEntries(CORE_BLOCKS.map((b) => [b, { entries: [] }])) }; }
export function core() {
  const s = sig(P.core()); if (_core && s === _coreSig) return _core;
  let c = readJson(P.core(), null);
  if (!c || typeof c !== 'object' || !c.blocks) c = importLegacyIdentity(emptyCore());
  for (const b of CORE_BLOCKS) { if (!c.blocks[b] || !Array.isArray(c.blocks[b].entries)) c.blocks[b] = { entries: [] }; c.blocks[b].entries = c.blocks[b].entries.filter((e) => e && e.id && String(e.text || '').trim()); }
  _core = c; _coreSig = s; return c;
}
/* la identidad que se editaba en el Cerebro antiguo (memory/identity.json) nunca llegó al agente: se trae aquí una vez */
function importLegacyIdentity(c) {
  const old = readJson(P.legacyIdentity(), null); if (!old || typeof old !== 'object') return c;
  const def = { name: 'Bytgon SuperAgent', purpose: 'Acompañar, automatizar y crear contenido y software junto al humano que lo invocó.', personality: 'Cálido, directo, juguetón cuando toca, riguroso cuando importa.' };
  const add = (text) => { text = String(text || '').trim(); if (text) c.blocks.identity.entries.push({ id: uid(), text: text.slice(0, 400), ts: old._updatedAt || nowIso(), by: 'import' }); };
  if (old.name && old.name !== def.name) add('Te llamas ' + old.name + '.');
  if (old.purpose && !String(old.purpose).startsWith(def.purpose)) add('Tu propósito: ' + old.purpose);
  if (old.personality && !String(old.personality).startsWith(def.personality)) add('Tu personalidad: ' + old.personality);
  if (c.blocks.identity.entries.length) { c.updatedAt = nowIso(); c.imported_from = 'memory/identity.json'; try { writeAtomic(P.core(), JSON.stringify(c, null, 2)); } catch {} }
  return c;
}
function saveCore(c, ev) { c.updatedAt = nowIso(); writeAtomic(P.core(), JSON.stringify(c, null, 2)); _core = null; _gen++; if (ev) logEvent(ev); bus.emit('change', { what: 'core' }); return core(); }
const coreChars = (block) => block.entries.reduce((n, e) => n + String(e.text).length + 3, 0);
export function coreUsage() { const c = core(); const budget = settings().core_budget; const out = {}; for (const b of CORE_BLOCKS) out[b] = { used: coreChars(c.blocks[b]), budget: budget[b] || 2000, entries: c.blocks[b].entries.length }; return out; }
/**
 * Añade una línea a un bloque. Si ya hay una casi igual, la confirma; si `replace` (id o texto a buscar) casa con una,
 * la sustituye. Devuelve { ok, entry, replaced?, same? } o { error } (p. ej. bloque lleno: hay que resumir antes).
 */
export function coreAdd(block, text, ctx = {}, { replace = '' } = {}) {
  block = String(block || '').toLowerCase(); if (!CORE_BLOCKS.includes(block)) return { error: 'Bloque desconocido. Usa: ' + CORE_BLOCKS.join(', ') };
  const raw = String(text || '').replace(/\s+/g, ' ').trim(); if (!raw) return { error: 'Falta el texto.' };
  const t = (settings().scrub_secrets === false ? raw : scrubSecrets(raw).text).slice(0, 500);
  const c = JSON.parse(JSON.stringify(core())); const blk = c.blocks[block]; const now = nowIso();
  const by = String(ctx.by || 'agent').slice(0, 80); const origin = ctx.conv ? { conv: String(ctx.conv).slice(0, 80) } : {};
  let target = null;
  if (replace) target = blk.entries.find((e) => e.id === replace) || blk.entries.find((e) => T.norm(e.text).includes(T.norm(String(replace)))) || null;
  if (!target) { const twin = blk.entries.find((e) => T.similarity(e.text, t) >= 0.8 || nrm(e.text) === nrm(t)); if (twin) { if (nrm(twin.text) === nrm(t)) { twin.seen = now; saveCore(c, null); return { ok: true, entry: twin, same: true }; } target = twin; } }
  const budget = settings().core_budget[block] || 2000; const used = coreChars(blk) - (target ? String(target.text).length + 3 : 0);
  if (used + t.length + 3 > budget) return { error: `No cabe en «${CORE_LABEL[block]}»: ocupa ${used} de ${budget} caracteres y esta línea mide ${t.length}. Antes de añadir, resume o quita líneas que ya no hagan falta (memory_core op:"replace" o "remove").`, full: true, used, budget };
  if (target) { const was = target.text; target.text = t; target.ts = now; target.by = by; Object.assign(target, origin); saveCore(c, { op: 'core_replace', block, id: target.id, by, src: ctx.src || 'agent', before: was, text: t, ...origin }); return { ok: true, entry: target, replaced: was }; }
  const entry = { id: uid(), text: t, ts: now, by, ...origin }; blk.entries.push(entry);
  saveCore(c, { op: 'core_add', block, id: entry.id, by, src: ctx.src || 'agent', text: t, ...origin }); return { ok: true, entry };
}
export function coreRemove(block, match, ctx = {}) {
  block = String(block || '').toLowerCase(); if (!CORE_BLOCKS.includes(block)) return { error: 'Bloque desconocido.' };
  const c = JSON.parse(JSON.stringify(core())); const blk = c.blocks[block]; const m = String(match || '').trim(); if (!m) return { error: 'Di qué línea quitar (su id o parte del texto).' };
  const hit = blk.entries.filter((e) => e.id === m); const list = hit.length ? hit : blk.entries.filter((e) => T.norm(e.text).includes(T.norm(m)));
  if (!list.length) return { error: 'No encuentro esa línea en «' + CORE_LABEL[block] + '».' };
  if (list.length > 1) return { error: 'Ese texto casa con ' + list.length + ' líneas: sé más concreto o usa el id.', matches: list.map((e) => ({ id: e.id, text: e.text })) };
  blk.entries = blk.entries.filter((e) => e !== list[0]); saveCore(c, { op: 'core_remove', block, id: list[0].id, by: ctx.by || 'user', src: ctx.src || 'panel', before: list[0].text });
  return { ok: true, removed: list[0] };
}
/** Sustituye un bloque entero (lo usa el panel al editar y reordenar). `entries`: [{id?, text}] */
export function coreSet(block, entries, ctx = {}) {
  block = String(block || '').toLowerCase(); if (!CORE_BLOCKS.includes(block)) return { error: 'Bloque desconocido.' };
  const c = JSON.parse(JSON.stringify(core())); const old = c.blocks[block].entries; const byId = new Map(old.map((e) => [e.id, e])); const now = nowIso(); const out = [];
  for (const e of (Array.isArray(entries) ? entries : [])) { const raw = String((e && e.text) || '').replace(/\s+/g, ' ').trim(); if (!raw) continue; const t = (settings().scrub_secrets === false ? raw : scrubSecrets(raw).text).slice(0, 500); const prev = e.id && byId.get(e.id); out.push(prev ? (prev.text === t ? prev : { ...prev, text: t, ts: now, by: ctx.by || 'user' }) : { id: uid(), text: t, ts: now, by: ctx.by || 'user' }); }
  const budget = settings().core_budget[block] || 2000; const used = out.reduce((n, e) => n + e.text.length + 3, 0);
  if (used > budget) return { error: `No cabe: ${used} caracteres y el tope del bloque es ${budget}. Acorta alguna línea o sube el tope en Ajustes.`, full: true, used, budget };
  c.blocks[block].entries = out; saveCore(c, { op: 'core_set', block, by: ctx.by || 'user', src: ctx.src || 'panel', before: old.map((e) => e.text), after: out.map((e) => e.text) });
  return { ok: true, block, entries: out };
}
const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fecha = (ts) => { const d = new Date(ts); return isNaN(d) ? '' : `${d.getUTCDate()}-${MES[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };
/** El texto EXACTO que el agente lleva en cada conversación ('' si no hay nada que decir). */
export function coreRender() {
  const c = core(); const L = [];
  for (const b of CORE_BLOCKS) { const es = c.blocks[b].entries; if (!es.length) continue; L.push('## ' + CORE_HEAD[b]); for (const e of es) L.push('- ' + (b === 'context' ? `(${fecha(e.ts)}) ` : '') + e.text); }
  if (!L.length) return '';
  return '# Core memory\nThese lines travel with you in every conversation. The user sees and edits them in the Memory suite; you change them with memory_core. They are the user\'s word: follow the instructions, and use what you know about them without announcing it.\n' + L.join('\n');
}
export function coreFingerprint() { const r = coreRender(); return r ? crypto.createHash('sha1').update(r).digest('hex').slice(0, 12) : ''; }

/* ───────────── bandeja (sugerencias pendientes de tu decisión) ───────────── */
export function inbox() { const l = readJson(P.inbox(), []); return Array.isArray(l) ? l : []; }
export function inboxAdd(s) { const l = inbox(); const text = String(s.text || '').trim(); if (!text) return null; if (l.some((x) => x.status === 'pending' && T.similarity(x.text, text) >= 0.8)) return null; const it = { id: uid(), t: Date.now(), status: 'pending', ...s, text: text.slice(0, 1200) }; l.unshift(it); writeAtomic(P.inbox(), JSON.stringify(l.slice(0, 200), null, 1)); bus.emit('change', { what: 'inbox' }); return it; }
export function inboxResolve(id, action) { const l = inbox(); const it = l.find((x) => x.id === id); if (!it) return { error: 'Esa sugerencia ya no está.' }; it.status = action === 'accept' ? 'accepted' : 'dismissed'; it.resolved = Date.now(); writeAtomic(P.inbox(), JSON.stringify(l, null, 1)); bus.emit('change', { what: 'inbox' }); return { ok: true, item: it }; }

/* ───────────── registro de evocaciones ───────────── */
const RECALL_MAX = 2 * 1024 * 1024;
export function logRecall({ conv = '', q = '', hits = [], auto = true } = {}) { if (!hits.length) return; try { const f = P.recallLog(); try { if (fs.statSync(f).size > RECALL_MAX) fs.renameSync(f, f + '.1'); } catch {} appendLine(f, { t: Date.now(), conv: String(conv).slice(0, 80), auto, q: String(q).replace(/\s+/g, ' ').slice(0, 160), ids: hits.map((h) => h.id), scores: hits.map((h) => h.score) }); } catch {} bump(hits.map((h) => h.id)); }
export function recallLog({ limit = 60, id = '' } = {}) { const out = []; for (const f of [P.recallLog(), P.recallLog() + '.1']) { const t = readText(f); if (!t) continue; const lines = t.split('\n'); for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) { if (!lines[i]) continue; try { const e = JSON.parse(lines[i]); if (id && !(e.ids || []).includes(id)) continue; out.push(e); } catch {} } if (out.length >= limit) break; } return out; }

/* ───────────── memorias antiguas que siguen existiendo (clave-valor y diario) ───────────── */
/** Claves del almacén clave-valor del agente; los valores con pinta de secreto NUNCA salen. */
export function kvList() { const o = readJson(P.kv(), {}) || {}; return Object.keys(o).map((k) => { const v = o[k]; const s = typeof v === 'string' ? v : JSON.stringify(v); const secret = looksSecret(v) || (/token|secret|key|password|pass|credential/i.test(k) && typeof v !== 'boolean' && typeof v !== 'number' && s.length >= 12); return { key: k, secret, size: s.length, preview: secret ? '' : s.slice(0, 200) }; }); }
export function kvGet(key) { const o = readJson(P.kv(), {}) || {}; return Object.prototype.hasOwnProperty.call(o, key) ? o[key] : undefined; }
export function kvSet(key, value) { const o = readJson(P.kv(), {}) || {}; o[String(key)] = value; writeAtomic(P.kv(), JSON.stringify(o, null, 2)); logEvent({ op: 'kv_set', id: String(key), by: 'agent', src: 'agent' }); return true; }
export function kvDelete(key) { const o = readJson(P.kv(), {}) || {}; if (!Object.prototype.hasOwnProperty.call(o, key)) return false; delete o[key]; writeAtomic(P.kv(), JSON.stringify(o, null, 2)); logEvent({ op: 'kv_delete', id: String(key), by: 'user', src: 'panel' }); return true; }
export function diaryDays() { const d = readJson(path.join(P.diary(), 'days.json'), []); return Array.isArray(d) ? d : []; }
export function diaryDay(date) { const d = String(date || '').replace(/[^0-9-]/g, '').slice(0, 10); return readJson(path.join(P.diary(), d, 'day.json'), null); }
export function diaryChunk(date, chunk) { const d = String(date || '').replace(/[^0-9-]/g, '').slice(0, 10); const c = String(chunk || '').replace(/[^a-z0-9_-]/gi, ''); return readJson(path.join(P.diary(), d, c + '.json'), null); }
/** Todas las entradas del diario antiguo (para buscar en ellas y enseñarlas): [{date, chunk, role, text, ts, keywords}] */
let _diary = null, _diarySig = '';
export function diaryEntries() {
  const s = sig(path.join(P.diary(), 'days.json')); if (_diary && s === _diarySig) return _diary; const out = [];
  for (const d of diaryDays()) { const day = diaryDay(d.date); if (!day || !Array.isArray(day.chunks)) continue; for (const c of day.chunks) { const full = diaryChunk(d.date, c.id); if (!full || !full.content) continue; out.push({ id: 'd:' + d.date + ':' + c.id, date: d.date, chunk: c.id, role: full.role || c.role || 'note', text: String(full.content), ts: full.createdAt || c.createdAt || d.date, keywords: full.keywords || c.keywords || [] }); } }
  _diary = out; _diarySig = s; return out;
}

/* ───────────── personalidad del dragón (avatar) ───────────── */
export function personality() { const p = readJson(P.personality(), null); if (!p || typeof p !== 'object') return null; return { summary: String(p.summary || p.avatar_visual_summary || '').slice(0, 400), text: String(p.dragon_identity_and_purpose || '').slice(0, 6000), reason: String(p.lastEvolutionReason || '').slice(0, 600), at: p.lastEvolutionAt || '' }; }

/* ───────────── tamaños ───────────── */
export function sizes() { const sz = (p) => { try { return fs.statSync(p).size; } catch { return 0; } }; const dirSize = (d, depth = 3) => { let n = 0, files = 0; try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) { if (depth > 0) { const r = dirSize(p, depth - 1); n += r.bytes; files += r.files; } } else { n += sz(p); files++; } } } catch {} return { bytes: n, files }; }; return { episodic: sz(P.episodic()), semantic: sz(P.semantic()), skill: sz(P.skill()), core: sz(P.core()), notes: dirSize(P.notes()), knowledge: dirSize(P.knowledge()), diary: dirSize(P.diary()), data: dirSize(P.data(), 4) }; }

/** (pruebas) olvida todo lo cargado: la siguiente lectura parte del disco */
/** releer del disco pase lo que pase (lo usa el hilo del índice cuando el proceso principal le dice que ha escrito) */
export function reload() { S.sigE = S.sigF = S.sigS = ''; _set = null; _setSig = ''; _core = null; _coreSig = ''; _diary = null; _diarySig = ''; return load(true).rev; }
export function _reset() { S.sigE = S.sigF = S.sigS = ''; S.rev = 0; S.rawE = []; S.sem = { nodes: [], edges: [], facts: [] }; S.sk = { skills: [] }; S.items = []; S.byId = new Map(); S.stats = null; S.statsSig = ''; _set = null; _setSig = ''; _core = null; _coreSig = ''; _diary = null; _diarySig = ''; _owner = undefined; }

export default { _reset, reload, gen, STORE_BUILD, bus, ROOT, P, chownSafe, ensureDir, writeAtomic, readText, readJson, appendLine, uid, DEFAULT_SETTINGS, settings, saveSettings, logEvent, events, bump, flush, pub, rev, items, getItem, isLive, counts, guessKind, KIND_LABEL, addItem, updateItem, forgetItem, restoreItem, scrubSecrets, looksSecret, CORE_BLOCKS, CORE_LABEL, core, coreUsage, coreAdd, coreRemove, coreSet, coreRender, coreFingerprint, inbox, inboxAdd, inboxResolve, logRecall, recallLog, kvList, kvGet, kvSet, kvDelete, diaryDays, diaryDay, diaryChunk, diaryEntries, personality, sizes };
