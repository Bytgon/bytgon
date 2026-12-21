// lib/cx-slim.js — v277 · CONVERSACIONES 3: lo pesado de una conversación va a un archivo (y nada se pierde)
// =====================================================================================================================
// Por qué: el resultado de una herramienta podía llevar DENTRO, en base64, la imagen generada (`images[].data_url`, ~2 MB) y las
// imágenes de referencia (`options_used.input_references[]`, ~2 MB cada una). Con unas cuantas, la conversación pesaba decenas de
// megas (medido el 21-dic-2026 en la central: 99, 75, 54 y 40 MB) → cada guardado reescribía todo eso, cada sondeo del panel lo
// volvía a bajar y abrirla tardaba o no acababa.
//
// Qué hace este módulo:
//   · GUARDAR (`store`)     un binario pasa a data/conv-media/<aa>/<sha256>.<ext> (por su huella: lo repetido ocupa una vez) y en la
//                           conversación queda una REFERENCIA: { h, ext, mime, bytes } en `data_ref`, o la cadena
//                           «bytgon-media:<sha256>.<ext>» donde había una cadena suelta (una lista de referencias).
//   · ADELGAZAR (`slimDeep`) recorre un valor y cambia por su referencia toda dirección `data:…;base64,` grande y los campos de
//                           base64 conocidos. No toca nada más. Las direcciones que este servidor entregó al hidratar vuelven a su
//                           referencia (el navegador devuelve lo que recibió).
//   · HIDRATAR (`hydrate`)  al ENTREGAR una conversación, cada referencia lleva una dirección que el panel puede pintar
//                           (/api/conversaciones?action=media&h=…&tk=<pase de lectura>), en `preview` o en el sitio de la cadena.
//   · LEER (`readJsonSlim`) un archivo grande se adelgaza SIN cargarlo como texto ni analizarlo entero: se buscan los literales
//                           `"data:…;base64,…"` en los bytes, se guardan y se sustituyen; lo que queda (uno o dos megas) sí se analiza.
// Los archivos de data/conv-media son datos del dueño (sus imágenes): no se borran solos, no viajan en semillas ni actualizaciones.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SLIM_BUILD = '277.0';
export const MARK = 'bytgon-media:';
export const MEDIA_PATH = '/api/conversaciones?action=media&h=';
const MIN = 131072;                                 // solo lo PESADO (≥ 128 KB en base64): una imagen generada o de referencia. Un adjunto pequeño del
                                                    // usuario (el panel los guarda dentro hasta 90 KB y los reenvía al modelo tal cual) no se toca
const BIG_FILE = 1024 * 1024;                       // a partir de 1 MB un archivo se lee «por bytes»
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const mediaDir = (root = ROOT()) => path.join(root, 'data', 'conv-media');

const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'weba',
  'audio/flac': 'flac', 'audio/mp4': 'm4a', 'application/pdf': 'pdf', 'application/json': 'json', 'text/plain': 'txt', 'model/gltf-binary': 'glb', 'application/zip': 'zip' };
const MIME = {}; for (const [m, e] of Object.entries(EXT)) if (!MIME[e]) MIME[e] = m; MIME.bin = 'application/octet-stream';
export const mimeOfExt = (ext) => MIME[String(ext || '').toLowerCase()] || 'application/octet-stream';
const RX_REF = /^[0-9a-f]{64}$/, RX_EXT = /^[a-z0-9]{1,5}$/;
const RX_MARK = /^bytgon-media:([0-9a-f]{64})\.([a-z0-9]{1,5})$/;
const RX_DATA = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[a-z0-9=._-]+)*;base64,/i;
const RX_OURS = /^\/api\/conversaciones\?action=media&h=([0-9a-f]{64})\.([a-z0-9]{1,5})(?:&|$)/;
const B64_KEYS = { base64: 'data_ref', b64_json: 'data_ref', image_base64: 'data_ref', _image_data_url: 'data_ref', audio_base64: 'audio_ref', stdout_base64: 'stdout_ref' };

/** El tipo de un binario por sus primeros bytes (cuando no viene dicho). */
export function sniff(b) {
  if (!b || b.length < 12) return 'application/octet-stream';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WAVE') return 'audio/wav';
  if (b.toString('latin1', 0, 4) === '%PDF') return 'application/pdf';
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'video/mp4';
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'video/webm';
  if (b.toString('latin1', 0, 4) === 'OggS') return 'audio/ogg';
  if (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (b.toString('latin1', 0, 4) === 'glTF') return 'model/gltf-binary';
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) return 'application/zip';
  return 'application/octet-stream';
}

let _owner;
function chownLike(p, root) {
  try {
    if (typeof process.getuid !== 'function' || process.getuid() !== 0) return;
    if (_owner === undefined) { try { const st = fs.statSync(root); _owner = st.uid === 0 ? null : { uid: st.uid, gid: st.gid }; } catch { _owner = null; } }
    if (_owner) fs.chownSync(p, _owner.uid, _owner.gid);
  } catch { /* el dueño es una cortesía */ }
}
function ensureDir(dir, root) { if (fs.existsSync(dir)) return; fs.mkdirSync(path.dirname(dir), { recursive: true }); if (!fs.existsSync(dir)) { fs.mkdirSync(dir, { recursive: true }); } chownLike(path.dirname(dir), root); chownLike(dir, root); }

/** Ruta en disco de una referencia (o null si no es una referencia bien formada). */
export function fileOf(h, ext, root = ROOT()) { if (!RX_REF.test(String(h)) || !RX_EXT.test(String(ext))) return null; return path.join(mediaDir(root), h.slice(0, 2), h + '.' + ext); }

/** Guarda un binario por su huella. Devuelve la referencia { h, ext, mime, bytes }. Lo que ya está no se vuelve a escribir. */
export function store(buf, mime = '', { root = ROOT() } = {}) {
  if (!Buffer.isBuffer(buf) || !buf.length) return null;
  let m = String(mime || '').toLowerCase().split(';')[0].trim(); if (!EXT[m]) { const s = sniff(buf); m = EXT[s] ? s : (m || s); }
  const ext = EXT[m] || 'bin'; const h = crypto.createHash('sha256').update(buf).digest('hex'); const abs = fileOf(h, ext, root);
  let have = false; try { have = fs.statSync(abs).size === buf.length; } catch { have = false; }
  if (!have) {
    ensureDir(path.dirname(abs), root);
    const tmp = abs + '.tmp-' + process.pid + '-' + crypto.randomBytes(3).toString('hex');
    fs.writeFileSync(tmp, buf, { mode: 0o644 }); fs.renameSync(tmp, abs); chownLike(abs, root);
  }
  return { h, ext, mime: EXT[m] ? m : mimeOfExt(ext), bytes: buf.length };
}
export const marker = (ref) => MARK + ref.h + '.' + ref.ext;
/** «bytgon-media:<huella>.<ext>» → { h, ext, mime } (o null). */
export function parseMarker(s) { const m = typeof s === 'string' && s.length < 90 ? RX_MARK.exec(s) : null; return m ? { h: m[1], ext: m[2], mime: mimeOfExt(m[2]) } : null; }
/** Una dirección de las que entrega este servidor al hidratar → su referencia (o null). */
export function parseOurs(s) { const m = typeof s === 'string' && s.length < 260 ? RX_OURS.exec(s) : null; return m ? { h: m[1], ext: m[2], mime: mimeOfExt(m[2]) } : null; }
export const mediaUrl = (ref, tk = '') => MEDIA_PATH + ref.h + '.' + ref.ext + (tk ? '&tk=' + encodeURIComponent(tk) : '');
const isRef = (o) => !!o && typeof o === 'object' && RX_REF.test(String(o.h || '')) && RX_EXT.test(String(o.ext || ''));

function fromDataUrl(s, st, root) {
  const m = RX_DATA.exec(s.slice(0, 160)); if (!m) return null;
  let buf; try { buf = Buffer.from(s.slice(m[0].length), 'base64'); } catch { return null; }
  if (!buf.length) return null;
  const ref = store(buf, m[1], { root }); if (ref && st) { st.n++; st.bytes += s.length; } return ref;
}
const looksB64 = (s) => s.length >= MIN && /^[A-Za-z0-9+/=\s]+$/.test(s.slice(0, 400)) && /^[A-Za-z0-9+/=\s]+$/.test(s.slice(-200));

/**
 * ADELGAZAR: devuelve una copia de `v` sin binario dentro (cada uno, en su archivo). No cambia `v`.
 * `st` (opcional) acumula { n: binarios sacados, bytes: caracteres que ocupaban }.
 */
export function slimDeep(v, st = null, { root = ROOT(), depth = 0 } = {}) {
  if (v == null) return v;
  if (typeof v === 'string') {
    if (v.length >= MIN && v.charCodeAt(0) === 100 /* d */ && v.startsWith('data:')) { const ref = fromDataUrl(v, st, root); return ref ? marker(ref) : v; }
    if (v.charCodeAt(0) === 47 /* / */) { const o = parseOurs(v); if (o) return marker(o); }
    return v;
  }
  if (typeof v !== 'object' || depth > 40) return v;
  if (Array.isArray(v)) { let same = true; const out = v.map((x) => { const y = slimDeep(x, st, { root, depth: depth + 1 }); if (y !== x) same = false; return y; }); return same ? v : out; }
  let out = null; const put = (k, val) => { if (!out) out = { ...v }; if (val === undefined) delete out[k]; else out[k] = val; };
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (k === 'attachments') continue;   /* los adjuntos del usuario viajan como están (el panel reenvía su `data_url` al modelo) */
    if (typeof x === 'string') {
      if (k === 'data_url' || B64_KEYS[k]) {
        const campo = k === 'data_url' ? 'data_ref' : B64_KEYS[k]; let ref = parseMarker(x) || parseOurs(x);
        if (!ref && x.length >= MIN) {
          if (x.startsWith('data:')) ref = fromDataUrl(x, st, root);
          else if (k !== 'data_url' && looksB64(x)) { let buf = null; try { buf = Buffer.from(x, 'base64'); } catch { buf = null; } if (buf && buf.length) { ref = store(buf, String(v.mime || v.mime_type || v.media_type || ''), { root }); if (ref && st) { st.n++; st.bytes += x.length; } } }
        }
        if (ref) { put(k, undefined); if (!isRef(v[campo]) && !(out && isRef(out[campo]))) put(campo, { h: ref.h, ext: ref.ext, mime: ref.mime, ...(ref.bytes ? { bytes: ref.bytes } : {}), ...(k !== 'data_url' ? { de: k } : {}) }); continue; }   /* `de` = el campo de origen, si no era `data_url` */
        continue;
      }
      if (k === 'preview' && parseOurs(x)) { put(k, undefined); continue; }   /* la dirección que se entregó al hidratar: se rehace cada vez */
      const y = slimDeep(x, st, { root, depth: depth + 1 }); if (y !== x) put(k, y);
    } else if (x && typeof x === 'object') { const y = slimDeep(x, st, { root, depth: depth + 1 }); if (y !== x) put(k, y); }
  }
  return out || v;
}
/** Adelgaza una lista de mensajes. Devuelve { list, n, bytes } (list === la misma si no había nada que sacar). */
export function slimMessages(msgs, { root = ROOT() } = {}) {
  const st = { n: 0, bytes: 0 }; if (!Array.isArray(msgs)) return { list: msgs, ...st };
  let same = true; const list = msgs.map((m) => { const y = slimDeep(m, st, { root }); if (y !== m) same = false; return y; });
  return { list: same ? msgs : list, n: st.n, bytes: st.bytes };
}
/** ¿Lleva este valor alguna referencia a un archivo guardado? (para no cambiar un mensaje que la tiene por otro que no) */
export function hasRefs(v, depth = 0) {
  if (v == null || depth > 40) return false;
  if (typeof v === 'string') return v.length < 90 && v.startsWith(MARK);
  if (typeof v !== 'object') return false;
  if (Array.isArray(v)) { for (const x of v) if (hasRefs(x, depth + 1)) return true; return false; }
  for (const k of Object.keys(v)) { if (k.endsWith('_ref') && isRef(v[k])) return true; if (hasRefs(v[k], depth + 1)) return true; }
  return false;
}

/**
 * HIDRATAR: copia de `v` en la que cada referencia lleva una dirección que el panel puede pintar. `tk` = pase de lectura (lib/fl-sign.js).
 * · objeto con `data_ref` → `preview` (si no trae otra; `data_url` NO se rellena: el panel lo trata como datos, no como dirección)
 * · cadena «bytgon-media:…» → la dirección
 * · resultado con `images[0]` referenciada y sin imagen propia → `preview` con la primera (la tarjeta de una sola imagen mira ahí).
 */
export function hydrate(v, tk = '', depth = 0) {
  if (v == null) return v;
  if (typeof v === 'string') { if (v.length < 90 && v.startsWith(MARK)) { const r = parseMarker(v); return r ? mediaUrl(r, tk) : v; } return v; }
  if (typeof v !== 'object' || depth > 40) return v;
  if (Array.isArray(v)) { let same = true; const out = v.map((x) => { const y = hydrate(x, tk, depth + 1); if (y !== x) same = false; return y; }); return same ? v : out; }
  let out = null; const put = (k, val) => { if (!out) out = { ...v }; out[k] = val; };
  for (const k of Object.keys(v)) { const x = v[k]; if (x && (typeof x === 'object' || typeof x === 'string')) { const y = hydrate(x, tk, depth + 1); if (y !== x) put(k, y); } }
  if (isRef(v.data_ref) && !(typeof v.preview === 'string' && v.preview && !parseOurs(v.preview))) put('preview', mediaUrl(v.data_ref, tk));
  const im = Array.isArray(v.images) ? v.images[0] : null;
  if (im && isRef(im.data_ref) && !isRef(v.data_ref) && !v.data_url && !v.repo_path && !v.saved_as && !(typeof v.preview === 'string' && v.preview && !parseOurs(v.preview))) put('preview', mediaUrl(im.data_ref, tk));
  return out || v;
}
export function hydrateMessages(msgs, tk = '') { if (!Array.isArray(msgs)) return msgs; return msgs.map((m) => hydrate(m, tk)); }

/**
 * LEER un JSON que puede ser enorme por llevar binario dentro. Devuelve { json, heavy, n, bytes, size } (json = null si no se pudo).
 * Un archivo grande no se analiza entero: los literales "data:…;base64,…" se guardan como archivos y se cambian, en los bytes, por su
 * referencia; lo que queda es pequeño. El archivo NO se modifica. Con `soloLeer` no se guarda nada: el binario solo se salta
 * (para quien quiere contar mensajes o leer títulos, como el catálogo).
 */
export function readJsonSlim(abs, { root = ROOT(), bigFile = BIG_FILE, soloLeer = false } = {}) {
  let b; try { b = fs.readFileSync(abs); } catch { return { json: null, heavy: false, n: 0, bytes: 0, size: 0 }; }
  const size = b.length; let text, n = 0, bytes = 0;
  if (size >= bigFile) {
    const NEEDLE = Buffer.from('"data:'); const parts = []; let pos = 0, last = 0, i;
    while ((i = b.indexOf(NEEDLE, pos)) !== -1) {
      const m = RX_DATA.exec(b.toString('latin1', i + 1, Math.min(b.length, i + 161)));
      if (!m) { pos = i + NEEDLE.length; continue; }
      const start = i + 1 + m[0].length; const end = b.indexOf(0x22, start); if (end === -1) break;
      const bs = b.indexOf(0x5c, start);
      if (end - start < MIN || (bs !== -1 && bs < end)) { pos = end + 1; continue; }   /* pequeño, o con escapes (no es base64 limpio): se deja al análisis normal */
      if (soloLeer) { parts.push(b.subarray(last, i), Buffer.from('"[binario]"', 'utf8')); last = end + 1; pos = end + 1; n++; bytes += end - i; continue; }   /* solo mirar: se salta sin guardarlo */
      /* ¿es un adjunto del usuario? (su objeto lleva «kind» delante): esos no se tocan */
      { const desde = Math.max(last, i - 700), llave = b.lastIndexOf(0x7b, i); if (llave >= desde && b.toString('latin1', llave, i).includes('"kind"')) { pos = end + 1; continue; } }
      let buf = null; try { buf = Buffer.from(b.toString('latin1', start, end), 'base64'); } catch { buf = null; }
      const ref = buf && buf.length ? store(buf, m[1], { root }) : null;
      if (!ref) { pos = end + 1; continue; }
      parts.push(b.subarray(last, i), Buffer.from(JSON.stringify(marker(ref)), 'utf8')); last = end + 1; pos = end + 1; n++; bytes += end - i;
    }
    if (n) { parts.push(b.subarray(last)); text = Buffer.concat(parts).toString('utf8'); } else text = b.toString('utf8');
  } else text = b.toString('utf8');
  b = null;
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  text = null;
  if (!soloLeer && json && typeof json === 'object') { const st = { n: 0, bytes: 0 }; const y = slimDeep(json, st, { root }); n += st.n; bytes += st.bytes; json = y; }
  return { json, heavy: n > 0, n, bytes, size };
}

/** Cuánto hay guardado: { files, bytes } (recorre la carpeta; para el estado, no para cada petición). */
export function mediaStats(root = ROOT()) {
  let files = 0, bytes = 0; const base = mediaDir(root); let dirs = [];
  try { dirs = fs.readdirSync(base); } catch { return { files, bytes }; }
  for (const d of dirs) { let fl = []; try { fl = fs.readdirSync(path.join(base, d)); } catch { continue; } for (const f of fl) { if (f.includes('.tmp-')) continue; try { bytes += fs.statSync(path.join(base, d, f)).size; files++; } catch { /* se fue */ } } }
  return { files, bytes };
}

export default { SLIM_BUILD, MARK, MEDIA_PATH, mediaDir, mimeOfExt, sniff, fileOf, store, marker, parseMarker, parseOurs, mediaUrl, slimDeep, slimMessages, hasRefs, hydrate, hydrateMessages, readJsonSlim, mediaStats };
