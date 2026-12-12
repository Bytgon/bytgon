/* assets/bytgon-windows.js — v75→v87 «RETIRADO con honores»
   ============================================================================
   v87 — El FlexDock genérico (botones —/↗/⛶ por card) queda RETIRADO:
   duplicaba controles dentro de las ventanas Mac de files-lab y sus
   minimizados fallaban en cards con títulos anidados.

   Su sucesor es el sistema de VENTANAS MAC canon (nacido en files-lab
   ✦80 y llevado a cada suite A MEDIDA en v87): semáforos ●●● de 16px,
   nacen encajadas, arrastrar la barra = arrancar a flotante, 🟡 = dock
   de iconos grandes, 🟢/doble-click = encajar, nada se pisa jamás.
   Cada suite lleva su motor HORNEADO dentro (fldesk80/dl87/ig87/vs87/
   ms87/t3d87) — sin dependencias, sin caché que traicione.

   Este archivo queda como no-op para que ningún include antiguo dé 404.
   ============================================================================ */
(function () {
  'use strict';
  try {
    if (window.BytgonWindows) return;
    /* limpieza defensiva: si alguna página vieja dejó estado del FlexDock,
       retira clases huérfanas para que ninguna card quede minimizada sin botón */
    var sweep = function () {
      try {
        document.querySelectorAll('.by-min,.by-max,.by-float').forEach(function (el) {
          el.classList.remove('by-min', 'by-max', 'by-float', 'by-drag');
          el.style.left = el.style.top = el.style.width = el.style.height = '';
        });
        document.querySelectorAll('.by-ctl').forEach(function (el) { el.remove(); });
      } catch (e) {}
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sweep);
    else sweep();
    window.BytgonWindows = { enabled: false, retired: 'v87 — sustituido por las ventanas Mac horneadas por suite' };
  } catch (e) { try { console.warn('[bytgon-windows retirado]', e); } catch (_) {} }
})();
