// lib/fl-paths.js — v218 · FILES LAB 2: ubicaciones con nombre, rutas contenidas y qué es cada archivo
// =====================================================================================================================
// Files Lab 2 trabaja sobre UBICACIONES (raíces con nombre), nunca sobre rutas absolutas que vengan del navegador:
//   · home     «Mis archivos»  → data/files/home/   privada: `data/` no se sirve nunca por dirección y no viaja en semillas;
//   · project  «Proyecto»      → la instalación de Bytgon (lo que enseñaba el Files Lab clásico).
// (La raíz del servidor con control total sigue en el Files Lab clásico.)
//
// Reglas de ruta:
//   · una ruta es una lista de nombres; ni «.», ni «..», ni barras, ni nulos, ni nombres de más de 255 bytes;
//   · LEER sigue los enlaces simbólicos (como siempre: el dueño ya puede leerlo todo desde la terminal);
//   · ESCRIBIR, mover o borrar NO pasa por un enlace que salga de la ubicación (se compara la ruta real): un enlace se puede
//     quitar o renombrar —se actúa sobre el enlace, no sobre su destino—, pero no se escribe a través de él;
//   · en «Proyecto» no se abren .git ni node_modules, ni las carpetas internas del propio Files Lab.
// Tres marcas por archivo:
//   · sens  = lleva credenciales (.env, claves, cuentas): se lista con candado y NO se abre, ni se descarga, ni se copia desde aquí;
//   · sys   = es parte de Bytgon: 'fijo' (piezas de primer nivel: no se mueven ni se borran desde aquí) o 'pide' (dentro de una
//             carpeta del sistema: pide confirmación expresa);
//   · tipo  = imagen, vídeo, audio, pdf, texto, código, datos, archivo comprimido, fuente, 3d, documento, otro.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export const FL_BUILD = '218.0';

export class FlError extends Error {
  constructor(code, message, status = 400, extra = null) { super(message); this.code = code; this.status = status; if (extra) this.extra = extra; }
}

export const projectRoot = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const dataDir = () => path.join(projectRoot(), 'data', 'files');

export function roots() {
  return {
    home: { id: 'home', name: 'Mis archivos', abs: path.join(dataDir(), 'home'), icon: 'home', priv: true, sub: 'Privado: solo con tu sesión',
      hint: 'Tu espacio privado: solo se abre con tu sesión y nada de aquí tiene dirección pública.' },
    project: { id: 'project', name: 'Proyecto', abs: projectRoot(), icon: 'folder-tree', priv: false, sub: 'La instalación de Bytgon',
      hint: 'La instalación de Bytgon: sus páginas, lo que generan los estudios, la memoria y el historial.' },
  };
}

/* ── nombres y rutas ── */
export function validName(name) {
  const n = String(name == null ? '' : name).trim();
  if (!n) throw new FlError('name_empty', 'Falta el nombre.');
  if (n === '.' || n === '..' || /[\0/\\]/.test(n)) throw new FlError('name_bad', 'Ese nombre no vale: no puede llevar barras ni ser «.» o «..».');
  if (Buffer.byteLength(n) > 255) throw new FlError('name_long', 'El nombre es demasiado largo (máximo 255 bytes).');
  return n;
}
export function cleanSegs(rel) {
  const s = String(rel == null ? '' : rel).replace(/\\/g, '/');
  if (s.length > 4096) throw new FlError('path_long', 'La ruta es demasiado larga.');
  const segs = s.split('/').filter((x) => x !== '');
  for (const g of segs) {
    if (g === '.' || g === '..' || g.includes('\0')) throw new FlError('path_bad', 'Ruta no válida.');
    if (Buffer.byteLength(g) > 255) throw new FlError('name_long', 'Un nombre de la ruta es demasiado largo.');
  }
  return segs;
}
export const joinRel = (...parts) => parts.map((p) => String(p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/');
export const parentRel = (rel) => { const s = cleanSegs(rel); s.pop(); return s.join('/'); };
export const baseName = (rel) => { const s = cleanSegs(rel); return s[s.length - 1] || ''; };

/* carpetas que Files Lab 2 no abre dentro de «Proyecto» */
const NEVER_SEG = new Set(['.git', 'node_modules']);
const INTERNAL = /^data\/files\/(trash|versions|thumbs|tmp)(\/|$)|^data\/files\/(secret\.key|desk\.json)$/;
export function hiddenFromLab(rootId, rel) {
  if (rootId !== 'project') return false;
  const segs = String(rel || '').split('/');
  return segs.some((s) => NEVER_SEG.has(s)) || INTERNAL.test(rel);
}

function lexists(p) { try { fs.lstatSync(p); return true; } catch { return false; } }
function realRootOf(R) { try { return fs.realpathSync(R.abs); } catch { return path.resolve(R.abs); } }
function inside(real, realRoot) { return real === realRoot || real.startsWith(realRoot + path.sep); }

/** Asegura que la ubicación existe (la privada nace vacía la primera vez). */
export function ensureRoot(rootId) {
  const R = roots()[rootId]; if (!R) throw new FlError('root', 'Ubicación desconocida.');
  if (rootId === 'home' && !lexists(R.abs)) {
    fs.mkdirSync(R.abs, { recursive: true, mode: 0o750 });
    /* si el servicio corre como root, la carpeta queda del dueño de la instalación (como el resto del árbol) */
    try { if (typeof process.getuid === 'function' && process.getuid() === 0) { const st = fs.statSync(projectRoot()); for (const d of [dataDir(), R.abs]) fs.chownSync(d, st.uid, st.gid); } } catch { /* no es root, o no hace falta */ }
  }
  return R;
}

/** Ruta del navegador → ruta del disco, contenida en su ubicación.
 *  write: false (leer) · 'entry' (actuar sobre ESE elemento: renombrar, mover, tirar) · 'into' (escribir DENTRO de esa carpeta o en ese archivo) */
export function resolve(rootId, rel, { write = false } = {}) {
  const R = ensureRoot(String(rootId || ''));
  const segs = cleanSegs(rel); const relClean = segs.join('/');
  if (hiddenFromLab(R.id, relClean)) throw new FlError('hidden', 'Esa carpeta no se abre desde Files Lab.', 403);
  const abs = path.join(R.abs, ...segs);
  if (write) {
    const realRoot = realRootOf(R);
    /* la carpeta que contiene el elemento (o el propio destino, si se escribe dentro) tiene que estar DE VERDAD dentro de la ubicación */
    let anc = write === 'entry' && segs.length ? path.dirname(abs) : abs;
    while (!lexists(anc) && anc !== path.dirname(anc)) anc = path.dirname(anc);
    let real; try { real = fs.realpathSync(anc); } catch { throw new FlError('link_broken', 'Esa ruta pasa por un enlace roto.', 409); }
    if (!inside(real, realRoot)) throw new FlError('link_out', 'Esa ruta pasa por un enlace que sale de «' + R.name + '»: desde aquí no se escribe a través de él.', 409);
  }
  return { root: R, rootId: R.id, rel: relClean, segs, abs, name: segs[segs.length - 1] || '' };
}

/* ── qué lleva credenciales ── */
const SENSITIVE = [
  /(^|\/)\.env(\.[^/]*)?$/i, /\.(pem|key|p12|pfx|keystore|jks)$/i, /(^|\/)id_(rsa|dsa|ed25519|ecdsa)(\.pub)?$/i,
  /(^|\/)[^/]*accounts\.local\.json$/i, /(^|\/)provider-keys\.json$/i, /(^|\/)credentials[^/]*\.json$/i, /(^|\/)\.(npmrc|netrc|pgpass)$/i,
  /(^|\/)\.skills\/mcp_tokens(\/|$)/i, /(^|\/)data\/(providers|social)(\/|$)/i, /(^|\/)data\/files\/secret\.key$/i,
  /* v254 · A-16 · candados: también lo que da el control de la casa o guarda claves. Con el pase de lectura se podía abrir
     memory/.desktop/identity.json (la clave que firma las sesiones del dueño) y, con ella, entrar para siempre. */
  /(^|\/)memory\/\.desktop(\/|$)/i,                        // la clave de las sesiones, el registro de dueños y sus aparatos
  /(^|\/)\.bytgon-sync(\/|$)/i,                             // copias de seguridad (llevan copias del .env), paquetes y semillas
  /(^|\/)data\/gestoria\/(media-key|vapid\.json)$/i,       // con ellas se fabrican pases de documentos y avisos
  /(^|\/)data\/router-connect\.json$/i, /(^|\/)data\/terminal(\/|$)/i,
  /(^|\/)data\/base\/[^/]+\/(users|codes)\.json$/i,        // cuentas (y sus códigos) de las webs del dueño
  /(^|\/)\.skills\/(memory|scheduled)\.json$/i, /(^|\/)memory\/users\/[^/]+\/state\.json$/i,   // pueden llevar claves
  /(^|\/)(token|client_secret[^/]*|service[-_]account[^/]*)\.json$/i, /(^|\/)(secret\.key|\.secret)$/i,
];
export const isSensitive = (rel) => SENSITIVE.some((re) => re.test(String(rel || '')));

/* ── qué es parte de Bytgon (solo en «Proyecto») ── */
const SYS_TOP_DIRS = new Set(['api', 'lib', 'scripts', 'assets', '.skills', 'memory', 'history', 'data', 'models', '.bytgon-sync', '.bytgon-video', '.archivo', '.files-lab', 'desktop', 'remotion-engine', 'node_modules', '.git']);
const SYS_TOP_FILES = new Set(['server.js', 'package.json', 'package-lock.json', '.env', '.gitignore', 'CLAUDE.md']);
const FREE_INSIDE = [/^assets\/generated\//, /^data\/files\/home\//, /^assets\/(3d|music|video|avatars|testimonials)\//];
/* El manifiesto de la casa (assets/bytgon-manifest.js) sabe qué archivos son del sistema de Bytgon y cuáles son del usuario.
   Es un guion de navegador: se evalúa aislado, una vez. Si no está (o falla), vale la regla sencilla de abajo. */
let _manifest;
function manifest() {
  if (_manifest !== undefined) return _manifest;
  try { const sb = { window: {} }; sb.self = sb.window; sb.globalThis = sb.window; vm.runInNewContext(fs.readFileSync(path.join(projectRoot(), 'assets', 'bytgon-manifest.js'), 'utf8'), sb, { timeout: 2000 }); const M = sb.window.BytgonManifest || sb.BytgonManifest; _manifest = M && typeof M.classify === 'function' ? M : null; }
  catch { _manifest = null; }
  return _manifest;
}
function isSystemFile(rel) { const M = manifest(); if (!M) return null; try { const c = M.classify(rel); return c.cat === 'system' && !c.retired; /* v223: lo retirado ya no es pieza de Bytgon */ } catch { return null; } }

/** '' (libre) · 'pide' (pide confirmación expresa) · 'fijo' (no se mueve ni se borra desde aquí) */
export function sysLevel(rootId, rel) {
  if (rootId !== 'project') return '';
  const r = String(rel || ''); if (!r) return 'fijo';
  const segs = r.split('/'); const top = segs[0];
  if (segs.length === 1) {
    if (SYS_TOP_DIRS.has(top) || SYS_TOP_FILES.has(top)) return 'fijo';
    const sys = isSystemFile(r);   /* una página o un documento del producto: fijo; una página personal del usuario: libre */
    return sys === null ? (/\.html$/i.test(top) ? 'fijo' : '') : (sys ? 'fijo' : '');
  }
  if (!SYS_TOP_DIRS.has(top)) return '';
  if (FREE_INSIDE.some((re) => re.test(r))) return '';   /* lo de DENTRO de esas carpetas es del usuario; la carpeta en sí, no */
  return 'pide';
}

/* ── tipos ── */
const EXT = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico', 'heic', 'tif', 'tiff'],
  video: ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi', 'ogv'],
  audio: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'mid', 'midi'],
  pdf: ['pdf'],
  text: ['txt', 'md', 'markdown', 'log', 'rtf', 'srt', 'vtt', 'csv', 'tsv'],
  code: ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'json', 'html', 'htm', 'css', 'scss', 'py', 'sh', 'bash', 'bat', 'ps1', 'yml', 'yaml', 'xml', 'toml', 'ini', 'conf', 'env', 'sql', 'php', 'rb', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'swift', 'lua', 'vue', 'svelte', 'astro', 'webmanifest', 'jsonl', 'gitignore', 'dockerfile'],
  archive: ['zip', 'tar', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar'],
  font: ['woff', 'woff2', 'ttf', 'otf'],
  model: ['glb', 'gltf', 'obj', 'fbx', 'stl', 'usdz'],
  doc: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'key', 'pages', 'numbers'],
};
const TYPE_OF = {}; for (const [t, list] of Object.entries(EXT)) for (const e of list) TYPE_OF[e] = t;
export const extOf = (name) => { const n = String(name || ''); const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : (/^(dockerfile|makefile|license|readme)$/i.test(n) ? n.toLowerCase() : ''); };
export const typeOf = (name) => TYPE_OF[extOf(name)] || (/^(makefile|license|readme)$/i.test(String(name || '')) ? 'text' : 'other');
/* los tipos de texto que se pueden abrir y editar */
export const isTexty = (name) => { const t = typeOf(name); return t === 'text' || t === 'code' || extOf(name) === 'svg'; };

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', mkv: 'video/x-matroska', ogv: 'video/ogg',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg', mid: 'audio/midi', midi: 'audio/midi',
  pdf: 'application/pdf', zip: 'application/zip', glb: 'model/gltf-binary', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};
/* lo que podría ejecutar código en la página del panel se entrega SIEMPRE como texto (o como descarga) */
const SCRIPTABLE = new Set(['html', 'htm', 'xhtml', 'xml', 'svg', 'js', 'mjs', 'cjs', 'css', 'php']);
/** Tipo con el que se entrega un archivo. `asImage` = lo pide un <img> (un SVG ahí no ejecuta nada). */
export function mimeFor(name, { asImage = false } = {}) {
  const e = extOf(name);
  if (e === 'svg' && asImage) return 'image/svg+xml';
  if (SCRIPTABLE.has(e) || isTexty(name)) return 'text/plain; charset=utf-8';
  return MIME[e] || 'application/octet-stream';
}

export default { FL_BUILD, FlError, projectRoot, dataDir, roots, validName, cleanSegs, joinRel, parentRel, baseName, hiddenFromLab, ensureRoot, resolve, isSensitive, sysLevel, extOf, typeOf, isTexty, mimeFor };
