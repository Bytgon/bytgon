/* ============================================================================
 * scheduler-extras.js  (v35.4)
 *
 * Add-on for the "📅 Tareas programadas" panel in admin.html.
 *
 * v35.4 fixes:
 *   - 'custom' provider added to global defaults dropdown (was missing).
 *   - Personal tasks now reliably appear on calendar AND list view as soon as
 *     they are created (forced re-paint + observer fallback).
 *   - Filter chips (Todas / Agente / Personales) now actually switch what's
 *     visible: hides BOTH the agent chips/rows and the personal overlay, with
 *     full re-application on every paint/filter click.
 *   - Personal visual: distinct purple LABEL/dot instead of full background
 *     color, so it never clashes with the past-task gray or failed-log red
 *     already used by the calendar.
 *   - List view is now overlaid with personal task rows.
 * ========================================================================== */
(function(){
  'use strict';

  const LS_PERSONAL = 'bytgon_personal_tasks_v1';
  const LS_FILTER   = 'bytgon_sch_filter_v1';
  const LS_GDEF     = 'bytgon_sch_global_defaults';

  /* ---------- helpers ------------------------------------------------- */
  function loadPersonal(){
    try { const a = JSON.parse(localStorage.getItem(LS_PERSONAL) || '[]'); return Array.isArray(a)?a:[]; }
    catch { return []; }
  }
  function savePersonal(list){ try { localStorage.setItem(LS_PERSONAL, JSON.stringify(list||[])); } catch {} }
  function uid(){ return 'p_' + Math.random().toString(36).slice(2,10) + Date.now().toString(36); }
  function fmt(iso){ try { return new Date(iso).toLocaleString(undefined,{weekday:'short',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); } catch { return iso; } }
  function escapeHTML(s){ return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]); }
  function escapeAttr(s){ return escapeHTML(s); }
  function toLocalInputISO(iso){
    const d = iso ? new Date(iso) : new Date(Date.now()+3600000);
    const pad = n => String(n).padStart(2,'0');
    return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function fromLocalInputISO(v){ return new Date(v).toISOString(); }

  function loadFilter(){ try { return localStorage.getItem(LS_FILTER) || 'all'; } catch { return 'all'; } }
  function saveFilter(v){ try { localStorage.setItem(LS_FILTER, v); } catch {} }

  function loadGdef(){ try { return JSON.parse(localStorage.getItem(LS_GDEF) || 'null') || { enabled:false, provider:'', model:'' }; } catch { return { enabled:false, provider:'', model:'' }; } }
  function saveGdef(g){ try { localStorage.setItem(LS_GDEF, JSON.stringify(g||{})); } catch {} }

  /* ---------- Distinct visual constants for personal tasks ------------ */
  // Purple palette: doesn't collide with agent blue (#dfeaff), past gray
  // (#e7e9ee) or failed red (#fde2e2). Used as left border + small dot/label,
  // chip background stays neutral so existing past/failed semantics are kept.
  const PERSONAL_ACCENT       = '#7c3aed';
  const PERSONAL_BG_FUTURE    = '#f4eefd';
  const PERSONAL_BG_PAST      = '#f1eef7';
  const PERSONAL_INK_FUTURE   = '#4c1d95';
  const PERSONAL_INK_PAST     = '#6b6486';

  /* ---------- Notification scheduling --------------------------------- */
  let notifTimer = null;
  function tryRequestPermission(){
    if (typeof Notification === 'undefined') return Promise.resolve('unsupported');
    if (Notification.permission === 'granted' || Notification.permission === 'denied') return Promise.resolve(Notification.permission);
    return Notification.requestPermission().catch(()=>'denied');
  }
  function fireNotification(task){
    const title = '⏰ ' + (task.name || 'Tarea personal');
    const body  = task.notes || 'Recordatorio personal';
    try {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        const n = new Notification(title, { body, tag: task.id, requireInteraction: true });
        n.onclick = () => { try { window.focus(); } catch {}; try { n.close(); } catch {} };
      }
    } catch {}
    try { if (typeof window.toast === 'function') window.toast(title + ' — ' + body); } catch {}
    try { if (navigator.vibrate) navigator.vibrate([200,100,200]); } catch {}
  }
  function checkDueNotifications(){
    const list = loadPersonal();
    const now = Date.now();
    let changed = false;
    for (const t of list) {
      if (!t || !t.when || t.notified) continue;
      const due = new Date(t.when).getTime();
      if (due <= now && (now - due) < 24*3600*1000) {
        fireNotification(t);
        t.notified = true;
        t.notifiedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) savePersonal(list);
  }
  function startNotifier(){
    if (notifTimer) return;
    tryRequestPermission();
    checkDueNotifications();
    notifTimer = setInterval(checkDueNotifications, 30_000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startNotifier);
  else startNotifier();

  /* ---------- Bridge to admin.html scheduler -------------------------- */
  function _refreshPaint(){
    try { window._schPaint && window._schPaint(); } catch {}
    // Defensive: even if _schPaint failed to fire 'sch:painted' for some view,
    // re-apply the overlay/filter directly on whatever is in #schBody.
    try {
      const body = document.getElementById('schBody');
      const view = (window.schedulerCache && window.schedulerCache.view) || 'week';
      if (body) applyFilterAndOverlay(body, view);
    } catch {}
  }
  async function _agentReload(){ try { window._schLoad && await window._schLoad(); } catch {} _refreshPaint(); }

  /* ---------- Personal task editor ------------------------------------ */
  function openPersonalEditor(id){
    const list = loadPersonal();
    const cur = id ? list.find(x => x.id === id) : null;
    const isNew = !cur;
    const root = document.getElementById('schModalRoot');
    if (!root) return;
    root.innerHTML = BytgonEmoji.html(`
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:200" id="ptBackdrop">
        <div style="background:var(--panel);border-radius:14px;max-width:560px;width:92%;max-height:90vh;display:flex;flex-direction:column;overflow:hidden">
          <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px">
            <h3 style="margin:0">${isNew ? '+ Nueva tarea personal' : '<svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pencil"/></svg> Editar tarea personal'}</h3>
            <span style="background:${PERSONAL_BG_FUTURE};color:${PERSONAL_ACCENT};padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;border:1px solid ${PERSONAL_ACCENT}33"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-user"/></svg> PERSONAL</span>
            <button class="btn btn-ghost" id="ptClose" style="margin-left:auto"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-x"/></svg></button>
          </div>
          <div style="padding:16px 18px;overflow:auto;display:flex;flex-direction:column;gap:10px">
            <label>Título<input id="pt_name" value="${escapeAttr(cur?.name||'')}" placeholder="Ej: Llamar al médico"/></label>
            <label>Notas (opcional)
              <textarea id="pt_notes" rows="4" placeholder="Detalles, dirección, enlace…">${escapeHTML(cur?.notes||'')}</textarea>
            </label>
            <label>Fecha y hora (zona local)
              <input type="datetime-local" id="pt_when" value="${toLocalInputISO(cur?.when)}"/>
            </label>
            <div class="tiny" style="color:var(--muted)"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-lightbulb"/></svg> Las tareas personales NO se envían al agente. Tu navegador te avisará con una notificación cuando llegue la hora (requiere permiso).
            </div>
            ${cur ? `<div class="tiny" style="color:var(--muted)">ID: <span class="kbd">${escapeHTML(cur.id)}</span>${cur.notified?' · ✓ notificada':''}</div>` : ''}
          </div>
          <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;gap:8px;flex-wrap:wrap">
            ${cur ? `<button class="btn btn-ghost" id="pt_del" style="color:var(--err)"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-trash-2"/></svg> Eliminar</button>` : ''}
            ${cur ? `<button class="btn btn-ghost" id="pt_toagent"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-arrow-right"/></svg> Convertir a tarea de agente</button>` : ''}
            <button class="btn" id="pt_save" style="margin-left:auto">${isNew?'Crear':'Guardar'}</button>
          </div>
        </div>
      </div>`);
    const close = () => { root.innerHTML = ''; };
    root.querySelector('#ptClose').onclick = close;
    root.querySelector('#ptBackdrop').onclick = (e) => { if (e.target.id === 'ptBackdrop') close(); };
    if (cur) {
      root.querySelector('#pt_del').onclick = () => {
        if (!confirm('¿Eliminar esta tarea personal?')) return;
        const next = loadPersonal().filter(x => x.id !== cur.id);
        savePersonal(next); close(); _refreshPaint();
        try { window.toast && window.toast('Tarea personal eliminada'); } catch {}
      };
      root.querySelector('#pt_toagent').onclick = () => {
        const name = root.querySelector('#pt_name').value.trim() || cur.name || 'Tarea';
        const notes = root.querySelector('#pt_notes').value.trim();
        const when = fromLocalInputISO(root.querySelector('#pt_when').value);
        const prompt = (notes || name);
        const next = loadPersonal().filter(x => x.id !== cur.id);
        savePersonal(next);
        close();
        try {
          window._schEditPrefill = { name, prompt, schedule: { kind:'once', run_at: when } };
          window._schEdit && window._schEdit(null);
        } catch (e) { console.warn(e); }
        _refreshPaint();
      };
    }
    root.querySelector('#pt_save').onclick = () => {
      const name = root.querySelector('#pt_name').value.trim();
      const notes = root.querySelector('#pt_notes').value.trim();
      const when = root.querySelector('#pt_when').value;
      if (!name) { try { window.toast && window.toast('Título obligatorio','err'); } catch {} return; }
      if (!when) { try { window.toast && window.toast('Fecha obligatoria','err'); } catch {} return; }
      const list = loadPersonal();
      if (cur) {
        cur.name = name; cur.notes = notes;
        const newWhen = fromLocalInputISO(when);
        if (newWhen !== cur.when) { cur.when = newWhen; cur.notified = false; }
        cur.updatedAt = new Date().toISOString();
      } else {
        list.push({ id: uid(), name, notes, when: fromLocalInputISO(when), notified:false, createdAt:new Date().toISOString() });
      }
      savePersonal(list);
      tryRequestPermission();
      close();
      // If current filter hides personal, switch to "all" so the user sees what they just made.
      if (loadFilter() === 'agent') { saveFilter('all'); }
      _refreshPaint();
      // Defensive re-apply after layout settles
      setTimeout(_refreshPaint, 50);
      try { window.toast && window.toast(isNew?'Tarea personal creada':'Tarea personal guardada'); } catch {}
    };
  }

  /* ---------- Global defaults modal ----------------------------------- */
  function openGlobalDefaultsEditor(){
    const g = loadGdef();
    const root = document.getElementById('schModalRoot');
    if (!root) return;
    // v35.4 — include 'custom' so OpenAI-compatible endpoints can be the default.
    const providers = ['bytgon_router','gemini','openrouter','nvidia','vercelai','groq','mistral','together','deepseek','openai','anthropic','cerebras','sambanova','xai','fireworks','perplexity','github','hf','custom'];   /* v202 · faltaba el ⭐ Router */
    const labels = (window.AI_PROVIDERS||{});
    const providerOpts = providers.map(p => `<option value="${p}" ${p===g.provider?'selected':''}>${escapeHTML(labels[p]?.label || p)}</option>`).join('');
    root.innerHTML = BytgonEmoji.html(`
      <div style="position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:200" id="gdBackdrop">
        <div style="background:var(--panel);border-radius:14px;max-width:560px;width:92%;display:flex;flex-direction:column;overflow:hidden">
          <div style="padding:14px 18px;border-bottom:1px solid var(--border);display:flex;align-items:center">
            <h3 style="margin:0"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-settings"/></svg> Defaults globales del scheduler</h3>
            <button class="btn btn-ghost" id="gdClose" style="margin-left:auto"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-x"/></svg></button>
          </div>
          <div style="padding:16px 18px;display:flex;flex-direction:column;gap:10px">
            <label style="display:flex;gap:8px;align-items:center">
              <input type="checkbox" id="gd_enabled" ${g.enabled?'checked':''} style="width:auto"/>
              <span>Activar proveedor/modelo por defecto para nuevas tareas</span>
            </label>
            <label>Proveedor por defecto
              <select id="gd_provider">${providerOpts}</select>
            </label>
            <label>Modelo por defecto (opcional)
              <input id="gd_model" value="${escapeAttr(g.model||'')}" placeholder="ej: gemini-2.5-flash · para 'custom' usa BASEURL|MODELO"/>
            </label>
            <div class="tiny" style="color:var(--muted)">
              Si está activado, las nuevas tareas usan este proveedor/modelo a menos que indiques otro al crearlas.
              Si está desactivado, se usa el proveedor/modelo del chat actual.<br>
              Las API keys se buscan en este orden: clave guardada para este proveedor → tu mapa de claves del panel → última clave usada en el chat → variables de entorno de Vercel / .env del repo / GitHub Actions secrets (vía el backend).
            </div>
          </div>
          <div style="padding:12px 18px;border-top:1px solid var(--border);display:flex;gap:8px">
            <button class="btn" id="gd_save" style="margin-left:auto">Guardar</button>
          </div>
        </div>
      </div>`);
    const close = () => { root.innerHTML = ''; };
    root.querySelector('#gdClose').onclick = close;
    root.querySelector('#gdBackdrop').onclick = (e) => { if (e.target.id === 'gdBackdrop') close(); };
    root.querySelector('#gd_save').onclick = () => {
      const next = {
        enabled: !!root.querySelector('#gd_enabled').checked,
        provider: root.querySelector('#gd_provider').value || '',
        model: root.querySelector('#gd_model').value.trim()
      };
      saveGdef(next); close();
      try { window.toast && window.toast('Defaults guardados'); } catch {}
    };
  }

  /* ---------- Toolbar / filter chips injection ------------------------ */
  function injectToolbar(root){
    if (!root) return;
    // Re-injectable on every sch:rendered: remove old then re-add
    const oldFilter = root.querySelector('#schFilterBar');
    if (oldFilter) oldFilter.remove();
    const oldPersonalBtn = root.querySelector('#schNewPersonal');
    if (oldPersonalBtn) oldPersonalBtn.remove();
    const oldGdef = root.querySelector('#schGdef');
    if (oldGdef) oldGdef.remove();

    const toolbar = root.querySelector('#schNew')?.parentElement;
    if (!toolbar) return;

    const newPersonalBtn = document.createElement('button');
    newPersonalBtn.className = 'btn btn-ghost';
    newPersonalBtn.id = 'schNewPersonal';
    newPersonalBtn.textContent = '+ Tarea personal';
    newPersonalBtn.title = 'Crear tarea personal (no se envía al agente, notifica en tu navegador)';
    newPersonalBtn.style.background = PERSONAL_BG_FUTURE;
    newPersonalBtn.style.color = PERSONAL_ACCENT;
    newPersonalBtn.style.border = '1px solid ' + PERSONAL_ACCENT + '55';
    newPersonalBtn.onclick = () => openPersonalEditor(null);
    toolbar.querySelector('#schNew').after(newPersonalBtn);

    const gdefBtn = document.createElement('button');
    gdefBtn.className = 'btn btn-ghost';
    gdefBtn.id = 'schGdef';
    BytgonEmoji.setText(gdefBtn, '⚙ Defaults');
    gdefBtn.title = 'Configurar proveedor/modelo por defecto para nuevas tareas';
    gdefBtn.onclick = openGlobalDefaultsEditor;
    toolbar.querySelector('#schHbCfg').after(gdefBtn);

    const filterBar = document.createElement('div');
    filterBar.id = 'schFilterBar';
    filterBar.style.cssText = 'display:flex;gap:6px;align-items:center;margin:0 0 10px;flex-wrap:wrap';
    renderFilterBar(filterBar);
    toolbar.after(filterBar);
  }

  function renderFilterBar(filterBar){
    const cur = loadFilter();
    const chip = (k, label) => {
      const sel = k === cur;
      return `<button class="btn btn-ghost sch-filter-chip" data-f="${k}"
        style="padding:3px 10px;font-size:12px;border:1px solid ${sel?'#2e86de':'var(--border)'};background:${sel?'#dfeaff':'transparent'};color:${sel?'#1e3a8a':'inherit'}">
        ${label}</button>`;
    };
    filterBar.innerHTML = BytgonEmoji.html(`
      <span style="font-size:12px;color:var(--muted)">Mostrar:</span>
      ${chip('all','Todas')}
      ${chip('agent','🤖 Agente')}
      ${chip('personal','👤 Personales')}
      <span style="margin-left:12px;font-size:11px;color:var(--muted);display:inline-flex;gap:10px;align-items:center">
        <span style="display:inline-flex;gap:4px;align-items:center"><span style="display:inline-block;width:10px;height:10px;background:#2e86de;border-radius:50%"></span>Agente</span>
        <span style="display:inline-flex;gap:4px;align-items:center"><span style="display:inline-block;width:10px;height:10px;background:${PERSONAL_ACCENT};border-radius:50%"></span>Personal</span>
      </span>`);
    filterBar.querySelectorAll('.sch-filter-chip').forEach(b => b.onclick = () => {
      saveFilter(b.dataset.f);
      renderFilterBar(filterBar);
      _refreshPaint();
    });
  }

  /* ---------- Personal-aware overlay + filter ------------------------- */
  function applyFilterAndOverlay(body, view){
    if (!body) return;
    const filter = loadFilter();
    const personal = loadPersonal();

    // 1) Remove previously overlaid personal chips/rows (so toggling filter is clean).
    body.querySelectorAll('.sch-chip[data-kind="personal"], tr[data-kind="personal"]').forEach(el => el.remove());

    // 2) Show/hide agent chips and rows based on filter
    body.querySelectorAll('.sch-chip[data-kind="agent"], tr[data-kind="agent"]').forEach(el => {
      el.style.display = (filter === 'personal') ? 'none' : '';
    });

    if (filter !== 'agent') {
      if (view === 'list') {
        overlayPersonalList(body, personal);
      } else {
        overlayPersonalCalendar(body, personal, view || 'week');
      }
    }

    wireDragAndDrop(body);
  }

  function makePersonalChip(p, w){
    const isPast = w < new Date();
    const chip = document.createElement('div');
    chip.className = 'sch-chip';
    chip.setAttribute('draggable','true');
    chip.dataset.id = p.id;
    chip.dataset.iso = w.toISOString();
    chip.dataset.kind = 'personal';
    chip.title = BytgonEmoji.text((p.name||'') + (p.notes ? ' — ' + p.notes : ''));
    // Distinct visual: subtle bg + colored left border + dot + label.
    // Does NOT use the past-gray (#e7e9ee) or failed-red (#fde2e2) palette.
    chip.style.cssText =
      'cursor:grab;font-size:10px;border-radius:4px;padding:1px 4px 1px 6px;margin-top:1px;' +
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' +
      'background:' + (isPast ? PERSONAL_BG_PAST : PERSONAL_BG_FUTURE) + ';' +
      'color:' + (isPast ? PERSONAL_INK_PAST : PERSONAL_INK_FUTURE) + ';' +
      'border-left:3px solid ' + PERSONAL_ACCENT + ';' +
      'opacity:' + (isPast ? '.85' : '1');
    const hh = String(w.getHours()).padStart(2,'0'), mm = String(w.getMinutes()).padStart(2,'0');
    chip.innerHTML =
      BytgonEmoji.html('<span style="display:inline-block;width:6px;height:6px;background:' + PERSONAL_ACCENT + ';border-radius:50%;margin-right:4px;vertical-align:middle"></span>' +
      escapeHTML(hh+':'+mm) + ' ' + escapeHTML('👤 ' + (p.name||'').slice(0,14)));
    chip.onclick = (e) => { e.stopPropagation(); openPersonalEditor(p.id); };
    return chip;
  }

  function overlayPersonalCalendar(body, personal, view){
    for (const cell of body.querySelectorAll('.sch-cell')) {
      const cellIso = cell.getAttribute('data-iso');
      if (!cellIso) continue;
      const cellStart = new Date(cellIso);
      const cellEnd = new Date(cellStart);
      if (view === 'week') cellEnd.setHours(cellEnd.getHours()+1);
      else cellEnd.setDate(cellEnd.getDate()+1);
      for (const p of personal) {
        if (!p || !p.when) continue;
        const w = new Date(p.when);
        if (w >= cellStart && w < cellEnd) {
          cell.appendChild(makePersonalChip(p, w));
        }
      }
    }
  }

  function overlayPersonalList(body, personal){
    const table = body.querySelector('#schListTable');
    let tbody;
    if (!table) {
      // The body might be the empty-state placeholder; replace it with a real table.
      body.innerHTML = '<table style="width:100%;border-collapse:collapse" id="schListTable">' +
        '<thead><tr style="background:var(--panel-2);text-align:left">' +
        '<th style="padding:8px 10px">Tipo</th><th style="padding:8px 10px">Nombre</th><th style="padding:8px 10px">Programación</th><th style="padding:8px 10px">Próxima</th><th style="padding:8px 10px">Estado</th><th></th>' +
        '</tr></thead><tbody></tbody></table>';
      tbody = body.querySelector('tbody');
    } else {
      tbody = table.querySelector('tbody');
    }
    const sorted = [...personal].filter(p => p && p.when).sort((a,b)=> new Date(a.when) - new Date(b.when));
    for (const p of sorted) {
      const w = new Date(p.when);
      const tr = document.createElement('tr');
      tr.dataset.id = p.id;
      tr.dataset.kind = 'personal';
      tr.style.cssText = 'border-top:1px solid var(--border);cursor:pointer';
      const past = w < new Date();
      tr.innerHTML =
        BytgonEmoji.html(`<td style="padding:8px 10px"><span style="display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:2px 8px;border-radius:999px;background:${PERSONAL_BG_FUTURE};color:${PERSONAL_ACCENT};border:1px solid ${PERSONAL_ACCENT}55"><span style="width:6px;height:6px;border-radius:50%;background:${PERSONAL_ACCENT}"></span><svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-user"/></svg> Personal</span></td>` +
        `<td style="padding:8px 10px"><b>${escapeHTML(p.name||'')}</b>${p.notes?`<div style="font-size:11px;color:var(--muted);max-width:340px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHTML(p.notes)}</div>`:''}</td>` +
        `<td style="padding:8px 10px;font-size:12px">Una vez · navegador</td>` +
        `<td style="padding:8px 10px;font-size:12px">${escapeHTML(fmt(p.when))}</td>` +
        `<td style="padding:8px 10px;font-size:12px">${past ? (p.notified?'<span style="color:#27ae60"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-check"/></svg> notificada</span>':'<span style="color:#7f8c8d">vencida</span>') : '<span style="color:'+PERSONAL_ACCENT+'">⏱ pendiente</span>'}</td>` +
        `<td style="padding:8px 10px;text-align:right;white-space:nowrap"><button class="btn btn-ghost pt-edit" title="Editar"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pencil"/></svg></button> <button class="btn btn-ghost pt-del" title="Eliminar" style="color:var(--err)"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-trash-2"/></svg></button></td>`);
      tr.onclick = () => openPersonalEditor(p.id);
      tr.querySelector('.pt-edit').onclick = (e) => { e.stopPropagation(); openPersonalEditor(p.id); };
      tr.querySelector('.pt-del').onclick = (e) => {
        e.stopPropagation();
        if (!confirm('¿Eliminar esta tarea personal?')) return;
        savePersonal(loadPersonal().filter(x => x.id !== p.id));
        _refreshPaint();
      };
      tbody.appendChild(tr);
    }
    // If after filter the result is still empty, show empty hint.
    const totalRows = tbody.querySelectorAll('tr').length;
    if (totalRows === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      empty.textContent = 'No hay tareas para el filtro seleccionado.';
      body.appendChild(empty);
    }
  }

  function wireDragAndDrop(body){
    body.querySelectorAll('.sch-chip').forEach(chip => {
      if (chip._dndWired) return;
      chip._dndWired = true;
      chip.addEventListener('dragstart', (e) => {
        try {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', JSON.stringify({
            id: chip.dataset.id, kind: chip.dataset.kind || 'agent', iso: chip.dataset.iso || ''
          }));
        } catch {}
        chip.style.opacity = '.5';
      });
      chip.addEventListener('dragend', () => { chip.style.opacity = ''; });
    });
    body.querySelectorAll('.sch-cell').forEach(cell => {
      if (cell._dndWired) return;
      cell._dndWired = true;
      cell.addEventListener('dragover', (e) => { e.preventDefault(); try { e.dataTransfer.dropEffect = 'move'; } catch {}; cell.style.outline = '2px dashed #2e86de'; cell.style.outlineOffset = '-2px'; });
      cell.addEventListener('dragleave', () => { cell.style.outline = ''; });
      cell.addEventListener('drop', async (e) => {
        e.preventDefault(); cell.style.outline = '';
        let payload = null;
        try { payload = JSON.parse(e.dataTransfer.getData('text/plain') || 'null'); } catch {}
        if (!payload || !payload.id) return;
        const cellIso = cell.getAttribute('data-iso');
        if (!cellIso) return;
        const cellDate = new Date(cellIso);
        const cellMode = cell.getAttribute('data-mode') || 'week';
        const orig = payload.iso ? new Date(payload.iso) : null;
        let newDate;
        if (cellMode === 'week') {
          newDate = new Date(cellDate);
          if (orig) newDate.setMinutes(orig.getMinutes(), 0, 0);
        } else {
          newDate = new Date(cellDate);
          if (orig) newDate.setHours(orig.getHours(), orig.getMinutes(), 0, 0);
        }
        await moveTask(payload.kind, payload.id, newDate);
      });
    });
  }

  async function moveTask(kind, id, newDate){
    if (kind === 'personal') {
      const list = loadPersonal();
      const t = list.find(x => x.id === id);
      if (!t) return;
      t.when = newDate.toISOString();
      t.notified = false;
      t.updatedAt = new Date().toISOString();
      savePersonal(list);
      _refreshPaint();
      try { window.toast && window.toast('Tarea movida a ' + fmt(t.when)); } catch {}
      return;
    }
    try {
      const fn = window.authedFetch || window.fetch;
      const r = await fn('/api/admin-cron?action=move', {
        method:'POST',
        headers: { 'Content-Type':'application/json' },
        body: JSON.stringify({ id, run_at: newDate.toISOString() })
      });
      if (!r.ok) {
        const txt = await r.text().catch(()=> '');
        throw new Error('HTTP ' + r.status + ' ' + txt.slice(0,200));
      }
      await _agentReload();
      try { window.toast && window.toast('Tarea movida a ' + fmt(newDate)); } catch {}
    } catch (err) {
      try { window.toast && window.toast('No se pudo mover: ' + err.message, 'err'); } catch {}
    }
  }

  /* ---------- Wire up events ------------------------------------------ */
  window.addEventListener('sch:rendered', (e) => {
    try { injectToolbar(e.detail?.root); } catch (err) { console.warn(err); }
  });
  window.addEventListener('sch:painted', (e) => {
    try { applyFilterAndOverlay(e.detail?.body, e.detail?.view); } catch (err) { console.warn(err); }
  });

  // Wrap _schEdit to consume prefill set by "convert to agent task".
  function tryWrap(){
    if (typeof window._schEdit !== 'function') { setTimeout(tryWrap, 100); return; }
    const fn = window._schEdit;
    if (fn.__wrappedExtras) return;
    window._schEdit = function(id){
      const pref = window._schEditPrefill;
      window._schEditPrefill = null;
      const ret = fn.call(this, id);
      if (pref) {
        setTimeout(() => {
          try {
            const root = document.getElementById('schModalRoot');
            if (!root) return;
            const n = root.querySelector('#schf_name');     if (n && pref.name) n.value = pref.name;
            const p = root.querySelector('#schf_prompt');   if (p && pref.prompt) p.value = pref.prompt;
            if (pref.schedule?.kind === 'once' && pref.schedule.run_at) {
              const ra = root.querySelector('#schf_run_at');
              if (ra) ra.value = toLocalInputISO(pref.schedule.run_at);
            }
          } catch {}
        }, 30);
      }
      return ret;
    };
    window._schEdit.__wrappedExtras = true;
  }
  tryWrap();

  // Expose for console debugging
  window.SchedulerExtras = { loadPersonal, savePersonal, openPersonalEditor, openGlobalDefaultsEditor, loadGdef, saveGdef, _refreshPaint };
})();
