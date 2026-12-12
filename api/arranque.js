// api/arranque.js — 🐲 Bytgon · v253 · «Primer arranque»: lo que el panel necesita saber de la cuenta del ⭐ Bytgon API Router
// =====================================================================
//   GET /api/arranque[?fresh=1][&origen=<origen de la página>]
//     → { ok, build, clave, conectada, leido, sin_saldo, saldo, moneda, gratis:{chat,image…}, de_pago, serie:{chat,image},
//         secciones, cuenta:{email,nombre}, panel, recarga:{url,min,moneda}, conexion:{posible,via,motivo,texto} }
//   · `sin_saldo`: true (la cuenta no tiene saldo → el modelo de serie es el gratuito) · false · null (no se sabe → nada cambia).
//   · `serie.chat`: el modelo que se usará cuando el usuario no ha elegido ninguno. Se lee en vivo del Router (lib/pa-serie.js).
//   · `conexion`: ¿admitirá el Router la vuelta de «conectar con un clic» desde esa dirección? (para avisarlo ANTES de salir).
// Sesión del dueño en cada petición. Solo lectura. La clave del Router no sale nunca del servidor.
// =====================================================================
export const config = { runtime: 'nodejs', maxDuration: 20 };
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import serie from '../lib/pa-serie.js';
import * as conexion from './router-connect.js';   /* por espacio de nombres: un proceso sin reiniciar puede tener en memoria la versión anterior */

const send = (res, status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-arranque-build', serie.PA_BUILD);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try { await verifyFirebaseHeaderOrThrow(req); } catch { return send(res, 401, { ok: false, code: 'auth', error: 'Hace falta la sesión del dueño.' }); }
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return send(res, 405, { ok: false, code: 'method', error: 'Método no admitido.' }); }
  try {
    const url = new URL(req.url, 'http://x');
    const e = await serie.estado({ fresh: url.searchParams.get('fresh') === '1' });
    let conectada = false; try { conectada = !!(conexion.connectedAccount && conexion.connectedAccount()); } catch { conectada = false; }
    let con = null;
    try {
      const pedido = String(url.searchParams.get('origen') || '').trim();
      const origen = /^https?:\/\/[^/\s?#@]+$/i.test(pedido) ? pedido : (conexion.publicOrigin ? conexion.publicOrigin(req) : '');
      if (conexion.retornoPara) con = conexion.retornoPara(origen, req);
    } catch { con = null; }
    return send(res, 200, { ok: true, ...e, conectada, conexion: con });
  } catch (err) { return send(res, 500, { ok: false, code: 'error', error: String((err && err.message) || err).slice(0, 200) }); }
}
