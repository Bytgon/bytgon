// /api/huevo.js — v252 · ELIGE TU HUEVO: la API de los huevos de fábrica (elegir y eclosionar, sin pintor y sin coste)
// =====================================================================================================================
// Pide la sesión del dueño en CADA petición. Es un manejador nuevo: funciona nada más instalar, sin reiniciar.
//   GET                          → { huevos:[{ id, nombre, elemento, resumen, ficha, colores, imagenes }], elegido, origen,
//                                    tiene_avatar, candidata, eclosionado, puede_eclosionar, porque_no,
//                                    puede_cambiar, porque_no_cambiar, actual, ficha, modo_de_antes }          (los cinco últimos, v260)
//   POST { action:'elegir', id }      → cambia el huevo que se ve mientras no hay avatar
//   POST { action:'eclosionar', id? } → las tres poses del elemento pasan a ser tu avatar (409 si ya tienes uno)
//   POST { action:'cambiar', id, confirm:true } → v260 · con avatar ya puesto: una versión NUEVA con las poses de ese huevo (otro, o el
//                                    mismo otra vez) pasa a ser la actual; la de ahora se conserva. Sin `confirm:true` → 409
//                                    `needs_confirm` con el plan y sin cambiar nada. Con una evolución en vista previa → 409.
// Los cambios, solo por POST y con cuerpo JSON (un enlace o un formulario de otra web no pueden eclosionar nada).
// No gasta, no pinta y no llama a ningún servicio: todo sale de assets/avatar/huevos/ de la propia instalación.
// v259 · IDIOMA: los textos de los huevos y la ficha que se escribe al eclosionar van en el idioma de quien mira: «lang» (es | en) en
// la dirección (GET) o en el cuerpo (POST); si no viene, el de su interfaz (cookie de la capa de idiomas, preferencia del dueño o idioma
// de la instalación: lib/in-lang.js); si nada lo dice, español. La respuesta dice en cuál van («lang»).
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 60 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import H, { HV_BUILD } from '../lib/hv-huevos.js';
import IN from '../lib/in-lang.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-huevo-build', HV_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 16 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('demasiado grande'), { status: 413 }); chunks.push(c); }
  const t = Buffer.concat(chunks).toString('utf8'); if (!t) return {}; try { const j = JSON.parse(t); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}
async function vista() { try { const M = (await import('../lib/av-media.js')).default; return await M.viewNow(); } catch { return null; } }
/* v259 · el idioma: el que pide la página; si no lo dice, el de la interfaz de quien llama; si nada lo dice, español */
function idiomaDe(req, pedido) {
  const p = String(pedido == null ? '' : pedido).trim().toLowerCase(); if (p === 'es' || p === 'en') return p;
  try { return IN.uiLangOf(req) === 'en' ? 'en' : 'es'; } catch { return 'es'; }
}
function consulta(req, k) { try { if (req.query && req.query[k] != null) return String(req.query[k]); return new URL(req.url || '/', 'http://x').searchParams.get(k) || ''; } catch { return ''; } }

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
  let who; try { who = await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); }
  try {
    if (req.method === 'GET') return json(res, 200, await H.estado(idiomaDe(req, consulta(req, 'lang'))));
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, code: 'solo_json', error: 'Los cambios se mandan como JSON.' });
    const body = await readBody(req); const action = String(body.action || ''); const lang = idiomaDe(req, body.lang);
    if (action === 'elegir') { const r = await H.elegir(body.id); return json(res, 200, { ...r, estado: await H.estado(lang) }); }
    if (action === 'eclosionar') { const r = await H.eclosionar({ id: body.id, email: String(who.email || '').toLowerCase(), lang }); return json(res, 200, { ...r, view: await vista(), estado: await H.estado(lang) }); }
    if (action === 'cambiar') {   /* v260 · cambiar de huevo con avatar ya puesto */
      if (typeof H.cambiar !== 'function') return json(res, 409, { ok: false, code: 'needs_restart', error: 'Cambiar de huevo llega al reiniciar Bytgon.' });   /* la biblioteca que hay en memoria es anterior a la v260 */
      const r = await H.cambiar({ id: body.id, email: String(who.email || '').toLowerCase(), lang, confirm: body.confirm === true }); return json(res, 200, { ...r, view: await vista(), estado: await H.estado(lang) });
    }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, code: (e && e.code) || 'error', error: String((e && e.message) || e).slice(0, 400), ...(e && e.plan && typeof e.plan === 'object' ? { plan: e.plan } : {}) }); }
}
