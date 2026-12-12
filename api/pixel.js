// /api/pixel.js — v226 · PIXEL LAB 2: la API de los dibujos de píxeles (y de la mascota del panel)
// =====================================================================================================================
// Pide la sesión del dueño en CADA petición. Es un manejador nuevo: funciona nada más instalar, sin reiniciar.
//   GET  ?action=boot                 → la lista de dibujos, cuál es la mascota y los límites
//   GET  ?action=get&id=…             → un dibujo entero
//   GET  ?action=mascot[&etag=…]      → la mascota del panel, en el formato compacto ({ same:true } si no ha cambiado)
//   GET  ?action=versions&id=…        → sus versiones guardadas · ?action=version&id=…&at=… → una de ellas
//   POST save { id?, doc, base? }     → guarda (crea si no hay id); 409 «changed» si se cambió en otro aparato
//   POST stash { id, doc }            → aparta ese estado como versión, sin cambiar el dibujo
//   POST rename { id, name } · duplicate { id } · delete { id } · restore { id } · activate { id | '' }
// Los datos viven en data/pixel/ (lib/px-store.js). Nada de esto cuesta dinero ni sale del servidor.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 30 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import S, { PX_STORE_BUILD, MAX_SPRITES } from '../lib/px-store.js';
import { MIN_SIDE, MAX_SIDE, MAX_FRAMES, MAX_COLORS } from '../assets/pixel/core.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-pixel-build', PX_STORE_BUILD); res.end(JSON.stringify(body)); }
async function readBody(req, limit = 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0; for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('demasiado grande'), { status: 413 }); chunks.push(c); }
  const txt = Buffer.concat(chunks).toString('utf8'); if (!txt) return {}; try { const j = JSON.parse(txt); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('el cuerpo no es JSON'), { status: 400 }); }
}

export default async function handler(req, res) {
  try {
    try { await verifyFirebaseHeaderOrThrow(req); } catch { return json(res, 401, { ok: false, error: 'Hace falta la sesión del dueño.', code: 'auth' }); }
    const u = new URL(req.url || '/', 'http://x'); const q = u.searchParams;
    if (req.method === 'GET') {
      const action = q.get('action') || 'boot';
      if (action === 'boot') return json(res, 200, { ok: true, build: PX_STORE_BUILD, ...S.list(), limits: { min: MIN_SIDE, max: MAX_SIDE, frames: MAX_FRAMES, colors: MAX_COLORS, sprites: MAX_SPRITES } });
      if (action === 'get') return json(res, 200, { ok: true, doc: S.get(q.get('id')) });
      if (action === 'mascot') { const m = S.mascot(); if (q.get('etag') && q.get('etag') === m.etag) return json(res, 200, { ok: true, same: true, etag: m.etag, active: m.active, decided: m.decided }); return json(res, 200, m); }
      if (action === 'versions') return json(res, 200, { ok: true, versions: S.versions(q.get('id')) });
      if (action === 'version') return json(res, 200, { ok: true, doc: S.versionGet(q.get('id'), q.get('at')) });
      return json(res, 400, { ok: false, error: 'Acción desconocida.' });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'Método no admitido.' });
    if (!/application\/json/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, error: 'Se espera JSON.' });
    const b = await readBody(req); const action = String(b.action || '');
    if (action === 'save') return json(res, 200, S.save({ id: b.id ? String(b.id) : '', doc: b.doc, name: b.name != null ? String(b.name) : null, base: b.base ? String(b.base) : null, force: b.force === true }));
    if (action === 'stash') return json(res, 200, S.stash(b.id, b.doc));
    if (action === 'rename') return json(res, 200, S.rename(b.id, String(b.name || '')));
    if (action === 'duplicate') return json(res, 200, S.duplicate(b.id));
    if (action === 'delete') return json(res, 200, S.remove(b.id));
    if (action === 'restore') return json(res, 200, S.restore(b.id, { activate: b.activate === true }));
    if (action === 'activate') return json(res, 200, S.activate(b.id ? String(b.id) : ''));
    return json(res, 400, { ok: false, error: 'Acción desconocida.' });
  } catch (e) {
    const status = Number(e && e.status) || 500;
    if (status === 413) { try { res.setHeader('Connection', 'close'); } catch { /* ya enviado */ } }   /* no se ha leído el cuerpo entero: esa conexión no se reutiliza */
    return json(res, status, { ok: false, error: status === 500 ? 'No se ha podido: ' + String((e && e.message) || e).slice(0, 200) : String(e.message), code: (e && e.code) || 'error' });
  }
}
