/* assets/avatar/pose.js — v220 · AVATAR LAB 2: el componente ÚNICO de pose (imagen o vídeo), para el laboratorio y para el panel.
   Una pose puede tener, además de su imagen, un vídeo corto (MP4 H.264, o WebM con transparencia). Aquí vive la regla de «qué se ve»
   —antes estaba copiada en cada sitio que pintaba al avatar— y el cuidado de no gastar batería ni datos:
     · `show` de la pose («image» / «video») manda sobre `display` global («auto» / «image» / «video»);
     · en «auto» se ve el vídeo donde lo haya, salvo que el sistema pida reducir el movimiento o ahorrar datos;
     · un WebM con transparencia solo se usa en navegadores que la pintan (los de la familia de Chrome); en el resto, la imagen;
     · el vídeo solo se reproduce si su pose es la activa, está a la vista y la pestaña visible; silenciado, en bucle y en línea.
   API (window.BytgonAvatarPose):
     pick(view, pose)                    → { kind:'image'|'video', src, poster, alpha }   qué toca enseñar
     fill(el, view, pose, { active })    → pinta UNA pose dentro de `el` (el laboratorio)
     panel(stage, view)                  → añade la capa de vídeo a las tres <img> del panel (no las toca) y sigue su estado (data-state)
   `view` = lo que devuelve /api/avatar (boot.view): { version, display, poses:{ base:{ image, video, webm, poster, alpha, show }, … } } */
(function () {
  'use strict';
  if (window.BytgonAvatarPose) return;
  var POSES = ['base', 'thinking', 'sleeping'];
  var STATE_POSE = { idle: 'base', base: 'base', thinking: 'thinking', sleeping: 'sleeping' };
  var mq = function (q) { try { return !!(window.matchMedia && window.matchMedia(q).matches); } catch (e) { return false; } };
  var calm = function () { try { return mq('(prefers-reduced-motion: reduce)') || !!(navigator.connection && navigator.connection.saveData); } catch (e) { return false; } };
  /* ¿pinta este navegador la transparencia de un WebM VP9? Solo los de la familia de Chrome. */
  var alphaOk = (function () { try { var ua = navigator.userAgent || ''; var chromium = (navigator.userAgentData && (navigator.userAgentData.brands || []).some(function (b) { return /Chromium/i.test(b.brand); })) || (/Chrome\/\d+/.test(ua) && !/Firefox|FxiOS/.test(ua)); var v = document.createElement('video'); return !!chromium && !!v.canPlayType && v.canPlayType('video/webm; codecs="vp9"') !== ''; } catch (e) { return false; } })();

  function pick(view, pose) {
    var p = (view && view.poses && view.poses[pose]) || {}; var img = { kind: 'image', src: p.image || null, poster: null, alpha: false };
    var vid = p.webm && alphaOk ? { kind: 'video', src: p.webm, poster: p.poster || p.image || null, alpha: true } : (p.video ? { kind: 'video', src: p.video, poster: p.poster || p.image || null, alpha: false } : null);
    if (!vid) return img;
    var want = p.show && p.show !== 'auto' ? p.show : ((view && view.display) || 'auto');
    if (want === 'image') return img;
    if (want === 'video') return vid;
    return calm() ? img : vid;
  }
  function makeVideo(cls) { var v = document.createElement('video'); v.className = cls; v.muted = true; v.loop = true; v.playsInline = true; v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('loop', ''); v.preload = 'none'; v.disablePictureInPicture = true; v.setAttribute('aria-hidden', 'true'); v.tabIndex = -1; return v; }
  function setSrc(v, src, poster) { if (v.getAttribute('data-src') !== src) { v.setAttribute('data-src', src); v.src = src; } if (poster && v.getAttribute('poster') !== poster) v.setAttribute('poster', poster); }
  function play(v, on) { try { if (on) { if (v.paused) { var p = v.play(); if (p && p.catch) p.catch(function () {}); } } else if (!v.paused) v.pause(); } catch (e) { /* el navegador decide */ } }

  /** Pinta UNA pose dentro de `el`. Devuelve { kind, update(active) }. */
  function fill(el, view, pose, opts) {
    opts = opts || {}; var want = pick(view, pose); var active = opts.active !== false;
    var img = el.querySelector(':scope > img.avp-img'); var vid = el.querySelector(':scope > video.avp-vid');
    if (!img) { img = document.createElement('img'); img.className = 'avp-img'; img.alt = opts.alt || ''; img.decoding = 'async'; img.loading = 'lazy'; el.appendChild(img); }
    var p = (view && view.poses && view.poses[pose]) || {}; var isrc = p.image ? p.image + (opts.w ? '&w=' + opts.w : '') : (opts.empty || '');
    if (img.getAttribute('src') !== isrc) { if (isrc) img.src = isrc; else img.removeAttribute('src'); }
    if (opts.empty) img.onerror = function () { if (img.getAttribute('src') !== opts.empty) img.src = opts.empty; };
    if (want.kind === 'video') { if (!vid) { vid = makeVideo('avp-vid'); vid.addEventListener('error', function () { vid.hidden = true; img.classList.remove('avp-under'); el.setAttribute('data-avp', 'image'); el.setAttribute('data-avp-error', '1'); }); el.appendChild(vid); }
      if (el.getAttribute('data-avp-error') && vid.getAttribute('data-src') === want.src) { el.setAttribute('data-avp', 'image'); return { kind: 'image', update: function () {} }; }   /* ese vídeo ya falló: la imagen */
      el.removeAttribute('data-avp-error'); setSrc(vid, want.src, want.poster); if (vid.hidden) vid.hidden = false; if (!img.classList.contains('avp-under')) img.classList.add('avp-under'); play(vid, active && !document.hidden); }
    else if (vid) { play(vid, false); if (!vid.hidden) vid.hidden = true; if (img.classList.contains('avp-under')) img.classList.remove('avp-under'); }
    el.setAttribute('data-avp', want.kind);
    return { kind: want.kind, update: function (on) { var v = el.querySelector(':scope > video.avp-vid'); if (v && !v.hidden) play(v, !!on && !document.hidden); } };
  }

  /** El panel: tres <img> apiladas (una por pose) que su controlador enseña según el estado (`data-state` en el avatar).
      Aquí se añade un <video> por pose que tenga vídeo, encima de su imagen. Reglas:
        · el vídeo de una pose solo se baja cuando esa pose se enseña por primera vez, y solo se reproduce si es la activa, está a la
          vista y la pestaña visible;
        · la imagen de debajo se oculta SOLO cuando el vídeo ya tiene su primer fotograma (con un vídeo transparente se verían las dos);
          si el vídeo no carga, se queda la imagen de siempre;
        · las <img> no se tocan: su estado, su animación y su «huevo» de reserva siguen siendo cosa del panel. */
  var CSS = '.dragon-vid{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;object-position:center;pointer-events:none;opacity:0;transition:opacity .35s ease}' +
    '.dragon-vid.on{opacity:1}' +
    '.dragon-stage[data-avp~="base"] .dragon-img.base,.dragon-stage[data-avp~="thinking"] .dragon-img.thinking,.dragon-stage[data-avp~="sleeping"] .dragon-img.sleeping{visibility:hidden!important}';
  function panel(stage, view, getState) {
    if (!stage) return null;
    if (!document.getElementById('avpPanelCss')) { var st0 = document.createElement('style'); st0.id = 'avpPanelCss'; st0.textContent = CSS; document.head.appendChild(st0); }
    var vids = {}, ready = {}, broken = {}; var seen = true; var cur = null;
    var host = stage.closest('[data-state]') || stage;                                       /* el estado se lee del propio avatar (data-state): es lo que cambia el panel */
    var stateNow = function () { return getState ? getState() : (host.getAttribute('data-state') || 'idle'); };
    var tokens = function () { var on = cur && ready[cur] && vids[cur] && vids[cur].classList.contains('on') ? cur : ''; if ((stage.getAttribute('data-avp') || '') !== on) { if (on) stage.setAttribute('data-avp', on); else stage.removeAttribute('data-avp'); } };
    var sync = function () {
      var st = STATE_POSE[String(stateNow())] || 'base'; cur = st;
      POSES.forEach(function (pose) {
        var want = pick(view, pose); var v = vids[pose]; var active = pose === st;
        if (want.kind !== 'video' || broken[pose] === want.src) { if (v) { play(v, false); if (v.classList.contains('on')) v.classList.remove('on'); } return; }
        if (!v) { if (!active) return;                                                       /* se crea al enseñarse esa pose, no antes */
          v = vids[pose] = makeVideo('dragon-vid ' + pose); v.preload = 'auto';
          v.addEventListener('loadeddata', function () { ready[pose] = v.getAttribute('data-src'); sync(); });
          v.addEventListener('error', function () { broken[pose] = v.getAttribute('data-src'); ready[pose] = null; sync(); });
          var ref = stage.querySelector('img.dragon-img.' + pose); if (ref && ref.nextSibling) stage.insertBefore(v, ref.nextSibling); else stage.insertBefore(v, stage.firstChild); }
        if (v.getAttribute('data-src') !== want.src) { if (!active) { play(v, false); if (v.classList.contains('on')) v.classList.remove('on'); return; } ready[pose] = null; setSrc(v, want.src, null); }
        var show = active && ready[pose] === want.src; if (v.classList.contains('on') !== show) v.classList.toggle('on', show);
        play(v, active && seen && !document.hidden);
      });
      tokens();
    };
    var mo = null, io = null;
    try { mo = new MutationObserver(sync); mo.observe(host, { attributes: true, attributeFilter: ['data-state'] }); } catch (e) { /* sin observador: se sincroniza al llamar a set() */ }
    try { io = new IntersectionObserver(function (es) { seen = es[es.length - 1].isIntersecting; sync(); }); io.observe(stage); } catch (e) { /* sin observador: siempre a la vista */ }
    var vis = function () { sync(); }; document.addEventListener('visibilitychange', vis);
    sync();
    return { set: function (v2) { view = v2; broken = {}; sync(); }, sync: sync, state: function () { return cur; }, videos: function () { return vids; },
      destroy: function () { try { mo && mo.disconnect(); io && io.disconnect(); } catch (e) { /* ya */ } document.removeEventListener('visibilitychange', vis); POSES.forEach(function (p) { if (vids[p]) vids[p].remove(); }); vids = {}; stage.removeAttribute('data-avp'); } };
  }
  window.BytgonAvatarPose = { BUILD: '220.0', POSES: POSES, pick: pick, fill: fill, panel: panel, alphaOk: alphaOk, calm: calm };
})();
