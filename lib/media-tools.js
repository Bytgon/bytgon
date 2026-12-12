// lib/media-tools.js — v185 · 🎬 VÍDEO, VOZ Y TRABAJOS DE MEDIOS por el Bytgon API Router (y OpenAI directo para voz)
// ============================================================================================================
// Lo que necesita api/admin-ai.js para que el agente trabaje con vídeo y voz igual de fácil que con imágenes:
//   · videoViaRouter(): crea el trabajo (POST /v1/videos) con el cuerpo normalizado para ESE modelo (lib/media-router.js),
//     sigue su progreso (GET status_url cada 4 s) avisando al panel (onProgress) y, si cabe en el presupuesto del turno,
//     espera al vídeo terminado; si no, devuelve el trabajo en curso (el panel lo muestra al terminar).
//   · jobStatus() / jobWait() / jobSave(): consultar, esperar y guardar (descargar al disco/repo) un trabajo.
//   · ttsViaRouter() / ttsViaOpenAI(): texto → voz (POST /v1/audio/speech), binario → data URL + archivo.
//   · mediaModels(): lista de modelos por tipo con sus opciones (para la herramienta media_models).
// Sin dependencias. Las keys llegan de userKeys/.env como en el resto del agente.
// v210 · MEDIOS EN VIVO 2: un trabajo terminado (vídeo, música, 3D…) ya no se entrega como una dirección del router que el navegador no
//   puede abrir (pide la key → 401 → reproductor vacío): jobStatus()/jobWait()/videoViaRouter()/generationViaRouter() lo guardan en
//   assets/generated/live/ (lib/media-local.js, versión para navegador) y devuelven `local_url` + `repo_path`. Cada trabajo deja una ficha en
//   data/media-live/ para que el panel lo siga por /api/media-live aunque el turno haya terminado.
// ============================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import mr from './media-router.js';
import ML from './media-local.js';   /* v210 · lo terminado se guarda en el disco del agente, en formato reproducible, y el chat lo muestra desde ahí */

const H_SRC = { 'x-bytgon-source': 'bytgon-superagent' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
export function routerKeyOf(userKeys = {}, env = process.env) {
  const cands = [userKeys.bytgon_router, userKeys.bytgon_router_key, userKeys.bytgon_router_api_key, userKeys.BYTGON_ROUTER_API_KEY, env.BYTGON_ROUTER_API_KEY];
  for (const c of cands) { const k = String(c || '').split(/[\n,;]+/)[0].trim(); if (k) return k; }
  return null;
}
export function openaiKeyOf(userKeys = {}, env = process.env) { for (const c of [userKeys.openai, userKeys.openai_api_key, userKeys.OPENAI_API_KEY, env.OPENAI_API_KEY]) { const k = String(c || '').split(/[\n,;]+/)[0].trim(); if (k) return k; } return null; }
async function rjson(url, { method = 'GET', key, body, timeoutMs = 60000, headers = {} } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { method, headers: { ...H_SRC, ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal });
    const txt = await r.text(); let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = null; }
    return { ok: r.ok, status: r.status, j, txt, headers: r.headers };
  } finally { clearTimeout(t); }
}
function errMsg(x) { return (x && x.j && x.j.error && (x.j.error.message || x.j.error)) || (x && x.txt ? String(x.txt).slice(0, 300) : '') || ('HTTP ' + (x && x.status)); }
export function terminal(st) { return /^(completed|succeeded|failed|error|cancelled|canceled|expired|rejected)$/.test(String(st || '')); }

/* ===================== vídeo ===================== */
/** Crea un trabajo de vídeo en el router. Devuelve { job, model, body, notes } o lanza con .status/.valid. */
export async function videoCreate({ key, base, catalog, model, want = {}, env = process.env }) {
  base = String(base || mr.routerBase(env)).replace(/\/+$/, '');
  const need = { frames: !!(want.first_frame || want.last_frame), refs: Array.isArray(want.refs) ? want.refs.length : 0, resolution: want.resolution, duration: num(want.duration), audio: want.generate_audio ?? want.audio, prefer: model && !mr.isAuto(model) ? model : null };
  let m = (model && !mr.isAuto(model)) ? mr.findModel(catalog, model) : null;
  if (!m) { if (model && !mr.isAuto(model)) { const e = new Error(`El modelo de vídeo "${model}" no está en el catálogo del router. Modelos: media_models(type:"video").`); e.status = 404; throw e; } m = mr.pickBest(catalog, 'video', need); }
  if (!m) { const e = new Error('El router no tiene modelos de vídeo disponibles ahora mismo.'); e.status = 503; throw e; }
  const c = mr.coerceVideo(m, want);
  const body = { model: m.id, prompt: String(want.prompt || '').trim(), ...c.body };
  const r = await rjson(base + '/videos', { method: 'POST', key, body, timeoutMs: 90000 });
  if (!r.ok) { const e = new Error(errMsg(r)); e.status = r.status; e.body = body; e.model = m.id; throw e; }
  const j = r.j || {}; const b = j.bytgon || {};
  const job = { job_id: j.id, status: j.status || 'queued', model: (b.model || m.id), status_url: b.status_url, content_url: b.content_url, events_url: b.events_url, request_id: b.request_id, created_at: Date.now(), provider: 'bytgon_router' };
  return { job, model: m, body, notes: c.notes, ignored: c.ignored };
}
/** Estado del trabajo (status_url o id). Devuelve { status, progress, media_url, content_url, media_id, cost, error, raw }. */
export async function jobStatus({ key, base, env = process.env, job_id, status_url, localize = true }) {
  base = String(base || mr.routerBase(env)).replace(/\/+$/, '');
  const url = status_url || (base + '/videos/' + encodeURIComponent(job_id));
  const r = await rjson(url, { key, timeoutMs: 30000 });
  if (!r.ok) { const e = new Error(errMsg(r)); e.status = r.status; throw e; }
  const j = r.j || {}; const b = j.bytgon || {};
  const st = { job_id: j.id || job_id, status: String(j.status || 'queued'), progress: num(j.progress ?? j.percent) ?? null, progress_estimated: j.progress_estimated === true || undefined, eta_s: num(j.eta_s) ?? undefined, media_url: b.media_url || null, media_id: b.media_id || null, content_url: b.content_url || null, events_url: b.events_url || null, cost: num(b.cost) ?? null, refunded: !!b.refunded, files: Array.isArray(j.files) ? j.files : null, kind: j.kind || null, output: j.output || null, error: (j.error && (j.error.message || j.error)) || null, model: j.model || b.model || null, raw: j };
  if (localize !== false) await attachLocal(st, { key, base, env });
  return st;
}
/* v210 · al terminar, el archivo principal queda en el disco del agente (una vez) y el estado lleva cómo verlo: local_url (lo que pinta el chat),
   repo_path, saved y, si hace falta decirlo, playable:false con el motivo. Nunca lanza: sin copia local el estado sigue como antes. */
function mainFile(st) { const fs_ = Array.isArray(st.files) ? st.files : []; const k = String(st.kind || 'video'); const pick = (fn) => fs_.find((f) => f && (f.media_id || f.url) && fn(f)); return (k === '3d' ? pick((f) => /glb/i.test(f.format || '')) : k === 'music' ? pick((f) => f.type === 'audio') : null) || pick((f) => f.type === 'video') || pick((f) => f.type === 'audio') || pick((f) => f.type === 'image') || pick(() => true) || null; }
export async function attachLocal(st, { key, base, env = process.env, projectRoot = null } = {}) {
  try {
    if (!st || !st.job_id) return st;
    if (st.status !== 'completed') { ML.remember({ job_id: st.job_id, kind: st.kind || undefined, model: st.model || undefined, status: st.status, progress: st.progress, error: st.error || undefined }, { projectRoot }); return st; }
    const kind = String(st.kind || 'video'); const f = mainFile(st);
    const loc = await ML.localize({ key, base: String(base || mr.routerBase(env)).replace(/\/+$/, ''), job_id: st.job_id, kind, media_id: (f && f.media_id) || st.media_id || null, content_url: kind === 'video' ? st.content_url : null, url: (f && (f.api_url || f.url)) || st.media_url || null, mime: (f && f.mime) || null, projectRoot });
    if (loc && loc.ok) { st.local_url = loc.preview; st.repo_path = loc.path; st.saved = { path: loc.path, preview: loc.preview, bytes: loc.bytes, mime: loc.mime }; if (loc.codec) st.codec = loc.codec; if (loc.seconds != null) st.seconds = loc.seconds; if (loc.width) { st.width = loc.width; st.height = loc.height; } if (loc.web_safe === false) { st.playable = false; st.play_note = loc.note || null; } else st.playable = true; }
    else st.local_error = (loc && loc.error) || 'sin copia local';
    ML.remember({ job_id: st.job_id, kind, model: st.model || undefined, status: st.status, progress: 100, cost: st.cost, media_id: st.media_id || (f && f.media_id) || undefined, content_url: st.content_url || undefined, local: loc && loc.ok ? { path: loc.path, preview: loc.preview, bytes: loc.bytes, mime: loc.mime, codec: loc.codec || null, seconds: loc.seconds ?? null, web_safe: loc.web_safe ?? null } : undefined, finished_at: Date.now() }, { projectRoot });
  } catch (e) { if (st) st.local_error = String(e && e.message || e).slice(0, 160); }
  return st;
}
/** Espera (sondeo cada 4 s) hasta estado final o hasta `maxMs`. onProgress({status, progress, elapsed_s}) en cada cambio. */
export async function jobWait({ key, base, env = process.env, job_id, status_url, maxMs = 120000, onProgress = null, startedAt = Date.now() }) {
  const t0 = Date.now(); let last = '', st = null;
  while (Date.now() - t0 < maxMs) {
    try { st = await jobStatus({ key, base, env, job_id, status_url, localize: false }); } catch (e) { if (e.status === 404) throw e; await sleep(4000); continue; }
    const sig = st.status + '|' + (st.progress ?? '');
    if (sig !== last) { last = sig; if (onProgress) { try { onProgress({ status: st.status, progress: st.progress, progress_estimated: st.progress_estimated, eta_s: st.eta_s, elapsed_s: Math.round((Date.now() - startedAt) / 1000) }); } catch {} } }
    if (terminal(st.status)) {   /* v210 · al terminar se guarda en local (una vez) y se avisa con el archivo ya reproducible: el panel lo enseña sin esperar al final del turno */
      if (st.status === 'completed' && onProgress) { try { onProgress({ status: 'saving', progress: 100, elapsed_s: Math.round((Date.now() - startedAt) / 1000) }); } catch {} }
      await attachLocal(st, { key, base, env });
      if (st.status === 'completed' && st.local_url && onProgress) { try { onProgress({ status: 'completed', progress: 100, local_url: st.local_url, repo_path: st.repo_path, playable: st.playable, seconds: st.seconds, width: st.width, height: st.height, elapsed_s: Math.round((Date.now() - startedAt) / 1000) }); } catch {} }
      return st;
    }
    await sleep(4000);
  }
  if (st) await attachLocal(st, { key, base, env });   /* sigue en curso: se anota en su ficha para que el panel lo siga */
  return st || { job_id, status: 'in_progress', progress: null };
}
/** Guarda el vídeo terminado (o el archivo principal de un trabajo) en el proyecto (ruta relativa) → { path, bytes, mime, preview }.
 *  v210 · un vídeo se guarda SIEMPRE en su versión reproducible (H.264 de 8 bits aunque el modelo entregue HEVC): se parte de la copia
 *  local que ya trajo el agente (sin red) o se pide al router con ?web=1; con un router anterior se convierte aquí. */
export async function jobSave({ key, base, env = process.env, job_id, content_url, repoPath, projectRoot }) {
  base = String(base || mr.routerBase(env)).replace(/\/+$/, '');
  const root = projectRoot || process.env.BYTGON_PROJECT_ROOT || process.cwd();
  const place = (rel) => { rel = String(rel).replace(/^\/+/, ''); if (!/^[a-zA-Z0-9_./-]+$/.test(rel) || rel.includes('..')) throw new Error('ruta no válida'); const abs = path.resolve(root, rel); if (!abs.startsWith(path.resolve(root))) throw new Error('ruta fuera del proyecto'); return { rel, abs }; };
  const out = (rel, bytes, mime, extra = null) => ({ ok: true, path: rel, bytes, mime, preview: '/api/asset?path=' + encodeURIComponent(rel), ...(extra ? { ...(job_id ? { job_id } : {}), ...extra } : {}) });   /* solo un VÍDEO lleva job_id/status/local_url: es lo que hace que el chat pinte su reproductor */
  /* 1) vídeo de un trabajo que este equipo ya tiene en su versión reproducible → se copia, sin volver al router */
  const rec = job_id ? ML.recall(job_id, { projectRoot }) : null; const live = rec && rec.kind === 'video' && rec.local && rec.local.path ? path.resolve(root, rec.local.path) : null;
  if (live && fs.existsSync(live)) {
    const ext = live.split('.').pop(); const { rel, abs } = place(repoPath || rec.local.path);
    if (abs !== live) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.copyFileSync(live, abs); }
    const playable = rec.local.web_safe !== false;
    return out(rel, fs.statSync(abs).size, rec.local.mime || ('video/' + (ext === 'webm' ? 'webm' : 'mp4')), { status: 'completed', local_url: '/api/asset?path=' + encodeURIComponent(rel), repo_path: rel, codec: rec.local.codec || undefined, seconds: rec.local.seconds ?? undefined, playable, note: playable ? 'Guardado en ' + rel + ' y reproducible en cualquier navegador. El panel ya lo muestra en el chat: no hace falta convertirlo.' : undefined });
  }
  /* 2) descarga (un vídeo, en su versión para navegador; lo demás, tal cual) */
  const src = content_url || (base + '/videos/' + encodeURIComponent(job_id) + '/content');
  let url = src; try { const u = new URL(src); if (/\/(videos|media)\//.test(u.pathname) && !u.searchParams.has('web')) { u.searchParams.set('web', '1'); url = u.toString(); } } catch { url = src; }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 180000);
  try {
    const r = await fetch(url, { headers: { ...H_SRC, Authorization: 'Bearer ' + key }, signal: ctl.signal });
    if (!r.ok) { const e = new Error('descarga ' + r.status); e.status = r.status; throw e; }
    const buf = Buffer.from(await r.arrayBuffer()); const mime = (r.headers.get('content-type') || 'video/mp4').split(';')[0];
    const ext = ({ 'video/webm': 'webm', 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'model/gltf-binary': 'glb', 'model/gltf+json': 'gltf', 'model/obj': 'obj', 'model/vnd.usdz+zip': 'usdz', 'application/x-fbx': 'fbx', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/zip': 'zip' })[mime] || (mime.includes('webm') ? 'webm' : 'mp4');   /* v188 · también glb/fbx/obj/usdz/mp3 por content_url */
    const { rel, abs } = place(repoPath || ('assets/generated/video_' + Date.now().toString(36) + '.' + ext));
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf);
    if (!/^video\//.test(mime)) return out(rel, buf.length, mime);
    const pm = await ML.makePlayable(abs, { mime });   /* router anterior u otro origen en HEVC → se convierte aquí (el original sigue en el router 30 días) */
    let bytes = buf.length; try { bytes = fs.statSync(abs).size; } catch { /* el de la descarga */ }
    const playable = pm.web_safe !== false;
    return out(rel, bytes, pm.converted ? 'video/mp4' : mime, { status: 'completed', local_url: '/api/asset?path=' + encodeURIComponent(rel), repo_path: rel, codec: pm.codec || undefined, seconds: pm.seconds ?? undefined, playable, play_note: playable ? undefined : (pm.note || undefined), converted: pm.converted || undefined, note: playable ? 'Guardado en ' + rel + ' y reproducible en cualquier navegador. El panel ya lo muestra en el chat: no hace falta convertirlo.' : (pm.note || undefined) });
  } finally { clearTimeout(t); }
}
/** Lista de trabajos/archivos guardados en el router (GET /v1/media?kind=video). */
export async function mediaList({ key, base, env = process.env, kind = null, limit = 20 }) {
  base = String(base || mr.routerBase(env)).replace(/\/+$/, '');
  const r = await rjson(base + '/media?limit=' + Math.max(1, Math.min(100, limit)) + (kind ? '&kind=' + encodeURIComponent(kind) : ''), { key, timeoutMs: 30000 });
  if (!r.ok) { const e = new Error(errMsg(r)); e.status = r.status; throw e; }
  return (r.j && r.j.data) || [];
}
/** Flujo completo para el agente: crear + seguir (dentro del presupuesto) + devolver un resultado claro. */
export async function videoViaRouter({ userKeys = {}, env = process.env, catalog = null, model = null, want = {}, waitMs = 0, onProgress = null }) {
  const key = routerKeyOf(userKeys, env); if (!key) { const e = new Error('Falta la key del Bytgon API Router (sk-byt-…): añádela en Proveedor de IA → Bytgon API Router.'); e.status = 401; throw e; }
  const base = mr.routerBase(env);
  const cat = catalog || await mr.loadCatalog({ provider: 'bytgon_router', key, env });
  const { job, model: m, body, notes, ignored } = await videoCreate({ key, base, catalog: cat, model, want, env });
  const t0 = Date.now();
  ML.remember({ job_id: job.job_id, kind: 'video', model: m.id, provider: 'bytgon_router', status: job.status, status_url: job.status_url, content_url: job.content_url, events_url: job.events_url, request_id: job.request_id, created_at: job.created_at, requested: { resolution: body.resolution || body.size || null, duration: body.duration || body.seconds || null, aspect_ratio: body.aspect_ratio || null } });   /* v210 */
  if (onProgress) { try { onProgress({ kind: 'video', status: job.status, progress: null, elapsed_s: 0, job_id: job.job_id, model: m.id }); } catch {} }
  let st = null;
  if (waitMs > 0) st = await jobWait({ key, base, env, job_id: job.job_id, status_url: job.status_url, maxMs: waitMs, startedAt: t0, onProgress: (p) => { if (onProgress) { try { onProgress({ kind: 'video', job_id: job.job_id, model: m.id, ...p }); } catch {} } } });
  const done = st && terminal(st.status);
  const base_out = { ok: !(done && st.status !== 'completed'), provider: 'bytgon_router', model: m.id, job_id: job.job_id, status: st ? st.status : job.status, status_url: job.status_url, content_url: job.content_url, events_url: job.events_url, request_id: job.request_id, requested: { ...body, input_references: undefined, frame_images: body.frame_images ? body.frame_images.length + ' fotograma(s)' : undefined }, notes: notes.length ? notes : undefined, ignored_options: ignored.length ? ignored : undefined, elapsed_s: Math.round((Date.now() - t0) / 1000) };
  if (done && st.status === 'completed') return { ...base_out, ...localOut(st), media_url: st.media_url || null, media_id: st.media_id || null, cost_usd: st.cost, video_url: st.content_url || job.content_url,
    note: st.local_url ? 'Vídeo LISTO y guardado en este equipo (' + st.repo_path + '). El panel YA lo muestra y lo reproduce en el chat: no lo conviertas, no lo descargues otra vez y no pegues enlaces del router (piden la key). Responde con una frase.' + (st.playable === false ? ' Aviso: ' + (st.play_note || 'puede no reproducirse en todos los navegadores.') : '') : 'Vídeo listo. El panel lo muestra en el chat; media_job(op:"save", job_id) lo guarda en el repo.' };
  if (done) return { ...base_out, error: st.error || ('el vídeo terminó con estado ' + st.status), refunded: st.refunded };
  return { ...base_out, progress: st ? st.progress : null, progress_estimated: st ? st.progress_estimated : undefined, eta_s: st ? st.eta_s : undefined, note: 'El vídeo sigue generándose' + (st && st.progress != null ? ' (' + Math.round(st.progress) + ' %' + (st.eta_s ? ', faltan ~' + st.eta_s + ' s' : '') + ')' : '') + '. NO lo repitas: el panel enseña el avance y pondrá el vídeo en el chat él solo al terminar, aunque acabe tu turno. Si quieres esperarlo en este turno: media_job(op:"wait", job_id:"' + job.job_id + '") UNA vez.' };
}
/* v210 · lo que un resultado terminado lleva de su copia local */
function localOut(st) { return st && st.local_url ? { local_url: st.local_url, repo_path: st.repo_path, saved: st.saved, playable: st.playable, play_note: st.play_note || undefined, codec: st.codec, seconds: st.seconds, width: st.width, height: st.height } : (st && st.local_error ? { local_error: st.local_error } : {}); }

/* ===================== v188 · 3D · música · utilidades · cualquier modelo con sus variables nativas (pasarela de trabajos del router) ===================== */
const SEG_OF = { '3d': '/3d', music: '/music', utility: '/utilities', moderation: '/moderations', video: '/videos', image: '/images/generations', tts: '/audio/speech' };
function segOf(type) { return SEG_OF[type] || '/generations'; }
/** Crea una generación (3D, música, utilidad, moderación o la ruta genérica). Devuelve { job|result, model, body, notes, ignored }. */
export async function generationCreate({ key, base, catalog, type = '3d', model = null, want = {}, env = process.env }) {
  base = String(base || mr.routerBase(env)).replace(/\/+$/, '');
  const t = String(type || '3d').toLowerCase();
  let m = (model && !mr.isAuto(model)) ? mr.findModel(catalog, model) : null;
  if (!m) { if (model && !mr.isAuto(model)) { const e = new Error(`El modelo "${model}" no está en el catálogo del router. Modelos: media_models(type:"${t}").`); e.status = 404; throw e; } m = mr.pickBest(catalog, t, { prefer: null }); }
  if (!m) { const e = new Error(`El router no tiene modelos de tipo ${t} disponibles ahora mismo (¿falta la key del router o el proveedor de ${t}?).`); e.status = 503; throw e; }
  const c = mr.coerceGeneric(m, want);
  const seg = (m.type === 'video' || m.type === 'image' || m.type === 'tts') ? '/generations' : segOf(m.type || t);   /* imagen/vídeo/voz con variables nativas → ruta genérica */
  const body = { model: m.id, input: c.input };
  if (want.webhook_url) { body.webhook_url = String(want.webhook_url); if (want.webhook_secret) body.webhook_secret = String(want.webhook_secret); }
  const r = await rjson(base + seg, { method: 'POST', key, body, timeoutMs: 180000 });
  if (!r.ok) { const e = new Error(errMsg(r)); e.status = r.status; e.body = body; e.model = m.id; throw e; }
  const j = r.j || {}; const b = j.bytgon || {};
  if (j.id && b.status_url && !Array.isArray(j.files)) {
    const job = { job_id: j.id, status: j.status || 'queued', kind: j.kind || m.type || t, model: (b.model || m.id), status_url: b.status_url, content_url: b.content_url, events_url: b.events_url, files_url: b.files_url, request_id: b.request_id, created_at: Date.now(), provider: 'bytgon_router', cost_provisional: num(b.cost_provisional) };
    return { job, model: m, body, notes: c.notes, ignored: [...c.ignored, ...((b.ignored_options) || [])] };
  }
  /* síncrono (imagen, voz, moderación): resultado directo */
  const cost = num(r.headers && r.headers.get && r.headers.get('x-bytgon-cost')) ?? num(b.cost);
  return { result: { id: j.id || null, status: 'completed', kind: j.kind || m.type || t, files: Array.isArray(j.files) ? j.files : (Array.isArray(j.data) ? j.data.map((d, i) => ({ index: i, type: 'image', url: d.url, media_id: d.media_id, mime: d.media_type })) : []), output: j.output || null, cost_usd: cost, credits: b.credits }, model: m, body, notes: c.notes, ignored: [...c.ignored, ...((b.ignored_options) || [])] };
}
function filesOut(files) { return (files || []).map((f) => ({ type: f.type, label: f.label || null, format: f.format || null, url: f.url || null, media_id: f.media_id || null, mime: f.mime || null, size: f.size || null, ...(f.title ? { title: f.title } : {}), ...(f.duration != null ? { duration: f.duration } : {}), ...(f.text ? { text: f.text } : {}) })); }
function primaryOf(files, kind) { const pick = (fn) => (files || []).find((f) => f.media_id && fn(f)); return (kind === '3d' ? (pick((f) => /glb/i.test(f.format || '')) || pick((f) => f.type === '3d')) : kind === 'music' ? pick((f) => f.type === 'audio') : null) || pick((f) => f.type === 'video') || pick((f) => f.type === 'image') || pick(() => true) || null; }
/** Flujo completo para el agente: crear + seguir (dentro del presupuesto) + devolver un resultado claro con TODOS los archivos. */
export async function generationViaRouter({ userKeys = {}, env = process.env, catalog = null, type = '3d', model = null, want = {}, waitMs = 0, onProgress = null }) {
  const key = routerKeyOf(userKeys, env); if (!key) { const e = new Error('Falta la key del Bytgon API Router (sk-byt-…): añádela en Proveedor de IA → Bytgon API Router.'); e.status = 401; throw e; }
  const base = mr.routerBase(env);
  const cat = catalog || await mr.loadCatalog({ provider: 'bytgon_router', key, env });
  const made = await generationCreate({ key, base, catalog: cat, type, model, want, env });
  const m = made.model; const t0 = Date.now();
  const common = { ok: true, provider: 'bytgon_router', model: m.id, kind: (made.job && made.job.kind) || (made.result && made.result.kind) || m.type || type, requested: made.body, notes: made.notes && made.notes.length ? made.notes : undefined, ignored_options: made.ignored && made.ignored.length ? made.ignored : undefined };
  if (made.result) { const files = filesOut(made.result.files); const prim = primaryOf(files, common.kind); return { ...common, status: 'completed', job_id: made.result.id, files, primary_url: prim ? prim.url : null, output: made.result.output, cost_usd: made.result.cost_usd, note: 'Listo. El panel lo muestra en el chat.' }; }
  const job = made.job;
  ML.remember({ job_id: job.job_id, kind: common.kind, model: m.id, provider: 'bytgon_router', status: job.status, status_url: job.status_url, content_url: job.content_url, events_url: job.events_url, files_url: job.files_url, request_id: job.request_id, created_at: job.created_at });   /* v210 */
  if (onProgress) { try { onProgress({ kind: common.kind, status: job.status, progress: null, elapsed_s: 0, job_id: job.job_id, model: m.id }); } catch {} }
  let st = null;
  if (waitMs > 0) st = await jobWait({ key, base, env, job_id: job.job_id, status_url: job.status_url, maxMs: waitMs, startedAt: t0, onProgress: (p) => { if (onProgress) { try { onProgress({ kind: common.kind, job_id: job.job_id, model: m.id, ...p }); } catch {} } } });
  const done = st && terminal(st.status);
  const links = { job_id: job.job_id, status_url: job.status_url, content_url: job.content_url, events_url: job.events_url, files_url: job.files_url, request_id: job.request_id };
  if (done && st.status === 'completed') { const files = filesOut(st.files); const prim = primaryOf(files, common.kind); return { ...common, ...links, ...localOut(st), status: 'completed', files, primary_url: prim ? prim.url : (st.media_url || null), media_id: st.media_id || (prim && prim.media_id) || null, glb_url: common.kind === '3d' && prim ? prim.url : undefined, thumbnail_url: files.find((f) => f.type === 'image' && /thumb/i.test(f.label || ''))?.url, output: st.output, cost_usd: st.cost, note: common.kind === '3d' ? 'Modelo 3D listo: el panel lo muestra en el chat con visor interactivo y descargas (glb, fbx, obj, usdz). media_job(op:"save", content_url, repo_path) lo guarda en el repo.' : 'Listo. El panel lo muestra en el chat; media_job(op:"save") lo guarda en el repo.' }; }
  if (done) return { ...common, ...links, ok: false, status: st.status, error: st.error || ('el trabajo terminó con estado ' + st.status), refunded: st.refunded };
  return { ...common, ...links, status: st ? st.status : job.status, progress: st ? st.progress : null, cost_provisional: job.cost_provisional, note: 'El trabajo sigue en el router. No lo repitas: el panel lo muestra en el chat en cuanto termine. Para esperar dentro del turno: media_job(op:"wait", job_id:"' + job.job_id + '", status_url:"' + job.status_url + '").' };
}
/** Descarga cualquier archivo del router (URL /v1/media/{id} o content_url) al repo → { path, bytes, mime }. */
export async function jobSaveFile({ key, env = process.env, url, repoPath, projectRoot }) {
  if (!url) throw new Error('url requerida');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 180000);
  try {
    const r = await fetch(url, { headers: { ...H_SRC, Authorization: 'Bearer ' + key }, signal: ctl.signal });
    if (!r.ok) { const e = new Error('descarga ' + r.status); e.status = r.status; throw e; }
    const buf = Buffer.from(await r.arrayBuffer()); const mime = (r.headers.get('content-type') || 'application/octet-stream').split(';')[0];
    const ext = ({ 'model/gltf-binary': 'glb', 'model/gltf+json': 'gltf', 'model/obj': 'obj', 'model/vnd.usdz+zip': 'usdz', 'application/x-fbx': 'fbx', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/zip': 'zip', 'text/plain': 'txt' })[mime] || (String(url).match(/\.([a-z0-9]{2,5})(?:[?#]|$)/i) || [])[1] || 'bin';
    const rel = String(repoPath || ('assets/generated/gen_' + Date.now().toString(36) + '.' + ext)).replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9_./-]+$/.test(rel) || rel.includes('..')) throw new Error('ruta no válida');
    const root = projectRoot || process.env.BYTGON_PROJECT_ROOT || process.cwd();
    const abs = path.resolve(root, rel); if (!abs.startsWith(path.resolve(root))) throw new Error('ruta fuera del proyecto');
    fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf);
    return { ok: true, path: rel, bytes: buf.length, mime, preview: '/api/asset?path=' + encodeURIComponent(rel) };
  } finally { clearTimeout(t); }
}

/* ===================== voz (texto → audio) ===================== */
export async function ttsGenerate({ userKeys = {}, env = process.env, provider = 'auto', model = null, text, voice = null, format = 'mp3', speed = null, catalog = null, projectRoot = null, savePath = null, instructions = null }) {
  const t = String(text || '').trim(); if (!t) { const e = new Error('text requerido'); e.status = 400; throw e; }
  const rk = routerKeyOf(userKeys, env), ok = openaiKeyOf(userKeys, env);
  let prov = String(provider || 'auto').toLowerCase(); if (prov === 'auto') prov = rk ? 'bytgon_router' : (ok ? 'openai' : '');
  if (!prov) { const e = new Error('Sin proveedor de voz: añade la key del Bytgon API Router (sk-byt-…) o una key de OpenAI.'); e.status = 401; throw e; }
  const key = prov === 'bytgon_router' ? rk : ok; if (!key) { const e = new Error('Falta la key de ' + prov); e.status = 401; throw e; }
  const base = prov === 'bytgon_router' ? mr.routerBase(env) : 'https://api.openai.com/v1';
  const cat = catalog || await mr.loadCatalog({ provider: prov, key, env }).catch(() => null);
  let m = model && !mr.isAuto(model) && cat ? mr.findModel(cat, model) : null;
  if (!m && cat) m = mr.pickBest(cat, 'tts', { prefer: model && !mr.isAuto(model) ? model : null });
  const mid = m ? m.id : (model && !mr.isAuto(model) ? model : (prov === 'openai' ? 'gpt-4o-mini-tts' : 'tts-1'));
  let v = voice || null; const voices = (m && m.voices && m.voices.length) ? m.voices : (m && m.options && Array.isArray(m.options.voice) ? m.options.voice : null);
  if (voices && voices.length) { if (!v || !voices.includes(v)) { const want = String(v || '').toLowerCase(); const near = voices.find((x) => String(x).toLowerCase() === want) || voices.find((x) => String(x).toLowerCase().includes(want)) || null; if (v && !near) var voiceNote = `voz "${v}" no está en ${mid}: se usa ${near || voices[0]} (voces: ${voices.slice(0, 12).join(', ')})`; v = near || voices[0]; } }
  const fmt = ['mp3', 'wav', 'opus', 'aac', 'flac', 'pcm'].includes(String(format || '').toLowerCase()) ? String(format).toLowerCase() : 'mp3';
  const body = { model: mid, input: t.slice(0, 20000), response_format: fmt, ...(v ? { voice: v } : {}), ...(speed ? { speed: Number(speed) } : {}), ...(instructions ? { instructions: String(instructions).slice(0, 2000) } : {}) };
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 120000);
  try {
    const r = await fetch(base + '/audio/speech', { method: 'POST', headers: { ...H_SRC, Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) { const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch {} const e = new Error((j && j.error && (j.error.message || j.error)) || txt.slice(0, 300) || ('HTTP ' + r.status)); e.status = r.status; throw e; }
    const buf = Buffer.from(await r.arrayBuffer()); if (buf.length < 64) throw new Error('audio vacío');
    const mime = (r.headers.get('content-type') || ({ mp3: 'audio/mpeg', wav: 'audio/wav', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', pcm: 'audio/pcm' })[fmt]).split(';')[0];
    const seconds = num(r.headers.get('x-bytgon-audio-seconds')); const cost = num(r.headers.get('x-bytgon-cost'));
    let saved = null;
    try { const root = projectRoot || process.env.BYTGON_PROJECT_ROOT || process.cwd(); const rel = String(savePath || ('music/samples/tts_' + Date.now().toString(36) + '.' + (fmt === 'opus' ? 'ogg' : fmt))).replace(/^\/+/, ''); if (/^[a-zA-Z0-9_./-]+$/.test(rel) && !rel.includes('..')) { const abs = path.resolve(root, rel); if (abs.startsWith(path.resolve(root))) { fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, buf); saved = { path: rel, preview: '/api/asset?path=' + encodeURIComponent(rel) }; } } } catch {}
    return { ok: true, provider: prov, model: mid, voice: v || null, format: fmt, mime, bytes: buf.length, seconds, cost_usd: cost, data_url: 'data:' + mime + ';base64,' + buf.toString('base64'), ...(saved || {}), ...(typeof voiceNote === 'string' ? { note: voiceNote } : {}) };
  } finally { clearTimeout(tm); }
}

/* ===================== lista de modelos para el agente ===================== */
export async function mediaModels({ userKeys = {}, env = process.env, provider = 'auto', type = 'image', query = '', limit = 40, generalProvider = null }) {
  const t = String(type || 'image').toLowerCase().replace('audio', 'tts');
  let prov = mr.normProvider(provider === 'auto' || !provider ? (generalProvider || 'bytgon_router') : provider);
  if (!['bytgon_router', 'openai', 'openrouter', 'gemini', 'custom'].includes(prov)) prov = 'bytgon_router';
  const key = prov === 'bytgon_router' ? routerKeyOf(userKeys, env) : prov === 'openai' ? openaiKeyOf(userKeys, env) : prov === 'openrouter' ? (userKeys.openrouter || userKeys.OPENROUTER_API_KEY || env.OPENROUTER_API_KEY || null) : prov === 'gemini' ? (userKeys.gemini || userKeys.GEMINI_API_KEY || env.GEMINI_API_KEY || null) : null;
  const cat = await mr.loadCatalog({ provider: prov, key: key ? String(key).split(/[\n,;]+/)[0].trim() : null, env });
  let list = t === 'all' ? cat.models.filter((m) => m.type !== 'chat' && m.type !== 'embedding') : mr.byType(cat, t);
  const q = String(query || '').trim().toLowerCase(); if (q) list = list.filter((m) => m.id.toLowerCase().includes(q) || String(m.name || '').toLowerCase().includes(q) || String(m.vendor || '').toLowerCase().includes(q));
  list = list.map((m) => ({ m, s: mr.scoreModel(m) })).sort((a, b) => b.s - a.s).map((x) => x.m);
  const best = t !== 'all' ? mr.pickBest(cat, t) : null;
  return { ok: true, provider: prov, type: t, total: list.length, best: best ? best.id : null, models: list.slice(0, Math.max(1, Math.min(120, limit))).map(mr.compactModel), hint: 'Pasa model:"<id>" a generate_image / generate_video / tts_generate / generate_3d / generate_media (3D, música, utilidades: input con las variables del campo schema) y cualquiera de sus options por nombre; los valores no admitidos se acercan al más parecido y la respuesta lo indica (notes / ignored_options).' };
}
export default { routerKeyOf, openaiKeyOf, videoCreate, jobStatus, attachLocal, jobWait, jobSave, mediaList, videoViaRouter, ttsGenerate, mediaModels, terminal, generationCreate, generationViaRouter, jobSaveFile };
