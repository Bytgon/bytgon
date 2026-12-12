// lib/pv-video.js — 🐲 Bytgon · v209 · VÍDEO por la vía que toca
// =====================================================================
// Hasta la v207 `generate_video` solo conocía tres caminos (⭐ Bytgon Router → Replicate → fal) y no miraba qué había seleccionado en
// el chat. Este módulo decide por dónde sale un vídeo con la MISMA norma que las imágenes (lib/pv-caps.js):
//   pedido en la llamada → lo seleccionado (si es una suscripción o cuenta que hace vídeo) → ruta fija de Enrutado → la norma del dueño
//   (preguntar · Router y si no gratis · solo gratis · cualquiera).
// y ejecuta las vías que no son las tres de siempre (adaptadores de lib/pv-media.js). Para el Router, Replicate y fal devuelve
// { provider, model } y el código anterior de api/admin-ai.js sigue haciendo exactamente lo mismo que hacía.
//
// run() → null                      seguir con el orden de siempre (no hay nada que decidir)
//         { provider, model? }      usar esa vía de las de siempre
//         { result }                resultado a devolver tal cual (vídeo hecho por una vía nueva, needs_choice sin gastar, o error)
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import PVC from './pv-caps.js';
import PM from './pv-media.js';

export const PV_VIDEO_BUILD = '209.0';
const LEGACY = new Set(['bytgon_router', 'replicate', 'fal']);
const firstKey = (v) => String(v || '').split(/[\n,;]+/)[0].trim();
const isAuto = (m) => { const s = String(m == null ? '' : m).trim().toLowerCase(); return !s || s === 'auto' || s === 'best' || s === 'mejor'; };

/** Registro de vías de vídeo: las tres de siempre + las de lib/pv-media.js (VIDEO). */
export function registry() {
  return {
    bytgon_router: { label: 'Bytgon API Router', legacy: true, aliases: ['bytgon_router', 'BYTGON_ROUTER_API_KEY'], envs: ['BYTGON_ROUTER_API_KEY'], i2v: true, star: true },
    replicate: { label: 'Replicate', legacy: true, aliases: ['replicate', 'REPLICATE_API_TOKEN'], envs: ['REPLICATE_API_TOKEN'], i2v: true },
    fal: { label: 'fal.ai', legacy: true, aliases: ['fal', 'FAL_KEY'], envs: ['FAL_KEY'], i2v: true },
    ...PM.VIDEO,
  };
}
export function keyOf(id, userKeys = {}, env = process.env) {
  const p = registry()[id]; if (!p) return null; if (p.noKey) return 'free';
  for (const a of p.aliases || []) { const v = userKeys && userKeys[a]; if (v && firstKey(v).length >= 8) return firstKey(v); }
  for (const e of p.envs || []) { const v = env && env[e]; if (v && firstKey(v).length >= 8) return firstKey(v); }
  return null;
}
const norm = (id) => { const s = String(id || '').trim().toLowerCase().replace(/-/g, '_'); return ({ router: 'bytgon_router', bytgon: 'bytgon_router', hf: 'huggingface', hugging_face: 'huggingface' })[s] || s; };

/**
 * Lista ordenada de candidatos { provider, label, model, ready, tier, legacy, no_key?, free_model?, text_provider?, reason }.
 * tier 1 = pedido / seleccionado / ruta fija · 2 = Router · 3 = otras con key · 4 = gratis.
 */
export function plan({ requested = '', model = '', route = null, gate = null, general = '', userKeys = {}, env = process.env, i2v = false } = {}) {
  const REG = registry(); const out = []; const seen = new Set();
  const push = (id, mdl, tier, reason) => {
    id = norm(id); const p = REG[id]; if (!p || seen.has(id)) return; if (i2v && p.i2v === false && tier > 1) return;
    const k = keyOf(id, userKeys, env); seen.add(id);
    const m = !isAuto(mdl) ? String(mdl) : ((gate && gate.policy === 'free' && p.freeModel) ? p.freeModel : (i2v && p.i2vModel) || p.def || null);
    out.push({ provider: id, label: p.label, model: m, ready: !!k, key: k === 'free' ? null : k, tier, legacy: !!p.legacy, reason,
      ...(p.noKey ? { no_key: true } : {}), ...(p.freeModel && (!m || m === p.freeModel) ? { free_model: p.freeModel } : {}), ...(p.text ? { text_provider: p.text } : {}), ...(p.price ? { price_hint: p.price } : {}) });
  };
  const req = norm(requested);
  if (req && req !== 'auto') push(req, model, 1, 'pedido en esta llamada');
  else {
    if (gate && gate.mode === 'selected' && gate.first) push(gate.first.engine, !isAuto(model) ? model : gate.first.model, 1, 'es lo que tienes seleccionado en el chat');
    if (route && route.mode === 'fixed' && route.provider) push(route.provider, !isAuto(model) ? model : route.model, 1, 'fijado en Proveedores → Enrutado (vídeo)');
    /* como en las imágenes: el proveedor del chat, si hace vídeo y tiene key, va delante del Router */
    { const gp = PVC.profile(general); const ge = gp && !gp.media_only && gp.kinds && gp.kinds.video && gp.kinds.video.ok ? gp.kinds.video.engine : null; if (ge && ge !== 'bytgon_router' && REG[ge] && keyOf(ge, userKeys, env)) push(ge, seen.size ? null : model, 2, 'tu proveedor del chat'); }
    push('bytgon_router', seen.size ? null : model, 2, 'proveedor principal ⭐ Bytgon API Router');
    for (const id of Object.keys(REG)) { const p = REG[id]; if (!p.noKey && !p.legacy && keyOf(id, userKeys, env)) push(id, null, 3, 'tiene key'); }
    for (const id of ['replicate', 'fal']) if (keyOf(id, userKeys, env)) push(id, null, 3, 'tiene key');
    for (const id of Object.keys(REG)) if (REG[id].noKey) push(id, null, 4, 'gratis y sin key');
  }
  return out;
}
export const publicCandidates = (c) => (c || []).map((x) => ({ provider: x.provider, label: x.label, model: x.model, ready: !!x.ready, tier: x.tier, reason: x.reason, ...(x.no_key ? { free: true } : {}), ...(x.free_model ? { free_model: x.free_model } : {}) }));

/** Guarda un vídeo remoto en assets/generated/ (las direcciones de los proveedores caducan). Devuelve { path, preview, bytes, mime } o null. */
export async function saveLocal(url, { projectRoot, headers = null, maxBytes = 200 * 1024 * 1024, local = false } = {}) {
  try {
    if (!PM.safeResultUrl(url, { local })) return null;   /* solo https público (o bucle local si el servicio es un simulador) */
    const r = await fetch(url, { headers: headers || {}, signal: AbortSignal.timeout(180000) }); if (!r.ok) return null;
    const len = Number(r.headers.get('content-length') || 0); if (len && len > maxBytes) return null;
    const buf = Buffer.from(await r.arrayBuffer()); if (!buf.length || buf.length > maxBytes) return null;
    const mime = (r.headers.get('content-type') || 'video/mp4').split(';')[0]; const ext = mime.includes('webm') ? 'webm' : mime.includes('quicktime') ? 'mov' : 'mp4';
    const rel = 'assets/generated/video_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6) + '.' + ext;
    const root = projectRoot || process.env.BYTGON_PROJECT_ROOT || process.cwd(); const abs = path.resolve(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf);
    return { path: rel, preview: '/api/asset?path=' + encodeURIComponent(rel), bytes: buf.length, mime };
  } catch { return null; }
}

/** Decide y, si la vía es de las nuevas, ejecuta. Ver la cabecera para lo que devuelve. */
export async function run({ args = {}, ctx = {}, userKeys = {}, env = process.env, route = null, staged = [], timeLeft = 120000, onProgress = null } = {}) {
  const requested = String(args.provider || 'auto'); const i2v = !!(args.first_frame || args.image_url || args.image || (Array.isArray(args.references) && args.references.length));
  const fixed = route && route.mode === 'fixed' && route.provider ? route : null;
  const g = PVC.gate('video', { selected: ctx.aiProvider || '', chatModel: ctx.aiModel || null, requested, fixedRoute: fixed });
  const all = plan({ requested, model: args.model, route: fixed, gate: g, general: g.off ? '' : (ctx.aiProvider || ''), userKeys, env, i2v });
  const ga = PVC.applyGate(all, g);
  if (ga.ask) return { result: PVC.askResult('video', g, all) };
  const cands = ga.candidates;
  const ready = cands.filter((c) => c.ready);
  if (!ready.length) {
    if (g.mode !== 'explicit' && g.policy !== 'any') return { result: { ok: false, error: `Tu norma para los medios es «${PVC.POLICY_TEXT[g.policy]}» y no hay ninguna vía así para vídeo. Cámbiala en Proveedores → Medios o pide un proveedor concreto.`, policy: g.policy, order: publicCandidates(all) } };
    return null;                                         /* sin nada listo: el código de siempre da su mensaje («falta la key del Router…») */
  }
  /* lo primero listo es una de las vías de siempre → la ejecuta el código anterior (con su propio respaldo solo si la norma lo permite) */
  if (ready[0].legacy) {
    if (g.mode === 'explicit') return null;
    if (g.policy === 'any' && g.mode === 'policy') return null;                       /* comportamiento anterior, intacto */
    return { provider: ready[0].provider, ...(ready[0].model ? { model: ready[0].model } : {}) };
  }
  const tried = []; const want = { prompt: String(args.prompt || ''), duration: args.duration, resolution: args.resolution, aspect_ratio: args.aspect_ratio, seed: args.seed, generate_audio: args.generate_audio, first_frame: args.first_frame || args.image_url || args.image || null, last_frame: args.last_frame || null };
  for (const c of ready) {
    if (c.legacy) return { provider: c.provider, ...(c.model ? { model: c.model } : {}) };   /* siguiente en la lista: una de las de siempre */
    const t0 = Date.now(); const ad = PM.VIDEO_ADAPTERS[c.provider];
    if (!ad) { tried.push({ provider: c.provider, skipped: 'sin adaptador' }); continue; }
    try {
      const waitMs = Math.max(20000, Math.min(Number(args.wait) > 0 ? Number(args.wait) * 1000 : 240000, timeLeft - 25000));
      const out = await ad({ key: c.key, model: c.model, want, staged, env, waitMs, onProgress: onProgress ? (p) => { try { onProgress({ provider: c.provider, model: c.model, ...p }); } catch {} } : null, projectRoot: env.BYTGON_PROJECT_ROOT || process.cwd() });
      if (out.status === 'in_progress') { tried.push({ provider: c.provider, model: out.model || c.model, pending: true, ms: Date.now() - t0 }); }
      if (out.status === 'in_progress') return { result: { ok: true, provider: c.provider, model: out.model || c.model, status: 'in_progress', job_id: out.job_id || null, tried, note: out.note || 'El vídeo sigue generándose. No lo repitas: vuelve a pedirlo con el mismo job_id en unos minutos.', billing: PVC.billingNote('video', { provider: c.provider, model: out.model || c.model, g, textProvider: c.text_provider, free: PVC.isFreeCand(c) }) } };
      const _loc = PM.isLocalBase(out.url) && PM.simMode(env);   /* resultado en bucle local: solo con el simulador de los bancos */
      if (out.url && !PM.safeResultUrl(out.url, { local: _loc })) throw new Error(c.label + ' devolvió una dirección de vídeo que no se puede descargar con seguridad');
      let saved = null; if (out.url && args.save_local !== false) saved = await saveLocal(out.url, { projectRoot: env.BYTGON_PROJECT_ROOT || process.cwd(), headers: out.headers || null, local: _loc });
      if (!saved && out.headers) throw new Error(c.label + ': el vídeo se generó pero no se pudo descargar al servidor (su enlace necesita la key y no se puede enseñar tal cual)');
      const shown = (saved && saved.preview) || out.url;
      tried.push({ provider: c.provider, model: out.model || c.model, ok: true, ms: Date.now() - t0 });   /* solo cuenta como hecho cuando el vídeo es descargable y enseñable */
      return { result: { ok: true, status: 'completed', provider: c.provider, model: out.model || c.model, url: out.url || null, video_url: shown, media_url: shown, content_url: shown, ...(saved ? { path: saved.path, bytes: saved.bytes } : {}),
        ...(typeof out.cost_usd === 'number' ? { cost_usd: out.cost_usd } : {}), ...(out.notes && out.notes.length ? { notes: out.notes } : {}), tried, elapsed_s: Math.round((Date.now() - t0) / 1000),
        billing: PVC.billingNote('video', { provider: c.provider, model: out.model || c.model, g, textProvider: c.text_provider, free: PVC.isFreeCand(c), cost_usd: typeof out.cost_usd === 'number' ? out.cost_usd : null }),
        note: 'Vídeo listo' + (saved ? ' y guardado en ' + saved.path : '') + '. Enséñaselo al usuario con su enlace y dile por dónde salió (billing.text).' } };
    } catch (e) {
      tried.push({ provider: c.provider, model: c.model, error: String((e && e.message) || e).slice(0, 240), ms: Date.now() - t0, ...(e && e.status ? { status: e.status } : {}) });
      if (g.policy === 'ask' && g.mode !== 'explicit') { const left = all.filter((x) => !tried.some((t) => t.provider === x.provider)); return { result: { ...PVC.askResult('video', g, left, { failed: String((e && e.message) || e) }), tried } }; }
    }
  }
  return { result: { ok: false, error: 'Ninguna vía de vídeo pudo generarlo.', tried, order: publicCandidates(all) } };
}

export default { PV_VIDEO_BUILD, registry, keyOf, plan, publicCandidates, saveLocal, run };
