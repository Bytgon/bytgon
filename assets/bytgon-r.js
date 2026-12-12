/* assets/bytgon-r.js — Bytgon Analytics 2 · grabador de sesión v3 (lo carga bytgon-a.js solo si la web lo tiene activado)
 * Captura el DOM tal como lo ve el visitante (instantánea + cambios), ratón, scroll, clics, tamaño de ventana, campos (solo la
 * longitud, enmascarados) y navegación, para reproducirlo paso a paso. Nunca envía lo que se teclea ni contraseñas. */
(function () {
  'use strict';
  if (window.__bytgonR) return;
  var W = window, D = document;
  var MASK_SEL = 'input[type=password],input[type=email],input[type=tel],[data-bytgon-mask],[data-private],.bytgon-mask';
  var SKIP = { SCRIPT: 1, NOSCRIPT: 1, TEMPLATE: 1 };
  function start(api) {
    var ids = new WeakMap(), nextId = 1, ON = true, b = Date.now(), bytes = 0, stopped = false;
    var mv = [], scs = [], cls = [], vps = [], ins = [], muts = [], mutT = null, lastMv = 0, lastSc = 0, maskAll = !!api.mask;
    var mask = function (s) { return String(s).replace(/[^\s]/g, '*'); };
    function idOf(n) { var i = ids.get(n); if (!i) { i = nextId++; ids.set(n, i); } return i; }
    function absUrl(v) { try { return new URL(v, location.href).href; } catch (e) { return v; } }
    function attrs(el) { var o = {}; var a = el.attributes; for (var i = 0; i < a.length; i++) { var n = a[i].name, v = a[i].value; if (/^on/i.test(n) || n === 'srcdoc' || n === 'integrity' || n === 'nonce') continue; if ((n === 'src' || n === 'href' || n === 'poster' || n === 'action' || n === 'data-src') && v && !/^(data:|blob:|javascript:|#)/i.test(v)) v = absUrl(v); if (n === 'srcset') v = v.split(',').map(function (p) { var q = p.trim().split(/\s+/); return absUrl(q[0]) + (q[1] ? ' ' + q[1] : ''); }).join(', '); if (v.length > 4000 && n !== 'style') v = v.slice(0, 4000); o[n] = v; } return o; }
    function inputVal(el) { var t = (el.getAttribute('type') || 'text').toLowerCase(); if (/^(checkbox|radio)$/.test(t)) return { c: !!el.checked }; if (/^(button|submit|reset|image|hidden|file)$/.test(t)) return null; var v = el.value || ''; if (!v) return { v: '' }; if (t === 'password' || el.matches(MASK_SEL) || el.tagName === 'TEXTAREA' || true) return { v: mask(v) }; return { v: v }; }
    function ser(n, depth) {
      if (depth > 120) return null; var t = n.nodeType;
      if (t === 3) { var tx = n.nodeValue || ''; if (tx.length > 20000) tx = tx.slice(0, 20000); var p = n.parentNode; var masked = maskAll || (p && p.nodeType === 1 && (p.closest && p.closest(MASK_SEL))); if (p && p.nodeType === 1 && (p.tagName === 'STYLE' || p.tagName === 'TITLE')) masked = false; return { i: idOf(n), x: masked ? mask(tx) : tx }; }
      if (t === 10) return { i: idOf(n), n: '#doctype', x: n.name || 'html' };
      if (t !== 1) return null;
      var tag = n.tagName; if (SKIP[tag]) return null; var tl = tag.toLowerCase(); var o = { i: idOf(n), n: tl, a: attrs(n) };
      if (n.namespaceURI === 'http://www.w3.org/2000/svg') o.s = 1;
      if (tl === 'style') { try { var sh = n.sheet; if (sh && sh.cssRules && sh.cssRules.length) { var css = ''; for (var r = 0; r < sh.cssRules.length; r++) css += sh.cssRules[r].cssText + '\n'; if (css.length > 400000) css = css.slice(0, 400000); return { i: o.i, n: 'style', a: o.a, c: [{ i: nextId++, x: css }] }; } } catch (e) {} }
      if (tl === 'link' && /stylesheet/i.test(o.a.rel || '') && o.a.href) { try { var lsh = n.sheet; if (lsh && lsh.cssRules && lsh.cssRules.length && /^blob:|^data:/.test(o.a.href)) { var css2 = ''; for (var r2 = 0; r2 < lsh.cssRules.length; r2++) css2 += lsh.cssRules[r2].cssText + '\n'; return { i: o.i, n: 'style', a: {}, c: [{ i: nextId++, x: css2.slice(0, 400000) }] }; } } catch (e) {} }
      if (tl === 'iframe' || tl === 'object' || tl === 'embed') { delete o.a.src; delete o.a.data; o.ph = 1; return o; }
      if (tl === 'canvas') { try { if (n.width * n.height <= 1200000) o.a.src = n.toDataURL('image/webp', 0.6).slice(0, 300000); } catch (e) {} o.n = 'img'; o.cv = 1; return o; }
      if (tl === 'video') { if (o.a.src) { o.a.poster = o.a.poster || ''; } o.a.autoplay = ''; delete o.a.src; o.ph = 1; }
      if (tl === 'input' || tl === 'textarea') { var iv = inputVal(n); if (iv) { if (iv.v != null) o.a.value = iv.v; if (iv.c != null) { if (iv.c) o.a.checked = ''; else delete o.a.checked; } } delete o.a.autofocus; }
      if (tl === 'select') { o.sv = n.selectedIndex; }
      if (tl === 'option' && n.selected) o.a.selected = '';
      if (n.scrollTop || n.scrollLeft) { o.st = n.scrollTop; o.sl = n.scrollLeft; }
      var c = []; var ch = n.childNodes; for (var i = 0; i < ch.length; i++) { var s = ser(ch[i], depth + 1); if (s) c.push(s); } if (c.length) o.c = c;
      if (n.shadowRoot) { var sc = []; var sh2 = n.shadowRoot.childNodes; for (var j = 0; j < sh2.length; j++) { var s2 = ser(sh2[j], depth + 1); if (s2) sc.push(s2); } o.sh = sc; }
      return o;
    }
    function docSer() { var c = []; var ch = D.childNodes; for (var i = 0; i < ch.length; i++) { var s = ser(ch[i], 0); if (s) c.push(s); } return { n: '#document', c: c, w: W.innerWidth, h: W.innerHeight, sx: W.scrollX || 0, sy: W.scrollY || 0, u: location.href, t: D.title }; }
    function vp() { return [W.innerWidth, W.innerHeight, api.docH()]; }
    function sendBig(k, d, extra) { var ev = { ty: 'rp', k: k, b: Date.now(), p: api.path(), vp: vp(), d: d }; if (extra) for (var x in extra) ev[x] = extra[x]; var size = JSON.stringify(ev).length; bytes += size; if (bytes > 6000000) { stop(); return; } api.send([ev]); }
    function snapshot(full) { try { var d = docSer(); sendBig('snap', d, { full: full ? 1 : undefined, u: location.href }); } catch (e) {} }
    /* mutaciones */
    var mo = null;
    try { mo = new MutationObserver(function (list) { if (!ON) return; var t = Date.now(); var acts = []; var added = new Set();
      for (var i = 0; i < list.length; i++) { var m = list[i]; var tg = m.target;
        if (m.type === 'childList') { for (var r = 0; r < m.removedNodes.length; r++) { var rn = m.removedNodes[r]; var rid = ids.get(rn); if (rid) acts.push({ k: 'rm', i: rid }); }
          for (var a = 0; a < m.addedNodes.length; a++) { var an = m.addedNodes[a]; if (added.has(an) || !an.isConnected) continue; var pid = ids.get(tg) || (tg === D ? 0 : null); if (pid == null) continue; var s = ser(an, 0); if (!s) continue; added.add(an); var nb = an.nextSibling; while (nb && !ids.get(nb)) nb = nb.nextSibling; acts.push({ k: 'add', p: pid, b: nb ? ids.get(nb) : null, n: s }); } }
        else if (m.type === 'attributes') { var aid = ids.get(tg); if (!aid) continue; var name = m.attributeName; if (/^on/i.test(name)) continue; var v = tg.getAttribute(name); if (v != null && (name === 'src' || name === 'href' || name === 'poster') && !/^(data:|blob:|javascript:|#)/i.test(v)) v = absUrl(v); if (name === 'value' && tg.tagName === 'INPUT') v = v == null ? null : mask(v); acts.push({ k: 'at', i: aid, a: name, v: v }); }
        else if (m.type === 'characterData') { var cid = ids.get(tg); if (!cid) continue; var p = tg.parentNode; var masked = maskAll || (p && p.nodeType === 1 && p.closest && p.closest(MASK_SEL)); acts.push({ k: 'tx', i: cid, x: masked ? mask(tg.nodeValue || '') : (tg.nodeValue || '').slice(0, 20000) }); }
      }
      if (acts.length) { muts.push({ t: t, a: acts }); if (JSON.stringify(muts).length > 150000) flushMut(); else if (!mutT) mutT = setTimeout(flushMut, 2000); } }); mo.observe(D, { childList: true, subtree: true, attributes: true, characterData: true, attributeOldValue: false }); } catch (e) {}
    function flushMut() { if (mutT) { clearTimeout(mutT); mutT = null; } if (!muts.length) return; var d = muts; muts = []; sendBig('mut', d); }
    /* interacción */
    function onMove(ev) { if (!ON) return; var t = Date.now(); if (t - lastMv < 50) return; lastMv = t; var p = ev.touches ? ev.touches[0] : ev; if (!p) return; mv.push([t - b, Math.round(p.pageX), Math.round(p.pageY)]); if (mv.length > 300) flushSmall(); }
    function onScroll(ev) { if (!ON) return; var t = Date.now(); if (t - lastSc < 100 && ev.target === D) return; lastSc = t; var tg = ev.target; if (tg === D || tg === W || tg === D.documentElement || tg === D.body) scs.push([t - b, Math.round(W.scrollX || 0), Math.round(W.scrollY || 0), 0]); else if (tg && tg.nodeType === 1) { var id = ids.get(tg); if (id) scs.push([t - b, tg.scrollLeft, tg.scrollTop, id]); } }
    function onClick(ev) { if (!ON) return; var id = ev.target && ev.target.nodeType === 1 ? (ids.get(ev.target) || 0) : 0; cls.push([Date.now() - b, Math.round(ev.pageX), Math.round(ev.pageY), id]); }
    function onResize() { if (!ON) return; vps.push([Date.now() - b, W.innerWidth, W.innerHeight, api.docH()]); }
    function onInput(ev) { if (!ON) return; var el = ev.target; if (!el || el.nodeType !== 1) return; var id = ids.get(el); if (!id) return; var tl = el.tagName; if (tl === 'INPUT' || tl === 'TEXTAREA') { var iv = inputVal(el); if (!iv) return; ins.push([Date.now() - b, id, iv.v != null ? iv.v : null, iv.c != null ? (iv.c ? 1 : 0) : null]); } else if (tl === 'SELECT') ins.push([Date.now() - b, id, null, null, el.selectedIndex]); }
    function onVis() { if (!ON) return; cls.push([Date.now() - b, -1, -1, D.hidden ? -2 : -1]); }
    var opts = { passive: true, capture: true };
    W.addEventListener('mousemove', onMove, opts); W.addEventListener('touchmove', onMove, opts); W.addEventListener('touchstart', onMove, opts); D.addEventListener('scroll', onScroll, opts); D.addEventListener('click', onClick, opts); W.addEventListener('resize', onResize, opts); D.addEventListener('input', onInput, opts); D.addEventListener('change', onInput, opts); D.addEventListener('visibilitychange', onVis, opts);
    function flushSmall() { if (!ON) return; var t = Date.now(); if (mv.length) { api.push({ ty: 'rp', k: 'mv', b: b, p: api.path(), d: mv, vp: vp() }); mv = []; } if (scs.length) { api.push({ ty: 'rp', k: 'sc', b: b, p: api.path(), d: scs }); scs = []; } if (cls.length) { api.push({ ty: 'rp', k: 'cl', b: b, p: api.path(), d: cls }); cls = []; } if (vps.length) { api.push({ ty: 'rp', k: 'vp', b: b, p: api.path(), d: vps }); vps = []; } if (ins.length) { api.push({ ty: 'rp', k: 'in', b: b, p: api.path(), d: ins }); ins = []; } b = t; }
    var iv = setInterval(function () { if (!ON) return; flushMut(); flushSmall(); if (Date.now() - started > 60 * 60000) stop(); }, 5000);
    var fullT = setInterval(function () { if (ON) snapshot(true); }, 10 * 60000);
    var started = Date.now();
    function stop() { if (stopped) return; stopped = true; ON = false; try { flushMut(); flushSmall(); } catch (e) {} try { mo && mo.disconnect(); } catch (e) {} clearInterval(iv); clearInterval(fullT); W.removeEventListener('mousemove', onMove, opts); W.removeEventListener('touchmove', onMove, opts); W.removeEventListener('touchstart', onMove, opts); D.removeEventListener('scroll', onScroll, opts); D.removeEventListener('click', onClick, opts); W.removeEventListener('resize', onResize, opts); D.removeEventListener('input', onInput, opts); D.removeEventListener('change', onInput, opts); D.removeEventListener('visibilitychange', onVis, opts); }
    /* arranque: instantánea completa cuando el DOM está listo */
    var first = function () { snapshot(true); };
    if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', first); else first();
    W.addEventListener('load', function () { setTimeout(function () { if (ON) { flushMut(); } }, 500); });
    return { stop: stop, flush: function () { flushMut(); flushSmall(); }, nav: function (p) { if (!ON) return; flushMut(); flushSmall(); api.push({ ty: 'rp', k: 'nav', b: Date.now(), p: p, d: { u: location.href, t: D.title } }); setTimeout(function () { if (ON) snapshot(true); }, 400); } };
  }
  W.__bytgonR = { start: start, v: 3 };
})();
