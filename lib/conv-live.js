// lib/conv-live.js — v170 «Conversaciones IMPERDIBLES 2» · concentrador en vivo
// =====================================================================
// Todo lo que pasa en un turno del agente (pensando, herramientas, texto,
// avisos, pausa, fin) se PUBLICA aquí además de en la respuesta SSE del
// navegador que lo pidió. Cualquier otro dispositivo se SUSCRIBE a la
// conversación y lo ve al instante; el registro de actividad queda escrito
// en disco (history/live/<id>.jsonl) aunque se cierren todas las pestañas.
//
//   · startJob()   → el turno se registra como «trabajo» de la conversación.
//   · publish()    → evento → búfer (últimos 600) + suscriptores + disco.
//   · subscribe()  → SSE con repetición desde `since` (recarga sin perder nada).
//   · command()    → pausar/detener desde CUALQUIER dispositivo (el turno
//                    comprueba shouldStop() entre pasos y aborta el LLM).
//   · clientGone() → si el navegador que lanzó el turno se cierra, el turno
//                    SIGUE (por defecto) o se pausa (ajuste «pausar si cierro
//                    todas las pestañas»), y el resultado final se persiste en
//                    el servidor (persistTurn) para que nada se pierda.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import store from './conv-store.js';

const BUF_CAP = 600;
const DELTA_FLUSH_MS = 1500;
const DELTA_FLUSH_CHARS = 320;
const GRACE_NO_DEVICES_MS = 8000;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const SETTINGS_REL = 'memory/settings/live.json';

const convs = new Map(); // id -> ConvState

function conv(id) {
  const sid = store.safeId(id);
  let c = convs.get(sid);
  if (!c) { c = { id: sid, seq: 0, buf: [], subs: new Set(), jobs: new Map(), presence: new Map(), delta: null }; convs.set(sid, c); }
  return c;
}

/* ---------------- ajustes ---------------- */
let _settings = null;
export function settings() {
  if (_settings) return _settings;
  try { _settings = JSON.parse(fs.readFileSync(path.join(ROOT(), SETTINGS_REL), 'utf8')); } catch { _settings = {}; }
  if (typeof _settings.pause_when_no_devices !== 'boolean') _settings.pause_when_no_devices = false;
  return _settings;
}
export function setSettings(patch) {
  const s = { ...settings(), ...(patch || {}) };
  s.pause_when_no_devices = !!s.pause_when_no_devices;
  _settings = s;
  try { store.atomicWrite(path.join(ROOT(), SETTINGS_REL), JSON.stringify(s, null, 2)); } catch {}
  return s;
}

/* ---------------- publicación ---------------- */
function writeSse(res, ev, data) {
  try { res.write(`event: ${ev}\n`); res.write(`data: ${JSON.stringify(data)}\n\n`); return true; }
  catch { return false; }
}
function slimForLog(ev, data) {
  // el disco guarda lo que hace falta para reconstruir el registro (sin base64/gigantes)
  if (ev === 'tool_end') {
    const r = data?.result;
    let rs = '';
    try { rs = r == null ? '' : (typeof r === 'string' ? r : JSON.stringify(r)); } catch { rs = '[resultado]'; }
    if (rs.length > 2000) rs = rs.slice(0, 2000) + '…';
    return { name: data?.name, toolCallId: data?.toolCallId, ok: data?.ok !== false, args: safeArgs(data?.args), result_preview: rs, error: r && r.error ? String(r.error).slice(0, 300) : undefined, ...(data?.ms ? { ms: data.ms } : {}), ...(data?.convo_chars ? { convo_chars: data.convo_chars } : {}) };
  }
  if (ev === 'tool_start') return { name: data?.name, toolCallId: data?.toolCallId || data?.id, args: safeArgs(data?.args), estimated_long: !!data?.estimated_long };
  if (ev === 'context') { /* v184: lo que ve el agente, con textos recortados */ const o = { ...(data || {}) }; for (const k of ['memory', 'missions', 'lessons', 'ledger']) if (o[k] && typeof o[k] === 'object' && typeof o[k].text === 'string') o[k] = { ...o[k], text: o[k].text.slice(0, 3000) }; return o; }
  if (ev === 'notice') return { text: data?.text, ...(data?.detail ? { detail: String(data.detail).slice(0, 3000) } : {}) };
  if (ev === 'assistant') return { text: String(data?.text || '').slice(0, 6000), toolCalls: (data?.toolCalls || []).map(t => ({ id: t.id, name: t.name })) };
  if (ev === 'done') return { ok: data?.ok, stopped: !!data?.stopped, finalText: String(data?.finalText || '').slice(0, 6000), steps: Array.isArray(data?.steps) ? data.steps.length : undefined, stopped_reason: data?.stopped_reason };
  return data;
}
function safeArgs(a) {
  try { const s = JSON.stringify(a ?? {}); return s.length > 1200 ? JSON.parse(s.slice(0, 1200) + '"…"') : a; } catch { return {}; }
}
function persistEvent(c, e) {
  store.liveAppend(c.id, [e]).catch(() => {});
}
export function publish(id, ev, data, { persist = true, job = null } = {}) {
  const c = conv(id);
  flushDelta(c);
  const e = { seq: ++c.seq, ts: Date.now(), ev, data, job: job || undefined };
  c.buf.push(e); if (c.buf.length > BUF_CAP) c.buf.splice(0, c.buf.length - BUF_CAP);
  for (const res of c.subs) { if (!writeSse(res, ev, { seq: e.seq, ts: e.ts, job: e.job, ...(data || {}) })) c.subs.delete(res); }
  if (persist) persistEvent(c, { ...e, data: slimForLog(ev, data) });
  return e.seq;
}
/* deltas del LLM: se reenvían en vivo a los suscriptores y se coalescen en disco */
export function delta(id, chunk, { job = null } = {}) {
  const c = conv(id);
  if (!chunk) return;
  for (const res of c.subs) { if (!writeSse(res, 'assistant_delta', { text: chunk, job: job || undefined })) c.subs.delete(res); }
  if (!c.delta) c.delta = { text: '', at: Date.now(), job, timer: null };
  c.delta.text += chunk; c.delta.job = job || c.delta.job;
  if (c.delta.text.length >= DELTA_FLUSH_CHARS || Date.now() - c.delta.at > DELTA_FLUSH_MS) flushDelta(c);
  else if (!c.delta.timer) { c.delta.timer = setTimeout(() => flushDelta(c), DELTA_FLUSH_MS); if (typeof c.delta.timer.unref === 'function') c.delta.timer.unref(); }
}
function flushDelta(c) {
  const d = c.delta; if (!d || !d.text) { if (d && d.timer) { clearTimeout(d.timer); } c.delta = null; return; }
  if (d.timer) clearTimeout(d.timer);
  c.delta = null;
  const e = { seq: ++c.seq, ts: Date.now(), ev: 'assistant_text', data: { text: d.text.slice(-4000), partial: true }, job: d.job || undefined };
  c.buf.push(e); if (c.buf.length > BUF_CAP) c.buf.splice(0, c.buf.length - BUF_CAP);
  persistEvent(c, e);
}

/* ---------------- suscripción SSE ---------------- */
export function subscribe(id, res, { since = 0, device = '', name = '' } = {}) {
  const c = conv(id);
  const first = c.buf.length ? c.buf[0].seq : c.seq + 1;
  if (since > 0 && since < first - 1) writeSse(res, 'resync', { reason: 'buffer', last_seq: c.seq });
  for (const e of c.buf) if (e.seq > since) writeSse(res, e.ev, { seq: e.seq, ts: e.ts, job: e.job, ...(e.data || {}) });
  c.subs.add(res);
  if (device) presence(id, { device, name, seen: Date.now(), watching: true });
  writeSse(res, 'hello', { last_seq: c.seq, jobs: jobsOf(c), presence: presenceOf(c), settings: settings() });
  const off = () => { c.subs.delete(res); if (device) { const p = c.presence.get(device); if (p) { p.watching = false; p.seen = Date.now(); } broadcastPresence(c); } };
  res.on('close', off);
  return off;
}
export function presence(id, { device, name, seen, watching = true, typing = false }) {
  const c = conv(id);
  if (!device) return;
  c.presence.set(String(device).slice(0, 48), { device: String(device).slice(0, 48), name: String(name || '').slice(0, 60), seen: seen || Date.now(), watching, typing: !!typing });
  broadcastPresence(c);
}
function presenceOf(c) {
  const now = Date.now(); const out = [];
  for (const [k, p] of c.presence) { if (now - p.seen > 90_000 && !p.watching) { c.presence.delete(k); continue; } out.push(p); }
  return out;
}
function broadcastPresence(c) {
  const list = presenceOf(c);
  for (const res of c.subs) { if (!writeSse(res, 'presence', { list })) c.subs.delete(res); }
}

/* ---------------- trabajos (turnos) ---------------- */
function jobsOf(c) { return [...c.jobs.values()].filter(j => j.state === 'running').map(j => ({ id: j.id, device: j.device, deviceName: j.deviceName, startedAt: j.startedAt, userText: j.userText, state: j.state, lastEvent: j.lastEvent })); }
export function startJob({ convId, jobId, device = '', deviceName = '', userText = '', userMsg = null, turnId = 0 } = {}) {
  const c = conv(convId);
  const id = jobId || ('t' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'));
  const job = {
    id, convId: c.id, device, deviceName, userText: String(userText || '').slice(0, 300), startedAt: Date.now(), state: 'running',
    cmd: null, cmdBy: '', lastEvent: '', clientGone: false, graceTimer: null, onStop: null, turnId,
    shouldStop() { return this.cmd === 'pause' || this.cmd === 'stop'; },
  };
  c.jobs.set(id, job);
  // el mensaje del usuario queda persistido YA (aunque el navegador muera al segundo)
  if (userMsg && userMsg.content) store.append(c.id, [userMsg], { meta: { last_turn: id } }).catch(() => {});
  publish(c.id, 'turn_start', { userText: job.userText, device, deviceName, turnId }, { job: id });
  return job;
}
export function command(convId, jobId, cmd, by = '') {
  const c = conv(convId);
  const job = jobId ? c.jobs.get(jobId) : [...c.jobs.values()].filter(j => j.state === 'running').sort((x, y) => y.startedAt - x.startedAt)[0];   // v170.1 — el más reciente
  if (!job || job.state !== 'running') return { ok: false, error: 'no hay ningún turno en curso' };
  if (!['pause', 'stop'].includes(cmd)) return { ok: false, error: 'orden desconocida' };
  job.cmd = cmd; job.cmdBy = by;
  publish(c.id, 'command', { cmd, by, jobId: job.id }, { job: job.id });
  try { job.onStop && job.onStop(cmd); } catch {}
  return { ok: true, jobId: job.id };
}
/** El navegador que lanzó el turno se ha ido: seguir (por defecto) o pausar según ajustes. */
export function clientGone(job) {
  if (!job || job.state !== 'running') return;
  job.clientGone = true;
  if (!settings().pause_when_no_devices) return;
  const c = conv(job.convId);
  job.graceTimer = setTimeout(() => {
    job.graceTimer = null;
    if (job.state !== 'running') return;
    if (c.subs.size > 0) return;                    // otro dispositivo sigue mirando → continúa
    job.cmd = 'pause'; job.cmdBy = 'sin-dispositivos';
    publish(c.id, 'command', { cmd: 'pause', by: 'sin-dispositivos', jobId: job.id }, { job: job.id });
    try { job.onStop && job.onStop('pause'); } catch {}
  }, GRACE_NO_DEVICES_MS);
  if (typeof job.graceTimer.unref === 'function') job.graceTimer.unref();
}
export function jobStatus(convId) { const c = conv(convId); return { jobs: jobsOf(c), presence: presenceOf(c), last_seq: c.seq, watching: c.subs.size, settings: settings() }; }

/* ---------------- persistencia del turno en el servidor ----------------
 * Misma materialización que admin.html (materializeTurnSteps): cada paso →
 * mensaje; los mids son DETERMINISTAS (turno + índice) para que, cuando el
 * navegador suba su propia copia, el servidor la reconozca y no duplique. */
export function materialize({ turnUid, turnId = 0, steps = [], finalText = '', stopped = false, error = '', withFinal = true }) {
  const out = []; let k = 0; const now = Date.now();
  const mid = () => turnUid + '.' + (k++);
  let lastAssistantText = '';
  for (const s of (steps || [])) {
    if (!s) continue;
    if (s.type === 'provider_error' || s.type === 'notice') out.push({ mid: mid(), role: 'tool', name: s.type, args: {}, result: s, turn_id: turnId, ts: now });
    else if (s.type === 'assistant') { if (s.text || (s.toolCalls && s.toolCalls.length)) { out.push({ mid: mid(), role: 'assistant', content: s.text || '', tool_calls: s.toolCalls, turn_id: turnId, ts: now }); if (s.text) lastAssistantText = s.text; } }
    else if (s.type === 'tool_result') {
      const r = s.result && typeof s.result === 'object' ? { ...s.result } : s.result;
      if (r && typeof r === 'object') { if (r.data_url && String(r.data_url).length > 1000) delete r.data_url; if (r.base64 && String(r.base64).length > 1000) delete r.base64; }
      out.push({ mid: mid(), role: 'tool', name: s.name, tool_call_id: s.toolCallId || s.tool_call_id || '', args: s.args, result: r, turn_id: turnId, ts: now });
    }
  }
  // huérfanas del turno → resultados {interrupted:true} (idéntico al cliente)
  const seen = new Set(out.filter(m => m.role === 'tool' && m.tool_call_id).map(m => m.tool_call_id));
  for (let i = out.length - 1; i >= 0; i--) {
    const m = out[i];
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) for (const tc of m.tool_calls) {
      if (tc && tc.id && !seen.has(tc.id)) { seen.add(tc.id); out.push({ mid: mid(), role: 'tool', name: tc.name || 'tool', tool_call_id: tc.id, args: tc.args || {}, result: { interrupted: true, note: 'La respuesta se interrumpió antes de ejecutar esta herramienta. Reintenta la llamada al continuar si sigue pendiente.' }, turn_id: turnId, ts: now }); }
    }
  }
  const finalT = String(finalText || '');
  if (finalT && withFinal && (!lastAssistantText || error)) out.push({ mid: mid(), role: 'assistant', content: finalT, turn_id: turnId, ts: now + 1, ...(stopped ? { stopped: true } : {}), ...(error ? { error } : {}) });
  return out;
}
export async function finishJob(job, payload = {}, { steps = [] } = {}) {
  if (!job) return null;
  const c = conv(job.convId);
  if (job.graceTimer) { clearTimeout(job.graceTimer); job.graceTimer = null; }
  job.state = payload.stopped ? 'paused' : (payload.ok === false ? 'error' : 'done');
  let persisted = null;
  try {
    /* El navegador que lanzó el turno materializa por su cuenta los mensajes de pausa/error (con su
       propio texto de diagnóstico). Para no duplicar: el servidor guarda SIEMPRE los pasos (mids
       deterministas) y el texto final solo en turnos completados con éxito, o cuando ese navegador
       ya no está (clientGone) — entonces el servidor es el único que puede dejar constancia. */
    const okTurn = payload.ok !== false && !payload.stopped;
    const withFinal = okTurn || job.clientGone;
    const finalText = okTurn ? payload.finalText : (job.clientGone ? (payload.stopped ? '⏸ Turno pausado' + (job.cmdBy ? ' desde ' + job.cmdBy : '') + '. Los pasos ejecutados quedaron guardados; di «continúa» para retomar.' : String(payload.finalText || 'Error del proveedor')) : '');
    const msgs = materialize({ turnUid: job.id, turnId: job.turnId, steps, finalText, withFinal, stopped: !!payload.stopped, error: payload.ok === false && !payload.stopped ? String(payload.finalText || '').slice(0, 300) : '' });
    if (msgs.length) { const r = await store.append(c.id, msgs, { meta: { last_turn: job.id, last_turn_state: job.state } }); persisted = { count: r.count, last_seq: r.last_seq, hash: r.hash, added: r.added, updated: r.updated }; }
  } catch (e) { persisted = { error: String(e?.message || e).slice(0, 200) }; }
  publish(c.id, 'done', { ok: payload.ok !== false, stopped: !!payload.stopped, finalText: payload.finalText, steps: Array.isArray(steps) ? steps.length : 0, stopped_reason: payload.stopped_reason, persisted, state: job.state }, { job: job.id });
  setTimeout(() => { try { c.jobs.delete(job.id); } catch {} }, 60_000).unref?.();
  return persisted;
}

export default { settings, setSettings, publish, delta, subscribe, presence, startJob, command, clientGone, jobStatus, materialize, finishJob };
