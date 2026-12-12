// lib/tl-engine.js — 🐲 Bytgon · Task Lab 2 (v202) · MOTOR: planificador residente + trabajadores
// =====================================================================
// Antes: no había planificador. Las tareas solo avanzaban cuando alguien «daba cuerda»: el latido de una pestaña del
// panel (cada 5 minutos), una respuesta del chat o un temporizador en memoria que se perdía en cada reinicio. Una tarea
// de las 08:26 se recogía a las 08:29:30. Con el navegador cerrado, no se recogía.
//
// Ahora: un planificador que vive en el proceso del servidor (arranca con él; systemd lo mantiene), duerme hasta el
// instante exacto de la próxima cita y:
//   · abre la OCURRENCIA (id estable), lanza el INTENTO en un trabajador y sigue con lo demás (límite de concurrencia);
//   · si el intento falla por algo temporal, reintenta con espera creciente; si falta saldo, key o modelo, la deja
//     BLOQUEADA con la causa (y la reanuda sola cuando la causa desaparece); si no termina, queda INCOMPLETA con el
//     progreso guardado; solo un éxito comprobado la da por COMPLETADA;
//   · tras un reinicio retoma lo que estaba a medias desde el último punto guardado y se pone al día con lo vencido
//     según la política de cada tarea (ejecutar una vez / omitir);
//   · con un arrendamiento con testigo evita que dos procesos ejecuten lo mismo, y descarta el resultado de un trabajo
//     cuyo proceso ya no manda.
// Todo cambio de estado es una transacción síncrona sobre data/tasklab/tasks.json (lib/tl-store.js).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ST from './tl-store.js';
import M from './tl-model.js';
import EX from './tl-exec.js';
import N from './tl-notify.js';
import AIP from './ai-providers.js';
import vault from './provider-keys.js';
import S from '../assets/tasklab/tl-schedule.js';

export const TL_ENGINE_BUILD = '202.0';
const GRACE_MS = 120000;                 /* retraso a partir del cual una cita se considera «perdida» (servidor parado) */
const LEASE_MS = 45000;
const MAX_SLEEP_MS = 15000;              /* cada cuánto, como mucho, se renueva el arrendamiento y se mira el buzón antiguo */
const TRASH_DAYS = 30;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const iso = (ms) => new Date(ms).toISOString();
const clone = (o) => structuredClone(o);
const round6 = (n) => Math.round(n * 1e6) / 1e6;

export class TaskLabError extends Error { constructor(message, status = 400, extra = {}) { super(message); this.status = status; Object.assign(this, extra); } }

export class Engine {
  constructor(opts = {}) {
    this.opts = opts;
    this.now = opts.now || (() => Date.now());
    this.setTimer = opts.setTimer || ((fn, ms) => { const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); return t; });
    this.clearTimer = opts.clearTimer || ((t) => clearTimeout(t));
    this.execute = opts.execute || EX.execute;
    this.notifier = opts.notify === undefined ? N.send : opts.notify;
    this.owner = 'p' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
    this.leaseToken = null; this.active = false; this.started = false; this.stopped = false; this.recovered = false;
    this.inflight = new Map(); this.subs = new Set(); this.timer = null; this.nextWakeAt = null;
    this.startedAt = null; this.lastWake = null; this.wakes = 0; this.waking = false; this.wakeAgain = false;
    this.legacyKey = undefined; this.lastUnblock = 0; this.lastPurge = 0; this.lastError = null;
  }

  /* ───────── bus de eventos (SSE de la interfaz) ───────── */
  on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); }
  emit(type, data) { const ev = { type, ts: this.now(), data }; for (const fn of this.subs) { try { fn(ev); } catch {} } }

  /* ───────── arranque / parada ───────── */
  start() {
    if (this.started) return this.status();
    this.started = true; this.stopped = false; this.startedAt = iso(this.now());
    try { N.setBus((t, d) => this.emit(t, d)); } catch {}
    this.wake('start');
    return this.status();
  }
  /** Parada ordenada (SIGTERM): lo que estaba en curso queda como INTERRUMPIDO y listo para retomarse al volver. */
  shutdown(reason = 'el servidor se está reiniciando') {
    if (this.stopped) return; this.stopped = true;
    if (this.timer) { this.clearTimer(this.timer); this.timer = null; }
    const now = this.now(); const runs = [];
    try {
      if (this.inflight.size && this.active) {
        ST.update('tasks', (d) => {
          for (const [runId, fl] of this.inflight) {
            const t = d.tasks.find((x) => x.id === fl.taskId); if (!t || !t.occ || t.occ.run_id !== runId) continue;
            t.occ.status = 'retrying'; t.occ.retry_at = iso(now + 2000); t.occ.interruptions = (t.occ.interruptions || 0) + 1; t.occ.last_trigger = 'resume'; t.occ.error = M.mkError('interrupted', reason);
            runs.push({ id: runId, status: 'interrupted', finished_at: iso(now), error: M.mkError('interrupted', reason) });
          }
        });
        for (const r of runs) { try { ST.putRun(r); ST.journal(r.id, { t: 'end', status: 'interrupted', text: reason }); } catch {} }
      }
    } catch (e) { console.warn('[tasklab] parada:', e && e.message); }
    for (const fl of this.inflight.values()) { try { fl.controller.abort(); } catch {} }
    try { ST.releaseLease(this.owner); } catch {}
    this.active = false; this.started = false;
  }

  /* ───────── despertar ───────── */
  async wake(reason = 'timer') {
    if (this.stopped) return;
    if (this.waking) { this.wakeAgain = true; return; }
    this.waking = true;
    try {
      do {
        this.wakeAgain = false; this.wakes++; this.lastWake = iso(this.now());
        const lease = ST.acquireLease(this.owner, LEASE_MS);
        const was = this.active; this.active = !!lease.ok; if (lease.ok) this.leaseToken = lease.token;
        if (!this.active) { if (was) this.emit('scheduler', this.status()); continue; }
        if (!this.recovered || !was) { this.recovered = true; this._recover(lease); }
        try { this._importLegacy(); } catch (e) { console.warn('[tasklab] importación del formato antiguo:', e && e.message); }
        this._tick();
        const now = this.now();
        if (now - this.lastUnblock > 60000) { this.lastUnblock = now; this._unblock().catch(() => {}); }
        if (now - this.lastPurge > 6 * 3600e3) { this.lastPurge = now; this._purge(); }
        if (!was) this.emit('scheduler', this.status());
      } while (this.wakeAgain && !this.stopped);
      this.lastError = null;
    } catch (e) { this.lastError = String(e && e.stack || e).slice(0, 600); console.error('[tasklab] error en el planificador:', e); }
    finally { this.waking = false; this._schedule(); }
  }
  _schedule() {
    if (this.stopped || !this.started) return;
    if (this.timer) { this.clearTimer(this.timer); this.timer = null; }
    const now = this.now(); let next = now + MAX_SLEEP_MS;
    if (this.active) {
      for (const t of ST.peek('tasks').tasks) {
        if (t.final) continue;
        if (t.occ && t.occ.status === 'retrying' && t.occ.retry_at && !t.paused) next = Math.min(next, Date.parse(t.occ.retry_at));
        if (!t.paused && t.next_run) next = Math.min(next, Date.parse(t.next_run));
        if (t.occ && t.occ.status === 'queued' && this.inflight.size < this._concurrency()) next = Math.min(next, now + 250);
      }
    }
    const delay = Math.max(20, Math.min(MAX_SLEEP_MS, next - now));
    this.nextWakeAt = iso(now + delay);
    this.timer = this.setTimer(() => { this.timer = null; this.wake('timer'); }, delay);
  }
  _concurrency() { return Math.max(1, Math.min(8, Number(ST.settings().concurrency) || 2)); }

  /* ───────── un paso del planificador ───────── */
  _tick() {
    const now = this.now(); const events = []; const launch = [];
    ST.update('tasks', (d) => {
      let changed = false;
      for (const t of [...d.tasks]) changed = this._advance(t, now, events, d) || changed;
      const free = this._concurrency() - this.inflight.size;
      if (free > 0) {
        const busy = new Set([...this.inflight.values()].map((f) => f.taskId));
        const queue = d.tasks.filter((t) => t.occ && t.occ.status === 'queued' && !busy.has(t.id) && (!t.paused || t.occ.manual || t.occ.kick)).sort((a, b) => String(a.occ.queued_at || a.occ.opened_at).localeCompare(String(b.occ.queued_at || b.occ.opened_at)));
        for (const t of queue.slice(0, free)) { launch.push({ run: this._begin(t, now), task: clone(t) }); changed = true; }
      }
      if (!changed) return false;
    });
    this._after(events);
    for (const l of launch) this._launch(l.task, l.run);
  }
  _nextAfter(t, fromMs) {
    if (t.schedule.kind === 'once') return null;
    const n = S.nextRun(t.schedule, fromMs); if (n == null) return null;
    if (t.limits && t.limits.until && n > Date.parse(t.limits.until)) return null;
    return iso(n);
  }
  _advance(t, now, events, d) {
    if (t.final) return false;
    let ch = false;
    if (t.occ) {
      const occ = t.occ;
      if (occ.status === 'retrying' && !t.paused && occ.retry_at && Date.parse(occ.retry_at) <= now) { occ.status = 'queued'; occ.queued_at = iso(now); occ.retry_at = null; ch = true; }
      if (!t.paused && !occ.manual && t.next_run && Date.parse(t.next_run) <= now) {
        if (occ.status === 'running' || occ.status === 'queued') { t.stats.skipped = (t.stats.skipped || 0) + 1; events.push({ type: 'skipped', task: clone(t), count: 1, why: 'la ejecución anterior sigue en curso' }); t.next_run = this._nextAfter(t, now); ch = true; }
        else { this._close(t, 'superseded', now, events, d); ch = true; }
      }
    }
    if (!t.occ && !t.final && !t.paused && t.next_run && Date.parse(t.next_run) <= now) { this._open(t, now, events, d); ch = true; }
    return ch;
  }
  _finalize(t, final, now, events) { t.final = final; t.next_run = null; t.finalized_at = iso(now); events.push({ type: 'final', task: clone(t), final }); }
  _open(t, now, events, d, { trigger = 'schedule' } = {}) {
    if (trigger !== 'schedule') {
      t.occ = { id: t.id + '@manual-' + iso(now).replace(/\.\d+Z$/, 'Z'), scheduled_at: iso(now), opened_at: iso(now), queued_at: iso(now), attempts: 0, interruptions: 0, extra: 0, status: 'queued', trigger, manual: true, retry_at: null, run_id: null, error: null };
      return;
    }
    const sch = Date.parse(t.next_run); const recurring = t.schedule.kind !== 'once';
    const until = t.limits && t.limits.until ? Date.parse(t.limits.until) : null;
    if (until != null && sch > until) { this._finalize(t, t.stats.completed ? 'completed' : (t.stats.occurrences ? 'failed' : 'expired'), now, events); return; }
    let at = sch; const late = now - sch;
    if (late > GRACE_MS) {
      if (recurring) {
        let count = 1, x = sch;
        for (let i = 0; i < 20000; i++) { const n = S.nextRun(t.schedule, x); if (n == null || n > now) break; x = n; count++; }
        if (t.catchup === 'skip') {
          t.stats.skipped = (t.stats.skipped || 0) + count; t.next_run = this._nextAfter(t, now);
          events.push({ type: 'skipped', task: clone(t), count, why: 'el servidor no estaba disponible a su hora' });
          if (!t.next_run) this._finalize(t, t.stats.completed ? 'completed' : 'expired', now, events);
          return;
        }
        if (count > 1) { t.stats.skipped = (t.stats.skipped || 0) + count - 1; events.push({ type: 'skipped', task: clone(t), count: count - 1, why: 'se pone al día con una sola ejecución' }); }
        at = x;
      } else if (t.catchup === 'skip') { this._finalize(t, 'expired', now, events); return; }
    }
    t.next_run = recurring ? this._nextAfter(t, Math.max(now, at)) : null;
    t.occ = { id: S.occurrenceId(t.id, at), scheduled_at: iso(at), opened_at: iso(now), queued_at: iso(now), attempts: 0, interruptions: 0, extra: 0, status: t.approval ? 'waiting_approval' : 'queued', trigger: 'schedule', retry_at: null, run_id: null, error: null, late_ms: Math.max(0, late) };
    if (t.approval) events.push({ type: 'approval', task: clone(t) });
  }
  _begin(t, now) {
    const occ = t.occ; occ.attempts = (occ.attempts || 0) + 1; occ.status = 'running'; occ.started_at = iso(now); delete occ.kick;
    const run = { id: M.runId(), task_id: t.id, task_name: t.name, kind: t.kind, occurrence_id: occ.id, attempt: occ.attempts, trigger: occ.attempts > 1 ? (occ.last_trigger || 'retry') : occ.trigger, scheduled_at: occ.scheduled_at, queued_at: occ.queued_at || occ.opened_at, started_at: iso(now), finished_at: null, status: 'running',
      provider: null, model: null, error: null, summary: null, artifacts: [], verification: null, goal_satisfied: null, usage: null, steps: 0, tools: 0, rounds: 0,
      lag_ms: occ.trigger === 'schedule' && occ.attempts === 1 ? Math.max(0, now - Date.parse(occ.scheduled_at)) : null, queue_ms: Math.max(0, now - Date.parse(occ.queued_at || occ.opened_at)), duration_ms: null, owner: this.owner, lease_token: this.leaseToken };
    occ.run_id = run.id; t.stats.attempts = (t.stats.attempts || 0) + 1; t.stats.last_run_id = run.id; t.stats.last_run_at = run.started_at;
    return run;
  }
  _close(t, outcome, now, events, d, result = null) {
    const occ = t.occ; if (!occ) return;
    t.last_occ = { id: occ.id, scheduled_at: occ.scheduled_at, attempts: occ.attempts, interruptions: occ.interruptions || 0, outcome, closed_at: iso(now), run_id: occ.run_id, error: occ.error || null, manual: !!occ.manual, trigger: occ.trigger };
    t.occ = null;
    if (outcome === 'completed') { t.stats.occurrences++; t.stats.completed++; events.push({ type: 'success', task: clone(t), result }); }
    else if (outcome === 'failed') { t.stats.occurrences++; t.stats.failed++; events.push({ type: 'failure', task: clone(t), result }); }
    else if (outcome === 'superseded') { t.stats.occurrences++; t.stats.failed++; t.stats.last_error = { code: 'superseded', message: '' }; t.stats.last_status = 'failed'; events.push({ type: 'superseded', task: clone(t) }); }
    else events.push({ type: 'cancelled', task: clone(t) });
    if (outcome === 'completed' && Array.isArray(t.chain) && t.chain.length) this._spawnChain(t, now, events, d, result);
    if (occ.manual) { if (t.final_before) { t.final = t.final_before; delete t.final_before; } return; }
    if (t.schedule.kind === 'once') { this._finalize(t, outcome === 'completed' ? 'completed' : outcome === 'cancelled' ? 'cancelled' : 'failed', now, events); return; }
    if (t.limits && t.limits.max_runs && t.stats.occurrences >= t.limits.max_runs) { this._finalize(t, t.stats.completed ? 'completed' : 'failed', now, events); return; }
    if (!t.next_run) { const n = this._nextAfter(t, now); if (n) t.next_run = n; else this._finalize(t, t.stats.completed ? 'completed' : 'failed', now, events); }
  }
  _spawnChain(t, now, events, d, result) {
    const [head, ...rest] = t.chain; const root = t.root_id || t.id; const step = (t.chain_step || 0) + 1; const rootName = t.root_name || t.name;
    const r = M.createTask({ name: head.name || `${rootName} → paso ${step + 1}`, prompt: head.prompt, schedule: { kind: 'once', run_at: iso(now + (head.delay_seconds || 0) * 1000), tz: t.schedule.tz },
      ai: t.ai, limits: { max_minutes: t.limits.max_minutes, max_steps: t.limits.max_steps, budget_usd: t.limits.budget_usd }, retry: t.retry, catchup: 'run', expect: rest.length ? { type: 'none' } : (t.final_expect || t.expect), notify: t.notify, approval: !!head.approval,
      chain: rest, color: t.color, tags: t.tags, parent_id: root, chain_step: step, chain_prev_result: (result && result.summary) || '' }, { now, by: 'flujo', source: 'chain', tz: t.schedule.tz, allowPast: true, defaults: ST.settings().defaults });
    if (!r.ok) { events.push({ type: 'chain_error', task: clone(t), errors: r.errors }); return; }
    r.task.root_id = root; r.task.root_name = rootName; if (rest.length) r.task.final_expect = t.final_expect || t.expect;   /* la comprobación del flujo viaja hasta el último paso */
    d.tasks.push(r.task); events.push({ type: 'chain', task: clone(r.task) });
  }

  /* ───────── lanzar y cerrar un intento ───────── */
  _launch(task, run) {
    ST.putRun(run);
    this._journal(run, task, { t: 'start', text: `${task.name} · intento ${run.attempt}`, occurrence: run.occurrence_id, trigger: run.trigger, scheduled_at: run.scheduled_at, lag_ms: run.lag_ms });
    this.emit('run', clone(run)); this.emit('tasks', { rev: ST.rev('tasks') });
    const settings = ST.settings();
    if (task.source !== 'diag' && this._wants(task, settings, 'start')) this._notify({ kind: 'start', level: 'info', title: 'Empieza: ' + task.name, text: `Intento ${run.attempt}.`, task_id: task.id, run_id: run.id });
    const prev = ST.listRuns({ task_id: task.id, limit: 60 }).filter((r) => r.occurrence_id === run.occurrence_id && r.id !== run.id).reverse();
    const lastPrev = prev[prev.length - 1] || null; let resume = null;
    if (lastPrev && task.kind === 'agent' && ['interrupted', 'incomplete', 'failed', 'blocked'].includes(lastPrev.status)) { const events = ST.readJournal(lastPrev.id).filter((e) => e.t === 'assistant' || e.t === 'tool_end'); if (events.length) { const aiEv = lastPrev.provider ? null : ST.readJournal(lastPrev.id).find((e) => e.t === 'ai'); resume = { events, provider: lastPrev.provider || (aiEv && aiEv.provider) || null, model: lastPrev.model || (aiEv && aiEv.model) || null }; } }
    const controller = new AbortController();
    const ctx = { now: this.now, settings, signal: controller.signal, journal: (ev) => this._journal(run, task, ev), live: (ev) => this.emit('live', { run_id: run.id, task_id: task.id, ev }),
      previous: prev.map((r) => ({ run_id: r.id, status: r.status, error: r.error, verification: r.verification, summary: r.summary })), resume, ...(this.opts.execCtx || {}) };
    const fl = { controller, taskId: task.id, cancelWhy: null };
    this.inflight.set(run.id, fl);
    fl.promise = (async () => {
      let result;
      try { result = await this.execute(task, run, ctx); }
      catch (e) { console.error('[tasklab] el ejecutor lanzó:', e); result = { status: 'failed', error: M.mkError('internal', String(e && e.message || e)), summary: '' }; }
      try { this._finish(task.id, run.id, result || { status: 'failed', error: M.mkError('internal', 'el ejecutor no devolvió resultado') }); }
      catch (e) { console.error('[tasklab] error al cerrar el intento:', e); this.inflight.delete(run.id); }
    })();
  }
  _journal(run, task, ev) {
    const line = ST.journal(run.id, ev); this.emit('journal', { run_id: run.id, task_id: task.id, ev: line });
    /* el modelo se anota en la ejecución en cuanto se sabe: se ve mientras corre y permite reanudar con el mismo hilo tras un reinicio */
    if (ev && ev.t === 'ai' && ev.provider) { try { ST.putRun({ id: run.id, provider: ev.provider, model: ev.model || null }); this.emit('run', ST.getRun(run.id)); } catch {} }
    return line;
  }
  _finish(taskId, runId, result) {
    const fl = this.inflight.get(runId); this.inflight.delete(runId);
    if (this.stopped) return;
    const now = this.now(); const events = []; let patch = null; let taskAfter = null;
    if (!ST.leaseValid(this.owner, this.leaseToken)) { try { ST.journal(runId, { t: 'notice', text: 'Resultado descartado: este proceso ya no dirige el planificador (otro tomó el relevo).' }); } catch {} return; }
    if (fl && fl.cancelWhy && result.status !== 'completed') result = { ...result, status: 'cancelled', error: M.mkError('cancelled', fl.cancelWhy) };
    const started = ST.getRun(runId);
    patch = { id: runId, status: result.status, finished_at: iso(now), duration_ms: started ? Math.max(0, now - Date.parse(started.started_at)) : null, provider: result.provider || null, model: result.model || null, model_source: result.model_source || null,
      error: result.error || null, summary: result.summary ? String(result.summary).slice(0, 6000) : null, artifacts: result.artifacts || [], verification: result.verification || null, goal_satisfied: result.goal_satisfied ?? null,
      usage: result.usage || null, steps: result.steps || 0, tools: result.tools || 0, rounds: result.rounds || 0, retry_at: null };
    ST.update('tasks', (d) => {
      const t = d.tasks.find((x) => x.id === taskId);
      if (!t || !t.occ || t.occ.run_id !== runId) return false;             /* la tarea se borró o su ocurrencia se sustituyó mientras corría */
      this._settle(t, result, now, events, d, patch); taskAfter = clone(t);
    });
    ST.putRun(patch);
    try { ST.journal(runId, { t: 'end', status: patch.status, text: patch.error ? (M.errInfo(patch.error.code).t + (patch.error.message ? ': ' + patch.error.message : '')) : (patch.summary || '').slice(0, 600), cost: patch.usage ? patch.usage.cost : 0, duration_ms: patch.duration_ms, retry_at: patch.retry_at }); } catch {}
    this.emit('run', ST.getRun(runId)); this.emit('tasks', { rev: ST.rev('tasks') });
    this._mirrorLegacy(ST.getRun(runId), taskAfter);
    this._after(events, ST.getRun(runId));
    this.wake('finish');
  }
  _backoff(t, attempts, err) {
    const list = (t.retry && t.retry.backoff_s) || [60, 300, 900]; let s = list[Math.min(list.length - 1, Math.max(0, attempts - 1))] || 60;
    if (err && err.code === 'rate_limit') s = Math.max(s, 120, Number(err.retry_after_s) || 0);
    return Math.round(s * 1000 * (1 + Math.random() * 0.1));
  }
  _settle(t, result, now, events, d, patch) {
    const occ = t.occ; const max = ((t.retry && t.retry.max_attempts) || 3) + (occ.extra || 0) + Math.min(2, occ.interruptions || 0);
    t.stats.cost_usd = round6((Number(t.stats.cost_usd) || 0) + ((result.usage && Number(result.usage.cost)) || 0));
    t.stats.last_status = result.status; if (result.summary) t.stats.last_summary = String(result.summary).slice(0, 4000);
    t.stats.last_error = result.error ? { code: result.error.code, message: result.error.message } : null;
    occ.error = result.error || null; occ.run_id = patch.id;
    if (result.status === 'completed') { t.stats.last_ok_at = iso(now); this._close(t, 'completed', now, events, d, result); return; }
    if (result.status === 'cancelled') { this._close(t, 'cancelled', now, events, d); return; }
    if (result.status === 'blocked') { occ.status = 'blocked'; occ.blocked_at = iso(now); events.push({ type: 'blocked', task: clone(t) }); return; }
    if (result.status === 'incomplete') {
      if (occ.attempts < max) { occ.status = 'retrying'; occ.retry_at = iso(now + (result.error && result.error.code === 'verification_failed' ? 30000 : 8000)); occ.last_trigger = 'continue'; patch.retry_at = occ.retry_at; events.push({ type: 'retry', task: clone(t) }); }
      else { occ.status = 'incomplete'; events.push({ type: 'incomplete', task: clone(t) }); }
      return;
    }
    if (result.error && result.error.retryable && occ.attempts < max) { occ.status = 'retrying'; occ.retry_at = iso(now + this._backoff(t, occ.attempts, result.error)); occ.last_trigger = 'retry'; patch.retry_at = occ.retry_at; events.push({ type: 'retry', task: clone(t) }); return; }
    this._close(t, 'failed', now, events, d, result);
  }

  /* ───────── avisos ───────── */
  _wants(task, settings, kind) { const n = { ...(settings.notify || {}), ...(task.notify || {}) }; return n[kind] === true; }
  _notify(msg) { if (!this.notifier) return; Promise.resolve().then(() => this.notifier(msg)).catch((e) => console.warn('[tasklab] aviso:', e && e.message)); }
  _after(events, run = null) {
    if (!events.length) return;
    const settings = ST.settings(); this.emit('tasks', { rev: ST.rev('tasks') });
    for (const e of events) {
      const t = e.task; if (!t) continue;
      if (t.source === 'diag') continue;                                   /* las pruebas del sistema no avisan ni dejan rastro */
      const tz = (t.schedule && t.schedule.tz) || settings.tz || 'UTC';
      const base = { task_id: t.id, run_id: run ? run.id : (t.last_occ && t.last_occ.run_id) || null };
      if (e.type === 'success') {
        const text = (e.result && e.result.summary ? String(e.result.summary).slice(0, 700) : 'Hecho.') + (e.result && e.result.verification ? `\n\nComprobado: ${e.result.verification.detail}` : '');
        if (t.kind === 'reminder') { if (settings.notify.reminders !== false) this._notify({ ...base, kind: 'reminder', level: 'info', title: t.name, text: (t.reminder && t.reminder.notes) || 'Recordatorio' }); }
        else if (this._wants(t, settings, 'success')) this._notify({ ...base, kind: 'success', level: 'good', title: 'Completada: ' + t.name, text });
      } else if (e.type === 'failure') { if (this._wants(t, settings, 'failure')) this._notify({ ...base, kind: 'failure', level: 'bad', title: 'Falló: ' + t.name, text: M.explain(t, { now: this.now(), tz }) }); }
      else if (e.type === 'blocked') { if (this._wants(t, settings, 'blocked')) this._notify({ ...base, kind: 'blocked', level: 'warn', title: 'Bloqueada: ' + t.name, text: M.explain(t, { now: this.now(), tz }) }); }
      else if (e.type === 'incomplete') { if (this._wants(t, settings, 'incomplete')) this._notify({ ...base, kind: 'incomplete', level: 'warn', title: 'Incompleta: ' + t.name, text: M.explain(t, { now: this.now(), tz }) }); }
      else if (e.type === 'approval') this._notify({ ...base, kind: 'approval', level: 'warn', title: 'Necesita tu aprobación: ' + t.name, text: 'Ábrela en el Task Lab para aprobarla o rechazarla.' });
      else if (e.type === 'final' && e.final === 'expired') { if (this._wants(t, settings, 'failure')) this._notify({ ...base, kind: 'failure', level: 'warn', title: 'Caducó: ' + t.name, text: 'Se pasó su hora sin llegar a ejecutarse (el servidor no estaba disponible y la tarea tiene «omitir si llega tarde»).' }); }
      this.emit('event', { kind: e.type, task_id: t.id, name: t.name, count: e.count || undefined, why: e.why || undefined });
    }
  }

  /* ───────── recuperación tras reinicio o relevo ───────── */
  _recover(lease) {
    const now = this.now(); const runs = []; let n = 0;
    ST.update('tasks', (d) => {
      for (const t of d.tasks) {
        const occ = t.occ; if (!occ || occ.status !== 'running') continue;
        if (this.inflight.has(occ.run_id)) continue;
        n++; occ.interruptions = (occ.interruptions || 0) + 1; occ.error = M.mkError('interrupted', 'El servidor se reinició durante la ejecución.');
        runs.push({ id: occ.run_id, status: 'interrupted', finished_at: iso(now), error: occ.error });
        if (occ.interruptions > 2) { occ.status = 'incomplete'; occ.error = M.mkError('interrupted', 'Se interrumpió tres veces seguidas: no se reanuda sola para no entrar en un bucle. Pulsa Continuar cuando quieras.', { retryable: false }); t.stats.last_error = { code: 'interrupted', message: occ.error.message }; }
        else { occ.status = 'retrying'; occ.retry_at = iso(now + 3000); occ.last_trigger = 'resume'; }
      }
      if (!n) return false;
    });
    for (const r of runs) { try { const cur = ST.getRun(r.id); if (cur && cur.status === 'running') { ST.putRun(r); ST.journal(r.id, { t: 'end', status: 'interrupted', text: 'El servidor se reinició durante la ejecución. Se retoma desde el último punto guardado.' }); } } catch {} }
    /* intentos «en curso» huérfanos en el índice (sin tarea que los reclame) */
    try { for (const r of ST.listRuns({ status: 'running', limit: 200 })) if (!this.inflight.has(r.id) && !runs.find((x) => x.id === r.id)) ST.putRun({ id: r.id, status: 'interrupted', finished_at: iso(now), error: M.mkError('interrupted') }); } catch {}
    if (n || (lease && lease.took_over)) console.log(`[tasklab] planificador activo (testigo ${this.leaseToken})${n ? ` · ${n} ejecución(es) interrumpida(s) se retoman` : ''}`);
  }
  _purge() {
    const cut = this.now() - TRASH_DAYS * 86400e3;
    try { ST.update('tasks', (d) => { const before = (d.trash || []).length; d.trash = (d.trash || []).filter((t) => Date.parse(t.deleted_at || 0) > cut); if (d.trash.length === before) return false; }); } catch {}
  }
  /** Reanuda sola una tarea bloqueada cuando desaparece la causa (aparece la key, vuelve el modelo, hay saldo). */
  async _unblock() {
    const blocked = ST.peek('tasks').tasks.filter((t) => t.occ && t.occ.status === 'blocked' && !t.paused && !t.final && t.occ.error);
    const ready = [];
    for (const t of blocked) {
      const code = t.occ.error.code; let ok = false;
      try {
        if (['credential_missing', 'no_provider', 'model_missing', 'provider_unknown'].includes(code)) ok = (await AIP.resolve(t.ai, { prefs: ST.settings().ai, live: false })).ok;
        else if (code === 'internal_auth') ok = !!(await EX.internalSecret());
        else if (code === 'model_unavailable' && t.ai && t.ai.provider && t.ai.model) ok = (await AIP.checkModel(t.ai.provider, t.ai.model)).known === true;
        else if (code === 'balance') ok = await this._balanceBack(t);
      } catch {}
      if (ok) ready.push(t.id);
    }
    if (!ready.length) return;
    ST.update('tasks', (d) => { let n = 0; for (const id of ready) { const t = d.tasks.find((x) => x.id === id); if (t && t.occ && t.occ.status === 'blocked') { t.occ.status = 'queued'; t.occ.queued_at = iso(this.now()); t.occ.extra = t.occ.attempts || 0; t.occ.last_trigger = 'unblocked'; n++; } } if (!n) return false; });
    this.emit('tasks', { rev: ST.rev('tasks') }); this.wake('unblock');
  }
  /* saldo del Bytgon API Router: consulta gratuita a /v1/me, como mucho cada 10 minutos por tarea */
  async _balanceBack(t) {
    const r = await AIP.resolve(t.ai, { prefs: ST.settings().ai, live: false }); if (!r.ok || r.provider !== 'bytgon_router') return false;
    const last = this._balAt || (this._balAt = new Map()); const now = this.now(); if (now - (last.get(t.id) || 0) < 10 * 60000) return false; last.set(t.id, now);
    const base = String(process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').replace(/\/+$/, '');
    const key = String(process.env.BYTGON_ROUTER_API_KEY || '').split(/[\n,;]+/)[0].trim(); if (!key) return false;
    try {
      const res = await fetch(base + '/me', { headers: { Authorization: 'Bearer ' + key, 'x-bytgon-source': 'bytgon-tasklab' }, signal: AbortSignal.timeout(8000) }); if (!res.ok) return false;
      const j = await res.json(); const remaining = Number(j.remaining ?? j.balance); if (!Number.isFinite(remaining)) return false;
      const m = /reservar\s+([\d.,]+)/i.exec(String(t.occ.error.message || '')); const need = m ? parseFloat(m[1].replace(/\./g, '').replace(',', '.')) || parseFloat(m[1].replace(',', '.')) : 0;
      return remaining > Math.max(0.05, need * 1.05);
    } catch { return false; }
  }

  /* ───────── formato antiguo: importación y espejo ───────── */
  _legacyFile() { return path.join(ROOT(), '.skills', 'scheduled.json'); }
  /** Importa lo que haya en .skills/scheduled.json (paneles sin recargar, copias antiguas) y deja el archivo vacío y sin keys. */
  _importLegacy(force = false) {
    if (process.env.TASKLAB_NO_LEGACY === '1') return null;
    const file = this._legacyFile(); let key = null;
    try { const st = fs.statSync(file); key = st.mtimeMs + ':' + st.size; } catch { this.legacyKey = null; return null; }
    if (!force && key === this.legacyKey) return null;
    this.legacyKey = key;
    let raw; try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw && raw.tasks) ? raw.tasks : []);
    const meta = (!Array.isArray(raw) && raw && (raw._meta || raw.meta)) || {};
    if (!list.length) return null;
    if (list.every((lt) => lt && lt.status === 'running' && lt.updated_at && this.now() - Date.parse(lt.updated_at) < 10 * 60000)) { this.legacyKey = undefined; return null; }   /* solo quedan las que el antiguo aún ejecuta: se mira de nuevo en el próximo despertar */
    const now = this.now(); const settings = ST.settings(); const report = { imported: 0, skipped: 0, keys_added: [], notes: [] }; const busy = [];
    const keyBag = {};
    ST.update('tasks', (d) => {
      const have = new Set(d.tasks.map((t) => t.id).concat((d.trash || []).map((t) => t.id)));
      for (const lt of list) {
        if (!lt || typeof lt !== 'object') continue;
        if (lt.id && have.has(lt.id)) { report.skipped++; continue; }
        /* ventana «actualizado sin reiniciar»: el planificador ANTIGUO (aún en memoria) puede estar ejecutando esta tarea ahora mismo.
           No se importa hasta que la suelte: importarla ya la ejecutaría dos veces. */
        if (lt.status === 'running' && lt.updated_at && now - Date.parse(lt.updated_at) < 10 * 60000) { busy.push(lt); continue; }
        const r = M.fromLegacy(lt, { now, tz: settings.tz || S.systemTz(), defaults: settings.defaults });
        if (!r.task) { report.notes.push(`${lt.name || lt.id || '?'}: ${r.notes.join('; ')}`); continue; }
        d.tasks.push(r.task); have.add(r.task.id); report.imported++;
        if (r.notes.length) report.notes.push(`${r.task.name}: ${r.notes.join('; ')}`);
        if (!r.task.final && !r.task.paused) Object.assign(keyBag, { ...M.legacyKeys(lt), ...keyBag });
      }
      d.meta.legacy = { ...(d.meta.legacy || {}), last_import_at: iso(now), imported: ((d.meta.legacy && d.meta.legacy.imported) || 0) + report.imported };
    });
    /* keys que una tarea ACTIVA llevaba copiadas y que el servidor no tiene: pasan al almacén de keys (.env), no se pierden */
    for (const [prov, k] of Object.entries(keyBag)) { try { if (!AIP.hasKey(prov)) { vault.add(prov, k, { label: 'migrada desde una tarea programada', by: 'tasklab' }); report.keys_added.push(prov); } } catch (e) { report.notes.push(`key de ${prov}: ${e.message}`); } }
    /* copia de lo importado SIN secretos + archivo antiguo vacío (también sin secretos) */
    try {
      const dir = path.join(ST.dataDir(), 'legacy'); fs.mkdirSync(dir, { recursive: true });
      ST.atomicWrite(path.join(dir, 'scheduled-' + iso(now).replace(/[:.]/g, '-') + '.json'), JSON.stringify({ _meta: meta, tasks: M.scrubSecrets(list) }, null, 1));
      ST.atomicWrite(file, JSON.stringify({ _meta: { ...M.scrubSecrets(meta), tick_lock: undefined, migrated_to: 'data/tasklab', migrated_at: iso(now), engine: 'tasklab-' + TL_ENGINE_BUILD, last_tick_at: iso(now), last_tick_src: 'tasklab' }, tasks: busy }, null, 2));
      try { const st = fs.statSync(file); this.legacyKey = st.mtimeMs + ':' + st.size; } catch {}
      const arch = path.join(ROOT(), '.skills', 'scheduled-archive.json');
      if (fs.existsSync(arch)) { try { const a = JSON.parse(fs.readFileSync(arch, 'utf8')); const clean = M.scrubSecrets(a); if (JSON.stringify(clean) !== JSON.stringify(a)) ST.atomicWrite(arch, JSON.stringify(clean, null, 1)); } catch {} }
    } catch (e) { report.notes.push('copia del archivo antiguo: ' + e.message); }
    this._importLegacyLog();
    if (busy.length) this.legacyKey = undefined;
    if (report.imported || report.keys_added.length) console.log(`[tasklab] formato antiguo: ${report.imported} tarea(s) importada(s)${report.skipped ? `, ${report.skipped} ya estaban` : ''}${report.keys_added.length ? ` · keys pasadas al almacén: ${report.keys_added.join(', ')}` : ''}`);
    this.emit('tasks', { rev: ST.rev('tasks') });
    return report;
  }
  _importLegacyLog() {
    try {
      if (ST.peek('tasks').meta.legacy && ST.peek('tasks').meta.legacy.log_imported) return;
      const f = path.join(ROOT(), '.skills', 'scheduled.log.json'); if (!fs.existsSync(f)) return;
      const log = JSON.parse(fs.readFileSync(f, 'utf8')); if (!Array.isArray(log)) return;
      const rows = log.filter((l) => l && l.id && !String(l.id).startsWith('_') && l.at).slice(0, 300).map((l, i) => ({ id: 'run_old' + Date.parse(l.at).toString(36) + i.toString(36), task_id: l.id, task_name: l.name || '', kind: 'agent', occurrence_id: l.id + '@' + l.at, attempt: Number(l.run_count) || 1, trigger: l.src || 'schedule', scheduled_at: l.at, queued_at: l.at, started_at: l.at, finished_at: l.at, status: l.ok ? 'completed' : 'failed', error: l.ok ? null : { code: 'internal', message: String(l.error || '').slice(0, 600), retryable: false }, summary: l.summary || null, legacy: true }));
      if (rows.length) ST.update('runs', (d) => { const have = new Set(d.runs.map((r) => r.id)); for (const r of rows) if (!have.has(r.id)) d.runs.push(r); d.runs.sort((a, b) => String(b.started_at || '').localeCompare(String(a.started_at || ''))); });
      ST.update('tasks', (d) => { d.meta.legacy = { ...(d.meta.legacy || {}), log_imported: true }; });
    } catch (e) { console.warn('[tasklab] registro antiguo:', e && e.message); }
  }
  /* espejo mínimo para quien aún lee los archivos antiguos (pulso de actividad de Memoria viva) */
  _mirrorLegacy(run, task) {
    if (process.env.TASKLAB_NO_LEGACY === '1' || !run || (task && task.source === 'diag')) return;
    try {
      const f = path.join(ROOT(), '.skills', 'scheduled.log.json'); let log = []; try { log = JSON.parse(fs.readFileSync(f, 'utf8')); if (!Array.isArray(log)) log = []; } catch {}
      log.unshift({ id: run.task_id, name: run.task_name, at: run.finished_at || run.started_at, ok: run.status === 'completed', error: run.error ? (M.errInfo(run.error.code).t + (run.error.message ? ': ' + run.error.message : '')).slice(0, 600) : null, summary: run.summary ? String(run.summary).slice(0, 300) : null, next_run: task ? (task.next_run || (task.occ && task.occ.retry_at) || null) : null, run_count: task ? task.stats.attempts : run.attempt, src: 'tasklab', run_id: run.id, status: run.status });
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(log.slice(0, 400), null, 2));
      const lf = this._legacyFile(); let j = null; try { j = JSON.parse(fs.readFileSync(lf, 'utf8')); } catch {}
      if (j && !Array.isArray(j) && Array.isArray(j.tasks) && !j.tasks.length) { j._meta = { ...(j._meta || {}), last_tick_at: iso(this.now()), last_tick_src: 'tasklab' }; fs.writeFileSync(lf, JSON.stringify(j, null, 2)); try { const st = fs.statSync(lf); this.legacyKey = st.mtimeMs + ':' + st.size; } catch {} }
    } catch {}
  }

  /* ───────── órdenes ───────── */
  _mut(id, fn) {
    let out = null; const events = [];
    ST.update('tasks', (d) => { const t = d.tasks.find((x) => x.id === id); if (!t) throw new TaskLabError('Esa tarea ya no existe', 404); out = fn(t, d, events); if (out === false) return false; t.updated_at = iso(this.now()); });
    this._after(events); this.emit('tasks', { rev: ST.rev('tasks') }); this.wake('command');
    return this.getTask(id);
  }
  _ctx(ctx = {}) { const s = ST.settings(); return { now: this.now(), by: ctx.by || 'usuario', tz: ctx.tz || s.tz || S.systemTz(), defaults: s.defaults, source: ctx.source || 'tasklab' }; }
  createTask(input, ctx = {}) {
    const c = this._ctx(ctx); const r = M.createTask(input, c);
    if (!r.ok) throw new TaskLabError(r.errors.join(' · '), 400, { errors: r.errors, warnings: r.warnings });
    let replaced = false;
    ST.update('tasks', (d) => {
      /* mismo nombre exacto = actualizar la definición (así lo hacía schedule_task); el historial de la anterior se conserva */
      const i = ctx.upsertByName ? d.tasks.findIndex((t) => t.name === r.task.name && !t.final && t.source !== 'chain') : -1;
      if (i >= 0) { const old = d.tasks[i]; r.task.id = old.id; r.task.created_at = old.created_at; r.task.created_by = old.created_by; r.task.stats = old.stats; r.task.last_occ = old.last_occ; r.task.rev = (old.rev || 1) + 1; if (old.occ && old.occ.status === 'running') r.task.occ = old.occ; d.tasks[i] = r.task; replaced = true; }
      else { if (d.tasks.some((t) => t.id === r.task.id)) r.task.id = M.taskId(); d.tasks.push(r.task); }
    });
    this.emit('tasks', { rev: ST.rev('tasks') }); this.wake('create');
    return { task: this.getTask(r.task.id), warnings: r.warnings, replaced };
  }
  updateTask(id, patch, ctx = {}) {
    const c = this._ctx(ctx); let warnings = [];
    const p = { ...(patch || {}) }; const en = p.enabled; delete p.enabled;
    const out = this._mut(id, (t, d, events) => {
      const r = M.editTask(t, p, c);
      if (!r.ok) throw new TaskLabError(r.errors.join(' · '), 400, { errors: r.errors });
      warnings = r.warnings;
      Object.assign(t, r.task);
      if (r.scheduleChanged) {
        if (t.occ && t.occ.status !== 'running') t.occ = null;                 /* la cita abierta era del horario viejo */
        if (t.final) { t.final = null; delete t.finalized_at; }                /* cambiar el horario de una tarea terminada la vuelve a programar: su historial se conserva */
        t.next_run = t.paused ? null : M.firstRun(t.schedule, c.now);
      } else if (!t.final && !t.paused && !t.next_run && !t.occ) t.next_run = M.firstRun(t.schedule, c.now);
      if (t.limits.until && t.next_run && Date.parse(t.next_run) > Date.parse(t.limits.until) && !t.occ) this._finalize(t, t.stats.completed ? 'completed' : 'expired', c.now, events);
    });
    if (en === false) return { task: this.pauseTask(id, ctx), warnings };
    if (en === true && out.paused) return { task: this.resumeTask(id, ctx), warnings };
    return { task: out, warnings };
  }
  pauseTask(id, ctx = {}, { stop = false, reason = '' } = {}) {
    const out = this._mut(id, (t) => { if (t.final) throw new TaskLabError('Esa tarea ya terminó: no hay nada que pausar'); t.paused = { at: iso(this.now()), by: ctx.by || 'usuario', reason: reason || 'pausada por ti' }; t.enabled = false; });
    if (stop) this.cancelRun(id, ctx, 'pausada y detenida por ti');
    return this.getTask(id) || out;
  }
  resumeTask(id, ctx = {}) {
    return this._mut(id, (t, d, events) => {
      if (t.final) throw new TaskLabError('Esa tarea ya terminó. Usa «Reintentar» o «Reprogramar».');
      const now = this.now(); if (t.limits && t.limits.until && Date.parse(t.limits.until) <= now) throw new TaskLabError('Su fecha de «hasta» ya pasó: edítala antes de reanudar.');
      t.paused = null; t.enabled = true;
      if (!t.occ) { t.next_run = M.firstRun(t.schedule, now); if (!t.next_run) this._finalize(t, t.stats.completed ? 'completed' : 'expired', now, events); }
    });
  }
  /** Ejecuta ya. Si hay una cita abierta, la reintenta ahora; si no, crea una ejecución adicional (no altera el horario). */
  runNow(id, ctx = {}) {
    return this._mut(id, (t, d) => {
      const now = this.now();
      if (t.occ && t.occ.status === 'running') throw new TaskLabError('Ya se está ejecutando', 409);
      if (t.occ) { t.occ.status = 'queued'; t.occ.queued_at = iso(now); t.occ.retry_at = null; t.occ.extra = t.occ.attempts || 0; t.occ.last_trigger = 'manual'; t.occ.kick = true; return; }
      if (t.final) { t.final_before = t.final; t.final = null; }
      this._open(t, now, [], d, { trigger: 'manual' });
    });
  }
  /** Reintenta: la cita abierta (bloqueada, incompleta, en espera) o, si ya se cerró mal, la MISMA cita reabierta. */
  retryTask(id, ctx = {}) {
    return this._mut(id, (t) => {
      const now = this.now();
      if (t.occ && t.occ.status === 'running') throw new TaskLabError('Ya se está ejecutando', 409);
      /* un reintento pedido por ti estrena un cupo completo de intentos automáticos */
      if (t.occ) { t.occ.status = 'queued'; t.occ.queued_at = iso(now); t.occ.retry_at = null; t.occ.extra = t.occ.attempts || 0; t.occ.interruptions = 0; t.occ.last_trigger = 'manual'; if (t.paused) { t.paused = null; t.enabled = true; } return; }
      const lo = t.last_occ;
      if (!lo || lo.outcome === 'completed') throw new TaskLabError('No hay ninguna ejecución fallida que reintentar. Usa «Ejecutar ahora».');
      if (t.final) { if (lo.manual) t.final_before = t.final; t.final = null; delete t.finalized_at; }
      if (lo.outcome === 'failed' || lo.outcome === 'superseded') { t.stats.occurrences = Math.max(0, t.stats.occurrences - 1); t.stats.failed = Math.max(0, t.stats.failed - 1); }
      /* se reabre LA MISMA cita (mismo id): el registro de efectos ya hechos sigue valiendo y el historial se conserva */
      t.occ = { id: lo.id, scheduled_at: lo.scheduled_at, opened_at: iso(now), queued_at: iso(now), attempts: lo.attempts || 0, interruptions: 0, extra: lo.attempts || 0, status: 'queued', trigger: lo.trigger || 'schedule', last_trigger: 'manual', manual: !!lo.manual, retry_at: null, run_id: lo.run_id, error: null };
      if (t.paused) { t.paused = null; t.enabled = true; }
    });
  }
  approve(id, ok, ctx = {}) {
    return this._mut(id, (t, d, events) => {
      if (!t.occ || t.occ.status !== 'waiting_approval') throw new TaskLabError('Esa tarea no está esperando aprobación');
      if (ok) { t.occ.status = 'queued'; t.occ.queued_at = iso(this.now()); t.occ.approved_by = ctx.by || 'usuario'; }
      else { t.occ.error = M.mkError('cancelled', 'rechazada por ti'); this._close(t, 'cancelled', this.now(), events, d); }
    });
  }
  /** Cancela la ejecución en curso (o la cita abierta). La tarea recurrente sigue con su siguiente cita. */
  cancelRun(id, ctx = {}, why = 'cancelada por ti') {
    for (const [runId, fl] of this.inflight) if (fl.taskId === id) { fl.cancelWhy = why; try { fl.controller.abort(); } catch {} try { ST.journal(runId, { t: 'notice', text: 'Cancelación pedida: ' + why }); } catch {} return this.getTask(id); }
    return this._mut(id, (t, d, events) => { if (!t.occ) return false; t.occ.error = M.mkError('cancelled', why); this._close(t, 'cancelled', this.now(), events, d); });
  }
  /** Reprograma: «una vez» cambia su fecha (y se reabre si ya había terminado, conservando el historial); recurrente = desplaza solo la próxima cita. */
  moveTask(id, runAt, ctx = {}) {
    const when = Date.parse(runAt); if (!Number.isFinite(when)) throw new TaskLabError('Fecha no válida');
    return this._mut(id, (t) => {
      const now = this.now(); if (when < now - 90000) throw new TaskLabError('Esa fecha ya ha pasado');
      if (t.occ && t.occ.status === 'running') throw new TaskLabError('Espera a que termine la ejecución en curso (o cancélala) antes de reprogramar', 409);
      if (t.schedule.kind === 'once') { t.schedule = { ...t.schedule, run_at: iso(when) }; t.final = null; delete t.finalized_at; t.occ = null; }
      else if (t.final) throw new TaskLabError('Esa serie ya terminó: edita su horario o sus límites.');
      t.next_run = iso(when); t.paused = null; t.enabled = true;
    });
  }
  skipNext(id) { return this._mut(id, (t, d, events) => { if (t.schedule.kind === 'once' || !t.next_run) throw new TaskLabError('No hay una próxima cita que saltar'); t.stats.skipped = (t.stats.skipped || 0) + 1; const n = this._nextAfter(t, Date.parse(t.next_run)); if (n) t.next_run = n; else this._finalize(t, t.stats.completed ? 'completed' : 'expired', this.now(), events); }); }
  deleteTask(id, ctx = {}) {
    for (const [, fl] of this.inflight) if (fl.taskId === id) { fl.cancelWhy = 'tarea eliminada'; try { fl.controller.abort(); } catch {} }
    let gone = null;
    ST.update('tasks', (d) => { const i = d.tasks.findIndex((t) => t.id === id); if (i < 0) throw new TaskLabError('Esa tarea ya no existe', 404); [gone] = d.tasks.splice(i, 1); gone.deleted_at = iso(this.now()); gone.deleted_by = ctx.by || 'usuario'; gone.occ = null; d.trash = [gone, ...(d.trash || [])].slice(0, 200); });
    this.emit('tasks', { rev: ST.rev('tasks') }); this.wake('delete');
    return M.publicTask(gone, { now: this.now() });
  }
  restoreTask(id) {
    ST.update('tasks', (d) => { const i = (d.trash || []).findIndex((t) => t.id === id); if (i < 0) throw new TaskLabError('No está en la papelera', 404); const [t] = d.trash.splice(i, 1); delete t.deleted_at; delete t.deleted_by; if (!t.final) { t.paused = { at: iso(this.now()), by: 'papelera', reason: 'recuperada de la papelera: revísala y reanúdala' }; t.enabled = false; t.next_run = null; } d.tasks.push(t); });
    this.emit('tasks', { rev: ST.rev('tasks') }); return this.getTask(id);
  }
  /** Borra del todo una tarea de prueba (y sus ejecuciones). Solo para source:'diag'. */
  purgeTask(id) {
    for (const [, fl] of this.inflight) if (fl.taskId === id) { fl.cancelWhy = 'prueba retirada'; try { fl.controller.abort(); } catch {} }
    let ok = false;
    ST.update('tasks', (d) => { const i = d.tasks.findIndex((t) => t.id === id && t.source === 'diag'); if (i < 0) return false; d.tasks.splice(i, 1); ok = true; });
    if (!ok) return false;
    try { const ids = ST.listRuns({ task_id: id, limit: 500 }).map((r) => r.id); ST.update('runs', (d) => { d.runs = d.runs.filter((r) => r.task_id !== id); }); for (const rid of ids) { try { fs.rmSync(path.join(ST.dataDir(), 'runs', rid + '.jsonl'), { force: true }); fs.rmSync(path.join(ST.dataDir(), 'artifacts', rid), { recursive: true, force: true }); } catch {} } } catch {}
    this.emit('tasks', { rev: ST.rev('tasks') }); return true;
  }
  duplicateTask(id, ctx = {}) {
    const src = ST.peek('tasks').tasks.find((t) => t.id === id); if (!src) throw new TaskLabError('Esa tarea ya no existe', 404);
    const now = this.now(); const sched = { ...src.schedule }; if (sched.kind === 'once' && Date.parse(sched.run_at) < now + 60000) sched.run_at = iso(now + 3600e3); if (sched.kind === 'interval') delete sched.anchor;
    return this.createTask({ ...clone(src), id: undefined, name: src.name + ' (copia)', schedule: sched, enabled: false, max_runs: src.limits.max_runs, until: null, limits: { ...src.limits, until: null } }, ctx);
  }

  /* ───────── consultas ───────── */
  listTasks({ tz = null, diag = false } = {}) { const now = this.now(); return ST.peek('tasks').tasks.filter((t) => diag || t.source !== 'diag').map((t) => M.publicTask(t, { now, tz })); }
  getTask(id, { tz = null } = {}) { const t = ST.peek('tasks').tasks.find((x) => x.id === id); return t ? M.publicTask(t, { now: this.now(), tz }) : null; }
  findTask(q) { const s = String(q || '').trim(); if (!s) return null; const list = ST.peek('tasks').tasks; const t = list.find((x) => x.id === s) || list.find((x) => x.name === s) || list.find((x) => x.name.toLowerCase() === s.toLowerCase()); return t ? M.publicTask(t, { now: this.now() }) : null; }
  trash() { return clone(ST.peek('tasks').trash || []).map((t) => ({ id: t.id, name: t.name, kind: t.kind, deleted_at: t.deleted_at, schedule_text: S.describe(t.schedule) })); }
  status() {
    const tasks = ST.peek('tasks').tasks.filter((t) => t.source !== 'diag'); const by = {}; for (const t of tasks) { const s = M.stateOf(t); by[s] = (by[s] || 0) + 1; }
    const recent = ST.listRuns({ limit: 200 }).filter((r) => !r.legacy && typeof r.lag_ms === 'number'); const lags = recent.map((r) => r.lag_ms).sort((a, b) => a - b);
    const pct = (p) => (lags.length ? lags[Math.min(lags.length - 1, Math.floor(lags.length * p))] : null);
    let next = null; for (const t of tasks) { if (t.final || t.paused) continue; const c = (t.occ && t.occ.retry_at) || t.next_run; if (c && (!next || c < next.at)) next = { at: c, task_id: t.id, name: t.name }; }
    return { build: TL_ENGINE_BUILD, resident: true, started: this.started, active: this.active, owner: this.owner, lease: ST.leaseInfo(), started_at: this.startedAt, last_wake: this.lastWake, next_wake_at: this.nextWakeAt, wakes: this.wakes,
      concurrency: this._concurrency(), running: [...this.inflight.entries()].map(([run_id, f]) => ({ run_id, task_id: f.taskId })), queued: tasks.filter((t) => t.occ && t.occ.status === 'queued').length,
      tasks: { total: tasks.length, ...by }, next, lag_ms: { samples: lags.length, p50: pct(0.5), p95: pct(0.95), max: lags.length ? lags[lags.length - 1] : null }, last_error: this.lastError, pid: process.pid, uptime_s: Math.round(process.uptime()) };
  }
}

/* ───────── instancia única del proceso ───────── */
const G = globalThis;
export function getEngine(opts) { if (!G.__bytgonTaskLab || G.__bytgonTaskLab.stopped) G.__bytgonTaskLab = new Engine(opts || {}); return G.__bytgonTaskLab; }
/** Arranca el planificador residente (idempotente). Lo llama server.js al escuchar y, por si acaso, la API en su primera petición. */
export function start(opts) {
  const e = getEngine(opts); if (e.started) return e;
  e.start();
  if (!G.__bytgonTaskLabSignals) {
    G.__bytgonTaskLabSignals = true;
    const bye = (sig) => { try { G.__bytgonTaskLab && G.__bytgonTaskLab.shutdown(); } catch {} if (process.listenerCount(sig) <= 1) process.exit(0); };
    try { process.once('SIGTERM', () => bye('SIGTERM')); process.once('SIGINT', () => bye('SIGINT')); } catch {}
  }
  console.log(`[tasklab] planificador residente en marcha (v${TL_ENGINE_BUILD}) · ${ST.peek('tasks').tasks.length} tarea(s) · datos en ${ST.dataDir()}`);
  return e;
}
export const isLocalTree = () => { try { if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY) return false; return true; } catch { return true; } };
export default { TL_ENGINE_BUILD, Engine, TaskLabError, getEngine, start, isLocalTree };
