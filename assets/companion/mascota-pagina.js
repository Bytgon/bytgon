/* assets/companion/mascota-pagina.js — LA MASCOTA EN TODAS LAS PÁGINAS DE LA CASA (Companion 2 · v281)
 * ============================================================================================================
 * Encargo del 22-dic-2026: «la mascota visible en todas las webs de fábrica y debe ser el mismo… pixel bytgon». Hasta la v281 solo la
 * tenía el chat principal. Este guion la pone en el Inicio, en los estudios y en los labs: EL MISMO dibujo (el dragón de la casa
 * con los colores del dueño, o su dibujo del Pixel Lab), pintado con el pintor único (assets/companion/pintor.js).
 *
 * Cómo se usa: <script defer src="/assets/companion/mascota-pagina.js?v=281"></script> detrás de la sesión local (la etiqueta la pone
 *   el parche de páginas de esta versión). Él solo trae lo que necesita (la plantilla del dragón, el núcleo, el pintor y el menú).
 * Cuándo NO hace nada (ni una petición): sin la sesión del dueño · dentro de un marco (manda la página de fuera) · en el chat
 *   principal (tiene su dragón, assets/dragon-fly.js) · en la ventana compañera del Cerebro.
 * De dónde sale el dibujo, por este orden:
 *   1º  lo que dejó el panel en ESTE navegador (los colores: 'bytgon_pet_palette'; el dibujo: 'bytgon_mascot_v2'), al instante;
 *   2º  tu Bytgon (/api/panel?action=mascota): UNA petición por carga, con huella — si no ha cambiado, no baja nada. Así es la
 *       misma en todos tus aparatos. Con un servidor sin reiniciar tras instalar (esa acción aún no existe) se pregunta solo
 *       por el dibujo (/api/pixel?action=mascot), como hace el panel.
 * En reposo no hace NADA: ni temporizadores, ni peticiones, ni cambios en la página (la animación es del navegador).
 * Es un botón de verdad: se llega con el tabulador, Intro abre su menú, las flechas lo recorren y Escape lo cierra. Se puede
 *   arrastrar (recuerda su sitio en cada página) y ocultar (lo mismo que en el chat: 'bytgon_pet_hidden'; con ella oculta queda,
 *   para el teclado, «Mostrar a Bytgon»).
 * Si en esta página está también la extensión Bytgon Companion, su mascota y su chat se apartan (hay UNA mascota); su aviso de
 *   tarea con «Parar» y su pregunta de permiso se quedan.
 * API: BytgonMascotaPagina.repinta() · .abrir() · .cerrar() · .estado() · .FRASES
 * ========================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonMascotaPagina) return;
  try { if (W.top !== W.self) return; } catch (e) { return; }
  if (W.BytgonPet || D.getElementById('bytgon-pet')) return;
  if (/[?&]vivo=1(?:&|$)/.test(String(location.search || ''))) return;

  var V = '281', BUILD = '281.0';
  var BASE = '/assets/', ICONOS = '/assets/bytgon-icons.svg?v=200';
  var K_OCULTO = 'bytgon_pet_hidden', K_DIBUJO = 'bytgon_mascot_v2', K_VIEJO = 'bytgon_custom_dragon_v1', K_PALETA = 'bytgon_pet_palette',
    K_ACUERDO = 'bytgon_mascota_sync_v1', K_SERVIDOR = 'bytgon_mascota_v1', K_SITIO = 'bytgon_mascota_sitio_v1';
  /* Todo lo que se pinta con letras está AQUÍ (y su inglés, en el diccionario común: la mascota sale en todas las páginas). */
  var FRASES = { boton: 'Bytgon Companion: abrir el menú', menu: 'Bytgon Companion', mostrar: 'Mostrar a Bytgon' };
  var S = { montada: false, oculta: false, abierto: false, srv: null, pintado: '', M: null, P: null, N: null, pidio: false };
  var boton = null, caja = null, menu = null, volver = null;

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* sin almacén */ } }
  function lee(k) { try { var r = lsGet(k); return r ? JSON.parse(r) : null; } catch (e) { return null; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* Lo que lleva LETRAS (el nombre del botón, el menú, «Mostrar a Bytgon») se pinta UNA vez y no se vuelve a escribir: la capa de idiomas
     lo traduce una vez y ahí se queda (nada que comparar con el original, porque nada se repinta). Lo único que cambia después es
     aria-expanded, que no se traduce, y solo se escribe si cambia. */
  function expande(v) { if (boton && boton.getAttribute('aria-expanded') !== v) boton.setAttribute('aria-expanded', v); }

  /* ───────────────────────── la sesión del dueño (la misma que usan la casa y el Pixel Lab) ───────────────────────── */
  function token() {
    try { if (W.BYTGON_LOCAL_SESSION && W.BYTGON_LOCAL_SESSION.token) return Promise.resolve(String(W.BYTGON_LOCAL_SESSION.token)); } catch (e) { /* sigue */ }
    try { var fb = W.firebase; if (fb && fb.apps && fb.apps.length && typeof fb.auth === 'function') { var u = fb.auth().currentUser; if (u) return u.getIdToken().catch(function () { return null; }); } } catch (e) { /* sigue */ }
    return Promise.resolve(null);
  }
  /* Con el Pase de casa la sesión ya está cuando corre este guion. Con Google tarda: se mira unas pocas veces y se deja. */
  function esperarSesion() { var n = 0; (function paso() { token().then(function (t) { if (t) { monta(); return; } if (++n < 30) setTimeout(paso, n < 8 ? 500 : 2000); }); })(); }

  /* ───────────────────────── lo que necesita: cuatro guiones de la casa ───────────────────────── */
  function trae(src, listo) {
    return new Promise(function (ok) {
      if (listo()) return ok(true);
      var s = D.createElement('script'); s.src = src; s.async = true;
      s.onload = function () { ok(!!listo()); }; s.onerror = function () { ok(false); };
      (D.head || D.documentElement).appendChild(s);
    });
  }
  function piezas() {
    return Promise.all([
      trae(BASE + 'dragon-frames.js?v=' + V, function () { return !!W.__DRAGON_FRAMES__; }),
      trae(BASE + 'companion/mascota.js?v=' + V, function () { return !!W.BytgonMascota; }),
      trae(BASE + 'companion/pintor.js?v=' + V, function () { return !!W.BytgonPintor; }),
      trae(BASE + 'companion/menu.js?v=' + V, function () { return !!W.BytgonMenuMascota; })
    ]).then(function (r) { S.M = W.BytgonMascota; S.P = W.BytgonPintor; S.N = W.BytgonMenuMascota; return !!(r[1] && r[2] && S.M && S.P); });
  }

  /* ───────────────────────── estilos (propios: la página puede no llevar el kit) ───────────────────────── */
  function estilos() {
    if (D.getElementById('bytMascCss')) return;
    var st = D.createElement('style'); st.id = 'bytMascCss';
    st.textContent = [
      '#byt-masc,#byt-masc-menu,#byt-masc-volver{--bm-papel:#fff;--bm-tinta:#0C1B33;--bm-suave:#5B6B85;--bm-linea:rgba(12,54,173,.16);--bm-fondo2:#F3F6FC;--bm-marca:#0C36AD;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}',
      'html[data-bytheme=night] #byt-masc,html[data-bytheme=night] #byt-masc-menu,html[data-bytheme=night] #byt-masc-volver{--bm-papel:#12233F;--bm-tinta:#EAF1FB;--bm-suave:#A9B8D2;--bm-linea:rgba(255,255,255,.16);--bm-fondo2:#0C1B33;--bm-marca:#7FA6FF}',
      '#byt-masc{position:fixed;z-index:9990;right:8px;bottom:150px;margin:0;padding:0;border:0;background:transparent;border-radius:16px;cursor:grab;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent;filter:drop-shadow(0 8px 14px rgba(0,0,0,.18))}',
      '#byt-masc[hidden]{display:none!important}',
      '#byt-masc.bm-arrastra{cursor:grabbing;filter:drop-shadow(0 12px 22px rgba(0,0,0,.28))}',
      /* con un diálogo de la página abierto se quita de en medio (va por encima de todo, y en un teléfono los diálogos son hojas que suben
         desde abajo: taparía sus botones). Solo CSS: nadie vigila la página. Un diálogo que está en la página pero con el atributo «hidden»
         no cuenta (los diálogos de la casa se crean al abrirse y se quitan al cerrarse). */
      'html:has([aria-modal="true"]:not([hidden])) #byt-masc,html:has(dialog[open]) #byt-masc,html:has([aria-modal="true"]:not([hidden])) #byt-masc-menu,html:has(dialog[open]) #byt-masc-menu{visibility:hidden!important;pointer-events:none!important}',
      '#byt-masc:focus-visible{outline:3px solid #FFDA40;outline-offset:2px}',
      '#byt-masc .bm-caja{position:relative;display:block;pointer-events:none}',
      '#byt-masc-menu{position:fixed;z-index:9991;display:none;min-width:240px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow-y:auto;box-sizing:border-box;padding:8px;background:var(--bm-papel);color:var(--bm-tinta);border:1px solid var(--bm-linea);border-radius:16px;box-shadow:0 1px 3px rgba(12,54,173,.10),0 12px 36px rgba(12,54,173,.16);font-size:14px;line-height:1.3}',
      '#byt-masc-menu.on{display:block}',
      '#byt-masc-menu .bm-t{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--bm-suave);padding:8px 12px 4px}',
      '#byt-masc-menu .bm-o{display:flex;align-items:center;gap:12px;width:100%;min-height:44px;box-sizing:border-box;text-align:left;text-decoration:none;background:transparent;border:0;margin:0;color:inherit;padding:0 12px;border-radius:10px;cursor:pointer;font:500 14px/1.3 inherit;font-family:inherit;-webkit-user-select:none;user-select:none;touch-action:manipulation}',
      '#byt-masc-menu .bm-o .bm-i{flex:none;width:20px;height:20px;color:var(--bm-marca);fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}',
      '#byt-masc-menu .bm-o:hover{background:var(--bm-fondo2)}',
      '#byt-masc-menu .bm-o:focus-visible,#byt-masc-volver:focus-visible{outline:3px solid #FFDA40;outline-offset:-3px}',
      '#byt-masc-menu .bm-o.bm-parar{background:#E5484D;color:#fff;font-weight:700;justify-content:center;border-radius:999px;margin:2px 0 6px}',
      '#byt-masc-menu .bm-o.bm-parar .bm-i{color:#fff}',
      /* con la mascota oculta: no se ve hasta que se llega con el tabulador (y entonces sí) */
      '#byt-masc-volver{position:fixed;right:12px;bottom:12px;z-index:9990;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid var(--bm-linea);background:var(--bm-papel);color:var(--bm-tinta);font:700 14px/1 inherit;font-family:inherit;cursor:pointer;opacity:0;pointer-events:none}',
      '#byt-masc-volver:focus{opacity:1;pointer-events:auto}',
      '#byt-masc-volver[hidden]{display:none!important}',
      /* UNA mascota: en una página de la casa, la de la extensión y su chat se apartan (su aviso de tarea y su pregunta, no) */
      'html.byt-masc-casa #bytgon-root,html.byt-masc-casa #bytgon-menu,html.byt-masc-casa #bytgon-panel{display:none!important}'
    ].join('\n');
    (D.head || D.documentElement).appendChild(st);
  }
  function ico(par) { var n = Array.isArray(par) ? par[0] : par; return '<svg class="bm-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="' + ICONOS + '#bgi-' + esc(n) + '"/></svg>'; }

  /* ───────────────────────── qué mascota toca ───────────────────────── */
  /* El DIBUJO sale siempre de la copia de este navegador ('bytgon_mascot_v2': la dejan el panel y el Pixel Lab, y aquí se pone al día
     con el servidor). Los COLORES, de lo que dejó el panel aquí o de lo último que dijo el servidor, según quién vaya por delante.
     De lo que dijo el servidor se guarda solo lo pequeño (K_SERVIDOR: sin el dibujo, que ya está en su copia; el almacén del panel va justo). */
  function descriptor() {
    var M = S.M, srv = S.srv || lee(K_SERVIDOR), c = lee(K_DIBUJO), dib = c && c.doc && M.normaliza(c.doc) ? c : null;
    if (!dib && !(srv && srv.decided)) { var v = lee(K_VIEJO); if (v && M.normaliza(v)) dib = { etag: 'viejo', doc: v }; }   /* el dibujo del Pixel Lab de antes, mientras el dueño no elija */
    var pal = M.paletaVigente(lee(K_PALETA), lee(K_ACUERDO), srv && srv.palette ? { p: srv.palette, mano: srv.user === true, at: srv.at } : null);
    return M.descriptor({ colores: pal, dibujo: dib });
  }
  function pinta() {
    if (!S.montada || S.oculta) return;
    var d = descriptor(), h = S.M.huella(d);
    var r = S.P.pinta(caja, S.M.dibujo(d, W.__DRAGON_FRAMES__), { M: S.M, escala: S.M.ESCALA, huella: h });
    if (r && r.ok) S.pintado = h;
  }

  /* ───────────────────────── tu Bytgon: una petición por carga ───────────────────────── */
  function reciente(c) { var m = c && /^lab-([0-9a-z]{1,12})$/.exec(String(c.etag || '')), t = m ? parseInt(m[1], 36) : 0, a = Date.now(); return t > 0 && a >= t && a - t < 120000; }
  function consulta() {
    if (S.pidio) return;
    if (D.hidden) { D.addEventListener('visibilitychange', function una() { if (!D.hidden) { D.removeEventListener('visibilitychange', una); consulta(); } }); return; }
    S.pidio = true;
    token().then(function (tk) {
      if (!tk) return;
      var cab = { Authorization: 'Bearer ' + tk }, guardado = lee(K_SERVIDOR), copia = lee(K_DIBUJO), etag = guardado && typeof guardado.etag === 'string' ? guardado.etag : '';
      /* la huella solo vale si este navegador TIENE lo que dice tener: si falta la copia del dibujo, se pide entero */
      if (guardado && guardado.hay && !reciente(copia) && (!copia || String(copia.etag || '') !== String(guardado.docEtag || ''))) etag = '';
      return fetch('/api/panel?action=mascota' + (etag ? '&etag=' + encodeURIComponent(etag) : ''), { cache: 'no-store', headers: cab }).then(function (r) {
        if (r.status === 400) return soloDibujo(cab, copia);          /* servidor sin reiniciar tras instalar: esa acción aún no existe */
        return r.ok ? r.json() : null;
      }).then(function (j) {
        if (!j || !j.ok) return;
        if (j.same) { S.srv = guardado; return; }
        var srv = { etag: String(j.etag || ''), docEtag: String(j.docEtag || ''), hay: !!j.doc, decided: j.decided === true, palette: j.palette || null, user: j.user === true, at: +j.at || 0 };
        alDia(j.doc || null, srv.docEtag);
        S.srv = srv; lsSet(K_SERVIDOR, JSON.stringify(srv));
        pinta();
      });
    }).catch(function () { /* sin red: se queda lo de este navegador */ });
  }
  function soloDibujo(cab, copia) {
    var etag = copia && typeof copia.etag === 'string' && !/^lab-/.test(copia.etag) ? copia.etag : '';
    return fetch('/api/pixel?action=mascot' + (etag ? '&etag=' + encodeURIComponent(etag) : ''), { cache: 'no-store', headers: cab }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.ok) return null;
      var doc = j.same ? (copia ? copia.doc : null) : (j.doc || null);
      return { ok: true, etag: '', doc: doc, docEtag: doc ? String(j.etag || '') : '', decided: j.decided === true, palette: null };      /* sin huella: en la carga siguiente se vuelve a preguntar entero */
    });
  }
  /* La copia del dibujo de este navegador se pone al día con lo del servidor (el mismo formato que deja el panel): así el chat
     principal también lo tiene al instante la próxima vez. Una copia recién hecha en el Pixel Lab de aquí no se pisa. */
  function alDia(doc, docEtag) {
    var copia = lee(K_DIBUJO), vig = S.M.dibujoVigente(copia, { etag: docEtag, doc: doc }, Date.now());
    if (vig) { if (!copia || String(copia.etag || '') !== vig.etag) lsSet(K_DIBUJO, JSON.stringify({ etag: vig.etag, doc: vig.doc })); }
    else if (copia) lsDel(K_DIBUJO);
  }

  /* ───────────────────────── el sitio (se recuerda por página) ───────────────────────── */
  function lado() { return S.M && S.M.LADO ? S.M.LADO : 99; }
  function sitioGuardado() { var t = lee(K_SITIO); var p = t && t[location.pathname]; return Array.isArray(p) && p.length === 2 && isFinite(p[0]) && isFinite(p[1]) ? { r: +p[0], b: +p[1] } : null; }
  function guardaSitio(r, b) {
    var t = lee(K_SITIO) || {}, claves = Object.keys(t);
    if (claves.length > 60 && !t[location.pathname]) delete t[claves[0]];
    t[location.pathname] = [Math.round(r), Math.round(b)]; lsSet(K_SITIO, JSON.stringify(t));
  }
  var sitio = { r: 8, b: 150 };
  function coloca(r, b) {
    var L = lado(), maxR = Math.max(0, W.innerWidth - L), maxB = Math.max(0, W.innerHeight - L);
    r = Math.max(0, Math.min(maxR, r)); b = Math.max(0, Math.min(maxB, b)); sitio = { r: r, b: b };
    var sr = Math.round(r) + 'px', sb = Math.round(b) + 'px';
    if (boton.style.right !== sr) boton.style.right = sr;
    if (boton.style.bottom !== sb) boton.style.bottom = sb;
  }

  /* ───────────────────────── el menú (una sola definición: assets/companion/menu.js) ───────────────────────── */
  function pintaMenu() {
    var N = S.N, lista = N ? N.construir({ sitio: 'lab', hilo: false, trabajando: false, voz: false, accesos: [] }) : [];
    var html = '';
    for (var i = 0; i < lista.length; i++) {
      var o = lista[i];
      if (o.tipo === 'titulo') html += '<div class="bm-t" aria-hidden="true">' + esc(o.texto) + '</div>';
      else if (o.tipo === 'enlace') html += '<a class="bm-o" role="menuitem" href="' + esc(o.href) + '" data-id="' + esc(o.id) + '">' + ico(o.icono) + '<span' + (o.deUsuario ? ' translate="no"' : '') + '>' + esc(o.texto) + '</span></a>';
      else html += '<button type="button" class="bm-o' + (o.peligro ? ' bm-parar' : '') + '" role="menuitem" data-a="' + esc(o.id) + '">' + ico(o.icono) + '<span>' + esc(o.texto) + '</span></button>';
    }
    menu.innerHTML = html;
  }
  function opciones() { return Array.prototype.slice.call(menu.querySelectorAll('.bm-o')); }
  function abre(conTeclado) {
    if (S.oculta || !S.montada) return;
    if (!menu.firstChild) pintaMenu();
    menu.classList.add('on'); S.abierto = true; expande('true');
    var r = boton.getBoundingClientRect(), mw = menu.offsetWidth || 240, mh = menu.offsetHeight || 300, Wd = W.innerWidth, H = W.innerHeight;
    /* a la izquierda de la mascota; si no cabe, a su derecha; y si tampoco (un teléfono), encima —o debajo—. Nunca fuera de la pantalla. */
    var x = r.left - mw - 10, y = r.top - 10;
    if (x < 8) x = r.right + 10;
    if (x + mw > Wd - 8) { x = Math.min(r.right - mw, Wd - mw - 8); y = r.top - mh - 10; if (y < 8) y = r.bottom + 10; }
    if (y + mh > H - 8) y = H - mh - 8;
    menu.style.left = Math.max(8, Math.round(x)) + 'px'; menu.style.top = Math.max(8, Math.round(y)) + 'px';
    if (conTeclado) { var p = opciones()[0]; if (p) p.focus(); }
  }
  function cierra(devolverFoco) {
    if (!S.abierto) return;
    menu.classList.remove('on'); S.abierto = false; expande('false');
    if (devolverFoco) { try { boton.focus(); } catch (e) { /* ya no está */ } }
  }

  /* ───────────────────────── ocultar y volver ───────────────────────── */
  function aplicaOculto() {
    var o = lsGet(K_OCULTO) === '1'; S.oculta = o;
    if (boton.hidden !== o) boton.hidden = o;
    if (volver.hidden !== !o) volver.hidden = !o;
    if (o) cierra(false); else pinta();
  }

  /* ───────────────────────── montarla ───────────────────────── */
  function construye() {
    estilos();
    D.documentElement.classList.add('byt-masc-casa');
    boton = D.createElement('button'); boton.id = 'byt-masc'; boton.type = 'button';
    boton.setAttribute('aria-haspopup', 'menu'); boton.setAttribute('aria-expanded', 'false'); boton.setAttribute('aria-label', FRASES.boton);
    caja = D.createElement('span'); caja.className = 'bm-caja'; caja.setAttribute('aria-hidden', 'true');
    var L = lado(); caja.style.width = L + 'px'; caja.style.height = L + 'px';
    boton.appendChild(caja);
    menu = D.createElement('div'); menu.id = 'byt-masc-menu'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', FRASES.menu);
    volver = D.createElement('button'); volver.id = 'byt-masc-volver'; volver.type = 'button'; volver.hidden = true; volver.textContent = FRASES.mostrar;
    D.body.appendChild(boton); D.body.appendChild(menu); D.body.appendChild(volver);
    S.montada = true;
    var g = sitioGuardado(); coloca(g ? g.r : 8, g ? g.b : 150);

    /* arrastrar (con ratón o con el dedo) y tocar: un toque sin moverla abre el menú */
    var arr = null, arrastro = false;
    boton.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button > 0) return;
      arr = { id: e.pointerId, x: e.clientX, y: e.clientY, r: sitio.r, b: sitio.b, movida: false }; arrastro = false;
      try { boton.setPointerCapture(e.pointerId); } catch (x) { /* sin captura: sigue valiendo dentro del botón */ }
    });
    boton.addEventListener('pointermove', function (e) {
      if (!arr || e.pointerId !== arr.id) return;
      var dx = e.clientX - arr.x, dy = e.clientY - arr.y;
      if (!arr.movida) { if (Math.abs(dx) + Math.abs(dy) <= 6) return; arr.movida = true; boton.classList.add('bm-arrastra'); cierra(false); }
      coloca(arr.r - dx, arr.b - dy);
    });
    var suelta = function (e) {
      if (!arr || (e && e.pointerId !== arr.id)) return;
      if (arr.movida) { arrastro = true; boton.classList.remove('bm-arrastra'); guardaSitio(sitio.r, sitio.b); }
      arr = null;
    };
    boton.addEventListener('pointerup', suelta); boton.addEventListener('pointercancel', suelta);
    boton.addEventListener('click', function (e) {
      if (arrastro) { arrastro = false; e.preventDefault(); return; }      /* era el final de un arrastre, no un toque */
      if (S.abierto) cierra(false); else abre(e.detail === 0);             /* detail 0 = con el teclado: el foco entra en el menú */
    });
    menu.addEventListener('click', function (e) {
      var o = e.target && e.target.closest ? e.target.closest('.bm-o') : null; if (!o) return;
      var a = o.getAttribute('data-a'); cierra(false);
      if (a === 'ocultar') { lsSet(K_OCULTO, '1'); aplicaOculto(); try { volver.focus(); } catch (x) { /* sin foco */ } }
    });
    menu.addEventListener('keydown', function (e) {
      var os = opciones(), i = os.indexOf(D.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cierra(true); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); if (os.length) os[(i + 1) % os.length].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (os.length) os[(i - 1 + os.length) % os.length].focus(); }
      else if (e.key === 'Home') { e.preventDefault(); if (os.length) os[0].focus(); }
      else if (e.key === 'End') { e.preventDefault(); if (os.length) os[os.length - 1].focus(); }
      else if (e.key === 'Tab') cierra(false);
    });
    boton.addEventListener('keydown', function (e) { if (e.key === 'Escape' && S.abierto) { e.preventDefault(); cierra(true); } });
    D.addEventListener('pointerdown', function (e) { if (S.abierto && !menu.contains(e.target) && !boton.contains(e.target)) cierra(false); }, true);
    volver.addEventListener('click', function () { lsDel(K_OCULTO); aplicaOculto(); try { boton.focus(); } catch (x) { /* sin foco */ } });

    /* lo que cambia FUERA de esta pestaña (el panel cambia los colores, el Pixel Lab el dibujo, otra pestaña la oculta) se ve aquí al momento */
    W.addEventListener('storage', function (e) {
      if (e.key === K_OCULTO) aplicaOculto();
      else if (e.key === K_DIBUJO || e.key === K_VIEJO || e.key === K_PALETA || e.key === K_ACUERDO || e.key === K_SERVIDOR) { if (e.key === K_SERVIDOR) S.srv = null; pinta(); }
    });
    /* el Pixel Lab deja su copia en ESTA misma pestaña (ahí el suceso de arriba no llega): tras un gesto suyo se mira si cambió */
    if (/\/pixel-lab\.html$/.test(location.pathname)) D.addEventListener('pointerup', function () { var c = lsGet(K_DIBUJO) || ''; var h = c.length + ':' + c.slice(0, 48); if (h !== S.copiaVista) { S.copiaVista = h; pinta(); } }, true);
    W.addEventListener('resize', function () { cierra(false); coloca(sitio.r, sitio.b); pinta(); });               /* también si cambia la densidad de la pantalla */
    try { var mq = W.matchMedia('(prefers-reduced-motion: reduce)'); if (mq && mq.addEventListener) mq.addEventListener('change', pinta); } catch (e) { /* sin esa consulta */ }

    aplicaOculto();
    consulta();
  }
  function monta() {
    if (S.montada || S.montando) return; S.montando = true;
    /* desde YA, antes de traer las piezas: si en esta página está también la extensión, su mascota no llega a asomar (y si al final
       esta no se puede poner, se le devuelve el sitio) */
    var raiz = D.documentElement, fuera = function () { S.montando = false; try { raiz.classList.remove('byt-masc-casa'); } catch (e) { /* sin clases */ } };
    try { estilos(); raiz.classList.add('byt-masc-casa'); } catch (e) { /* sigue */ }
    piezas().then(function (ok) {
      if (!ok || !D.body) { fuera(); return; }
      try { construye(); } catch (e) { if (!S.montada) fuera(); try { console.warn('[bytgon-mascota] no se pudo poner la mascota', e); } catch (x) { /* sin consola */ } }
    });
  }

  W.BytgonMascotaPagina = { build: BUILD, FRASES: FRASES, repinta: function () { S.srv = null; pinta(); }, abrir: function () { abre(true); }, cerrar: function () { cierra(false); },
    estado: function () { return { montada: S.montada, oculta: S.oculta, abierto: S.abierto, pintado: S.pintado, sitio: { r: sitio.r, b: sitio.b } }; } };

  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', esperarSesion); else esperarSesion();
})();
