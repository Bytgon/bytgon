/* assets/companion/menu.js — EL MENÚ DE LA MASCOTA, UNO SOLO (Companion 2 · núcleo; sin navegador)
 * ============================================================================================================
 * Encargo del 22-dic-2026: la mascota del panel y la de la extensión abren «el mismo menú con opciones con nuestros labs o con accesos
 * directos de hacer cosas en esa página». Hoy son dos listas escritas a mano, distintas (assets/bytgon-companion.js y el guion de la
 * pestaña de la extensión).
 *
 * Este archivo es la ÚNICA definición del menú: una función que, según dónde está la mascota y qué pasa, devuelve la lista de
 * opciones (identificador, texto, icono, y a dónde lleva o qué acción pide). Cada sitio la PINTA con su envoltorio (el panel con los
 * iconos de la hoja de la casa; la extensión con los suyos en línea) y ejecuta las acciones con lo que tiene a mano.
 *
 *   sitio: 'panel'  el chat principal (admin.html)        'lab'  cualquier otra página de tu Bytgon        'web'  cualquier otra web
 *
 * Las frases están todas en FRASES (para el diccionario inglés del panel y para el banco).
 * ========================================================================================================== */
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (raiz) raiz.BytgonMenuMascota = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';
  var MAX_ACCESOS = 7;                     /* como el sidebar del chat: siete accesos y «todo» */
  var FRASES = {
    parar: 'Parar a Bytgon',
    hablar: 'Hablar con Bytgon',
    escribir: 'Escribir a Bytgon',
    seguir: 'Seguir mi conversación aquí',
    chat: 'Abrir mi chat',
    enEstaPagina: 'En esta página',
    resumir: 'Resumir esta página',
    senalar: 'Señalar algo de la pantalla',
    captura: 'Enseñarle lo que veo',
    copiar: 'Copiar el texto de la página',
    hazlo: 'Que lo haga Bytgon por mí',
    misAccesos: 'Mis accesos',
    inicio: 'Inicio y todas las herramientas',
    miBytgon: 'Abrir mi Bytgon',
    mascota: 'La mascota',
    dibujar: 'Dibujar esta mascota',
    ocultar: 'Ocultar la mascota',
    ajustes: 'Ajustes'
  };
  /* icono: [ nombre en la hoja de la casa (bgi-…), nombre en los iconos en línea de la extensión ] */
  var ICONOS = { parar: ['square', 'parar'], hablar: ['mic', 'micro'], escribir: ['message-circle', 'chat'], seguir: ['history', 'chat'], chat: ['message-circle', 'chat'], resumir: ['scroll-text', 'lineas'], senalar: ['target', 'cursor'],
    captura: ['camera', 'camara'], copiar: ['copy', 'copiar'], hazlo: ['mouse-pointer-click', 'cursor'], inicio: ['layout-grid', 'casa'], miBytgon: ['home', 'casa'], dibujar: ['palette', 'paleta'], ocultar: ['eye-off', 'ocultar'], ajustes: ['settings', 'ajustes'], acceso: ['square', 'enlace'] };

  function accion(id, extra) { var o = { tipo: 'accion', id: id, texto: FRASES[id], icono: ICONOS[id] }; for (var k in (extra || {})) o[k] = extra[k]; return o; }
  function enlace(id, href, extra) { var o = { tipo: 'enlace', id: id, texto: FRASES[id], icono: ICONOS[id], href: href }; for (var k in (extra || {})) o[k] = extra[k]; return o; }
  function titulo(id) { return { tipo: 'titulo', id: id, texto: FRASES[id] }; }
  /* un acceso del escritorio del dueño: solo direcciones de su propio Bytgon (relativas) o http(s); el nombre es SUYO (no se traduce) */
  function accesoVale(a) { return !!a && typeof a.t === 'string' && !!a.t.trim() && typeof a.href === 'string' && (/^\/[^/\\]/.test(a.href) || /^https?:\/\//i.test(a.href)); }

  /** El menú para este momento.
   *  o = { sitio, trabajando, voz, hilo, accesos: [{ id, t, href, i? }], base }
   *      trabajando = Bytgon está haciendo algo que se puede parar · voz = este sitio puede escuchar y hablar
   *      hilo       = este sitio tiene el chat de la mascota (de fábrica, sí). Con `hilo: false` —un lab mientras su chat no esté puesto—
   *                   no se ofrece nada que lo necesite (escribir, seguir, resumir, señalar): en su lugar, «Abrir mi chat»
   *      accesos    = los del escritorio del Inicio del dueño (/api/panel?action=side → desk), ya aplanados
   *      base       = el origen de tu Bytgon (solo en 'web': para que los accesos y el Inicio lleven a tu casa)
   *  → lista de { tipo: 'accion' | 'enlace' | 'titulo', id, texto, icono?, href?, peligro?, deUsuario? } */
  function construir(o) {
    o = o || {};
    var sitio = o.sitio === 'panel' || o.sitio === 'lab' ? o.sitio : 'web', base = sitio === 'web' ? String(o.base || '').replace(/\/+$/, '') : '';
    var m = [], conHilo = o.hilo !== false || sitio === 'panel';
    if (o.trabajando) m.push(accion('parar', { peligro: true }));                    /* lo primero, siempre */
    if (conHilo) {
      if (o.voz) m.push(accion('hablar'));
      m.push(accion('escribir'));
      if (sitio !== 'panel') m.push(accion('seguir'));                                 /* en el panel el chat principal YA es esa conversación */
      m.push(titulo('enEstaPagina'));
      if (sitio !== 'panel') m.push(accion('resumir'));
      m.push(accion('senalar'));
      if (sitio === 'web') { m.push(accion('captura')); m.push(accion('copiar')); m.push(accion('hazlo')); }
    } else if (sitio !== 'web' || base) m.push(enlace('chat', base + '/admin.html?chat=1'));   /* sin chat aquí: al chat principal (un enlace que diga «al chat» lleva ?chat=1) */
    var acc = (Array.isArray(o.accesos) ? o.accesos : []).filter(accesoVale).slice(0, MAX_ACCESOS);
    if (sitio !== 'web' || base) {
      m.push(titulo('misAccesos'));
      for (var i = 0; i < acc.length; i++) m.push({ tipo: 'enlace', id: 'acceso:' + String(acc[i].id || i), texto: acc[i].t.trim().slice(0, 60), icono: [acc[i].i || ICONOS.acceso[0], ICONOS.acceso[1]], href: /^\//.test(acc[i].href) ? base + acc[i].href : acc[i].href, deUsuario: true });
      m.push(enlace('inicio', base + '/home.html'));
    }
    m.push(titulo('mascota'));
    m.push(enlace('dibujar', base + '/pixel-lab.html'));
    m.push(accion('ocultar'));
    if (sitio === 'web') m.push(accion('ajustes'));
    if (sitio === 'web' && !base) m = m.filter(function (x) { return x.id !== 'dibujar'; });   /* sin saber cuál es tu Bytgon no hay a dónde llevar */
    return m;
  }

  return { FRASES: FRASES, ICONOS: ICONOS, MAX_ACCESOS: MAX_ACCESOS, construir: construir };
});
