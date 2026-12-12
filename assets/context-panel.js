// /assets/context-panel.js — v183 «Contexto de la respuesta»: control real del contexto de la próxima llamada
// =====================================================================
// Botón (bombilla) en el compositor del chat admin. Panel con:
//   · Modo: Automático (por defecto) · Mínimo (tareas cortas, gasta lo menos
//     posible) · Personalizado (deslizador en miles de tokens).
//   · Avanzado: previsualización REAL del plan (lo calcula el servidor con el
//     mismo motor que usará en la llamada): bloques con procedencia (sistema,
//     memoria evocada, libro de la tarea, mensajes de la conversación, contexto
//     extra), tokens estimados, marcar/desmarcar cada bloque, añadir contexto
//     manual (texto pegado, otra conversación guardada, URL) y —v183— la vista
//     LITERAL: el texto exacto, mensaje a mensaje, que recibirá el modelo.
//   · Todo se envía con el mensaje como `context` y el servidor lo aplica tal
//     cual (lib/context-engine.js). La elección se guarda por conversación.
//   · v183: colores de la casa (día/noche por tokens), ventana movible (se
//     arrastra por su cabecera; con el escritorio activo es una ventana más),
//     la previsualización envía la MISMA key/proveedor que usa el chat (antes
//     fallaba con «Falta apiKey»).
// API: window.CtxPanel.forRequest(convId) → objeto `context` o undefined.
// =====================================================================
(function () {
  const LS = 'bytgon_ctx_v1:';
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ico = (n, cls) => (window.BytgonEmoji && BytgonEmoji.svg) ? BytgonEmoji.svg(n, cls || '') : '';
  const activeId = () => { try { const b = window.AdminChatBridge; if (b && b.getConvId) { const id = b.getConvId(); if (id) return id; } } catch {} return window._activeConvId || null; };
  const DEF = { mode: 'auto', budget_k: 32, include: [], exclude: [], extras: [] };
  function load(id) { try { const raw = localStorage.getItem(LS + (id || '_')); const j = raw ? JSON.parse(raw) : null; return j && typeof j === 'object' ? { ...DEF, ...j } : { ...DEF }; } catch { return { ...DEF }; } }
  function save(id, st) { try { localStorage.setItem(LS + (id || '_'), JSON.stringify(st)); } catch {} }
  function forRequest(id) {
    const st = load(id);
    const custom = st.mode !== 'auto' || st.include.length || st.exclude.length || (st.extras && st.extras.length);
    if (!custom) return undefined;
    return { mode: st.mode, budget_k: st.budget_k, include: st.include, exclude: st.exclude, extras: (st.extras || []).slice(0, 8) };
  }
  const fmtK = (t) => (t >= 1000 ? (t / 1000).toFixed(t >= 10000 ? 0 : 1) + 'k' : String(t));

  /* ---------------- estilos (tokens de la casa: día/noche automáticos) ---------------- */
  const css = `
  .ctx-btn{position:relative}
  .ctx-btn .ctx-badge{position:absolute;top:2px;right:2px;font:700 9px/1 system-ui;padding:2px 4px;border-radius:999px;background:#0c36ad;color:#fff}
  html[data-bytheme="night"] .ctx-btn .ctx-badge{background:#8ab4ff;color:#0A1122}
  .ctx-panel{position:fixed;z-index:99998;left:50%;bottom:92px;transform:translateX(-50%);width:min(860px,96vw);max-height:min(78vh,760px);display:flex;flex-direction:column;background:var(--panel,#fff);color:var(--ink,#0c0d0d);border:0;border-radius:16px;box-shadow:0 24px 70px rgba(10,30,70,.22);overflow:hidden;font:13px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  html[data-bytheme="night"] .ctx-panel{box-shadow:0 24px 70px rgba(0,0,0,.55)}
  .ctx-panel header{display:flex;align-items:center;gap:10px;padding:12px 14px;cursor:grab;user-select:none;background:var(--panel-2,rgba(171,213,255,.28))}
  .ctx-panel header.drag{cursor:grabbing}
  .ctx-panel header b{font-size:14px}
  .ctx-panel header .ctx-hi{color:#0c36ad;display:inline-flex}
  html[data-bytheme="night"] .ctx-panel header .ctx-hi{color:#8ab4ff}
  .ctx-panel header .ctx-hi .bgi{width:18px;height:18px}
  .ctx-panel .x{margin-left:auto;background:none;border:0;color:var(--muted,#5a6170);width:30px;height:30px;border-radius:9px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
  .ctx-panel .x:hover{background:rgba(12,54,173,.08);color:var(--ink,#0c0d0d)}
  .ctx-panel .x .bgi{width:16px;height:16px}
  .ctx-modes{display:flex;gap:8px;padding:12px 14px;flex-wrap:wrap}
  .ctx-mode{flex:1 1 200px;border:0;border-radius:12px;padding:10px 12px;cursor:pointer;background:var(--panel-2,rgba(171,213,255,.28));transition:background .15s}
  .ctx-mode:hover{background:rgba(12,54,173,.10)}
  .ctx-mode.on{background:rgba(12,54,173,.12);box-shadow:inset 0 0 0 2px rgba(12,54,173,.35)}
  html[data-bytheme="night"] .ctx-mode.on{background:rgba(138,180,255,.14);box-shadow:inset 0 0 0 2px rgba(138,180,255,.4)}
  .ctx-mode b{display:block;margin-bottom:2px}
  .ctx-mode small{color:var(--muted,#5a6170)}
  .ctx-slider{display:flex;align-items:center;gap:10px;padding:0 14px 10px}
  .ctx-slider input[type=range]{flex:1;accent-color:#0c36ad}
  .ctx-slider output{min-width:64px;text-align:right;font-weight:700;color:#0c36ad}
  html[data-bytheme="night"] .ctx-slider output{color:#8ab4ff}
  .ctx-adv{padding:10px 14px;display:flex;flex-direction:column;gap:8px;overflow:auto;min-height:0}
  .ctx-adv .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
  .ctx-adv button{border:0;background:var(--panel-2,rgba(171,213,255,.28));color:var(--ink,#0c0d0d);border-radius:999px;padding:6px 12px;cursor:pointer;font:inherit;display:inline-flex;align-items:center;gap:6px}
  .ctx-adv button:hover{background:rgba(12,54,173,.12)}
  .ctx-adv button.primary{background:#0c36ad;color:#fff;font-weight:700}
  html[data-bytheme="night"] .ctx-adv button.primary{background:#8ab4ff;color:#0A1122}
  .ctx-adv button.on{background:rgba(12,54,173,.14);color:#0c36ad;font-weight:700}
  html[data-bytheme="night"] .ctx-adv button.on{background:rgba(138,180,255,.18);color:#8ab4ff}
  .ctx-total{margin-left:auto;font-weight:700}
  .ctx-tabs{display:flex;gap:4px}
  .ctx-list{display:flex;flex-direction:column;gap:4px;overflow:auto;max-height:38vh;background:var(--panel-2,rgba(171,213,255,.28));border-radius:10px;padding:6px}
  .ctx-item{display:grid;grid-template-columns:22px 1fr auto;gap:8px;align-items:start;padding:5px 6px;border-radius:8px}
  .ctx-item:hover{background:rgba(12,54,173,.06)}
  .ctx-item.off{opacity:.5}
  .ctx-item .t{font-weight:600}
  .ctx-item .p{color:var(--muted,#5a6170);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:60vw}
  .ctx-item .src{font-size:11px;padding:1px 7px;border-radius:999px;background:rgba(12,54,173,.10);margin-left:6px}
  .ctx-item .tok{font-variant-numeric:tabular-nums;color:var(--muted,#5a6170);white-space:nowrap}
  .ctx-lit{display:flex;flex-direction:column;gap:6px;overflow:auto;max-height:46vh;background:var(--panel-2,rgba(171,213,255,.28));border-radius:10px;padding:8px}
  .ctx-lit .m{border-radius:10px;padding:8px 10px;background:var(--panel,#fff)}
  .ctx-lit .m .r{font-size:11px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:#0c36ad;display:flex;gap:8px;align-items:center}
  html[data-bytheme="night"] .ctx-lit .m .r{color:#8ab4ff}
  .ctx-lit .m .r .n{margin-left:auto;font-weight:500;text-transform:none;letter-spacing:0;color:var(--muted,#5a6170)}
  .ctx-lit pre{margin:6px 0 0;white-space:pre-wrap;word-break:break-word;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;color:var(--ink,#0c0d0d);max-height:260px;overflow:auto}
  .ctx-lit .note{color:var(--muted,#5a6170);font-size:12px;padding:4px 2px}
  .ctx-extra textarea,.ctx-extra input,.ctx-extra select{width:100%;box-sizing:border-box;background:var(--panel-2,rgba(171,213,255,.28));color:var(--ink,#0c0d0d);border:0;border-radius:8px;padding:6px 8px;font:inherit}
  .ctx-extras{display:flex;flex-wrap:wrap;gap:6px}
  .ctx-extras span{padding:3px 8px;border-radius:999px;background:rgba(12,54,173,.10)}
  .ctx-extras span i{cursor:pointer;margin-left:6px;font-style:normal;display:inline-flex;vertical-align:middle}
  .ctx-foot{padding:10px 14px;display:flex;gap:8px;align-items:center;font-size:12px;color:var(--muted,#5a6170);background:var(--panel-2,rgba(171,213,255,.28))}
  .ctx-foot button{border:0;background:transparent;color:#0c36ad;font:inherit;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:4px 8px;border-radius:8px}
  .ctx-foot button:hover{background:rgba(12,54,173,.10)}
  html[data-bytheme="night"] .ctx-foot button{color:#8ab4ff}
  .ctx-err{color:#b91c1c;padding:8px}
  html[data-bytheme="night"] .ctx-err{color:#ff9fb0}
  @media (max-width:640px){.ctx-panel{bottom:0;left:0;right:0;transform:none;width:100%;max-height:88vh;border-radius:16px 16px 0 0}.ctx-item .p{max-width:50vw}}
  `;
  try { const st = document.createElement('style'); st.id = 'ctx-css'; BytgonEmoji.setText(st, css); document.head.appendChild(st); } catch {}

  /* ---------------- botón en el compositor ---------------- */
  let _btn = null, _panel = null;
  function ensureButton() {
    if (_btn && document.body.contains(_btn)) return _btn;
    const anchor = $('#ccSearch') || $('#ccExpand'); if (!anchor || !anchor.parentElement) return null;
    _btn = document.createElement('button'); _btn.type = 'button'; _btn.className = 'cc-btn ctx-btn'; _btn.id = 'ccCtx';
    _btn.title = 'Contexto de la próxima respuesta: automático, mínimo o a medida (ver y elegir qué entra, y el texto literal)';
    _btn.setAttribute('aria-label', 'Contexto de la próxima respuesta');
    const sp = document.createElement('span'); sp.className = 'bfi bfi-ln'; sp.dataset.bi = 'lightbulb'; sp.style.fontSize = '1.85em'; sp.setAttribute('aria-hidden', 'true'); sp.innerHTML = BytgonEmoji.html(ico('lightbulb')); _btn.appendChild(sp);
    anchor.parentElement.insertBefore(_btn, anchor);
    _btn.onclick = () => toggle();
    paintBadge();
    return _btn;
  }
  function paintBadge() {
    if (!_btn) return;
    const st = load(activeId());
    const custom = forRequest(activeId());
    let b = _btn.querySelector('.ctx-badge');
    _btn.classList.toggle('on', !!custom);
    if (!custom) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'ctx-badge'; _btn.appendChild(b); }
    BytgonEmoji.setText(b, st.mode === 'min' ? 'MIN' : st.mode === 'custom' ? st.budget_k + 'k' : '·');
  }

  /* ---------------- credenciales del chat (la previsualización usa EXACTAMENTE lo mismo que la llamada real) ---------------- */
  function creds() {
    const out = {};
    try {
      const provider = localStorage.getItem('bytgon_ai_provider') || ''; const model = localStorage.getItem('bytgon_ai_model') || '';
      if (provider) out.provider = provider; if (model) out.model = model;
      if (provider && typeof window.aiGetProviderKey === 'function') { const k = window.aiGetProviderKey(provider); if (k) out.apiKey = k; }
      if (typeof window.aiAllUserKeys === 'function') { const all = window.aiAllUserKeys(); if (all && typeof all === 'object') { out.userKeys = all; out.extraKeys = all; } }
      if (window.Nexus && typeof Nexus.routingForRequest === 'function') { const r = Nexus.routingForRequest(); if (r) out.routing = r; }
    } catch {}
    return out;
  }

  /* ---------------- panel ---------------- */
  let _preview = null, _loading = false, _advOpen = false, _view = 'blocks';
  function toggle() { if (_panel && document.body.contains(_panel)) { close(); return; } open(); }
  function close() { if (_panel) { _panel.remove(); _panel = null; } }
  function dragHeader(hdr, panel) {
    hdr.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button,input,select,textarea,a')) return;
      if (panel.classList.contains('adk-float')) return; /* con el escritorio activo manda su barra */
      const r = panel.getBoundingClientRect(); const sx = e.clientX, sy = e.clientY, ox = r.left, oy = r.top; let moved = false;
      const mv = (ev) => { const dx = ev.clientX - sx, dy = ev.clientY - sy; if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return; moved = true; hdr.classList.add('drag');
        panel.style.transform = 'none'; panel.style.bottom = 'auto'; panel.style.left = Math.max(0, Math.min(window.innerWidth - 80, ox + dx)) + 'px'; panel.style.top = Math.max(0, Math.min(window.innerHeight - 60, oy + dy)) + 'px'; };
      const up = () => { hdr.classList.remove('drag'); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
      window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up); e.preventDefault();
    });
  }
  function open() {
    close();
    const id = activeId(); const st = load(id);
    _panel = document.createElement('div'); _panel.className = 'ctx-panel'; _panel.id = 'ctxPanel'; _panel.setAttribute('role', 'dialog'); _panel.setAttribute('aria-label', 'Contexto de la próxima respuesta');
    _panel.innerHTML = BytgonEmoji.html(`
      <header><span class="ctx-hi" aria-hidden="true">${ico('lightbulb')}</span><b>Contexto de la próxima respuesta</b><span style="color:var(--muted)">· esta conversación</span><button class="x" type="button" title="Cerrar" aria-label="Cerrar">${ico('x')}</button></header>
      <div class="ctx-modes">
        <div class="ctx-mode" data-mode="auto" role="button" tabindex="0"><b>Automático</b><small>Todo lo relevante: historial completo, memoria evocada, misiones y el libro de la tarea. Se compacta solo si hace falta.</small></div>
        <div class="ctx-mode" data-mode="min" role="button" tabindex="0"><b>Mínimo</b><small>Para preguntas cortas o respuestas sencillas: identidad + libro de la tarea + últimos mensajes. Gasta lo menos posible.</small></div>
        <div class="ctx-mode" data-mode="custom" role="button" tabindex="0"><b>Personalizado</b><small>Elige cuánto contexto entra (miles de tokens). Lo más reciente primero; lo demás se omite con aviso.</small></div>
      </div>
      <div class="ctx-slider" id="ctxSlider" style="display:none"><span>Presupuesto</span><input type="range" min="2" max="200" step="1"><output></output><span style="color:var(--muted)">tokens</span></div>
      <div class="ctx-adv">
        <div class="row"><button type="button" id="ctxAdvBtn">${ico('microscope')} Avanzado: ver qué entra exactamente</button><button type="button" id="ctxReset">Restablecer</button><span class="ctx-total" id="ctxTotal"></span></div>
        <div id="ctxAdvBody" style="display:none;flex-direction:column;gap:8px">
          <div class="row ctx-tabs"><button type="button" id="ctxViewBlocks" class="on">${ico('list')} Bloques</button><button type="button" id="ctxViewLiteral">${ico('file-text')} Texto literal</button><span style="color:var(--muted);font-size:12px">— lo que recibirá el modelo en la siguiente llamada, calculado por el servidor</span></div>
          <div class="ctx-list" id="ctxList"><div style="color:var(--muted);padding:8px">Calculando el plan con el motor real del servidor…</div></div>
          <div class="ctx-lit" id="ctxLiteral" style="display:none"></div>
          <div class="ctx-extra">
            <div class="row"><b>${ico('plus')} Añadir contexto</b><span style="color:var(--muted)">texto, otra conversación guardada o una URL</span></div>
            <div class="row"><select id="ctxExtraType" style="max-width:220px"><option value="text">Texto pegado</option><option value="conv">Otra conversación</option><option value="url">URL (el servidor la lee)</option></select><button type="button" id="ctxExtraAdd" class="primary">Añadir</button></div>
            <div id="ctxExtraFields"></div>
            <div class="ctx-extras" id="ctxExtras"></div>
          </div>
        </div>
      </div>
      <div class="ctx-foot"><span>El plan se aplica a la <b>siguiente</b> llamada y queda guardado para esta conversación.</span><button type="button" id="ctxPreviewAgain" style="margin-left:auto">${ico('refresh-cw')} Recalcular</button></div>`);
    document.body.appendChild(_panel);
    $('.x', _panel).onclick = close;
    dragHeader($('header', _panel), _panel);
    const modes = _panel.querySelectorAll('.ctx-mode');
    const slider = $('#ctxSlider', _panel), range = $('input', slider), out = $('output', slider);
    const paintMode = () => { modes.forEach(m => m.classList.toggle('on', m.dataset.mode === st.mode)); slider.style.display = st.mode === 'custom' ? '' : 'none'; range.value = st.budget_k; BytgonEmoji.setText(out, st.budget_k + 'k'); };
    modes.forEach(m => { const pick = () => { st.mode = m.dataset.mode; save(id, st); paintMode(); paintBadge(); if (_advOpen) preview(id, st); }; m.onclick = pick; m.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } }; });
    range.oninput = () => { st.budget_k = +range.value; BytgonEmoji.setText(out, st.budget_k + 'k'); save(id, st); paintBadge(); };
    range.onchange = () => { if (_advOpen) preview(id, st); };
    paintMode();
    _advOpen = false;
    const advBtn = $('#ctxAdvBtn', _panel);
    advBtn.onclick = () => { _advOpen = !_advOpen; $('#ctxAdvBody', _panel).style.display = _advOpen ? 'flex' : 'none'; advBtn.classList.toggle('on', _advOpen); if (_advOpen) preview(id, st); };
    $('#ctxReset', _panel).onclick = () => { Object.assign(st, { ...DEF, include: [], exclude: [], extras: [] }); save(id, st); paintMode(); paintBadge(); paintExtras(id, st); if (_advOpen) preview(id, st); };
    $('#ctxPreviewAgain', _panel).onclick = () => { if (!_advOpen) advBtn.click(); else preview(id, st); };
    const setView = (v) => { _view = v; $('#ctxViewBlocks', _panel).classList.toggle('on', v === 'blocks'); $('#ctxViewLiteral', _panel).classList.toggle('on', v === 'literal'); $('#ctxList', _panel).style.display = v === 'blocks' ? '' : 'none'; $('#ctxLiteral', _panel).style.display = v === 'literal' ? '' : 'none'; if (v === 'literal' && _preview) paintLiteral(_preview); };
    $('#ctxViewBlocks', _panel).onclick = () => setView('blocks'); $('#ctxViewLiteral', _panel).onclick = () => setView('literal');
    // contexto extra
    const type = $('#ctxExtraType', _panel), fields = $('#ctxExtraFields', _panel);
    const paintFields = () => {
      if (type.value === 'text') fields.innerHTML = '<textarea id="ctxExtraText" rows="3" placeholder="Pega aquí el texto que quieres que Bytgon tenga presente (instrucciones, un error, un fragmento de código…)"></textarea>';
      else if (type.value === 'url') fields.innerHTML = '<input id="ctxExtraUrl" type="url" placeholder="https://… (se descarga en el servidor y se pasa como texto)">';
      else {
        let opts = '';
        try { const idx = (window.ConvSync && ConvSync.remoteIndex && ConvSync.remoteIndex.conversations) || []; opts = idx.filter(c => c.id !== id).slice(0, 60).map(c => `<option value="${esc(c.id)}">${esc((c.summary || c.id).slice(0, 70))} · ${c.count || 0} msgs</option>`).join(''); } catch {}
        fields.innerHTML = BytgonEmoji.html(`<select id="ctxExtraConv">${opts || '<option value="">(no hay otras conversaciones en el índice)</option>'}</select><div class="row" style="margin-top:6px"><input id="ctxExtraFrom" type="number" min="0" placeholder="desde mensaje nº (opcional)" style="max-width:200px"><input id="ctxExtraTo" type="number" min="0" placeholder="hasta mensaje nº (opcional)" style="max-width:200px"></div>`);
      }
    };
    type.onchange = paintFields; paintFields();
    $('#ctxExtraAdd', _panel).onclick = () => {
      const t = type.value; let e = null;
      if (t === 'text') { const v = ($('#ctxExtraText', _panel) || {}).value || ''; if (v.trim()) e = { type: 'text', text: v.slice(0, 60000), title: 'Texto: ' + v.trim().slice(0, 40) }; }
      else if (t === 'url') { const v = ($('#ctxExtraUrl', _panel) || {}).value || ''; if (/^https?:\/\//.test(v)) e = { type: 'url', url: v.trim().slice(0, 500), title: 'Web: ' + v.slice(0, 50) }; }
      else { const v = ($('#ctxExtraConv', _panel) || {}).value || ''; if (v) e = { type: 'conv', id: v, from: +($('#ctxExtraFrom', _panel).value || 0) || undefined, to: +($('#ctxExtraTo', _panel).value || 0) || undefined, title: 'Conversación: ' + ($('#ctxExtraConv', _panel).selectedOptions[0]?.textContent || v).slice(0, 50) }; }
      if (!e) return;
      st.extras = (st.extras || []).concat([e]).slice(0, 8); save(id, st); paintExtras(id, st); paintBadge(); if (_advOpen) preview(id, st);
    };
    paintExtras(id, st);
  }
  function paintExtras(id, st) {
    const host = $('#ctxExtras', _panel); if (!host) return;
    host.innerHTML = BytgonEmoji.html((st.extras || []).map((e, i) => `<span>${esc(e.title || e.type)}<i data-i="${i}" title="Quitar">${ico('x')}</i></span>`).join(''));
    host.querySelectorAll('i').forEach(x => x.onclick = () => { st.extras.splice(+x.dataset.i, 1); save(id, st); paintExtras(id, st); paintBadge(); });
  }
  async function token() { try { if (window.firebase?.auth) { const u = window.firebase.auth().currentUser; if (u) return await u.getIdToken(); } } catch {} try { return localStorage.getItem('cl_admin_token') || localStorage.getItem('bytgon_owner_token') || ''; } catch { return ''; } }
  async function preview(id, st) {
    if (_loading) return; _loading = true;
    const list = $('#ctxList', _panel); if (list) list.innerHTML = '<div style="color:var(--muted);padding:8px">Calculando el plan con el motor real del servidor…</div>';
    try {
      const tok = await token();
      let messages = []; try { messages = (window.aiHistory || []).filter(m => m.role === 'user' || m.role === 'assistant' || (m.role === 'tool' && m.tool_call_id)).map(m => m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id, name: m.name, content: typeof m.content === 'string' ? m.content : JSON.stringify(m.result ?? m.content ?? '') } : { role: m.role, content: typeof m.content === 'string' ? m.content : String(m.content || ''), ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}) }); } catch {}
      const body = { action: 'context_preview', conv_id: id, ...creds(), messages, stream: false, context: { mode: st.mode, budget_k: st.budget_k, include: st.include, exclude: st.exclude, extras: (st.extras || []).slice(0, 8), literal: true } };
      const r = await fetch('/api/admin-ai', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r.status));
      _preview = j; paintList(id, st, j); if (_view === 'literal') paintLiteral(j);
    } catch (e) {
      const msg = String(e.message || e);
      let hint = '';
      if (/apiKey|api key/i.test(msg)) hint = '<div class="note">La previsualización usa la misma key que el chat: ábrela en el apartado <b>Proveedor de IA</b> del panel lateral (elige el proveedor, pega tu key y pulsa «Guardar todas las APIs»). Si ya la tienes guardada, recarga la página.</div>';
      if (list) list.innerHTML = BytgonEmoji.html('<div class="ctx-err">No se pudo calcular el plan: ' + esc(msg) + '</div>' + hint);
    }
    finally { _loading = false; }
  }
  function paintList(id, st, j) {
    const list = $('#ctxList', _panel); if (!list) return;
    const tot = $('#ctxTotal', _panel);
    const blocks = j.blocks || [];
    const inc = blocks.filter(b => b.included).reduce((n, b) => n + (b.tokens || 0), 0);
    if (tot) BytgonEmoji.setText(tot, '≈ ' + fmtK(inc) + ' tokens de ' + fmtK(blocks.reduce((n, b) => n + (b.tokens || 0), 0)) + (j.totals && j.totals.budget ? ' · presupuesto ' + fmtK(j.totals.budget) : ''));
    const srcLabel = (b) => b.kind === 'system' ? 'sistema' : b.kind === 'memory' ? 'memoria' : b.kind === 'ledger' ? 'libro' : b.kind === 'extra' ? 'extra' : 'conversación';
    const clean = (s) => (window.BytgonEmoji && BytgonEmoji.text) ? BytgonEmoji.text(String(s || '')) : String(s || '');
    list.innerHTML = BytgonEmoji.html(blocks.map(b => `<label class="ctx-item ${b.included ? '' : 'off'}"><input type="checkbox" data-id="${esc(b.id)}" ${b.included ? 'checked' : ''} ${b.locked ? 'disabled title="siempre incluido"' : ''}><span><span class="t">${esc(clean(b.title))}</span><span class="src">${srcLabel(b)}</span>${b.preview ? '<div class="p">' + esc(clean(b.preview)) + '</div>' : ''}</span><span class="tok">${fmtK(b.tokens || 0)} tok${b.chars ? ' · ' + fmtK(b.chars) + ' car.' : ''}</span></label>`).join('') || '<div style="color:var(--muted);padding:8px">Sin bloques.</div>');
    list.querySelectorAll('input[type=checkbox]').forEach(cb => cb.onchange = () => {
      const bid = cb.dataset.id;
      st.include = (st.include || []).filter(x => x !== bid); st.exclude = (st.exclude || []).filter(x => x !== bid);
      const b = blocks.find(x => x.id === bid);
      if (cb.checked && b && !b.included) st.include.push(bid);
      if (!cb.checked && b && b.included) st.exclude.push(bid);
      save(id, st); paintBadge();
      const row = cb.closest('.ctx-item'); if (row) row.classList.toggle('off', !cb.checked);
      const incNow = blocks.reduce((n, x) => n + ((x.id === bid ? cb.checked : (st.include.includes(x.id) ? true : st.exclude.includes(x.id) ? false : x.included)) ? (x.tokens || 0) : 0), 0);
      if (tot) BytgonEmoji.setText(tot, '≈ ' + fmtK(incNow) + ' tokens');
    });
  }
  function paintLiteral(j) {
    const host = $('#ctxLiteral', _panel); if (!host) return;
    const lit = Array.isArray(j.literal) ? j.literal : null;
    if (!lit) {
      host.innerHTML = '<div class="note">El servidor aún no devuelve el texto literal: es un cambio de v183 en <code>api/admin-ai.js</code> y entra con el próximo reinicio del servicio <code>bytgon</code>. Mientras tanto, la pestaña «Bloques» muestra cada parte del contexto con sus tokens y caracteres, en el mismo orden en que se envían.</div>';
      return;
    }
    const roleName = { system: 'Sistema', user: 'Usuario', assistant: 'Bytgon', tool: 'Herramienta' };
    const estTok = (s) => Math.round(String(s || '').length / 3.8);
    host.innerHTML = BytgonEmoji.html(lit.map((m, i) => {
      const txt = typeof m.content === 'string' ? m.content : JSON.stringify(m.content, null, 1);
      const extra = m.tool_calls && m.tool_calls.length ? '\n\n[llamadas a herramientas]\n' + m.tool_calls.map(tc => (tc.name || '?') + ' ' + (typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}))).join('\n') : '';
      return `<div class="m"><div class="r"><span>${esc(roleName[m.role] || m.role)}${m.name ? ' · ' + esc(m.name) : ''}</span><span class="n">#${i + 1} · ≈${fmtK(estTok(txt + extra))} tok</span></div><pre>${esc(txt + extra)}</pre></div>`;
    }).join('') + `<div class="note">${lit.length} mensajes · es exactamente la lista que recibirá el modelo (el sistema primero, luego la conversación incluida por el plan). Las imágenes adjuntas se muestran como [image_url].</div>`);
  }

  setInterval(() => { ensureButton(); paintBadge(); }, 2500);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && _panel) close(); });
  window.CtxPanel = { forRequest, open, close, toggle, load, save };
})();
