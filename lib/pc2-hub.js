// lib/pc2-hub.js — CONTROL 2 · EL CANAL DEL DISPOSITIVO (en memoria)
// =====================================================================================================================
// Por aquí pasan las acciones del servidor a un dispositivo y vuelven sus resultados. El dispositivo es quien llama
// (sondeo largo): el servidor nunca abre una conexión hacia él. Garantías (las prueba el banco del núcleo de Control):
//   · UNA en vuelo por dispositivo: no se entrega otra acción hasta tener el resultado de la anterior.
//   · Cada acción tiene un id único. Un resultado repetido no hace nada («duplicate»); uno de antes de un reinicio, tampoco («orphan»).
//   · Una acción que nadie recogió a tiempo se SACA de la cola: nunca llega tarde, cuando ya nadie la espera.
//   · Una acción entregada cuyo resultado no llega NO se reenvía (salvo que conste que el dispositivo no la recibió y recuerda
//     ids): se da por «resultado desconocido» y se manda PARAR al dispositivo, para que no siga con ella por su cuenta.
//   · PARAR: sube stop_seq, despierta al dispositivo (pull y watch vuelven al instante), vacía la cola y resuelve como
//     «stopped» todo lo que el servidor esperaba. Tras una parada no se entrega nada hasta que el dispositivo dice que ha
//     parado (o pasan unos segundos).
//   · Tras un reinicio del servidor la cola está vacía y la «época» cambia: el dispositivo tiene que volver a decir `hello`.
// Sin sondeos rápidos: las esperas son promesas con un único temporizador (unref) cada una.
// =====================================================================================================================
import crypto from 'node:crypto';

export const HUB_BUILD = '287.0';
const rid = (p, n = 9) => p + crypto.randomBytes(n).toString('base64url');
const E = (code, message) => ({ code, message });

export function createHub(opts = {}) {
  const O = { pullWaitMaxS: 25, connectWaitMs: 8000, graceMs: 5000, stopSettleMs: 3000, recentKeep: 200, onlineMs: 40000, now: Date.now, ...opts };
  const epoch = rid('e', 6);
  const chans = new Map();
  const listeners = new Set();
  const timer = (fn, ms) => { const t = setTimeout(fn, Math.max(0, ms)); if (t.unref) t.unref(); return t; };
  const emit = (type, device, data = {}) => { for (const fn of listeners) { try { fn({ type, device, ...data }); } catch { /* un oyente roto no rompe el canal */ } } };

  function chan(id) {
    let ch = chans.get(id);
    if (!ch) { ch = { id, helloed: false, seq: 0, queue: [], inflight: null, puller: null, watchers: new Set(), stopSeq: 0, stopAck: 0, blockedUntil: 0, blockTimer: null, lastSeen: 0, lastEnd: 0, caps: {}, targets: [], state: {}, recent: new Map(), want: null, frame: null, says: [] }; chans.set(id, ch); }
    return ch;
  }
  const touch = (ch) => { ch.lastSeen = O.now(); };
  const common = (ch) => ({ epoch, stop_seq: ch.stopSeq, ...(ch.want ? { want_frames: ch.want } : {}) });

  /* ───────── lado del dispositivo ───────── */
  /** Presencia y capacidades. Si había una acción en vuelo, el dispositivo se ha reiniciado a mitad: su resultado es desconocido. */
  function hello(id, { caps = {}, targets = [], state = {} } = {}) {
    const ch = chan(id); const was = online(ch); const before = JSON.stringify(ch.caps || {}); touch(ch);
    if (ch.inflight) { const w = ch.inflight; ch.inflight = null; clearTimeout(w.timer); w.resolve({ ok: false, id: w.env.id, delivered: true, error: E('unknown_result', 'El dispositivo se reinició mientras hacía esta acción: no se sabe si llegó a hacerla.') }); }
    if (ch.puller) { const old = ch.puller; ch.puller = null; clearTimeout(old.timer); old.resolve({ ok: true, actions: [], cursor: ch.seq, superseded: true, ...common(ch) }); }   /* era del proceso anterior: una acción entregada ahí no llegaría a nadie */
    ch.helloed = true; ch.caps = caps && typeof caps === 'object' ? caps : {}; ch.targets = Array.isArray(targets) ? targets.slice(0, 16) : []; ch.state = state && typeof state === 'object' ? state : {};
    /* `fresh`: ¿este saludo cambia algo para quien mira? (no estaba conectado, o ahora dice saber otra cosa). Un aparato que saluda una y
       otra vez diciendo lo mismo no es noticia: sin esto, cada saludo haría recargar el estado a todas las páginas abiertas. */
    emit('hello', id, { caps: ch.caps, fresh: !was || JSON.stringify(ch.caps) !== before });
    pump(ch);
    return { ok: true, cursor: ch.seq, ...common(ch), config: { pull_wait_s: O.pullWaitMaxS, watch_wait_s: O.pullWaitMaxS, result_keep: 60 } };
  }
  const needHello = (ch) => (ch.helloed ? null : { ok: false, status: 409, code: 'epoch', error: 'El servidor se ha reiniciado: vuelve a decir hello.', epoch });

  function deliver(ch, w) {
    ch.inflight = w; w.delivered = true; w.deliveredAt = O.now(); clearTimeout(w.timer);
    w.timer = timer(() => onNoResult(ch, w), (w.env.timeout_ms || 20000) + O.graceMs);
    return { ok: true, actions: [w.env], cursor: w.env.seq, ...common(ch) };
  }
  /** Si hay algo que entregar y alguien esperándolo, se entrega. */
  function pump(ch) {
    if (ch.inflight || !ch.queue.length || !ch.puller) return;
    const wait = ch.blockedUntil - O.now();
    if (wait > 0) { if (!ch.blockTimer) ch.blockTimer = timer(() => { ch.blockTimer = null; pump(ch); }, wait + 5); return; }
    const p = ch.puller; ch.puller = null; clearTimeout(p.timer);
    p.resolve(deliver(ch, ch.queue.shift()));
  }
  /** El dispositivo pide trabajo. Espera hasta wait_s; devuelve 0 o 1 acciones. */
  function pull(id, { cursor = 0, wait_s = 25, stop_seq = null, signal = null } = {}) {
    const ch = chan(id); touch(ch);
    const nh = needHello(ch); if (nh) return Promise.resolve(nh);
    /* una parada que el dispositivo aún no conoce va antes que cualquier acción */
    if (stop_seq != null && Number(stop_seq) < ch.stopSeq) return Promise.resolve({ ok: true, actions: [], cursor: Number(cursor) || 0, stop: true, ...common(ch) });
    if (ch.puller) { const old = ch.puller; ch.puller = null; clearTimeout(old.timer); old.resolve({ ok: true, actions: [], cursor: Number(cursor) || 0, superseded: true, ...common(ch) }); }   /* un solo sondeo por credencial */
    const w = ch.inflight;
    if (w && Number(cursor) < w.env.seq) {
      /* la respuesta que llevaba la acción se perdió por el camino: el dispositivo no la tiene */
      if (ch.caps && ch.caps.idempotent_ids === true) return Promise.resolve({ ok: true, actions: [w.env], cursor: w.env.seq, redelivered: true, ...common(ch) });
      ch.inflight = null; clearTimeout(w.timer);
      w.resolve({ ok: false, id: w.env.id, delivered: true, error: E('unknown_result', 'La acción se envió pero el dispositivo no confirma haberla recibido, y no recuerda identificadores: no se reenvía.') });
    }
    return new Promise((resolve) => {
      const secs = Math.max(1, Math.min(O.pullWaitMaxS, Number(wait_s) || O.pullWaitMaxS));
      const me = { resolve, timer: null };
      me.timer = timer(() => { if (ch.puller === me) ch.puller = null; resolve({ ok: true, actions: [], cursor: Number(cursor) || 0, ...common(ch) }); }, secs * 1000);
      ch.puller = me;
      /* si la conexión del dispositivo se corta mientras espera, ese sondeo ya no existe: una acción entregada ahí se perdería */
      if (signal) { const gone = () => { if (ch.puller === me) { ch.puller = null; clearTimeout(me.timer); resolve({ ok: true, actions: [], cursor: Number(cursor) || 0, gone: true, ...common(ch) }); } }; if (signal.aborted) gone(); else signal.addEventListener('abort', gone, { once: true }); }
      pump(ch);
    });
  }
  /** Vigilancia mientras el dispositivo ejecuta: vuelve en cuanto stop_seq sube. */
  function watch(id, { stop_seq = 0, wait_s = 25, signal = null } = {}) {
    const ch = chan(id); touch(ch);
    const nh = needHello(ch); if (nh) return Promise.resolve(nh);
    if (ch.stopSeq > Number(stop_seq)) return Promise.resolve({ ok: true, stop: true, ...common(ch) });
    return new Promise((resolve) => {
      const secs = Math.max(1, Math.min(O.pullWaitMaxS, Number(wait_s) || O.pullWaitMaxS));
      const me = { resolve, timer: null };
      me.timer = timer(() => { ch.watchers.delete(me); resolve({ ok: true, stop: false, ...common(ch) }); }, secs * 1000);
      ch.watchers.add(me);
      if (signal) { const gone = () => { if (ch.watchers.delete(me)) { clearTimeout(me.timer); resolve({ ok: true, stop: false, gone: true, ...common(ch) }); } }; if (signal.aborted) gone(); else signal.addEventListener('abort', gone, { once: true }); }
    });
  }
  /** El resultado de una acción. → 'accepted' · 'duplicate' · 'orphan' */
  function result(id, body = {}) {
    const ch = chan(id); touch(ch);
    const aid = String(body.id || '');
    const w = ch.inflight;
    if (w && w.env.id === aid) {
      ch.inflight = null; clearTimeout(w.timer); ch.lastEnd = O.now();
      const ok = body.ok !== false && !(body.error);
      const out = ok ? { ok: true, id: aid, delivered: true, ms: Number(body.ms) || (O.now() - w.deliveredAt), result: body.result && typeof body.result === 'object' ? body.result : {} }
        : { ok: false, id: aid, delivered: true, ms: Number(body.ms) || (O.now() - w.deliveredAt), error: body.error, result: body.result && typeof body.result === 'object' ? body.result : undefined };
      remember(ch, aid); w.resolve(out); pump(ch);
      return { ok: true, accepted: true, ...common(ch) };
    }
    if (ch.recent.has(aid)) return { ok: true, duplicate: true, ...common(ch) };
    return { ok: true, orphan: true, ...common(ch) };
  }
  function remember(ch, aid) { ch.recent.set(aid, O.now()); if (ch.recent.size > O.recentKeep) ch.recent.delete(ch.recent.keys().next().value); }
  /** Avisos del dispositivo. */
  function event(id, ev = {}) {
    const ch = chan(id); touch(ch);
    const kind = String(ev.kind || '');
    if (kind === 'stopped') { const s = Number(ev.stop_seq) || 0; if (s >= ch.stopAck) ch.stopAck = s; if (s >= ch.stopSeq) { ch.blockedUntil = 0; pump(ch); } emit('stopped', id, { stop_seq: s }); }
    else if (kind === 'local_stop') emit('local_stop', id, {});
    else if (kind === 'user_input') emit('user_input', id, {});
    else if (kind === 'state') { ch.state = ev.state && typeof ev.state === 'object' ? ev.state : ch.state; emit('state', id, { state: ch.state }); }
    else if (kind === 'frame') { if (ev.image && typeof ev.image === 'object') { ch.frame = { image: ev.image, screen: ev.screen || null, at: O.now() }; emit('frame', id, { frame: ch.frame }); } }
    else if (kind === 'say') { const text = String(ev.text || '').slice(0, 2000).trim(); if (text) { const s = { id: rid('s', 6), text, context: ev.context && typeof ev.context === 'object' ? { url: String(ev.context.url || '').slice(0, 300), title: String(ev.context.title || '').slice(0, 200), selection: String(ev.context.selection || '').slice(0, 1000) } : null, at: O.now() }; ch.says.push(s); if (ch.says.length > 20) ch.says.shift(); emit('say', id, { say: s }); return { ok: true, queued: true, ...common(ch) }; } }
    else if (kind === 'bye') {   /* se va a propósito: deja de contar como conectado YA (también sus vigilancias, que seguirían abiertas unos segundos) */
      ch.lastSeen = 0; if (ch.puller) { const p = ch.puller; ch.puller = null; clearTimeout(p.timer); p.resolve({ ok: true, actions: [], cursor: ch.seq, ...common(ch) }); }
      for (const wt of ch.watchers) { clearTimeout(wt.timer); wt.resolve({ ok: true, stop: false, gone: true, ...common(ch) }); } ch.watchers.clear();
      emit('bye', id, {});
    }
    else if (kind === 'log') emit('log', id, { level: String(ev.level || 'info').slice(0, 10), text: String(ev.text || '').slice(0, 500) });
    else return { ok: false, status: 400, code: 'bad_request', error: 'Aviso desconocido.' };
    return { ok: true, ...common(ch) };
  }

  /* ───────── lado del servidor ───────── */
  /** La acción no recibió resultado a tiempo: se da por desconocida y se manda parar al dispositivo (no puede seguir con ella sola). */
  function onNoResult(ch, w) {
    if (ch.inflight !== w) return;
    ch.inflight = null;
    w.resolve({ ok: false, id: w.env.id, delivered: true, error: E('timeout', 'El dispositivo no contestó a tiempo. Se le ha mandado parar; no se sabe si la acción llegó a hacerse.') });
    bump(ch, 'timeout');
  }
  function bump(ch, by) {
    ch.stopSeq++; ch.blockedUntil = O.now() + O.stopSettleMs;
    if (ch.puller) { const p = ch.puller; ch.puller = null; clearTimeout(p.timer); p.resolve({ ok: true, actions: [], cursor: ch.seq, stop: true, ...common(ch) }); }
    for (const wt of ch.watchers) { clearTimeout(wt.timer); wt.resolve({ ok: true, stop: true, ...common(ch) }); } ch.watchers.clear();
    emit('stop', ch.id, { stop_seq: ch.stopSeq, by });
  }
  /**
   * Manda UNA acción y espera su resultado. Nunca rechaza: resuelve con
   *   { ok:true, id, ms, result }  o  { ok:false, id, delivered, error:{ code, message } }
   * códigos propios del canal: offline (nadie la recogió: NO se hizo) · timeout / unknown_result (se entregó: puede haberse hecho) · stopped.
   */
  function send(id, { task = '', name, args = {}, timeout_ms = 20000, target = '' } = {}) {
    const ch = chan(id);
    const env = { id: rid('a_'), seq: ++ch.seq, task: String(task || ''), target: String(target || ''), name: String(name), args, timeout_ms: Math.max(1000, Math.min(600000, Number(timeout_ms) || 20000)) };
    return new Promise((resolve) => {
      let done = false;
      const w = { env, delivered: false, deliveredAt: 0, timer: null, resolve: (out) => { if (done) return; done = true; resolve(out); } };
      w.timer = timer(() => {
        if (w.delivered) return;
        const i = ch.queue.indexOf(w); if (i >= 0) ch.queue.splice(i, 1);
        w.resolve({ ok: false, id: env.id, delivered: false, error: E('offline', 'El dispositivo no está conectado (no ha recogido la acción). No se ha hecho nada.') });
      }, O.connectWaitMs + Math.max(0, ch.blockedUntil - O.now()));
      ch.queue.push(w); pump(ch);
    });
  }
  /** PARAR ese dispositivo: nada de lo pendiente se hará y lo que el servidor esperaba vuelve como «stopped». */
  function stop(id, { by = '' } = {}) {
    const ch = chan(id);
    const q = ch.queue.splice(0); for (const w of q) { clearTimeout(w.timer); w.resolve({ ok: false, id: w.env.id, delivered: false, error: E('stopped', 'Detenido antes de empezar.') }); }
    const w = ch.inflight; if (w) { ch.inflight = null; clearTimeout(w.timer); remember(ch, w.env.id); w.resolve({ ok: false, id: w.env.id, delivered: true, error: E('stopped', 'Detenido mientras se hacía.') }); }
    bump(ch, by || 'stop');
    return { ok: true, stop_seq: ch.stopSeq, was_running: !!w, dropped: q.length };
  }
  const online = (ch) => !!ch && ch.helloed && (!!ch.puller || ch.watchers.size > 0 || !!ch.inflight || O.now() - ch.lastSeen < O.onlineMs);
  function status(id) {
    const ch = chans.get(id);
    if (!ch) return { online: false, helloed: false, caps: {}, targets: [], state: {}, stop_seq: 0, queued: 0, inflight: null, last_seen: 0 };
    return { online: online(ch), helloed: ch.helloed, caps: ch.caps, targets: ch.targets, state: ch.state, stop_seq: ch.stopSeq, stop_ack: ch.stopAck, queued: ch.queue.length,
      inflight: ch.inflight ? { id: ch.inflight.env.id, name: ch.inflight.env.name, ms: O.now() - ch.inflight.deliveredAt } : null, last_seen: ch.lastSeen, says: ch.says.slice(-5) };
  }
  /** Despierta el sondeo de ese dispositivo SIN darle trabajo (hay algo que debe saber ya: una pregunta de permiso abierta o cerrada). */
  function nudge(id) { const ch = chans.get(id); if (!ch || !ch.puller) return false; const p = ch.puller; ch.puller = null; clearTimeout(p.timer); p.resolve({ ok: true, actions: [], cursor: ch.seq, nudge: true, ...common(ch) }); return true; }
  /** «En directo» pide (o deja de pedir) fotogramas a ese dispositivo. Se lo dice la próxima respuesta que reciba. */
  function wantFrames(id, want) { const ch = chan(id); ch.want = want && ch.caps && ch.caps.frames ? { fps: Math.max(0.2, Math.min(2, Number(want.fps) || 1)), edge: Math.max(320, Math.min(1568, Number(want.edge) || 960)) } : null; return ch.want; }
  /** Olvida un dispositivo (revocado o quitado): para lo que hubiera y cierra sus esperas. */
  function drop(id) { if (!chans.has(id)) return; stop(id, { by: 'revoked' }); chans.delete(id); }
  return { epoch, hello, pull, watch, result, event, send, stop, status, wantFrames, nudge, drop, on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, _chan: (id) => chans.get(id) || null, _opts: O };
}

/* el canal de la casa (uno por proceso) */
let HUB = null;
export function hub() { if (!HUB) HUB = createHub(); return HUB; }
export default { HUB_BUILD, createHub, hub };
