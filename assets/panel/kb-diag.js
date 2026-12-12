/* assets/panel/kb-diag.js — v265 · LECTOR DE TOQUES Y PANTALLA del chat. Solo se carga con ?toques=1 (lo pide el guion de la v265 de
 * admin.html); en uso normal no existe.
 * Para qué: en un teléfono, tras abrir el teclado, los botones podían quedar «descolocados» (había que tocar más arriba). Desde aquí no
 * se puede ver el aparato de nadie, así que este lector lo cuenta: enseña los números del viewport (alto de la página, viewport visual
 * y su desplazamiento, unidades dvh/svh/lvh, márgenes seguros, dónde está el chat), apunta cada toque (dónde dice el navegador que cayó,
 * en la pantalla y en la página, y qué había debajo) y pinta dos marcas en el punto del toque: una ROJA puesta como contenido de la
 * página y una AZUL clavada al viewport. Si una marca no sale bajo el dedo, esa forma de colocar es la que el navegador descoloca.
 * «Copiar informe» deja todo en el portapapeles para pegarlo en un mensaje. No envía nada a ningún sitio.
 */
(function () {
  'use strict';
  if (window.__kbDiag) return; window.__kbDiag = true;
  var d = document, w = window, de = d.documentElement, vv = w.visualViewport || null;
  var TAPS = [], MAX = 14, box = null, out = null, base = null, oculto = false, last = null, raton = '';
  var r1 = function (n) { return Math.round(n * 10) / 10; };
  function px(len) { try { var e = d.createElement('div'); e.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;top:0;left:0;width:0;height:' + len; de.appendChild(e); var h = e.getBoundingClientRect().height; e.remove(); return r1(h); } catch (_) { return '?'; } }
  function nom1(e) { if (!e || !e.tagName) return '-'; var s = e.tagName.toLowerCase(); if (e.id) s += '#' + e.id; else if (typeof e.className === 'string' && e.className.trim()) s += '.' + e.className.trim().split(/\s+/).slice(0, 2).join('.'); return s.slice(0, 44); }
  /* lo tocado y, si está dentro de un control (botón, enlace, campo), cuál */
  function nom(e) { var s = nom1(e); try { var c = e && e.closest ? e.closest('button,a[href],[role="button"],textarea,input,select,label,summary') : null; if (c && c !== e) s += ' ⊂ ' + nom1(c); } catch (_) {} return s; }
  function estado() {
    var app = d.querySelector('.app'), ar = app ? app.getBoundingClientRect() : null, cs = app ? getComputedStyle(app) : null;
    return {
      modo: (de.classList.contains('kb-suelto') ? 'suelto' : 'clavado') + (de.classList.contains('kb-guion') ? '+guion' : ''),
      inner: w.innerWidth + 'x' + w.innerHeight, client: de.clientHeight, outer: w.outerHeight, screen: screen.width + 'x' + screen.height, dpr: r1(w.devicePixelRatio || 1),
      vv: vv ? { w: r1(vv.width), h: r1(vv.height), offTop: r1(vv.offsetTop), pageTop: r1(vv.pageTop), esc: Math.round((vv.scale || 1) * 1000) / 1000 } : null,
      scrollY: r1(w.scrollY || 0), docTop: r1((d.scrollingElement || de).scrollTop || 0),
      dvh: px('100dvh'), svh: px('100svh'), lvh: px('100lvh'), segArriba: px('env(safe-area-inset-top,0px)'), segAbajo: px('env(safe-area-inset-bottom,0px)'),
      app: ar ? { pos: cs.position, top: r1(ar.top), alto: r1(ar.height), tr: cs.transform === 'none' ? '-' : cs.transform } : null,
      vars: (de.style.getPropertyValue('--chat-vh') || '-') + ' / ' + (de.style.getPropertyValue('--chat-top') || '-'),
      foco: nom(d.activeElement)
    };
  }
  function linea(s) { return s.modo + ' · página ' + s.inner + ' (client ' + s.client + ') · vv ' + (s.vv ? s.vv.h + ' offTop ' + s.vv.offTop + ' pageTop ' + s.vv.pageTop + ' ×' + s.vv.esc : '—') + ' · scrollY ' + s.scrollY + ' · dvh ' + s.dvh + ' svh ' + s.svh + ' lvh ' + s.lvh + ' · seguro ' + s.segArriba + '/' + s.segAbajo + ' · chat ' + (s.app ? s.app.pos + ' top ' + s.app.top + ' alto ' + s.app.alto : '—') + ' · vars ' + s.vars + ' · foco ' + s.foco; }
  function informe() {
    var L = ['Bytgon · lector de toques v265 · ' + new Date().toISOString(), navigator.userAgent, 'pantalla ' + screen.width + 'x' + screen.height + ' · dpr ' + r1(w.devicePixelRatio || 1) + ' · ventana exterior ' + w.outerHeight, 'AL ABRIR: ' + (base ? linea(base) : '—'), 'AHORA:    ' + linea(estado()), 'TOQUES (los últimos ' + TAPS.length + '; y = cliente / página / pantalla; Δ = pantalla − cliente):'];
    TAPS.forEach(function (t, i) { L.push((i + 1) + '. +' + t.dt + 's  x ' + t.x + '  y ' + t.cy + ' / ' + t.py + ' / ' + t.sy + '  Δ ' + r1(t.sy - t.cy) + '  bajo el punto: ' + t.bajo + '  · recibió: ' + t.obj + (t.clic ? '  · clic en: ' + t.clic : '  · SIN CLIC') + ' · ' + t.con + '\n     PILA bajo el punto (de arriba abajo): ' + (t.pila || []).join('  >  ') + '\n     ' + linea(t.s)); });
    return L.join('\n');
  }
  function marca(x, y, modo) {
    var m = d.createElement('div');
    m.style.cssText = 'position:' + (modo === 'pagina' ? 'absolute' : 'fixed') + ';left:' + x + 'px;top:' + y + 'px;width:' + (modo === 'pagina' ? 26 : 40) + 'px;height:' + (modo === 'pagina' ? 26 : 40) + 'px;margin:' + (modo === 'pagina' ? '-13px 0 0 -13px' : '-20px 0 0 -20px') + ';border-radius:50%;border:3px solid ' + (modo === 'pagina' ? '#e0002a' : '#0a5cff') + ';background:' + (modo === 'pagina' ? 'rgba(224,0,42,.25)' : 'transparent') + ';z-index:2147483645;pointer-events:none;box-sizing:border-box';
    (d.body || de).appendChild(m); setTimeout(function () { try { m.remove(); } catch (_) {} }, 2600);
  }
  function pinta() {
    if (!out || oculto) return; var s = estado(), t = TAPS[TAPS.length - 1];
    out.textContent = s.modo + ' · pág ' + s.inner + ' · vv ' + (s.vv ? s.vv.h + ' ↧' + s.vv.offTop : '—') + ' · scrollY ' + s.scrollY + '\ndvh ' + s.dvh + ' · chat ' + (s.app ? s.app.pos + ' ' + s.app.top + '+' + s.app.alto : '—') + ' · foco ' + s.foco + (t ? '\núltimo toque: y ' + t.cy + ' (pant. ' + t.sy + ', Δ ' + r1(t.sy - t.cy) + ')\n ENCIMA: ' + ((t.pila && t.pila[0]) || t.bajo) + (t.pila && t.pila[1] ? '\n debajo: ' + t.pila[1] : '') + (t.clic ? '\n clic → ' + t.clic : '\n (sin clic)') : '\ntoca algo: rojo = página · azul = pantalla') + (raton ? '\nbajo el ratón: ' + raton : '');
  }
  var t0 = Date.now();
  /* la pila de lo que hay bajo un punto, de arriba abajo: quién recibe el toque y qué tapa a qué */
  function pila(x, y) { try { return (d.elementsFromPoint(x, y) || []).filter(function (e) { return !(box && box.contains(e)) && !/^(html|body)$/i.test(e.tagName); }).slice(0, 7).map(function (e) { var c = getComputedStyle(e), r = e.getBoundingClientRect(); return nom1(e) + ' [' + c.position + (c.zIndex !== 'auto' ? ' z' + c.zIndex : '') + (c.pointerEvents !== 'auto' ? ' pe:' + c.pointerEvents : '') + (c.opacity !== '1' ? ' op' + c.opacity : '') + (c.visibility !== 'visible' ? ' ' + c.visibility : '') + ' ' + Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ']'; }); } catch (_) { return []; } }
  function apunta(e) {
    try {
      if (box && box.contains(e.target)) return;
      var x = e.clientX, y = e.clientY, bajo = d.elementFromPoint(x, y);
      last = { dt: r1((Date.now() - t0) / 1000), con: e.pointerType || 'toque', x: r1(x), cy: r1(y), py: r1(e.pageY), sy: r1(e.screenY), bajo: nom(bajo), obj: nom(e.target), clic: '', pila: pila(x, y), s: estado() };
      TAPS.push(last); if (TAPS.length > MAX) TAPS.shift();
      marca(e.pageX, e.pageY, 'pagina'); marca(x, y, 'pantalla'); pinta();
    } catch (_) {}
  }
  d.addEventListener('pointerdown', apunta, { capture: true, passive: true });
  /* con ratón: qué hay bajo el puntero mientras se mueve (para ver por qué un botón no se «enciende» en su centro) */
  var mv = 0; d.addEventListener('pointermove', function (e) { if (e.pointerType !== 'mouse') return; var now = Date.now(); if (now - mv < 180) return; mv = now; try { var h = d.elementFromPoint(e.clientX, e.clientY); if (box && box.contains(h)) return; raton = nom(h) + ' @' + Math.round(e.clientX) + ',' + Math.round(e.clientY); pinta(); } catch (_) {} }, { capture: true, passive: true });
  d.addEventListener('click', function (e) { try { if (box && box.contains(e.target)) return; if (last && !last.clic) { last.clic = nom(e.target); pinta(); } } catch (_) {} }, true);
  function boton(txt, fn) { var b = d.createElement('button'); b.type = 'button'; b.textContent = txt; b.style.cssText = 'pointer-events:auto;font:600 11px/1 system-ui,sans-serif;padding:7px 9px;margin:4px 4px 0 0;border-radius:8px;border:1px solid rgba(255,255,255,.5);background:#1c3fd1;color:#fff;min-height:30px'; b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); fn(b); }); return b; }
  function monta() {
    if (box || !d.body) return;
    base = estado();
    box = d.createElement('div'); box.id = 'kbDiag'; box.setAttribute('data-bt-surface', '');
    box.style.cssText = 'position:absolute;top:58px;right:6px;width:min(78vw,330px);z-index:2147483646;pointer-events:none;background:rgba(12,13,13,.88);color:#fff;border-radius:10px;padding:7px 8px;font:500 10.5px/1.35 ui-monospace,Menlo,Consolas,monospace;transform:translate3d(0,var(--chat-top,0px),0);box-shadow:0 6px 20px rgba(0,0,0,.3)';
    var tit = d.createElement('div'); tit.textContent = 'Lector de toques · v265'; tit.style.cssText = 'font:700 11px/1.2 system-ui,sans-serif;margin-bottom:3px';
    out = d.createElement('div'); out.id = 'kbDiagOut'; out.style.cssText = 'white-space:pre-wrap;word-break:break-word';
    var fila = d.createElement('div');
    fila.appendChild(boton('Copiar informe', function (b) {
      var txt = informe();
      var listo = function () { b.textContent = 'Copiado ✓'; setTimeout(function () { b.textContent = 'Copiar informe'; }, 1800); };
      var aMano = function () { var ta = d.getElementById('kbDiagTxt'); if (!ta) { ta = d.createElement('textarea'); ta.id = 'kbDiagTxt'; ta.readOnly = true; ta.style.cssText = 'pointer-events:auto;display:block;width:100%;height:120px;margin-top:6px;font:10px/1.3 ui-monospace,monospace;border-radius:6px;border:0;padding:5px;box-sizing:border-box'; box.appendChild(ta); } ta.value = txt; try { ta.focus(); ta.select(); } catch (_) {} b.textContent = 'Mantén pulsado y copia'; };
      try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(listo, aMano); else aMano(); } catch (_) { aMano(); }
    }));
    var suelto = de.classList.contains('kb-suelto');
    fila.appendChild(boton(suelto ? 'Probar clavado' : 'Probar suelto', function () { try { var q = new URLSearchParams(location.search); q.set('clavado', suelto ? '1' : '0'); location.search = '?' + q.toString(); } catch (_) {} }));
    fila.appendChild(boton('Ocultar', function () { oculto = true; box.style.display = 'none'; }));
    box.appendChild(tit); box.appendChild(out); box.appendChild(fila); d.body.appendChild(box); pinta();
  }
  if (d.body) monta(); else d.addEventListener('DOMContentLoaded', monta);
  w.addEventListener('resize', pinta); if (vv) { vv.addEventListener('resize', pinta); vv.addEventListener('scroll', pinta); }
  d.addEventListener('focusin', function () { setTimeout(pinta, 450); }); d.addEventListener('focusout', function () { setTimeout(pinta, 450); });
  setInterval(pinta, 1500);
  w.BytgonKBDiag = { estado: estado, informe: informe, toques: function () { return TAPS.slice(); } };
})();
