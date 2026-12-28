// lib/pc2-say.js — CONTROL 2 · LO QUE DICE UN APARATO (hablar con Bytgon sin tener el panel abierto)
// =====================================================================================================================
// El Companion funciona con el panel abierto «y también de la otra manera». La otra manera es esta: un aparato
// emparejado (la extensión de un navegador, un teléfono) habla con el agente por SU canal de dispositivo.
// Su credencial NO es la sesión del dueño. Lo que puede hacer con ella lo decide el dueño con UNA casilla por aparato
// («Puede hablar con Bytgon»: `talk`, apagada de fábrica) y, aun con ella, queda acotado AQUÍ:
//   · say      abre un turno de una conversación del chat principal… ACOTADO (lo acota quien abre el turno,
//              lib/pc2-turn.js: el agente solo consulta y maneja ESE aparato; lo que venga de una página viaja como
//              DATO). Antes de abrir nada, la frase pasa por el reconocedor de órdenes de voz: «para» PARA y «sí» / «no»
//              contestan la pregunta abierta de ESE aparato, sin modelo de por medio.
//   · reply    la respuesta, por espera larga con cursor (sin sondeos rápidos).      · cancel  la corta.
//   · conv     el índice de conversaciones recientes (título y fecha) y los mensajes de UNA: solo lo que escribieron la
//              persona y el agente, recortado; ni resultados de herramientas, ni adjuntos, ni nada del sistema.
//   · mascot   el dibujo de la mascota (no pide la casilla: es un dibujo; lo ve cualquier aparato emparejado).
//   · hear     audio → texto con el motor de voz de la casa (puede costar: lleva su tope por hora).
//   · confirm  contestar una pregunta de permiso de una tarea de ESE aparato. Lo delicado (nivel 3), nunca desde aquí.
// Nunca: archivos, memoria, claves, ajustes, otros aparatos, emparejar a otros, confirmar lo delicado.
// Cada pieza de la casa (quién abre el turno, quién lee las conversaciones, la mascota, la voz) se INYECTA; si falta,
// esa operación contesta «unsupported» y lo demás sigue (así un servidor sin esa parte no se rompe, y el banco las finge).
// =====================================================================================================================
import crypto from 'node:crypto';
import { tasks as theTasks } from './pc2-task.js';

export const SAY_BUILD = '287.0';
const rid = (p, n = 9) => p + crypto.randomBytes(n).toString('base64url');
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim().slice(0, n);
const convId = (v) => { const s = String(v == null ? '' : v); return /^[A-Za-z0-9_.-]{1,80}$/.test(s) ? s : ''; };
const fail = (status, code, error, extra = {}) => ({ ok: false, status, code, error, ...extra });
const NO_TALK = () => fail(403, 'no_talk', 'El dueño no ha dado permiso a este aparato para hablar con Bytgon. Se activa en Control → Dispositivos («Puede hablar con Bytgon»).');
const NONE = (what) => fail(501, 'unsupported', 'Este Bytgon todavía no sabe ' + what + ' desde un aparato.');
/** El texto visible de un mensaje guardado (cadena, o partes de tipo texto). Lo demás —imágenes, adjuntos— se queda fuera. */
export function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter((p) => p && (p.type === 'text' || p.type === 'input_text' || p.type === 'output_text') && typeof p.text === 'string').map((p) => p.text).join('\n');
  return '';
}

/* ───────── la casa, por defecto (cada módulo se carga al usarlo) ───────── */
async function houseConvIndex() {
  const m = await import('./conv-store.js'); const ix = await m.readIndex(); const c = (ix && ix.conversations) || {};
  return { active: ix && ix.active && typeof ix.active === 'object' ? ix.active.id : (ix && ix.active) || '', items: Object.values(c) };
}
async function houseConvLoad(id) { const m = await import('./conv-store.js'); return m.load(id); }
async function houseMascot() {
  /* Desde la v281 lo que el servidor sabe de la mascota está JUNTO en lib/mc-mascota.js: el dibujo del Pixel Lab (o el publicado a mano de
     antes) y los ocho colores del dragón, que el panel sube a sus preferencias. Es la MISMA que pintan el panel, los labs y la extensión:
     un aparato tiene que recibir esa, no otra compuesta aquí. Si esa pieza no está (una casa anterior), lo de siempre. */
  try { const mc = await import('./mc-mascota.js'); if (mc && typeof mc.mascotaDeLaCasa === 'function') { const m = await mc.mascotaDeLaCasa(); if (m && m.etag) return { etag: m.etag, doc: m.doc || null, name: m.name || '', palette: m.palette || null }; } } catch { /* sin esa pieza: sigue */ }
  const px = await import('./px-store.js'); const r = px.mascot(); let palette = null;
  /* (casa sin lib/mc-mascota.js) el dibujo, del almacén del Pixel Lab; los colores, de las preferencias del panel si los guarda */
  try { const pn = await import('./pn-store.js'); const g = pn.get || (pn.default && pn.default.get); const p = typeof g === 'function' ? g() : null; if (p && p.mascot && typeof p.mascot.palette === 'object') palette = p.mascot.palette; } catch { palette = null; }
  return { etag: r.etag, doc: r.doc || null, name: r.name || '', palette };
}
async function houseStt(buf, o) { const m = await import('./stt.js'); return m.transcribe(buf, o); }
async function houseTurn(req) { const m = await import('./pc2-turn.js'); return m.turns().run(req); }

export function createSays({ tasks = null, now = Date.now, turn = houseTurn, convIndex = houseConvIndex, convLoad = houseConvLoad, mascot = houseMascot, stt = houseStt, opts = {} } = {}) {
  const T = tasks || theTasks();
  const O = { perHour: 30, hearPerHour: 120, keepMs: 10 * 60000, turnMs: 12 * 60000, maxText: 4000, maxMsgs: 60, maxMsgChars: 8000, convItems: 30, convLast: 40, convChars: 4000, hearBytes: 1500000, eventsKeep: 200, ...opts };
  const says = new Map();      /* «aparato|id» → lo dicho y su respuesta */
  const active = new Map();    /* aparato → id del turno en marcha (uno a la vez) */
  const hits = new Map();
  const can = (dev) => !!dev && dev.enabled !== false && dev.talk === true;
  function hit(key, max, ms) { const t = now(); const l = (hits.get(key) || []).filter((x) => t - x < ms); if (l.length >= max) { hits.set(key, l); return false; } l.push(t); hits.set(key, l); return true; }
  const wake = (s) => { for (const w of [...s.waiters]) { s.waiters.delete(w); clearTimeout(w.timer); w.resolve(); } };
  function push(s, ev) {
    if (s.done || !ev || typeof ev !== 'object') return;
    if (ev.type === 'delta' && typeof ev.text === 'string') s.partial = (s.partial + ev.text).slice(-60000);
    else if (ev.type === 'text' && typeof ev.text === 'string') s.partial = ev.text.slice(-60000);   /* el texto entero de una ronda */
    else if (ev.type === 'tool' || ev.type === 'notice') { s.events.push({ seq: ++s.seq, type: ev.type, ...(ev.name ? { name: clean(ev.name, 60) } : {}), ...(ev.state ? { state: clean(ev.state, 12) } : {}), ...(ev.text ? { text: clean(ev.text, 300) } : {}) }); if (s.events.length > O.eventsKeep) s.events.shift(); }
    else return;
    wake(s);
  }
  function finish(s, out) {
    if (s.done) return;
    s.done = true; clearTimeout(s.timer); s.endedAt = now();
    if (out && out.ok) { s.ok = true; s.text = String(out.text == null ? s.partial : out.text).slice(0, 60000); }
    else { s.ok = false; const e = (out && out.error) || {}; s.error = { code: clean(e.code || 'servidor', 30), message: clean(e.message || 'No he podido contestar.', 300), ...(Number(e.retry_s) > 0 ? { retry_s: Math.round(Number(e.retry_s)) } : {}) }; }
    if (active.get(s.device) === s.id) active.delete(s.device);
    wake(s);
    const t = setTimeout(() => says.delete(s.device + '|' + s.id), O.keepMs); if (t.unref) t.unref();
  }
  const cutAll = (deviceId, code = 'cortado') => { for (const s of says.values()) if (s.device === deviceId && !s.done) { try { s.ac.abort(); } catch { /* nada */ } finish(s, { ok: false, error: { code, message: 'Cortado.' } }); } };
  function cleanMessages(list) {
    if (!Array.isArray(list)) return null;
    const out = [];
    for (const m of list.slice(-O.maxMsgs)) { if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue; const text = clean(textOf(m.content != null ? m.content : m.text), O.maxMsgChars); if (text) out.push({ role: m.role, content: text }); }
    return out.length ? out : null;
  }

  /** DECIR algo. → { ok, say, done:false } (hay turno: la respuesta se recoge con reply) · { ok, say, done:true, control, text } (era una orden: hecha) */
  async function say(dev, b = {}) {
    if (!can(dev)) return NO_TALK();
    const text = clean(b.text, O.maxText); if (!text) return fail(400, 'bad_request', 'Falta el texto.');
    const id = /^[A-Za-z0-9_.-]{1,80}$/.test(String(b.id || '')) ? String(b.id) : rid('y_');   /* el id lo pone el aparato (como en las acciones); si no, se le da uno */
    const key = dev.id + '|' + id; const prev = says.get(key);
    if (prev) return { ok: true, say: id, done: prev.done, repeated: true };   /* el mismo id no abre otro turno (un reintento de red no repite la pregunta) */
    const conv = convId(b.conv); const lang = b.lang === 'en' ? 'en' : 'es';
    /* 1 · ¿es una orden de viva voz? Parar gana a todo; «sí» y «no» contestan la pregunta abierta de ESTE aparato */
    const v = await T.voice(text, { conv, by: 'aparato: ' + clean(dev.name, 30), lang, device: dev.id, busy: active.has(dev.id) });
    if (v && v.pass === false) {
      if (v.did === 'stop') cutAll(dev.id);
      const s = { id, device: dev.id, conv, done: true, ok: true, text: v.say || '', control: v.did, partial: '', events: [], seq: 0, waiters: new Set(), at: now(), endedAt: now() };
      says.set(key, s); const t = setTimeout(() => says.delete(key), O.keepMs); if (t.unref) t.unref();
      return { ok: true, say: id, done: true, control: { did: v.did, task: v.task || '' }, text: v.say || '' };
    }
    /* 2 · un turno a la vez por aparato, con tope por hora */
    if (active.has(dev.id)) return fail(409, 'busy', 'Bytgon todavía está contestando a lo anterior: espera a que termine o córtalo.', { say: active.get(dev.id) });
    if (typeof turn !== 'function') return NONE('abrir un turno');
    if (!hit('say|' + dev.id, O.perHour, 3600000)) return fail(429, 'slow_down', 'Demasiadas preguntas seguidas desde este aparato: espera unos minutos.', { retry_after_s: 600 });
    const s = { id, device: dev.id, conv, done: false, ok: null, text: '', partial: '', events: [], seq: 0, error: null, at: now(), ac: new AbortController(), waiters: new Set(), timer: null };
    says.set(key, s); active.set(dev.id, id);
    const c = b.context && typeof b.context === 'object' ? b.context : null;
    const context = c ? { url: clean(c.url, 300), title: clean(c.title, 200), selection: clean(c.selection, 4000) } : null;
    s.timer = setTimeout(() => { if (!s.done) { try { s.ac.abort(); } catch { /* nada */ } finish(s, { ok: false, error: { code: 'tarda', message: 'Bytgon tarda demasiado en contestar. Lo he cortado.' } }); } }, O.turnMs); if (s.timer.unref) s.timer.unref();
    (async () => {
      let out;
      try { out = await turn({ id, device: { id: dev.id, name: dev.name, kind: dev.kind }, conv, text, context, messages: cleanMessages(b.messages), lang, signal: s.ac.signal, onEvent: (ev) => push(s, ev) }); }
      catch (e) { out = { ok: false, error: { code: 'servidor', message: String((e && e.message) || e).slice(0, 200) } }; }
      if (out && out.conv && !s.conv) s.conv = convId(out.conv);
      finish(s, out);
    })();
    return { ok: true, say: id, done: false, conv: s.conv };
  }
  /** La respuesta (espera larga). cursor = último suceso visto; chars = cuánto texto tiene ya el aparato. */
  async function reply(dev, b = {}, { signal = null } = {}) {
    if (!can(dev)) return NO_TALK();
    const s = says.get(dev.id + '|' + String(b.id || '')); if (!s) return fail(404, 'no_say', 'Esa pregunta ya no está (caducó o no es de este aparato).');
    const cursor = Number(b.cursor) || 0; const chars = Math.max(0, Number(b.chars) || 0);
    const fresh = () => s.done || s.seq > cursor || s.partial.length > chars;
    if (!fresh()) {
      await new Promise((resolve) => {
        const w = { resolve, timer: null }; w.timer = setTimeout(() => { s.waiters.delete(w); resolve(); }, Math.max(1, Math.min(25, Number(b.wait_s) || 25)) * 1000); if (w.timer.unref) w.timer.unref();
        s.waiters.add(w);
        if (signal) { const gone = () => { if (s.waiters.delete(w)) { clearTimeout(w.timer); resolve(); } }; if (signal.aborted) gone(); else signal.addEventListener('abort', gone, { once: true }); }
      });
    }
    const base = { ok: true, say: s.id, done: s.done, cursor: s.seq, events: s.events.filter((e) => e.seq > cursor), ...(s.conv ? { conv: s.conv } : {}) };
    if (!s.done) return { ...base, delta: s.partial.slice(chars), chars: s.partial.length };
    if (s.ok) return { ...base, text: s.text, ...(s.control ? { control: { did: s.control } } : {}) };
    return { ...base, error: s.error };
  }
  /** Cortar una pregunta en marcha. Quien abrió el turno recibe la señal (y pausa el turno en el servidor). */
  function cancel(dev, b = {}) {
    if (!can(dev)) return NO_TALK();
    const s = says.get(dev.id + '|' + String(b.id || '')); if (!s) return { ok: true, cancelled: false };
    if (s.done) return { ok: true, cancelled: false, done: true };
    try { s.ac.abort(); } catch { /* nada */ }
    finish(s, { ok: false, error: { code: 'cortado', message: 'Cortado.' } });
    return { ok: true, cancelled: true };
  }
  /** Las conversaciones, para SEGUIRLAS desde el aparato. what: 'index' (de fábrica) | 'load' { id } */
  async function conv(dev, b = {}) {
    if (!can(dev)) return NO_TALK();
    if (b.what === 'load') {
      const id = convId(b.id); if (!id) return fail(400, 'bad_request', 'Falta la conversación.');
      if (typeof convLoad !== 'function') return NONE('leer una conversación');
      const r = await convLoad(id); if (!r || r.found === false) return fail(404, 'not_found', 'Esa conversación no existe.');
      const all = (Array.isArray(r.messages) ? r.messages : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => ({ role: m.role, text: clean(textOf(m.content), O.convChars), at: Number(m.ts) || 0, mid: clean(m.mid, 64) })).filter((m) => m.text);
      const last = Math.max(1, Math.min(O.convLast, Number(b.last) || O.convLast));
      return { ok: true, id, title: clean(r.summary, 80), messages: all.slice(-last), more: Math.max(0, all.length - last), updated: Number(r.updatedAt) || 0 };
    }
    if (typeof convIndex !== 'function') return NONE('listar las conversaciones');
    const ix = await convIndex(); const items = (Array.isArray(ix && ix.items) ? ix.items : []).filter((x) => x && convId(x.id))
      .sort((a, c2) => (Number(c2.updatedAt) || 0) - (Number(a.updatedAt) || 0)).slice(0, O.convItems)
      .map((x) => ({ id: x.id, title: clean(x.title || x.summary || x.lastPreview, 80), updated: Number(x.updatedAt) || 0, count: Number(x.count) || 0 }));
    return { ok: true, active: convId(ix && ix.active), items };
  }
  /** El dibujo de la mascota (con huella: si el aparato ya lo tiene, no viaja otra vez). No pide la casilla. */
  async function mascotOf(dev, b = {}) {
    if (!dev || dev.enabled === false) return fail(403, 'disabled', 'El dueño tiene apagado este aparato.');
    if (typeof mascot !== 'function') return NONE('dar la mascota');
    const m = await mascot(); const etag = clean(m && m.etag, 40) || 'none';
    const pal = m && m.palette && typeof m.palette === 'object' ? Object.fromEntries(Object.entries(m.palette).filter(([k, v]) => /^[a-z0-9_]{1,16}$/i.test(k) && /^#[0-9a-f]{3,8}$/i.test(String(v))).slice(0, 16)) : null;
    const tag = etag + (pal ? '.' + crypto.createHash('sha1').update(JSON.stringify(pal)).digest('hex').slice(0, 8) : '');
    if (b.etag && String(b.etag) === tag) return { ok: true, same: true, etag: tag };
    return { ok: true, etag: tag, doc: (m && m.doc) || null, palette: pal && Object.keys(pal).length ? pal : null };
  }
  /** Audio → texto. Puede costar (según el motor de voz de la casa): pide la casilla y lleva tope por hora. */
  async function hear(dev, b = {}) {
    if (!can(dev)) return NO_TALK();
    if (typeof stt !== 'function') return NONE('pasar voz a texto');
    const a = b.audio && typeof b.audio === 'object' ? b.audio : {}; const mime = /^audio\/[a-z0-9.+-]{1,30}$/i.test(String(a.mime || '')) ? String(a.mime) : '';
    if (!mime || typeof a.base64 !== 'string' || !a.base64) return fail(400, 'bad_request', 'Falta el audio ({ mime, base64 }).');
    let buf; try { buf = Buffer.from(a.base64, 'base64'); } catch { buf = null; }
    if (!buf || !buf.length) return fail(400, 'bad_request', 'El audio no es base64 válido.');
    if (buf.length > O.hearBytes) return fail(413, 'too_large', 'El audio es demasiado largo: manda frases de menos de un minuto.');
    if (!hit('hear|' + dev.id, O.hearPerHour, 3600000)) return fail(429, 'slow_down', 'Demasiado audio seguido desde este aparato: espera unos minutos.', { retry_after_s: 600 });
    const r = await stt(buf, { mime, lang: b.lang === 'en' ? 'en' : b.lang === 'es' ? 'es' : '', by: 'pc2-device' });
    if (!r || r.ok === false) return fail(502, clean((r && r.code) || 'failed', 30), clean((r && (r.error || r.message)) || 'No he podido pasar la voz a texto.', 300));
    return { ok: true, text: clean(r.text, O.maxText), ...(r.empty ? { empty: true } : {}) };
  }
  /** Contestar una pregunta de permiso de una tarea de ESTE aparato. Lo delicado (nivel 3) no se contesta desde aquí. */
  function confirm(dev, b = {}) {
    if (!can(dev)) return NO_TALK();
    const t = T.get(b.task); if (!t || t.device !== dev.id || !t.confirm) return fail(404, 'no_confirm', 'Esa pregunta ya no está abierta.');
    const ans = String(b.answer || '');
    if (ans === 'stop' || ans === 'no') return T.answer(t.id, b.confirm, ans, 'aparato: ' + clean(dev.name, 30));
    if (ans !== 'yes') return fail(400, 'bad_request', 'Respuesta desconocida: yes · no · stop.');   /* «siempre» tampoco: eso es del dueño */
    if (t.confirm.level >= 3) return fail(403, 'critical_here', 'Eso hay que confirmarlo en tu panel de Bytgon.');
    return T.answer(t.id, b.confirm, 'yes', 'aparato: ' + clean(dev.name, 30));
  }
  /** El aparato se ha revocado o apagado: lo que tuviera en marcha se corta. */
  const drop = (deviceId) => cutAll(deviceId, 'cortado');
  return { say, reply, cancel, conv, mascot: mascotOf, hear, confirm, drop, _says: says, _opts: O };
}

let SAYS = null;
export function says() { if (!SAYS) SAYS = createSays(); return SAYS; }
export default { SAY_BUILD, createSays, says, textOf };
