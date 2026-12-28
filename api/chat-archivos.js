// /api/chat-archivos.js — v288 «RESPUESTAS» · los archivos que el agente cita en el chat, abiertos en privado
// =====================================================================================================================
// El chat pregunta aquí por las rutas y direcciones que aparecen en una respuesta del agente (lib/rp-archivos.js).
//   POST { action:'resolver', refs:[…][, colas:{ref: lo que seguía en su línea}] } → de cada una: si existe, dónde vive, cuánto pesa y con qué direcciones se ve, se baja
//                                               y se abre en Files Lab. Pide la SESIÓN DEL DUEÑO y venir de la propia casa.
//   POST { action:'guardar', ref }            → copia un archivo de fuera a «Mis archivos › Chat» (sin pisar nada).
//   GET  ?action=ver&f=&tk=[&dl=1][&img=1]    → un archivo de FUERA de las ubicaciones del Files Lab, por flujo y con rangos.
//   GET  ?action=mini&f=&tk=&w=640            → su miniatura (imagen) o su cartel (vídeo).
//   GET  ?action=estado                       → { ok, build }
// `ver` y `mini` aceptan el pase firmado de ESE archivo (lo que pide un <video> o un <img>, que no mandan cabeceras) o la sesión.
// Lo de dentro del Files Lab no pasa por aquí: se entrega por /api/files con un pase suyo.
// Nada se hace público: sin sesión no se resuelve nada, un pase abre un solo archivo y caduca, y lo que lleva credenciales no sale.
// =====================================================================================================================
export const config = { runtime: 'nodejs', api: { bodyParser: false }, maxDuration: 120 };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { FlError, mimeFor } from '../lib/fl-paths.js';
import A, { RP_BUILD } from '../lib/rp-archivos.js';

function json(res, status, body) { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(body)); }
const falla = (res, e) => { if (e instanceof FlError) return json(res, e.status || 400, { ok: false, code: e.code, error: e.message }); return json(res, e && e.status ? e.status : 500, { ok: false, code: 'error', error: String((e && e.message) || e).slice(0, 240) }); };
async function cuerpo(req, limite) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const trozos = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limite) { try { req.destroy(); } catch { /* ya cerrada */ } throw new FlError('too_big', 'La petición es demasiado grande.', 413); } trozos.push(c); }
  const t = Buffer.concat(trozos).toString('utf8'); if (!t) return {};
  try { const j = JSON.parse(t); return j && typeof j === 'object' ? j : {}; } catch { throw new FlError('json', 'El cuerpo no es JSON.', 400); }
}
async function sinDisco() { try { const vd = await import('../lib/vps-detect.js'); return !!(vd.isServerless && vd.isServerless()); } catch { return false; } }

export default async function handler(req, res) {
  const q = req.query || {}; const metodo = req.method; const accion = String(q.action || '');
  res.setHeader('x-rp-build', RP_BUILD);
  if (metodo !== 'GET' && metodo !== 'POST' && metodo !== 'HEAD') return json(res, 405, { ok: false, error: 'GET o POST' });
  try {
    if ((accion === 'ver' || accion === 'mini') && metodo !== 'POST') {
      /* vale el pase de ESE archivo; si falta o ha caducado, la sesión del dueño */
      let F = null;
      if (q.tk) { try { F = await A.deFuera(q.f, { tk: String(q.tk) }); } catch (e) { if (!(e instanceof FlError) || e.code !== 'unauthorized') throw e; } }
      if (!F) { try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: 'Este enlace ha caducado: vuelve a abrirlo desde el chat.' }); } F = await A.deFuera(q.f, { sesion: true }); }
      if (accion === 'mini') {
        const TH = (await import('../lib/fl-thumbs.js')).default; const t = await TH.thumbFor(F.abs, F.st, q.w, F.nombre);
        if (!t) return json(res, 404, { ok: false, code: 'no_thumb', error: 'Sin miniatura para este archivo.' });
        return A.envia(req, res, t.file, t.st, { type: 'image/webp', name: F.nombre + '.webp', cache: 'private, max-age=86400', tag: '-t' + t.w });
      }
      const dl = q.dl === '1'; const type = dl ? 'application/octet-stream' : mimeFor(F.nombre, { asImage: q.img === '1' });
      return A.envia(req, res, F.abs, F.st, { type, name: F.nombre, download: dl });
    }
    try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: String((e && e.message) || e) }); }
    if (!A.deCasa(req)) return json(res, 403, { ok: false, code: 'origin', error: 'Esto solo se pide desde tu propio Bytgon.' });
    if (await sinDisco()) return json(res, 200, { ok: false, code: 'not_local', error: 'Los archivos del chat se abren desde tu servidor o tu ordenador, no desde una función sin disco.' });
    if (metodo !== 'POST') return json(res, 200, { ok: true, build: RP_BUILD, max: A.MAX_REFS, ttl: A.TTL_S });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, code: 'json', error: 'Solo JSON.' });
    const B = await cuerpo(req, 256 * 1024); const que = String(B.action || '');
    if (que === 'resolver') {
      const refs = Array.isArray(B.refs) ? B.refs.filter((x) => typeof x === 'string') : [];
      return json(res, 200, { ok: true, build: RP_BUILD, items: await A.resuelveVarias(refs, req, B.colas && typeof B.colas === 'object' ? B.colas : null), cortado: refs.length > A.MAX_REFS });
    }
    if (que === 'guardar') { const r = await A.guarda(String(B.ref || ''), req); return json(res, 200, { ok: true, ya: r.ya, item: r.item }); }
    return json(res, 400, { ok: false, code: 'action', error: 'acción desconocida' });
  } catch (e) { return falla(res, e); }
}
