// lib/media-local.js — v210 · 🎬 MEDIOS EN VIVO 2 · lo generado se guarda en TU disco y se ve en la conversación
// ============================================================================================================
// Hasta la v209 un vídeo terminado llegaba al chat como una dirección del router (…/v1/media/{id}) que exige la key: el navegador
// recibía 401 y la tarjeta se quedaba en un reproductor vacío; el seguimiento del progreso también dependía de que el navegador
// tuviera la key (desde que las keys viven en el servidor, no la tiene); y algunos modelos entregan HEVC de 10 bits, que muchos
// navegadores no reproducen. Aquí está lo que lo arregla, en el SERVIDOR del agente:
//   · localize()  → descarga el archivo terminado (con la key del servidor, por flujo, sin cargarlo en memoria) a
//                   assets/generated/live/<tipo>_<trabajo>.<ext> (carpeta propia, fuera de git: los vídeos pesan), en su versión
//                   para navegador (se la pide al router con ?web=1; si el router no la tiene y hay ffmpeg, la hace aquí).
//                   Una sola vez por trabajo: después responde al instante. El nombre definitivo solo aparece cuando el archivo
//                   está entero y medido (antes es un .part-…): un reinicio a mitad no deja un vídeo a medias con nombre bueno.
//   · makePlayable() → deja reproducible un vídeo que ya está en disco (lo usa «guardar en el proyecto»).
//   · remember()/recall() → ficha mínima del trabajo en data/media-live/ (sin keys) para poder seguirlo después del turno.
//   · probe()/webSafe()   → ¿lo reproduce cualquier navegador? (H.264 de 8 bits 4:2:0 en MP4)
// Con poco espacio libre (menos de 300 MB; BYTGON_MEDIA_MIN_FREE_MB) no guarda nada: el chat usa entonces el enlace del router.
// Sin dependencias. Nunca lanza hacia el agente: si algo falla devuelve { ok:false, error } y el chat conserva el enlace de siempre.
// ============================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const H_SRC = { 'x-bytgon-source': 'bytgon-superagent' };
const MAX_BYTES = 800 * 1024 * 1024;
const EXT_OF = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'model/gltf-binary': 'glb', 'model/gltf+json': 'gltf', 'model/obj': 'obj', 'model/vnd.usdz+zip': 'usdz', 'application/x-fbx': 'fbx', 'application/zip': 'zip' };
const MIME_OF = Object.fromEntries(Object.entries(EXT_OF).map(([m, e]) => [e, m]));
const TEMP_RE = /\.(part-|orig\.|web-|tmp)/;   // trozos a medias, originales conservados y salidas de conversión: nunca son «el archivo»
const rootOf = (projectRoot) => path.resolve(projectRoot || process.env.BYTGON_PROJECT_ROOT || process.cwd());
const safeId = (s) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
const previewOf = (rel) => '/api/asset?path=' + encodeURIComponent(rel);
const extOf = (f) => String(f).split('.').pop().toLowerCase();
const _busy = new Map();   // clave → promesa en curso (dos peticiones a la vez = una sola descarga)
const minFreeMb = () => { const n = Number(process.env.BYTGON_MEDIA_MIN_FREE_MB); return Number.isFinite(n) && n >= 0 ? n : 300; };
/** MB libres en el disco de esa carpeta · null si este sistema no lo dice */
export function freeMb(dir) { try { const s = fs.statfsSync(dir); return Math.floor(Number(s.bavail) * Number(s.bsize) / 1048576); } catch { return null; } }

function run(cmd, args, { timeoutMs = 120000, nice = false } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now(); let out = '', err = '', done = false; let child;
    const fin = (r) => { if (done) return; done = true; clearTimeout(timer); resolve({ ...r, out, err, ms: Date.now() - t0 }); };
    try { child = nice && process.platform !== 'win32' ? spawn('nice', ['-n', '10', cmd, ...args], { stdio: ['ignore', 'pipe', 'pipe'] }) : spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { return resolve({ ok: false, out, err: String(e && e.message || e), ms: 0 }); }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ya terminó */ } fin({ ok: false, timeout: true }); }, timeoutMs);
    child.stdout.on('data', (d) => { if (out.length < 200000) out += d; }); child.stderr.on('data', (d) => { if (err.length < 20000) err += d; });
    child.on('error', (e) => { err += String(e && e.message || e); fin({ ok: false }); }); child.on('close', (code) => fin({ ok: code === 0, code }));
  });
}
/** ffprobe → { vcodec, pix_fmt, width, height, seconds } · null si no es un vídeo legible o no hay ffprobe en esta máquina */
export async function probe(file) {
  const r = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,pix_fmt,width,height:format=duration', '-of', 'json', file], { timeoutMs: 30000 });
  if (!r.ok) return null;
  try { const j = JSON.parse(r.out); const v = (j.streams || [])[0]; if (!v || !v.codec_name) return null; const d = Number(j.format && j.format.duration); return { vcodec: String(v.codec_name).toLowerCase(), pix_fmt: String(v.pix_fmt || '').toLowerCase(), width: Number(v.width) || null, height: Number(v.height) || null, seconds: Number.isFinite(d) && d > 0 ? Math.round(d * 100) / 100 : null }; } catch { return null; }
}
/** ¿lo reproduce cualquier navegador tal cual? Sin medida (no hay ffprobe) no se afirma nada: null. */
export function webSafe(p, mime = 'video/mp4') { if (!p || !p.vcodec) return null; return p.vcodec === 'h264' && /^yuvj?420p$/.test(p.pix_fmt || 'yuv420p') && /mp4/.test(mime || 'video/mp4'); }
/* la versión para navegador: H.264 de 8 bits + AAC, con el índice al principio (arranca sin descargar entero). Misma receta que el router. */
async function convertWeb(src, out) {
  const r = await run('ffmpeg', ['-v', 'error', '-y', '-i', src, '-map', '0:v:0', '-map', '0:a?', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-f', 'mp4', out], { timeoutMs: 20 * 60e3, nice: true });
  let size = 0; try { size = fs.statSync(out).size; } catch { size = 0; }
  if (r.ok && size > 1000) return true;
  try { fs.unlinkSync(out); } catch { /* no llegó a crearse */ }
  return false;
}
const noteFor = (pr) => 'Este vídeo está en ' + String(pr.vcodec || '').toUpperCase() + (/(10|12)/.test(pr.pix_fmt || '') ? ' de 10 bits' : '') + ': algunos navegadores no lo reproducen. Descárgalo o instala ffmpeg en este equipo para que se convierta solo.';
/**
 * Deja reproducible en cualquier navegador un vídeo que YA está en disco, en el mismo sitio y con el mismo nombre.
 * Si hay que convertirlo y `keepOriginal`, el original queda al lado como <nombre>.orig.<ext>. Nunca lanza.
 *   → { codec, web_safe, converted?, source_codec?, seconds, width, height, note? }
 */
export async function makePlayable(abs, { mime = 'video/mp4', keepOriginal = false } = {}) {
  try {
    const pr = await probe(abs); if (!pr) return { web_safe: null };
    const base = { codec: pr.vcodec, seconds: pr.seconds, width: pr.width, height: pr.height };
    if (webSafe(pr, mime) !== false) return { ...base, web_safe: true };
    const dir = path.dirname(abs); const ext = path.extname(abs); const stem = path.basename(abs, ext);
    const out = path.join(dir, stem + '.web-' + process.pid + '.mp4');
    if (!(await convertWeb(abs, out))) return { ...base, web_safe: false, note: noteFor(pr) };
    if (keepOriginal) { try { fs.renameSync(abs, path.join(dir, stem + '.orig' + ext)); } catch { /* se sustituye */ } }
    fs.renameSync(out, abs);
    const p2 = await probe(abs);
    return { codec: (p2 && p2.vcodec) || 'h264', source_codec: pr.vcodec, web_safe: true, converted: 'local', seconds: (p2 && p2.seconds) || pr.seconds, width: pr.width, height: pr.height };
  } catch (e) { return { web_safe: null, error: String(e && e.message || e).slice(0, 160) }; }
}

/* ---------- ficha del trabajo (para seguirlo después del turno, sin keys) ---------- */
const jobDir = (projectRoot) => path.join(rootOf(projectRoot), 'data', 'media-live');
const jobFile = (id, projectRoot) => path.join(jobDir(projectRoot), safeId(id) + '.json');
export function recall(job_id, { projectRoot } = {}) { const id = safeId(job_id); if (!id) return null; try { return JSON.parse(fs.readFileSync(jobFile(id, projectRoot), 'utf8')); } catch { return null; } }
export function remember(job, { projectRoot } = {}) {
  try {
    const id = safeId(job && job.job_id); if (!id) return null;
    const prev = recall(id, { projectRoot }) || {};
    const keep = {}; for (const k of ['job_id', 'kind', 'model', 'provider', 'status', 'status_url', 'content_url', 'events_url', 'files_url', 'request_id', 'created_at', 'progress', 'cost', 'error', 'media_id', 'local', 'finished_at', 'requested']) if (job[k] !== undefined && job[k] !== null) keep[k] = job[k];
    const next = { ...prev, ...keep, job_id: id };
    if (prev.job_id && JSON.stringify(next) === JSON.stringify(prev)) return prev;   /* nada nuevo: no se reescribe (el panel pregunta cada pocos segundos) */
    next.updated_at = Date.now();
    fs.mkdirSync(jobDir(projectRoot), { recursive: true }); const f = jobFile(id, projectRoot); const tmp = f + '.tmp-' + process.pid; fs.writeFileSync(tmp, JSON.stringify(next)); fs.renameSync(tmp, f);
    return next;
  } catch { return null; }
}
/** ¿sigue en disco la copia local que dice la ficha? (alguien pudo mover o borrar el archivo) */
export function hasLocal(rec, { projectRoot } = {}) { try { const rel = rec && rec.local && rec.local.path; if (!rel || String(rel).includes('..')) return false; const abs = path.resolve(rootOf(projectRoot), rel); return abs.startsWith(rootOf(projectRoot)) && fs.statSync(abs).size > 64; } catch { return false; } }
/** limpia fichas de trabajos de hace más de `days` (los archivos de assets/generated NO se tocan) */
export function sweep({ days = 45, projectRoot } = {}) { let n = 0; try { const d = jobDir(projectRoot); const cut = Date.now() - days * 86400e3; for (const f of fs.readdirSync(d)) { if (!f.endsWith('.json')) continue; const p = path.join(d, f); try { if (fs.statSync(p).mtimeMs < cut) { fs.unlinkSync(p); n++; } } catch { /* otro */ } } } catch { /* sin carpeta */ } return n; }

/* ---------- descarga por flujo ---------- */
async function download(url, { key, dest, timeoutMs = 10 * 60e3, maxBytes = MAX_BYTES }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { headers: { ...H_SRC, ...(key ? { Authorization: 'Bearer ' + key } : {}) }, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok || !r.body) { try { await r.arrayBuffer(); } catch { /* sin cuerpo */ } return { ok: false, status: r.status }; }
    const len = Number(r.headers.get('content-length')) || 0; if (len > maxBytes) { try { ctl.abort(); } catch { /* ya */ } return { ok: false, status: 413 }; }
    const mime = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (/json|text\/html/.test(mime)) { try { await r.arrayBuffer(); } catch { /* nada */ } return { ok: false, status: 415 }; }   /* un error JSON o una página no es el archivo */
    const tmp = dest + '.part-' + process.pid + '-' + Date.now().toString(36);
    let bytes = 0; const counter = new Transform({ transform(chunk, _e, cb) { bytes += chunk.length; if (bytes > maxBytes) return cb(new Error('archivo demasiado grande')); cb(null, chunk); } });
    try { await pipeline(Readable.fromWeb(r.body), counter, fs.createWriteStream(tmp)); } catch (e) { try { fs.unlinkSync(tmp); } catch { /* nada */ } return { ok: false, status: 0, error: String(e && e.message || e) }; }
    if (bytes < 64) { try { fs.unlinkSync(tmp); } catch { /* nada */ } return { ok: false, status: 204 }; }
    return { ok: true, tmp, bytes, mime, rendition: r.headers.get('x-bytgon-rendition') || null };
  } catch (e) { return { ok: false, status: 0, error: String(e && e.message || e) }; }
  finally { clearTimeout(t); }
}
const withWeb = (u) => { try { const x = new URL(u); if (!x.searchParams.has('web')) x.searchParams.set('web', '1'); return x.toString(); } catch { return u; } };
function findExisting(dir, stem) { try { for (const f of fs.readdirSync(dir)) { if (f.startsWith(stem + '.') && !TEMP_RE.test(f) && !f.endsWith('.json')) { const abs = path.join(dir, f); const st = fs.statSync(abs); if (st.size > 64) return { abs, f }; } } } catch { /* la carpeta aún no existe */ } return null; }
/* restos de una ejecución interrumpida (más de 30 min sin tocar): solo los temporales de ESTE trabajo, nunca un archivo terminado */
function sweepPartials(dir, stem) { try { const cut = Date.now() - 30 * 60e3; for (const f of fs.readdirSync(dir)) { if (!f.startsWith(stem + '.') || !/\.(part-|web-)/.test(f)) continue; const p = path.join(dir, f); try { if (fs.statSync(p).mtimeMs < cut) fs.unlinkSync(p); } catch { /* otro proceso */ } } } catch { /* sin carpeta */ } }

/**
 * Deja en el disco del agente el archivo principal de un trabajo terminado y devuelve cómo verlo.
 *   { key, base, job_id, kind, media_id?, content_url?, url? }  →  { ok, path, preview, bytes, mime, codec, web_safe, seconds, width, height, cached }
 * Idempotente: si ya está, no descarga nada. `base` = https://api.bytgon.com/v1
 */
export function localize(opts = {}) {
  const id = safeId(opts.job_id || opts.media_id); if (!id) return Promise.resolve({ ok: false, error: 'sin identificador' });
  const k = (opts.kind || 'video') + ':' + id + ':' + rootOf(opts.projectRoot);
  if (_busy.has(k)) return _busy.get(k);
  const p = doLocalize({ ...opts, id }).catch((e) => ({ ok: false, error: String(e && e.message || e).slice(0, 200) }));
  _busy.set(k, p); p.then(() => _busy.delete(k), () => _busy.delete(k)); return p;
}
async function doLocalize({ key, base, id, job_id, kind = 'video', media_id = null, content_url = null, url = null, mime: mimeHint = null, projectRoot = null }) {
  const root = rootOf(projectRoot); const dir = path.join(root, 'assets', 'generated', 'live'); const isVideo = kind === 'video';
  const stem = (isVideo ? 'video' : kind === 'music' || kind === 'audio' ? 'audio' : kind === '3d' ? 'model' : 'gen') + '_' + id;
  const relOf = (abs) => 'assets/generated/live/' + path.basename(abs);
  const answer = (abs, meta, cached) => { let bytes = 0; try { bytes = fs.statSync(abs).size; } catch { bytes = 0; } const rel = relOf(abs); return { ok: true, cached, path: rel, preview: previewOf(rel), bytes, mime: MIME_OF[extOf(abs)] || 'application/octet-stream', ...(meta || {}) }; };
  let src = null, mime = null, rendition = null;
  const had = findExisting(dir, stem);
  if (had) {
    const side = readSide(had.abs);
    if (side || !isVideo) return answer(had.abs, side, true);   /* ya está: ni red ni medidas */
    src = had.abs; mime = MIME_OF[extOf(had.f)] || 'video/mp4';   /* vídeo sin su ficha (lo dejó otra versión o un corte): se mide ahora y, si hace falta, se convierte; no se vuelve a descargar */
  } else {
    if (!key) return { ok: false, error: 'sin key del router en el servidor' };
    fs.mkdirSync(dir, { recursive: true }); sweepPartials(dir, stem);
    const free = freeMb(dir); const min = minFreeMb();
    if (free != null && free < min) return { ok: false, low_disk: true, error: 'queda poco espacio en este equipo (' + free + ' MB libres): no se guarda la copia local' };
    const b = String(base || '').replace(/\/+$/, '');
    const cands = [];
    if (media_id && b) cands.push(b + '/media/' + encodeURIComponent(media_id) + (isVideo ? '?web=1' : ''));
    if (content_url) cands.push(isVideo ? withWeb(content_url) : content_url);
    if (url && /^https?:\/\//.test(url)) cands.push(url);
    if (!cands.length && job_id && b) cands.push(b + '/videos/' + encodeURIComponent(job_id) + '/content' + (isVideo ? '?web=1' : ''));
    const maxBytes = free != null ? Math.max(1, Math.min(MAX_BYTES, (free - Math.min(min, 200)) * 1048576)) : MAX_BYTES;
    let got = null; let lastStatus = null;
    for (const u of cands) { const r = await download(u, { key, dest: path.join(dir, stem), maxBytes }); if (r.ok) { got = r; break; } lastStatus = r.status || r.error || lastStatus; if (r.status === 401 || r.status === 403) break; }
    if (!got) return { ok: false, error: 'no se pudo descargar del router' + (lastStatus != null ? ' (' + lastStatus + ')' : '') };
    src = got.tmp; rendition = got.rendition;
    mime = got.mime && !/octet-stream/.test(got.mime) ? got.mime : (mimeHint || (isVideo ? 'video/mp4' : 'application/octet-stream'));
  }
  const ext = EXT_OF[mime] || (isVideo ? 'mp4' : 'bin');
  let finalAbs = path.join(dir, stem + '.' + ext); let meta = {}; let webTmp = null; let origAbs = null;
  if (isVideo) {
    const pr = await probe(src); const safe = webSafe(pr, mime);
    if (pr && safe === false) {   /* el router no dio versión para navegador (router antiguo u otro proveedor): se hace aquí si hay ffmpeg */
      const out = path.join(dir, stem + '.web-' + process.pid + '.mp4');
      if (await convertWeb(src, out)) { const p2 = await probe(out); webTmp = out; origAbs = path.join(dir, stem + '.orig.' + ext); finalAbs = path.join(dir, stem + '.mp4'); meta = { codec: (p2 && p2.vcodec) || 'h264', source_codec: pr.vcodec, web_safe: true, converted: 'local', seconds: (p2 && p2.seconds) || pr.seconds, width: pr.width, height: pr.height, original: relOf(origAbs) }; }
      else meta = { codec: pr.vcodec, web_safe: false, seconds: pr.seconds, width: pr.width, height: pr.height, note: noteFor(pr) };
    } else if (pr) meta = { codec: pr.vcodec, web_safe: safe === true, seconds: pr.seconds, width: pr.width, height: pr.height, ...(rendition === 'web' ? { converted: 'router' } : {}) };
    else meta = rendition === 'web' ? { converted: 'router', codec: 'h264', web_safe: true } : { web_safe: null };
  }
  /* nombres definitivos, al final: primero la ficha y después el archivo (quien encuentra el archivo, encuentra sus datos) */
  writeSide(finalAbs, meta);
  if (webTmp) { fs.renameSync(src, origAbs); fs.renameSync(webTmp, finalAbs); }
  else if (src !== finalAbs) fs.renameSync(src, finalAbs);
  return answer(finalAbs, meta, false);
}
/* ficha del archivo junto a él (códec, duración…): así una respuesta «ya está» lleva los mismos datos sin volver a medir */
function writeSide(abs, meta) { try { fs.writeFileSync(abs + '.json', JSON.stringify(meta || {})); } catch { /* opcional */ } }
function readSide(abs) { try { return JSON.parse(fs.readFileSync(abs + '.json', 'utf8')); } catch { return null; } }

export default { probe, webSafe, makePlayable, localize, remember, recall, hasLocal, sweep, previewOf, freeMb };
