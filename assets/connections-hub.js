/* assets/connections-hub.js — Bytgon Connections Hub (v47.2)
 * El mejor punto único para conectar CUALQUIER cosa al agente:
 *   · Catálogo curado (50+ apps) con su método de conexión ACTUAL
 *   · Packs: conectar muchas herramientas de golpe (incl. "Pack Gratis")
 *   · Suites: Google / Microsoft / Composio (500+ apps) / Cloudflare
 *   · Importar JSON {"mcpServers":{...}} (Claude/Cursor) y exportar el tuyo
 *   · Buscar en el registro de Smithery (miles de MCPs)
 *   · 🔎 Investigación con IA: re-descubre la forma de conexión actualizada
 *     de cualquier herramienta usando TU proveedor/modelo por defecto
 *     (localStorage bytgon_ai_provider/model) — la sugerencia queda
 *     pendiente y solo se aplica cuando tú la confirmas.
 * Se integra con /api/admin-mcp (mismas credenciales Firebase que el panel).
 */
(function () {
  'use strict';
  if (window.__bytgonHubLoaded) return;
  window.__bytgonHubLoaded = true;

  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s==null?'':s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

  async function getToken() {
    try { const u = window.firebase?.auth?.().currentUser; if (u) return await u.getIdToken(); } catch {}
    return '';
  }
  async function api(action, body) {
    const tok = await getToken();
    const res = await fetch('/api/admin-mcp', {
      method:'POST',
      headers: { 'Content-Type':'application/json', ...(tok?{ 'Authorization':'Bearer '+tok }:{}) },
      body: JSON.stringify({ action, ...(body||{}) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP '+res.status));
    return data;
  }
  function aiDefaults() {
    let provider='', model='', user_keys={};
    try {
      provider = (localStorage.getItem('bytgon_ai_provider')||'').trim();
      model = (localStorage.getItem('bytgon_ai_model')||'').trim();
      if (typeof window.aiAllUserKeys === 'function') user_keys = window.aiAllUserKeys() || {};
    } catch {}
    return { provider, model, user_keys };
  }
  const METHOD_BADGE = {
    remote_mcp_none: ['GRATIS','#22c55e'], remote_mcp_oauth2: ['OAUTH','#3b82f6'],
    remote_mcp_key: ['API KEY','#f59e0b'], url_template: ['API KEY','#f59e0b'],
    ask_url: ['TU URL','#a855f7'], composio: ['COMPOSIO','#8b5cf6'],
    native_composio: ['NATIVO','#8b5cf6'], registry_smithery: ['REGISTRO','#06b6d4'], api_only: ['API','#64748b']
  };
  function methodBadge(m) {
    if (!m) return METHOD_BADGE.api_only;
    if (m.kind === 'remote_mcp') {
      const t = m.auth?.type || 'none';
      return t === 'none' ? METHOD_BADGE.remote_mcp_none : t === 'oauth2' ? METHOD_BADGE.remote_mcp_oauth2 : METHOD_BADGE.remote_mcp_key;
    }
    return METHOD_BADGE[m.kind] || METHOD_BADGE.api_only;
  }

  /* ================= Overlay shell ================= */
  let state = { data:null, tab:'catalogo', q:'', cat:'todas', busy:false };

  function ensureOverlay() {
    if ($('#bhubOverlay')) return;
    const el = document.createElement('div');
    el.id = 'bhubOverlay';
    el.style.cssText = 'position:fixed;inset:0;background:rgba(2,6,23,.72);backdrop-filter:blur(4px);z-index:10000;display:none;align-items:center;justify-content:center;padding:2vh 2vw';
    el.innerHTML = `
      <div style="background:var(--panel,#0f172a);color:var(--ink,#e2e8f0);border:1px solid var(--border,#334155);border-radius:16px;width:min(1100px,96vw);height:min(760px,94vh);display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 80px rgba(0,0,0,.5)">
        <div style="display:flex;align-items:center;gap:10px;padding:12px 16px;border-bottom:1px solid var(--border,#334155)">
          <span style="font-size:20px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plug"/></svg></span>
          <div style="flex:1;min-width:0">
            <strong style="font-size:15px">Hub de Conexiones</strong>
            <div id="bhubSub" style="font-size:11px;opacity:.6">Conecta cualquier app, MCP o suite en un clic — o muchas de golpe.</div>
          </div>
          <input id="bhubSearch" type="text" placeholder="Buscar herramienta… (github, gmail, scraping…)" style="width:min(300px,30vw);font-size:12px;padding:7px 10px;border-radius:8px;border:1px solid var(--border,#334155);background:var(--panel-2,#1e293b);color:inherit"/>
          <button id="bhubClose" style="background:none;border:0;font-size:20px;cursor:pointer;color:inherit;opacity:.8">×</button>
        </div>
        <div id="bhubTabs" style="display:flex;gap:4px;padding:8px 16px 0;border-bottom:1px solid var(--border,#334155);flex-wrap:wrap"></div>
        <div id="bhubBody" style="flex:1;overflow:auto;padding:14px 16px"></div>
        <div id="bhubFoot" style="padding:8px 16px;border-top:1px solid var(--border,#334155);display:flex;align-items:center;gap:10px;font-size:11px;opacity:.75">
          <span id="bhubStatus">·</span>
          <span style="flex:1"></span>
          <span id="bhubProv"></span>
        </div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener('click', e => { if (e.target === el) close(); });
    $('#bhubClose').onclick = close;
    $('#bhubSearch').addEventListener('input', e => { state.q = e.target.value; renderBody(); });
    window.addEventListener('message', ev => {
      if (ev.data && (ev.data.type === 'mcp_oauth_done' || ev.data.type === 'composio_oauth_done')) {
        setStatus('✅ Conexión OAuth completada'); load(true);
      }
    });
  }
  function setStatus(t) { const s = $('#bhubStatus'); if (s) BytgonEmoji.setText(s, t || '·'); }
  function close() { const o = $('#bhubOverlay'); if (o) o.style.display = 'none'; }
  async function open(tab) {
    ensureOverlay();
    $('#bhubOverlay').style.display = 'flex';
    if (tab) state.tab = tab;
    const d = aiDefaults();
    BytgonEmoji.setText($('#bhubProv'), d.provider ? `IA para investigar: ${d.provider}${d.model?' · '+d.model:''}` : 'IA para investigar: configura proveedor en el chat');
    renderTabs(); renderBody();
    if (!state.data) await load(false);
  }
  async function load(silent) {
    if (!silent) setStatus('Cargando catálogo…');
    try {
      state.data = await api('hub_catalog', {});
      setStatus(`${state.data.items.length} herramientas · ${state.data.connectors.length} conectadas`);
      renderTabs(); renderBody();
    } catch (e) { setStatus('⚠️ ' + e.message); }
  }

  const TABS = [
    ['catalogo','<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-folders"/></svg> Catálogo'], ['packs','<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-gift"/></svg> Packs'], ['suites','<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-building-2"/></svg> Suites'],
    ['conectados','<svg class="bgi bgi-fill bgi-green bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> Conectados'], ['importar','<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-download"/></svg> Importar / Exportar']
  ];
  function renderTabs() {
    const wrap = $('#bhubTabs'); if (!wrap) return;
    wrap.innerHTML = BytgonEmoji.html(TABS.map(([id, label]) => {
      const n = id==='conectados' && state.data ? ` (${state.data.connectors.length})` : '';
      return `<button data-tab="${id}" style="border:0;border-bottom:2px solid ${state.tab===id?'var(--accent,#3b82f6)':'transparent'};background:none;color:inherit;opacity:${state.tab===id?'1':'.6'};padding:8px 10px;font-size:12px;cursor:pointer">${label}${n}</button>`;
    }).join(''));
    $$('#bhubTabs [data-tab]').forEach(b => b.onclick = () => { state.tab = b.dataset.tab; renderTabs(); renderBody(); });
  }

  function renderBody() {
    const body = $('#bhubBody'); if (!body) return;
    if (!state.data) { body.innerHTML = '<div style="opacity:.6;padding:40px;text-align:center">Cargando…</div>'; return; }
    if (state.tab === 'catalogo') return renderCatalog(body);
    if (state.tab === 'packs') return renderPacks(body);
    if (state.tab === 'suites') return renderSuites(body);
    if (state.tab === 'conectados') return renderConnected(body);
    if (state.tab === 'importar') return renderImport(body);
  }

  /* ================= Catálogo ================= */
  function catList(items) {
    const cats = ['todas', ...Array.from(new Set(items.map(i => i.category).filter(Boolean)))];
    return cats;
  }
  function filterItems() {
    const q = state.q.toLowerCase().trim();
    let items = state.data.items;
    if (state.cat !== 'todas') items = items.filter(i => i.category === state.cat);
    if (q) items = items.filter(i => i.id.includes(q) || (i.name||'').toLowerCase().includes(q) || (i.description||'').toLowerCase().includes(q) || (window.BytgonI18n && window.BytgonI18n.lang === 'en' && window.BytgonI18n.t(i.description || '').toLowerCase().includes(q)) || (i.tags||[]).join(' ').toLowerCase().includes(q) || (i.category||'').includes(q));
    return items;
  }
  function renderCatalog(body) {
    const items = filterItems();
    const cats = catList(state.data.items);
    body.innerHTML = BytgonEmoji.html(`
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">
        ${cats.map(c => `<button data-cat="${esc(c)}" style="font-size:11px;padding:4px 10px;border-radius:99px;cursor:pointer;border:1px solid var(--border,#334155);background:${state.cat===c?'var(--accent,#3b82f6)':'transparent'};color:${state.cat===c?'#fff':'inherit'}">${esc(c)}</button>`).join('')}
      </div>
      <div id="bhubGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px"></div>
      <div style="margin-top:16px;border-top:1px dashed var(--border,#334155);padding-top:12px;display:flex;gap:6px;align-items:center;flex-wrap:wrap">
        <span style="font-size:12px;opacity:.75">¿No está lo que buscas?</span>
        <input id="bhubSmQ" type="text" placeholder="Buscar en el registro Smithery (miles de MCPs)…" style="flex:1;min-width:220px;font-size:12px;padding:6px 10px;border-radius:8px;border:1px solid var(--border,#334155);background:var(--panel-2,#1e293b);color:inherit"/>
        <button id="bhubSmGo" class="btn" style="font-size:12px;padding:6px 12px;cursor:pointer"><svg class="bgi bgi-fill bgi-blue bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> Buscar</button>
        <button id="bhubResearchNew" class="btn btn-ghost" style="font-size:12px;padding:6px 12px;cursor:pointer" title="La IA investiga cómo conectar una herramienta que no está en ningún catálogo"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-search"/></svg> Investigar herramienta nueva con IA</button>
      </div>
      <div id="bhubSmOut" style="margin-top:10px"></div>`);
    $$('#bhubBody [data-cat]').forEach(b => b.onclick = () => { state.cat = b.dataset.cat; renderCatalog(body); });
    const grid = $('#bhubGrid');
    grid.innerHTML = BytgonEmoji.html(items.length ? items.map(cardHtml).join('') : '<div style="opacity:.6;padding:24px;grid-column:1/-1;text-align:center">Sin resultados aquí. Prueba la búsqueda en Smithery o la investigación con IA ↓</div>');
    bindCards(grid);
    $('#bhubSmGo').onclick = () => smitherySearch($('#bhubSmQ').value.trim() || state.q);
    $('#bhubSmQ').addEventListener('keydown', e => { if (e.key === 'Enter') smitherySearch($('#bhubSmQ').value.trim()); });
    $('#bhubResearchNew').onclick = () => {
      const nm = prompt('Nombre de la herramienta a investigar (ej: "Todoist", "Mailchimp", "Loom"):', state.q || '');
      if (nm) researchFlow(null, nm);
    };
  }
  function cardHtml(e) {
    const m = (e.methods||[])[0];
    const [label, color] = methodBadge(m);
    const st = e.installed ? (e.install_status === 'connected' ? '<svg class="bgi bgi-fill bgi-green bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : e.install_status === 'failed' ? '<svg class="bgi bgi-fill bgi-red bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : '<svg class="bgi bgi-fill bgi-amber bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>') : '';
    const researched = e.override_meta?.researched_at ? `<span title="Info actualizada por IA el ${esc(e.override_meta.researched_at)}" style="font-size:9px;opacity:.6"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-search"/></svg><svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-check"/></svg></span>` : '';
    const pending = e.pending_suggestion ? `<button class="bhub-pending" data-id="${esc(e.id)}" style="font-size:9px;border:1px solid #f59e0b;background:#f59e0b22;color:var(--warn-ink,#b45309);border-radius:4px;padding:1px 5px;cursor:pointer" title="Hay una sugerencia de la IA pendiente de aplicar"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-inbox"/></svg> sugerencia</button>` : '';
    return `<div class="bhub-card" data-id="${esc(e.id)}" style="border:1px solid var(--border,#334155);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px;background:var(--panel-2,rgba(255,255,255,.02))">
      <div style="display:flex;align-items:center;gap:8px">
        <span style="font-size:20px">${esc(e.icon||'🧩')}</span>
        <strong style="flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(e.name)}">${esc(e.name)}</strong>
        ${researched}${st?`<span style="font-size:11px" title="${esc(e.install_status||'')}">${st}</span>`:''}
      </div>
      <div style="font-size:11px;opacity:.7;line-height:1.35;min-height:30px">${esc((e.description||'').slice(0,110))}</div>
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
        <span style="font-size:9px;font-weight:700;color:${color};border:1px solid ${color};border-radius:4px;padding:1px 5px">${label}</span>
        <span style="font-size:10px;opacity:.5">${esc(e.category||'')}</span>
        ${pending}
        <span style="flex:1"></span>
        ${e.docs_url?`<a href="${esc(e.docs_url)}" target="_blank" rel="noopener" style="font-size:10px;opacity:.6;text-decoration:none" title="Documentación"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-file"/></svg></a>`:''}
      </div>
      <div style="display:flex;gap:5px">
        <button class="bhub-connect" data-id="${esc(e.id)}" style="flex:1;font-size:11px;padding:5px 8px;border-radius:7px;border:0;cursor:pointer;background:${e.installed && e.install_status==='connected' ? 'transparent' : 'var(--accent,#3b82f6)'};color:${e.installed && e.install_status==='connected' ? 'inherit':'#fff'};${e.installed && e.install_status==='connected' ? 'border:1px solid var(--border,#334155)':''}">${e.installed ? (e.install_status==='connected'?'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg> Probar':'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg> Reintentar') : '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg> Conectar'}</button>
        <button class="bhub-research" data-id="${esc(e.id)}" title="Re-investigar con IA la forma de conexión actual" style="font-size:11px;padding:5px 8px;border-radius:7px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-search"/></svg></button>
      </div>
    </div>`;
  }
  function bindCards(root) {
    $$('.bhub-connect', root).forEach(b => b.onclick = () => connectFlow(b.dataset.id, b));
    $$('.bhub-research', root).forEach(b => b.onclick = () => researchFlow(b.dataset.id, null));
    $$('.bhub-pending', root).forEach(b => b.onclick = () => showPending(b.dataset.id));
  }

  /* ================= Flujo de conexión inteligente ================= */
  async function connectFlow(catalogId, btn, extra) {
    const entry = state.data.items.find(i => i.id === catalogId);
    if (!entry) return;
    if (entry.installed && entry.install_status === 'connected' && !extra) {
      // Ya conectado → diagnóstico en vivo
      return diagFlow(entry.id);
    }
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    setStatus(`Conectando ${entry.name}…`);
    // pre-abrir popup para OAuth/Composio (evita bloqueadores)
    let popup = null;
    const m = (entry.methods||[])[0];
    const willPopup = m && (m.kind === 'composio' || m.auth?.type === 'oauth2');
    if (willPopup && !extra?.noPopup) {
      try { popup = window.open('', 'bhub_auth_'+catalogId, 'width=720,height=820'); popup?.document.write('<title>Autorizando…</title><body style="font-family:system-ui;padding:24px">Preparando autorización segura…</body>'); } catch {}
    }
    try {
      const r = await api('hub_install', { catalog_id: catalogId, redirect_origin: location.origin, ...(extra||{}) });
      if (r.needs === 'api_key') {
        popup?.close();
        const k = prompt(`${entry.name} necesita una API key.\n${r.key_help || ''}\n\nPega la key:`);
        if (k) return connectFlow(catalogId, btn, { ...(extra||{}), api_key: k.trim(), noPopup: !willPopup });
      } else if (r.needs === 'url') {
        popup?.close();
        const u = prompt(`${entry.name} usa una URL personal.\nEjemplo: ${r.url_hint || 'https://…'}\n\nPega TU URL:`);
        if (u) return connectFlow(catalogId, btn, { ...(extra||{}), url: u.trim(), noPopup: !willPopup });
      } else if (r.needs === 'composio_keys') {
        popup?.close();
        alert('Primero conecta Composio: pega tu key ck_ (y opcionalmente ak_) en 🔌 Conectores MCP → Plataformas externas → Composio.');
      } else if (r.needs === 'api_only') {
        popup?.close();
        alert(r.message || 'Este servicio se usa vía API directa (register_tool del agente).');
      } else if (r.needs_oauth && r.auth_url) {
        if (popup) popup.location.href = r.auth_url; else window.open(r.auth_url, 'bhub_auth_'+catalogId, 'width=720,height=820');
        setStatus(`Autoriza ${entry.name} en la ventana emergente…`);
      } else if (r.redirect_url) {
        if (popup) popup.location.href = r.redirect_url; else window.open(r.redirect_url, 'bhub_auth_'+catalogId, 'width=720,height=820');
        setStatus(`Autoriza ${entry.name} en la ventana emergente…`);
        watchPopup(popup);
      } else {
        popup?.close();
        if (r.connected) setStatus(`✅ ${entry.name} conectado (${r.tools_count||0} tools)`);
        else if (r.already_connected) setStatus(`✅ ${entry.name} ya estaba conectado`);
        else if (r.warning) setStatus(`🟡 ${entry.name}: ${r.warning}`);
        else if (r.error) setStatus(`⚠️ ${entry.name}: ${r.error}`);
        await load(true);
      }
    } catch (e) {
      popup?.close();
      setStatus(`⚠️ ${entry.name}: ${e.message}`);
      alert(entry.name + ': ' + e.message);
    } finally {
      if (btn) { btn.disabled = false; }
      renderBody();
    }
  }
  let _popupWatch = null;
  function watchPopup(popup) {
    if (_popupWatch) clearInterval(_popupWatch);
    if (!popup) return;
    _popupWatch = setInterval(() => {
      if (popup.closed) { clearInterval(_popupWatch); _popupWatch = null; load(true); }
    }, 1200);
  }
  async function diagFlow(id) {
    setStatus(`Diagnosticando ${id}…`);
    try {
      const { report } = await api('diag_connector', { id: id === 'metricool_ref' ? 'metricool' : id });
      const lines = (report.steps||[]).map(s => `${s.ok?'✅':'❌'} ${s.step}${s.tools_count!=null?` → ${s.tools_count} tools`:''}${s.protocol?` · ${s.protocol}`:''}${s.error?`\n   ${s.error}`:''}`).join('\n');
      alert(`Diagnóstico de ${report.name || id}\nURL: ${report.mcp_url}\nAuth: ${report.auth_type}\n\n${lines}`);
      await load(true);
    } catch (e) { alert('Diagnóstico: ' + e.message); }
    finally { setStatus('·'); }
  }

  /* ================= Investigación con IA ================= */
  async function researchFlow(catalogId, freeName) {
    const d = aiDefaults();
    if (!d.provider || !d.model) return alert('Configura primero un proveedor y modelo de IA en el chat (🧠 Proveedores & LLMs). El Hub usa ese mismo por defecto para investigar.');
    const label = catalogId || freeName;
    setStatus(`🔎 Investigando "${label}" con ${d.provider}:${d.model}… (15-40s)`);
    try {
      const r = await api('hub_research', {
        ...(catalogId ? { catalog_id: catalogId } : { name: freeName }),
        provider: d.provider, model: d.model, user_keys: d.user_keys
      });
      setStatus('·');
      showSuggestion(r.catalog_id, r.suggestion, r.sources, r.researched_by);
    } catch (e) { setStatus('·'); alert('Investigación: ' + e.message); }
  }
  async function showPending(catalogId) {
    const entry = state.data.items.find(i => i.id === catalogId);
    if (entry?.pending_suggestion) showSuggestion(catalogId, entry.pending_suggestion, entry.override_meta?.sources || [], null);
  }
  function showSuggestion(catalogId, s, sources, by) {
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10001;display:flex;align-items:center;justify-content:center;padding:4vh 4vw';
    const fields = [];
    if (s.mcp_url) fields.push(['URL MCP', s.mcp_url]);
    if (s.mcp_url_template) fields.push(['URL (con {api_key})', s.mcp_url_template]);
    if (s.auth?.type) fields.push(['Autenticación', s.auth.type + (s.auth.api_key_header_name?` · header ${s.auth.api_key_header_name}`:'') + (s.auth.api_key_query_name?` · param ${s.auth.api_key_query_name}`:'')]);
    if (s.auth?.oauth?.authorization_endpoint) fields.push(['OAuth authorize', s.auth.oauth.authorization_endpoint]);
    if (s.auth?.oauth?.token_endpoint) fields.push(['OAuth token', s.auth.oauth.token_endpoint]);
    if (s.docs_url) fields.push(['Docs', s.docs_url]);
    if (s.key_help) fields.push(['Dónde sacar la key', s.key_help]);
    if (s.confidence != null) fields.push(['Confianza IA', Math.round(s.confidence*100) + '%']);
    box.innerHTML = BytgonEmoji.html(`<div style="background:var(--panel,#0f172a);color:var(--ink,#e2e8f0);border:1px solid var(--border,#334155);border-radius:14px;max-width:640px;width:94vw;max-height:86vh;overflow:auto;padding:18px">
      <h3 style="margin:0 0 4px;font-size:15px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-search"/></svg> Sugerencia de conexión: ${esc(catalogId)}</h3>
      <div style="font-size:11px;opacity:.6;margin-bottom:10px">${by?`Investigado por ${esc(by)} · `:''}Verifícala antes de aplicar. Nunca se aplica sola.</div>
      <table style="width:100%;font-size:12px;border-collapse:collapse">${fields.map(([k,v]) => `<tr><td style="padding:4px 8px 4px 0;opacity:.65;white-space:nowrap;vertical-align:top">${esc(k)}</td><td style="padding:4px 0;word-break:break-all">${esc(v)}</td></tr>`).join('')}</table>
      ${s.setup_steps?.length?`<div style="font-size:12px;margin-top:8px"><strong>Pasos:</strong><ol style="margin:4px 0 0 18px;padding:0">${s.setup_steps.map(x=>`<li style="margin:2px 0">${esc(x)}</li>`).join('')}</ol></div>`:''}
      ${s.notes?`<div style="font-size:11px;opacity:.8;margin-top:8px;border-left:3px solid var(--accent,#3b82f6);padding-left:8px">${esc(s.notes)}</div>`:''}
      ${sources?.length?`<details style="margin-top:8px;font-size:11px;opacity:.7"><summary style="cursor:pointer">Fuentes (${sources.length})</summary>${sources.map(u=>`<div style="word-break:break-all">· <a href="${esc(u)}" target="_blank" rel="noopener" style="color:inherit">${esc(u)}</a></div>`).join('')}</details>`:''}
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;flex-wrap:wrap">
        <button id="bhubSugClose" style="font-size:12px;padding:7px 12px;border-radius:8px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer">Cerrar</button>
        <button id="bhubSugApply" style="font-size:12px;padding:7px 12px;border-radius:8px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-check"/></svg> Aplicar al catálogo</button>
        <button id="bhubSugApplyConn" style="font-size:12px;padding:7px 12px;border-radius:8px;border:0;background:#22c55e;color:#fff;cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-check"/></svg> Aplicar y actualizar conector</button>
      </div>
    </div>`);
    document.body.appendChild(box);
    box.addEventListener('click', e => { if (e.target === box) box.remove(); });
    $('#bhubSugClose', box).onclick = () => box.remove();
    const apply = async (updateConn) => {
      try {
        await api('hub_apply_research', { catalog_id: catalogId, update_connector: updateConn });
        box.remove(); setStatus(`✅ Sugerencia aplicada a ${catalogId}${updateConn?' (conector actualizado)':''}`);
        await load(true);
      } catch (e) { alert('Aplicar: ' + e.message); }
    };
    $('#bhubSugApply', box).onclick = () => apply(false);
    $('#bhubSugApplyConn', box).onclick = () => apply(true);
  }

  /* ================= Smithery ================= */
  async function smitherySearch(q) {
    const out = $('#bhubSmOut'); if (!out) return;
    if (!q) { out.innerHTML = '<div style="font-size:11px;opacity:.6">Escribe qué buscas.</div>'; return; }
    out.innerHTML = '<div style="font-size:11px;opacity:.6">Buscando en Smithery…</div>';
    try {
      const keys = aiDefaults().user_keys || {};
      const r = await api('hub_search_smithery', { q, api_key: keys.smithery || keys.SMITHERY_API_KEY || undefined });
      if (!r.servers?.length) { out.innerHTML = '<div style="font-size:11px;opacity:.6">Sin resultados en Smithery.</div>'; return; }
      out.innerHTML = BytgonEmoji.html(`${r.needs_key?'<div style="font-size:10px;opacity:.6;margin-bottom:6px">Tip: con una API key de smithery.ai (guárdala como key "smithery" o SMITHERY_API_KEY en Vercel) los servidores hosteados funcionan directamente.</div>':''}
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:8px">` +
        r.servers.map((s,i) => `<div style="border:1px solid var(--border,#334155);border-radius:10px;padding:8px;font-size:11px">
          <div style="display:flex;gap:6px;align-items:center"><strong style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.name)}</strong><span style="opacity:.5">${s.useCount||0} usos</span></div>
          <div style="opacity:.65;margin:4px 0;min-height:26px">${esc(s.description||'')}</div>
          <button class="bhub-sm-add" data-i="${i}" style="width:100%;font-size:11px;padding:4px;border-radius:6px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg> Añadir</button>
        </div>`).join('') + '</div>');
      $$('.bhub-sm-add', out).forEach(b => b.onclick = async () => {
        const s = r.servers[Number(b.dataset.i)];
        const keys2 = aiDefaults().user_keys || {};
        const smKey = keys2.smithery || keys2.SMITHERY_API_KEY || prompt('API key de Smithery (smithery.ai → API keys). Necesaria para servidores hosteados:');
        if (smKey === null) return;
        b.disabled = true; b.textContent = '…';
        try {
          const url = s.mcp_url + (smKey ? '?api_key=' + encodeURIComponent(smKey.trim()) : '');
          const imp = await api('hub_import_json', { json: JSON.stringify({ mcpServers: { [s.qualifiedName.replace(/[^a-z0-9_-]+/gi,'_')]: { url } } }), auto_connect: true });
          const res0 = imp.results?.[0];
          BytgonEmoji.setText(b, res0?.connected ? `✅ ${res0.tools_count} tools` : '🟡 añadido');
          await load(true);
        } catch (e) { BytgonEmoji.setText(b, '⚠️'); alert('Smithery: ' + e.message); }
      });
    } catch (e) { out.innerHTML = BytgonEmoji.html(`<div style="font-size:11px;color:#f87171">${esc(e.message)}</div>`); }
  }

  /* ================= Packs ================= */
  function renderPacks(body) {
    body.innerHTML = BytgonEmoji.html(`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">` +
      state.data.packs.map(p => `
        <div style="border:1px solid var(--border,#334155);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;gap:8px"><span style="font-size:22px">${esc(p.icon||'🎁')}</span><strong style="font-size:14px;flex:1">${esc(p.name)}</strong>
            <span style="font-size:10px;opacity:.6">${p.installed_count||0}/${p.items.length}</span></div>
          <div style="font-size:11px;opacity:.7;line-height:1.4">${esc(p.description||'')}</div>
          <div style="font-size:10px;opacity:.55">${p.items.map(id => { const it = state.data.items.find(x=>x.id===id); return it? `${it.icon||''} ${it.name}` : id; }).join(' · ')}</div>
          <button class="bhub-pack" data-id="${esc(p.id)}" style="font-size:12px;padding:7px;border-radius:8px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-zap"/></svg> Conectar pack completo</button>
        </div>`).join('') + '</div>');
    $$('.bhub-pack', body).forEach(b => b.onclick = () => packWizard(b.dataset.id));
  }
  async function packWizard(packId) {
    const p = state.data.packs.find(x => x.id === packId);
    if (!p) return;
    const items = p.items.map(id => state.data.items.find(x => x.id === id)).filter(Boolean);
    const needKey = items.filter(i => { const m=(i.methods||[])[0]; return m && ((m.kind==='remote_mcp' && /api_key/.test(m.auth?.type||'')) || m.kind==='url_template'); });
    const needUrl = items.filter(i => (i.methods||[])[0]?.kind === 'ask_url');
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:10001;display:flex;align-items:center;justify-content:center;padding:4vh 4vw';
    box.innerHTML = BytgonEmoji.html(`<div style="background:var(--panel,#0f172a);color:var(--ink,#e2e8f0);border:1px solid var(--border,#334155);border-radius:14px;max-width:560px;width:94vw;max-height:86vh;overflow:auto;padding:18px">
      <h3 style="margin:0 0 6px;font-size:15px">${esc(p.icon||'🎁')} ${esc(p.name)}</h3>
      <div style="font-size:11px;opacity:.65;margin-bottom:12px">Los que no piden nada se conectan solos. Los OAuth/Composio abrirán su ventana uno a uno. Deja en blanco lo que quieras saltarte.</div>
      ${needKey.map(i => { const m=(i.methods||[])[0]; return `<label style="display:block;font-size:12px;margin-bottom:8px">${esc(i.icon||'')} ${esc(i.name)} — API key <span style="opacity:.55">${esc(m.key_help||'')}</span><input data-key="${esc(i.id)}" type="password" placeholder="(opcional: en blanco = saltar)" style="width:100%;margin-top:3px;font-size:12px;padding:6px 8px;border-radius:7px;border:1px solid var(--border,#334155);background:var(--panel-2,#1e293b);color:inherit"/></label>`; }).join('')}
      ${needUrl.map(i => { const m=(i.methods||[])[0]; return `<label style="display:block;font-size:12px;margin-bottom:8px">${esc(i.icon||'')} ${esc(i.name)} — tu URL <span style="opacity:.55">${esc(m.url_hint||'')}</span><input data-url="${esc(i.id)}" type="text" placeholder="(opcional)" style="width:100%;margin-top:3px;font-size:12px;padding:6px 8px;border-radius:7px;border:1px solid var(--border,#334155);background:var(--panel-2,#1e293b);color:inherit"/></label>`; }).join('')}
      <div id="bhubPackLog" style="font-size:11px;line-height:1.7;margin-top:6px"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
        <button id="bhubPackCancel" style="font-size:12px;padding:7px 12px;border-radius:8px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer">Cerrar</button>
        <button id="bhubPackGo" style="font-size:12px;padding:7px 14px;border-radius:8px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-zap"/></svg> Conectar todo</button>
      </div></div>`);
    document.body.appendChild(box);
    $('#bhubPackCancel', box).onclick = () => { box.remove(); load(true); };
    $('#bhubPackGo', box).onclick = async () => {
      const log = $('#bhubPackLog', box);
      $('#bhubPackGo', box).disabled = true;
      for (const it of items) {
        const m = (it.methods||[])[0];
        const keyInput = box.querySelector(`[data-key="${it.id}"]`);
        const urlInput = box.querySelector(`[data-url="${it.id}"]`);
        const api_key = keyInput?.value.trim() || undefined;
        const url = urlInput?.value.trim() || undefined;
        const skippable = (keyInput && !api_key) || (urlInput && !url);
        if (skippable) { log.innerHTML += BytgonEmoji.html(`<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-skip-forward"/></svg> ${esc(it.name)} — saltado (sin datos)<br>`); continue; }
        log.innerHTML += BytgonEmoji.html(`<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-hourglass"/></svg> ${esc(it.name)}…<br>`);
        try {
          const r = await api('hub_install', { catalog_id: it.id, api_key, url, redirect_origin: location.origin });
          if (r.needs_oauth && r.auth_url) {
            log.innerHTML += `&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-lock-keyhole"/></svg> OAuth: se abre ventana → autoriza y sigue<br>`;
            const w = window.open(r.auth_url, 'bhub_pack_'+it.id, 'width=720,height=820');
            await new Promise(done => { const iv = setInterval(() => { if (!w || w.closed) { clearInterval(iv); done(); } }, 900); });
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> ${esc(it.name)} (OAuth completado o ventana cerrada)<br>`);
          } else if (r.redirect_url) {
            log.innerHTML += `&nbsp;&nbsp;<svg class="bgi bgi-fill bgi-violet bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> Composio: se abre ventana → autoriza y sigue<br>`;
            const w = window.open(r.redirect_url, 'bhub_pack_'+it.id, 'width=720,height=820');
            await new Promise(done => { const iv = setInterval(() => { if (!w || w.closed) { clearInterval(iv); done(); } }, 900); });
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> ${esc(it.name)}<br>`);
          } else if (r.connected) {
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> ${esc(it.name)} — ${r.tools_count||0} tools<br>`);
          } else if (r.already_connected) {
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> ${esc(it.name)} — ya estaba<br>`);
          } else if (r.needs === 'composio_keys') {
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> ${esc(it.name)}: conecta Composio primero (ck_/ak_)<br>`);
          } else {
            log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-fill bgi-amber bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> ${esc(it.name)}: ${esc(r.warning || r.error || r.message || 'guardado')}<br>`);
          }
        } catch (e) { log.innerHTML += BytgonEmoji.html(`&nbsp;&nbsp;<svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-x"/></svg> ${esc(it.name)}: ${esc(e.message)}<br>`); }
        log.scrollIntoView(false);
      }
      log.innerHTML += `<strong><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-flag"/></svg> Pack terminado.</strong><br>`;
      $('#bhubPackGo', box).disabled = false;
      await load(true);
    };
  }

  /* ================= Suites ================= */
  function renderSuites(body) {
    body.innerHTML = BytgonEmoji.html(`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px">` +
      state.data.suites.map(s => `
        <div style="border:1px solid var(--border,#334155);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;gap:8px"><span style="font-size:22px">${esc(s.icon||'🏢')}</span><strong style="font-size:14px">${esc(s.name)}</strong></div>
          <div style="font-size:11px;opacity:.7;line-height:1.4;flex:1">${esc(s.description||'')}</div>
          <button class="bhub-suite" data-id="${esc(s.id)}" style="font-size:12px;padding:7px;border-radius:8px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer">Abrir suite</button>
        </div>`).join('') + '</div>');
    $$('.bhub-suite', body).forEach(b => b.onclick = () => {
      const s = state.data.suites.find(x => x.id === b.dataset.id);
      if (!s) return;
      if (s.kind === 'pack' && s.pack_id) return packWizard(s.pack_id);
      if (s.kind === 'composio_all') {
        close();
        // abre el navegador de apps Composio del panel lateral si existe
        const btn = document.querySelector('.mcp-composio-apps');
        if (btn) btn.click();
        else alert('Conecta primero Composio (ck_/ak_) en 🔌 Conectores MCP; después tendrás su navegador de 500+ apps.');
        return;
      }
      if (s.kind === 'list' && s.items) {
        (async () => { for (const id of s.items) await connectFlow(id, null); })();
      }
    });
  }

  /* ================= Conectados ================= */
  function renderConnected(body) {
    const list = state.data.connectors;
    if (!list.length) { body.innerHTML = '<div style="opacity:.6;padding:30px;text-align:center">Aún no hay conectores. Empieza por el Catálogo o los Packs <svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-gift"/></svg></div>'; return; }
    body.innerHTML = BytgonEmoji.html(`
      <div style="display:flex;justify-content:flex-end;margin-bottom:10px">
        <button id="bhubExportBtn" style="font-size:11px;padding:5px 10px;border-radius:7px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-upload"/></svg> Exportar todos (mcpServers JSON)</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px">` +
      list.map(c => `
        <div style="border:1px solid var(--border,#334155);border-radius:10px;padding:10px;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-size:18px">${esc(c.icon||'🔌')}</span>
          <div style="flex:1;min-width:180px">
            <strong style="font-size:13px">${esc(c.name)}</strong>
            <span style="font-size:11px;margin-left:6px">${c.status==='connected'?'<svg class="bgi bgi-fill bgi-green bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>':c.status==='failed'?'<svg class="bgi bgi-fill bgi-red bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>':'<svg class="bgi bgi-fill bgi-gray bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>'}</span>
            <div style="font-size:10px;opacity:.55;word-break:break-all">${esc(c.mcp_url||'')}</div>
            ${c.last_error?`<div style="font-size:10px;color:#f87171"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> ${esc(String(c.last_error).slice(0,120))}</div>`:''}
          </div>
          <span style="font-size:10px;opacity:.6">${c.tools_count} tools</span>
          <button class="bhub-c-diag" data-id="${esc(c.id)}" style="font-size:11px;padding:4px 9px;border-radius:7px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer" title="Probar en vivo"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-stethoscope"/></svg> Probar</button>
          <button class="bhub-c-edit" data-id="${esc(c.id)}" style="font-size:11px;padding:4px 9px;border-radius:7px;border:1px solid var(--border,#334155);background:transparent;color:inherit;cursor:pointer" title="Editar configuración JSON"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pencil"/></svg> Editar</button>
          <button class="bhub-c-del" data-id="${esc(c.id)}" style="font-size:11px;padding:4px 9px;border-radius:7px;border:1px solid #f8717155;background:transparent;color:#f87171;cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-trash-2"/></svg></button>
        </div>`).join('') + '</div>');
    $('#bhubExportBtn').onclick = async () => {
      try {
        const r = await api('hub_export', {});
        const txt = JSON.stringify({ mcpServers: r.mcpServers }, null, 2);
        try { await navigator.clipboard.writeText(txt); setStatus('📋 Copiado al portapapeles'); } catch {}
        alert('Tu configuración portable (también copiada al portapapeles):\n\n' + txt.slice(0, 1800));
      } catch (e) { alert('Exportar: ' + e.message); }
    };
    $$('.bhub-c-diag', body).forEach(b => b.onclick = () => diagFlow(b.dataset.id));
    $$('.bhub-c-del', body).forEach(b => b.onclick = async () => {
      if (!confirm(`¿Eliminar "${b.dataset.id}" y sus tokens?`)) return;
      try { await api('remove_connector', { id: b.dataset.id }); await load(true); } catch (e) { alert(e.message); }
    });
    $$('.bhub-c-edit', body).forEach(b => b.onclick = async () => {
      try {
        const { connector } = await api('get_connector', { id: b.dataset.id });
        const editable = { name: connector.name, icon: connector.icon, mcp_url: connector.mcp_url, auth: connector.auth };
        const txt = prompt('Edita el JSON del conector (name, icon, mcp_url, auth). Para cambiar la API key añade auth.api_key_value:', JSON.stringify(editable, null, 2));
        if (!txt) return;
        const patch = JSON.parse(txt);
        await api('update_connector', { id: b.dataset.id, patch });
        setStatus('✅ Conector actualizado'); await load(true);
      } catch (e) { alert('Editar: ' + e.message); }
    });
  }

  /* ================= Importar / Exportar ================= */
  function renderImport(body) {
    body.innerHTML = `
      <div style="max-width:720px;margin:0 auto">
        <h3 style="font-size:14px;margin:0 0 4px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-download"/></svg> Importar muchos MCPs de golpe</h3>
        <div style="font-size:11px;opacity:.7;margin-bottom:8px">Pega un bloque <code>{"mcpServers":{…}}</code> (formato Claude Desktop / Cursor), una lista <code>[{"name":"…","url":"…"}]</code> o simplemente una URL https de un MCP. Los servidores locales (command/stdio) no aplican en la nube y se reportan como saltados.</div>
        <textarea id="bhubImpTxt" rows="10" placeholder='{"mcpServers": {"deepwiki": {"url": "https://mcp.deepwiki.com/mcp"}, "exa": {"url": "https://mcp.exa.ai/mcp?exaApiKey=TU_KEY"}}}' style="width:100%;font-size:12px;font-family:monospace;padding:10px;border-radius:10px;border:1px solid var(--border,#334155);background:var(--panel-2,#1e293b);color:inherit"></textarea>
        <div style="display:flex;gap:8px;margin-top:8px;align-items:center">
          <label style="font-size:11px;opacity:.8"><input id="bhubImpAuto" type="checkbox" checked/> Probar conexión automáticamente</label>
          <span style="flex:1"></span>
          <button id="bhubImpGo" style="font-size:12px;padding:7px 16px;border-radius:8px;border:0;background:var(--accent,#3b82f6);color:var(--accent-ink,#0c0d0d);cursor:pointer"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-download"/></svg> Importar</button>
        </div>
        <div id="bhubImpOut" style="font-size:12px;line-height:1.7;margin-top:10px"></div>
      </div>`;
    $('#bhubImpGo').onclick = async () => {
      const txt = $('#bhubImpTxt').value.trim();
      const out = $('#bhubImpOut');
      if (!txt) return out.innerHTML = '<span style="color:#f59e0b">Pega primero el JSON.</span>';
      out.innerHTML = '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-hourglass"/></svg> Importando…';
      try {
        const r = await api('hub_import_json', { json: txt, auto_connect: $('#bhubImpAuto').checked });
        out.innerHTML = BytgonEmoji.html(r.results.map(x => x.ok
          ? `${x.connected?'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg>':'<svg class="bgi bgi-fill bgi-amber bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>'} <strong>${esc(x.name)}</strong>${x.connected?` — conectado (${x.tools_count} tools)`:x.warning?` — guardado; prueba falló: ${esc(x.warning)}`:' — guardado'}`
          : `<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-x"/></svg> <strong>${esc(x.name||'?')}</strong> — ${esc(x.error||'')}`).join('<br>')
          + (r.skipped?.length ? '<br>' + r.skipped.map(s => `<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-skip-forward"/></svg> <strong>${esc(s.name||'?')}</strong> — ${esc(s.reason)}`).join('<br>') : ''));
        await load(true);
      } catch (e) { out.innerHTML = BytgonEmoji.html(`<span style="color:#f87171"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-x"/></svg> ${esc(e.message)}</span>`); }
    };
  }

  /* ================= Launcher en el sidebar ================= */
  function injectLauncher() {
    const sec = $('#mcpConnectorsSection');
    if (!sec || $('#bhubLauncher')) return !!$('#bhubLauncher');
    const btn = document.createElement('button');
    btn.id = 'bhubLauncher';
    btn.type = 'button';
    btn.style.cssText = 'width:100%;margin-top:8px;font-size:12px;padding:8px;border-radius:9px;border:0;cursor:pointer;background:linear-gradient(90deg,#7c3aed,#3b82f6);color:#fff;font-weight:600';
    BytgonEmoji.setText(btn, '🧠 Hub de Conexiones — apps, packs y suites');
    btn.onclick = () => open();
    sec.appendChild(btn);
    return true;
  }
  function boot() {
    if (injectLauncher()) return;
    let tries = 0;
    const iv = setInterval(() => { if (injectLauncher() || ++tries > 1000 /* v181: hasta 5 min, como mcp-connectors */) clearInterval(iv); }, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  window.BytgonHub = { open, reload: () => load(true) };
})();
