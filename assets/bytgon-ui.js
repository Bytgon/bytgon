/* assets/bytgon-ui.js — 🐲 Bytgon · v200 · CAPA DE INTERFAZ ADAPTABLE DEL PANEL (admin.html)
 * ============================================================================================================
 * Encargo del 5-nov-2026: «los botones y las ventanas a veces se pisan o se bloquean; cuando no hay espacio para más todo
 * se organice; en móvil todo debe verse y funcionar como una app; textos de cada función ordenados y desplegables».
 * Qué hace (todo aditivo, sin tocar la lógica del chat; acorazado con try/catch):
 *   · BARRAS CON DESBORDAMIENTO INTELIGENTE (priority+): la barra superior del chat y la fila de botones del compositor miden
 *     el espacio real; lo que no cabe pasa a un menú «⋯» (desplegable en escritorio, hoja inferior en el teléfono) con nombre,
 *     icono y explicación de una línea por acción. Prioridades: Actividad y Nueva se quedan hasta el final; Micrófono y
 *     Enviar siempre visibles. Los botones originales siguen vivos (ocultos): el menú los pulsa por ti.
 *   · TELÉFONO (≤700 px): compositor de UNA fila [+] [texto] [micro] [enviar]; el «+» abre la hoja con el resto (adjuntar,
 *     buscar, documento, contexto, escritorio, PC…). Marcador de posición corto. Aviso «Conecta un proveedor» compacto con
 *     botón Configurar que abre el apartado Proveedor de IA.
 *   · CAJÓN LATERAL (≤1180 px): ✕ en su cabecera, deslizar hacia la izquierda cierra, Esc cierra; «Volver al panel» deja de
 *     ser el primer botón del cajón (sacaba del chat sin querer) y vive en el menú ⋯ de la barra con su nombre.
 *   · TEXTOS LARGOS del sidebar (keys, esfuerzo, Génesis…) plegados tras «ⓘ … más»: la primera frase a la vista.
 *   · <html data-byui="phone|tablet|desktop"> para el CSS; todo se recalcula al cambiar el tamaño y cuando el panel repinta.
 * API: window.BytgonUI { V, mode(), refresh(), openMenu(items, anchor, opts), closeMenu(), FN }
 * Estilos: assets/bytgon-ui.css (cargada la última en admin.html). */
(function () {
  'use strict';
  if (window.BytgonUI) return;
  var V = '200';
  function q(s, r) { try { return (r || document).querySelector(s); } catch (e) { return null; } }
  function qa(s, r) { try { return Array.prototype.slice.call((r || document).querySelectorAll(s)); } catch (e) { return []; } }
  function ic(name, cls) { try { return window.BytgonEmoji && BytgonEmoji.svg ? BytgonEmoji.svg(name, cls) : ''; } catch (e) { return ''; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function phone() { return window.innerWidth <= 700; }
  function narrow() { return window.innerWidth <= 1180; }
  function touch() { try { return window.matchMedia('(hover:none) and (pointer:coarse)').matches; } catch (e) { return false; } }
  function mode() { var m = phone() ? 'phone' : (narrow() ? 'tablet' : 'desktop'); try { if (document.documentElement.dataset.byui !== m) document.documentElement.dataset.byui = m; } catch (e) {} return m; }

  /* ───────── diccionario de funciones: nombre · explicación · icono (coherente con los title del panel) ───────── */
  var FN = {
    laToggleTop:  { l: 'Actividad del agente', d: 'Lo que ve y hace, paso a paso y en vivo', i: 'activity', toggle: 1 },
    aiNew:        { l: 'Nueva conversación', d: 'Guarda la actual y empieza otra en blanco', i: 'message-square-plus' },
    gridBadgeChat:{ l: 'Bytgons conectados', d: 'Tu Grid de cómputo compartido', i: 'network' },
    aiToolsToggle:{ l: 'Pasos del agente', d: 'Mostrar u ocultar las herramientas usadas en el chat', i: 'footprints', toggle: 1 },
    clSaveState:  { l: 'Estado del guardado', d: 'Si la conversación está a salvo en tu central', i: 'save' },
    aiSaveCentral:{ l: 'Guardar en la central', d: 'Copia completa (mensajes + actividad), reabrible', i: 'save' },
    aiDownload:   { l: 'Descargar conversación', d: 'Un .json y un .md en tu dispositivo', i: 'download' },
    aiDownloadLogs:{ l: 'Descargar la actividad', d: 'Solo los pasos del agente (.json)', i: 'file-down' },
    aiClear:      { l: 'Limpiar el chat', d: 'Vacía la conversación en pantalla', i: 'eraser' },
    aiExitChat:   { l: 'Inicio', d: 'Buscador, escritorio y tus labs', i: 'home' },   /* v216: «salir del chat» lleva al Inicio */
    ctFold:       { l: 'Plegar la barra', d: 'Queda una pestaña arriba para volver a abrirla', i: 'chevron-up' },
    ccAttach:     { l: 'Adjuntar archivo', d: 'Imagen, PDF, CSV, vídeo… para el agente', i: 'paperclip' },
    ccMic:        { l: 'Hablar', d: 'Voz a texto con el micrófono', i: 'mic' },
    ccExpand:     { l: 'Modo documento', d: 'Escribe a tus anchas · Ctrl+Enter envía', i: 'maximize-2' },
    ccSearch:     { l: 'Buscar en la central', d: 'Archivos de tu VPS (Ctrl+K); arrastra uno al mensaje', i: 'search' },
    ccCtx:        { l: 'Contexto de la respuesta', d: 'Qué entra en cada petición y cuánto pesa', i: 'lightbulb' },
    adkToggle:    { l: 'Escritorio de ventanas', d: 'Ventanas libres (activo) o modo clásico', i: 'app-window', toggle: 1 },
    ccPcCtrl:     { l: 'Control del PC', d: 'Apps, ratón y teclado por el Puente Local', i: 'mouse-pointer-click' },
    ccPcRelay:    { l: 'Control remoto', d: 'Maneja el PC de casa desde aquí', i: 'radio-tower' },
    ccPcFolder:   { l: 'Carpetas del PC', d: 'El agente lee y escribe en tus carpetas', i: 'folder' }
  };
  var PRIO_TOP = { laToggleTop: 10, aiNew: 9, gridBadgeChat: 8, aiToolsToggle: 7, clSaveState: 6, aiSaveCentral: 5, aiDownload: 4, aiDownloadLogs: 3, aiClear: 2, aiExitChat: 1, ctFold: 0 };
  var PRIO_CC = { ccAttach: 9, ccSearch: 8, ccExpand: 7, ccCtx: 6, adkToggle: 5, ccPcFolder: 4, ccPcCtrl: 3, ccPcRelay: 2 };
  function meta(btn) {
    var m = FN[btn.id] || {}; var t = String(btn.getAttribute('title') || btn.getAttribute('aria-label') || btn.textContent || '').replace(/\s+/g, ' ').trim();
    var l = m.l || t.split(/[.(—·:]/)[0].trim() || btn.id || 'Acción'; var d = m.d || (t.length > l.length + 3 ? t.slice(l.length).replace(/^[\s.—·:(-]+/, '').replace(/\)$/, '').slice(0, 90) : '');
    var i = m.i || (btn.querySelector('[data-bi]') || {}).getAttribute && btn.querySelector('[data-bi]').getAttribute('data-bi') || 'circle-dot';
    var on = false; try { if (m.toggle) on = btn.classList.contains('on') || btn.getAttribute('aria-pressed') === 'true'; if (btn.id === 'laToggleTop') { var sh = q('.chat-shell'); on = !!(sh && !sh.classList.contains('la-closed')); } } catch (e) {}
    return { l: l, d: d, i: i, on: on };
  }
  function visible(el) { try { if (!el || el.hasAttribute('data-byui-hidden')) return false; var cs = getComputedStyle(el); return cs.display !== 'none' && cs.visibility !== 'hidden'; } catch (e) { return false; } }
  function nativeHidden(el) { try { if (el.hasAttribute('data-byui-hidden')) return false; return getComputedStyle(el).display === 'none'; } catch (e) { return true; } }

  /* ───────── menú: desplegable (escritorio) o hoja inferior (teléfono) ───────── */
  var M = { el: null, back: null, anchor: null };
  function closeMenu() { if (M.el) { try { M.el.remove(); } catch (e) {} } if (M.back) { try { M.back.remove(); } catch (e) {} } M.el = M.back = null; var a = M.anchor; M.anchor = null; if (a) { try { a.setAttribute('aria-expanded', 'false'); } catch (e) {} } document.removeEventListener('keydown', onMenuKey, true); window.removeEventListener('resize', closeMenu); }
  function onMenuKey(e) { if (!M.el) return; if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeMenu(); var a = M.anchor; return; } if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { var its = qa('.byui-mi', M.el); if (!its.length) return; var i = its.indexOf(document.activeElement); i = e.key === 'ArrowDown' ? Math.min(its.length - 1, i + 1) : Math.max(0, i - 1); its[i].focus(); e.preventDefault(); } }
  /* items: [{ l, d, i, on, danger, run }] · opts: { title, sheet } */
  function openMenu(items, anchor, opts) {
    closeMenu(); opts = opts || {}; var sheet = opts.sheet != null ? !!opts.sheet : phone();
    var back = document.createElement('div'); back.className = 'byui-back' + (sheet ? ' byui-dim' : ''); back.addEventListener('click', closeMenu); back.addEventListener('touchmove', function (e) { e.preventDefault(); }, { passive: false }); document.body.appendChild(back);
    var el = document.createElement('div'); el.className = 'byui-menu' + (sheet ? ' byui-sheet' : ''); el.setAttribute('role', 'menu'); el.setAttribute('aria-label', opts.title || 'Más acciones');
    var html = sheet ? '<div class="byui-grab" aria-hidden="true"></div>' : ''; if (opts.title) html += '<div class="byui-mh">' + esc(opts.title) + '</div>';
    items.forEach(function (it, n) { html += '<button type="button" class="byui-mi' + (it.on ? ' on' : '') + (it.danger ? ' byui-danger' : '') + '" role="menuitem" data-n="' + n + '"><span class="byui-ic" aria-hidden="true">' + ic(it.i || 'circle-dot') + '</span><span class="byui-t"><b>' + esc(it.l) + '</b>' + (it.d ? '<small>' + esc(it.d) + '</small>' : '') + '</span><span class="byui-on" aria-hidden="true"></span></button>'; });
    el.innerHTML = (window.BytgonEmoji && BytgonEmoji.html) ? BytgonEmoji.html(html) : html;
    el.addEventListener('click', function (e) { var b = e.target.closest('.byui-mi'); if (!b) return; e.preventDefault(); e.stopPropagation(); var it = items[Number(b.dataset.n)]; closeMenu(); try { it && it.run && it.run(); } catch (err) {} });
    document.body.appendChild(el); M.el = el; M.back = back; M.anchor = anchor || null;
    if (anchor) { try { anchor.setAttribute('aria-expanded', 'true'); } catch (e) {} }
    if (!sheet) { var r = anchor ? anchor.getBoundingClientRect() : { left: 20, right: 60, top: 40, bottom: 76 }; var w = el.offsetWidth || 280, h = el.offsetHeight || 200; var left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8); var top = r.bottom + 6; if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6); if (top + h > window.innerHeight - 8) { top = 8; el.style.maxHeight = (window.innerHeight - 16) + 'px'; } el.style.left = left + 'px'; el.style.top = top + 'px'; }
    document.addEventListener('keydown', onMenuKey, true); setTimeout(function () { window.addEventListener('resize', closeMenu); }, 50);
    var first = q('.byui-mi', el); if (first && !touch()) { try { first.focus({ preventScroll: true }); } catch (e) {} }
    return el;
  }

  /* ───────── barra superior: priority+ ───────── */
  function ensureMoreTop(acts) {
    var b = q('#byuiMoreTop', acts); if (b) return b;
    b = document.createElement('button'); b.type = 'button'; b.className = 'ct-btn byui-more'; b.id = 'byuiMoreTop'; b.title = 'Más acciones'; b.setAttribute('aria-label', 'Más acciones'); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = '<span class="bfi bfi-ln" aria-hidden="true" data-bi="ellipsis">' + ic('ellipsis') + '</span>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (M.el && M.anchor === b) { closeMenu(); return; } openMenu(hiddenItems(acts, '.ct-btn'), b, { title: 'Chat', sheet: phone() }); });
    acts.appendChild(b); return b;
  }
  function hiddenItems(container, sel) {
    var out = []; qa(sel, container).forEach(function (btn) { if (btn.classList.contains('byui-more') || !btn.hasAttribute('data-byui-hidden')) return; var m = meta(btn); out.push({ l: m.l, d: m.d, i: m.i, on: m.on, run: function () { try { btn.click(); } catch (e) {} } }); });
    return out;
  }
  function width(el) { try { return Math.ceil(el.getBoundingClientRect().width); } catch (e) { return 0; } }
  function fitTopbar() {
    var bar = q('.chat-topbar'); if (!bar) return; var acts = q('.ct-actions', bar); if (!acts) return;
    var btns = qa(':scope > .ct-btn', acts).filter(function (b) { return !b.classList.contains('byui-more'); });
    if (!btns.length) return;
    var more = ensureMoreTop(acts);
    /* v278 · si nada ha cambiado (mismo ancho, mismos botones, lo escondido sigue escondido) NO se toca el DOM. Un repaso entero, como
       mucho cada 1,5 s (por si un botón escondido por nosotros dejó de existir para la página). */
    var sig0 = function () { return bar.clientWidth + '|' + btns.length + '|' + btns.map(function (b) { return nativeHidden(b) ? 0 : 1; }).join(''); };
    if (acts.__byuiDone && acts.__byuiSig0 === sig0() && Date.now() - (acts.__byuiAt || 0) < 1500 && btns.every(function (b) { return b.hasAttribute('data-byui-hidden') === (acts.__byuiDone.indexOf(b) >= 0); }) && more.hasAttribute('data-byui-hidden') === !acts.__byuiDone.length) { laTop(); return; }
    acts.__byuiAt = Date.now();
    btns.forEach(function (b) { b.removeAttribute('data-byui-hidden'); }); more.setAttribute('data-byui-hidden', '1');
    var sig = bar.clientWidth + '|' + btns.length + '|' + btns.map(function (b) { return nativeHidden(b) ? 0 : 1; }).join('');
    if (acts.__byuiSig === sig && acts.__byuiDone) { acts.__byuiDone.forEach(function (b) { if (b.isConnected) b.setAttribute('data-byui-hidden', '1'); }); if (acts.__byuiDone.length) more.removeAttribute('data-byui-hidden'); acts.__byuiSig0 = sig0(); laTop(); return; }
    var id = q('.ct-id', bar), toggle = q('.cs-mobile-toggle', bar);
    var cs = getComputedStyle(bar); var pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0); var gap = parseFloat(cs.columnGap || cs.gap) || 10;
    var titleMin = Math.min(id ? Math.max(120, Math.min(width(id), 260)) : 120, Math.round(window.innerWidth * 0.36));
    var fixed = pad + titleMin + gap + (toggle && visible(toggle) ? width(toggle) + gap : 0) + 8;
    var budget = bar.clientWidth - fixed;
    var live = btns.filter(function (b) { return !nativeHidden(b); }); var agap = parseFloat(getComputedStyle(acts).columnGap || getComputedStyle(acts).gap) || 2;
    function total(list) { var t = 0; list.forEach(function (b) { t += width(b) + agap; }); return t; }
    var kept = live.slice(); var hidden = [];
    var order = live.slice().sort(function (a, b) { return (PRIO_TOP[a.id] != null ? PRIO_TOP[a.id] : 5) - (PRIO_TOP[b.id] != null ? PRIO_TOP[b.id] : 5); });
    var need = total(kept); var moreW = 38;
    var guard = 20;
    while (need > budget && order.length && guard--) { var victim = order.shift(); hidden.push(victim); kept = kept.filter(function (b) { return b !== victim; }); need = total(kept) + moreW; }
    hidden.forEach(function (b) { b.setAttribute('data-byui-hidden', '1'); });
    if (hidden.length) more.removeAttribute('data-byui-hidden'); else more.setAttribute('data-byui-hidden', '1');
    acts.__byuiSig = sig; acts.__byuiDone = hidden; acts.__byuiSig0 = sig0();
    laTop();
  }
  /* la pastilla flotante «Actividad» sobra cuando el botón de la barra está a la vista */
  function laTop() { try { var b = q('#laToggleTop'); document.body.classList.toggle('byui-la-top', !!(b && visible(b) && !nativeHidden(b))); } catch (e) {} }

  /* ───────── compositor: una fila en el teléfono · ⋯ cuando no caben en escritorio ───────── */
  function ensurePlus(row) {
    var b = q('#byuiPlus', row); if (b) return b;
    b = document.createElement('button'); b.type = 'button'; b.className = 'cc-btn byui-plus'; b.id = 'byuiPlus'; b.title = 'Más opciones del mensaje'; b.setAttribute('aria-label', 'Más opciones del mensaje'); b.setAttribute('aria-haspopup', 'menu'); b.setAttribute('aria-expanded', 'false');
    b.innerHTML = '<span class="bfi bfi-ln" style="font-size:1.85em" aria-hidden="true" data-bi="plus">' + ic('plus') + '</span>';
    b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (M.el && M.anchor === b) { closeMenu(); return; } openMenu(hiddenItems(row, '.cc-btn'), b, { title: 'Mensaje', sheet: phone() }); });
    row.insertBefore(b, row.firstChild); return b;
  }
  function fitComposer() {
    var row = q('.chat-composer .cc-row'); if (!row || document.body.classList.contains('cc-doc')) return; /* el modo documento lo organiza admin-desk (barra superior + ➕) */
    var btns = qa(':scope > .cc-btn', row).filter(function (b) { return !b.classList.contains('byui-plus') && !b.classList.contains('send') && b.id !== 'ccMic'; });
    var plus = ensurePlus(row); var ph = phone();
    plus.classList.toggle('byui-main', ph); var pi = q('[data-bi]', plus); if (pi) { var want = ph ? 'plus' : 'ellipsis'; if (pi.getAttribute('data-bi') !== want) { pi.setAttribute('data-bi', want); pi.innerHTML = ic(want); } }
    /* v278 · lo mismo que en la barra: sin cambios, no se toca el DOM */
    var sigC = function () { return (ph ? 'p' : 'd') + row.clientWidth + '|' + btns.length + '|' + btns.map(function (b) { return nativeHidden(b) ? 0 : 1; }).join('') + '|' + qa(':scope > .cc-btn', row).length; };
    if (row.__byuiDone && row.__byuiSig0 === sigC() && Date.now() - (row.__byuiAt || 0) < 1500 && btns.every(function (b) { return b.hasAttribute('data-byui-hidden') === (row.__byuiDone.indexOf(b) >= 0); }) && plus.hasAttribute('data-byui-hidden') === !(ph || row.__byuiDone.length)) return;
    row.__byuiAt = Date.now();
    btns.forEach(function (b) { b.removeAttribute('data-byui-hidden'); });
    if (ph) { var hp = []; btns.forEach(function (b) { if (!nativeHidden(b)) { b.setAttribute('data-byui-hidden', '1'); hp.push(b); } }); plus.removeAttribute('data-byui-hidden'); row.__byuiSig = 'phone'; row.__byuiDone = hp; row.__byuiSig0 = sigC(); return; }
    var live = btns.filter(function (b) { return !nativeHidden(b); }); var others = qa(':scope > .cc-btn', row).filter(function (b) { return (b.classList.contains('send') || b.id === 'ccMic') && !nativeHidden(b); });
    var sig = row.clientWidth + '|' + live.length + '|' + others.length;
    if (row.__byuiSig === sig && row.__byuiDone) { row.__byuiDone.forEach(function (b) { if (b.isConnected) b.setAttribute('data-byui-hidden', '1'); }); if (row.__byuiDone.length) plus.removeAttribute('data-byui-hidden'); else plus.setAttribute('data-byui-hidden', '1'); row.__byuiSig0 = sigC(); return; }
    plus.setAttribute('data-byui-hidden', '1');
    var gap = parseFloat(getComputedStyle(row).columnGap || getComputedStyle(row).gap) || 8;
    function total(list) { var t = 0; list.forEach(function (b) { t += width(b) + gap; }); return t; }
    var budget = row.clientWidth - 4; var kept = live.slice(); var hidden = []; var base = total(others);
    var order = live.slice().sort(function (a, b) { return (PRIO_CC[a.id] != null ? PRIO_CC[a.id] : 5) - (PRIO_CC[b.id] != null ? PRIO_CC[b.id] : 5); });
    var need = base + total(kept); var guard = 20;
    while (need > budget && order.length && guard--) { var v = order.shift(); hidden.push(v); kept = kept.filter(function (b) { return b !== v; }); need = base + total(kept) + 48; }
    hidden.forEach(function (b) { b.setAttribute('data-byui-hidden', '1'); });
    if (hidden.length) plus.removeAttribute('data-byui-hidden'); else plus.setAttribute('data-byui-hidden', '1');
    row.__byuiSig = sig; row.__byuiDone = hidden; row.__byuiSig0 = sigC();
  }
  function placeholder() {
    var ta = q('#aiText'); if (!ta) return; var ph = (window.BytgonI18n ? window.BytgonI18n.origAttr(ta, 'placeholder') : ta.getAttribute('placeholder')); if (!ta.__byuiPh) ta.__byuiPh = ph || '';   /* v255 */
    var want = phone() ? 'Escribe o habla…' : ta.__byuiPh;
    if (ph !== want) { ta.setAttribute('placeholder', want); grow(ta); }   /* v255 */
    else if (phone() && !ta.value && parseFloat(ta.style.height) > 72) grow(ta); /* el autocrecimiento midió el marcador largo de 3 líneas */
  }
  function grow(ta) { try { if (ta.value) return; ta.style.height = 'auto'; var max = Math.max(72, Math.min(160, Math.floor((window.visualViewport && window.visualViewport.height || window.innerHeight || 600) * 0.22))); ta.style.height = Math.min(ta.scrollHeight, max) + 'px'; } catch (e) {} }

  /* ───────── cajón lateral: ✕, deslizar, Esc ───────── */
  function closeDrawer() { var sh = q('.chat-shell'); if (sh) sh.classList.remove('mobile-open'); }
  function openProviderSection() {
    try { var sh = q('.chat-shell'); if (sh && narrow()) sh.classList.add('mobile-open'); } catch (e) {}
    try { if (window.BytgonSidebar && BytgonSidebar.set) BytgonSidebar.set('csProviderSection', true); else { var s = q('#csProviderSection'); if (s) s.classList.remove('collapsed'); } } catch (e) {}
    setTimeout(function () { try { var s = q('#csProviderSection'); if (s) s.scrollIntoView({ behavior: 'smooth', block: 'start' }); var t = q('.bp-trig[data-kind="provider"]'); if (t && !touch()) t.focus({ preventScroll: true }); } catch (e) {} }, 60);
  }
  function ensureDrawer() {
    var head = q('.chat-shell > .chat-side .cs-head'); if (head && !q('.byui-csclose', head)) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'byui-csclose'; b.title = 'Cerrar el panel'; b.setAttribute('aria-label', 'Cerrar el panel'); b.innerHTML = ic('x');
      b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); closeDrawer(); }); head.appendChild(b);
    }
    var side = q('.chat-shell > .chat-side'); if (side && !side.__byuiSw) { side.__byuiSw = 1; var sx = 0, sy = 0, on = false;
      /* eventos touch (no pointer): el navegador cancela el puntero en cuanto decide que el gesto es un desplazamiento, pero los touch siguen llegando */
      side.addEventListener('touchstart', function (e) { if (!narrow()) return; var t = e.touches && e.touches[0]; if (!t) return; if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable],.adk-float')) { on = false; return; } sx = t.clientX; sy = t.clientY; on = true; }, { passive: true });
      side.addEventListener('touchmove', function (e) { if (!on) return; var t = e.touches && e.touches[0]; if (!t) return; var dx = t.clientX - sx, dy = t.clientY - sy; if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(dx)) { on = false; return; } if (dx < -72 && Math.abs(dy) < 60) { on = false; closeDrawer(); } }, { passive: true });
      side.addEventListener('touchend', function () { on = false; }, { passive: true }); side.addEventListener('touchcancel', function () { on = false; }, { passive: true });
    }
  }
  document.addEventListener('keydown', function (e) { try { if (e.key !== 'Escape') return; var sh = q('.chat-shell'); if (sh && sh.classList.contains('mobile-open') && narrow()) { sh.classList.remove('mobile-open'); } } catch (err) {} });

  /* ───────── aviso «Conecta un proveedor»: compacto + Configurar ───────── */
  function notice() {
    var d = q('#ccNoProvider'); if (!d || d.__byui) return; d.__byui = 1;
    try { var spans = qa(':scope > span', d); var long = spans[1] || null; if (long) long.classList.add('byui-notice-long');
      var sh = document.createElement('span'); sh.className = 'byui-notice-short'; sh.innerHTML = '<b>Conecta un proveedor de IA</b> para chatear.'; d.insertBefore(sh, long || d.firstChild);
      var ok = q('#ccNoProviderOk', d); var cfg = document.createElement('button'); cfg.type = 'button'; cfg.className = 'btn byui-notice-cfg'; cfg.textContent = 'Configurar'; cfg.title = 'Abrir Proveedor de IA: elige proveedor y pega tu key'; cfg.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openProviderSection(); }); d.insertBefore(cfg, ok || null);
      if (ok) { ok.title = 'Ocultar este aviso en esta sesión'; ok.setAttribute('aria-label', 'Ocultar este aviso'); }
    } catch (e) {}
  }

  /* ───────── textos largos del sidebar → ⓘ primera frase… más ───────── */
  function firstSentence(t) { var m = t.match(/^(.{20,}?[.;:!?])(\s|$)/); var f = m ? m[1] : t; if (f.length > 84) f = f.slice(0, 82).replace(/\s+\S*$/, '') + '…'; return f; }
  function foldHelp() {
    var body = q('.chat-shell > .chat-side .cs-body'); if (!body) return;
    qa('.bk-dim, .cs-help', body).forEach(function (el) {
      try {
        if (el.__byuiF || el.id || el.closest('details.byui-help') || el.closest('.bk-key') || el.closest('.adk-float')) return;
        if (el.querySelector('input,select,textarea,button')) return;
        var t = ((window.BytgonI18n ? window.BytgonI18n.orig(el) : el.textContent) || '').replace(/\s+/g, ' ').trim(); if (t.length < 120) return;   /* v255 */
        el.__byuiF = 1; var det = document.createElement('details'); det.className = 'byui-help';
        var sum = document.createElement('summary'); sum.innerHTML = '<span class="byui-hic" aria-hidden="true">' + ic('info') + '</span><span class="byui-hs">' + esc(firstSentence(t)) + '</span><span class="byui-hmore">más</span>';
        var bd = document.createElement('div'); bd.className = 'byui-hb';
        el.parentNode.insertBefore(det, el); det.appendChild(sum); det.appendChild(bd); bd.appendChild(el);
        det.addEventListener('toggle', function () { try { sum.querySelector('.byui-hs').textContent = det.open ? '' : firstSentence(((window.BytgonI18n ? window.BytgonI18n.orig(el) : el.textContent) || '').replace(/\s+/g, ' ').trim()); } catch (e) {} });   /* v255 */
      } catch (e) {}
    });
  }

  /* ───────── vigilancia ───────── */
  var raf = 0, t2 = null;
  function tick() { try { mode(); } catch (e) {} try { fitTopbar(); } catch (e) {} try { fitComposer(); } catch (e) {} try { placeholder(); } catch (e) {} try { ensureDrawer(); } catch (e) {} try { notice(); } catch (e) {} try { foldHelp(); } catch (e) {} }
  function queue() { if (raf) return; raf = requestAnimationFrame(function () { raf = 0; tick(); }); }
  function boot() {
    tick();
    /* v216 · antes cada cambio del DOM APLAZABA la pasada (clearTimeout): mientras el panel se montaba —cambios continuos durante 2–3 s—
       no llegaba nunca, y la barra, el compositor y el aviso de proveedor se recolocaban a los 3–4 s (un segundo «salto» al entrar).
       Ahora la primera pasada llega pronto y, mientras siga habiendo cambios, hay como mucho una cada 120 ms. */
    var soon = function (ms) { if (t2) return; t2 = setTimeout(function () { t2 = null; queue(); }, ms); };
    try { new MutationObserver(function () { soon(120); }).observe(document.body, { childList: true, subtree: true }); } catch (e) {}
    try { new MutationObserver(function () { soon(40); }).observe(document.body, { attributes: true, attributeFilter: ['class'] }); } catch (e) {}
    window.addEventListener('resize', function () { closeMenu(); clearTimeout(t2); t2 = setTimeout(function () { t2 = null; var a = q('.chat-topbar .ct-actions'), r = q('.chat-composer .cc-row'); if (a) a.__byuiSig = ''; if (r) r.__byuiSig = ''; tick(); }, 90); });
    window.addEventListener('orientationchange', function () { setTimeout(tick, 200); });
    setInterval(function () { try { var a = q('.chat-topbar .ct-actions'), r = q('.chat-composer .cc-row'); if (a && a.clientWidth && a.__byuiSig && a.__byuiSig.split('|')[0] !== String(q('.chat-topbar').clientWidth)) a.__byuiSig = ''; if (r && r.__byuiSig && r.__byuiSig !== 'phone' && r.__byuiSig.split('|')[0] !== String(r.clientWidth)) r.__byuiSig = ''; } catch (e) {} queue(); }, 2000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  window.BytgonUI = { V: V, mode: mode, refresh: tick, openMenu: openMenu, closeMenu: closeMenu, openProviderSection: openProviderSection, closeDrawer: closeDrawer, FN: FN };
})();
