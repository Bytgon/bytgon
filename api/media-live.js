// /api/media-live.js — v210 · 🎬 MEDIOS EN VIVO 2 · el panel sigue sus trabajos de vídeo/3D/música por el SERVIDOR del agente
// ============================================================================================================
// Antes el navegador preguntaba al router con la key guardada en el propio navegador; desde que las keys viven en el servidor no la
// tiene, y las tarjetas se quedaban al 0 % con un reproductor vacío. Ahora:
//   GET /api/media-live?job=<id>[&status_url=…]     → estado del trabajo (status, progress, eta_s…) y, al terminar, `local_url`:
//                                                    el archivo ya guardado en este equipo en formato reproducible (assets/generated/live/…).
//   GET /api/media-live?jobs=<id>,<id>,…            → lo mismo para varios (una sola petición por refresco del panel).
// La consulta al router la hace el servidor con SU key (nunca viaja al navegador). `status_url` solo se acepta si apunta al router
// configurado. Requiere la sesión del dueño (misma autenticación que el resto del panel).
// ============================================================================================================
export const config = { runtime: 'nodejs' };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import MT from '../lib/media-tools.js';
import ML from '../lib/media-local.js';
import mr from '../lib/media-router.js';
import vault from '../lib/provider-keys.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }
const TERMINAL = /^(completed|succeeded|failed|error|cancelled|canceled|expired|rejected)$/;
const safeId = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
function routerKey() { try { const k = vault.firstKey('bytgon_router'); if (k) return k; } catch { /* sin almacén */ } return MT.routerKeyOf({}, process.env); }
/* solo se sigue una dirección de estado que sea del router configurado (nunca una dirección arbitraria que venga del navegador) */
function trustedStatusUrl(u) { try { if (!u) return null; const x = new URL(String(u)); const b = new URL(mr.routerBase(process.env)); return x.origin === b.origin && /^\/v1\/(videos|generations|3d|music|utilities)\/[A-Za-z0-9_-]+$/.test(x.pathname) ? x.toString() : null; } catch { return null; } }
function publicState(st, rec) {
  const loc = (rec && rec.local && ML.hasLocal(rec)) ? rec.local : null;   /* la ficha solo vale si el archivo sigue en disco */
  return { job_id: st.job_id, status: st.status, done: TERMINAL.test(String(st.status || '')), progress: st.progress ?? null, progress_estimated: st.progress_estimated || undefined, eta_s: st.eta_s ?? undefined, kind: st.kind || (rec && rec.kind) || 'video', model: st.model || (rec && rec.model) || null,
    cost: st.cost ?? (rec && rec.cost) ?? null, refunded: st.refunded || undefined, error: st.error || undefined,
    local_url: st.local_url || (loc && loc.preview) || null, repo_path: st.repo_path || (loc && loc.path) || null, playable: st.playable ?? (loc ? loc.web_safe !== false : undefined), play_note: st.play_note || undefined,
    codec: st.codec || (loc && loc.codec) || undefined, seconds: st.seconds ?? (loc && loc.seconds) ?? undefined, bytes: (st.saved && st.saved.bytes) || (loc && loc.bytes) || undefined, local_error: st.local_error || undefined,
    media_url: st.media_url || undefined,   /* enlace del router (firmado desde la v183.3: se abre sin key; no lleva ninguna credencial dentro) */
    files: Array.isArray(st.files) ? st.files.map((f) => ({ type: f.type, label: f.label || null, format: f.format || null, media_id: f.media_id || null, mime: f.mime || null, size: f.size || null, url: f.url || null })) : undefined,
    requested: (rec && rec.requested) || undefined, created_at: (rec && rec.created_at) || undefined };
}
async function one(id, statusUrl, key) {
  const job_id = safeId(id); if (!job_id) return { job_id: String(id || ''), status: 'unknown', done: true, error: 'identificador no válido' };
  const rec = ML.recall(job_id);
  /* terminado y ya guardado en local (y el archivo sigue ahí): se contesta de la ficha, sin preguntar al router */
  if (rec && rec.status === 'completed' && ML.hasLocal(rec)) return publicState({ job_id, status: 'completed', progress: 100, kind: rec.kind, model: rec.model, cost: rec.cost }, rec);
  if (rec && TERMINAL.test(String(rec.status || '')) && rec.status !== 'completed') return publicState({ job_id, status: rec.status, progress: null, kind: rec.kind, model: rec.model, error: rec.error || null }, rec);
  if (!key) return { job_id, status: (rec && rec.status) || 'unknown', done: false, progress: (rec && rec.progress) ?? null, error: 'Falta la key del Bytgon API Router en este equipo (Proveedores → Bytgon API Router).', no_key: true };
  const url = trustedStatusUrl(statusUrl) || trustedStatusUrl(rec && rec.status_url) || null;
  /* Solo se trae a este equipo lo que se creó aquí (tiene ficha). Un trabajo de una conversación antigua se resuelve con el enlace
     firmado del router: abrir un chat viejo no descarga sus vídeos al disco. (El agente sí puede traerlos: media_job.) */
  try { const st = await MT.jobStatus({ key, env: process.env, job_id, status_url: url, localize: !!rec }); return publicState(st, ML.recall(job_id) || rec); }
  catch (e) {
    const gone = e && e.status === 404;
    if (gone && rec) ML.remember({ job_id, status: 'expired', error: 'El router ya no tiene este trabajo.' });   /* de un trabajo que no es de este equipo no se anota nada */
    return { job_id, status: gone ? 'expired' : ((rec && rec.status) || 'unknown'), done: !!gone, progress: (rec && rec.progress) ?? null, error: gone ? 'El router ya no tiene este trabajo (caducó).' : undefined, retry: !gone, detail: gone ? undefined : String(e && e.message || e).slice(0, 160) };
  }
}

/** cuerpo de la respuesta para una consulta ya autenticada (lo usa el manejador y el banco de pruebas) */
export async function respond(q, key = routerKey()) {
  if (q.get('jobs')) {
    const ids = [...new Set(String(q.get('jobs')).split(',').map(safeId).filter(Boolean))].slice(0, 12);
    const out = {}; await Promise.all(ids.map(async (id) => { out[id] = await one(id, null, key); }));
    return { status: 200, body: { ok: true, jobs: out } };
  }
  const id = q.get('job') || q.get('job_id'); if (!id) return { status: 400, body: { error: 'job requerido' } };
  return { status: 200, body: { ok: true, ...(await one(id, q.get('status_url'), key)) } };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'GET') return json(res, 405, { error: 'method_not_allowed' });
  try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { error: e.message || 'no autorizado' }); }
  const r = await respond(new URL(req.url, 'http://x').searchParams);
  return json(res, r.status, r.body);
}
