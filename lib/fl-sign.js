// lib/fl-sign.js — v218 · FILES LAB 2: pases firmados para lo que el navegador pide sin cabeceras (<img>, <video>, descargas)
// =====================================================================================================================
// Una etiqueta <img> o <video> no puede mandar «Authorization». El servidor entrega al dueño, dentro de una respuesta ya
// autenticada, un PASE de lectura de vida corta: `<caduca>.<firma>` (HMAC-SHA256 con un secreto local). Las rutas de lectura
// (`raw`, `thumb`) aceptan ese pase en `&tk=`. Vale 12 horas, solo para leer, y deja de valer si se borra el secreto.
// El secreto vive en data/files/secret.key (0600; fuera de git y de las semillas): nace solo la primera vez.
// =====================================================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataDir } from './fl-paths.js';

const TTL_S = 12 * 3600;
let _secret = null;
function secret() {
  if (_secret) return _secret;
  const f = path.join(dataDir(), 'secret.key');
  try { const s = fs.readFileSync(f, 'utf8').trim(); if (/^[0-9a-f]{64}$/.test(s)) { _secret = s; return s; } } catch { /* aún no existe */ }
  const s = crypto.randomBytes(32).toString('hex'); fs.mkdirSync(path.dirname(f), { recursive: true });
  try { fs.writeFileSync(f, s + '\n', { mode: 0o600, flag: 'wx' }); _secret = s; }
  catch { try { _secret = fs.readFileSync(f, 'utf8').trim(); } catch { _secret = s; } }   /* otro proceso lo creó a la vez */
  return _secret;
}
const mac = (scope, exp) => crypto.createHmac('sha256', secret()).update(scope + '|' + exp).digest('base64url').slice(0, 32);

/** Un pase para `scope` (p. ej. 'read') que caduca en `ttl` segundos. */
export function sign(scope = 'read', ttl = TTL_S) { const exp = Math.floor(Date.now() / 1000) + Math.max(30, Math.min(7 * 86400, ttl)); return exp + '.' + mac(scope, exp); }
/** ¿Vale este pase para `scope`? */
export function verify(token, scope = 'read') {
  const m = /^(\d{9,11})\.([A-Za-z0-9_-]{32})$/.exec(String(token || '')); if (!m) return false;
  const exp = Number(m[1]); if (!(exp > Date.now() / 1000)) return false;
  const want = Buffer.from(mac(scope, exp)), got = Buffer.from(m[2]);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}
export default { sign, verify };
