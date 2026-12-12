// lib/media-fit.js — v185 · 📐 ADJUNTOS QUE SIEMPRE CABEN: cada imagen se adapta al límite real de cada proveedor
// ============================================================================================================
// El panel ya no recorta nada: manda las imágenes enteras (varias, grandes). Antes de llamar al modelo, aquí se
// comprueba el límite por imagen que impone CADA proveedor (Anthropic 5 MB, Gemini 7 MB, OpenAI 20 MB, el router
// 20 MB…) y, solo si una imagen se pasa, se re-codifica con ffmpeg (JPEG q85, lado máximo 2048 → 1536 → 1024) sin
// tocar el archivo original (que sigue en /tmp para las herramientas). Sin ffmpeg (serverless) se deja tal cual.
// Lo usa api/admin-ai.js justo antes de cada llamada al proveedor. Sin dependencias.
// ============================================================================================================
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const IMAGE_LIMITS = {   // bytes por imagen (binario, sin base64) y lado máximo recomendado
  anthropic: { bytes: 5 * 1024 * 1024 * 0.95, side: 1568 }, claude: { bytes: 5 * 1024 * 1024 * 0.95, side: 1568 },
  gemini: { bytes: 7 * 1024 * 1024, side: 3072 }, google: { bytes: 7 * 1024 * 1024, side: 3072 },
  openai: { bytes: 20 * 1024 * 1024, side: 4096 }, bytgon_router: { bytes: 18 * 1024 * 1024, side: 4096 }, openrouter: { bytes: 18 * 1024 * 1024, side: 4096 },
  groq: { bytes: 4 * 1024 * 1024, side: 2048 }, mistral: { bytes: 10 * 1024 * 1024, side: 2048 }, _: { bytes: 10 * 1024 * 1024, side: 3072 },
};
export const TOTAL_LIMITS = { anthropic: 30 * 1024 * 1024, claude: 30 * 1024 * 1024, gemini: 18 * 1024 * 1024, google: 18 * 1024 * 1024, openai: 45 * 1024 * 1024, bytgon_router: 22 * 1024 * 1024, openrouter: 22 * 1024 * 1024, _: 20 * 1024 * 1024 };
let _ffmpeg = null;
export function ffmpegPath() {
  if (_ffmpeg !== null) return _ffmpeg;
  for (const p of [process.env.FFMPEG_PATH, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']) { if (p && fs.existsSync(p)) { _ffmpeg = p; return p; } }
  try { const r = require('ffmpeg-static'); if (r && fs.existsSync(r)) { _ffmpeg = r; return r; } } catch {}
  _ffmpeg = ''; return '';
}
export function limitsFor(provider) { const k = String(provider || '').toLowerCase().replace(/-/g, '_'); return { per: IMAGE_LIMITS[k] || IMAGE_LIMITS._, total: TOTAL_LIMITS[k] || TOTAL_LIMITS._ }; }
function splitDataUrl(u) { const m = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/s.exec(String(u || '')); return m ? { mime: m[1], b64: m[2].replace(/\s+/g, '') } : null; }
/** Re-codifica una imagen (buffer) con ffmpeg a JPEG con lado máximo `side`; devuelve { buf, mime } o null si no hay ffmpeg / falla. */
export function reencodeImage(buf, { side = 2048, quality = 4, mime = 'image/jpeg' } = {}) {
  return new Promise((resolve) => {
    const bin = ffmpegPath(); if (!bin) return resolve(null);
    const args = ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`, '-frames:v', '1', '-f', 'image2pipe'];
    if (mime === 'image/png') args.push('-vcodec', 'png'); else if (mime === 'image/webp') args.push('-vcodec', 'libwebp', '-quality', '80'); else args.push('-vcodec', 'mjpeg', '-q:v', String(quality));
    args.push('pipe:1');
    const chunks = []; let err = '';
    let child; try { child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch { return resolve(null); }
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(null); }, 20000);
    child.stdout.on('data', (c) => chunks.push(c)); child.stderr.on('data', (c) => { err += c; });
    child.on('error', () => { clearTimeout(t); resolve(null); });
    child.on('close', (code) => { clearTimeout(t); const out = Buffer.concat(chunks); if (code === 0 && out.length > 256) resolve({ buf: out, mime }); else resolve(null); });
    try { child.stdin.on('error', () => {}); child.stdin.end(buf); } catch { clearTimeout(t); resolve(null); }
  });
}
/** Ajusta UNA data URL al límite: devuelve { url, changed, from, to, note } (url intacta si ya cabe o no se puede). */
export async function fitDataUrl(url, { maxBytes, side = 2048, keepAlpha = false } = {}) {
  const d = splitDataUrl(url); if (!d || !/^image\//.test(d.mime)) return { url, changed: false };
  const size = Math.floor(d.b64.length * 3 / 4);
  if (size <= maxBytes) return { url, changed: false, from: size, to: size };
  const buf = Buffer.from(d.b64, 'base64');
  const mime = keepAlpha && d.mime === 'image/png' ? 'image/png' : 'image/jpeg';
  for (const s of [side, 1536, 1024, 768].filter((x, i, a) => a.indexOf(x) === i && x <= side)) {
    for (const q of (mime === 'image/jpeg' ? [4, 7, 10] : [0])) {
      const r = await reencodeImage(buf, { side: s, quality: q, mime });
      if (!r) return { url, changed: false, from: size, to: size, note: 'sin ffmpeg: la imagen va tal cual (' + Math.round(size / 1048576) + ' MB)' };
      if (r.buf.length <= maxBytes) return { url: 'data:' + r.mime + ';base64,' + r.buf.toString('base64'), changed: true, from: size, to: r.buf.length, note: `imagen reducida de ${(size / 1048576).toFixed(1)} MB a ${(r.buf.length / 1048576).toFixed(2)} MB (lado ≤ ${s}px) para el límite del proveedor` };
    }
  }
  return { url, changed: false, from: size, to: size, note: 'no se pudo reducir lo bastante; va tal cual' };
}
/** Ajusta TODAS las imágenes (image_url data:) de la conversación al proveedor. Muta `messages` (copias de las partes). Devuelve { changed, notes[] }. */
export async function fitImagesForProvider(messages, provider) {
  const { per, total } = limitsFor(provider); const notes = []; let changed = 0, totalBytes = 0;
  const imgs = [];
  for (const m of messages) { if (!m || !Array.isArray(m.content)) continue; for (let i = 0; i < m.content.length; i++) { const p = m.content[i]; if (p && p.type === 'image_url' && p.image_url && /^data:image\//i.test(String(p.image_url.url || ''))) imgs.push({ m, i, p }); } }
  if (!imgs.length) return { changed: 0, notes };
  const perBudget = Math.min(per.bytes, Math.max(400_000, Math.floor(total / Math.max(1, imgs.length))));   // reparto del total entre todas
  for (const it of imgs) {
    const r = await fitDataUrl(it.p.image_url.url, { maxBytes: perBudget, side: per.side });
    if (r.changed) { it.m.content[it.i] = { ...it.p, image_url: { ...it.p.image_url, url: r.url } }; changed++; if (r.note) notes.push(r.note); }
    else if (r.note) notes.push(r.note);
    totalBytes += r.to || 0;
  }
  return { changed, notes, totalBytes, count: imgs.length };
}
export default { IMAGE_LIMITS, TOTAL_LIMITS, limitsFor, ffmpegPath, reencodeImage, fitDataUrl, fitImagesForProvider };
