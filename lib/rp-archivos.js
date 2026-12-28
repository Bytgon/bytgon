// lib/rp-archivos.js — v288 «RESPUESTAS» · los archivos que el agente cita en el chat, abiertos EN PRIVADO
// =====================================================================================================================
// El agente escribe rutas («/tmp/…/final.mp4», «data/files/home/Informes/a.pdf») o direcciones de la propia casa (el Files Lab).
// El chat se las pregunta a este módulo con la sesión del dueño y recibe, de cada una, lo que hace falta para verla, bajarla y
// guardarla SIN hacerla pública:
//   · lo que vive en una ubicación del Files Lab («Mis archivos», «Proyecto») se abre por el propio Files Lab, con un pase de
//     lectura de ESE archivo (lib/fl-sign.js: firmado, 12 horas, solo leer) → valen todas sus reglas;
//   · lo de fuera (la carpeta temporal del servidor, la carpeta de trabajo del agente…) lo entrega api/chat-archivos.js con un
//     pase propio de ESE archivo. Nunca se entrega: lo que lleva credenciales por su nombre (las reglas del Files Lab), lo de
//     las carpetas de llaves del sistema, ni un texto en el que el escáner de la casa (lib/sm-scan.js) encuentra una clave; y de
//     las carpetas reservadas del sistema (/etc, /root, copias de seguridad, otros servicios) solo sale un vídeo, una imagen,
//     un audio o un documento, nunca un comprimido, una configuración o un dato.
// Nada de esto crea una dirección pública: sin la sesión del dueño no se resuelve nada y un pase solo abre su archivo.
// =====================================================================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { roots, ensureRoot, resolve as flResolve, hiddenFromLab, isSensitive, mimeFor, extOf, typeOf, projectRoot, validName, FlError } from './fl-paths.js';
import { sign, verify } from './fl-sign.js';

export const RP_BUILD = '288.0';
export const TTL_S = 12 * 3600;
export const MAX_REFS = 80;
const CARPETA = 'Chat';                      /* dónde cae «Guardar en Mis archivos» (dentro de «Mis archivos») */
const MARGEN_DISCO = 500 * 1024 * 1024;       /* tras guardar tiene que quedar al menos esto libre */
const TEXTO_MAX_MIRAR = 2 * 1024 * 1024;      /* un texto de fuera más grande que esto no se mira por dentro (ni se enseña: solo se baja si su nombre es limpio) */

const sep = path.sep;
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const dentro = (r, raiz) => r === raiz || r.startsWith(raiz + sep);
const b64u = (s) => Buffer.from(String(s), 'utf8').toString('base64url');
const deB64u = (s) => { try { return Buffer.from(String(s || ''), 'base64url').toString('utf8'); } catch { return ''; } };
const encRuta = (rel) => String(rel || '').split('/').map(encodeURIComponent).join('/');
const posix = (p) => String(p || '').split(sep).join('/');

/* ── qué clase de cosa es (para la ficha) ── */
const CLASE_DE = { image: 'imagen', video: 'video', audio: 'audio', text: 'texto', code: 'texto', archive: 'zip', model: 'modelo', doc: 'doc', font: 'otro', other: 'otro' };
export function clase(name) { const e = extOf(name); if (e === 'pdf') return 'pdf'; if (/^(apk|aab|ipa|dmg|exe|msi|deb|rpm|appimage|iso)$/.test(e)) return 'zip'; return CLASE_DE[typeOf(name)] || 'otro'; }

/* ── lo que NUNCA se entrega desde fuera de las ubicaciones ── */
const SISTEMA = /^\/(?:proc|sys|dev|run|boot|snap|lost\+found)(?:\/|$)/;
const LLAVES = [
  /(^|\/)\.(?:ssh|gnupg|aws|azure|kube|docker|password-store|mozilla|thunderbird|config\/(?:google-chrome|chromium|gcloud|gh|rclone))(\/|$)/i,
  /(^|\/)(?:Library\/Keychains|AppData\/(?:Local|Roaming)\/(?:Google|Microsoft|Mozilla))(\/|$)/i,
  /(^|\/)etc\/(?:shadow-?|gshadow-?|sudoers(?:\.d\/.*)?|ssl\/private\/.*|letsencrypt\/.*|ssh\/.*|wireguard\/.*|openvpn\/.*)$/i,
  /(^|\/)(?:authorized_keys|known_hosts|\.git-credentials|\.bash_history|\.zsh_history|\.python_history|\.mysql_history|\.psql_history|\.node_repl_history|wallet\.dat|htpasswd|\.htpasswd)$/i,
  /\.(?:kdbx|ovpn|p8|mobileprovision|asc|gpg)$/i,
  /(^|\/)\.claude(\/|$)|(^|\/)\.cache\/(?:bytgon-web-ssh)(\/|$)/i,                 /* registros de herramientas: pueden llevar claves escritas */
  /(^|\/)(?:config|settings|secrets?|credentials?|auth|tokens?|keys?)\.(?:json|ya?ml|toml|ini|conf)$/i,   /* fuera de las ubicaciones, una configuración suelta puede llevar claves */
  /(^|\/)data\/(?:router|cloud|kb|migrations)(\/|$)/i,
];
/* carpetas reservadas: de ellas solo sale lo que es claramente para la persona (un vídeo, una imagen, un PDF…) */
const RESERVADO = /^\/(?:private\/)?(?:etc|root|var\/(?:backups|lib|log|spool|mail|cache)|opt\/bytgon-[^/]+|usr|bin|sbin|lib|lib64|srv|snap)(?:\/|$)/;
const PARA_LA_PERSONA = new Set(['video', 'audio', 'imagen', 'pdf', 'doc', 'modelo']);
export function prohibido(abs) {
  const p = posix(abs); const rel = p.replace(/^\/+/, '');
  if (SISTEMA.test(p)) return 'sistema';
  if (RESERVADO.test(p) && !PARA_LA_PERSONA.has(clase(path.basename(p)))) return 'reservado';
  if (isSensitive(rel) || LLAVES.some((re) => re.test(rel))) return 'credenciales';
  return '';
}
/* ¿un texto lleva una clave? (lib/sm-scan.js, el escáner de lo que viaja). Se recuerda por archivo, tamaño y fecha. */
const _visto = new Map();
async function llevaClave(abs, st) {
  const k = abs + '|' + st.size + '|' + Math.floor(st.mtimeMs); if (_visto.has(k)) return _visto.get(k);
  let r = false;
  try {
    const SM = await import('./sm-scan.js');
    const buf = Buffer.alloc(Math.min(st.size, TEXTO_MAX_MIRAR)); const fh = await fsp.open(abs, 'r');
    try { await fh.read(buf, 0, buf.length, 0); } finally { await fh.close(); }
    if (buf.indexOf(0) < 0) r = SM.scanText('f', buf.toString('utf8'), { secrets: [], trace: [] }).secrets.length > 0;
  } catch { r = false; }
  if (_visto.size > 600) _visto.clear(); _visto.set(k, r); return r;
}
const esTexto = (name) => { const t = typeOf(name); return t === 'text' || t === 'code' || extOf(name) === 'svg' || !extOf(name); };

/* ── de lo que escribió el agente a un sitio del disco ── */
function hostsDe(req) {
  const hs = new Set(['localhost', '127.0.0.1', '[::1]']);
  const add = (h) => { h = String(h || '').split(',')[0].trim().toLowerCase(); if (h) { hs.add(h); hs.add(h.replace(/:\d+$/, '')); } };
  if (req && req.headers) { add(req.headers['x-forwarded-host']); add(req.headers.host); }
  try { const u = process.env.BYTGON_PUBLIC_URL; if (u) add(new URL(u).host); } catch { /* sin dirección pública configurada */ }
  return hs;
}
/** lo que cita el agente → { k:'loc', root, rel } | { k:'abs', abs } | { k:'rel', rel } | { k:'externo' } | { k:'vacio' } */
export function normaliza(ref, req) {
  let s = String(ref == null ? '' : ref).trim().replace(/^[`'"«“]+|[`'"»”]+$/g, '').trim();
  if (!s || s.length > 2048 || /[\0\n\r]/.test(s)) return { k: 'vacio' };
  if (/^file:\/\//i.test(s)) { try { return { k: 'abs', abs: fileURLToPath(s) }; } catch { return { k: 'vacio' }; } }
  const conHost = /^https?:\/\//i.test(s);
  if (conHost || /^\/(?:files-lab(?:-classic)?\.html|api\/(?:files|asset))(?:[?#]|$)/.test(s)) {
    let u; try { u = new URL(s, 'http://casa.invalid'); } catch { return { k: 'vacio' }; }
    if (conHost) { const hs = hostsDe(req); if (!hs.has(u.host.toLowerCase()) && !hs.has(u.hostname.toLowerCase())) return { k: 'externo' }; }
    const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
    const m = /^#\/(ver|c)\/([a-z]+)(?:\/(.*))?$/.exec(u.hash || '');
    if (/^\/files-lab(?:-classic)?\.html$/.test(u.pathname) && m) return { k: 'loc', root: m[2], rel: String(m[3] || '').split('/').filter(Boolean).map(dec).join('/'), dir: m[1] === 'c' };
    if (u.pathname === '/api/files') return { k: 'loc', root: String(u.searchParams.get('root') || 'home'), rel: String(u.searchParams.get('path') || '') };
    if (u.pathname === '/api/asset') return { k: 'rel', rel: String(u.searchParams.get('path') || '') };
    if (!conHost) return { k: 'vacio' };
    return { k: 'rel', rel: dec(u.pathname).replace(/^\/+/, ''), deUrl: true };
  }
  if (/^~[\\/]/.test(s)) return { k: 'abs', abs: path.join(os.homedir(), s.slice(2)) };
  if (path.isAbsolute(s) || /^[A-Za-z]:[\\/]/.test(s)) return { k: 'abs', abs: path.normalize(s) };
  if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return { k: 'externo' };
  return { k: 'rel', rel: s.replace(/^\.\//, '') };
}
/** una ruta REAL del disco → en qué ubicación del Files Lab cae (o fuera) */
export function ubica(r) {
  const R = roots(); const rh = real(R.home.abs) || path.resolve(R.home.abs), rp = real(R.project.abs) || path.resolve(R.project.abs);
  if (dentro(r, rh)) return { root: 'home', rel: posix(path.relative(rh, r)) };
  if (dentro(r, rp)) return { root: 'project', rel: posix(path.relative(rp, r)) };
  return { root: '', rel: '' };
}
const NOMBRE_RAIZ = { home: 'Mis archivos', project: 'Proyecto' };
function lugarDe(root, rel, abs) {
  if (root) { const d = rel.split('/').slice(0, -1); return [NOMBRE_RAIZ[root]].concat(d.length > 3 ? ['…'].concat(d.slice(-2)) : d).join(' › '); }
  return path.dirname(abs);
}
const esTemporal = (abs) => { const t = real(os.tmpdir()) || os.tmpdir(); return dentro(abs, t) || /^\/(?:tmp|var\/tmp)\//.test(posix(abs)); };

/* Un nombre con espacios escrito en mitad de una frase llega cortado en el primer espacio («/tmp/x/clip» + « final.mp4 (ya está)»).
   Aquí se mira el disco: se va bajando por las carpetas eligiendo, en cada una, la entrada MÁS LARGA con la que empieza lo que queda.
   Devuelve { abs, extra } (extra = lo que hay que añadir a la ruta escrita) o null. No adivina: solo vale lo que existe. */
function completa(cand, cola) {
  try {
    let dir = path.dirname(cand); const base = path.basename(cand); let resto = base + cola, usado = 0;
    for (let nivel = 0; nivel < 12; nivel++) {
      let ents; try { ents = fs.readdirSync(dir); } catch { return null; } if (ents.length > 20000) return null;
      let mejor = ''; for (const e of ents) if (e.length > mejor.length && resto.startsWith(e)) mejor = e;
      if (!mejor) return null;
      usado += mejor.length; resto = resto.slice(mejor.length); dir = path.join(dir, mejor);
      if (/^[\\/]/.test(resto)) { let st; try { st = fs.statSync(dir); } catch { return null; } if (!st.isDirectory()) break; resto = resto.slice(1); usado += 1; if (!resto || /^\s/.test(resto)) { usado -= 1; break; } continue; }
      break;
    }
    if (usado <= base.length) return null;
    return { abs: dir, extra: (base + cola).slice(base.length, usado) };
  } catch { return null; }
}

/** Todo lo que el chat necesita de UNA referencia. Nunca lanza: lo que no se puede, lo dice en `error`. `cola` = lo que seguía a la
 *  ruta en su línea (si se escribió en mitad de una frase): sirve para completar un nombre con espacios. */
export async function resuelve(ref, req, cola = '') {
  const out = { ref: String(ref == null ? '' : ref) };
  const fallo = (error, extra) => Object.assign(out, { ok: false, error }, extra || {});
  try {
    const N = normaliza(ref, req);
    if (N.k === 'vacio') return fallo('vacio'); if (N.k === 'externo') return fallo('externo');
    /* candidatos en el disco, por orden */
    const R = roots(); const cand = [];
    if (N.k === 'abs') cand.push(N.abs);
    else if (N.k === 'loc') { if (!R[N.root]) return fallo('no_existe'); cand.push(path.join(R[N.root].abs, ...String(N.rel).split('/').filter((x) => x && x !== '.' && x !== '..'))); }
    else { const segs = String(N.rel).split(/[\\/]/).filter((x) => x && x !== '.'); if (!segs.length || segs.includes('..')) return fallo('vacio');
      cand.push(path.join(R.project.abs, ...segs)); if (!N.deUrl) cand.push(path.join(R.home.abs, ...segs)); }
    let r = null; for (const c of cand) { r = real(c); if (r) break; }
    if (!r && cola && typeof cola === 'string' && cola.length <= 200 && !/[\0\n\r]/.test(cola)) for (const c of cand) { const X = completa(c, cola); if (X) { r = real(X.abs); if (r) { out.extra = X.extra; break; } } }
    if (!r) return fallo('no_existe', { nombre: path.basename(cand[0] || '') });
    let st; try { st = await fsp.stat(r); } catch { return fallo('no_existe'); }
    const U = ubica(r); const nombre = path.basename(r);
    out.nombre = nombre; out.donde = U.root || 'fuera';
    if (st.isDirectory()) {
      if (U.root && hiddenFromLab(U.root, U.rel)) return fallo('protegido');
      return Object.assign(out, { ok: true, tipo: 'carpeta', clase: 'carpeta', lugar: U.root ? [NOMBRE_RAIZ[U.root]].concat(U.rel ? U.rel.split('/') : []).slice(-4).join(' › ') : r, ruta: U.root ? U.rel : r, lab: U.root ? '/files-lab.html#/c/' + U.root + (U.rel ? '/' + encRuta(U.rel) : '') : null });
    }
    if (!st.isFile()) return fallo('no_es_archivo');
    const cl = clase(nombre); const base = { ok: true, tipo: 'archivo', clase: cl, bytes: st.size, fecha: Math.floor(st.mtimeMs), mime: mimeFor(nombre, { asImage: cl === 'imagen' }) };
    if (U.root) {   /* dentro del Files Lab: valen sus reglas y sus pases */
      if (hiddenFromLab(U.root, U.rel) || isSensitive(U.rel) || isSensitive(posix(r).replace(/^\/+/, ''))) return fallo('protegido', { lugar: lugarDe(U.root, U.rel, r) });
      const tk = sign('read|' + U.root + '|' + U.rel, TTL_S); const q = 'root=' + U.root + '&path=' + encodeURIComponent(U.rel) + '&tk=' + tk;
      const mini = cl === 'imagen' || cl === 'video';
      return Object.assign(out, base, { lugar: lugarDe(U.root, U.rel, r), ruta: U.rel, ver: '/api/files?action=raw&' + q + (cl === 'imagen' ? '&img=1' : ''), baja: '/api/files?action=raw&' + q + '&dl=1', mini: mini ? '/api/files?action=thumb&' + q + '&w=640' : null,
        lab: '/files-lab.html#/ver/' + U.root + '/' + encRuta(U.rel), guardable: false, temporal: false });
    }
    /* fuera de las ubicaciones */
    const no = prohibido(r); if (no) return fallo('protegido', { lugar: path.dirname(r) });
    if (esTexto(nombre) && (st.size > TEXTO_MAX_MIRAR ? false : await llevaClave(r, st))) return fallo('protegido', { lugar: path.dirname(r), porque: 'clave' });
    try { await fsp.access(r, fs.constants.R_OK); } catch { return fallo('sin_permiso', { lugar: path.dirname(r) }); }
    const tk = sign('chat|' + r, TTL_S); const q = 'f=' + b64u(r) + '&tk=' + tk;
    /* ¿ya se guardó una copia en «Mis archivos › Chat»? (mismo nombre, tamaño y fecha) */
    let copia = null; try { const c = path.join(R.home.abs, CARPETA, nombre); const sc = await fsp.stat(c); if (sc.isFile() && sc.size === st.size && Math.abs(sc.mtimeMs - st.mtimeMs) < 2000) copia = { lab: '/files-lab.html#/ver/home/' + encRuta(CARPETA + '/' + nombre), lugar: NOMBRE_RAIZ.home + ' › ' + CARPETA }; } catch { /* aún no */ }
    return Object.assign(out, base, { copia, lugar: path.dirname(r), ruta: r, ver: '/api/chat-archivos?action=ver&' + q + (cl === 'imagen' ? '&img=1' : ''), baja: '/api/chat-archivos?action=ver&' + q + '&dl=1', mini: cl === 'imagen' || cl === 'video' ? '/api/chat-archivos?action=mini&' + q + '&w=640' : null,
      lab: null, guardable: true, temporal: esTemporal(r) });
  } catch (e) { return fallo('error', { msg: String((e && e.message) || e).slice(0, 160) }); }
}
export async function resuelveVarias(refs, req, colas = null) {
  const L = Array.isArray(refs) ? refs.slice(0, MAX_REFS) : []; const out = [];
  for (const r of L) out.push(await resuelve(r, req, colas && typeof colas === 'object' && typeof colas[r] === 'string' ? colas[r] : ''));
  return out;
}

/** El archivo de FUERA que nombra `f` (base64url de su ruta real), comprobado otra vez. → { abs, st, nombre } o lanza FlError. */
export async function deFuera(f, { tk = '', sesion = false } = {}) {
  const abs = deB64u(f); if (!abs || !path.isAbsolute(abs) || /\0/.test(abs)) throw new FlError('ref', 'Falta el archivo.', 400);
  const r = real(abs); if (!r || r !== path.normalize(abs)) throw new FlError('not_found', 'Ese archivo ya no existe.', 404);   /* la ruta firmada es la REAL: si hoy pasa por un enlace, no vale */
  if (!sesion && !verify(tk, 'chat|' + r)) throw new FlError('unauthorized', 'Este enlace ha caducado: vuelve a abrirlo desde el chat.', 401);
  if (ubica(r).root) throw new FlError('scope', 'Ese archivo se abre desde Files Lab.', 403);
  if (prohibido(r)) throw new FlError('sensitive', 'Ese archivo lleva credenciales: el chat no lo entrega.', 403);
  let st; try { st = await fsp.stat(r); } catch { throw new FlError('not_found', 'Ese archivo ya no existe.', 404); }
  if (!st.isFile()) throw new FlError('not_file', 'Eso no es un archivo.', 400);
  const nombre = path.basename(r);
  if (esTexto(nombre) && st.size <= TEXTO_MAX_MIRAR && await llevaClave(r, st)) throw new FlError('sensitive', 'Ese archivo lleva una clave: el chat no lo entrega.', 403);
  return { abs: r, st, nombre };
}

/* ── un archivo por flujo, con rangos (las mismas cabeceras que el Files Lab) ── */
export function envia(req, res, abs, st, { type, name, download = false, cache = 'private, max-age=0, must-revalidate', tag = '' }) {
  const size = st.size; const etag = '"' + size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + tag + '"';
  res.setHeader('Content-Type', type); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('ETag', etag); res.setHeader('Last-Modified', new Date(st.mtimeMs).toUTCString());
  res.setHeader('Cache-Control', cache); res.setHeader('X-Content-Type-Options', 'nosniff'); if (size > 8 * 1024 * 1024) res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin'); res.setHeader('Referrer-Policy', 'no-referrer');
  if (type !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src 'self'");
  if (download) res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()]/g, escape));
  const inm = String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim().replace(/^W\//, ''));
  if (inm.includes(etag) && !req.headers.range) { res.statusCode = 304; return res.end(); }
  const head = req.method === 'HEAD';
  const pipe = (opts) => { const rs = fs.createReadStream(abs, opts); rs.on('error', () => { try { res.destroy(); } catch { /* ya cerrado */ } }); res.on('close', () => { try { rs.destroy(); } catch { /* nada */ } }); rs.pipe(res); };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim()); const ifr = req.headers['if-range'];
  if (m && (m[1] !== '' || m[2] !== '') && (!ifr || ifr === etag)) {
    let start, end;
    if (m[1] === '') { const n = Math.min(size, Number(m[2])); start = size - n; end = size - 1; } else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2])); }
    if (!(size > 0 && start >= 0 && start <= end && start < size)) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + size); res.setHeader('Content-Length', '0'); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + size); res.setHeader('Content-Length', String(end - start + 1));
    if (head) return res.end(); return pipe({ start, end });
  }
  res.statusCode = 200; res.setHeader('Content-Length', String(size)); if (head) return res.end(); if (!size) return res.end(); return pipe({});
}

/** «Guardar en Mis archivos»: copia un archivo de fuera a Mis archivos › Chat (sin pisar nada). → la referencia nueva, ya resuelta. */
export async function guarda(ref, req) {
  const N = normaliza(ref, req); if (N.k !== 'abs' && N.k !== 'rel') throw new FlError('ref', 'Eso no es un archivo de tu servidor.', 400);
  const R0 = await resuelve(ref, req);
  if (!R0.ok) throw new FlError(R0.error === 'protegido' ? 'sensitive' : 'not_found', R0.error === 'protegido' ? 'Ese archivo lleva credenciales: no se copia desde aquí.' : 'Ese archivo ya no está en el servidor.', R0.error === 'protegido' ? 403 : 404);
  if (R0.tipo !== 'archivo') throw new FlError('not_file', 'Solo se guardan archivos.', 400);
  if (R0.donde !== 'fuera') return { ya: true, item: R0 };
  if (R0.copia) return { ya: true, item: await resuelve(path.join(ensureRoot('home').abs, CARPETA, R0.nombre), req) };
  const src = R0.ruta; const st = await fsp.stat(src);
  const H = ensureRoot('home'); const dir = path.join(H.abs, CARPETA);
  flResolve('home', CARPETA + '/' + validName(R0.nombre), { write: 'into' });   /* la carpeta de destino está DE VERDAD dentro de «Mis archivos» */
  let libre = Infinity; try { const s = await fsp.statfs(H.abs); libre = Number(s.bavail) * Number(s.bsize); } catch { /* sin dato: se intenta */ }
  if (libre - st.size < MARGEN_DISCO) throw new FlError('no_space', 'No hay sitio en el disco para guardar una copia (' + Math.round(st.size / 1048576) + ' MB).', 507);
  await fsp.mkdir(dir, { recursive: true, mode: 0o750 });
  const ext = path.extname(R0.nombre), tronco = R0.nombre.slice(0, R0.nombre.length - ext.length); let nombre = R0.nombre, n = 1;
  while (fs.existsSync(path.join(dir, nombre))) { n++; nombre = tronco + ' (' + n + ')' + ext; if (n > 500) throw new FlError('name', 'Hay demasiadas copias con ese nombre.', 409); }
  const dest = path.join(dir, nombre), tmp = dest + '.guardando-' + process.pid;
  try { await fsp.copyFile(src, tmp, fs.constants.COPYFILE_FICLONE); try { await fsp.utimes(tmp, st.atime, st.mtime); } catch { /* la fecha es un detalle */ } await fsp.rename(tmp, dest); }
  catch (e) { try { await fsp.unlink(tmp); } catch { /* no llegó a nacer */ } throw e; }
  try { if (typeof process.getuid === 'function' && process.getuid() === 0) { const ps = fs.statSync(projectRoot()); for (const d of [dir, dest]) fs.chownSync(d, ps.uid, ps.gid); } } catch { /* no hace falta */ }
  return { ya: false, item: await resuelve(dest, req) };
}

/** ¿la petición viene de la propia casa? (como la terminal: un navegador dice de dónde sale) */
export function deCasa(req) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const o = String(req.headers.origin || '');
  if (o) { try { return !!host && new URL(o).host.toLowerCase() === host; } catch { return false; } }
  const sfs = String(req.headers['sec-fetch-site'] || '').toLowerCase();
  return !sfs || sfs === 'same-origin' || sfs === 'none';
}

export default { RP_BUILD, TTL_S, MAX_REFS, clase, prohibido, normaliza, ubica, resuelve, resuelveVarias, deFuera, envia, guarda, deCasa };
