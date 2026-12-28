// assets/pc2/nucleo.js — CONTROL 2 · lo que la interfaz DECIDE (puro: sin DOM, sin red; se prueba tal cual en Node)
// =====================================================================================================================
//   · PORTEADOR: la pestaña del panel lleva al servidor un Puente v224 que no sabe salir a internet. Aquí está su bucle
//     (hello → pull → /act del Puente → result; watch en paralelo; PARAR = /stop del Puente), con la entrada y la salida
//     inyectadas. El Puente no se toca: recibe { id, action, args } con sus propios nombres.
//   · EN DIRECTO: el modelo de lo que se ve (tareas, pasos, pregunta abierta, imagen) y cómo lo cambia cada suceso.
//   · Esperas crecientes (2 s → 60 s) y parada ante un 401: ningún bucle rápido, pase lo que pase (auditoría R0).
// Lo usan assets/pc2/porteador.js, app.js y barra.js. Lo prueba el banco del núcleo de Control (su sección H).
// =====================================================================================================================

export const NUCLEO_BUILD = 'pc2-1';
export const MAX_EDGE = 1568;

/* ───────────────────────────── utilidades ───────────────────────────── */
/** Espera creciente: 2 s, 4, 8… tope 60 s. n = fallos seguidos (1 = el primero). */
export const backoff = (n) => Math.min(60000, 2000 * Math.pow(2, Math.max(0, Math.min(8, (n | 0) - 1))));
/** Tamaño al que se reduce una captura: el lado largo, como mucho `edge`; nunca se agranda. */
export function fit(w, h, edge = MAX_EDGE) { w = Math.max(1, Math.round(+w || 0)); h = Math.max(1, Math.round(+h || 0)); const k = Math.min(1, edge / Math.max(w, h)); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), k }; }
/** Miniatura de 24×14 en grises a partir de los píxeles RGBA de un lienzo de 24×14 (para el detector «misma pantalla»). */
export function thumbFromRGBA(data) { const out = new Uint8Array(336); for (let i = 0; i < 336; i++) out[i] = Math.round((data[i * 4] * 299 + data[i * 4 + 1] * 587 + data[i * 4 + 2] * 114) / 1000); return out; }
/** Bytes → base64 sin depender de Buffer (navegador) ni de btoa (Node). */
export function b64(u8) { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; let s = ''; for (let i = 0; i < u8.length; i += 3) { const a = u8[i], b = i + 1 < u8.length ? u8[i + 1] : 0, c = i + 2 < u8.length ? u8[i + 2] : 0; s += A[a >> 2] + A[((a & 3) << 4) | (b >> 4)] + (i + 1 < u8.length ? A[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < u8.length ? A[c & 63] : '='); } return s; }

/* ───────────────────────────── el Puente v224 → el contrato ───────────────────────────── */
/** Lo que dice /hello del Puente → las capacidades del contrato. Solo se anuncia lo que ese Puente sabe hacer de verdad. */
export function bridgeCaps(hello) {
  const c = (hello && hello.caps) || {}; const f = (hello && hello.features) || {}; const a = [];
  /* Un Puente que ya habla el contrato (rev. 2 en adelante: el Puente 2) dice ÉL qué acciones sabe hacer, con los nombres del contrato:
     así, llevado por esta pestaña, también lee los elementos de la pantalla y actúa por elemento (ui_tree, el_click, el_type…). Por /act
     sigue contestando con la forma de siempre, que es la que entiende este porteador. El servidor descarta lo que no conozca. */
  if (Number(f.contract_rev) >= 2 && Array.isArray(f.actions) && f.actions.length)
    return { actions: f.actions.filter((x) => typeof x === 'string').slice(0, 60), interruptible: f.stop === true, idempotent_ids: f.queue === true, pointer: 'mouse', frames: false, user_activity: false, local_stop: false, screen_region: !!c.screenshot, max_image_edge: MAX_EDGE };
  if (c.screenshot) a.push('screenshot');
  if (c.mouse) a.push('click', 'mouse_move');
  if (c.mouse_drag) a.push('mouse_drag');
  if (c.mouse_hold) a.push('mouse_down', 'mouse_up');
  if (c.mouse_scroll) a.push('mouse_scroll');
  if (c.keyboard) a.push('type', 'key');
  if (c.key_hold) a.push('key_down', 'key_up');
  if (c.mouse || c.keyboard) a.push('release_all');
  if (c.apps) a.push('open_app', 'list_apps', 'close_app');
  if (c.window) a.push('window');
  if (c.clipboard) a.push('clipboard');
  if (c.shell) a.push('exec');
  if (c.fs) a.push('fs');
  /* un Puente anterior a la v224 no corta a medias ni recuerda ids: el servidor le manda solo acciones cortas y nunca reenvía */
  /* screen_region: el Puente captura la pantalla entera; quien la lleva (esta pestaña) recorta la zona pedida antes de reducirla */
  return { actions: a, interruptible: f.stop === true, idempotent_ids: f.queue === true, pointer: 'mouse', frames: false, user_activity: false, local_stop: false, screen_region: !!c.screenshot, max_image_edge: MAX_EDGE };
}
/** La zona pedida (píxeles REALES del escritorio) → el recorte dentro de la captura del Puente { sx, sy, sw, sh }, o null si no cae dentro. */
export function cropOf(region, raw) {
  if (!region || typeof region !== 'object' || !raw) return null;
  const W = Number(raw.width) || 0, H = Number(raw.height) || 0, ox = Number(raw.origin_x) || 0, oy = Number(raw.origin_y) || 0;
  let sx = Math.round(Number(region.x) - ox), sy = Math.round(Number(region.y) - oy), sw = Math.round(Number(region.w)), sh = Math.round(Number(region.h));
  if (![sx, sy, sw, sh].every(Number.isFinite) || !(W > 0) || !(H > 0) || sw < 1 || sh < 1) return null;
  if (sx < 0) { sw += sx; sx = 0; } if (sy < 0) { sh += sy; sy = 0; }
  sw = Math.min(sw, W - sx); sh = Math.min(sh, H - sy);
  return sw >= 8 && sh >= 8 ? { sx, sy, sw, sh } : null;
}
/** La respuesta de /act del Puente → { ok, ms, result } o { ok:false, ms, error:{ code, message } } (forma del contrato). */
export function actResult(status, json) {
  if (status === 401) return { ok: false, error: { code: 'permission', message: 'El Puente ha rechazado el código de esta pestaña (¿se reinició?). Hay que volver a conectarlo en Control del PC.' }, bridge_auth: true };
  if (status !== 200 || !json) return { ok: false, error: { code: 'failed', message: 'El Puente no ha contestado bien (' + status + ').' } };
  const r = json.result && typeof json.result === 'object' ? json.result : {}; const ms = Number(json.ms) || 0;
  if (r.stopped) return { ok: false, ms, error: { code: 'stopped', message: String(r.error || 'Detenido.').slice(0, 300) } };
  /* el Puente 2 dice el motivo con un código del contrato (`error_code`: «stale», «not_found», «bad_args»…); el de la v224, solo con su texto */
  const given = typeof r.error_code === 'string' && /^[a-z][a-z_]{1,29}$/.test(r.error_code) ? r.error_code : '';
  if (typeof r.error === 'string' && r.error) return { ok: false, ms, error: { code: given || (/BLOQUEADO/i.test(r.error) ? 'denied_by_device' : /Acción desconocida/i.test(r.error) ? 'unsupported' : 'failed'), message: r.error.slice(0, 400) } };
  return { ok: true, ms, result: r };
}
/** La captura del Puente (PNG entero, tamaño real) + su versión reducida → el resultado de `screenshot` del contrato. */
export function shotResult(raw, small, crop = null) {
  const ox = Number(raw.origin_x) || 0, oy = Number(raw.origin_y) || 0;
  /* con recorte, la «pantalla» de esta imagen es la ZONA: así un punto de la imagen ampliada cae en su píxel real */
  const screen = crop ? { w: crop.sw, h: crop.sh, ox: ox + crop.sx, oy: oy + crop.sy } : { w: Number(raw.width) || small.w, h: Number(raw.height) || small.h, ox, oy };
  return { image: { mime: small.mime, base64: small.base64, w: small.w, h: small.h }, screen, ...(small.thumb ? { thumb: small.thumb } : {}), ts: Date.now() };
}

/* ───────────────────────────── el porteador ───────────────────────────── */
/**
 * io = {
 *   server(op, body, signal?)            → Promise<{ status, json }>    POST /api/pc2-device (0 = sin red)
 *   bridge(path, body, { signal?, timeoutMs? }) → Promise<{ status, json }>    POST http://127.0.0.1:8765<path>
 *   shrink(base64Png, w, h, crop?)       → Promise<{ mime, base64, w, h, thumb? }>   reducir a ≤ 1568 px y sacar la miniatura (crop { sx,sy,sw,sh } = solo esa zona)
 *   sleep(ms) · abortable()              → { signal, abort() }
 *   renew?()                             → Promise<boolean>   pedir otra credencial (la del porteador dura 12 h)
 *   onState?(state)                      → se llama cuando cambia algo que la pantalla enseña
 * }
 * → { start(), stop(), state() }. state().phase: idle · connecting · waiting · acting · backoff · stopped · needs_bridge · needs_pair
 */
export function createCarrier(io) {
  const st = { running: false, phase: 'idle', reason: '', cursor: 0, stopSeen: 0, fails: 0, done: 0, current: null, bridge: null, since: 0 };
  let pollAbort = null;
  const set = (phase, reason = '') => { if (st.phase === phase && st.reason === reason) return; st.phase = phase; st.reason = reason; try { if (io.onState) io.onState({ ...st }); } catch { /* la pantalla no puede romper el bucle */ } };
  const halt = (phase, reason) => { st.running = false; st.current = null; set(phase, reason); return false; };
  const napFail = async () => { st.fails++; set('backoff', 'reintento en ' + Math.round(backoff(st.fails) / 1000) + ' s'); await io.sleep(backoff(st.fails)); };

  /** Saluda al Puente y al servidor. true si el bucle puede seguir. */
  async function hello() {
    set('connecting');
    let h; try { h = await io.bridge('/hello', {}, { timeoutMs: 8000 }); } catch { h = { status: 0 }; }
    if (h.status === 401) return halt('needs_bridge', 'El Puente no reconoce el código de este navegador: conéctalo otra vez en Control del PC.');
    if (h.status !== 200 || !h.json || !h.json.ok) return halt('needs_bridge', 'No veo el Puente en este equipo. ¿Está abierto?');
    st.bridge = { version: h.json.version, os: h.json.os, host: h.json.host };
    const r = await io.server('hello', { caps: bridgeCaps(h.json), state: {} });
    if (r.status === 401) { if (io.renew && await io.renew()) return hello(); return halt('needs_pair', 'La credencial de esta pestaña ya no vale.'); }
    if (r.status !== 200 || !r.json || !r.json.ok) return null;                 /* fallo pasajero: reintentar con espera */
    st.cursor = Number(r.json.cursor) || 0; st.stopSeen = Number(r.json.stop_seq) || 0; st.fails = 0;
    return true;
  }
  /** El servidor ha mandado parar: cortar en el Puente (mata la acción, suelta teclas y botones, vacía su cola) y decirlo. */
  async function onStop(seq, killed) {
    st.stopSeen = Math.max(st.stopSeen, Number(seq) || 0);
    try { await io.bridge('/stop', {}, { timeoutMs: 6000 }); } catch { /* si el Puente ha muerto, ya no hace nada */ }
    try { await io.server('event', { kind: 'stopped', stop_seq: st.stopSeen, killed: killed ? 1 : 0 }); } catch { /* lo sabrá en el siguiente pull */ }
  }
  /** Manda un resultado, reintentando la MISMA carga con espera creciente (nunca repite la acción). */
  async function sendResult(body) {
    for (let i = 1; i <= 6 && st.running; i++) {
      let r; try { r = await io.server('result', body); } catch { r = { status: 0 }; }
      if (r.status === 200) return true;
      if (r.status === 401) { if (!(io.renew && await io.renew())) { halt('needs_pair', 'La credencial de esta pestaña ya no vale.'); return false; } continue; }
      if (r.status === 400 || r.status === 413) return false;                   /* esa carga no va a entrar: no insistir */
      await io.sleep(backoff(i));
    }
    return false;
  }
  async function exec(env) {
    st.current = { id: env.id, name: env.name, since: Date.now() }; set('acting', env.name);
    const act = io.abortable(); const watch = io.abortable(); let stopped = false;
    /* vigilancia: mientras el Puente trabaja, una espera larga que vuelve en cuanto el servidor manda parar */
    const watching = (async () => {
      while (st.running && st.current && st.current.id === env.id) {
        let w; try { w = await io.server('watch', { stop_seq: st.stopSeen, wait_s: 25 }, watch.signal); } catch { w = null; }
        if (!st.current || st.current.id !== env.id) return;
        if (w && w.status === 200 && w.json && w.json.stop) { stopped = true; st.stopSeen = Math.max(st.stopSeen, Number(w.json.stop_seq) || 0); try { await io.bridge('/stop', {}, { timeoutMs: 6000 }); } catch { /* nada */ } act.abort(); return; }
        if (!w || w.status !== 200) await io.sleep(2000);
      }
    })();
    let out;
    try {
      const r = await io.bridge('/act', { id: env.id, action: env.name, args: env.args || {} }, { signal: act.signal, timeoutMs: (Number(env.timeout_ms) || 20000) + 5000 });
      out = actResult(r.status, r.json);
      if (out.ok && env.name === 'screenshot') {
        const raw = out.result;
        if (typeof raw.base64 !== 'string' || !raw.width) out = { ok: false, ms: out.ms, error: { code: 'failed', message: 'El Puente no ha devuelto una captura con su tamaño (¿es anterior a la v224?).' } };
        else { try { const want = env.args && env.args.region; const crop = want ? cropOf(want, raw) : null; if (want && !crop) throw Object.assign(new Error('zona'), { zona: true }); out = { ok: true, ms: out.ms, result: shotResult(raw, await io.shrink(raw.base64, raw.width, raw.height, crop), crop) }; } catch (e) { out = { ok: false, ms: out.ms, error: e && e.zona ? { code: 'bad_args', message: 'La zona pedida queda fuera de la pantalla.' } : { code: 'failed', message: 'No he podido reducir la captura en este navegador.' } }; } }
      }
    } catch (e) { out = { ok: false, error: { code: 'failed', message: 'No he podido hablar con el Puente de este equipo. Si cerraste su ventana, vuelve a abrirlo.' } }; }
    /* se suelta la vigilancia y NO se la espera: el resultado sale ya (la espera larga del servidor puede tardar en cerrarse) */
    st.current = null; watch.abort(); watching.catch(() => {});
    if (stopped) out = { ok: false, error: { code: 'stopped', message: 'Detenido.' } };
    const sent = await sendResult({ id: env.id, ok: out.ok, ms: out.ms || 0, ...(out.ok ? { result: out.result } : { error: out.error }) });
    if (stopped) { try { await io.server('event', { kind: 'stopped', stop_seq: st.stopSeen, killed: 1 }); } catch { /* lo sabrá en el siguiente pull */ } }
    if (sent) st.done++;
    if (out.bridge_auth) halt('needs_bridge', out.error.message);
  }
  async function loop() {
    let ok = await hello();
    while (st.running) {
      if (ok === null) { await napFail(); if (!st.running) break; ok = await hello(); continue; }
      if (!ok) break;
      set('waiting'); const t0 = Date.now(); pollAbort = io.abortable();
      let r; try { r = await io.server('pull', { cursor: st.cursor, wait_s: 25, stop_seq: st.stopSeen }, pollAbort.signal); } catch { r = { status: 0 }; }
      pollAbort = null; if (!st.running) break;
      if (r.status === 401) { if (io.renew && await io.renew()) { ok = await hello(); continue; } halt('needs_pair', 'La credencial de esta pestaña ya no vale.'); break; }
      if (r.status === 409) { ok = await hello(); continue; }
      if (r.status === 429) { set('backoff', 'el servidor pide calma'); await io.sleep(Math.max(2, Math.min(300, Number(r.json && r.json.retry_after_s) || 30)) * 1000); continue; }
      if (r.status !== 200 || !r.json) { await napFail(); continue; }
      const j = r.json; const acts = Array.isArray(j.actions) ? j.actions : [];
      if (Number(j.stop_seq) > st.stopSeen) await onStop(j.stop_seq, false);
      if (!acts.length) { if (Date.now() - t0 < 1000 && !j.stop && !j.nudge) { await napFail(); } else st.fails = 0; continue; }   /* un sondeo que vuelve vacío al instante cuenta como fallo: nunca un bucle rápido */
      st.fails = 0;
      for (const env of acts) { if (!st.running) break; st.cursor = Math.max(st.cursor, Number(env.seq) || 0); await exec(env); }
    }
    if (st.phase !== 'needs_bridge' && st.phase !== 'needs_pair') set('stopped');
  }
  return {
    start() { if (st.running) return; st.running = true; st.since = Date.now(); st.fails = 0; loop().catch(() => { st.running = false; set('stopped', 'error'); }); },
    /** Apagar el porteador (cerrar la pestaña, o el dueño lo desactiva): corta el sondeo y se despide. */
    async stop() { if (!st.running) return; st.running = false; if (pollAbort) pollAbort.abort(); try { await io.server('event', { kind: 'bye' }); } catch { /* da igual */ } set('stopped'); },
    state: () => ({ ...st }),
  };
}

/* ───────────────────────────── «En directo»: el modelo de la pantalla ───────────────────────────── */
export const emptyLive = () => ({ seq: 0, tasks: {}, order: [], devices: {}, says: [], dirty: new Set() });
/** El estado entero (lo que devuelve boot) → modelo. */
export function liveFromBoot(boot) {
  const m = emptyLive(); m.seq = Number(boot && boot.last_seq) || 0;
  for (const d of (boot && boot.devices) || []) m.devices[d.id] = d;
  for (const t of [...((boot && boot.tasks) || []), ...((boot && boot.recent) || [])]) { m.tasks[t.id] = { ...t, steps: (t.steps || []).slice(-80) }; m.order.push(t.id); }
  return m;
}
/** Los aparatos que este modelo da por conectados, en una palabra (ids ordenados): se compara con el `online` de cada espera larga. */
export const onlineKey = (m) => Object.values((m && m.devices) || {}).filter((d) => d && d.online).map((d) => d.id).sort().join(',');
/** ¿Lo que este modelo tiene por conectado ya NO casa con quién lo está de verdad? `r` = una respuesta de la espera larga (un servidor
 *  anterior no manda `online`: entonces no se sabe, y no se recarga por esto). */
export const presenceChanged = (m, r) => !!r && typeof r.online === 'string' && r.online !== onlineKey(m);
/** Aplica un suceso al modelo. Devuelve qué hay que repintar: 'task:<id>' · 'shot:<id>' · 'devices' · 'says' · 'reload' (pedir boot otra vez). */
export function applyEvent(m, ev) {
  if (!ev || typeof ev !== 'object') return '';
  if (Number(ev.seq) > m.seq) m.seq = Number(ev.seq);
  if (ev.type === 'device') return 'reload';
  if (ev.type === 'say') { m.says.push({ device: ev.device, ...(ev.say || {}) }); if (m.says.length > 20) m.says.shift(); return 'says'; }
  const id = ev.task; if (!id) return '';
  let t = m.tasks[id];
  if (ev.type === 'task') {
    /* la vista que manda el servidor trae el estado entero menos los pasos (esos llegan uno a uno): se conservan los que ya había */
    if (ev.view) m.tasks[id] = { ...ev.view, steps: t && t.steps && t.steps.length ? t.steps : (ev.view.steps || []), point: t ? t.point || null : null };
    else if (t) { t.state = ev.state; t.reason = ev.reason; }
    if (!m.order.includes(id)) m.order.unshift(id);
    return 'task:' + id;
  }
  if (!t) return 'reload';                                   /* un suceso de una tarea que no conocemos: nos hemos perdido algo */
  if (ev.type === 'step' && ev.step) { t.steps = [...(t.steps || []), ev.step].slice(-80); t.doing = ''; t.point = null; if (ev.actions != null) t.actions = ev.actions; if (ev.left) t.left = ev.left; return 'task:' + id; }
  if (ev.type === 'doing') { t.doing = ev.doing || ''; t.doingText = ev.text || ''; t.point = ev.point || null; return 'task:' + id; }
  if (ev.type === 'confirm') { t.confirm = ev.confirm || null; t.state = 'confirming'; return 'task:' + id; }
  if (ev.type === 'answer') { t.confirm = null; return 'task:' + id; }
  if (ev.type === 'shot') { t.shot = ev.shot || t.shot; t.point = null; return 'shot:' + id; }
  if (ev.type === 'note') return 'task:' + id;
  return '';
}
/** La tarea que hay que enseñar primero: la que espera un sí, si no la que trabaja, si no la más reciente. */
export function mainTask(m) { const list = m.order.map((id) => m.tasks[id]).filter(Boolean); return list.find((t) => t.confirm) || list.find((t) => t.state === 'running' || t.state === 'confirming') || list.find((t) => t.state === 'paused') || list[0] || null; }
export const isLive = (t) => !!t && ['running', 'confirming', 'paused'].includes(t.state);
/** ¿Este suceso CIERRA una tarea (terminada, parada, con fallo)? Entonces el historial tiene una fila nueva. */
export const closes = (ev) => !!ev && ev.type === 'task' && !!ev.state && !['running', 'confirming', 'paused'].includes(ev.state);
/** Dónde va el anillo que marca el punto sobre la imagen (en %; la imagen se pinta entera, sin recortar). */
export function marker(point, shot) { if (!point || !shot || !(shot.w > 0) || !(shot.h > 0)) return null; const x = Math.max(0, Math.min(100, point.x / shot.w * 100)), y = Math.max(0, Math.min(100, point.y / shot.h * 100)); return { left: x.toFixed(2) + '%', top: y.toFixed(2) + '%' }; }

/* ───────────────────────────── textos ───────────────────────────── */
export const STATE_TEXT = { running: 'Trabajando', confirming: 'Esperando tu respuesta', paused: 'En pausa', done: 'Terminada', stopped: 'Parada', failed: 'Con fallo', interrupted: 'Interrumpida' };
export const REASON_TEXT = { budget: 'Ha llegado al tope de acciones o de tiempo de esta tarea.', no_answer: 'Nadie contestó a su pregunta a tiempo.', user_input: 'Has tocado el ratón o el teclado.', user: 'La has puesto en pausa.', idle: 'Se cerró sola por inactividad.',
  /* quién la paró o la cerró (lo que el servidor apunta en `reason`) */
  panel: 'La paraste tú.', voz: 'La paraste de viva voz.', 'en el aparato': 'Se paró en el propio aparato.', 'el agente': 'La paró el agente.', 'apagado por el dueño': 'Apagaste ese aparato.', 'dispositivo revocado': 'Quitaste ese aparato.',
  'cerrada por el dueño': 'La diste por terminada.', finished: 'El agente la dio por terminada.', stop: 'Se paró.', open: '', resumed: '', mode: '', pace: '' };
export const KIND_TEXT = { look: 'mirar', move: 'moverse', change: 'cambiar', send: 'enviar', pay: 'pagar', delete: 'borrar', publish: 'publicar', install: 'instalar', exec: 'comando', files: 'archivos', close: 'cerrar', secret: 'dato secreto', login: 'iniciar sesión' };
export const LEVEL_TEXT = ['mirar', 'moverse', 'cambia algo', 'crítico'];
/** Icono (de assets/bytgon-studio-icons.svg / bytgon-icons.svg) y tono de un paso, por cómo acabó. */
export function stepLook(s) {
  if (!s) return { icon: 'circle', tone: '' };
  if (s.status === 'ok') return { icon: s.level === 0 ? 'eye' : 'circle-check', tone: 'ok' };
  if (s.status === 'denied') return { icon: 'ban', tone: 'warn' };
  if (s.status === 'blocked') return { icon: 'repeat', tone: 'warn' };
  if (s.status === 'stopped') return { icon: 'square', tone: 'stop' };
  return { icon: 'triangle-alert', tone: 'bad' };
}
/* ───────────────────────────── varias barras arriba ───────────────────────────── */
/**
 * Dónde va (px desde arriba) una barra fija que tiene que quedar DEBAJO de las otras barras de arriba que estén a la vista (la de
 * «Control del PC» de la v224, la del Companion, la del mando remoto): cada una tiene su «Parar» y ninguna puede tapar a otra.
 * `others` = [{ top, bottom } | null] medidos en la ventana; lo que no está en la franja de arriba no cuenta.
 */
export function stackTop(base, others, gap = 8) {
  let top = Math.max(0, Math.round(Number(base) || 0));
  for (const r of others || []) { if (!r) continue; const t = Number(r.top), b = Number(r.bottom); if (!Number.isFinite(t) || !Number.isFinite(b) || !(b > t) || t < -1 || t > 260) continue; top = Math.max(top, Math.round(b) + gap); }
  return top;
}

/* ───────────────────────────── en otro idioma ───────────────────────────── */
/**
 * Un traductor con un diccionario de la capa de idiomas de la casa ({ t: { frase: traducción }, p: [[expresión, plantilla]] }): frase exacta →
 * patrón (anclado; $1 = tal cual · $t1 = traducido si se puede · $T1 = tiene que poder traducirse) → la misma frase sin la puntuación que la
 * rodea. Devuelve la traducción, o null si no la hay. Lo usa la barra del chat, que se traduce ELLA (sus patrones —«abrir (.+)», «Va a (.+)»—
 * no deben alcanzar al resto del panel: por eso el panel no carga este diccionario en la capa), y el banco, para medir que el diccionario
 * cubre todo lo que se pinta. En /pc2.html traduce la capa de la casa, con el mismo diccionario.
 */
export function traductor(dict) {
  const norm = (s) => String(s == null ? '' : s).replace(/[\s\u00a0\u200b]+/g, ' ').trim();
  const T = Object.create(null); const d = dict && typeof dict === 'object' ? dict : {};
  for (const k of Object.keys(d.t && typeof d.t === 'object' ? d.t : {})) if (typeof d.t[k] === 'string' && d.t[k]) T[norm(k)] = d.t[k];
  const P = [];
  for (const e of (Array.isArray(d.p) ? d.p : [])) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || typeof e[1] !== 'string') continue;
    let s = e[0]; if (s[0] !== '^') s = '^(?:' + s + ')'; if (s[s.length - 1] !== '$' || s[s.length - 2] === '\\') s += '$';
    try { P.push([new RegExp(s), e[1]]); } catch { /* un patrón roto no rompe a los demás */ }
  }
  let depth = 0;
  const fill = (tpl, m) => { let bad = false; const out = tpl.replace(/\$([tT]?)(\d)/g, (_, tr, i) => { const g = m[+i]; if (g == null || g === '') return ''; if (!tr) return g; const x = both(norm(g)); if (x == null) { if (tr === 'T') bad = true; return g; } return x; }); return bad ? null : out; };
  function direct(key) { if (typeof T[key] === 'string') return T[key]; if (depth > 8) return null; depth++; try { for (const [re, tpl] of P) { const m = re.exec(key); if (m) { const r = fill(tpl, m); if (r != null) return r; } } } finally { depth--; } return null; }
  /* «Parar.» · «… Parar» · «sabe:» → la frase de dentro, con lo de alrededor tal cual (las comillas « » no se quitan: son parte de los patrones) */
  function framed(key) { const m = /^([^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ¿¡«"'(\[]*)(.*?)([\s:;.,…!?·•→›]*)$/.exec(key); if (!m || !m[2] || (!m[1] && !m[3])) return null; const r = direct(m[2]); return r == null ? null : m[1] + r + m[3]; }
  function both(key) { const r = direct(key); return r != null ? r : framed(key); }
  return (text) => { const k = norm(text); return k ? both(k) : null; };
}

/* (antes «117 de 120 acciones · 29 min»: se leía como «lleva 117 hechas». Son las que le QUEDAN de su tope, y se dice.) */
export const fmtLeft = (left) => (left ? (Number(left.actions) === 1 ? 'le queda 1 acción' : `le quedan ${left.actions} acciones`) + ` y ${left.minutes} min` : '');
export const fmtAgo = (t, now = Date.now()) => { const s = Math.max(0, Math.round((now - Number(t || 0)) / 1000)); return s < 5 ? 'ahora' : s < 60 ? 'hace ' + s + ' s' : s < 3600 ? 'hace ' + Math.round(s / 60) + ' min' : s < 172800 ? 'hace ' + Math.round(s / 3600) + ' h' : 'hace ' + Math.round(s / 86400) + ' días'; };
/** El código de emparejar de un enlace `…/pc2.html#par=ABCDEFGH` (o '' si no lo lleva). */
export const pairCodeOf = (hash) => { const m = /(?:^|[#&])par=([A-Za-z0-9-]{8,9})(?:&|$)/.exec(String(hash || '')); return m ? m[1].toUpperCase().replace(/[^A-Z0-9]/g, '') : ''; };
