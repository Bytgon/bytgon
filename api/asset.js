// /api/asset.js — Bytgon v52.2 · v167
// Sirve archivos del repo. NOVEDADES v52.2:
//   1) DISCO LOCAL PRIMERO: en el VPS los archivos ya están junto al server
//      (unzip) → se sirven al instante aunque aún no estén subidos a GitHub.
//      En Vercel (sin disco) cae solo al proxy GitHub de siempre.
//   2) Prefijo `music/` permitido (biblioteca del Music Studio).
//   3) MIME de audio/instrumentos (wav, mp3, ogg, flac, mid, sfz…).
//   4) GitHub con media-type RAW (archivos grandes >1MB también funcionan).
//
// v167 — EL DRAGÓN NUNCA SE PIERDE:
//   5) Prefijo `memory/avatar/` (singular) permitido: ahí viven las 3 fotos
//      del modo ✋ manual (memory/avatar/manual/*.png) y quest.json. Hasta hoy
//      se pedían por aquí y el proxy respondía 400 path_not_allowed → las
//      imágenes «se perdían» en Dragon Lab y en el admin.
//   6) La raíz del proyecto es la del server (BYTGON_PROJECT_ROOT) además de
//      cwd, para que un WorkingDirectory distinto no deje de ver el disco.
//   7) Si una imagen del avatar (memory/avatar(s)/…png) no existe en disco ni
//      en GitHub, se sirve en su lugar la MISMA postura de la evolución actual
//      (manifest), luego el huevo real (bytgon_sphere.png) y por último el
//      dragón clásico de assets — con cabecera X-Bytgon-Fallback para saber que
//      fue un respaldo. Un 404 ya no deja un hueco en blanco.
//   8) Cache-Control corto (60 s) para las imágenes del avatar: una evolución o
//      una imagen 📌 fijada se ve al instante en todos los paneles.

//
// v217 — EL AVATAR YA NO PESA 8 MB EN CADA ENTRADA:
//   · `&w=128|256|512|1024` entrega una miniatura WebP de las imágenes PNG/JPEG del disco (lib/pn-thumb.js; hecha una vez y
//     guardada en data/panel/thumbs/). Sin ffmpeg, o si algo falla, se entrega el original.
//   · las imágenes del disco llevan ETag y Last-Modified: pasado su minuto de caché el navegador pregunta y recibe un 304 sin
//     cuerpo (antes volvía a bajar la imagen entera, 1,5–2,4 MB cada una).
//   Cabecera `x-asset-build` para saber qué versión contesta.
//
// v252 — ELIGE TU HUEVO: una instalación nueva no tiene el huevo clásico (memory/avatars/bytgon_sphere.png es un dato de la
//   central y no viaja en ninguna semilla): hasta ahora enseñaba el dibujo antiguo de 18 KB. Ahora, si ese archivo no está en su
//   disco, la misma dirección entrega el HUEVO DE FÁBRICA elegido (assets/avatar/huevos/<agua|fuego|tierra|viento>/huevo.webp:
//   lib/hv-huevos.js), con su caché de un minuto y su 304. Quien tiene el huevo clásico en disco no nota nada.
//
// v210 — EL VÍDEO SE VE: los archivos de audio y vídeo del disco se sirven con rangos (206) y por flujo;
//   antes iban enteros en una sola respuesta 200 y Safari no los reproducía ni se podía saltar. También HEAD.

export const config = { runtime: 'nodejs' };

import fs from 'node:fs';
import nodePath from 'node:path';

const ASSET_BUILD = '217.0';
/* El módulo de miniaturas se carga la primera vez que alguien pide una (`&w=`). Si no está o falla al cargar, esta ruta sigue
   entregando los archivos tal cual: las imágenes, el audio y el vídeo no dependen de él. */
let _thumbLib = null;
async function thumbLib() { if (_thumbLib !== null) return _thumbLib; try { _thumbLib = await import('../lib/pn-thumb.js'); } catch { _thumbLib = false; } return _thumbLib; }

/* v252 · los huevos de fábrica. Se carga la primera vez que alguien pide el huevo y esta instalación no tiene el clásico. */
const CLASSIC_EGG = 'memory/avatars/bytgon_sphere.png';
const CLASSIC_EGG_COPY = 'assets/dragons/bytgon_sphere.png';
let _hvLib = null;
async function hvLib() { if (_hvLib !== null) return _hvLib; try { _hvLib = await import('../lib/hv-huevos.js'); } catch { _hvLib = false; } return _hvLib; }
/** La imagen del huevo de fábrica elegido (ruta relativa) o null. Nunca lanza. */
async function houseEgg() { const H = await hvLib(); if (!H) return null; try { const p = H.rutaHuevo(); return typeof p === 'string' && /^assets\/avatar\/huevos\/[a-z]+\/huevo\.webp$/.test(p) ? p : null; } catch { return null; } }

const ALLOWED_PREFIXES = [
  'memory/avatars/',
  'memory/avatar/',
  'dragon/',
  'skills/',
  'assets/',
  'music/',
];

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml',
  json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', m4a: 'audio/mp4',
  flac: 'audio/flac', mid: 'audio/midi', midi: 'audio/midi',
  sfz: 'text/plain; charset=utf-8',
  mp4: 'video/mp4', webm: 'video/webm',
  mov: 'video/quicktime', m4v: 'video/mp4', glb: 'model/gltf-binary',   /* v210 */
};

const mimeFor = (p) => MIME[(p.split('.').pop() || '').toLowerCase()] || 'application/octet-stream';

/* ═══ v214 · LO QUE NO ES ARTE NI MEDIOS PIDE SESIÓN ═══
   Esta ruta es pública por diseño (imágenes del avatar, sonidos, modelos 3D: se piden desde <img>, <audio> y <video>, sin cabeceras).
   Pero entregaba CUALQUIER archivo de sus carpetas: los JSON del avatar (logros en texto libre, configuración) y todo `skills/`
   (guiones incluidos; uno llevaba una clave antigua). Ahora:
   · guiones, volcados y secretos (.py .sh .bat .env .pem .key .sql .log .bak…): nunca, ni con sesión;
   · en `memory/avatars?/` y `skills/` solo son públicos los medios; lo demás (JSON, .md, texto) pide la sesión del dueño
     (Authorization: Bearer …) o venir de la propia máquina. */
const PUBLIC_MEDIA = /\.(png|jpe?g|gif|webp|avif|svg|ico|wav|mp3|ogg|m4a|flac|mid|midi|sfz|mp4|webm|mov|m4v|glb|gltf|bin|ktx2|hdr|woff2?|ttf|otf)$/i;
const NEVER_SERVED = /\.(py|sh|ps1|bat|cmd|command|env|pem|key|sqlite|db|sql|log)$|\.bak(\.|$)|(^|\/)\./i;
/* v254 · F-9 · asset: también music/ (el índice de la biblioteca, los proyectos, los trabajos y la ficha de cada render se leían sin sesión) */
const ownerOnly = (path) => /^(memory\/avatars?|skills|music)\//i.test(path) && !PUBLIC_MEDIA.test(path);
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
async function isOwner(req) {
  if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}

function isPathAllowed(path) {
  if (!path || path.includes('..') || path.startsWith('/')) return false;
  return ALLOWED_PREFIXES.some((p) => path.startsWith(p));
}

function resolveRepo() {
  const explicit = (process.env.GITHUB_REPO || '').trim();
  if (explicit && explicit.includes('/')) {
    const [owner, repo] = explicit.split('/', 2);
    return { owner, repo };
  }
  const owner = process.env.VERCEL_GIT_REPO_OWNER;
  const repo = process.env.VERCEL_GIT_REPO_SLUG;
  if (owner && repo) return { owner, repo };
  return null;
}

const resolveBranch = () =>
  process.env.GITHUB_BRANCH || process.env.VERCEL_GIT_COMMIT_REF || 'main';

function localRoots() {
  const roots = [process.env.BYTGON_PROJECT_ROOT, process.cwd(), process.env.BYTGON_ROOT].filter(Boolean);
  // también un modo local explícito del Music Studio
  if (process.env.MUSIC_LOCAL_DIR) roots.unshift(process.env.MUSIC_LOCAL_DIR);
  return [...new Set(roots)];
}

/** Lee `path` del disco local (VPS). Devuelve Buffer o null. */
function readLocal(path) {
  for (const root of localRoots()) {
    try {
      const abs = nodePath.resolve(root, path);
      if (!abs.startsWith(nodePath.resolve(root))) continue;      // anti-traversal
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return fs.readFileSync(abs);
    } catch { /* siguiente raíz */ }
  }
  return null;
}

/* ═══ v210 · AUDIO Y VÍDEO CON RANGOS ═══
   Un <video> necesita pedir trozos (Range → 206): Safari no reproduce sin ellos y en ningún navegador se puede saltar a otro punto.
   Antes el archivo se leía entero a memoria y se respondía 200 con todo. Los archivos de audio/vídeo del disco local se sirven ahora
   por flujo, con Accept-Ranges, ETag y Last-Modified (también HEAD). El resto (imágenes, JSON, avatar) sigue exactamente igual. */
const STREAMED = new Set(['mp4', 'webm', 'mov', 'm4v', 'mp3', 'wav', 'ogg', 'm4a', 'flac', 'glb']);
function localFile(path) {
  for (const root of localRoots()) {
    try { const abs = nodePath.resolve(root, path); if (!abs.startsWith(nodePath.resolve(root))) continue; const st = fs.statSync(abs); if (st.isFile()) return { abs, st }; } catch { /* siguiente raíz */ }
  }
  return null;
}
function sendRanged(req, res, path, f) {
  const size = f.st.size; const etag = '"' + size.toString(16) + '-' + Math.floor(f.st.mtimeMs).toString(16) + '"';
  res.setHeader('Content-Type', mimeFor(path)); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('ETag', etag); res.setHeader('Last-Modified', new Date(f.st.mtimeMs).toUTCString());
  res.setHeader('Cache-Control', 'public, max-age=300');
  const head = req.method === 'HEAD';
  const pipe = (opts) => { const rs = fs.createReadStream(f.abs, opts); rs.on('error', () => { try { res.destroy(); } catch { /* ya cerrado */ } }); res.on('close', () => { try { rs.destroy(); } catch { /* nada */ } }); rs.pipe(res); };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim()); const ifr = req.headers['if-range'];
  if (m && (m[1] !== '' || m[2] !== '') && (!ifr || ifr === etag)) {
    let start, end;
    if (m[1] === '') { const n = Math.min(size, Number(m[2])); start = size - n; end = size - 1; } else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2])); }
    if (!(size > 0 && start >= 0 && start <= end && start < size)) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); res.setHeader('Content-Length', '0'); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size); res.setHeader('Content-Length', String(end - start + 1));
    if (head) return res.end();
    return pipe({ start, end });
  }
  res.statusCode = 200; res.setHeader('Content-Length', String(size));
  if (head) return res.end();
  return pipe({});
}

/** Lee `path` del GitHub real (o del emulador local si GitHub está apagado). Devuelve { buf } | { status } | null. */
async function readGithub(path) {
  const token = process.env.GITHUB_TOKEN;
  const repoInfo = resolveRepo();
  if (!token || !repoInfo) return null;
  const { owner, repo } = repoInfo;
  const url = `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(resolveBranch())}`;
  const ghRes = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw', 'User-Agent': 'bytgon-asset-proxy' },
  });
  if (!ghRes.ok) return { status: ghRes.status };
  return { buf: Buffer.from(await ghRes.arrayBuffer()) };
}

const isAvatarImage = (p) => /^memory\/avatars?\/.+\.(png|jpe?g|webp|gif)$/i.test(p);

/** v167 — candidatos de respaldo para una imagen del avatar que falta. */
function avatarFallbacks(path, egg = null) {
  const out = [];
  const m = path.match(/^memory\/avatars?\/(?:[^/]+\/)?(base|thinking|sleeping)\.png$/i);
  if (m) {
    try {
      const raw = readLocal('memory/avatars/manifest.json');
      const cur = raw ? (JSON.parse(raw.toString('utf8')).current || null) : null;
      if (cur) {
        const p1 = `memory/avatars/${cur}/${m[1].toLowerCase()}.png`;
        if (p1 !== path) out.push(p1);
        const p2 = `memory/avatars/${cur}/base.png`;
        if (p2 !== path && !out.includes(p2)) out.push(p2);
      }
    } catch { /* sin manifest */ }
  }
  for (const p of [CLASSIC_EGG, CLASSIC_EGG_COPY, ...(egg ? [egg] : []), 'assets/dragon.png']) {   /* v252: + el huevo de fábrica, antes del dibujo antiguo */
    if (p !== path && !out.includes(p)) out.push(p);
  }
  return out;
}

function send(res, path, buf, { fallback = null } = {}) {
  res.setHeader('Content-Type', mimeFor(path));
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('Cache-Control', isAvatarImage(path) || fallback ? 'public, max-age=60' : 'public, max-age=300');
  if (fallback) { res.setHeader('X-Bytgon-Fallback', fallback); res.setHeader('Cache-Control', 'no-store'); }
  return res.status(200).end(buf);
}

/* ═══ v217 · IMÁGENES DEL DISCO: REVALIDACIÓN (304) Y MINIATURAS ═══ */
const etagOf = (st, extra = '') => '"' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + extra + '"';
function notModified(req, etag) {
  const inm = String(req.headers['if-none-match'] || ''); if (!inm) return false;
  return inm.split(',').map((x) => x.trim().replace(/^W\//, '')).includes(etag);
}
/** Entrega `f` ({ abs, st }) como `path` (para el tipo y la política de caché). `as` = tipo forzado (miniatura WebP). */
function sendLocal(req, res, path, f, { as = null, tag = '', policyPath = null, fallback = null } = {}) {
  const etag = etagOf(f.st, tag); const pol = policyPath || path;
  res.setHeader('Content-Type', as || mimeFor(path));
  res.setHeader('ETag', etag); res.setHeader('Last-Modified', new Date(f.st.mtimeMs).toUTCString());
  res.setHeader('Cache-Control', isAvatarImage(pol) ? 'public, max-age=60' : 'public, max-age=300');
  if (fallback) { res.setHeader('X-Bytgon-Fallback', fallback); res.setHeader('Cache-Control', 'no-store'); }
  if (!fallback && notModified(req, etag)) { res.statusCode = 304; return res.end(); }
  let buf; try { buf = fs.readFileSync(f.abs); } catch { return res.status(404).json({ error: 'not_found', path }); }
  res.setHeader('Content-Length', String(buf.length));
  return res.status(200).end(req.method === 'HEAD' ? undefined : buf);
}
/** Un archivo del disco: su miniatura si se pidió (`w`) y se puede hacer; si no, el archivo. */
async function serveLocal(req, res, path, f, w, opts = {}) {
  const TL = w ? await thumbLib() : null;
  if (TL && TL.thumbable(path)) {
    const t = await TL.thumbFor(f.abs, f.st, w);
    if (t) { res.setHeader('X-Bytgon-Thumb', String(t.w)); return sendLocal(req, res, path, { abs: t.file, st: t.st }, { ...opts, as: 'image/webp', tag: '-w' + t.w, policyPath: path }); }
  }
  return sendLocal(req, res, path, f, opts);
}

export default async function handler(req, res) {
  res.setHeader('x-asset-build', ASSET_BUILD);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'method_not_allowed' });

  const path = (req.query.path || '').toString().trim();
  if (!isPathAllowed(path)) {
    return res.status(400).json({ error: 'path_not_allowed', hint: `path debe empezar por: ${ALLOWED_PREFIXES.join(', ')}` });
  }
  /* v214 */
  if (NEVER_SERVED.test(path)) return res.status(404).json({ error: 'not_found', path });
  if (ownerOnly(path) && !(await isOwner(req))) return res.status(401).json({ error: 'unauthorized', hint: 'Este archivo solo se entrega con la sesión del dueño.' });

  // ── 0) v210 · audio y vídeo del disco local: por flujo y con rangos (206) ──
  if (STREAMED.has((path.split('.').pop() || '').toLowerCase())) { const lf = localFile(path); if (lf) return sendRanged(req, res, path, lf); }

  // ── 1) disco local (VPS): instantáneo y sin depender de GitHub ── (v217: con ETag/304 y miniatura si se pide `w`)
  const w = req.query.w ? String(req.query.w) : '';   /* el ancho lo redondea el módulo de miniaturas (128 · 256 · 512 · 1024) */
  const lf = localFile(path);
  if (lf) return serveLocal(req, res, path, lf, w);

  // ── 1b) v252 · el huevo de la casa: sin el huevo clásico en disco (ni su copia), el de fábrica elegido ES el huevo ──
  if (path === CLASSIC_EGG && !localFile(CLASSIC_EGG_COPY)) {
    const egg = await houseEgg(); const ef = egg ? localFile(egg) : null;
    if (ef) { res.setHeader('X-Bytgon-Huevo', egg.split('/')[3]); return sendLocal(req, res, egg, ef, { policyPath: path }); }
  }

  // ── 2) proxy GitHub (Vercel / archivo aún no en disco) ──
  let ghStatus = null;
  try {
    const gh = await readGithub(path);
    if (gh && gh.buf) return send(res, path, gh.buf);
    if (gh) ghStatus = gh.status;
    else ghStatus = 'sin GITHUB_TOKEN/GITHUB_REPO';
  } catch (e) {
    ghStatus = 'proxy_failed: ' + String(e?.message || e).slice(0, 120);
  }

  // ── 3) v167 · respaldo para el avatar: nunca un hueco en blanco ──
  if (isAvatarImage(path)) {
    for (const alt of avatarFallbacks(path, await houseEgg())) {
      const af = localFile(alt);
      if (af) return serveLocal(req, res, alt, af, w, { fallback: alt });
    }
  }

  if (ghStatus === 404) return res.status(404).json({ error: 'not_found', path });
  if (ghStatus === 401 || ghStatus === 403) {
    return res.status(ghStatus).json({ error: 'github_auth_failed', hint: 'El GITHUB_TOKEN no tiene Contents:Read en este repo.' });
  }
  if (typeof ghStatus === 'number') return res.status(502).json({ error: 'github_error', status: ghStatus });
  if (typeof ghStatus === 'string' && ghStatus.startsWith('proxy_failed')) return res.status(502).json({ error: 'proxy_failed', detail: ghStatus.slice(14) });
  return res.status(404).json({ error: 'not_found', path, hint: ghStatus || undefined });
}
