// lib/pc2-task.js — CONTROL 2 · LA SESIÓN DE TAREA
// =====================================================================================================================
// Una TAREA es «el agente está manejando ESE aparato para ESTO, en esta conversación». Vive en el servidor, dentro de la
// misma ejecución del Motor: el modelo pide pasos (lib/pc2-agent.js) y aquí cada paso pasa, en este orden, por
//   estado → presupuesto → ¿sabe hacerlo el aparato? → coordenadas → repetición → riesgo (¿pide un sí?) → ritmo → canal → registro.
// De aquí salen también los sucesos de «En directo» (una espera larga con cursor: nada de sondeos rápidos), las
// confirmaciones (las contesta una PERSONA desde cualquier pantalla del dueño, o el propio dueño en el chat), y PARAR:
//   stop() = cerrar la tarea · parar el aparato (corta la acción en curso, suelta teclas, vacía la cola) · soltar lo que el
//   servidor esperaba · negar la confirmación abierta · pausar el turno del Motor.
// Tras un reinicio del servidor no queda ninguna tarea en memoria: en el registro constan como «interrumpidas» y nada se
// reanuda ni se repite solo.
// =====================================================================================================================
import crypto from 'node:crypto';
import C, { Detector, SPEC } from './pc2-core.js';
import { pngThumb } from './pc2-png.js';
import V from '../assets/pc2/voz.js';   /* puro; vive en assets/ porque lo carga también la llamada del panel: no moverlo */
import { hub as theHub } from './pc2-hub.js';
import { devices as theDevices } from './pc2-devices.js';
import { log as theLog } from './pc2-log.js';

export const TASK_BUILD = '287.0';
const rid = (p, n = 9) => p + crypto.randomBytes(n).toString('base64url');
const TERMINAL = new Set(['done', 'stopped', 'failed', 'interrupted']);
/* «sí» en el chat. Sin \b: en una expresión sin /u, «í» no es letra y «sí,» no casaría. */
const YES = /^\s*(?:s[ií]|vale|ok(?:ay)?|de acuerdo|adelante|h[aá]zlo|confirmo|confirmado|claro|venga|dale|yes|yep|sure|go ahead|do it|confirm(?:ed)?|proceed)(?![\p{L}\p{N}])/iu;
const ord = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');

/* por defecto: pausar el turno del Motor y dejarle una nota, con los módulos de la casa (si están) */
async function housePauseTurn(conv, by) { try { const m = await import('./conv-live.js'); const f = m.command || (m.default && m.default.command); return f ? f(conv, '', 'pause', by || 'Control 2') : null; } catch { return null; } }
async function houseSteer(conv, text) { try { const m = await import('./ag-engine.js'); const f = m.steer || (m.default && m.default.steer); return f ? f(conv, text, rid('pc2n', 6)) : null; } catch { return null; } }

export function createTasks({ hub = null, devices = null, log = null, now = Date.now, pauseTurn = housePauseTurn, steer = houseSteer, opts = {} } = {}) {
  const H = hub || theHub(); const DV = devices || theDevices(); const LG = log || theLog();
  const O = { confirmMs: 120000, idleCloseMs: 10 * 60000, stepsKeep: 200, eventsKeep: 400, maxBatch: 6, stopLatchMs: 120000, timeoutCap: Infinity, resendMs: 90000, pace: C.PACE, budget: C.BUDGET, ...opts };
  const tasks = new Map(); const byKey = new Map();
  const events = []; let evSeq = 0; const evWaiters = new Set();

  /* ───────── sucesos para «En directo» ───────── */
  function emit(type, task, data = {}) {
    const ev = { seq: ++evSeq, t: now(), type, task: task ? task.id : '', device: task ? task.device : (data.device || ''), ...data };
    events.push(ev); if (events.length > O.eventsKeep) events.shift();
    for (const w of [...evWaiters]) { evWaiters.delete(w); clearTimeout(w.timer); w.resolve(); }
    return ev;
  }
  /** Sucesos posteriores a `since`. Si no hay, espera hasta wait_s (una sola espera: sin sondeo rápido). */
  async function eventsSince({ since = 0, wait_s = 25, signal = null } = {}) {
    const from = Number(since) || 0;
    const pick = () => events.filter((e) => e.seq > from);
    let out = pick();
    if (!out.length && wait_s > 0 && from <= evSeq) {
      await new Promise((resolve) => {
        const w = { resolve, timer: null }; w.timer = setTimeout(() => { evWaiters.delete(w); resolve(); }, Math.max(1, Math.min(25, Number(wait_s) || 25)) * 1000); if (w.timer.unref) w.timer.unref();
        evWaiters.add(w);
        if (signal) { const gone = () => { if (evWaiters.delete(w)) { clearTimeout(w.timer); resolve(); } }; if (signal.aborted) gone(); else signal.addEventListener('abort', gone, { once: true }); }
      });
      out = pick();
    }
    /* un cursor «del futuro» (el servidor se reinició y la cuenta empezó de cero): se dice, y el panel vuelve a pedir el estado entero.
       `online`: quién está conectado AHORA. Un aparato que se cae sin despedirse (se cierra la tapa, se va la red) no manda ningún
       suceso: deja de estar conectado cuando vence su plazo. Con esto la página lo nota al volver su espera, sin sondear nada más. */
    return { events: out, last_seq: evSeq, reset: from > evSeq, online: onlineKey() };
  }
  /** Los aparatos conectados ahora, en una palabra (sus ids ordenados): la misma cuenta que hace `snapshot()`. */
  function onlineKey() { try { return DV.list().filter((d) => H.status(d.id).online).map((d) => d.id).sort().join(','); } catch { return ''; } }

  /* ───────── utilidades de una tarea ───────── */
  const nap = (task, ms) => new Promise((resolve) => { if (!(ms > 0)) return resolve(); const done = () => { clearTimeout(t); task._naps.delete(done); resolve(); }; const t = setTimeout(done, ms); task._naps.add(done); });
  const wake = (task) => { for (const d of [...task._naps]) d(); };
  const budgetOf = (task) => (O.budget[task.mode === 'trust' && task.trustUntil > now() ? 'trust' : 'ask'] || O.budget.ask);
  function left(task) { const b = budgetOf(task); return { actions: Math.max(0, b.actions - (task.actions - task.budgetActions0)), minutes: Math.max(0, Math.round((task.budgetStart + b.ms - now()) / 60000)), max_actions: b.actions }; }
  const confirmView = (c) => (c ? { id: c.id, type: c.type, level: c.level, kind: c.kind, text: c.text, reasons: c.reasons, why: c.why, point: c.point, at: c.at, expires: c.expires, can_always: c.can_always } : null);
  /** Lo que se enseña de una tarea (sin imágenes ni nada interno). */
  function view(task, { steps = 60 } = {}) {
    return { id: task.id, device: task.device, device_name: task.device_name, kind: task.kind, conv: task.conv, goal: task.goal, state: task.state, reason: task.reason, mode: task.mode === 'trust' && task.trustUntil > now() ? 'trust' : 'ask', trust_until: task.trustUntil,
      pace: task.pace, unattended: !!task.unattended, created: task.createdAt, updated: task.updatedAt, actions: task.actions, left: left(task), confirm: confirmView(task.confirm), pending: task.pending ? { text: task.pending.text, kind: task.pending.kind, at: task.pending.at } : null,
      shot: task.shot ? { seq: task.shot.seq, w: task.shot.w, h: task.shot.h, at: task.shot.at } : null, doing: task.doing, steps: steps > 0 ? task.steps.slice(-steps) : [] };   /* ojo: slice(-0) devolvería TODOS */
  }
  const brief = (task) => ({ id: task.id, state: task.state, mode: view(task, { steps: 0 }).mode, pace: task.pace, left: left(task) });
  function setState(task, state, reason = '') { task.state = state; task.reason = reason; task.updatedAt = now(); emit('task', task, { state, reason, view: view(task, { steps: 0 }) }); }
  function record(task, rec) {
    const r = { n: ++task.n, at: now(), ...rec }; task.steps.push(r); if (task.steps.length > O.stepsKeep) task.steps.shift();
    task.updatedAt = r.at; LG.step(task.id, r); emit('step', task, { step: r, actions: task.actions, left: left(task) });
    return r;
  }

  /* ───────── abrir, cerrar ───────── */
  function sweep() {
    const t = now();
    for (const task of tasks.values()) {
      if (task.state === 'running' && !task.busy && t - task.updatedAt > O.idleCloseMs) finish(task, { reason: 'idle' });
      if (TERMINAL.has(task.state) && t - task.updatedAt > 30 * 60000) { tasks.delete(task.id); if (byKey.get(task.key) === task.id) byKey.delete(task.key); }
    }
  }
  /**
   * La tarea de esta conversación en ese aparato (la abre si no la hay). ctx = { conv, userMid, userText, unattended }.
   * → { ok:true, task } o { ok:false, code, error }
   */
  function open({ device, goal = '', ctx = {} } = {}) {
    sweep();
    const dev = typeof device === 'string' ? DV.get(device) : device;
    if (!dev) return { ok: false, code: 'no_device', error: 'That device does not exist (or was removed).' };
    if (!dev.enabled) return { ok: false, code: 'disabled', error: `The owner has switched off agent control for "${dev.name}". Tell them; it is turned on in Control → Devices.` };
    const conv = String(ctx.conv || '').slice(0, 96); const key = conv + '|' + dev.id; const turn = String(ctx.userMid || '');
    let task = tasks.get(byKey.get(key) || '');
    if (task && task.state === 'stopped') {
      const sameTurn = turn ? turn === task.stopTurn : now() - task.stoppedAt < O.stopLatchMs;
      if (sameTurn) return { ok: false, code: 'stopped', error: 'The user STOPPED this task. Do not call device_control again in this turn: tell them what was done and wait for their next message.' };
      task = null;
    }
    if (task && TERMINAL.has(task.state)) task = null;
    /* otra tarea (de otra conversación) ya maneja ese aparato: una a la vez */
    if (!task) for (const other of tasks.values()) if (other.device === dev.id && !TERMINAL.has(other.state) && other.key !== key) return { ok: false, code: 'busy', error: `"${dev.name}" is being handled by another task (${other.goal ? '"' + other.goal.slice(0, 80) + '"' : 'another conversation'}). One task at a time per device: ask the user to stop that one first.` };
    if (!task) {
      task = { id: rid('t_'), key, device: dev.id, device_name: dev.name, kind: dev.kind, platform: dev.platform, target: '', conv, goal: String(goal || '').slice(0, 300), unattended: ctx.unattended ? (dev.unattended ? 'loose' : true) : false,
        mode: 'ask', trustUntil: 0, pace: 'normal', state: 'running', reason: '', createdAt: now(), updatedAt: now(), turn, steps: [], n: 0, actions: 0, budgetStart: now(), budgetActions0: 0,
        detector: new Detector(), scr: null, tree: null, treeStale: true, listTree: null, listSig: '', seenSig: '', listAt: 0, shotHash: '', sentHash: '', sentAt: 0, zoom: null, lastTyped: '', typed: false, lastEnd: 0, changedEnd: 0, granted: new Set(), confirm: null, pending: null, shot: null, shotSeq: 0, doing: '',
        stoppedAt: 0, stopTurn: '', busy: false, chain: Promise.resolve(), _naps: new Set() };
      tasks.set(task.id, task); byKey.set(key, task.id);
      LG.open({ id: task.id, device: dev.id, device_name: dev.name, conv, goal: task.goal, mode: task.mode, unattended: !!task.unattended });
      emit('task', task, { state: 'running', reason: 'open', view: view(task, { steps: 0 }) });
    } else {
      if (goal && !task.goal) task.goal = String(goal).slice(0, 300);
      /* la persona ha vuelto a escribir: una tarea en pausa sigue (y estrena presupuesto). En el MISMO turno, la pausa manda. */
      if (task.state === 'paused') {
        const newTurn = turn ? turn !== task.turn : now() - task.updatedAt > 20000;
        if (!newTurn) return { ok: false, code: 'paused', error: pausedText(task) };
        task.budgetStart = now(); task.budgetActions0 = task.actions; setState(task, 'running', 'resumed'); LG.note(task.id, 'resume', { by: 'chat' });
      }
    }
    if (turn) task.turn = turn;
    return { ok: true, task };
  }
  const pausedText = (task) => ({ budget: 'This task reached its budget of actions or time and is PAUSED. Stop here: tell the user what is done and what is left; it continues when they answer.',
    no_answer: 'The user did not answer the confirmation in time, so the task is PAUSED. Stop here and tell them what you were about to do; it continues when they answer.',
    user_input: 'The user touched the mouse or keyboard, so the task is PAUSED. Stop here and ask them how to continue.' })[task.reason] || 'The user PAUSED this task. Stop here: tell them what is done; it continues when they say so.';

  function finish(task, { reason = '', summary = '' } = {}) {
    if (TERMINAL.has(task.state)) return { ok: true, state: task.state };
    if (task.confirm) task.confirm.resolve('no');
    wake(task); setState(task, 'done', reason || 'finished');
    LG.close(task.id, { state: 'done', reason: reason || String(summary || '').slice(0, 200), actions: task.actions });
    return { ok: true, state: 'done' };
  }
  /** PARAR. Idempotente. `by` = quién (texto corto para el registro y la pantalla). */
  function stop(task, by = '', { pause = true } = {}) {
    if (!task || TERMINAL.has(task.state)) return { ok: true, already: true, state: task ? task.state : 'none' };
    task.stoppedAt = now(); task.stopTurn = task.turn; task.pending = null;
    setState(task, 'stopped', String(by || 'stop').slice(0, 60));
    const h = H.stop(task.device, { by: by || 'stop' });            /* el aparato: cortar, soltar, vaciar */
    if (task.confirm) task.confirm.resolve('stop');
    wake(task);
    LG.note(task.id, 'stop', { by: String(by || '').slice(0, 60), was_running: h.was_running });
    LG.close(task.id, { state: 'stopped', reason: String(by || '').slice(0, 60), actions: task.actions });
    if (pause && task.conv && pauseTurn) { try { Promise.resolve(pauseTurn(task.conv, 'Control: parada')).catch(() => {}); } catch { /* sin Motor (bancos, instalación antigua) */ } }
    return { ok: true, state: 'stopped', device: h };
  }
  /** PAUSAR: corta lo que esté haciendo el aparato y deja la tarea abierta. `byPerson` → se pausa también el turno del Motor. */
  function pause(task, reason = 'user', { byPerson = false } = {}) {
    if (!task || TERMINAL.has(task.state) || task.state === 'paused') return { ok: true, state: task ? task.state : 'none' };
    setState(task, 'paused', reason);
    H.stop(task.device, { by: 'pause:' + reason });
    if (task.confirm) task.confirm.resolve('paused');
    wake(task); LG.note(task.id, 'pause', { reason });
    if (byPerson && task.conv && pauseTurn) { try { Promise.resolve(pauseTurn(task.conv, 'Control: pausa')).catch(() => {}); } catch { /* sin Motor */ } }
    return { ok: true, state: 'paused' };
  }
  function resume(task, by = '') {
    if (!task || task.state !== 'paused') return { ok: false, code: 'not_paused', error: 'Esa tarea no está en pausa.' };
    task.budgetStart = now(); task.budgetActions0 = task.actions; task.turn = '';
    setState(task, 'running', 'resumed'); LG.note(task.id, 'resume', { by: String(by || '').slice(0, 40) });
    return { ok: true, state: 'running' };
  }
  function setMode(task, mode, minutes = 30) {
    if (!task || TERMINAL.has(task.state)) return { ok: false, code: 'closed', error: 'Esa tarea ya está cerrada.' };
    if (task.unattended) return { ok: false, code: 'unattended', error: 'Una tarea sin nadie delante no admite confianza.' };
    if (mode === 'trust') { task.mode = 'trust'; task.trustUntil = now() + Math.max(1, Math.min(C.TRUST_MAX_MS / 60000, Number(minutes) || 30)) * 60000; } else { task.mode = 'ask'; task.trustUntil = 0; task.granted.clear(); }
    LG.note(task.id, 'mode', { mode: task.mode, until: task.trustUntil }); emit('task', task, { state: task.state, reason: 'mode', view: view(task, { steps: 0 }) });
    return { ok: true, mode: task.mode, trust_until: task.trustUntil };
  }
  function setPace(task, pace) {
    if (!task || !O.pace[pace]) return { ok: false, code: 'bad_request', error: 'Ritmo desconocido.' };
    task.pace = pace; LG.note(task.id, 'pace', { pace }); emit('task', task, { state: task.state, reason: 'pace', view: view(task, { steps: 0 }) });
    return { ok: true, pace };
  }
  /** Una nota de la persona para el agente mientras trabaja: entra entre dos pasos (buzón del Motor). */
  async function note(task, text) {
    const t = String(text || '').trim().slice(0, 1000); if (!task || !t) return { ok: false, code: 'bad_request', error: 'Falta el texto.' };
    LG.note(task.id, 'note', { text: t }); emit('note', task, { text: t });
    let delivered = null; if (task.conv && steer) { try { delivered = await steer(task.conv, t); } catch { delivered = null; } }
    return { ok: true, delivered: !!(delivered && delivered.ok) };
  }

  /* ───────── confirmaciones ───────── */
  const sigOf = (step, label) => { const a = C.splitAction(step, label); return a.what + '@' + a.pts.map((n) => Math.round(n / 8)).join(','); };
  /** Pregunta a una persona y espera (hasta confirmMs). → 'yes' · 'no' · 'stop' · 'paused' · 'no_answer' */
  async function ask(task, { type, step, risk, node, label, text = '', reasons = null, point = null }, ctx) {
    const secret = risk.secret;
    const c = { id: rid('c_', 6), type, level: risk.level, kind: risk.kind, text: text || C.describe(step, { node, secret }), reasons: reasons || risk.reasons, why: step.why || '', point, at: now(), expires: now() + O.confirmMs,
      can_always: type === 'risk' && risk.level === 2 && risk.kind !== 'secret', sig: sigOf(step, label), resolve: null, timer: null };
    const answer = await new Promise((resolve) => {
      let done = false; c.resolve = (a) => { if (done) return; done = true; clearTimeout(c.timer); resolve(a); };
      c.timer = setTimeout(() => c.resolve('no_answer'), O.confirmMs);
      task.confirm = c; setState(task, 'confirming', type); emit('confirm', task, { confirm: confirmView(c) }); if (H.nudge) H.nudge(task.device);   /* el aparato se entera YA (puede enseñar o decir la pregunta sin el panel) */ LG.note(task.id, 'confirm', { id: c.id, type, level: c.level, kind: c.kind, text: c.text });
      if (ctx && typeof ctx.progress === 'function') { try { ctx.progress({ pc2: 'confirm', text: c.text, task: task.id }); } catch { /* el chat no está escuchando */ } }
    });
    task.confirm = null; if (H.nudge) H.nudge(task.device);
    LG.note(task.id, 'answer', { id: c.id, answer, by: c.by || '' }); emit('answer', task, { confirm: c.id, answer });
    if (answer === 'yes' || answer === 'always') { if (answer === 'always' && c.can_always) task.granted.add(c.kind); if (task.state === 'confirming') setState(task, 'running', ''); return 'yes'; }
    if (answer === 'no') { if (task.state === 'confirming') setState(task, 'running', ''); return 'no'; }
    if (answer === 'no_answer') { task.pending = { sig: c.sig, kind: c.kind, level: c.level, text: c.text, userMid: String((ctx && ctx.userMid) || ''), at: now() }; if (task.state === 'confirming') { setState(task, 'paused', 'no_answer'); LG.note(task.id, 'pause', { reason: 'no_answer' }); } return 'no_answer'; }
    return answer;   /* 'stop' o 'paused': el estado ya lo puso quien paró */
  }
  /** La respuesta de una persona (desde la API del dueño). answer: yes · always · no · stop */
  function answer(taskId, confirmId, ans, by = '') {
    const task = tasks.get(String(taskId || '')); if (!task || !task.confirm) return { ok: false, code: 'no_confirm', error: 'Esa pregunta ya no está abierta (se contestó en otra pantalla o caducó).' };
    if (task.confirm.id !== String(confirmId || '')) return { ok: false, code: 'no_confirm', error: 'Esa pregunta ya no es la que está abierta.' };
    if (!['yes', 'always', 'no', 'stop'].includes(ans)) return { ok: false, code: 'bad_request', error: 'Respuesta desconocida.' };
    const c = task.confirm; c.by = String(by || '').slice(0, 60);
    if (ans === 'stop') { stop(task, by || 'persona'); return { ok: true, answer: 'stop' }; }
    c.resolve(ans === 'always' && !c.can_always ? 'yes' : ans);
    return { ok: true, answer: ans };
  }
  /** ¿El dueño ha dicho que sí EN EL CHAT a lo que quedó pendiente? Vale si es un mensaje suyo nuevo, afirmativo, y es exactamente ese paso. */
  function chatConfirmed(task, raw, step, label, ctx) {
    const p = task.pending; if (!p || !raw || raw.confirmed_by_user !== true) return false;
    const mid = String((ctx && ctx.userMid) || ''); if (!mid || mid === p.userMid) return false;
    if (!YES.test(String((ctx && ctx.userText) || ''))) return false;
    if (p.sig !== sigOf(step, label)) return false;
    task.pending = null; LG.note(task.id, 'answer', { answer: 'yes', by: 'chat' }); emit('answer', task, { confirm: 'chat', answer: 'yes' });
    return true;
  }

  /* ───────── un paso ───────── */
  const closedFail = (task, action) => (task.state === 'paused' ? { ok: false, action, code: 'paused', error: pausedText(task) }
    : { ok: false, action, code: 'stopped', error: task.state === 'stopped' ? 'The user STOPPED this task. Do not call device_control again in this turn: tell them what was done.' : 'This task is closed (' + task.state + ').' });
  const openUrlAsApp = (url, platform) => (platform === 'linux' ? { app: 'xdg-open', args: "'" + url + "'" } : { app: url });
  const centerOf = (b) => ({ x: Math.round(b[0] + b[2] / 2), y: Math.round(b[1] + b[3] / 2) });

  async function runStep(task, raw, ctx = {}, { keepRaw = false } = {}) {
    const action0 = String((raw && raw.action) || '').slice(0, 40);
    const nz = C.normalizeStep(raw);
    if (!nz.ok) return { ok: false, action: action0, code: nz.code, error: nz.error };
    const step = nz.step; const name = step.name; const spec = SPEC[name];
    if (task.state !== 'running') return closedFail(task, name);
    /* presupuesto: el tiempo vale para todo (también para mirar); el número de acciones, para las que cambian algo */
    if (now() > task.budgetStart + budgetOf(task).ms || (spec.changes && left(task).actions <= 0)) { pause(task, 'budget'); return { ok: false, action: name, code: 'budget', error: pausedText(task) }; }
    if (name === 'wait') { task.doing = C.doing(name); await nap(task, step.args.ms); return task.state === 'running' ? { ok: true, action: name, ms: step.args.ms } : closedFail(task, name); }

    const st = H.status(task.device); const caps = st.caps || {}; const acts = Array.isArray(caps.actions) ? caps.actions : null; const can = (a) => !acts || acts.includes(a);
    /* el elemento sobre el que cae (por referencia, o por el punto si hay árbol fresco) */
    let node = null; let label = '';
    if (name.startsWith('el_')) {
      /* la referencia vale para la lista que el modelo VIO (no para un árbol más nuevo que no se le enseñó: el aparato puede renumerar) */
      const shown = task.listTree;
      if (!shown) return { ok: false, action: name, code: 'look_first', error: 'you have no list of elements yet: look first (the list comes with it when the device has one), then use the refs it returns' };
      node = C.findRef(shown, step.args.ref);
      if (!node) return { ok: false, action: name, code: 'stale', error: `there is no element "${step.args.ref}" in the last list of elements you were shown: look again and use a ref from it` };
      if (!node.enabled) return { ok: false, action: name, code: 'not_found', error: `element "${step.args.ref}" is disabled` };
      label = node.name || node.role; step.args.snap = shown.snap || step.args.snap || '';
    }
    const perr = C.checkPoints(name, step.args, task.scr);
    if (perr) return { ok: false, action: name, code: task.scr ? 'out_of_image' : 'look_first', error: perr };
    const real = C.mapArgs(name, step.args, task.scr);
    if (!node && task.tree && !task.treeStale && ['click', 'long_press', 'mouse_down'].includes(name) && real.x !== undefined) { node = C.hitTest(task.tree, real.x, real.y); if (node) label = node.name || ''; }
    /* lo que se manda de verdad: la acción tal cual, o su traducción si el aparato no la conoce */
    let plan = null;
    if (can(name)) plan = [{ name, args: real }];
    else if (name === 'open_url' && can('open_app')) plan = [{ name: 'open_app', args: openUrlAsApp(real.url, task.platform) }];
    else if (name === 'el_click' && can('click') && node.bounds) plan = [{ name: 'click', args: centerOf(node.bounds) }];
    else if (name === 'el_type' && can('click') && can('type') && node.bounds) plan = [{ name: 'click', args: centerOf(node.bounds) }, { name: 'type', args: { text: real.text } }, ...(real.submit && can('key') ? [{ name: 'key', args: { keys: 'enter' } }] : [])];
    else if (name === 'long_press' && can('mouse_down') && can('mouse_up')) plan = [{ name: 'mouse_down', args: { x: real.x, y: real.y } }, { nap: real.ms }, { name: 'mouse_up', args: { x: real.x, y: real.y } }];
    if (!plan) return { ok: false, action: name, code: 'unsupported', error: `"${task.device_name}" cannot do "${name}".${acts ? ' It can do: ' + acts.join(', ') + '.' : ''}` };

    const focus = task.tree && !task.treeStale ? task.tree.nodes.find((x) => x.focused) || null : null;
    const risk = C.classify(step, { node, typed: task.typed, focus });
    const point = step.args.x !== undefined && step.args.y !== undefined ? { x: Math.round(step.args.x), y: Math.round(step.args.y) } : node && node.bounds && task.scr ? (() => { const b = C.unmapRect(node.bounds, task.scr); return { x: Math.round(b[0] + b[2] / 2), y: Math.round(b[1] + b[3] / 2) }; })() : null;
    const text = C.describe(step, { node, secret: risk.secret });
    const base = { name, text, args: C.redactArgs(step, { secret: risk.secret }), level: risk.level, kind: risk.kind, ...(point ? { point } : {}), ...(step.why ? { why: step.why } : {}) };

    /* repetición: antes de molestar a nadie */
    const rep = task.detector.check(step, label);
    if (rep.verdict === 'tell') {
      record(task, { ...base, status: 'blocked', code: 'repeat' });
      return { ok: false, action: name, code: 'repeat', error: `not done: this would be the ${ord(rep.n)} identical "${name}" and the screen has not changed${rep.looked ? '' : ' (you have not looked in between)'}. Look at the screen and change approach. If repeating really is what you want (e.g. pressing "+" several times), send the step again with "again": true.` };
    }
    let asked = false;
    if (rep.verdict === 'ask') {
      if (task.unattended) { record(task, { ...base, status: 'blocked', code: 'repeat' }); return { ok: false, action: name, code: 'repeat', error: 'not done: the same action keeps repeating with no change on screen. Stop and report it.' }; }
      const a = await ask(task, { type: 'repeat', step, risk, node, label, point, reasons: [`Sería la ${rep.n}.ª vez que intenta lo mismo${rep.looked ? ' y la pantalla no cambia' : ' sin mirar la pantalla entre medias'}.`, ...risk.reasons] }, ctx);
      asked = true;
      if (a !== 'yes') { record(task, { ...base, status: a === 'stop' ? 'stopped' : 'denied', code: a, asked: true }); return deniedResult(task, name, a); }
      task.detector.forgive(step, label);
    }
    /* riesgo */
    const verdict = C.decide(risk, { mode: task.mode, unattended: task.unattended, granted: task.granted, trustUntil: task.trustUntil, now: now() });
    if (verdict === 'deny') { record(task, { ...base, status: 'denied', code: 'unattended' }); return { ok: false, action: name, code: 'unattended', error: 'not done: nobody is in front of this task (it runs unattended), so only looking' + (task.unattended === 'loose' ? ' and moving around' : '') + ' is allowed. Report what you found instead.' }; }
    if (verdict === 'ask' && !asked && !chatConfirmed(task, raw, step, label, ctx)) {
      const a = await ask(task, { type: 'risk', step, risk, node, label, point }, ctx); asked = true;
      if (a !== 'yes') { record(task, { ...base, status: a === 'stop' ? 'stopped' : 'denied', code: a, asked: true }); return deniedResult(task, name, a); }
    }
    if (task.state !== 'running') return closedFail(task, name);
    /* ritmo */
    const w = C.waitMs(step, { now: now(), lastEnd: task.lastEnd, changedEnd: task.changedEnd, pace: task.pace }, O.pace);
    if (w > 0) { await nap(task, w); if (task.state !== 'running') return closedFail(task, name); }
    /* al aparato: de una en una, esperando cada resultado */
    task.doing = C.doing(name); emit('doing', task, { doing: task.doing, text, ...(point ? { point } : {}) });
    const t0 = now(); let out = null;
    for (const p of plan) {
      if (p.nap) { await nap(task, p.nap); if (task.state !== 'running') { out = { ok: false, delivered: true, error: { code: 'stopped', message: '' } }; break; } continue; }
      out = await H.send(task.device, { task: task.id, name: p.name, args: p.args, timeout_ms: Math.min(O.timeoutCap, C.timeoutFor(step, caps)), target: task.target });
      if (!out.ok || (out.result && (out.result.stopped || (typeof out.result.error === 'string' && out.result.error)))) break;
    }
    const ms = now() - t0; task.doing = '';
    const delivered = !!(out && out.delivered);
    if (delivered) { task.lastEnd = now(); if (spec.changes) { task.changedEnd = task.lastEnd; task.actions++; task.treeStale = true; task.detector.commit(step, label); } }
    const failed = !out.ok || !!(out.result && (out.result.stopped || (typeof out.result.error === 'string' && out.result.error)));
    if (failed) {
      const e = C.normalizeError(out);
      record(task, { ...base, status: e.code === 'stopped' ? 'stopped' : 'fail', code: e.code, ms, id: out.id, ...(asked ? { asked: true } : {}) });
      /* el aparato dice que lo han parado allí mismo (el «PARAR» de su panel, su tecla): eso para la tarea entera, en todas partes */
      if (e.code === 'stopped' && task.state === 'running') { stop(task, 'en el aparato'); return closedFail(task, name); }
      if (task.state !== 'running') return closedFail(task, name);
      const hint = e.code === 'offline' ? ' The device is not connected: nothing was done. Tell the user to open its bridge (or the Bytgon tab that carries it).' : (e.code === 'timeout' || e.code === 'unknown_result') ? ' It is NOT known whether the action happened: look at the screen before doing anything else, and do not repeat it blindly.' : '';
      return { ok: false, action: name, code: e.code, error: (e.message || 'failed') + hint, ms };
    }
    /* hecho */
    if (name === 'type' || (name === 'el_type' && !step.args.submit)) task.typed = true;
    if (name === 'type') task.lastTyped = risk.secret ? '' : step.args.text;
    if ((name === 'key' && /(^|\+)(enter|return)$/.test(step.args.keys)) || (name === 'el_type' && step.args.submit) || name === 'open_app' || name === 'open_url') { task.typed = false; task.lastTyped = ''; }
    /* VERIFICAR sin capturar: tras escribir en un campo se lee ese campo (una lectura corta) y se compara. Si no coincide, el lote
       se corta ahí: seguir a ciegas (pulsar Enter, enviar) es como se cometen los errores. Un campo secreto no se lee. */
    let verified; let nowVal = '';
    const back = out.result && typeof out.result === 'object' ? out.result : {};
    if (name === 'el_type' && !step.args.submit && !risk.secret && !node.secret && plan.length === 1 && typeof back.value === 'string') {
      /* el aparato ya ha leído el campo al escribir (Puente 2, extensión): se compara aquí, sin otro viaje */
      verified = C.sameTyped(back.value, step.args.text); if (!verified) nowVal = back.value.replace(/\s+/g, ' ').trim().slice(0, 120);
    } else if (name === 'el_type' && !step.args.submit && !risk.secret && !node.secret && plan.length === 1 && typeof back.verified === 'boolean') {
      verified = back.verified;                         /* dice si coincide, pero no enseña el valor (un campo que no se deja leer) */
    } else if (name === 'el_type' && !step.args.submit && !risk.secret && !node.secret && can('el_read') && plan.length === 1 && task.state === 'running') {
      const vr = await H.send(task.device, { task: task.id, name: 'el_read', args: { ref: step.args.ref, snap: step.args.snap }, timeout_ms: Math.min(O.timeoutCap, 8000), target: task.target });
      if (vr.ok && vr.result) { const v = typeof vr.result.value === 'string' ? vr.result.value : typeof vr.result.text === 'string' ? vr.result.text : null; if (v !== null) { verified = C.sameTyped(v, step.args.text); if (!verified) nowVal = v.replace(/\s+/g, ' ').trim().slice(0, 120); } }
      if (vr.delivered) task.lastEnd = now();
    }
    record(task, { ...base, status: 'ok', ms, id: out.id, ...(asked ? { asked: true } : {}), ...(verified !== undefined ? { verified } : {}) });
    const res = { ok: true, action: name, ms };
    if (verified !== undefined) { res.verified = verified; if (!verified) res.field_now = nowVal; }
    const data = C.briefResult(name, out.result); if (Object.keys(data).length) res.data = data;
    if (keepRaw) res.raw = out.result;
    return res;
  }
  function deniedResult(task, name, a) {
    if (a === 'stop') return { ok: false, action: name, code: 'stopped', error: 'The user said NO and STOPPED the task. Do not call device_control again in this turn.' };
    if (a === 'paused') return { ok: false, action: name, code: 'paused', error: pausedText(task) };
    if (a === 'no_answer') return { ok: false, action: name, code: 'no_answer', error: 'not done: this step needs the user\'s yes and nobody answered in time. The task is PAUSED. Tell the user exactly what you were about to do and stop; when they answer yes in the chat, send the SAME step again with "confirmed_by_user": true.' };
    return { ok: false, action: name, code: 'denied', error: 'not done: the user said NO to this step. Do not try it again by other means; ask them how they want to continue, or carry on with the rest.' };
  }

  /* ───────── mirar ───────── */
  /**
   * MIRAR. Captura y, si el aparato la da, la lista de elementos. → para el modelo: { ok, image?, screen?, elements?, … } y, aparte, `_image`.
   *   elements  true = la lista ENTERA · false = sin lista · null (de fábrica) = la lista corta (lo que se puede pulsar o rellenar)
   *   zoom      [x, y, ancho, alto] en píxeles de la última imagen: se vuelve a capturar SOLO esa zona, a todo detalle
   * Lo que no cambia no se repite: una captura idéntica a la que el modelo ya tiene no se le vuelve a mandar (y es la señal de que
   * lo último que hizo no tuvo efecto), y una lista igual que la anterior, tampoco. ctx.sees = el modelo va a ver la imagen.
   */
  async function lookNow(task, { elements = null, zoom = null, ctx = {} } = {}) {
    const st = H.status(task.device); const caps = st.caps || {}; const acts = Array.isArray(caps.actions) ? caps.actions : null;
    const canShot = !acts || acts.includes('screenshot'); const canTree = !!acts && acts.includes('ui_tree');
    if (!canShot && !canTree) return { ok: false, action: 'look', code: 'unsupported', error: `"${task.device_name}" can neither take screenshots nor list elements.` };
    let region = null;
    if (zoom) {
      if (!canShot || caps.screen_region !== true) return { ok: false, action: 'look', code: 'unsupported', error: `"${task.device_name}" cannot capture just a part of the screen: look at the whole screen instead.` };
      if (!task.scr) return { ok: false, action: 'look', code: 'look_first', error: 'zoom is a rectangle of the last screenshot: look at the whole screen first' };
      region = C.mapRect(zoom, task.scr);
      if (!region) return { ok: false, action: 'look', code: 'bad_args', error: `zoom must be [x, y, width, height] in pixels of the last screenshot (${task.scr.iw}×${task.scr.ih}), inside it` };
    }
    const out = { ok: true, action: 'look' };
    if (canShot) {
      const r = await runStep(task, region ? { action: 'screenshot', region } : { action: 'screenshot' }, ctx, { keepRaw: true }); if (!r.ok) return { ...r, action: 'look' };
      const s = C.normalizeShot(r.raw); if (!s.ok) return { ok: false, action: 'look', code: s.code, error: s.error };
      let thumb = s.thumb; if (!thumb && s.image.mime === 'image/png') thumb = pngThumb(Buffer.from(s.image.base64, 'base64'));
      const hash = 'i' + crypto.createHash('sha1').update(s.image.base64).digest('hex');
      /* una zona ampliada no dice nada de la pantalla entera: no cuenta para el detector de repetición (si contara, alternar
         «acercarse» y «mirar» lo pondría a cero una y otra vez) */
      const same = region ? false : task.detector.seen(thumb ? { thumb } : { hash });
      const identical = !region && !task.zoom && hash === task.shotHash;
      task.shotHash = region ? '' : hash; task.zoom = region;
      task.scr = s.scr; task.shot = { seq: ++task.shotSeq, mime: s.image.mime, base64: s.image.base64, w: s.image.w, h: s.image.h, at: now() };
      if (!canTree) { task.tree = null; task.listTree = null; task.seenSig = ''; }
      LG.shot(task.id, s.image); emit('shot', task, { shot: { seq: task.shot.seq, w: s.image.w, h: s.image.h, at: task.shot.at }, same });
      out.image = { width: s.image.w, height: s.image.h }; out.screen = { width: s.scr.w, height: s.scr.h }; if (same) out.same_as_before = true; if (region) out.zoomed = true;
      if (ctx && ctx.sees && identical && task.sentHash === hash && now() - task.sentAt < O.resendMs) out.image_unchanged = true;
      else { out._image = s.image; if (ctx && ctx.sees) { task.sentHash = hash; task.sentAt = now(); } }
    }
    /* la lista de elementos se pide SIEMPRE que el aparato la dé (sirve para saber qué hay bajo un clic y para actuar por elemento,
       que no falla por unos píxeles). Con una zona ampliada no se pide: sus cajas no caerían en la imagen. */
    if (canTree && !region) {
      const r = await runStep(task, { action: 'ui_tree' }, ctx, { keepRaw: true });
      const t = r.ok ? C.cleanTree(r.raw) : null;
      if (t) {
        task.tree = t; task.treeStale = false;
        if (!canShot) { task.detector.seen({ hash: C.treeHash(t) }); if (t.screen) task.scr = { w: t.screen.w, h: t.screen.h, ox: t.screen.ox, oy: t.screen.oy, iw: t.screen.w, ih: t.screen.h }; }
        if (t.app) out.app = t.app; if (t.url) out.url = t.url;
        const full = elements === true || !canShot;
        const sig = C.treeSig(t);
        if (elements === false && canShot) {
          out.elements_available = t.nodes.length;
          /* no se le enseña la lista, pero si es IDÉNTICA a la que vio (mismas referencias, mismos elementos) sus referencias pasan a la
             instantánea nueva: hay aparatos que solo aceptan la de su ÚLTIMA vista (el Puente 2 contesta «stale» a una anterior) */
          if (task.listTree && sig === task.seenSig) task.listTree = t;
        } else {
          if (!full && sig === task.listSig && now() - task.listAt < O.resendMs) { out.elements_unchanged = true; task.listTree = t; }   /* mismas referencias: siguen valiendo */
          else { out.elements = C.treeText(t, task.scr, full ? 160 : 80, { compact: !full }); if (t.truncated) out.elements_truncated = true; task.listTree = t; task.listSig = full ? '' : sig; task.listAt = now(); }
          task.seenSig = sig;
        }
        /* lo último tecleado «a ciegas» (sin referencia): ¿está en el campo que tiene el foco? */
        if (task.lastTyped) { const f = t.nodes.find((n) => n.focused && n.editable && !n.secret); if (f) out.typed_seen = C.sameTyped(f.value, task.lastTyped); }
      } else if (!canShot) return { ok: false, action: 'look', code: r.code || 'failed', error: r.error || 'The device returned no elements.' };
    }
    if (!region) task.lastTyped = '';
    return out;
  }
  /** Encadena el trabajo de una tarea: dos llamadas a la vez (el Motor puede lanzar herramientas en paralelo) se hacen una detrás de otra. */
  function serial(task, fn) { const p = task.chain.then(fn, fn); task.chain = p.catch(() => {}); return p; }
  const look = (task, o = {}) => serial(task, async () => { task.busy = true; try { return await lookNow(task, o); } finally { task.busy = false; } });
  /**
   * Un lote de pasos, DE UNO EN UNO; se corta en el primero que no salga (o cuya comprobación no cuadre). Después, si algo
   * cambió, mira: también cuando el lote se cortó a medias (así el modelo no gasta otra llamada solo para ver cómo ha quedado).
   * → { ok, results:[…], stopped_at?, not_done?, halt?, look? }
   */
  function run(task, steps, { look_after = true, elements = null, ctx = {} } = {}) {
    return serial(task, async () => {
      if (!Array.isArray(steps) || !steps.length) return { ok: false, code: 'bad_args', error: '"steps" must be a non-empty array', results: [] };
      if (steps.length > O.maxBatch) return { ok: false, code: 'bad_args', error: `at most ${O.maxBatch} steps per call: send the first ones, look, and continue`, results: [] };
      task.busy = true;
      try {
        const results = []; let changed = false; let allOk = true; let halt = '';
        for (let i = 0; i < steps.length; i++) {
          const r = await runStep(task, steps[i], ctx);
          results.push(r);
          if (!r.ok) { allOk = false; break; }
          if (SPEC[r.action] && SPEC[r.action].changes) changed = true;
          if (r.verified === false) { halt = 'not_verified'; break; }
        }
        const out = { ok: allOk, results };
        if (!allOk || halt) { out.stopped_at = results.length; if (results.length < steps.length) out.not_done = steps.length - results.length; }
        if (halt) out.halt = halt;
        if (changed && look_after !== false && task.state === 'running') out.look = await lookNow(task, { elements, ctx });
        return out;
      } finally { task.busy = false; }
    });
  }

  /* ───────── lo que cuenta el aparato por su cuenta ───────── */
  const activeOf = (deviceId) => [...tasks.values()].filter((t) => t.device === deviceId && !TERMINAL.has(t.state));
  /* Cada rama va en su `case`, con llaves donde hay un bucle. Antes era una cadena de `if … else if` sin llaves, y el `else` que seguía
     a `for (…) if (…) pausa;` se quedaba con ESE `if` de dentro del bucle: lo de debajo («say», «frame», «hello», «bye») no se ejecutaba
     NUNCA, así que la página no se enteraba de que un aparato se conectaba o se iba hasta que alguien la recargaba. */
  H.on((ev) => {
    switch (ev.type) {
      case 'local_stop': { for (const t of activeOf(ev.device)) stop(t, 'en el aparato'); break; }
      case 'user_input': { for (const t of activeOf(ev.device)) { if (t.state === 'running' || t.state === 'confirming') pause(t, 'user_input'); } break; }
      case 'say': { emit('say', null, { device: ev.device, say: ev.say }); break; }
      case 'frame': {   /* un fotograma que el aparato manda por su cuenta: es la imagen de «En directo» de lo que tenga abierto (no cambia a qué se refieren las coordenadas) */
        const s = C.normalizeShot(ev.frame); if (!s.ok) break;
        for (const t of activeOf(ev.device)) { t.shot = { seq: ++t.shotSeq, mime: s.image.mime, base64: s.image.base64, w: s.image.w, h: s.image.h, at: now(), live: true }; emit('shot', t, { shot: { seq: t.shot.seq, w: s.image.w, h: s.image.h, at: t.shot.at }, live: true }); }
        break;
      }
      case 'hello': case 'bye': {   /* presencia: la página vuelve a pedir el estado (un saludo repetido que no cambia nada no es noticia) */
        if (ev.type === 'hello' && ev.fresh === false) break;
        emit('device', null, { device: ev.device, online: ev.type === 'hello' }); break;
      }
      default: break;
    }
  });

  /* ───────── de viva voz ───────── */
  /**
   * Una frase DICHA por la persona (ya transcrita). Aquí se decide —con el mismo reconocedor que usa quien escucha— si es para
   * Control y se aplica. → { ok, did, say, pass, … }  · did: stop · yes · no · weak_yes · unclear · ignore · pause · resume ·
   * slow · normal · note · critical_here · none      · pass:true = no era para Control: que siga su camino (un mensaje del chat)
   *   conv    la conversación de quien habla (sus tareas son «las suyas»)        busy  el agente está trabajando ahora
   *   device  quien habla lo hace con la credencial de ESE aparato (no con la sesión del dueño): solo sus propias tareas, y lo
   *           delicado (nivel 3) no se confirma desde ahí
   * PARAR gana a todo: para TODAS las tareas vivas, sean de la conversación que sean, y el turno de esta conversación.
   */
  async function voice(text, { conv = '', by = 'voz', busy = null, lang = 'es', device = '' } = {}) {
    const all = [...tasks.values()].filter((t) => !TERMINAL.has(t.state));
    const mine = all.filter((t) => (!conv || t.conv === conv) && (!device || t.device === device));
    const target = mine.find((t) => t.confirm) || mine.find((t) => t.state === 'running' || t.state === 'confirming') || mine.find((t) => t.state === 'paused') || null;
    const o = V.orden(text, { live: !!target, paused: !!target && target.state === 'paused', busy: busy == null ? !!(target && target.busy) : !!busy, confirm: target && target.confirm ? { level: target.confirm.level } : null });
    const say = (k) => V.frase(k, lang);
    const done = (did, extra = {}) => ({ ok: true, did, pass: false, task: target ? target.id : '', ...extra });
    if (o.kind === 'stop') {
      for (const t of all) stop(t, by);
      /* el turno de quien habla se pausa aunque no maneje ningún aparato (sin panel delante, nadie más lo haría) */
      if (conv && pauseTurn && !all.some((t) => t.conv === conv)) { try { Promise.resolve(pauseTurn(conv, 'Control: parada')).catch(() => {}); } catch { /* sin Motor */ } }
      LG.note(all[0] ? all[0].id : '', 'voice', { did: 'stop', by: String(by).slice(0, 40), n: all.length });
      return done('stop', { stopped: all.length, say: say(all.length ? 'stop' : 'stop_nada') });
    }
    if (!target) return { ok: true, did: 'none', pass: true, task: '' };
    const noted = (did) => LG.note(target.id, 'voice', { did, by: String(by).slice(0, 40) });
    if (o.kind === 'ignore') return done('ignore');
    if (o.kind === 'weak_yes' || o.kind === 'unclear') return done(o.kind, { say: say(o.kind) });
    if (o.kind === 'yes') {
      if (device && target.confirm.level >= 3) return done('critical_here', { say: say('critical_here') });
      const r = answer(target.id, target.confirm.id, 'yes', by); noted('yes');
      return r.ok ? done('yes', { say: say('yes') }) : done('none', { say: say('nada') });
    }
    if (o.kind === 'no') {
      answer(target.id, target.confirm.id, 'no', by); noted('no');
      let delivered = false; if (o.note) { const n = await note(target, o.note); delivered = !!n.delivered; }
      return done('no', { say: say('no'), ...(o.note ? { note: true, delivered } : {}) });
    }
    if (o.kind === 'pause') { pause(target, 'user', { byPerson: true }); noted('pause'); return done('pause', { say: say('pause'), hush: true }); }
    if (o.kind === 'resume') { const was = target.state === 'paused'; if (was) { resume(target, by); noted('resume'); } return done('resume', { say: was ? say('resume') : '', pass: !!o.pass }); }
    if (o.kind === 'slow' || o.kind === 'normal') { setPace(target, o.kind === 'slow' ? 'slow' : 'normal'); return done(o.kind, { say: say(o.kind) }); }
    if (o.kind === 'note') {
      /* una corrección mientras trabaja: entra entre dos pasos. Si el buzón del Motor no la admite, sigue su camino de siempre */
      const n = await note(target, o.text);
      return n.delivered ? done('note', { say: say('note') }) : { ok: true, did: 'none', pass: true, task: target.id };
    }
    return { ok: true, did: 'none', pass: true, task: target.id };
  }

  /* ───────── consultas ───────── */
  const get = (id) => tasks.get(String(id || '')) || null;
  const forConv = (conv, deviceId) => get(byKey.get(String(conv || '') + '|' + deviceId));
  /** Todo lo que necesita «En directo» de una vez. */
  function snapshot() {
    sweep();
    const devs = DV.list().map((d) => { const s = H.status(d.id); return { ...d, online: s.online, caps: { actions: Array.isArray(s.caps && s.caps.actions) ? s.caps.actions : null, pointer: (s.caps && s.caps.pointer) || '', local_stop: !!(s.caps && s.caps.local_stop), frames: !!(s.caps && s.caps.frames) }, state: s.state || {}, says: s.says || [] }; });
    const list = [...tasks.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((t) => view(t, { steps: 30 }));
    return { devices: devs, tasks: list.filter((t) => !TERMINAL.has(t.state)), recent: list.filter((t) => TERMINAL.has(t.state)).slice(0, 5), last_seq: evSeq, pairing: DV.pairOpen() };
  }
  /** La última imagen de una tarea: de memoria si sigue viva; si no, del registro. */
  function shotOf(taskId) { const t = get(taskId); if (t && t.shot) return { mime: t.shot.mime, buf: Buffer.from(t.shot.base64, 'base64'), seq: t.shot.seq }; const d = LG.readShot(String(taskId || '')); return d ? { ...d, seq: 0 } : null; }
  /** La pregunta de permiso abierta en una tarea de ESE aparato (para que él mismo pueda enseñarla o decirla), o null. */
  function confirmFor(deviceId) { for (const t of tasks.values()) if (t.device === deviceId && t.confirm && !TERMINAL.has(t.state)) { const c = t.confirm; return { task: t.id, confirm: c.id, level: c.level, kind: c.kind, text: c.text, expires: c.expires }; } return null; }
  /** Parar todo lo de un aparato (o todo). */
  function stopAll({ device = '', by = '' } = {}) { let n = 0; for (const t of tasks.values()) if (!TERMINAL.has(t.state) && (!device || t.device === device)) { stop(t, by); n++; } if (device && !n) H.stop(device, { by: by || 'stop' }); return { ok: true, stopped: n }; }
  const alive = (id) => { const t = tasks.get(id); return !!t && !TERMINAL.has(t.state); };

  return { open, run, look, finish, stop, stopAll, pause, resume, setMode, setPace, note, answer, voice, confirmFor, get, forConv, view, brief, snapshot, shotOf, eventsSince, alive, emit, _tasks: tasks, _opts: O };
}

let TASKS = null;
export function tasks() { if (!TASKS) TASKS = createTasks(); return TASKS; }
export default { TASK_BUILD, createTasks, tasks };
