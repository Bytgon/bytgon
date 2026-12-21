// /api/conversaciones.js — v277 · CONVERSACIONES 3: la lista única, abrir siempre y las imágenes guardadas aparte
// =====================================================================================================================
//   GET /api/conversaciones?action=lista[&todas=1]      → { ok, h, filas: [{ ref, id|ruta, k, ti, n, u, up, copias… }], … }
//        una fila por conversación (lib/cx-catalog.js); con `todas`, cada archivo. Lleva ETag: sin cambios, 304 sin cuerpo.
//   GET /api/conversaciones?action=abrir&ref=…[&exacta=1] → { ok, id, ref, kind, title, messages, la_log?, total, recuperados? }
//        ref = 'c:<id>' · 'p:history/…json' · un id o una ruta sin prefijo. Los mensajes llegan ligeros; las imágenes, por `media`.
//   GET /api/conversaciones?action=media&h=<huella>.<ext>[&tk=<pase>] → el archivo (data/conv-media), con rangos
//   GET /api/conversaciones?action=estado                → cuántas conversaciones, copias, pesadas, originales apartados…
// Todo pide la sesión del dueño; `media` acepta además un pase de lectura firmado (para <img> y <video>, que no mandan cabeceras).
// =====================================================================================================================
export const config = { runtime: 'nodejs', maxDuration: 60 };

import fs from 'node:fs';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import cat, { CAT_BUILD } from '../lib/cx-catalog.js';
import slim from '../lib/cx-slim.js';

const SCOPE = 'conv-media', TTL = 7 * 86400;
function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-conv-build', CAT_BUILD); res.end(JSON.stringify(body)); }
let _sign = null; async function signer() { if (_sign) return _sign; try { _sign = (await import('../lib/fl-sign.js')).default; } catch { _sign = { sign: () => '', verify: () => false }; } return _sign; }
export async function pase() { try { return (await signer()).sign(SCOPE, TTL); } catch { return ''; } }

function servirMedia(req, res, q) {
  const m = /^([0-9a-f]{64})\.([a-z0-9]{1,5})$/.exec(String(q.h || '')); if (!m) return json(res, 400, { ok: false, error: 'referencia no válida' });
  const abs = slim.fileOf(m[1], m[2]); let st = null; try { st = abs ? fs.statSync(abs) : null; } catch { st = null; }
  if (!st || !st.isFile()) return json(res, 404, { ok: false, error: 'no está' });
  const mime = slim.mimeOfExt(m[2]); const visible = /^(image\/(png|jpeg|webp|gif|avif|bmp)|video\/|audio\/)/.test(mime);
  res.setHeader('Content-Type', visible ? mime : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'");
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('x-conv-build', CAT_BUILD);
  if (!visible) res.setHeader('Content-Disposition', 'attachment; filename="' + m[1].slice(0, 12) + '.' + m[2] + '"');
  const etag = '"' + m[1].slice(0, 32) + '"'; res.setHeader('ETag', etag);
  if (String(req.headers['if-none-match'] || '').includes(etag)) { res.statusCode = 304; return res.end(); }
  let start = 0, end = st.size - 1; const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (rg && (rg[1] || rg[2])) { if (rg[1]) { start = Number(rg[1]); if (rg[2]) end = Math.min(end, Number(rg[2])); } else { start = Math.max(0, st.size - Number(rg[2])); }
    if (!(start <= end) || start >= st.size) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + st.size); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + start + '-' + end + '/' + st.size); } else res.statusCode = 200;
  res.setHeader('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(abs, { start, end }); s.on('error', () => { try { res.destroy(); } catch { /* ya */ } }); s.pipe(res);
}

export default async function handler(req, res) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return json(res, 405, { ok: false, error: 'GET' });
  const q = req.query || {}; const action = String(q.action || 'lista');
  let conPase = false; if (action === 'media' && q.tk) { try { conPase = !!(await signer()).verify(String(q.tk), SCOPE); } catch { conPase = false; } }
  if (!conPase) { try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String(e && e.message || e).slice(0, 200) }); } }
  try {
    if (action === 'media') return servirMedia(req, res, q);
    if (action === 'lista') {
      const out = await cat.lista({ todas: q.todas === '1' || q.todas === 'true' });
      if (!out || !out.ok) return json(res, 200, out || { ok: false, reason: 'sin-lista' });
      try { const tk = await pase(); if (tk) res.setHeader('x-conv-pase', tk); } catch { /* sin pase: las imágenes van con la sesión */ }
      const etag = '"' + out.h + (out.preparando ? '-p' : '') + '"'; res.setHeader('ETag', etag);
      if (!out.preparando && String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim().replace(/^W\//, '')).includes(etag)) { res.statusCode = 304; res.setHeader('Cache-Control', 'private, no-cache'); return res.end(); }
      res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'private, no-cache'); res.setHeader('x-conv-build', CAT_BUILD); return res.end(JSON.stringify(out));
    }
    if (action === 'abrir') {
      const out = await cat.abrir(String(q.ref || q.id || '').slice(0, 400), { tk: await pase(), exacta: q.exacta === '1' });
      return json(res, out.ok ? 200 : (out.code === 'no-encontrada' ? 404 : 400), out);
    }
    if (action === 'estado') { const r = await cat.resumen(); r.media = slim.mediaStats(); return json(res, 200, r); }
    return json(res, 400, { ok: false, error: 'acción desconocida' });
  } catch (e) { return json(res, e && e.status ? e.status : 500, { ok: false, error: String(e && e.message || e).slice(0, 200) }); }
}
