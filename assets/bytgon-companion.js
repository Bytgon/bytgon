/*!
 * bytgon-companion.js — v2 · EL COMPANION DEL PANEL (el dragón que vuela por tu Bytgon)
 * ============================================================================================================
 * Qué cambia respecto a la v1 (y por qué):
 *
 *  · EL MENÚ SE ABRE. Desde la v34.3 el dragón deja pasar los toques (para no comerse los del chat) y el menú
 *    se abría con oyentes puestos EN el dragón: no recibían nada y el menú era inalcanzable. Ahora el toque se
 *    detecta en el documento, mirando si cayó sobre el dibujo y si debajo no había nada que pulsar.
 *  · SE LLEGA CON EL TECLADO. Un botón de verdad («Bytgon Companion»), que aparece al enfocarlo con el
 *    tabulador; el menú tiene papeles (menu / menuitem), flechas y Escape.
 *  · PARAR, a mano. Si Bytgon está manejando tu ordenador o tu navegador, lo primero del menú es «Parar».
 *  · HABLA CUANDO PASA ALGO, no cada 90 segundos: sin temporizador, sin frases al azar y sin consultar nada
 *    en reposo. Dice lo que está haciendo el agente: trabajando, esperándote, terminado, parado.
 *  · LA CARA DE LA CASA: día y noche, iconos de la hoja propia, botones de 44 px, sin emojis y sin la lista de
 *    labs escrita a mano.
 *
 * IDIOMAS: toda frase que pinta este archivo está en FRASES (abajo) y tiene su traducción en assets/i18n/en/panel.json
 * (lo comprueba el banco «cp-test», bloque I). Lo que se vuelve a escribir (la burbuja, el botón de teclado) se escribe SOLO
 * si cambia, comparando con el original en español (BytgonI18n.orig): en inglés lo que hay en pantalla ya es la traducción.
 *
 * Cárgalo tras dragon-fly.js + dragon-custom.js (como siempre):
 *   <script src="assets/bytgon-companion.js" defer></script>
 * ========================================================================================================== */
(function (raiz, fabrica) {
  var api = fabrica(raiz);
  if (typeof module === 'object' && module && module.exports) module.exports = api;      /* solo para el banco de Node: las frases */
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (window) {
  'use strict';

  /* ── TODAS las frases que este archivo pinta (única fuente: la interfaz y la comprobación del diccionario) ── */
  var FRASES = {
    nombre: 'Bytgon Companion',
    mostrar: 'Mostrar a Bytgon',
    parar: 'Parar a Bytgon',
    escribir: 'Escribir a Bytgon',
    senalar: 'Señalar algo de la pantalla',
    irA: 'Ir a',
    inicio: 'Inicio y todas las herramientas',
    avatar: 'Mi avatar',
    dibujar: 'Dibujar esta mascota',
    ocultar: 'Ocultar la mascota',
    bParado: 'Parado. No hago nada más.',
    bParadoPc: 'Parado. No hago nada más en tu ordenador.',
    bSenalar: 'Modo de señalar activado. Doble clic sobre mí para salir.',
    bAqui: 'Aquí estoy.',
    bTrabajando: 'Estoy trabajando en tu navegador. Me puedes parar cuando quieras.',
    bEsperando: 'Te estoy esperando: necesito tu respuesta para seguir.',
    bHecho: 'Hecho.',
    bFallo: 'No he podido seguir. Arriba te digo por qué.',
    bVacia: 'He terminado sin tocar nada. Mira el chat.'
  };
  if (!window || !window.document) return { FRASES: FRASES };
  var document = window.document;
  if (window.__BYTGON_ADMIN_COMPANION__) return { FRASES: FRASES }; window.__BYTGON_ADMIN_COMPANION__ = true;

  var LS_OCULTO = 'bytgon_pet_hidden';
  /* Los iconos, de la hoja de la casa y por SU puerta (BytgonEmoji.svg): así el sello de la hoja es el de toda la página (no se baja dos veces
     ni se queda una copia vieja cuando la hoja cambia). Si el convertidor no estuviera, se pide la hoja con la dirección que él publique. */
  function ic(n) {
    var E = window.BytgonEmoji; if (E && typeof E.svg === 'function') return E.svg(n);
    return '<svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="' + ((E && E.sprite) || '/assets/bytgon-icons.svg?v=200') + '#bgi-' + n + '"/></svg>';
  }
  /* escribir SOLO si cambia, comparando con el ORIGINAL en español (en inglés, lo que hay en pantalla ya es la traducción) */
  function pon(el, texto) { if (!el) return; var I = window.BytgonI18n, hay = (I && I.orig) ? I.orig(el) : el.textContent; if (hay !== texto) el.textContent = texto; }
  function ponAttr(el, n, v) { if (!el) return; var I = window.BytgonI18n, hay = (I && I.origAttr) ? I.origAttr(el, n) : el.getAttribute(n); if (hay !== v) el.setAttribute(n, v); }

  /* ---------- estilos (día de fábrica; noche con html[data-bytheme=night]) ---------- */
  var css = document.createElement('style'); css.id = 'bytCmpCss';
  css.textContent = [
    '#byt-cmp-menu,#byt-cmp-bubble,#byt-cmp-open{--cp-papel:#fff;--cp-tinta:#0C1B33;--cp-suave:#5B6B85;--cp-linea:rgba(12,54,173,.16);--cp-fondo2:#F3F6FC;--cp-marca:#0C36AD;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
    'html[data-bytheme=night] #byt-cmp-menu,html[data-bytheme=night] #byt-cmp-bubble,html[data-bytheme=night] #byt-cmp-open{--cp-papel:#12233F;--cp-tinta:#EAF1FB;--cp-suave:#A9B8D2;--cp-linea:rgba(255,255,255,.16);--cp-fondo2:#0C1B33;--cp-marca:#7FA6FF}',
    '#byt-cmp-menu{position:fixed;z-index:100000;display:none;min-width:240px;max-width:calc(100vw - 16px);padding:8px;background:var(--cp-papel);color:var(--cp-tinta);border:1px solid var(--cp-linea);border-radius:16px;box-shadow:0 1px 3px rgba(12,54,173,.10),0 12px 36px rgba(12,54,173,.16);font-size:14px;line-height:1.3}',
    '#byt-cmp-menu.on{display:block}',
    '#byt-cmp-menu .hd{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--cp-suave);padding:8px 12px 4px}',
    '#byt-cmp-menu .hd:empty{padding:4px 0 0}',
    '#byt-cmp-menu button{display:flex;align-items:center;gap:12px;width:100%;min-height:44px;text-align:left;background:transparent;border:0;color:inherit;padding:0 12px;border-radius:10px;cursor:pointer;font:500 14px/1.3 inherit;font-family:inherit;-webkit-user-select:none;user-select:none;touch-action:manipulation}',
    '#byt-cmp-menu button .bgi{flex:none;width:20px;height:20px;color:var(--cp-marca);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '#byt-cmp-menu button:hover{background:var(--cp-fondo2)}',
    '#byt-cmp-menu button:focus-visible,#byt-cmp-open:focus-visible{outline:3px solid #FFDA40;outline-offset:-3px}',
    '#byt-cmp-menu button.parar{background:#E5484D;color:#fff;font-weight:700;justify-content:center;border-radius:999px;margin:2px 0 6px}',
    '#byt-cmp-menu button.parar .bgi{color:#fff}',
    '#byt-cmp-menu button[hidden]{display:none}',
    '#byt-cmp-bubble{position:fixed;z-index:100000;display:none;max-width:250px;padding:9px 13px;background:var(--cp-papel);color:var(--cp-tinta);border:1px solid var(--cp-linea);border-radius:14px;box-shadow:0 8px 24px rgba(12,54,173,.18);font-size:13px;font-weight:600;line-height:1.35;pointer-events:none}',
    '#byt-cmp-bubble.on{display:block}',
    /* la puerta de teclado: no se ve hasta que se llega a ella con el tabulador (y entonces sí) */
    '#byt-cmp-open{position:fixed;right:12px;bottom:12px;z-index:100000;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--cp-linea);background:var(--cp-papel);color:var(--cp-tinta);font:700 14px/1 inherit;font-family:inherit;cursor:pointer;opacity:0;pointer-events:none}',
    '#byt-cmp-open:focus,#byt-cmp-open.fija{opacity:1;pointer-events:auto}',
    '#bytgon-pet.byt-trabajando .nd-sprite{filter:drop-shadow(0 0 10px rgba(12,54,173,.75)) drop-shadow(0 8px 14px rgba(0,0,0,.2))}',
    '#bytgon-pet.byt-oculto{display:none}',
    '@media (prefers-reduced-motion:no-preference){#byt-cmp-menu.on,#byt-cmp-bubble.on{animation:bytCmpSale .14s ease}}',
    '@keyframes bytCmpSale{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}'
  ].join('\n');
  document.head.appendChild(css);

  /* ---------- el menú (los textos se ponen con textContent y salen de FRASES, nunca de fuera) ---------- */
  var menu = document.createElement('div'); menu.id = 'byt-cmp-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', FRASES.nombre);
  var OPC = [['a', 'parar', 'square', FRASES.parar, 'parar'], ['a', 'chat', 'message-circle', FRASES.escribir], ['a', 'cursor', 'target', FRASES.senalar], ['hd', FRASES.irA],
    ['u', '/home.html', 'layout-grid', FRASES.inicio], ['u', '/avatar-lab.html', 'sparkles', FRASES.avatar], ['u', '/pixel-lab.html', 'palette', FRASES.dibujar], ['hd', ''], ['a', 'ocultar', 'eye-off', FRASES.ocultar]];
  OPC.forEach(function (o) {
    if (o[0] === 'hd') { var h = document.createElement('div'); h.className = 'hd'; h.setAttribute('aria-hidden', 'true'); h.textContent = o[1]; menu.appendChild(h); return; }
    var b = document.createElement('button'); b.type = 'button'; b.setAttribute('role', 'menuitem'); if (o[4]) { b.className = o[4]; b.hidden = true; }
    if (o[0] === 'a') b.setAttribute('data-a', o[1]); else b.setAttribute('data-u', o[1]);
    b.innerHTML = ic(o[2]) + '<span></span>'; b.lastChild.textContent = o[3];
    menu.appendChild(b);
  });
  var bubble = document.createElement('div'); bubble.id = 'byt-cmp-bubble'; bubble.setAttribute('role', 'status'); bubble.setAttribute('aria-live', 'polite');
  var puerta = document.createElement('button'); puerta.id = 'byt-cmp-open'; puerta.type = 'button'; puerta.textContent = FRASES.nombre; puerta.setAttribute('aria-haspopup', 'menu'); puerta.setAttribute('aria-expanded', 'false');
  function mount() { document.body.appendChild(menu); document.body.appendChild(bubble); document.body.appendChild(puerta); aplicarOculto(); }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);

  /* ---------- helpers ---------- */
  function pet() { return document.getElementById('bytgon-pet'); }
  function spriteEl() { return document.querySelector('#bytgon-pet .nd-sprite'); }
  function oculto() { try { return window.localStorage.getItem(LS_OCULTO) === '1'; } catch (e) { return false; } }
  function aplicarOculto() {
    var o = oculto(), p = pet(); if (p) p.classList.toggle('byt-oculto', o);
    /* con la mascota oculta, la puerta se queda a la vista: es la manera de volver a enseñarla */
    puerta.classList.toggle('fija', o); pon(puerta, o ? FRASES.mostrar : FRASES.nombre);
  }
  function spriteRect() { var s = spriteEl(); return (s && !oculto()) ? s.getBoundingClientRect() : { left: window.innerWidth - 90, top: window.innerHeight - 90, right: window.innerWidth - 20, bottom: window.innerHeight - 20, width: 70, height: 70 }; }
  /** ¿Hay algo que parar ahora mismo? (el agente manejando el ordenador o el navegador) */
  function trabajando() {
    var pc = false, nav = false;
    try { pc = !!(window.BytgonPCTask && window.BytgonPCTask.state().active && !window.BytgonPCTask.state().stopped); } catch (e) {}
    try { nav = !!(window.BytgonCompanionPuente && window.BytgonCompanionPuente.estado().tarea); } catch (e) {}
    return { pc: pc, nav: nav, algo: pc || nav };
  }
  function showBubble(text, ms) {
    if (oculto()) return;
    var r = spriteRect();
    pon(bubble, text);
    bubble.classList.add('on');
    bubble.style.left = Math.max(8, Math.min(r.left - 20, window.innerWidth - 266)) + 'px';
    bubble.style.top = Math.max(8, r.top - bubble.offsetHeight - 10) + 'px';
    clearTimeout(bubble._h); bubble._h = setTimeout(function () { bubble.classList.remove('on'); }, ms || 4500);
  }
  function abierto() { return menu.classList.contains('on'); }
  function openMenu(conTeclado) {
    menu.querySelector('[data-a=parar]').hidden = !trabajando().algo;
    menu.classList.add('on'); ponAttr(puerta, 'aria-expanded', 'true');
    var r = spriteRect(), mw = menu.offsetWidth || 240, mh = menu.offsetHeight || 380;
    var x = r.left - mw - 10; if (x < 8) x = Math.min(r.right + 10, window.innerWidth - mw - 8);
    var y = r.top - 10; if (y + mh > window.innerHeight - 8) y = window.innerHeight - mh - 8;
    menu.style.left = Math.max(8, x) + 'px'; menu.style.top = Math.max(8, y) + 'px';
    if (conTeclado) { var b = menu.querySelector('button:not([hidden])'); if (b) b.focus(); }
  }
  function closeMenu(devolverFoco) { if (!abierto()) return; menu.classList.remove('on'); ponAttr(puerta, 'aria-expanded', 'false'); if (devolverFoco) { try { puerta.focus(); } catch (e) {} } }

  /* ---------- acciones ---------- */
  function parar() {
    try { if (window.BytgonPCTask && window.BytgonPCTask.state().active) window.BytgonPCTask.stop('companion'); } catch (e) {}
    try { if (window.BytgonCompanionPuente) window.BytgonCompanionPuente.parar(); } catch (e) {}
    showBubble(FRASES.bParado, 5000);
  }
  menu.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return; closeMenu(false);
    var u = b.getAttribute('data-u'), a = b.getAttribute('data-a');
    if (u) { window.open(u, '_blank', 'noopener'); return; }
    if (a === 'parar') parar();
    else if (a === 'cursor') { try { if (window.BytgonPet) { window.BytgonPet.setCursorMode(true); showBubble(FRASES.bSenalar); } } catch (x) {} }
    else if (a === 'ocultar') { try { window.localStorage.setItem(LS_OCULTO, '1'); } catch (x) {} aplicarOculto(); }
    else if (a === 'chat') {
      var ta = document.getElementById('aiText') || document.querySelector('textarea');
      if (ta) { try { ta.scrollIntoView({ block: 'center' }); ta.focus(); } catch (x) {} }
    }
  });
  menu.addEventListener('keydown', function (e) {
    var bs = Array.prototype.slice.call(menu.querySelectorAll('button:not([hidden])')), i = bs.indexOf(document.activeElement);
    if (e.key === 'Escape') { e.preventDefault(); closeMenu(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
    else if (e.key === 'Home') { e.preventDefault(); bs[0].focus(); }
    else if (e.key === 'End') { e.preventDefault(); bs[bs.length - 1].focus(); }
  });
  puerta.addEventListener('click', function () {
    if (oculto()) { try { window.localStorage.removeItem(LS_OCULTO); } catch (x) {} aplicarOculto(); showBubble(FRASES.bAqui); return; }
    if (abierto()) closeMenu(false); else openMenu(true);
  });

  /* ---------- el toque sobre el dragón ----------
   * El dragón no recibe toques (pointer-events:none): pasan a lo que tenga debajo. Por eso se mira aquí, en el
   * documento: si el toque fue corto, sin arrastre, cayó sobre el dibujo y debajo NO había nada que pulsar, es
   * para el dragón → menú. (El doble clic del «modo de señalar» sigue siendo de dragon-fly.js: el segundo
   * toque cierra este menú, así que no se estorban.) */
  var PULSABLE = 'input,textarea,select,button,a,label,[contenteditable],[role="button"],[role="menuitem"],.cc-btn,.ct-btn,.la-hbtn,.chat-sugg,video,audio,summary,iframe';
  var dn = null;
  function sobreElDragon(x, y) { if (oculto() || !spriteEl()) return false; var r = spriteEl().getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; }
  document.addEventListener('pointerdown', function (e) {
    if (abierto() && !menu.contains(e.target)) { closeMenu(false); dn = null; if (sobreElDragon(e.clientX, e.clientY)) dn = { x: e.clientX, y: e.clientY, t: Date.now(), cerro: true }; return; }
    dn = sobreElDragon(e.clientX, e.clientY) ? { x: e.clientX, y: e.clientY, t: Date.now(), cerro: false } : null;
  }, { capture: true, passive: true });
  document.addEventListener('pointerup', function (e) {
    var d = dn; dn = null; if (!d || d.cerro) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 || Date.now() - d.t > 350) return;      /* fue un arrastre o una pulsación larga */
    var bajo = null; try { bajo = document.elementFromPoint(e.clientX, e.clientY); } catch (x) {}
    if (bajo && bajo.closest && bajo.closest(PULSABLE)) return;                                     /* el toque era para lo de debajo */
    openMenu(false);
  }, { capture: true, passive: true });
  try { window.addEventListener('bytgon-pet:cursor-mode', function (ev) { if (ev.detail && ev.detail.active) closeMenu(false); }); } catch (e) {}

  /* ---------- lo que dice: solo cuando pasa algo de verdad ---------- */
  function marca(on) { var p = pet(); if (p) p.classList.toggle('byt-trabajando', !!on); }
  window.addEventListener('bytgon-companion:state', function (ev) {
    var d = ev.detail || {};
    marca(d.active);
    if (d.kind === 'empieza') showBubble(FRASES.bTrabajando, 6000);
    else if (d.kind === 'esperandote') showBubble(FRASES.bEsperando, 9000);
    else if (d.kind === 'hecha') showBubble(FRASES.bHecho, 4000);
    else if (d.kind === 'parada') showBubble(FRASES.bParado, 5000);
    else if (d.kind === 'fallo') showBubble(FRASES.bFallo, 7000);
    else if (d.kind === 'vacia') showBubble(FRASES.bVacia, 6000);
  });
  /* la tarea del ORDENADOR (v224) avisa al parar; al empezar lo dice su propia barra */
  window.addEventListener('bytgon-pc-halt', function () { marca(false); showBubble(FRASES.bParadoPc, 5000); });

  window.BytgonCompanion = { abrir: function () { openMenu(true); }, cerrar: function () { closeMenu(false); }, decir: showBubble, parar: parar, trabajando: trabajando, FRASES: FRASES };
  return { FRASES: FRASES };
});
