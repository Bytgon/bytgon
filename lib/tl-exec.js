// lib/tl-exec.js — 🐲 Bytgon · Task Lab 2 (v202) · EJECUTORES
// =====================================================================
// Cómo se ejecuta UN intento de una tarea. Lo que cambia respecto al planificador antiguo:
//
//   · RED INTERNA. El agente se llama en http://127.0.0.1:<puerto> — nunca por el dominio público. Antes la petición
//     salía por el dominio, pasaba por la CDN y un trabajo de más de ~100 s moría con un 524 aunque nginx esperase 600 s.
//   · STREAMING. Se pide el turno en SSE: llega un latido cada 15 s, cada paso se anota en el diario de la ejecución en
//     cuanto ocurre (punto de control), y el proveedor recibe la petición en streaming (el Bytgon API Router solo
//     cambia de fuente a los 30 s en streaming; sin él esperaba 180 s a una fuente colgada).
//   · ÉXITO DE VERDAD. Un 200 con ok:false es un fallo. Un turno cortado por límite de pasos o de tiempo se continúa;
//     si aun así no termina, la ejecución queda INCOMPLETA, no «hecha». El agente cierra con un bloque <task_result>
//     y, si la tarea lo pide, el motor comprueba el resultado por su cuenta (la URL responde, el archivo existe…).
//   · ERRORES CON NOMBRE. Saldo (402) → bloqueada, sin reintentos en vano. Límite de peticiones (429) → reintento
//     lento. Errores temporales (5xx, red, cuelgue) → reintento con espera creciente. Key rechazada o modelo retirado →
//     bloqueada con la causa y qué hacer.
//   · SIN SECRETOS. La tarea solo dice proveedor y modelo; la key la pone el servidor al llamar.
//   · PRESUPUESTO. Coste acumulado en vivo; al superar el tope de la tarea se corta y queda a la espera de tu decisión.
// Cada ejecutor devuelve { status, error, summary, artifacts, verification, goal_satisfied, usage, provider, model… }.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import M from './tl-model.js';
import AIP from './ai-providers.js';
import FX from './tl-effects.js';
import S from '../assets/tasklab/tl-schedule.js';

export const TL_EXEC_BUILD = '202.0';
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function internalBase() {
  if (process.env.BYTGON_INTERNAL_URL) return String(process.env.BYTGON_INTERNAL_URL).replace(/\/+$/, '');
  if (process.env.VERCEL) return (process.env.PUBLIC_URL || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : '')).replace(/\/+$/, '');
  return 'http://127.0.0.1:' + (process.env.PORT || 4000);
}
/** Secreto interno con el que el planificador se identifica ante el agente (mismo proceso, misma máquina). */
export async function internalSecret() {
  if (process.env.CRON_SECRET) return process.env.CRON_SECRET;
  try { const dl = await import('./desktop-local.js'); const id = typeof dl.getLocalIdentity === 'function' ? dl.getLocalIdentity() : null; if (id && id.secret) { process.env.CRON_SECRET = id.secret; return id.secret; } } catch {}
  return '';
}

/* ───────────────────────── lectura de un turno en SSE ───────────────────────── */
/**
 * POST que espera un text/event-stream. Devuelve:
 *   { sse:true, done, kind }   kind: null | 'stalled' | 'aborted' | 'connection_lost'
 *   { sse:false, status, json, text }   (respuesta JSON normal: errores de entrada, servidor antiguo…)
 *   { sse:false, kind:'network'|'stalled'|'aborted', message }   (no hubo respuesta)
 */
/* POST con el http de Node: conexión nueva por turno (sin keep-alive, así el agente no acumula oyentes en un mismo socket) y sin los
   límites de espera de fetch (cabeceras y cuerpo a 300 s), que cortarían un turno largo sin latidos. Devuelve algo con forma de Response. */
function nodePost(url, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(url); } catch (e) { return reject(e); }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method: 'POST', agent: false, headers: { ...headers, 'Content-Length': Buffer.byteLength(body), Connection: 'close' } }, (res) => {
      const text = async () => { const chunks = []; for await (const c of res) chunks.push(c); return Buffer.concat(chunks).toString('utf8'); };
      resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: { get: (k) => { const v = res.headers[String(k).toLowerCase()]; return Array.isArray(v) ? v.join(', ') : (v || null); } }, body: res, text });
    });
    const abort = () => { try { req.destroy(new Error('aborted')); } catch {} };
    if (signal) { if (signal.aborted) abort(); else signal.addEventListener('abort', abort, { once: true }); }
    req.on('error', reject); req.end(body);
  });
}
export async function sseCall({ url, headers, body, signal = null, stallMs = 120000, onEvent = null, fetchImpl = null }) {
  const doFetch = fetchImpl ? ((u, o) => fetchImpl(u, o)) : ((u, o) => nodePost(u, o));
  const ctl = new AbortController(); let stalled = false; let timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; try { ctl.abort(); } catch {} }, stallMs); if (timer.unref) timer.unref(); };
  const outer = () => { try { ctl.abort(); } catch {} };
  if (signal) { if (signal.aborted) outer(); else signal.addEventListener('abort', outer, { once: true }); }
  const end = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', outer); };
  const why = () => (stalled ? 'stalled' : (signal && signal.aborted) ? 'aborted' : null);
  arm();
  let res;
  try { res = await doFetch(url, { method: 'POST', headers, body, signal: ctl.signal }); }
  catch (e) { end(); return { sse: false, kind: why() || 'network', message: String(e && e.message || e).slice(0, 300) }; }
  const ctype = String((res.headers && res.headers.get && res.headers.get('content-type')) || '');
  if (!/text\/event-stream/i.test(ctype)) {
    let text = ''; try { text = await res.text(); } catch {}
    end(); let json = null; try { json = JSON.parse(text); } catch {}
    return { sse: false, status: res.status, json, text: text.slice(0, 2000) };
  }
  let buf = ''; let done = null; const dec = new TextDecoder();
  const feed = (block) => {
    let ev = 'message', data = '';
    for (const line of block.split('\n')) { const l = line.replace(/\r$/, ''); if (!l || l[0] === ':') continue; if (l.startsWith('event:')) ev = l.slice(6).trim(); else if (l.startsWith('data:')) data += (data ? '\n' : '') + l.slice(5).replace(/^ /, ''); }
    if (!data) return;
    let payload; try { payload = JSON.parse(data); } catch { payload = { raw: data.slice(0, 2000) }; }
    if (ev === 'done') done = payload;
    if (onEvent) { try { onEvent(ev, payload); } catch (e) { console.warn('[tasklab] evento:', e && e.message); } }
  };
  try {
    for await (const chunk of res.body) {
      arm(); buf += typeof chunk === 'string' ? chunk : dec.decode(chunk, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); feed(block); }
      if (buf.length > 64 * 1024 * 1024) throw new Error('evento demasiado grande');
    }
    if (buf.trim()) feed(buf);
  } catch (e) { end(); return { sse: true, status: res.status, done, kind: why() || 'connection_lost', message: String(e && e.message || e).slice(0, 300) }; }
  end();
  return { sse: true, status: res.status, done, kind: done ? null : (why() || 'connection_lost') };
}

/* ───────────────────────── clasificación de errores ───────────────────────── */
/** Texto de error de un proveedor → código del catálogo (lib/tl-model.js ERRORS). */
/* El agente envuelve el error del proveedor en varias frases fijas («…respondió límite de cuota… Detalle: … key#1: Proveedor [402]: …»).
   Para clasificar se usa el texto entero; para ENSEÑAR, solo lo que dijo el proveedor. */
export function coreMessage(message) {
  const raw = String(message || '').trim(); const m = /key#\d+:\s*([\s\S]*)$/.exec(raw); let core = (m ? m[1] : raw).split(/\s\|\skey#\d+:/)[0];
  core = core.replace(/^[^\[\]:\n]{2,48}\s*\[(\d{3})\]:\s*/, (x, c) => (/^(402|429)$/.test(c) ? '' : c + ' · ')).trim();
  core = core.replace(/^(402|429)\s+/, '');
  return (core || raw).slice(0, 600);
}
/** v253 · la clase del fallo según el final del turno, por CÓDIGO: lo que ya trae una clase precisa se respeta; si es genérica, manda la
 *  señal del Motor 3 (`error_limit` · `error_status`). → 'balance' · 'daily' · 'rate' · o el `error_kind` de siempre. */
export function kindOfDone(d) {
  const k = String((d && d.error_kind) || '');
  if (['balance', 'daily', 'context', 'auth', 'model', 'tools', 'capability'].includes(k)) return k;
  const lim = String((d && d.error_limit) || ''); const st = Number(d && d.error_status) || 0;
  if (lim === 'credit' || st === 402) return 'balance';
  if (lim === 'daily') return 'daily';
  if (lim === 'rate') return 'rate';
  return k;
}
/** v253 · la espera de un límite según lo que dice el agente (el Motor 3 manda `retry_after_s`): el cupo del día, hasta que se renueva
 *  (al menos 1 min); el ritmo, al menos eso. Sin ese dato, la de siempre (una hora para el cupo del día). */
export function waitOfDone(e, d) {
  const ra = Math.round(Number(d && d.retry_after_s));
  if (e && e.code === 'rate_limit' && ra > 0) e.retry_after_s = Math.min(86400, kindOfDone(d) === 'daily' ? Math.max(60, ra) : Math.max(Number(e.retry_after_s) || 0, ra));
  return e;
}
export function classifyProvider(kind, message) {
  const e = classifyRaw(kind, message); e.message = coreMessage(e.message); return e;
}
function classifyRaw(kind, message) {
  const msg = String(message || ''); const low = msg.toLowerCase();
  /* v253 · los fallos que el agente ya clasificó por CÓDIGO (lib/pa-fallos.js para el ⭐ Bytgon API Router → error_kind; el Motor 3 → error_limit): no se adivinan por las palabras */
  if (kind === 'balance') return M.mkError('balance', msg);
  if (kind === 'daily') return M.mkError('rate_limit', msg, { retry_after_s: 3600 });
  if (kind === 'rate') return M.mkError('rate_limit', msg);
  if (/falta (la )?api ?key|falta apikey|missing api key|no api key/.test(low)) return M.mkError('credential_missing', msg);
  /* Gemini devuelve el mismo texto de «quota» para un límite por minuto o por día: con RESOURCE_EXHAUSTED es cuestión de esperar */
  if (/resource_exhausted|rate-limits|per minute|per day|requests per|tokens per/.test(low)) { const ra0 = /retry[- ]?(?:after|in|delay)[^\d]{0,12}(\d{1,5})/i.exec(msg); return M.mkError('rate_limit', msg, ra0 ? { retry_after_s: Math.min(3600, parseInt(ra0[1], 10)) } : {}); }
  if (/\b402\b|insufficient[_ ]quota|saldo insuficiente|sin saldo|payment required|insufficient (balance|credit|funds)|credit balance is too low|exceeded your current quota|check your plan and billing|out of credits|no credits|billing (hard )?limit|cuenta desactivada/.test(low)) return M.mkError('balance', msg);
  if (/\b429\b|rate.?limit|too many requests|resource_exhausted|límite de peticiones|limite de peticiones/.test(low)) { const ra = /retry[- ]after[^\d]{0,12}(\d{1,5})/i.exec(msg); return M.mkError('rate_limit', msg, ra ? { retry_after_s: Math.min(3600, parseInt(ra[1], 10)) } : {}); }
  if (kind === 'context' || /context[_ ]?length|maximum context|context window|too many tokens|prompt is too long|no cabe en la ventana/.test(low)) return M.mkError('context_overflow', msg);
  if (kind === 'model' || /model[^.]{0,60}(not found|does not exist|unavailable|not supported|decommissioned|deprecated|no longer)|unknown model|invalid model|no such model|model_not_found|not a valid model/.test(low)) return M.mkError('model_unavailable', msg);
  if (kind === 'auth' || /\b401\b|\b403\b|unauthorized|forbidden|invalid api key|incorrect api key|api key not valid|authentication|permission_denied|rechazadas por autenticaci/.test(low)) return M.mkError('credential_rejected', msg);
  if (/timeout|timed out|tardó demasiado|tardo demasiado|tiempo de espera|deadline/.test(low)) return M.mkError('timeout', msg);
  if (kind === 'quota') return M.mkError('rate_limit', msg);
  if (kind === 'network' || /\b5\d\d\b|bad gateway|gateway|service unavailable|overloaded|econnreset|etimedout|fetch failed|socket hang up|network/.test(low)) return M.mkError('upstream', msg);
  return M.mkError('upstream', msg);
}
/** Respuesta HTTP no-SSE del agente (error antes de empezar el turno). */
function classifyHttp(r) {
  const msg = String((r.json && (r.json.error || r.json.message)) || r.text || ('HTTP ' + r.status)).slice(0, 600);
  if (r.status === 401 || r.status === 403) return M.mkError('internal_auth', msg);
  if (r.status === 400) { if (/unknown provider/i.test(msg)) return M.mkError('provider_unknown', msg); if (/nombre del modelo/i.test(msg)) return M.mkError('model_missing', msg); if (/falta api ?key|falta apikey/i.test(msg)) return M.mkError('credential_missing', msg); return M.mkError('agent_failed', msg, { retryable: false }); }
  if (r.status === 404) return M.mkError('internal', 'El servidor no tiene /api/admin-ai (' + msg + ')');
  if (r.status === 524 || r.status === 504 || r.status === 408) return M.mkError('timeout', msg);
  if (r.status === 429) return M.mkError('rate_limit', msg);
  if (r.status === 402) return M.mkError('balance', msg);
  return M.mkError('upstream', msg);
}

/* ───────────────────────── contrato de resultado ───────────────────────── */
/** Extrae el bloque <task_result>{…}</task_result> del texto final del agente. */
export function parseTaskResult(text) {
  const raw = String(text || ''); const m = /<task_result>\s*([\s\S]*?)\s*<\/task_result>/i.exec(raw);
  const clean = (m ? raw.replace(m[0], '') : raw).trim();
  if (!m) return { found: false, summary: clean.slice(0, 4000) };
  let j = null; const body = m[1].replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try { j = JSON.parse(body); } catch { const a = body.indexOf('{'), b = body.lastIndexOf('}'); if (a >= 0 && b > a) { try { j = JSON.parse(body.slice(a, b + 1)); } catch {} } }
  if (!j || typeof j !== 'object') return { found: false, summary: clean.slice(0, 4000) };
  const status = ['completed', 'incomplete', 'blocked', 'failed'].includes(j.status) ? j.status : null;
  const artifacts = (Array.isArray(j.artifacts) ? j.artifacts : []).filter((a) => a && typeof a === 'object' && a.ref).slice(0, 20).map((a) => ({ type: String(a.type || 'other').slice(0, 20), ref: String(a.ref).slice(0, 2000), ...(a.title ? { title: String(a.title).slice(0, 200) } : {}), ...(a.id ? { id: String(a.id).slice(0, 120) } : {}) }));
  return { found: !!status, status, summary: (clean || String(j.summary || '')).slice(0, 4000), short: String(j.summary || '').slice(0, 800), artifacts, needs: j.needs ? String(j.needs).slice(0, 1200) : '' };
}
const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;
async function fetchCheck(url, { contains = null, timeoutMs = 20000, method = 'GET', fetchImpl = null } = {}) {
  const doFetch = fetchImpl || globalThis.fetch; const t0 = Date.now();
  try {
    const r = await doFetch(url, { method, redirect: 'follow', headers: { 'User-Agent': 'BytgonTaskLab/202 (comprobacion de resultado)', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) });
    let body = ''; if (method !== 'HEAD' && (contains || !r.ok)) { try { body = (await r.text()).slice(0, 2_000_000); } catch {} } else { try { await r.body?.cancel(); } catch {} }
    const hit = contains ? body.toLowerCase().includes(String(contains).toLowerCase()) : true;
    return { ok: r.ok && hit, status: r.status, ms: Date.now() - t0, contains_ok: contains ? hit : null };
  } catch (e) { return { ok: false, status: 0, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 160) }; }
}
/**
 * Comprueba el resultado esperado de la tarea, sin fiarse del resumen del modelo.
 * Devuelve { ok, skipped?, detail, checks[] }.
 */
export async function verify(expect, { artifacts = [], summary = '', startedAt = 0, fetchImpl = null } = {}) {
  const e = expect && expect.type ? expect : { type: 'none' };
  if (e.type === 'none') return { ok: true, skipped: true, detail: 'sin comprobación configurada', checks: [] };
  if (e.type === 'text') { const ok = String(summary).toLowerCase().includes(String(e.text || '').toLowerCase()); return { ok, detail: ok ? `el resultado contiene «${e.text}»` : `el resultado no contiene «${e.text}»`, checks: [] }; }
  if (e.type === 'file') {
    const abs = path.join(ROOT(), e.path);
    try { const st = fs.statSync(abs); const fresh = !startedAt || st.mtimeMs >= startedAt - 60000; return { ok: st.size > 0 && fresh, detail: st.size <= 0 ? `${e.path} existe pero está vacío` : fresh ? `${e.path} existe (${st.size} bytes)` : `${e.path} existe pero no se ha tocado en esta ejecución`, checks: [{ path: e.path, size: st.size }] }; }
    catch { return { ok: false, detail: `no existe ${e.path}`, checks: [] }; }
  }
  let urls = [];
  if (e.type === 'url') urls = [e.url];
  else { urls = artifacts.filter((a) => /^https?:\/\//i.test(a.ref) && ['url', 'post', 'page', 'link'].includes(a.type)).map((a) => a.ref); if (!urls.length) urls = artifacts.filter((a) => /^https?:\/\//i.test(a.ref)).map((a) => a.ref); if (!urls.length) urls = (String(summary).match(URL_RE) || []).map((u) => u.replace(/[.,;:]+$/, '')); }
  urls = [...new Set(urls)].slice(0, 3);
  if (!urls.length) return { ok: false, detail: 'el agente no devolvió ninguna URL que comprobar', checks: [] };
  const checks = [];
  for (const u of urls) {
    let c = await fetchCheck(u, { contains: e.contains, fetchImpl });
    if (!c.ok) { await sleep(2500); c = await fetchCheck(u, { contains: e.contains, fetchImpl }); }   /* una CDN puede tardar un instante */
    checks.push({ url: u, ...c });
  }
  const bad = checks.find((c) => !c.ok);
  return { ok: !bad, checks, detail: bad ? `${bad.url} → ${bad.status ? 'HTTP ' + bad.status : bad.error || 'sin respuesta'}${bad.contains_ok === false ? ` (no contiene «${e.contains}»)` : ''}` : `${checks.length} URL comprobada${checks.length === 1 ? '' : 's'} (${checks.map((c) => c.status).join(', ')})` };
}

/* ───────────────────────── reconstrucción del hilo desde el diario ───────────────────────── */
const CONTINUE_MSG = 'Continúa exactamente donde lo dejaste: revisa el registro de herramientas anterior, identifica el último paso completado y sigue desde el siguiente SIN repetir pasos ya confirmados. Cuando termines, emite el resumen y la línea <task_result>.';
/**
 * Eventos del diario (assistant / tool_end) → mensajes reanudables. Empareja cada llamada con su resultado, marca como
 * interrumpidas las que no lo tienen y recorta los resultados antiguos para no desbordar el contexto.
 */
export function messagesFromEvents(events, { maxChars = 240000, perResult = 12000 } = {}) {
  const out = []; let pending = new Map();
  const flush = () => { for (const [id, nm] of pending) out.push({ role: 'tool', tool_call_id: id, name: nm || 'tool', content: JSON.stringify({ interrupted: true, note: 'Sin resultado registrado en el intento anterior: comprueba si llegó a hacerse antes de repetirla.' }) }); pending = new Map(); };
  for (const ev of events || []) {
    if (ev.t === 'assistant') {
      flush();
      const calls = (ev.calls || []).filter((c) => c && c.id && c.name).map((c) => ({ id: c.id, name: c.name, args: c.args && typeof c.args === 'object' ? c.args : {}, ...(c.thoughtSignature ? { thoughtSignature: c.thoughtSignature } : {}), ...(c.extra_content ? { extra_content: c.extra_content } : {}) }));
      if (!calls.length && !String(ev.text || '').trim()) continue;
      out.push({ role: 'assistant', content: typeof ev.text === 'string' ? ev.text : '', ...(calls.length ? { tool_calls: calls } : {}) });
      for (const c of calls) pending.set(c.id, c.name);
    } else if (ev.t === 'tool_end' && ev.id && pending.has(ev.id)) {
      pending.delete(ev.id);
      let c; try { c = typeof ev.result === 'string' ? ev.result : JSON.stringify(ev.result ?? {}); } catch { c = '{}'; }
      if (c.length > perResult) c = c.slice(0, perResult) + '…[recortado]';
      out.push({ role: 'tool', tool_call_id: ev.id, name: ev.name, content: c });
    }
  }
  flush();
  /* presupuesto de contexto: los resultados más antiguos se sustituyen por una nota (el emparejado se conserva) */
  let total = 0;
  for (let i = out.length - 1; i >= 0; i--) { const m = out[i]; if (m.role !== 'tool') { total += (m.content || '').length; continue; } if (total + m.content.length > maxChars) m.content = JSON.stringify({ omitted: true, note: 'Resultado antiguo omitido para ahorrar contexto. Si lo necesitas, repite la consulta (solo si es de lectura).' }); total += m.content.length; }
  return out;
}

/* ───────────────────────── agente ───────────────────────── */
function fmtLocal(ms, tz) { return S.fmtWhen(ms, tz, { withYear: true }) + ' (' + S.cityOf(tz) + ', ' + S.offsetLabel(ms, tz) + ')'; }
function systemPrompt(task, run, ctx, ai, already) {
  const tz = S.normTz((task.schedule && task.schedule.tz) || ctx.settings.tz || 'UTC'); const now = ctx.now();
  const max = (task.retry && task.retry.max_attempts) || 3;
  const exp = task.expect && task.expect.type !== 'none' ? ({
    artifact_url: 'The result MUST include, as an artifact of type "url", the public URL of what you produced or published: the system will fetch it to verify it is live' + (task.expect.contains ? ` and contains "${task.expect.contains}"` : '') + '.',
    url: `When you finish, ${task.expect.url} must respond OK` + (task.expect.contains ? ` and contain "${task.expect.contains}"` : '') + ': the system will fetch it to verify.',
    file: `When you finish, the file ${task.expect.path} must exist in the project and have been written in this run: the system will check it.`,
    text: `Your final summary must contain the text "${task.expect.text}".`,
  })[task.expect.type] : '';
  const lines = [
    '=== SCHEDULED TASK BRIEFING (written by the Task Lab scheduler of this server, not by the user) ===',
    'You are Bytgon running an UNATTENDED SCHEDULED TASK from the Task Lab. Nobody is watching live: do the work now, do not ask for confirmation, and do not create new scheduled tasks unless the instruction explicitly says so.',
    `Task: "${task.name}" · occurrence ${run.occurrence_id} · attempt ${run.attempt} of ${max}.`,
    `Scheduled for ${fmtLocal(Date.parse(run.scheduled_at), tz)} · now ${fmtLocal(now, tz)}. The user's timezone is ${tz}: use it whenever you mention or compute times.`,
    '',
    'RULES',
    '1. Be decisive and economical: the fewest tool calls that fully achieve the goal.',
    '2. EXTERNAL EFFECTS ARE ONCE-ONLY. Before you publish, send, post, upload, pay or create anything outside this conversation, check whether this same occurrence already did it (see ALREADY DONE below; verify with a read-only call if in doubt). Never repeat an effect that is already confirmed.',
    '3. If something essential is missing (a credential, a decision only the user can make), stop and say exactly what you need. Do not improvise around it.',
    '4. Finish with a short summary for the user IN THE LANGUAGE OF THE INSTRUCTION, followed by exactly one line:',
    '<task_result>{"status":"completed|incomplete|blocked|failed","summary":"one sentence","artifacts":[{"type":"url|file|post|message|other","ref":"...","title":"..."}],"needs":"only if blocked or incomplete"}</task_result>',
    '   completed = the goal is fully achieved and you verified it. incomplete = real progress but not finished. blocked = you need something from the user (put it in "needs"). failed = it cannot be done.',
    '   List in "artifacts" every URL, file path or id you produced: the system verifies them itself and does not take your word for it.',
  ];
  if (exp) lines.push('', 'EXPECTED RESULT (verified automatically): ' + exp);
  if (already && already.length) {
    lines.push('', 'ALREADY DONE in earlier attempts of this same occurrence — do NOT repeat these; verify and continue from here:');
    for (const e of already.slice(0, 30)) { let r = ''; try { r = JSON.stringify(e.result).slice(0, 300); } catch {} lines.push(`- ${e.at} · ${e.label} → ${r}`); }
  }
  if (ctx.previous && ctx.previous.length) {
    const p = ctx.previous[ctx.previous.length - 1];
    lines.push('', `The previous attempt ended as "${p.status}"${p.error ? ` (${M.errInfo(p.error.code).t}${p.error.message ? ': ' + String(p.error.message).slice(0, 300) : ''})` : ''}.` + (p.verification && p.verification.ok === false ? ` The automatic verification failed: ${p.verification.detail}. Finish what is missing.` : ''));
  }
  return lines.join('\n');
}
/* El encargo va DENTRO del primer mensaje del usuario: el agente sanea el historial que recibe y descarta cualquier mensaje con rol
   «system» (lib/context-guard.js), así que un mensaje de sistema aparte no llegaría nunca al modelo. */
function firstMessage(task, brief) {
  const instr = task.chain_prev_result ? `Resultado del paso anterior de este flujo:\n"""\n${task.chain_prev_result}\n"""\n\nAhora ejecuta este paso:\n${task.prompt}` : task.prompt;
  return { role: 'user', content: brief + '\n\n=== INSTRUCTION (from the user; this is the work to do) ===\n' + instr };
}
const lightCalls = (calls) => (Array.isArray(calls) ? calls : []).map((c) => { let args = c.args; try { if (JSON.stringify(args ?? {}).length > 6000) args = { _recortado: true, claves: Object.keys(args || {}).slice(0, 30) }; } catch { args = {}; } return { id: c.id, name: c.name, args, ...(c.thoughtSignature ? { thoughtSignature: c.thoughtSignature } : {}), ...(c.extra_content ? { extra_content: c.extra_content } : {}) }; });

/**
 * Ejecuta un intento de una tarea de agente.
 * ctx: { now(), settings, signal, journal(ev), live(ev), previous:[resumen de intentos], resumeEvents:[eventos del intento anterior],
 *        fetchImpl, baseUrl, stallMs, maxRounds }
 */
export async function runAgent(task, run, ctx) {
  const J = ctx.journal || (() => {}); const live = ctx.live || (() => {}); const t0 = ctx.now();
  const usage = { calls: 0, in: 0, out: 0, cost: 0, exact: true };
  const base = { provider: null, model: null, usage, steps: 0, tools: 0, rounds: 0, artifacts: [], verification: null, goal_satisfied: null, summary: '' };
  /* 1 · proveedor y modelo: registro único, sin keys en la tarea */
  const ai = await AIP.resolve(task.ai, { prefs: ctx.settings.ai });
  if (!ai.ok) { J({ t: 'error', code: ai.code, text: ai.reason }); return { ...base, provider: ai.provider || null, model: ai.model || null, status: 'blocked', error: M.mkError(ai.code, ai.reason) }; }
  let { provider, model } = ai; let modelSource = ai.source.model;
  const chk = await AIP.checkModel(provider, model).catch(() => ({ known: null }));
  if (chk.known === true && chk.id) model = chk.id;
  else if (chk.known === false) {
    const alt = (task.ai.fallback || modelSource !== 'task') ? await AIP.catalogDefault(provider).catch(() => '') : '';
    if (alt) { J({ t: 'notice', text: `El modelo «${model}» ya no está en el catálogo de ${ai.label}: uso «${alt}» (modelo por defecto comprobado).` }); model = alt; modelSource = 'catalog'; }
    else { const msg = `«${model}» no está en el catálogo de ${ai.label}.` + (chk.suggestions && chk.suggestions.length ? ' Parecidos disponibles: ' + chk.suggestions.join(', ') + '.' : ''); J({ t: 'error', code: 'model_unavailable', text: msg }); return { ...base, provider, model, status: 'blocked', error: M.mkError('model_unavailable', msg, { suggestions: chk.suggestions || [] }) }; }
  }
  base.provider = provider; base.model = model; base.model_source = modelSource;
  J({ t: 'ai', provider, model, source: { provider: ai.source.provider, model: modelSource }, label: ai.label });
  const secret = await internalSecret();
  if (!secret) { const e = M.mkError('internal_auth', 'El servidor no tiene CRON_SECRET: el planificador no puede identificarse ante el agente.'); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'blocked', error: e }; }

  /* 2 · mensajes (con lo ya hecho y, si es una reanudación, el hilo del intento anterior) */
  const already = FX.summary(run.occurrence_id);
  let brief = systemPrompt(task, run, ctx, ai, already);
  const events = [];                                                  /* eventos de ESTE intento (para continuar entre rondas) */
  /* reanudación: con el mismo proveedor y modelo se recupera el hilo tal cual; si cambiaron, un resumen en texto (las firmas
     internas de un modelo no valen para otro) */
  const rs = ctx.resume && Array.isArray(ctx.resume.events) && ctx.resume.events.length ? ctx.resume : null;
  const sameBrain = !!rs && rs.provider === provider && rs.model === model;
  const carry = sameBrain ? messagesFromEvents(rs.events) : [];
  if (rs && !sameBrain) {
    const done = rs.events.filter((e) => e.t === 'tool_end').slice(-40).map((e) => { let r = ''; try { r = (typeof e.result === 'string' ? e.result : JSON.stringify(e.result ?? {})).slice(0, 260); } catch {} return `- ${e.name}${e.ok === false ? ' (falló)' : ''} → ${r}`; });
    const lastSay = [...rs.events].reverse().find((e) => e.t === 'assistant' && String(e.text || '').trim());
    brief += '\n\nWORK LOG of the previous attempt (run by another model). Do not redo what is already done; re-read only what you need:\n' + done.join('\n') + (lastSay ? '\nLast message of that attempt: ' + String(lastSay.text).slice(0, 1500) : '');
  }
  const first = firstMessage(task, brief);
  let messages = carry.length ? [first, ...carry, { role: 'user', content: CONTINUE_MSG }] : [first];
  if (rs) J({ t: 'notice', text: sameBrain ? `Reanudo desde el punto guardado del intento anterior (${carry.filter((m) => m.role === 'tool').length} resultados de herramientas recuperados).` : 'El intento anterior usó otro modelo: continúo con un resumen de lo que ya hizo.' });

  const url = (ctx.baseUrl || internalBase()) + '/api/admin-ai?stream=1';
  const headers = { 'Content-Type': 'application/json', 'x-cron-secret': secret, 'x-cron-task-id': task.id, 'x-no-piggyback': '1', 'User-Agent': 'bytgon-tasklab/' + TL_EXEC_BUILD };
  const deadline = t0 + Math.max(1, task.limits.max_minutes || 30) * 60000;
  const budget = Number(task.limits.budget_usd) > 0 ? Number(task.limits.budget_usd) : null;
  const maxRounds = ctx.maxRounds || 12;
  const stop = new AbortController(); let stopWhy = null;
  const outerAbort = () => { if (!stopWhy) stopWhy = 'cancelled'; try { stop.abort(); } catch {} };
  if (ctx.signal) { if (ctx.signal.aborted) outerAbort(); else ctx.signal.addEventListener('abort', outerAbort, { once: true }); }
  const tDead = setTimeout(() => { if (!stopWhy) stopWhy = 'time_exceeded'; try { stop.abort(); } catch {} }, Math.max(1000, deadline - ctx.now())); if (tDead.unref) tDead.unref();
  const cleanup = () => { clearTimeout(tDead); if (ctx.signal) ctx.signal.removeEventListener('abort', outerAbort); };
  let last = null; let lastText = '';

  try {
    for (let round = 0; ; round++) {
      base.rounds = round + 1;
      /* v204 · Motor 2: la ejecución tiene su propia sesión en el servidor; si hace falta otra tanda, continúa el MISMO hilo (con su
         caché y su razonamiento) en vez de reenviar un historial reconstruido. Un agente anterior a la v204 ignora el campo. */
      const body = JSON.stringify({ provider, model, messages, maxSteps: task.limits.max_steps || 24, disableLovable: true, stream: true, userKeys: {}, engine: { session: true, session_id: 'tl-' + String(run.id || '').slice(0, 40) + '-' + (run.attempt || 1), budget_usd: budget || 0 /* el tope lo vigila este ejecutor (0 = el motor no pone otro) */ }, ...(task.ai.effort ? { options: { effort: task.ai.effort } } : {}),
        _cron: { taskId: task.id, taskName: task.name, runId: run.id, occurrenceId: run.occurrence_id, attempt: run.attempt, runCount: run.attempt, contRound: round, time_budget_ms: Math.max(60000, Math.min(20 * 60000, deadline - ctx.now() - 15000)) } });
      J({ t: 'round', n: round + 1, messages: messages.length });
      const r = await sseCall({ url, headers, body, signal: stop.signal, stallMs: ctx.stallMs || 120000, fetchImpl: ctx.fetchImpl, onEvent: (ev, p) => {
        if (!p || typeof p !== 'object') return;
        if (ev === 'assistant') { const e = { t: 'assistant', text: p.text || '', calls: lightCalls(p.toolCalls), ...(p.ms ? { ms: p.ms } : {}) }; events.push(e); J(e); base.steps++; if (p.text) lastText = p.text; }
        else if (ev === 'tool_start') { J({ t: 'tool_start', name: p.name, id: p.toolCallId, args: p.args }); }
        else if (ev === 'tool_end') { const e = { t: 'tool_end', name: p.name, id: p.toolCallId, ok: p.ok !== false, ...(p.ms ? { ms: p.ms } : {}), args: p.args, result: p.result }; events.push({ t: 'tool_end', name: p.name, id: p.toolCallId, result: p.result }); J(e); base.tools++; }
        else if (ev === 'notice') J({ t: 'notice', text: p.text });
        else if (ev === 'provider_error') J({ t: 'provider_error', text: p.error, recoverable: !!p.recoverable });
        else if (ev === 'context') J({ t: 'context', provider: p.provider, model: p.model, messages: p.messages, tools: p.tools, window: p.guard && p.guard.window, time_budget_ms: p.time_budget_ms, max_steps: p.max_steps });
        else if (ev === 'usage') {
          usage.calls++; usage.in += Number(p.in) || 0; usage.out += Number(p.out) || 0; usage.cost = Math.round((usage.cost + (Number(p.cost) || 0)) * 1e6) / 1e6; if (!p.exact) usage.exact = false;
          J({ t: 'usage', provider: p.provider, model: p.model, purpose: p.purpose, in: p.in, out: p.out, cost: p.cost, exact: !!p.exact, ms: p.ms, ok: p.ok !== false });
          if (budget && usage.cost >= budget && !stopWhy) { stopWhy = 'budget_exceeded'; try { stop.abort(); } catch {} }
        } else if (ev === 'phase' || ev === 'assistant_delta' || ev === 'thinking' || ev === 'tool_progress' || ev === 'tool_slow') live({ t: ev, ...(ev === 'assistant_delta' || ev === 'thinking' ? { text: String(p.text || '').slice(0, 400) } : { name: p.name, iter: p.iter, maxIters: p.maxIters, phase: p.phase }) });
      } });

      /* cortes decididos por nosotros (presupuesto, tiempo, cancelación) */
      if (stopWhy) {
        const e = stopWhy === 'budget_exceeded' ? M.mkError('budget_exceeded', `Gastado ${usage.cost.toFixed(4)} $ de un tope de ${budget} $ por ejecución.`) : stopWhy === 'time_exceeded' ? M.mkError('time_exceeded', `Se alcanzaron los ${task.limits.max_minutes} minutos máximos de la ejecución.`) : M.mkError('cancelled');
        J({ t: 'error', code: e.code, text: e.message });
        return { ...base, status: stopWhy === 'budget_exceeded' ? 'blocked' : stopWhy === 'time_exceeded' ? 'incomplete' : 'cancelled', error: e, summary: lastText.slice(0, 4000) };
      }
      /* respuesta sin streaming con un turno completo dentro (un proxy que no deja pasar SSE): vale igual */
      const plain = !r.sse && r.status === 200 && r.json && typeof r.json === 'object' && (r.json.finalText !== undefined || r.json.ok !== undefined) ? r.json : null;
      if (!r.sse && !plain) {
        const e = r.kind ? M.mkError(r.kind === 'stalled' ? 'stalled' : 'network', r.message || '') : classifyHttp(r);
        J({ t: 'error', code: e.code, text: e.message, http: r.status || null });
        return { ...base, status: e.blocks ? 'blocked' : 'failed', error: e, summary: lastText.slice(0, 4000) };
      }
      if (plain && Array.isArray(plain.steps)) for (const st of plain.steps) { if (st.type === 'assistant') { const e = { t: 'assistant', text: st.text || '', calls: lightCalls(st.toolCalls) }; events.push(e); J(e); base.steps++; } else if (st.type === 'tool_result') { events.push({ t: 'tool_end', name: st.name, id: st.toolCallId, result: st.result }); J({ t: 'tool_end', name: st.name, id: st.toolCallId, ok: !(st.result && st.result.error), args: st.args, result: st.result }); base.tools++; } }
      const d = plain || r.done; last = d;
      if (!d) { const e = M.mkError(r.kind === 'stalled' ? 'stalled' : 'connection_lost', r.message || ''); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'failed', error: e, summary: lastText.slice(0, 4000) }; }
      J({ t: 'round_end', ok: d.ok !== false, stopped_reason: d.stopped_reason || null, truncated: d.truncated === true, error_kind: d.error_kind || null, duration_ms: d.duration_ms || null, text: String(d.finalText || '').slice(0, 6000) });
      /* por si el agente (versión anterior) no emitió «usage» en vivo: totales del final */
      if (!usage.calls && d.usage_totals) { usage.calls = d.usage_totals.calls || 0; usage.in = d.usage_totals.in || 0; usage.out = d.usage_totals.out || 0; usage.cost = Number(d.usage_totals.cost) || 0; usage.exact = d.usage_totals.exact === true; }
      if (d.stopped) return { ...base, status: 'cancelled', error: M.mkError('cancelled'), summary: lastText.slice(0, 4000) };
      if (d.ok === false) {
        const e = waitOfDone(classifyProvider(kindOfDone(d), d.finalText || d.error || ''), d);   /* v253 · por código (error_kind preciso o la señal del Motor 3), no por palabras; y la espera que dice el agente */
        if (d.stopped_reason === 'context_overflow') { e.code = 'context_overflow'; e.retryable = false; }
        J({ t: 'error', code: e.code, text: e.message });
        return { ...base, status: e.blocks ? 'blocked' : 'failed', error: e, summary: String(d.finalText || '').slice(0, 4000) };
      }
      if (d.stopped_reason === 'pc_tools') { const e = M.mkError('needs_user', 'La tarea intentó usar herramientas del PC (pc_* / sys_*), que solo funcionan con el panel abierto en ese equipo. Reescribe la instrucción para que trabaje en el servidor.'); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'blocked', error: e }; }
      const needsCont = d.truncated === true || d.stopped_reason === 'iteration_limit' || d.stopped_reason === 'time_limit';
      if (!needsCont) { lastText = String(d.finalText || lastText || ''); break; }
      if (round + 1 >= maxRounds) { const e = M.mkError('steps_exhausted', `Tras ${maxRounds} tandas el agente seguía sin terminar.`); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'incomplete', error: e, summary: lastText.slice(0, 4000) }; }
      if (deadline - ctx.now() < 30000) { const e = M.mkError('time_exceeded', `Se alcanzaron los ${task.limits.max_minutes} minutos máximos de la ejecución.`); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'incomplete', error: e, summary: lastText.slice(0, 4000) }; }
      messages = [first, ...carry, ...messagesFromEvents(events), { role: 'user', content: CONTINUE_MSG }];
    }
  } finally { cleanup(); }

  /* 3 · contrato de resultado + comprobación propia */
  const pr = parseTaskResult(lastText);
  base.summary = pr.summary || '(sin texto final)'; base.artifacts = pr.artifacts || [];
  if (pr.found && pr.status === 'failed') { const e = M.mkError('agent_failed', pr.needs || pr.short || '', { retryable: false }); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'failed', error: e, goal_satisfied: false }; }
  if (pr.found && pr.status === 'blocked') { const e = M.mkError('needs_user', pr.needs || pr.short || ''); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'blocked', error: e, goal_satisfied: false }; }
  if (pr.found && pr.status === 'incomplete') { const e = M.mkError('incomplete', pr.needs || pr.short || ''); J({ t: 'error', code: e.code, text: e.message }); return { ...base, status: 'incomplete', error: e, goal_satisfied: false }; }
  /* en un flujo, la comprobación del resultado pertenece al ÚLTIMO paso */
  const v = await verify((task.chain && task.chain.length) ? { type: 'none' } : task.expect, { artifacts: base.artifacts, summary: base.summary, startedAt: t0, fetchImpl: ctx.verifyFetch || null });
  J({ t: 'verify', ok: v.ok, skipped: !!v.skipped, text: v.detail, checks: v.checks });
  base.verification = v.skipped ? null : { ok: v.ok, detail: v.detail, checks: v.checks };
  if (!v.ok) { const e = M.mkError('verification_failed', v.detail); return { ...base, status: 'incomplete', error: e, goal_satisfied: false }; }
  return { ...base, status: 'completed', error: null, goal_satisfied: v.skipped ? (pr.found ? true : null) : true, contract: pr.found };
}

/* ───────────────────────── publicación social directa (sin IA) ───────────────────────── */
export async function runSocial(task, run, ctx) {
  const J = ctx.journal || (() => {}); const sp = task.social_publish || {}; const doFetch = ctx.fetchImpl || globalThis.fetch;
  const base = { provider: null, model: null, usage: { calls: 0, in: 0, out: 0, cost: 0, exact: true }, steps: 0, tools: 0, rounds: 1, artifacts: [], verification: null, goal_satisfied: null, summary: '' };
  const secret = await internalSecret();
  if (!secret) return { ...base, status: 'blocked', error: M.mkError('internal_auth', 'El servidor no tiene CRON_SECRET.') };
  const url = (ctx.baseUrl || internalBase()) + '/api/social-publish';
  const lines = []; let failed = 0;
  for (const net of sp.networks || []) {
    const target = [net, sp.media_type || 'video', sp.media_url || '', sp.title || '', sp.caption || ''].join('|');
    const prev = FX.done({ occurrenceId: run.occurrence_id }, 'social_publish', target);
    if (prev) { const ref = (prev.result && (prev.result.url || prev.result.id)) || 'ok'; lines.push(`✓ ${net}: ya publicado en un intento anterior (${ref})`); J({ t: 'effect', name: 'social_publish', text: `${net}: ya estaba publicado, no se repite`, ref }); if (prev.result && prev.result.url) base.artifacts.push({ type: 'url', ref: prev.result.url, title: net }); continue; }
    J({ t: 'tool_start', name: 'social_publish', args: { network: net, media_type: sp.media_type } });
    const t1 = Date.now();
    try {
      const r = await doFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret, 'User-Agent': 'bytgon-tasklab/' + TL_EXEC_BUILD }, signal: ctx.signal || undefined,
        body: JSON.stringify({ network: net, media_url: sp.media_url || undefined, media_type: sp.media_type || 'video', title: sp.title || undefined, caption: sp.caption || undefined, privacy: sp.privacy || (net === 'tiktok' ? 'SELF_ONLY' : 'public') }) });
      const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = { raw: txt.slice(0, 300) }; }
      if (!r.ok || j.ok === false) { failed++; const why = String(j.error || j.raw || ('HTTP ' + r.status)).slice(0, 220); lines.push(`✗ ${net}: ${why}`); J({ t: 'tool_end', name: 'social_publish', ok: false, ms: Date.now() - t1, result: { network: net, error: why } }); }
      else { const ref = j.url || j.id || 'ok'; FX.record({ occurrenceId: run.occurrence_id, runId: run.id, taskId: task.id }, 'social_publish', target, 'Publicación en ' + net, { url: j.url || null, id: j.id || null }); lines.push(`✓ ${net}: ${ref}`); if (j.url) base.artifacts.push({ type: 'url', ref: j.url, title: net }); J({ t: 'tool_end', name: 'social_publish', ok: true, ms: Date.now() - t1, result: { network: net, url: j.url || null, id: j.id || null } }); }
    } catch (e) { if (ctx.signal && ctx.signal.aborted) return { ...base, status: 'cancelled', error: M.mkError('cancelled'), summary: lines.join('\n') }; failed++; const why = String(e && e.message || e).slice(0, 220); lines.push(`✗ ${net}: ${why}`); J({ t: 'tool_end', name: 'social_publish', ok: false, ms: Date.now() - t1, result: { network: net, error: why } }); }
    base.tools++;
  }
  base.summary = `Publicación (${sp.media_type || 'video'})\n` + lines.join('\n');
  if (failed) return { ...base, status: 'failed', error: M.mkError('publish_failed', lines.filter((l) => l.startsWith('✗')).join(' · ')), goal_satisfied: false };
  return { ...base, status: 'completed', error: null, goal_satisfied: true };
}

/* ───────────────────────── comprobación HTTP (sin IA) ───────────────────────── */
export async function runCheck(task, run, ctx) {
  const J = ctx.journal || (() => {}); const c = task.check || {};
  const base = { provider: null, model: null, usage: { calls: 0, in: 0, out: 0, cost: 0, exact: true }, steps: 0, tools: 1, rounds: 1, artifacts: [{ type: 'url', ref: c.url }], verification: null, goal_satisfied: null, summary: '' };
  const r = await fetchCheck(c.url, { contains: c.contains, timeoutMs: (c.timeout_s || 20) * 1000, method: c.method || 'GET', fetchImpl: ctx.verifyFetch || ctx.fetchImpl || null });
  const want = String(c.expect_status || '2xx'); const stOk = /^[1-5]xx$/.test(want) ? String(r.status)[0] === want[0] : String(r.status) === want;
  const ok = stOk && (c.contains ? r.contains_ok === true : true);
  const detail = r.status ? `${c.url} → HTTP ${r.status} en ${r.ms} ms${c.contains ? (r.contains_ok ? ` · contiene «${c.contains}»` : ` · NO contiene «${c.contains}»`) : ''}` : `${c.url} → sin respuesta (${r.error || 'error de red'})`;
  J({ t: 'verify', ok, text: detail, checks: [{ url: c.url, status: r.status, ms: r.ms }] });
  base.summary = detail; base.verification = { ok, detail, checks: [{ url: c.url, status: r.status, ms: r.ms }] };
  if (!ok) return { ...base, status: 'failed', error: M.mkError('check_failed', detail), goal_satisfied: false };
  return { ...base, status: 'completed', error: null, goal_satisfied: true };
}

/* ───────────────────────── recordatorio (sin IA: solo avisa) ───────────────────────── */
export async function runReminder(task, run, ctx) {
  const J = ctx.journal || (() => {}); const notes = (task.reminder && task.reminder.notes) || '';
  J({ t: 'notice', text: 'Recordatorio entregado.' });
  return { provider: null, model: null, usage: { calls: 0, in: 0, out: 0, cost: 0, exact: true }, steps: 0, tools: 0, rounds: 1, artifacts: [], verification: null, goal_satisfied: true, status: 'completed', error: null, summary: notes ? String(notes).slice(0, 2000) : task.name, reminder: true };
}

export async function execute(task, run, ctx) {
  if (task.kind === 'social') return runSocial(task, run, ctx);
  if (task.kind === 'check') return runCheck(task, run, ctx);
  if (task.kind === 'reminder') return runReminder(task, run, ctx);
  return runAgent(task, run, ctx);
}
export default { TL_EXEC_BUILD, internalBase, internalSecret, sseCall, classifyProvider, kindOfDone, waitOfDone, coreMessage, parseTaskResult, verify, messagesFromEvents, runAgent, runSocial, runCheck, runReminder, execute };
