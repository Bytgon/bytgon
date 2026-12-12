// /assets/repo-search.js — v38.3
// Floating repo-wide search bar. Works on admin.html (chat panel) and brain.html.
// Calls /api/conv-sync?action=search&q=... (GitHub Code Search), shows matches
// with file path + line + preview, click to open the raw file on GitHub.
//
// Keyboard: Ctrl/Cmd+K to focus.

(function () {
  if (window.__repoSearchInited) return; window.__repoSearchInited = true;

  async function getIdToken() {
    try {
      if (window.firebase?.auth) {
        const u = window.firebase.auth().currentUser;
        if (u) return await u.getIdToken();
      }
    } catch {}
    try { return localStorage.getItem('cl_admin_id_token') || ''; } catch { return ''; }
  }

  const css = `
  #rs-bar { position:fixed; top:14px; right:14px; z-index:99999; width:380px; max-width:calc(100vw - 28px);
    background:#fff; border:1px solid #e5e7eb; border-radius:12px; box-shadow:0 8px 28px rgba(0,0,0,.10);
    font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif; color:#1f2937; transition:all .2s; }
  #rs-bar.collapsed { width:42px; height:42px; overflow:hidden; cursor:pointer; }
  #rs-bar.collapsed #rs-body { display:none; }
  #rs-head { display:flex; align-items:center; gap:8px; padding:8px 10px; border-bottom:1px solid #f1f5f9; }
  #rs-head svg { width:18px; height:18px; color:#FFDA40; }
  #rs-input { flex:1; border:0; outline:none; font:inherit; padding:4px 6px; background:transparent; color:inherit; }
  #rs-close { border:0; background:transparent; cursor:pointer; color:#94a3b8; font-size:18px; }
  #rs-body { max-height:60vh; overflow:auto; padding:6px 0; }
  .rs-row { padding:8px 12px; border-bottom:1px solid #f8fafc; cursor:pointer; }
  .rs-row:hover { background:#fffbe6; }
  .rs-path { color:#0f172a; font-weight:600; font-size:12px; word-break:break-all; }
  .rs-meta { color:#64748b; font-size:11px; margin-top:2px; }
  .rs-prev { color:#334155; font-size:12px; margin-top:4px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
    white-space:pre-wrap; background:#f8fafc; padding:4px 6px; border-radius:6px; }
  .rs-empty { padding:14px; color:#94a3b8; text-align:center; }
  .rs-loading { padding:14px; color:#475569; text-align:center; }
  mark { background:#FFDA40; color:#1f2937; padding:0 2px; border-radius:2px; }
  `;
  const style = document.createElement('style'); BytgonEmoji.setText(style, css); document.head.appendChild(style);

  const bar = document.createElement('div'); bar.id = 'rs-bar';
  bar.innerHTML = `
    <div id="rs-head">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
      <input id="rs-input" placeholder="Buscar en todo el repositorio…  (Ctrl+K)" autocomplete="off" />
      <button id="rs-close" title="Cerrar">×</button>
    </div>
    <div id="rs-body"><div class="rs-empty">Escribe una palabra o frase y pulsa Enter</div></div>
  `;
  document.body.appendChild(bar);

  const input = bar.querySelector('#rs-input');
  const body  = bar.querySelector('#rs-body');
  const close = bar.querySelector('#rs-close');

  function collapse() { bar.classList.add('collapsed'); }
  function expand()   { bar.classList.remove('collapsed'); setTimeout(() => input.focus(), 60); }
  close.onclick = (e) => { e.stopPropagation(); collapse(); };
  bar.addEventListener('click', () => { if (bar.classList.contains('collapsed')) expand(); });

  // Start collapsed
  collapse();

  // Ctrl/Cmd+K
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); expand(); input.select(); }
    if (e.key === 'Escape' && !bar.classList.contains('collapsed')) collapse();
  });

  function escHTML(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function highlight(text, q) {
    const safe = escHTML(text);
    if (!q) return safe;
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return safe.replace(re, m => `<mark>${m}</mark>`);
  }

  let _debounce = null;
  async function run() {
    const q = input.value.trim();
    if (!q || q.length < 2) { body.innerHTML = '<div class="rs-empty">Escribe al menos 2 caracteres</div>'; return; }
    body.innerHTML = '<div class="rs-loading">Buscando en el repositorio…</div>';
    const tok = await getIdToken();
    if (!tok) { body.innerHTML = '<div class="rs-empty">No hay sesión. Inicia sesión como admin.</div>'; return; }
    try {
      const r = await fetch('/api/conv-sync?action=search&q=' + encodeURIComponent(q), {
        headers: { 'Authorization': 'Bearer ' + tok }
      });
      const j = await r.json();
      if (!r.ok) { body.innerHTML = BytgonEmoji.html(`<div class="rs-empty">${escHTML(j.error || 'Error')}</div>`); return; }
      const matches = j.matches || [];
      if (!matches.length) { body.innerHTML = '<div class="rs-empty">Sin coincidencias</div>'; return; }
      body.innerHTML = BytgonEmoji.html(matches.map(m => `
        <div class="rs-row" data-url="${escHTML(m.url || '#')}">
          <div class="rs-path">${highlight(m.path, q)}</div>
          <div class="rs-meta">${m.line ? 'línea ' + m.line + ' · ' : ''}${escHTML(m.repository || '')}</div>
          ${m.preview ? `<div class="rs-prev">${highlight(m.preview, q)}</div>` : ''}
        </div>`).join(''));
      body.querySelectorAll('.rs-row').forEach(r => r.onclick = () => {
        const u = r.dataset.url; if (u && u !== '#') window.open(u, '_blank', 'noopener');
      });
    } catch (e) {
      body.innerHTML = BytgonEmoji.html(`<div class="rs-empty">Error: ${escHTML(e.message)}</div>`);
    }
  }
  input.addEventListener('input', () => { clearTimeout(_debounce); _debounce = setTimeout(run, 350); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(_debounce); run(); } });

  window.RepoSearch = { open: expand, close: collapse, run: () => { expand(); run(); } };
  console.log('[repo-search] ready — Ctrl/Cmd+K to open');
})();
