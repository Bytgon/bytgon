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
 * API: BytgonLateral.abrir(id) · .cerrar() · .pulsar(sección) · .riel(sí|no) · .scan() · .estado() · .buscar(texto) · .quiere(id)
 * ===================================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonLateral) return;
  var BUILD = '278.0', LS = 'bytgon_sidebar_lat_v1', LS_W = 'bytgon_chat_sidebar_w';
  var MIN_M = 200, MAX_M = 560, DEF_M = 280, RAIL = 64, MIN_S = 260, MAX_S = 760, DEF_S = 360, A_RIEL = 132, MIN_CHAT = 420, MIN_S_DURO = 220;
  var INLINE = { csPinsSection: 'csAllSection' };            /* el apartado que sigue abierto en el menú → lo que abre en el subsidebar */
  var st = { rail: false, sub: '', sw: DEF_S }; try { var j0 = JSON.parse(localStorage.getItem(LS) || 'null'); if (j0 && typeof j0 === 'object') { st.rail = !!j0.rail; st.sub = typeof j0.sub === 'string' ? j0.sub.slice(0, 60) : ''; var w0 = Number(j0.sw); if (w0 >= MIN_S && w0 <= MAX_S) st.sw = Math.round(w0); } } catch (e) {}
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
        '<button type="button" class="csx-ib" id="csSubX" title="Cerrar" aria-label="Cerrar">' + ic('x') + '</button></header>');
      as.appendChild(sub);
      sub.querySelector('#csSubX').addEventListener('click', function () { cerrar(true); });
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
    var rail = wide && st.rail, m = rail ? RAIL : menuW(), s = st.sw, auto = false;
    if (wide && sub) { var libre = W.innerWidth - actividadW(sh) - 6 - MIN_CHAT; if (!rail && m + MIN_S > libre) { rail = true; auto = true; m = RAIL; } s = Math.max(MIN_S_DURO, Math.min(s, libre - m)); }
    return { rail: rail, m: m, s: Math.round(s), auto: auto };
  }
  function subValido() { if (!st.sub) return ''; if (seccion(st.sub)) return st.sub; var s = D.getElementById(st.sub); if (s && s.classList.contains('adk-float')) { st.sub = ''; save(); } return ''; }   /* sacado a una ventana: ya no es «el abierto» */
  function aplicar() {
    var sh = shell(), as = aside(), bd = body(); if (!sh || !as || !bd) return;
    piezas();
    var wide = ancho(), sub = subValido(), md = medidas(sh, wide, sub), rail = md.rail, m = md.m;
    cls(as, 'csx', true); cls(as, 'csx-rail', rail); cls(as, 'csx-sub', !!sub); cls(sh, 'csx-con-sub', !!sub && wide);
    setVar(as, '--csx-m', m + 'px'); setVar(as, '--csx-s', md.s + 'px');
    if (wide) setVar(sh, '--cs-w', (m + (sub ? md.s : 0)) + 'px');
    var secs = bd.querySelectorAll(':scope > .cs-section');
    for (var i = 0; i < secs.length; i++) { var s = secs[i], on = !!sub && s.id === sub; cls(s, 'csx-on', on); var h4 = s.querySelector(':scope > h4'); if (h4) { var act = on || (INLINE[s.id] === sub && !!sub); attr(h4, 'aria-current', act ? 'true' : 'false'); if (!h4.hasAttribute('title') && s.id !== 'csPinsSection') { var nm = tituloDe(s); if (nm) h4.setAttribute('title', nm); } } }
    if (sub) cabecera(seccion(sub), sub);
    var tg = D.getElementById('csToggle'); if (tg) { var tt = rail ? 'Desplegar el menú' : 'Reducir el menú a iconos'; attr(tg, 'title', tt); attr(tg, 'aria-label', tt); attr(tg, 'aria-pressed', rail ? 'true' : 'false'); }
  }

  /* ───────────────────────── abrir y cerrar ───────────────────────── */
  function abrir(id, foco) {
    id = INLINE[id] || id; if (!seccion(id)) return false;
    var sh = shell(); if (sh) { if (sh.classList.contains('collapsed') && ancho()) { sh.classList.remove('collapsed'); try { localStorage.setItem('bytgon_chat_sidebar_collapsed', '0'); } catch (e) {} } if (!ancho()) cls(sh, 'mobile-open', true); }
    /* un apartado de «Configuración» con su grupo plegado no se ve (ni su fila ni su contenido): se despliega el grupo */
    try { var s0 = D.getElementById(id), bd0 = body(); if (s0 && bd0 && s0.getAttribute('data-cs-group') === 'config' && bd0.classList.contains('cs-cfg-closed') && !(ancho() && st.rail) && W.BytgonSidebar && BytgonSidebar.setGroup) BytgonSidebar.setGroup(true); } catch (e) {}
    st.sub = id; save(); repasar();
    if (foco !== false) { var b = D.getElementById('csSubX'); if (b && ancho()) { try { b.focus({ preventScroll: true }); } catch (e) {} } }
    try { W.dispatchEvent(new CustomEvent('bytgon:lateral', { detail: { sub: id } })); } catch (e) {}
    if (id === 'csConversationsSection') { try { if (W.BytgonConvs) BytgonConvs.pintar(); else if (typeof W.renderConversationsList === 'function') W.renderConversationsList(); } catch (e) {} }
    return true;
  }
  function cerrar(foco) {
    var era = st.sub; if (!era) return; st.sub = ''; save(); repasar();
    if (foco) { var s = D.getElementById(era); var h = s && s.querySelector(':scope > h4'); if (era === 'csAllSection') { var p = D.getElementById('csPinsSection'); h = p && p.querySelector(':scope > h4'); } if (h) { try { h.focus({ preventScroll: true }); } catch (e) {} } }
    try { W.dispatchEvent(new CustomEvent('bytgon:lateral', { detail: { sub: '' } })); } catch (e) {}
  }
  /** Pulsar la fila de un apartado (lo llama bytgon-sidebar.js en vez de plegar/desplegar). */
  function pulsar(sec) {
    if (!sec || !sec.id) return false; var id = INLINE[sec.id] || sec.id;
    if (!seccion(id)) return false;
    if (st.sub === id) cerrar(false); else abrir(id, false);
    return true;
  }
  function riel(on) { st.rail = on == null ? !st.rail : !!on; save(); aplicar(); if (st.rail) limpiarBusca(); }
  /** ¿Cuenta este apartado como «abierto»? Con el subsidebar: solo el que se enseña a la derecha (así se monta lo que espera a
   *  abrirse, como la Terminal). Lo pregunta bytgon-sidebar.js; la memoria de lo que estaba abierto no se toca. */
  function quiere(id) { var as = aside(); if (!as || !as.classList.contains('csx')) return null; return !!id && id === subValido(); }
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
      else if (px(ev) - left < A_RIEL) { st.rail = true; if (!md0.rail) setMenuW(m0); }   /* arrastrado hasta la izquierda: a iconos (y al desplegarlo vuelve con el ancho que tenía) */
      else { st.rail = false; setMenuW(Math.min(MAX_M, Math.max(MIN_M, (md0.rail ? px(ev) - left : m0 + dx)))); }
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
    if (t.closest('#csSubSplit') || (t.closest('#csSplit') && !subValido())) { e.preventDefault(); e.stopPropagation(); st.rail = false; setMenuW(DEF_M); save(); aplicar(); }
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
    if (t.closest('.cs-pin-all') && seccion('csAllSection')) { e.preventDefault(); e.stopPropagation(); if (st.sub === 'csAllSection') cerrar(false); else { abrir('csAllSection'); setTimeout(function () { var f = D.getElementById('csAllFind'); if (f && ancho()) { try { f.focus({ preventScroll: true }); } catch (_) {} } }, 60); } return; }
    if (t.closest('a.cs-pins-edit') && t.closest('#csSubA')) return;
  }, true);
  D.addEventListener('keydown', function (e) { if (e.key !== 'Escape' || !st.sub || e.defaultPrevented) return; var t = e.target; var en = t === D.body || (t && t.closest && (t.closest('#csSub') || t.closest('.cs-section.csx-on') || t.closest('aside.chat-side .cs-sec > h4'))); if (!en) return; if (t.matches && t.matches('input,textarea,select') && t.value) return; if (D.querySelector('.sk-dialog, dialog[open], .adk-modal')) return; cerrar(true); });
  W.addEventListener('resize', function () { try { aplicar(); } catch (e) {} });
  W.addEventListener('bytgon:convs', function () { try { recientes(); } catch (e) {} });

  W.BytgonLateral = { build: BUILD, abrir: function (id) { return abrir(id); }, cerrar: function () { cerrar(false); }, pulsar: pulsar, riel: riel, scan: scan, buscar: buscar, quiere: quiere,
    estado: function () { var sh = shell(), md = sh ? medidas(sh, ancho(), subValido()) : { rail: !!st.rail, m: menuW(), s: st.sw }; return { rail: !!st.rail, sub: subValido(), sw: st.sw, menu: menuW(), ancho: ancho(), ve: { rail: md.rail, m: md.m, s: md.s } }; } };
  function arrancar() { scan(); try { if (W.BytgonSidebar && BytgonSidebar.scan) BytgonSidebar.scan(); } catch (e) {} }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', arrancar); else setTimeout(arrancar, 0);
})();
