// /api/video-subtitles.js
// Bytgon Video Studio — subtítulos automáticos por palabra
// =====================================================================
// GET  ?action=engines                → motores de transcripción disponibles
// GET  ?action=templates              → catálogo de plantillas (diseño+seg)
// GET  ?action=status&jobId=S         → progreso de una transcripción
// POST ?action=transcribe  { assetId | (projectId+clipId), language?, engine?, force? }
//        → { jobId }  · transcribe el asset (o la ventana del clip) con
//          tiempos POR PALABRA; cachea por asset+idioma.
// POST ?action=segment     { words, templateId? | options }
//        → { cues }   · función pura de re-segmentación
// POST ?action=apply { projectId, jobId | words | cues, templateId,
//                      clipId?, timeOffset?, overrides?, trackName?, replace? }
//        → crea/rellena la pista de subtítulos con clips karaoke.
//          overrides: { yFactor, sizeScale, uppercase, activeColor, activeBg,
//                       color, maxCharsPerLine, maxLines, maxWordsPerCue }
// =====================================================================

import fs from 'node:fs';
import {
  ensureDirs, safeId, withLock, loadProject, saveProject, computeDuration,
  findClip, findTrack, newId, clampNum,
} from '../lib/video-store.js';
import { applyOps, describeProject } from '../lib/video-ops.js';
import {
  SUBTITLE_TEMPLATES, getTemplate, segmentWords, WORD_ANIMS,
} from '../lib/video-subtitle-templates.js';
import {
  listEngines, startTranscription, loadSubsJob, loadTranscriptCache,
  loadSubsConfig, saveSubsConfig, publicSubsConfig, startInstall,
} from '../lib/video-subtitles.js';

export const config = { runtime: 'nodejs', api: { bodyParser: false } };

function cors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,x-video-token,x-admin-token,authorization');
}
/* v214 · SIEMPRE con credencial. Hasta la v213, sin VIDEO_STUDIO_TOKEN ni ADMIN_TOKEN definidos esta ruta dejaba pasar a cualquiera
   (instalar herramientas, lanzar trabajos pesados, guardar código de «motions», cambiar la configuración). Ahora entra: quien presente
   el token (si está definido), el dueño con su sesión (Authorization: Bearer …) o una petición hecha desde la propia máquina. */
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
async function hasAccess(req) {
  const want = process.env.VIDEO_STUDIO_TOKEN || process.env.ADMIN_TOKEN || '';
  const got = req.headers['x-video-token'] || req.headers['x-admin-token'] || (req.query && req.query.token) || '';
  if (want && got && String(got) === String(want)) return true;
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}
const authorized = hasAccess;
function bad(res, code, msg, extra = {}) { res.status(code).json({ ok: false, error: msg, ...extra }); }
async function readBodyJson(req, limit = 20 * 1024 * 1024) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw new Error('body demasiado grande'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

/* ------------- cue (tiempos del AUDIO original) → línea de tiempo ------------- */
function mapCueToTimeline(cue, clip) {
  if (!clip) return { start: cue.start, duration: Math.max(0.2, cue.end - cue.start), words: cue.words };
  const sp = clip.speed || 1;
  const start = clip.start + (cue.start - (clip.in || 0)) / sp;
  const end = clip.start + (cue.end - (clip.in || 0)) / sp;
  const clipEnd = clip.start + clip.duration;
  const s = Math.max(clip.start, start), e = Math.min(clipEnd, end);
  if (e - s < 0.12) return null; // cae fuera de la ventana visible del clip
  return {
    start: r3(s),
    duration: r3(e - s),
    words: (cue.words || []).map((w) => ({ w: w.w, s: r3(w.s / sp), e: r3(w.e / sp) })),
  };
}
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;

function buildStyleFromTemplate(tpl, project, ov = {}) {
  const style = JSON.parse(JSON.stringify(tpl.style));
  const scale = clampNum(ov.sizeScale ?? 1, 0.4, 2.5);
  style.fontSize = Math.round(style.fontSize * scale);
  if (ov.uppercase === true) style.textTransform = 'uppercase';
  if (ov.uppercase === false) style.textTransform = 'none';
  if (ov.color) style.color = String(ov.color);
  if (ov.activeColor) style.activeColor = String(ov.activeColor);
  if (ov.activeBg) style.activeBg = String(ov.activeBg);
  style.maxWidth = Math.round(project.settings.width * 0.88);
  const yFactor = clampNum(ov.yFactor ?? tpl.place?.yFactor ?? 0.3, -0.5, 0.5);
  const y = Math.round(project.settings.height * yFactor);
  return { style, y };
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  ensureDirs();
  const q = req.query || {};
  const action = String(q.action || '');

  try {
    if (req.method === 'GET') {
      if (!(await authorized(req))) return bad(res, 401, 'Unauthorized: inicia sesión (o token)');   /* v214: también «export» */
      if (action === 'export') {
        const pid = q.projectId;
        const fmt = String(q.format || 'srt').toLowerCase();
        const p = loadProject(safeId(pid || ''));
        if (!p) return bad(res, 404, 'proyecto no encontrado');
        const tid = q.trackId;
        const tr = (tid && p.tracks.find((t) => t.id === tid && t.kind === 'text'))
          || p.tracks.find((t) => t.kind === 'text' && t.name === 'Subtítulos' && t.clips.length)
          || p.tracks.find((t) => t.kind === 'text' && t.clips.length);
        if (!tr) return bad(res, 404, 'no hay pista de subtítulos con frases');
        const clips = [...tr.clips].sort((a, b) => a.start - b.start);
        const tc = (t, sep) => {
          const ms = Math.max(0, Math.round(t * 1000));
          const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
          const m = String(Math.floor(ms / 60000) % 60).padStart(2, '0');
          const ss = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
          const mm = String(ms % 1000).padStart(3, '0');
          return `${h}:${m}:${ss}${sep}${mm}`;
        };
        let out;
        if (fmt === 'vtt') {
          out = 'WEBVTT\n\n' + clips.map((c, i) =>
            `${i + 1}\n${tc(c.start, '.')} --> ${tc(c.start + c.duration, '.')}\n${String(c.text || '').trim()}\n`).join('\n');
        } else {
          out = clips.map((c, i) =>
            `${i + 1}\n${tc(c.start, ',')} --> ${tc(c.start + c.duration, ',')}\n${String(c.text || '').trim()}\n`).join('\n');
        }
        res.setHeader('content-type', fmt === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8');
        res.setHeader('content-disposition', `attachment; filename="${safeId(pid)}.${fmt === 'vtt' ? 'vtt' : 'srt'}"`);
        res.statusCode = 200; return res.end(out);
      }
      if (action === 'engines') {
        return res.status(200).json({ ok: true, v: '1.3', engines: await listEngines(), config: publicSubsConfig() });
      }
      if (action === 'config') return res.status(200).json({ ok: true, v: '1.3', config: publicSubsConfig() });
      if (action === 'templates') {
        return res.status(200).json({ ok: true, wordAnims: WORD_ANIMS, templates: SUBTITLE_TEMPLATES });
      }
      if (action === 'status') {
        const job = loadSubsJob(safeId(q.jobId));
        if (!job) return bad(res, 404, 'trabajo no encontrado');
        return res.status(200).json({ ok: true, job });
      }
      if (action === 'cache') {
        const t = loadTranscriptCache(safeId(q.assetId), String(q.language || 'auto'));
        return res.status(200).json({ ok: true, transcript: t });
      }
      return bad(res, 400, 'acción GET desconocida');
    }

    if (req.method !== 'POST') return bad(res, 405, 'método no permitido');
    if (!(await authorized(req))) return bad(res, 401, 'Unauthorized: inicia sesión (o token)');
    const body = await readBodyJson(req);

    /* ---------------- configuración de proveedores ---------------- */
    if (action === 'config') {
      const patch = {};
      for (const k of ['preferred', 'whisperBin', 'whisperModel', 'pythonBin']) if (k in body) patch[k] = String(body[k] || '');
      if (Array.isArray(body.order)) patch.order = body.order;
      if (body.models) patch.models = body.models;
      if (body.keys) patch.keys = body.keys;   // '' borra la clave del Studio
      saveSubsConfig(patch);
      return res.status(200).json({ ok: true, config: publicSubsConfig(), engines: await listEngines() });
    }

    /* ---------------- instaladores integrados ---------------- */
    if (action === 'install') {
      const what = String(body.what || '');
      if (!['whisper-cpp', 'faster-whisper'].includes(what)) return bad(res, 400, 'what: whisper-cpp | faster-whisper');
      const jobId = startInstall(what, { model: body.model });
      return res.status(200).json({ ok: true, jobId, what });
    }

    /* ---------------- transcribir ---------------- */
    if (action === 'transcribe') {
      let assetId = safeId(body.assetId);
      let range = null;
      if (!assetId && body.projectId && body.clipId) {
        const p = loadProject(body.projectId);
        if (!p) return bad(res, 404, 'proyecto no encontrado');
        const f = findClip(p, body.clipId);
        if (!f) return bad(res, 404, 'clip no encontrado');
        if (!f.clip.assetId) return bad(res, 400, 'el clip no tiene asset de audio');
        assetId = f.clip.assetId;
        const sp = f.clip.speed || 1;
        range = { start: Math.max(0, f.clip.in || 0), end: (f.clip.in || 0) + f.clip.duration * sp };
      }
      if (!assetId) return bad(res, 400, 'assetId o (projectId+clipId) requerido');
      const jobId = startTranscription({
        assetId,
        language: String(body.language || 'auto'),
        engine: body.engine || null,
        range,
        force: !!body.force,
      });
      return res.status(200).json({ ok: true, jobId, assetId });
    }

    /* ---------------- segmentar (pura) ---------------- */
    if (action === 'segment') {
      if (!Array.isArray(body.words)) return bad(res, 400, 'words[] requerido');
      const tpl = body.templateId ? getTemplate(body.templateId) : null;
      const cues = segmentWords(body.words, { ...(tpl?.seg || {}), ...(body.options || {}) });
      return res.status(200).json({ ok: true, cues, count: cues.length });
    }

    /* ---------------- aplicar al proyecto ---------------- */
    if (action === 'apply') {
      const pid = safeId(body.projectId);
      if (!pid) return bad(res, 400, 'projectId requerido');
      const tpl = getTemplate(body.templateId || 'impacto');
      const ov = body.overrides || {};

      // 1) conseguir las palabras/cues
      let words = body.words;
      if (!words && body.jobId) {
        const job = loadSubsJob(safeId(body.jobId));
        if (!job) return bad(res, 404, 'trabajo no encontrado');
        if (job.state !== 'done') return bad(res, 409, `la transcripción está "${job.state}"`, { job: { state: job.state, message: job.message } });
        words = job.words;
      }
      let cues = body.cues;
      if (!cues) {
        if (!Array.isArray(words) || !words.length) return bad(res, 400, 'faltan words/cues (o jobId terminado)');
        cues = segmentWords(words, {
          ...tpl.seg,
          ...(ov.maxCharsPerLine ? { maxCharsPerLine: +ov.maxCharsPerLine } : {}),
          ...(ov.maxLines ? { maxLines: +ov.maxLines } : {}),
          ...(ov.maxWordsPerCue ? { maxWordsPerCue: +ov.maxWordsPerCue } : {}),
        });
      }

      return withLock(pid, async () => {
        const p = loadProject(pid);
        if (!p) return bad(res, 404, 'proyecto no encontrado');
        if (body.ifRev != null && Number(body.ifRev) !== p.rev) return bad(res, 409, 'conflicto de revisión', { rev: p.rev });

        const refClip = body.clipId ? findClip(p, body.clipId)?.clip : null;
        const offset = Number(body.timeOffset) || 0;
        const { style, y } = buildStyleFromTemplate(tpl, p, ov);

        // 2) pista de subtítulos
        const trackName = String(body.trackName || 'Subtítulos').slice(0, 60);
        const ops = [];
        let track = p.tracks.find((t) => t.kind === 'text' && t.name === trackName);
        if (!track) ops.push({ op: 'add_track', kind: 'text', name: trackName, index: 0 });
        else if (body.replace !== false) ops.push({ op: 'clear_track', trackId: track.id });

        // 3) cues → clips (mapeados a la línea de tiempo)
        const placed = [];
        for (const cue of cues) {
          const m = refClip ? mapCueToTimeline(cue, refClip)
            : { start: r3(cue.start + offset), duration: r3(Math.max(0.2, cue.end - cue.start)), words: cue.words };
          if (!m) continue;
          placed.push(m);
          ops.push({
            op: 'add_subtitle',
            trackId: track?.id,          // si es nueva, se resuelve tras add_track
            text: cue.text,
            start: m.start,
            duration: m.duration,
            words: m.words,
            style,
            animation: tpl.animation,
            template: tpl.id,
            y,
          });
        }
        if (!placed.length) return bad(res, 400, 'ningún cue cae dentro del clip indicado');

        // 4) ejecutar (si la pista es nueva, add_track la inserta en índice 0 y
        //    los add_subtitle sin trackId la encuentran automáticamente)
        const results = applyOps(p, ops);
        const okAdds = results.filter((r) => r.op === 'add_subtitle' && r.ok).length;
        saveProject(p, { by: body.by || 'subtítulos', note: `Subtítulos "${tpl.name}": ${okAdds} cues` });

        const tr = p.tracks.find((t) => t.kind === 'text' && t.name === trackName);
        return res.status(200).json({
          ok: true, rev: p.rev, added: okAdds, trackId: tr?.id || null,
          template: tpl.id, duration: computeDuration(p),
          summary: describeProject(p),
        });
      });
    }

    return bad(res, 400, `acción desconocida: ${action}`);
  } catch (e) {
    console.error('[video-subtitles]', e);
    return bad(res, 500, String(e?.message || e));
  }
}
