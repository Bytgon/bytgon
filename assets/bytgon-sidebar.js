/* assets/bytgon-sidebar.js — v183 «SIDEBAR DEL CHAT NIVEL DIOS» · una sola lógica para TODAS las secciones del panel lateral
 * ============================================================================================================
 * Qué hace:
 *   · Cada bloque del sidebar (.cs-section de la plantilla, los que inyectan los módulos —Génesis, Conectores MCP,
 *     Redes sociales, Terminal del escritorio— y el <details> de la Terminal v72) se pliega y despliega con el mismo
 *     gesto: clic o Enter/Espacio en su cabecera (los botones de la cabecera siguen siendo botones: no pliegan).
 *     El gesto se captura en la propia sección (fase de captura) → sobrevive a que un módulo repinte su cabecera y
 *     anula los manejadores antiguos que la plegaban por su cuenta.
 *   · TODO nace PLEGADO. Solo queda desplegado lo que el usuario deja desplegado: se guarda por sección en
 *     localStorage («bytgon_sidebar_open_v3», clave = id estable de la sección; SOLO los gestos del usuario la cambian y manda
 *     sobre cualquier módulo que abra su sección por su cuenta) y se respeta a la vuelta, también para las secciones que
 *     aparecen tarde (vigilancia del DOM). El dragón (imagen, nombre y versión) es lo único siempre visible.
 *   · v183 · GESTOS: arrastrar una cabecera ARRIBA/ABAJO reordena las secciones (el orden se guarda en
 *     «bytgon_sidebar_order_v1» y se respeta a la vuelta); arrastrarla HACIA UN LADO o hacer DOBLE CLIC la saca como
 *     ventana del escritorio (admin-desk.js); doble clic en la cabecera de una ventana la devuelve a su sitio.
 *   · v183 · «Todo Bytgon»: sección con TODAS las herramientas, labs, estudios, funciones del chat, apps, juego, web,
 *     documentación y servicios de Bytgon, agrupadas y con buscador; cada fila abre su página o activa su función.
 *   · Cabeceras normalizadas: título en <span class="cs-ttl">[icono] <span class="cs-ttl-t">Texto</span></span> (una línea,
 *     elipsis si no cabe), pastillas informativas fuera, minis del escritorio (ventana · minimizar) como iconos de línea
 *     que solo asoman al pasar el ratón y que NUNCA chocan con el chevrón.
 *   · Terminal única: si el escritorio ha creado su apartado #adkTermSec, el <details> v72 (#btChatMount) se oculta (.cs-dup).
 *   · «Tu dragón»: sección propia, plegada, con los accesos a Dragon Lab y Pixel Lab y el panel de colores pixel-dragon.
 * API: window.BytgonSidebar.init(raíz) · .scan() · .run(id del registro) · .refreshAll() · .collapseAll() · .openAll() · .state() · .set(id, abierto) · .order() · .resetOrder()
 *      v234: .ui() → { cfg, av } · .setGroup(abierto) · .setAvatar('full'|'mid'|'min'|'top'|'bottom'|{size,pos}) · .pull() (trae las preferencias del servidor)
 *
 * v234 «PANEL 2» — navegación primero, configuración después:
 *   [marca → Inicio] · [＋ Nueva conversación][Buscar] · CONVERSACIONES y ACCESOS (abiertas de fábrica) · TODO BYTGON ·
 *   CONFIGURACIÓN (un grupo plegable con todo lo demás) · el avatar (v238: arriba y a todo el ancho de fábrica; tamaño y sitio a elegir).
 *   · Todo sigue siendo hijo de .cs-body y conserva su id: el orden es CSS `order` (navegación 10…, rótulo 100, configuración 110…).
 *   · Memoria: «bytgon_sidebar_open_v3» (un cierre explícito de una sección abierta de fábrica se guarda como false),
 *     «bytgon_sidebar_order_v2» y «bytgon_sidebar_ui_v1» ({ cfg, av, at }); con sesión, también en el servidor
 *     (/api/panel?action=side · prefs { side }), con un perfil por tipo de pantalla («wide»: escritorio · «narrow»: cajón del
 *     teléfono y la tableta): lo que abres en el teléfono no cambia el del ordenador. Manda lo último que se cambió.
 *   · Los accesos son los del escritorio del Inicio (/home.html), en rejilla; se eligen y se ordenan allí.
 * v278 «SIDEBAR 3» — con assets/panel/lateral.js cargado, pulsar la cabecera de un apartado ya no lo abre DEBAJO: lo abre a la derecha, en el
 *   subsidebar (BytgonLateral.pulsar / .abrir). Aquí solo van los enganches (clic, teclado, «section:…», set, el repaso al final de cada
 *   barrido, y que «abierto» sea «el que se enseña a la derecha»: BytgonLateral.quiere); sin ese guion todo sigue como en la v238.
 * Lo carga admin.html (?v=184) y lo llama initSidebarSections() al pintar el chat; estilos en la zona v180-sidebar de admin.html. */
(function () {
  'use strict';
  if (window.BytgonSidebar) return;
  var LS = 'bytgon_sidebar_open_v3', LS_ORDER = 'bytgon_sidebar_order_v2', LS_UI = 'bytgon_sidebar_ui_v1', LS_PINS = 'bytgon_sidebar_pins_v1';
  var open = {}; try { open = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { open = {}; }
  try { localStorage.removeItem('bytgon_sidebar_open_v2'); localStorage.removeItem('bytgon_sidebar_sections_v1'); } catch (e) {}
  var order = []; try { order = JSON.parse(localStorage.getItem(LS_ORDER) || '[]'); if (!Array.isArray(order)) order = []; } catch (e) { order = []; }
  try { localStorage.removeItem('bytgon_sidebar_order_v1'); } catch (e) {}   /* v234: orden de fábrica nuevo (navegación primero): todos lo estrenan */
  var DEFAULT_ORDER = ['csConversationsSection', 'csPendingSection', 'csPinsSection', 'csAllSection', 'csProviderSection', 'csLocalLLMSection', 'bggSection', 'mcpConnectorsSection', 'csSocialSection', 'csToolKeysSection', 'csOptionsSection', 'adkTermSec', 'csDragonSection'];
  /* v234 · dos grupos: NAVEGACIÓN (lo de todos los días) y CONFIGURACIÓN (todo lo demás, plegable entero) */
  var NAV = { csConversationsSection: 1, csPendingSection: 1, csPinsSection: 1, csAllSection: 1 };
  var DEFAULT_OPEN = { csConversationsSection: 1, csPinsSection: 1 };   /* nacen abiertas; lo demás, plegado como siempre */
  var MAX_PINS = 7;   /* con «Todo», dos filas de cuatro */
  /* v238 · el avatar: tamaño (`avSize`: full = a todo el ancho del sidebar · mid = mediano · min = una fila pequeña) y sitio (`avPos`: top | bottom).
     De fábrica, ARRIBA y a todo el ancho, como siempre fue. `av` (v234) se sigue guardando solo para un servidor que aún no conozca las dos claves nuevas;
     lo que la v234 dejó guardado en `av` no se lee: aquel «pequeño» era el valor de fábrica, no una elección. */
  var AV_SIZES = { full: 1, mid: 1, min: 1 };
  var ui = { cfg: null, av: 'max', avSize: 'full', avPos: 'top', at: 0 }; try { var u0 = JSON.parse(localStorage.getItem(LS_UI) || 'null'); if (u0 && typeof u0 === 'object') { ui.cfg = u0.cfg === true || u0.cfg === false ? u0.cfg : null; if (AV_SIZES[u0.avSize]) ui.avSize = u0.avSize; if (u0.avPos === 'bottom') ui.avPos = 'bottom'; ui.av = ui.avSize === 'min' ? 'min' : 'max'; ui.at = Number(u0.at) || 0; } } catch (e) {}
  var pins; try { var p0 = JSON.parse(localStorage.getItem(LS_PINS) || 'null'); pins = p0 && (Array.isArray(p0.desk) || p0.desk === null) ? p0.desk : undefined; } catch (e) { pins = undefined; }
  var ICON_SEL = '.bfi,svg,i,.bgi,.sic';
  var CTL_SEL = 'button,a,input,select,textarea,label,.btn,[role=button]';
  function save() { try { localStorage.setItem(LS, JSON.stringify(open)); } catch (e) {} }
  function saveOrder() { try { localStorage.setItem(LS_ORDER, JSON.stringify(order)); } catch (e) {} }
  function saveUi() { try { localStorage.setItem(LS_UI, JSON.stringify(ui)); } catch (e) {} }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function wantOpen(k) { return has(open, k) ? !!open[k] : !!DEFAULT_OPEN[k]; }
  function body() { return document.querySelector('aside.chat-side .cs-body'); }
  function klass(el) { return String((el.getAttribute && el.getAttribute('class')) || ''); }   /* (antes «cls»: la v217 declaró otra «cls» más abajo, la que escribe, y esta dejó de verse) */
  function ic(name, extra) { /* icono de línea de la hoja externa (assets/bytgon-icons.svg, vía BytgonEmoji); sin convertidor vivo no pinta nada y el texto sigue legible */
    if (window.BytgonEmoji && BytgonEmoji.svg) return BytgonEmoji.svg(name, extra);
    return '';
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /* texto visible de un nodo sin contar iconos ni glifos ocultos (.bgi-g) */
  function vis(el) { var s = '', c = el.firstChild; while (c) { if (c.nodeType === 3) s += c.nodeValue; else if (c.nodeType === 1 && !c.matches(ICON_SEL + ',.bgi-g')) s += vis(c); c = c.nextSibling; } return s.trim(); }
  var WORD = /[\p{L}\p{N}]/u, LEAD_EMOJI = /^\s*((?:\p{Extended_Pictographic}|[\u{1F000}-\u{1FAFF}]|[←-⇿⌀-⏿■-◿☀-➿⬀-⯿])️?)\s*/u;
  function word(el) { return WORD.test(vis(el)); }
  function isIcon(el) { if (el.nodeType !== 1 || el.matches(CTL_SEL) || el.querySelector(CTL_SEL)) return false; return el.matches(ICON_SEL) || (!word(el) && (!!el.querySelector(ICON_SEL) || LEAD_EMOJI.test(vis(el)))); }
  function keyOf(sec) {
    if (sec.id) return sec.id; if (sec.dataset.csKey) return sec.dataset.csKey;
    var h = sec.querySelector(':scope > h4, :scope > summary'); var t = (h ? (window.BytgonI18n ? window.BytgonI18n.orig(h) : h.textContent) : '').replace(/[-]/g, '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 32) || ('s' + Math.random().toString(36).slice(2, 7));
    sec.dataset.csKey = 'cs_' + t; return sec.dataset.csKey;
  }
  function isCtl(t, h4) { if (!t || !t.closest) return false; var c = t.closest(CTL_SEL); return !!(c && c !== h4); } /* la propia cabecera lleva role=button: no cuenta como control */
  function floating(sec) { return sec.classList.contains('adk-float'); }
  /* v217 · ESCRIBIR SOLO SI CAMBIA. `classList.add/toggle` y `setAttribute` avisan a los observadores aunque dejen el mismo valor, y
     este módulo se observa a sí mismo (los cambios de clase del sidebar relanzan el barrido): cada barrido reescribía las clases de
     todas las secciones → otro barrido → … un bucle a 60 pasadas por segundo (unas 2.250 escrituras por segundo con el panel quieto,
     medido el 19-nov-2026). Ahora no se escribe lo que ya está, y el observador ignora los avisos que no cambian nada. */
  function cls(el, name, on) { on = !!on; if (el.classList.contains(name) !== on) el.classList.toggle(name, on); }
  function attr(el, name, val) { var cur = window.BytgonI18n ? window.BytgonI18n.origAttr(el, name) : el.getAttribute(name); if (cur !== val) el.setAttribute(name, val); }   /* v255 */
  function setOpen(sec, on, persist) {
    if (sec.tagName === 'DETAILS') { if (sec.open !== on) sec.open = on; }
    else { cls(sec, 'collapsed', !on); cls(sec, 'open', on); var h = sec.querySelector(':scope > h4'); if (h) attr(h, 'aria-expanded', on ? 'true' : 'false'); }
    if (persist) { var k = keyOf(sec); if (on) open[k] = true; else if (DEFAULT_OPEN[k]) open[k] = false; else delete open[k]; save(); touch();
      if (on && !NAV[k] && !cfgOpen()) setCfg(true, true); }
  }
  function isOpen(sec) { return sec.tagName === 'DETAILS' ? !!sec.open : !sec.classList.contains('collapsed'); }
  function toggle(sec) { setOpen(sec, !isOpen(sec), true); }
  /* ── escritorio (admin-desk.js): sacar / devolver una sección como ventana ── */
  function floatSec(sec) {
    try { if (window.AdminDesk && AdminDesk.float && sec.__adkKey) { var r = sec.getBoundingClientRect(); AdminDesk.float(sec.__adkKey, Math.max(8, Math.round(r.left) + 48), Math.max(8, Math.round(r.top) + 4)); if (AdminDesk.focus) AdminDesk.focus(sec.__adkKey); return true; } } catch (e) {}
    return false;
  }
  function unfloatSec(sec) { try { if (window.AdminDesk && AdminDesk.unfloat && sec.__adkKey) { AdminDesk.unfloat(sec.__adkKey); return true; } } catch (e) {} return false; }
  /* ── cuerpo plegable: todo lo que va detrás de la cabecera (también lo que llega tarde) vive en .cs-section-body ── */
  function ensureBody(sec, h4) {
    var b = sec.querySelector(':scope > .cs-section-body');
    if (!b) { b = document.createElement('div'); b.className = 'cs-section-body'; sec.appendChild(b); }
    var n = h4.nextSibling;
    while (n) { var nx = n.nextSibling; if (n !== b && !(n.nodeType === 1 && (/(^|\s)adk-/.test(klass(n)) || n.hasAttribute('data-cs-keep')))) b.appendChild(n); n = nx; }
    return b;
  }
  /* ── cabecera: título en una línea con elipsis, icono delante; el resto (botones, pastillas, minis) detrás ── */
  function titleize(h4) {
    if (h4.querySelector(':scope > .cs-ttl')) return;
    var host = h4, first = h4.firstElementChild;
    if (first && first.tagName === 'SPAN' && !klass(first) && !first.getAttribute('style') && !first.querySelector(CTL_SEL) && word(first)) host = first; /* <span>[icono] Texto</span> envoltorio de la plantilla */
    var nodes = [], n = host.firstChild, text = false;
    while (n) { var nx = n.nextSibling;
      if (n.nodeType === 3) { nodes.push(n); if (WORD.test(n.nodeValue)) text = true; }
      else if (n.nodeType === 1 && !text && isIcon(n)) nodes.push(n);
      else break;
      n = nx; }
    if (!text) return;
    var ttl = host === h4 ? document.createElement('span') : host; cls(ttl, 'cs-ttl', true);
    if (host === h4) h4.insertBefore(ttl, nodes[0]);
    var t = document.createElement('span'); t.className = 'cs-ttl-t'; var s = '';
    for (var i = 0; i < nodes.length; i++) { var x = nodes[i]; if (x.nodeType === 3) { s += (window.BytgonI18n ? window.BytgonI18n.orig(x) : x.nodeValue); if (x.parentNode) x.parentNode.removeChild(x); } else ttl.appendChild(x); }   /* v255 */
    s = s.replace(/\s+/g, ' ').trim();
    var m = s.match(LEAD_EMOJI); if (m) { var ie = document.createElement('span'); ie.className = 'cs-ttl-i'; ie.setAttribute('aria-hidden', 'true'); BytgonEmoji.setText(ie, m[1]); ttl.appendChild(ie); s = s.slice(m[0].length); }
    BytgonEmoji.setText(t, s); ttl.appendChild(t);
  }
  function pills(h4) { var c = h4.firstElementChild; while (c) { if (!c.classList.contains('cs-ttl') && !c.classList.contains('adk-minis') && !c.matches(CTL_SEL) && !c.querySelector(CTL_SEL) && !c.classList.contains('cs-hpill') && vis(c)) c.classList.add('cs-hpill'); c = c.nextElementSibling; } }
  /* minis del escritorio (los crea admin-desk.js como botones vacíos): iconos de línea y tooltips claros */
  function minisIcons(h4) {
    var m = h4.querySelector(':scope > .adk-minis'); if (!m || m.__csIc) return;
    var g = m.querySelector('.adk-mini.g'), mm = m.querySelector('.adk-mini.m'); if (!g || !mm) return; m.__csIc = 1;
    if (!g.querySelector('svg')) g.innerHTML = BytgonEmoji.html(ic('maximize-2')); if (!mm.querySelector('svg')) mm.innerHTML = BytgonEmoji.html(ic('minus'));
    g.title = 'Abrir como ventana (también con doble clic o arrastrando hacia un lado)'; mm.title = 'Minimizar al lateral';
  }
  /* ── reordenación por arrastre vertical ── */
  function orderedSections(bd) { return [].slice.call(bd.querySelectorAll(':scope > .cs-section.cs-sec')).filter(function (s) { return s.offsetParent !== null; }).sort(function (a, b) { return a.getBoundingClientRect().top - b.getBoundingClientRect().top; }); }
  function applyOrder(bd) {
    var secs = [].slice.call(bd.querySelectorAll(':scope > .cs-section.cs-sec')); var keys = secs.map(keyOf); var list = [];
    order.forEach(function (k) { if (keys.indexOf(k) >= 0 && list.indexOf(k) < 0) list.push(k); });
    DEFAULT_ORDER.forEach(function (k) { if (keys.indexOf(k) >= 0 && list.indexOf(k) < 0) list.push(k); });
    keys.forEach(function (k) { if (list.indexOf(k) < 0) list.push(k); });
    var nav = [], cfg = []; list.forEach(function (k) { (NAV[k] ? nav : cfg).push(k); });
    secs.forEach(function (s) { var k = keyOf(s), g = NAV[k] ? 'nav' : 'config'; var want = String(g === 'nav' ? 10 + nav.indexOf(k) : 110 + cfg.indexOf(k)); if (s.style.order !== want) s.style.order = want; attr(s, 'data-cs-group', g); });
  }
  function groupOf(sec) { return NAV[keyOf(sec)] ? 'nav' : 'config'; }
  function dragWire(sec, h4) {
    if (h4.__csDrag) return; h4.__csDrag = 1;
    h4.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || isCtl(e.target, h4) || floating(sec)) return;
      var bd = body(); if (!bd || sec.parentElement !== bd) return;
      var sx = e.clientX, sy = e.clientY, started = false, mode = null, pid = e.pointerId, last = '';
      function mv(ev) {
        var dx = ev.clientX - sx, dy = ev.clientY - sy, ax = Math.abs(dx), ay = Math.abs(dy);
        if (!started) {
          if (ay > 10 && ay > ax * 1.4) { started = true; mode = 'reorder'; try { h4.setPointerCapture(pid); } catch (_) {} sec.classList.add('cs-dragging'); bd.classList.add('cs-reordering'); document.body.classList.add('cs-grab'); }
          else if (ax > 24 && ax > ay * 1.4) { started = true; mode = 'float'; cleanup(); return; } /* lateral: la ventana la saca el escritorio (admin-desk.js) */
          else return;
        }
        if (mode !== 'reorder') return;
        ev.preventDefault();
        var grp = groupOf(sec), base = grp === 'nav' ? 10 : 110;
        var sibs = orderedSections(bd).filter(function (s) { return s !== sec && groupOf(s) === grp; }); var y = ev.clientY, idx = 0;
        for (var i = 0; i < sibs.length; i++) { var r = sibs[i].getBoundingClientRect(); if (y > r.top + r.height / 2) idx = i + 1; }
        var cur = sibs.slice(); cur.splice(idx, 0, sec); var sig = cur.map(keyOf).join('|'); if (sig === last) return; last = sig;
        for (var j = 0; j < cur.length; j++) cur[j].style.order = String(base + j);
      }
      function up() { var was = mode; cleanup(); if (was === 'reorder') { var seen = orderedSections(bd).map(keyOf); order = seen.concat(order.filter(function (k) { return seen.indexOf(k) < 0; })); /* lo que no se ve (grupo plegado) conserva su sitio */ saveOrder(); touch(); applyOrder(bd); } }
      function cleanup() { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); sec.classList.remove('cs-dragging'); bd.classList.remove('cs-reordering'); document.body.classList.remove('cs-grab'); try { h4.releasePointerCapture(pid); } catch (_) {} }
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
    });
  }
  function wire(sec) {
    var h4 = sec.querySelector(':scope > h4'); if (!h4) return;
    cls(sec, 'cs-sec', true); cls(h4, 'cs-h', true);
    ensureBody(sec, h4); try { titleize(h4); pills(h4); minisIcons(h4); } catch (e) {}
    if (h4.getAttribute('role') !== 'button') { h4.setAttribute('role', 'button'); h4.setAttribute('tabindex', '0'); }
    if (sec.__csWired) { /* ya cableada: la MEMORIA manda. Si un módulo o el escritorio (al devolver una ventana) quitan «collapsed», se restaura lo que el usuario dejó; solo sus gestos cambian la memoria */
      if (!floating(sec)) { var want = wantOpen(keyOf(sec)); if (window.BytgonLateral && BytgonLateral.quiere) { var q278 = BytgonLateral.quiere(sec.id); if (q278 != null) want = q278; } /* v278 */ if (isOpen(sec) !== want) setOpen(sec, want, false); else attr(h4, 'aria-expanded', want ? 'true' : 'false'); }
      dragWire(sec, h4); return; }
    sec.__csWired = true; h4.onclick = null;
    setOpen(sec, (window.BytgonLateral && BytgonLateral.quiere && BytgonLateral.quiere(sec.id) != null) ? BytgonLateral.quiere(sec.id) : wantOpen(keyOf(sec)), false);   /* v278 */
    var px = 0, py = 0;
    sec.addEventListener('pointerdown', function (e) { px = e.clientX; py = e.clientY; }, true);
    sec.addEventListener('click', function (e) {
      var h = sec.querySelector(':scope > h4'); if (!h || !h.contains(e.target) || isCtl(e.target, h)) return;
      if (Math.abs(e.clientX - px) + Math.abs(e.clientY - py) > 8) return; /* fue un arrastre (reordenar o ventana), no un clic */
      e.stopPropagation();
      if (floating(sec)) return; /* en ventana, la cabecera es el título: no pliega */
      if (e.detail >= 2) return; /* segundo clic de un doble clic: lo resuelve dblclick */
      if (window.BytgonLateral && BytgonLateral.pulsar(sec)) return;   /* v278: se abre a la derecha, en el subsidebar */
      sec.__csPrev = isOpen(sec); toggle(sec);
    }, true);
    sec.addEventListener('dblclick', function (e) {
      var h = sec.querySelector(':scope > h4'); if (!h || !h.contains(e.target) || isCtl(e.target, h)) return;
      e.preventDefault(); e.stopPropagation();
      if (floating(sec)) { unfloatSec(sec); return; }
      if (typeof sec.__csPrev === 'boolean') setOpen(sec, sec.__csPrev, true); /* el primer clic del doble clic no cuenta */
      floatSec(sec);
    }, true);
    sec.addEventListener('keydown', function (e) { var h = sec.querySelector(':scope > h4'); if (e.target !== h) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (window.BytgonLateral && BytgonLateral.pulsar(sec)) return; toggle(sec); } }, true);
    dragWire(sec, h4);
  }
  function wireDetails(det) {
    if (det.__csWired) return; det.__csWired = true; if (!det.id) det.id = det.querySelector('#btChatMount') ? 'csTerminalSection' : ('csDetails' + Math.random().toString(36).slice(2, 6));
    var k = keyOf(det); if (open[k]) det.open = true; else det.open = false;
    det.addEventListener('toggle', function () { var kk = keyOf(det), had = !!open[kk]; if (det.open) open[kk] = true; else delete open[kk]; save(); if (had !== !!det.open) touch(); });
  }
  /* «Dragon Lab · niveles y medallas» → nombre + descripción apagada (una línea cada uno; la descripción se recorta si no cabe) */
  function splitLink(a) {
    if (a.querySelector('.cs-link-t')) return;
    var icon = a.querySelector('i,svg,.bfi'), parts = vis(a).split(/\s+·\s+/); if (!parts[0]) return;
    a.textContent = ''; if (icon) a.appendChild(icon);
    var t = document.createElement('span'); t.className = 'cs-link-t'; BytgonEmoji.setText(t, parts[0]); a.appendChild(t);
    if (parts.length > 1) { var sb = document.createElement('span'); sb.className = 'cs-link-sub'; BytgonEmoji.setText(sb, parts.slice(1).join(' · ')); a.appendChild(sb); }
  }
  function dragonSection(bd) {
    var av = bd.querySelector('.dragon-avatar'); if (!av) return;
    var sec = document.getElementById('csDragonSection');
    if (!sec) {
      sec = document.createElement('div'); sec.className = 'cs-section'; sec.id = 'csDragonSection';
      sec.innerHTML = BytgonEmoji.html('<h4>' + ic('bytgon-dragon', 'cs-hic') + ' Tu dragón</h4><div class="cs-section-body"></div>');
      av.insertAdjacentElement('afterend', sec);
    }
    var b = sec.querySelector('.cs-section-body');
    av.querySelectorAll(':scope > a[href]').forEach(function (a) { if (a.hasAttribute('style')) a.removeAttribute('style'); cls(a, 'cs-link', true); var i = a.querySelector('i.sic'); if (i) cls(i, 'cs-link-ic', true); try { splitLink(a); } catch (e) {} b.appendChild(a); });
    var cp = document.getElementById('dragonColorPanel'); if (cp && !sec.contains(cp)) { if (cp.hasAttribute('style')) cp.removeAttribute('style'); b.appendChild(cp); }
    wire(sec);
  }
  /* ───────────────────────── «Todo Bytgon»: todas las herramientas, en un sitio ───────────────────────── */
  /* v216 · la lista sale del REGISTRO ÚNICO (assets/bytgon-apps.js), el mismo que usa el Inicio. Solo se enseña lo que existe en esta
     instalación: window.__bytgonAppsExist lo rellena el panel con /api/panel?action=boot (sin él, todo lo que no es una página personal). */
  function catalog() {
    var B = window.BytgonApps; if (!B) return [];
    var ex = window.__bytgonAppsExist || null, all = B.list({ exist: ex }), out = [];
    B.groups.forEach(function (g) { var items = all.filter(function (a) { return a.g === g.id; }); if (items.length) out.push({ g: g.t, items: items }); });
    return out;
  }
  function runAct(act) {
    try {
      if (act === 'chat') { var ta = document.getElementById('aiText'); if (ta) { ta.focus(); ta.scrollIntoView({ block: 'nearest' }); } return; }
      if (act === 'ctx') { if (window.CtxPanel && CtxPanel.open) CtxPanel.open(); return; }
      if (act === 'search') { if (window.BySearch && BySearch.toggle) BySearch.toggle(); return; }
      if (act.indexOf('click:') === 0) { var b = document.querySelector(act.slice(6)); if (b) b.click(); else if (window.toast) toast('Esa función no está disponible en esta vista'); return; }
      if (act.indexOf('section:') === 0) { var id = act.slice(8), s = document.getElementById(id); if (!s) { if (window.toast) toast('Ese apartado aún no está cargado'); return; } if (floating(s)) { if (AdminDesk.focus) AdminDesk.focus(s.__adkKey); return; } if (window.BytgonLateral && BytgonLateral.abrir(id)) return; /* v278 */ setOpen(s, true, true); setTimeout(function () { try { s.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }, 30); return; }
    } catch (e) {}
  }
  function goTab(id) {
    try { if (typeof window.bytgonGoTab === 'function' && window.bytgonGoTab(id)) return; } catch (e) {}
    location.href = '/admin.html?tab=' + encodeURIComponent(id);
  }
  function allSection(bd) {
    if (document.getElementById('csAllSection')) return;
    var sec = document.createElement('div'); sec.className = 'cs-section'; sec.id = 'csAllSection';
    var html = '<h4>' + ic('layout-grid', 'cs-hic') + ' Todo Bytgon</h4><div class="cs-section-body">' +
      '<div class="cs-all-find"><span class="cs-all-find-ic" aria-hidden="true">' + ic('search') + '</span><input type="search" id="csAllFind" placeholder="Buscar una herramienta…" autocomplete="off" aria-label="Buscar una herramienta"></div><div class="cs-all" id="csAllList">';
    catalog().forEach(function (g) {
      html += '<div class="cs-all-g" data-g="' + esc(g.g) + '"><div class="cs-all-gt">' + esc(g.g) + '</div>';
      g.items.forEach(function (it) {
        var inner = '<span class="cs-all-ic" aria-hidden="true">' + ic(it.i) + '</span><span class="cs-all-t">' + esc(it.t) + '</span>' + (it.d ? '<span class="cs-all-d">' + esc(it.d) + '</span>' : '');
        var find = ' data-find="' + esc((it.t + ' ' + (it.d || '') + ' ' + g.g).toLowerCase()) + '"';
        if (it.href) html += '<a class="cs-all-row" href="' + esc(it.href) + '" target="' + (it.win ? esc(it.win) : (it.id === 'inicio' ? '_self' : '_blank')) + '"' + (it.win ? ' data-win="' + esc(it.win) + '"' : ' rel="noopener"') + find + ' title="' + esc(it.t + (it.d ? ' · ' + it.d : '')) + '">' + inner + '</a>';
        else html += '<button type="button" class="cs-all-row"' + (it.tab ? ' data-tab="' + esc(it.tab) + '"' : ' data-act="' + esc(it.act) + '"') + find + ' title="' + esc(it.t + (it.d ? ' · ' + it.d : '')) + '">' + inner + '</button>';
      });
      html += '</div>';
    });
    html += '</div><div class="cs-all-count" id="csAllCount"></div></div>';
    sec.innerHTML = BytgonEmoji.html(html);
    var dr = document.getElementById('csDragonSection'); if (dr && dr.parentElement === bd) dr.insertAdjacentElement('afterend', sec); else bd.appendChild(sec);
    var n = sec.querySelectorAll('.cs-all-row').length; var cnt = sec.querySelector('#csAllCount'); if (cnt) BytgonEmoji.setText(cnt, n + ' accesos');
    sec.addEventListener('click', function (e) { var w = e.target.closest('a.cs-all-row[data-win]'); if (w) { /* ventana compañera estrecha: cabe al lado del chat */ try { var pw = window.open(w.href, w.dataset.win, 'width=480,height=800,menubar=no,toolbar=no,location=no,status=no'); if (pw) { e.preventDefault(); try { pw.focus(); } catch (_) {} } } catch (_) {} return; } var b = e.target.closest('button.cs-all-row'); if (!b) return; e.preventDefault(); if (b.dataset.tab) goTab(b.dataset.tab); else runAct(b.dataset.act || ''); });
    var inp = sec.querySelector('#csAllFind');
    inp.addEventListener('input', function () {
      var q = inp.value.trim().toLowerCase(); var shown = 0;
      sec.querySelectorAll('.cs-all-row').forEach(function (r) { var ok = !q || (r.dataset.find || '').indexOf(q) >= 0 || (r.textContent || '').toLowerCase().indexOf(q) >= 0; r.hidden = !ok; if (ok) shown++; });   /* v255 */
      sec.querySelectorAll('.cs-all-g').forEach(function (g) { g.hidden = !g.querySelector('.cs-all-row:not([hidden])'); });
      if (cnt) BytgonEmoji.setText(cnt, q ? (shown + ' de ' + n) : (n + ' accesos'));
    });
    inp.addEventListener('keydown', function (e) { if (e.key === 'Escape') { inp.value = ''; inp.dispatchEvent(new Event('input')); } });
    wire(sec);
  }
  /* ═════════════════════════ v234 · PANEL 2: marca, acciones, accesos, grupo «Configuración», avatar al pie ═════════════════════════ */
  function cfgOpen() { if (ui.cfg === true || ui.cfg === false) return ui.cfg; for (var k in open) { if (open[k] === true && !NAV[k]) return true; } return false; } /* nunca elegido: abierto solo si ya tenías algo de configuración desplegado */
  function setCfg(on, user) { ui.cfg = !!on; saveUi(); if (user) touch(); var bd = body(); if (bd) groupLabel(bd); }
  /* v238 · setAv('full'|'mid'|'min') cambia el tamaño; setAv('top'|'bottom'), el sitio; setAv({ size, pos }), los dos ('max' = 'full', por compatibilidad) */
  function setAv(mode, user) {
    if (mode && typeof mode === 'object') { if (AV_SIZES[mode.size]) ui.avSize = mode.size; if (mode.pos === 'top' || mode.pos === 'bottom') ui.avPos = mode.pos; }
    else if (AV_SIZES[mode]) ui.avSize = mode; else if (mode === 'max') ui.avSize = 'full'; else if (mode === 'top' || mode === 'bottom') ui.avPos = mode;
    ui.av = ui.avSize === 'min' ? 'min' : 'max'; saveUi(); if (user) touch(); var bd = body();
    if (bd) { avatarFoot(bd); if (user) setTimeout(function () { try { var av = bd.querySelector(':scope > .dragon-avatar'); if (av) av.scrollIntoView({ block: ui.avPos === 'bottom' ? 'end' : 'start', behavior: 'smooth' }); } catch (e) {} }, 40); /* que se vea entero */ }
  }
  /* la marca: logo + «Bytgon»; lleva al Inicio (el mismo camino que el botón de volver, que guarda lo que haga falta) */
  function brand() {
    var t = document.querySelector('aside.chat-side .cs-head .cs-title'); if (!t || t.__csBrand) return; t.__csBrand = 1;
    t.innerHTML = '<img class="cs-brand-mark" src="/assets/bytgon-mark.svg" alt="" width="22" height="22" decoding="async"><span class="cs-brand-t">Bytgon</span>';
    cls(t, 'cs-brand', true); t.setAttribute('role', 'link'); t.setAttribute('tabindex', '0'); t.title = 'Ir al Inicio (buscador, escritorio y tus labs)';
    var go = function () { var b = document.getElementById('csBackAdmin'); if (b) b.click(); else location.href = '/home.html'; };
    t.addEventListener('click', go); t.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  }
  /* acción principal: conversación nueva; y el buscador */
  function actions(bd) {
    if (document.getElementById('csActs')) return;
    var d = document.createElement('div'); d.id = 'csActs'; d.className = 'cs-acts'; d.setAttribute('data-cs-fixed', '');
    d.innerHTML = BytgonEmoji.html('<button type="button" class="cs-act cs-act-new" id="csNew" title="Nueva conversación (guarda la actual y empieza otra)">' + ic('plus') + '<span>Nueva conversación</span></button>' +
      '<button type="button" class="cs-act cs-act-ic" id="csFind" title="Buscar en tus conversaciones" aria-label="Buscar en tus conversaciones">' + ic('search') + '</button>');
    bd.insertBefore(d, bd.firstChild);
    d.querySelector('#csNew').addEventListener('click', function () { var b = document.getElementById('convNewBtn'); if (b) b.click(); });
    d.querySelector('#csFind').addEventListener('click', function () { try { if (window.BySearch) { if (BySearch.toggle) BySearch.toggle(); else if (BySearch.open) BySearch.open(); } } catch (e) {} });
  }
  /* accesos: los del escritorio del Inicio (carpetas aplanadas), solo lo que existe en esta instalación */
  function pinItems() {
    var B = window.BytgonApps; if (!B) return [];
    var ex = window.__bytgonAppsExist || null, out = [], seen = {};
    function add(x) {
      if (!x || out.length >= MAX_PINS) return; var id = typeof x === 'string' ? x : x.id; if (!id || seen[id]) return;
      if (/^f_/.test(id)) { (x.items || []).forEach(add); return; }
      if (/^l_/.test(id)) { if (!x.href) return; seen[id] = 1; out.push({ id: id, t: x.t || 'Enlace', i: x.i || 'link', href: x.href, own: true }); return; }
      var a = B.byId(id); if (!a || (B.exists && !B.exists(a, ex))) return; seen[id] = 1; out.push(a);
    }
    (Array.isArray(pins) ? pins : (B.defaults ? B.defaults() : [])).forEach(add);
    return out;
  }
  function pinsSection(bd) {
    var sec = document.getElementById('csPinsSection');
    if (!sec) {
      sec = document.createElement('div'); sec.className = 'cs-section'; sec.id = 'csPinsSection';
      sec.innerHTML = BytgonEmoji.html('<h4>' + ic('layout-dashboard', 'cs-hic') + ' Accesos<a class="cs-pins-edit" href="/home.html" title="Elegir y ordenar tus accesos en el Inicio" aria-label="Elegir y ordenar tus accesos en el Inicio">' + ic('pencil') + '</a></h4><div class="cs-section-body"><div class="cs-pins" id="csPins"></div></div>');
      bd.appendChild(sec);
      sec.addEventListener('click', function (e) {
        if (e.target.closest('a.cs-pins-edit')) { var back = document.getElementById('csBackAdmin'); if (back) { e.preventDefault(); back.click(); } return; }
        var w = e.target.closest('a.cs-pin[data-win]'); if (w) { try { var pw = window.open(w.href, w.dataset.win, 'width=480,height=800,menubar=no,toolbar=no,location=no,status=no'); if (pw) { e.preventDefault(); try { pw.focus(); } catch (_) {} } } catch (_) {} return; }
        var b = e.target.closest('button.cs-pin'); if (!b) return; e.preventDefault();
        if (b.dataset.tab) goTab(b.dataset.tab); else if (b.dataset.act === 'all') { var all = document.getElementById('csAllSection'); if (all) { setOpen(all, true, true); setTimeout(function () { try { all.scrollIntoView({ behavior: 'smooth', block: 'start' }); var f = document.getElementById('csAllFind'); if (f) f.focus({ preventScroll: true }); } catch (_) {} }, 40); } } else runAct(b.dataset.act);
      });
    }
    var items = pinItems(), sig = items.map(function (a) { return a.id; }).join('|') + '·' + (Array.isArray(pins) ? 'p' : 'f');
    if (sec.__csSig === sig) return; sec.__csSig = sig;
    var html = '';
    items.forEach(function (it) {
      var inner = '<span class="cs-pin-ic" aria-hidden="true">' + ic(it.i) + '</span><span class="cs-pin-t' + (/\s/.test(String(it.t || '').trim()) ? '' : ' one') + '">' + esc(it.t) + '</span>', tip = ' title="' + esc(it.t + (it.d ? ' · ' + it.d : '')) + '"';
      if (it.href) html += '<a class="cs-pin" href="' + esc(it.href) + '" target="' + (it.win ? esc(it.win) : (it.id === 'inicio' ? '_self' : '_blank')) + '"' + (it.win ? ' data-win="' + esc(it.win) + '"' : ' rel="noopener"') + tip + '>' + inner + '</a>';
      else html += '<button type="button" class="cs-pin"' + (it.tab ? ' data-tab="' + esc(it.tab) + '"' : ' data-act="' + esc(it.act || '') + '"') + tip + '>' + inner + '</button>';
    });
    html += '<button type="button" class="cs-pin cs-pin-all" data-act="all" title="Todas las herramientas de Bytgon, con buscador"><span class="cs-pin-ic" aria-hidden="true">' + ic('layout-grid') + '</span><span class="cs-pin-t one">Todo</span></button>';
    var box = sec.querySelector('#csPins'); if (box) box.innerHTML = BytgonEmoji.html(html);
  }
  /* lo suelto de .cs-body (el <details> de la Terminal v72, lo que inyecte un módulo sin ser sección) pertenece a Configuración */
  function loose(bd) {
    var c = bd.firstElementChild;
    while (c) { if (!c.hasAttribute('data-cs-fixed') && !c.classList.contains('dragon-avatar') && !c.classList.contains('cs-sec') && c.id !== 'csGrpCfg') attr(c, 'data-cs-group', 'config'); c = c.nextElementSibling; }
  }
  /* el rótulo del grupo: un botón que pliega y despliega TODO lo de configuración (las ventanas sacadas al escritorio no se esconden) */
  function groupLabel(bd) {
    var g = document.getElementById('csGrpCfg');
    if (!g) {
      g = document.createElement('button'); g.type = 'button'; g.id = 'csGrpCfg'; g.className = 'cs-grp'; g.setAttribute('aria-controls', 'csBodyCfg');
      g.innerHTML = BytgonEmoji.html('<span class="cs-grp-ic" aria-hidden="true">' + ic('settings') + '</span><span class="cs-grp-t">Configuración</span><span class="cs-grp-n" id="csGrpCfgN"></span><span class="cs-grp-ch" aria-hidden="true">' + ic('chevron-down') + '</span>');
      g.addEventListener('click', function () { setCfg(!cfgOpen(), true); });
      bd.appendChild(g);
    }
    var on = cfgOpen(); attr(g, 'aria-expanded', on ? 'true' : 'false'); attr(g, 'title', on ? 'Plegar la configuración' : 'Proveedor de IA, modelos, conectores, redes, keys, opciones…');
    cls(bd, 'cs-cfg-closed', !on);
    var n = bd.querySelectorAll(':scope > .cs-section[data-cs-group="config"]:not(.adk-float)').length, el = g.querySelector('#csGrpCfgN'); if (el && el.textContent !== String(n)) el.textContent = String(n);
  }
  /* v238 · el avatar: ARRIBA y a todo el ancho de fábrica (como siempre fue: cuanto más ancho el sidebar, más grande la imagen). El dueño elige tamaño
     —a todo el ancho, mediano, o una fila pequeña con la imagen a la izquierda y el texto a la derecha— y si lo quiere arriba o al pie.
     «Editar» y «Evolucionar» siguen donde estaban. (La función conserva su nombre de la v234.) */
  var AV_NEXT = { full: 'mid', mid: 'min', min: 'full' }, AV_NAME = { full: 'a todo el ancho', mid: 'mediano', min: 'pequeño' };
  function avatarFoot(bd) {
    var av = bd.querySelector(':scope > .dragon-avatar'); if (!av) return;
    var size = AV_SIZES[ui.avSize] ? ui.avSize : 'full', bottom = ui.avPos === 'bottom', min = size === 'min';
    cls(av, 'cs-av-min', min); cls(av, 'cs-av-max', !min); cls(av, 'cs-av-full', size === 'full'); cls(av, 'cs-av-mid', size === 'mid'); cls(av, 'cs-av-top', !bottom); cls(av, 'cs-av-bottom', bottom);
    var tS = 'Tamaño del avatar: ' + AV_NAME[size] + '. Pulsa para dejarlo ' + AV_NAME[AV_NEXT[size]], tP = bottom ? 'Subir el avatar arriba' : 'Bajar el avatar al pie';
    if (av.__csAv) { var bs = av.querySelector('#csAvSize'), bp = av.querySelector('#csAvPos'); if (bs) { attr(bs, 'title', tS); attr(bs, 'data-size', size); } if (bp) { attr(bp, 'title', tP); attr(bp, 'aria-label', tP); attr(bp, 'data-pos', bottom ? 'bottom' : 'top'); } return; }
    av.__csAv = 1;
    var bar = document.createElement('div'); bar.className = 'cs-av-bar'; bar.setAttribute('data-cs-keep', '');
    bar.innerHTML = BytgonEmoji.html('<button type="button" class="cs-av-btn" id="csTheme" title="Cambiar entre día y noche" aria-label="Cambiar entre día y noche">' + ic('sun-moon') + '</button>' +
      '<button type="button" class="cs-av-btn" id="csAvSize" data-size="' + size + '" title="' + tS + '" aria-label="Tamaño del avatar">' + ic('maximize') + '</button>' +
      '<button type="button" class="cs-av-btn" id="csAvPos" data-pos="' + (bottom ? 'bottom' : 'top') + '" title="' + tP + '" aria-label="' + tP + '">' + ic('arrow-up-to-line') + '</button>');
    av.appendChild(bar);
    bar.querySelector('#csTheme').addEventListener('click', function (e) { e.stopPropagation(); try { if (window.byToggleTheme) window.byToggleTheme(); } catch (_) {} });
    bar.querySelector('#csAvSize').addEventListener('click', function (e) { e.stopPropagation(); setAv(AV_NEXT[ui.avSize] || 'full', true); });
    bar.querySelector('#csAvPos').addEventListener('click', function (e) { e.stopPropagation(); setAv(ui.avPos === 'bottom' ? 'top' : 'bottom', true); });
    /* pequeño: tocar la imagen o el nombre lo deja otra vez a todo el ancho (no abre el selector de imagen). Lo demás pasa tal cual: la pastilla de
       estado («evoluciona») y los botones de Editar/Evolucionar, que otros módulos pulsan por código aunque no se vean. */
    av.addEventListener('click', function (e) { if (ui.avSize !== 'min') return; var t = e.target; if (!(t === av || (t.closest && (t.closest('.dragon-name') || (t.closest('.dragon-stage') && !t.closest('button')))))) return; e.preventDefault(); e.stopPropagation(); setAv('full', true); }, true);
  }
  /* la nota del pie («dónde se guardan las keys») pasa a su apartado: fuera de la vista de todos los días */
  function keysHint(bd) {
    var foot = document.querySelector('aside.chat-side > .cs-foot'), sec = document.getElementById('csToolKeysSection'); if (!foot || !sec || sec.__csHint) return;
    var b = sec.querySelector(':scope > .cs-section-body'); if (!b) return; sec.__csHint = 1;
    var txt = (foot.textContent || '').replace(/\s+/g, ' ').trim(); if (!txt) return;
    var d = document.createElement('div'); d.className = 'cs-help cs-keys-hint'; d.textContent = txt; b.appendChild(d);
  }
  /* ── preferencias en el servidor: el mismo sidebar en todos tus aparatos (manda lo último que se cambió) ── */
  var pushT = 0, pulled = false;
  function api(method, action, data) {
    var f = window.authedFetch; if (typeof f !== 'function') return Promise.reject(new Error('sin sesión'));
    if (method === 'GET') return f('/api/panel?action=' + action, {}).then(function (r) { return r && r.ok ? r.json() : null; });
    var b = { action: action }, k; for (k in data) if (has(data, k)) b[k] = data[k];   /* /api/panel lee la acción de un POST en el cuerpo */
    return f('/api/panel', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(function (r) { return r && r.ok ? r.json() : null; });
  }
  function touch() { ui.at = Date.now(); saveUi(); if (pushT) clearTimeout(pushT); pushT = setTimeout(push, 1200); }
  /* un perfil por tipo de pantalla: lo que abres en el teléfono (el sidebar es un cajón) no cambia el del ordenador, y al revés */
  function profile() { try { return window.matchMedia && window.matchMedia('(max-width:1180px)').matches ? 'narrow' : 'wide'; } catch (e) { return 'wide'; } }
  function push() { pushT = 0; if (!pulled) return; var s = {}; s[profile()] = { open: open, order: order, cfg: ui.cfg, av: ui.av, avSize: ui.avSize, avPos: ui.avPos, at: ui.at || Date.now() }; api('POST', 'prefs', { side: s }).catch(function () {}); }
  function pull() {
    return api('GET', 'side').then(function (j) {
      pulled = true;
      if (!j || !j.ok) {   /* un servidor anterior (instalado sin reiniciar) no conoce «side»: los accesos salen de su arranque de siempre; lo demás, de este navegador */
        return api('GET', 'boot').then(function (b) { if (b && b.ok && b.prefs && (Array.isArray(b.prefs.desk) || b.prefs.desk === null)) { pins = b.prefs.desk; try { localStorage.setItem(LS_PINS, JSON.stringify({ desk: pins })); } catch (e) {} scan(); } return false; });
      }
      if (Array.isArray(j.desk) || j.desk === null) { pins = j.desk; try { localStorage.setItem(LS_PINS, JSON.stringify({ desk: j.desk })); } catch (e) {} }
      var all = j.side && typeof j.side === 'object' ? j.side : null, sv = all && all[profile()] && typeof all[profile()] === 'object' ? all[profile()] : null, at = sv ? Number(sv.at) || 0 : 0;
      if (sv && at > (Number(ui.at) || 0)) {   /* el servidor es más nuevo: se adopta */
        open = sv.open && typeof sv.open === 'object' ? sv.open : {}; order = Array.isArray(sv.order) ? sv.order : [];
        ui.cfg = sv.cfg === true || sv.cfg === false ? sv.cfg : null; if (AV_SIZES[sv.avSize]) ui.avSize = sv.avSize; if (sv.avPos === 'top' || sv.avPos === 'bottom') ui.avPos = sv.avPos; ui.av = ui.avSize === 'min' ? 'min' : 'max'; /* v238: lo que el servidor no traiga (uno sin reiniciar) se queda como esté aquí */ ui.at = at; save(); saveOrder(); saveUi();
        var bd = body(); if (bd) bd.querySelectorAll(':scope > .cs-section.cs-sec').forEach(function (s) { if (!floating(s)) setOpen(s, wantOpen(keyOf(s)), false); });
      } else if ((Number(ui.at) || 0) > at) push();   /* lo de este navegador es más nuevo (o el servidor aún no tiene nada): se sube */
      scan(); return true;
    }).catch(function () { return false; });
  }
  /* terminal única: con el apartado del escritorio presente, el <details> v72 se oculta (sigue en el DOM por si lo usa algo) */
  function terminal(bd) {
    var at = document.getElementById('adkTermSec');
    bd.querySelectorAll(':scope > details').forEach(function (d) { if (d.querySelector('#btChatMount')) cls(d, 'cs-dup', !!at); });
  }
  /* Hub de Conexiones: de botón degradado suelto a enlace sobrio dentro de «Conectores MCP» (mismo onclick) */
  function hub() {
    var hb = document.getElementById('bhubLauncher'); if (!hb || hb.classList.contains('cs-link')) return;
    hb.removeAttribute('style'); hb.className = 'cs-link cs-link-hub';
    hb.innerHTML = BytgonEmoji.html(ic('plug-zap', 'cs-link-ic') + '<span class="cs-link-t">Hub de Conexiones</span>'); /* la descripción va en el title: en 280 px no cabe una segunda frase */
    hb.title = 'Hub de Conexiones: conecta apps, packs y suites en un clic';
  }
  function scan() {
    var bd = body(); if (!bd) return;
    try { brand(); actions(bd); } catch (e) {}
    try { dragonSection(bd); } catch (e) {}
    try { pinsSection(bd); } catch (e) {}
    try { allSection(bd); } catch (e) {}
    bd.querySelectorAll('.cs-section').forEach(function (s) { try { wire(s); } catch (e) {} });
    bd.querySelectorAll(':scope > details').forEach(function (d) { try { wireDetails(d); } catch (e) {} });
    try { terminal(bd); } catch (e) {}
    try { hub(); } catch (e) {}
    try { if (!bd.classList.contains('cs-reordering')) applyOrder(bd); } catch (e) {}
    try { loose(bd); groupLabel(bd); avatarFoot(bd); keysHint(bd); } catch (e) {}
    try { if (window.BytgonLateral) BytgonLateral.scan(); } catch (e) {}   /* v278: el subsidebar, el menú en iconos y la barra de buscar */
  }
  var raf = 0; function queue() { if (!raf) raf = requestAnimationFrame(function () { raf = 0; scan(); }); }
  var observed = null;
  function observe() {
    var aside = document.querySelector('aside.chat-side'); if (!aside || observed === aside || !window.MutationObserver) return; observed = aside;
    new MutationObserver(function (recs) { for (var i = 0; i < recs.length; i++) { var r = recs[i]; if (r.type !== 'attributes' || r.target.getAttribute('class') !== r.oldValue) { queue(); return; } } }).observe(aside, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'], attributeOldValue: true }); /* también los cambios de clase → si alguien quita «collapsed», la memoria lo restaura al instante */
  }
  /* v216 · rehacer «Todo Bytgon» (cuando llega del servidor qué existe en esta instalación) y abrir una entrada del registro por su id */
  function rebuildAll() { var bd = body(); if (!bd) return; var s = document.getElementById('csAllSection'); if (s) s.remove(); try { allSection(bd); } catch (e) {} try { pinsSection(bd); } catch (e) {} try { if (!bd.classList.contains('cs-reordering')) applyOrder(bd); } catch (e) {} }
  function run(x) { var a = window.BytgonApps && window.BytgonApps.byId(String(x || '')); if (!a) { runAct(String(x || '')); return true; } if (a.tab) { goTab(a.tab); return true; } if (a.act) { if (a.act.indexOf('section:') === 0 && !document.getElementById(a.act.slice(8))) return false; runAct(a.act); return true; } if (a.href) { location.href = a.href; return true; } return false; }
  function init() { scan(); observe(); setTimeout(function () { try { pull(); } catch (e) {} }, 700); }
  window.BytgonSidebar = {
    init: init, scan: scan, run: run, refreshAll: rebuildAll, state: function () { return JSON.parse(JSON.stringify(open)); },
    set: function (id, on) { var s = document.getElementById(id); if (s && on && !floating(s) && window.BytgonLateral && BytgonLateral.abrir(id)) return; if (s) setOpen(s, !!on, true); },
    ui: function () { return { cfg: cfgOpen(), av: ui.av, avSize: ui.avSize, avPos: ui.avPos, at: ui.at }; }, setGroup: function (on) { setCfg(!!on, true); }, setAvatar: function (m) { setAv(m, true); }, pull: function () { return pull(); },
    order: function () { return order.slice(); }, resetOrder: function () { order = []; saveOrder(); touch(); var bd = body(); if (bd) applyOrder(bd); },
    collapseAll: function () { var bd = body(); if (!bd) return; bd.querySelectorAll('.cs-section').forEach(function (s) { setOpen(s, false, false); }); bd.querySelectorAll(':scope > details').forEach(function (d) { d.open = false; }); open = {}; for (var k in DEFAULT_OPEN) open[k] = false; save(); touch(); },
    openAll: function () { var bd = body(); if (!bd) return; setCfg(true, true); bd.querySelectorAll('.cs-section').forEach(function (s) { setOpen(s, true, true); }); }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
