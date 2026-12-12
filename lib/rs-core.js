// lib/rs-core.js — 🐲 Bytgon · v211 (v212: + sendFile, md5File, siteDomain) · REDES 2 · piezas comunes (cuerpo de la petición, quién llama, direcciones, medios, HTTP)
// =====================================================================
// · readBody(req)        — el servidor propio de Bytgon NO rellena req.body (Vercel sí): las rutas de redes de la v38 leían req.body y en un
//                          servidor propio recibían SIEMPRE un cuerpo vacío → «network required» al guardar las credenciales (el «network
//                          error» del 18-nov-2026), y publicar o desconectar tampoco funcionaban. Aquí se lee de verdad.
// · whoCalls(req)        — el dueño (su sesión) o el propio servidor (el planificador, con su secreto interno). Antes estas rutas no pedían
//                          nada: cualquiera podía cambiar las credenciales o publicar en las redes conectadas.
// · publicBase(req)      — la dirección pública de esta instalación (para la «Redirect URI» y para los medios que una red descarga por URL).
// · resolveMedia()       — de «lo que el agente tiene» (un archivo del proyecto, /api/asset?path=…, o una URL) a archivo local + URL pública.
// · http()               — fetch con tiempo límite, JSON tolerante y errores legibles (sin tokens en el texto).
// Sin dependencias. Los servicios externos se pueden redirigir a un simulador con RS_SIM (solo para los bancos).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import _store from './rs-store.js';

export const RS_BUILD = '212.0';
const ROOT = () => path.resolve(process.env.BYTGON_PROJECT_ROOT || process.cwd());

/* ───────── direcciones de los servicios (un simulador las sustituye en los bancos: RS_SIM=http://127.0.0.1:puerto) ───────── */
export function svc(url) {
  const sim = process.env.RS_SIM; if (!sim) return url;
  try { const u = new URL(url); return sim.replace(/\/+$/, '') + '/' + u.host + u.pathname + u.search; } catch { return url; }
}

/* ───────── cuerpo de la petición ───────── */
export async function readBody(req, { limit = 2 * 1024 * 1024 } = {}) {
  let raw = null;
  if (req.body !== undefined && req.body !== null) {   /* Vercel u otro servidor que ya lo trae leído */
    if (typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
    raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
  } else {
    const chunks = []; let n = 0;
    try { for await (const c of req) { n += c.length; if (n > limit) { const e = new Error('La petición es demasiado grande.'); e.status = 413; throw e; } chunks.push(c); } }
    catch (e) { if (e && e.status) throw e; }
    raw = Buffer.concat(chunks).toString('utf8');
  }
  if (!raw || !raw.trim()) return {};
  const ct = String((req.headers && req.headers['content-type']) || '').toLowerCase();
  if (ct.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  try { const j = JSON.parse(raw); return j && typeof j === 'object' ? j : {}; }
  catch { const e = new Error('El cuerpo de la petición no es JSON válido.'); e.status = 400; throw e; }
}

/* ───────── quién llama ───────── */
function safeEq(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y); }
/** → { kind:'owner', email } | { kind:'internal' } · lanza (status 401) si no es ninguno de los dos. */
export async function whoCalls(req) {
  const got = req.headers && (req.headers['x-cron-secret'] || '');
  if (got) { let cs = process.env.CRON_SECRET || ''; if (!cs) { try { const dl = await import('./desktop-local.js'); const id = typeof dl.getLocalIdentity === 'function' ? dl.getLocalIdentity() : null; if (id && id.secret) cs = id.secret; } catch { /* sin identidad local */ } } if (cs && safeEq(got, cs)) return { kind: 'internal' }; }
  try { const { verifyFirebaseHeaderOrThrow } = await import('../api/_bytgon_auth.js'); const a = await verifyFirebaseHeaderOrThrow(req); return { kind: 'owner', email: a.email || '' }; }
  catch (e) { const err = new Error('Hace falta la sesión del dueño de esta instalación.'); err.status = 401; err.cause = e; throw err; }
}

/* ───────── respuestas ───────── */
export function sendJson(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }
export function sendHtml(res, status, html) { res.statusCode = status; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Frame-Options', 'DENY'); res.end(html); }
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ───────── la dirección pública de esta instalación ───────── */
const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?|0\.0\.0\.0|.*\.local$)/i;
/** La dirección con la que el mundo llega a esta instalación. Orden: la de ESTA petición si es pública → BYTGON_PUBLIC_URL → la última
 *  pública con la que el dueño abrió el panel (una llamada interna del planificador llega por 127.0.0.1 y no la sabe) → la de la petición. */
export function publicBase(req) {
  const h = req && req.headers ? String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() : '';
  const proto = req && req.headers ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() : '';
  const priv = !h || PRIVATE_HOST.test(h.replace(/:\d+$/, ''));
  const fromReq = h ? (proto || (priv ? 'http' : 'https')) + '://' + h : '';
  if (fromReq && !priv) return fromReq;
  const fixed = String(process.env.BYTGON_PUBLIC_URL || '').trim().replace(/\/+$/, ''); if (isPublicBase(fixed)) return fixed;
  let last = ''; try { last = String(_store.setting('public_base') || ''); } catch { last = ''; } if (isPublicBase(last)) return last;
  return fromReq || fixed || '';
}
/** Apunta la dirección pública cuando el dueño entra por ella (la usarán después las llamadas internas). */
export function rememberBase(req) { try { const h = req && req.headers ? String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim() : ''; if (!h || PRIVATE_HOST.test(h.replace(/:\d+$/, ''))) return; const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim(); const b = proto + '://' + h; if (isPublicBase(b)) _store.setSetting('public_base', b); } catch { /* opcional */ } }
export function isPublicBase(base) { try { const u = new URL(base); return u.protocol === 'https:' && !PRIVATE_HOST.test(u.hostname); } catch { return false; } }
export const redirectUri = (req) => publicBase(req) + '/api/social-oauth-callback';
/** El dominio principal de una dirección («m.ejemplo.com» → «ejemplo.com»; «tienda.ejemplo.co.uk» → «ejemplo.co.uk»): es lo que Google pide
 *  dar de alta como «dominio autorizado» antes de aceptar una dirección de retorno. Vacío si es localhost o una IP. Aproximación sin la
 *  lista pública de sufijos: cubre los dominios de dos niveles habituales (co.uk, com.es, com.mx, com.ar…). */
export function siteDomain(base) {
  try { const h = new URL(base).hostname.toLowerCase(); if (PRIVATE_HOST.test(h) || /^[\d.]+$/.test(h) || h.includes(':') || !h.includes('.')) return '';
    const p = h.split('.'); if (p.length <= 2) return h; const three = p[p.length - 1].length === 2 && /^(co|com|org|net|gob|gov|edu|ac|nom|ne|or|go)$/.test(p[p.length - 2]); return p.slice(three ? -3 : -2).join('.'); }
  catch { return ''; }
}

/* ───────── HTTP hacia las redes ───────── */
const redact = (s) => String(s || '').replace(/(access_token|client_secret|refresh_token|fb_exchange_token|code|password|token)=([^&\s"']{6,})/gi, '$1=…').replace(/\/bot\d+:[A-Za-z0-9_-]{20,}/g, '/bot…').replace(/(webhooks\/\d+\/)[A-Za-z0-9_.-]{20,}/g, '$1…').replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/g, 'Bearer …');
/** fetch con tiempo límite → { ok, status, json, text, headers } · nunca lanza por un 4xx/5xx; lanza (con texto limpio) si no hay red. */
export async function http(url, { method = 'GET', headers = {}, body, json, form, timeoutMs = 60000, duplex } = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  const h = { ...headers }; let b = body;
  if (json !== undefined) { b = JSON.stringify(json); if (!h['Content-Type'] && !h['content-type']) h['Content-Type'] = 'application/json; charset=UTF-8'; }
  if (form !== undefined) { b = new URLSearchParams(form).toString(); h['Content-Type'] = 'application/x-www-form-urlencoded'; }
  try {
    const r = await fetch(svc(url), { method, headers: h, body: b, signal: ctl.signal, redirect: 'follow', ...(duplex ? { duplex } : {}) });
    const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch { j = null; }
    return { ok: r.ok, status: r.status, json: j, text, headers: r.headers };
  } catch (e) {
    const aborted = ctl.signal.aborted; const err = new Error(aborted ? 'La red social tardó demasiado en contestar.' : 'No se pudo contactar con la red social (' + redact(String(e && (e.cause && e.cause.code || e.message) || e)).slice(0, 120) + ').'); err.network = true; throw err;
  } finally { clearTimeout(t); }
}
/** PUT/POST de un archivo entero por flujo (sin cargarlo en memoria) → { ok, status, json, text, headers } */
export async function sendFile(url, { method = 'PUT', headers = {}, file, timeoutMs = 30 * 60e3 }) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { const r = await fetch(svc(url), { method, headers: { 'Content-Length': String(file.size), ...headers }, body: fs.createReadStream(file.abs), duplex: 'half', signal: ctl.signal }); const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch { j = null; } return { ok: r.ok, status: r.status, json: j, text, headers: r.headers }; }
  catch (e) { throw fail(ctl.signal.aborted ? 'La subida del archivo tardó demasiado.' : 'Se cortó la subida del archivo.', { hint: 'Comprueba la conexión e inténtalo de nuevo.', status: 502 }); }
  finally { clearTimeout(t); }
}
/** MD5 de un archivo, leyéndolo por flujo (lo pide el almacén de Composio para comprobar la subida). */
export function md5File(abs) { return new Promise((resolve, reject) => { const h = crypto.createHash('md5'); fs.createReadStream(abs).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex'))); }); }
/** El motivo que da una red, en una frase y sin credenciales. */
export function why(r) {
  const j = r && r.json; let m = '';
  if (j) { const e = j.error; m = (e && typeof e === 'object' ? (e.error_user_msg || e.message || e.error_description || e.code) : (typeof e === 'string' ? e : '')) || j.error_description || j.message || j.description || j.detail || (Array.isArray(j.errors) && j.errors[0] && (j.errors[0].message || j.errors[0].detail)) || j.title || ''; if (m && typeof m !== 'string') m = JSON.stringify(m); }
  if (!m) m = String((r && r.text) || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
  return redact(m || ('HTTP ' + (r && r.status))).slice(0, 300);
}
/** Error para el usuario: qué ha pasado + (si se sabe) qué hacer. */
export function fail(message, { hint = '', status = 400, code = '' } = {}) { const e = new Error(message + (hint ? ' ' + hint : '')); e.status = status; e.userFacing = true; if (code) e.code = code; if (hint) e.hint = hint; return e; }

/* ───────── medios ───────── */
const MIME = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
export const extOf = (p) => { const m = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(String(p || '')); return m ? m[1].toLowerCase() : ''; };
export const mimeOf = (p) => MIME[extOf(p)] || 'application/octet-stream';
export const kindOfMedia = (p, hint = '') => { const h = String(hint || '').toLowerCase(); if (/^(video|reel|short|story_video)$/.test(h)) return 'video'; if (/^(image|photo|story)$/.test(h)) return 'image'; const m = mimeOf(p); return m.startsWith('video/') ? 'video' : m.startsWith('image/') ? 'image' : (h === 'text' ? 'text' : 'video'); };
/* solo se leen del disco archivos del PROYECTO, en las carpetas de medios (las mismas que /api/asset) */
const LOCAL_OK = ['assets/', 'music/', '.bytgon-video/', 'images/', 'videos/', 'memory/avatars/', 'memory/avatar/'];
function localPathOf(ref, base = '') {
  let rel = null; const s = String(ref || '').trim(); if (!s) return null;
  /* una URL completa solo se toma por archivo de ESTE equipo si apunta a esta instalación (su dirección pública o 127.0.0.1) */
  if (/^https?:\/\//i.test(s)) { try { const u = new URL(s); let mine = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname); for (const b of [base, process.env.BYTGON_PUBLIC_URL || '', (() => { try { return String(_store.setting('public_base') || ''); } catch { return ''; } })()]) { try { if (b && new URL(b).host === u.host) mine = true; } catch { /* no es una dirección */ } } if (mine && u.pathname === '/api/asset' && u.searchParams.get('path')) rel = u.searchParams.get('path'); else return null; } catch { return null; } }
  else if (s.startsWith('/api/asset?')) { try { rel = new URL(s, 'http://x').searchParams.get('path'); } catch { return null; } }
  else rel = s.replace(/^\/+/, '');
  if (!rel || rel.includes('..') || rel.includes('\0') || !LOCAL_OK.some((p) => rel.startsWith(p))) return null;
  const abs = path.resolve(ROOT(), rel); if (!abs.startsWith(ROOT() + path.sep)) return null;
  try { const st = fs.statSync(abs); if (!st.isFile()) return null; return { abs, rel, size: st.size }; } catch { return null; }
}
/**
 * media_url (archivo del proyecto, /api/asset?path=…, o URL) → { kind, mime, name, local?: {abs, size}, url?, publicUrl? }
 *  · local      → se puede subir en binario (YouTube, Facebook, TikTok, X, LinkedIn, Bluesky, Mastodon, Telegram, Discord)
 *  · publicUrl  → una dirección https que la red puede descargar (Instagram y Threads SOLO aceptan esto)
 */
export function resolveMedia(media_url, { media_type = '', base = '' } = {}) {
  const s = String(media_url || '').trim(); if (!s) return null;
  const loc = localPathOf(s, base); const kind = kindOfMedia(loc ? loc.rel : s, media_type);
  const out = { kind, mime: mimeOf(loc ? loc.rel : s), name: path.basename((loc ? loc.rel : s).split('?')[0]) || 'archivo' };
  if (loc) { out.local = { abs: loc.abs, size: loc.size, rel: loc.rel }; if (isPublicBase(base)) out.publicUrl = base.replace(/\/+$/, '') + '/api/asset?path=' + encodeURIComponent(loc.rel); }
  else if (/^https?:\/\//i.test(s)) { out.url = s; try { const u = new URL(s); if (u.protocol === 'https:' && !PRIVATE_HOST.test(u.hostname)) out.publicUrl = s; } catch { /* no es una URL */ } }
  else throw fail('No encuentro el archivo «' + s.slice(0, 120) + '».', { hint: 'Pásame una URL https o un archivo de assets/ del proyecto.' });
  return out;
}
/** Asegura un archivo local: si el medio es una URL, lo descarga a una carpeta temporal (por flujo, con tope). Devuelve { abs, size, mime, tmp }. */
export async function ensureLocal(media, { maxBytes = 2 * 1024 * 1024 * 1024 } = {}) {
  if (media.local) return { abs: media.local.abs, size: media.local.size, mime: media.mime, tmp: false };
  if (!media.url) throw fail('No hay archivo que subir.');
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15 * 60e3);
  try {
    const r = await fetch(svc(media.url), { signal: ctl.signal, redirect: 'follow' });
    if (!r.ok || !r.body) throw fail('No se pudo descargar el archivo (' + r.status + ').', { hint: 'Comprueba que la dirección es pública.' });
    const len = Number(r.headers.get('content-length')) || 0; if (len > maxBytes) throw fail('El archivo es demasiado grande para esta red.');
    const ct = String(r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bytgon-redes-')); const abs = path.join(dir, media.name || 'archivo');
    let n = 0; const { Transform } = await import('node:stream'); const cap = new Transform({ transform(c, _e, cb) { n += c.length; if (n > maxBytes) return cb(new Error('demasiado grande')); cb(null, c); } });
    await pipeline(Readable.fromWeb(r.body), cap, fs.createWriteStream(abs));
    return { abs, size: n, mime: (ct && !/octet-stream/.test(ct)) ? ct : media.mime, tmp: true, dir };
  } catch (e) { if (e && e.userFacing) throw e; throw fail('No se pudo descargar el archivo para subirlo.', { hint: 'Comprueba la dirección.' }); }
  finally { clearTimeout(t); }
}
export function dropTmp(f) { try { if (f && f.tmp && f.dir) fs.rmSync(f.dir, { recursive: true, force: true }); } catch { /* temporal */ } }
/** Lee un trozo de un archivo (para subidas por partes). */
export async function readChunk(abs, start, length) { const fh = await fs.promises.open(abs, 'r'); try { const buf = Buffer.alloc(length); const { bytesRead } = await fh.read(buf, 0, length, start); return bytesRead === length ? buf : buf.subarray(0, bytesRead); } finally { await fh.close(); } }
/** multipart/form-data a mano (campos + un archivo), sin cargar dependencias. Archivos pequeños/medios (se arma en memoria). */
export function multipart(fields, fileField) {
  const boundary = '----bytgon' + crypto.randomBytes(12).toString('hex'); const parts = [];
  for (const [k, v] of Object.entries(fields || {})) { if (v === undefined || v === null) continue; parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${typeof v === 'object' ? JSON.stringify(v) : String(v)}\r\n`)); }
  if (fileField) { parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField.name}"; filename="${String(fileField.filename || 'archivo').replace(/["\r\n]/g, '')}"\r\nContent-Type: ${fileField.mime || 'application/octet-stream'}\r\n\r\n`)); parts.push(fileField.data); parts.push(Buffer.from('\r\n')); }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: 'multipart/form-data; boundary=' + boundary };
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export default { RS_BUILD, svc, readBody, whoCalls, sendJson, sendHtml, esc, publicBase, rememberBase, isPublicBase, redirectUri, siteDomain, sendFile, md5File, http, why, fail, extOf, mimeOf, kindOfMedia, resolveMedia, ensureLocal, dropTmp, readChunk, multipart, sleep };
