// /api/direcciones.js — v272 · DIRECCIONES CONOCIDAS: la puerta del dueño (lib/dr-hosts.js)
// ============================================================================================================
// Por qué nombres atiende este Bytgon, qué otros nombres han llegado, y cuándo empieza (o empezó) a exigirlo.
//
//   GET                                    → { ok, activo, modo, aprende_hasta, esta, conocidas, servidor, vistas, rechazos }
//   POST { action: 'anadir',  host }       → añade un nombre a la lista
//   POST { action: 'quitar',  host }       → lo quita (nunca el nombre por el que estás entrando)
//   POST { action: 'cerrar' }              → empieza a exigirlo ya
//   POST { action: 'aprender', dias? }     → vuelve a atender cualquier nombre unos días (1–30; de fábrica 7)
//
// Solo el dueño (su pase, una sesión de la casa o el propio equipo). Lo que cambia algo, solo por POST y con JSON.
// `activo: false` = los archivos están, pero el servidor en marcha es anterior: entra en vigor al reiniciar Bytgon.
// ============================================================================================================

import { loadOwners, isOwnerRequest } from '../lib/owner-store.js';
import { isTrustedLocal } from './_setup-auth.js';
import * as DR from '../lib/dr-hosts.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };
export const BUILD = '272.0';

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-direcciones-build', BUILD);
  res.end(JSON.stringify(obj));
}
function leeCuerpo(req) {
  return new Promise((resolve) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body) || {}); } catch { return resolve(null); } }
    let b = ''; let mal = false;
    req.on('data', (c) => { if (mal) return; b += c; if (b.length > 20000) { mal = true; resolve(null); } });
    req.on('end', () => { if (mal) return; if (!b) return resolve({}); try { const j = JSON.parse(b); resolve(j && typeof j === 'object' ? j : null); } catch { resolve(null); } });
    req.on('error', () => resolve(null));
  });
}
async function esDueno(req) {
  try { const o = isOwnerRequest(loadOwners(DR.raiz()), req); if (o && o.ok) return o.via || 'pase'; } catch { /* sin registro */ }
  try { if (isTrustedLocal(req)) return 'local'; } catch { /* no es local */ }
  try { if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { const A = await import('./_bytgon_auth.js'); await A.verifyFirebaseHeaderOrThrow(req); return 'sesion'; } } catch { /* sesión no válida */ }
  return '';
}
const foto = (req) => ({ ok: true, activo: Number(globalThis.__bytgonDirecciones || 0) >= 272, ...DR.estado(DR.raiz(), { host: req.headers.host }) });

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  const via = await esDueno(req);
  if (!via) return json(res, 401, { ok: false, error: 'Solo el dueño de este Bytgon puede ver o cambiar sus direcciones.', code: 'no-owner' });
  try {
    if (req.method === 'GET' || req.method === 'HEAD') return json(res, 200, foto(req));
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return json(res, 405, { ok: false, error: 'Método no admitido.', code: 'method-not-allowed' }); }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, error: 'Se espera JSON.', code: 'json-only' });
    const body = await leeCuerpo(req);
    if (!body) return json(res, 400, { ok: false, error: 'El cuerpo no es JSON válido.', code: 'bad-json' });
    const action = String(body.action || '');
    const root = DR.raiz();
    const aqui = DR.limpia(req.headers.host);
    let r;
    if (action === 'anadir') r = DR.anadir(root, body.host);
    else if (action === 'quitar') {
      if (DR.limpia(body.host) && DR.limpia(body.host) === aqui) return json(res, 409, { ok: false, error: 'Estás entrando por esa dirección: no se quita desde ella misma.', code: 'en-uso' });
      r = DR.quitar(root, body.host);
    }
    else if (action === 'cerrar') r = DR.cerrar(root, { host: aqui });
    else if (action === 'aprender') r = DR.aprender(root, body.dias);
    else return json(res, 400, { ok: false, error: 'Acción desconocida.', code: 'bad-action' });
    if (!r.ok) return json(res, 400, { ...r });
    return json(res, 200, { ...foto(req), hecho: action, ...(r.host ? { host: r.host } : {}) });
  } catch (e) {
    return json(res, 500, { ok: false, error: 'No se ha podido: ' + String((e && e.message) || e).slice(0, 200) });
  }
}
