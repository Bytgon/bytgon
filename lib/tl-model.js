// lib/tl-model.js — 🐲 Bytgon · Task Lab 2 (v202) · MODELO DE DATOS
// =====================================================================
// Tres conceptos que antes iban mezclados en un solo contador (`run_count`):
//   · TAREA        qué hay que hacer y con qué horario (la definición);
//   · OCURRENCIA   una cita concreta de esa tarea («la del jueves 12 a las 08:00»), con id estable;
//   · INTENTO      cada vez que se intenta cumplir una ocurrencia (una ejecución, con su diario).
// Un intento fallido NO consume la ocurrencia: se reintenta, se bloquea a la espera de algo (saldo, key…) o queda
// incompleta con el progreso guardado. Solo un éxito (o un fallo definitivo, o tu decisión) la cierra.
//
// Las tareas NO guardan API keys: solo `ai: { provider, model }`. La key se resuelve del .env al ejecutar.
// Este módulo es puro (sin disco ni red): valida, normaliza, migra el formato antiguo y calcula estados y textos.
// =====================================================================
import crypto from 'node:crypto';
import S from '../assets/tasklab/tl-schedule.js';
import AIP from './ai-providers.js';

export const TL_MODEL_BUILD = '202.0';
export const KINDS = ['agent', 'social', 'reminder', 'check'];
export const NETWORKS = ['youtube', 'facebook', 'instagram', 'tiktok', 'threads', 'linkedin', 'x', 'telegram', 'discord', 'bluesky', 'mastodon'];   /* v211: las mismas que lib/rs-networks.js */
export const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max'];
export const EXPECT_TYPES = ['none', 'artifact_url', 'url', 'file', 'text'];
/* estados que ve la persona (uno por tarea) */
export const STATES = ['scheduled', 'queued', 'running', 'retrying', 'waiting', 'blocked', 'incomplete', 'paused', 'completed', 'failed', 'cancelled', 'expired'];
export const STATE_LABEL = { scheduled: 'Programada', queued: 'En cola', running: 'Ejecutándose', retrying: 'Reintentando', waiting: 'Esperando aprobación', blocked: 'Bloqueada', incomplete: 'Incompleta', paused: 'Pausada', completed: 'Completada', failed: 'Fallida', cancelled: 'Cancelada', expired: 'Caducada' };
export const ATTENTION = new Set(['blocked', 'incomplete', 'failed', 'waiting']);
/* estados de un intento */
export const RUN_STATES = ['queued', 'running', 'completed', 'incomplete', 'blocked', 'failed', 'cancelled', 'interrupted', 'skipped'];
export const RUN_LABEL = { queued: 'En cola', running: 'En curso', completed: 'Completada', incomplete: 'Incompleta', blocked: 'Bloqueada', failed: 'Fallida', cancelled: 'Cancelada', interrupted: 'Interrumpida', skipped: 'Omitida' };

/* catálogo de errores: qué significa cada código, qué hacer y si merece reintento automático */
export const ERRORS = {
  timeout: { t: 'El proveedor tardó demasiado en responder', retry: true, hint: 'Se reintenta solo. Si se repite, prueba otro modelo o proveedor.' },
  stalled: { t: 'La ejecución se quedó sin dar señales de vida', retry: true, hint: 'Se reintenta solo desde el último punto guardado.' },
  connection_lost: { t: 'Se cortó la conexión con el agente a mitad de trabajo', retry: true, hint: 'Se reintenta solo desde el último punto guardado.' },
  network: { t: 'Fallo de red o del servidor del proveedor', retry: true, hint: 'Se reintenta solo con espera creciente.' },
  upstream: { t: 'El proveedor devolvió un error temporal', retry: true, hint: 'Se reintenta solo con espera creciente.' },
  rate_limit: { t: 'El proveedor pide ir más despacio (límite de peticiones)', retry: true, slow: true, hint: 'Se reintenta solo más tarde.' },
  balance: { t: 'Saldo insuficiente en el proveedor', block: true, hint: 'Recarga saldo (o elige otro proveedor) y pulsa Reintentar. No se reintenta sola para no insistir en vano.' },
  credential_missing: { t: 'Falta la key del proveedor en el servidor', block: true, hint: 'Añade la key en el panel → Proveedor de IA. La tarea se reanuda sola al detectarla.' },
  credential_rejected: { t: 'El proveedor rechazó la key', block: true, hint: 'Revisa o cambia la key en el panel → Proveedor de IA y pulsa Reintentar.' },
  no_provider: { t: 'No hay ningún proveedor de IA configurado', block: true, hint: 'Añade una key en el panel → Proveedor de IA (la más sencilla: Bytgon API Router).' },
  provider_unknown: { t: 'El proveedor de esta tarea no existe', block: true, hint: 'Edita la tarea y elige un proveedor de la lista.' },
  model_missing: { t: 'La tarea no tiene modelo y no se pudo deducir uno', block: true, hint: 'Edita la tarea y elige un modelo.' },
  model_unavailable: { t: 'El modelo elegido ya no está disponible en el proveedor', block: true, hint: 'Edita la tarea y elige otro modelo (o activa «usar el modelo por defecto si el mío falla»).' },
  budget_exceeded: { t: 'Se alcanzó el presupuesto máximo de la ejecución', block: true, hint: 'Sube el presupuesto de la tarea o pulsa Continuar para darle otra tanda.' },
  needs_user: { t: 'El agente necesita algo de ti para seguir', block: true, hint: 'Lee su mensaje, dale lo que pide en la instrucción y pulsa Continuar.' },
  approval: { t: 'Esperando tu aprobación', block: true, hint: 'Aprueba o rechaza la ejecución.' },
  time_exceeded: { t: 'Se acabó el tiempo máximo de la ejecución', incomplete: true, hint: 'El progreso está guardado: pulsa Continuar para seguir donde lo dejó.' },
  steps_exhausted: { t: 'El agente agotó sus pasos sin terminar', incomplete: true, hint: 'El progreso está guardado: pulsa Continuar.' },
  incomplete: { t: 'El agente dio el trabajo por incompleto', incomplete: true, hint: 'Lee el resumen y pulsa Continuar.' },
  verification_failed: { t: 'El resultado no superó la comprobación', incomplete: true, hint: 'Se reintenta solo para completar lo que falta.' },
  context_overflow: { t: 'El trabajo no cabe en la ventana de contexto del modelo', hint: 'Divide la tarea en pasos (flujo) o elige un modelo con más contexto.' },
  agent_failed: { t: 'El agente dio el trabajo por fallido', hint: 'Lee su resumen: suele indicar qué falta.' },
  check_failed: { t: 'La comprobación no obtuvo la respuesta esperada', retry: true, hint: 'Se reintenta solo.' },
  publish_failed: { t: 'Alguna red social rechazó la publicación', retry: true, hint: 'Se reintenta solo, y solo en las redes que fallaron.' },
  internal_auth: { t: 'El planificador no pudo autenticarse contra el agente', block: true, hint: 'Falta CRON_SECRET en el .env del servidor o no coincide. Abre Salud → Probar el sistema.' },
  interrupted: { t: 'El servidor se reinició durante la ejecución', retry: true, hint: 'Se retoma sola desde el último punto guardado.' },
  superseded: { t: 'Llegó la siguiente cita antes de resolver esta', hint: 'Se cerró para dejar paso a la nueva.' },
  cancelled: { t: 'Cancelada por ti', hint: '' },
  expired: { t: 'Se pasó su hora', hint: 'Reprográmala si aún te interesa.' },
  internal: { t: 'Error interno del Task Lab', retry: true, hint: 'Se reintenta solo. Si se repite, abre Salud → Probar el sistema.' },
};
export const errInfo = (code) => ERRORS[code] || { t: 'Error', retry: false, hint: '' };
export function mkError(code, message = '', extra = {}) { const i = errInfo(code); return { code, message: String(message || i.t).slice(0, 1200), retryable: !!i.retry, ...(i.block ? { blocks: true } : {}), ...extra }; }

const str = (v, max) => String(v == null ? '' : v).slice(0, max);
const int = (v, lo, hi, def) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def; };
const bool = (v, def = false) => (v === true || v === false ? v : def);
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
export const taskId = () => 'task_' + crypto.randomBytes(6).toString('hex').slice(0, 10);
export const runId = () => 'run_' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');

/* ───────────────────────── normalización de las piezas ───────────────────────── */
function normSocial(sp, errors) {
  if (!isObj(sp) || !sp.enabled) return null;
  const networks = [...new Set((Array.isArray(sp.networks) ? sp.networks : []).map((n) => String(n).toLowerCase()).filter((n) => NETWORKS.includes(n)))];
  if (!networks.length) errors.push('Marca al menos una red social');
  const media_type = ['video', 'reel', 'image', 'text'].includes(String(sp.media_type || '').toLowerCase()) ? String(sp.media_type).toLowerCase() : 'video';
  const media_url = str(sp.media_url, 2000).trim() || null;
  if (media_type !== 'text' && !media_url) errors.push('Falta la URL del vídeo o de la imagen');
  if (media_url && !/^(https?:\/\/|\/api\/asset\?path=|assets\/|music\/|images\/|videos\/|\.bytgon-video\/)/i.test(media_url)) errors.push('El medio tiene que ser una dirección http(s) o un archivo del proyecto (assets/…)');   /* v211: también archivos del proyecto */
  return { enabled: true, networks, media_type, media_url, title: str(sp.title, 300).trim() || null, caption: str(sp.caption, 5000).trim() || null, privacy: ['public', 'unlisted', 'private', 'SELF_ONLY'].includes(sp.privacy) ? sp.privacy : 'public' };
}
function normCheck(c, errors) {
  if (!isObj(c)) { errors.push('Falta la URL que hay que comprobar'); return null; }
  const url = str(c.url, 2000).trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) errors.push('La URL a comprobar tiene que empezar por http:// o https://');
  const st = String(c.expect_status == null ? '2xx' : c.expect_status).toLowerCase();
  return { url, method: String(c.method || 'GET').toUpperCase() === 'HEAD' ? 'HEAD' : 'GET', expect_status: /^[1-5]xx$/.test(st) ? st : String(int(st, 100, 599, 200)), contains: str(c.contains, 300) || null, timeout_s: int(c.timeout_s, 1, 60, 20) };
}
function normExpect(e, errors) {
  if (!isObj(e) || !EXPECT_TYPES.includes(e.type) || e.type === 'none') return { type: 'none' };
  const o = { type: e.type };
  if (e.type === 'url') { o.url = str(e.url, 2000).trim(); if (!/^https?:\/\//i.test(o.url)) errors.push('Comprobación del resultado: falta una URL válida'); }
  if (e.type === 'url' || e.type === 'artifact_url') o.contains = str(e.contains, 300) || null;
  if (e.type === 'file') { o.path = str(e.path, 600).trim().replace(/^\/+/, ''); if (!o.path || /(^|\/)\.\.(\/|$)/.test(o.path)) errors.push('Comprobación del resultado: ruta de archivo no válida'); }
  if (e.type === 'text') { o.text = str(e.text, 300); if (!o.text.trim()) errors.push('Comprobación del resultado: falta el texto esperado'); }
  return o;
}
function normChain(chain, errors) {
  if (!Array.isArray(chain)) return [];
  const out = [];
  for (const s of chain.slice(0, 12)) {
    if (!isObj(s)) continue; const prompt = str(s.prompt, 60000).trim(); if (!prompt) continue;
    out.push({ name: str(s.name, 120).trim() || null, prompt, delay_seconds: int(s.delay_seconds, 0, 30 * 86400, 0), approval: bool(s.approval) });
  }
  if (chain.length > 12) errors.push('Un flujo admite como máximo 12 pasos');
  return out;
}
function normAI(ai, legacy = {}) {
  const src = isObj(ai) ? ai : {};
  const rawP = src.provider != null ? src.provider : legacy.provider;
  const provider = AIP.isRetired(rawP) ? '' : (AIP.canonical(rawP) || '');
  let model = str(src.model != null ? src.model : legacy.model, 400).trim();
  if (AIP.isRetired(rawP)) model = '';
  return { provider, model, effort: EFFORTS.includes(src.effort) ? src.effort : '', fallback: bool(src.fallback, false) };
}
function normNotify(n) { if (!isObj(n)) return null; const o = {}; for (const k of ['success', 'failure', 'blocked', 'incomplete', 'start']) if (n[k] === true || n[k] === false) o[k] = n[k]; return Object.keys(o).length ? o : null; }
function normTags(t) { return [...new Set((Array.isArray(t) ? t : String(t || '').split(',')).map((x) => String(x).trim().replace(/^#/, '').slice(0, 30)).filter(Boolean))].slice(0, 12); }

/**
 * Crea una tarea v2 a partir de lo que envía una persona, el agente o un panel antiguo.
 * ctx: { by, now, tz (zona por defecto), defaults (ajustes.defaults), source }
 * Devuelve { ok, task, errors[], warnings[] }.
 */
export function createTask(input, ctx = {}) {
  const now = ctx.now != null ? +ctx.now : Date.now(); const errors = [], warnings = [];
  const inp = isObj(input) ? input : {}; const D = ctx.defaults || {};
  const social = normSocial(inp.social_publish, errors);
  let kind = KINDS.includes(inp.kind) ? inp.kind : (social ? 'social' : 'agent');
  if (kind === 'social' && !social) { errors.push('Falta qué publicar y en qué redes'); }
  const prompt = str(inp.prompt, 60000).trim();
  const name = str(inp.name, 200).trim() || prompt.split('\n')[0].slice(0, 80) || (kind === 'check' ? 'Comprobación' : kind === 'reminder' ? 'Recordatorio' : '');
  if (!name) errors.push('Ponle un nombre');
  if (kind === 'agent' && !prompt) errors.push('Escribe la instrucción para el agente');
  const tz = S.isValidTz(inp.schedule && inp.schedule.tz) ? inp.schedule.tz : (S.isValidTz(inp.timezone) ? inp.timezone : (S.isValidTz(ctx.tz) ? ctx.tz : 'UTC'));
  const v = S.validateSchedule({ ...(isObj(inp.schedule) ? inp.schedule : {}) }, { now, tz, allowPast: !!ctx.allowPast });
  errors.push(...v.errors); warnings.push(...v.warnings);
  const untilRaw = inp.until !== undefined ? inp.until : (isObj(inp.limits) ? inp.limits.until : null);
  const until = untilRaw ? Date.parse(untilRaw) : null;
  if (untilRaw && !Number.isFinite(until)) errors.push('La fecha de «hasta» no es válida');
  else if (until != null && until <= now && !ctx.allowPast) errors.push('La fecha de «hasta» ya ha pasado');
  const task = {
    id: /^task_[A-Za-z0-9_-]{4,40}$/.test(String(inp.id || '')) ? String(inp.id) : taskId(), v: 2,
    name, kind, prompt,
    schedule: v.schedule,
    ai: kind === 'agent' ? normAI(inp.ai, inp) : { provider: '', model: '', effort: '', fallback: false },
    limits: {
      max_runs: (() => { const m = inp.max_runs !== undefined ? inp.max_runs : (isObj(inp.limits) ? inp.limits.max_runs : null); return m != null && m !== '' ? int(m, 1, 100000, null) : null; })(),
      until: until != null && Number.isFinite(until) ? new Date(until).toISOString() : null,
      max_minutes: int(isObj(inp.limits) ? inp.limits.max_minutes : undefined, 1, 240, int(D.max_minutes, 1, 240, 30)),
      max_steps: int(isObj(inp.limits) ? inp.limits.max_steps : undefined, 4, 40, int(D.max_steps, 4, 40, 24)),
      budget_usd: (() => { const b = isObj(inp.limits) ? inp.limits.budget_usd : undefined; const n = Number(b); if (b == null || b === '' || !Number.isFinite(n) || n <= 0) { const d = Number(D.budget_usd); return Number.isFinite(d) && d > 0 ? d : null; } return Math.round(n * 10000) / 10000; })(),
    },
    retry: {
      max_attempts: int(isObj(inp.retry) ? inp.retry.max_attempts : undefined, 1, 10, int(D.max_attempts, 1, 10, 3)),
      backoff_s: (() => { const b = isObj(inp.retry) && Array.isArray(inp.retry.backoff_s) ? inp.retry.backoff_s : (Array.isArray(D.backoff_s) ? D.backoff_s : [60, 300, 900]); const o = b.map((x) => int(x, 10, 86400, 60)).slice(0, 10); return o.length ? o : [60, 300, 900]; })(),
    },
    catchup: ['run', 'skip'].includes(inp.catchup) ? inp.catchup : (['run', 'skip'].includes(D.catchup) ? D.catchup : 'run'),
    expect: normExpect(inp.expect, errors),
    notify: normNotify(inp.notify),
    approval: bool(inp.approval, false),
    chain: normChain(inp.chain, errors),
    social_publish: kind === 'social' ? social : null,
    reminder: kind === 'reminder' ? { notes: str(isObj(inp.reminder) ? inp.reminder.notes : inp.notes_text, 4000) } : null,
    check: kind === 'check' ? normCheck(inp.check, errors) : null,
    color: /^#[0-9a-fA-F]{6}$/.test(String(inp.color || '')) ? inp.color : null, tags: normTags(inp.tags), notes: str(inp.notes, 8000),
    enabled: inp.enabled !== false, paused: null, final: null,
    next_run: null, occ: null,
    stats: { occurrences: 0, completed: 0, failed: 0, skipped: 0, attempts: 0, cost_usd: 0, last_run_id: null, last_run_at: null, last_ok_at: null, last_status: null, last_summary: null, last_error: null },
    source: str(ctx.source || inp.source || 'tasklab', 20), parent_id: inp.parent_id || null, chain_step: Number(inp.chain_step) || 0,
    ...(inp.chain_prev_result ? { chain_prev_result: str(inp.chain_prev_result, 12000) } : {}),
    created_at: new Date(now).toISOString(), created_by: str(ctx.by || 'usuario', 120), updated_at: new Date(now).toISOString(), updated_by: str(ctx.by || 'usuario', 120), rev: 1,
  };
  if (!errors.length) {
    if (!task.enabled) task.paused = { at: task.created_at, by: task.created_by, reason: 'creada en pausa' };
    else task.next_run = firstRun(task.schedule, now);
    if (task.limits.until && task.next_run && Date.parse(task.next_run) > Date.parse(task.limits.until)) warnings.push('La primera ejecución cae después de la fecha de «hasta»: no llegará a ejecutarse');
  }
  return { ok: !errors.length, task: errors.length ? null : task, errors, warnings };
}
/** Primera cita de un horario recién creado o reactivado. */
export function firstRun(schedule, now) {
  if (!schedule) return null;
  if (schedule.kind === 'once') return schedule.run_at;                       /* aunque ya haya pasado: el motor decide (ponerse al día o caducar) */
  if (schedule.kind === 'interval') { const a = Date.parse(schedule.anchor || ''); if (Number.isFinite(a) && a > now) return new Date(a).toISOString(); }
  const n = S.nextRun(schedule, now); return n == null ? null : new Date(n).toISOString();
}

const EDITABLE = ['name', 'prompt', 'schedule', 'ai', 'provider', 'model', 'limits', 'max_runs', 'until', 'retry', 'catchup', 'expect', 'notify', 'approval', 'chain', 'social_publish', 'reminder', 'check', 'color', 'tags', 'notes', 'kind', 'timezone'];
/**
 * Aplica cambios de edición a una tarea. No toca el historial ni las estadísticas.
 * Devuelve { ok, task, errors, warnings, scheduleChanged }.
 */
export function editTask(task, patch, ctx = {}) {
  const now = ctx.now != null ? +ctx.now : Date.now(); const p = isObj(patch) ? patch : {};
  const merged = { ...task, ...Object.fromEntries(Object.entries(p).filter(([k]) => EDITABLE.includes(k))) };
  merged.ai = { ...(task.ai || {}), ...(isObj(p.ai) ? p.ai : {}), ...(p.provider !== undefined ? { provider: p.provider } : {}), ...(p.model !== undefined ? { model: p.model } : {}) };
  merged.limits = { ...(task.limits || {}), ...(isObj(p.limits) ? p.limits : {}) };
  if (p.max_runs !== undefined) merged.limits.max_runs = p.max_runs;
  if (p.until !== undefined) merged.limits.until = p.until;
  merged.max_runs = merged.limits.max_runs; merged.until = merged.limits.until;
  merged.retry = { ...(task.retry || {}), ...(isObj(p.retry) ? p.retry : {}) };
  const scheduleChanged = p.schedule !== undefined && JSON.stringify(normScheduleForCompare(p.schedule)) !== JSON.stringify(normScheduleForCompare(task.schedule));
  /* al editar, una fecha ya pasada se admite si no se ha tocado el horario (la tarea ya existía así) */
  const r = createTask({ ...merged, id: task.id, enabled: true }, { ...ctx, now, allowPast: !scheduleChanged, tz: (task.schedule && task.schedule.tz) || ctx.tz, by: ctx.by || task.updated_by });
  if (!r.ok) return { ok: false, task: null, errors: r.errors, warnings: r.warnings, scheduleChanged };
  const next = { ...task };
  for (const k of ['name', 'kind', 'prompt', 'schedule', 'ai', 'limits', 'retry', 'catchup', 'expect', 'notify', 'approval', 'chain', 'social_publish', 'reminder', 'check', 'color', 'tags', 'notes']) next[k] = r.task[k];
  if (!scheduleChanged && task.schedule && task.schedule.kind === 'interval' && next.schedule && next.schedule.kind === 'interval' && !(isObj(p.schedule) && p.schedule.anchor)) next.schedule.anchor = task.schedule.anchor;
  next.updated_at = new Date(now).toISOString(); next.updated_by = str(ctx.by || task.updated_by || 'usuario', 120); next.rev = (Number(task.rev) || 1) + 1;
  return { ok: true, task: next, errors: [], warnings: r.warnings, scheduleChanged };
}
function normScheduleForCompare(s) { if (!isObj(s)) return null; const o = { kind: s.kind }; if (s.kind === 'once') o.run_at = Number.isFinite(Date.parse(s.run_at)) ? new Date(Date.parse(s.run_at)).toISOString().slice(0, 19) : s.run_at; if (s.kind === 'interval') o.interval_seconds = Math.round(Number(s.interval_seconds)); if (s.kind === 'cron') o.cron = String(s.cron || '').trim().replace(/\s+/g, ' '); if (s.tz) o.tz = s.tz; return o; }

/* ───────────────────────── estado y explicación ───────────────────────── */
/** Estado que ve la persona. */
export function stateOf(task) {
  if (!task) return 'scheduled';
  if (task.final) return task.final;
  if (task.occ) { const st = task.occ.status; if (st === 'running') return 'running'; if (st === 'queued') return task.paused ? 'paused' : 'queued'; if (st === 'retrying') return task.paused ? 'paused' : 'retrying'; if (st === 'waiting_approval') return 'waiting'; if (st === 'blocked') return 'blocked'; if (st === 'incomplete') return 'incomplete'; }
  if (task.paused || task.enabled === false) return 'paused';
  if (task.next_run) return 'scheduled';
  return 'completed';
}
const clock = (iso, tz) => S.fmtWhen(Date.parse(iso), tz, { withDate: false });
const whenTxt = (iso, tz, now) => { const t = Date.parse(iso); if (!Number.isFinite(t)) return '—'; const a = S.partsAt(t, tz), b = S.partsAt(now, tz); return (a.y === b.y && a.mo === b.mo && a.d === b.d) ? 'a las ' + clock(iso, tz) : 'el ' + S.fmtWhen(t, tz); };
/** Frase que explica el estado: «Falló por timeout. Intento 1 de 3. Próximo reintento a las 08:34.» */
export function explain(task, { now = Date.now(), tz = null } = {}) {
  const z = S.normTz((task.schedule && task.schedule.tz) || tz || 'UTC');   /* las horas de una tarea se cuentan en SU zona, igual que su horario */
  const st = stateOf(task); const occ = task.occ; const max = (task.retry && task.retry.max_attempts) || 3;
  const err = (occ && occ.error) || (task.stats && task.stats.last_error) || null; const info = err ? errInfo(err.code) : null;
  const why = err ? (info.t + (err.message && err.message !== info.t ? ': ' + String(err.message).slice(0, 220) : '')) : '';
  if (st === 'running') return `Ejecutándose desde las ${clock(occ.started_at || occ.opened_at, z)}${occ.attempts > 1 ? ` (intento ${occ.attempts} de ${max})` : ''}.`;
  if (st === 'queued') return 'En cola: empieza en cuanto haya un hueco.';
  if (st === 'retrying') return `${why || 'El intento anterior falló'}. Intento ${occ.attempts} de ${max}. Próximo reintento ${whenTxt(occ.retry_at, z, now)}.`;
  if (st === 'waiting') return 'Esperando tu aprobación para ejecutarse.';
  if (st === 'blocked') return `${why || 'Bloqueada'}. ${info && info.hint ? info.hint : ''}`.trim();
  if (st === 'incomplete') return `${why || 'Incompleta'}. ${info && info.hint ? info.hint : 'El progreso está guardado.'}`.trim();
  if (st === 'paused') return task.paused && task.paused.reason ? `En pausa: ${task.paused.reason}.` : 'En pausa.';
  if (st === 'completed') return task.stats && task.stats.last_ok_at ? `Completada ${whenTxt(task.stats.last_ok_at, z, now)}.` : 'Completada.';
  if (st === 'failed') return `${why || 'Falló'}${task.stats && task.stats.attempts ? ` tras ${task.stats.attempts} intento${task.stats.attempts === 1 ? '' : 's'}` : ''}. Puedes reintentarla o reprogramarla.`;
  if (st === 'cancelled') return 'Cancelada.';
  if (st === 'expired') return 'Se pasó su hora sin llegar a ejecutarse.';
  return task.next_run ? `Próxima ejecución ${whenTxt(task.next_run, z, now)}.` : '';
}
/** Tarea lista para enviar a un cliente: definición + estado calculado + textos. (No hay secretos que retirar.) */
export function publicTask(task, { now = Date.now(), tz = null } = {}) {
  const t = structuredClone(task); delete t.chain_prev_result;
  t.state = stateOf(task); t.state_label = STATE_LABEL[t.state] || t.state; t.attention = ATTENTION.has(t.state);
  t.explain = explain(task, { now, tz }); t.schedule_text = S.describe(task.schedule);
  return t;
}
/** La misma tarea en el formato de la API antigua (/api/admin-cron) para paneles que aún no se han recargado. */
export function legacyView(task) {
  const st = stateOf(task); const s = task.schedule || {};
  const status = st === 'running' || st === 'queued' ? 'running' : st === 'paused' ? 'paused' : st === 'completed' ? 'done' : st === 'expired' ? 'expired' : (st === 'failed' || st === 'blocked' || st === 'incomplete' || st === 'retrying') ? 'error' : 'idle';
  const le = (task.occ && task.occ.error) || (task.stats && task.stats.last_error);
  return {
    id: task.id, name: task.name, prompt: task.prompt || '',
    schedule: s.kind === 'cron' ? { kind: 'cron', cron: s.cron, tz: s.tz } : s.kind === 'interval' ? { kind: 'interval', interval_seconds: s.interval_seconds } : { kind: 'once', run_at: s.run_at },
    chain: task.chain || [], max_runs: task.limits ? task.limits.max_runs : null, until: task.limits ? task.limits.until : null,
    enabled: !(task.final || task.paused || task.enabled === false), status, next_run: task.final || task.paused ? null : (task.occ && task.occ.retry_at) || task.next_run || null,
    run_count: (task.stats && task.stats.attempts) || 0, last_run: (task.stats && task.stats.last_run_at) || null,
    last_result_summary: (task.stats && task.stats.last_summary) || null, last_error: le ? (errInfo(le.code).t + (le.message ? ': ' + le.message : '')) : null,
    color: task.color || null, provider: (task.ai && task.ai.provider) || null, model: (task.ai && task.ai.model) || null, timezone: s.tz || null,
    social_publish: task.social_publish || (task.kind === 'social' ? { enabled: false } : null), disableLovable: true,
    created_at: task.created_at, created_by: task.created_by, updated_at: task.updated_at, state: st, kind: task.kind,
  };
}

/* ───────────────────────── migración del formato antiguo ───────────────────────── */
const SECRET_KEYS = /^(apiKey|api_key|userKeys|extraKeys|token|secret|password|authorization)$/i;
/** Quita cualquier secreto de un objeto de tarea antiguo (para copias de seguridad y respuestas). */
export function scrubSecrets(obj) {
  if (Array.isArray(obj)) return obj.map(scrubSecrets);
  if (!isObj(obj)) return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) { if (SECRET_KEYS.test(k)) { if (v && (typeof v === 'string' || (isObj(v) && Object.keys(v).length))) out[k] = '[retirado]'; continue; } out[k] = scrubSecrets(v); }
  return out;
}
/** Keys que una tarea antigua llevaba copiadas: { proveedor: key } (solo proveedores conocidos). */
export function legacyKeys(t) {
  const out = {}; if (!isObj(t)) return out;
  const put = (prov, val) => { const p = AIP.canonical(prov); const k = typeof val === 'string' ? val.split(/[\n,;]+/)[0].trim() : ''; if (p && k.length >= 8 && !out[p] && !/^(custom|ollama)$/.test(p)) out[p] = k; };
  if (t.apiKey && t.provider) put(t.provider, t.apiKey);
  if (isObj(t.userKeys)) for (const [k, v] of Object.entries(t.userKeys)) { if (typeof v !== 'string' || !v) continue; const base = k.replace(/_api_key$|_key$|_token$/i, ''); put(base, v); }
  return out;
}
/**
 * Convierte una tarea del planificador antiguo (v29) a v2. No ejecuta nada: decide con prudencia.
 * Devuelve { task, notes[] }.
 */
export function fromLegacy(t, ctx = {}) {
  const now = ctx.now != null ? +ctx.now : Date.now(); const notes = [];
  if (!isObj(t)) return { task: null, notes: ['entrada vacía'] };
  let sched = isObj(t.schedule) ? { ...t.schedule } : (t.cron ? { kind: 'cron', cron: t.cron } : t.interval_seconds ? { kind: 'interval', interval_seconds: t.interval_seconds } : t.run_at ? { kind: 'once', run_at: t.run_at } : null);
  if (!sched) { sched = { kind: 'once', run_at: t.next_run || t.created_at || new Date(now).toISOString() }; notes.push('sin horario: se trata como «una vez»'); }
  const userTz = S.isValidTz(t.timezone) ? t.timezone : (S.isValidTz(ctx.tz) ? ctx.tz : 'UTC');
  if (sched.kind === 'cron') sched.tz = S.isValidTz(sched.tz) ? sched.tz : 'UTC';     /* el cron antiguo era UTC: se conserva tal cual */
  else sched.tz = userTz;
  if (sched.kind === 'interval' && !sched.anchor) sched.anchor = (t.next_run && Number.isFinite(Date.parse(t.next_run)) && Date.parse(t.next_run) > now) ? t.next_run : new Date(now + Math.max(60, Number(sched.interval_seconds) || 60) * 1000).toISOString();
  const r = createTask({ ...t, schedule: sched, kind: undefined, ai: undefined, limits: undefined, retry: undefined, until: t.until && Date.parse(t.until) > now ? t.until : null, enabled: true }, { now, tz: userTz, by: t.created_by || 'migración', source: 'legacy', defaults: ctx.defaults, allowPast: true });
  if (!r.ok) {
    /* horario roto (por ejemplo un cron con paso 0): se conserva la tarea, en pausa, para que nada se pierda */
    const r2 = createTask({ ...t, schedule: { kind: 'once', run_at: new Date(now + 365 * 86400e3).toISOString(), tz: userTz }, kind: undefined, ai: undefined, until: null, enabled: true }, { now, tz: userTz, by: t.created_by || 'migración', source: 'legacy', defaults: ctx.defaults });
    if (!r2.ok) return { task: null, notes: ['no migrable: ' + r.errors.join('; ')] };
    r2.task.paused = { at: new Date(now).toISOString(), by: 'migración', reason: 'su horario antiguo no era válido (' + r.errors[0] + '): revísalo' };
    r2.task.next_run = null; notes.push('horario no válido: en pausa');
    return finishLegacy(r2.task, t, now, notes);
  }
  return finishLegacy(r.task, t, now, notes);
}
function finishLegacy(task, t, now, notes) {
  task.created_at = t.created_at || task.created_at; task.updated_at = t.updated_at || task.updated_at;
  if (t.until && Number.isFinite(Date.parse(t.until))) task.limits.until = new Date(Date.parse(t.until)).toISOString();
  const rc = Math.max(0, Number(t.run_count) || 0);
  task.stats.attempts = rc; task.stats.occurrences = rc; task.stats.last_run_at = t.last_run || null; task.stats.last_summary = t.last_result_summary ? String(t.last_result_summary).slice(0, 4000) : null;
  const hadErr = !!t.last_error || t.status === 'error';
  if (hadErr) { task.stats.last_error = { code: 'internal', message: String(t.last_error || 'error en el planificador antiguo').slice(0, 600) }; task.stats.failed = Math.min(rc, 1); task.stats.last_status = 'failed'; }
  else if (rc) { task.stats.completed = rc; task.stats.last_ok_at = t.last_run || null; task.stats.last_status = 'completed'; }
  const kind = task.schedule.kind; const stopNext = () => { task.next_run = null; };
  if (t.status === 'done' || (kind === 'once' && rc >= 1 && !hadErr)) { task.final = 'completed'; stopNext(); }
  else if (t.status === 'expired' || (task.limits.until && Date.parse(task.limits.until) <= now)) { task.final = rc ? 'completed' : 'expired'; stopNext(); }
  else if (task.limits.max_runs && rc >= task.limits.max_runs) { task.final = 'completed'; stopNext(); }
  else if (kind === 'once' && hadErr && t.enabled === false) { task.final = 'failed'; stopNext(); }
  else if (t.enabled === false || t.status === 'paused') { if (!task.paused) task.paused = { at: t.updated_at || new Date(now).toISOString(), by: t.created_by || 'usuario', reason: 'venía en pausa' }; stopNext(); }
  else if (kind === 'once' && Date.parse(task.schedule.run_at) < now - 24 * 3600e3) { task.paused = { at: new Date(now).toISOString(), by: 'migración', reason: 'su hora pasó hace más de un día mientras se migraba: reprográmala o ejecútala a mano' }; stopNext(); notes.push('una vez y muy atrasada: en pausa'); }
  task.enabled = !task.paused;
  return { task, notes };
}

export default { TL_MODEL_BUILD, KINDS, NETWORKS, EFFORTS, EXPECT_TYPES, STATES, STATE_LABEL, ATTENTION, RUN_STATES, RUN_LABEL, ERRORS, errInfo, mkError, taskId, runId, createTask, editTask, firstRun, stateOf, explain, publicTask, legacyView, scrubSecrets, legacyKeys, fromLegacy };
