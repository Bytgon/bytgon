/* v210 «MEDIOS EN VIVO 2» — el vídeo se VE en la conversación y el progreso se mueve:
 *   · la tarjeta reproduce la copia que el servidor del agente guarda en este equipo (`local_url`, assets/generated/live/…, en formato que abre
 *     cualquier navegador y con saltos de reproducción). Antes ponía en el <video> la dirección del router, que pide la key → 401 → vacío.
 *   · el seguimiento pregunta al propio agente (/api/media-live), que consulta al router con la key del SERVIDOR. Antes necesitaba la key en
 *     el navegador; sin ella las tarjetas se quedaban al 0 %.
 *   · UNA tarjeta por trabajo (la del último estado): generate_video + cada media_job del mismo vídeo ya no apilan reproductores vacíos.
 *   · mientras se genera: porcentaje grande, tiempo que falta y marco con la proporción del vídeo; al terminar, el reproductor aparece solo.
 */
/* assets/media-live.js — v185 «MEDIOS EN VIVO» · imágenes que se ven mientras se generan, vídeos que avanzan solos, voz que se reproduce
 * ============================================================================================================
 *   · tool_progress (SSE del turno): previas parciales de imagen y avance de vídeo pintados en la burbuja «pensando» del chat
 *     y en el registro de actividad (LA.progress).
 *   · Tarjetas de medios en el chat para los resultados de las herramientas: generate_image / edit_image (todas las imágenes,
 *     n>1), img_generate_pro / img_edit_pro / img_remove_bg / img_upscale (vista previa del repo), generate_video y media_job
 *     (tarjeta con estado · progreso · <video> al terminar), tts_generate / music_generate (<audio>), studio3d_generate (enlace).
 *   · Vigilancia de trabajos de vídeo en curso: al terminar el turno (o al recargar), los trabajos «in_progress» del hilo se
 *     siguen por SSE (events_url) con la key del router del navegador; al completarse se actualiza el resultado en el hilo
 *     (status, media_url, content_url), se repinta el chat y se avisa.
 * Sin dependencias. Español. Nunca rompe el chat (todo en try/catch). API: window.MediaLive.{card, progress, watchAll, routerKey}. */
(function () {
  'use strict';
  if (window.MediaLive) return;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ic(n, cls) { try { return (window.BytgonEmoji && BytgonEmoji.svg) ? BytgonEmoji.svg(n, cls || '') : ''; } catch (e) { return ''; } }
  function routerKey() { try { if (typeof aiGetProviderKey === 'function') { var k = aiGetProviderKey('bytgon_router'); if (k) return String(k).split(/[\n,;]+/)[0].trim(); } } catch (e) {} try { var m = JSON.parse(localStorage.getItem('bytgon_ai_keys_map') || '{}'); var c = m.bytgon_router || {}; var k2 = (c.apiKeys && c.apiKeys[0]) || c.apiKey || ''; return String(k2).split(/[\n,;]+/)[0].trim(); } catch (e) { return ''; } }
  function withKey(url) { var k = routerKey(); if (!url || !k) return url || ''; try { var u = new URL(url); if (!u.searchParams.get('key')) u.searchParams.set('key', k); return u.toString(); } catch (e) { return url + (url.indexOf('?') >= 0 ? '&' : '?') + 'key=' + encodeURIComponent(k); } }
  function isRouterUrl(u) { return /\/v1\/(media|videos)\//.test(String(u || '')); }
  function mediaSrc(u) { return isRouterUrl(u) ? withKey(u) : u; }
  function fmtS(s) { s = Math.max(0, Math.round(Number(s) || 0)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; }
  var css = '.ml-card{margin:8px 12px 12px;max-width:520px;border-radius:14px;background:var(--soft,rgba(12,54,173,.06));padding:10px 12px;font-size:12.5px;color:var(--ink)}' +
    '.ml-card .ml-hd{display:flex;align-items:center;gap:8px;font-weight:600}.ml-card .ml-hd .bgi{width:16px;height:16px;color:var(--blue,#0c36ad)}.ml-card .ml-sub{color:var(--muted);font-size:11.5px;margin-top:2px}' +
    '.ml-card .ml-bar{height:5px;border-radius:999px;background:var(--panel,#fff);overflow:hidden;margin:8px 0 4px}.ml-card .ml-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#3b82f6,#22c55e);transition:width .4s;border-radius:999px}' +
    '.ml-card .ml-bar.ml-ind i{width:35%;animation:ml-ind 1.3s ease-in-out infinite alternate}@keyframes ml-ind{from{transform:translateX(-20%)}to{transform:translateX(220%)}}' +
    '.ml-card video,.ml-card audio{display:block;width:100%;max-width:500px;border-radius:10px;margin-top:8px;background:#000}.ml-card audio{background:transparent}' +
    '.ml-card .ml-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.ml-card .ml-acts a,.ml-card .ml-acts button{display:inline-flex;align-items:center;gap:5px;border:0;background:var(--panel,#fff);color:var(--ink);border-radius:999px;padding:5px 10px;font:inherit;font-size:11.5px;cursor:pointer;text-decoration:none}.ml-card .ml-acts a:hover,.ml-card .ml-acts button:hover{background:var(--soft-2,rgba(12,54,173,.11))}' +
    '.ml-card .ml-acts .bgi{width:13px;height:13px}.ml-card.ml-err{background:rgba(239,68,68,.08)}.ml-card.ml-err .ml-hd .bgi{color:#dc2626}.ml-card.ml-ok .ml-hd .bgi{color:#16a34a}' +
    '.ml-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin:8px 12px 12px;max-width:620px}.ml-grid img{width:100%;border-radius:10px;display:block;cursor:zoom-in;background:var(--soft)}' +
    '.ml-preview{margin:6px 0 2px;display:flex;align-items:center;gap:10px}.ml-preview img{width:140px;height:140px;object-fit:cover;border-radius:12px;background:var(--soft);box-shadow:0 8px 24px rgba(10,30,70,.14);transition:opacity .25s}.ml-preview .ml-ptxt{font-size:12px;color:var(--muted);line-height:1.4}' +
    '.ml-card .ml-mv{display:block;width:100%;max-width:500px;height:320px;border-radius:12px;background:radial-gradient(circle at 50% 30%,rgba(59,130,246,.12),rgba(2,6,23,.06));margin-top:8px}.ml-card .ml-3dthumb{display:block;width:100%;max-width:500px;border-radius:12px;margin-top:8px;background:var(--soft)}' +
    '.la-x .ml-lathumb{display:block;width:96px;height:96px;object-fit:cover;border-radius:10px;margin:6px 0 2px 34px;background:var(--soft)}.la-x .ml-laprog{font-size:11px;color:var(--muted);padding:2px 9px 6px 34px}' +
    /* v210 · marco del vídeo mientras se genera (proporción real, porcentaje, tiempo que falta) y reproductor contenido */
    '.ml-stage{position:relative;width:100%;max-width:500px;max-height:62vh;border-radius:12px;margin-top:8px;overflow:hidden;display:flex;align-items:center;justify-content:center;background:linear-gradient(110deg,rgba(59,130,246,.10) 20%,rgba(34,197,94,.10) 45%,rgba(59,130,246,.10) 70%);background-size:220% 100%;animation:ml-sh 2.4s linear infinite}' +
    '.ml-stage.ml-tall{max-width:270px}@keyframes ml-sh{from{background-position:220% 0}to{background-position:-220% 0}}@media (prefers-reduced-motion:reduce){.ml-stage{animation:none}}' +
    '.ml-stage-in{text-align:center;padding:14px 10px}.ml-pct{font-size:36px;line-height:1.1;font-weight:800;letter-spacing:-.02em;color:var(--blue,#0c36ad);font-variant-numeric:tabular-nums}.ml-st{font-weight:600;margin-top:4px}.ml-eta{color:var(--muted);font-size:11.5px;margin-top:3px}' +
    '.ml-card.ml-video video{width:100%;max-width:500px;max-height:70vh;height:auto}.ml-card.ml-video video.ml-tall{max-width:270px}.ml-card .ml-warn{color:#b45309;margin-top:6px}' +
    '.ml-preview.ml-pvid{flex-wrap:wrap}.ml-preview .ml-pdone{flex:1 1 100%;font-size:12px;color:var(--muted)}.ml-preview .ml-pdone video{display:block;width:100%;max-width:420px;max-height:56vh;height:auto;border-radius:10px;margin-top:6px;background:#000}.ml-preview .ml-pdone video.ml-tall{max-width:240px}' +
    '.ml-preview .ml-pbar{height:4px;border-radius:999px;background:var(--soft,rgba(12,54,173,.08));overflow:hidden;margin-top:5px;width:180px}.ml-preview .ml-pbar i{display:block;height:100%;background:linear-gradient(90deg,#3b82f6,#22c55e);border-radius:999px;transition:width .4s}';
  try { var st = document.createElement('style'); st.id = 'media-live-css'; st.textContent = css; document.head.appendChild(st); } catch (e) {}

  /* ---------- progreso en vivo (tool_progress) ---------- */
  function progress(p) {
    p = p || {};
    try { if (window.LA && LA.progress) LA.progress(p); } catch (e) {}
    try {
      var ph = document.getElementById('_thinkingPh'); if (!ph) return;
      var box = ph.querySelector('#_livePreview'); if (!box) { box = document.createElement('div'); box.id = '_livePreview'; box.className = 'ml-preview'; var shell = ph.querySelector('.steps-shell'); if (shell && shell.parentNode) shell.parentNode.insertBefore(box, shell); else ph.firstElementChild && ph.firstElementChild.appendChild(box); }
      if (p.kind === 'image' && p.partial) { var img = box.querySelector('img'); if (!img) { img = document.createElement('img'); img.alt = ''; box.insertBefore(img, box.firstChild); } img.src = p.partial; var t = box.querySelector('.ml-ptxt'); if (!t) { t = document.createElement('div'); t.className = 'ml-ptxt'; box.appendChild(t); } t.textContent = (p.note || 'vista previa parcial') + ' · la imagen final llega en segundos'; }
      else if (p.kind === '3d' || p.kind === 'music' || p.kind === 'utility' || p.kind === 'moderation' || p.kind === 'generation') { var t3 = box.querySelector('.ml-ptxt'); if (!t3) { t3 = document.createElement('div'); t3.className = 'ml-ptxt'; box.appendChild(t3); } var pct3 = p.progress != null ? Math.round(Number(p.progress)) + ' %' : ''; var lab3 = p.kind === '3d' ? 'Modelo 3D' : p.kind === 'music' ? 'Música' : 'Generación'; t3.textContent = lab3 + ' ' + (p.model ? '(' + p.model + ') ' : '') + (p.status === 'completed' ? 'lista' : (p.status || 'en cola')) + (pct3 ? ' · ' + pct3 : '') + (p.elapsed_s != null ? ' · ' + fmtS(p.elapsed_s) : '') + ' · se actualiza sola'; }   /* v188 */
      else if (p.kind === 'video') {
        var t2 = box.querySelector('.ml-ptxt'); if (!t2) { t2 = document.createElement('div'); t2.className = 'ml-ptxt'; box.appendChild(t2); }
        if (p.status === 'completed' && p.local_url) {   /* v210 · ya está en este equipo: se ve aquí mismo, sin esperar a que termine el turno */
          var jid = String(p.job_id || p.local_url); var had = false; box.querySelectorAll('.ml-pdone').forEach(function (d) { if (d.getAttribute('data-job') === jid) had = true; });
          if (!had) { var dn = document.createElement('div'); dn.className = 'ml-pdone'; dn.setAttribute('data-job', jid); var tallp = Number(p.height) > Number(p.width);
            dn.innerHTML = '<b>Vídeo listo</b>' + (p.model ? ' (' + esc(p.model) + ')' : '') + (p.seconds ? ' · ' + Math.round(Number(p.seconds)) + ' s' : '') + '<video controls preload="metadata" playsinline' + (tallp ? ' class="ml-tall"' : '') + (p.width && p.height ? ' style="aspect-ratio:' + Number(p.width) + ' / ' + Number(p.height) + '"' : '') + ' src="' + esc(p.local_url) + '"></video>';
            box.classList.add('ml-pvid'); box.appendChild(dn); }
          t2.textContent = '';
        } else {
          var pn = p.progress != null ? Math.max(0, Math.min(100, Math.round(Number(p.progress)))) : null; var stv = p.status === 'completed' ? 'listo' : p.status === 'saving' ? 'guardándolo en tu equipo…' : p.status === 'queued' ? 'en cola' : 'generándose';
          t2.innerHTML = '<b>Vídeo</b> ' + (p.model ? '(' + esc(p.model) + ') ' : '') + stv + (pn != null ? ' · ' + pn + ' %' : '') + (p.eta_s ? ' · faltan ~' + fmtS(p.eta_s) : (p.elapsed_s != null ? ' · ' + fmtS(p.elapsed_s) : '')) + '<div class="ml-pbar"><i style="width:' + (pn != null ? pn : 8) + '%"></i></div>';   /* v210 · con barra y tiempo que falta */
        }
      }
    } catch (e) {}
  }

  /* ---------- tarjetas de medios para resultados de herramientas ---------- */
  function imageGrid(r, i) {
    var imgs = Array.isArray(r.images) && r.images.length > 1 ? r.images : null; if (!imgs) return '';
    /* v186 — prioridad: copia local del repo (permanente) → data URL (solo mientras dura el turno) → archivo del router (30 días, con key) */
    return '<div class="ml-grid">' + imgs.map(function (x, k) { var src = (x.repo_path ? '/api/asset?path=' + encodeURIComponent(String(x.repo_path).replace(/^\/+/, '')) : '') || x.data_url || (x.url ? mediaSrc(x.url) : ''); if (!src) return ''; return '<img src="' + esc(src) + '" alt="imagen ' + (k + 1) + '" data-ml-zoom="1" loading="lazy"/>'; }).join('') + '</div>';
  }
  /* v210 · de dónde se reproduce: 1) la copia local que guarda el servidor del agente · 2) un enlace FIRMADO del router (se abre sin key) ·
     3) como antes, la dirección del router con la key del navegador, si la hubiera. Sin ninguna de las tres no se pinta un reproductor vacío. */
  function localSrc(r) { return r.local_url || (r.repo_path && /\.(mp4|webm|mov|m4v|mp3|wav|m4a|ogg)$/i.test(r.repo_path) ? '/api/asset?path=' + encodeURIComponent(String(r.repo_path).replace(/^\/+/, '')) : '') || (r.saved && r.saved.preview) || ''; }
  /* ¿es un trabajo del Bytgon API Router? (los de otros proveedores —Poe, MiniMax…— llevan su `provider` y su vídeo ya llega como copia local o enlace público) */
  function routerJob(r) { return !r.provider || /^bytgon/i.test(String(r.provider)); }
  function needsKey(r, u) { return isRouterUrl(u) && !isSigned(u) && routerJob(r); }   /* dirección del router sin firma (o caducada): el navegador recibiría 401 */
  function isSigned(u) { var m = /\/v1\/media\/[A-Za-z0-9_-]+\/(\d{9,12})-[A-Za-z0-9_-]{16,}/.exec(String(u || '')); return !!m && Number(m[1]) * 1000 > Date.now() + 60000; }   /* firmado y sin caducar */
  var failed = {};   /* fuentes que este navegador ya no pudo cargar (archivo movido, enlace caducado, formato no admitido): no se repiten */
  var gaveUp = {};   /* trabajos terminados para los que no queda ninguna fuente que abrir: se dice, y se deja de preguntar */
  function playSrc(r) {
    var l = localSrc(r); if (l && !failed[l]) return l;
    var c = [r.media_url, r.primary_url, r.video_url, r.content_url, r.url];
    for (var i = 0; i < c.length; i++) { var u = c[i]; if (!u || failed[u] || needsKey(r, u)) continue; return u; }   /* enlace firmado del router, copia local de otro proveedor o enlace público */
    if (routerKey()) { var k = mediaSrc(r.media_url || r.content_url || r.video_url || r.url || ''); if (k && !failed[k]) return k; }
    return '';
  }
  function anySrc(r) { return localSrc(r) || (isSigned(r.media_url) ? r.media_url : ''); }   /* para «abrir / descargar» aunque aquí no se reproduzca */
  function ratioOf(r) { var q = r.requested || {}; var a = String(q.aspect_ratio || q.size || ''); var m = /^(\d+)\s*[:x]\s*(\d+)$/.exec(a); if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return [Number(m[1]), Number(m[2])]; if (r.width && r.height) return [Number(r.width), Number(r.height)]; return [16, 9]; }
  function etaText(r, preparing) { if (preparing) return 'un momento · se actualiza solo'; var parts = []; if (r.eta_s) parts.push('faltan ~' + fmtS(r.eta_s)); else if (r.elapsed_s != null) parts.push(fmtS(r.elapsed_s)); parts.push('se actualiza solo'); parts.push('no hace falta repetir la orden'); return parts.join(' · '); }
  function videoCard(r, i, name) {
    var bad = !!r.error || /^(failed|error|cancel|expired|rejected)/.test(String(r.status || ''));
    var done = !bad && (r.status === 'completed' || (!r.status && !!(r.url || r.media_url || r.local_url)));
    var src = done ? playSrc(r) : '';
    var canAsk = !!r.job_id && routerJob(r);   /* el servidor del agente puede traerlo (es un trabajo del router) */
    var given = done && !src ? (gaveUp[r.job_id] ? String(gaveUp[r.job_id]) : (canAsk ? '' : 'no se ha podido cargar el vídeo')) : '';   /* terminado, pero sin ninguna fuente que este navegador pueda abrir */
    var preparing = done && !src && !given;   /* terminado en el router, pero aún sin copia que el navegador pueda abrir: el servidor la está trayendo */
    var rt = ratioOf(r); var tall = rt[1] > rt[0];
    var model = r.model ? esc(r.model) : ''; var q = r.requested || {};
    var sub = [model, q.resolution ? esc(q.resolution) : null, (r.seconds || q.duration) ? Math.round(Number(r.seconds || q.duration)) + ' s' : null, done && r.elapsed_s != null ? 'hecho en ' + fmtS(r.elapsed_s) : null, r.cost_usd != null ? r.cost_usd + ' $' : null].filter(Boolean).join(' · ');
    var stale = preparing && typeof srv !== 'undefined' && srv && srv.gone;   /* interfaz nueva con un servidor aún sin reiniciar: no puede traerlo todavía */
    var hd = bad ? 'Vídeo: error' : (done && src) ? 'Vídeo listo' : given ? 'Vídeo listo · aquí no se puede reproducir' : stale ? 'Vídeo listo · reinicia Bytgon para verlo aquí' : preparing ? 'Vídeo listo · trayéndolo a tu equipo' : (String(r.status) === 'queued' ? 'Vídeo en cola' : 'Vídeo generándose');
    var pct = r.progress != null ? Math.max(0, Math.min(100, Math.round(Number(r.progress)))) : null;
    var stage = '';
    if ((!done && !bad) || preparing) stage = '<div class="ml-stage' + (tall ? ' ml-tall' : '') + '" style="aspect-ratio:' + rt[0] + ' / ' + rt[1] + '"><div class="ml-stage-in"><div class="ml-pct">' + (preparing ? '100 %' : (pct != null ? pct + ' %' : '…')) + '</div><div class="ml-st">' + (preparing ? 'Guardándolo en tu equipo' : (String(r.status) === 'queued' ? 'En cola' : 'Generando')) + '</div><div class="ml-eta ml-live">' + esc(etaText(r, preparing)) + '</div></div></div><div class="ml-bar' + (pct == null && !preparing ? ' ml-ind' : '') + '"><i style="width:' + (preparing ? 100 : (pct != null ? pct : 35)) + '%"></i></div>';
    var player = src ? '<video controls preload="metadata" playsinline' + (tall ? ' class="ml-tall"' : '') + ' style="aspect-ratio:' + rt[0] + ' / ' + rt[1] + '" src="' + esc(src) + '"></video>' : '';
    var warn = src && r.playable === false ? '<div class="ml-sub ml-warn">' + esc(r.play_note || 'Este navegador puede no reproducirlo: descárgalo para verlo.') + '</div>' : '';
    var fname = (r.repo_path ? String(r.repo_path).split('/').pop() : 'video-' + (r.job_id || 'bytgon') + '.mp4');
    var dl = src || (given ? anySrc(r) : '');
    var acts = dl ? '<div class="ml-acts"><a href="' + esc(dl) + '" target="_blank" rel="noopener">' + ic('external-link') + 'abrir</a><a href="' + esc(dl) + '" download="' + esc(fname) + '">' + ic('download') + 'descargar</a>' + (r.repo_path ? '<button type="button" data-ml-copy="' + esc(r.repo_path) + '" title="Ruta del archivo en este equipo">' + ic('folder') + esc(fname) + '</button>' : '<button type="button" data-ml-copy="' + esc(r.content_url || r.media_url || '') + '">' + ic('copy') + 'copiar URL</button>') + '</div>' : '';
    var err = bad && r.error ? '<div class="ml-sub">' + esc(String(r.error).slice(0, 300)) + (r.refunded ? ' · importe devuelto' : '') + '</div>' : '';
    var lerr = given ? '<div class="ml-sub ml-warn">' + esc(given.charAt(0).toUpperCase() + given.slice(1, 160)) + '.' + (dl ? ' Puedes abrirlo o descargarlo.' : ' El router guarda los archivos 30 días.') + '</div>' : '';
    return '<div class="ml-card ml-video' + (bad ? ' ml-err' : (done && src) ? ' ml-ok' : '') + '" data-ml-job="' + esc(r.job_id || '') + '" data-ml-state="' + (bad ? 'error' : (done && src) ? 'done' : given ? 'noplay' : preparing ? 'saving' : 'running') + '"><div class="ml-hd">' + ic(bad ? 'circle-alert' : (done && src) ? 'circle-check' : 'clapperboard') + '<span>' + hd + '</span></div>' + (sub ? '<div class="ml-sub">' + sub + '</div>' : '') + err + stage + player + warn + lerr + acts + '</div>';
  }
  function audioCard(r, i, name) {
    var src = r.data_url || r.preview || (r.path ? '/api/asset?path=' + encodeURIComponent(r.path) : '') || (r.url ? mediaSrc(r.url) : ''); if (!src) return '';
    var sub = [r.model ? esc(r.model) : null, r.voice ? 'voz ' + esc(r.voice) : null, r.seconds != null ? fmtS(r.seconds) : (r.duration != null ? fmtS(r.duration) : null), r.cost_usd != null ? r.cost_usd + ' $' : null].filter(Boolean).join(' · ');
    return '<div class="ml-card ml-ok"><div class="ml-hd">' + ic(name === 'tts_generate' ? 'volume-2' : 'music') + '<span>' + (name === 'tts_generate' ? 'Voz' : 'Audio') + ' listo</span></div>' + (sub ? '<div class="ml-sub">' + sub + '</div>' : '') + '<audio controls preload="metadata" src="' + esc(src) + '"></audio><div class="ml-acts"><a href="' + esc(src) + '" download>' + ic('download') + 'descargar</a>' + (r.path ? '<span class="ml-sub">' + esc(r.path) + '</span>' : '') + '</div></div>';
  }
  /* ---------- v188 · 3D: visor interactivo (<model-viewer>) + descargas de todos los formatos · genérico: archivos por tipo ---------- */
  var MV_SRC = 'https://ajax.googleapis.com/ajax/libs/model-viewer/3.5.0/model-viewer.min.js';
  function ensureModelViewer() { try { if (window.customElements && customElements.get('model-viewer')) return; if (document.getElementById('ml-mv-script')) return; var sc = document.createElement('script'); sc.id = 'ml-mv-script'; sc.type = 'module'; sc.src = MV_SRC; document.head.appendChild(sc); } catch (e) {} }
  function fileLinks(files) {
    return (files || []).filter(function (f) { return f && f.url; }).map(function (f) { var lab = (f.format ? String(f.format).toUpperCase() : (f.type || 'archivo')) + (f.label && !/^model(_\w+)?$/.test(f.label) ? ' · ' + f.label : ''); return '<a href="' + esc(mediaSrc(f.url)) + '" download target="_blank" rel="noopener" title="' + esc(f.mime || '') + (f.size ? ' · ' + Math.round(f.size / 1024) + ' KB' : '') + '">' + ic('download') + esc(lab) + '</a>'; }).join('');
  }
  function threeDCard(r) {
    var done = r.status === 'completed' || (!r.status && (r.glb_url || r.primary_url)); var bad = !!r.error || /^(failed|error|cancel|expired|rejected)/.test(String(r.status || ''));
    var files = Array.isArray(r.files) ? r.files : [];
    var lglb = r.local_url && /\.glb$/i.test(String(r.repo_path || '')) ? r.local_url : '';   /* v210 · la copia de este equipo, si la hay */
    var glb = lglb || r.glb_url || (files.filter(function (f) { return /glb/i.test(f.format || '') && f.url; })[0] || {}).url || (done ? (r.primary_url || r.content_url) : '') || '';
    var thumb = r.thumbnail_url || (files.filter(function (f) { return f.type === 'image' && f.url; })[0] || {}).url || '';
    var sub = [r.model ? esc(r.model) : null, r.elapsed_s != null ? fmtS(r.elapsed_s) : null, r.cost_usd != null ? r.cost_usd + ' $' : (r.cost_provisional != null ? '≈ ' + r.cost_provisional + ' $' : null)].filter(Boolean).join(' · ');
    var hd = bad ? 'Modelo 3D: error' : done ? 'Modelo 3D listo' : 'Modelo 3D generándose';
    var prog = done || bad ? '' : '<div class="ml-bar' + (r.progress == null ? ' ml-ind' : '') + '"><i style="width:' + (r.progress != null ? Math.round(Number(r.progress)) : 35) + '%"></i></div><div class="ml-sub ml-live">' + (r.progress != null ? Math.round(Number(r.progress)) + ' %' : 'en el router') + ' · se actualiza solo · no hace falta repetir la orden</div>';
    var viewer = '';
    if (done && glb) { ensureModelViewer(); viewer = '<model-viewer class="ml-mv" src="' + esc(mediaSrc(glb)) + '"' + (thumb ? ' poster="' + esc(mediaSrc(thumb)) + '"' : '') + ' alt="modelo 3D" camera-controls auto-rotate touch-action="pan-y" shadow-intensity="1" exposure="1" interaction-prompt="auto" ar ar-modes="webxr scene-viewer quick-look"></model-viewer><div class="ml-sub">Arrastra para girar · rueda para acercar · dos dedos para mover</div>'; }
    else if (thumb) viewer = '<img class="ml-3dthumb" src="' + esc(mediaSrc(thumb)) + '" alt="miniatura del modelo 3D"/>';
    var acts = done ? '<div class="ml-acts">' + fileLinks(files) + (glb ? '<a href="/3d-studio.html?load=' + encodeURIComponent(mediaSrc(glb)) + '" target="_blank" rel="noopener">' + ic('external-link') + 'abrir en 3D Studio</a><button type="button" data-ml-copy="' + esc(glb) + '">' + ic('copy') + 'copiar URL</button>' : '') + (r.saved && r.saved.preview ? '<a href="' + esc(r.saved.preview) + '" target="_blank" rel="noopener">' + ic('folder') + esc(r.saved.path) + '</a>' : '') + '</div>' : '';
    return '<div class="ml-card ml-3d' + (bad ? ' ml-err' : done ? ' ml-ok' : '') + '" data-ml-job="' + esc(r.job_id || '') + '"><div class="ml-hd">' + ic(bad ? 'circle-alert' : done ? 'circle-check' : 'box') + '<span>' + hd + '</span></div>' + (sub ? '<div class="ml-sub">' + sub + '</div>' : '') + (bad && r.error ? '<div class="ml-sub">' + esc(String(r.error).slice(0, 300)) + '</div>' : '') + prog + viewer + acts + (r.notes && r.notes.length ? '<div class="ml-sub">' + esc(r.notes.join(' · ')) + '</div>' : '') + '</div>';
  }
  function genericCard(r, name) {
    var kind = String(r.kind || '');
    if (kind === '3d') return threeDCard(r);
    if (kind === 'video') return videoCard({ ...r, media_url: r.primary_url || r.media_url, content_url: r.content_url || r.primary_url }, 0, 'generate_video');
    var done = r.status === 'completed'; var bad = !!r.error || /^(failed|error|cancel|expired|rejected)/.test(String(r.status || ''));
    var files = Array.isArray(r.files) ? r.files : [];
    var audio = files.filter(function (f) { return f.type === 'audio' && f.url; })[0]; var vid = files.filter(function (f) { return f.type === 'video' && f.url; })[0]; var imgs = files.filter(function (f) { return f.type === 'image' && f.url; });
    var lab = kind === 'music' ? 'Música' : kind === 'moderation' ? 'Moderación' : 'Generación';
    var hd = bad ? lab + ': error' : done ? lab + ' lista' : lab + ' en marcha';
    var sub = [r.model ? esc(r.model) : null, audio && audio.title ? esc(audio.title) : null, audio && audio.duration != null ? fmtS(audio.duration) : null, r.cost_usd != null ? r.cost_usd + ' $' : null].filter(Boolean).join(' · ');
    var prog = done || bad ? '' : '<div class="ml-bar' + (r.progress == null ? ' ml-ind' : '') + '"><i style="width:' + (r.progress != null ? Math.round(Number(r.progress)) : 35) + '%"></i></div><div class="ml-sub ml-live">' + (r.progress != null ? Math.round(Number(r.progress)) + ' %' : 'en el router') + ' · se actualiza solo</div>';
    var body = '';
    var laud = r.local_url && /\.(mp3|wav|m4a|ogg|flac)$/i.test(String(r.repo_path || '')) ? r.local_url : '';   /* v210 · la copia de este equipo, si la hay */
    if (done && audio) body += '<audio controls preload="metadata" src="' + esc(laud || mediaSrc(audio.url)) + '"></audio>' + (audio.text ? '<details class="ml-sub"><summary>letra</summary><pre style="white-space:pre-wrap;font:inherit">' + esc(audio.text) + '</pre></details>' : '');
    if (done && vid) body += '<video controls preload="metadata" playsinline src="' + esc(mediaSrc(vid.url)) + '"></video>';
    if (done && imgs.length) body += '<div class="ml-grid">' + imgs.map(function (x, k) { return '<img src="' + esc(mediaSrc(x.url)) + '" alt="imagen ' + (k + 1) + '" data-ml-zoom="1" loading="lazy"/>'; }).join('') + '</div>';
    if (done && r.output && !audio && !vid && !imgs.length) body += '<pre class="ml-sub" style="white-space:pre-wrap">' + esc(JSON.stringify(r.output, null, 1).slice(0, 1200)) + '</pre>';
    var acts = done && files.length ? '<div class="ml-acts">' + fileLinks(files) + '</div>' : '';
    return '<div class="ml-card' + (bad ? ' ml-err' : done ? ' ml-ok' : '') + '" data-ml-job="' + esc(r.job_id || '') + '"><div class="ml-hd">' + ic(bad ? 'circle-alert' : done ? 'circle-check' : (kind === 'music' ? 'music' : 'sparkles')) + '<span>' + hd + '</span></div>' + (sub ? '<div class="ml-sub">' + sub + '</div>' : '') + (bad && r.error ? '<div class="ml-sub">' + esc(String(r.error).slice(0, 300)) + '</div>' : '') + prog + body + acts + '</div>';
  }
  /** HTML extra para el resultado de una herramienta (debajo del bloque <details>). */
  /* v210 · el mismo trabajo aparece en varios resultados (generate_video y cada media_job): solo pinta tarjeta el ÚLTIMO, con el estado más reciente */
  var JOB_TOOLS = /^(generate_video|media_job|generate_3d|generate_media)$/;
  function lastOfJob(m) { try { var id = m && m.result && m.result.job_id; if (!id) return true; var h = (typeof aiHistory !== 'undefined' && Array.isArray(aiHistory)) ? aiHistory : []; for (var k = h.length - 1; k >= 0; k--) { var x = h[k]; if (x && x.role === 'tool' && x.result && x.result.job_id === id && JOB_TOOLS.test(String(x.name || ''))) return x === m; } } catch (e) {} return true; }
  function card(m, i) {
    try {
      var r = m && m.result;
      if (r && typeof r === 'object' && r.job_id && JOB_TOOLS.test(String(m.name || '')) && !lastOfJob(m)) return ''; if (!r || typeof r !== 'object' || r.error && !r.job_id) return (r && r.error && /generate_video|media_job/.test(m.name)) ? videoCard(r, i, m.name) : (r && r.error && m.name === 'generate_3d' ? threeDCard(r) : (r && r.error && m.name === 'generate_media' ? genericCard(r, m.name) : ''));
      var n = String(m.name || '');
      if (n === 'generate_3d') return threeDCard(r);   /* v188 */
      if (n === 'generate_media') return genericCard(r, n);
      if (n === 'media_job' && r.kind && r.kind !== 'video' && (r.files || r.status)) return genericCard(r, n);
      if (n === 'generate_image' || n === 'edit_image') return imageGrid(r, i);
      if (n === 'generate_video' || (n === 'media_job' && (r.job_id || r.media_url || r.content_url))) return videoCard(r, i, n);
      if (n === 'tts_generate' || n === 'music_generate') return r.ok || r.data_url || r.preview || r.path ? audioCard(r, i, n) : '';
      if (n === 'studio3d_generate' && (r.preview || r.path)) return '<div class="ml-card ml-ok"><div class="ml-hd">' + ic('box') + '<span>Modelo 3D listo</span></div><div class="ml-acts"><a href="' + esc(r.preview || ('/api/asset?path=' + encodeURIComponent(r.path))) + '" target="_blank" rel="noopener">' + ic('external-link') + esc(r.path || 'abrir') + '</a><a href="/3d-studio.html" target="_blank" rel="noopener">' + ic('box') + '3D Studio</a></div></div>';
    } catch (e) {}
    return '';
  }
  /* v210 · un repintado del chat (llega un mensaje, termina el turno) vuelve a crear los <video>: se recuerda por dónde iba cada uno y se retoma */
  var playState = {};
  try { ['play', 'pause', 'timeupdate', 'seeked', 'ended', 'volumechange'].forEach(function (evn) { document.addEventListener(evn, function (e) { var v = e.target; if (!v || (v.tagName !== 'VIDEO' && v.tagName !== 'AUDIO') || !v.closest || !v.closest('.ml-card, #_livePreview')) return; var sr = v.getAttribute('src'); if (!sr) return; playState[sr] = { t: v.currentTime || 0, playing: !v.paused && !v.ended, muted: v.muted, vol: v.volume, at: Date.now() }; }, true); }); } catch (e) {}
  function resume(v) {
    try { var ps = playState[v.getAttribute('src')]; if (!ps) return;
      if (typeof ps.vol === 'number') v.volume = ps.vol; v.muted = !!ps.muted;
      if (ps.t > 0.3) { var go = function () { try { if (Math.abs(v.currentTime - ps.t) > 0.25) v.currentTime = ps.t; } catch (e2) {} }; if (v.readyState >= 1) go(); else v.addEventListener('loadedmetadata', go, { once: true }); }
      if (ps.playing && Date.now() - ps.at < 5000) { var pr = v.play(); if (pr && pr.catch) pr.catch(function () {}); }
    } catch (e) {}
  }
  /* una fuente que no carga (archivo movido, enlace caducado, formato que este navegador no admite) no deja un reproductor muerto:
     se anota y la tarjeta prueba la siguiente (copia local → enlace firmado del router) o pide una nueva al servidor */
  function mediaFailed(v) {
    try { var sr = v.getAttribute('src'); if (!sr || failed[sr]) return; failed[sr] = (v.error && v.error.code) || 1; srv.last = 0;
      var es = document.getElementById('chatStream'); if (es && typeof redrawAiChat === 'function') redrawAiChat(es); tick(); } catch (e) {}
  }
  function wire(container) {
    try { container.querySelectorAll('.ml-card video, .ml-card audio').forEach(function (v) { if (v._mlWired) return; v._mlWired = 1; if (v.tagName === 'VIDEO' && v.closest('.ml-video')) { v.addEventListener('error', function () { mediaFailed(v); });
          /* un HEVC de 10 bits no da error en Chrome: «carga», suena y no pinta imagen (ancho 0). Eso también es una fuente que no vale */
          v.addEventListener('loadeddata', function () { if (!v.videoWidth && !v.videoHeight && v.duration > 0) mediaFailed(v); }); }
        resume(v); }); } catch (e) {}
    try {
      container.querySelectorAll('[data-ml-copy]').forEach(function (b) { b.onclick = function () { try { navigator.clipboard.writeText(b.dataset.mlCopy); if (window.toast) toast('URL copiada'); } catch (e) {} }; });
      container.querySelectorAll('img[data-ml-zoom]').forEach(function (img) { img.onclick = function () { var m = document.createElement('div'); m.className = 'modal'; m.innerHTML = '<div class="modal-card" style="max-width:96vw;max-height:96vh;background:#000"><img src="' + esc(img.getAttribute('src')) + '" style="max-width:100%;max-height:90vh;display:block;margin:auto"/></div>'; m.onclick = function () { m.remove(); }; document.body.appendChild(m); }; });
    } catch (e) {}
  }

  /* ---------- vigilancia de trabajos en curso ---------- */
  var watching = {};
  function pending() {
    var out = []; try { var h = (typeof aiHistory !== 'undefined' && Array.isArray(aiHistory)) ? aiHistory : []; for (var i = 0; i < h.length; i++) { var m = h[i]; if (m && m.role === 'tool' && (m.name === 'generate_video' || m.name === 'media_job' || m.name === 'generate_3d' || m.name === 'generate_media') && m.result && m.result.job_id && !/^(completed|failed|error|cancel|expired|rejected)/.test(String(m.result.status || '')) && !m.result.error) out.push(m); } } catch (e) {}
    return out;
  }
  /* v189 · el coste EXACTO de un trabajo (vídeo/3D/música) que termina mientras el panel lo vigila se anota en el libro del servidor (id job:<id>, el servidor deduplica) */
  var noted = {};
  function noteJobCost(job_id, st) {
    if (!job_id || noted[job_id] || !st || st.status !== 'completed' || st.cost == null) return; noted[job_id] = 1;
    var r = null; try { var h = aiHistory; for (var i = 0; i < h.length; i++) { var m = h[i]; if (m && m.role === 'tool' && m.result && m.result.job_id === job_id) { r = m.result; break; } } } catch (e) {}
    var ev = { id: 'job:' + job_id, ts: Date.now(), provider: 'bytgon_router', model: (r && r.model) || st.model || '', purpose: (r && r.kind) || st.kind || 'video', kind: (r && r.kind) || st.kind || 'video', cost: Number(st.cost) || 0, exact: true, est: false, ok: true, src: 'panel', label: 'trabajo terminado', units: { files: (st.files || []).length || 1 } };
    try { if (typeof authedFetch === 'function') authedFetch('/api/admin-providers?action=usage_append', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events: [ev] }) }).catch(function () {}); } catch (e) {}
    try { window.Nexus && Nexus.recordUsage(ev); } catch (e) {}
  }
  function applyStatus(job_id, st) {
    try { noteJobCost(job_id, st); } catch (e) {}
    try { var h = aiHistory; var changed = false; for (var i = 0; i < h.length; i++) { var m = h[i]; if (m && m.role === 'tool' && m.result && m.result.job_id === job_id) { var r = m.result; r.status = st.status; if (st.progress != null) r.progress = st.progress; if (st.media_url) r.media_url = st.media_url; if (st.files && st.files.length) { r.files = st.files; var g = st.files.filter(function (f) { return /glb/i.test(f.format || '') && f.url; })[0]; if (g) r.glb_url = g.url; var th = st.files.filter(function (f) { return f.type === 'image' && f.url; })[0]; if (th && !r.thumbnail_url) r.thumbnail_url = th.url; if (!r.primary_url) r.primary_url = (g || st.files[0]).url; } if (st.media_id) r.media_id = st.media_id; if (st.content_url) r.content_url = st.content_url; if (st.cost != null) r.cost_usd = st.cost; if (st.error) r.error = st.error; if (st.elapsed_s != null) r.elapsed_s = st.elapsed_s; if (st.status === 'completed') { r.ok = true; delete r.note; r.note = 'Vídeo listo (actualizado por el panel).'; } changed = true; } }
      if (changed) { try { if (typeof saveAiHistory === 'function') saveAiHistory(); } catch (e) {} var done = /^(completed|failed|error|cancel|expired|rejected)/.test(String(st.status || '')); if (done) { try { var es = document.getElementById('chatStream'); if (es && typeof redrawAiChat === 'function') redrawAiChat(es); } catch (e) {} try { if (window.toast) toast(st.status === 'completed' ? 'Tu vídeo está listo' : 'El vídeo terminó con estado: ' + st.status, st.status === 'completed' ? 'ok' : 'warn'); } catch (e) {} try { if (window.LA && LA.notice) LA.notice('Vídeo ' + job_id + ': ' + st.status + (st.media_url ? ' · guardado en el router' : '')); } catch (e) {} }
        else { var card0 = document.querySelector('.ml-card[data-ml-job="' + CSS.escape(job_id) + '"]'); if (card0) { var bar = card0.querySelector('.ml-bar'); var live = card0.querySelector('.ml-live'); if (bar && st.progress != null) { bar.classList.remove('ml-ind'); bar.querySelector('i').style.width = Math.round(st.progress) + '%'; } if (live) live.textContent = (st.progress != null ? Math.round(st.progress) + ' %' : st.status) + (st.elapsed_s != null ? ' · ' + fmtS(st.elapsed_s) : '') + ' · se actualiza solo'; } } }
    } catch (e) {}
  }
  function watch(m) {
    var r = m.result; var id = r.job_id; if (!id || watching[id]) return; var key = routerKey(); if (!key) return;
    watching[id] = { at: Date.now() };
    var url = r.events_url ? withKey(r.events_url) : null;
    if (url && window.EventSource) {
      try {
        var es = new EventSource(url); watching[id].es = es;
        es.onmessage = function (ev) { if (!ev.data || ev.data === '[DONE]') return; var d; try { d = JSON.parse(ev.data); } catch (e) { return; } var b = d.bytgon || {}; applyStatus(id, { status: d.status, progress: d.progress, elapsed_s: d.elapsed_s, files: d.files || b.files, media_url: b.media_url, media_id: b.media_id, content_url: b.content_url, cost: b.cost, error: d.error }); if (/^(completed|failed|error|cancel|expired|rejected)/.test(String(d.status || ''))) { try { es.close(); } catch (e) {} delete watching[id]; } };
        es.onerror = function () { try { es.close(); } catch (e) {} delete watching[id]; setTimeout(function () { pollOnce(m); }, 5000); };
        return;
      } catch (e) {}
    }
    pollOnce(m);
  }
  function pollOnce(m) {
    var r = m.result; var id = r.job_id; var key = routerKey(); if (!key) return;
    var url = r.status_url || ((window.BytgonMediaBase || 'https://api.bytgon.com/v1') + '/videos/' + encodeURIComponent(id));
    fetch(url, { headers: { Authorization: 'Bearer ' + key } }).then(function (x) { return x.json(); }).then(function (j) { var b = j.bytgon || {}; applyStatus(id, { status: j.status, progress: j.progress, files: j.files || b.files, media_url: b.media_url, media_id: b.media_id, content_url: b.content_url, cost: b.cost, error: j.error && (j.error.message || j.error) }); if (!/^(completed|failed|error|cancel|expired|rejected)/.test(String(j.status || ''))) { watching[id] = { at: Date.now(), timer: setTimeout(function () { pollOnce(m); }, 6000) }; } else delete watching[id]; }).catch(function () { watching[id] = { at: Date.now(), timer: setTimeout(function () { pollOnce(m); }, 15000) }; });
  }
  function legacyWatchAll() { try { pending().forEach(watch); } catch (e) {} }   /* como hasta la v209: directo al router con la key del navegador (si la hay) */
  /* v210 · SEGUIMIENTO POR EL SERVIDOR DEL AGENTE (/api/media-live): no necesita ninguna key en el navegador y al terminar trae `local_url` */
  var FINAL = /^(completed|failed|error|cancel|expired|rejected)/; var srv = { busy: false, last: 0, fails: 0, gone: false };
  function jobResults() { var out = []; try { var h = (typeof aiHistory !== 'undefined' && Array.isArray(aiHistory)) ? aiHistory : []; for (var i = 0; i < h.length; i++) { var m = h[i]; if (m && m.role === 'tool' && JOB_TOOLS.test(String(m.name || '')) && m.result && m.result.job_id && routerJob(m.result)) out.push(m.result); } } catch (e) {} return out; }   /* solo trabajos del router: los de otros proveedores no se le preguntan */
  function isVid(r) { return String(r.kind || 'video') === 'video'; }
  function needsServer(r) { if (gaveUp[r.job_id]) return false; var st = String(r.status || ''); if (!FINAL.test(st)) return !r.error; if (st === 'completed') return isVid(r) && !playSrc(r); return false; }
  function sigOf(r) { return String(r.status || '') + '|' + (playSrc(r) ? 'P' : '') + '|' + (gaveUp[r.job_id] ? 'G' : ''); }
  function applyState(job_id, st) {
    if (!st) return;
    var rs = jobResults().filter(function (r) { return r.job_id === job_id; }); if (!rs.length) return;
    var last = rs[rs.length - 1]; var before = sigOf(last); var wasFinal = FINAL.test(String(last.status || ''));
    rs.forEach(function (r) {
      var wasDone = r.status === 'completed';
      if (st.status && st.status !== 'unknown' && !(wasDone && st.status !== 'completed')) r.status = st.status;   /* un resultado ya terminado nunca retrocede (p. ej. si el router ya no guarda el trabajo) */
      if (r.status === 'completed') { r.progress = 100; delete r.eta_s; delete r.progress_estimated; }
      else { if (st.progress != null) r.progress = st.progress; r.progress_estimated = st.progress_estimated || undefined; r.eta_s = st.eta_s != null ? st.eta_s : undefined; }
      if (st.cost != null) r.cost_usd = st.cost; if (st.refunded) r.refunded = true;
      if (st.error && !st.retry && !st.no_key && !wasDone) r.error = st.error;
      if (st.media_url && (isSigned(st.media_url) || !r.media_url)) r.media_url = st.media_url;   /* enlace firmado nuevo (los anteriores caducan) */
      if (st.local_url) { r.local_url = st.local_url; r.repo_path = st.repo_path || r.repo_path; r.playable = st.playable; r.play_note = st.play_note || undefined; if (st.codec) r.codec = st.codec; if (st.seconds != null) r.seconds = st.seconds; delete r.local_error; }
      else if (st.local_error && r.status === 'completed') r.local_error = st.local_error;
      if (st.files && st.files.length && !(r.files && r.files.length)) r.files = st.files;
      if (r.status === 'completed' && !wasDone) { r.ok = true; r.note = localSrc(r) ? 'Listo y guardado en este equipo (' + (r.repo_path || '') + '). El panel lo muestra en el chat.' : 'Listo en el router. El panel lo muestra en el chat.'; }
    });
    /* terminado y el servidor ya no puede dar nada que abrir: se dice en la tarjeta y se deja de preguntar */
    if (st.done && last.status === 'completed' && isVid(last) && !playSrc(last)) gaveUp[job_id] = st.local_error || (st.status !== 'completed' ? 'el router ya no guarda este vídeo' : 'no hay una copia que este navegador pueda abrir');
    var after = sigOf(last); var isFinal = FINAL.test(String(last.status || ''));
    if (isFinal && after !== before) {
      try { noteJobCost(job_id, { status: st.status, cost: st.cost, files: st.files, model: st.model, kind: st.kind }); } catch (e) {}
      try { if (typeof saveAiHistory === 'function') saveAiHistory(); } catch (e) {}
      try { var es = document.getElementById('chatStream'); if (es && typeof redrawAiChat === 'function') redrawAiChat(es); } catch (e) {}
      var k = String(last.kind || 'video'); var okNow = last.status === 'completed' && (!isVid(last) || !!playSrc(last));
      if (okNow && (!wasFinal || isVid(last))) { try { if (window.toast) toast(k === '3d' ? 'Tu modelo 3D está listo' : k === 'music' ? 'Tu música está lista' : k === 'video' ? 'Tu vídeo está listo' : 'Tu generación está lista', 'ok'); } catch (e) {} }
      else if (last.status !== 'completed' && !wasFinal) { try { if (window.toast) toast((k === 'video' ? 'El vídeo' : 'El trabajo') + ' terminó con estado: ' + last.status, 'warn'); } catch (e) {} }
      if (!wasFinal) { try { if (window.LA && LA.notice) LA.notice((k === 'video' ? 'Vídeo ' : 'Trabajo ') + job_id + ': ' + last.status + (last.repo_path ? ' · ' + last.repo_path : '')); } catch (e) {} }
      return;
    }
    if (isFinal) return;
    /* sigue en marcha: se actualiza la tarjeta en su sitio, sin repintar el chat */
    try { var cards = document.querySelectorAll('.ml-card[data-ml-job="' + CSS.escape(job_id) + '"]'); var c = cards[cards.length - 1]; if (!c) return;
      var pn = st.progress != null ? Math.max(0, Math.min(100, Math.round(Number(st.progress)))) : null;
      var bar = c.querySelector('.ml-bar'); if (bar) { if (pn != null) bar.classList.remove('ml-ind'); var bi = bar.querySelector('i'); if (bi) bi.style.width = (pn != null ? pn : 35) + '%'; }
      var live = c.querySelector('.ml-live');
      if (!c.classList.contains('ml-video')) { if (live) live.textContent = (pn != null ? pn + ' %' : 'en el router') + ' · se actualiza solo · no hace falta repetir la orden'; return; }
      var pe = c.querySelector('.ml-pct'); if (pe) pe.textContent = pn != null ? pn + ' %' : '…';
      var se = c.querySelector('.ml-st'); if (se) se.textContent = st.status === 'queued' ? 'En cola' : 'Generando';
      if (live) live.textContent = etaText({ eta_s: st.eta_s }, false);
      var hdr = c.querySelector('.ml-hd span'); if (hdr) hdr.textContent = st.status === 'queued' ? 'Vídeo en cola' : 'Vídeo generándose';
    } catch (e) {}
  }
  function tick() {
    try {
      if (srv.busy) return; var ids = {}; jobResults().forEach(function (r) { if (needsServer(r)) ids[r.job_id] = 1; }); ids = Object.keys(ids); if (!ids.length) return;
      if (srv.gone || typeof authedFetch !== 'function') return legacyWatchAll();
      var every = (document.hidden ? 15000 : 3000) * Math.min(5, 1 + srv.fails); if (Date.now() - srv.last < every) return;
      srv.busy = true; srv.last = Date.now();
      authedFetch('/api/media-live?jobs=' + encodeURIComponent(ids.slice(0, 12).join(','))).then(function (x) { if (x.status === 404) { srv.gone = true; throw new Error('sin /api/media-live'); } if (!x.ok) throw new Error('HTTP ' + x.status); return x.json(); })
        .then(function (j) { srv.fails = 0; var jobs = (j && j.jobs) || {}; Object.keys(jobs).forEach(function (id) { applyState(id, jobs[id]); }); })
        .catch(function () { srv.fails++; if (srv.gone) legacyWatchAll(); })
        .then(function () { srv.busy = false; });
    } catch (e) { srv.busy = false; }
  }
  function watchAll() { tick(); }
  setInterval(watchAll, 1500);
  try { document.addEventListener('visibilitychange', function () { if (!document.hidden) { srv.last = 0; tick(); } }); } catch (e) {}
  window.MediaLive = { card: card, wire: wire, progress: progress, watchAll: watchAll, routerKey: routerKey, mediaSrc: mediaSrc, playSrc: playSrc, applyState: applyState, version: 210 };
})();
