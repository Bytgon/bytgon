// lib/fl-thumbs.js — v218 · FILES LAB 2: miniaturas de imágenes y carteles de vídeo (ffmpeg → WebP), con caché y cupo
// =====================================================================================================================
// La cuadrícula del explorador pinta una miniatura por imagen o vídeo. Se hacen UNA vez con ffmpeg y se guardan en
// data/files/thumbs/ con una huella de (ruta real, tamaño, fecha, ancho): si el archivo cambia, nace otra.
//   · imágenes: png, jpg, jpeg, webp, gif (primer fotograma), bmp, avif, tif;  · vídeos: mp4, webm, mov, m4v, mkv, avi (fotograma del segundo 1);
//   · anchos de la casa: 160 · 320 · 640 (se redondea hacia arriba);
//   · como mucho 2 conversiones a la vez y 24 en espera; cada una con tope de 20 s; lo que no se puede, se dice (null) y el
//     explorador pinta el icono del tipo;
//   · cupo: al pasar de 4.000 miniaturas se quitan las más antiguas (la carpeta es una caché: se puede borrar entera).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { dataDir, extOf } from './fl-paths.js';

export const WIDTHS = [160, 320, 640];
const IMG = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tif', 'tiff']);
const VID = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv']);
const MAX_RUNNING = 2, MAX_WAITING = 24, TIMEOUT_MS = 20000, KEEP_MAX = 4000, KEEP_TO = 3400, MAX_SRC_BYTES = 6 * 1024 * 1024 * 1024;

export const dir = () => path.join(dataDir(), 'thumbs');
export function pickWidth(w) { const n = parseInt(String(w == null ? '' : w), 10); if (!(n > 0)) return WIDTHS[1]; for (const x of WIDTHS) if (n <= x) return x; return WIDTHS[WIDTHS.length - 1]; }
export const kindOf = (name) => { const e = extOf(name); return IMG.has(e) ? 'image' : VID.has(e) ? 'video' : ''; };

let _ff = null;
export function ffmpegBin() {
  if (_ff !== null) return _ff;
  for (const p of [process.env.FFMPEG_PATH, process.env.FFMPEG_BIN, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']) { try { if (p && fs.existsSync(p)) { _ff = p; return p; } } catch { /* siguiente */ } }
  _ff = ''; return '';
}
const inflight = new Map(); let running = 0; const waiting = [];
function slot() { if (running < MAX_RUNNING) { running++; return Promise.resolve(true); } if (waiting.length >= MAX_WAITING) return Promise.resolve(false); return new Promise((res) => waiting.push(res)); }
function release() { const next = waiting.shift(); if (next) next(true); else running = Math.max(0, running - 1); }
let pruning = false;
function prune(d) {
  if (pruning) return; pruning = true;
  fs.promises.readdir(d).then(async (names) => {
    const webp = names.filter((n) => n.endsWith('.webp')); if (webp.length <= KEEP_MAX) return;
    const all = []; for (const n of webp) { try { all.push({ n, t: (await fs.promises.stat(path.join(d, n))).mtimeMs }); } catch { /* se fue */ } }
    all.sort((a, b) => a.t - b.t); for (const x of all.slice(0, Math.max(0, all.length - KEEP_TO))) { try { await fs.promises.unlink(path.join(d, x.n)); } catch { /* otro la borró */ } }
  }).catch(() => {}).finally(() => { pruning = false; });
}
function run(bin, args, out) {
  return new Promise((resolve) => {
    const tmp = out + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
    execFile(bin, [...args, '-f', 'webp', tmp], { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 256 * 1024 }, (err) => {
      try { if (err) { try { fs.unlinkSync(tmp); } catch { /* no nació */ } return resolve(false); } const st = fs.statSync(tmp); if (!(st.size > 0)) { try { fs.unlinkSync(tmp); } catch { /* nada */ } return resolve(false); } fs.renameSync(tmp, out); resolve(true); }
      catch { try { fs.unlinkSync(tmp); } catch { /* nada */ } resolve(false); }
    });
  });
}

/** Miniatura de `abs` (con su `st`) al ancho `w`. Devuelve { file, st, w, kind } o null. */
export async function thumbFor(abs, st, w, name = abs) {
  try {
    if (process.env.BYTGON_THUMB_OFF === '1') return null;
    const kind = kindOf(name); if (!kind || !st || !(st.size > 0) || st.size > MAX_SRC_BYTES) return null; w = pickWidth(w);
    const d = dir(); const key = crypto.createHash('sha1').update(abs + '|' + st.size + '|' + Math.floor(st.mtimeMs) + '|' + w + '|' + kind).digest('hex').slice(0, 32);
    const out = path.join(d, key + '.webp');
    const ready = () => { try { const s = fs.statSync(out); return s.isFile() && s.size > 0 ? { file: out, st: s, w, kind } : null; } catch { return null; } };
    const hit = ready(); if (hit) return hit;
    if (inflight.has(key)) { await inflight.get(key); return ready(); }
    const bin = ffmpegBin(); if (!bin) return null;
    const job = (async () => {
      if (!(await slot())) return false;
      try {
        fs.mkdirSync(d, { recursive: true });
        const scale = `scale='min(${w},iw)':-2:flags=lanczos`; const common = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
        let ok;
        if (kind === 'image') ok = await run(bin, [...common, '-i', abs, '-vf', scale, '-frames:v', '1', '-c:v', 'libwebp', '-q:v', '78', '-compression_level', '4'], out);
        else { ok = await run(bin, [...common, '-ss', '1', '-i', abs, '-vf', scale, '-frames:v', '1', '-an', '-c:v', 'libwebp', '-q:v', '72', '-compression_level', '4'], out);
          if (!ok) ok = await run(bin, [...common, '-i', abs, '-vf', scale, '-frames:v', '1', '-an', '-c:v', 'libwebp', '-q:v', '72', '-compression_level', '4'], out); }   /* vídeos de menos de un segundo */
        if (ok) prune(d); return ok;
      } finally { release(); }
    })();
    inflight.set(key, job); try { await job; } finally { inflight.delete(key); }
    return ready();
  } catch { return null; }
}
export default { WIDTHS, dir, pickWidth, kindOf, ffmpegBin, thumbFor };
