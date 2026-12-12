// /assets/conv-live.js — v170 «Conversaciones IMPERDIBLES 2» · canal en vivo + indicador de guardado · v184: NUNCA pinta dos veces
//   v184 — (a) los turnos lanzados desde ESTA pestaña (device propio con stream directo) se ignoran en el canal: antes
//   `window.aiBusy` no existía (era un `let` interno) y cada turno propio se pintaba dos veces en Actividad (pregunta,
//   memoria evocada, recetas, respuesta…); (b) la repetición del búfer al conectar solo se aplica a trabajos EN CURSO
//   (los terminados ya están en el hilo); (c) el registro persistido no se vuelca solo encima del reconstruido.
// =====================================================================
// Se carga en admin.html después de conv-sync.js. Hace tres cosas:
//   1) INDICADOR «Guardado en tu VPS hh:mm ✓» en la barra del chat (escucha
//      `bytgon:sync-status` de conv-sync.js). Clic → guardado completo + verificación.
//   2) CANAL EN VIVO: se suscribe a /api/conv-live?action=stream de la conversación
//      activa (fetch en streaming con cabecera Authorization; reconexión con backoff).
//      · `message`  → mensajes nuevos de otro dispositivo → conv-sync los fusiona.
//      · turn_start / assistant_delta / tool_* / done de un turno lanzado en OTRO
//        dispositivo → burbuja «🧠 Bytgon está pensando… (desde 📱 iPhone)» con el
//        texto en vivo, pasos en el registro de actividad, y botón ⏸ Pausar que
//        funciona desde aquí. Al terminar, trae los mensajes persistidos.
//      · presence → «👀 📱 iPhone está viendo esta conversación».
//   3) REGISTRO DE ACTIVIDAD PERSISTENTE: al abrir una conversación, si el panel
//      Logs está vacío, reconstruye los últimos eventos desde el servidor
//      (?action=log). Ajuste «Si cierro todas las pestañas: seguir / pausar».
// Cero dependencias. Español. Todo tolerante a fallos (nunca rompe el chat).
// =====================================================================
(function () {
  const CS = () => window.ConvSync;
  const $ = (s, r) => (r || document).querySelector(s);
  let _es = null, _abort = null, _connId = null, _lastSeq = 0, _backoff = 1000, _stopped = false;
  let _remoteJob = null; // { id, device, deviceName, startedAt, text, tools }
  const _ownJobs = new Set();   // v184 — trabajos de esta pestaña (los pinta el stream directo del chat)
  let _hello = false, _queue = [];   // v184 — repetición del búfer: en espera hasta `hello` (solo se aplican los trabajos en curso)
  const isOwn = (d) => !!(d && d.job && _ownJobs.has(d.job));
  const myDevice = () => (CS() && CS().deviceId && CS().deviceId()) || 'd';
  const myName = () => (CS() && CS().deviceName && CS().deviceName()) || 'Dispositivo';
  const activeId = () => { try { const b = window.AdminChatBridge; if (b && b.getConvId) { const id = b.getConvId(); if (id) return id; } } catch {} return window._activeConvId || null; };
  async function token() { try { if (window.firebase?.auth) { const u = window.firebase.auth().currentUser; if (u) return await u.getIdToken(); } } catch {} try { return localStorage.getItem('cl_admin_id_token') || ''; } catch { return ''; } }
  const fmtTime = (t) => { try { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }); } catch { return ''; } };   // hh:mm (24 h)
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ---------------- estilos ---------------- */
  const css = `
  .cl-save{display:inline-flex;align-items:center;gap:6px;font:12px/1 system-ui,sans-serif;padding:5px 10px;border-radius:999px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.06);color:#cfd6f2;cursor:pointer;white-space:nowrap;max-width:46vw;overflow:hidden;text-overflow:ellipsis}
  .cl-save .dot{width:8px;height:8px;border-radius:50%;background:#94a3b8;flex:none}
  .cl-save.ok .dot{background:#4ade80;box-shadow:0 0 0 3px rgba(74,222,128,.18)}
  .cl-save.saving .dot{background:#FFDA40;animation:clpulse 1s infinite}
  .cl-save.error .dot{background:#ef4444}
  .cl-save.pending .dot{background:#f59e0b}
  @keyframes clpulse{0%,100%{opacity:1}50%{opacity:.35}}
  .cl-remote{margin:10px 12px;padding:12px 14px;border-radius:14px;background:linear-gradient(135deg,rgba(124,77,255,.16),rgba(3,169,244,.12));border:1px solid rgba(124,77,255,.35);color:inherit;font:13px/1.5 system-ui,sans-serif}
  .cl-remote .hd{display:flex;align-items:center;gap:8px;font-weight:700}
  .cl-remote .spin{width:12px;height:12px;border:2px solid rgba(255,255,255,.25);border-top-color:#FFDA40;border-radius:50%;animation:clspin .9s linear infinite;flex:none}
  @keyframes clspin{to{transform:rotate(360deg)}}
  .cl-remote .txt{white-space:pre-wrap;margin-top:6px;opacity:.9;max-height:240px;overflow:auto}
  .cl-remote .tools{margin-top:6px;font-size:12px;opacity:.75}
  .cl-remote .act{margin-top:8px;display:flex;gap:8px}
  .cl-remote button{border:0;border-radius:999px;padding:6px 12px;font-weight:700;cursor:pointer;background:rgba(255,255,255,.12);color:inherit}
  .cl-remote button.pause{background:#ef4444;color:#fff}
  .cl-presence{font:11px/1.3 system-ui,sans-serif;opacity:.75;margin:0 12px 4px;display:flex;gap:8px;flex-wrap:wrap}
  .cl-presence span{padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.08)}
  .cl-la-setting{display:flex;align-items:center;gap:8px;font:12px/1.3 system-ui,sans-serif;padding:6px 10px;opacity:.85}
  `;
  try { const st = document.createElement('style'); BytgonEmoji.setText(st, css); document.head.appendChild(st); } catch {}

  /* ---------------- indicador de guardado ---------------- */
  let _btn = null;
  function ensureIndicator() {
    if (_btn && document.body.contains(_btn)) return _btn;
    const anchor = $('#aiSaveCentral'); if (!anchor || !anchor.parentElement) return null;
    _btn = document.createElement('button'); _btn.type = 'button'; _btn.className = 'cl-save ct-btn'; _btn.id = 'clSaveState';
    _btn.innerHTML = '<span class="dot"></span><span class="lbl">Sincronizando…</span>';
    _btn.title = 'Estado del guardado en tu central (VPS). Clic: guardar y verificar ahora.';
    _btn.onclick = async () => { try { window.saveConversationToCentral ? await window.saveConversationToCentral({ manual: true }) : (CS() && CS().saveFull({ manual: true })); } catch {} };
    anchor.parentElement.insertBefore(_btn, anchor);
    return _btn;
  }
  function paint(st) {
    const b = ensureIndicator(); if (!b) return;
    const lbl = b.querySelector('.lbl');
    b.classList.remove('ok', 'saving', 'error', 'pending');
    const where = st.where === 'github' ? 'GitHub' : 'tu VPS';
    if (st.state === 'saving') { b.classList.add('saving'); BytgonEmoji.setText(lbl, 'Guardando en ' + where + '…'); }
    else if (st.state === 'error') { b.classList.add('error'); BytgonEmoji.setText(lbl, '⚠ Sin guardar' + (st.pending ? ' (' + st.pending + ')' : '') + ' · reintentando'); b.title = BytgonEmoji.text('Último error: ' + (st.error || '') + '. Se reintenta solo; clic para forzar.'); }
    else if (st.pending > 0) { b.classList.add('pending'); BytgonEmoji.setText(lbl, 'Pendiente: ' + st.pending + ' msg'); }
    else if (st.lastOkAt) { b.classList.add('ok'); BytgonEmoji.setText(lbl, 'Guardado en ' + where + ' ' + fmtTime(st.lastOkAt) + ' ✓'); b.title = BytgonEmoji.text('Todo guardado en ' + where + ' a las ' + fmtTime(st.lastOkAt) + (st.count ? ' · ' + st.count + ' mensajes' : '') + (st.fullSaveAt ? ' · copia fiel ' + fmtTime(st.fullSaveAt) : '') + '. Clic: guardar y verificar ahora.'); }
    else { lbl.textContent = 'Sin cambios'; }
  }
  window.addEventListener('bytgon:sync-status', (ev) => paint(ev.detail || {}));
  setInterval(() => { try { const s = CS() && CS().status; if (s) paint(s); } catch {} }, 5000);

  /* ---------------- presencia + burbuja remota ---------------- */
  function streamEl() { return $('#chatStream'); }
  let _presEl = null, _remEl = null;
  function paintPresence(list) {
    const host = streamEl(); if (!host) return;
    const others = (list || []).filter(p => p.device !== myDevice() && p.watching);
    if (!_presEl) { _presEl = document.createElement('div'); _presEl.className = 'cl-presence'; host.parentElement && host.parentElement.insertBefore(_presEl, host); }
    _presEl.innerHTML = BytgonEmoji.html(others.length ? others.map(p => '<span><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-eye"/></svg> ' + esc(p.name || 'otro dispositivo') + ' está viendo esta conversación</span>').join('') : '');
    _presEl.style.display = others.length ? '' : 'none';
  }
  function paintRemote() {
    const host = streamEl(); if (!host) return;
    if (!_remoteJob) { if (_remEl) { _remEl.remove(); _remEl = null; } return; }
    if (!_remEl) { _remEl = document.createElement('div'); _remEl.className = 'cl-remote'; host.appendChild(_remEl); }
    else if (_remEl.parentElement !== host) host.appendChild(_remEl);
    const j = _remoteJob;
    _remEl.innerHTML = BytgonEmoji.html('<div class="hd"><span class="spin"></span><svg class="bgi bgi-t" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-sparkles"/></svg> Bytgon está ' + (j.tools.length ? 'trabajando' : 'pensando') + '… <span style="opacity:.7;font-weight:500">(desde ' + esc(j.deviceName || 'otro dispositivo') + ' · ' + fmtTime(j.startedAt) + ')</span></div>'
      + (j.userText ? '<div style="opacity:.75;margin-top:4px"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-play"/></svg> ' + esc(j.userText.slice(0, 140)) + '</div>' : '')
      + (j.text ? '<div class="txt">' + esc(j.text.slice(-1800)) + '</div>' : '')
      + (j.tools.length ? '<div class="tools"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-wrench"/></svg> ' + j.tools.slice(-6).map(esc).join(' · ') + (j.tools.length > 6 ? ' · +' + (j.tools.length - 6) : '') + '</div>' : '')
      + '<div class="act"><button type="button" class="pause" data-pause><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-pause"/></svg> Pausar desde aquí</button><button type="button" data-logs><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-scroll-text"/></svg> Ver registro</button></div>');
    const pb = _remEl.querySelector('[data-pause]'); if (pb) pb.onclick = async () => { pb.disabled = true; BytgonEmoji.setText(pb, '⏸ Pausando…'); await command('pause', j.id); };
    const lb = _remEl.querySelector('[data-logs]'); if (lb) lb.onclick = () => { try { window.LA && window.LA.open && window.LA.open(); } catch {} };
    try { host.scrollTop = host.scrollHeight; } catch {}
    try { const sub = $('#ctSub'); if (sub) BytgonEmoji.setText(sub, 'Pensando… (desde ' + (j.deviceName || 'otro dispositivo') + ')'); } catch {}
  }
  async function command(cmd, jobId) {
    try {
      const tok = await token(); const id = activeId(); if (!tok || !id) return;
      const r = await fetch('/api/conv-live', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify({ action: cmd, id, job: jobId || undefined, device: myDevice(), device_name: myName() }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { try { window.toast && toast(j.error || 'No se pudo pausar', 'err'); } catch {} }
      else { try { window.toast && toast('⏸ Orden de pausa enviada', 'warn'); } catch {} }
    } catch {}
  }
  window.addEventListener('bytgon:conv-merged', () => { if (_remoteJob) paintRemote(); });

  /* ---------------- registro de actividad: eventos remotos → LA ---------------- */
  function laRemote(ev, d) {
    const LA = window.LA; if (!LA) return;
    try {
      if (ev === 'turn_start') { LA.beginTurn && LA.beginTurn(d.userText || '', { uid: d.job || null, device: d.device || null, deviceName: d.deviceName || 'otro dispositivo', remote: d.device !== myDevice(), ts: d.ts || Date.now() }); }
      else if (ev === 'phase') { LA.phase && LA.phase(d); }
      else if (ev === 'tool_start') { LA.toolStart && LA.toolStart(d); }
      else if (ev === 'tool_end') { LA.toolEnd && LA.toolEnd({ name: d.name, toolCallId: d.toolCallId, args: d.args, result: d.result ?? { preview: d.result_preview, ok: d.ok }, ok: d.ok, ms: d.ms, convo_chars: d.convo_chars }); }
      else if (ev === 'assistant') { LA.assistant && LA.assistant({ text: d.text || '', toolCalls: d.toolCalls || [], ms: d.ms }); }
      else if (ev === 'notice') { LA.notice && LA.notice({ text: d.text || '', detail: d.detail || '' }); }
      else if (ev === 'context') { LA.context && LA.context(d); }
      else if (ev === 'usage') { LA.usage && LA.usage(d); }
      else if (ev === 'provider_error') { LA.error && LA.error(d.error || 'Error del proveedor'); }
      else if (ev === 'done') { LA.endTurn && LA.endTurn(d.ok !== false && !d.stopped, d); }
    } catch {}
  }
  /* al abrir una conversación con el panel Logs vacío: reconstruir desde el servidor */
  async function restoreLog(id) {
    try {
      const body = document.getElementById('laBody'); if (!body) return;
      /* v184: manual (botón «Traer de la central»); el registro local manda y LA funde por uid/toolCallId: nunca duplica */
      const tok = await token(); if (!tok) return;
      const r = await fetch('/api/conv-live?action=log&id=' + encodeURIComponent(id) + '&limit=300', { headers: { 'Authorization': 'Bearer ' + tok } });
      if (!r.ok) return; const j = await r.json(); const evs = (j && j.events) || [];
      if (!evs.length) return;
      let n = 0; for (const e of evs) { if (e.ev === 'assistant_delta' || e.ev === 'assistant_text' || e.ev === 'message' || e.ev === 'presence' || e.ev === 'command') continue; laRemote(e.ev, Object.assign({ job: e.job, ts: e.ts }, e.data || {})); n++; }
      try { window.toast && toast('Registro traído de tu central: ' + n + ' eventos', 'ok'); } catch {}
      return n;
    } catch {}
  }
  /* ajuste «si cierro todas las pestañas» dentro del panel Logs */
  async function ensureLaSetting() {
    try {
      const host = document.getElementById('laBody'); if (!host || document.getElementById('clLaSetting')) return;
      const wrap = document.createElement('label'); wrap.id = 'clLaSetting'; wrap.className = 'cl-la-setting';
      wrap.innerHTML = '<input type="checkbox" id="clPauseNoDev"> Si cierro todas las pestañas, <b>pausar</b> la tarea (si no, sigue sola en el servidor)';
      host.parentElement && host.parentElement.insertBefore(wrap, host);
      const tok = await token(); if (!tok) return;
      const r = await fetch('/api/conv-live?action=settings', { headers: { 'Authorization': 'Bearer ' + tok } }); const j = await r.json().catch(() => ({}));
      const cb = wrap.querySelector('input'); cb.checked = !!(j.settings && j.settings.pause_when_no_devices);
      cb.onchange = async () => { const t = await token(); await fetch('/api/conv-live', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + t }, body: JSON.stringify({ action: 'settings', pause_when_no_devices: cb.checked }) }); try { toast && toast(cb.checked ? 'Al cerrar todas las pestañas, la tarea se pausará.' : 'La tarea seguirá sola aunque cierres todas las pestañas.', 'ok'); } catch {} };
    } catch {}
  }

  /* ---------------- conexión SSE (fetch en streaming) ---------------- */
  async function connect(id) {
    if (_abort) { try { _abort.abort(); } catch {} _abort = null; }
    _connId = id; _lastSeq = 0; _remoteJob = null; _hello = false; _queue = []; paintRemote();
    if (!id) return;
    const loop = async () => {
      if (_stopped || _connId !== id) return;
      const tok = await token(); if (!tok) { setTimeout(loop, 3000); return; }
      const ac = new AbortController(); _abort = ac;
      try {
        const res = await fetch('/api/conv-live?action=stream&id=' + encodeURIComponent(id) + '&since=' + _lastSeq + '&device=' + encodeURIComponent(myDevice()) + '&name=' + encodeURIComponent(myName()), { headers: { 'Authorization': 'Bearer ' + tok, 'Accept': 'text/event-stream' }, signal: ac.signal });
        if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
        _backoff = 1000;
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
        while (true) {
          const { done, value } = await reader.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf('\n\n')) !== -1) {
            const raw = buf.slice(0, i); buf = buf.slice(i + 2);
            if (!raw.trim() || raw.startsWith(':')) continue;
            let ev = 'message', data = '';
            for (const line of raw.split('\n')) { if (line.startsWith('event:')) ev = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
            let d = {}; try { d = data ? JSON.parse(data) : {}; } catch {}
            if (typeof d.seq === 'number' && d.seq > _lastSeq) _lastSeq = d.seq;
            handle(ev, d);
          }
        }
      } catch (e) { if (ac.signal.aborted) return; }
      if (_connId === id && !_stopped) { setTimeout(loop, _backoff); _backoff = Math.min(30000, _backoff * 2); }
    };
    loop();
  }
  const isMine = (d) => d && d.device && d.device === myDevice();
  function handle(ev, d) {
    /* v184 — (1) trabajos de ESTA pestaña: los pinta el stream directo; aquí se ignoran siempre */
    if (ev === 'turn_start' && d && d.device && d.device === myDevice() && window.aiBusy) { if (d.job) _ownJobs.add(d.job); return; }
    if (isOwn(d)) return;
    /* v184 — (2) repetición del búfer al conectar: se guarda hasta `hello` y solo se aplica lo que sigue EN CURSO */
    if (!_hello && ev !== 'hello') { if (ev !== 'presence' && ev !== 'message') _queue.push([ev, d]); return; }
    if (ev === 'hello') {
      _hello = true; const runningIds = new Set((d.jobs || []).map(j => j.id)); const q = _queue; _queue = [];
      for (const [qe, qd] of q) { if (qd && qd.job && runningIds.has(qd.job)) handle(qe, qd); }
      paintPresence(d.presence); const running = (d.jobs || []).find(j => j.device !== myDevice()) || (d.jobs || []).find(j => !_ownJobs.has(j.id));   /* v204 · Motor 2 */ if (running && !(window.aiBusy) && !(_remoteJob && _remoteJob.id === running.id)) { _remoteJob = { id: running.id, device: running.device, deviceName: running.deviceName, startedAt: running.startedAt, userText: running.userText, text: '', tools: [] }; paintRemote(); } return; }
    if (ev === 'presence') { paintPresence(d.list); return; }
    if (ev === 'message') { if (d.from && d.from === myDevice()) return; try { window.dispatchEvent(new CustomEvent('bytgon:live-message', { detail: { id: _connId, messages: d.messages || [] } })); } catch {} return; }
    if (ev === 'resync') { try { CS() && CS().pullRemote(); } catch {} return; }
    // eventos de turno: los de esta pestaña ya se filtraron arriba (salvo que se haya recargado: entonces aiBusy es false y se pintan como remotos, una sola vez)
    const mineLive = false;
    if (ev === 'turn_start') { _remoteJob = { id: d.job, device: d.device, deviceName: d.deviceName, startedAt: d.ts || Date.now(), userText: d.userText, text: '', tools: [] }; paintRemote(); laRemote(ev, d); return; }
    if (!_remoteJob || (d.job && _remoteJob.id && d.job !== _remoteJob.id)) { if (ev === 'done' && !mineLive) { try { CS() && CS().pullRemote(); } catch {} } return; }
    if (mineLive) return;
    if (ev === 'assistant_delta') { _remoteJob.text += d.text || ''; paintRemote(); return; }
    if (ev === 'assistant_text') { if (d.text && !_remoteJob.text.endsWith(d.text)) _remoteJob.text = d.text; paintRemote(); return; }
    if (ev === 'assistant') { if (d.text) _remoteJob.text = d.text; paintRemote(); laRemote(ev, d); return; }
    if (ev === 'tool_start') { _remoteJob.tools.push(d.name || 'tool'); paintRemote(); laRemote(ev, d); return; }
    if (ev === 'tool_end' || ev === 'notice' || ev === 'provider_error' || ev === 'phase') { laRemote(ev, d); if (ev === 'tool_end') paintRemote(); return; }
    if (ev === 'command') { try { toast && toast('⏸ Pausa pedida desde ' + (d.by || 'otro dispositivo'), 'warn'); } catch {} return; }
    if (ev === 'done') {
      laRemote(ev, d); _remoteJob = null; paintRemote();
      try { const sub = $('#ctSub'); if (sub) BytgonEmoji.setText(sub, d.stopped ? '⏸ Pausado' : 'Listo'); } catch {}
      try { CS() && CS().pullRemote(); } catch {}
      try { window.Dragon && Dragon.setState && Dragon.setState('idle'); } catch {}
      return;
    }
  }

  /* ---------------- ciclo de vida ---------------- */
  let _lastId = null;
  setInterval(() => { const id = activeId(); if (id !== _lastId) { _lastId = id; connect(id); } ensureIndicator(); ensureLaSetting(); if (_remoteJob && (!_remEl || !_remEl.isConnected)) paintRemote();   /* v204 · Motor 2: la burbuja sobrevive a un repintado del chat */ }, 800);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && _connId && !_abort) connect(_connId); });
  /* v204 · Motor 2 — ADOPTAR una tarea que sigue viva en el servidor: se usa cuando a esta pestaña se le corta su conexión directa con el
     turno (móvil que bloquea la pantalla, wifi que cae, proxy que cierra) o cuando el servidor ha entregado el mensaje a una tarea ya en curso.
     Devuelve true si la tarea existe y queda seguida en vivo (burbuja, pasos, botón Pausar); al terminar se traen los mensajes guardados. */
  async function adopt(uid, info) {
    try {
      const id = _connId || activeId(); if (!id) return false;
      const tok = await token(); if (!tok) return false;
      const r = await fetch('/api/conv-live?action=status&id=' + encodeURIComponent(id), { headers: { 'Authorization': 'Bearer ' + tok } });
      const j = await r.json().catch(() => ({})); const jobs = (j && j.jobs) || [];
      const job = uid ? jobs.find((x) => x.id === String(uid)) : jobs[0];
      if (!job) return false;
      _ownJobs.delete(job.id);
      const keep = _remoteJob && _remoteJob.id === job.id ? _remoteJob : null;
      _remoteJob = { id: job.id, device: job.device, deviceName: job.device === myDevice() ? 'este dispositivo' : job.deviceName, startedAt: job.startedAt || Date.now(), userText: (info && info.userText) || job.userText || '', text: (keep && keep.text) || (info && info.text) || '', tools: (keep && keep.tools) || [] };
      paintRemote();
      if (_connId !== id) connect(id);
      return true;
    } catch { return false; }
  }
  window.ConvLive = { connect, command, restoreLog, adopt, repaint: () => { try { paintRemote(); } catch {} }, ownJob: (uid) => { if (uid) _ownJobs.add(String(uid)); }, get job() { return _remoteJob; }, get lastSeq() { return _lastSeq; } };
})();
