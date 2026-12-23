/* assets/companion/mascota-panel.js — EL CHAT PRINCIPAL: los colores de la mascota van al servidor, y la mascota a la extensión (Companion 2 · v281)
 * ============================================================================================================
 * El dragón del chat (assets/dragon-fly.js + dragon-custom.js) sigue pintándose como siempre. Este guion NO lo pinta: hace que sea
 * LA MISMA mascota en todas partes.
 *
 *   1 · LOS COLORES, AL SERVIDOR. Los elige el dueño aquí (o salen de su avatar) y hasta la v281 vivían solo en el navegador del
 *       panel. Ahora se guardan también en las preferencias del panel (POST /api/panel { action:'prefs', mascot:{ palette, user } }):
 *       los labs, la extensión y tus otros aparatos pintan con ellos. Quién manda cuando aquí y allí no dicen lo mismo lo decide
 *       BytgonMascota.sincroniza (assets/companion/mascota.js): unos colores automáticos nunca pisan unos elegidos a mano en otro
 *       aparato; lo elegido a mano en otro aparato se ADOPTA aquí; y si allí se volvió a lo automático, aquí se suelta.
 *   2 · LA MASCOTA, A LA EXTENSIÓN. Cuando la extensión Bytgon Companion está emparejada con este panel, se le dice cuál es la
 *       mascota (el dragón con estos colores, o tu dibujo del Pixel Lab): un mensaje en esta misma ventana que lee SU guion de
 *       pestaña —comprueba que esta página es la de tu Bytgon emparejado, lo valida entero y lo guarda—; si es grande, primero
 *       solo su huella (la extensión contesta si ya la tiene). Sin extensión no se manda nada.
 *
 * En reposo no hace nada: una petición al cargar, y después solo cuando cambian los colores o el dibujo (sin temporizadores fijos).
 * Con un servidor sin reiniciar tras instalar (aún no conoce «mascota»), los colores no se suben: se reintenta en la carga siguiente.
 * API: BytgonMascotaPanel.estado() · .descriptor() · .ahora()
 * ========================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonMascotaPanel) return;
  var K_USUARIO = 'bytgon_pet_user_palette', K_DIBUJO = 'bytgon_mascot_v2', K_VIEJO = 'bytgon_custom_dragon_v1',
    K_ACUERDO = 'bytgon_mascota_sync_v1', K_SERVIDOR = 'bytgon_mascota_v1', K_OJOS = 'bytgon_pet_ojos', K_OJOS_REV = 'bytgon_pet_ojos_rev';
  var AQUI = location.origin, GRANDE = 6000;
  var S = { srv: undefined, sinServidor: false, aplicando: false, asentado: false, espera: null, enviada: '', pendiente: null, emparejada: false, subidas: 0, ultimo: '', vigia: null, intentos: 0 };

  function M() { return W.BytgonMascota || null; }
  function pet() { return W.BytgonPet || null; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* sin almacén */ } }
  function lee(k) { try { var r = lsGet(k); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function pide(url, opts) {
    opts = opts || {};
    if (typeof W.authedFetch === 'function') return W.authedFetch(url, opts);
    var L = W.BYTGON_LOCAL_SESSION, tk = L && L.token ? String(L.token) : '';
    if (!tk) return Promise.reject(new Error('sin sesión'));
    opts.headers = Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + tk });
    return fetch(url, opts);
  }

  /* ───────────────────────── lo de aquí ───────────────────────── */
  function aMano() { var u = lee(K_USUARIO); return Array.isArray(u) && u.length >= 7; }
  function local() { var p = pet(); return p && p.palette && !W.DragonPalette ? { p: p.palette, mano: aMano() } : null; }
  /** Lo que el panel enseña, como dato que puede viajar. */
  function descriptor() {
    var m = M(), p = pet(); if (!m) return null;
    var c = lee(K_DIBUJO), dib = c && c.doc ? c : null;
    if (!dib) { var v = lee(K_VIEJO); if (v && m.normaliza(v)) dib = { etag: 'viejo', doc: v }; }
    return m.descriptor({ colores: p && p.palette ? p.palette : null, dibujo: dib });
  }

  /* ───────────────────────── 1 · los colores y el servidor ───────────────────────── */
  function guardaServidor(mascot) {
    /* lo que ven las otras pestañas de la casa (los labs): la copia de «lo último que dijo el servidor», sin huella para que lo confirmen */
    var c = lee(K_SERVIDOR) || { docEtag: '', hay: false, decided: false };
    c.etag = ''; c.palette = mascot.palette; c.user = mascot.user === true; c.at = +mascot.at || 0;
    lsSet(K_SERVIDOR, JSON.stringify(c));
  }
  function acuerdo(at, p, mano) { var m = M(); lsSet(K_ACUERDO, JSON.stringify({ at: +at || 0, h: m.huellaPaleta(p), mano: !!mano })); }
  function sube(l) {
    var m = M(), cuerpo = { action: 'prefs', mascot: { palette: m.canon(l.p), user: !!l.mano } };
    S.subidas++;
    return pide('/api/panel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) }).then(function (r) { return r && r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.ok || !j.mascot || !j.mascot.palette) { S.sinServidor = true; return false; }      /* servidor sin reiniciar: no lo ha guardado */
      S.srv = { p: j.mascot.palette, mano: j.mascot.user === true, at: +j.mascot.at || 0 };
      acuerdo(S.srv.at, l.p, l.mano); guardaServidor(j.mascot);
      return true;
    }).catch(function () { return false; });
  }
  /* Lo del servidor pasa a ser lo de este navegador. `mano` = allí lo eligió alguien (aquí queda igual: elegido); si no, aquí se SUELTA
     lo elegido y se enseña lo automático de allí. Los ojos (el 7.º color) siguen la regla de la casa: blancos, o los elegidos a mano. */
  function adopta(srv, mano) {
    var m = M(), p = pet(); if (!m || !p || typeof p.setPalette7 !== 'function') return;
    var c = m.canon(srv.p), siete = m.SLOTS.map(function (k) { return c[k]; });
    S.aplicando = true;
    try {
      /* «elegidos a mano» lo apunta el propio dragón (persistUser: lo mismo que hace el selector de colores del panel) */
      if (mano) { if (siete[6] !== '#ffffff') lsSet(K_OJOS, siete[6]); else lsDel(K_OJOS); }
      else { lsDel(K_USUARIO); lsDel(K_OJOS); }
      lsSet(K_OJOS_REV, '260');
      p.setPalette7(siete, mano ? { persistUser: true } : undefined);
      try { W.dispatchEvent(new CustomEvent('bytgon-pet:palette-auto', { detail: { colors: siete, force: true } })); } catch (e) { /* sin sucesos */ }   /* las casillas de color se repintan */
    } finally { S.aplicando = false; }
    acuerdo(srv.at, srv.p, mano);
  }
  /** Compara lo de aquí con lo del servidor y hace lo que toque. `soloTraer` = todavía no se sube nada (los colores del avatar pueden no haber llegado). */
  function decide(soloTraer) {
    var m = M(), l = local(); if (!m || !l || S.srv === undefined || S.sinServidor) return;
    var que = m.sincroniza(l, lee(K_ACUERDO), S.srv);
    S.ultimo = que;
    if (que === 'adoptar') adopta(S.srv, true);
    else if (que === 'soltar') adopta(S.srv, false);
    else if (que === 'subir') { if (!soloTraer) sube(l).then(function (ok) { if (ok) envia(); }); return; }
    else if (S.srv && (!lee(K_ACUERDO) || lee(K_ACUERDO).at !== S.srv.at)) acuerdo(S.srv.at, l.p, l.mano);      /* de acuerdo: se apunta, para notar lo que cambie después */
    envia();
  }
  function consulta() {
    return pide('/api/panel?action=mascota', { cache: 'no-store' }).then(function (r) {
      if (!r) return null;
      if (r.status === 400) { S.sinServidor = true; return null; }      /* servidor sin reiniciar tras instalar */
      return r.ok ? r.json() : null;
    }).then(function (j) {
      if (!j || !j.ok) return;
      S.srv = j.palette ? { p: j.palette, mano: j.user === true, at: +j.at || 0 } : null;
      /* para las otras pestañas de la casa: lo pequeño de lo que dijo el servidor (el dibujo NO: su copia la lleva el dragón del panel, y este almacén va justo) */
      lsSet(K_SERVIDOR, JSON.stringify({ etag: '', docEtag: String(j.docEtag || ''), hay: !!j.doc, decided: j.decided === true, palette: j.palette || null, user: j.user === true, at: +j.at || 0 }));
      decide(!S.asentado);
    }).catch(function () {
      /* todavía sin sesión (entrando con Google tarda unos segundos) o sin red: unas pocas veces más, cada vez más espaciadas, y se deja
         para la carga siguiente. Solo si aún no hay respuesta: un fallo de después no vuelve a preguntar. */
      if (S.srv === undefined && !S.sinServidor && S.intentos < 5) { S.intentos++; setTimeout(consulta, 2000 * S.intentos); }
    });
  }
  /* un cambio de colores o de dibujo: se espera un momento (mientras se arrastra el selector de color llegan decenas) y se decide una vez */
  function cambio() {
    if (S.aplicando) return;
    clearTimeout(S.espera); S.espera = setTimeout(function () { S.espera = null; if (S.asentado) decide(false); envia(); }, 1500);
  }

  /* ───────────────────────── 2 · la mascota y la extensión ───────────────────────── */
  /* nunca a «cualquier origen»: solo a esta misma ventana y con este origen (lo recoge el guion de pestaña de la extensión) */
  function alExt(datos, replyTo) { try { W.postMessage({ source: 'bytgon-admin-mascota', h: datos.h, mascota: datos.mascota || null, replyTo: replyTo }, AQUI); } catch (e) { /* sin ventana */ } }
  function envia() {
    var m = M(); if (!m || !S.emparejada) return;
    var d = descriptor(); if (!d) return;
    var h = m.huella(d); if (h === S.enviada || (S.pendiente && S.pendiente.h === h)) return;
    var texto; try { texto = JSON.stringify(d); } catch (e) { return; }
    var id = 'masc-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    S.pendiente = { id: id, h: h, d: d, entera: texto.length <= GRANDE };
    alExt(S.pendiente.entera ? { h: h, mascota: d } : { h: h }, id);       /* grande: primero solo la huella */
  }
  function alLlegar(ev) {
    if (ev.origin !== AQUI || ev.source !== W) return;
    var d = ev.data; if (!d || typeof d !== 'object' || d.source !== 'bytgon-ext-bus') return;
    if (d.type === 'pair-state') {
      var antes = S.emparejada; S.emparejada = !!d.paired;
      if (S.emparejada && !antes) { S.enviada = ''; S.pendiente = null; }               /* recién emparejada: lo que se le dijo a otra ya no cuenta */
      if (S.emparejada) envia();                                                          /* se le dice cuál es la mascota (lo mismo dos veces no viaja) */
      return;
    }
    if (d.type === 'mascota-ack' && S.pendiente && d.replyTo === S.pendiente.id) {
      var p = S.pendiente; S.pendiente = null;
      if (d.ok) { S.enviada = p.h; return; }
      if (d.error === 'mascota-falta' && !p.entera) { var id = p.id + 'b'; S.pendiente = { id: id, h: p.h, d: p.d, entera: true }; alExt({ h: p.h, mascota: p.d }, id); }
      /* cualquier otro «no» (aún sin emparejar, una extensión anterior): no se da por enviada; se vuelve a intentar al emparejar o al cambiar */
    }
  }

  /* El dibujo del dragón se QUITA sin avisar (assets/dragon-custom.js solo avisa al ponerlo): se mira su lienzo, que aparece y
     desaparece dentro del dragón. Es un observador, no un sondeo: en reposo no hace nada. */
  function vigilaDibujo() {
    if (S.vigia || typeof W.MutationObserver !== 'function') return;
    var pix = D.querySelector('.nd-sprite>.nd-pixel'); if (!pix) return;
    S.vigia = new W.MutationObserver(function (l) {
      for (var i = 0; i < l.length; i++) { var ns = [].slice.call(l[i].addedNodes || []).concat([].slice.call(l[i].removedNodes || [])); for (var k = 0; k < ns.length; k++) if (ns[k] && ns[k].nodeName === 'CANVAS') { cambio(); return; } }
    });
    S.vigia.observe(pix, { childList: true });
  }

  /* ───────────────────────── arranque ───────────────────────── */
  function engancha() {
    var p = pet(); if (!p || p.__bytMascota) return !!p;
    var de = p.setPalette;
    if (typeof de === 'function') p.setPalette = function () { var r = de.apply(this, arguments); try { cambio(); } catch (e) { /* no estorba al dragón */ } return r; };
    p.__bytMascota = true; return true;
  }
  function arranca() {
    if (!M() || !engancha()) return;                       /* sin el núcleo o sin dragón (otra página): nada */
    W.addEventListener('message', alLlegar);
    W.addEventListener('bytgon-dragon:custom-applied', cambio);
    W.addEventListener('storage', function (e) { if (e.key === K_DIBUJO || e.key === K_VIEJO) cambio(); });
    vigilaDibujo();
    try { var pu = W.BytgonCompanionPuente; if (pu && pu.estado && pu.estado().emparejada) { S.emparejada = true; envia(); } } catch (e) { /* sin puente */ }
    /* se pregunta al servidor en cuanto se puede (lo elegido a mano en otro aparato se adopta sin esperar); subir, cuando el panel
       ya ha tenido tiempo de sacar los colores del avatar */
    var trasCargar = function () { vigilaDibujo(); consulta(); setTimeout(function () { S.asentado = true; decide(false); }, 4000); };
    if (D.readyState === 'complete') trasCargar(); else W.addEventListener('load', trasCargar, { once: true });
  }

  W.BytgonMascotaPanel = { build: '281.0', descriptor: descriptor, ahora: function () { S.asentado = true; decide(false); },
    estado: function () { return { servidor: S.srv === undefined ? 'sin-respuesta' : (S.srv ? 'con-colores' : 'vacio'), sinServidor: S.sinServidor, emparejada: S.emparejada, enviada: S.enviada, ultimo: S.ultimo, subidas: S.subidas }; } };
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', arranca); else arranca();
})();
