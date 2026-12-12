// lib/tl-store.js — 🐲 Bytgon · Task Lab 2 (v202) · ALMACÉN
// =====================================================================
// Dónde vive todo lo del Task Lab: data/tasklab/ (zona que las actualizaciones no tocan y que nunca se sirve como
// estático). Antes las tareas vivían en .skills/scheduled.json, un archivo del repositorio que además llevaba las
// API keys copiadas dentro de cada tarea.
//
//   tasks.json            definiciones + estado de programación            (documento con rev)
//   runs/index.json       últimas ejecuciones (resumen de cada intento)    (documento con rev)
//   runs/<run>.jsonl      diario de la ejecución: un evento por línea       (solo se añade)
//   runs/archive-AAAA-MM.jsonl  ejecuciones antiguas                        (solo se añade)
//   notes.json · reminders-inbox… · settings.json · effects.json · inbox.json · push.json
//   lock.json             arrendamiento del planificador (dueño + testigo)
//   backups/tasks-AAAA-MM-DD.json   una copia diaria de tasks.json (14 días)
//
// Garantías:
//   · cada cambio es LEER → MODIFICAR → ESCRIBIR en un solo tramo síncrono: dentro del proceso no hay carreras;
//   · escritura atómica (temporal + fsync + rename): un corte a mitad no deja un JSON a medias;
//   · un documento corrupto no se pisa: se aparta como .corrupt-<fecha> y se recupera de la copia diaria;
//   · arrendamiento con testigo: si otro proceso toma el planificador, las escrituras de trabajos antiguos se rechazan.
// Sin dependencias.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const TL_STORE_BUILD = '202.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const dataDir = () => process.env.TASKLAB_DATA_DIR || path.join(ROOT(), 'data', 'tasklab');
const P = (...seg) => path.join(dataDir(), ...seg);
export const nowIso = (ms = Date.now()) => new Date(ms).toISOString();
export const newId = (prefix) => prefix + '_' + crypto.randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, '').toLowerCase().padEnd(8, '0').slice(0, 8) + Date.now().toString(36).slice(-3);

function ensureDir(d) { fs.mkdirSync(d, { recursive: true }); }
/** Escritura atómica y duradera. */
export function atomicWrite(file, text) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); try { fs.fsyncSync(fd); } catch {} } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

/* ───────────────────────── documentos con rev ───────────────────────── */
const DOCS = {
  tasks: { file: 'tasks.json', empty: () => ({ version: 2, rev: 0, updated_at: null, meta: {}, tasks: [], trash: [] }), backup: true },
  runs: { file: path.join('runs', 'index.json'), empty: () => ({ version: 2, rev: 0, runs: [] }) },
  notes: { file: 'notes.json', empty: () => ({ version: 1, rev: 0, notes: [], trash: [] }), backup: true },
  settings: { file: 'settings.json', empty: () => ({ version: 1, rev: 0 }) },
  effects: { file: 'effects.json', empty: () => ({ version: 1, rev: 0, effects: {} }) },
  inbox: { file: 'inbox.json', empty: () => ({ version: 1, rev: 0, items: [] }) },
  push: { file: 'push.json', empty: () => ({ version: 1, rev: 0, subscriptions: [] }) },
};
const _cache = new Map();   /* nombre → { key (mtime:size), doc } */
const statKey = (f) => { try { const s = fs.statSync(f); return s.mtimeMs + ':' + s.size; } catch { return null; } };

function readDoc(name) {
  const def = DOCS[name]; if (!def) throw new Error('documento desconocido: ' + name);
  const file = P(def.file); const key = statKey(file);
  if (key === null) return def.empty();
  const hit = _cache.get(name); if (hit && hit.key === key) return hit.doc;
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('forma inesperada'); }
  catch (e) {
    /* archivo dañado: se aparta (no se pisa) y se intenta la última copia diaria */
    const aside = file + '.corrupt-' + new Date().toISOString().replace(/[:.]/g, '-');
    try { fs.renameSync(file, aside); } catch {}
    console.warn(`[tasklab] ${def.file} estaba dañado (${e.message}); apartado como ${path.basename(aside)}`);
    doc = null;
    if (def.backup) { for (const b of listBackups(name)) { try { doc = JSON.parse(fs.readFileSync(b, 'utf8')); console.warn(`[tasklab] ${def.file} recuperado de ${path.basename(b)}`); break; } catch {} } }
    if (!doc) doc = def.empty();
    atomicWrite(file, JSON.stringify(doc, null, 1));
  }
  const base = def.empty(); for (const k of Object.keys(base)) if (doc[k] === undefined) doc[k] = base[k];
  _cache.set(name, { key: statKey(file), doc });
  return doc;
}
function listBackups(name) {
  try { const dir = P('backups'); return fs.readdirSync(dir).filter((f) => f.startsWith(name + '-') && f.endsWith('.json')).sort().reverse().map((f) => path.join(dir, f)); } catch { return []; }
}
function dailyBackup(name, file) {
  try {
    if (!fs.existsSync(file)) return;
    const day = new Date().toISOString().slice(0, 10); const dst = P('backups', `${name}-${day}.json`);
    if (fs.existsSync(dst)) return;
    ensureDir(path.dirname(dst)); fs.copyFileSync(file, dst);
    const old = listBackups(name).slice(14); for (const f of old) { try { fs.unlinkSync(f); } catch {} }
  } catch {}
}
/** Copia profunda de un documento (para leer sin riesgo de mutar la caché). */
export function read(name) { return structuredClone(readDoc(name)); }
/** Vista viva (NO mutar): para lecturas calientes del planificador. */
export function peek(name) { return readDoc(name); }
/**
 * Cambia un documento. `fn(doc)` es SÍNCRONA y muta `doc`; si devuelve `false` no se escribe nada.
 * Devuelve lo que devuelva `fn` (o el doc). Si `fn` lanza, no se escribe.
 */
export function update(name, fn) {
  const def = DOCS[name]; if (!def) throw new Error('documento desconocido: ' + name);
  const file = P(def.file);
  const doc = structuredClone(readDoc(name));
  const out = fn(doc);
  if (out && typeof out.then === 'function') throw new Error('tl-store.update: la función debe ser síncrona');
  if (out === false) return false;
  doc.rev = (Number(doc.rev) || 0) + 1; doc.updated_at = nowIso();
  if (def.backup) dailyBackup(name, file);
  atomicWrite(file, JSON.stringify(doc, null, 1));
  _cache.set(name, { key: statKey(file), doc });
  return out === undefined ? doc : out;
}
export function rev(name) { return Number(readDoc(name).rev) || 0; }
export function _dropCache() { _cache.clear(); }

/* ───────────────────────── diario de una ejecución ───────────────────────── */
const runFile = (id) => P('runs', String(id).replace(/[^A-Za-z0-9_-]/g, '') + '.jsonl');
const MAX_FIELD = 6000;
function clip(v, max = MAX_FIELD) {
  if (v == null) return v;
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + `… [+${v.length - max} caracteres]` : v;
  if (typeof v !== 'object') return v;
  let s; try { s = JSON.stringify(v); } catch { return '[no serializable]'; }
  if (s.length <= max) return v;
  return { _recortado: true, total: s.length, inicio: s.slice(0, max - 600), fin: s.slice(-400) };
}
/** Añade un evento al diario de la ejecución. Los resultados largos se guardan enteros en un artefacto aparte. */
export function journal(runId, ev) {
  const line = { ts: Date.now(), ...ev };
  if (line.result !== undefined) {
    let full; try { full = typeof line.result === 'string' ? line.result : JSON.stringify(line.result); } catch { full = ''; }
    if (full && full.length > MAX_FIELD) { const ref = saveArtifact(runId, (line.name || 'resultado') + '-' + Date.now().toString(36) + '.json', full); if (ref) line.result_ref = ref; }
    line.result = clip(line.result);
  }
  if (line.args !== undefined) line.args = clip(line.args, 2000);
  if (line.text !== undefined) line.text = clip(line.text, 8000);
  try { ensureDir(P('runs')); fs.appendFileSync(runFile(runId), JSON.stringify(line) + '\n'); } catch (e) { console.warn('[tasklab] diario:', e.message); }
  return line;
}
export function readJournal(runId, { since = 0, limit = 5000 } = {}) {
  let txt = ''; try { txt = fs.readFileSync(runFile(runId), 'utf8'); } catch { return []; }
  const out = []; let i = 0;
  for (const l of txt.split('\n')) { if (!l) continue; i++; if (i <= since) continue; try { out.push({ seq: i, ...JSON.parse(l) }); } catch {} if (out.length >= limit) break; }
  return out;
}
export function saveArtifact(runId, name, content) {
  try {
    const dir = P('artifacts', String(runId).replace(/[^A-Za-z0-9_-]/g, '')); ensureDir(dir);
    const safe = String(name).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
    fs.writeFileSync(path.join(dir, safe), content, { mode: 0o600 });
    return 'artifacts/' + path.basename(dir) + '/' + safe;
  } catch { return null; }
}
export function readArtifact(ref) {
  const m = /^artifacts\/([A-Za-z0-9_-]+)\/([A-Za-z0-9._-]+)$/.exec(String(ref || '')); if (!m) return null;
  try { return fs.readFileSync(P('artifacts', m[1], m[2]), 'utf8'); } catch { return null; }
}

/* ───────────────────────── índice de ejecuciones ───────────────────────── */
const RUNS_KEEP = 800;
export function putRun(run) {
  return update('runs', (d) => {
    const i = d.runs.findIndex((r) => r.id === run.id);
    if (i >= 0) d.runs[i] = { ...d.runs[i], ...run }; else d.runs.unshift(run);
    if (d.runs.length > RUNS_KEEP) {
      /* lo que sobra pasa al archivo mensual y sus diarios de más de 30 días se retiran */
      const extra = d.runs.splice(RUNS_KEEP);
      try { const by = new Map(); for (const r of extra) { const k = String(r.started_at || r.queued_at || nowIso()).slice(0, 7); if (!by.has(k)) by.set(k, []); by.get(k).push(r); } for (const [k, list] of by) fs.appendFileSync(P('runs', `archive-${k}.jsonl`), list.map((r) => JSON.stringify(r)).join('\n') + '\n'); } catch {}
      for (const r of extra) { try { const t = Date.parse(r.finished_at || r.started_at || 0); if (Date.now() - t > 30 * 86400e3) { fs.rmSync(runFile(r.id), { force: true }); fs.rmSync(P('artifacts', r.id), { recursive: true, force: true }); } } catch {} }
    }
    return i >= 0 ? d.runs[i] : run;
  });
}
export function getRun(id) { return structuredClone(readDoc('runs').runs.find((r) => r.id === id) || null); }
export function listRuns({ task_id = null, status = null, limit = 100, before = null } = {}) {
  let rows = readDoc('runs').runs;
  if (task_id) rows = rows.filter((r) => r.task_id === task_id);
  if (status) { const set = new Set(String(status).split(',')); rows = rows.filter((r) => set.has(r.status)); }
  if (before) rows = rows.filter((r) => String(r.queued_at || r.started_at || '') < before);
  return structuredClone(rows.slice(0, Math.max(1, Math.min(500, limit))));
}

/* ───────────────────────── arrendamiento del planificador ───────────────────────── */
const LOCK = () => P('lock.json');
function readLock() { try { return JSON.parse(fs.readFileSync(LOCK(), 'utf8')); } catch { return null; } }
function pidAlive(pid) { if (!pid || pid === process.pid) return pid === process.pid; try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; } }
/**
 * Intenta ser (o seguir siendo) el dueño del planificador. Devuelve { ok, token, owner, holder }.
 * Un arrendamiento caducado, o de un proceso de esta máquina que ya no existe, se puede tomar.
 */
export function acquireLease(owner, ttlMs = 45000) {
  const now = Date.now(); const cur = readLock();
  const mine = cur && cur.owner === owner;
  const dead = cur && !mine && cur.host === hostTag() && !pidAlive(cur.pid);
  if (cur && !mine && !dead && Date.parse(cur.expires_at) > now) return { ok: false, holder: cur };
  const next = { owner, pid: process.pid, host: hostTag(), token: mine ? cur.token : (Number(cur && cur.token) || 0) + 1, acquired_at: mine ? cur.acquired_at : nowIso(now), renewed_at: nowIso(now), expires_at: nowIso(now + ttlMs) };
  try { atomicWrite(LOCK(), JSON.stringify(next)); } catch (e) { return { ok: false, error: e.message }; }
  const check = readLock();
  if (!check || check.owner !== owner) return { ok: false, holder: check };
  return { ok: true, token: next.token, owner, took_over: !mine && !!cur, previous: !mine ? cur : null };
}
export function releaseLease(owner) { const cur = readLock(); if (cur && cur.owner === owner) { try { atomicWrite(LOCK(), JSON.stringify({ ...cur, expires_at: nowIso(0), released_at: nowIso() })); } catch {} return true; } return false; }
export function leaseInfo() { const cur = readLock(); if (!cur) return null; return { ...cur, expired: Date.parse(cur.expires_at) <= Date.now(), alive: cur.host === hostTag() ? pidAlive(cur.pid) : null }; }
/** ¿Sigue siendo `owner` (con ese testigo) quien manda? Los trabajos lo comprueban antes de escribir su resultado. */
export function leaseValid(owner, token) { const cur = readLock(); return !!cur && cur.owner === owner && cur.token === token && Date.parse(cur.expires_at) > Date.now() - 5000; }
let _host = null;
function hostTag() { if (_host === null) { try { _host = fs.readFileSync('/etc/machine-id', 'utf8').trim().slice(0, 12) || 'host'; } catch { _host = process.env.HOSTNAME || 'host'; } } return _host; }

/* ───────────────────────── efectos externos (idempotencia) ───────────────────────── */
export function effectKey(occurrenceId, action, target) { return crypto.createHash('sha256').update([occurrenceId, action, typeof target === 'string' ? target : JSON.stringify(target)].join('|')).digest('hex').slice(0, 24); }
export function getEffect(key) { const e = readDoc('effects').effects[key]; return e ? structuredClone(e) : null; }
export function effectsOf(occurrenceId) { return Object.values(readDoc('effects').effects).filter((e) => e.occurrence_id === occurrenceId).map((e) => structuredClone(e)); }
export function putEffect(key, entry) {
  return update('effects', (d) => {
    d.effects[key] = { key, at: nowIso(), ...entry };
    const keys = Object.keys(d.effects);
    if (keys.length > 3000) { const cut = Date.now() - 120 * 86400e3; for (const k of keys) if (Date.parse(d.effects[k].at) < cut) delete d.effects[k]; }
    return d.effects[key];
  });
}

/* ───────────────────────── ajustes ───────────────────────── */
export const DEFAULT_SETTINGS = Object.freeze({
  tz: '',                                   /* '' = la del navegador de quien crea la tarea; si no, la del servidor */
  ai: { provider: '', model: '', models: {} },
  concurrency: 2,
  defaults: { max_attempts: 3, backoff_s: [60, 300, 900], max_minutes: 30, max_steps: 24, budget_usd: null, catchup: 'run' },
  notify: { success: false, failure: true, blocked: true, incomplete: true, start: false, reminders: true },
  channels: { inapp: { enabled: true }, browser: { enabled: true }, email: { enabled: false, to: '' }, telegram: { enabled: false }, ntfy: { enabled: false, server: 'https://ntfy.sh', topic: '', token: '' }, webhook: { enabled: false, url: '', kind: 'generic' } },
  quiet: { from: null, to: null },
  ics_token: '',
});
function mergeDeep(base, over) {
  if (Array.isArray(base) || Array.isArray(over)) return over === undefined ? base : over;
  if (base && typeof base === 'object' && over && typeof over === 'object') { const o = { ...base }; for (const k of Object.keys(over)) o[k] = mergeDeep(base[k], over[k]); return o; }
  return over === undefined ? base : over;
}
export function settings() { const d = readDoc('settings'); const { version, rev: r, updated_at, ...rest } = d; return mergeDeep(structuredClone(DEFAULT_SETTINGS), rest); }
export function saveSettings(patch) { update('settings', (d) => { const cur = settings(); const next = mergeDeep(cur, patch || {}); for (const k of Object.keys(next)) d[k] = next[k]; }); return settings(); }
/** Testigo del calendario (.ics): propio del Task Lab, nunca el secreto del planificador. */
export function icsToken({ rotate = false } = {}) { let t = settings().ics_token; if (!t || rotate) { t = crypto.randomBytes(24).toString('base64url'); saveSettings({ ics_token: t }); } return t; }

export default { TL_STORE_BUILD, dataDir, nowIso, newId, atomicWrite, read, peek, update, rev, journal, readJournal, saveArtifact, readArtifact, putRun, getRun, listRuns, acquireLease, releaseLease, leaseInfo, leaseValid, effectKey, getEffect, effectsOf, putEffect, settings, saveSettings, icsToken, DEFAULT_SETTINGS, _dropCache };
