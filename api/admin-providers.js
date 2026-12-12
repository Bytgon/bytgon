// /api/admin-providers.js — v46.9 "Provider Nexus" · v207: plan de ChatGPT (cuenta, sin key), Poe, Ollama Cloud, GitHub Models retirado
//
// Backend del super-panel de proveedores/LLMs y del sistema de enrutado:
//   GET  ?action=catalog                    → catálogo estático de proveedores (capacidades, oauth, urls)
//   GET  ?action=models&provider=X          → lista VIVA de modelos del proveedor (key por header x-provider-key
//                                             o resuelta de env). Normalizada: {id, ctx, price_in, price_out, caps}
//   POST ?action=verify   {provider, key, base_url?} → test real de la key (latencia + nº modelos)
//   GET  ?action=pricing                    → tabla de precios usada para estimar costes
//   POST ?action=usage_append {events:[…]}  → añade eventos al ledger data/ai-usage/YYYY-MM.jsonl (1 commit)
//   GET  ?action=usage_read&days=30         → eventos del ledger (para el dashboard)
//   GET  ?action=routing_get                → data/ai-routing.json del repo
//   POST ?action=routing_set {routing}      → valida y guarda data/ai-routing.json
//   GET/POST ?action=image_plan             → v171: qué proveedor+modelo de IMAGEN se usará y por qué
//                                             (purpose=chat|avatar|studio · provider/model opcionales ·
//                                             POST {keys} = keys del panel · general = proveedor del chat)
//
// v171 — la rama genérica de /models etiqueta caps (image/audio/video/embedding/chat) con
// lib/image-gen.js deriveModelCaps(): type · caps · capabilities · modalities · architecture ·
// output_modalities · bytgon.{type,caps} (formato del ⭐ Bytgon API Router) + heurísticas por id.
// El catálogo del router se lista sin key (es público); con key se envía igualmente.
//
// Auth: Firebase admin (igual que el resto del panel) o x-cron-secret.
// También exporta helpers puros para api/admin-ai.js:
//   PROVIDER_CATALOG, PRICING, estimateCost(), fetchProviderModels(),
//   readRoutingFromRepo(), appendUsageEvents(), normalizeRouting()

export const config = { runtime: 'nodejs', maxDuration: 60 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import AGP from '../lib/ag-pricing.js';   /* v204 · tarifa exacta de Claude con caché */
import vault from '../lib/provider-keys.js';   /* v190 · keys en el .env (varias por proveedor, alias incluidos) */
import { deriveModelCaps, resolveImageCandidates, describePlan, publicCandidates, ROUTER_SOURCE_HEADER } from '../lib/image-gen.js'; /* v171 */

/* ===================== Catálogo de proveedores ===================== */
// kind: 'openai_compat' | 'gemini' | 'anthropic'
// oauth: true → conectable sin pegar keys (PKCE en el cliente)
export const PROVIDER_CATALOG = {
  /* v168 · 🔀 PRINCIPAL y recomendado: la plataforma asociada api.bytgon.com — una key,
     un saldo, todos los modelos (GPT, Claude, Gemini, DeepSeek, GLM, Kimi, Qwen, Grok…). */
  bytgon_router: { label:'⭐ Bytgon API Router — principal · recomendado', kind:'openai_compat', baseUrl: process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1', keyUrl:'https://api.bytgon.com/panel#keys', caps:['chat','tools','vision','image'], modelsPath:'/models' },
  /* v207 · TU PLAN de ChatGPT («Sign in with ChatGPT», vía oficial de OpenAI para apps de código abierto y autoalojadas): sin key y
     sin saldo de API; se conecta con la cuenta en Proveedores → Cuentas. Va por la Responses API (lib/pv-chatgpt.js). */
  chatgpt_plan: { label:'ChatGPT · tu plan (sin saldo de API)', kind:'chatgpt_plan', account:true, plan:true, baseUrl:'https://api.openai.com/v1', keyUrl:'https://chatgpt.com/settings/usage',
    caps:['chat','tools','vision','reasoning'], effort:['low','medium','high','xhigh','max'], defaultModel:'gpt-6.1-sol',
    accountNote:'Usa lo que ya pagas: tu plan de ChatGPT (Plus, Pro…). El uso cuenta para los límites de tu plan y lo gestionas en ChatGPT → Ajustes → Uso.' },
  openrouter: { label:'OpenRouter', kind:'openai_compat', baseUrl:'https://openrouter.ai/api/v1', keyUrl:'https://openrouter.ai/keys',
    oauth:true, oauthNote:'PKCE oficial: un clic y OpenRouter te crea la key (acceso a 300+ modelos de OpenAI, Anthropic, Google, Meta, Mistral…).',
    caps:['chat','tools','vision'], modelsPath:'/models', free:true },
  gemini:     { label:'Google Gemini (AI Studio)', kind:'gemini', baseUrl:'https://generativelanguage.googleapis.com/v1beta', keyUrl:'https://aistudio.google.com/apikey', caps:['chat','tools','vision','image'], free:true },
  groq:       { label:'Groq', kind:'openai_compat', baseUrl:'https://api.groq.com/openai/v1', keyUrl:'https://console.groq.com/keys', caps:['chat','tools'], modelsPath:'/models', free:true },
  openai:     { label:'OpenAI', kind:'openai_compat', baseUrl:'https://api.openai.com/v1', keyUrl:'https://platform.openai.com/api-keys', caps:['chat','tools','vision','image','reasoning'], modelsPath:'/models', effort:['low','medium','high','xhigh'] },
  anthropic:  { label:'Anthropic Claude', kind:'anthropic', baseUrl:'https://api.anthropic.com/v1', keyUrl:'https://console.anthropic.com/settings/keys', caps:['chat','tools','vision','reasoning','cache'], modelsPath:'/models',
    /* v190 · Messages API nativa: streaming, razonamiento adaptativo, esfuerzo (low…max), fallbacks del servidor, modo rápido (Opus 5), caché de prompt */
    effort:['low','medium','high','xhigh','max'], speed:['fast'], defaultModel:'claude-fable-5-1',
    featured:['claude-fable-5-2','claude-opus-5-5','claude-sonnet-5-5','claude-haiku-5-5','claude-fable-5-1','claude-opus-5','claude-opus-4-8','claude-sonnet-5','claude-haiku-4-5'] },
  mistral:    { label:'Mistral', kind:'openai_compat', baseUrl:'https://api.mistral.ai/v1', keyUrl:'https://console.mistral.ai/api-keys/', caps:['chat','tools','vision'], modelsPath:'/models', free:true },
  deepseek:   { label:'DeepSeek', kind:'openai_compat', baseUrl:'https://api.deepseek.com/v1', keyUrl:'https://platform.deepseek.com/api_keys', caps:['chat','tools'], modelsPath:'/models' },
  together:   { label:'Together.ai', kind:'openai_compat', baseUrl:'https://api.together.xyz/v1', keyUrl:'https://api.together.ai/settings/api-keys', caps:['chat','tools','vision','image'], modelsPath:'/models' },
  fireworks:  { label:'Fireworks.ai', kind:'openai_compat', baseUrl:'https://api.fireworks.ai/inference/v1', keyUrl:'https://app.fireworks.ai/settings/users/api-keys', caps:['chat','tools','vision'], modelsPath:'/models' },
  cerebras:   { label:'Cerebras', kind:'openai_compat', baseUrl:'https://api.cerebras.ai/v1', keyUrl:'https://cloud.cerebras.ai/', caps:['chat','tools'], modelsPath:'/models', free:true },
  sambanova:  { label:'SambaNova', kind:'openai_compat', baseUrl:'https://api.sambanova.ai/v1', keyUrl:'https://cloud.sambanova.ai/apis', caps:['chat','tools'], modelsPath:'/models', free:true },
  xai:        { label:'xAI Grok', kind:'openai_compat', baseUrl:'https://api.x.ai/v1', keyUrl:'https://console.x.ai/', caps:['chat','tools','vision'], modelsPath:'/models' },
  perplexity: { label:'Perplexity', kind:'openai_compat', baseUrl:'https://api.perplexity.ai', keyUrl:'https://www.perplexity.ai/settings/api', caps:['chat','web'], staticModels:['sonar','sonar-pro','sonar-reasoning','sonar-reasoning-pro','sonar-deep-research'] },
  nvidia:     { label:'NVIDIA NIM', kind:'openai_compat', baseUrl:'https://integrate.api.nvidia.com/v1', keyUrl:'https://build.nvidia.com/', caps:['chat','tools'], modelsPath:'/models', free:true },
  hf:         { label:'Hugging Face Router', kind:'openai_compat', baseUrl:'https://router.huggingface.co/v1', keyUrl:'https://huggingface.co/settings/tokens', caps:['chat','tools'], modelsPath:'/models', free:true },
  /* v207 · GitHub Models retirado: GitHub cerró el servicio el 30-jul-2026 (ver RETIRED_PROVIDERS). */
  /* v207 · suscripciones que se usan con una key propia */
  poe:        { label:'Poe', kind:'openai_compat', baseUrl:'https://api.poe.com/v1', keyUrl:'https://poe.com/api/keys', caps:['chat','tools','vision'], modelsPath:'/models', subscription:true,
    accountNote:'Si tienes suscripción a Poe, su API gasta los puntos de tu suscripción (sin coste aparte). Crea la key en poe.com/api/keys.' },
  ollama_cloud: { label:'Ollama Cloud', kind:'openai_compat', baseUrl:'https://ollama.com/v1', keyUrl:'https://ollama.com/settings/keys', caps:['chat','tools','vision'], modelsPath:'/models', subscription:true,
    accountNote:'Modelos abiertos en la nube de Ollama con tu cuenta (los planes de pago incluyen uso mensual). Crea la key en ollama.com/settings/keys.' },
  /* v209 · suscripciones y capa gratuita con key propia */
  minimax:    { label:'MiniMax', kind:'openai_compat', baseUrl:'https://api.minimax.io/v1', keyUrl:'https://platform.minimax.io/user-center/basic-information/interface-key', caps:['chat','tools','vision','image','video'], modelsPath:'/models', subscription:true, defaultModel:'MiniMax-M3.1-Flash',
    accountNote:'Con el M Plan de MiniMax, el texto, las imágenes, el vídeo y la voz salen de la cuota de tu suscripción (su documentación admite cualquier herramienta compatible con OpenAI, para uso individual e interactivo). También vale una key de pago por uso.' },
  nanogpt:    { label:'NanoGPT', kind:'openai_compat', baseUrl:'https://api.nano-gpt.com/api/v1', keyUrl:'https://nano-gpt.com/api', caps:['chat','tools','vision','image'], modelsPath:'/models', subscription:true,
    accountNote:'La suscripción de NanoGPT incluye uso semanal de modelos abiertos y hasta 100 imágenes al día (para uso personal). Fuera de lo incluido, pago por uso.' },
  zai:        { label:'Z.ai (GLM)', kind:'openai_compat', baseUrl:'https://api.z.ai/api/paas/v4', keyUrl:'https://z.ai/manage-apikey/apikey-list', caps:['chat','tools','vision'], modelsPath:'/models', free:true, defaultModel:'glm-4.7-flash',
    accountNote:'Sus modelos GLM-4.7-Flash, GLM-4.5-Flash y GLM-4.6V-Flash (con visión) son gratuitos por API.' },
  vercelai:   { label:'Vercel AI Gateway', kind:'openai_compat', baseUrl:'https://ai-gateway.vercel.sh/v1', keyUrl:'https://vercel.com/docs/ai-gateway', caps:['chat','tools','vision'], modelsPath:'/models' },
  cloudflare: { label:'Cloudflare Workers AI', kind:'openai_compat', baseUrl:'https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1', keyUrl:'https://dash.cloudflare.com/profile/api-tokens', caps:['chat','image'], needsAccount:true },
};

/* v207 · proveedores retirados: se explican en vez de fallar en silencio */
export const RETIRED_PROVIDERS = {
  github: { label: 'GitHub Models', since: '2026-07-30', note: 'GitHub cerró GitHub Models el 30 de julio de 2026 (catálogo, API de inferencia y BYOK). Elige otro proveedor; para usar tu suscripción de Copilot, GitHub ofrece el Copilot SDK.', source: 'https://docs.github.com/en/rest/models/inference' },
  lovable: { label: 'Lovable AI', note: 'Lovable AI no ofrece API externa: sus keys solo existen dentro de Lovable Cloud.' },
};

/* ===================== Tabla de precios (USD por 1M tokens) ===================== */
// Prefijos: la coincidencia más larga gana. Fuente: precios públicos (ene-2026).
// Todo coste calculado con esta tabla se marca est:true (estimación honesta).
export const PRICING = [
  // OpenAI
  { m:'gpt-5.2',            in:1.75, out:14 },
  { m:'gpt-5.1',            in:1.25, out:10 },
  { m:'gpt-5-mini',         in:0.25, out:2 },
  { m:'gpt-5-nano',         in:0.05, out:0.4 },
  { m:'gpt-5',              in:1.25, out:10 },
  { m:'gpt-4o-mini',        in:0.15, out:0.6 },
  { m:'gpt-4o',             in:2.5,  out:10 },
  { m:'gpt-4.1-mini',       in:0.4,  out:1.6 },
  { m:'gpt-4.1',            in:2,    out:8 },
  { m:'o3',                 in:2,    out:8 },
  { m:'o4-mini',            in:1.1,  out:4.4 },
  // Anthropic (v204 · precios públicos del 12-nov-2026; la coincidencia más larga gana; el cálculo fino con caché vive en lib/ag-pricing.js)
  { m:'claude-fable-5-2',   in:8,    out:40 },
  { m:'claude-mythos-5-2',  in:8,    out:40 },
  { m:'claude-opus-5-5',    in:4,    out:20 },
  { m:'claude-sonnet-5-5',  in:2,    out:10 },
  { m:'claude-haiku-5-5',   in:0.1,  out:0.5 },
  { m:'claude-fable-5-1',   in:10,   out:50 },
  { m:'claude-fable-5',     in:10,   out:50 },
  { m:'claude-mythos-5',    in:10,   out:50 },
  { m:'claude-opus-5',      in:5,    out:25 },
  { m:'claude-opus-4-8',    in:5,    out:25 },
  { m:'claude-opus-4-7',    in:5,    out:25 },
  { m:'claude-opus-4-6',    in:5,    out:25 },
  { m:'claude-opus-4-5',    in:5,    out:25 },
  { m:'claude-opus-4',      in:15,   out:75 },
  { m:'claude-sonnet-5',    in:2,    out:10 },
  { m:'claude-sonnet-4-6',  in:3,    out:15 },
  { m:'claude-sonnet-4-5',  in:3,    out:15 },
  { m:'claude-sonnet-4',    in:3,    out:15 },
  { m:'claude-haiku-4-5',   in:1,    out:5 },
  { m:'claude-haiku-4',     in:1,    out:5 },
  { m:'claude-3-5-haiku',   in:0.8,  out:4 },
  // Google
  { m:'gemini-3.1-pro',     in:2,    out:12 },
  { m:'gemini-3-flash',     in:0.3,  out:2.5 },
  { m:'gemini-2.5-pro',     in:1.25, out:10 },
  { m:'gemini-2.5-flash-lite', in:0.1, out:0.4 },
  { m:'gemini-2.5-flash',   in:0.3,  out:2.5 },
  { m:'gemini-2.0-flash',   in:0.1,  out:0.4 },
  // DeepSeek
  { m:'deepseek-reasoner',  in:0.55, out:2.19 },
  { m:'deepseek-chat',      in:0.27, out:1.1 },
  { m:'deepseek-v3',        in:0.27, out:1.1 },
  { m:'deepseek-r1',        in:0.55, out:2.19 },
  // Meta / Llama (precio típico de hosts)
  { m:'llama-3.3-70b',      in:0.59, out:0.79 },
  { m:'llama-3.1-8b',       in:0.05, out:0.08 },
  { m:'llama-4-scout',      in:0.11, out:0.34 },
  { m:'llama-4-maverick',   in:0.2,  out:0.6 },
  // Mistral
  { m:'mistral-large',      in:2,    out:6 },
  { m:'mistral-medium',     in:0.4,  out:2 },
  { m:'mistral-small',      in:0.1,  out:0.3 },
  { m:'codestral',          in:0.3,  out:0.9 },
  { m:'magistral',          in:2,    out:5 },
  // xAI
  { m:'grok-4',             in:3,    out:15 },
  { m:'grok-3-mini',        in:0.3,  out:0.5 },
  { m:'grok-3',             in:3,    out:15 },
  // Qwen / Kimi / GLM (hosts típicos)
  { m:'qwen3',              in:0.2,  out:0.6 },
  { m:'kimi-k2',            in:0.6,  out:2.5 },
  { m:'glm-4',              in:0.6,  out:2.2 },
  // Perplexity
  { m:'sonar-pro',          in:3,    out:15 },
  { m:'sonar',              in:1,    out:1 },
];
export function priceFor(model) {
  const id = String(model || '').toLowerCase().split('/').pop(); // "org/model" → "model"
  if (/:free$/.test(String(model||'')) ) return { in:0, out:0, free:true };
  let best = null;
  for (const p of PRICING) {
    if (id.startsWith(p.m) || id.includes(p.m)) {
      if (!best || p.m.length > best.m.length) best = p;
    }
  }
  return best ? { in: best.in, out: best.out } : null;
}
export function estimateCost(model, inTok, outTok, reportedCost, extra = null) {
  if (typeof reportedCost === 'number' && isFinite(reportedCost)) return { cost: reportedCost, est: false };
  /* v204 · modelos Claude: tarifa EXACTA por modelo y por tipo de token (lib/ag-pricing.js). Antes «claude-fable-5-2» caía en la fila
     de «claude-fable-5» (10/50 $ y lectura de caché a 0,1×) cuando su tarifa es 8/40 $ y la lectura cuesta 0,025×. */
  try { const c = AGP.estimateLegacy(model, inTok, outTok, extra); if (c) return { cost: c.cost, est: true }; } catch {}
  /* v189 · el precio VIVO del catálogo del ⭐ router manda sobre la tabla (la tabla era de ene-2026 y dejaba a 0 $ seis de los diez modelos por defecto) */
  const live = livePriceFor(model);
  const p = (live && (live.in || live.out)) ? live : priceFor(model);
  if (!p) return { cost: 0, est: true, unknown: true };
  /* v190 · tokens de caché (Anthropic): lectura 0,1× del precio de entrada (0,025× en Fable 5.1) · escritura 1,25× */
  const cr = Number(extra && extra.cache_read || 0) || 0, cw = Number(extra && extra.cache_write || 0) || 0;
  const fresh = Math.max(0, Number(inTok || 0) - cr - cw);
  const readMul = /claude-(fable|mythos)-5-1/i.test(String(model || '')) ? 0.025 : 0.1;
  const cost = (fresh * p.in + cw * p.in * 1.25 + cr * p.in * readMul + Number(outTok || 0) * p.out) / 1_000_000;
  return { cost: Math.round(cost * 1e6) / 1e6, est: true, ...(p === live ? { live: true } : {}) };
}

/* ===================== GitHub helpers (mínimos, autónomos) ===================== */
const GH = 'https://api.github.com';
function ghHeaders(token) { return { 'Authorization': `Bearer ${token}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'bytgon-providers/46.9' }; }
async function ghGetFile(repo, branch, path, token) {
  const r = await fetch(`${GH}/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g,'/')}?ref=${encodeURIComponent(branch)}`, { headers: ghHeaders(token) });
  if (r.status === 404) return null;
  const d = await r.json();
  if (!r.ok) throw new Error('GitHub: ' + (d?.message || r.status));
  return { sha: d.sha, content: Buffer.from(d.content || '', 'base64').toString('utf8') };
}
async function ghPutFile(repo, branch, path, content, message, token, sha) {
  const body = { message, branch, content: Buffer.from(content, 'utf8').toString('base64') };
  if (sha) body.sha = sha;
  const r = await fetch(`${GH}/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g,'/')}`, { method:'PUT', headers: { ...ghHeaders(token), 'Content-Type':'application/json' }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error('GitHub PUT: ' + (d?.message || r.status));
  return d;
}

/* ===================== Routing config (data/ai-routing.json) ===================== */
const ROUTING_PATH = 'data/ai-routing.json';
const ROUTE_KINDS = ['image','vision','video','3d','music','tts','utility','code','research','fast','cheap','creative','reasoning','writing','translation','game'];   /* v188: 3d · music · tts · utility (medios por el ⭐ router con opciones fijas por modelo) */
const MEDIA_KINDS = ['image','video','3d','music','tts','utility'];
/* v188 · opciones fijas por modelo (Nexus → Enrutado → ⚙): solo escalares, listas de escalares, ≤ 30 claves */
function cleanRouteOptions(o) { const out = {}; let n = 0; for (const [k, v] of Object.entries(o || {})) { if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue; if (n >= 30) break; if (typeof v === 'string') { if (v.trim() === '') continue; out[k] = v.slice(0, 200); n++; } else if (typeof v === 'number' || typeof v === 'boolean') { out[k] = v; n++; } else if (Array.isArray(v)) { const a = v.filter((x) => ['string', 'number', 'boolean'].includes(typeof x)).slice(0, 20).map((x) => typeof x === 'string' ? x.slice(0, 200) : x); if (a.length) { out[k] = a; n++; } } } return out; } /* v172: «game» = cerebro fijo de Bytgon en el juego (lib/game-ai.js) */
export const DEFAULT_ROUTING = {
  version: 1,
  updated_at: null,
  updated_by: null,
  // Cada kind: { mode:'general' } (seguir proveedor activo) o
  //            { mode:'fixed', provider, model, base_url? } (custom)
  agents: {},
  council: { members: [], chair: null, mode: 'synthesis', enabled: false },
  notes: ''
};
export function normalizeRouting(raw) {
  const out = JSON.parse(JSON.stringify(DEFAULT_ROUTING));
  if (!raw || typeof raw !== 'object') return out;
  out.version = 1;
  out.updated_at = raw.updated_at || null;
  out.updated_by = String(raw.updated_by || '').slice(0, 120) || null;
  out.notes = String(raw.notes || '').slice(0, 2000);
  const agents = raw.agents && typeof raw.agents === 'object' ? raw.agents : {};
  for (const k of ROUTE_KINDS) {
    const a = agents[k];
    if (!a || typeof a !== 'object') continue;
    /* v171 — en «image» el modelo puede ser 'auto' (o vacío → 'auto'): el resolutor elige el mejor del proveedor */
    if (a.mode === 'fixed' && a.provider && (a.model || MEDIA_KINDS.includes(k))) {
      const opts = a.options && typeof a.options === 'object' && !Array.isArray(a.options) ? cleanRouteOptions(a.options) : null;
      out.agents[k] = {
        mode: 'fixed',
        provider: String(a.provider).toLowerCase().slice(0, 40),
        model: String(a.model || 'auto').slice(0, 200),
        ...(a.base_url && /^https?:\/\//i.test(a.base_url) ? { base_url: String(a.base_url).slice(0, 300) } : {}),
        ...(opts && Object.keys(opts).length ? { options: opts } : {})   /* v188 */
      };
    }
  }
  const c = raw.council && typeof raw.council === 'object' ? raw.council : {};
  const members = Array.isArray(c.members) ? c.members.slice(0, 5) : [];
  out.council.members = members
    .filter(m => m && m.provider && m.model)
    .map(m => ({ provider: String(m.provider).toLowerCase().slice(0, 40), model: String(m.model).slice(0, 200),
                 ...(m.base_url && /^https?:\/\//i.test(m.base_url) ? { base_url: String(m.base_url).slice(0, 300) } : {}),
                 ...(m.role ? { role: String(m.role).slice(0, 120) } : {}) }));
  if (c.chair && c.chair.provider && c.chair.model) {
    out.council.chair = { provider: String(c.chair.provider).toLowerCase().slice(0, 40), model: String(c.chair.model).slice(0, 200),
                          ...(c.chair.base_url && /^https?:\/\//i.test(c.chair.base_url) ? { base_url: String(c.chair.base_url).slice(0, 300) } : {}) };
  }
  out.council.mode = ['synthesis','debate','vote'].includes(c.mode) ? c.mode : 'synthesis';
  out.council.enabled = c.enabled === true;
  return out;
}
let _routingCache = { at: 0, val: null };
export async function readRoutingFromRepo({ repo, branch, token, maxAgeMs = 60_000 } = {}) {
  repo = repo || process.env.GITHUB_REPO; branch = branch || process.env.GITHUB_BRANCH || 'main'; token = token || process.env.GITHUB_TOKEN;
  /* v189 · disco primero (VPS): data/ai-routing.json local; GitHub solo si no hay disco (serverless).
     v207 · con disco, la copia en memoria vale mientras el ARCHIVO no cambie (se mira su fecha, que es barato). Antes valía 60 s por
     reloj y este módulo se carga dos veces (el manejador HTTP y el agente): un enrutado recién guardado tardaba hasta un minuto en
     llegar al agente. */
  if (diskOk()) {
    const mt = diskMtime(ROUTING_PATH);
    if (_routingCache.val && _routingCache.mt === mt) return _routingCache.val;
    const d = mt ? diskReadJson(ROUTING_PATH) : null;
    if (d) { const val = normalizeRouting(d); _routingCache = { at: Date.now(), val, mt }; return val; }
    if (!(repo && token)) { const val = normalizeRouting(null); _routingCache = { at: Date.now(), val, mt }; return val; }
  }
  if (_routingCache.val && Date.now() - _routingCache.at < maxAgeMs) return _routingCache.val;
  try {
    const f = await ghGetFile(repo, branch, ROUTING_PATH, token);
    const val = normalizeRouting(f ? JSON.parse(f.content) : null);
    _routingCache = { at: Date.now(), val };
    return val;
  } catch {
    return _routingCache.val || normalizeRouting(null);
  }
}
export async function writeRoutingToRepo(routing, by, { repo, branch, token } = {}) {
  repo = repo || process.env.GITHUB_REPO; branch = branch || process.env.GITHUB_BRANCH || 'main'; token = token || process.env.GITHUB_TOKEN;
  const clean = normalizeRouting(routing);
  clean.updated_at = new Date().toISOString();
  clean.updated_by = by || 'panel';
  /* v189 · disco primero; GitHub de espejo solo cuando está «en caliente» (si falla, el disco ya manda) */
  if (diskOk() && diskWriteJson(ROUTING_PATH, clean)) {
    _routingCache = { at: Date.now(), val: clean, mt: diskMtime(ROUTING_PATH) };
    if (repo && token && await githubHot()) { try { const cur = await ghGetFile(repo, branch, ROUTING_PATH, token).catch(() => null); await ghPutFile(repo, branch, ROUTING_PATH, JSON.stringify(clean, null, 2) + '\n', `providers: routing update (${clean.updated_by})`, token, cur?.sha); } catch (e) { console.warn('[admin-providers] espejo GitHub del enrutado:', e && e.message); } }
    return clean;
  }
  const cur = await ghGetFile(repo, branch, ROUTING_PATH, token).catch(() => null);
  await ghPutFile(repo, branch, ROUTING_PATH, JSON.stringify(clean, null, 2) + '\n', `providers: routing update (${clean.updated_by})`, token, cur?.sha);
  _routingCache = { at: Date.now(), val: clean };
  return clean;
}

/* ===================== v189 · DISCO PRIMERO (VPS): enrutado y libro de uso en BYTGON_PROJECT_ROOT ===================== */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ledger from '../lib/usage-ledger.js';
const DISK_ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
let _serverless = null;
function diskOk() { if (_serverless === null) { try { _serverless = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY); } catch { _serverless = false; } } return !_serverless; }
function diskMtime(rel) { try { return fs.statSync(path.join(DISK_ROOT(), rel)).mtimeMs; } catch { return 0; } }   /* v207 */
function diskReadJson(rel) { try { const f = path.join(DISK_ROOT(), rel); if (!fs.existsSync(f)) return null; return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function diskWriteJson(rel, obj) { try { const f = path.join(DISK_ROOT(), rel); fs.mkdirSync(path.dirname(f), { recursive: true }); const tmp = f + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n'); fs.renameSync(tmp, f); return true; } catch (e) { console.warn('[admin-providers] disco:', rel, e && e.message); return false; } }
async function githubHot() { try { const c = await import('../lib/connections.js'); return !!c.effectiveConnections().github.hot; } catch { return false; } }
/** v189 · precio VIVO de un modelo del ⭐ router (lo publica el catálogo: bytgon.pricing) a partir de la caché de fetchProviderModels */
export function livePriceFor(model) {
  const want = String(model || '').toLowerCase(); if (!want) return null;
  for (const [k, c] of _modelsCache) { if (!k.startsWith('bytgon_router|')) continue; const list = c && c.list || []; const m = list.find((x) => String(x.id || '').toLowerCase() === want) || list.find((x) => String(x.id || '').toLowerCase().replace(/^[a-z0-9_-]+\//, '') === want.replace(/^[a-z0-9_-]+\//, '')); if (m && (m.price_in != null || m.price_out != null || m.price_call != null)) return { in: Number(m.price_in) || 0, out: Number(m.price_out) || 0, call: m.price_call != null ? Number(m.price_call) : null, live: true }; }
  return null;
}

/* ===================== Usage ledger (data/ai-usage/YYYY-MM.jsonl) ===================== */
function monthKey(ts) { const d = new Date(ts || Date.now()); return `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`; }
function sanitizeEvent(e) {
  if (!e || typeof e !== 'object') return null;
  const ev = {
    id: String(e.id || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8))).slice(0, 40),
    ts: Number(e.ts) || Date.now(),
    provider: String(e.provider || '').toLowerCase().slice(0, 40),
    model: String(e.model || '').slice(0, 200),
    purpose: String(e.purpose || 'chat').slice(0, 60),
    in: Math.max(0, Math.round(Number(e.in) || 0)),
    out: Math.max(0, Math.round(Number(e.out) || 0)),
    cost: Math.max(0, Number(e.cost) || 0),
    est: e.est !== false,
    ms: Math.max(0, Math.round(Number(e.ms) || 0)),
    ok: e.ok !== false,
    ...(e.conv ? { conv: String(e.conv).slice(0, 80) } : {}),
    ...(e.err ? { err: String(e.err).slice(0, 200) } : {}),
    ...(e.src ? { src: String(e.src).slice(0, 30) } : {}),
  };
  if (!ev.provider && !ev.model) return null;
  return ev;
}
export async function appendUsageEvents(events, { repo, branch, token } = {}) {
  repo = repo || process.env.GITHUB_REPO; branch = branch || process.env.GITHUB_BRANCH || 'main'; token = token || process.env.GITHUB_TOKEN;
  /* v189 · disco primero: el libro vive en data/ai-usage/ del propio servidor (antes SOLO GitHub y SOLO desde el navegador → nada desde el 22-09) */
  if (diskOk()) { const r = ledger.append(events); return { ok: true, appended: r.appended, skipped: r.skipped, disk: true }; }
  const clean = (Array.isArray(events) ? events : []).map(sanitizeEvent).filter(Boolean).slice(0, 500);
  if (!clean.length) return { ok: true, appended: 0 };
  // Agrupa por mes (normalmente 1 solo archivo → 1 commit)
  const byMonth = new Map();
  for (const ev of clean) {
    const k = monthKey(ev.ts);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(ev);
  }
  let appended = 0;
  for (const [mk, list] of byMonth) {
    const path = `data/ai-usage/${mk}.jsonl`;
    // Reintento simple ante carrera de SHA (cliente + cron a la vez)
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const cur = await ghGetFile(repo, branch, path, token);
        const existing = cur?.content || '';
        // Dedupe por id contra la cola final del archivo (barato y suficiente)
        const tailIds = new Set(existing.slice(-40_000).split('\n').map(l => { try { return JSON.parse(l).id; } catch { return null; } }).filter(Boolean));
        const fresh = list.filter(ev => !tailIds.has(ev.id));
        if (!fresh.length) { appended += 0; break; }
        const next = existing + (existing && !existing.endsWith('\n') ? '\n' : '') + fresh.map(ev => JSON.stringify(ev)).join('\n') + '\n';
        await ghPutFile(repo, branch, path, next, `providers: +${fresh.length} usage events`, token, cur?.sha);
        appended += fresh.length;
        break;
      } catch (e) {
        if (attempt === 2) throw e;
        await new Promise(r => setTimeout(r, 400 + Math.random() * 600));
      }
    }
  }
  return { ok: true, appended };
}
export async function readUsageEvents({ repo, branch, token, days = 30 }) {
  repo = repo || process.env.GITHUB_REPO; branch = branch || process.env.GITHUB_BRANCH || 'main'; token = token || process.env.GITHUB_TOKEN;
  if (diskOk()) return ledger.read({ days, limit: 8000 });   /* v189 · disco primero */
  const since = Date.now() - Math.min(Math.max(1, days), 400) * 86400_000;
  const months = new Set();
  for (let t = since; t <= Date.now() + 86400_000; t += 20 * 86400_000) months.add(monthKey(t));
  months.add(monthKey(Date.now()));
  const events = [];
  for (const mk of months) {
    try {
      const f = await ghGetFile(repo, branch, `data/ai-usage/${mk}.jsonl`, token);
      if (!f) continue;
      for (const line of f.content.split('\n')) {
        if (!line.trim()) continue;
        try { const ev = JSON.parse(line); if (ev.ts >= since) events.push(ev); } catch {}
      }
    } catch {}
  }
  events.sort((a, b) => a.ts - b.ts);
  return events.slice(-8000);
}

/* ===================== Listado vivo de modelos por proveedor ===================== */
const _modelsCache = new Map(); // key: provider|baseUrl|keyTail → {at, list}
function _cacheGet(k) { const c = _modelsCache.get(k); return c && Date.now() - c.at < 300_000 ? c.list : null; }
function _cacheSet(k, list) { _modelsCache.set(k, { at: Date.now(), list }); if (_modelsCache.size > 40) _modelsCache.delete(_modelsCache.keys().next().value); }
async function fetchJson(url, headers, ms = 12_000) {
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { headers, signal: ctrl.signal });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error?.message || d?.message || `HTTP ${r.status}`);
    return d;
  } finally { clearTimeout(t); }
}
function normModel(id, extra = {}) {
  return { id: String(id), ctx: extra.ctx || null, price_in: extra.price_in ?? null, price_out: extra.price_out ?? null,
           caps: extra.caps || [], ...(extra.name && extra.name !== id ? { name: extra.name } : {}),
           ...(extra.type ? { type: extra.type } : {}), ...(extra.price_call != null ? { price_call: extra.price_call } : {}), ...(extra.featured ? { featured: true } : {}),
           /* v189 · precio completo y opciones vivas del router (presupuesto, presets y estimación del Dragon Lab) */ ...(extra.pricing ? { pricing: extra.pricing } : {}), ...(extra.options ? { options: extra.options } : {}), ...(extra.score != null ? { score: extra.score } : {}),
           /* v260 · lo que el ⭐ Router publica de cada modelo y el selector necesita para ordenar y avisar: su puesto, si es gratuito, si es el gratuito de serie y su privacidad */
           ...(typeof extra.rank === 'number' ? { rank: extra.rank } : {}), ...(extra.free === true ? { free: true } : {}), ...(extra.free_default === true ? { free_default: true } : {}), ...(extra.privacy ? { privacy: extra.privacy } : {}) };
}
/* v260 · la privacidad de un modelo, en corto: el estado y, si NO es privado, la etiqueta que le pone el Router (lo demás no viaja al navegador) */
function privacyOf(p) {
  if (!p || typeof p !== 'object' || !p.status) return null;
  const status = String(p.status).slice(0, 24);
  return status === 'private' ? { status } : { status, ...(p.label ? { label: String(p.label).slice(0, 80) } : {}) };
}
export async function fetchProviderModels(provider, key, { baseUrl, account, fresh = false } = {}) {
  const p = String(provider || '').toLowerCase();
  const cat = PROVIDER_CATALOG[p];
  /* v190 · la caché se indexa por hash de la key ENTERA (antes por sus 6 últimos caracteres: dos keys con el mismo final compartían lista y una key mala «verificaba» con la buena) */
  const cacheKey = `${p}|${baseUrl || ''}|${key ? crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16) : ''}`;
  const cached = fresh ? null : _cacheGet(cacheKey);
  if (cached) return cached;
  let list = [];
  if (RETIRED_PROVIDERS[p]) throw new Error(RETIRED_PROVIDERS[p].label + ': proveedor retirado. ' + RETIRED_PROVIDERS[p].note);   /* v207 */
  if (p === 'chatgpt_plan') {
    /* v207 · los modelos del PLAN son los de la cuenta conectada (GET /v1/models con su token); nunca se cachean por key */
    const CG = (await import('../lib/pv-chatgpt.js')).default;
    const r = await CG.models({ fresh });
    if (!r.ok && !r.models.length) throw new Error('Conecta tu cuenta de ChatGPT para ver los modelos de tu plan (Proveedores → Cuentas).');
    return r.models.map((m) => ({ ...normModel(m.id, { name: m.name, ctx: m.ctx || null, caps: ['tools', 'reasoning', ...(m.vision ? ['vision'] : [])], type: 'chat', price_in: 0, price_out: 0 }), plan: true, ...(m.efforts && m.efforts.length ? { efforts: m.efforts } : {}), ...(r.source === 'fallback' ? { unverified: true } : {}) }));
  }
  if (p === 'openrouter') {
    const d = await fetchJson('https://openrouter.ai/api/v1/models', key ? { Authorization: `Bearer ${key}` } : {});
    list = (d.data || []).map(m => normModel(m.id, {
      name: m.name, ctx: m.context_length || null,
      price_in: m.pricing?.prompt != null ? Math.round(Number(m.pricing.prompt) * 1e6 * 1000) / 1000 : null,
      price_out: m.pricing?.completion != null ? Math.round(Number(m.pricing.completion) * 1e6 * 1000) / 1000 : null,
      caps: [
        ...(m.architecture?.input_modalities?.includes('image') ? ['vision'] : []),
        ...(m.supported_parameters?.includes('tools') ? ['tools'] : []),
        ...(m.architecture?.output_modalities?.includes('image') ? ['image'] : []),
      ]
    }));
  } else if (p === 'gemini') {
    if (!key) throw new Error('Se necesita la API key de Gemini para listar modelos');
    const d = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=200`);
    list = (d.models || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map(m => normModel(String(m.name || '').replace(/^models\//, ''), {
        name: m.displayName, ctx: m.inputTokenLimit || null,
        caps: ['tools', ...(/(flash|pro|gemini)/i.test(m.name) ? ['vision'] : []), ...(/image/i.test(m.name) ? ['image'] : [])]
      }));
  } else if (p === 'anthropic') {
    if (!key) throw new Error('Se necesita la API key de Anthropic para listar modelos');
    const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '').replace(/\/v1$/, '');
    const wsId = String(process.env.ANTHROPIC_WORKSPACE_ID || '').trim();   /* v190.1 · keys de organización */
    const d = await fetchJson(`${base}/v1/models?limit=100`, { 'x-api-key': key, 'anthropic-version': '2023-06-01', ...(wsId ? { 'anthropic-workspace-id': wsId } : {}) });
    /* v190 · familia Claude 5: contexto 1M y 128K de salida en Fable/Mythos/Opus 5/Opus 4.6+/Sonnet 5/4.6; esfuerzo y razonamiento adaptativo */
    const big = /claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6)/i;
    list = (d.data || []).map(m => normModel(m.id, { name: m.display_name, ctx: big.test(m.id) ? 1000000 : 200000,
      caps: ['tools', 'vision', 'cache', ...(big.test(m.id) ? ['reasoning', 'effort'] : [])], ...(/fable|opus-5|sonnet-5|haiku-4-5/i.test(m.id) ? { featured: true } : {}) }));
  } else if (p === 'cloudflare') {
    if (!key || !account) throw new Error('Cloudflare necesita api token + account id');
    const d = await fetchJson(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/ai/models/search?task=Text%20Generation&per_page=100`, { Authorization: `Bearer ${key}` });
    list = (d.result || []).map(m => normModel(m.name, { caps: [] }));
  } else if (cat?.staticModels) {
    list = cat.staticModels.map(id => normModel(id, { caps: p === 'perplexity' ? ['web'] : [] }));
  } else {
    // OpenAI-compatible genérico: GET {base}/models
    const base = (baseUrl || cat?.baseUrl || '').replace(/\/$/, '');
    if (!base) throw new Error('Proveedor desconocido: ' + provider);
    // v171 — el catálogo del ⭐ Bytgon API Router es público: se lista aunque aún no haya key
    if (!key && p !== 'nvidia' && p !== 'bytgon_router') throw new Error('Se necesita la API key para listar modelos de ' + (cat?.label || provider));
    const d = await fetchJson(`${base}/models`, { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(p === 'bytgon_router' ? ROUTER_SOURCE_HEADER : {}) });
    const arr = Array.isArray(d) ? d : (d.data || d.models || []);
    /* v171 — caps por item: type/caps/capabilities/modalities/architecture/output_modalities/bytgon.{type,caps} + heurísticas de id */
    list = arr.map(m => {
      const b = m.bytgon && typeof m.bytgon === 'object' ? m.bytgon : null;
      const caps = deriveModelCaps(m);
      const price = b && b.pricing && typeof b.pricing === 'object' ? b.pricing : null;
      return normModel(m.id || m.name || m.model, {
        name: m.name && m.name !== m.id ? m.name : undefined,
        ctx: m.context_length || m.context_window || m.max_context_length || (b && b.context) || null,
        caps, type: (b && b.type && ['3d', 'music', 'utility', 'moderation', 'tts', 'stt', 'video', 'image', 'embedding', 'chat'].includes(String(b.type))) ? String(b.type) : (caps.includes('image') ? 'image' : caps.includes('video') ? 'video' : caps.includes('audio') ? 'audio' : caps.includes('embedding') ? 'embedding' : 'chat'),   /* v188 · tipo real del router */
        price_in: price && price.input != null && price.unit !== 'call' ? Number(price.input) : null,
        price_out: price && price.output != null && price.unit !== 'call' ? Number(price.output) : null,
        ...(price && price.per_call != null ? { price_call: Number(price.per_call) } : {}),
        ...(b && b.featured ? { featured: true } : {}),
        ...(price ? { pricing: price } : {}), ...(b && b.options && typeof b.options === 'object' ? { options: b.options } : {}), ...(b && b.score != null ? { score: b.score } : {}),   /* v189 */
        ...(b && typeof b.rank === 'number' ? { rank: b.rank } : {}), ...(b && b.free === true ? { free: true } : {}), ...(b && b.free_default === true ? { free_default: true } : {}), ...(b && privacyOf(b.privacy) ? { privacy: privacyOf(b.privacy) } : {}),   /* v260 */
      });
    });
  }
  // v171 — toda lista sale etiquetada: si el proveedor no dio caps, se derivan (id + campos del item)
  for (const m of list) {
    if (!m.caps || !m.caps.length) m.caps = deriveModelCaps({ id: m.id });
    else if (!['image', 'audio', 'video', 'embedding'].some(c => m.caps.includes(c))) m.caps = [...new Set([...m.caps, ...deriveModelCaps({ id: m.id, caps: m.caps })])];
  }
  // Enriquecer precios desde la tabla local cuando el proveedor no los da
  for (const m of list) {
    if (m.price_in == null) {
      const pr = priceFor(m.id);
      if (pr) { m.price_in = pr.in; m.price_out = pr.out; }
    }
  }
  list.sort((a, b) => a.id.localeCompare(b.id));
  _cacheSet(cacheKey, list);
  return list;
}

/* ===================== Verificación de key ===================== */
export async function verifyKey({ provider, key, base_url, account }) {
  const t0 = Date.now();
  if (String(provider || '').toLowerCase() === 'chatgpt_plan') {   /* v207 · la sesión del plan: lista viva de modelos de la cuenta (no gasta uso) */
    try { const CG = (await import('../lib/pv-chatgpt.js')).default; const st = CG.ready(); if (!st.ok) return { ok: false, ms: Date.now() - t0, error: st.reason, code: st.code }; const r = await CG.models({ fresh: true }); return r.source === 'live' ? { ok: true, ms: Date.now() - t0, models: r.models.length } : { ok: false, ms: Date.now() - t0, error: r.error || 'OpenAI no devolvió la lista de modelos de la cuenta' }; }
    catch (e) { return { ok: false, ms: Date.now() - t0, error: String(e && e.message || e).slice(0, 300) }; }
  }
  try {
    const models = await fetchProviderModels(provider, key, { baseUrl: base_url, account, fresh: true });   /* v190 · verificar = petición real, nunca caché */
    return { ok: true, ms: Date.now() - t0, models: models.length };
  } catch (e) {
    // Fallback: mini completions de 1 token para providers sin /models accesible
    try {
      const p = String(provider || '').toLowerCase();
      const cat = PROVIDER_CATALOG[p];
      if (cat?.kind === 'openai_compat') {
        const base = (base_url || cat.baseUrl || '').replace(/\/$/, '');
        const r = await fetch(`${base}/chat/completions`, {
          method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'test', messages: [{ role: 'user', content: 'hi' }], max_tokens: 1 })
        });
        const d = await r.json().catch(() => ({}));
        const msg = d?.error?.message || '';
        // 401/403 → key mala; error de modelo → key OK
        if (r.status === 401 || r.status === 403) return { ok: false, ms: Date.now() - t0, error: msg || `HTTP ${r.status}` };
        return { ok: true, ms: Date.now() - t0, note: 'Key aceptada (endpoint /models no disponible)' };
      }
    } catch {}
    return { ok: false, ms: Date.now() - t0, error: e.message };
  }
}

/* ===================== Handler ===================== */
function json(res, status, body) { res.statusCode = status; res.setHeader('content-type','application/json'); res.setHeader('cache-control','no-store'); res.end(JSON.stringify(body)); }
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  return await new Promise((resolve, reject) => { let s=''; req.on('data',c=>s+=c); req.on('end',()=>{ try{ resolve(s?JSON.parse(s):{}); }catch(e){ reject(e); } }); req.on('error',reject); });
}
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Provider-Key, X-Cron-Secret');
  if (req.method === 'OPTIONS') return json(res, 204, {});
  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || '';

  // Auth: Firebase admin O cron secret
  const cronSecret = process.env.CRON_SECRET || '';
  const gotCron = req.headers['x-cron-secret'] || '';
  let email = 'cron@system';
  if (!(cronSecret && gotCron && gotCron === cronSecret)) {
    try { const a = await verifyFirebaseHeaderOrThrow(req); email = a.email; }
    catch (e) { return json(res, 401, { error: e.message }); }
  }

  try {
    if (action === 'catalog') {
      return json(res, 200, { ok: true, catalog: PROVIDER_CATALOG, route_kinds: ROUTE_KINDS, retired: RETIRED_PROVIDERS });
    }
    if (action === 'pricing') {
      return json(res, 200, { ok: true, pricing: PRICING });
    }
    if (action === 'models') {
      const provider = url.searchParams.get('provider') || '';
      const key = req.headers['x-provider-key'] || url.searchParams.get('key') || '';
      const base_url = url.searchParams.get('base_url') || '';
      const account = url.searchParams.get('account') || '';
      const envKey = !key ? (vault.firstKey(provider) || '') : '';   /* v190 · primera key del .env (alias incluidos) */
      /* v207 · «custom» y «ollama» llevan la dirección dentro del modelo: no tienen catálogo. Respuesta limpia (antes un 502 en la consola de cada carga). */
      if (/^(custom|ollama)$/i.test(provider)) return json(res, 200, { ok: false, provider, models: [], count: 0, error: 'Este proveedor no tiene catálogo: el modelo se escribe como «URL|modelo».', reason: 'no_catalog' });
      /* v200 · sin key (o proveedor caído) ya no es un 500 en la consola de cada carga del panel: respuesta limpia y el selector usa la lista estática */
      let models;
      try { models = await fetchProviderModels(provider, key || envKey, { baseUrl: base_url, account }); }
      catch (e) { const msg = String(e && e.message || e); const noKey = /se necesita|api key|token/i.test(msg) && !(key || envKey); return json(res, noKey ? 200 : 502, { ok: false, provider, models: [], count: 0, error: msg, reason: noKey ? 'no_key' : 'provider_error' }); }
      return json(res, 200, { ok: true, provider, models, count: models.length });
    }
    if (action === 'verify' && req.method === 'POST') {
      const b = await readBody(req);
      const out = await verifyKey(b || {});
      return json(res, 200, out);
    }
    if (action === 'routing_get') {
      const routing = await readRoutingFromRepo({ maxAgeMs: 5_000 });
      return json(res, 200, { ok: true, routing });
    }
    if (action === 'image_plan') {
      /* v171 — «Se usará: proveedor · modelo (motivo)» calculado por el resolutor único (lib/image-gen.js).
         GET: purpose, provider, model, general (query) · keys solo del .env.
         POST {purpose, provider, model, general, keys:{…}} · keys del panel (bytgon_ai_keys_map aplanado). */
      const b = req.method === 'POST' ? (await readBody(req).catch(() => ({}))) || {} : {};
      const q = (k) => (b[k] != null ? b[k] : url.searchParams.get(k)) || '';
      const purpose = ['chat', 'avatar', 'studio'].includes(String(q('purpose'))) ? String(q('purpose')) : 'chat';
      const provider = String(q('provider') || '').toLowerCase(); const model = String(q('model') || '');
      const keys = (b.keys && typeof b.keys === 'object') ? b.keys : {};
      const routing = await readRoutingFromRepo({ maxAgeMs: 5_000 });
      const opts = { purpose, routing, userKeys: keys, env: process.env, generalProvider: String(q('general') || '') || null, includeKeyless: purpose === 'avatar' };
      if (purpose === 'studio') opts.studioChoice = provider ? { provider, model } : null;
      else if (purpose === 'avatar') { opts.avatarCfg = (b.avatar_cfg && typeof b.avatar_cfg === 'object') ? b.avatar_cfg : (provider ? { image_provider: provider, image_model: model || null } : {}); }
      else opts.requested = { provider: provider || null, model: model || null };
      const plan = await resolveImageCandidates(opts);
      const first = plan.candidates.find(c => c.ready) || plan.candidates[0] || null;
      return json(res, 200, { ok: true, purpose, text: describePlan(plan), will_use: first ? { provider: first.provider, model: first.model, reason: first.reason, model_reason: first.model_reason, ready: !!first.ready } : null,
        order: publicCandidates(plan.candidates), source: plan.source, strict: plan.strict, routing_image: routing?.agents?.image || null });
    }
    if (action === 'routing_set' && req.method === 'POST') {
      const b = await readBody(req);
      const saved = await writeRoutingToRepo(b?.routing, email);
      return json(res, 200, { ok: true, routing: saved });
    }
    if (action === 'usage_append' && req.method === 'POST') {
      const b = await readBody(req);
      const out = await appendUsageEvents(b?.events || []);
      return json(res, 200, out);
    }
    if (action === 'usage_read') {
      const days = parseInt(url.searchParams.get('days') || '30', 10) || 30;
      const events = await readUsageEvents({ days });
      return json(res, 200, { ok: true, days, count: events.length, events });
    }
    /* v189 · agregados exactos para el Nexus → Uso (totales, por día, proveedor, modelo, tipo, propósito, conversación; exacto vs estimado) */
    if (action === 'usage_stats') {
      const days = Math.min(400, Math.max(1, parseInt(url.searchParams.get('days') || '30', 10) || 30));
      const f = { kind: url.searchParams.get('kind') || null, provider: url.searchParams.get('provider') || null, model: url.searchParams.get('model') || null, purpose: url.searchParams.get('purpose') || null, conv: url.searchParams.get('conv') || null };
      const events = diskOk() ? ledger.read({ days, ...f }) : await readUsageEvents({ days });
      const agg = ledger.aggregate(events, { days });
      const { days: series, ...rest } = agg;   /* `days` es el número de días pedido; la serie diaria va en `series` */
      return json(res, 200, { ok: true, days, count: events.length, disk: diskOk(), ...rest, series, recent: events.slice(-120).reverse() });
    }
    if (action === 'usage_recent') {
      const days = Math.min(400, Math.max(1, parseInt(url.searchParams.get('days') || '7', 10) || 7)); const limit = Math.min(2000, Math.max(1, parseInt(url.searchParams.get('limit') || '300', 10) || 300));
      const f = { kind: url.searchParams.get('kind') || null, provider: url.searchParams.get('provider') || null, model: url.searchParams.get('model') || null, conv: url.searchParams.get('conv') || null };
      return json(res, 200, { ok: true, days, events: diskOk() ? ledger.recent({ days, limit, ...f }) : (await readUsageEvents({ days })).slice(-limit).reverse() });
    }
    return json(res, 400, { error: 'Unknown action: ' + action });
  } catch (e) {
    return json(res, 500, { error: e.message });
  }
}
