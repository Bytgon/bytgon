/* assets/files-upload.js — 🚚 TRANSPORTE DE SUBIDAS DEFINITIVO (v170)
 * ============================================================================
 * Cola de transferencias contra /api/upload-stream, sin
 * dependencias, usable en el navegador (window.BytgonUpload) y en Node
 * (module.exports) para los tests.
 *
 *   · Trozos por STREAMING crudo (nada de base64) para CUALQUIER tamaño/tipo.
 *   · Trozo ADAPTATIVO: empieza en chunk_hint o 4 MB; ante 413 / red / timeout
 *     se parte a la mitad hasta 256 KB y reintenta con backoff 1s→30s (6 veces).
 *   · Reanudación por `received` (incluida tras un reinicio del servidor).
 *   · Concurrencia (2-3 archivos a la vez), pausa/reanudar/cancelar por archivo
 *     y global, progreso, velocidad y ETA por archivo y totales.
 *   · La cola SOBREVIVE a una recarga: los ids se guardan en localStorage y el
 *     servidor lista sus sesiones pendientes (op=list) → «Reanudar N subidas».
 *   · Errores SIEMPRE con estado HTTP y mensaje legible (detecta respuestas que
 *     no son JSON, p. ej. un 413 en HTML de un proxy).
 *
 * Contrato de «source» (para poder usarlo también en Node):
 *   { size:Number, slice(start,end) -> Blob|Uint8Array|Buffer }
 *   Un File del navegador ya lo cumple (File.size, File.slice → Blob).
 * ==========================================================================*/
(function (root, factory) {
  if (typeof module === 'object' && module && module.exports) module.exports = factory();
  else if (root) root.BytgonUpload = factory();
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var MB = 1024 * 1024;
  var DEFAULTS = {
    endpoint: '/api/upload-stream',
    concurrency: 3,
    chunkStart: 4 * MB,
    chunkMin: 256 * 1024,
    maxChunk: 64 * MB,
    maxAttempts: 6,
    chunkTimeoutMs: 120000,
    storageKey: 'bytgon_uploads_v1'
  };

  function nowMs() { return Date.now(); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function backoffMs(attempt) { return Math.min(30000, 1000 * Math.pow(2, Math.max(0, attempt - 1))); }
  function fmtErr(status, msg) { return (status ? 'HTTP ' + status + ' — ' : '') + (msg || 'error'); }

  /* Lee una respuesta fetch tolerando cuerpos que NO son JSON (proxies que
     devuelven HTML en un 413/502): nunca lanza «Unexpected token <». */
  function readResponse(r) {
    return r.text().then(function (t) {
      var data = null;
      if (t) { try { data = JSON.parse(t); } catch (e) { data = null; } }
      if (data && typeof data === 'object') { data.__status = r.status; return data; }
      var snippet = String(t || '').replace(/\s+/g, ' ').trim().slice(0, 140);
      return { __status: r.status, __nonjson: true, ok: false,
        error: snippet ? ('respuesta no-JSON del servidor/proxy: "' + snippet + '"') : ('sin cuerpo (HTTP ' + r.status + ')') };
    });
  }

  function createQueue(userOpts) {
    var opts = {}; for (var k in DEFAULTS) opts[k] = DEFAULTS[k];
    userOpts = userOpts || {}; for (var k2 in userOpts) if (userOpts[k2] != null) opts[k2] = userOpts[k2];

    var doFetch = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(typeof globalThis !== 'undefined' ? globalThis : this) : null);
    if (!doFetch) throw new Error('BytgonUpload: no hay fetch disponible (pásalo en opts.fetch).');
    var storage = ('storage' in opts) ? opts.storage : (typeof localStorage !== 'undefined' ? localStorage : null);
    var onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : function () {};

    var items = [];        // transferencias
    var seq = 0;
    var pausedAll = false;
    var active = 0;
    var updT = null;

    function authHeaders() {
      if (typeof opts.authHeader === 'function') return Promise.resolve(opts.authHeader());
      return Promise.resolve(opts.authHeader || {});
    }

    /* --- persistencia de ids (para reanudar tras recargar) --- */
    function storeRead() { if (!storage) return {}; try { return JSON.parse(storage.getItem(opts.storageKey) || '{}') || {}; } catch (e) { return {}; } }
    function storeWrite(o) { if (!storage) return; try { storage.setItem(opts.storageKey, JSON.stringify(o)); } catch (e) {} }
    function persist(t) { if (!t.serverId) return; var o = storeRead(); o[t.serverId] = { id: t.serverId, path: t.path, size: t.size, sys: !!t.sys, extract: !!t.extract, at: nowMs() }; storeWrite(o); }
    function unpersist(serverId) { if (!serverId) return; var o = storeRead(); if (o[serverId]) { delete o[serverId]; storeWrite(o); } }

    function scheduleUpdate() {
      if (updT) return;
      updT = setTimeout(function () { updT = null; try { onUpdate(snapshot()); } catch (e) {} }, 120);
    }
    function markSpeed(t) {
      var now = nowMs();
      if (t._lastAt) {
        var dt = (now - t._lastAt) / 1000, db = t.sent - t._lastSent;
        if (dt > 0.15) { var inst = db / dt; t.speed = t.speed ? (t.speed * 0.6 + inst * 0.4) : inst; t._lastAt = now; t._lastSent = t.sent; }
      } else { t._lastAt = now; t._lastSent = t.sent; }
      t.eta = (t.speed > 1 && t.size) ? Math.max(0, Math.round((t.size - t.sent) / t.speed)) : null;
    }

    function add(spec) {
      spec = spec || {};
      if (!spec.source || typeof spec.source.slice !== 'function' || typeof spec.source.size !== 'number')
        throw new Error('BytgonUpload.add: source con {size, slice(a,b)} requerido');
      var t = {
        key: 'x' + (++seq),
        name: spec.name || (spec.path || '').split('/').pop() || 'archivo',
        path: spec.path, sys: !!spec.sys, extract: !!spec.extract,
        source: spec.source, size: spec.source.size,
        serverId: spec.serverId || null,   // si ya existe (reanudar tras recarga)
        sent: 0, pct: 0, speed: 0, eta: null,
        state: 'queued', error: null, chunk: opts.chunkStart, result: null,
        _paused: false, _cancel: false, _lastAt: 0, _lastSent: 0
      };
      items.push(t);
      scheduleUpdate(); pump();
      return t.key;
    }

    function find(key) { for (var i = 0; i < items.length; i++) if (items[i].key === key) return items[i]; return null; }

    function pump() {
      if (pausedAll) return;
      for (var i = 0; i < items.length && active < opts.concurrency; i++) {
        var t = items[i];
        if (t.state === 'queued' && !t._paused && !t._cancel) { active++; runTransfer(t).then(afterRun, afterRun.bind(null, t)); }
      }
    }
    function afterRun() { active = Math.max(0, active - 1); scheduleUpdate(); pump(); }

    function runTransfer(t) {
      t.state = 'uploading'; t.error = null; scheduleUpdate();
      return begin(t).then(function () { return loop(t); }).then(function () { return finish(t); })
        .then(function () { t.state = 'done'; t.pct = 100; unpersist(t.serverId); scheduleUpdate(); })
        .catch(function (e) {
          if (t._cancel) { t.state = 'cancelled'; }
          else if (t._paused) { t.state = 'paused'; }
          else { t.state = 'error'; t.error = String(e && e.message || e); }
          scheduleUpdate();
        });
    }

    function begin(t) {
      if (t.serverId) { // reanudar: pregunta dónde iba
        return status(t).then(function (st) {
          if (st && st.exists) { t.sent = st.received || 0; t.pct = t.size ? Math.floor(t.sent * 100 / t.size) : 0; return; }
          t.serverId = null; return begin(t); // caducó → empezar de cero
        });
      }
      return authHeaders().then(function (H) {
        var body = JSON.stringify({ path: t.path, size: t.size, sys: t.sys, extract: t.extract });
        return doFetch(opts.endpoint + '?op=begin', { method: 'POST', headers: assign({ 'Content-Type': 'application/json' }, H), body: body });
      }).then(readResponse).then(function (d) {
        if (!d.ok) throw new Error(fmtErr(d.__status, d.error || 'no pude iniciar la subida'));
        t.serverId = d.id; t.sent = d.received || 0;
        if (d.chunk_hint) t.chunk = Math.min(opts.maxChunk, Math.max(opts.chunkMin, d.chunk_hint));
        persist(t);
      });
    }

    function status(t) {
      return authHeaders().then(function (H) {
        return doFetch(opts.endpoint + '?op=status&id=' + encodeURIComponent(t.serverId), { method: 'POST', headers: H });
      }).then(readResponse).catch(function () { return { exists: false }; });
    }

    function loop(t) {
      if (t._cancel) throw new Error('cancelado');
      if (t._paused) throw new Error('en pausa');
      if (t.sent >= t.size) return Promise.resolve();
      var attempt = 0;
      function step() {
        if (t._cancel) return Promise.reject(new Error('cancelado'));
        if (t._paused) return Promise.reject(new Error('en pausa'));
        if (t.sent >= t.size) return Promise.resolve();
        var end = Math.min(t.sent + t.chunk, t.size);
        var slice = t.source.slice(t.sent, end);
        var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
        var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, opts.chunkTimeoutMs) : null;
        return authHeaders().then(function (H) {
          var init = { method: 'POST', headers: H, body: slice };
          if (ctrl) init.signal = ctrl.signal;
          return doFetch(opts.endpoint + '?op=chunk&id=' + encodeURIComponent(t.serverId) + '&offset=' + t.sent, init);
        }).then(readResponse).then(function (d) {
          if (timer) clearTimeout(timer);
          if (d.__status === 409 && typeof d.received === 'number') { t.sent = d.received; attempt = 0; return step(); } // reanuda
          if (d.__status === 413) { // trozo/cuerpo rechazado → parte a la mitad
            t.chunk = Math.max(opts.chunkMin, Math.floor(t.chunk / 2));
            attempt++; if (attempt > opts.maxAttempts) throw new Error(fmtErr(413, d.error || 'trozo rechazado (413) incluso al mínimo'));
            return sleep(backoffMs(attempt)).then(step);
          }
          if (d.__status >= 500 || d.__nonjson || !d.ok) {
            attempt++; if (attempt > opts.maxAttempts) throw new Error(fmtErr(d.__status, d.error || 'trozo falló'));
            if (t.chunk > opts.chunkMin) t.chunk = Math.max(opts.chunkMin, Math.floor(t.chunk / 2));
            return sleep(backoffMs(attempt)).then(step);
          }
          // OK
          t.sent = (typeof d.received === 'number') ? d.received : end;
          t.pct = t.size ? Math.floor(t.sent * 100 / t.size) : 100;
          persist(t); markSpeed(t); scheduleUpdate();
          attempt = 0;
          if (t.chunk < opts.chunkStart) t.chunk = Math.min(opts.chunkStart, t.chunk * 2); // recupera ritmo tras un bache
          return step();
        }).catch(function (e) {
          if (timer) clearTimeout(timer);
          if (t._cancel || t._paused) throw e;
          attempt++;
          if (attempt > opts.maxAttempts) throw new Error(fmtErr(0, (e && e.message) || 'red/timeout en el trozo'));
          if (t.chunk > opts.chunkMin) t.chunk = Math.max(opts.chunkMin, Math.floor(t.chunk / 2));
          return sleep(backoffMs(attempt)).then(step);
        });
      }
      return step();
    }

    function finish(t) {
      return authHeaders().then(function (H) {
        var u = opts.endpoint + '?op=finish&id=' + encodeURIComponent(t.serverId) + (t.extract ? '&extract=1' : '');
        return doFetch(u, { method: 'POST', headers: H });
      }).then(readResponse).then(function (d) {
        if (!d.ok) throw new Error(fmtErr(d.__status, d.error || 'no pude finalizar la subida'));
        t.result = d; return d;
      });
    }

    /* --- control --- */
    function pause(key) { var t = find(key); if (t && (t.state === 'uploading' || t.state === 'queued')) { t._paused = true; if (t.state === 'queued') t.state = 'paused'; scheduleUpdate(); } }
    function resume(key) { var t = find(key); if (t && (t.state === 'paused' || t.state === 'error')) { t._paused = false; t.error = null; t.state = 'queued'; scheduleUpdate(); pump(); } }
    function cancel(key) {
      var t = find(key); if (!t) return;
      t._cancel = true;
      if (t.serverId) { authHeaders().then(function (H) { return doFetch(opts.endpoint + '?op=cancel&id=' + encodeURIComponent(t.serverId), { method: 'POST', headers: H }); }).catch(function () {}); unpersist(t.serverId); }
      if (t.state !== 'uploading') { t.state = 'cancelled'; scheduleUpdate(); }
    }
    function pauseAll() { pausedAll = true; for (var i = 0; i < items.length; i++) { var t = items[i]; if (t.state === 'uploading' || t.state === 'queued') { t._paused = true; if (t.state === 'queued') t.state = 'paused'; } } scheduleUpdate(); }
    function resumeAll() { pausedAll = false; for (var i = 0; i < items.length; i++) { var t = items[i]; if (t.state === 'paused' || t.state === 'error') { t._paused = false; t.error = null; t.state = 'queued'; } } scheduleUpdate(); pump(); }
    function retryFailed() { var n = 0; for (var i = 0; i < items.length; i++) { var t = items[i]; if (t.state === 'error') { t._paused = false; t.error = null; t.state = 'queued'; n++; } } if (n) { scheduleUpdate(); pump(); } return n; }
    function clearCompleted() { items = items.filter(function (t) { return t.state !== 'done' && t.state !== 'cancelled'; }); scheduleUpdate(); }
    function remove(key) { var t = find(key); if (t && t.state === 'uploading') cancel(key); items = items.filter(function (x) { return x.key !== key; }); scheduleUpdate(); }

    function isIdle() { for (var i = 0; i < items.length; i++) { var s = items[i].state; if (s === 'uploading' || s === 'queued') return false; } return true; }

    function snapshot() {
      var totals = { count: items.length, active: 0, done: 0, failed: 0, paused: 0, size: 0, sent: 0, speed: 0, eta: null };
      var rows = items.map(function (t) {
        if (t.state === 'uploading') totals.active++;
        else if (t.state === 'done') totals.done++;
        else if (t.state === 'error') totals.failed++;
        else if (t.state === 'paused') totals.paused++;
        totals.size += t.size || 0; totals.sent += t.sent || 0;
        if (t.state === 'uploading') totals.speed += t.speed || 0;
        return { key: t.key, name: t.name, path: t.path, size: t.size, sent: t.sent, pct: t.pct, speed: t.speed, eta: t.eta, state: t.state, error: t.error, chunk: t.chunk, result: t.result, sys: t.sys, extract: t.extract };
      });
      totals.pct = totals.size ? Math.floor(totals.sent * 100 / totals.size) : 0;
      totals.eta = (totals.speed > 1) ? Math.max(0, Math.round((totals.size - totals.sent) / totals.speed)) : null;
      totals.idle = isIdle();
      return { items: rows, totals: totals };
    }

    /* pendientes en el servidor (para el aviso «Reanudar N subidas») */
    function listServerSessions() {
      return authHeaders().then(function (H) { return doFetch(opts.endpoint + '?op=list', { method: 'POST', headers: H }); })
        .then(readResponse).then(function (d) { return (d && d.sessions) || []; }).catch(function () { return []; });
    }
    function persistedIds() { var o = storeRead(); return Object.keys(o).map(function (k) { return o[k]; }); }
    function discard(serverId) {
      unpersist(serverId);
      return authHeaders().then(function (H) { return doFetch(opts.endpoint + '?op=cancel&id=' + encodeURIComponent(serverId), { method: 'POST', headers: H }); }).then(readResponse).catch(function () { return { ok: true }; });
    }
    /* reanudar una sesión existente aportando de nuevo el archivo (el navegador
       no puede releer un File tras recargar → el usuario lo vuelve a elegir) */
    function attach(desc, source) {
      return add({ source: source, path: desc.path, sys: desc.sys, extract: desc.extract, serverId: desc.id, name: (desc.path || '').split('/').pop() });
    }

    return {
      add: add, pause: pause, resume: resume, cancel: cancel, remove: remove,
      pauseAll: pauseAll, resumeAll: resumeAll, retryFailed: retryFailed, clearCompleted: clearCompleted,
      snapshot: snapshot, isIdle: isIdle,
      listServerSessions: listServerSessions, persistedIds: persistedIds, discard: discard, attach: attach,
      _opts: opts
    };
  }

  function assign(a, b) { a = a || {}; b = b || {}; for (var k in b) a[k] = b[k]; return a; }

  return { createQueue: createQueue, version: 170 };
});
