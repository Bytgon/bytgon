/* assets/auth-watchdog.js — Bytgon v165 · EL VIGÍA DE LA ENTRADA (arreglado) · v174: pase primero sin Firebase real
 * ============================================================================
 * PROBLEMA QUE RESUELVE (de raíz):
 *   Todas las páginas (admin y labs) ocultan su interfaz hasta que Firebase
 *   confirma la sesión con los servidores de Google. Si ese ida y vuelta no
 *   responde —dominio no autorizado en Firebase (p. ej. un subdominio nuevo),
 *   red bloqueada, Google lento— el callback NUNCA llega y la página se queda
 *   EN BLANCO para siempre, aunque el HTML cargara en medio segundo y el VPS
 *   esté perfecto. Ese es el "todo va lentísimo al entrar".
 *
 * QUÉ HACE:
 *   1. Cronometra la respuesta de Google. Si en 3,5 s no ha resuelto, deja de
 *      esperar y AVISA con un cartel claro (nunca más pantalla en blanco).
 *   2. Ofrece entrar con Google (el botón de la propia página) o con el PASE
 *      DE CASA (sesión de dueño de tu propia central, sin Google).
 *   3. Si ya tienes pase (window.BYTGON_LOCAL_SESSION), se calla y no molesta.
 *   4. Cero cambios en la lógica de las páginas. 100% aditivo.
 *
 * v165 — ARREGLO DEL FALSO "SDK AUSENTE":
 *   Las páginas cargan el SDK de Firebase ANTES de este script pero llaman a
 *   firebase.initializeApp() DESPUÉS. Preguntar firebase.auth() una sola vez
 *   al arrancar lanzaba "No Firebase App" → el vigía creía que el SDK no había
 *   llegado y en 0,8 s tapaba la pantalla a TODO el mundo con "No se pudo
 *   cargar el verificador de identidad", incluso cuando Google contestaba
 *   bien. Y si la sesión de Google se había perdido, el cartel escondía el
 *   botón "Continuar con Google" y el pase fallaba con "ya tiene dueño":
 *   el panel parecía colgado. Ahora esperamos a que exista la app, escuchamos
 *   de verdad, y el cartel SOLO sale si Google no contesta en 3,5 s.
 * ========================================================================== */
(function () {
  'use strict';
  if (window.__bytgonWatchdog) return;
  window.__bytgonWatchdog = true;

  var ESPERA_MS = 3500;   // Google tiene 3,5 s para contestar
  var SDK_MS = 2500;      // si en 2,5 s no hay SDK de Firebase, no llegó
  var TICK_MS = 120;
  var t0 = Date.now();
  var resuelto = false;
  var faltaSdk = false;
  var enganchado = false;

  // ¿ya entramos con el pase de casa? → nada que vigilar
  try { if (window.BYTGON_LOCAL_SESSION) return; } catch (e) {}

  // ¿la página pide Firebase? (los <script> del SDK van ANTES que este)
  var usaFirebase = false;
  try {
    usaFirebase = !!(window.firebase || document.querySelector('script[src*="firebase"]'));
  } catch (e) {}
  if (!usaFirebase) return; // página sin Google → el vigía no pinta nada

  /* v174 — PASE PRIMERO cuando esta casa NO tiene Firebase real (toda semilla nacida de la central).
     La semilla sanea las páginas: apiKey/authDomain/projectId de Firebase quedan como marcadores
     (TU_FIREBASE_API_KEY · TU-PROYECTO.firebaseapp.com · TU-PROYECTO-FIREBASE), así que el botón
     «Continuar con Google» abría el popup de Firebase y moría con «auth/api-key-not-valid». Ahora, si el
     servidor no verifica un proyecto real (BYTGON_FIREBASE_PROJECT = bytgon-local y sin override de
     /api/firebase-config) o la config incrustada es un marcador, el MISMO botón entra con Google por
     Bytgon ID (api/owner.js?action=google-start → bróker de api.bytgon.com → Google → de vuelta con el
     pase y la sesión local) y regresa a esta página; debajo se ofrece el Pase de Casa (código al correo o
     contraseña). Con Firebase real (la central o un usuario con su propio proyecto) no cambia nada. */
  function sinFirebaseReal() {
    var cfg = null;
    try { if (window.firebase && firebase.apps && firebase.apps.length) cfg = firebase.apps[0].options || null; } catch (e) {}
    var marcador = /TU[_-]PROYECTO|TU_FIREBASE/i;
    if (cfg && (!cfg.apiKey || marcador.test(String(cfg.apiKey)) || marcador.test(String(cfg.projectId || '')) || marcador.test(String(cfg.authDomain || '')))) return true;
    if (window.BYTGON_FIREBASE_CONFIG) return false;               // override activo del servidor → Firebase real
    return String(window.BYTGON_FIREBASE_PROJECT || '') === 'bytgon-local';
  }
  function pasePrimero() {
    try {
      if (!sinFirebaseReal()) return;
      var btn = document.getElementById('loginBtn');
      if (!btn || btn.getAttribute('data-bytgon-pase')) return;
      btn.setAttribute('data-bytgon-pase', '1');
      resolver();                                                   // la puerta correcta ya está en pantalla: sin cartel de «Google no contesta»
      var next = location.pathname + location.search;
      btn.addEventListener('click', function (ev) {
        ev.preventDefault(); ev.stopImmediatePropagation();         // gana al onclick de la página (que abriría el popup de Firebase)
        btn.disabled = true;
        location.href = '/api/owner?action=google-start&next=' + encodeURIComponent(next);
      }, true);
      var p = document.createElement('p');
      p.className = 'tiny'; p.style.marginTop = '12px';
      p.innerHTML = BytgonEmoji.html('Google entra por tu <b>Pase de Casa</b> y vuelve aquí. También puedes entrar con ' +
        '<a href="/pase.html?next=' + encodeURIComponent(next) + '" style="color:inherit;text-decoration:underline">código al correo o contraseña</a>.');
      btn.insertAdjacentElement('afterend', p);
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', pasePrimero); else pasePrimero();

  function quitarCartel() {
    var c = document.getElementById('bytgonWatchdog');
    if (c) c.remove();
  }
  function resolver() { resuelto = true; quitarCartel(); }

  // Escuchamos a Firebase en cuanto la página haya creado su app.
  function intentarEnganchar() {
    if (enganchado) return true;
    try {
      if (window.firebase && firebase.auth && firebase.apps && firebase.apps.length) {
        enganchado = true;
        firebase.auth().onAuthStateChanged(function () { resolver(); }, function () { resolver(); });
        try { if (firebase.auth().currentUser) resolver(); } catch (e) {}
        return true;
      }
    } catch (e) {}
    return false;
  }

  function tick() {
    if (resuelto) return;
    intentarEnganchar();
    var t = Date.now() - t0;
    if (!window.firebase && t >= SDK_MS) { faltaSdk = true; cartel(); return; }
    if (t >= ESPERA_MS) { cartel(); return; } // hay SDK pero Google no contesta
    setTimeout(tick, TICK_MS);
  }

  function cartel() {
    if (resuelto || document.getElementById('bytgonWatchdog')) return;
    if (!document.body) { setTimeout(cartel, 50); return; }
    var loginBtn = null;
    try { loginBtn = document.getElementById('loginBtn'); } catch (e) {}
    var puedeGoogle = !!(loginBtn && window.firebase);

    var d = document.createElement('div');
    d.id = 'bytgonWatchdog';
    d.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(8,14,28,.92);' +
      'display:flex;align-items:center;justify-content:center;padding:20px;' +
      'font:15px/1.6 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#e9eff8';
    d.innerHTML =
      BytgonEmoji.html('<div style="max-width:560px;background:#0f1626;border:1px solid #24324e;border-radius:16px;padding:24px 26px;box-shadow:0 30px 80px rgba(0,0,0,.55)">' +
        '<div style="font-size:18px;font-weight:800;margin-bottom:6px">' + (faltaSdk ? 'No se pudo cargar el verificador de identidad' : 'La verificación de Google no responde') + '</div>' +
        '<div style="color:#9fb0cc;font-size:13.5px">Tu Bytgon está bien y esta página ya cargó. Lo que no contesta es el paso de identificación con Google (típico si este dominio no está autorizado en Firebase, si la sesión caducó o si la red lo bloquea).</div>' +
        '<div style="margin:16px 0 6px;font-weight:700">Elige cómo entrar:</div>' +
        (puedeGoogle ? '<button id="wdGoogle" style="font:inherit;font-weight:800;background:#fff;color:#0c0d0d;border:0;border-radius:10px;padding:12px 20px;cursor:pointer;margin:0 6px 8px 0">Entrar con Google</button>' : '') +
        '<button id="wdPase" style="font:inherit;font-weight:800;background:#FFDA40;color:#0c0d0d;border:0;border-radius:10px;padding:12px 20px;cursor:pointer;margin:0 6px 8px 0">Activar el Pase de Casa y entrar</button>' +
        '<button id="wdEsperar" style="font:inherit;background:transparent;color:#9fb0cc;border:1px solid #2c3b58;border-radius:10px;padding:12px 16px;cursor:pointer;margin:0 0 8px 0">Seguir esperando a Google</button>' +
        '<div id="wdMsg" style="margin-top:12px;font-size:12.5px;color:#9fb0cc"></div>' +
        '<div style="margin-top:14px;font-size:11.5px;color:#6d7f9f">Arreglo permanente recomendado: añade este dominio en Firebase → Authentication → Settings → Authorized domains. Con el Pase de Casa activo, da igual lo que haga Google: entrarás siempre.</div>' +
      '</div>');
    document.body.appendChild(d);

    var msg = d.querySelector('#wdMsg');
    d.querySelector('#wdEsperar').onclick = function () { d.remove(); };
    var g = d.querySelector('#wdGoogle');
    if (g) g.onclick = function () { d.remove(); try { loginBtn.click(); } catch (e) {} };
    d.querySelector('#wdPase').onclick = async function () {
      msg.textContent = 'Activando…';
      try {
        var st = await fetch('/api/owner?action=status', { credentials: 'include' }).then(function (r) { return r.json(); });
        if (!st || st.enabled === false) {
          msg.innerHTML = 'El pase no está disponible en el servidor. Sube <b>api/owner.js</b> (v146+) y reinicia bytgon.';
          return;
        }
        var r2;
        if (st.is_owner) {
          r2 = await fetch('/api/owner?action=session', { credentials: 'include' }).then(function (r) { return r.json(); });
        } else if (st.claim_open) {
          r2 = await fetch('/api/owner?action=claim', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ label: 'Este navegador' })
          }).then(function (r) { return r.json(); });
        } else {
          /* v165: antes aquí se intentaba un "claim" que fallaba con "ya tiene
             dueño" y el usuario se quedaba sin salida. */
          msg.innerHTML = BytgonEmoji.html('Este Bytgon ya tiene dueño y este dispositivo aún no está en su lista. ' +
            (puedeGoogle ? 'Entra con <b>Google</b> (botón de arriba), o ' : 'O ') +
            'abre <a href="/pase.html" style="color:#FFDA40">/pase.html</a> desde tu PC principal, añade este dispositivo (o tu email con contraseña) y entra aquí por <a href="/pase.html" style="color:#FFDA40">/pase.html</a>.');
          return;
        }
        if (r2 && r2.ok && r2.token) {
          try { localStorage.setItem('bytgon_owner', '1'); } catch (e) {}
          try { if (r2.device_token) localStorage.setItem('bytgon_device', r2.device_token); } catch (e) {}
          msg.textContent = 'Pase activo. Entrando…';
          setTimeout(function () { location.reload(); }, 400);
        } else {
          BytgonEmoji.setText(msg, (r2 && r2.error) || 'No se pudo activar. Abre /pase.html para hacerlo con detalle.');
        }
      } catch (e) {
        BytgonEmoji.setText(msg, 'Error: ' + (e && e.message ? e.message : e));
      }
    };
  }

  tick();
})();
