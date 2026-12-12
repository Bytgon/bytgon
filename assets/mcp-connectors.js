/* assets/mcp-connectors.js
 * Bytgon MCP Connectors — sidebar UI module.
 * Self-contained: injects a "🔌 Conectores" section into the left sidebar
 * (.chat-side .cs-body) of admin.html and renders a list + add-form + external
 * platforms (Composio, Smithery, Zapier). Talks to /api/admin-mcp.
 *
 * The module uses window.firebase already present in admin.html for the bearer
 * token, and falls back gracefully if firebase auth is not ready yet.
 */
(function () {
  'use strict';
  if (window.__mcpConnectorsLoaded) return;
  window.__mcpConnectorsLoaded = true;

  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s==null?'':s).replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));

  async function getToken() {
    try {
      const fb = window.firebase;
      const u = fb?.auth?.().currentUser;
      if (u) return await u.getIdToken();
    } catch {}
    return '';
  }
  async function api(action, body) {
    const tok = await getToken();
    const res = await fetch('/api/admin-mcp', {
      method: 'POST',
      headers: { 'Content-Type':'application/json', ...(tok?{ 'Authorization':'Bearer '+tok }:{}) },
      body: JSON.stringify({ action, ...(body||{}) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP '+res.status));
    return data;
  }

  // ---------- Inject DOM into sidebar ----------
  function inject() {
    const body = $('.chat-side .cs-body');
    if (!body) return false;
    if ($('#mcpConnectorsSection')) return true;
    const sec = document.createElement('div');
    sec.id = 'mcpConnectorsSection';
    sec.className = 'cs-section';
    sec.innerHTML = `
      <h4 style="display:flex;align-items:center;justify-content:space-between;gap:6px">
        <span><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plug"/></svg> Conectores MCP</span>
        <span style="display:flex;gap:4px">
          <button class="btn btn-ghost" id="mcpRefreshBtn" type="button" style="padding:4px 8px;font-size:11px" title="Recargar conectores"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg></button>
          <button class="btn btn-ghost" id="mcpAddBtn" type="button" style="padding:4px 8px;font-size:11px" title="Añadir conector MCP"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg></button>
        </span>
      </h4>
      <div id="mcpList" style="display:flex;flex-direction:column;gap:6px;max-height:280px;overflow-y:auto"></div>
      <div class="cs-help" id="mcpEmpty" style="display:none;font-size:11px;opacity:.7;margin-top:4px">
        Aún no hay conectores. Pulsa ＋ para añadir uno (Metricool, Notion, Composio…).
      </div>
      <details style="margin-top:8px">
        <summary style="cursor:pointer;font-size:11px;opacity:.85"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-globe"/></svg> Plataformas externas (Composio, Smithery)</summary>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px">
          <div style="display:flex;gap:4px">
            <input id="mcpComposioKeyCk" type="password" placeholder="ck_… (AI Clients → MCP del agente)" style="flex:1;font-size:11px;padding:4px 6px"/>
          </div>
          <div style="display:flex;gap:4px">
            <input id="mcpComposioKeyAk" type="password" placeholder="ak_… (Dashboard → panel de apps)" style="flex:1;font-size:11px;padding:4px 6px"/>
            <button class="btn btn-ghost" id="mcpComposioConnect" type="button" style="font-size:11px;padding:4px 8px">Conectar</button>
          </div>
          <div style="display:flex;gap:4px;align-items:center">
            <button class="btn btn-ghost" id="mcpComposioDiag" type="button" style="font-size:10px;padding:3px 8px" title="Comprueba en vivo: keys guardadas, MCP del agente y REST del panel"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-stethoscope"/></svg> Diagnóstico Composio</button>
            <span style="font-size:10px;opacity:.65;line-height:1.35;flex:1">Cada key tiene su casilla: ya no se pisan. Puedes pegar una, la otra o las dos.</span>
          </div>
          <div style="display:flex;gap:4px">
            <input id="mcpSmitheryUrl" type="text" placeholder="Smithery MCP URL" style="flex:1;font-size:11px;padding:4px 6px"/>
            <input id="mcpSmitheryKey" type="password" placeholder="API key (opt)" style="width:90px;font-size:11px;padding:4px 6px"/>
            <button class="btn btn-ghost" id="mcpSmitheryAdd" type="button" style="font-size:11px;padding:4px 8px">+</button>
          </div>
        </div>
      </details>
    `;
    // Insert after "Conversaciones" section if present, otherwise at end
    const conv = $('#csConversationsSection');
    if (conv && conv.parentNode === body) conv.insertAdjacentElement('afterend', sec);
    else body.appendChild(sec);
    bind();
    refresh();
    return true;
  }

  function bind() {
    $('#mcpRefreshBtn')?.addEventListener('click', refresh);
    $('#mcpAddBtn')?.addEventListener('click', () => openAddModal());
    $('#mcpComposioConnect')?.addEventListener('click', async () => {
      const ck = $('#mcpComposioKeyCk')?.value.trim() || '';
      const ak = $('#mcpComposioKeyAk')?.value.trim() || '';
      if (!ck && !ak) return alert('Pega al menos una key de Composio (ck_ para el agente, ak_ para el panel de apps).');
      if (ck && !/^ck_/i.test(ck) && confirm('La key del campo ck_ no empieza por "ck_". ¿Es realmente la de AI Clients? Pulsa Cancelar para revisarla.') === false) return;
      if (ak && !/^ak_/i.test(ak) && confirm('La key del campo ak_ no empieza por "ak_". ¿Es realmente la del Dashboard? Pulsa Cancelar para revisarla.') === false) return;
      $('#mcpComposioConnect').disabled = true;
      try {
        let last = null;
        if (ck) last = await api('add_external_platform', { platform:'composio', api_key: ck });
        if (ak) last = await api('add_external_platform', { platform:'composio', api_key: ak });
        if ($('#mcpComposioKeyCk')) $('#mcpComposioKeyCk').value = '';
        if ($('#mcpComposioKeyAk')) $('#mcpComposioKeyAk').value = '';
        await refresh();
        const keys = last?.connector?.auth?.keys;
        if (keys && keys.consumer?.present && !keys.rest?.present) alert('Composio MCP del agente listo (ck_). Para el panel live de apps añade también la ak_ del Dashboard cuando quieras.');
        if (keys && keys.rest?.present) loadComposioApps(true).catch(()=>{});
      } catch (e) { alert('Composio: '+e.message); }
      finally { $('#mcpComposioConnect').disabled = false; }
    });
    $('#mcpComposioDiag')?.addEventListener('click', async () => {
      const btn = $('#mcpComposioDiag');
      btn.disabled = true; const prev = btn.textContent; BytgonEmoji.setText(btn, '🩺 …');
      try {
        const s = await api('composio_status');
        const li = [];
        li.push(`Key ck_ (agente): ${s.consumer_key?.present ? '✅ ' + (s.consumer_key.masked||'') + (s.consumer_key.kind!=='consumer'?' ⚠️ no parece ck_':'') : '❌ falta'}`);
        li.push(`Key ak_ (panel):  ${s.rest_key?.present ? '✅ ' + (s.rest_key.masked||'') + (s.rest_key.kind==='consumer'?' ⚠️ parece ck_':'') : '❌ falta'}`);
        li.push(`MCP del agente:   ${s.mcp?.ok ? `✅ OK (${s.mcp.tools_count} tools)` : '❌ ' + (s.mcp?.error||'')}`);
        li.push(`REST del panel:   ${s.rest?.ok ? '✅ OK' : '❌ ' + (s.rest?.error||'')}`);
        li.push(`user_id compartido: ${s.user_id}`);
        alert('🩺 Diagnóstico Composio\n\n' + li.join('\n') + (s.advice?.length ? '\n\n💡 ' + s.advice.join('\n💡 ') : ''));
      } catch (e) { alert('Diagnóstico: ' + e.message); }
      finally { btn.disabled = false; BytgonEmoji.setText(btn, prev); }
    });
    $('#mcpSmitheryAdd')?.addEventListener('click', async () => {
      const url = $('#mcpSmitheryUrl').value.trim();
      const key = $('#mcpSmitheryKey').value.trim();
      if (!url) return alert('URL del MCP de Smithery');
      try {
        await api('add_external_platform', { platform:'smithery', mcp_url: url, api_key: key||null, name: 'Smithery '+new URL(url).hostname });
        $('#mcpSmitheryUrl').value = ''; $('#mcpSmitheryKey').value = '';
        await refresh();
      } catch (e) { alert('Smithery: '+e.message); }
    });

    // Listen for OAuth completion postMessage from popup
    window.addEventListener('message', (ev) => {
      if (ev.data && ev.data.type === 'mcp_oauth_done') refresh();
      if (ev.data && ev.data.type === 'composio_oauth_done') { loadComposioApps(true).catch(()=>{}); refresh(); }
    });
  }

  async function refresh() {
    const list = $('#mcpList'); if (!list) return;
    list.innerHTML = '<div style="font-size:11px;opacity:.6;padding:4px">Cargando…</div>';
    try {
      const { items } = await api('list_connectors');
      render(items || []);
    } catch (e) {
      list.innerHTML = BytgonEmoji.html(`<div style="color:#f87171;font-size:11px">Error: ${esc(e.message)}</div>`);
    }
  }

  function render(items) {
    const list = $('#mcpList'); const empty = $('#mcpEmpty');
    if (!items.length) { list.innerHTML = ''; empty.style.display = 'block'; return; }
    empty.style.display = 'none';
    list.innerHTML = BytgonEmoji.html(items.map(c => {
      const dot = c.status === 'connected' ? '<svg class="bgi bgi-fill bgi-green bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : c.status === 'failed' ? '<svg class="bgi bgi-fill bgi-red bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : '<svg class="bgi bgi-fill bgi-gray bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>';
      const toolsN = (c.tools_cache||[]).length;
      return `
        <div class="mcp-card" data-id="${esc(c.id)}" style="border:1px solid var(--border);border-radius:8px;padding:8px;background:var(--panel-2,transparent)">
          <div style="display:flex;align-items:center;gap:6px">
            <span style="font-size:14px">${esc(c.icon||'🔌')}</span>
            <strong style="flex:1;font-size:12px">${esc(c.name||c.id)}</strong>
            <span title="${esc(c.status||'')}" style="font-size:10px">${dot}</span>
          </div>
          <div style="font-size:10px;opacity:.7;word-break:break-all;margin-top:2px">${esc(c.mcp_url||'')}</div>
          <div style="font-size:10px;opacity:.7;margin-top:2px">${toolsN} herramientas${c.last_error?` — <svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> ${esc(c.last_error).slice(0,80)}`:''}</div>
          <div style="display:flex;gap:4px;margin-top:6px;flex-wrap:wrap">
            <button class="btn btn-ghost mcp-connect" style="font-size:11px;padding:3px 8px">${c.status==='connected'?'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg> Probar':'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plug"/></svg> Conectar'}</button>
            <button class="btn btn-ghost mcp-tools" style="font-size:11px;padding:3px 8px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-wrench"/></svg> Tools</button>
            ${c.id==='composio' ? '<button class="btn btn-ghost mcp-composio-apps" style="font-size:11px;padding:3px 8px" title="Explorar y conectar apps de Composio"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-puzzle"/></svg> Apps</button>' : ''}
            <button class="btn btn-ghost mcp-edit" style="font-size:11px;padding:3px 8px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pencil"/></svg></button>
            <button class="btn btn-ghost mcp-remove" style="font-size:11px;padding:3px 8px;color:#f87171"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-trash-2"/></svg></button>
          </div>
        </div>`;
    }).join(''));
    $$('.mcp-card', list).forEach(card => {
      const id = card.dataset.id;
      card.querySelector('.mcp-connect').addEventListener('click', () => doConnect(id));
      card.querySelector('.mcp-tools').addEventListener('click', () => showTools(id));
      card.querySelector('.mcp-edit').addEventListener('click', () => openAddModal(id));
      card.querySelector('.mcp-remove').addEventListener('click', () => doRemove(id));
      card.querySelector('.mcp-composio-apps')?.addEventListener('click', () => openComposioAppsBrowser());
    });
  }

  async function doConnect(id) {
    try {
      const r = await api('connect', { id, redirect_origin: location.origin });
      if (r.needs_oauth && r.auth_url) {
        window.open(r.auth_url, 'mcp_oauth', 'width=600,height=700');
        return;
      }
      await refresh();
    } catch (e) { alert('Conectar: '+e.message); }
  }
  async function doRemove(id) {
    if (!confirm('¿Eliminar el conector "'+id+'"? Se borrarán también sus tokens.')) return;
    try { await api('remove_connector', { id }); await refresh(); }
    catch (e) { alert('Eliminar: '+e.message); }
  }
  async function showTools(id) {
    try {
      const r = await api('list_tools', { id });
      const tools = r.tools || [];
      const html = tools.length
        ? tools.map(t => `<li><code>${esc(t.name)}</code> — ${esc((t.description||'').slice(0,120))}</li>`).join('')
        : '<li><em>Sin herramientas</em></li>';
      openModal(`Tools de ${esc(id)}`, `<ul style="font-size:12px;line-height:1.5;max-height:60vh;overflow:auto">${html}</ul>`);
    } catch (e) { alert('Tools: '+e.message); }
  }

  // ---------- Modal ----------
  function openModal(title, contentHtml, footer='') {
    let m = $('#mcpModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'mcpModal';
      m.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:9999';
      m.innerHTML = `<div style="background:var(--panel,#fff);color:var(--ink,#111);border:1px solid var(--border,#ccc);border-radius:12px;max-width:520px;width:92vw;max-height:88vh;display:flex;flex-direction:column;overflow:hidden">
        <div style="display:flex;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border,#ccc)"><h3 id="mcpModalTitle" style="margin:0;flex:1;font-size:14px"></h3><button id="mcpModalClose" style="background:none;border:0;font-size:18px;cursor:pointer;color:inherit">×</button></div>
        <div id="mcpModalBody" style="padding:16px;overflow:auto"></div>
        <div id="mcpModalFoot" style="padding:10px 16px;border-top:1px solid var(--border,#ccc);display:flex;justify-content:flex-end;gap:6px"></div>
      </div>`;
      document.body.appendChild(m);
      $('#mcpModalClose').onclick = closeModal;
      m.addEventListener('click', e => { if (e.target === m) closeModal(); });
    }
    BytgonEmoji.setText($('#mcpModalTitle'), title);
    $('#mcpModalBody').innerHTML = BytgonEmoji.html(contentHtml);
    $('#mcpModalFoot').innerHTML = BytgonEmoji.html(footer || '<button class="btn btn-ghost" id="mcpModalCloseFoot" type="button">Cerrar</button>');
    $('#mcpModalCloseFoot')?.addEventListener('click', closeModal);
    m.style.display = 'flex';
  }
  function closeModal() { const m = $('#mcpModal'); if (m) m.style.display = 'none'; }

  // ---------- Composio Apps Browser ----------
  let _composioAppsCache = null;
  let _composioAutoRefresh = null;
  let _composioPopupPoller = null;

  function isLegacyComposioUrl(url) {
    try {
      const u = new URL(String(url));
      return ['app.composio.dev','platform.composio.dev'].includes(u.hostname) || /old|legacy/i.test(u.hostname + u.pathname);
    } catch { return false; }
  }
  function normalizeComposioUrl(url) {
    try {
      const u = new URL(String(url));
      if (['app.composio.dev','platform.composio.dev'].includes(u.hostname) && /^\/link\//i.test(u.pathname)) {
        u.hostname = 'connect.composio.dev';
        u.protocol = 'https:';
      }
      return u.toString();
    } catch { return url; }
  }

  async function openComposioAppsBrowser() {
    openModal('🧩 Composio Apps', '<div style="padding:24px;text-align:center;opacity:.7">Cargando apps de Composio…</div>',
      '<input id="mcpCompSearch" type="text" placeholder="Buscar app…" style="flex:1;font-size:12px;padding:6px 8px;margin-right:6px"/>'+
      '<button class="btn btn-ghost" id="mcpCompReload" type="button" style="font-size:11px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg></button>'+
      '<button class="btn btn-ghost" id="mcpModalCloseFoot" type="button" style="font-size:11px">Cerrar</button>');
    $('#mcpModalCloseFoot')?.addEventListener('click', () => { stopComposioAutoRefresh(); closeModal(); });
    $('#mcpCompReload')?.addEventListener('click', () => loadComposioApps(true));
    $('#mcpCompSearch')?.addEventListener('input', (e) => renderComposioApps(e.target.value));
    startComposioAutoRefresh();
    await loadComposioApps(false);
  }

  function startComposioAutoRefresh() {
    stopComposioAutoRefresh();
    _composioAutoRefresh = setInterval(async () => {
      const modalOpen = $('#mcpModal')?.style.display === 'flex';
      const isComposio = ($('#mcpModalTitle')?.textContent || '').includes('Composio');
      if (!modalOpen || !isComposio) return stopComposioAutoRefresh();
      await loadComposioApps(true, true);
    }, 10000);
  }
  function stopComposioAutoRefresh() {
    if (_composioAutoRefresh) clearInterval(_composioAutoRefresh);
    _composioAutoRefresh = null;
  }

  async function loadComposioApps(force, silent) {
    try {
      if (!silent) {
        const status = $('#mcpCompLiveStatus');
        if (status) status.textContent = 'Actualizando…';
      }
      if (force || !_composioAppsCache) {
        const r = await api('composio_list_apps');
        _composioAppsCache = r || { apps: [] };
      }
      renderComposioApps($('#mcpCompSearch')?.value || '');
    } catch (e) {
      $('#mcpModalBody').innerHTML = BytgonEmoji.html(`<div style="color:#f87171;font-size:12px;padding:8px">Error: ${esc(e.message)}</div>`);
    }
  }

  function renderComposioApps(query) {
    const body = $('#mcpModalBody'); if (!body || !_composioAppsCache) return;
    const { apps = [], total = 0, connected_count = 0, pending_count = 0, catalog_error, connected_error, needs_rest_key, key_mode, user_id } = _composioAppsCache;
    const q = String(query||'').toLowerCase().trim();
    const filtered = q
      ? apps.filter(a => (a.slug||'').includes(q) || (a.name||'').toLowerCase().includes(q) || (a.description||'').toLowerCase().includes(q) || (a.categories||[]).join(' ').toLowerCase().includes(q))
      : apps;
    const header = `<div style="display:flex;flex-direction:column;gap:4px;font-size:11px;opacity:.85;margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
        <span>${connected_count} conectadas · ${pending_count||0} pendientes · ${total} disponibles${q?` · ${filtered.length} filtradas`:''}</span>
        <span id="mcpCompLiveStatus" title="Sincronización automática cada 10s"><svg class="bgi bgi-fill bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg> Live${key_mode?` · ${esc(key_mode)}`:''}</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;opacity:.85" title="Mismo user_id que usa el agente al llamar a Composio. Por defecto: default. Apps conectadas con otro user_id no aparecerán aquí.">
        <span style="opacity:.7">Composio user_id:</span>
        <input id="mcpCompUserId" type="text" value="${esc(user_id||'default')}" style="font-size:11px;padding:2px 6px;width:160px"/>
        <button class="btn btn-ghost" id="mcpCompUserIdSave" type="button" style="font-size:10px;padding:2px 6px">Guardar</button>
        <span style="font-size:10px;opacity:.55">debe coincidir con el del agente</span>
      </div>
    </div>`;
    const warnings = `${catalog_error ? `<div style="color:#f59e0b;font-size:11px;margin-bottom:6px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> ${esc(catalog_error)}</div>` : ''}${connected_error ? `<div style="color:#f59e0b;font-size:11px;margin-bottom:6px" title="${esc(connected_error)}"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> Catálogo cargado; no se pudo leer el estado de conexiones.</div>` : ''}`;
    if (needs_rest_key) {
      body.innerHTML = BytgonEmoji.html(header + warnings + `<div style="border:1px solid #f59e0b55;background:#f59e0b14;border-radius:8px;padding:12px;font-size:12px;line-height:1.5">
        <strong style="color:#f59e0b">Falta la API key ak_ para el dashboard live</strong>
        <div style="margin-top:6px;opacity:.9">Tu ck_ sigue funcionando para el MCP del agente. Pega una key ak_ de dashboard.composio.dev → Settings → API Keys en el campo de Composio para habilitar catálogo, conexión y estados en tiempo real.</div>
      </div>`);
      return;
    }
    if (!apps.length && catalog_error) {
      body.innerHTML = BytgonEmoji.html(header + warnings + `<div style="border:1px solid #f59e0b55;background:#f59e0b14;border-radius:8px;padding:12px;font-size:12px;line-height:1.5">
        <strong style="color:#f59e0b"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> No se pudo cargar el catálogo actual de Composio</strong>
        <div style="margin-top:6px;word-break:break-word;opacity:.9">${esc(catalog_error)}</div>
        <div style="margin-top:8px;opacity:.75;font-size:11px">Comprueba tu API key en dashboard.composio.dev → Settings → API Keys, vuelve a conectar Composio y pulsa ↻.</div>
      </div>`);
      return;
    }
    if (!filtered.length) {
      body.innerHTML = BytgonEmoji.html(header + warnings + '<div style="opacity:.6;font-size:12px;padding:12px;text-align:center">Sin resultados</div>');
      return;
    }
    body.innerHTML = BytgonEmoji.html(header + warnings + '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px">' +
      filtered.map(a => {
        const state = a.connected ? '<svg class="bgi bgi-fill bgi-green bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : a.pending ? '<svg class="bgi bgi-fill bgi-amber bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>' : a.no_auth ? '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg>' : '<svg class="bgi bgi-fill bgi-gray bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle"/></svg>';
        const logoHtml = a.logo
          ? `<img src="${esc(a.logo)}" alt="" style="width:24px;height:24px;border-radius:4px;object-fit:contain;background:#fff" onerror="this.replaceWith(Object.assign(document.createElement('span'),{textContent:'🧩',style:'font-size:18px'}))"/>`
          : '<span style="font-size:18px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-puzzle"/></svg></span>';
        const desc = (a.description||'').slice(0,86);
        const accountId = a.active_connections?.[0]?.id || a.connections?.[0]?.id || '';
        const label = a.connected ? 'Reconectar' : a.pending ? 'Continuar' : 'Conectar';
        const connBtns = a.no_auth
          ? `<button class="btn btn-ghost" disabled style="font-size:10px;padding:3px 6px;flex:1;opacity:.65">Sin auth</button>`
          : `<button class="btn ${a.connected?'btn-ghost':''} mcp-app-connect" data-slug="${esc(a.slug)}" style="font-size:10px;padding:3px 6px;flex:1;${a.connected?'':'background:var(--accent,#3b82f6);color:#fff;border:0;border-radius:4px'}">${a.connected?'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-refresh-cw"/></svg>':'<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg>'} ${label}</button>
             ${accountId ? `<button class="btn btn-ghost mcp-app-disconnect" data-slug="${esc(a.slug)}" data-acc="${esc(accountId)}" style="font-size:10px;padding:3px 6px;color:#f87171"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-x"/></svg></button>` : ''}`;
        return `<div style="border:1px solid var(--border);border-radius:8px;padding:8px;display:flex;flex-direction:column;gap:4px;background:var(--panel-2,transparent)">
          <div style="display:flex;align-items:center;gap:6px">
            ${logoHtml}
            <strong style="flex:1;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(a.name)}">${esc(a.name)}</strong>
            <span style="font-size:10px" title="${a.connected?'Conectada':a.pending?'Pendiente':a.no_auth?'No requiere auth':'No conectada'}">${state}</span>
          </div>
          <div style="font-size:10px;opacity:.65;min-height:26px;line-height:1.3" title="${esc(a.description||'')}">${esc(desc)}${desc.length>=86?'…':''}</div>
          <div style="font-size:9px;opacity:.55;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc((a.categories||[]).slice(0,2).join(' · ') || a.slug)}</div>
          <div style="display:flex;gap:4px;margin-top:2px">${connBtns}</div>
        </div>`;
      }).join('') + '</div>');
    $$('.mcp-app-connect', body).forEach(btn => {
      btn.addEventListener('click', () => composioConnectApp(btn.dataset.slug, btn));
    });
    $$('.mcp-app-disconnect', body).forEach(btn => {
      btn.addEventListener('click', () => composioDisconnectApp(btn.dataset.slug, btn.dataset.acc, btn));
    });
    $('#mcpCompUserIdSave', body)?.addEventListener('click', async () => {
      const v = ($('#mcpCompUserId', body)?.value || '').trim() || 'default';
      const btn = $('#mcpCompUserIdSave', body); if (btn) { btn.disabled = true; btn.textContent = '…'; }
      try {
        await api('composio_set_user_id', { user_id: v });
        _composioAppsCache = null;
        await loadComposioApps(true);
      } catch (e) { alert('Composio user_id: '+e.message); }
      finally { if (btn) { btn.disabled = false; btn.textContent = 'Guardar'; } }
    });
  }

  async function composioConnectApp(slug, btn) {
    if (!slug) return;
    let popup = null;
    try {
      // Open synchronously to avoid popup blockers, then navigate once the
      // server returns the fresh Composio Connect Link.
      popup = window.open('', 'composio_connect_'+slug, 'width=760,height=860');
      if (popup) {
        popup.document.write('<!doctype html><title>Composio</title><body style="font-family:system-ui;padding:24px">Preparando conexión segura de Composio…</body>');
      }
    } catch {}
    if (btn) { btn.disabled = true; btn.textContent = '…'; }
    try {
      const r = await api('composio_initiate_connect', { slug, redirect_origin: location.origin });
      if (r.already_connected) {
        if (popup) popup.close();
        await loadComposioApps(true);
        return;
      }
      const url = normalizeComposioUrl(r.redirect_url);
      if (url) {
        if (isLegacyComposioUrl(url)) throw new Error('Composio devolvió el dashboard antiguo. Se ha bloqueado para evitar el flujo deprecado. Pulsa de nuevo para generar un Connect Link nuevo.');
        if (popup) popup.location.href = url;
        else window.open(url, 'composio_connect_'+slug, 'width=760,height=860');
        if (_composioPopupPoller) clearInterval(_composioPopupPoller);
        _composioPopupPoller = setInterval(async () => {
          if (!popup || popup.closed) {
            clearInterval(_composioPopupPoller); _composioPopupPoller = null;
            await loadComposioApps(true);
            await refresh();
          }
        }, 1200);
      } else if (r.ok) {
        if (popup) popup.close();
        await loadComposioApps(true);
      } else {
        if (popup) popup.close();
        alert('Composio: '+(r.error||'No se pudo iniciar la conexión')+(r.manual_url?'\nDashboard: '+r.manual_url:''));
      }
    } catch (e) {
      try { if (popup) popup.close(); } catch {}
      alert('Composio: '+e.message);
    } finally {
      if (btn) { btn.disabled = false; }
    }
  }

  async function composioDisconnectApp(slug, accountId, btn) {
    if (!accountId) { alert('Esta app aún no expone account_id. Actualiza el panel o revísala en dashboard.composio.dev → Connect Apps.'); return; }
    if (!confirm('¿Desconectar '+slug+'?')) return;
    if (btn) btn.disabled = true;
    try {
      await api('composio_disconnect_app', { connected_account_id: accountId });
      await loadComposioApps(true);
      await refresh();
    } catch (e) { alert('Composio: '+e.message); }
    finally { if (btn) btn.disabled = false; }
  }

  async function openAddModal(editId) {
    if (editId && typeof editId !== 'string') editId = undefined;
    let cur = null;
    if (editId) { try { cur = (await api('get_connector', { id: editId })).connector; } catch {} }
    const c = cur || { name:'', icon:'🔌', mcp_url:'', auth:{ type:'none', api_key_header_name:'Authorization' } };
    const body = `
      <div style="display:flex;flex-direction:column;gap:8px;font-size:12px">
        <label>Nombre <input id="mcpFName" value="${esc(c.name||'')}" placeholder="Metricool" style="width:100%"/></label>
        <label>Icono <input id="mcpFIcon" value="${esc(c.icon||'🔌')}" maxlength="2" style="width:60px"/></label>
        <label>URL del MCP <input id="mcpFUrl" value="${esc(c.mcp_url||'')}" placeholder="https://ai.metricool.com/mcp" style="width:100%"/></label>
        <fieldset style="border:1px solid var(--border);border-radius:6px;padding:8px">
          <legend style="font-weight:600">Autenticación</legend>
          <label style="display:block"><input type="radio" name="mcpFAuth" value="none" ${c.auth?.type==='none'||!c.auth?.type?'checked':''}/> Sin autenticación</label>
          <label style="display:block"><input type="radio" name="mcpFAuth" value="api_key_header" ${c.auth?.type==='api_key_header'?'checked':''}/> API Key (Header)</label>
          <div id="mcpFAuthHeader" style="display:none;padding-left:18px;margin-top:4px">
            <input id="mcpFHeaderName" value="${esc(c.auth?.api_key_header_name||'Authorization')}" placeholder="Header name" style="width:48%"/>
            <input id="mcpFKey" type="password" placeholder="${esc(c.auth?.api_key_masked||'API key')}" style="width:48%"/>
          </div>
          <label style="display:block"><input type="radio" name="mcpFAuth" value="api_key_query" ${c.auth?.type==='api_key_query'?'checked':''}/> API Key (URL param)</label>
          <div id="mcpFAuthQuery" style="display:none;padding-left:18px;margin-top:4px">
            <input id="mcpFQueryName" value="${esc(c.auth?.api_key_query_name||'key')}" placeholder="param name" style="width:48%"/>
            <input id="mcpFKey2" type="password" placeholder="value" style="width:48%"/>
          </div>
          <label style="display:block"><input type="radio" name="mcpFAuth" value="oauth2" ${c.auth?.type==='oauth2'?'checked':''}/> OAuth 2.1 (autodetectar)</label>
        </fieldset>
        <div style="font-size:10px;opacity:.7">Redirect URI OAuth: <code>${esc(location.origin)}/api/admin-mcp-oauth-callback</code></div>
      </div>
    `;
    const foot = `
      <button class="btn btn-ghost" id="mcpFCancel" type="button">Cancelar</button>
      <button class="btn" id="mcpFSave" type="button" style="background:var(--accent);color:var(--accent-ink,#0c0d0d)">${editId?'Guardar':'Crear'}</button>`;
    openModal(editId ? 'Editar conector' : 'Añadir conector MCP', body, foot);
    const upd = () => {
      const v = document.querySelector('input[name=mcpFAuth]:checked')?.value;
      $('#mcpFAuthHeader').style.display = v==='api_key_header' ? '' : 'none';
      $('#mcpFAuthQuery').style.display  = v==='api_key_query'  ? '' : 'none';
    };
    $$('input[name=mcpFAuth]').forEach(r => r.addEventListener('change', upd)); upd();
    $('#mcpFCancel').onclick = closeModal;
    $('#mcpFSave').onclick = async () => {
      const v = document.querySelector('input[name=mcpFAuth]:checked')?.value || 'none';
      const cfg = {
        id: editId || undefined,
        name: $('#mcpFName').value.trim() || ('mcp_'+Date.now()),
        icon: $('#mcpFIcon').value.trim() || '🔌',
        mcp_url: $('#mcpFUrl').value.trim(),
        auth: { type: v }
      };
      if (v === 'api_key_header') {
        cfg.auth.api_key_header_name = $('#mcpFHeaderName').value.trim() || 'Authorization';
        const k = $('#mcpFKey').value.trim();
        if (k) cfg.auth.api_key_value = k;
      } else if (v === 'api_key_query') {
        cfg.auth.api_key_query_name = $('#mcpFQueryName').value.trim() || 'key';
        const k = $('#mcpFKey2').value.trim();
        if (k) cfg.auth.api_key_value = k;
      }
      if (!cfg.mcp_url) return alert('La URL del MCP es obligatoria');
      try {
        if (editId) await api('update_connector', { id: editId, patch: cfg });
        else        await api('add_connector', { config: cfg });
        closeModal();
        await refresh();
      } catch (e) { alert('Guardar: '+e.message); }
    };
  }

  // ---------- Boot: try to inject, retry until sidebar exists ----------
  function boot() {
    if (inject()) return;
    let tries = 0;
    const iv = setInterval(() => {
      if (inject() || ++tries > 1200 /* v181: hasta 5 min — el chat puede pintarse tarde (login lento, otra pestaña primero) */) clearInterval(iv);
    }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
