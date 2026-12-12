/* assets/bytgon-keys.js — 🐲 Bytgon · v190 · KEYS EN EL SERVIDOR · CONEXIÓN DE UN CLIC CON api.bytgon.com · ESFUERZO DE RAZONAMIENTO
 * window.BytgonKeys:
 *   load() · count(p) · list(p) · anyKey() · add(p,key,{label,verify}) · remove(p,id) · primary(p,id) · verify(p,id)
 *   renderSidebarKeys(host, provider, cfg) · keysPanelHTML(p) · routerCardHTML() · handleAct(act, btn, pv) · decorateProviderSelect(sel)
 *   turnOptions(provider, model) · effortControlHTML(provider, model) · migrateLocalKeys() · handleHash()
 * Las keys viven en el .env del servidor (api/admin-keys.js); el navegador solo ve prefijos («sk-ant-api…k3Qa»). */
(function () {
  var V = '207';   /* v207 · el plan de ChatGPT (cuenta conectada, sin key) también se pinta aquí */
  var LS_EFFORT = 'bytgon_ai_effort', LS_SPEED = 'bytgon_ai_speed', LS_MIGRATED = 'bytgon_keys_migrated_v190';
  var S = { loaded: false, loading: null, providers: {}, router: null, routerAt: 0, plan: null, planAt: 0, planLoading: null };
  var EFFORTS = [['auto', 'Automático (el modelo decide)'], ['low', 'Bajo · rápido y barato'], ['medium', 'Medio'], ['high', 'Alto'], ['xhigh', 'Muy alto'], ['max', 'Máximo · piensa todo lo que haga falta']];
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tst(msg, kind) { try { if (typeof toast === 'function') toast(msg, kind || 'ok'); else console.log('[keys]', msg); } catch (e) {} }
  function bi(name) { return '<span class="bfi bfi-ln" aria-hidden="true" data-bi="' + name + '"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-' + name + '"/></svg></span>'; }
  function fmtWhen(iso) { try { var d = new Date(iso); if (isNaN(d)) return ''; return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } }
  function brand(id, size, opts) { return window.BytgonBrands ? BytgonBrands.icon(BytgonBrands.of(id), size || 18, opts) : ''; }
  function ready() { return typeof authedFetch === 'function' && typeof currentUser !== 'undefined' && currentUser; }
  async function api(path, body) {
    if (!ready()) throw new Error('Sesión no lista');
    var r = await authedFetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
    var j = await r.json().catch(function () { return {}; });
    if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  function norm(p) { return String(p || '').toLowerCase().replace(/-/g, '_'); }

  /* ---------- carga / consulta ---------- */
  function load(force) {
    if (S.loading && !force) return S.loading;
    S.loading = (async function () {
      if (!ready()) { await new Promise(function (r) { setTimeout(r, 1200); }); if (!ready()) return S.providers; }
      try { var j = await api('/api/admin-keys?action=list'); S.providers = j.providers || {}; S.loaded = true; emit(); try { loadPlan(); } catch (e2) {} }
      catch (e) { console.warn('[keys] list', e.message); }
      return S.providers;
    })();
    return S.loading;
  }
  function list(p) { var e = S.providers[norm(p)]; return (e && e.keys) || []; }
  function count(p) { return list(p).length; }
  function anyKey() { return !!(S.plan && S.plan.connected) || Object.keys(S.providers).some(function (p) { return !S.providers[p].aux && S.providers[p].count > 0; }); }   /* v207 · el plan conectado también cuenta */
  function emit() { try { document.dispatchEvent(new CustomEvent('bytgon:keys', { detail: { providers: S.providers } })); } catch (e) {} }
  async function add(p, key, o) { var j = await api('/api/admin-keys?action=add', { provider: norm(p), key: key, label: o && o.label || '', verify: !!(o && o.verify), primary: !!(o && o.primary) }); await load(true); return j; }
  async function remove(p, id) { var j = await api('/api/admin-keys?action=remove', { provider: norm(p), id: id }); await load(true); return j; }
  async function primary(p, id) { var j = await api('/api/admin-keys?action=primary', { provider: norm(p), id: id }); await load(true); return j; }
  async function verify(p, id) { var j = await api('/api/admin-keys?action=verify', { provider: norm(p), id: id || undefined }); await load(true); return j; }

  /* ---------- migración desde el localStorage (una vez por navegador) ---------- */
  async function migrateLocalKeys() {
    try {
      if (localStorage.getItem(LS_MIGRATED) === '1') return null;
      var m = {}; try { m = JSON.parse(localStorage.getItem('bytgon_ai_keys_map') || '{}'); } catch (e) { m = {}; }
      var out = {}, n = 0;
      Object.keys(m).forEach(function (prov) { var cfg = m[prov] || {}; var keys = (cfg.apiKeys && cfg.apiKeys.length) ? cfg.apiKeys : String(cfg.apiKey || '').split(/[\n,;]+/); keys = keys.map(function (k) { return String(k || '').trim(); }).filter(Boolean); if (keys.length && /^[a-z][a-z0-9_]{1,40}$/.test(prov.replace(/-/g, '_'))) { out[prov] = keys; n += keys.length; } });
      /* la key antigua de un solo proveedor (formato legacy) */
      try { var lp = localStorage.getItem('bytgon_ai_provider'), lk = localStorage.getItem('bytgon_ai_apikey'); if (lp && lk && !out[lp]) { out[lp] = String(lk).split(/[\n,;]+/).map(function (k) { return k.trim(); }).filter(Boolean); n += out[lp].length; } } catch (e) {}
      if (!n) { localStorage.setItem(LS_MIGRATED, '1'); return null; }
      var j = await api('/api/admin-keys?action=import', { keys: out });
      /* ya están en el servidor: el navegador deja de guardar/enviar keys de proveedores (las extras —Drive, Manus…— siguen igual) */
      Object.keys(out).forEach(function (prov) { if (m[prov]) { delete m[prov].apiKeys; delete m[prov].apiKey; } });
      try { localStorage.setItem('bytgon_ai_keys_map', JSON.stringify(m)); localStorage.removeItem('bytgon_ai_apikey'); } catch (e) {}
      localStorage.setItem(LS_MIGRATED, '1');
      S.providers = j.providers || S.providers; S.loaded = true; emit();
      tst('Keys guardadas en el servidor (.env): ' + j.added + ' nuevas' + (j.skipped ? ', ' + j.skipped + ' ya estaban' : '') + '. Ya se ven desde cualquier navegador.', 'ok');
      return j;
    } catch (e) { console.warn('[keys] migración', e.message); return null; }
  }

  /* ---------- conexión con api.bytgon.com ---------- */
  async function routerStatus(fresh) {
    if (!fresh && S.router && Date.now() - S.routerAt < 30000) return S.router;
    try { S.router = await api('/api/router-connect?action=status' + (fresh ? '&fresh=1' : '')); S.routerAt = Date.now(); } catch (e) { S.router = { ok: false, error: e.message }; }
    return S.router;
  }
  async function routerConnect() {
    try { var j = await api('/api/router-connect?action=start', { origin: location.origin }); if (j.url) { tst('Abriendo api.bytgon.com para conectar tu cuenta…', 'ok'); location.href = j.url; } }
    catch (e) { tst('No se pudo iniciar la conexión: ' + e.message, 'err'); }
  }
  async function routerDisconnect() {
    var st = S.router || {}; var who = st.account && st.account.email ? ' (' + st.account.email + ')' : '';
    if (!confirm('¿Desconectar la cuenta de api.bytgon.com' + who + '? La key de esta app se revocará en el router. Las keys pegadas a mano se mantienen.')) return;
    try { await api('/api/router-connect?action=disconnect', {}); S.router = null; await load(true); tst('Cuenta de api.bytgon.com desconectada', 'ok'); } catch (e) { tst('No se pudo desconectar: ' + e.message, 'err'); }
  }
  function fmtMoney(v, cur) { if (v == null || isNaN(Number(v))) return '—'; var n = Number(v); return (n < 1 ? n.toFixed(3) : n.toFixed(2)).replace('.', ',') + ' ' + (cur === 'EUR' ? '€' : cur === 'USD' ? '$' : (cur || '')); }
  function routerCardHTML(compact) {
    var st = S.router; var ic = brand('bytgon_router', compact ? 22 : 28);
    if (!st) { routerStatus().then(function () { emit(); }); return '<div class="bk-router"><div class="bk-row">' + ic + '<b>api.bytgon.com</b><span class="bk-dim">comprobando la conexión…</span></div></div>'; }
    if (st.connected) {
      var a = st.account || {}, lv = st.live || null;
      return '<div class="bk-router on"><div class="bk-row">' + ic + '<div class="bk-grow"><b>Conectado a api.bytgon.com</b><div class="bk-dim">' + esc(lv && lv.email || a.email || '') + (a.name ? ' · ' + esc(a.name) : '') + ' · key <code>' + esc(a.key_prefix || '') + '</code>' + (lv ? ' · saldo <b>' + esc(lv.balance_fmt || fmtMoney(lv.remaining != null ? lv.remaining : lv.balance, lv.currency)) + '</b>' : (st.live_error ? ' · <span class="bk-warn">sin saldo vivo: ' + esc(st.live_error) + '</span>' : '')) + '</div></div></div>'
        + '<div class="bk-row bk-actions"><button class="nx-btn" type="button" data-act="router-refresh" title="Volver a leer el saldo">' + bi('refresh-cw') + ' Saldo</button><a class="nx-btn" href="' + esc(st.panel || 'https://api.bytgon.com/panel') + '" target="_blank" rel="noopener">' + bi('external-link') + ' Panel</a><button class="nx-btn" type="button" data-act="router-connect" title="Entrar con otra cuenta de api.bytgon.com">' + bi('user-round') + ' Otra cuenta</button><button class="nx-btn" type="button" data-act="router-disconnect">' + bi('log-out') + ' Desconectar</button></div>'
        + (st.manual_keys ? '<div class="bk-dim">Además hay ' + st.manual_keys + ' key' + (st.manual_keys > 1 ? 's' : '') + ' pegada' + (st.manual_keys > 1 ? 's' : '') + ' a mano (abajo).</div>' : '') + '</div>';
    }
    return '<div class="bk-router"><div class="bk-row">' + ic + '<div class="bk-grow"><b>api.bytgon.com · Bytgon API Router</b><div class="bk-dim">Una cuenta, un saldo, todos los modelos. Conecta tu cuenta con un clic: sin copiar keys.</div></div></div>'
      + '<div class="bk-row bk-actions"><button class="nx-btn pri" type="button" data-act="router-connect">' + bi('plug-zap') + ' Conectar con un clic</button><a class="nx-btn" href="' + esc(st.panel || 'https://api.bytgon.com/panel') + '" target="_blank" rel="noopener">' + bi('external-link') + ' Crear cuenta</a></div>'
      + (st.manual_keys ? '<div class="bk-dim">Hay ' + st.manual_keys + ' key' + (st.manual_keys > 1 ? 's' : '') + ' pegada' + (st.manual_keys > 1 ? 's' : '') + ' a mano: ya funciona; conectar la cuenta añade el saldo y el cambio de usuario en un clic.</div>' : '') + '</div>';
  }

  /* ---------- panel de keys de un proveedor (servidor) ---------- */
  function keyRowHTML(p, k) {
    var st = k.last_ok === true ? '<span class="bk-st ok" title="Verificada ' + esc(k.last_verified_at || '') + '">OK</span>' : k.last_ok === false ? '<span class="bk-st bad" title="' + esc(k.last_error || '') + '">falla</span>' : '<span class="bk-st" title="Sin verificar">—</span>';
    var when = k.added_at ? new Date(k.added_at).toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) : '';
    return '<div class="bk-key" data-id="' + esc(k.id) + '"><code class="bk-prefix" title="Solo se muestra el principio y el final">' + esc(k.prefix) + '</code>' + (k.primary ? '<span class="bk-tag">principal</span>' : '') + (k.sso ? '<span class="bk-tag sso">cuenta ' + esc(k.account || '') + '</span>' : '') + (k.label && !k.sso ? '<span class="bk-dim">' + esc(k.label) + '</span>' : '') + (k.looks_ok === false ? '<span class="bk-warn" title="El formato no parece el de este proveedor">¿formato?</span>' : '') + st + (when ? '<span class="bk-dim">' + when + '</span>' : '') + (k.via ? '<span class="bk-dim" title="Leída de ' + esc(k.via) + '">' + esc(k.via) + '</span>' : '')
      + '<span class="bk-sp"></span><button class="nx-btn sm" type="button" data-act="k-verify" data-pv="' + esc(p) + '" data-id="' + esc(k.id) + '" title="Probar esta key contra el proveedor">' + bi('badge-check') + '</button>' + (k.primary ? '' : '<button class="nx-btn sm" type="button" data-act="k-primary" data-pv="' + esc(p) + '" data-id="' + esc(k.id) + '" title="Hacer principal (primera en rotación)">' + bi('arrow-up') + '</button>') + '<button class="nx-btn sm bad" type="button" data-act="k-rm" data-pv="' + esc(p) + '" data-id="' + esc(k.id) + '" title="Borrar esta key del .env">' + bi('trash-2') + '</button></div>';
  }
  function keysPanelHTML(p, o) {
    p = norm(p); o = o || {}; var e = S.providers[p] || { keys: [], env: (p.toUpperCase() + '_API_KEY') };
    var rows = (e.keys || []).map(function (k) { return keyRowHTML(p, k); }).join('');
    var extras = '';
    var last = (e.keys || []).map(function (k) { return k.added_at || ''; }).filter(Boolean).sort().pop() || '';
    var status = (e.keys || []).length ? '<div class="bk-status">' + bi('shield-check') + ' <b>' + e.keys.length + ' key' + (e.keys.length > 1 ? 's' : '') + '</b> guardada' + (e.keys.length > 1 ? 's' : '') + ' en el .env (<code>' + esc(e.env || '') + '</code>)' + (last ? ' · última: ' + esc(fmtWhen(last)) : '') + '</div>' : '';
    if (p === 'anthropic') {
      var ws = e.extras && e.extras.workspace;
      extras = '<div class="bk-add"><input class="nx-input" type="text" data-k-extra="workspace" placeholder="Workspace ID (wrkspc_…) · solo keys de organización' + (ws && ws.present ? ' · guardado: ' + esc(ws.prefix) : '') + '" autocomplete="off" spellcheck="false"><button class="nx-btn" type="button" data-act="k-extra" data-pv="anthropic" data-name="workspace">' + bi('save') + ' Guardar</button></div><div class="bk-dim">Si al verificar dice «not scoped to a workspace», tu key es de ORGANIZACIÓN: pega aquí el ID del workspace (<a href="https://console.anthropic.com/settings/workspaces" target="_blank" rel="noopener">Consola → Settings → Workspaces</a>) o crea la key dentro de un workspace. Se envía como cabecera anthropic-workspace-id.</div>';
    }
    if (p === 'cloudflare') { var acc = e.extras && e.extras.account; extras = '<div class="bk-add"><input class="nx-input" type="text" data-k-extra="account" placeholder="Cloudflare account ID' + (acc && acc.present ? ' (guardado: ' + esc(acc.prefix) + ')' : '') + '" autocomplete="off"><button class="nx-btn" type="button" data-act="k-extra" data-pv="cloudflare" data-name="account">' + bi('save') + ' Guardar ID</button></div>'; }
    return '<div class="bk-panel" data-pv="' + esc(p) + '">' + status + (rows || '<div class="bk-dim">Sin keys guardadas para este proveedor.</div>') + '<div class="bk-add"><input class="nx-input" type="password" data-k-new="' + esc(p) + '" placeholder="Nueva API key…" title="Pegar una API key nueva de ' + esc((window.BytgonBrands && BytgonBrands.label(p)) || p) + '" autocomplete="off" spellcheck="false"><button class="nx-btn ok" type="button" data-act="k-add" data-pv="' + esc(p) + '">' + bi('plus') + ' Añadir y verificar</button></div>' + extras
      + '<div class="bk-dim">Se guardan en el <code>.env</code> del servidor (<code>' + esc(e.env || '') + '</code>), cifrado en disco con permisos 0600: se ven desde cualquier navegador y el chat, los subagentes, el cron y los estudios las usan sin reiniciar. Varias keys = rotación automática si una falla' + (o.keyUrl ? ' · <a href="' + esc(o.keyUrl) + '" target="_blank" rel="noopener">obtener key</a>' : '') + '.</div></div>';
  }

  /* ---------- esfuerzo de razonamiento / velocidad ---------- */
  function effortFor(provider, model) {
    var p = norm(provider), m = String(model || '').toLowerCase();
    if (p === 'anthropic' || p === 'claude' || /claude/.test(m) || (p === 'custom' && /anthropic\.com/.test(m))) return { kind: 'anthropic', levels: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'], fast: /claude-opus-5(?![.\d])/.test(m), note: 'Claude: output_config.effort (máximo = razona todo lo que haga falta) · razonamiento adaptativo con resumen en vivo' };
    if (p === 'gemini' || p === 'google') return { kind: 'gemini', levels: ['auto', 'low', 'medium', 'high', 'max'], note: 'Gemini: nivel de razonamiento (3/4) o presupuesto de pensamiento (2.5)' };
    if (p === 'cloudflare' || p === 'ollama' || p === 'bytgon_local' || p === 'webllm' || p === 'bytgon_genesis') return null;
    if (p === 'chatgpt_plan') return { kind: 'openai', levels: ['auto', 'low', 'medium', 'high', 'xhigh', 'max'], note: 'Plan de ChatGPT: esfuerzo de razonamiento; se ajusta solo a lo que admita cada modelo' };   /* v207 */
    return { kind: 'openai', levels: ['auto', 'low', 'medium', 'high', 'xhigh'], note: 'reasoning_effort (GPT-5.x, Grok, DeepSeek…); si el modelo no lo admite, se envía sin él' };
  }
  function turnOptions(provider, model) {
    var f = effortFor(provider, model); if (!f) return undefined;
    var eff = localStorage.getItem(LS_EFFORT) || 'auto'; var out = {};
    if (eff !== 'auto') out.effort = f.levels.indexOf(eff) >= 0 ? eff : (eff === 'max' ? 'xhigh' : 'high');
    if (f.fast && localStorage.getItem(LS_SPEED) === 'fast') out.speed = 'fast';
    return Object.keys(out).length ? out : undefined;
  }
  function effortControlHTML(provider, model) {
    var f = effortFor(provider, model); if (!f) return '';
    var cur = localStorage.getItem(LS_EFFORT) || 'auto';
    var opts = EFFORTS.filter(function (e) { return f.levels.indexOf(e[0]) >= 0; }).map(function (e) { return '<option value="' + e[0] + '"' + (e[0] === cur ? ' selected' : '') + '>' + esc(e[1]) + '</option>'; }).join('');
    return '<div class="bk-effort"><label>' + bi('lightbulb') + ' Esfuerzo de razonamiento</label><select id="bkEffort">' + opts + '</select>' + (f.fast ? '<label class="bk-chk"><input type="checkbox" id="bkFast"' + (localStorage.getItem(LS_SPEED) === 'fast' ? ' checked' : '') + '> Modo rápido (Opus 5 · precio ×2)</label>' : '') + '<div class="bk-dim">' + esc(f.note) + '</div></div>';
  }

  /* ---------- sidebar del chat ---------- */
  /* v207 · el plan de ChatGPT conectado (sin key): estado de la cuenta para la barra lateral y el selector. Solo datos públicos. */
  function loadPlan(force) {
    if (S.planLoading) return S.planLoading;
    if (!force && S.plan && Date.now() - S.planAt < 30000) return Promise.resolve(false);
    S.planLoading = (async function () {
      var before = JSON.stringify(S.plan);
      try { if (!ready()) { await new Promise(function (r) { setTimeout(r, 1200); }); } var r = await authedFetch('/api/nexus?action=chatgpt'); var j = await r.json().catch(function () { return {}; }); S.plan = (r.ok && j && j.chatgpt) ? j.chatgpt : { connected: false, accounts: [], unavailable: true, reason: (j && j.error) || 'El servidor aún no lleva el panel nuevo de Proveedores (falta reiniciar Bytgon).' }; }
      catch (e) { S.plan = { connected: false, accounts: [], unavailable: true, reason: 'Sin conexión con el servidor.' }; }
      S.planAt = Date.now(); S.planLoading = null;
      var changed = JSON.stringify(S.plan) !== before; if (changed) emit();
      return changed;
    })();
    return S.planLoading;
  }
  function plan() { return S.plan; }
  function planCardHTML() {
    var c = S.plan; if (!c) return '<div class="cs-help">Comprobando tu cuenta de ChatGPT…</div>';
    var a = (c.accounts || []).filter(function (x) { return x.active; })[0] || (c.accounts || [])[0] || null;
    if (c.connected && a) return '<div class="bk-status bk-plan">' + brand('openai', 18) + '<span class="bk-grow"><b>Usando tu plan de ChatGPT</b><br><span class="bk-dim">' + esc(a.email || 'cuenta conectada') + ' · sin saldo de API</span></span></div>'
      + (a.limited_at ? '<div class="bk-warn">' + bi('gauge') + ' Tu plan llegó a su límite hace poco: revisa tu uso.</div>' : '')
      + '<div class="bk-row bk-plan-acts"><a class="nx-btn" href="' + esc(c.usage_url || 'https://chatgpt.com/settings/usage') + '" target="_blank" rel="noopener noreferrer">' + bi('external-link') + ' Gestionar uso</a><button class="nx-btn" type="button" data-act="k-plan-open">' + bi('user-round') + ' Cuenta</button></div>';
    return '<div class="bk-status bk-plan warn">' + brand('openai', 18) + '<span class="bk-grow">' + esc(c.unavailable ? c.reason : (a ? (c.reason || 'Hay que volver a conectar la cuenta.') : 'Conecta tu plan de ChatGPT para usarlo sin saldo de API.')) + '</span></div>'
      + (c.unavailable ? '' : '<div class="bk-row bk-plan-acts"><button class="nx-btn pri" type="button" data-act="k-plan-connect">' + bi('link') + ' ' + (a ? 'Volver a conectar' : 'Conectar mi plan de ChatGPT') + '</button></div>');
  }
  function renderSidebarKeys(host, provider, cfg) {
    if (!host) return;
    var p = norm(provider);
    if (p === 'chatgpt_plan') {   /* v207 · proveedor de cuenta */
      host.innerHTML = planCardHTML() + effortControlHTML(p, currentModel()); wire(host);
      loadPlan().then(function (ch) { if (ch && host.isConnected && norm((document.getElementById('aiProvider') || {}).value) === 'chatgpt_plan') renderSidebarKeys(host, provider, cfg); });
      return;
    }
    if (cfg && cfg.needsKey === false) { host.innerHTML = '<div class="cs-help">Este proveedor no necesita API key.</div>' + effortControlHTML(p, currentModel()); wire(host); return; }
    var html = '';
    if (p === 'bytgon_router') html += routerCardHTML(true);
    html += keysPanelHTML(p, { keyUrl: cfg && cfg.keyUrl });
    html += effortControlHTML(p, currentModel());
    host.innerHTML = html; wire(host);
    if (!S.loaded) load().then(function () { if (host.isConnected) renderSidebarKeys(host, provider, cfg); });
  }
  function currentModel() { try { var m = document.getElementById('aiModel'); return m ? m.value : ''; } catch (e) { return ''; } }
  function decorateProviderSelect(sel) {
    if (!sel || !window.BytgonBrands) return;
    var wrap = sel.parentNode; if (!wrap) return;
    var badge = wrap.querySelector('.bk-brand'); if (!badge) { badge = document.createElement('span'); badge.className = 'bk-brand'; wrap.insertBefore(badge, sel); wrap.classList.add('bk-prov'); }
    badge.innerHTML = BytgonBrands.icon(BytgonBrands.of(sel.value), 22);
  }
  function wire(host) {
    host.querySelectorAll('[data-act]').forEach(function (b) { if (b.__bk) return; b.__bk = true; b.addEventListener('click', function (ev) { ev.preventDefault(); handleAct(b.dataset.act, b, b.dataset.pv, host).then(function (handled) { if (handled && host.isConnected) rerender(host); }); }); });
    var eff = host.querySelector('#bkEffort'); if (eff && !eff.__bk) { eff.__bk = true; eff.addEventListener('change', function () { localStorage.setItem(LS_EFFORT, eff.value); tst('Esfuerzo de razonamiento: ' + eff.options[eff.selectedIndex].text, 'ok'); }); }
    var fast = host.querySelector('#bkFast'); if (fast && !fast.__bk) { fast.__bk = true; fast.addEventListener('change', function () { localStorage.setItem(LS_SPEED, fast.checked ? 'fast' : ''); }); }
    host.querySelectorAll('[data-k-new]').forEach(function (inp) { if (inp.__bk) return; inp.__bk = true; inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); var b = inp.parentNode.querySelector('[data-act="k-add"]'); if (b) b.click(); } }); });
  }
  function rerender(host) {
    var sel = document.getElementById('aiProvider');
    if (host.id === 'aiKeyRows' && sel) { var cfg = (window.AI_PROVIDERS || {})[sel.value] || {}; renderSidebarKeys(host, sel.value, cfg); try { if (typeof aiNoProviderNotice === 'function') aiNoProviderNotice(); } catch (e) {} }
    else if (window.Nexus && Nexus.render) { try { Nexus.render(); } catch (e) {} }
  }
  /** acciones de los botones (sidebar y Nexus). Devuelve true si la acción era nuestra. */
  async function handleAct(act, btn, pv, scope) {
    if (!act) return false;
    try {
      if (act === 'k-plan-open' || act === 'k-plan-connect') { if (window.Nexus && Nexus.open) Nexus.open('cuentas', act === 'k-plan-connect' ? 'conectar' : ''); return false; }   /* v207 */
      if (act === 'k-add') {
        var inp = (scope || document).querySelector('[data-k-new="' + pv + '"]') || btn.parentNode.querySelector('[data-k-new]'); var key = inp ? inp.value.trim() : '';
        if (!key) { tst('Pega primero la key', 'warn'); return true; }
        btn.disabled = true; var j = await add(pv, key, { verify: true }); btn.disabled = false; if (inp) inp.value = '';
        if (j.verify && j.verify.hint === 'workspace') { tst('Key guardada en el .env. Es una key de ORGANIZACIÓN de Anthropic: pega el Workspace ID en el campo de abajo y vuelve a verificar.', 'warn'); setTimeout(function () { var w = document.querySelector('[data-k-extra="workspace"]'); if (w) { w.focus(); w.classList.add('bk-focus'); } }, 400); }
        else if (j.verify) tst(j.verify.ok ? 'Key ' + (j.key && j.key.prefix) + ' guardada y verificada · ' + j.verify.ms + ' ms' + (j.verify.models ? ' · ' + j.verify.models + ' modelos' : '') : 'Key guardada pero el proveedor la rechaza: ' + (j.verify.error || 'sin detalle'), j.verify.ok ? 'ok' : 'warn'); else tst('Key guardada en el .env', 'ok');
        return true;
      }
      if (act === 'k-rm') { var k = list(pv).find(function (x) { return x.id === btn.dataset.id; }); if (!confirm('¿Borrar la key ' + (k ? k.prefix : '') + ' de ' + pv + ' del .env del servidor?')) return true; await remove(pv, btn.dataset.id); tst('Key borrada', 'ok'); return true; }
      if (act === 'k-primary') { await primary(pv, btn.dataset.id); tst('Ahora es la key principal', 'ok'); return true; }
      if (act === 'k-verify') { btn.disabled = true; var v = await verify(pv, btn.dataset.id); btn.disabled = false; if (v.hint === 'workspace') { tst('Esta key de Anthropic es de ORGANIZACIÓN: pega el Workspace ID (wrkspc_…) en el campo del panel y vuelve a verificar.', 'warn'); setTimeout(function () { var w = document.querySelector('[data-k-extra="workspace"]'); if (w) { w.focus(); w.classList.add('bk-focus'); } }, 300); } else tst(v.ok ? pv + ' · ' + v.prefix + ' OK · ' + v.ms + ' ms' + (v.models ? ' · ' + v.models + ' modelos' : '') : pv + ' · ' + (v.prefix || '') + ' falla: ' + (v.error || 'sin detalle'), v.ok ? 'ok' : 'err'); return true; }
      if (act === 'k-extra') { var ei = (scope || document).querySelector('[data-k-extra="' + btn.dataset.name + '"]'); await api('/api/admin-keys?action=extra', { provider: pv, name: btn.dataset.name, value: ei ? ei.value.trim() : '' }); await load(true); tst('Guardado', 'ok'); return true; }
      if (act === 'router-connect') { await routerConnect(); return false; }
      if (act === 'router-disconnect') { await routerDisconnect(); return true; }
      if (act === 'router-refresh') { btn.disabled = true; await routerStatus(true); btn.disabled = false; return true; }
    } catch (e) { tst('Error: ' + e.message, 'err'); if (btn) btn.disabled = false; return true; }
    return false;
  }

  /* ---------- informe del almacén (.env): qué hay guardado, cuándo y si verifica ---------- */
  async function showReport() {
    await load(true);
    var old = document.getElementById('bkReport'); if (old) old.remove();
    var m = document.createElement('div'); m.className = 'modal'; m.id = 'bkReport';
    function body() {
      var provs = Object.keys(S.providers).filter(function (p) { return S.providers[p].count > 0; }).sort(function (a, b) { return (S.providers[b].count - S.providers[a].count) || a.localeCompare(b); });
      var allKeys = []; provs.forEach(function (p) { S.providers[p].keys.forEach(function (k) { allKeys.push({ p: p, k: k }); }); });
      var last = allKeys.map(function (x) { return x.k.added_at || ''; }).filter(Boolean).sort().pop();
      var lastP = last ? allKeys.find(function (x) { return x.k.added_at === last; }) : null;
      var rows = provs.map(function (p) { var e = S.providers[p]; var lp = e.keys.map(function (k) { return k.added_at || ''; }).filter(Boolean).sort().pop(); var okN = e.keys.filter(function (k) { return k.last_ok === true; }).length, badN = e.keys.filter(function (k) { return k.last_ok === false; }).length;
        return '<tr><td>' + brand(p, 18) + ' <b>' + esc(e.label) + '</b><div class="bk-dim"><code>' + esc(e.env) + '</code></div></td><td><b>' + e.count + '</b><div class="bk-dim">' + e.keys.map(function (k) { return '<code class="bk-prefix sm">' + esc(k.prefix) + '</code>'; }).join(' ') + '</div></td><td>' + (lp ? esc(fmtWhen(lp)) : '—') + '</td><td>' + (okN ? '<span class="bk-st ok">' + okN + ' OK</span> ' : '') + (badN ? '<span class="bk-st bad">' + badN + ' falla' + (badN > 1 ? 'n' : '') + '</span>' : '') + (!okN && !badN ? '<span class="bk-st">sin verificar</span>' : '') + '</td></tr>'; }).join('');
      return '<div class="bk-rep-top">' + bi('shield-check') + ' <b>' + allKeys.length + ' key' + (allKeys.length === 1 ? '' : 's') + '</b> en el .env del servidor · ' + provs.length + ' proveedor' + (provs.length === 1 ? '' : 'es') + (lastP ? ' · última guardada: <b>' + esc(fmtWhen(last)) + '</b> (' + esc(S.providers[lastP.p].label) + ')' : '') + '</div>'
        + (rows ? '<table class="nx-table bk-rep"><thead><tr><th>Proveedor</th><th>Keys</th><th>Última guardada</th><th>Verificación</th></tr></thead><tbody>' + rows + '</tbody></table>' : '<div class="bk-dim">Todavía no hay ninguna key guardada. Elige un proveedor en el chat y pulsa «Añadir y verificar», o conecta api.bytgon.com con un clic.</div>')
        + '<div class="bk-dim" style="margin-top:10px">Las keys se guardan en el momento en que pulsas <b>Añadir y verificar</b> (no hace falta ningún otro botón). Este informe solo lee el .env del servidor; «Verificar todas» prueba la key principal de cada proveedor contra su API.</div>';
    }
    m.innerHTML = '<div class="modal-card" style="max-width:760px"><div class="modal-head"><h3>' + bi('key-round') + ' Keys guardadas en el .env</h3><button class="btn btn-ghost" type="button" data-act="rep-close" title="Cerrar">' + bi('x') + '</button></div><div class="modal-body" id="bkReportBody">' + body() + '</div><div class="modal-foot"><button class="btn btn-ghost" type="button" data-act="rep-import">' + bi('download') + ' Importar las del navegador</button><button class="btn btn-ghost" type="button" data-act="rep-verify">' + bi('badge-check') + ' Verificar todas</button><button class="btn" type="button" data-act="rep-close">Cerrar</button></div></div>';
    document.body.appendChild(m);
    var closeRep = function () { try { m.remove(); } catch (e) {} };
    m.addEventListener('click', async function (e) { if (e.target === m) return closeRep(); var b = e.target.closest('[data-act]'); if (!b) return;
      if (b.dataset.act === 'rep-close') return closeRep();
      if (b.dataset.act === 'rep-import') { try { localStorage.removeItem(LS_MIGRATED); } catch (x) {} b.disabled = true; var r = await migrateLocalKeys(); b.disabled = false; if (!r) tst('No había keys nuevas en este navegador', 'ok'); await load(true); document.getElementById('bkReportBody').innerHTML = body(); return; }
      if (b.dataset.act === 'rep-verify') { b.disabled = true; var provs = Object.keys(S.providers).filter(function (p) { return S.providers[p].count > 0 && !S.providers[p].aux; }); var okN = 0, badN = 0; for (var i = 0; i < provs.length; i++) { try { var v = await verify(provs[i]); if (v.ok) okN++; else badN++; } catch (x) { badN++; } } b.disabled = false; tst('Verificación: ' + okN + ' OK · ' + badN + ' con fallo', badN ? 'warn' : 'ok'); document.getElementById('bkReportBody').innerHTML = body(); return; } });
    document.addEventListener('keydown', function esc1(e) { if (e.key === 'Escape') { closeRep(); document.removeEventListener('keydown', esc1); } });
  }

  /* v253 · ¿la conexión en curso salió del aviso de primer arranque del chat? (lo apunta assets/bytgon-arranque.js al pulsar su botón) */
  function deAviso() { try { return sessionStorage.getItem('bytgon_pa_conectando') === '1'; } catch (e) { return false; } }
  /* ---------- vuelta desde api.bytgon.com (#router-connected / #router-error) ---------- */
  function handleHash() {
    var h = location.hash || '';
    /* v253 · el chat cambia la almohadilla por la de la conversación en cuanto se pinta: si ya no está, vale la que se guardó al cargar */
    if (h.indexOf('router-connected=') < 0 && h.indexOf('router-error=') < 0) { try { h = (window.BytgonArranque && BytgonArranque.hashDeVuelta && BytgonArranque.hashDeVuelta()) || h; } catch (e) {} }
    if (h.indexOf('router-connected=') < 0 && h.indexOf('router-error=') < 0) return false;
    var q = new URLSearchParams(h.replace(/^#/, '')); var okv = q.get('router-connected'), err = q.get('router-error');
    try { if (/router-(connected|error)=/.test(location.hash || '')) history.replaceState(null, '', location.pathname + location.search); } catch (e) {}
    var tries = 0; (function attempt() { tries++; if (!ready()) { if (tries < 30) setTimeout(attempt, 700); return; }
      if (err) { tst('api.bytgon.com: ' + err, 'err'); }
      else if (!deAviso()) { tst('api.bytgon.com conectado con la cuenta ' + okv + ': key guardada en el servidor', 'ok'); }
      S.router = null; load(true).then(function () { try { var sel = document.getElementById('aiProvider'); if (sel && okv) { sel.value = 'bytgon_router'; sel.dispatchEvent(new Event('change')); }
        /* v253 · «Primer arranque»: si la conexión salió del aviso del chat, el usuario se queda en el chat, listo para escribir (lo deja todo puesto assets/bytgon-arranque.js) */
        var enChat = false; try { enChat = !!(window.BytgonArranque && BytgonArranque.trasConectar && BytgonArranque.trasConectar(okv, err)); } catch (e2) {}
        if (!enChat && window.Nexus && Nexus.open) Nexus.open('proveedores'); } catch (e) {} });
    })();
    return true;
  }

  /* ---------- arranque ---------- */
  var booted = false;
  function boot() {
    if (booted) return; booted = true;
    var tries = 0; (function attempt() { tries++; if (!ready()) { if (tries < 60) setTimeout(attempt, 1000); return; }
      load().then(function () { return migrateLocalKeys(); }).then(function () { emit(); });
    })();
    handleHash();
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(boot, 300); else document.addEventListener('DOMContentLoaded', function () { setTimeout(boot, 300); });
  document.addEventListener('bytgon:keys', function () { try { var sel = document.getElementById('aiProvider'), host = document.getElementById('aiKeyRows'); if (sel && host && host.isConnected && !host.__bkBusy) { host.__bkBusy = true; renderSidebarKeys(host, sel.value, (window.AI_PROVIDERS || {})[sel.value] || {}); host.__bkBusy = false; } } catch (e) {} });

  window.BytgonKeys = { V: V, load: load, list: list, count: count, anyKey: anyKey, add: add, remove: remove, primary: primary, verify: verify, renderSidebarKeys: renderSidebarKeys, keysPanelHTML: keysPanelHTML, routerCardHTML: routerCardHTML, routerStatus: routerStatus, handleAct: handleAct, decorateProviderSelect: decorateProviderSelect, plan: plan, loadPlan: loadPlan, turnOptions: turnOptions, effortControlHTML: effortControlHTML, effortFor: effortFor, migrateLocalKeys: migrateLocalKeys, handleHash: handleHash, showReport: showReport, state: S };
})();
