/* assets/panel/preguntas.js — Bytgon · v289 «Preguntas que se contestan»
 * =====================================================================================================================
 * Cuando la última respuesta del agente deja preguntas o decisiones para la persona, debajo sale la ficha «Tus respuestas»:
 * cada pregunta con sus opciones para marcar con un toque (una, varias, sí o no, texto libre, «Decide tú»; la recomendada va
 * señalada y, si una opción cuesta dinero o no se puede deshacer, su nota lo avisa) y dos botones:
 *   · Enviar respuestas  → manda UN mensaje con todo contestado y numerado («Mis respuestas: 1. pregunta → respuesta…»)
 *   · Guardar            → se quedan marcadas y van solas con el próximo mensaje que se envíe (por ejemplo «continúa»);
 *                          se ve en una barra encima de la caja de escribir, con su ✕ para no adjuntarlas
 * y tres atajos: «Aceptar lo recomendado», «Decide tú en todo» y «Explícamelo mejor» (pide al agente que lo explique con
 * palabras sencillas y vuelva a preguntar; lo ya marcado va con esa petición).
 * Si las opciones venían como lista de tareas, sus casillas del PROPIO MENSAJE también se marcan (van a la par con la ficha).
 * Las preguntas las detecta el núcleo (respuesta-core.js → preguntas); aquí solo se pintan, se recuerda lo marcado (por
 * conversación, en este navegador: sobrevive a repintados y recargas) y se envía.
 * Todo envío del panel pasa por #aiSend.onclick: se envuelve para anteponer las respuestas guardadas. Con el agente
 * trabajando no se toca nada. Lo que escribe el modelo se pinta SIEMPRE como texto (nunca como HTML).
 * ===================================================================================================================== */
(function () {
  'use strict';
  var D = document, W = window, LS = 'bytgon_pq_v1', BUILD = '289.0';
  function T(s) { try { return W.BytgonI18n && W.BytgonI18n.t ? W.BytgonI18n.t(s) : s; } catch (e) { return s; } }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function puente() { return W.AdminChatBridge || null; }
  function conv() { try { var b = puente(); return (b && b.getConvId && b.getConvId()) || 'sin-conversacion'; } catch (e) { return 'sin-conversacion'; } }
  function ocupado() { try { var b = puente(); return !!(b && b.isBusy && b.isBusy()); } catch (e) { return false; } }
  function huella(s) { var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }
  var ICO = {
    lista: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 17l2 2 4-4M3 7l2 2 4-4M13 6h8M13 12h8M13 18h8"/></svg>',
    ok: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>',
    enviar: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>',
    estrella: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
    guarda: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
    ojo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9.5 16h-19zM12 10v4.5M12 17.4v.1"/></svg>'
  };
  /* la nota de una opción avisa (en ámbar) si habla de dinero o de algo que no tiene vuelta atrás */
  var RE_OJO = /(?:gasta|cuesta|coste|de pago|cobra|[$€]|no se puede deshacer|irreversible|sin vuelta atr[aá]s|para siempre|se pierde|borra|elimina|spends?|costs?|paid|charge|undone|permanent|delete|lost)/i;

  /* ── lo marcado: { [conversación]: { k, r: { [n]: { o: [i…], x: 'texto', d: true } }, e: 'nuevo'|'marcando'|'guardado'|'enviado', adj, at, env } } ── */
  var E = {}; try { E = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { E = {}; }
  function guarda() { try { var ks = Object.keys(E); if (ks.length > 60) ks.sort(function (a, b) { return (E[a].at || 0) - (E[b].at || 0); }).slice(0, ks.length - 60).forEach(function (k) { delete E[k]; }); localStorage.setItem(LS, JSON.stringify(E)); } catch (e) { /* sin almacén: vale para esta visita */ } }
  var ACT = null, FOCO = null;

  function opsDe(q) { return q.tipo === 'sino' ? [{ t: T('Sí') }, { t: T('No') }] : (q.ops || []); }
  function resp(st, n) { return (st.r && st.r[n]) || null; }
  function contestada(st, n) { var r = resp(st, n); return !!(r && (r.d || (r.o && r.o.length) || (r.x && String(r.x).trim()))); }
  function cuantas(pq, st) { var c = 0; for (var i = 0; i < pq.length; i++) if (contestada(st, i)) c++; return c; }
  function fraseDe(q, r) {
    if (!r) return null; if (r.d) return T('Decide tú');
    var ops = opsDe(q), out = []; (r.o || []).forEach(function (i) { if (ops[i]) out.push(ops[i].t); });
    var x = r.x ? String(r.x).replace(/\s+/g, ' ').trim() : '';
    if (x) out.push(out.length ? T('además:') + ' ' + x : x);
    return out.length ? out.join('; ') : null;
  }
  /** el mensaje que recibe el agente: una línea numerada por pregunta */
  function texto(pq, st) {
    var L = [T('Mis respuestas:')];
    for (var i = 0; i < pq.length; i++) { var q = pq[i].q.length > 180 ? pq[i].q.slice(0, 178) + '…' : pq[i].q; L.push((i + 1) + '. ' + q + ' → ' + (fraseDe(pq[i], resp(st, i)) || T('(aún sin decidir)'))); }
    return L.join('\n');
  }

  /* ── la ficha ── */
  function pinta(pq, st) {
    var h = '<div class="pq" translate="no" data-pq-k="' + esc(st.k) + '" role="group" aria-label="' + esc(T('Tus respuestas')) + '">' +
      '<div class="pq-cab"><span class="pq-t">' + ICO.lista + '<span>' + esc(T('Tus respuestas')) + '</span></span><span class="pq-n" aria-live="polite"></span></div><ol class="pq-l">';
    for (var n = 0; n < pq.length; n++) {
      var q = pq[n], ops = opsDe(q), varias = q.tipo === 'varias', r = resp(st, n) || {}, conCaja = q.tipo === 'libre' || q.libre || r.x != null;
      h += '<li class="pq-q" data-n="' + n + '"><div class="pq-qt">' + esc(q.q) + (varias ? ' <em class="pq-var">' + esc(T('puedes marcar varias')) + '</em>' : '') + '</div>' +
        '<div class="pq-ops" role="' + (varias ? 'group' : 'radiogroup') + '" aria-label="' + esc(q.q) + '">';
      for (var i = 0; i < ops.length; i++) { var op = ops[i], ojo = !!(op.nota && RE_OJO.test(op.nota));
        h += '<button type="button" class="pq-o' + (op.rec ? ' pq-rec' : '') + (ojo ? ' pq-ojo' : '') + '" role="' + (varias ? 'checkbox' : 'radio') + '" aria-checked="false" data-pq="o" data-i="' + i + '"><span class="pq-ck">' + ICO.ok + '</span><span class="pq-ot">' + esc(op.e || op.t) + '</span>' +
          (op.nota ? '<em class="pq-no">' + (ojo ? ICO.ojo : '') + '<span>' + esc(op.nota) + '</span></em>' : '') + (op.rec ? '<em class="pq-re">' + ICO.estrella + esc(T('recomendada')) + '</em>' : '') + '</button>'; }
      h += '<button type="button" class="pq-o pq-d" role="' + (varias ? 'checkbox' : 'radio') + '" aria-checked="false" data-pq="d"><span class="pq-ck">' + ICO.ok + '</span><span class="pq-ot">' + esc(T('Decide tú')) + '</span></button>';
      if (!conCaja) h += '<button type="button" class="pq-o pq-x" data-pq="x"><span class="pq-ot">' + esc(T('Otra…')) + '</span></button>';
      h += '</div><input type="text" class="pq-in" maxlength="600" autocomplete="off" enterkeyhint="next" placeholder="' + esc(T('Escribe tu respuesta…')) + '" aria-label="' + esc(T('Escribe tu respuesta…')) + '"' + (conCaja ? '' : ' hidden') + ' value="' + esc(r.x || '') + '"></li>';
    }
    h += '</ol><div class="pq-pie"><button type="button" class="pq-b pq-env" data-pq="enviar">' + ICO.enviar + '<span>' + esc(T(pq.length === 1 ? 'Enviar respuesta' : 'Enviar respuestas')) + '</span></button>' +
      '<button type="button" class="pq-b pq-gua" data-pq="guardar">' + ICO.guarda + '<span>' + esc(T('Guardar')) + '</span></button>' +
      (pq.length > 1 ? '<button type="button" class="pq-m" data-pq="rec" hidden>' + esc(T('Aceptar lo recomendado')) + '</button><button type="button" class="pq-m" data-pq="todo">' + esc(T('Decide tú en todo')) + '</button>' : '') +
      '<button type="button" class="pq-m" data-pq="explica">' + esc(T('Explícamelo mejor')) + '</button></div>' +
      '<div class="pq-av" role="status" aria-live="polite"></div></div>';
    return h;
  }
  function ficha() { return ACT && ACT.chat ? ACT.chat.querySelector('.pq') : null; }
  /* ── las casillas del propio mensaje: si las opciones venían en una lista de tareas, también se marcan ahí ── */
  function norma(s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function casillas(burbuja, pq) {
    try {
      var lis = Array.prototype.filter.call(burbuja.querySelectorAll('li.rp-tarea'), function (li) { return !li.closest('.rp-aviso, .rp-cita'); });
      for (var n = 0; n < pq.length; n++) { var ops = pq[n].ops || [], varias = pq[n].tipo === 'varias';
        for (var i = 0; i < ops.length; i++) { var li = typeof ops[i].k === 'number' ? lis[ops[i].k] : null;
          if (!li || norma(li.textContent).indexOf(norma(ops[i].e || ops[i].t)) < 0) continue;                    /* si no cuadra con su texto, esa casilla se queda como está */
          li.classList.add('pq-marca'); li.setAttribute('data-pq-n', n); li.setAttribute('data-pq-i', i); li.setAttribute('role', varias ? 'checkbox' : 'radio'); li.setAttribute('tabindex', '0'); li.setAttribute('aria-checked', 'false'); }
        (pq[n].hk || []).forEach(function (k) { var lh = lis[k], tx = lh ? norma(lh.textContent) : ''; if (!lh || tx.length > 40) return;      /* el hueco («___», «Otra»): lleva a la caja de escribir de la ficha */
          lh.classList.add('pq-marca', 'pq-libre'); lh.setAttribute('data-pq-n', n); lh.setAttribute('role', 'button'); lh.setAttribute('tabindex', '0'); lh.setAttribute('aria-checked', 'false'); if (!tx) lh.setAttribute('data-pq-t', T('Escribe tu respuesta…')); }); }
    } catch (e) { /* sin casillas: queda la ficha */ }
  }
  function deCasilla(li) { var f = ficha(); return f && li ? f.querySelector('.pq-q[data-n="' + li.getAttribute('data-pq-n') + '"] [data-pq="o"][data-i="' + li.getAttribute('data-pq-i') + '"]') : null; }
  function tocaCasilla(li, ev) {
    if (!li.classList.contains('pq-libre')) { var b = deCasilla(li); if (b) accion(b, ev); return; }
    var f = ficha(), q = f && f.querySelector('.pq-q[data-n="' + li.getAttribute('data-pq-n') + '"]'), inp = q && q.querySelector('.pq-in'); if (!inp) return;
    ev.preventDefault(); var x = q.querySelector('[data-pq="x"]'); if (x) x.hidden = true; inp.hidden = false; try { inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); inp.focus({ preventScroll: true }); } catch (e) { /* sin foco */ }
  }
  function refresca(aviso) {
    var f = ficha(); if (!f || !ACT) return; var pq = ACT.pq, st = ACT.st, hayRec = false;
    f.querySelectorAll('.pq-q').forEach(function (li) {
      var n = +li.getAttribute('data-n'), r = resp(st, n) || {}, q = pq[n], ops = opsDe(q);
      li.classList.toggle('pq-hecha', contestada(st, n));
      li.querySelectorAll('[data-pq="o"]').forEach(function (b) { var on = !!(r.o && r.o.indexOf(+b.getAttribute('data-i')) >= 0); b.setAttribute('aria-checked', on ? 'true' : 'false'); b.classList.toggle('pq-on', on); });
      var d = li.querySelector('[data-pq="d"]'); if (d) { d.setAttribute('aria-checked', r.d ? 'true' : 'false'); d.classList.toggle('pq-on', !!r.d); }
      if (!contestada(st, n)) for (var i = 0; i < ops.length; i++) if (ops[i].rec) hayRec = true;
    });
    if (ACT.bur) ACT.bur.querySelectorAll('li.pq-marca').forEach(function (li) {
      var r = resp(st, +li.getAttribute('data-pq-n')) || {}, on = li.classList.contains('pq-libre') ? !!(r.x && String(r.x).trim()) : !!(r.o && r.o.indexOf(+li.getAttribute('data-pq-i')) >= 0);
      if ((li.getAttribute('aria-checked') === 'true') === on) return;
      li.setAttribute('aria-checked', on ? 'true' : 'false'); li.classList.toggle('rp-hecha', on); var cj = li.querySelector(':scope > .rp-casilla'); if (cj) cj.innerHTML = on ? ICO.ok : '';
    });
    var c = cuantas(pq, st), nn = f.querySelector('.pq-n'), tx = c + ' / ' + pq.length;
    if (nn && nn.textContent !== tx) nn.textContent = tx;
    f.classList.toggle('pq-guardada', st.e === 'guardado' && st.adj !== false && c > 0);
    var be = f.querySelector('[data-pq="enviar"]'); if (be) be.disabled = !c;
    var bg = f.querySelector('[data-pq="guardar"]'); if (bg) bg.disabled = !c;
    var br = f.querySelector('[data-pq="rec"]'); if (br) br.hidden = !hayRec;
    var bt = f.querySelector('[data-pq="todo"]'); if (bt) bt.hidden = c >= pq.length;
    var bx = f.querySelector('[data-pq="explica"]'); if (bx) bx.hidden = c >= pq.length;
    if (aviso != null) { var av = f.querySelector('.pq-av'); if (av) av.textContent = aviso; }
    barra();
  }
  function toca() { if (!ACT) return; var st = ACT.st; st.at = Date.now(); if (st.e === 'nuevo') st.e = 'marcando'; E[ACT.c] = st; guarda(); }

  /** la llama respuesta.js al repintar: quita la ficha anterior (y recuerda dónde estaba escribiendo la persona) */
  function quita(chat) {
    try {
      (chat || D).querySelectorAll('.pq').forEach(function (x) { x.remove(); });
    } catch (e) { /* nada */ }
    ACT = null; setTimeout(barra, 0);   /* si en este mismo repintado se vuelve a montar la ficha, la barra ni parpadea */
  }
  /** la llama respuesta.js con las preguntas de la última respuesta del agente; true = hay ficha (o se acaban de enviar) */
  function monta(chat, fila, burbuja, pq) {
    try {
      if (!pq || !pq.length || !burbuja) { barra(); return false; }
      /* la ficha es de ESTE mensaje: si el agente vuelve a hacer las mismas preguntas en otro mensaje, empieza sin marcas */
      var tm = ''; try { var bc = fila && fila.querySelector('[data-copy]'), ix = bc ? +bc.getAttribute('data-copy') : -1, hh = puente() && puente().getHistory ? puente().getHistory() : null, mm = hh && ix >= 0 ? hh[ix] : null; if (mm && typeof mm.content === 'string') tm = huella(mm.content); } catch (e) { tm = ''; }
      var c = conv(), k = huella(JSON.stringify(pq)) + (tm ? '.' + tm : ''), st = E[c];
      if (!st || st.k !== k) st = { k: k, r: {}, e: 'nuevo', at: Date.now() };
      else if (st.e === 'enviado' && Date.now() - (st.env || 0) > 6000) { st.e = 'guardado'; st.adj = true; }   /* se dio por enviado y el mensaje no salió: vuelve a estar pendiente */
      if (st.e === 'enviado') { ACT = null; barra(); return true; }
      ACT = { c: c, k: k, pq: pq, st: st, chat: chat, bur: burbuja };
      burbuja.insertAdjacentHTML('afterend', pinta(pq, st)); casillas(burbuja, pq);
      refresca(st.e === 'guardado' && st.adj !== false && cuantas(pq, st) ? T('Guardadas: irán con tu próximo mensaje.') : null);
      var ae = D.activeElement;   /* si la persona estaba escribiendo en una caja de la ficha y el repintado se la llevó, vuelve el cursor a su sitio */
      if (FOCO && FOCO.k === k && FOCO.n != null && (!ae || ae === D.body || !ae.isConnected)) { var inp = chat.querySelector('.pq .pq-q[data-n="' + FOCO.n + '"] .pq-in'); if (inp && !inp.hidden) { try { inp.focus({ preventScroll: true }); if (FOCO.p != null) inp.setSelectionRange(FOCO.p, FOCO.p); } catch (e) { /* sin foco */ } } }
      return true;
    } catch (e) { return false; }
  }

  /* ── la barra de encima de la caja de escribir: «tus respuestas irán con tu próximo mensaje» ── */
  function barra() {
    try {
      var b = D.getElementById('pqBar'), pend = ACT && ACT.st.e !== 'enviado' && ACT.st.adj !== false ? cuantas(ACT.pq, ACT.st) : 0;
      if (!pend) { if (b) b.remove(); return; }
      var tx = T('Tus respuestas irán con tu próximo mensaje') + ' · ' + pend + ' / ' + ACT.pq.length;
      if (!b) {
        var fila = D.querySelector('.chat-composer-inner .cc-row'); if (!fila) return;
        b = D.createElement('div'); b.id = 'pqBar'; b.setAttribute('translate', 'no'); b.setAttribute('role', 'status');
        b.innerHTML = '<span class="pq-bt">' + ICO.lista + '<span class="pq-btx"></span></span><button type="button" class="pq-bb" data-pq="ahora">' + esc(T('Enviar ahora')) + '</button><button type="button" class="pq-bx" data-pq="soltar" title="' + esc(T('No adjuntarlas')) + '" aria-label="' + esc(T('No adjuntarlas')) + '">' + ICO.x + '</button>';
        fila.parentNode.insertBefore(b, fila);
      }
      var s = b.querySelector('.pq-btx'); if (s && s.textContent !== tx) s.textContent = tx;
    } catch (e) { /* sin barra */ }
  }

  /* ── enviar ── */
  function marca() { return T('Mis respuestas:'); }
  function dadoPorEnviado() { if (!ACT) return; var st = ACT.st; st.e = 'enviado'; st.env = Date.now(); st.at = Date.now(); E[ACT.c] = st; guarda(); var f = ficha(); if (f) f.remove(); ACT = null; barra(); }
  function envia() {
    if (!ACT) return; var pq = ACT.pq, st = ACT.st;
    if (!cuantas(pq, st)) return refresca(T('Marca al menos una respuesta.'));
    var b = puente(), caja = D.getElementById('aiText');
    if (!b || !b.sendUserMessage || ocupado()) { st.e = 'guardado'; st.adj = true; toca(); return refresca(T('El agente está trabajando: se quedan guardadas e irán con tu próximo mensaje.')); }
    var borrador = caja && caja.value && caja.value.indexOf(marca()) < 0 ? caja.value.trim() : '';
    var t = texto(pq, st) + (borrador ? '\n\n' + borrador : '');
    var ok = false; try { ok = b.sendUserMessage(t) !== false; } catch (e) { ok = false; }
    if (ok) dadoPorEnviado(); else { st.e = 'guardado'; st.adj = true; toca(); refresca(T('No se pudo enviar ahora: se quedan guardadas.')); }
  }
  /** «Explícamelo mejor»: pide al agente que explique con palabras sencillas lo que falta por decidir y vuelva a preguntarlo. Lo ya marcado va en el mismo mensaje. */
  function explica() {
    if (!ACT) return; var pq = ACT.pq, st = ACT.st, b = puente(), caja = D.getElementById('aiText');
    if (!b || !b.sendUserMessage || ocupado()) return refresca(T('El agente está trabajando: espera a que termine para pedírselo.'));
    var c = cuantas(pq, st), t;
    if (c) t = texto(pq, st) + '\n\n' + T('Antes de decidir lo que falta, explícamelo con palabras sencillas: qué gano y qué pierdo con cada opción y cuál me recomiendas. Después vuelve a preguntármelo.');
    else { var L = [T('Antes de decidir, explícame estas preguntas con palabras sencillas: qué gano y qué pierdo con cada opción y cuál me recomiendas. Después vuelve a preguntármelas.')]; for (var i = 0; i < pq.length; i++) L.push((i + 1) + '. ' + (pq[i].q.length > 180 ? pq[i].q.slice(0, 178) + '…' : pq[i].q)); t = L.join('\n'); }
    var borrador = caja && caja.value && caja.value.indexOf(marca()) < 0 ? caja.value.trim() : ''; if (borrador) t += '\n\n' + borrador;
    var ok = false; try { ok = b.sendUserMessage(t) !== false; } catch (e) { ok = false; }
    if (!ok) return refresca(T('No se pudo enviar ahora.'));
    if (c) dadoPorEnviado();
  }
  /** justo antes de CUALQUIER envío del panel: si hay respuestas marcadas sin enviar, van delante de lo escrito */
  function antesDeEnviar() {
    if (!ACT || ocupado()) return; var st = ACT.st, caja = D.getElementById('aiText'); if (!caja) return;
    if (caja.value.indexOf(marca()) >= 0) { if (st.e !== 'enviado') setTimeout(dadoPorEnviado, 0); return; }      /* ya van dentro (botón «Enviar respuestas») */
    if (st.e === 'enviado' || st.adj === false || !cuantas(ACT.pq, st)) return;
    var mio = caja.value.trim(); if (!mio && st.e !== 'guardado') return;                                          /* sin texto y sin haberlas guardado: no se manda nada a escondidas */
    caja.value = texto(ACT.pq, st) + (mio ? '\n\n' + mio : '');
    setTimeout(dadoPorEnviado, 0);
  }
  function engancha() {
    var s = D.getElementById('aiSend'); if (!s || s.__pq289) return !!(s && s.__pq289);
    var nat = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'onclick'); if (!nat || !nat.set || !nat.get) return false;
    var dentro = nat.get.call(s);
    var envoltura = function () { try { antesDeEnviar(); } catch (e) { /* un fallo aquí no impide enviar */ } return typeof dentro === 'function' ? dentro.apply(this, arguments) : undefined; };
    try {
      Object.defineProperty(s, 'onclick', { configurable: true, get: function () { return typeof dentro === 'function' ? envoltura : null; }, set: function (fn) { if (fn === envoltura) return; dentro = typeof fn === 'function' ? fn : null; nat.set.call(s, dentro ? envoltura : null); } });   /* (quien guarda el manejador y lo devuelve después, devuelve la envoltura: se deja como está) */
      nat.set.call(s, typeof dentro === 'function' ? envoltura : null); s.__pq289 = true; return true;
    } catch (e) { return false; }
  }

  /* ── los toques ── */
  function accion(el, ev) {
    var a = el.getAttribute('data-pq'); if (!a) return;
    if (a === 'ahora') { ev.preventDefault(); return envia(); }
    if (a === 'soltar') { ev.preventDefault(); if (ACT) { ACT.st.adj = false; if (ACT.st.e === 'guardado') ACT.st.e = 'marcando'; ACT.st.at = Date.now(); E[ACT.c] = ACT.st; guarda(); refresca(T('No se adjuntarán. Puedes enviarlas con «Enviar respuestas».')); } return; }
    if (!ACT) return; var st = ACT.st, pq = ACT.pq, li = el.closest('.pq-q'), n = li ? +li.getAttribute('data-n') : -1, q = n >= 0 ? pq[n] : null;
    ev.preventDefault();
    if (a === 'o' && q) { var i = +el.getAttribute('data-i'), r = st.r[n] || (st.r[n] = {}), o = r.o || [];
      if (q.tipo === 'varias') { var p = o.indexOf(i); if (p >= 0) o.splice(p, 1); else o.push(i); o.sort(function (x, y) { return x - y; }); r.o = o; delete r.d; }
      else { var era = o.length === 1 && o[0] === i; st.r[n] = era ? {} : { o: [i] }; var inp = li.querySelector('.pq-in'); if (inp && !era) inp.value = ''; }   /* una sola respuesta: opción y texto se excluyen */
      toca(); return refresca(''); }
    if (a === 'd' && q) { var rd = st.r[n] || {}; st.r[n] = rd.d ? {} : { d: true }; var in2 = li.querySelector('.pq-in'); if (in2 && st.r[n].d) in2.value = ''; toca(); return refresca(''); }
    if (a === 'x' && q) { var in3 = li.querySelector('.pq-in'); if (in3) { in3.hidden = false; el.hidden = true; try { in3.focus(); } catch (e) { /* sin foco */ } } return; }
    if (a === 'rec') { for (var k = 0; k < pq.length; k++) { if (contestada(st, k)) continue; var ops = opsDe(pq[k]); for (var j = 0; j < ops.length; j++) if (ops[j].rec) { st.r[k] = { o: [j] }; break; } } toca(); return refresca(''); }
    if (a === 'todo') { for (var m = 0; m < pq.length; m++) if (!contestada(st, m)) st.r[m] = { d: true }; toca(); return refresca(''); }
    if (a === 'guardar') { if (!cuantas(pq, st)) return refresca(T('Marca al menos una respuesta.')); st.e = 'guardado'; st.adj = true; toca(); return refresca(T('Guardadas: irán con tu próximo mensaje.')); }
    if (a === 'enviar') return envia();
    if (a === 'explica') return explica();
  }
  D.addEventListener('click', function (ev) { var el = ev.target && ev.target.closest ? ev.target.closest('[data-pq]') : null; if (!el || !el.closest('.pq, #pqBar')) return; try { accion(el, ev); } catch (e) { /* un botón no tumba el chat */ } });
  /* una casilla del propio mensaje = el botón de su opción en la ficha */
  D.addEventListener('click', function (ev) { var t = ev.target, li = t && t.closest ? t.closest('li.pq-marca') : null; if (!li || !ACT || t.closest('a, button, input, textarea, .rp-code')) return; try { tocaCasilla(li, ev); } catch (e) { /* nada */ } });
  D.addEventListener('keydown', function (ev) { var li = ev.target; if ((ev.key !== 'Enter' && ev.key !== ' ') || !li || !li.classList || !li.classList.contains('pq-marca') || !ACT) return; try { tocaCasilla(li, ev); } catch (e) { /* nada */ } });
  D.addEventListener('input', function (ev) {
    var el = ev.target; if (!el || !el.classList || !el.classList.contains('pq-in') || !ACT) return;
    var li = el.closest('.pq-q'), n = li ? +li.getAttribute('data-n') : -1, q = ACT.pq[n]; if (!q) return;
    apuntaFoco(el); var r = ACT.st.r[n] || (ACT.st.r[n] = {}), v = el.value; if (v.trim()) { r.x = v; delete r.d; if (q.tipo !== 'varias') delete r.o; } else delete r.x;
    toca(); refresca('');
  });
  D.addEventListener('keydown', function (ev) {
    var el = ev.target; if (ev.key !== 'Enter' || !el || !el.classList || !el.classList.contains('pq-in')) return;
    ev.preventDefault(); var todas = Array.prototype.slice.call(el.closest('.pq').querySelectorAll('.pq-in:not([hidden])')), i = todas.indexOf(el), sig = todas[i + 1] || el.closest('.pq').querySelector('[data-pq="enviar"]');
    if (sig) try { sig.focus(); } catch (e) { /* sin foco */ }
  });
  /* dónde está escribiendo: se apunta mientras la caja tiene el cursor y se olvida cuando la persona se va a otra parte */
  function apuntaFoco(el) { if (!el || !el.classList || !el.classList.contains('pq-in') || !ACT) return; var li = el.closest('.pq-q'); FOCO = { k: ACT.k, n: li ? li.getAttribute('data-n') : null, p: el.selectionStart }; }
  D.addEventListener('focusin', function (ev) { var el = ev.target; if (el && el.classList && el.classList.contains('pq-in')) apuntaFoco(el); else FOCO = null; });
  D.addEventListener('keyup', function (ev) { apuntaFoco(ev.target); });
  D.addEventListener('pointerdown', function (ev) { var el = ev.target; if (!(el && el.classList && el.classList.contains('pq-in'))) FOCO = null; }, true);
  W.addEventListener('storage', function (ev) { if (ev.key !== LS) return; try { E = JSON.parse(ev.newValue || '{}') || {}; } catch (e) { /* se queda lo que había */ } });

  var veces = 0; (function espera() { if (engancha() || ++veces > 80) return; setTimeout(espera, 250); })();
  W.BytgonPreguntas = { build: BUILD, monta: monta, quita: quita, _texto: texto, _estado: function () { return { act: ACT ? { k: ACT.k, n: ACT.pq.length, c: cuantas(ACT.pq, ACT.st), e: ACT.st.e, adj: ACT.st.adj } : null, enganchado: !!(D.getElementById('aiSend') || {}).__pq289 }; } };
})();
