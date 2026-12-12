// lib/ag-session.js — 🐲 Bytgon · v204 «Motor 2» · SESIÓN DEL AGENTE: el hilo exacto vive en el servidor y solo crece
// =====================================================================================================================
// Por qué existe: hasta la v202 el servidor no guardaba nada entre tandas. El panel
// reenviaba TODO el historial en cada petición, recortado (argumentos «ligeros», resultados a 6.000 caracteres, sin
// razonamiento) y el servidor lo volvía a sanear con una ventana que se movía. Resultado: el modelo releía cada vez una
// versión distinta de su propia conversación → ni la caché del proveedor podía acertar ni las firmas
// de razonamiento del modelo seguían siendo válidas (errores 400).
//
// Garantías de este archivo:
//   · HILO DE SOLO AÑADIR: `data/agent/sessions/<id>/transcript.jsonl`, una entrada por línea, con `seq` monótono. Lo que
//     se envió una vez al modelo no se reescribe jamás (ni se recorta, ni se resume en sitio, ni se reordena). Los
//     resultados de herramientas se dimensionan ANTES de entrar (lib/ag-results.js), nunca después.
//   · RESPUESTAS TAL CUAL: los turnos del asistente guardan los bloques exactos que devolvió el proveedor (`raw`: texto,
//     razonamiento firmado, llamadas a herramientas, bloques del servidor) y se reenvían idénticos.
//   · PREFIJO CONGELADO: el prompt de sistema y las definiciones de herramientas con las que nació la conversación se
//     guardan por huella (`data/agent/prefix/<sha256>.json`, compartido entre conversaciones) y se reenvían byte a byte
//     aunque el servidor se reinicie o se actualice. Lo que cambie después viaja como NOTA al final del hilo.
//   · COMPACTAR ES AÑADIR: una compactación es una entrada más («todo lo anterior a seq N queda cubierto por este
//     resumen»); el hilo completo sigue en disco y el agente puede consultarlo (herramienta conv_recall).
//   · RECONCILIACIÓN con lo que manda el panel: se añade solo lo nuevo (mensaje del usuario, resultados de herramientas
//     que se ejecutaron en su PC); si el usuario borró o editó mensajes en el panel, se abre una época nueva a partir de
//     lo que él ve (nunca se le contradice).
//   · UNA EJECUCIÓN POR CONVERSACIÓN (candado en proceso) y escrituras atómicas del estado.
//   · SESIONES EFÍMERAS (sin `conv_id` o llamadores que llevan su propio historial): mismo motor, nada en disco.
// Los datos de `data/agent/` no van a git (contienen conversaciones). Sin dependencias. Español.
// =====================================================================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const SESSION_BUILD = 204;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const baseDir = () => process.env.BYTGON_AGENT_DIR || path.join(ROOT(), 'data', 'agent');
const sessionsDir = () => path.join(baseDir(), 'sessions');
const prefixDir = () => path.join(baseDir(), 'prefix');
const SENT_CAP = 80;

export const sha256 = (s) => crypto.createHash('sha256').update(typeof s === 'string' ? s : JSON.stringify(s)).digest('hex');
const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
export function safeId(id) { return String(id || '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^\.+/, '_').slice(0, 96) || 'sin-id'; }

/* ───────────── disco: propietario correcto y escrituras atómicas ───────────── */
let _owner;
function owner() {
  if (_owner !== undefined) return _owner;
  _owner = null;
  try { if (typeof process.getuid === 'function' && process.getuid() === 0) { const st = fs.statSync(ROOT()); if (st.uid !== 0) _owner = { uid: st.uid, gid: st.gid }; } } catch {}
  return _owner;
}
function own(p) { const o = owner(); if (!o) return; try { fs.chownSync(p, o.uid, o.gid); } catch {} }
function ensureDir(dir) {
  if (fs.existsSync(dir)) return;
  const missing = []; let d = dir;
  while (d && !fs.existsSync(d)) { missing.unshift(d); const up = path.dirname(d); if (up === d) break; d = up; }
  fs.mkdirSync(dir, { recursive: true });
  for (const m of missing) own(m);
}
export function atomicWrite(abs, text) {
  ensureDir(path.dirname(abs));
  const tmp = abs + '.' + process.pid + '.' + crypto.randomBytes(3).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, abs); own(abs);
}
function readJson(abs) { try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return null; } }

/* ───────────── candado por conversación (una ejecución cada vez) ───────────── */
const running = new Map();   // id → { since, runId }
export function isBusy(id) { return running.has(safeId(id)); }
export function busyInfo(id) { return running.get(safeId(id)) || null; }
export function acquire(id, runId = '') { const k = safeId(id); if (running.has(k)) return false; running.set(k, { since: Date.now(), runId }); return true; }
export function release(id) { running.delete(safeId(id)); }

/* ───────────── buzón: mensajes del usuario que llegan MIENTRAS el agente trabaja ───────────── */
const inboxes = new Map();   // id → [{ text, ts, mid }]
export function enqueue(id, msg) { const k = safeId(id); const q = inboxes.get(k) || []; const mid = (msg && msg.mid) || ''; if (mid && q.some((x) => x.mid === mid)) return q.length;   /* un reintento del mismo mensaje no se entrega dos veces */
  q.push({ text: String(msg && msg.text || '').slice(0, 60000), ts: Date.now(), mid }); inboxes.set(k, q); return q.length; }
export function drainInbox(id) { const k = safeId(id); const q = inboxes.get(k) || []; inboxes.delete(k); return q; }

/* ───────────── texto de un mensaje (para comparar lo que manda el panel con el hilo) ───────────── */
export function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((p) => p && (p.type === 'text' || typeof p.text === 'string')).map((p) => p.text || '').join('\n');
  return content == null ? '' : String(content);
}
const normText = (s) => String(s || '').replace(/\s+/g, ' ').trim();
export const userKey = (content) => sha1(normText(textOf(content)).slice(0, 4000));

/* ───────────── prefijo congelado: piezas compartidas por huella ─────────────
   Las piezas grandes (núcleo del prompt, definiciones de herramientas, catálogo interno) son iguales para casi todas las
   conversaciones de una instalación: se guardan UNA vez en data/agent/prefix/<sha256>.json y cada conversación solo anota
   sus huellas y su pequeño contexto propio. */
export function storeBlob(value) {
  const body = JSON.stringify(value);
  const key = sha256(body);
  const abs = path.join(prefixDir(), key + '.json');
  if (!fs.existsSync(abs)) atomicWrite(abs, body);
  return key;
}
const blobCache = new Map();
export function loadBlob(key) {
  if (!key) return null;
  if (blobCache.has(key)) return blobCache.get(key);
  const v = readJson(path.join(prefixDir(), key + '.json'));
  if (v != null) { blobCache.set(key, v); if (blobCache.size > 24) blobCache.delete(blobCache.keys().next().value); }
  return v;
}

/* ───────────── estado inicial ───────────── */
function freshState(id) {
  const now = Date.now();
  return {
    v: 2, build: SESSION_BUILD, id, created: now, updated: now, epoch: 1, last_seq: 0,
    provider: '', model: '', family: '',
    prefix: null,                    // { key, system_sha, tools_sha, n_tools, n_loaded, deferral, mid_system }
    opts: {},                        // { effort, speed } con los que se escribió la caché de esta época
    thinking: { drop_block: false, strips: [] },   // strips: [[desdeSeq, hastaSeq]] — razonamiento que ya no se reenvía (decisión anotada)
    marker_seq: 0,                   // última entrada que llevó marca de caché
    sent: [],                        // peticiones enviadas: { call, last_seq, at } → cortes válidos para compactar
    manuals: [], loaded_tools: [],
    compactions: 0, compact_cover_seq: 0,
    totals: { calls: 0, failed: 0, fresh: 0, cache_write: 0, cache_read: 0, out: 0, cost: 0, cost_nocache: 0, runs: 0 },
    last: null,                      // { at, usage, model, cache_share }
    run: null,
  };
}

/* ───────────── la sesión ───────────── */
export class Session {
  constructor({ id, dir, ephemeral }) {
    this.id = id; this.dir = dir; this.ephemeral = !!ephemeral;
    this.entries = []; this.state = freshState(id); this._prefix = null; this._bytes = 0;
  }
  get transcriptPath() { return path.join(this.dir, 'transcript.jsonl'); }
  get statePath() { return path.join(this.dir, 'state.json'); }
  get resultsDir() { return path.join(this.dir, 'results'); }
  get mediaDir() { return path.join(this.dir, 'media'); }
  get subDir() { return path.join(this.dir, 'sub'); }

  _load() {
    const st = readJson(this.statePath);
    if (st && st.v === 2) this.state = { ...freshState(this.id), ...st, thinking: { drop_block: false, strips: [], ...(st.thinking || {}) }, totals: { ...freshState(this.id).totals, ...(st.totals || {}) } };
    let raw = '';
    try { raw = fs.readFileSync(this.transcriptPath, 'utf8'); } catch {}
    this._bytes = Buffer.byteLength(raw);
    const out = []; let bad = 0;
    for (const line of raw.split('\n')) { if (!line) continue; try { const e = JSON.parse(line); if (e && typeof e.seq === 'number') out.push(e); } catch { bad++; } }
    /* una línea a medio escribir (corte de luz) solo puede ser la última: se ignora; el resto del hilo es válido */
    this.entries = out;
    const maxSeq = out.length ? out[out.length - 1].seq : 0;
    if (this.state.last_seq < maxSeq) this.state.last_seq = maxSeq;
    this._badLines = bad;
    return this;
  }

  /** Añade una entrada al hilo (nunca modifica una existente). Devuelve la entrada con su `seq`. */
  append(entry) {
    const e = { seq: ++this.state.last_seq, ts: Date.now(), ...entry };
    this.entries.push(e);
    if (!this.ephemeral) {
      ensureDir(this.dir);
      const line = JSON.stringify(e) + '\n';
      const fresh = !fs.existsSync(this.transcriptPath);
      fs.appendFileSync(this.transcriptPath, line);
      if (fresh) own(this.transcriptPath);
      this._bytes += Buffer.byteLength(line);
    }
    return e;
  }
  save() {
    this.state.updated = Date.now();
    if (!this.ephemeral) { try { atomicWrite(this.statePath, JSON.stringify(this.state)); } catch {} }
  }

  /* ── prefijo ── */
  /**
   * Congela el prefijo de la conversación: system = [{text núcleo}, {text contexto propio}], tools = definiciones en el
   * formato del proveedor, catalog = catálogo interno (para buscar y para otros proveedores).
   */
  freezePrefix({ system, tools, catalog = null, meta = {} }) {
    const core = (system && system[0] && system[0].text) || ''; const ctx = (system && system[1] && system[1].text) || '';
    this._prefix = { system: [{ text: core }, ...(ctx ? [{ text: ctx }] : [])], tools: tools || [], catalog };
    const keys = this.ephemeral ? { core: '', tools: '', catalog: '' } : { core: storeBlob(core), tools: storeBlob(tools || []), catalog: catalog ? storeBlob(catalog) : '' };
    this.state.prefix = { ...keys, ctx, system_sha: sha256(core + '\u0001' + ctx).slice(0, 16), tools_sha: sha256(JSON.stringify(tools || [])).slice(0, 16), n_tools: (tools || []).length, at: Date.now(), ...meta };
    return this.state.prefix;
  }
  /** Vuelve a guardar herramientas y catálogo tras añadir una herramienta diferida (las piezas anteriores siguen en disco). */
  restorePrefixParts() {
    const p = this._prefix; if (!p || !this.state.prefix) return;
    this.state.prefix.tools_sha = sha256(JSON.stringify(p.tools || [])).slice(0, 16); this.state.prefix.n_tools = (p.tools || []).length;
    if (this.ephemeral) return;
    this.state.prefix.tools = storeBlob(p.tools || []); if (p.catalog) this.state.prefix.catalog = storeBlob(p.catalog);
  }
  prefix() {
    if (this._prefix) return this._prefix;
    const sp = this.state.prefix; if (!sp) return null;
    const core = loadBlob(sp.core); const tools = loadBlob(sp.tools);
    if (typeof core !== 'string' || !Array.isArray(tools)) return null;            // piezas borradas: el motor congela un prefijo nuevo
    this._prefix = { system: [{ text: core }, ...(sp.ctx ? [{ text: sp.ctx }] : [])], tools, catalog: sp.catalog ? loadBlob(sp.catalog) : null };
    return this._prefix;
  }

  /* ── vistas ── */
  /** Última compactación (o null). */
  lastCompaction() { for (let i = this.entries.length - 1; i >= 0; i--) if (this.entries[i].role === 'compaction') return this.entries[i]; return null; }
  /** Lo que ve el modelo: la última compactación (si la hay) + todo lo posterior al tramo que cubre. */
  view() {
    const c = this.lastCompaction();
    if (!c) return this.entries.slice();
    /* una frontera de época no lleva resumen: corta el hilo pero no se envía como mensaje */
    const out = c.kind === 'epoch' ? [] : [c];
    for (const e of this.entries) { if (e.seq > c.covers_seq && e.seq !== c.seq) out.push(e); }
    return out;
  }
  /** Llamadas a herramientas del asistente que aún no tienen resultado en el hilo. */
  pendingCalls() {
    const have = new Set(); const pend = [];
    for (const e of this.view()) if (e.role === 'tool' && e.tool_call_id) have.add(e.tool_call_id);
    for (const e of this.view()) if (e.role === 'assistant') for (const tc of (e.tool_calls || [])) if (tc && tc.id && !have.has(tc.id)) pend.push({ ...tc, seq: e.seq });
    return pend;
  }
  userEntries() { return this.view().filter((e) => e.role === 'user'); }
  lastEntry() { return this.entries.length ? this.entries[this.entries.length - 1] : null; }

  /** Época nueva: lo anterior deja de enviarse al modelo (sigue en disco) y el prefijo se congela de nuevo. */
  newEpoch(reason) {
    this.state.epoch += 1;
    const marker = this.append({ role: 'compaction', kind: 'epoch', covers_seq: this.state.last_seq, summary: '', reason: String(reason || '').slice(0, 200), epoch: this.state.epoch });
    this.state.compact_cover_seq = marker.covers_seq;
    this.state.prefix = null; this._prefix = null; this.state.opts = {}; this.state.marker_seq = 0; this.state.sent = [];
    this.state.thinking = { drop_block: false, strips: [] }; this.state.manuals = []; this.state.loaded_tools = [];
    return marker;
  }

  noteSent(call) {
    this.state.sent.push({ call, last_seq: this.state.last_seq, at: Date.now() });
    if (this.state.sent.length > SENT_CAP) this.state.sent.splice(0, this.state.sent.length - SENT_CAP);
  }
  bytes() { return this._bytes; }
}

/* ───────────── abrir ───────────── */
const live = new Map();   // sesiones persistentes abiertas (caché pequeña)
export function open(id, { ephemeral = false } = {}) {
  if (ephemeral || !id) {
    const dir = path.join(os.tmpdir(), 'bytgon-agent-' + crypto.randomBytes(6).toString('hex'));
    return new Session({ id: id ? safeId(id) : 'efimera-' + crypto.randomBytes(4).toString('hex'), dir, ephemeral: true });
  }
  const sid = safeId(id);
  const dir = path.join(sessionsDir(), sid);
  const cached = live.get(sid);
  if (cached) {
    let size = -1; try { size = fs.statSync(cached.transcriptPath).size; } catch { size = 0; }
    if (size === cached._bytes) return cached;          // nadie más escribió: sirve la copia en memoria
  }
  const s = new Session({ id: sid, dir, ephemeral: false })._load();
  live.set(sid, s); if (live.size > 10) live.delete(live.keys().next().value);
  return s;
}
export function exists(id) { try { return fs.existsSync(path.join(sessionsDir(), safeId(id), 'transcript.jsonl')); } catch { return false; } }
export function dispose(session) { if (session && session.ephemeral) { try { fs.rmSync(session.dir, { recursive: true, force: true }); } catch {} } }

/* ───────────── imágenes: los bytes se guardan una vez; el hilo lleva la referencia ───────────── */
/** data:image/…;base64,… → { type:'image_ref', path, mime, name, bytes } (o null si no es una imagen en base64 o la sesión es efímera). */
export function saveMedia(session, dataUrl, name = '') {
  if (!session || session.ephemeral) return null;
  const m = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/is.exec(String(dataUrl || '')); if (!m) return null;
  try {
    const buf = Buffer.from(m[2], 'base64'); if (!buf.length) return null;
    const ext = (m[1].split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'png';
    const file = path.join(session.mediaDir, sha256(buf.toString('base64')).slice(0, 24) + '.' + ext);
    if (!fs.existsSync(file)) { ensureDir(session.mediaDir); fs.writeFileSync(file, buf); own(file); }
    return { type: 'image_ref', path: file, mime: m[1].toLowerCase(), name: String(name || '').slice(0, 120), bytes: buf.length };
  } catch { return null; }
}

/* ───────────── importar historial del panel (con pérdida: es lo que el panel conserva) ───────────── */
/** Convierte los mensajes del panel en entradas del hilo, con las parejas llamada↔resultado completas. */
export function importMessages(messages, { capResult = 24000 } = {}) {
  const out = []; const src = Array.isArray(messages) ? messages : [];
  const resultIds = new Set(src.filter((m) => m && m.role === 'tool' && m.tool_call_id).map((m) => m.tool_call_id));
  const callIds = new Set();
  for (const m of src) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'user') { out.push({ role: 'user', content: m.content == null ? '' : m.content, imported: true }); continue; }
    if (m.role === 'assistant') {
      const tcs = (Array.isArray(m.tool_calls) ? m.tool_calls : []).map((tc) => { const f = tc && tc.function; let args = tc && (tc.args !== undefined ? tc.args : (f && f.arguments)); if (typeof args === 'string') { try { args = JSON.parse(args); } catch { args = { _raw: args.slice(0, 2000) }; } } return { id: tc && tc.id, name: (tc && (tc.name || (f && f.name))) || '', args: args && typeof args === 'object' ? args : {} }; }).filter((tc) => tc.id && tc.name);
      for (const tc of tcs) callIds.add(tc.id);
      const text = textOf(m.content);
      if (!text && !tcs.length) continue;
      out.push({ role: 'assistant', text, tool_calls: tcs, imported: true });
      /* llamadas sin resultado en lo que manda el panel: se cierran aquí, justo detrás de su turno */
      for (const tc of tcs) if (!resultIds.has(tc.id)) out.push({ role: 'tool', tool_call_id: tc.id, name: tc.name, content: JSON.stringify({ interrupted: true, note: 'No hay resultado guardado de esta llamada.' }), imported: true });
      continue;
    }
    if (m.role === 'tool') {
      if (!m.tool_call_id || !callIds.has(m.tool_call_id)) continue;          // resultado huérfano: fuera
      let c = typeof m.content === 'string' ? m.content : (() => { try { return JSON.stringify(m.content ?? m.result ?? {}); } catch { return String(m.content); } })();
      if (c.length > capResult) c = c.slice(0, Math.floor(capResult * 0.85)) + `\n… [resultado antiguo recortado: ${c.length - capResult} caracteres omitidos] …\n` + c.slice(-Math.floor(capResult * 0.1));
      out.push({ role: 'tool', tool_call_id: m.tool_call_id, name: m.name || 'tool', content: c, imported: true });
    }
  }
  /* los resultados deben ir detrás de su llamada y en el orden de las llamadas: reordenar por turno del asistente */
  const fixed = []; let i = 0;
  while (i < out.length) {
    const e = out[i];
    if (e.role !== 'assistant' || !e.tool_calls.length) { if (e.role !== 'tool') fixed.push(e); i++; continue; }
    fixed.push(e); const want = e.tool_calls.map((t) => t.id); const got = new Map();
    let j = i + 1; while (j < out.length && out[j].role === 'tool') { if (!got.has(out[j].tool_call_id)) got.set(out[j].tool_call_id, out[j]); j++; }
    /* también pueden venir más adelante (el panel los parchea): buscar en todo el resto */
    for (const id of want) if (!got.has(id)) { const late = out.slice(j).find((x) => x.role === 'tool' && x.tool_call_id === id); if (late) got.set(id, late); }
    for (const id of want) fixed.push(got.get(id) || { role: 'tool', tool_call_id: id, name: (e.tool_calls.find((t) => t.id === id) || {}).name || 'tool', content: JSON.stringify({ interrupted: true }), imported: true });
    i = j;
  }
  return fixed;
}

/**
 * Compara lo que manda el panel con el hilo del servidor y dice qué hay que AÑADIR.
 * Devuelve { mode, add[], reason }:
 *   · 'fresh'   → el hilo estaba vacío: se importa el historial del panel (si trae) y el mensaje nuevo;
 *   · 'append'  → el hilo ya conoce lo anterior: solo entra lo nuevo (mensaje del usuario y, si las hay, respuestas
 *                 a llamadas pendientes que se ejecutaron en el PC del usuario);
 *   · 'catchup' → el panel trae tramos que el servidor no vio (turnos hechos con el motor antiguo): se añaden;
 *   · 'rebase'  → el panel ya no muestra el último mensaje que conoce el servidor (lo borró o lo editó): época nueva
 *                 a partir de lo que ve el usuario.
 */
export function reconcile(session, clientMessages) {
  const msgs = (Array.isArray(clientMessages) ? clientMessages : []).filter((m) => m && typeof m === 'object' && ['user', 'assistant', 'tool'].includes(m.role));
  let lastUserIdx = -1; for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') { lastUserIdx = i; break; }
  const newUser = lastUserIdx >= 0 && lastUserIdx === msgs.length - 1 ? msgs[lastUserIdx] : null;
  const history = newUser ? msgs.slice(0, lastUserIdx) : msgs;
  const known = session.userEntries();
  const pend = session.pendingCalls();
  const add = [];
  const pushPending = () => {
    /* respuestas del panel a llamadas que quedaron pendientes (herramientas del PC del usuario) */
    for (const p of pend) {
      const r = msgs.find((m) => m.role === 'tool' && m.tool_call_id === p.id);
      if (r) add.push({ role: 'tool', tool_call_id: p.id, name: p.name, content: typeof r.content === 'string' ? r.content : JSON.stringify(r.content ?? {}), from_client: true });
      else add.push({ role: 'tool', tool_call_id: p.id, name: p.name, content: JSON.stringify({ interrupted: true, note: 'No se ejecutó (la ejecución anterior se cortó antes). Repite la llamada si sigue haciendo falta.' }), repaired: true });
    }
  };
  if (!session.view().some((e) => e.role !== 'compaction')) {
    for (const e of importMessages(history)) add.push(e);
    if (newUser) add.push({ role: 'user', content: newUser.content == null ? '' : newUser.content });
    return { mode: 'fresh', add, reason: history.length ? 'historial del panel importado' : 'conversación nueva' };
  }
  const histUsers = history.map((m, i) => ({ m, i })).filter((x) => x.m.role === 'user');
  const lastKnown = known.length ? known[known.length - 1] : null;
  const lastKnownKey = lastKnown ? userKey(lastKnown.content) : '';
  if (!histUsers.length) {
    /* el panel no trae historial (dispositivo nuevo, caché borrada): el hilo del servidor manda y solo entra lo nuevo */
    pushPending();
    if (newUser) add.push({ role: 'user', content: newUser.content == null ? '' : newUser.content });
    return { mode: 'append', add, reason: 'el panel no trae historial' };
  }
  const lastHist = histUsers[histUsers.length - 1];
  if (!lastKnown || userKey(lastHist.m.content) === lastKnownKey) {
    pushPending();
    if (newUser) add.push({ role: 'user', content: newUser.content == null ? '' : newUser.content });
    return { mode: 'append', add, reason: 'continuación' };
  }
  /* ¿el último mensaje que conoce el servidor aparece antes en lo que manda el panel? → el panel va por delante */
  let at = -1; for (let k = histUsers.length - 1; k >= 0; k--) if (userKey(histUsers[k].m.content) === lastKnownKey) { at = histUsers[k].i; break; }
  if (at >= 0) {
    pushPending();
    /* tras ese mensaje: saltar la respuesta que el servidor ya tiene y añadir desde el siguiente mensaje del usuario */
    let from = -1; for (let i = at + 1; i < history.length; i++) if (history[i].role === 'user') { from = i; break; }
    if (from >= 0) for (const e of importMessages(history.slice(from))) add.push(e);
    if (newUser) add.push({ role: 'user', content: newUser.content == null ? '' : newUser.content });
    return { mode: 'catchup', add, reason: 'el panel traía turnos que el servidor no había visto' };
  }
  for (const e of importMessages(history)) add.push(e);
  if (newUser) add.push({ role: 'user', content: newUser.content == null ? '' : newUser.content });
  return { mode: 'rebase', add, reason: 'el panel ya no muestra el último mensaje conocido (borrado o editado)' };
}

/* ───────────── inventario y limpieza (la limpieza solo se ejecuta si alguien la pide) ───────────── */
function dirSize(dir) { let n = 0; try { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) n += dirSize(p); else { try { n += fs.statSync(p).size; } catch {} } } } catch {} return n; }
export function inventory() {
  const out = { sessions: 0, bytes: 0, prefix_bytes: dirSize(prefixDir()), list: [] };
  let names = []; try { names = fs.readdirSync(sessionsDir()); } catch {}
  for (const name of names) {
    const dir = path.join(sessionsDir(), name); let st = null; try { st = fs.statSync(path.join(dir, 'state.json')); } catch {}
    const bytes = dirSize(dir); out.sessions++; out.bytes += bytes;
    out.list.push({ id: name, bytes, updated: st ? st.mtimeMs : 0 });
  }
  out.list.sort((a, b) => b.updated - a.updated);
  return out;
}
/** Borra resultados grandes de sesiones sin uso desde hace `resultsDays` y sesiones enteras sin uso desde `sessionDays`. */
export function gc({ resultsDays = 14, sessionDays = 60, dry = true } = {}) {
  const now = Date.now(); const done = { results_freed: 0, sessions_removed: 0, bytes_freed: 0, dry };
  for (const it of inventory().list) {
    const dir = path.join(sessionsDir(), it.id); const idle = (now - it.updated) / 86400000;
    if (isBusy(it.id)) continue;
    if (idle > sessionDays) { done.sessions_removed++; done.bytes_freed += it.bytes; if (!dry) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} live.delete(it.id); } continue; }
    if (idle > resultsDays) { for (const sub of ['results', 'media', 'sub']) { const b = dirSize(path.join(dir, sub)); if (b) { done.results_freed++; done.bytes_freed += b; if (!dry) { try { fs.rmSync(path.join(dir, sub), { recursive: true, force: true }); } catch {} } } } }
  }
  return done;
}

export default { SESSION_BUILD, baseDir, sha256, safeId, atomicWrite, isBusy, busyInfo, acquire, release, enqueue, drainInbox, textOf, userKey, storeBlob, loadBlob, Session, open, exists, dispose, saveMedia, importMessages, reconcile, inventory, gc };
