// lib/av-media.js — v220 · AVATAR LAB 2: los MEDIOS de cada pose (imagen, vídeo corto, GIF)
// =====================================================================================================================
// Hasta la v219 una pose era una imagen llamada `<pose>.png` (aunque fuera un JPEG o un GIF) que llegaba en base64 dentro de un JSON.
// Aquí cada pose puede tener, además de su imagen, un VÍDEO corto (subido, generado o puesto por el agente):
//   · vídeo o GIF sin transparencia → `<pose>.mp4`  H.264 yuv420p de 8 BITS, sin audio, ≤ 720 px, ≤ 30 fps, ≤ 10 s, arranque rápido
//     (lección de la v210: el HEVC de 10 bits «carga» pero Chrome no pinta la imagen);
//   · con transparencia (WebM con alfa, GIF con píxeles transparentes) → `<pose>.webm`  VP9 con alfa (Chrome, Edge, Android);
//     donde no se puede reproducir con transparencia se enseña la imagen de la pose;
//   · siempre un póster (`<pose>.poster.jpg` / `.png`) con el primer fotograma.
// El manifiesto (memory/avatars/manifest.json) gana, sin cambiar nada de lo que ya tenía: `media`, `display`, `show`.
//   probe(abs) · setPoseVideo({ version, pose, fromAbs, origin }) · setPoseImage({ … }) · removePoseVideo({ version, pose })
//   setDisplay({ display, show }) · view(manifest, version) → lo que necesita la interfaz para pintar cada pose
// De uno en uno (la conversión usa los dos núcleos). No convierte con menos de 300 MB libres.
// =====================================================================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { ffmpegPath, ffprobePath } from './video-media.js';
import S from './av-store.js';
import { MANIFEST_PATH, POSES } from './av-profile.js';

export const LIMITS = { imageBytes: 16 * 1024 * 1024, videoBytes: 80 * 1024 * 1024, seconds: 10, side: 720, fps: 30, imageSide: 2048 };
export const DISPLAYS = ['auto', 'image', 'video'];
const err = (message, status = 400, code = 'media') => Object.assign(new Error(message), { status, code });
const run = (bin, args, { timeout = 180000, buffer = false } = {}) => new Promise((resolve) => { execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: buffer ? 'buffer' : 'utf8', windowsHide: true }, (e, stdout, stderr) => resolve({ ok: !e, out: stdout, err: String(stderr || (e && e.message) || '').slice(-600) })); });
let chain = Promise.resolve(); const queued = (fn) => { const p = chain.then(fn, fn); chain = p.catch(() => {}); return p; };
const okVersion = (v) => /^v\d{1,5}$/.test(String(v || '')); const okPose = (p) => POSES.includes(p);
function freeMb(dir) { try { const st = fs.statfsSync(dir); return Math.floor((st.bavail * st.bsize) / 1048576); } catch { return Infinity; } }

/** Qué es el archivo: { kind:'image'|'video'|'gif', w, h, dur, fps, codec, pix, alpha, bytes } */
export async function probe(abs) {
  const fp = ffprobePath(), ff = ffmpegPath(); if (!fp || !ff) throw err('Este equipo no tiene ffmpeg: no se pueden preparar vídeos ni GIF para las poses.', 501, 'no_ffmpeg');
  let st; try { st = fs.statSync(abs); } catch { throw err('No encuentro el archivo.', 404, 'not_found'); } if (!st.isFile() || st.size < 16) throw err('El archivo está vacío.', 400, 'empty');
  const r = await run(fp, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', abs], { timeout: 30000 });
  let j = null; try { j = JSON.parse(r.out); } catch { /* no es un medio */ }
  const v = j && Array.isArray(j.streams) ? j.streams.find((x) => x.codec_type === 'video') : null;
  const fmt = String((j && j.format && j.format.format_name) || '');
  /* ffprobe «reconoce» un texto cualquiera como arte ANSI: eso no es un medio */
  if (!v || /^(tty|bin|xbin|idf|adf)$/.test(fmt) || /^(ansi|bintext|xbin|idf)$/.test(String(v.codec_name || ''))) throw err('No reconozco ese archivo como imagen, GIF o vídeo.', 415, 'unsupported'); const dur = Number((j.format && j.format.duration) || v.duration) || 0; const frames = Number(v.nb_frames) || 0;
  const [a, b] = String(v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number); const fps = b ? a / b : 0;
  const still = /png_pipe|jpeg_pipe|webp_pipe|bmp_pipe|image2|tiff_pipe/.test(fmt) || (!dur && frames <= 1);
  let kind = still ? 'image' : 'video';
  if (/(^|,)gif(,|$)/.test(fmt)) {   /* un GIF de un solo fotograma es una imagen fija: se cuentan los fotogramas de verdad */
    const c = await run(fp, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', abs], { timeout: 60000 }); kind = (parseInt(String(c.out).trim(), 10) || frames || 1) > 1 ? 'gif' : 'image'; }
  const tagAlpha = !!(v.tags && (String(v.tags.alpha_mode || v.tags.ALPHA_MODE || '') === '1'));
  let alpha = tagAlpha || /^(rgba|bgra|argb|abgr|ya8|ya16|yuva|gbrap|rgba64)/.test(String(v.pix_fmt || ''));
  if (!alpha && (kind === 'gif' || v.pix_fmt === 'pal8')) alpha = await hasTransparentPixels(abs, {});
  else if (alpha && kind !== 'video') alpha = await hasTransparentPixels(abs, {});       /* un PNG «rgba» puede ser opaco entero */
  return { kind, w: Number(v.width) || 0, h: Number(v.height) || 0, dur, fps: Math.round(fps * 100) / 100, codec: String(v.codec_name || ''), pix: String(v.pix_fmt || ''), alpha, vp9alpha: tagAlpha && /vp[89]/.test(String(v.codec_name || '')), bytes: st.size, fmt };
}
/** ¿Tiene de verdad píxeles transparentes? (primer fotograma, a 48×48) */
async function hasTransparentPixels(abs, { vp9alpha = false } = {}) {
  const r = await run(ffmpegPath(), ['-v', 'error', ...(vp9alpha ? ['-c:v', 'libvpx-vp9'] : []), '-i', abs, '-frames:v', '1', '-vf', 'scale=48:48', '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { timeout: 30000, buffer: true });
  if (!r.ok || !r.out || r.out.length < 4) return false; for (let i = 3; i < r.out.length; i += 4) if (r.out[i] < 245) return true; return false;
}
async function manifest() { const m = (await S.readJson(MANIFEST_PATH, null)) || {}; return { current: null, history: [], updatedAt: null, ...m }; }
async function saveManifest(m, what) { m.updatedAt = new Date().toISOString(); await S.writeJson(MANIFEST_PATH, m, 'avatar: ' + what); return m; }
const even = (n) => Math.max(2, Math.round(n / 2) * 2);
function target(w, h, max) { if (!w || !h) return { w: max, h: max }; const k = Math.min(1, max / Math.max(w, h)); return { w: even(w * k), h: even(h * k) }; }

/** Pone un vídeo (o GIF) en una pose. fromAbs = archivo ya en disco (subido, generado o que indica el agente). */
export function setPoseVideo({ version, pose, fromAbs, origin = 'upload', name = '' } = {}) {
  return queued(async () => {
    if (!okVersion(version) || !okPose(pose)) throw err('Versión o pose no válida.');
    if (!S.diskOk()) throw err('Los vídeos de las poses necesitan un servidor u ordenador con disco.', 501, 'no_disk');
    const info = await probe(fromAbs);
    if (info.kind === 'image') throw err('Eso es una imagen fija: súbela como imagen de la pose.', 400, 'is_image');
    if (info.bytes > LIMITS.videoBytes) throw err('El vídeo pesa demasiado (' + Math.round(info.bytes / 1048576) + ' MB): el máximo son ' + Math.round(LIMITS.videoBytes / 1048576) + ' MB. Sirve un clip corto.', 413, 'too_big');
    if (info.w < 16 || info.h < 16) throw err('El vídeo es demasiado pequeño.', 400, 'too_small');
    if (freeMb(S.ROOT()) < 300) throw err('Queda muy poco disco libre para convertir un vídeo.', 507, 'no_space');
    const ff = ffmpegPath(); const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byt-av-')); const size = target(info.w, info.h, LIMITS.side);
    const trimmed = info.dur > LIMITS.seconds + 0.25; const fps = info.fps > LIMITS.fps + 0.5 ? LIMITS.fps : 0;
    const vf = [`scale=${size.w}:${size.h}:flags=lanczos`, ...(fps ? ['fps=' + fps] : [])].join(',');
    const alpha = info.alpha && (info.kind === 'gif' || info.vp9alpha || /a/.test(info.pix)) && await hasTransparentPixels(fromAbs, { vp9alpha: info.vp9alpha });
    const dec = info.vp9alpha ? ['-c:v', 'libvpx-vp9'] : [];
    try {
      const folder = `memory/avatars/${version}`; const entry = { src: ['upload', 'generated', 'agent'].includes(origin) ? origin : 'upload', at: new Date().toISOString(), w: size.w, h: size.h, dur: Math.round(Math.min(info.dur || 0, LIMITS.seconds) * 100) / 100, alpha: !!alpha, ...(trimmed ? { trimmed: true } : {}), ...(name ? { name: String(name).slice(0, 120) } : {}), from: info.kind };
      if (alpha) {
        const out = path.join(tmp, 'o.webm'); const r = await run(ff, ['-v', 'error', '-y', ...dec, '-i', fromAbs, '-t', String(LIMITS.seconds), '-an', '-vf', vf, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '32', '-auto-alt-ref', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '4', out]);
        if (!r.ok || !fs.existsSync(out) || fs.statSync(out).size < 200) throw err('No se pudo convertir el vídeo con transparencia: ' + r.err.slice(-200), 422, 'convert');
        const poster = path.join(tmp, 'p.png'); await run(ff, ['-v', 'error', '-y', ...dec, '-i', fromAbs, '-frames:v', '1', '-vf', `scale=${size.w}:${size.h}:flags=lanczos`, '-pix_fmt', 'rgba', poster]);
        await S.adoptFile(`${folder}/${pose}.webm`, out, `avatar: vídeo de ${pose} (${version})`); entry.webm = pose + '.webm'; entry.bytes = fs.statSync(out).size;
        if (fs.existsSync(poster)) { await S.adoptFile(`${folder}/${pose}.poster.png`, poster, 'avatar: póster'); entry.poster = pose + '.poster.png'; }
        S.retire(`${folder}/${pose}.mp4`); S.retire(`${folder}/${pose}.poster.jpg`);
      } else {
        const out = path.join(tmp, 'o.mp4'); const r = await run(ff, ['-v', 'error', '-y', '-i', fromAbs, '-t', String(LIMITS.seconds), '-an', '-vf', vf + ',format=yuv420p', '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium', '-crf', '22', '-movflags', '+faststart', out]);
        if (!r.ok || !fs.existsSync(out) || fs.statSync(out).size < 200) throw err('No se pudo convertir el vídeo: ' + r.err.slice(-200), 422, 'convert');
        const poster = path.join(tmp, 'p.jpg'); await run(ff, ['-v', 'error', '-y', '-i', out, '-frames:v', '1', '-q:v', '3', poster]);
        await S.adoptFile(`${folder}/${pose}.mp4`, out, `avatar: vídeo de ${pose} (${version})`); entry.video = pose + '.mp4'; entry.bytes = fs.statSync(out).size;
        if (fs.existsSync(poster)) { await S.adoptFile(`${folder}/${pose}.poster.jpg`, poster, 'avatar: póster'); entry.poster = pose + '.poster.jpg'; }
        S.retire(`${folder}/${pose}.webm`); S.retire(`${folder}/${pose}.poster.png`);
      }
      const m = await manifest(); m.media = { ...(m.media || {}) }; m.media[version] = { ...(m.media[version] || {}), [pose]: entry }; await saveManifest(m, `vídeo de ${pose}`);
      return { ok: true, version, pose, media: entry, source: { kind: info.kind, w: info.w, h: info.h, dur: info.dur, codec: info.codec }, notes: [...(trimmed ? ['El clip duraba ' + Math.round(info.dur) + ' s: se han guardado los primeros ' + LIMITS.seconds + ' s.'] : []), ...(alpha ? ['Trae transparencia: se ve animado en Chrome, Edge y Android; en otros navegadores se enseña la imagen de la pose.'] : [])] };
    } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporal */ } }
  });
}
/** Pone la IMAGEN de una pose (PNG de verdad, con su transparencia) y la deja fijada, como hacía «subir» en el panel. */
export function setPoseImage({ version, pose, fromAbs, origin = 'upload', pin = true } = {}) {
  return queued(async () => {
    if (!okVersion(version) || !okPose(pose)) throw err('Versión o pose no válida.');
    const info = await probe(fromAbs);
    if (info.kind !== 'image') throw err('Eso es un vídeo o un GIF animado: ponlo como vídeo de la pose.', 400, 'is_video');
    if (info.bytes > LIMITS.imageBytes) throw err('La imagen pesa demasiado (' + Math.round(info.bytes / 1048576) + ' MB): el máximo son ' + Math.round(LIMITS.imageBytes / 1048576) + ' MB.', 413, 'too_big');
    if (info.w < 32 || info.h < 32) throw err('La imagen es demasiado pequeña.', 400, 'too_small');
    const rel = `memory/avatars/${version}/${pose}.png`; const isPng = info.codec === 'png' && Math.max(info.w, info.h) <= LIMITS.imageSide;
    if (isPng) await S.adoptFile(rel, fromAbs, `avatar: imagen de ${pose} (${version})`);
    else { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'byt-av-')); try { const size = target(info.w, info.h, LIMITS.imageSide); const out = path.join(tmp, 'o.png');
      const r = await run(ffmpegPath(), ['-v', 'error', '-y', '-i', fromAbs, '-frames:v', '1', '-vf', `scale=${size.w}:${size.h}:flags=lanczos`, '-pix_fmt', info.alpha ? 'rgba' : 'rgb24', out]);
      if (!r.ok || !fs.existsSync(out)) throw err('No se pudo preparar la imagen: ' + r.err.slice(-200), 422, 'convert'); await S.adoptFile(rel, out, `avatar: imagen de ${pose} (${version})`); } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temporal */ } } }
    const m = await manifest(); if (pin) m.pinned = { ...(m.pinned || {}), [version]: { ...((m.pinned || {})[version] || {}), [pose]: true } };
    m.images = { ...(m.images || {}), [version]: { ...((m.images || {})[version] || {}), [pose]: { at: new Date().toISOString(), src: origin, w: info.w, h: info.h } } };
    /* nunca un hueco: las poses de esa versión que aún no tienen imagen heredan esta (sin fijar; se cambian cuando se quiera) */
    const filled = []; if (S.diskOk()) for (const other of POSES) { if (other === pose || S.exists(`memory/avatars/${version}/${other}.png`)) continue; await S.writeBuf(`memory/avatars/${version}/${other}.png`, S.diskRead(rel), `avatar: ${other} = ${pose} (${version})`); filled.push(other); }
    await saveManifest(m, `imagen de ${pose}`);
    return { ok: true, version, pose, pinned: !!pin, image: m.images[version][pose], filled };
  });
}
/** Quita el vídeo de una pose (queda la imagen). Los archivos van a la copia de seguridad. */
export async function removePoseVideo({ version, pose } = {}) {
  if (!okVersion(version) || !okPose(pose)) throw err('Versión o pose no válida.');
  const m = await manifest(); const e = m.media && m.media[version] && m.media[version][pose]; if (!e) return { ok: true, removed: false };
  for (const f of [e.video, e.webm, e.poster]) if (f) S.retire(`memory/avatars/${version}/${f}`);
  m.media = { ...m.media, [version]: { ...m.media[version] } }; delete m.media[version][pose]; await saveManifest(m, `sin vídeo en ${pose}`);
  return { ok: true, removed: true };
}
/** Qué se ve: `display` global ('auto' = vídeo donde lo haya · 'image' · 'video') y, si se quiere, `show` por pose. */
export async function setDisplay({ display, show } = {}) {
  const m = await manifest();
  if (display !== undefined) { if (!DISPLAYS.includes(display)) throw err('display: auto · image · video'); m.display = display; }
  if (show && typeof show === 'object') { m.show = { ...(m.show || {}) }; for (const [p, v] of Object.entries(show)) { if (!okPose(p)) continue; if (v === 'auto' || v == null || v === '') delete m.show[p]; else if (v === 'image' || v === 'video') m.show[p] = v; else throw err('show: auto · image · video'); } }
  await saveManifest(m, 'qué se ve'); return { ok: true, display: m.display || 'auto', show: m.show || {} };
}
const url = (rel, stamp) => '/api/asset?path=' + encodeURIComponent(rel) + (stamp ? '&m=' + encodeURIComponent(stamp) : '');
const EGG_REL = 'memory/avatars/bytgon_sphere.png';
/** Lo que necesita la interfaz para pintar cada pose de una versión.
    La imagen sigue la MISMA REGLA DE ORO que el panel, para que el laboratorio y el panel enseñen siempre lo mismo:
      1º la imagen que el usuario fijó en esa versión (gana en todos los modos) ·
      2º el modo de imagen de antes (`local` → el huevo; `manual` → sus tres fotos de memory/avatar/manual/) ·
      3º la de la versión.
    `has(rel)` (si se pasa) dice si el archivo existe: una pose sin imagen sale con `image: null` en vez de una dirección que da 404. */
export function view(m, version, { mode = '', has = null } = {}) {
  m = m || {}; version = version || m.current || null; const out = { version, display: DISPLAYS.includes(m.display) ? m.display : 'auto', poses: {} };
  for (const pose of POSES) {
    const e = (version && m.media && m.media[version] && m.media[version][pose]) || null; const im = (version && m.images && m.images[version] && m.images[version][pose]) || null;
    const stamp = e && e.at ? String(Date.parse(e.at) || '') : ''; const pinned = !!(version && m.pinned && m.pinned[version] && m.pinned[version][pose]);
    const vrel = version ? `memory/avatars/${version}/${pose}.png` : null; let irel = vrel, from = 'version';
    if (!pinned && mode === 'local') { irel = EGG_REL; from = 'egg'; } else if (!pinned && mode === 'manual') { irel = `memory/avatar/manual/${pose}.png`; from = 'manual'; }
    if (irel && has && !has(irel)) { if (from !== 'version' && vrel && has(vrel)) { irel = vrel; from = 'version'; } else irel = null; }
    out.poses[pose] = { image: irel ? url(irel, from === 'version' && im && im.at ? String(Date.parse(im.at) || '') : '') : null, image_from: irel ? from : null, pinned,
      video: e && e.video ? url(`memory/avatars/${version}/${e.video}`, stamp) : null, webm: e && e.webm ? url(`memory/avatars/${version}/${e.webm}`, stamp) : null, poster: e && e.poster ? url(`memory/avatars/${version}/${e.poster}`, stamp) : null,
      alpha: !!(e && e.alpha), dur: e ? e.dur || 0 : 0, src: e ? e.src : null, at: e ? e.at : null, show: (m.show && m.show[pose]) || 'auto' };
  }
  return out;
}
/** La vista de AHORA: lee el manifiesto y el modo de imagen, y comprueba en disco qué imágenes existen. */
export async function viewNow(version) {
  const m = (await S.readJson(MANIFEST_PATH, null)) || {}; let mode = '';
  try { const q = await S.readJson('memory/avatar/quest.json', null); mode = String((q && q.config && q.config.image_mode) || ''); } catch { /* sin configuración: modo normal */ }
  return view(m, version, { mode, has: S.diskOk() ? S.exists : null });
}
/** Al adoptar una evolución, los vídeos de la versión anterior pueden acompañar a la nueva (son del mismo personaje… de más joven). */
export async function carryVideos({ from, to } = {}) {
  if (!okVersion(from) || !okVersion(to)) return { ok: false }; const m = await manifest(); const src = m.media && m.media[from]; if (!src) return { ok: true, carried: [] };
  const carried = []; m.media = { ...m.media, [to]: { ...(m.media[to] || {}) } };
  for (const pose of POSES) { const e = src[pose]; if (!e || m.media[to][pose]) continue; let fine = true;
    for (const f of [e.video, e.webm, e.poster]) { if (!f) continue; const a = S.absOf(`memory/avatars/${from}/${f}`); if (!a || !fs.existsSync(a)) { fine = false; break; } await S.adoptFile(`memory/avatars/${to}/${f}`, a, 'avatar: vídeo heredado'); }
    if (fine) { m.media[to][pose] = { ...e, inherited: from }; carried.push(pose); } }
  if (carried.length) await saveManifest(m, 'vídeos heredados'); return { ok: true, carried };
}
export default { LIMITS, DISPLAYS, probe, setPoseVideo, setPoseImage, removePoseVideo, setDisplay, view, viewNow, carryVideos };
