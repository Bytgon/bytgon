// /api/_setup-auth.js
// Autorización del instalador (setup wizard).
// Reglas:
//   1) Acceso local real en el VPS (loopback y SIN cabecera x-forwarded-*):
//      se permite sin token para que el primer arranque sea trivial.
//   2) Setup token: cualquiera de los "anclas" ya presentes en el entorno
//      (VERCEL_TOKEN / VERCEL_API_TOKEN / ADMIN_TOKEN / CRON_SECRET /
//      BYTGON_VPS_ENV_EXPORT_TOKEN). Tras cambiar de dominio, el VERCEL_TOKEN
//      normalmente sigue presente, así que el usuario puede desbloquear pegándolo.
//   3) En Vercel (serverless) NUNCA se considera "local": exige token.
//   4) v166 · el DUEÑO (🎫 Pase de Casa: cookie firmada o cabecera
//      x-bytgon-device) entra siempre en su instalador.
//   5) v166 · PRIMER ARRANQUE (TOFU): un Bytgon recién nacido de una semilla
//      no tiene token, ni dueño, ni config de admin externa. Hasta que
//      alguien reclame el pase, el instalador está abierto — igual que la
//      reclamación del pase — para que el primero que llega se lo quede.
//      Jamás en serverless; jamás si ya hay Firebase/ADMIN_EMAILS reales.
//   6) v222 · PASE DE INSTALACIÓN: si el instalador dejó un SETUP_TOKEN (lo hace desde la v172 y lo entrega dentro de la dirección
//      …/setup.html?token=…), el primer arranque YA NO está abierto al primero que llegue desde fuera: hace falta ese pase, venir
//      del propio equipo o ser ya el dueño. Sin SETUP_TOKEN (escritorio, instalación a mano) todo sigue como en el punto 5.
//      Y CADUCA: en cuanto hay dueño, ese pase deja de abrir el instalador desde fuera (viajó en un enlace: historial del
//      navegador, registros). Las demás anclas del punto 2 siguen valiendo.
import { timingSafeEqual } from 'node:crypto';
import { isServerless } from '../lib/vps-detect.js';
import { loadOwners, isClaimed, isOwnerRequest } from '../lib/owner-store.js';

function safeEq(a, b) {
  if (!a || !b) return false;
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

export function setupTokenCandidates() {
  return [
    process.env.SETUP_TOKEN,
    process.env.ADMIN_TOKEN,
    process.env.CRON_SECRET,
    process.env.BYTGON_VPS_ENV_EXPORT_TOKEN,
    process.env.VERCEL_TOKEN,
    process.env.VERCEL_API_TOKEN,
  ].map((v) => (typeof v === 'string' ? v.trim() : '')).filter(Boolean);
}

export function extractToken(req) {
  const h = req.headers || {};
  let t = h['x-setup-token'] || h['x-admin-token'] || '';
  if (!t && h.authorization) t = String(h.authorization).replace(/^Bearer\s+/i, '');
  if (!t && req.url && req.url.includes('token=')) {
    try { t = new URL(req.url, 'http://x').searchParams.get('token') || ''; } catch {}
  }
  return String(t || '').trim();
}

// Local = loopback remoteAddress y sin señales de proxy (nginx añade XFF).
export function isTrustedLocal(req) {
  const h = req.headers || {};
  /* v187 — BYTGON_LOOPBACK_OWNER=off: en un VPS multi-servicio, los procesos del propio servidor dejan de ser dueños automáticos por
     loopback (solo Google / pase de dispositivo / correo). Por defecto sigue activo (es lo que usan el escritorio y las herramientas locales). */
  if (String(process.env.BYTGON_LOOPBACK_OWNER || '').toLowerCase() === 'off' && process.env.BYTGON_LOCAL_MODE !== '1') return false;
  if (h['x-forwarded-for'] || h['x-forwarded-host'] || h['x-forwarded-proto']) return false;
  const ra = (req.socket && (req.socket.remoteAddress || '')) || '';
  const host = String(h.host || '').split(':')[0];
  const loopbackIp = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1';
  const loopbackHost = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  return loopbackIp && loopbackHost;
}

/* v166 — ¿config de administración EXTERNA real (Firebase + ADMIN_EMAILS de
   verdad, no los valores locales del pase)? Entonces el primer arranque ya
   pasó por otro camino y no se abre nada. */
export function hasExternalAdminConfig() {
  const fb = String(process.env.FIREBASE_PROJECT_ID || '').trim();
  const emails = String(process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter((e) => e && e !== 'local@bytgon');
  return !!fb && fb !== 'bytgon-local' && emails.length > 0;
}
/* v166 — ¿está el instalador en «primer arranque» (nadie ha reclamado aún)? */
export function firstBootOpen() {
  try {
    if (isServerless()) return false;
    if (hasExternalAdminConfig()) return false;
    return !isClaimed(loadOwners());
  } catch { return false; }
}
/* v222 — el pase de instalación (SETUP_TOKEN). `installPassRequired()` = hay pase y nadie ha reclamado todavía. */
export function installPass() { return String(process.env.SETUP_TOKEN || '').trim(); }
export function installPassRequired() { try { return !!installPass() && firstBootOpen(); } catch { return false; } }
/** ¿La petición trae el pase de instalación? (cabecera x-setup-token / Authorization, `?token=` o, en el cuerpo, `setup_token`) */
export function hasInstallPass(req, body) { const want = installPass(); if (!want) return false; return safeEq(extractToken(req), want) || safeEq(String((body && (body.setup_token || body.token)) || '').trim(), want); }
/* v166 — ¿la petición viene del dueño (cookie firmada / x-bytgon-device)? */
export function isOwnerSetupRequest(req) {
  try {
    if (isServerless()) return false;
    const data = loadOwners();
    if (!isClaimed(data)) return false;
    return !!isOwnerRequest(data, req).ok;
  } catch { return false; }
}

// Devuelve { ok, via } sin lanzar.
export function authorizeSetup(req) {
  if (isTrustedLocal(req)) return { ok: true, via: 'local' };
  const got = extractToken(req);
  const cands = setupTokenCandidates();
  /* v222 — el pase de instalación sirve para crear el PRIMER acceso; con dueño ya no abre nada (las demás anclas, sí) */
  const pass = installPass(); let spent = false;
  if (got && pass && safeEq(got, pass)) { try { spent = !isServerless() && isClaimed(loadOwners()); } catch { spent = false; } }
  if (got && cands.some((c) => safeEq(got, c) && !(spent && c === pass))) return { ok: true, via: 'token' };
  if (isOwnerSetupRequest(req)) return { ok: true, via: 'owner' };          // v166 🎫
  if (firstBootOpen()) {                                                    // v166 🌱
    if (!installPass()) return { ok: true, via: 'first-boot' };
    return { ok: false, via: 'needs-install-pass', claimed: false };        // v222: con pase de instalación, el primer arranque lo pide
  }
  if (spent && !isOwnerSetupRequest(req)) return { ok: false, via: 'install-pass-spent', claimed: true };   // v222
  // Si no hay ningún token configurado en el servidor, no podemos validar por token.
  let claimed = false; try { claimed = !isServerless() && isClaimed(loadOwners()); } catch {}
  return { ok: false, via: cands.length ? 'token-mismatch' : 'no-token-configured', claimed };
}

export function setCors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-setup-token,x-admin-token,x-bytgon-device');
}
