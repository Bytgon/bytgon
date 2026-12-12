// lib/pv-caps.js — 🐲 Bytgon · v209 · «LO SELECCIONADO MANDA»: qué sabe hacer cada proveedor y por dónde sale cada cosa
// =====================================================================
// Por qué existe. Hasta la v207, con «ChatGPT · tu plan» (o cualquier suscripción) seleccionado en el chat, pedir una imagen, un vídeo
// o que el agente mirase una foto NO pasaba por esa suscripción: cada herramienta tenía su propio orden (enrutado fijo → Router →
// cualquier otra key de pago → gratis) y podía gastar saldo de otra API sin que nadie lo hubiera pedido.
//
// Qué resuelve, para todas las herramientas de medios (ver, crear y editar imágenes, vídeo, voz, música, 3D):
//   1. PERFIL de cada proveedor: qué hace de verdad por su vía oficial y con qué se paga (plan, puntos, créditos, saldo, gratis).
//      Cada «no» lleva el motivo y la fuente: no se promete nada que la compañía no permita.
//   2. LO SELECCIONADO MANDA: si el proveedor elegido en el chat es una suscripción o una cuenta con uso incluido y sabe hacer lo que
//      se pide, lo hace él, con el modelo que el dueño eligió para eso (Proveedores → Medios). Va por delante del enrutado fijo.
//   3. SI NO PUEDE: decide la norma del dueño — preguntar antes de gastar (por defecto con una suscripción), ⭐ Bytgon Router y si no
//      gratis, solo gratis, o cualquiera con key (lo que se hacía antes; sigue siendo lo normal con un proveedor de pago por uso).
//   4. TRANSPARENCIA: cada resultado dice por dónde salió y de qué bolsillo.
// Las preferencias viven en lib/pv-store.js (settings.selected y settings.media_policy): por instalación, fuera de git.
// Sin red. Síncrono. Se puede cargar en un proceso que aún no se ha reiniciado (solo usa exportaciones que ya existían).
// =====================================================================
import AIP from './ai-providers.js';
import store from './pv-store.js';

export const PV_CAPS_BUILD = '209.0';

/* lo que el agente puede pedir además de conversar */
export const KINDS = [
  { id: 'vision', label: 'Leer imágenes', short: 'Ver', icon: 'scan-eye', desc: 'Entender fotos, capturas y documentos escaneados' },
  { id: 'web', label: 'Buscar en la web', short: 'Web', icon: 'globe', desc: 'Búsqueda hecha por el propio modelo' },
  { id: 'image', label: 'Crear imágenes', short: 'Imagen', icon: 'image', desc: 'Texto a imagen' },
  { id: 'image_edit', label: 'Editar imágenes', short: 'Edición', icon: 'image-plus', desc: 'Cambiar una imagen o crear a partir de referencias' },
  { id: 'video', label: 'Crear vídeo', short: 'Vídeo', icon: 'video', desc: 'Texto o imagen a vídeo' },
  { id: 'tts', label: 'Voz', short: 'Voz', icon: 'speech', desc: 'Texto a voz' },
  { id: 'music', label: 'Música', short: 'Música', icon: 'music', desc: 'Canciones, bucles y efectos' },
  { id: '3d', label: '3D', short: '3D', icon: 'box', desc: 'Modelos tridimensionales' },
];
export const KIND_IDS = KINDS.map((k) => k.id);
const KIND = Object.fromEntries(KINDS.map((k) => [k.id, k]));
/* frases para hablarle al usuario */
const VERB = { vision: 'leer imágenes', web: 'buscar en la web', image: 'crear imágenes', image_edit: 'editar imágenes', video: 'crear vídeo', tts: 'generar voz', music: 'crear música', '3d': 'crear modelos 3D' };
/* Los archivos adjuntos (PDF, hojas, texto) no son una capacidad que se enrute: los lee el propio agente con sus herramientas desde la copia
   del servidor, sea cual sea el proveedor. La transcripción de audio no es una herramienta del agente (vive en el Video Studio). */

/* de qué bolsillo sale */
export const BILLING = {
  plan: { text: 'tu suscripción', long: 'Sale de tu suscripción: no gasta saldo de API (cuenta para los límites de tu plan).', sub: true },
  points: { text: 'los puntos de tu suscripción', long: 'Gasta los puntos incluidos en tu suscripción, no saldo de API.', sub: true },
  credits: { text: 'los créditos de tu cuenta', long: 'Gasta primero los créditos mensuales incluidos en tu cuenta; después, lo que tengas de pago por uso.', sub: true },
  flat: { text: 'tu tarifa plana', long: 'Incluido en tu tarifa plana mensual, dentro de sus límites.', sub: true },
  account: { text: 'tu cuenta de ese servicio', long: 'Sale de lo que tengas en esa cuenta: si tienes suscripción, de su cuota; si no, de su saldo.', sub: true },
  free: { text: 'gratis', long: 'Gratis, dentro de los límites del servicio.', sub: true },
  balance: { text: 'tu saldo', long: 'Pago por uso: gasta el saldo de esa cuenta.', sub: false },
  local: { text: 'tu equipo', long: 'Corre en tu propio equipo: sin coste por uso.', sub: true },
};

/* ───── perfiles ─────
   kinds[k] = { ok:true, engine, def?, models?, beta?, note? }  |  { ok:false, why, src? }
   engine: «chat» = el propio modelo de chat · en imagen/vídeo/voz, el id del adaptador que lo ejecuta (lib/image-gen.js, lib/pv-video.js,
   lib/media-tools.js). Lo que no aparece en `kinds` se entiende como «no lo ofrece por API». */
const NO = (why, src) => ({ ok: false, why, ...(src ? { src } : {}) });
const SIWC_SRC = 'https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations';
const SIWC_NO = (what) => NO(`OpenAI no admite ${what} con el plan de ChatGPT en las aplicaciones de terceros: por esta vía solo hay texto, lectura de imágenes y búsqueda web (documentación de OpenAI, comprobada el 16-nov-2026).`, SIWC_SRC);

export const PROFILES = {
  bytgon_router: { billing: 'balance', star: true,
    kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'bytgon_router' }, image_edit: { ok: true, engine: 'bytgon_router' }, video: { ok: true, engine: 'bytgon_router' },
      tts: { ok: true, engine: 'bytgon_router' }, music: { ok: true, engine: 'bytgon_router' }, '3d': { ok: true, engine: 'bytgon_router' } } },
  chatgpt_plan: { billing: 'plan', src: SIWC_SRC,
    kinds: { vision: { ok: true, engine: 'chat' },
      web: { ok: true, engine: 'chat', beta: true, off: true, note: 'Búsqueda hecha por el modelo con tu plan. Depende del modelo y de la política de tu cuenta; viene apagada hasta que la pruebes.' },
      image: SIWC_NO('crear imágenes'), image_edit: SIWC_NO('editar imágenes'), video: SIWC_NO('crear vídeo'),
      tts: SIWC_NO('generar voz'), music: SIWC_NO('crear música'), '3d': SIWC_NO('crear 3D') } },
  openai: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'openai' }, image_edit: { ok: true, engine: 'openai' }, tts: { ok: true, engine: 'openai' } } },
  gemini: { billing: 'balance', free_tier: true, kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'gemini' }, image_edit: { ok: true, engine: 'gemini' } } },
  openrouter: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'openrouter' }, image_edit: { ok: true, engine: 'openrouter' }, video: { ok: true, engine: 'openrouter' } } },
  anthropic: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' } } },
  together: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'together' } } },
  cloudflare: { billing: 'balance', free_tier: true, kinds: { image: { ok: true, engine: 'cloudflare' } } },
  ollama: { billing: 'local', kinds: { vision: { ok: true, engine: 'chat' } } },
  /* ── v209 · suscripciones y cuentas que también hacen medios (cada una, con su documentación oficial) ── */
  poe: { billing: 'points', src: 'https://creator.poe.com/docs/external-applications/openai-compatible-api',
    kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'poe', def: 'gpt-image-2', beta: true, note: 'Los modelos de imagen de Poe (GPT Image, Nano Banana, Seedream y Dreamina de ByteDance, FLUX, Ideogram…) con los puntos de tu suscripción.' },
      image_edit: { ok: true, engine: 'poe', def: 'flux-kontext-pro', beta: true }, video: { ok: true, engine: 'poe', def: 'veo-3.1-fast', note: 'Veo 3.1, Kling 3, Runway Gen-4.5 y Grok Imagine con los puntos de tu suscripción.' } } },
  minimax: { billing: 'account', src: 'https://platform.minimax.io/docs/m-plan/faq',
    kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'minimax', def: 'MiniMax-H3-Image' }, video: { ok: true, engine: 'minimax', def: 'MiniMax-H3-Lite', note: 'En el M Plan, el vídeo entra en los planes Explore y Build.' } } },
  nanogpt: { billing: 'account', src: 'https://docs.nano-gpt.com/api-reference/endpoint/image-generation-openai',
    kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'nanogpt', def: 'flux-2-turbo', note: 'Hasta 100 imágenes al día con la suscripción, en sus modelos incluidos.' }, image_edit: { ok: true, engine: 'nanogpt', def: 'flux-2-turbo-image-to-image' } } },
  ollama_cloud: { billing: 'account', kinds: { vision: { ok: true, engine: 'chat' } } },
  zai: { billing: 'free', free_tier: true, kinds: { vision: { ok: true, engine: 'chat', def: 'glm-4.6v-flash' } } },
  hf: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' }, image: { ok: true, engine: 'huggingface' } } },
  xai: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' }, video: { ok: true, engine: 'xai', def: 'grok-imagine-video-1.5-lite' } } },
  groq: { billing: 'balance', free_tier: true, kinds: { vision: { ok: true, engine: 'chat' } } },
  mistral: { billing: 'balance', kinds: { vision: { ok: true, engine: 'chat' } } },
  /* ── solo medios (no son proveedores de chat: nunca son «lo seleccionado», pero sí pueden ser la vía elegida) ── */
  byteplus: { label: 'BytePlus (ByteDance)', billing: 'balance', media_only: true, kinds: { image: { ok: true, engine: 'byteplus' }, image_edit: { ok: true, engine: 'byteplus' }, video: { ok: true, engine: 'byteplus' } } },
  bigmodel: { label: 'BigModel', billing: 'balance', media_only: true, kinds: { image: { ok: true, engine: 'bigmodel' }, video: { ok: true, engine: 'bigmodel' } } },
  pollinations_key: { label: 'Pollinations (con clave)', billing: 'balance', media_only: true, kinds: { image: { ok: true, engine: 'pollinations_key' }, image_edit: { ok: true, engine: 'pollinations_key' }, video: { ok: true, engine: 'pollinations_key' } } },
  pollinations: { label: 'Pollinations', billing: 'free', media_only: true, kinds: { image: { ok: true, engine: 'pollinations' } } },
  aihorde: { label: 'AI Horde', billing: 'free', media_only: true, kinds: { image: { ok: true, engine: 'aihorde' }, image_edit: { ok: true, engine: 'aihorde' } } },
  local_image: { label: 'Tu servidor de imágenes', billing: 'local', media_only: true, kinds: { image: { ok: true, engine: 'local_image' } } },
  replicate: { label: 'Replicate', billing: 'balance', media_only: true, kinds: { image: { ok: true, engine: 'replicate' }, video: { ok: true, engine: 'replicate' } } },
  fal: { label: 'fal.ai', billing: 'balance', media_only: true, kinds: { image: { ok: true, engine: 'fal' }, video: { ok: true, engine: 'fal' } } },
};
/** Añade o completa perfiles (lo usan los adaptadores de medios al registrarse). */
export function register(id, profile) { const c = AIP.canonical(id); if (!c || !profile) return; const cur = PROFILES[c]; PROFILES[c] = cur ? { ...cur, ...profile, kinds: { ...(cur.kinds || {}), ...(profile.kinds || {}) } } : { kinds: {}, ...profile }; }

export function profile(id) { const c = AIP.canonical(id); return (c && PROFILES[c]) || null; }
export function billingOf(id) { const p = profile(id); return (p && p.billing) || 'balance'; }
/** ¿Es una suscripción o una cuenta con uso incluido? (lo que el dueño «ya paga» o no cuesta por uso) */
export function isSubscription(id) { const b = BILLING[billingOf(id)]; return !!(b && b.sub && profile(id)); }
const labelOf = (id) => { const p = PROFILES[id]; if (p && p.label) return p.label; try { const l = AIP.label(id); return l && l !== id ? l : (p && p.label) || id; } catch { return id; } };
/** ¿Es un proveedor de chat (puede ser «lo seleccionado»)? Los que solo hacen medios, no. */
export const isChatProfile = (id) => { const p = PROFILES[id]; return !!p && !p.media_only; };

/* ───── preferencias del dueño ───── */
export const POLICIES = ['auto', 'ask', 'router', 'free', 'any'];
export const POLICY_TEXT = {
  auto: 'Automático: preguntar si lo seleccionado es una suscripción; con un proveedor de pago por uso, seguir como siempre',
  ask: 'Preguntarme antes de usar otro proveedor',
  router: 'Usar el ⭐ Bytgon Router y, si no hay, una vía gratis',
  free: 'Solo vías gratis',
  any: 'Cualquier proveedor con key (Router primero)',
};
function settings() { try { return store.settings() || {}; } catch { return {}; } }
export function policy() { const f = (settings().media_policy || {}).fallback; return POLICIES.includes(f) ? f : 'auto'; }
export function setPolicy(fallback) { if (!POLICIES.includes(fallback)) throw new Error('norma desconocida'); store.setSettings({ media_policy: { fallback } }); return policy(); }
export function effectivePolicy(selected) { const p = policy(); if (p !== 'auto') return p; return isSubscription(selected) ? 'ask' : 'any'; }
export function prefs(id) { const c = AIP.canonical(id); const all = settings().selected; const p = c && all && typeof all === 'object' ? all[c] : null; return p && typeof p === 'object' ? p : {}; }
/** Guarda la preferencia de un proveedor para una capacidad: { on?:boolean, model?:string }. `null` en un campo lo quita. */
export function setPref(id, kind, patch = {}) {
  const c = AIP.canonical(id); if (!c || !KIND[kind]) throw new Error('proveedor o capacidad desconocidos');
  const all = { ...(settings().selected || {}) }; const p = { ...(all[c] || {}) }; const cur = { ...(p[kind] || {}) };
  if ('on' in patch) { if (patch.on === null || patch.on === undefined) delete cur.on; else cur.on = !!patch.on; }
  if ('model' in patch) { const m = String(patch.model || '').trim().slice(0, 200); if (!m || m === 'auto') delete cur.model; else cur.model = m; }
  if (Object.keys(cur).length) p[kind] = cur; else delete p[kind];
  if (Object.keys(p).length) all[c] = p; else delete all[c];
  store.setSettings({ selected: Object.keys(all).length ? all : null });
  return prefs(c);
}

/* ───── ¿lo hace el proveedor seleccionado? ───── */
/** { use:true, provider, engine, model, billing, label }  |  { use:false, why:'unknown'|'unsupported'|'off'|'no_credential', reason?, src? } */
export function pick(kind, { selected, chatModel = null } = {}) {
  const id = AIP.canonical(selected); const prof = id && PROFILES[id];
  if (!id || !prof) return { use: false, why: 'unknown' };
  const k = prof.kinds && prof.kinds[kind];
  if (!k || !k.ok) return { use: false, why: 'unsupported', reason: (k && k.why) || `Bytgon todavía no usa ${labelOf(id)} para ${VERB[kind] || kind}.`, ...(k && k.src ? { src: k.src } : {}) };
  const pf = prefs(id)[kind] || {};
  if (pf.on === false || (k.off && pf.on !== true)) return { use: false, why: 'off' };
  let has = false; try { has = AIP.hasKey(id); } catch {}
  if (!has) return { use: false, why: 'no_credential' };
  const model = pf.model || (k.engine === 'chat' ? (chatModel || null) : null) || k.def || 'auto';
  return { use: true, provider: id, engine: k.engine, model, billing: prof.billing || 'balance', label: labelOf(id), ...(k.beta ? { beta: true } : {}) };
}

/**
 * La decisión para una petición de medios.
 *   selected  = proveedor elegido en el chat · requested = proveedor pedido expresamente en la llamada · fixedRoute = ruta fija de Enrutado
 * Devuelve { mode, first?, policy, selected:{id,label,billing,subscription}, why?, reason?, src? }
 *   mode «explicit»  → lo pidió la llamada: no se toca nada
 *   mode «selected»  → lo hace el proveedor seleccionado (first); después, lo que diga la norma
 *   mode «route»     → hay una ruta fija en Enrutado y lo seleccionado no puede: se respeta la ruta; después, la norma
 *   mode «policy»    → ni lo seleccionado ni una ruta: decide la norma (ask | router | free | any)
 */
export function gate(kind, { selected = '', chatModel = null, requested = '', fixedRoute = null } = {}) {
  const id = AIP.canonical(selected) || '';
  const sel = { id, label: id ? labelOf(id) : '', billing: billingOf(id), subscription: isSubscription(id) };
  if (requested && String(requested).toLowerCase() !== 'auto') return { mode: 'explicit', policy: 'any', selected: sel };
  const pol = effectivePolicy(id);
  const p = sel.subscription ? pick(kind, { selected: id, chatModel }) : { use: false, why: 'not_subscription' };
  if (p.use) return { mode: 'selected', first: p, policy: pol, selected: sel };
  const fixed = fixedRoute && fixedRoute.mode === 'fixed' && fixedRoute.provider ? fixedRoute : null;
  /* off = el dueño apagó «usar este proveedor para esto»: tampoco entra por la puerta de atrás como «proveedor del chat» */
  const off = p.why === 'off' ? { off: true, reason: `Tienes apagado usar ${sel.label} para ${VERB[kind] || kind}.` } : {};
  if (fixed) return { mode: 'route', policy: pol, selected: sel, why: p.why, reason: p.reason, src: p.src, ...off };
  return { mode: 'policy', policy: pol, selected: sel, why: p.why, reason: p.reason, src: p.src, ...off };
}

/* ───── aplicar la decisión a una lista de candidatos ─────
   Un candidato es { provider, label, ready, tier, free?, no_key?, free_model? … } (el formato de lib/image-gen.js y lib/pv-video.js).
   isFree(c): vía sin coste para el usuario (servicio sin key, o proveedor con modelo gratuito declarado). */
export const isFreeCand = (c) => !!(c && (c.no_key || c.free_model || c.free_route));
/* los motores de medios usan a veces otro id que el proveedor de chat (Hugging Face: «huggingface» ↔ «hf») */
const ENGINE_TO_TEXT = { huggingface: 'hf' };
export const textIdOf = (engineId) => { const e = String(engineId || '').toLowerCase(); return ENGINE_TO_TEXT[e] || AIP.canonical(e) || e; };
export const engineIdOf = (textId, kindEngine) => kindEngine && kindEngine !== 'chat' ? kindEngine : (Object.entries(ENGINE_TO_TEXT).find(([, t]) => t === textId) || [textId])[0];
export function applyGate(cands, g) {
  const list = Array.isArray(cands) ? cands : [];
  if (!g || g.mode === 'explicit' || g.policy === 'any') return { candidates: list, ask: false };
  const selId = g.off ? '' : ((g.selected && g.selected.id) || '');
  const mine = (c) => c.tier <= 1 || (selId && textIdOf(c.text_provider || c.provider) === selId);   /* lo pedido, la ruta fija o lo seleccionado */
  const head = list.filter(mine);
  const rest = list.filter((c) => !mine(c));
  let tail = [];
  if (g.policy === 'router') tail = rest.filter((c) => c.provider === 'bytgon_router' || isFreeCand(c));
  else if (g.policy === 'free') tail = rest.filter(isFreeCand);
  /* «ask»: sin cola. Si lo primero no está listo (o falla), se pregunta. */
  const out = [...head, ...tail];
  const ask = g.policy === 'ask' && !head.some((c) => c.ready);
  return { candidates: out, ask };
}

/** Opciones para preguntarle al usuario (de la lista completa, sin secretos). */
export function options(cands, { max = 6 } = {}) {
  const seen = new Set(); const out = [];
  const add = (c, kind) => { if (!c || !c.ready || seen.has(c.provider)) return; seen.add(c.provider); out.push({ provider: c.provider, label: c.label || c.provider, model: c.model || 'auto', cost: kind, ...(c.price_hint ? { price: c.price_hint } : {}) }); };
  for (const c of cands || []) if (c.provider === 'bytgon_router') add(c, 'tu saldo del Router');
  for (const c of cands || []) if (isFreeCand(c)) add(c, 'gratis');
  for (const c of cands || []) { const t = textIdOf(c.text_provider || c.provider); if (isSubscription(t)) add(c, BILLING[billingOf(t)].text); }
  for (const c of cands || []) add(c, 'saldo de esa API');
  return out.slice(0, max);
}
/** Resultado «hay que preguntar»: la herramienta NO ha gastado nada. */
export function askResult(kind, g, cands, { failed = null } = {}) {
  const what = VERB[kind] || kind; const sel = (g && g.selected) || {};
  const opts = options(cands);
  const why = failed
    ? `${sel.label || 'El proveedor seleccionado'} no ha podido ${what} ahora (${String(failed).slice(0, 200)}).`
    : (g && g.reason) || (sel.label ? `${sel.label} no puede ${what}.` : `No hay un proveedor elegido para ${what}.`);
  const lines = opts.map((o) => `· ${o.label}${o.model && o.model !== 'auto' ? ' (' + o.model + ')' : ''} — ${o.cost}${o.price ? ', ' + o.price : ''}`);
  return {
    ok: false, needs_choice: true, kind, spent: false,
    selected: sel.id ? { provider: sel.id, label: sel.label, billing: BILLING[sel.billing] ? BILLING[sel.billing].text : sel.billing } : null,
    reason: why, ...(g && g.src ? { source: g.src } : {}),
    options: opts,
    message: `${why} No he usado ningún otro proveedor porque tu norma es preguntar antes.` + (opts.length ? ` Puedo hacerlo con:\n${lines.join('\n')}` : ' Ahora mismo no hay ninguna otra vía lista: conecta el ⭐ Bytgon Router en Proveedores.'),
    how: opts.length
      ? `Pregunta al usuario cuál prefiere y repite la llamada con provider:"<id elegido>" (por ejemplo provider:"${opts[0].provider}"). No elijas tú una vía de pago. Si quiere que sea siempre así, se fija en Proveedores → Medios (o con set_routing_config en «${kind === 'image_edit' ? 'image' : kind}»).`
      : 'Dile al usuario que conecte un proveedor para esto en Proveedores (el ⭐ Bytgon Router los cubre todos).',
  };
}

/** Etiqueta de transparencia para el resultado de una herramienta: por dónde salió y de qué bolsillo. */
export function billingNote(kind, { provider, model, g = null, textProvider = null, free = false, cost_usd = null } = {}) {
  const tp = textIdOf(textProvider || provider); const b = free ? 'free' : billingOf(tp);
  const sel = g && g.selected && g.selected.id;
  const via = g && g.mode === 'selected' && g.first && (g.first.provider === tp) ? 'selected' : g && g.mode === 'route' ? 'route' : g && g.mode === 'explicit' ? 'explicit' : 'fallback';
  const who = labelOf(tp);
  const text = via === 'selected' ? `Hecho con ${who}, que es lo que tienes seleccionado: sale de ${BILLING[b].text}.`
    : via === 'route' ? `Hecho con ${who} (ruta fija de Enrutado): sale de ${BILLING[b].text}.`
    : via === 'explicit' ? `Hecho con ${who}, como se pidió: sale de ${BILLING[b].text}.`
    : `Hecho con ${who}${sel && sel !== tp ? ` porque ${labelOf(sel)} no puede ${VERB[kind] || kind}` : ''}: sale de ${BILLING[b].text}.`;
  return { via, provider: tp, model: model || null, pocket: b, pocket_text: BILLING[b].text, ...(typeof cost_usd === 'number' ? { cost_usd } : {}), text };
}

/** Párrafo para el prompt del agente: qué hace lo seleccionado y cómo comportarse. '' si no hay nada que decir. */
export function promptNote(selected) {
  const id = AIP.canonical(selected); const prof = id && PROFILES[id]; if (!prof || !isSubscription(id)) return '';
  const can = [], cannot = [];
  for (const k of KINDS) { const p = pick(k.id, { selected: id }); if (p.use) can.push(VERB[k.id]); else if (p.why === 'unsupported') cannot.push(VERB[k.id]); }
  const pol = effectivePolicy(id);
  const polTxt = { ask: 'las herramientas de medios devolverán needs_choice: pregunta al usuario qué vía prefiere y repite con provider:"<id>"; NUNCA elijas tú una vía de pago', router: 'se usará el Bytgon Router y, si no hay, una vía gratis', free: 'solo se usarán vías gratis', any: 'se usará el Router u otro proveedor con key' }[pol];
  return `PROVEEDOR SELECCIONADO: ${labelOf(id)} (${BILLING[prof.billing].text}; sin gasto de saldo de API). Mientras esté seleccionado, por él salen: conversar${can.length ? ', ' + can.join(', ') : ''}.` + (cannot.length ? ` NO puede: ${cannot.join(', ')}. Para eso ${polTxt}.` : '') + ' Cada resultado de medios trae `billing.text`: díselo al usuario en una frase (por dónde salió y de qué bolsillo).';
}

/** Vista pública de un proveedor para la suite: una fila por capacidad. */
export function publicView(id) {
  const c = AIP.canonical(id); const prof = c && PROFILES[c]; const pf = c ? prefs(c) : {};
  let has = false; try { has = !!c && AIP.hasKey(c); } catch {}
  return {
    provider: c || '', label: c ? labelOf(c) : '', known: !!prof, configured: has,
    billing: (prof && prof.billing) || 'balance', billing_text: BILLING[(prof && prof.billing) || 'balance'].text, billing_long: BILLING[(prof && prof.billing) || 'balance'].long,
    subscription: isSubscription(c), ...(prof && prof.free_tier ? { free_tier: true } : {}), ...(prof && prof.src ? { source: prof.src } : {}),
    kinds: KINDS.map((k) => {
      const d = prof && prof.kinds && prof.kinds[k.id]; const p = pf[k.id] || {};
      if (!d) return { id: k.id, label: k.label, icon: k.icon, desc: k.desc, ok: false, why: `Bytgon todavía no usa ${labelOf(c)} para esto.` };
      if (!d.ok) return { id: k.id, label: k.label, icon: k.icon, desc: k.desc, ok: false, why: d.why, ...(d.src ? { source: d.src } : {}) };
      const on = p.on === false ? false : d.off ? p.on === true : true;
      return { id: k.id, label: k.label, icon: k.icon, desc: k.desc, ok: true, engine: d.engine, on, model: p.model || '', ...(d.def ? { def: d.def } : {}), ...(d.beta ? { beta: true } : {}), ...(d.note ? { note: d.note } : {}) };
    }),
  };
}

export default { PV_CAPS_BUILD, KINDS, KIND_IDS, BILLING, PROFILES, POLICIES, POLICY_TEXT, register, profile, billingOf, isSubscription, policy, setPolicy, effectivePolicy, prefs, setPref, pick, gate, applyGate, isFreeCand, options, askResult, billingNote, promptNote, publicView, textIdOf, engineIdOf, isChatProfile };
