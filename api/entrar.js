// /api/entrar.js — v222 · LA PUERTA DE ENTRADA: emparejar otro aparato con un código de un solo uso (QR o enlace)
// =====================================================================================================================
// El dueño, ya dentro, pide un código; lo enseña como QR (o lo manda como enlace) y el otro aparato —su teléfono, otro ordenador— lo
// abre y queda dentro con su propio pase, sin escribir correo ni contraseña. Manejador NUEVO: funciona recién instalado, sin
// reiniciar, y solo usa de lib/owner-store.js lo que ya exportaba.
//   POST { action:'pair-create', label? }   (dueño) → { ok, id, path, url, short, where, expires_in }   crea el código (anula los pendientes)
//   GET  ?action=pair-status&id=<id>        (dueño) → { ok, state: 'pending'|'used'|'expired', device? }
//   POST { action:'pair-cancel' }           (dueño) → { ok }                                 anula los pendientes
//   POST { action:'pair-redeem', code }     (cualquiera con el código) → { ok, next, device_token, device } + las cookies del pase
// El enlace que se enseña es /pase.html#par=<código>: el código va en el FRAGMENTO, que no viaja al servidor ni queda en sus
// registros, y se canjea con un POST cuando la persona pulsa «Entrar» en esa página. Con un GET lo habría gastado el primer bot de
// «vista previa» (WhatsApp, Telegram, el correo) que abriese el enlace.
// Reglas:
//   · el código son 24 bytes al azar, vale UNA vez y caduca a los 3 minutos; solo se guarda su huella, y en memoria;
//   · con él va un CÓDIGO CORTO (8 letras y cifras sin las confusas, ~39 bits) para escribirlo a mano en un aparato sin cámara:
//     mismo uso único y misma caducidad; a los 200 canjes fallidos con un código vivo —vengan de donde vengan— se anula;
//   · solo lo crea el dueño (su pase, su sesión local o el propio equipo); con «solo Google» activado no se emparejan aparatos;
//   · canjear añade un dispositivo nuevo a la lista del pase (se ve y se puede quitar) y queda apuntado en la actividad;
//   · un código que no vale y uno caducado contestan lo mismo;
//   · pedido desde el propio equipo (http://127.0.0.1…), el enlace lleva la dirección de ESE equipo en la red (o BYTGON_PUBLIC_URL):
//     un enlace a 127.0.0.1 no le sirve al teléfono.
// =====================================================================================================================
import crypto from 'node:crypto';
import os from 'node:os';
import { isVercel } from '../lib/vps-detect.js';
import { isTrustedLocal } from './_setup-auth.js';
import { loadOwners, saveOwners, addDevice, isOwnerRequest, buildDeviceCookies, clientIp, logEvent } from '../lib/owner-store.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };
export const ENTRAR_BUILD = '222.0';
const TTL_MS = 3 * 60 * 1000;
const PENDING = new Map();   /* huella del código → { id, exp, label, by, used, device } (los usados se guardan 10 min para poder decir «ya está») */
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const sweep = () => { const now = Date.now(); for (const [k, v] of PENDING) if (now > v.exp + 10 * 60 * 1000) PENDING.delete(k); };
/* el código corto: 8 símbolos de un alfabeto sin I, L, O, U, 0 ni 1 (no se confunden al leerlos o dictarlos) */
const SHORT_ABC = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const SHORT_RX = /^[ABCDEFGHJKMNPQRSTVWXYZ23456789]{8}$/;
function shortCode() { let out = ''; while (out.length < 8) { const b = crypto.randomBytes(16); for (const x of b) { if (x < 240 && out.length < 8) out += SHORT_ABC[x % 30]; } } return out; }   /* 240 = 8 × 30: sin sesgo */
const normShort = (v) => String(v || '').toUpperCase().replace(/[\s-]/g, '');
let globalBad = 0;   /* canjes fallidos desde que se creó el último código: a los 200, los pendientes se anulan */

function isHttps(req) { const h = (req.headers && req.headers['x-forwarded-proto']) || ''; if (String(h).split(',')[0].trim() === 'https') return true; return !!(req.socket && req.socket.encrypted); }
function hostOf(req) { return String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim(); }
function selfOrigin(req) { return (isHttps(req) ? 'https' : 'http') + '://' + hostOf(req); }
const isLoopHost = (h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(h || ''));
/** Para emparejar desde el propio equipo: por dónde llega a él OTRO aparato (la dirección pública si está escrita; si no, la de la red local). */
function outsideBase(req) {
  const pub = String(process.env.BYTGON_PUBLIC_URL || '').trim().replace(/\/+$/, ''); if (/^https?:\/\/[^/\s]+$/i.test(pub) && !isLoopHost(pub.replace(/^https?:\/\//i, ''))) return pub;
  const port = hostOf(req).split(':')[1] || String(process.env.PORT || '4000');
  try { for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a && (a.family === 'IPv4' || a.family === 4) && !a.internal) return 'http://' + a.address + ':' + port; } catch { /* sin red */ }
  return '';
}
function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-entrar-build', ENTRAR_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try { const chunks = []; let n = 0; for await (const c of req) { n += c.length; if (n > 16384) return {}; chunks.push(c); } const raw = Buffer.concat(chunks).toString('utf8'); const j = raw ? JSON.parse(raw) : {}; return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}
/** ¿Es el dueño? Su pase (cookie o cabecera), el propio equipo, o la sesión local del panel (Authorization: Bearer …). */
async function ownerOf(req, data) {
  if (isTrustedLocal(req)) return { ok: true, via: 'local' };
  const o = isOwnerRequest(data, req); if (o.ok) return o;
  if (/^Bearer\s+\S+/i.test(String((req.headers && req.headers.authorization) || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return { ok: true, via: 'session' }; } catch { /* no es el dueño */ } }
  return { ok: false };
}
/* qué aparato es, dicho en corto, para la lista de dispositivos */
function deviceName(ua) { const u = String(ua || ''); const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac OS X|Macintosh/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : /Linux/.test(u) ? 'Linux' : ''; const br = /Edg\//.test(u) ? 'Edge' : /Firefox\//.test(u) ? 'Firefox' : /Chrome\//.test(u) ? 'Chrome' : /Safari\//.test(u) ? 'Safari' : ''; return [os, br].filter(Boolean).join(' · ') || 'Otro aparato'; }
const safeNext = (v) => { const s = String(v || ''); return /^\/[^\/\\]/.test(s) && s.length < 300 ? s : '/admin.html'; };   /* /admin.html a secas = la entrada de la casa (Inicio o chat, según la preferencia) */
const GONE = { ok: false, code: 'expired', error: 'Este código ya no vale: ha caducado o ya se usó. Pide otro en el aparato donde ya tienes tu Bytgon abierto.' };

/* freno a los canjes fallidos por IP (el código es imposible de adivinar; esto solo evita ruido) */
const BAD = new Map();
function badHit(ip) { const now = Date.now(); const r = BAD.get(ip) || { n: 0, t: now }; if (now - r.t > 60000) { r.n = 0; r.t = now; } r.n++; BAD.set(ip, r); if (BAD.size > 2000) for (const [k, v] of BAD) if (now - v.t > 60000) BAD.delete(k); return r.n; }

export default async function handler(req, res) {
  if (isVercel()) return json(res, 404, { ok: false, error: 'no disponible en este despliegue' });
  const q = req.query || {};
  try {
    const data = loadOwners(); const owner = await ownerOf(req, data);
    if (req.method === 'GET') {
      const action = String(q.action || '');
      if (action === 'pair-status') {
        if (!owner.ok) return json(res, 401, { ok: false, error: 'solo el dueño' });
        sweep(); const rec = [...PENDING.values()].find((r) => r.id === String(q.id || ''));
        if (!rec) return json(res, 200, { ok: true, state: 'expired' });
        return json(res, 200, { ok: true, state: rec.used ? 'used' : (Date.now() > rec.exp ? 'expired' : 'pending'), device: rec.used ? rec.device : undefined, expires_in: Math.max(0, Math.round((rec.exp - Date.now()) / 1000)) });
      }
      return json(res, 200, { ok: true, build: ENTRAR_BUILD });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
    const body = await readBody(req); const action = String(body.action || q.action || '');

    /* ───────────── canjear (el otro aparato, cuando la persona pulsa «Entrar») ───────────── */
    if (action === 'pair-redeem') {
      const code = String(body.code || ''); const ip = clientIp(req); sweep();
      if (owner.ok && owner.device) return json(res, 200, { ok: true, already: true, next: '/admin.html' });   /* este aparato ya tiene pase: no se gasta el código */
      if (badHit(ip) > 30) return json(res, 429, { ok: false, code: 'wait', error: 'Demasiados intentos desde esta conexión. Espera un minuto y pide un código nuevo.' });
      const short = normShort(code); const isShort = SHORT_RX.test(short);
      const miss = () => { if (++globalBad > 200) { for (const [k, v] of PENDING) if (!v.used) PENDING.delete(k); } return json(res, 410, GONE); };
      if (!isShort && !/^[A-Za-z0-9_-]{24,64}$/.test(code)) return miss();
      const rec = isShort ? [...PENDING.values()].find((r) => r.shortHash === sha('corto:' + short)) : PENDING.get(sha(code));
      if (!rec || rec.used || Date.now() > rec.exp) return miss();
      if (data.security && data.security.google_only) return json(res, 403, { ok: false, code: 'google-only', error: 'Esta casa solo admite entrar con Google.' });
      rec.used = true;   /* un solo uso: se marca ANTES de dar nada */
      const ua = String((req.headers && req.headers['user-agent']) || '');
      const { token, device } = addDevice(data, { label: (rec.label ? rec.label + ' · ' : '') + deviceName(ua), ua, addedBy: 'emparejado' + (rec.by ? ':' + rec.by : '') });
      rec.device = { id: device.id, label: device.label };
      try { logEvent(data, { kind: 'pair', ok: true, ip, ua, detail: device.label }); } catch { /* la actividad es opcional */ }
      saveOwners(data);
      BAD.delete(ip);
      res.setHeader('Set-Cookie', buildDeviceCookies(token, { secure: isHttps(req), host: hostOf(req) }));
      return json(res, 200, { ok: true, next: rec.next, device_token: token, device: rec.device });
    }
    if (!owner.ok) return json(res, 401, { ok: false, code: 'unauthorized', error: 'Solo el dueño puede emparejar un aparato: entra primero con tu pase.' });

    if (action === 'pair-create') {
      if (data.security && data.security.google_only) return json(res, 403, { ok: false, code: 'google-only', error: 'Esta casa solo admite entrar con Google: el otro aparato entra con «Continuar con Google».' });
      sweep(); for (const [k, v] of PENDING) if (!v.used) PENDING.delete(k);   /* uno vivo cada vez */
      const code = crypto.randomBytes(24).toString('base64url'); const id = crypto.randomBytes(6).toString('hex'); const short = shortCode(); globalBad = 0;
      PENDING.set(sha(code), { id, shortHash: sha('corto:' + short), exp: Date.now() + TTL_MS, label: String(body.label || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 40), by: owner.device ? owner.device.id : (owner.via || ''), next: safeNext(body.next), used: false, device: null });
      const path = '/pase.html#par=' + code;
      const hd = req.headers || {}; const loop = isLoopHost(hostOf(req)) && !hd['x-forwarded-for'] && !hd['x-forwarded-host'] && !hd['x-forwarded-proto'];   /* de verdad desde el propio equipo */
      const out = loop ? outsideBase(req) : ''; const base = out || selfOrigin(req);
      return json(res, 200, { ok: true, id, path, url: base + path, short: short.slice(0, 4) + '-' + short.slice(4), where: base.replace(/^https?:\/\//i, '') + '/pase.html', expires_in: Math.round(TTL_MS / 1000), https: /^https:/i.test(base), ...(loop ? { local: true, reachable: !!out, base } : {}) });
    }
    if (action === 'pair-cancel') { for (const [k, v] of PENDING) if (!v.used) PENDING.delete(k); return json(res, 200, { ok: true }); }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, 500, { ok: false, error: String((e && e.message) || e).slice(0, 300) }); }
}
export const _test = { PENDING, reset() { PENDING.clear(); BAD.clear(); globalBad = 0; } };
