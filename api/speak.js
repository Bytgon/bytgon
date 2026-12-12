// api/speak.js — v239 · la voz natural de la llamada (de pago, por el Bytgon Router). Sesión del dueño en cada petición.
//
//   GET  /api/speak                       → { ok, ready, why?, model, voices, voice, per_minute, … }   (¿hay voz natural y cuánto cuesta?)
//   POST /api/speak  { text, voice? }     → el audio de esa frase (Content-Type del Router) + cabeceras x-speak-cost · x-speak-model · x-speak-chars
//                                           o { ok:false, code, error } (no-router · no-credit · limit · rate · too-long · …)
// Solo JSON. La clave del Router no sale del servidor. Cada frase dicha queda anotada en el libro de uso (tipo «tts», propósito «llamada»).
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import VZ from '../lib/vz-speak.js';

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 16384) { const e = new Error('cuerpo demasiado grande'); e.status = 413; throw e; } chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { const e = new Error('JSON no válido'); e.status = 400; throw e; }
}
const send = (res, status, obj) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.end(JSON.stringify(obj)); };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('x-speak-build', VZ.VZ_BUILD);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  try { await verifyFirebaseHeaderOrThrow(req); } catch { return send(res, 401, { ok: false, code: 'auth', error: 'Hace falta la sesión del dueño.' }); }
  try {
    if (req.method === 'GET') return send(res, 200, await VZ.info({}));
    if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false, code: 'method', error: 'Método no admitido.' }); }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, { ok: false, code: 'json', error: 'Esta ruta solo acepta JSON.' });
    const body = await readBody(req);
    const r = await VZ.speak({ text: body && body.text, voice: body && body.voice });
    if (!r.ok) return send(res, r.status || 500, { ok: false, code: r.code, error: r.error });
    try { const L = await import('../lib/usage-ledger.js'); L.record({ kind: 'tts', provider: 'bytgon_router', model: r.model, purpose: 'llamada', cost_usd: r.cost == null ? undefined : r.cost, units: r.chars, unit: 'chars' }); } catch {}
    res.statusCode = 200; res.setHeader('Content-Type', r.mime); res.setHeader('Content-Length', String(r.buf.length)); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('x-speak-model', String(r.model)); res.setHeader('x-speak-chars', String(r.chars)); if (r.cost != null) res.setHeader('x-speak-cost', String(r.cost));
    return res.end(r.buf);
  } catch (e) { return send(res, (e && e.status) || 500, { ok: false, code: 'error', error: String((e && e.message) || e).slice(0, 200) }); }
}
export const config = { runtime: 'nodejs', maxDuration: 60 };
