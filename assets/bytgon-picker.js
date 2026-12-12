/* assets/bytgon-picker.js — 🐲 Bytgon · v200 (sobre v190.1) · SELECTOR DE PROVEEDOR Y MODELO NIVEL DIOS (sidebar del chat)
 * v200 · MÓVIL: el panel ya NO se cierra cuando el teclado virtual encoge la pantalla (antes `resize` → close: «se abre y se vuelve a cerrar»);
 *        hoja inferior con fondo que cierra al tocarlo, altura por --chat-vh (teclado iOS/Android), sin autofoco en táctil (el teclado no tapa la
 *        lista hasta que tocas el buscador), inputmode/enterkeyhint, pie bien pintado, y en escritorio el panel se recoloca al redimensionar y
 *        nunca asoma por debajo del borde inferior.
 * v260 · ⭐ BYTGON ROUTER: cuando la lista viva trae el PUESTO de cada modelo (el Router lo publica), el panel deja de ordenar por
 *        nombre: arriba «Gratis y privados» (gratuitos cuya privacidad es «private»; el de serie, el primero), después «Los mejores»
 *        y el resto por su puesto. Un modelo que puede entrenar con los datos, o cuya privacidad no está verificada, NO sale en la
 *        lista: solo al buscarlo, al final («Sin privacidad verificada») y con su aviso; al elegirlo se avisa y el disparador lo
 *        recuerda mientras esté en uso. Con un servidor anterior (lista sin puestos) o con otro proveedor, todo sigue como estaba.
 * Sustituye los <select> nativos (que no admiten logos) por dos disparadores con logo de marca + un panel flotante con buscador,
 * teclado (↑ ↓ Enter Esc), secciones (Favoritos · Recientes · Destacados · Todos), contexto, precio por 1M, capacidades, estrella
 * para fijar favoritos, modelos escritos a mano y lista VIVA del proveedor (el servidor la pide con la key del .env). Los elementos
 * nativos (#aiProvider, #aiModelList, #aiModel) siguen en el DOM ocultos y son la fuente de verdad: elegir aquí = cambiar allí +
 * evento change (todo lo demás del panel sigue funcionando igual: memoria, enrutado, Nexus «Usar en chat»).
 * window.BytgonPicker: mount(root) · refresh() · open('provider'|'model') · close() */
(function () {
  var V = '260';
  var LS_RECENT = 'bytgon_picker_recent_v1', LS_CACHE = 'bytgon_picker_models_v2';
  try { localStorage.removeItem('bytgon_picker_models_v1'); } catch (e) {}   /* v260 · la caché de antes (sin puesto ni privacidad) ya no se usa */
  var S = { mounted: false, root: null, box: null, pop: null, back: null, anchor: null, kind: null, items: [], active: -1, query: '', models: {}, loading: {}, pricing: null };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function bi(name) { return '<span class="bfi bfi-ln" aria-hidden="true" data-bi="' + name + '"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-' + name + '"/></svg></span>'; }
  function BB() { return window.BytgonBrands || null; }
  function BK() { return window.BytgonKeys || null; }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function provSel() { return document.getElementById('aiProvider'); }
  function modelInput() { return document.getElementById('aiModel'); }
  function modelList() { return document.getElementById('aiModelList'); }
  function providers() { return window.AI_PROVIDERS || {}; }
  function cleanLabel(l) { return String(l || '').replace(/^[^\p{L}\p{N}]+/u, '').replace(/\s*[—(].*$/, '').trim(); }
  function fmtK(n) { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n); }
  function fmtPrice(m) { if (m.price_in == null && m.price_out == null) return m.price_call != null ? (m.price_call + ' $/llamada') : ''; var a = m.price_in != null ? ('$' + m.price_in) : '—', b = m.price_out != null ? ('$' + m.price_out) : '—'; return a + ' / ' + b + ' por 1M'; }
  function isMobile() { return window.innerWidth < 700; }
  function isTouch() { try { return window.matchMedia('(hover:none) and (pointer:coarse)').matches; } catch (e) { return false; } }
  function recent() { try { return JSON.parse(localStorage.getItem(LS_RECENT) || '{}'); } catch (e) { return {}; } }
  function pushRecent(p, id) { try { var r = recent(); var l = (r[p] || []).filter(function (x) { return x !== id; }); l.unshift(id); r[p] = l.slice(0, 6); localStorage.setItem(LS_RECENT, JSON.stringify(r)); } catch (e) {} }
  function curProvider() { var s = provSel(); return s ? s.value : ''; }
  function curModel() { var m = modelInput(); var v = m ? m.value.trim() : ''; if (v) return v; var p = providers()[curProvider()]; return (p && p.defaultModel) || ''; }

  /* ---------- v260 · lo que publica el ⭐ Bytgon Router de cada modelo: puesto, gratuito, «de serie» y privacidad ---------- */
  function hasRank(list) { return (list || []).some(function (m) { return typeof m.rank === 'number'; }); }
  function hasPriv(list) { return (list || []).some(function (m) { return !!(m.privacy && m.privacy.status); }); }
  function privOf(m) { return m && m.privacy && m.privacy.status ? String(m.privacy.status) : ''; }
  function isChat(m) { return !m.type || m.type === 'chat'; }
  function byRank(a, b) { var x = typeof a.rank === 'number' ? a.rank : 1e9, y = typeof b.rank === 'number' ? b.rank : 1e9; return x - y || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
  /* el aviso de un modelo que NO es privado: la etiqueta que le pone el Router; si no trae, una propia según el caso. '' = privado (o no se sabe nada de nadie) */
  function warnOf(m, known) { if (!known || !m) return ''; var st = privOf(m); if (st === 'private') return ''; var l = m.privacy && m.privacy.label ? String(m.privacy.label).slice(0, 80) : ''; return l || (st === 'trains' ? 'Puede entrenar con tus datos' : 'Privacidad sin verificar'); }
  var TOP_FREE = 12, TOP_BEST = 12;
  /* el aviso al ELEGIR un modelo que no es privado: se queda 9 s (el aviso corto del panel dura menos de 2) y se quita al tocarlo */
  function warnNote(text) {
    styles(); var n = document.getElementById('bp-aviso');
    if (!n) { n = document.createElement('div'); n.id = 'bp-aviso'; n.className = 'bp-aviso'; n.setAttribute('role', 'status'); n.setAttribute('aria-live', 'polite'); n.title = 'Cerrar'; n.addEventListener('click', function () { n.classList.remove('show'); }); document.body.appendChild(n); }
    n.textContent = text; n.classList.add('show'); clearTimeout(n._h); n._h = setTimeout(function () { n.classList.remove('show'); }, 9000);
  }
  function styles() {
    if (document.getElementById('bp-v260')) return;
    var st = document.createElement('style'); st.id = 'bp-v260';
    st.textContent = [
      '.bp-sub.bp-t{display:flex;align-items:center;gap:5px;opacity:1;overflow:hidden}',
      '.bp-sub.bp-t .bp-rest{opacity:.72;min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.bp-tag{flex:none;font-style:normal;font-weight:700;font-size:10px;line-height:1.5;padding:0 6px;border-radius:99px;border:1px solid currentColor;white-space:nowrap}',
      '.bp-tag.ok{color:#15803d}.bp-tag.def{color:#1247d9}.bp-tag.warn{color:#92400e;background:rgba(217,162,27,.14)}',
      '.bp-tag.warn::before{content:"\\26A0\\FE0E\\00A0"}',
      'html[data-bytheme="night"] .bp-tag.ok{color:#4ade80}html[data-bytheme="night"] .bp-tag.def{color:#9db8ff}html[data-bytheme="night"] .bp-tag.warn{color:#fbbf24;background:rgba(251,191,36,.12)}',
      '.bp-grp.bp-grp-warn{color:#92400e;opacity:1}html[data-bytheme="night"] .bp-grp.bp-grp-warn{color:#fbbf24}',
      '.bp-foot-h{order:3;flex:1 0 100%;opacity:.75;font-size:10.5px;line-height:1.35}',
      '.bp-aviso{position:fixed;left:50%;bottom:76px;transform:translateX(-50%) translateY(8px);width:max-content;max-width:min(560px,calc(100vw - 24px));box-sizing:border-box;padding:10px 14px;border-radius:12px;background:#fff7e0;color:#5c2d06;border:1px solid #d9a21b;box-shadow:0 8px 28px rgba(10,20,50,.28);font-size:13px;line-height:1.4;z-index:12050;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;cursor:pointer}',
      '.bp-aviso.show{opacity:1;pointer-events:auto;transform:translateX(-50%)}',
      'html[data-bytheme="night"] .bp-aviso{background:#3a2a05;color:#fde9b0;border-color:#b8860b}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------- datos ---------- */
  function providerRows() {
    var P = providers(), bk = BK(), out = [];
    Object.keys(P).forEach(function (id) {
      if (id === 'lovable') return;
      var p = P[id]; var n = bk ? bk.count(id) : 0; var needs = p.needsKey !== false;
      var sso = bk ? (bk.list(id).find(function (k) { return k.sso; }) || null) : null;
      var sub = !needs ? 'sin key · local' : n ? (n + ' key' + (n > 1 ? 's' : '') + (sso && sso.account ? ' · cuenta ' + sso.account : '')) : (p.free ? 'sin key · plan gratis' : 'sin key');
      if (p.account) {   /* v207 · proveedor que se conecta con la CUENTA (plan de ChatGPT): sin key */
        var pl = bk && bk.plan ? bk.plan() : null; var on = !!(pl && pl.connected);
        out.push({ kind: 'provider', id: id, label: cleanLabel(p.label), sub: on ? 'tu cuenta conectada · sin saldo de API' : 'conecta tu cuenta de ChatGPT', ready: on, free: false, group: on ? 'ok' : 'nokey' });
        return;
      }
      out.push({ kind: 'provider', id: id, label: cleanLabel(p.label), sub: sub, ready: !needs || n > 0, free: !!p.free, group: !needs ? 'local' : (n > 0 ? 'ok' : 'nokey') });
    });
    var order = { ok: 0, nokey: 1, local: 2 };
    return out.sort(function (a, b) { return order[a.group] - order[b.group]; });
  }
  var PUBLIC_LISTS = ['bytgon_router', 'openrouter', 'nvidia'];
  async function liveModels(p, force) {
    /* v207 · proveedor de cuenta (plan de ChatGPT) sin conectar o con el servidor aún sin reiniciar: no se pide lista viva (se usa la de la casa) */
    if ((providers()[p] || {}).account) { var bkA = BK(); var plA = bkA && bkA.plan ? bkA.plan() : null; if (!plA || !plA.connected) return []; }
    if (!force && S.models[p]) return S.models[p];
    var bk0 = BK(); if (bk0 && bk0.state.loaded && bk0.count(p) === 0 && PUBLIC_LISTS.indexOf(p) < 0 && !(providers()[p] || {}).account) { S.models[p] = []; return []; }   /* sin key no hay lista viva: se usa la estática */
    if (!force) { try { var c = JSON.parse(localStorage.getItem(LS_CACHE) || '{}')[p]; if (c && Date.now() - c.at < 10 * 60 * 1000) { S.models[p] = c.list; return c.list; } } catch (e) {} }
    if (S.loading[p]) return S.loading[p];
    S.loading[p] = (async function () {
      try {
        if (typeof authedFetch !== 'function') return [];
        var r = await authedFetch('/api/admin-providers?action=models&provider=' + encodeURIComponent(p)); var d = await r.json();
        var list = (r.ok && !d.error && Array.isArray(d.models)) ? d.models : [];
        S.models[p] = list;
        /* v260 · con puestos (⭐ Router, 800+ modelos) se guardan primero los de chat y por su puesto: los 400 primeros POR NOMBRE dejaban fuera, entre otros, los gratuitos privados */
        try { var cache = JSON.parse(localStorage.getItem(LS_CACHE) || '{}'); var keep = hasRank(list) ? list.slice().sort(function (a, b) { return (isChat(a) ? 0 : 1) - (isChat(b) ? 0 : 1) || byRank(a, b); }).slice(0, 700) : list.slice(0, 400);
          cache[p] = { at: Date.now(), list: keep.map(function (m) { var o = { id: m.id, name: m.name, ctx: m.ctx, price_in: m.price_in, price_out: m.price_out, caps: (m.caps || []).slice(0, 6), type: m.type, featured: !!m.featured }; if (typeof m.rank === 'number') o.rank = m.rank; if (m.free) o.free = true; if (m.free_default) o.free_default = true; if (m.privacy && m.privacy.status) o.privacy = m.privacy.status === 'private' ? { status: 'private' } : { status: String(m.privacy.status), label: String(m.privacy.label || '').slice(0, 80) }; return o; }) }; localStorage.setItem(LS_CACHE, JSON.stringify(cache)); } catch (e) {}
        return list;
      } catch (e) { S.models[p] = []; return []; } finally { delete S.loading[p]; }
    })();
    return S.loading[p];
  }
  /* v260 · el ⭐ Router es ahora el proveedor de serie y su catálogo es público: al MONTAR, sin clave suya, la lista viva no se pide sola
     (se pide al abrir el panel de modelos). Así un Bytgon recién instalado —o sin conexión— no hace esa petición, ni deja su error en
     la consola, en cada carga del panel. Con clave, o al cambiar de proveedor a mano, todo como siempre. */
  function autoLive(p) {
    var bk = BK(); if (!bk || !bk.state) return liveModels(p);
    if (!bk.state.loaded) return Promise.resolve([]);                                  /* aún no se sabe si hay clave: se decide al llegar «bytgon:keys» */
    if (PUBLIC_LISTS.indexOf(p) >= 0 && bk.count(p) === 0 && !(providers()[p] || {}).account) return Promise.resolve([]);
    return liveModels(p);
  }
  function modelRows(p) {
    var P = providers()[p] || {}; var live = S.models[p] || []; var liveById = {}; live.forEach(function (m) { liveById[m.id] = m; });
    var favs = (typeof aiGetCustomModels === 'function') ? aiGetCustomModels(p) : []; var removed = (typeof aiGetRemovedModels === 'function') ? aiGetRemovedModels(p) : [];
    var rec = recent()[p] || []; var cur = curModel(); var seen = {}; var out = [];
    var ranked = hasRank(live), known = ranked && hasPriv(live);   /* v260 · la lista trae puestos (y privacidad): es la del ⭐ Router */
    var okm = function (m) { return !known || privOf(m) === 'private'; };
    function add(id, group, src, hide) {
      id = String(id || '').trim(); if (!id || seen[id]) return; if (removed.indexOf(id) >= 0 && id !== cur) return; seen[id] = 1; var m = liveById[id] || src || { id: id };
      var w = warnOf(liveById[id], known), fp = known && !!liveById[id] && !!m.free && !w;   /* gratuito Y privado · aviso si no es privado */
      out.push({ kind: 'model', id: id, name: m.name && m.name !== id ? m.name : '', ctx: m.ctx, price: fp ? '' : fmtPrice(m), caps: (m.caps || []).filter(function (c) { return ['vision', 'tools', 'reasoning', 'image', 'audio', 'video', 'web', 'effort'].indexOf(c) >= 0; }), group: group, fav: favs.indexOf(id) >= 0, type: m.type || '',
        free: fp, def: fp && !!m.free_default, warn: w, hide: !!hide, sub: fp ? 'gratis · privado' : w });
    }
    favs.forEach(function (id) { add(id, 'fav'); });
    rec.forEach(function (id) { add(id, 'recent'); });
    if (!ranked) {   /* cualquier otro proveedor (o un servidor que aún no pasa los puestos): como siempre */
      (P.models || []).forEach(function (id) { add(id, 'featured'); });
      live.filter(function (m) { return m.featured; }).forEach(function (m) { add(m.id, 'featured', m); });
      var chatLike = live.filter(function (m) { return !m.type || m.type === 'chat'; }); var others = live.filter(function (m) { return m.type && m.type !== 'chat'; });
      chatLike.forEach(function (m) { add(m.id, 'all', m); }); others.forEach(function (m) { add(m.id, 'other', m); });
      if (cur) add(cur, 'featured');
      return out;
    }
    /* v260 · ⭐ Router: los mejores arriba (su puesto) y los gratuitos privados a la vista; lo que no es privado, solo al buscar y con aviso */
    var chat = live.filter(isChat).sort(byRank), rest = live.filter(function (m) { return !isChat(m); }).sort(function (a, b) { return a.type < b.type ? -1 : a.type > b.type ? 1 : byRank(a, b); });
    if (cur && !seen[cur] && (!liveById[cur] || !okm(liveById[cur]))) add(cur, 'cur');   /* el modelo en uso nunca desaparece de la vista (con su aviso si no es privado) */
    if (known) chat.filter(function (m) { return !!m.free && okm(m); }).sort(function (a, b) { return (b.free_default ? 1 : 0) - (a.free_default ? 1 : 0) || byRank(a, b); }).slice(0, TOP_FREE).forEach(function (m) { add(m.id, 'freepriv', m); });
    var nb = 0; chat.forEach(function (m) { if (nb >= TOP_BEST || seen[m.id] || !okm(m) || (known && m.free)) return; add(m.id, 'best', m); if (seen[m.id]) nb++; });
    chat.forEach(function (m) { if (okm(m)) add(m.id, 'all', m); });
    rest.forEach(function (m) { if (okm(m)) add(m.id, 'other', m); });
    if (known) chat.concat(rest).forEach(function (m) { if (!okm(m)) add(m.id, 'unverified', m, true); });
    return out;
  }

  /* ---------- UI: disparadores ---------- */
  function trigHTML(kind) {
    var B = BB(); var p = curProvider(); var P = providers()[p] || {};
    if (kind === 'provider') {
      var bk = BK(); var n = bk ? bk.count(p) : 0; var needs = P.needsKey !== false;
      var sub = !needs ? 'Local · sin key' : n ? (n + ' key' + (n > 1 ? 's' : '') + ' en el servidor') : 'Sin key · pulsa para elegir otro o añade una abajo';
      if (P.account) { var pl = bk && bk.plan ? bk.plan() : null; n = pl && pl.connected ? 1 : 0; needs = true; sub = n ? 'Tu plan de ChatGPT · sin saldo de API' : 'Sin conectar · conecta tu cuenta abajo'; if (bk && bk.loadPlan) bk.loadPlan(); }   /* v207 */
      return '<span class="bp-ico">' + (B ? B.icon(B.of(p), 24) : '') + '</span><span class="bp-txt"><span class="bp-main">' + esc(cleanLabel(P.label) || p) + '</span><span class="bp-sub ' + (n || !needs ? 'ok' : 'warn') + '">' + esc(sub) + '</span></span><span class="bp-chev">' + bi('chevron-down') + '</span>';
    }
    var id = curModel(); var live = S.models[p] || []; var m = live.find(function (x) { return x.id === id; }) || null;
    var known = hasRank(live) && hasPriv(live), w = warnOf(m, known), fp = !!(m && known && m.free && !w);   /* v260 */
    var bits = []; if (m && m.ctx) bits.push(fmtK(m.ctx) + ' ctx'); var pr = m && !fp ? fmtPrice(m) : ''; if (pr) bits.push(pr);
    var shown = id.indexOf('|') >= 0 ? id.slice(id.indexOf('|') + 1) : id;
    var sub = (w || fp) ? '<span class="bp-sub bp-t">' + (fp ? '<em class="bp-tag ok">gratis · privado</em>' : '<em class="bp-tag warn">' + esc(w) + '</em>') + (bits.length ? '<span class="bp-rest">' + esc(bits.join(' · ')) + '</span>' : '') + '</span>'
      : '<span class="bp-sub">' + esc(bits.join(' · ') || (id ? 'pulsa para cambiar · lista viva del proveedor' : 'sin modelo')) + '</span>';
    return '<span class="bp-ico">' + (B ? B.icon(B.ofModel(id, p), 24) : '') + '</span><span class="bp-txt"><span class="bp-main">' + esc(shown || 'Elegir modelo') + '</span>' + sub + '</span><span class="bp-chev">' + bi('chevron-down') + '</span>';
  }
  function refresh() {
    if (!S.box || !S.box.isConnected) return;
    var tp = $('.bp-trig[data-kind="provider"]', S.box), tm = $('.bp-trig[data-kind="model"]', S.box);
    if (tp) tp.innerHTML = trigHTML('provider'); if (tm) tm.innerHTML = trigHTML('model');
    if (S.pop && S.kind) renderList();
  }
  function mount(root) {
    var sel = provSel(), ml = modelList(), mi = modelInput(); if (!sel || !ml || !mi) return false;
    if (S.mounted && S.box && S.box.isConnected) return true;
    var rowProv = sel.closest('.row'), rowModel = ml.closest('.row'); if (!rowProv || !rowModel) return false;
    styles();   /* v260 */
    var box = document.createElement('div'); box.className = 'bp';
    box.innerHTML = '<button type="button" class="bp-trig" data-kind="provider" aria-haspopup="listbox" title="Elegir proveedor"></button><button type="button" class="bp-trig" data-kind="model" aria-haspopup="listbox" title="Elegir modelo"></button>';
    rowProv.parentNode.insertBefore(box, rowProv);
    rowProv.classList.add('bp-native'); rowModel.classList.add('bp-native');
    box.querySelectorAll('.bp-trig').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); if (S.pop && S.kind === b.dataset.kind) close(); else open(b.dataset.kind, b); }); });
    sel.addEventListener('change', function () { setTimeout(refresh, 0); liveModels(sel.value).then(refresh); });
    mi.addEventListener('change', function () { setTimeout(refresh, 0); }); mi.addEventListener('input', function () { setTimeout(refresh, 0); });
    ml.addEventListener('change', function () { setTimeout(refresh, 0); });
    document.addEventListener('bytgon:keys', function () { refresh(); if (!S.models[curProvider()]) autoLive(curProvider()).then(function (l) { if (l && l.length) refresh(); }); });   /* v260 */
    S.mounted = true; S.box = box; S.root = root || document;
    refresh(); autoLive(sel.value).then(refresh);   /* v260 */
    return true;
  }

  /* ---------- UI: panel flotante ---------- */
  function open(kind, anchor) {
    close(); S.kind = kind; S.query = ''; S.active = -1; S.anchor = anchor || null;
    var mob = isMobile();
    if (mob) { var back = document.createElement('div'); back.className = 'bp-back'; back.addEventListener('click', function () { close(); }); document.body.appendChild(back); S.back = back; }
    var pop = document.createElement('div'); pop.className = 'bp-pop' + (mob ? ' bp-sheet' : ''); pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-modal', mob ? 'true' : 'false'); pop.setAttribute('aria-label', kind === 'provider' ? 'Elegir proveedor' : 'Elegir modelo');
    pop.innerHTML = '<div class="bp-head"><span class="bp-search">' + bi('search') + '<input type="text" inputmode="search" enterkeyhint="search" placeholder="' + (kind === 'provider' ? 'Buscar proveedor…' : 'Buscar modelo…') + '" autocomplete="off" spellcheck="false"></span>' + (kind === 'model' ? '<button type="button" class="bp-ib" data-act="reload" title="Recargar la lista viva del proveedor">' + bi('refresh-cw') + '</button>' : '') + '<button type="button" class="bp-ib" data-act="close" title="Cerrar (Esc)">' + bi('x') + '</button></div><div class="bp-list" role="listbox"></div><div class="bp-foot"></div>';
    document.body.appendChild(pop); S.pop = pop;
    place(anchor);
    var inp = $('input', pop); inp.addEventListener('input', function () { S.query = inp.value; S.active = -1; renderList(); });
    inp.addEventListener('keydown', onKey); pop.addEventListener('keydown', function (e) { if (e.target !== inp) onKey(e); });
    pop.querySelector('[data-act="close"]').onclick = close;
    var rl = pop.querySelector('[data-act="reload"]'); if (rl) rl.onclick = function () { rl.disabled = true; liveModels(curProvider(), true).then(function () { rl.disabled = false; renderList(); refresh(); }); };
    pop.addEventListener('click', function (e) { var row = e.target.closest('.bp-row'); var star = e.target.closest('[data-star]'); var rm = e.target.closest('[data-rm]'); if (star) { e.stopPropagation(); toggleFav(star.dataset.star); return; } if (rm) { e.stopPropagation(); removeModel(rm.dataset.rm); return; } if (row) choose(row.dataset.id); });
    renderList();
    if (!isTouch()) setTimeout(function () { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } }, 30);   /* v200: en táctil el teclado taparía la lista */
    setTimeout(function () { document.addEventListener('mousedown', onOutside, true); document.addEventListener('keydown', onEsc, true); window.addEventListener('resize', onResize); try { window.visualViewport && window.visualViewport.addEventListener('resize', onResize); } catch (e) {} }, 0);
    if (kind === 'model' && !S.models[curProvider()]) liveModels(curProvider()).then(function () { if (S.pop) { renderList(); refresh(); } });
  }
  function place(anchor) {
    var pop = S.pop; if (!pop) return;
    if (isMobile()) return;
    var r = anchor ? anchor.getBoundingClientRect() : { left: 20, right: 320, top: 80, bottom: 120 };
    var w = Math.max(360, Math.min(460, window.innerWidth - 24)); var left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    var below = window.innerHeight - r.bottom - 12, above = r.top - 12; var h = Math.min(520, Math.max(below, above, 240));
    h = Math.min(h, window.innerHeight - 16);
    pop.style.width = w + 'px'; pop.style.left = left + 'px'; pop.style.maxHeight = h + 'px'; pop.style.top = ''; pop.style.bottom = '';
    if (below >= 300 || below >= above) { pop.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8)) + 'px'; }
    else { pop.style.bottom = Math.max(8, window.innerHeight - r.top + 6) + 'px'; }
  }
  /* v200 · al cambiar el tamaño (teclado virtual, giro, ventana) el panel se RECOLOCA; nunca se cierra */
  var rsT = null;
  function onResize() { clearTimeout(rsT); rsT = setTimeout(function () { if (!S.pop) return; if (isMobile() !== S.pop.classList.contains('bp-sheet')) { var k = S.kind, a = S.anchor; close(); open(k, a); return; } place(S.anchor); }, 60); }
  function close() { if (S.back) { try { S.back.remove(); } catch (e) {} S.back = null; } if (!S.pop) return; try { S.pop.remove(); } catch (e) {} S.pop = null; S.kind = null; S.anchor = null; document.removeEventListener('mousedown', onOutside, true); document.removeEventListener('keydown', onEsc, true); window.removeEventListener('resize', onResize); try { window.visualViewport && window.visualViewport.removeEventListener('resize', onResize); } catch (e) {} }
  function onOutside(e) { if (S.pop && !S.pop.contains(e.target) && !(S.box && S.box.contains(e.target))) close(); }
  function onEsc(e) { if (e.key === 'Escape') { e.stopPropagation(); close(); } }
  function onKey(e) {
    var rows = S.pop ? S.pop.querySelectorAll('.bp-row') : []; if (!rows.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); S.active = e.key === 'ArrowDown' ? Math.min(rows.length - 1, S.active + 1) : Math.max(0, S.active - 1); rows.forEach(function (r, i) { r.classList.toggle('act', i === S.active); }); rows[S.active].scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); var q = S.query.trim(); if (S.active >= 0) choose(rows[S.active].dataset.id); else if (S.kind === 'model' && q) choose(q); else if (rows[0]) choose(rows[0].dataset.id); }
  }
  function match(it, q) { if (!q) return true; var I18 = window.BytgonI18n, h = (it.id + ' ' + (it.label || '') + ' ' + (it.name || '') + ' ' + (it.sub || '') + (I18 && I18.lang === 'en' ? ' ' + I18.t(it.label || '') + ' ' + I18.t(it.sub || '') : '')).toLowerCase();   /* v255 */ return q.toLowerCase().split(/\s+/).every(function (w) { return h.indexOf(w) >= 0; }); }
  var GROUPS = { provider: { ok: 'Con key · listos', nokey: 'Sin key · añade una abajo', local: 'Locales · offline' }, model: { fav: 'Favoritos', recent: 'Recientes', featured: 'Destacados', all: 'Todos los modelos', other: 'Otros tipos (imagen, vídeo, audio…)', cur: 'En uso', freepriv: 'Gratis y privados', best: 'Los mejores', unverified: 'Sin privacidad verificada · nunca de serie' } };   /* v260 · los cuatro últimos, con la lista del ⭐ Router */
  function renderList() {
    var pop = S.pop; if (!pop) return; var list = $('.bp-list', pop), foot = $('.bp-foot', pop); var B = BB(); var p = curProvider(); var q = S.query.trim();
    var rows0 = S.kind === 'provider' ? providerRows() : modelRows(p); var nHide = q ? 0 : rows0.filter(function (it) { return it.hide; }).length;   /* v260 */
    var items = rows0.filter(function (it) { return match(it, q) && (q || !it.hide); });
    var cur = S.kind === 'provider' ? p : curModel(); var html = ''; var lastGroup = null; var shown = 0; var MAX = q ? 400 : 260;
    items.forEach(function (it) {
      if (shown >= MAX) return;
      if (it.group !== lastGroup) { html += '<div class="bp-grp' + (it.group === 'unverified' ? ' bp-grp-warn' : '') + '">' + esc((GROUPS[S.kind] || {})[it.group] || '') + '</div>'; lastGroup = it.group; }
      var sel = it.id === cur;
      if (S.kind === 'provider') {
        html += '<div class="bp-row' + (sel ? ' sel' : '') + (it.ready ? '' : ' dim') + '" role="option" aria-selected="' + sel + '" data-id="' + esc(it.id) + '"><span class="bp-ico">' + (B ? B.icon(B.of(it.id), 22) : '') + '</span><span class="bp-txt"><span class="bp-main">' + esc(it.label) + '</span><span class="bp-sub ' + (it.ready ? 'ok' : '') + '">' + esc(it.sub) + '</span></span>' + (sel ? '<span class="bp-check">' + bi('check') + '</span>' : '') + '</div>';
      } else {
        var shownId = it.id.indexOf('|') >= 0 ? it.id.slice(it.id.indexOf('|') + 1) : it.id;
        var badges = []; if (it.ctx) badges.push('<b>' + fmtK(it.ctx) + '</b> ctx'); if (it.price) badges.push(esc(it.price)); it.caps.forEach(function (c) { badges.push('<i>' + esc(c) + '</i>'); });
        var tags = (it.free ? '<em class="bp-tag ok">gratis · privado</em>' : '') + (it.def ? '<em class="bp-tag def">de serie</em>' : '') + (it.warn ? '<em class="bp-tag warn">' + esc(it.warn) + '</em>' : '');   /* v260 */
        var subH = tags ? '<span class="bp-sub bp-t">' + tags + (badges.length ? '<span class="bp-rest">' + badges.join(' · ') + '</span>' : '') + '</span>' : (badges.length ? '<span class="bp-sub">' + badges.join(' · ') + '</span>' : '');
        html += '<div class="bp-row' + (sel ? ' sel' : '') + '" role="option" aria-selected="' + sel + '" data-id="' + esc(it.id) + '"' + (it.warn ? ' data-warn="1"' : '') + '><span class="bp-ico">' + (B ? B.icon(B.ofModel(it.id, p), 22) : '') + '</span><span class="bp-txt"><span class="bp-main">' + esc(shownId) + (it.name ? ' <span class="bp-name">' + esc(it.name) + '</span>' : '') + '</span>' + subH + '</span><button type="button" class="bp-star' + (it.fav ? ' on' : '') + '" data-star="' + esc(it.id) + '" title="' + (it.fav ? 'Quitar de favoritos' : 'Fijar como favorito (sale el primero)') + '">' + bi(it.fav ? 'star' : 'star') + '</button>' + (sel ? '<span class="bp-check">' + bi('check') + '</span>' : '<button type="button" class="bp-rm" data-rm="' + esc(it.id) + '" title="Ocultar este modelo de la lista">' + bi('x') + '</button>') + '</div>';
      }
      shown++;
    });
    if (!items.length) html = '<div class="bp-empty">' + (S.kind === 'model' ? (S.loading[p] ? 'Cargando la lista viva…' : (q ? 'Nada coincide. Pulsa Enter para usar «' + esc(q) + '» tal cual.' : 'Sin modelos: añade una key o escribe el id abajo.')) : 'Ningún proveedor coincide.') + '</div>';
    list.innerHTML = html;
    if (S.kind === 'model') {
      var live = S.models[p]; var info = S.loading[p] ? 'cargando lista viva…' : (live && live.length ? live.length + ' modelos del proveedor' : 'lista estática');
      foot.innerHTML = '<span class="bp-foot-i">' + esc(info) + (items.length > shown ? ' · ' + (items.length - shown) + ' más: afina la búsqueda' : '') + '</span>' + (nHide ? '<span class="bp-foot-h">Sin privacidad verificada: ' + nHide + ' · solo salen al buscar</span>' : '') + '<span class="bp-foot-a"><input type="text" class="bp-custom" placeholder="o escribe un id de modelo…" autocomplete="off" spellcheck="false"><button type="button" class="bp-use">Usar</button></span>';
      var ci = $('.bp-custom', foot), cu = $('.bp-use', foot); cu.onclick = function () { var v = ci.value.trim(); if (v) choose(v, true); }; ci.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); cu.click(); } });
    } else {
      foot.innerHTML = '<span class="bp-foot-i">' + items.filter(function (i) { return i.ready; }).length + ' listos · las keys se gestionan abajo y en Nexus → Proveedores</span><button type="button" class="bp-use bp-nx">Nexus</button>';
      $('.bp-nx', foot).onclick = function () { close(); try { window.Nexus && Nexus.open('proveedores'); } catch (e) {} };
    }
  }
  function choose(id, custom) {
    if (S.kind === 'provider') {
      var sel = provSel(); if (sel && sel.value !== id) { sel.value = id; sel.dispatchEvent(new Event('change')); }
      close(); setTimeout(function () { refresh(); }, 50);
      return;
    }
    var mi = modelInput(), ml = modelList(); if (!mi) return;
    mi.value = id; mi.dispatchEvent(new Event('input')); mi.dispatchEvent(new Event('change'));
    if (ml) { var has = [].some.call(ml.options, function (o) { return o.value === id; }); if (!has) { var o = document.createElement('option'); o.value = id; o.textContent = id; ml.appendChild(o); } ml.value = id; }
    if (custom && typeof aiGetCustomModels === 'function' && typeof aiSetCustomModels === 'function') { var c = aiGetCustomModels(curProvider()); if (c.indexOf(id) < 0) { c.push(id); aiSetCustomModels(curProvider(), c); } }
    pushRecent(curProvider(), id); close(); refresh();
    var lv = S.models[curProvider()] || [], ww = warnOf(lv.find(function (x) { return x.id === id; }) || null, hasRank(lv) && hasPriv(lv));   /* v260 */
    try { if (typeof toast === 'function') { if (!ww) toast('Modelo: ' + id, 'ok'); } } catch (e) {}
    if (ww) warnNote('Aviso: «' + id + '» no es un modelo privado (' + ww + '). No envíes datos personales ni confidenciales.');
  }
  function toggleFav(id) { if (typeof aiGetCustomModels !== 'function') return; var p = curProvider(); var c = aiGetCustomModels(p); var i = c.indexOf(id); if (i >= 0) c.splice(i, 1); else c.push(id); aiSetCustomModels(p, c); renderList(); }
  function removeModel(id) { if (typeof aiGetRemovedModels !== 'function') return; var p = curProvider(); var r = aiGetRemovedModels(p); if (r.indexOf(id) < 0) { r.push(id); aiSetRemovedModels(p, r); } var c = aiGetCustomModels(p); var i = c.indexOf(id); if (i >= 0) { c.splice(i, 1); aiSetCustomModels(p, c); } renderList(); }

  window.BytgonPicker = { V: V, mount: mount, refresh: refresh, open: open, close: close, liveModels: liveModels, state: S };
})();
