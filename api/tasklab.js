// /api/tasklab.js — 🐲 Bytgon · Task Lab 2 (v202) · API
// =====================================================================
// La API del Task Lab nuevo: tareas, ejecuciones con su diario, notas, avisos, ajustes, diagnóstico y un canal en vivo
// (SSE). Responde al instante: crear o lanzar una tarea NUNCA espera a que termine el trabajo (eso lo hace el
// planificador residente, lib/tl-engine.js) — { ok, task } y a seguir.
//
//   GET  ?action=state                      todo lo que pinta la pantalla (tareas, últimas ejecuciones, proveedores, salud…)
//   GET  ?action=events[&watch=<run>]       canal en vivo (text/event-stream): tasks · run · journal · live · notify · scheduler
//   GET  ?action=runs|run|artifact|notes|inbox|settings|providers|models|health|trash|export|push_key|ics_url
//   POST {action:'create'|'update'|'delete'|'restore'|'duplicate'|'pause'|'resume'|'run'|'retry'|'cancel'|'move'|'skip'|'approve'}
//   POST {action:'preview'|'check_model'|'settings'|'note_save'|'note_delete'|'note_restore'|'inbox_read'|'push_subscribe'|
//         'push_unsubscribe'|'notify_test'|'diag'|'import_local'}
// Autenticación: la del panel (Firebase / Pase de Casa) o el secreto interno. Ninguna respuesta lleva API keys: las
// tareas no las guardan.
// =====================================================================
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import ST from '../lib/tl-store.js';
import M from '../lib/tl-model.js';
import N from '../lib/tl-notify.js';
import NOTES from '../lib/tl-notes.js';
import DIAG from '../lib/tl-diag.js';
import AIP from '../lib/ai-providers.js';
import S from '../assets/tasklab/tl-schedule.js';
import { start as startEngine, TaskLabError, TL_ENGINE_BUILD } from '../lib/tl-engine.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };
export const TASKLAB_API_BUILD = '202.0';

const json = (res, status, body) => { if (res.headersSent) return; res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
async function auth(req) {
  const cs = process.env.CRON_SECRET || ''; const got = req.headers['x-cron-secret'] || '';
  if (cs && got && safeEq(got, cs)) return { email: 'cron@system', internal: true };
  const a = await verifyFirebaseHeaderOrThrow(req);
  return { email: a.email || 'local@bytgon' };
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 4 * 1024 * 1024) throw new TaskLabError('Petición demasiado grande', 413); chunks.push(c); }
  const s = Buffer.concat(chunks).toString('utf8'); if (!s) return {};
  try { return JSON.parse(s); } catch { throw new TaskLabError('JSON no válido', 400); }
}
const publicSettings = () => { const s = ST.settings(); const { ics_token, ...rest } = s; return rest; };
const origin = (req) => { const pub = String(process.env.BYTGON_PUBLIC_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, ''); if (pub) return pub; const host = req.headers['x-forwarded-host'] || req.headers.host || ''; return host ? ((req.headers['x-forwarded-proto'] || 'https') + '://' + host) : ''; };

async function state(engine, tz, req) {
  const settings = publicSettings(); const tasksDoc = ST.peek('tasks');
  return { ok: true, build: TASKLAB_API_BUILD, engine_build: TL_ENGINE_BUILD, now: new Date().toISOString(), server_tz: S.systemTz(), tz, settings,
    providers: await AIP.status({ prefs: settings.ai, live: 'cached' }), scheduler: engine.status(), boot: !!globalThis.__bytgonTaskLabBoot, agent_build: globalThis.__bytgonAdminAiBuild || null,
    tasks: engine.listTasks({ tz }), runs: ST.listRuns({ limit: 120 }), inbox: { unread: N.unreadCount(), items: N.inbox({ limit: 40 }) },
    notes: NOTES.list({}), note_tags: NOTES.allTags(), trash: { tasks: engine.trash(), notes: NOTES.trash() }, legacy: tasksDoc.meta.legacy || null, rev: { tasks: tasksDoc.rev, notes: ST.rev('notes') },
    labels: { states: M.STATE_LABEL, runs: M.RUN_LABEL, errors: Object.fromEntries(Object.entries(M.ERRORS).map(([k, v]) => [k, { t: v.t, hint: v.hint }])) } };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  let who;
  try { who = await auth(req); } catch (e) { return json(res, 401, { ok: false, error: String(e && e.message || 'No autorizado') }); }
  let body = {};
  try { if (req.method === 'POST') body = await readBody(req); } catch (e) { return json(res, e.status || 400, { ok: false, error: e.message }); }
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const action = String(body.action || q.action || 'state');
  const tzRaw = String(body.tz || q.tz || req.headers['x-tz'] || ''); const stz = ST.settings().tz;
  const tz = S.isValidTz(tzRaw) ? tzRaw : (S.isValidTz(stz) ? stz : S.systemTz());
  const ctx = { by: who.email, tz, source: who.internal ? 'agent' : 'tasklab' };
  try {
    const engine = startEngine();

    /* ───── canal en vivo ───── */
    if (action === 'events') {
      const watch = String(q.watch || '') || null;
      res.statusCode = 200; res.setHeader('Content-Type', 'text/event-stream; charset=utf-8'); res.setHeader('Cache-Control', 'no-cache, no-transform'); res.setHeader('Connection', 'keep-alive'); res.setHeader('X-Accel-Buffering', 'no');
      try { res.flushHeaders && res.flushHeaders(); } catch {}
      const send = (ev, data) => { try { res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`); } catch {} };
      send('hello', { build: TASKLAB_API_BUILD, rev: ST.rev('tasks'), scheduler: engine.status() });
      const off = engine.on((ev) => { if (ev.type === 'journal' || ev.type === 'live') { if (!watch || ev.data.run_id !== watch) return; } send(ev.type, ev.data); });
      const hb = setInterval(() => { try { res.write(`: ping ${Date.now()}\n\n`); } catch {} }, 20000);
      const bye = () => { clearInterval(hb); off(); try { res.end(); } catch {} };
      res.on('close', bye);
      return;
    }

    /* ───── lecturas ───── */
    if (action === 'state') return json(res, 200, await state(engine, tz, req));
    if (action === 'tasks') return json(res, 200, { ok: true, tasks: engine.listTasks({ tz }), rev: ST.rev('tasks') });
    if (action === 'task') { const t = engine.getTask(String(q.id || body.id || ''), { tz }); return t ? json(res, 200, { ok: true, task: t, runs: ST.listRuns({ task_id: t.id, limit: 50 }), effects: t.occ || t.last_occ ? (await import('../lib/tl-effects.js')).default.summary((t.occ || t.last_occ).id) : [] }) : json(res, 404, { ok: false, error: 'Esa tarea ya no existe' }); }
    if (action === 'runs') return json(res, 200, { ok: true, runs: ST.listRuns({ task_id: q.task_id || null, status: q.status || null, limit: Number(q.limit) || 100, before: q.before || null }) });
    if (action === 'run') { const r = ST.getRun(String(q.id || body.id || '')); if (!r) return json(res, 404, { ok: false, error: 'Esa ejecución ya no existe' }); return json(res, 200, { ok: true, run: r, events: ST.readJournal(r.id, { since: Number(q.since) || 0 }), task: engine.getTask(r.task_id, { tz }) }); }
    if (action === 'artifact') { const txt = ST.readArtifact(String(q.ref || '')); return txt == null ? json(res, 404, { ok: false, error: 'No existe' }) : json(res, 200, { ok: true, ref: q.ref, content: txt.slice(0, 2_000_000), truncated: txt.length > 2_000_000 }); }
    if (action === 'notes') return json(res, 200, { ok: true, notes: NOTES.list({ archived: q.archived === '1', q: q.q || '', tag: q.tag || '' }), tags: NOTES.allTags(), trash: NOTES.trash(), rev: ST.rev('notes') });
    if (action === 'inbox') return json(res, 200, { ok: true, unread: N.unreadCount(), items: N.inbox({ limit: Number(q.limit) || 100 }) });
    if (action === 'settings' && req.method === 'GET') return json(res, 200, { ok: true, settings: publicSettings(), channels: await N.channelsStatus() });
    if (action === 'providers') return json(res, 200, { ok: true, ...(await AIP.status({ prefs: ST.settings().ai, live: q.live === '1' ? true : 'cached' })) });
    if (action === 'models') { const r = await AIP.listModels(String(q.provider || ''), { fresh: q.fresh === '1' }); const d = r.ok ? await AIP.defaultModel(String(q.provider || ''), { prefs: ST.settings().ai }) : { model: '' }; return json(res, 200, { ok: r.ok, provider: AIP.canonical(q.provider), models: r.models, default: d.model, error: r.error || undefined }); }
    if (action === 'health') return json(res, 200, { ok: true, ...(await DIAG.health(engine)) });
    if (action === 'trash') return json(res, 200, { ok: true, tasks: engine.trash(), notes: NOTES.trash() });
    if (action === 'export') { res.setHeader('Content-Disposition', 'attachment; filename="bytgon-tasklab-' + new Date().toISOString().slice(0, 10) + '.json"'); return json(res, 200, { exported_at: new Date().toISOString(), build: TASKLAB_API_BUILD, note: 'Sin API keys: las tareas no las guardan.', tasks: engine.listTasks({ tz }), notes: NOTES.list({}).concat(NOTES.list({ archived: true })), runs: ST.listRuns({ limit: 500 }), settings: publicSettings() }); }
    if (action === 'push_key') return json(res, 200, { ok: true, publicKey: (await N.vapidKeys()).publicKey, devices: N.subscriptions().length });
    if (action === 'ics_url') { const o = origin(req); const tk = ST.icsToken({ rotate: body.rotate === true || q.rotate === '1' }); const url = o + '/api/admin-calendar?action=ics&token=' + encodeURIComponent(tk); return json(res, 200, { ok: true, url, webcal: url.replace(/^https?:/, 'webcal:') }); }

    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Esa acción necesita POST' });

    /* ───── tareas ───── */
    if (action === 'preview') { const v = S.validateSchedule(body.schedule, { tz: (body.schedule && body.schedule.tz) || tz, preview: Math.min(12, Number(body.count) || 5), allowPast: body.allow_past === true }); const z = (v.schedule && v.schedule.tz) || tz; return json(res, 200, { ok: v.ok, errors: v.errors, warnings: v.warnings, schedule: v.schedule, text: v.schedule ? S.describe(v.schedule) : '', next: v.next.map((iso) => ({ iso, local: S.fmtWhen(Date.parse(iso), z, { withYear: 'auto' }), offset: S.offsetLabel(Date.parse(iso), z) })) }); }
    if (action === 'check_model') {
      const r = await AIP.resolve({ provider: body.provider, model: body.model }, { prefs: ST.settings().ai });
      const chk = r.ok ? await AIP.checkModel(r.provider, r.model) : { known: null, suggestions: [] };
      return json(res, 200, { ok: r.ok, resolved: r, known: chk.known, suggestions: chk.suggestions || [], price: chk.model ? { in: chk.model.price_in, out: chk.model.price_out, ctx: chk.model.ctx } : null, text: r.ok ? `${r.label} · ${r.model}` : r.reason });
    }
    if (action === 'create') { const r = engine.createTask(body.task || body, ctx); return json(res, 200, { ok: true, task: r.task, warnings: r.warnings }); }
    if (action === 'update') { const r = engine.updateTask(String(body.id || ''), body.patch || {}, ctx); return json(res, 200, { ok: true, task: r.task, warnings: r.warnings }); }
    if (action === 'delete') return json(res, 200, { ok: true, removed: engine.deleteTask(String(body.id || ''), ctx) });
    if (action === 'restore') return json(res, 200, { ok: true, task: engine.restoreTask(String(body.id || '')) });
    if (action === 'duplicate') return json(res, 200, { ok: true, task: engine.duplicateTask(String(body.id || ''), ctx).task });
    if (action === 'pause') return json(res, 200, { ok: true, task: engine.pauseTask(String(body.id || ''), ctx, { stop: body.stop === true }) });
    if (action === 'resume') return json(res, 200, { ok: true, task: engine.resumeTask(String(body.id || ''), ctx) });
    if (action === 'run') return json(res, 200, { ok: true, accepted: true, task: engine.runNow(String(body.id || ''), ctx) });
    if (action === 'retry') return json(res, 200, { ok: true, accepted: true, task: engine.retryTask(String(body.id || ''), ctx) });
    if (action === 'cancel') return json(res, 200, { ok: true, task: engine.cancelRun(String(body.id || ''), ctx) });
    if (action === 'move') return json(res, 200, { ok: true, task: engine.moveTask(String(body.id || ''), body.run_at, ctx) });
    if (action === 'skip') return json(res, 200, { ok: true, task: engine.skipNext(String(body.id || '')) });
    if (action === 'approve') return json(res, 200, { ok: true, task: engine.approve(String(body.id || ''), body.ok !== false, ctx) });

    /* ───── ajustes, avisos, notas ───── */
    if (action === 'settings') {
      const p = body.patch && typeof body.patch === 'object' ? { ...body.patch } : {}; delete p.ics_token;
      if (p.tz !== undefined && p.tz !== '' && !S.isValidTz(p.tz)) throw new TaskLabError('Zona horaria no válida');
      if (p.ai && p.ai.provider) { const c = AIP.canonical(p.ai.provider); if (!c) throw new TaskLabError('Proveedor desconocido'); p.ai.provider = c; }
      if (p.concurrency !== undefined) p.concurrency = Math.max(1, Math.min(8, Math.round(Number(p.concurrency) || 2)));
      ST.saveSettings(p); engine.wake('settings');
      return json(res, 200, { ok: true, settings: publicSettings(), channels: await N.channelsStatus(), providers: await AIP.status({ prefs: ST.settings().ai }) });
    }
    if (action === 'note_save') { const r = NOTES.save(body.note || {}, { by: who.email }); engine.emit('notes', { rev: ST.rev('notes') }); return json(res, 200, { ok: true, ...r, rev: ST.rev('notes') }); }
    if (action === 'note_delete') { NOTES.remove(String(body.id || '')); engine.emit('notes', { rev: ST.rev('notes') }); return json(res, 200, { ok: true }); }
    if (action === 'note_restore') { const r = NOTES.restore(String(body.id || '')); engine.emit('notes', { rev: ST.rev('notes') }); return json(res, 200, { ok: true, ...r }); }
    if (action === 'inbox_read') return json(res, 200, N.markRead(Array.isArray(body.ids) ? body.ids : null));
    if (action === 'push_subscribe') return json(res, 200, N.subscribe(body.subscription, { ua: body.ua || req.headers['user-agent'] || '', by: who.email }));
    if (action === 'push_unsubscribe') return json(res, 200, N.unsubscribe(String(body.endpoint || '')));
    if (action === 'notify_test') return json(res, 200, { ok: true, result: await N.test(String(body.channel || 'inapp')) });
    if (action === 'diag') return json(res, 200, { ok: true, result: await DIAG.runStep(String(body.step || ''), engine, { provider: body.provider || '', model: body.model || '' }) });
    /* lo que un navegador tenía en su localStorage (recordatorios personales y notas adhesivas del Task Lab antiguo) */
    if (action === 'import_local') {
      const out = { reminders: 0, notes: 0, skipped: 0 }; const now = Date.now();
      const have = new Set(engine.listTasks({}).map((t) => t.origin).filter(Boolean)); const haveTrash = new Set((ST.peek('tasks').trash || []).map((t) => t.origin).filter(Boolean));
      for (const p of (Array.isArray(body.personal) ? body.personal : []).slice(0, 500)) {
        const when = Date.parse(p && p.when); const originId = 'ls:' + String((p && p.id) || '').slice(0, 40);
        if (!p || !p.name || !Number.isFinite(when) || have.has(originId) || haveTrash.has(originId)) { out.skipped++; continue; }
        if (when < now - 60000 || p.notified) { out.skipped++; continue; }                 /* los ya pasados no se resucitan */
        const r = engine.createTask({ kind: 'reminder', name: String(p.name).slice(0, 200), reminder: { notes: String(p.notes || '') }, schedule: { kind: 'once', run_at: new Date(when).toISOString(), tz } }, ctx);
        ST.update('tasks', (d) => { const t = d.tasks.find((x) => x.id === r.task.id); if (t) t.origin = originId; }); have.add(originId); out.reminders++;
      }
      if (Array.isArray(body.notes) && body.notes.length) out.notes = NOTES.importLocal(body.notes, { by: who.email }).added;
      if (out.reminders || out.notes) engine.emit('tasks', { rev: ST.rev('tasks') });
      return json(res, 200, { ok: true, imported: out });
    }
    return json(res, 400, { ok: false, error: 'Acción desconocida: ' + action });
  } catch (e) {
    if (e instanceof TaskLabError || (e && e.status && e.status < 500)) return json(res, e.status || 400, { ok: false, error: e.message, ...(e.errors ? { errors: e.errors } : {}) });
    console.error('[tasklab] api:', e);
    return json(res, 500, { ok: false, error: String(e && e.message || e).slice(0, 400) });
  }
}
