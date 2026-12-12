/* assets/pc-control.js — Bytgon v153 · 🖥 CONTROL DEL PC LOCAL
 * v156: rediseño UI día/noche — tokens de tema (día por defecto, noche bajo
 *       html[data-bytheme=night]), contraste WCAG AA, foco visible, switch
 *       accesible por teclado, diálogo con Escape, reduced-motion.
 * v157: convive con el ESCRITORIO Mac del admin (admin-desk.js): si el panel
 *       flota como ventana libre (clase adk-float), clic-fuera y Escape no lo
 *       cierran; nuevo BytgonPCControl.closePanel() para el semáforo 🔴.
 * v224: «Parar» corta de verdad (aborta la petición y manda /stop al Puente), cada acción lleva identificador (un reintento no
 *       repite el clic), no se llama a 127.0.0.1 al cargar si nunca se emparejó, y el panel da la descarga del Puente.
 * v158: MANO HUMANA en el Puente (mouse_drag/down/up/scroll, key_down/up):
 *       el traspaso ^(sys_) ya las cubre; aquí solo se amplía execTimeout para
 *       que un trazo largo (duration_ms) no aborte por timeout del panel.
 * ============================================================================
 * El lado del PANEL para que Bytgon maneje TU ordenador (abrir apps, ejecutar
 * comandos, ver/cerrar procesos, archivos de todo el disco, capturas de
 * pantalla, ratón y teclado). Habla con el «Puente Local» (bytgon-bridge.js)
 * que corre en tu PC en http://127.0.0.1:8765.
 *
 * CIRCUITO (idéntico patrón que v152, reutilizado):
 *   1. admin.html envía en cada turno `pc_control:{connected,os,caps,apps}`.
 *   2. api/admin-ai.js declara las herramientas sys_* SOLO si el puente está
 *      conectado, y cuando el modelo llama a una, termina el turno limpio con
 *      pc_pending (mismo traspaso que las carpetas).
 *   3. admin.html enruta sys_* aquí → BytgonPCControl.exec() → relay al puente.
 *
 * SEGURIDAD:
 *   · El puente solo escucha en tu PC y exige un token secreto.
 *   · Aquí hay una PUERTA DE CONFIRMACIÓN: comandos destructivos y la primera
 *     vez que se abre/maneja una app nueva piden tu clic. (Modo «confirmar lo
 *     peligroso» por defecto; puedes pasar a autonomía total.)
 *   · Botón PARAR que corta el acceso al instante.
 *
 * 100% aditivo: sin puente conectado, el chat funciona igual que siempre.
 * ========================================================================== */
(function () {
  'use strict';
  if (window.BytgonPCControl) return;

  var BRIDGE = 'http://127.0.0.1:8765';
  var LS_TOKEN = 'bytgon_bridge_token';
  var LS_AUTON = 'bytgon_bridge_autonomy';   // '1' = autonomía total
  var LS_APPS = 'bytgon_bridge_apps';        // apps ya autorizadas (JSON array)

  var state = {
    present: false,     // el puente responde a /ping
    connected: false,   // tenemos token válido
    os: null,
    caps: null,
    host: null,
    stopped: false,     // el usuario pulsó PARAR esta sesión
    version: null,      // v224 · versión del Puente (el de antes de la 224 no sabe pararse a mitad de una acción)
    features: null
  };
  var BRIDGE_MIN = 224;
  var inflight = [];      // v224 · peticiones al Puente en curso (para poder cortarlas)
  var haltedAt = 0;

  function toast(m, k) { try { if (window.toast) return window.toast(m, k); } catch (e) {} try { console.log('[BytgonPC-Control]', m); } catch (e) {} }
  function getToken() { try { return localStorage.getItem(LS_TOKEN) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { t ? localStorage.setItem(LS_TOKEN, t) : localStorage.removeItem(LS_TOKEN); } catch (e) {} }
  function autonomy() { try { return localStorage.getItem(LS_AUTON) === '1'; } catch (e) { return false; } }
  function setAutonomy(v) { try { v ? localStorage.setItem(LS_AUTON, '1') : localStorage.removeItem(LS_AUTON); } catch (e) {} }
  function authedApps() { try { return JSON.parse(localStorage.getItem(LS_APPS) || '[]'); } catch (e) { return []; } }
  function rememberApp(a) { try { var l = authedApps(); if (l.indexOf(a) < 0) { l.push(a); localStorage.setItem(LS_APPS, JSON.stringify(l.slice(-100))); } } catch (e) {} }

  /* ─────────────────────── llamadas al puente ─────────────────────── */
  function bridgeFetch(pathname, opts, timeoutMs) {
    opts = opts || {};
    var ctrl = ('AbortController' in window) ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, timeoutMs || 20000) : null;
    if (ctrl && !opts.keep) inflight.push(ctrl);
    function drop() { var i = inflight.indexOf(ctrl); if (i >= 0) inflight.splice(i, 1); }
    var init = { method: opts.method || 'POST', signal: ctrl ? ctrl.signal : undefined,
      headers: { 'Content-Type': 'application/json' } };
    if (opts.token) init.headers['x-bytgon-bridge'] = opts.token;
    if (opts.body != null) init.body = JSON.stringify(opts.body);
    return fetch(BRIDGE + pathname, init)
      .then(function (r) { if (t) clearTimeout(t); drop(); return r.json().then(function (j) { return { status: r.status, json: j }; }); })
      .catch(function (e) { if (t) clearTimeout(t); drop(); throw e; });
  }

  function ping() {
    return bridgeFetch('/ping', { method: 'POST', body: {} }, 3500)
      .then(function (r) { state.present = !!(r.json && r.json.ok); if (r.json && r.json.os) state.os = r.json.os; if (r.json && r.json.host) state.host = r.json.host; return state.present; })   /* v224 · el Puente nuevo no lo dice sin código: se conserva lo de /hello */
      .catch(function () { state.present = false; return false; });
  }

  function hello() {
    var tok = getToken();
    if (!tok) { state.connected = false; return Promise.resolve(false); }
    return bridgeFetch('/hello', { method: 'POST', token: tok, body: {} }, 5000)
      .then(function (r) {
        if (r.status === 200 && r.json && r.json.ok) {
          state.connected = true; state.os = r.json.os; state.caps = r.json.caps; state.host = r.json.host;
          state.version = parseInt(r.json.version, 10) || null; state.features = r.json.features || null;
          return true;
        }
        if (r.status === 401) { state.connected = false; } // token viejo
        return false;
      })
      .catch(function () { state.connected = false; return false; });
  }

  /* emparejar: por PIN (cómodo, 10 min) o pegando el token completo */
  function claimByPin(pin) {
    return bridgeFetch('/claim', { method: 'POST', body: { pin: pin } }, 6000)
      .then(function (r) {
        if (r.status === 200 && r.json && r.json.token) { setToken(r.json.token); state.connected = true; state.caps = r.json.caps; return { ok: true }; }
        return { ok: false, error: (r.json && r.json.error) || 'No se pudo emparejar.' };
      })
      .catch(function () { return { ok: false, error: 'No veo el Puente Local. ¿Está abierto en tu PC?' }; });
  }
  function claimByToken(tok) {
    setToken(tok);
    return hello().then(function (ok) { if (!ok) { setToken(''); return { ok: false, error: 'Ese código no funcionó (¿puente cerrado o código incompleto?).' }; } return { ok: true }; });
  }

  function disconnect() { setToken(''); state.connected = false; state.caps = null; pintarBoton(); toast('Puente Local desvinculado de este navegador.', 'ok'); }
  /* v224 · CORTAR AHORA: aborta lo que el panel esté esperando del Puente y le manda /stop (mata la acción en curso, suelta botones
     y teclas, vacía su cola). No desactiva el control: solo corta. Devuelve una promesa con lo que dijo el Puente. */
  function halt() {
    haltedAt = Date.now();
    var list = inflight.slice(); inflight = [];
    for (var i = 0; i < list.length; i++) { try { list[i].abort(); } catch (e) {} }
    try { window.dispatchEvent(new CustomEvent('bytgon-pc-halt')); } catch (e) {}
    var tok = getToken(); if (!tok) return Promise.resolve({ ok: false });
    return bridgeFetch('/stop', { method: 'POST', token: tok, body: {}, keep: true }, 6000)
      .then(function (r) { return (r && r.json) || { ok: false }; })
      .catch(function () { return { ok: false }; });
  }
  function stopNow() { state.stopped = true; halt(); toast('⏹ Control del PC DETENIDO. He cortado lo que estuviera haciendo; el agente no puede tocar tu ordenador hasta que reactives.', 'warn'); pintarBoton(); pintarPanel(); }
  function resume() { state.stopped = false; toast('▶ Control del PC reactivado.', 'ok'); pintarBoton(); pintarPanel(); }

  /* ───────────── clasificación de peligro (puerta de confirmación) ───────── */
  var DANGER_RX = [
    /\brm\s+-[a-z]*r/i, /\brmdir\b/i, /\bdel\s+\/[sq]/i, /\brd\s+\/s/i, /Remove-Item/i,
    /\bformat\b/i, /\bmkfs\b/i, /\bdd\b.*of=/i, /\bshutdown\b/i, /\breboot\b/i, /\bkill(all)?\b/i,
    /\btaskkill\b/i, /\breg\s+delete/i, /\bnet\s+user\b/i, /\bdiskpart\b/i, />\s*\/dev\//i,
    /\bchmod\s+-R/i, /\bchown\s+-R/i, /\bgit\s+push\b.*--force/i, /\bnpm\s+publish\b/i, /\bcurl\b[^\n|]*\|\s*(sh|bash)/i
  ];
  function needsConfirm(name, args) {
    if (autonomy()) return null;                 // autonomía total → nunca pregunta
    if (name === 'sys_run') {
      var c = String(args.command || '');
      for (var i = 0; i < DANGER_RX.length; i++) if (DANGER_RX[i].test(c)) return 'Comando potencialmente destructivo:\n\n' + c;
    }
    if (name === 'sys_close_app') return 'Cerrar: ' + (args.name || ('proceso ' + args.pid));
    if (name === 'sys_fs' && (args.op === 'delete' || args.op === 'move')) return (args.op === 'delete' ? 'Borrar' : 'Mover') + ': ' + (args.path || '');
    if (name === 'sys_open_app') {
      var app = String(args.app || '');
      if (authedApps().indexOf(app) < 0) return 'Abrir por primera vez la app:\n\n' + app;
    }
    return null;
  }

  function confirmDialog(text) {
    return new Promise(function (resolve) {
      css();
      var back = document.createElement('div');
      back.id = 'pccBack';
      back.innerHTML =
        BytgonEmoji.html('<div class="pcc-dcard" role="dialog" aria-modal="true" aria-label="Confirmar una acción en tu PC">' +
          '<div class="pcc-dtitle"><span class="bfi bfi-ln" aria-hidden="true" data-bi="volume-2"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-volume-2"/></svg></span> El agente quiere hacer esto en tu PC</div>' +
          '<pre>' + escapeH(text) + '</pre>' +
          '<div class="pcc-drow">' +
            '<button type="button" class="pcc-b p" data-a="ok">Permitir</button>' +
            '<button type="button" class="pcc-b g" data-a="no">No hacerlo</button>' +
            '<label class="pcc-dalways"><input type="checkbox" data-a="always"/> Permitir todo sin preguntar</label>' +
          '</div>' +
        '</div>');
      document.body.appendChild(back);
      function done(v, always) { if (always) setAutonomy(true); try { back.remove(); } catch (e) {} document.removeEventListener('keydown', onKey, true); resolve(v); }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false, false); } }
      back.querySelector('[data-a="ok"]').onclick = function () { done(true, back.querySelector('[data-a="always"]').checked); };
      back.querySelector('[data-a="no"]').onclick = function () { done(false, false); };
      back.addEventListener('mousedown', function (e) { if (e.target === back) done(false, false); });
      document.addEventListener('keydown', onKey, true);
      try { back.querySelector('[data-a="no"]').focus(); } catch (e) {}
    });
  }

  /* ─────────────────────── ejecutar una herramienta sys_* ─────────────────── */
  function exec(name, args) {
    args = args || {};
    /* offline:true → el panel NO debe auto-continuar en bucle: no hay puente
       que responda, así que el agente debe parar y avisar al usuario. */
    if (state.stopped) return Promise.resolve({ error: 'El usuario tiene el Control del PC DETENIDO (botón ⏹). Pídele que lo reactive para continuar.', offline: true });
    var tok = getToken();
    if (!tok) return Promise.resolve({ error: 'No hay Puente Local conectado. El usuario debe abrir bytgon-bridge en su PC y conectarlo desde el botón 🖥 Control del PC.', offline: true });
    var action = name.replace(/^sys_/, '');
    if (action === 'run') action = 'exec';   /* v224 · la herramienta se llama sys_run y el Puente la conoce como «exec»: antes respondía «Acción desconocida: run» */

    var gate = needsConfirm(name, args);
    var pre = gate ? confirmDialog(gate) : Promise.resolve(true);
    return pre.then(function (okGo) {
      if (!okGo) return { error: 'El usuario NO autorizó esta acción concreta. No la repitas; sigue con el resto o pregúntale.' , denied: true };
      if (name === 'sys_open_app' && args.app) rememberApp(String(args.app));
      try { LA_note('🖥 ' + action + (args.command ? ': ' + String(args.command).slice(0, 80) : (args.app ? ': ' + args.app : ''))); } catch (e) {}
      var actId = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);   /* v224 · el Puente no repite una acción con el mismo id */
      return bridgeFetch('/act', { method: 'POST', token: tok, body: { action: action, args: args, id: actId } }, execTimeout(action, args))
        .then(function (r) {
          if (r.status === 401) { state.connected = false; setToken(''); pintarBoton(); return { error: 'El Puente rechazó el token (¿se reinició con otro código?). Reconecta desde 🖥 Control del PC.', offline: true }; }
          return (r.json && r.json.result) || { error: 'Respuesta vacía del puente.' };
        })
        .catch(function (e) {
          if (haltedAt && Date.now() - haltedAt < 8000) return { error: 'Detenido por el usuario: esta acción se cortó. No la repitas; espera instrucciones.', stopped: true };   /* v224 */
          /* v154 — el puente no respondió: comprueba si sigue vivo y refléjalo
             en la UI (evita una lluvia de errores si se cerró su ventana). */
          ping().then(function (alive) { if (!alive) { state.connected = false; try { pintarBoton(); pintarPanel(); } catch (x) {} } });
          return { error: 'No pude hablar con el Puente Local (' + ((e && e.message) || e) + '). Si cerraste su ventana, vuelve a abrir bytgon-bridge en el PC y reconéctalo desde 🖥 Control del PC.', offline: true };
        });
    });
  }
  function execTimeout(action, args) {
    if (action === 'exec' || action === 'screenshot') return 190000;
    /* v158 — un arrastre/trazo con duración: el Puente espera hasta
       duration_ms + 20s; damos margen de sobra para que el panel no aborte. */
    if (action === 'mouse_drag') return Math.min(210000, (parseInt(args && args.duration_ms, 10) || 400) + 45000);
    return 30000;
  }
  function LA_note(t) { try { window.LA && LA.notice && LA.notice(t); } catch (e) {} }

  /* ─────────────────────── info para el agente / payload ──────────────────── */
  function statusForAgent() {
    if (!state.connected || state.stopped) return undefined;
    return { connected: true, os: state.os || null, caps: state.caps || {}, apps: authedApps().slice(-40), autonomy: autonomy(), bridge: state.version || null };
  }

  /* ══════════════════════════════ INTERFAZ ══════════════════════════════ */
  function css() {
    if (document.getElementById('bytgonPcCtrlCss')) return;
    var st = document.createElement('style'); st.id = 'bytgonPcCtrlCss';
    st.textContent =
      /* ══ v156 · Sistema de diseño día/noche — tokens (DÍA por defecto,
         NOCHE bajo html[data-bytheme=night], el patrón de la casa).
         Antes se usaban var(--text)/var(--line) que NO existen en admin.html
         (la casa define --ink/--border) → en modo día el texto caía al
         respaldo nocturno #e9eff8 sobre panel blanco = ilegible. ══ */
      '#pccPanel,#pccBack{' +
        '--pcu-line:rgba(96,130,180,.30);--pcu-line-soft:rgba(96,130,180,.18);' +
        '--pcu-box:#F7FAFE;--pcu-field:#F2F7FD;--pcu-field-line:#B9CFE8;' +
        '--pcu-code-bg:#EAF3FC;--pcu-code-tx:#0E63B8;' +
        '--pcu-focus:#0E63B8;--pcu-ring:rgba(14,99,184,.20);' +
        '--pcu-btn2-tx:#33587E;--pcu-btn2-line:#8FAECB;--pcu-btn2-hov:#EAF3FC;' +
        '--pcu-ok-dot:#1D9E57;--pcu-ok-ring:rgba(29,158,87,.20);' +
        '--pcu-danger:#CE2F39;--pcu-danger-hov:#B52833;--pcu-danger-ring:rgba(206,47,57,.18);' +
        '--pcu-safe-bg:#E9F7EF;--pcu-safe-line:#A5D9B9;--pcu-safe-tx:#14532D;--pcu-safe-sub:#1D6B3D;' +
        '--pcu-auto-bg:#FFF6D6;--pcu-auto-line:#E2C662;--pcu-auto-tx:#6B4D00;--pcu-auto-sub:#7A5800;' +
        '--pcu-acc-line:rgba(146,110,0,.35);--pcu-sw-off:#64748B;' +
        '--pcu-shadow:0 18px 48px rgba(15,33,54,.20);--pcu-border:rgba(30,60,110,.16)}' +
      'html[data-bytheme="night"] #pccPanel,html[data-bytheme="night"] #pccBack{' +
        '--pcu-line:rgba(120,160,255,.26);--pcu-line-soft:rgba(120,160,255,.15);' +
        '--pcu-box:rgba(120,165,255,.06);--pcu-field:#0A1120;--pcu-field-line:#2C3B58;' +
        '--pcu-code-bg:#0A1120;--pcu-code-tx:#9CC4FF;' +
        '--pcu-focus:#7FB8FF;--pcu-ring:rgba(127,184,255,.25);' +
        '--pcu-btn2-tx:#AFC1DC;--pcu-btn2-line:#33456A;--pcu-btn2-hov:rgba(120,165,255,.10);' +
        '--pcu-ok-dot:#3AD07A;--pcu-ok-ring:rgba(58,208,122,.22);' +
        '--pcu-danger:#D93440;--pcu-danger-hov:#C02A35;--pcu-danger-ring:rgba(217,52,64,.25);' +
        '--pcu-safe-bg:rgba(58,208,122,.10);--pcu-safe-line:rgba(58,208,122,.45);--pcu-safe-tx:#BFF3D6;--pcu-safe-sub:#9FE4BE;' +
        '--pcu-auto-bg:rgba(255,218,64,.12);--pcu-auto-line:rgba(255,218,64,.55);--pcu-auto-tx:#FFE79A;--pcu-auto-sub:#EFD98F;' +
        '--pcu-acc-line:transparent;--pcu-sw-off:#2C3B58;' +
        '--pcu-shadow:0 24px 70px rgba(0,0,0,.55);--pcu-border:rgba(120,160,255,.20)}' +
      /* ── botón del composer: puntito de estado ── */
      '#ccPcCtrl{position:relative}' +
      '#ccPcCtrl .pcc-dot{position:absolute;top:3px;right:3px;width:10px;height:10px;border-radius:50%;background:#1D9E57;display:none;box-shadow:0 0 0 2px var(--panel,#fff)}' +
      '#ccPcCtrl .pcc-dot.stop{background:#CE2F39}' +
      '#ccPcCtrl .pcc-dot.auto{background:#B37E00}' +
      'html[data-bytheme="night"] #ccPcCtrl .pcc-dot{background:#3AD07A}' +
      'html[data-bytheme="night"] #ccPcCtrl .pcc-dot.stop{background:#FF5D5D}' +
      'html[data-bytheme="night"] #ccPcCtrl .pcc-dot.auto{background:#FFDA40}' +
      /* ── panel ── */
      '#pccPanel{position:fixed;z-index:99990;width:min(430px,94vw);max-height:min(82vh,700px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--panel,#fff);border:1px solid var(--pcu-border);border-radius:16px;box-shadow:var(--pcu-shadow);padding:18px;font-size:13.5px;line-height:1.55;color:var(--ink,#16324F);animation:pccIn .16s ease-out}' +
      '#pccPanel h4{margin:0 0 12px;font-size:15.5px;font-weight:800;letter-spacing:.01em;display:flex;align-items:center;gap:9px;padding-bottom:10px;border-bottom:1px solid var(--pcu-line-soft)}' +
      '#pccPanel .pcc-desc{color:var(--muted,#4A6B8C);font-size:12.6px;line-height:1.6;margin-bottom:12px}' +
      '#pccPanel .pcc-desc b{color:var(--ink,#16324F)}' +
      '#pccPanel .pcc-box{background:var(--pcu-box);border:1px solid var(--pcu-line-soft);border-radius:12px;padding:12px 14px;margin-bottom:10px;font-size:12.8px;line-height:1.6}' +
      '#pccPanel .pcc-st{font-weight:700;font-size:13.5px;display:flex;align-items:center;gap:8px}' +
      '#pccPanel .pcc-live{width:10px;height:10px;border-radius:50%;background:var(--pcu-ok-dot);box-shadow:0 0 0 3px var(--pcu-ok-ring);flex:0 0 auto}' +
      '#pccPanel .pcc-live.stop{background:var(--pcu-danger);box-shadow:0 0 0 3px var(--pcu-danger-ring)}' +
      '#pccPanel .pcc-cap{font-size:12px;color:var(--muted,#4A6B8C);margin-top:6px;line-height:1.5}' +
      '#pccPanel input[type=text]{width:100%;box-sizing:border-box;background:var(--pcu-field);border:1px solid var(--pcu-field-line);border-radius:10px;color:var(--ink,#16324F);padding:11px 12px;font:inherit;font-size:13.5px;margin-top:8px;transition:border-color .12s,box-shadow .12s}' +
      '#pccPanel input[type=text]::placeholder{color:var(--muted,#4A6B8C)}' +
      '#pccPanel input[type=text]:focus{outline:none;border-color:var(--pcu-focus);box-shadow:0 0 0 3px var(--pcu-ring)}' +
      /* ── botones ── */
      '#pccPanel .pcc-b,#pccBack .pcc-b{font:inherit;font-size:13.5px;font-weight:700;border-radius:11px;padding:10px 16px;min-height:40px;cursor:pointer;border:0;display:inline-flex;align-items:center;justify-content:center;gap:7px;transition:background .12s,border-color .12s,color .12s,transform .06s;-webkit-tap-highlight-color:transparent}' +
      '#pccPanel .pcc-b:active,#pccBack .pcc-b:active{transform:translateY(1px)}' +
      '#pccPanel .pcc-b.p,#pccBack .pcc-b.p{background:#FFDA40;color:#0c0d0d;border:1px solid var(--pcu-acc-line)}' +
      '#pccPanel .pcc-b.p:hover,#pccBack .pcc-b.p:hover{background:#FFE875}' +
      '#pccPanel .pcc-b.g,#pccBack .pcc-b.g{background:transparent;color:var(--pcu-btn2-tx);border:1px solid var(--pcu-btn2-line)}' +
      '#pccPanel .pcc-b.g:hover,#pccBack .pcc-b.g:hover{background:var(--pcu-btn2-hov);color:var(--ink,#16324F)}' +
      '#pccPanel .pcc-b.stop{background:var(--pcu-danger);color:#fff;width:100%;margin-top:2px;letter-spacing:.01em}' +
      '#pccPanel .pcc-b.stop:hover{background:var(--pcu-danger-hov)}' +
      '#pccPanel button:focus-visible,#pccBack button:focus-visible,#pccBack input:focus-visible,#pccPanel input[type=text]:focus-visible{outline:2px solid var(--pcu-focus);outline-offset:2px}' +
      '#pccPanel .pcc-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px}' +
      '#pccPanel .pcc-foot{margin-top:12px;padding-top:10px;border-top:1px solid var(--pcu-line-soft);font-size:11.6px;color:var(--muted,#4A6B8C);line-height:1.55}' +
      '#pccPanel code{background:var(--pcu-code-bg);border:1px solid var(--pcu-line-soft);border-radius:6px;padding:2px 6px;font-size:12px;color:var(--pcu-code-tx)}' +
      /* ── indicador de MODO grande y claro ── */
      '#pccPanel .pcc-mode{border-radius:12px;padding:11px 13px;margin-bottom:10px;font-size:12.8px;line-height:1.55;border:1px solid}' +
      '#pccPanel .pcc-mode.safe{background:var(--pcu-safe-bg);border-color:var(--pcu-safe-line);color:var(--pcu-safe-tx)}' +
      '#pccPanel .pcc-mode.auto{background:var(--pcu-auto-bg);border-color:var(--pcu-auto-line);color:var(--pcu-auto-tx)}' +
      '#pccPanel .pcc-mode b{font-weight:800}' +
      '#pccPanel .pcc-mode a,#pccPanel .pcc-box a{color:inherit;font-weight:700;text-decoration:underline;text-underline-offset:2px}' +
      '#pccPanel .pcc-mode .pcc-sub{display:block;margin-top:4px;font-size:11.6px;font-weight:400}' +
      '#pccPanel .pcc-mode.safe .pcc-sub{color:var(--pcu-safe-sub)}' +
      '#pccPanel .pcc-mode.auto .pcc-sub{color:var(--pcu-auto-sub)}' +
      /* ── interruptor accesible (checkbox enfocable + anillo de foco) ── */
      '#pccPanel .pcc-toggle{display:flex;align-items:center;gap:11px;font-size:13px;font-weight:600;color:var(--ink,#16324F);margin-top:12px;padding:11px 13px;border:1px solid var(--pcu-line-soft);border-radius:12px;background:var(--pcu-box);cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent;line-height:1.45}' +
      '#pccPanel .pcc-toggle .pcc-hint{display:block;font-size:11.6px;font-weight:400;color:var(--muted,#4A6B8C);margin-top:2px}' +
      '#pccPanel .pcc-toggle input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}' +
      '#pccPanel .pcc-toggle input:focus-visible~.pcc-sw{outline:2px solid var(--pcu-focus);outline-offset:2px}' +
      '#pccPanel .pcc-sw{position:relative;width:44px;height:24px;flex:0 0 auto;border-radius:24px;background:var(--pcu-sw-off);border:1px solid var(--pcu-line);box-sizing:border-box;transition:background .15s,border-color .15s;display:inline-block}' +
      '#pccPanel .pcc-sw.on{background:#FFDA40;border-color:var(--pcu-acc-line)}' +
      '#pccPanel .pcc-sw::after{content:"";position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:transform .15s}' +
      '#pccPanel .pcc-sw.on::after{transform:translateX(20px)}' +
      /* ── diálogo de confirmación ── */
      '#pccBack{position:fixed;inset:0;z-index:2147483646;background:rgba(31,52,84,.45);-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);display:flex;align-items:center;justify-content:center;padding:20px;font:13.5px/1.55 system-ui,sans-serif}' +
      'html[data-bytheme="night"] #pccBack{background:rgba(4,8,18,.62)}' +
      '#pccBack .pcc-dcard{max-width:480px;width:100%;background:var(--panel,#fff);border:1px solid var(--pcu-border);border-radius:16px;padding:20px 22px;color:var(--ink,#16324F);box-shadow:var(--pcu-shadow);animation:pccIn .16s ease-out}' +
      '#pccBack .pcc-dtitle{font-size:15px;font-weight:800;margin-bottom:10px;display:flex;align-items:center;gap:8px}' +
      '#pccBack pre{white-space:pre-wrap;word-break:break-word;background:var(--pcu-field);border:1px solid var(--pcu-field-line);border-radius:10px;padding:12px;font-size:12.5px;line-height:1.5;max-height:220px;overflow:auto;color:var(--ink,#16324F);margin:0}' +
      '#pccBack .pcc-drow{display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;align-items:center}' +
      '#pccBack .pcc-dalways{margin-left:auto;display:flex;align-items:center;gap:7px;font-size:11.8px;color:var(--muted,#4A6B8C);cursor:pointer;user-select:none}' +
      '#pccBack .pcc-dalways input{width:15px;height:15px;accent-color:#FFDA40;margin:0}' +
      /* ── movimiento (con respeto a reduced-motion) ── */
      '@keyframes pccIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}' +
      '@media (prefers-reduced-motion:reduce){#pccPanel,#pccBack .pcc-dcard{animation:none}#pccPanel *,#pccBack *{transition:none!important}}';
    document.head.appendChild(st);
  }

  function pintarBoton() {
    var b = document.getElementById('ccPcCtrl'); if (!b) return;
    var dot = b.querySelector('.pcc-dot');
    var auton = autonomy();
    if (dot) {
      /* verde = seguro · ámbar = autonomía total · rojo = detenido */
      dot.className = 'pcc-dot' + (state.stopped ? ' stop' : (auton && state.connected ? ' auto' : ''));
      dot.style.display = state.connected ? 'block' : 'none';
    }
    b.title = BytgonEmoji.text(state.connected
      ? ('Control del PC ' + (state.stopped ? '· ⏹ DETENIDO' : '· activo (' + (state.os || '') + (auton ? ' · autonomía total' : ' · modo seguro') + ')') + ' — el agente puede manejar tu ordenador. Clic para gestionar.')
      : (state.present ? 'Puente Local detectado — clic para conectarlo y dar a Bytgon el control de tu PC.'
        : 'Control del PC — clic para activarlo (necesita abrir el Puente Local en tu ordenador).'));
    try { b.setAttribute('aria-label', b.title); } catch (e) {}
  }

  function inyectarBoton() {
    if (document.getElementById('ccPcCtrl')) return true;
    var ref = document.getElementById('ccPcFolder') || document.getElementById('ccSearch');
    if (!ref || !ref.parentNode) return false;
    css();
    var b = document.createElement('button');
    b.className = 'cc-btn'; b.id = 'ccPcCtrl'; b.type = 'button';
    b.innerHTML = '<span class="bfi bfi-ln" style="font-size:1.85em" aria-hidden="true" data-bi="mouse-pointer-click"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-mouse-pointer-click"/></svg></span><span class="pcc-dot"></span>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); togglePanel(b); });
    ref.parentNode.insertBefore(b, ref);   // a la izquierda del botón de carpetas
    pintarBoton();
    try { console.log('[BytgonPC-Control] botón 🖥 Control del PC listo'); } catch (e) {}
    return true;
  }

  var abierto = false;
  function togglePanel(a) { if (abierto) cerrar(); else abrir(a); }
  function cerrar() { var p = document.getElementById('pccPanel'); if (p) p.remove(); abierto = false; document.removeEventListener('mousedown', fuera, true); document.removeEventListener('keydown', esc, true); }
  function fuera(e) { if (document.getElementById('pccBack')) return; var p = document.getElementById('pccPanel'); if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v157: ventana libre o en el dock */ if (p && !p.contains(e.target) && !e.target.closest('#ccPcCtrl')) cerrar(); }
  function esc(e) { if (document.getElementById('pccBack')) return; var p = document.getElementById('pccPanel'); if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v157: se cierra con su 🔴 */ if (e.key === 'Escape') cerrar(); }

  function abrir(anchor) {
    cerrar(); css();
    var p = document.createElement('div'); p.id = 'pccPanel'; p.setAttribute('role', 'dialog'); p.setAttribute('aria-label', 'Control del PC'); document.body.appendChild(p); abierto = true;
    pintarPanel();
    ping().then(function () { return state.connected ? true : hello(); }).then(function () { pintarPanel(); pintarBoton(); });
    var a = anchor || document.getElementById('ccPcCtrl');
    var rct = a ? a.getBoundingClientRect() : { left: 20, top: window.innerHeight - 80, bottom: window.innerHeight - 40 };
    var w = Math.min(430, window.innerWidth * 0.94);
    p.style.left = Math.max(8, Math.min(rct.left - 20, window.innerWidth - w - 8)) + 'px';
    var h = p.offsetHeight || 300, y = rct.top - h - 10;
    if (y < 8) y = Math.min(rct.bottom + 10, window.innerHeight - h - 8);
    p.style.top = Math.max(8, y) + 'px';
    setTimeout(function () { document.addEventListener('mousedown', fuera, true); document.addEventListener('keydown', esc, true); }, 0);
  }

  /* v224 · la descarga del Puente (los tres archivos se sirven desde tu propio Bytgon) */
  var DL = '<a href="/bytgon-bridge.cjs" download>bytgon-bridge.cjs</a> · <a href="/bytgon-bridge.bat" download>.bat (Windows)</a> · <a href="/bytgon-bridge.command" download>.command (Mac)</a>';
  function pintarPanel() {
    var p = document.getElementById('pccPanel'); if (!p) return;
    var html = '<h4><span class="bfi bfi-ln" aria-hidden="true" data-bi="mouse-pointer-click"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-mouse-pointer-click"/></svg></span> Control del PC</h4>';

    if (state.connected) {
      var caps = state.caps || {};
      var lista = ['shell', 'apps', 'fs', 'screenshot', 'mouse', 'keyboard', 'clipboard'].filter(function (k) { return caps[k]; });
      html += '<div class="pcc-box">' +
        '<div class="pcc-st"><span class="pcc-live' + (state.stopped ? ' stop' : '') + '" aria-hidden="true"></span> ' +
          (state.stopped ? 'Detenido por ti' : 'Conectado') + ' · ' + escapeH(state.os || '') + (state.host ? ' · ' + escapeH(state.host) : '') + '</div>' +
        '<div class="pcc-cap">Puede: ' + (lista.join(', ') || '—') + (caps.backend ? ' · backend ' + escapeH(caps.backend) : '') + (state.version ? ' · Puente v' + state.version : '') + '</div>' +
        '</div>';
      if (!state.version || state.version < BRIDGE_MIN) {
        html += '<div class="pcc-mode auto" id="pccOld"><b>Tu Puente es antiguo' + (state.version ? ' (v' + state.version + ')' : '') + '</b>' +
          '<span class="pcc-sub">Funciona, pero <b>no sabe pararse a mitad de una acción</b> ni decir el tamaño real de la pantalla (los clics pueden caer desviados). ' +
          'Descarga el nuevo, ciérralo y ábrelo otra vez: ' + DL + '</span></div>';
      }
      /* indicador de MODO — grande y claro (seguro vs autónomo) */
      var auton = autonomy();
      html += auton
        ? '<div class="pcc-mode auto"><b><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-zap"/></svg> Autonomía total ACTIVA</b> · máximo control' +
            '<span class="pcc-sub">El agente actúa en tu PC <b>sin pedirte permiso</b>. Aun así: los comandos catastróficos (formatear, borrar disco, apagar) siguen bloqueados y <b><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-square"/></svg> PARAR</b> corta al instante.</span></div>'
        : '<div class="pcc-mode safe"><b><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-shield"/></svg> Modo seguro</b> · te pido permiso' +
            '<span class="pcc-sub">Antes de lo peligroso (borrar, mover, cerrar apps, comandos destructivos o abrir una app nueva) te pediré un clic. Lo demás lo hace directo.</span></div>';
      html += state.stopped
        ? '<button type="button" class="pcc-b p" data-a="resume" style="width:100%"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-play"/></svg> Reactivar el control</button>'
        : '<button type="button" class="pcc-b stop" data-a="stop"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-square"/></svg> PARAR — cortar el control ahora</button>';
      html += '<label class="pcc-toggle"><input type="checkbox" data-a="auton" ' + (auton ? 'checked' : '') + '/><span class="pcc-sw' + (auton ? ' on' : '') + '" aria-hidden="true"></span><span>Autonomía total · máximo admin<span class="pcc-hint">sin preguntar antes de acciones peligrosas</span></span></label>';
      html += '<div class="pcc-row"><button type="button" class="pcc-b g" data-a="disc">Desvincular este navegador</button></div>';
      html += '<div class="pcc-foot">El agente maneja tu PC a través del Puente Local que corre en tu ordenador. Distínguelo del VPS: esto es tu máquina de verdad.</div>';
    } else if (state.present) {
      html += '<div class="pcc-desc"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> Veo el <b>Puente Local</b> abierto en tu PC. Conéctalo (una vez):</div>' +
        '<div class="pcc-box"><b>Rápido</b> — escribe el <b>PIN</b> que ves en la ventana del puente (vale 10 min):' +
          '<input type="text" id="pccPin" placeholder="PIN de 8 caracteres" autocomplete="off" aria-label="PIN del Puente Local"/>' +
          '<div class="pcc-row"><button type="button" class="pcc-b p" data-a="pin">Conectar con PIN</button></div>' +
        '</div>' +
        '<div class="pcc-box"><b>O pega el código completo</b> (vale siempre):' +
          '<input type="text" id="pccTok" placeholder="BYTGON-XXXX-XXXX-…" autocomplete="off" aria-label="Código completo del Puente Local"/>' +
          '<div class="pcc-row"><button type="button" class="pcc-b p" data-a="tok">Conectar con código</button></div>' +
        '</div>';
    } else {
      html += '<div class="pcc-desc">Para que Bytgon maneje tu ordenador necesitas abrir el <b>Puente Local</b> en tu PC (una sola vez por sesión de trabajo):</div>' +
        '<div class="pcc-box">' +
          '0. Descarga el Puente: ' + DL + '<br>' +
          '1. Ten <b>Node.js</b> instalado.<br>' +
          '2. Doble clic en <code>bytgon-bridge.bat</code> (Windows) o <code>bytgon-bridge.command</code> (mac).<br>' +
          '&nbsp;&nbsp;&nbsp;o en terminal: <code>node bytgon-bridge.js</code><br>' +
          '3. Vuelve aquí y pulsa <b>Buscar el puente</b>.' +
        '</div>' +
        '<div class="pcc-row"><button type="button" class="pcc-b p" data-a="scan">Buscar el puente</button></div>' +
        '<div class="pcc-foot">El Puente solo escucha en tu propia máquina (127.0.0.1) y exige un código secreto: ninguna web puede usarlo. Ciérralo cuando quieras y el acceso desaparece.</div>';
    }
    p.innerHTML = BytgonEmoji.html(html);

    bind(p, 'stop', function () { stopNow(); });
    bind(p, 'resume', function () { resume(); });
    bind(p, 'disc', function () { disconnect(); pintarPanel(); });
    bind(p, 'auton', function (el) { setAutonomy(el.checked); toast(el.checked ? '⚡ Autonomía total activada — el agente actuará sin preguntar (lo catastrófico sigue bloqueado).' : '🛡 Modo seguro — volveré a pedir permiso antes de lo peligroso.', 'ok'); pintarPanel(); pintarBoton(); }, 'change');
    bind(p, 'scan', function () { toast('Buscando el Puente Local…'); ping().then(function (ok) { if (ok) hello(); pintarPanel(); pintarBoton(); if (!ok) toast('No veo el puente. ¿Lo abriste en el PC?', 'warn'); }); });
    bind(p, 'pin', function () { var v = (p.querySelector('#pccPin') || {}).value || ''; claimByPin(v.trim()).then(function (r) { if (r.ok) { toast('🖥 Control del PC conectado.', 'ok'); hello().then(function () { pintarPanel(); pintarBoton(); }); } else toast(r.error, 'err'); }); });
    bind(p, 'tok', function () { var v = (p.querySelector('#pccTok') || {}).value || ''; claimByToken(v.trim()).then(function (r) { if (r.ok) { toast('🖥 Control del PC conectado.', 'ok'); pintarPanel(); pintarBoton(); } else toast(r.error, 'err'); }); });
  }
  function bind(root, act, fn, ev) { var el = root.querySelector('[data-a="' + act + '"]'); if (el) el[('on' + (ev || 'click'))] = function () { fn(el); }; }
  function escapeH(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ─────────────────────────────── arranque ─────────────────────────────── */
  function arrancar() {
    if (!inyectarBoton()) { var n = 0; var iv = setInterval(function () { if (inyectarBoton() || ++n > 120) clearInterval(iv); }, 1000); }
    setInterval(function () { if (!document.getElementById('ccPcCtrl')) inyectarBoton(); }, 4000);
    /* sondeo silencioso al cargar: si el puente ya está y tenemos token, quedamos conectados */
    /* v224 · solo si este navegador ya se emparejó alguna vez: quien no usa el control del PC no debe ver peticiones a su propia
       máquina (ni el aviso de «acceso a la red local» del navegador) por abrir el panel */
    if (getToken()) ping().then(function (ok) { if (ok) return hello(); }).then(function () { pintarBoton(); }).catch(function () {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();

  /* ─────────────────────────────── API pública ──────────────────────────── */
  window.BytgonPCControl = {
    exec: exec,
    statusForAgent: statusForAgent,
    isConnected: function () { return state.connected && !state.stopped; },
    autonomy: autonomy,          /* v155 — para que la auto-continuación corra más en modo autónomo */
    setAutonomy: function (v) { setAutonomy(v); try { pintarPanel(); pintarBoton(); } catch (e) {} },
    stop: stopNow,
    halt: halt,                  /* v224 — cortar ahora (sin desactivar el control) */
    bridgeVersion: function () { return state.version || null; },
    outdated: function () { return !!state.connected && (!state.version || state.version < BRIDGE_MIN); },
    resume: resume,
    openPanel: function () { abrir(); },
    closePanel: function () { cerrar(); }, /* v157: para el 🔴 del escritorio */
    ping: ping
  };
})();
