/* assets/bytgon-casa.js — v276 · LA CASA EN TODOS LOS ESTUDIOS
 * =====================================================================================================================
 * Una pieza común para las páginas del panel (estudios y labs). Hace dos cosas y nada más:
 *
 *   1 · LA MARCA. En la cabecera de cada estudio va el logotipo de Bytgon y lleva al Inicio (/home.html), como en los labs
 *       nuevos. Donde la cabecera la pinta el propio estudio con su guion (Image, Video y Music Studio, Gestoría, Memoria,
 *       Task Lab, Proveedores) se pone aquí, y se vuelve a poner cada vez que el estudio repinta su barra.
 *
 *   2 · «TUS ACCESOS». Junto a la marca, un botón que abre los accesos que el dueño tiene en el escritorio del Inicio (los
 *       mismos del sidebar del chat), un buscador que contesta al escribir, las conversaciones recientes y todo lo demás
 *       de Bytgon. Se abre EN LA MISMA PESTAÑA: ir de Analytics a la Gestoría o a la Memoria es un clic, sin cerrar nada.
 *       (Ctrl o Cmd + clic, o el botón central, lo abren en otra pestaña, como cualquier enlace.)
 *
 * Cómo se usa: <script defer src="/assets/bytgon-casa.js?v=276"></script> en la página. La marca se localiza por
 *   [data-by-casa] (cabeceras escritas en el HTML) o por la clase de cada estudio (lista MARCAS). Para una página sin marca,
 *   un hueco <span data-by-casa="hueco"></span> donde deba ir.
 * El botón solo aparece con la sesión del dueño (el Pase de casa o la sesión local, o Firebase): en un panel compartido
 *   en público no sale. Dentro de un marco (la terminal incrustada en el panel) no hace nada.
 * Datos: el registro único (assets/bytgon-apps.js) y /api/panel?action=boot (qué existe en esta instalación, el escritorio
 *   y las conversaciones recientes). No guarda nada salvo una copia de un minuto en la pestaña para abrir al instante.
 * Si el registro cambia de sello (?v=), subirlo también aquí (APPS).
 * API: BytgonCasa.abrir() · .cerrar() · .revisar() · .build
 * ===================================================================================================================== */
(function () {
  'use strict';
  var W = window, D = document;
  if (W.BytgonCasa) return;
  try { if (W.top !== W.self) return; } catch (e) { return; }   /* incrustada en otra página: la casa la pone quien la incrusta */
  var BUILD = '276.0';
  var MARK = '/assets/bytgon-mark.svg?v=216', ICONS = '/assets/bytgon-icons.svg?v=200', APPS = '/assets/bytgon-apps.js?v=255', HOME = '/home.html';
  /* las cabeceras que pinta cada estudio con su guion: [selector de la marca, selector del icono que se cambia por el logotipo] */
  var MARCAS = [
    ['[data-by-casa]:not([data-by-casa="hueco"])', ''],
    ['a.ims-brand, a.vs-brand, a.ms-brand, a.ge-brand', ':scope > svg, :scope > .bgi'],
    ['.mm-brand, .tl-brand, .pv-brand', ':scope > .logo']
  ];
  var SEL = MARCAS.map(function (m) { return m[0]; }).join(', ') + ', [data-by-casa="hueco"]';
  var S = { sesion: false, boot: null, desk: undefined, q: '', sel: -1, abierto: false, ancla: null, vistas: [] };

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function ico(n, extra) { return '<svg class="byc-i' + (extra ? ' ' + extra : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="' + ICONS + '#bgi-' + esc(n) + '"/></svg>'; }
  function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }

  /* ───────────────────────── estilos (propios: la página puede no llevar el kit) ───────────────────────── */
  function estilos() {
    if (D.getElementById('bycStyle')) return;
    var st = D.createElement('style'); st.id = 'bycStyle';
    st.textContent = [
      '.byc-mark{width:26px;height:26px;display:block;flex:none;object-fit:contain}',
      '.byc-home{display:inline-flex;align-items:center;gap:9px;color:inherit;text-decoration:none;cursor:pointer;min-width:0}',
      '.byc-home:hover{text-decoration:none}',
      '.byc-btn{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;margin:0 2px 0 4px;padding:0;border:0;border-radius:10px;background:transparent;color:inherit;cursor:pointer;flex:none;font:inherit;font-size:18px;line-height:1;position:relative;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}',
      '.byc-btn:hover,.byc-btn[aria-expanded="true"]{background:rgba(120,140,190,.18)}',
      '.byc-btn:focus-visible{outline:2px solid rgba(12,54,173,.55);outline-offset:1px}',
      '.byc-btn[hidden]{display:none!important}',
      '[data-by-casa="hueco"]{display:inline-flex;align-items:center;flex:none}',
      '.byc-row{display:flex;align-items:center;gap:2px;margin:0 0 12px}',
      '@media (max-width:520px){.byc-slot .byc-home{display:none}}',
      '.byc-i{width:1em;height:1em;display:inline-block;vertical-align:-.16em;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none;pointer-events:none}',
      '@media (pointer:coarse){.byc-btn{width:44px;height:44px;margin:0}}',
      '.byc-back{position:fixed;inset:0;z-index:2147482000;background:transparent}',
      '.byc-pop{--b-bg:#fff;--b-ink:#0c0d0d;--b-mut:#5a6170;--b-dim:#8b93a7;--b-soft:rgba(12,54,173,.07);--b-soft2:rgba(12,54,173,.13);--b-blue:#0c36ad;--b-tile:#f3f6fc;--b-ring:rgba(12,54,173,.22);--b-sh:0 1px 3px rgba(12,54,173,.10),0 18px 48px rgba(12,54,173,.18);',
      ' position:fixed;z-index:2147482001;left:8px;top:56px;width:min(560px,calc(100vw - 16px));max-height:min(78vh,720px);display:flex;flex-direction:column;background:var(--b-bg);color:var(--b-ink);border-radius:22px;box-shadow:var(--b-sh);font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;text-align:left;overflow:hidden;-webkit-font-smoothing:antialiased}',
      '.byc-pop.byc-night{--b-bg:#0E1A34;--b-ink:#EAF2FF;--b-mut:#8FA6C8;--b-dim:#6d82a6;--b-soft:rgba(120,165,255,.10);--b-soft2:rgba(120,165,255,.18);--b-blue:#8ab4ff;--b-tile:#13203f;--b-ring:rgba(138,180,255,.35);--b-sh:0 0 0 1px rgba(120,165,255,.18),0 18px 48px rgba(0,0,0,.5)}',
      '.byc-pop *{box-sizing:border-box}',
      '.byc-find{display:flex;align-items:center;gap:8px;margin:12px 12px 4px;padding:0 6px 0 16px;height:46px;border-radius:999px;background:var(--b-tile);flex:none}',
      '.byc-find:focus-within{box-shadow:0 0 0 2px var(--b-ring)}',
      '.byc-find .byc-i{font-size:17px;color:var(--b-dim)}',
      '.byc-find input{flex:1 1 auto;min-width:0;height:44px;border:0;outline:0;background:transparent;color:var(--b-ink);font:inherit;font-size:15px;padding:0;margin:0;box-shadow:none;border-radius:0;-webkit-appearance:none;appearance:none}',
      '.byc-find input::placeholder{color:var(--b-dim);opacity:1}',
      '.byc-find input::-webkit-search-cancel-button{-webkit-appearance:none;display:none}',
      '.byc-x{width:36px;height:36px;border:0;border-radius:50%;background:transparent;color:var(--b-mut);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;font-size:17px;flex:none;padding:0}',
      '.byc-x:hover{background:var(--b-soft2);color:var(--b-ink)}',
      '.byc-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:4px 12px 14px;-webkit-overflow-scrolling:touch}',
      '.byc-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 6px 6px;font-size:11.5px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:var(--b-dim)}',
      '.byc-h a{font-size:12px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--b-blue);text-decoration:none;white-space:nowrap}',
      '.byc-h a:hover{text-decoration:underline}',
      '.byc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:2px}',
      '.byc-fold{grid-column:1/-1;margin:8px 6px 2px;font-size:12px;font-weight:700;color:var(--b-mut);display:flex;align-items:center;gap:6px}',
      '.byc-t{display:flex;flex-direction:column;align-items:center;gap:7px;padding:10px 4px 8px;border-radius:16px;color:var(--b-ink);text-decoration:none;text-align:center;min-height:92px;border:0;background:transparent;font:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}',
      '.byc-t:hover,.byc-t:focus-visible{background:var(--b-soft);text-decoration:none;outline:0}',
      '.byc-t .ic{width:46px;height:46px;border-radius:15px;background:var(--b-tile);color:var(--b-blue);display:flex;align-items:center;justify-content:center;font-size:22px;flex:none}',
      '.byc-t .nm{font-size:12px;font-weight:600;line-height:1.2;max-width:100%;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:break-word;-webkit-hyphens:auto;hyphens:auto}',
      '.byc-t.aqui .ic{background:#FFDA40;color:#0c0d0d}',
      '.byc-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 4px}',
      '.byc-chip{display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:0 14px;border-radius:999px;background:var(--b-soft);color:var(--b-ink);text-decoration:none;font-weight:600;font-size:13px;white-space:nowrap}',
      '.byc-chip:hover,.byc-chip:focus-visible{background:var(--b-soft2);text-decoration:none;outline:0}',
      '.byc-chip .byc-i{font-size:16px;color:var(--b-blue)}',
      '.byc-list{display:flex;flex-direction:column;gap:1px}',
      '.byc-g{margin:10px 6px 2px;font-size:12px;font-weight:700;color:var(--b-mut)}',
      '.byc-r{display:flex;align-items:center;gap:11px;min-height:44px;padding:5px 10px;border-radius:12px;color:var(--b-ink);text-decoration:none;border:0;background:transparent;font:inherit;text-align:left;cursor:pointer;width:100%;-webkit-tap-highlight-color:transparent}',
      '.byc-r:hover,.byc-r:focus-visible,.byc-r.sel{background:var(--b-soft);text-decoration:none;outline:0}',
      '.byc-r .ic{width:32px;height:32px;border-radius:10px;background:var(--b-tile);color:var(--b-blue);display:flex;align-items:center;justify-content:center;font-size:16px;flex:none}',
      '.byc-r .tx{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}',
      '.byc-r .nm{font-weight:600;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.byc-r .ds{font-size:12px;color:var(--b-mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.byc-r .tg{font-size:11.5px;color:var(--b-dim);white-space:nowrap;flex:none}',
      '.byc-r.aqui .tg{color:var(--b-blue);font-weight:700}',
      '.byc-empty{padding:26px 12px;text-align:center;color:var(--b-mut)}',
      '@media (max-width:640px){',
      ' .byc-back{background:rgba(6,12,28,.42)}',
      ' .byc-pop{left:0!important;right:0;top:auto!important;bottom:0;width:100%;max-height:86dvh;border-radius:22px 22px 0 0;padding-bottom:env(safe-area-inset-bottom,0)}',
      ' .byc-grid{grid-template-columns:repeat(4,minmax(0,1fr))}',
      ' .byc-t{padding-left:1px;padding-right:1px}.byc-t .nm{font-size:11px;letter-spacing:-.015em}',
      '}',
      '@media (max-width:339px){.byc-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}',
      '@media (prefers-reduced-motion:no-preference){.byc-pop{animation:bycin .14s ease-out}@keyframes bycin{from{opacity:0;transform:translateY(-6px)}to{opacity:1;transform:none}}}',
      '@media (prefers-reduced-motion:no-preference) and (max-width:640px){.byc-pop{animation:bycup .18s ease-out}@keyframes bycup{from{transform:translateY(24px);opacity:.6}to{transform:none;opacity:1}}}'
    ].join('\n');
    (D.head || D.documentElement).appendChild(st);
  }

  /* ───────────────────────── 1 · la marca ───────────────────────── */
  function irInicio() { location.href = HOME; }
  function marcar(el, icoSel) {
    if (!el || el.nodeType !== 1) return;
    var hueco = el.getAttribute('data-by-casa') === 'hueco';
    if (hueco) {   /* una página sin marca propia: se pone aquí el logotipo que lleva al Inicio */
      if (!el.querySelector('.byc-mark')) { el.innerHTML = '<a class="byc-home" href="' + HOME + '" title="Inicio de Bytgon" aria-label="Inicio de Bytgon"><img class="byc-mark" src="' + MARK + '" alt="" width="26" height="26" decoding="async"></a>'; }
    } else {
      if (!el.querySelector('img[src*="bytgon-mark"]')) {   /* el icono dibujado deja su sitio al logotipo */
        var old = icoSel ? el.querySelector(icoSel) : null;
        var img = D.createElement('img'); img.className = 'byc-mark'; img.src = MARK; img.alt = ''; img.width = 26; img.height = 26; img.decoding = 'async';
        if (old) old.replaceWith(img); else el.insertBefore(img, el.firstChild);
      }
      if (el.tagName === 'A') { if (el.getAttribute('href') !== HOME) el.setAttribute('href', HOME); }
      else if (!el.__bycGo) {
        el.__bycGo = 1; el.setAttribute('role', 'link'); el.setAttribute('tabindex', '0'); el.style.cursor = 'pointer';
        el.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('button,a,input,select')) return; irInicio(); });
        el.addEventListener('keydown', function (e) { if (e.target === el && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); irInicio(); } });
      }
      if (el.getAttribute('title') !== 'Inicio de Bytgon') { el.setAttribute('title', 'Inicio de Bytgon'); if (el.hasAttribute('data-tip')) el.setAttribute('data-tip', 'Inicio de Bytgon'); }
    }
    /* el botón «Tus accesos», pegado a la marca */
    var nx = el.nextElementSibling;
    if (!(nx && nx.classList && nx.classList.contains('byc-btn'))) {
      var b = D.createElement('button'); b.type = 'button'; b.className = 'byc-btn'; b.setAttribute('data-byc-apps', ''); b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', 'false');
      b.title = 'Tus accesos: ir a otro estudio o lab'; b.setAttribute('aria-label', 'Tus accesos');
      /* el icono va dibujado aquí (no se pide la hoja de iconos, 130 KB, hasta que se abren los accesos) */
      b.innerHTML = '<svg class="byc-i" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/></svg>'; if (!S.sesion) b.hidden = true;
      el.insertAdjacentElement('afterend', b);
    }
  }
  function revisar() {
    var n = 0;
    for (var i = 0; i < MARCAS.length; i++) { var els = D.querySelectorAll(MARCAS[i][0]); for (var j = 0; j < els.length; j++) { try { marcar(els[j], MARCAS[i][1]); n++; } catch (e) {} } }
    var hs = D.querySelectorAll('[data-by-casa="hueco"]'); for (var k = 0; k < hs.length; k++) { try { marcar(hs[k], ''); n++; } catch (e) {} }
    return n;
  }
  /* vigilancia barata: mientras no hay marca, el documento entero (pocas décimas de segundo al cargar); después, solo el padre de
     cada marca (la barra que el estudio repinta). Un repaso cada pocos segundos por si el estudio cambia la barra entera. */
  var obsDoc = null, obsBar = null, raf = 0;
  function pedir() { if (raf) return; raf = requestAnimationFrame(function () { raf = 0; vigilar(); }); }
  function vigilar() {
    var n = revisar(); if (!W.MutationObserver) return;
    var marcas = [].slice.call(D.querySelectorAll(SEL));
    if (!n || !marcas.length) { if (!obsDoc && D.body) { obsDoc = new MutationObserver(pedir); obsDoc.observe(D.body, { childList: true, subtree: true }); } return; }
    if (obsDoc) { obsDoc.disconnect(); obsDoc = null; }
    var padres = []; marcas.forEach(function (m) { var p = m.parentElement; if (p && padres.indexOf(p) < 0) padres.push(p); });
    var igual = padres.length === S.vistas.length && padres.every(function (p, i) { return p === S.vistas[i]; });
    if (igual && obsBar) return;
    if (obsBar) obsBar.disconnect(); obsBar = new MutationObserver(pedir); S.vistas = padres;
    padres.forEach(function (p) { obsBar.observe(p, { childList: true }); });
  }
  function repaso() { if (D.visibilityState === 'hidden') return; var vivas = S.vistas.length && S.vistas.every(function (p) { return D.contains(p); }); if (!vivas) { S.vistas = []; if (obsBar) { obsBar.disconnect(); obsBar = null; } } vigilar(); }

  /* ───────────────────────── sesión y datos ───────────────────────── */
  function token() {
    try { if (W.BYTGON_LOCAL_SESSION && W.BYTGON_LOCAL_SESSION.token) return Promise.resolve(String(W.BYTGON_LOCAL_SESSION.token)); } catch (e) {}
    try { var fb = W.firebase; if (fb && fb.apps && fb.apps.length && typeof fb.auth === 'function') { var u = fb.auth().currentUser; if (u) return u.getIdToken().catch(function () { return null; }); } } catch (e) {}
    return Promise.resolve(null);
  }
  function conSesion() { S.sesion = true; var bs = D.querySelectorAll('.byc-btn[hidden]'); for (var i = 0; i < bs.length; i++) bs[i].hidden = false; }
  function esperarSesion() { var n = 0; (function paso() { token().then(function (t) { if (t) { conSesion(); return; } if (++n < 40) setTimeout(paso, n < 10 ? 400 : 1500); }); })(); }
  function registro() {
    if (W.BytgonApps) return Promise.resolve(W.BytgonApps);
    return new Promise(function (res) { var s = D.createElement('script'); s.src = APPS; s.onload = function () { res(W.BytgonApps || null); }; s.onerror = function () { res(null); }; D.head.appendChild(s); });
  }
  function bootCache() { try { var j = JSON.parse(sessionStorage.getItem('byc_boot_v1') || 'null'); if (j && j.at && Date.now() - j.at < 10 * 60 * 1000) return j; } catch (e) {} return null; }
  function bootTraer() {
    return token().then(function (tk) {
      if (!tk) return null;
      return fetch('/api/panel?action=boot', { headers: { Authorization: 'Bearer ' + tk }, cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
        if (!j || !j.ok) return null;
        var b = { at: Date.now(), exist: j.exist || null, desk: j.prefs ? j.prefs.desk : undefined, recents: Array.isArray(j.recents) ? j.recents.slice(0, 8) : [] };
        try { sessionStorage.setItem('byc_boot_v1', JSON.stringify(b)); } catch (e) {}
        return b;
      });
    }).catch(function () { return null; });
  }
  function usado(id) { if (!id) return; token().then(function (tk) { if (!tk) return; try { fetch('/api/panel', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk }, body: JSON.stringify({ action: 'used', id: id }) }).catch(function () {}); } catch (e) {} }); }

  /* ───────────────────────── 2 · «Tus accesos» ───────────────────────── */
  function aqui(a) { try { var B = W.BytgonApps; var f = B && B.file ? B.file(a) : ''; if (!f) return false; var p = location.pathname.replace(/^\/+/, '') || 'index.html'; if (p !== f) return false; var h = String(a.href || '').split('#')[1]; return !h; } catch (e) { return false; } }
  function existe(a) { var B = W.BytgonApps; try { return B.exists(a, S.boot && S.boot.exist ? S.boot.exist : null); } catch (e) { return true; } }
  /* los accesos del escritorio del Inicio, con sus carpetas (cada carpeta, un rótulo y sus fichas) */
  function escritorio() {
    var B = W.BytgonApps; if (!B) return [];
    var desk = S.boot && (Array.isArray(S.boot.desk) || S.boot.desk === null) ? S.boot.desk : S.desk;
    var lista = Array.isArray(desk) ? desk : B.defaults(), out = [], visto = {};
    function uno(x, dentro) {
      var id = typeof x === 'string' ? x : (x && x.id); if (!id || visto[id]) return;
      if (/^f_/.test(id)) { if (dentro) return; var items = []; (x.items || []).forEach(function (y) { var r = uno(y, true); if (r) items.push(r); }); if (items.length) out.push({ carpeta: String(x.t || 'Carpeta'), items: items }); return; }
      var it = null;
      if (/^l_/.test(id)) { if (x && x.href) it = { id: id, t: x.t || 'Enlace', i: x.i || 'link', href: String(x.href), propio: 1 }; }
      else { var a = B.byId(id); if (a && existe(a)) it = a; }
      if (!it) return; visto[id] = 1; if (dentro) return it; out.push(it);
    }
    lista.forEach(function (x) { uno(x, false); });
    return out;
  }
  function destino(a) { var B = W.BytgonApps; if (a.propio) return a.href; return B ? B.url(a) : (a.href || '/admin.html?chat=1'); }
  function attrs(a) {
    var u = destino(a), ext = a.ext || (a.propio && /^https?:\/\//i.test(u) && u.indexOf(location.origin) !== 0);
    return ' href="' + esc(u) + '" data-id="' + esc(a.id || '') + '"' + (a.win ? ' data-win="' + esc(a.win) + '"' : '') + (ext ? ' target="_blank" rel="noopener"' : '');
  }
  function ficha(a) { var es = aqui(a); return '<a class="byc-t' + (es ? ' aqui' : '') + '"' + attrs(a) + ' title="' + esc(a.t + (a.d ? ' · ' + a.d : '')) + '"' + (es ? ' aria-current="page"' : '') + '><span class="ic">' + ico(a.i || 'link') + '</span><span class="nm"' + (a.propio ? ' translate="no"' : '') + '>' + esc(a.t) + '</span></a>'; }
  function fila(a, etiqueta) { var es = aqui(a); return '<a class="byc-r' + (es ? ' aqui' : '') + '"' + attrs(a) + (es ? ' aria-current="page"' : '') + '><span class="ic">' + ico(a.i || 'link') + '</span><span class="tx"><span class="nm"' + (a.propio ? ' translate="no"' : '') + '>' + esc(a.t) + '</span>' + (a.d ? '<span class="ds">' + esc(a.d) + '</span>' : '') + '</span>' + (es ? '<span class="tg">Estás aquí</span>' : (etiqueta ? '<span class="tg">' + esc(etiqueta) + '</span>' : '')) + '</a>'; }
  function cuando(ms) {
    if (!ms) return ''; var d = new Date(ms), n = new Date(), hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    if (d.toDateString() === n.toDateString()) return 'hoy ' + hm; var y = new Date(n); y.setDate(n.getDate() - 1); if (d.toDateString() === y.toDateString()) return 'ayer ' + hm;
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }
  function recientes() { return ((S.boot && S.boot.recents) || []).filter(function (c) { return c && c.id && !/^repo:/.test(String(c.id)); }); }
  function filaConv(c) { return '<a class="byc-r" href="/admin.html?c=' + encodeURIComponent(c.id) + '" data-conv="1"><span class="ic">' + ico('message-square') + '</span><span class="tx"><span class="nm" translate="no">' + esc(c.title || 'Conversación') + '</span></span><span class="tg">' + esc(cuando(c.updatedAt)) + '</span></a>'; }
  function grupos() { var B = W.BytgonApps, G = {}; if (B) B.groups.forEach(function (g) { G[g.id] = g.t; }); return G; }

  function pintar() {
    var body = D.getElementById('bycBody'); if (!body) return;
    var B = W.BytgonApps, q = S.q.trim(), html = '';
    if (!B) { body.innerHTML = '<div class="byc-empty">Abriendo tus accesos…</div>'; return; }
    if (q) {   /* resultado al escribir: herramientas, tus enlaces y tus conversaciones recientes */
      var G = grupos(), nq = norm(q), res = [];
      B.search(q, { exist: S.boot && S.boot.exist ? S.boot.exist : null }).slice(0, 12).forEach(function (a) { res.push(fila(a, G[a.g] || '')); });
      escritorio().forEach(function (x) { (x.carpeta ? x.items : [x]).forEach(function (a) { if (a.propio && norm(a.t).indexOf(nq) >= 0) res.push(fila(a, 'Tu enlace')); }); });
      recientes().forEach(function (c) { if (norm(c.title).indexOf(nq) >= 0) res.push(filaConv(c)); });
      html = res.length ? '<div class="byc-list" id="bycRes">' + res.join('') + '</div>' : '<div class="byc-empty">Nada coincide con «' + esc(q) + '»</div>';
      body.innerHTML = html; S.sel = res.length ? 0 : -1; marcarSel(); return;
    }
    var desk = escritorio(), tiles = '';
    desk.forEach(function (x) { if (x.carpeta) { tiles += '<div class="byc-fold" translate="no">' + ico('folder') + esc(x.carpeta) + '</div>'; x.items.forEach(function (a) { tiles += ficha(a); }); } else tiles += ficha(x); });
    html += '<div class="byc-h"><span>Tus accesos</span><a href="' + HOME + '">Ordenarlos en el Inicio</a></div><div class="byc-grid" id="bycGrid">' + tiles + '</div>';
    html += '<div class="byc-h"><span>Ir a</span></div><div class="byc-chips"><a class="byc-chip" href="' + HOME + '">' + ico('home') + 'Inicio</a><a class="byc-chip" href="/admin.html?chat=1">' + ico('bot') + 'Chat</a><a class="byc-chip" href="/admin.html?chat=1&amp;nueva=1">' + ico('plus') + 'Nueva conversación</a></div>';
    var rc = recientes().slice(0, 5);
    if (rc.length) html += '<div class="byc-h"><span>Conversaciones recientes</span></div><div class="byc-list">' + rc.map(filaConv).join('') + '</div>';
    var enDesk = {}; desk.forEach(function (x) { (x.carpeta ? x.items : [x]).forEach(function (a) { enDesk[a.id] = 1; }); });
    var todo = B.list({ exist: S.boot && S.boot.exist ? S.boot.exist : null }), rest = '';
    var ORDEN = ['labs', 'estudios', 'apps', 'servicios', 'chat', 'web', 'juego', 'docs'], GT = grupos();
    ORDEN.forEach(function (gid) { var its = todo.filter(function (a) { return a.g === gid && !enDesk[a.id] && a.id !== 'inicio' && a.id !== 'chat' && (a.href || a.tab); }); if (!its.length) return; rest += '<div class="byc-g">' + esc(GT[gid] || gid) + '</div><div class="byc-list">' + its.map(function (a) { return fila(a, ''); }).join('') + '</div>'; });
    if (rest) html += '<div class="byc-h"><span>Todo Bytgon</span></div>' + rest;
    body.innerHTML = html; S.sel = -1;
  }
  function filasRes() { var r = D.getElementById('bycRes'); return r ? [].slice.call(r.querySelectorAll('.byc-r')) : []; }
  function marcarSel() { var fs = filasRes(); fs.forEach(function (f, i) { if (f.classList.contains('sel') !== (i === S.sel)) f.classList.toggle('sel', i === S.sel); }); if (fs[S.sel] && fs[S.sel].scrollIntoView) { try { fs[S.sel].scrollIntoView({ block: 'nearest' }); } catch (e) {} } }

  function noche() {
    try { var a = D.documentElement.getAttribute('data-bytheme'); var c = getComputedStyle(D.body).backgroundColor.match(/[\d.]+/g);
      if (c && c.length >= 3 && (c.length < 4 || Number(c[3]) > 0.5)) { var l = (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255; return l < 0.42; }
      return a === 'night'; } catch (e) { return false; }
  }
  function colocar() {
    var pop = D.getElementById('bycPop'); if (!pop || !S.ancla) return;
    if (W.matchMedia && W.matchMedia('(max-width:640px)').matches) { pop.style.left = ''; pop.style.top = ''; pop.style.maxHeight = ''; return; }
    var r = S.ancla.getBoundingClientRect(), vw = D.documentElement.clientWidth, vh = W.innerHeight, w = Math.min(560, vw - 16);
    var left = Math.max(8, Math.min(r.left, vw - w - 8)), top = Math.min(Math.max(8, r.bottom + 8), Math.max(8, vh - 240));
    pop.style.left = left + 'px'; pop.style.top = top + 'px'; pop.style.maxHeight = Math.max(220, Math.min(720, vh - top - 12)) + 'px';
  }
  function abrir(btn) {
    if (S.abierto) return; estilos();
    S.ancla = btn || D.querySelector('.byc-btn:not([hidden])'); if (!S.ancla) return;
    S.abierto = true; S.q = ''; S.sel = -1;
    var back = D.createElement('div'); back.className = 'byc-back'; back.id = 'bycBack';
    var pop = D.createElement('div'); pop.className = 'byc-pop' + (noche() ? ' byc-night' : ''); pop.id = 'bycPop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-modal', 'true'); pop.setAttribute('aria-label', 'Tus accesos'); pop.tabIndex = -1;
    pop.innerHTML = '<div class="byc-find">' + ico('search') + '<input type="search" id="bycQ" placeholder="Busca un estudio, un lab o una conversación" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Buscar en tus accesos"><button type="button" class="byc-x" id="bycX" title="Cerrar" aria-label="Cerrar">' + ico('x') + '</button></div><div class="byc-body" id="bycBody"></div>';
    D.body.appendChild(back); D.body.appendChild(pop);
    S.ancla.setAttribute('aria-expanded', 'true');
    try { var c0 = JSON.parse(localStorage.getItem('bytgon_sidebar_pins_v1') || 'null'); if (c0 && (Array.isArray(c0.desk) || c0.desk === null)) S.desk = c0.desk; } catch (e) {}
    if (!S.boot) S.boot = bootCache();
    colocar(); pintar();
    registro().then(function () { if (S.abierto) pintar(); });
    bootTraer().then(function (b) { if (b) { S.boot = b; if (S.abierto && !S.q) pintar(); } });
    var inp = D.getElementById('bycQ');
    inp.addEventListener('input', function () { S.q = inp.value; pintar(); });
    back.addEventListener('pointerdown', function (e) { e.preventDefault(); cerrar(); });
    D.getElementById('bycX').addEventListener('click', function () { cerrar(true); });
    pop.addEventListener('click', alPulsar);
    pop.addEventListener('keydown', alTeclear);
    W.addEventListener('resize', colocar); D.addEventListener('keydown', escDoc, true);
    var fino = !(W.matchMedia && W.matchMedia('(pointer:coarse)').matches);
    try { (fino ? inp : pop).focus({ preventScroll: true }); } catch (e) {}
  }
  function cerrar(foco) {
    if (!S.abierto) return; S.abierto = false;
    var a = D.getElementById('bycBack'), b = D.getElementById('bycPop'); if (a) a.remove(); if (b) b.remove();
    W.removeEventListener('resize', colocar); D.removeEventListener('keydown', escDoc, true);
    if (S.ancla) { S.ancla.setAttribute('aria-expanded', 'false'); if (foco) { try { S.ancla.focus({ preventScroll: true }); } catch (e) {} } }
  }
  function escDoc(e) { if (e.key !== 'Escape' || !S.abierto) return; var pop = D.getElementById('bycPop'); if (pop && pop.contains(e.target)) return; e.preventDefault(); e.stopPropagation(); cerrar(true); }
  function alPulsar(e) {
    var a = e.target.closest && e.target.closest('a[href]'); if (!a) return;
    var id = a.getAttribute('data-id'); if (id && !/^l_/.test(id)) usado(id);
    if (a.getAttribute('aria-current') === 'page') { e.preventDefault(); cerrar(true); return; }
    var win = a.getAttribute('data-win');
    if (win && !(e.ctrlKey || e.metaKey || e.shiftKey)) { try { var pw = W.open(a.href, win, 'width=480,height=800,menubar=no,toolbar=no,location=no,status=no'); if (pw) { e.preventDefault(); try { pw.focus(); } catch (_) {} cerrar(); return; } } catch (_) {} }
    if (a.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey) { setTimeout(cerrar, 0); return; }
    /* misma pestaña: el navegador hace el resto (y avisa si el estudio tiene algo sin guardar) */
  }
  function alTeclear(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(true); return; }
    var fs = filasRes(); if (!fs.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); S.sel = (S.sel + 1) % fs.length; marcarSel(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); S.sel = (S.sel - 1 + fs.length) % fs.length; marcarSel(); }
    else if (e.key === 'Enter' && e.target && e.target.id === 'bycQ') { e.preventDefault(); var f = fs[S.sel >= 0 ? S.sel : 0]; if (f) f.click(); }
  }

  /* ───────────────────────── arranque ───────────────────────── */
  D.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-byc-apps]'); if (!b) return; e.preventDefault(); e.stopPropagation(); if (S.abierto) cerrar(true); else abrir(b); }, true);
  function arrancar() { estilos(); vigilar(); esperarSesion(); setInterval(repaso, 4000); }
  if (D.readyState === 'loading') D.addEventListener('DOMContentLoaded', arrancar); else arrancar();
  W.BytgonCasa = { build: BUILD, abrir: function () { abrir(null); }, cerrar: function () { cerrar(false); }, revisar: function () { vigilar(); return D.querySelectorAll('.byc-btn').length; }, estado: function () { return { sesion: S.sesion, abierto: S.abierto, marcas: D.querySelectorAll('.byc-mark, [data-by-casa] img[src*="bytgon-mark"]').length }; } };
})();
