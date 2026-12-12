/* assets/api-base.js — Bytgon Universal API Base Resolver (v1.1)
 * ====================================================================
 * PROBLEMA QUE RESUELVE
 *   Al abrir la web por un dominio que sirve SOLO estáticos (Nginx sin
 *   proxy /api, hosting estático, etc.), toda llamada a /api/... devuelve
 *   el index.html (SPA fallback) → "devolvió HTML en vez de JSON" y 405.
 *
 * QUÉ HACE
 *   1. Comprueba en ~100 ms si ESTE origen sirve el API real (/api/ping).
 *   2. Si no, busca un origen sano: guardado → <meta> → global →
 *      /bytgon-api.local.json (lo mantiene el servidor solo) →
 *      /bytgon-api.json (manual). Lectura TOLERANTE: aunque el JSON esté
 *      mal escrito, extrae las URLs https válidas. Ignora este mismo
 *      origen (un dominio roto no puede ser su propio respaldo).
 *   3. Parchea window.fetch: todas las llamadas /api/... se reescriben al
 *      origen sano de forma transparente (admin, setup, brain, contacto,
 *      streaming, conv-sync…).
 *   4. NUEVO v1.1 — se AUTO-REPARA de raíz: al encontrar un origen sano,
 *      le pide POST /api/domain-register?host=este-dominio y el VPS crea
 *      el vhost Nginx correcto para este dominio (≈1 min).
 *   5. NUEVO v1.1 — vigila la recuperación: sondea este origen cada 15 s
 *      y, cuando /api vuelve a la vida (por el registro, por un
 *      `systemctl restart bytgon` o por el script), recarga la página
 *      sola (en la web pública simplemente vuelve a same-origin, sin
 *      recargar al visitante).
 *   6. En admin/brain salta automáticamente al origen sano (una vez por
 *      sesión). Añade #stay a la URL para quedarte.
 *
 * REGLA DE ORO: si el origen actual está sano, este script NO cambia
 * absolutamente nada (base = '' → cero reescrituras, cero banners).
 * ==================================================================== */
(function () {
  'use strict';
  if (window.BytgonAPI) return; // idempotente

  var rawFetch = window.fetch.bind(window);
  var LS_BASE = 'bytgon_api_base';
  var SS_HOP = 'bytgon_auto_hopped';
  var SS_BANNER = 'bytgon_api_banner_off';
  var SS_REG = 'bytgon_reg_fired';
  var PROBE_TIMEOUT = 5000;

  var state = {
    base: '',            // '' = same-origin OK; 'https://x' = respaldo activo
    sameOriginOk: null,  // true/false/null(desconocido)
    resolvedVia: '',     // 'same-origin' | 'saved' | 'meta' | 'global' | 'json' | 'none'
    candidatesTried: [],
  };

  /* ---------------- utils ---------------- */
  function norm(u) {
    if (!u || typeof u !== 'string') return '';
    u = u.trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    try { var p = new URL(u); return p.origin; } catch (e) { return ''; }
  }
  function isApiUrl(u) {
    if (!u) return false;
    if (u.indexOf('/api/') === 0 || u === '/api') return true;
    var here = location.origin + '/api/';
    return u.indexOf(here) === 0;
  }
  function toApiPath(u) {
    if (u.indexOf('/api/') === 0 || u === '/api') return u;
    return u.slice(location.origin.length);
  }
  function withTimeout(ms) {
    var c = new AbortController();
    setTimeout(function () { try { c.abort(); } catch (e) {} }, ms);
    return c.signal;
  }

  /* -------------- sondas (usan SIEMPRE el fetch original) -------------- */
  function probe(origin) {
    // 1º /api/ping (rápido, sin auth). 2º /api/setup-status como fallback
    // para despliegues antiguos sin ping (un 401 en JSON también vale:
    // demuestra que el API vive en ese origen).
    function looksJson(r) {
      var ct = (r.headers.get('content-type') || '').toLowerCase();
      return ct.indexOf('application/json') !== -1;
    }
    return rawFetch(origin + '/api/ping', { signal: withTimeout(PROBE_TIMEOUT), cache: 'no-store', mode: 'cors' })
      .then(function (r) {
        if (!looksJson(r)) throw new Error('not-json');
        return r.json().then(function (j) { return !!(j && (j.ok === true || j.service)); });
      })
      .catch(function () {
        return rawFetch(origin + '/api/setup-status', { signal: withTimeout(PROBE_TIMEOUT), cache: 'no-store', mode: 'cors' })
          .then(function (r) { return looksJson(r); })
          .catch(function () { return false; });
      });
  }

  /* -------------- candidatos de respaldo -------------- */
  // Lectura TOLERANTE: JSON válido → JSON con \" o comas colgantes → como
  // último recurso, URLs https sueltas en el texto. Si el hosting roto
  // devuelve index.html en lugar del archivo, se ignora (guard anti-HTML).
  function tolerantBases(t) {
    t = String(t || '');
    try { var j = JSON.parse(t); var a = (j && (j.bases || j.origins)) || []; if (Object.prototype.toString.call(a) === '[object Array]') return a; } catch (e) {}
    try {
      var t2 = t.replace(/\\+"/g, '"').replace(/,\s*([}\]])/g, '$1');
      var j2 = JSON.parse(t2); var a2 = (j2 && (j2.bases || j2.origins)) || []; if (Object.prototype.toString.call(a2) === '[object Array]') return a2;
    } catch (e) {}
    if (t.length < 4000 && !/<html|<!doctype/i.test(t)) {
      return t.match(/https:\/\/[a-z0-9][a-z0-9.-]*(?::\d+)?/gi) || [];
    }
    return [];
  }
  function fetchBasesFile(p) {
    return rawFetch(p + '?v=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.text(); })
      .then(tolerantBases)
      .catch(function () { return []; });
  }
  function loadJsonCandidates() {
    // .local.json lo escribe el servidor con sus dominios sanos; .json es manual.
    return Promise.all([fetchBasesFile('/bytgon-api.local.json'), fetchBasesFile('/bytgon-api.json')])
      .then(function (r) { return r[0].concat(r[1]); });
  }

  var readyResolve;
  var ready = new Promise(function (res) { readyResolve = res; });

  function candidateList(jsonBases) {
    var metaEl = document.querySelector('meta[name="bytgon-api-base"]');
    var raw = [
      { u: localStorage.getItem(LS_BASE), via: 'saved' },
      { u: metaEl && metaEl.getAttribute('content'), via: 'meta' },
      { u: window.BYTGON_API_BASE, via: 'global' },
    ];
    (jsonBases || []).forEach(function (b) { raw.push({ u: b, via: 'json' }); });

    var seen = {};
    var out = [];
    var pageHttps = location.protocol === 'https:';
    raw.forEach(function (c) {
      var o = norm(c.u);
      // Un dominio roto no puede ser su propio respaldo → se excluye a sí mismo.
      if (!o || o === location.origin || seen[o]) return;
      // Una página https no puede llamar a http:// (mixed content) — se omite.
      if (pageHttps && o.indexOf('http:') === 0) return;
      seen[o] = 1;
      out.push({ origin: o, via: c.via });
    });
    return out;
  }

  function resolve() {
    return probe(location.origin).then(function (ok) {
      state.sameOriginOk = ok;
      if (ok) {
        state.base = '';
        state.resolvedVia = 'same-origin';
        return finish();
      }
      return loadJsonCandidates().then(function (jsonBases) {
        var cands = candidateList(jsonBases);
        state.candidatesTried = cands.map(function (c) { return c.origin; });
        var i = 0;
        function next() {
          if (i >= cands.length) {
            state.base = '';
            state.resolvedVia = 'none';
            return finish();
          }
          var c = cands[i++];
          return probe(c.origin).then(function (good) {
            if (good) {
              state.base = c.origin;
              state.resolvedVia = c.via;
              try { localStorage.setItem(LS_BASE, c.origin); } catch (e) {}
              return finish();
            }
            return next();
          });
        }
        return next();
      });
    }).catch(function () {
      state.base = '';
      state.resolvedVia = 'error';
      return finish();
    });

    function finish() {
      readyResolve(state);
      afterResolve();
      return state;
    }
  }

  /* -------------- auto-reparación de raíz (v1.1) -------------- */
  // Con un origen sano a mano, le pedimos que cree el vhost Nginx correcto
  // para ESTE dominio. Una vez por sesión; inofensivo si se repite.
  function registerDomain(base) {
    base = base || state.base;
    if (!base) return Promise.resolve({ ok: false, error: 'sin origen sano' });
    return rawFetch(base + '/api/domain-register?host=' + encodeURIComponent(location.hostname),
      { method: 'POST', mode: 'cors', cache: 'no-store', signal: withTimeout(15000) })
      .then(function (r) { return r.json(); })
      .catch(function (e) { return { ok: false, error: String(e && e.message || e) }; });
  }
  function maybeRegisterDomain() {
    if (!state.base) return;
    try { if (sessionStorage.getItem(SS_REG)) return; sessionStorage.setItem(SS_REG, '1'); } catch (e) {}
    registerDomain(state.base).then(function (r) {
      if (r && r.ok) console.warn('[bytgon-api] reparación del dominio solicitada al servidor:', r.note || '');
      else if (r && (r.error === 'not-assigned' || r.error === 'external' || r.error === 'foreign-vhost')) console.warn('[bytgon-api] este dominio no lo administra Bytgon (v172): ' + (r.note || r.error) + ' — el dueño puede asignarlo en Setup → 🌐.');
    });
  }

  /* -------------- vigilancia de recuperación (v1.1) -------------- */
  var pollTimer = null, pollN = 0;
  function startRecoveryPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (++pollN > 60) { clearInterval(pollTimer); pollTimer = null; return; } // ~15 min
      probe(location.origin).then(function (ok) {
        if (!ok) return;
        clearInterval(pollTimer); pollTimer = null;
        state.sameOriginOk = true;
        try { sessionStorage.removeItem(SS_HOP); } catch (e) {}
        try { sessionStorage.removeItem(SS_REG); } catch (e) {}
        if (pageKind() === 'public') {
          // No recargamos al visitante: basta con volver a same-origin.
          state.base = '';
          state.resolvedVia = 'same-origin';
          removeBanner();
          console.warn('[bytgon-api] ✅ este origen ya sirve /api; usando same-origin.');
          return;
        }
        console.warn('[bytgon-api] ✅ dominio reparado; recargando…');
        location.reload();
      });
    }, 15000);
  }

  /* -------------- UI: banner + auto-hop -------------- */
  function pageKind() {
    var p = location.pathname.toLowerCase();
    if (p.indexOf('admin') !== -1) return 'admin';
    if (p.indexOf('setup') !== -1) return 'setup';
    if (p.indexOf('brain') !== -1) return 'brain';
    return 'public';
  }

  function afterResolve() {
    if (state.sameOriginOk) return; // todo perfecto: silencio total
    var kind = pageKind();
    console.warn('[bytgon-api] este origen (' + location.origin + ') no sirve /api. ' +
      (state.base ? 'Usando respaldo: ' + state.base + ' (via ' + state.resolvedVia + ')' : 'Sin respaldo disponible.'));

    maybeRegisterDomain();     // pide el arreglo de raíz si hay origen sano
    startRecoveryPolling();    // y recarga sola cuando el dominio reviva

    // Auto-salto en admin/brain hacia el origen sano (una vez por sesión).
    if (state.base && (kind === 'admin' || kind === 'brain') &&
        location.hash.indexOf('stay') === -1 &&
        !sessionStorage.getItem(SS_HOP)) {
      try { sessionStorage.setItem(SS_HOP, '1'); } catch (e) {}
      var target = state.base + location.pathname + location.search + location.hash;
      console.warn('[bytgon-api] saltando al origen sano →', target, '(añade #stay para quedarte)');
      location.replace(target);
      return;
    }
    if (kind === 'public') return; // en la web pública el rescate es silencioso
    showBanner();
  }

  function removeBanner() {
    var d = document.getElementById('bytgonApiBanner');
    if (d) d.remove();
  }

  function showBanner() {
    if (sessionStorage.getItem(SS_BANNER)) return;
    function mount() {
      if (document.getElementById('bytgonApiBanner')) return;
      var d = document.createElement('div');
      d.id = 'bytgonApiBanner';
      d.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:2147483000;' +
        'font:600 13px system-ui,sans-serif;color:#111;padding:9px 44px 9px 14px;' +
        'background:' + (state.base ? 'linear-gradient(90deg,#fde68a,#fca5a5)' : '#fca5a5') + ';' +
        'box-shadow:0 4px 18px #0004;display:flex;gap:10px;align-items:center;flex-wrap:wrap';
      var fixLink = '<a href="/setup.html" style="color:#111;text-decoration:underline">abrir Setup</a>';
      if (state.base) {
        d.innerHTML = BytgonEmoji.html('<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> Este dominio aún no tiene el API conectado (Nginx sin proxy <code>/api</code>). ' +
          'Usando servidor de respaldo: <b>' + state.base.replace(/^https?:\/\//, '') + '</b>. ' +
          '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-wrench"/></svg> Reparación del dominio ya solicitada: esta página <b>se recargará sola</b> cuando esté listo (~1 min). ' +
          '<a href="' + state.base + location.pathname + '" style="color:#111;text-decoration:underline">Abrir allí</a> · ' + fixLink);
        var b = document.createElement('button');
        b.textContent = 'Reparar ahora';
        b.style.cssText = 'border:0;border-radius:6px;padding:4px 10px;font:700 12px system-ui;cursor:pointer;background:#111;color:#fff';
        b.onclick = function () {
          b.disabled = true; BytgonEmoji.setText(b, 'Solicitado ✓ (~1 min)');
          try { sessionStorage.removeItem(SS_REG); } catch (e) {}
          registerDomain(state.base);
        };
        d.appendChild(b);
      } else {
        d.innerHTML = BytgonEmoji.html('<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-ban"/></svg> Este dominio no tiene el API conectado y no se encontró servidor de respaldo. ' +
          '<b>Arreglo automático:</b> en el VPS ejecuta <code>sudo systemctl restart bytgon</code> ' +
          '(el servidor detecta y repara este dominio solo; esta página se recargará en cuanto funcione). ' +
          'Comprueba qué versión corre: <code>http://TU-IP/api/ping</code> debe mostrar <code>"fix"</code>. ' +
          'O conecta un respaldo (tu URL de Vercel, o <code>https://TU-IP</code> tras aceptar el aviso del navegador una vez): ' + fixLink + '.');
      }
      var x = document.createElement('button');
      x.textContent = '×';
      x.style.cssText = 'position:absolute;right:8px;top:6px;border:0;background:transparent;font:700 18px/1 system-ui;cursor:pointer;color:#111';
      x.onclick = function () { d.remove(); try { sessionStorage.setItem(SS_BANNER, '1'); } catch (e) {} };
      d.appendChild(x);
      document.body.appendChild(d);
    }
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount);
  }

  /* -------------- parche de window.fetch -------------- */
  window.fetch = function (input, init) {
    var url = '';
    try {
      if (typeof input === 'string') url = input;
      else if (input instanceof URL) url = input.href;
      else if (input && typeof input.url === 'string') url = input.url;
    } catch (e) {}

    if (!isApiUrl(url)) return rawFetch(input, init);

    // Las llamadas /api esperan a que la resolución termine (milisegundos
    // en un origen sano) y se reescriben si hay base de respaldo.
    return ready.then(function () {
      if (!state.base) return rawFetch(input, init);
      var newUrl = state.base + toApiPath(url);
      if (typeof input === 'string' || input instanceof URL) {
        return rawFetch(newUrl, init);
      }
      try { return rawFetch(new Request(newUrl, input), init); }
      catch (e) { return rawFetch(newUrl, init); }
    });
  };

  /* -------------- API pública -------------- */
  window.BytgonAPI = {
    version: '1.2',
    ready: ready,
    get base() { return state.base; },
    origin: function () { return state.base || location.origin; },
    absolute: function (path) { return (state.base || location.origin) + path; },
    status: function () {
      return { base: state.base, sameOriginOk: state.sameOriginOk, via: state.resolvedVia, tried: state.candidatesTried };
    },
    probe: probe,
    resolve: resolve,
    repairDomain: registerDomain,   // pide al origen sano que arregle ESTE dominio
    setBase: function (url) {
      var o = norm(url);
      if (!o) return Promise.resolve({ ok: false, error: 'URL no válida' });
      if (o === location.origin && state.sameOriginOk === false) {
        return Promise.resolve({ ok: false, error: 'Ese es ESTE mismo dominio (que está roto): un dominio roto no puede ser su propio respaldo. Pon OTRO origen sano: tu URL de Vercel, otro dominio que funcione, o https://LA-IP-DE-TU-VPS (abre esa URL una vez y acepta el aviso del navegador).' });
      }
      if (location.protocol === 'https:' && o.indexOf('http:') === 0) {
        return Promise.resolve({ ok: false, error: 'Desde una página https no se puede usar un API http (mixed content). Usa https o un dominio con certificado.' });
      }
      return probe(o).then(function (good) {
        if (!good) return { ok: false, error: 'Ese origen no responde JSON en /api/ping ni /api/setup-status.' };
        try { localStorage.setItem(LS_BASE, o); } catch (e) {}
        state.base = (o === location.origin) ? '' : o;
        state.resolvedVia = 'manual';
        if (state.base) { try { sessionStorage.removeItem(SS_REG); } catch (e) {} maybeRegisterDomain(); startRecoveryPolling(); }
        return { ok: true, base: state.base };
      });
    },
    clearBase: function () {
      try { localStorage.removeItem(LS_BASE); } catch (e) {}
      state.base = '';
    },
  };

  resolve();
})();
