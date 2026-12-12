// lib/tl-diag.js — 🐲 Bytgon · Task Lab 2 (v202) · «PROBAR EL SISTEMA»
// =====================================================================
// Una tarea real de «investigar y publicar» es una mala primera prueba: si falla, no dice dónde. Estas pruebas van de
// menos a más y cada una aísla una pieza:
//   1. scheduler  el planificador despierta a su hora y ejecuta una tarea SIN IA (mide el retraso real)
//   2. storage    el almacén escribe, lee y tiene disco
//   3. internal   el planificador llega al agente por la red interna y se autentica (herramienta suelta, sin gasto)
//   4. provider   una llamada mínima al proveedor y modelo por defecto (unos pocos tokens)
//   5. agent      un turno completo del agente con una herramienta sin efectos externos   (con coste: una llamada real)
//   6. publish    crear un borrador de prueba y VERIFICARLO desde fuera del modelo        (con coste: una llamada real)
// Cada prueba devuelve { id, ok, ms, detail, hint }. Nunca lanza.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import ST from './tl-store.js';
import M from './tl-model.js';
import EX from './tl-exec.js';
import AIP from './ai-providers.js';
import vault from './provider-keys.js';

export const TL_DIAG_BUILD = '202.0';
export const STEPS = [
  { id: 'scheduler', title: 'Planificador', desc: 'Programa una tarea sin IA para dentro de 2 segundos y mide cuándo se ejecuta.', cost: false },
  { id: 'storage', title: 'Almacén y disco', desc: 'Escribe, lee y borra un archivo de prueba; mira el espacio libre.', cost: false },
  { id: 'internal', title: 'Conexión interna con el agente', desc: 'Llama al agente por 127.0.0.1 con el secreto interno y ejecuta una herramienta de solo lectura.', cost: false },
  { id: 'provider', title: 'Proveedor y modelo por defecto', desc: 'Una llamada mínima («responde OK») al proveedor que usarían las tareas.', cost: false },
  { id: 'agent', title: 'Turno completo del agente', desc: 'El agente usa una herramienta sin efectos y responde. Es una llamada real al modelo con todo su contexto.', cost: true },
  { id: 'publish', title: 'Crear un borrador y verificarlo', desc: 'El agente escribe un archivo de prueba y el Task Lab comprueba por su cuenta que existe. Luego lo borra.', cost: true },
];
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const res = (id, ok, t0, detail, hint = '', extra = {}) => ({ id, ok: !!ok, ms: Date.now() - t0, detail: String(detail || '').slice(0, 900), hint: String(hint || '').slice(0, 500), ...extra });

/** Llamada mínima a un proveedor, sin pasar por el agente (cuesta unos pocos tokens). { ok, status, ms, text, error } */
export async function pingProvider(provider, model, { timeoutMs = 30000, fetchImpl = null } = {}) {
  const doFetch = fetchImpl || globalThis.fetch; const t0 = Date.now(); const p = AIP.canonical(provider);
  if (p === 'chatgpt_plan') {   /* v207 · el plan de ChatGPT no lleva key: la prueba mínima va por su sesión (lib/pv-chatgpt.js) */
    try { const CG = (await import('./pv-chatgpt.js')).default; const r = await CG.test({ model: String(model || '') }); if (r.ok) return { ok: true, status: 200, ms: r.ms, text: r.text }; return { ok: false, status: r.kind === 'limit' ? 429 : (r.kind === 'reauth' || r.kind === 'not_connected' ? 401 : 0), ms: r.ms, error: r.kind === 'reauth' || r.kind === 'not_connected' ? M.mkError('credential_missing', r.error) : EX.classifyProvider('', r.error) }; }
    catch (e) { return { ok: false, status: 0, ms: Date.now() - t0, error: M.mkError('network', String(e && e.message || e)) }; }
  }
  let key = ''; try { key = vault.firstKey(p) || ''; } catch {}
  let cat = null; try { cat = (await import('../api/admin-providers.js')).PROVIDER_CATALOG[p] || null; } catch {}
  let kind = (cat && cat.kind) || (p === 'anthropic' ? 'anthropic' : p === 'gemini' ? 'gemini' : 'openai_compat');
  let base = (cat && cat.baseUrl) || ''; let mdl = String(model || '');
  if (p === 'custom' || p === 'ollama') { const i = mdl.indexOf('|'); if (i < 0) return { ok: false, status: 0, ms: 0, error: M.mkError('model_missing', 'El modelo de este proveedor se escribe como «URL|modelo».') }; base = mdl.slice(0, i).trim().replace(/\/+$/, ''); mdl = mdl.slice(i + 1).trim(); kind = /anthropic\.com/.test(base) ? 'anthropic' : 'openai_compat'; if (p === 'ollama' && !key) key = 'ollama'; }
  if (p === 'cloudflare') base = base.replace('{account}', process.env.CLOUDFLARE_ACCOUNT_ID || '');
  if (!key && p !== 'ollama') return { ok: false, status: 0, ms: 0, error: M.mkError('credential_missing', `Falta la key de ${AIP.label(p)} en el servidor.`) };
  const ask = 'Responde solo con la palabra: OK';
  const call = async (url, headers, body) => { const r = await doFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) }); const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} return { r, txt, j }; };
  try {
    let out;
    if (kind === 'anthropic') {
      const b = String(process.env.ANTHROPIC_BASE_URL || base || 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1$/, ''); const ws = String(process.env.ANTHROPIC_WORKSPACE_ID || '').trim();
      out = await call(b + '/v1/messages', { 'x-api-key': key, 'anthropic-version': '2023-06-01', ...(ws ? { 'anthropic-workspace-id': ws } : {}) }, { model: mdl, max_tokens: 16, messages: [{ role: 'user', content: ask }] });
      if (out.r.ok) return { ok: true, status: out.r.status, ms: Date.now() - t0, text: String(out.j && out.j.content && out.j.content[0] && out.j.content[0].text || '').slice(0, 80) };
    } else if (kind === 'gemini') {
      out = await call(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl.replace(/^models\//, ''))}:generateContent?key=${encodeURIComponent(key)}`, {}, { contents: [{ role: 'user', parts: [{ text: ask }] }], generationConfig: { maxOutputTokens: 64 } });
      if (out.r.ok) return { ok: true, status: out.r.status, ms: Date.now() - t0, text: String(out.j && out.j.candidates && out.j.candidates[0] && out.j.candidates[0].content && out.j.candidates[0].content.parts && out.j.candidates[0].content.parts.map((x) => x.text || '').join('') || '').slice(0, 80) };
    } else {
      const hdr = { Authorization: 'Bearer ' + key, ...(p === 'bytgon_router' ? { 'x-bytgon-source': 'bytgon-tasklab' } : {}) }; const u = base.replace(/\/+$/, '') + '/chat/completions';
      out = await call(u, hdr, { model: mdl, messages: [{ role: 'user', content: ask }], max_tokens: 16 });
      if (!out.r.ok && out.r.status === 400 && /max_tokens|max_completion_tokens/i.test(out.txt)) out = await call(u, hdr, { model: mdl, messages: [{ role: 'user', content: ask }], max_completion_tokens: 64 });
      if (out.r.ok) return { ok: true, status: out.r.status, ms: Date.now() - t0, text: String(out.j && out.j.choices && out.j.choices[0] && out.j.choices[0].message && out.j.choices[0].message.content || '').slice(0, 80) };
    }
    const msg = String((out.j && (out.j.error && (out.j.error.message || out.j.error) || out.j.message)) || out.txt || '').slice(0, 500);
    return { ok: false, status: out.r.status, ms: Date.now() - t0, error: EX.classifyProvider('', out.r.status + ' ' + (typeof msg === 'string' ? msg : JSON.stringify(msg))) };
  } catch (e) { return { ok: false, status: 0, ms: Date.now() - t0, error: M.mkError(/timeout|aborted/i.test(String(e && e.message)) ? 'timeout' : 'network', String(e && e.message || e)) }; }
}

async function waitTask(engine, id, ms) { const t0 = Date.now(); while (Date.now() - t0 < ms) { const t = engine.getTask(id); if (!t) return null; if (['completed', 'failed', 'blocked', 'incomplete', 'cancelled', 'expired'].includes(t.state)) return t; await sleep(250); } return engine.getTask(id); }
function probeTask(engine, input) { const { task } = engine.createTask({ ...input, tags: ['prueba-del-sistema'], notify: { success: false, failure: false, blocked: false, incomplete: false, start: false } }, { by: 'diagnóstico', source: 'diag' }); return task; }

export async function runStep(id, engine, { provider = '', model = '' } = {}) {
  const t0 = Date.now();
  try {
    if (id === 'scheduler') {
      const st = engine.status();
      if (!st.started) return res(id, false, t0, 'El planificador no está en marcha en este proceso.', 'Reinicia el servicio de Bytgon: arranca con el servidor.');
      if (!st.active) return res(id, false, t0, 'Otro proceso tiene el planificador (este está en reserva).', 'Si no debería haber otro proceso de Bytgon en esta máquina, reinicia el servicio.', { lease: st.lease });
      const when = Date.now() + 2000; const task = probeTask(engine, { kind: 'reminder', name: 'Prueba del planificador', reminder: { notes: 'prueba' }, schedule: { kind: 'once', run_at: new Date(when).toISOString() } });
      const done = await waitTask(engine, task.id, 15000); const run = ST.listRuns({ task_id: task.id, limit: 1 })[0] || null;
      try { engine.purgeTask(task.id); } catch {}
      if (!done || done.state !== 'completed' || !run) return res(id, false, t0, 'La tarea de prueba no se ejecutó en 15 segundos.', 'El planificador no está despertando: mira el registro del servicio (journalctl -u bytgon).');
      const lag = Math.max(0, Date.parse(run.started_at) - when);
      return res(id, lag < 3000, t0, `Se ejecutó ${lag} ms después de su hora.`, lag < 3000 ? '' : 'El servidor va muy cargado: el retraso debería ser de milisegundos.', { lag_ms: lag });
    }
    if (id === 'storage') {
      const dir = ST.dataDir(); const f = path.join(dir, '.prueba-' + Date.now()); ST.atomicWrite(f, 'ok'); const back = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f);
      let free = null; try { const s = fs.statfsSync(dir); free = Number(s.bavail) * Number(s.bsize); } catch {}
      const gb = free == null ? null : Math.round(free / 1e7) / 100;
      if (back !== 'ok') return res(id, false, t0, 'El archivo de prueba no se leyó igual que se escribió.', 'Revisa el disco.');
      if (gb != null && gb < 0.5) return res(id, false, t0, `Solo quedan ${gb} GB libres en el disco de datos.`, 'Libera espacio: con el disco lleno las tareas no pueden guardar su progreso.', { free_gb: gb });
      return res(id, true, t0, `Escritura y lectura correctas en ${dir}${gb != null ? ` · ${gb} GB libres` : ''}.`, gb != null && gb < 2 ? 'Queda poco disco libre: conviene liberar espacio pronto.' : '', { free_gb: gb });
    }
    if (id === 'internal') {
      const secret = await EX.internalSecret(); if (!secret) return res(id, false, t0, 'El servidor no tiene CRON_SECRET.', 'Añade CRON_SECRET=<una cadena larga al azar> al .env del servidor y reinicia.');
      const url = EX.internalBase() + '/api/admin-ai';
      let r, txt = ''; try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret, 'x-no-piggyback': '1' }, body: JSON.stringify({ run_tool: { name: 'env_where', args: {} } }), signal: AbortSignal.timeout(20000) }); txt = await r.text(); }
      catch (e) { return res(id, false, t0, `No se pudo conectar con ${url}: ${e.message}`, 'El servidor no escucha en ese puerto. Si usas otro, define BYTGON_INTERNAL_URL en el .env.'); }
      let j = null; try { j = JSON.parse(txt); } catch {}
      if (r.status === 401 || r.status === 403) return res(id, false, t0, `El agente rechazó el secreto interno (HTTP ${r.status}).`, 'El CRON_SECRET del proceso no coincide con el del .env: reinicia el servicio.');
      if (!r.ok || !j || j.ok === false) return res(id, false, t0, `Respuesta inesperada del agente (HTTP ${r.status}): ${String(j && j.error || txt).slice(0, 200)}`, 'Mira el registro del servicio.');
      return res(id, true, t0, `El agente responde por ${EX.internalBase()} (sin pasar por el dominio público).`, '', { url: EX.internalBase() });
    }
    if (id === 'provider') {
      const ai = await AIP.resolve({ provider, model }, { prefs: ST.settings().ai });
      if (!ai.ok) return res(id, false, t0, ai.reason, M.errInfo(ai.code).hint, { code: ai.code });
      const chk = await AIP.checkModel(ai.provider, ai.model).catch(() => ({ known: null }));
      if (chk.known === false) return res(id, false, t0, `«${ai.model}» no está en el catálogo de ${ai.label}.`, chk.suggestions && chk.suggestions.length ? 'Disponibles parecidos: ' + chk.suggestions.join(', ') : 'Elige otro modelo en Ajustes.', { provider: ai.provider, model: ai.model, code: 'model_unavailable' });
      const p = await pingProvider(ai.provider, ai.model);
      if (!p.ok) return res(id, false, t0, `${ai.label} · ${ai.model} → ${M.errInfo(p.error.code).t}: ${p.error.message}`, M.errInfo(p.error.code).hint, { provider: ai.provider, model: ai.model, code: p.error.code });
      return res(id, true, t0, `${ai.label} · ${ai.model} respondió «${p.text || 'OK'}» en ${p.ms} ms.`, ai.source.provider === 'task' ? '' : `Es el que usarán las tareas en «automático» (${({ settings: 'elegido en Ajustes', last_used: 'el último que funcionó en tu chat', first_configured: 'el primero con key', catalog: 'el mejor del catálogo', house: 'el de la casa' })[ai.source.provider] || ai.source.provider}).`, { provider: ai.provider, model: ai.model, catalog: chk.known });
    }
    if (id === 'agent' || id === 'publish') {
      const tag = Date.now().toString(36); const rel = 'tmp/tasklab-prueba-' + tag + '.txt';
      const input = id === 'agent'
        ? { name: 'Prueba del agente', prompt: 'Prueba del sistema: llama UNA sola vez a la herramienta env_where y responde en una frase en qué entorno estás. No hagas nada más.', limits: { max_minutes: 3, max_steps: 4 } }
        : { name: 'Prueba de borrador', prompt: `Prueba del sistema: crea el archivo ${rel} con el contenido exacto "OK ${tag}" usando la herramienta local_files (op "write"). No hagas nada más y termina.`, limits: { max_minutes: 4, max_steps: 6 }, expect: { type: 'file', path: rel } };
      const task = probeTask(engine, { ...input, provider, model, schedule: { kind: 'once', run_at: new Date(Date.now() + 1500).toISOString() }, retry: { max_attempts: 1 } });
      const done = await waitTask(engine, task.id, id === 'agent' ? 200000 : 260000); const run = ST.listRuns({ task_id: task.id, limit: 1 })[0] || null;
      let content = null; if (id === 'publish') { try { content = fs.readFileSync(path.join(ROOT(), rel), 'utf8'); fs.unlinkSync(path.join(ROOT(), rel)); } catch {} }
      const usage = (run && run.usage) || {}; const extra = { run_id: run && run.id, provider: run && run.provider, model: run && run.model, cost_usd: usage.cost || 0, tokens_in: usage.in || 0, tokens_out: usage.out || 0, tools: run && run.tools, verification: run && run.verification };
      const st = done ? done.state : 'desaparecida';
      try { if (st === 'running' || st === 'queued') engine.cancelRun(task.id, {}, 'prueba agotada'); } catch {}
      setTimeout(() => { try { engine.purgeTask(task.id); } catch {} }, 1500);
      if (!done || st !== 'completed') { const err = run && run.error; return res(id, false, t0, err ? `${M.errInfo(err.code).t}${err.message ? ': ' + err.message : ''}` : `La prueba terminó como «${st}».`, err ? M.errInfo(err.code).hint : 'Abre la ejecución para ver su diario.', extra); }
      if (id === 'agent') return res(id, (run.tools || 0) >= 1, t0, `${run.provider} · ${run.model} completó el turno con ${run.tools} herramienta(s) en ${Math.round((run.duration_ms || 0) / 100) / 10} s · ${usage.in || 0} tokens de entrada · ${(usage.cost || 0).toFixed(4)} $.`, (run.tools || 0) >= 1 ? '' : 'El modelo respondió sin usar la herramienta: puede que no admita herramientas. Elige otro modelo.', extra);
      const okFile = content != null && content.includes('OK ' + tag);
      return res(id, okFile && run.verification && run.verification.ok, t0, okFile ? `Borrador creado y verificado desde fuera del modelo (${run.verification ? run.verification.detail : rel}) · ${(usage.cost || 0).toFixed(4)} $. Archivo de prueba borrado.` : 'El agente dijo haber terminado, pero el archivo no contiene lo esperado.', okFile ? '' : 'El modelo no siguió la instrucción al pie de la letra: prueba con otro modelo.', extra);
    }
    return res(id, false, t0, 'Prueba desconocida.');
  } catch (e) { return res(id, false, t0, 'La prueba lanzó un error: ' + String(e && e.message || e), 'Mira el registro del servicio.'); }
}
/** Foto de salud (sin gasto y sin efectos). */
export async function health(engine) {
  const dir = ST.dataDir(); let free = null; try { const s = fs.statfsSync(fs.existsSync(dir) ? dir : ROOT()); free = Number(s.bavail) * Number(s.bsize); } catch {}
  const secret = !!(await EX.internalSecret());
  const tasks = ST.peek('tasks');
  return { build: TL_DIAG_BUILD, scheduler: engine.status(), internal_url: EX.internalBase(), secret, storage: { dir, free_gb: free == null ? null : Math.round(free / 1e7) / 100, tasks_rev: tasks.rev, runs: ST.peek('runs').runs.length },
    providers: await AIP.status({ prefs: ST.settings().ai }), legacy: tasks.meta.legacy || null, node: process.version, steps: STEPS };
}
export default { TL_DIAG_BUILD, STEPS, pingProvider, runStep, health };
