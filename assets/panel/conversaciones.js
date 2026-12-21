/* assets/panel/conversaciones.js — v277 · CONVERSACIONES 3 (el panel): una lista, una fila por conversación, y abrir siempre
 * =====================================================================================================================
 * Hasta la v276 la lista «Conversaciones» mezclaba en el navegador tres almacenes (sus sesiones locales, las copias por día y el
 * índice de la central), enseñaba «Todas» de fábrica y abría cada entrada por un camino distinto; el de las conversaciones reanudadas
 * desde una copia tomaba su identificador por una ruta que no existe («No se pudo cargar la conversación»).
 *
 * Desde aquí:
 *   · la LISTA la da el servidor (/api/conversaciones?action=lista): una fila por conversación; a ella se suman las conversaciones
 *     de este navegador que aún no han llegado a la central. De fábrica, «Sin duplicados»; «Todas» enseña cada archivo guardado.
 *   · ABRIR tiene un solo camino: si este navegador la tiene, se enseña al instante y se pone al día con la central; si no, la
 *     trae la central (ya ligera: las imágenes llegan como direcciones). Si una copia falla se prueba la siguiente del mismo grupo.
 *   · con un servidor anterior (instalado sin reiniciar) no cambia nada: se usa la lista y la apertura de siempre.
 * No toca el guion del panel: sustituye `renderConversationsList` y `loadConversationFromSession` (las de siempre quedan de reserva).
 * API: BytgonConvs.refrescar() · .filas({ modo, q, max }) · .abrir(ref | fila) · .recientes(n) · .total() · .pintarEn(caja, { max, mini }) · .modo() · .estado()
 * Evento: «bytgon:convs» en window cada vez que cambia la lista (lo usa el sidebar para sus «recientes»).
 * ===================================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonConvs) return;
  var BUILD = '278.0', LS_MODE = 'bytgon_conv_modo_v2', LS_HID = 'bytgon_conv_ocultas_v2', PAGINA = 120;
  var S = { servidor: null, g: null, t: null, hg: '', ht: '', at: 0, pidiendo: null, preparando: false, q: '', mas: 0, sig: '', errores: 0, primera: Date.now() };
  var oldRender = W.renderConversationsList, oldLoad = W.loadConversationFromSession, oldRefresh = W.refreshRepoHistory;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ic(n) { try { return W.BytgonEmoji && BytgonEmoji.svg ? BytgonEmoji.svg(n) : ''; } catch (e) { return ''; } }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
  function aviso(t, k) { try { if (typeof toast === 'function') toast(t, k); } catch (e) {} }
  function cleanId(id) { return String(id || '').replace(/[^A-Za-z0-9_\-:.]/g, '').slice(0, 80); }
  function modo() { try { return localStorage.getItem(LS_MODE) === 'todas' ? 'todas' : 'grupos'; } catch (e) { return 'grupos'; } }
  function setModo(m) { try { localStorage.setItem(LS_MODE, m === 'todas' ? 'todas' : 'grupos'); } catch (e) {} }
  function ocultas() { try { var j = JSON.parse(localStorage.getItem(LS_HID) || '{}'); return j && typeof j === 'object' ? j : {}; } catch (e) { return {}; } }
  function setOcultas(o) { try { localStorage.setItem(LS_HID, JSON.stringify(o)); } catch (e) {} }
  function activo() { try { return typeof _activeConvId !== 'undefined' ? (_activeConvId || '') : ''; } catch (e) { return ''; } }
  function locales() { try { return typeof _loadSessions === 'function' ? (_loadSessions() || []).filter(Boolean) : []; } catch (e) { return []; } }
  function cuando(ts) { try { return typeof _fmtConvDate === 'function' ? _fmtConvDate(ts) : new Date(ts).toLocaleString(); } catch (e) { return ''; } }

  /* ───────────────────────── la lista del servidor ───────────────────────── */
  function pedir(todas) {
    if (typeof authedFetch !== 'function') return Promise.resolve(false);
    var h = todas ? S.ht : S.hg, cab = {}; if (h) cab['If-None-Match'] = '"' + h + '"';
    return authedFetch('/api/conversaciones?action=lista' + (todas ? '&todas=1' : ''), { headers: cab }).then(function (r) {
      if (!r) return false;
      try { var tk = r.headers && r.headers.get && r.headers.get('x-conv-pase'); if (tk) S.tk = tk; } catch (e) {}
      if (r.status === 304) { S.at = Date.now(); return true; }
      if (r.status === 404 || r.status === 400 || r.status === 405) { S.servidor = false; return false; }   /* un servidor anterior: la lista de siempre */
      if (!r.ok) return false;
      return r.json().then(function (j) {
        if (j && j.ok === false && j.reason) { S.servidor = false; return false; }   /* aquí el historial no vive en el disco: la lista de siempre */
        if (!j || !j.ok || !Array.isArray(j.filas)) return false;
        S.servidor = true; S.preparando = !!j.preparando; S.at = Date.now();
        if (todas) { S.t = j; S.ht = j.preparando ? '' : (j.h || ''); } else { S.g = j; S.hg = j.preparando ? '' : (j.h || ''); }
        return true;
      });
    }).catch(function () { S.errores++; return false; });
  }
  /** Trae la lista (la del modo en uso) y repinta. Varias llamadas seguidas hacen una sola petición. */
  function refrescar() {
    if (S.servidor === false) return Promise.resolve(false);
    if (S.pidiendo) return S.pidiendo;
    if (S.servidor === null && Date.now() - (S.intento || 0) < 1500) return Promise.resolve(false);   /* sin sesión todavía: no se insiste a cada repintado */
    S.intento = Date.now();
    var todas = modo() === 'todas';
    S.pidiendo = pedir(todas).then(function (ok) {
      S.pidiendo = null;
      if (ok) { try { pintar(); } catch (e) {} try { W.dispatchEvent(new CustomEvent('bytgon:convs', { detail: { build: BUILD } })); } catch (e) {} if (S.preparando) setTimeout(refrescar, 2500); }
      else if (S.servidor === false) { try { W.renderConversationsList(); } catch (e) {} }
      return ok;
    });
    return S.pidiendo;
  }

  /* ───────────────────────── filas: las de la central + las de este navegador que aún no han llegado ───────────────────────── */
  var SALUDO = /^(?:(?:hola+|holi+|buenas(?:\s+(?:tardes|noches))?|buenos\s+d[ií]as|hey+|hi|hello|ok(?:ay)?|vale|oye|una\s+cosa|bytgon)\b[\s,.!¡?¿:;\-–—]*)+/i;
  function tituloLocal(s) {   /* igual que en el servidor: lo primero con contenido que escribió el usuario, sin el saludo */
    var reserva = '';
    try { var ms = s.messages || []; for (var i = 0; i < ms.length; i++) { var m = ms[i]; if (!m || m.role !== 'user' || typeof m.content !== 'string') continue; var t = m.content.replace(/\s+/g, ' ').trim(); if (t.length < 2) continue; if (!reserva) reserva = t; var sin = t.replace(SALUDO, ''); if (sin.length >= 12) { sin = sin.charAt(0).toUpperCase() + sin.slice(1); return sin.length > 90 ? sin.slice(0, 88) + '…' : sin; } } } catch (e) {}
    return reserva ? (reserva.length > 90 ? reserva.slice(0, 88) + '…' : reserva) : String(s.summary || 'Conversación');
  }
  function refsDeLocal(s) {
    var out = ['c:' + cleanId(s.id)], id = String(s.id || '');
    if (/^repo:history\//.test(id)) out.push('p:' + id.slice(5));
    if (s.source_path) out.push('p:' + s.source_path); if (s.repo_path) out.push('p:' + s.repo_path);
    return out;
  }
  /** Las filas a enseñar. o = { modo: 'grupos'|'todas', q: filtro, max, conOcultas } */
  function filas(o) {
    o = o || {}; var m = o.modo || modo(), data = m === 'todas' ? S.t : S.g, base = data && data.filas ? data.filas : [], out = [], vistas = {}, i, j;
    for (i = 0; i < base.length; i++) { var f = base[i]; vistas[f.ref] = 1; if (f.m) for (j = 0; j < f.m.length; j++) vistas[f.m[j]] = 1; out.push(f); }
    if (data) {
      var ls = locales();
      for (i = 0; i < ls.length; i++) {
        var s = ls[i]; if (!s.id || !((s.messages || []).length || s.message_count)) continue;
        var rs = refsDeLocal(s), ya = false; for (j = 0; j < rs.length; j++) if (vistas[rs[j]]) { ya = true; break; }
        if (ya) continue; vistas[rs[0]] = 1;
        out.push({ ref: 'l:' + s.id, id: s.id, k: 'local', ti: tituloLocal(s), n: s.message_count || (s.messages || []).length, up: s.savedAt || 0 });
      }
      out.sort(function (a, b) { return (b.up || 0) - (a.up || 0); });
    }
    if (!o.conOcultas) { var hid = ocultas(); out = out.filter(function (f) { return !hid[f.ref]; }); }
    if (o.sinBreves) out = out.filter(function (f) { return !f.br || esActiva(f); });
    var q = norm(o.q != null ? o.q : ''); if (q) { var ws = q.split(/\s+/).filter(Boolean); out = out.filter(function (f) { var t = norm(f.ti); for (var k = 0; k < ws.length; k++) if (t.indexOf(ws[k]) < 0) return false; return true; }); }
    if (o.max > 0) out = out.slice(0, o.max);
    return out;
  }
  function esActiva(f) {
    var a = activo(); if (!a) return false; var ca = 'c:' + cleanId(a), pa = /^repo:history\//.test(a) ? 'p:' + a.slice(5) : '';
    if (f.k === 'local') return f.id === a;
    if (f.ref === ca || (pa && f.ref === pa)) return true;
    if (f.m) for (var i = 0; i < f.m.length; i++) if (f.m[i] === ca || (pa && f.m[i] === pa)) return true;
    return false;
  }
  var MOTIVO = { 'new-chat': 'copia al empezar otra', 'switch': 'copia al cambiar de conversación', 'manual-clear': 'copia al limpiar el chat', 'manual': 'guardada a mano', 'idle-sleep': 'copia en reposo' };
  function motivo(f) { if (f.k === 'viva') return 'en tu central'; if (f.k === 'local') return 'en este navegador'; if (f.imp) return 'importada'; var m = String(f.mot || ''); if (/^daily-/.test(m)) return 'copia diaria'; return MOTIVO[m] || 'copia'; }

  /* ───────────────────────── pintar ───────────────────────── */
  function htmlFila(f, todas, mini) {
    var on = esActiva(f), icono = f.k === 'local' ? 'save' : (f.k === 'copia' ? (f.imp ? 'download' : 'archive') : 'message-square');
    var meta = '<span>' + esc(cuando(f.up)) + '</span>';
    if (!mini) { meta += '<i>·</i><span>' + (f.n === 1 ? '1 mensaje' : (Number(f.n) || 0) + ' mensajes') + '</span>';
      if (todas) meta += '<i>·</i><span>' + esc(motivo(f)) + '</span>';
      else if (f.copias > 0) meta += '<i>·</i><span>' + (f.copias === 1 ? '1 copia' : f.copias + ' copias') + '</span>';
      else if (f.k === 'local') meta += '<i>·</i><span>en este navegador</span>'; }
    return '<div class="cx-row' + (on ? ' on' : '') + '" role="button" tabindex="0" data-ref="' + esc(f.ref) + '"' + (on ? ' aria-current="true"' : '') + ' title="' + esc(f.ti || 'Conversación') + '">' +
      '<span class="cx-ic" aria-hidden="true">' + ic(on ? 'message-square-text' : icono) + '</span>' +
      '<span class="cx-tx"><span class="cx-ti" translate="no">' + esc(f.ti || 'Conversación') + '</span>' + (f.t2 && !mini ? '<span class="cx-t2" translate="no">' + esc(f.t2) + '</span>' : '') + '<span class="cx-me">' + meta + '</span></span>' +
      (mini ? '' : '<button type="button" class="cx-x" data-ocultar="' + esc(f.ref) + '" title="Ocultar de la lista (no se borra nada)" aria-label="Ocultar de la lista">' + ic('eye-off') + '</button>') + '</div>';
  }
  function caja() { return D.getElementById('convList'); }
  /** Pinta la lista en #convList. Devuelve false si aún no puede (y entonces vale la lista de siempre). */
  function pintar() {
    var host = caja(); if (!host) return true;
    if (S.servidor === false) return false;
    var m = modo(), data = m === 'todas' ? S.t : S.g;
    if (!data) {
      refrescar();
      if (S.servidor === null && Date.now() - S.primera > 3500) return false;   /* la central tarda o no sabe: de momento, la lista de siempre */
      if (!host.querySelector('.cx-wait')) host.innerHTML = '<div class="cx-wait">Cargando tus conversaciones…</div>';
      host.classList.add('cx-host'); var e0 = D.getElementById('convEmpty'); if (e0) e0.style.display = 'none';
      return true;
    }
    if (Date.now() - S.at > 45000) refrescar();
    var todo = filas({ modo: m, q: S.q }), hid = Object.keys(ocultas()).length, lim = PAGINA + S.mas, breves = [];
    if (m === 'grupos' && !S.q) { breves = todo.filter(function (f) { return f.br && !esActiva(f); }); if (breves.length >= 3) todo = todo.filter(function (f) { return !f.br || esActiva(f); }); else breves = []; }
    var vis = todo.slice(0, lim);
    var sig = m + '|' + S.q + '|' + activo() + '|' + (m === 'todas' ? S.ht : S.hg) + '|' + todo.length + '|' + lim + '|' + hid + '|' + (S.preparando ? 'p' : '') + '|' + (vis[0] ? vis[0].ref + vis[0].up : '') + '|' + breves.length + (S.breves ? 'a' : '');
    if (sig === S.sig && host.querySelector('.cx-list')) return true; S.sig = sig;
    var foco = D.activeElement && D.activeElement.id === 'cxFind', pos = foco ? D.activeElement.selectionStart : 0, sc = host.querySelector('.cx-list') ? host.querySelector('.cx-list').scrollTop : 0;
    var h = '<div class="cx-bar"><div class="cx-seg" role="tablist" aria-label="Qué conversaciones enseñar">' +
      '<button type="button" role="tab" data-modo="grupos" aria-selected="' + (m === 'grupos') + '" title="Una fila por conversación: sus copias guardadas van dentro">Sin duplicados</button>' +
      '<button type="button" role="tab" data-modo="todas" aria-selected="' + (m === 'todas') + '" title="Cada archivo guardado, con sus copias por día">Todas</button></div></div>' +
      '<label class="cx-find"><span class="cx-find-ic" aria-hidden="true">' + ic('search') + '</span><input type="search" id="cxFind" placeholder="Buscar una conversación" autocomplete="off" spellcheck="false" aria-label="Buscar una conversación" value="' + esc(S.q) + '"></label>';
    if (!todo.length) h += '<div class="cx-wait">' + (S.q ? 'Ninguna conversación coincide.' : (S.preparando ? 'Preparando la lista de tus conversaciones…' : 'Aún no hay conversaciones guardadas.')) + '</div>';
    else { h += '<div class="cx-list" role="list">'; for (var i = 0; i < vis.length; i++) h += htmlFila(vis[i], m === 'todas', false);
      if (breves.length && todo.length <= vis.length) {   /* al final de la lista: las que se quedaron en el saludo */
        h += '<button type="button" class="cx-brv" data-breves="1" title="Se quedaron en el saludo: no llegaste a escribir nada con contenido" aria-expanded="' + (S.breves ? 'true' : 'false') + '"><span class="cx-brv-i" aria-hidden="true">' + ic('chevron-right') + '</span><span>' + breves.length + ' conversaciones muy cortas</span></button>';
        if (S.breves) for (var b = 0; b < breves.length; b++) h += htmlFila(breves[b], false, false);
      }
      h += '</div>'; }
    var cuenta = todo.length + breves.length; var pie = '<span>' + (cuenta === 1 ? '1 conversación' : cuenta + (m === 'todas' ? ' archivos' : ' conversaciones')) + '</span>';
    if (todo.length > vis.length) pie += '<button type="button" data-mas="1">Ver más</button>';
    if (hid) pie += '<button type="button" data-mostrar="1" title="Volver a enseñar las que ocultaste">' + (hid === 1 ? '1 oculta · mostrar' : hid + ' ocultas · mostrar') + '</button>';
    h += '<div class="cx-foot">' + pie + '</div>';
    host.classList.add('cx-host');
    host.innerHTML = W.BytgonEmoji && BytgonEmoji.html ? BytgonEmoji.html(h) : h;
    var e1 = D.getElementById('convEmpty'); if (e1) e1.style.display = 'none';
    var l = host.querySelector('.cx-list'); if (l && sc) l.scrollTop = sc;
    if (foco) { var inp = D.getElementById('cxFind'); if (inp) { try { inp.focus({ preventScroll: true }); inp.setSelectionRange(pos, pos); } catch (e) {} } }
    return true;
  }
  /** Una lista corta en otra caja (las recientes del sidebar). o = { max, mini } */
  function pintarEn(el, o) {
    if (!el) return 0; o = o || {}; var fs = filas({ modo: 'grupos', max: o.max || 6, sinBreves: true }), h = '';
    for (var i = 0; i < fs.length; i++) h += htmlFila(fs[i], false, o.mini !== false);
    var sig = h.length + ':' + activo() + ':' + (fs[0] ? fs[0].ref + fs[0].up : ''); if (el.__cxSig === sig) return fs.length; el.__cxSig = sig;
    el.innerHTML = W.BytgonEmoji && BytgonEmoji.html ? BytgonEmoji.html(h) : h; return fs.length;
  }
  function filaDe(ref) { var a = (S.g && S.g.filas) || [], b = (S.t && S.t.filas) || [], i; for (i = 0; i < a.length; i++) if (a[i].ref === ref) return a[i]; for (i = 0; i < b.length; i++) if (b[i].ref === ref) return b[i]; if (/^l:/.test(ref)) return { ref: ref, id: ref.slice(2), k: 'local' }; return null; }

  /* ───────────────────────── abrir ───────────────────────── */
  function puente() { try { return typeof _convSidebar !== 'undefined' && _convSidebar && typeof _convSidebar.setHistory === 'function' ? _convSidebar : null; } catch (e) { return null; } }
  function traer(ref, exacta) {
    return authedFetch('/api/conversaciones?action=abrir&ref=' + encodeURIComponent(ref) + (exacta ? '&exacta=1' : '')).then(function (r) { if (!r || !r.ok) return null; return r.json(); }).then(function (j) { return j && j.ok && Array.isArray(j.messages) ? j : null; }).catch(function () { return null; });
  }
  var RX_TK = /(\/api\/conversaciones\?action=media&h=[0-9a-f]{64}\.[a-z0-9]{1,5}&tk=)[^&"'\s]*/;
  function conPase(v, n) {   /* recorre un mensaje y pone el pase vigente en las direcciones de sus imágenes (sin tocar nada más) */
    if (!v || typeof v !== 'object' || n > 9) return; var ks = Array.isArray(v) ? null : Object.keys(v), len = ks ? ks.length : v.length;
    for (var i = 0; i < len; i++) { var k = ks ? ks[i] : i, x = v[k]; if (typeof x === 'string') { if (x.length < 400 && x.indexOf('action=media&h=') > 0) v[k] = x.replace(RX_TK, '$1' + S.tk); } else if (x && typeof x === 'object') conPase(x, n + 1); }
  }
  /* v278 · lo que se escribió en el cuadro del chat MIENTRAS se esperaba a la central manda sobre el borrador guardado */
  function reponer(w) { try { var b = D.getElementById('aiText'); if (b && w != null && b.value !== w) { b.value = w; b.dispatchEvent(new Event('input', { bubbles: true })); } } catch (e) {} }
  function mostrar(id, msgs, la, opts) {
    var p = puente(); if (!p) return false;
    var escrito = opts && typeof opts.__escrito === 'function' ? opts.__escrito() : null;
    if (S.tk) { try { for (var i = 0; i < msgs.length; i++) conPase(msgs[i], 0); } catch (e) {} }
    try { _setActiveConversationId(id, { url: !opts.skipUrl, replace: !!opts.replaceUrl }); } catch (e) {}
    p.setHistory(msgs);
    try { _ensureActivityLogForSession(msgs, la || null); } catch (e) {}
    try { recoverInterruptedLiveTurn(id); restoreConversationComposer(id); autoGrow(); } catch (e) {}
    reponer(escrito);
    try { W.renderConversationsList(); } catch (e) {}
    return true;
  }
  function local(id) { try { var s = typeof _getLocalSessionById === 'function' ? _getLocalSessionById(id) : null; return s && (s.messages || []).length ? s : null; } catch (e) { return null; } }
  /* después de enseñar la copia de este navegador: lo que la central tenga de más (otro aparato, mensajes recuperados) se funde */
  function alDia(ref, id) {
    traer(ref, false).then(function (r) {
      if (!r || !r.messages.length || activo() !== id) return;
      try { if (W.ConvSync && ConvSync.markPushed) ConvSync.markPushed(id, r.messages); } catch (e) {}
      try { W.dispatchEvent(new CustomEvent('bytgon:live-message', { detail: { id: id, messages: r.messages } })); } catch (e) {}
    });
  }
  /**
   * Abre una conversación por su id (el camino único). Devuelve true si la abrió; false = que lo intente el camino de siempre.
   * opts: { skipSaveCurrent, skipUrl, replaceUrl, ref, exacta, fila }
   */
  async function abrirId(id, item, opts) {
    opts = opts || {}; if (!id || !puente() || typeof authedFetch !== 'function') return false;
    if (S.servidor === false) return false;
    try { if (!opts.skipSaveCurrent && id !== activo() && typeof persistActiveConversationNow === 'function') persistActiveConversationNow('switch'); } catch (e) {}
    var ref = opts.ref || ('c:' + id), fila = opts.fila || null, s = local(id);
    if (s && !opts.exacta) {
      if (!mostrar(id, s.messages, s.la_log, opts)) return false;
      try { if (W.ConvSync && ConvSync.pullRemote) ConvSync.pullRemote(); } catch (e) {}
      aviso('Conversación abierta', 'ok'); alDia(ref, id); return true;
    }
    aviso('Abriendo la conversación…');
    var r = await traer(ref, !!opts.exacta);
    if (!r && fila && fila.m) { for (var i = 0; i < fila.m.length && !r; i++) if (fila.m[i] !== ref) r = await traer(fila.m[i], true); }   /* otra copia de la misma conversación */
    if (!r) { if (S.servidor === null) return false; return false; }
    var msgs = r.messages; try { var b = typeof loadMessagesFor === 'function' ? loadMessagesFor(r.id) : null; if (b && b.length > msgs.length) msgs = b; } catch (e) {}   /* lo último escrito aquí y aún sin subir */
    if (!mostrar(r.id, msgs, r.la_log, opts)) return false;
    try { if (W.ConvSync && ConvSync.markPushed) ConvSync.markPushed(r.id, r.messages); } catch (e) {}
    aviso(r.recuperados ? 'Conversación abierta · recuperados ' + r.recuperados + ' mensajes que faltaban' : 'Conversación abierta (' + msgs.length + ' mensajes)', 'ok');
    return true;
  }
  /** Abre una fila de la lista (o una referencia). */
  function abrir(x) {
    var f = typeof x === 'string' ? filaDe(x) : x; if (!f) return Promise.resolve(false);
    var id = f.k === 'local' ? f.id : (f.k === 'viva' ? f.id : 'repo:' + f.ruta), todas = modo() === 'todas' && f.k === 'copia';
    return W.loadConversationFromSession(id, { id: id }, { ref: f.k === 'local' ? 'c:' + cleanId(f.id) : f.ref, fila: f, exacta: todas });
  }

  /* ───────────────────────── enganches ───────────────────────── */
  function alPulsar(e) {
    var t = e.target; if (!t || !t.closest) return;
    var host = t.closest('.cx-host, [data-cx-lista]'); if (!host) return;
    var md = t.closest('[data-modo]'); if (md) { e.preventDefault(); setModo(md.getAttribute('data-modo')); S.mas = 0; S.sig = ''; pintar(); refrescar(); return; }
    var oc = t.closest('[data-ocultar]'); if (oc) { e.preventDefault(); e.stopPropagation(); var o = ocultas(); o[oc.getAttribute('data-ocultar')] = 1; setOcultas(o); S.sig = ''; pintar(); return; }
    if (t.closest('[data-mostrar]')) { e.preventDefault(); setOcultas({}); S.sig = ''; pintar(); return; }
    if (t.closest('[data-mas]')) { e.preventDefault(); S.mas += PAGINA; S.sig = ''; pintar(); return; }
    if (t.closest('[data-breves]')) { e.preventDefault(); S.breves = !S.breves; S.sig = ''; pintar(); return; }
    var row = t.closest('.cx-row'); if (row) { e.preventDefault(); abrir(row.getAttribute('data-ref')); }
  }
  D.addEventListener('click', alPulsar);
  D.addEventListener('keydown', function (e) { var t = e.target; if (!t || !t.classList || !t.classList.contains('cx-row')) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(t.getAttribute('data-ref')); } });
  D.addEventListener('input', function (e) { var t = e.target; if (!t || t.id !== 'cxFind') return; S.q = t.value; S.mas = 0; pintar(); });
  D.addEventListener('visibilitychange', function () { if (D.visibilityState === 'visible' && S.servidor && Date.now() - S.at > 20000) refrescar(); });
  W.addEventListener('bytgon:conv-index', function () { if (S.servidor) setTimeout(refrescar, 600); });

  W.renderConversationsList = function () {
    try { if (pintar()) return; } catch (e) { try { console.warn('[conversaciones] pintar', e); } catch (_) {} }
    try { var h = caja(); if (h) { h.classList.remove('cx-host'); S.sig = ''; } } catch (e) {}   /* la lista de siempre, con su propio estilo */
    if (typeof oldRender === 'function') return oldRender.apply(this, arguments);
  };
  W.loadConversationFromSession = async function (id, item, opts) {
    var caja = D.getElementById('aiText'), antes = caja ? caja.value : null;
    var escrito = function () { try { return caja && antes != null && caja.value !== antes ? caja.value : null; } catch (e) { return null; } };   /* v278 */
    try { if (await abrirId(id, item, Object.assign({}, opts || {}, { __escrito: escrito }))) return; } catch (e) { try { console.warn('[conversaciones] abrir', e); } catch (_) {} }
    var w = escrito();
    if (typeof oldLoad === 'function') { var r = await oldLoad.apply(this, arguments); reponer(w); return r; }
  };
  if (typeof oldRefresh === 'function') W.refreshRepoHistory = function () {
    var yo = this, args = arguments;
    if (S.servidor === true) { S.hg = ''; S.ht = ''; return refrescar(); }
    if (S.servidor === false) return oldRefresh.apply(yo, args);
    /* aún no se sabe si la central tiene la lista nueva: se le pregunta primero (así no se pide, además, el índice de antes) */
    S.intento = 0;
    return Promise.resolve(refrescar()).then(function (ok) { if (S.servidor === true) return ok; return oldRefresh.apply(yo, args); });
  };

  W.BytgonConvs = { build: BUILD, refrescar: refrescar, filas: filas, abrir: abrir, pintar: pintar, pintarEn: pintarEn, modo: modo, setModo: function (m) { setModo(m); S.sig = ''; return refrescar(); },
    recientes: function (n) { return filas({ modo: 'grupos', max: n || 6, sinBreves: true }); }, total: function () { return filas({ modo: 'grupos' }).length; }, buscar: function (q, n) { return filas({ modo: 'grupos', q: q, max: n || 8 }); },
    estado: function () { return { servidor: S.servidor, preparando: S.preparando, grupos: S.g ? S.g.filas.length : null, todas: S.t ? S.t.filas.length : null, modo: modo(), at: S.at }; } };
  function arrancar() { refrescar(); }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', arrancar); else setTimeout(arrancar, 0);
})();
