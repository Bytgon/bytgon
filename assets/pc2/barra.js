/* assets/pc2/barra.js — CONTROL 2 dentro del chat: la barra «Parar» y la pregunta de permiso, sin salir del panel
 * =====================================================================================================================
 * La pantalla completa es /pc2.html. Esto es lo mínimo que tiene que estar DONDE ESTÁ LA PERSONA cuando el agente maneja
 * uno de sus aparatos: qué está haciendo, un botón «Parar» de 48 px siempre a la vista, y la pregunta cuando un paso
 * necesita un sí. También puede hacer de porteador del Puente v224 de este equipo (si el dueño lo encendió en /pc2.html).
 *   · DE VIVA VOZ (con la llamada del panel abierta): lo que oye la llamada pasa primero por aquí (gancho BytgonCall.onHeard, que pone
 *     el parche de la llamada de Control). «Para» se manda al servidor EN EL ACTO y además sigue su camino (la llamada pausa el turno); «sí» /
 *     «no» contestan la pregunta abierta (lo delicado pide «confirmo»); «espera», «sigue», «más despacio» y las correcciones («no, el
 *     otro botón») llegan a la tarea. La pregunta de permiso se DICE en voz alta. Quien decide qué es cada frase es assets/pc2/voz.js,
 *     el mismo reconocedor que usa el servidor.
 *   · Si Control no se usa en esta instalación no carga nada ni deja nada en marcha. Lo sabe por la marca `bytgon_pc2` (la deja
 *     /pc2.html al haber un aparato)… pero esa marca es de CADA navegador: quien empareja en el ordenador y luego chatea desde el
 *     teléfono no la tiene allí, y se quedaría sin «Parar». Por eso, sin marca, PREGUNTA al servidor si hay aparatos: una petición
 *     pequeña, solo cuando la persona hace algo (abrir el panel o volver a él: como mucho cada diez minutos; enviar un mensaje: cada
 *     minuto) y NUNCA con un temporizador. Si los hay, deja la marca y despierta.
 *   · Una sola espera larga (25 s), solo con la pestaña a la vista; ante fallos, 2 s → 60 s; ante 401/404, se apaga.
 *   · Escribe en el DOM solo si cambia (recuerda la CLAVE de lo que pintó; nunca compara con el texto que hay en pantalla, que en
 *     inglés ya no es el que escribió). Lo que viene de un aparato se pinta con textContent.
 *   · CONVIVENCIA: arriba pueden estar también la barra «Parar» de «Control del PC» (#pctBar), la del Companion (#cpBar) y la del
 *     mando remoto (#prComposeBar). Esta se coloca DEBAJO de las que estén a la vista (midiendo, no suponiendo alturas) para que
 *     ningún «Parar» tape a otro, y deja dicho dónde acaba (--pc2-bar-b) para que los avisos emergentes del teléfono salgan debajo.
 *   · IDIOMAS: la barra se traduce ELLA con el diccionario de Control (assets/i18n/en/pc2.json) y va marcada data-i18n="no" para que
 *     la capa de la casa no la toque: sus patrones no deben alcanzar al resto del panel. Lo que no es de la casa —el nombre del aparato,
 *     lo que pidió la persona— se enseña tal cual.
 * La enlaza el panel (admin.html) con una línea propia, detrás de la del control remoto.
 * ===================================================================================================================== */
(function () {
  'use strict';
  if (window.BytgonPc2Bar) return;
  var V = '287', N = null, VOZ = null, live = null, polling = false, fails = 0, bar = null, last = '', porteador = null, hooked = false, spoken = {}, unclear = {}, TR = null, trFor = '', trBusy = false, placed = '', shownB = '', mo = null, ro = null, roSeen = [];
  var OTHERS = ['pctBar', 'cpBar', 'prComposeBar'];
  function flag(k) { try { return localStorage.getItem(k) === '1'; } catch (e) { return false; } }
  function api(url, init) {
    init = init || {}; init.cache = 'no-store';
    var p = window.authedFetch ? window.authedFetch(url, init) : Promise.reject(new Error('sin sesión'));
    return Promise.resolve(p).then(function (r) { return r.json().then(function (j) { j = j && typeof j === 'object' ? j : {}; j.status = r.status; return j; }, function () { return { ok: r.ok, status: r.status }; }); }, function () { return { ok: false, status: 0 }; });
  }
  function post(action, body) { body = body || {}; body.action = action; return api('/api/pc2', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  function css() {
    if (document.getElementById('pc2BarCss')) return;
    var st = document.createElement('style'); st.id = 'pc2BarCss';
    /* LA PIEL DE LA CASA (v283): la letra de la casa, todo lo que se pulsa en píldora, el «sí» en el azul de la casa con texto blanco, lo
       secundario con fondo suave y tinta azul, y «Parar» ROJO. Los colores van escritos (con las variables de la casa delante y su valor
       de repuesto) porque la barra tiene fondo propio: se lee igual esté o no cargada la hoja de la casa.
       OJO con el peso de las reglas: la de noche de los botones lleva `html[data-bytheme]` delante (1,1,2) y pesaría MÁS que
       `#pc2Bar button.stop` (1,1,1): por eso excluye `.stop` y `.yes` — sin eso, de noche «Parar» dejaba de ser rojo. */
    st.textContent = '#pc2Bar{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147482900;display:flex;flex-direction:column;gap:8px;width:min(680px,calc(100vw - 16px));background:#fff;color:#0b1a3a;border-radius:22px;padding:10px 12px;box-shadow:0 12px 40px rgba(0,0,0,.22);font:14px/1.4 var(--by-fuente,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif)}' +
      'html[data-bytheme="night"] #pc2Bar{background:#0E1A34;color:#EAF2FF;box-shadow:0 16px 48px rgba(0,0,0,.55)}' +
      '#pc2Bar[hidden]{display:none}#pc2Bar .r{display:flex;align-items:center;gap:10px}#pc2Bar .lg{flex:none;width:22px;height:22px}#pc2Bar .t{flex:1;min-width:0}#pc2Bar .t b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#pc2Bar .t small{display:block;opacity:.7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '#pc2Bar button,#pc2Bar a.b{min-height:44px;min-width:44px;border:0;border-radius:999px;padding:0 16px;font:inherit;font-weight:700;cursor:pointer;background:rgba(12,54,173,.09);color:var(--by-azul-tinta,#0c36ad);display:inline-flex;align-items:center;justify-content:center;gap:6px;text-decoration:none;user-select:none;-webkit-user-select:none;touch-action:manipulation}' +
      'html[data-bytheme="night"] #pc2Bar button:not(.stop):not(.yes),html[data-bytheme="night"] #pc2Bar a.b{background:rgba(120,165,255,.16);color:var(--by-azul-tinta,#a9c4ff)}' +
      '#pc2Bar button.stop{min-height:48px;min-width:104px;padding:0 20px;background:#d03b3b;color:#fff;font-weight:800}#pc2Bar button.yes{background:var(--by-azul,#1247d9);color:#fff}' +
      '#pc2Bar .q{border-top:1px solid rgba(128,128,128,.25);padding-top:8px}#pc2Bar .q p{margin:0 0 8px;font-weight:700;font-size:15px;overflow-wrap:anywhere}#pc2Bar .q small{display:block;opacity:.75;margin:-4px 0 8px}' +
      '#pc2Bar .q .a{display:flex;gap:8px;flex-wrap:wrap}#pc2Bar .q .a button{flex:1 1 130px}#pc2Bar svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
      '@media (max-width:520px){#pc2Bar{left:8px;right:8px;top:6px;transform:none;width:auto}#pc2Bar a.b span{display:none}}' +
      /* mientras la barra está arriba, lo que también sale arriba baja por debajo de ella (en el teléfono, los avisos emergentes) */
      'body:has(#pc2Bar:not([hidden])) #csyncContinuePill{top:calc(var(--pc2-bar-b,74px) + 10px)!important}' +
      '@media (max-width:700px){body:has(#pc2Bar:not([hidden])) .toast,body:has(#pc2Bar:not([hidden])) #__toast{top:calc(var(--pc2-bar-b,74px) + 8px)!important}body:has(#pc2Bar:not([hidden])) #csyncContinuePill{top:calc(var(--pc2-bar-b,74px) + 78px)!important}}';
    document.head.appendChild(st);
  }
  function ic(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=184#bgi-' + name + '"/></svg>'; }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function own(text) { var e = el('span', '', text); e.setAttribute('translate', 'no'); return e; }   /* lo que NO es de la casa: tal cual en cualquier idioma */
  /* ───────── varias barras arriba ─────────
   * place() mide las otras barras que estén a la vista y pone esta debajo; apunta dónde acaba en --pc2-bar-b. Escribe SOLO si cambia.
   * Se repasa cuando cambia lo que cuelga de <body> (ahí nacen y mueren las otras barras), cuando una de ellas cambia de tamaño y al
   * cambiar la ventana; nada de eso se vigila mientras la barra está escondida. */
  function rectOf(id) { var o = document.getElementById(id); if (!o || o.hidden) return null; var cs = getComputedStyle(o); if (cs.display === 'none' || cs.visibility === 'hidden') return null; var r = o.getBoundingClientRect(); return r.height > 0 ? { top: r.top, bottom: r.bottom } : null; }
  function place() {
    var root = document.documentElement;
    if (!bar || bar.hidden || !N) { if (shownB) { shownB = ''; root.style.removeProperty('--pc2-bar-b'); } return; }
    var top = N.stackTop(window.innerWidth <= 520 ? 6 : 10, OTHERS.map(rectOf)) + 'px';
    if (top !== placed) { placed = top; bar.style.top = top; }
    var b = Math.round(bar.getBoundingClientRect().bottom) + 'px';
    if (b !== shownB) { shownB = b; root.style.setProperty('--pc2-bar-b', b); }
    if (ro) OTHERS.forEach(function (id) { var o = document.getElementById(id); if (o && roSeen.indexOf(o) < 0) { roSeen.push(o); ro.observe(o); } });
  }
  function watchBars(on) {
    if (on && !mo) {
      try { mo = new MutationObserver(place); mo.observe(document.body, { childList: true }); } catch (e) { mo = null; }
      try { if (window.ResizeObserver) ro = new ResizeObserver(place); } catch (e) { ro = null; }
      window.addEventListener('resize', place);
    } else if (!on && (mo || ro)) {
      try { if (mo) mo.disconnect(); } catch (e) { /* nada */ } mo = null;
      try { if (ro) ro.disconnect(); } catch (e) { /* nada */ } ro = null; roSeen = [];
      window.removeEventListener('resize', place);
    }
  }
  /* ───────── en otro idioma ─────────
   * La barra se traduce ELLA (va marcada data-i18n="no": la capa de la casa no la toca). Su diccionario es el de Control
   * (assets/i18n/en/pc2.json), y sus patrones —«abrir (.+)», «Va a (.+)»— no deben alcanzar al resto del panel: por eso el panel
   * no lo carga en la capa. Se baja UNA vez, solo en inglés, y la barra se repinta cuando llega. */
  function uiLang() { try { var L = window.BytgonI18n && window.BytgonI18n.lang; return (L || String(document.documentElement.getAttribute('lang') || 'es')).slice(0, 2).toLowerCase() === 'en' ? 'en' : 'es'; } catch (e) { return 'es'; } }
  function dict() {
    var L = uiLang(); if (L === trFor || trBusy) return; if (L !== 'en') { TR = null; trFor = L; return; }
    if (!N) return; trBusy = true;
    fetch('/assets/i18n/' + L + '/pc2.json?v=' + V, { credentials: 'same-origin' }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (d) { TR = d ? N.traductor(d) : null; }, function () { TR = null; })
      .then(function () { trBusy = false; trFor = L; last = ''; paint(); });
  }
  /** Una frase de la casa (o del servidor) en el idioma de la interfaz; si no hay traducción, como venga. */
  function T(s) { if (!TR || uiLang() !== 'en') return s; var r = TR(s); return r == null ? s : r; }
  /** Pinta la barra para esa tarea (o la esconde). Se reconstruye solo si lo que enseña ha cambiado. */
  function paint() {
    var t = live && N ? N.mainTask(live) : null; if (t && !N.isLive(t)) t = null;
    dict();
    var key = t ? [t.id, t.state, t.doing || '', t.doingText || '', t.confirm ? t.confirm.id : '', t.left ? t.left.actions : '', uiLang(), TR ? 1 : 0].join('|') : '';
    if (key === last) return; last = key;
    if (!t) { if (bar) bar.hidden = true; watchBars(false); place(); return; }
    /* con la llamada abierta, la pregunta de permiso se DICE (una vez): quien maneja su equipo hablando no tiene por qué estar mirando */
    if (t.confirm && !spoken[t.confirm.id] && VOZ && callOn()) { spoken[t.confirm.id] = 1; say(VOZ.preguntaHablada(t.confirm, lang())); }
    css(); if (!bar) { bar = el('div'); bar.id = 'pc2Bar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-live', 'polite'); bar.setAttribute('data-i18n', 'no'); document.body.appendChild(bar); bar.addEventListener('click', onClick); }
    bar.hidden = false; bar.textContent = ''; bar.dataset.task = t.id; bar.setAttribute('aria-label', T('El agente está manejando un dispositivo'));
    var r = el('div', 'r'); var lg = el('img', 'lg'); lg.src = '/assets/bytgon-mark.svg'; lg.alt = ''; lg.width = 22; lg.height = 22; r.appendChild(lg); var tx = el('div', 't');
    var hd = el('b'); hd.appendChild(t.device_name ? own(t.device_name) : el('span', '', T('Dispositivo'))); hd.appendChild(document.createTextNode(' · ')); hd.appendChild(el('span', '', T(N.STATE_TEXT[t.state] || t.state))); tx.appendChild(hd);
    var sm = el('small'); if (t.doing) { sm.appendChild(el('span', '', T(t.doingText ? 'Va a ' + t.doingText : t.doing))); sm.appendChild(document.createTextNode('…')); } else if (t.goal) sm.appendChild(own('«' + t.goal + '»')); else sm.appendChild(el('span', '', T(N.fmtLeft(t.left)))); tx.appendChild(sm);
    r.appendChild(tx);
    var see = el('a', 'b'); see.href = '/pc2.html#/t/' + encodeURIComponent(t.id); see.target = '_blank'; see.rel = 'noopener'; see.innerHTML = ic('eye'); see.appendChild(el('span', '', T('Ver'))); see.setAttribute('aria-label', T('Ver en directo')); r.appendChild(see);
    var stop = el('button', 'stop'); stop.type = 'button'; stop.dataset.act = 'stop'; stop.innerHTML = ic('square'); stop.appendChild(document.createTextNode(' ' + T('Parar'))); r.appendChild(stop);
    bar.appendChild(r);
    if (t.confirm) {
      var c = t.confirm, q = el('div', 'q'); q.setAttribute('role', 'alertdialog'); q.setAttribute('aria-label', T('El agente pide permiso'));
      q.appendChild(el('p', '', T('Va a ' + c.text))); if (c.reasons && c.reasons.length) { var rs = el('small'); c.reasons.forEach(function (x, i) { if (i) rs.appendChild(document.createTextNode(' ')); rs.appendChild(el('span', '', T(x))); }); q.appendChild(rs); }
      var a = el('div', 'a');
      [['yes', 'Sí, hazlo', 'yes'], c.can_always ? ['always', 'Sí durante esta tarea', ''] : null, ['no', 'No', ''], ['stop', 'No, y para', '']].forEach(function (b) { if (!b) return; var x = el('button', b[2], T(b[1])); x.type = 'button'; x.dataset.ans = b[0]; a.appendChild(x); });
      q.appendChild(a); bar.appendChild(q);
    }
    watchBars(true); place();
  }
  function onClick(e) {
    var b = e.target.closest ? e.target.closest('button') : null; if (!b || !bar) return; var id = bar.dataset.task; var t = live && live.tasks[id];
    if (b.dataset.act === 'stop') { b.disabled = true; post('stop', { task: id }); return; }                                 /* sin preguntar: parar es parar */
    if (b.dataset.ans && t && t.confirm) { b.disabled = true; post('confirm', { task: id, confirm: t.confirm.id, answer: b.dataset.ans }); }
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  /* ───────── de viva voz ───────── */
  function lang() { return uiLang(); }
  function call() { var c = window.BytgonCall; return c && typeof c.onHeard === 'function' && typeof c.say === 'function' ? c : null; }
  function callOn() { var c = call(); try { return !!(c && c.state().on); } catch (e) { return false; } }
  function say(text) { var c = call(); if (c && text) { try { c.say(text); } catch (e) { /* la llamada se cerró */ } } }
  /** Lo que oye la llamada, ANTES de que vaya al chat. → null (no es de Control: sigue su camino) | { hush? } (me lo quedo) */
  function heard(text, info) {
    if (!VOZ || !N || !live) return null;
    var t = N.mainTask(live); var on = !!(t && N.isLive(t)); var busy = !!(info && info.busy);
    var cid = on && t.confirm ? t.confirm.id : '';
    var o = VOZ.oido(text, { live: on, paused: on && t.state === 'paused', busy: busy, confirm: cid ? { level: t.confirm.level } : null, reminded: !!(cid && unclear[cid]) });
    if (o.kind === 'unclear' && cid) unclear[cid] = 1;
    if (o.post) {
      /* PARAR sale YA y no se espera a nada; lo demás lo aplica el servidor (mismo reconocedor, con el estado de verdad) y dice qué contestar */
      var sent = post('voice', { text: String(text).slice(0, 600), conv: String(window.__byTurnConv || ''), busy: busy, lang: lang() });
      if (o.kind !== 'stop') sent.then(function (r) {
        if (r && r.pass === true && o.retry) { var c = call(); try { if (c && c._heard) c._heard(text, { nohook: true }); } catch (e) { /* nada */ } return; }   /* al final no era para Control: que siga su camino de siempre */
        if (r && r.say) say(r.say);
      });
    }
    return o.keep ? { hush: o.hush } : null;
  }
  function hookVoice() { var c = call(); if (hooked || !c) return; hooked = true; c.onHeard(heard); }
  function boot() { return api('/api/pc2?action=boot').then(function (b) { if (!b.ok) return false; live = N.liveFromBoot(b); try { if (!b.devices.length) localStorage.removeItem('bytgon_pc2'); } catch (e) {} paint(); return b.devices.length > 0; }); }
  /** La espera larga. Sale (y no vuelve) si no hay sesión, si Control está apagado o si ya no hay aparatos. */
  async function poll() {
    if (polling) return; polling = true;
    try {
      if (!N) N = await import('/assets/pc2/nucleo.js?v=' + V);
      if (!VOZ) VOZ = (await import('/assets/pc2/voz.js?v=' + V)).default;
      hookVoice();
      if (!(await boot())) return;
      while (!document.hidden && flag('bytgon_pc2')) {
        var r = await api('/api/pc2?action=events&wait=25&since=' + live.seq);
        if (r.status === 401 || r.status === 403 || r.status === 404) return;
        if (!r.ok) { fails++; await sleep(N.backoff(fails)); continue; }
        fails = 0;
        if (r.reset) { if (!(await boot())) return; continue; }
        var reload = false; (r.events || []).forEach(function (ev) { if (N.applyEvent(live, ev) === 'reload') reload = true; });
        if (reload) { if (!(await boot())) return; } else paint();
      }
    } catch (e) { /* un fallo aquí no puede romper el panel */ } finally { polling = false; }
  }
  /** Porteador del Puente de este equipo, si el dueño lo pidió en /pc2.html y este navegador tiene el Puente conectado. */
  async function carry() {
    if (!flag('bytgon_pc2_carry')) { uncarry(); return; }
    if (porteador) return;
    try { var P = await import('/assets/pc2/porteador.js?v=' + V); if (!P.hasBridge()) return; porteador = P.createPorteador({ api: post }); await porteador.start(); } catch (e) { porteador = null; }
  }
  /** El dueño lo ha apagado (en /pc2.html, quizá en otra pestaña): esta deja de llevarlo, o de esperar su turno. */
  function uncarry() { var p = porteador; porteador = null; if (p) { try { p.stop(); } catch (e) { /* ya */ } } }
  /** Sin la marca en ESTE navegador: ¿hay aparatos emparejados en la casa? (ver la cabecera). `cada` = cuánto tiene que haber pasado desde la última vez. */
  var PROBE_IDLE = 10 * 60000, PROBE_SEND = 60000, probing = false, probedAt = 0;
  function probe(cada) {
    if (probing || document.hidden || !window.authedFetch) return;
    var seen = 0; try { seen = Number(localStorage.getItem('bytgon_pc2_chk')) || 0; } catch (e) { seen = 0; }
    var now = Date.now(); if (now - Math.max(seen, probedAt) < cada) return;
    probing = true; probedAt = now; try { localStorage.setItem('bytgon_pc2_chk', String(now)); } catch (e) { /* modo privado: queda en memoria */ }
    api('/api/pc2?action=boot').then(function (b) {
      probing = false; if (!(b && b.ok && b.devices && b.devices.length)) return;
      try { localStorage.setItem('bytgon_pc2', '1'); } catch (e) { return; }   /* sin almacén no hay marca: la barra seguiría preguntando; se deja estar */
      wake();
    }, function () { probing = false; });
  }
  function wake(ev) { if (document.hidden) return; if (!flag('bytgon_pc2')) { probe(ev === 'send' ? PROBE_SEND : PROBE_IDLE); return; } hookVoice(); poll(); carry(); }
  /** PARAR TODO lo que el agente esté manejando, en cualquier aparato — para otra pieza de la casa que pare por su cuenta y no pase por
   *  aquí (el «Parar» del Companion, una orden de voz que no entra por la llamada del panel): con UNA línea suya,
   *  `window.BytgonPc2Bar && BytgonPc2Bar.stopAll()`, «para» lo para también aquí. Sin ninguna tarea viva no pide nada. → ¿había algo que parar? */
  function stopAll() { if (!live || !N) return false; var vivas = Object.keys(live.tasks || {}).filter(function (id) { return N.isLive(live.tasks[id]); }); if (!vivas.length) return false; post('stop', { all: true }); return true; }
  window.BytgonPc2Bar = { wake: wake, heard: heard, stopAll: stopAll, state: function () { return { polling: polling, live: live, carrying: !!porteador, voice: hooked }; } };
  document.addEventListener('visibilitychange', function () { wake(); });
  /* al ENVIAR un mensaje (lo que viene detrás puede ser el agente manejando un aparato): despertar si hace falta. Con la barra ya despierta no hace nada. */
  var sending = function (e) { var t = e && e.target; if (!t) return; if (e.type === 'keydown') { if (e.key === 'Enter' && !e.shiftKey && t.id === 'aiText') wake('send'); return; } if (t.id === 'aiSend' || (t.closest && t.closest('#aiSend'))) wake('send'); };
  document.addEventListener('click', sending, true); document.addEventListener('keydown', sending, true);
  try { if (window.BytgonI18n && typeof window.BytgonI18n.on === 'function') window.BytgonI18n.on(function () { last = ''; paint(); }); } catch (e) { /* sin capa de idiomas */ }
  window.addEventListener('storage', function (e) { if (!e) return; if (e.key === 'bytgon_pc2_carry' && !flag('bytgon_pc2_carry')) uncarry(); if (e.key === 'bytgon_pc2' || e.key === 'bytgon_pc2_carry') wake(); });
  if (document.readyState === 'complete') wake(); else window.addEventListener('load', function () { wake(); }, { once: true });
})();
