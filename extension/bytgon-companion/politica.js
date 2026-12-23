/* politica.js — GENERADO por construir.py: es assets/pc-task.js (v224) TAL CUAL, con dos líneas de envoltorio. NO editar a mano. */
const module = { exports: {} };
/* assets/pc-task.js — 🖥 LA TAREA DEL PC: ritmo, parada y coordenadas (v224)
 * ============================================================================
 * Cuando el agente maneja tu ordenador (herramientas sys_*) o tu carpeta
 * (pc_*), el panel ejecuta lo que pide, le devuelve el resultado y le deja
 * seguir. Esa vuelta —«ronda»— se repite hasta que termina. Este módulo es la
 * POLÍTICA de ese bucle; el panel (admin.html) solo le pregunta:
 *
 *   · PARAR: una barra siempre a la vista mientras dura la tarea, con un botón
 *     que corta la acción en curso (BytgonPCControl.halt → /stop del Puente),
 *     no ejecuta las que quedaban y no lanza otra ronda.
 *   · RITMO: una pausa mínima entre acciones y un respiro antes de cada captura
 *     (para que la pantalla se asiente): sin eso el agente veía la pantalla a
 *     medio cambiar, creía que no había funcionado y repetía.
 *   · NO REPETIR: la misma acción, con la pantalla igual, por tercera vez no se
 *     ejecuta: se para y se pregunta.
 *   · COORDENADAS: la captura se reduce antes de enseñársela al modelo; aquí se
 *     apunta el tamaño real y el reducido, y cada clic que el modelo elige sobre
 *     la imagen se convierte a píxeles de la pantalla de verdad.
 *
 * La parte de arriba (CORE) no toca el navegador: se prueba tal cual en Node.
 * ========================================================================== */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root && root.document) root.BytgonPCTask = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
  'use strict';

  /* ══════════════════════════════ CORE (puro) ══════════════════════════════ */
  var CONT_PHRASE = 'Continúa: las herramientas de mi PC ya se ejecutaron';
  var MAX_SAFE = 15, MAX_AUTO = 40, SHOT_EDGE = 1568, REPEAT_LIMIT = 3;
  var PACE = { normal: { gap: 250, settle: 700 }, lento: { gap: 900, settle: 1800 } };
  /* herramientas que CAMBIAN algo en el PC (las que cuentan para «repetir» y tras las que la pantalla necesita asentarse) */
  var ACTING = /^sys_(click|type|key|key_down|key_up|mouse_drag|mouse_down|mouse_up|mouse_scroll|run|open_app|close_app|window|clipboard|fs)$|^pc_(write_file|delete|move|copy|mkdir)$/;
  var POINTED = /^sys_(click|mouse_move|mouse_down|mouse_up|mouse_scroll)$/;

  function isCont(text) { return String(text || '').indexOf(CONT_PHRASE) === 0; }
  function maxRounds(autonomy) { return autonomy ? MAX_AUTO : MAX_SAFE; }

  /** Tamaño al que se reduce una captura para el modelo: el lado largo, como mucho SHOT_EDGE; nunca se agranda. */
  function fit(w, h, edge) {
    w = Math.max(1, Math.round(+w || 0)); h = Math.max(1, Math.round(+h || 0)); edge = edge || SHOT_EDGE;
    var k = Math.min(1, edge / Math.max(w, h));
    return { iw: Math.max(1, Math.round(w * k)), ih: Math.max(1, Math.round(h * k)), k: k };
  }
  /** Un punto de la IMAGEN que vio el modelo → el píxel de la pantalla real (con el origen del escritorio). */
  function mapPoint(x, y, scr) {
    x = +x; y = +y;
    if (!scr || !isFinite(x) || !isFinite(y) || !(scr.iw > 0) || !(scr.ih > 0) || !(scr.w > 0) || !(scr.h > 0)) return { x: x, y: y };
    var px = Math.round(x * scr.w / scr.iw), py = Math.round(y * scr.h / scr.ih);
    px = Math.max(0, Math.min(scr.w - 1, px)); py = Math.max(0, Math.min(scr.h - 1, py));
    return { x: px + (scr.ox || 0), y: py + (scr.oy || 0) };
  }
  /** Los argumentos de una herramienta, con sus coordenadas convertidas. Devuelve una COPIA: lo que pidió el modelo no se toca. */
  function mapArgs(name, args, scr) {
    var a = {}; args = args || {};
    for (var k in args) if (Object.prototype.hasOwnProperty.call(args, k)) a[k] = args[k];
    if (!scr) return a;
    if (POINTED.test(name) && a.x != null && a.y != null) { var p = mapPoint(a.x, a.y, scr); a.x = p.x; a.y = p.y; }
    if (name === 'sys_mouse_drag') {
      if (a.from_x != null && a.from_y != null) { var f = mapPoint(a.from_x, a.from_y, scr); a.from_x = f.x; a.from_y = f.y; }
      if (a.to_x != null && a.to_y != null) { var t = mapPoint(a.to_x, a.to_y, scr); a.to_x = t.x; a.to_y = t.y; }
      if (Array.isArray(a.points)) a.points = a.points.map(function (q) { if (!q || q.x == null || q.y == null) return q; var m = mapPoint(q.x, q.y, scr); return { x: m.x, y: m.y }; });
    }
    return a;
  }
  /** Una acción partida en «qué» (nombre y argumentos que no son coordenadas) y «dónde» (sus coordenadas). */
  function splitAction(name, args) {
    var keys = Object.keys(args || {}).sort(), rest = [], pts = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i], v = args[k];
      if (typeof v === 'number' && /(^|_)(x|y)$/.test(k)) { pts.push(v); continue; }
      if (v && typeof v === 'object') v = JSON.stringify(v).slice(0, 300); else if (typeof v === 'string') v = v.slice(0, 300);
      rest.push(k + '=' + v);
    }
    return { what: name + '(' + rest.join(',') + ')', pts: pts };
  }
  function signature(name, args) { var a = splitAction(name, args); return a.what + (a.pts.length ? '@' + a.pts.map(function (n) { return Math.round(n); }).join(',') : ''); }
  /** Lo que se está haciendo, en dos palabras (para la barra). */
  var DOING = { sys_screenshot: 'mirando la pantalla', sys_click: 'pulsando', sys_type: 'escribiendo', sys_key: 'pulsando teclas', sys_run: 'ejecutando un comando',
    sys_open_app: 'abriendo una aplicación', sys_close_app: 'cerrando una aplicación', sys_mouse_drag: 'arrastrando', sys_mouse_scroll: 'desplazando', sys_mouse_move: 'moviendo el ratón',
    sys_window: 'ordenando ventanas', sys_clipboard: 'usando el portapapeles', sys_fs: 'con tus archivos', sys_processes: 'mirando los programas abiertos', sys_info: 'mirando el equipo' };
  function doing(name) { return DOING[name] || String(name || '').replace(/^sys_|^pc_/, '').replace(/_/g, ' '); }
  /** Una acción dicha con palabras de persona (para preguntar por ella). */
  function describe(name, args) {
    args = args || {}; var cut = function (t, n) { t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
    var at = (args.x != null && args.y != null) ? ' en (' + Math.round(args.x) + ', ' + Math.round(args.y) + ')' : '';
    switch (name) {
      case 'sys_click': return (args.double ? 'hacer doble clic' : (args.button === 'right' ? 'pulsar con el botón derecho' : 'pulsar')) + at;
      case 'sys_type': return 'escribir «' + cut(args.text, 60) + '»';
      case 'sys_key': return 'pulsar la tecla ' + cut(args.keys, 30);
      case 'sys_run': return 'ejecutar «' + cut(args.command, 70) + '»';
      case 'sys_open_app': return 'abrir ' + cut(args.app, 50);
      case 'sys_close_app': return 'cerrar ' + cut(args.name || args.pid, 50);
      case 'sys_mouse_drag': return 'arrastrar de (' + Math.round(args.from_x) + ', ' + Math.round(args.from_y) + ') a (' + Math.round(args.to_x) + ', ' + Math.round(args.to_y) + ')';
      case 'sys_mouse_scroll': return 'mover la rueda' + at;
      case 'sys_window': return (args.op || 'gestionar') + ' la ventana ' + cut(args.title || args.pid, 40);
      case 'sys_clipboard': return 'copiar al portapapeles';
      case 'sys_fs': return (args.op || 'tocar') + ' ' + cut(args.path, 60);
      default: return String(name || '').replace(/^sys_|^pc_/, '').replace(/_/g, ' ') + at;
    }
  }
  /* repetir estas es lo normal (recorrer una lista, bajar por una página): límite mayor */
  var NAV_KEYS = /^(up|down|left|right|tab|pagedown|pageup|page_down|page_up|backspace|delete|del|space|home|end)$/i;
  function repeatLimit(name, args, base) {
    if (name === 'sys_mouse_scroll') return base * 3;
    if (name === 'sys_key') { var last = String((args && args.keys) || '').toLowerCase().split('+').pop().trim(); if (NAV_KEYS.test(last)) return base * 3; }
    return base;
  }
  /** Diferencia media (0-255) entre dos miniaturas en grises del mismo tamaño; 999 si no se pueden comparar. */
  function thumbDiff(a, b) {
    if (!a || !b || a.length !== b.length || !a.length) return 999;
    var d = 0; for (var i = 0; i < a.length; i++) d += Math.abs(a[i] - b[i]);
    return d / a.length;
  }
  var SAME_SCREEN = 2.5;   /* por debajo de esto, «la pantalla apenas ha cambiado» (un reloj, un cursor que parpadea) */
  /** Detector «misma acción, misma pantalla». note() → { ask:true } cuando toca preguntar. */
  function Detector(limit, tol) { this.limit = limit || REPEAT_LIMIT; this.tol = tol == null ? 12 : tol; this.thumb = null; this.list = []; this.shots = 0; }
  /** Una captura nueva. Si la pantalla cambió de verdad, la cuenta empieza de cero. Devuelve true si es «la misma». */
  Detector.prototype.seen = function (thumb) {
    var same = this.thumb ? thumbDiff(this.thumb, thumb) < SAME_SCREEN : false;
    if (!same) { this.list = []; this.shots = 0; } else this.shots++;   /* shots = capturas seguidas con la pantalla igual */
    this.thumb = thumb || null;
    return same;
  };
  Detector.prototype.find = function (a) {
    for (var i = 0; i < this.list.length; i++) {
      var e = this.list[i]; if (e.what !== a.what || e.pts.length !== a.pts.length) continue;
      var near = true; for (var j = 0; j < e.pts.length; j++) if (Math.abs(e.pts[j] - a.pts[j]) > this.tol) { near = false; break; }
      if (near) return e;
    }
    return null;
  };
  Detector.prototype.note = function (name, args) {
    if (!ACTING.test(name)) return { ask: false, n: 0 };
    var a = splitAction(name, args), e = this.find(a), lim = repeatLimit(name, args, this.limit);
    if (!e) { this.list.push({ what: a.what, pts: a.pts, n: 1, shots: this.shots }); return { ask: false, n: 1 }; }
    if (e.n + 1 >= lim) return { ask: true, n: e.n + 1, what: describe(name, args), looked: this.shots > e.shots };   /* looked = miró entre medias y seguía igual */
    e.n++; return { ask: false, n: e.n };
  };
  /** El usuario dijo «sigue»: esa acción vuelve a empezar la cuenta. */
  Detector.prototype.forgive = function (name, args) { var e = this.find(splitAction(name, args)); if (e) e.n = 0; };
  /** Cuánto esperar antes de la siguiente acción. `last` = { at, acting } de la anterior. */
  function waitMs(name, last, now, profile) {
    var p = PACE[profile] || PACE.normal; if (!last || !last.at) return 0;
    var need = (name === 'sys_screenshot' && last.acting) ? p.settle : (ACTING.test(name) ? p.gap : 0);
    return Math.max(0, Math.min(need, need - (now - last.at)));
  }

  var core = { CONT_PHRASE: CONT_PHRASE, MAX_SAFE: MAX_SAFE, MAX_AUTO: MAX_AUTO, SHOT_EDGE: SHOT_EDGE, REPEAT_LIMIT: REPEAT_LIMIT, PACE: PACE,
    isCont: isCont, maxRounds: maxRounds, fit: fit, mapPoint: mapPoint, mapArgs: mapArgs, describe: describe, doing: doing, signature: signature, splitAction: splitAction, thumbDiff: thumbDiff, repeatLimit: repeatLimit, Detector: Detector, waitMs: waitMs,
    isActing: function (n) { return ACTING.test(n); } };
  if (!root || !root.document) return core;

  /* ══════════════════════════════ EN EL PANEL ══════════════════════════════ */
  var doc = root.document;
  var T = { active: false, conv: null, round: 0, max: MAX_SAFE, stopped: false, det: new Detector(), scr: null, last: null, now: '', pause: null, busy: null, idleAt: 0, exec: false, grace: 0 };
  var LS_PACE = 'bytgon_pc_pace';
  function profile() { try { return root.localStorage.getItem(LS_PACE) === 'lento' ? 'lento' : 'normal'; } catch (e) { return 'normal'; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  function css() {
    if (doc.getElementById('pctCss')) return;
    var st = doc.createElement('style'); st.id = 'pctCss';
    st.textContent =
      '#pctBar{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:2147483000;display:flex;align-items:center;gap:10px;max-width:min(680px,calc(100vw - 16px));' +
      'padding:8px 8px 8px 14px;border-radius:999px;background:#0C1B33;color:#fff;font:600 13px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 8px 28px rgba(8,24,56,.35);border:1px solid rgba(255,255,255,.18)}' +
      '#pctBar .pct-dot{width:9px;height:9px;border-radius:50%;background:#3DDC84;flex:none;animation:pctPulse 1.4s ease-in-out infinite}' +
      '#pctBar.is-stop .pct-dot{background:#FF6B6B;animation:none}' +
      '#pctBar .pct-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#pctBar .pct-t small{font-weight:500;opacity:.78;margin-left:6px}' +
      '#pctBar .pct-s{display:none}' +
      '#pctBar button{flex:none;min-height:40px;min-width:92px;padding:0 16px;border:0;border-radius:999px;background:#E5484D;color:#fff;font:700 13.5px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;-webkit-user-select:none;user-select:none;touch-action:manipulation}' +
      '#pctBar button:hover{background:#F2555A}#pctBar button:focus-visible{outline:3px solid #FFDA40;outline-offset:2px}' +
      '#pctBar button[disabled]{background:#6B7A90;cursor:default}' +
      '@keyframes pctPulse{0%,100%{opacity:1}50%{opacity:.35}}' +
      '@media (prefers-reduced-motion:reduce){#pctBar .pct-dot{animation:none}}' +
      /* mientras la barra está arriba, lo que también sale arriba baja por debajo de ella (en el móvil, los avisos emergentes) */
      'body:has(#pctBar) #csyncContinuePill{top:78px!important}' +
      '@media (max-width:700px){body:has(#pctBar) .toast,body:has(#pctBar) #__toast{top:calc(max(10px,env(safe-area-inset-top)) + 66px)!important}body:has(#pctBar) #csyncContinuePill{top:136px!important}}' +
      '@media (max-width:520px){#pctBar{left:8px;right:8px;transform:none;max-width:none;border-radius:22px}#pctBar .pct-t{flex:1}#pctBar .pct-l{display:none}#pctBar .pct-s{display:inline}' +
      '#pctBar .pct-t small{display:block;margin:2px 0 0;overflow:hidden;text-overflow:ellipsis}}' +
      '#pctAsk{position:fixed;inset:0;z-index:2147483001;background:rgba(6,16,36,.55);display:flex;align-items:center;justify-content:center;padding:16px}' +
      '#pctAsk .pct-card{width:min(440px,100%);background:#fff;color:#0C1B33;border-radius:16px;padding:18px 18px 14px;box-shadow:0 20px 60px rgba(0,0,0,.35);font:500 14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}' +
      'html[data-bytheme=night] #pctAsk .pct-card{background:#12233F;color:#EAF1FB}' +
      '#pctAsk h4{margin:0 0 6px;font-size:16px}#pctAsk p{margin:0 0 14px;word-break:break-word}' +
      '#pctAsk .pct-row{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap}' +
      '#pctAsk button{min-height:44px;padding:0 18px;border-radius:12px;border:1px solid rgba(96,130,180,.45);background:transparent;color:inherit;font:700 14px/1 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:pointer;-webkit-user-select:none;user-select:none}' +
      '#pctAsk .pct-no{background:#E5484D;border-color:#E5484D;color:#fff}#pctAsk button:focus-visible{outline:3px solid #FFDA40;outline-offset:2px}' +
      /* la continuación automática del PC no es un mensaje del usuario: una línea discreta, no una burbuja */
      '.msg-row.user.pc-cont{opacity:.72}.msg-row.user.pc-cont .msg-meta,.msg-row.user.pc-cont .msg-actions{display:none}' +
      '.msg-row.user.pc-cont .msg-bubble{font-size:11.5px;padding:4px 10px;background:transparent;border:1px dashed currentColor;box-shadow:none;color:inherit}';
    (doc.head || doc.documentElement).appendChild(st);
  }
  function bar() {
    var b = doc.getElementById('pctBar'); if (b) return b;
    css();
    b = doc.createElement('div'); b.id = 'pctBar'; b.setAttribute('role', 'status'); b.setAttribute('aria-live', 'polite');
    b.innerHTML = '<span class="pct-dot" aria-hidden="true"></span><span class="pct-t" id="pctText"></span><button type="button" id="pctStop" aria-label="Parar al agente: corta lo que esté haciendo en tu ordenador">Parar</button>';
    doc.body.appendChild(b);
    b.querySelector('#pctStop').addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); stop('usuario'); });
    return b;
  }
  function paint() {
    var b = doc.getElementById('pctBar');
    if (!T.active) { if (b) b.remove(); return; }
    b = bar(); b.classList.toggle('is-stop', !!T.stopped);
    var txt = T.stopped ? 'Parado. No hace nada más en tu ordenador.' : 'Bytgon está manejando tu ordenador';
    var corto = T.stopped ? 'Parado: no hace nada más' : 'Manejando tu ordenador';   /* en un teléfono no cabe la frase entera */
    var det = T.stopped ? '' : ('ronda ' + Math.max(1, T.round) + ' de ' + T.max + (T.now ? ' · ' + T.now : ''));
    var el = b.querySelector('#pctText'); el.textContent = '';
    var l = doc.createElement('span'); l.className = 'pct-l'; l.textContent = txt; el.appendChild(l);
    var c = doc.createElement('span'); c.className = 'pct-s'; c.textContent = corto; el.appendChild(c);
    if (det) { var s = doc.createElement('small'); s.textContent = det; el.appendChild(s); }
    var btn = b.querySelector('#pctStop'); btn.disabled = !!T.stopped; btn.textContent = T.stopped ? 'Parado' : 'Parar';
  }

  /** El panel avisa de que hay herramientas del PC por ejecutar. `human` = la orden la escribió una persona (presupuesto nuevo). */
  function enter(o) {
    o = o || {};
    if (!T.active || T.conv !== o.conv || o.human) { T.round = 0; T.det = new Detector(); T.stopped = false; T.scr = (T.conv === o.conv && !o.human) ? T.scr : null; T.last = null; }
    T.active = true; T.exec = true; T.conv = o.conv || null; T.max = maxRounds(!!o.autonomy); T.pause = typeof o.pause === 'function' ? o.pause : null; T.busy = typeof o.busy === 'function' ? o.busy : null; T.idleAt = 0;
    if (!T.round) T.round = 1;
    paint(); watchdog();
    return T;
  }
  function shouldStop() { return !!T.stopped; }
  /** PARAR: corta la acción en curso, no ejecuta las que quedaban y no lanza otra ronda. */
  function stop(why) {
    if (T.stopped) return;
    T.stopped = true; T.now = '';
    paint();
    try { if (root.BytgonPCControl && root.BytgonPCControl.halt) root.BytgonPCControl.halt(); } catch (e) {}
    try { if (T.pause) T.pause(); } catch (e) {}
    try { if (root.toast) root.toast('⏹ Parado: he cortado lo que estaba haciendo en tu ordenador.', 'warn'); } catch (e) {}
    setTimeout(function () { if (T.stopped) end('parado'); }, 6000);
  }
  function end() { T.active = false; T.exec = false; T.now = ''; paint(); }
  function round(n, max) { T.round = Math.max(1, (n | 0) + 1); if (max) T.max = max; T.exec = false; T.grace = Date.now() + 6000; T.now = 'pensando el siguiente paso'; T.idleAt = 0; paint(); }
  /* una pregunta sencilla y accesible (dos botones); sin respuesta en `ms`, vale `fallback` */
  function ask(title, text, yes, no, ms, fallback) {
    return new Promise(function (resolve) {
      css();
      var back = doc.createElement('div'); back.id = 'pctAsk';
      back.innerHTML = '<div class="pct-card" role="alertdialog" aria-modal="true" aria-labelledby="pctAskT" aria-describedby="pctAskD"><h4 id="pctAskT"></h4><p id="pctAskD"></p><div class="pct-row"><button type="button" class="pct-no"></button><button type="button" class="pct-yes"></button></div></div>';
      back.querySelector('#pctAskT').textContent = title; back.querySelector('#pctAskD').textContent = text;
      var bn = back.querySelector('.pct-no'), by = back.querySelector('.pct-yes'); bn.textContent = no; by.textContent = yes;
      doc.body.appendChild(back);
      var done = false, t = setTimeout(function () { fin(fallback); }, ms || 120000);
      function fin(v) { if (done) return; done = true; clearTimeout(t); doc.removeEventListener('keydown', onKey, true); try { back.remove(); } catch (e) {} resolve(v); }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fin(false); } }
      bn.onclick = function () { fin(false); }; by.onclick = function () { fin(true); };
      doc.addEventListener('keydown', onKey, true);
      try { bn.focus(); } catch (e) {}
    });
  }
  /** Antes de cada acción: ¿la ejecuto? Si lleva varias veces igual con la pantalla casi igual, se PREGUNTA.
   *  → { ok:true } · { ok:false, stop:true, message } (el usuario dijo que no, o no contestó) */
  async function note(name, args) {
    var r = T.det.note(name, args || {});
    if (!r.ask) return { ok: true, n: r.n };
    T.now = 'esperando tu respuesta'; paint();
    var go = await ask('El agente está repitiendo lo mismo',
      'Va a ' + String(r.what).slice(0, 160) + ' por ' + r.n + '.ª vez' + (r.looked ? ', y la pantalla apenas ha cambiado desde la primera.' : ' seguida, sin haber mirado la pantalla entre medias.') + ' ¿Le dejo seguir?',
      'Sí, que siga', 'No, parar', 120000, false);
    if (go) { T.det.forgive(name, args || {}); return { ok: true, n: 0, asked: true }; }
    return { ok: false, stop: true, n: r.n, message: 'NO ejecutada: ibas a repetir por ' + r.n + '.ª vez la misma acción con la pantalla casi igual y el usuario ha dicho que pares (o no ha contestado). No la repitas. Explica qué intentabas y pregunta cómo seguir.' };
  }
  async function pace(name) {
    T.now = doing(name); paint();
    var w = waitMs(name, T.last, Date.now(), profile());
    if (w > 0) await sleep(w);
  }
  function done(name) { T.last = { at: Date.now(), acting: ACTING.test(name) }; }
  function shrink(dataUrl, edge) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        try {
          var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height, f = fit(w, h, edge || SHOT_EDGE);
          var c = doc.createElement('canvas'); c.width = f.iw; c.height = f.ih;
          c.getContext('2d').drawImage(img, 0, 0, f.iw, f.ih);
          /* miniatura en grises (24×14): para saber si la pantalla «apenas ha cambiado» entre dos capturas */
          var thumb = null;
          try { var tc = doc.createElement('canvas'); tc.width = 24; tc.height = 14; var tg = tc.getContext('2d', { willReadFrequently: true }); tg.drawImage(img, 0, 0, 24, 14); var px = tg.getImageData(0, 0, 24, 14).data; thumb = []; for (var i = 0; i < px.length; i += 4) thumb.push(Math.round(px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114)); } catch (e2) { thumb = null; }
          resolve({ dataUrl: c.toDataURL('image/jpeg', 0.86), w: w, h: h, iw: f.iw, ih: f.ih, thumb: thumb });
        } catch (e) { reject(e); }
      };
      img.onerror = function () { reject(new Error('la captura no es una imagen válida')); };
      img.src = dataUrl;
    });
  }
  /** Una captura nueva: se apunta su tamaño real (el que dice el Puente o, si es antiguo, el de la propia imagen) y el reducido. */
  function onShot(res, sh) {
    var w = (res && res.width > 0) ? res.width : sh.w, h = (res && res.height > 0) ? res.height : sh.h;
    T.scr = { w: w, h: h, iw: sh.iw, ih: sh.ih, ox: (res && +res.origin_x) || 0, oy: (res && +res.origin_y) || 0 };
    T.scr.same = T.det.seen(sh.thumb);   /* ¿la pantalla es «la misma» que en la captura anterior? */
    return T.scr;
  }
  function map(name, args) { return mapArgs(name, args, T.scr); }
  var wd = null;
  function watchdog() {
    if (wd) return;
    wd = setInterval(function () {
      if (!T.active) { clearInterval(wd); wd = null; return; }
      var busy = false; try { busy = !!(T.busy && T.busy()); } catch (e) {}
      if (busy || T.exec || Date.now() < T.grace) { T.idleAt = 0; return; }
      if (!T.idleAt) T.idleAt = Date.now(); else if (Date.now() - T.idleAt > 6000) end('inactiva');   /* la tarea murió por otro camino (error de red, cierre): la barra no se queda colgada */
    }, 1500);
  }
  root.addEventListener('bytgon-pc-halt', function () { if (T.active && !T.stopped) { T.stopped = true; T.now = ''; paint(); setTimeout(function () { if (T.stopped) end('parado'); }, 6000); } });

  var api = { enter: enter, shouldStop: shouldStop, stop: stop, end: end, round: round, note: note, pace: pace, done: done, shrink: shrink, onShot: onShot, map: map,
    working: function (label) { T.now = label || ''; paint(); },
    state: function () { return { active: T.active, round: T.round, max: T.max, stopped: T.stopped, screen: T.scr, profile: profile() }; },
    setPace: function (p) { try { if (p === 'lento') root.localStorage.setItem(LS_PACE, 'lento'); else root.localStorage.removeItem(LS_PACE); } catch (e) {} },
    core: core };
  for (var k in core) if (!(k in api)) api[k] = core[k];
  return api;
});

export default module.exports;
