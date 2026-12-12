// lib/bl-media.js — Bytgon Blog 2 · v196 · BIBLIOTECA DE MEDIOS: subida (archivo o URL), detección por bytes mágicos,
// dimensiones sin dependencias (PNG/JPEG/GIF/WebP/SVG; AVIF y vídeo con ffprobe), orientación EXIF, variantes AVIF + WebP
// en varios anchos con ffmpeg (ya viaja con el agente), recortes 4:3 y 1:1 para datos estructurados, LQIP, póster de vídeo,
// imagen social automática (1200×630 con colores de la web), servicio seguro de archivos y resolución de URLs para los bloques.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import U, { S, num, readJson, writeJson, nowIso, uid, pixelWidth, inkFor, mix } from './bl-util.js';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const siteDir = (id) => path.join(ROOT(), 'data', 'blog', 'sites', String(id).replace(/[^A-Za-z0-9_-]/g, ''));
const mediaDir = (id) => path.join(siteDir(id), 'media');
const ogDir = (id) => path.join(siteDir(id), 'og');
const indexFile = (id) => path.join(siteDir(id), 'media.json');
export const WIDTHS = [480, 768, 1200, 1600];
export const LIMITS = { image_bytes: 25 * 1024 * 1024, video_bytes: 300 * 1024 * 1024, audio_bytes: 60 * 1024 * 1024, file_bytes: 40 * 1024 * 1024, items: 20000 };
export const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4', wav: 'audio/wav', pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain; charset=utf-8', json: 'application/json', csv: 'text/csv' };

/* ───────────────────────── ffmpeg / ffprobe ───────────────────────── */
let FF = null;
export async function ffmpegBin() { if (FF) return FF; FF = { ffmpeg: process.env.BYTGON_FFMPEG || 'ffmpeg', ffprobe: process.env.BYTGON_FFPROBE || 'ffprobe', ok: false }; const tryBin = (bin) => new Promise((r) => { execFile(bin, ['-version'], { timeout: 5000 }, (e) => r(!e)); }); if (!(await tryBin(FF.ffmpeg))) { try { const m = await import('ffmpeg-static'); const p = m.default || m; if (p && (await tryBin(p))) FF.ffmpeg = p; } catch {} } if (!(await tryBin(FF.ffprobe))) { try { const m = await import('ffprobe-static'); const p = (m.default && m.default.path) || m.path; if (p && (await tryBin(p))) FF.ffprobe = p; } catch {} } FF.ok = await tryBin(FF.ffmpeg); FF.probe_ok = await tryBin(FF.ffprobe); return FF; }
function run(bin, args, { timeout = 60000 } = {}) { return new Promise((resolve) => { execFile(bin, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || err && err.message || '').slice(-1500) })); }); }
export async function probe(file) { const ff = await ffmpegBin(); if (!ff.probe_ok) return null; const r = await run(ff.ffprobe, ['-v', 'error', '-show_entries', 'stream=width,height,duration,codec_type,codec_name:format=duration', '-of', 'json', file], { timeout: 20000 }); if (!r.ok) return null; try { const j = JSON.parse(r.out); const v = (j.streams || []).find((s) => s.codec_type === 'video') || (j.streams || [])[0] || {}; const dur = Number((j.format && j.format.duration) || v.duration || 0); return { w: Number(v.width) || 0, h: Number(v.height) || 0, duration: dur ? Math.round(dur) : 0, codec: v.codec_name || '', kind: v.codec_type || '' }; } catch { return null; } }

/* ───────────────────────── detección por bytes mágicos y dimensiones ───────────────────────── */
export function sniff(buf, name = '') {
  const b = buf; const ext = (path.extname(String(name || '')).slice(1) || '').toLowerCase(); const head = b.subarray(0, 16).toString('latin1');
  if (b.length > 8 && b[0] === 0x89 && head.slice(1, 4) === 'PNG') return { ext: 'png', mime: MIME.png, type: 'image' };
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: MIME.jpg, type: 'image' };
  if (head.startsWith('GIF8')) return { ext: 'gif', mime: MIME.gif, type: 'image' };
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return { ext: 'webp', mime: MIME.webp, type: 'image' };
  if (head.slice(4, 8) === 'ftyp') { const brand = head.slice(8, 12); if (/avif|avis/.test(brand)) return { ext: 'avif', mime: MIME.avif, type: 'image' }; if (/qt\s\s/.test(brand)) return { ext: 'mov', mime: MIME.mov, type: 'video' }; if (/M4A/.test(brand)) return { ext: 'm4a', mime: MIME.m4a, type: 'audio' }; return { ext: 'mp4', mime: MIME.mp4, type: 'video' }; }
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return { ext: 'webm', mime: MIME.webm, type: 'video' };
  if (head.startsWith('ID3') || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && ext === 'mp3')) return { ext: 'mp3', mime: MIME.mp3, type: 'audio' };
  if (head.startsWith('OggS')) return { ext: 'ogg', mime: MIME.ogg, type: 'audio' };
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE') return { ext: 'wav', mime: MIME.wav, type: 'audio' };
  if (head.startsWith('%PDF')) return { ext: 'pdf', mime: MIME.pdf, type: 'file' };
  if (head.startsWith('PK')) return { ext: 'zip', mime: MIME.zip, type: 'file' };
  const txt = b.subarray(0, 2048).toString('utf8'); if (/<svg[\s>]/i.test(txt) && !/\u0000/.test(txt)) return { ext: 'svg', mime: MIME.svg, type: 'image' };
  if (ext === 'csv') return { ext: 'csv', mime: MIME.csv, type: 'file' }; if (ext === 'json') return { ext: 'json', mime: MIME.json, type: 'file' }; if (ext === 'txt' || ext === 'md') return { ext: 'txt', mime: MIME.txt, type: 'file' };
  return null;
}
export function dimensions(buf, ext) {
  try {
    if (ext === 'png' && buf.length > 24) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (ext === 'gif' && buf.length > 10) return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (ext === 'webp' && buf.length > 30) { const chunk = buf.subarray(12, 16).toString('latin1'); if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff }; if (chunk === 'VP8L') { const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24]; return { w: 1 + (((b1 & 0x3f) << 8) | b0), h: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }; } if (chunk === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) }; }
    if (ext === 'jpg') { let i = 2; while (i + 9 < buf.length) { if (buf[i] !== 0xff) { i++; continue; } const marker = buf[i + 1]; if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; } const len = buf.readUInt16BE(i + 2); if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + len; } }
    if (ext === 'svg') { const s = buf.subarray(0, 4096).toString('utf8'); const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(s); const w = /<svg[^>]*\swidth\s*=\s*["']?([\d.]+)(px)?["'\s>]/i.exec(s), h = /<svg[^>]*\sheight\s*=\s*["']?([\d.]+)(px)?["'\s>]/i.exec(s); if (w && h) return { w: Math.round(Number(w[1])), h: Math.round(Number(h[1])) }; if (vb) return { w: Math.round(Number(vb[1])), h: Math.round(Number(vb[2])) }; }
  } catch {}
  return null;
}
/** orientación EXIF de un JPEG (1 normal · 3 180° · 6 90° horario · 8 90° antihorario) */
export function exifOrientation(buf) { try { if (buf[0] !== 0xff || buf[1] !== 0xd8) return 1; let i = 2; while (i + 4 < buf.length) { if (buf[i] !== 0xff) return 1; const marker = buf[i + 1]; const len = buf.readUInt16BE(i + 2); if (marker === 0xe1 && buf.subarray(i + 4, i + 10).toString('latin1') === 'Exif\0\0') { const t = i + 10; const le = buf.subarray(t, t + 2).toString('latin1') === 'II'; const r16 = (o) => le ? buf.readUInt16LE(o) : buf.readUInt16BE(o); const r32 = (o) => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o); const ifd = t + r32(t + 4); const n = r16(ifd); for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (r16(e) === 0x0112) return r16(e + 8) || 1; } return 1; } if (marker === 0xda) return 1; i += 2 + len; } } catch {} return 1; }
const sanitizeSvg = (s) => String(s).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '').replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/(xlink:)?href\s*=\s*("javascript:[^"]*"|'javascript:[^']*')/gi, '').replace(/<\?xml-stylesheet[^>]*>/gi, '');

/* ───────────────────────── índice ───────────────────────── */
const IDX = new Map();
export function index(id) { if (IDX.has(id)) return IDX.get(id); const r = readJson(indexFile(id), { items: [] }); const list = Array.isArray(r.items) ? r.items : []; IDX.set(id, list); return list; }
function save(id) { writeJson(indexFile(id), { v: 2, updated_at: nowIso(), items: index(id) }); }
export const byId = (id, mid) => index(id).find((m) => m.id === mid) || null;
export function list(id, { type = null, q = '', page = 1, per_page = 60, sort = 'recent' } = {}) { let rows = index(id).slice(); if (type) rows = rows.filter((m) => m.type === type); if (q) { const qq = U.normalize(q); rows = rows.filter((m) => U.normalize(m.name + ' ' + (m.alt || '') + ' ' + (m.caption || '')).includes(qq)); } rows.sort(sort === 'size' ? (a, b) => b.size - a.size : sort === 'name' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)); const pp = U.clamp(num(per_page, 60), 1, 500), pg = Math.max(1, num(page, 1)); return { total: rows.length, page: pg, pages: Math.max(1, Math.ceil(rows.length / pp)), rows: rows.slice((pg - 1) * pp, pg * pp) }; }
export function update(id, mid, patch = {}) { const m = byId(id, mid); if (!m) return null; for (const k of ['alt', 'caption', 'credit', 'name', 'title']) if (patch[k] !== undefined) m[k] = S(patch[k], k === 'caption' ? 600 : 300); if (patch.focal && ['top', 'center', 'bottom'].includes(patch.focal)) m.focal = patch.focal; m.updated_at = nowIso(); save(id); return m; }
export function remove(id, mid) { const list = index(id); const i = list.findIndex((m) => m.id === mid); if (i < 0) return false; const m = list[i]; for (const fn of filesOf(m)) { try { fs.unlinkSync(path.join(mediaDir(id), fn)); } catch {} } list.splice(i, 1); save(id); return true; }
function filesOf(m) { const out = [m.file]; for (const fmt of ['avif', 'webp']) for (const w of (m.variants && m.variants[fmt]) || []) out.push(`${m.id}-${w}.${fmt}`); for (const r of (m.crops || [])) out.push(`${m.id}-${r}.webp`); if (m.poster) out.push(m.poster); return out; }
export function storage(id) { let n = 0; try { for (const fn of fs.readdirSync(mediaDir(id))) { try { n += fs.statSync(path.join(mediaDir(id), fn)).size; } catch {} } } catch {} let og = 0; try { for (const fn of fs.readdirSync(ogDir(id))) { try { og += fs.statSync(path.join(ogDir(id), fn)).size; } catch {} } } catch {} return { media: n, og, items: index(id).length }; }

/* ───────────────────────── subida ───────────────────────── */
const QUEUE = new Map(); function queued(id, fn) { const prev = QUEUE.get(id) || Promise.resolve(); const next = prev.then(fn, fn); QUEUE.set(id, next.catch(() => {})); return next; }
/**
 * add(siteId, { buffer, name, mime, alt, caption, credit, source }) → item (con variantes generadas)
 */
export async function add(id, { buffer, name = '', alt = '', caption = '', credit = '', source = 'upload', skipVariants = false } = {}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw Object.assign(new Error('Archivo vacío.'), { status: 400 });
  const sn = sniff(buffer, name); if (!sn) throw Object.assign(new Error('Formato no admitido. Sube imágenes (JPG, PNG, WebP, AVIF, GIF, SVG), vídeo (MP4, WebM), audio (MP3, OGG, M4A, WAV) o PDF.'), { status: 415 });
  const limit = sn.type === 'image' ? LIMITS.image_bytes : sn.type === 'video' ? LIMITS.video_bytes : sn.type === 'audio' ? LIMITS.audio_bytes : LIMITS.file_bytes; if (buffer.length > limit) throw Object.assign(new Error('El archivo supera el tamaño máximo (' + Math.round(limit / 1048576) + ' MB).'), { status: 413 });
  if (index(id).length >= LIMITS.items) throw Object.assign(new Error('La biblioteca está llena.'), { status: 400 });
  const hash = crypto.createHash('sha1').update(buffer).digest('hex'); const dup = index(id).find((m) => m.hash === hash); if (dup) return { ...dup, duplicate: true };
  let buf = buffer; if (sn.ext === 'svg') buf = Buffer.from(sanitizeSvg(buffer.toString('utf8')), 'utf8');
  const mid = uid('m'); const file = mid + '.' + sn.ext; fs.mkdirSync(mediaDir(id), { recursive: true }); fs.writeFileSync(path.join(mediaDir(id), file), buf);
  const item = { id: mid, file, ext: sn.ext, mime: sn.mime, type: sn.type, name: S(path.basename(String(name || file)).replace(/\.[^.]+$/, ''), 120) || mid, size: buf.length, hash, alt: S(alt, 300), caption: S(caption, 600), credit: S(credit, 300), source: S(source, 40), created_at: nowIso(), w: 0, h: 0, variants: { avif: [], webp: [] }, crops: [], lqip: '', duration: 0 };
  if (sn.type === 'image') { const d = dimensions(buf, sn.ext); if (d) { item.w = d.w; item.h = d.h; } if (sn.ext === 'jpg') { const o = exifOrientation(buf); if (o === 6 || o === 8) { item.orientation = o; const w = item.w; item.w = item.h; item.h = w; } else if (o === 3) item.orientation = 3; } if (!item.w) { const p = await probe(path.join(mediaDir(id), file)); if (p) { item.w = p.w; item.h = p.h; } } }
  else if (sn.type === 'video' || sn.type === 'audio') { const p = await probe(path.join(mediaDir(id), file)); if (p) { item.w = p.w; item.h = p.h; item.duration = p.duration; } }
  index(id).push(item); save(id);
  if (!skipVariants) await queued(id, () => makeVariants(id, item)).catch(() => {});
  return byId(id, mid) || item;
}
export async function addFromUrl(id, url, extra = {}) {
  let u; try { u = new URL(String(url)); } catch { throw Object.assign(new Error('URL no válida.'), { status: 400 }); } if (!/^https?:$/.test(u.protocol)) throw Object.assign(new Error('Solo http(s).'), { status: 400 });
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[?::1)/.test(u.hostname) || /^172\.(1[6-9]|2\d|3[01])\./.test(u.hostname)) throw Object.assign(new Error('Dirección no permitida.'), { status: 400 });
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 25000);
  try { const r = await fetch(u.href, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (compatible; BytgonBlog/2.0; +https://bytgon.com)', accept: 'image/*,video/*,audio/*,application/pdf,*/*;q=0.5' } }); if (!r.ok) throw new Error('La descarga falló (HTTP ' + r.status + ').'); const len = Number(r.headers.get('content-length') || 0); if (len > LIMITS.video_bytes) throw new Error('Archivo demasiado grande.'); const ab = await r.arrayBuffer(); if (ab.byteLength > LIMITS.video_bytes) throw new Error('Archivo demasiado grande.'); const name = extra.name || decodeURIComponent(path.basename(u.pathname)) || 'archivo'; return await add(id, { buffer: Buffer.from(ab), name, ...extra, source: 'url' }); }
  finally { clearTimeout(t); }
}
const rotateFilter = (o) => o === 6 ? 'transpose=1,' : o === 8 ? 'transpose=2,' : o === 3 ? 'transpose=1,transpose=1,' : '';
/** genera (o completa) las variantes AVIF/WebP, recortes 4:3 y 1:1, LQIP y póster */
export async function makeVariants(id, item, { force = false } = {}) {
  const ff = await ffmpegBin(); if (!ff.ok) return item; const src = path.join(mediaDir(id), item.file); if (!fs.existsSync(src)) return item; const m = byId(id, item.id) || item;
  if (m.type === 'image' && m.ext !== 'svg' && m.ext !== 'gif') {
    const rot = rotateFilter(m.orientation); const widths = WIDTHS.filter((w) => w <= (m.w || 1600)); if (!widths.length) widths.push(Math.min(m.w || 480, 480)); if (m.w && m.w > 1600 && !widths.includes(1600)) widths.push(1600);
    const vf = (w, extra = '') => `${rot}scale='min(${w},iw)':-2:flags=lanczos${extra}`;
    for (const w of widths) {
      const webp = `${m.id}-${w}.webp`, avif = `${m.id}-${w}.avif`;
      if (force || !fs.existsSync(path.join(mediaDir(id), webp))) { const r = await run(ff.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', vf(w), '-frames:v', '1', '-c:v', 'libwebp', '-quality', '82', '-compression_level', '4', path.join(mediaDir(id), webp)], { timeout: 60000 }); if (r.ok && !m.variants.webp.includes(w)) m.variants.webp.push(w); }
      if (force || !fs.existsSync(path.join(mediaDir(id), avif))) { const r = await run(ff.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', vf(w, ',format=yuv420p'), '-frames:v', '1', '-c:v', 'libaom-av1', '-still-picture', '1', '-crf', '30', '-cpu-used', '7', '-row-mt', '1', path.join(mediaDir(id), avif)], { timeout: 90000 }); if (r.ok && !m.variants.avif.includes(w)) m.variants.avif.push(w); }
    }
    m.variants.webp.sort((a, b) => a - b); m.variants.avif.sort((a, b) => a - b);
    /* recortes para Article.image (Google recomienda 16:9, 4:3 y 1:1) */
    for (const [tag, ratio] of [['4x3', 4 / 3], ['1x1', 1], ['16x9', 16 / 9]]) { const out = `${m.id}-${tag}.webp`; if (force || !fs.existsSync(path.join(mediaDir(id), out))) { const W = Math.min(1200, m.w || 1200); const H = Math.round(W / ratio); const r = await run(ff.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', `${rot}scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}`, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80', path.join(mediaDir(id), out)], { timeout: 60000 }); if (r.ok && !m.crops.includes(tag)) m.crops.push(tag); } }
    if (force || !m.lqip) { const tmp = path.join(mediaDir(id), m.id + '-lqip.webp'); const r = await run(ff.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', `${rot}scale=24:-2`, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '35', tmp], { timeout: 20000 }); if (r.ok) { try { m.lqip = 'data:image/webp;base64,' + fs.readFileSync(tmp).toString('base64'); fs.unlinkSync(tmp); } catch {} } }
    if (m.orientation && (m.orientation === 6 || m.orientation === 8)) { /* las variantes ya están giradas */ }
  }
  if (m.type === 'video' && (force || !m.poster)) { const poster = `${m.id}-poster.webp`; const r = await run(ff.ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(1, Math.max(0, (m.duration || 2) / 4))), '-i', src, '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libwebp', '-quality', '80', path.join(mediaDir(id), poster)], { timeout: 60000 }); if (r.ok) m.poster = poster; }
  m.processed_at = nowIso(); save(id); return m;
}
export async function reprocessAll(id) { let n = 0; for (const m of index(id)) { await makeVariants(id, m, { force: false }); n++; } return n; }

/* ───────────────────────── servir y resolver URLs ───────────────────────── */
/** nombre de archivo público → ruta en disco (solo archivos del índice: sin recorridos ni fugas) */
export function fileFor(id, filename) { const fn = String(filename || '').replace(/[^A-Za-z0-9._-]/g, ''); if (!fn || fn !== filename) return null; const mid = fn.split(/[-.]/)[0]; const m = byId(id, mid); if (!m) return null; if (!filesOf(m).includes(fn)) return null; const p = path.join(mediaDir(id), fn); if (!fs.existsSync(p)) return null; const ext = path.extname(fn).slice(1).toLowerCase(); return { path: p, mime: MIME[ext] || m.mime || 'application/octet-stream', size: fs.statSync(p).size, item: m, immutable: true }; }
export function ogFileFor(id, filename) { const fn = String(filename || '').replace(/[^A-Za-z0-9._-]/g, ''); if (!fn || fn !== filename || !/^[a-f0-9]{16,40}\.(png|jpg)$/.test(fn)) return null; const p = path.join(ogDir(id), fn); if (!fs.existsSync(p)) return null; return { path: p, mime: fn.endsWith('.png') ? MIME.png : MIME.jpg, size: fs.statSync(p).size, immutable: true }; }
/** resolvedor para los bloques y el render: id → { src, srcset, avif, webp, w, h, alt, lqip, type, duration, poster, crops } */
export function resolver(site, { basePath = null } = {}) {
  const id = site.id; const base = (basePath != null ? basePath : (site.settings.base_path || '/blog')) + '/_m/'; const abs = (fn) => base + fn;
  return (mid, { origin = '' } = {}) => {
    const m = byId(id, mid); if (!m) return null; const o = origin ? origin.replace(/\/+$/, '') : '';
    if (m.type === 'video') return { type: 'video', src: o + abs(m.file), mime: m.mime, w: m.w, h: m.h, duration: m.duration, poster: m.poster ? { src: o + abs(m.poster), w: Math.min(1280, m.w || 1280), h: Math.round(Math.min(1280, m.w || 1280) / ((m.w || 16) / (m.h || 9))) } : null, alt: m.alt, size: m.size };
    if (m.type !== 'image') return { type: m.type, src: o + abs(m.file), mime: m.mime, size: m.size, alt: m.alt, duration: m.duration };
    const ws = m.variants && m.variants.webp && m.variants.webp.length ? m.variants.webp : []; const as = m.variants && m.variants.avif ? m.variants.avif : [];
    const main = ws.filter((w) => w <= 1200).pop() || ws[0]; const src = main ? o + abs(`${m.id}-${main}.webp`) : o + abs(m.file);
    const ratio = m.w && m.h ? m.w / m.h : 16 / 9; const mw = main || m.w || 1200; const mh = Math.round(mw / ratio);
    const set = (fmt, list) => list.map((w) => `${o}${abs(`${m.id}-${w}.${fmt}`)} ${w}w`).join(', ');
    return { type: 'image', src, srcset: ws.length ? set('webp', ws) : '', webp: ws.length ? set('webp', ws) : '', avif: as.length ? set('avif', as) : '', w: mw, h: mh, ow: m.w, oh: m.h, alt: m.alt, lqip: m.lqip || '', size: m.size, mime: m.mime, caption: m.caption, credit: m.credit, original: o + abs(m.file), crops: Object.fromEntries((m.crops || []).map((c) => [c, o + abs(`${m.id}-${c}.webp`)])), largest: ws.length ? o + abs(`${m.id}-${ws[ws.length - 1]}.webp`) : o + abs(m.file), bytes_1200: sizeOf(id, main ? `${m.id}-${main}.webp` : m.file) };
  };
}
function sizeOf(id, fn) { try { return fs.statSync(path.join(mediaDir(id), fn)).size; } catch { return 0; } }

/* ───────────────────────── imagen social automática (1200×630) ───────────────────────── */
const FONT_DIRS = ['/usr/share/fonts/truetype/dejavu', '/usr/share/fonts/dejavu', '/usr/share/fonts/TTF', '/usr/share/fonts'];
function findFont(bold = true) { const names = bold ? ['DejaVuSans-Bold.ttf', 'LiberationSans-Bold.ttf', 'NotoSans-Bold.ttf', 'FreeSansBold.ttf'] : ['DejaVuSans.ttf', 'LiberationSans-Regular.ttf', 'NotoSans-Regular.ttf', 'FreeSans.ttf']; for (const d of FONT_DIRS) for (const n of names) { const p = path.join(d, n); if (fs.existsSync(p)) return p; } return ''; }
const dtEsc = (s) => String(s).replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, '’').replace(/%/g, '%%').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/,/g, '\\,').replace(/;/g, '\\;');
function wrap(text, maxPx, fontPx, maxLines) { const words = String(text).split(/\s+/).filter(Boolean); const lines = []; let cur = ''; for (const w of words) { const cand = cur ? cur + ' ' + w : w; if (pixelWidth(cand, fontPx) * 0.98 > maxPx && cur) { lines.push(cur); cur = w; } else cur = cand; } if (cur) lines.push(cur); if (lines.length > maxLines) { const keep = lines.slice(0, maxLines); keep[maxLines - 1] = keep[maxLines - 1].replace(/\s+\S*$/, '') + '…'; return keep; } return lines; }
/**
 * socialImage(siteId, { title, site_name, brand, ink, cover (ruta absoluta de una imagen o null), kicker, version }) → { file, path } (PNG 1200×630, cacheada por hash)
 */
export async function socialImage(id, { title = '', site_name = '', brand = '#1247d9', ink = '', cover = null, kicker = '', lang = 'es', version = 3 } = {}) {
  const key = crypto.createHash('sha1').update(JSON.stringify([title, site_name, brand, ink, cover ? path.basename(cover) : '', kicker, lang, version])).digest('hex').slice(0, 24); const file = key + '.png'; const out = path.join(ogDir(id), file);
  if (fs.existsSync(out)) return { file, path: out, cached: true };
  const ff = await ffmpegBin(); if (!ff.ok) return null; fs.mkdirSync(ogDir(id), { recursive: true });
  const font = findFont(true), fontR = findFont(false) || font; const fg = ink || inkFor(brand); const bg2 = mix(brand, fg === '#ffffff' ? '#000000' : '#ffffff', 0.35);
  const titleLines = wrap(title, 1040, 64, 3); const fs1 = titleLines.length === 1 ? 72 : titleLines.length === 2 ? 64 : 56; const lineH = Math.round(fs1 * 1.22); const totalH = titleLines.length * lineH; const y0 = Math.round(315 - totalH / 2 + (kicker ? 20 : 0));
  const filters = [];
  if (cover && fs.existsSync(cover)) filters.push(`[1:v]scale=1200:630:force_original_aspect_ratio=increase,crop=1200:630,boxblur=6:2,eq=brightness=-0.25:saturation=0.9[bg];[0:v][bg]overlay=0:0:format=auto,drawbox=x=0:y=0:w=1200:h=630:color=${brand.replace('#', '0x')}@0.62:t=fill[b1]`);
  else filters.push(`[0:v]drawbox=x=0:y=0:w=1200:h=630:color=${brand.replace('#', '0x')}@1:t=fill,drawbox=x=820:y=-120:w=700:h=700:color=${bg2.replace('#', '0x')}@0.35:t=fill[b1]`);
  let chain = '[b1]'; let k = 1;
  if (font) {
    if (kicker) { filters.push(`${chain}drawtext=fontfile='${font}':text='${dtEsc(kicker.toUpperCase())}':fontcolor=${fg}@0.85:fontsize=26:x=80:y=${y0 - 56}[b${k + 1}]`); chain = `[b${k + 1}]`; k++; }
    titleLines.forEach((ln, i) => { filters.push(`${chain}drawtext=fontfile='${font}':text='${dtEsc(ln)}':fontcolor=${fg}:fontsize=${fs1}:x=80:y=${y0 + i * lineH}[b${k + 1}]`); chain = `[b${k + 1}]`; k++; });
    if (site_name) { filters.push(`${chain}drawbox=x=80:y=548:w=14:h=14:color=${fg}@0.9:t=fill,drawtext=fontfile='${fontR}':text='${dtEsc(site_name)}':fontcolor=${fg}@0.92:fontsize=28:x=108:y=540[b${k + 1}]`); chain = `[b${k + 1}]`; k++; }
  }
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1200x630:d=1']; if (cover && fs.existsSync(cover)) args.push('-i', cover); args.push('-filter_complex', filters.join(';'), '-map', chain, '-frames:v', '1', '-pix_fmt', 'rgb24', out);
  const r = await run(ff.ffmpeg, args, { timeout: 40000 }); if (!r.ok || !fs.existsSync(out)) { if (cover) return socialImage(id, { title, site_name, brand, ink, cover: null, kicker, lang, version }); return null; }
  return { file, path: out, cached: false };
}
/** ruta en disco de la mejor imagen de un medio (para la imagen social) */
export function largestFile(id, mid) { const m = byId(id, mid); if (!m || m.type !== 'image') return null; const ws = (m.variants && m.variants.webp) || []; const fn = ws.length ? `${m.id}-${ws[ws.length - 1]}.webp` : m.file; const p = path.join(mediaDir(id), fn); return fs.existsSync(p) ? p : null; }
export function _resetForTests() { IDX.clear(); FF = null; }
export default { WIDTHS, LIMITS, MIME, ffmpegBin, probe, sniff, dimensions, exifOrientation, index, byId, list, update, remove, storage, add, addFromUrl, makeVariants, reprocessAll, fileFor, ogFileFor, resolver, socialImage, largestFile, mediaDir, _resetForTests };
