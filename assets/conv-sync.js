// /assets/conv-sync.js — v170 «Conversaciones IMPERDIBLES 2» (base v55 / v48.1 / v46.7)
// =====================================================================
// Capa de sincronización del chat admin. Qué cambia respecto a v55 y POR QUÉ
// se perdían mensajes:
//   ★ SIN `keepalive` en las subidas normales. `fetch(...,{keepalive:true})`
//     tiene un tope de 64 KiB de cuerpo: por encima el navegador lanza
//     «TypeError: Failed to fetch» ANTES de salir a la red. Las subidas de
//     hilos largos fallaban en silencio una y otra vez (y el botón 💾 con
//     «Failed to fetch»). Ahora: lotes pequeños (≤ 160 KB / ≤ 24 mensajes),
//     sin keepalive; keepalive/beacon SOLO para el último lote diminuto al
//     cerrar la pestaña.
//   ★ REINTENTOS con backoff (1 s → 30 s) ante red/5xx/413 (con 413 el lote se
//     parte por la mitad), y COLA persistente: lo no confirmado se resube al
//     abrir cualquier pestaña (libro mayor v48.1 con hash de contenido).
//   ★ INDICADOR: emite `bytgon:sync-status` {state, lastOkAt, pending, error}
//     para que el panel muestre «Guardado en tu VPS hh:mm ✓» de verdad (el
//     servidor confirma con count/last_seq/hash; se comprueba con ?action=state).
//   ★ TIEMPO REAL: los mensajes de otros dispositivos llegan por el canal en
//     vivo (assets/conv-live.js → evento `bytgon:live-message`), con el pull
//     de 4 s solo como respaldo; el índice cross-device y la píldora
//     «Continuar donde lo dejaste» siguen igual.
//   ★ NUNCA el token en la URL: el cierre usa fetch keepalive con cabecera
//     Authorization (cuerpo diminuto), no sendBeacon con ?t=.
// API pública (window.ConvSync): flush, push, pushFor, pullRemote, mergeInto,
// bootstrap, syncIndex, noteActive, loadRemote, markPushed, tombstone,
// remoteIndex, status, deviceId, deviceName, saveFull(opts), verify(), ordenar(lista) [v265].
// =====================================================================
(function () {
  const LS_ATT = 'cl_pending_attachments_v1';
  const LEDGER_PREFIX_V2 = 'cl_conv_pushed_v2:';
  const LEDGER_PREFIX = 'cl_conv_pushed_v3:';
  const PILL_DISMISS = 'cl_conv_pill_dismiss_v1';
  const TOMB_PREFIX = 'cl_conv_tomb_v1:';
  const DEV_KEY = 'cl_device_id_v1';
  const PUSH_DEBOUNCE_MS = 350;
  const PULL_MS = 4000;
  /* v217 · SONDEO QUE SE CALMA. La conversación se preguntaba al servidor cada 4 s mientras la pestaña estuviera a la vista, hubiera
     o no actividad (unas 900 peticiones por hora con el panel quieto), aunque los mensajes de otros dispositivos ya llegan por el
     canal en vivo. Ahora se pregunta cada 4 s solo mientras pasa algo (un mensaje, una respuesta escribiéndose, un cambio que llega,
     volver a la pestaña) y durante el minuto y medio siguiente; después, cada 20 s. Lo que despierta el ritmo rápido lo hace al
     momento, sin esperar al siguiente turno lento. */
  const PULL_IDLE_MS = 20000, PULL_HOT_MS = 90000;
  const INDEX_MS = 25_000;
  const BATCH_MSGS = 24;
  const BATCH_BYTES = 160_000;
  const TINY_BYTES = 56_000;            // cuerpo máximo para keepalive (tope real: 64 KiB)
  let BC = null;
  try { if ('BroadcastChannel' in window) BC = new BroadcastChannel('bytgon-conv'); } catch {}

  /* ================= identidad del dispositivo ================= */
  function deviceId() {
    try { let d = localStorage.getItem(DEV_KEY); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem(DEV_KEY, d); } return d; } catch { return 'd-anon'; }
  }
  function deviceName() {
    try {
      const ua = navigator.userAgent || '';
      const os = /iPhone|iPad/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Dispositivo';
      const kind = /Mobi|Android|iPhone/.test(ua) ? '📱' : '💻';
      let custom = ''; try { custom = localStorage.getItem('cl_device_name_v1') || ''; } catch {}
      return custom || (kind + ' ' + os);
    } catch { return 'Dispositivo'; }
  }

  /* ================= token ================= */
  let _lastTok = '';
  async function getIdToken() {
    try {
      if (window.firebase?.auth) {
        const u = window.firebase.auth().currentUser;
        if (u) { _lastTok = await u.getIdToken(); try { localStorage.setItem('cl_admin_id_token', _lastTok); } catch {} return _lastTok; }
      }
    } catch {}
    try { _lastTok = localStorage.getItem('cl_admin_id_token') || _lastTok; } catch {}
    return _lastTok;
  }
  async function authed(url, init = {}, { tiny = false } = {}) {
    const tok = await getIdToken(); if (!tok) throw Object.assign(new Error('sin sesión'), { code: 'no-token' });
    const headers = { ...(init.headers || {}), 'Authorization': 'Bearer ' + tok };
    return fetch(url, { ...init, headers, ...(tiny ? { keepalive: true } : {}) });
  }

  /* ================= estado del chat ================= */
  function bridge() { return window.AdminChatBridge || null; }
  function activeId() {
    try { const b = bridge(); if (b && typeof b.getConvId === 'function') { const id = b.getConvId(); if (id) return id; } } catch {}
    try { return window._activeConvId || null; } catch { return null; }
  }
  function history() {
    try { const b = bridge(); if (b && typeof b.getHistory === 'function') { const h = b.getHistory(); if (Array.isArray(h)) return h; } } catch {}
    try { return Array.isArray(window.aiHistory) ? window.aiHistory : []; } catch { return []; }
  }
  function messagesFor(id) {
    if (id && id === activeId()) return history();
    try { if (typeof window.loadMessagesFor === 'function') { const m = window.loadMessagesFor(id); if (Array.isArray(m)) return m; } } catch {}
    return [];
  }

  /* ================= ids / hashes / merge ================= */
  function msgKey(m) {
    if (m && m.mid) return String(m.mid);
    const c = String((m && m.content) || '');
    let h = 0; for (let i = 0; i < Math.min(c.length, 240); i++) { h = ((h << 5) - h + c.charCodeAt(i)) | 0; }
    return (m?.role || '?') + ':' + (m?.ts || 0) + ':' + h;
  }
  function ensureMid(m) { if (m && !m.mid) { try { m.mid = 'm' + (m.ts || Date.now()).toString(36) + Math.random().toString(36).slice(2, 8); } catch {} } return m; }
  function msgHash(m) {
    const c = String((m && m.content) || '');
    let h = 0; const tail = c.slice(-160);
    for (let i = 0; i < tail.length; i++) h = ((h << 5) - h + tail.charCodeAt(i)) | 0;
    return c.length + ':' + h + ':' + ((m && m.tool_count) || 0) + (m && m.stopped ? ':s' : '') + (m && m.error ? ':e' : '');
  }
  function betterMsg(inc, cur) {
    const a = String(inc?.content || '').length, b = String(cur?.content || '').length;
    if (a > b) return true; if (a < b) return false;
    if ((inc?.tool_count || 0) > (cur?.tool_count || 0)) return true;
    if (inc?.stopped && !cur?.stopped) return true;
    return false;
  }
  /* v265 — DENTRO DE UN TURNO, EL ORDEN ES EL DE SUS PASOS. Los mensajes de un turno llevan «mid» = <turno>.<k> (k = 0, 1, 2…), igual en el
     navegador y en el servidor, pero cada lado les pone SU hora: el servidor fecha todos los pasos al cerrar el turno, y la respuesta final
     que se queda es la del navegador (trae el recuento de herramientas), fechada un instante ANTES. Al ordenar por hora, la respuesta final
     quedaba DELANTE de sus propios pasos y comentarios (en la central: 101 de 255 turnos guardados). Aquí las horas de un turno se alinean
     con la de su ÚLTIMO mensaje (la respuesta: la fecha el mismo reloj que los mensajes del usuario), una milésima por paso hacia atrás. */
  function turnPart(m) { const mid = m && m.mid ? String(m.mid) : ''; const i = mid.lastIndexOf('.'); if (i <= 0) return null; const t = mid.slice(i + 1); if (!/^\d{1,6}$/.test(t)) return null; return [mid.slice(0, i), Number(t)]; }
  function alignTurns(list) {
    let changed = false; const g = new Map();
    for (const m of (list || [])) { const p = m && typeof m === 'object' ? turnPart(m) : null; if (!p) continue; let a = g.get(p[0]); if (!a) g.set(p[0], a = []); a.push([p[1], m]); }
    for (const a of g.values()) {
      if (a.length < 2) continue;
      let top = a[0]; for (const x of a) if (x[0] > top[0]) top = x;
      const base = Number(top[1].ts) || 0; if (!base) continue;
      for (const [k, m] of a) { const want = base - (top[0] - k); if (m.ts !== want) { m.ts = want; changed = true; } }
    }
    return changed;
  }
  /* para el panel: alinea y reordena EN SITIO una conversación ya cargada; dice si ha cambiado algo */
  function ordenar(list) { try { if (!Array.isArray(list) || list.length < 2 || !alignTurns(list)) return false; list.sort((a, b) => ((a?.ts || 0) - (b?.ts || 0)) || ((a?.seq || 0) - (b?.seq || 0))); return true; } catch { return false; } }
  function mergeUnion(base, extra, cap = 800) {
    const out = (base || []).slice();
    const idx = new Map(out.map((m, i) => [msgKey(m), i]));
    for (const m of (extra || [])) {
      const k = msgKey(m);
      if (idx.has(k)) { const i = idx.get(k); if (betterMsg(m, out[i])) out[i] = { ...m, seq: out[i].seq ?? m.seq }; continue; }
      idx.set(k, out.length); out.push(m);
    }
    alignTurns(out);   /* v265 */
    out.sort((a, b) => ((a?.ts || 0) - (b?.ts || 0)) || ((a?.seq || 0) - (b?.seq || 0)));
    return out.slice(-cap);
  }
  /* v187 — copia sin binario a cualquier profundidad: data URLs / base64 largas → nota; cadenas > 60k recortadas */
  function isBinStr(v) { if (typeof v !== 'string' || v.length < 512) return false; if (/^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(;[^,]*)?;base64,/i.test(v)) return true; var h = v.slice(0, 2048).replace(/\s+/g, ''); return h.length >= 1000 && /^[A-Za-z0-9+/]+={0,2}$/.test(h); }
  function slimDeep(v, d, hard) {
    if (v == null) return v;
    if (typeof v === 'string') { if (isBinStr(v)) return '[binario omitido al guardar: ' + Math.round(v.length * 0.75 / 1024) + ' KB]'; var cap = hard ? 4000 : 60000; return v.length > cap ? v.slice(0, cap) + '… [' + (v.length - cap) + ' caracteres omitidos]' : v; }
    if (typeof v !== 'object') return v; if (d > 8) return '[…]';
    if (Array.isArray(v)) return v.slice(0, hard ? 40 : 400).map(function (x) { return slimDeep(x, d + 1, hard); });
    var out = {}; for (var k in v) { if (!Object.prototype.hasOwnProperty.call(v, k)) continue; var x = v[k]; if (/^(base64|data_url|_image_data_url|partials|thumb|b64_json|image_base64|audio_base64|stdout_base64)$/.test(k) && (typeof x === 'string' ? x.length > 1000 : Array.isArray(x))) { out[k] = '[' + k + ' omitido al guardar]'; continue; } out[k] = slimDeep(x, d + 1, hard); }
    return out;
  }
  function slimMsg(m) {
    const o = { role: m.role, ts: m.ts, mid: m.mid, name: m.name, turn_id: m.turn_id };
    if (m.content) o.content = String(m.content).slice(0, 50_000);
    if (m.error) o.error = m.error;
    if (m.tool_calls) o.tool_calls = m.tool_calls;
    if (m.tool_call_id) o.tool_call_id = m.tool_call_id;
    if (m.args) o.args = m.args;
    if (typeof m.tool_count === 'number') o.tool_count = m.tool_count;
    if (m.tool_turn_id != null) o.tool_turn_id = m.tool_turn_id;
    if (m.stopped) o.stopped = true;
    if (m.result) o.result = slimDeep(m.result, 0);   /* v187 · sin binario en NINGÚN nivel (images[].data_url, partials, thumb…): un turno con imágenes ya no supera el tope del guardado */
    if (m.attachments) o.attachments = m.attachments.map(a => ({ kind: a.kind, name: a.name, mime: a.mime, size: a.size, media_id: a.media_id }));
    return o;
  }

  /* ================= libro mayor (key → hash) + lápidas ================= */
  const _ledgers = new Map();
  function ledgerFor(id) {
    if (!id) return new Map();
    if (_ledgers.has(id)) return _ledgers.get(id);
    const map = new Map();
    try {
      const raw = localStorage.getItem(LEDGER_PREFIX + id);
      if (raw) { const arr = JSON.parse(raw); if (Array.isArray(arr)) for (const it of arr) { if (Array.isArray(it)) map.set(String(it[0]), String(it[1] ?? '')); else if (typeof it === 'string') map.set(it, ''); } }
      else { const old = localStorage.getItem(LEDGER_PREFIX_V2 + id); if (old) { const arr = JSON.parse(old); if (Array.isArray(arr)) for (const k of arr) map.set(String(k), ''); } }
    } catch {}
    _ledgers.set(id, map);
    return map;
  }
  const _ledgerSaveTimers = new Map();
  function _writeLedgerNow(id) { try { const map = _ledgers.get(id); if (!map) return; localStorage.setItem(LEDGER_PREFIX + id, JSON.stringify([...map.entries()].slice(-800))); } catch {} }
  function persistLedger(id, { now = false } = {}) {
    if (!id) return;
    if (now) { const t = _ledgerSaveTimers.get(id); if (t) { clearTimeout(t); _ledgerSaveTimers.delete(id); } _writeLedgerNow(id); return; }
    if (_ledgerSaveTimers.has(id)) return;
    _ledgerSaveTimers.set(id, setTimeout(() => { _ledgerSaveTimers.delete(id); _writeLedgerNow(id); }, 400));
  }
  function markPushed(id, msgs, { now = false } = {}) { if (!id || !msgs?.length) return; const map = ledgerFor(id); for (const m of msgs) map.set(msgKey(m), msgHash(m)); persistLedger(id, { now }); }
  const _tombs = new Map();
  function tombsFor(id) {
    if (!id) return new Set();
    if (_tombs.has(id)) return _tombs.get(id);
    let set = new Set();
    try { const raw = localStorage.getItem(TOMB_PREFIX + id); if (raw) { const a = JSON.parse(raw); if (Array.isArray(a)) set = new Set(a); } } catch {}
    _tombs.set(id, set); return set;
  }
  function tombstone(id, msgOrKey) {
    if (!id || !msgOrKey) return;
    const k = typeof msgOrKey === 'string' ? msgOrKey : msgKey(msgOrKey);
    const set = tombsFor(id); set.add(k);
    try { localStorage.setItem(TOMB_PREFIX + id, JSON.stringify([...set].slice(-120))); } catch {}
    const led = ledgerFor(id); led.set(k, 'tomb'); persistLedger(id, { now: true });
  }
  function freshOf(id, source) {
    const map = ledgerFor(id), tombs = tombsFor(id), fresh = [];
    for (const m of (source || [])) { ensureMid(m); const k = msgKey(m); if (tombs.has(k)) continue; if (map.has(k) && map.get(k) === msgHash(m)) continue; fresh.push(m); }
    return fresh;
  }
  function gcLedgers() {
    try {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && (k.startsWith(LEDGER_PREFIX) || k.startsWith(TOMB_PREFIX))) keys.push(k); }
      if (keys.length <= 80) return;
      keys.sort();
      for (const k of keys.slice(0, keys.length - 80)) { try { localStorage.removeItem(k); } catch {} }
    } catch {}
  }

  /* ================= estado del guardado (indicador) ================= */
  const status = { state: 'idle', lastOkAt: 0, pending: 0, error: '', count: 0, last_seq: 0, where: '', verifiedAt: 0, verifiedOk: null };
  function setStatus(patch) {
    Object.assign(status, patch);
    try { window.dispatchEvent(new CustomEvent('bytgon:sync-status', { detail: { ...status, id: activeId() } })); } catch {}
  }
  function recountPending() { try { const id = activeId(); status.pending = id ? freshOf(id, history()).length : 0; } catch {} return status.pending; }

  /* ================= PUSH por lotes con reintentos ================= */
  const _inflightPush = new Set();
  const _backoff = new Map(); // id -> { until, ms }
  function batches(msgs) {
    const out = []; let cur = [], bytes = 0;
    for (const m of msgs) {
      const s = JSON.stringify(m); const len = s.length;
      if (cur.length && (cur.length >= BATCH_MSGS || bytes + len > BATCH_BYTES)) { out.push(cur); cur = []; bytes = 0; }
      cur.push(m); bytes += len;
    }
    if (cur.length) out.push(cur);
    return out;
  }
  async function pushFor(id, msgs, reason) {
    if (!id) return 0;
    const source = Array.isArray(msgs) ? msgs : messagesFor(id);
    if (!source.length) return 0;
    const fresh = freshOf(id, source);
    if (!fresh.length) { if (id === activeId()) setStatus({ pending: 0 }); return 0; }
    try { if (BC) BC.postMessage({ id, messages: fresh.slice(-40).map(slimMsg) }); } catch {}
    const bo = _backoff.get(id); if (bo && Date.now() < bo.until) { setTimeout(() => pushFor(id, null, reason), bo.until - Date.now() + 50); return 0; }
    if (_inflightPush.has(id)) { setTimeout(() => pushFor(id, null, reason), 600); return 0; }
    _inflightPush.add(id);
    if (id === activeId()) setStatus({ state: 'saving', pending: fresh.length, error: '' });
    let sent = 0;
    try {
      const tok = await getIdToken(); if (!tok) { setStatus({ state: 'error', error: 'sin sesión' }); return 0; }
      const items = fresh.slice(-240).map((m) => ({ m, h: msgHash(m) }));
      let lots = batches(items.map(x => slimMsg(x.m)));
      let li = 0;
      while (li < lots.length) {
        const lot = lots[li];
        const body = JSON.stringify({ action: 'append', id, messages: lot, meta: { reason: reason || 'push', client: 'admin v170', device: deviceId(), device_name: deviceName() } });
        let r;
        try { r = await fetch('/api/conv-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body }); }
        catch (e) { throw Object.assign(new Error('red: ' + (e && e.message || e)), { code: 'network' }); }
        if (r.status === 413 && lot.length > 1) { // partir el lote y seguir
          const half = Math.ceil(lot.length / 2);
          lots.splice(li, 1, lot.slice(0, half), lot.slice(half)); continue;
        }
        if (r.status === 413 && lot.length === 1 && !lot[0]._hard) {   /* v187 · un solo mensaje demasiado grande: se guarda su versión dura (texto recortado) en vez de fallar */
          const m0 = lot[0]; const hard = { ...m0, _hard: true }; if (hard.result) hard.result = slimDeep(hard.result, 0, true); if (typeof hard.content === 'string' && hard.content.length > 20000) hard.content = hard.content.slice(0, 20000) + '… [recortado al guardar]'; if (hard.args) hard.args = slimDeep(hard.args, 0, true);
          lots.splice(li, 1, [hard]); continue;
        }
        if (r.status === 401) { setStatus({ state: 'error', error: 'sesión caducada' }); return sent; }
        if (!r.ok) { let msg = 'HTTP ' + r.status; try { const j = await r.json(); if (j && j.error) msg = j.error; } catch {} throw Object.assign(new Error(msg), { code: 'http', status: r.status }); }
        let j = null; try { j = await r.json(); } catch {}
        const map = ledgerFor(id);
        const sentKeys = new Set(lot.map(m => msgKey(m)));
        for (const x of items) if (sentKeys.has(msgKey(x.m))) map.set(msgKey(x.m), x.h);
        persistLedger(id, { now: true });
        sent += lot.length; li++;
        if (j && typeof j.message_count === 'number') { status.count = j.message_count; status.last_seq = j.last_seq || status.last_seq; status.where = j.where || status.where; }
      }
      _backoff.delete(id);
      _lastServerTouch = Date.now();
      if (id === activeId()) setStatus({ state: 'ok', lastOkAt: Date.now(), pending: recountPending(), error: '' });
      return sent;
    } catch (e) {
      const prev = _backoff.get(id); const ms = Math.min(30_000, prev ? prev.ms * 2 : 1000);
      _backoff.set(id, { until: Date.now() + ms, ms });
      console.warn('[conv-sync] push failed (reintento en ' + ms + ' ms):', e && e.message);
      if (id === activeId()) setStatus({ state: 'error', error: String(e && e.message || e), pending: recountPending() });
      setTimeout(() => pushFor(id, null, reason), ms + 50);
      return sent;
    } finally { _inflightPush.delete(id); }
  }
  let _pushTimer = null;
  function schedulePush(reason) { if (_pushTimer) return; _pushTimer = setTimeout(() => { _pushTimer = null; pushFor(activeId(), null, reason); }, PUSH_DEBOUNCE_MS); }

  /* Cierre de pestaña: SOLO un lote diminuto con keepalive (cabecera Authorization, sin token en URL). */
  function beaconPending() {
    try {
      const id = activeId(); if (!id || !_lastTok) return;
      const fresh = freshOf(id, history()); if (!fresh.length) return;
      const msgs = []; let bytes = 0;
      for (const m of fresh.slice(-12)) { const s = slimMsg(m); const l = JSON.stringify(s).length; if (bytes + l > TINY_BYTES) break; msgs.push(s); bytes += l; }
      if (!msgs.length) return;
      const body = JSON.stringify({ action: 'append', id, messages: msgs, meta: { reason: 'beacon', client: 'admin v170', device: deviceId() } });
      fetch('/api/conv-sync', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + _lastTok }, body }).catch(() => {});
    } catch {}
  }

  /* ================= VERIFICACIÓN con el servidor (hash) ================= */
  async function verify(id) {
    id = id || activeId(); if (!id) return null;
    try {
      const r = await authed('/api/conv-sync?action=state&id=' + encodeURIComponent(id));
      if (!r.ok) return null;
      const st = await r.json();
      const pending = freshOf(id, history()).length;
      const ok = st.found && pending === 0;
      if (id === activeId()) setStatus({ verifiedAt: Date.now(), verifiedOk: ok, count: st.count || 0, last_seq: st.last_seq || 0, where: st.where || status.where, pending, ...(ok ? { state: 'ok', lastOkAt: st.updatedAt || Date.now(), error: '' } : {}) });
      return { ...st, pending, ok };
    } catch { return null; }
  }

  /* ================= 💾 guardado completo (manual / dragón dormido) ================= */
  async function saveFull({ manual = false, la_log = null, summary = '' } = {}) {
    const id = activeId(); if (!id) return { ok: false, error: 'sin conversación' };
    const all = history().map(m => slimMsg(m));
    if (!all.length) return { ok: false, error: 'vacía' };
    if (id === activeId()) setStatus({ state: 'saving', error: '' });
    try {
      // 1) TODO el hilo por lotes (idempotente: el servidor solo cambia lo que mejora)
      const tok = await getIdToken(); if (!tok) throw new Error('sin sesión');
      for (const lot of batches(all)) {
        const r = await fetch('/api/conv-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify({ action: 'append', id, messages: lot, meta: { reason: manual ? 'save-full' : 'idle-sleep', client: 'admin v170', device: deviceId() } }) });
        if (!r.ok) { let msg = 'HTTP ' + r.status; try { const j = await r.json(); if (j && j.error) msg = j.error; } catch {} throw new Error(msg); }
      }
      markPushed(id, history(), { now: true });
      // 2) marca de copia fiel (+ logs si caben)
      let laStr = ''; try { laStr = la_log ? JSON.stringify(la_log) : ''; } catch {}
      const r2 = await fetch('/api/conv-sync', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify({ action: 'save-full', id, messages: [], summary, la_log: laStr && laStr.length < 1_500_000 ? la_log : undefined, meta: { saved_from: 'admin v170', manual: !!manual, device: deviceId() } }) });
      const j = await r2.json().catch(() => ({}));
      if (!r2.ok || !j.ok) throw new Error(j.error || ('HTTP ' + r2.status));
      setStatus({ state: 'ok', lastOkAt: Date.now(), pending: 0, error: '', count: j.message_count || all.length, last_seq: j.last_seq || status.last_seq, where: j.where || status.where, verifiedAt: Date.now(), verifiedOk: true, fullSaveAt: j.full_save_at || Date.now() });
      return { ok: true, ...j };
    } catch (e) {
      setStatus({ state: 'error', error: String(e && e.message || e), pending: recountPending() });
      return { ok: false, error: String(e && e.message || e) };
    }
  }

  /* ================= PULL (respaldo del canal en vivo) ================= */
  let _pulling = false, _lastServerTouch = 0;
  let _pullHotAt = Date.now(), _pullTimer = null, _pullLoop = false;
  function pullDelay() { return (Date.now() - _pullHotAt < PULL_HOT_MS) ? PULL_MS : PULL_IDLE_MS; }
  function pullSchedule() { if (!_pullLoop) return; if (_pullTimer) clearTimeout(_pullTimer); _pullTimer = setTimeout(async () => { _pullTimer = null; try { await pullRemote(); } catch {} pullSchedule(); }, pullDelay()); }
  function pullHeat() { const wasIdle = Date.now() - _pullHotAt >= PULL_HOT_MS; _pullHotAt = Date.now(); if (wasIdle && _pullLoop) pullSchedule(); }
  async function pullRemote() {
    if (_pulling) return;
    if (document.visibilityState === 'hidden') return;
    _pulling = true;
    try {
      const id = activeId(); if (!id) return;
      const local = history();
      let maxSeq = 0; for (const m of local) if (typeof m.seq === 'number' && m.seq > maxSeq) maxSeq = m.seq;
      const q = maxSeq > 0 ? '&since_seq=' + maxSeq : '&since=' + Math.max(0, local.length - 25);
      const r = await authed('/api/conv-sync?action=load&id=' + encodeURIComponent(id) + q);
      if (!r.ok) return;
      const j = await r.json();
      if (activeId() !== id) return;
      const remote = Array.isArray(j.messages) ? j.messages : [];
      if (typeof j.message_count === 'number') status.count = j.message_count;
      if (!remote.length) return;
      mergeInto(remote, id);
    } catch {} finally { _pulling = false; }
  }
  function mergeInto(remoteMsgs, forId, opts = {}) {
    const fromServer = opts.fromServer !== false;
    try {
      if (!Array.isArray(remoteMsgs) || !remoteMsgs.length) return false;
      const id = activeId();
      if (forId && id && forId !== id) return false;
      const tombs = tombsFor(id);
      if (tombs.size) remoteMsgs = remoteMsgs.filter(m => !tombs.has(msgKey(m)));
      if (!remoteMsgs.length) return false;
      const local = history();
      const merged = mergeUnion(local, remoteMsgs);
      if (fromServer) markPushed(id, remoteMsgs);
      if (merged.length === local.length) { const same = merged.every((m, i) => msgKey(m) === msgKey(local[i]) && msgHash(m) === msgHash(local[i])); if (same) return false; }
      merged.forEach(ensureMid);
      const b = bridge();
      if (b && typeof b.setHistory === 'function') b.setHistory(merged);
      else if (Array.isArray(window.aiHistory)) { window.aiHistory.length = 0; window.aiHistory.push(...merged); try { window.dispatchEvent(new CustomEvent('bytgon:remote-history', { detail: { messages: merged } })); } catch {} }
      try { window.dispatchEvent(new CustomEvent('bytgon:conv-merged', { detail: { id, count: merged.length, fromServer } })); } catch {}
      pullHeat();
      return true;
    } catch (e) { console.warn('[conv-sync] mergeInto failed', e); return false; }
  }
  // v170 — mensajes que llegan por el canal en vivo (otro dispositivo o el servidor al terminar un turno)
  window.addEventListener('bytgon:live-message', (ev) => { try { const d = ev.detail || {}; if (d.id && Array.isArray(d.messages)) mergeInto(d.messages, d.id, { fromServer: true }); } catch {} });

  /* ================= índice cross-device + puntero activo ================= */
  const state = { remoteIndex: { active: null, conversations: [], at: 0 } };
  let _idxHash = '';
  async function syncIndex() {
    try {
      const r = await authed('/api/conv-sync?action=conv-index' + (_idxHash ? '&h=' + encodeURIComponent(_idxHash) : '')); if (!r.ok) return null;
      const j = await r.json();
      /* v217: el índice (unos 30 KB con 120 conversaciones) se pedía entero cada 25 s y se repintaba la lista. Ahora se manda la huella
         del último recibido y, si no ha cambiado, el servidor contesta { same:true } y no se toca nada. */
      if (j && j.same) { state.remoteIndex.at = Date.now(); return state.remoteIndex; }
      _idxHash = (j && typeof j.h === 'string') ? j.h : '';
      state.remoteIndex = { active: j.active || null, conversations: Array.isArray(j.conversations) ? j.conversations : [], at: Date.now() };
      try { window.dispatchEvent(new CustomEvent('bytgon:conv-index', { detail: state.remoteIndex })); } catch {}
      try { if (typeof window.renderConversationsList === 'function') window.renderConversationsList(); } catch {}
      return state.remoteIndex;
    } catch { return null; }
  }
  let _noteActiveTimer = null, _lastActiveSent = { id: null, at: 0 };
  function noteActive(id) {
    if (!id) return;
    if (_noteActiveTimer) clearTimeout(_noteActiveTimer);
    _noteActiveTimer = setTimeout(async () => {
      _noteActiveTimer = null;
      try {
        const msgs = id === activeId() ? history() : messagesFor(id);
        if (!msgs.some(m => m.role === 'user')) return;
        if (_lastActiveSent.id === id && Date.now() - _lastActiveSent.at < 30_000) return;
        const r = await authed('/api/conv-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'set-active', id }) }, { tiny: true });
        if (r.ok) _lastActiveSent = { id, at: Date.now() };
      } catch {}
    }, 4000);
  }
  async function loadRemote(id) {
    try {
      const r = await authed('/api/conv-sync?action=load&id=' + encodeURIComponent(id)); if (!r.ok) return null;
      const j = await r.json();
      const msgs = Array.isArray(j.messages) ? j.messages : null;
      if (msgs) markPushed(id, msgs);
      return msgs;
    } catch { return null; }
  }
  function maybeShowContinuePill() {
    try {
      const srv = state.remoteIndex.active; if (!srv || !srv.id) return;
      const cur = activeId(); if (srv.id === cur) return;
      const dismissKey = srv.id + ':' + Math.floor((srv.updatedAt || 0) / 60000);
      try { if (localStorage.getItem(PILL_DISMISS) === dismissKey) return; } catch {}
      const localMsgs = history(); const lastLocalTs = localMsgs.length ? (localMsgs[localMsgs.length - 1].ts || 0) : 0;
      if ((srv.updatedAt || 0) <= lastLocalTs + 15_000) return;
      const entry = (state.remoteIndex.conversations || []).find(c => c.id === srv.id);
      showPill(srv, entry, dismissKey);
    } catch {}
  }
  let _pillEl = null;
  function showPill(srv, entry, dismissKey) {
    if (_pillEl) { try { _pillEl.remove(); } catch {} _pillEl = null; }
    const el = document.createElement('div'); el.id = 'csyncContinuePill'; /* v181: con id para que el admin la recoloque en móvil (no tapa la hamburguesa) */
    el.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:10px;background:rgba(15,18,32,.97);border:1px solid rgba(99,179,237,.55);border-radius:999px;padding:8px 10px 8px 16px;color:#e8eaff;font:13px/1.4 system-ui,sans-serif;box-shadow:0 14px 40px rgba(0,0,0,.45);max-width:min(92vw,560px)';
    const txt = document.createElement('span'); txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    BytgonEmoji.setText(txt, '📱 Continuar «' + ((entry && entry.summary) || 'conversación') + '» de tu otro dispositivo');
    const open = document.createElement('button'); open.textContent = 'Abrir';
    open.style.cssText = 'background:linear-gradient(135deg,#03a9f4,#7c4dff);color:#fff;border:0;border-radius:999px;padding:6px 14px;font-weight:700;cursor:pointer';
    open.onclick = () => { try { localStorage.setItem(PILL_DISMISS, dismissKey); } catch {} el.remove(); _pillEl = null; try { if (typeof window.loadConversationFromSession === 'function') window.loadConversationFromSession(srv.id, { id: srv.id, kind: 'sync' }); } catch (e) { console.warn(e); } };
    const close = document.createElement('button'); BytgonEmoji.setText(close, '✕');
    close.style.cssText = 'background:rgba(255,255,255,.08);color:#cfd6f2;border:0;border-radius:999px;padding:6px 10px;cursor:pointer';
    close.onclick = () => { try { localStorage.setItem(PILL_DISMISS, dismissKey); } catch {} el.remove(); _pillEl = null; };
    el.appendChild(txt); el.appendChild(open); el.appendChild(close);
    document.body.appendChild(el); _pillEl = el;
    setTimeout(() => { if (_pillEl === el) { try { el.remove(); } catch {} _pillEl = null; } }, 45_000);
  }

  /* ================= brain ticks ================= */
  let _lastSeenLen = 0;
  async function brainTick() {
    const msgs = history(); const id = activeId(); if (!id) return;
    if (msgs.length <= _lastSeenLen) { _lastSeenLen = msgs.length; return; }
    /* v217: al servidor le basta saber QUE la conversación ha cambiado (desde la v205 un tic solo avisa a la memoria). Antes se mandaba
       un tic por cada mensaje nuevo, y «nuevo» era todo lo que apareciera en pantalla: al abrir una conversación larga en un aparato
       que no la tenía salían cientos de peticiones seguidas. Ahora, como mucho los dos últimos mensajes de cada cambio (también
       cuando el cambio llega del servidor: ese aviso es el que pone al día la memoria tras un turno que corrió allí). */
    const fresh = msgs.slice(_lastSeenLen).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content).slice(-2); _lastSeenLen = msgs.length;
    for (const m of fresh) {
      try { await authed('/api/conv-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'brain-tick', id, message: { role: m.role, content: String(m.content).slice(0, 4000) } }) }, { tiny: true }); } catch {}
    }
  }

  /* ================= adjuntos pendientes ================= */
  function saveAttachments() {
    try {
      const att = (window.aiAttachments || []).map(a => ({ kind: a.kind, name: a.name, mime: a.mime, size: a.size, media_id: a.media_id, data_url: a.data_url || null }));
      if (att.length) localStorage.setItem(LS_ATT, JSON.stringify(att)); else localStorage.removeItem(LS_ATT);
    } catch {}
  }
  function restoreAttachments() {
    try {
      const raw = localStorage.getItem(LS_ATT); if (!raw) return;
      const arr = JSON.parse(raw); if (!Array.isArray(arr) || !arr.length) return;
      if (!Array.isArray(window.aiAttachments)) window.aiAttachments = [];
      if (window.aiAttachments.length) return;
      window.aiAttachments.push(...arr);
      try { const host = document.querySelector('[data-att-list], .ai-att-list, #aiAttList'); if (host && typeof window.renderAttachments === 'function') window.renderAttachments(host); } catch {}
    } catch {}
  }

  /* ================= vigilantes ================= */
  let _watchedId = null, _watchedLen = 0, _tailSig = '', _tailDirtyAt = 0, _tailStable = 0, _tailLastPushAt = 0;
  function tailSig() { const h = history(); let s = ''; for (let i = Math.max(0, h.length - 3); i < h.length; i++) s += msgKey(h[i]) + '=' + msgHash(h[i]) + ';'; return s; }
  setInterval(() => {
    const cur = activeId();
    if (cur !== _watchedId) {
      const prev = _watchedId; _watchedId = cur; _watchedLen = history().length; _lastSeenLen = history().length;
      _tailSig = tailSig(); _tailDirtyAt = 0; _tailStable = 0;
      if (prev) pushFor(prev, messagesFor(prev), 'switch-out');
      if (cur) { pullHeat(); pushFor(cur, null, 'switch-in'); noteActive(cur); setStatus({ state: 'idle', pending: recountPending(), error: '' }); verify(cur); }
      return;
    }
    const len = history().length;
    const localSnap = () => { try { if (typeof window.saveMessagesFor === 'function') window.saveMessagesFor(cur, history()); } catch {} };
    if (len > _watchedLen) { _watchedLen = len; _tailSig = tailSig(); _tailDirtyAt = 0; _tailStable = 0; pullHeat(); localSnap(); schedulePush('growth'); brainTick(); noteActive(cur); return; }
    if (len < _watchedLen) { _watchedLen = len; _tailSig = tailSig(); _tailDirtyAt = 0; localSnap(); return; }
    const sig = tailSig();
    if (sig !== _tailSig) {
      pullHeat();
      _tailSig = sig; if (!_tailDirtyAt) _tailDirtyAt = Date.now(); _tailStable = 0;
      if (Date.now() - _tailLastPushAt > 9000 && Date.now() - _tailDirtyAt > 2000) { _tailLastPushAt = Date.now(); _tailDirtyAt = Date.now(); localSnap(); schedulePush('stream-checkpoint'); }
      return;
    }
    if (_tailDirtyAt && ++_tailStable >= 2) { _tailDirtyAt = 0; _tailStable = 0; _tailLastPushAt = Date.now(); localSnap(); schedulePush('mutate-settled'); }
  }, 600);

  // El dragón se duerme (~2 min sin actividad): volcado + verificación con el servidor
  window.addEventListener('bytgon:idle-sleep', () => { try { pushFor(activeId(), null, 'idle-sleep').then(() => verify()); saveAttachments(); } catch {} });
  if (BC) BC.onmessage = (ev) => { try { const d = ev && ev.data; if (d && d.id && Array.isArray(d.messages)) mergeInto(d.messages, d.id, { fromServer: false }); } catch {} };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { pushFor(activeId(), null, 'hidden'); beaconPending(); saveAttachments(); }
    else { pullHeat(); pushFor(activeId(), null, 'visible'); pullRemote(); syncIndex(); }
  });
  window.addEventListener('pagehide', () => { beaconPending(); saveAttachments(); });
  window.addEventListener('beforeunload', () => { beaconPending(); saveAttachments(); });

  /* ================= bootstrap ================= */
  let _booted = false;
  async function bootstrap() {
    if (_booted) return; _booted = true;
    restoreAttachments();
    _watchedId = activeId(); _watchedLen = history().length; _lastSeenLen = history().length;
    gcLedgers();
    await getIdToken();
    const sent = await pushFor(activeId(), null, 'boot-backlog');
    if (sent) console.log('[conv-sync] backlog recuperado y subido:', sent, 'mensaje(s)');
    await pullRemote();
    await syncIndex();
    maybeShowContinuePill();
    verify();
    /* v217: el índice se pregunta cada 25 s mientras hay actividad; en reposo, una vez por minuto */
    setInterval(() => { if (document.visibilityState !== 'visible') return; if (Date.now() - _pullHotAt < PULL_HOT_MS || Date.now() - (state.remoteIndex.at || 0) >= 58000) syncIndex(); }, INDEX_MS);
    _pullLoop = true; pullSchedule();   /* v217: ritmo adaptativo (4 s con actividad, 20 s en reposo) en vez de un intervalo fijo */
    console.log('[conv-sync] v170 activo — lotes sin keepalive + reintentos + verificación por hash + canal en vivo');
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(bootstrap, 900));
  else setTimeout(bootstrap, 900);

  window.ConvSync = {
    flush: () => pushFor(activeId(), null, 'manual'),
    push: () => pushFor(activeId(), null, 'manual'),
    brainTick, pullRemote, mergeInto, pullHeat, pullDelay, pullCool: () => { _pullHotAt = 0; pullSchedule(); },   /* pullCool: «ya no hay actividad» (lo usa el banco) */
    bootstrap, syncIndex, noteActive, loadRemote, markPushed, tombstone, pushFor,
    saveFull, verify, deviceId, deviceName, msgKey, msgHash,
    slimMsg, slimDeep,   /* v187 · para pruebas y depuración */
    ordenar, alignTurns, mergeUnion,   /* v265 · cada turno en su orden (ordenar lo usa el panel al pintar) */
    get remoteIndex() { return state.remoteIndex; },
    get status() { return { ...status, id: activeId() }; },
  };
})();
