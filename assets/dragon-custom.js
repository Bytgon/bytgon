/*!
 * dragon-custom.js — v2 (v226 · Pixel Lab 2)
 * Pone TU dibujo de píxeles (el que elijas como mascota en /pixel-lab.html) en el dragón que vuela por el panel,
 * sin tocar dragon-fly.js. Si no hay mascota, no hace nada y el dragón de la casa sigue igual.
 *
 * De dónde sale el dibujo, por este orden:
 *   1º  la copia de este navegador ('bytgon_mascot_v2'), al instante;
 *   2º  tu Bytgon (/api/pixel?action=mascot): UNA petición por carga, con huella — si no ha cambiado, no baja nada.
 *       Así la mascota es la misma en todos tus aparatos.
 *   3º  solo mientras no hayas elegido mascota en el Pixel Lab nuevo: el dibujo del Pixel Lab de antes
 *       ('bytgon_custom_dragon_v1', solo de este navegador) o el publicado en /assets/dragon-custom.json
 *       (ese archivo solo se pide si tu Bytgon dice que existe).
 *
 * Cómo se pinta: todos los fotogramas van en una tira dentro de un <canvas> y la animación la hace el navegador
 * (CSS, por pasos): ni temporizadores ni cambios en la página mientras vuela. Ocupa la misma caja que el dragón de la casa.
 *
 * Cárgalo DESPUÉS de dragon-fly.js:
 *   <script src="assets/dragon-frames.js" defer></script>
 *   <script src="assets/dragon-fly.js" defer></script>
 *   <script src="assets/dragon-custom.js" defer></script>
 */
(function () {
  'use strict';
  var BOX = 180;                          /* la caja del dragón (SPRITE_BASE de dragon-fly.js) */
  var K_NEW = 'bytgon_mascot_v2', K_OLD = 'bytgon_custom_dragon_v1';
  var MAX_STRIP = 16000, HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
  var applied = null;                     /* huella de lo que hay pintado */

  function lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (_) {} }
  function parse(raw) { try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; } }

  /** Cualquiera de los dos formatos → { w, h, frames:[ [color|null…] ], durs:[ms…] } o null si no vale. */
  function normalize(s) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.frames) || !s.frames.length) return null;
    var w = s.w | 0, h = (s.h | 0) || w; if (w < 1 || h < 1 || w > 64 || h > 64) return null;
    var fps = Math.max(1, Math.min(30, +s.fps || 4)), auto = Math.round(1000 / fps), n = w * h, frames = [], durs = [], i, k;
    if (s.v === 2) {
      var pal = Array.isArray(s.palette) ? s.palette : [];
      for (i = 0; i < s.frames.length; i++) {
        var f = s.frames[i]; if (!f || typeof f.d !== 'string') return null;
        var bin; try { bin = atob(f.d); } catch (_) { return null; }
        var row = new Array(n);
        for (k = 0; k < n; k++) { var v = k < bin.length ? bin.charCodeAt(k) - 1 : -1; var c = v >= 0 ? pal[v] : null; row[k] = (typeof c === 'string' && HEX.test(c)) ? c : null; }
        frames.push(row); durs.push(f.ms > 0 ? Math.min(10000, f.ms | 0) : auto);
      }
    } else {
      for (i = 0; i < s.frames.length; i++) {
        var g = s.frames[i]; if (!Array.isArray(g)) return null;
        var r2 = new Array(n);
        for (k = 0; k < n; k++) { var c2 = g[k]; r2[k] = (typeof c2 === 'string' && HEX.test(c2)) ? c2 : null; }
        frames.push(r2); durs.push(Array.isArray(s.durs) && s.durs[i] > 0 ? Math.min(10000, s.durs[i] | 0) : auto);
      }
    }
    return { w: w, h: h, frames: frames, durs: durs };
  }

  /** Vuelve al dragón de la casa. */
  function clear() {
    applied = null;
    var st = document.getElementById('bytgon-dragon-custom-style'); if (st) st.remove();
    var cv = document.querySelector('.nd-sprite>.nd-pixel>canvas.nd-custom'); if (cv) cv.remove();
  }

  function apply(sprite) {
    var s = normalize(sprite); if (!s) return false;
    var key; try { key = JSON.stringify([s.w, s.h, s.durs, s.frames]); } catch (_) { key = String(Math.random()); }
    if (applied === key) return true;
    var tries = 0;
    (function wait() {
      var pix = document.querySelector('.nd-sprite>.nd-pixel');
      if (!pix) { if (tries++ < 60) setTimeout(wait, 120); return; }   /* dragon-fly todavía no ha creado el dragón */
      var cell = Math.max(1, Math.floor(BOX / Math.max(s.w, s.h)));
      var W = s.w * cell, H = s.h * cell;
      var n = Math.max(1, Math.min(s.frames.length, Math.floor(MAX_STRIP / W)));
      var cv = pix.querySelector('canvas.nd-custom');
      if (!cv) { cv = document.createElement('canvas'); cv.className = 'nd-custom'; cv.setAttribute('aria-hidden', 'true'); pix.appendChild(cv); }
      cv.width = W * n; cv.height = H;
      var g = cv.getContext('2d'); g.clearRect(0, 0, cv.width, cv.height);
      for (var i = 0; i < n; i++) { var fr = s.frames[i]; for (var k = 0; k < fr.length; k++) { var c = fr[k]; if (!c) continue; g.fillStyle = c; g.fillRect(i * W + (k % s.w) * cell, Math.floor(k / s.w) * cell, cell, cell); } }
      var total = 0, t; for (t = 0; t < n; t++) total += s.durs[t];
      var kf = '', acc = 0;
      for (t = 0; t < n; t++) { kf += (Math.round(acc / total * 10000) / 100) + '%{transform:translateX(' + (-t * W) + 'px)}'; acc += s.durs[t]; }
      kf += '100%{transform:translateX(0)}';
      var css = '.nd-sprite>.nd-pixel{left:' + Math.floor((BOX - W) / 2) + 'px !important;top:' + Math.floor((BOX - H) / 2) + 'px !important;' +
        'width:' + W + 'px !important;height:' + H + 'px !important;overflow:hidden !important;box-shadow:none !important;animation:none !important}' +
        '.nd-sprite>.nd-pixel>canvas.nd-custom{display:block;width:' + (W * n) + 'px;height:' + H + 'px;max-width:none;image-rendering:pixelated;' +
        (n > 1 ? 'animation:ndCustomFlap ' + total + 'ms steps(1,end) infinite}' + '@keyframes ndCustomFlap{' + kf + '}' +
          '@media (prefers-reduced-motion:reduce){.nd-sprite>.nd-pixel>canvas.nd-custom{animation:none}}' : '}');
      var st = document.getElementById('bytgon-dragon-custom-style');
      if (!st) { st = document.createElement('style'); st.id = 'bytgon-dragon-custom-style'; document.head.appendChild(st); }
      if (st.textContent !== css) st.textContent = css;
      applied = key;
      try { window.dispatchEvent(new CustomEvent('bytgon-dragon:custom-applied', { detail: { w: s.w, h: s.h, frames: n } })); } catch (_) {}
    })();
    return true;
  }

  /** Lo que haya en este navegador: primero la copia de la mascota de tu Bytgon; si no, el dibujo del Pixel Lab de antes. */
  function local() {
    var c = parse(lsGet(K_NEW)); if (c && c.doc && apply(c.doc)) return 'new';
    var o = parse(lsGet(K_OLD)); if (o && apply(o)) return 'old';
    return '';
  }

  function token() {
    try { var L = window.BYTGON_LOCAL_SESSION; if (L && L.token) return Promise.resolve(L.token); } catch (_) {}
    try { if (window.firebase && firebase.auth && firebase.auth().currentUser) return firebase.auth().currentUser.getIdToken(); } catch (_) {}
    return Promise.resolve(null);
  }

  /* El dibujo publicado a mano con el Pixel Lab de antes: solo si el dueño aún no ha elegido mascota Y el servidor dice que el archivo existe. */
  function published() {
    fetch('/assets/dragon-custom.json', { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (s) { if (s && s.frames) apply(s); })
      .catch(function () {});
  }

  var synced = false, tries = 0;
  /** Pregunta a tu Bytgon cuál es la mascota. Una vez por carga; si aún no hay sesión, lo reintenta unas pocas veces y lo deja. */
  function sync() {
    if (synced) return;
    if (document.hidden) { document.addEventListener('visibilitychange', function once() { if (!document.hidden) { document.removeEventListener('visibilitychange', once); sync(); } }); return; }
    token().then(function (t) {
      if (synced) return;
      if (!t) { if (tries++ < 4) setTimeout(sync, 4000 * tries); return; }
      synced = true;
      var cache = parse(lsGet(K_NEW)); var etag = cache && typeof cache.etag === 'string' ? cache.etag : '';
      return fetch('/api/pixel?action=mascot' + (etag ? '&etag=' + encodeURIComponent(etag) : ''), { cache: 'no-store', headers: { Authorization: 'Bearer ' + t } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (!j || !j.ok || j.same) return;
          if (j.doc) { lsSet(K_NEW, JSON.stringify({ etag: j.etag, doc: j.doc })); apply(j.doc); return; }
          /* tu Bytgon dice que no hay mascota */
          if (cache) lsDel(K_NEW);
          if (j.decided) { clear(); return; }               /* lo elegiste así: el dragón de la casa */
          var o = parse(lsGet(K_OLD)); if (o && apply(o)) return;   /* aún no has pasado por el Pixel Lab nuevo: sigue el dibujo de este navegador */
          clear(); if (j.published) published();
        });
    }).catch(function () {});
  }

  function load() { local(); setTimeout(sync, 2500); }

  /* El Pixel Lab (en otra pestaña) cambia o quita la mascota: se ve aquí al momento. */
  window.addEventListener('storage', function (e) {
    if (e.key !== K_NEW && e.key !== K_OLD) return;
    if (!local()) clear();
  });
  window.BytgonDragonCustom = { apply: apply, clear: clear, reload: function () { synced = false; tries = 0; local(); sync(); }, _normalize: normalize };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
