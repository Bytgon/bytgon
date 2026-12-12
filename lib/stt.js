// lib/stt.js — VOZ A TEXTO ÚNICA de Bytgon (v215)
// =====================================================================================================================
// Hasta la v214 había dos caminos separados: el micrófono del panel (api/transcribe.js: solo una key DIRECTA de Groq u OpenAI,
// leída en crudo del entorno → con dos keys guardadas mandaba «Bearer k1,k2» y fallaba) y el editor de vídeo (lib/video-subtitles.js,
// con motores locales). Quien solo tenía el Bytgon Router —lo recomendado— no tenía voz fuera de Chrome, ni en Telegram.
//
// Aquí hay UN orden, para el micro del chat, las notas de voz de Telegram y lo que venga (la llamada):
//   1 · Bytgon Router  (/v1/audio/transcriptions, con la key del usuario y el mejor modelo de transcripción de su catálogo)
//   2 · key propia de Groq (whisper-large-v3-turbo)   3 · key propia de OpenAI (whisper-1)
//   4 · whisper.cpp LOCAL si está instalado en este equipo (gratis, sin claves; lo instala el Video Studio)
// y un error con CÓDIGO cuando no hay ninguno o todos fallan, para que la pantalla diga la verdad:
//   no-engine · no-credit · auth · too-large · busy · failed
// La norma de gasto de Proveedores (lib/pv-caps.js) se respeta: con «solo gratis» únicamente se usa el motor local.
//
// Sin dependencias nuevas. ffmpeg (si existe) pasa el audio a WAV 16 kHz mono antes de enviarlo: es lo que todos los motores
// entienden y lo único que acepta whisper.cpp. Sin ffmpeg, los motores en la nube reciben el audio tal cual llegó.
// =====================================================================================================================
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import PK from './provider-keys.js';

export const STT_BUILD = '215.0';
export const MAX_BYTES = 24 * 1024 * 1024;
const ROUTER_DEFAULT_BASE_URL = 'https://api.bytgon.com/v1';
const routerBase = () => String(process.env.BYTGON_ROUTER_BASE_URL || ROUTER_DEFAULT_BASE_URL).replace(/\/+$/, '');
/* mismo orden de preferencia que chat.bytgon.com (lib/chat-agents.js): rápido, barato y bueno en español primero */
const ROUTER_PREF = [/whisper-large-v3-turbo/, /voxtral-mini-transcribe/, /gpt-4o-mini-transcribe/, /^nova-3/, /gemini-3\.5-transcribe/, /whisper-1$/, /qwen3-asr-flash/];
const ROUTER_FALLBACK_MODEL = 'whisper-large-v3-turbo';

const fail = (code, error, extra = {}) => ({ ok: false, code, error, ...extra });
const key1 = (provider) => { try { return PK.firstKey(provider) || ''; } catch { return ''; } };
const iso1 = (lang) => { const m = /^([a-zA-Z]{2})/.exec(String(lang || '').trim()); return m && !/^au/i.test(String(lang)) ? m[1].toLowerCase() : ''; };
function extFor(mime) { const m = String(mime || '').toLowerCase(); if (m.includes('wav')) return 'wav'; if (m.includes('ogg') || m.includes('opus')) return 'ogg'; if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a'; if (m.includes('mpeg') || m.includes('mp3')) return 'mp3'; if (m.includes('flac')) return 'flac'; return 'webm'; }

/* ───────────────────────── utilidades de proceso ───────────────────────── */
function run(cmd, args, { timeoutMs = 60000, input = null } = {}) {
  return new Promise((resolve) => {
    let out = '', err = '', done = false; let child;
    try { child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { return resolve({ ok: false, code: -1, out: '', err: String(e.message || e) }); }
    const t = setTimeout(() => { if (done) return; done = true; try { child.kill('SIGKILL'); } catch { /* ya terminó */ } resolve({ ok: false, code: -2, out, err: 'tiempo agotado' }); }, timeoutMs);
    child.stdout.on('data', (d) => { if (out.length < 2e6) out += d; }); child.stderr.on('data', (d) => { if (err.length < 2e5) err += d; });
    child.on('error', (e) => { if (done) return; done = true; clearTimeout(t); resolve({ ok: false, code: -1, out, err: String(e.message || e) }); });
    child.on('close', (code) => { if (done) return; done = true; clearTimeout(t); resolve({ ok: code === 0, code, out, err }); });
    try { if (input) child.stdin.end(input); else child.stdin.end(); } catch { /* sin stdin */ }
  });
}
let _ffmpeg; export function ffmpegPath() {
  if (_ffmpeg !== undefined) return _ffmpeg;
  for (const c of [process.env.FFMPEG_PATH, '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg']) { try { if (c && fs.existsSync(c)) return (_ffmpeg = c); } catch { /* siguiente */ } }
  for (const d of String(process.env.PATH || '').split(path.delimiter)) { for (const n of ['ffmpeg', 'ffmpeg.exe']) { try { const p = path.join(d, n); if (d && fs.existsSync(p)) return (_ffmpeg = p); } catch { /* siguiente */ } } }
  return (_ffmpeg = null);
}
const tmpName = (ext) => path.join(os.tmpdir(), 'byt-stt-' + crypto.randomBytes(6).toString('hex') + '.' + ext);
const rmQuiet = (f) => { try { fs.unlinkSync(f); } catch { /* ya no está */ } };
/** audio cualquiera → WAV PCM 16 kHz mono (Buffer) con ffmpeg; null si no hay ffmpeg o no se pudo */
export async function toWav16k(buf, mime) {
  const ff = ffmpegPath(); if (!ff) return null;
  const src = tmpName(extFor(mime)), dst = tmpName('wav');
  try { fs.writeFileSync(src, buf); const r = await run(ff, ['-loglevel', 'error', '-y', '-i', src, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dst], { timeoutMs: 45000 }); if (!r.ok || !fs.existsSync(dst)) return null; const wav = fs.readFileSync(dst); return wav.length > 44 ? wav : null; }
  catch { return null; } finally { rmQuiet(src); rmQuiet(dst); }
}
export const wavSeconds = (wav) => (wav && wav.length > 44 ? (wav.length - 44) / 32000 : 0);

/* ───────────────────────── guardas de calidad ───────────────────────── */
/* frases que los modelos de transcripción «oyen» en el silencio o el ruido (créditos de subtítulos, despedidas de vídeo) */
const HALLUCINATION_RE = /^[\s.¡!¿?,…-]*(gracias por ver( el v[ií]deo)?|subt[ií]tulos (realizados|hechos|creados)? ?(por|de) .{0,60}|subt[ií]tulos por la comunidad de amara\.org|suscr[ií]bete( al canal)?|thanks? (you )?for watching|thank you\.?|you|bye\.?|\[(m[uú]sica|music|silencio|silence|aplausos|risas)\]|\((m[uú]sica|music|silencio|silence)\)|m[uú]sica|\.+)[\s.¡!¿?,…-]*$/i;
export const isHallucination = (text) => { const t = String(text || '').trim(); return !t || HALLUCINATION_RE.test(t); };
const clean = (text) => String(text || '').replace(/\s+/g, ' ').replace(/\[BLANK_AUDIO\]|\[_[A-Z_]+_\]/g, '').trim();

/* ───────────────────────── motores ───────────────────────── */
async function postWhisper({ endpoint, apiKey, model, buf, mime, lang, headers = {}, timeoutMs = 60000 }) {
  const fd = new FormData(); fd.append('model', model); const l = iso1(lang); if (l) fd.append('language', l); fd.append('response_format', 'json');
  fd.append('file', new Blob([buf], { type: mime || 'audio/webm' }), 'audio.' + extFor(mime));
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs); let r, raw;
  try { r = await fetch(endpoint, { method: 'POST', headers: { Authorization: 'Bearer ' + apiKey, ...headers }, body: fd, signal: ctl.signal }); raw = await r.text(); }
  catch (e) { const er = new Error(ctl.signal.aborted ? 'tiempo agotado' : String(e.message || e)); er.status = 0; throw er; } finally { clearTimeout(t); }
  let data; try { data = raw ? JSON.parse(raw) : null; } catch { data = { raw }; }
  if (!r.ok) { const msg = (data && (data.error && (data.error.message || data.error) || data.message || data.raw)) || ('HTTP ' + r.status); const er = new Error(String(typeof msg === 'string' ? msg : JSON.stringify(msg)).slice(0, 300)); er.status = r.status; er.codeHint = data && data.error && (data.error.code || data.error.type) || ''; throw er; }
  const cost = Number(r.headers.get('x-bytgon-cost')); return { text: String((data && data.text) || ''), usd: Number.isFinite(cost) ? cost : null };
}
let _routerModel = { at: 0, base: '', id: null };
/** mejor modelo de transcripción del catálogo del Router (caché de 10 min); nunca lanza */
export async function routerSttModel(apiKey) {
  const forced = String(process.env.BYTGON_STT_MODEL || '').trim(); if (forced) return forced;
  const base = routerBase(); if (_routerModel.id && _routerModel.base === base && Date.now() - _routerModel.at < 600e3) return _routerModel.id;
  let id = null;
  try { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 9000); const r = await fetch(base + '/models', { headers: { Authorization: 'Bearer ' + apiKey, 'x-bytgon-source': 'bytgon-superagent' }, signal: ctl.signal }); clearTimeout(t);
    if (r.ok) { const j = await r.json(); const list = (j && j.data || []).filter((m) => (m.bytgon && m.bytgon.type || m.type) === 'stt').map((m) => String(m.id)); for (const re of ROUTER_PREF) { const hit = list.find((x) => re.test(x)); if (hit) { id = hit; break; } } if (!id) id = list[0] || null; } } catch { /* sin catálogo: se usa el de respaldo */ }
  _routerModel = { at: Date.now(), base, id: id || ROUTER_FALLBACK_MODEL }; return _routerModel.id;
}
export function _resetCaches() { _routerModel = { at: 0, base: '', id: null }; _ffmpeg = undefined; }

/* whisper.cpp local: de uno en uno (un servidor pequeño no aguanta dos a la vez) */
let _localQueue = 0, _localChain = Promise.resolve(); const LOCAL_MAX_WAIT = 2;
async function localWhisper() { try { const VS = await import('./video-subtitles.js'); const bin = VS.findWhisperCpp && VS.findWhisperCpp(); const model = VS.findWhisperModel && VS.findWhisperModel(); return bin && model ? { bin, model } : null; } catch { return null; } }
async function sttLocal(wav, lang) {
  const L = await localWhisper(); if (!L) { const e = new Error('whisper.cpp no está instalado'); e.code = 'no-engine'; throw e; }
  if (_localQueue > LOCAL_MAX_WAIT) { const e = new Error('el motor local está ocupado con otras transcripciones'); e.code = 'busy'; throw e; }
  _localQueue++;
  const job = _localChain.then(async () => {
    const src = tmpName('wav');
    try {
      fs.writeFileSync(src, wav); const secs = wavSeconds(wav);
      const threads = String(Math.max(1, Math.min(4, (os.cpus() || []).length || 2)));
      const r = await run(L.bin, ['-m', L.model, '-f', src, '-nt', '-np', '-t', threads, '-l', iso1(lang) || 'auto'], { timeoutMs: Math.min(240000, 30000 + Math.round(secs * 8000)) });
      if (!r.ok) { const e = new Error(r.code === -2 ? 'el motor local ha tardado demasiado' : ('whisper.cpp: ' + (r.err || r.out).slice(-200))); e.code = 'failed'; throw e; }
      return { text: r.out, model: path.basename(L.model).replace(/^ggml-|\.bin$/g, '') };
    } finally { rmQuiet(src); }
  });
  _localChain = job.catch(() => { /* la cola sigue aunque una falle */ });
  try { return await job; } finally { _localQueue--; }
}

async function policyNow() { try { const C = await import('./pv-caps.js'); return C.policy ? C.policy() : 'auto'; } catch { return 'auto'; } }

/** Qué motores hay disponibles AHORA, en el orden en que se usarían (para Diagnóstico y para los avisos). No gasta ni llama a nadie. */
export async function listEngines() {
  const pol = await policyNow(); const onlyFree = pol === 'free'; const L = await localWhisper(); const ff = !!ffmpegPath();
  const rk = key1('bytgon_router'), gk = key1('groq'), ok = key1('openai');
  return {
    policy: pol, ffmpeg: ff,
    engines: [
      { id: 'router', label: 'Bytgon Router', ready: !!rk && !onlyFree, why: !rk ? 'sin conectar' : onlyFree ? 'la norma de gasto es «solo gratis»' : '', pays: 'tu saldo del Router' },
      { id: 'groq', label: 'Groq (tu key)', ready: !!gk && !onlyFree, why: !gk ? 'sin key' : onlyFree ? 'la norma de gasto es «solo gratis»' : '', pays: 'tu cuenta de Groq' },
      { id: 'openai', label: 'OpenAI (tu key)', ready: !!ok && !onlyFree, why: !ok ? 'sin key' : onlyFree ? 'la norma de gasto es «solo gratis»' : '', pays: 'tu cuenta de OpenAI' },
      { id: 'local', label: 'Motor local (whisper.cpp)', ready: !!L && ff, why: !L ? 'no está instalado en este equipo' : !ff ? 'falta ffmpeg' : '', pays: 'gratis, en tu equipo', model: L ? path.basename(L.model).replace(/^ggml-|\.bin$/g, '') : null },
    ],
  };
}

/**
 * Transcribe un audio. Nunca lanza: devuelve { ok:true, text, engine, model, ms, seconds, billing, tried } o { ok:false, code, error, tried }.
 *   buf   Buffer con el audio (webm/ogg/m4a/mp3/wav…)      mime  tipo declarado por quien lo grabó
 *   lang  'es', 'es-ES', 'auto' o vacío                     only  ['router','groq','openai','local'] para forzar (pruebas, diagnóstico)
 */
export async function transcribe(buf, { mime = 'audio/webm', lang = '', only = null, by = '' } = {}) {
  const t0 = Date.now(); const tried = [];
  if (!buf || !buf.length) return fail('failed', 'No ha llegado audio.', { tried });
  if (buf.length > MAX_BYTES) return fail('too-large', 'El audio es demasiado largo (máximo 24 MB).', { tried });
  const info = await listEngines(); const want = (id) => (!only || only.includes(id)) && info.engines.find((e) => e.id === id && e.ready);
  if (!info.engines.some((e) => e.ready && (!only || only.includes(e.id)))) {
    const onlyFree = info.policy === 'free';
    return fail('no-engine', onlyFree ? 'Con la norma de gasto «solo gratis» hace falta el motor de voz local, y no está instalado en este equipo.' : 'Tu Bytgon todavía no tiene con qué pasar la voz a texto: conecta el Bytgon Router (o una key de Groq u OpenAI) en Proveedores.', { tried, policy: info.policy });
  }
  const wav = await toWav16k(buf, mime); const seconds = wav ? Math.round(wavSeconds(wav) * 10) / 10 : null;
  if (wav && seconds !== null && seconds < 0.25) return { ok: true, text: '', engine: 'none', model: null, ms: Date.now() - t0, seconds, billing: { pocket: 'none', usd: 0 }, tried, empty: true };
  const send = wav || buf, sendMime = wav ? 'audio/wav' : mime;
  const done = (engine, model, text, billing) => { const txt = clean(text); return { ok: true, text: isHallucination(txt) ? '' : txt, engine, model, ms: Date.now() - t0, seconds, billing, tried, ...(isHallucination(txt) ? { empty: true } : {}), ...(by ? { by } : {}) }; };
  let credit = false, authBad = false;
  if (want('router')) { const k = key1('bytgon_router'); const model = await routerSttModel(k);
    try { const r = await postWhisper({ endpoint: routerBase() + '/audio/transcriptions', apiKey: k, model, buf: send, mime: sendMime, lang, headers: { 'x-bytgon-source': 'bytgon-superagent' } }); return done('router', model, r.text, { pocket: 'router', usd: r.usd }); }
    catch (e) { tried.push({ engine: 'router', model, status: e.status || 0, error: String(e.message || e).slice(0, 200) }); if (e.status === 402) credit = true; if (e.status === 401 || e.status === 403) authBad = true; } }
  if (want('groq')) { try { const r = await postWhisper({ endpoint: 'https://api.groq.com/openai/v1/audio/transcriptions', apiKey: key1('groq'), model: 'whisper-large-v3-turbo', buf: send, mime: sendMime, lang }); return done('groq', 'whisper-large-v3-turbo', r.text, { pocket: 'own-key', usd: null }); }
    catch (e) { tried.push({ engine: 'groq', status: e.status || 0, error: String(e.message || e).slice(0, 200) }); if (e.status === 401 || e.status === 403) authBad = true; } }
  if (want('openai')) { try { const r = await postWhisper({ endpoint: 'https://api.openai.com/v1/audio/transcriptions', apiKey: key1('openai'), model: 'whisper-1', buf: send, mime: sendMime, lang }); return done('openai', 'whisper-1', r.text, { pocket: 'own-key', usd: null }); }
    catch (e) { tried.push({ engine: 'openai', status: e.status || 0, error: String(e.message || e).slice(0, 200) }); if (e.status === 402 || e.status === 429) credit = credit || /quota|billing|insufficient/i.test(String(e.message)); if (e.status === 401 || e.status === 403) authBad = true; } }
  if (want('local') && wav) { try { const r = await sttLocal(wav, lang); return done('local', r.model, r.text, { pocket: 'free', usd: 0 }); }
    catch (e) { tried.push({ engine: 'local', status: 0, error: String(e.message || e).slice(0, 200), code: e.code || 'failed' }); if (e.code === 'busy' && tried.length === 1) return fail('busy', 'El motor de voz local está ocupado: espera unos segundos y repite.', { tried }); } }
  const last = tried[tried.length - 1] || {};
  if (credit) return fail('no-credit', 'El proveedor de voz no tiene saldo ahora mismo' + (tried[0] && tried[0].engine === 'router' ? ' (Bytgon Router). Recarga o instala el motor de voz local, que es gratis.' : '.'), { tried });
  if (authBad && tried.every((x) => x.status === 401 || x.status === 403)) return fail('auth', 'La clave del proveedor de voz no es válida: revísala en Proveedores.', { tried });
  return fail('failed', 'No se ha podido transcribir' + (last.error ? ': ' + last.error : '.'), { tried });
}

export default { STT_BUILD, MAX_BYTES, transcribe, listEngines, routerSttModel, toWav16k, wavSeconds, ffmpegPath, isHallucination, _resetCaches };
