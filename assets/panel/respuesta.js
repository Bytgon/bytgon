/* assets/panel/respuesta.js — v288 «RESPUESTAS» · la parte del navegador
 * ============================================================================================================================
 * Pinta las respuestas del agente con el núcleo (respuesta-core.js) y les da vida:
 *   · «Copiar» de un toque en cada bloque de código o de texto, en cada tabla, en el código en línea y en cada enlace
 *     (también donde el navegador no deja usar el portapapeles moderno: una dirección http://IP);
 *   · los archivos del servidor que cita el agente: se preguntan a /api/chat-archivos CON LA SESIÓN DEL DUEÑO y se enseñan como
 *     ficha — ver, reproducir, descargar, abrir en Files Lab, guardar en «Mis archivos» — sin que nada se haga público;
 *   · imágenes en grande dentro del chat; las de otros sitios no se cargan solas; lo que suena o se ve sigue tras repintar el chat;
 *   · respuestas de un toque cuando el agente termina preguntando (escriben en la caja; envía la persona).
 * El panel la usa así:  BytgonRespuesta.html(texto, i) · .vivo(texto) · .antes(chat) · .despues(chat) · .copiaMensaje(texto, botón)
 * Si este archivo no carga, el chat pinta como antes (renderRichText).
 * ============================================================================================================================ */
(function () {
  'use strict';
  var N = window.BytgonRespuestaCore; if (!N || window.BytgonRespuesta) return;
  var D = document, SPRITE = '/assets/bytgon-icons.svg?v=200', API = '/api/chat-archivos';
  function t(s) { try { return window.BytgonI18n && BytgonI18n.t ? BytgonI18n.t(s) : s; } catch (e) { return s; } }
  function ico(n) { return '<svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="' + SPRITE + '#bgi-' + n + '"/></svg>'; }
  var esc = N.esc;
  function aviso(m, k) { try { if (typeof toast === 'function') toast(t(m), k || 'ok'); } catch (e) { /* sin avisos en esta página */ } }

  /* ── con qué pinta el núcleo en ESTE panel ── */
  var FIABLES_K = 'bytgon_rp_sitios_fiables';
  function fiables() { var L = ['.bytgon.com', location.hostname]; try { var g = JSON.parse(localStorage.getItem(FIABLES_K) || '[]'); if (Array.isArray(g)) g.forEach(function (h) { if (typeof h === 'string' && h.length < 200) L.push(h); }); } catch (e) { /* sin guardado */ } return L; }
  function publica(p) { try { return typeof isChatAssetPathAllowed === 'function' && isChatAssetPathAllowed(p); } catch (e) { return false; } }
  /* lo que el panel ya sabía enseñar tal cual: direcciones web, /api/asset y rutas de las carpetas públicas del proyecto */
  function medio(u) {
    try {
      u = String(u || '');
      if (/^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(u)) return { k: 'img', src: u };
      var web = /^https?:\/\//i.test(u), asset = /^\/api\/asset\?path=/.test(u);
      if (!web && !asset) { if (/^(?:\/|~|[A-Za-z]:\\)/.test(u)) return null; if (!publica(u.replace(/^\/+/, '').split(/[?#]/)[0])) return null; }
      if (typeof isChatImageUrl === 'function' && isChatImageUrl(u)) return { k: 'img', src: normalizeChatMediaUrl(u) };
      var k = typeof chatMediaKind === 'function' ? chatMediaKind(u) : '';
      if (k) return { k: k, src: normalizeChatMediaUrl(u) };
    } catch (e) { /* se queda en enlace */ }
    return null;
  }
  var EXT = new Map(), COLAS = {}, TXT = new Map();
  function extiende(ref, cola) { return EXT.get(ref + '\u0001' + cola) || ''; }
  function opciones(vivo) { return { t: t, ico: ico, medio: medio, extiende: extiende, hosts: [location.host.toLowerCase(), location.hostname.toLowerCase()], fiables: fiables(), vivo: !!vivo }; }

  /* ── pintar ── */
  var MEMO = new Map(), OPC = {}, PRE = {};   /* v289 · PRE: las preguntas de cada respuesta */
  function html(txt, i) {
    txt = String(txt == null ? '' : txt);
    var r = MEMO.get(txt);
    if (!r) { r = N.render(txt, opciones(false)); r.k = huella(txt); r.html = r.html.replace('<div class="rp"', '<div class="rp" data-rp-k="' + r.k + '"'); if (MEMO.size > 400) MEMO.clear(); MEMO.set(txt, r); }
    if (TXT.size > 600) TXT.clear(); TXT.set(r.k, txt);
    if (i != null) OPC[i] = r.opciones || null;
    if (i != null) PRE[i] = r.preguntas || null;
    return r.html;
  }
  function vivo(txt) { return N.render(String(txt == null ? '' : txt), opciones(true)).html; }

  /* ── copiar (con reserva para direcciones sin https) ── */
  function copia(texto, rico) {
    texto = String(texto == null ? '' : texto);
    function reserva() {
      try { var ta = D.createElement('textarea'); ta.value = texto; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px'; D.body.appendChild(ta); ta.focus({ preventScroll: true }); ta.select(); ta.setSelectionRange(0, texto.length); var ok = D.execCommand('copy'); ta.remove(); return !!ok; } catch (e) { return false; }
    }
    try {
      if (rico && window.isSecureContext && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem) {
        return navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([texto], { type: 'text/plain' }), 'text/html': new Blob([rico], { type: 'text/html' }) })]).then(function () { return true; }, function () { return copia(texto); });
      }
      if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(texto).then(function () { return true; }, function () { return reserva(); });
    } catch (e) { /* a la reserva */ }
    return Promise.resolve(reserva());
  }
  function hecho(b, ok) {
    if (!b) return; var sp = b.querySelector('span:not(.rp-l-x)'), u = b.querySelector('use');
    if (b._rpT) { clearTimeout(b._rpT); } else { b._rpTxt = sp ? sp.textContent : ''; b._rpIco = u ? u.getAttribute('href') : ''; }
    b.classList.add(ok ? 'rp-ok' : 'rp-ko'); if (sp) sp.textContent = t(ok ? 'Copiado' : 'No se pudo copiar'); if (u) u.setAttribute('href', SPRITE + '#bgi-' + (ok ? 'check' : 'x'));
    b._rpT = setTimeout(function () { b._rpT = 0; b.classList.remove('rp-ok', 'rp-ko'); if (sp) sp.textContent = b._rpTxt; if (u && b._rpIco) u.setAttribute('href', b._rpIco); }, 1700);
  }
  function copiaCon(b, texto, rico) { return copia(texto, rico).then(function (ok) { hecho(b, ok); if (!ok) aviso('No se pudo copiar', 'err'); return ok; }); }
  function absoluta(u) { u = String(u || ''); try { return /^(?:https?:|mailto:|tel:)/i.test(u) ? u : (u.charAt(0) === '/' ? location.origin + u : u); } catch (e) { return u; } }
  function tsv(tabla) { var o = []; tabla.querySelectorAll('tr').forEach(function (tr) { var c = []; tr.querySelectorAll('th,td').forEach(function (td) { c.push(limpio(td).replace(/[\t\n\r]+/g, ' ').trim()); }); o.push(c.join('\t')); }); return o.join('\n'); }
  function limpio(el) { var c = el.cloneNode(true); c.querySelectorAll('.rp-ui, svg, .rp-l-x').forEach(function (x) { x.remove(); }); return c.textContent || ''; }
  function ricoDe(el) { var c = el.cloneNode(true); c.querySelectorAll('.rp-ui, svg, .rp-l-x, .rp-arch-v, button').forEach(function (x) { x.remove(); }); c.querySelectorAll('[class],[data-rp],[data-rp-ref],[data-rp-url],[tabindex],[role],[title]').forEach(function (x) { ['class', 'data-rp', 'data-rp-ref', 'data-rp-url', 'data-rp-clase', 'tabindex', 'role', 'title', 'translate'].forEach(function (a) { x.removeAttribute(a); }); }); return c.innerHTML; }
  function huella(s) { var h = 5381; s = String(s); for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '.' + s.length; }

  /** el botón «Copiar» de un mensaje entero: texto limpio + con formato (para pegarlo en un correo o un documento) */
  function copiaMensaje(txt, b) {
    var fila = b && b.closest ? b.closest('.msg-row') : null, rp = fila ? fila.querySelector('.rp') : null;
    var plano = ''; try { plano = N.plano(txt); } catch (e) { plano = String(txt || ''); }
    if (!plano) return Promise.resolve(false);
    return copia(plano, rp ? '<div>' + ricoDe(rp) + '</div>' : '');
  }

  /* ── los archivos del servidor ── */
  var RES = new Map(), cola = [], reloj = 0, VISTA = null;
  function pideFetch(cuerpo) {
    var o = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo), credentials: 'same-origin' };
    var f = (typeof authedFetch === 'function') ? authedFetch : fetch;
    return f(API, o).then(function (r) { return r.json().catch(function () { return { ok: false, code: 'http_' + r.status }; }).then(function (j) { j._st = r.status; return j; }); });
  }
  function vigente(e) { if (!e) return false; var edad = Date.now() - e.t; if (e.it && e.it.ok) return edad < 6 * 3600 * 1000; return edad < (e.it && e.it.error === 'sin_servidor' ? 5 * 60000 : 25000); }
  function pide(ref, sigue) { if (sigue) COLAS[ref] = sigue; if (vigente(RES.get(ref))) return; if (cola.indexOf(ref) < 0) cola.push(ref); if (!reloj) reloj = setTimeout(envia, 70); }
  function envia() {
    reloj = 0; var refs = cola.splice(0, 60); if (!refs.length) return;
    var colas = {}, hay = false; refs.forEach(function (r) { if (COLAS[r]) { colas[r] = COLAS[r]; hay = true; } });
    pideFetch(hay ? { action: 'resolver', refs: refs, colas: colas } : { action: 'resolver', refs: refs }).then(function (j) {
      var porRef = {}; ((j && j.items) || []).forEach(function (it) { porRef[it.ref] = it; });
      var sin = !j || !j.ok || !j.items;
      var alargadas = [];
      refs.forEach(function (r) { var it = porRef[r] || { ref: r, ok: false, error: sin ? 'sin_servidor' : 'no_existe' };
        /* el nombre seguía tras un espacio: se recuerda hasta dónde llega y se repinta esa respuesta con la ruta entera */
        if (it.ok && it.extra && colas[r] && colas[r].slice(0, it.extra.length) === it.extra) { EXT.set(r + '\u0001' + colas[r], it.extra); var ent = {}; for (var k in it) ent[k] = it[k]; ent.ref = r + it.extra; delete ent.extra; RES.set(ent.ref, { t: Date.now(), it: ent }); alargadas.push(r); return; }
        RES.set(r, { t: Date.now(), it: it }); aplica(r); });
      if (alargadas.length) { MEMO.clear(); repinta(alargadas); }
      if (cola.length && !reloj) reloj = setTimeout(envia, 70);
    }, function () { refs.forEach(function (r) { RES.set(r, { t: Date.now(), it: { ref: r, ok: false, error: 'sin_servidor' } }); aplica(r); }); });
  }
  /* vuelve a pintar las respuestas que citan esas rutas (ya se sabe su nombre completo) */
  function repinta(refs) {
    var hechas = [];
    D.querySelectorAll('.rp [data-rp-ref][data-rp-cola]').forEach(function (el) {
      if (refs.indexOf(el.getAttribute('data-rp-ref')) < 0) return; var raiz = el.closest('.rp[data-rp-k]'); if (!raiz || hechas.indexOf(raiz) >= 0) return; hechas.push(raiz); });
    hechas.forEach(function (raiz) { var txt = TXT.get(raiz.getAttribute('data-rp-k')), pa = raiz.parentNode; if (txt == null || !pa) return;
      var tmp = D.createElement('div'); tmp.innerHTML = html(txt, null); var nueva = tmp.firstChild; if (!nueva) return;
      try { if (window.BytgonEmoji && BytgonEmoji.fix) BytgonEmoji.fix(nueva); } catch (e) { /* sin iconos */ }
      pa.replaceChild(nueva, raiz); despues(pa); });
  }
  function aplica(ref) { D.querySelectorAll('[data-rp-ref]').forEach(function (el) { if (el.getAttribute('data-rp-ref') === ref) pintaRef(el); }); }
  function peso(b) { if (!(b >= 0)) return ''; if (b < 1024) return b + ' B'; var u = ['KB', 'MB', 'GB', 'TB'], i = -1; do { b /= 1024; i++; } while (b >= 1024 && i < 3); return (b >= 100 ? Math.round(b) : b.toFixed(1).replace('.', ',')) + ' ' + u[i]; }
  function cuando(ms) { try { var d = new Date(ms), h = new Date(); var hoy = d.toDateString() === h.toDateString(); return hoy ? t('hoy') + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: d.getFullYear() === h.getFullYear() ? undefined : 'numeric' }); } catch (e) { return ''; } }
  function B(accion, icono, texto, extra) { return '<button type="button" class="rp-btn' + (extra ? ' ' + extra : '') + '" data-rp="' + accion + '">' + ico(icono) + '<span>' + esc(t(texto)) + '</span></button>'; }
  function A(href, icono, texto, extra, baja) { return '<a class="rp-btn' + (extra ? ' ' + extra : '') + '" href="' + esc(href) + '"' + (baja ? ' download="' + esc(baja) + '"' : ' target="_blank" rel="noopener noreferrer"') + '>' + ico(icono) + '<span>' + esc(t(texto)) + '</span></a>'; }
  var ERR = {
    no_existe: ['Este archivo ya no está en el servidor.', 'file-search'], protegido: ['Archivo protegido: lleva credenciales y el chat no lo abre. Si lo necesitas, míralo desde la Terminal.', 'lock'],
    sin_permiso: ['Bytgon no tiene permiso para leer este archivo.', 'lock'], sin_servidor: ['Tu Bytgon todavía no sabe abrir archivos desde el chat: falta actualizarlo o reiniciarlo.', 'info'],
    no_es_archivo: ['Eso no es un archivo que se pueda abrir.', 'file'], error: ['No se pudo comprobar este archivo.', 'info'], vacio: ['No se pudo comprobar este archivo.', 'info'], externo: ['Esta dirección no es de tu Bytgon.', 'globe']
  };
  function pintaRef(el) {
    var ref = el.getAttribute('data-rp-ref'), e = RES.get(ref); if (!e) return; var it = e.it, tarjeta = el.hasAttribute('data-rp-tarjeta');
    var est = it.ok ? 'ok' : (it.error === 'protegido' || it.error === 'sin_permiso' ? 'candado' : it.error === 'sin_servidor' ? 'pend' : 'no');
    if (el.getAttribute('data-rp-est') === est + ':' + e.t) return; el.setAttribute('data-rp-est', est + ':' + e.t);
    if (!tarjeta) {   /* la ficha pequeña, dentro de la frase */
      el.classList.toggle('rp-f-ok', est === 'ok'); el.classList.toggle('rp-f-no', est === 'no'); el.classList.toggle('rp-f-candado', est === 'candado');
      el.title = it.ok ? [it.nombre, it.lugar, it.tipo === 'archivo' ? peso(it.bytes) : t('Carpeta')].filter(Boolean).join(' · ') : t((ERR[it.error] || ERR.error)[0]);
      if (it.ok && it.clase) { var u = el.querySelector('.rp-f-i use'); if (u) u.setAttribute('href', SPRITE + '#bgi-' + (N.ICO[it.clase] || 'file')); }
      return;
    }
    var d = el.querySelector('.rp-arch-d'), v = el.querySelector('.rp-arch-v'), b = el.querySelector('.rp-arch-b'), n = el.querySelector('.rp-arch-n'), i = el.querySelector('.rp-arch-i');
    el.classList.remove('rp-arch-ok', 'rp-arch-no', 'rp-arch-candado'); el.classList.add('rp-arch-' + (est === 'pend' ? 'no' : est));
    if (!it.ok) {
      var er = ERR[it.error] || ERR.error; if (i) i.innerHTML = ico(er[1]); if (d) d.textContent = t(er[0]) + (it.error === 'no_existe' && /^\/(?:tmp|var\/tmp)\//.test(ref) ? ' ' + t('La carpeta temporal se vacía al reiniciar.') : '');
      if (v) v.innerHTML = ''; if (b) b.innerHTML = B('ruta', 'copy', 'Copiar ruta') + (it.error === 'no_existe' || it.error === 'sin_servidor' || it.error === 'error' ? B('otra', 'search', 'Volver a buscar') : '');
      return;
    }
    if (n) n.textContent = it.nombre || N.nombreDe(ref);
    if (i) i.innerHTML = ico(N.ICO[it.clase] || 'file');
    var guardado = it.copia || null;
    var linea = '<span class="rp-arch-priv" title="' + esc(t('Privado: solo se abre con tu sesión')) + '">' + ico('lock') + '</span><span class="rp-arch-lugar" translate="no">' + esc(it.lugar || '') + '</span>' + (it.tipo === 'archivo' ? '<span class="rp-arch-peso">' + esc(peso(it.bytes)) + '</span><span class="rp-arch-fecha">' + esc(cuando(it.fecha)) + '</span>' : '');
    if (it.temporal && !guardado) linea += '<span class="rp-arch-temp">' + ico('circle-alert') + '<span>' + esc(t('Carpeta temporal: se borra al reiniciar. Guárdalo para conservarlo.')) + '</span></span>';
    if (guardado) linea += '<span class="rp-arch-guard">' + ico('check') + '<span>' + esc(t('Guardado en')) + ' <span translate="no">' + esc(guardado.lugar) + '</span></span></span>';
    if (d) d.innerHTML = linea;
    var bt = '';
    if (it.tipo === 'carpeta') { if (it.lab) bt += A(it.lab, 'folder-open', 'Abrir en Files Lab', 'rp-btn-p'); bt += B('ruta', 'copy', 'Copiar ruta'); if (v) v.innerHTML = ''; if (b) b.innerHTML = bt; return; }
    var cl = it.clase, tenia = v && v.querySelector('video,audio');
    if (v && !tenia) {
      if (cl === 'imagen') v.innerHTML = '<img class="rp-arch-img" alt="" loading="lazy" decoding="async" src="' + esc(it.mini || it.ver) + '" data-rp="luz" data-rp-full="' + esc(it.ver) + '" data-rp-baja="' + esc(it.baja || '') + '"' + (it.mini ? ' data-rp-reserva="' + esc(it.ver) + '"' : '') + '>';
      else if (cl === 'video') v.innerHTML = '<button type="button" class="rp-arch-cartel" data-rp="repro" aria-label="' + esc(t('Reproducir')) + '">' + (it.mini ? '<img alt="" loading="lazy" decoding="async" src="' + esc(it.mini) + '" data-rp-cartel="1">' : '') + '<span class="rp-play">' + ico('play') + '</span></button>';
      else if (cl === 'audio') v.innerHTML = '<audio class="rp-arch-audio" controls preload="none" src="' + esc(it.ver) + '"></audio>';
      else v.innerHTML = '';
    }
    if (cl === 'video') bt += B('repro', 'play', 'Reproducir', 'rp-btn-p');
    else if (cl === 'imagen') bt += B('luzb', 'maximize-2', 'Ver', 'rp-btn-p');
    else if (cl === 'pdf') bt += A(it.ver, 'eye', 'Abrir', 'rp-btn-p');
    else if (cl === 'texto') bt += B('texto', 'eye', 'Ver', 'rp-btn-p');
    if (it.baja) bt += A(it.baja, 'download', 'Descargar', cl === 'audio' || cl === 'zip' || cl === 'doc' || cl === 'modelo' || cl === 'otro' ? 'rp-btn-p' : '', it.nombre || 'archivo');
    if (it.lab) bt += A(it.lab, 'folder-open', 'Abrir en Files Lab');
    else if (guardado) bt += A(guardado.lab, 'folder-open', 'Abrir en Files Lab');
    else if (it.guardable) bt += B('guarda', 'save', 'Guardar en Mis archivos');
    bt += it.lab ? B('enlacepriv', 'link', 'Copiar enlace') : B('ruta', 'copy', 'Copiar ruta');
    if (b) b.innerHTML = bt;
  }
  function itemDe(el) { var c = el.closest('[data-rp-ref]'); if (!c) return null; var e = RES.get(c.getAttribute('data-rp-ref')); return e && e.it ? { el: c, ref: c.getAttribute('data-rp-ref'), it: e.it } : { el: c, ref: c.getAttribute('data-rp-ref'), it: null }; }
  function reproduce(X) {
    var v = X.el.querySelector('.rp-arch-v'); if (!v || !X.it || !X.it.ok) return; var ya = v.querySelector('video'); if (ya) { try { ya.play(); } catch (e) { /* lo hará la persona */ } return; }
    var vid = D.createElement('video'); vid.className = 'rp-arch-video'; vid.controls = true; vid.playsInline = true; vid.setAttribute('playsinline', ''); vid.preload = 'metadata'; if (X.it.mini) vid.poster = X.it.mini; vid.src = X.it.ver; vid.setAttribute('data-rp-clave', X.ref);
    vid.addEventListener('error', function () { fallaMedio(X, vid); }); v.innerHTML = ''; v.appendChild(vid); var p = vid.play(); if (p && p.catch) p.catch(function () { /* sin permiso para sonar solo: quedan los controles */ });
  }
  function fallaMedio(X, medioEl) {
    var e = RES.get(X.ref);
    if (e && !e.reint && Date.now() - e.t > 60000) { e.reint = 1; RES.delete(X.ref); cola.push(X.ref); envia(); return; }   /* el pase pudo caducar: se pide otro una vez */
    var v = X.el.querySelector('.rp-arch-v'); if (!v) return;
    var av = D.createElement('div'); av.className = 'rp-arch-aviso rp-ui'; av.innerHTML = ico('info') + '<span>' + esc(t('Tu navegador no puede reproducir este formato aquí. Descárgalo o ábrelo en Files Lab.')) + '</span>'; if (medioEl && medioEl.parentNode === v) v.replaceChild(av, medioEl); else { v.innerHTML = ''; v.appendChild(av); }
  }
  function verTexto(X, b) {
    var v = X.el.querySelector('.rp-arch-v'); if (!v || !X.it || !X.it.ok) return; var ya = v.querySelector('.rp-arch-txt'); if (ya) { ya.remove(); return; }
    var pre = D.createElement('pre'); pre.className = 'rp-arch-txt'; pre.tabIndex = 0; pre.textContent = t('Abriendo…'); v.innerHTML = ''; v.appendChild(pre);
    fetch(X.it.ver, { headers: { Range: 'bytes=0-199999' }, credentials: 'same-origin' }).then(function (r) { if (!r.ok && r.status !== 206) throw new Error(String(r.status)); return r.text(); }).then(function (tx) {
      pre.textContent = tx + (X.it.bytes > 200000 ? '\n\n… ' + t('(se enseña el principio; descárgalo para verlo entero)') : '');
    }, function () { pre.textContent = t('No se pudo abrir este archivo.'); });
  }
  function guarda(X, b) {
    if (!X.it || !X.it.ok || b.disabled) return; b.disabled = true; var sp = b.querySelector('span'); if (sp) sp.textContent = t('Guardando…');
    pideFetch({ action: 'guardar', ref: X.ref }).then(function (j) {
      b.disabled = false;
      if (j && j.ok && j.item && j.item.ok) { var e = RES.get(X.ref); if (e && e.it) { e.it.copia = { lab: j.item.lab, lugar: j.item.lugar }; e.t = Date.now(); } aplica(X.ref); aviso('Guardado en Mis archivos'); }
      else { if (sp) sp.textContent = t('Guardar en Mis archivos'); aviso((j && j.error) || 'No se pudo guardar', 'err'); }
    }, function () { b.disabled = false; if (sp) sp.textContent = t('Guardar en Mis archivos'); aviso('No se pudo guardar', 'err'); });
  }
  /* la ficha pequeña de una frase: lleva a su ficha grande, o la abre flotando */
  var flota = null, flotaT = 0;
  function cierraFlota() { if (flota) { flota.remove(); flota = null; } }
  function abreFicha(chip) {
    var ref = chip.getAttribute('data-rp-ref'), rp = chip.closest('.rp'), grande = null;
    if (rp) rp.querySelectorAll('.rp-arch[data-rp-tarjeta]').forEach(function (x) { if (!grande && x.getAttribute('data-rp-ref') === ref) grande = x; });
    if (grande) { try { grande.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) { grande.scrollIntoView(); } grande.classList.remove('rp-destello'); void grande.offsetWidth; grande.classList.add('rp-destello'); return; }
    cierraFlota();
    var caja = D.createElement('div'); caja.className = 'rp-flota rp'; var cl = N.claseDe(ref);
    caja.innerHTML = '<div class="rp-arch" data-rp-ref="' + esc(ref) + '" data-rp-clase="' + cl + '" data-rp-tarjeta="1"><div class="rp-arch-v"></div><div class="rp-arch-c"><span class="rp-arch-i">' + ico(N.ICO[cl] || 'file') + '</span><div class="rp-arch-t"><b class="rp-arch-n" translate="no">' + esc(N.nombreDe(ref)) + '</b><span class="rp-arch-d rp-ui">' + esc(t('Buscando el archivo…')) + '</span></div>' +
      '<button type="button" class="rp-bi rp-flota-x" data-rp="cierraflota" aria-label="' + esc(t('Cerrar')) + '">' + ico('x') + '</button></div><div class="rp-arch-b rp-ui">' + B('ruta', 'copy', 'Copiar ruta') + '</div></div>';
    D.body.appendChild(caja); flota = caja; flotaT = Date.now();
    var r = chip.getBoundingClientRect(), w = Math.min(420, window.innerWidth - 16); caja.style.width = w + 'px';
    caja.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left)) + 'px';
    var alto = caja.offsetHeight || 150, abajo = r.bottom + 6; caja.style.top = (abajo + alto > window.innerHeight - 8 && r.top - alto - 6 > 8 ? r.top - alto - 6 : abajo) + 'px';
    if (vigente(RES.get(ref))) pintaRef(caja.firstChild); else pide(ref);
  }

  /* ── imagen en grande ── */
  function abreLuz(src, alt, baja) {
    cierraLuz(); var o = D.createElement('div'); o.id = 'rpLuz'; o.className = 'rp-ui'; o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', t('Imagen'));
    o.innerHTML = '<div class="rp-luz-b"><a class="rp-btn" href="' + esc(baja || src) + '" download>' + ico('download') + '<span>' + esc(t('Descargar')) + '</span></a><a class="rp-btn" href="' + esc(src) + '" target="_blank" rel="noopener noreferrer">' + ico('external-link') + '<span>' + esc(t('Abrir en otra pestaña')) + '</span></a><button type="button" class="rp-btn rp-btn-p" data-rp="cierraluz">' + ico('x') + '<span>' + esc(t('Cerrar')) + '</span></button></div><img alt="' + esc(alt || '') + '" src="' + esc(src) + '">';
    D.body.appendChild(o); var c = o.querySelector('[data-rp="cierraluz"]'); if (c) c.focus();
  }
  function cierraLuz() { var o = D.getElementById('rpLuz'); if (o) o.remove(); }

  /* ── un toque ── */
  var ABIERTOS = new Set(), AJUSTADOS = new Set();
  function accion(el, ev) {
    var a = el.getAttribute('data-rp'), X;
    if (a === 'copia') { var co = el.closest('.rp-code'), cd = co && co.querySelector('pre code'); if (!cd) return; var tx = cd.textContent || '', lg = co.getAttribute('data-rp-lang') || '';
      if (/^(?:bash|sh|zsh|shell|console|terminal)$/.test(lg)) { var ls = tx.split('\n'), con = ls.filter(function (l) { return l.trim(); }); if (con.length && con.every(function (l) { return /^\$ /.test(l); })) tx = ls.map(function (l) { return l.replace(/^\$ /, ''); }).join('\n'); }
      return copiaCon(el, tx.replace(/\n$/, '')); }
    if (a === 'ajusta') { var c2 = el.closest('.rp-code'); if (c2) { var on = c2.classList.toggle('rp-code-ajusta'), h2 = huella((c2.querySelector('pre code') || {}).textContent || ''); if (on) AJUSTADOS.add(h2); else AJUSTADOS.delete(h2); el.classList.toggle('rp-on', on); } return; }
    if (a === 'mas') { var c3 = el.closest('.rp-code'); if (c3) { var ab = c3.classList.toggle('rp-code-todo'), h3 = huella((c3.querySelector('pre code') || {}).textContent || ''); if (ab) ABIERTOS.add(h3); else ABIERTOS.delete(h3); var s3 = el.querySelector('span'); if (s3) s3.textContent = t(ab ? 'Ver menos' : 'Ver todo'); } return; }
    if (a === 'codigo') { return copia(el.textContent || '').then(function (ok) { el.classList.add(ok ? 'rp-ci-ok' : 'rp-ci-ko'); setTimeout(function () { el.classList.remove('rp-ci-ok', 'rp-ci-ko'); }, 1200); aviso(ok ? 'Copiado' : 'No se pudo copiar', ok ? 'ok' : 'err'); }); }
    if (a === 'enlace') { var u = el.closest('[data-rp-url]'); if (u) { ev.preventDefault(); return copiaCon(el, absoluta(u.getAttribute('data-rp-url'))).then(function (ok) { if (ok && !el.querySelector('span')) aviso('Enlace copiado'); }); } return; }
    if (a === 'tabla') { var tb = el.closest('.rp-tabla'), ta = tb && tb.querySelector('table'); if (ta) { var c = ta.cloneNode(true); c.querySelectorAll('.rp-ui, svg, button, .rp-l-x').forEach(function (x) { x.remove(); }); return copiaCon(el, tsv(ta), '<table>' + c.innerHTML + '</table>'); } return; }
    if (a === 'ir') { var rp = el.closest('.rp'), d = rp && rp.querySelector('[data-rp-sec="' + el.getAttribute('data-rp-a') + '"]'); if (d) { try { d.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { d.scrollIntoView(); } d.classList.remove('rp-destello'); void d.offsetWidth; d.classList.add('rp-destello'); } return; }
    if (a === 'luz') { return abreLuz(el.getAttribute('data-rp-full') || el.currentSrc || el.src, el.alt || '', el.getAttribute('data-rp-baja') || ''); }
    if (a === 'baja') { var f = el.closest('[data-rp-url]'); if (f) { var l = D.createElement('a'); l.href = f.getAttribute('data-rp-url'); l.download = ''; l.target = '_blank'; l.rel = 'noopener noreferrer'; D.body.appendChild(l); l.click(); l.remove(); } return; }
    if (a === 'cargaimg' || a === 'fiar') { var fg = el.closest('.rp-fig'); if (!fg) return; var src = fg.getAttribute('data-rp-url'), alt = fg.getAttribute('data-rp-alt') || '', host = (/^https?:\/\/([^\/?#:]+)/i.exec(src) || [])[1] || '';
      if (a === 'fiar' && host) { try { var L = JSON.parse(localStorage.getItem(FIABLES_K) || '[]'); if (!Array.isArray(L)) L = []; if (L.indexOf(host.toLowerCase()) < 0) L.push(host.toLowerCase()); localStorage.setItem(FIABLES_K, JSON.stringify(L.slice(-60))); } catch (e) { /* solo esta vez */ } MEMO.clear(); el.remove(); aviso('Hecho'); return; }
      fg.className = 'rp-fig rp-fig-img'; fg.innerHTML = '<img class="chat-inline-img rp-img" alt="' + esc(alt) + '" decoding="async" referrerpolicy="no-referrer" src="' + esc(src) + '" data-rp="luz"><figcaption class="rp-fig-b rp-ui"><span class="rp-fig-t"></span>' + (host ? '<button type="button" class="rp-btn rp-btn-min" data-rp="fiar">' + ico('check') + '<span>' + esc(t('Cargar siempre las de')) + ' <span translate="no">' + esc(host) + '</span></span></button>' : '') + '</figcaption>'; return; }
    if (a === 'cierraluz') return cierraLuz();
    if (a === 'cierraflota') return cierraFlota();
    if (a === 'opcion') { var caja = D.getElementById('aiText'); if (!caja) return; var r = el.getAttribute('data-rp-r') || el.textContent || ''; caja.value = (caja.value && caja.value.trim() ? caja.value.replace(/\s*$/, '') + ' ' : '') + r; try { caja.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) { /* sin evento */ } caja.focus(); try { caja.setSelectionRange(caja.value.length, caja.value.length); } catch (e2) { /* no es un campo de texto */ } return; }
    X = itemDe(el); if (!X) return;
    if (a === 'ruta') return copiaCon(el, X.it && X.it.ok && X.it.donde === 'fuera' ? X.it.ruta : X.ref);
    if (a === 'otra') { RES.delete(X.ref); X.el.removeAttribute('data-rp-est'); var dd = X.el.querySelector('.rp-arch-d'); if (dd) dd.textContent = t('Buscando el archivo…'); return pide(X.ref); }
    if (!X.it || !X.it.ok) return;
    if (a === 'repro') return reproduce(X);
    if (a === 'luzb') return abreLuz(X.it.ver, X.it.nombre || '', X.it.baja || '');
    if (a === 'texto') return verTexto(X, el);
    if (a === 'guarda') return guarda(X, el);
    if (a === 'enlacepriv') return copiaCon(el, absoluta(X.it.lab));
  }
  D.addEventListener('click', function (ev) {
    var o = ev.target; if (!o || !o.closest) return;
    if (o.id === 'rpLuz') return cierraLuz();
    if (flota && !o.closest('.rp-flota') && !o.closest('.rp-f')) cierraFlota();
    var el = o.closest('[data-rp]');
    if (el && el.closest('.rp, #rpLuz, .rp-opc')) { try { var p = accion(el, ev); if (p && p.catch) p.catch(function () { /* ya avisado */ }); } catch (e) { /* un botón no tumba el chat */ } return; }
    var chip = o.closest('.rp-f'); if (chip && chip.closest('.rp')) { ev.preventDefault(); abreFicha(chip); }
  });
  D.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') { if (D.getElementById('rpLuz')) { cierraLuz(); ev.stopPropagation(); } else if (flota) cierraFlota(); return; }
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target && ev.target.classList && (ev.target.classList.contains('rp-f') || ev.target.classList.contains('rp-ci')) && ev.target.closest('.rp')) { ev.preventDefault(); if (ev.target.classList.contains('rp-f')) abreFicha(ev.target); else accion(ev.target, ev); }
  }, true);
  /* una imagen que no carga: de la miniatura al original; si tampoco, se dice (nunca el icono de imagen rota) */
  D.addEventListener('error', function (ev) {
    var im = ev.target; if (!im || im.tagName !== 'IMG' || !im.closest || !im.closest('.rp, .rp-flota')) return;
    var res = im.getAttribute('data-rp-reserva'); if (res) { im.removeAttribute('data-rp-reserva'); im.src = res; return; }
    if (im.hasAttribute('data-rp-cartel')) { im.remove(); return; }
    var X = itemDe(im); if (X && X.it && X.it.ok && im.classList.contains('rp-arch-img')) { var e = RES.get(X.ref); if (e && !e.reint && Date.now() - e.t > 60000) { e.reint = 1; RES.delete(X.ref); X.el.removeAttribute('data-rp-est'); im.remove(); return pide(X.ref); } }
    var fg = im.closest('.rp-fig, .rp-arch-v'); if (fg && !fg.querySelector('.rp-roto')) { var s = D.createElement('span'); s.className = 'rp-roto rp-ui'; s.innerHTML = ico('image') + '<span>' + esc(t('No se pudo cargar la imagen')) + '</span>'; im.replaceWith(s); }
  }, true);
  window.addEventListener('scroll', function (ev) { if (flota && Date.now() - flotaT > 450 && ev.target && ev.target.id === 'chatStream') cierraFlota(); }, true);   /* al mover el chat se retira (no en el mismo gesto que la abrió) */

  /* ── antes y después de repintar el chat ── */
  var SIGUE = [];
  /** antes de repintar: lo que está sonando o viéndose se aparta para devolverlo a su sitio */
  function antes(chat) {
    SIGUE = []; if (!chat) return;
    chat.querySelectorAll('.rp video, .rp audio').forEach(function (m) {
      if (!(m.currentTime > 0) && m.paused) return;
      var c = m.closest('[data-rp-ref]') || m.closest('[data-rp-url]'); if (!c) return;
      SIGUE.push({ k: c.hasAttribute('data-rp-ref') ? 'r:' + c.getAttribute('data-rp-ref') : 'u:' + c.getAttribute('data-rp-url'), m: m, sonaba: !m.paused && !m.ended });
    });
  }
  var OBS = null;
  function observa(el) {
    if (!('IntersectionObserver' in window)) return pide(el.getAttribute('data-rp-ref'));
    if (!OBS) OBS = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { OBS.unobserve(e.target); if (e.target.isConnected) pide(e.target.getAttribute('data-rp-ref')); } }); }, { rootMargin: '700px 0px' });
    OBS.observe(el);
  }
  /** después de repintar: se piden los archivos a la vista, vuelve lo que sonaba y, si la última respuesta pregunta, sus botones */
  function despues(chat) {
    if (!chat) return;
    chat.querySelectorAll('.rp [data-rp-ref]').forEach(function (el) {
      if (el.closest('.rp-vivo')) return; var ref = el.getAttribute('data-rp-ref');
      if (el.hasAttribute('data-rp-cola')) COLAS[ref] = el.getAttribute('data-rp-cola');
      if (vigente(RES.get(ref))) pintaRef(el); else observa(el);
    });
    SIGUE.forEach(function (s) {
      var dest = null; chat.querySelectorAll(s.k.charAt(0) === 'r' ? '.rp-arch[data-rp-ref]' : '.rp-fig[data-rp-url]').forEach(function (c) { if (!dest && (c.getAttribute('data-rp-ref') || c.getAttribute('data-rp-url')) === s.k.slice(2)) dest = c; });
      if (!dest) return; var hueco = s.k.charAt(0) === 'r' ? dest.querySelector('.rp-arch-v') : dest.querySelector('video,audio');
      if (!hueco) return;
      if (s.k.charAt(0) === 'r') { hueco.innerHTML = ''; hueco.appendChild(s.m); } else hueco.replaceWith(s.m);
      if (s.sonaba) { var p = s.m.play(); if (p && p.catch) p.catch(function () { /* lo reanuda la persona */ }); }
    });
    SIGUE = [];
    chat.querySelectorAll('.rp-code').forEach(function (c) { var h = null, cd = c.querySelector('pre code'); if (!cd || (!ABIERTOS.size && !AJUSTADOS.size)) return; h = huella(cd.textContent || '');
      if (ABIERTOS.has(h)) { c.classList.add('rp-code-todo'); var s = c.querySelector('.rp-code-mas span'); if (s) s.textContent = t('Ver menos'); }
      if (AJUSTADOS.has(h)) { c.classList.add('rp-code-ajusta'); var bj = c.querySelector('[data-rp="ajusta"]'); if (bj) bj.classList.add('rp-on'); } });
    respuestasRapidas(chat);
  }
  function respuestasRapidas(chat) {
    try {
      chat.querySelectorAll('.rp-opc').forEach(function (x) { x.remove(); });
      if (window.BytgonPreguntas) window.BytgonPreguntas.quita(chat);   /* v289 */
      if (D.getElementById('_thinkingPh')) return;
      var filas = chat.querySelectorAll('.msg-row'), ult = null; for (var i = filas.length - 1; i >= 0; i--) { var f = filas[i]; if (f.classList.contains('kb-paso-vacio') || f.style.display === 'none') continue; ult = f; break; }
      if (!ult || !ult.classList.contains('assistant') || ult.classList.contains('error') || ult.classList.contains('kb-vivo')) return;
      var bc = ult.querySelector('[data-copy]'), idx = bc ? bc.getAttribute('data-copy') : null, op = idx != null ? OPC[idx] : null, pq = idx != null ? PRE[idx] : null;
      if (pq && pq.length && window.BytgonPreguntas) { var b0 = ult.querySelector('.msg-bubble'); if (b0 && window.BytgonPreguntas.monta(chat, ult, b0, pq)) return; }   /* v289 · con preguntas, la ficha «Tus respuestas» en vez de la fila de un toque */
      if (!op || !op.length) return;
      var burbuja = ult.querySelector('.msg-bubble'); if (!burbuja) return;
      var h = '<div class="rp-opc rp-ui" role="group" aria-label="' + esc(t('Responder con un toque')) + '"><span class="rp-opc-t">' + ico('corner-down-left') + '<span>' + esc(t('Responder:')) + '</span></span>';
      op.forEach(function (o) { h += '<button type="button" class="rp-btn' + (o.si ? ' rp-btn-p' : '') + '" data-rp="opcion" data-rp-r="' + esc(o.si || o.no ? t(o.r) : o.r) + '"' + (o.si || o.no ? '' : ' translate="no"') + '><span>' + esc(o.si || o.no ? t(o.e) : o.e) + '</span></button>'; });
      burbuja.insertAdjacentHTML('afterend', h + '</div>');
    } catch (e) { /* sin botones */ }
  }

  window.BytgonRespuesta = { build: N.BUILD, html: html, vivo: vivo, antes: antes, despues: despues, copiaMensaje: copiaMensaje, copia: copia, _estado: function () { return { memo: MEMO.size, res: RES.size, cola: cola.length }; }, _res: RES };
  /* si el chat ya se había pintado con el método de antes, se repinta con este */
  try { var cs = D.getElementById('chatStream'); if (cs && cs.querySelector('.msg-row.assistant') && !cs.querySelector('.rp') && typeof redrawAiChat === 'function') redrawAiChat(cs); } catch (e) { /* se pintará en el próximo cambio */ }
})();
