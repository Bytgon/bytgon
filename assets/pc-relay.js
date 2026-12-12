/* assets/pc-relay.js — Bytgon v159 · 📡 CONTROL REMOTO DEL PC (móvil → PC de casa)
 * v224: NUNCA un sondeo sin pausa. Ante cualquier respuesta que no sea «ok» (sobre todo 401, sesión caducada) la estación y el
 *       mando esperan cada vez más (2 s → 60 s), intentan renovar la sesión y, a los cinco 401 seguidos, se ponen EN PAUSA con
 *       un aviso y comprueban una vez por minuto. Antes pedían al instante: cientos de peticiones por minuto durante horas.
 *       Y la «época» del buzón: tras reiniciar el servicio la numeración empieza de nuevo y las órdenes ya no se descartan.
 * ============================================================================
 * Desde el MÓVIL (fuera de casa) le hablas o escribes a tu admin.html y la
 * orden viaja por el VPS (api/pc-relay.js) hasta el PC DE CASA — el navegador
 * que tiene el Control del PC (Puente Local) conectado — que la ejecuta con
 * sus herramientas sys_* y te devuelve la respuesta del agente. El móvil es
 * el «mando con voz»; el PC son las «manos».
 *
 * Un solo panel con dos caras (según el dispositivo):
 *   · ESTACIÓN (recibir aquí): aparece si este navegador tiene el Control del
 *     PC conectado. Un interruptor la enciende: hace latido + long-poll de
 *     órdenes, las mete en el chat (window.AdminChatBridge.sendUserMessage) y,
 *     al terminar el turno, publica la respuesta. Sigue recibiendo aunque
 *     cierres el panel (basta con dejar admin.html abierto).
 *   · ENVIAR a mi PC de casa: siempre. Voz (🎤) + texto. Muestra si hay una
 *     estación viva y su sistema, manda la orden y va mostrando las respuestas.
 *
 * 100% aditivo y con try/catch: si el relay o el chat no están, el panel
 * degrada con un aviso claro y el resto del admin sigue igual. Auth del dueño
 * (mismo idToken de Firebase que el resto del panel) → móvil y PC comparten
 * buzón por el uid verificado, sin exponer ids.
 * ========================================================================== */
(function () {
  'use strict';
  if (window.BytgonPCRelay) return;

  var LS_STATION = 'bytgon_relay_station';   // '1' = esta máquina recibe órdenes
  var LS_OCURSOR = 'bytgon_relay_ocursor';   // última orden ya procesada (estación)
  var LS_COMPOSE = 'bytgon_relay_compose';   // '1' = el chat principal manda al PC de casa
  var STABLE_MS = 2200;                       // idle continuo = turno terminado
  var TURN_MAX_MS = 6 * 60 * 1000;            // tope de espera de una orden
  var POLL_ABORT_MS = 30000;                  // corta un long-poll colgado

  var state = { stationOn: false, stationRunning: false, repliesRunning: false,
    ocursor: 0, rcursor: 0, online: false, os: null, rec: null, recOn: false, log: [], statusTimer: null,
    composeMode: false, composePendings: {} };
  try { state.stationOn = localStorage.getItem(LS_STATION) === '1'; } catch (e) {}
  try { state.ocursor = parseInt(localStorage.getItem(LS_OCURSOR), 10) || 0; } catch (e) {}
  try { state.composeMode = localStorage.getItem(LS_COMPOSE) === '1'; } catch (e) {}

  function toast(m, k) { try { if (window.toast) return window.toast(m, k); } catch (e) {} try { console.log('[BytgonRelay]', m); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function hasBridge() { try { return !!(window.BytgonPCControl && BytgonPCControl.isConnected && BytgonPCControl.isConnected()); } catch (e) { return false; } }
  function pcOS() { try { var s = BytgonPCControl.statusForAgent && BytgonPCControl.statusForAgent(); return (s && s.os) || ''; } catch (e) { return ''; } }
  function inChat() { return !!document.getElementById('aiText'); }

  /* ───────────────────────── llamadas al relay ───────────────────────── */
  function authTok() { try { if (window.firebase && firebase.auth && firebase.auth().currentUser) return firebase.auth().currentUser.getIdToken(); } catch (e) {} return Promise.resolve(null); }
  function api(method, action, opts) {
    opts = opts || {};
    var url = '/api/pc-relay';
    if (method === 'GET') {
      var q = ['action=' + encodeURIComponent(action)];
      var qq = opts.query || {};
      for (var k in qq) if (qq[k] != null) q.push(encodeURIComponent(k) + '=' + encodeURIComponent(qq[k]));
      url += '?' + q.join('&');
    }
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opts.timeout || POLL_ABORT_MS) : null;
    var init = { method: method, headers: { 'Content-Type': 'application/json' }, signal: ctrl ? ctrl.signal : undefined };
    if (method !== 'GET') init.body = JSON.stringify(Object.assign({ action: action }, opts.body || {}));
    var p;
    if (window.authedFetch) p = window.authedFetch(url, init);
    else p = authTok().then(function (tok) { if (tok) init.headers['Authorization'] = 'Bearer ' + tok; return fetch(url, init); });
    return p.then(function (r) {
      if (t) clearTimeout(t);
      var st = r.status;   /* v224 · el estado HTTP viaja con la respuesta: un 401 con JSON no lanza error y hay que verlo */
      return r.json().then(function (j) { if (j && typeof j === 'object') j.__status = st; return j; }, function () { return { ok: false, __status: st }; });
    }).catch(function (e) { if (t) clearTimeout(t); throw e; });
  }

  /* ═══════════════════ v224 · esperas, sesión caducada y época del buzón ═══════════════════ */
  var LS_OEPOCH = 'bytgon_relay_oepoch';
  var fails = { station: 0, replies: 0, auth: 0 };
  function backoffMs(n) { var b = Math.min(60000, 2000 * Math.pow(2, Math.max(0, n - 1))); return Math.round(b * (0.8 + Math.random() * 0.4)); }
  function refreshAuth() { try { if (window.firebase && firebase.auth && firebase.auth().currentUser) return firebase.auth().currentUser.getIdToken(true).catch(function () {}); } catch (e) {} return Promise.resolve(); }
  /* la sesión no vuelve sola: se comprueba UNA vez por minuto (y al volver a mirar la pestaña) hasta que el servidor conteste bien */
  function waitAuth() {
    return new Promise(function (resolve) {
      var done = false, iv = null;
      function fin() { if (done) return; done = true; try { clearInterval(iv); } catch (e) {} document.removeEventListener('visibilitychange', onVis); resolve(); }
      function check() { if (done) return; if (!state.stationOn && !state.composeMode) return fin(); refreshAuth().then(function () { return api('GET', 'status', { timeout: 15000 }); }).then(function (r) { if (r && r.ok) fin(); }).catch(function () {}); }
      function onVis() { if (!document.hidden) check(); }
      iv = setInterval(check, 60000); document.addEventListener('visibilitychange', onVis);
    });
  }
  /* true = se puede seguir · false = hubo fallo (ya se ha esperado lo que tocaba) */
  async function okOrWait(r, who) {
    if (r && r.ok === true) { fails[who] = 0; fails.auth = 0; if (state.paused) { state.paused = false; paintStatus(); try { composeBar(); } catch (e) {} } return true; }
    fails[who]++;
    if (r && r.__status === 401) {
      fails.auth++;
      await refreshAuth();
      if (fails.auth >= 5) {
        if (!state.paused) { state.paused = true; paintStatus(); try { composeBar(); } catch (e) {} toast('📡 Control remoto EN PAUSA: la sesión de este navegador ha caducado. Vuelve a entrar y se reanuda solo.', 'warn'); }
        await waitAuth(); fails.auth = 0; fails[who] = 0; state.paused = false; paintStatus(); try { composeBar(); } catch (e) {}
        return false;
      }
    }
    await sleep(backoffMs(fails[who]));
    return false;
  }
  function seeEpoch(r, isStation) {
    if (!r || !r.epoch) return;
    if (state.epoch && state.epoch !== r.epoch) state.rcursor = 0;   /* el servicio se reinició: las respuestas vuelven a numerarse */
    state.epoch = r.epoch;
    if (!isStation) return;
    var old = null; try { old = localStorage.getItem(LS_OEPOCH); } catch (e) {}
    if (old !== r.epoch) {
      try { localStorage.setItem(LS_OEPOCH, r.epoch); } catch (e) {}
      /* buzón nuevo: el cursor guardado es de otra vida (antes las órdenes nuevas se descartaban en silencio hasta superarlo) */
      state.ocursor = 0; saveOcursor();
    }
  }

  /* ═══════════════════ ESTACIÓN (este PC recibe órdenes) ═══════════════════ */
  function saveOcursor() { try { localStorage.setItem(LS_OCURSOR, String(state.ocursor)); } catch (e) {} }

  /* v224 · ¿sigue trabajando? El chat ocupado, o una tarea del PC en marcha (entre dos rondas el chat queda libre mientras el panel
     ejecuta en el ordenador o espera a que la persona conteste: antes eso se tomaba por «terminó» a los 2,2 s). */
  function chatBusy() {
    try { if (window.AdminChatBridge && AdminChatBridge.isBusy && AdminChatBridge.isBusy()) return true; } catch (e) {}
    try { var st = window.BytgonPCTask && BytgonPCTask.state && BytgonPCTask.state(); if (st && st.active && !st.stopped) return true; } catch (e) {}
    return false;
  }
  function assistantCount() { try { return (AdminChatBridge.getHistory() || []).filter(function (m) { return m && m.role === 'assistant'; }).length; } catch (e) { return -1; } }
  function waitTurnEnd(n0) {
    /* resuelve true si el turno LLEGÓ a arrancar (y terminó), false si nunca
       se puso en marcha (p. ej. falta proveedor/API key en el PC receptor) —
       así no devolvemos una respuesta vieja del turno anterior. */
    return new Promise(function (resolve) {
      var t0 = Date.now(), idleAt = 0, sawBusy = false;
      setTimeout(function loop() {
        var busy = chatBusy();
        /* v224 · un turno muy corto puede acabar antes de la primera mirada: una respuesta nueva del agente también cuenta como «empezó» */
        if (!sawBusy && typeof n0 === 'number' && n0 >= 0 && assistantCount() > n0) sawBusy = true;
        if (busy) { sawBusy = true; idleAt = 0; }
        else if (!idleAt) idleAt = Date.now();
        else if (Date.now() - idleAt > STABLE_MS) return resolve(sawBusy);
        if (Date.now() - t0 > TURN_MAX_MS) return resolve(sawBusy);
        if (!sawBusy && Date.now() - t0 > 4000) return resolve(false);   // nunca arrancó
        setTimeout(loop, 300);
      }, 500);   // deja que el turno arranque antes de vigilar
    });
  }
  function lastReply() { try { return (window.AdminChatBridge && AdminChatBridge.lastAssistantText && AdminChatBridge.lastAssistantText()) || ''; } catch (e) { return ''; } }

  async function runOrder(o) {
    /* esperar a que el chat esté libre */
    var waited = 0;
    while (true) {
      var busy = chatBusy();   /* v224 · tampoco se cuela en mitad de una tarea del PC */
      if (!busy) break; if ((waited += 400) > 90000) break; await sleep(400);
    }
    if (!inChat() || !(window.AdminChatBridge && AdminChatBridge.sendUserMessage)) {
      await reply(o.id, '⚠ No pude ejecutar la orden: en el PC receptor hay que tener abierta la vista de CHAT de admin.html.', 'error');
      return;
    }
    var n0 = assistantCount();   /* v224 · respuestas del agente antes de enviar */
    var sent = false; try { sent = AdminChatBridge.sendUserMessage(o.text); } catch (e) {}
    if (!sent) { await reply(o.id, '⚠ El chat estaba ocupado o no disponible; reintenta en unos segundos.', 'error'); return; }
    try { toast('📡 Orden recibida del móvil: ' + String(o.text).slice(0, 60), 'ok'); } catch (e) {}
    reply(o.id, 'ejecutando', 'ack');   /* v160.2 — avisa al móvil que YA empezó (feedback «pensando») */
    var hb = setInterval(function () { api('POST', 'heartbeat', { body: { os: pcOS() } }).catch(function () {}); }, 8000); /* v159.1 — la estación sigue «viva» durante órdenes largas */
    /* v224 · PARAR DESDE EL MÓVIL: mientras esta orden está en marcha, una espera abierta al buzón que vuelve en cuanto alguien
       manda parar. Con un servidor sin reiniciar (buzón anterior) la acción no existe: se deja de vigilar, sin insistir. */
    var watching = true, stoppedRemote = false;
    (async function watchStop() {
      var bad = 0;
      while (watching && state.stationOn) {
        var w = null;
        try { w = await api('GET', 'watch', { query: { since: state.stopSeq || 0, wait: 1 }, timeout: POLL_ABORT_MS }); } catch (e) { w = null; }
        if (!watching) break;
        if (!w || w.ok !== true || typeof w.stop_seq !== 'number') { if (w && w.__status === 400) break; if (++bad > 6) break; await sleep(backoffMs(bad)); continue; }
        bad = 0;
        if (w.stop_seq > (state.stopSeq || 0)) { state.stopSeq = w.stop_seq; stoppedRemote = true; remoteStop(); }
        else state.stopSeq = w.stop_seq;
      }
    })();
    var started = await waitTurnEnd(n0);
    watching = false;
    clearInterval(hb);
    if (stoppedRemote) { var _lr = lastReply(); await reply(o.id, '⏹ Parado desde el móvil.' + (_lr ? ' Lo último que dijo el agente: ' + String(_lr).slice(0, 1500) : ''), 'reply'); return; }
    if (!started) { await reply(o.id, '⚠ La orden no llegó a ejecutarse en el PC (¿falta configurar un proveedor/API key en el receptor, o no está en la vista de chat?).', 'error'); return; }
    await reply(o.id, lastReply() || '(el agente terminó sin texto de respuesta)', 'reply');
  }
  /* v224 · llegó una parada desde el móvil: se corta la tarea del PC (barra, Puente) o, si solo hay turno de chat, el turno */
  function remoteStop() {
    try { toast('⏹ Parado desde el móvil.', 'warn'); } catch (e) {}
    var done = false;
    try { var st = window.BytgonPCTask && BytgonPCTask.state && BytgonPCTask.state(); if (st && st.active && !st.stopped) { BytgonPCTask.stop('remoto'); done = true; } } catch (e) {}
    try { if (!done && window.BytgonPCControl && BytgonPCControl.halt && BytgonPCControl.isConnected && BytgonPCControl.isConnected()) BytgonPCControl.halt(); } catch (e) {}
    try { if (window.AdminChatBridge && AdminChatBridge.isBusy && AdminChatBridge.isBusy()) { var s = document.getElementById('aiSend'); if (s && typeof s.onclick === 'function') s.onclick(); } } catch (e) {}
  }
  /* v224 · el mando: mandar parar al PC de casa */
  function sendStop() {
    return api('POST', 'stop', { body: {} }).then(function (r) {
      if (r && r.ok) { toast('⏹ Parada enviada a tu PC de casa' + (r.cancelled ? ' (' + r.cancelled + ' orden' + (r.cancelled > 1 ? 'es' : '') + ' sin empezar, cancelada' + (r.cancelled > 1 ? 's' : '') + ')' : '') + '.', 'ok'); logAdd({ who: 'sys', text: '⏹ Has mandado parar.', ts: Date.now() }); startReplies(); return true; }
      if (r && r.__status === 400) toast('Para poder parar a distancia hay que reiniciar Bytgon tras esta actualización.', 'warn');
      else toast('No se pudo mandar la parada. Reinténtalo.', 'warn');
      return false;
    }).catch(function () { toast('No se pudo mandar la parada (sin conexión).', 'warn'); return false; });
  }
  function reply(orderId, text, kind) {
    return api('POST', 'reply', { body: { orderId: orderId, text: String(text || '').slice(0, 8000), kind: kind || 'reply' } }).catch(function () {});
  }

  async function stationLoop() {
    if (state.stationRunning) return; state.stationRunning = true;
    /* v224 · por dónde va el contador de paradas ANTES de la primera espera larga: una parada que llegue en esos segundos no se pierde */
    if (typeof state.stopSeq !== 'number') { try { var s0 = await api('GET', 'status', { timeout: 8000 }); if (s0 && typeof s0.stop_seq === 'number') state.stopSeq = s0.stop_seq; } catch (e) {} }
    while (state.stationOn) {
      try {
        var r = await api('GET', 'poll', { query: { since: state.ocursor, os: pcOS(), wait: 1, stop: (typeof state.stopSeq === 'number' ? state.stopSeq : null) }, timeout: POLL_ABORT_MS });
        if (!state.stationOn) break;
        if (!(await okOrWait(r, 'station'))) { paintStatus(); continue; }   /* v224 · nunca volver a pedir al instante tras un fallo */
        seeEpoch(r, true);
        /* v224 · el contador de paradas: si sube, alguien ha pulsado «Parar» en el móvil → se corta lo que este PC esté haciendo,
           también si lo lanzó alguien aquí mismo (el sondeo vuelve antes cuando el contador cambia) */
        if (r && typeof r.stop_seq === 'number') { var _ps = state.stopSeq; state.stopSeq = r.stop_seq; if (typeof _ps === 'number' && r.stop_seq > _ps) remoteStop(); }
        if (r && r.orders && r.orders.length) {
          for (var i = 0; i < r.orders.length; i++) {
            var o = r.orders[i];
            if (o.id <= state.ocursor) continue;
            state.ocursor = o.id; saveOcursor();
            await runOrder(o);
          }
        } else if (r && typeof r.cursor === 'number' && r.cursor > state.ocursor) {
          state.ocursor = r.cursor; saveOcursor();
        }
      } catch (e) { fails.station++; await sleep(backoffMs(fails.station)); }
      paintStatus();   /* v159.1 — NO repintar el panel entero (borraría el textarea que el usuario escribe) */
    }
    state.stationRunning = false;
  }
  function startStation() {
    if (state.composeMode) setCompose(false);   /* v160.1 — excluyentes: no ser mando y estación a la vez (evita bucle) */
    state.stationOn = true; try { localStorage.setItem(LS_STATION, '1'); } catch (e) {} stationLoop(); paintBtn(); if (document.getElementById('prPanel')) paintPanel();
    toast('📡 Estación de control ACTIVA — este PC obedecerá las órdenes que mandes desde el móvil.', 'ok'); }
  function stopStation() { state.stationOn = false; try { localStorage.removeItem(LS_STATION); } catch (e) {} paintBtn(); paintPanel();
    toast('Estación de control apagada — este PC ya no recibe órdenes remotas.', 'ok'); }

  /* ═══════════════════ EMISOR (mando: enviar al PC de casa) ═══════════════════ */
  function logAdd(entry) { state.log.push(entry); if (state.log.length > 40) state.log = state.log.slice(-40); paintLog(); }
  async function sendOrder(text) {
    text = String(text || '').trim(); if (!text) return;
    logAdd({ who: 'me', text: text, ts: Date.now() });
    try {
      var r = await api('POST', 'send', { body: { text: text } });
      if (!r || !r.ok) { logAdd({ who: 'sys', text: '⚠ No se pudo enviar: ' + ((r && r.error) || 'error'), ts: Date.now() }); return; }
      if (!r.station_online) logAdd({ who: 'sys', text: '⏳ Enviado, pero no veo tu PC de casa en línea todavía. Déjalo abierto con la Estación activa.', ts: Date.now() });
      startReplies();
    } catch (e) { logAdd({ who: 'sys', text: '⚠ Error de red al enviar.', ts: Date.now() }); }
  }
  async function repliesLoop() {
    if (state.repliesRunning) return; state.repliesRunning = true;
    var quiet = 0;
    try {
      while (true) {
        try {
          var r = await api('GET', 'replies', { query: { since: state.rcursor, wait: 1 }, timeout: POLL_ABORT_MS });
          if (!(await okOrWait(r, 'replies'))) { quiet++; try { paintStatus(); } catch (e) {} if (!state.composeMode && !document.getElementById('prPanel') && quiet > 2) break; continue; }   /* v224 */
          seeEpoch(r, false);
          state.online = !!(r && r.station_online);
          if (r && r.replies && r.replies.length) {
            quiet = 0;
            for (var i = 0; i < r.replies.length; i++) {
              var rp = r.replies[i]; if (rp.id > state.rcursor) state.rcursor = rp.id;
              /* v160 — en modo chat completo, la respuesta se pinta como el
                 asistente en el chat principal (sustituyendo el «trabajando…»
                 de su orden); si no, va al mini-panel.
                 v160.2 — kind:'ack' = «ya empezó» (progreso), mantiene la orden
                 pendiente; kind:'reply'/'error' = respuesta FINAL, la resuelve. */
              if (state.composeMode && bridgeReady()) {
                var pend = state.composePendings[rp.orderId];
                if (rp.kind === 'ack') {
                  if (pend) { pend.acked = true; try { clearTimeout(pend.nudge); } catch (e) {} AdminChatBridge.updateMessage(pend.mid, '🖥 Ejecutando en tu PC de casa… ⏳'); }
                } else {
                  /* v160.2 — si la burbuja original ya no está en la conversación
                     visible (cambiaste de chat a mitad), updateMessage devuelve
                     false → pintamos la respuesta como burbuja nueva (no se pierde). */
                  if (pend) { if (!AdminChatBridge.updateMessage(pend.mid, '🖥 ' + rp.text)) AdminChatBridge.pushMessage('assistant', '🖥 ' + rp.text); clearPend(rp.orderId); }
                  else AdminChatBridge.pushMessage('assistant', '🖥 ' + rp.text);
                }
              } else if (rp.kind !== 'ack') {
                logAdd({ who: 'pc', text: rp.text, kind: rp.kind, ts: rp.ts });
              }
            }
          } else { quiet++; }
        } catch (e) { quiet++; fails.replies++; await sleep(backoffMs(fails.replies)); }
        try { paintStatus(); composeBar(); } catch (e) {}   /* v160.1 — nunca dejar morir el loop por un fallo de pintado */
        if (!state.composeMode && !document.getElementById('prPanel') && quiet > 2) break;   // en modo remoto seguimos escuchando aunque el panel esté cerrado
      }
    } finally { state.repliesRunning = false; }   /* v160.1 — el guard SIEMPRE se libera → se puede relanzar */
  }
  function startReplies() { repliesLoop(); }
  /* v160.2 — «armar» la escucha: fija el cursor al punto ACTUAL del servidor
     (para no repescar respuestas viejas) y arranca el bucle. */
  function armReplies() { return refreshStatus(true).then(function () { startReplies(); }).catch(function () { startReplies(); }); }

  /* ═══════════ MODO CHAT COMPLETO — el chat principal manda al PC ═══════════
     Cuando está activo, lo que escribes en el chat normal del admin (con toda
     su potencia: voz, expandir, historial) se envía al PC de casa y su
     respuesta se pinta como el asistente, en el MISMO chat. */
  function bridgeReady() { return !!(window.AdminChatBridge && AdminChatBridge.pushMessage && AdminChatBridge.updateMessage); }
  function composeHandleSend(text) {
    text = String(text || '').trim(); if (!text) return;
    if (!bridgeReady()) { toast('El chat no está listo para el modo remoto; usa el panel 📡.', 'warn'); return; }
    AdminChatBridge.pushMessage('user', text);
    var mid = AdminChatBridge.pushMessage('assistant', '📡 Enviado a tu PC de casa… ⏳');
    startReplies();   /* v160.2 — asegura la escucha ANTES de enviar (no perder respuesta) */
    api('POST', 'send', { body: { text: text } }).then(function (r) {
      if (!r || !r.ok) { if (mid) AdminChatBridge.updateMessage(mid, '⚠ No se pudo enviar al PC: ' + ((r && r.error) || 'error') + '.'); return; }
      if (!mid) return;
      if (!r.station_online) AdminChatBridge.updateMessage(mid, '⏳ Enviado, pero tu PC de casa no está en línea ahora mismo. Ábrelo en la vista de CHAT con la Estación 📡 activa; en cuanto conecte lo ejecutará.');
      if (!r.id) { AdminChatBridge.updateMessage(mid, '⚠ El relay no devolvió id de orden; reintenta.'); return; }   /* v160.2 — nunca dejar la burbuja sin desenlace */
      var pend = { mid: mid, acked: false };
      /* nudge a los 25s si el PC aún no ha recogido (sin ack) */
      pend.nudge = setTimeout(function () { if (state.composePendings[r.id] && !pend.acked) AdminChatBridge.updateMessage(mid, '⏳ Esperando a que tu PC de casa recoja la orden… ¿está abierto en la vista de CHAT con la Estación 📡 activa?'); }, 25000);
      /* timeout final: nunca se queda «trabajando» para siempre */
      pend.final = setTimeout(function () { if (state.composePendings[r.id]) { AdminChatBridge.updateMessage(mid, '⌛ No recibí respuesta de tu PC de casa. Revisa: vista de CHAT abierta, Estación 📡 activa y (recomendado) ⚡ Autonomía total en 🖥 Control del PC. Luego reintenta.'); delete state.composePendings[r.id]; } }, 150000);
      state.composePendings[r.id] = pend;
      startReplies();
    }).catch(function () { if (mid) AdminChatBridge.updateMessage(mid, '⚠ Error de red al enviar al PC. Reintenta.'); });
  }
  function clearPend(orderId) { var p = state.composePendings[orderId]; if (p) { try { clearTimeout(p.nudge); clearTimeout(p.final); } catch (e) {} delete state.composePendings[orderId]; } }

  function composeBar() {
    var on = state.composeMode;
    var bar = document.getElementById('prComposeBar');
    if (!on) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'prComposeBar';
      bar.innerHTML = '<span class="prcb-dot"></span><span class="prcb-tx"></span>' +
        '<button type="button" class="prcb-stop" aria-label="Parar lo que esté haciendo tu PC de casa">Parar</button>' +
        '<button type="button" class="prcb-exit" aria-label="Salir del modo control remoto">Salir</button>';
      document.body.appendChild(bar);
      bar.querySelector('.prcb-stop').addEventListener('click', function () { sendStop(); });   /* v224 */
      bar.querySelector('.prcb-exit').addEventListener('click', function () { setCompose(false); });
    }
    var dot = bar.querySelector('.prcb-dot'); if (dot) dot.className = 'prcb-dot' + (state.online ? '' : ' off');
    var tx = bar.querySelector('.prcb-tx'); if (tx) BytgonEmoji.setText(tx, '📡 Controlando tu PC de casa' + (state.online ? (state.os ? ' · ' + state.os : ' · en línea') : ' · esperando al PC…'));
  }
  var _origPlaceholder = null;
  function composePlaceholder(on) {
    try {
      var t = document.getElementById('aiText'); if (!t) return;
      if (on) { if (_origPlaceholder == null) _origPlaceholder = t.getAttribute('placeholder') || ''; t.setAttribute('placeholder', 'Dile qué hacer en tu PC de casa… (control remoto )'); }
      else if (_origPlaceholder != null) { t.setAttribute('placeholder', _origPlaceholder); }
    } catch (e) {}
  }
  function setCompose(on) {
    on = !!on;
    if (on && state.stationOn) stopStation();   /* v160.1 — excluyentes: no ser mando y estación a la vez (evita bucle) */
    state.composeMode = on;
    try { on ? localStorage.setItem(LS_COMPOSE, '1') : localStorage.removeItem(LS_COMPOSE); } catch (e) {}
    composeBar(); composePlaceholder(on);
    paintBtn(); if (document.getElementById('prPanel')) paintPanel();
    if (on) { armReplies(); toast('📡 Modo control remoto: lo que escribas en el chat va a tu PC de casa.', 'ok'); }
    else toast('Modo control remoto apagado — el chat vuelve a hablar con el agente de aquí.', 'ok');
  }

  /* voz */
  function makeSR() {
    try {
      var N = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (N) { var r = new N(); r.lang = 'es-ES'; r.interimResults = true; r.continuous = false; return r; }
      if (window.BytgonWhisperSR && (!BytgonWhisperSR.available || BytgonWhisperSR.available())) { var w = new BytgonWhisperSR(); w.lang = 'es-ES'; w.interimResults = true; return w; }
    } catch (e) {}
    return null;
  }
  function micToggle() {
    if (state.recOn) { try { state.rec && state.rec.stop(); } catch (e) {} state.recOn = false; paintPanel(); return; }
    var rec = makeSR();
    if (!rec) { toast('Tu navegador no permite dictar por voz aquí. Usa el teclado.', 'warn'); return; }
    state.rec = rec; state.recOn = true;
    var base = (document.getElementById('prInput') || {}).value || '';
    rec.onresult = function (e) {
      var txt = '';
      try { for (var i = e.resultIndex || 0; i < e.results.length; i++) txt += e.results[i][0].transcript; } catch (x) {}
      var inp = document.getElementById('prInput'); if (inp) inp.value = (base ? base + ' ' : '') + txt;
    };
    rec.onerror = function () { state.recOn = false; paintPanel(); };
    rec.onend = function () { state.recOn = false; paintPanel(); };
    try { rec.start(); } catch (e) { state.recOn = false; }
    paintPanel();
  }

  /* ══════════════════════════════ INTERFAZ ══════════════════════════════ */
  function css() {
    if (document.getElementById('bytgonRelayCss')) return;
    var st = document.createElement('style'); st.id = 'bytgonRelayCss';
    st.textContent =
      '#prPanel{--pr-line:rgba(96,130,180,.18);--pr-box:#F7FAFE;--pr-field:#F2F7FD;--pr-field-line:#B9CFE8;' +
        '--pr-focus:#0E63B8;--pr-ring:rgba(14,99,184,.20);--pr-btn2:#33587E;--pr-btn2-line:#8FAECB;' +
        '--pr-ok-dot:#1D9E57;--pr-off:#93A9C4;--pr-me:#EAF3FC;--pr-me-tx:#16324F;--pr-pc:#E9F7EF;--pr-pc-tx:#14532D;' +
        '--pr-sys:#4A6B8C;--pr-acc-line:rgba(146,110,0,.35);--pr-sw-off:#93A9C4;--pr-border:rgba(30,60,110,.16);--pr-sh:0 18px 48px rgba(15,33,54,.20)}' +
      'html[data-bytheme="night"] #prPanel{--pr-line:rgba(120,160,255,.15);--pr-box:rgba(120,165,255,.06);--pr-field:#0A1120;--pr-field-line:#2C3B58;' +
        '--pr-focus:#7FB8FF;--pr-ring:rgba(127,184,255,.25);--pr-btn2:#AFC1DC;--pr-btn2-line:#33456A;' +
        '--pr-ok-dot:#3AD07A;--pr-off:#5A6E8C;--pr-me:#2E290F;--pr-me-tx:#FFE79A;--pr-pc:rgba(58,208,122,.12);--pr-pc-tx:#BFF3D6;' +
        '--pr-sys:#8FA6C8;--pr-acc-line:transparent;--pr-sw-off:#2C3B58;--pr-border:rgba(120,160,255,.20);--pr-sh:0 24px 70px rgba(0,0,0,.55)}' +
      '#ccPcRelay{position:relative}' +
      '#ccPcRelay .pr-dot{position:absolute;top:3px;right:3px;width:10px;height:10px;border-radius:50%;background:#1D9E57;display:none;box-shadow:0 0 0 2px var(--panel,#fff)}' +
      'html[data-bytheme="night"] #ccPcRelay .pr-dot{background:#3AD07A;box-shadow:0 0 0 2px var(--panel,#0E1A34)}' +
      '#prPanel{position:fixed;z-index:99990;width:min(440px,94vw);max-height:min(84vh,760px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;' +
        'background:var(--panel,#fff);border:1px solid var(--pr-border);border-radius:16px;box-shadow:var(--pr-sh);padding:18px;font-size:13.5px;line-height:1.55;color:var(--ink,#16324F);animation:prIn .16s ease-out}' +
      '#prPanel h4{margin:0 0 12px;font-size:15.5px;font-weight:800;display:flex;align-items:center;gap:9px;padding-bottom:10px;border-bottom:1px solid var(--pr-line)}' +
      '#prPanel .pr-sec{font-size:11px;font-weight:800;letter-spacing:.04em;text-transform:uppercase;color:var(--muted,#4A6B8C);margin:6px 0 8px}' +
      '#prPanel .pr-box{background:var(--pr-box);border:1px solid var(--pr-line);border-radius:12px;padding:12px 14px;margin-bottom:12px;font-size:12.8px;line-height:1.55}' +
      '#prPanel .pr-status{display:flex;align-items:center;gap:8px;font-weight:600}' +
      '#prPanel .pr-live{width:10px;height:10px;border-radius:50%;background:var(--pr-ok-dot);flex:0 0 auto;box-shadow:0 0 0 3px var(--pr-ring)}' +
      '#prPanel .pr-live.off{background:var(--pr-off);box-shadow:none}' +
      '#prPanel .pr-sub{color:var(--muted,#4A6B8C);font-size:11.8px;margin-top:5px;line-height:1.5}' +
      '#prPanel .pr-toggle{display:flex;align-items:center;gap:11px;font-size:13px;font-weight:600;color:var(--ink,#16324F);margin-top:2px;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}' +
      '#prPanel .pr-toggle input{position:absolute;opacity:0;width:1px;height:1px}' +
      '#prPanel .pr-toggle input:focus-visible~.pr-sw{outline:2px solid var(--pr-focus);outline-offset:2px}' +
      '#prPanel .pr-sw{position:relative;width:44px;height:24px;flex:0 0 auto;border-radius:24px;background:var(--pr-sw-off);border:1px solid var(--pr-line);box-sizing:border-box;transition:background .15s}' +
      '#prPanel .pr-sw.on{background:#FFDA40;border-color:var(--pr-acc-line)}' +
      '#prPanel .pr-sw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .15s}' +
      '#prPanel .pr-sw.on::after{transform:translateX(20px)}' +
      '#prPanel .pr-hint{display:block;font-size:11.6px;font-weight:400;color:var(--muted,#4A6B8C);margin-top:2px}' +
      '#prPanel .pr-inrow{display:flex;gap:8px;align-items:flex-end;margin-top:4px}' +
      '#prPanel textarea{flex:1;box-sizing:border-box;background:var(--pr-field);border:1px solid var(--pr-field-line);border-radius:10px;color:var(--ink,#16324F);padding:10px 12px;font:inherit;font-size:13.5px;resize:none;min-height:44px;max-height:120px;line-height:1.4}' +
      '#prPanel textarea:focus{outline:none;border-color:var(--pr-focus);box-shadow:0 0 0 3px var(--pr-ring)}' +
      '#prPanel textarea::placeholder{color:var(--muted,#4A6B8C)}' +
      '#prPanel .pr-b{font:inherit;font-size:13.5px;font-weight:700;border-radius:11px;padding:0 15px;min-height:44px;cursor:pointer;border:0;display:inline-flex;align-items:center;justify-content:center;gap:7px;-webkit-tap-highlight-color:transparent;transition:background .12s,border-color .12s,color .12s}' +
      '#prPanel .pr-b.p{background:#FFDA40;color:#0c0d0d;border:1px solid var(--pr-acc-line)}' +
      '#prPanel .pr-b.p:hover{background:#FFE875}' +
      '#prPanel .pr-b.mic{background:transparent;color:var(--pr-btn2);border:1px solid var(--pr-btn2-line);min-width:44px;padding:0 12px}' +
      '#prPanel .pr-b.mic.on{background:#CE2F39;color:#fff;border-color:#CE2F39}' +
      '#prPanel button:focus-visible,#prPanel textarea:focus-visible{outline:2px solid var(--pr-focus);outline-offset:2px}' +
      '#prPanel .pr-log{margin-top:12px;display:flex;flex-direction:column;gap:8px;max-height:280px;overflow:auto}' +
      '#prPanel .pr-msg{border-radius:11px;padding:9px 12px;font-size:12.7px;line-height:1.5;white-space:pre-wrap;word-break:break-word}' +
      '#prPanel .pr-msg.me{background:var(--pr-me);color:var(--pr-me-tx);align-self:flex-end;max-width:88%;border:1px solid var(--pr-line)}' +
      '#prPanel .pr-msg.pc{background:var(--pr-pc);color:var(--pr-pc-tx);align-self:flex-start;max-width:92%;border:1px solid var(--pr-line)}' +
      '#prPanel .pr-msg.sys{background:transparent;color:var(--pr-sys);align-self:center;font-size:11.8px;text-align:center;padding:4px 8px}' +
      '#prPanel .pr-empty{color:var(--muted,#4A6B8C);font-size:12px;text-align:center;padding:14px 8px}' +
      '#prPanel .pr-foot{margin-top:12px;padding-top:10px;border-top:1px solid var(--pr-line);font-size:11.4px;color:var(--muted,#4A6B8C);line-height:1.5}' +
      '@keyframes prIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}' +
      /* ── banda del MODO CONTROL REMOTO (chat completo) ── */
      '#prComposeBar{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:9000;display:flex;align-items:center;gap:9px;max-width:94vw;' +
        'padding:7px 10px 7px 13px;border-radius:999px;font:600 12.5px/1.2 system-ui,sans-serif;color:#0c0d0d;' +
        'background:#FFDA40;border:1px solid rgba(146,110,0,.4);box-shadow:0 8px 24px rgba(15,33,54,.28)}' +
      'html[data-bytheme="night"] #prComposeBar{color:#0c0d0d;background:#FFDA40;border-color:rgba(0,0,0,.25)}' +
      '#prComposeBar .prcb-dot{width:9px;height:9px;border-radius:50%;background:#1D7A45;flex:0 0 auto;box-shadow:0 0 0 2px rgba(29,122,69,.25)}' +
      '#prComposeBar .prcb-dot.off{background:#8A5A00;box-shadow:none}' +
      '#prComposeBar .prcb-tx{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700}' +
      '#prComposeBar .prcb-stop{flex:0 0 auto;font:inherit;font-weight:800;background:#C62F35;color:#fff;border:0;border-radius:999px;padding:4px 13px;min-height:32px;cursor:pointer;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}' +
      '#prPanel .pr-b.stop{background:#C62F35;color:#fff;margin-top:8px}' +
      '@media (max-width:700px){body:has(#prComposeBar) .toast,body:has(#prComposeBar) #__toast{top:calc(max(10px,env(safe-area-inset-top)) + 50px)!important}body:has(#prComposeBar) #csyncContinuePill{top:120px!important}}' +
      '#prComposeBar .prcb-exit{flex:0 0 auto;font:inherit;font-weight:800;background:rgba(0,0,0,.14);color:#0c0d0d;border:0;border-radius:999px;padding:4px 11px;cursor:pointer;-webkit-tap-highlight-color:transparent}' +
      '#prComposeBar .prcb-exit:hover{background:rgba(0,0,0,.22)}' +
      '@media (prefers-reduced-motion:reduce){#prPanel{animation:none}#prPanel *{transition:none!important}}';
    document.head.appendChild(st);
  }

  function paintBtn() {
    var b = document.getElementById('ccPcRelay'); if (!b) return;
    var dot = b.querySelector('.pr-dot');
    if (dot) dot.style.display = (state.stationOn || state.composeMode) ? 'block' : 'none';
    b.title = BytgonEmoji.text(state.composeMode
      ? 'Modo control remoto ACTIVO — lo que escribes en el chat va a tu PC de casa. Clic para gestionar o salir.'
      : state.stationOn
        ? 'Estación de control ACTIVA — este PC obedece las órdenes que mandes desde el móvil. Clic para gestionar.'
        : 'Control remoto del PC — manda órdenes por voz/texto a tu PC de casa, o pon este PC a recibirlas. Clic para abrir.');
    try { b.setAttribute('aria-label', b.title); } catch (e) {}
  }

  function inject() {
    if (document.getElementById('ccPcRelay')) return true;
    var ref = document.getElementById('ccPcCtrl') || document.getElementById('ccPcFolder') || document.getElementById('ccSearch');
    if (!ref || !ref.parentNode) return false;
    css();
    var b = document.createElement('button');
    b.className = 'cc-btn'; b.id = 'ccPcRelay'; b.type = 'button';
    b.innerHTML = '<span style="font-size:1.2em;line-height:1"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-radio-tower"/></svg></span><span class="pr-dot"></span>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); toggle(b); });
    ref.parentNode.insertBefore(b, ref.nextSibling);   // a la derecha del Control del PC
    paintBtn();
    return true;
  }

  var open = false;
  function toggle(a) { if (open) close(); else openPanel(a); }
  function close() { var p = document.getElementById('prPanel'); if (p) p.remove(); open = false; if (state.statusTimer) { clearInterval(state.statusTimer); state.statusTimer = null; } try { if (state.rec && state.recOn) state.rec.stop(); } catch (e) {} state.recOn = false; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', onEsc, true); }
  function outside(e) { var p = document.getElementById('prPanel');
    if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v161: como ventana libre o minimizada se cierra con su 🔴 */
    if (p && !p.contains(e.target) && !e.target.closest('#ccPcRelay')) close(); }
  function onEsc(e) { var p = document.getElementById('prPanel');
    if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v161: idem con Escape */
    if (document.body.classList.contains('cc-doc')) return; /* v161.1: ese Escape es para salir del modo documento */
    if (e.key === 'Escape') close(); }
  function openPanel(anchor) {
    close(); css();
    var p = document.createElement('div'); p.id = 'prPanel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Control remoto del PC'); document.body.appendChild(p); open = true;
    paintPanel();
    refreshStatus(true);
    /* v159.2 — sondeo ligero del estado cada 4s mientras el panel esté abierto:
       en cuanto el PC de casa encienda su estación, el móvil lo ve al instante
       (sin esperar al long-poll de respuestas). */
    if (state.statusTimer) clearInterval(state.statusTimer);
    state.statusTimer = setInterval(function () { if (document.getElementById('prPanel')) refreshStatus(false); else { clearInterval(state.statusTimer); state.statusTimer = null; } }, 4000);
    startReplies();
    var a = anchor || document.getElementById('ccPcRelay');
    var rct = a ? a.getBoundingClientRect() : { left: 20, top: window.innerHeight - 80, bottom: window.innerHeight - 40 };
    var w = Math.min(440, window.innerWidth * 0.94);
    p.style.left = Math.max(8, Math.min(rct.left - 20, window.innerWidth - w - 8)) + 'px';
    var h = p.offsetHeight || 320, y = rct.top - h - 10;
    if (y < 8) y = Math.min(rct.bottom + 10, window.innerHeight - h - 8);
    p.style.top = Math.max(8, y) + 'px';
    setTimeout(function () { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', onEsc, true); }, 0);
  }

  function paintPanel() {
    var p = document.getElementById('prPanel'); if (!p) return;
    var bridge = hasBridge();
    var html = '<h4><span aria-hidden="true"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-radio-tower"/></svg></span> Control remoto del PC</h4>';

    /* ── ESTACIÓN (recibir en este PC) ── */
    if (bridge) {
      html += '<div class="pr-sec">Recibir en este ordenador</div>' +
        '<div class="pr-box">' +
          '<label class="pr-toggle"><input type="checkbox" data-a="station" ' + (state.stationOn ? 'checked' : '') + '/>' +
            '<span class="pr-sw' + (state.stationOn ? ' on' : '') + '" aria-hidden="true"></span>' +
            '<span>Recibir órdenes de mis otros dispositivos' +
              '<span class="pr-hint">' + (state.stationOn ? 'Activa: este PC obedece lo que mandes desde el móvil.' : 'Enciéndela y deja admin.html abierto en la vista de chat.') + '</span></span></label>' +
          (state.stationOn && !inChat() ? '<div class="pr-sub" style="color:#B37E00"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> Abre la vista de CHAT para que las órdenes puedan ejecutarse.</div>' : '') +
          (state.stationOn && !isAutonomy() ? '<div class="pr-sub"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-lightbulb"/></svg> Para que actúe sin que tengas que confirmar aquí, activa <b><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-zap"/></svg> Autonomía total</b> en <svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-monitor"/></svg> Control del PC.</div>' : '') +
        '</div>';
    }

    /* ── EMISOR (mandar al PC de casa) ── */
    html += '<div class="pr-sec">Enviar a mi PC de casa</div>' +
      '<div class="pr-box"><div class="pr-status" id="prStatus"><span class="pr-live' + (state.online ? '' : ' off') + '"></span>' +
        (state.online ? ('PC de casa en línea' + (state.os ? ' · ' + esc(state.os) : '')) : 'Sin estación conectada todavía') + '</div>' +
        (state.online ? '' : '<div class="pr-sub">Abre admin.html en tu PC de casa y enciende ahí «Recibir órdenes».</div>') +
        '<button type="button" class="pr-b stop" data-a="rstop">Parar lo que esté haciendo mi PC</button></div>';   /* v224 */

    /* ── MODO CHAT COMPLETO (recomendado): usar el chat principal como mando ── */
    html += '<label class="pr-toggle" style="margin-bottom:10px"><input type="checkbox" data-a="compose" ' + (state.composeMode ? 'checked' : '') + '/>' +
        '<span class="pr-sw' + (state.composeMode ? ' on' : '') + '" aria-hidden="true"></span>' +
        '<span>Usar el chat de arriba como mando' +
          '<span class="pr-hint">' + (state.composeMode ? 'Activo: lo que escribas en el chat principal va a tu PC (con voz, adjuntos de texto e historial).' : 'Recomendado: controla el PC desde el chat completo, no desde esta mini-ventana.') + '</span></span></label>';

    /* ── envío rápido (mini-ventana): SOLO cuando el modo chat completo está
       apagado (si no, separaría pregunta y respuesta) ── */
    if (state.composeMode) {
      html += '<div class="pr-box" style="text-align:center;color:var(--muted,#4A6B8C)"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pen-line"/></svg> Escribe en el <b>chat de arriba</b> ⬆ — lo que mandes irá a tu PC de casa y su respuesta aparecerá ahí.</div>';
    } else {
      html += '<div class="pr-sec">Envío rápido</div>' +
        '<div class="pr-inrow">' +
          '<textarea id="prInput" rows="1" placeholder="Dile qué hacer en tu PC… (ej. «abre el bloc de notas y escribe hola»)" aria-label="Orden para el PC de casa"></textarea>' +
          '<button type="button" class="pr-b mic' + (state.recOn ? ' on' : '') + '" data-a="mic" aria-label="Dictar por voz" title="Dictar por voz">' + (state.recOn ? '● REC' : '🎤') + '</button>' +
          '<button type="button" class="pr-b p" data-a="send">Enviar</button>' +
        '</div>' +
        '<div class="pr-log" id="prLog"></div>';
    }
    html += '<div class="pr-foot">Viaja cifrado por tu VPS y solo tú (misma cuenta) puedes mandar y recibir. El PC de casa ejecuta con el Puente Local y sus modos de seguridad de siempre.</div>';
    /* v159.1 — red de seguridad: si se repinta con algo escrito/dictado en el
       textarea, lo conservamos (valor + foco + cursor). */
    var _prev = document.getElementById('prInput');
    var _pv = _prev ? _prev.value : null, _pf = _prev && document.activeElement === _prev;
    var _ps = _prev ? _prev.selectionStart : 0, _pe = _prev ? _prev.selectionEnd : 0;
    p.innerHTML = BytgonEmoji.html(html);
    var _now = document.getElementById('prInput');
    if (_now && _pv != null) { _now.value = _pv; if (_pf) { try { _now.focus(); _now.setSelectionRange(_ps, _pe); } catch (e) {} } }

    bind(p, 'station', function (el) { if (el.checked) startStation(); else stopStation(); }, 'change');
    bind(p, 'compose', function (el) { setCompose(el.checked); }, 'change');
    bind(p, 'send', function () { var inp = document.getElementById('prInput'); if (inp) { var v = inp.value; inp.value = ''; sendOrder(v); } });
    bind(p, 'mic', function () { micToggle(); });
    bind(p, 'rstop', function () { sendStop(); });   /* v224 */
    var inp = document.getElementById('prInput');
    if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); var v = inp.value; inp.value = ''; sendOrder(v); } });
    paintLog();
  }
  function refreshStatus(first) {
    return api('GET', 'status').then(function (r) {
      if (r && r.ok) {
        state.online = !!r.station_online; state.os = r.station_os || null;
        if (typeof r.rcursor === 'number' && (first || !state.rcursor)) state.rcursor = r.rcursor;
        paintStatus();
      }
    }).catch(function () {});
  }
  /* v159.1 — refresco LIGERO del indicador de estado del emisor, sin recrear
     el <textarea> (que borraría lo que el usuario está escribiendo o dictando). */
  function paintStatus() {
    var el = document.getElementById('prStatus'); if (!el) return;
    if (state.paused) { el.innerHTML = BytgonEmoji.html('<span class="pr-live off"></span>En pausa: la sesión de este navegador ha caducado. Vuelve a entrar y se reanuda solo.'); return; }   /* v224 */
    el.innerHTML = BytgonEmoji.html('<span class="pr-live' + (state.online ? '' : ' off') + '"></span>' +
      (state.online ? ('PC de casa en línea' + (state.os ? ' · ' + esc(state.os) : '')) : 'Sin estación conectada todavía'));
  }
  function paintLog() {
    var box = document.getElementById('prLog'); if (!box) return;
    if (!state.log.length) { box.innerHTML = '<div class="pr-empty">Aún no has mandado nada. Escribe o dicta una orden y pulsa Enviar.</div>'; return; }
    box.innerHTML = BytgonEmoji.html(state.log.map(function (m) {
      var cls = m.who === 'me' ? 'me' : m.who === 'pc' ? 'pc' : 'sys';
      var pre = m.who === 'pc' ? '🖥 ' : '';
      return '<div class="pr-msg ' + cls + '">' + pre + esc(m.text) + '</div>';
    }).join(''));
    box.scrollTop = box.scrollHeight;
  }
  function bind(root, act, fn, ev) { var el = root.querySelector('[data-a="' + act + '"]'); if (el) el[('on' + (ev || 'click'))] = function () { fn(el); }; }
  function isAutonomy() { try { return !!(window.BytgonPCControl && BytgonPCControl.autonomy && BytgonPCControl.autonomy()); } catch (e) { return false; } }

  /* ─────────────────────────────── arranque ─────────────────────────────── */
  function boot() {
    if (!inject()) { var n = 0; var iv = setInterval(function () { if (inject() || ++n > 120) clearInterval(iv); }, 1000); }
    setInterval(function () { if (!document.getElementById('ccPcRelay')) inject(); }, 4000);
    /* v160.2 — keepalive: en modo control remoto, garantiza que la escucha de
       respuestas SIEMPRE esté viva (startReplies está guardado: no duplica). */
    setInterval(function () { if (state.composeMode) startReplies(); }, 8000);
    /* si esta máquina quedó como estación en una sesión anterior, retómala sola */
    if (state.stationOn) setTimeout(function () { if (state.stationOn) { stationLoop(); paintBtn(); } }, 2500);
    /* si el modo chat-completo quedó activo, retómalo: banda, placeholder y
       escucha de respuestas (aunque el panel esté cerrado). */
    if (state.composeMode) setTimeout(function () {
      if (!state.composeMode) return;
      composeBar(); armReplies();
      /* v160.1 — el chat puede montarse tarde: reintenta poner el placeholder */
      var n = 0; var iv = setInterval(function () { composePlaceholder(true); if (document.getElementById('aiText') || ++n > 20) clearInterval(iv); }, 1000);
    }, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  /* ─────────────────────────────── API pública ──────────────────────────── */
  window.BytgonPCRelay = {
    openPanel: function () { openPanel(); },
    closePanel: function () { close(); }, /* v161: para el 🔴 del escritorio de ventanas */
    startStation: startStation, stopStation: stopStation,
    isStation: function () { return state.stationOn; },
    isPaused: function () { return !!state.paused; },   /* v224 */
    _backoffMs: backoffMs,
    send: sendOrder,
    stopRemote: sendStop,   /* v224 — mandar parar al PC de casa */
    setComposeMode: function (v) { setCompose(!!v); }
  };
  /* v160 — el interceptor de envío del chat (admin.html) pregunta por esto */
  window.PCRelayCompose = {
    active: function () { return !!state.composeMode; },
    handleSend: composeHandleSend,
    set: function (v) { setCompose(!!v); }
  };
})();
