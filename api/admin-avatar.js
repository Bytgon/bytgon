// /api/admin-avatar.js — Bytgon · el avatar en el panel: versión actual, pintores y subidas (v15 · v34 · v74 · v167 · v220)
//
// v220 · AVATAR LAB 2 — LA EVOLUCIÓN YA NO SE PINTA AQUÍ. El motor de antes tomaba la descripción de un archivo del agente
//   recortada a 600 caracteres y sin las palabras «class», «tool», «let»…, caía a «Friendly digital dragon hatchling» si faltaba,
//   imponía especie, poses, estilo y hasta los colores, y dejaba la versión nueva como actual sin enseñarla. Se ha RETIRADO.
//   Ahora: la FICHA que escribe el usuario (memory/avatar/profile.json · lib/av-profile.js) es lo único que lee el pintor;
//   una evolución se prepara con su precio, se pinta como VISTA PREVIA y se adopta (lib/av-evolve.js), por /api/avatar
//   (Avatar Lab, /avatar-lab.html) o por la herramienta avatar_evolve del agente. Aquí quedan: `current` (ahora con la vista de
//   poses y sus vídeos), los pintores (providers · options · test_provider), fijar y subir una imagen (validada) y lo que usa
//   el laboratorio clásico. Las funciones que exportaba (genImage, readManifest, manifestUrls, readQuestConfig, resolveChain,
//   listProviders, avatarOptions, warmImageModels, readRoutingSafe) NO cambian: las usa el motor nuevo.
//
// Endpoints (all require an admin bearer token — Google/Firebase, Pase de Casa
// or Desktop local session — EXCEPT GET ?action=current_public, which is
// anonymous and returns only public URLs so the admin UI can render the avatar
// before the user logs in).
//
//   GET  ?action=current            -> { current, urls, manifest, pinned, config, view, name, kind } (auth)
//   GET  ?action=current_public     -> { current, urls, pinned, config:{image_mode,dragon_type,color} } (NO auth; v220: ya no enseña quién pinta ni el tope de gasto)
//   GET  ?action=manifest           -> full manifest.json (auth)
//   GET/POST ?action=providers      -> v167: image providers (ready/keys/models) + effective chain (auth)
//                                      v171: POST { keys:{…panel}, general_provider? } → plan «Pintará: X · modelo (motivo)»,
//                                      will_use, order[] con motivos; ⭐ bytgon_router primero con sus modelos vivos
//   POST ?action=test_provider      -> v167: { provider, model?, keys? } → tiny test image (data_url), nothing saved (auth)
//   POST ?action=evolve | bootstrap -> v220: 409 `use_lab` (la evolución se prepara en /avatar-lab.html#/evolucion)
//   POST ?action=upload_state_image -> { state, imageBase64|dataUrl, version? } (📌 pinned)
//   POST ?action=pin_state          -> { version?, state, pinned:true|false }
//   GET/POST get_prompts · save_prompts · get_personality · save_personality
//
// v167 — EL DRAGÓN A ELEGIR Y QUE NUNCA SE PIERDE:
//   · Autenticación COMPARTIDA (api/_bytgon_auth.js): acepta el 🎫 Pase de Casa
//     igual que el resto del admin (antes tenía su propio verificador sin el
//     arreglo v154 de la clave local → tras un restart el avatar «desaparecía»).
//   · DISCO PRIMERO en la central: manifest e imágenes se leen y escriben en el
//     árbol local (BYTGON_PROJECT_ROOT) y GitHub queda de espejo solo cuando
//     está «en caliente». Antes de pisar una imagen se guarda copia en
//     .bytgon-sync/backup/avatars/. En Vercel (sin disco) sigue GitHub puro.
//   · PROVEEDORES Y MODELOS A ELEGIR: registro AVATAR_PROVIDERS (Gemini,
//     OpenRouter, OpenAI, Replicate, fal, Hugging Face, Together,
//     Stability, Pollinations). El usuario (Dragon Lab) o el propio Bytgon
//     (tool avatar_config) fijan image_provider / image_model / image_models /
//     provider_chain en memory/avatar/quest.json; evolve los respeta y anota en
//     el manifest qué proveedor y modelo pintó cada postura.
//
// v171 — UN SOLO RESOLUTOR DE IMAGEN (lib/image-gen.js), compartido con el chat y el
//   Image Studio: el ⭐ Bytgon API Router (api.bytgon.com, gpt-image-2.5) va PRIMERO en
//   cuanto tiene key (panel o BYTGON_ROUTER_API_KEY), sus modelos se cargan solos del
//   catálogo, el enrutado 🧠 «image» de Nexus cuenta, Pollinations SIEMPRE el último y
//   Dragon Lab envía las keys del panel (body.keys). Los adaptadores viven en lib/.
//
// Required env (same as admin-save.js): FIREBASE_PROJECT_ID, ADMIN_EMAILS
// (GITHUB_TOKEN/GITHUB_REPO solo obligatorios en serverless).

export const config = { runtime: 'nodejs', maxDuration: 90 };

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isServerless } from '../lib/vps-detect.js';
/* v171 · registro, resolutor y adaptadores ÚNICOS de imagen (compartidos con el chat y el Image Studio) */
import { IMAGE_PROVIDERS_REG as REG, IMAGE_PROVIDER_IDS, planImageCandidates, listImageModels, providerModels, chooseModel, resolveKey, keyLooksReal as keyLooksRealLib, generateWithFallback, describePlan, publicCandidates, normId, imagePriceMax, imagePriceMin } from '../lib/image-gen.js';
import usageLedger from '../lib/usage-ledger.js';   /* v189 · cada imagen del avatar se anota en el libro de uso (coste exacto del router) */

/* ---------- GitHub helpers (subset) ---------- */
async function gh(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'bytgon-admin',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const e = new Error(`GH ${method} ${path} -> ${r.status}: ${typeof data === 'string' ? data : data?.message || ''}`);
    e.status = r.status; e.data = data; throw e;
  }
  return data;
}
const enc = (p) => encodeURIComponent(p).replace(/%2F/g, '/');
async function ghGetSha(repo, branch, path, token) {
  try {
    const d = await gh(`/repos/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`, { token });
    return d.sha || null;
  } catch (e) { if (e.status === 404) return null; throw e; }
}
async function ghPut(repo, branch, path, contentBase64, message, token) {
  const sha = await ghGetSha(repo, branch, path, token);
  return gh(`/repos/${repo}/contents/${enc(path)}`, {
    method: 'PUT', token,
    body: { message, content: contentBase64, branch, ...(sha ? { sha } : {}) }
  });
}
async function ghReadBase64(repo, branch, path, token) {
  try {
    const d = await gh(`/repos/${repo}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`, { token });
    return String(d.content || '').replace(/\s+/g, '') || null;
  } catch (e) { if (e.status === 404) return null; throw e; }
}

/* ---------- v167 · almacén: disco primero (central), GitHub espejo ---------- */
function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function diskOk() { return !isServerless(); }
function safeAbs(rel) {
  const clean = String(rel || '').replace(/^\/+/, '');
  if (!clean || clean.includes('..')) return null;
  const abs = path.resolve(ROOT(), clean);
  return abs.startsWith(path.resolve(ROOT())) ? abs : null;
}
function diskRead(rel) {
  if (!diskOk()) return null;
  try { const abs = safeAbs(rel); return abs && fs.existsSync(abs) && fs.statSync(abs).isFile() ? fs.readFileSync(abs) : null; } catch { return null; }
}
function diskBackup(rel) {
  try {
    const abs = safeAbs(rel);
    if (!abs || !fs.existsSync(abs)) return null;
    const dir = path.join(ROOT(), '.bytgon-sync', 'backup', 'avatars');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + '__' + rel.replace(/[\/\\]/g, '__'));
    fs.copyFileSync(abs, dest);
    return dest;
  } catch { return null; }
}
function diskWrite(rel, buf) {
  if (!diskOk()) return false;
  try {
    const abs = safeAbs(rel); if (!abs) return false;
    diskBackup(rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = abs + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, buf); fs.renameSync(tmp, abs);
    return true;
  } catch (e) { console.warn('[admin-avatar] disco:', rel, e?.message || e); return false; }
}
/* ¿GitHub real «en caliente»? (si no, el espejo lo hace el propio emulador o no procede) */
async function githubHot() {
  try { const c = await import('../lib/connections.js'); return !!c.effectiveConnections().github.hot; } catch { return true; }
}
async function storeReadB64(ctx, rel) {
  const d = diskRead(rel); if (d) return d.toString('base64');
  if (!ctx.ghOk) return null;
  return ghReadBase64(ctx.repo, ctx.branch, rel, ctx.token);
}
async function storeReadJson(ctx, rel, def = null) {
  const b64 = await storeReadB64(ctx, rel);
  if (!b64) return def;
  try { return JSON.parse(Buffer.from(b64, 'base64').toString('utf8')); } catch { return def; }
}
async function storeWriteB64(ctx, rel, b64, message) {
  const buf = Buffer.from(String(b64 || '').replace(/\s+/g, ''), 'base64');
  const wroteDisk = diskWrite(rel, buf);
  let mirror = null;
  if (ctx.ghOk && (!wroteDisk || await githubHot())) {
    try { await ghPut(ctx.repo, ctx.branch, rel, buf.toString('base64'), message, ctx.token); mirror = true; }
    catch (e) { mirror = false; if (!wroteDisk) throw e; console.warn('[admin-avatar] espejo GitHub falló para', rel, '→', String(e?.message || e).slice(0, 160)); }
  }
  return { disk: wroteDisk, mirror };
}
async function storeWriteJson(ctx, rel, obj, message) {
  return storeWriteB64(ctx, rel, Buffer.from(JSON.stringify(obj, null, 2), 'utf8').toString('base64'), message);
}

/* ---------- Personality helpers ---------- */
const PERSONALITY_PATH = 'memory/memory_agent_personality.json';
const MANIFEST_PATH = 'memory/avatars/manifest.json';
const QUEST_PATH = 'memory/avatar/quest.json';

/* v220 · aquí vivían cleanAvatarText (borraba «class», «tool», «let»… del texto del usuario), summarizePersonality (con su
   «Friendly digital dragon hatchling» de reserva), personalityDetails, personalityHash y nextVersion: retirados con el motor antiguo. */
const LAB_EVOLVE = '/avatar-lab.html#/evolucion';
// URLs servidas a través del proxy /api/asset (mismo dominio que el admin).
function proxyUrl(path) { return `/api/asset?path=${encodeURIComponent(path)}`; }
export function manifestUrls(version) {
  return {
    base:     proxyUrl(`memory/avatars/${version}/base.png`),
    thinking: proxyUrl(`memory/avatars/${version}/thinking.png`),
    sleeping: proxyUrl(`memory/avatars/${version}/sleeping.png`),
  };
}

/* ============================================================================
   v167 · PROVEEDORES DE IMAGEN DEL AVATAR — v171: registro, resolutor y adaptadores
   ÚNICOS en lib/image-gen.js (los mismos que el chat y el Image Studio).
   i2i = admite imagen de referencia (la evolución conserva la identidad).
   key: body.<bodyKey> (legado: gemini_key, hf_key…) → body.keys (el mapa del panel,
   bytgon_ai_keys_map aplanado, que Dragon Lab envía desde v171) → .env → null.
   Orden efectivo: lo elegido aquí (o por Bytgon con avatar_config) → el agente IMAGEN
   fijado en Nexus → Enrutado → tu proveedor general del panel / ⭐ Bytgon API Router
   (PRIMERO en cuanto tiene key; modelos vivos de su catálogo, caché 5 min) → otros
   con key → sin key (por si añades la key) → Pollinations SIEMPRE el último.
============================================================================ */
const AVATAR_NOTES = {
  bytgon_router: '⭐ Principal (api.bytgon.com): una key, todos los modelos de imagen; gpt-image-2.5 evoluciona a partir de la imagen anterior. Modelos del catálogo vivo.',
  gemini: 'Gratis con cuota. El mejor para conservar al MISMO dragón entre evoluciones (imagen a imagen).',
  openrouter: 'Usa tu key de OpenRouter para los modelos de imagen de Google (imagen a imagen).',
  openai: 'gpt-image-1: máxima calidad; la evolución usa /images/edits con la imagen anterior.',
  replicate: 'FLUX Kontext edita a partir de la imagen anterior; schnell es rápido y barato.',
  fal: 'Rápido; kontext conserva la identidad del dragón.',
  huggingface: 'Inference API (texto a imagen). No usa la imagen anterior: el dragón puede cambiar de aspecto.',
  together: 'FLUX schnell con capa gratuita (texto a imagen).',
  stability: 'SD3.5 / Ultra (texto a imagen).',
  pollinations: 'Siempre disponible. Último recurso: no conserva la identidad y no hace fondo transparente.',
};
const LEGACY_BODY_KEYS = { huggingface: 'hf_key' };
export const AVATAR_PROVIDERS = IMAGE_PROVIDER_IDS.filter(id => REG[id].avatar !== false && (REG[id].caps || []).includes('generate')).map(id => {
  const p = REG[id];
  return { id, name: (p.recommended ? '⭐ ' : '') + p.label, icon: p.icon, i2i: !!p.i2i, free: !!p.free, noKey: !!p.noKey, dynamic: !!p.dynamic, recommended: !!p.recommended,
    envs: p.envs || [], bodyKey: p.noKey ? '' : (LEGACY_BODY_KEYS[id] || (id + '_key')),
    models: p.models.slice(), key_url: p.key_url || '', note: AVATAR_NOTES[id] || p.note || '' };
});
const DEFAULT_ORDER = AVATAR_PROVIDERS.map(p => p.id);

/* keys que llegan en el body: alias legado (gemini_key, hf_key…) + mapa del panel (body.keys) */
function bodyKeys(body) {
  const out = {};
  if (body && body.keys && typeof body.keys === 'object') for (const [k, v] of Object.entries(body.keys)) if (typeof v === 'string' && v.trim()) out[k] = v;
  for (const p of AVATAR_PROVIDERS) if (p.bodyKey && body && typeof body[p.bodyKey] === 'string' && body[p.bodyKey].trim()) out[p.id] = body[p.bodyKey];
  return out;
}
function providerKey(p, body) {
  if (p.noKey) return 'free';
  const k = resolveKey(p.id, bodyKeys(body), process.env);
  return k ? k.key : null;
}
function keySource(p, body) {
  if (p.noKey) return 'free';
  const k = resolveKey(p.id, bodyKeys(body), process.env);
  return k ? k.source : null;
}
function keyLooksReal(p, key) { return keyLooksRealLib(p.id, key); }
function dataUrlOf(b64, mime = 'image/png') { return `data:${mime};base64,${b64}`; }

/** v171 · Modelos vivos del ⭐ router (caché 5 min). Llámalo antes de listProviders/resolveChain para tener el catálogo real. */
export async function warmImageModels(body = {}) {
  const k = resolveKey('bytgon_router', bodyKeys(body), process.env);
  try { return await listImageModels('bytgon_router', { key: k ? k.key : null, env: process.env }); } catch { return null; }
}
/** v171 · Enrutado 🧠 del panel (data/ai-routing.json) sin tumbar nada si no se puede leer. */
export async function readRoutingSafe() {
  try { const m = await import('./admin-providers.js'); return await m.readRoutingFromRepo({ maxAgeMs: 1_500 }); } catch { return null; }
}

/** Orden efectivo de proveedores: body > config del quest > enrutado 🧠 > política (router con key → general → con key → sin key → pollinations). */
export function resolveChain(body = {}, cfg = {}, extra = {}) {
  body = body || {}; cfg = cfg || {};
  /* v189 · el body puede fijar para ESTA petición quién pinta (painter: chat|auto|manual) y el presupuesto por imagen */
  const painter = String(body.painter || '').toLowerCase();
  const cfg2 = { ...cfg, ...(painter === 'chat' || painter === 'auto' ? { painter_mode: painter, provider_chain: [], image_provider: 'auto', strict_provider: false } : painter === 'manual' ? { painter_mode: 'manual' } : {}) };
  const budget = Number(body.budget_usd != null ? body.budget_usd : cfg2.budget_usd);
  const plan = planImageCandidates({ purpose: 'avatar', avatarCfg: cfg2, requested: body, routing: extra.routing || body.routing || null,
    userKeys: bodyKeys(body), env: process.env, generalProvider: body.general_provider || extra.generalProvider || null, includeKeyless: true, wantI2I: !!extra.wantI2I, transparent: extra.transparent !== false, budget_usd: budget > 0 ? budget : null });
  const chain = plan.candidates.map(c => c.provider);
  const models = {}; for (const c of plan.candidates) if (c.model) models[c.provider] = c.model;
  return { chain, primary: chain[0] || null, models, strict: plan.strict, source: plan.source, mode: plan.mode, candidates: plan.candidates, plan: describePlan(plan, { verb: 'Pintará' }), chat_note: plan.chat_note || null, budget_usd: budget > 0 ? budget : null, painter: cfg2.painter_mode || (plan.source === 'default' ? 'auto' : 'manual') };
}

/** Foto de proveedores para la UI / el agente (síncrona: usa el catálogo vivo ya cacheado por warmImageModels). */
export function listProviders(body = {}, cfg = {}, extra = {}) {
  body = body || {}; cfg = cfg || {};
  const eff = resolveChain(body, cfg, extra);
  const byId = {}; for (const c of eff.candidates) byId[c.provider] = c;
  const first = eff.candidates.find(c => c.ready) || eff.candidates[0] || null;
  return {
    mode: cfg.image_provider && cfg.image_provider !== 'auto' || (cfg.provider_chain && cfg.provider_chain.length) ? 'manual' : 'auto',
    image_provider: cfg.image_provider || 'auto',
    image_model: cfg.image_model || null,
    image_models: cfg.image_models || {},
    provider_chain: Array.isArray(cfg.provider_chain) ? cfg.provider_chain : [],
    strict_provider: !!cfg.strict_provider,
    effective_chain: eff.chain,
    source: eff.source, plan: eff.plan, recommended: 'bytgon_router',
    will_use: first ? { provider: first.provider, model: first.model, reason: first.reason, model_reason: first.model_reason, ready: !!first.ready } : null,
    order: publicCandidates(eff.candidates),
    routing_image: (extra.routing && extra.routing.agents && extra.routing.agents.image) || null,
    providers: AVATAR_PROVIDERS.map(p => {
      const key = providerKey(p, body);
      const ready = keyLooksReal(p, key);
      const models = p.dynamic ? providerModels(p.id) : p.models;
      const c = byId[p.id] || null;
      return {
        id: p.id, name: p.name, icon: p.icon, i2i: !!p.i2i, free: !!p.free, no_key: !!p.noKey, recommended: !!p.recommended, dynamic: !!p.dynamic,
        ready, key_source: !ready ? null : keySource(p, body),
        models, default_model: (c && c.model) || models[0], selected_model: (c && c.model) || null, reason: c ? c.reason : null,
        /* orden: primero lo que se intentará (chain); en modo estricto el resto va detrás, en el orden de siempre */
        key_url: p.key_url || null, note: p.note, order: eff.chain.indexOf(p.id) >= 0 ? eff.chain.indexOf(p.id) : 1000 + DEFAULT_ORDER.indexOf(p.id),
      };
    }).sort((a, b) => a.order - b.order),
  };
}

/* ---------- Image generation chain (v171: adaptadores en lib/image-gen.js) ---------- */
function candidatesFromChain(eff, keys, wantI2I) {
  const prev = Array.isArray(eff.candidates) ? eff.candidates : [];
  return (eff.chain || []).map(id => {
    id = normId(id); const p = REG[id]; if (!p) return null;
    const k = resolveKey(id, keys, process.env);
    const mm = chooseModel(id, eff.models && eff.models[id], {}, { i2i: wantI2I && p.i2i });
    const old = prev.find(c => c.provider === id);
    return { provider: id, label: p.label, model: mm.model, model_reason: mm.reason, key: k ? k.key : null, ready: !!k, baseUrl: p.baseUrl ? p.baseUrl(process.env) : null,
      i2i: !!p.i2i, kind: p.kind || id, reason: old ? old.reason : '' };
  }).filter(Boolean);
}
// Recorre los proveedores en el orden efectivo. Devuelve { base64, mime, provider, model, tried } o lanza (err.tried).
export async function genImage({ prompt, refBase64, body = {}, cfg = {}, chainOverride = null, routing = null, want = null, useReference = true }) {
  body = body || {};
  const ref = useReference === false ? null : (refBase64 || null);
  const eff = chainOverride || resolveChain(body, cfg, { routing, wantI2I: !!ref, transparent: !(want && want.transparent === false) });
  const keys = bodyKeys(body);
  let cands = candidatesFromChain(eff, keys, !!ref);
  if (eff.strict) cands = cands.slice(0, 1);   // «solo el primero (sin respaldo)»
  const w = { transparent: true, aspect_ratio: '1:1', stream: false, ...(want || {}) };
  if (w.background === 'opaque' || w.transparent === false) { w.transparent = false; delete w.background; }
  try {
    const out = await generateWithFallback({ candidates: cands, prompt, refBase64: ref, transparent: w.transparent !== false, width: 1024, height: 1024, enhance: true, userKeys: keys, env: process.env, want: w,
      errorMessage: eff.strict ? `El proveedor elegido (${eff.primary}) no pudo generar la imagen.` : 'Todos los proveedores de imagen fallaron o no tienen key. Añade una key (⭐ Bytgon API Router recomendado, Gemini gratis) en Nexus → Proveedores, en Setup → ② Inteligencia o en Dragon Lab → 🎨 Proveedores.' });
    const noRefsSkipped = (out.tried || []).filter(t => t.code === 'no_refs').map(t => t.provider + (t.model ? ' · ' + t.model : ''));
    return { base64: out.base64, mime: out.mime || 'image/png', provider: out.provider, model: out.model || null, i2i: !!out.i2i, tried: out.tried, reason: out.reason || null,
      cost_usd: (typeof out.cost_usd === 'number' && isFinite(out.cost_usd)) ? out.cost_usd : null, request_id: out.request_id || null, options_used: out.options_used || null, ignored_options: out.ignored_options || [], notes: out.notes || [],
      reference_used: !!(ref && out.i2i), reference_wanted: !!ref, no_refs_skipped: noRefsSkipped };
  } catch (e) {
    /* v189 · mensaje claro cuando el modelo elegido no acepta la imagen de referencia */
    const nr = (e && e.tried || []).find(t => t.code === 'no_refs');
    if (nr && ref) { const e2 = new Error(`El modelo elegido (${nr.provider}${nr.model ? ' · ' + nr.model : ''}) no acepta imagen de referencia: elige otro modelo (con «image-edit»/referencias) o desactiva «partir de la imagen actual».`); e2.status = 400; e2.tried = e.tried; e2.code = 'no_refs'; throw e2; }
    throw e;
  }
}

/* ---------- Prompt builders ---------- */
// Hard transparency instruction shared by every prompt. Modern Gemini /
// Nano-Banana image models honor explicit alpha-channel wording very well.
const TRANSPARENT_BG = 'IMPORTANT: output must be a PNG with a 100% transparent background (alpha channel cutout). NO background scenery, NO solid color fill, NO floor, NO shadow plate, NO gradient — only the dragon as an isolated subject floating on pure transparency, like a sticker / die-cut asset, clean alpha edges, no halo, no matte.';

/* v220 · buildPrompts (especie «small adorable … dragon hatchling» o «majestic evolved dragon», libreta y pluma al pensar, estilo
   «cinematic», «battle marks» y paleta impuestos) se ha retirado: los prompts salen de la ficha del usuario (lib/av-prompt.js). */

/* ---------- Manifest ops ---------- */
export async function readManifest(ctx) {
  const m = await storeReadJson(ctx, MANIFEST_PATH, null);
  return (m && typeof m === 'object') ? { current: null, history: [], updatedAt: null, ...m } : { current: null, history: [], updatedAt: null };
}
async function writeManifest(ctx, manifest, msg, email) {
  await storeWriteJson(ctx, MANIFEST_PATH, manifest, msg + ` (${email})`);
}
export async function readQuestConfig(ctx) {
  const q = await storeReadJson(ctx, QUEST_PATH, null);
  return (q && q.config && typeof q.config === 'object') ? q.config : {};
}

/* ---------- v34: Manual edition helpers (image upload + prompts + personality) ---------- */
const VALID_STATES = ['base', 'thinking', 'sleeping'];

function pickVersion(manifest, requested) {
  const v = String(requested || '').trim();
  if (v && /^v\d+$/i.test(v)) return v;
  return manifest?.current || null;
}

function dataUrlToBase64(input) {
  if (!input) return null;
  const s = String(input);
  if (s.startsWith('data:')) {
    const i = s.indexOf(',');
    return i >= 0 ? s.slice(i + 1).replace(/\s+/g, '') : null;
  }
  return s.replace(/\s+/g, '');
}

/* v220 · antes se escribía lo que llegara con el nombre <pose>.png (un JPG, un vídeo o cualquier cosa). Con disco pasa por
   lib/av-media.js: comprueba que es una imagen de verdad, la deja en PNG real (con su transparencia), limita peso y tamaño, hace
   copia de la anterior y la fija. Sin disco (sin ffmpeg) se comprueba al menos la firma del archivo y el peso. */
async function uploadStateImage(ctx, { email, body }) {
  const state = String(body?.state || '').toLowerCase();
  if (!VALID_STATES.includes(state)) {
    const e = new Error('Invalid state. Use base | thinking | sleeping.'); e.status = 400; throw e;
  }
  const b64 = dataUrlToBase64(body?.imageBase64 || body?.dataUrl);
  if (!b64 || b64.length < 64) {
    const e = new Error('Missing imageBase64 (PNG/JPG data URL or raw base64).'); e.status = 400; throw e;
  }
  const manifest = await readManifest(ctx);
  const version = pickVersion(manifest, body?.version);
  if (!version) {
    const e = new Error('Todavía no hay ninguna versión del avatar: créala en Avatar Lab (' + LAB_EVOLVE.replace('#/evolucion', '#/poses') + ').'); e.status = 409; throw e;
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > 16 * 1048576) { const e = new Error('La imagen pesa demasiado: el máximo son 16 MB.'); e.status = 413; throw e; }
  const isImg = (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) || (buf[0] === 0xff && buf[1] === 0xd8) || (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') || buf.slice(0, 3).toString('latin1') === 'GIF';
  if (!isImg) { const e = new Error('Eso no es una imagen (sirven PNG, JPG y WebP).'); e.status = 415; throw e; }
  if (diskOk()) {
    const M = (await import('../lib/av-media.js')).default;
    const dir = path.join(ROOT(), 'data', 'avatar', 'incoming'); fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, 'panel-' + crypto.randomBytes(8).toString('hex') + '.bin'); fs.writeFileSync(tmp, buf, { mode: 0o600 });
    try {
      const r = await M.setPoseImage({ version, pose: state, fromAbs: tmp, origin: 'upload' });
      const m2 = await readManifest(ctx);
      return { ok: true, version, state, pinned: (m2.pinned || {})[version] || {}, urls: manifestUrls(version), stored: { disk: true }, filled: r.filled || [], by: email };
    } finally { try { fs.unlinkSync(tmp); } catch { /* ya no está */ } }
  }
  const rel = `memory/avatars/${version}/${state}.png`;
  const w = await storeWriteB64(ctx, rel, b64, `chore(avatar): manual upload ${version}/${state}.png (${email})`);
  /* v74 — PIN: una imagen arrastrada/subida queda FIJADA para esa evolución
     y GANA en todos los modos (auto/manual/local). Se registra en el manifest
     para que todos los renderizadores lo respeten. */
  const next = { ...manifest, updatedAt: new Date().toISOString(),
    pinned: { ...(manifest.pinned || {}), [version]: { ...((manifest.pinned || {})[version] || {}), [state]: true } } };
  await writeManifest(ctx, next, `chore(avatar): manual replace ${state} (pinned)`, email);
  return { ok: true, version, state, pinned: next.pinned[version], urls: manifestUrls(version), stored: w };
}

async function pinState(ctx, { email, body }) {
  const state = String(body?.state || '').toLowerCase();
  if (!VALID_STATES.includes(state)) { const e = new Error('Invalid state.'); e.status = 400; throw e; }
  const manifest = await readManifest(ctx);
  const version = pickVersion(manifest, body?.version);
  if (!version) { const e = new Error('No avatar version exists yet.'); e.status = 409; throw e; }
  const pinned = { ...(manifest.pinned || {}) };
  pinned[version] = { ...(pinned[version] || {}) };
  if (body?.pinned === false) delete pinned[version][state]; else pinned[version][state] = true;
  if (!Object.keys(pinned[version]).length) delete pinned[version];
  const next = { ...manifest, pinned, updatedAt: new Date().toISOString() };
  await writeManifest(ctx, next, `chore(avatar): ${body?.pinned === false ? 'unpin' : 'pin'} ${version}/${state}`, email);
  return { ok: true, version, state, pinned: next.pinned };
}

async function getPrompts(ctx, { query }) {
  const manifest = await readManifest(ctx);
  const version = pickVersion(manifest, query.get('version'));
  if (!version) return { ok: true, version: null, promptJson: null };
  const promptJson = await storeReadJson(ctx, `memory/avatars/${version}/prompt.json`, null);
  return { ok: true, version, promptJson };
}

async function savePrompts(ctx, { email, body }) {
  const manifest = await readManifest(ctx);
  const version = pickVersion(manifest, body?.version);
  if (!version) { const e = new Error('No avatar version exists yet.'); e.status = 409; throw e; }
  const rel = `memory/avatars/${version}/prompt.json`;
  const existing = (await storeReadJson(ctx, rel, {})) || {};
  const incomingPrompts = body?.prompts || {};
  const merged = {
    ...existing,
    version,
    summary: typeof body?.summary === 'string' ? body.summary : existing.summary,
    reason:  typeof body?.reason  === 'string' ? body.reason  : existing.reason,
    prompts: {
      base:     typeof incomingPrompts.base     === 'string' ? incomingPrompts.base     : existing.prompts?.base,
      thinking: typeof incomingPrompts.thinking === 'string' ? incomingPrompts.thinking : existing.prompts?.thinking,
      sleeping: typeof incomingPrompts.sleeping === 'string' ? incomingPrompts.sleeping : existing.prompts?.sleeping,
    },
    editedAt: new Date().toISOString(),
    editedBy: email,
  };
  await storeWriteJson(ctx, rel, merged, `chore(avatar): manual edit prompts ${version} (${email})`);
  // Mirror summary/reason into manifest history entry for that version
  try {
    const m2 = await readManifest(ctx);
    let touched = false;
    (m2.history || []).forEach(h => {
      if (h.version === version) {
        if (typeof body?.summary === 'string') { h.summary = body.summary.slice(0, 240); touched = true; }
        if (typeof body?.reason  === 'string') { h.reason  = body.reason;                 touched = true; }
      }
    });
    if (touched) { m2.updatedAt = merged.editedAt; await writeManifest(ctx, m2, `chore(avatar): sync manifest meta ${version}`, email); }
  } catch {}
  return { ok: true, version, promptJson: merged };
}

async function getPersonality(ctx) {
  const data = await storeReadJson(ctx, PERSONALITY_PATH, {});
  return { ok: true, personality: data || {} };
}

async function savePersonality(ctx, { email, body }) {
  let next = body?.personality;
  if (next == null && typeof body?.json === 'string') {
    try { next = JSON.parse(body.json); }
    catch (e) { const err = new Error('Invalid JSON: ' + e.message); err.status = 400; throw err; }
  }
  if (!next || typeof next !== 'object') { const e = new Error('Missing "personality" object.'); e.status = 400; throw e; }
  next.lastManualEditAt = new Date().toISOString();
  next.lastManualEditBy = email;
  await storeWriteJson(ctx, PERSONALITY_PATH, next, `chore(avatar): manual edit personality (${email})`);
  return { ok: true, personality: next };
}

/* ---------- v220 · la evolución ya no se pinta aquí ----------
   Se conserva la función (misma firma) para un agente ANTERIOR que siga en memoria hasta el reinicio y la llame: contesta sin
   pintar y SIN error —un error sin `tried` le haría caer a su motor «v23», que es justo el que hay que evitar—. */
export async function evolveAvatar(ctx, { email, body } = {}) {
  const manifest = await readManifest(ctx);
  return { ok: true, unchanged: true, moved: true, current: manifest.current || null, urls: manifest.current ? manifestUrls(manifest.current) : null, reason: 'evolution moved to Avatar Lab',
    note: 'Nothing was painted. An evolution is now prepared with its PRICE, painted as a PREVIEW and adopted by the user: open ' + LAB_EVOLVE + ' (after the restart you also have the avatar_evolve tool). The look comes from the avatar sheet the user writes, not from the personality file.', lab: LAB_EVOLVE };
}

/* ---------- v167 · prueba rápida de un proveedor (no guarda nada) ---------- */
async function testProvider(ctx, { body }) {
  const id = normId(body?.provider || '');
  const p = AVATAR_PROVIDERS.find(x => x.id === id);
  if (!p) { const e = new Error('Proveedor desconocido: ' + id + ' (usa: ' + AVATAR_PROVIDERS.map(x => x.id).join(', ') + ')'); e.status = 400; throw e; }
  if (p.dynamic) await warmImageModels(body);   /* v171: modelos vivos del ⭐ router */
  const eff = { chain: [id], primary: id, models: body?.model ? { [id]: String(body.model) } : {}, strict: true, source: 'body', mode: 'manual' };
  const t0 = Date.now();
  /* v220: la prueba enseña cómo dibuja ese pintor al avatar DEL USUARIO (su ficha); sin ficha, un personaje neutro */
  let prompt = 'A small friendly mascot character, simple clean sticker style. ' + TRANSPARENT_BG;
  try { const P = (await import('../lib/av-profile.js')).default; const PR = (await import('../lib/av-prompt.js')).default; const { profile } = await P.read(); if (!P.isEmpty(profile)) prompt = PR.buildPrompt({ profile, pose: 'base', refs: [], transparent: true }).prompt; } catch { /* sin ficha o sin el módulo: el neutro */ }
  const io = (body && body.image_options && typeof body.image_options === 'object') ? body.image_options : {};
  const want = { quality: io.quality || undefined, aspect_ratio: io.aspect_ratio || '1:1', resolution: io.resolution || undefined, transparent: io.background !== 'opaque', stream: false };
  try {
    const img = await genImage({ prompt, refBase64: null, body: body || {}, cfg: {}, chainOverride: eff, want });
    try { usageLedger.record({ provider: img.provider, model: img.model || '', kind: 'image', purpose: 'avatar:test', cost: typeof img.cost_usd === 'number' ? img.cost_usd : 0, exact: typeof img.cost_usd === 'number', ...(typeof img.cost_usd === 'number' ? {} : { unknown: true }), units: { images: 1 }, label: 'prueba Dragon Lab', ms: Date.now() - t0, ok: true }); } catch {}
    return { ok: true, provider: id, model: img.model, ms: Date.now() - t0, mime: img.mime, data_url: dataUrlOf(img.base64, img.mime), tried: img.tried, cost_usd: img.cost_usd, options_used: img.options_used, ignored_options: img.ignored_options };
  } catch (e) {
    return { ok: false, provider: id, ms: Date.now() - t0, error: e.message, tried: e.tried || [] };
  }
}

/* ---------- v189 · opciones del Dragon Lab: quién pinta, modelos del ⭐ router con precio y capacidades, presets, presupuesto, estimación ---------- */
const PRESET_CAPS = { cheap: 0.03, balanced: 0.12, best: 0.45 };
function priceOfQuality(m, quality, resolution) {
  const p = m && m.pricing; if (!p) return null; const n = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
  const lines = Array.isArray(p.lines) ? p.lines : [];
  const q = String(quality || '').toLowerCase(); const r = String(resolution || '').toUpperCase();
  const cand = lines.filter(l => (!q || q === 'auto' || !l.q || String(l.q).toLowerCase() === q) && (!r || !l.res || String(l.res).toUpperCase() === r)).map(l => n(l.price ?? l.usd)).filter(x => x != null);
  if (cand.length) return (!q || q === 'auto') ? Math.min(...cand) : Math.max(...cand);
  if (!q || q === 'auto' || q === 'low') return imagePriceMin(m); if (q === 'max' || q === 'xhigh' || q === 'high') return imagePriceMax(m);
  const a = imagePriceMin(m), b = imagePriceMax(m); return a != null && b != null ? (a + b) / 2 : (b ?? a);
}
export async function avatarOptions(body = {}, cfg = {}, extra = {}) {
  body = body || {}; cfg = cfg || {};
  const MR = (await import('../lib/media-router.js')).default;
  const keys = bodyKeys(body); const rk = resolveKey('bytgon_router', keys, process.env);
  const general = normId(body.general_provider || '');
  const gp = general ? REG[general] : null; const gk = general ? resolveKey(general, keys, process.env) : null;
  const chat = { provider: general || null, label: gp ? gp.label : (general || null), paints: !!(gp && (gp.caps || []).includes('generate') && gp.avatar !== false && general !== 'pollinations'), ready: !!gk, i2i: !!(gp && gp.i2i) };
  chat.note = !general ? 'No hay proveedor de chat seleccionado en el panel.' : !chat.paints ? `${chat.label} no genera imágenes: se usará la siguiente opción (⭐ Bytgon API Router si tiene key).` : !chat.ready ? `${chat.label} no tiene key en el panel.` : `${chat.label} puede pintar${chat.i2i ? ' y acepta referencias' : ' (sin imagen de referencia: no parte del dragón actual)'}.`;
  let models = []; let catalogNote = null;
  if (rk) { try { const cat = await MR.loadCatalog({ provider: 'bytgon_router', key: rk.key, baseUrl: REG.bytgon_router.baseUrl(process.env), maxAgeMs: 300000 }); models = MR.byType(cat, 'image'); if (cat.note) catalogNote = cat.note; } catch (e) { catalogNote = 'No se pudo leer el catálogo del router: ' + String(e.message || e).slice(0, 120); } }
  const rows = models.map(m => { const o = m.options || {}; return { id: m.id, name: m.name && m.name !== m.id ? m.name : null, price_min: imagePriceMin(m), price_max: imagePriceMax(m), price_hint: MR.priceHint(m) || null, lines: (m.pricing && Array.isArray(m.pricing.lines) ? m.pricing.lines : []).map(l => ({ label: l.label, price: l.price ?? l.usd, q: l.q || null, res: l.res || null })).slice(0, 24), refs: !!o.input_references, refs_max: o.input_references && o.input_references.max != null ? o.input_references.max : (o.input_references ? 1 : 0), quality: Array.isArray(o.quality) ? o.quality : null, aspect_ratio: Array.isArray(o.aspect_ratio) ? o.aspect_ratio : null, resolution: Array.isArray(o.resolution) ? o.resolution : null, background: !!o.background, score: MR.scoreModel(m, { refs: 1, transparent: true }), free: !!m.free }; }).sort((a, b) => b.score - a.score);
  const pick = (cap, needRefs) => rows.find(r => r.price_max != null && r.price_max <= cap && (!needRefs || r.refs)) || rows.find(r => r.price_max != null && r.price_max <= cap) || null;
  const presets = {};
  for (const [k, cap] of Object.entries(PRESET_CAPS)) { const r = pick(cap, true); presets[k] = r ? { model: r.id, price_min: r.price_min, price_max: r.price_max, price_hint: r.price_hint, refs: r.refs, cap } : null; }
  const io = cfg.image_options && typeof cfg.image_options === 'object' ? cfg.image_options : {};
  const painter = cfg.painter_mode || (cfg.provider_chain && cfg.provider_chain.length ? 'manual' : (cfg.image_provider && cfg.image_provider !== 'auto' ? 'manual' : 'chat'));
  const eff = resolveChain({ ...body, painter: body.painter || painter }, cfg, { routing: extra.routing || null, wantI2I: cfg.use_reference !== false, transparent: io.background !== 'opaque' });
  const first = eff.candidates.find(c => c.ready) || eff.candidates[0] || null;
  let estimate = null;
  if (first) { const row = first.provider === 'bytgon_router' ? rows.find(r => r.id === first.model) : null; const per = row ? priceOfQuality({ pricing: { lines: row.lines, per_call_min: row.price_min, per_call_max: row.price_max } }, io.quality, io.resolution) : null; estimate = { provider: first.provider, model: first.model, per_image: per, total: per != null ? Math.round(per * 3 * 1e6) / 1e6 : null, known: per != null, refs: row ? row.refs : !!(REG[first.provider] && REG[first.provider].i2i), free: !!(REG[first.provider] && REG[first.provider].free) }; }
  return { ok: true, painter, chat, router: { ready: !!rk, key_source: rk ? rk.source : null, models: rows, note: catalogNote }, presets, budget: { min: 0.01, max: 1, step: 0.01, value: cfg.budget_usd || null }, config: { painter_mode: painter, image_options: io, use_reference: cfg.use_reference !== false, budget_usd: cfg.budget_usd || null, preset: cfg.preset || null, image_provider: cfg.image_provider || 'auto', image_model: cfg.image_model || null, image_models: cfg.image_models || {}, provider_chain: cfg.provider_chain || [], strict_provider: !!cfg.strict_provider }, plan: eff.plan, will_use: first ? { provider: first.provider, model: first.model, reason: first.reason, ready: !!first.ready, i2i: !!first.i2i } : null, chat_note: eff.chat_note || null, estimate, order: publicCandidates(eff.candidates) };
}

/* ---------- Main handler ---------- */
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-bytgon-device');
  if (req.method === 'OPTIONS') return res.status(204).end();

  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  const ghOk = !!(token && repo);
  if (!ghOk && !diskOk()) return res.status(500).json({ error: 'Server not configured (GITHUB_TOKEN/REPO).' });
  const ctx = { repo, branch, token, ghOk };

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || (req.method === 'POST' ? 'evolve' : 'current');

  // ----- Anonymous endpoint: only returns public URLs from the manifest -----
  if (req.method === 'GET' && action === 'current_public') {
    try {
      const manifest = await readManifest(ctx);
      /* v74 — incluye pinned + config de imagen (modo/tipo/color) para que
         TODOS los renderizadores resuelvan igual: pinned SIEMPRE gana. */
      const qcfg = await readQuestConfig(ctx);
      /* v220: sin sesión solo viaja lo que hace falta para pintar (modo, tipo y color): quién pinta, con qué modelo y el tope de gasto, no */
      const pub = { image_mode: qcfg && qcfg.image_mode, dragon_type: qcfg && qcfg.dragon_type, color: qcfg && qcfg.color };
      if (!manifest.current) return res.status(200).json({ ok: true, current: null, urls: null, pinned: manifest.pinned || {}, config: pub });
      return res.status(200).json({ ok: true, current: manifest.current, urls: manifestUrls(manifest.current), pinned: manifest.pinned || {}, config: pub });
    } catch (e) { return res.status(500).json({ error: e.message }); }
  }

  // ----- Authenticated endpoints below (v167: verificador compartido = Google · 🎫 pase · Desktop) -----
  let email;
  try {
    const a = await verifyFirebaseHeaderOrThrow(req);
    email = (a.email || '').toLowerCase();
    if (!a.payload.__ownerLocal && !a.payload.email_verified) return res.status(403).json({ error: 'Not allowed: ' + email + ' (email no verificado)' });
  } catch (e) {
    const msg = String(e?.message || e);
    if (/misconfig/i.test(msg)) return res.status(500).json({ error: 'Server not configured (FIREBASE/ADMIN_EMAILS).' });
    if (/not admin/i.test(msg)) return res.status(403).json({ error: msg });
    return res.status(401).json({ error: /Unauthorized/i.test(msg) ? msg : 'Invalid token: ' + msg });
  }

  let body = {};
  if (req.method === 'POST') {
    try {
      if (req.body && typeof req.body === 'object') body = req.body;
      else {
        const chunks = []; for await (const c of req) chunks.push(c);
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      }
    } catch { return res.status(400).json({ error: 'Bad JSON body' }); }
  }

  try {
    if (action === 'manifest') {
      const manifest = await readManifest(ctx);
      return res.status(200).json({ ok: true, manifest });
    }
    if (action === 'current') {
      const manifest = await readManifest(ctx);
      const qcfg = await readQuestConfig(ctx);
      /* v220: la vista de poses (imagen, vídeo, qué se ve) y el nombre de la ficha, para que el panel no tenga que pedirlos aparte */
      let extra = {}; try { const M = (await import('../lib/av-media.js')).default; const P = (await import('../lib/av-profile.js')).default; const { profile } = await P.read(); extra = { view: await M.viewNow(), name: profile.name || '', kind: profile.kind || '' }; } catch { /* sin los módulos nuevos: como antes */ }
      if (!manifest.current) return res.status(200).json({ ok: true, current: null, urls: null, manifest, pinned: manifest.pinned || {}, config: qcfg, ...extra });
      return res.status(200).json({ ok: true, current: manifest.current, urls: manifestUrls(manifest.current), manifest, pinned: manifest.pinned || {}, config: qcfg, ...extra });
    }
    if (action === 'providers') {
      const qcfg = await readQuestConfig(ctx);
      /* v171 — catálogo vivo del ⭐ router + enrutado 🧠 antes de la foto (las keys del panel llegan en body.keys) */
      const [routing] = await Promise.all([readRoutingSafe(), warmImageModels(body)]);
      return res.status(200).json({ ok: true, ...listProviders(body, qcfg, { routing }), config: qcfg });
    }
    if (action === 'test_provider') {
      const result = await testProvider(ctx, { body });
      return res.status(200).json(result);
    }
    if (action === 'options') {   /* v189 */
      const qcfg = await readQuestConfig(ctx);
      const [routing] = await Promise.all([readRoutingSafe(), warmImageModels(body)]);
      return res.status(200).json(await avatarOptions(body, qcfg, { routing }));
    }
    if (action === 'bootstrap' || action === 'evolve') {   /* v220: el clic que pintaba sin enseñar ni el precio ni el resultado */
      return res.status(409).json({ ok: false, code: 'use_lab', error: 'La evolución se prepara ahora en Avatar Lab: verás el precio antes de pintar y el resultado antes de adoptarlo. Ábrelo en ' + LAB_EVOLVE, lab: LAB_EVOLVE });
    }
    if (action === 'upload_state_image') return res.status(200).json(await uploadStateImage(ctx, { email, body }));
    if (action === 'pin_state')          return res.status(200).json(await pinState(ctx, { email, body }));
    if (action === 'get_prompts')        return res.status(200).json(await getPrompts(ctx, { query: url.searchParams }));
    if (action === 'save_prompts')       return res.status(200).json(await savePrompts(ctx, { email, body }));
    if (action === 'get_personality')    return res.status(200).json(await getPersonality(ctx));
    if (action === 'save_personality')   return res.status(200).json(await savePersonality(ctx, { email, body }));
    return res.status(400).json({ error: 'Unknown action: ' + action });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message, tried: e.tried });
  }
}
