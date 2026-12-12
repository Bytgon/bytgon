/* assets/bytgon-blog-nav.js — Bytgon Blog 2 · v196 · EL BOTÓN «Blog» DEL MENÚ
 * Se inyecta en la web (nginx sub_filter o fragmento) y se sirve desde el mismo dominio en <blog>/_nav.js.
 * Encuentra el menú principal REAL (aunque lo pinte JavaScript), añade el botón como ÚLTIMO elemento heredando el tamaño,
 * la fuente, el radio y el espaciado de sus hermanos, con el color corporativo (variables CSS de la web → theme-color →
 * botón principal) y tinta con contraste calculado; lo clona en el menú móvil; vuelve a insertarlo si la web repinta el menú;
 * nunca duplica; no usa innerHTML ni atributos style (vale con CSP estricta) y pesa poco. Config en window.__BLNAV. */
(function () {
  'use strict';
  var C = window.__BLNAV || {}; if (!C.path) return; var H = document.documentElement; if (H.hasAttribute('data-bytgon-blog')) return; if (window.__blnavDone) return; window.__blnavDone = 1;
  var ID = 'bytgon-blog-nav', MID = 'bytgon-blog-nav-m', LABEL = C.label || 'Blog', KEY = C.key || '';
  var attempts = 0, removed = 0, t0 = Date.now(), timer = null, mo = null;
  function q(sel, root) { try { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); } catch (e) { return []; } }
  function txt(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim(); }
  function brandText(el) { try { var c = el.cloneNode(true); q('small, sub, sup, [class*="tagline"], [class*="slogan"], [class*="subtitle"], [class*="claim"], [aria-hidden="true"]', c).forEach(function (x) { x.parentNode && x.parentNode.removeChild(x); }); var parts = [], w = document.createTreeWalker(c, 4); while (w.nextNode()) { var t = (w.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim(); if (t) parts.push(t); } var out = parts.join(' ').replace(/\s+/g, ' ').trim(); return (out || (el.getAttribute('aria-label') || '').trim()).slice(0, 60); } catch (e) { return txt(el).slice(0, 60); } }
  function pickRadius() { var groups = ['.card, [class*="card"], article, [class*="panel"], [class*="box"], [class*="tile"]', '.btn, button, [class*="button"], input, select, textarea']; for (var g = 0; g < groups.length; g++) { var els = q(groups[g]).slice(0, 60); for (var i = 0; i < els.length; i++) { var el = els[i]; if (!visible(el)) continue; var r = el.getBoundingClientRect(); if (r.width < 80 || r.height < 28) continue; var br = parseFloat(getComputedStyle(el).borderTopLeftRadius); if (br >= 2 && br <= 40) return Math.round(br) + 'px'; } } return ''; }
  function visible(el) { if (!el) return false; var r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; var cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none'; }
  function inHidden(el) { return !!(el.closest && el.closest('#' + MID + ',[aria-modal="true"],[role="dialog"],.mnav,.mobile-nav,.offcanvas,[hidden],template')); }
  function links(el) { var n = 0; q('a[href]', el).forEach(function (a) { if (a.id === ID) return; if (txt(a) && visible(a)) n++; }); return n; }
  var SELS = ['nav[aria-label="Principal"]', 'nav[aria-label="Main"]', 'nav[aria-label="Primary"]', 'nav[aria-label="primary"]', 'nav[aria-label="main"]', '#topbar nav', 'header nav', '.topbar nav', '.navbar nav', 'nav.nav', 'nav.main-nav', 'nav.primary', 'nav[role="navigation"]', '.navbar-nav', '.nav-menu', '.main-nav', '.menu-primary', '.primary-menu', '#primary-menu', 'header ul.menu', 'header ul', 'nav ul', 'nav', 'header'];
  function linksAny(el) { var n = 0; q('a[href]', el).forEach(function (a) { if (a.id === ID) return; if (txt(a)) n++; }); return n; }
  function findNav(allowHidden) {
    var best = null, bs = 0;
    for (var i = 0; i < SELS.length; i++) {
      var els = q(SELS[i]); for (var j = 0; j < els.length; j++) {
        var el = els[j]; if (inHidden(el)) continue; var vis = visible(el); if (!vis && !allowHidden) continue; if (vis) { var r = el.getBoundingClientRect(); if (r.top > Math.max(260, innerHeight * 0.35)) continue; }
        var n = vis ? links(el) : linksAny(el); if (n < 2) continue; var score = n * 2 + Math.max(0, 24 - i) + (el.tagName === 'UL' || el.tagName === 'OL' ? 3 : 0) + (el.tagName === 'NAV' ? 4 : 0);
        if (score > bs) { bs = score; best = el; }
      }
      if (best && i >= 4 && bs >= 10) break;
    }
    if (!best) return null;
    if (best.tagName !== 'UL' && best.tagName !== 'OL') { var uls = q(':scope > ul, :scope > ol, :scope > div > ul', best).filter(function (u) { return visible(u) && links(u) >= 2; }); if (uls.length === 1) best = uls[0]; }
    return best;
  }
  function lastItem(container) { var kids = container.children; for (var i = kids.length - 1; i >= 0; i--) { var k = kids[i]; if (k.id === ID || k.id === MID) continue; if (!visible(k)) continue; if (k.tagName === 'A' && k.getAttribute('href')) return k; if (k.tagName === 'LI' && k.querySelector('a[href]')) return k; if ((k.tagName === 'DIV' || k.tagName === 'SPAN') && k.querySelector(':scope > a[href]') && links(k) === 1) return k; } return null; }
  function parseRgb(s) { var m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?/.exec(s || ''); if (!m) return null; if (m[4] !== undefined && parseFloat(m[4]) === 0) return null; return [+m[1], +m[2], +m[3]]; }
  function toRgb(v) { if (!v) return null; var el = document.createElement('i'); el.style.color = ''; el.style.color = String(v).trim(); if (!el.style.color) return null; document.body.appendChild(el); var c = parseRgb(getComputedStyle(el).color); document.body.removeChild(el); return c; }
  function lum(c) { var f = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); }
  function contrast(a, b) { var x = lum(a), y = lum(b); var hi = Math.max(x, y), lo = Math.min(x, y); return (hi + 0.05) / (lo + 0.05); }
  function sat(c) { var mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]); return mx ? (mx - mn) / mx : 0; }
  function rgbStr(c) { return 'rgb(' + c[0] + ', ' + c[1] + ', ' + c[2] + ')'; }
  var VARS = ['--b-600', '--brand', '--brand-color', '--primary', '--color-primary', '--primary-color', '--accent', '--color-accent', '--accent-color', '--main', '--main-color', '--theme-color', '--bs-primary', '--wp--preset--color--primary', '--color-brand', '--blue'];
  function brandColor(tplA) {
    if (C.color) { var cc = toRgb(C.color); if (cc) return cc; }
    var rs = getComputedStyle(H); for (var i = 0; i < VARS.length; i++) { var v = rs.getPropertyValue(VARS[i]); if (v && v.trim()) { var c = toRgb(v.trim()); if (c && sat(c) > 0.25 && lum(c) < 0.85 && lum(c) > 0.02) return c; } }
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) { var mc = toRgb(meta.getAttribute('content')); if (mc && sat(mc) > 0.2 && lum(mc) < 0.85) return mc; }
    var btns = q('.btn.primary, .btn-primary, .button-primary, .button.primary, a.primary, button.primary, .cta, [class*="btn-primary"], button[type="submit"]'); for (var k = 0; k < btns.length; k++) { if (!visible(btns[k])) continue; var bg = parseRgb(getComputedStyle(btns[k]).backgroundColor); if (bg && sat(bg) > 0.2 && lum(bg) < 0.85) return bg; }
    if (tplA) { var lc = parseRgb(getComputedStyle(tplA).color); if (lc && sat(lc) > 0.35 && lum(lc) < 0.6) return lc; }
    var hdr = document.querySelector('header, #topbar, .topbar'); if (hdr) { var hb = parseRgb(getComputedStyle(hdr).backgroundColor); if (hb && sat(hb) > 0.3 && lum(hb) < 0.5) return hb; }
    return [18, 71, 217];
  }
  function inkFor(bg) { if (C.ink) { var c = toRgb(C.ink); if (c) return rgbStr(c); } return contrast(bg, [255, 255, 255]) >= contrast(bg, [11, 26, 58]) ? '#ffffff' : '#0b1a3a'; }
  function icon(size) {
    var NS = 'http://www.w3.org/2000/svg'; var s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('aria-hidden', 'true'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2.2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round');
    var paths = C.icon === 'news' ? ['M4 5h12a2 2 0 0 1 2 2v12H6a2 2 0 0 1-2-2z', 'M18 9h2a1 1 0 0 1 1 1v7a2 2 0 0 1-2 2', 'M7 9h6', 'M7 13h6', 'M7 17h4'] : C.icon === 'pen' ? ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'] : ['M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z', 'M20 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z', 'M7 8h4', 'M7 11.5h4', 'M13 8h4', 'M13 11.5h4'];
    for (var i = 0; i < paths.length; i++) { var p = document.createElementNS(NS, 'path'); p.setAttribute('d', paths[i]); s.appendChild(p); }
    s.style.flex = 'none'; s.style.display = 'inline-block'; s.style.verticalAlign = '-0.15em'; return s;
  }
  function styleButton(a, tplA, bg) {
    var cs = tplA ? getComputedStyle(tplA) : null; var st = a.style; var ink = inkFor(bg);
    st.display = 'inline-flex'; st.alignItems = 'center'; st.gap = '0.4em'; st.backgroundColor = rgbStr(bg); st.color = ink; st.textDecoration = 'none'; st.whiteSpace = 'nowrap'; st.border = '0'; st.boxShadow = 'none'; st.cursor = 'pointer'; st.lineHeight = '1.1'; st.boxSizing = 'border-box'; st.transition = 'filter .15s, transform .15s';
    var fs = cs ? parseFloat(cs.fontSize) : 0; if (!fs || fs < 8) fs = 14; st.fontSize = fs + 'px'; st.fontWeight = cs && parseInt(cs.fontWeight, 10) ? String(Math.max(600, parseInt(cs.fontWeight, 10))) : '600'; st.fontFamily = cs ? cs.fontFamily : 'inherit';
    var pl = cs ? parseFloat(cs.paddingLeft) : 0, pt = cs ? parseFloat(cs.paddingTop) : 0; st.padding = (pt >= 4 ? pt : Math.round((fs || 14) * 0.55)) + 'px ' + Math.max(pl >= 8 ? pl : 0, Math.round((fs || 14) * 0.95)) + 'px';
    var br = cs ? cs.borderRadius : ''; st.borderRadius = br && br !== '0px' && parseFloat(br) >= 4 ? br : '999px';
    var ml = cs ? parseFloat(cs.marginLeft) : 0; st.marginLeft = (ml > 0 ? ml : 6) + 'px'; st.minHeight = cs && parseFloat(cs.minHeight) ? cs.minHeight : '';
    a.onmouseenter = function () { a.style.filter = 'brightness(1.08)'; }; a.onmouseleave = function () { a.style.filter = ''; };
  }
  function makeButton(container) {
    var tpl = lastItem(container); var isLi = tpl && tpl.tagName === 'LI'; var tplA = tpl ? (tpl.tagName === 'A' ? tpl : tpl.querySelector('a[href]')) : null;
    var a = document.createElement('a'); a.id = ID; a.href = C.path; a.title = LABEL; a.setAttribute('data-bytgon-blog', KEY); a.setAttribute('aria-label', LABEL);
    if (tplA && tplA.className && typeof tplA.className === 'string') a.className = tplA.className.replace(/\b(active|current|on|selected|is-active|current-menu-item|has-menu|nav-compact)\b/g, '').replace(/\s+/g, ' ').trim();
    var bg = brandColor(tplA); a.appendChild(icon(tplA ? Math.round(parseFloat(getComputedStyle(tplA).fontSize) * 1.15) || 17 : 17)); var s = document.createElement('span'); s.textContent = LABEL; a.appendChild(s); styleButton(a, tplA, bg);
    if ((location.pathname + '/').indexOf(C.path.replace(/\/+$/, '') + '/') === 0) a.setAttribute('aria-current', 'page');
    var host = a; if (isLi) { host = document.createElement('li'); if (tpl.className && typeof tpl.className === 'string') host.className = tpl.className.replace(/\b(active|current|on|selected|is-active|current-menu-item)\b/g, '').trim(); host.appendChild(a); host.id = ID + '-li'; }
    container.appendChild(host); window.__blnavBg = rgbStr(bg); return a;
  }
  var MSELS = ['#mobile-nav .mnav-body', '.mnav-body', '.mobile-nav', '.mobile-menu', '.offcanvas-body', '.offcanvas nav', '.drawer nav', 'nav.mobile', '[data-mobile-nav]', '.menu-mobile', '#mobile-menu', '.navbar-collapse ul', '[role="dialog"] nav', '.mnav-panel'];
  function makeMobile() {
    if (C.mobile === false || document.getElementById(MID)) return; var box = null; for (var i = 0; i < MSELS.length && !box; i++) { var els = q(MSELS[i]); for (var j = 0; j < els.length; j++) { if (els[j].querySelector('a[href]') && !els[j].contains(document.getElementById(ID))) { box = els[j]; break; } } }
    if (!box) return; var rows = q('a[href]', box).filter(function (x) { return !x.closest('label, select, #' + MID) && txt(x); }); var last = rows[rows.length - 1]; if (!last) return;
    var row = last.cloneNode(true); row.id = MID; row.href = C.path; row.removeAttribute('data-nav'); row.removeAttribute('target'); row.className = (typeof row.className === 'string' ? row.className : '').replace(/\b(active|current|on|selected|is-active)\b/g, '').trim(); row.setAttribute('aria-label', LABEL); row.setAttribute('data-bytgon-blog', KEY);
    var strong = row.querySelector('b, strong, .mt > *:first-child, .title, .label'); var smalls = q('small, .sub, .desc', row); var iconBox = row.querySelector('.mi, .icon, svg');
    if (strong) { strong.textContent = LABEL; smalls.forEach(function (sm) { sm.textContent = C.sub || ''; }); } else { var kept = row.querySelector('svg'); while (row.firstChild) row.removeChild(row.firstChild); var sp = document.createElement('span'); sp.textContent = LABEL; if (kept) row.appendChild(kept.cloneNode(true)); row.appendChild(sp); }
    if (iconBox) { if (iconBox.tagName.toLowerCase() === 'svg') { var ni = icon(20); iconBox.parentNode.replaceChild(ni, iconBox); } else { while (iconBox.firstChild) iconBox.removeChild(iconBox.firstChild); iconBox.appendChild(icon(20)); } }
    var bgc = window.__blnavBg || rgbStr(brandColor(null)); row.style.color = inkFor(parseRgb(bgc) || [18, 71, 217]); row.style.backgroundColor = bgc; row.style.borderRadius = '12px'; row.style.marginTop = '6px';
    q('*', row).forEach(function (e) { e.style.color = 'inherit'; }); last.parentNode.insertBefore(row, last.nextSibling);
  }
  function fallback() { if (document.getElementById(ID)) return; var hdr = document.querySelector('header'); var a = document.createElement('a'); a.id = ID; a.href = C.path; a.setAttribute('data-bytgon-blog', KEY); a.appendChild(icon(17)); var s = document.createElement('span'); s.textContent = LABEL; a.appendChild(s); var bg = brandColor(null); styleButton(a, null, bg); if (hdr && visible(hdr) && getComputedStyle(hdr).display !== 'none') { hdr.appendChild(a); a.style.marginLeft = 'auto'; } else { a.style.position = 'fixed'; a.style.top = '12px'; a.style.right = '12px'; a.style.zIndex = '2147483000'; a.style.boxShadow = '0 6px 20px rgba(0,0,0,.18)'; document.body.appendChild(a); } }
  function insert() { makeMobile(); if (document.getElementById(ID)) return true; var nav = findNav(false) || (attempts >= 2 || innerWidth < 900 ? findNav(true) : null); if (!nav) return false; makeButton(nav); makeMobile(); try { document.dispatchEvent(new CustomEvent('bytgon-blog-nav', { detail: { path: C.path } })); } catch (e) {} return true; }
  function schedule(ms) { if (timer) return; timer = setTimeout(function () { timer = null; attempts++; if (!insert()) { if (attempts === 12 || (Date.now() - t0 > 6000 && !document.getElementById(ID))) fallback(); } }, ms || 0); }
  function boot() {
    if (!insert()) { [200, 600, 1200, 2500, 4500].forEach(function (ms) { setTimeout(function () { if (!document.getElementById(ID)) schedule(0); }, ms); }); setTimeout(function () { if (!document.getElementById(ID)) fallback(); }, 7000); }
    try { mo = new MutationObserver(function () { if (!document.getElementById(ID)) { removed++; if (removed > 60) { mo.disconnect(); return; } schedule(60); } else if (!document.getElementById(MID)) schedule(300); }); mo.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
    window.addEventListener('popstate', function () { schedule(80); });
    if (/[?&]bl_learn=/.test(location.search)) setTimeout(learn, 900);
  }
  /* ───── aprender la piel (solo cuando el dueño abre la web desde el panel con un ticket firmado) ───── */
  function learn() {
    try {
      var ticket = (/[?&]bl_learn=([^&]+)/.exec(location.search) || [])[1]; if (!ticket) return;
      var nav = findNav(); var navLinks = []; if (nav) q('a[href]', nav).forEach(function (a) { if (a.id === ID || !txt(a) || !visible(a)) return; navLinks.push({ label: txt(a).slice(0, 60), href: a.href }); });
      var mob = []; var mbox = null; for (var i = 0; i < MSELS.length && !mbox; i++) { mbox = q(MSELS[i])[0] || null; } if (mbox) q('a[href]', mbox).forEach(function (a) { if (a.id === MID || !txt(a)) return; var b = a.querySelector('b, strong'); mob.push({ label: (b ? txt(b) : txt(a)).slice(0, 60), href: a.href }); });
      var foot = []; var f = document.querySelector('footer'); if (f) q('a[href]', f).forEach(function (a) { if (txt(a) && txt(a).length <= 40) foot.push({ label: txt(a), href: a.href }); });
      var brandA = document.querySelector('a.brand, a.logo, .navbar-brand, a[rel="home"], header a[href="/"]'); var logoImg = brandA ? brandA.querySelector('img') : document.querySelector('header img, #topbar img'); var brand = { name: brandA ? brandText(brandA) : (document.querySelector('meta[property="og:site_name"]') || {}).content || '', logo: logoImg ? logoImg.currentSrc || logoImg.src : '', href: brandA ? brandA.getAttribute('href') : '/' };
      var tplA = nav ? lastItem(nav) : null; if (tplA && tplA.tagName !== 'A') tplA = tplA.querySelector('a'); var bg = brandColor(tplA); var bodyCs = getComputedStyle(document.body); var hdr = document.querySelector('header, #topbar, .topbar'); var hcs = hdr ? getComputedStyle(hdr) : null; var rootCs = getComputedStyle(H);
      var attr = '', val = ''; ['data-theme', 'data-mode', 'data-color-scheme', 'data-bytheme', 'data-scheme', 'data-color-mode', 'class'].forEach(function (n) { var v = H.getAttribute(n); if (!attr && v && /dark|light|night|day/.test(v)) { attr = n; val = v; } });
      var key = ''; try { for (var k = 0; k < localStorage.length; k++) { var kk = localStorage.key(k); if (/theme|scheme|mode/i.test(kk) && /^(dark|light|auto|night|day|system)$/i.test(String(localStorage.getItem(kk)))) { key = kk; break; } } } catch (e) {}
      var bgBody = parseRgb(bodyCs.backgroundColor) || parseRgb(rootCs.backgroundColor) || [255, 255, 255]; var darkNow = lum(bgBody) < 0.3;
      var tokens = { font: bodyCs.fontFamily, brand: rgbStr(bg), brand_ink: inkFor(bg), ink: bodyCs.color, bg: rgbStr(bgBody), surface: hcs ? hcs.backgroundColor : '', border: hcs ? hcs.borderBottomColor : '', radius: pickRadius(), nav_h: hcs ? Math.round(hdr.getBoundingClientRect().height) + 'px' : '', link: tplA ? getComputedStyle(tplA).color : '' };
      var payload = { ticket: ticket, key: KEY, nav: navLinks, mobile: mob, footer: foot, brand: brand, theme: { attr: attr, value: val, key: key, dark_now: darkNow }, tokens: darkNow ? {} : tokens, dark: darkNow ? { ink: tokens.ink, bg: tokens.bg, surface: tokens.surface, border: tokens.border, muted: '' } : {}, nav_style: tplA ? { font_size: getComputedStyle(tplA).fontSize, font_weight: getComputedStyle(tplA).fontWeight, padding: getComputedStyle(tplA).padding, radius: getComputedStyle(tplA).borderRadius, color: getComputedStyle(tplA).color } : {}, viewport: innerWidth + 'x' + innerHeight, ua: navigator.userAgent.slice(0, 120) };
      fetch(C.path.replace(/\/+$/, '') + '/_learn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (j) { toast(j && j.ok ? (C.learned_msg || 'Piel aprendida. Ya puedes cerrar esta pestaña.') : 'No se pudo guardar la piel.'); if (j && j.ok) setTimeout(function () { try { window.close(); } catch (e) {} }, 1800); }).catch(function () { toast('No se pudo enviar la piel.'); });
    } catch (e) {}
  }
  function toast(msg) { var d = document.createElement('div'); d.textContent = msg; var s = d.style; s.position = 'fixed'; s.left = '50%'; s.bottom = '24px'; s.transform = 'translateX(-50%)'; s.background = '#0b1a3a'; s.color = '#fff'; s.padding = '12px 18px'; s.borderRadius = '12px'; s.font = '600 14px system-ui, sans-serif'; s.zIndex = '2147483001'; s.boxShadow = '0 10px 30px rgba(0,0,0,.3)'; document.body.appendChild(d); setTimeout(function () { d.remove(); }, 5000); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
