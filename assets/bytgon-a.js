/* assets/bytgon-a.js — Bytgon Analytics 2 · script de seguimiento v3 (ligero, sin dependencias, a prueba de fallos)
 * Uso: <script defer src="https://TU-BYTGON/assets/bytgon-a.js?v=3" data-site="CLAVE"></script>
 * Mide páginas vistas (también apps de una sola página), procedencia (referente, utm, anuncios, asistentes de IA), atención real,
 * scroll, clics (elemento, texto, posición relativa: mapas de calor), clics de rabia y sin respuesta, enlaces externos, descargas,
 * formularios (empezados y enviados, nunca sus valores), errores JavaScript, Web Vitals (LCP, CLS, INP, FCP, TTFB), reproducción de
 * vídeo/audio, páginas 404, eventos propios y consentimiento. Si la web lo tiene activado, carga el grabador (bytgon-r.js) para
 * reproducir la sesión exactamente como la vio el visitante (texto tecleado siempre enmascarado).
 * API: bytgon('event', nombre, {props}) · bytgon('set', {props}) · bytgon('identify', id, {props}) · bytgon('pageview') ·
 *      bytgon('consent', 'granted'|'denied') · bytgon('optout', true|false) · bytgon('replay', 'start'|'stop') · bytgon('flush')
 * Atributo data-bytgon-event="nombre" en cualquier elemento → evento al pulsarlo. Nunca lanza excepciones a la página. */
(function () {
  'use strict';
  try {
    if (window.__bytgonA) return; window.__bytgonA = 3;
    var W = window, D = document, N = navigator, L = location;
    var sc = D.currentScript || (function () { var s = D.getElementsByTagName('script'); for (var i = s.length - 1; i >= 0; i--) if (/bytgon-a\.js|\/_bytgon\/a\.js/.test(s[i].src || '')) return s[i]; return null; })();
    if (!sc) return;
    var attr = function (n) { return sc.getAttribute('data-' + n); };
    var KEY = attr('site') || ''; if (!KEY) return;
    var ORIGIN = (attr('api') || (function () { try { return new URL(sc.src).origin; } catch (e) { return ''; } })()).replace(/\/+$/, '');
    var API = attr('collect') || (ORIGIN + '/api/analytics-collect');
    var RJS = attr('r') || '';
    var now = function () { return Date.now(); };
    var LS = null, SS = null; try { LS = W.localStorage; SS = W.sessionStorage; } catch (e) {}
    var get = function (st, k) { try { return st ? st.getItem(k) : null; } catch (e) { return null; } }, set = function (st, k, v) { try { if (st) st.setItem(k, v); } catch (e) {} }, del = function (st, k) { try { if (st) st.removeItem(k); } catch (e) {} };
    var rnd = function (n) { var a = 'abcdefghijklmnopqrstuvwxyz0123456789', o = ''; try { var b = new Uint8Array(n); crypto.getRandomValues(b); for (var i = 0; i < n; i++) o += a[b[i] % a.length]; return o; } catch (e) { for (var j = 0; j < n; j++) o += a[Math.floor(Math.random() * a.length)]; return o; } };
    if (get(LS, '_bya_optout') === '1') return;
    var DNT = (N.doNotTrack === '1' || W.doNotTrack === '1'), GPC = !!N.globalPrivacyControl;
    if (attr('respect-dnt') === '1' && DNT) return; if (attr('respect-gpc') === '1' && GPC) return;
    var WD = !!N.webdriver;

    /* ───────── configuración del sitio (caché 5 min por sesión) ───────── */
    var cfg = { mode: 'persistent', replay: false, sample: 100, mask: false, exclude: [], track: {}, r: RJS, hash: attr('hash') === '1', dnt: false, gpc: false };
    var cfgKey = '_bya_cfg2_' + KEY; var cfgLoaded = false;
    try { var c0 = get(SS, cfgKey); if (c0) { var cj = JSON.parse(c0); if (cj && now() - (cj._t || 0) < 300000) { cfg = cj; cfgLoaded = true; } } } catch (e) {}
    function loadCfg(cb) { if (cfgLoaded) return cb(); var done = false; var fin = function () { if (done) return; done = true; cfgLoaded = true; cb(); }; try { fetch(API + (API.indexOf('?') < 0 ? '?' : '&') + 'cfg=' + encodeURIComponent(KEY), { mode: 'cors', credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (j) { if (j && j.ok) { cfg = { mode: j.mode || 'persistent', replay: !!j.replay, sample: j.sample == null ? 100 : j.sample, mask: !!j.mask, exclude: j.exclude || [], track: j.track || {}, r: RJS || j.r || '', hash: !!(j.hash || attr('hash') === '1'), dnt: !!j.dnt, gpc: !!j.gpc, _t: now() }; set(SS, cfgKey, JSON.stringify(cfg)); } fin(); }).catch(fin); setTimeout(fin, 2500); } catch (e) { fin(); } }

    /* ───────── consentimiento, visitante y sesión ───────── */
    var CONSENT = get(LS, '_bya_c') || '';
    var VID = null; function vid() { if (cfg.mode === 'cookieless' || CONSENT === 'denied') return null; if (VID) return VID; VID = get(LS, '_bya_v'); if (!VID) { VID = rnd(16); set(LS, '_bya_v', VID); } return VID; }
    var SID = get(SS, '_bya_s'), LAST = Number(get(SS, '_bya_t') || 0);
    if (!SID || now() - LAST > 30 * 60 * 1000) { SID = rnd(12); set(SS, '_bya_s', SID); del(SS, '_bya_rp'); }
    function touch() { set(SS, '_bya_t', String(now())); }

    /* ───────── cola y envío ───────── */
    var Q = [], timer = null, props = null, seq = 0, gz = typeof W.CompressionStream === 'function';
    function path() { var p = L.pathname + L.search + (cfg.hash ? L.hash : ''); return p.length > 300 ? p.slice(0, 300) : p; }
    function excluded(p) { var ex = cfg.exclude || []; for (var i = 0; i < ex.length; i++) { var x = ex[i]; if (x.indexOf('*') >= 0) { try { if (new RegExp('^' + x.split('*').map(function (s) { return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'); }).join('.*') + '$', 'i').test(p)) return true; } catch (e) {} } else if (p.indexOf(x) === 0) return true; } return false; }
    function push(ev) { ev.t = ev.t || now(); if (!ev.p) ev.p = curPath || path(); Q.push(ev); if (Q.length >= 25) flush(); else if (!timer) timer = setTimeout(flush, 5000); touch(); }
    function batch(evs) { return { x: 2, k: KEY, v: vid(), s: SID, n: ++seq, c: CONSENT || undefined, h: L.hostname, wd: WD ? 1 : undefined, e: evs }; }
    function beacon(body) { var sent = false; try { if (N.sendBeacon) sent = N.sendBeacon(API, new Blob([body], { type: 'text/plain' })); } catch (e) {} if (!sent) { try { fetch(API, { method: 'POST', body: body, keepalive: true, mode: 'cors', credentials: 'omit', headers: { 'content-type': 'text/plain' } }).catch(function () {}); } catch (e) {} } }
    function sendNow(b, sync) { var body = JSON.stringify(b); if (!sync && gz && body.length > 3000) { try { new Response(new Blob([body]).stream().pipeThrough(new W.CompressionStream('gzip'))).arrayBuffer().then(function (buf) { beacon(buf); }, function () { beacon(body); }); return; } catch (e) {} } beacon(body); }
    function flush(sync) { if (timer) { clearTimeout(timer); timer = null; } while (Q.length) { sendNow(batch(Q.splice(0, 60)), sync); } }

    /* ───────── página vista ───────── */
    var curPath = null, pvAt = 0, engaged = 0, lastAct = now(), maxScroll = 0, milestones = {}, pingAcc = 0, firstPath = null, pvCount = 0;
    function utm() { try { var u = new URLSearchParams(L.search); var o = { s: u.get('utm_source'), m: u.get('utm_medium'), c: u.get('utm_campaign'), t: u.get('utm_term'), n: u.get('utm_content') }; var ids = ['gclid', 'gbraid', 'wbraid', 'dclid', 'fbclid', 'msclkid', 'ttclid', 'twclid', 'li_fat_id', 'yclid', 'ScCid', 'rdt_cid', 'epik']; for (var i = 0; i < ids.length; i++) if (u.get(ids[i])) { o.cid = ids[i]; break; } if (!o.s) { var r = u.get('ref') || u.get('source') || u.get('src'); if (r) o.s = r; } var any = false; for (var k in o) if (o[k]) any = true; return any ? o : undefined; } catch (e) { return undefined; } }
    function perf() { try { var n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0]; if (!n) return undefined; return { ttfb: Math.round(n.responseStart), dom: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd) }; } catch (e) { return undefined; } }
    var HINTS = null; try { var ud = N.userAgentData; if (ud) { var br = (ud.brands || []).filter(function (b) { return !/Not.?A.?Brand/i.test(b.brand); }); var pick = br.filter(function (b) { return !/Chromium/i.test(b.brand); })[0] || br[0]; HINTS = { b: pick ? pick.brand : '', v: pick ? pick.version : '', p: ud.platform || '', m: ud.mobile ? 1 : 0 }; if (ud.getHighEntropyValues) ud.getHighEntropyValues(['platformVersion', 'fullVersionList']).then(function (h) { try { HINTS.pv = h.platformVersion || ''; var fl = (h.fullVersionList || []).filter(function (b) { return !/Not.?A.?Brand|Chromium/i.test(b.brand); })[0]; if (fl) { HINTS.b = fl.brand; HINTS.v = fl.version; } } catch (e) {} }).catch(function () {}); } } catch (e) {}
    function is404() { try { var m = D.querySelector('meta[name="bytgon-status"]'); if (m) return /^404/.test(m.getAttribute('content') || ''); var t = (D.title || '') + ' ' + ((D.querySelector('h1') || {}).textContent || ''); return /\b404\b|not found|no encontrad|página no existe|page doesn.t exist/i.test(t); } catch (e) { return false; } }
    function pageview(force) {
      var p = path(); if (!force && p === curPath) return; if (excluded(p)) { curPath = p; return; }
      if (curPath) leave();
      curPath = p; if (!firstPath) firstPath = p; pvAt = now(); engaged = 0; maxScroll = 0; milestones = {}; pingAcc = 0; lastAct = now(); engT = now(); pvCount++; formsStarted = {};
      var ev = { ty: 'pv', p: p, i: (D.title || '').slice(0, 120), r: (D.referrer || '').slice(0, 300), q: utm(), z: (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return ''; } })(), sw: screen.width, sh: screen.height, vw: W.innerWidth, vh: W.innerHeight, l: N.language, dpr: W.devicePixelRatio || 1, ua: HINTS || undefined, cn: (N.connection && N.connection.effectiveType) || undefined };
      if (pvCount === 1) ev.pt = perf(); if (is404()) ev.nf = 1;
      push(ev); setTimeout(scrollCheck, 400); if (REC) REC.nav(p);
    }
    function leave() { var d = takeEngaged(); push({ ty: 'lv', p: curPath, d: d, sc: Math.round(maxScroll) }); }
    var engT = now(); function tickEngaged() { var t = now(); if (!D.hidden && t - lastAct < 30000) engaged += (t - engT) / 1000; engT = t; }
    function takeEngaged() { tickEngaged(); var d = Math.round(engaged - pingAcc); if (d < 0) d = 0; pingAcc += d; return d; }
    setInterval(function () { tickEngaged(); var d = takeEngaged(); if (d > 0 || maxScroll > 0) push({ ty: 'ping', p: curPath, d: d, sc: Math.round(maxScroll) }); }, 15000);
    ['mousemove', 'keydown', 'scroll', 'touchstart', 'click', 'pointerdown'].forEach(function (n) { W.addEventListener(n, function () { lastAct = now(); }, { passive: true, capture: true }); });
    function docH() { try { return Math.max(D.body ? D.body.scrollHeight : 0, D.documentElement ? D.documentElement.scrollHeight : 0, W.innerHeight); } catch (e) { return W.innerHeight; } }
    function scrollCheck() { try { var h = docH() - W.innerHeight; var pct = h <= 10 ? 100 : Math.min(100, Math.round((W.scrollY || W.pageYOffset || 0) / h * 100)); if (pct > maxScroll) maxScroll = pct; [25, 50, 75, 100].forEach(function (m) { if (pct >= m && !milestones[m]) { milestones[m] = 1; push({ ty: 'sc', p: curPath, d: m }); } }); } catch (e) {} }
    function throttle(fn, ms) { var t = 0; return function () { var n = now(); if (n - t >= ms) { t = n; fn.apply(null, arguments); } }; }
    W.addEventListener('scroll', throttle(scrollCheck, 300), { passive: true }); W.addEventListener('resize', throttle(scrollCheck, 500), { passive: true });

    /* ───────── clics, frustración, externos, descargas, formularios, medios ───────── */
    function selector(el) { try { var parts = []; var e = el; var depth = 0; while (e && e.nodeType === 1 && depth < 5) { var s = e.tagName.toLowerCase(); if (e.id && !/\d{4,}/.test(e.id)) { parts.unshift(s + '#' + e.id); break; } var cls = (typeof e.className === 'string' ? e.className : '').trim().split(/\s+/).filter(function (c) { return c && c.length < 30 && !/^(js-|is-|has-|active|open|hover|focus)/.test(c) && !/\d{3,}/.test(c); }).slice(0, 2); if (cls.length) s += '.' + cls.join('.'); else { var p = e.parentElement; if (p) { var sib = Array.prototype.filter.call(p.children, function (c) { return c.tagName === e.tagName; }); if (sib.length > 1) s += ':nth-of-type(' + (sib.indexOf(e) + 1) + ')'; } } parts.unshift(s); e = e.parentElement; depth++; } return parts.join('>').slice(0, 160); } catch (e) { return ''; } }
    var lastClicks = []; var mutated = false; try { new MutationObserver(function () { mutated = true; }).observe(D.documentElement, { childList: true, subtree: true, attributes: true, characterData: true }); } catch (e) {}
    function interactive(el) { var e = el; var d = 0; while (e && e.nodeType === 1 && d < 6) { var t = e.tagName; if (/^(A|BUTTON|INPUT|SELECT|TEXTAREA|LABEL|SUMMARY|VIDEO|AUDIO|OPTION)$/.test(t) || e.getAttribute('role') === 'button' || e.getAttribute('role') === 'link' || e.onclick || e.getAttribute('onclick') || e.hasAttribute('tabindex') || e.isContentEditable) return e; try { if (getComputedStyle(e).cursor === 'pointer') return e; } catch (x) {} e = e.parentElement; d++; } return null; }
    var DL_RE = /\.(pdf|zip|rar|7z|gz|tar|docx?|xlsx?|pptx?|csv|txt|rtf|odt|mp3|wav|flac|m4a|ogg|mp4|mov|avi|mkv|webm|apk|exe|msi|dmg|pkg|deb|rpm|epub|mobi|json|xml|svg|png|jpe?g|gif|webp|avif|heic|psd|ai|glb|gltf|stl|obj|fbx|blend|ttf|otf|woff2?|ics|vcf)(\?|#|$)/i;
    D.addEventListener('click', function (ev) {
      try {
        var el = ev.target; if (!el || el.nodeType !== 1) return; var inter = interactive(el); var target = inter || el; var tag = target.tagName.toLowerCase();
        var t = now(); lastClicks = lastClicks.filter(function (c) { return t - c.t < 700; }); var rage = lastClicks.filter(function (c) { return Math.abs(c.x - ev.pageX) < 24 && Math.abs(c.y - ev.pageY) < 24; }).length >= 2; lastClicks.push({ t: t, x: ev.pageX, y: ev.pageY });
        var text = (target.innerText || target.value || target.getAttribute('aria-label') || target.getAttribute('alt') || target.getAttribute('title') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (/^(input|textarea|select)$/.test(tag) && !/^(button|submit|reset|checkbox|radio)$/.test((target.getAttribute('type') || 'text').toLowerCase())) text = '';
        var a = tag === 'a' ? target : (target.closest ? target.closest('a') : null); var href = a ? (a.href || '') : '';
        var rect = null; try { rect = target.getBoundingClientRect(); } catch (x) {}
        var e = { ty: 'cl', p: curPath, x: Math.round(ev.pageX), y: Math.round(ev.pageY), vx: Math.round(ev.clientX), vy: Math.round(ev.clientY), vw: W.innerWidth, sel: selector(target), tx: text, tg: tag, hr: href ? href.slice(0, 160) : undefined, rg: rage ? 1 : undefined };
        if (rect && rect.width > 0 && rect.height > 0) { e.rx = Math.round((ev.clientX - rect.left) / rect.width * 1000) / 1000; e.ry = Math.round((ev.clientY - rect.top) / rect.height * 1000) / 1000; }
        if (cfg.track.clicks !== false) { var hrefBefore = L.href; mutated = false; setTimeout(function () { if (!inter && !mutated && L.href === hrefBefore) e.dd = 1; push(e); }, 350); }
        var evEl = target.closest ? target.closest('[data-bytgon-event]') : null; if (evEl) { var pr = null; try { var pj = evEl.getAttribute('data-bytgon-props'); if (pj) pr = JSON.parse(pj); } catch (x) {} push({ ty: 'ev', n: String(evEl.getAttribute('data-bytgon-event')).slice(0, 64), pr: pr || undefined, p: curPath }); }
        if (href) { try { var u = new URL(href, L.href); if (/^https?:$/.test(u.protocol)) { if (u.host && u.host !== L.host) { if (cfg.track.outbound !== false) push({ ty: 'out', p: curPath, u: u.href.slice(0, 300), tx: text.slice(0, 60) }); } else if (DL_RE.test(u.pathname) && cfg.track.downloads !== false) push({ ty: 'dl', p: curPath, u: u.href.slice(0, 300) }); } else if (/^(mailto|tel):$/.test(u.protocol)) push({ ty: 'ev', n: u.protocol.slice(0, -1), p: curPath }); } catch (x) {} }
      } catch (x) {}
    }, true);
    var formsStarted = {};
    function formId(f) { try { return (f.id || f.getAttribute('name') || f.getAttribute('data-bytgon-form') || (f.getAttribute('action') || '').split('?')[0].slice(-60) || selector(f)).slice(0, 60); } catch (e) { return 'formulario'; } }
    D.addEventListener('focusin', function (ev) { try { if (cfg.track.forms === false) return; var f = ev.target && ev.target.form; if (!f || f.tagName !== 'FORM') return; var id = formId(f); if (formsStarted[id]) return; formsStarted[id] = 1; push({ ty: 'fi', p: curPath, id: id }); } catch (e) {} }, true);
    D.addEventListener('submit', function (ev) { try { if (cfg.track.forms === false) return; var f = ev.target; if (!f || f.tagName !== 'FORM') return; push({ ty: 'fs', p: curPath, id: formId(f), n: f.elements ? f.elements.length : 0 }); flush(); } catch (x) {} }, true);
    var mediaSeen = {}; ['play', 'ended'].forEach(function (n) { D.addEventListener(n, function (ev) { try { var m = ev.target; if (!m || !/^(VIDEO|AUDIO)$/.test(m.tagName)) return; var u = (m.currentSrc || m.src || (m.querySelector('source') || {}).src || '').slice(0, 200); var k = n + '|' + u + '|' + curPath; if (mediaSeen[k]) return; mediaSeen[k] = 1; push({ ty: 'md', p: curPath, u: u, a: n === 'play' ? 'play' : 'end' }); } catch (e) {} }, true); });
    /* errores */
    var errSeen = {}, errN = 0;
    function err(m, src, ln, col, st) { try { if (cfg.track.errors === false || errN >= 12) return; var k = m + '|' + src; if (errSeen[k]) return; errSeen[k] = 1; errN++; push({ ty: 'err', p: curPath, m: m.slice(0, 240), src: (src || '').slice(0, 160), ln: ln || 0, col: col || 0, st: (st || '').slice(0, 400) }); } catch (e) {} }
    W.addEventListener('error', function (ev) { try { if (ev.target && ev.target !== W && ev.target.tagName) { var tg = ev.target; if (/^(IMG|SCRIPT|LINK|VIDEO|AUDIO|SOURCE)$/.test(tg.tagName)) err('No se pudo cargar ' + tg.tagName.toLowerCase() + ': ' + String(tg.src || tg.href || '').slice(0, 150), '', 0, 0, ''); return; } var m = (ev.message || (ev.error && ev.error.message) || 'Error'); if (/Script error/i.test(m) && !ev.filename) return; err(m, ev.filename, ev.lineno, ev.colno, ev.error && ev.error.stack); } catch (x) {} }, true);
    W.addEventListener('unhandledrejection', function (ev) { try { var r = ev.reason; var m = (r && (r.message || String(r)) || 'Promesa rechazada'); err('Promise: ' + m, '', 0, 0, r && r.stack); } catch (x) {} });

    /* ───────── Web Vitals ───────── */
    var vitals = { lcp: null, lcpEl: '', cls: 0, inp: null, fcp: null }; var clsS = { v: 0, start: 0, prev: 0 }; var inpList = []; var vitalsSent = false;
    try {
      if ('PerformanceObserver' in W) {
        try { new PerformanceObserver(function (l) { var es = l.getEntries(); if (es.length) { var e = es[es.length - 1]; vitals.lcp = e.startTime; try { vitals.lcpEl = e.element ? selector(e.element) : ''; } catch (x) {} } }).observe({ type: 'largest-contentful-paint', buffered: true }); } catch (e) {}
        try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (en) { if (en.hadRecentInput) return; if (en.startTime - clsS.prev > 1000 || en.startTime - clsS.start > 5000) clsS = { v: 0, start: en.startTime, prev: en.startTime }; clsS.v += en.value; clsS.prev = en.startTime; if (clsS.v > vitals.cls) vitals.cls = clsS.v; }); }).observe({ type: 'layout-shift', buffered: true }); } catch (e) {}
        try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (en) { if (en.name === 'first-contentful-paint') vitals.fcp = en.startTime; }); }).observe({ type: 'paint', buffered: true }); } catch (e) {}
        try { new PerformanceObserver(function (l) { l.getEntries().forEach(function (en) { if (!en.interactionId) return; var i = Math.floor(en.interactionId / 7); var found = false; for (var k = 0; k < inpList.length; k++) if (inpList[k].id === i) { found = true; if (en.duration > inpList[k].d) inpList[k].d = en.duration; } if (!found) inpList.push({ id: i, d: en.duration }); if (inpList.length > 200) inpList.sort(function (a, b) { return b.d - a.d; }).splice(100); }); }).observe({ type: 'event', buffered: true, durationThreshold: 16 }); } catch (e) {}
      }
    } catch (e) {}
    function inp() { if (!inpList.length) return null; var s = inpList.slice().sort(function (a, b) { return b.d - a.d; }); var idx = Math.min(s.length - 1, Math.floor(s.length / 50)); return s[idx].d; }
    function sendVitals() { if (vitalsSent || cfg.track.vitals === false) return; vitalsSent = true; var p = firstPath || curPath; if (vitals.lcp != null) push({ ty: 'wv', p: p, n: 'lcp', v: Math.round(vitals.lcp), el: vitals.lcpEl || undefined }); push({ ty: 'wv', p: p, n: 'cls', v: Math.round(vitals.cls * 1000) / 1000 }); var i = inp(); if (i != null) push({ ty: 'wv', p: p, n: 'inp', v: Math.round(i) }); if (vitals.fcp != null) push({ ty: 'wv', p: p, n: 'fcp', v: Math.round(vitals.fcp) }); var pf = perf(); if (pf && pf.ttfb) push({ ty: 'wv', p: p, n: 'ttfb', v: pf.ttfb }); }

    /* ───────── grabador (carga perezosa) ───────── */
    var REC = null, recWanted = false;
    function recDecision() { var d = get(SS, '_bya_rp'); if (d === '1' || d === '0') return d === '1'; var ok = cfg.replay && CONSENT !== 'denied' && Math.random() * 100 < Number(cfg.sample || 0); set(SS, '_bya_rp', ok ? '1' : '0'); return ok; }
    function loadRec(force) { if (REC || recWanted) return; if (!force && !recDecision()) return; recWanted = true; var src = cfg.r || RJS || (ORIGIN + '/assets/bytgon-r.js?v=3'); var boot = function () { try { if (W.__bytgonR && !REC) { REC = W.__bytgonR.start({ push: push, flush: flush, send: function (evs) { sendNow(batch(evs)); }, mask: !!cfg.mask, path: function () { return curPath || path(); }, docH: docH }); } } catch (e) {} }; if (W.__bytgonR) return boot(); try { var s = D.createElement('script'); s.async = true; s.src = src; s.onload = boot; s.onerror = function () { recWanted = false; }; (D.head || D.documentElement).appendChild(s); } catch (e) { recWanted = false; } }

    /* ───────── API pública y cola previa ───────── */
    var prevQ = (W.bytgon && W.bytgon.q) || [];
    function api(cmd, a, b) {
      try {
        if (cmd === 'event') { var pr = b && typeof b === 'object' ? b : (typeof b === 'number' ? { value: b } : undefined); push({ ty: 'ev', n: String(a || '').slice(0, 64), pr: pr, p: curPath }); }
        else if (cmd === 'set') { props = Object.assign(props || {}, a || {}); push({ ty: 'id', pr: props, p: curPath }); }
        else if (cmd === 'identify') { props = Object.assign(props || {}, b || {}, { uid: String(a || '').slice(0, 80) }); push({ ty: 'id', pr: props, p: curPath }); }
        else if (cmd === 'pageview') pageview(true);
        else if (cmd === 'consent') { var s = a === 'denied' ? 'denied' : 'granted'; CONSENT = s; set(LS, '_bya_c', s); if (s === 'denied') { VID = null; del(LS, '_bya_v'); if (REC) { REC.stop(); REC = null; } } push({ ty: 'cs', s: s, p: curPath }); flush(); }
        else if (cmd === 'optout') { if (a === false) del(LS, '_bya_optout'); else { set(LS, '_bya_optout', '1'); if (REC) { REC.stop(); REC = null; } } }
        else if (cmd === 'replay') { if (a === 'stop') { set(SS, '_bya_rp', '0'); if (REC) { REC.stop(); REC = null; } } else { set(SS, '_bya_rp', '1'); loadRec(true); } }
        else if (cmd === 'flush') flush();
      } catch (e) {}
    }
    W.bytgon = function () { api.apply(null, arguments); }; W.bytgon.q = []; W.bytgon.v = 3;
    /* navegación en apps de una sola página */
    try { var ps = history.pushState, rs = history.replaceState; history.pushState = function () { var r = ps.apply(this, arguments); setTimeout(function () { pageview(); }, 0); return r; }; history.replaceState = function () { var r = rs.apply(this, arguments); setTimeout(function () { pageview(); }, 0); return r; }; W.addEventListener('popstate', function () { setTimeout(function () { pageview(); }, 0); }); W.addEventListener('hashchange', function () { if (cfg.hash) setTimeout(function () { pageview(); }, 0); }); } catch (e) {}
    /* salida y visibilidad */
    function onHide() { try { sendVitals(); if (REC) REC.flush(); leave(); flush(true); } catch (e) {} }
    D.addEventListener('visibilitychange', function () { try { if (D.hidden) { push({ ty: 'vis', s: 'hidden', p: curPath }); onHide(); } else { engT = now(); lastAct = now(); push({ ty: 'vis', s: 'visible', p: curPath }); } } catch (e) {} });
    W.addEventListener('pagehide', onHide);
    /* arranque */
    loadCfg(function () { try { pageview(true); for (var i = 0; i < prevQ.length; i++) api.apply(null, prevQ[i]); if (D.readyState === 'complete') setTimeout(sendVitals, 4000); else W.addEventListener('load', function () { setTimeout(sendVitals, 4000); }); var startRec = function () { setTimeout(function () { loadRec(false); }, 300); }; if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', startRec); else startRec(); } catch (e) {} });
  } catch (e) {}
})();
