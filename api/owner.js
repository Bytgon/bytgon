// /api/owner.js — Bytgon · Reclamación de dueño + sesión local sin cuenta (v49 · v163 · v167)
// =====================================================================
// "Arranque en capas" — la parte de servidor. Permite que el DUEÑO de un
// VPS/servidor remoto obtenga la MISMA sesión local que ya aceptan todos
// los endpoints admin (JWT con formato Firebase, ver lib/desktop-local.js)
// SIN depender de ninguna cuenta externa. Capas, de más simple a más segura:
//
//   Capa 0  ·  "Empieza ahora": en el PRIMER arranque (nadie ha reclamado)
//              cualquiera puede pulsar un botón y queda registrado como
//              dueño (cookie de dispositivo firmada). TOFU: luego se cierra.
//   Capa 1  ·  Reclamar por IP / añadir más dispositivos.
//   Capa 2  ·  Cuenta email (+password opcional) para entrar desde otro
//              dispositivo. Todo local, en memory/.desktop/owners.json.
//   Capa 2b ·  v163: código de 6 dígitos al correo (sin contraseña).
//
// v167 — 🎫 PASE SENCILLO (lo que fallaba de verdad):
//   · Un correo ya registrado NO podía recibir contraseña («no lo guarda»):
//     email-register ahora actualiza, y hay email-password explícito.
//   · El código al correo fallaba en silencio: ahora cada error trae
//     `detail` (lo que dijo Resend) + `hint` (qué hacer). mail-test envía
//     una prueba real al dueño para comprobar el correo desde el pase/Setup.
//   · DOS cookies (host + dominio padre) para que el pase quede guardado
//     también en hosts cuyo dominio padre es un sufijo público (.com.br,
//     o el de un proveedor de VPS…), donde el navegador rechazaba la cookie.
//   · status devuelve el estado del correo (mailerStatus) y la lista de
//     accesos (solo al dueño) para gestionarla desde /pase.html.
//   · logout limpia las dos cookies.
//
// v222 — 🚪 LA PUERTA DE ENTRADA:
//   · PASE DE INSTALACIÓN: con SETUP_TOKEN en el servidor y sin dueño todavía, `claim` y la reclamación con Google lo exigen
//     cuando la petición no es del propio equipo (el instalador entrega la dirección que lo lleva). Nadie se adelanta al dueño.
//   · email-login con FRENO: 5 fallos en 15 minutos (por correo y por IP) → 429 con la espera; y sin parar el servidor.
//   · logout REVOCA el pase de ese dispositivo (antes solo borraba la cookie: una copia seguía valiendo).
//
// SEGURIDAD / COMPATIBILIDAD:
//   · En Vercel: DESACTIVADO (isVercel) → responde 404 y el panel usa el
//     login Google de siempre. Cero impacto.
//   · Si el servidor ya tiene un Firebase REAL configurado y no está en
//     modo local, se desactiva con aviso (usa tu cuenta Google). Así un
//     despliegue "cloud" completo no cambia en nada.
//   · Solo cuando corresponde, activa el runtime local en caliente
//     (ensureLocalRuntime) para que el JWT sea aceptado, sin reiniciar.
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isVercel } from '../lib/vps-detect.js';
import { isTrustedLocal } from './_setup-auth.js';
import * as SETUP_AUTH from './_setup-auth.js';
import * as OWNER_STORE from '../lib/owner-store.js';
/* v222 — lo NUEVO de esos dos módulos se toma por espacio de nombres, con repuesto: si este archivo se carga en un proceso que aún
   tiene en memoria los de antes (instalado sin reiniciar), no falla al enlazar; solo que hasta el reinicio no hay pase de
   instalación ni comprobación en segundo plano. */
const installPass = SETUP_AUTH.installPass || (() => '');
const installPassRequired = SETUP_AUTH.installPassRequired || (() => false);
const hasInstallPass = SETUP_AUTH.hasInstallPass || (() => false);
const verifyEmailAsync = OWNER_STORE.verifyEmailAsync || (async (d, e, p) => OWNER_STORE.verifyEmail(d, e, p));
import {
  loadOwners, saveOwners, isClaimed, isClaimOpen,
  addDevice, addIp, removeDevice, removeIp,
  registerEmail, verifyEmail, removeEmail, findEmail, setEmailPassword,
  issueLoginCode, verifyLoginCode,
  markGoogleEmail, setGoogleOnly, logEvent, touchDevice, deviceTokenFromReq,
  isOwnerRequest, clientIp, buildDeviceCookies, clearDeviceCookie, parseCookies,
  publicSummary,
} from '../lib/owner-store.js';
import { sendMail, mailerReady, mailerStatus, codeEmailHtml, codesReady, codeRelayEnabled, sendCodeViaRelay } from '../lib/mailer.js';
/* v254 · A-24 · carga: la cuenta de intentos de los códigos de 6 dígitos (lib/sg-codes.js). Si faltara, el pase funciona igual (sin
   ese freno) y lo dice: nunca deja al dueño sin poder entrar. */
let SG4C = null; try { SG4C = await import('../lib/sg-codes.js'); } catch (e) { console.warn('[owner] ⚠ sin freno de códigos (lib/sg-codes.js):', (e && e.message) || e); }

/* v176 — SOLO GOOGLE (seguridad del dueño): owners.json → security.google_only. Activable solo si algún correo ya entró con
 * Google (markGoogleEmail en google-callback). Con ello, email-login / code-request / code-login responden 403 google-only; los
 * dispositivos con pase siguen entrando; el pase (pase.html) solo muestra «Continuar con Google». Acción `security` (solo dueño). */
const googleOnly = (d) => !!(d && d.security && d.security.google_only);
const GOOGLE_ONLY_MSG = { ok: false, code: 'google-only', error: 'Esta casa solo admite entrar con Google: pulsa «Continuar con Google» en /pase.html.' };

/* v171 — ☁ BYTGON CLOUD DE SERIE (api.bytgon.com):
 *   · code-request / mail-test: sin RESEND_API_KEY, el código (generado AQUÍ,
 *     HMAC 10 min) sale por el relay del cloud. Errores claros (rate-limited →
 *     «espera un rato»; red → «entra con contraseña»).
 *   · google-start / google-callback: «Continuar con Google» por el broker
 *     OAuth «Bytgon ID» (JWT Ed25519 verificado contra su JWKS; aud = origen
 *     propio; nonce en cookie corta; exp ≤ 5 min). Primer arranque (TOFU) →
 *     reclama como dueño con ese correo; con dueño → solo correos ya
 *     registrados (o vincular, si la petición ya es del dueño).
 *   · session: latido diario al cloud, en segundo plano. */
const GNONCE_COOKIE = 'bytgon_gnonce';

/* v222 — freno a la contraseña. En memoria (se vacía al reiniciar): por correo y por IP, ventana de 15 min. A partir del 5.º fallo
   por correo (o del 20.º por IP) cada intento espera el doble que el anterior, de 30 s hasta 15 min. Entrar bien lo limpia. */
const TH_WINDOW = 15 * 60 * 1000; const TH_FREE = { e: 5, i: 20 }; const TH = new Map();
function thKeys(email, ip) { return ['e:' + String(email || '').trim().toLowerCase().slice(0, 200), 'i:' + String(ip || '').slice(0, 64)]; }
function thWait(keys) { const now = Date.now(); let wait = 0; for (const k of keys) { const r = TH.get(k); if (!r) continue; if (now - r.first > TH_WINDOW && now >= r.until) { TH.delete(k); continue; } if (r.until > now) wait = Math.max(wait, r.until - now); } return Math.ceil(wait / 1000); }
function thFail(keys) { const now = Date.now(); for (const k of keys) { let r = TH.get(k); if (!r || (now - r.first > TH_WINDOW && now >= r.until)) r = { n: 0, first: now, until: 0 }; r.n++; const over = r.n - TH_FREE[k[0]]; if (over >= 0) r.until = now + Math.min(15 * 60 * 1000, 30000 * Math.pow(2, Math.min(over, 6))); TH.set(k, r); }
  if (TH.size > 5000) { for (const [k, r] of TH) if (now - r.first > TH_WINDOW && now >= r.until) TH.delete(k); } }
function thClear(keys) { for (const k of keys) TH.delete(k); }
/* v222 — la marca que deja `google-start` cuando la reclamación con Google trae el pase de instalación (va en la cookie del nonce) */
const tofuMark = (nonce) => crypto.createHmac('sha256', 'bytgon-tofu:' + installPass()).update(String(nonce)).digest('hex').slice(0, 32);
const NEEDS_PASS = { ok: false, code: 'needs-install-pass', error: 'Para crear el acceso de este Bytgon hace falta el enlace que te dio el instalador: lleva tu pase de instalación.', hint: '¿No lo tienes a mano? En el servidor: sudo bash scripts/instalar-bytgon.sh --enlace' };

export const config = { runtime: 'nodejs', maxDuration: 20 };

const LOCAL_PROJECT_ID = 'bytgon-local';
const SESSION_TTL = 12 * 60 * 60;

function sameHost(origin, req) {
  try { return new URL(origin).host === ((req.headers && req.headers.host) || ''); }
  catch { return false; }
}
function cors(req, res) {
  const origin = (req.headers && req.headers.origin) || '';
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-bytgon-device,x-setup-token,x-admin-token');
  // Credenciales (cookie de dispositivo) SOLO para el mismo origen. Otros
  // orígenes reciben CORS sin credenciales (o "*" si no hay Origin, p.ej. curl).
  if (origin && sameHost(origin, req)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
  } else if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
}

function hasRealFirebase() {
  const id = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  return !!id && id !== LOCAL_PROJECT_ID;
}

// ¿Puede este nodo emitir sesiones locales sin cuenta externa?
function localCapable() {
  if (isVercel()) return false;                       // Vercel: usa Firebase
  if (process.env.BYTGON_LOCAL_MODE === '1') return true;
  /* v146 · PASE DE CASA (híbrido): en un nodo con árbol local propio (VPS /
     Desktop) la sesión de dueño CONVIVE con Firebase — si Google va lento o
     caído, el dueño entra igual al instante. En Vercel sigue desactivado. */
  try { if (fs.existsSync(path.join(root(), 'server.js'))) return true; } catch {}
  return !hasRealFirebase();                           // nodo fresco/sin cloud
}

function root() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }

function isHttps(req) {
  const h = (req.headers && req.headers['x-forwarded-proto']) || '';
  if (String(h).split(',')[0].trim() === 'https') return true;
  return !!(req.socket && req.socket.encrypted);
}
function hostOf(req) { return (req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || ''; }
function setDeviceCookie(req, res, token) {
  res.setHeader('Set-Cookie', buildDeviceCookies(token, { secure: isHttps(req), host: String(hostOf(req)).split(',')[0].trim() }));
}
/* v171 — origen propio (proto + host) tal y como lo ve el navegador: es el
   `return_to` del broker de Google y el `aud` que exigimos en su token. */
function selfOrigin(req) { return (isHttps(req) ? 'https' : 'http') + '://' + String(hostOf(req)).split(',')[0].trim(); }
/* solo rutas de esta misma casa (/admin.html, /setup.html…) */
function safeNext(v, fallback = '/admin.html') { const s = String(v || ''); return /^\/[^\/\\]/.test(s) && s.length < 300 ? s : fallback; }
function gnonceCookie(value, req) { return [`${GNONCE_COOKIE}=${value}`, 'HttpOnly', 'SameSite=Lax', 'Path=/api/owner', 'Max-Age=600', ...(isHttps(req) ? ['Secure'] : [])].join('; '); }
function clearGnonceCookie() { return `${GNONCE_COOKIE}=; HttpOnly; SameSite=Lax; Path=/api/owner; Max-Age=0`; }
function redirect(res, location, cookies) {
  if (cookies && cookies.length) res.setHeader('Set-Cookie', cookies);
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.end('→ ' + location);
}

// Persiste BYTGON_LOCAL_MODE=1 SOLO en el .env local (nunca en Vercel/GitHub:
// es un flag por-nodo). Best-effort: si falla, el runtime ya está activo en
// caliente igualmente.
function persistLocalModeFlag() {
  if (isVercel()) return;
  try {
    const p = process.env.BYTGON_DOTENV_PATH || path.join(process.cwd(), '.env');
    let cur = '';
    try { cur = fs.readFileSync(p, 'utf8'); } catch {}
    if (/^\s*(?:export\s+)?BYTGON_LOCAL_MODE\s*=/m.test(cur)) {
      cur = cur.replace(/^\s*(?:export\s+)?BYTGON_LOCAL_MODE\s*=.*$/m, 'BYTGON_LOCAL_MODE=1');
    } else {
      if (cur && !cur.endsWith('\n')) cur += '\n';
      cur += 'BYTGON_LOCAL_MODE=1\n';
    }
    fs.writeFileSync(p, cur, { mode: 0o600 });
  } catch { /* no fatal */ }
}

// Activa el runtime local (interceptor de claves) y emite el JWT local.
async function mintSession() {
  const mod = await import('../lib/desktop-local.js');
  if (!mod.isLocalRuntimeInstalled || !mod.isLocalRuntimeInstalled()) {
    mod.ensureLocalRuntime(root());
    if (!hasRealFirebase()) persistLocalModeFlag();   /* v146: en híbrido NO tocamos el .env */
  }
  return {
    token: mod.mintLocalJwt(SESSION_TTL),
    email: mod.LOCAL_EMAIL,
    storage: mod.isLocalStorage() ? 'local' : 'github',
    expires_in: SESSION_TTL,
  };
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
}

function getAction(req, body) {
  const q = (req.query && req.query.action) || '';
  if (q) return String(q);
  try { return String(new URL(req.url, 'http://x').searchParams.get('action') || (body && body.action) || ''); }
  catch { return String((body && body.action) || ''); }
}

/* v167 — envío del código de 6 dígitos (compartido por code-request y mail-test)
   v171 — sin Resend propio: relay de Bytgon Cloud (plantilla fija del relay) */
async function sendCodeMail(to, code, { test = false, origin = '' } = {}) {
  if (!mailerReady() && codeRelayEnabled()) {
    const m = await sendCodeViaRelay({ to, code, origin });
    return m.ok ? { ...m, via: 'bytgon-cloud' } : { ...m, reason: m.code || 'relay', via: 'bytgon-cloud', status: m.code === 'rate-limited' ? 429 : 0 };
  }
  return sendMail({
    to,
    subject: code + (test ? ' · Prueba de correo del Pase de Casa — Bytgon' : ' · Tu código del Pase de Casa — Bytgon'),
    html: codeEmailHtml({
      code,
      title: test ? 'Prueba de correo: ¡funciona! 💛' : 'Tu código del 🎫 Pase de Casa',
      intro: test
        ? 'Este es un envío de prueba desde tu Bytgon. Si lo estás leyendo, los códigos de 6 dígitos te llegarán sin problema.'
        : 'Usa este código para entrar en tu Bytgon desde este dispositivo. Caduca en 10 minutos.',
    }),
  });
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const body = (req.method === 'POST') ? await readBody(req) : {};
  const action = getAction(req, body) || 'status';
  /* v237 · lo que CAMBIA algo del pase solo se acepta por POST: un enlace que se abre es siempre un GET, y antes bastaba para cerrar
     el pase, añadir el aparato o mandar correos de prueba. (Entrar con código, pedirlo y la ida y vuelta de Google siguen igual.) */
  if (req.method !== 'POST' && ['add', 'claim', 'logout', 'mail-test', 'rename-device', 'revoke', 'security', 'email-password', 'email-register'].includes(action)) {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ ok: false, error: 'Esta acción solo se acepta por POST.', code: 'method-not-allowed' });
  }

  // Desactivado en Vercel o en despliegues cloud completos.
  if (!localCapable()) {
    if (action === 'status') {
      return res.status(200).json({
        ok: true, enabled: false,
        reason: isVercel() ? 'vercel' : 'firebase-configurado',
        hint: isVercel()
          ? 'En Vercel se usa el login con Google/Firebase.'
          : 'Este servidor ya tiene login con Google/Firebase. Entra con tu cuenta, o añade BYTGON_LOCAL_MODE=1 para permitir sesión local sin cuenta.',
      });
    }
    return res.status(404).json({ ok: false, enabled: false, error: 'sesión local no disponible en este servidor' });
  }

  const data = loadOwners();
  const owner = isTrustedLocal(req) ? { ok: true, via: 'local' } : isOwnerRequest(data, req);
  const curDev = owner.device ? owner.device.id : '';
  /* v176 — actividad de acceso (se guarda con saveOwners en cada camino) */
  const ev = (kind, ok, extra = {}) => { try { logEvent(data, { kind, ok, ip: clientIp(req), ua: String((req.headers && req.headers['user-agent']) || ''), ...extra }); } catch {} };

  try {
    // -------- STATUS: sin secretos, sin auth. --------
    if (action === 'status') {
      const mail = mailerStatus();
      /* v171 — foto del cloud con presupuesto de 2,5 s (lo que falte se cachea en segundo plano) */
      let cloud = { enabled: false, available: false, registered: false, google: null };
      try {
        const bc = await import('../lib/bytgon-cloud.js');
        const slow = new Promise((r) => { const t = setTimeout(() => r(null), 2500); if (t.unref) t.unref(); });
        cloud = (await Promise.race([bc.cloudStatus({ domain: hostOf(req), probe: true }), slow])) || (await bc.cloudStatus({ domain: hostOf(req), probe: false }));
      } catch {}
      return res.status(200).json({
        ok: true,
        enabled: true,
        claimed: isClaimed(data),
        claim_open: isClaimOpen(data),
        claim_needs_pass: !owner.ok && installPassRequired(),   // v222: para reclamar desde fuera hace falta el pase de instalación
        build: '222',
        is_owner: owner.ok,
        via: owner.via || null,
        client_ip: clientIp(req),
        node_kind: process.env.BYTGON_NODE_KIND || 'server',
        has_firebase: hasRealFirebase(),   // si true, además puedes usar Google
        firebase_project: hasRealFirebase() ? String(process.env.FIREBASE_PROJECT_ID || '') : null,
        /* v167 — para que el pase explique qué caminos hay disponibles
           v171 — «mailer» = pueden salir códigos (Resend propio O relay Bytgon Cloud) */
        mailer: !!mail.codes_ready, mail,
        cloud, google_login: !!(cloud && cloud.available && cloud.google !== false),
        emails_registered: data.emails.length,
        emails_with_password: data.emails.filter((e) => !!e.hash).length,
        security: { google_only: googleOnly(data) },   // v176: el pase sabe si solo se entra con Google
        summary: owner.ok ? publicSummary(data, { currentDeviceId: curDev }) : undefined,
      });
    }

    // -------- SESSION: auto-login del panel para un dueño ya registrado. --------
    if (action === 'session') {
      if (!owner.ok) {
        if (deviceTokenFromReq(req)) { ev('session', false, { detail: 'pase inválido o revocado' }); saveOwners(data); }   // v176: solo si traía un pase
        return res.status(401).json({ ok: false, is_owner: false, claim_open: isClaimOpen(data), error: 'no eres dueño de este Bytgon' });
      }
      /* v176 — último uso del dispositivo (como mucho una escritura por minuto) */
      if (owner.device) { try { if (!owner.device.lastSeenAt || Date.now() - Date.parse(owner.device.lastSeenAt) > 60e3) { touchDevice(data, owner.device, { ip: clientIp(req), ua: String((req.headers && req.headers['user-agent']) || '') }); saveOwners(data); } } catch {} }
      const s = await mintSession();
      /* v171 — latido diario a Bytgon Cloud al abrir el panel (segundo plano, jamás bloquea) */
      try { const bc = await import('../lib/bytgon-cloud.js'); bc.pingInBackground({ domain: hostOf(req) }); } catch {}
      return res.status(200).json({ ok: true, is_owner: true, via: owner.via, ...s });
    }

    /* -------- v171 · «Continuar con Google» (broker OAuth «Bytgon ID» de api.bytgon.com) -------- */
    if (action === 'google-start') {
      const next = safeNext((req.query && req.query.next) || body.next);
      const back = (why) => redirect(res, '/pase.html?google=' + why + '&next=' + encodeURIComponent(next));
      /* v222 — en el primer arranque, reclamar con Google pide el pase de instalación ANTES de hablar con nadie */
      const needPass = !owner.ok && installPassRequired();
      if (needPass && !hasInstallPass(req, body)) return back('needs-pass');
      let bc = null;
      try { bc = await import('../lib/bytgon-cloud.js'); } catch { return back('unavailable'); }
      if (!bc.cloudEnabled()) return back('unavailable');
      const reg = await bc.ensureRegistered({ domain: hostOf(req) });
      const avail = await bc.googleAvailable();
      if (avail === false || (avail === null && !reg.ok)) return back('unavailable');
      const nonce = crypto.randomBytes(16).toString('hex');
      const returnTo = selfOrigin(req) + '/api/owner?action=google-callback';
      /* v222 — reclamar con Google en el primer arranque también pide el pase de instalación: si viene, se deja una marca firmada */
      const mark = needPass ? '|' + tofuMark(nonce) : '';
      return redirect(res, bc.googleStartUrl({ seedId: reg.seed_id || '', returnTo, nonce }), [gnonceCookie(nonce + '|' + encodeURIComponent(next) + mark, req)]);
    }

    if (action === 'google-callback') {
      const ckParts = String(parseCookies(req)[GNONCE_COOKIE] || '').split('|');
      const nonce = ckParts[0] || '';
      const gmark = ckParts[2] || '';
      let next = '/admin.html';
      try { next = safeNext(decodeURIComponent(ckParts[1] || '')); } catch {}
      const fail = (reason) => { ev('google', false, { detail: reason }); saveOwners(data); return redirect(res, '/pase.html?google=error&reason=' + encodeURIComponent(reason) + '&next=' + encodeURIComponent(next), [clearGnonceCookie()]); };
      const idToken = String((req.query && req.query.bytgon_id_token) || '').trim();
      if (!idToken) return fail('no-token');
      if (!nonce) return fail('nonce');
      let p;
      try { const bc = await import('../lib/bytgon-cloud.js'); p = await bc.verifyBrokerToken(idToken, { aud: selfOrigin(req), nonce }); }
      catch (e) { return fail(e && e.code ? e.code : 'bad-token'); }
      if (p.email_verified !== true) return fail('unverified-email');
      const email = p.email;
      const rec = findEmail(data, email);
      let mode = '';
      if (isClaimOpen(data)) {                            // 🌱 primer arranque: este Google se queda el Bytgon
        /* v222 — …solo si quien empezó traía el pase de instalación (o es del propio equipo) */
        if (!owner.ok && installPassRequired() && !(gmark && gmark === tofuMark(nonce))) return fail('needs-pass');
        mode = 'tofu';
      }
      else if (rec) mode = 'login';                       // correo ya registrado como dueño
      else if (owner.ok) mode = 'link';                   // el dueño (ya con pase) vincula su Google
      else { ev('google', false, { email, detail: 'cuenta de Google no autorizada' }); saveOwners(data); return redirect(res, '/pase.html?google=denied&email=' + encodeURIComponent(email) + '&next=' + encodeURIComponent(next), [clearGnonceCookie()]); }
      const ua = String((req.headers && req.headers['user-agent']) || '');
      const { token } = addDevice(data, { label: 'Google · ' + email, ua, addedBy: 'google:' + email });
      if (mode !== 'login') registerEmail(data, email, '', { label: 'Google' + (p.name ? ' · ' + String(p.name).slice(0, 40) : ''), update: true, google: true });
      markGoogleEmail(data, email);                         // v176: este correo ya entró con Google → puede ser la única llave
      ev('google', true, { email, detail: mode });
      saveOwners(data);
      const cookies = [...buildDeviceCookies(token, { secure: isHttps(req), host: String(hostOf(req)).split(',')[0].trim() }), clearGnonceCookie()];
      await mintSession();                                 // instala el runtime local → el panel abre directo
      return redirect(res, '/pase.html?next=' + encodeURIComponent(next) + '&via=google&mode=' + mode, cookies);
    }

    // -------- CLAIM: "Empieza ahora" (TOFU) o añadir el dispositivo actual. --------
    if (action === 'claim') {
      const allowed = isClaimOpen(data) || owner.ok;
      if (!allowed) {
        ev('claim', false, { detail: 'ya tiene dueño' }); saveOwners(data);
        return res.status(403).json({
          ok: false, error: 'Este Bytgon ya tiene dueño.',
          hint: 'Entra con tu correo: pide un código de 6 dígitos o usa tu contraseña en /pase.html. Si no puedes, abre /pase.html en tu dispositivo ya autorizado y añade este.',
        });
      }
      /* v222 — primer arranque desde fuera: hace falta el pase de instalación (si el instalador lo dejó) */
      if (!owner.ok && installPassRequired() && !hasInstallPass(req, body)) { ev('claim', false, { detail: 'sin el pase de instalación' }); saveOwners(data); return res.status(403).json(NEEDS_PASS); }
      const ua = String((req.headers && req.headers['user-agent']) || '');
      const label = String(body.label || '').slice(0, 80) || 'Este dispositivo';
      const emailProvided = String(body.email || '').trim();
      const pwd = String(body.password || '');
      if (emailProvided && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailProvided)) {
        return res.status(400).json({ ok: false, error: 'ese correo no parece válido' });
      }
      if (pwd && pwd.length < 6) return res.status(400).json({ ok: false, error: 'la contraseña debe tener al menos 6 caracteres' });
      const { token, device } = addDevice(data, {
        label, ua,
        ip: body.bindIp ? clientIp(req) : '',
        addedBy: emailProvided ? ('email:' + emailProvided.toLowerCase()) : 'claim',
      });
      if (body.bindIp) addIp(data, clientIp(req), { label: 'IP de reclamación', addedBy: 'claim' });
      let emailResult = null;
      if (emailProvided) { emailResult = registerEmail(data, emailProvided, pwd, { label, update: true }); }
      ev('claim', true, { email: emailProvided.toLowerCase(), via: owner.ok ? 'dueño' : 'primer arranque' });
      saveOwners(data);
      setDeviceCookie(req, res, token);
      const s = await mintSession();
      return res.status(200).json({
        ok: true, claimed: true, device_id: device.id,
        device_token: token,           // fallback si el navegador no guarda cookies
        email_registered: emailResult && emailResult.ok ? emailResult.email : null,
        email_has_password: !!(emailResult && emailResult.hasPassword),
        ...s,
      });
    }

    // -------- EMAIL LOGIN: entra desde un dispositivo nuevo con tu cuenta. --------
    if (action === 'email-login') {
      const email = String(body.email || '').trim();
      if (googleOnly(data)) { ev('password', false, { email, detail: 'solo Google' }); saveOwners(data); return res.status(403).json(GOOGLE_ONLY_MSG); }
      /* v222 — freno: demasiados fallos seguidos con este correo o desde esta IP → se espera */
      const thk = thKeys(email, clientIp(req)); const wait = thWait(thk);
      if (wait > 0) { res.setHeader('Retry-After', String(wait)); return res.status(429).json({ ok: false, code: 'throttled', retry_after_s: wait, error: 'Demasiados intentos. Espera ' + (wait >= 90 ? Math.ceil(wait / 60) + ' minutos' : wait + ' segundos') + ' y vuelve a probar, o entra con un código al correo.' }); }
      const rec = findEmail(data, email);
      if (rec && !rec.hash) {
        ev('password', false, { email, detail: 'correo sin contraseña' }); saveOwners(data);
        return res.status(401).json({ ok: false, no_password: true, error: 'Ese correo aún no tiene contraseña. Pide un código de 6 dígitos (📩) para entrar, o ponle contraseña desde tu dispositivo autorizado en /pase.html.' });
      }
      if (!(await verifyEmailAsync(data, email, body.password || ''))) {
        thFail(thk); const w2 = thWait(thk);
        ev('password', false, { email, detail: 'contraseña incorrecta' + (w2 ? ' · frenado ' + w2 + ' s' : '') }); saveOwners(data);
        return res.status(401).json({ ok: false, error: 'email o contraseña incorrectos' });
      }
      thClear(thk);
      const ua = String((req.headers && req.headers['user-agent']) || '');
      const { token, device } = addDevice(data, { label: String(body.label || '').slice(0, 80) || ('Login ' + email), ua, addedBy: 'email:' + email.toLowerCase() });
      ev('password', true, { email });
      saveOwners(data);
      setDeviceCookie(req, res, token);
      const s = await mintSession();
      return res.status(200).json({ ok: true, device_id: device.id, device_token: token, ...s });
    }

    // -------- v163 · CÓDIGO AL CORREO: entrar sin contraseña. --------
    // El paso mínimo que faltaba: correo + código de 6 dígitos (10 min).
    // Funciona también para cuentas de dueño SIN contraseña.
    if (action === 'code-request') {
      const email = String(body.email || '').trim();
      if (googleOnly(data)) { ev('code-request', false, { email, detail: 'solo Google' }); saveOwners(data); return res.status(403).json(GOOGLE_ONLY_MSG); }
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ ok: false, error: 'escribe un correo válido' });
      if (!codesReady()) {
        return res.status(200).json({
          ok: false, needMailer: true,
          error: 'El servidor no tiene correo configurado (ni relay de Bytgon Cloud ni RESEND_API_KEY). Entra con contraseña o con el enlace del pase, o configura el correo en Setup → Opciones avanzadas → ✉ Correo.',
          hint: mailerStatus().note,
        });
      }
      /* v254 · A-24 · pedir: como mucho 6 códigos por hora y 20 al día por correo (exista o no), y ninguno si ese correo ya ha fallado
         demasiado; antes se podía pedir uno cada minuto y probar 5 veces cada uno, sin fin, y cada petición era un correo al dueño */
      if (SG4C) { const g = SG4C.pedir(email); if (!g.ok) { res.setHeader('Retry-After', String(g.retry_after)); return res.status(429).json({ ok: false, code: 'too-many', error: g.error, retry_after: g.retry_after }); } }
      const r = issueLoginCode(data, email);
      saveOwners(data);
      if (!r.ok) {
        if (r.retry) return res.status(429).json({ ok: false, error: r.error });
        /* v167 — sin filtrar qué correos son de dueño ante desconocidos (respuesta
           genérica), pero al DUEÑO (dispositivo autorizado) se le dice la verdad. */
        ev('code-request', false, { email, detail: 'correo no registrado' }); saveOwners(data);
        if (owner.ok) return res.status(404).json({ ok: false, error: r.error, hint: 'Añade ese correo en la lista de accesos del pase.' });
        return res.status(200).json({ ok: true, sent: true, generic: true });
      }
      const m = await sendCodeMail(r.email, r.code, { origin: selfOrigin(req) });
      if (!m.ok) {
        // el código queda emitido pero sin correo: lo retiramos para no dejar basura
        data.codes = (data.codes || []).filter((c) => c.emailLower !== r.email); saveOwners(data);
        console.warn('[owner] código al correo NO enviado a ' + r.email + ': ' + (m.detail || m.reason));
        /* v171 — relay saturado: 429 con mensaje claro (no es un fallo del servidor) */
        if (m.code === 'rate-limited') return res.status(429).json({ ok: false, error: 'Bytgon Cloud limita los envíos: espera un rato y vuelve a pedir el código (o entra con contraseña).', hint: m.hint || null, via: m.via });
        return res.status(502).json({ ok: false, error: 'No se pudo enviar el correo' + (m.via === 'bytgon-cloud' ? ' por Bytgon Cloud' : '') + ': ' + (m.detail || m.reason || ''), hint: m.hint || null, status: m.status || 0, via: m.via || 'resend' });
      }
      ev('code-request', true, { email: r.email }); saveOwners(data);
      return res.status(200).json({ ok: true, sent: true, from: m.from, via: m.via || 'resend', fallback: m.fallback || undefined, warning: m.warning || undefined });
    }

    if (action === 'code-login') {
      if (googleOnly(data)) { ev('code', false, { email: String(body.email || ''), detail: 'solo Google' }); saveOwners(data); return res.status(403).json(GOOGLE_ONLY_MSG); }
      /* v254 · A-24 · probar: como mucho 10 fallos por hora y 20 al día por correo, sumando todos sus códigos (la cuenta vive aparte:
         ni un reinicio ni otra escritura del registro la devuelve a cero); entrar con el código bueno la limpia */
      if (SG4C) { const g = SG4C.antesDeProbar(String(body.email || '')); if (!g.ok) { res.setHeader('Retry-After', String(g.retry_after)); return res.status(429).json({ ok: false, code: 'too-many', error: g.error, retry_after: g.retry_after }); } }
      const v = verifyLoginCode(data, String(body.email || ''), body.code);
      if (!v.ok) { if (SG4C) SG4C.fallo(String(body.email || '')); ev('code', false, { email: String(body.email || ''), detail: v.error }); saveOwners(data); return res.status(401).json({ ok: false, error: v.error }); }
      if (SG4C) SG4C.acierto(v.email);
      const ua = String((req.headers && req.headers['user-agent']) || '');
      const { token, device } = addDevice(data, { label: String(body.label || '').slice(0, 80) || ('Código ' + v.email), ua, addedBy: 'code:' + v.email });
      ev('code', true, { email: v.email });
      saveOwners(data);
      setDeviceCookie(req, res, token);
      const s = await mintSession();
      return res.status(200).json({ ok: true, device_id: device.id, device_token: token, ...s });
    }

    // ----- A partir de aquí: solo dueños ya autenticados -----
    if (!owner.ok) return res.status(403).json({ ok: false, error: 'solo el dueño puede gestionar accesos', hint: 'Entra primero con tu correo (código o contraseña) en /pase.html.' });

    /* v176 — SOLO GOOGLE: el dueño cierra código y contraseña; solo entra una cuenta de Google que ya haya entrado aquí */
    if (action === 'security') {
      if (typeof body.google_only !== 'boolean') return res.status(400).json({ ok: false, error: 'google_only debe ser true o false' });
      const keep = body.keep_devices === true;
      const r = setGoogleOnly(data, body.google_only, { by: owner.via || 'owner', keepDevices: keep });
      if (!r.ok) return res.status(400).json({ ok: false, error: r.error, code: r.code });
      const out = body.google_only ? ('solo Google' + (keep ? ' (pases conservados)' : ' · todos los pases y sesiones cerrados')) : 'código y contraseña permitidos de nuevo';
      ev('security', true, { detail: out });
      saveOwners(data);
      const resp = { ok: true, security: { google_only: googleOnly(data) }, revoked: r.revoked, summary: publicSummary(data, { currentDeviceId: curDev }) };
      if (body.google_only && !keep) {
        /* este navegador también sale: cookies fuera y a Google ahora mismo */
        res.setHeader('Set-Cookie', clearDeviceCookie(String(hostOf(req)).split(',')[0].trim()));
        resp.next = '/api/owner?action=google-start&next=' + encodeURIComponent('/pase.html');
        resp.summary = undefined;
      }
      return res.status(200).json(resp);
    }

    if (action === 'email-register') {
      /* v167 — si el correo ya existe, ACTUALIZA (etiqueta y/o contraseña) en vez de fallar */
      const r = registerEmail(data, String(body.email || ''), body.password || '', { label: String(body.label || ''), update: true });
      if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
      saveOwners(data);
      return res.status(200).json({ ok: true, email: r.email, updated: !!r.updated, hasPassword: !!r.hasPassword, summary: publicSummary(data, { currentDeviceId: curDev }) });
    }

    if (action === 'email-password') {
      const r = setEmailPassword(data, String(body.email || ''), body.password || '');
      if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
      saveOwners(data);
      return res.status(200).json({ ok: true, email: r.email, hasPassword: true, summary: publicSummary(data, { currentDeviceId: curDev }) });
    }

    /* v167 — prueba REAL del correo: manda un código de prueba a un correo de
       dueño y devuelve exactamente qué pasó (Resend, remitente, pista). */
    if (action === 'mail-test') {
      const to = String(body.email || (data.emails[0] && data.emails[0].email) || '').trim();
      if (!to) return res.status(400).json({ ok: false, error: 'no hay ningún correo de dueño: añade uno primero' });
      if (!codesReady()) return res.status(200).json({ ok: false, needMailer: true, error: 'Sin RESEND_API_KEY ni relay de Bytgon Cloud', hint: mailerStatus().note, mail: mailerStatus() });
      const code = String(crypto.randomInt(100000, 1000000));
      const m = await sendCodeMail(to, code, { test: true, origin: selfOrigin(req) });
      return res.status(m.ok ? 200 : (m.code === 'rate-limited' ? 429 : 502)).json({ ok: !!m.ok, to, ...m, mail: mailerStatus() });
    }

    if (action === 'add') {
      const kind = String(body.kind || '');
      if (kind === 'ip') {
        if (!addIp(data, String(body.value || ''), { label: String(body.label || ''), addedBy: owner.via || 'owner' }))
          return res.status(400).json({ ok: false, error: 'IP inválida' });
      } else if (kind === 'email') {
        const r = registerEmail(data, String(body.value || body.email || ''), body.password || '', { label: String(body.label || ''), update: true });
        if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
      } else {
        return res.status(400).json({ ok: false, error: 'kind debe ser ip|email' });
      }
      saveOwners(data);
      return res.status(200).json({ ok: true, summary: publicSummary(data, { currentDeviceId: curDev }) });
    }

    if (action === 'rename-device') {
      const d = data.devices.find((x) => x.id === String(body.id || ''));
      if (!d) return res.status(404).json({ ok: false, error: 'dispositivo no encontrado' });
      d.label = String(body.label || '').slice(0, 80) || d.label;
      saveOwners(data);
      return res.status(200).json({ ok: true, summary: publicSummary(data, { currentDeviceId: curDev }) });
    }

    if (action === 'revoke') {
      const kind = String(body.kind || '');
      let done = false;
      if (kind === 'device') {
        if (curDev && String(body.id || '') === curDev && data.devices.length === 1 && !data.emails.some((e) => e.hash) && !data.ips.length) {
          return res.status(400).json({ ok: false, error: 'Es tu único acceso: añade antes un correo con contraseña u otro dispositivo, o te quedarías fuera.' });
        }
        done = removeDevice(data, String(body.id || ''));
      }
      else if (kind === 'ip') done = removeIp(data, String(body.value || ''));
      else if (kind === 'email') {
        const em = String(body.value || body.email || '');
        const rec = findEmail(data, em);
        if (googleOnly(data) && rec && rec.google && !data.emails.some((e) => e.google && e.email !== rec.email)) {
          return res.status(400).json({ ok: false, error: 'Es la única cuenta de Google con la que se puede entrar: desactiva antes «solo Google» o entra con otra cuenta de Google.' });
        }
        done = removeEmail(data, em);
      }
      else return res.status(400).json({ ok: false, error: 'kind debe ser device|ip|email' });
      if (!done) return res.status(404).json({ ok: false, error: 'no encontrado' });
      ev('revoke', true, { detail: kind + ' ' + String(body.id || body.value || body.email || '').slice(0, 60) });
      saveOwners(data);
      return res.status(200).json({ ok: true, summary: publicSummary(data, { currentDeviceId: curDev }) });
    }

    if (action === 'list') {
      return res.status(200).json({ ok: true, summary: publicSummary(data, { currentDeviceId: curDev }), mail: mailerStatus() });
    }

    if (action === 'logout') {
      /* v222 — cerrar sesión REVOCA el pase de este dispositivo (una copia de la cookie deja de valer). Si es el único acceso que
         existe —ni otro dispositivo, ni un correo, ni una IP—, se avisa antes: desde fuera ya no se podría volver a entrar. */
      let revoked = false;
      if (owner.device) {
        const last = data.devices.length === 1 && !data.emails.length && !data.ips.length;
        if (last && body.force !== true) return res.status(409).json({ ok: false, code: 'last-access', error: 'Es el único acceso a este Bytgon: si lo cierras, no podrás volver a entrar desde fuera.', hint: 'Añade antes un correo en «Accesos» (podrás entrar con un código), o confirma que quieres cerrarlo igualmente.' });
        revoked = removeDevice(data, owner.device.id);
      }
      ev('logout', true, { detail: revoked ? 'pase de este dispositivo revocado' : '' }); saveOwners(data);
      res.setHeader('Set-Cookie', clearDeviceCookie(String(hostOf(req)).split(',')[0].trim()));
      return res.status(200).json({ ok: true, revoked });
    }

    return res.status(400).json({ ok: false, error: 'acción no reconocida: ' + action });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
