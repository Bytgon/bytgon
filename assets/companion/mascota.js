/* assets/companion/mascota.js — LA MASCOTA, UNA SOLA (Companion 2 · núcleo; sin navegador)
 * ============================================================================================================
 * Encargo del 22-dic-2026: la mascota de la extensión tiene que ser EL MISMO dibujo que el Bytgon de píxeles del chat del panel — la que
 * el dueño dibuja en el Pixel Lab, o el dragón de la casa con SUS colores —, en el panel, en los labs y en cualquier web.
 *
 * Qué había: el panel pinta el dragón de la casa con `assets/dragon-fly.js` (dos fotogramas de `assets/dragon-frames.js` con la paleta
 * del dueño) y, si eligió un dibujo en el Pixel Lab, lo pone encima `assets/dragon-custom.js`. La extensión llevaba los mismos
 * fotogramas, pero con una paleta FIJA, a otro ritmo, y nunca el dibujo del Pixel Lab.
 *
 * Qué hace este archivo: trata la mascota como un DATO —un «descriptor» pequeño que puede viajar del panel a la extensión— y da las
 * cuentas del pintor (qué celda va en qué sitio y cuánto dura cada fotograma) iguales a las del panel. No toca el DOM: el pintor de
 * cada sitio (un <canvas> con todos los fotogramas en tira, animado por CSS: ni temporizadores ni cambios en la página) usa estas
 * cuentas. Su banco de Node las compara con lo que pintan DE VERDAD los dos archivos de la casa.
 *
 *   descriptor = { v: 1, tipo: 'casa',   paleta: { primary, mid, dark, cyan, accent, accent2, white, outline } }
 *              | { v: 1, tipo: 'dibujo', etag: '…', doc: <el documento del Pixel Lab, formato 1 o 2> }
 *
 * Todo lo que entra se VALIDA (colores solo #hex, tamaños y pesos con tope): el descriptor cruza de una página a la extensión.
 *
 * Desde la v281 lleva además las tres decisiones de «de dónde sale la mascota» (sincroniza · paletaVigente · dibujoVigente): los colores
 * se guardan también en el servidor y hay que decidir, sin tocar nada, quién manda cuando lo de aquí y lo de allí no coinciden.
 * ========================================================================================================== */
(function (raiz, fabrica) {
  var api = fabrica();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (raiz) raiz.BytgonMascota = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';
  var VERSION = '1.2';                          /* 1.1 (v281): quién manda cuando el panel y el servidor no dicen lo mismo */
  var CAJA = 180;                              /* la caja del dragón del panel (SPRITE_BASE de dragon-fly.js) */
  var ESCALA = 0.55;                           /* el tamaño de fábrica del panel (DEFAULT_SCALE): 99 px */
  var LADO = Math.round(CAJA * ESCALA * 100) / 100;   /* el lado de la mascota en pantalla, ya redondo (180 × 0,55 en coma flotante da 99,00000000000001) */
  var ALETEO_MS = 2400;                        /* el ritmo del dragón de la casa (ndFlap 2.4s: mitad y mitad) */
  var MAX_TIRA = 16000;                        /* ancho máximo de la tira de fotogramas (MAX_STRIP de dragon-custom.js) */
  var HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  var PALETA = { primary: '#03a9f4', mid: '#2196f3', dark: '#3f51b5', cyan: '#00bcd4', accent: '#ffc107', accent2: '#ff9800', white: '#ffffff', outline: '#000010' };
  var SLOTS = ['primary', 'mid', 'dark', 'cyan', 'accent', 'accent2', 'white'];        /* los siete colores que elige el dueño, en su orden */
  var MARCAS = { C_PRIMARY: 'primary', C_MID: 'mid', C_DARK: 'dark', C_CYAN: 'cyan', C_ACCENT: 'accent', C_ACCENT2: 'accent2', C_WHITE: 'white', C_OUTLINE: 'outline' };
  var TOPES = { lado: 64, fotogramas: 60, colores: 255, bytes: 400000 };              /* los del Pixel Lab; bytes = el documento entero */

  /** Los siete colores del dueño (lista) o una paleta a medias (objeto) → los ocho colores, todos #hex; lo que falte o no valga, de fábrica. */
  function paleta(x) {
    var p = {}, k;
    for (k in PALETA) p[k] = PALETA[k];
    if (Array.isArray(x)) { for (var i = 0; i < SLOTS.length; i++) if (typeof x[i] === 'string' && HEX.test(x[i])) p[SLOTS[i]] = x[i]; }
    else if (x && typeof x === 'object') { for (k in PALETA) if (typeof x[k] === 'string' && HEX.test(x[k])) p[k] = x[k]; }
    return p;
  }

  function b64(s) {                             /* atob; donde no lo hay, lo mismo a mano (también falla con lo que no es base64) */
    if (typeof atob === 'function') return atob(s);
    var t = String(s).replace(/[\t\n\f\r ]+/g, '');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(t) || t.replace(/=+$/, '').length % 4 === 1) throw new Error('no es base64');
    return Buffer.from(t, 'base64').toString('binary');
  }

  /** El documento del Pixel Lab (formato 1 o 2) → { w, h, frames: [ [color|null…] ], durs: [ms…] }, o null si no vale.
   *  Mismas cuentas que `normalize` de assets/dragon-custom.js (el banco compara los dos con una batería de documentos). */
  function normaliza(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.frames) || !s.frames.length) return null;
    var w = s.w | 0, h = (s.h | 0) || w; if (w < 1 || h < 1 || w > TOPES.lado || h > TOPES.lado) return null;
    var fps = Math.max(1, Math.min(30, +s.fps || 4)), auto = Math.round(1000 / fps), n = w * h, frames = [], durs = [], i, k;
    if (s.v === 2) {
      var pal = Array.isArray(s.palette) ? s.palette : [];
      for (i = 0; i < s.frames.length; i++) {
        var f = s.frames[i]; if (!f || typeof f.d !== 'string') return null;
        var bin; try { bin = b64(f.d); } catch (_) { return null; }
        var fila = new Array(n);
        for (k = 0; k < n; k++) { var v = k < bin.length ? bin.charCodeAt(k) - 1 : -1; var c = v >= 0 ? pal[v] : null; fila[k] = (typeof c === 'string' && HEX.test(c)) ? c : null; }
        frames.push(fila); durs.push(f.ms > 0 ? Math.min(10000, f.ms | 0) : auto);
      }
    } else {
      for (i = 0; i < s.frames.length; i++) {
        var g = s.frames[i]; if (!Array.isArray(g)) return null;
        var r2 = new Array(n);
        for (k = 0; k < n; k++) { var c2 = g[k]; r2[k] = (typeof c2 === 'string' && HEX.test(c2)) ? c2 : null; }
        frames.push(r2); durs.push(Array.isArray(s.durs) && s.durs[i] > 0 ? Math.min(10000, s.durs[i] | 0) : auto);
      }
    }
    return { w: w, h: h, frames: frames, durs: durs };
  }

  /** El dragón de la casa como dibujo de píxeles: los dos fotogramas de assets/dragon-frames.js (listas de sombras «Xpx Ypx 0 0 {{C_…}}»
   *  sobre una rejilla de 10 px dentro de la caja de 180) + la paleta → un dibujo de 18 × 18 con dos fotogramas de 1,2 s.
   *  ¿Por qué 18 y no 16? El dragón ocupa 16 celdas, pero dragon-fly.js lo pinta con un margen de una celda (las sombras van de 10 a 160 px):
   *  con 18 de lado, `tira()` da celdas de 10 px sin desplazamiento y cada una cae en el MISMO píxel que su sombra. Con 16 saldría un 10 % mayor. */
  function deLaCasa(plantilla, pal) {
    if (!plantilla || typeof plantilla.f1 !== 'string') return null;
    var p = paleta(pal), L = CAJA / 10, frames = [], lista = [plantilla.f1, typeof plantilla.f2 === 'string' ? plantilla.f2 : plantilla.f1];
    for (var i = 0; i < lista.length; i++) {
      var fila = new Array(L * L), rx = /(-?\d+)px\s+(-?\d+)px\s+0\s+0\s+\{\{(C_[A-Z0-9]+)\}\}/g, m, k, vistas = 0;
      for (k = 0; k < fila.length; k++) fila[k] = null;
      while ((m = rx.exec(lista[i]))) {
        var cx = (+m[1]) / 10, cy = (+m[2]) / 10, clave = MARCAS[m[3]];
        if (cx !== Math.floor(cx) || cy !== Math.floor(cy) || cx < 0 || cy < 0 || cx >= L || cy >= L || !clave) return null;   /* la plantilla ya no es la que se conoce: mejor nada que un dibujo roto */
        fila[cy * L + cx] = p[clave]; vistas++;
      }
      if (!vistas) return null;
      frames.push(fila);
    }
    return { w: L, h: L, frames: frames, durs: [ALETEO_MS / 2, ALETEO_MS / 2] };
  }

  /** Las cuentas del pintor para un dibujo normalizado dentro de una caja: el tamaño de la celda, dónde cae cada una en la tira de fotogramas
   *  y en qué momento se pasa de un fotograma al siguiente. Iguales a las de `apply` de assets/dragon-custom.js.
   *  → { celda, W, H, n, x0, y0, ancho, rects: [ [x, y, lado, color]… ], total, pasos: [ { pct, dx }… ] } */
  function tira(s, caja) {
    if (!s || !s.frames || !s.frames.length) return null;
    var B = caja > 0 ? caja : CAJA;
    var celda = Math.max(1, Math.floor(B / Math.max(s.w, s.h)));
    var W = s.w * celda, H = s.h * celda;
    var n = Math.max(1, Math.min(s.frames.length, Math.floor(MAX_TIRA / W)));
    var rects = [], i, k, t;
    for (i = 0; i < n; i++) { var fr = s.frames[i]; for (k = 0; k < fr.length; k++) { var c = fr[k]; if (!c) continue; rects.push([i * W + (k % s.w) * celda, Math.floor(k / s.w) * celda, celda, c]); } }
    var total = 0; for (t = 0; t < n; t++) total += s.durs[t];
    var pasos = [], acc = 0;
    for (t = 0; t < n; t++) { pasos.push({ pct: Math.round(acc / total * 10000) / 100, dx: -t * W }); acc += s.durs[t]; }
    return { celda: celda, W: W, H: H, n: n, x0: Math.floor((B - W) / 2), y0: Math.floor((B - H) / 2), ancho: W * n, rects: rects, total: total, pasos: pasos };
  }
  /** Los fotogramas clave de la animación (la tira se desplaza a saltos), como texto de CSS. `nombre` = el de la animación. */
  function fotogramasClave(g, nombre) {
    var kf = '';
    for (var t = 0; t < g.pasos.length; t++) kf += g.pasos[t].pct + '%{transform:translateX(' + g.pasos[t].dx + 'px)}';
    return '@keyframes ' + nombre + '{' + kf + '100%{transform:translateX(0)}}';
  }

  /** Lo que viaja del panel a la extensión. `dibujo` = { etag, doc } (la mascota del Pixel Lab) o nada (el dragón de la casa con `colores`). */
  function descriptor(o) {
    o = o || {};
    if (o.dibujo && o.dibujo.doc && normaliza(o.dibujo.doc)) return { v: 1, tipo: 'dibujo', etag: String(o.dibujo.etag || '').slice(0, 80), doc: o.dibujo.doc };
    return { v: 1, tipo: 'casa', paleta: paleta(o.colores) };
  }

  /** ¿Se puede pintar esto? Lo que llega de fuera se mira ENTERO antes de guardarlo: tipo conocido, colores solo #hex (un color es texto que
   *  acaba en una hoja de estilos), tamaños y peso con tope. → { ok: true, desc } (saneado, sin nada de más) | { ok: false, error } */
  function valida(d) {
    if (!d || typeof d !== 'object' || d.v !== 1) return { ok: false, error: 'forma' };
    if (d.tipo === 'casa') {
      if (!d.paleta || typeof d.paleta !== 'object') return { ok: false, error: 'paleta' };
      for (var k in PALETA) if (typeof d.paleta[k] !== 'string' || !HEX.test(d.paleta[k])) return { ok: false, error: 'color' };
      return { ok: true, desc: { v: 1, tipo: 'casa', paleta: paleta(d.paleta) } };
    }
    if (d.tipo === 'dibujo') {
      var doc = d.doc, peso;
      if (!doc || typeof doc !== 'object') return { ok: false, error: 'dibujo' };
      try { peso = JSON.stringify(doc).length; } catch (_) { return { ok: false, error: 'dibujo' }; }
      if (peso > TOPES.bytes) return { ok: false, error: 'peso' };
      if (!Array.isArray(doc.frames) || doc.frames.length > TOPES.fotogramas) return { ok: false, error: 'fotogramas' };
      if (doc.v === 2 && Array.isArray(doc.palette) && doc.palette.length > TOPES.colores) return { ok: false, error: 'colores' };
      var s = normaliza(doc); if (!s) return { ok: false, error: 'dibujo' };
      /* se guarda REHECHO desde lo normalizado (formato 1: listas de colores ya comprobados), no el documento que llegó */
      return { ok: true, desc: { v: 1, tipo: 'dibujo', etag: String(d.etag || '').replace(/[^\w.:-]/g, '').slice(0, 80), doc: { w: s.w, h: s.h, frames: s.frames, durs: s.durs } } };
    }
    return { ok: false, error: 'tipo' };
  }

  /** El dibujo normalizado de un descriptor ya validado. `plantilla` = window.__DRAGON_FRAMES__ (solo hace falta para el de la casa). */
  function dibujo(d, plantilla) {
    if (!d) return null;
    if (d.tipo === 'dibujo') return normaliza(d.doc);
    if (d.tipo === 'casa') return deLaCasa(plantilla, d.paleta);
    return null;
  }

  /** Una huella corta del descriptor: cambia si cambia lo que se vería. (Para no volver a mandar ni a pintar lo mismo.) */
  function huella(d) {
    var t; try { t = d && d.tipo === 'dibujo' ? 'd:' + (d.etag || '') + ':' + JSON.stringify(d.doc) : 'c:' + JSON.stringify(paleta(d && d.paleta)); } catch (_) { t = 'x'; }
    var h = 5381; for (var i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) >>> 0;
    return (d && d.tipo === 'dibujo' ? 'd' : 'c') + h.toString(36) + ':' + t.length.toString(36);
  }

  /* ══════════════ de dónde sale la mascota en cada sitio (puro: lo usan el panel, las páginas de la casa y el servidor) ══════════════
   * Los colores los elige el dueño en el panel (o salen de su avatar). Hasta la v281 vivían SOLO en el navegador del panel; ahora se
   * guardan además en las preferencias del servidor para que la mascota sea la misma en todos sus aparatos, en los labs y en la
   * extensión. Estas tres funciones deciden, sin tocar nada, quién manda cuando lo de aquí y lo del servidor no dicen lo mismo. */
  function hex6(c) { c = String(c).toLowerCase(); return c.length === 4 ? '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3] : c; }
  /** La paleta en su forma de comparar: los ocho colores, en minúsculas y con seis cifras. */
  function canon(p) { var q = paleta(p), o = {}; for (var k in PALETA) o[k] = hex6(q[k]); return o; }
  function huellaPaleta(p) { return huella({ tipo: 'casa', paleta: canon(p) }); }
  /** ¿Son la misma paleta para el ojo? Dos navegadores no sacan EXACTAMENTE los mismos colores de la misma imagen del avatar: sin
   *  esta holgura, cada panel que se abre «corregiría» al otro. `tol` = lo que puede sumar la diferencia de un color (rojo + verde + azul). */
  function parecidas(a, b, tol) {
    var x = canon(a), y = canon(b), T = tol > 0 ? tol : 12;
    for (var k in PALETA) { var d = 0; for (var i = 1; i < 7; i += 2) d += Math.abs(parseInt(x[k].slice(i, i + 2), 16) - parseInt(y[k].slice(i, i + 2), 16)); if (d > T) return false; }
    return true;
  }

  /** EL PANEL: ¿qué hace con sus colores al compararlos con los del servidor?
   *    local = { p, mano }          p = la paleta que enseña el panel · mano = la eligió alguien a mano EN ESTE navegador
   *    rec   = { at, h, mano }|null lo último en que este navegador y el servidor estuvieron de acuerdo (at = la fecha del servidor)
   *    srv   = { p, mano, at }|null lo que guarda el servidor (null = nada todavía)
   *  → 'subir'   lo de aquí va al servidor
   *    'adoptar' lo del servidor pasa a ser lo de aquí (como elegido a mano)
   *    'soltar'  aquí se quita lo elegido a mano: en otro aparato se volvió a los colores automáticos
   *    'nada'
   *  Reglas: unos colores AUTOMÁTICOS nunca pisan unos elegidos a mano que este navegador no conocía; lo elegido a mano en dos
   *  aparatos a la vez lo gana el último que se tocó; lo automático solo se sube si se VE distinto. */
  function sincroniza(local, rec, srv) {
    if (!local || !local.p) return 'nada';
    var lh = huellaPaleta(local.p), lm = !!local.mano;
    if (!srv || !srv.p) return 'subir';                                              /* el servidor no tiene nada: se siembra con lo que se ve */
    var sh = huellaPaleta(srv.p), sm = !!srv.mano, sat = +srv.at || 0;
    var igual = lh === sh && lm === sm;
    var cambiado = !!rec && (lh !== rec.h || lm !== !!rec.mano);                      /* aquí se ha tocado algo desde el último acuerdo */
    if (rec && (+rec.at || 0) >= sat) {                                              /* este navegador ya conocía lo del servidor (o el servidor volvió atrás) */
      if (igual) return 'nada';
      return (!lm && !sm && parecidas(local.p, srv.p)) ? 'nada' : 'subir';
    }
    /* el servidor trae algo que este navegador no ha visto */
    if (sm) { if (cambiado) return 'subir'; return igual ? 'nada' : 'adoptar'; }
    if (lm) return (rec && rec.mano && !cambiado) ? 'soltar' : 'subir';              /* lo de aquí era lo ya compartido → se quitó en otro aparato; si no, es una elección que el servidor no conoce */
    return (lh === sh || parecidas(local.p, srv.p)) ? 'nada' : 'subir';
  }

  /** UNA PÁGINA DE LA CASA (un lab, el Inicio): ¿qué colores enseña? Los que dejó el panel en este navegador (al instante) o los del servidor.
   *    local = la paleta que dejó el panel aquí (o null) · rec = el último acuerdo del panel de aquí con el servidor · srv = { p, mano, at }|null */
  function paletaVigente(local, rec, srv) {
    if (!srv || !srv.p) return local ? paleta(local) : null;
    if (!local) return paleta(srv.p);
    if (rec) {
      if (rec.h !== huellaPaleta(local)) return paleta(local);                       /* tocada aquí después del último acuerdo: todavía no ha subido */
      if ((+rec.at || 0) >= (+srv.at || 0)) return paleta(local);                    /* lo de aquí ES lo acordado, y lo que esta pestaña sabe del servidor no es más nuevo (lo leyó al cargar): no se vuelve atrás */
    }
    return paleta(srv.p);
  }
  /** …¿y qué dibujo? La copia de este navegador (la dejan el panel y el Pixel Lab) o el del servidor.
   *    copia = { etag, doc }|null · srv = { etag, doc }|null (null = el servidor aún no ha contestado; doc null = «no hay dibujo»)
   *  Una copia «lab-…» recién hecha (el Pixel Lab la deja al guardar, con su hora dentro) manda dos minutos: el guardado puede ir aún de camino. */
  function dibujoVigente(copia, srv, ahora) {
    var c = copia && copia.doc && normaliza(copia.doc) ? { etag: String(copia.etag || ''), doc: copia.doc } : null;
    if (!srv) return c;
    if (c) { var m = /^lab-([0-9a-z]{1,12})$/.exec(c.etag), t = m ? parseInt(m[1], 36) : 0; if (t > 0 && (+ahora || 0) - t < 120000 && (+ahora || 0) >= t) return c; }
    return srv.doc && normaliza(srv.doc) ? { etag: String(srv.etag || ''), doc: srv.doc } : null;
  }

  return { VERSION: VERSION, CAJA: CAJA, ESCALA: ESCALA, LADO: LADO, ALETEO_MS: ALETEO_MS, PALETA: PALETA, SLOTS: SLOTS, TOPES: TOPES,
    paleta: paleta, normaliza: normaliza, deLaCasa: deLaCasa, tira: tira, fotogramasClave: fotogramasClave, descriptor: descriptor, valida: valida, dibujo: dibujo, huella: huella,
    canon: canon, huellaPaleta: huellaPaleta, parecidas: parecidas, sincroniza: sincroniza, paletaVigente: paletaVigente, dibujoVigente: dibujoVigente };
});
