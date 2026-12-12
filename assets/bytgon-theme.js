/* assets/bytgon-theme.js — v106 «RETIRADO CON HONORES» (patrón windows.js v87)
   ============================================================================
   Historia: v75 sol universal → v76-77 piel día profunda → v89 sol arrastrable
   con memoria → v98-99 ◐ integrado en las barras Mac. Desde v100 CADA página es
   AUTOSUFICIENTE (piel día+noche HORNEADA + restore cookie-primero +
   byToggleTheme propio + LATIDO v106 cada 1.2s), así que este archivo ya no
   pinta, no inyecta y no monta NADA.

   ¿Por qué sigue existiendo? Porque un HTML viejo cacheado aún puede pedirlo:
   entonces este v106 BARRE los restos del theme antiguo (sol flotante
   #byThemeFab, menú #byThemeMenu, piel inyectada #by-theme-css, override
   fantasma by_theme:<página>) y ofrece una API compatible que delega en la
   VERDAD de la casa: la cookie by_theme.

   LECCIÓN v106 (la raíz de «funcionaba y al rato se deshacía, con cachos»):
   el apply() antiguo releía localStorage (con la cuota rota = fósil 'day')
   y PISABA el atributo data-bytheme, además de inyectar #by-theme-css encima
   de las pieles horneadas → mezcla de pieles («cachos») + reversión fantasma.
   ============================================================================ */
(function () {
  'use strict';
  function truth() { try {
    var m = document.cookie.match(/(?:^|;\s*)by_theme=(night|day)/); if (m) return m[1];
    var l = null; try { l = localStorage.getItem('by_theme_global'); } catch (e) {}
    return (l === 'night' || l === 'day') ? l : 'day';
  } catch (e) { return 'day'; } }
  function assert() { try {
    if (document.documentElement.hasAttribute('data-bythemelock')) return; /* brain: identidad blindada */
    var t = truth();
    if (document.documentElement.getAttribute('data-bytheme') !== t) document.documentElement.setAttribute('data-bytheme', t);
  } catch (e) {} }
  function sweep() { try {
    var s = document.getElementById('by-theme-css'); if (s) s.remove();
    var f = document.getElementById('byThemeFab'); if (f) f.remove();
    var m = document.getElementById('byThemeMenu'); if (m) m.remove();
    try { localStorage.removeItem('by_theme:' + ((location.pathname || '/').replace(/\/+$/, '') || '/')); } catch (e) {}
  } catch (e) {} }
  function set(mode) { try {
    if (mode !== 'day' && mode !== 'night') return;
    try { document.cookie = 'by_theme=' + mode + ';path=/;max-age=31536000'; } catch (e) {}
    try { localStorage.setItem('by_theme_global', mode); } catch (e) {}
    assert();
  } catch (e) {} }
  sweep(); assert();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { sweep(); assert(); });
  window.BytgonTheme = {
    retired: 'v106 — cada página es autosuficiente; la verdad vive en la cookie by_theme',
    get: function () { return { mode: truth(), scope: 'global' }; },
    set: function (mode) { set(mode); },
    toggle: function () { set(truth() === 'day' ? 'night' : 'day'); },
    clearPage: function () { sweep(); },
    apply: assert,
    DAY: {}, NIGHT: {}
  };
})();
