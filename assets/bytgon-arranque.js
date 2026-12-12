/* assets/bytgon-arranque.js — 🐲 Bytgon · v253 · «PRIMER ARRANQUE» en el panel
 * Quien instala Bytgon y conecta su cuenta gratuita de Bytgon API tiene que poder escribir «hola» y recibir respuesta.
 * window.BytgonArranque:
 *   enganchar(AI_PROVIDERS)   el modelo de serie del ⭐ Router deja de ir escrito a fuego: se lee en vivo (gratuito si la cuenta no tiene saldo)
 *   estado() · cargar(fresco) lo que dice el servidor (GET /api/arranque): saldo, «sin saldo», gratuitos de serie, dónde recargar
 *   modeloDeSerie() · deSerie(proveedor) · esDeSerie(proveedor, automático)
 *   aviso(contenedor, forzar) el aviso de primer arranque: «Conectar mi cuenta gratuita de Bytgon API» + «o usa tu propia clave o modelos locales»
 *   conectar() · trasConectar(cuenta, error)
 *   esOferta(texto) · usarGratuito()   bajo un fallo por saldo, el botón «Seguir con el modelo gratuito»
 * Reglas: lo que el usuario elige a mano se respeta siempre (aquí solo se decide cuando NO ha elegido modelo); el identificador del
 * gratuito no se guarda como «elegido» (se lee en vivo cada vez); lo que viene de fuera se pinta con textContent; sin el servidor
 * nuevo (o sin saber el saldo) todo sigue como antes. */
(function () {
  'use strict';
  if (window.BytgonArranque) return;
  var V = '253';
  var ROUTER = 'bytgon_router';
  var LS = 'bytgon_arranque_v1', SS_CON = 'bytgon_pa_conectando', SS_OCULTO = 'bytgon_noprov_hidden';
  var FRASE_OFERTA = 'Para seguir gratis, cambia al modelo gratuito';          /* la misma de lib/pa-fallos.js */
  var CONTINUA = 'Continúa exactamente donde te quedaste: responde a mi último mensaje.';   /* empieza como los «continúa» automáticos que el índice de memoria no guarda como dichos por el usuario (lib/mm-index-worker.js, AUTO_USER) */
  var T = {
    titulo: 'Conecta tu cuenta gratuita y empieza a chatear.',
    sub: 'Un clic, sin copiar claves. Incluye un modelo gratuito para empezar.',
    conectar: 'Conectar mi cuenta gratuita de Bytgon API',
    abriendo: 'Abriendo Bytgon API…',
    otra: 'o usa tu propia clave o modelos locales',
    ocultar: 'Ocultar este aviso',
    seguir: 'Seguir con el modelo gratuito',
    recargar: 'Recargar saldo',
    abrirPanel: 'Abrir mi panel de Bytgon API',
    abrirHttps: 'Abrir Bytgon por https',
    pegar: 'Pega aquí tu clave de Bytgon API',
    guardar: 'Guardar',
    listo: 'Cuenta conectada. Ya puedes escribir.',
    listoGratis: 'Tu cuenta no tiene saldo: usarás el modelo gratuito «{m}». Cuando recargues podrás usar cualquier otro.',
    listoPago: 'Usarás «{m}». Puedes cambiar de modelo cuando quieras en el selector.',
    cerrar: 'Cerrar',
    guardando: 'Comprobando…'
  };
  /* la vuelta de «conectar con un clic» llega en la almohadilla; el chat la cambia enseguida por la de la conversación: se guarda nada más cargar */
  var HASH0 = ''; try { HASH0 = String(location.hash || ''); if (HASH0.indexOf('router-connected=') < 0 && HASH0.indexOf('router-error=') < 0) HASH0 = ''; } catch (e) { HASH0 = ''; }
  function hashDeVuelta() { var h = HASH0; HASH0 = ''; return h; }
  var S = { datos: null, at: 0, cargando: null, sinApi: false, pago: '', stream: null, obs: null, raf: 0, errorCon: '', errorPegar: false, alt: '', tKeys: 0 };

  function aviso1(msg, tipo) { try { if (typeof toast === 'function') toast(msg, tipo || 'ok'); } catch (e) {} }
  function lista() { try { return typeof authedFetch === 'function' && typeof currentUser !== 'undefined' && !!currentUser; } catch (e) { return false; } }
  function $(id) { return document.getElementById(id); }

  /* ───────── estado (lo que sabe el servidor) ───────── */
  try { var j0 = JSON.parse(localStorage.getItem(LS) || 'null'); if (j0 && j0.d && typeof j0.d === 'object' && Date.now() - Number(j0.at) < 24 * 3600e3) { S.datos = j0.d; S.at = Number(j0.at) || 0; } } catch (e) {}
  function guardar() { try { localStorage.setItem(LS, JSON.stringify({ at: S.at, d: S.datos })); } catch (e) {} }
  function resumir(j) {
    return { clave: !!j.clave, conectada: !!j.conectada, leido: !!j.leido, sin_saldo: j.sin_saldo === true ? true : (j.sin_saldo === false ? false : null), saldo: typeof j.saldo === 'number' ? j.saldo : null, moneda: j.moneda || null,
      gratis: { chat: String((j.gratis && j.gratis.chat) || ''), image: String((j.gratis && j.gratis.image) || '') }, de_pago: String(j.de_pago || ''),
      panel: String(j.panel || ''), recarga: String((j.recarga && j.recarga.url) || ''), router: String(j.router || ''), conexion: j.conexion && typeof j.conexion === 'object' ? { posible: !!j.conexion.posible, texto: String(j.conexion.texto || ''), alternativa: String(j.conexion.alternativa || '') } : null };
  }
  function emitir() { try { document.dispatchEvent(new CustomEvent('bytgon:arranque', { detail: { datos: S.datos } })); } catch (e) {} }
  function cargar(fresco) {
    if (S.sinApi) return Promise.resolve(S.datos);
    if (S.cargando && !fresco) return S.cargando;
    var p = (async function () {
      for (var i = 0; i < 60 && !lista(); i++) await new Promise(function (r) { setTimeout(r, 700); });
      if (!lista()) return S.datos;
      S.intento = Date.now();
      try {
        var r = await authedFetch('/api/arranque?origen=' + encodeURIComponent(location.origin) + (fresco ? '&fresh=1' : ''));
        if (r.status === 404) { S.sinApi = true; return S.datos; }                      /* servidor anterior a la v253: nada cambia */
        var j = await r.json().catch(function () { return null; });
        if (r.ok && j && j.ok) { S.datos = resumir(j); S.at = Date.now(); guardar(); sincronizar(); emitir(); }
      } catch (e) { /* sin conexión con el propio Bytgon: se queda lo sabido */ }
      return S.datos;
    })();
    S.cargando = p; p.then(function () { if (S.cargando === p) S.cargando = null; }, function () { if (S.cargando === p) S.cargando = null; });
    return p;
  }
  function estado() { return S.datos; }
  function gratis() { var d = S.datos; return (d && d.gratis && d.gratis.chat) || ''; }

  /* ───────── el modelo de serie del ⭐ Router ───────── */
  function modeloDeSerie() { var d = S.datos; if (d && d.sin_saldo === true && d.gratis && d.gratis.chat) return d.gratis.chat; return S.pago || (d && d.de_pago) || ''; }
  function enganchar(P) {
    try {
      var r = P && P[ROUTER]; if (!r || r.__pa) return false;
      var d = Object.getOwnPropertyDescriptor(r, 'defaultModel'); if (d && typeof d.value === 'string') S.pago = d.value;
      Object.defineProperty(r, 'defaultModel', { configurable: true, enumerable: true, get: modeloDeSerie, set: function (v) { if (typeof v === 'string' && v) S.pago = v; } });
      Object.defineProperty(r, '__pa', { value: true, enumerable: false });
      return true;
    } catch (e) { return false; }
  }
  function mapa() { try { return (typeof aiKeysMap === 'function' ? aiKeysMap() : JSON.parse(localStorage.getItem('bytgon_ai_keys_map') || '{}')) || {}; } catch (e) { return {}; } }
  /** ¿está el modelo del Router «en automático»? (el usuario no ha elegido ninguno en este navegador) */
  function automatico() { var m = mapa(); return !(m[ROUTER] && m[ROUTER].model); }
  /** para el envío: ¿el modelo de este turno es el de serie? (el servidor decide entonces con el saldo de ese momento) */
  function deSerie(proveedor) {
    if (proveedor !== ROUTER || !automatico()) return false;
    var v = ''; try { v = String(($('aiModel') || {}).value || '').trim(); } catch (e) { v = ''; }   /* un modelo tecleado en el campo y aún sin guardar es una elección: se respeta */
    return !v || v === modeloDeSerie() || v === S.pago || v === gratis();
  }
  /** para el arranque en un navegador nuevo: lo «automático» que dice el servidor ¿es solo el de serie? (entonces no se guarda como elegido) */
  function esDeSerie(proveedor, auto) { if (proveedor !== ROUTER) return false; if (auto && auto.free_default === true) return true; var s = auto && auto.source && auto.source.model; return !(s === 'last_used' || s === 'settings'); }
  function ponerCampo(id) {
    try { var mi = $('aiModel'); if (!mi || !id || mi.value === id) return false; mi.value = id; mi.dispatchEvent(new Event('input')); return true; } catch (e) { return false; }   /* «input» repinta el selector; «change» (que guarda) no se lanza */
  }
  /** con el Router elegido y sin modelo elegido a mano, el campo enseña SIEMPRE el de serie de ahora */
  function sincronizar() {
    try { var sel = $('aiProvider'), mi = $('aiModel'); if (!sel || !mi || sel.value !== ROUTER || !automatico() || document.activeElement === mi) return false; var s = modeloDeSerie(); return s ? ponerCampo(s) : false; } catch (e) { return false; }
  }

  /* ───────── estilos (día y noche de la casa) ───────── */
  function estilos() {
    if ($('pa-estilos')) return;
    var st = document.createElement('style'); st.id = 'pa-estilos';
    st.textContent = [
      '#ccNoProvider.pa-aviso,#paListo.pa-aviso{display:grid!important;grid-template-columns:auto minmax(0,1fr) auto;gap:10px 14px!important;align-items:center!important;margin:0 0 10px;padding:12px 40px 12px 14px!important;border-radius:14px;border:1px solid rgba(18,71,217,.24);background:rgba(18,71,217,.06);color:inherit;font-size:13.5px;line-height:1.45;position:relative;outline-offset:2px}',
      'html[data-bytheme="night"] #ccNoProvider.pa-aviso{border-color:rgba(130,170,255,.34);background:rgba(120,165,255,.10)}',
      '#paListo.pa-aviso{grid-template-columns:auto minmax(0,1fr);border-color:rgba(22,163,74,.42);background:rgba(22,163,74,.09)}html[data-bytheme="night"] #paListo.pa-aviso{border-color:rgba(74,222,128,.4);background:rgba(74,222,128,.10)}',
      '.pa-aviso .pa-ico{display:flex;align-items:center}.pa-aviso .pa-ico img{display:block;width:30px;height:30px}',
      '.pa-aviso .pa-txt{min-width:0}.pa-aviso .pa-txt b{display:block;font-size:14.5px}.pa-aviso .pa-sub{display:block;opacity:.78;font-size:12.5px}',
      '.pa-aviso .pa-acc{display:flex;flex-direction:column;align-items:stretch;gap:2px;min-width:0}',
      '.pa-btn{appearance:none;font:inherit;font-weight:650;font-size:13.5px;line-height:1.2;color:#fff;background:#1247d9;border:1px solid #1247d9;border-radius:10px;padding:10px 16px;min-height:40px;cursor:pointer;text-align:center;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;user-select:none;-webkit-user-select:none}',
      '.pa-btn:hover{background:#0c36ad;border-color:#0c36ad}.pa-btn:disabled{opacity:.6;cursor:default}.pa-btn:focus-visible,.pa-btn2:focus-visible,.pa-cerrar:focus-visible{outline:2px solid #27d3f5;outline-offset:2px}',
      'html[data-bytheme="night"] .pa-btn{background:#2f5fe8;border-color:#2f5fe8}html[data-bytheme="night"] .pa-btn:hover{background:#2552d4;border-color:#2552d4}',
      '.pa-btn2{appearance:none;font:inherit;font-size:12.5px;line-height:1.3;color:inherit;background:transparent;border:0;border-radius:8px;padding:7px 8px;cursor:pointer;text-decoration:underline;text-underline-offset:2px;text-align:center;display:inline-flex;align-items:center;justify-content:center;user-select:none;-webkit-user-select:none}',
      '.pa-btn2:hover{background:rgba(127,127,127,.14)}',
      '.pa-cerrar{appearance:none;position:absolute;top:6px;right:6px;width:30px;height:30px;display:grid;place-items:center;font:inherit;font-size:19px;line-height:1;color:inherit;opacity:.6;background:transparent;border:0;border-radius:8px;cursor:pointer;padding:0;user-select:none;-webkit-user-select:none}.pa-cerrar:hover{opacity:1;background:rgba(127,127,127,.16)}',
      '.pa-nota{grid-column:1 / -1;font-size:12.5px;line-height:1.45;padding:9px 11px;border-radius:10px;background:rgba(212,160,23,.14);border:1px solid rgba(212,160,23,.4)}.pa-nota[hidden]{display:none}.pa-nota p{margin:0 0 8px}.pa-nota p:last-child{margin:0}',
      '.pa-pegar{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pa-pegar input{flex:1 1 200px;min-width:0;font:inherit;font-size:13px;padding:9px 10px;border-radius:9px;border:1px solid rgba(127,127,127,.45);background:var(--panel,#fff);color:inherit;min-height:40px;box-sizing:border-box}',
      '.pa-oferta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.pa-oferta .pa-btn2{border:1px solid rgba(127,127,127,.4);text-decoration:none;padding:9px 14px;min-height:40px;font-size:13px}',
      /* teléfono: el aviso no puede comerse la pantalla (el compositor entero, por debajo de un tercio del alto: scripts/test-bytgon-ui.mjs) →
         sin icono ni subtítulo, título en dos líneas como mucho y los dos botones a todo el ancho (también bajo la «×», que está arriba) */
      '@media (max-width:760px){#ccNoProvider.pa-aviso,#paListo.pa-aviso{grid-template-columns:minmax(0,1fr);gap:6px!important;padding:10px 44px 10px 12px!important}.pa-aviso .pa-ico{display:none}.pa-aviso .pa-txt b{font-size:14px;line-height:1.3}#ccNoProvider.pa-aviso .pa-sub{display:none}#ccNoProvider.pa-aviso .pa-acc{align-items:stretch;gap:0;margin-right:-32px}#ccNoProvider.pa-aviso .pa-btn{width:100%;box-sizing:border-box;font-size:13px;padding:9px 12px}#ccNoProvider.pa-aviso .pa-otra{padding:4px 8px}#ccNoProvider.pa-aviso .pa-nota{margin-right:-32px}}',
      '@media (max-width:380px){#ccNoProvider.pa-aviso .pa-btn{font-size:12.5px;padding:9px 8px}}',   /* que «Conectar mi cuenta gratuita de Bytgon API» quepa en una línea también a 360 px */
      '@media (pointer:coarse){.pa-btn,.pa-oferta .pa-btn2,.pa-pegar input{min-height:44px}.pa-btn2{min-height:44px}.pa-cerrar{width:44px;height:44px;top:0;right:0}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /* ───────── el aviso de primer arranque ───────── */
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function pintarNota(d) {
    var n = d.querySelector('#paNota'); if (!n) return;
    while (n.firstChild) n.removeChild(n.firstChild);
    if (!S.errorCon) { n.hidden = true; return; }
    n.hidden = false; n.appendChild(el('p', '', S.errorCon));
    if (!S.errorPegar) return;
    /* desde esta dirección el Router no admite la vuelta: abrir por https si se conoce, o pegar la clave aquí mismo */
    var fila = el('div', 'pa-pegar');
    if (/^https:\/\/[^\s]+$/i.test(S.alt)) { var ah = el('a', 'pa-btn2', T.abrirHttps); ah.href = S.alt; ah.rel = 'noopener'; fila.appendChild(ah); }
    var a = el('a', 'pa-btn2', T.abrirPanel); a.href = ((S.datos && S.datos.panel) || 'https://api.bytgon.com/panel') + '#keys'; a.target = '_blank'; a.rel = 'noopener'; fila.appendChild(a);
    var inp = el('input'); inp.type = 'password'; inp.id = 'paClave'; inp.placeholder = T.pegar; inp.setAttribute('aria-label', T.pegar); inp.autocomplete = 'off'; inp.spellcheck = false; fila.appendChild(inp);
    var b = el('button', 'pa-btn', T.guardar); b.type = 'button'; b.id = 'paGuardar'; fila.appendChild(b);
    b.addEventListener('click', function (ev) { ev.preventDefault(); pegarClave(inp, b); });
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); pegarClave(inp, b); } });
    n.appendChild(fila);
  }
  /** Pinta el aviso (lo llama aiNoProviderNotice de admin.html cuando no hay ningún proveedor conectado). Devuelve true si lo ha pintado. */
  function aviso(inner, forzar) {
    if (!inner) return false;
    estilos();
    var d = el('div', 'pa-aviso'); d.id = 'ccNoProvider'; d.__byui = 1;   /* la capa de interfaz no lo reforma: ya viene compacto y con sus botones */
    d.setAttribute('role', 'region'); d.setAttribute('aria-label', T.titulo);
    var ico = el('div', 'pa-ico'); var im = document.createElement('img'); im.src = '/assets/bytgon-mark.svg?v=216'; im.alt = ''; im.width = 30; im.height = 30; ico.appendChild(im); d.appendChild(ico);
    var tx = el('div', 'pa-txt'); tx.appendChild(el('b', '', T.titulo)); tx.appendChild(el('span', 'pa-sub', T.sub)); d.appendChild(tx);
    var acc = el('div', 'pa-acc');
    var b1 = el('button', 'pa-btn pa-conectar', T.conectar); b1.type = 'button'; b1.id = 'paConectar'; acc.appendChild(b1);
    var b2 = el('button', 'pa-btn2 pa-otra', T.otra); b2.type = 'button'; b2.id = 'paOtra'; acc.appendChild(b2);
    d.appendChild(acc);
    var x = el('button', 'pa-cerrar', '×'); x.type = 'button'; x.id = 'ccNoProviderOk'; x.title = T.ocultar; x.setAttribute('aria-label', T.ocultar); d.appendChild(x);
    var n = el('div', 'pa-nota'); n.id = 'paNota'; n.hidden = true; n.setAttribute('role', 'status'); n.setAttribute('aria-live', 'polite'); d.appendChild(n);
    b1.addEventListener('click', function (ev) { ev.preventDefault(); conectar(b1); });
    b2.addEventListener('click', function (ev) { ev.preventDefault(); try { if (window.Nexus && Nexus.open) Nexus.open('proveedores'); } catch (e) {} });
    x.addEventListener('click', function (ev) { ev.preventDefault(); try { sessionStorage.setItem(SS_OCULTO, '1'); } catch (e) {} d.remove(); });
    inner.insertBefore(d, inner.firstChild);
    pintarNota(d);
    if (forzar) { d.style.outline = '2px solid #f59e0b'; setTimeout(function () { try { d.style.outline = ''; } catch (e) {} }, 1200); }
    return true;
  }
  function nota(texto, pegar, alternativa) { S.errorCon = String(texto || ''); S.errorPegar = !!pegar; S.alt = String(alternativa || ''); var d = $('ccNoProvider'); if (d && d.classList.contains('pa-aviso')) pintarNota(d); else { try { if (typeof aiNoProviderNotice === 'function') aiNoProviderNotice(true); } catch (e) {} } }

  /* ───────── conectar con un clic ───────── */
  async function conectar(btn) {
    if (!lista()) { aviso1('Un momento: la sesión todavía se está abriendo.', 'warn'); return false; }
    var rot = btn ? btn.textContent : ''; if (btn) { btn.disabled = true; btn.textContent = T.abriendo; }
    try {
      var r = await authedFetch('/api/router-connect?action=start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ origin: location.origin }) });
      var j = await r.json().catch(function () { return {}; });
      if (r.ok && j && j.ok && j.url) { try { sessionStorage.setItem(SS_CON, '1'); } catch (e) {} location.href = j.url; return true; }
      nota((j && j.error) || ('No se pudo iniciar la conexión (HTTP ' + r.status + ').'), !!(j && j.code === 'origen'), j && j.alternativa);
    } catch (e) { nota('No se pudo iniciar la conexión con Bytgon API: ' + ((e && e.message) || e), false); }
    if (btn) { btn.disabled = false; btn.textContent = rot; }
    return false;
  }
  async function pegarClave(inp, btn) {
    var k = String((inp && inp.value) || '').trim(); if (!k) { aviso1('Pega primero tu clave de Bytgon API.', 'warn'); return false; }
    if (!window.BytgonKeys || !BytgonKeys.add) { aviso1('No se pudo guardar la clave: recarga la página.', 'err'); return false; }
    var rot = btn.textContent; btn.disabled = true; btn.textContent = T.guardando;
    try {
      var j = await BytgonKeys.add(ROUTER, k, { label: 'pegada en el aviso', verify: true, primary: true });
      if (j && j.verify && j.verify.ok === false) { nota('La clave se ha guardado, pero Bytgon API no la acepta: ' + (j.verify.error || 'compruébala en tu panel.'), true, S.alt); btn.disabled = false; btn.textContent = rot; return false; }
      if (inp) inp.value = ''; S.errorCon = ''; listo('');
      return true;
    } catch (e) { nota('No se pudo guardar la clave: ' + ((e && e.message) || e), true, S.alt); btn.disabled = false; btn.textContent = rot; return false; }
  }
  /** la cuenta ya está conectada: proveedor elegido, modelo de serie puesto, aviso fuera y el cursor en el chat */
  function listo(cuenta) {
    try { var sel = $('aiProvider'); if (sel && sel.value !== ROUTER) { sel.value = ROUTER; sel.dispatchEvent(new Event('change')); } } catch (e) {}
    try { if (typeof aiNoProviderNotice === 'function') aiNoProviderNotice(false); } catch (e) {}
    cargar(true).then(function (d) {
      sincronizar();
      try { if (typeof aiNoProviderNotice === 'function') aiNoProviderNotice(false); } catch (e) {}
      var g = d && d.sin_saldo === true && d.gratis && d.gratis.chat;
      aviso1('Cuenta de Bytgon API conectada' + (cuenta ? ' (' + cuenta + ')' : '') + '.', 'ok');
      tarjetaListo(g ? T.listoGratis.replace('{m}', g) : (modeloDeSerie() ? T.listoPago.replace('{m}', modeloDeSerie()) : ''));
      try { var t = $('aiText'); if (t && !(window.matchMedia && matchMedia('(pointer:coarse)').matches)) t.focus(); } catch (e) {}
    });
  }
  /** Tras conectar: una tarjeta en el sitio del aviso que dice que ya se puede escribir y con qué modelo. Se quita sola. */
  function tarjetaListo(detalle) {
    try {
      var inner = document.querySelector('.chat-composer-inner'); if (!inner) return; estilos();
      var v = $('paListo'); if (v) v.remove();
      var d = el('div', 'pa-aviso pa-ok'); d.id = 'paListo'; d.setAttribute('role', 'status'); d.setAttribute('aria-live', 'polite');
      var ico = el('div', 'pa-ico'); var im = document.createElement('img'); im.src = '/assets/bytgon-mark.svg?v=216'; im.alt = ''; im.width = 30; im.height = 30; ico.appendChild(im); d.appendChild(ico);
      var tx = el('div', 'pa-txt'); tx.appendChild(el('b', '', T.listo)); if (detalle) tx.appendChild(el('span', 'pa-sub', detalle)); d.appendChild(tx);
      var x = el('button', 'pa-cerrar', '×'); x.type = 'button'; x.title = T.cerrar; x.setAttribute('aria-label', T.cerrar); d.appendChild(x);
      var fuera = function () { try { d.remove(); } catch (e) {} };
      x.addEventListener('click', function (ev) { ev.preventDefault(); fuera(); }); setTimeout(fuera, 15000); S.listoAt = Date.now();
      inner.insertBefore(d, inner.firstChild);
    } catch (e) {}
  }
  /** Vuelta de «conectar con un clic» (la llama assets/bytgon-keys.js). Devuelve true si la conexión salió del aviso del chat (entonces el usuario se queda en el chat). */
  function trasConectar(cuenta, error) {
    var mio = false; try { mio = sessionStorage.getItem(SS_CON) === '1'; sessionStorage.removeItem(SS_CON); } catch (e) {}
    if (error) { if (mio) nota('Bytgon API no ha completado la conexión: ' + error, /autorizada/i.test(String(error))); return mio; }
    S.errorCon = ''; listo(cuenta && cuenta !== 'ok' ? cuenta : '');
    return mio;
  }

  /* ───────── bajo un fallo por saldo: «Seguir con el modelo gratuito» ───────── */
  function esOferta(texto) { return typeof texto === 'string' && texto.indexOf(FRASE_OFERTA) >= 0; }
  function ocupado() { try { return !!(window.AdminChatBridge && AdminChatBridge.isBusy && AdminChatBridge.isBusy()); } catch (e) { return false; } }
  function ultimoEsOferta() {
    try { var h = window.AdminChatBridge && AdminChatBridge.getHistory ? AdminChatBridge.getHistory() : null; if (!h || !h.length) return false; var m = h[h.length - 1]; return !!(m && m.role === 'assistant' && esOferta(m.content)); } catch (e) { return false; }
  }
  function decorar() {
    S.raf = 0;
    try {
      var st = $('chatStream'); if (!st) return;
      var lj = $('paListo'); if (lj && Date.now() - (S.listoAt || 0) > 1500 && st.querySelector('.msg-row')) lj.remove();   /* ya se está chateando: la tarjeta de «cuenta conectada» sobra */
      var filas = st.querySelectorAll('.msg-row'); var ult = filas.length ? filas[filas.length - 1] : null;
      var debe = !!(ult && ult.classList.contains('assistant') && !ocupado() && ultimoEsOferta());
      var viejas = st.querySelectorAll('.pa-oferta');
      for (var i = 0; i < viejas.length; i++) if (!debe || !ult.contains(viejas[i])) viejas[i].remove();
      if (debe) {
        var b = ult.querySelector('.msg-bubble');
        if (b && !b.querySelector('.pa-oferta')) {
          estilos();
          var o = el('div', 'pa-oferta'); var s = el('button', 'pa-btn pa-seguir', T.seguir); s.type = 'button'; o.appendChild(s);
          var rec = (S.datos && S.datos.recarga) || ''; if (/^https?:\/\//i.test(rec)) { var a = el('a', 'pa-btn2 pa-recargar', T.recargar); a.href = rec; a.target = '_blank'; a.rel = 'noopener'; o.appendChild(a); }
          s.addEventListener('click', function (ev) { ev.preventDefault(); usarGratuito(s); });
          b.appendChild(o);
        }
      }
      if (Date.now() - Math.max(S.at, S.intento || 0) > 60000 && !ocupado()) cargar(false);       /* tras un turno, el saldo puede haber cambiado */
    } catch (e) {}
  }
  function pedirDecorar() { if (S.raf) return; S.raf = (window.requestAnimationFrame || setTimeout)(decorar, 16); }
  function vigilar() {
    try {
      var st = $('chatStream'); if (st === S.stream) return;
      if (S.obs) { try { S.obs.disconnect(); } catch (e) {} S.obs = null; }
      S.stream = st; if (!st || typeof MutationObserver !== 'function') return;
      S.obs = new MutationObserver(pedirDecorar); S.obs.observe(st, { childList: true }); pedirDecorar();
    } catch (e) {}
  }
  /** Un clic: se pone el modelo gratuito de serie y se retoma lo que falló. */
  async function usarGratuito(btn) {
    if (ocupado()) return false;
    if (btn) btn.disabled = true;
    var d = await cargar(true); var g = (d && d.gratis && d.gratis.chat) || '';
    if (!g) { aviso1('Ahora mismo Bytgon API no ofrece un modelo gratuito de texto. Recarga saldo o elige otro modelo.', 'warn'); if (btn) btn.disabled = false; return false; }
    try {
      var sel = $('aiProvider'); if (sel && sel.value !== ROUTER) { sel.value = ROUTER; sel.dispatchEvent(new Event('change')); }
      /* se quita el modelo elegido: vuelve el de serie, que sin saldo es el gratuito (leído en vivo). Si aún queda algo de saldo, el de serie
         sería el de pago: entonces sí se deja elegido el gratuito, porque es lo que se acaba de pedir. */
      var m = mapa(); if (m[ROUTER] && m[ROUTER].model) { delete m[ROUTER].model; if (typeof aiSaveKeysMap === 'function') aiSaveKeysMap(m); else localStorage.setItem('bytgon_ai_keys_map', JSON.stringify(m)); }
      if (modeloDeSerie() !== g && typeof aiSetProviderModel === 'function') aiSetProviderModel(ROUTER, g);
      ponerCampo(g);
    } catch (e) {}
    aviso1('Sigo con el modelo gratuito «' + g + '».', 'ok');
    try {
      var t = $('aiText'); var borrador = t ? t.value : '';
      var ok = !!(window.AdminChatBridge && AdminChatBridge.sendUserMessage && AdminChatBridge.sendUserMessage(CONTINUA));
      if (borrador && t) setTimeout(function () { try { if (!t.value) { t.value = borrador; t.dispatchEvent(new Event('input')); } } catch (e) {} }, 60);
      if (!ok && btn) btn.disabled = false;
      return ok;
    } catch (e) { if (btn) btn.disabled = false; return false; }
  }

  /* ───────── arranque ───────── */
  function arrancar() {
    cargar(false);
    setInterval(vigilar, 2000); vigilar();
    document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - Math.max(S.at, S.intento || 0) > 60000) cargar(false); });
    /* cambian las claves (se conecta o se quita una cuenta): el estado se vuelve a leer */
    document.addEventListener('bytgon:keys', function () { clearTimeout(S.tKeys); S.tKeys = setTimeout(function () { cargar(true); }, 400); });
    /* al cambiar de proveedor a mano, el campo del modelo vuelve a enseñar el de serie si no hay ninguno elegido */
    document.addEventListener('change', function (ev) { if (ev.target && ev.target.id === 'aiProvider') setTimeout(sincronizar, 0); }, true);
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(arrancar, 350); else document.addEventListener('DOMContentLoaded', function () { setTimeout(arrancar, 350); });

  window.BytgonArranque = { V: V, enganchar: enganchar, estado: estado, cargar: cargar, modeloDeSerie: modeloDeSerie, automatico: automatico, deSerie: deSerie, esDeSerie: esDeSerie, sincronizar: sincronizar,
    aviso: aviso, conectar: conectar, trasConectar: trasConectar, hashDeVuelta: hashDeVuelta, esOferta: esOferta, usarGratuito: usarGratuito, FRASE_OFERTA: FRASE_OFERTA, CONTINUA: CONTINUA, _S: S };
})();
