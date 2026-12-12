// /api/transcribe.js — Voz → texto (v215: un solo servicio, lib/stt.js)
// =====================================================================================================================
// POST  { audio_base64, mime?, lang? }  (JSON, como siempre)   o   POST con el audio como cuerpo (Content-Type: audio/*; ?lang=es)
//   → 200 { ok:true, text, engine, model, ms, seconds, billing }        (text vacío = no se oyó nada)
//   → 4xx/5xx { ok:false, code, error, tried }   code: no-engine · no-credit · auth · too-large · busy · failed
// GET   ?action=engines → { ok, policy, ffmpeg, engines:[{ id, label, ready, why, pays }] }   (qué motores hay; no gasta)
//
// Motores, en orden (lib/stt.js): Bytgon Router → key propia de Groq → key propia de OpenAI → whisper.cpp local.
// Hasta la v214 solo servía una key DIRECTA de Groq u OpenAI: con solo el Router conectado no había voz fuera de Chrome.
// Lo usan assets/whisper-sr.js (micro del panel donde el dictado del navegador no existe o falla) y el Diagnóstico.
// Auth: la sesión del dueño de siempre.
// =====================================================================================================================
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';

export const config = { runtime: 'nodejs', maxDuration: 120, api: { bodyParser: false } };
export const TRANSCRIBE_BUILD = '215.0';

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
  res.setHeader('x-stt-build', TRANSCRIBE_BUILD);
}
async function readRaw(req, limit) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) { const e = new Error('audio demasiado grande'); e.status = 413; throw e; } chunks.push(c); }
  return Buffer.concat(chunks);
}
const HTTP_OF = { 'no-engine': 400, 'no-credit': 402, auth: 502, 'too-large': 413, busy: 503, failed: 502 };

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST' && req.method !== 'GET') return res.status(405).json({ ok: false, error: 'GET o POST' });
  try { await verifyFirebaseHeaderOrThrow(req); } catch (e) { return res.status(401).json({ ok: false, code: 'unauthorized', error: String(e?.message || e) }); }
  let STT;
  try { STT = await import('../lib/stt.js'); } catch (e) { return res.status(500).json({ ok: false, code: 'failed', error: 'El servicio de voz no ha cargado: ' + String(e?.message || e).slice(0, 160) }); }

  try {
    if (req.method === 'GET') {
      const action = String((req.query && req.query.action) || 'engines');
      if (action !== 'engines') return res.status(400).json({ ok: false, error: 'acción desconocida' });
      return res.status(200).json({ ok: true, build: TRANSCRIBE_BUILD, ...(await STT.listEngines()) });
    }
    const ct = String(req.headers['content-type'] || '').toLowerCase();
    let buf, mime, lang;
    if (/^(audio|video)\/|^application\/octet-stream/.test(ct)) {
      buf = await readRaw(req, STT.MAX_BYTES + 1024); mime = ct.split(';')[0].trim() === 'application/octet-stream' ? 'audio/webm' : ct.split(';')[0].trim(); lang = String((req.query && req.query.lang) || '');
    } else {
      let body = (req.body && typeof req.body === 'object') ? req.body : null;
      if (!body) { const raw = (await readRaw(req, 34 * 1024 * 1024)).toString('utf8'); try { body = raw ? JSON.parse(raw) : {}; } catch { return res.status(400).json({ ok: false, code: 'failed', error: 'cuerpo no válido' }); } }
      const b64 = String(body.audio_base64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
      if (!b64) return res.status(400).json({ ok: false, code: 'failed', error: 'audio_base64 requerido' });
      buf = Buffer.from(b64, 'base64'); mime = String(body.mime || 'audio/webm').split(';')[0]; lang = String(body.lang || '');
    }
    if (!buf.length) return res.status(400).json({ ok: false, code: 'failed', error: 'audio vacío' });
    const only = String((req.query && req.query.only) || '').split(',').map((s) => s.trim()).filter((s) => ['router', 'groq', 'openai', 'local'].includes(s));
    const out = await STT.transcribe(buf, { mime, lang, only: only.length ? only : null, by: 'panel' });
    if (out.ok) return res.status(200).json(out);
    /* compatibilidad con el motor del navegador anterior a la v215, que solo entendía code:'no-keys' */
    return res.status(HTTP_OF[out.code] || 502).json({ ...out, ...(out.code === 'no-engine' ? { legacy_code: 'no-keys' } : {}) });
  } catch (e) {
    return res.status(e.status || 500).json({ ok: false, code: e.status === 413 ? 'too-large' : 'failed', error: String(e?.message || e) });
  }
}
