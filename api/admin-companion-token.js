// /api/admin-companion-token.js — v2 · ya no reparte ninguna llave
// ============================================================================================================
// Antes: el panel pedía aquí el testigo fijo del Companion en CADA carga (hubiera extensión o no) y lo publicaba
// con window.postMessage a toda la página. Además solo entendía sesiones de Google: en una casa con Pase de casa
// contestaba 500 y la extensión no se podía emparejar.
//
// Ahora la extensión no lleva credencial (ver api/_companion-auth.js). Esta ruta contesta:
//   · de fábrica → 410 { ok:false, code:'retirado', … }: el panel nuevo ni la llama; uno antiguo lo toma por «sin testigo».
//   · con BYTGON_COMPANION_LEGACY=1 → el testigo de antes, pero SOLO al dueño, con la sesión de la casa
//     (Google, Pase de casa o sesión local), que es lo que usan todas las demás rutas.
// ============================================================================================================
/* Se importa el módulo ENTERO y se piden sus nombres con repuesto: si este archivo se carga en un servidor que aún no se ha
   reiniciado, el `_companion-auth.js` que hay en memoria es el de antes y no tiene `legacyOn` ni `BUILD`. Un `import { … }`
   con un nombre que no existe no enlaza y la ruta daría 500 (regla de la v222). Sin `legacyOn` = transición apagada. */
import * as CA from './_companion-auth.js';
const setCors = CA.setCors, getCompanionToken = CA.getCompanionToken;
const legacyOn = typeof CA.legacyOn === 'function' ? CA.legacyOn : () => false;
const BUILD = CA.BUILD || '2.0';

export const config = { runtime: 'nodejs' };

function json(res, code, obj) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-companion-build', BUILD);
  res.status(code).json(obj);
}

export default async function handler(req, res) {
  if (setCors(req, res)) return;
  if (!legacyOn()) {
    return json(res, 410, { ok: false, code: 'retirado', error: 'El Companion ya no usa un testigo: actualiza la extensión a la 2.2 y emparéjala desde su ventana.' });
  }
  let who;
  try {
    const A = await import('./_bytgon_auth.js');
    who = await A.verifyFirebaseHeaderOrThrow(req);
  } catch (e) {
    return json(res, 401, { ok: false, code: 'sin-sesion', error: 'Solo el dueño de este Bytgon, con su sesión, puede pedir el testigo antiguo.' });
  }
  const token = getCompanionToken();
  if (!token) {
    return json(res, 409, { ok: false, code: 'sin-secreto', error: 'No hay testigo antiguo: esta casa no tiene un secreto propio del que derivarlo (define BYTGON_COMPANION_TOKEN).' });
  }
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  return json(res, 200, { ok: true, legacy: true, companionToken: token, apiBase: host ? `${proto}://${host}` : '', email: who && who.email ? String(who.email) : '' });
}
