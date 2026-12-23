/* assets/panel/lateral.js — v278 «SIDEBAR 3»: el subsidebar a la derecha, el menú en iconos y la barra de buscar
 * =====================================================================================================================
 * Hasta la v277 cada apartado del sidebar del chat se abría DEBAJO de su título: con dos o tres abiertos el sidebar era una
 * columna larguísima y todo se perdía. Desde aquí:
 *
 *   · el sidebar es un MENÚ (una fila por apartado: icono y nombre). Al pulsar una fila, su contenido se abre A LA DERECHA, en un
 *     SUBSIDEBAR pegado, a todo lo alto. Uno cada vez. Pulsar otra fila lo cambia; pulsar la misma (o la ✕) lo cierra.
 *   · los dos se ajustan de ancho arrastrando su borde (doble clic: su ancho de fábrica).
 *   · el menú se puede PLEGAR A ICONOS (el botón de la cabecera, o arrastrando su borde hacia la izquierda): quedan los iconos y el
 *     avatar pequeño; un clic en un icono abre su subsidebar. Desde ahí se puede ocultar del todo, como siempre.
 *   · arriba, una BARRA DE BUSCAR que contesta al escribir: herramientas, labs y estudios (el registro único), los apartados del
 *     propio menú y tus conversaciones por su título. Intro abre el primer resultado.
 *   · «Conversaciones» enseña en el menú solo las ÚLTIMAS; al abrirla, TODAS en el subsidebar (la lista de assets/panel/conversaciones.js).
 *   · «Accesos» sigue abierto en el menú; su título o «Todo» abren en el subsidebar todo Bytgon, con buscador.
 *   · en el teléfono y la tableta (el sidebar es un cajón) el subsidebar ocupa el cajón entero y lleva «‹ Menú» para volver.
 *
 * Cómo está hecho (no romper): NADA sale de .cs-body ni cambia de id (más de 25 módulos cuelgan de ellos). El cuerpo del apartado
 * abierto (.cs-section-body) se COLOCA a la derecha con CSS (position:absolute respecto a aside.chat-side); este guion solo pone
 * clases y tres variables (--csx-m: ancho del menú · --csx-s: ancho del subsidebar · --cs-w: la suma, que es la columna de la
 * rejilla del chat). Como bytgon-sidebar.js se observa a sí mismo, aquí se escribe SOLO lo que cambia (cls / attr / setVar).
 * Lo recuerda este navegador (bytgon_sidebar_lat_v1); el ancho del menú es el de siempre (bytgon_chat_sidebar_w).
 * v279 — pasar el ratón por una fila (o un icono) hace ASOMAR su apartado sobre el chat, sin moverlo; un clic en la fila, tocar
 *   dentro o la chincheta lo dejan FIJADO (entonces sí aparta el chat). El menú en iconos se ensancha poco a poco (56–152 px: los
 *   iconos crecen y, desde 104, llevan su nombre debajo) y pasados 160 px vuelve a ser el menú con texto. Subsidebar: 288 de fábrica,
 *   mínimo 200. El rótulo «Configuración» también funciona en iconos (antes se enseñaban todos y no hacía nada).
 * API: BytgonLateral.abrir(id) · .cerrar() · .pulsar(sección) · .riel(sí|no) · .scan() · .estado() · .buscar(texto) · .quiere(id) · .asomar(id) · .fijar(id)
 * ===================================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonLateral) return;
  var BUILD = '279.0', LS = 'bytgon_sidebar_lat_v1', LS_W = 'bytgon_chat_sidebar_w';
  /* v279 · el menú en iconos se ensancha (56–152 px: los iconos crecen y, desde 104, llevan su nombre debajo) hasta que, pasados
     160 px, pasa a ser el menú con texto: sin saltos. El subsidebar nace más estrecho (288) y baja hasta 200. */
  var MIN_M = 176, MAX_M = 560, DEF_M = 280, RAIL = 64, RAIL_MIN = 56, RAIL_MAX = 152, RAIL_T = 104, A_MENU = 160, MIN_S = 200, MAX_S = 760, DEF_S = 288, MIN_CHAT = 420, MIN_S_DURO = 190;
  var T_ABRE = 180, T_CAMBIA = 110, T_APUNTA = 380, T_CIERRA = 340, T_SALE = 130;   /* asomar al pasar el ratón: cuánto hay que quedarse encima (más si el ratón va hacia el panel abierto), cuánto tarda en irse y cuánto dura el desvanecido */
  var SOLO_CLIC = { adkTermSec: 1 };                           /* no asoma al pasar por encima: montarla abre una sesión de terminal */
  var INLINE = { csPinsSection: 'csAllSection' };            /* el apartado que sigue abierto en el menú → lo que abre en el subsidebar */
  var st = { rail: false, sub: '', sw: DEF_S, rw: RAIL, v: 2 }; try { var j0 = JSON.parse(localStorage.getItem(LS) || 'null'); if (j0 && typeof j0 === 'object') { st.rail = !!j0.rail; st.sub = typeof j0.sub === 'string' ? j0.sub.slice(0, 60) : ''; var w0 = Number(j0.sw); if (w0 >= MIN_S_DURO && w0 <= MAX_S) st.sw = Math.round(w0); if (j0.v !== 2 && st.sw === 360) st.sw = DEF_S; /* 360 era el ancho de fábrica de la v278 */ var r0 = Number(j0.rw); if (r0 >= RAIL_MIN && r0 <= RAIL_MAX) st.rw = Math.round(r0); } } catch (e) {}
  var peek = '', peekT = 0, cierraT = 0, sinPeek = '', animT = 0, saltoT = 0, saleT = 0, lanzaT = 0, lanzo = 0, mx0 = 0, mt0 = 0, mx1 = 0, mt1 = 0;   /* lo que asoma al pasar el ratón (no se guarda) */
  var Q = { q: '', sel: 0 };
  function save() { try { localStorage.setItem(LS, JSON.stringify(st)); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ic(n) { try { return W.BytgonEmoji && BytgonEmoji.svg ? BytgonEmoji.svg(n) : ''; } catch (e) { return ''; } }
  function html(h) { return W.BytgonEmoji && BytgonEmoji.html ? BytgonEmoji.html(h) : h; }
  function cls(el, n, on) { on = !!on; if (el && el.classList.contains(n) !== on) el.classList.toggle(n, on); }
  /* la capa de idiomas traduce textos y atributos ya pintados: se compara SIEMPRE con el original en español (si no, cada repaso
     volvería a escribir el español, la capa lo traduciría otra vez… y así sin parar) */
  function attr(el, n, v) { if (!el) return; var cur = W.BytgonI18n && BytgonI18n.origAttr ? BytgonI18n.origAttr(el, n) : el.getAttribute(n); if (cur !== v) el.setAttribute(n, v); }
  function texto(el, v) { if (!el) return; var cur = W.BytgonI18n && BytgonI18n.orig ? BytgonI18n.orig(el) : el.textContent; if (cur !== v) el.textContent = v; }
  function setVar(el, n, v) { if (el && el.style.getPropertyValue(n) !== v) el.style.setProperty(n, v); }
  function shell() { return D.getElementById('chatShell'); }
  function aside() { return D.querySelector('aside.chat-side'); }
  function body() { return D.querySelector('aside.chat-side .cs-body'); }
  function ancho() { try { return !W.matchMedia('(max-width:1180px)').matches; } catch (e) { return true; } }   /* escritorio: el sidebar no es un cajón */
  function menuW() { var n = parseInt(localStorage.getItem(LS_W) || '', 10); return Math.min(MAX_M, Math.max(MIN_M, isNaN(n) ? DEF_M : n)); }
  function setMenuW(w) { try { localStorage.setItem(LS_W, String(Math.round(w))); } catch (e) {} }
  function seccion(id) { var s = id ? D.getElementById(id) : null; return s && s.classList.contains('cs-section') && !s.classList.contains('adk-float') ? s : null; }
  function tituloDe(sec) { var t = sec.querySelector(':scope > h4 .cs-ttl-t'); return t ? (W.BytgonI18n && BytgonI18n.orig ? BytgonI18n.orig(t) : t.textContent).trim() : ''; }

  /* ───────────────────────── piezas fijas: el marco del subsidebar, su borde y los botones del riel ───────────────────────── */
  function piezas() {
    var as = aside(); if (!as) return null;
    var sub = D.getElementById('csSub');
    if (!sub) {
      var sp = D.createElement('div'); sp.id = 'csSubSplit'; sp.className = 'csx-split'; sp.title = 'Arrastra para ajustar el ancho del menú'; as.appendChild(sp);
      sub = D.createElement('section'); sub.id = 'csSub'; sub.className = 'csx-subp'; sub.setAttribute('aria-label', 'Apartado abierto');
      sub.innerHTML = html('<header class="csx-sh"><button type="button" class="csx-ib csx-back" id="csSubBack" title="Volver al menú" aria-label="Volver al menú">' + ic('chevron-left') + '<span>Menú</span></button>' +
        '<span class="csx-st" id="csSubT"></span><span class="csx-sa" id="csSubA"></span>' +
        '<button type="button" class="csx-ib csx-oculto" id="csSubPin" title="Dejarlo abierto" aria-label="Dejarlo abierto">' + ic('pin') + '</button>' +
        '<button type="button" class="csx-ib csx-win" id="csSubWin" title="Abrir como ventana" aria-label="Abrir como ventana">' + ic('maximize-2') + '</button>' +
        '<button type="button" class="csx-ib" id="csSubX" title="Cerrar" aria-label="Cerrar">' + ic('x') + '</button></header>');
      as.appendChild(sub);
      sub.querySelector('#csSubX').addEventListener('click', function () { cerrar(true, true); });
      sub.querySelector('#csSubPin').addEventListener('click', function () { if (peek) fijar(peek); });
      sub.querySelector('#csSubWin').addEventListener('click', aVentana);
      /* asomar al pasar el ratón por una fila (o un icono) del menú; se va al salir del menú y del subsidebar */
      as.addEventListener('pointerover', alEntrar); as.addEventListener('pointerout', alSalirFila); as.addEventListener('pointermove', alMover, { passive: true });
      as.addEventListener('pointerleave', function (e) { if (!e.pointerType || e.pointerType === 'mouse') alSalir(); }); as.addEventListener('pointerenter', function () { clearTimeout(cierraT); sinSalida(); });
      sub.querySelector('#csSubBack').addEventListener('click', function () { cerrar(true); });
      sub.querySelector('#csSubA').addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-pulsa]'); if (!b) return; var o = D.querySelector(b.getAttribute('data-pulsa')); if (o) o.click(); });
    }
    var hd = as.querySelector(':scope > .cs-head');
    if (hd && !D.getElementById('csHide')) {
      var h = D.createElement('button'); h.type = 'button'; h.id = 'csHide'; h.className = 'cs-head-btn csx-hide'; h.title = 'Ocultar el menú (el chat ocupa toda la pantalla)'; h.setAttribute('aria-label', 'Ocultar el menú');
      h.innerHTML = html(ic('eye-off')); hd.appendChild(h);
      h.addEventListener('click', function (e) { e.stopPropagation(); var sh = shell(); if (!sh) return; cerrar(false); sh.classList.add('collapsed'); try { localStorage.setItem('bytgon_chat_sidebar_collapsed', '1'); } catch (_) {} aplicar(); });
    }
    return sub;
  }
  var ACCIONES = {   /* lo que la cabecera del apartado llevaba en su título pasa a la cabecera del subsidebar */
    csConversationsSection: [['#convRefreshBtn', 'refresh-cw', 'Recargar la lista'], ['#convOpenUrlBtn', 'link', 'Abrir una conversación por su dirección'], ['#convNewBtn', 'square-pen', 'Nueva conversación']],
    csAllSection: [['a.cs-pins-edit', 'pencil', 'Elegir y ordenar tus accesos en el Inicio']]
  };
  function cabecera(sec, id) {
    var t = D.getElementById('csSubT'), a = D.getElementById('csSubA'); if (!t || !a) return;
    var nombre = id === 'csAllSection' ? 'Todo Bytgon' : tituloDe(sec), sig = id + '|' + nombre;
    if (t.__sig === sig) return; t.__sig = sig;
    var icono = sec.querySelector(':scope > h4 .cs-ttl svg, :scope > h4 .cs-ttl .bgi'); t.textContent = '';
    if (icono) { var c = icono.cloneNode(true); c.removeAttribute('id'); t.appendChild(c); }
    var sp = D.createElement('span'); sp.textContent = nombre; t.appendChild(sp);
    var h = ''; (ACCIONES[id] || []).forEach(function (x) { if (D.querySelector(x[0])) h += '<button type="button" class="csx-ib" data-pulsa="' + esc(x[0]) + '" title="' + esc(x[2]) + '" aria-label="' + esc(x[2]) + '">' + ic(x[1]) + '</button>'; });
    a.innerHTML = html(h);
  }

  /* ───────────────────────── aplicar el estado: clases y variables (solo lo que cambia) ───────────────────────── */
  /* el panel de actividad (a la derecha del chat), si está a la vista: su ancho con su borde */
  function actividadW(sh) { try { if (sh.classList.contains('la-closed')) return 0; var la = sh.querySelector(':scope > .la-side'); if (!la) return 0; var r = la.getBoundingClientRect(); return r.width > 0 && getComputedStyle(la).position !== 'fixed' ? Math.round(r.width) + 6 : 0; } catch (e) { return 0; } }
  /** Lo que cabe: { rail, m, s }. El chat conserva siempre MIN_CHAT px: si el menú y el subsidebar no caben a la vez, el menú se
   *  queda en iconos mientras el subsidebar esté abierto (sin cambiar lo que el dueño eligió), y el subsidebar se estrecha. */
  function medidas(sh, wide, sub) {
    var rail = wide && st.rail, m = rail ? st.rw : menuW(), s = st.sw, auto = false;
    if (wide && sub) { var libre = W.innerWidth - actividadW(sh) - 6 - MIN_CHAT; if (!rail && m + MIN_S > libre) { rail = true; auto = true; m = RAIL; } s = Math.max(MIN_S_DURO, Math.min(s, libre - m)); }
    return { rail: rail, m: m, s: Math.round(s), auto: auto };
  }
  function subValido() { if (!st.sub) return ''; if (seccion(st.sub)) return st.sub; var s = D.getElementById(st.sub); if (s && s.classList.contains('adk-float')) { st.sub = ''; save(); } return ''; }   /* sacado a una ventana: ya no es «el abierto» */
  /** Lo que se enseña a la derecha: lo que asoma al pasar el ratón o, si no, lo fijado con un clic. */
  function mostrado() { var f = subValido(); if (peek && peek !== f && ancho() && seccion(peek)) return peek; return f; }
  function aplicar() {
    var sh = shell(), as = aside(), bd = body(); if (!sh || !as || !bd) return;
    piezas();
    var wide = ancho(), fijo = subValido(), sub = mostrado(), md = medidas(sh, wide, fijo), rail = md.rail, m = md.m;
    var flota = !!sub && !fijo;                                  /* solo asoma: FLOTA sobre el chat, sin moverlo */
    var sv = flota ? Math.max(MIN_S_DURO, Math.min(st.sw, W.innerWidth - m - 24)) : md.s;
    cls(as, 'csx', true); cls(as, 'csx-rail', rail); cls(as, 'csx-rail-t', rail && m >= RAIL_T); cls(as, 'csx-sub', !!sub); cls(as, 'csx-peek', flota); cls(sh, 'csx-con-sub', !!fijo && wide);
    setVar(as, '--csx-m', m + 'px'); setVar(as, '--csx-s', sv + 'px');
    if (rail) { setVar(as, '--csx-ic', Math.round(Math.max(19, Math.min(34, m * 0.3))) + 'px'); setVar(as, '--csx-row', Math.round(Math.max(44, Math.min(78, m * 0.66))) + 'px'); setVar(as, '--csx-av', Math.round(Math.max(40, Math.min(108, m - 20))) + 'px'); setVar(as, '--csx-btn', Math.round(Math.max(44, Math.min(60, m - 20))) + 'px'); }
    if (wide) setVar(sh, '--cs-w', (m + (fijo ? md.s : 0)) + 'px');
    var secs = bd.querySelectorAll(':scope > .cs-section');
    for (var i = 0; i < secs.length; i++) { var s = secs[i], on = !!sub && s.id === sub; cls(s, 'csx-on', on); var h4 = s.querySelector(':scope > h4'); if (h4) { var act = on || (INLINE[s.id] === sub && !!sub); attr(h4, 'aria-current', act ? 'true' : 'false'); if (!h4.hasAttribute('title') && s.id !== 'csPinsSection') { var nm = tituloDe(s); if (nm) h4.setAttribute('title', nm); } } }
    if (sub) cabecera(seccion(sub), sub);
    var pin = D.getElementById('csSubPin'); if (pin) cls(pin, 'csx-oculto', !flota);
    var win = D.getElementById('csSubWin'); if (win) { var sw0 = sub ? D.getElementById(sub) : null; cls(win, 'csx-oculto', !(wide && sw0 && sw0.__adkKey && W.AdminDesk && AdminDesk.float && D.body.classList.contains('adk-on'))); }
    var tg = D.getElementById('csToggle'); if (tg) { var tt = rail ? 'Desplegar el menú' : 'Reducir el menú a iconos'; attr(tg, 'title', tt); attr(tg, 'aria-label', tt); attr(tg, 'aria-pressed', rail ? 'true' : 'false'); }
  }

  /* ───────────────────────── abrir (fijar), asomar y cerrar ───────────────────────── */
  function animar() { var sh = shell(); if (!sh) return; cls(sh, 'csx-anim', true); clearTimeout(animT); animT = setTimeout(function () { cls(sh, 'csx-anim', false); }, 280); }
  function pintaConv(id) { if (id === 'csConversationsSection') { try { if (W.BytgonConvs) BytgonConvs.pintar(); else if (typeof W.renderConversationsList === 'function') W.renderConversationsList(); } catch (e) {} } }
  /** Abre un apartado a la derecha y lo deja FIJADO (un clic, la búsqueda, un botón, el agente). */
  function abrir(id, foco, anim) {
    id = INLINE[id] || id; if (!seccion(id)) return false;
    var sh = shell(); if (sh) { if (sh.classList.contains('collapsed') && ancho()) { sh.classList.remove('collapsed'); try { localStorage.setItem('bytgon_chat_sidebar_collapsed', '0'); } catch (e) {} } if (!ancho()) cls(sh, 'mobile-open', true); }
    /* un apartado de «Configuración» con su grupo plegado no se ve en el menú: se despliega el grupo */
    try { var s0 = D.getElementById(id), bd0 = body(); if (s0 && bd0 && s0.getAttribute('data-cs-group') === 'config' && bd0.classList.contains('cs-cfg-closed') && W.BytgonSidebar && BytgonSidebar.setGroup) BytgonSidebar.setGroup(true); } catch (e) {}
    clearTimeout(peekT); sinSalida(); peek = ''; st.sub = id; save(); if (anim) animar(); repasar();
    if (foco !== false) { var b = D.getElementById('csSubX'); if (b && ancho()) { try { b.focus({ preventScroll: true }); } catch (e) {} } }
    try { W.dispatchEvent(new CustomEvent('bytgon:lateral', { detail: { sub: id } })); } catch (e) {}
    pintaConv(id);
    return true;
  }
  /** El apartado que se enseña pasa a ser una VENTANA (donde estaba el subsidebar): el botón de su cabecera. */
  function aVentana() {
    var id = mostrado(), sec = id ? D.getElementById(id) : null, sub = D.getElementById('csSub'); if (!sec || !sec.__adkKey || !W.AdminDesk || !AdminDesk.float) return;
    var r = sub ? sub.getBoundingClientRect() : { left: 80 }, k = sec.__adkKey;
    clearTimeout(peekT); sinSalida(); peek = ''; if (st.sub === id) { st.sub = ''; save(); }
    try { AdminDesk.float(k, Math.max(8, Math.round(r.left + 14)), 56); if (AdminDesk.focus) AdminDesk.focus(k); } catch (e) {}
    repasar();
  }
  /** Lo que asomaba queda fijado (clic en su fila, clic dentro, o la chincheta). */
  function fijar(id) { if (!id || !seccion(id)) return; clearTimeout(peekT); sinSalida(); peek = ''; st.sub = id; save(); animar(); repasar(); try { W.dispatchEvent(new CustomEvent('bytgon:lateral', { detail: { sub: id } })); } catch (e) {} }
  function sinSalida() { clearTimeout(saleT); var as = aside(); if (as) cls(as, 'csx-out', false); }
  /** Enseña un apartado sin fijarlo (al pasar el ratón); '' lo retira (si flotaba sobre el chat, se desvanece y después se quita). */
  function asomar(id) {
    sinSalida(); if (peek === id) return;
    var as = aside();
    if (!id && as && as.classList.contains('csx-peek')) { cls(as, 'csx-out', true); saleT = setTimeout(function () { cls(as, 'csx-out', false); peek = ''; repasar(); }, T_SALE); return; }
    peek = id; repasar(); if (id) pintaConv(id);
  }
  function cerrar(foco, anim) {
    var era = st.sub || peek; clearTimeout(peekT); sinSalida(); if (!era) return; var fijado = !!st.sub; st.sub = ''; peek = ''; if (fijado) save(); if (anim && fijado) animar(); repasar();
    if (foco) { var s = D.getElementById(era); var h = s && s.querySelector(':scope > h4'); if (era === 'csAllSection') { var p = D.getElementById('csPinsSection'); h = p && p.querySelector(':scope > h4'); } if (h) { try { h.focus({ preventScroll: true }); } catch (e) {} } }
    try { W.dispatchEvent(new CustomEvent('bytgon:lateral', { detail: { sub: '' } })); } catch (e) {}
  }
  /** Pulsar la fila de un apartado (lo llama bytgon-sidebar.js en vez de plegar/desplegar): lo fija; si ya estaba fijado, lo cierra. */
  function pulsar(sec) {
    if (!sec || !sec.id) return false; var id = INLINE[sec.id] || sec.id;
    if (!seccion(id)) return false;
    clearTimeout(peekT);
    if (st.sub === id) { sinPeek = id; cerrar(false, true); }      /* no vuelve a asomar hasta que el ratón salga de esa fila */
    else abrir(id, false, true);
    return true;
  }
  function riel(on) { st.rail = on == null ? !st.rail : !!on; save(); animar(); aplicar(); if (st.rail) limpiarBusca(); }
  /* ── asomar al pasar el ratón (solo con ratón de verdad —lo dice el propio evento— y en escritorio; con el dedo no asoma nada) ── */
  function filaDe(t) { var h = t && t.closest ? t.closest('aside.chat-side.csx .cs-body > .cs-section:not(.adk-float) > h4') : null; return h ? h.parentNode : null; }
  function alEntrar(e) {
    clearTimeout(cierraT);
    if ((e.pointerType && e.pointerType !== 'mouse') || !ancho() || e.buttons || Q.q || D.body.classList.contains('cs-dragging')) return;   /* con un botón pulsado se está arrastrando (reordenar, sacar a ventana) */
    var sec = filaDe(e.target); if (!sec) return;
    var id = INLINE[sec.id] || sec.id; if (!seccion(id) || SOLO_CLIC[id] || sinPeek === id) return;
    clearTimeout(peekT); if (id === mostrado()) { sinSalida(); return; }
    /* con un apartado ya a la vista, si el ratón va HACIA él (a la derecha) y solo cruza otras filas de camino, no se cambia: haría falta pararse */
    var hacia = !!mostrado() && mt0 && (e.timeStamp - mt0) < 420 && (e.clientX - mx0) > 6;
    peekT = setTimeout(function () { if (D.body.classList.contains('cs-dragging') || D.querySelector('.cs-body.cs-reordering')) return; asomar(id); }, mostrado() ? (hacia ? T_APUNTA : T_CAMBIA) : T_ABRE);
  }
  function alMover(e) { if (e.pointerType && e.pointerType !== 'mouse') return; var t = e.timeStamp; if (t - mt1 > 50) { mx0 = mx1; mt0 = mt1; mx1 = e.clientX; mt1 = t; } }
  function alSalirFila(e) { if (e.pointerType && e.pointerType !== 'mouse') return; var sec = filaDe(e.target); if (!sec || filaDe(e.relatedTarget) === sec) return; clearTimeout(peekT); if (sinPeek === (INLINE[sec.id] || sec.id)) sinPeek = ''; }
  function alSalir() {
    clearTimeout(peekT); clearTimeout(cierraT); sinPeek = ''; if (!peek) return;
    cierraT = setTimeout(function () { var as = aside(), a = D.activeElement; if (as && as.matches(':hover')) return;
      if (a && a.closest && a.closest('.cs-section.csx-on > .cs-section-body') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;   /* está escribiendo dentro: no se le quita */
      asomar(''); }, T_CIERRA);
  }
  /** ¿Cuenta este apartado como «abierto»? Con el subsidebar: solo el que se enseña a la derecha (así se monta lo que espera a
   *  abrirse, como la Terminal). Lo pregunta bytgon-sidebar.js; la memoria de lo que estaba abierto no se toca. */
  function quiere(id) { var as = aside(); if (!as || !as.classList.contains('csx')) return null; return !!id && id === mostrado(); }
  function repasar() { try { if (W.BytgonSidebar && BytgonSidebar.scan) BytgonSidebar.scan(); else aplicar(); } catch (e) { try { aplicar(); } catch (_) {} } }

  /* ───────────────────────── arrastrar los bordes ───────────────────────── */
  function arrastre(e, cual) {
    var sh = shell(), as = aside(); if (!sh || !as || !ancho() || sh.classList.contains('collapsed')) return;
    e.preventDefault(); e.stopPropagation();
    var px = function (ev) { return ev.touches && ev.touches[0] ? ev.touches[0].clientX : ev.clientX; };
    var x0 = px(e), md0 = medidas(sh, true, subValido()), m0 = md0.m, s0 = md0.s, left = as.getBoundingClientRect().left, el = cual === 'sub' ? D.getElementById('csSplit') : D.getElementById('csSubSplit');
    if (el) el.classList.add('dragging'); D.body.classList.add('cs-dragging');
    function mover(ev) {
      var dx = px(ev) - x0;
      if (cual === 'sub') { var tope = Math.min(MAX_S, Math.max(MIN_S_DURO, W.innerWidth - actividadW(sh) - 6 - MIN_CHAT - m0)); st.sw = Math.round(Math.min(tope, Math.max(Math.min(MIN_S, tope), s0 + dx))); }
      else { var obj = m0 + dx, eraRiel = !!st.rail;               /* el ancho que pide el arrastre */
        if (obj < A_MENU) { st.rail = true; st.rw = Math.round(Math.max(RAIL_MIN, Math.min(RAIL_MAX, obj))); if (!md0.rail) setMenuW(Math.max(MIN_M, m0)); }   /* en iconos: crecen con el ancho (al desplegarlo vuelve con el ancho que tenía) */
        else { st.rail = false; setMenuW(Math.min(MAX_M, Math.max(MIN_M, obj))); }
        if (eraRiel !== !!st.rail) { var sh2 = shell(); if (sh2) { cls(sh2, 'csx-salto', true); clearTimeout(saltoT); saltoT = setTimeout(function () { cls(sh2, 'csx-salto', false); }, 220); } } }   /* cambia de forma: el ancho se desliza, no salta */
      aplicar(); if (ev.cancelable) ev.preventDefault();
    }
    function soltar() { W.removeEventListener('mousemove', mover); W.removeEventListener('mouseup', soltar); W.removeEventListener('touchmove', mover); W.removeEventListener('touchend', soltar); if (el) el.classList.remove('dragging'); D.body.classList.remove('cs-dragging'); save(); }
    W.addEventListener('mousemove', mover); W.addEventListener('mouseup', soltar); W.addEventListener('touchmove', mover, { passive: false }); W.addEventListener('touchend', soltar);
  }
  function alBajar(e) {
    var t = e.target; if (!t || !t.closest) return;
    if (t.closest('#csSubSplit')) return arrastre(e, 'menu');
    if (t.closest('#csSplit')) { if (!aside() || !aside().classList.contains('csx')) return; return arrastre(e, subValido() ? 'sub' : 'menu'); }   /* el borde de siempre: con subsidebar abierto ajusta el subsidebar */
  }
  function alDoble(e) {
    var t = e.target; if (!t || !t.closest || !ancho()) return;
    if (t.closest('#csSubSplit') || (t.closest('#csSplit') && !subValido())) { e.preventDefault(); e.stopPropagation(); if (st.rail) st.rw = RAIL; else setMenuW(DEF_M); save(); aplicar(); }
    else if (t.closest('#csSplit')) { e.preventDefault(); e.stopPropagation(); st.sw = DEF_S; save(); aplicar(); }
  }

  /* ───────────────────────── la barra de buscar ───────────────────────── */
  function barra(bd) {
    var acts = D.getElementById('csActs'); if (!acts) return;
    if (!D.getElementById('csxQ')) {
      var lb = D.createElement('label'); lb.className = 'csx-find'; lb.id = 'csxFind';
      lb.innerHTML = html('<span class="csx-find-ic" aria-hidden="true">' + ic('search') + '</span><input type="search" id="csxQ" placeholder="Buscar en Bytgon" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Buscar en Bytgon: herramientas, apartados y conversaciones" aria-controls="csxRes">');
      acts.insertBefore(lb, acts.firstChild);
      var rb = D.createElement('button'); rb.type = 'button'; rb.className = 'cs-act cs-act-ic csx-solo-riel'; rb.id = 'csxLupa'; rb.title = 'Buscar en Bytgon'; rb.setAttribute('aria-label', 'Buscar en Bytgon'); rb.innerHTML = html(ic('search'));
      acts.insertBefore(rb, acts.firstChild);
      rb.addEventListener('click', function () { riel(false); setTimeout(function () { var i = D.getElementById('csxQ'); if (i) i.focus(); }, 60); });
      var inp = lb.querySelector('#csxQ');
      inp.addEventListener('input', function () { Q.q = inp.value; Q.sel = 0; resultados(); });
      inp.addEventListener('keydown', teclas);
    }
    if (!D.getElementById('csxRes')) { var r = D.createElement('div'); r.id = 'csxRes'; r.className = 'csx-res'; r.setAttribute('role', 'listbox'); r.setAttribute('aria-label', 'Resultados'); r.setAttribute('data-cs-fixed', ''); r.setAttribute('data-cx-lista', ''); r.hidden = true; acts.insertAdjacentElement('afterend', r); r.addEventListener('click', alElegir); }
  }
  function limpiarBusca() { var i = D.getElementById('csxQ'); if (i && i.value) i.value = ''; if (Q.q) { Q.q = ''; resultados(); } }
  /** Lo que coincide con el texto: [{ tipo: 'app'|'conv', … }] — herramientas y apartados primero, después conversaciones. */
  function buscar(q) {
    q = String(q || '').trim(); var out = []; if (!q) return out;
    var B = W.BytgonApps, ex = W.__bytgonAppsExist || null, G = {};
    if (B) { B.groups.forEach(function (g) { G[g.id] = g.t; }); B.search(q, { exist: ex }).slice(0, 9).forEach(function (a) { out.push({ tipo: 'app', a: a, g: G[a.g] || '' }); }); }
    try { if (W.BytgonConvs && BytgonConvs.buscar) BytgonConvs.buscar(q, 7).forEach(function (f) { out.push({ tipo: 'conv', f: f }); }); } catch (e) {}
    return out;
  }
  function resultados() {
    var r = D.getElementById('csxRes'), bd = body(); if (!r || !bd) return;
    var q = Q.q.trim(); cls(bd, 'csx-buscando', !!q); if (!q) { if (!r.hidden) r.hidden = true; if (r.innerHTML) r.innerHTML = ''; return; }
    var res = buscar(q), h = '', hayConv = false, hayApp = false;
    res.forEach(function (x, i) {
      if (x.tipo === 'app') { if (!hayApp) { hayApp = true; h += '<div class="csx-rh">Herramientas y apartados</div>'; }
        var a = x.a; h += '<div class="csx-r' + (i === Q.sel ? ' sel' : '') + '" role="option" tabindex="-1" data-i="' + i + '" data-app="' + esc(a.id) + '"><span class="csx-ric" aria-hidden="true">' + ic(a.i || 'link') + '</span><span class="csx-rtx"><span class="csx-rt">' + esc(a.t) + '</span>' + (a.d ? '<span class="csx-rd">' + esc(a.d) + '</span>' : '') + '</span><span class="csx-rg">' + esc(x.g) + '</span></div>'; }
      else { if (!hayConv) { hayConv = true; h += '<div class="csx-rh">Conversaciones</div>'; }
        var f = x.f; h += '<div class="csx-r' + (i === Q.sel ? ' sel' : '') + '" role="option" tabindex="-1" data-i="' + i + '" data-conv="' + esc(f.ref) + '"><span class="csx-ric" aria-hidden="true">' + ic('message-square') + '</span><span class="csx-rtx"><span class="csx-rt" translate="no">' + esc(f.ti || 'Conversación') + '</span></span></div>'; }
    });
    if (!res.length) h = '<div class="csx-vacio">Nada coincide con «' + esc(q) + '»</div>';
    r.innerHTML = html(h); if (r.hidden) r.hidden = false; r.__n = res.length;
  }
  function elegir(el) {
    if (!el) return; var app = el.getAttribute('data-app'), conv = el.getAttribute('data-conv');
    if (conv) { limpiarBusca(); try { if (W.BytgonConvs) BytgonConvs.abrir(conv); } catch (e) {} return; }
    var B = W.BytgonApps, a = B && B.byId(app); if (!a) return; limpiarBusca();
    if (a.href) {   /* como los accesos del menú: en otra pestaña (el Inicio, en esta); una ventana compañera, en la suya */
      if (a.id === 'inicio') { location.href = a.href; return; }
      if (a.win) { try { var w = W.open(a.href, a.win, 'width=480,height=800,menubar=no,toolbar=no,location=no,status=no'); if (w) { try { w.focus(); } catch (_) {} return; } } catch (e) {} }
      var en = D.createElement('a'); en.href = a.href; en.target = '_blank'; en.rel = 'noopener'; en.style.display = 'none'; D.body.appendChild(en); en.click(); en.remove(); return; }
    try { if (W.BytgonSidebar && BytgonSidebar.run) BytgonSidebar.run(a.id); } catch (e) {}
  }
  function alElegir(e) { var el = e.target.closest && e.target.closest('.csx-r'); if (el) { e.preventDefault(); e.stopPropagation(); elegir(el); } }
  function teclas(e) {
    var r = D.getElementById('csxRes'), n = r ? (r.__n || 0) : 0;
    if (e.key === 'Escape') { if (Q.q) { e.preventDefault(); e.stopPropagation(); limpiarBusca(); } return; }
    if (!n) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); Q.sel = (Q.sel + 1) % n; resultados(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); Q.sel = (Q.sel - 1 + n) % n; resultados(); }
    else if (e.key === 'Enter') { e.preventDefault(); elegir(r.querySelector('.csx-r[data-i="' + Q.sel + '"]')); }
    var s = r.querySelector('.csx-r.sel'); if (s && s.scrollIntoView) { try { s.scrollIntoView({ block: 'nearest' }); } catch (_) {} }
  }

  /* ───────────────────────── «Conversaciones»: en el menú, solo las últimas ───────────────────────── */
  function recientes() {
    var sec = D.getElementById('csConversationsSection'); if (!sec) return;
    var caja = D.getElementById('csxRec');
    if (!caja) {
      var h4 = sec.querySelector(':scope > h4'); if (!h4) return;
      caja = D.createElement('div'); caja.id = 'csxRec'; caja.className = 'csx-rec'; caja.setAttribute('data-cs-keep', '');
      caja.innerHTML = '<div class="csx-rec-l" id="csxRecL" data-cx-lista></div><button type="button" class="csx-rec-m" id="csxRecM">Ver todas</button>';
      h4.insertAdjacentElement('afterend', caja);
      caja.querySelector('#csxRecM').addEventListener('click', function (e) { e.stopPropagation(); abrir('csConversationsSection'); });
    }
    var n = 0; try { if (W.BytgonConvs && BytgonConvs.pintarEn && BytgonConvs.estado().grupos != null) n = BytgonConvs.pintarEn(D.getElementById('csxRecL'), { max: 6, mini: true }); } catch (e) { n = 0; }
    cls(caja, 'csx-sin', !n);
    var b = D.getElementById('csxRecM'), tot = 0; try { tot = W.BytgonConvs ? (BytgonConvs.total ? BytgonConvs.total() : (BytgonConvs.estado().grupos || 0)) : 0; } catch (e) {}
    texto(b, tot > n ? 'Ver las ' + tot + ' conversaciones' : 'Ver todas');
  }

  /* ───────────────────────── repaso (lo llama bytgon-sidebar.js al final de cada barrido) ───────────────────────── */
  function scan() { var bd = body(); if (!bd) return; try { barra(bd); } catch (e) {} try { recientes(); } catch (e) {} try { aplicar(); } catch (e) {} }

  /* ───────────────────────── enganches ───────────────────────── */
  D.addEventListener('mousedown', alBajar, true); D.addEventListener('touchstart', alBajar, { capture: true, passive: false }); D.addEventListener('dblclick', alDoble, true);
  D.addEventListener('click', function (e) {
    var t = e.target; if (!t || !t.closest) return;
    if (t.closest('#csToggle') && ancho() && aside() && aside().classList.contains('csx')) { e.preventDefault(); e.stopPropagation(); riel(); return; }   /* el botón de plegar: a iconos (ocultar del todo, con el ojo) */
    if (t.closest('#csReopen')) { setTimeout(aplicar, 0); return; }
    if (t.closest('.cs-pin-all') && seccion('csAllSection')) { e.preventDefault(); e.stopPropagation(); if (st.sub === 'csAllSection') cerrar(false, true); else { abrir('csAllSection', true, true); setTimeout(function () { var f = D.getElementById('csAllFind'); if (f && ancho()) { try { f.focus({ preventScroll: true }); } catch (_) {} } }, 60); } return; }
    if (t.closest('a.cs-pins-edit') && t.closest('#csSubA')) return;
  }, true);
  /* tocar dentro de lo que asoma = quedarse con ello (queda fijado)… salvo en lo que es «elegir y marcharse»: una conversación de la
     lista o una herramienta de «Todo Bytgon»: eso se abre y lo que asomaba se retira, como un menú */
  var LANZA = '.cx-row, .cs-all-row';
  function esLanzar(t) { return !!(t.closest(LANZA) && !t.closest('.cx-x, .cx-me, button:not(.cx-row):not(.cs-all-row)')); }
  D.addEventListener('pointerdown', function (e) { lanzo = 0; if (!peek) return; var t = e.target; if (!t || !t.closest || t.closest('#csSubX') || t.closest('#csSubPin') || t.closest('#csSubWin')) return; if (!(t.closest('#csSub') || t.closest('aside.chat-side .cs-section.csx-on > .cs-section-body'))) return; if (esLanzar(t)) { lanzo = Date.now(); return; } if (!st.sub || st.sub !== peek) fijar(peek); }, true);
  /* (se decide al BAJAR el botón: la lista se repinta al abrir la conversación y, cuando llega el clic, la fila pulsada ya no está en el documento) */
  D.addEventListener('click', function () { if (!lanzo) return; var hace = Date.now() - lanzo; lanzo = 0; if (hace > 1500 || !peek) return; clearTimeout(lanzaT); lanzaT = setTimeout(function () { if (peek) asomar(''); }, 160); }, true);
  D.addEventListener('keydown', function (e) { if (e.key !== 'Escape' || !(st.sub || peek) || e.defaultPrevented) return; var t = e.target; var en = t === D.body || (t && t.closest && (t.closest('#csSub') || t.closest('.cs-section.csx-on') || t.closest('aside.chat-side .cs-sec > h4'))); if (!en) return; if (t.matches && t.matches('input,textarea,select') && t.value) return; if (D.querySelector('.sk-dialog, dialog[open], .adk-modal')) return; cerrar(true, true); });
  W.addEventListener('resize', function () { try { aplicar(); } catch (e) {} });
  /* v279 · el icono del dragón dibujado pasó a ser el logotipo, pero el navegador guarda la hoja de iconos una semana: si la que tiene
     guardada es la de antes, se renueva (UNA vez por navegador; «force-cache» lee la copia guardada sin ir a la red y, si no hay
     copia, no da error) y al recargar ya se ve el logotipo */
  setTimeout(function () { try {
    if (!W.fetch || localStorage.getItem('bytgon_iconos_v') === '279') return;
    var u = (W.BytgonEmoji && BytgonEmoji.sprite) || '/assets/bytgon-icons.svg?v=200', hecho = function () { try { localStorage.setItem('bytgon_iconos_v', '279'); } catch (e) {} };
    fetch(u, { cache: 'force-cache', mode: 'same-origin' }).then(function (r) { return r && r.ok ? r.text() : ''; }).then(function (tx) {
      if (tx && tx.indexOf('M4 20c0-6 2-9 6-10') >= 0) return fetch(u, { cache: 'reload', mode: 'same-origin' }).then(function (r2) { if (r2 && r2.ok) hecho(); });
      if (tx) hecho();
    }).catch(function () {});
  } catch (e) {} }, 5000);
  W.addEventListener('bytgon:convs', function () { try { recientes(); } catch (e) {} });

  W.BytgonLateral = { build: BUILD, abrir: function (id) { return abrir(id); }, cerrar: function () { cerrar(false); }, pulsar: pulsar, riel: riel, scan: scan, buscar: buscar, quiere: quiere,
    asomar: function (id) { asomar(id ? (INLINE[id] || id) : ''); }, fijar: fijar,
    estado: function () { var sh = shell(), md = sh ? medidas(sh, ancho(), subValido()) : { rail: !!st.rail, m: menuW(), s: st.sw }; return { rail: !!st.rail, sub: subValido(), asoma: peek && peek !== subValido() ? peek : '', sw: st.sw, rw: st.rw, menu: menuW(), ancho: ancho(), ve: { rail: md.rail, m: md.m, s: md.s } }; } };
  function arrancar() { scan(); try { if (W.BytgonSidebar && BytgonSidebar.scan) BytgonSidebar.scan(); } catch (e) {} }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', arrancar); else setTimeout(arrancar, 0);
})();
