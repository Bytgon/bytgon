// api/image-studio.js — BYTGON IMAGE STUDIO 2 · backend (v197)
// ============================================================================
// El editor de imagen co-pilotado de Bytgon. Modelo de documento ims-2 compartido con el
// editor y el agente (assets/image-studio/model.js): las MISMAS operaciones las ejecutan la interfaz, la API y el agente.
//
// Persistencia (árbol local del VPS; GitHub solo en Vercel):
//   images/projects/<id>.json         documento ims-2 (los ims-1 antiguos se migran al leerlos)
//   images/revisions/<id>/<rev>.json  últimas 40 revisiones (para «versiones» y fusión a tres bandas)
//   images/thumbs/<id>.png            miniatura del proyecto (la envía el editor al guardar)
//   images/trash/<id>.json            papelera de proyectos (restaurable)
//   images/uploads/<aaaa-mm>/…        subidas del usuario (imágenes, SVG, fuentes)
//   images/raster/<proyecto>/<capa>.png  píxeles de las capas raster
//   images/.thumbs/<hash>.webp        miniaturas de galería generadas con ffmpeg (caché)
//   images/settings.json · images/brands.json · images/templates/*.json
//
// POST /api/image-studio {action,…} (JSON, Bearer Firebase o Pase de Casa) — acciones (ver ACTIONS más abajo).
// POST /api/image-studio/upload (binario; X-File-Name, X-Kind, X-Project, X-Layer)
// GET  /api/image-studio/thumb?path=assets/…&w=320  ·  GET /api/image-studio/project-thumb?id=…  (públicas, como /api/asset)
// Seguridad: rutas acotadas a prefijos permitidos, cuerpo JSON limitado (48 MB), subidas limitadas (IMS_MAX_UPLOAD_MB),
// nada que cueste dinero sin acción explícita del usuario (el coste se devuelve siempre y se anota en el libro de uso).
// ============================================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import zlib from 'node:zlib';
import { join as pjoin, dirname as pdir, resolve as presolve, extname } from 'node:path';
import { spawn } from 'node:child_process';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { IMAGE_PROVIDERS_REG as REG, resolveImageCandidates, listImageModels, providerModels, cachedImageModels, imagePriceMax, generateImage as genOne, generateWithFallback, describePlan, publicCandidates, resolveKey as keyForProvider, routerBaseUrl, ROUTER_SOURCE_HEADER, normId } from '../lib/image-gen.js';
import * as M from '../assets/image-studio/model.js';
import { templateList, buildTemplate } from '../lib/image-templates.js';

export const IMS_VERSION = '197';
const ROOT = process.env.BYTGON_PROJECT_ROOT || process.env.BYTGON_LOCAL_ROOT || process.cwd();
const abs = (p) => { const a = presolve(ROOT, String(p).replace(/^\/+/, '')); if (!a.startsWith(presolve(ROOT))) throw new Error('ruta fuera del proyecto'); return a; };
const PROJECTS_DIR = 'images/projects', REV_DIR = 'images/revisions', THUMB_DIR = 'images/thumbs', TRASH_DIR = 'images/trash', UPLOAD_DIR = 'images/uploads', RASTER_DIR = 'images/raster', GTHUMB_DIR = 'images/.thumbs', TPL_DIR = 'images/templates';
const GALLERY_DIRS = ['assets/generated', 'assets/img', 'images/uploads', 'memory/avatars'];
const WRITE_PREFIXES = ['assets/generated/', 'assets/img/', 'images/uploads/', 'images/raster/'];
const READ_PREFIXES = ['assets/', 'images/', 'memory/avatars/', 'memory/avatar/', 'dragon/', 'skills/', 'music/'];
const IMG_EXT = /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i, VID_EXT = /\.(mp4|webm|mov)$/i, FONT_EXT = /\.(ttf|otf|woff2?)$/i;
const MAX_JSON = 48 * 1024 * 1024, MAX_UPLOAD = (Number(process.env.IMS_MAX_UPLOAD_MB) || 200) * 1024 * 1024, MAX_REVS = 40;
const FFMPEG = process.env.FFMPEG_BIN || 'ffmpeg';

/* ─── utilidades ─── */
const safeId = (s) => String(s || '').toLowerCase().trim().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
const newId = (p = 'img') => `${p}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const clamp = (n, a, b) => { n = Number(n); if (!Number.isFinite(n)) n = a; return Math.min(b, Math.max(a, n)); };
const nowIso = () => new Date().toISOString();
const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
const extOfMime = (m) => (m || '').includes('jpeg') ? 'jpg' : (m || '').includes('webp') ? 'webp' : (m || '').includes('gif') ? 'gif' : (m || '').includes('svg') ? 'svg' : (m || '').includes('avif') ? 'avif' : 'png';
const mimeOf = (p) => { const e = extname(String(p)).toLowerCase(); return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif', '.bmp': 'image/bmp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json' })[e] || 'application/octet-stream'; };
const safeName = (n) => String(n || 'archivo').normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'archivo';
function safeRepoPath(p, prefixes = READ_PREFIXES) { p = String(p || '').replace(/^\/+/, '').replace(/\\/g, '/').trim(); if (!p || p.includes('..') || p.includes('\0')) throw new Error('ruta no válida'); if (!prefixes.some((x) => p.startsWith(x))) throw new Error('ruta no permitida: debe empezar por ' + prefixes.join(', ')); return p; }
async function readJson(path, def = null) { try { return JSON.parse(await fsp.readFile(abs(path), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return def; throw e; } }
async function writeJson(path, data) { const a = abs(path); await fsp.mkdir(pdir(a), { recursive: true }); const tmp = a + '.tmp' + process.pid; await fsp.writeFile(tmp, JSON.stringify(data, null, 1)); await fsp.rename(tmp, a); }
async function writeBuf(path, buf) { const a = abs(path); await fsp.mkdir(pdir(a), { recursive: true }); await fsp.writeFile(a, buf); }
async function listDir(dir) { try { const ents = await fsp.readdir(abs(dir), { withFileTypes: true }); const out = []; for (const d of ents) { if (d.isFile()) out.push(d.name); else if (d.isSymbolicLink()) { try { if ((await fsp.stat(abs(dir + '/' + d.name))).isFile()) out.push(d.name); } catch {} } } return out; } catch { return []; } }
async function listSubdirs(dir) { try { const ents = await fsp.readdir(abs(dir), { withFileTypes: true }); const out = []; for (const d of ents) { if (d.isDirectory()) out.push(d.name); else if (d.isSymbolicLink()) { try { if ((await fsp.stat(abs(dir + '/' + d.name))).isDirectory()) out.push(d.name); } catch {} } } return out; } catch { return []; } }
function run(cmd, args, { timeout = 60_000 } = {}) { return new Promise((res, rej) => { const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); let err = ''; p.stderr.on('data', (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); }); const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, timeout); p.on('error', (e) => { clearTimeout(t); rej(e); }); p.on('close', (c) => { clearTimeout(t); c === 0 ? res(true) : rej(new Error(`${cmd} salió con ${c}: ${err.slice(-400)}`)); }); }); }
/** Dimensiones de PNG/JPEG/GIF/WebP/BMP/SVG leyendo solo la cabecera */
export function imageDims(buf, mime = '') {
  try {
    if (buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) { let i = 2; while (i < buf.length) { if (buf[i] !== 0xff) { i++; continue; } const m = buf[i + 1]; if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; } const len = buf.readUInt16BE(i + 2); if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) }; i += 2 + len; } }
    if (buf.slice(0, 6).toString('ascii').startsWith('GIF8')) return { w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
    if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') { const ch = buf.slice(12, 16).toString('ascii'); if (ch === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff }; if (ch === 'VP8L') { const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24]; return { w: 1 + (((b1 & 0x3f) << 8) | b0), h: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) }; } if (ch === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) }; }
    if (buf[0] === 0x42 && buf[1] === 0x4d) return { w: buf.readInt32LE(18), h: Math.abs(buf.readInt32LE(22)) };
    if (/svg/.test(mime) || /^\s*<(\?xml|svg)/.test(buf.slice(0, 200).toString('utf8'))) { const s = buf.slice(0, 4000).toString('utf8'); const vb = s.match(/viewBox\s*=\s*"([^"]+)"/); const w = s.match(/\swidth\s*=\s*"([\d.]+)/), h = s.match(/\sheight\s*=\s*"([\d.]+)/); if (w && h) return { w: Math.round(+w[1]), h: Math.round(+h[1]) }; if (vb) { const v = vb[1].trim().split(/[\s,]+/).map(Number); return { w: Math.round(v[2]), h: Math.round(v[3]) }; } }
  } catch {}
  return null;
}
/* ─── libro de uso (coste) ─── */
async function recordCost({ provider, model, cost, purpose, email, ms, meta, ok = true, err }) { try { const L = await import('../lib/usage-ledger.js'); return L.record({ kind: 'image', provider: provider || 'image-studio', model: model || '', cost: Number(cost) || 0, exact: Number.isFinite(Number(cost)), purpose: purpose || 'image-studio', user: email || '', ms: ms || 0, ok, err, meta: meta || null, src: 'image-studio' }); } catch { return null; } }
async function ledgerSummary() { try { const L = await import('../lib/usage-ledger.js'); const evs = L.read({ days: 90, limit: 20000 }).filter((e) => e.src === 'image-studio' || /image-studio/.test(e.purpose || '')); const day = Date.now() - 86400e3, month = Date.now() - 30 * 86400e3; const sum = (arr) => Math.round(arr.reduce((s, e) => s + (e.cost || 0), 0) * 1e4) / 1e4; return { today: sum(evs.filter((e) => e.ts >= day)), month: sum(evs.filter((e) => e.ts >= month)), total: sum(evs), count: evs.length, recent: evs.slice(-20).reverse().map((e) => ({ ts: e.ts, provider: e.provider, model: e.model, cost: e.cost, purpose: e.purpose, ok: e.ok })) }; } catch { return { today: 0, month: 0, total: 0, count: 0, recent: [] }; } }

/* ─── geometría y vectorización en servidor (perezosas) ─── */
let _geom = null, _vt = null;
async function geometry() { if (_geom) return _geom; try { const { nodeGeometry } = await import('../assets/image-studio/geometry.js'); _geom = await nodeGeometry(abs('lib/vendor/paper/paper-core.js')); } catch (e) { console.warn('[image-studio] Paper.js no disponible:', e.message); _geom = null; } return _geom; }
async function vtracer() { if (_vt) return _vt; try { const { createRequire } = await import('node:module'); const req = createRequire(import.meta.url); const { initVtracer } = req(abs('assets/vendor/vtracer/vtracer-browser.js')); _vt = await initVtracer(await fsp.readFile(abs('assets/vendor/vtracer/vtracer_wasm_bg.wasm'))); } catch (e) { console.warn('[image-studio] vtracer no disponible:', e.message); _vt = null; } return _vt; }
export const VECTOR_PRESETS = {
  photo_hi: { name: 'Foto · alta fidelidad', o: { preset: 'photo', maxColors: 32, mode: 'spline', filterSpeckle: 2, colorPrecision: 8, layerDifference: 8, cornerThreshold: 60, lengthThreshold: 4, spliceThreshold: 45, hierarchical: 'stacked' } },
  photo_lo: { name: 'Foto · baja fidelidad', o: { preset: 'photo', maxColors: 12, mode: 'spline', filterSpeckle: 6, colorPrecision: 6, layerDifference: 24, cornerThreshold: 60, hierarchical: 'stacked' } },
  colors_3: { name: '3 colores', o: { preset: 'poster', maxColors: 3, mode: 'spline', filterSpeckle: 8, hierarchical: 'stacked' } }, colors_6: { name: '6 colores', o: { preset: 'poster', maxColors: 6, mode: 'spline', filterSpeckle: 6, hierarchical: 'stacked' } }, colors_16: { name: '16 colores', o: { preset: 'poster', maxColors: 16, mode: 'spline', filterSpeckle: 4, hierarchical: 'stacked' } },
  grays: { name: 'Tonos de gris', o: { preset: 'poster', maxColors: 6, mode: 'spline', filterSpeckle: 4, grayscale: true, hierarchical: 'stacked' } },
  logo_bw: { name: 'Logo blanco y negro', o: { preset: 'bw', clustering: 'bw', binaryThreshold: 128, mode: 'spline', filterSpeckle: 4, cornerThreshold: 60 } },
  sketch: { name: 'Boceto (adaptativo)', o: { clustering: 'bw', adaptive: true, adaptiveT: 15, mode: 'spline', filterSpeckle: 2 } },
  silhouette: { name: 'Siluetas', o: { clustering: 'bw', binaryThreshold: 100, mode: 'polygon', filterSpeckle: 16, cornerThreshold: 90 } },
  technical: { name: 'Dibujo técnico (polígonos)', o: { preset: 'poster', maxColors: 4, mode: 'polygon', filterSpeckle: 2, cornerThreshold: 30, lengthThreshold: 2 } },
};
function vtOptions(o = {}) { const base = o.preset_id && VECTOR_PRESETS[o.preset_id] ? { ...VECTOR_PRESETS[o.preset_id].o } : {}; const out = { ...base, ...o }; delete out.preset_id; const allow = ['preset', 'clustering', 'hierarchical', 'mode', 'filterSpeckle', 'colorPrecision', 'layerDifference', 'cornerThreshold', 'lengthThreshold', 'maxIterations', 'spliceThreshold', 'simplify', 'pathPrecision', 'palette', 'maxColors', 'optimize', 'binaryThreshold', 'adaptive', 'adaptiveWindow', 'adaptiveT', 'watershedDetail']; const clean = {}; for (const k of allow) if (out[k] !== undefined && out[k] !== null && out[k] !== '') clean[k] = out[k]; return { opts: clean, grayscale: !!out.grayscale, ignoreWhite: !!out.ignoreWhite }; }
/** Vectoriza bytes de imagen (PNG/JPEG/WebP/GIF/BMP) → { svg, paths, colors, ms } */
export async function vectorizeBuffer(buf, options = {}) {
  const vt = await vtracer(); if (!vt) throw new Error('vectorización no disponible en el servidor (vtracer)'); const { opts, grayscale, ignoreWhite } = vtOptions(options); const t0 = Date.now();
  let svg = vt.vectorize_bytes(new Uint8Array(buf), opts); const dims = imageDims(buf) || { w: 0, h: 0 };
  if (grayscale) svg = svg.replace(/fill="#([0-9a-f]{6})"/gi, (m, hex) => { const r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16); const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b).toString(16).padStart(2, '0'); return `fill="#${y}${y}${y}"`; });
  if (ignoreWhite) svg = svg.replace(/<path[^>]*fill="#f[c-f]f[c-f]f[c-f]"[^>]*\/>/gi, '').replace(/<path[^>]*fill="#ffffff"[^>]*\/>/gi, '');
  const L = { x: 0, y: 0, w: dims.w || 1, h: dims.h || 1 }; const { paths, colors } = M.svgToVectorPaths(svg, L);
  return { svg, paths, colors, width: dims.w, height: dims.h, ms: Date.now() - t0 };
}

/* ─── imágenes: resolver, guardar, miniaturas ─── */
async function resolveImage(image) {
  if (!image) throw new Error('image requerida'); const s = String(image);
  if (s.startsWith('data:')) { const mime = s.slice(5, s.indexOf(';')) || 'image/png'; return { buf: Buffer.from(s.split(',', 2)[1] || '', 'base64'), mime }; }
  if (/^https?:\/\//i.test(s)) { const r = await fetch(s, { headers: { 'User-Agent': 'bytgon-image-studio' }, signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`No pude descargar la imagen (${r.status})`); return { buf: Buffer.from(await r.arrayBuffer()), mime: (r.headers.get('content-type') || 'image/png').split(';')[0] }; }
  if (/^[A-Za-z0-9+/=]{200,}$/.test(s.replace(/\s+/g, ''))) return { buf: Buffer.from(s, 'base64'), mime: 'image/png' };
  const path = safeRepoPath(s.replace(/^\/api\/asset\?path=/, '').replace(/^\/api\/image-studio\/thumb\?path=/, '').split('&')[0]); return { buf: await fsp.readFile(abs(decodeURIComponent(path))), mime: mimeOf(path) };
}
const toDataUrl = (buf, mime = 'image/png') => `data:${mime};base64,${buf.toString('base64')}`;
const urlFor = (path) => '/' + String(path).split('/').map(encodeURIComponent).join('/');
const thumbFor = (path, w = 320) => `/api/image-studio/thumb?path=${encodeURIComponent(path)}&w=${w}`;
async function saveToGallery({ buf, mime }, save_to, sub = 'assets/generated') {
  const ext = extOfMime(mime || 'image/png'); const path = save_to ? safeRepoPath(save_to, WRITE_PREFIXES) : `${sub}/studio_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.${ext}`; await writeBuf(path, buf); const d = imageDims(buf, mime); return { path, url: urlFor(path), thumb: thumbFor(path), bytes: buf.length, ...(d || {}) };
}
async function ensureThumb(path, w = 320) {
  path = safeRepoPath(path); const a = abs(path); const st = await fsp.stat(a); const key = sha1(path + ':' + st.mtimeMs + ':' + w); const out = `${GTHUMB_DIR}/${key}.webp`; const oa = abs(out);
  if (fs.existsSync(oa)) return { path: out, mime: 'image/webp' };
  if (/\.svg$/i.test(path) || st.size < 60_000 && !VID_EXT.test(path)) return { path, mime: mimeOf(path) };
  await fsp.mkdir(pdir(oa), { recursive: true });
  try { const args = VID_EXT.test(path) ? ['-loglevel', 'error', '-y', '-ss', '0.5', '-i', a, '-frames:v', '1', '-vf', `scale=${w}:-2`, '-quality', '78', oa] : ['-loglevel', 'error', '-y', '-i', a, '-vf', `scale='min(${w},iw)':-2`, '-quality', '78', oa]; await run(FFMPEG, args, { timeout: 30000 }); return { path: out, mime: 'image/webp' }; } catch (e) { return { path, mime: mimeOf(path) }; }
}
async function galleryList({ dirs, limit, q, offset } = {}) {
  const baseDirs = Array.isArray(dirs) && dirs.length ? dirs.map((d) => safeRepoPath(d)) : GALLERY_DIRS; const useDirs = []; for (const d of baseDirs) { useDirs.push(d); if (d === 'images/uploads') for (const sd of await listSubdirs(d)) if (sd !== 'fonts') useDirs.push(d + '/' + sd); } const out = [];
  for (const dir of useDirs) { for (const name of await listDir(dir)) { if (!IMG_EXT.test(name) && !VID_EXT.test(name)) continue; if (q && !name.toLowerCase().includes(String(q).toLowerCase())) continue; let size = 0, mtime = 0; try { const st = await fsp.stat(abs(`${dir}/${name}`)); size = st.size; mtime = st.mtimeMs; } catch {} out.push({ path: `${dir}/${name}`, name, dir, size, mtime, kind: VID_EXT.test(name) ? 'video' : 'image', url: urlFor(`${dir}/${name}`), thumb: thumbFor(`${dir}/${name}`) }); } }
  out.sort((a, b) => b.mtime - a.mtime); const off = clamp(offset || 0, 0, 1e6); return { total: out.length, items: out.slice(off, off + clamp(limit || 120, 1, 1000)) };
}

/* ─── proveedores (como v171: resolutor único de lib/image-gen.js) ─── */
function keyFor(userKeys, aliases, envs) { for (const a of aliases) { const v = userKeys?.[a]; if (v) return String(v).split(/[\n,;]+/)[0].trim(); } for (const e of envs) { if (process.env[e]) return String(process.env[e]).split(/[\n,;]+/)[0].trim(); } return null; }
export const IMAGE_PROVIDERS = [
  { id: 'bytgon_router', name: 'Bytgon API Router', caps: ['generate', 'edit'], dynamic: true, recommended: true, models: REG.bytgon_router.models.slice(), aliases: REG.bytgon_router.aliases.slice(), envs: ['BYTGON_ROUTER_API_KEY'], key_url: 'https://api.bytgon.com/panel#keys', note: 'Principal (api.bytgon.com): una key, todos los modelos de imagen. Los modelos se cargan solos.' },
  { id: 'openai', name: 'OpenAI Images', caps: ['generate', 'edit', 'inpaint'], models: ['gpt-image-1', 'dall-e-3'], aliases: ['openai', 'openai_api_key', 'OPENAI_API_KEY'], envs: ['OPENAI_API_KEY'], key_url: 'https://platform.openai.com/api-keys', note: 'gpt-image-1: calidad + edición con máscara (inpainting).' },
  { id: 'gemini', name: 'Google Gemini', caps: ['generate', 'edit'], models: ['gemini-2.5-flash-image'], aliases: ['gemini', 'google_api_key', 'GOOGLE_API_KEY', 'gemini_api_key', 'GEMINI_API_KEY'], envs: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], key_url: 'https://aistudio.google.com/apikey', note: 'Edición conversacional excelente.' },
  { id: 'replicate', name: 'Replicate', caps: ['generate', 'edit', 'remove_bg', 'upscale'], models: ['black-forest-labs/flux-schnell', 'black-forest-labs/flux-1.1-pro', 'black-forest-labs/flux-kontext-pro', 'recraft-ai/recraft-v3', 'ideogram-ai/ideogram-v3-turbo', '851-labs/background-remover', 'nightmareai/real-esrgan'], aliases: ['replicate', 'REPLICATE_API_TOKEN', 'replicate_api_token'], envs: ['REPLICATE_API_TOKEN'], key_url: 'https://replicate.com/account/api-tokens', note: 'FLUX, Recraft (logos), Ideogram (texto), quitar fondo, upscale.' },
  { id: 'fal', name: 'fal.ai', caps: ['generate', 'edit', 'remove_bg', 'upscale'], models: ['fal-ai/flux/schnell', 'fal-ai/flux-pro/v1.1', 'fal-ai/flux-pro/kontext', 'fal-ai/birefnet', 'fal-ai/esrgan'], aliases: ['fal', 'FAL_KEY', 'fal_key'], envs: ['FAL_KEY'], key_url: 'https://fal.ai/dashboard/keys', note: 'Rápido y barato; birefnet quita fondos de lujo.' },
  { id: 'stability', name: 'Stability AI', caps: ['generate', 'remove_bg', 'upscale'], models: ['core', 'sd3.5-large', 'ultra'], aliases: ['stability', 'STABILITY_API_KEY', 'stability_api_key'], envs: ['STABILITY_API_KEY'], key_url: 'https://platform.stability.ai/account/keys', note: 'SD3.5/Ultra + quitar fondo + upscale nativos.' },
  { id: 'together', name: 'Together AI', caps: ['generate'], models: ['black-forest-labs/FLUX.1-schnell-Free', 'black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1.1-pro'], aliases: ['together', 'TOGETHER_API_KEY', 'together_api_key'], envs: ['TOGETHER_API_KEY'], key_url: 'https://api.together.ai/settings/api-keys', note: 'FLUX schnell con capa gratuita.' },
  { id: 'huggingface', name: 'Hugging Face', caps: ['generate'], models: ['black-forest-labs/FLUX.1-schnell', 'black-forest-labs/FLUX.1-dev', 'stabilityai/stable-diffusion-xl-base-1.0'], aliases: ['hf', 'huggingface', 'HF_TOKEN', 'HUGGINGFACE_API_KEY'], envs: ['HF_TOKEN', 'HUGGINGFACE_API_KEY'], key_url: 'https://huggingface.co/settings/tokens', note: 'Inference API con miles de modelos.' },
  { id: 'recraft', name: 'Recraft', caps: ['generate', 'vector'], models: ['recraftv3', 'recraftv3_svg'], aliases: ['recraft', 'RECRAFT_API_KEY', 'recraft_api_key'], envs: ['RECRAFT_API_KEY'], key_url: 'https://www.recraft.ai/profile/api', note: 'El mejor para logos y vectores (SVG real).' },
  { id: 'bfl', name: 'Black Forest Labs', caps: ['generate', 'edit'], models: ['flux-pro-1.1', 'flux-kontext-pro'], aliases: ['bfl', 'BFL_API_KEY', 'bfl_api_key'], envs: ['BFL_API_KEY'], key_url: 'https://api.bfl.ai', note: 'FLUX oficial; kontext edita con instrucciones.' },
  { id: 'cloudflare', name: 'Cloudflare Workers AI', caps: ['generate'], models: ['@cf/black-forest-labs/flux-1-schnell'], aliases: ['cloudflare', 'CF_API_TOKEN', 'CLOUDFLARE_API_TOKEN'], envs: ['CLOUDFLARE_API_TOKEN', 'CF_API_TOKEN'], key_url: 'https://dash.cloudflare.com/profile/api-tokens', note: 'Necesita también CF_ACCOUNT_ID.' },
  { id: 'clipdrop', name: 'Clipdrop (Stability)', caps: ['remove_bg', 'upscale'], models: ['remove-background', 'image-upscaling'], aliases: ['clipdrop', 'CLIPDROP_API_KEY', 'clipdrop_api_key'], envs: ['CLIPDROP_API_KEY'], key_url: 'https://clipdrop.co/apis', note: 'Quitar fondo y upscale muy fiables.' },
  { id: 'removebg', name: 'remove.bg', caps: ['remove_bg'], models: ['removebg'], aliases: ['removebg', 'REMOVEBG_API_KEY', 'remove_bg', 'removebg_api_key'], envs: ['REMOVEBG_API_KEY', 'REMOVE_BG_API_KEY'], key_url: 'https://www.remove.bg/api', note: 'El clásico para recortar fondos.' },
  { id: 'pollinations', name: 'Pollinations', free: true, caps: ['generate'], models: ['flux', 'turbo', 'gptimage'], key_url: null, note: 'Gratis, sin key. Último recurso (o si lo eliges a propósito): borradores.' },
];
const providerKey = (p, userKeys) => p.free ? 'free' : keyFor(userKeys || {}, p.aliases || [], p.envs || []);
export function providersStatus(userKeys) { return IMAGE_PROVIDERS.map((p) => ({ id: p.id, name: p.name, caps: p.caps, models: p.dynamic ? providerModels(p.id) : p.models, free: !!p.free, recommended: !!p.recommended, dynamic: !!p.dynamic, key_url: p.key_url, note: p.note, ready: !!providerKey(p, userKeys), key_source: p.free ? 'free' : (keyFor(userKeys || {}, p.aliases || [], []) ? 'panel' : (keyFor({}, [], p.envs || []) ? 'env' : null)) })); }
export async function warmImageModels(userKeys) { const k = keyForProvider('bytgon_router', userKeys || {}, process.env); try { return await listImageModels('bytgon_router', { key: k ? k.key : null, env: process.env }); } catch { return null; } }
async function readRoutingSafe(given) { if (given && typeof given === 'object') return given; try { const m = await import('./admin-providers.js'); return await m.readRoutingFromRepo({ maxAgeMs: 1500 }); } catch { return null; } }
export async function imagePlan({ provider, model, strict, user_keys, routing, general_provider } = {}) {
  const r = await readRoutingSafe(routing); const plan = await resolveImageCandidates({ purpose: 'studio', routing: r, userKeys: user_keys || {}, env: process.env, generalProvider: general_provider || null, studioChoice: provider ? { provider, model: model || null, strict: !!strict } : null, requested: { model: model || null } });
  const first = plan.candidates.find((c) => c.ready) || plan.candidates[0] || null;
  const priceOf = (c) => { if (!c) return null; try { const list = cachedImageModels(c.provider) || []; const m = list.find((x) => x.id === c.model) || c.catalogModel || null; const v = m ? imagePriceMax(m) : null; return Number.isFinite(v) ? v : null; } catch { return null; } };
  return { plan, text: describePlan(plan), will_use: first ? { provider: first.provider, model: first.model, reason: first.reason, model_reason: first.model_reason, ready: !!first.ready, price: priceOf(first) } : null, order: publicCandidates(plan.candidates), routing_image: (r && r.agents && r.agents.image) || null };
}
const _even = (n) => (n % 2 ? n + 1 : n);
async function fetchAsDataUrl(url) { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error(`fetch imagen ${r.status}`); return toDataUrl(Buffer.from(await r.arrayBuffer()), (r.headers.get('content-type') || 'image/png').split(';')[0]); }
async function _replicateRun(slug, input, key) {
  const r = await fetch(`https://api.replicate.com/v1/models/${slug}/predictions`, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Prefer: 'wait=60' }, body: JSON.stringify({ input }), signal: AbortSignal.timeout(90000) });
  let data = await r.json().catch(() => ({})); if (!r.ok && r.status !== 201) throw new Error(data?.detail || data?.title || `replicate ${r.status}`);
  for (let i = 0; i < 45 && data.status && !['succeeded', 'failed', 'canceled'].includes(data.status); i++) { await new Promise((s) => setTimeout(s, 1500)); const pr = await fetch(`https://api.replicate.com/v1/predictions/${data.id}`, { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(30000) }); data = await pr.json().catch(() => data); }
  if (data.status === 'failed') throw new Error('replicate: ' + (data.error || 'failed')); let out = data.output; if (Array.isArray(out)) out = out[0]; if (typeof out === 'string' && out.startsWith('http')) return fetchAsDataUrl(out); if (typeof out === 'string' && out.startsWith('data:')) return out; throw new Error('replicate: salida no reconocida');
}
/** Generar: n imágenes (1–4), semilla, coste visible, inserción opcional en un proyecto */
export async function generateImage(...callArgs) { const [args, { email } = {}] = callArgs.length >= 4 ? [callArgs[3] || {}, { email: 'compat' }] : callArgs; /* compat con la firma antigua (repo, branch, token, args) */
  const userKeys = args.user_keys || {}; const width = _even(clamp(args.width || 1024, 256, 2048)), height = _even(clamp(args.height || 1024, 256, 2048)); const prompt = String(args.prompt || '').trim(); if (!prompt) throw new Error('prompt requerido');
  const styled = args.style ? `${prompt}. Estilo: ${args.style}` : prompt; const n = clamp(args.n || 1, 1, 4); const wanted = normId(args.provider || '');
  const { plan, text: planText, will_use } = await imagePlan({ provider: wanted || null, model: args.model || null, strict: !!args.strict, user_keys: userKeys, routing: args.routing || null, general_provider: args.general_provider || null });
  if (wanted && !REG[wanted]) { const e = new Error('Proveedor de imagen desconocido: ' + wanted); e.tried = []; throw e; }
  /* v209 · norma de gasto (lib/pv-caps.js): lo seleccionado no puede y toca preguntar → no se genera ni se gasta nada */
  if (plan.ask) { let ask = null; try { const PVC = (await import('../lib/pv-caps.js')).default; ask = PVC.askResult('image', plan.gate, plan.all); } catch {} const e = new Error(ask ? ask.message : planText); e.tried = []; e.code = 'needs_choice'; if (ask) e.ask = ask; throw e; }
  if (args.budget_usd != null && will_use && will_use.price != null) { const pmax = Number(will_use.price) * n; if (pmax && pmax > Number(args.budget_usd)) { const e = new Error(`Supera el presupuesto: ~$${pmax.toFixed(3)} > $${Number(args.budget_usd).toFixed(2)}`); e.code = 'budget'; throw e; } }
  const t0 = Date.now(); let out;
  try { out = await generateWithFallback({ candidates: plan.candidates, prompt: styled, width, height, n, seed: args.seed, negative: args.negative, enhance: false, userKeys, env: process.env, refBase64: args.reference ? (await resolveImage(args.reference)).buf.toString('base64') : null, errorMessage: (wanted && args.strict) ? `${wanted}: no pudo generar la imagen (modo estricto, sin respaldo).` : 'Todos los proveedores de imagen fallaron o no tienen key. Añade una key (Bytgon API Router recomendado) en Proveedores.' }); }
  catch (e) { e.plan = planText; await recordCost({ provider: wanted || 'auto', model: args.model, cost: 0, purpose: 'image-studio:generate', email, ok: false, err: String(e.message || e).slice(0, 200) }); throw e; }
  const imgs = (out.images && out.images.length ? out.images : [{ base64: out.base64, mime: out.mime }]).slice(0, n); const saved = [];
  for (const im of imgs) { const buf = Buffer.from(im.base64, 'base64'); if (args.save_to !== false) saved.push(await saveToGallery({ buf, mime: im.mime || out.mime }, typeof args.save_to === 'string' && imgs.length === 1 ? args.save_to : null)); else saved.push({ data_url: toDataUrl(buf, im.mime || out.mime), ...(imageDims(buf) || {}) }); }
  const cost = Number.isFinite(Number(out.cost_usd)) ? Number(out.cost_usd) : null;
  await recordCost({ provider: out.provider, model: out.model || args.model, cost: cost || 0, purpose: 'image-studio:generate', email, ms: Date.now() - t0, meta: { n: imgs.length, width, height, seed: args.seed || null } });
  return { ok: true, provider: out.provider, model: out.model || args.model || null, reason: out.reason || null, plan: planText, width, height, mime: out.mime, images: saved, cost_usd: cost, cost_known: cost != null, seed: args.seed || null, tried: out.tried, request_id: out.request_id || null, ...(args.save_to !== false && saved[0] ? { path: saved[0].path, url: saved[0].url, thumb: saved[0].thumb } : {}), ...(args.save_to === false && saved[0] ? { data_url: saved[0].data_url } : {}) };
}
/** Editar con instrucción (y máscara opcional = inpainting; blanco = editable) */
export async function editImage(...callArgs) { const [args, { email } = {}] = callArgs.length >= 4 ? [callArgs[3] || {}, { email: 'compat' }] : callArgs;
  const userKeys = args.user_keys || {}; const instruction = String(args.instruction || args.prompt || '').trim(); if (!instruction) throw new Error('instruction requerida'); const img = await resolveImage(args.image); const tried = []; const wanted = normId(args.provider || '');
  const chain = args.mask ? ['openai', 'bytgon_router', 'gemini', 'replicate', 'fal', 'bfl'] : ['bytgon_router', 'gemini', 'openai', 'replicate', 'fal', 'bfl']; let ordered = wanted ? [wanted, ...chain.filter((c) => c !== wanted)] : chain; const t0 = Date.now();
  /* v209 · norma de gasto: sin proveedor pedido, lo decide lo seleccionado en el chat (general_provider) y la norma del dueño */
  if (!wanted && args.general_provider) { try { const PVC = (await import('../lib/pv-caps.js')).default; const rt = await readRoutingSafe(args.routing || null); const g = PVC.gate('image_edit', { selected: args.general_provider, fixedRoute: rt && rt.agents && rt.agents.image });
    if (g.mode === 'selected' && chain.includes(g.first.engine)) ordered = [g.first.engine, ...chain.filter((c) => c !== g.first.engine)];
    const fixed = g.mode === 'route' ? normId(rt.agents.image.provider) : null; if (fixed && chain.includes(fixed)) ordered = [fixed, ...ordered.filter((c) => c !== fixed)];
    const cands = ordered.map((id, i) => { const p = IMAGE_PROVIDERS.find((x) => x.id === id); const k = p ? providerKey(p, userKeys) : null; return { provider: id, label: (p && p.name) || id, ready: !!k && k !== 'free', tier: (i === 0 && (g.mode === 'selected' || fixed)) ? 1 : (id === 'bytgon_router' ? 2 : 3) }; });
    const a = PVC.applyGate(cands, g); if (a.ask) { const ask = PVC.askResult('image_edit', g, cands); const e = new Error(ask.message); e.tried = []; e.code = 'needs_choice'; e.ask = ask; throw e; }
    if (g.mode !== 'explicit' && g.policy !== 'any') ordered = a.candidates.map((c) => c.provider);
  } catch (e) { if (e && e.ask) throw e; } }
  const dims = imageDims(img.buf, img.mime) || { w: 1024, h: 1024 };
  for (const id of ordered) {
    const p = IMAGE_PROVIDERS.find((x) => x.id === id); if (!p) continue; const key = providerKey(p, userKeys); if (!key || key === 'free') { tried.push({ provider: id, skipped: 'sin key' }); continue; }
    try {
      let dataUrl = null, cost = null, model = null;
      if (id === 'bytgon_router') { const r = await genOne({ provider: 'bytgon_router', model: args.model || null, prompt: args.mask ? instruction + ' (edita solo la zona indicada; mantén el resto idéntico)' : instruction, refBase64: img.buf.toString('base64'), refs: args.mask ? [toDataUrl(img.buf, img.mime), String(args.mask).startsWith('data:') ? args.mask : toDataUrl((await resolveImage(args.mask)).buf, 'image/png')] : [], key, width: _even(clamp(dims.w, 256, 2048)), height: _even(clamp(dims.h, 256, 2048)), userKeys, env: process.env }); dataUrl = r.data_url; cost = r.cost_usd; model = r.model; }
      else if (id === 'gemini') { const mdl = args.model && /image/i.test(args.model) ? args.model : 'gemini-2.5-flash-image'; const parts = [{ text: args.mask ? instruction + '. La segunda imagen es una máscara: cambia solo lo blanco.' : instruction }, { inlineData: { mimeType: img.mime, data: img.buf.toString('base64') } }]; if (args.mask) { const mk = await resolveImage(args.mask); parts.push({ inlineData: { mimeType: 'image/png', data: mk.buf.toString('base64') } }); } const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(mdl)}:generateContent?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseModalities: ['IMAGE', 'TEXT'] } }), signal: AbortSignal.timeout(120000) }); const data = await r.json(); if (!r.ok) throw new Error(data?.error?.message || `gemini ${r.status}`); const part = (data.candidates?.[0]?.content?.parts || []).find((x) => x.inlineData?.data); if (!part) throw new Error('sin imagen en la respuesta'); dataUrl = `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`; model = mdl; }
      else if (id === 'openai') { const form = new FormData(); form.set('model', 'gpt-image-1'); form.set('prompt', instruction); form.set('image', new Blob([img.buf], { type: img.mime }), 'image.png'); if (args.mask_alpha || args.mask) { const m = await resolveImage(args.mask_alpha || args.mask); form.set('mask', new Blob([m.buf], { type: 'image/png' }), 'mask.png'); } const r = await fetch('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: form, signal: AbortSignal.timeout(180000) }); const data = await r.json(); if (!r.ok) throw new Error(data?.error?.message || `openai ${r.status}`); const b64 = data.data?.[0]?.b64_json; if (!b64) throw new Error('sin imagen'); dataUrl = `data:image/png;base64,${b64}`; model = 'gpt-image-1'; }
      else if (id === 'replicate') { dataUrl = await _replicateRun('black-forest-labs/flux-kontext-pro', { prompt: instruction, input_image: toDataUrl(img.buf, img.mime), output_format: 'png' }, key); model = 'flux-kontext-pro'; }
      else if (id === 'fal') { const r = await fetch('https://fal.run/fal-ai/flux-pro/kontext', { method: 'POST', headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: instruction, image_url: toDataUrl(img.buf, img.mime) }), signal: AbortSignal.timeout(120000) }); const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.detail || `fal ${r.status}`); const u = data.images?.[0]?.url; if (!u) throw new Error('sin imagen'); dataUrl = await fetchAsDataUrl(u); model = 'flux-pro/kontext'; }
      else if (id === 'bfl') { const r = await fetch('https://api.bfl.ai/v1/flux-kontext-pro', { method: 'POST', headers: { 'x-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: instruction, input_image: img.buf.toString('base64') }), signal: AbortSignal.timeout(60000) }); const data = await r.json(); if (!r.ok) throw new Error(data?.detail || `bfl ${r.status}`); const pollUrl = data.polling_url || `https://api.bfl.ai/v1/get_result?id=${data.id}`; for (let i = 0; i < 60; i++) { await new Promise((s) => setTimeout(s, 1500)); const pr = await fetch(pollUrl, { headers: { 'x-key': key }, signal: AbortSignal.timeout(30000) }); const pd = await pr.json().catch(() => ({})); if (pd.status === 'Ready' && pd.result?.sample) { dataUrl = await fetchAsDataUrl(pd.result.sample); break; } if (['Error', 'Failed', 'Content Moderated', 'Request Moderated'].includes(pd.status)) throw new Error(pd.status); } if (!dataUrl) throw new Error('timeout'); model = 'flux-kontext-pro'; }
      if (!dataUrl) continue; tried.push({ provider: id, ok: true }); const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png'; const buf = Buffer.from(dataUrl.split(',', 2)[1], 'base64');
      const saved = args.save_to !== false ? await saveToGallery({ buf, mime }, typeof args.save_to === 'string' ? args.save_to : null) : { data_url: dataUrl };
      await recordCost({ provider: id, model, cost: cost || 0, purpose: args.mask ? 'image-studio:inpaint' : 'image-studio:edit', email, ms: Date.now() - t0 });
      return { ok: true, provider: id, model, mime, cost_usd: cost, cost_known: cost != null, ...saved, data_url: args.save_to === false ? dataUrl : undefined, tried };
    } catch (e) { tried.push({ provider: id, error: String(e.message || e).slice(0, 200) }); }
  }
  const err = new Error('Ningún proveedor pudo editar la imagen (hace falta key de Bytgon API Router, Gemini, OpenAI, Replicate, fal o BFL).'); err.tried = tried; throw err;
}
export async function removeBackground(...callArgs) { const [args, { email } = {}] = callArgs.length >= 4 ? [callArgs[3] || {}, { email: 'compat' }] : callArgs;
  const userKeys = args.user_keys || {}; const img = await resolveImage(args.image); const tried = []; const wanted = String(args.provider || '').toLowerCase(); const chain = ['stability', 'fal', 'replicate', 'clipdrop', 'removebg']; const ordered = wanted ? [wanted, ...chain.filter((c) => c !== wanted)] : chain; const t0 = Date.now();
  for (const id of ordered) {
    const p = IMAGE_PROVIDERS.find((x) => x.id === id); if (!p) continue; const key = providerKey(p, userKeys); if (!key || key === 'free') { tried.push({ provider: id, skipped: 'sin key' }); continue; }
    try {
      let dataUrl = null;
      if (id === 'stability') { const form = new FormData(); form.set('image', new Blob([img.buf], { type: img.mime }), 'image.png'); form.set('output_format', 'png'); const r = await fetch('https://api.stability.ai/v2beta/stable-image/edit/remove-background', { method: 'POST', headers: { Authorization: 'Bearer ' + key, Accept: 'image/*' }, body: form, signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 140)}`); dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), 'image/png'); }
      else if (id === 'fal') { const r = await fetch('https://fal.run/fal-ai/birefnet', { method: 'POST', headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: toDataUrl(img.buf, img.mime) }), signal: AbortSignal.timeout(120000) }); const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.detail || `fal ${r.status}`); const u = data.image?.url || data.images?.[0]?.url; if (!u) throw new Error('sin imagen'); dataUrl = await fetchAsDataUrl(u); }
      else if (id === 'replicate') dataUrl = await _replicateRun('851-labs/background-remover', { image: toDataUrl(img.buf, img.mime) }, key);
      else if (id === 'clipdrop') { const form = new FormData(); form.set('image_file', new Blob([img.buf], { type: img.mime }), 'image.png'); const r = await fetch('https://clipdrop-api.co/remove-background/v1', { method: 'POST', headers: { 'x-api-key': key }, body: form, signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 140)}`); dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), 'image/png'); }
      else if (id === 'removebg') { const form = new FormData(); form.set('image_file', new Blob([img.buf], { type: img.mime }), 'image.png'); form.set('size', 'auto'); const r = await fetch('https://api.remove.bg/v1.0/removebg', { method: 'POST', headers: { 'X-Api-Key': key }, body: form, signal: AbortSignal.timeout(120000) }); if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 140)}`); dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), 'image/png'); }
      if (!dataUrl) continue; tried.push({ provider: id, ok: true }); const buf = Buffer.from(dataUrl.split(',', 2)[1], 'base64'); const saved = args.save_to !== false ? await saveToGallery({ buf, mime: 'image/png' }, typeof args.save_to === 'string' ? args.save_to : null) : { data_url: dataUrl };
      await recordCost({ provider: id, model: 'remove_bg', cost: 0, purpose: 'image-studio:remove_bg', email, ms: Date.now() - t0 }); return { ok: true, provider: id, mime: 'image/png', ...saved, tried, cost_known: false };
    } catch (e) { tried.push({ provider: id, error: String(e.message || e).slice(0, 200) }); }
  }
  const err = new Error('Sin proveedor remoto para quitar fondo (el estudio lo hace gratis en tu navegador con MODNet; para remoto añade key de Stability, fal, Replicate, Clipdrop o remove.bg).'); err.tried = tried; err.local_available = true; throw err;
}
export async function upscaleImage(...callArgs) { const [args, { email } = {}] = callArgs.length >= 4 ? [callArgs[3] || {}, { email: 'compat' }] : callArgs;
  const userKeys = args.user_keys || {}; const img = await resolveImage(args.image); const scale = clamp(args.scale || 2, 2, 4); const tried = []; const wanted = String(args.provider || '').toLowerCase(); const chain = ['replicate', 'fal', 'clipdrop', 'stability']; const ordered = wanted ? [wanted, ...chain.filter((c) => c !== wanted)] : chain; const dims = imageDims(img.buf, img.mime) || { w: 1024, h: 1024 }; const t0 = Date.now();
  for (const id of ordered) {
    const p = IMAGE_PROVIDERS.find((x) => x.id === id); if (!p) continue; const key = providerKey(p, userKeys); if (!key || key === 'free') { tried.push({ provider: id, skipped: 'sin key' }); continue; }
    try {
      let dataUrl = null;
      if (id === 'replicate') dataUrl = await _replicateRun('nightmareai/real-esrgan', { image: toDataUrl(img.buf, img.mime), scale }, key);
      else if (id === 'fal') { const r = await fetch('https://fal.run/fal-ai/esrgan', { method: 'POST', headers: { Authorization: 'Key ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ image_url: toDataUrl(img.buf, img.mime), scale }), signal: AbortSignal.timeout(180000) }); const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.detail || `fal ${r.status}`); const u = data.image?.url; if (!u) throw new Error('sin imagen'); dataUrl = await fetchAsDataUrl(u); }
      else if (id === 'clipdrop') { const form = new FormData(); form.set('image_file', new Blob([img.buf], { type: img.mime }), 'image.png'); form.set('target_width', String(Math.min(4096, dims.w * scale))); form.set('target_height', String(Math.min(4096, dims.h * scale))); const r = await fetch('https://clipdrop-api.co/image-upscaling/v1/upscale', { method: 'POST', headers: { 'x-api-key': key }, body: form, signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 140)}`); dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), (r.headers.get('content-type') || 'image/png').split(';')[0]); }
      else if (id === 'stability') { const form = new FormData(); form.set('image', new Blob([img.buf], { type: img.mime }), 'image.png'); form.set('output_format', 'png'); const r = await fetch('https://api.stability.ai/v2beta/stable-image/upscale/fast', { method: 'POST', headers: { Authorization: 'Bearer ' + key, Accept: 'image/*' }, body: form, signal: AbortSignal.timeout(180000) }); if (!r.ok) throw new Error(`${r.status}: ${(await r.text()).slice(0, 140)}`); dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), 'image/png'); }
      if (!dataUrl) continue; tried.push({ provider: id, ok: true }); const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'image/png'; const buf = Buffer.from(dataUrl.split(',', 2)[1], 'base64'); const saved = args.save_to !== false ? await saveToGallery({ buf, mime }, typeof args.save_to === 'string' ? args.save_to : null) : { data_url: dataUrl };
      await recordCost({ provider: id, model: 'upscale', cost: 0, purpose: 'image-studio:upscale', email, ms: Date.now() - t0 }); return { ok: true, provider: id, scale, mime, ...saved, tried, cost_known: false };
    } catch (e) { tried.push({ provider: id, error: String(e.message || e).slice(0, 200) }); }
  }
  const err = new Error('Sin proveedor para upscale. Añade una key de Replicate, fal, Clipdrop o Stability (el estudio ofrece reescalado local sin IA).'); err.tried = tried; throw err;
}
export async function providerTest(...callArgs) { const { provider, api_key, user_keys } = callArgs.length >= 4 ? (callArgs[3] || {}) : (callArgs[0] || {}); /* compat: antes (repo, branch, token, args) */
  const p = IMAGE_PROVIDERS.find((x) => x.id === String(provider || '').toLowerCase()); if (!p) throw new Error('Proveedor desconocido: ' + provider); if (p.free) return { ok: true, provider: p.id, note: 'Gratis, siempre disponible.' }; const key = api_key || providerKey(p, user_keys || {}); if (!key) return { ok: false, provider: p.id, error: 'Sin key. Consíguela en ' + (p.key_url || 'su web') };
  const T = (ms = 15000) => ({ signal: AbortSignal.timeout(ms) });
  try {
    if (p.id === 'bytgon_router') { const base = routerBaseUrl(process.env); let r = await fetch(base + '/me', { headers: { Authorization: 'Bearer ' + key, ...ROUTER_SOURCE_HEADER }, ...T() }); if (r.status === 404 || r.status === 405) r = await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + key, ...ROUTER_SOURCE_HEADER }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'openai') { const r = await fetch('https://api.openai.com/v1/models?limit=1', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'gemini') { const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=${encodeURIComponent(key)}`, T()); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'replicate') { const r = await fetch('https://api.replicate.com/v1/account', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'fal') { const r = await fetch('https://fal.run/fal-ai/any-llm/models', { headers: { Authorization: 'Key ' + key }, ...T() }); if (r.status === 401 || r.status === 403) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'stability') { const r = await fetch('https://api.stability.ai/v1/user/account', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'together') { const r = await fetch('https://api.together.xyz/v1/models', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'huggingface') { const r = await fetch('https://huggingface.co/api/whoami-v2', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (!r.ok) throw new Error('HTTP ' + r.status); }
    else if (p.id === 'recraft') { const r = await fetch('https://external.api.recraft.ai/v1/styles', { headers: { Authorization: 'Bearer ' + key }, ...T() }); if (r.status === 401 || r.status === 403) throw new Error('HTTP ' + r.status); }
    else return { ok: true, provider: p.id, note: 'Key guardada (se validará al primer uso).' };
    return { ok: true, provider: p.id };
  } catch (e) { return { ok: false, provider: p.id, error: 'Key inválida o sin acceso: ' + String(e.message || e).slice(0, 120), key_url: p.key_url }; }
}
/** Vectorizar con IA (Recraft SVG) — con coste; solo bajo acción explícita */
export async function aiVector(args, { email } = {}) {
  const userKeys = args.user_keys || {}; const p = IMAGE_PROVIDERS.find((x) => x.id === 'recraft'); const key = providerKey(p, userKeys); if (!key) throw new Error('Para «IA vectorial» hace falta la key de Recraft (Proveedores).'); const t0 = Date.now();
  const r = await fetch('https://external.api.recraft.ai/v1/images/generations', { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: String(args.prompt || '').slice(0, 1000), style: args.style || 'vector_illustration', model: 'recraftv3', response_format: 'url', size: args.size || '1024x1024' }), signal: AbortSignal.timeout(120000) });
  const data = await r.json().catch(() => ({})); if (!r.ok) throw new Error(data?.message || data?.error || `recraft ${r.status}`); const u = data.data?.[0]?.url; if (!u) throw new Error('sin imagen'); const rr = await fetch(u, { signal: AbortSignal.timeout(60000) }); const buf = Buffer.from(await rr.arrayBuffer()); const mime = (rr.headers.get('content-type') || 'image/svg+xml').split(';')[0];
  const saved = await saveToGallery({ buf, mime }, null); await recordCost({ provider: 'recraft', model: 'recraftv3', cost: 0.04, purpose: 'image-studio:ai_vector', email, ms: Date.now() - t0 });
  const out = { ok: true, provider: 'recraft', mime, ...saved, cost_usd: 0.04, cost_known: false }; if (/svg/.test(mime)) { const dims = imageDims(buf, mime) || { w: 1024, h: 1024 }; const vp = M.svgToVectorPaths(buf.toString('utf8'), { x: 0, y: 0, w: dims.w, h: dims.h }); out.paths = vp.paths; out.colors = vp.colors; out.svg = buf.toString('utf8'); } return out;
}

/* ─── proyectos ─── */
const projPath = (id) => `${PROJECTS_DIR}/${safeId(id)}.json`;
export async function loadProject(id) { const raw = await readJson(projPath(id), null); if (!raw) return null; return M.migrate(raw); }
async function saveRevision(p) { try { const path = `${REV_DIR}/${safeId(p.id)}/${p.rev}.json.gz`; await writeBuf(path, zlib.gzipSync(JSON.stringify(p))); const files = (await listDir(`${REV_DIR}/${safeId(p.id)}`)).map((f) => Number(f.replace(/\.json\.gz$/, ''))).filter(Number.isFinite).sort((a, b) => a - b); for (const r of files.slice(0, Math.max(0, files.length - MAX_REVS))) { try { await fsp.unlink(abs(`${REV_DIR}/${safeId(p.id)}/${r}.json.gz`)); } catch {} } } catch (e) { console.warn('[image-studio] revisión no guardada:', e.message); } }
async function loadRevision(id, rev) { try { return JSON.parse(zlib.gunzipSync(await fsp.readFile(abs(`${REV_DIR}/${safeId(id)}/${Number(rev)}.json.gz`))).toString('utf8')); } catch { return null; } }
export async function saveProject(p, note, { thumb } = {}) {
  M.normalize(p); p.rev = (p.rev || 0) + 1; p.updatedAt = nowIso(); p.log = (p.log || []).slice(-39); p.log.push({ rev: p.rev, at: p.updatedAt, note: String(note || '').slice(0, 140) });
  if (thumb && /^data:image\/(png|webp|jpeg);base64,/.test(thumb) && thumb.length < 1_500_000) { try { const m = thumb.match(/^data:image\/(\w+);base64,(.*)$/); await writeBuf(`${THUMB_DIR}/${safeId(p.id)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`, Buffer.from(m[2], 'base64')); p.meta.thumb = `${THUMB_DIR}/${safeId(p.id)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`; p.meta.thumbAt = p.updatedAt; } catch {} }
  await writeJson(projPath(p.id), p); await saveRevision(p); return p;
}
export async function listProjects({ q } = {}) {
  const out = [];
  for (const f of await listDir(PROJECTS_DIR)) { if (!/\.json$/i.test(f)) continue; try { const raw = await readJson(`${PROJECTS_DIR}/${f}`, null); if (!raw) continue; const legacy = M.isLegacy(raw); const ab = legacy ? { w: raw.canvas?.width, h: raw.canvas?.height } : (M.artboards(raw)[0] || { w: 0, h: 0 }); const item = { id: raw.id, name: raw.name, rev: raw.rev || 0, updatedAt: raw.updatedAt || raw.createdAt, createdAt: raw.createdAt, width: ab.w, height: ab.h, layers: legacy ? (raw.objects || []).length : M.countLayers(raw) - 1, artboards: legacy ? 1 : M.artboards(raw).length, legacy, template: raw.template || null, thumb: raw.meta && raw.meta.thumb ? `/api/image-studio/project-thumb?id=${encodeURIComponent(raw.id)}&v=${encodeURIComponent(raw.meta.thumbAt || raw.updatedAt || '')}` : null, cost: raw.meta && raw.meta.cost ? raw.meta.cost.total || 0 : 0 }; if (q && !String(item.name).toLowerCase().includes(String(q).toLowerCase())) continue; out.push(item); } catch {} }
  return out.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}
async function trashList() { const out = []; for (const f of await listDir(TRASH_DIR)) { if (!/\.json$/i.test(f)) continue; try { const raw = await readJson(`${TRASH_DIR}/${f}`, null); if (raw) out.push({ id: raw.id, name: raw.name, deletedAt: raw.deletedAt || null, updatedAt: raw.updatedAt, layers: M.isLegacy(raw) ? (raw.objects || []).length : M.countLayers(raw) - 1 }); } catch {} } return out.sort((a, b) => String(b.deletedAt || '').localeCompare(String(a.deletedAt || ''))); }
async function moveToTrash(id) { const p = await readJson(projPath(id), null); if (!p) throw new Error('proyecto no encontrado'); p.deletedAt = nowIso(); await writeJson(`${TRASH_DIR}/${safeId(id)}.json`, p); await fsp.unlink(abs(projPath(id))); return p; }
async function restoreFromTrash(id) { const p = await readJson(`${TRASH_DIR}/${safeId(id)}.json`, null); if (!p) throw new Error('no está en la papelera'); delete p.deletedAt; await writeJson(projPath(id), p); await fsp.unlink(abs(`${TRASH_DIR}/${safeId(id)}.json`)); return M.migrate(p); }
async function opsContext() { const g = await geometry(); const vt = await vtracer(); return { geometry: g, vectorize: vt ? (L, options) => { const src = L.props && L.props.src; if (!src) throw new Error('la capa no tiene imagen'); const path = safeRepoPath(String(src).replace(/^\/api\/asset\?path=/, '').split('&')[0]); const buf = fs.readFileSync(abs(decodeURIComponent(path))); const { opts, grayscale, ignoreWhite } = vtOptions(options); let svg = vt.vectorize_bytes(new Uint8Array(buf), opts); if (grayscale) svg = svg.replace(/fill="#([0-9a-f]{6})"/gi, (m, hex) => { const r = parseInt(hex.slice(0, 2), 16), g2 = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16); const y = Math.round(0.2126 * r + 0.7152 * g2 + 0.0722 * b).toString(16).padStart(2, '0'); return `fill="#${y}${y}${y}"`; }); if (ignoreWhite) svg = svg.replace(/<path[^>]*fill="#f[c-f]f[c-f]f[c-f]"[^>]*\/>/gi, ''); return M.svgToVectorPaths(svg, L); } : null }; }
export async function applyProjectOps(id, ops, { if_rev, note, email } = {}) {
  const p = await loadProject(id); if (!p) throw Object.assign(new Error('Proyecto no encontrado: ' + id), { status: 404 });
  if (if_rev != null && Number(if_rev) !== p.rev) throw Object.assign(new Error('conflicto de revisión'), { status: 409, rev: p.rev });
  if (!Array.isArray(ops) || !ops.length) throw Object.assign(new Error('ops[] requerido'), { status: 400 });
  const results = M.applyOps(p, ops.slice(0, 500), await opsContext()); const okN = results.filter((r) => r.ok).length;
  if (okN) await saveProject(p, note || `${email ? email.split('@')[0] : 'ops'}: ${okN}/${results.length} ops (${ops.slice(0, 4).map((o) => o.op).join(',')}${ops.length > 4 ? '…' : ''})`);
  return { ok: true, rev: p.rev, results, project: p };
}
async function studioSettings() { return (await readJson('images/settings.json', null)) || { v: 1, nextStyle: null, prefs: {}, budget: { session: 2, warn: 1 } }; }

/* ─── exportaciones para el agente (api/admin-ai.js) ─── */
export const IMG_OP_NAMES = M.OP_NAMES;
export async function agentImgProjects(repo, branch, token, args = {}) {
  const op = String(args.op || 'list');
  if (op === 'list') return { ok: true, projects: (await listProjects()).map((p) => ({ ...p, open_url: `/image-studio.html?project=${p.id}` })), templates: templateList().map((t) => t.id) };
  if (op === 'create') { const p = args.template ? buildTemplate(String(args.template), { name: args.name, width: args.width, height: args.height, background: args.background }) : M.createDoc({ name: args.name, width: args.width, height: args.height, background: args.background, preset: args.preset }); await saveProject(p, 'creado por el agente'); const ab = M.artboards(p)[0]; return { ok: true, project_id: p.id, rev: p.rev, canvas: { width: ab.w, height: ab.h }, describe: M.describe(p), open_url: `/image-studio.html?project=${p.id}` }; }
  const p = await loadProject(args.project_id || args.id); if (!p) return { error: 'Proyecto no encontrado. Usa op:"list".' };
  if (op === 'get') return { ok: true, project: p };
  if (op === 'describe') return { ok: true, id: p.id, rev: p.rev, describe: M.describe(p), open_url: `/image-studio.html?project=${p.id}`, ops_help: M.OPS_HELP };
  if (op === 'delete') { await moveToTrash(p.id); return { ok: true, deleted: p.id, note: 'enviado a la papelera (restaurable desde el estudio)' }; }
  if (op === 'duplicate') { const c = M.clone(p); c.id = newId('img'); c.name = args.name || (p.name + ' copia'); c.rev = 0; c.log = []; c.meta = { ...(c.meta || {}), thumb: null }; await saveProject(c, 'duplicado de ' + p.id); return { ok: true, project_id: c.id, open_url: `/image-studio.html?project=${c.id}` }; }
  if (op === 'export_svg') return { ok: true, svg: M.toSVG(p, { frameId: args.artboard || null }) };
  return { error: 'op desconocida: ' + op };
}
export async function agentImgOps(repo, branch, token, { project_id, ops, if_rev, return_project }) {
  try { const r = await applyProjectOps(project_id, ops, { if_rev, note: null, email: 'agente' }); const out = { ok: true, rev: r.rev, results: r.results, describe: M.describe(r.project) }; if (return_project) out.project = r.project; return out; }
  catch (e) { if (e.status === 409) return { error: 'conflicto de revisión', rev: e.rev, hint: 'relee con op:"describe" y reintenta' }; return { error: e.message, ops_help: M.OPS_HELP }; }
}
export async function agentImgGenerate(repo, branch, token, args, userKeys) {
  const r = await generateImage({ ...args, user_keys: userKeys }, { email: 'agente' });
  if (args.insert_into_project && r.path) { const p = await loadProject(args.insert_into_project); if (p) { const dims = r.images[0] || {}; const res = M.applyOps(p, [{ op: 'add_image', src: r.path, nw: dims.w, nh: dims.h, x: args.left ?? args.x, y: args.top ?? args.y, w: args.w, h: args.h, cover: !!args.cover, name: 'IA: ' + String(args.prompt || '').slice(0, 24) }]); await saveProject(p, 'imagen IA insertada'); r.inserted = { project_id: p.id, id: res[0].id, rev: p.rev }; } }
  const { data_url, ...rest } = r; return { ...rest, preview: r.path ? urlFor(r.path) : '(data_url omitido)' };
}
export async function agentImgEdit(repo, branch, token, args, userKeys) { const r = await editImage({ ...args, user_keys: userKeys }, { email: 'agente' }); const { data_url, ...rest } = r; return { ...rest, preview: r.path ? urlFor(r.path) : '' }; }
export async function agentImgRemoveBg(repo, branch, token, args, userKeys) { const r = await removeBackground({ ...args, user_keys: userKeys }, { email: 'agente' }); const { data_url, ...rest } = r; return { ...rest, preview: r.path ? urlFor(r.path) : '' }; }
export async function agentImgUpscale(repo, branch, token, args, userKeys) { const r = await upscaleImage({ ...args, user_keys: userKeys }, { email: 'agente' }); const { data_url, ...rest } = r; return { ...rest, preview: r.path ? urlFor(r.path) : '' }; }
export async function agentImgGallery(repo, branch, token, args = {}) {
  const op = String(args.op || 'list');
  if (op === 'list') return { ok: true, images: (await galleryList(args)).items };
  if (op === 'save') { if (!args.base64 && !args.data_url) return { error: 'base64 o data_url requerido' }; const b64 = args.base64 || String(args.data_url).split(',', 2)[1]; const mime = args.data_url?.startsWith('data:') ? args.data_url.slice(5, args.data_url.indexOf(';')) : (args.mime || 'image/png'); return { ok: true, ...(await saveToGallery({ buf: Buffer.from(b64, 'base64'), mime }, args.path)) }; }
  if (op === 'delete') { const path = safeRepoPath(args.path, WRITE_PREFIXES); await writeBuf(`${TRASH_DIR}/files/${Date.now()}_${safeName(path.split('/').pop())}`, await fsp.readFile(abs(path))); await fsp.unlink(abs(path)); return { ok: true, deleted: path, note: 'copia en images/trash/files' }; }
  return { error: 'op desconocida: ' + op };
}
export async function agentImgProviders(repo, branch, token, args = {}, userKeys) {
  const op = String(args.op || 'list');
  if (op === 'list') { await warmImageModels(userKeys); const ip = await imagePlan({ provider: args.provider || null, model: args.model || null, user_keys: userKeys || {}, routing: args.routing || null, general_provider: args.general_provider || null }); return { ok: true, plan: ip.text, will_use: ip.will_use, order: ip.order, routing_image: ip.routing_image, providers: providersStatus(userKeys), costs: await ledgerSummary() }; }
  if (op === 'test') return await providerTest({ provider: args.provider, api_key: args.api_key, user_keys: userKeys });
  return { error: 'op desconocida: ' + op };
}
export async function agentImgVectorize(repo, branch, token, args = {}) {
  if (args.project_id && args.layer_id) { const r = await applyProjectOps(args.project_id, [{ op: 'vectorize', id: args.layer_id, options: args.options || {}, hideSource: args.hideSource !== false }], { email: 'agente' }); return { ok: true, rev: r.rev, result: r.results[0], describe: M.describe(r.project) }; }
  const img = await resolveImage(args.image); const r = await vectorizeBuffer(img.buf, args.options || {}); const saved = await saveToGallery({ buf: Buffer.from(r.svg, 'utf8'), mime: 'image/svg+xml' }, args.save_to); return { ok: true, paths: r.paths.length, colors: r.colors, ms: r.ms, ...saved };
}
export async function agentImgTemplates(repo, branch, token, args = {}) {
  const op = String(args.op || 'list'); if (op === 'list') return { ok: true, templates: templateList(), presets: M.PRESETS };
  if (op === 'fill') { const p = await loadProject(args.project_id); if (!p) return { error: 'proyecto no encontrado' }; const ops = Object.entries(args.slots || {}).map(([slot, v]) => ({ op: 'fill_slot', slot, ...(typeof v === 'string' ? (/^(assets\/|images\/|https?:|data:)/.test(v) ? { src: v } : /^#[0-9a-f]{3,8}$/i.test(v) ? { color: v } : { text: v }) : v) })); const results = M.applyOps(p, ops); await saveProject(p, 'slots rellenados por el agente'); return { ok: true, rev: p.rev, results, describe: M.describe(p) }; }
  return { error: 'op desconocida: ' + op };
}

/* ─── HTTP ─── */
async function readBody(req, max = MAX_JSON) { if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body; const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > max) throw Object.assign(new Error('cuerpo demasiado grande'), { status: 413 }); chunks.push(c); } return Buffer.concat(chunks); }
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'POST,GET,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-file-name,x-kind,x-project,x-layer'); return res.status(204).end(); }
  const url = new URL(req.url || '/', 'http://localhost'); const sub = url.pathname.replace(/^\/api\/image-studio\/?/, '').replace(/\/+$/, '');
  /* públicas (como /api/asset): miniaturas */
  if (req.method === 'GET' && (sub === 'thumb' || sub === 'project-thumb')) {
    try {
      let path, mime;
      if (sub === 'project-thumb') { const id = safeId(url.searchParams.get('id')); const cand = [`${THUMB_DIR}/${id}.png`, `${THUMB_DIR}/${id}.webp`, `${THUMB_DIR}/${id}.jpg`].find((p) => fs.existsSync(abs(p))); if (!cand) { res.statusCode = 404; return res.end('sin miniatura'); } path = cand; mime = mimeOf(path); }
      else { /* v214 · miniaturas SOLO de imágenes y vídeo: esta ruta es pública y para archivos pequeños devuelve el original; sin este filtro
                servía cualquier JSON, texto o guion de images/, memory/avatar(s)/, skills/, music/ o assets/ */
        const p0 = String(url.searchParams.get('path') || ''); if (!IMG_EXT.test(p0) && !VID_EXT.test(p0)) { res.statusCode = 400; return res.end('solo imágenes o vídeo'); }
        const t = await ensureThumb(p0, clamp(url.searchParams.get('w') || 320, 48, 1600)); path = t.path; mime = t.mime; }
      const buf = await fsp.readFile(abs(path)); res.setHeader('Content-Type', mime); res.setHeader('Cache-Control', sub === 'project-thumb' ? 'public, max-age=60' : 'public, max-age=86400'); res.setHeader('Content-Length', buf.length); return res.end(buf);
    } catch (e) { res.statusCode = /no permitida|no válida/.test(e.message) ? 400 : 404; return res.end(e.message); }
  }
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  let who; try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return res.status(401).json({ error: String(e.message || e) }); }
  const email = who.email || '';
  /* subida binaria */
  if (sub === 'upload') {
    try {
      const name = safeName(decodeURIComponent(req.headers['x-file-name'] || 'archivo')); const kind = String(req.headers['x-kind'] || 'image'); const buf = await readBody(req, MAX_UPLOAD); if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'archivo vacío' });
      const mime = (req.headers['content-type'] || mimeOf(name)).split(';')[0];
      if (kind === 'raster') { const pid = safeId(req.headers['x-project'] || ''), lid = safeId(req.headers['x-layer'] || ''); if (!pid || !lid) return res.status(400).json({ error: 'X-Project y X-Layer requeridos' }); const path = `${RASTER_DIR}/${pid}/${lid}.png`; await writeBuf(path, buf); const d = imageDims(buf) || {}; return res.json({ ok: true, path, url: urlFor(path) + '&v=' + Date.now(), bytes: buf.length, ...d }); }
      if (kind === 'font') { if (!FONT_EXT.test(name)) return res.status(400).json({ error: 'fuente no válida (ttf, otf, woff, woff2)' }); const path = `${UPLOAD_DIR}/fonts/${Date.now().toString(36)}_${name}`; await writeBuf(path, buf); return res.json({ ok: true, path, url: urlFor(path), bytes: buf.length, family: name.replace(FONT_EXT, '').replace(/[_-]+/g, ' ') }); }
      if (!IMG_EXT.test(name) && !/^image\//.test(mime)) return res.status(400).json({ error: 'solo imágenes (png, jpg, webp, gif, svg, avif, bmp)' });
      const ext = IMG_EXT.test(name) ? '' : '.' + extOfMime(mime); const ym = new Date().toISOString().slice(0, 7); const path = `${UPLOAD_DIR}/${ym}/${Date.now().toString(36)}_${name}${ext}`; await writeBuf(path, buf); const d = imageDims(buf, mime) || {};
      return res.json({ ok: true, path, url: urlFor(path), thumb: thumbFor(path), mime, bytes: buf.length, ...d });
    } catch (e) { return res.status(e.status || 500).json({ error: String(e.message || e) }); }
  }
  let body; try { const raw = await readBody(req); body = Buffer.isBuffer(raw) ? JSON.parse(raw.toString('utf8') || '{}') : raw; } catch (e) { return res.status(e.status || 400).json({ error: e.status === 413 ? 'cuerpo demasiado grande' : 'Bad JSON body' }); }
  const action = body?.action; const userKeys = body.user_keys || {};
  try {
    switch (action) {
      case 'ping': return res.json({ ok: true, ts: Date.now(), version: IMS_VERSION, email, geometry: !!(await geometry()), vectorize: !!(await vtracer()) });
      case 'providers': { await warmImageModels(userKeys); let ip = null; try { ip = await imagePlan({ provider: body.provider || null, model: body.model || null, user_keys: userKeys, general_provider: body.general_provider || null }); } catch {} return res.json({ ok: true, providers: providersStatus(userKeys), ...(ip ? { plan: ip.text, will_use: ip.will_use, order: ip.order, routing_image: ip.routing_image } : {}), costs: await ledgerSummary() }); }
      case 'image_plan': { const ip = await imagePlan({ provider: body.provider || null, model: body.model || null, strict: !!body.strict, user_keys: userKeys, general_provider: body.general_provider || null }); return res.json({ ok: true, plan: ip.text, will_use: ip.will_use, order: ip.order, routing_image: ip.routing_image }); }
      case 'provider_test': return res.json(await providerTest(body));
      case 'generate': { try { return res.json(await generateImage(body, { email })); } catch (e) { return res.status(e.code === 'budget' ? 402 : 502).json({ error: String(e.message || e), tried: e.tried || [], plan: e.plan || null, code: e.code || null }); } }
      case 'edit': { try { return res.json(await editImage(body, { email })); } catch (e) { return res.status(502).json({ error: String(e.message || e), tried: e.tried || [] }); } }
      case 'remove_bg': { try { return res.json(await removeBackground(body, { email })); } catch (e) { return res.status(502).json({ error: String(e.message || e), tried: e.tried || [], local_available: true }); } }
      case 'upscale': { try { return res.json(await upscaleImage(body, { email })); } catch (e) { return res.status(502).json({ error: String(e.message || e), tried: e.tried || [] }); } }
      case 'ai_vector': { try { return res.json(await aiVector(body, { email })); } catch (e) { return res.status(502).json({ error: String(e.message || e) }); } }
      case 'vectorize': { const img = await resolveImage(body.image); const r = await vectorizeBuffer(img.buf, body.options || {}); return res.json({ ok: true, ...r, svg: body.want_svg ? r.svg : undefined }); }
      case 'vector_presets': return res.json({ ok: true, presets: Object.entries(VECTOR_PRESETS).map(([id, p]) => ({ id, name: p.name, options: p.o })) });
      case 'gallery_list': return res.json({ ok: true, ...(await galleryList(body)) });
      case 'gallery_save': { if (!body.base64 && !body.data_url) return res.status(400).json({ error: 'base64 o data_url requerido' }); const b64 = body.base64 || String(body.data_url).split(',', 2)[1]; const mime = body.data_url?.startsWith('data:') ? body.data_url.slice(5, body.data_url.indexOf(';')) : (body.mime || 'image/png'); const saved = await saveToGallery({ buf: Buffer.from(b64, 'base64'), mime }, body.path ? body.path : (body.name ? `assets/generated/${Date.now().toString(36)}_${safeName(body.name)}.${extOfMime(mime)}` : null)); return res.json({ ok: true, ...saved }); }
      case 'gallery_delete': { const path = safeRepoPath(body.path, WRITE_PREFIXES); try { await writeBuf(`${TRASH_DIR}/files/${Date.now()}_${safeName(path.split('/').pop())}`, await fsp.readFile(abs(path))); await fsp.unlink(abs(path)); } catch (e) { if (e.code !== 'ENOENT') throw e; } return res.json({ ok: true, deleted: path }); }
      case 'import_url': { const u = String(body.url || '').trim(); if (!/^https?:\/\//i.test(u)) return res.status(400).json({ error: 'URL no válida' }); const r = await fetch(u, { headers: { 'User-Agent': 'bytgon-image-studio' }, signal: AbortSignal.timeout(30000) }); if (!r.ok) return res.status(502).json({ error: 'No pude descargar la imagen (' + r.status + ')' }); const mime = (r.headers.get('content-type') || '').split(';')[0]; if (!/^image\//.test(mime)) return res.status(400).json({ error: 'La URL no es una imagen (' + mime + ')' }); const buf = Buffer.from(await r.arrayBuffer()); if (buf.length > MAX_UPLOAD) return res.status(413).json({ error: 'imagen demasiado grande' }); const ym = new Date().toISOString().slice(0, 7); const name = safeName(decodeURIComponent(u.split('/').pop().split('?')[0] || 'imagen')); const path = `${UPLOAD_DIR}/${ym}/${Date.now().toString(36)}_${name}${IMG_EXT.test(name) ? '' : '.' + extOfMime(mime)}`; await writeBuf(path, buf); return res.json({ ok: true, path, url: urlFor(path), thumb: thumbFor(path), mime, bytes: buf.length, ...(imageDims(buf, mime) || {}) }); }
      case 'asset_info': { const path = safeRepoPath(body.path); const buf = await fsp.readFile(abs(path)); return res.json({ ok: true, path, url: urlFor(path), thumb: thumbFor(path), bytes: buf.length, mime: mimeOf(path), ...(imageDims(buf, mimeOf(path)) || {}) }); }
      case 'project_list': return res.json({ ok: true, projects: await listProjects(body), templates: templateList(), presets: M.PRESETS, trash: (await trashList()).length });
      case 'project_get': { const p = await loadProject(body.id); if (!p) return res.status(404).json({ error: 'no encontrado' }); return res.json({ ok: true, project: p }); }
      case 'project_rev': { const raw = await readJson(projPath(body.id), null); if (!raw) return res.status(404).json({ error: 'no encontrado' }); return res.json({ ok: true, rev: raw.rev || 0, updatedAt: raw.updatedAt || null }); }
      case 'project_describe': { const p = await loadProject(body.id); if (!p) return res.status(404).json({ error: 'no encontrado' }); return res.json({ ok: true, id: p.id, rev: p.rev, describe: M.describe(p) }); }
      case 'project_create': { const p = body.template && body.template !== 'blank' ? buildTemplate(String(body.template), { name: body.name, width: body.width, height: body.height, background: body.background, brand: body.brand || null }) : M.createDoc({ name: body.name, width: body.width, height: body.height, background: body.background ?? '#ffffff', preset: body.preset }); if (body.brand) p.brand = body.brand; await saveProject(p, 'creado por ' + email); return res.json({ ok: true, project: p }); }
      case 'project_save': {
        const id = safeId(body.id || body.project?.id); if (!id || !body.project) return res.status(400).json({ error: 'id y project requeridos' });
        const current = await loadProject(id); let p = body.project; p.id = id; let merged = null;
        if (current && body.if_rev != null && Number(body.if_rev) !== current.rev) {
          const base = body.base_rev != null ? await loadRevision(id, body.base_rev) : null;
          if (!base || body.no_merge) return res.status(409).json({ error: 'conflicto de revisión', rev: current.rev, project: current });
          const mg = M.mergeDocs(M.migrate(base), p, current); p = mg.doc; merged = { applied: mg.applied, conflicts: mg.conflicts };
        }
        p.rev = current ? current.rev : (p.rev || 0); if (current) { p.createdAt = current.createdAt || p.createdAt; p.meta = { ...(current.meta || {}), ...(p.meta || {}), thumb: current.meta?.thumb || null, thumbAt: current.meta?.thumbAt }; }
        await saveProject(p, body.note || ('guardado por ' + email), { thumb: body.thumb }); return res.json({ ok: true, rev: p.rev, merged, ...(merged ? { project: p } : {}) });
      }
      case 'project_ops': { try { const r = await applyProjectOps(body.id, body.ops, { if_rev: body.if_rev, note: body.note, email }); const out = { ok: true, rev: r.rev, results: r.results }; if (body.return === 'project') out.project = r.project; else if (body.return === 'describe') out.describe = M.describe(r.project); return res.json(out); } catch (e) { return res.status(e.status || 400).json({ error: e.message, rev: e.rev }); } }
      case 'project_delete': { await moveToTrash(body.id); return res.json({ ok: true, deleted: body.id }); }
      case 'project_restore': { const p = await restoreFromTrash(body.id); return res.json({ ok: true, project: p }); }
      case 'trash_list': return res.json({ ok: true, items: await trashList() });
      case 'trash_purge': { const id = safeId(body.id); if (!id) return res.status(400).json({ error: 'id requerido' }); try { await fsp.unlink(abs(`${TRASH_DIR}/${id}.json`)); } catch {} return res.json({ ok: true }); }
      case 'project_duplicate': return res.json(await agentImgProjects(null, null, null, { op: 'duplicate', project_id: body.id, name: body.name }));
      case 'project_rename': { const p = await loadProject(body.id); if (!p) return res.status(404).json({ error: 'no encontrado' }); p.name = String(body.name || p.name).slice(0, 120); await saveProject(p, 'renombrado'); return res.json({ ok: true, rev: p.rev, name: p.name }); }
      case 'revisions': { const id = safeId(body.id); const files = (await listDir(`${REV_DIR}/${id}`)).map((f) => Number(f.replace(/\.json\.gz$/, ''))).filter(Number.isFinite).sort((a, b) => b - a); const p = await loadProject(id); const log = (p && p.log) || []; return res.json({ ok: true, revisions: files.map((rev) => ({ rev, ...(log.find((l) => l.rev === rev) || {}) })) }); }
      case 'revision_get': { const r = await loadRevision(body.id, body.rev); if (!r) return res.status(404).json({ error: 'revisión no encontrada' }); return res.json({ ok: true, project: M.migrate(r) }); }
      case 'revision_restore': { const r = await loadRevision(body.id, body.rev); if (!r) return res.status(404).json({ error: 'revisión no encontrada' }); const cur = await loadProject(body.id); const p = M.migrate(r); p.id = safeId(body.id); p.rev = cur ? cur.rev : p.rev; await saveProject(p, `restaurada la revisión ${body.rev}`); return res.json({ ok: true, project: p }); }
      case 'export_svg': { const p = await loadProject(body.id); if (!p) return res.status(404).json({ error: 'no encontrado' }); return res.json({ ok: true, svg: M.toSVG(p, { frameId: body.artboard || null, layerIds: body.ids || null }) }); }
      case 'templates_list': return res.json({ ok: true, templates: templateList(), user: (await listDir(TPL_DIR)).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')), presets: M.PRESETS });
      case 'template_preview': { const t = buildTemplate(String(body.template), { brand: body.brand || null }); return res.json({ ok: true, svg: M.toSVG(t), width: M.artboards(t)[0].w, height: M.artboards(t)[0].h }); }
      case 'template_save': { const p = await loadProject(body.id); if (!p) return res.status(404).json({ error: 'no encontrado' }); const tid = safeId(body.name || p.name); await writeJson(`${TPL_DIR}/${tid}.json`, { ...p, id: tid, template: tid }); return res.json({ ok: true, id: tid }); }
      case 'template_get': { const t = await readJson(`${TPL_DIR}/${safeId(body.id)}.json`, null); if (!t) return res.status(404).json({ error: 'no encontrada' }); return res.json({ ok: true, template: M.migrate(t) }); }
      case 'brands_list': return res.json({ ok: true, brands: (await readJson('images/brands.json', null)) || [] });
      case 'brand_save': { const list = (await readJson('images/brands.json', null)) || []; const b = body.brand || {}; b.id = safeId(b.id || b.name || newId('brand')); const i = list.findIndex((x) => x.id === b.id); if (i >= 0) list[i] = b; else list.push(b); await writeJson('images/brands.json', list.slice(0, 50)); return res.json({ ok: true, brand: b, brands: list }); }
      case 'brand_delete': { const list = ((await readJson('images/brands.json', null)) || []).filter((x) => x.id !== body.id); await writeJson('images/brands.json', list); return res.json({ ok: true, brands: list }); }
      case 'fonts_catalog': { const cat = (await readJson('assets/fonts/catalog.json', null)) || { families: [] }; const up = (await listDir(`${UPLOAD_DIR}/fonts`)).filter((f) => FONT_EXT.test(f)).map((f) => ({ family: f.replace(/^[a-z0-9]+_/, '').replace(FONT_EXT, '').replace(/[_-]+/g, ' '), file: `${UPLOAD_DIR}/fonts/${f}`, url: urlFor(`${UPLOAD_DIR}/fonts/${f}`), uploaded: true })); return res.json({ ok: true, families: cat.families, uploaded: up, license: cat.license || null }); }
      case 'settings_get': return res.json({ ok: true, settings: await studioSettings() });
      case 'settings_save': { const cur = await studioSettings(); const next = { ...cur, ...(body.settings || {}), v: 1, updatedAt: nowIso() }; await writeJson('images/settings.json', next); return res.json({ ok: true, settings: next }); }
      case 'costs': return res.json({ ok: true, ...(await ledgerSummary()) });
      case 'ops_help': return res.json({ ok: true, ops: M.OP_NAMES, help: M.OPS_HELP, layer_types: M.LAYER_TYPES, blend_modes: M.BLEND_MODES, templates: templateList().map((t) => t.id), presets: M.PRESETS });
      default: return res.status(400).json({ error: 'Unknown action: ' + action });
    }
  } catch (e) { console.error('[image-studio] error', action, e); return res.status(e.status || 500).json({ error: String(e.message || e) }); }
}
