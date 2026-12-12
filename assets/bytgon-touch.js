/* assets/bytgon-touch.js — v215 · CAPA ÚNICA DE TOQUE FIABLE (todas las páginas de Bytgon)
 * =====================================================================================================================
 * Por qué existe. En un teléfono (se vio en un Android con Chrome) había «botones» que no respondían y abrían una búsqueda de
 * Google de la palabra tocada, y otros que pedían tocar «muy por encima». Las dos cosas tienen causa conocida:
 *   · Chrome de Android trae «Tocar para buscar»: salta cuando el toque cae en un TEXTO seleccionable que no está dentro de un control
 *     (algo enfocable o con papel de botón) y el clic no cambia nada al instante. Muchos «botones» de las páginas antiguas son un
 *     <div> o <span> con texto y un manejador de clic: para Chrome son texto.
 *   · Dianas de 12–30 px rodeadas de ese texto: el dedo cae 6 px al lado y toca la palabra vecina.
 *
 * Qué hace (sin dependencias, sin recorrer el documento al cargar, sin oyentes que frenen el desplazamiento):
 *   1 · LO QUE SE TOCA ES UN CONTROL. Al primer toque sobre algo que se comporta como botón (tiene `onclick` o `cursor:pointer`) y no lo
 *       es, le pone role="button" y texto no seleccionable. Desde ese mismo toque, para el navegador ya es un control. (No lo hace
 *       enfocable, a propósito: al quedar enfocado, Espacio e Intro volverían a activarlo y cambiarían los atajos de teclado de la
 *       página. Con ratón y teclado esta capa no cambia nada.)
 *   2 · EL TOQUE MUERTO SE RESCATA. Si el dedo cae en «nada» (texto, fondo) a menos de `radius` px de un botón y ese toque NO HACE NADA
 *       por sí mismo, se entrega al botón. El toque original no se le quita a nadie: se deja correr y, pasado un instante, solo si la
 *       página no ha cambiado, se entrega. Nunca: sobre lienzos, vídeo o zonas [data-bt-surface]; hacia un cuadro de texto o un
 *       desplegable (no se abre el teclado por error); desde fuera de un menú o un diálogo hacia dentro; con dos botones casi a la
 *       misma distancia (no se adivina); ni con ratón.
 *   3 · RESPUESTA EN EL MISMO CLIC: cada toque sobre un control deja una marca en el DOM (data-bt-t). Con eso Chrome no lo toma por un
 *       «toque sin efecto».
 *   4 · HOJA DE ESTILO MÍNIMA: sin resalte gris ni retardo de doble toque en los controles; en pantallas táctiles se ven las acciones
 *       que las páginas antiguas solo enseñaban al pasar el ratón.
 *   5 · MODO «VER TOQUES» (añade ?toques=1 a cualquier página, o BytgonTouch.show(true)): dibuja las dianas pequeñas y marca dónde cayó
 *       cada toque y a quién se le entregó. Lo usa el Diagnóstico.
 *
 * API: window.BytgonTouch = { version, coarse, radius, show(on), stats(), scan(root?) }
 * Para excluir una zona: data-bt-surface (no se corrige ningún toque dentro) · data-bt-off (no se convierte nada en control dentro).
 * ===================================================================================================================== */
(function () {
  'use strict';
  if (window.BytgonTouch) return;
  var d = document, w = window, V = '215';
  var COARSE = false;
  try { COARSE = (w.matchMedia && w.matchMedia('(pointer: coarse)').matches) || (navigator.maxTouchPoints || 0) > 0; } catch (e) {}

  var NATIVE = 'button,a[href],input,select,textarea,summary,label,[contenteditable=""],[contenteditable="true"]';
  var ROLES = '[role="button"],[role="tab"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="switch"],[role="checkbox"],[role="radio"],[role="link"],[role="slider"],[role="treeitem"]';
  var CTRL = NATIVE + ',' + ROLES;
  var SURFACE = 'canvas,video,audio,iframe,object,embed,svg[data-bt-surface],[data-bt-surface],.bt-surface';
  var TEXTY = 'textarea,[contenteditable=""],[contenteditable="true"],input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]):not([type="image"])';
  var S = { taps: 0, upgraded: 0, retargeted: 0, last: null };
  var T = { radius: 12 };

  /* ───────────────────────── hoja de estilo ───────────────────────── */
  var CSS = [
    /* :where() = especificidad cero: cualquier regla de la página gana (lienzos y asas con touch-action:none siguen igual) */
    ':where(button,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[role="checkbox"],[role="radio"],summary,select,label,a[href],input[type="button"],input[type="submit"],input[type="checkbox"],input[type="radio"],.bt-ctl){-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
    ':where(button,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],summary,.bt-ctl){-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}',
    '.bt-ctl{cursor:pointer}',
    '.bt-ctl:focus:not(:focus-visible){outline:none}',
    '.bt-ctl:focus-visible{outline:2px solid Highlight;outline:2px solid -webkit-focus-ring-color;outline-offset:2px}',
    /* lo que las páginas antiguas solo enseñaban al pasar el ratón, visible donde no hay ratón */
    '@media (hover:none){.msg-actions{opacity:1!important}.dragon-avatar .dragon-evolve-btn,.dragon-avatar #dragonEditBtn{opacity:1!important}.row .act{opacity:1!important}}',
    /* modo «ver toques» */
    'html.bt-show .bt-small{outline:2px dashed #e0007a!important;outline-offset:1px}',
    'html.bt-show [data-bt]{outline:2px solid #0c36ad!important;outline-offset:1px}',
    '.bt-dot{position:fixed;z-index:2147483646;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid #e0007a;background:rgba(224,0,122,.18);pointer-events:none;animation:btdot 1.6s ease-out forwards}',
    '.bt-dot.ok{border-color:#0ca30c;background:rgba(12,163,12,.18)}.bt-dot.fix{border-color:#fab219;background:rgba(250,178,25,.25)}',
    '.bt-tag{position:fixed;z-index:2147483646;transform:translate(-50%,-34px);background:#0c0d0d;color:#fff;font:600 11px/1.2 system-ui,sans-serif;padding:4px 7px;border-radius:7px;pointer-events:none;white-space:nowrap;max-width:86vw;overflow:hidden;text-overflow:ellipsis;animation:btdot 2.2s ease-out forwards}',
    '@keyframes btdot{0%{opacity:1}70%{opacity:1}100%{opacity:0}}',
  ].join('\n');
  function injectCss() { try { if (d.getElementById('bt-css')) return; var st = d.createElement('style'); st.id = 'bt-css'; st.textContent = CSS; (d.head || d.documentElement).appendChild(st); } catch (e) {} }
  injectCss();

  /* ───────────────────────── utilidades ───────────────────────── */
  function isEl(n) { return !!n && n.nodeType === 1; }
  function off(el) { return !!(el.closest && el.closest('[data-bt-off]')); }
  function disabled(el) { return !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || (el.closest && el.closest('[inert]'))); }
  function visible(el) { var r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; }
  function label(el) { var t = (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.value || el.id || el.tagName || ''); return String(t).replace(/\s+/g, ' ').trim().slice(0, 40); }
  function cursorOf(el) { try { return getComputedStyle(el).cursor; } catch (e) { return ''; } }
  /* ¿tiene `el` hechura de botón? No lo es un bloque de texto largo ni una caja con campos, desplegables, vídeo o lienzos dentro */
  function buttonLike(el) { try { if ((el.textContent || '').length > 160) return false; if (el.querySelector(TEXTY + ',select,iframe,video,canvas')) return false; } catch (e) { return false; } return true; }
  /* ¿hay, subiendo desde `el`, algo que haga de botón sin serlo? Devuelve ese elemento (el más alto de la cadena con cursor:pointer) */
  function actor(el) {
    if (!isEl(el) || el === d.body || el === d.documentElement) return null;
    if (el.closest(CTRL) || off(el)) return null;
    var hit = null, n = el, i = 0, vw = w.innerWidth, vh = w.innerHeight;
    for (; n && n !== d.body && n !== d.documentElement && i < 8; n = n.parentElement, i++) {
      if (n.hasAttribute('data-bt')) return n;
      var r = n.getBoundingClientRect(); if (r.width * r.height > vw * vh * 0.6) break;      /* un contenedor de página no es un botón */
      if (n.hasAttribute('onclick') || cursorOf(n) === 'pointer') hit = n; else if (hit) break;
    }
    /* un bloque de texto largo con «mano» es contenido (se tiene que poder seleccionar), y una caja con campos dentro es un formulario */
    if (hit && !buttonLike(hit)) return null;
    return hit;
  }
  /* ¿tiene `el` un comportamiento propio al tocarlo, aunque no sea un botón? (contenido con «mano» u onclick en algún antepasado) */
  function pointerish(el) { try { return cursorOf(el) === 'pointer' || !!el.closest('[onclick]'); } catch (e) { return false; } }
  function upgrade(el) {
    if (!isEl(el) || el.hasAttribute('data-bt')) return el;
    try {
      el.setAttribute('data-bt', '1');
      if (!el.hasAttribute('role') && !el.querySelector(NATIVE + ',' + ROLES)) el.setAttribute('role', 'button');   /* con controles dentro no: los taparía a los lectores de pantalla */
      /* sin tabindex, a propósito: enfocado, Espacio e Intro volverían a activarlo y cambiarían los atajos de teclado de la página */
      el.classList.add('bt-ctl'); S.upgraded++;
    } catch (e) {}
    return el;
  }
  function mark(el) { try { el.setAttribute('data-bt-t', String(Date.now() % 1000000)); } catch (e) {} }
  function controlAt(el) { if (!isEl(el)) return null; var c = el.closest(CTRL) || el.closest('[data-bt]'); if (c) return c; return actor(el); }
  function dist(x, y, r) { var dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0, dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0; return Math.sqrt(dx * dx + dy * dy); }
  /* la «capa flotante» que contiene a un control: un diálogo, un menú o cualquier antepasado fijo o absoluto (o null) */
  var LAYER = 'dialog,[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[aria-modal="true"],.sk-menu,.sk-pop,.modal,.popover';
  function layerOf(c) { try { for (var p = c.parentElement; p && p !== d.body && p !== d.documentElement; p = p.parentElement) { if (p.matches(LAYER)) return p; var pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'absolute') return p; } } catch (e) {} return null; }
  /* un fondo a pantalla completa (el velo de un diálogo, la carcasa de la página): elemento fijo o absoluto que ocupa casi toda la pantalla */
  function scrimLike(t) { try { var r = t.getBoundingClientRect(); if (r.width * r.height < w.innerWidth * w.innerHeight * 0.6) return false; var pos = getComputedStyle(t).position; return pos === 'fixed' || pos === 'absolute'; } catch (e) { return false; } }
  /* ¿está el botón dentro de una caja con fondo propio (una tarjeta, un diálogo sin papel declarado) que queda por debajo de `t`? */
  function boxed(c, t) { try { for (var p = c.parentElement; p && p !== t && p !== d.body && p !== d.documentElement; p = p.parentElement) { var cs = getComputedStyle(p), bg = cs.backgroundColor || '', m = /^rgba?\(([^)]+)\)$/.exec(bg), alpha = 1; if (m) { var parts = m[1].split(','); alpha = parts.length > 3 ? parseFloat(parts[3]) : 1; } else if (bg === 'transparent' || bg === '') alpha = 0; if (alpha > 0.05 || (cs.backgroundImage && cs.backgroundImage !== 'none') || (cs.boxShadow && cs.boxShadow !== 'none')) return true; } } catch (e) { return true; } return false; }
  function related(a, b) { return a === b || a.contains(b) || b.contains(a) || (a.tagName === 'LABEL' && a.control === b) || (b.tagName === 'LABEL' && b.control === a); }
  /* el botón más cercano al punto, dentro del radio (muestreo en anillos; barato: como mucho 24 lecturas por toque).
     `from` = el elemento donde cayó el toque. Devuelve null si no hay ninguno, si hay dos casi a la misma distancia (no se adivina),
     o si el botón está en un menú, un diálogo o una caja sobre un velo y el toque cayó fuera. Un cuadro de texto o un desplegable
     nunca es destino. */
  function nearest(x, y, from) {
    var R = T.radius, rings = [Math.round(R * 0.5), Math.round(R * 0.8), R], seen = [], cand = [];
    for (var k = 0; k < rings.length; k++) for (var a = 0; a < 8; a++) {
      var px = x + rings[k] * Math.cos(a * Math.PI / 4), py = y + rings[k] * Math.sin(a * Math.PI / 4);
      if (px < 0 || py < 0 || px >= w.innerWidth || py >= w.innerHeight) continue;
      var el = d.elementFromPoint(px, py); if (!isEl(el) || el.closest(SURFACE)) continue;
      var c = controlAt(el); if (!c || seen.indexOf(c) >= 0) continue; seen.push(c);
      if (disabled(c) || !visible(c) || c.closest('[data-bt-off]') || c.matches(TEXTY) || c.tagName === 'SELECT') continue;
      var dd = dist(x, y, c.getBoundingClientRect()); if (dd <= R + 0.5) cand.push({ el: c, d: dd });
    }
    if (!cand.length) return null;
    cand.sort(function (p, q) { return p.d - q.d; });
    var best = cand[0];
    for (var i = 1; i < cand.length; i++) if (!related(best.el, cand[i].el) && cand[i].d - best.d < 4) return null;
    if (from) { var L = layerOf(best.el); if (L && !L.contains(from)) return null;                 /* desde fuera de un menú o un diálogo, nada de dentro */
      if (scrimLike(from) && boxed(best.el, from)) return null; }                               /* ni desde el velo hacia la caja que tapa */
    return { el: best.el, d: Math.round(best.d) };
  }
  function deliver(c) {
    try { if (!c.hasAttribute('data-bt') && c.closest('[data-bt]') === null && !c.matches(CTRL)) upgrade(c); c.click(); } catch (e) {}
  }
  /* ¿ha cambiado algo de verdad en la página? (se descartan nuestras propias marcas y las escrituras que dejan el mismo valor) */
  function oursNode(n) { return isEl(n) && (n.classList.contains('bt-dot') || n.classList.contains('bt-tag') || n.id === 'bt-css'); }
  function cls(v) { return String(v || '').split(/\s+/).filter(function (x) { return x && x !== 'bt-ctl' && x !== 'bt-small'; }).sort().join(' '); }
  function changed(recs) {
    for (var i = 0; i < recs.length; i++) { var r = recs[i], k;
      if (r.type === 'attributes') { var nm = r.attributeName; if (nm === 'data-bt' || nm === 'data-bt-t') continue; var now = r.target.getAttribute(nm);
        if (nm === 'class') { if (cls(r.oldValue) === cls(now)) continue; return true; }
        if (nm === 'role' && r.target.hasAttribute('data-bt') && r.oldValue === null) continue;
        if (r.oldValue === now) continue; return true; }
      if (r.type === 'characterData') { if (r.oldValue === r.target.data) continue; return true; }
      if (r.type === 'childList') { for (k = 0; k < r.addedNodes.length; k++) if (!oursNode(r.addedNodes[k])) return true; for (k = 0; k < r.removedNodes.length; k++) if (!oursNode(r.removedNodes[k])) return true; }
    }
    return false;
  }

  /* ───────────────────────── oyentes ───────────────────────── */
  var lastTouch = false, lastDownAt = 0;
  d.addEventListener('pointerdown', function (e) {
    lastTouch = e.pointerType === 'touch' || e.pointerType === 'pen'; lastDownAt = Date.now();
    if (!lastTouch) return;
    var t = e.target; if (!isEl(t)) return;
    var a = actor(t); if (a) upgrade(a);                 /* antes de que termine el toque, ya es un control */
  }, { capture: true, passive: true });
  d.addEventListener('touchstart', function () { if (Date.now() - lastDownAt > 400) lastTouch = true; }, { capture: true, passive: true });
  d.addEventListener('mousedown', function () { if (Date.now() - lastDownAt > 400) lastTouch = false; }, { capture: true, passive: true });

  var delivering = false, WAIT = 60;
  d.addEventListener('click', function (e) {
    var t = e.target; if (!isEl(t)) return;
    if (delivering) { var c0 = t.closest(CTRL) || t.closest('[data-bt]'); if (c0) mark(c0); return; }   /* el clic que entregamos nosotros: no se cuenta dos veces */
    var viaTouch = lastTouch && Date.now() - lastDownAt < 1500;
    if (!viaTouch && !SHOW) return;
    S.taps++;
    var x = e.clientX, y = e.clientY;
    var c = t.closest(CTRL) || t.closest('[data-bt]');
    if (c) { mark(c); S.last = { to: label(c), fix: 0 }; note(x, y, 'ok', label(c)); return; }
    if (!viaTouch) { note(x, y, '', '—'); return; }
    var a = actor(t);
    if (a) { upgrade(a); mark(a); S.last = { to: label(a), fix: 0, upgraded: true }; note(x, y, 'ok', label(a)); return; }
    if (t.closest(SURFACE) || t.closest(TEXTY) || off(t) || pointerish(t)) { S.last = { to: '', fix: 0 }; note(x, y, '', '—'); return; }
    var n = nearest(x, y, t);
    if (!n) { S.last = { to: '', fix: 0 }; note(x, y, '', 'nada'); return; }
    /* Hay un botón a un paso. ¿Era para él? Solo si este toque no hace nada por sí mismo. No se le quita a nadie: se deja correr y,
       pasado un instante, si la página no ha cambiado (ni el foco, ni la dirección), se entrega al botón. La marca en el botón va YA,
       en el mismo clic: con ella Chrome no toma el toque por «sin efecto» y no abre «Tocar para buscar» sobre la palabra de al lado. */
    mark(n.el);
    var active0 = d.activeElement, href0 = location.href, focus0 = false, recs = [], mo = null; try { focus0 = d.hasFocus(); } catch (er) {}
    try { mo = new MutationObserver(function (list) { for (var i = 0; i < list.length; i++) recs.push(list[i]); }); mo.observe(d.documentElement, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true }); } catch (er) { mo = null; }
    S.last = { to: '', fix: 0, waiting: true };
    setTimeout(function () {
      try { if (mo) { var rest = mo.takeRecords(); for (var i = 0; i < rest.length; i++) recs.push(rest[i]); mo.disconnect(); } } catch (er) {}
      var act = d.activeElement, did = false;
      try { did = e.defaultPrevented || location.href !== href0 || (act !== active0 && !!act && act !== d.body && act !== d.documentElement) || (focus0 && !d.hasFocus()) || changed(recs); } catch (er) { did = true; }
      if (did || !mo || !d.contains(n.el) || disabled(n.el) || !visible(n.el)) { S.last = { to: '', fix: 0, own: did }; note(x, y, '', did ? 'el toque ya hizo algo' : 'nada'); return; }
      S.retargeted++; S.last = { to: label(n.el), fix: n.d }; note(x, y, 'fix', label(n.el) + ' (+' + n.d + ' px)');
      delivering = true; try { deliver(n.el); } finally { delivering = false; }
    }, WAIT);
  }, true);

  /* repaso en reposo: lo que declara onclick en el HTML y es un botón (no un bloque de texto ni un contenedor de página) se convierte ya */
  function idleUpgrade() { try { var list = d.querySelectorAll('[onclick]:not(button):not(a):not(input):not(select):not(textarea):not(label):not(summary):not([role]):not([data-bt])'); var big = w.innerWidth * w.innerHeight * 0.6; for (var i = 0; i < list.length && i < 600; i++) { var el = list[i]; if (off(el) || el.closest(CTRL) || !buttonLike(el)) continue; var r = el.getBoundingClientRect(); if (r.width * r.height > big) continue; upgrade(el); } } catch (e) {} }
  var ric = w.requestIdleCallback || function (f) { return setTimeout(f, 300); };
  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', function () { ric(idleUpgrade); }); else ric(idleUpgrade);
  w.addEventListener('load', function () { setTimeout(function () { ric(idleUpgrade); }, 2500); });

  /* ───────────────────────── modo «ver toques» ───────────────────────── */
  var SHOW = false;
  function note(x, y, kind, text) {
    if (!SHOW) return;
    try { var dot = d.createElement('i'); dot.className = 'bt-dot ' + (kind || ''); dot.style.left = x + 'px'; dot.style.top = y + 'px'; d.body.appendChild(dot); setTimeout(function () { dot.remove(); }, 1700);
      var tag = d.createElement('i'); tag.className = 'bt-tag'; tag.style.left = Math.min(w.innerWidth - 20, Math.max(20, x)) + 'px'; tag.style.top = Math.max(40, y) + 'px'; tag.textContent = (kind === 'fix' ? '↪ ' : kind === 'ok' ? '✓ ' : '· ') + text; d.body.appendChild(tag); setTimeout(function () { tag.remove(); }, 2300); } catch (e) {}
  }
  function paintSmall() { try { var list = d.querySelectorAll(CTRL + ',[data-bt]'); for (var i = 0; i < list.length; i++) { var r = list[i].getBoundingClientRect(); list[i].classList.toggle('bt-small', r.width > 1 && r.height > 1 && (r.width < 44 || r.height < 44)); } } catch (e) {} }
  function show(on) { SHOW = !!on; d.documentElement.classList.toggle('bt-show', SHOW); if (SHOW) { paintSmall(); setTimeout(paintSmall, 1500); } }
  try { if (/[?&]toques=1\b/.test(location.search)) { if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', function () { show(true); }); else show(true); } } catch (e) {}

  /* ───────────────────────── inventario (Diagnóstico y bancos) ───────────────────────── */
  function scan(root) {
    root = root || d.body; var out = { controls: 0, small: [], covered: [], fake: [], fakeCount: 0 };
    /* la parte de verdad visible de un elemento: su caja recortada por la pantalla y por cada zona con desplazamiento que lo contiene
       (una fila que queda fuera de su lista no está «tapada»: sencillamente no se ve). null si no se ve nada o es transparente. */
    var vis = function (el) { var r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return null; var cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') return null;
      var L = Math.max(0, r.left), T2 = Math.max(0, r.top), Rr = Math.min(w.innerWidth, r.right), Bb = Math.min(w.innerHeight, r.bottom);
      for (var p = el; p && p !== d.body && p !== d.documentElement; p = p.parentElement) { var ps = p === el ? cs : getComputedStyle(p); if (+ps.opacity === 0) return null; if (p !== el && /(hidden|auto|scroll|clip)/.test(ps.overflowX + ps.overflowY)) { var pr = p.getBoundingClientRect(); L = Math.max(L, pr.left); T2 = Math.max(T2, pr.top); Rr = Math.min(Rr, pr.right); Bb = Math.min(Bb, pr.bottom); } }
      if (Rr - L < 4 || Bb - T2 < 4) return null; return { left: L, top: T2, right: Rr, bottom: Bb, width: Rr - L, height: Bb - T2, fullW: r.width, fullH: r.height }; };
    /* lo que tapa «a propósito» no es un defecto: el fondo de un diálogo o de un menú abierto, un aviso pasajero, o una barra fija o
       pegajosa bajo la que el contenido se desplaza */
    var expected = function (h, el) { if (h.closest('.sk-dim,.sk-toasts,.sk-toast,.sk-menu,.sk-pop,dialog,[role="dialog"],[aria-modal="true"],.modal,.toast,.byui-back,.bp-back,.bp-pop,.bt-dot,.bt-tag')) return true; for (var p = h; p && p !== d.body && p !== d.documentElement; p = p.parentElement) { if (p.contains(el)) return false; var pos = getComputedStyle(p).position; if (pos === 'fixed' || pos === 'sticky') return true; } return false; };
    var name = function (el) { return (el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '')).slice(0, 70); };
    var list = root.querySelectorAll(CTRL + ',[data-bt]');
    for (var i = 0; i < list.length; i++) { var el = list[i], r = vis(el); if (!r || disabled(el)) continue; out.controls++;
      if ((/^(BUTTON|A|SUMMARY)$/.test(el.tagName) || el.hasAttribute('role')) && (r.fullW < 44 || r.fullH < 44) && out.small.length < 60) out.small.push({ el: name(el), t: label(el), w: Math.round(r.fullW), h: Math.round(r.fullH) });
      var bad = 0, by = '';
      for (var fy = 0.2; fy < 0.9; fy += 0.3) for (var fx = 0.2; fx < 0.9; fx += 0.3) { var x = r.left + r.width * fx, y = r.top + r.height * fy; if (x < 0 || y < 0 || x >= w.innerWidth || y >= w.innerHeight) continue; var h = d.elementFromPoint(x, y); if (h && h !== el && !el.contains(h) && !h.contains(el) && !expected(h, el)) { bad++; by = name(h); } }
      if (bad && out.covered.length < 60) out.covered.push({ el: name(el), t: label(el), bad: bad + '/9', by: by }); }
    var all = root.querySelectorAll('*'), seen = {};
    for (var j = 0; j < all.length && j < 6000; j++) { var e2 = all[j]; if (e2.closest(CTRL) || e2.hasAttribute('data-bt') || e2.closest('[data-bt]')) continue; if (cursorOf(e2) !== 'pointer' && !e2.hasAttribute('onclick')) continue; var p = e2.parentElement; if (p && p !== root && !p.closest(CTRL) && cursorOf(p) === 'pointer') continue; if (!vis(e2)) continue; out.fakeCount++; var k = name(e2); if (seen[k]) continue; seen[k] = 1; if (out.fake.length < 60) out.fake.push({ el: k, t: label(e2) }); }
    return out;
  }

  w.BytgonTouch = { version: V, coarse: COARSE, get radius() { return T.radius; }, set radius(v) { T.radius = Math.max(0, Math.min(24, Number(v) || 0)); }, show: show, stats: function () { return { taps: S.taps, upgraded: S.upgraded, retargeted: S.retargeted, last: S.last }; }, scan: scan, _actor: actor, _nearest: nearest, _upgrade: upgrade };
})();
