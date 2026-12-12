// lib/image-gen.js — v171 · 🎨 IMAGEN: UN solo resolutor de proveedor+modelo y UN solo juego de adaptadores
// ============================================================================
// Antes había TRES cadenas distintas (api/admin-avatar.js, api/image-studio.js y
// doGenerateImage() de api/admin-ai.js) con listas hard-coded, hosts fijos y
// Pollinations (gratis) por delante de los proveedores de pago; el ⭐ Bytgon API
// Router (api.bytgon.com, que también sirve gpt-image-2.5) ni siquiera existía
// para la imagen. Ahora:
//
//   · planImageCandidates() / resolveImageCandidates(): política ÚNICA
//       (1) elección explícita del usuario para ESE propósito (Dragon Lab ·
//           Nexus → Enrutado «image» · Image Studio · argumento de la tool) —
//           si eligió pollinations a propósito, se respeta;
//       (2) proveedor general del panel si pinta (el router SIEMPRE, si tiene key);
//       (3) otros proveedores de pago con key (respaldo);
//       (4) pollinations SIEMPRE el último.
//     Sin probar a ciegas: se resuelve, se intenta el primero y solo ante fallo
//     se pasa al siguiente. El resultado lleva tried[] con motivos.
//   · generateImage() / generateWithFallback(): los adaptadores de los tres
//     sitios viven aquí (mismo comportamiento) + `openai_compat` genérico
//     (POST {base}/images/generations · b64_json o url; /images/edits si hay
//     imagen de referencia) que es el que usa el router.
//   · deriveModelCaps(): etiqueta caps (chat/tools/vision/image/audio/video/
//     embedding) de CUALQUIER item de /models: type, caps, capabilities,
//     modalities, architecture.modality, output_modalities, bytgon.{type,caps}
//     (formato actual del router) + heurísticas por id.
//   · pickBestImageModel(): el «mejor» modelo de imagen de un catálogo
//     (familia + versión + destacado; gpt-image-2.5 gana en el router).
//
// Sin dependencias ni imports de api/ en la carga (el catálogo vivo se pide con
// import() dinámico de api/admin-providers.js, que a su vez importa este módulo
// para etiquetar caps). Lo usan api/admin-avatar.js, api/image-studio.js,
// api/admin-ai.js y api/admin-providers.js (action=image_plan).
// ============================================================================

import MR from './media-router.js';   /* v185 — catálogo vivo de opciones por modelo */
import PM from './pv-media.js';         /* v209 — vías nuevas: suscripciones (Poe, NanoGPT, MiniMax), ByteDance (BytePlus), gratis (AI Horde, BigModel) y muy baratas */
export const AUTO_MODEL = 'auto';
export const ROUTER_DEFAULT_BASE_URL = 'https://api.bytgon.com/v1';
export const ROUTER_SOURCE_HEADER = { 'x-bytgon-source': 'bytgon-superagent' };

export function routerBaseUrl(env = process.env) {
  return String((env && env.BYTGON_ROUTER_BASE_URL) || ROUTER_DEFAULT_BASE_URL).replace(/\/+$/, '');
}
export function isAutoModel(m) {
  const s = String(m == null ? '' : m).trim().toLowerCase();
  return !s || s === AUTO_MODEL || s === '*' || s === 'best' || s === 'mejor';
}
export function firstKey(v) { return String(v || '').split(/[\n,;]+/)[0].trim(); }
/* v209 · ids de proveedor de chat que en este registro se llaman de otra forma */
const IMG_ALIAS = { hf: 'huggingface', hugging_face: 'huggingface', pollinations_free: 'pollinations' };
export function normId(id) { const _a = IMG_ALIAS[String(id || '').trim().toLowerCase().replace(/-/g, '_')]; if (_a) return _a; return String(id || '').trim().toLowerCase().split('-').join('_') === 'bytgon_router' ? 'bytgon_router' : String(id || '').trim().toLowerCase(); }

/* ===================== 1 · Capacidades de un modelo ===================== */
const CAP_ORDER = ['chat', 'tools', 'vision', 'image', 'audio', 'video', 'embedding', 'reasoning', 'json', 'code', 'web', 'cache'];
const CAP_ALIASES = {
  image: 'image', images: 'image', image_generation: 'image', 'image-generation': 'image', text_to_image: 'image', 'text-to-image': 'image', t2i: 'image', image_edit: 'image', 'image-edit': 'image', image_output: 'image', generate: 'image',
  vision: 'vision', image_input: 'vision', 'image-input': 'vision', multimodal: 'vision', vision_input: 'vision',
  tools: 'tools', tool_use: 'tools', 'tool-use': 'tools', function_calling: 'tools', 'function-calling': 'tools', 'tool-calling': 'tools', tool_calling: 'tools', functions: 'tools',
  audio: 'audio', tts: 'audio', speech: 'audio', stt: 'audio', transcription: 'audio', 'text-to-speech': 'audio', 'speech-to-text': 'audio', voice: 'audio', audio_output: 'audio',
  video: 'video', video_generation: 'video', 'text-to-video': 'video', 'image-to-video': 'video',
  embedding: 'embedding', embeddings: 'embedding', embed: 'embedding', rerank: 'embedding', reranking: 'embedding',
  chat: 'chat', text: 'chat', completion: 'chat', completion_chat: 'chat', completions: 'chat', llm: 'chat', text_generation: 'chat', 'text-generation': 'chat',
  json: 'json', reasoning: 'reasoning', thinking: 'reasoning', code: 'code', web: 'web', search: 'web', cache: 'cache',
};
const TYPE_MAP = { image: 'image', images: 'image', 'image-generation': 'image', image_generation: 'image', video: 'video', audio: 'audio', tts: 'audio', speech: 'audio', stt: 'audio', transcription: 'audio', embedding: 'embedding', embeddings: 'embedding', rerank: 'embedding', chat: 'chat', text: 'chat', completion: 'chat', llm: 'chat', language: 'chat' };
/* heurísticas por id — orden de comprobación: embedding → audio → video → image */
const ID_RE = {
  embedding: /embed|rerank|\bbge\b|\be5\b/i,
  audio: /\btts\b|whisper|audio|speech|voice|transcri|\bstt\b/i,
  video: /video|\bveo\b|\bsora\b|seedance|kling|hailuo|runway|\bpika\b|\bluma\b|mochi|\bltx\b|\bwan[-_]?\d/i,
  image: /image|dall-?e|imagen|flux|sdxl|\bsd3|stable-diffusion|seedream|banana|recraft|ideogram|kandinsky|photon|imagine|midjourney|hidream|kolors|playground-v/i,
};
function _capsFromList(list, out) {
  const arr = Array.isArray(list) ? list : (typeof list === 'string' ? list.split(/[,\s]+/) : []);
  for (const c of arr) {
    const s = String(c == null ? '' : c).trim().toLowerCase();
    if (!s) continue;
    const mapped = CAP_ALIASES[s]; if (mapped) out.add(mapped);
  }
}
function _capsFromObject(obj, out) {
  for (const [k, v] of Object.entries(obj || {})) { if (v === true || v === 1 || v === 'true') _capsFromList([k], out); }
}
/** Deriva las capacidades de un item de /models (cualquier formato) → array ordenado. */
export function deriveModelCaps(item) {
  const m = item && typeof item === 'object' ? item : { id: String(item || '') };
  const id = String(m.id || m.name || m.model || '');
  const out = new Set();
  const b = m.bytgon && typeof m.bytgon === 'object' ? m.bytgon : null;
  const type = String(m.type || m.kind || m.model_type || m.category || (b && b.type) || '').trim().toLowerCase();
  if (type && TYPE_MAP[type]) out.add(TYPE_MAP[type]);
  _capsFromList(m.caps, out); _capsFromList(b && b.caps, out);
  if (Array.isArray(m.capabilities) || typeof m.capabilities === 'string') _capsFromList(m.capabilities, out);
  else if (m.capabilities && typeof m.capabilities === 'object') _capsFromObject(m.capabilities, out);
  const arch = m.architecture && typeof m.architecture === 'object' ? m.architecture : null;
  const outMods = [].concat(m.output_modalities || [], (arch && arch.output_modalities) || [], (m.modalities && typeof m.modalities === 'object' && !Array.isArray(m.modalities) && m.modalities.output) || []);
  const inMods = [].concat(m.input_modalities || [], (arch && arch.input_modalities) || [], (m.modalities && typeof m.modalities === 'object' && !Array.isArray(m.modalities) && m.modalities.input) || []);
  for (const mod of outMods) { const s = String(mod || '').toLowerCase(); if (s === 'image') out.add('image'); else if (s === 'audio') out.add('audio'); else if (s === 'video') out.add('video'); else if (s === 'text') out.add('chat'); }
  for (const mod of inMods) { const s = String(mod || '').toLowerCase(); if (s === 'image') out.add('vision'); else if (s === 'text') out.add('chat'); }
  if (arch && typeof arch.modality === 'string') {           // OpenRouter: "text+image->text"
    const [inp, outp] = arch.modality.split('->');
    if (/image/i.test(outp || '')) out.add('image'); if (/text/i.test(outp || '')) out.add('chat');
    if (/image/i.test(inp || '')) out.add('vision');
  }
  if (Array.isArray(m.modalities)) {                          // lista plana: 'image' = genera si el id lo delata, si no visión
    for (const mod of m.modalities) { const s = String(mod || '').toLowerCase(); if (s === 'video') out.add('video'); else if (s === 'audio') out.add('audio'); else if (s === 'image') out.add(ID_RE.image.test(id) ? 'image' : 'vision'); }
  }
  if (m.supported_parameters && Array.isArray(m.supported_parameters) && m.supported_parameters.includes('tools')) out.add('tools');
  const decisive = ['image', 'audio', 'video', 'embedding'].some(c => out.has(c));
  if (!decisive) {
    if (ID_RE.embedding.test(id)) out.add('embedding');
    else if (ID_RE.audio.test(id)) out.add('audio');
    else if (ID_RE.video.test(id)) out.add('video');
    else if (ID_RE.image.test(id)) out.add('image');
  }
  if (!['image', 'audio', 'video', 'embedding'].some(c => out.has(c))) out.add('chat');
  return CAP_ORDER.filter(c => out.has(c));
}
/** Tipo principal: image | video | audio | embedding | chat */
export function modelKind(itemOrCaps) {
  const caps = Array.isArray(itemOrCaps) ? itemOrCaps : deriveModelCaps(itemOrCaps);
  for (const k of ['image', 'video', 'audio', 'embedding']) if (caps.includes(k)) return k;
  return 'chat';
}
export function isImageModel(item) { return deriveModelCaps(item).includes('image'); }

/* ===================== 2 · Ranking de modelos de imagen ===================== */
const IMG_FAMILIES = [
  [/gpt-image/, 100], [/gemini[^/]*pro[^/]*image/, 92], [/nano-?banana|gemini[^/]*flash[^/]*image/, 88], [/seedream/, 86],
  [/\bimagen-?\d/, 84], [/flux[-_.]?(2|pro|kontext|1\.1|dev)/, 82], [/hidream/, 78], [/recraft/, 78], [/ideogram/, 76],
  [/imagine/, 74], [/qwen[^/]*image/, 72], [/dall-?e-?3/, 70], [/flux/, 68], [/kolors|kandinsky|playground/, 60],
  [/sdxl|stable-diffusion|\bsd3/, 55], [/dall-?e-?2/, 40], [/^(turbo|gptimage)$/, 30],
];
/** Puntuación (mayor = mejor) de un modelo de imagen para elegir «el mejor» de un catálogo. */
export function scoreImageModel(item, opts = {}) {
  const m = typeof item === 'string' ? { id: item } : (item || {});
  const low = String(m.id || '').toLowerCase();
  let s = 20;
  for (const [re, w] of IMG_FAMILIES) { if (re.test(low)) { s = w; break; } }
  const ver = low.match(/(\d+(?:\.\d+)?)/);
  s += Math.min(9.9, Number(ver ? ver[1] : 0) || 0);
  if (/mini|lite|schnell|turbo|fast|small|nano/.test(low)) s -= 3;
  if (/preview|beta|\bexp\b/.test(low)) s -= 0.5;
  if (/flare|sunburst|variant/.test(low)) s -= 0.2;                 // variantes del mismo modelo: gana el base
  const edity = /image-to-image|i2i|\bedit|inpaint|upscale|remove/.test(low);
  if (edity) s += opts.i2i ? 20 : -10;                                // por defecto texto→imagen; con referencia, mejor los que editan
  if (opts.i2i && /kontext/.test(low)) s += 20;
  if (m.featured || (m.bytgon && m.bytgon.featured)) s += 3;
  if (m.enabled === false || (m.bytgon && m.bytgon.enabled === false)) s -= 100;
  return s;
}
/** El mejor modelo de imagen de una lista (ids o items). prefer = si está en la lista, gana. */
export function pickBestImageModel(models, opts = {}) {
  const list = (Array.isArray(models) ? models : []).map(x => (typeof x === 'string' ? { id: x } : x)).filter(x => x && x.id);
  const imgs = list.filter(x => (x.caps && x.caps.length) ? x.caps.includes('image') : isImageModel(x));
  if (!imgs.length) return null;
  if (opts.prefer) { const p = String(opts.prefer).toLowerCase(); const hit = imgs.find(x => String(x.id).toLowerCase() === p); if (hit) return hit.id; }
  let best = null, bs = -Infinity;
  for (const x of imgs) { const sc = scoreImageModel(x, opts); if (sc > bs) { bs = sc; best = x.id; } }
  return best;
}

/* ===================== 3 · Registro de proveedores de imagen ===================== */
/* key: userKeys[alias…] (panel) → env → null. models[0] = por defecto (texto→imagen);
   i2iModel = por defecto cuando hay imagen de referencia. dynamic = modelos del catálogo vivo. */
export const IMAGE_PROVIDERS_REG = {
  bytgon_router: { label: 'Bytgon API Router', icon: '🔀', kind: 'openai_compat', dynamic: true, i2i: true, recommended: true,
    aliases: ['bytgon_router', 'bytgon_router_key', 'bytgon_router_api_key', 'bytgon-router', 'BYTGON_ROUTER_API_KEY'], envs: ['BYTGON_ROUTER_API_KEY'],
    models: ['gpt-image-2.5', 'gpt-image-2'], key_url: 'https://api.bytgon.com/panel#keys', baseUrl: (env) => routerBaseUrl(env), headers: ROUTER_SOURCE_HEADER,
    caps: ['generate', 'edit'], note: '⭐ Principal: una key, un saldo, todos los modelos de imagen (gpt-image-2.5…). Los modelos se cargan solos del catálogo.' },
  gemini: { label: 'Google Gemini · Nano Banana', icon: '✨', i2i: true, free: false, text: 'gemini', price: 'desde ~0,03 $ por imagen',
    aliases: ['gemini', 'gemini_key', 'google_api_key', 'GOOGLE_API_KEY', 'gemini_api_key', 'GEMINI_API_KEY'], envs: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    models: ['gemini-2.5-flash-image', 'gemini-3.1-flash-image', 'gemini-nano-banana-2.1', 'gemini-3-pro-image'], key_url: 'https://aistudio.google.com/apikey', caps: ['generate', 'edit'], note: 'Edición conversacional excelente. Desde noviembre de 2026 la capa gratuita de Gemini ya no incluye imágenes: es de pago (los planes Google AI Pro y Ultra traen créditos mensuales para esta API).' },   /* v209 · antes decía «gratis con cuota» */
  openai: { label: 'OpenAI Images', icon: '🟢', i2i: true, text: 'openai',
    aliases: ['openai', 'openai_key', 'openai_api_key', 'OPENAI_API_KEY'], envs: ['OPENAI_API_KEY'],
    models: ['gpt-image-1', 'gpt-image-1-mini', 'dall-e-3'], key_url: 'https://platform.openai.com/api-keys', caps: ['generate', 'edit'], note: 'gpt-image-1: máxima calidad + edición con máscara.' },
  openrouter: { label: 'OpenRouter · imagen', icon: '🌐', i2i: true, text: 'openrouter',
    aliases: ['openrouter', 'openrouter_key', 'openrouter_api_key', 'OPENROUTER_API_KEY'], envs: ['OPENROUTER_API_KEY'],
    models: ['google/gemini-2.5-flash-image-preview', 'google/gemini-2.5-flash-image', 'google/gemini-3.1-flash-image-preview'], key_url: 'https://openrouter.ai/keys', caps: ['generate', 'edit'], note: 'Tu key de OpenRouter para los modelos de imagen de Google (imagen a imagen).' },
  replicate: { label: 'Replicate', icon: '🔁', i2i: true,
    aliases: ['replicate', 'replicate_key', 'REPLICATE_API_TOKEN', 'replicate_api_token'], envs: ['REPLICATE_API_TOKEN'],
    models: ['black-forest-labs/flux-schnell', 'black-forest-labs/flux-1.1-pro', 'black-forest-labs/flux-kontext-pro', 'recraft-ai/recraft-v3', 'ideogram-ai/ideogram-v3-turbo'], i2iModel: 'black-forest-labs/flux-kontext-pro',
    key_url: 'https://replicate.com/account/api-tokens', caps: ['generate', 'edit', 'remove_bg', 'upscale'], note: 'Catálogo enorme: FLUX, Recraft (logos), Ideogram (texto); kontext edita a partir de la imagen anterior.' },
  fal: { label: 'fal.ai', icon: '⚡', i2i: true,
    aliases: ['fal', 'fal_key', 'FAL_KEY'], envs: ['FAL_KEY'],
    models: ['fal-ai/flux/schnell', 'fal-ai/flux-pro/v1.1', 'fal-ai/flux-pro/kontext'], i2iModel: 'fal-ai/flux-pro/kontext',
    key_url: 'https://fal.ai/dashboard/keys', caps: ['generate', 'edit', 'remove_bg', 'upscale'], note: 'Rápido y barato; kontext conserva la identidad.' },
  together: { label: 'Together AI', icon: '🤝', i2i: false, text: 'together',
    aliases: ['together', 'together_key', 'together_api_key', 'TOGETHER_API_KEY'], envs: ['TOGETHER_API_KEY'],
    models: ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1.1-pro'], key_url: 'https://api.together.ai/settings/api-keys', caps: ['generate'], note: 'FLUX de pago por uso (Together retiró su modelo gratuito).' },   /* v209 */
  huggingface: { label: 'Hugging Face', icon: '🤗', i2i: false, text: 'hf',
    aliases: ['huggingface', 'hf', 'hf_key', 'huggingface_key', 'HF_TOKEN', 'hf_token', 'HUGGING_FACE_API_KEY', 'HUGGINGFACE_API_KEY', 'huggingface_api_key'], envs: ['HF_TOKEN', 'HUGGING_FACE_API_KEY', 'HUGGINGFACE_API_KEY'],
    models: ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1-dev', 'stabilityai/stable-diffusion-xl-base-1.0'], key_url: 'https://huggingface.co/settings/tokens', caps: ['generate'], note: 'Inference API (texto a imagen).' },
  stability: { label: 'Stability AI', icon: '🎨', i2i: false,
    aliases: ['stability', 'stability_key', 'STABILITY_API_KEY', 'stability_api_key'], envs: ['STABILITY_API_KEY'],
    models: ['core', 'sd3.5-large', 'ultra'], key_url: 'https://platform.stability.ai/account/keys', caps: ['generate', 'remove_bg', 'upscale'], note: 'SD3.5 / Ultra (texto a imagen).' },
  /* avatar:false = solo Image Studio / chat (sin imagen-a-imagen útil para el dragón) */
  recraft: { label: 'Recraft', icon: '🖌️', i2i: false, avatar: false,
    aliases: ['recraft', 'recraft_key', 'RECRAFT_API_KEY', 'recraft_api_key'], envs: ['RECRAFT_API_KEY'],
    models: ['recraftv3', 'recraftv3_svg'], key_url: 'https://www.recraft.ai/profile/api', caps: ['generate'], note: 'EL mejor para LOGOS y vectores (SVG real).' },
  bfl: { label: 'Black Forest Labs', icon: '🌲', i2i: true, avatar: false,
    aliases: ['bfl', 'bfl_key', 'BFL_API_KEY', 'bfl_api_key'], envs: ['BFL_API_KEY'],
    models: ['flux-pro-1.1', 'flux-kontext-pro'], i2iModel: 'flux-kontext-pro', key_url: 'https://api.bfl.ai', caps: ['generate', 'edit'], note: 'FLUX oficial; kontext edita con instrucciones.' },
  cloudflare: { label: 'Cloudflare Workers AI', icon: '🟠', i2i: false, needsAccount: true, avatar: false, text: 'cloudflare', free: true, freeModel: '@cf/black-forest-labs/flux-1-schnell', price: 'gratis hasta ~170 imágenes al día',
    aliases: ['cloudflare', 'cloudflare_key', 'cf_key', 'CF_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'cloudflare_api_token'], envs: ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN'],
    models: ['@cf/black-forest-labs/flux-1-schnell'], key_url: 'https://dash.cloudflare.com/profile/api-tokens', caps: ['generate'], note: 'Gratis hasta 10.000 «neurons» al día (unas 170 imágenes de 1024 px con FLUX schnell); se renueva cada día. Necesita también el account id (CF_ACCOUNT_ID).' },
  ...PM.IMAGE,   /* v209 */
  pollinations: { label: 'Pollinations (gratis, sin key)', icon: '🌸', i2i: false, free: true, noKey: true,
    aliases: [], envs: [], models: ['sana'], key_url: '', caps: ['generate'], price: 'gratis', note: 'Siempre disponible, como último recurso: un solo modelo, 768×768 como máximo, un pequeño logotipo y una imagen cada 45 segundos. Con una clave de Pollinations desaparecen esos límites (desde 0,002 $ por imagen).' },   /* v209 · así es su vía gratuita desde 2026 */
};
export const IMAGE_PROVIDER_IDS = Object.keys(IMAGE_PROVIDERS_REG);
/* orden de respaldo entre proveedores de pago con key (gemini primero: cuota gratis y el mejor i2i) */
/* v209 · delante, lo que el usuario ya tiene pagado o corre en su equipo (su servidor, suscripciones); después, los de siempre en su orden;
   al final, las vías nuevas gratuitas o muy baratas con key. */
export const IMAGE_PAID_ORDER = ['local_image', 'poe', 'nanogpt', 'minimax', 'gemini', 'openai', 'openrouter', 'replicate', 'fal', 'together', 'huggingface', 'stability', 'recraft', 'bfl', 'cloudflare', 'bigmodel', 'pollinations_key', 'byteplus'];
/* vías sin key, de la más rápida a la más lenta */
export const IMAGE_FREE_ORDER = ['pollinations', 'aihorde'];
export function providerLabel(id) { const p = IMAGE_PROVIDERS_REG[normId(id)]; return p ? p.label : String(id || ''); }

/** Key de un proveedor: panel (userKeys[alias]) → env → null. {key, source} | null | {key:'free'} */
export function resolveKey(providerId, userKeys = {}, env = process.env) {
  const id = normId(providerId); const p = IMAGE_PROVIDERS_REG[id];
  if (!p) return null;
  if (p.needsBase) { const b = env && env[p.needsBase]; if (!b || !/^https?:\/\//i.test(String(b))) return null; const k = (p.envs || []).map((e) => env[e]).find(Boolean); return { key: k ? firstKey(k) : 'local', source: 'env' }; }   /* v209 · tu propio servidor: basta su dirección */
  if (p.noKey) { for (const e of (p.envs || [])) { const v = env && env[e]; if (v && firstKey(v).length >= 8) return { key: firstKey(v), source: 'env' }; } for (const a of (p.aliases || [])) { const v = userKeys && userKeys[a]; if (v && typeof v === 'string' && firstKey(v).length >= 8) return { key: firstKey(v), source: 'panel' }; } return { key: 'free', source: 'free' }; }   /* v209 · sin key funciona; con una propia, mejor */
  for (const a of p.aliases) {
    const v = userKeys && userKeys[a];
    if (v && typeof v === 'string' && firstKey(v)) { const k = firstKey(v); if (keyLooksReal(id, k)) return { key: k, source: 'panel' }; }
  }
  for (const e of p.envs) {
    const v = env && env[e];
    if (v && String(v).trim()) { const k = firstKey(v); if (keyLooksReal(id, k)) return { key: k, source: 'env' }; }
  }
  return null;
}
export function keyLooksReal(providerId, key) {
  if (!key) return false;
  if (key === 'free') return true;
  return String(key).length >= 8;
}

/* ===================== 4 · Catálogo vivo (modelos de imagen por proveedor) ===================== */
const _dynCache = new Map();          // providerId|base|keyTail → { at, list }
const _lastDyn = {};                  // providerId → última lista buena (para los planificadores síncronos)
/** Modelos de imagen de un proveedor ({id, caps, featured}). Los dinámicos (router) vienen del catálogo vivo, caché 5 min. */
export async function listImageModels(providerId, { key, env = process.env, baseUrl, fetchModels, maxAgeMs = 300_000 } = {}) {
  const id = normId(providerId); const p = IMAGE_PROVIDERS_REG[id];
  if (!p) return [];
  if (!p.dynamic) return p.models.map(m => ({ id: m, caps: ['image'] }));
  const base = baseUrl || (p.baseUrl ? p.baseUrl(env) : '');
  const ck = id + '|' + base + '|' + String(key || '').slice(-6);
  const c = _dynCache.get(ck);
  if (c && Date.now() - c.at < maxAgeMs) return c.list;
  let raw = [];
  const fetcher = fetchModels || (async (pid, k, o) => { const mod = await import('../api/admin-providers.js'); return mod.fetchProviderModels(pid, k, o); });
  try {
    raw = await fetcher(id, key, { baseUrl: base });
  } catch (e) {
    /* el catálogo del router es público: si la key está mal (401/403) se lista igualmente sin ella */
    if (key) { try { raw = await fetcher(id, null, { baseUrl: base }); } catch {} }
    if (!raw || !raw.length) {
      if (c) return c.list;
      return p.models.map(m => ({ id: m, caps: ['image'], fallback: true, error: String(e && e.message || e).slice(0, 120) }));
    }
  }
  const list = (Array.isArray(raw) ? raw : []).map(m => ({ id: String(m.id || ''), caps: (m.caps && m.caps.length) ? m.caps : deriveModelCaps(m), featured: !!(m.featured || (m.bytgon && m.bytgon.featured)), ...(m.name ? { name: m.name } : {}), type: m.type || (m.bytgon && m.bytgon.type) || 'image',   /* v189 · sin type, media-router lo tomaba por chat y «el mejor del catálogo» nunca se aplicaba */
    /* v189 · precio y opciones vivas (para presupuesto, presets y estimación del Dragon Lab) */ ...(m.price_call != null || m.price_in != null ? { price_call: m.price_call, price_in: m.price_in, price_out: m.price_out } : {}), ...(m.pricing ? { pricing: m.pricing } : {}), ...(m.options ? { options: m.options } : {}), ...(m.bytgon && m.bytgon.pricing ? { pricing: m.bytgon.pricing } : {}), ...(m.bytgon && m.bytgon.options ? { options: m.bytgon.options } : {}), ...(m.score != null ? { score: m.score } : {}) })).filter(m => m.id && m.caps.includes('image'));
  const out = list.length ? list : p.models.map(m => ({ id: m, caps: ['image'], fallback: true }));
  _dynCache.set(ck, { at: Date.now(), list: out }); _lastDyn[id] = out;
  if (_dynCache.size > 40) _dynCache.delete(_dynCache.keys().next().value);
  return out;
}
/** Última lista viva conocida de un proveedor dinámico (o null si aún no se pidió). */
export function cachedImageModels(providerId) { return _lastDyn[normId(providerId)] || null; }
/** Modelos que ofrece un proveedor AHORA (vivos si los hay, si no los del registro). */
export function providerModels(providerId) {
  const id = normId(providerId); const p = IMAGE_PROVIDERS_REG[id]; if (!p) return [];
  const dyn = p.dynamic ? _lastDyn[id] : null;
  return dyn && dyn.length ? dyn.map(m => m.id) : p.models.slice();
}
/** v189 · precio máximo por imagen de un modelo del catálogo (pricing.per_call_max → per_call → líneas) o null */
export function imagePriceMax(m) { const p = m && m.pricing; if (!p || m.free) return m && m.free ? 0 : null; const n = (v) => (typeof v === 'number' && isFinite(v) ? v : null); const a = n(p.per_call_max); if (a != null) return a; const b = n(p.per_call); if (b != null) return b; const L = Array.isArray(p.lines) ? p.lines.map((l) => n(l.price ?? l.usd)).filter((x) => x != null) : []; return L.length ? Math.max(...L) : null; }
export function imagePriceMin(m) { const p = m && m.pricing; if (!p || m.free) return m && m.free ? 0 : null; const n = (v) => (typeof v === 'number' && isFinite(v) ? v : null); const a = n(p.per_call_min); if (a != null) return a; const b = n(p.per_call); if (b != null) return b; const L = Array.isArray(p.lines) ? p.lines.map((l) => n(l.price ?? l.usd)).filter((x) => x != null) : []; return L.length ? Math.min(...L) : null; }
/** Modelo efectivo para un proveedor: el elegido o el mejor/por defecto. */
export function chooseModel(providerId, explicitModel, modelsMap = {}, opts = {}) {
  /* v185 — ⭐ router: el mejor del catálogo vivo para LO QUE SE PIDE (referencias, fondo transparente, streaming) */
  if (normId(providerId) === 'bytgon_router' && (!explicitModel || isAutoModel(explicitModel))) {
    const dyn = _lastDyn.bytgon_router; const items = Array.isArray(dyn) ? dyn : (dyn && Array.isArray(dyn.models) ? dyn.models : null);
    if (items && items.length) { try {
      let models = items.map((m) => MR.normalizeModel(m, 'bytgon_router')).filter(Boolean);
      /* v189 · presupuesto por imagen (Dragon Lab): solo modelos cuyo precio MÁXIMO por imagen cabe en budget_usd; si ninguno cabe, el más barato */
      const budget = Number(opts.budget_usd);
      if (budget > 0) { const within = models.filter((m) => { const p = imagePriceMax(m); return p != null && p <= budget; }); if (within.length) models = within; else { const cheapest = models.slice().sort((a, b) => (imagePriceMax(a) ?? 9e9) - (imagePriceMax(b) ?? 9e9))[0]; if (cheapest) models = [cheapest]; } }
      const cat = { models }; const best = MR.pickBest(cat, 'image', { refs: opts.i2i ? 1 : 0, transparent: !!opts.transparent, stream: opts.stream !== false }); if (best) return { model: best.id, reason: (budget > 0 ? `el mejor del catálogo que cabe en ${budget.toFixed(2)} $/imagen` : 'el mejor de imagen del catálogo') + (opts.i2i ? ' (acepta referencias)' : '') }; } catch {} }
  }
  const id = normId(providerId); const p = IMAGE_PROVIDERS_REG[id];
  if (!p) return { model: explicitModel || null, reason: '' };
  if (explicitModel && !isAutoModel(explicitModel)) return { model: String(explicitModel), reason: 'modelo elegido por ti' };
  const dyn = (modelsMap && Array.isArray(modelsMap[id]) && modelsMap[id].length) ? modelsMap[id] : (p.dynamic ? _lastDyn[id] : null);
  if (dyn && dyn.length && !dyn[0].fallback) {
    const best = pickBestImageModel(dyn, { i2i: !!opts.i2i, transparent: !!opts.transparent, stream: opts.stream }) || dyn[0].id;
    return { model: best, reason: 'el mejor de imagen de su catálogo' };
  }
  if (opts.i2i && p.i2iModel) return { model: p.i2iModel, reason: 'modelo por defecto (imagen a imagen)' };
  return { model: p.models[0] || null, reason: 'modelo por defecto del proveedor' };
}

/* ===================== 5 · El resolutor ===================== */
const REASONS = {
  body: 'elegido en esta petición', config: 'lo elegiste en Dragon Lab', studio: 'elegido en el Image Studio', routing: 'fijado en Nexus → Enrutado (imagen)', chat: 'tu proveedor del chat (Dragon Lab: «mi proveedor del chat»)',
  general: 'tu proveedor general del panel', router: 'proveedor principal ⭐ Bytgon API Router (tiene key)', keyed: 'tiene key (respaldo)',
  keyless: 'sin key — añádela para usarlo', free: 'gratis y sin key: último recurso',
  selected: 'es lo que tienes seleccionado en el chat',   /* v209 · lo seleccionado manda (lib/pv-caps.js) */
};
function _normList(arr) { return (Array.isArray(arr) ? arr : String(arr || '').split(/[,\s]+/)).map(normId).filter(id => IMAGE_PROVIDERS_REG[id]).filter((s, i, a) => a.indexOf(s) === i); }
/**
 * Planificador SÍNCRONO (los modelos vivos se pasan en `models` o se toman de la caché).
 * @returns {{candidates:Array, explicit:Object|null, strict:boolean, source:string, mode:string, skipped:Array}}
 */
export function planImageCandidates(opts = {}) {
  const purpose = String(opts.purpose || 'chat');
  const env = opts.env || process.env;
  const userKeys = opts.userKeys || {};
  const req = opts.requested || {};
  const modelsMap = opts.models || {};
  const routing = opts.routing || null;
  const cfg = opts.avatarCfg || null;
  const studio = opts.studioChoice || null;
  /* v209 · el proveedor de chat «hf» es «huggingface» en este registro: antes, con Hugging Face seleccionado, sus imágenes no salían por él */
  const general = normId(opts.generalProvider || '');
  const i2i = !!(opts.wantI2I || opts.i2i);   /* v209 · el chat pasa `i2i`: antes se ignoraba y con referencias no se elegía el modelo de edición del proveedor */
  const cands = []; const seen = new Set(); const skipped = [];
  const push = (id, explicitModel, reason, tier, keyless) => {
    id = normId(id); const p = IMAGE_PROVIDERS_REG[id];
    if (!p || seen.has(id)) return;
    if (purpose === 'avatar' && (p.avatar === false || !(p.caps || []).includes('generate'))) return;
    const k = resolveKey(id, userKeys, env);
    if (!k && !keyless && tier > 1) { skipped.push({ provider: id, reason: 'sin key' }); return; }
    seen.add(id);
    const mm = chooseModel(id, explicitModel, modelsMap, { i2i: i2i && p.i2i, transparent: !!opts.transparent, stream: opts.stream, budget_usd: opts.budget_usd });
    cands.push({ provider: id, label: p.label, icon: p.icon, model: mm.model, model_reason: mm.reason, key: k ? k.key : null, key_source: k ? k.source : null,
      ready: !!k, baseUrl: p.baseUrl ? p.baseUrl(env) : null, reason: (!k && tier > 1) ? REASONS.keyless : reason, tier, i2i: !!p.i2i, free: !!p.free, kind: p.kind || id,
      /* v209 · para la norma de gasto (lib/pv-caps.js): vía sin key, modelo gratuito declarado y proveedor de chat al que pertenece */
      ...(p.noKey ? { no_key: true } : {}), ...(p.freeModel && (!explicitModel || explicitModel === p.freeModel) ? { free_model: p.freeModel } : {}), ...(p.text ? { text_provider: p.text } : {}), ...(p.price ? { price_hint: p.price } : {}) });
    /* un proveedor cuya vía gratuita es un modelo concreto lo usa cuando nadie pidió otro */
    if (p.freeModel && !explicitModel && tier > 1 && opts.preferFree) cands[cands.length - 1].model = p.freeModel;
  };

  /* (1) elección explícita para este propósito */
  let ids = [], models = {}, source = 'default', strict = false, chatNote = null;
  if (purpose === 'avatar') {
    const painter = cfg && (cfg.painter_mode || (cfg.image_provider === 'chat' ? 'chat' : null));
    if (req.provider_chain && _normList(req.provider_chain).length) { ids = _normList(req.provider_chain); source = 'body'; }
    else if (req.provider && IMAGE_PROVIDERS_REG[normId(req.provider)]) { ids = [normId(req.provider)]; source = 'body'; }
    /* v189 · «mi proveedor del chat»: el general del panel pinta primero si genera imágenes y tiene key; si no, se explica y sigue la política */
    else if (painter === 'chat') { source = 'chat'; if (general && IMAGE_PROVIDERS_REG[general] && general !== 'pollinations') { const k = resolveKey(general, userKeys, env); if (k) ids = [general]; else chatNote = { provider: general, label: IMAGE_PROVIDERS_REG[general].label, reason: 'sin key en el panel' }; } else chatNote = { provider: general || null, label: general && IMAGE_PROVIDERS_REG[general] ? IMAGE_PROVIDERS_REG[general].label : (general || null), reason: general ? 'ese proveedor no genera imágenes' : 'no hay proveedor de chat seleccionado' }; }
    else if (painter === 'auto') { /* Bytgon elige: política general */ }
    else if (cfg && cfg.provider_chain && _normList(cfg.provider_chain).length) { ids = _normList(cfg.provider_chain); source = 'config'; }
    else if (cfg && cfg.image_provider && cfg.image_provider !== 'auto' && IMAGE_PROVIDERS_REG[normId(cfg.image_provider)]) { ids = [normId(cfg.image_provider)]; source = 'config'; }
    const cfgModels = (cfg && cfg.image_models && typeof cfg.image_models === 'object') ? cfg.image_models : {};
    for (const id of ids) if (cfgModels[id]) models[id] = String(cfgModels[id]);
    if (ids[0] && cfg && cfg.image_model && !models[ids[0]] && source !== 'chat') models[ids[0]] = String(cfg.image_model);
    if (req.model && ids[0]) models[ids[0]] = String(req.model);
    strict = !!(req.strict || (source === 'config' && cfg && cfg.strict_provider));
  } else if (purpose === 'studio') {
    if (studio && studio.provider && IMAGE_PROVIDERS_REG[normId(studio.provider)]) { ids = [normId(studio.provider)]; source = 'studio'; if (studio.model) models[ids[0]] = String(studio.model); strict = !!studio.strict; }
  } else {
    if (req.provider && IMAGE_PROVIDERS_REG[normId(req.provider)]) { ids = [normId(req.provider)]; source = 'body'; if (req.model) models[ids[0]] = String(req.model); strict = !!req.strict; }
  }
  const route = routing && routing.agents && routing.agents.image;
  /* v209 · «lo seleccionado manda»: el proveedor elegido en el chat, si es una suscripción que crea imágenes, va antes que la ruta fija
     (la ruta queda de siguiente). Lo decide lib/pv-caps.js; aquí solo llega { provider, model }. */
  const sf = purpose !== 'avatar' && opts.selectedFirst && IMAGE_PROVIDERS_REG[normId(opts.selectedFirst.provider)] ? opts.selectedFirst : null;
  if (!ids.length && sf) { ids = [normId(sf.provider)]; source = 'selected'; if (sf.model && !isAutoModel(sf.model)) models[ids[0]] = String(sf.model); }
  const routeOk = route && route.mode === 'fixed' && IMAGE_PROVIDERS_REG[normId(route.provider)];
  if (!ids.length && routeOk) {
    ids = [normId(route.provider)]; source = 'routing';
    const reqModel = purpose !== 'avatar' ? (req.model || (studio && studio.model) || '') : '';
    if (reqModel && !isAutoModel(reqModel)) models[ids[0]] = String(reqModel);
    else if (route.model && !isAutoModel(route.model)) models[ids[0]] = String(route.model);
  }
  for (const id of ids) push(id, models[id] || null, REASONS[source] || REASONS.body, 1, true);
  if (source === 'selected' && routeOk) push(route.provider, route.model && !isAutoModel(route.model) ? String(route.model) : null, REASONS.routing, 1, true);
  const explicit = cands[0] ? { provider: cands[0].provider, model: cands[0].model, source } : null;

  if (!strict) {
    /* (2) proveedor general del panel si pinta · el router SIEMPRE que tenga key */
    if (general && IMAGE_PROVIDERS_REG[general] && general !== 'pollinations') push(general, null, REASONS.general, 2, false);
    push('bytgon_router', null, REASONS.router, 2, false);
    /* (3) otros de pago con key */
    for (const id of IMAGE_PAID_ORDER) push(id, null, REASONS.keyed, 3, false);
    if (opts.includeKeyless) for (const id of [...IMAGE_PAID_ORDER, 'bytgon_router']) push(id, null, REASONS.keyless, 3, true);
    /* (4) las vías sin key, SIEMPRE las últimas (v209: Pollinations y, detrás, AI Horde) */
    for (const id of IMAGE_FREE_ORDER) push(id, null, REASONS.free, 4, true);
  }
  return { candidates: cands, explicit, strict, source, mode: source === 'default' || source === 'chat' ? 'auto' : 'manual', skipped, purpose, ...(chatNote ? { chat_note: chatNote } : {}) };
}
/** Igual que planImageCandidates pero pide antes los catálogos vivos (router) → modelos reales. */
export async function resolveImageCandidates(opts = {}) {
  const env = opts.env || process.env;
  const models = { ...(opts.models || {}) };
  for (const id of IMAGE_PROVIDER_IDS) {
    const p = IMAGE_PROVIDERS_REG[id];
    if (!p.dynamic || models[id]) continue;
    const k = resolveKey(id, opts.userKeys || {}, env);
    try { models[id] = await listImageModels(id, { key: k ? k.key : null, env, fetchModels: opts.fetchModels }); } catch {}
  }
  /* v209 · «lo seleccionado manda» y la norma de gasto (lib/pv-caps.js). Con `gate:false` o en el avatar no se aplica.
     El plan devuelve además: gate (la decisión), all (la lista sin filtrar, para ofrecer opciones) y ask (hay que preguntar antes). */
  let g = null, PVC = null;
  if (opts.gate !== false && String(opts.purpose || 'chat') !== 'avatar') {
    try {
      PVC = (await import('./pv-caps.js')).default;
      if (!opts.routing) { try { const AP = await import('../api/admin-providers.js'); const rt = await AP.readRoutingFromRepo({ maxAgeMs: 3000 }); if (rt) opts = { ...opts, routing: rt }; } catch {} }   /* herramienta suelta: sin enrutado en mano se lee el guardado */
      const asked = (opts.requested && (opts.requested.provider || (Array.isArray(opts.requested.provider_chain) && opts.requested.provider_chain.length ? 'chain' : ''))) || (opts.studioChoice && opts.studioChoice.provider) || '';
      g = PVC.gate((opts.wantI2I || opts.i2i) ? 'image_edit' : 'image', { selected: opts.generalProvider || '', requested: asked, fixedRoute: opts.routing && opts.routing.agents && opts.routing.agents.image });
      if (g.mode === 'selected') opts = { ...opts, selectedFirst: { provider: g.first.engine, model: g.first.model } };
      if (g.policy === 'free') opts = { ...opts, preferFree: true };
      if (g.off) opts = { ...opts, generalProvider: '' };   /* el dueño apagó «imágenes por este proveedor» */
    } catch { g = null; }
  }
  const plan = planImageCandidates({ ...opts, models });
  if (g && PVC) { try {
    const edit = !!(opts.wantI2I || opts.i2i); const edits = (c) => !edit || c.i2i || c.kind === 'openai_compat';
    const a = PVC.applyGate(plan.candidates, g);
    plan.all = plan.candidates.filter(edits);   /* para ofrecer opciones: una vía que no acepta referencias no «edita» */
    plan.candidates = (g.mode !== 'explicit' && g.policy !== 'any') ? a.candidates.filter((c) => c.tier <= 1 || edits(c)) : a.candidates;
    plan.ask = a.ask || (g.policy === 'ask' && g.mode !== 'explicit' && !plan.candidates.some((c) => c.ready)); plan.gate = g;
  } catch {} }
  return plan;
}
/** Candidatos sin secretos (para respuestas HTTP / el agente). */
export function publicCandidates(cands) {
  return (cands || []).map(c => ({ provider: c.provider, label: c.label, model: c.model, reason: c.reason, model_reason: c.model_reason, ready: !!c.ready, key_source: c.key_source, tier: c.tier, i2i: !!c.i2i, free: !!c.free }));
}
/** «Se usará: proveedor · modelo (motivo) → respaldo: …» */
export function describePlan(plan, { verb = 'Se usará' } = {}) {
  const cands = (plan && plan.candidates) || [];
  if (plan && plan.ask) { const sel = plan.gate && plan.gate.selected; return `Con ${(sel && sel.label) || 'lo que tienes seleccionado'} no se pueden crear imágenes y tu norma es preguntar antes de usar otro proveedor: elige uno (o fija «Imágenes» en Proveedores → Enrutado).`; }
  const first = cands.find(c => c.ready) || cands[0];
  if (!first) return 'Sin proveedor de imagen: añade una key (⭐ Bytgon API Router, recomendado) o elige Pollinations.';
  const rest = cands.filter(c => c !== first && c.ready).slice(0, 3).map(c => c.label || c.provider);
  return `${verb}: ${first.label || first.provider} · ${first.model || 'auto'} (${first.reason}${first.model_reason ? ' · ' + first.model_reason : ''})` + (rest.length ? ` → respaldo: ${rest.join(' → ')}` : '');
}

/* ===================== 6 · Adaptadores ===================== */
export function dataUrlOf(b64, mime = 'image/png') { return 'data:' + mime + ';base64,' + b64; }
export function splitDataUrl(url) {
  const s = String(url || ''); const i = s.indexOf(','); const meta = s.slice(0, i);
  const semi = meta.indexOf(';');
  return { mime: (semi > 5 ? meta.slice(5, semi) : meta.slice(5)) || 'image/png', base64: s.slice(i + 1).replace(/\s+/g, '') };
}
async function fetchAsB64(url, signal, headers) {
  const r = await fetch(url, { ...(signal ? { signal } : {}), ...(headers ? { headers } : {}) });
  if (!r.ok) throw new Error('descarga ' + r.status);
  const mime = (r.headers.get('content-type') || 'image/png').split(';')[0];
  return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mime };
}
function withTimeout(ms) { const c = new AbortController(); const t = setTimeout(() => { try { c.abort(); } catch {} }, ms); return { signal: c.signal, done: () => clearTimeout(t) }; }
function clamp(n, a, b) { n = Number(n); if (!Number.isFinite(n)) n = a; return Math.min(b, Math.max(a, n)); }
export function aspectOf(w, h) {
  const ratios = [['1:1', 1], ['16:9', 16 / 9], ['9:16', 9 / 16], ['4:3', 4 / 3], ['3:4', 3 / 4], ['3:2', 3 / 2], ['2:3', 2 / 3], ['21:9', 21 / 9], ['9:21', 9 / 21], ['5:4', 5 / 4], ['4:5', 4 / 5]];
  const r = (Number(w) || 1) / (Number(h) || 1); let best = ratios[0];
  for (const c of ratios) if (Math.abs(c[1] - r) < Math.abs(best[1] - r)) best = c;
  return best[0];
}
function snap(n, step = 64) { return Math.max(step, Math.round(n / step) * step); }
/** Tamaño válido para la familia OpenAI (gpt-image / dall-e); el resto, ancho x alto tal cual. */
export function sizeFor(model, width, height) {
  const w = Number(width) || 1024, h = Number(height) || 1024; const m = String(model || '').toLowerCase();
  const wide = w >= h * 1.4, tall = h >= w * 1.4;
  if (/dall-?e-?2/.test(m)) return '1024x1024';
  if (/dall-?e/.test(m)) return wide ? '1792x1024' : tall ? '1024x1792' : '1024x1024';
  if (/gpt-image/.test(m)) return wide ? '1536x1024' : tall ? '1024x1536' : '1024x1024';
  return `${w}x${h}`;
}
async function parseOneImage(d, mdl, signal, hdrs) {
  const H = hdrs || null;
  let out = null;
  if (d && d.b64_json) out = { base64: String(d.b64_json).replace(/\s+/g, ''), mime: d.media_type || d.mime_type || 'image/png', model: mdl };
  else if (d && typeof d.b64 === 'string') out = { base64: d.b64, mime: 'image/png', model: mdl };
  else if (d && typeof d.image === 'string' && !/^https?:/i.test(d.image)) out = { base64: d.image.startsWith('data:') ? splitDataUrl(d.image).base64 : d.image, mime: 'image/png', model: mdl };
  else if (d && d.url) out = { ...(await fetchAsB64(d.url, signal, H)), model: mdl };
  if (!out) throw new Error('sin imagen en la respuesta');
  if (d && d.media_id) out.media_id = d.media_id; if (d && d.url && /\/v1\/media\//.test(String(d.url))) out.url = d.url; if (d && d.revised_prompt) out.revised_prompt = d.revised_prompt;
  return out;
}
/* v185 — devuelve la PRIMERA imagen (compatibilidad) + `images[]` con todas (n>1) + lo que el router añade (bytgon.*) */
async function parseImagesResponse(data, mdl, signal, hdrs) {
  const arr = data && Array.isArray(data.data) ? data.data : (data && data.data ? [data.data] : []);
  if (!arr.length) throw new Error((data && data.error && (data.error.message || data.error)) || 'sin imagen en la respuesta');
  const images = []; for (const d of arr) { try { images.push(await parseOneImage(d, mdl, signal, hdrs)); } catch (e) { if (!images.length && arr.length === 1) throw e; } }
  if (!images.length) throw new Error('sin imagen en la respuesta');
  const b = data && data.bytgon && typeof data.bytgon === 'object' ? data.bytgon : null;
  const first = { ...images[0], images, count: images.length };
  if (b) { if (b.model) first.model = b.model; if (b.model_requested) first.model_requested = b.model_requested; if (b.note) first.router_note = b.note; if (Array.isArray(b.ignored_options) && b.ignored_options.length) first.ignored_options = b.ignored_options; if (b.ignored_note) first.ignored_note = b.ignored_note; if (b.request_id) first.request_id = b.request_id; if (Array.isArray(b.media)) first.media = b.media; if (typeof b.cost === 'number' && isFinite(b.cost)) first.cost_usd = b.cost; }   /* v189 · bytgon.cost */
  return first;
}
/* OpenAI Images y cualquier pasarela OpenAI-compatible (api.bytgon.com …). compat=true relaja la validación del modelo
   y reintenta sin response_format si la pasarela no lo admite; con imágenes de referencia prueba /images/edits primero.
   v185 — opciones por modelo (quality, aspect_ratio/size, resolution, background, output_format, seed, n, stream) tomadas del
   catálogo vivo (lib/media-router.js): valores no admitidos → el más parecido; VARIAS referencias (hasta 16) como
   `input_references` (pasarelas) o `image[]` multipart (OpenAI); streaming con parciales (onPartial) cuando el modelo lo tiene. */
function sseLines(buf) { const out = []; let i; while ((i = buf.indexOf('\n\n')) !== -1) { out.push(buf.slice(0, i)); buf = buf.slice(i + 2); } return [out, buf]; }
async function readImageStream(res, { onPartial, mdl, signal }) {
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '', completed = null, media = null, errMsg = '', partials = 0; const images = [];
  while (true) {
    const { done, value } = await reader.read(); if (done) break;
    buf += dec.decode(value, { stream: true });
    let evs; [evs, buf] = sseLines(buf);
    for (const raw of evs) {
      const data = raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('');
      if (!data || data === '[DONE]') continue;
      let j; try { j = JSON.parse(data); } catch { continue; }
      if (j.type === 'image_generation.partial_image' && j.b64_json) { partials++; if (onPartial) { try { onPartial({ index: j.partial_image_index ?? partials, data_url: 'data:' + (j.media_type || 'image/png') + ';base64,' + String(j.b64_json).replace(/\s+/g, ''), b64: j.b64_json }); } catch {} } }
      else if (j.type === 'image_generation.completed' && j.b64_json) { const img = { base64: String(j.b64_json).replace(/\s+/g, ''), mime: j.media_type || j.output_format && ('image/' + j.output_format) || 'image/png', model: mdl, media_id: j.media_id, url: j.url, usage: j.usage }; images.push(img); completed = img; }
      else if (j.type === 'bytgon.media') media = j;
      else if (j.type === 'error' || j.error) errMsg = (j.error && (j.error.message || j.error)) || j.message || 'error en el streaming';
    }
  }
  if (!completed) throw new Error(errMsg || 'el streaming terminó sin imagen');
  const first = { ...images[0], images, count: images.length, partials };
  if (media) { if (media.model) first.model = media.model; if (media.model_requested) first.model_requested = media.model_requested; if (Array.isArray(media.media)) first.media = media.media; if (media.request_id) first.request_id = media.request_id; }
  return first;
}
async function openaiImages({ baseUrl, headers, key, model, prompt, width, height, n, refBase64, refs, transparent, want, catalogModel, onPartial, timeoutMs = 180000, compat = false, defaultModel = 'gpt-image-1' }) {
  const base = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const mdl = compat ? (model || defaultModel) : (model && /gpt-image|dall-e|gpt-5/i.test(model) ? model : defaultModel);
  const H = { Authorization: 'Bearer ' + key, ...(headers || {}) };
  const allRefs = []; for (const r of (Array.isArray(refs) ? refs : [])) if (r) allRefs.push(String(r)); if (refBase64 && !allRefs.length) allRefs.push(dataUrlOf(refBase64, 'image/png'));
  const w = { ...(want || {}) }; if (transparent) w.transparent = true; if (n && !w.n) w.n = n; if (!w.size && !w.aspect_ratio && !w.resolution && width && height) { w.width = width; w.height = height; }
  /* opciones reales del modelo (catálogo) → cuerpo normalizado; sin catálogo: lo mínimo compatible */
  let MR = null; try { MR = (await import('./media-router.js')).default; } catch {}
  let cm = catalogModel || null; let coerced = { body: {}, notes: [], ignored: [] };
  if (MR && !cm && compat) { try { const cat = await MR.loadCatalog({ provider: 'bytgon_router', key, baseUrl: base, maxAgeMs: 300000 }); cm = MR.findModel(cat, mdl); } catch {} }
  if (MR && !cm && !compat) { const o = MR.OPENAI_IMAGE_OPTIONS[/dall-e-3/i.test(mdl) ? 'dall-e-3' : /dall-e-2/i.test(mdl) ? 'dall-e-2' : 'gpt-image']; cm = { id: mdl, type: 'image', options: o }; }
  if (MR) { try { coerced = MR.coerceImage(cm || { id: mdl, options: null }, { ...w, refs: allRefs }); } catch (e) { if (e.code === 'no_refs') throw e; coerced = { body: {}, notes: [String(e.message)], ignored: [] }; } }
  const body = { model: mdl, prompt, ...coerced.body };
  delete body.input_references;
  const t = withTimeout(timeoutMs);
  try {
    let r, data;
    /* OpenAI directo: tamaño «WxH» a partir de aspecto (la API no entiende aspect_ratio) */
    if (!compat) {
      const ar = body.aspect_ratio; delete body.aspect_ratio; delete body.resolution; delete body.stream;
      if (!body.size) body.size = /dall-e-2/i.test(mdl) ? '1024x1024' : (ar === '3:2' || ar === '16:9' || ar === '4:3' || ar === '21:9') ? (/dall-e/i.test(mdl) ? '1792x1024' : '1536x1024') : (ar === '2:3' || ar === '9:16' || ar === '3:4' || ar === '9:21') ? (/dall-e/i.test(mdl) ? '1024x1792' : '1024x1536') : (w.width && w.height ? sizeFor(mdl, w.width, w.height) : '1024x1024');
      if (allRefs.length && /gpt-image|gpt-5/i.test(mdl)) {   // edición multipart: TODAS las referencias (hasta 16)
        const form = new FormData();
        for (const [k, v] of Object.entries(body)) if (v != null && k !== 'model' && k !== 'prompt') form.set(k, String(v));
        form.set('model', mdl); form.set('prompt', prompt);
        allRefs.slice(0, 16).forEach((u, idx) => { const d = splitDataUrl(u); if (d) form.append('image[]', new Blob([Buffer.from(d.base64, 'base64')], { type: d.mime || 'image/png' }), 'ref' + idx + '.' + ((d.mime || 'image/png').split('/')[1] || 'png')); });
        r = await fetch(base + '/images/edits', { method: 'POST', headers: H, body: form, signal: t.signal });
        data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((data && data.error && data.error.message) || ('openai ' + r.status));
        const out = await parseImagesResponse(data, mdl, t.signal); out.notes = coerced.notes; out.ignored_options = coerced.ignored; out.options_used = body; return out;
      }
      if (/gpt-image|gpt-5/i.test(mdl)) { if (w.stream !== false && onPartial) { body.stream = true; body.partial_images = 2; } }
      else body.response_format = 'b64_json';
    } else {
      if (allRefs.length) body.input_references = allRefs.slice(0, 16);
      if (body.stream && !onPartial) delete body.stream;   // sin oyente de parciales, mejor la respuesta de una pieza
    }
    const call = async () => { const rr = await fetch(base + '/images/generations', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json', Accept: body.stream ? 'text/event-stream' : 'application/json' }, body: JSON.stringify(body), signal: t.signal }); return rr; };
    r = await call();
    if (r.ok && /text\/event-stream/i.test(r.headers.get('content-type') || '') && body.stream) {
      const out = await readImageStream(r, { onPartial, mdl, signal: t.signal }); out.notes = coerced.notes; out.ignored_options = (out.ignored_options || []).concat(coerced.ignored); out.options_used = body; out.cost_usd = Number(r.headers.get('x-bytgon-cost')) || undefined; return out;
    }
    data = await r.json().catch(() => ({}));
    if (!r.ok && body.stream) { delete body.stream; r = await call(); data = await r.json().catch(() => ({})); }
    if (!r.ok && body.response_format && /response_format/i.test(String((data && data.error && data.error.message) || data && data.message || ''))) { delete body.response_format; r = await call(); data = await r.json().catch(() => ({})); }
    if (!r.ok && compat && (r.status === 400) && body.input_references && /referenc|image-edit/i.test(String((data && data.error && data.error.message) || ''))) { const e = new Error((data && data.error && data.error.message) || 'referencias no admitidas'); e.code = 'no_refs'; throw e; }
    if (!r.ok) throw new Error((data && data.error && data.error.message) || (data && data.message) || ('openai ' + r.status));
    const out = await parseImagesResponse(data, mdl, t.signal, compat ? H : null); out.notes = coerced.notes; out.ignored_options = (out.ignored_options || []).concat(coerced.ignored); out.options_used = body; { const hc = r.headers.get('x-bytgon-cost'); if (hc !== null && isFinite(Number(hc))) out.cost_usd = Number(hc); } return out;   /* v189 · cabecera x-bytgon-cost manda; si no, bytgon.cost del cuerpo */
  } finally { t.done(); }
}
async function replicateRun(slug, input, key, timeoutMs) {
  const t = withTimeout(timeoutMs);
  try {
    const r = await fetch(`https://api.replicate.com/v1/models/${slug}/predictions`, { method: 'POST', signal: t.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: 'wait=60' }, body: JSON.stringify({ input }) });
    let data = await r.json().catch(() => ({}));
    if (!r.ok && r.status !== 201) throw new Error((data && (data.detail || data.title)) || `replicate ${r.status}`);
    for (let i = 0; i < 45 && data.status && !['succeeded', 'failed', 'canceled'].includes(data.status); i++) {
      await new Promise(s => setTimeout(s, 1500));
      const pr = await fetch(`https://api.replicate.com/v1/predictions/${data.id}`, { headers: { Authorization: 'Bearer ' + key }, signal: t.signal });
      data = await pr.json().catch(() => data);
    }
    if (data.status !== 'succeeded') throw new Error('replicate: ' + (data.error || data.status || 'sin resultado'));
    let out = data.output; if (Array.isArray(out)) out = out[0];
    if (typeof out === 'string' && out.startsWith('http')) return fetchAsB64(out, t.signal);
    if (typeof out === 'string' && out.startsWith('data:')) return splitDataUrl(out);
    throw new Error('replicate: salida no reconocida');
  } finally { t.done(); }
}
export const IMAGE_ADAPTERS = {
  openai_compat: (o) => openaiImages({ ...o, compat: true, defaultModel: (o.defaultModel || 'gpt-image-2.5') }),
  openai: (o) => openaiImages({ ...o, baseUrl: 'https://api.openai.com/v1', headers: null, compat: false, defaultModel: 'gpt-image-1' }),
  async pollinations({ prompt, model, width = 1024, height = 1024, seed, enhance = true, timeoutMs = 90000 }) {
    const m = model && /^(flux|turbo|gptimage)$/i.test(model) ? model.toLowerCase() : 'flux';
    const t = withTimeout(timeoutMs);
    try {
      const u = 'https://image.pollinations.ai/prompt/' + encodeURIComponent(prompt) + '?width=' + (Number(width) || 1024) + '&height=' + (Number(height) || 1024) + '&nologo=true' + (enhance ? '&enhance=true' : '') + '&model=' + m + (seed != null && seed !== '' ? '&seed=' + encodeURIComponent(seed) : '');
      const r = await fetch(u, { signal: t.signal });
      if (!r.ok) throw new Error('pollinations ' + r.status);
      const ct = (r.headers.get('content-type') || 'image/jpeg').split(';')[0];
      return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mime: ct, model: m };
    } finally { t.done(); }
  },
  async gemini({ prompt, refBase64, refs, model, key, want, timeoutMs = 80000 }) {
    const mdl = model && /image/i.test(model) ? model : 'gemini-2.5-flash-image';
    const parts = [{ text: prompt }];
    const allRefs = (Array.isArray(refs) && refs.length ? refs : (refBase64 ? [dataUrlOf(refBase64, 'image/png')] : [])).slice(0, /pro-image/i.test(mdl) ? 14 : 3);
    for (const u of allRefs) { const d = splitDataUrl(u); if (d) parts.push({ inlineData: { mimeType: d.mime || 'image/png', data: d.base64 } }); }
    /* v185 — opciones nativas: formato (todos) y tamaño 1K/2K/4K (pro) */
    const imageConfig = {}; const w = want || {};
    try { const o = /pro-image/i.test(mdl) ? MR.GEMINI_IMAGE_OPTIONS.pro : MR.GEMINI_IMAGE_OPTIONS.flash; const c = MR.coerceImage({ id: mdl, options: o }, { ...w, refs: [] }); if (c.body.aspect_ratio && c.body.aspect_ratio !== 'auto') imageConfig.aspectRatio = c.body.aspect_ratio; if (c.body.resolution) imageConfig.imageSize = c.body.resolution; } catch {}
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: t.signal,
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'], ...(Object.keys(imageConfig).length ? { imageConfig } : {}) } }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && data.error && data.error.message) || `gemini ${r.status}`);
      const ip = (((data.candidates || [])[0] || {}).content || {}).parts; const hit = (ip || []).find(p => p.inlineData && p.inlineData.data);
      if (!hit) throw new Error('gemini: sin imagen en la respuesta');
      return { base64: hit.inlineData.data, mime: hit.inlineData.mimeType || 'image/png', model: mdl };
    } finally { t.done(); }
  },
  async openrouter({ prompt, refBase64, model, key, timeoutMs = 80000 }) {
    const mdl = model && model.includes('/') ? model : 'google/gemini-2.5-flash-image-preview';
    const content = refBase64 ? [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: dataUrlOf(refBase64) } }] : prompt;
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', signal: t.signal,
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'HTTP-Referer': 'https://bytgon.com', 'X-Title': 'Bytgon' },
        body: JSON.stringify({ model: mdl, messages: [{ role: 'user', content }], modalities: ['image', 'text'] }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && data.error && data.error.message) || `openrouter ${r.status}`);
      const url = (((((data.choices || [])[0] || {}).message || {}).images || [])[0] || {}).image_url; const u = url && url.url;
      if (!u || !u.startsWith('data:')) throw new Error('openrouter: sin imagen en la respuesta');
      return { ...splitDataUrl(u), model: mdl };
    } finally { t.done(); }
  },
  async replicate({ prompt, refBase64, model, key, width = 1024, height = 1024, negative, seed, timeoutMs = 90000 }) {
    const wantsI2I = !!refBase64;
    const slug = model && model.includes('/') ? model : (wantsI2I ? 'black-forest-labs/flux-kontext-pro' : 'black-forest-labs/flux-schnell');
    const input = { prompt };
    if (/flux/.test(slug)) { input.aspect_ratio = aspectOf(width, height); input.output_format = 'png'; } else { input.width = width; input.height = height; }
    if (wantsI2I && /kontext/i.test(slug)) input.input_image = dataUrlOf(refBase64);
    if (negative) input.negative_prompt = negative;
    if (seed != null && seed !== '') input.seed = Number(seed);
    return { ...(await replicateRun(slug, input, key, timeoutMs)), model: slug };
  },
  async fal({ prompt, refBase64, model, key, width = 1024, height = 1024, negative, seed, timeoutMs = 90000 }) {
    const wantsI2I = !!refBase64;
    const slug = model && model.includes('/') ? model : (wantsI2I ? 'fal-ai/flux-pro/kontext' : 'fal-ai/flux/schnell');
    const body = { prompt, num_images: 1, enable_safety_checker: true, output_format: 'png' };
    if (wantsI2I && /kontext/i.test(slug)) body.image_url = dataUrlOf(refBase64); else body.image_size = { width, height };
    if (negative) body.negative_prompt = negative;
    if (seed != null && seed !== '') body.seed = Number(seed);
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch(`https://fal.run/${slug}`, { method: 'POST', signal: t.signal, headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && ((data.detail && data.detail[0] && data.detail[0].msg) || data.detail || data.message)) || `fal ${r.status}`);
      const u = (data.images && data.images[0] && data.images[0].url) || (data.image && data.image.url);
      if (!u) throw new Error('fal: sin imagen');
      return { ...(u.startsWith('data:') ? splitDataUrl(u) : await fetchAsB64(u, t.signal)), model: slug };
    } finally { t.done(); }
  },
  async huggingface({ prompt, model, key, width = 1024, height = 1024, negative, timeoutMs = 90000 }) {
    const mdl = model && model.includes('/') ? model : 'black-forest-labs/FLUX.1-schnell';
    const payload = JSON.stringify({ inputs: prompt, parameters: { width, height, ...(negative ? { negative_prompt: negative } : {}) } });
    const H = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'x-wait-for-model': 'true' };
    const t = withTimeout(timeoutMs);
    try {
      let r = await fetch(`https://router.huggingface.co/hf-inference/models/${mdl}`, { method: 'POST', signal: t.signal, headers: H, body: payload });
      if (r.status === 404 || r.status === 410) r = await fetch(`https://api-inference.huggingface.co/models/${mdl}`, { method: 'POST', signal: t.signal, headers: H, body: payload });
      const ct = r.headers.get('content-type') || '';
      if (r.ok && ct.startsWith('image/')) return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mime: ct.split(';')[0], model: mdl };
      throw new Error(`hf ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
    } finally { t.done(); }
  },
  async together({ prompt, model, key, width = 1024, height = 1024, negative, seed, timeoutMs = 90000 }) {
    const mdl = model && model.includes('/') ? model : 'black-forest-labs/FLUX.1-schnell-Free';
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch('https://api.together.xyz/v1/images/generations', { method: 'POST', signal: t.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: mdl, prompt, width: Math.min(width, 1792), height: Math.min(height, 1792), n: 1, response_format: 'b64_json', ...(negative ? { negative_prompt: negative } : {}), ...(seed != null && seed !== '' ? { seed: Number(seed) } : {}) }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && data.error && data.error.message) || `together ${r.status}`);
      return await parseImagesResponse(data, mdl, t.signal);
    } finally { t.done(); }
  },
  async stability({ prompt, model, key, width = 1024, height = 1024, negative, seed, timeoutMs = 90000 }) {
    const engine = model && /^(core|ultra|sd3)/.test(model) ? (model.startsWith('sd3') ? 'sd3' : model) : 'core';
    const form = new FormData();
    form.set('prompt', prompt); form.set('output_format', 'png'); form.set('aspect_ratio', aspectOf(width, height));
    if (negative) form.set('negative_prompt', negative);
    if (seed != null && seed !== '') form.set('seed', String(seed));
    if (engine === 'sd3' && model !== 'sd3') form.set('model', model);
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch(`https://api.stability.ai/v2beta/stable-image/generate/${engine}`, { method: 'POST', signal: t.signal, headers: { Authorization: 'Bearer ' + key, Accept: 'image/*' }, body: form });
      if (!r.ok) throw new Error(`stability ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
      return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mime: 'image/png', model: model || 'core' };
    } finally { t.done(); }
  },
  async recraft({ prompt, model, key, width = 1024, height = 1024, timeoutMs = 90000 }) {
    const style = model === 'recraftv3_svg' ? 'vector_illustration' : undefined;
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch('https://external.api.recraft.ai/v1/images/generations', { method: 'POST', signal: t.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, model: 'recraftv3', size: `${snap(width)}x${snap(height)}`, ...(style ? { style } : {}) }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && (data.message || (data.error && data.error.message))) || `recraft ${r.status}`);
      const u = data.data && data.data[0] && data.data[0].url;
      if (!u) throw new Error('recraft: sin imagen');
      return { ...(await fetchAsB64(u, t.signal)), model: model || 'recraftv3' };
    } finally { t.done(); }
  },
  async bfl({ prompt, model, key, width = 1024, height = 1024, seed, refBase64, timeoutMs = 120000 }) {
    const mdl = model && /flux/.test(model) ? model : (refBase64 ? 'flux-kontext-pro' : 'flux-pro-1.1');
    const t = withTimeout(timeoutMs);
    try {
      const body = /kontext/.test(mdl) && refBase64 ? { prompt, input_image: refBase64 } : { prompt, width: snap(width, 32), height: snap(height, 32), ...(seed != null && seed !== '' ? { seed: Number(seed) } : {}) };
      const r = await fetch(`https://api.bfl.ai/v1/${mdl}`, { method: 'POST', signal: t.signal, headers: { 'x-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((data && data.detail) || `bfl ${r.status}`);
      const pollUrl = data.polling_url || `https://api.bfl.ai/v1/get_result?id=${data.id}`;
      for (let i = 0; i < 60; i++) {
        await new Promise(s => setTimeout(s, 1500));
        const pr = await fetch(pollUrl, { headers: { 'x-key': key }, signal: t.signal });
        const pd = await pr.json().catch(() => ({}));
        if (pd.status === 'Ready' && pd.result && pd.result.sample) return { ...(await fetchAsB64(pd.result.sample, t.signal)), model: mdl };
        if (['Error', 'Failed', 'Content Moderated', 'Request Moderated'].includes(pd.status)) throw new Error('bfl: ' + pd.status);
      }
      throw new Error('bfl: timeout esperando el resultado');
    } finally { t.done(); }
  },
  async cloudflare({ prompt, model, key, width = 1024, height = 1024, account, env = process.env, timeoutMs = 90000 }) {
    const acct = account || env.CF_ACCOUNT_ID || env.CLOUDFLARE_ACCOUNT_ID;
    if (!acct) throw new Error('cloudflare: falta CF_ACCOUNT_ID');
    const mdl = model && model.startsWith('@') ? model : '@cf/black-forest-labs/flux-1-schnell';
    const t = withTimeout(timeoutMs);
    try {
      const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acct}/ai/run/${mdl}`, { method: 'POST', signal: t.signal, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, width, height }) });
      const ct = r.headers.get('content-type') || '';
      if (r.ok && ct.startsWith('image/')) return { base64: Buffer.from(await r.arrayBuffer()).toString('base64'), mime: ct.split(';')[0], model: mdl };
      const data = await r.json().catch(() => ({}));
      if (data && data.result && data.result.image) return { base64: data.result.image, mime: String(data.result.image).startsWith('/9j/') ? 'image/jpeg' : 'image/png', model: mdl };   /* v209 · FLUX schnell devuelve JPEG */
      throw new Error((data && data.errors && data.errors[0] && data.errors[0].message) || `cloudflare ${r.status}`);
    } finally { t.done(); }
  },
  /* v209 · vías nuevas (lib/pv-media.js). Van al final: su «pollinations» sustituye al de arriba, que hablaba con una API que ya no existe así */
  ...PM.IMAGE_ADAPTERS,
};

/** Genera UNA imagen con UN proveedor. Devuelve { ok, provider, model, base64, mime, data_url }. Lanza si falla. */
export async function generateImage(opts = {}) {
  const id = normId(opts.provider);
  let p = IMAGE_PROVIDERS_REG[id];
  const env = opts.env || process.env;
  if (!p && opts.baseUrl && /^https?:\/\//i.test(opts.baseUrl)) p = { label: opts.provider || 'custom', kind: 'openai_compat', models: [] };
  if (!p) throw new Error('Proveedor de imagen desconocido: ' + opts.provider);
  let key = opts.key;
  if (!key) { const k = resolveKey(id, opts.userKeys || {}, env); key = k ? k.key : null; }
  if (!key) throw new Error(p.label + ': sin key');
  if (key === 'free') key = null;
  const adapter = p.kind === 'openai_compat' ? IMAGE_ADAPTERS.openai_compat : IMAGE_ADAPTERS[id];
  if (!adapter) throw new Error('Sin adaptador para ' + id);
  const model = (opts.model && !isAutoModel(opts.model)) ? String(opts.model) : (IMAGE_PROVIDERS_REG[id] ? chooseModel(id, null, opts.models || {}, { i2i: !!(opts.refBase64 || (Array.isArray(opts.refs) && opts.refs.length)), transparent: !!(opts.want && opts.want.transparent), stream: !(opts.want && opts.want.stream === false) }).model : null);
  const account = opts.account || (opts.userKeys && (opts.userKeys.cloudflare_account || opts.userKeys.CLOUDFLARE_ACCOUNT_ID || opts.userKeys.cf_account)) || null;
  const refs = Array.isArray(opts.refs) ? opts.refs.filter(Boolean) : [];
  const refB64 = opts.refBase64 || (refs.length ? (splitDataUrl(refs[0]) || {}).base64 || null : null);
  const out = await adapter({ ...opts, key, model, env, account, baseUrl: opts.baseUrl || (p.baseUrl ? p.baseUrl(env) : null), headers: p.headers || null,
    width: Number(opts.width) || 1024, height: Number(opts.height) || 1024, refBase64: (p.i2i || p.kind === 'openai_compat') ? refB64 : null, refs: (p.i2i || p.kind === 'openai_compat') ? refs : [],
    want: opts.want || null, onPartial: opts.onPartial || null, catalogModel: opts.catalogModel || null });
  if (!out || !out.base64 || out.base64.length < 256) throw new Error(p.label + ': imagen vacía');
  const mime = out.mime || 'image/png';
  const images = Array.isArray(out.images) && out.images.length ? out.images.map((x) => ({ base64: x.base64, mime: x.mime || mime, data_url: dataUrlOf(x.base64, x.mime || mime), media_id: x.media_id || null, url: x.url || null })) : [{ base64: out.base64, mime, data_url: dataUrlOf(out.base64, mime), media_id: out.media_id || null, url: out.url || null }];
  return { ok: true, provider: id || String(opts.provider), model: out.model || model || null, base64: out.base64, mime, data_url: dataUrlOf(out.base64, mime), images, count: images.length,
    media_id: out.media_id || null, url: out.url || null, model_requested: out.model_requested || undefined, router_note: out.router_note || undefined, ignored_options: out.ignored_options && out.ignored_options.length ? out.ignored_options : undefined, notes: out.notes && out.notes.length ? out.notes : undefined, options_used: out.options_used || undefined, cost_usd: out.cost_usd, request_id: out.request_id || undefined, partials: out.partials || 0 };
}
/** Recorre los candidatos en orden: el primero que funcione gana. Devuelve el resultado + tried[]; lanza (err.tried) si ninguno pudo. */
export async function generateWithFallback(opts = {}) {
  const cands = Array.isArray(opts.candidates) ? opts.candidates : [];
  const tried = [];
  for (const c of cands) {
    if (!c || !c.provider) continue;
    if (!c.key && !c.ready) { tried.push({ provider: c.provider, model: c.model || null, skipped: 'sin key', reason: c.reason }); continue; }
    const t0 = Date.now();
    try {
      const out = await generateImage({ ...opts, provider: c.provider, model: c.model, key: c.key, baseUrl: c.baseUrl || undefined, refBase64: (c.i2i || c.kind === 'openai_compat') ? (opts.refBase64 || null) : null, catalogModel: c.catalogModel || null });
      tried.push({ provider: c.provider, model: out.model || c.model || null, ok: true, ms: Date.now() - t0, reason: c.reason });
      return { ...out, tried, reason: c.reason, i2i: !!((c.i2i || c.kind === 'openai_compat') && (opts.refBase64 || (Array.isArray(opts.refs) && opts.refs.length))) };
    } catch (e) {
      tried.push({ provider: c.provider, model: c.model || null, error: String((e && e.message) || e).slice(0, 200), ms: Date.now() - t0, reason: c.reason, ...(e && e.code ? { code: e.code } : {}) });
      if (opts.onError) { try { opts.onError(c, e); } catch {} }
    }
  }
  const anyKey = cands.some(c => c && (c.key || c.ready));
  const err = new Error(opts.errorMessage || (!anyKey
    ? 'Ningún proveedor de imagen tiene key. Añade una (⭐ Bytgon API Router recomendado, Gemini gratis) en Nexus → Proveedores o en el .env.'
    : 'Todos los proveedores de imagen fallaron o no tienen key. Revisa las keys en Nexus → Proveedores (⭐ Bytgon API Router recomendado).'));
  err.tried = tried; err.status = 502;
  throw err;
}
