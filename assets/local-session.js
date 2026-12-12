/* assets/local-session.js — Bytgon Desktop · sesión local automática (v48)
 * ====================================================================
 * SOLO actúa cuando la página se abre por loopback (127.0.0.1/localhost)
 * Y el servidor confirma modo local en /api/desktop-session. En la web
 * pública (Vercel, dominio del VPS…) este script NO hace nada: el login
 * Google de siempre queda intacto.
 *
 * Cómo funciona: si hay sesión local, envuelve firebase.auth() para que
 * exista un "usuario" cuyo getIdToken() devuelve el JWT local que TODOS
 * los endpoints admin ya aceptan (ver lib/desktop-local.js). Cero
 * cambios en la lógica de las páginas.
 * ==================================================================== */
(function () {
  'use strict';
  var session = null;
  var isMobile = false;

  // v48.2 — 1º: APP MÓVIL. El bridge nativo (Android: window.BytgonAndroid,
  // síncrono y presente ANTES que cualquier script; iOS: global inyectado en
  // documentStart) entrega la sesión emparejada (api/mobile-pair.js). Vale
  // para CUALQUIER host (tu VPS, tu Desktop por LAN…), no solo loopback.
  try {
    var raw = null;
    if (window.BytgonAndroid && typeof window.BytgonAndroid.getSession === 'function') {
      raw = window.BytgonAndroid.getSession();
    } else if (window.BYTGON_MOBILE_SESSION) {
      raw = JSON.stringify(window.BYTGON_MOBILE_SESSION);
    }
    if (raw) {
      var mj = JSON.parse(raw);
      if (mj && mj.token) {
        session = { ok: true, email: mj.email || 'local@bytgon', token: mj.token, storage: mj.storage || '', mobile: true };
        isMobile = true;
      }
    }
  } catch (e) {}

  // v49 — 1.5º: BYTGON OWNER (VPS/servidor remoto por dominio o IP).
  // Si ESTE navegador reclamó el Bytgon (flag local que ponen el instalador
  // o el login por email), pedimos su sesión de dueño a /api/owner. La
  // cookie httpOnly firmada viaja sola (same-origin); de fallback mandamos
  // el device token guardado. En la web pública o para quien NO es dueño el
  // flag no existe → este bloque es un no-op absoluto (cero peticiones).
  if (!session) {
    /* v147 — EL PASE SE BUSCA SIEMPRE (ya no hace falta el flag ni visitar
       /pase.html en cada subdominio): si este navegador es dueño, la cookie
       (válida para todo el dominio) lo demuestra y entramos SIN Google. Si no
       lo es, se recuerda en la pestaña y no se vuelve a preguntar. */
    var isOwnerFlag = true;
    try { if (sessionStorage.getItem('bytgon_no_owner') === '1') isOwnerFlag = false; } catch (e) {}
    if (isOwnerFlag) {
      try {
        var devTok = '';
        try { devTok = localStorage.getItem('bytgon_device') || ''; } catch (e) {}
        var xo = new XMLHttpRequest();
        xo.open('GET', '/api/owner?action=session', false);
        // same-origin → la cookie httpOnly viaja sola; withCredentials NO se
        // puede tocar en un XHR síncrono (lanzaría InvalidAccessError).
        if (devTok) { try { xo.setRequestHeader('x-bytgon-device', devTok); } catch (e) {} }
        xo.send(null);
        if (xo.status === 200) {
          var jo = JSON.parse(xo.responseText);
          if (jo && jo.ok && jo.token) session = jo;
        } else if (xo.status === 401 || xo.status === 404) {
          // no somos dueños (o revocado) → no volver a preguntar en esta pestaña
          try { localStorage.removeItem('bytgon_owner'); } catch (e) {}
          try { sessionStorage.setItem('bytgon_no_owner', '1'); } catch (e) {}
        }
      } catch (e) { /* sin sesión de dueño → seguimos con el flujo normal */ }
    }
  }

  // 2º: BYTGON DESKTOP / core local — sonda síncrona SOLO en loopback
  // (milisegundos en local): debe resolverse ANTES de que la página
  // registre onAuthStateChanged.
  if (!session) {
    var h = location.hostname;
    if (h !== '127.0.0.1' && h !== 'localhost' && h !== '[::1]' && h !== '::1') return;
    try {
      var x = new XMLHttpRequest();
      x.open('GET', '/api/desktop-session', false);
      x.send(null);
      if (x.status === 200) {
        var j = JSON.parse(x.responseText);
        if (j && j.ok && j.token) session = j;
      }
    } catch (e) { /* sin modo local → no hacer nada */ }
  }
  if (!session) return;

  window.BYTGON_LOCAL_SESSION = session;
  console.log('[bytgon-local] sesión ' + (isMobile ? 'móvil' : 'local') + ' activa (' + session.email + ')');

  // refresco del token en segundo plano (caduca a las 12 h)
  setInterval(function () {
    try {
      if (isMobile) {
        // la app renueva el token nativamente; re-leemos el bridge
        if (window.BytgonAndroid && window.BytgonAndroid.getSession) {
          var mr = JSON.parse(window.BytgonAndroid.getSession() || 'null');
          if (mr && mr.token) session.token = mr.token;
        } else if (window.BYTGON_MOBILE_SESSION && window.BYTGON_MOBILE_SESSION.token) {
          session.token = window.BYTGON_MOBILE_SESSION.token;
        }
        return;
      }
      fetch('/api/desktop-session').then(function (r) { return r.json(); }).then(function (j) {
        if (j && j.ok && j.token) session.token = j.token;
      }).catch(function () {});
    } catch (e) {}
  }, 30 * 60 * 1000);

  function makeUser() {
    return {
      uid: 'local-desktop',
      email: session.email,
      emailVerified: true,
      displayName: 'Bytgon Local',
      isAnonymous: false,
      photoURL: null,
      getIdToken: function () { return Promise.resolve(session.token); },
      getIdTokenResult: function () {
        return Promise.resolve({ token: session.token, claims: { email: session.email, email_verified: true } });
      },
      reload: function () { return Promise.resolve(); },
      toJSON: function () { return { uid: 'local-desktop', email: session.email }; },
    };
  }

  function patchInstance(a) {
    if (!a || a.__bytgonLocalPatched) return a;
    a.__bytgonLocalPatched = true;
    var user = makeUser();
    try {
      Object.defineProperty(a, 'currentUser', { get: function () { return user; }, configurable: true });
    } catch (e) { try { a.currentUser = user; } catch (e2) {} }
    a.onAuthStateChanged = function (cb) {
      try { setTimeout(function () { try { cb(user); } catch (e) {} }, 0); } catch (e) {}
      return function () {};
    };
    a.onIdTokenChanged = a.onAuthStateChanged;
    a.signOut = function () { return Promise.resolve(); };
    a.signInWithPopup = function () { return Promise.resolve({ user: user }); };
    a.signInWithRedirect = function () { return Promise.resolve(); };
    return a;
  }

  function patchFirebase() {
    if (!window.firebase || typeof window.firebase.auth !== 'function') return false;
    if (window.firebase.auth.__bytgonLocal) return true;
    var real = window.firebase.auth;
    var wrapper = function () { return patchInstance(real.apply(window.firebase, arguments)); };
    // conservar estáticos (GoogleAuthProvider, etc.)
    for (var k in real) { try { wrapper[k] = real[k]; } catch (e) {} }
    try { wrapper.Auth = real.Auth; } catch (e) {}
    wrapper.__bytgonLocal = true;
    window.firebase.auth = wrapper;
    return true;
  }

  // Nuestro <script> va justo después del SDK → normalmente ya está.
  if (!patchFirebase()) {
    var tries = 0;
    var t = setInterval(function () {
      if (patchFirebase() || ++tries > 200) clearInterval(t);
    }, 25);
  }
})();
