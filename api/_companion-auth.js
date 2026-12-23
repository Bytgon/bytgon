// /api/_companion-auth.js — v2 · EL COMPANION YA NO TIENE LLAVE PROPIA
// ============================================================================================================
// Hasta la extensión 2.1 había UN testigo fijo para todas las extensiones: no caducaba, no se podía revocar y
// quien lo presentaba era el primer administrador con todas las herramientas del agente (auditoría 09 · F6).
// Si faltaba CRON_SECRET se calculaba con FIREBASE_PROJECT_ID, que es un dato PÚBLICO.
//
// Desde la extensión 2.2 la extensión no guarda ninguna credencial: quien habla con el modelo es la pestaña
// del panel, con la sesión del dueño (assets/companion/puente.js). Por eso aquí:
//
//   · getCompanionToken() devuelve null → /api/admin-ai, /api/conv-sync y /api/conv-live dejan de aceptar la
//     cabecera x-bytgon-companion SIN tocar esos archivos (ya comparan con «esperado && recibido === esperado»).
//   · Solo si el dueño enciende a propósito BYTGON_COMPANION_LEGACY=1 (transición con una extensión 2.1 que
//     aún no se ha actualizado) vuelve el testigo de antes. Y aun así NUNCA se deriva de un dato público.
//
// Para apagar del todo la transición: quitar BYTGON_COMPANION_LEGACY (es lo de fábrica).
// ============================================================================================================
import { createHmac, createHash, timingSafeEqual } from 'node:crypto';

export const BUILD = '2.0';

/** ¿Pidió el dueño, a propósito, seguir aceptando el testigo de las extensiones 2.1 o anteriores? */
export function legacyOn(env = process.env) {
  return /^(1|true|on|si|sí)$/i.test(String((env && env.BYTGON_COMPANION_LEGACY) || '').trim());
}

/** El testigo antiguo, o null. De fábrica: null (nadie entra con la cabecera x-bytgon-companion). */
export function getCompanionToken(env = process.env) {
  if (!legacyOn(env)) return null;
  const override = env.BYTGON_COMPANION_TOKEN;
  if (override && override.length >= 16) return override;
  /* Antes: CRON_SECRET || FIREBASE_PROJECT_ID. El identificador del proyecto lo da /api/firebase-config a cualquiera:
     con él de secreto, el testigo se podía calcular desde fuera. Sin un secreto de verdad NO hay testigo. */
  const secret = String(env.CRON_SECRET || '');
  if (secret.length < 16) return null;
  const seed = (env.FIREBASE_PROJECT_ID || '') + '|' + (env.GITHUB_REPO || '');
  return 'bcx_' + createHmac('sha256', secret).update('bytgon-companion-v1|' + seed).digest('hex').slice(0, 48);
}

/** Comparar dos testigos sin que el tiempo de respuesta diga cuántos caracteres coinciden. */
export function sameToken(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ha = createHash('sha256').update(a).digest(), hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** ¿Trae esta petición el testigo antiguo y sigue valiendo? (para quien quiera comprobarlo en un solo sitio) */
export function companionOk(req, env = process.env) {
  const got = req && req.headers ? String(req.headers['x-bytgon-companion'] || '') : '';
  const expected = getCompanionToken(env);
  return !!(expected && got && sameToken(got, expected));
}

export function setCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Bytgon-Companion, X-Bytgon-Source, X-Cron-Secret, X-No-Piggyback');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}
