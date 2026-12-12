const fields = ['apiBase','apiPath','authToken','companionToken','provider','model','conversationId','maxRounds'];

function refresh() {
  chrome.runtime.sendMessage({ type: 'get-config' }, (cfg = {}) => {
    fields.forEach(f => { const el = document.getElementById(f); if (el && cfg[f] != null) el.value = cfg[f]; });
    const auto = document.getElementById('autoRunAdminTasks');
    if (auto) auto.checked = cfg.autoRunAdminTasks !== false;
    const s = document.getElementById('status');
    const paired = !!(cfg.apiBase && (cfg.companionToken || cfg.authToken));
    if (paired) {
      s.className = 'status ok';
      s.innerHTML = '✅ Emparejado con <b>' + cfg.apiBase.replace(/^https?:\/\//,'') + '</b>' +
                    (cfg.companionToken ? ' (token automático)' : ' (Firebase token)');
    } else {
      s.className = 'status no';
      s.innerHTML = '⚠️ Aún sin emparejar. Abre tu panel admin de Bytgon en una pestaña — el emparejamiento se hará solo.';
    }
  });
}
refresh();

/* v2.1 (Bytgon 224) · emparejar es decisión de la persona: una página lo pide, aquí se acepta o no */
function refreshPending() {
  chrome.storage.local.get('pendingPair', (st) => {
    const p = st && st.pendingPair, box = document.getElementById('pend'); if (!box) return;
    if (!p || !p.origin) { box.hidden = true; return; }
    box.hidden = false;
    document.getElementById('pendOrigin').textContent = String(p.origin).replace(/^https?:\/\//, '');
    document.getElementById('pendWas').textContent = p.was ? ' (ahora mismo lo está con ' + String(p.was).replace(/^https?:\/\//, '') + ')' : '';
  });
}
function decidePending(type) { chrome.runtime.sendMessage({ type }, () => { void chrome.runtime.lastError; refreshPending(); refresh(); }); }
{ const y = document.getElementById('pendYes'), n = document.getElementById('pendNo'); if (y) y.onclick = () => decidePending('pair-accept'); if (n) n.onclick = () => decidePending('pair-reject'); }
refreshPending();

document.getElementById('save').onclick = () => {
  const cfg = {};
  fields.forEach(f => { const el = document.getElementById(f); if (el) cfg[f] = el.value.trim(); });
  const auto = document.getElementById('autoRunAdminTasks');
  if (auto) cfg.autoRunAdminTasks = auto.checked;
  chrome.runtime.sendMessage({ type: 'set-config', cfg }, () => {
    document.getElementById('ok').textContent = '✓ Guardado';
    setTimeout(() => { document.getElementById('ok').textContent = ''; refresh(); }, 1200);
  });
};
