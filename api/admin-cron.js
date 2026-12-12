// /api/admin-cron.js — 🐲 Bytgon · v202 · CAPA DE COMPATIBILIDAD del planificador
// =====================================================================
// Esta URL es la que conocen el panel (admin.html), el Task Lab antiguo, las extensiones y cualquier pestaña que no se
// haya recargado. En la v202 el planificador de verdad es el Task Lab 2 (lib/tl-engine.js): residente, con reintentos,
// estados reales, sin keys en las tareas. Aquí solo se TRADUCE la API de siempre a ese motor:
//
//   GET  ?action=tick      → ya no ejecuta nada «a empujones»: despierta al planificador y responde al instante
//   GET  ?action=list|log  → las tareas y el registro en el formato antiguo (sin apiKey ni userKeys)
//   POST ?action=create|update|move|delete|pause|resume|run-now  → la orden equivalente del motor
//
// Diferencias a propósito con la versión anterior:
//   · create/update ignoran `apiKey` y `userKeys`: ninguna tarea vuelve a guardar una key (si la key que llega no está
//     en el servidor, se pasa al almacén de keys, que es donde tiene que estar);
//   · fuera de Vercel la cabecera `x-vercel-cron` no autentica nada (cualquiera podía enviarla);
//   · la autenticación es la común del panel (api/_bytgon_auth.js), que entiende el Pase de Casa sin carreras.
// En un despliegue SERVERLESS (Vercel) no hay proceso residente: se sigue usando el planificador por ticks de antes,
// con sus arreglos imprescindibles (api/_admin-cron-legacy.js).
// =====================================================================
import crypto from 'node:crypto';

export const config = { runtime: 'nodejs', maxDuration: 300 };
export const ADMIN_CRON_BUILD = '202.0';

const SERVERLESS = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY);
const json = (res, status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); };
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function hasCronSecret(req) {
  const cs = process.env.CRON_SECRET || ''; if (!cs) return false;
  const got = req.headers['x-cron-secret'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || (req.query && req.query.s) || '';
  return !!got && safeEq(got, cs);
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  try { const chunks = []; for await (const c of req) chunks.push(c); const s = Buffer.concat(chunks).toString('utf8'); return s ? JSON.parse(s) : {}; } catch { return {}; }
}

export default async function handler(req, res) {
  if (SERVERLESS) { const legacy = (await import('./_admin-cron-legacy.js')).default; return legacy(req, res); }
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-cron-secret'); res.statusCode = 204; return res.end(); }
  const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  const action = String(q.action || '').toLowerCase() || (req.method === 'GET' ? 'tick' : '');
  let ENG, M, ST, AIP;
  try { ENG = await import('../lib/tl-engine.js'); M = (await import('../lib/tl-model.js')).default; ST = (await import('../lib/tl-store.js')).default; AIP = (await import('../lib/ai-providers.js')).default; }
  catch (e) { console.error('[admin-cron] el Task Lab 2 no cargó:', e); return json(res, 500, { error: 'El planificador no pudo cargarse: ' + (e && e.message) }); }
  let who = null;
  if (hasCronSecret(req)) who = { email: 'cron@system', internal: true };
  else { try { const A = await import('./_bytgon_auth.js'); const a = await A.verifyFirebaseHeaderOrThrow(req); who = { email: a.email || 'local@bytgon' }; } catch (e) { return json(res, 401, { error: action === 'tick' ? 'Unauthorized tick' : String(e && e.message || 'No autorizado') }); } }
  try {
    const engine = ENG.start(); const ctx = { by: who.email, source: 'panel' };
    const logRows = () => ST.listRuns({ limit: 200 }).filter((r) => r.status !== 'running' && r.status !== 'queued').map((r) => ({ id: r.task_id, name: r.task_name, at: r.finished_at || r.started_at, ok: r.status === 'completed', error: r.error ? (M.errInfo(r.error.code).t + (r.error.message ? ': ' + r.error.message : '')) : null, summary: r.summary ? String(r.summary).slice(0, 300) : null, next_run: r.retry_at || null, run_count: r.attempt, src: r.legacy ? r.trigger : 'tasklab', status: r.status, run_id: r.id }));
    const legacyTask = (id) => { const t = ST.peek('tasks').tasks.find((x) => x.id === id); return t ? M.legacyView(t) : null; };

    if (action === 'tick' || action === '') {
      engine.wake('tick:' + String(q.src || 'manual').slice(0, 30)); const st = engine.status();
      return json(res, 200, { ok: true, resident: true, now: new Date().toISOString(), total_tasks: st.tasks.total, due: st.queued, ran: 0, running: st.running.length, results: [], note: 'El planificador es residente (Task Lab 2): ya no depende de estos ticks.', scheduler: { active: st.active, next: st.next, last_wake: st.last_wake } });
    }
    if (action === 'list') {
      const st = engine.status();
      return json(res, 200, { ok: true, engine: 'tasklab-' + ENG.TL_ENGINE_BUILD, tasks: ST.peek('tasks').tasks.filter((t) => t.source !== 'diag').map((t) => M.legacyView(t)), meta: { last_tick_at: st.last_wake, last_tick_src: 'tasklab', resident: true, active: st.active, last_ran_count: st.running.length }, log: logRows() });
    }
    if (action === 'log') return json(res, 200, { ok: true, log: logRows() });
    if (req.method !== 'POST') return json(res, 405, { error: 'POST required for ' + action });
    const body = await readBody(req);

    /* una key que llega con la tarea y que el servidor no tiene: va al almacén (nunca a la tarea) */
    const adoptKey = async (provider, apiKey) => { try { const p = AIP.canonical(provider); const k = typeof apiKey === 'string' ? apiKey.split(/[\n,;]+/)[0].trim() : ''; if (p && k.length >= 8 && !['custom', 'ollama'].includes(p) && !AIP.hasKey(p)) { const V = (await import('../lib/provider-keys.js')).default; V.add(p, k, { label: 'recibida con una tarea programada', by: who.email }); } } catch {} };
    const sched = (s) => { if (!s || typeof s !== 'object') return s; const o = { ...s }; if (o.kind === 'cron' && !o.tz) o.tz = 'UTC'; return o; };   /* los formularios antiguos escribían el cron en UTC */

    if (action === 'create') {
      await adoptKey(body.provider || (body.ai && body.ai.provider), body.apiKey || (body.ai && body.ai.apiKey));
      const input = { ...body, schedule: sched(body.schedule) }; delete input.apiKey; delete input.userKeys; delete input.extraKeys;
      const r = engine.createTask(input, { ...ctx, upsertByName: !body.id && body.upsert_by_name !== false });
      return json(res, 200, { ok: true, task: legacyTask(r.task.id), warnings: r.warnings });
    }
    if (action === 'update') {
      const p = { ...(body.patch || {}) }; await adoptKey(p.provider, p.apiKey); delete p.apiKey; delete p.userKeys; delete p.disableLovable;
      if (p.schedule) p.schedule = sched(p.schedule);
      const r = engine.updateTask(String(body.id || ''), p, ctx);
      return json(res, 200, { ok: true, task: legacyTask(r.task.id), warnings: r.warnings });
    }
    if (action === 'move') { if (!body.run_at) return json(res, 400, { error: 'run_at required' }); const t = engine.moveTask(String(body.id || ''), body.run_at, ctx); return json(res, 200, { ok: true, task: legacyTask(t.id) }); }
    if (action === 'delete') { const t = engine.deleteTask(String(body.id || ''), ctx); return json(res, 200, { ok: true, removed: { id: t.id, name: t.name } }); }
    if (action === 'pause') { const t = engine.pauseTask(String(body.id || ''), ctx); return json(res, 200, { ok: true, task: legacyTask(t.id) }); }
    if (action === 'resume') {
      const cur = engine.getTask(String(body.id || '')); if (!cur) return json(res, 404, { error: 'Task not found' });
      const t = cur.final ? ((cur.final === 'failed' || cur.final === 'cancelled' || cur.final === 'expired') && cur.last_occ ? engine.retryTask(cur.id, ctx) : engine.runNow(cur.id, ctx)) : (cur.paused ? engine.resumeTask(cur.id, ctx) : cur);
      return json(res, 200, { ok: true, task: legacyTask(t.id) });
    }
    if (action === 'run-now') { const cur = engine.getTask(String(body.id || '')); if (!cur) return json(res, 404, { error: 'Task not found' }); const t = (cur.state === 'failed' || cur.state === 'blocked' || cur.state === 'incomplete') ? engine.retryTask(cur.id, ctx) : engine.runNow(cur.id, ctx); return json(res, 200, { ok: true, task: legacyTask(t.id) }); }
    return json(res, 400, { error: 'Unknown action: ' + action });
  } catch (e) {
    if (e && e.status && e.status < 500) return json(res, e.status === 404 ? 404 : e.status, { error: e.message });
    console.error('admin-cron error', e);
    return json(res, 500, { error: e.message || String(e) });
  }
}
