// lib/vz-speak.js — v239 · la voz natural de la llamada: texto → audio por el Bytgon Router (de pago). No guarda nada en disco.
//
//   info({ env, userKeys })               → { ok, ready, code?, why?, model, voices, voice, per_1k_chars, per_minute, limit_chars_hour, used_chars_hour }
//   speak({ text, voice, env, userKeys }) → { ok:true, buf, mime, model, voice, chars, cost, seconds } | { ok:false, status, code, error }
//
// Reglas: · una frase cada vez (hasta 800 caracteres): es lo que va diciendo el agente en la llamada, no un lector de documentos;
//         · TOPE por hora (BYTGON_CALL_TTS_MAX_CHARS_HOUR, de fábrica 60.000 caracteres ≈ una hora hablando sin parar): si algo se
//           acelera, la voz natural se corta sola y la llamada sigue con la voz del navegador, que es gratis;
//         · el modelo lo elige el catálogo del Router (BYTGON_CALL_TTS_MODEL lo fija) y la clave nunca sale del servidor.
import * as mr from './media-router.js';
import BC from './bc-client.js';

export const VZ_BUILD = '239.0';
const CHARS_PER_MIN = 900;      // lo que se dice en un minuto hablando sin parar (≈150 palabras)
const MAX_TEXT = 800;
const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : null; };
const spent = [];               // [momento, caracteres] de la última hora
export function hourChars(now = Date.now()) { while (spent.length && now - spent[0][0] > 3600000) spent.shift(); return spent.reduce((a, x) => a + x[1], 0); }
export function maxHourChars(env = process.env) { const n = Number(env && env.BYTGON_CALL_TTS_MAX_CHARS_HOUR); return Number.isFinite(n) && n >= 500 ? Math.floor(n) : 60000; }
export function _reset() { spent.length = 0; }

async function pickModel(env, key) {
  const cat = await mr.loadCatalog({ provider: 'bytgon_router', key, env });
  const want = String((env && env.BYTGON_CALL_TTS_MODEL) || '').trim();
  return mr.pickBest(cat, 'tts', want ? { prefer: want } : {});
}
function voiceOf(m, env, asked) {
  const voices = Array.isArray(m && m.voices) ? m.voices.map(String) : (m && m.options && Array.isArray(m.options.voice) ? m.options.voice.map(String) : []);
  const dv = String((env && env.BYTGON_CALL_TTS_VOICE) || '').trim();
  return { voices, voice: asked && voices.includes(String(asked)) ? String(asked) : (voices.includes(dv) ? dv : (voices[0] || null)) };
}

export async function info({ env = process.env, userKeys = {} } = {}) {
  const key = BC.routerKey(userKeys, env);
  if (!key) return { ok: true, ready: false, code: 'no-router', why: 'Para la voz natural hace falta el Bytgon Router: conéctalo en Proveedores. Mientras, la llamada usa la voz del navegador, que es gratis.' };
  let m = null;
  try { m = await pickModel(env, key); } catch { return { ok: true, ready: false, code: 'unreachable', why: 'No se ha podido consultar el Router ahora. La llamada sigue con la voz del navegador.' }; }
  if (!m) return { ok: true, ready: false, code: 'no-model', why: 'El Router no ofrece ahora ningún modelo de voz. La llamada sigue con la voz del navegador.' };
  const k = num(m.pricing && m.pricing.per_1k_chars); const v = voiceOf(m, env, null);
  return { ok: true, ready: true, model: m.id, voices: v.voices.slice(0, 60), voice: v.voice, free: !!m.free, per_1k_chars: k, per_minute: k != null ? Math.round(k * CHARS_PER_MIN * 10) / 10000 : null, currency: 'USD', limit_chars_hour: maxHourChars(env), used_chars_hour: hourChars() };
}

export async function speak({ text, voice = null, env = process.env, userKeys = {}, timeoutMs = 30000 } = {}) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!t) return { ok: false, status: 400, code: 'empty', error: 'No hay texto que decir.' };
  if (t.length > MAX_TEXT) return { ok: false, status: 400, code: 'too-long', error: 'La voz natural dice una frase cada vez (hasta ' + MAX_TEXT + ' caracteres).' };
  const key = BC.routerKey(userKeys, env);
  if (!key) return { ok: false, status: 409, code: 'no-router', error: 'Falta conectar el Bytgon Router (Proveedores).' };
  if (hourChars() + t.length > maxHourChars(env)) return { ok: false, status: 429, code: 'limit', error: 'Se ha alcanzado el tope de voz natural por hora de este Bytgon. La llamada sigue con la voz del navegador.' };
  let m = null; try { m = await pickModel(env, key); } catch {}
  if (!m) return { ok: false, status: 503, code: 'no-model', error: 'El Router no ofrece ahora ningún modelo de voz.' };
  const v = voiceOf(m, env, voice).voice;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(BC.routerBase(env) + '/audio/speech', { method: 'POST', redirect: 'error', signal: ctl.signal,
      headers: { ...(mr.ROUTER_SOURCE_HEADER || {}), Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m.id, input: t, response_format: 'mp3', ...(v ? { voice: v } : {}) }) });
    if (!r.ok) {
      let msg = ''; try { const j = JSON.parse(await r.text()); msg = String((j && j.error && (j.error.message || j.error)) || '').slice(0, 200); } catch {}
      if (r.status === 401 || r.status === 403) return { ok: false, status: 409, code: 'auth', error: 'El Router no acepta la clave de este Bytgon.' };
      if (r.status === 402) return { ok: false, status: 402, code: 'no-credit', error: 'No queda saldo en el Router para la voz natural.' };
      if (r.status === 429) return { ok: false, status: 429, code: 'rate', error: 'El Router pide ir más despacio.' };
      return { ok: false, status: 502, code: 'platform', error: 'El Router no ha podido generar la voz' + (msg ? ' (' + msg + ')' : '') + '.' };
    }
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 64) return { ok: false, status: 502, code: 'empty-audio', error: 'El Router ha devuelto un audio vacío.' };
    spent.push([Date.now(), t.length]);
    const k = num(m.pricing && m.pricing.per_1k_chars); const c = num(r.headers.get('x-bytgon-cost'));
    return { ok: true, buf, mime: String(r.headers.get('content-type') || 'audio/mpeg').split(';')[0], model: m.id, voice: v, chars: t.length, cost: c != null ? c : (k != null ? Math.round(k * t.length * 1000) / 1e6 : null), seconds: num(r.headers.get('x-bytgon-audio-seconds')) };
  } catch (e) {
    return (e && e.name === 'AbortError') ? { ok: false, status: 504, code: 'timeout', error: 'El Router ha tardado demasiado con la voz.' } : { ok: false, status: 502, code: 'unreachable', error: 'No se ha podido llegar al Router.' };
  } finally { clearTimeout(tm); }
}

export default { VZ_BUILD, info, speak, hourChars, maxHourChars, _reset };
