/* assets/companion/pintor.js — EL PINTOR DE LA MASCOTA, UNO SOLO (Companion 2 · v281)
 * ============================================================================================================
 * Pinta la mascota —el dragón de la casa con los colores del dueño, o su dibujo del Pixel Lab— dentro de una caja, igual en una
 * página de la casa (el Inicio, un lab) que en cualquier web (la extensión). El dibujo le llega ya como datos
 * (BytgonMascota.dibujo(descriptor, plantilla) → { w, h, frames, durs }).
 *
 * Cómo pinta (lo mismo que assets/dragon-custom.js v2, que es el modelo de la casa):
 *   · todos los fotogramas van en una TIRA dentro de un <canvas>, y una ventana del tamaño de un fotograma enseña uno;
 *   · la tira se desplaza a saltos con una animación del navegador (Web Animations: ni hojas de estilo que una web pueda bloquear,
 *     ni temporizadores, ni un solo cambio en la página mientras se mueve);
 *   · con «reducir movimiento», se queda en el primer fotograma;
 *   · si se le pide pintar lo que ya hay pintado, NO toca nada.
 * En qué mejora: pinta al tamaño FINAL y en los píxeles reales de la pantalla (cada celda acaba en un píxel entero): no hay rayas
 * entre celdas del mismo color ni bordes borrosos al 55 % de tamaño, y en una pantalla de doble densidad sale nítido.
 * Los tamaños van en línea y con !important: en una web cualquiera manda el CSS de esa web. (El desplazamiento de la tira, no: una
 * declaración importante gana a las animaciones y la mascota no se movería.)
 *
 *   BytgonPintor.pinta(caja, dibujo, { M, escala, huella, dpr, quieto })  → { ok, igual?, n, lado, paso, alto, dpr }
 *   BytgonPintor.quita(caja)                                              → deja la caja como estaba
 *   BytgonPintor.medidas(M, dibujo, escala, dpr)                          → las cuentas (puras: las prueba el banco sin navegador)
 * ========================================================================================================== */
(function (raiz, fabrica) {
  var api = fabrica(raiz);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (raiz) raiz.BytgonPintor = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (raiz) {
  'use strict';
  var VERSION = '1.1';
  var MAX_DPR = 3;                              /* más densidad no se nota y la tira crecería sin necesidad */

  /** Las cuentas, en píxeles REALES de pantalla (k = escala × densidad). Parten de las de la casa (M.tira: la celda, el sitio de cada
   *  fotograma y sus momentos, iguales a las del panel) y solo cambian de unidad; cada borde de celda se redondea por su cuenta
   *  (así dos celdas vecinas comparten borde: ni huecos ni solapes).
   *  → { k, lado, n, paso, alto, x0, y0, rects: [ [x, y, ancho, alto, color]… ], total, pasos: [ { offset, dx }… ] }
   *     lado = el lado de la caja en px de CSS · paso / alto = un fotograma, en px reales · x0, y0 = dónde va la ventana, en px de CSS
   *     dx = cuánto se desplaza la tira en ese paso, en px de CSS */
  function medidas(M, s, escala, dpr) {
    if (!M || !s || !s.frames || !s.frames.length) return null;
    var e = escala > 0 ? escala : M.ESCALA, d = Math.max(1, Math.min(MAX_DPR, dpr > 0 ? dpr : 1)), k = e * d;
    var g = M.tira(s, M.CAJA); if (!g) return null;
    var borde = function (v) { return Math.round(v * k + 1e-7); };
    var paso = Math.max(1, borde(g.W)), alto = Math.max(1, borde(g.H)), rects = [];
    for (var i = 0; i < g.rects.length; i++) {
      var r = g.rects[i], f = Math.floor(r[0] / g.W), x = r[0] - f * g.W, y = r[1];
      var x1 = borde(x), x2 = borde(x + r[2]), y1 = borde(y), y2 = borde(y + r[2]);
      if (x2 > x1 && y2 > y1) rects.push([f * paso + x1, y1, x2 - x1, y2 - y1, r[3]]);
    }
    var pasos = [];
    for (var t = 0; t < g.pasos.length; t++) pasos.push({ offset: g.pasos[t].pct / 100, dx: -(t * paso) / d });
    return { k: k, dpr: d, lado: Math.round(M.CAJA * e * 100) / 100, n: g.n, paso: paso, alto: alto, x0: Math.round(g.x0 * k) / d, y0: Math.round(g.y0 * k) / d, rects: rects, total: g.total, pasos: pasos };
  }

  function pon(el, props) { for (var p in props) el.style.setProperty(p, props[p], 'important'); }
  function px(n) { return (Math.round(n * 1000) / 1000) + 'px'; }
  function quieto(win) { try { return !!(win && win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; } }

  /** Pinta el dibujo en la caja. La caja tiene que estar colocada (position distinta de static): la ventana va dentro, en absoluto.
   *  o = { M: BytgonMascota, escala, huella: 'lo que identifica a este dibujo', dpr?, quieto? } */
  function pinta(caja, s, o) {
    o = o || {};
    if (!caja || !caja.ownerDocument) return { ok: false, error: 'caja' };
    var doc = caja.ownerDocument, win = doc.defaultView || raiz, M = o.M || (raiz && raiz.BytgonMascota);
    var dpr = o.dpr > 0 ? o.dpr : ((win && win.devicePixelRatio) || 1);
    var m = medidas(M, s, o.escala, dpr); if (!m) return { ok: false, error: 'dibujo' };
    var parado = o.quieto === true || (o.quieto !== false && quieto(win));
    var clave = String(o.huella || '') + '|' + m.k + '|' + (parado ? 'q' : 'a');
    var out = { ok: true, n: m.n, lado: m.lado, paso: m.paso, alto: m.alto, dpr: m.dpr };
    if (caja.__bytPintado === clave && caja.querySelector('canvas.byt-masc-t')) { out.igual = true; return out; }      /* ya está pintado: ni un cambio */

    var vent = caja.querySelector('span.byt-masc-v'), cv = vent ? vent.querySelector('canvas.byt-masc-t') : null;
    if (!vent || !cv) {
      if (vent) vent.remove();
      vent = doc.createElement('span'); vent.className = 'byt-masc-v'; vent.setAttribute('aria-hidden', 'true');
      cv = doc.createElement('canvas'); cv.className = 'byt-masc-t'; cv.setAttribute('aria-hidden', 'true');
      vent.appendChild(cv); caja.appendChild(vent);
    }
    var anim = caja.__bytAnim; if (anim) { try { anim.cancel(); } catch (e) { /* ya parada */ } caja.__bytAnim = null; }
    pon(vent, { position: 'absolute', left: px(m.x0), top: px(m.y0), width: px(m.paso / m.dpr), height: px(m.alto / m.dpr), overflow: 'hidden', display: 'block',
      margin: '0', padding: '0', border: '0', background: 'none', 'box-shadow': 'none', 'pointer-events': 'none', transform: 'none', 'min-width': '0', 'max-width': 'none', 'box-sizing': 'content-box' });
    cv.width = m.paso * m.n; cv.height = m.alto;
    pon(cv, { display: 'block', position: 'static', width: px(m.paso * m.n / m.dpr), height: px(m.alto / m.dpr), 'min-width': '0', 'max-width': 'none', 'max-height': 'none',
      margin: '0', padding: '0', border: '0', background: 'none', 'box-shadow': 'none', 'image-rendering': 'pixelated', opacity: '1', 'pointer-events': 'none' });
    /* lo ÚNICO que NO lleva !important es lo que se anima: en la cascada, una declaración importante GANA a las animaciones, y la tira se
       quedaría clavada en el primer fotograma (en una prueba sin navegador no se nota: lo comprueba el banco de Chrome midiendo en el tiempo) */
    cv.style.setProperty('transform', 'translateX(0px)');
    var g = cv.getContext && cv.getContext('2d'); if (!g) return { ok: false, error: 'lienzo' };
    g.clearRect(0, 0, cv.width, cv.height);
    for (var i = 0; i < m.rects.length; i++) { var r = m.rects[i]; g.fillStyle = r[4]; g.fillRect(r[0], r[1], r[2], r[3]); }
    if (m.n > 1 && !parado && typeof cv.animate === 'function') {
      var kf = [];
      for (var t = 0; t < m.pasos.length; t++) kf.push({ transform: 'translateX(' + px(m.pasos[t].dx) + ')', offset: m.pasos[t].offset, easing: 'steps(1, end)' });
      kf.push({ transform: 'translateX(0px)', offset: 1 });
      try { caja.__bytAnim = cv.animate(kf, { duration: m.total, iterations: Infinity }); } catch (e) { caja.__bytAnim = null; }
    }
    caja.__bytPintado = clave;
    return out;
  }

  /** Quita lo pintado (la ventana, la tira y su animación). */
  function quita(caja) {
    if (!caja) return;
    var anim = caja.__bytAnim; if (anim) { try { anim.cancel(); } catch (e) { /* ya parada */ } }
    caja.__bytAnim = null; caja.__bytPintado = '';
    var v = caja.querySelector ? caja.querySelector('span.byt-masc-v') : null; if (v) v.remove();
  }

  return { VERSION: VERSION, MAX_DPR: MAX_DPR, medidas: medidas, pinta: pinta, quita: quita };
});
