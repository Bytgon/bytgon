// lib/media-router.js — v185 · 🔀 ROUTER DE MEDIOS: el catálogo vivo de capacidades de CADA modelo y la llamada correcta
// ============================================================================================================
// Un solo sitio para que el agente, el chat, los estudios y el avatar sepan, sin adivinar:
//   · qué modelos de imagen / vídeo / voz / transcripción / música sirve el proveedor elegido (⭐ Bytgon API Router por
//     defecto; también OpenAI, OpenRouter y Gemini directos, o cualquier pasarela OpenAI-compatible que exponga `bytgon.options`);
//   · QUÉ OPCIONES admite cada modelo y con qué valores (calidad, formato, resolución 1K/2K/4K, fondo transparente,
//     referencias, streaming, duración, fotogramas de inicio/fin, audio…) — leídas del catálogo, nunca inventadas;
//   · cuál es el MEJOR modelo por tipo cuando solo hay proveedor (score/rank del catálogo + familias conocidas);
//   · cómo convertir lo que pide el agente (o el usuario) en el cuerpo exacto que entiende ese modelo: valores fuera de
//     lista → el más parecido admitido; opciones que el modelo no tiene → fuera y se dice; referencias → data URL;
//   · un resumen corto para el prompt del sistema («MEDIA» ) con los modelos por defecto y sus opciones.
//
// Sin dependencias. Caché por proveedor+key (5 min). Lo usan lib/image-gen.js, api/admin-ai.js, api/image-studio.js.
// ============================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import serie from './pa-serie.js';   /* v253 · «Primer arranque»: con la cuenta del ⭐ Router sin saldo, el modelo de serie de cada tipo es el gratuito que publica el Router */

export const ROUTER_DEFAULT_BASE_URL = 'https://api.bytgon.com/v1';
export const ROUTER_SOURCE_HEADER = { 'x-bytgon-source': 'bytgon-superagent' };
export const MEDIA_TYPES = ['image', 'video', 'tts', 'stt', 'music', 'embedding', '3d', 'utility', 'moderation'];   /* v188 · 3D, utilidades (escalar, fondo, traducir vídeo, avatar…), moderación */
const CACHE_MS = 5 * 60_000;
const _cache = new Map();   // key → { at, catalog }

export function routerBase(env = process.env) { return String((env && env.BYTGON_ROUTER_BASE_URL) || ROUTER_DEFAULT_BASE_URL).replace(/\/+$/, ''); }
export function isAuto(m) { const s = String(m == null ? '' : m).trim().toLowerCase(); return !s || s === 'auto' || s === '*' || s === 'best' || s === 'mejor'; }
export function normProvider(id) { const s = String(id || '').trim().toLowerCase().replace(/-/g, '_'); return s === 'bytgon' || s === 'router' || s === 'bytgonrouter' ? 'bytgon_router' : s; }
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const uniq = (a) => [...new Set((a || []).filter(Boolean))];

/* ===================== 1 · Vocabularios (del router v173: mismos nombres y valores) ===================== */
export const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21', '5:4', '4:5', '2:1', '1:2'];
export const RES_TIERS = ['512', '768', '1K', '1.5K', '2K', '4K'];
export const QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];
export function normQuality(v) { const s = String(v || '').trim().toLowerCase(); if (!s) return null; const map = { standard: 'medium', normal: 'medium', hd: 'high', ultra: 'max', best: 'max', highest: 'max', maximum: 'max', draft: 'low', fast: 'low', minimal: 'low', 'muy alta': 'xhigh', alta: 'high', media: 'medium', baja: 'low', maxima: 'max', 'máxima': 'max' }; return map[s] || (QUALITIES.includes(s) ? s : s); }
export function normResolution(v) { const s = String(v || '').trim().toUpperCase().replace(/\s+/g, ''); if (!s || s === 'AUTO') return null; const map = { '512': '512', '512PX': '512', '768': '768', '1024': '1K', '1K': '1K', '1024PX': '1K', 'HD': '1K', '720P': '1K', '1080P': '1.5K', 'FHD': '1.5K', '1.5K': '1.5K', '1536': '1.5K', '2048': '2K', '2K': '2K', 'QHD': '2K', '1440P': '2K', '4K': '4K', '4096': '4K', 'UHD': '4K', '2160P': '4K', '8K': '4K' }; return map[s] || (RES_TIERS.includes(s) ? s : null); }
export function normVideoResolution(v) { const s = String(v || '').trim().toLowerCase(); if (!s || s === 'auto') return null; const map = { '4k': '4K', '2160p': '4K', 'uhd': '4K', '2k': '2K', '1440p': '2K', 'qhd': '2K', '1080p': '1080p', 'fhd': '1080p', 'fullhd': '1080p', '1080': '1080p', '720p': '720p', 'hd': '720p', '720': '720p', '768p': '768p', '480p': '480p', 'sd': '480p', '480': '480p', '1k': '1K' }; return map[s] || s; }
export function ratioValue(r) { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(r || '')); return m ? Number(m[1]) / Number(m[2]) : null; }
export function nearestRatio(want, allowed) { const v = typeof want === 'number' ? want : ratioValue(want); const list = (allowed && allowed.length ? allowed : RATIOS).filter((x) => x !== 'auto'); if (!v) return null; let best = null, bd = Infinity; for (const r of list) { const rv = ratioValue(r); if (rv == null) continue; const d = Math.abs(Math.log(rv / v)); if (d < bd) { bd = d; best = r; } } return best; }
export function sizeToRatioRes(size) { const m = /^\s*(\d{2,5})\s*[xX×]\s*(\d{2,5})\s*$/.exec(String(size || '')); if (!m) return null; const w = Number(m[1]), h = Number(m[2]); const maxSide = Math.max(w, h); const res = maxSide <= 600 ? '512' : maxSide <= 900 ? '768' : maxSide <= 1400 ? '1K' : maxSide <= 1700 ? '1.5K' : maxSide <= 2600 ? '2K' : '4K'; return { w, h, ratio: w / h, res }; }
const RES_ORDER = (r) => Math.max(0, RES_TIERS.indexOf(String(r).toUpperCase().replace('1024', '1K')));
const VID_RES_PX = { '480p': 480, '720p': 720, '768p': 768, '1080p': 1080, '1K': 1024, '2K': 1440, '4K': 2160 };

/* ===================== 2 · Normalizar un modelo de cualquier catálogo ===================== */
const TYPE_ALIASES = { '3d': '3d', model3d: '3d', three_d: '3d', utility: 'utility', utilities: 'utility', tools: 'utility', moderation: 'moderation', image: 'image', images: 'image', 'image-generation': 'image', video: 'video', audio: 'tts', tts: 'tts', speech: 'tts', stt: 'stt', transcription: 'stt', embedding: 'embedding', embeddings: 'embedding', chat: 'chat', text: 'chat', music: 'music' };
export function normalizeModel(raw, providerId) {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw.bytgon && typeof raw.bytgon === 'object' ? raw.bytgon : null;
  const id = String(raw.id || raw.name || '').trim(); if (!id) return null;
  let type = TYPE_ALIASES[String((b && b.type) || raw.type || '').toLowerCase()] || null;
  const caps = uniq([...(Array.isArray(b && b.caps) ? b.caps : []), ...(Array.isArray(raw.caps) ? raw.caps : [])]);
  const outs = (raw.architecture && raw.architecture.output_modalities) || raw.output_modalities || [];
  if (!type) { if (outs.includes('video')) type = 'video'; else if (outs.includes('speech')) type = 'tts'; else if (outs.includes('transcription')) type = 'stt'; else if (outs.includes('embeddings')) type = 'embedding'; else if (outs.includes('image')) type = 'image'; else type = 'chat'; }
  if (type === 'chat' && caps.includes('audio-out') && /lyria|music|song|suno|udio/i.test(id)) type = 'music';
  const options = (b && b.options && typeof b.options === 'object') ? b.options : (raw.options && typeof raw.options === 'object' ? raw.options : null);
  const pricing = (b && b.pricing) || raw.pricing || raw.cost || null;
  return {
    id, provider: providerId || 'bytgon_router', type, caps, options, pricing,
    free: !!((b && b.free) || raw.free || /:free$/.test(id)), score: num((b && b.score) ?? raw.score), rank: num((b && b.rank) ?? raw.rank), featured: !!(raw.featured || (b && b.featured)),   /* v189 · score/rank también de listas ya aplanadas */
    vendor: String(raw.owned_by || raw.vendor || (b && b.vendor) || ''), name: String(raw.name || id), voices: Array.isArray(b && b.voices) ? b.voices : (Array.isArray(raw.voices) ? raw.voices : null),
    modalities: Array.isArray(b && b.modalities) ? b.modalities : [], stability: (b && b.stability) || null, enabled: raw.enabled !== false,
    context: num(b && b.context) || num(raw.context_length) || num(raw.context) || null, max_output: num(b && b.max_output) || num(raw.max_output) || null,   /* v186 · ventana real del modelo */
    /* v188 · TODAS las variables nativas del modelo (JSON Schema del router), ruta recomendada, modo (sync/job) y ficha de retirada */
    input_schema: (b && b.input_schema && typeof b.input_schema === 'object') ? b.input_schema : null, route: (b && b.route) || null, execution: (b && b.execution) || null, discontinued: (b && b.discontinued) || null,
  };
}

/* ===================== 3 · Catálogos por proveedor ===================== */
async function getJson(url, headers, timeoutMs = 15000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetch(url, { headers, signal: ctl.signal }); const j = await r.json().catch(() => null); if (!r.ok) { const e = new Error((j && j.error && (j.error.message || j.error)) || ('HTTP ' + r.status)); e.status = r.status; throw e; } return j; }
  finally { clearTimeout(t); }
}
/* v173 del router (optionsOfImage/optionsOfVideo), portado para leer el agregador directamente cuando el usuario usa OpenRouter sin pasar por api.bytgon.com */
function optionsFromAggregatorImage(m) {
  const sp = m && m.supported_parameters && typeof m.supported_parameters === 'object' && !Array.isArray(m.supported_parameters) ? m.supported_parameters : {};
  const o = {};
  for (const [k, v] of Object.entries(sp)) { if (!v || typeof v !== 'object') { o[k] = true; continue; } if (v.type === 'enum' && Array.isArray(v.values)) o[k] = v.values.map(String).slice(0, 40); else if (v.type === 'range') o[k] = { min: Number(v.min), max: Number(v.max) }; else o[k] = true; }
  if (m && m.supports_streaming) o.stream = true;
  const ins = (m && m.architecture && m.architecture.input_modalities) || [];
  if (ins.includes('image') && o.input_references === undefined) o.input_references = { min: 0, max: 16 };
  return Object.keys(o).length ? o : null;
}
function optionsFromAggregatorVideo(vm) {
  const o = {};
  if (Array.isArray(vm.supported_resolutions) && vm.supported_resolutions.length) o.resolution = vm.supported_resolutions.map(String);
  if (Array.isArray(vm.supported_aspect_ratios) && vm.supported_aspect_ratios.length) o.aspect_ratio = vm.supported_aspect_ratios.map(String);
  if (Array.isArray(vm.supported_sizes) && vm.supported_sizes.length) o.size = vm.supported_sizes.map(String).slice(0, 40);
  if (Array.isArray(vm.supported_durations) && vm.supported_durations.length) { const d = vm.supported_durations.map(Number).filter((x) => x > 0); if (d.length) o.duration = { min: Math.min(...d), max: Math.max(...d), ...(d.length <= 40 ? { values: d } : {}) }; }
  if (Array.isArray(vm.supported_frame_images) && vm.supported_frame_images.length) o.frame_images = vm.supported_frame_images.map(String);
  if (vm.generate_audio != null) o.generate_audio = !!vm.generate_audio;
  if (vm.seed) o.seed = true;
  const ins = (vm.architecture && vm.architecture.input_modalities) || []; const refs = ['image']; if (ins.includes('video')) refs.push('video'); if (ins.includes('audio')) refs.push('audio'); o.input_references = refs;
  return o;
}
/* OpenAI directo: la API de imágenes no publica sus opciones por modelo → tabla conocida (familia gpt-image y dall-e) */
export const OPENAI_IMAGE_OPTIONS = {
  'gpt-image': { size: ['1024x1024', '1536x1024', '1024x1536', 'auto'], aspect_ratio: ['1:1', '3:2', '2:3', 'auto'], quality: ['auto', 'low', 'medium', 'high'], background: ['auto', 'transparent', 'opaque'], output_format: ['png', 'jpeg', 'webp'], output_compression: { min: 0, max: 100 }, n: { min: 1, max: 10 }, input_references: { min: 0, max: 16 }, stream: true, partial_images: { min: 0, max: 3 }, moderation: ['auto', 'low'] },
  'dall-e-3': { size: ['1024x1024', '1792x1024', '1024x1792'], aspect_ratio: ['1:1', '16:9', '9:16'], quality: ['standard', 'hd'], style: ['vivid', 'natural'], n: { min: 1, max: 1 } },
  'dall-e-2': { size: ['256x256', '512x512', '1024x1024'], aspect_ratio: ['1:1'], n: { min: 1, max: 10 }, input_references: { min: 0, max: 1 } },
};
export const GEMINI_IMAGE_OPTIONS = {
  pro: { aspect_ratio: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], resolution: ['1K', '2K', '4K'], input_references: { min: 0, max: 14 }, n: { min: 1, max: 1 } },
  flash: { aspect_ratio: ['1:1', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '9:16', '16:9', '21:9'], input_references: { min: 0, max: 3 }, n: { min: 1, max: 1 } },
};
function openaiImageOptionsFor(id) { const s = String(id).toLowerCase(); if (/gpt-image|gpt-5-image|gpt-5\.\d-image/.test(s)) return OPENAI_IMAGE_OPTIONS['gpt-image']; if (/dall-e-3/.test(s)) return OPENAI_IMAGE_OPTIONS['dall-e-3']; if (/dall-e-2/.test(s)) return OPENAI_IMAGE_OPTIONS['dall-e-2']; return null; }

export async function loadCatalog({ provider = 'bytgon_router', key = null, baseUrl = null, env = process.env, maxAgeMs = CACHE_MS, force = false } = {}) {
  const pid = normProvider(provider);
  if (pid === 'bytgon_router') { try { await serie.calentar(); } catch {} }   /* v253 · que pickBest() sepa ya si la cuenta tiene saldo (se lee una vez; después va de memoria) */
  const ck = pid + '|' + (baseUrl || '') + '|' + (key ? String(key).slice(-6) : '-');
  const hit = _cache.get(ck);
  if (!force && hit && Date.now() - hit.at < maxAgeMs) return hit.catalog;
  let models = [], base = '', note = '';
  try {
    if (pid === 'bytgon_router' || pid === 'custom' || pid === 'openai_compat') {
      base = String(baseUrl || routerBase(env)).replace(/\/+$/, '');
      const H = { ...ROUTER_SOURCE_HEADER, ...(key ? { Authorization: 'Bearer ' + key } : {}) };
      const j = await getJson(base + '/models', H);
      models = (Array.isArray(j && j.data) ? j.data : []).map((m) => normalizeModel(m, pid)).filter(Boolean);
    } else if (pid === 'openrouter') {
      base = 'https://openrouter.ai/api/v1';
      const H = key ? { Authorization: 'Bearer ' + key } : {};
      const [chat, imgs, vids] = await Promise.all([getJson(base + '/models', H).catch(() => null), getJson(base + '/images/models', H).catch(() => null), getJson(base + '/videos/models', H).catch(() => null)]);
      for (const m of (chat && chat.data) || []) { const nm = normalizeModel({ ...m, type: null }, pid); if (nm && nm.type !== 'image' && nm.type !== 'video') models.push(nm); }
      for (const m of (imgs && imgs.data) || []) { const nm = normalizeModel({ ...m, type: 'image' }, pid); if (nm) { nm.options = optionsFromAggregatorImage(m); models.push(nm); } }
      for (const m of (vids && vids.data) || []) { const nm = normalizeModel({ ...m, type: 'video' }, pid); if (nm) { nm.options = optionsFromAggregatorVideo(m); models.push(nm); } }
      if (!imgs) note = 'OpenRouter: la lista de modelos de imagen no respondió; se usan los conocidos.';
    } else if (pid === 'openai') {
      base = 'https://api.openai.com/v1';
      let ids = [];
      try { const j = await getJson(base + '/models', key ? { Authorization: 'Bearer ' + key } : {}); ids = (j.data || []).map((m) => m.id); } catch { ids = ['gpt-image-1', 'gpt-image-1-mini', 'dall-e-3']; }
      for (const id of ids) { const o = openaiImageOptionsFor(id); if (o) models.push({ id, provider: pid, type: 'image', caps: ['image', ...(o.input_references ? ['image-edit'] : [])], options: o, pricing: null, free: false, score: /gpt-image/.test(id) ? 90 : 60, rank: null, featured: false, vendor: 'openai', name: id, voices: null, modalities: ['image'], enabled: true }); else if (/^(tts-1|gpt-4o-mini-tts|tts-1-hd)/.test(id)) models.push({ id, provider: pid, type: 'tts', caps: ['tts'], options: { voice: ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse'], response_format: ['mp3', 'opus', 'aac', 'flac', 'wav', 'pcm'] }, pricing: null, free: false, score: 70, rank: null, featured: false, vendor: 'openai', name: id, voices: null, modalities: ['audio'], enabled: true }); else if (/whisper|transcribe/.test(id)) models.push({ id, provider: pid, type: 'stt', caps: ['stt'], options: null, pricing: null, free: false, score: 60, rank: null, featured: false, vendor: 'openai', name: id, voices: null, modalities: [], enabled: true }); }
    } else if (pid === 'gemini') {
      base = 'https://generativelanguage.googleapis.com/v1beta';
      let ids = [];
      try { const j = await getJson(base + '/models?pageSize=200&key=' + encodeURIComponent(key || ''), {}); ids = (j.models || []).map((m) => String(m.name || '').replace(/^models\//, '')); } catch { ids = ['gemini-2.5-flash-image', 'gemini-3-pro-image-preview']; }
      for (const id of ids) if (/image/.test(id) && !/embedding/.test(id)) { const pro = /pro-image/.test(id); models.push({ id, provider: pid, type: 'image', caps: ['image', 'image-edit'], options: pro ? GEMINI_IMAGE_OPTIONS.pro : GEMINI_IMAGE_OPTIONS.flash, pricing: null, free: false, score: pro ? 85 : 75, rank: null, featured: false, vendor: 'google', name: id, voices: null, modalities: ['image', 'image-in'], enabled: true }); }
    } else {
      return { provider: pid, base: '', models: [], at: Date.now(), note: 'proveedor sin catálogo de medios (se usan sus modelos por defecto)' };
    }
  } catch (e) {
    const err = new Error(`catálogo de ${pid}: ${e.message || e}`); err.status = e.status || 502;
    if (hit) return hit.catalog;   // mejor lo último conocido que nada
    throw err;
  }
  const catalog = { provider: pid, base, models, at: Date.now(), note };
  _cache.set(ck, { at: Date.now(), catalog }); if (_cache.size > 60) _cache.delete(_cache.keys().next().value);
  return catalog;
}
export function invalidateCatalog() { _cache.clear(); }
export function byType(catalog, type) { const t = type === 'audio' ? 'tts' : type; return (catalog && catalog.models || []).filter((m) => m.type === t && m.enabled !== false); }
export function findModel(catalog, id) { if (!catalog || !id) return null; const s = String(id).trim().toLowerCase(); const ms = catalog.models || []; return ms.find((m) => m.id.toLowerCase() === s) || ms.find((m) => m.id.toLowerCase().replace(/^[a-z0-9_-]+\//, '') === s.replace(/^[a-z0-9_-]+\//, '')) || ms.find((m) => m.id.toLowerCase().startsWith(s)) || null; }

/* ===================== 4 · El mejor modelo por tipo (cuando solo hay proveedor) ===================== */
const IMG_FAMILY = [[/gpt-image-2\.5|gpt-5\.\d-image/, 100], [/gpt-image-2/, 96], [/nano-banana-pro|gemini-3-pro-image/, 94], [/seedream-5|seedream\/5/, 92], [/gpt-image-1\.5/, 90], [/flux-2|flux\.2/, 88], [/gemini-3\.1-flash-image|nano-banana-2/, 86], [/gpt-image-1(?!-mini)/, 84], [/recraft-v4/, 82], [/qwen-image-3|qwen3\/pro/, 80], [/grok-imagine-image/, 78], [/gemini-2\.5-flash-image|nano-banana(?!-)/, 76], [/gpt-image-1-mini/, 70], [/flux/, 68], [/dall-e-3/, 55], [/dall-e-2/, 40]];
const VID_FAMILY = [[/veo-3\.1(?!-lite|-fast)/, 100], [/sora-2-pro/, 98], [/seedance-2\.5/, 96], [/seedance-2\.0(?!-fast|-mini)/, 95], [/kling-v3\.0-pro|kling\/v3/, 94], [/gen-4\.5/, 92], [/veo-3\.1-fast/, 90], [/hailuo-3(?!-max)/, 88], [/wan-3/, 86], [/seedance-2\.0-fast|seedance-2-fast/, 84], [/kling-v3\.0-std/, 82], [/veo-3\.1-lite/, 80], [/seedance-2\.0-mini|seedance-2-mini/, 78], [/grok-imagine-video/, 76], [/hailuo-2|wan-2/, 70]];
function familyScore(id, table) { const s = String(id).toLowerCase(); for (const [re, sc] of table) if (re.test(s)) return sc; return 50; }
function variantPenalty(id) { const s = String(id).toLowerCase(); let p = 0; if (/-(lite|mini|flash|fast|turbo|schnell|small)(-|$)/.test(s)) p += 6; if (/:free$/.test(s)) p += 25; if (/preview|beta|exp/.test(s)) p += 2; if (/image-to-image|image-edit|edit$/.test(s)) p += 1; return p; }
export function scoreModel(m, need = {}) {
  if (!m) return -1; let s = 0;
  /* la puntuación del catálogo (score del router: popularidad+calidad observadas) manda; la familia conocida desempata */
  s += 0.5 * (m.type === 'image' ? familyScore(m.id, IMG_FAMILY) : m.type === 'video' ? familyScore(m.id, VID_FAMILY) : 50);
  if (m.score != null) s += Math.max(-20, Math.min(80, m.score / 10));
  if (m.rank != null && m.rank > 0) s += 6;   // está en el escaparate del router
  if (m.featured) s += 6;
  if (m.stability === 'alta') s += 8; else if (m.stability === 'baja') s -= 15;
  if (m.free && m.type !== 'chat') s -= 20;
  s -= variantPenalty(m.id);
  const o = m.options || {};
  if (need.refs > 0) { if (o.input_references === undefined && m.type === 'image') s -= 60; else if (m.type === 'image') s += 5; }
  if (need.stream && m.type === 'image') { if (o.stream) s += 8; else s -= 3; }
  if (need.resolution && Array.isArray(o.resolution)) { const r = String(need.resolution).toUpperCase(); if (o.resolution.map((x) => String(x).toUpperCase()).includes(r)) s += 10; else s -= 8; }
  if (need.frames && m.type === 'video') { if (Array.isArray(o.frame_images) && o.frame_images.length) s += 10; else s -= 40; }
  if (need.audio && m.type === 'video') { if (o.generate_audio) s += 6; else if (o.generate_audio === false) s -= 10; }
  if (need.duration && m.type === 'video' && o.duration && typeof o.duration === 'object') { if (need.duration >= (o.duration.min || 0) && need.duration <= (o.duration.max || 1e9)) s += 4; else s -= 6; }
  if (need.transparent && m.type === 'image') { if (Array.isArray(o.background) && o.background.includes('transparent')) s += 10; else s -= 20; }
  return s;
}
export function pickBest(catalog, type, need = {}) {
  const list = byType(catalog, type); if (!list.length) return null;
  if (need.prefer) { const m = findModel({ models: list }, need.prefer); if (m) return m; }
  /* v253 · cuenta del ⭐ Bytgon Router SIN SALDO: el gratuito de serie de ese tipo, si está en la lista y sirve para lo que se pide (un modelo de pago sería un 402 seguro) */
  { const g = serie.gratisPara(type, list, need); if (g) return g; }
  const scored = list.map((m) => ({ m, s: scoreModel(m, need) })).sort((a, b) => b.s - a.s || a.m.id.localeCompare(b.m.id));
  return scored[0].m;
}

/* ===================== 5 · Referencias → data URL (cualquier origen) ===================== */
export function splitDataUrl(u) { const m = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/s.exec(String(u || '')); return m ? { mime: m[1], base64: m[2].replace(/\s+/g, '') } : null; }
export function dataUrlOf(b64, mime = 'image/png') { return 'data:' + mime + ';base64,' + b64; }
const mimeOfPath = (p) => { const e = String(p).toLowerCase().split('.').pop(); return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac' })[e] || 'application/octet-stream'; };
/** Resuelve UNA referencia a data URL. Acepta: data URL · base64 pura · http(s) · media:<id> (archivo del router) · ruta local
 *  (/tmp/…, staged) · nombre de adjunto del turno · ruta del repo o /api/asset?path=… (disco local primero, GitHub después). */
function mimeOfBase64(b) { if (b.startsWith('iVBOR')) return 'image/png'; if (b.startsWith('/9j/')) return 'image/jpeg'; if (b.startsWith('R0lGOD')) return 'image/gif'; if (b.startsWith('UklGR')) return 'image/webp'; if (b.startsWith('Qk')) return 'image/bmp'; if (b.startsWith('AAAA') || b.startsWith('AAAAHGZ0eX')) return 'video/mp4'; if (b.startsWith('SUQz') || b.startsWith('//u')) return 'audio/mpeg'; return 'image/png'; }
export async function resolveReference(ref, ctx = {}) {
  if (!ref) return null;
  if (typeof ref === 'object') { if (ref.data_url) return resolveReference(ref.data_url, ctx); if (ref.url) return resolveReference(ref.url, ctx); if (ref.base64) return dataUrlOf(String(ref.base64).replace(/\s+/g, ''), ref.mime || 'image/png'); if (ref.local_path) return resolveReference(ref.local_path, ctx); if (ref.media_id) return resolveReference('media:' + ref.media_id, ctx); if (ref.path) return resolveReference(ref.path, ctx); return null; }
  let s = String(ref).trim(); if (!s) return null;
  const maxBytes = ctx.maxBytes || 24 * 1024 * 1024;
  if (/^data:/i.test(s)) return s;
  { const b = s.replace(/\s+/g, ''); if (b.length >= 64 && b.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(b) && (b.length > 256 || /^(iVBOR|\/9j\/|R0lGOD|UklGR|Qk|AAAA|SUQz|\/\/u)/.test(b))) return dataUrlOf(b, mimeOfBase64(b)); }   // base64 pura: cabecera conocida (png/jpeg/gif/webp/bmp/mp4/mp3) o larga; el tipo se lee de los primeros bytes
  if (/^media:/i.test(s) || /\/v1\/media\/[A-Za-z0-9_-]+/.test(s)) {   // archivo guardado en el router
    const id = /^media:/i.test(s) ? s.slice(6) : (s.match(/\/v1\/media\/([A-Za-z0-9_-]+)/) || [])[1];
    const base = ctx.routerBase || routerBase(ctx.env || process.env); const key = ctx.routerKey;
    if (!key) throw new Error('media:' + id + ': hace falta la key del Bytgon API Router para leer el archivo');
    const r = await fetch(base + '/media/' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + key, ...ROUTER_SOURCE_HEADER } });
    if (!r.ok) throw new Error('media:' + id + ': ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > maxBytes) throw new Error('media:' + id + ' supera ' + Math.round(maxBytes / 1048576) + ' MB');
    return dataUrlOf(buf.toString('base64'), (r.headers.get('content-type') || 'image/png').split(';')[0]);
  }
  if (/^adjunto:/i.test(s) || /^attachment:/i.test(s)) s = s.replace(/^(adjunto|attachment):\s*/i, '');
  const staged = Array.isArray(ctx.staged) ? ctx.staged : [];
  const st = staged.find((a) => a && (a.local_path === s || a.name === s || (a.name && a.name.toLowerCase() === s.toLowerCase())));
  if (st && st.local_path && fs.existsSync(st.local_path)) { const buf = fs.readFileSync(st.local_path); if (buf.length > maxBytes) throw new Error(st.name + ' supera ' + Math.round(maxBytes / 1048576) + ' MB'); return dataUrlOf(buf.toString('base64'), st.mime || mimeOfPath(st.local_path)); }
  if (/^https?:\/\//i.test(s)) {
    if (ctx.allowUrlPassthrough && !/\/api\/asset\?/.test(s) && !/localhost|127\.0\.0\.1/.test(s)) return s;   // el router descarga URLs públicas por su cuenta
    if (/\/api\/asset\?path=/.test(s)) { try { const u = new URL(s, 'http://x'); s = decodeURIComponent(u.searchParams.get('path') || ''); } catch {} }
    else {
      if (ctx.fetchPublic) { const dl = await ctx.fetchPublic(s); if (dl && dl.buffer) { if (dl.buffer.length > maxBytes) throw new Error('URL supera ' + Math.round(maxBytes / 1048576) + ' MB'); return dataUrlOf(dl.buffer.toString('base64'), (dl.content_type || 'image/png').split(';')[0]); } }
      const r = await fetch(s, { redirect: 'follow' }); if (!r.ok) throw new Error('URL ' + r.status); const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > maxBytes) throw new Error('URL supera ' + Math.round(maxBytes / 1048576) + ' MB');
      return dataUrlOf(buf.toString('base64'), (r.headers.get('content-type') || mimeOfPath(s)).split(';')[0]);
    }
  }
  if (/^\/api\/asset\?path=/.test(s)) { try { const u = new URL(s, 'http://x'); s = decodeURIComponent(u.searchParams.get('path') || ''); } catch {} }
  if (path.isAbsolute(s) && fs.existsSync(s)) { const buf = fs.readFileSync(s); if (buf.length > maxBytes) throw new Error(s + ' supera ' + Math.round(maxBytes / 1048576) + ' MB'); return dataUrlOf(buf.toString('base64'), mimeOfPath(s)); }
  const rel = s.replace(/^\/+/, '');
  const roots = uniq([ctx.projectRoot, process.env.BYTGON_PROJECT_ROOT, process.cwd()]);
  for (const root of roots) { try { const abs = path.resolve(root, rel); if (abs.startsWith(path.resolve(root)) && fs.existsSync(abs) && fs.statSync(abs).isFile()) { const buf = fs.readFileSync(abs); if (buf.length > maxBytes) throw new Error(rel + ' supera ' + Math.round(maxBytes / 1048576) + ' MB'); return dataUrlOf(buf.toString('base64'), mimeOfPath(abs)); } } catch (e) { if (/supera/.test(String(e.message))) throw e; } }
  if (ctx.readRepo) { const r = await ctx.readRepo(rel); if (r && r.base64) return dataUrlOf(r.base64, r.mime || mimeOfPath(rel)); if (r && r.buffer) return dataUrlOf(r.buffer.toString('base64'), r.mime || mimeOfPath(rel)); }
  throw new Error('referencia no encontrada: ' + s.slice(0, 80) + ' (acepto data URL, URL https, media:<id>, ruta /tmp del adjunto, nombre del adjunto o ruta del repo)');
}
export async function resolveReferences(list, ctx = {}) {
  const arr = (Array.isArray(list) ? list : (list ? [list] : [])).filter((x) => x != null && x !== '');
  const out = [], errors = [];
  for (const r of arr.slice(0, 16)) { try { const u = await resolveReference(r, ctx); if (u) out.push(u); } catch (e) { errors.push(String((e && e.message) || e)); } }
  return { refs: out, errors };
}

/* ===================== 6 · Normalizar lo pedido para ESTE modelo (sin lanzar: se acerca y se explica) ===================== */
export function coerceImage(model, want = {}) {
  const o = (model && model.options && typeof model.options === 'object') ? model.options : null;
  const out = {}, notes = [], ignored = [];
  const has = (k) => !!o && o[k] !== undefined;
  const enumOf = (k) => (o && Array.isArray(o[k]) ? o[k].map(String) : null);
  const pick = (k, v, aliases) => { if (v == null || v === '') return; const en = enumOf(k); let val = String(v); if (aliases) val = aliases(val) || val; if (!o) { out[k] = val; return; } if (!has(k)) { ignored.push(k); return; } if (en && !en.includes(val)) { const low = en.find((x) => x.toLowerCase() === val.toLowerCase()); if (low) { out[k] = low; return; } return false; } out[k] = val; return true; };
  // tamaño/aspecto/resolución
  let aspect = want.aspect_ratio || want.aspect || null, res = want.resolution || null;
  const sz = sizeToRatioRes(want.size); if (sz) { if (!aspect) aspect = sz.ratio; if (!res) res = sz.res; }
  if (want.width && want.height && !aspect) aspect = Number(want.width) / Number(want.height);
  if (want.width && want.height && !res) { const s2 = sizeToRatioRes(want.width + 'x' + want.height); if (s2) res = s2.res; }
  if (want.orientation) { const or = String(want.orientation).toLowerCase(); if (!aspect) aspect = or.startsWith('vert') || or === 'portrait' ? '9:16' : or.startsWith('hor') || or === 'landscape' ? '16:9' : '1:1'; }
  if (aspect != null) {
    const allowed = enumOf('aspect_ratio');
    if (!o || has('aspect_ratio')) { const near = nearestRatio(aspect, allowed); if (near) { out.aspect_ratio = near; const askedStr = typeof aspect === 'number' ? aspect.toFixed(2) : String(aspect); if (allowed && String(aspect) !== near && typeof aspect !== 'number') notes.push(`aspect_ratio ${askedStr} → ${near} (el más parecido que admite ${model.id})`); } }
    else if (has('size')) { const en = enumOf('size'); const rv = typeof aspect === 'number' ? aspect : ratioValue(aspect); let best = null, bd = Infinity; for (const s of en) { const p = sizeToRatioRes(s); if (!p) continue; const d = Math.abs(Math.log(p.ratio / (rv || 1))); if (d < bd) { bd = d; best = s; } } if (best) out.size = best; }
    else ignored.push('aspect_ratio');
  }
  if (res) { const r = normResolution(res) || String(res).toUpperCase(); if (!o) out.resolution = r; else if (!has('resolution')) ignored.push('resolution'); else { const en = enumOf('resolution'); if (en && !en.map((x) => x.toUpperCase()).includes(r)) { const sorted = en.slice().sort((a, b) => RES_ORDER(a) - RES_ORDER(b)); const lower = sorted.filter((x) => RES_ORDER(x) <= RES_ORDER(r)); const alt = lower.length ? lower[lower.length - 1] : sorted[0]; notes.push(`resolution ${r} no está en ${model.id}: se usa ${alt} (admite ${en.join(', ')})`); out.resolution = alt; } else out.resolution = en ? en.find((x) => x.toUpperCase() === r) : r; } }
  // calidad
  if (want.quality != null && want.quality !== '') { const q = normQuality(want.quality); const r = pick('quality', q); if (r === false) { const en = enumOf('quality'); const order = QUALITIES; const idx = order.indexOf(q); let alt = null; for (let i = idx; i >= 0 && !alt; i--) if (en.includes(order[i])) alt = order[i]; if (!alt) alt = en[en.length - 1]; out.quality = alt; notes.push(`quality ${q} no está en ${model.id}: se usa ${alt} (admite ${en.join(', ')})`); } }
  // fondo / formato / compresión / semilla / n / streaming
  if (want.transparent === true || want.background === 'transparent') { const r = pick('background', 'transparent'); if (r === false || (o && !has('background'))) notes.push(`${model.id} no genera fondo transparente: quita el fondo después (img_remove_bg)`); }
  else if (want.background) pick('background', String(want.background).toLowerCase());
  if (want.output_format || want.format) { const f = String(want.output_format || want.format).toLowerCase().replace('jpg', 'jpeg'); const r = pick('output_format', f); if (r === false) notes.push(`output_format ${f} no está en ${model.id}: se usa el suyo por defecto`); }
  if (want.output_compression != null) { if (!o || has('output_compression')) out.output_compression = Math.max(0, Math.min(100, Math.round(Number(want.output_compression) || 0))); else ignored.push('output_compression'); }
  if (want.seed != null && want.seed !== '' && Number.isFinite(Number(want.seed))) { if (!o || has('seed')) out.seed = Math.trunc(Number(want.seed)); else ignored.push('seed'); }
  if (want.style && o && has('style')) pick('style', want.style);
  if (want.moderation && o && has('moderation')) pick('moderation', want.moderation);
  let n = Math.max(1, Math.min(10, parseInt(want.n, 10) || 1)); if (o && o.n && typeof o.n === 'object' && o.n.max && n > o.n.max) { notes.push(`n ${n} → ${o.n.max} (máximo de ${model.id})`); n = o.n.max; } if (n > 1) out.n = n;
  const refsForStream = Array.isArray(want.refs) ? want.refs.length : 0;
  const wantStream = want.stream !== false && want.stream !== 'false' && !refsForStream;   // streaming por defecto si el modelo lo tiene; NUNCA con referencias (edición): el proveedor lo rechaza
  if (wantStream && o && o.stream) out.stream = true; else if (want.stream === true && o && !o.stream) notes.push(`${model.id} no genera en streaming: se recibe al terminar`); else if (want.stream === true && refsForStream) notes.push('con imágenes de referencia no hay streaming: la imagen llega al terminar');
  // referencias
  const refs = Array.isArray(want.refs) ? want.refs : [];
  if (refs.length) { if (o && !has('input_references')) { const e = new Error(`${model.id} no acepta imágenes de referencia`); e.code = 'no_refs'; e.alternatives = true; throw e; } const max = o && o.input_references && typeof o.input_references === 'object' && o.input_references.max ? Number(o.input_references.max) : 16; if (refs.length > max) notes.push(`solo ${max} referencias en ${model.id}: se usan las ${max} primeras`); out.input_references = refs.slice(0, max); }
  return { body: out, notes, ignored };
}
export function coerceVideo(model, want = {}) {
  const o = (model && model.options && typeof model.options === 'object') ? model.options : null;
  const out = {}, notes = [], ignored = [];
  const enumOf = (k) => (o && Array.isArray(o[k]) ? o[k].map(String) : null);
  const dur = Number(want.duration ?? want.seconds ?? 0);
  if (dur > 0) { let d = Math.ceil(dur); if (o && o.duration && typeof o.duration === 'object') { const { min, max, values } = o.duration; if (min && d < min) { notes.push(`duration ${d}s → ${min}s (mínimo de ${model.id})`); d = min; } if (max && d > max) { notes.push(`duration ${d}s → ${max}s (máximo de ${model.id})`); d = max; } if (Array.isArray(values) && values.length && !values.includes(d)) { const near = values.slice().sort((a, b) => Math.abs(a - d) - Math.abs(b - d))[0]; notes.push(`duration ${d}s → ${near}s (valores de ${model.id}: ${values.join(', ')})`); d = near; } } out.duration = d; }
  const res = normVideoResolution(want.resolution || want.quality);
  if (res) { const en = enumOf('resolution'); if (en && !en.map((x) => x.toLowerCase()).includes(res.toLowerCase())) { const px = VID_RES_PX[res] || 0; const sorted = en.slice().sort((a, b) => (VID_RES_PX[a] || 0) - (VID_RES_PX[b] || 0)); const lower = sorted.filter((x) => (VID_RES_PX[x] || 0) <= px); const alt = lower.length ? lower[lower.length - 1] : sorted[0]; notes.push(`resolution ${res} no está en ${model.id}: se usa ${alt} (admite ${en.join(', ')})`); out.resolution = alt; } else out.resolution = en ? en.find((x) => x.toLowerCase() === res.toLowerCase()) : res; }
  const aspect = want.aspect_ratio || (want.orientation ? (String(want.orientation).toLowerCase().startsWith('vert') ? '9:16' : '16:9') : null);
  if (aspect) { const en = enumOf('aspect_ratio'); const near = nearestRatio(aspect, en); if (near) { out.aspect_ratio = near; if (en && near !== String(aspect)) notes.push(`aspect_ratio ${aspect} → ${near} (admite ${en.join(', ')})`); } }
  if (want.size && /^\d{2,5}x\d{2,5}$/i.test(String(want.size))) { const en = enumOf('size'); if (!en || en.includes(String(want.size).toLowerCase())) out.size = String(want.size).toLowerCase(); }
  const ga = want.generate_audio ?? want.audio; if (ga != null && ga !== '') { const on = !(ga === false || String(ga).toLowerCase() === 'false' || ga === 0); if (o && o.generate_audio === false && on) notes.push(`${model.id} no genera audio`); else if (!o || o.generate_audio !== undefined) out.generate_audio = on; else ignored.push('generate_audio'); }
  if (want.seed != null && Number.isFinite(Number(want.seed))) { if (!o || o.seed) out.seed = Math.trunc(Number(want.seed)); else ignored.push('seed'); }
  const frames = [];
  if (want.first_frame) frames.push({ type: 'image_url', image_url: { url: want.first_frame }, frame_type: 'first_frame' });
  if (want.last_frame) frames.push({ type: 'image_url', image_url: { url: want.last_frame }, frame_type: 'last_frame' });
  if (frames.length) { const fi = enumOf('frame_images'); if (o && (!fi || !fi.length)) { const e = new Error(`${model.id} no acepta imagen de inicio/fin (imagen→vídeo)`); e.code = 'no_frames'; throw e; } out.frame_images = frames.slice(0, 2); }
  const refs = Array.isArray(want.refs) ? want.refs : [];
  if (refs.length) { const kinds = enumOf('input_references') || ['image']; const okRefs = refs.filter((r) => kinds.includes(r.type.replace(/_url$/, ''))); if (okRefs.length !== refs.length) notes.push(`${model.id} solo acepta referencias de tipo ${kinds.join(', ')}`); if (okRefs.length) out.input_references = okRefs.slice(0, 16); }
  if (want.provider_options && typeof want.provider_options === 'object') out.provider = { options: want.provider_options };
  if (want.webhook_url) { out.webhook_url = String(want.webhook_url); if (want.webhook_secret) out.webhook_secret = String(want.webhook_secret); }
  return { body: out, notes, ignored };
}

/* ===================== 6b · v188 · Cualquier modelo con sus variables nativas (3D, música, utilidades, moderación…) ===================== */
/** want → { input, notes, ignored } según bytgon.input_schema (o bytgon.options) del modelo: atajos de nuestro dialecto (prompt, refs → image_urls,
 *  video_url, audio_url, duration, resolution…), enum sin distinguir mayúsculas, números acotados, claves desconocidas fuera (y se dice). Nunca lanza. */
export function coerceGeneric(model, want = {}) {
  const sch = model && model.input_schema && typeof model.input_schema === 'object' ? model.input_schema : null;
  const props = sch && sch.properties && typeof sch.properties === 'object' ? sch.properties : null;
  const o = model && model.options && typeof model.options === 'object' ? model.options : {};
  const notes = [], ignored = []; const inp = {};
  const src = { ...(want.input && typeof want.input === 'object' ? want.input : {}) };
  for (const [k, v] of Object.entries(want)) if (!['input', 'refs', 'model', 'provider', 'wait', 'save_to_repo', 'type', 'kind', 'stream'].includes(k) && v !== undefined && v !== null && v !== '' && src[k] === undefined) src[k] = v;
  const refs = Array.isArray(want.refs) ? want.refs.filter(Boolean) : [];
  const has = (k) => props ? !!props[k] : (o[k] !== undefined || !Object.keys(o).length);
  /* referencias → el campo de URLs de imagen que tenga el modelo (image_urls · image_url · images · reference_image_urls · mask…) */
  if (refs.length) {
    const target = props ? ['image_urls', 'image_url', 'images', 'reference_image_urls', 'input_image', 'image', 'photo_url', 'reference_images'].find((k) => props[k]) : 'image_urls';
    if (!target) notes.push(`${model.id} no acepta imágenes de referencia: se ignoran ${refs.length}`);
    else { const p = props ? props[target] : null; const isArr = !p || p.type === 'array'; const max = p && p.maxItems ? Number(p.maxItems) : 16; if (isArr) { src[target] = refs.slice(0, max); if (refs.length > max) notes.push(`solo se usan ${max} referencias (máximo de ${model.id})`); } else src[target] = refs[0]; }
  }
  for (const [k, v0] of Object.entries(src)) {
    if (v0 === undefined || v0 === null || v0 === '') continue;
    let v = v0; const p = props ? props[k] : null;
    if (props && !p) { if (k === 'prompt' && props.text) { inp.text = String(v); continue; } if (k === 'text' && props.prompt) { inp.prompt = String(v); continue; } if (k === 'seconds' && props.duration) { inp.duration = Number(v); continue; } if (k === 'aspect' && props.aspect_ratio) { inp.aspect_ratio = String(v); continue; } ignored.push(k); continue; }
    if (!props && !has(k) && Object.keys(o).length) { ignored.push(k); continue; }
    if (p) {
      const en = Array.isArray(p.enum) ? p.enum : (p.items && Array.isArray(p.items.enum) ? p.items.enum : null);
      if (p.type === 'array') { v = Array.isArray(v) ? v : [v]; if (p.maxItems && v.length > p.maxItems) { notes.push(`${k}: solo se usan ${p.maxItems}`); v = v.slice(0, p.maxItems); } if (en) v = v.map((x) => en.find((e) => String(e).toLowerCase() === String(x).toLowerCase()) ?? x); }
      else if (p.type === 'boolean') v = typeof v === 'string' ? /^(true|1|yes|on|sí|si)$/i.test(v) : !!v;
      else if (p.type === 'integer' || p.type === 'number') { const n = Number(v); if (!Number.isFinite(n)) { ignored.push(k); continue; } v = p.type === 'integer' ? Math.round(n) : n; if (p.minimum != null && v < p.minimum) { notes.push(`${k} ${v} → ${p.minimum} (mínimo)`); v = p.minimum; } if (p.maximum != null && v > p.maximum) { notes.push(`${k} ${v} → ${p.maximum} (máximo)`); v = p.maximum; } }
      else if (en) { const hit = en.find((e) => String(e) === String(v)) ?? en.find((e) => String(e).toLowerCase() === String(v).toLowerCase()); if (hit === undefined) { const near = en.find((e) => String(e).toLowerCase().includes(String(v).toLowerCase())) ?? null; if (near !== null) { notes.push(`${k} ${v} → ${near} (admite ${en.join(', ')})`); v = near; } else { notes.push(`${k}=${v} no está en ${model.id} (admite ${en.join(', ')}): se usa el valor por defecto`); continue; } } else v = hit; }
      else if (p.type === 'string') { v = String(v); if (p.maxLength && v.length > p.maxLength) { notes.push(`${k} recortado a ${p.maxLength} caracteres`); v = v.slice(0, p.maxLength); } }
    }
    inp[k] = v;
  }
  if (sch && Array.isArray(sch.required)) for (const k of sch.required) { if (inp[k] === undefined) { const p = props[k]; if (p && p.default !== undefined) inp[k] = p.default; else if (p && Array.isArray(p.enum) && p.enum.length) { inp[k] = p.enum[0]; notes.push(`${k} no indicado → ${p.enum[0]}`); } else if (p && (p.type === 'integer' || p.type === 'number') && p.minimum != null) { inp[k] = p.minimum; notes.push(`${k} no indicado → ${p.minimum}`); } else notes.push(`falta "${k}" (obligatorio en ${model.id}${p && p.description ? ': ' + String(p.description).slice(0, 80) : ''})`); } }
  return { input: inp, notes, ignored };
}
export function schemaSummary(m, max = 14) {
  const sch = m && m.input_schema; const props = sch && sch.properties; if (!props) return '';
  const req = new Set(Array.isArray(sch.required) ? sch.required : []);
  return Object.entries(props).slice(0, max).map(([k, p]) => { const en = (p && (p.enum || (p.items && p.items.enum))) || null; const t = en ? en.slice(0, 6).join('|') + (en.length > 6 ? '|…' : '') : (p && p.type === 'array' ? 'list' : (p && p.type) || '?'); return k + (req.has(k) ? '*' : '') + ':' + t; }).join(' · ');
}

/* ===================== 7 · Texto para el agente ===================== */
export function describeOptions(m) {
  const o = m && m.options; if (!o) return 'cuerpo estándar (prompt, size, n)';
  const parts = [];
  const enumS = (k, label) => { if (Array.isArray(o[k])) parts.push(`${label || k}: ${o[k].join('|')}`); else if (o[k] && typeof o[k] === 'object' && (o[k].min != null || o[k].max != null)) parts.push(`${label || k}: ${o[k].min ?? ''}–${o[k].max ?? ''}${Array.isArray(o[k].values) && o[k].values.length <= 12 ? ' (' + o[k].values.join(',') + ')' : ''}`); else if (o[k] === true) parts.push(label || k); };
  for (const k of ['resolution', 'size', 'aspect_ratio', 'quality', 'background', 'output_format', 'duration', 'frame_images', 'generate_audio', 'seed', 'n', 'stream', 'style', 'moderation']) enumS(k);
  if (o.input_references !== undefined) { const r = o.input_references; parts.push('referencias: ' + (Array.isArray(r) ? r.join('/') : (r && r.max ? 'hasta ' + r.max : 'sí'))); }
  if (Array.isArray(o.passthrough) && o.passthrough.length) parts.push('nativas: ' + o.passthrough.join(','));
  if (Array.isArray(m.voices) && m.voices.length) parts.push('voces: ' + m.voices.slice(0, 12).join(',') + (m.voices.length > 12 ? '…' : ''));
  return parts.join(' · ');
}
export function priceHint(m) {
  const p = m && m.pricing; if (!p) return '';
  const u = p.unit || ''; const usd = p.usd || {};
  if (m.free) return 'gratis';
  if (m.type === 'image') { const a = num(p.per_call_min), b = num(p.per_call_max), c = num(p.per_call); if (a != null && b != null && a !== b) return `${a.toFixed(3)}–${b.toFixed(3)} $/imagen`; if (c != null) return `${c.toFixed(3)} $/imagen`; }
  if (m.type === 'video') { const a = num(p.per_second_min), b = num(p.per_second_max), c = num(p.per_second); if (a != null && b != null && a !== b) return `${a.toFixed(3)}–${b.toFixed(3)} $/s`; if (c != null) return `${c.toFixed(3)} $/s`; }
  if (m.type === 'tts') { const k = num(p.per_1k_chars); if (k != null) return `${k.toFixed(4)} $/1k car.`; }
  if (m.type === '3d' || m.type === 'utility' || m.type === 'moderation' || m.type === 'music') { const a = num(p.per_call_min), b = num(p.per_call_max), c = num(p.per_call), s1 = num(p.per_second_min), s2 = num(p.per_second_max); if (a != null && b != null && a !== b) return `${a.toFixed(3)}–${b.toFixed(3)} $/generación`; if (c != null && c > 0) return `${c.toFixed(3)} $/generación`; if (s1 != null && s2 != null && s1 !== s2) return `${s1.toFixed(3)}–${s2.toFixed(3)} $/s`; }   /* v188 */
  if (num(p.per_call) != null) return `${num(p.per_call).toFixed(3)} $/llamada`;
  if (num(usd.input) != null || num(p.input) != null) return `${(num(usd.input) ?? num(p.input)).toFixed(3)}/${(num(usd.output) ?? num(p.output) ?? 0).toFixed(3)} $ por 1M tok`;
  return u ? `por ${u}` : '';
}
/** Bloque «MEDIA» del prompt del sistema: modelos por defecto por tipo (los que se usarán si el agente no fuerza nada) con sus opciones reales. */
export function promptSection({ provider, defaults = {}, catalogNote = '' } = {}) {
  const lines = [];
  lines.push(`MEDIA (images · video · voice · music — v185 model router; default provider for media: ${provider || 'the general panel provider'}):`);
  const d = (label, m, tool) => { if (!m) { lines.push(`- ${label}: no model available (${tool}); tell the user to add a key for the Bytgon API Router (sk-byt-…) in Proveedor de IA.`); return; } lines.push(`- ${label} → ${tool}; default model "${m.id}"${priceHint(m) ? ' (' + priceHint(m) + ')' : ''}. Options it REALLY accepts: ${describeOptions(m)}.`); };
  d('IMAGE', defaults.image, 'generate_image(prompt, …)');
  d('VIDEO', defaults.video, 'generate_video(prompt, …)');
  d('VOICE (text→speech)', defaults.tts, 'tts_generate(text, voice?)');
  if (defaults.music) d('MUSIC (song/clip)', defaults.music, 'music_generate(prompt, provider:"bytgon_router")');
  /* v188 · 3D y utilidades: por la pasarela de trabajos del router (glb/fbx/obj/usdz; escalar, quitar fondo, traducir vídeo, avatar…) */
  if (defaults['3d']) { d('3D (text or image → 3D model: glb/fbx/obj/usdz + thumbnail)', defaults['3d'], 'generate_3d(prompt | references, options{…})'); const sk = schemaSummary(defaults['3d']); if (sk) lines.push('  3D variables of that default model (bytgon.input_schema; * = required): ' + sk); }
  else lines.push('- 3D: generate_3d(prompt | references) picks the best 3D model of the catalog (Tripo, Meshy, Hunyuan…); media_models(type:"3d") lists them with their variables.');
  lines.push('- 3D RESULT: the chat shows an interactive 3D viewer (rotate/zoom) with the glb and download links for every file (glb, fbx, obj, usdz, thumbnail); the user can keep iterating (texture, rigging, animation, another angle) with the SAME tool. Do not describe the model geometry yourself: say it is ready and how to tweak it.');
  lines.push('- OTHER MODELS (music tracks, lip-sync avatars, video translation/dubbing, upscalers, background removal, moderation…): generate_media(type:"music"|"utility"|"moderation"|"video"|"image", model?, prompt?, references?, input:{native variables}) — media_models(type) lists each model with its variables (field schema). Long jobs return {status:"in_progress", job_id}: the chat follows them live.');
  lines.push('- COST: use the model DEFAULT quality/resolution unless the user explicitly asks for more (quality:"max" / 4K / several references can cost several $ per image: the price hint above is per image); never send n>1 unless asked. The result reports cost_usd: mention it when it is above 0.5 $.');
  lines.push('- SEEING images costs a vision call: you do NOT need to see an attached image to pass it as a reference (generate_image/edit_image/generate_video take names). Call view_image(image:"<name|path|url>", question?) ONLY when the user asks about its content, when you must read text/errors from a screenshot, or when you need details to write a better prompt. If the user says to send the images as they are, never view them.');
  lines.push('- ATTACHMENTS of this turn are ALREADY staged on disk: each image part is followed by a text note with its name and local_path. NEVER search the filesystem, the repo or old history for them — just pass references:["<name>"] (or the local_path). Attachments of previous turns are listed by name in the conversation and stay available by name in this conversation.');
  lines.push('- You may pass any of those options by name (quality, aspect_ratio or size, resolution 1K/2K/4K, background:"transparent", output_format, seed, n, duration, first_frame/last_frame, generate_audio). Values the model lacks are coerced to the nearest supported one or dropped, and the result tells you (notes/ignored_options) — never refuse: call the tool and report what was used.');
  lines.push('- To use a DIFFERENT model: media_models(type:"image"|"video"|"tts"|"stt"|"music", query?) lists every model of the provider with its exact options and price; then pass model:"<id>". With only a provider (no model) the best one is chosen automatically (score/rank of the live catalog).');
  lines.push('- REFERENCES (edit, style, character, product): generate_image(references:[…]) accepts attachment names of this turn, their /tmp paths, data URLs, https URLs, repo paths (assets/x.png or /api/asset?path=…) and media:<id> of files generated before. Up to 16 (per-model max). edit_image is the same with a single reference. For video: first_frame / last_frame (image→video) and references (image/video/audio) when the model supports them.');
  lines.push('- STREAMING is on by default: images arrive with partial previews and videos report live progress in the chat; you do not need to poll. A video that is still rendering returns {status:"in_progress", job_id, status_url}: the panel shows it as it completes; to wait inside your turn use media_job(op:"wait", job_id) or generate_video(wait:true).');
  lines.push('- Every generated file is saved by the router (media_id + url, 30 days) and the panel keeps it in the gallery/history; to save into the repo use the result\'s data or media_job(op:"save").');
  if (catalogNote) lines.push('- Note: ' + catalogNote);
  return lines.join('\n');
}
export function compactModel(m) {
  return { id: m.id, type: m.type, caps: m.caps, options: m.options || null, price: priceHint(m) || null, free: !!m.free, score: m.score, rank: m.rank, stability: m.stability || undefined, voices: m.voices && m.voices.length ? m.voices.slice(0, 40) : undefined, vendor: m.vendor || undefined,
    /* v188 · variables nativas (resumen) · ruta · modo */ schema: schemaSummary(m) || undefined, route: m.route || undefined, execution: m.execution || undefined };
}
export default { loadCatalog, invalidateCatalog, byType, findModel, pickBest, scoreModel, coerceImage, coerceVideo, coerceGeneric, schemaSummary, resolveReference, resolveReferences, describeOptions, priceHint, promptSection, compactModel, normalizeModel, normProvider, isAuto, routerBase, splitDataUrl, dataUrlOf, nearestRatio, sizeToRatioRes, normResolution, normQuality, normVideoResolution, RATIOS, RES_TIERS, QUALITIES, OPENAI_IMAGE_OPTIONS, GEMINI_IMAGE_OPTIONS };
