// lib/ai-providers.js — 🐲 Bytgon · v202 · REGISTRO ÚNICO DE PROVEEDORES DE IA (identidad, alias, disponibilidad y modelo por defecto)
// =====================================================================
// Por qué existe. Cada pieza de Bytgon llevaba su propia lista de proveedores escrita a mano: el planificador, el
// Task Lab, el panel de tareas, los subagentes, el puente de Telegram, Files Lab… Casi todas se habían quedado en
// 2025: ninguna conocía el «Bytgon API Router» (bytgon_router), que desde la v168 es el proveedor principal. Además
// el planificador «limpiaba» los nombres quitando guiones bajos (bytgon_router → bytgonrouter) y después buscaba la
// key con ese nombre mutilado: una instalación cuyo único proveedor era el Router no podía ejecutar ninguna tarea.
//
// Qué resuelve este módulo, para TODOS (chat, Task Lab, planificador, subagentes, puentes, labs):
//   · canonical(): alias explícitos → id canónico. Nunca transforma un nombre «a ojo».
//   · status(): qué proveedores tienen key en el servidor (lib/provider-keys.js, el .env), sin devolver secretos.
//   · resolve(): proveedor + modelo efectivos para un trabajo. Orden: lo que pide la tarea → preferencia guardada →
//     lo último que se usó con éxito en el chat (libro data/ai-usage) → el mejor proveedor con key → error en claro.
//   · checkModel(): ¿ese modelo existe hoy en el catálogo vivo del proveedor? (con sugerencias si no).
// No guarda ni devuelve keys: quien ejecuta (api/admin-ai.js) las toma del .env en el momento de llamar.
// Solo depende de exportaciones que ya existían (provider-keys, usage-ledger, admin-providers): se puede cargar en
// un proceso que aún no se ha reiniciado sin mezclar versiones.
// =====================================================================
import vault from './provider-keys.js';
import accounts from './pv-store.js';   /* v207 · cuentas conectadas (plan de ChatGPT): un proveedor puede estar disponible sin key */
import serie from './pa-serie.js';   /* v253 · «Primer arranque»: con la cuenta del ⭐ Router sin saldo, el modelo de serie es el gratuito que publica el Router */

export const AI_PROVIDERS_BUILD = '209.0';

/* id canónico → alias aceptados (en minúsculas; espacios, guiones y guiones bajos se comparan tal cual y también «aplastados») */
const ALIASES = {
  bytgon_router: ['bytgon_router', 'bytgon-router', 'bytgonrouter', 'bytgon router', 'bytgon api router', 'bytgon_api_router', 'api.bytgon.com', 'router'],
  openrouter: ['openrouter', 'open_router', 'open-router'],
  gemini: ['gemini', 'google', 'googleai', 'google_ai', 'google-ai', 'aistudio', 'google gemini'],
  anthropic: ['anthropic', 'claude'],
  openai: ['openai', 'open_ai', 'chatgpt'],
  /* v207 · el PLAN de ChatGPT del dueño («Sign in with ChatGPT»): proveedor aparte de la API de OpenAI (otra facturación, otros modelos) */
  chatgpt_plan: ['chatgpt_plan', 'chatgpt-plan', 'chatgpt plan', 'plan de chatgpt', 'plan_chatgpt', 'chatgpt_subscription', 'chatgpt subscription', 'siwc'],
  groq: ['groq'],
  mistral: ['mistral', 'mistralai'],
  deepseek: ['deepseek'],
  together: ['together', 'togetherai', 'together.ai'],
  fireworks: ['fireworks', 'fireworksai', 'fireworks.ai'],
  cerebras: ['cerebras'],
  sambanova: ['sambanova'],
  xai: ['xai', 'x.ai', 'grok'],
  perplexity: ['perplexity', 'pplx'],
  nvidia: ['nvidia', 'nvidia_nim', 'nim'],
  hf: ['hf', 'huggingface', 'hugging_face', 'hugging-face', 'hugging face'],
  vercelai: ['vercelai', 'vercel', 'vercel_ai', 'vercel-ai', 'vercelgateway', 'vercel_ai_gateway', 'aigateway', 'ai_gateway', 'vercel ai gateway'],
  cloudflare: ['cloudflare', 'cloudflare_workers_ai', 'workers_ai'],
  custom: ['custom'],
  ollama: ['ollama', 'local', 'lmstudio', 'lm_studio'],
  ollama_cloud: ['ollama_cloud', 'ollama-cloud', 'ollama cloud', 'ollama.com'],   /* v207 */
  poe: ['poe', 'poe.com', 'quora_poe'],   /* v207 */
  /* v209 · suscripciones y capas gratuitas que valen en cualquier aplicación compatible con OpenAI (lo dice su documentación) */
  minimax: ['minimax', 'mini_max', 'minimax.io', 'hailuo'],
  nanogpt: ['nanogpt', 'nano_gpt', 'nano-gpt', 'nano gpt'],
  zai: ['zai', 'z.ai', 'z_ai', 'zhipu', 'glm'],
};
/* retirados: Lovable (v190) y GitHub Models (v207 · GitHub cerró el servicio el 30-jul-2026: catálogo, API de inferencia y BYOK) */
const RETIRED = new Set(['lovable', 'lovableai', 'lovable_ai', 'lovable-ai', 'github', 'github_models', 'githubmodels', 'github-models']);
/* proveedores que se conectan con la CUENTA del dueño (sin key): su disponibilidad la da lib/pv-store.js */
export const ACCOUNT_PROVIDERS = new Set(['chatgpt_plan']);
export const isAccountProvider = (name) => ACCOUNT_PROVIDERS.has(canonical(name));
const ALIAS_INDEX = (() => { const m = new Map(); for (const [id, list] of Object.entries(ALIASES)) for (const a of list) { m.set(a, id); m.set(a.replace(/[\s_.-]+/g, ''), id); } return m; })();

/** Nombre de proveedor → id canónico. '' = vacío o retirado. Un nombre desconocido se devuelve en minúsculas con «_»
 *  (nunca se le quitan los guiones bajos: así un proveedor futuro sigue encontrando su `<ID>_API_KEY`). */
export function canonical(name) {
  const raw = String(name == null ? '' : name).trim().toLowerCase();
  if (!raw || RETIRED.has(raw) || RETIRED.has(raw.replace(/[\s_.-]+/g, ''))) return '';
  if (ALIAS_INDEX.has(raw)) return ALIAS_INDEX.get(raw);
  const flat = raw.replace(/[\s_.-]+/g, '');
  if (ALIAS_INDEX.has(flat)) return ALIAS_INDEX.get(flat);
  const id = raw.replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '');
  return /^[a-z][a-z0-9_]{1,40}$/.test(id) ? id : '';
}
export const isRetired = (name) => { const r = String(name || '').trim().toLowerCase(); return RETIRED.has(r) || RETIRED.has(r.replace(/[\s_.-]+/g, '')); };

/* Orden de preferencia cuando nadie ha elegido: primero la plataforma propia (una key, todos los modelos), después los
   proveedores con agente completo, y al final los que suelen tener una key «prestada» (GitHub usa el token del repo). */
/* v209 · el ⭐ Bytgon Router es SIEMPRE el primero y el principal (decisión del dueño del 16-nov-2026; en la v207 puse delante el plan
   de ChatGPT y no era lo que quería). Una cuenta conectada va justo después: sin coste de API, pero solo cuando no hay Router. */
export const PRIORITY = ['bytgon_router', 'chatgpt_plan', 'anthropic', 'openai', 'gemini', 'openrouter', 'deepseek', 'mistral', 'xai', 'groq', 'together', 'fireworks', 'cerebras', 'sambanova', 'perplexity', 'nvidia', 'vercelai', 'hf', 'poe', 'minimax', 'nanogpt', 'ollama_cloud', 'zai', 'cloudflare'];
/* Último recurso si no hay catálogo vivo ni uso previo. Modelos de gama media a propósito: una tarea desatendida no
   debe estrenar por defecto el modelo más caro del proveedor. Solo se usa si el catálogo vivo no desmiente el id. */
const FALLBACK_MODEL = {
  bytgon_router: 'gpt-5.5', anthropic: 'claude-sonnet-5', openai: 'gpt-5-mini', gemini: 'gemini-2.5-flash', openrouter: 'openrouter/auto',
  deepseek: 'deepseek-chat', mistral: 'mistral-medium-latest', xai: 'grok-4', groq: 'llama-3.3-70b-versatile', together: 'meta-llama/Llama-3.3-70B-Instruct-Turbo',
  fireworks: 'accounts/fireworks/models/llama-v3p3-70b-instruct', cerebras: 'llama-3.3-70b', sambanova: 'Meta-Llama-3.3-70B-Instruct', perplexity: 'sonar',
  nvidia: 'meta/llama-3.3-70b-instruct', vercelai: 'openai/gpt-5-mini', hf: 'meta-llama/Llama-3.3-70B-Instruct',
  chatgpt_plan: 'gpt-6.1-sol',   /* v207 · el del ejemplo oficial; el catálogo vivo de la cuenta manda */
  minimax: 'MiniMax-M3.1-Flash', zai: 'glm-4.7-flash',   /* v209 · el incluido en el M Plan y el gratuito de Z.ai (según sus guías del 16-nov-2026) */
};
try { serie.fijarDePago(FALLBACK_MODEL.bytgon_router); } catch {}   /* v253 · para reconocer el 402 «saldo insuficiente» del modelo de pago de serie */
/* proveedores cuyo «modelo» lleva la URL dentro (BASEURL|MODELO): no hay catálogo ni valor por defecto posibles */
const URL_IN_MODEL = new Set(['custom', 'ollama']);

let _catalogMod = null;
async function catalogMod() { if (_catalogMod === null) { try { _catalogMod = await import('../api/admin-providers.js'); } catch { _catalogMod = false; } } return _catalogMod || null; }
let _ledgerMod = null;
async function ledgerMod() { if (_ledgerMod === null) { try { _ledgerMod = (await import('./usage-ledger.js')).default; } catch { _ledgerMod = false; } } return _ledgerMod || null; }

export function label(id) {
  const c = canonical(id); const v = vault.PROVIDERS[c];
  return ({ chatgpt_plan: 'ChatGPT · tu plan' })[c] || (v && v.label) || ({ custom: 'Custom (endpoint propio)', ollama: 'Ollama / local' })[c] || c || '—';
}
/** ¿Hay key de este proveedor en el servidor? (Ollama no necesita key.) */
/* keys utilizables de un proveedor. GitHub Models toma prestado el GITHUB_TOKEN del repositorio: solo cuenta si de verdad es un token
   de GitHub (en modo local esa variable lleva un marcador, no un token). */
function usableKeys(c) { let ks = []; try { ks = vault.keysOf(c); } catch { return []; } return ks; }
/* v207 · «tiene credencial»: una key en el .env o, en los proveedores de cuenta, una sesión utilizable */
export function hasKey(id) { const c = canonical(id); if (!c) return false; if (c === 'ollama') return true; if (ACCOUNT_PROVIDERS.has(c)) { try { return accounts.hasAccount(c); } catch { return false; } } return usableKeys(c).length > 0; }
export function keyCount(id) { const c = canonical(id); if (!c) return 0; if (ACCOUNT_PROVIDERS.has(c)) { try { return accounts.list(c).filter(accounts.usable).length; } catch { return 0; } } return usableKeys(c).length; }
/** Proveedores de chat conocidos (los auxiliares —búsqueda, imagen— no cuentan). */
export function chatProviderIds() {
  const ids = new Set(Object.keys(ALIASES));
  try { for (const [id, p] of Object.entries(vault.PROVIDERS)) if (!p.aux && !p.retired) ids.add(id); } catch {}
  return [...ids].sort((a, b) => { const ia = PRIORITY.indexOf(a), ib = PRIORITY.indexOf(b); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b); });
}
export function configuredIds() { return chatProviderIds().filter((id) => id !== 'ollama' && hasKey(id)); }

/* ───── lo último que funcionó en el chat (libro de uso del servidor) ───── */
let _lastCache = { at: 0, val: null };
/** Último proveedor+modelo usado con éxito en el chat del panel. {provider, model, ts} o null. Caché de 60 s. */
export async function lastChatUse({ maxAgeMs = 60000, days = 45 } = {}) {
  if (_lastCache.val !== null && Date.now() - _lastCache.at < maxAgeMs) return _lastCache.val || null;
  let found = false;
  try {
    const L = await ledgerMod();
    if (L) {
      const evs = L.read({ days, kind: 'chat', limit: 4000 });
      for (let i = evs.length - 1; i >= 0; i--) {
        const e = evs[i]; if (!e || e.ok === false || e.purpose !== 'chat' || !e.model) continue;
        if (e.src && e.src !== 'panel') continue;                      /* lo que eligió una persona en el chat, no lo que ejecutó otra tarea */
        const p = canonical(e.provider); if (!p || URL_IN_MODEL.has(p)) continue;
        found = { provider: p, model: String(e.model), ts: e.ts }; break;
      }
    }
  } catch {}
  _lastCache = { at: Date.now(), val: found };
  return found || null;
}
export function _resetCaches() { _lastCache = { at: 0, val: null }; _models.clear(); }

/* ───── catálogo vivo de modelos (con caché y sin lanzar) ───── */
const _models = new Map();
/* un modelo sirve para el agente si es de chat: los de imagen, vídeo, voz o embeddings quedan fuera */
function isChatModel(m) {
  if (m.type) return m.type === 'chat';
  const c = m.caps || [];
  if (c.includes('embedding')) return false;
  if ((c.includes('image') || c.includes('video') || c.includes('audio')) && !c.includes('tools') && !c.includes('chat')) return false;
  return true;
}
/** Lista viva de modelos de chat de un proveedor: { ok, models:[{id,name,ctx,caps,price_in,price_out,featured,score,type}], error }. */
export async function listModels(id, { fresh = false, timeoutMs = 9000 } = {}) {
  const c = canonical(id);
  if (!c || URL_IN_MODEL.has(c)) return { ok: false, models: [], error: 'sin catálogo' };
  const hit = _models.get(c); if (!fresh && hit && Date.now() - hit.at < 10 * 60000) return hit.val;
  let val;
  try {
    const M = await catalogMod(); if (!M || typeof M.fetchProviderModels !== 'function') throw new Error('catálogo no disponible');
    const key = (() => { try { return vault.firstKey(c) || ''; } catch { return ''; } })();
    const extra = c === 'cloudflare' ? { account: process.env.CLOUDFLARE_ACCOUNT_ID || '' } : {};
    const list = await Promise.race([M.fetchProviderModels(c, key, { ...extra, fresh }), new Promise((_, rj) => setTimeout(() => rj(new Error('el proveedor tarda en responder')), timeoutMs))]);
    const chat = (Array.isArray(list) ? list : []).filter((m) => m && m.id && isChatModel(m));
    val = { ok: true, models: chat.map((m) => ({ id: String(m.id), ...(m.name ? { name: m.name } : {}), ctx: m.ctx || null, caps: m.caps || [], price_in: m.price_in ?? null, price_out: m.price_out ?? null, ...(m.featured ? { featured: true } : {}), ...(m.score != null ? { score: m.score } : {}), ...(m.type ? { type: m.type } : {}) })) };
  } catch (e) { val = { ok: false, models: [], error: String(e && e.message || e).slice(0, 200) }; }
  _models.set(c, { at: Date.now(), val }); if (_models.size > 30) _models.delete(_models.keys().next().value);
  return val;
}
const bare = (m) => String(m || '').toLowerCase().replace(/^models\//, '');
function findModel(models, want) {
  const w = bare(want); if (!w) return null;
  return models.find((m) => bare(m.id) === w) || models.find((m) => bare(m.id).split('/').pop() === w.split('/').pop()) || null;
}
/** ¿Existe ese modelo hoy? { known:true|false|null (null = no se pudo comprobar), id (id exacto del catálogo), suggestions[] } */
export async function checkModel(id, model, opts = {}) {
  const c = canonical(id); const m = String(model || '').trim();
  if (!c) return { known: false, suggestions: [], reason: 'proveedor desconocido' };
  if (URL_IN_MODEL.has(c)) return { known: /^https?:\/\/[^|\s]+\|.+/.test(m) ? null : false, suggestions: [], reason: /\|/.test(m) ? '' : 'El modelo de este proveedor se escribe como «URL|modelo»' };
  if (!m) return { known: false, suggestions: [], reason: 'falta el modelo' };
  const cat = await listModels(c, opts);
  if (!cat.ok || !cat.models.length) return { known: null, suggestions: [], reason: cat.error || 'catálogo vacío' };
  const hit = findModel(cat.models, m);
  if (hit) return { known: true, id: hit.id, model: hit, suggestions: [] };
  const w = bare(m).split('/').pop(); const stem = w.replace(/[-_.:]?(\d[\w.]*|latest|preview|free)$/g, '').slice(0, 14);
  const near = cat.models.filter((x) => stem.length >= 3 && bare(x.id).includes(stem)).slice(0, 5).map((x) => x.id);
  return { known: false, suggestions: near.length ? near : pickDefaults(cat.models).slice(0, 5).map((x) => x.id), reason: 'no está en el catálogo del proveedor' };
}
/* candidatos razonables a «modelo por defecto» dentro de un catálogo: con herramientas, destacados primero, mejor puntuación */
function pickDefaults(models) {
  const tools = models.filter((m) => (m.caps || []).includes('tools'));
  const pool = tools.length ? tools : models;
  return [...pool].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || (Number(b.score) || 0) - (Number(a.score) || 0) || String(a.id).localeCompare(String(b.id)));
}
/**
 * Modelo por defecto de un proveedor: preferencia guardada → último usado con éxito en el chat con ese proveedor →
 * valor de la casa si el catálogo vivo no lo desmiente → mejor del catálogo vivo → valor de la casa.
 * Devuelve { model, source } (model '' si no hay forma de saberlo).
 */
export async function defaultModel(id, { prefs = null, live = true } = {}) {
  const c = canonical(id); if (!c || URL_IN_MODEL.has(c)) return { model: '', source: 'none' };
  const pref = prefs && prefs.models && prefs.models[c]; if (pref) return { model: String(pref), source: 'settings' };
  /* v253 · cuenta del ⭐ Bytgon Router SIN SALDO: el modelo de serie es el gratuito que publica el Router (leído en vivo); «lo último
     usado» no cuenta (sería un 402 seguro). Con saldo, o si no se sabe cómo está la cuenta, todo sigue como siempre. */
  if (c === 'bytgon_router') { try { const g = await serie.gratisDeSerie('chat'); if (g) return { model: g, source: 'free_default' }; } catch {} }
  try {
    const L = await ledgerMod();
    if (L) { const evs = L.read({ days: 45, kind: 'chat', provider: c, limit: 600 }); for (let i = evs.length - 1; i >= 0; i--) { const e = evs[i]; if (e && e.ok !== false && e.purpose === 'chat' && e.model && (!e.src || e.src === 'panel')) return { model: String(e.model), source: 'last_used' }; } }
  } catch {}
  const house = FALLBACK_MODEL[c] || '';
  if (live) {
    const cat = await listModels(c);
    if (cat.ok && cat.models.length) {
      if (house && findModel(cat.models, house)) return { model: findModel(cat.models, house).id, source: 'house' };
      const best = pickDefaults(cat.models)[0]; if (best) return { model: best.id, source: 'catalog' };
    }
  }
  return { model: house, source: house ? 'house_unverified' : 'none' };
}

/** Modelo por defecto COMPROBADO contra el catálogo vivo (para sustituir a uno que ya no existe). '' si no se puede comprobar. */
export async function catalogDefault(id) {
  const c = canonical(id); if (!c || URL_IN_MODEL.has(c)) return '';
  if (c === 'bytgon_router') { try { const g = await serie.gratisDeSerie('chat'); if (g) return g; } catch {} }   /* v253 · sin saldo: el gratuito de serie */
  const cat = await listModels(c); if (!cat.ok || !cat.models.length) return '';
  const house = FALLBACK_MODEL[c]; const h = house ? findModel(cat.models, house) : null;
  return h ? h.id : ((pickDefaults(cat.models)[0] || {}).id || '');
}

/**
 * Proveedor y modelo EFECTIVOS para un trabajo.
 *   want  = { provider, model } (lo que guarda la tarea; vacíos = «automático»)
 *   prefs = { provider, model, models:{<id>:<modelo>} } (ajustes del Task Lab)
 * Devuelve { ok, provider, model, label, source:{provider, model}, reason, code }. Nunca lanza.
 */
export async function resolve(want = {}, { prefs = null, live = true } = {}) {
  const asked = canonical(want && want.provider); const askedRaw = String((want && want.provider) || '').trim();
  let provider = asked, srcP = asked ? 'task' : '';
  let model = String((want && want.model) || '').trim(), srcM = model ? 'task' : '';
  if (askedRaw && !asked) {
    if (!isRetired(askedRaw)) return { ok: false, code: 'provider_unknown', provider: '', model, reason: `El proveedor «${askedRaw}» no existe en esta instalación.` };
    model = ''; srcM = '';                                               /* proveedor retirado (Lovable): la tarea pasa a «automático» */
  }
  if (!provider) {
    const pp = canonical(prefs && prefs.provider);
    if (pp && hasKey(pp)) { provider = pp; srcP = 'settings'; if (!model && prefs.model) { model = String(prefs.model); srcM = 'settings'; } }
  }
  if (!provider) {
    const last = await lastChatUse();
    if (last && hasKey(last.provider)) { provider = last.provider; srcP = 'last_used'; if (!model) { model = last.model; srcM = 'last_used'; } }
  }
  if (!provider) { const first = PRIORITY.find((id) => hasKey(id)) || configuredIds()[0]; if (first) { provider = first; srcP = 'first_configured'; } }
  if (!provider) return { ok: false, code: 'no_provider', provider: '', model: '', reason: 'No hay ningún proveedor de IA con key en este servidor. Añade una en el panel → Proveedor de IA (la más sencilla: Bytgon API Router).' };
  if (!hasKey(provider)) return { ok: false, code: 'credential_missing', provider, model, label: label(provider), reason: ACCOUNT_PROVIDERS.has(provider) ? `${label(provider)} no tiene una cuenta conectada (o su sesión caducó). Conéctala en Proveedores → Cuentas.` : `Falta la key de ${label(provider)} en el servidor. Añádela en el panel → Proveedor de IA.` };
  /* v253 · sin saldo en el ⭐ Router, «lo último usado en el chat» no manda en lo automático: decide defaultModel() (el gratuito de serie) */
  if (provider === 'bytgon_router' && srcM === 'last_used') { try { if (await serie.gratisDeSerie('chat')) { model = ''; srcM = ''; } } catch {} }
  if (!model) { const d = await defaultModel(provider, { prefs, live }); model = d.model; srcM = d.source; }
  if (!model) return { ok: false, code: 'model_missing', provider, model: '', label: label(provider), reason: URL_IN_MODEL.has(provider) ? `${label(provider)} necesita el modelo escrito como «URL|modelo».` : `No he podido deducir un modelo para ${label(provider)}: elígelo en la tarea.` };
  /* v253 · se dice si el modelo resuelto es el gratuito de serie del Router de AHORA: el panel no lo guarda como «elegido» (se lee en vivo) */
  let _serie = false; if (provider === 'bytgon_router') { try { const e = await serie.estado(); _serie = !!(e.gratis && e.gratis.chat && e.gratis.chat === model); } catch {} }
  return { ok: true, provider, model, label: label(provider), source: { provider: srcP, model: srcM }, ...(_serie ? { free_default: true } : {}) };
}

/** Estado público (sin secretos) para pintar selectores: proveedores, cuáles tienen key y qué se usará por defecto. */
export async function status({ prefs = null, live = false } = {}) {
  const ids = chatProviderIds();
  const providers = ids.map((id) => ({ id, label: label(id), configured: hasKey(id), keys: id === 'ollama' ? 0 : keyCount(id), url_in_model: URL_IN_MODEL.has(id), recommended: id === 'bytgon_router', ...(ACCOUNT_PROVIDERS.has(id) ? { account: true } : {}) }));
  /* live:'cached' = usa el catálogo vivo solo si ya está en memoria; si no, responde ya y lo va cargando para la próxima */
  let useLive = live === true;
  if (live === 'cached') { const guess = await resolve({}, { prefs, live: false }); const warm = guess.ok && _models.has(guess.provider); useLive = !!warm; if (guess.ok && !warm) listModels(guess.provider).catch(() => {}); }
  const auto = await resolve({}, { prefs, live: useLive });
  const last = await lastChatUse();
  return { build: AI_PROVIDERS_BUILD, providers, configured: providers.filter((p) => p.configured && p.id !== 'ollama').map((p) => p.id), auto, auto_verified: useLive, last_chat: last };
}

export default { AI_PROVIDERS_BUILD, ACCOUNT_PROVIDERS, isAccountProvider, canonical, isRetired, label, hasKey, keyCount, chatProviderIds, configuredIds, lastChatUse, listModels, checkModel, defaultModel, catalogDefault, resolve, status, PRIORITY, _resetCaches };
