/* riesgo.js — QUÉ PIDE UN SÍ DE LA PERSONA ANTES DE HACERSE (extensión 2.2)
 * Se carga en cada pestaña delante de content.js (guion clásico) y también lo importa el banco de Node.
 * El nombre del botón solo se sabe en la página: por eso la pregunta nace aquí. La página NO hace la acción;
 * contesta «esto pide permiso» y la guardia (guardia.js) le pregunta a la persona. Sin un sí, no se hace.
 * Es una red de seguridad, no un detector perfecto: lo que no reconoce pasa, y «Parar» sigue estando a la vista. */
(function (raiz) {
  'use strict';
  var TABLA = [
    ['pagar', /(^|[^a-záéíóúñ])(pagar|pago|comprar|comprar ya|finalizar( la)? compra|realizar( el)? pedido|pedir ahora|pay|buy|purchase|checkout|place order|donar|donate|transferir|transfer)([^a-záéíóúñ]|$)/i],
    ['borrar', /(^|[^a-záéíóúñ])(borrar|eliminar|suprimir|vaciar|delete|remove|erase|darse de baja|cancelar( mi)? (cuenta|suscripci[oó]n)|unsubscribe)([^a-záéíóúñ]|$)/i],
    ['publicar', /(^|[^a-záéíóúñ])(publicar|publish|postear|post|tuitear|tweet|compartir|share)([^a-záéíóúñ]|$)/i],
    ['sesion', /(^|[^a-záéíóúñ])(iniciar sesi[oó]n|cerrar sesi[oó]n|log ?in|log ?out|sign ?in|sign ?out|registrarse|sign ?up)([^a-záéíóúñ]|$)/i],
    ['enviar', /(^|[^a-záéíóúñ])(enviar|send|submit|mandar|confirmar|confirm|firmar|sign)([^a-záéíóúñ]|$)/i]
  ];
  /** '' si no hay señal de riesgo; si la hay: 'pagar' | 'borrar' | 'publicar' | 'sesion' | 'enviar'.
   *  extra: { clave: es un campo de contraseña · enviara: la acción va a enviar un formulario } */
  function de(tipo, etiqueta, extra) {
    var e = String(etiqueta || '').replace(/\s+/g, ' ').slice(0, 200);
    if (extra && extra.clave) return 'sesion';
    for (var i = 0; i < TABLA.length; i++) if (TABLA[i][1].test(e)) return TABLA[i][0];
    if (tipo === 'submit' || (extra && extra.enviara)) return 'enviar';
    return '';
  }
  var api = { de: de, TABLA: TABLA };
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  raiz.__BYTGON_RIESGO__ = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
