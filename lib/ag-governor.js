// lib/ag-governor.js — 🐲 Bytgon · v204 «Motor 2» · GOBERNADOR: ajustes, presupuesto, reintentos y caché viva
// =====================================================================================================================
// Qué controla:
//   · AJUSTES del motor (`data/agent/settings.json` + variables de entorno): perfil de economía, tope de gasto por
//     ejecución, duración y número de llamadas máximos, esfuerzo por defecto, modo del catálogo de herramientas, umbral
//     de compactación, subagentes, decisor (reglas / Jev / modelo barato).
//   · PRESUPUESTO POR EJECUCIÓN: cada llamada suma su coste real (lib/ag-pricing.js). Al 80 % del tope el modelo recibe
//     UN aviso para que priorice terminar y entregar; al 100 % la ejecución se PAUSA limpia (todo queda guardado y un
//     «continúa» la reanuda con presupuesto nuevo, sin releer nada a precio completo). Una tarea larga sin tope puede dejar la
//     cuenta sin saldo a medias: con un tope, el agente para antes con un informe, no con un error.
//   · BUCLES: la misma llamada con los mismos argumentos y el mismo resultado repetida N veces → aviso al modelo; si
//     insiste → pausa. Errores transitorios del proveedor → reintento con espera creciente; saldo/clave → parada inmediata.
//   · CACHÉ VIVA (`CacheKeeper`): si entre dos llamadas van a pasar más de 4 minutos (una generación larga, un render, el
//     usuario leyendo), reenvía la última petición con max_tokens 0: cuesta una lectura de caché (céntimos) y evita
//     reescribir toda la conversación a precio de escritura.
// Sin dependencias. Español.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { baseDir, atomicWrite } from './ag-session.js';

export const GOVERNOR_BUILD = 204;

export const PROFILES = {
  /* effort: por tamaño de tarea (rapida · normal · larga) para Fable/Mythos y para el resto ('' = el que trae el modelo por defecto) */
  economico:   { label: 'Económico',   result_cap: 16000, compact_at: 160000, compact_at_nocache: 40000, keep_calls: 5, effort: { fable: { quick: 'low', normal: 'medium', long: 'medium' }, other: { quick: 'low', normal: '', long: '' } }, subagent: 'fast' },
  equilibrado: { label: 'Equilibrado', result_cap: 32000, compact_at: 250000, compact_at_nocache: 48000, keep_calls: 6, effort: { fable: { quick: 'low', normal: 'medium', long: 'high' }, other: { quick: 'low', normal: '', long: 'high' } }, subagent: 'fast' },
  maximo:      { label: 'Máximo',      result_cap: 60000, compact_at: 420000, compact_at_nocache: 110000, keep_calls: 8, effort: { fable: { quick: 'medium', normal: 'high', long: 'xhigh' }, other: { quick: '', normal: 'high', long: 'xhigh' } }, subagent: 'balanced' },
};
export const DEFAULTS = {
  enabled: true,
  profile: 'equilibrado',
  budget_usd: 20,            // tope por ejecución (0 = sin tope)
  warn_ratio: 0.8,
  max_minutes: 240,
  max_calls: 400,
  effort: 'auto',            // auto | low | medium | high | xhigh | max (lo que elija el panel manda sobre esto)
  tools: 'auto',             // auto | defer | all | compact
  core_tools: [],            // nombres extra que siempre van cargados
  compact_at: 0,             // tokens de contexto a partir de los que se compacta (0 = según perfil y ventana)
  keep_calls: 0,             // idas y vueltas recientes que se conservan íntegras al compactar (0 = según perfil)
  cache_keepalive: true,
  idle_keep_min: 10,         // minutos que se mantiene viva la caché tras terminar una ejecución (0 = nada)
  subagents: true,
  subagent_budget_usd: 2,
  subagent_models: { fast: '', balanced: '' },   // vacío = lo decide el motor según el proveedor
  decider: 'auto',           // auto | reglas | jev | modelo
  memory_auto: true,
  max_output_tokens: 0,      // 0 = 64.000 en modelos grandes
  tail_ttl: '5m',            // 5m | 1h (duración de la caché del hilo; el sistema va siempre a 1 h)
  other_providers: true,     // v240 · el motor atiende a TODOS los proveedores (Router de Bytgon, compatibles con OpenAI, plan de ChatGPT, Gemini…):
                             // una tarea = una ejecución también ahí. Apagado, esos proveedores vuelven al bucle anterior.
  parallel_tools: 4,         // v240 · llamadas independientes de una misma respuesta que se ejecutan a la vez (1 = de una en una)
  parallel_helpers: 3,       // v240 · ayudantes (subagent_run) trabajando a la vez
  compact_at_nocache: 0,     // v240 · umbral de compactación cuando el proveedor NO lee de caché (0 = según perfil)
};
const settingsPath = () => path.join(baseDir(), 'settings.json');
let _cache = null; let _cacheAt = 0;
export function settings({ fresh = false } = {}) {
  if (_cache && !fresh && Date.now() - _cacheAt < 5000) return _cache;
  let disk = {}; try { disk = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch {}
  const s = { ...DEFAULTS, ...disk, subagent_models: { ...DEFAULTS.subagent_models, ...(disk.subagent_models || {}) } };
  const env = process.env;
  if (env.BYTGON_ENGINE === '0' || env.BYTGON_ENGINE === 'off') s.enabled = false;
  if (env.BYTGON_ENGINE === '2' || env.BYTGON_ENGINE === 'on') s.enabled = true;
  const num = (k, e) => { const v = Number(env[e]); if (Number.isFinite(v) && env[e] !== undefined && env[e] !== '') s[k] = v; };
  num('budget_usd', 'AGENT_BUDGET_USD'); num('max_minutes', 'AGENT_MAX_MINUTES'); num('max_calls', 'AGENT_MAX_CALLS'); num('compact_at', 'AGENT_COMPACT_AT_TOKENS');
  if (env.AGENT_PROFILE && PROFILES[env.AGENT_PROFILE]) s.profile = env.AGENT_PROFILE;
  if (env.AGENT_TOOLS_MODE) s.tools = env.AGENT_TOOLS_MODE;
  if (!PROFILES[s.profile]) s.profile = 'equilibrado';
  _cache = s; _cacheAt = Date.now();
  return s;
}
export function saveSettings(patch) {
  let disk = {}; try { disk = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')) || {}; } catch {}
  const clean = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in DEFAULTS)) continue;
    const d = DEFAULTS[k];
    if (typeof d === 'boolean') clean[k] = !!v;
    else if (typeof d === 'number') { const n = Number(v); if (Number.isFinite(n) && n >= 0) clean[k] = n; }
    else if (Array.isArray(d)) clean[k] = (Array.isArray(v) ? v : []).map(String).slice(0, 60);
    else if (typeof d === 'object') clean[k] = { ...d, ...(v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([kk]) => kk in d).map(([kk, vv]) => [kk, String(vv || '').slice(0, 120)])) : {}) };
    else clean[k] = String(v).slice(0, 40);
  }
  if (clean.profile && !PROFILES[clean.profile]) delete clean.profile;
  if (clean.effort && !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(clean.effort)) delete clean.effort;
  if (clean.tools && !['auto', 'defer', 'all', 'compact'].includes(clean.tools)) delete clean.tools;
  if (clean.tail_ttl && !['5m', '1h'].includes(clean.tail_ttl)) delete clean.tail_ttl;
  const next = { ...disk, ...clean };
  atomicWrite(settingsPath(), JSON.stringify(next, null, 2));
  _cache = null;
  return settings({ fresh: true });
}

/** Umbral de compactación para un modelo: el del perfil, acotado por su ventana real (nunca más del 60 %). */
export function compactAt(s, window, { nocache = false } = {}) {
  const p = PROFILES[s.profile] || PROFILES.equilibrado;
  const want = Number(s.compact_at) > 20000 ? Number(s.compact_at) : p.compact_at;
  const norm = Math.max(24000, Math.min(want, Math.floor((window || 200000) * 0.6)));
  if (!nocache) return norm;
  /* v240 · proveedor que no lee de caché: cada paso paga el hilo entero → se compacta mucho antes (nunca más tarde que el umbral normal).
     El del perfil equilibrado (48.000) queda además por debajo del tope de entrada habitual de las cuentas gratuitas (60.000). */
  const nc = Number(s.compact_at_nocache) > 12000 ? Number(s.compact_at_nocache) : (p.compact_at_nocache || 48000);
  return Math.max(16000, Math.min(nc, norm));
}
/**
 * Esfuerzo efectivo: lo que eligió el usuario en el panel > el ajuste fijo > el del perfil para el TAMAÑO de la tarea
 * (rápida · normal · larga). '' = no se envía y el modelo usa el suyo por defecto.
 * Recomendación del proveedor para sus modelos de razonamiento: «low» para ida y vuelta rápida, «medium» para trabajo interactivo y del día a día,
 * «high» para trabajo agéntico difícil y largo; por encima de «high» las mejoras son irregulares y caras.
 */
export function effortFor(s, model, chosen = '', size = 'normal') {
  const ok = ['low', 'medium', 'high', 'xhigh', 'max'];
  if (ok.includes(chosen)) return chosen;
  if (ok.includes(s.effort)) return s.effort;
  const p = PROFILES[s.profile] || PROFILES.equilibrado;
  const table = /claude-(fable|mythos)/i.test(String(model || '')) ? p.effort.fable : p.effort.other;
  return table[size === 'continue' ? 'normal' : size] ?? table.normal ?? '';
}

/* ───────────── gobernador de una ejecución ───────────── */
const sig = (name, args) => { let a = ''; try { a = JSON.stringify(args || {}); } catch {} return name + '|' + (a.length > 600 ? a.slice(0, 300) + '#' + a.length + '#' + a.slice(-200) : a); };
const hashStr = (s) => { let h = 5381; s = String(s); for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) + ':' + s.length; };

export class Governor {
  constructor({ budget_usd = 0, warn_ratio = 0.8, max_minutes = 0, max_calls = 0, now = () => Date.now() } = {}) {
    this.budget = Number(budget_usd) > 0 ? Number(budget_usd) : 0; this.warnRatio = warn_ratio; this.maxMs = Number(max_minutes) > 0 ? max_minutes * 60000 : 0; this.maxCalls = Number(max_calls) > 0 ? max_calls : 0;
    this.now = now; this.started = now(); this.cost = 0; this.calls = 0; this.failed = 0;
    this.warned = false; this.repeats = new Map(); this.loopWarned = false; this.consecutiveErrors = 0;
  }
  addCall(costUsd, ok = true) { this.calls++; if (ok) this.cost += Number(costUsd) || 0; else this.failed++; }
  addCost(costUsd) { this.cost += Number(costUsd) || 0; }
  elapsed() { return this.now() - this.started; }
  /** ¿Hay que parar ANTES de la siguiente llamada? Devuelve null o { reason, text }. */
  check() {
    if (this.budget && this.cost >= this.budget) return { reason: 'budget', text: `He pausado la tarea al llegar al tope de gasto de esta ejecución (${this.cost.toFixed(2)} $ de ${this.budget.toFixed(2)} $). Todo lo hecho está guardado: di «continúa» para seguir con un presupuesto nuevo, o sube el tope en los ajustes del motor.` };
    if (this.maxCalls && this.calls >= this.maxCalls) return { reason: 'calls', text: `He pausado la tarea tras ${this.calls} llamadas al modelo (tope de seguridad de una ejecución). Todo está guardado: di «continúa» para seguir.` };
    if (this.maxMs && this.elapsed() >= this.maxMs) return { reason: 'time', text: `He pausado la tarea tras ${Math.round(this.elapsed() / 60000)} minutos (duración máxima de una ejecución). Todo está guardado: di «continúa» para seguir.` };
    return null;
  }
  /** Aviso (una sola vez) para el modelo cuando queda poco presupuesto. */
  budgetNotice() {
    if (!this.budget || this.warned || this.cost < this.budget * this.warnRatio) return '';
    this.warned = true;
    return `[Bytgon · presupuesto] Esta ejecución lleva gastados ${this.cost.toFixed(2)} $ de un tope de ${this.budget.toFixed(2)} $ fijado por el usuario. Prioriza terminar lo esencial y dejar un informe claro de lo hecho y lo pendiente; si el tope se alcanza, la ejecución se pausará y el usuario podrá reanudarla.`;
  }
  /** Registra una llamada a herramienta con su resultado; detecta repeticiones idénticas. Devuelve '' | 'warn' | 'stop'. */
  toolSeen(name, args, resultText) {
    const k = sig(name, args) + '→' + hashStr(resultText);
    const n = (this.repeats.get(k) || 0) + 1; this.repeats.set(k, n);
    if (n >= 8) return 'stop';
    if (n >= 4 && !this.loopWarned) { this.loopWarned = true; return 'warn'; }
    return '';
  }
  /** Espera antes de reintentar un error transitorio (null = no reintentar más). */
  retryDelay(kind, attempt, retryAfterMs = 0) {
    const plan = kind === 'rate' ? [4000, 15000, 40000, 60000] : [2000, 8000, 20000];
    if (attempt >= plan.length) return null;
    return Math.max(plan[attempt], Math.min(120000, Number(retryAfterMs) || 0));
  }
}

/* ───────────── caché viva ───────────── */
export class CacheKeeper {
  /** ping: async () => usage  ·  everyMs: separación entre pings (4 min)  ·  maxPings: tope por hueco */
  constructor({ ping, everyMs = 240000, maxPings = 10, onPing = null, onError = null } = {}) { this.ping = ping; this.everyMs = everyMs; this.maxPings = maxPings; this.onPing = onPing; this.onError = onError; this.timer = null; this.count = 0; this.dead = false; this.total = 0; }
  /** Rearma el reloj: se llama al EMPEZAR cada petición real (la caché cuenta desde el inicio de la petición). */
  arm(maxPings = this.maxPings) {
    this.disarm(); if (this.dead || !this.ping) return;
    this.count = 0; const limit = maxPings;
    const tick = async () => {
      this.timer = null; if (this.dead || this.count >= limit) return;
      this.count++; this.total++;
      try { const u = await this.ping(); if (this.onPing) { try { this.onPing(u, this.count); } catch {} } }
      catch (e) { if (this.onError) { try { this.onError(e); } catch {} } if (!(e && e.retryable)) { this.dead = true; return; } }
      if (!this.dead && this.count < limit) { this.timer = setTimeout(tick, this.everyMs); if (this.timer.unref) this.timer.unref(); }
    };
    this.timer = setTimeout(tick, this.everyMs); if (this.timer.unref) this.timer.unref();
  }
  disarm() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }
  stop() { this.disarm(); this.dead = true; }
}

export default { GOVERNOR_BUILD, PROFILES, DEFAULTS, settings, saveSettings, compactAt, effortFor, Governor, CacheKeeper };
