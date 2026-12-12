// /api/i18n.js — v255 · IDIOMAS: el idioma de la interfaz guardado en el servidor
// =====================================================================================================================================
//   GET  /api/i18n                     → { ok, build, lang, owner, install, why, langs }      (sin sesión: solo dice un idioma)
//        lang    = el que debe usar un navegador que no ha elegido: la preferencia del dueño o, si no hay, el de la instalación
//                  (BYTGON_LANG; una instalación anterior a la v255 sigue en español); null = que decida el navegador
//   POST /api/i18n  { lang: 'es'|'en' } → { ok, owner }    (solo JSON y con la sesión del dueño: lo pone el selector «Idioma / Language»)
// Cabecera x-i18n-build en todas las respuestas (así se sabe si el proceso ya tiene este manejador). Ver lib/in-lang.js.
// =====================================================================================================================================
export const config = { runtime: 'nodejs' };

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import L from '../lib/in-lang.js';

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-i18n-build', L.IN_BUILD);
  res.end(JSON.stringify(body));
}
async function readBody(req, limit = 4096) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; let size = 0, over = false;
  /* lo que pasa del límite no se guarda: se deja llegar (así el navegador recibe su 413) salvo que sea descomunal, que se corta */
  for await (const c of req) { size += c.length; if (size > limit) { over = true; chunks.length = 0; if (size > limit * 64) { try { req.destroy(); } catch { /* ya cerrada */ } break; } continue; } chunks.push(c); }
  if (over) { const e = new Error('cuerpo demasiado grande'); e.status = 413; throw e; }
  const raw = Buffer.concat(chunks).toString('utf8'); if (!raw) return {};
  try { const j = JSON.parse(raw); return j && typeof j === 'object' ? j : {}; } catch { const e = new Error('el cuerpo no es JSON'); e.status = 400; throw e; }
}

export default async function handler(req, res) {
  try {
    if (req.method === 'GET' || req.method === 'HEAD') {
      const s = L.serverLang();
      return json(res, 200, { ok: true, build: L.IN_BUILD, lang: s.lang, owner: s.owner, install: s.install, why: s.why, langs: L.LANGS });
    }
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'GET o POST' });
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return json(res, 415, { ok: false, error: 'solo JSON' });
    try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return json(res, 401, { ok: false, code: 'unauthorized', error: 'hace falta la sesión del dueño' }); }
    const body = await readBody(req);
    const owner = L.setOwnerLang(body.lang);
    return json(res, 200, { ok: true, build: L.IN_BUILD, owner });
  } catch (e) {
    return json(res, e && e.status ? e.status : 500, { ok: false, error: String(e && e.message || e).slice(0, 160) });
  }
}
