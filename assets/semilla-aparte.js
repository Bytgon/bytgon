/* assets/semilla-aparte.js — 📦 «Guardado aparte» y el escáner, dentro del Semilla Lab (v223)
 * ====================================================================
 * Tres cosas que la página del Semilla Lab le pide a /api/retirados:
 *   SeedAparte.boot()            → pinta la tarjeta «Guardado aparte»
 *   SeedAparte.guard()           → antes de construir o publicar: ¿el servidor en marcha es el de los archivos del disco?
 *                                  (si no, la semilla o la actualización saldría incompleta: se avisa y no se construye)
 *   SeedAparte.renderScan(el, scan, again)
 *                                → cuando el escáner para una construcción: qué encontró y «esto no es un secreto»
 * Usa lo que la página ya tiene (idToken, toast). Sin dependencias. Nada de aquí borra archivos.
 * ==================================================================== */
(function () {
  'use strict';
  var V = '223';
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function $(s, r) { return (r || document).querySelector(s); }
  function say(m, ms) { try { if (typeof window.toast === 'function') window.toast(m, ms || 5000); } catch (e) {} }
  function kb(n) { n = Number(n) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : (n / 1024).toFixed(1) + ' KB'; }
  function ico(id) { return '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-' + id + '"/></svg>'; }
  function token() { return typeof window.idToken === 'function' ? window.idToken() : Promise.reject(new Error('Sin sesión')); }
  async function call(action, body) {
    var tok = await token();
    var r = await fetch('/api/retirados?action=' + encodeURIComponent(action), body !== undefined
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body) }
      : { headers: { Authorization: 'Bearer ' + tok } });
    var d = await r.json().catch(function () { return {}; });
    if (!r.ok && d.ok !== true) { var e = new Error(d.error || ('HTTP ' + r.status)); e.status = r.status; e.data = d; throw e; }
    return d;
  }

  /* ───────── ¿se puede construir? ───────── */
  function paintFresco(f) {
    var box = $('#frescoNote'); if (!box) return;
    if (f && f.seguro === false) {
      box.innerHTML = ico('triangle-alert') + ' <b>Reinicia Bytgon antes de crear una semilla o lanzar una actualización.</b> ' + esc(f.aviso || '') +
        ' <span class="faint">(el servidor arrancó el ' + esc(new Date(f.arrancado).toLocaleString()) + ((f.posteriores || []).length ? '; en el disco hay archivos más nuevos: ' + esc((f.posteriores || []).slice(0, 4).join(', ')) : '') + ')</span>';
      box.classList.remove('hidden');
    } else box.classList.add('hidden');
  }
  /** true = adelante. Si el servidor no sabe contestar (anterior a la v223) no se bloquea nada. */
  async function guard() {
    try {
      var f = await call('fresco');
      paintFresco(f);
      if (f.seguro === false) { say('Reinicia Bytgon antes de construir: el servidor en marcha es anterior a lo instalado', 8000); var b = $('#frescoNote'); if (b && b.scrollIntoView) b.scrollIntoView({ block: 'center', behavior: 'smooth' }); return false; }
      return true;
    } catch (e) { return true; }
  }

  /* ───────── la tarjeta «Guardado aparte» ───────── */
  function row(p) { return '<div class="ap-it"><span class="mono">' + esc(p.path) + '</span>' + (p.size ? ' <span class="faint">' + kb(p.size) + '</span>' : '') + (p.why ? '<br><span class="faint">' + esc(p.why) + '</span>' : '') + '</div>'; }
  function paint(d) {
    var box = $('#aparteBox'); if (!box) return;
    var guardados = 0; (d.lotes || []).forEach(function (l) { guardados += (l.items || []).length; });
    var h = '<div class="flex" style="margin-bottom:8px;flex-wrap:wrap">' +
      '<span class="pill">' + ico('package') + ' ' + d.lista + ' en la lista de retirados</span>' +
      '<span class="pill">' + guardados + ' guardados aparte aquí</span>' +
      (d.pendientes.length ? '<span class="pill" style="border-color:var(--brote)">' + d.pendientes.length + ' pendientes</span>' : '') +
      (d.cambiados.length ? '<span class="pill">' + d.cambiados.length + ' se quedan (los cambiaste)</span>' : '') +
      (d.conservados.length ? '<span class="pill">' + d.conservados.length + ' devueltos por ti</span>' : '') + '</div>';
    if (d.central) h += '<div class="faint" style="font-size:11.5px;margin-bottom:8px">Esta es la central que publica: aquí lo retirado lo mueve el instalador de cada versión. Lo que se queda en su sitio porque es tuyo (' + d.pendientes.length + ') <b>ya no viaja</b> en semillas ni actualizaciones.</div>';
    if (d.pendientes.length && !d.central) {
      h += '<div class="seedrow" style="display:block"><b>Pendientes de guardar aparte</b> <span class="faint">— se hace solo unos minutos después de arrancar; o ahora:</span> ' +
        '<button class="sm brote" id="apNow">' + ico('package') + ' Guardar aparte ahora</button><div class="ap-list">' + d.pendientes.map(row).join('') + '</div></div>';
    } else if (d.pendientes.length) {
      h += '<details class="updet"><summary>ver lo que se queda en su sitio en esta central (' + d.pendientes.length + ')</summary><div class="ap-list">' + d.pendientes.map(row).join('') + '</div></details>';
    }
    if (d.cambiados.length) h += '<details class="updet"><summary>se quedan porque los has cambiado (' + d.cambiados.length + ')</summary><div class="ap-list">' + d.cambiados.map(row).join('') +
      '</div><div class="faint" style="font-size:11px">Solo se aparta lo que está exactamente como se repartió. Para apartarlos igualmente: <span class="mono">node scripts/retirar.mjs --aplicar --forzar ruta</span></div></details>';
    if (d.conservados.length) h += '<details class="updet"><summary>los devolviste a su sitio: no se vuelven a retirar (' + d.conservados.length + ')</summary><div class="ap-list">' + d.conservados.map(row).join('') + '</div></details>';
    if (!(d.lotes || []).length) h += '<div class="dim" style="font-size:12px">Aquí no hay nada guardado aparte todavía.</div>';
    (d.lotes || []).forEach(function (l) {
      if (l.manual) { h += '<div class="seedrow"><div class="nm"><b class="mono">' + esc(d.carpeta + '/' + l.lote) + '</b><br><span class="faint">guardado a mano por una versión anterior' + (l.indice ? ' · su <span class="mono">INDICE.md</span> dice qué es cada cosa y de dónde venía' : '') + '</span></div></div>'; return; }
      h += '<div class="seedrow" style="display:block"><div class="flex"><div class="nm" style="flex:1"><b class="mono">' + esc(d.carpeta + '/' + l.lote) + '</b><br><span class="faint">' + l.items.length + ' archivos · al llegar a la v' + esc(l.version || '?') +
        (l.at ? ' · ' + esc(new Date(l.at).toLocaleString()) : '') + '</span></div><button class="sm" data-undo="' + esc(l.lote) + '">' + ico('refresh-cw') + ' Devolver a su sitio</button></div>' +
        '<details class="updet" style="margin-top:6px"><summary>ver los ' + l.items.length + ' archivos</summary><div class="ap-list">' + l.items.map(row).join('') + '</div></details></div>';
    });
    if (d.permitidos) h += '<div class="faint" style="font-size:11px;margin-top:8px">El escáner de semillas tiene ' + d.permitidos + ' hallazgo' + (d.permitidos === 1 ? '' : 's') + ' marcado' + (d.permitidos === 1 ? '' : 's') + ' por ti como «no es un secreto» (<span class="mono">.bytgon-sync/semilla-permitidos.json</span>).</div>';
    box.innerHTML = h;
    var now = $('#apNow', box);
    if (now) now.onclick = async function () {
      now.disabled = true;
      try { var r = await call('aplicar', {}); say(r.archivados.length ? 'Guardados aparte ' + r.archivados.length + ' archivos (nada se ha borrado)' : 'No había nada que guardar aparte'); } catch (e) { say('No se pudo: ' + e.message, 7000); }
      boot();
    };
    Array.prototype.forEach.call(box.querySelectorAll('[data-undo]'), function (b) {
      b.onclick = async function () {
        var lote = b.getAttribute('data-undo');
        if (!window.confirm('¿Devolver a su sitio los archivos de ' + lote + '?\nNo se pisa nada: si en el sitio ya hay otro archivo, ese se queda. Lo que devuelvas no se volverá a retirar.')) return;
        b.disabled = true;
        try {
          var r = await call('deshacer', { lote: lote });
          say('Devueltos ' + r.devueltos.length + ' archivos' + (r.ocupados.length ? ' · ' + r.ocupados.length + ' se quedan en el lote (su sitio está ocupado)' : ''), 6000);
        } catch (e) { say('No se pudo: ' + e.message, 7000); }
        boot();
      };
    });
  }
  async function boot() {
    var box = $('#aparteBox'); if (!box) return;
    try { var d = await call('estado'); paint(d); paintFresco(d.fresco); }
    catch (e) {
      box.innerHTML = '<span class="dim">' + (e.status === 404 ? 'Esta parte llega al reiniciar Bytgon.' : 'No se pudo leer: ' + esc(e.message)) + '</span>';
    }
  }

  /* ───────── el escáner paró una construcción ───────── */
  function renderScan(el, scan, again) {
    if (!el || !scan || !scan.blocking) return false;
    var list = (scan.secrets || []).filter(function (s) { return !s.allowed; });
    var h = '<div class="bignote" style="display:block">' + ico('triangle-alert') + ' <b>El escáner ha parado la construcción: ' + list.length + ' posible' + (list.length === 1 ? '' : 's') + ' secreto' + (list.length === 1 ? '' : 's') + ' en lo que iba a viajar.</b>' +
      '<div class="faint" style="font-size:11.5px;margin:4px 0 8px">Lo normal es que lo sean: quita el valor del archivo (o saca el archivo de lo que viaja) y vuelve a construir. Si esa clave llegó a salir en una semilla o actualización anterior, <b>cámbiala en el servicio que la emitió</b>. Marca «no es un secreto» solo si es un ejemplo o un valor público. Aquí nunca se enseña el valor entero.</div>' +
      '<div class="ap-list">' + list.map(function (s) {
        return '<label class="ap-it" style="display:block;cursor:pointer"><input type="checkbox" data-allow="' + esc(s.id) + '"> <span class="mono">' + esc(s.path) + ':' + esc(s.line) + '</span> — ' + esc(s.que) + ' <span class="faint mono">' + esc(s.hint || '') + '</span><span class="faint"> · marcar: no es un secreto</span></label>';
      }).join('') + '</div>' +
      '<div class="flex" style="margin-top:8px"><button class="sm" data-allow-go disabled>Permitir los marcados y volver a construir</button></div></div>';
    el.innerHTML = h;
    var go = el.querySelector('[data-allow-go]');
    var boxes = el.querySelectorAll('[data-allow]');
    Array.prototype.forEach.call(boxes, function (b) { b.onchange = function () { go.disabled = !el.querySelector('[data-allow]:checked'); }; });
    go.onclick = async function () {
      var ids = Array.prototype.map.call(el.querySelectorAll('[data-allow]:checked'), function (b) { return b.getAttribute('data-allow'); });
      if (!ids.length) return;
      go.disabled = true;
      try { await call('permitir', { ids: ids }); say('Anotado. Volviendo a construir…'); if (typeof again === 'function') again(); }
      catch (e) { say('No se pudo: ' + e.message, 7000); go.disabled = false; }
    };
    return true;
  }

  /* estilos mínimos de las listas (la página pone el resto) */
  try {
    var st = document.createElement('style');
    st.textContent = '.ap-list{margin-top:6px;max-height:260px;overflow:auto;border-top:1px solid var(--line,rgba(127,127,127,.25))}.ap-it{padding:6px 2px;border-bottom:1px solid var(--line,rgba(127,127,127,.18));font-size:12px;line-height:1.45;word-break:break-word}#frescoNote{margin-bottom:12px}';
    document.head.appendChild(st);
  } catch (e) {}

  window.SeedAparte = { version: V, boot: boot, guard: guard, renderScan: renderScan, call: call };
})();
