// ═══════════════════════════════════════════════════════════════════════════
// api/video-audio.js — voz/música: separar, quitar, instalar demucs (v1.6)
// GET  ?action=engines                     → estado (karaoke ffmpeg / demucs IA)
// GET  ?action=status&jobId=…              → progreso/log del trabajo
// POST ?action=install {"what":"demucs"}   → pip install demucs (con progreso)
// POST ?action=separate {assetId | projectId+clipId, mode:'stems'|'karaoke'}
//        stems  → crea 2 assets: 🎤 voz + 🎼 música (IA demucs)
//        karaoke→ crea 1 asset:  🎼 música sin voz (instantáneo, ffmpeg)
// ═══════════════════════════════════════════════════════════════════════════
import path from 'node:path';
import { loadProject, safeId, loadAssetMeta, ensureDirs, findClip, assetDir } from '../lib/video-store.js';
import { audioEngines, audioJob, startInstallDemucs, startSeparation, clampSepMode } from '../lib/video-audio.js';
import { importFromLocal } from './video-assets.js';

export const config = { runtime: 'nodejs' };

function bad(res, code, error) { return res.status(code).json({ ok: false, error }); }

async function readBodyJson(req, limit = 1024 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('body demasiado grande'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/* v214 · SIEMPRE con credencial. Hasta la v213, sin VIDEO_STUDIO_TOKEN ni ADMIN_TOKEN definidos esta ruta dejaba pasar a cualquiera
   (instalar herramientas, lanzar trabajos pesados, guardar código de «motions», cambiar la configuración). Ahora entra: quien presente
   el token (si está definido), el dueño con su sesión (Authorization: Bearer …) o una petición hecha desde la propia máquina. */
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
async function hasAccess(req) {
  const want = process.env.VIDEO_STUDIO_TOKEN || process.env.ADMIN_TOKEN || '';
  const got = req.headers['x-video-token'] || req.headers['x-admin-token'] || '';
  if (want && got && String(got) === String(want)) return true;
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}
async function checkAuth(req, res) {
  if (await hasAccess(req)) return true;
  bad(res, 401, 'Unauthorized: inicia sesión (o cabecera x-video-token)');
  return false;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  ensureDirs();
  const q = req.query || {};
  const action = String(q.action || '');

  try {
    if (req.method === 'GET') {
      if (!(await checkAuth(req, res))) return;   /* v214: también las lecturas */
      if (action === 'engines') {
        return res.status(200).json({ ok: true, v: '1.6', engines: await audioEngines() });
      }
      if (action === 'status') {
        const j = audioJob(String(q.jobId || ''));
        if (!j) return bad(res, 404, 'trabajo no encontrado');
        return res.status(200).json({ ok: true, job: j });
      }
      return bad(res, 400, 'acción GET desconocida: ' + action);
    }

    if (req.method === 'POST') {
      if (!(await checkAuth(req, res))) return;
      const body = await readBodyJson(req);

      if (action === 'install') {
        if (String(body.what || 'demucs') !== 'demucs') return bad(res, 400, 'what=demucs');
        return res.status(200).json({ ok: true, jobId: startInstallDemucs() });
      }

      if (action === 'separate') {
        let assetId = body.assetId ? safeId(body.assetId) : null;
        if (!assetId && body.projectId && body.clipId) {
          const p = loadProject(safeId(body.projectId));
          const f = p && findClip(p, body.clipId);
          if (!f || !f.clip.assetId) return bad(res, 400, 'clipId sin asset');
          assetId = f.clip.assetId;
        }
        const meta = assetId && loadAssetMeta(assetId);
        if (!meta) return bad(res, 404, 'asset no encontrado (pasa assetId, o projectId+clipId)');
        if (meta.hasAudio === false) return bad(res, 400, 'ese medio no tiene audio');
        const src = path.join(assetDir(assetId), `original.${meta.ext || 'mp4'}`);
        const jobId = startSeparation({
          srcFile: src, baseName: meta.name,
          mode: clampSepMode(body.mode), importFromLocal,
        });
        return res.status(200).json({ ok: true, jobId, mode: clampSepMode(body.mode) });
      }

      return bad(res, 400, 'acción POST desconocida: ' + action);
    }

    return bad(res, 405, 'método no soportado');
  } catch (e) {
    console.error('[video-audio]', e);
    return bad(res, 500, String(e?.message || e));
  }
}
