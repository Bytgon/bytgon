// /api/carta.js — v221 · AVATAR LAB 2 (parte 2): LA CARTA VIVA, pública por enlace
// =====================================================================================================================
// SIN sesión: quien tenga el enlace (un testigo aleatorio de 32 caracteres que el dueño crea y puede revocar) ve la carta con los
// datos al día. Apagada por defecto. Solo GET. Devuelve la PROYECCIÓN SEGURA (lib/av-card.js): nombre, qué es, rango, habilidades
// destacadas y cifras —lo que el dueño haya dejado a la vista—; nunca conversaciones, turnos, nombres de procedimientos o de
// herramientas, correos, costes ni el pintor. Un testigo que no vale y uno revocado contestan lo mismo (404).
//   GET /api/carta?c=<testigo>   → { ok, card }
// =====================================================================================================================
export const config = { runtime: 'nodejs', maxDuration: 30 };

import C, { CARD_BUILD } from '../lib/av-card.js';

function json(res, status, body, cache) {
  res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', cache || 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('x-carta-build', CARD_BUILD); res.end(JSON.stringify(body));
}
export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.statusCode = 204; res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Methods', 'GET'); return res.end(); }
  if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'solo GET' });
  try {
    const link = await C.byToken((req.query || {}).c);
    if (!link) return json(res, 404, { ok: false, error: 'Esta carta no existe o ya no se comparte.' });
    const card = await C.project({ pub: true, show: link.show });
    C.noteView(link);
    return json(res, 200, { ok: true, card }, 'public, max-age=30');
  } catch (e) { return json(res, 500, { ok: false, error: 'No se ha podido leer la carta.' }); }
}
