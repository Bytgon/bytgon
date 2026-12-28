// lib/ag-engine.js — 🐲 Bytgon · v204 «MOTOR 2» → v240 «MOTOR 3» (todos los proveedores + paralelo) · el bucle del agente: una tarea = una ejecución, de principio a fin
// =====================================================================================================================
// Qué cambia respecto al bucle de la v202:
//
//   ANTES                                                        AHORA
//   ───────────────────────────────────────────────────────────  ──────────────────────────────────────────────────────
//   Tandas de 265 s / 16 pasos; el PANEL pedía «continúa»        Una sola ejecución en el servidor hasta terminar (o hasta
//   (decenas de veces en una tarea larga) y tras un error        el tope que fije el usuario). Si se cierra el navegador,
//   había que pulsarlo a mano.                                   sigue; al volver, el panel se engancha.
//   El panel reenviaba TODO el historial, recortado y sin        El hilo exacto vive en el servidor y solo crece
//   razonamiento; el servidor lo volvía a sanear.                (lib/ag-session.js). El panel manda solo lo nuevo.
//   Solo el prompt de sistema iba en caché… y cambiaba en        Prefijo congelado + caché en TODA la conversación: cada
//   cada tanda (memoria, misiones, libro) → se reescribía.       llamada lee lo anterior a 0,025×–0,1× y escribe lo nuevo.
//   196 herramientas completas en cada llamada (≈ 80.000 tok.).  Núcleo cargado; el resto bajo demanda (tool_search).
//   Resultados de hasta 60.000 caracteres, recortados DESPUÉS.   Se dimensionan al entrar; el resto se lee con result_read.
//   Compactación propia a 480.000 caracteres → firmas rotas      Compactación del servidor, tarde, conservando los últimos
//   (10 errores 400) y pérdida de detalle.                       turnos íntegros + lo que dijo el usuario, palabra por palabra.
//   «max» por defecto y sin tope de gasto.                       Esfuerzo según la tarea, tope por ejecución, aviso y pausa.
//   Un modelo para todo.                                         Ayudantes con modelo barato para la lectura masiva.
//
// El motor no sabe de HTTP ni del panel: api/admin-ai.js le pasa lo que necesita (ejecutor de herramientas, emisores de
// eventos, lectores de memoria, adaptadores de otros proveedores) y recibe el resultado del turno. Así se prueba entero
// contra el simulador de scripts/ag-sim-anthropic.mjs sin gastar nada. Sin dependencias. Español.
// =====================================================================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import S from './ag-session.js';
import A from './ag-anthropic.js';
import P from './ag-pricing.js';
import T from './ag-toolbox.js';
import R from './ag-results.js';
import C from './ag-context.js';
import K from './ag-compact.js';
import G from './ag-governor.js';
import D from './ag-decide.js';

export const ENGINE_BUILD = 204;
export const ENGINE_NAME = 'Motor 3';

const sleep = (ms, signal) => new Promise((resolve, reject) => { if (signal && signal.aborted) return reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); const t = setTimeout(() => { if (signal) signal.removeEventListener('abort', onAbort); resolve(); }, ms); const onAbort = () => { clearTimeout(t); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })); }; if (signal) signal.addEventListener('abort', onAbort, { once: true }); });
const uid = () => Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const isAbort = (e) => !!e && (e.name === 'AbortError' || e.code === 'ABORT_ERR');
const fmtUsd = (n) => (n >= 1 ? n.toFixed(2) : n >= 0.01 ? n.toFixed(3) : n.toFixed(4)) + ' $';
const k = (n) => (n >= 1000 ? Math.round(n / 1000) + 'k' : String(Math.round(n)));

export class EngineUnavailable extends Error { constructor(m) { super(m); this.name = 'EngineUnavailable'; } }

/* Interruptor automático: si el motor falla dos veces seguidas ANTES de poder llamar al modelo (un fallo interno, no del
   proveedor), se aparta 10 minutos y el agente sigue con el bucle histórico. Un fallo del motor nunca deja a nadie sin chat. */
const breaker = { fails: 0, until: 0, last: '', at: 0 };
export function reportFailure(e) { breaker.fails++; breaker.last = String((e && e.message) || e).slice(0, 240); breaker.at = Date.now(); if (breaker.fails >= 2) breaker.until = Date.now() + 10 * 60000; return { ...breaker }; }
export function reportSuccess() { breaker.fails = 0; breaker.until = 0; }
export function breakerState() { return { ...breaker, tripped: Date.now() < breaker.until }; }

/** ¿Debe atender el Motor 2 esta petición? (si no, api/admin-ai.js sigue por el bucle histórico). */
export function shouldHandle({ body = {}, family = '', env = process.env } = {}) {
  const s = G.settings();
  if (!s.enabled) return false;
  /* v204 · el motor atiende a la API nativa de Anthropic. El resto de proveedores (Router, compatibles con OpenAI, Gemini, locales…) sigue
     en el bucle anterior salvo que se active `other_providers` (experimental). */
  if (family && family !== 'anthropic' && !s.other_providers) return false;
  if (Date.now() < breaker.until) return false;
  if (body && body.engine === false) return false;
  if (body && body.engine && typeof body.engine === 'object' && body.engine.off === true) return false;
  if (body && body.context && typeof body.context === 'object' && (body.context.mode === 'min' || body.context.mode === 'custom' || (Array.isArray(body.context.exclude) && body.context.exclude.length) || (Array.isArray(body.context.include) && body.context.include.length))) return false;   // contexto elegido a mano: lo sigue haciendo el planificador de contexto de la v170
  return true;
}

/* ───────────── catálogo y prefijo ───────────── */
function toolsMode(settings, family, model, windowTokens, nTools = 0) {
  const want = settings.tools || 'auto';
  if (family === 'anthropic') { if (want === 'all') return 'all'; return A.caps(model).tool_search ? 'defer' : 'all'; }
  if (want === 'compact' || want === 'defer') return 'compact';
  if (want === 'all') return 'all';
  /* v240 · proveedores sin carga diferida nativa (Router de Bytgon, compatibles con OpenAI, plan de ChatGPT, Gemini…): con un catálogo
     grande, el modo COMPACTO es el de fábrica (núcleo cargado + tool_search + tool_call). Con el catálogo entero, cada petición lleva
     ≈ 200.000 caracteres de definiciones (≈ 60.000 tokens) antes de la primera palabra del usuario; el prefijo compacto es la quinta
     parte y no cambia nunca dentro de la conversación (lo que la caché automática de esos proveedores necesita para acertar). */
  if (windowTokens && windowTokens < 90000) return 'compact';
  return nTools > 40 ? 'compact' : 'all';
}
function wireTools(catalog, schema) {
  const out = [];
  for (const t of catalog.loaded) out.push(A.toolDef(t, { schema }));
  for (const t of catalog.deferred) out.push(A.toolDef(t, { schema, defer: true }));
  return out;
}
function buildPrefix({ deps, settings, session, triage }) {
  const family = deps.family; const model = deps.model;
  const mode = toolsMode(settings, family, model, deps.window || 0, (deps.tools || []).length);
  const extraCore = [...(settings.core_tools || []), ...(Array.isArray(deps.coreTools) ? deps.coreTools.filter((n) => typeof n === 'string') : [])];   /* pc2 · lo que quien llama quiere cargado de entrada (un aparato conectado → device_control) */
  /* familias que la petición inicial va a necesitar: sus herramientas nacen cargadas (ahorra una búsqueda) */
  const famSet = new Set((triage && triage.families) || []);
  const core = [...T.DEFAULT_CORE, ...extraCore];
  if (famSet.size && (mode === 'defer' || mode === 'compact')) for (const t of deps.tools) { const f = T.familyOf(t.name); if (f && famSet.has(f) && !core.includes(t.name)) core.push(t.name); }
  /* v240 · en compacto, las herramientas del PC del usuario que ya están conectadas al nacer la conversación viajan DECLARADAS: las ejecuta
     el panel y un proveedor estricto solo deja llamar a funciones declaradas (las que se conecten después se piden con tool_call) */
  if (mode === 'compact') { const isCl = deps.isClientTool || ((n) => /^(pc_|sys_)/.test(n)); for (const t of (deps.tools || [])) if (t && t.name && isCl(t.name) && !core.includes(t.name)) core.push(t.name); }
  const catalog = T.buildCatalog({ tools: deps.tools, mode, coreNames: core, subagents: settings.subagents !== false && !deps.isSubagent });
  const system = deps.isSubagent
    ? [{ text: deps.systemOverride }]
    : [{ text: C.corePrompt({ toolbox: T.capabilityIndex(catalog), mode, brain: (deps.tools || []).some((t) => t && t.name === 'brain_view') }) }, { text: C.sessionContext({ ...(deps.facts || {}), terminal: (deps.tools || []).some((t) => t && t.name === 'terminal') }) }];   /* v219 */
  const wire = family === 'anthropic' ? wireTools(catalog, deps.toolSchema) : [];
  const cat = { mode: catalog.mode, loaded: catalog.loaded, deferred: catalog.deferred, families: catalog.families };
  session.freezePrefix({ system, tools: wire, catalog: cat, meta: { mode, family, mid_system: family === 'anthropic' ? A.caps(model).mid_system : false, n_loaded: catalog.loaded.length, n_deferred: catalog.deferred.length } });
  session._catalog = cat;
  session.state.preloaded = (mode === 'defer' || mode === 'compact') ? [...famSet] : [];
  return cat;
}
function catalogOf(session) {
  if (session._catalog) return session._catalog;
  const p = session.prefix(); if (p && p.catalog) { session._catalog = p.catalog; return p.catalog; }
  return { mode: 'all', loaded: [], deferred: [], families: [] };
}

/* ───────────── mensajes para proveedores no Anthropic (formato interno de api/admin-ai.js) ───────────── */
export function toInternal(view, systemText) {
  const out = [{ role: 'system', content: systemText }];
  const noteText = (t) => `[Nota de Bytgon — no es un mensaje del usuario]\n${t}`;
  /* pc2 · imágenes devueltas por herramientas: un mensaje del usuario DESPUÉS de todos los resultados de ese turno (entre dos role:"tool" no puede ir nada) */
  const toolMedia = []; const keepMedia = A.keptToolMedia(view);   /* solo las últimas capturas viajan como imagen (la misma regla que con la API nativa) */
  const flushToolMedia = () => {
    const parts = [{ type: 'text', text: '[Bytgon — imagen devuelta por ' + [...new Set(toolMedia.map((m) => m.name))].join(', ') + ': es lo que ha visto la herramienta, no un mensaje del usuario]' }];
    for (const m of toolMedia) for (const p of m.media) { let url = ''; try { url = p && p.type === 'image_ref' ? `data:${p.mime || 'image/png'};base64,${fs.readFileSync(p.path).toString('base64')}` : p && p.type === 'image_inline' && p.data ? `data:${p.mime || 'image/png'};base64,${p.data}` : ''; } catch { url = ''; } if (url) parts.push({ type: 'image_url', image_url: { url } }); }
    toolMedia.length = 0; if (parts.length > 1) out.push({ role: 'user', content: parts });
  };
  for (const e of view) {
    if (toolMedia.length && e.role !== 'tool') flushToolMedia();
    if (e.role === 'compaction') { const t = (e.block && e.block.content) || e.summary; if (t) out.push({ role: 'user', content: '[RESUMEN de la parte anterior de esta conversación — los pasos descritos ya se hicieron]\n' + t }); continue; }
    if (e.role === 'user') {
      const content = Array.isArray(e.content) ? e.content.map((p) => { if (p && p.type === 'image_ref') { try { return { type: 'image_url', image_url: { url: `data:${p.mime || 'image/png'};base64,${fs.readFileSync(p.path).toString('base64')}` } }; } catch { return { type: 'text', text: `[imagen «${p.name || ''}» no disponible]` }; } } return p; }) : e.content;
      out.push({ role: 'user', content }); continue;
    }
    if (e.role === 'assistant') { out.push({ role: 'assistant', content: e.text || '', ...(e.tool_calls && e.tool_calls.length ? { tool_calls: e.tool_calls } : {}) }); continue; }
    if (e.role === 'tool') { const _old = Array.isArray(e.media) && e.media.length && !keepMedia.has(e); out.push({ role: 'tool', tool_call_id: e.tool_call_id, name: e.name, content: String(e.content ?? '') + (_old ? A.TOOL_MEDIA_DROPPED : '') }); if (Array.isArray(e.media) && e.media.length && !_old) toolMedia.push({ name: e.name, media: e.media }); continue; }
    if (e.role === 'note') {
      const l = out[out.length - 1];
      if (l && l.role === 'user' && typeof l.content === 'string') l.content += '\n\n' + noteText(e.text);
      else if (l && l.role === 'user' && Array.isArray(l.content)) l.content = [...l.content, { type: 'text', text: noteText(e.text) }];
      else out.push({ role: 'user', content: noteText(e.text) });
    }
  }
  if (toolMedia.length) flushToolMedia();
  return out;
}

/* ───────────── el bucle ───────────── */
/**
 * Ejecuta un turno completo. Ver la lista de dependencias en README_MOTOR.md («Contrato del motor»).
 * Devuelve el objeto final del turno: { ok, finalText, stopped?, stopped_reason?, resume?, pc_pending?, engine:{…} }.
 */
/* v235 · ejecuciones con ORDEN DE PARAR que aún no han soltado la conversación (están terminando su paso en curso): id de sesión → sonda */
const stopProbes = new Map();
const isStopping = (id) => { const f = stopProbes.get(id); try { return !!(f && f()); } catch { return false; } };
export const WAITS_STOPPING = 235;
/* v240 «Motor 3» · el motor atiende a TODOS los proveedores y ejecuta en paralelo las llamadas independientes */
export const ALL_PROVIDERS = 240;
export const PARALLEL_TOOLS = 240;

export async function runTurn(deps) {
  const settings = deps.settings || G.settings();
  if (!settings.enabled && !deps.force) throw new EngineUnavailable('motor desactivado');
  const now = deps.now || (() => Date.now());
  const ephemeral = deps.sessionMode !== 'persist' || !deps.convId;
  let session = S.open(deps.convId, { ephemeral });
  let mine = S.acquire(session.id, deps.runId || '');
  /* v235 · la ejecución que ocupa la conversación tiene ORDEN DE PARAR (el usuario la pausó) y solo le falta soltar su paso en curso (una
     herramienta larga no se corta a medias). Lo nuevo no se le entrega «en vuelo» —nadie lo leería—: espera a que suelte y arranca como
     un turno normal, con el hilo tal como lo dejó. */
  if (!mine && !ephemeral && isStopping(session.id)) {
    const goneToo = () => !!((deps.signal && deps.signal.aborted) || (deps.shouldStop && deps.shouldStop()));
    const w0 = Date.now(); const maxWait = Math.max(1000, Number(deps.waitStoppingMs) || 180000); let told = false;
    while (!mine && Date.now() - w0 < maxWait && !goneToo()) {
      if (!told && Date.now() - w0 > 1200) { told = true; try { makeIO(deps).notice('⏳ La tarea que has pausado está soltando su último paso; empiezo con lo nuevo en cuanto termine.'); } catch {} }
      await new Promise((r) => setTimeout(r, 120));
      mine = S.acquire(session.id, deps.runId || '');
      if (!mine && !isStopping(session.id)) break;   /* la ha cogido otra ejecución que no está parando: se trata como siempre */
    }
    if (mine) session = S.open(deps.convId, { ephemeral });   /* el hilo, como lo dejó la ejecución pausada */
    else if (goneToo()) return { ok: false, finalText: '(Pausado por el usuario)', stopped: true };
    else if (isStopping(session.id)) return { ok: false, finalText: 'La tarea que has pausado todavía está terminando su último paso. Tu mensaje no se ha enviado: vuelve a mandarlo en cuanto acabe.', stopped_reason: 'busy', resume: false, engine: { build: ENGINE_BUILD } };
  }
  if (!mine) {
    /* Otra ejecución ya trabaja en esta conversación (otra pestaña u otro dispositivo, o esta misma tras un corte de conexión). Lo que
       escribe el usuario NO se pierde ni arranca un segundo agente en paralelo: se le entrega «en vuelo» y lo lee en su siguiente paso. */
    const cm = Array.isArray(deps.clientMessages) ? deps.clientMessages : []; const lastMsg = cm[cm.length - 1];
    const txt = !ephemeral && deps.steerWhenBusy !== false && lastMsg && lastMsg.role === 'user' ? String(S.textOf(lastMsg.content) || '').trim() : '';
    if (txt) {
      S.enqueue(session.id, { text: txt, mid: deps.userMid || '' });
      try { makeIO(deps).notice('✉ Ya hay una tarea trabajando en esta conversación: le he entregado tu mensaje y lo leerá en su siguiente paso.'); } catch {}
      return { ok: true, steered: true, finalText: '', stopped_reason: 'steered', resume: false, engine: { build: ENGINE_BUILD, session: session.id } };
    }
    return { ok: false, finalText: 'Ya hay una ejecución en curso en esta conversación. Espera a que termine o páusala.', stopped_reason: 'busy', resume: false, engine: { build: ENGINE_BUILD } };
  }
  const st = session.state; const io = makeIO(deps);
  const runId = deps.runId || uid();
  let keeper = null; let lastRequest = null;
  stopProbes.set(session.id, () => !!((deps.signal && deps.signal.aborted) || (deps.shouldStop && deps.shouldStop())));   /* v235 */
  try {
    /* 1 · qué entra de lo que manda el cliente */
    const rec = S.reconcile(session, deps.clientMessages || []);
    if (rec.mode === 'rebase' && !ephemeral) { session.newEpoch(rec.reason); st.cards = []; io.notice('🧵 El panel ya no muestra el último mensaje que conocía el servidor: empiezo un hilo nuevo a partir de lo que ves (la caché de esta conversación se reinicia una vez).'); }
    const newUser = [...rec.add].reverse().find((e) => e.role === 'user' && !e.imported) || null;
    const userTextRaw = newUser ? S.textOf(newUser.content) : '';
    const userText = deps.cleanText ? String(deps.cleanText(userTextRaw) || '') : userTextRaw;   // (los bancos quitan aquí su guion; en producción es el texto tal cual)

    /* 2 · decisiones del turno (tamaño, familias, memoria) y prefijo congelado */
    const firstTurn = !st.prefix;
    const triage = deps.isSubagent ? { size: 'normal', families: [], needs_memory: false, by: 'fijo' } : await D.triage(userText, { decider: settings.decider, keys: deps.decideKeys || {}, activeMission: !!deps.activeMission });
    if (deps.unattended && triage.size === 'quick') triage.size = 'normal';
    let catalog;
    if (!st.prefix || !session.prefix()) { catalog = buildPrefix({ deps, settings, session, triage }); st.facts = C.volatileFacts(deps.facts || {}); st.provider = deps.provider; st.model = deps.model; st.family = deps.family; }
    else catalog = catalogOf(session);
    const family = deps.family;
    /* herramientas que no existían al nacer la conversación (una personalizada recién registrada, el PC recién conectado):
       se añaden DIFERIDAS — no cambian el prefijo cacheado ni invalidan razonamiento — y se anuncian en la nota del turno */
    const known = new Set([...catalog.loaded, ...catalog.deferred].map((t) => t.name));
    const late = (deps.tools || []).filter((t) => t && t.name && !known.has(t.name) && !T.ENGINE_TOOLS.includes(t.name));
    if (late.length) {
      for (const t of late) catalog.deferred.push({ name: t.name, description: String(t.description || ''), parameters: t.parameters || { type: 'object', properties: {} } });
      const p = session.prefix();
      if (family === 'anthropic' && st.prefix.mode === 'defer') { for (const t of late) p.tools.push(A.toolDef(t, { schema: deps.toolSchema, defer: true })); }
      else if (family === 'anthropic') { /* catálogo «todo cargado»: una herramienta nueva sí cambia el prefijo → época nueva de caché, sin tocar el hilo */ for (const t of late) p.tools.push(A.toolDef(t, { schema: deps.toolSchema })); st.thinking.strips.push([0, st.last_seq]); }
      p.catalog = catalog; st.prefix.n_deferred = catalog.deferred.length;
      session.restorePrefixParts();
    }
    /* modelo o proveedor distintos de los de la última vez: el hilo es el mismo; la caché es por modelo (arranca fría) */
    if (st.model && (st.model !== deps.model || st.provider !== deps.provider)) { io.notice(`🔁 Esta conversación continúa con ${deps.model} (antes ${st.model}). El hilo es el mismo; la caché del proveedor es por modelo, así que esta primera llamada la escribe de nuevo.`); st.model = deps.model; st.provider = deps.provider; st.family = family; st.marker_seq = 0; }

    /* 3 · esfuerzo: fijo por conversación salvo que cambiarlo sea barato o lo pida el usuario */
    const chosenEffort = (deps.options && deps.options.effort) || '';
    const wantEffort = G.effortFor(settings, deps.model, chosenEffort, triage.size);
    const lastPrompt = (st.last && st.last.prompt) || 0;
    if (st.opts.effort === undefined || st.opts.effort === wantEffort) st.opts.effort = wantEffort;
    else if (chosenEffort || lastPrompt < 30000) { if (lastPrompt >= 30000) io.notice(`⚙ Cambio de esfuerzo a «${wantEffort || 'por defecto'}» a mitad de conversación: la caché del hilo se reescribe una vez (≈ ${fmtUsd(estimateRewrite(deps.model, lastPrompt))}).`); st.opts.effort = wantEffort; }
    st.opts.speed = (deps.options && deps.options.speed) || '';
    st.opts.fallbacks = !(deps.options && deps.options.fallbacks === false);

    /* 4 · añadir al hilo lo nuevo */
    for (const e of rec.add) {
      if (e.role === 'user' && !e.imported) continue;
      session.append(e);
    }
    if (newUser) {
      let msg = { role: 'user', content: newUser.content };
      if (deps.prepareUser) { try { msg = (await deps.prepareUser(msg, { session })) || msg; } catch {} }
      session.append({ role: 'user', content: msg.content, ...(deps.userMid ? { mid: deps.userMid } : {}) });
      const note = await buildTurnNote({ deps, session, settings, triage, userText, firstTurn, now });
      if (note) session.append({ role: 'note', kind: 'turn', text: note });
      /* manuales que hacen falta desde ya: familias que nacieron cargadas y el PC del usuario cuando está conectado */
      const due = [...(firstTurn ? (st.preloaded || []) : [])];
      if (deps.facts && (deps.facts.pc_folders || deps.facts.pc_control)) due.push('pc');
      const early = []; for (const f of due) await queueManualAsync({ session, family: f, notesAfter: early, deps });
      for (const t of early) session.append({ role: 'note', kind: 'manual', text: t });
    } else if (session.lastEntry() && session.lastEntry().role === 'assistant' && !(session.lastEntry().tool_calls || []).length) {
      session.append({ role: 'user', content: '(continúa)' });
    }
    session.save();

    /* 5 · gobernador y caché viva */
    const gov = new G.Governor({ budget_usd: deps.budgetUsd != null ? deps.budgetUsd : settings.budget_usd, warn_ratio: settings.warn_ratio, max_minutes: deps.maxMinutes != null ? deps.maxMinutes : settings.max_minutes, max_calls: deps.maxCalls != null ? deps.maxCalls : settings.max_calls, now });
    st.run = { id: runId, started: now(), calls: 0, cost: 0, size: triage.size, effort: st.opts.effort || '' }; st.totals.runs++;
    const keyList = String(deps.apiKey || '').split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean); let keyIdx = 0;
    if (family === 'anthropic' && settings.cache_keepalive !== false && !deps.isSubagent) {
      keeper = new G.CacheKeeper({
        everyMs: deps.keepAliveMs || 240000, maxPings: 12,
        ping: async () => { if (!lastRequest) return null; const r = await A.keepAlive({ apiKey: keyList[keyIdx], base: deps.anthropicBase, body: lastRequest.body, betas: lastRequest.betas, workspaceId: deps.workspaceId, fetchImpl: deps.fetchImpl }); const c = P.costOf(deps.model, r.usage); gov.addCost(c.cost); recordUsage({ deps, session, runId, model: deps.model, usage: r.usage, cost: c, ms: 0, ok: true, purpose: 'cache-keepalive' }); return r.usage; },
        onPing: (u, n) => { if (u) io.live('notice', { text: `♻ Caché mantenida viva (${n}) mientras termina el paso en curso.` }); },
      });
    }
    io.context({ provider: deps.provider, model: deps.model, messages: session.view().length, system_chars: (session.prefix().system || []).reduce((a, s) => a + String(s.text || '').length, 0), tools: catalog.loaded.length + catalog.deferred.length, tools_loaded: catalog.loaded.length, engine: { build: ENGINE_BUILD, session: ephemeral ? 'efímera' : 'persistente', reconcile: rec.mode, triage: { size: triage.size, by: triage.by, families: triage.families }, effort: st.opts.effort || 'por defecto', tools_mode: st.prefix.mode, budget_usd: gov.budget || null } });
    if (firstTurn && !deps.isSubagent) io.notice(`⚙ ${ENGINE_NAME}: tarea ${({ quick: 'rápida', normal: 'normal', long: 'larga', continue: 'de continuación' })[triage.size] || triage.size} · esfuerzo ${st.opts.effort || 'por defecto del modelo'} · ${catalog.loaded.length} herramientas cargadas y ${catalog.deferred.length} bajo demanda${gov.budget ? ' · tope ' + fmtUsd(gov.budget) : ''}.`);

    /* 6 · bucle */
    const out = await loop({ deps, session, settings, gov, io, catalog, keyList, getKey: () => keyList[keyIdx], nextKey: () => { if (keyIdx + 1 < keyList.length) { keyIdx++; return true; } return false; }, keeper, setLast: (r) => { lastRequest = r; }, runId, now });
    if (gov.calls > gov.failed) reportSuccess();
    out.engine = { build: ENGINE_BUILD, run: runId, calls: gov.calls, cost: Math.round(gov.cost * 1e6) / 1e6, session: ephemeral ? null : session.id, cache_share: st.last ? st.last.cache_share : null, compactions: st.compactions };
    return out;
  } finally {
    try { st.run = null; session.save(); } catch {}
    if (keeper) {
      /* tras terminar: mantener la caché unos minutos por si el usuario contesta enseguida (ajuste idle_keep_min) */
      const idle = Number(settings.idle_keep_min) || 0;
      if (idle > 0 && lastRequest && !ephemeral && !keeper.dead && (st.last && st.last.prompt > 20000)) keeper.arm(Math.max(1, Math.floor(idle / 4)));
      else keeper.stop();
      idleKeepers.set(session.id, keeper);
    }
    stopProbes.delete(session.id); S.release(session.id);
    if (ephemeral) S.dispose(session);
  }
}
const idleKeepers = new Map();
/** Al empezar otra ejecución en la misma conversación, el mantenedor en reposo se para (la nueva arma el suyo). */
function stopIdleKeeper(id) { const kp = idleKeepers.get(id); if (kp) { kp.stop(); idleKeepers.delete(id); } }

function estimateRewrite(model, promptTokens) { const p = P.prices(model, { promptTokens }); return p ? promptTokens * p.cache_write_5m / 1e6 : 0; }

function makeIO(deps) {
  const emit = deps.emit || (() => {}); const send = deps.send || (() => {});
  return {
    notice: (text, detail) => { try { emit({ type: 'notice', text, ...(detail ? { detail } : {}) }); } catch {} },
    live: (ev, data) => { try { send(ev, data); } catch {} },
    phase: (data) => { try { send('phase', data); } catch {} },
    context: (data) => { try { send('context', data); } catch {} },
    assistant: (text, toolCalls, ms) => { try { emit({ type: 'assistant', text, toolCalls, ms }); } catch {} },
    toolStart: (data) => { try { send('tool_start', data); } catch {} },
    toolEnd: (step) => { try { emit({ type: 'tool_result', ...step }); } catch {} },
    providerError: (error, recoverable, meta) => { try { emit({ type: 'provider_error', error, recoverable, ...(meta || {}) }); } catch {} },
  };
}

async function buildTurnNote({ deps, session, settings, triage, userText, firstTurn, now }) {
  if (deps.isSubagent) return '';
  const st = session.state;
  let memories = []; let missions = ''; let lessons = '';
  const wantMem = settings.memory_auto !== false && deps.autoMemory !== false && triage.size !== 'continue' && triage.needs_memory;
  /* v205 · la evocación es local e instantánea y no devuelve nada si nada viene al caso: se hace en TODOS los turnos (antes un
     mensaje «rápido» —una pregunta corta— se quedaba sin memoria justo cuando más falta hace: «¿cómo se llamaba mi marca?») */
  const wantRecall = settings.memory_auto !== false && deps.autoMemory !== false && triage.size !== 'continue';
  const jobs = [];
  if (wantRecall && deps.recall) jobs.push(Promise.resolve().then(() => deps.recall(userText)).then((m) => { memories = Array.isArray(m) ? m : []; }).catch(() => {}));
  if (deps.autoMemory !== false && deps.missionsNote) jobs.push(Promise.resolve().then(() => deps.missionsNote()).then((m) => { missions = m || ''; }).catch(() => {}));
  if (wantMem && deps.lessonsNote) jobs.push(Promise.resolve().then(() => deps.lessonsNote(userText)).then((m) => { lessons = m || ''; }).catch(() => {}));
  await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, deps.noteBudgetMs || 3000))]);
  const next = C.volatileFacts(deps.facts || {});
  let changes;
  if (firstTurn) { changes = []; for (const key of ['pending', 'gestoria', 'pc_folders', 'pc_control']) if (next[key]) changes.push(C.diffFacts({}, { [key]: next[key] })[0]); }
  else changes = C.diffFacts(st.facts || {}, next);
  st.facts = next;
  if (memories.length) session._recalled = memories.length;
  /* v205 · notas extra: lista fija o función que se evalúa DESPUÉS de evocar (el aviso «el usuario te pide recordar esto») */
  let extra = []; try { extra = typeof deps.extraNotes === 'function' ? (deps.extraNotes(userText) || []) : (deps.extraNotes || []); } catch { extra = []; } extra = Array.isArray(extra) ? extra.slice() : [];
  /* v205 · memoria esencial: va congelada en el contexto de la conversación; si el usuario (o el agente) la cambia después, o si la
     conversación nació antes de tenerla, se entrega entera UNA vez como novedad */
  const coreFp = (deps.facts && deps.facts.core_fp) || '';
  if (firstTurn) st.core_fp = coreFp;
  else if (st.core_fp === undefined ? !!coreFp : coreFp !== st.core_fp) { st.core_fp = coreFp; extra.push(coreFp && deps.facts.core ? 'La memoria esencial ha cambiado desde que empezó esta conversación. Así queda ahora (sustituye a la versión anterior):\n' + String(deps.facts.core).trim() : 'La memoria esencial ha quedado vacía: ya no hay líneas permanentes que aplicar.'); }
  return C.turnNote({ now: now(), tz: (deps.facts && deps.facts.tz) || '', memories, missions, lessons, changes: changes.filter(Boolean), first: firstTurn, extra });
}

function recordUsage({ deps, session, runId, model, usage, cost, ms, ok, purpose = 'chat', err = '', servedBy = '' }) {
  let t = cost && cost.tokens ? cost.tokens : P.tokensOf(usage);
  /* v240 · una compactación del servidor trae 0/0 arriba y sus tokens en `iterations` (ag-pricing los deja en `extras`): se anotan,
     para que el libro de uso enseñe cuánto leyó y de dónde (antes: coste con 0 tokens) */
  if (purpose === 'compaction' && cost && Array.isArray(cost.extras) && cost.extras.length && !(t.prompt || t.out)) {
    const z = { prompt: 0, out: 0, fresh: 0, cr: 0, cw5m: 0, cw1h: 0, think: 0 };
    for (const x of cost.extras) { const k = x && x.tokens; if (!k) continue; for (const key of Object.keys(z)) z[key] += Number(k[key]) || 0; }
    if (z.prompt || z.out) t = z;
  }
  const ev = {
    id: uid(), ts: Date.now(), provider: deps.provider, model: servedBy || model, purpose, kind: 'chat',
    in: t.prompt, out: t.out, cost: cost && cost.known ? cost.cost : 0, est: true, exact: false, ...(cost && !cost.known ? { unknown: true } : {}),
    ms: Math.max(0, ms || 0), ok: ok !== false, ...(deps.convId ? { conv: deps.convId } : {}), ...(err ? { err: String(err).slice(0, 180) } : {}),
    fresh: t.fresh, cache_read: t.cr, cache_write: t.cw5m + t.cw1h, ...(t.cw1h ? { cache_write_1h: t.cw1h } : {}), ...(t.think ? { think: t.think } : {}),
    eng: ENGINE_BUILD, run: runId, src: deps.src || 'panel', ...(deps.email ? { user: deps.email } : {}),
  };
  try { if (deps.usage) deps.usage(ev); } catch {}
  const tot = session.state.totals;
  if (ok !== false) { tot.calls++; tot.fresh += t.fresh; tot.cache_write += t.cw5m + t.cw1h; tot.cache_read += t.cr; tot.out += t.out; tot.cost = Math.round((tot.cost + ev.cost) * 1e6) / 1e6; const nc = P.costWithoutCache(servedBy || model, usage); if (nc) tot.cost_nocache = Math.round((tot.cost_nocache + nc) * 1e6) / 1e6; }
  else tot.failed++;
  return ev;
}

async function loop(L) {
  const { deps, session, settings, gov, io, catalog, keeper, runId, now } = L;
  const st = session.state; const family = deps.family; const model = deps.model;
  const caps = family === 'anthropic' ? A.caps(model) : { window: deps.window || 128000, max_output: 8192 };
  const profile = G.PROFILES[settings.profile] || G.PROFILES.equilibrado;
  const compactThreshold = G.compactAt(settings, caps.window);
  const isClientTool = deps.isClientTool || ((n) => /^(pc_|sys_)/.test(n));
  const light = deps.light || ((a) => a);
  stopIdleKeeper(session.id);
  let iter = 0; let cutContinues = 0; let paramFixes = 0; let emptyReplies = 0; let urgentCompactions = 0;
  const stopped = () => (deps.signal && deps.signal.aborted) || (deps.shouldStop && deps.shouldStop());
  const paused = () => { io.notice('⏸ Ejecución pausada por el usuario. Todo lo hecho queda guardado en el hilo.'); return { ok: false, finalText: '(Pausado por el usuario)', stopped: true }; };

  for (;;) {
    if (stopped()) return paused();
    const halt = gov.check();
    if (halt) { io.notice('⏱ ' + halt.text); return { ok: true, finalText: halt.text, stopped_reason: halt.reason, resume: true, paused: true }; }
    iter++;

    /* ── compactación (antes de la llamada, en un punto seguro) ── */
    const nextTokens = estimateNext(session, family);
    /* v240 · COMPACTACIÓN ADAPTATIVA. Con caché, un contexto grande es barato (se lee a una fracción) y conviene compactar tarde. Sin
       caché, cada paso paga el hilo entero: si el proveedor lleva dos o más llamadas grandes sin leer nada de caché (medido en esta
       conversación, no supuesto), el umbral baja al de «sin caché» del perfil. Si más adelante empieza a leer, vuelve al normal. */
    const obs = st.cache_obs || null;
    const noCache = family !== 'anthropic' && !!obs && obs.n >= 2 && obs.hit === 0;
    let at = noCache ? G.compactAt(settings, caps.window, { nocache: true }) : compactThreshold;
    if (noCache && !st.nocache_told) { st.nocache_told = true; io.notice(`🧮 ${deps.model || 'Este proveedor'} no está leyendo de caché (0 % en ${obs.n} llamadas): compacto antes (a partir de ≈ ${k(at)} tokens) para que cada paso no vuelva a pagar todo el hilo. Nada se pierde: el hilo completo sigue guardado.`); }
    /* v240 · TECHO DE ENTRADA. Algunas cuentas (las gratuitas de una pasarela, sobre todo) tienen un tope de tamaño por petición muy por
       debajo de la ventana del modelo. Cuando el proveedor rechaza una petición por tamaño, el tope queda apuntado en la conversación y
       desde entonces se compacta antes de volver a tocarlo. `deps.inputCap` lo fija de antemano quien lo conozca. */
    const inCap = family !== 'anthropic' ? (Number(st.in_cap) || Number(deps.inputCap) || 0) : 0;
    if (inCap > 0) at = Math.min(at, Math.max(8000, Math.floor(inCap * 0.8)));
    /* deps.compactNow: resumen pedido expresamente para este turno (lo usa la sonda en vivo; sirve para un futuro botón «resumir ahora») */
    const why = K.need({ tokens: nextTokens, window: caps.window, at }) || (iter === 1 && deps.compactNow ? 'pedida' : '');
    if (why) { try { await compactNow({ L, why, nextTokens, caps, profile, at }); } catch (e) { if (isAbort(e)) return paused(); io.notice('🧹 No se pudo compactar ahora (' + String((e && e.message) || e).slice(0, 140) + '). Sigo con el hilo completo.'); } }

    /* ── llamada al modelo (con política de reintentos) ── */
    io.phase({ phase: 'thinking', iter, maxIters: gov.maxCalls || 0, provider: deps.provider, model, turn_uid: deps.runId || undefined });
    const t0 = now(); let reply = null; let attempt = 0;
    for (;;) {
      if (stopped()) return paused();
      try {
        if (family === 'anthropic') {
          const req = A.buildRequest({ model, prefix: session.prefix(), view: session.view(), state: { mid_system: st.prefix.mid_system, marker_seq: st.marker_seq, strips: st.thinking.strips, drop_block: st.thinking.drop_block, off: st.off || {} }, opts: { effort: st.opts.effort, speed: st.opts.speed, fallbacks: st.opts.fallbacks, max_tokens: settings.max_output_tokens || 0, tail_ttl: settings.tail_ttl } });
          L.setLast({ body: req.body, betas: req.betas });
          if (keeper) keeper.arm();
          const r = await A.call({ apiKey: L.getKey(), base: deps.anthropicBase, body: req.body, betas: req.betas, signal: deps.signal, workspaceId: deps.workspaceId, onText: deps.onDelta, onThinking: deps.onThinking, fetchImpl: deps.fetchImpl });
          reply = { ...r, _tail: req.tail_seq, _n: req.n_messages, _map: req.map };
        } else {
          /* v240 · si el proveedor rechazó las herramientas en esta ejecución, el resto va sin ellas (y el modelo lo sabe) */
          const sys = (session.prefix().system || []).map((s) => s.text).join('\n\n') + (L._noTools ? NO_TOOLS_SYS : '');
          const tools = L._noTools ? [] : (catalog.mode === 'compact' ? catalog.loaded : [...catalog.loaded, ...catalog.deferred]);
          const sent = toInternal(session.view(), sys);
          /* v240 · tamaño de lo enviado, contado como lo cuentan las pasarelas que ponen un tope de entrada (vale cuando el proveedor no
             informa del uso y para no pasar de su techo), y opciones del turno: el esfuerzo que decidió el motor, la conversación (para la
             caché del proveedor) y la unidad de uso (todas las llamadas de una ejecución cuentan como un solo uso donde el proveedor lo admite) */
          if (L._toolsRef !== tools) { L._toolsRef = tools; L._toolsChars = toolsChars(tools); }
          L._sentTok = sentTokens(sent, L._toolsChars);
          const r = await deps.callOther(sent, tools, { effort: st.opts.effort || '', session: session.ephemeral ? '' : session.id, call: gov.calls + 1, unit: deps.unit || runId });
          reply = { other: true, usage_recorded: !!(r && r.usage_recorded), text: r.text || '', toolCalls: r.toolCalls || [], usage_norm: r.usage || null, notices: r.notices || [], model: r.model_used || model, stop_reason: (r.toolCalls || []).length ? 'tool_use' : 'end_turn' };
        }
        break;
      } catch (e) {
        if (isAbort(e) || stopped()) return paused();
        let kind = e.kind || (deps.classifyOther ? deps.classifyOther(e) : 'other');
        /* v240 · «no cabe» dicho con otras palabras: el tope de entrada de una cuenta gratuita o de una pasarela (no la ventana del modelo).
           Se trata como falta de sitio —compactar y reintentar— y el tope queda apuntado para no volver a chocar con él. */
        if (family !== 'anthropic' && !['rate', 'credit', 'auth', 'model'].includes(kind)) { const big = sizeRejection(e); if (big) { kind = 'context'; const learned = big.cap || (L._sentTok ? Math.floor(L._sentTok * 0.9) : 0); if (learned > 4000 && (!st.in_cap || learned < st.in_cap)) { st.in_cap = learned; session.save(); } } }
        /* v240 · lo que el proveedor DICE del rechazo (estado, código, espera; `e.m3`): un tope DIARIO, la falta de saldo o un «no
           reintentes» se enseñan a la primera; un límite de ritmo que pide esperar poco se espera y se reintenta */
        const lim = family !== 'anthropic' ? limitOf(e, kind) : null;
        if (lim && lim.limit === 'rate' && kind !== 'context') { kind = 'rate'; if (lim.wait_ms && !e.retry_after_ms) { try { e.retry_after_ms = lim.wait_ms; } catch {} } }
        const noRetry = !!(lim && lim.no_retry);
        gov.addCall(0, false);
        if (!e.usage_recorded) recordUsage({ deps, session, runId, model, usage: {}, cost: { known: true, cost: 0, tokens: P.tokensOf({}) }, ms: now() - t0, ok: false, err: e.message });   /* (si un respaldo tomó el relevo, el agente ya anotó este fallo a nombre de quien falló) */
        /* 1 · el historial enviado no casa con una firma de razonamiento: se recupera UNA vez y la decisión queda anotada */
        if (kind === 'prefix' && family === 'anthropic') {
          if (!st.thinking.drop_block && !(st.off && st.off.block_binding)) { st.thinking.drop_block = true; session.save(); io.notice('🧩 La API no reconoce parte del razonamiento anterior de esta conversación (el historial cambió antes de que el motor se hiciera cargo). Sigo sin ese razonamiento; el trabajo y los resultados se conservan.'); continue; }
          const upTo = st.last_seq; const from = stripFrom(e, session, st);
          if (!st.thinking.strips.some((r) => r[0] <= from && r[1] >= upTo)) { st.thinking.strips.push([from, upTo]); st.thinking.drop_block = false; session.save(); io.notice('🧩 Retiro el razonamiento antiguo que la API ya no acepta y continúo (queda anotado para no repetirlo).'); continue; }
        }
        /* 2 · una opción que este modelo o este intermediario no admite: se degrada para TODA la conversación */
        if (kind === 'param' && family === 'anthropic' && paramFixes < 6 && applyParamFix(e, { session, st, deps, io })) { paramFixes++; session.save(); continue; }
        /* 3 · no cabe: compactar ya */
        if (kind === 'context' && urgentCompactions < 3) { urgentCompactions++; try { const capNow = family !== 'anthropic' ? (Number(st.in_cap) || 0) : 0; const ok = await compactNow({ L, why: 'urgente', nextTokens: capNow ? Math.max(capNow, L._sentTok || 0) : caps.window, caps, profile, force: true, at: capNow ? Math.floor(capNow * 0.8) : 0 }); if (ok) continue; } catch (e2) { if (isAbort(e2)) return paused(); } }
        /* 3b · v240 · el proveedor o el modelo no acepta herramientas: como hacía el bucle anterior, se contesta SIN ellas en vez de
           fallar, y se dice una vez (si tampoco así responde, el error se enseña tal cual: no hay segundo intento) */
        if (family !== 'anthropic' && !L._noTools && (kind === 'tools' || ((kind === 'other' || kind === 'provider') && toolsRejection(e)))) { L._noTools = true; io.notice(`🧰 ${model} no acepta herramientas por este proveedor (las ha rechazado): te contesto sin ellas. Para que el agente pueda actuar —buscar, leer, crear—, elige un modelo que admita herramientas.`); continue; }
        /* 4 · transitorios: esperar y reintentar */
        if (!noRetry && (kind === 'rate' || kind === 'overloaded' || kind === 'network')) {
          /* v240 · una tarea programada tiene su propia política de reintentos (el planificador, con sus esperas): aquí, un reintento corto y se le devuelve */
          const wait = (deps.unattended && attempt >= 1) ? null : gov.retryDelay(kind, attempt, e.retry_after_ms); attempt++;
          if (wait != null) { io.notice(`🔁 ${kind === 'rate' ? 'El proveedor limita el ritmo de peticiones' : kind === 'network' ? 'Fallo de red con el proveedor' : 'El proveedor está saturado'}: reintento en ${Math.round(wait / 1000)} s (intento ${attempt}).`); try { await sleep(deps.retryScale ? wait * deps.retryScale : wait, deps.signal); } catch { return paused(); } continue; }
        }
        /* 5 · otra clave del mismo proveedor */
        if ((kind === 'auth' || kind === 'credit' || kind === 'rate') && L.nextKey()) { io.notice('🔑 Esa API key no ha servido (' + kind + '): pruebo con la siguiente.'); st.marker_seq = 0; continue; }
        const text = family === 'anthropic' ? A.describe(e) : (deps.describeOther ? deps.describeOther(e) : String(e.message || e));
        const em = errMeta(lim);   /* v240 · la señal del límite, sin palabras: error_limit (daily · rate · credit · unavailable), error_code, error_status, retry_after_s */
        io.providerError(text, kind !== 'auth' && kind !== 'model', em);
        return { ok: false, finalText: text, stopped_reason: 'provider_error', error_kind: kind === 'credit' ? 'quota' : kind, resume: kind !== 'auth' && kind !== 'model', ...em };
      }
    }

    /* ── contabilidad de la llamada ── */
    const ms = now() - t0; let usageEv;
    if (!reply.other) {
      const cost = P.costOf(model, reply.usage, { speed: st.opts.speed, servedBy: reply.model && reply.model !== model ? reply.model : '' });
      gov.addCall(cost.cost, true);
      usageEv = recordUsage({ deps, session, runId, model, usage: reply.usage, cost, ms, ok: true, servedBy: reply.model && reply.model !== model ? reply.model : '' });
      const prompt = A.promptTokens(reply.usage); const share = P.cacheShare(reply.usage);
      cacheHealth({ io, st, prompt, share, usage: reply.usage, caps, now: now() });
      st.last = { at: now(), prompt, out: Number(reply.usage.output_tokens) || 0, cache_share: Math.round(share * 1000) / 1000, model: reply.model || model };
      st.marker_seq = reply._tail || st.marker_seq;
      /* «descartar bloque» queda activo para el resto de la conversación (así lo indica la documentación): la API vuelve a
         descartar, sin cobrarlos, los mismos bloques antiguos y el razonamiento nuevo —ya sobre un hilo que solo crece— vale */
      const droppedNow = (Array.isArray(reply.input_transformations) ? reply.input_transformations : []).filter((x) => x && x.reason === 'prefix_binding_mismatch');
      if (droppedNow.length) st.thinking.dropped = Math.max(st.thinking.dropped || 0, droppedNow.length);
    } else {
      const u = reply.usage_norm || {}; const pr = deps.priceOther ? deps.priceOther(model, u.in || 0, u.out || 0, u.cost, u) : { cost: Number(u.cost) || 0 };
      gov.addCall(pr.cost || 0, true);
      /* v240 · ¿este proveedor lee de caché? Se observa en las llamadas con prompt grande a partir de la segunda (la primera siempre escribe).
         Un proveedor que no informa del uso cuenta como «sin caché»: no hay nada que demuestre lo contrario. */
      { const seenIn = u.in || L._sentTok || 0; if (seenIn >= 4000 && gov.calls > 1) { const o = st.cache_obs || (st.cache_obs = { n: 0, hit: 0 }); o.n++; if (u.in && (u.cache_read || 0) / u.in >= 0.25) o.hit++; if (o.n > 40) { o.n = Math.ceil(o.n / 2); o.hit = Math.ceil(o.hit / 2); } } }
      const ev = { id: uid(), ts: Date.now(), provider: deps.provider, model, purpose: deps.isSubagent ? 'subagent' : 'chat', kind: 'chat', ...(u.plan ? { meta: { plan: String(u.plan) } } : {}), in: u.in || 0, out: u.out || 0, cost: pr.cost || 0, est: !(typeof u.cost === 'number'), exact: typeof u.cost === 'number', ms, ok: true, ...(deps.convId ? { conv: deps.convId } : {}), ...(u.cache_read ? { cache_read: u.cache_read } : {}), ...(u.cache_write ? { cache_write: u.cache_write } : {}), eng: ENGINE_BUILD, run: runId, src: deps.src || 'panel', ...(pr.unknown ? { unknown: true } : {}) };
      try { if (deps.usage && !reply.usage_recorded) deps.usage(ev); } catch {}   /* (un respaldo entre proveedores ya anotó la suya a nombre de quien respondió) */
      const tot = st.totals; tot.calls++; tot.out += ev.out; tot.cache_read += ev.cache_read || 0; tot.fresh += Math.max(0, ev.in - (ev.cache_read || 0)); tot.cost = Math.round((tot.cost + ev.cost) * 1e6) / 1e6;
      /* sin uso informado (hay pasarelas que no lo dan en streaming): el tamaño se estima con lo enviado, para que la compactación no se quede ciega */
      const promptTok = u.in || L._sentTok || 0;
      st.last = { at: now(), prompt: promptTok, sent: L._sentTok || 0, out: u.out || 0, cache_share: u.in ? Math.round(((u.cache_read || 0) / u.in) * 1000) / 1000 : 0, model, ...(u.in ? {} : { est: true }) };
    }
    st.run.calls = gov.calls; st.run.cost = Math.round(gov.cost * 1e6) / 1e6;
    session.noteSent(gov.calls);

    /* ── respuesta → hilo ── */
    let text, toolCalls, notices = [];
    if (!reply.other) {
      const d = A.digest(reply.content); text = d.text; toolCalls = d.toolCalls; notices = d.notices;
      if (reply.stop_reason === 'refusal') {
        const cat = reply.stop_details && reply.stop_details.category ? ` (categoría: ${reply.stop_details.category})` : '';
        const msg = `Claude declinó esta petición por sus clasificadores de seguridad${cat}. No es un fallo de Bytgon: reformula la petición o elige otro modelo para este paso.`;
        io.notice('🛑 ' + msg); session.save();
        return { ok: true, finalText: (text ? text + '\n\n' : '') + msg, stopped_reason: 'refusal', resume: false };
      }
      if (reply.content.length) session.append({ role: 'assistant', raw: reply.content, text, tool_calls: toolCalls, model: reply.model || model, stop: reply.stop_reason });
      else { emptyReplies++; session.append({ role: 'assistant', text: '(sin texto)', tool_calls: [], model: reply.model || model, stop: reply.stop_reason }); }
    } else {
      text = reply.text; toolCalls = reply.toolCalls;
      notices = reply.notices || [];
      /* v240 · respuesta vacía (ni texto ni herramientas: pasa con modelos pequeños o saturados): no se deja un turno en blanco en el hilo */
      if (!text && !toolCalls.length) { emptyReplies++; session.append({ role: 'assistant', text: '(sin texto)', tool_calls: [], model: reply.model }); }
      else session.append({ role: 'assistant', text, tool_calls: toolCalls, model: reply.model });
    }
    for (const n of notices) io.notice(n);
    io.assistant(text, toolCalls.map((t) => ({ id: t.id, name: t.name, args: light(t.args), ...(t.thoughtSignature ? { thoughtSignature: t.thoughtSignature } : {}), ...(t.extra_content ? { extra_content: t.extra_content } : {}) })), ms);
    session.save();

    /* ── salida cortada por el tope de tokens ── */
    const cutCalls = (!reply.other && reply.truncated_tool_calls) || [];
    if (!reply.other && reply.stop_reason === 'max_tokens') {
      if (cutContinues >= 3) { const msg = 'La respuesta se ha cortado varias veces por el límite de salida del modelo. He guardado lo hecho; pídeme que continúe por partes más pequeñas.'; return { ok: true, finalText: (text ? text + '\n\n' : '') + msg, stopped_reason: 'max_tokens', resume: true }; }
      cutContinues++;
      /* las llamadas completas de esa respuesta se ejecutan; la que quedó a medias se le pide de nuevo */
      const note = cutCalls.length
        ? `[Bytgon] Tu respuesta se cortó por el límite de salida mientras escribías la llamada a «${cutCalls.map((c) => c.name).join('», «')}»: esa llamada NO se ejecutó. Vuelve a emitirla más corta (si el contenido es largo, divídelo en varias llamadas o escríbelo a un archivo por partes).`
        : '[Bytgon] Tu respuesta se cortó por el límite de salida. Continúa exactamente donde se cortó, sin repetir lo ya escrito.';
      if (!toolCalls.length) { session.append({ role: 'user', content: '(continúa)' }); session.append({ role: 'note', kind: 'cut', text: note }); io.notice('✂ La respuesta se cortó por el límite de salida: le pido que continúe.'); continue; }
      L._pendingNote = note;
    }
    if (!toolCalls.length) {
      if (emptyReplies && !text && emptyReplies < 3) { session.append({ role: 'user', content: '(continúa)' }); continue; }
      /* v240 · fuera de Anthropic: (a) el modelo sigue sin decir nada → se dice claro, no se entrega una respuesta en blanco; (b) el modelo ha
         ESCRITO una llamada a herramienta como texto en vez de hacerla → se le pide UNA vez que la haga de verdad */
      if (reply.other && !text) { const msg = 'El modelo no ha devuelto ninguna respuesta (ni texto ni herramientas) después de tres intentos. Suele pasar con modelos pequeños o saturados: repite el mensaje o elige otro modelo.'; io.notice('🫥 ' + msg); session.save(); return { ok: true, finalText: msg, stopped_reason: 'empty', resume: true }; }
      if (reply.other && !L._textCall && !L._noTools && textToolCall(text, catalog)) { L._textCall = true; session.append({ role: 'note', kind: 'loop', text: '[Bytgon] Has escrito una llamada a herramienta como texto. Así no se ejecuta: haz la llamada con la función de herramientas de la API (tool_calls), sin escribir JSON en el mensaje. Si no necesitas ninguna herramienta, responde al usuario con palabras.' }); session.save(); continue; }
      return { ok: true, finalText: text };
    }

    /* ── herramientas ── */
    const notesAfter = []; if (L._pendingNote) { notesAfter.push(L._pendingNote); L._pendingNote = null; }
    const pcPending = [];
    /* v240 · PARALELO. Las llamadas independientes de una misma respuesta (lecturas, búsquedas, descargas, generaciones, ayudantes) se
       ejecutan A LA VEZ, hasta `parallel_tools`; las que cambian cosas, de una en una y en el orden escrito. Los resultados entran en el
       hilo SIEMPRE en el orden original: la caché y el razonamiento firmado dependen de que el hilo sea determinista. */
    const maxPar = Math.max(1, Math.min(8, Math.floor(Number(settings.parallel_tools) || 1)));
    const compact = catalog.mode === 'compact';
    const known = (n) => catalog.loaded.some((t) => t.name === n) || catalog.deferred.some((t) => t.name === n);
    const isLoaded = (n) => catalog.loaded.some((t) => t.name === n);
    /* v240 · en compacto, una herramienta bajo demanda solo se ejecuta cuando el modelo ha recibido su ficha (parámetros) en lo que tiene a la vista */
    const needsCard = (n) => compact && !isLoaded(n) && !(st.cards || []).includes(n);
    const cardFirst = (n) => { const t = catalog.deferred.find((x) => x.name === n); (st.cards || (st.cards = [])).push(n); if (!st.loaded_tools.includes(n)) st.loaded_tools.push(n); return { ok: false, not_run: true, note: `No se ha ejecutado todavía: aún no habías visto los parámetros de «${n}». Aquí tienes su ficha; repite la llamada con tool_call {"name":"${n}","args":{…}} y los argumentos correctos.`, tool: T.card(t) }; };
    /* una herramienta del PC del usuario pedida por su nombre o, en compacto, a través de tool_call: la ejecuta el panel */
    const clientOf = (tc) => { if (isClientTool(tc.name)) return { name: tc.name, args: tc.args || {} }; if (compact && tc.name === 'tool_call' && tc.args) { const n = String(tc.args.name || '').trim(); if (isClientTool(n) && known(n)) return { name: n, args: innerArgs(tc.args) }; } return null; };
    const parOk = (tc) => maxPar > 1 && !(tc.args && tc.args.__args_parse_error) && !clientOf(tc) && T.parallelSafe(tc.name, tc.args || {});
    const runOne = async (tc) => {
      const tStart = now(); const o = { tc, tStart, tEnd: tStart, result: undefined, safe: undefined, refs: null, fams: [], aborted: false, miss: false };
      io.toolStart({ name: tc.name, toolCallId: tc.id, args: light(tc.args || {}), estimated_long: deps.isLong ? !!deps.isLong(tc.name) : false });
      if (keeper) keeper.arm();
      try {
        if (tc.args && tc.args.__args_parse_error) { o.miss = true; o.result = { error: `Los argumentos de la llamada a ${tc.name} no eran JSON válido (${tc.args.__args_parse_error}). Vuelve a emitir la llamada con JSON bien formado.` }; }
        else if (tc.name === 'tool_search') { const r = doToolSearch({ L, session, catalog, args: tc.args || {}, family, deps }); o.result = r.result; o.refs = r.refs; for (const f of r.families) o.fams.push([f, false]); }
        else if (tc.name === 'tool_call') {
          const name = String((tc.args && tc.args.name) || '').trim(); const args = innerArgs(tc.args);
          if (T.ENGINE_TOOLS.includes(name)) { o.miss = true; o.result = { error: `«${name}» se llama directamente por su nombre, no a través de tool_call.` }; }
          else if (!known(name)) { o.miss = true; o.result = unknownTool(name, catalog); }
          else if (isClientTool(name)) o.result = { error: 'Las herramientas del PC del usuario se llaman directamente por su nombre, no con tool_call.' };
          else if (args.__args_parse_error) { o.miss = true; o.result = { error: `Los argumentos de «${name}» no eran un objeto JSON válido. Repite tool_call con "args" como objeto: {"name":"${name}","args":{…}}.` }; }
          else if (needsCard(name)) { o.miss = true; o.result = cardFirst(name); }
          else { o.result = await runTool({ deps, name, args, id: tc.id }); o.fams.push([T.familyOf(name), true]); }
        }
        else if (tc.name === 'result_read') o.result = R.read({ session, ...(tc.args || {}) });
        else if (tc.name === 'conv_recall') o.result = K.recall(session, tc.args || {});
        else if (tc.name === 'subagent_run') o.result = await runSubagent({ parent: L, args: tc.args || {}, id: tc.id });
        else if (compact && !isLoaded(tc.name)) {
          /* v240 · en compacto el modelo solo tiene declaradas las herramientas cargadas. Si aun así nombra otra (los modelos pequeños lo
             hacen): una que no existe → se le dice cuáles se parecen; una del catálogo cuya ficha aún no ha visto → se le da la ficha SIN
             ejecutar nada; una cuya ficha ya tiene → se ejecuta, como si la hubiera pedido con tool_call. */
          if (!known(tc.name)) { o.miss = true; o.result = unknownTool(tc.name, catalog); }
          else if (needsCard(tc.name)) { o.miss = true; o.result = cardFirst(tc.name); }
          else { o.result = await runTool({ deps, name: tc.name, args: tc.args || {}, id: tc.id }); o.fams.push([T.familyOf(tc.name), true]); }
        }
        else { o.result = await runTool({ deps, name: tc.name, args: tc.args || {}, id: tc.id }); o.fams.push([T.familyOf(tc.name), true]); }
      } catch (e) {
        if (isAbort(e)) { o.aborted = true; o.tEnd = now(); return o; }
        o.result = { error: (e && e.message) || String(e) };
      }
      o.media = takeToolMedia(o, session);   /* pc2 · la imagen que la herramienta devuelve PARA EL MODELO */
      o.safe = o.result;
      if (!['tool_search', 'result_read', 'conv_recall'].includes(tc.name) && !o.miss && deps.safeResult) { try { o.safe = await deps.safeResult(tc.name, o.result); } catch { o.safe = o.result; } }
      o.tEnd = now(); return o;
    };
    /* al hilo y al panel: siempre en el orden en que el modelo escribió las llamadas */
    const commit = async (o) => {
      const tc = o.tc;
      for (const [f, slow] of o.fams) { if (slow) await queueManualAsync({ session, family: f, notesAfter, deps }); else queueManual({ session, family: f, notesAfter, deps }); }
      const ing = R.ingest({ session, name: tc.name, result: o.safe, profile: settings.profile });
      session.append({ role: 'tool', tool_call_id: tc.id, name: tc.name, content: ing.content, ...(o.media ? { media: o.media } : {}), ...(ing.err ? { err: true } : {}), ...(ing.ref ? { ref: ing.ref, chars: ing.chars } : {}), ...(o.refs && o.refs.length && family === 'anthropic' && st.prefix.mode === 'defer' ? { refs: o.refs } : {}), ms: o.tEnd - o.tStart });
      const uiResult = deps.uiResult ? deps.uiResult(tc.name, o.result, o.safe) : o.safe;
      io.toolEnd({ name: tc.name, toolCallId: tc.id, args: light(tc.args), result: uiResult, ms: o.tEnd - o.tStart, convo_chars: ing.content.length });
      /* v240 · fallos seguidos de un modelo que no acierta con las herramientas (nombre que no existe, ficha sin ver, argumentos rotos) y
         búsquedas seguidas sin usar nada: cualquier herramienta que sí se ejecuta pone los dos contadores a cero */
      if (o.miss) L._miss = (L._miss || 0) + 1; else if (tc.name !== 'tool_search') { L._miss = 0; if (L._search) L._search.streak = 0; }
      return gov.toolSeen(tc.name, tc.args, ing.content);
    };
    let idx = 0;
    while (idx < toolCalls.length) {
      if (stopped()) { closeRest(session, toolCalls.slice(idx), io, light, 'pausa del usuario'); session.save(); return paused(); }
      const tc = toolCalls[idx];
      if (clientOf(tc)) {
        /* herramientas del PC del usuario: las ejecuta el panel; el turno termina limpio y se reanuda con sus resultados */
        for (const rest of toolCalls.slice(idx)) {
          const cl = clientOf(rest);
          if (cl) { pcPending.push({ id: rest.id, name: cl.name, args: cl.args }); io.notice(`🖥 ${cl.name} se ejecutará en el PC del usuario…`); }
          else { const stub = { interrupted: true, reason: 'pc_handoff', note: 'No se ejecutó aún: el turno pasó el control al PC del usuario. Repite esta llamada al continuar.' }; session.append({ role: 'tool', tool_call_id: rest.id, name: rest.name, content: JSON.stringify(stub) }); io.toolEnd({ name: rest.name, toolCallId: rest.id, args: light(rest.args), result: stub }); }
        }
        break;
      }
      /* lote: esta llamada y las siguientes que pueden ir a la vez con ella */
      let end = idx + 1;
      if (parOk(tc)) while (end < toolCalls.length && end - idx < 16 && parOk(toolCalls[end])) end++;
      const batch = toolCalls.slice(idx, end); const outs = new Array(batch.length);
      if (batch.length > 1) io.live('parallel', { n: batch.length, max: maxPar, tools: batch.map((b) => b.name) });
      await new Promise((resolve) => {
        let running = 0; let nextStart = 0; let halt = false;
        const pump = () => {
          while (!halt && running < maxPar && nextStart < batch.length) {
            if (nextStart > 0 && stopped()) { halt = true; break; }
            const kk = nextStart++; running++;
            runOne(batch[kk]).then((o) => { outs[kk] = o; if (o.aborted) halt = true; }, (e) => { const err = { error: (e && e.message) || String(e) }; outs[kk] = { tc: batch[kk], tStart: now(), tEnd: now(), result: err, safe: err, refs: null, fams: [], aborted: false }; }).then(() => { running--; pump(); });
          }
          if (running === 0 && (halt || nextStart >= batch.length)) resolve();
        };
        pump();
      });
      let cut = false; let loopStop = '';
      for (let kk = 0; kk < batch.length; kk++) {
        const o = outs[kk];
        if (!o || o.aborted) { cut = true; closeRest(session, [batch[kk]], io, light, 'pausa del usuario'); continue; }   /* lo que SÍ terminó se conserva */
        const rep = await commit(o);
        if (rep === 'warn') notesAfter.push(`[Bytgon] Has repetido ${o.tc.name} con los mismos argumentos y el mismo resultado varias veces. Repetirlo no va a cambiar nada: cambia de enfoque, usa otra herramienta o, si falta algo que solo el usuario puede dar, díselo.`);
        if (rep === 'stop' && !loopStop) loopStop = o.tc.name;
      }
      if (cut) { closeRest(session, toolCalls.slice(end), io, light, 'pausa del usuario'); session.save(); return paused(); }
      if (loopStop) { closeRest(session, toolCalls.slice(end), io, light, 'bucle detectado'); session.save(); const msg = `He detenido la ejecución porque la misma llamada (${loopStop}) se repetía sin cambios. Lo hecho está guardado; dime cómo quieres que siga.`; io.notice('🔁 ' + msg); return { ok: true, finalText: msg, stopped_reason: 'loop', resume: true }; }
      idx = end;
    }
    /* v240 · un modelo que no consigue usar las herramientas (seis fallos seguidos) o que se queda buscando sin usar nada: se para aquí, con el
       hilo en orden, en vez de gastar una llamada tras otra */
    if (!pcPending.length && ((L._miss || 0) >= 6 || (L._search && (L._search.streak >= 8 || (L._search.last && L._search.last.n >= 5))))) {
      session.save();
      const msg = (L._miss || 0) >= 6
        ? 'He detenido la ejecución porque el modelo no consigue usar las herramientas (seis intentos seguidos fallidos). Suele pasar con modelos pequeños: repite la petición con más detalle o elige otro modelo.'
        : 'He detenido la ejecución porque el modelo se ha quedado buscando herramientas sin llegar a usar ninguna. Suele pasar con modelos pequeños: repite la petición con más detalle o elige otro modelo.';
      io.notice('🔁 ' + msg); return { ok: true, finalText: msg, stopped_reason: 'loop', resume: true };
    }
    if (pcPending.length) { session.save(); return { ok: true, finalText: '', stopped_reason: 'pc_tools', pc_pending: pcPending, resume: true }; }
    /* notas tras los resultados (nunca entre dos resultados del mismo turno) */
    const inbox = S.drainInbox(session.id);
    for (const m of inbox) notesAfter.push(`[Bytgon] El usuario ha enviado este mensaje mientras trabajabas (tenlo en cuenta desde ahora; si cambia el encargo, manda lo último):\n«${m.text}»`);
    /* v206 · notas que el usuario deja desde el Cerebro mientras el agente trabaja (guía, énfasis, idea…): entran aquí, entre un paso y el siguiente */
    try { const g = typeof deps.guides === 'function' ? deps.guides() : null; if (g && g.text) { notesAfter.push(g.text); io.notice('🧭 ' + (g.label || 'Nota tuya recibida mientras trabajaba'), g.text); } } catch {}
    const bn = gov.budgetNotice(); if (bn) { notesAfter.push(bn); io.notice(`💶 Llevamos ${fmtUsd(gov.cost)} de un tope de ${fmtUsd(gov.budget)} en esta ejecución.`); }
    for (const n of notesAfter) session.append({ role: 'note', kind: 'loop', text: n });
    session.save();
  }
}

function closeRest(session, calls, io, light, why) {
  for (const tc of calls) { const stub = { interrupted: true, reason: why, note: 'No se ejecutó. Repite la llamada al continuar si sigue haciendo falta.' }; session.append({ role: 'tool', tool_call_id: tc.id, name: tc.name, content: JSON.stringify(stub) }); io.toolEnd({ name: tc.name, toolCallId: tc.id, args: light(tc.args), result: stub }); }
}
async function runTool({ deps, name, args, id = '' }) { return deps.execTool(name, args, { id }); }

/* pc2 · IMÁGENES EN EL RESULTADO DE UNA HERRAMIENTA. Una herramienta puede devolver `__images: [{ mime, base64, name }]` (hasta 2):
   salen del resultado antes de convertirlo en texto, se guardan como las imágenes del usuario (una vez, en la carpeta de la sesión)
   y el hilo lleva la referencia. En una sesión efímera no hay dónde guardarlas: viajan dentro de la propia entrada. */
export const TOOL_MEDIA = 1;
function takeToolMedia(o, session) {
  const r = o && o.result; if (!r || typeof r !== 'object' || !Array.isArray(r.__images)) return null;
  const list = r.__images; delete r.__images; const out = [];
  for (const im of list.slice(0, 2)) {
    if (!im || typeof im.base64 !== 'string' || !/^image\/(png|jpeg|webp|gif)$/.test(String(im.mime || '')) || im.base64.length > 8 * 1024 * 1024) continue;
    let ref = null; try { ref = S.saveMedia(session, 'data:' + im.mime + ';base64,' + im.base64, im.name || ''); } catch { ref = null; }
    out.push(ref || { type: 'image_inline', mime: im.mime, data: im.base64, name: String(im.name || '').slice(0, 120) });
  }
  if (out.length) r.images_attached = out.length;
  return out.length ? out : null;
}

/** Desde qué entrada hay que retirar el razonamiento cuando la API rechaza un bloque concreto. */
function stripFrom(e, session, st) {
  try {
    if (e.path && Number.isInteger(e.path.message)) {
      const req = A.buildRequest({ model: session.state.model, prefix: session.prefix(), view: session.view(), state: { mid_system: st.prefix.mid_system, strips: st.thinking.strips, off: st.off || {} }, opts: {} });
      const m = req.map[e.path.message]; if (m && m.seqs.length) return m.seqs[0];
    }
  } catch {}
  return 0;
}
/** Degrada una opción que la API ha rechazado. Devuelve true si hay algo que reintentar. */
function applyParamFix(e, { session, st, deps, io }) {
  st.off = st.off || {}; const p = e.param;
  const once = (key, text) => { if (st.off[key]) return false; st.off[key] = true; if (text) io.notice(text); return true; };
  if (p === 'mid_system') { if (st.prefix.mid_system === false) return false; st.prefix.mid_system = false; io.notice('⚙ Este modelo no admite notas del sistema dentro de la conversación: las envío como texto tras los resultados.'); return true; }
  if (p === 'block_binding') return once('block_binding') && ((st.thinking.drop_block = false), st.thinking.strips.push([0, st.last_seq]), true);
  if (p === 'ttl') return once('ttl', '⚙ Este intermediario no admite caché de 1 hora: uso la de 5 minutos.');
  if (p === 'fallbacks') return once('fallbacks');
  if (p === 'speed') return once('speed');
  if (p === 'effort') return once('effort', '⚙ Este modelo no admite el parámetro de esfuerzo: sigo sin él.');
  if (p === 'display') return once('display');
  if (p === 'betas') { if (st.off.fallbacks && st.off.speed) return false; st.off.fallbacks = true; st.off.speed = true; return true; }
  if (p === 'compaction') { st.off.compaction = true; return false; }
  if (p === 'deferral') {
    /* sin carga diferida (modelo antiguo o intermediario): catálogo completo cargado, conversación intacta */
    if (st.prefix.mode === 'all') return false;
    const prefix = session.prefix(); for (const t of prefix.tools) delete t.defer_loading;
    st.prefix.mode = 'all'; if (prefix.catalog) prefix.catalog.mode = 'all';
    session.restorePrefixParts();
    st.thinking.strips.push([0, st.last_seq]); st.off.deferral = true;
    io.notice('⚙ Este modelo o intermediario no admite herramientas bajo demanda: envío el catálogo completo.');
    return true;
  }
  return false;
}

function cacheHealth({ io, st, prompt, share, usage, caps, now }) {
  const prev = st.last;
  if (!prev || prompt < Math.max(4000, caps.min_cache || 1024)) return;
  const gap = now - prev.at;
  if (share < 0.2 && prev.prompt > 8000) {
    /* se esperaba leer casi todo de la caché y no ha sido así: decir por qué (o que no se sabe) */
    const why = gap > 3600000 ? 'ha pasado más de una hora desde la llamada anterior' : gap > 300000 ? `han pasado ${Math.round(gap / 60000)} min desde la llamada anterior y la caché del hilo dura 5` : 'el prefijo enviado ha cambiado respecto a la llamada anterior';
    st.cache_misses = (st.cache_misses || 0) + 1;
    io.notice(`🧊 Caché fría en esta llamada (solo ${Math.round(share * 100)} % leído de ${k(prompt)} tokens): ${why}.`);
  }
}

function estimateNext(session, family) {
  const st = session.state; if (!st.last) return family === 'anthropic' ? 0 : coldEstimate(session);
  /* lo último que midió el proveedor + lo que se ha añadido desde entonces (≈ 3,3 caracteres por token) */
  let added = 0; const since = st.last.at;
  for (let i = session.entries.length - 1; i >= 0; i--) { const e = session.entries[i]; if (e.ts < since) break; if (e.role === 'tool') added += String(e.content || '').length; else if (e.role === 'note') added += String(e.text || '').length; else if (e.role === 'user') added += S.textOf(e.content).length; }
  /* v240 · fuera de Anthropic manda la mayor de las dos medidas: los tokens que informó el proveedor o el tamaño contado como lo cuentan
     las pasarelas con tope de entrada (lo que decide si la petición siguiente cabe) */
  const base = family === 'anthropic' ? (st.last.prompt || 0) : Math.max(st.last.prompt || 0, st.last.sent || 0);
  return base + (st.last.out || 0) + Math.ceil(added / 3.3);
}

/* ───────────── v240 · tamaño de una petición fuera de la API nativa de Anthropic ─────────────
   Contado como lo cuentan las pasarelas que ponen un tope de entrada por petición (el Router de Bytgon entre ellas): caracteres de los
   mensajes, de las llamadas a herramientas y de las definiciones, entre 3,5; cada imagen, 1.100. */
const entryChars = (e) => (e.role === 'tool' ? String(e.content || '').length : e.role === 'assistant' ? String(e.text || '').length + (e.tool_calls && e.tool_calls.length ? JSON.stringify(e.tool_calls).length + 60 * e.tool_calls.length : 0) : e.role === 'user' ? S.textOf(e.content).length : e.role === 'note' ? String(e.text || '').length : e.role === 'compaction' ? String((e.block && e.block.content) || e.summary || '').length : 0);
function toolsChars(tools) { try { return JSON.stringify((tools || []).map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters || { type: 'object', properties: {} } } }))).length; } catch { return 0; } }
function sentTokens(sent, toolsLen = 0) {
  let chars = toolsLen; let images = 0;
  for (const m of (sent || [])) {
    const c = m.content;
    if (typeof c === 'string') chars += c.length;
    else if (Array.isArray(c)) { for (const p of c) { if (!p || typeof p !== 'object') continue; if (p.type === 'image_url' || p.type === 'input_image' || p.type === 'image') images++; else if (typeof p.text === 'string') chars += p.text.length; else { try { chars += JSON.stringify(p).length; } catch {} } } }
    if (m.tool_calls && m.tool_calls.length) { try { chars += JSON.stringify(m.tool_calls.map((tc) => ({ id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.args || {}) } }))).length; } catch {} }
  }
  return Math.ceil(chars / 3.5) + images * 1100;
}
/** Primera llamada de una conversación que el motor aún no ha medido (un historial largo que llega importado del panel): tamaño aproximado
 *  de lo que se va a enviar. Por debajo de ≈ 17.000 tokens no hay nada que vigilar y devuelve 0 (todo sigue como siempre). */
function coldEstimate(session) {
  let n = 0; for (const e of session.view()) n += entryChars(e);
  if (n < 60000) return 0;
  const p = session.prefix(); if (p) for (const s of (p.system || [])) n += String(s.text || '').length;
  return Math.ceil(n / 3.5) + 9000;
}
/** Corte «en frío»: todo lo anterior al último mensaje del usuario se resume y ese mensaje (y lo que le siga) se conserva. */
function coldPlan(session, { minShare = 0.3 } = {}) {
  if (session.pendingCalls().length) return null;
  const view = session.view(); let idx = -1;
  for (let i = view.length - 1; i >= 0; i--) if (view[i].role === 'user') { idx = i; break; }
  if (idx <= 0) return null;
  const older = view.slice(0, idx); const kept = view.slice(idx);
  if (older.filter((e) => e.role !== 'compaction').length < 3) return null;
  const a = older.reduce((x, e) => x + entryChars(e), 0); const b = kept.reduce((x, e) => x + entryChars(e), 0);
  const share = a + b ? a / (a + b) : 0;
  if (share < minShare) return null;
  return { cut_seq: older[older.length - 1].seq, kept_calls: 0, older, kept, older_share: share, cold: true };
}
/** ¿El proveedor ha rechazado la petición por TAMAÑO? Devuelve { cap } (tokens, 0 si el mensaje no lo dice) o null. */
export function sizeRejection(e) {
  const msg = String((e && e.message) || e || ''); const low = msg.toLowerCase();
  if (/\b(429|402)\b|rate limit|insufficient_quota/.test(low)) return null;
  if (!/free_request_too_large|admite peticiones de hasta|tokens de entrada y esta lleva|request too large|payload too large|context[_ ]?length|maximum context|context window|too many tokens|prompt is too long|input is too long|reduce the length|token limit exceeded|max(imum)? input tokens/.test(low)) return null;
  let cap = 0; let m = /hasta\s*~?\s*(\d+(?:[.,]\d+)?)\s*k\s+tokens/i.exec(msg);
  if (m) cap = Math.round(parseFloat(m[1].replace(',', '.')) * 1000);
  if (!cap) { m = /(?:maximum context length is|context length of|max(?:imum)? input tokens(?: is|:| of)?|limit of)\s*(\d{4,7})\s*tokens?/i.exec(msg); if (m) cap = Number(m[1]); }
  return { cap: cap > 0 ? cap : 0 };
}

/* ───────────── v240 · ayudas del modo compacto para modelos pequeños ───────────── */
/** Argumentos de tool_call tal como los mandan los modelos pequeños: «args» como texto JSON, con otro nombre, o sueltos junto a «name». */
function innerArgs(a) {
  if (!a || typeof a !== 'object') return {};
  let x = a.args; if (x === undefined) x = a.arguments !== undefined ? a.arguments : a.parameters;
  if (typeof x === 'string') { const s = x.trim(); if (!s) return {}; try { x = JSON.parse(s); } catch { return { __args_parse_error: 'args no es un objeto JSON' }; } }
  if (x && typeof x === 'object' && !Array.isArray(x)) return x;
  const { name: _n, args: _a, arguments: _b, parameters: _c, ...rest } = a;
  return Object.keys(rest).length ? rest : {};
}
function unknownTool(name, catalog) {
  const loaded = catalog.loaded.filter((t) => !T.ENGINE_TOOLS.includes(t.name));
  const near = T.suggest(name, [...loaded, ...catalog.deferred], { limit: 4 });
  const isL = (n) => loaded.some((t) => t.name === n);
  return { error: `No existe ninguna herramienta llamada «${String(name).slice(0, 80)}».`, ...(near.length ? { parecidas: near.map((n) => (isL(n) ? `${n} (ya la tienes: llámala por su nombre)` : `${n} (bajo demanda: tool_search "${n}" y después tool_call)`)) } : {}), note: 'Usa solo las herramientas que tienes declaradas o las que devuelve tool_search. Si ninguna sirve, resuélvelo con shell_exec o http_request, o díselo al usuario.' };
}
/** ¿El mensaje ENTERO es una llamada a herramienta escrita como texto? (modelos sin llamadas a función fiables) */
/* v240 · lo que se le dice al modelo cuando el proveedor ha rechazado las herramientas (va detrás del sistema, solo en esa ejecución) */
const NO_TOOLS_SYS = '\n\n# Tools are unavailable in this run\nThe provider rejected the tool definitions for this model, so you have NO tools now. Answer in plain text only and never write a tool call. If the request needs a tool (searching, reading or writing files, creating media, scheduling), say briefly that this model cannot use tools here and that choosing a tool-capable model fixes it.';
/** v240 · ¿rechaza el proveedor las HERRAMIENTAS (no el mensaje)? El agente clasifica antes ventana, credencial, saldo y modelo; de lo que
 *  queda, lo que habla de herramientas, funciones o esquemas —y no de imágenes— es esto. Es el criterio que ya usaba el bucle anterior. */
export function toolsRejection(e) {
  if (e && e.kind === 'tools') return true;
  const low = String((e && e.message) || e || '').toLowerCase();
  if (!low || /multimodal|vision|image|inline_data|media|unsupported content/.test(low)) return false;
  return /tool|function_declarations|function declaration|function[_ ]call|parameters\.type|schema/.test(low);
}
/** v240 · ¿Qué dice el proveedor de un rechazo por límite? Se decide por lo que NO depende del idioma —estado HTTP, código o tipo del
 *  error, la espera que pide (`retry-after`) y si dice que no se reintente: lo trae `e.m3`, que rellena el agente— y solo como reserva por
 *  palabras (el identificador de un agregador y poco más).
 *    daily        tope diario o cupo del día agotado: esperar dentro del turno no lo arregla → no se reintenta
 *    credit       falta saldo → no se reintenta
 *    unavailable  el proveedor dice «no reintentes» → no se reintenta
 *    rate         límite de ritmo que pide esperar poco → se espera y se reintenta
 *  Sin señales claras devuelve null y todo sigue como estaba. */
const LIMIT_DAILY = new Set(['free_daily_limit', 'free_budget_exhausted']);
const LIMIT_GONE = new Set(['free_unavailable']);
const LIMIT_CREDIT = new Set(['insufficient_quota', 'insufficient_balance', 'insufficient_credits', 'billing_error', 'payment_required']);
export function limitOf(e, kind = '') {
  const m = (e && e.m3 && typeof e.m3 === 'object') ? e.m3 : {}; const low = String((e && e.message) || e || '').toLowerCase();
  const status = Number(m.status) || 0; const code = String(m.code || '').toLowerCase(); const type = String(m.type || '').toLowerCase(); const ra = Number(m.retry_after_s) || 0;
  const out = (limit, no_retry, extra = {}) => ({ limit, no_retry, code: String(m.code || ''), status, retry_after_s: ra, ...extra });
  /* 1 · por código (no depende del idioma) */
  if (LIMIT_DAILY.has(code)) return out('daily', true);
  if (LIMIT_GONE.has(code) || m.retryable === false) return out(status === 429 ? 'daily' : 'unavailable', true);
  if (LIMIT_CREDIT.has(code) || LIMIT_CREDIT.has(type) || status === 402) return out('credit', true);
  const is429 = status === 429 || (!status && (kind === 'rate' || /\[429\]|\b429\b/.test(low)));
  if (!is429) return null;
  /* 2 · por la espera que pide: quien manda esperar diez minutos o más no habla de ritmo */
  if (ra >= 600) return out('daily', true);
  /* 3 · reserva, por palabras */
  if (/free-models-per-day|per[-_ ]day|\bdaily\b|\bdiari[oa]s?\b|for today|\bde hoy\b|\bpor hoy\b|tomorrow|ma[ñn]ana/.test(low)) return out('daily', true);
  /* 4 · un límite de ritmo que dice cuánto esperar, y es poco: se espera y se reintenta */
  if (status === 429 && ra > 0 && ra <= 120) return out('rate', false, { wait_ms: ra * 1000 });
  return null;
}
function errMeta(lim) { const o = {}; if (!lim) return o; if (lim.limit) o.error_limit = lim.limit; if (lim.code) o.error_code = String(lim.code).slice(0, 64); if (lim.status) o.error_status = lim.status; if (lim.retry_after_s) o.retry_after_s = lim.retry_after_s; return o; }
function textToolCall(text, catalog) {
  let t = String(text || '').trim(); if (t.length < 12 || t.length > 6000) return false;
  const f = /^```(?:json|tool_call|tool)?\s*([\s\S]*?)\s*```$/.exec(t); if (f) t = f[1].trim();
  const x = /^<(tool_call|function_call)>\s*([\s\S]*?)\s*<\/\1>$/.exec(t); if (x) t = x[2].trim();
  if (!t.startsWith('{') || !t.endsWith('}')) return false;
  let j; try { j = JSON.parse(t); } catch { return false; }
  const call = j && typeof j === 'object' ? (j.function && typeof j.function === 'object' ? j.function : j) : null; if (!call) return false;
  const name = String(call.name || call.tool || call.tool_name || '');
  if (!name || !(call.arguments !== undefined || call.args !== undefined || call.parameters !== undefined || x)) return false;
  return [...catalog.loaded, ...catalog.deferred].some((tt) => tt.name === name);
}
/** Un modelo pequeño puede quedarse buscando: la misma búsqueda una y otra vez, o una búsqueda tras otra sin usar nada. */
function searchGuard(L, q) {
  if (!L) return {};
  const g = L._search || (L._search = { seen: new Map(), streak: 0, last: null });
  const key = String(q).toLowerCase().replace(/\s+/g, ' ').trim(); const n = (g.seen.get(key) || 0) + 1; g.seen.set(key, n);
  g.streak++; g.last = { key, n };
  if (n >= 3) return { aviso: `Has hecho esta misma búsqueda ${n} veces y el resultado no va a cambiar. Usa una de las herramientas encontradas (tool_call) o responde al usuario.` };
  if (g.streak >= 4) return { aviso: `Llevas ${g.streak} búsquedas de herramientas seguidas sin usar ninguna. Usa lo que has encontrado (tool_call), resuélvelo con shell_exec o http_request, o responde al usuario.` };
  return {};
}
/** tool_search en modo COMPACTO: ficha entera solo de lo que casa de verdad y aún no se ha entregado; del resto de la familia, una línea
 *  por herramienta. Así una búsqueda ocupa una fracción y repetirla no vuelve a meter las mismas fichas en el hilo. */
function searchCompact({ L, st, catalog, q, limit, deps }) {
  const pool = catalog.deferred; const cards = st.cards || (st.cards = []);
  const loaded = catalog.loaded.filter((t) => !T.ENGINE_TOOLS.includes(t.name));
  const byName = (n) => pool.find((t) => t.name === n);
  const asName = q.toLowerCase().replace(/[\s-]+/g, '_');
  const guard = searchGuard(L, q);
  const exact = byName(q) || byName(asName);
  const coreExact = exact ? null : loaded.find((t) => t.name === q || t.name === asName);
  if (coreExact) return { result: { ok: true, found: 1, note: `«${coreExact.name}» ya la tienes cargada: llámala directamente por su nombre.`, ...guard }, refs: null, families: [] };
  let direct; let names;
  if (exact) { direct = [exact.name]; names = [exact.name]; }
  else { direct = T.search(q, pool, { limit, usage: deps.toolUsage || null, family: false, concept: true }); const wide = T.search(q, pool, { limit: 6, usage: deps.toolUsage || null }); names = [...direct, ...wide.filter((n) => !direct.includes(n))]; }
  const coreHits = T.search(q, loaded, { limit: 3 });
  if (!names.length) return { result: { ok: true, found: 0, note: coreHits.length ? 'No hay herramientas bajo demanda para eso, pero ya tienes cargadas: ' + coreHits.join(', ') + '.' : 'Ninguna herramienta casa con esa búsqueda. Prueba con otras palabras (español o inglés) o resuélvelo con shell_exec / http_request.', families: catalog.families, ...guard }, refs: null, families: [] };
  const fresh = direct.filter((n) => !cards.includes(n)); const again = direct.filter((n) => cards.includes(n)); const rest = names.filter((n) => !direct.includes(n));
  for (const n of fresh) cards.push(n);
  for (const n of names) if (!st.loaded_tools.includes(n)) st.loaded_tools.push(n);
  const out = { ok: true, found: names.length };
  if (fresh.length) { out.usage = 'Ejecuta la que necesites con tool_call {"name":"…","args":{…}}.'; out.tools = fresh.map((n) => T.card(byName(n))); }
  if (again.length) out.ya_entregadas = { tools: again, note: 'Sus fichas están más arriba en esta conversación: ejecútalas con tool_call; no hace falta buscarlas otra vez.' };
  if (rest.length) out.misma_familia = { tools: rest.map((n) => T.brief(byName(n))), note: 'Para usar una de estas, pide antes su ficha: tool_search {"query":"<nombre exacto>"}.' };
  if (coreHits.length && !fresh.length) out.ya_cargadas = coreHits;
  Object.assign(out, guard);
  return { result: out, refs: null, families: fresh.length ? [...new Set(fresh.map((n) => T.familyOf(n)).filter(Boolean))] : [] };
}

async function compactNow({ L, why, nextTokens, caps, profile, force = false, at = 0 }) {
  const { deps, session, settings, io, gov, runId, now } = L; const st = session.state; const family = deps.family; const model = deps.model;
  let plan = K.plan(session, { keepCalls: Number(settings.keep_calls) > 0 ? Number(settings.keep_calls) : profile.keep_calls, tailTokens: Math.floor((at || G.compactAt(settings, caps.window)) * 0.2), urgent: why === 'urgente' });
  /* v240 · conversación que el motor todavía no ha enviado dos veces (un historial largo que llega importado del panel) y que no cabe: no hay
     «petición ya enviada» donde cortar. Fuera de la API nativa de Anthropic —allí el corte tiene que respetar el razonamiento firmado— se
     resume todo lo anterior al último mensaje del usuario. */
  if (!plan && family !== 'anthropic') { const sentSince = (st.sent || []).filter((x) => x.last_seq > (st.compact_cover_seq || 0)).length; if (why === 'urgente' || sentSince < 2) plan = coldPlan(session, { minShare: why === 'urgente' ? 0 : 0.3 }); }
  if (!plan) { if (force) return false; return false; }
  io.notice(plan.cold
    ? `🧹 Esta conversación no cabe entera en lo que admite el proveedor (≈ ${k(nextTokens)} tokens): resumo todo lo anterior a tu último mensaje y sigo. El hilo completo sigue guardado.`
    : `🧹 Compacto la parte antigua de la conversación (≈ ${k(nextTokens)} tokens en contexto): resumo lo anterior y conservo íntegros los últimos ${plan.kept_calls} pasos y todo lo que has pedido. El hilo completo sigue guardado.`);
  let entry = null; const t0 = now();
  if (family === 'anthropic' && A.caps(model).compaction && !(st.off && st.off.compaction)) {
    try {
      const req = A.buildCompaction({ model, prefix: session.prefix(), older: plan.older, state: { mid_system: st.prefix.mid_system, strips: st.thinking.strips, drop_block: st.thinking.drop_block, off: st.off || {} }, opts: { effort: st.opts.effort, tail_ttl: settings.tail_ttl }, instructions: K.INSTRUCTIONS });
      const r = await A.compact({ apiKey: L.getKey(), base: deps.anthropicBase, body: req.body, betas: req.betas, signal: deps.signal, workspaceId: deps.workspaceId, fetchImpl: deps.fetchImpl });
      const cost = P.costOf(model, r.usage); gov.addCost(cost.cost);
      recordUsage({ deps, session, runId, model, usage: r.usage, cost, ms: now() - t0, ok: !!r.block, purpose: 'compaction' });
      if (r.block) entry = { role: 'compaction', kind: 'server', provider: 'anthropic', block: r.block, covers_seq: plan.cut_seq };
      else io.notice(`🧹 La API no devolvió resumen (${r.stop_reason || 'sin motivo'}): uso el resumidor propio.`);
    } catch (e) {
      if (isAbort(e)) throw e;
      if (e.kind === 'param' && e.param === 'compaction') { st.off = st.off || {}; st.off.compaction = true; }
      io.notice('🧹 La compactación del servidor no está disponible ahora (' + String(e.message || e).slice(0, 120) + '): uso el resumidor propio.');
    }
  }
  if (!entry) {
    let summary = '';
    /* v240 · lo que lee el resumidor también tiene que caber en el techo de entrada del proveedor; y cuenta en la misma unidad de uso */
    const capIn = family !== 'anthropic' ? (Number(st.in_cap) || Number(deps.inputCap) || 0) : 0;
    const maxChars = capIn > 0 ? Math.max(20000, Math.min(180000, Math.floor(capIn * 3.5 * 0.55))) : 180000;
    if (deps.llmOnce) { try { summary = String(await deps.llmOnce({ system: K.INSTRUCTIONS, user: K.renderForSummary(plan.older, { maxChars }), max_chars: 14000, unit: deps.unit || runId }) || '').trim(); } catch { summary = ''; } }
    if (!summary || summary.length < 200) summary = K.deterministicSummary(plan.older);
    entry = { role: 'compaction', kind: 'client', summary: '[RESUMEN de la parte anterior de esta conversación — los pasos descritos YA se hicieron; continúa desde el final]\n\n' + summary, covers_seq: plan.cut_seq };
    /* resumen propio: el razonamiento de los turnos conservados ya no verifica → se deja de reenviar (decisión anotada) */
    if (family === 'anthropic') st.thinking.strips.push([plan.cut_seq + 1, st.last_seq]);
  }
  const hadManuals = st.manuals.slice(); const hadTools = st.loaded_tools.slice();
  session.append(entry);
  st.compactions++; st.compact_cover_seq = plan.cut_seq; st.marker_seq = 0;
  let ledger = ''; try { ledger = deps.ledgerBlock ? deps.ledgerBlock() : ''; } catch {}
  session.append({ role: 'note', kind: 'after-compaction', text: K.afterNote(session, { cut_seq: plan.cut_seq, ledger }) });
  /* lo que estaba cargado dentro del tramo resumido deja de estarlo: los manuales vuelven a llegar al usar su familia */
  st.manuals = []; st.loaded_tools = []; st.cards = []; st.had = { manuals: hadManuals, tools: hadTools };
  if (st.last) st.last = { ...st.last, prompt: 0, sent: 0, out: 0, at: now() };          // el tamaño medido era el de antes de compactar
  session.save();
  return true;
}

/* ───────────── herramientas del motor ───────────── */
function doToolSearch({ L = null, session, catalog, args, family, deps }) {
  const st = session.state; const limit = Math.max(1, Math.min(12, Number(args.limit) || 6));
  const pool = catalog.deferred; const q = String(args.query || args.q || args.keywords || args.name || '').trim();
  if (!q) return { result: { error: 'Indica qué buscas, por ejemplo: {"query":"factura gestoria"}.' }, refs: null, families: [] };
  if (catalog.mode === 'compact') return searchCompact({ L, st, catalog, q, limit: Number(args.limit) > 0 ? limit : 4, deps });   /* v240 · fichas enteras: 4 salvo que el modelo pida otra cifra */
  const names = T.search(q, pool, { limit, usage: deps.toolUsage || null });
  /* las que ya están cargadas en el núcleo también cuentan como respuesta útil */
  const coreHits = T.search(q, catalog.loaded.filter((t) => !T.ENGINE_TOOLS.includes(t.name)), { limit: 3 });
  if (!names.length) return { result: { ok: true, found: 0, note: coreHits.length ? 'No hay herramientas bajo demanda para eso, pero ya tienes cargadas: ' + coreHits.join(', ') + '.' : 'Ninguna herramienta casa con esa búsqueda. Prueba con otras palabras (español o inglés) o resuélvelo con shell_exec / http_request.', families: catalog.families }, refs: null, families: [] };
  const fams = [...new Set(names.map((n) => T.familyOf(n)).filter(Boolean))];
  for (const n of names) if (!st.loaded_tools.includes(n)) st.loaded_tools.push(n);
  if (family === 'anthropic' && st.prefix.mode === 'defer') return { result: { ok: true, loaded: names }, refs: names, families: fams };
  return { result: { ok: true, found: names.length, tools: names, note: 'Ya están disponibles: llámalas por su nombre.' }, refs: null, families: fams };
}
function queueManual({ session, family, notesAfter, deps, media = '' }) {
  const st = session.state; if (!family || st.manuals.includes(family)) return;
  const text = C.manualFor(family, { media });
  st.manuals.push(family);
  if (text) notesAfter.push(C.manualNote(family, text));
}
async function queueManualAsync({ session, family, notesAfter, deps }) {
  if (!family || session.state.manuals.includes(family)) return;
  let media = '';
  if (family === 'media' && deps.mediaManual) { try { media = await deps.mediaManual(); } catch { media = ''; } }
  queueManual({ session, family, notesAfter, deps, media });
}

/* ───────────── ayudantes (subagentes) ───────────── */
const READ_ONLY = /^(list_dir|read_file|read_file_lines|search_in_file|search_repo|repo_map|web_search|http_request|browser|view_image|recall_memory|brain_search|memory_search|memory_read_chunk|memory_recent|env_where|analytics_sites|analytics_query|blog_sites|blog_posts|blog_seo|media_models|list_provider_models|provider_status|usage_report|list_skills|read_skill|files_browse|files_history|files_diff|list_commits|read_self|planner_overview|list_scheduled_tasks|scheduled_task_runs|gestoria_legal|img_gallery|vid_assets|deep_research|ffprobe_run|mission_status|read_file_base64|local_files|shell_exec)$/;
const SUB_PROMPT = `You are a helper agent working for Bytgon's main agent on one self-contained assignment. You have your own context: nothing from the main conversation is visible to you except the brief below, and only your final message goes back.

Work the assignment to the end with the tools you have. Read what you need, check facts at the source, and do not ask questions: if something is ambiguous, choose the most reasonable reading and say which one you took. You are here to read and report; do not change files, settings or anything outside your own working notes unless the brief says you may.

Your final message is the deliverable. Make it self-contained and dense with verified facts: answer exactly what the brief asks, in the shape it asks for; give exact values, names, paths, URLs and figures with where each came from; separate what you verified from what you inferred; list what you could not find. Leave out the story of how you searched. Write in the language of the brief.`;
async function runSubagent({ parent, args, id = '' }) {
  const { deps, session, settings, io, gov, runId } = parent;
  /* v240 · varios ayudantes pedidos en la misma respuesta trabajan A LA VEZ (hasta `parallel_helpers`); el resto espera su turno */
  const lim = Math.max(1, Math.min(6, Math.floor(Number(settings.parallel_helpers) || 1)));
  const sem = parent._subs || (parent._subs = { running: 0, waiters: [], n: 0 });
  if (sem.running >= lim) await new Promise((r) => sem.waiters.push(r));
  sem.running++; const ord = ++sem.n;
  try { return await runSubagentInner({ parent, args, id, ord }); }
  finally { sem.running--; const w = sem.waiters.shift(); if (w) w(); }
}
async function runSubagentInner({ parent, args, id = '', ord = 1 }) {
  const { deps, session, settings, io, gov, runId } = parent;
  const task = String(args.task || '').trim();
  if (task.length < 20) return { error: 'El encargo es demasiado corto. Un ayudante no ve esta conversación: escribe el objetivo, lo que ya sabes, dónde mirar y la forma exacta del informe que quieres.' };
  if (deps.isSubagent) return { error: 'Un ayudante no puede lanzar otro ayudante.' };
  const tier = ['fast', 'balanced', 'same'].includes(args.model) ? args.model : (G.PROFILES[settings.profile] || G.PROFILES.equilibrado).subagent;
  let target = null; try { target = deps.subagentModel ? await deps.subagentModel(tier) : null; } catch { target = null; }
  if (!target) target = { provider: deps.provider, model: deps.model, family: deps.family, apiKey: deps.apiKey, anthropicBase: deps.anthropicBase, callOther: deps.callOther, priceOther: deps.priceOther, window: deps.window };
  const all = args.tools === 'all';
  const isClient = deps.isClientTool || ((n) => /^(pc_|sys_)/.test(n));
  const tools = (deps.tools || []).filter((t) => t && t.name && !isClient(t.name) && !/^(subagent_run|council_deliberate|delegate_task|mission_|remember$|forget_memory$|memory_core$|schedule_task|update_scheduled_task|telegram_notify)/.test(t.name) && (all || READ_ONLY.test(t.name)));
  const budget = Math.max(0.05, Math.min(Number(settings.subagent_budget_usd) || 2, gov.budget ? Math.max(0.05, gov.budget - gov.cost) : 1e9));
  const subId = 'sub-' + uid(); const t0 = Date.now();
  io.notice(`🤖 Ayudante ${ord} en marcha (${target.model}${all ? ', puede modificar' : ', solo lectura'}): ${task.replace(/\s+/g, ' ').slice(0, 140)}…`);
  let steps = 0; let lastText = '';
  const subDeps = {
    ...deps, ...target, isSubagent: true, convId: '', sessionMode: 'ephemeral', runId: subId, force: true, unit: deps.unit || runId,   /* v240 · el ayudante cuenta en la unidad de uso del turno que lo lanza */
    clientMessages: [{ role: 'user', content: task }], tools, systemOverride: SUB_PROMPT,
    options: { effort: tier === 'same' ? (session.state.opts.effort || '') : (tier === 'balanced' ? 'medium' : 'low'), fallbacks: deps.options ? deps.options.fallbacks : undefined },
    budgetUsd: budget, maxCalls: Math.max(4, Math.min(60, Number(args.max_steps) || 30)), maxMinutes: 20,
    recall: null, missionsNote: null, lessonsNote: null, prepareUser: null, ledgerBlock: null, facts: {},
    execTool: all ? deps.execTool : async (name, a) => { if (name === 'shell_exec' || name === 'local_files') { const guard = readOnlyGuard(name, a); if (guard) return { error: guard }; } return deps.execTool(name, a); },
    emit: (step) => { if (step.type === 'assistant') { steps++; if (step.text) lastText = step.text; } else if (step.type === 'tool_result') io.live('tool_progress', { name: 'subagent_run', ...(id ? { toolCallId: id } : {}), note: `ayudante ${ord} → ${step.name}` }); },
    send: () => {}, onDelta: null, onThinking: null,
    usage: (ev) => { try { if (deps.usage) deps.usage({ ...ev, purpose: 'subagent', conv: deps.convId || ev.conv }); } catch {} },
    settings: { ...settings, subagents: false, cache_keepalive: false, idle_keep_min: 0, memory_auto: false, budget_usd: budget },
  };
  let out;
  try { out = await runTurn(subDeps); } catch (e) { if (isAbort(e)) throw e; return { error: 'El ayudante falló: ' + String((e && e.message) || e).slice(0, 300) }; }
  const cost = (out.engine && out.engine.cost) || 0; gov.addCost(cost);
  const report = String(out.finalText || lastText || '').trim();
  /* el informe completo se guarda con la conversación principal (auditable y recuperable) */
  try { if (!session.ephemeral) { fs.mkdirSync(session.subDir, { recursive: true }); fs.writeFileSync(path.join(session.subDir, subId + '.json'), JSON.stringify({ id: subId, task, model: target.model, tier, cost, steps, ms: Date.now() - t0, ok: out.ok !== false, report })); } } catch {}
  io.notice(`🤖 Ayudante ${ord} terminado: ${steps} pasos · ${fmtUsd(cost)} · ${Math.round((Date.now() - t0) / 1000)} s.`);
  if (out.ok === false) return { ok: false, error: 'El ayudante no pudo terminar: ' + report.slice(0, 600), model: target.model, cost_usd: cost };
  return { ok: true, report, model: target.model, steps, cost_usd: Math.round(cost * 1e4) / 1e4, ...(out.stopped_reason ? { note: 'El ayudante se detuvo antes de tiempo (' + out.stopped_reason + '): el informe puede estar incompleto.' } : {}) };
}
/** Un ayudante de solo lectura no puede escribir por la terminal ni por local_files. */
function readOnlyGuard(name, a) {
  if (name === 'local_files') { const op = String((a && a.op) || '').toLowerCase(); if (!/^(list|ls|read|cat|stat|tree|search|grep|find|exists|du)$/.test(op)) return 'Este ayudante es de solo lectura: local_files solo admite operaciones de consulta.'; return ''; }
  const cmd = String((a && a.command) || '');
  if (/(^|[;&|]\s*)(rm|mv|cp|dd|chmod|chown|truncate|tee|ln|mkdir|rmdir|kill|pkill|systemctl|service|reboot|shutdown|apt|apt-get|npm\s+(i|install|uninstall|publish)|pip\s+install|git\s+(push|commit|reset|checkout|clean|merge|rebase|stash)|crontab|useradd|passwd|curl\s+[^|]*-X\s*(POST|PUT|DELETE|PATCH)|wget\s+[^|]*--post)\b/i.test(cmd) || /(^|[^>])>{1,2}\s*[^&\s]/.test(cmd.replace(/2>&1|>\s*\/dev\/null|2>\s*\/dev\/null/g, '')) || /\bsed\s+-i\b|\bperl\s+-[a-z]*i/.test(cmd)) return 'Este ayudante es de solo lectura: ese comando modifica el sistema. Usa comandos de consulta (ls, cat, grep, head, find, curl GET…).';
  return '';
}

/* ───────────── estado para el panel y la API ───────────── */
export function status() {
  const s = G.settings({ fresh: true }); let inv = { sessions: 0, bytes: 0, prefix_bytes: 0, list: [] };
  try { inv = S.inventory(); } catch {}
  return { build: ENGINE_BUILD, name: ENGINE_NAME, gen: 3, all_providers: ALL_PROVIDERS, parallel: PARALLEL_TOOLS, enabled: s.enabled, settings: s, profiles: Object.fromEntries(Object.entries(G.PROFILES).map(([key, p]) => [key, { label: p.label, result_cap: p.result_cap, compact_at: p.compact_at }])), pricing_as_of: P.PRICING_AS_OF, storage: { sessions: inv.sessions, bytes: inv.bytes + inv.prefix_bytes }, jev: !!D.jevBackend({}, process.env), breaker: breakerState() };
}
export function sessionInfo(id) {
  if (!id || !S.exists(id)) return null;
  const s = S.open(id); const st = s.state; const t = st.totals;
  const share = (t.fresh + t.cache_write + t.cache_read) > 0 ? t.cache_read / (t.fresh + t.cache_write + t.cache_read) : 0;
  return { id: s.id, epoch: st.epoch, entries: s.entries.length, in_view: s.view().length, model: st.model, provider: st.provider, effort: st.opts.effort || '', in_cap: st.in_cap || 0, tools_mode: st.prefix && st.prefix.mode, loaded: st.prefix && st.prefix.n_loaded, deferred: st.prefix && st.prefix.n_deferred, totals: { ...t, cache_share: Math.round(share * 1000) / 1000, saved: Math.max(0, Math.round((t.cost_nocache - t.cost) * 1e4) / 1e4) }, last: st.last, compactions: st.compactions, cache_misses: st.cache_misses || 0, thinking: { drop_block: st.thinking.drop_block, strips: st.thinking.strips.length, dropped: st.thinking.dropped || 0 }, busy: S.isBusy(id), run: st.run, bytes: s.bytes(), updated: st.updated };
}
/** Mensaje «en vuelo»: el usuario escribe mientras el agente trabaja; entra tras el siguiente paso. */
export function steer(convId, text, mid = '') { if (!convId || !String(text || '').trim()) return { ok: false, error: 'falta el texto' }; if (!S.isBusy(convId)) return { ok: false, busy: false }; if (isStopping(S.safeId(convId))) return { ok: false, busy: true, stopping: true };   /* v235 · está parando: no lo leería */ const n = S.enqueue(convId, { text, mid }); return { ok: true, queued: n }; }

export default { ENGINE_BUILD, ENGINE_NAME, ALL_PROVIDERS, PARALLEL_TOOLS, TOOL_MEDIA, sizeRejection, toolsRejection, limitOf, EngineUnavailable, shouldHandle, runTurn, toInternal, status, sessionInfo, steer, reportFailure, reportSuccess, breakerState };
