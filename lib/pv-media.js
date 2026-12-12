// lib/pv-media.js — 🐲 Bytgon · v209 · VÍAS NUEVAS DE MEDIOS: imagen y vídeo con suscripción, gratis o muy baratos
// =====================================================================
// Cada adaptador sigue la documentación OFICIAL del servicio, leída el 16-nov-2026 (resumen en
// README_PROVEEDORES.md). Nada de rutas no oficiales.
//
//   IMAGEN   poe · nanogpt · minimax · byteplus (Seedream) · pollinations (gratis) · pollinations_key · aihorde (gratis) ·
//            bigmodel (CogView-3-Flash, gratis) · local_image (tu propio servidor, formato OpenAI)
//   VÍDEO    poe · byteplus (Seedance) · minimax · openrouter · xai · bigmodel (CogVideoX-Flash, gratis) · pollinations_key
//
// Contrato de un adaptador de imagen (el de lib/image-gen.js): ({ prompt, model, key, width, height, seed, refs[], env, timeoutMs })
//   → { base64, mime, model, url?, cost_usd?, notes?[] }
// Contrato de un adaptador de vídeo (lib/pv-video.js): ({ key, model, want:{prompt,duration,resolution,aspect_ratio,first_frame,
//   last_frame,seed,generate_audio}, waitMs, onProgress, env }) → { url, model, headers?, cost_usd?, notes?[] } | { status:'in_progress', job_id }
// Los errores llevan .status (HTTP) y un texto que el usuario entiende. Los hosts se pueden redirigir a un simulador SOLO a
// direcciones de bucle local (variables BYTGON_<ID>_BASE: para los bancos de pruebas).
// Sin dependencias. No importa lib/image-gen.js (es él quien importa esto).
// =====================================================================

export const PV_MEDIA_BUILD = '209.0';

/* ───── utilidades ───── */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOOP = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i;
/** Base del servicio: la oficial, salvo que BYTGON_<ID>_BASE apunte a un simulador en bucle local (bancos de pruebas). */
export function baseOf(id, official, env = process.env) { const v = env && env['BYTGON_' + String(id).toUpperCase() + '_BASE']; const sim = !!(v && LOOP.test(String(v))); return (sim ? String(v) : official).replace(/\/+$/, ''); }
/** ¿Hay algún servicio de medios redirigido a un simulador en bucle local? (solo en los bancos de pruebas) */
export const simMode = (env = process.env) => Object.entries(env || {}).some(([k, v]) => /^BYTGON_[A-Z_]+_BASE$/.test(k) && LOOP.test(String(v)));
export const isLocalBase = (base) => LOOP.test(String(base || '')) || /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(base || ''));
/* los bancos acortan las esperas de los sondeos (BYTGON_MEDIA_POLL_MS); en uso real, lo que pide cada documentación */
const pollMs = (ms, env = process.env) => { const v = Number(env && env.BYTGON_MEDIA_POLL_MS); return v > 0 && v < ms ? v : ms; };
async function jfetch(url, { method = 'GET', key = null, headers = {}, body = undefined, form = null, timeoutMs = 60000, auth = 'Bearer' } = {}) {
  const h = { Accept: 'application/json', ...(key ? { Authorization: (auth ? auth + ' ' : '') + key } : {}), ...headers };
  let payload; if (form) payload = form; else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  let r; try { r = await fetch(url, { method, headers: h, body: payload, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { const er = new Error(e && e.name === 'TimeoutError' ? 'el servicio no respondió a tiempo' : 'no se pudo conectar con el servicio (' + String((e && e.message) || e).slice(0, 80) + ')'); er.status = 0; er.network = true; throw er; }
  const txt = await r.text().catch(() => ''); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch {}
  return { ok: r.ok, status: r.status, j, txt, headers: r.headers };
}
/** Error legible a partir de una respuesta: { error:{message} } · { message } · { base_resp:{status_msg} } · { detail } · texto. */
function fail(label, r, extra = '') {
  const j = r.j || {}; const e0 = j.error;
  const msg = (e0 && (e0.message || (typeof e0 === 'string' ? e0 : ''))) || j.message || (j.base_resp && j.base_resp.status_msg) || j.detail || j.msg || String(r.txt || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200) || ('HTTP ' + r.status);
  const hint = r.status === 401 || r.status === 403 ? ' (la key no vale o no tiene permiso)' : r.status === 402 ? ' (sin saldo, puntos o cuota)' : r.status === 429 ? ' (límite de peticiones o de cuota alcanzado)' : '';
  const e = new Error(`${label} [${r.status}]: ${String(msg).slice(0, 300)}${hint}${extra}`); e.status = r.status; e.code = (e0 && (e0.code || e0.type)) || j.code || null; return e;
}
const splitData = (u) => { const m = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/s.exec(String(u || '')); return m ? { mime: m[1], base64: m[2].replace(/\s+/g, '') } : null; };
const mimeOfB64 = (b) => (b.startsWith('iVBOR') ? 'image/png' : b.startsWith('/9j/') ? 'image/jpeg' : b.startsWith('UklGR') ? 'image/webp' : b.startsWith('R0lGOD') ? 'image/gif' : 'image/png');
/** ¿Se puede descargar esa dirección de resultado? Solo https hacia un host público. Las de bucle local o red privada se aceptan
 *  únicamente cuando el propio servicio está en bucle local (un simulador de los bancos o tu servidor de imágenes): así una respuesta
 *  manipulada no puede hacer que el servidor lea direcciones internas. */
export function safeResultUrl(url, { local = false } = {}) {
  let u; try { u = new URL(String(url || '')); } catch { return false; }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const priv = host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host);
  if (priv) return !!local && (u.protocol === 'http:' || u.protocol === 'https:');
  return u.protocol === 'https:';
}
/** Descarga una imagen (o lee un data URL) → { base64, mime }. */
async function grab(url, { headers = {}, timeoutMs = 60000, label = 'el servicio', local = false } = {}) {
  const d = splitData(url); if (d) return d;
  if (!safeResultUrl(url, { local })) throw new Error(label + ' devolvió una dirección de resultado que no se puede descargar con seguridad');
  let r; try { r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) }); } catch (e) { throw new Error('no se pudo descargar el resultado de ' + label); }
  if (!r.ok) { const e = new Error(`${label}: la descarga del resultado dio ${r.status}`); e.status = r.status; throw e; }
  const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 200) throw new Error(label + ' devolvió un archivo vacío');
  const ct = (r.headers.get('content-type') || '').split(';')[0]; return { base64: buf.toString('base64'), mime: /^image\//.test(ct) ? ct : mimeOfB64(buf.toString('base64', 0, 12)) };
}
/** Saca la primera imagen de una respuesta de formato OpenAI: data[0].b64_json | data[0].url. */
async function firstImage(j, label, { headers = {}, local = false } = {}) {
  const d = j && Array.isArray(j.data) ? j.data[0] : null; if (!d) throw new Error(label + ' respondió sin imagen');
  if (d.b64_json) { const b = String(d.b64_json).replace(/^data:[^,]+,/, ''); return { base64: b, mime: d.media_type || mimeOfB64(b.slice(0, 12)), url: null }; }
  if (d.url) { const g = await grab(d.url, { headers, label, local }); return { ...g, url: d.url }; }
  throw new Error(label + ' respondió sin imagen');
}
const snap = (n, step = 16) => Math.max(step, Math.round(n / step) * step);
const RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9'];
const ratioVal = (r) => { const m = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/.exec(String(r || '')); return m ? Number(m[1]) / Number(m[2]) : null; };
export function nearestRatio(w, h, allowed = RATIOS) { const v = (Number(w) || 1) / (Number(h) || 1); let best = allowed[0], bd = Infinity; for (const a of allowed) { const d = Math.abs(Math.log((ratioVal(a) || 1) / v)); if (d < bd) { bd = d; best = a; } } return best; }
/** Lo que pide el agente para un vídeo → proporción entre las admitidas. */
function ratioOfWant(want, allowed = RATIOS) { const a = String((want && want.aspect_ratio) || '').trim(); if (a && allowed.includes(a)) return a; const v = ratioVal(a); if (v) return nearestRatio(v, 1, allowed); return allowed.includes('16:9') ? '16:9' : allowed[0]; }
const secsOf = (want, { min = 2, max = 15, def = 5, only = null } = {}) => { let s = Math.round(Number(want && want.duration) || def); s = Math.min(max, Math.max(min, s)); if (only) s = only.reduce((b, x) => (Math.abs(x - s) < Math.abs(b - s) ? x : b), only[0]); return s; };
const resOf = (want, allowed, def) => { const r = String((want && want.resolution) || '').toLowerCase(); const hit = allowed.find((x) => x.toLowerCase() === r); return hit || def; };
/** Sondeo genérico: fn() → { done, fail?, value?, progress?, status? }. Devuelve value, o { pending:true } si se agota la espera. */
async function poll(fn, { waitMs = 240000, everyMs = 5000, onProgress = null, t0 = Date.now() } = {}) {
  let last = '';
  while (Date.now() - t0 < waitMs) {
    await sleep(Math.min(everyMs, Math.max(50, waitMs - (Date.now() - t0))));
    let s; try { s = await fn(); } catch (e) { if (e && [400, 401, 402, 403, 404].includes(e.status)) throw e; continue; }
    const sig = String(s.status || '') + '|' + (s.progress ?? '');
    if (sig !== last && onProgress) { last = sig; try { onProgress({ status: s.status || (s.done ? 'completed' : 'in_progress'), progress: s.progress ?? null, elapsed_s: Math.round((Date.now() - t0) / 1000) }); } catch {} }
    if (s.fail) { const e = new Error(String(s.fail).slice(0, 300)); e.status = 422; throw e; }
    if (s.done) return s.value;
  }
  return { pending: true };
}
/** Primer fotograma como data URL o URL (lo que venga). */
const frameOf = (want) => { const f = want && want.first_frame; return f ? String(typeof f === 'object' ? (f.url || f.data_url || '') : f) : ''; };

/* ───── tarifas publicadas (para estimar el coste cuando el servicio no lo devuelve) · 16-nov-2026 ───── */
const PRICE_IMG = { 'dola-seedream-5-5-261028': 0.02, 'dola-seedream-5-0-flash-260915': 0.018, 'dola-seedream-5-0-pro-260628': 0.045, 'seedream-5-0-lite-260128': 0.035, 'seedream-4-5-251128': 0.04, 'seedream-4-0-250828': 0.03,
  'black-forest-labs/flux.1-schnell': 0.002, 'tongyi-mai/z-image-turbo': 0.004, 'black-forest-labs/flux.2-klein-4b': 0.005, 'black-forest-labs/flux.1.1-pro': 0.03, 'black-forest-labs/flux.1-kontext-pro': 0.03 };
/* vídeo de BytePlus: $ por millón de tokens; tokens = segundos × ancho × alto × fps / 1024 */
const ARK_PER_M = { 'dreamina-seedance-2-5-260628': 10.7, 'dreamina-seedance-2-5-flash-261115': 7.0, 'dreamina-seedance-2-0-260128': 7.0, 'dreamina-seedance-2-0-fast-260128': 5.6, 'dreamina-seedance-2-0-mini-260615': 3.5, 'seedance-1-0-pro-250528': 2.5, 'seedance-1-0-pro-fast-251015': 1.0 };
const RES_PX = { '480p': [854, 480], '720p': [1280, 720], '1080p': [1920, 1080], '4k': [3840, 2160] };

/* ═════════════════════ IMAGEN ═════════════════════ */
/* Entradas para IMAGE_PROVIDERS_REG (lib/image-gen.js). `text` = proveedor de chat al que pertenece (para saber de qué bolsillo sale);
   `freeModel` = modelo sin coste según la tarifa oficial; `noKey` = funciona sin key; `price` = pista de precio para las opciones. */
export const IMAGE = {
  poe: { label: 'Poe · tu suscripción', icon: '🟣', i2i: true, avatar: false, text: 'poe', aliases: ['poe', 'poe_api_key', 'POE_API_KEY'], envs: ['POE_API_KEY'],
    models: ['gpt-image-2', 'nano-banana-pro', 'seedream-4.0', 'seedream-5.0-lite', 'dreamina-3.1', 'flux-2-pro', 'flux-2-turbo', 'ideogram-v3', 'grok-imagine-image', 'z-image-lightning', 'gpt-image-1.5', 'flux-kontext-pro', 'seededit-3.0'], i2iModel: 'flux-kontext-pro',
    key_url: 'https://poe.com/api/keys', caps: ['generate', 'edit'], price: 'puntos de tu suscripción', note: 'Gasta los puntos de tu suscripción de Poe. Incluye los modelos de ByteDance (Seedream, Dreamina), GPT Image, Nano Banana, FLUX e Ideogram.' },
  nanogpt: { label: 'NanoGPT · tu suscripción', icon: '🟢', i2i: true, avatar: false, text: 'nanogpt', aliases: ['nanogpt', 'nanogpt_api_key', 'NANOGPT_API_KEY'], envs: ['NANOGPT_API_KEY'],
    models: ['flux-2-turbo', 'minimax-h3-image', 'hidream', 'flux-kontext'], i2iModel: 'flux-2-turbo-image-to-image', key_url: 'https://nano-gpt.com/api', caps: ['generate', 'edit'], price: 'hasta 100 imágenes al día con la suscripción',
    note: 'La suscripción incluye hasta 100 imágenes al día en sus modelos incluidos; fuera de ella, pago por imagen.' },
  minimax: { label: 'MiniMax', icon: '🟠', i2i: false, avatar: false, text: 'minimax', aliases: ['minimax', 'minimax_api_key', 'MINIMAX_API_KEY'], envs: ['MINIMAX_API_KEY'],
    models: ['MiniMax-H3-Image', 'MiniMax-H3-Image-Highspeed'], key_url: 'https://platform.minimax.io/user-center/basic-information/interface-key', caps: ['generate'], price: 'cuota semanal del M Plan, o ~0,02 $',
    note: 'Con el M Plan, las imágenes salen de la cuota semanal de tu suscripción; con key de pago por uso, unos 0,02 $ por imagen.' },
  byteplus: { label: 'BytePlus · Seedream (ByteDance)', icon: '🎞️', i2i: true, avatar: false, aliases: ['byteplus', 'ark', 'ark_api_key', 'ARK_API_KEY', 'BYTEPLUS_API_KEY'], envs: ['ARK_API_KEY', 'BYTEPLUS_API_KEY'],
    models: ['dola-seedream-5-0-flash-260915', 'dola-seedream-5-5-261028', 'dola-seedream-5-0-pro-260628', 'seedream-5-0-lite-260128', 'seedream-4-5-251128', 'seedream-4-0-250828'], i2iModel: 'dola-seedream-5-5-261028',
    key_url: 'https://console.byteplus.com/ark/region:ark+ap-southeast-1/apiKey', caps: ['generate', 'edit'], price: 'desde 0,018 $ por imagen', note: 'La API oficial de ByteDance fuera de China. Seedream 5: hasta 10 imágenes de referencia.' },
  pollinations_key: { label: 'Pollinations · con tu clave', icon: '🌸', i2i: true, avatar: false, aliases: ['pollinations', 'pollinations_api_key', 'POLLINATIONS_API_KEY'], envs: ['POLLINATIONS_API_KEY'],
    models: ['tongyi-mai/z-image-turbo', 'black-forest-labs/flux.1-schnell', 'black-forest-labs/flux.2-klein-4b', 'black-forest-labs/flux.1.1-pro', 'black-forest-labs/flux.1-kontext-pro'], i2iModel: 'black-forest-labs/flux.2-klein-4b',
    key_url: 'https://enter.pollinations.ai', caps: ['generate', 'edit'], price: 'desde 0,002 $ por imagen', note: 'De lo más barato que hay: 0,002–0,005 $ por imagen, sin logotipo. Al darte de alta regalan un saldo inicial por completar unas misiones.' },
  aihorde: { label: 'AI Horde (gratis)', icon: '🐎', i2i: true, avatar: false, free: true, noKey: true, aliases: ['aihorde', 'aihorde_api_key', 'AIHORDE_API_KEY'], envs: ['AIHORDE_API_KEY'],
    models: ['Z-Image-Turbo', 'Flux.1-Schnell fp8 (Compact)', 'AlbedoBase XL 3.1', 'SDXL 1.0'], key_url: 'https://aihorde.net/register', caps: ['generate', 'edit'], price: 'gratis',
    note: 'Red de voluntarios: gratis y sin registro, pero con cola (de segundos a minutos) y tamaño contenido. Con una clave gratuita propia tienes más prioridad y tus imágenes no se comparten.' },
  bigmodel: { label: 'BigModel · CogView (gratis)', icon: '🧠', i2i: false, avatar: false, free: true, freeModel: 'cogview-3-flash', aliases: ['bigmodel', 'zhipu', 'bigmodel_api_key', 'BIGMODEL_API_KEY', 'ZHIPU_API_KEY'], envs: ['BIGMODEL_API_KEY', 'ZHIPU_API_KEY'],
    models: ['cogview-3-flash', 'cogview-4', 'glm-image'], key_url: 'https://open.bigmodel.cn/usercenter/apikeys', caps: ['generate'], price: 'gratis con cogview-3-flash',
    note: 'Plataforma china de Zhipu: su modelo cogview-3-flash es gratuito por API. Las imágenes llevan marca de agua por defecto.' },
  local_image: { label: 'Tu propio servidor de imágenes', icon: '🖥️', i2i: false, avatar: false, free: true, freeRoute: true, needsBase: 'BYTGON_IMAGE_BASE_URL', aliases: ['local_image', 'BYTGON_IMAGE_API_KEY'], envs: ['BYTGON_IMAGE_API_KEY'],
    models: [], key_url: '', caps: ['generate'], price: 'tu equipo', note: 'LocalAI, stable-diffusion.cpp (sd-server) o cualquier servidor con el formato de imágenes de OpenAI. Pon su dirección en BYTGON_IMAGE_BASE_URL.' },
};

/** POST {base}/images/generations en formato OpenAI y primera imagen de la respuesta. */
async function openaiLike({ label, base, key, body, headers = {}, timeoutMs = 180000 }) {
  const r = await jfetch(base + '/images/generations', { method: 'POST', key, headers, body, timeoutMs });
  if (!r.ok) throw fail(label, r);
  return { img: await firstImage(r.j, label, { local: isLocalBase(base) }), raw: r.j };   /* resultados en bucle local solo si el propio servicio lo está */
}
/** Saca una imagen (o un vídeo) de una respuesta de chat cuyo formato no está documentado: partes image_url, adjuntos, Markdown o una URL suelta. */
export function mediaFromChat(j, kind = 'image') {
  const out = []; const push = (u) => { if (u && typeof u === 'string' && (/^https?:\/\//i.test(u) || /^data:/i.test(u)) && !out.includes(u)) out.push(u); };
  const scan = (t) => {
    for (const m of t.matchAll(/!\[[^\]]*\]\((https?:\/\/[^)\s]+|data:[^)\s]+)\)/g)) push(m[1]);
    for (const m of t.matchAll(/\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/g)) push(m[1]);
    for (const m of t.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) push(m[0]);
  };
  const msg = j && j.choices && j.choices[0] && j.choices[0].message;
  if (msg) {
    for (const a of [].concat(msg.attachments || [], msg.images || [], msg.files || [])) push(typeof a === 'string' ? a : (a && (a.url || (a.image_url && (a.image_url.url || a.image_url)) || (a.b64_json && ('data:image/png;base64,' + a.b64_json)))));
    const c = msg.content;
    if (Array.isArray(c)) { for (const p of c) { if (!p) continue; if (p.type === 'image_url' || p.type === 'video_url' || p.type === 'file') push((p.image_url && (p.image_url.url || p.image_url)) || (p.video_url && (p.video_url.url || p.video_url)) || (p.file && p.file.url) || p.url); else if (typeof p.text === 'string') scan(p.text); } }
    else if (typeof c === 'string') scan(c);
  }
  for (const o of (j && Array.isArray(j.output) ? j.output : [])) for (const p of (o && Array.isArray(o.content) ? o.content : [])) { if (p && (p.type === 'output_image' || p.type === 'image')) push(p.image_url || p.url); else if (p && typeof p.text === 'string') scan(p.text); }
  const ext = kind === 'video' ? /\.(mp4|webm|mov)(\?|$)/i : /\.(png|jpe?g|webp|gif|avif)(\?|$)/i;
  return out.find((u) => /^data:/.test(u) || ext.test(u)) || out[0] || null;
}

export const IMAGE_ADAPTERS = {
  /* Poe · API compatible con OpenAI (https://creator.poe.com/docs/external-applications/openai-compatible-api): los bots de imagen se llaman
     por chat con stream:false y los parámetros del bot van como campos sueltos del cuerpo (lo que el SDK llama extra_body). La
     documentación no fija cómo vuelve el archivo: se busca en partes, adjuntos, Markdown o una URL del texto. */
  async poe({ prompt, model, key, width = 1024, height = 1024, refs = [], env, timeoutMs = 240000 }) {
    const base = baseOf('poe', 'https://api.poe.com/v1', env); const mdl = model || 'gpt-image-2';
    const content = refs.length ? [{ type: 'text', text: prompt }, ...refs.slice(0, 4).map((u) => ({ type: 'image_url', image_url: { url: u } }))] : prompt;
    const ar = nearestRatio(width, height, ['1:1', '16:9', '9:16', '4:3', '3:4']);
    const r = await jfetch(base + '/chat/completions', { method: 'POST', key, timeoutMs, body: { model: mdl, messages: [{ role: 'user', content }], stream: false, aspect: ar, aspect_ratio: ar } });
    if (!r.ok) throw fail('Poe', r);
    const u = mediaFromChat(r.j, 'image');
    if (!u) { const c0 = r.j && r.j.choices && r.j.choices[0] && r.j.choices[0].message && r.j.choices[0].message.content; const t = (typeof c0 === 'string' ? c0 : '').slice(0, 200); const e = new Error('Poe respondió sin imagen' + (t ? ': «' + t + '»' : '') + '. ¿Es un modelo de imagen? (por ejemplo gpt-image-2, seedream-4.0, flux-2-pro)'); e.status = 502; throw e; }
    const g = await grab(u, { label: 'Poe', local: LOOP.test(base) });
    return { ...g, url: /^https?:/.test(u) ? u : null, model: mdl, notes: ['Ha salido de los puntos de tu suscripción de Poe.'] };
  },
  /* NanoGPT · POST https://api.nano-gpt.com/v1/images/generations (formato OpenAI; b64_json por defecto; imageDataUrl(s) para referencias) */
  async nanogpt({ prompt, model, key, width = 1024, height = 1024, refs = [], env, timeoutMs = 180000 }) {
    const base = baseOf('nanogpt', 'https://api.nano-gpt.com/v1', env); const mdl = model || (refs.length ? 'flux-2-turbo-image-to-image' : 'flux-2-turbo');
    const body = { model: mdl, prompt, n: 1, size: `${snap(width, 8)}x${snap(height, 8)}`, response_format: 'b64_json', ...(refs.length === 1 ? { imageDataUrl: refs[0] } : refs.length ? { imageDataUrls: refs.slice(0, 6) } : {}) };
    const { img } = await openaiLike({ label: 'NanoGPT', base, key, body, timeoutMs });
    return { ...img, model: mdl };
  },
  /* MiniMax · POST https://api.minimax.io/v1/images/generations (MiniMax-H3-Image; respuesta data[].url | b64_json). Síncrono y NO idempotente. */
  async minimax({ prompt, model, key, width = 1024, height = 1024, env, timeoutMs = 600000 }) {
    const base = baseOf('minimax', 'https://api.minimax.io', env); const mdl = model || 'MiniMax-H3-Image';
    const { img } = await openaiLike({ label: 'MiniMax', base: base + '/v1', key, body: { model: mdl, prompt, n: 1, size: `${snap(width)}x${snap(height)}`, response_format: 'b64_json' }, timeoutMs });
    return { ...img, model: mdl };
  },
  /* BytePlus ModelArk · POST {ark}/images/generations (Seedream). `image` = URL o data URI, hasta 10; el tamaño en píxeles no baja de 1280×720. */
  async byteplus({ prompt, model, key, width = 1024, height = 1024, refs = [], want = null, env, timeoutMs = 180000 }) {
    const base = baseOf('byteplus', 'https://ark.ap-southeast.bytepluses.com/api/v3', env); const mdl = model || (refs.length ? 'dola-seedream-5-5-261028' : 'dola-seedream-5-0-flash-260915');
    let w = Number(width) || 1024, h = Number(height) || 1024; const minPx = 1280 * 720; if (w * h < minPx) { const k = Math.sqrt(minPx / (w * h)); w = Math.ceil(w * k); h = Math.ceil(h * k); }
    const body = { model: mdl, prompt, size: `${snap(w)}x${snap(h)}`, response_format: 'b64_json', watermark: false, ...(want && want.transparent ? { background: 'transparent', output_format: 'png' } : {}), ...(refs.length ? { image: refs.length === 1 ? refs[0] : refs.slice(0, 10) } : {}) };
    const { img, raw } = await openaiLike({ label: 'BytePlus', base, key, body, timeoutMs });
    const cost = PRICE_IMG[mdl] != null ? PRICE_IMG[mdl] + (mdl === 'dola-seedream-5-5-261028' ? 0.008 * refs.length : 0) : undefined;
    return { ...img, model: (raw && raw.model) || mdl, ...(cost != null ? { cost_usd: Math.round(cost * 1e4) / 1e4, notes: ['Coste estimado con la tarifa publicada por BytePlus el 16-nov-2026.'] } : {}) };
  },
  /* Pollinations «Classic» · sin key (https://github.com/pollinations/pollinations/blob/master/APIDOCS.md): un modelo, 768×768 de área como
     máximo, JPEG con un logotipo pequeño y una imagen cada 45 s por IP (402 + Retry-After al pasarse). */
  async pollinations({ prompt, width = 768, height = 768, seed, env, timeoutMs = 120000 }) {
    const base = baseOf('pollinations', 'https://image.pollinations.ai', env);
    let w = Number(width) || 768, h = Number(height) || 768; const k = Math.sqrt((768 * 768) / (w * h)); if (k < 1) { w = Math.floor((w * k) / 8) * 8; h = Math.floor((h * k) / 8) * 8; }
    const u = base + '/prompt/' + encodeURIComponent(String(prompt).slice(0, 1500)) + '?width=' + w + '&height=' + h + (seed != null && seed !== '' ? '&seed=' + encodeURIComponent(seed) : '');
    const t0 = Date.now();
    for (let attempt = 0; attempt < 2; attempt++) {
      let r; try { r = await fetch(u, { headers: { Accept: 'image/*' }, signal: AbortSignal.timeout(timeoutMs) }); } catch { throw new Error('Pollinations no respondió a tiempo'); }
      if (r.status === 402 || r.status === 429) {
        const ra = Math.max(1, Number(r.headers.get('retry-after')) || 45);
        if (attempt === 0 && ra <= 50 && Date.now() - t0 + ra * 1000 < timeoutMs) { await sleep(pollMs(ra * 1000 + 500, env)); continue; }
        const e = new Error(`La vía gratuita de Pollinations admite una imagen cada 45 segundos: vuelve a intentarlo en ${ra} s (o conecta una clave de Pollinations: desde 0,002 $ por imagen).`); e.status = r.status; e.code = 'rate'; e.retryAfter = ra; throw e;
      }
      if (!r.ok) { const e = new Error('Pollinations [' + r.status + ']'); e.status = r.status; throw e; }
      const ct = (r.headers.get('content-type') || '').split(';')[0]; const buf = Buffer.from(await r.arrayBuffer());
      if (!/^image\//.test(ct) || buf.length < 256) throw new Error('Pollinations no devolvió una imagen');
      return { base64: buf.toString('base64'), mime: ct, model: 'sana', notes: ['Vía gratuita de Pollinations: un solo modelo, 768×768 como máximo y un pequeño logotipo en la esquina.'] };
    }
    throw new Error('Pollinations: sin hueco');
  },
  /* Pollinations con clave · https://gen.pollinations.ai/v1/images/generations (formato OpenAI) y /v1/images/edits (multipart) */
  async pollinations_key({ prompt, model, key, width = 1024, height = 1024, refs = [], env, timeoutMs = 180000 }) {
    const base = baseOf('pollinations_key', 'https://gen.pollinations.ai/v1', env); const mdl = model || (refs.length ? 'black-forest-labs/flux.2-klein-4b' : 'tongyi-mai/z-image-turbo');
    let img;
    if (refs.length) {
      const form = new FormData(); form.set('prompt', prompt); form.set('model', mdl);
      refs.slice(0, 5).forEach((u, i) => { const d = splitData(u); if (d) form.append('image', new Blob([Buffer.from(d.base64, 'base64')], { type: d.mime }), 'ref' + i + '.' + (d.mime.split('/')[1] || 'png')); });
      const r = await jfetch(base + '/images/edits', { method: 'POST', key, form, timeoutMs }); if (!r.ok) throw fail('Pollinations', r);
      img = await firstImage(r.j, 'Pollinations', { local: LOOP.test(base) });
    } else ({ img } = await openaiLike({ label: 'Pollinations', base, key, body: { model: mdl, prompt, size: `${snap(width, 8)}x${snap(height, 8)}`, response_format: 'b64_json' }, timeoutMs }));
    return { ...img, model: mdl, ...(PRICE_IMG[mdl] != null ? { cost_usd: PRICE_IMG[mdl], notes: ['Coste según el catálogo público de Pollinations (1 Pollen ≈ 1 $).'] } : {}) };
  },
  /* AI Horde · POST /api/v2/generate/async → GET /generate/check/{id} → GET /generate/status/{id} (https://aihorde.net/api). Clave anónima 0000000000. */
  async aihorde({ prompt, model, key, width = 768, height = 768, seed, refs = [], env, timeoutMs = 200000 }) {
    const base = baseOf('aihorde', 'https://aihorde.net/api/v2', env); const anon = !key; const apikey = key || '0000000000';
    const H = { apikey, 'Client-Agent': 'bytgon:209:https://bytgon.com' };
    /* sin kudos el servidor acota el tamaño (576–1024 según la cola): se pide lo razonable y se le deja rebajar */
    let w = Math.min(1024, Number(width) || 768), h = Math.min(1024, Number(height) || 768); const k = Math.sqrt((768 * 768) / (w * h)); if (k < 1) { w *= k; h *= k; } w = snap(w, 64); h = snap(h, 64);
    const models = model && model !== IMAGE.aihorde.models[0] ? [model] : IMAGE.aihorde.models; const turbo = /turbo|schnell|lightning|lcm/i.test(models[0]);
    const ref = refs.length ? splitData(refs[0]) : null;
    const body = { prompt: String(prompt).slice(0, 1000), models, nsfw: false, censor_nsfw: true, r2: true, shared: anon, slow_workers: true, allow_downgrade: true,
      params: { width: w, height: h, steps: turbo ? 8 : 24, n: 1, ...(turbo ? { cfg_scale: 1 } : {}), ...(seed != null && seed !== '' ? { seed: String(seed) } : {}) }, ...(ref ? { source_image: ref.base64, source_processing: 'img2img' } : {}) };
    const c = await jfetch(base + '/generate/async', { method: 'POST', headers: H, body, timeoutMs: 40000 });
    if (!c.ok || !c.j || !c.j.id) throw fail('AI Horde', c, anon && c.status === 429 ? ' Con una clave gratuita propia (aihorde.net/register) no compartes el cupo anónimo.' : '');
    const id = c.j.id; const t0 = Date.now(); let wait = null; let done = false;
    while (Date.now() - t0 < timeoutMs - 12000) {
      await sleep(pollMs(4000, env));
      const s = await jfetch(base + '/generate/check/' + encodeURIComponent(id), { headers: H, timeoutMs: 20000 }).catch(() => null); if (!s || !s.ok) continue;
      wait = s.j.wait_time; if (s.j.faulted) throw new Error('AI Horde: la generación falló en el voluntario'); if (s.j.is_possible === false) throw new Error('AI Horde: ahora mismo ningún voluntario sirve ese modelo y tamaño');
      if (s.j.done) { done = true; break; }
    }
    const st = done ? await jfetch(base + '/generate/status/' + encodeURIComponent(id), { headers: H, timeoutMs: 30000 }) : null;
    const gen = st && st.ok && st.j && Array.isArray(st.j.generations) ? st.j.generations[0] : null;
    if (!gen || !gen.img) { try { await jfetch(base + '/generate/status/' + encodeURIComponent(id), { method: 'DELETE', headers: H, timeoutMs: 8000 }); } catch {} const e = new Error('AI Horde: la cola va lenta' + (wait ? ` (espera estimada ${wait} s)` : '') + '. Prueba más tarde o usa otra vía.'); e.status = 504; throw e; }
    if (gen.censored) throw new Error('AI Horde: la imagen fue censurada por su filtro');
    const g = /^https?:/.test(gen.img) ? await grab(gen.img, { label: 'AI Horde', local: LOOP.test(base) }) : { base64: gen.img, mime: 'image/webp' };
    return { ...g, model: gen.model || models[0], cost_usd: 0, notes: [anon ? 'Hecha gratis en la red de voluntarios AI Horde con la clave anónima: la imagen se comparte con el conjunto de datos abierto LAION. Con una clave gratuita propia no se comparte.' : 'Hecha gratis en la red de voluntarios AI Horde.'] };
  },
  /* BigModel (Zhipu) · POST https://open.bigmodel.cn/api/paas/v4/images/generations → data[].url (síncrono; cogview-3-flash es gratuito) */
  async bigmodel({ prompt, model, key, width = 1024, height = 1024, env, timeoutMs = 120000 }) {
    const base = baseOf('bigmodel', 'https://open.bigmodel.cn/api/paas/v4', env); const mdl = model || 'cogview-3-flash';
    const SIZES = ['1024x1024', '768x1344', '864x1152', '1344x768', '1152x864', '1440x720', '720x1440'];
    const v = (Number(width) || 1) / (Number(height) || 1); const rOf = (s) => { const [a, c] = s.split('x').map(Number); return a / c; };
    const size = SIZES.reduce((b, s) => (Math.abs(Math.log(rOf(s) / v)) < Math.abs(Math.log(rOf(b) / v)) ? s : b), SIZES[0]);
    const { img } = await openaiLike({ label: 'BigModel', base, key, body: { model: mdl, prompt: String(prompt).slice(0, 1000), size }, timeoutMs });
    return { ...img, model: mdl, ...(mdl === 'cogview-3-flash' ? { cost_usd: 0, notes: ['cogview-3-flash es gratuito en BigModel. Lleva la marca de agua que esa plataforma pone por defecto.'] } : {}) };
  },
  /* Tu propio servidor (LocalAI, sd-server de stable-diffusion.cpp…): formato de imágenes de OpenAI en BYTGON_IMAGE_BASE_URL */
  async local_image({ prompt, model, key, width = 1024, height = 1024, env = process.env, timeoutMs = 600000 }) {
    const base = String((env && env.BYTGON_IMAGE_BASE_URL) || '').replace(/\/+$/, ''); if (!/^https?:\/\//i.test(base)) throw new Error('Falta la dirección de tu servidor de imágenes (BYTGON_IMAGE_BASE_URL).');
    const mdl = model || (env && env.BYTGON_IMAGE_MODEL) || undefined;
    const { img } = await openaiLike({ label: 'Tu servidor de imágenes', base, key: key && key !== 'local' && key !== 'free' ? key : null, body: { ...(mdl ? { model: mdl } : {}), prompt, n: 1, size: `${snap(width, 8)}x${snap(height, 8)}`, response_format: 'b64_json' }, timeoutMs });
    return { ...img, model: mdl || 'local', cost_usd: 0 };
  },
};

/* ═════════════════════ VÍDEO ═════════════════════ */
export const VIDEO = {
  poe: { label: 'Poe · tu suscripción', text: 'poe', aliases: ['poe', 'POE_API_KEY'], envs: ['POE_API_KEY'], def: 'veo-3.1-fast', i2v: true, i2vModel: 'veo-3.1-fast',
    models: ['veo-3.1-fast', 'veo-3.1-lite', 'veo-3.1', 'kling-v3-pro', 'kling-2.6-pro', 'kling-o3', 'runway-gen-4.5', 'grok-imagine-video'], price: 'puntos de tu suscripción' },
  minimax: { label: 'MiniMax', text: 'minimax', aliases: ['minimax', 'MINIMAX_API_KEY'], envs: ['MINIMAX_API_KEY'], def: 'MiniMax-H3-Lite', i2v: true,
    models: ['MiniMax-H3-Lite', 'MiniMax-H3', 'MiniMax-H3-Highspeed', 'MiniMax-H3-Max'], price: 'cuota del M Plan (planes Explore y Build), o ~0,04 $ por segundo' },
  byteplus: { label: 'BytePlus · Seedance (ByteDance)', aliases: ['byteplus', 'ark', 'ARK_API_KEY', 'BYTEPLUS_API_KEY'], envs: ['ARK_API_KEY', 'BYTEPLUS_API_KEY'], def: 'seedance-1-0-pro-fast-251015', i2v: true,
    models: ['seedance-1-0-pro-fast-251015', 'seedance-1-0-pro-250528', 'dreamina-seedance-2-0-mini-260615', 'dreamina-seedance-2-0-fast-260128', 'dreamina-seedance-2-0-260128', 'dreamina-seedance-2-5-flash-261115', 'dreamina-seedance-2-5-260628'], price: 'desde 0,10 $ por 5 s en 720p' },
  xai: { label: 'xAI · Grok Imagine', text: 'xai', aliases: ['xai', 'XAI_API_KEY'], envs: ['XAI_API_KEY'], def: 'grok-imagine-video-1.5-lite', i2v: false,
    models: ['grok-imagine-video-1.5-lite', 'grok-imagine-video', 'grok-imagine-video-1.5'], price: 'desde 0,02 $ por segundo' },
  openrouter: { label: 'OpenRouter', text: 'openrouter', aliases: ['openrouter', 'OPENROUTER_API_KEY'], envs: ['OPENROUTER_API_KEY'], def: 'bytedance/seedance-2.0', i2v: true,
    models: ['bytedance/seedance-2.0', 'google/veo-3.1', 'alibaba/wan-2.7'], price: 'créditos de tu cuenta de OpenRouter' },
  pollinations_key: { label: 'Pollinations · con tu clave', aliases: ['pollinations', 'POLLINATIONS_API_KEY'], envs: ['POLLINATIONS_API_KEY'], def: 'google/veo-3.1-fast', i2v: false, models: ['google/veo-3.1-fast'], price: 'saldo de pago de Pollinations' },
  bigmodel: { label: 'BigModel · CogVideoX (gratis)', aliases: ['bigmodel', 'BIGMODEL_API_KEY', 'ZHIPU_API_KEY'], envs: ['BIGMODEL_API_KEY', 'ZHIPU_API_KEY'], def: 'cogvideox-flash', freeModel: 'cogvideox-flash', i2v: true,
    models: ['cogvideox-flash', 'cogvideox-3'], price: 'gratis con cogvideox-flash' },
};

export const VIDEO_ADAPTERS = {
  /* Poe · POST /v1/videos → GET /v1/videos/{id} (cada 5 s) → GET /v1/videos/{id}/content (https://creator.poe.com/api-reference/createVideo) */
  async poe({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('poe', 'https://api.poe.com/v1', env); const mdl = model || VIDEO.poe.def; const H = { Authorization: 'Bearer ' + key };
    const ar = ratioOfWant(want, ['16:9', '9:16']); const hi = /1080/.test(String(want.resolution || '')); const size = ar === '9:16' ? (hi ? '1080x1920' : '720x1280') : (hi ? '1920x1080' : '1280x720');
    const body = { model: mdl, prompt: want.prompt, seconds: secsOf(want, { only: [4, 6, 8], def: 6 }), size };
    const ff = frameOf(want); if (ff) { const d = splitData(ff) || (/^https?:/.test(ff) ? await grab(ff, { label: 'la imagen de partida', local: LOOP.test(base) }) : null); if (d) body.input_image = d.base64; }
    const c = await jfetch(base + '/videos', { method: 'POST', key, body, timeoutMs: 60000 }); if (!c.ok || !c.j || !c.j.id) throw fail('Poe', c);
    const id = c.j.id;
    const v = await poll(async () => { const s = await jfetch(base + '/videos/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('Poe', s); const st = String(s.j.status || ''); return { status: st, progress: s.j.progress, done: st === 'completed', fail: st === 'failed' ? ('Poe: ' + ((s.j.error && (s.j.error.message || s.j.error.code)) || 'la generación falló')) : null, value: s.j }; }, { waitMs, everyMs: pollMs(5000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'poe:' + id, model: mdl, note: 'El vídeo sigue generándose en Poe. Vuelve a pedirlo en unos minutos.' };
    return { url: base + '/videos/' + encodeURIComponent(id) + '/content', headers: H, model: v.model || mdl, notes: ['Ha salido de los puntos de tu suscripción de Poe.'] };
  },
  /* MiniMax · POST /v2/video_generation → { task_id } · GET /v2/query/video_generation/{task_id} → { task:{ status, content:{ url } } } */
  async minimax({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('minimax', 'https://api.minimax.io', env); const mdl = model || VIDEO.minimax.def;
    const content = [{ type: 'text', text: want.prompt }]; const ff = frameOf(want); if (ff) content.push({ type: 'image_url', image_url: { url: ff }, role: 'first_frame' });
    const res = /2k|1080|1440/i.test(String(want.resolution || '')) ? '2K' : /480/.test(String(want.resolution || '')) ? '480P' : '768P';
    const c = await jfetch(base + '/v2/video_generation', { method: 'POST', key, body: { model: mdl, content, resolution: res, duration: secsOf(want, { min: 4, max: 15, def: 5 }) }, timeoutMs: 60000 });
    const id = c.j && (c.j.task_id || (c.j.task && c.j.task.id)); if (!c.ok || !id) throw fail('MiniMax', c);
    const v = await poll(async () => { const s = await jfetch(base + '/v2/query/video_generation/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('MiniMax', s); const t = s.j.task || s.j; const st = String(t.status || ''); return { status: st, done: st === 'succeeded', fail: (st === 'failed' || st === 'cancelled') ? ('MiniMax: ' + ((t.error && (t.error.message || t.error.code)) || 'la generación falló')) : null, value: t }; }, { waitMs, everyMs: pollMs(6000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'minimax:' + id, model: mdl };
    const url = v.content && (v.content.url || (Array.isArray(v.content) && v.content[0] && v.content[0].url)); if (!url) throw new Error('MiniMax terminó sin dirección de vídeo');
    return { url, model: v.model || mdl };
  },
  /* BytePlus ModelArk · POST {ark}/contents/generations/tasks → { id } · GET …/tasks/{id} → { status, content:{ video_url } } (Seedance) */
  async byteplus({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('byteplus', 'https://ark.ap-southeast.bytepluses.com/api/v3', env); const mdl = model || VIDEO.byteplus.def; const v1 = /^seedance-1/.test(mdl);
    const content = [{ type: 'text', text: want.prompt }]; const ff = frameOf(want); const lf = want.last_frame ? String(want.last_frame) : '';
    if (ff) content.push({ type: 'image_url', image_url: { url: ff }, ...(lf ? { role: 'first_frame' } : {}) }); if (ff && lf) content.push({ type: 'image_url', image_url: { url: lf }, role: 'last_frame' });
    const res = resOf(want, v1 ? ['480p', '720p', '1080p'] : ['480p', '720p', '1080p', '4k'], '720p'); const dur = secsOf(want, v1 ? { min: 2, max: 12, def: 5 } : { min: 4, max: 15, def: 5 });
    const ratio = ff && !v1 ? 'adaptive' : ratioOfWant(want, ['16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
    const body = { model: mdl, content, resolution: res, ratio, duration: dur, watermark: false, ...(want.seed != null && want.seed !== '' ? { seed: Number(want.seed) } : {}), ...(!v1 && want.generate_audio === false ? { generate_audio: false } : {}) };
    const c = await jfetch(base + '/contents/generations/tasks', { method: 'POST', key, body, timeoutMs: 60000 }); if (!c.ok || !c.j || !c.j.id) throw fail('BytePlus', c);
    const id = c.j.id;
    const v = await poll(async () => { const s = await jfetch(base + '/contents/generations/tasks/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('BytePlus', s); const st = String(s.j.status || ''); return { status: st, done: st === 'succeeded', fail: ['failed', 'cancelled', 'expired'].includes(st) ? ('BytePlus: ' + ((s.j.error && (s.j.error.message || s.j.error.code)) || 'la tarea terminó como ' + st)) : null, value: s.j }; }, { waitMs, everyMs: pollMs(6000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'byteplus:' + id, model: mdl };
    const url = v.content && v.content.video_url; if (!url) throw new Error('BytePlus terminó sin dirección de vídeo');
    let cost; const tok = v.usage && Number(v.usage.total_tokens); if (ARK_PER_M[mdl] != null) { const px = RES_PX[String(v.resolution || res).toLowerCase()] || RES_PX['720p']; const t = tok || (dur * px[0] * px[1] * 24) / 1024; cost = Math.round(((t * ARK_PER_M[mdl]) / 1e6) * 1e4) / 1e4; }
    return { url, model: v.model || mdl, ...(cost != null ? { cost_usd: cost, notes: ['Coste calculado con los tokens que devuelve BytePlus y su tarifa del 16-nov-2026.'] } : {}) };
  },
  /* xAI · POST /v1/videos/generations → { request_id } · GET /v1/videos/{request_id} → { status:'pending'|'done', video:{ url } } */
  async xai({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('xai', 'https://api.x.ai/v1', env); const mdl = model || VIDEO.xai.def; const dur = secsOf(want, { min: 1, max: 15, def: 6 });
    const c = await jfetch(base + '/videos/generations', { method: 'POST', key, body: { model: mdl, prompt: want.prompt, duration: dur, aspect_ratio: ratioOfWant(want, ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9']), resolution: resOf(want, ['480p', '720p', '1080p'], '720p') }, timeoutMs: 60000 });
    const id = c.j && c.j.request_id; if (!c.ok || !id) throw fail('xAI', c);
    const v = await poll(async () => { const s = await jfetch(base + '/videos/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('xAI', s); const st = String(s.j.status || ''); return { status: st, progress: s.j.progress, done: st === 'done', fail: (st === 'failed' || st === 'expired') ? 'xAI: la generación terminó como ' + st : null, value: s.j }; }, { waitMs, everyMs: pollMs(5000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'xai:' + id, model: mdl };
    const url = v.video && v.video.url; if (!url) throw new Error('xAI terminó sin dirección de vídeo');
    const rate = { 'grok-imagine-video-1.5-lite': 0.02, 'grok-imagine-video': 0.05, 'grok-imagine-video-1.5': 0.08 }[mdl];
    return { url, model: v.model || mdl, ...(rate ? { cost_usd: Math.round(rate * (Number(v.video.duration) || dur) * 1e4) / 1e4, notes: ['Coste según la tarifa por segundo publicada por xAI el 16-nov-2026.'] } : {}) };
  },
  /* OpenRouter · POST /api/v1/videos → { id, polling_url } · GET polling_url → { status, unsigned_urls[] | urls[] } (la descarga pide la key) */
  async openrouter({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('openrouter_media', 'https://openrouter.ai/api/v1', env); const mdl = model || VIDEO.openrouter.def;   /* (BYTGON_OPENROUTER_BASE ya lo usa el inicio de sesión de OpenRouter) */ const H = { Authorization: 'Bearer ' + key }; const sim = LOOP.test(base);
    const body = { model: mdl, prompt: want.prompt, ...(want.duration ? { duration: secsOf(want, { min: 2, max: 15 }) } : {}), ...(want.resolution ? { resolution: String(want.resolution).toLowerCase() } : {}), ...(want.aspect_ratio ? { aspect_ratio: ratioOfWant(want) } : {}) };
    const ff = frameOf(want); if (ff) body.frame_images = [{ type: 'image_url', image_url: { url: ff }, frame_type: 'first_frame' }];
    const c = await jfetch(base + '/videos', { method: 'POST', key, body, timeoutMs: 60000, headers: { 'X-Title': 'Bytgon' } }); if (!c.ok || !c.j || !c.j.id) throw fail('OpenRouter', c);
    const purl = !sim && c.j.polling_url && /^https:\/\/openrouter\.ai\//.test(c.j.polling_url) ? c.j.polling_url : base + '/videos/' + encodeURIComponent(c.j.id);
    const v = await poll(async () => { const s = await jfetch(purl, { key, timeoutMs: 30000 }); if (!s.ok) throw fail('OpenRouter', s); const st = String(s.j.status || ''); return { status: st, done: st === 'completed', fail: st === 'failed' ? ('OpenRouter: ' + (typeof s.j.error === 'string' ? s.j.error : ((s.j.error && s.j.error.message) || 'la generación falló'))) : null, value: s.j }; }, { waitMs, everyMs: pollMs(6000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'openrouter:' + c.j.id, model: mdl };
    /* la dirección firmada (urls[]) se usa tal cual; la que no lo está se pide SIEMPRE al propio OpenRouter con la key (nunca se manda la key a otro sitio) */
    const signed = !sim && Array.isArray(v.urls) && typeof v.urls[0] === 'string' && /^https:\/\//.test(v.urls[0]) ? v.urls[0] : null;
    return { url: signed || (base + '/videos/' + encodeURIComponent(c.j.id) + '/content?index=0'), headers: signed ? null : H, model: mdl, ...(v.usage && typeof v.usage.cost === 'number' ? { cost_usd: v.usage.cost } : {}) };
  },
  /* Pollinations con clave · GET /video/{prompt}?model= con «Prefer: respond-async» → { id } · GET /v1/jobs/{id} → GET /v1/jobs/{id}/result (solo saldo de pago) */
  async pollinations_key({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('pollinations_key', 'https://gen.pollinations.ai/v1', env).replace(/\/v1$/, ''); const mdl = model || VIDEO.pollinations_key.def; const H = { Authorization: 'Bearer ' + key };
    const c = await jfetch(base + '/video/' + encodeURIComponent(String(want.prompt).slice(0, 1500)) + '?model=' + encodeURIComponent(mdl), { key, headers: { Prefer: 'respond-async' }, timeoutMs: 60000 });
    if (!c.ok || !c.j || !c.j.id) throw fail('Pollinations', c, c.status === 402 ? ' El vídeo de Pollinations necesita saldo de pago.' : '');
    const id = c.j.id;
    const v = await poll(async () => { const s = await jfetch(base + '/v1/jobs/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('Pollinations', s); const st = String(s.j.status || ''); return { status: st, done: st === 'succeeded', fail: (st === 'failed' || st === 'cancelled') ? 'Pollinations: la generación falló' : null, value: s.j }; }, { waitMs, everyMs: pollMs(5000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'pollinations:' + id, model: mdl };
    return { url: base + '/v1/jobs/' + encodeURIComponent(id) + '/result', headers: H, model: mdl };
  },
  /* BigModel · POST /paas/v4/videos/generations → { id, task_status } · GET /paas/v4/async-result/{id} → { task_status, video_result:[{ url }] } */
  async bigmodel({ key, model, want, waitMs, onProgress, env }) {
    const base = baseOf('bigmodel', 'https://open.bigmodel.cn/api/paas/v4', env); const mdl = model || VIDEO.bigmodel.def; const ff = frameOf(want);
    const c = await jfetch(base + '/videos/generations', { method: 'POST', key, body: { model: mdl, prompt: String(want.prompt).slice(0, 512), ...(ff ? { image_url: ff } : {}) }, timeoutMs: 60000 });
    const id = c.j && c.j.id; if (!c.ok || !id) throw fail('BigModel', c);
    const v = await poll(async () => { const s = await jfetch(base + '/async-result/' + encodeURIComponent(id), { key, timeoutMs: 30000 }); if (!s.ok) throw fail('BigModel', s); const st = String(s.j.task_status || ''); return { status: st, done: st === 'SUCCESS', fail: st === 'FAIL' ? 'BigModel: la generación falló' : null, value: s.j }; }, { waitMs, everyMs: pollMs(6000, env), onProgress });
    if (v.pending) return { status: 'in_progress', job_id: 'bigmodel:' + id, model: mdl };
    const url = Array.isArray(v.video_result) && v.video_result[0] && v.video_result[0].url; if (!url) throw new Error('BigModel terminó sin dirección de vídeo');
    return { url, model: mdl, ...(mdl === 'cogvideox-flash' ? { cost_usd: 0, notes: ['cogvideox-flash es gratuito en BigModel.'] } : {}) };
  },
};

export default { PV_MEDIA_BUILD, IMAGE, IMAGE_ADAPTERS, VIDEO, VIDEO_ADAPTERS, baseOf, isLocalBase, simMode, safeResultUrl, nearestRatio, mediaFromChat };
