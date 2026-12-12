// lib/pn-thumb.js — v217 · MINIATURAS de las imágenes que sirve /api/asset (ffmpeg → WebP), con caché en disco
// =====================================================================================================================
// Por qué: el panel pinta el avatar a ~270 px y bajaba cuatro PNG de 1024×1024 (1,5–2,4 MB cada uno: 8 MB por entrada).
// Con `&w=512` el servidor entrega una copia WebP de 40–70 KB, hecha una vez y guardada.
//   · anchos permitidos: 128 · 256 · 512 · 1024 (se redondea hacia arriba; más de 1024 = el original);
//   · solo PNG y JPEG (un GIF o un WebP pueden ser animados: se entregan tal cual);
//   · la copia se guarda en data/panel/thumbs/ con una huella de (ruta, tamaño, fecha, ancho): si la imagen cambia, nace otra;
//   · como mucho 2 conversiones a la vez y 12 en espera; si no hay ffmpeg, falla o tarda, se entrega el original (nunca un error);
//   · la carpeta es una caché: se puede borrar entera; se recorta sola al pasar de 400 archivos;
//   · BYTGON_THUMB_OFF=1 las apaga (todo se entrega tal cual).
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

export const THUMB_WIDTHS = [128, 256, 512, 1024];
export const THUMB_BUILD = '217.0';
const MAX_RUNNING = 2, MAX_WAITING = 12, TIMEOUT_MS = 20000, KEEP_MAX = 400, KEEP_TO = 300;

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export function cacheDir() { return process.env.BYTGON_THUMB_DIR || path.join(ROOT(), 'data', 'panel', 'thumbs'); }

/** Ancho pedido → ancho de la casa (0 = no hay miniatura: se entrega el original). */
export function pickWidth(w) {
  const n = parseInt(String(w == null ? '' : w), 10);
  if (!(n > 0)) return 0;
  for (const x of THUMB_WIDTHS) if (n <= x) return x;
  return 0;
}
export const thumbable = (p) => /\.(png|jpe?g)$/i.test(String(p || ''));

let _ff = null;
function ffmpegBin() {
  if (_ff !== null) return _ff;
  for (const p of [process.env.FFMPEG_PATH, process.env.FFMPEG_BIN, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']) { try { if (p && fs.existsSync(p)) { _ff = p; return p; } } catch { /* siguiente */ } }
  _ff = ''; return '';
}

const inflight = new Map();   // clave → promesa
let running = 0; const waiting = [];
function slot() { if (running < MAX_RUNNING) { running++; return Promise.resolve(true); } if (waiting.length >= MAX_WAITING) return Promise.resolve(false); return new Promise((res) => waiting.push(res)); }
function release() { const next = waiting.shift(); if (next) next(true); else running = Math.max(0, running - 1); }

function prune(dir) {
  try {
    const names = fs.readdirSync(dir).filter((n) => n.endsWith('.webp')); if (names.length <= KEEP_MAX) return;
    const all = names.map((n) => { try { return { n, t: fs.statSync(path.join(dir, n)).mtimeMs }; } catch { return null; } }).filter(Boolean).sort((a, b) => a.t - b.t);
    for (const x of all.slice(0, Math.max(0, all.length - KEEP_TO))) { try { fs.unlinkSync(path.join(dir, x.n)); } catch { /* otro la borró */ } }
  } catch { /* sin carpeta */ }
}

function convert(bin, src, out, w) {
  return new Promise((resolve) => {
    const tmp = out + '.' + process.pid + '.' + Date.now().toString(36) + '.tmp';
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-vf', `scale='min(${w},iw)':-2:flags=lanczos`, '-frames:v', '1', '-c:v', 'libwebp', '-q:v', '82', '-compression_level', '4', '-f', 'webp', tmp];
    execFile(bin, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 256 * 1024 }, (err) => {
      try {
        if (err) { try { fs.unlinkSync(tmp); } catch { /* no llegó a nacer */ } return resolve(false); }
        const st = fs.statSync(tmp); if (!(st.size > 0)) { try { fs.unlinkSync(tmp); } catch { /* nada */ } return resolve(false); }
        fs.renameSync(tmp, out); resolve(true);
      } catch { try { fs.unlinkSync(tmp); } catch { /* nada */ } resolve(false); }
    });
  });
}

/** Miniatura de `abs` (archivo en disco, con su `st`) al ancho `w` de la casa.
 *  Devuelve { file, st, w } o null (sin ffmpeg, formato no admitido, demasiada cola, fallo…: quien llama entrega el original). */
export async function thumbFor(abs, st, w) {
  try {
    if (process.env.BYTGON_THUMB_OFF === '1') return null;   /* interruptor: sin miniaturas, todo se entrega tal cual */
    w = pickWidth(w); if (!w || !thumbable(abs) || !st || !(st.size > 0)) return null;
    const dir = cacheDir();
    const key = crypto.createHash('sha1').update(abs + '|' + st.size + '|' + Math.floor(st.mtimeMs) + '|' + w).digest('hex').slice(0, 32);
    const out = path.join(dir, key + '.webp');
    const ready = () => { try { const s = fs.statSync(out); return s.isFile() && s.size > 0 ? { file: out, st: s, w } : null; } catch { return null; } };
    const hit = ready(); if (hit) return hit.st.size < st.size ? hit : null;
    if (inflight.has(key)) { await inflight.get(key); const r = ready(); return r && r.st.size < st.size ? r : null; }
    const bin = ffmpegBin(); if (!bin) return null;
    const job = (async () => {
      if (!(await slot())) return false;
      try { fs.mkdirSync(dir, { recursive: true }); const ok = await convert(bin, abs, out, w); if (ok) prune(dir); return ok; }
      finally { release(); }
    })();
    inflight.set(key, job);
    try { await job; } finally { inflight.delete(key); }
    const r = ready(); return r && r.st.size < st.size ? r : null;
  } catch { return null; }
}

export default { THUMB_WIDTHS, THUMB_BUILD, cacheDir, pickWidth, thumbable, thumbFor };
