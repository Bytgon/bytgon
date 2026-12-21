// lib/conv-store.js — v170 «Conversaciones IMPERDIBLES 2» · almacén de conversaciones
// =====================================================================
// Un solo sitio para leer/escribir conversaciones (history/conv-<id>.json),
// el índice cross-device (history/conv-index.json) y el registro de
// actividad en vivo (history/live/<id>.jsonl). Lo usan api/conv-sync.js,
// api/conv-live.js y api/admin-ai.js (persistencia del turno en el servidor).
//
// Garantías (la razón de existir de este archivo):
//   · CENTRAL PRIMERO: en VPS/Desktop el disco es la fuente de verdad. GitHub
//     (si está configurado y encendido) se replica DESPUÉS, en segundo plano,
//     con reintentos; nunca bloquea ni condiciona un guardado.
//   · ATÓMICO: cada archivo se escribe en un temporal y se renombra (rename es
//     atómico en POSIX): un corte a mitad de escritura no deja un JSON roto.
//   · SIN CARRERAS: bloqueo por conversación en proceso (cola de promesas):
//     móvil + ordenador + el propio servidor pueden escribir a la vez.
//   · UPSERT POR mid + SEQ: un mensaje se identifica por su `mid`; una versión
//     mejor (más texto, turno cerrado…) sustituye a la anterior; nunca se
//     degrada. Cada mensaje nuevo recibe un `seq` monótono por conversación →
//     orden estable aunque dos dispositivos coincidan en el mismo milisegundo
//     y «tráeme lo nuevo desde seq N» barato para los demás dispositivos.
//   · PROPIETARIO CORRECTO: si el servicio corre como root, los archivos nuevos
//     quedan con el uid/gid de la carpeta del proyecto (no root).
//   · SERVERLESS (Vercel): sin disco → GitHub es el almacén (mismas funciones,
//     misma semántica, un poco más lento).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import slim from './cx-slim.js';   /* v277: lo pesado de una conversación va a un archivo */

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const HIST_DIR = () => path.join(ROOT(), 'history');
const LIVE_DIR = () => path.join(HIST_DIR(), 'live');
const INDEX_REL = 'history/conv-index.json';
const SYNC_STATE_REL = 'history/.sync-state.json';
const MSG_CAP = 800;          // append normal
const FULL_CAP = 1200;        // save-full
const INDEX_CAP = 1000;       /* v277: antes 150 (las conversaciones más antiguas dejaban de salir en el índice) */
const TRAMO_AT = 3000, TRAMO_KEEP = 2400;   /* v277: al pasar de 3.000 mensajes, los más antiguos (hasta dejar 2.400) pasan a un tramo aparte */
const LIVE_MAX_BYTES = 3 * 1024 * 1024;

let _serverless = null;
async function isServerless() {
  if (_serverless !== null) return _serverless;
  try { const vd = await import('./vps-detect.js'); _serverless = !!vd.isServerless(); }
  catch { _serverless = !!(process.env.VERCEL || process.env.VERCEL_ENV); }
  return _serverless;
}

/* ------------------------------------------------------------------ */
/* ids · hashes · merge (misma semántica que el cliente conv-sync.js)  */
/* ------------------------------------------------------------------ */
export function safeId(id) {
  return String(id || '').replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80).replace(/:/g, '_');
}
export function convRel(id) { return `history/conv-${safeId(id)}.json`; }
export function liveRel(id) { return `history/live/${safeId(id)}.jsonl`; }

export function msgKey(m) {
  if (m && m.mid) return String(m.mid);
  const c = String((m && m.content) || '');
  let h = 0; for (let i = 0; i < Math.min(c.length, 240); i++) h = ((h << 5) - h + c.charCodeAt(i)) | 0;
  return (m?.role || '?') + ':' + (m?.ts || 0) + ':' + h;
}
export function msgHash(m) {
  const c = String((m && m.content) || '');
  let h = 0; const tail = c.slice(-160);
  for (let i = 0; i < tail.length; i++) h = ((h << 5) - h + tail.charCodeAt(i)) | 0;
  return c.length + ':' + h + ':' + ((m && m.tool_count) || 0) + (m && m.stopped ? ':s' : '') + (m && m.error ? ':e' : '');
}
/** ¿`inc` mejora a `cur`? Nunca degradar (v48.1). */
export function betterMsg(inc, cur) {
  const a = String(inc?.content || '').length, b = String(cur?.content || '').length;
  if (a > b) return true;
  if (a < b) return false;
  if ((inc?.tool_count || 0) > (cur?.tool_count || 0)) return true;
  if (inc?.stopped && !cur?.stopped) return true;
  if (inc?.error && !cur?.error) return true;
  // mismo contenido: si lo entrante trae resultado/args más completos (tool) → mejor
  const ar = inc?.result ? JSON.stringify(inc.result).length : 0, br = cur?.result ? JSON.stringify(cur.result).length : 0;
  if (ar > br) return true;
  // mismo texto: la copia con adjuntos (metadatos) o con más datos de turno completa a la que no los tiene
  if (Array.isArray(inc?.attachments) && inc.attachments.length && !(Array.isArray(cur?.attachments) && cur.attachments.length)) return true;
  if (inc?.turn_id != null && cur?.turn_id == null) return true;
  return false;
}
function ensureMid(m) {
  if (m && !m.mid) m.mid = 'm' + (m.ts || Date.now()).toString(36) + crypto.randomBytes(4).toString('hex').slice(0, 6);
  return m;
}
/* v265 — DENTRO DE UN TURNO, EL ORDEN ES EL DE SUS PASOS. Los mensajes de un turno llevan «mid» = <turno>.<k> (k = 0, 1, 2…), igual en el
   navegador y en el servidor, pero cada lado les pone SU hora: el servidor fecha todos los pasos al cerrar el turno, y la respuesta final
   que se queda es la del navegador (trae el recuento de herramientas), fechada un instante ANTES. Al ordenar por hora, la respuesta final
   quedaba DELANTE de sus propios pasos y comentarios (en la central: 101 de 255 turnos guardados). Aquí las horas de un turno se alinean
   con la de su ÚLTIMO mensaje (la respuesta: la fecha el mismo reloj que los mensajes del usuario), una milésima por paso hacia atrás. */
export function turnPart(m) { const mid = m && m.mid ? String(m.mid) : ''; const i = mid.lastIndexOf('.'); if (i <= 0) return null; const t = mid.slice(i + 1); if (!/^\d{1,6}$/.test(t)) return null; return [mid.slice(0, i), Number(t)]; }
export function alignTurns(list) {
  let changed = false; const g = new Map();
  for (const m of (list || [])) { const p = m && typeof m === 'object' ? turnPart(m) : null; if (!p) continue; let a = g.get(p[0]); if (!a) g.set(p[0], a = []); a.push([p[1], m]); }
  for (const a of g.values()) {
    if (a.length < 2) continue;
    let top = a[0]; for (const x of a) if (x[0] > top[0]) top = x;
    const base = Number(top[1].ts) || 0; if (!base) continue;
    for (const [k, m] of a) { const want = base - (top[0] - k); if (m.ts !== want) { m.ts = want; changed = true; } }
  }
  return changed;
}
/** Fusiona `extra` en `base` (upsert por mid; asigna seq a lo nuevo). */
export function mergeMessages(base, extra, cap = MSG_CAP, seqStart = 0) {
  const out = (base || []).slice();
  const idx = new Map(out.map((m, i) => [msgKey(m), i]));
  let seq = seqStart;
  for (const m of out) if (typeof m.seq === 'number' && m.seq > seq) seq = m.seq;
  let changed = false, added = 0, updated = 0;
  for (const raw of (extra || [])) {
    if (!raw || typeof raw !== 'object') continue;
    const m = ensureMid({ ...raw });
    const k = msgKey(m);
    if (idx.has(k)) {
      const i = idx.get(k);
      if (betterMsg(m, out[i])) { const prev = out[i]; out[i] = { ...m, seq: prev.seq ?? ++seq };
        if (prev.result && slim.hasRefs(prev.result) && !slim.hasRefs(m.result)) out[i].result = prev.result;   /* v277: un resultado con su imagen guardada no se cambia por otro sin ella */
        changed = true; updated++; }
      continue;
    }
    m.seq = ++seq;
    idx.set(k, out.length); out.push(m); changed = true; added++;
  }
  if (alignTurns(out)) changed = true;   /* v265 · cada turno en su orden (y lo guardado mal de antes se corrige al fundir) */
  out.sort((a, b) => ((a?.ts || 0) - (b?.ts || 0)) || ((a?.seq || 0) - (b?.seq || 0)));
  /* v277 · AQUÍ YA NO SE RECORTA (con el tope de 800 se perdían los primeros mensajes de las conversaciones largas). `cap` se
     conserva en la firma, sin efecto: lo que pasa de TRAMO_AT se guarda en un tramo aparte (append). */
  return { list: out, changed: changed || out.length !== (base || []).length, added, updated, last_seq: seq };
}
export function convHash(messages) {
  const h = crypto.createHash('sha1');
  for (const m of (messages || [])) h.update(msgKey(m) + '=' + msgHash(m) + ';');
  return h.digest('hex').slice(0, 16);
}
export function summaryFromMessages(messages) {
  const firstUser = (messages || []).find(m => m && m.role === 'user' && String(m.content || '').trim());
  const txt = String(firstUser?.content || '').replace(/\s+/g, ' ').trim();
  if (txt) return txt.slice(0, 64);
  const any = (messages || []).find(m => m && String(m.content || '').trim());
  return String(any?.content || 'conversación').replace(/\s+/g, ' ').trim().slice(0, 64) || 'conversación';
}
function lastPreviewFrom(messages) {
  const last = [...(messages || [])].reverse().find(m => m && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim());
  return last ? { lastRole: last.role, lastPreview: String(last.content).replace(/\s+/g, ' ').slice(0, 120) } : { lastRole: '', lastPreview: '' };
}

/* ------------------------------------------------------------------ */
/* bloqueo por clave (cola de promesas en proceso)                     */
/* ------------------------------------------------------------------ */
const _locks = new Map();
export function withLock(key, fn) {
  const prev = _locks.get(key) || Promise.resolve();
  let release;
  const gate = new Promise((r) => { release = r; });
  const chained = prev.then(() => gate);
  _locks.set(key, chained);
  return (async () => {
    await prev.catch(() => {});
    try { return await fn(); }
    finally { release(); if (_locks.get(key) === chained) _locks.delete(key); }
  })();
}

/* ------------------------------------------------------------------ */
/* disco: escritura atómica + propietario                              */
/* ------------------------------------------------------------------ */
let _owner = null;
function projectOwner() {
  if (_owner) return _owner;
  try { const st = fs.statSync(ROOT()); _owner = { uid: st.uid, gid: st.gid }; } catch { _owner = null; }
  return _owner;
}
function chownSafe(p) {
  try {
    if (typeof process.getuid !== 'function' || process.getuid() !== 0) return;
    const o = projectOwner(); if (!o || o.uid === 0) return;
    fs.chownSync(p, o.uid, o.gid);
  } catch {}
}
function ensureDir(dir) {
  if (fs.existsSync(dir)) return;
  fs.mkdirSync(dir, { recursive: true });
  chownSafe(dir);
}
export function atomicWrite(abs, text) {
  ensureDir(path.dirname(abs));
  const tmp = abs + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
  fs.writeFileSync(tmp, text, 'utf8');
  try { const fd = fs.openSync(tmp, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {}
  fs.renameSync(tmp, abs);
  chownSafe(abs);
}
function readText(abs) { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } }
function readJson(abs) { const t = readText(abs); if (t == null) return null; try { return JSON.parse(t); } catch { return null; } }

/* ------------------------------------------------------------------ */
/* GitHub (réplica en segundo plano · o almacén en serverless)         */
/* ------------------------------------------------------------------ */
function ghCfg() {
  const token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPO, branch = process.env.GITHUB_BRANCH || 'main';
  if (!token || !repo || /^bytgon-local$/i.test(token)) return null;
  return { token, repo, branch };
}
async function ghEnabled() {
  if (!ghCfg()) return false;
  try { const c = (await import('./connections.js')).connectionsConfig(); if (c?.github?.enabled === false) return false; } catch {}
  return true;
}
async function gh(p, { method = 'GET', body, token } = {}) {
  const r = await fetch(`https://api.github.com${p}`, {
    method,
    headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'bytgon-conv-store', 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25000),
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) { const err = new Error(`GH ${method} ${p} -> ${r.status}: ${typeof data === 'string' ? data.slice(0, 120) : data?.message || ''}`); err.status = r.status; throw err; }
  return data;
}
export async function ghGetFile(rel) {
  const c = ghCfg(); if (!c) return null;
  try {
    const d = await gh(`/repos/${c.repo}/contents/${rel}?ref=${encodeURIComponent(c.branch)}`, { token: c.token });
    return { content: Buffer.from(d.content || '', 'base64').toString('utf8'), sha: d.sha };
  } catch (e) { if (e.status === 404) return null; throw e; }
}
/** PUT con reintento si otro escritor ganó la carrera del SHA (409/422). `build(cur)` devuelve texto o null (=nada que hacer). */
export async function ghPutRetry(rel, build, message, tries = 3) {
  const c = ghCfg(); if (!c) return { skipped: 'no-github' };
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      const cur = await ghGetFile(rel);
      const text = await build(cur);
      if (text === null) return { skipped: true };
      return await gh(`/repos/${c.repo}/contents/${rel}`, { method: 'PUT', token: c.token, body: { message, content: Buffer.from(text, 'utf8').toString('base64'), branch: c.branch, ...(cur?.sha ? { sha: cur.sha } : {}) } });
    } catch (e) { lastErr = e; if (e.status === 409 || e.status === 422) { await new Promise(r => setTimeout(r, 350 + Math.random() * 400)); continue; } throw e; }
  }
  throw lastErr;
}

/* Cola de réplica (disco → GitHub): debounce por archivo, reintentos con backoff, estado consultable. */
const _repl = new Map(); // rel -> { timer, tries, error, at, pending }
const _replState = { ok_at: 0, last_error: '', pending: 0 };
function syncStateRead() { return readJson(path.join(ROOT(), SYNC_STATE_REL)) || { files: {} }; }
function syncStateWrite(st) { try { atomicWrite(path.join(ROOT(), SYNC_STATE_REL), JSON.stringify(st)); } catch {} }
export function scheduleReplicate(rel, { delayMs = 2500, reason = '' } = {}) {
  const e = _repl.get(rel) || { timer: null, tries: 0, error: '', at: 0, pending: false };
  e.pending = true; _repl.set(rel, e); _replState.pending = [..._repl.values()].filter(x => x.pending).length;
  if (e.timer) return;
  e.timer = setTimeout(() => { e.timer = null; replicateNow(rel).catch(() => {}); }, delayMs);
  if (typeof e.timer.unref === 'function') e.timer.unref();
}
async function replicateNow(rel) {
  const e = _repl.get(rel); if (!e) return;
  if (!(await ghEnabled())) { e.pending = false; return; }
  const abs = path.join(ROOT(), rel);
  const text = readText(abs); if (text == null) { e.pending = false; return; }
  try {
    await ghPutRetry(rel, async (cur) => (cur && cur.content === text) ? null : text, `conv-store: sync ${path.basename(rel)}`);
    e.pending = false; e.tries = 0; e.error = ''; e.at = Date.now(); _replState.ok_at = e.at; _replState.last_error = '';
    const st = syncStateRead(); st.files[rel] = { at: e.at }; syncStateWrite(st);
  } catch (err) {
    e.tries++; e.error = String(err?.message || err).slice(0, 200); _replState.last_error = e.error;
    const delay = Math.min(10 * 60000, 3000 * Math.pow(2, e.tries)); // 6s, 12s, 24s… máx 10 min
    e.timer = setTimeout(() => { e.timer = null; replicateNow(rel).catch(() => {}); }, delay);
    if (typeof e.timer.unref === 'function') e.timer.unref();
  } finally { _replState.pending = [..._repl.values()].filter(x => x.pending).length; }
}
export function replicationStatus(rel) {
  const e = rel ? _repl.get(rel) : null;
  const st = rel ? (syncStateRead().files[rel] || null) : null;
  return { configured: !!ghCfg(), pending: !!(e && e.pending), tries: e?.tries || 0, error: e?.error || '', at: e?.at || st?.at || 0, global: { ..._replState } };
}

/* ------------------------------------------------------------------ */
/* lectura / escritura de conversaciones                               */
/* ------------------------------------------------------------------ */
/* v277 · LEER SIN CARGAR EL BINARIO. Un archivo de conversación podía pesar decenas de megas por las imágenes que llevaba dentro
   (lib/cx-slim.js cuenta por qué). Ahora se lee «adelgazado»: cada imagen pasa a su archivo (data/conv-media) y aquí llega su
   referencia. El archivo de la conversación no se toca al leer; se reescribe, ya ligero, la primera vez que se guarda algo en ella
   (el original pesado se aparta entero en data/conv-originales: nada se borra). */
const ORIG_DIR = () => path.join(ROOT(), 'data', 'conv-originales');
const origAbs = (sid) => path.join(ORIG_DIR(), 'conv-' + sid + '.json');
export const tramoRel = (id, n) => `history/conv-${safeId(id)}.tramo-${Number(n) || 0}.json`;
async function readConvRaw(id) {
  const rel = convRel(id);
  if (await isServerless()) {
    let f = await ghGetFile(rel);
    if (!f) { try { f = await ghGetFile(`history/_duplicates/conv-${safeId(id)}.json`); } catch {} }
    return f ? { text: f.content, sha: f.sha, source: 'github' } : null;
  }
  const abs = path.join(ROOT(), rel);
  if (fs.existsSync(abs)) { const r = slim.readJsonSlim(abs); if (r.json) return { json: r.json, heavy: r.heavy, size: r.size, source: 'disk' }; if (r.size > 0) return { text: readText(abs), source: 'disk' }; }
  /* un corte justo al aligerar un archivo pesado: el original apartado sigue ahí */
  try { const o = origAbs(safeId(id)); if (fs.existsSync(o)) { const r = slim.readJsonSlim(o); if (r.json) return { json: r.json, heavy: true, size: r.size, source: 'disk' }; } } catch {}
  // primer arranque tras migrar: si no está en disco pero sí en GitHub, se adopta (y queda en disco)
  try { const f = await ghGetFile(rel); if (f) { try { atomicWrite(abs, f.content); } catch {} return { text: f.content, source: 'github' }; } } catch {}
  return null;
}
function parsePayload(text, id) {
  let p = null; try { p = text ? JSON.parse(text) : null; } catch { p = null; }
  return shapePayload(p, id);
}
function shapePayload(p, id) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) p = null;
  if (p && !Array.isArray(p.messages)) p.messages = [];
  if (p && !p.id) p.id = id;
  return p;
}
export async function readConv(id) {
  const raw = await readConvRaw(id);
  if (!raw) return null;
  const p = raw.json ? shapePayload(raw.json, id) : parsePayload(raw.text, id);
  if (!p) return null;
  Object.defineProperty(p, '_source', { value: raw.source, enumerable: false, writable: true });
  Object.defineProperty(p, '_heavy', { value: !!raw.heavy, enumerable: false, writable: true });   /* el archivo del disco aún lleva binario dentro */
  return p;
}
/** El original pesado se APARTA entero (enlace al mismo contenido: no ocupa más mientras el nuevo no lo sustituya) antes de aligerar. */
function apartarOriginal(sid) {
  try {
    const abs = path.join(ROOT(), 'history', 'conv-' + sid + '.json'), dst = origAbs(sid);
    if (!fs.existsSync(abs) || fs.existsSync(dst)) return fs.existsSync(dst);
    ensureDir(ORIG_DIR());
    try { fs.linkSync(abs, dst); } catch { fs.copyFileSync(abs, dst); }
    chownSafe(dst); return true;
  } catch { return false; }
}
/* ── tramos: lo más antiguo de una conversación MUY larga (ver append) ── */
export function readTramo(id, n) { const j = readJson(path.join(ROOT(), tramoRel(id, n))); return j && Array.isArray(j.messages) ? j : null; }
const _tramoKeys = new Map();
function tramoKeys(sid, tramos) {
  const sig = tramos.map((t) => t.n + ':' + t.count).join('|'); const hit = _tramoKeys.get(sid); if (hit && hit.sig === sig) return hit.keys;
  const keys = new Set(); for (const t of tramos) { const j = readTramo(sid, t.n); if (j) for (const m of j.messages) keys.add(msgKey(m)); }
  if (_tramoKeys.size > 8) _tramoKeys.delete(_tramoKeys.keys().next().value); _tramoKeys.set(sid, { sig, keys }); return keys;
}
/** De lo que entra, lo que NO está ya guardado en un tramo antiguo (un navegador puede volver a subir el hilo entero). */
function fueraDeTramos(cur, sid, inc) {
  const tr = cur && Array.isArray(cur.tramos) ? cur.tramos : []; if (!tr.length || !Array.isArray(inc)) return inc;
  const lim = Math.max(...tr.map((t) => Number(t.last_ts) || 0)); if (!(lim > 0)) return inc;
  const enCola = new Set(cur.messages.map(msgKey)); let keys = null; const out = [];
  for (const m of inc) {
    if (!m || typeof m !== 'object') continue; const k = msgKey(m), ts = Number(m.ts) || 0;
    if (enCola.has(k) || !ts || ts > lim) { out.push(m); continue; }
    if (!keys) keys = tramoKeys(sid, tr); if (!keys.has(k)) out.push(m);
  }
  return out;
}
async function writeConv(id, payload, { reason = '' } = {}) {
  const rel = convRel(id);
  const text = JSON.stringify(payload, null, 2);
  if (await isServerless()) {
    await ghPutRetry(rel, async () => text, `conv-store: ${reason || 'save'} ${safeId(id)}`);
    return { where: 'github' };
  }
  atomicWrite(path.join(ROOT(), rel), text);
  scheduleReplicate(rel, { reason });
  return { where: 'disk' };
}

/**
 * Fusiona mensajes en la conversación (upsert por mid). Devuelve el estado.
 * opts: { cap, summary, meta, la_log, full }
 * v277: lo que entra se guarda SIN binario dentro (cada imagen, a su archivo: lib/cx-slim.js); una conversación ya no se recorta
 * (antes se quedaba con los últimos 800 mensajes y los anteriores se perdían): al pasar de TRAMO_AT, lo más antiguo se guarda en un
 * tramo aparte (history/conv-<id>.tramo-<n>.json) y el archivo principal sigue ligero.
 */
export async function append(id, incoming, opts = {}) {
  const sid = safeId(id); if (!sid) throw Object.assign(new Error('missing id'), { status: 400 });
  return withLock('conv:' + sid, async () => {
    const cur = await readConv(id);
    const base = cur ? cur.messages : [];
    const sinDisco = await isServerless();   /* sin disco (serverless: GitHub es el almacén) no hay dónde guardar las imágenes aparte ni los tramos: allí todo sigue como antes */
    let inc = incoming; if (!sinDisco) { try { inc = slim.slimMessages(incoming).list; } catch { inc = incoming; } }
    try { inc = fueraDeTramos(cur, sid, inc); } catch { /* sin tramos legibles: se funde todo */ }
    const merged = mergeMessages(base, inc, Infinity, cur?.last_seq || 0);
    let list = merged.list; const { changed, added, updated, last_seq } = merged;
    const metaIn = (opts.meta && typeof opts.meta === 'object') ? opts.meta : {};
    let laLog = cur?.la_log || null;
    if (opts.la_log !== undefined && opts.la_log !== null) {
      try { laLog = JSON.stringify(opts.la_log).length > 1_800_000 ? { truncated: true, note: 'la_log demasiado grande' } : opts.la_log; } catch { laLog = null; }
    }
    // solo cuenta como cambio si el meta RESULTANTE difiere del guardado (un append repetido con el mismo «by»/device no reescribe)
    const mergedMeta = { ...(cur?.meta || {}), ...metaIn };
    const metaChanged = opts.full || (opts.la_log !== undefined && opts.la_log !== null) || (cur ? JSON.stringify(mergedMeta) !== JSON.stringify(cur.meta || {}) : Object.keys(metaIn).length > 0);
    const heavy = !!(cur && cur._heavy);   /* el archivo del disco aún lleva binario dentro: este guardado lo deja ligero */
    let tramos = cur && Array.isArray(cur.tramos) ? cur.tramos.slice() : [];
    const enTramos = () => tramos.reduce((a, t) => a + (Number(t.count) || 0), 0);
    if (!changed && !metaChanged && cur && !heavy) {
      return { ok: true, changed: false, added: 0, updated: 0, count: base.length, total: base.length + enTramos(), last_seq: cur.last_seq || last_seq, updatedAt: cur.updatedAt || 0, savedAt: cur.savedAt || 0, full_save_at: cur.meta?.full_save_at || 0, hash: convHash(base), where: cur._source || 'disk', messages: base };
    }
    const now = Date.now();
    if (sinDisco && list.length > MSG_CAP) list = list.slice(list.length - MSG_CAP);
    if (list.length > TRAMO_AT && !sinDisco) {
      const corte = list.length - TRAMO_KEEP, viejo = list.slice(0, corte), n = (tramos.length ? Number(tramos[tramos.length - 1].n) || tramos.length : 0) + 1;
      const seqs = viejo.map((m) => Number(m.seq) || 0), tss = viejo.map((m) => Number(m.ts) || 0).filter(Boolean);
      const info = { n, count: viejo.length, first_seq: Math.min(...seqs), last_seq: Math.max(...seqs), first_ts: tss.length ? Math.min(...tss) : 0, last_ts: tss.length ? Math.max(...tss) : 0 };
      atomicWrite(path.join(ROOT(), tramoRel(id, n)), JSON.stringify({ id: String(id).slice(0, 80), tramo: n, ...info, savedAt: now, messages: viejo }, null, 2));
      scheduleReplicate(tramoRel(id, n), { reason: 'tramo' });
      tramos.push(info); list = list.slice(corte); _tramoKeys.delete(sid);
    }
    const next = {
      id: String(id).slice(0, 80),
      savedAt: cur?.savedAt || now,
      updatedAt: now,
      summary: opts.summary || cur?.summary || summaryFromMessages(list),
      meta: { ...(cur?.meta || {}), ...metaIn, ...(opts.full ? { full_save_at: now } : {}) },
      message_count: list.length,
      ...(tramos.length ? { total_count: list.length + enTramos(), tramos } : {}),
      last_seq,
      messages: list,
      ...(laLog ? { la_log: laLog } : {}),
    };
    if (heavy && !sinDisco) apartarOriginal(sid);
    const w = await writeConv(id, next, { reason: opts.full ? 'save-full' : 'append' });
    touchIndex({ id, count: list.length + enTramos(), summary: next.summary, messages: list, force: !!opts.full }).catch(() => {});
    return { ok: true, changed: true, added, updated, count: list.length, total: list.length + enTramos(), last_seq, updatedAt: now, savedAt: next.savedAt, full_save_at: next.meta.full_save_at || 0, hash: convHash(list), where: w.where, messages: list, ...(heavy ? { lightened: true } : {}) };
  });
}
/** Deja ligero en disco un archivo que aún lleva binario dentro (sin añadir nada). Devuelve { ok, changed }. */
export async function lighten(id) {
  const sid = safeId(id); if (!sid) return { ok: false };
  return withLock('conv:' + sid, async () => {
    const cur = await readConv(id); if (!cur) return { ok: false, found: false };
    if (!cur._heavy) return { ok: true, changed: false };
    if (!apartarOriginal(sid)) return { ok: false, error: 'no se pudo apartar el original' };
    const next = { ...cur, messages: cur.messages }; next.meta = { ...(cur.meta || {}), lightened_at: Date.now() };
    await writeConv(id, next, { reason: 'lighten' });
    return { ok: true, changed: true };
  });
}
/** Estado ligero para el indicador «Guardado hh:mm ✓» y para comparar con el cliente. */
export async function state(id) {
  const cur = await readConv(id);
  const rel = convRel(id);
  const repl = replicationStatus(rel);
  if (!cur) return { ok: true, found: false, id: safeId(id), count: 0, last_seq: 0, hash: '', github: repl };
  return { ok: true, found: true, id: cur.id, count: cur.messages.length, last_seq: cur.last_seq || 0, hash: convHash(cur.messages), updatedAt: cur.updatedAt || 0, savedAt: cur.savedAt || 0, full_save_at: cur.meta?.full_save_at || 0, has_logs: !!cur.la_log, github: repl, where: cur._source };
}
/** Mensajes desde un seq (o desde un índice, compat). v277: `tk` = pase de lectura para las imágenes guardadas aparte; `tramo` = un tramo antiguo. */
export async function load(id, { since = 0, since_seq = null, tk = '', tramo = null } = {}) {
  const cur = await readConv(id);
  if (!cur) return { id: safeId(id), messages: [], found: false };
  const tramos = Array.isArray(cur.tramos) && cur.tramos.length ? cur.tramos : undefined;
  if (tramo !== null && tramo !== undefined) { const t = readTramo(id, tramo); return { id: cur.id, tramo: Number(tramo) || 0, messages: t ? slim.hydrateMessages(t.messages, tk) : [], found: !!t, tramos }; }
  let slice = cur.messages;
  if (since_seq !== null && since_seq !== undefined) slice = cur.messages.filter(m => (m.seq || 0) > since_seq);
  else if (since > 0 && since <= cur.messages.length) slice = cur.messages.slice(since);
  return { id: cur.id, messages: slim.hydrateMessages(slice, tk), since: since > 0 ? since : undefined, since_seq: since_seq ?? undefined, summary: cur.summary || '', meta: cur.meta || {}, savedAt: cur.savedAt || 0, updatedAt: cur.updatedAt || cur.savedAt || 0, message_count: cur.messages.length, total_count: cur.total_count || undefined, tramos, last_seq: cur.last_seq || 0, hash: convHash(cur.messages), la_log: undefined, found: true };
}
export async function readPath(rel) {
  const raw = String(rel || '').replace(/^\/+/, '');
  if (!raw.startsWith('history/') || raw.includes('..') || !raw.endsWith('.json') || raw.length > 300) throw Object.assign(new Error('path inválido: debe ser history/….json'), { status: 400 });
  if (await isServerless()) { const f = await ghGetFile(raw); return f ? f.content : null; }
  const t = readText(path.join(ROOT(), raw)); if (t != null) return t;
  try { const f = await ghGetFile(raw); return f ? f.content : null; } catch { return null; }
}

/* ------------------------------------------------------------------ */
/* índice cross-device                                                  */
/* ------------------------------------------------------------------ */
function parseIndex(text) {
  let idx = null; try { idx = text ? JSON.parse(text) : null; } catch { idx = null; }
  if (!idx || typeof idx !== 'object') idx = {};
  if (!idx.conversations || typeof idx.conversations !== 'object') idx.conversations = {};
  return idx;
}
export async function readIndex() {
  if (await isServerless()) { const f = await ghGetFile(INDEX_REL); return parseIndex(f?.content); }
  const t = readText(path.join(ROOT(), INDEX_REL));
  if (t != null) return parseIndex(t);
  try { const f = await ghGetFile(INDEX_REL); return parseIndex(f?.content); } catch { return parseIndex(null); }
}
export async function touchIndex({ id = null, count, summary, messages, force = false, active = null } = {}) {
  return withLock('index', async () => {
    const idx = await readIndex();
    const nowT = Date.now();
    let dirty = false;
    if (id) {
      const prev = idx.conversations[id] || {};
      const fresh = prev.updatedAt && (nowT - prev.updatedAt < 5000) && prev.count === count;
      if (!fresh || force) {
        idx.conversations[id] = { id, summary: (summary || prev.summary || summaryFromMessages(messages) || 'conversación').slice(0, 80), count: count ?? prev.count ?? 0, updatedAt: nowT, ...lastPreviewFrom(messages) };
        dirty = true;
      }
    }
    if (active && active.id) {
      const prevA = idx.active || {};
      if (prevA.id !== active.id || nowT - (prevA.updatedAt || 0) > 20_000) { idx.active = { id: active.id, updatedAt: nowT }; dirty = true; }
    }
    if (!dirty) return false;
    const entries = Object.values(idx.conversations).filter(e => e && e.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, INDEX_CAP);
    idx.conversations = Object.fromEntries(entries.map(e => [e.id, e]));
    idx.updatedAt = nowT;
    const text = JSON.stringify(idx, null, 2);
    if (await isServerless()) { try { await ghPutRetry(INDEX_REL, async () => text, 'conv-store: index', 2); } catch {} }
    else { atomicWrite(path.join(ROOT(), INDEX_REL), text); scheduleReplicate(INDEX_REL, { delayMs: 15000 }); }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* registro de actividad en vivo (jsonl por conversación)              */
/* ------------------------------------------------------------------ */
export async function liveAppend(id, events) {
  if (await isServerless()) return { ok: false, skipped: 'serverless' };
  const sid = safeId(id); if (!sid || !Array.isArray(events) || !events.length) return { ok: false };
  const abs = path.join(ROOT(), liveRel(id));
  ensureDir(path.dirname(abs));
  const lines = events.map(e => JSON.stringify(e)).join('\n') + '\n';
  const isNew = !fs.existsSync(abs);
  fs.appendFileSync(abs, lines, 'utf8');
  if (isNew) chownSafe(abs);
  try {
    const st = fs.statSync(abs);
    if (st.size > LIVE_MAX_BYTES) {
      const all = fs.readFileSync(abs, 'utf8').split('\n').filter(Boolean);
      const keep = all.slice(Math.floor(all.length * 0.4));
      atomicWrite(abs, keep.join('\n') + '\n');
    }
  } catch {}
  return { ok: true };
}
export async function liveRead(id, { since_seq = 0, limit = 400 } = {}) {
  if (await isServerless()) return { events: [], last_seq: 0 };
  const abs = path.join(ROOT(), liveRel(id));
  const t = readText(abs); if (t == null) return { events: [], last_seq: 0 };
  const out = []; let last = 0;
  for (const line of t.split('\n')) {
    if (!line) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    if (typeof e.seq === 'number' && e.seq > last) last = e.seq;
    if (!since_seq || (e.seq || 0) > since_seq) out.push(e);
  }
  return { events: out.slice(-Math.max(1, Math.min(2000, limit))), last_seq: last };
}

/* ------------------------------------------------------------------ */
/* utilidades                                                          */
/* ------------------------------------------------------------------ */
export function listLocal() {
  try { return fs.readdirSync(HIST_DIR()).filter(f => /^conv-.*\.json$/.test(f)).map(f => f.slice(5, -5)); } catch { return []; }
}
export const caps = { MSG_CAP, FULL_CAP, INDEX_CAP, TRAMO_AT, TRAMO_KEEP };
export default { safeId, convRel, liveRel, tramoRel, msgKey, msgHash, betterMsg, mergeMessages, convHash, summaryFromMessages, withLock, atomicWrite, append, lighten, state, load, readConv, readTramo, readPath, readIndex, touchIndex, liveAppend, liveRead, listLocal, replicationStatus, scheduleReplicate, ghGetFile, ghPutRetry, caps };
