// assets/tasklab/app.js — Bytgon Task Lab 2 (v202) · aplicación: estado, canal en vivo, concha y vistas
// (Hoy · Calendario · Tablero · Ejecuciones · Notas · Salud · Ajustes). Los diálogos viven en dialogs.js.
// Los estados que se pintan son los del servidor (lib/tl-model.js): una tarea fallida nunca aparece como «pausada»
// ni una incompleta como «hecha»; cada ficha explica en una frase qué pasa y qué se puede hacer.
import { $, $$, el, esc, icon, toast, undoToast, confirm, menu, store, debounce } from '/assets/studio-kit/kit.js?v=2550';
import S from './tl-schedule.js?v=2110';
import * as D from './dialogs.js?v=2550';

export const BUILD = '202.0';
export const KIND = { agent: { l: 'Agente', ic: 'bot' }, social: { l: 'Publicación', ic: 'megaphone' }, reminder: { l: 'Recordatorio', ic: 'bell' }, check: { l: 'Comprobación', ic: 'activity' } };
const VIEWS = [{ id: 'hoy', l: 'Hoy', ic: 'home' }, { id: 'calendario', l: 'Calendario', s: 'Agenda', ic: 'calendar-days' }, { id: 'tablero', l: 'Tablero', ic: 'columns-3' }, { id: 'ejecuciones', l: 'Ejecuciones', s: 'Historial', ic: 'history' }, { id: 'notas', l: 'Notas', ic: 'sticky-note' }, { id: 'salud', l: 'Salud', ic: 'stethoscope' }, { id: 'ajustes', l: 'Ajustes', ic: 'settings' }];
const MIN = 60000, HOUR = 3600000, DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const cap = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
const hm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const dkey = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
const sod = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const money = (n) => (n == null || !isFinite(n) ? '—' : n === 0 ? '0 $' : n < 0.01 ? '<0,01 $' : n.toFixed(n < 1 ? 3 : 2).replace('.', ',') + ' $');
export const dur = (ms) => { if (ms == null) return '—'; if (ms < 1000) return ms + ' ms'; const s = Math.round(ms / 1000); if (s < 90) return s + ' s'; const m = Math.round(s / 60); return m < 90 ? m + ' min' : (Math.round(m / 6) / 10) + ' h'; };
export function rel(iso, now = Date.now()) { const t = Date.parse(iso); if (!isFinite(t)) return ''; const d = t - now, a = Math.abs(d); const txt = a < 45000 ? 'ahora' : a < 90 * MIN ? Math.round(a / MIN) + ' min' : a < 36 * HOUR ? Math.round(a / HOUR) + ' h' : Math.round(a / DAY) + ' d'; return txt === 'ahora' ? txt : (d > 0 ? 'en ' + txt : 'hace ' + txt); }
export const when = (iso, tz) => (iso ? S.fmtWhen(Date.parse(iso), tz) : '—');
export const stChip = (state, label) => `<span class="tl-st ${esc(state)}">${esc(label || state)}</span>`;

export const app = { build: BUILD, api: null, fetch: null, user: null, tz: 'UTC', data: null, view: 'hoy', cal: store.get('tl2_cal', { mode: 'month' }), calCursor: Date.now(), runsF: { st: 'all', q: '' }, notesF: { q: '', tag: '', archived: false }, live: {}, ext: [], health: null, channels: null, diag: {}, online: true, kinds: store.get('tl2_kinds', { agent: true, social: true, reminder: true, check: true, ext: true }) };
app.task = (id) => (app.data ? app.data.tasks.find((t) => t.id === id) : null) || null;
app.label = (k, v) => ((app.data && app.data.labels && app.data.labels[k] && app.data.labels[k][v]) || v);
app.errText = (e) => { if (!e) return ''; const i = (app.data && app.data.labels.errors[e.code]) || { t: 'Error', hint: '' }; return i.t + (e.message && e.message !== i.t ? ': ' + e.message : ''); };
app.errHint = (e) => (e && app.data && app.data.labels.errors[e.code] ? app.data.labels.errors[e.code].hint : '');

/* ───────── servidor ───────── */
/** Ejecuta una orden y avisa del resultado. Devuelve la respuesta (o null si falló). */
export async function act(action, body, okMsg) {
  const r = await app.api(action, body || {});
  if (!r.ok) { toast(r.error || 'No se pudo', { kind: 'bad', ms: 6000 }); return null; }
  if (okMsg) toast(okMsg, { kind: 'ok' });
  if (r.task) { const i = app.data.tasks.findIndex((t) => t.id === r.task.id); if (i >= 0) app.data.tasks[i] = r.task; else app.data.tasks.push(r.task); render(); }
  return r;
}
async function load() {
  const r = await app.api('state');
  if (!r.ok) { app.data = null; app.loadError = r.error || 'No se pudo cargar'; app.stale = r._status === 404; return false; }
  app.data = r; app.loadError = null; app.stale = false; return true;
}
const refreshTasks = debounce(async () => { const [t, r] = await Promise.all([app.api('tasks'), app.api('runs&limit=120')]); if (t.ok && app.data) app.data.tasks = t.tasks; if (r.ok && app.data) app.data.runs = r.runs; render(); }, 250);
async function refreshNotes() { const r = await app.api('notes'); if (r.ok && app.data) { app.data.notes = r.notes; app.data.note_tags = r.tags; app.data.trash.notes = r.trash; if (app.view === 'notas') render(); } }
app.refreshNotes = refreshNotes; app.refreshTasks = refreshTasks;

/* canal en vivo (SSE por fetch, con el pase en la cabecera) */
let sseCtl = null, sseBack = 2000;
async function connect() {
  if (sseCtl) sseCtl.abort(); sseCtl = new AbortController(); const my = sseCtl;
  try {
    const r = await app.fetch('/api/tasklab?action=events', { signal: my.signal });
    if (!r.ok || !r.body) throw new Error('sin canal');
    setOnline(true); sseBack = 2000; const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) {
      const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true });
      let i; while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); let ev = 'message', data = ''; for (const l of block.split('\n')) { if (l.startsWith('event:')) ev = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); } if (data) { try { onEvent(ev, JSON.parse(data)); } catch {} } }
    }
  } catch (e) { if (my.signal.aborted) return; }
  if (my.signal.aborted) return;
  setOnline(false); setTimeout(connect, sseBack); sseBack = Math.min(30000, sseBack * 1.7);
}
function setOnline(v) { if (app.online === v) return; app.online = v; renderTop(); if (v) refreshTasks(); }
function onEvent(ev, d) {
  if (!app.data) return;
  if (ev === 'hello') { app.data.scheduler = d.scheduler; renderTop(); }
  else if (ev === 'tasks') refreshTasks();
  else if (ev === 'run') { if (!d || !d.id) return; const i = app.data.runs.findIndex((r) => r.id === d.id); if (i >= 0) app.data.runs[i] = d; else app.data.runs.unshift(d); if (d.status !== 'running') delete app.live[d.id]; if (app.view === 'ejecuciones' || app.view === 'hoy') render(); D.onRun && D.onRun(app, d); }
  else if (ev === 'scheduler') { app.data.scheduler = d; renderTop(); }
  else if (ev === 'notes') refreshNotes();
  else if (ev === 'notify') { app.data.inbox.items.unshift(d); app.data.inbox.unread++; renderTop(); toast(d.title, { kind: d.level === 'bad' ? 'bad' : d.level === 'warn' ? 'warn' : d.level === 'good' ? 'ok' : 'info', ms: 7000, action: d.task_id ? { label: 'Ver', run: () => D.taskSheet(app, d.task_id) } : null }); try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification(d.title, { body: d.text, tag: d.id }); } catch {} }
}

/* ───────── concha ───────── */
function healthPill() {
  const s = app.data && app.data.scheduler; if (!app.online) return { cls: 'bad', t: 'Sin conexión', tip: 'No llegan cambios en vivo: reintentando' };
  if (!s) return { cls: 'warn', t: '…', tip: '' };
  if (!s.active) return { cls: 'bad', t: 'Planificador parado', tip: 'Este proceso no dirige el planificador. Abre Salud.' };
  const run = s.running.length; return run ? { cls: '', t: run + ' en curso', tip: 'Planificador activo' } : { cls: '', t: 'Activo', tip: 'Planificador residente activo' + (s.next ? ' · próxima: ' + s.next.name : '') };
}
function renderTop() {
  const top = $('#tlTop'); if (!top) return; const hp = healthPill(); const unread = app.data ? app.data.inbox.unread : 0; const keep = $('#tlQuick'); const val = keep ? keep.value : ''; const had = document.activeElement === keep;
  top.innerHTML = `<div class="tl-brand"><div class="logo">${icon('calendar-clock')}</div><span>Task Lab</span></div>
    <div class="tl-quick" id="tlQuickBox">${icon('sparkles', 'lead')}<input id="tlQuick" type="text" autocomplete="off" enterkeyhint="go" placeholder="Nueva tarea: «mañana a las 9 publica el resumen», «cada lunes 8:30…»" aria-label="Alta rápida"><div class="hint" id="tlQuickHint"></div></div>
    <div class="right">
      <button class="tl-pill ${hp.cls}" data-go="salud" data-tip="${esc(hp.tip)}"><span class="dot"></span><span class="lbl">${esc(hp.t)}</span></button>
      <button class="sk-ib" id="tlBell" aria-label="Avisos" data-tip="Avisos">${icon('bell')}${unread ? `<span class="tl-badge">${unread > 9 ? '9+' : unread}</span>` : ''}</button>
      <button class="sk-ib" aria-label="Día / noche" data-tip="Día / noche" onclick="byToggleTheme()">${icon('sun')}</button>
      <button class="sk-btn primary" id="tlNew">${icon('plus')}<span>Nueva</span></button>
    </div>`;
  const q = $('#tlQuick'); q.value = val; if (had) { q.focus(); q.setSelectionRange(val.length, val.length); }
  q.addEventListener('input', quickHint); q.addEventListener('focus', quickHint); q.addEventListener('blur', () => setTimeout(() => $('#tlQuickBox') && $('#tlQuickBox').classList.remove('open'), 180));
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); quickGo('agent'); } else if (e.key === 'Escape') { q.value = ''; q.blur(); } });
  $('#tlNew').onclick = (e) => D.newMenu(app, e.currentTarget);
  $('#tlBell').onclick = () => D.inboxSheet(app);
  $$('[data-go]', top).forEach((b) => (b.onclick = () => go(b.dataset.go)));
}
function quickParse() { const v = ($('#tlQuick') || {}).value || ''; const text = v.trim(); if (!text) return null; const p = S.parseQuick(text, { tz: app.tz }); return { text, parsed: p }; }
function quickHint() {
  const box = $('#tlQuickBox'), hint = $('#tlQuickHint'); const q = quickParse(); if (!q) { box.classList.remove('open'); return; }
  const p = q.parsed;
  hint.innerHTML = p ? `<div class="row"><b>${esc(S.describe(p.schedule))}</b><span class="muted small">«${esc(p.rest || q.text)}»</span></div><div class="row" style="margin-top:8px"><button class="sk-btn primary sm" data-q="agent">${icon('bot')}Tarea del agente</button><button class="sk-btn sm" data-q="reminder">${icon('bell')}Recordatorio</button><span class="muted xs">Intro abre el formulario ya relleno</span></div>`
    : `<div class="muted small">No veo un cuándo en la frase (prueba «mañana a las 9», «cada lunes 8:30», «en 20 minutos»). Intro abre el formulario con este texto.</div>`;
  box.classList.add('open'); $$('[data-q]', hint).forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); quickGo(b.dataset.q, true); }));
}
async function quickGo(kind, direct = false) {
  const q = quickParse(); if (!q) return; const p = q.parsed; const name = (p && p.rest) || q.text; const input = $('#tlQuick');
  if (kind === 'reminder' && p && direct) { const r = await act('create', { task: { kind: 'reminder', name, schedule: p.schedule } }, 'Recordatorio creado'); if (r) { input.value = ''; $('#tlQuickBox').classList.remove('open'); } return; }
  input.value = ''; $('#tlQuickBox').classList.remove('open'); input.blur();
  D.taskEditor(app, null, { kind: kind === 'reminder' ? 'reminder' : 'agent', name: name.slice(0, 80), prompt: kind === 'reminder' ? '' : name, schedule: p ? p.schedule : null });
}
function renderNav() {
  const n = app.data ? app.data.tasks.filter((t) => t.attention).length : 0;
  const btn = (v, short) => `<button class="${app.view === v.id ? 'on' : ''}" data-v="${v.id}" aria-label="${v.l}" aria-current="${app.view === v.id ? 'page' : 'false'}">${icon(v.ic)}<span>${short && v.s ? v.s : v.l}</span>${v.id === 'hoy' && n ? `<span class="n">${n}</span>` : ''}</button>`;
  $('#tlRail').innerHTML = VIEWS.map((v) => btn(v, false)).join(''); $('#tlTabs').innerHTML = VIEWS.map((v) => btn(v, true)).join('');   /* en el teléfono caben las siete: etiquetas cortas */
  $$('[data-v]').forEach((b) => (b.onclick = () => go(b.dataset.v)));
}
export function go(v) { if (!VIEWS.some((x) => x.id === v)) v = 'hoy'; app.view = v; if (location.hash !== '#/' + v) history.replaceState(null, '', '#/' + v); if (v === 'salud') loadHealth(); if (v === 'ajustes') loadChannels(); render(); $('#tlView').scrollTop = 0; }
export function render() {
  renderNav(); const view = $('#tlView'); if (!view) return;
  if (!app.data) { view.innerHTML = `<div class="tl-page"><div class="tl-empty">${icon(app.stale ? 'rotate-cw' : 'triangle-alert')}<h3>${app.stale ? 'Falta reiniciar Bytgon' : 'No se pudo cargar el Task Lab'}</h3><p>${esc(app.loadError || '')}</p>${app.stale ? '<p class="small">La página ya es la nueva, pero el servidor en marcha sigue siendo el anterior. Reinicia el servicio (sudo systemctl restart bytgon) y recarga.</p>' : ''}<p><button class="sk-btn" id="tlRetry">${icon('refresh-cw')}Reintentar</button></p></div></div>`; $('#tlRetry').onclick = async () => { await load(); renderTop(); render(); }; return; }
  const keepScroll = view.scrollTop; const active = document.activeElement && document.activeElement.id;
  ({ hoy: vHoy, calendario: vCal, tablero: vBoard, ejecuciones: vRuns, notas: vNotes, salud: vHealth, ajustes: vSettings })[app.view]();
  view.scrollTop = keepScroll; if (active && $('#' + CSS.escape(active))) { const a = $('#' + CSS.escape(active)); if (a.tagName === 'INPUT' && a !== document.activeElement) { a.focus(); try { a.setSelectionRange(a.value.length, a.value.length); } catch {} } }
}
function banners() {
  const d = app.data; const out = [];
  if (!d.boot) out.push(`<div class="tl-banner">${icon('rotate-cw')}<div class="grow"><b>Falta reiniciar Bytgon para dejarlo fijo.</b> El planificador nuevo se ha puesto en marcha al abrir esta página, pero el servidor todavía no arranca con él: tras un reinicio no despertaría solo. Reinicia el servicio una vez (<span class="mono">sudo systemctl restart bytgon</span>).</div></div>`);
  else if (d.agent_build == null && d.scheduler.started) { /* el agente se carga con su primera petición: nada que avisar */ }
  if (!d.providers.configured.length) out.push(`<div class="tl-banner bad">${icon('lock')}<div class="grow"><b>No hay ningún proveedor de IA con key en este servidor.</b> Las tareas del agente quedarán bloqueadas hasta que añadas una en el panel → Proveedor de IA (la más sencilla: Bytgon API Router). Los recordatorios y las comprobaciones funcionan igual.</div><a class="sk-btn sm" href="/admin.html" target="_top">Abrir el panel</a></div>`);
  if (d.legacy && d.legacy.imported && !store.get('tl2_legacy_seen')) out.push(`<div class="tl-banner info" id="tlLegacy">${icon('info')}<div class="grow">Se han traído <b>${d.legacy.imported}</b> tarea(s) del planificador anterior, con su historial y sin las API keys que llevaban copiadas (ya no hacen falta: las pone el servidor).</div><button class="sk-btn sm" data-legacy-ok>Entendido</button></div>`);
  return out.join('');
}
function wireCommon(root) {
  $$('[data-task]', root).forEach((n) => n.addEventListener('click', (e) => { if (e.target.closest('[data-do]')) return; D.taskSheet(app, n.dataset.task); }));
  $$('[data-run]', root).forEach((n) => n.addEventListener('click', (e) => { if (e.target.closest('[data-do]')) return; D.runSheet(app, n.dataset.run); }));
  $$('[data-do]', root).forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); doAction(b.dataset.do, b.dataset.id, b); }));
  const lg = $('[data-legacy-ok]', root); if (lg) lg.onclick = () => { store.set('tl2_legacy_seen', 1); render(); };
}
/** Órdenes rápidas sobre una tarea (las mismas desde cualquier vista). */
export async function doAction(what, id, btn) {
  const t = app.task(id); if (btn) btn.disabled = true;
  try {
    if (what === 'run') await act('run', { id }, 'En marcha');
    else if (what === 'retry') await act('retry', { id }, t && t.state === 'incomplete' ? 'Continúa desde donde lo dejó' : 'Reintentando');
    else if (what === 'pause') await act('pause', { id }, 'En pausa');
    else if (what === 'resume') await act('resume', { id }, 'Reanudada');
    else if (what === 'cancel') { if (await confirm({ title: 'Cancelar la ejecución', text: 'Se detiene lo que está haciendo ahora. Lo ya hecho no se deshace.', ok: 'Cancelar ejecución', cancel: 'Seguir', danger: true })) await act('cancel', { id }, 'Ejecución cancelada'); }
    else if (what === 'approve') await act('approve', { id, ok: true }, 'Aprobada');
    else if (what === 'reject') await act('approve', { id, ok: false }, 'Rechazada');
    else if (what === 'skip') await act('skip', { id }, 'Se salta la próxima');
    else if (what === 'edit') D.taskEditor(app, t);
    else if (what === 'duplicate') { const r = await act('duplicate', { id }, 'Copia creada (en pausa)'); if (r) D.taskEditor(app, r.task); }
    else if (what === 'delete') { const r = await app.api('delete', { id }); if (!r.ok) return toast(r.error, { kind: 'bad' }); app.data.tasks = app.data.tasks.filter((x) => x.id !== id); render(); undoToast('Tarea eliminada', async () => { await act('restore', { id }); refreshTasks(); }); }
  } finally { if (btn) btn.disabled = false; }
}
const primaryFor = (t) => ({ blocked: ['retry', 'Reintentar', 'rotate-cw'], incomplete: ['retry', 'Continuar', 'play'], failed: ['retry', 'Reintentar', 'rotate-cw'], waiting: ['approve', 'Aprobar', 'check'], running: ['cancel', 'Detener', 'square'], queued: ['cancel', 'Detener', 'square'], retrying: ['retry', 'Reintentar ya', 'rotate-cw'], paused: ['resume', 'Reanudar', 'play'] })[t.state] || null;
function itemHtml(t, { time = '', showExplain = true } = {}) {
  const k = KIND[t.kind] || KIND.agent; const p = primaryFor(t); const liveRun = t.occ && t.occ.run_id && app.live[t.occ.run_id];
  return `<div class="tl-item" data-task="${esc(t.id)}" role="button" tabindex="0">${time ? `<span class="tm">${esc(time)}</span>` : ''}<span class="ic ${t.kind}">${icon(k.ic)}</span><div class="mid"><div class="t">${esc(t.name)}</div>${t.state === 'running' && liveRun ? `<div class="tl-live">${esc(liveRun)}</div>` : showExplain ? `<div class="d ${t.attention ? 'wrap' : ''}">${esc(t.attention || t.state === 'retrying' || t.state === 'running' ? t.explain : t.schedule_text)}</div>` : ''}</div>${stChip(t.state, t.state_label)}${p ? `<span class="acts"><button class="sk-btn sm" data-do="${p[0]}" data-id="${esc(t.id)}">${icon(p[2])}<span>${p[1]}</span></button></span>` : ''}</div>`;
}
/* citas de una tarea entre dos instantes (para agenda y calendario) */
function occs(t, from, to, cap = 60) {
  if (t.final || t.paused || !t.schedule) return [];
  const until = t.limits && t.limits.until ? Date.parse(t.limits.until) : Infinity; const end = Math.min(to, until); const first = t.next_run ? Date.parse(t.next_run) : null;
  if (first == null) return [];
  if (t.schedule.kind === 'once') return first >= from && first <= end ? [first] : [];
  const out = first >= from && first <= end ? [first] : []; if (first > end) return out;
  const r = S.occurrencesBetween(t.schedule, Math.max(from, first + 1), end, cap); let left = t.limits && t.limits.max_runs ? t.limits.max_runs - t.stats.occurrences - out.length : Infinity;
  for (const ms of r.times) { if (left-- <= 0) break; out.push(ms); }
  return out;
}

/* ───────── Hoy ───────── */
function vHoy() {
  const d = app.data, now = Date.now(), tasks = d.tasks.filter((t) => app.kinds[t.kind] !== false); const t0 = sod(now), t1 = t0 + DAY - 1;
  const active = tasks.filter((t) => ['running', 'queued', 'retrying'].includes(t.state)); const att = tasks.filter((t) => t.attention);
  const todayRuns = d.runs.filter((r) => !r.legacy && r.started_at && Date.parse(r.started_at) >= t0);
  const agenda = [];
  for (const t of tasks) { const o = occs(t, now, t1, 40); if (o.length > 5) agenda.push({ ms: o[0], t, n: o.length }); else for (const ms of o) agenda.push({ ms, t }); }
  for (const e of app.kinds.ext === false ? [] : app.ext) { const ms = Date.parse(e.start); if (ms >= now && ms <= t1) agenda.push({ ms, ext: e }); }
  agenda.sort((a, b) => a.ms - b.ms);
  const week = []; for (const t of tasks) { const o = occs(t, t1 + 1, t1 + 7 * DAY, 30); const by = new Map(); for (const ms of o) { const k = dkey(ms); if (!by.has(k)) by.set(k, []); by.get(k).push(ms); } for (const [, list] of by) week.push({ ms: list[0], t, n: list.length }); }
  week.sort((a, b) => a.ms - b.ms);
  const cost = todayRuns.reduce((s, r) => s + ((r.usage && r.usage.cost) || 0), 0); const okN = todayRuns.filter((r) => r.status === 'completed').length; const lag = d.scheduler.lag_ms;
  const hello = new Date(now).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#tlView').innerHTML = `<div class="tl-page">
    <div class="tl-h"><h1>Hoy</h1><span class="sub">${esc(cap(hello))} · ${esc(S.cityOf(app.tz))}</span></div>
    ${banners()}
    <div class="tl-stats">
      <div class="tl-stat"><div class="k">Pendientes hoy</div><div class="v">${agenda.filter((a) => a.t).reduce((s, a) => s + (a.n || 1), 0)}</div><div class="s">${agenda[0] ? 'la próxima ' + rel(new Date(agenda[0].ms).toISOString(), now) : 'nada más por hoy'}</div></div>
      <div class="tl-stat"><div class="k">Completadas hoy</div><div class="v">${okN}</div><div class="s">${todayRuns.length - okN ? (todayRuns.length - okN) + ' sin completar' : 'de ' + todayRuns.length + ' ejecuciones'}</div></div>
      <div class="tl-stat"><div class="k">Gasto de hoy</div><div class="v">${money(cost)}</div><div class="s">en ${todayRuns.reduce((s, r) => s + ((r.usage && r.usage.calls) || 0), 0)} llamadas al modelo</div></div>
      <div class="tl-stat"><div class="k">Puntualidad</div><div class="v">${lag.p95 == null ? '—' : dur(lag.p95)}</div><div class="s">retraso del 95 % de los arranques</div></div>
    </div>
    ${att.length ? `<div class="tl-sec"><h2>${icon('triangle-alert')}Necesitan tu atención <span class="c">${att.length}</span></h2><div class="tl-list">${att.map((t) => itemHtml(t)).join('')}</div></div>` : ''}
    ${active.length ? `<div class="tl-sec"><h2>${icon('activity')}En curso <span class="c">${active.length}</span></h2><div class="tl-list">${active.map((t) => itemHtml(t)).join('')}</div></div>` : ''}
    <div class="tl-sec"><h2>${icon('clock')}Lo que queda de hoy</h2>${agenda.length ? `<div class="tl-list">${agenda.map((a) => (a.ext ? `<div class="tl-item" style="cursor:default"><span class="tm">${hm(a.ms)}</span><span class="ic">${icon('calendar')}</span><div class="mid"><div class="t">${esc(a.ext.title || 'Evento')}</div><div class="d">${esc(a.ext.source || 'Calendario')}</div></div></div>` : itemHtml(a.t, { time: hm(a.ms) + (a.n > 1 ? ' ×' + a.n : '') }))).join('')}</div>` : `<div class="tl-empty">${icon('circle-check')}<h3>Nada más por hoy</h3><p>Escribe arriba «mañana a las 9…» o pulsa <b>Nueva</b>.</p></div>`}</div>
    ${todayRuns.length ? `<div class="tl-sec"><h2>${icon('history')}Ya ejecutado hoy <span class="c">${todayRuns.length}</span></h2><div class="tl-list">${todayRuns.slice(0, 8).map(runItem).join('')}</div></div>` : ''}
    ${week.length ? `<div class="tl-sec"><h2>${icon('calendar-days')}Próximos 7 días</h2><div class="tl-list">${week.slice(0, 30).map((a) => itemHtml(a.t, { time: new Date(a.ms).toLocaleDateString('es', { weekday: 'short', day: 'numeric' }) + ' ' + hm(a.ms) + (a.n > 1 ? ' ×' + a.n : ''), showExplain: false })).join('')}</div></div>` : ''}
  </div>`;
  wireCommon($('#tlView'));
}
function runItem(r) { const k = KIND[r.kind] || KIND.agent; return `<div class="tl-item" data-run="${esc(r.id)}" role="button" tabindex="0"><span class="tm">${r.started_at ? hm(Date.parse(r.started_at)) : ''}</span><span class="ic ${r.kind}">${icon(k.ic)}</span><div class="mid"><div class="t">${esc(r.task_name || '')}</div><div class="d">${esc(r.error ? app.errText(r.error) : (r.summary || '').slice(0, 160) || (r.status === 'running' ? (app.live[r.id] || 'trabajando…') : ''))}</div></div>${stChip(r.status, app.label('runs', r.status))}</div>`; }

/* ───────── Calendario ───────── */
function calItems(from, to) {
  const items = []; const now = Date.now();
  for (const t of app.data.tasks) { if (app.kinds[t.kind] === false) continue; for (const ms of occs(t, Math.max(from, now), to, 300)) items.push({ ms, t, kind: t.kind, label: t.name, cls: t.kind + (t.state === 'blocked' || t.state === 'failed' ? ' err' : t.attention || t.state === 'retrying' ? ' warnc' : '') }); }
  for (const r of app.data.runs) { const ms = Date.parse(r.started_at || r.queued_at); if (!isFinite(ms) || ms < from || ms > to || app.kinds[r.kind] === false) continue; items.push({ ms, run: r, kind: r.kind, label: r.task_name, cls: (r.kind || 'agent') + ' past ' + (r.status === 'completed' ? 'ok' : ['failed', 'blocked'].includes(r.status) ? 'err' : '') }); }
  if (app.kinds.ext !== false) for (const e of app.ext) { const ms = Date.parse(e.start); if (ms >= from && ms <= to) items.push({ ms, ext: e, kind: 'ext', label: e.title || 'Evento', cls: 'ext' }); }
  return items.sort((a, b) => a.ms - b.ms);
}
const itemAttr = (it) => (it.t ? `data-task="${esc(it.t.id)}"` : it.run ? `data-run="${esc(it.run.id)}"` : '');
function vCal() {
  const mode = app.cal.mode || 'month'; const cur = new Date(app.calCursor); const view = $('#tlView'); const today = dkey(Date.now());
  const head = (title) => `<div class="tl-cal-h"><button class="sk-ib" id="cPrev" aria-label="Anterior">${icon('chevron-left')}</button><button class="sk-btn sm" id="cToday">Hoy</button><button class="sk-ib" id="cNext" aria-label="Siguiente">${icon('chevron-right')}</button><h1>${esc(title)}</h1><span class="grow"></span><div class="tl-seg">${[['month', 'Mes'], ['week', 'Semana'], ['day', 'Día']].map(([m, l]) => `<button class="${mode === m ? 'on' : ''}" data-mode="${m}">${l}</button>`).join('')}</div></div>
    <div class="tl-filters">${Object.entries({ agent: 'Agente', social: 'Publicaciones', reminder: 'Recordatorios', check: 'Comprobaciones', ext: 'Calendarios externos' }).map(([k, l]) => `<button class="tl-fchip ${app.kinds[k] !== false ? 'on' : ''}" data-kind="${k}">${l}</button>`).join('')}</div>`;
  let html = '';
  if (mode === 'month') {
    const first = new Date(cur.getFullYear(), cur.getMonth(), 1); const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); const from = start.getTime(), to = from + 42 * DAY - 1; const items = calItems(from, to);
    const by = new Map(); for (const it of items) { const k = dkey(it.ms); if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i); const k = dkey(d.getTime()); let list = by.get(k) || [];
      /* una recurrente densa ocupa una sola ficha «×N» */
      const grp = new Map(); for (const it of list) { const id = it.t ? 't' + it.t.id : it.run ? 'r' + it.run.task_id : 'x' + it.label; if (!grp.has(id)) grp.set(id, []); grp.get(id).push(it); }
      list = [...grp.values()].map((g) => (g.length > 3 ? { ...g[0], label: '×' + g.length + ' ' + g[0].label } : g)).flat();
      cells += `<div class="tl-cell ${d.getMonth() !== cur.getMonth() ? 'other' : ''} ${k === today ? 'today' : ''}" data-day="${d.getTime()}"><span class="n">${d.getDate()}</span>${list.slice(0, 3).map((it) => `<div class="tl-chip ${it.cls}" ${itemAttr(it)} ${it.t && it.t.schedule.kind === 'once' ? 'draggable="true" data-drag="' + esc(it.t.id) + '"' : ''} title="${esc(hm(it.ms) + ' · ' + it.label)}">${hm(it.ms)} ${esc(it.label)}</div>`).join('')}${list.length > 3 ? `<div class="tl-more">+${list.length - 3} más</div>` : ''}</div>`;
    }
    html = head(cap(cur.toLocaleDateString('es', { month: 'long', year: 'numeric' }))) + `<div class="tl-month">${['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((x) => `<div class="tl-dow">${x}</div>`).join('')}${cells}</div>`;
  } else {
    const days = []; if (mode === 'day') days.push(sod(cur.getTime())); else { const s = new Date(sod(cur.getTime())); s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); for (let i = 0; i < 7; i++) { const x = new Date(s); x.setDate(s.getDate() + i); days.push(x.getTime()); } }
    const HH = mode === 'day' ? 56 : 44; const items = calItems(days[0], days[days.length - 1] + DAY - 1); const by = new Map(); for (const it of items) { const k = dkey(it.ms); if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
    const title = mode === 'day' ? cap(new Date(days[0]).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })) : new Date(days[0]).toLocaleDateString('es', { day: 'numeric', month: 'short' }) + ' – ' + new Date(days[6]).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
    const cols = days.map((ms) => {
      const k = dkey(ms); let list = by.get(k) || []; const grp = new Map(); for (const it of list) { const id = it.t ? 't' + it.t.id : 'o' + it.ms + it.label; if (!grp.has(id)) grp.set(id, []); grp.get(id).push(it); }
      list = [...grp.values()].map((g) => (g.length > 8 ? [{ ...g[0], label: '×' + g.length + ' ' + g[0].label }] : g)).flat();
      const evs = list.map((it, i) => { const d = new Date(it.ms); const top = (d.getHours() * 60 + d.getMinutes()) / 60 * HH; const lane = list.slice(0, i).filter((o) => Math.abs(o.ms - it.ms) < 25 * MIN).length % 4; return `<div class="tl-ev ${it.cls}" ${itemAttr(it)} style="top:${top.toFixed(1)}px;height:${Math.max(20, HH * 0.42)}px;left:${3 + lane * 12}px" title="${esc(hm(it.ms) + ' · ' + it.label)}">${hm(it.ms)} ${esc(it.label)}</div>`; }).join('');
      const nowLine = k === today ? `<div class="tl-now" style="top:${((new Date().getHours() * 60 + new Date().getMinutes()) / 60 * HH).toFixed(1)}px"></div>` : '';
      return `<div class="tl-col ${k === today ? 'today' : ''}" data-col="${ms}" style="height:${24 * HH}px;background-image:repeating-linear-gradient(180deg,transparent 0,transparent ${HH - 1}px,var(--grid) ${HH - 1}px,var(--grid) ${HH}px)">${evs}${nowLine}</div>`;
    }).join('');
    html = head(title) + `<div class="tl-grid-wrap" id="tlGrid" data-hh="${HH}"><div class="tl-grid-head"><div class="gut"></div>${days.map((ms) => `<div class="hc ${dkey(ms) === today ? 'today' : ''}" data-day="${ms}">${new Date(ms).toLocaleDateString('es', { weekday: 'short' })} ${new Date(ms).getDate()}<small>${new Date(ms).toLocaleDateString('es', { month: 'short' })}</small></div>`).join('')}</div><div class="tl-grid"><div class="gut">${Array.from({ length: 24 }, (_, h) => `<div style="height:${HH}px">${h ? pad(h) + ':00' : ''}</div>`).join('')}</div>${cols}</div></div>`;
  }
  view.innerHTML = `<div class="tl-page wide">${html}<p class="muted xs" style="margin-top:8px">Pulsa un hueco para crear ahí · arrastra una tarea única a otro día para reprogramarla · las horas se muestran en ${esc(S.cityOf(app.tz))}.</p></div>`;
  const step = (dir) => { const c = new Date(app.calCursor); if (mode === 'month') c.setMonth(c.getMonth() + dir, 1); else c.setDate(c.getDate() + dir * (mode === 'week' ? 7 : 1)); app.calCursor = c.getTime(); render(); };
  $('#cPrev').onclick = () => step(-1); $('#cNext').onclick = () => step(1); $('#cToday').onclick = () => { app.calCursor = Date.now(); render(); };
  $$('[data-mode]', view).forEach((b) => (b.onclick = () => { app.cal.mode = b.dataset.mode; store.set('tl2_cal', app.cal); render(); }));
  $$('[data-kind]', view).forEach((b) => (b.onclick = () => { app.kinds[b.dataset.kind] = app.kinds[b.dataset.kind] === false; store.set('tl2_kinds', app.kinds); render(); }));
  wireCommon(view);
  const newAt = (ms) => D.taskEditor(app, null, { schedule: { kind: 'once', run_at: new Date(Math.max(ms, Date.now() + 5 * MIN)).toISOString(), tz: app.tz } });
  $$('.tl-cell', view).forEach((c) => {
    c.addEventListener('click', (e) => { if (e.target.closest('.tl-chip')) return; const ms = +c.dataset.day; if (e.target.closest('.n') || e.target.closest('.tl-more')) { app.calCursor = ms; app.cal.mode = 'day'; render(); } else newAt(ms + 9 * HOUR); });
    c.addEventListener('dragover', (e) => { e.preventDefault(); c.classList.add('drop'); }); c.addEventListener('dragleave', () => c.classList.remove('drop'));
    c.addEventListener('drop', async (e) => { e.preventDefault(); c.classList.remove('drop'); const id = e.dataTransfer.getData('text/plain'); const t = app.task(id); if (!t || !t.next_run) return; const old = new Date(Date.parse(t.next_run)); const n = new Date(+c.dataset.day); n.setHours(old.getHours(), old.getMinutes(), 0, 0); if (n.getTime() < Date.now()) return toast('Ese momento ya ha pasado', { kind: 'warn' }); await act('move', { id, run_at: n.toISOString() }, 'Reprogramada para ' + S.fmtWhen(n.getTime(), app.tz)); });
  });
  $$('[data-drag]', view).forEach((ch) => ch.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', ch.dataset.drag)));
  $$('.tl-grid-head .hc', view).forEach((hc) => (hc.onclick = () => { app.calCursor = +hc.dataset.day; app.cal.mode = 'day'; render(); }));
  $$('.tl-col', view).forEach((col) => col.addEventListener('click', (e) => { if (e.target.closest('.tl-ev')) return; const HH = +$('#tlGrid').dataset.hh; const r = col.getBoundingClientRect(); const mins = Math.round(Math.max(0, Math.min(1439, (e.clientY - r.top) / HH * 60)) / 15) * 15; newAt(+col.dataset.col + mins * MIN); }));
  const g = $('#tlGrid'); if (g && !g.dataset.s) { g.dataset.s = '1'; const nl = $('.tl-now', g); g.scrollTop = nl ? Math.max(0, parseFloat(nl.style.top) - g.clientHeight * 0.35) : 7.5 * +g.dataset.hh; }
}

/* ───────── Tablero ───────── */
function vBoard() {
  const tasks = app.data.tasks.filter((t) => app.kinds[t.kind] !== false);
  const cols = [['sched', 'Programadas', (t) => t.state === 'scheduled'], ['active', 'En curso', (t) => ['queued', 'running', 'retrying'].includes(t.state)], ['att', 'Requieren atención', (t) => t.attention], ['done', 'Terminadas', (t) => ['completed', 'cancelled', 'expired'].includes(t.state)], ['paused', 'En pausa', (t) => t.state === 'paused']];
  const card = (t) => `<div class="tl-card" data-task="${esc(t.id)}" draggable="true" data-drag="${esc(t.id)}"><div class="t">${icon((KIND[t.kind] || KIND.agent).ic)} ${esc(t.name)}</div><div class="m">${esc(t.schedule_text)}</div><div class="x ${t.state === 'blocked' || t.state === 'failed' ? 'bad' : t.attention || t.state === 'retrying' ? 'warn' : ''}">${esc(t.explain)}</div></div>`;
  $('#tlView').innerHTML = `<div class="tl-page wide"><div class="tl-h"><h1>Tablero</h1><span class="sub">cada tarea, en su estado real</span><span class="grow"></span><span class="muted xs">Arrastra a «En pausa» para pausar, a «Programadas» para reanudar o a «En curso» para ejecutar ya</span></div>${banners()}
    <div class="tl-board">${cols.map(([id, l, f]) => { const list = tasks.filter(f).sort((a, b) => String(a.next_run || a.updated_at).localeCompare(String(b.next_run || b.updated_at))); return `<div class="tl-colb" data-colb="${id}"><h3>${l}<span class="tl-st">${list.length}</span></h3>${list.slice(0, 80).map(card).join('') || '<div class="muted small" style="padding:8px">—</div>'}</div>`; }).join('')}</div></div>`;
  const view = $('#tlView'); wireCommon(view);
  $$('[data-drag]', view).forEach((c) => c.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', c.dataset.drag)));
  $$('.tl-colb', view).forEach((col) => { col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('hot'); }); col.addEventListener('dragleave', () => col.classList.remove('hot'));
    col.addEventListener('drop', (e) => { e.preventDefault(); col.classList.remove('hot'); const id = e.dataTransfer.getData('text/plain'); const t = app.task(id); if (!t) return; const to = col.dataset.colb;
      if (to === 'paused' && t.state !== 'paused' && !t.final) doAction('pause', id); else if (to === 'sched' && t.state === 'paused') doAction('resume', id); else if (to === 'active' && t.state !== 'running') doAction(t.attention ? 'retry' : 'run', id); else toast('Ese cambio no aplica a esta tarea: ábrela para ver sus opciones', { kind: 'info' }); }); });
}

/* ───────── Ejecuciones ───────── */
function vRuns() {
  const f = app.runsF; const groups = { all: () => true, live: (r) => r.status === 'running' || r.status === 'queued', ok: (r) => r.status === 'completed', bad: (r) => ['failed', 'blocked', 'incomplete', 'interrupted'].includes(r.status) };
  const q = f.q.trim().toLowerCase(); const rows = app.data.runs.filter(groups[f.st] || groups.all).filter((r) => !q || String(r.task_name || '').toLowerCase().includes(q) || String(r.model || '').toLowerCase().includes(q));
  const lagTxt = (r) => (typeof r.lag_ms === 'number' ? (r.lag_ms < 2000 ? 'puntual' : '+' + dur(r.lag_ms)) : '—');
  $('#tlView').innerHTML = `<div class="tl-page wide"><div class="tl-h"><h1>Ejecuciones</h1><span class="sub">cada intento, con su diario, su coste y su resultado</span></div>
    <div class="tl-filters">${[['all', 'Todas'], ['live', 'En curso'], ['ok', 'Completadas'], ['bad', 'Con problema']].map(([k, l]) => `<button class="tl-fchip ${f.st === k ? 'on' : ''}" data-st="${k}">${l} · ${app.data.runs.filter(groups[k]).length}</button>`).join('')}<input class="sk-in" id="runQ" type="search" placeholder="Buscar por tarea o modelo" value="${esc(f.q)}" style="max-width:240px;margin-left:auto"></div>
    ${rows.length ? `<table class="tl-table"><thead><tr><th>Estado</th><th>Tarea</th><th>Cuándo</th><th>Puntualidad</th><th>Duración</th><th>Modelo</th><th class="num">Coste</th></tr></thead><tbody>${rows.slice(0, 200).map((r) => `<tr data-run="${esc(r.id)}"><td>${stChip(r.status, app.label('runs', r.status))}</td><td class="nm">${esc(r.task_name || '')}${r.attempt > 1 ? ` <span class="muted xs">intento ${r.attempt}</span>` : ''}<div class="muted xs ell" style="font-weight:400;max-width:280px">${esc(r.error ? app.errText(r.error) : (r.summary || '').slice(0, 120))}</div></td><td class="nowrap">${esc(when(r.started_at || r.queued_at, app.tz))}</td><td>${lagTxt(r)}</td><td>${r.status === 'running' ? 'en curso' : dur(r.duration_ms)}</td><td class="muted">${esc(r.model || (r.kind === 'agent' ? '' : 'sin IA'))}</td><td class="num">${r.usage ? money(r.usage.cost) : '—'}</td></tr>`).join('')}</tbody></table><div class="tl-list tl-runs-m">${rows.slice(0, 120).map(runItem).join('')}</div>` : `<div class="tl-empty">${icon('history')}<h3>Sin ejecuciones</h3><p>Aquí verás cada intento de tus tareas: cuándo arrancó, qué hizo paso a paso, cuánto costó y si de verdad cumplió.</p></div>`}</div>`;
  const view = $('#tlView'); wireCommon(view);
  $$('[data-st]', view).forEach((b) => (b.onclick = () => { f.st = b.dataset.st; render(); })); $('#runQ').oninput = debounce((e) => { f.q = e.target.value; render(); }, 200);
}

/* ───────── Notas ───────── */
function vNotes() {
  const f = app.notesF; const q = f.q.trim().toLowerCase(); const all = app.data.notes || [];
  const rows = all.filter((n) => (!f.tag || (n.tags || []).includes(f.tag)) && (!q || (n.title + ' ' + n.body + ' ' + (n.tags || []).join(' ')).toLowerCase().includes(q)));
  const body = (n) => esc(String(n.body || '').slice(0, 600)).replace(/^(\s*)[-*] \[( |x|X)\] (.*)$/gm, (m, sp, c, rest) => `${sp}${c === ' ' ? '☐' : '☑'} ${c === ' ' ? rest : '<s>' + rest + '</s>'}`);
  $('#tlView').innerHTML = `<div class="tl-page wide"><div class="tl-h"><h1>Notas</h1><span class="sub">se guardan en tu servidor: las mismas en todos tus dispositivos</span><span class="grow"></span><button class="sk-btn primary" id="nNew">${icon('plus')}Nota</button></div>
    <div class="tl-filters"><input class="sk-in" id="nQ" type="search" placeholder="Buscar en las notas" value="${esc(f.q)}" style="max-width:260px">${(app.data.note_tags || []).slice(0, 14).map((t) => `<button class="tl-fchip ${f.tag === t.tag ? 'on' : ''}" data-tag="${esc(t.tag)}">#${esc(t.tag)} · ${t.count}</button>`).join('')}${(app.data.trash.notes || []).length ? `<button class="tl-fchip" id="nTrash">${icon('trash-2')} Papelera · ${app.data.trash.notes.length}</button>` : ''}</div>
    ${rows.length ? `<div class="tl-notes">${rows.map((n) => `<div class="tl-note ${esc(n.color || 'yellow')}" data-note="${esc(n.id)}" role="button" tabindex="0">${n.pinned ? `<span class="pin">${icon('pin')}</span>` : ''}${n.title ? `<h4>${esc(n.title)}</h4>` : ''}<div class="bd">${body(n)}</div><div class="ft">${n.checklist.total ? `<span>${icon('list-checks')} ${n.checklist.done}/${n.checklist.total}</span>` : ''}${(n.tags || []).map((t) => `<span>#${esc(t)}</span>`).join('')}${n.task_id && app.task(n.task_id) ? `<span>${icon('link')} ${esc(app.task(n.task_id).name.slice(0, 24))}</span>` : ''}<span style="margin-left:auto">${esc(rel(n.updated_at))}</span></div></div>`).join('')}</div>` : `<div class="tl-empty">${icon('sticky-note')}<h3>${all.length ? 'Ninguna nota coincide' : 'Aún no hay notas'}</h3><p>Ideas, enlaces, listas con casillas (<span class="mono">- [ ] así</span>)… y de una nota a una tarea programada en un toque.</p></div>`}</div>`;
  const view = $('#tlView'); $('#nNew').onclick = () => D.noteEditor(app, null); $('#nQ').oninput = debounce((e) => { f.q = e.target.value; render(); }, 200);
  $$('[data-tag]', view).forEach((b) => (b.onclick = () => { f.tag = f.tag === b.dataset.tag ? '' : b.dataset.tag; render(); }));
  $$('[data-note]', view).forEach((n) => (n.onclick = () => D.noteEditor(app, (app.data.notes || []).find((x) => x.id === n.dataset.note))));
  const tr = $('#nTrash'); if (tr) tr.onclick = (e) => menu(app.data.trash.notes.slice(0, 15).map((n) => ({ label: 'Recuperar «' + (n.title || 'nota').slice(0, 40) + '»', icon: 'undo-2', run: async () => { const r = await app.api('note_restore', { id: n.id }); if (r.ok) { toast('Nota recuperada', { kind: 'ok' }); refreshNotes(); } } })), { anchor: e.currentTarget });
}

/* ───────── Salud ───────── */
async function loadHealth() { const r = await app.api('health'); if (r.ok) { app.health = r; if (app.view === 'salud') render(); } }
function vHealth() {
  const h = app.health; const s = app.data.scheduler;
  const step = (st) => { const r = app.diag[st.id]; const cls = r === 'run' ? 'run' : r ? (r.ok ? 'ok' : 'bad') : ''; return `<div class="tl-dg ${cls}"><div class="ic">${icon(r === 'run' ? 'hourglass' : r ? (r.ok ? 'check' : 'x') : 'circle')}</div><div><div class="t">${esc(st.title)} ${st.cost ? '<span class="tl-st retrying">con coste</span>' : '<span class="tl-st completed">gratis</span>'}</div><div class="d">${esc(st.desc)}</div>${r && r !== 'run' ? `<div class="r">${esc(r.detail)}${r.ms ? ` <span class="muted">· ${dur(r.ms)}</span>` : ''}</div>${r.hint ? `<div class="hn">${esc(r.hint)}</div>` : ''}` : ''}</div><button class="sk-btn sm" data-diag="${st.id}" ${r === 'run' ? 'disabled' : ''}>${r === 'run' ? 'Probando…' : 'Probar'}</button></div>`; };
  $('#tlView').innerHTML = `<div class="tl-page"><div class="tl-h"><h1>Salud</h1><span class="sub">el planificador vive en tu servidor: no depende de que haya un navegador abierto</span></div>${banners()}
    <div class="tl-stats"><div class="tl-stat"><div class="k">Planificador</div><div class="v">${s.active ? 'Activo' : 'Parado'}</div><div class="s">${s.started_at ? 'desde ' + esc(when(s.started_at, app.tz)) : ''}</div></div>
      <div class="tl-stat"><div class="k">Próximo despertar</div><div class="v">${s.next ? esc(rel(s.next.at)) : '—'}</div><div class="s">${s.next ? esc(s.next.name.slice(0, 40)) : 'no hay nada programado'}</div></div>
      <div class="tl-stat"><div class="k">En curso / en cola</div><div class="v">${s.running.length} / ${s.queued}</div><div class="s">hasta ${s.concurrency} a la vez</div></div>
      <div class="tl-stat"><div class="k">Retraso típico</div><div class="v">${s.lag_ms.p50 == null ? '—' : dur(s.lag_ms.p50)}</div><div class="s">${s.lag_ms.samples ? 'máximo ' + dur(s.lag_ms.max) + ' en ' + s.lag_ms.samples + ' arranques' : 'aún sin datos'}</div></div></div>
    <div class="tl-sec"><h2>${icon('stethoscope')}Probar el sistema, de menos a más</h2><div class="tl-diag">${(h ? h.steps : []).map(step).join('') || '<div class="tl-empty">Cargando…</div>'}</div><p style="margin-top:10px"><button class="sk-btn" id="dgAll">${icon('play')}Probar todo lo gratuito</button></p></div>
    ${h ? `<div class="tl-cards2"><div class="tl-panel"><h3>Proveedores de IA</h3><div class="tl-rowset">${h.providers.providers.filter((p) => p.configured || p.recommended).map((p) => `<div class="ln"><span class="tl-st ${p.configured ? 'completed' : 'paused'}">${p.configured ? 'con key' : 'sin key'}</span><span class="grow ell">${esc(p.label)}</span></div>`).join('')}<div class="ln"><small>En «automático» se usará: <b>${h.providers.auto.ok ? esc(h.providers.auto.label + ' · ' + h.providers.auto.model) : esc(h.providers.auto.reason)}</b></small></div></div></div>
      <div class="tl-panel"><h3>Servidor</h3><div class="tl-rowset"><div class="ln"><span class="grow">El agente se llama por</span><span class="mono">${esc(h.internal_url)}</span></div><div class="ln"><span class="grow">Secreto interno</span><span class="tl-st ${h.secret ? 'completed' : 'failed'}">${h.secret ? 'presente' : 'falta'}</span></div><div class="ln"><span class="grow">Disco libre</span><span class="tl-st ${h.storage.free_gb != null && h.storage.free_gb < 2 ? 'retrying' : 'completed'}">${h.storage.free_gb == null ? '—' : h.storage.free_gb + ' GB'}</span></div><div class="ln"><span class="grow">Ejecuciones guardadas</span><span>${h.storage.runs}</span></div><div class="ln"><small class="mono ell">${esc(h.storage.dir)}</small></div></div></div></div>` : ''}</div>`;
  const view = $('#tlView'); wireCommon(view);
  const runStep = async (id) => { const st = app.health.steps.find((x) => x.id === id); if (st.cost && !(await confirm({ title: st.title, text: 'Esta prueba hace una llamada real al modelo con todo el contexto del agente: cuesta lo que una respuesta corta del chat.', ok: 'Probar', cancel: 'Ahora no' }))) return; app.diag[id] = 'run'; render(); const r = await app.api('diag', { step: id }); app.diag[id] = r.ok ? r.result : { ok: false, detail: r.error || 'No se pudo', hint: '' }; render(); };
  $$('[data-diag]', view).forEach((b) => (b.onclick = () => runStep(b.dataset.diag)));
  const all = $('#dgAll'); if (all) all.onclick = async () => { for (const st of app.health.steps.filter((x) => !x.cost)) { app.diag[st.id] = 'run'; render(); const r = await app.api('diag', { step: st.id }); app.diag[st.id] = r.ok ? r.result : { ok: false, detail: r.error || 'No se pudo' }; render(); } loadHealth(); };
}

/* ───────── Ajustes ───────── */
async function loadChannels() { const r = await app.api('settings'); if (r.ok) { app.data.settings = r.settings; app.channels = r.channels; if (app.view === 'ajustes') render(); } }
async function saveSettings(patch, msg = 'Guardado') { const r = await app.api('settings', { patch }); if (!r.ok) return toast(r.error, { kind: 'bad' }); app.data.settings = r.settings; app.channels = r.channels; app.data.providers = r.providers; toast(msg, { kind: 'ok', ms: 1600 }); render(); }
function vSettings() {
  const st = app.data.settings, P = app.data.providers, ch = app.channels || {}; const cfg = P.providers.filter((p) => p.configured && !p.url_in_model);
  const chk = (path, on, label, help = '') => `<label class="ln" style="cursor:pointer"><input type="checkbox" class="sk-check" data-set="${path}" ${on ? 'checked' : ''}><span class="grow">${label}${help ? `<br><small>${help}</small>` : ''}</span></label>`;
  const chan = (id, name, help) => { const c = ch[id] || {}; return `<div class="ln"><label style="display:flex;gap:10px;align-items:center;cursor:pointer" class="grow"><input type="checkbox" class="sk-check" data-set="channels.${id}.enabled" ${st.channels[id].enabled ? 'checked' : ''}><span class="grow">${name}<br><small>${c.ready ? 'listo' : esc(c.hint || help)}</small></span></label><button class="sk-btn xs" data-test="${id}">Probar</button></div>`; };
  $('#tlView').innerHTML = `<div class="tl-page"><div class="tl-h"><h1>Ajustes</h1><span class="sub">valen para todas las tareas; cada una puede afinar los suyos</span></div>
    <div class="tl-cards2">
      <div class="tl-panel"><h3>${icon('bot')} IA de las tareas</h3><div class="tl-form">
        <div class="f"><label>Proveedor por defecto</label><select class="sk-in" id="sProv"><option value="">Automático (el último que usaste en el chat)</option>${cfg.map((p) => `<option value="${p.id}" ${st.ai.provider === p.id ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
        <div class="f"><label>Modelo por defecto</label><input class="sk-in" id="sModel" list="sModels" value="${esc(st.ai.model || '')}" placeholder="${esc(P.auto.ok ? P.auto.model : 'el del chat')}" ${st.ai.provider ? '' : 'disabled'}><datalist id="sModels"></datalist><div class="help">Ahora mismo, una tarea en «automático» usaría: <b>${P.auto.ok ? esc(P.auto.label + ' · ' + P.auto.model) : esc(P.auto.reason)}</b></div></div>
        <div class="g2"><div class="f"><label>Intentos por ejecución</label><input class="sk-in" type="number" min="1" max="10" data-num="defaults.max_attempts" value="${st.defaults.max_attempts}"></div><div class="f"><label>Tareas a la vez</label><input class="sk-in" type="number" min="1" max="8" data-num="concurrency" value="${st.concurrency}"></div></div>
        <div class="g2"><div class="f"><label>Tiempo máximo (min)</label><input class="sk-in" type="number" min="1" max="240" data-num="defaults.max_minutes" value="${st.defaults.max_minutes}"></div><div class="f"><label>Tope de gasto por ejecución ($)</label><input class="sk-in" type="number" min="0" step="0.05" data-num="defaults.budget_usd" value="${st.defaults.budget_usd ?? ''}" placeholder="sin tope"></div></div>
        <div class="f"><label>Si el servidor estaba parado a su hora</label><select class="sk-in" id="sCatch"><option value="run" ${st.defaults.catchup === 'run' ? 'selected' : ''}>Ejecutar una vez al volver</option><option value="skip" ${st.defaults.catchup === 'skip' ? 'selected' : ''}>Omitir y esperar a la siguiente</option></select></div></div></div>
      <div class="tl-panel"><h3>${icon('bell')} Avisos</h3><div class="tl-rowset">
        ${chk('notify.failure', st.notify.failure, 'Cuando una tarea falla del todo')}${chk('notify.blocked', st.notify.blocked, 'Cuando se bloquea', 'sin saldo, sin key, modelo retirado, necesita tu aprobación')}${chk('notify.incomplete', st.notify.incomplete, 'Cuando queda incompleta')}${chk('notify.success', st.notify.success, 'Cuando se completa')}${chk('notify.start', st.notify.start, 'Cuando empieza')}${chk('notify.reminders', st.notify.reminders !== false, 'Recordatorios a su hora')}
        <div class="sk-sep"></div>
        <div class="ln"><span class="grow">En este dispositivo (push del navegador)<br><small>${ch.browser ? ch.browser.devices + ' dispositivo(s) suscrito(s)' : ''} · llega con la pestaña cerrada</small></span><button class="sk-btn xs" id="sPush">Activar aquí</button></div>
        ${chan('email', 'Correo', 'Falta configurar el correo')}<div class="f"><input class="sk-in" id="sMail" type="email" placeholder="${esc((ch.email && ch.email.to) || 'correo de destino')}" value="${esc(st.channels.email.to || '')}"></div>
        ${chan('telegram', 'Telegram', 'Empareja el bot en el panel')}${chan('ntfy', 'ntfy', 'Escribe un tema')}<div class="f"><input class="sk-in" id="sNtfy" placeholder="tema (topic) de ntfy" value="${esc(st.channels.ntfy.topic || '')}"></div>
        ${chan('webhook', 'Webhook (Discord, Slack u otro)', 'Pega la URL')}<div class="f"><input class="sk-in" id="sHook" type="url" placeholder="https://…" value="${esc(st.channels.webhook.url || '')}"></div></div></div>
      <div class="tl-panel"><h3>${icon('globe')} Zona horaria y calendarios</h3><div class="tl-form">
        <div class="f"><label>Tu zona horaria</label><select class="sk-in" id="sTz">${S.tzList().map((z) => `<option ${z === (st.tz || app.tz) ? 'selected' : ''}>${z}</option>`).join('')}</select><div class="help">Las tareas nuevas nacen en esta zona: «cada día a las 08:00» sigue siendo las 08:00 cuando cambia la hora.</div></div>
        <div class="f"><label>Ver tus tareas en Google / Apple / Outlook</label><div class="row"><input class="sk-in" id="sIcs" readonly value="cargando…"><button class="sk-btn sm" id="sIcsCopy">Copiar</button></div><div class="help">Suscríbete a este enlace. Es propio del calendario: no da acceso a nada más. <a href="#" id="sIcsRot">Cambiar el enlace</a> (el anterior deja de valer).</div></div>
        <div class="f"><label>Ver tus calendarios aquí</label><div class="row"><input class="sk-in" id="sCalUrl" placeholder="dirección .ics de tu calendario"><button class="sk-btn sm" id="sCalAdd">Añadir</button></div><div id="sCalList" class="tl-rowset" style="margin-top:6px"></div></div></div></div>
      <div class="tl-panel"><h3>${icon('archive')} Datos</h3><div class="tl-rowset">
        <div class="ln"><span class="grow">Exportar tareas, notas y ejecuciones<br><small>un archivo JSON, sin ninguna API key (las tareas no las guardan)</small></span><button class="sk-btn sm" id="sExport">${icon('download')}Exportar</button></div>
        ${(app.data.trash.tasks || []).length ? `<div class="ln"><span class="grow">Papelera de tareas<br><small>${app.data.trash.tasks.length} · se vacía sola a los 30 días</small></span><button class="sk-btn sm" id="sTrash">Recuperar…</button></div>` : ''}
        <div class="ln"><small class="grow">Task Lab ${esc(app.data.build)} · motor ${esc(app.data.engine_build)} · ${esc(app.user.email || '')}</small></div></div></div>
    </div></div>`;
  const view = $('#tlView');
  const setPath = (path, val) => { const o = {}; let c = o; const parts = path.split('.'); parts.forEach((p, i) => { if (i === parts.length - 1) c[p] = val; else c = c[p] = {}; }); return o; };
  $$('[data-set]', view).forEach((c) => (c.onchange = () => saveSettings(setPath(c.dataset.set, c.checked))));
  $$('[data-num]', view).forEach((c) => (c.onchange = () => saveSettings(setPath(c.dataset.num, c.value === '' ? null : Number(c.value)))));
  $('#sProv').onchange = (e) => saveSettings({ ai: { provider: e.target.value, model: '' } }); $('#sModel').onchange = (e) => saveSettings({ ai: { model: e.target.value.trim() } });
  if (st.ai.provider) app.api('models&provider=' + encodeURIComponent(st.ai.provider)).then((r) => { const dl = $('#sModels'); if (dl && r.ok) dl.innerHTML = r.models.slice(0, 400).map((m) => `<option value="${esc(m.id)}">`).join(''); });
  $('#sCatch').onchange = (e) => saveSettings({ defaults: { catchup: e.target.value } }); $('#sTz').onchange = (e) => saveSettings({ tz: e.target.value });
  $('#sMail').onchange = (e) => saveSettings({ channels: { email: { to: e.target.value.trim() } } }); $('#sNtfy').onchange = (e) => saveSettings({ channels: { ntfy: { topic: e.target.value.trim() } } }); $('#sHook').onchange = (e) => saveSettings({ channels: { webhook: { url: e.target.value.trim() } } });
  $$('[data-test]', view).forEach((b) => (b.onclick = async () => { b.disabled = true; const r = await app.api('notify_test', { channel: b.dataset.test }); b.disabled = false; const x = r.result || {}; toast(x.ok ? 'Aviso de prueba enviado' : 'No se pudo: ' + (x.error || r.error || '?'), { kind: x.ok ? 'ok' : 'bad', ms: 6000 }); }));
  $('#sPush').onclick = () => enablePush();
  const ics = async (rot) => { const r = await app.api('ics_url' + (rot ? '&rotate=1' : '')); const i = $('#sIcs'); if (i) i.value = r.ok ? r.url : (r.error || 'no disponible'); };
  ics(false); $('#sIcsCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#sIcs').value); toast('Enlace copiado', { kind: 'ok' }); } catch { $('#sIcs').select(); } };
  $('#sIcsRot').onclick = async (e) => { e.preventDefault(); if (await confirm({ title: 'Cambiar el enlace del calendario', text: 'El enlace actual dejará de funcionar en las aplicaciones donde lo tengas puesto.', ok: 'Cambiar', danger: true })) { await ics(true); toast('Enlace nuevo generado', { kind: 'ok' }); } };
  paintCalSources(); $('#sCalAdd').onclick = async () => { const url = $('#sCalUrl').value.trim(); if (!url) return; const r = await calApi('add_source', { url, name: 'Mi calendario' }); if (r.error) return toast(r.error, { kind: 'bad' }); $('#sCalUrl').value = ''; toast('Calendario añadido', { kind: 'ok' }); loadExt(); paintCalSources(); };
  $('#sExport').onclick = async () => { const r = await app.fetch('/api/tasklab?action=export'); const b = await r.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'bytgon-tasklab-' + new Date().toISOString().slice(0, 10) + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  const tr = $('#sTrash'); if (tr) tr.onclick = (e) => menu(app.data.trash.tasks.slice(0, 15).map((t) => ({ label: 'Recuperar «' + t.name.slice(0, 40) + '»', sub: t.schedule_text, icon: 'undo-2', run: async () => { if (await act('restore', { id: t.id }, 'Recuperada (en pausa)')) { const s2 = await app.api('trash'); if (s2.ok) app.data.trash.tasks = s2.tasks; render(); } } })), { anchor: e.currentTarget });
}
async function calApi(action, body) { try { const r = await app.fetch('/api/admin-calendar?action=' + action, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) } : {}); return await r.json(); } catch (e) { return { error: String(e.message || e) }; } }
async function paintCalSources() { const box = $('#sCalList'); if (!box) return; const r = await calApi('sources'); const list = r.sources || []; box.innerHTML = list.map((s) => `<div class="ln"><span class="grow ell">${icon('calendar')} ${esc(s.name)}</span><button class="sk-btn xs danger" data-rm="${esc(s.id)}">Quitar</button></div>`).join('') || '<small class="muted">Ninguno todavía.</small>'; $$('[data-rm]', box).forEach((b) => (b.onclick = async () => { await calApi('remove_source', { id: b.dataset.rm }); loadExt(); paintCalSources(); })); }
async function loadExt() { const r = await calApi('events&days=45'); app.ext = (r.events || []).filter((e) => e.start && !e.error); if (app.view === 'calendario' || app.view === 'hoy') render(); }
async function enablePush() {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return toast('Este navegador no admite avisos push', { kind: 'warn' });
    const reg = await navigator.serviceWorker.register('/tasklab-sw.js', { scope: '/task-lab' }); await new Promise((res) => { const sw = reg.installing || reg.waiting; if (reg.active || !sw) return res(); sw.addEventListener('statechange', () => sw.state === 'activated' && res()); setTimeout(res, 4000); });
    if ((await Notification.requestPermission()) !== 'granted') return toast('Has bloqueado los avisos de este sitio en el navegador', { kind: 'warn', ms: 6000 });
    const k = await app.api('push_key'); const pad2 = '='.repeat((4 - (k.publicKey.length % 4)) % 4); const raw = atob((k.publicKey + pad2).replace(/-/g, '+').replace(/_/g, '/')); const key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
    const old = await reg.pushManager.getSubscription(); if (old) { try { await old.unsubscribe(); } catch {} }
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }); const r = await app.api('push_subscribe', { subscription: sub.toJSON(), ua: navigator.userAgent.slice(0, 200) });
    if (!r.ok) throw new Error(r.error); await saveSettings({ channels: { browser: { enabled: true } } }, 'Avisos activados en este dispositivo');
  } catch (e) { toast('No se pudo activar: ' + (e.message || e), { kind: 'bad', ms: 6000 }); }
}

/* ───────── arranque ───────── */
window.BytgonTaskLabBoot = async function (ctx) {
  Object.assign(app, { api: ctx.api, fetch: ctx.fetch, user: ctx.user, tz: ctx.tz });
  const h = (location.hash.match(/^#\/(\w+)/) || [])[1]; if (h && VIEWS.some((v) => v.id === h)) app.view = h;
  renderTop(); renderNav(); $('#tlView').innerHTML = '<div class="tl-page"><div class="tl-empty"><div class="sk-spin"></div><p>Cargando…</p></div></div>';
  await load(); renderTop(); render();
  if (!app.data) return;
  if (app.view === 'salud') loadHealth(); if (app.view === 'ajustes') loadChannels();
  connect(); loadExt();
  if (!app.data.settings.tz && S.isValidTz(app.tz)) app.api('settings', { patch: { tz: app.tz } }).then((r) => { if (r.ok) app.data.settings = r.settings; });
  /* lo que este navegador guardaba en local (recordatorios personales y notas adhesivas del Task Lab anterior) sube al servidor una vez */
  try { if (!store.get('tl2_imported')) { const personal = JSON.parse(localStorage.getItem('bytgon_personal_tasks_v1') || '[]'); const notes = JSON.parse(localStorage.getItem('tl_notes_v1') || '[]'); if ((personal && personal.length) || (notes && notes.length)) { const r = await app.api('import_local', { personal, notes }); if (r.ok) { store.set('tl2_imported', Date.now()); try { localStorage.setItem('bytgon_personal_tasks_v1', JSON.stringify((personal || []).map((p) => ({ ...p, notified: true, migrated: true })))); } catch {} if (r.imported.reminders || r.imported.notes) { toast(`Traídos de este navegador: ${r.imported.reminders} recordatorio(s) y ${r.imported.notes} nota(s)`, { kind: 'ok', ms: 7000 }); refreshTasks(); refreshNotes(); } } } else store.set('tl2_imported', Date.now()); } } catch {}
  const open = () => { const m = location.hash.match(/#t=([\w-]+)/); if (m) D.taskSheet(app, m[1]); const r = location.hash.match(/#r=([\w-]+)/); if (r) D.runSheet(app, r[1]); };
  open(); window.addEventListener('hashchange', () => { const v = (location.hash.match(/^#\/(\w+)/) || [])[1]; if (v && v !== app.view) go(v); else open(); });
  setInterval(() => { if (!document.hidden && ['hoy', 'salud'].includes(app.view) && !document.querySelector('.sk-dim')) render(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshTasks(); });
  document.addEventListener('keydown', (e) => { if (e.target.closest('input,textarea,select,[contenteditable]') || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.sk-dim')) return; if (e.key === '/' || e.key === 'n') { e.preventDefault(); $('#tlQuick').focus(); } else if ('1234567'.includes(e.key)) go(VIEWS[+e.key - 1].id); });
  window.__tl = app;
};
