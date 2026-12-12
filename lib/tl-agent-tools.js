// lib/tl-agent-tools.js — 🐲 Bytgon · Task Lab 2 (v202) · HERRAMIENTAS DEL AGENTE SOBRE EL PLANIFICADOR
// =====================================================================
// Lo que el agente puede hacer con el Task Lab desde el chat (schedule_task, list_scheduled_tasks, pause/resume/cancel,
// run_scheduled_task_now, planner_overview) y dos nuevas: update_scheduled_task y scheduled_task_runs (qué pasó en una
// ejecución, con su diario). Antes estas herramientas escribían a mano en .skills/scheduled.json, copiaban en cada
// tarea la API key y TODAS las keys del usuario, y `list_scheduled_tasks` se las devolvía enteras al modelo.
// Ahora hablan con el motor (lib/tl-engine.js): sin secretos, con zona horaria y con respuestas cortas.
// api/admin-ai.js solo delega aquí:  run(name, args, { email, provider, model })
// =====================================================================
import ST from './tl-store.js';
import M from './tl-model.js';
import AIP from './ai-providers.js';
import S from '../assets/tasklab/tl-schedule.js';
import { start as startEngine, TaskLabError } from './tl-engine.js';

export const TL_AGENT_TOOLS_BUILD = '202.0';
export const TOOL_NAMES = ['schedule_task', 'update_scheduled_task', 'list_scheduled_tasks', 'cancel_scheduled_task', 'pause_scheduled_task', 'resume_scheduled_task', 'run_scheduled_task_now', 'scheduled_task_runs', 'planner_overview'];
const clip = (s, n) => { const x = String(s == null ? '' : s); return x.length > n ? x.slice(0, n) + '…' : x; };
const userTz = () => { const z = ST.settings().tz; return S.isValidTz(z) ? z : S.systemTz(); };
const local = (iso, tz) => (iso ? S.fmtWhen(Date.parse(iso), tz, { withYear: 'auto' }) + ' (' + S.cityOf(tz) + ')' : null);

function compact(t, tz) {
  const z = (t.schedule && t.schedule.tz) || tz;
  return {
    id: t.id, name: t.name, kind: t.kind, state: t.state, state_label: t.state_label, explain: t.explain,
    schedule: t.schedule_text, timezone: z, next_run: t.next_run || (t.occ && t.occ.retry_at) || null, next_run_local: local(t.next_run || (t.occ && t.occ.retry_at), z),
    ai: t.kind === 'agent' ? ((t.ai && t.ai.provider) ? `${t.ai.provider} · ${t.ai.model || 'modelo por defecto'}` : 'automático (el del chat)') : undefined,
    attempts: t.stats.attempts, completed: t.stats.completed, failed: t.stats.failed, last_run_at: t.stats.last_run_at, last_result: t.stats.last_summary ? clip(t.stats.last_summary, 300) : undefined,
    last_error: t.stats.last_error ? clip(M.errInfo(t.stats.last_error.code).t + (t.stats.last_error.message ? ': ' + t.stats.last_error.message : ''), 300) : undefined,
    prompt: t.prompt ? clip(t.prompt, 300) : undefined, flow_steps: (t.chain && t.chain.length) || undefined,
    social: t.kind === 'social' ? { networks: t.social_publish.networks, media_type: t.social_publish.media_type } : undefined, tags: (t.tags && t.tags.length) ? t.tags : undefined, cost_usd: t.stats.cost_usd || undefined,
  };
}
function find(engine, args) {
  const q = args && (args.id || args.name); const t = q ? (engine.findTask(args.id) || engine.findTask(args.name)) : null;
  if (!t) throw new TaskLabError(q ? `No encuentro ninguna tarea «${q}». Usa list_scheduled_tasks para ver las que hay.` : 'Indica id o name de la tarea.', 404);
  return t;
}
function scheduleFromArgs(a, tz) {
  const kind = a.kind;
  if (!['once', 'interval', 'cron'].includes(kind)) throw new TaskLabError('kind debe ser once | interval | cron');
  const zone = S.isValidTz(a.timezone) ? a.timezone : (kind === 'cron' ? 'UTC' : tz);                /* cron sin zona = UTC (contrato de siempre) */
  if (a.timezone && !S.isValidTz(a.timezone)) throw new TaskLabError(`timezone «${a.timezone}» no es una zona IANA válida (ejemplo: Europe/Madrid)`);
  if (kind === 'once') { if (!a.run_at) throw new TaskLabError('run_at (ISO) es obligatorio para kind="once"'); return { kind, run_at: a.run_at, tz: zone }; }
  if (kind === 'interval') return { kind, interval_seconds: Number(a.interval_seconds), tz: zone };
  return { kind, cron: a.cron, tz: zone };
}
function timeline(runId, max = 60) {
  const out = [];
  for (const e of ST.readJournal(runId)) {
    const at = new Date(e.ts).toISOString().slice(11, 19);
    if (e.t === 'assistant') { if (e.text) out.push(`${at} agente: ${clip(e.text, 240)}`); for (const c of e.calls || []) out.push(`${at} → ${c.name}(${clip(JSON.stringify(c.args || {}), 140)})`); }
    else if (e.t === 'tool_end') out.push(`${at} ← ${e.name} ${e.ok === false ? 'FALLÓ' : 'ok'}${e.ms ? ' ' + e.ms + ' ms' : ''}: ${clip(typeof e.result === 'string' ? e.result : JSON.stringify(e.result ?? {}), 200)}`);
    else if (e.t === 'error' || e.t === 'provider_error') out.push(`${at} ERROR ${e.code || ''}: ${clip(e.text, 300)}`);
    else if (e.t === 'verify') out.push(`${at} comprobación ${e.ok ? 'superada' : 'NO superada'}: ${clip(e.text, 200)}`);
    else if (e.t === 'notice' || e.t === 'start' || e.t === 'end' || e.t === 'ai') out.push(`${at} ${e.t === 'ai' ? `modelo: ${e.provider} · ${e.model}` : clip(e.text || e.status || '', 240)}`);
  }
  return out.length > max ? [...out.slice(0, 10), `… (${out.length - max} líneas omitidas)`, ...out.slice(-(max - 10))] : out;
}
const runView = (r, tz) => ({ run_id: r.id, task: r.task_name, attempt: r.attempt, trigger: r.trigger, status: r.status, status_label: M.RUN_LABEL[r.status] || r.status, scheduled_local: local(r.scheduled_at, tz), started_local: local(r.started_at, tz), late_s: typeof r.lag_ms === 'number' ? Math.round(r.lag_ms / 1000) : undefined, duration_s: r.duration_ms != null ? Math.round(r.duration_ms / 1000) : undefined, provider: r.provider || undefined, model: r.model || undefined,
  error: r.error ? { code: r.error.code, what: M.errInfo(r.error.code).t, detail: clip(r.error.message, 400), what_to_do: M.errInfo(r.error.code).hint } : undefined, summary: r.summary ? clip(r.summary, 600) : undefined, artifacts: (r.artifacts && r.artifacts.length) ? r.artifacts : undefined, verification: r.verification || undefined, cost_usd: r.usage ? r.usage.cost : undefined, tokens_in: r.usage ? r.usage.in : undefined, retry_at_local: local(r.retry_at, tz) || undefined });

/** Ejecuta una herramienta del planificador para el agente. Nunca lanza: devuelve { ok:false, error } con el motivo en claro. */
export async function run(name, args = {}, ctx = {}) {
  const a = args && typeof args === 'object' ? args : {}; const tz = userTz(); const by = ctx.email || 'agente';
  try {
    const engine = startEngine();
    if (name === 'list_scheduled_tasks') { const all = engine.listTasks({ tz }); return { ok: true, count: all.length, now_local: local(new Date().toISOString(), tz), tasks: all.slice(0, 120).map((t) => compact(t, tz)), ...(all.length > 120 ? { note: `Hay ${all.length}: se muestran 120.` } : {}), open_url: '/task-lab.html' }; }
    if (name === 'planner_overview') {
      const all = engine.listTasks({ tz }); const st = engine.status();
      const upcoming = all.filter((t) => !t.final && !t.paused && (t.next_run || (t.occ && t.occ.retry_at))).map((t) => ({ id: t.id, name: t.name, kind: t.schedule.kind, next_run: t.next_run || t.occ.retry_at, next_run_local: local(t.next_run || t.occ.retry_at, (t.schedule && t.schedule.tz) || tz), state: t.state, social: t.kind === 'social', networks: t.kind === 'social' ? t.social_publish.networks : undefined })).sort((x, y) => String(x.next_run).localeCompare(String(y.next_run))).slice(0, 20);
      let external_calendars = []; try { const fs = await import('node:fs'); const path = await import('node:path'); const cj = JSON.parse(fs.readFileSync(path.join(process.env.BYTGON_PROJECT_ROOT || process.cwd(), '.skills', 'calendars.json'), 'utf8')); external_calendars = (cj.sources || []).map((s) => ({ name: s.name })); } catch {}
      return { ok: true, now_local: local(new Date().toISOString(), tz), timezone: tz, total: all.length, agent_tasks: all.filter((t) => t.kind === 'agent').length, social_posts: all.filter((t) => t.kind === 'social').length, reminders: all.filter((t) => t.kind === 'reminder').length,
        running: all.filter((t) => t.state === 'running').map((t) => ({ id: t.id, name: t.name, explain: t.explain })), needs_attention: all.filter((t) => t.attention).map((t) => ({ id: t.id, name: t.name, state: t.state_label, explain: t.explain })),
        upcoming, recent_runs: ST.listRuns({ limit: 8 }).filter((r) => !r.legacy).map((r) => runView(r, tz)), scheduler: { resident: true, active: st.active, next: st.next ? { name: st.next.name, at_local: local(st.next.at, tz) } : null, late_p95_s: st.lag_ms.p95 != null ? Math.round(st.lag_ms.p95 / 1000) : null }, external_calendars, open_url: '/task-lab.html' };
    }
    if (name === 'scheduled_task_runs') {
      if (a.run_id) { const r = ST.getRun(String(a.run_id)); if (!r) return { ok: false, error: 'No existe esa ejecución.' }; return { ok: true, run: runView(r, tz), timeline: timeline(r.id) }; }
      const t = (a.id || a.name) ? find(engine, a) : null; const rows = ST.listRuns({ task_id: t ? t.id : null, limit: Math.max(1, Math.min(30, Number(a.limit) || 8)) });
      return { ok: true, ...(t ? { task: compact(t, tz) } : {}), count: rows.length, runs: rows.map((r) => runView(r, tz)), note: 'Pasa run_id para ver el diario completo de una ejecución.' };
    }
    if (name === 'cancel_scheduled_task') { const t = find(engine, a); engine.deleteTask(t.id, { by }); return { ok: true, removed: { id: t.id, name: t.name }, note: 'Está en la papelera del Task Lab 30 días por si hay que recuperarla.' }; }
    if (name === 'pause_scheduled_task') { const t = find(engine, a); return { ok: true, paused: compact(engine.pauseTask(t.id, { by }, { stop: a.stop === true }), tz), note: a.stop === true ? 'Pausada y detenida la ejecución en curso.' : 'Pausada: lo que estuviera en curso termina; no arranca nada nuevo.' }; }
    if (name === 'resume_scheduled_task') { const t = find(engine, a); return { ok: true, resumed: compact(engine.resumeTask(t.id, { by }), tz) }; }
    if (name === 'run_scheduled_task_now') { const t = find(engine, a); const out = (t.state === 'failed' || t.state === 'blocked' || t.state === 'incomplete') ? engine.retryTask(t.id, { by }) : engine.runNow(t.id, { by }); return { ok: true, task: compact(out, tz), note: 'Lanzada ahora mismo. Usa scheduled_task_runs para ver cómo va.' }; }
    if (name === 'update_scheduled_task') {
      const t = find(engine, a); const p = {};
      for (const k of ['prompt', 'max_runs', 'until', 'chain', 'social_publish', 'provider', 'model', 'expect', 'catchup', 'approval', 'tags', 'notes']) if (a[k] !== undefined) p[k] = a[k];
      if (a.new_name) p.name = a.new_name;
      if (a.kind) p.schedule = scheduleFromArgs(a, tz);
      if (a.budget_usd !== undefined) p.limits = { budget_usd: a.budget_usd };
      const r = engine.updateTask(t.id, p, { by, source: 'agent', tz }); const z = (r.task.schedule && r.task.schedule.tz) || tz;
      return { ok: true, task: compact(r.task, tz), next_runs_local: S.nextRuns(r.task.schedule, 3, Date.now() - 1).map((ms) => local(new Date(ms).toISOString(), z)), ...(r.warnings.length ? { warnings: r.warnings } : {}) };
    }
    if (name === 'schedule_task') {
      if (!a.name || !a.kind || (!a.prompt && !(a.social_publish && a.social_publish.enabled))) return { ok: false, error: 'name, prompt y kind son obligatorios' };
      const schedule = scheduleFromArgs(a, tz);
      const provider = a.provider !== undefined ? a.provider : (AIP.canonical(ctx.provider) || '');
      const model = a.model !== undefined ? a.model : (AIP.canonical(ctx.provider) ? (ctx.model || '') : '');
      const input = { name: a.name, prompt: a.prompt || ('Publicar en redes: ' + a.name), schedule, chain: a.chain, max_runs: a.max_runs, until: a.until, social_publish: a.social_publish, provider, model,
        expect: a.expect, catchup: a.catchup, approval: a.approval, tags: a.tags, notes: a.notes, ...(a.budget_usd !== undefined ? { limits: { budget_usd: a.budget_usd } } : {}) };
      const r = engine.createTask(input, { by, source: 'agent', tz, upsertByName: true }); const z = r.task.schedule.tz || tz;
      const next = S.nextRuns(r.task.schedule, 3, Date.now() - 1).map((ms) => local(new Date(ms).toISOString(), z));
      return { ok: true, scheduled: compact(r.task, tz), updated_existing: r.replaced || undefined, next_runs_local: next, ...(r.warnings.length ? { warnings: r.warnings } : {}),
        note: `Programada en el planificador residente del servidor (se ejecuta aunque no haya ningún navegador abierto). Comprueba que next_runs_local coincide con lo que quería el usuario${schedule.kind === 'cron' && !a.timezone ? '; el cron se ha leído en UTC porque no indicaste timezone' : ''}.` };
    }
    return { ok: false, error: 'Herramienta desconocida: ' + name };
  } catch (e) {
    if (e instanceof TaskLabError || e.status) return { ok: false, error: e.message, ...(e.errors ? { errors: e.errors } : {}) };
    console.error('[tasklab] herramienta del agente:', e); return { ok: false, error: String(e && e.message || e).slice(0, 400) };
  }
}
export default { TL_AGENT_TOOLS_BUILD, TOOL_NAMES, run };
