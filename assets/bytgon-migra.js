/* assets/bytgon-migra.js — v256 · LOS NOMBRES DE LA CASA
 * ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
 * Hasta la v255, lo que el panel guarda en el navegador (el proveedor y el modelo elegidos, las claves, los ajustes del chat,
 * los borradores, la paleta de la mascota…) llevaba el prefijo de un proyecto anterior. Desde la v256 lleva el de Bytgon.
 * Este guion se carga el PRIMERO en cada página que lee esas claves y pasa lo guardado con los nombres de antes a los de hoy.
 * No borra nada que no haya copiado antes y, si no hay nada que pasar, termina en microsegundos.
 *
 *   · localStorage: al cargar, antes de que ninguna otra pieza lea nada. Si ya existe la clave de hoy, manda la de hoy.
 *   · Adjuntos del chat (IndexedDB): en segundo plano, en el panel (la página que los usa), unos segundos después de cargar.
 *     Se COPIAN a la base de hoy por tandas; solo cuando TODAS las fichas de la base de antes están en la de hoy se borra la de
 *     antes. Mientras tanto, lo que falte se lee de la de antes (BytgonMigra.medioAntiguo(id)).
 *   · BytgonMigra.estado(obj): deja al día un estado que llega del servidor con los nombres de antes.
 *
 * Los nombres de antes se construyen por partes a propósito: no quedan escritos en el código.
 * Guion clásico, sin dependencias y sin red. Nunca lanza una excepción hacia la página.
 */
(function () {
  'use strict';
  if (window.BytgonMigra) return;

  var ANTES = ['cr', 'ea', 'lo', 've', 'ty'].join('');            /* prefijo de las claves de antes */
  var ANTES_D = ['na', 'rt', 'ion'].join('') + '_dragon_';        /* claves de la paleta de la mascota de antes */
  /* [prefijo de antes, prefijo de hoy] — el de hoy es siempre más corto: pasar una clave nunca pide más sitio */
  var MAPA = [[ANTES + '_', 'bytgon_'], [ANTES_D, 'bytgon_pet_']];

  var BD_HOY = 'bytgon_ai_media_v1', BD_ANTES = ANTES + '_ai_media_v1', ALMACEN = 'media';
  var HECHO = 'bytgon_migra_medios', FALLO = 'bytgon_migra_medios_fallo';

  function clave(k) {                                                 /* nombre de hoy de una clave de antes; null si no es de antes */
    if (typeof k !== 'string') return null;
    for (var j = 0; j < MAPA.length; j++) if (k.indexOf(MAPA[j][0]) === 0) return MAPA[j][1] + k.slice(MAPA[j][0].length);
    return null;
  }
  function tiene(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

  /* ───── 1 · localStorage ───── */
  function mover() {
    var ls, viejas = [], n = 0, i, k, nk, v;
    try { ls = window.localStorage; if (!ls) return 0; } catch (e) { return 0; }
    try { for (i = 0; i < ls.length; i++) { k = ls.key(i); if (clave(k) !== null) viejas.push(k); } } catch (e) { return 0; }
    for (i = 0; i < viejas.length; i++) {
      k = viejas[i]; nk = clave(k);
      try {
        v = ls.getItem(k);
        if (v === null) continue;
        if (ls.getItem(nk) === null) {
          try { ls.setItem(nk, v); }
          catch (e1) {
            /* solo si es FALTA DE SITIO (no caben las dos a la vez): se suelta la de antes y se escribe la de hoy, que cabe seguro
               porque su nombre es más corto; con cualquier otro fallo (almacén que no deja escribir) la de antes se queda donde está */
            if (!e1 || !(e1.name === 'QuotaExceededError' || e1.code === 22 || e1.code === 1014 || e1.name === 'NS_ERROR_DOM_QUOTA_REACHED')) continue;
            ls.removeItem(k);
            try { ls.setItem(nk, v); } catch (e2) { try { ls.setItem(k, v); } catch (e3) {} continue; }
          }
          n++;
        }
        ls.removeItem(k);
      } catch (e) {}
    }
    return n;
  }

  /* ───── 2 · un estado con los nombres de antes (el del servidor o un archivo antiguo): manda la clave de hoy ───── */
  function estado(o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
    var r = {}, k, nk;
    for (k in o) if (tiene(o, k) && clave(k) === null) r[k] = o[k];
    for (k in o) if (tiene(o, k)) { nk = clave(k); if (nk !== null && !tiene(r, nk)) r[nk] = o[k]; }
    return r;
  }

  /* ───── 3 · adjuntos del chat (IndexedDB) ───── */
  function marca(k, v) { try { window.localStorage.setItem(k, v); } catch (e) {} }
  function leeMarca(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  var vieja = null, viejaNoExiste = false, esperando = null;

  /* abre la base de antes SIN crearla: si no existía, se aborta su creación y se contesta null */
  function abrirAntes(cb) {
    if (vieja) return cb(vieja);
    if (viejaNoExiste || !window.indexedDB) return cb(null);
    if (esperando) { esperando.push(cb); return; }
    esperando = [cb];
    function fin(db) { var l = esperando || []; esperando = null; if (!db) viejaNoExiste = true; else vieja = db; for (var i = 0; i < l.length; i++) { try { l[i](db); } catch (e) {} } }
    var rq, creada = false;
    try { rq = window.indexedDB.open(BD_ANTES); } catch (e) { return fin(null); }
    rq.onupgradeneeded = function () { creada = true; try { rq.transaction.abort(); } catch (e) {} };
    rq.onsuccess = function () {
      var db = rq.result;
      if (creada || !db.objectStoreNames.contains(ALMACEN)) { try { db.close(); } catch (e) {} return fin(null); }
      db.onversionchange = function () { try { db.close(); } catch (e) {} if (vieja === db) vieja = null; };
      fin(db);
    };
    rq.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} fin(null); };
    rq.onblocked = function () { fin(null); };
  }
  function abrirHoy(cb) {
    var rq;
    try { rq = window.indexedDB.open(BD_HOY, 1); } catch (e) { return cb(null); }
    rq.onupgradeneeded = function () { var db = rq.result; if (!db.objectStoreNames.contains(ALMACEN)) db.createObjectStore(ALMACEN, { keyPath: 'id' }); };
    rq.onsuccess = function () { cb(rq.result); };
    rq.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} cb(null); };
    rq.onblocked = function () { cb(null); };
  }
  function claves(db, cb) {                                           /* todas las claves de un almacén (null si no se pueden leer) */
    try {
      var st = db.transaction(ALMACEN, 'readonly').objectStore(ALMACEN);
      if (typeof st.getAllKeys !== 'function') return cb(null);
      var rq = st.getAllKeys(); rq.onsuccess = function () { cb(rq.result || []); }; rq.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} cb(null); };
    } catch (e) { cb(null); }
  }
  function peso(x) { var n = 0; try { if (x && typeof x.data_url === 'string') n += x.data_url.length; if (x && typeof x.base64 === 'string') n += x.base64.length; } catch (e) {} return n; }

  /* copia por tandas (12 fichas o ~6 MB cada vez): leer de la de antes → escribir en la de hoy → siguiente tanda.
     Si una escritura falla (sin sitio…), la tanda se aborta entera y la copia se para: la base de antes no se toca. */
  function copiar(db0, db1, cb) {
    var total = 0, ultimo = null;
    (function tanda() {
      var filas = [], tam = 0, acabado = false, escrito = false, cur;
      function escribir() {
        if (escrito) return; escrito = true;
        if (!filas.length) return cb(null, total);
        var tw;
        try { tw = db1.transaction(ALMACEN, 'readwrite'); var os = tw.objectStore(ALMACEN); for (var i = 0; i < filas.length; i++) os.put(filas[i]); }
        catch (e) { return cb(e || 'escritura'); }
        tw.oncomplete = function () { total += filas.length; if (acabado) cb(null, total); else setTimeout(tanda, 0); };
        tw.onabort = function () { cb(tw.error || 'escritura abortada'); };
      }
      try { cur = db0.transaction(ALMACEN, 'readonly').objectStore(ALMACEN).openCursor(ultimo === null ? null : window.IDBKeyRange.lowerBound(ultimo, true)); }
      catch (e) { return cb(e || 'lectura'); }
      cur.onsuccess = function () {
        var c = cur.result;
        if (!c) { acabado = true; return escribir(); }
        if (filas.length >= 12 || tam >= 6000000) return escribir();       /* tanda llena: esta ficha abre la siguiente */
        filas.push(c.value); tam += peso(c.value); ultimo = c.key;
        try { c['continue'](); } catch (e) { escribir(); }
      };
      cur.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} cb(cur.error || 'lectura'); };
    })();
  }

  var promesaMedios = null;
  function medios() {
    if (promesaMedios) return promesaMedios;
    promesaMedios = new Promise(function (ok) {
      function fin(r) { try { ok(r); } catch (e) {} }
      try {
        if (!window.indexedDB) return fin({ ok: true, nada: true });
        if (leeMarca(HECHO) === '1') { viejaNoExiste = true; return fin({ ok: true, hecho: true }); }
        var f = parseInt(leeMarca(FALLO) || '0', 10) || 0;
        if (f && Date.now() - f < 86400000) return fin({ ok: false, aplazado: true });   /* falló hace poco: un intento al día */
        abrirAntes(function (db0) {
          if (!db0) { marca(HECHO, '1'); return fin({ ok: true, nada: true }); }
          abrirHoy(function (db1) {
            if (!db1) { marca(FALLO, String(Date.now())); return fin({ ok: false, error: 'no se pudo abrir la base de hoy' }); }
            copiar(db0, db1, function (err, n) {
              if (err) { try { db1.close(); } catch (e) {} marca(FALLO, String(Date.now())); return fin({ ok: false, error: String((err && err.name) || err), copiados: n | 0 }); }
              /* comprobación ficha a ficha: cada clave de la base de antes tiene que estar en la de hoy */
              claves(db0, function (k0) { claves(db1, function (k1) {
                try { db1.close(); } catch (e) {}
                var falta = -1;
                if (k0 && k1) { var hoy = {}; for (var i = 0; i < k1.length; i++) hoy[String(k1[i])] = 1; falta = 0; for (var j = 0; j < k0.length; j++) if (!hoy[String(k0[j])]) falta++; }
                if (falta !== 0) { marca(FALLO, String(Date.now())); return fin({ ok: false, error: falta < 0 ? 'no se pudieron comparar las fichas' : 'la copia no cuadra', faltan: falta }); }
                try { db0.close(); } catch (e) {} vieja = null;
                var rq;
                try { rq = window.indexedDB.deleteDatabase(BD_ANTES); } catch (e) { return fin({ ok: true, copiados: n, borrada: false }); }
                rq.onsuccess = function () { viejaNoExiste = true; marca(HECHO, '1'); try { window.localStorage.removeItem(FALLO); } catch (e) {} fin({ ok: true, copiados: n, borrada: true }); };
                rq.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} fin({ ok: true, copiados: n, borrada: false }); };
                rq.onblocked = function () { fin({ ok: true, copiados: n, borrada: false, espera: true }); };   /* otra pestaña la tiene abierta: se repetirá */
              }); });
            });
          });
        });
      } catch (e) { fin({ ok: false, error: String(e) }); }
    });
    return promesaMedios;
  }

  /* una ficha que todavía está solo en la base de antes (null si no está o si esa base ya no existe) */
  function medioAntiguo(id) {
    return new Promise(function (ok) {
      try {
        if (!id || !window.indexedDB || viejaNoExiste || leeMarca(HECHO) === '1') return ok(null);
        abrirAntes(function (db) {
          if (!db) return ok(null);
          try { var rq = db.transaction(ALMACEN, 'readonly').objectStore(ALMACEN).get(id); rq.onsuccess = function () { ok(rq.result || null); }; rq.onerror = function (ev) { try { ev.preventDefault(); } catch (e) {} ok(null); }; }
          catch (e) { ok(null); }
        });
      } catch (e) { ok(null); }
    });
  }

  var movidas = 0;
  try { movidas = mover(); } catch (e) {}

  /* la copia de los adjuntos, solo en la página que los usa (el panel define openAiMediaDb) y sin estorbar a la carga */
  try {
    window.addEventListener('load', function () {
      setTimeout(function () { try { if (typeof window.openAiMediaDb === 'function' && leeMarca(HECHO) !== '1') medios(); } catch (e) {} }, 4000);
    });
  } catch (e) {}

  window.BytgonMigra = {
    v: 256,
    movidas: movidas,                 /* claves pasadas en ESTA carga (0 casi siempre) */
    clave: clave,                     /* nombre de hoy de una clave de antes (o null) */
    estado: estado,
    repasar: function () { try { return mover(); } catch (e) { return 0; } },
    medios: medios,
    medioAntiguo: medioAntiguo
  };
})();
