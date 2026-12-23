/* assets/admin-desk.js — Bytgon v200 (sobre v162/v183) · 🖥 ESCRITORIO MAC TOTAL DEL ADMIN
 * ============================================================================
 * v200 · VENTANAS QUE SE ORGANIZAN + MÓVIL COMO APP (encargo del 5-nov-2026: «las ventanas a veces se pisan o se
 * bloquean… cuando no hay espacio todo se organice… en móvil todo debe verse y funcionar como una app»):
 *   · SIEMPRE DENTRO DE LA PANTALLA: toda ventana se ajusta al viewport al abrir, al mover y al cambiar el tamaño del
 *     navegador (fit): ni asoma por debajo ni se queda fuera del alcance (clamps por tamaño real, no por «90 px»).
 *   · CASCADA AUTOMÁTICA: una ventana nueva no nace exactamente encima de otra (desplazamiento 28/28 px desde la última
 *     enfocada; vuelve al origen cuando no cabe). Dos ventanas con la misma posición guardada se separan solas.
 *   · ORGANIZAR: control «Ventanas» (abajo a la izquierda, solo cuando hay ventanas libres) con la lista de ventanas
 *     abiertas (clic = traer al frente), Cascada, Mosaico, Minimizar todas y Cerrar todas. AdminDesk.arrange('cascade'|'tile').
 *   · MAXIMIZAR / RESTAURAR en la barra de cada ventana (y se mantiene al redimensionar el navegador).
 *   · UNA SOLA CABECERA: si el contenido ya trae título y ✕ (Nexus), al flotar se ocultan los suyos (la barra manda).
 *   · ESC cierra la ventana libre enfocada (las que no gestionan Esc por su cuenta); títulos limpios (sin pastillas).
 *   · TELÉFONO (≤700 px): las ventanas son HOJAS a pantalla completa (sin arrastre ni asas de 6 px): barra fija con ✕ y
 *     minimizar; las minimizadas van a una fila de chips bajo la barra del chat (no a los bordes, tapando el texto); los
 *     apartados del sidebar NO se separan en ventana en el teléfono (sus minis se ocultan). Al girar o crecer la pantalla,
 *     las hojas vuelven a ser ventanas con su geometría.
 *   · TÁCTIL: botones de la barra de 34 px.
 * ============================================================================
 * v162 (sobre v161):
 *   · softMin del MODO DOCUMENTO: la hoja comparte elemento con el compositor
 *     del chat — minimizarla lo ocultaba y el chat se quedaba SIN INPUT.
 *     Ahora 🟡 = volver al chat (el texto se queda en el input) + icono
 *     lateral que REABRE la hoja. El compositor jamás se esconde, y los
 *     estados rotos guardados se auto-corrigen al cargar.
 *   · TERMINAL SIN FAB: fuera el botón flotante ⌨ (attach). La terminal vive
 *     como APARTADO del sidebar (plegable, montaje perezoso con el mismo
 *     getToken de Firebase) y se separa en ventana como cualquier apartado.
 *   · El AVATAR DEL DRAGÓN también se separa (asa: su placa de nombre; la
 *     imagen queda libre para el drop de PNGs y sus botones Evolucionar/Editar).
 * ============================================================================
 * Evolución a fondo del motor v157 (canon files-lab fldesk80 → admin). Qué
 * cambia en v161:
 *
 *   1) MODO MAC POR DEFECTO. Toda ventana adoptada NACE como ventana libre
 *      (arrastrable y redimensionable AL INSTANTE, sin tener que pulsar 🟢).
 *      El 🟢 (o doble-clic en la barra) la FIJA a su sitio clásico — «modo
 *      fijo opcional» — y se recuerda por ventana.
 *   2) TODAS LAS PANTALLAS. El escritorio ya no se apaga en móvil (<860px):
 *      funciona en cualquier tamaño, con zonas de resize más generosas al
 *      tacto y tamaños mínimos que caben en el viewport.
 *   3) DOCKS LATERALES. Las minimizadas ya no van a un dock inferior (que
 *      tapaba compositor y botones): sus iconos se pegan al LATERAL IZQUIERDO
 *      desde arriba hasta la MITAD de la pantalla, y siguen por el LATERAL
 *      DERECHO hasta su mitad. Si aún no caben, aparece un botón ➕N con
 *      panel al pasar el ratón (o tap en móvil) con el resto.
 *   4) SIDEBAR VIVO. Cada APARTADO del sidebar del chat (.cs-section) es una
 *      ventana: arrastra su cabecera para separarlo, muévelo, redimensiona,
 *      minimízalo a icono lateral o devuélvelo a su sitio. El SIDEBAR ENTERO
 *      (Configuración) y el PANEL DE ACTIVIDAD (logs) también — pero esos dos
 *      nacen FIJOS, tal y como están hoy (cero cambio visual), y solo se
 *      convierten en ventana si arrastras su cabecera o pulsas su puntito 🟢.
 *   5) VENTANAS NUEVAS ADOPTADAS: 📡 Control remoto del PC (pc-relay),
 *      📝 Modo documento del compositor (cc-doc), ⏰ modal del programador de
 *      tareas y TODOS los modales genéricos (.modal: zoom de imagen, editor
 *      de skills…). Y el 🔎 Buscador de la Central POR FIN funciona: había
 *      un <style id="bs119"> que secuestraba el selector (id duplicado) —
 *      ahora apuntamos a div#bs119.
 *   6) BUGS DE RAÍZ ARREGLADOS:
 *      · Minimizar Control del PC (y cualquier panel cuyo contenedor es la
 *        propia tarjeta) la re-abría al instante: abierta() la daba por
 *        cerrada al ocultarse con adk-min. Ahora cada ventana declara su
 *        «apertura lógica» (op) independiente del minimizado.
 *      · Redimensionar sin pasar por 🟢: al nacer libres, funciona ya.
 *   7) COMPOSITOR EN MODO DOCUMENTO: los iconos van en UNA sola línea arriba
 *      (los mueve este motor a .adk-ccbar); si no caben, botón ➕N con panel
 *      al hover/tap. Funciona con el escritorio encendido o apagado.
 *
 * 100% aditivo y acorazado con try/catch: si algo falla, el panel sigue
 * funcionando como siempre. Clases propias adk-* (jamás by-*).
 * ========================================================================== */
(function () {
  'use strict';
  try {
    if (window.AdminDesk) return;

    var KEY = 'adm_desk161'; /* v200: misma clave (la geometría guardada sigue valiendo; lo que no cabe se ajusta solo) */
    var ZBASE = 5000, ZCAP = 9500, MINW = 340, MINH = 200;
    var DOCK_TOP = 70; /* los iconos laterales empiezan bajo las cabeceras */
    var PHONE_W = 700; /* v200: hasta aquí, las ventanas son hojas a pantalla completa */

    /* ─────────────────────────── estado persistido ────────────────────────── */
    var st;
    try { st = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { st = null; }
    if (!st || typeof st !== 'object') {
      st = { on: true, wins: {} };
      /* migración suave desde v157: solo heredamos el interruptor general */
      try { var old = JSON.parse(localStorage.getItem('adm_desk157') || 'null');
        if (old && typeof old.on === 'boolean') st.on = old.on; } catch (e) {}
    }
    st.wins = st.wins || {};
    if (typeof st.on !== 'boolean') st.on = true;

    var zTop = ZBASE, saveT = null, booted = false, termTried = 0;
    var dockL = null, dockR = null;
    var REGS = {};   /* mapa clave → registro (fijas + dinámicas) */
    var SIDES = [];  /* registros vivos del sidebar (se rehace en cada scan) */
    var DYNM = [];   /* modales genéricos vivos */

    try { for (var k0 in st.wins) { var z0 = st.wins[k0] && st.wins[k0].z;
      if (typeof z0 === 'number') zTop = Math.max(zTop, Math.min(z0, ZCAP)); } } catch (e) {}

    function save() { clearTimeout(saveT); saveT = setTimeout(function () { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }, 250); }
    /* v161: el escritorio vive en TODAS las pantallas (antes solo >860px) */
    function activo() { return !!st.on; }
    function chica() { return window.innerWidth <= 700; }
    function q(s, r) { try { return (r || document).querySelector(s); } catch (e) { return null; } }
    function qa(s, r) { try { return Array.prototype.slice.call((r || document).querySelectorAll(s)); } catch (e) { return []; } }
    function W(k, dm) { if (!st.wins[k]) st.wins[k] = { mode: (dm || 'float'), min: false }; return st.wins[k]; }
    /* v200 · clamps por el tamaño REAL de la ventana: entera dentro de la pantalla (antes bastaba con que asomaran 90 px) */
    function clampX(x, w) { var ww = Math.min(typeof w === 'number' && w > 0 ? w : 90, window.innerWidth - 8); return Math.max(4, Math.min(x, window.innerWidth - ww - 4)); }
    function clampY(y, h) { var hh = Math.min(typeof h === 'number' && h > 0 ? h : 56, window.innerHeight - 8); return Math.max(4, Math.min(y, window.innerHeight - hh - 4)); }
    function fit(wn) { /* geometría VISIBLE para el viewport actual: copia ajustada (el tamaño guardado no se recorta: si vuelve a haber sitio, vuelve) */
      var v = { x: wn.x, y: wn.y, w: wn.w, h: wn.h, max: wn.max };
      if (typeof v.w === 'number') v.w = Math.max(120, Math.min(v.w, window.innerWidth - 8));
      if (typeof v.h === 'number') v.h = Math.max(90, Math.min(v.h, window.innerHeight - 8));
      if (typeof v.x === 'number') v.x = clampX(v.x, v.w); if (typeof v.y === 'number') v.y = clampY(v.y, v.h);
      return v;
    }
    function phone() { return window.innerWidth <= PHONE_W; }
    function floating() { /* ventanas libres y visibles, ordenadas por z */
      var out = [], all = allRegs();
      for (var i = 0; i < all.length; i++) { var r = all[i], wn = st.wins[r.k]; if (!wn || wn.mode !== 'float' || wn.min) continue; var c = cardOf(r); if (c && c.classList.contains('adk-float')) out.push({ r: r, wn: wn, card: c }); }
      out.sort(function (a, b) { return (a.wn.z || 0) - (b.wn.z || 0); }); return out;
    }
    function origin() { /* esquina de la cascada: a la derecha del sidebar del chat si está fijo */
      var x = 24, y = 24; try { var cs = q('.chat-shell > .chat-side'); if (cs && !cs.classList.contains('adk-float') && getComputedStyle(cs).position !== 'fixed') { var rr = cs.getBoundingClientRect(); if (rr.width > 0 && rr.right < window.innerWidth * 0.5) x = Math.round(rr.right) + 24; } } catch (e) {}
      return { x: x, y: y };
    }
    function mnw(r) { return Math.max(120, Math.min(r.mw || MINW, window.innerWidth - 24)); }
    function mnh(r) { return Math.max(90, Math.min(r.mh || MINH, window.innerHeight - 24)); }
    function bump() {
      if (zTop >= ZCAP) { var ks = [], i; for (var k in st.wins) if (typeof st.wins[k].z === 'number') ks.push(k);
        ks.sort(function (a, b) { return (st.wins[a].z || 0) - (st.wins[b].z || 0); });
        for (i = 0; i < ks.length; i++) { st.wins[ks[i]].z = ZBASE + 1 + i;
          var rr = reg(ks[i]); if (rr) { var cc = cardOf(rr);
            if (cc && cc.classList.contains('adk-float')) { cc.style.zIndex = st.wins[ks[i]].z;
              if (rr.ov) { var oo = getEl(rr); if (oo) oo.style.zIndex = st.wins[ks[i]].z; } } } }
        zTop = ZBASE + 1 + ks.length; }
      return ++zTop;
    }
    function slug(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9áéíóúüñ]/g, '').slice(0, 22); }
    function cleanTitle(el) {
      try { var tt = el.querySelector && el.querySelector('.cs-ttl-t'), ttx = tt ? (window.BytgonI18n ? window.BytgonI18n.orig(tt) : tt.textContent) : ''; if (tt && ttx.trim()) return ttx.replace(/\s+/g, ' ').trim().slice(0, 34); } catch (e) {}   /* v255 */ /* v200: el título normalizado del sidebar, sin pastillas */
      try { var c = el.cloneNode(true);
        qa('button,svg,input,select,.cs-hpill,.adk-minis', c).forEach(function (n) { try { n.remove(); } catch (e) {} });
        return c.textContent.replace(/[-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 34);
      } catch (e) { return ''; }
    }

    /* ══════════ REGISTRO FIJO — cada ventana con su cierre REAL delegado ═════
       op(el) = «¿está lógicamente abierta?» SIN mirar adk-min (la lección del
       bug de minimizar: visibility:hidden del propio contenedor NO es cierre). */
    function opOn(el) { return el.classList.contains('on'); }
    function opYes() { return true; }
    /* sidebars enteros: sus botones » los ocultan con display:none — eso ES un
       cierre lógico (v161.1); el display:none de nuestro propio adk-min, no */
    function sideOp(el) { try { return el.classList.contains('adk-min') || getComputedStyle(el).display !== 'none'; } catch (e) { return true; } }
    var R = [
      { k: 'nexus',  c: '.nx-overlay',        cd: '.nx-modal',           ov: 1, hd: 1, tt: 'Proveedores & LLMs',  ic: '<span class="bfi bfi-ln" aria-hidden="true" data-bi="cpu"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-cpu"/></svg></span>', cl: '.nx-close' },
      { k: 'hub',    c: '#bhubOverlay',       cd: ':first',              ov: 1, tt: 'Hub de Conexiones',   ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plug"/></svg>', cl: '#bhubClose' },
      { k: 'avatar', c: '.avatar-modal-back', cd: '.avatar-modal',       ov: 1, tt: 'Avatar y personalidad', ic: '<span class="bfi bfi-ln" aria-hidden="true" data-bi="pencil"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pencil"/></svg></span>', cl: '[data-role="close"]' },
      { k: 'bsview', c: '#bsView',            cd: '.bv-card',            ov: 1, tt: 'Visor de archivo',    ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-file"/></svg>', cl: '[data-a="x"]' },
      /* v161: div[id=bs119] — un <style id="bs119"> (ya renombrado) secuestraba
         el fast-path de #bs119; el selector por atributo es a prueba de balas */
      { k: 'bs119',  c: 'div[id="bs119"]',    cd: '',                    ov: 0, esc: 1, tt: 'Buscar en la Central', ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-search"/></svg>', mw: 420, mh: 220, op: opOn,
        fn: function () { try { window.BySearch && window.BySearch.close(); } catch (e) {} } },
      { k: 'mcp',    c: '#mcpModal',          cd: ':first',              ov: 1, tt: 'Conector MCP',        ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-puzzle"/></svg>', cl: '#mcpModalClose', dyn: '#mcpModalTitle' },
      { k: 'pcfold', c: '#pczPanel',          cd: '',                    ov: 0, esc: 1, tt: 'Carpetas de tu PC',   ic: '<span class="bfi bfi-ln" aria-hidden="true" data-bi="folder"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-folder"/></svg></span>', rebar: 1, op: opYes,
        fn: function () { try { window.BytgonPC && window.BytgonPC.closePanel && window.BytgonPC.closePanel(); } catch (e) {} } },
      { k: 'pcctrl', c: '#pccPanel',          cd: '',                    ov: 0, esc: 1, tt: 'Control del PC',      ic: '<span class="bfi bfi-ln" aria-hidden="true" data-bi="mouse-pointer-click"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-mouse-pointer-click"/></svg></span>', rebar: 1, op: opYes,
        fn: function () { try { window.BytgonPCControl && window.BytgonPCControl.closePanel && window.BytgonPCControl.closePanel(); } catch (e) {} } },
      /* v162: la Terminal ya no es un cajón con FAB flotante — vive como
         APARTADO del sidebar (ensureTermSec) y se separa como cualquiera */
      { k: 'relay',  c: '#prPanel',           cd: '',                    ov: 0, esc: 1, tt: 'Control remoto del PC', ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-radio-tower"/></svg>', mw: 340, mh: 320, op: opYes, rebar: 1,
        fn: function () { try { if (window.BytgonPCRelay && BytgonPCRelay.closePanel) return BytgonPCRelay.closePanel(); } catch (e) {}
          try { var p = q('#prPanel'); if (p) p.remove(); } catch (e) {} } },
      /* v162 — softMin: el modo documento COMPARTE el compositor con el chat;
         ocultarlo con adk-min se llevaba el input del chat entero. Minimizar
         ahora = volver al chat (el texto se queda en el input) + icono lateral
         que REABRE la hoja. El compositor jamás se esconde. */
      { k: 'ccdoc',  c: '.chat-composer',     cd: '.chat-composer-inner', ov: 1, tt: 'Modo documento',     ic: '<span class="bfi bfi-ln" aria-hidden="true" data-bi="image"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-image"/></svg></span>', mw: 380, mh: 280,
        softMin: 1,
        op: function () {
          if (document.body.classList.contains('cc-doc')) return true;
          var wn = st.wins['ccdoc'];
          return !!(wn && wn.min && q('.chat-composer-inner'));
        },
        smGo: function () { try { var b = q('#ccExpand'); if (b && document.body.classList.contains('cc-doc')) b.click(); } catch (e) {} },
        smBack: function () { try { var b = q('#ccExpand'); if (b && !document.body.classList.contains('cc-doc')) b.click(); } catch (e) {} },
        fn: function () { try { var b = q('#ccExpand'); if (b && document.body.classList.contains('cc-doc')) b.click(); } catch (e) {} } },
      /* v183 — el panel de Contexto (context-panel.js) se mueve y se fija como cualquier ventana */
      { k: 'ctx',    c: '#ctxPanel',          cd: '',                    ov: 0, esc: 1, tt: 'Contexto de la respuesta', ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-lightbulb"/></svg>', rebar: 1, op: opYes, mw: 420, mh: 300,
        fn: function () { try { if (window.CtxPanel && CtxPanel.close) CtxPanel.close(); } catch (e) {} } },
      { k: 'sch',    c: '#schBackdrop',       cd: ':first',              ov: 1, tt: 'Tareas programadas',  ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-alarm-clock"/></svg>', cl: '#schClose' }
    ];
    for (var ri = 0; ri < R.length; ri++) REGS[R[ri].k] = R[ri];

    function reg(k) { return REGS[k] || null; }
    function getEl(r) { if (!r) return null;
      if (r.el) return r.el.isConnected ? r.el : null;
      return q(r.c); }
    function cardOf(r) { var el = getEl(r); if (!el) return null;
      if (!r.cd) return el;
      if (r.cd === ':first') return el.firstElementChild;
      return q(r.cd, el); }
    function visible(el) { if (!el) return false; try { var cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden'; } catch (e) { return false; } }
    /* apertura lógica: independiente del adk-min (bug v157 arreglado) */
    function isOpen(r) {
      var el = getEl(r); if (!el) return false;
      try { if (r.op) return !!r.op(el); } catch (e) {}
      var cd = cardOf(r);
      if (r.ov) return visible(el) && !!cd;
      if (el.classList.contains('adk-min')) return true;
      return visible(el);
    }
    function allRegs() { return R.concat(SIDES).concat(DYNM); }

    /* ══════════════════ ESTILOS — día por defecto, noche adk ═══════════════ */
    function css() {
      if (document.getElementById('adkCss')) return;
      var s = document.createElement('style'); s.id = 'adkCss';
      BytgonEmoji.setText(s,
      /* tokens día (patrón v156) */
      ':root{--adk-bar:linear-gradient(180deg,rgba(255,255,255,.86),rgba(244,249,255,.62));' +
        '--adk-bar-line:rgba(122,150,190,.2);--adk-tx:#16324F;--adk-hint:#54749A;' +
        '--adk-focus:rgba(14,99,184,.5);--adk-sh:0 28px 80px rgba(15,33,54,.35);' +
        '--adk-dock:rgba(255,255,255,.72);--adk-dock-line:rgba(122,150,190,.28);' +
        '--adk-dk:linear-gradient(180deg,rgba(255,255,255,.94),rgba(238,245,252,.8));' +
        '--adk-dk-line:rgba(122,150,190,.25);--adk-dk-sh:0 4px 12px rgba(30,60,110,.14);' +
        '--adk-dk-tx:#33587E;--adk-ring:#0E63B8;--adk-pop:#FFFFFF}' +
      'html[data-bytheme="night"]{--adk-bar:linear-gradient(180deg,rgba(18,30,56,.86),rgba(10,18,38,.65));' +
        '--adk-bar-line:rgba(90,140,220,.18);--adk-tx:#EAF2FF;--adk-hint:#8FA6C8;' +
        '--adk-focus:rgba(14,156,196,.55);--adk-sh:0 30px 90px rgba(0,0,0,.6);' +
        '--adk-dock:rgba(13,23,46,.78);--adk-dock-line:rgba(90,140,220,.24);' +
        '--adk-dk:linear-gradient(180deg,rgba(26,40,72,.92),rgba(14,24,48,.82));' +
        '--adk-dk-line:rgba(90,140,220,.26);--adk-dk-sh:0 4px 14px rgba(0,0,0,.4);' +
        '--adk-dk-tx:#AFC1DC;--adk-ring:#7FB8FF;--adk-pop:#101B33}' +
      /* barra de ventana — solo viva con el escritorio encendido */
      '.adk-bar{display:none}' +
      'body.adk-on .adk-bar{display:flex;align-items:center;gap:8px;position:sticky;top:0;z-index:60;' +
        'padding:8px 12px;margin:0 0 8px;cursor:grab;user-select:none;-webkit-user-select:none;touch-action:none;' +
        'background:var(--adk-bar);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);' +
        'border-bottom:1px solid var(--adk-bar-line);border-radius:inherit;border-bottom-left-radius:0;border-bottom-right-radius:0;color:var(--adk-tx)}' +
      /* v161: la barra de los sidebars/apartados solo aparece cuando FLOTAN
         (fijos = diseño intacto); la del modo documento, solo con cc-doc */
      'body.adk-on .adk-side:not(.adk-float)>.adk-bar{display:none!important}' +
      'body:not(.cc-doc) .chat-composer .adk-bar{display:none!important}' +
      '.adk-bar b{font-size:12.5px;font-weight:750;letter-spacing:-.01em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
      '.adk-bar .adk-ic{font-size:15px;flex:none;line-height:1}' +
      '.adk-bar .adk-hint{display:none}' +
      '@media (max-width:1280px){.adk-bar .adk-hint{display:none}}' +
      '@media (max-width:700px){body.adk-on .adk-bar{padding:6px 10px;gap:6px}}' +
      /* semáforos — botones DE VERDAD (teclado + lector), look canon 16px */
      '.adk-bar .adk-tl{appearance:none;width:24px;height:24px;border-radius:7px;flex:none;cursor:pointer;padding:0;border:0;background:transparent;color:var(--muted,#6b7280);display:inline-grid;place-items:center;opacity:.75;transition:background .12s,color .12s,opacity .12s}' +
      '.adk-bar .adk-tl svg{width:14px;height:14px}' +
      '.adk-bar .adk-tl:hover{opacity:1;background:rgba(120,160,255,.14)}' +
      '.adk-bar .adk-tl:focus-visible{outline:2px solid var(--adk-ring);outline-offset:2px}' +
      '.adk-bar .adk-tl.c:hover{color:#dc2626;background:rgba(220,38,38,.10)}' +
      '.adk-bar .adk-tl.m:hover{color:#b45309;background:rgba(217,119,6,.12)}' +
      '.adk-bar .adk-tl.z:hover{color:#15803d;background:rgba(22,163,74,.12)}' +
      '.adk-bar .adk-tl.t:hover{color:#1d4ed8;background:rgba(37,99,235,.12)}' +
      '.adk-bar{gap:4px!important}' +
      /* ventana LIBRE — fixed, por toda la pantalla, con sombra honda */
      'body.adk-on .adk-float{position:fixed!important;margin:0!important;transform:none!important;' +
        'max-width:none!important;max-height:none!important;right:auto!important;bottom:auto!important;' +
        'box-shadow:var(--adk-sh)!important;border-radius:16px;overflow:auto;pointer-events:auto!important}' +
      'body.adk-on .adk-float.adk-focus{outline:1.5px solid var(--adk-focus);outline-offset:-1px}' +
      'body.adk-on .adk-float:focus{outline:1.5px solid var(--adk-focus);outline-offset:-1px}body.adk-on .adk-float:focus:not(.adk-focus){outline:none}' +
      'body.adk-on .adk-drag{transition:none!important;cursor:grabbing}' +
      'body.adk-grab{user-select:none!important;-webkit-user-select:none!important}' +
      /* velo LIBERADO: transparente y atravesable — multitarea detrás */
      'body.adk-on .adk-free{background:transparent!important;backdrop-filter:none!important;' +
        '-webkit-backdrop-filter:none!important;pointer-events:none!important}' +
      /* minimizada → viaja al lateral */
      'body.adk-on .adk-min{opacity:0!important;transform:scale(.05)!important;' +
        'visibility:hidden!important;pointer-events:none!important;transition:opacity .22s,transform .22s,visibility .22s}' +
      'body.adk-on .adk-side.adk-min{display:none!important}' +
      /* ── sidebars y apartados como ventanas ── */
      'body.adk-on .cs-section.adk-float{background:var(--panel,#fff);border:0;box-shadow:0 18px 50px rgba(20,40,80,.22);padding:0 14px 14px;margin:0!important}' +
      'body.adk-on .cs-section.adk-float>h4{padding-top:8px}' +
      /* v279 · menos botones: el de «Día ⇄ Noche (toda la casa)» no va en la barra de CADA ventana (está en Opciones y en el avatar) */
      '.adk-bar .adk-tl.t{display:none!important}' +
      /* v279 · en ventana el título ya va en la barra: la cabecera del apartado se queda solo con sus botones (si los tiene) */
      'body.adk-on .cs-section.adk-float>h4.cs-h{min-height:0!important;padding:0!important;margin:0!important;gap:6px;justify-content:flex-end!important;background:transparent!important;cursor:default}' +
      'body.adk-on .cs-section.adk-float>h4.cs-h>.cs-ttl,body.adk-on .cs-section.adk-float>h4.cs-h::after{display:none!important}' +
      'body.adk-on .cs-section.adk-float>.cs-section-body{padding-top:10px}' +
      /* v279 · se ve de dónde tirar para agrandarla: una marca en la esquina (no se mueve al desplazar el contenido) */
      'body.adk-on .cs-section.adk-float,body.adk-on .dragon-avatar.adk-float{background-image:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 10 10%27%3E%3Cpath d=%27M9 2L2 9M9 6L6 9%27 stroke=%27%238b93a7%27 stroke-width=%271.4%27 stroke-linecap=%27round%27 fill=%27none%27/%3E%3C/svg%3E")!important;background-repeat:no-repeat!important;background-position:right 4px bottom 4px!important;background-size:10px 10px!important}' +
      'body.adk-on .cs-section.adk-float .cs-section-body{display:block!important}' +
      'body.adk-on .chat-side.adk-float,body.adk-on .la-side.adk-float{border:0;box-shadow:0 18px 50px rgba(20,40,80,.22)}' +
      /* v162: el avatar del dragón como ventana + sus minis centrados en la placa */
      'body.adk-on .dragon-avatar.adk-float{background:var(--panel,#fff);border:0;box-shadow:0 18px 50px rgba(20,40,80,.22);padding:12px;margin:0!important}' +
      'body.adk-on .dragon-meta .adk-minis{margin:4px auto 0}' +
      /* v162: apartado Terminal — el montaje ocupa el ancho y respira en ventana */
      '#adkTermSec #adkTermMount{min-height:24px}' +
      /* v219 · Terminal 2: la terminal de verdad, incrustada */
      '#adkTermSec #adkTermMount iframe{display:block;width:100%;height:340px;border:0;border-radius:12px;background:#0b1220}' +
      'body.adk-on #adkTermSec.adk-float #adkTermMount iframe{flex:1;height:auto;min-height:160px}' +
      'body.adk-on #adkTermSec.adk-float{display:flex;flex-direction:column}' +
      'body.adk-on #adkTermSec.adk-float .cs-section-body,body.adk-on #adkTermSec.adk-float #adkTermMount{flex:1;display:flex;flex-direction:column;min-height:0}' +
      'body.adk-on #adkTermSec.adk-float .bt-wrap{flex:1;display:flex;flex-direction:column;min-height:0}' +
      'body.adk-on #adkTermSec.adk-float .bt-out{flex:1;height:auto!important;min-height:120px}' +
      /* puntitos 🟢🟡 en las cabeceras (separar / minimizar sin arrastrar) */
      '.adk-minis{display:none}' +
      'body.adk-on .adk-minis{display:inline-flex;gap:5px;align-items:center;margin-left:auto;flex:none}' +
      'body.adk-on .adk-minis .adk-mini{appearance:none;width:22px;height:22px;border-radius:7px;cursor:pointer;padding:0;border:0;background:transparent;color:var(--muted,#6b7280);display:inline-grid;place-items:center;opacity:.7;transition:background .12s,color .12s,opacity .12s;flex:none}' +
      'body.adk-on .adk-minis .adk-mini svg{width:13px;height:13px}' +
      'body.adk-on .adk-minis .adk-mini:hover{opacity:1;background:rgba(120,160,255,.14)}' +
      'body.adk-on .adk-minis .adk-mini:focus-visible{outline:2px solid var(--adk-ring);outline-offset:2px;opacity:1}' +
      'body.adk-on .adk-minis .adk-mini.g:hover{color:#15803d;background:rgba(22,163,74,.12)}' +
      'body.adk-on .adk-minis .adk-mini.m:hover{color:#b45309;background:rgba(217,119,6,.12)}' +
      /* en los sidebars enteros, invisibles hasta rozar su cabecera (diseño intacto) */
      'body.adk-on .cs-head .adk-minis,body.adk-on .la-head .adk-minis{opacity:0;transition:opacity .15s}' +
      'body.adk-on .cs-head:hover .adk-minis,body.adk-on .la-head:hover .adk-minis,' +
      'body.adk-on .cs-head:focus-within .adk-minis,body.adk-on .la-head:focus-within .adk-minis{opacity:1}' +
      'body.adk-on .cs-head .adk-minis .adk-mini,body.adk-on .la-head .adk-minis .adk-mini{opacity:1}' +
      'body.adk-on .cs-head,body.adk-on .la-head,body.adk-on .cs-section>h4{cursor:grab}' +
      /* táctil: arrastre horizontal = separar; el scroll vertical sigue vivo */
      'body.adk-on .cs-head,body.adk-on .la-head,body.adk-on .cs-section>h4{touch-action:pan-y}' +
      /* 🧲 DOCKS LATERALES de minimizadas — izquierda primero, luego derecha,
         cada uno hasta la MITAD de la pantalla (los botones de abajo respiran) */
      '#adkDockL,#adkDockR{position:fixed;top:' + DOCK_TOP + 'px;z-index:9600;display:flex;flex-direction:column;' +
        'gap:8px;align-items:center;padding:0}' +
      '#adkDockL{left:6px}#adkDockR{right:6px}' +
      'body:not(.adk-on) #adkDockL,body:not(.adk-on) #adkDockR,#adkDockL:empty,#adkDockR:empty{display:none}' +
      '.adk-dk{appearance:none;width:44px;height:44px;border-radius:13px;display:grid;place-items:center;font-size:21px;cursor:pointer;' +
        'background:var(--adk-dk);border:1px solid var(--adk-dk-line);box-shadow:var(--adk-dk-sh);color:var(--adk-dk-tx);' +
        'transition:transform .16s,box-shadow .16s;animation:adkDkIn .28s ease-out;position:relative;padding:0;flex:none}' +
      '@media (max-width:700px){.adk-dk{width:40px;height:40px;font-size:19px;border-radius:12px}}' +
      '.adk-dk:hover{transform:scale(1.16);box-shadow:0 10px 26px rgba(30,60,110,.3);z-index:2}' +
      '.adk-dk:focus-visible{outline:2px solid var(--adk-ring);outline-offset:2px}' +
      '.adk-dk::after{content:attr(data-lbl);position:absolute;top:50%;transform:translateY(-50%);' +
        'font-size:10px;font-weight:700;color:var(--adk-tx);background:var(--adk-pop);border:1px solid var(--adk-dk-line);' +
        'padding:3px 8px;border-radius:8px;white-space:nowrap;opacity:0;transition:.15s;pointer-events:none;box-shadow:var(--adk-dk-sh)}' +
      '#adkDockL .adk-dk::after{left:calc(100% + 8px)}' +
      '#adkDockR .adk-dk::after{right:calc(100% + 8px)}' +
      '.adk-dk:hover::after,.adk-dk:focus-visible::after{opacity:1}' +
      '@keyframes adkDkIn{from{transform:scale(.4);opacity:0}to{transform:none;opacity:1}}' +
      /* ➕N del lateral: panel con las que no caben (hover, o tap en móvil) */
      '.adk-dockmore{position:relative;flex:none}' +
      '.adk-dockmore .adk-dk{font:900 15px/1 system-ui,sans-serif;color:var(--adk-dk-tx)}' +
      '.adk-dockpop{position:absolute;top:0;display:none;flex-direction:column;gap:4px;padding:8px;border-radius:12px;' +
        'background:var(--adk-pop);border:1px solid var(--adk-dk-line);box-shadow:var(--adk-sh);min-width:180px;max-width:70vw;' +
        'max-height:46vh;overflow:auto;z-index:9700}' +
      '#adkDockL .adk-dockpop{left:calc(100% + 8px)}' +
      '#adkDockR .adk-dockpop{right:calc(100% + 8px)}' +
      '.adk-dockmore.open .adk-dockpop,.adk-dockmore:hover .adk-dockpop,.adk-dockmore:focus-within .adk-dockpop{display:flex}' +
      '.adk-dockpop button{appearance:none;display:flex;gap:9px;align-items:center;padding:8px 10px;border-radius:9px;' +
        'background:transparent;border:0;cursor:pointer;color:var(--adk-tx);font:600 12.5px/1.2 system-ui,sans-serif;text-align:left;width:100%}' +
      '.adk-dockpop button:hover{background:var(--adk-dk)}' +
      '.adk-dockpop button:focus-visible{outline:2px solid var(--adk-ring);outline-offset:-2px}' +
      '.adk-dockpop .adk-dpi{font-size:17px;flex:none;width:22px;text-align:center}' +
      /* ── compositor en MODO DOCUMENTO: iconos en UNA línea + ➕ si no caben ── */
      '.adk-ccbar{display:none}' +
      'body.cc-doc .adk-ccbar{display:flex;gap:8px;align-items:center;flex:none;min-width:0;position:relative;z-index:4;flex-wrap:nowrap}' +
      'body.cc-doc .adk-ccbar .cc-btn{position:static!important;flex:none}' +
      'body.cc-doc .adk-ccbar .cc-btn.send{margin-left:auto}' +
      'body.cc-doc .adk-ccbar.has-more .cc-btn.send{margin-left:0}' +
      '.adk-morewrap{position:relative;display:none;flex:none}' +
      'body.cc-doc .adk-ccbar.has-more .adk-morewrap{display:inline-flex;margin-left:auto}' +
      '.adk-more{font:900 15px/1 system-ui,sans-serif!important;letter-spacing:-.02em}' +
      '.adk-morepop{position:absolute;top:calc(100% + 8px);right:0;display:none;flex-wrap:wrap;gap:8px;padding:10px;border-radius:14px;' +
        'background:var(--adk-pop);border:1px solid var(--adk-dk-line);box-shadow:var(--adk-sh);z-index:99;max-width:min(72vw,430px)}' +
      '.adk-morewrap.open .adk-morepop,.adk-morewrap:hover .adk-morepop,.adk-morewrap:focus-within .adk-morepop{display:flex}' +
      /* interruptor 🖥 del compositor */
      '#adkToggle.on{border-color:var(--accent,#FFDA40)!important;color:var(--ink,#0c0d0d)!important;box-shadow:inset 0 -2.5px 0 var(--accent,#FFDA40)}' +
      /* casos con posición propia que hay que neutralizar al flotar */
      'body.adk-on div#bs119.adk-float{transform:none!important}' +
      /* v200 · una sola cabecera: el Nexus trae título y ✕ propios → fuera al flotar (la barra manda; las pestañas se quedan) */
      'body.adk-on .nx-modal.adk-float .nx-head>h3,body.adk-on .nx-modal.adk-float .nx-head>.nx-close{display:none!important}' +
      'body.adk-on .nx-modal.adk-float .nx-head{padding:8px 12px}body.adk-on .nx-modal.adk-float .nx-tabs{margin-left:0}' +
      /* v200 · maximizada */
      'body.adk-on .adk-float.adk-max{border-radius:0!important}' +
      /* v200 · táctil: botones de barra de 34 px */
      '@media (hover:none){.adk-bar .adk-tl{width:34px;height:34px}.adk-bar .adk-tl svg{width:16px;height:16px}}' +
      /* v200 · control «Ventanas» (abajo a la izquierda, solo con ventanas libres) */
      '#adkWins{position:fixed;left:10px;bottom:12px;z-index:9650;display:none;flex-direction:column;align-items:flex-start;gap:6px}' +
      'body.adk-on #adkWins.on{display:flex}' +
      '#adkWins .adk-wb{appearance:none;display:inline-flex;align-items:center;gap:7px;height:34px;padding:0 12px 0 10px;border-radius:999px;border:1px solid var(--adk-dk-line);background:var(--adk-dk);box-shadow:var(--adk-dk-sh);color:var(--adk-dk-tx);font:700 12px/1 system-ui,sans-serif;cursor:pointer}' +
      '#adkWins .adk-wb svg{width:15px;height:15px}#adkWins .adk-wb:hover{box-shadow:0 10px 26px rgba(30,60,110,.3)}' +
      '#adkWins .adk-wpop{display:none;flex-direction:column;gap:2px;padding:8px;border-radius:14px;background:var(--adk-pop);border:1px solid var(--adk-dk-line);box-shadow:var(--adk-sh);min-width:230px;max-width:min(80vw,340px);max-height:60vh;overflow:auto}' +
      '#adkWins.open .adk-wpop{display:flex}' +
      '#adkWins .adk-wpop .adk-wt{font:700 10px/1.2 system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;color:var(--adk-hint);padding:6px 8px 4px}' +
      '#adkWins .adk-wpop button{appearance:none;display:flex;gap:9px;align-items:center;padding:8px 10px;border-radius:9px;background:transparent;border:0;cursor:pointer;color:var(--adk-tx);font:600 12.5px/1.2 system-ui,sans-serif;text-align:left;width:100%}' +
      '#adkWins .adk-wpop button:hover{background:var(--adk-dk)}#adkWins .adk-wpop button svg{width:15px;height:15px;flex:none;color:var(--adk-hint)}' +
      '#adkWins .adk-wpop button.adk-wcur{color:var(--adk-ring)}#adkWins .adk-wpop .adk-wsep{height:1px;background:var(--adk-dk-line);margin:4px 2px}' +
      /* v200 · TELÉFONO: ventanas = hojas a pantalla completa; dock en fila bajo la barra del chat; nada de minis en los apartados */
      '@media (max-width:' + PHONE_W + 'px){' +
        'body.adk-on .adk-float.adk-sheet{left:0!important;top:0!important;width:100%!important;height:var(--chat-vh,100dvh)!important;border-radius:0!important;box-shadow:none!important;display:flex!important;flex-direction:column}' +
        'body.adk-on .adk-float.adk-sheet>.adk-bar{position:sticky;top:0;flex:none;padding:8px 10px;padding-top:max(8px,env(safe-area-inset-top))}' +
        'body.adk-on .adk-float.adk-sheet>.adk-bar .adk-tl.z,body.adk-on .adk-float.adk-sheet>.adk-bar .adk-tl.x,body.adk-on .adk-float.adk-sheet>.adk-bar .adk-tl.t{display:none}' +
        'body.adk-on .adk-float.adk-sheet>.adk-bar .adk-tl{width:40px;height:40px}body.adk-on .adk-float.adk-sheet>.adk-bar .adk-tl svg{width:18px;height:18px}' +
        'body.adk-on .adk-minis,body.adk-on .cs-sec>h4.cs-h .adk-minis,body.adk-on .chat-side .dragon-meta .adk-minis{display:none!important}' +
        'body.adk-on .cs-head,body.adk-on .la-head,body.adk-on .cs-section>h4{cursor:default;touch-action:auto}' +
        '#adkDockL{top:48px;left:0;right:0;flex-direction:row;flex-wrap:nowrap;overflow-x:auto;gap:6px;padding:6px 8px;background:var(--adk-dock);backdrop-filter:blur(8px);border-bottom:1px solid var(--adk-dock-line);scrollbar-width:none}' +
        '#adkDockL::-webkit-scrollbar{display:none}#adkDockR{display:none!important}' +
        '#adkDockL .adk-dk{width:auto;height:34px;padding:0 12px 0 10px;border-radius:999px;font-size:16px;display:inline-flex;align-items:center;gap:7px;animation:none}' +
        '#adkDockL .adk-dk::after{position:static;transform:none;opacity:1;background:transparent;border:0;box-shadow:none;padding:0;font-size:12px}' +
        '#adkDockL .adk-dk:hover{transform:none}' +
        '#adkWins{display:none!important}' +
      '}' +
      '@media (prefers-reduced-motion:reduce){.adk-dk{animation:none}' +
        'body.adk-on .adk-min{transition:none}.adk-bar .adk-tl{transition:none}}');
      document.head.appendChild(s);
    }

    /* ═══════ REDIMENSIONAR desde todos los bordes/esquinas (canon v143) ═════
       v161: zonas más generosas al tacto (dedo ≠ puntero). */
    function edgeRz(el, on, focus, live, done, minw, minh) {
      var CUR = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
      var drag = null;
      function zone(e) {
        var touch = (e.pointerType === 'touch');
        var E = touch ? 14 : 7, C = touch ? 30 : 24;   /* v279: esquinas más generosas (el borde derecho se queda fino: ahí va la barra de desplazamiento) */
        var r = el.getBoundingClientRect(), x = e.clientX, y = e.clientY;
        if (x < r.left - 2 || x > r.right + 2 || y < r.top - 2 || y > r.bottom + 2) return '';
        var L = x - r.left < E, Rr = r.right - x < E, T = y - r.top < E, B = r.bottom - y < (touch ? 16 : 11);   /* v279: el borde de abajo, más fácil de coger */
        if (!L && !Rr && !T && !B) return '';
        var Lc = x - r.left < C, Rc = r.right - x < C, Tc = y - r.top < C, Bc = r.bottom - y < C;
        if ((T && Lc) || (L && Tc)) return 'nw'; if ((T && Rc) || (Rr && Tc)) return 'ne';
        if ((B && Lc) || (L && Bc)) return 'sw'; if ((B && Rc) || (Rr && Bc)) return 'se';
        return T ? 'n' : B ? 's' : L ? 'w' : 'e';
      }
      el.addEventListener('pointermove', function (e) { if (drag) return;
        if (!on()) { if (el._adkRz) { el.style.cursor = ''; el._adkRz = 0; } return; }
        var z = zone(e);
        if (z) { el.style.cursor = CUR[z]; el._adkRz = 1; } else if (el._adkRz) { el.style.cursor = ''; el._adkRz = 0; } });
      /* táctil: si el dedo cae en una zona de resize, frenamos el pan del
         navegador (touchstart cancelable) — sin esto, el scroll «roba» el
         gesto y dispara pointercancel antes de poder redimensionar */
      el.addEventListener('touchstart', function (t) { try {
        if (!on()) return; var to = t.touches && t.touches[0]; if (!to) return;
        if (zone({ clientX: to.clientX, clientY: to.clientY, pointerType: 'touch' })) t.preventDefault();
      } catch (_) {} }, { passive: false });
      el.addEventListener('pointerdown', function (e) {
        if (!on() || e.button !== 0) return; var z = zone(e); if (!z) return;
        e.preventDefault(); e.stopPropagation(); try { focus(); } catch (_) {}
        var r = el.getBoundingClientRect();
        var mw = Math.min(minw(), window.innerWidth - 24), mh = Math.min(minh(), window.innerHeight - 24);
        drag = { z: z, sx: e.clientX, sy: e.clientY, x: r.left, y: r.top, w: r.width, h: r.height };
        document.body.classList.add('adk-grab');
        function mv(ev) {
          var dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy, z2 = drag.z;
          var x = drag.x, y = drag.y, w = drag.w, h = drag.h;
          if (z2.indexOf('e') >= 0) w += dx;
          if (z2.indexOf('s') >= 0) h += dy;
          if (z2.indexOf('w') >= 0) { w -= dx; x += dx; }
          if (z2.indexOf('n') >= 0) { h -= dy; y += dy; }
          if (w < mw) { if (z2.indexOf('w') >= 0) x -= (mw - w); w = mw; }
          if (h < mh) { if (z2.indexOf('n') >= 0) y -= (mh - h); h = mh; }
          if (x < 0) { w += x; x = 0; } if (y < 0) { h += y; y = 0; }
          w = Math.min(w, window.innerWidth - x - 4); h = Math.min(h, window.innerHeight - y - 4);
          live(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
        }
        function up() { var r2 = el.getBoundingClientRect();
          done(Math.round(r2.left), Math.round(r2.top), Math.round(r2.width), Math.round(r2.height));
          drag = null; document.body.classList.remove('adk-grab');
          window.__adkRzT = Date.now(); /* v161.1: el clic residual del gesto no debe llegar al contenido (los modales que cierran-al-clic morían al soltar) */
          window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); }
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
      }, true); /* captura: el borde superior gana a la barra */
    }

    /* ═══════════════════ modos: libre ⇄ fija ⇄ lateral ══════════════════════ */
    function snapCard(card) { if (!card.__adk0) card.__adk0 = { left: card.style.left, top: card.style.top, width: card.style.width, height: card.style.height, zIndex: card.style.zIndex }; }
    function snapOv(ov) { if (ov && ov.__adkZ0 === undefined) ov.__adkZ0 = ov.style.zIndex; }
    function restCard(card) { var s = card.__adk0; card.style.cursor = ''; if (!s) return;
      card.style.left = s.left; card.style.top = s.top; card.style.width = s.width;
      card.style.height = s.height; card.style.zIndex = s.zIndex; card.__adk0 = null; }
    function restOv(ov) { if (!ov || ov.__adkZ0 === undefined) return; ov.style.zIndex = ov.__adkZ0; ov.__adkZ0 = undefined; }
    function geo(card, wn) {
      /* v200 · teléfono: hoja a pantalla completa (la geometría guardada se conserva para cuando vuelva a haber sitio) */
      if (phone()) { card.classList.add('adk-sheet'); card.style.left = '0px'; card.style.top = '0px'; card.style.width = '100%'; card.style.height = ''; return; }
      card.classList.remove('adk-sheet');
      if (wn.max) { card.style.left = '0px'; card.style.top = '0px'; card.style.width = window.innerWidth + 'px'; card.style.height = window.innerHeight + 'px'; return; }
      card.style.left = wn.x + 'px'; card.style.top = wn.y + 'px';
      card.style.width = wn.w + 'px'; card.style.height = wn.h + 'px';
    }
    function zApply(r, card, wn) {
      if (!wn.z) wn.z = bump();
      card.style.zIndex = wn.z;
      if (r.ov) { var ov = getEl(r); if (ov) ov.style.zIndex = wn.z; }
    }
    function floatOn(k, px, py) {
      var r = reg(k); if (!r) return; var card = cardOf(r); if (!card) return;
      if (phone() && r.side) return; /* v200: en el teléfono los apartados y sidebars no se separan (no hay sitio para ventanas) */
      var wn = W(k, r.dm);
      snapCard(card); if (r.ov) snapOv(getEl(r));
      var rect = card.getBoundingClientRect();
      /* apartados del sidebar: se REPARENTAN al body (los ancestros con
         transform/overflow del sidebar romperían el position:fixed en móvil) */
      if (r.rep && !card.__adkMk) {
        try { var mk = document.createElement('i'); mk.className = 'adk-mk-home'; mk.style.display = 'none';
          card.parentNode.insertBefore(mk, card); document.body.appendChild(card); card.__adkMk = mk; } catch (e) {}
      }
      try { card.classList.remove('collapsed');
        if (card.id === 'adkTermSec') termMount(card); /* v162: al separarla, la terminal despierta ya */
      } catch (e) {}
      var mw = mnw(r), mh = mnh(r), nueva279 = false;
      /* v279 · un apartado sacado a ventana nace GRANDE (en el menú solo era una fila, o un icono): ancho cómodo y casi todo el
         alto; después se ajusta a lo que mide su contenido. Una medida guardada más pequeña que el mínimo nuevo se rehace. */
      if (r.sec && (typeof wn.w !== 'number' || wn.w < mw || typeof wn.h !== 'number' || wn.h < mh)) { var term279 = card.id === 'adkTermSec';
        wn.w = Math.round(Math.max(mw, Math.min(term279 ? 860 : 540, window.innerWidth * (term279 ? 0.62 : 0.42), window.innerWidth - 16)));
        wn.h = Math.round(Math.max(mh, Math.min(term279 ? 560 : 680, window.innerHeight * 0.8))); nueva279 = !term279; }
      if (typeof wn.w !== 'number' || wn.w < mw) wn.w = Math.max(mw, Math.min(Math.round(rect.width) || mw, window.innerWidth - 16));
      if (typeof wn.h !== 'number' || wn.h < mh) wn.h = Math.max(mh, Math.min(Math.round(rect.height) || mh, window.innerHeight - 16));
      wn.w = Math.min(wn.w, window.innerWidth - 8); wn.h = Math.min(wn.h, window.innerHeight - 8);
      if (typeof px === 'number') { wn.x = px; wn.y = py; }
      else if (typeof wn.x !== 'number') {
        /* v200 · sin posición guardada: CASCADA desde la última ventana enfocada (o desde el origen), nunca encima exacta de otra */
        var fl = floating(), last = fl.length ? fl[fl.length - 1].wn : null, o = origin();
        if (r.side || r.ov === 0 && !last) { wn.x = Math.max(4, Math.round(rect.left)); wn.y = Math.max(4, Math.round(rect.top)); }
        if (!r.side) { var n = fl.length; wn.x = (last ? last.x : o.x) + 28; wn.y = (last ? last.y : o.y) + 28; if (!last) { wn.x = o.x; wn.y = o.y; }
          if (wn.x + wn.w > window.innerWidth - 4 || wn.y + wn.h > window.innerHeight - 4) { wn.x = o.x + (n % 6) * 28; wn.y = o.y + (n % 6) * 28; } }
      }
      var vg = wn;
      if (!phone()) { var fv = fit(wn); wn.x = fv.x; wn.y = fv.y; vg = fv;
        try { var fl2 = floating(); for (var fi = 0; fi < fl2.length; fi++) { var ow = fl2[fi].wn; if (fl2[fi].r.k !== k && Math.abs(ow.x - wn.x) < 10 && Math.abs(ow.y - wn.y) < 10) { wn.x += 28; wn.y += 28; vg = fit(wn); wn.x = vg.x; wn.y = vg.y; } } } catch (e) {} }
      wn.mode = 'float';
      card.classList.add('adk-float');
      if (r.ov) { var ov = getEl(r); if (ov) ov.classList.add('adk-free'); }
      geo(card, vg); zApply(r, card, wn); save();
      if (nueva279) { try { requestAnimationFrame(function () { try { var b279 = q(':scope > .cs-section-body', card), h279 = q(':scope > h4', card); if (!b279 || !card.classList.contains('adk-float')) return;
        var need279 = Math.ceil(b279.offsetTop + b279.scrollHeight + 18); if (need279 < wn.h) { wn.h = Math.max(mnh(r), need279); geo(card, fit(wn)); save(); } } catch (e) {} }); } catch (e) {} }
      if (r.shell) shellCols();
    }
    /* parkW: devuelve la ventana FÍSICAMENTE a su sitio (clases fuera, estilos
       restaurados, reparented de vuelta a su marcador) SIN tocar wn.mode. */
    function parkW(k) {
      var r = reg(k); if (!r) return; var card = cardOf(r);
      if (card) {
        card.classList.remove('adk-float', 'adk-focus', 'adk-min', 'adk-drag', 'adk-sheet', 'adk-max');
        if (r.rep && card.__adkMk) { var mk = card.__adkMk; card.__adkMk = null;
          try {
            if (mk.isConnected) { mk.parentNode.insertBefore(card, mk); mk.remove(); }
            else if (card.parentNode === document.body) {
              /* v162: el marcador murió en un re-render — antes de retirarla,
                 intentar RE-ALOJARLA en el sidebar actual (si no hay gemela) */
              var home = q('.chat-shell .chat-side .cs-body'), dup = null;
              if (home) {
                if (card.id) dup = q('#' + card.id, home);
                else if (card.__adkKey) { var secs = qa('.cs-section', home);
                  for (var di = 0; di < secs.length; di++) if (secs[di] !== card && secs[di].__adkKey === card.__adkKey) { dup = secs[di]; break; } }
                else if (card.classList.contains('dragon-avatar')) dup = q('.dragon-avatar', home);
              }
              if (home && !dup) home.appendChild(card); else card.remove();
            }
          } catch (e) {}
        }
        restCard(card);
      }
      if (r.ov) { var ov = getEl(r); if (ov) { ov.classList.remove('adk-free'); restOv(ov); } }
      if (r.shell) shellCols();
    }
    function floatOff(k) {
      var r = reg(k); if (!r) return;
      var wn = W(k, r.dm); wn.mode = 'home'; wn.min = false; wn.max = false;
      parkW(k); save(); dockPaint(); winsPaint();
    }
    function toggleFloat(k) { var r = reg(k); if (!r) return; var wn = W(k, r.dm);
      if (wn.mode === 'float') floatOff(k); else floatOn(k); focusW(k); }
    function focusW(k) {
      var r = reg(k); if (!r) return; var card = cardOf(r); if (!card) return;
      var wn = W(k, r.dm);
      var all = allRegs();
      for (var i = 0; i < all.length; i++) { var c2 = cardOf(all[i]); if (c2) c2.classList.toggle('adk-focus', all[i].k === k && wn.mode === 'float'); }
      if (wn.mode === 'float') { wn.z = bump(); zApply(r, card, wn); save();
        /* v200 · el foco del teclado también entra en la ventana (Esc cierra la enfocada; la barra frena el foco por defecto al arrastrar) */
        try { if (!card.contains(document.activeElement)) { if (!card.hasAttribute('tabindex')) card.setAttribute('tabindex', '-1'); card.focus({ preventScroll: true }); } } catch (e) {} }
      winsPaint();
    }
    function minW(k) {
      var r = reg(k); if (!r) return; var card = cardOf(r); if (!card) return;
      var wn = W(k, r.dm); wn.min = true;
      if (r.softMin) {
        /* v162: minimizar «suave» — la ventana comparte elemento con la UI de
           siempre (modo documento ⇄ compositor del chat): NUNCA se oculta.
           Se aparca la carcasa, se vuelve al estado normal y queda el icono. */
        parkW(k);
        try { if (r.smGo) r.smGo(); } catch (e) {}
        dockPaint(); save(); return;
      }
      card.classList.add('adk-min');
      if (r.ov) { var ov = getEl(r); if (ov) ov.classList.add('adk-free'); }
      if (r.shell) shellCols();
      dockPaint(); save(); winsPaint();
    }
    function unminW(k) {
      var r = reg(k); if (!r) return; var card = cardOf(r); if (!card) return;
      var wn = W(k, r.dm); wn.min = false;
      if (r.softMin) {
        /* v162: el icono re-abre la hoja; adopt la re-flota solo (observer) */
        save(); dockPaint();
        try { if (r.smBack) r.smBack(); } catch (e) {}
        return;
      }
      card.classList.remove('adk-min');
      if (wn.mode === 'float' && !card.classList.contains('adk-float')) floatOn(k);
      if (r.ov && wn.mode !== 'float') { var ov = getEl(r); if (ov) { ov.classList.remove('adk-free'); restOv(ov); } }
      if (r.shell) shellCols();
      focusW(k); dockPaint(); save();
    }
    function closeW(k) {
      var r = reg(k); if (!r) return;
      var wn = W(k, r.dm), card = cardOf(r);
      wn.min = false; if (card) card.classList.remove('adk-min');
      if (r.side) { /* «cerrar» un sidebar = devolverlo a casa y plegarlo */
        wn.mode = 'home'; parkW(k);
        try { if (r.closer) r.closer(); } catch (e) {}
        dockPaint(); save(); return;
      }
      if (r.ov && wn.mode !== 'float') { var ov = getEl(r); if (ov) { ov.classList.remove('adk-free'); restOv(ov); } }
      try { if (r.fn) r.fn(); else if (r.cl) { var el = getEl(r), b = el && q(r.cl, el); if (b) b.click(); } } catch (e) {}
      /* v161: aparcar la carcasa al cerrar (los estilos inline no se quedan
         pegados en la próxima apertura), conservando el modo elegido */
      setTimeout(function () { try { if (!isOpen(r)) parkW(k); winsPaint(); } catch (e) {} }, 80);
      dockPaint(); save(); winsPaint();
    }

    /* ═══════════════ v200 · maximizar · organizar · Esc ═══════════════════ */
    function maxW(k) {
      var r = reg(k); if (!r) return; var card = cardOf(r); if (!card) return; var wn = W(k, r.dm);
      if (wn.mode !== 'float' || !card.classList.contains('adk-float')) floatOn(k);
      wn = W(k, r.dm);
      if (wn.max) { wn.max = false; card.classList.remove('adk-max'); if (wn.prev) { wn.x = wn.prev.x; wn.y = wn.prev.y; wn.w = wn.prev.w; wn.h = wn.prev.h; } }
      else { wn.prev = { x: wn.x, y: wn.y, w: wn.w, h: wn.h }; wn.max = true; card.classList.add('adk-max'); }
      geo(card, fit(wn)); focusW(k); save(); winsPaint();
    }
    function arrange(mode) {
      if (phone()) return; var fl = floating(); if (!fl.length) return;
      try { if (window.BytgonLateral && window.BytgonLateral.cerrar) window.BytgonLateral.cerrar(); } catch (e) {}   /* v278: al organizar las ventanas se cierra el subsidebar (les deja el sitio) */
      var o = origin(), i;
      if (mode === 'tile') {
        var n = fl.length, cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols);
        var X0 = o.x - 20, Y0 = 8, AW = window.innerWidth - X0 - 8, AH = window.innerHeight - Y0 - 8, gap = 8;
        if (AW < 480) { X0 = 8; AW = window.innerWidth - 16; }
        var cw = Math.floor((AW - gap * (cols - 1)) / cols), ch = Math.floor((AH - gap * (rows - 1)) / rows);
        for (i = 0; i < n; i++) { var wn = fl[i].wn, r = fl[i].r, c = i % cols, rw = Math.floor(i / cols);
          wn.max = false; fl[i].card.classList.remove('adk-max');
          wn.w = Math.max(mnw(r), cw); wn.h = Math.max(mnh(r), ch); wn.x = X0 + c * (cw + gap); wn.y = Y0 + rw * (ch + gap); var fv1 = fit(wn); wn.x = fv1.x; wn.y = fv1.y; wn.w = fv1.w; wn.h = fv1.h; geo(fl[i].card, wn); }
      } else {
        for (i = 0; i < fl.length; i++) { var wn2 = fl[i].wn; wn2.max = false; fl[i].card.classList.remove('adk-max');
          wn2.w = Math.min(wn2.w, Math.round(window.innerWidth * 0.72)); wn2.h = Math.min(wn2.h, Math.round(window.innerHeight * 0.78));
          wn2.x = o.x + (i % 8) * 30; wn2.y = o.y + (i % 8) * 30; var fv2 = fit(wn2); wn2.x = fv2.x; wn2.y = fv2.y; wn2.w = fv2.w; wn2.h = fv2.h; geo(fl[i].card, wn2); }
      }
      save(); winsPaint();
    }
    function minAll() { floating().forEach(function (f) { try { minW(f.r.k); } catch (e) {} }); }
    function closeAll() { /* todas las ventanas abiertas del escritorio (libres o minimizadas), nunca los apartados del sidebar */
      var all = allRegs(); for (var i = 0; i < all.length; i++) { var r = all[i], wn = st.wins[r.k]; if (r.side || !wn || wn.mode !== 'float') continue; try { if (isOpen(r)) closeW(r.k); } catch (e) {} } }
    function topWin() { var fl = floating(); return fl.length ? fl[fl.length - 1] : null; }
    /* control «Ventanas» */
    var winsEl = null;
    function ensureWins() {
      if (winsEl) return winsEl;
      winsEl = document.createElement('div'); winsEl.id = 'adkWins';
      winsEl.innerHTML = BytgonEmoji.html('<div class="adk-wpop" role="menu" aria-label="Ventanas abiertas"></div><button type="button" class="adk-wb" aria-haspopup="true" aria-expanded="false" title="Ventanas abiertas: traer al frente, cascada, mosaico, minimizar o cerrar todas">' + BytgonEmoji.svg('app-window') + '<span class="adk-wn">0</span></button>');
      document.body.appendChild(winsEl);
      var b = q('.adk-wb', winsEl);
      b.addEventListener('click', function (e) { e.stopPropagation(); winsEl.classList.toggle('open'); b.setAttribute('aria-expanded', winsEl.classList.contains('open') ? 'true' : 'false'); if (winsEl.classList.contains('open')) winsPop(); });
      document.addEventListener('pointerdown', function (e) { try { if (winsEl.classList.contains('open') && !winsEl.contains(e.target)) winsEl.classList.remove('open'); } catch (_) {} }, true);
      return winsEl;
    }
    function winsPop() {
      var pop = q('.adk-wpop', winsEl); if (!pop) return; var fl = floating(); var top = fl.length ? fl[fl.length - 1].r.k : null; var html = '<div class="adk-wt">Abiertas</div>';
      fl.slice().reverse().forEach(function (f) { html += '<button type="button" data-w="' + f.r.k + '" class="' + (f.r.k === top ? 'adk-wcur' : '') + '"><span class="adk-dpi" aria-hidden="true">' + f.r.ic + '</span><span>' + f.r.tt + '</span></button>'; });
      html += '<div class="adk-wsep"></div><button type="button" data-a="cascade">' + BytgonEmoji.svg('layers') + '<span>Cascada</span></button><button type="button" data-a="tile">' + BytgonEmoji.svg('layout-grid') + '<span>Mosaico</span></button><button type="button" data-a="min">' + BytgonEmoji.svg('minus') + '<span>Minimizar todas</span></button><button type="button" data-a="close">' + BytgonEmoji.svg('x') + '<span>Cerrar todas</span></button>';
      pop.innerHTML = BytgonEmoji.html(html);
      qa('button[data-w]', pop).forEach(function (bt) { bt.addEventListener('click', function (e) { e.stopPropagation(); winsEl.classList.remove('open'); focusW(bt.dataset.w); }); });
      qa('button[data-a]', pop).forEach(function (bt) { bt.addEventListener('click', function (e) { e.stopPropagation(); winsEl.classList.remove('open'); var a = bt.dataset.a; if (a === 'cascade' || a === 'tile') arrange(a); else if (a === 'min') minAll(); else closeAll(); }); });
    }
    function winsPaint() {
      try { if (!activo() || phone()) { if (winsEl) winsEl.classList.remove('on', 'open'); return; }
        var fl = floating(); var el = ensureWins(); el.classList.toggle('on', fl.length > 0); var n = q('.adk-wn', el); if (n && n.textContent !== String(fl.length)) n.textContent = String(fl.length);   /* v278: solo si cambia */
        if (!fl.length) el.classList.remove('open'); else if (el.classList.contains('open')) winsPop(); } catch (e) {}
    }
    function onEsc(e) {
      try { if (e.key !== 'Escape' || !activo()) return; var t = e.target; var r = null;
        var card = t && t.closest ? t.closest('.adk-float') : null;
        if (card && card.__adk) r = reg(card.__adk); /* el foco está dentro de una ventana libre: esa es la que cierra */
        else { if (t && t.closest && t.closest('input,textarea,select,[contenteditable]')) return; var top = topWin(); if (!top) return; r = top.r; }
        if (!r) return; var wn = st.wins[r.k]; if (!wn || wn.mode !== 'float') return;
        if (r.side) { floatOff(r.k); e.stopPropagation(); return; }
        if (r.esc) { closeW(r.k); e.stopPropagation(); } /* solo la enfocada: los oyentes de Esc de otras ventanas (Nexus, contexto) no deben cerrar también la suya */ } catch (_) {}
    }

    /* ═══════════════ cromo: barra con semáforos por ventana ═════════════════ */
    function barBtn(cls, sym, tip) {
      var IC = { c: 'x', m: 'minus', z: 'pin', x: 'maximize', t: 'sun-moon' }; /* v200: fijar = chincheta; maximizar = nuevo */ /* v182: iconos de línea de la hoja (antes × – + ◐ convertidos al vuelo por el motor antiguo) */
      var inner = (window.BytgonEmoji && IC[cls]) ? BytgonEmoji.svg(IC[cls]) : sym;
      return '<button type="button" class="adk-tl ' + cls + '" title="' + tip + '" aria-label="' + tip + '">' + inner + '</button>';
    }
    function ensureBar(r, card) {
      if (q(':scope > .adk-bar', card)) return;
      var bar = document.createElement('div');
      bar.className = 'adk-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Ventana: ' + String(r.tt).replace(/"/g, ''));
      bar.innerHTML =
        BytgonEmoji.html(barBtn('c', '×', 'Cerrar') +
        barBtn('m', '–', 'Minimizar al lateral') +
        barBtn('x', '⤢', 'Maximizar ⇄ restaurar') +
        barBtn('z', '+', r.side ? 'Devolver a su sitio ⇄ ventana libre (también doble-clic)' : 'Fijar a su sitio ⇄ ventana libre (también doble-clic)') +
        barBtn('t', '◐', 'Día ⇄ Noche (toda la casa)') +
        '<span class="adk-ic" aria-hidden="true">' + r.ic + '</span><b class="adk-tt">' + r.tt + '</b>' +
        '<span class="adk-hint">arrastra para mover · <svg class="bgi bgi-fill bgi-green bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> fija ⇄ libera</span>');
      card.insertBefore(bar, card.firstChild);
      /* v161.1: ningún clic de la barra debe burbujear al contenido — hay
         modales (zoom de imagen) que se CIERRAN con cualquier clic */
      bar.addEventListener('click', function (e) { e.stopPropagation(); });
      q('.adk-tl.c', bar).addEventListener('click', function (e) { e.stopPropagation(); closeW(r.k); });
      q('.adk-tl.m', bar).addEventListener('click', function (e) { e.stopPropagation(); minW(r.k); });
      q('.adk-tl.z', bar).addEventListener('click', function (e) { e.stopPropagation(); toggleFloat(r.k); });
      q('.adk-tl.x', bar).addEventListener('click', function (e) { e.stopPropagation(); maxW(r.k); });
      q('.adk-tl.t', bar).addEventListener('click', function (e) { e.stopPropagation();
        try { if (window.byToggleTheme) window.byToggleTheme(); else if (window.BytgonTheme) window.BytgonTheme.toggle(); } catch (_) {} });
      bar.addEventListener('dblclick', function (e) { if (!e.target.closest('.adk-tl')) toggleFloat(r.k); });
      /* arrastrar la barra = mover (o arrancar, si estaba fija) — umbral 9px */
      bar.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || e.target.closest('.adk-tl') || !activo()) return;
        var wn = W(r.k, r.dm); focusW(r.k);
        if (phone() || wn.max) return; /* v200: hoja o maximizada: no se arrastra */
        var sx = e.clientX, sy = e.clientY, suelta = (wn.mode === 'float' && card.classList.contains('adk-float')), ox = wn.x, oy = wn.y, moved = false;
        document.body.classList.add('adk-grab');
        function mv(ev) {
          var dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (!suelta) {
            if (Math.abs(dx) + Math.abs(dy) < 9) return;
            suelta = true; moved = true;
            var rect = card.getBoundingClientRect();
            var w0 = Math.max(mnw(r), Math.min(Math.round(rect.width), window.innerWidth - 16));
            floatOn(r.k, clampX(ev.clientX - Math.round(w0 * 0.35), w0), clampY(ev.clientY - 14, Math.round(rect.height)));
            wn = W(r.k, r.dm); sx = ev.clientX; sy = ev.clientY; ox = wn.x; oy = wn.y;
            card.classList.add('adk-drag'); return;
          }
          moved = true;
          wn.x = clampX(ox + dx, wn.w); wn.y = clampY(oy + dy, wn.h);
          card.style.left = wn.x + 'px'; card.style.top = wn.y + 'px';
        }
        function up() { card.classList.remove('adk-drag'); document.body.classList.remove('adk-grab');
          if (moved) save();
          window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); }
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
        e.preventDefault();
      });
    }

    /* puntitos 🟢🟡 en la cabecera propia de sidebars/apartados */
    function ensureMinis(r) {
      var h = r.handle; if (!h || q(':scope > .adk-minis', h)) return;
      var sp = document.createElement('span');
      sp.className = 'adk-minis';
      sp.innerHTML =
        BytgonEmoji.html('<button type="button" class="adk-mini g" title="Abrir como ventana (también con doble clic o arrastrando hacia un lado)" aria-label="Abrir ' + String(r.tt).replace(/"/g, '') + ' como ventana">' + BytgonEmoji.svg('maximize-2') + '</button>' +
        '<button type="button" class="adk-mini m" title="Minimizar al lateral" aria-label="Minimizar ' + String(r.tt).replace(/"/g, '') + ' al lateral">' + BytgonEmoji.svg('minus') + '</button>');
      h.appendChild(sp);
      q('.adk-mini.g', sp).addEventListener('click', function (e) {
        e.stopPropagation(); e.preventDefault();
        var wn = W(r.k, r.dm), card = getEl(r); if (!card) return;
        if (wn.mode === 'float' && card.classList.contains('adk-float')) { floatOff(r.k); return; }
        var rect = card.getBoundingClientRect();
        floatOn(r.k, clampX(Math.round(rect.left) + 26, Math.round(rect.width)), clampY(Math.round(rect.top) + 10, Math.round(rect.height)));
        focusW(r.k);
      });
      q('.adk-mini.m', sp).addEventListener('click', function (e) { e.stopPropagation(); e.preventDefault(); minW(r.k); });
    }
    /* la cabecera propia (h4 / .cs-head / .la-head) también arrastra */
    function ensureHandle(r) {
      var h = r.handle; if (!h || h.__adkH) return; h.__adkH = 1;
      h.addEventListener('pointerdown', function (e) {
        if (e.button !== 0 || !activo()) return;
        if (e.target.closest('.adk-minis,button,input,select,textarea,a,label,.adk-bar')) return;
        if (phone()) return; /* v200: en el teléfono la cabecera solo pliega (el apartado no se separa) */
        var card = getEl(r); if (!card) return;
        var wn = W(r.k, r.dm);
        var sx = e.clientX, sy = e.clientY, moved = false;
        var suelta = (wn.mode === 'float' && card.classList.contains('adk-float'));
        var ox = wn.x, oy = wn.y;
        if (suelta) focusW(r.k);
        function mv(ev) {
          var dx = ev.clientX - sx, dy = ev.clientY - sy;
          if (!suelta) {
            var ax = Math.abs(dx), ay = Math.abs(dy);
            if (r.rep && r.k !== 'dragon') { /* v183: apartado del sidebar — vertical = reordenar (bytgon-sidebar.js); hacia un lado = ventana */
              if (ay > 8 && ay > ax * 1.2) { up(); return; }
              if (ax < 24 || ax < ay * 1.2) return;
            } else if (ax + ay < 9) return;
            suelta = true; moved = true;
            document.body.classList.add('adk-grab');
            floatOn(r.k, clampX(ev.clientX - 70, 280), clampY(ev.clientY - 12, 150));
            focusW(r.k);
            wn = W(r.k, r.dm); sx = ev.clientX; sy = ev.clientY; ox = wn.x; oy = wn.y;
            card.classList.add('adk-drag'); return;
          }
          if (!moved) { document.body.classList.add('adk-grab'); card.classList.add('adk-drag'); }
          moved = true;
          wn.x = clampX(ox + dx, wn.w); wn.y = clampY(oy + dy, wn.h);
          card.style.left = wn.x + 'px'; card.style.top = wn.y + 'px';
        }
        function up() {
          card.classList.remove('adk-drag'); document.body.classList.remove('adk-grab');
          if (moved) { save(); h.__adkSq = 1; setTimeout(function () { h.__adkSq = 0; }, 260); }
          window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
        }
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
      });
      /* tras un arrastre, ese clic residual no debe plegar/abrir nada. Se caza
         en document (captura): corre ANTES que el onclick de plegado del h4 */
      if (!window.__adkSqG) { window.__adkSqG = 1;
        document.addEventListener('click', function (e) { try {
          var t = e.target && e.target.closest ? e.target.closest('h4,.cs-head,.la-head') : null;
          if (t && t.__adkSq) { e.stopImmediatePropagation(); e.stopPropagation(); e.preventDefault(); }
        } catch (_) {} }, true);
      }
    }

    function adopt(r) {
      var card = cardOf(r); if (!card) return;
      if (!card.__adk) {
        card.__adk = r.k;
        if (r.side) card.classList.add('adk-side');
        ensureBar(r, card);
        card.addEventListener('pointerdown', function () { try {
          if (!activo()) return; var wn = W(r.k, r.dm);
          if (wn.mode === 'float' && card.classList.contains('adk-float') && wn.z !== zTop) focusW(r.k); } catch (e) {} }, true);
        edgeRz(card,
          function () { var wn = W(r.k, r.dm); return !!(activo() && wn.mode === 'float' && !wn.min && !wn.max && !phone() && card.classList.contains('adk-float')); },
          function () { var wn = W(r.k, r.dm); if (wn.z !== zTop) focusW(r.k); },
          function (x, y, w2, h2) { card.style.left = x + 'px'; card.style.top = y + 'px'; card.style.width = w2 + 'px'; card.style.height = h2 + 'px'; },
          function (x, y, w2, h2) { var wn = W(r.k, r.dm); wn.x = x; wn.y = y; wn.w = w2; wn.h = h2; save(); },
          function () { return mnw(r); }, function () { return mnh(r); });
        if (r.rebar) {
          try { new MutationObserver(function () {
            clearTimeout(card.__adkRb);
            card.__adkRb = setTimeout(function () { try { ensureBar(r, card); } catch (e) {} }, 60);
          }).observe(card, { childList: true }); } catch (e) {}
        }
        if (!r.el) { /* vigía de atributos (solo registros por selector) */
          var el0 = getEl(r);
          if (el0 && !el0.__adkAt) { el0.__adkAt = 1;
            try { new MutationObserver(function () {
              clearTimeout(el0.__adkAtT);
              el0.__adkAtT = setTimeout(function () { try { adopt(r); dockPaint(); } catch (e) {} }, 60);
            }).observe(el0, { attributes: true, attributeFilter: ['style', 'class'] }); } catch (e) {}
          }
        }
      } else if (r.rebar) ensureBar(r, card);
      if (r.side) { try { ensureMinis(r); ensureHandle(r); } catch (e) {} }
      /* título dinámico (modal MCP cambia según el flujo) */
      if (r.dyn) { try { var t = q(r.dyn), b = q(':scope > .adk-bar .adk-tt', card);
        var I18 = window.BytgonI18n, tO = t ? (I18 ? I18.orig(t) : t.textContent) : ''; if (t && b && tO && (I18 ? I18.orig(b) : b.textContent) !== tO) BytgonEmoji.setText(b, tO); } catch (e) {} }   /* v255 */

      var wn = W(r.k, r.dm);
      var open = isOpen(r);
      /* v162 — softMin: el elemento compartido JAMÁS lleva adk-min; y si el
         usuario re-abre a mano (⤢) con el icono vivo, el icono se retira */
      if (r.softMin) {
        if (card.classList.contains('adk-min')) card.classList.remove('adk-min');
        if (wn.min && document.body.classList.contains('cc-doc')) { wn.min = false; save(); dockPaint(); }
      }
      if (activo() && open) {
        if (wn.min && !r.softMin && !card.classList.contains('adk-min')) { card.classList.add('adk-min');
          if (r.ov) { var ov = getEl(r); if (ov) ov.classList.add('adk-free'); }
          if (r.shell) shellCols(); }
        /* MODO MAC POR DEFECTO: si su modo (elegido o de cuna) es libre, nace libre */
        if (wn.mode === 'float' && !wn.min && !card.classList.contains('adk-float')) {
          if (!r.softMin || document.body.classList.contains('cc-doc')) floatOn(r.k);
        }
      } else if (!open) {
        /* cerrada de verdad: la carcasa vuelve a su sitio (modo recordado) */
        if (card.classList.contains('adk-float') || card.classList.contains('adk-min') || card.__adk0) parkW(r.k);
      }
    }

    /* ═══════ sidebar del chat: apartados + sidebars enteros como ventanas ═══ */
    function icFrom(h) {
      try { var d = h && h.getAttribute && h.getAttribute('data-adk-ic'); if (d) return d; } catch (e) {}
      var b = h && q('.bfi', h); return b ? b.outerHTML : '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-app-window"/></svg>';
    }
    function scanSide() {
      var shell = q('.chat-shell');
      var list = [];
      if (!shell) {
        /* sin vista de chat: las secciones flotantes huérfanas se retiran */
        for (var k in REGS) { var r0 = REGS[k];
          if (r0 && r0.side && r0.el) {
            if (r0.rep && r0.el.isConnected && r0.el.parentNode === document.body) { try { r0.el.remove(); } catch (e) {} }
            if (!r0.el.isConnected) delete REGS[k];
          } }
        SIDES = []; return;
      }
      function mk(key, el, handle, tt, ic, extra) {
        if (!el || !handle) return;
        var old = REGS[key];
        if (old && old.el && old.el !== el) {
          /* re-render: el gemelo viejo (reparentado al body) se retira */
          if (old.rep && old.el.isConnected && old.el.parentNode === document.body) { try { old.el.remove(); } catch (e) {} }
        }
        var r = (old && old.el === el) ? old : (function () {
          var n = { k: key, el: el, side: 1, dm: 'home', ov: 0, tt: tt, ic: ic, op: opYes };
          for (var p in extra) n[p] = extra[p];
          return n;
        })();
        r.el = el; r.handle = handle; REGS[key] = r; list.push(r);
      }
      var cs = q(':scope > .chat-side', shell);
      if (cs) mk('cside', cs, q('.cs-head', cs) || cs, 'Configuración', '<span class="bfi bfi-ln" aria-hidden="true" data-bi="settings"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-settings"/></svg></span>',
        { shell: 'cs', mw: 270, mh: 300, op: sideOp,
          closer: function () { try { var b = q('#csToggle'); if (b) b.click(); } catch (e) {} } });
      var la = q(':scope > .la-side', shell);
      if (la) mk('laside', la, q('.la-head', la) || la, 'Actividad', '<span class="bfi bfi-ln" aria-hidden="true" data-bi="activity"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-activity"/></svg></span>',
        { shell: 'la', mw: 300, mh: 300, op: sideOp,
          closer: function () { try { var b = q('#laClose'); if (b) b.click(); } catch (e) {} } });
      /* v162 — el avatar del dragón también se separa (asa: su placa de nombre;
         la imagen queda libre para el drop de imágenes y sus botones) */
      var dg = q('.chat-side .dragon-avatar', shell);
      if (dg) mk('dragon', dg, q('.dragon-meta', dg) || dg, 'Bytgon Dragon', '🐉',
        { rep: 1, mw: 240, mh: 220 });
      qa('.chat-side .cs-section', shell).forEach(function (sec) {
        var h4 = q(':scope > h4', sec); if (!h4) return;
        if (!sec.__adkKey) { /* clave y título cacheados: cero trabajo por tick */
          var tt0 = cleanTitle(h4) || 'Apartado';
          sec.__adkTt = tt0; sec.__adkKey = 'sec_' + (slug(tt0) || 'x');
        }
        mk(sec.__adkKey, sec, h4, sec.__adkTt, icFrom(h4), { rep: 1, sec: 1, mw: 360, mh: 260,   /* v279: mínimos de una ventana que se puede usar */
          closer: function () { try { sec.classList.add('collapsed'); } catch (e) {} } });
      });
      /* apartados que YA flotan (reparentados al body): siguen vivos */
      for (var k2 in REGS) { var r2 = REGS[k2];
        if (r2 && r2.side && r2.rep && r2.el && r2.el.isConnected && list.indexOf(r2) < 0) list.push(r2);
      }
      SIDES = list;
    }
    /* columnas de la parrilla del chat cuando un sidebar sale a ventana */
    function shellCols() {
      try {
        var sh = q('.chat-shell'); if (!sh) return;
        function out(kk) { var rr = REGS[kk]; if (!rr || !rr.el || !rr.el.isConnected) return false;
          return rr.el.classList.contains('adk-float') || rr.el.classList.contains('adk-min'); }
        var csOut = out('cside'), laOut = out('laside');
        if (!csOut && !laOut) { if (sh.__adkCols) { sh.style.gridTemplateColumns = ''; sh.__adkCols = 0; } return; }
        var cs = (csOut || sh.classList.contains('collapsed')) ? '0 0' : 'var(--cs-w,280px) 6px';
        var la = (laOut || sh.classList.contains('la-closed')) ? '0 0' : '6px var(--la-w,380px)';
        var v = cs + ' minmax(0,1fr) ' + la;
        if (sh.style.gridTemplateColumns !== v) { sh.style.gridTemplateColumns = v; sh.__adkCols = 1; }
      } catch (e) {}
    }

    /* ═══════ modales genéricos (.modal): zoom de imagen, skills, etc. ═══════ */
    function scanModals() {
      DYNM = DYNM.filter(function (r) { return r.el && r.el.isConnected; });
      qa('body > .modal').forEach(function (m) {
        if (m.__adkReg) return;
        var card = m.firstElementChild; if (!card) return;
        var h3 = q('.modal-head h3', m);
        var tt = (h3 ? cleanTitle(h3) : '') || 'Ventana';
        var key = 'mod_' + (slug(tt) || 'x');
        var r = { k: key, el: m, cd: ':first', ov: 1, tt: tt, ic: '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-app-window"/></svg>', dm: 'float', mw: 300, mh: 180, op: opYes,
          fn: function () { try { var b = q('[data-close]', m); if (b) { b.click(); return; } } catch (e) {}
            try { m.click(); } catch (e) {} } };
        m.__adkReg = r; REGS[key] = r; DYNM.push(r);
      });
    }

    /* ═══════════ 🧲 DOCKS LATERALES de minimizadas (izq → dcha → ➕) ═════════ */
    function ensureDocks() {
      if (!dockL) { dockL = document.createElement('div'); dockL.id = 'adkDockL';
        dockL.setAttribute('role', 'toolbar'); dockL.setAttribute('aria-label', 'Ventanas minimizadas (izquierda)');
        document.body.appendChild(dockL); }
      if (!dockR) { dockR = document.createElement('div'); dockR.id = 'adkDockR';
        dockR.setAttribute('role', 'toolbar'); dockR.setAttribute('aria-label', 'Ventanas minimizadas (derecha)');
        document.body.appendChild(dockR); }
    }
    function dockBtn(r) {
      var d = document.createElement('button');
      d.type = 'button'; d.className = 'adk-dk'; d.innerHTML = BytgonEmoji.html(r.ic);
      d.setAttribute('data-lbl', r.tt); d.title = BytgonEmoji.text(r.tt + ' — clic para desplegar');
      d.setAttribute('aria-label', 'Desplegar ' + r.tt);
      d.addEventListener('click', function () { unminW(r.k); });
      return d;
    }
    function dockMore(rest) {
      var w = document.createElement('span'); w.className = 'adk-dockmore';
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'adk-dk'; BytgonEmoji.setText(b, '+' + rest.length);
      b.title = BytgonEmoji.text(rest.length + ' ventanas más — pasa el ratón o toca para verlas');
      b.setAttribute('aria-label', 'Ver ' + rest.length + ' ventanas minimizadas más');
      b.setAttribute('aria-haspopup', 'true');
      b.addEventListener('click', function (e) { e.stopPropagation(); w.classList.toggle('open');
        b.setAttribute('aria-expanded', w.classList.contains('open') ? 'true' : 'false'); });
      var pop = document.createElement('span'); pop.className = 'adk-dockpop'; pop.setAttribute('role', 'menu');
      rest.forEach(function (r) {
        var it = document.createElement('button'); it.type = 'button'; it.setAttribute('role', 'menuitem');
        it.innerHTML = BytgonEmoji.html('<span class="adk-dpi" aria-hidden="true">' + r.ic + '</span><span>' + r.tt + '</span>');
        it.addEventListener('click', function (e) { e.stopPropagation(); w.classList.remove('open'); unminW(r.k); });
        pop.appendChild(it);
      });
      w.appendChild(b); w.appendChild(pop);
      return w;
    }
    function dockPaint() {
      if (!dockL || !dockR) return;
      var vivos = [];
      if (activo()) { var all = allRegs();
        for (var i = 0; i < all.length; i++) { var r0 = all[i], wn0 = st.wins[r0.k];
          if (!wn0 || !wn0.min) continue;
          if (!isOpen(r0)) { wn0.min = false; var c2 = cardOf(r0); if (c2) c2.classList.remove('adk-min');
            if (r0.ov && wn0.mode !== 'float') { var o2 = getEl(r0); if (o2) { o2.classList.remove('adk-free'); restOv(o2); } }
            continue; }
          vivos.push(r0); } }
      var itemH = (chica() ? 40 : 44) + 8;
      var cap = Math.max(1, Math.floor((window.innerHeight * 0.5 - DOCK_TOP) / itemH));
      if (phone()) cap = 999; /* v200: en el teléfono el dock es UNA fila deslizable bajo la barra del chat */
      var sig = vivos.map(function (r) { return r.k; }).join(',') + '|' + cap;
      if (dockL.__sig === sig) return;
      dockL.__sig = sig;
      dockL.innerHTML = ''; dockR.innerHTML = '';
      var izq = vivos.slice(0, cap);
      var der, resto = [];
      if (vivos.length <= cap) der = [];
      else if (vivos.length <= cap * 2) der = vivos.slice(cap);
      else { der = vivos.slice(cap, cap * 2 - 1); resto = vivos.slice(cap * 2 - 1); }
      izq.forEach(function (r) { dockL.appendChild(dockBtn(r)); });
      der.forEach(function (r) { dockR.appendChild(dockBtn(r)); });
      if (resto.length) dockR.appendChild(dockMore(resto));
    }

    /* ══ compositor en MODO DOCUMENTO: iconos en una línea con ➕ (v161) ══════
       Independiente del interruptor 🖥: el solapado de iconos era un bug del
       modo documento en sí. Los botones se MUEVEN (listeners intactos) a una
       barra superior y vuelven a su sitio exacto al salir (marcadores). */
    function ccbarSync() {
      var inner = q('.chat-composer-inner'); if (!inner) return;
      var row = q('.cc-row', inner); if (!row) return;
      var docOn = document.body.classList.contains('cc-doc');
      var bar = inner.__ccbar && inner.__ccbar.isConnected ? inner.__ccbar : null;
      if (!docOn) {
        if (!bar) return;
        /* devolver cada botón a su marcador y retirar la barra; si un botón
           se inyectó DURANTE el modo documento (sin marcador), no se pierde:
           vuelve a cc-row delante del textarea (v161.1) */
        qa('.cc-btn', bar).forEach(function (b) {
          if (b.classList.contains('adk-more')) return;
          var mk2 = b.__adkCcMk;
          try {
            if (mk2 && mk2.isConnected) { mk2.parentNode.insertBefore(b, mk2); mk2.remove(); }
            else { var ta = q('.cc-textarea', row); if (ta) row.insertBefore(b, ta); else row.appendChild(b); }
            b.__adkCcMk = null;
          } catch (e) {}
        });
        try { bar.remove(); } catch (e) {}
        inner.__ccbar = null;
        return;
      }
      if (!bar) {
        bar = document.createElement('div'); bar.className = 'adk-ccbar';
        bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Acciones del compositor');
        var mw = document.createElement('span'); mw.className = 'adk-morewrap';
        var mb = document.createElement('button'); mb.type = 'button'; mb.className = 'cc-btn adk-more';
        BytgonEmoji.setText(mb, '＋'); mb.title = 'Más opciones'; mb.setAttribute('aria-haspopup', 'true'); mb.setAttribute('aria-expanded', 'false');
        var pop = document.createElement('span'); pop.className = 'adk-morepop'; pop.setAttribute('role', 'menu');
        mb.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation();
          mw.classList.toggle('open'); mb.setAttribute('aria-expanded', mw.classList.contains('open') ? 'true' : 'false'); });
        /* el cierre al tocar fuera lo lleva UN cazador global (sin fugas) */
        mw.appendChild(mb); mw.appendChild(pop);
        bar.appendChild(mw);
        inner.__ccbar = bar; bar.__mw = mw; bar.__pop = pop;
        var att = q('.cc-attachments', inner);
        try { inner.insertBefore(bar, att || row); } catch (e) { try { inner.insertBefore(bar, row); } catch (e2) {} }
      }
      /* mover a la barra los cc-btn que sigan (o hayan sido inyectados) en cc-row */
      qa(':scope > .cc-btn', row).forEach(function (b) {
        try {
          var mk3 = document.createElement('i'); mk3.className = 'adk-mk'; mk3.style.display = 'none';
          row.insertBefore(mk3, b); b.__adkCcMk = mk3;
          if (b.classList.contains('send')) bar.appendChild(b);
          else bar.insertBefore(b, bar.__mw);
        } catch (e) {}
      });
      ccbarFit(bar);
    }
    function ccbarFit(bar) {
      try {
        var mw = bar.__mw, pop = bar.__pop; if (!mw || !pop) return;
        /* v161.1 — firma de corte: recolocar mueve nodos y eso re-dispara el
           observer de body → sin esta firma, con overflow había un bucle
           perpetuo a ~7Hz. Solo se recalcula si cambia el ancho o el nº de
           botones (el total bar+➕ es invariante durante la recolocación). */
        var sig = bar.clientWidth + '|' + qa('.cc-btn', bar).length;
        if (bar.__fitSig === sig) return;
        bar.__fitSig = sig;
        var guard = 40;
        /* 1) recuperar del ➕ lo que quepa */
        while (pop.firstElementChild && guard--) {
          var back = pop.firstElementChild;
          bar.insertBefore(back, mw);
          if (bar.scrollWidth > bar.clientWidth + 1) { pop.insertBefore(back, pop.firstElementChild); break; }
        }
        /* 2) esconder en el ➕ hasta caber (nunca el enviar ni el propio ➕) */
        guard = 40;
        while (bar.scrollWidth > bar.clientWidth + 1 && guard--) {
          var cand = null, kids = qa(':scope > .cc-btn', bar);
          for (var i = kids.length - 1; i >= 0; i--) { var b = kids[i];
            if (b.classList.contains('send') || b.classList.contains('adk-more')) continue;
            cand = b; break; }
          if (!cand) break;
          pop.insertBefore(cand, pop.firstElementChild);
        }
        var n = pop.children.length;
        bar.classList.toggle('has-more', n > 0);
        var mb = q('.adk-more', mw); if (mb) BytgonEmoji.setText(mb, n > 0 ? '＋' + n : '＋');
      } catch (e) {}
    }

    /* ══════════════ interruptor 🖥 + modo clásico intacto ═══════════════════ */
    function ensureToggle() {
      if (document.getElementById('adkToggle')) return true;
      var ref = document.getElementById('ccPcCtrl') || document.getElementById('ccPcFolder') || document.getElementById('ccSearch');
      if (!ref || !ref.parentNode) return false;
      var b = document.createElement('button');
      b.className = 'cc-btn'; b.id = 'adkToggle'; b.type = 'button';
      b.innerHTML = '<span class="bfi bfi-ln" data-bi="app-window" style="font-size:1.7em" aria-hidden="true"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-app-window"/></svg></span>';
      b.title = 'ESCRITORIO Mac del admin (ACTIVO por defecto): toda ventana nace libre — muévela por su barra, redimensiona por bordes y esquinas, al lateral, la fija a su sitio. Los apartados del sidebar y los paneles de Configuración/Actividad también se separan arrastrando su cabecera. Clic aquí = modo clásico.';
      b.setAttribute('aria-label', 'Alternar escritorio de ventanas del admin');
      b.setAttribute('aria-pressed', st.on ? 'true' : 'false'); b.classList.toggle('on', !!st.on); /* v183: marcado desde que nace (antes solo tras apagar y encender) */
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation();
        st.on = !st.on; b.setAttribute('aria-pressed', st.on ? 'true' : 'false'); save(); applyMode();
        try { window.toast && window.toast(st.on ? '🖥 Escritorio de ventanas ACTIVO — las ventanas nacen libres; 🟢 las fija a su sitio.' : 'Modo clásico — las ventanas vuelven a su comportamiento de siempre.', 'ok'); } catch (_) {} });
      ref.parentNode.insertBefore(b, ref);
      return true;
    }
    function resetAll() {
      var all = allRegs();
      for (var i = 0; i < all.length; i++) { try { parkW(all[i].k); } catch (e) {} }
      if (dockL) { dockL.innerHTML = ''; dockL.__sig = ''; }
      if (dockR) { dockR.innerHTML = ''; }
      if (winsEl) winsEl.classList.remove('on', 'open');
      shellCols();
    }
    function applyMode() {
      var b = document.getElementById('adkToggle');
      if (b) b.setAttribute('aria-pressed', st.on ? 'true' : 'false');
      if (activo()) { document.body.classList.add('adk-on'); if (b) b.classList.add('on');
        ensureDocks(); scan(); dockPaint(); }
      else { document.body.classList.remove('adk-on'); if (b) b.classList.remove('on'); resetAll(); }
    }
    function clampAll() {
      /* v161.1 — clamp SOLO VISUAL (sin save): el teclado del móvil encoge
         innerHeight un instante; persistir ese recorte dejaba las ventanas
         enanas para siempre. El tamaño real se guarda al mover/redimensionar. */
      var all = allRegs();
      for (var i = 0; i < all.length; i++) { var r = all[i], wn = st.wins[r.k];
        if (!wn || wn.mode !== 'float' || typeof wn.w !== 'number') continue; var card = cardOf(r);
        if (!card || !card.classList.contains('adk-float')) continue;
        if (phone() && r.side) { try { floatOff(r.k); } catch (e) {} continue; } /* v200: al encoger a teléfono, los apartados vuelven a casa */
        geo(card, fit(wn)); }
      winsPaint();
    }

    /* ══════════ Terminal ⌨ v162: APARTADO del sidebar, sin FAB flotante ═════
       Antes (v157) despertábamos attach() → botón flotante + cajón, siempre
       encima de todo. Ahora la terminal vive como un apartado más del sidebar
       del chat (plegable, y separable en ventana como cualquiera). Se monta
       PEREZOSA: BytgonTerminal.mount() solo corre al abrirla por primera vez.
       Mismo guard y getToken de Firebase que las monturas laterales v72. */
    var TERM_LS = 'adm_desk_termsec';
    function termToken() {
      var u = firebase.auth().currentUser;
      if (!u) return Promise.reject(new Error('Inicia sesión'));
      return u.getIdToken();
    }
    function termMount(sec) {
      try {
        if (sec.__adkTm) return;
        var host = q('#adkTermMount', sec); if (!host) return;
        if (!(window.firebase && firebase.auth && firebase.auth().currentUser)) return;
        sec.__adkTm = 1;
        /* v219 · Terminal 2: se incrusta la terminal de verdad (/terminal.html: sesiones que no se cortan, en directo). El widget de
           comandos sueltos (assets/bytgon-terminal.js) queda para los labs clásicos; aquí ya no se monta ni sondea nada. */
        host.innerHTML = '<iframe src="/terminal.html?embed=1" title="Terminal" allow="clipboard-read; clipboard-write; fullscreen" allowfullscreen></iframe>';
      } catch (e) {}
    }
    function ensureTermSec() {
      try {
        /* el FAB/cajón viejos no pintan nada aquí: fuera si asomaran */
        var f = document.getElementById('btFab'); if (f) f.remove();
        var dr = document.getElementById('btDrawer'); if (dr) dr.remove();
      } catch (e) {}
      try {
        var s0 = q('#adkTermSec');
        if (s0) { if (!s0.classList.contains('collapsed')) termMount(s0); return; }
        if (termTried > 900) return; termTried++; /* solo limita los INTENTOS de creación */
        var body = q('.chat-shell .chat-side .cs-body'); if (!body) return;
        if (!(window.firebase && firebase.auth && firebase.auth().currentUser)) return;
        var sec = document.createElement('div');
        sec.className = 'cs-section'; sec.id = 'adkTermSec';
        var abierto = false; try { abierto = localStorage.getItem(TERM_LS) === '1'; } catch (e) {}
        if (!abierto) sec.classList.add('collapsed');
        sec.innerHTML =
          '<h4 data-adk-ic="⌨"><span aria-hidden="true"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-square-terminal"/></svg></span> Terminal</h4>' +
          '<div class="cs-section-body"><div id="adkTermMount"></div></div>';
        var h4 = q('h4', sec);
        h4.addEventListener('click', function () {
          sec.classList.toggle('collapsed');
          var on = !sec.classList.contains('collapsed');
          try { localStorage.setItem(TERM_LS, on ? '1' : '0'); } catch (e) {}
          if (on) { termMount(sec); try { setTimeout(function () { sec.scrollIntoView({ block: 'nearest' }); }, 90); } catch (e) {} }   /* v219: al abrirla se enseña entera */
        });
        body.appendChild(sec);
        if (abierto) termMount(sec);
      } catch (e) {}
    }

    /* ═══════════════════════ vigilancia + arranque ══════════════════════════ */
    function scan() {
      try { scanSide(); } catch (e) {}
      try { scanModals(); } catch (e) {}
      var all = allRegs();
      for (var i = 0; i < all.length; i++) { try { adopt(all[i]); } catch (e) {} }
      try { shellCols(); } catch (e) {}
      try { winsPaint(); } catch (e) {}
    }
    function tick() { try {
      css(); ensureToggle();
      try { ccbarSync(); } catch (e) {} /* el modo documento se arregla SIEMPRE */
      ensureTermSec(); /* v162: la terminal-apartado vive con o sin escritorio */
      if (activo() && !document.body.classList.contains('adk-on')) applyMode();
      if (!activo() && document.body.classList.contains('adk-on')) applyMode();
      if (activo()) { ensureDocks(); scan(); dockPaint(); }
    } catch (e) {} }
    function boot() {
      if (booted) return; booted = true;
      css(); ensureToggle(); try { ccbarSync(); } catch (e) {} applyMode();
      /* v161.1 — cazadores globales (una sola vez, sin fugas):
         · el clic residual tras redimensionar no llega al contenido (hay
           modales que se cierran con cualquier clic)
         · cualquier popover ➕ abierto se cierra al tocar fuera */
      try { document.addEventListener('keydown', onEsc, true); } catch (e) {} /* v200: Esc cierra la ventana libre enfocada (captura: algunos campos frenan la propagación) */
      try {
        document.addEventListener('click', function (e) { try {
          if (window.__adkRzT && Date.now() - window.__adkRzT < 350) { e.stopImmediatePropagation(); e.stopPropagation(); e.preventDefault(); }
        } catch (_) {} }, true);
        document.addEventListener('pointerdown', function (e) { try {
          qa('.adk-morewrap.open,.adk-dockmore.open').forEach(function (w2) {
            if (!w2.contains(e.target)) w2.classList.remove('open');
          });
        } catch (_) {} }, true);
      } catch (e) {}
      try { new MutationObserver(function () { clearTimeout(window.__adkMo);
        window.__adkMo = setTimeout(function () { try {
          if (activo()) { scan(); dockPaint(); } ensureToggle(); ccbarSync(); } catch (e) {} }, 150);
      }).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
      /* cc-doc y otros estados viven como clases del <body> */
      try { new MutationObserver(function () { clearTimeout(window.__adkBo);
        window.__adkBo = setTimeout(function () { try { ccbarSync(); if (activo()) { scan(); dockPaint(); } } catch (e) {} }, 40);
      }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
      setInterval(tick, 1500); /* v183: antes 700 ms; los cambios del DOM ya disparan el observador */
      window.addEventListener('resize', function () { clearTimeout(window.__adkRs);
        window.__adkRs = setTimeout(function () { applyMode(); if (activo()) { clampAll(); dockPaint(); }
          try { var inner = q('.chat-composer-inner'); if (inner && inner.__ccbar) ccbarFit(inner.__ccbar); } catch (e) {} }, 160); });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();

    /* ═══════════════════════════ API pública ════════════════════════════════ */
    window.AdminDesk = {
      version: 200,
      arrange: arrange, maximize: maxW, minimizeAll: minAll, closeAll: closeAll, phone: phone, floating: function () { return floating().map(function (f) { return f.r.k; }); },
      state: function () { return JSON.parse(JSON.stringify(st)); },
      on: function () { st.on = true; save(); applyMode(); },
      off: function () { st.on = false; save(); applyMode(); },
      toggle: function () { st.on = !st.on; save(); applyMode(); },
      float: floatOn, unfloat: floatOff, fix: floatOff,
      minimize: minW, restore: unminW, close: closeW,
      focus: focusW, rescan: function () { scan(); dockPaint(); },
      windows: function () { return allRegs().map(function (r) { return { k: r.k, tt: r.tt, side: !!r.side, open: isOpen(r) }; }); }
    };
  } catch (e) { try { console.warn('[AdminDesk v200]', e); } catch (_) {} }
})();
