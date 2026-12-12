// /api/avatar.js — v220 · AVATAR LAB 2: la API del laboratorio nuevo (identidad, poses con vídeo, evolución con vista previa)
// =====================================================================================================================
// Pide la sesión del dueño en CADA petición. Es un manejador nuevo: funciona nada más instalar, sin reiniciar.
//   GET  ?action=boot            → ficha (o lo importado de antes), poses de la versión actual con sus medios, estado de evolución
//   GET  ?action=status          → versión actual, candidata, trabajo en curso (avance por pose), línea de versiones
//   GET  ?action=view            → lo justo para el panel: poses con sus medios, nombre y qué es
//   POST profile_save { patch }  · proposal { id, accept } · profile_undo
//   POST upload_plan { name, size }                → dónde subir el archivo (por /api/upload-stream, el transporte de Files Lab)
//   POST pose_video { pose, incoming } · pose_image { pose, incoming } · pose_video_remove { pose } · pose_pin { pose, pinned }
//   POST display { display, show }                 → qué se ve: auto · image · video (global y por pose)
//   POST evolve_prepare { years, changes, use_refs, poses }   → prompts exactos + quién pinta + precio. No gasta.
//   POST evolve_run { …, prompts?, confirm:true }  → empieza a pintar la CANDIDATA (devuelve al momento; el avance, en status)
//   POST evolve_regen { pose, prompt?, confirm:true } · evolve_adopt { keep_videos } · evolve_discard · set_current { version }
// Lo que cuesta dinero exige `confirm:true`: la página lo manda solo después de enseñar el precio.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 300 };

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import P, { AV_BUILD, POSES, MANIFEST_PATH } from '../lib/av-profile.js';
import S from '../lib/av-store.js';
import M from '../lib/av-media.js';
import E from '../lib/av-evolve.js';

const INCOMING = 'data/avatar/incoming';
const IMG_EXT = /\.(png|jpe?g|webp|bmp|gif)$/i, VID_EXT = /\.(mp4|m4v|mov|webm|gif|mkv)$/i;
function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-avatar-build', AV_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 512 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('demasiado grande'), { status: 413 }); chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {}; try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}
const bad = (message, status = 400, code = 'bad') => Object.assign(new Error(message), { status, code });
const manifest = async () => { const m = (await S.readJson(MANIFEST_PATH, null)) || {}; return { current: null, history: [], ...m }; };
/** Carpeta de entrada de las subidas del avatar (privada: `data/` no se sirve). Lo que lleve más de un día se retira. */
function incomingAbs(name) { if (!/^[a-z0-9]{10,24}\.(png|jpe?g|webp|bmp|gif|mp4|m4v|mov|webm|mkv)$/i.test(String(name || ''))) return null; return path.join(S.ROOT(), INCOMING, name); }
function sweepIncoming() { try { const dir = path.join(S.ROOT(), INCOMING); for (const f of fs.readdirSync(dir)) { const a = path.join(dir, f); try { if (Date.now() - fs.statSync(a).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(a); } catch { /* otro lo quitó */ } } } catch { /* aún no existe */ } }
const passthrough = (body) => ({ ...(body.keys && typeof body.keys === 'object' ? { keys: body.keys } : {}), ...(body.general_provider ? { general_provider: String(body.general_provider) } : {}), ...(body.image_options && typeof body.image_options === 'object' ? { image_options: body.image_options } : {}) });

async function boot() {
  const [{ profile, exists, imported }, m, st] = await Promise.all([P.read(), manifest(), E.status()]);
  let ffmpeg = true; try { const vm = await import('../lib/video-media.js'); ffmpeg = !!(vm.ffmpegPath() && vm.ffprobePath()); } catch { ffmpeg = false; }
  return { ok: true, build: AV_BUILD, profile, profile_exists: exists, imported, needs_description: P.isEmpty(profile), authors: Object.fromEntries(P.FIELDS.map((f) => [f, P.author(profile, f)]).filter((x) => x[1])), view: await M.viewNow(), status: st, limits: { ...M.LIMITS }, caps: { disk: S.diskOk(), ffmpeg }, poses: POSES };
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
  let who; try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); }
  const email = String(who.email || '').toLowerCase(); const q = req.query || {};
  try {
    if (req.method === 'GET') {
      const action = String(q.action || 'boot');
      if (action === 'boot') return json(res, 200, await boot());
      if (action === 'status') return json(res, 200, await E.status());
      if (action === 'profile') { const r = await P.read(); return json(res, 200, { ok: true, ...r }); }
      if (action === 'view') { const { profile } = await P.read(); return json(res, 200, { ok: true, build: AV_BUILD, view: await M.viewNow(), name: profile.name || '', kind: profile.kind || '' }); }   /* lo justo para el panel */
      return json(res, 400, { ok: false, error: 'acción desconocida' });
    }
    const body = await readBody(req); const action = String(body.action || q.action || '');
    /* ── la ficha ── */
    if (action === 'profile_save') { if (!body.patch || typeof body.patch !== 'object') throw bad('Falta patch.'); const r = await P.save(body.patch, { by: 'user' }); return json(res, 200, { ok: true, profile: r.profile, changed: r.changed }); }
    if (action === 'proposal') { const r = await P.resolve(String(body.id || ''), body.accept === true); return json(res, 200, { ok: true, ...r }); }
    if (action === 'profile_undo') { const r = await P.undo(); return json(res, 200, { ok: true, ...r }); }
    /* ── medios por pose ── */
    if (action === 'upload_plan') {
      if (!S.diskOk()) throw bad('Subir medios necesita un servidor u ordenador con disco.', 501, 'no_disk');
      const name = String(body.name || ''); const size = Number(body.size) || 0; const ext = (name.match(/\.[a-z0-9]{2,5}$/i) || [''])[0].toLowerCase();
      if (!IMG_EXT.test(name) && !VID_EXT.test(name)) throw bad('Sirven imágenes (PNG, JPG, WebP), GIF y vídeos (MP4, MOV, WebM).', 415, 'type');
      const max = VID_EXT.test(name) && !/\.(png|jpe?g|webp|bmp)$/i.test(name) ? M.LIMITS.videoBytes : M.LIMITS.imageBytes; if (size > max) throw bad('El archivo pesa demasiado: el máximo son ' + Math.round(max / 1048576) + ' MB.', 413, 'too_big');
      sweepIncoming(); const id = crypto.randomBytes(8).toString('hex') + ext; return json(res, 200, { ok: true, incoming: id, upload: INCOMING + '/' + id });
    }
    if (action === 'pose_video' || action === 'pose_image') {
      const pose = String(body.pose || ''); const abs = incomingAbs(body.incoming); if (!abs || !fs.existsSync(abs)) throw bad('No encuentro el archivo subido: vuelve a subirlo.', 404, 'incoming');
      let r = null, version = null, created = false;
      try {   /* el archivo de paso se borra SIEMPRE y ANTES de contestar (quien mire la carpeta nada más recibir la respuesta ya no lo encuentra) */
        let m = await manifest(); if (!m.current) { const ev = await E.ensureVersion(); created = !!ev.created; m = await manifest(); }   /* sin versión: se crea para tus imágenes, sin pintar nada */
        version = m.current;
        r = action === 'pose_video' ? await M.setPoseVideo({ version, pose, fromAbs: abs, origin: 'upload', name: String(body.name || '').slice(0, 120) }) : await M.setPoseImage({ version, pose, fromAbs: abs, origin: 'upload' });
      } finally { try { fs.unlinkSync(abs); } catch { /* ya no está */ } }
      return json(res, 200, { ...r, created_version: created ? version : undefined, view: await M.viewNow(), status: created ? await E.status() : undefined });
    }
    if (action === 'pose_video_remove') { const m = await manifest(); const r = await M.removePoseVideo({ version: m.current, pose: String(body.pose || '') }); return json(res, 200, { ...r, view: await M.viewNow() }); }
    if (action === 'pose_pin') { const pose = String(body.pose || ''); if (!POSES.includes(pose)) throw bad('Pose no válida.'); const m = await manifest(); if (!m.current) throw bad('Todavía no hay ninguna versión.', 409, 'no_version');
      const pv = { ...((m.pinned || {})[m.current] || {}) }; if (body.pinned === false) delete pv[pose]; else pv[pose] = true; m.pinned = { ...(m.pinned || {}), [m.current]: pv }; m.updatedAt = new Date().toISOString(); await S.writeJson(MANIFEST_PATH, m, 'avatar: fijar ' + pose); return json(res, 200, { ok: true, view: await M.viewNow() }); }
    if (action === 'display') { const r = await M.setDisplay({ display: body.display, show: body.show }); return json(res, 200, { ...r, view: await M.viewNow() }); }
    /* ── evolución ── */
    const ev = { years: body.years, changes: body.changes, useRefs: body.use_refs !== false, poses: Array.isArray(body.poses) ? body.poses : undefined, body: passthrough(body) };
    if (action === 'evolve_prepare') return json(res, 200, await E.prepare(ev));
    if (action === 'evolve_run') { if (body.confirm !== true) { const plan = await E.prepare(ev); return json(res, 409, { ok: false, code: 'needs_confirm', error: 'Antes de pintar hay que aceptar el precio.', estimate: plan.estimate }); }
      const ready = await E.prepare(ev);   /* si falta la descripción o no hay pintor, se dice AHORA y no dentro del trabajo */
      if (!ready.estimate) throw bad('No hay ningún pintor listo: conéctalo o elígelo en «Pintor».', 409, 'no_painter');
      return json(res, 200, E.start({ ...ev, prompts: body.prompts && typeof body.prompts === 'object' ? body.prompts : null, email })); }
    if (action === 'evolve_regen') { if (body.confirm !== true) throw bad('Repintar una pose cuesta lo que una imagen: confírmalo.', 409, 'needs_confirm'); return json(res, 200, await E.regen({ pose: String(body.pose || ''), prompt: body.prompt ? String(body.prompt) : '', body: passthrough(body), email })); }
    if (action === 'evolve_adopt') return json(res, 200, { ...(await E.adopt({ keepVideos: body.keep_videos !== false, email })), view: await M.viewNow(), status: await E.status() });
    if (action === 'evolve_discard') return json(res, 200, { ...(await E.discard()), status: await E.status() });
    if (action === 'set_current') return json(res, 200, { ...(await E.setCurrent(String(body.version || ''))), view: await M.viewNow(), status: await E.status() });
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, code: (e && e.code) || 'error', error: String((e && e.message) || e).slice(0, 400), ...(e && e.tried ? { tried: e.tried } : {}) }); }
}
