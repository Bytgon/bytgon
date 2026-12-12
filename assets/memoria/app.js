// assets/memoria/app.js — Bytgon Memoria 2 (v205) · aplicación: estado, canal en vivo, concha y vistas
// (Inicio · Esencial · Recuerdos · Red · Buscar · Notas · Tiempo · Salud · Ajustes). La red vive en red.js, las notas en notas.js
// y las hojas compartidas en sheets.js. Todo lo que se pinta sale de /api/memory; nada de esta página habla con servicios externos.
import { $, $$, el, esc, icon, toast, undoToast, confirm, prompt, menu, dialog, store, debounce, narrow, installTooltips } from '/assets/studio-kit/kit.js?v=2550';
import { app, BUILD, KIND, TYPE, SOURCE, SRC_KEY, BLOCK, fdate, ago, hl, short, tag, who, provLabel, nfmt, bytes, dayKey, toMs, older } from './util.js?v=2550';
import * as SH from './sheets.js?v=2550';
import * as RED from './red.js?v=2550';
import * as NOTAS from './notas.js?v=2550';

const VIEWS = [{ id: 'inicio', l: 'Inicio', ic: 'home' }, { id: 'esencial', l: 'Esencial', ic: 'fingerprint' }, { id: 'recuerdos', l: 'Recuerdos', ic: 'bookmark' }, { id: 'red', l: 'Cerebro', ic: 'waypoints' }, { id: 'buscar', l: 'Buscar', ic: 'search' }, { id: 'notas', l: 'Notas', ic: 'notebook-pen' }, { id: 'tiempo', l: 'Tiempo', ic: 'calendar-days' }, { id: 'salud', l: 'Salud', ic: 'stethoscope' }, { id: 'ajustes', l: 'Ajustes', ic: 'settings' }];
const MOBILE_MAIN = ['inicio', 'esencial', 'recuerdos', 'red', 'buscar', 'notas'];
const fail = (r, m = 'No se pudo') => { toast((r && r.error) || m, { kind: 'bad', ms: 6000 }); return null; };
let mounted = null;   /* vista con ciclo de vida propio (red, notas) */
const liveSet = new Map();   /* conversación o tarea → ¿está el agente trabajando en ella? */

/* ───────── servidor ───────── */
async function load() {
  const r = await app.api('state');
  if (!r.ok) { app.data = null; app.loadError = r.error || 'No se pudo cargar'; app.stale = r._status === 404; app.serverless = !!r.serverless; return false; }
  app.data = r; app.loadError = null; app.stale = false; app.oldServer = older(r.build) || older(r.engine_build); return true;
}
app.reloadState = async () => { await load(); renderTop(); renderNav(); };
app.refresh = debounce(async () => { await load(); renderTop(); renderNav(); if (app.view === 'red') RED.refresh(); else if (app.view === 'notas') NOTAS.refresh(); else render(); }, 180);

/* canal en vivo (SSE por fetch, con el pase en la cabecera) */
let sseCtl = null, sseBack = 2000;
async function connect() {
  if (sseCtl) sseCtl.abort(); sseCtl = new AbortController(); const my = sseCtl;
  try {
    const r = await app.fetch('/api/memory?action=events', { signal: my.signal }); if (!r.ok || !r.body) throw new Error('sin canal');
    setOnline(true); sseBack = 2000; const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    for (;;) { const { value, done } = await reader.read(); if (done) break; buf += dec.decode(value, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const block = buf.slice(0, i); buf = buf.slice(i + 2); let ev = 'message', data = ''; for (const l of block.split('\n')) { if (l.startsWith('event:')) ev = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); } if (data) { try { onEvent(ev, JSON.parse(data)); } catch {} } } }
  } catch (e) { if (my.signal.aborted) return; }
  if (my.signal.aborted) return; setOnline(false); setTimeout(connect, sseBack); sseBack = Math.min(30000, sseBack * 1.7);
}
function setOnline(v) { if (app.online === v) return; app.online = v; renderTop(); if (v && app.data) app.refresh(); }
function onEvent(ev, d) {
  if (!app.data) return;
  if (ev === 'change') { if (d.what === 'settings') return; app.refresh(); }
  else if (ev === 'index') { const ix = app.data.index || (app.data.index = {}); if (d.type === 'progress') { ix.progress = d; ix.syncing = true; pill(); } else if (d.type === 'synced') { ix.progress = null; ix.syncing = false; ix.last_sync = Date.now(); app.reloadState().then(() => { if (app.view === 'red') RED.refresh(); else if (app.view === 'inicio' || app.view === 'salud' || app.view === 'tiempo') render(); }); } else if (d.type === 'down') { ix.running = false; pill(); } }
  else if (ev === 'capture') { const n = (d.saved || []).length, s = (d.suggested || []).length; if (n) toast('Guardado de tu conversación: «' + short(d.saved[0].text, 70) + '»' + (n > 1 ? ' y ' + (n - 1) + ' más' : ''), { kind: 'ok', ms: 7000, icon: 'sparkles' }); else if (s) toast('Hay ' + s + ' sugerencia(s) nueva(s) en la bandeja', { kind: 'info', ms: 6000, action: { label: 'Ver', run: () => SH.inboxSheet() } }); app.refresh(); }
  else if (ev === 'live') { app.live = Date.now(); pill(); }
  /* v206 · el pulso del agente (cada frase, herramienta y recuerdo) y la vista que mueve en tu Cerebro */
  else if (ev === 'pulse') { if (d.k !== 'guide' && d.k !== 'guide_ok' && d.run != null) { const was = app.liveRun; liveSet.set(d.c || '_', !!d.run); app.liveRun = [...liveSet.values()].some(Boolean); if (was !== app.liveRun) pill(); } if (app.view === 'red') RED.onPulse(d); }
  else if (ev === 'brain') { if (app.view === 'red') RED.onBrain(d); else if (d.op !== 'clear') { app.pendingBrain = d; toast(d.op === 'report' ? 'El agente ha escrito un informe: «' + short(d.title || '', 60) + '»' : 'El agente quiere enseñarte algo en tu Cerebro' + (d.note ? ': ' + short(d.note, 90) : ''), { kind: 'info', ms: 12000, icon: 'bot', action: { label: 'Ver', run: () => go('red') } }); } }
}

/* ───────── concha ───────── */
function healthPill() {
  if (!app.online) return { cls: 'bad', t: 'Sin conexión', tip: 'No llegan cambios en vivo: reintentando' };
  const ix = app.data && app.data.index; if (!ix) return { cls: 'warn', t: '…', tip: '' };
  if (ix.syncing || ix.progress) { const p = ix.progress; return { cls: 'work', t: p && p.total ? 'Indexando ' + Math.round(p.done / p.total * 100) + ' %' : 'Indexando…', tip: 'El índice trabaja en segundo plano: puedes seguir usando todo' }; }
  if (ix.last_error && !ix.running) return { cls: 'bad', t: 'Índice parado', tip: ix.last_error };
  if (app.liveRun) return { cls: 'work', t: 'Agente trabajando', tip: 'Míralo pensar en vivo: Cerebro → En vivo' };
  if (app.live && Date.now() - app.live < 8000) return { cls: 'work', t: 'Conversación en curso', tip: 'El agente está hablando: lo nuevo entra solo en el índice' };
  return { cls: '', t: 'Al día', tip: ix.last_sync ? 'Índice al día · ' + ago(ix.last_sync) : 'Índice listo' };
}
function pill() { const p = $('#mmPill'); if (!p) return; const hp = healthPill(); p.className = 'mm-pill ' + hp.cls; p.dataset.tip = hp.tip; $('.lbl', p).textContent = hp.t; }
function renderTop() {
  const top = $('#mmTop'); if (!top) return; const hp = healthPill(); const inbox = app.data ? app.data.overview.inbox : 0; const keep = $('#mmQuick'); const val = keep ? keep.value : ''; const had = document.activeElement === keep;
  top.innerHTML = `<div class="mm-brand"><div class="logo">${icon('brain')}</div><span>Memoria</span></div>
    <div class="mm-quick" id="mmQuickBox">${icon('sparkles', 'lead')}<input id="mmQuick" type="text" autocomplete="off" enterkeyhint="search" placeholder="Busca o apunta: «metricool», «recuerda que…», «siempre…»" aria-label="Buscar o apuntar"><div class="hint" id="mmQuickHint"></div></div>
    <div class="right">
      <button class="mm-pill ${hp.cls}" id="mmPill" data-go="salud" data-tip="${esc(hp.tip)}"><span class="dot"></span><span class="lbl">${esc(hp.t)}</span></button>
      <button class="sk-ib" id="mmInbox" aria-label="Bandeja" data-tip="Bandeja: lo que espera tu decisión">${icon('inbox')}${inbox ? `<span class="mm-badge">${inbox > 9 ? '9+' : inbox}</span>` : ''}</button>
      <button class="sk-ib" aria-label="Día / noche" data-tip="Día / noche" onclick="byToggleTheme()">${icon('sun')}</button>
      <button class="sk-btn primary" id="mmNew">${icon('plus')}<span>Nuevo</span></button>
    </div>`;
  const q = $('#mmQuick'); q.value = val; if (had) { q.focus(); q.setSelectionRange(val.length, val.length); }
  q.addEventListener('input', quickHint); q.addEventListener('focus', quickHint); q.addEventListener('blur', () => setTimeout(() => $('#mmQuickBox') && $('#mmQuickBox').classList.remove('open'), 180));
  q.addEventListener('keydown', (e) => { const box = $('#mmQuickBox'); const bs = $$('#mmQuickHint button'); let i = bs.findIndex((b) => b.classList.contains('on')); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!bs.length) return; e.preventDefault(); bs[i] && bs[i].classList.remove('on'); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length; bs[i].classList.add('on'); } else if (e.key === 'Enter') { e.preventDefault(); if (box.classList.contains('open') && bs[i]) bs[i].dispatchEvent(new MouseEvent('mousedown')); else quickDo('search'); } else if (e.key === 'Escape') { q.value = ''; q.blur(); } });
  $('#mmNew').onclick = (e) => SH.newMenu(e.currentTarget); $('#mmInbox').onclick = () => SH.inboxSheet();
  $$('[data-go]', top).forEach((b) => (b.onclick = () => (b.id === 'mmPill' && app.liveRun ? goLive() : go(b.dataset.go))));
}
/** ver al agente pensar en directo */
function goLive() { if (app.view === 'red' && mounted === 'red') RED.setMode('vivo'); else { app.red.view = 'vivo'; try { store.set('mm2_red', app.red); } catch {} go('red'); } }
function quickHint() {
  const box = $('#mmQuickBox'), hint = $('#mmQuickHint'); const text = ($('#mmQuick').value || '').trim(); if (!text) { box.classList.remove('open'); return; }
  const low = text.toLowerCase(); const wantsSave = /^(recuerda|acu[eé]rdate|apunta|anota|no olvides|guarda)\b/.test(low); const isRule = /^(siempre|nunca|jam[aá]s|a partir de ahora|de ahora en adelante|cada vez que)\b/.test(low); const aboutMe = /^(me llamo|mi nombre|soy |vivo en|prefiero|me gusta|no me gusta|mi )/.test(low);
  const opts = [['search', 'search', 'Buscar «' + short(text, 50) + '»', 'Intro']];
  if (isRule) opts.unshift(['instructions', 'signpost', 'Añadir a Instrucciones permanentes', 'Esencial']); if (aboutMe) opts.unshift(['user', 'user', 'Añadir a «Sobre ti»', 'Esencial']);
  const save = ['save', 'bookmark', 'Guardar como recuerdo', '']; if (wantsSave) opts.unshift(save); else opts.push(save);
  if (!isRule) opts.push(['instructions', 'signpost', 'Añadir a Instrucciones permanentes', 'Esencial']); if (!aboutMe) opts.push(['user', 'user', 'Añadir a «Sobre ti»', 'Esencial']);
  opts.push(['note', 'notebook-pen', 'Nueva nota «' + short(text, 40) + '»', ''], ['explain', 'sparkles', '¿Qué recordaría el agente con esto?', '']);
  hint.innerHTML = opts.map(([k, ic, l, s], i) => `<button data-q="${k}" class="${i === 0 ? 'on' : ''}">${icon(ic)}<span>${esc(l)}</span>${s ? `<small>${esc(s)}</small>` : ''}</button>`).join('');
  box.classList.add('open'); $$('[data-q]', hint).forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); quickDo(b.dataset.q); }));
}
async function quickDo(kind) {
  const input = $('#mmQuick'); const text = (input.value || '').trim(); if (!text) return; const clean = text.replace(/^(recuerda|acu[eé]rdate( de)?|apunta|anota|no olvides|guarda)\s+(que\s+)?/i, ''); const done = () => { input.value = ''; $('#mmQuickBox').classList.remove('open'); input.blur(); };
  if (kind === 'search') { done(); app.search.q = text; app.search.res = null; return go('buscar'); }
  if (kind === 'save') { done(); return SH.itemEditor(null, { text: clean }); }
  if (kind === 'instructions' || kind === 'user') { const r = await app.api('core_add', { block: kind, text: clean }); if (!r.ok) return fail(r); done(); toast(r.same ? 'Ya estaba en Esencial' : 'Añadido a «' + app.data.labels.core[kind] + '»: el agente lo llevará en cada conversación', { kind: 'ok', ms: 5000 }); return app.refresh(); }
  if (kind === 'note') { done(); app.notes.path = '__new__:' + clean; return go('notas'); }
  if (kind === 'explain') { done(); return SH.explainSheet(text); }
}
function renderNav() {
  const n = app.data ? app.data.overview.inbox + (app.data.overview.review.total ? 1 : 0) : 0;
  const btn = (v) => `<button class="${app.view === v.id ? 'on' : ''}" data-v="${v.id}" aria-label="${v.l}" aria-current="${app.view === v.id ? 'page' : 'false'}">${icon(v.ic)}<span>${v.l}</span>${v.id === 'inicio' && n ? `<span class="n">${n}</span>` : ''}</button>`;
  $('#mmRail').innerHTML = VIEWS.map(btn).join('');
  const more = !MOBILE_MAIN.includes(app.view);
  $('#mmTabs').innerHTML = VIEWS.filter((v) => MOBILE_MAIN.includes(v.id)).map(btn).join('') + `<button class="${more ? 'on' : ''}" data-more aria-label="Más">${icon('ellipsis')}<span>Más</span></button>`;
  $$('#mmRail [data-v], #mmTabs [data-v]').forEach((b) => (b.onclick = () => go(b.dataset.v)));   /* solo la navegación: nunca los botones de un panel abierto */
  const m = $('[data-more]', $('#mmTabs')); if (m) m.onclick = (e) => menu(VIEWS.filter((v) => !MOBILE_MAIN.includes(v.id)).map((v) => ({ label: v.l, icon: v.ic, checked: app.view === v.id, run: () => go(v.id) })), { anchor: e.currentTarget, align: 'end' });
}
export function go(v) {
  if (!VIEWS.some((x) => x.id === v)) v = 'inicio'; if (mounted && mounted !== v) { (mounted === 'red' ? RED : NOTAS).unmount(); mounted = null; }
  app.view = v; if (location.hash !== '#/' + v) history.replaceState(null, '', '#/' + v); render(); const view = $('#mmView'); if (view && v !== 'red' && v !== 'notas') view.scrollTop = 0;
}
app.go = go;
export function render() {
  renderNav(); const view = $('#mmView'); if (!view) return;
  if (!app.data) { view.classList.remove('fill'); view.innerHTML = `<div class="mm-page"><div class="mm-empty">${icon(app.stale ? 'rotate-cw' : 'triangle-alert')}<h3>${app.stale ? 'Falta reiniciar Bytgon' : app.serverless ? 'La memoria nueva necesita tu propio servidor' : 'No se pudo cargar la memoria'}</h3><p>${esc(app.loadError || '')}</p>${app.stale ? '<p class="small">La página ya es la nueva, pero el servidor en marcha sigue siendo el anterior. Reinicia el servicio (sudo systemctl restart bytgon) y recarga.</p>' : ''}${app.serverless ? '<p><a class="sk-btn" href="/brain-classic.html">Abrir la versión clásica</a></p>' : `<p><button class="sk-btn" id="mmRetry">${icon('refresh-cw')}Reintentar</button></p>`}</div></div>`; const rt = $('#mmRetry'); if (rt) rt.onclick = async () => { await load(); renderTop(); render(); }; return; }
  if (app.view === 'red') { if (mounted !== 'red') { mounted = 'red'; RED.mount(view); } return; }
  if (app.view === 'notas') { if (mounted !== 'notas') { mounted = 'notas'; NOTAS.mount(view); } return; }
  view.classList.remove('fill'); const keepScroll = view.scrollTop; const active = document.activeElement && document.activeElement.id; const sel = active && document.activeElement.selectionStart;
  ({ inicio: vInicio, esencial: vEsencial, recuerdos: vRecuerdos, buscar: vBuscar, tiempo: vTiempo, salud: vSalud, ajustes: vAjustes })[app.view]();
  view.scrollTop = keepScroll; if (active && $('#' + CSS.escape(active))) { const a = $('#' + CSS.escape(active)); if ((a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a !== document.activeElement) { a.focus(); try { a.setSelectionRange(sel == null ? a.value.length : sel, sel == null ? a.value.length : sel); } catch {} } }
}
function banners() {
  const d = app.data; const out = [];
  if (app.oldServer) out.push(`<div class="mm-banner" id="mmOldServer">${icon('rotate-cw')}<div class="grow"><b>Bytgon se ha actualizado y falta reiniciarlo.</b> Ya ves el Cerebro nuevo —se mueve, despliega constelaciones y deja buscar entre lo dibujado—, pero lo que depende del servidor (traer ideas que no están en el dibujo, los caminos, los descubrimientos, la historia, el directo del agente y las notas) se activa al reiniciar el servicio una vez (<span class="mono">sudo systemctl restart bytgon</span>).</div></div>`);
  else if (!d.agent_memory_build) out.push(`<div class="mm-banner">${icon('rotate-cw')}<div class="grow"><b>Falta reiniciar Bytgon para que el agente use esta memoria.</b> La suite ya funciona, pero el agente en marcha sigue con el sistema anterior: lo que guarde aparece aquí igual, aunque todavía no lleva consigo la memoria esencial ni la evocación nueva. Reinicia el servicio una vez (<span class="mono">sudo systemctl restart bytgon</span>).</div></div>`);
  else if (!d.boot) out.push(`<div class="mm-banner info">${icon('info')}<div class="grow">El motor de memoria se ha puesto en marcha al abrir esta página; tras el próximo reinicio arrancará solo con el servidor.</div></div>`);
  if (app.liveRun) out.push(`<div class="mm-banner info"><i class="mm-dotlive run"></i><div class="grow"><b>Tu agente está trabajando ahora.</b> Puedes verle pensar en directo —cada idea que nombra, cada herramienta que usa— y dejarle notas sin interrumpirle.</div><button class="sk-btn sm primary" data-live>${icon('activity')}Verlo en vivo</button></div>`);
  const c = d.connections; if (c && c.github && c.github.configured && c.github.hot) out.push(`<div class="mm-banner">${icon('cloud-upload')}<div class="grow"><b>GitHub está encendido «en caliente».</b> Cada guardado del panel hace además un commit. La memoria no lo necesita: vive en este servidor. Puedes apagarlo en Files Lab → Conexiones.</div></div>`);
  return out.join('');
}
function itemRow(it, { acts = true } = {}) {
  const T = TYPE[it.type] || TYPE.episodic; const k = KIND[it.kind]; const title = SH.itemTitle(it);
  return `<button class="mm-item ${it.state !== 'active' ? 'dim' : ''}" data-item="${esc(it.id)}"><div class="ic ${T.cls}">${icon(it.type === 'episodic' && k ? k.ic : T.ic)}</div><div class="mid"><div class="t">${esc(short(title, 260))}</div>${it.type === 'skill' ? `<div class="sn" style="-webkit-line-clamp:1">${esc(short((it.steps || []).join(' → '), 200))}</div>` : ''}<div class="d">${SH.stateTags(it)}<span>${it.type === 'episodic' && k ? esc(k.l) : esc(T.l)}</span><span title="${esc(it.ts)}">${fdate(it.ts)}</span>${it.prov ? `<span>${esc(provLabel(it.prov))}</span>` : `<span>${esc(who(it.by))}</span>`}${it.rc ? `<span>${icon('sparkles')}${it.rc}</span>` : ''}${(it.tags || []).slice(0, 3).map((t) => `<span>#${esc(t)}</span>`).join('')}</div></div>${acts ? `<div class="acts"><span class="sk-ib ${it.pin ? 'on' : ''}" role="button" tabindex="0" data-pin="${esc(it.id)}" aria-label="${it.pin ? 'Soltar' : 'Fijar'}" data-tip="${it.pin ? 'Soltar' : 'Fijar'}">${icon('pin')}</span></div>` : ''}</button>`;
}
function wireCommon(root) {
  $$('[data-item]', root).forEach((n) => n.addEventListener('click', (e) => { if (e.target.closest('[data-pin]')) return; SH.itemSheet(n.dataset.item); }));
  $$('[data-pin]', root).forEach((b) => b.addEventListener('click', async (e) => { e.stopPropagation(); const on = b.classList.contains('on'); const r = await app.api('item_update', { id: b.dataset.pin, patch: { pin: !on } }); if (!r.ok) return fail(r); app.refresh(); }));
}

/* ───────── Inicio ───────── */
function vInicio() {
  const d = app.data, o = d.overview, c = o.counts, ix = (d.index && d.index.index) || null; const chat = ix ? ix.classes.chat : null; const coreLines = Object.values(o.core).reduce((n, b) => n + b.entries, 0); const rv = o.review;
  const stat = (k, v, s, goTo) => `<button class="mm-stat" data-go="${goTo}"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s}</div></button>`;
  const inbox = o.inbox_items.map((s) => `<div class="mm-item" style="cursor:default" data-sug="${esc(s.id)}"><div class="ic user">${icon(s.block ? (BLOCK[s.block] || {}).ic || 'fingerprint' : 'bookmark')}</div><div class="mid"><div class="t" style="-webkit-line-clamp:3">${esc(s.text)}</div><div class="d"><span>${s.block ? 'Para «' + esc(d.labels.core[s.block]) + '»' : 'Como recuerdo'}</span><span>${esc(s.why || '')}</span></div></div><div class="acts"><button class="sk-btn sm primary" data-acc="${esc(s.id)}">${icon('check')}<span>Guardar</span></button><button class="sk-ib" data-dis="${esc(s.id)}" aria-label="Descartar" data-tip="Descartar">${icon('x')}</button></div></div>`).join('');
  const reviewBits = [[rv.duplicates, 'duplicado(s)'], [rv.expired_volatile + rv.expired, 'caducado(s)'], [rv.conflicts, 'contradicción(es)'], [rv.old_pins, 'fijado(s) antiguo(s)'], [rv.secrets, 'con posible clave']].filter((x) => x[0]).map((x) => x[0] + ' ' + x[1]).join(' · ');
  $('#mmView').innerHTML = `<div class="mm-page">
    <div class="mm-h"><h1>Memoria</h1><span class="sub">lo que tu agente sabe, aprende y recuerda — todo en tu servidor</span></div>${banners()}
    <div class="mm-stats">
      ${stat('Esencial', coreLines, coreLines ? 'líneas que lleva siempre consigo' : 'vacía: dile quién eres', 'esencial')}
      ${stat('Recuerdos vigentes', nfmt(c.live), `${c.episodic} apuntes · ${c.fact} hechos · ${c.skill} recetas`, 'recuerdos')}
      ${stat('Conversaciones', chat ? nfmt(ix.convs) : '—', chat ? nfmt(chat.docs) + ' mensajes en el índice' : 'preparando el índice…', 'tiempo')}
      ${stat('Notas', nfmt(o.notes), o.notes ? 'en tu cuaderno' : 'tu cuaderno enlazado', 'notas')}
    </div>
    ${o.inbox ? `<section class="mm-sec"><h2>${icon('inbox')}Espera tu decisión <span class="c">${o.inbox}</span><span class="grow"></span>${o.inbox > o.inbox_items.length ? `<button class="sk-btn xs" id="mmAllInbox">Ver todo</button>` : ''}</h2><div class="mm-list">${inbox}</div></section>` : ''}
    ${rv.total ? `<section class="mm-sec"><h2>${icon('recycle')}Para repasar <span class="c">${rv.total}</span></h2><button class="mm-item" id="mmReview"><div class="ic">${icon('recycle')}</div><div class="mid"><div class="t one">${esc(reviewBits)}</div><div class="d"><span>El repaso ordena sin borrar nada: lo que se archive se puede volver a activar.</span></div></div><div class="acts"><span class="sk-btn sm">Ver</span></div></button></section>` : ''}
    <section class="mm-sec"><h2>${icon('waypoints')}En qué andas estos días<span class="grow"></span><button class="sk-btn xs" data-go="red">Abrir la red</button></h2><div id="mmHot" class="mm-chips"><div class="mm-skel" style="width:100%;height:30px"></div></div></section>
    <section class="mm-sec"><h2>${icon('bookmark')}Lo último que aprendí</h2>${o.recent.length ? `<div class="mm-list">${o.recent.map((it) => itemRow(it)).join('')}</div>` : `<div class="mm-empty">${icon('bookmark')}<h3>Todavía no hay recuerdos</h3><p>Dile a tu agente «recuerda que…» o escribe arriba lo que quieras guardar.</p></div>`}</section>
    ${o.used.length ? `<section class="mm-sec"><h2>${icon('sparkles')}Lo que he usado hace poco</h2><div class="mm-list">${o.used.slice(0, 6).map((u) => `<div class="mm-item" style="cursor:default"><div class="ic">${icon(u.auto ? 'sparkles' : 'search')}</div><div class="mid"><div class="t one">«${esc(short(u.q, 110))}»</div><div class="d"><span>${ago(u.t)}</span><span>${u.auto ? 'evocado solo' : 'lo buscó el agente'}</span></div><div class="mm-chips" style="margin-top:5px">${u.items.map((x) => `<button class="mm-chip" data-item="${esc(x.id)}">${icon((TYPE[x.type] || TYPE.episodic).ic)}${esc(short(x.text, 60))}</button>`).join('')}</div></div></div>`).join('')}</div></section>` : ''}
  </div>`;
  const v = $('#mmView'); wireCommon(v); $$('[data-go]', v).forEach((b) => (b.onclick = () => go(b.dataset.go))); $$('[data-live]', v).forEach((b) => (b.onclick = goLive));
  $$('[data-acc]', v).forEach((b) => (b.onclick = async () => { const r = await app.api('inbox_resolve', { id: b.dataset.acc, do: 'accept' }); if (!r.ok) return fail(r); toast('Guardado', { kind: 'ok' }); app.refresh(); }));
  $$('[data-dis]', v).forEach((b) => (b.onclick = async () => { const r = await app.api('inbox_resolve', { id: b.dataset.dis, do: 'dismiss' }); if (r.ok) app.refresh(); }));
  const ai = $('#mmAllInbox'); if (ai) ai.onclick = () => SH.inboxSheet(); const rb = $('#mmReview'); if (rb) rb.onclick = () => SH.reviewSheet();
  hot();
}
let hotCache = null;
async function hot() {
  const paint = (r) => { const h = $('#mmHot'); if (!h) return; const up = r.nodes.filter((n) => n.up); const solid = r.nodes.filter((n) => n.df >= 2); const list = (up.length >= 6 ? up : solid.length >= 5 ? solid : r.nodes).slice(0, 18); h.innerHTML = list.length ? list.map((n) => `<button class="mm-chip" data-kw="${esc(n.label)}">${n.up ? icon('trending-up') : ''}${esc(n.label)} <small>${n.df}</small></button>`).join('') : '<span class="small muted">Cuando hables con tu agente, aquí aparecerán los temas de los últimos días.</span>'; $$('[data-kw]', h).forEach((b) => (b.onclick = () => { app.search.q = b.dataset.kw.includes(' ') ? '"' + b.dataset.kw + '"' : b.dataset.kw; app.search.res = null; go('buscar'); })); };
  const ver = app.data.index && app.data.index.index ? app.data.index.index.version : 0; if (hotCache && hotCache.ver === ver) return paint(hotCache.r);
  const r = await app.api('graph&sources=chat&nodes=40&since=' + (Date.now() - 21 * 86400000)); if (!r.ok) { const h = $('#mmHot'); if (h) h.innerHTML = '<span class="small muted">El índice aún se está preparando.</span>'; return; }
  hotCache = { ver, r }; if (app.view === 'inicio') paint(r);
}

/* ───────── Esencial ───────── */
let coreData = null;
async function vEsencial() {
  const v = $('#mmView'); if (!coreData) v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Esencial</h1></div><div class="mm-skel"></div><div class="mm-skel"></div></div>`;
  const r = await app.api('core'); if (app.view !== 'esencial') return; if (!r.ok) return fail(r); coreData = r; const c = r.core, u = r.usage; const pers = r.personality;
  v.innerHTML = `<div class="mm-page">
    <div class="mm-h"><h1>Esencial</h1><span class="sub">lo que tu agente lleva consigo en todas las conversaciones</span><span class="grow"></span><button class="sk-btn sm" id="mmCoreView">${icon('eye')}Así lo lee el agente</button></div>
    <div class="mm-banner info">${icon('info')}<div class="grow">Pocas líneas y claras. Esto no depende de que el agente «se acuerde»: viaja siempre con él. Tú las escribes aquí, o se lo dices en el chat («a partir de ahora…», «me llamo…») y él las apunta.</div></div>
    <div class="mm-core">${app.data.labels.blocks.map((b) => { const pct = Math.min(100, Math.round(u[b].used / u[b].budget * 100)); return `<section class="mm-block" data-block="${b}"><h3>${icon(BLOCK[b].ic)}${esc(r.labels[b])}<span class="grow"></span><span class="xs dim num">${u[b].used} / ${u[b].budget}</span></h3><div class="hint">${esc(BLOCK[b].hint)}</div><div class="mm-meter ${pct > 92 ? 'bad' : pct > 75 ? 'warn' : ''}" style="--p:${pct}%"><i></i></div>
      <div class="col" style="gap:5px" data-lines>${c.blocks[b].entries.map((e) => `<div class="mm-line" data-id="${esc(e.id)}"><textarea rows="1" aria-label="Línea">${esc(e.text)}</textarea><span class="by" title="${esc(fdate(e.ts, { time: true, year: true }))} · ${esc(who(e.by))}">${b === 'context' ? fdate(e.ts) : e.by === 'auto' ? 'captado' : e.by === 'agent' ? 'agente' : ''}</span><button class="sk-ib sm" data-del aria-label="Quitar" data-tip="Quitar">${icon('x')}</button></div>`).join('')}</div>
      <div class="mm-add"><input class="sk-in" placeholder="${esc(BLOCK[b].ph)}" aria-label="Añadir línea a ${esc(r.labels[b])}"><button class="sk-btn sm" data-add>${icon('plus')}Añadir</button></div></section>`; }).join('')}</div>
    ${pers && (pers.summary || pers.text) ? `<section class="mm-sec" style="margin-top:18px"><h2>${icon('sparkles')}Personalidad del dragón (avatar)</h2><div class="mm-panel"><div class="small">${esc(pers.summary || short(pers.text, 300))}</div><div class="row wrap" style="margin-top:10px;gap:6px"><a class="sk-btn sm" href="/avatar-lab.html" target="_top">${icon('external-link')}Abrir el Dragon Lab</a><button class="sk-btn sm" id="mmPersUse">${icon('fingerprint')}Usar como «Quién soy»</button><span class="xs dim">Es lo que el agente escribió de sí mismo para su avatar${pers.at ? ' (' + fdate(pers.at, { year: true }) + ')' : ''}. No afecta a su comportamiento hasta que lo pases a Esencial.</span></div></div></section>` : ''}
  </div>`;
  const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
  $$('.mm-block', v).forEach((blk) => { const b = blk.dataset.block; const lines = $('[data-lines]', blk);
    const save = async () => { const entries = $$('.mm-line', lines).map((l) => ({ id: l.dataset.id || undefined, text: $('textarea', l).value })); const x = await app.api('core_set', { block: b, entries }); if (!x.ok) { fail(x); return false; } coreData = null; app.reloadState(); return x; };
    $$('.mm-line', blk).forEach((l) => { const t = $('textarea', l); grow(t); const orig = t.value; t.addEventListener('input', () => grow(t)); t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); t.blur(); } else if (e.key === 'Escape') { t.value = orig; grow(t); t.blur(); } }); t.addEventListener('blur', async () => { if (t.value.trim() === orig.trim()) return; const x = await save(); if (x) { toast('Guardado', { kind: 'ok', ms: 1400 }); vEsencial(); } else { t.value = orig; grow(t); } }); $('[data-del]', l).onclick = async () => { const text = t.value; l.remove(); const x = await save(); if (x) { undoToast('Línea quitada', async () => { await app.api('core_add', { block: b, text }); coreData = null; vEsencial(); app.reloadState(); }); vEsencial(); } }; });
    const inp = $('.mm-add input', blk); const add = async () => { const text = inp.value.trim(); if (!text) return inp.focus(); const x = await app.api('core_add', { block: b, text }); if (!x.ok) return fail(x); inp.value = ''; toast(x.same ? 'Ya estaba' : x.replaced ? 'Sustituye a una línea parecida' : 'Añadido', { kind: 'ok', ms: 1800 }); coreData = null; app.reloadState(); await vEsencial(); const again = $(`.mm-block[data-block="${b}"] .mm-add input`); if (again) again.focus(); };
    $('[data-add]', blk).onclick = add; inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }); });
  $('#mmCoreView').onclick = () => dialog({ title: 'Así lo lee el agente', sub: r.render ? r.render.length + ' caracteres en cada conversación nueva' : 'Ahora mismo no lleva nada', body: `<pre class="mm-pre">${esc(r.render || '(vacío: el agente no recibe ninguna línea permanente)')}</pre><div class="sk-hint">Se añade al contexto al empezar cada conversación. Si lo cambias a mitad de una, el agente recibe la versión nueva en su siguiente mensaje.</div>`, width: 680, buttons: [{ label: 'Cerrar', value: null }] });
  const pu = $('#mmPersUse'); if (pu) pu.onclick = async () => { const x = await app.api('core_add', { block: 'identity', text: short(pers.summary || pers.text, 480) }); if (!x.ok) return fail(x); toast('Añadido a «Quién soy»', { kind: 'ok' }); coreData = null; vEsencial(); app.reloadState(); };
}

/* ───────── Recuerdos ───────── */
let itemsReq = 0;
async function vRecuerdos() {
  const v = $('#mmView'); const f = app.items; const c = app.data.overview.counts; const my = ++itemsReq;
  const head = `<div class="mm-h"><h1>Recuerdos</h1><span class="sub">${nfmt(c.live)} vigentes · ${c.pinned} fijados</span><span class="grow"></span><button class="sk-btn sm" id="mmExplain">${icon('sparkles')}<span>Probar evocación</span></button><button class="sk-btn sm" id="mmRev">${icon('recycle')}<span>Repaso</span></button></div>
    <div class="mm-filters"><div class="mm-seg" id="mmTab">${[['recuerdos', 'Recuerdos'], ['diario', 'Diario'], ['kv', 'Clave-valor'], ['historial', 'Historial']].map(([k, l]) => `<button data-tab="${k}" class="${f.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>`;
  if (f.tab !== 'recuerdos') { v.innerHTML = `<div class="mm-page">${head}<div id="mmSub"><div class="mm-skel"></div><div class="mm-skel"></div></div></div>`; wireHead(); return subTab(f.tab, my); }
  const chip = (key, val, label, n) => `<button class="mm-fchip ${f[key] === val ? 'on' : ''}" data-f="${key}" data-val="${esc(val)}">${label}${n != null ? ` <span class="c">${n}</span>` : ''}</button>`;
  const prevList = $('#mmItems') ? $('#mmItems').innerHTML : '<div class="mm-skel"></div><div class="mm-skel"></div><div class="mm-skel"></div>';
  v.innerHTML = `<div class="mm-page">${head}
    <div class="mm-filters">${chip('type', '', 'Todo', c.live)}${chip('type', 'episodic', 'Apuntes', c.episodic)}${chip('type', 'fact', 'Hechos', c.fact)}${chip('type', 'skill', 'Recetas', c.skill)}<span style="width:8px"></span>${chip('state', 'active', 'Vigentes')}${chip('state', 'stale', 'Antiguos', c.stale)}${chip('state', 'volatile', 'Volátiles', c.volatile)}${chip('state', 'old', 'Sustituidos', c.superseded + c.expired)}<button class="mm-fchip ${f.pinned ? 'on' : ''}" data-pinned>${icon('pin')}Fijados</button></div>
    <div class="mm-filters"><div class="mm-search"><input id="mmItemsQ" type="search" placeholder="Filtrar recuerdos…" value="${esc(f.q)}" autocomplete="off" aria-label="Filtrar recuerdos">${icon('search')}</div><select class="sk-in" id="mmSort" style="width:auto;height:34px;border-radius:999px" aria-label="Orden"><option value="recent">Recientes primero</option><option value="important">Importantes primero</option><option value="used">Más usados</option><option value="old">Más antiguos</option></select><span id="mmFacets" class="row wrap" style="gap:5px"></span></div>
    <div class="mm-list" id="mmItems">${prevList}</div></div>`;
  wireHead(); $('#mmSort').value = f.sort; $('#mmSort').onchange = (e) => { f.sort = e.target.value; vRecuerdos(); };
  $$('[data-f]', v).forEach((b) => (b.onclick = () => { f[b.dataset.f] = b.dataset.val; vRecuerdos(); })); $('[data-pinned]', v).onclick = () => { f.pinned = !f.pinned; vRecuerdos(); };
  const q = $('#mmItemsQ'); q.oninput = debounce(() => { f.q = q.value.trim(); vRecuerdos(); }, 240);
  const p = new URLSearchParams({ state: f.state, sort: f.sort, limit: '250' }); if (f.type) p.set('type', f.type); if (f.kind) p.set('kind', f.kind); if (f.tag) p.set('tag', f.tag); if (f.pinned) p.set('pinned', '1'); if (f.q) p.set('q', f.q);
  const r = await app.api('items&' + p.toString()); if (my !== itemsReq || app.view !== 'recuerdos') return; const list = $('#mmItems'); if (!list) return; if (!r.ok) { list.innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`; return; }
  list.innerHTML = r.items.length ? r.items.map((it) => itemRow(it)).join('') + (r.total > r.items.length ? `<div class="small muted" style="text-align:center;padding:8px">Se muestran ${r.items.length} de ${nfmt(r.total)}. Afina con el filtro.</div>` : '') : `<div class="mm-empty">${icon('bookmark')}<h3>${f.q || f.type || f.state !== 'active' || f.pinned || f.kind || f.tag ? 'Nada con esos filtros' : 'Todavía no hay recuerdos'}</h3><p>${f.q ? 'Prueba con otras palabras, o búscalo en todas las conversaciones desde Buscar.' : 'Pulsa «Nuevo» o dile al agente «recuerda que…».'}</p></div>`;
  wireCommon(list);
  const fc = $('#mmFacets'); const kinds = Object.entries(r.facets.kinds).sort((a, b) => b[1] - a[1]).slice(0, 6); const tags = Object.entries(r.facets.tags).sort((a, b) => b[1] - a[1]).slice(0, 6);
  fc.innerHTML = (f.kind ? `<button class="mm-fchip on" data-k="">${esc((KIND[f.kind] || {}).l || f.kind)} ${icon('x')}</button>` : kinds.filter(([k]) => k !== 'note' && k !== 'recipe' && k !== 'fact').map(([k, n]) => `<button class="mm-fchip" data-k="${esc(k)}">${icon((KIND[k] || KIND.note).ic)}${esc((KIND[k] || {}).l || k)} <span class="c">${n}</span></button>`).join('')) + (f.tag ? `<button class="mm-fchip on" data-t="">#${esc(f.tag)} ${icon('x')}</button>` : tags.map(([t, n]) => `<button class="mm-fchip" data-t="${esc(t)}">#${esc(t)} <span class="c">${n}</span></button>`).join(''));
  $$('[data-k]', fc).forEach((b) => (b.onclick = () => { f.kind = b.dataset.k; vRecuerdos(); })); $$('[data-t]', fc).forEach((b) => (b.onclick = () => { f.tag = b.dataset.t; vRecuerdos(); }));
}
function wireHead() { $('#mmExplain').onclick = () => SH.explainSheet(); $('#mmRev').onclick = () => SH.reviewSheet(); $$('#mmTab [data-tab]').forEach((b) => (b.onclick = () => { app.items.tab = b.dataset.tab; vRecuerdos(); })); }
async function subTab(tab, my) {
  const box = () => $('#mmSub'); const alive = () => my === itemsReq && app.view === 'recuerdos' && box();
  if (tab === 'diario') { const r = await app.api('diary'); if (!alive()) return; if (!r.ok) return (box().innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`); const es = r.entries.slice().sort((a, b) => (a.ts < b.ts ? 1 : -1)); box().innerHTML = es.length ? `<div class="mm-banner info">${icon('book-text')}<div class="grow">Este es el diario del sistema anterior (${es.length} entradas en ${r.days.length} días). Se conserva tal cual, el agente lo sigue encontrando al buscar, y lo nuevo se guarda ya como recuerdos.</div></div><div class="mm-list">${es.map((e) => `<button class="mm-item" data-d="${esc(e.id)}"><div class="ic note">${icon('book-text')}</div><div class="mid"><div class="t">${esc(short(e.text, 240))}</div><div class="d"><span>${fdate(e.date, { year: true })}</span><span>${esc(e.role)}</span>${e.keywords.slice(0, 4).map((k) => `<span>#${esc(k)}</span>`).join('')}</div></div></button>`).join('')}</div>` : `<div class="mm-empty">${icon('book-text')}<h3>No hay diario anterior</h3></div>`; $$('[data-d]', box()).forEach((b) => (b.onclick = () => SH.openHit({ type: 'mem', ref: b.dataset.d }))); return; }
  if (tab === 'kv') { const r = await app.api('kv'); if (!alive()) return; if (!r.ok) return (box().innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`); box().innerHTML = `<div class="mm-banner info">${icon('key-round')}<div class="grow">Una cajita de ajustes que el agente usa con <span class="mono">memory_set</span> / <span class="mono">memory_get</span>. No es para conocimiento. Los valores con pinta de clave nunca se enseñan.</div></div>` + (r.keys.length ? `<div class="mm-list">${r.keys.map((k) => `<div class="mm-item" style="cursor:default"><div class="ic ${k.secret ? 'user' : ''}">${icon(k.secret ? 'lock' : 'key-round')}</div><div class="mid"><div class="t one mono">${esc(k.key)}</div><div class="sn" style="-webkit-line-clamp:1">${k.secret ? 'valor oculto (' + k.size + ' caracteres) — los secretos deberían vivir en el .env del servidor' : esc(k.preview)}</div></div><div class="acts"><button class="sk-ib" data-kd="${esc(k.key)}" aria-label="Borrar" data-tip="Borrar">${icon('trash-2')}</button></div></div>`).join('')}</div>` : `<div class="mm-empty">${icon('key-round')}<h3>Vacío</h3></div>`); $$('[data-kd]', box()).forEach((b) => (b.onclick = async () => { if (!(await confirm({ title: 'Borrar «' + b.dataset.kd + '»', text: 'El agente dejará de encontrar esta clave. No se puede deshacer.', ok: 'Borrar', danger: true }))) return; const x = await app.api('kv_delete', { key: b.dataset.kd }); if (x.ok) { toast('Borrada', { kind: 'ok' }); vRecuerdos(); } })); return; }
  const r = await app.api('history&limit=150'); if (!alive()) return; if (!r.ok) return (box().innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`); box().innerHTML = r.events.length ? `<div class="mm-list">${SH.historyList(r.events)}</div>` : `<div class="mm-empty">${icon('history')}<h3>Sin movimientos todavía</h3><p>Aquí queda apuntado cada cambio de la memoria: quién guardó, editó u olvidó qué, y cuándo. Lo olvidado se puede recuperar.</p></div>`; SH.wireHistory(box());
}

/* ───────── Buscar ───────── */
let searchReq = 0;
function vBuscar() {
  const v = $('#mmView'); const s = app.search; const cls = (app.data.index && app.data.index.index && app.data.index.index.classes) || {}; const avail = Object.keys(SOURCE).filter((k) => cls[k] && cls[k].docs);
  v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Buscar</h1><span class="sub">en todo lo que habéis hablado, tus notas y lo que el agente recuerda</span></div>
    <div class="mm-filters"><div class="mm-search" style="max-width:none;flex:1 1 100%"><input id="mmSQ" type="search" placeholder="Escribe y pulsa Intro…  «frase exacta»  -excluir  rol:usuario  desde:2026-10  tipo:nota  #etiqueta" value="${esc(s.q)}" autocomplete="off" enterkeyhint="search" aria-label="Buscar" style="height:40px;font-size:15px">${icon('search')}</div></div>
    <div class="mm-filters" id="mmSFac">${avail.map((k) => `<button class="mm-fchip ${!s.sources.length || s.sources.includes(k) ? 'on' : ''}" data-s="${k}">${icon(SOURCE[k].ic)}${SOURCE[k].l}</button>`).join('')}</div>
    <div id="mmSRes" class="mm-list"></div></div>`;
  const q = $('#mmSQ'); q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); s.q = q.value.trim(); s.res = null; runSearch(); } }); q.addEventListener('input', debounce(() => { if (q.value.trim().length >= 3 && q.value.trim() !== s.q) { s.q = q.value.trim(); s.res = null; runSearch(); } }, 420));
  $$('[data-s]', v).forEach((b) => (b.onclick = () => { const k = b.dataset.s; let cur = s.sources.length ? s.sources.slice() : avail.slice(); if (cur.includes(k)) cur = cur.filter((x) => x !== k); else cur.push(k); if (!cur.length) cur = [k]; s.sources = cur.length === avail.length ? [] : cur; s.res = null; vBuscar(); runSearch(); }));
  if (s.res) paintSearch(); else if (s.q) runSearch(); else { $('#mmSRes').innerHTML = `<div class="mm-empty">${icon('search')}<h3>¿Dónde hablamos de…?</h3><p>Encuentra cualquier cosa dicha en una conversación, aunque haga meses. Sin acentos ni mayúsculas. Si pones varias palabras, tienen que estar todas.</p><div class="mm-chips" style="justify-content:center;margin-top:8px">${['"frase exacta"', '-excluir', 'rol:usuario', 'rol:agente', 'desde:30d', 'tipo:recuerdo', 'tipo:nota'].map((x) => `<button class="mm-chip mono" data-op="${esc(x)}">${esc(x)}</button>`).join('')}</div></div>`; $$('[data-op]', v).forEach((b) => (b.onclick = () => { q.value = (q.value + ' ' + (window.BytgonI18n ? window.BytgonI18n.t(b.dataset.op) : b.dataset.op)).trim(); q.focus(); })); if (!narrow()) q.focus(); }
}
async function runSearch(more = false) {
  const s = app.search; const box = $('#mmSRes'); if (!box || !s.q) return; const my = ++searchReq; if (!more) box.innerHTML = '<div class="mm-skel"></div><div class="mm-skel"></div><div class="mm-skel"></div>';
  const off = more && s.res ? s.res.hits.length : 0; const r = await app.api('search&q=' + encodeURIComponent(s.q) + '&k=30&offset=' + off + (s.sources.length ? '&sources=' + s.sources.join(',') : '')); if (my !== searchReq || app.view !== 'buscar') return;
  if (!r.ok) { box.innerHTML = `<div class="mm-empty">${icon('triangle-alert')}<h3>No se pudo buscar</h3><p>${esc(r.error)}</p></div>`; return; }
  if (more && s.res) { r.hits = s.res.hits.concat(r.hits); } s.res = r; paintSearch();
}
function paintSearch() {
  const s = app.search, r = s.res; const box = $('#mmSRes'); if (!box || !r) return; const words = (r.query && r.query.terms) || [];
  const icOf = (h) => (h.type === 'chat' ? (h.role === 'user' ? ['user', 'user'] : ['bot', '']) : h.type === 'mem' ? ['brain', 'fact'] : h.type === 'note' ? ['notebook-pen', 'note'] : h.type === 'code' ? ['file-code', 'code'] : h.type === 'tool' ? ['wrench', 'code'] : ['file-text', 'note']);
  const lab = (h) => (h.type === 'chat' ? (h.role === 'user' ? 'Tú' : 'Agente') + (h.conv_title ? ' · ' + short(h.conv_title, 50) : '') : h.type === 'mem' ? (h.role === 'core' ? 'Esencial · ' + (h.title || '') : h.role === 'diary' ? h.title || 'Diario' : h.role === 'fact' ? 'Hecho' : h.role === 'skill' ? 'Receta · ' + (h.title || '') : 'Recuerdo') : h.type === 'tool' ? 'Herramienta ' + (h.title || '') : (h.title || h.path || ''));
  box.innerHTML = r.hits.length ? `<div class="small muted" style="padding:0 2px 4px">${nfmt(r.total)} resultado${r.total === 1 ? '' : 's'} · ${r.took_ms} ms${r.mode === 'any' ? ' · ningún sitio tiene todas las palabras: se muestran los que tienen alguna' : ''}${Object.keys(r.by_type || {}).length > 1 ? ' · ' + Object.entries(r.by_type).map(([k, n]) => n + ' ' + (SOURCE[k] || { l: k }).l.toLowerCase()).join(', ') : ''}</div>` +
    r.hits.map((h, i) => { const [ic, c] = icOf(h); return `<button class="mm-item" data-hit="${i}"><div class="ic ${c}">${icon(ic)}</div><div class="mid"><div class="d" style="margin:0 0 2px"><b style="color:var(--ink)">${esc(lab(h))}</b>${h.ts ? `<span>${fdate(h.ts, { year: true })}</span>` : ''}${h.path && h.type !== 'chat' && h.type !== 'tool' && h.type !== 'note' ? `<span class="mono">${esc(short(h.path, 50))}${h.line ? ':' + h.line : ''}</span>` : ''}${h.auto ? tag('automático', 'gone') : ''}</div><div class="sn">${hl(h.snippet, h.marks)}</div></div></button>`; }).join('') + (r.total > r.hits.length ? `<button class="sk-btn" id="mmSMore" style="align-self:center;margin-top:6px">Más resultados</button>` : '')
    : `<div class="mm-empty">${icon('search')}<h3>Nada para «${esc(short(s.q, 60))}»</h3><p>Prueba con menos palabras o con otra forma de decirlo. ${app.data.settings.index.docs ? '' : 'Los documentos y el código no se buscan hasta que los actives en Ajustes → Fuentes.'}</p></div>`;
  $$('[data-hit]', box).forEach((b) => (b.onclick = () => SH.openHit(r.hits[Number(b.dataset.hit)], words))); const m = $('#mmSMore'); if (m) m.onclick = () => runSearch(true);
}

/* ───────── Tiempo ───────── */
let tlData = null;
async function vTiempo() {
  const v = $('#mmView'); if (!tlData) v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Tiempo</h1></div><div class="mm-skel" style="height:120px"></div></div>`;
  const ver = app.data.index && app.data.index.index ? app.data.index.index.version : 0; if (!tlData || tlData.ver !== ver) { const r = await app.api('timeline&tz=' + app.tz); if (app.view !== 'tiempo') return; if (!r.ok) return fail(r); tlData = { ver, days: r.days }; }
  const days = tlData.days; const by = new Map(days.map((d) => [d.day, d])); const today = new Date(); const start = new Date(today); start.setDate(start.getDate() - 7 * 30 + 1); start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const mx = Math.max(1, ...days.map((d) => d.user + d.assistant)); const cells = []; for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) { const k = dayKey(d.getTime()); const x = by.get(k); const n = x ? x.user + x.assistant : 0; const lv = !n ? 0 : n > mx * 0.6 ? 4 : n > mx * 0.3 ? 3 : n > mx * 0.1 ? 2 : 1; cells.push(`<i class="${lv ? 'l' + lv : ''} ${k === app.time.day ? 'on' : ''}" data-day="${k}" title="${fdate(d.getTime(), { year: true })}: ${n} mensajes${x && x.mem ? ' · ' + x.mem + ' recuerdos' : ''}"></i>`); }
  if (!app.time.day && days.length) app.time.day = days[days.length - 1].day;
  const recent = days.slice().reverse().slice(0, 40);
  v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Tiempo</h1><span class="sub">${days.length} días con actividad${days.length ? ' desde el ' + fdate(days[0].day + 'T12:00:00', { year: true }) : ''}</span><span class="grow"></span><button class="sk-btn sm" id="mmToday">${icon('notebook-pen')}Nota de hoy</button></div>
    <div class="mm-panel" style="margin-bottom:14px"><div class="mm-heat" id="mmHeat">${cells.join('')}</div><div class="xs dim">Cada cuadro es un día; más azul, más conversación. Toca uno para ver qué pasó.</div></div>
    <div class="mm-cols" style="grid-template-columns:minmax(0,300px) minmax(0,1fr)" id="mmTCols"><div class="mm-list" id="mmDays">${recent.map((d) => `<button class="mm-item ${d.day === app.time.day ? 'on' : ''}" data-day="${d.day}" style="${d.day === app.time.day ? 'box-shadow:inset 0 0 0 2px var(--blue)' : ''}"><div class="mid"><div class="t one">${fdate(d.day + 'T12:00:00', { year: true })}</div><div class="d"><span>${d.user + d.assistant} mensajes</span>${d.convs ? `<span>${d.convs} conv.</span>` : ''}${d.mem ? `<span>${icon('bookmark')}${d.mem}</span>` : ''}${d.note ? `<span>${icon('notebook-pen')}${d.note}</span>` : ''}</div></div></button>`).join('') || `<div class="mm-empty">${icon('calendar-days')}<h3>Aún no hay días</h3></div>`}</div><div id="mmDay"></div></div></div>`;
  if (narrow()) $('#mmTCols').style.gridTemplateColumns = 'minmax(0,1fr)';
  $$('[data-day]', v).forEach((b) => (b.onclick = () => { app.time.day = b.dataset.day; vTiempo(); })); $('#mmToday').onclick = () => { app.notes.path = '__daily__'; go('notas'); };
  const h = $('#mmHeat'); h.scrollLeft = h.scrollWidth; if (app.time.day) dayDetail(app.time.day);
}
async function dayDetail(day) {
  const box = $('#mmDay'); if (!box) return; box.innerHTML = '<div class="mm-skel"></div><div class="mm-skel"></div>'; const r = await app.api('day&day=' + day + '&tz=' + app.tz); if (app.view !== 'tiempo' || app.time.day !== day || !$('#mmDay')) return; if (!r.ok) { box.innerHTML = `<div class="mm-empty">${esc(r.error)}</div>`; return; }
  box.innerHTML = `<div class="mm-panel"><h3>${icon('calendar-days')}${fdate(day + 'T12:00:00', { year: true })}<span class="grow"></span><span class="xs dim">${r.messages} mensajes</span></h3>
    ${r.ideas.length ? `<div class="mm-chips" style="margin-bottom:12px">${r.ideas.map((i) => `<button class="mm-chip" data-idea="${esc(i.label)}">${esc(i.label)}</button>`).join('')}</div>` : ''}
    <div class="col" style="gap:6px">${r.convs.map((c) => `<button class="mm-ctx" data-conv="${esc(c.id)}" data-mid="${esc(c.mid || '')}"><div class="m"><span>${new Date(c.first).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</span><span>${c.n} mensajes</span></div><b>${esc(short(c.title || c.opener || 'Conversación', 90))}</b>${c.opener && c.opener !== c.title ? `<div class="small muted">${esc(short(c.opener, 150))}</div>` : ''}</button>`).join('') || '<div class="small dim">Sin conversaciones ese día.</div>'}</div>
    ${r.mem.length ? `<div class="xs dim b" style="text-transform:uppercase;letter-spacing:.06em;margin:14px 0 5px">Lo que se guardó</div><div class="col" style="gap:5px">${r.mem.map((m) => `<button class="mm-ctx" data-ref="${esc(m.ref)}">${esc(short(m.title ? m.title + ': ' + m.text : m.text, 170))}</button>`).join('')}</div>` : ''}
    ${r.notes.length ? `<div class="xs dim b" style="text-transform:uppercase;letter-spacing:.06em;margin:14px 0 5px">Notas tocadas</div><div class="mm-chips">${r.notes.map((n) => `<button class="mm-chip" data-note="${esc(n.path)}">${icon('notebook-pen')}${esc(n.title)}</button>`).join('')}</div>` : ''}</div>`;
  $$('[data-conv]', box).forEach((b) => (b.onclick = () => SH.convSheet(b.dataset.conv, b.dataset.mid))); $$('[data-ref]', box).forEach((b) => (b.onclick = () => SH.openHit({ type: 'mem', ref: b.dataset.ref })));
  $$('[data-note]', box).forEach((b) => (b.onclick = () => { app.notes.path = b.dataset.note; go('notas'); })); $$('[data-idea]', box).forEach((b) => (b.onclick = () => { app.search.q = b.dataset.idea.includes(' ') ? '"' + b.dataset.idea + '"' : b.dataset.idea; app.search.res = null; go('buscar'); }));
}

/* ───────── Salud ───────── */
async function vSalud() {
  const v = $('#mmView'); if (!app.health) v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Salud</h1></div><div class="mm-skel"></div><div class="mm-skel"></div></div>`;
  const r = await app.api('health'); if (app.view !== 'salud') return; if (!r.ok) return fail(r); app.health = r; const ix = r.index.index; const cn = r.connections; const dg = app.diag;
  const srcRow = (k) => { const c = ix ? ix.classes[k] : null; const on = app.data.settings.index[SRC_KEY[k]] !== false && (k === 'chat' || k === 'note' || k === 'mem' || app.data.settings.index[SRC_KEY[k]]); return `<tr><td>${icon(SOURCE[k].ic)} ${SOURCE[k].l}</td><td>${on ? tag('activa', 'ok') : tag('apagada', 'gone')}</td><td class="num">${c ? nfmt(c.docs) : '—'}</td><td class="num">${c && c.files ? nfmt(c.files) : '—'}</td><td class="num">${c && c.ms ? c.ms + ' ms' : '—'}</td></tr>`; };
  const tests = dg ? dg.tests.map((t) => `<div class="mm-dg ${t.ok ? 'ok' : 'bad'}"><div class="ic">${icon(t.ok ? 'check' : 'x')}</div><div><div class="t">${esc(t.title)}</div><div class="d">${esc(t.detail)}</div></div><span class="xs dim num">${t.ms} ms</span></div>`).join('') : '';
  v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Salud</h1><span class="sub">la memoria vive en tu servidor y no depende de nadie más</span></div>${banners()}
    <div class="mm-stats">
      <div class="mm-stat" style="cursor:default"><div class="k">Motor de memoria</div><div class="v">${r.started ? 'Activo' : 'Parado'}</div><div class="s">${r.boot ? 'arranca con el servidor' : 'arrancó al abrir la suite'} · v${esc(r.build)}</div></div>
      <div class="mm-stat" style="cursor:default"><div class="k">Índice</div><div class="v">${r.index.syncing ? 'Trabajando' : r.index.running ? 'Al día' : 'En reposo'}</div><div class="s">${r.index.last_sync ? 'puesto al día ' + ago(r.index.last_sync) : 'aún sin leer'}${ix ? ' · ' + ix.heap_mb + ' MB' : ''}</div></div>
      <div class="mm-stat" style="cursor:default"><div class="k">Servicios externos</div><div class="v">Ninguno</div><div class="s">${cn ? 'GitHub ' + (cn.github.configured && cn.github.enabled ? (cn.github.hot ? 'en caliente' : 'solo espejo') : 'apagado') + ' · Vercel ' + (cn.vercel.configured && cn.vercel.enabled ? 'encendido' : 'apagado') : ''}</div></div>
      <div class="mm-stat" style="cursor:default"><div class="k">Disco libre</div><div class="v">${r.disk ? String(r.disk.free_gb).replace('.', ',') + ' GB' : '—'}</div><div class="s">la memoria ocupa ${bytes(r.sizes.episodic + r.sizes.semantic + r.sizes.skill + r.sizes.core + r.sizes.notes.bytes + r.sizes.data.bytes)}</div></div>
    </div>
    <section class="mm-sec"><h2>${icon('stethoscope')}Probar el sistema<span class="grow"></span><button class="sk-btn sm primary" id="mmDiag">${icon('play')}Probar ahora</button></h2>${tests ? `<div class="col" style="gap:6px">${tests}</div>` : `<div class="mm-panel small muted">Guarda un recuerdo de prueba, lo evoca, lo busca en el índice y lo borra, todo sobre tu instalación real y sin dejar rastro. Tarda menos de un segundo y no gasta nada.</div>`}</section>
    <div class="mm-cols">
      <div class="mm-panel"><h3>${icon('database')}Fuentes del índice</h3><table class="mm-table"><thead><tr><th>Fuente</th><th></th><th class="num">Trozos</th><th class="num">Archivos</th><th class="num">Última</th></tr></thead><tbody>${Object.keys(SOURCE).map(srcRow).join('')}</tbody></table><div class="row wrap" style="margin-top:10px;gap:6px"><button class="sk-btn sm" id="mmSync">${icon('refresh-cw')}Poner al día</button><button class="sk-btn sm" id="mmReindex">${icon('rotate-cw')}Releer todo</button><button class="sk-btn sm" data-go="ajustes">${icon('settings')}Elegir fuentes</button></div><div class="sk-hint" style="margin-top:8px">${ix ? nfmt(ix.terms) + ' palabras distintas · ' + nfmt(ix.convs) + ' conversaciones' : ''}${r.index.crashes ? ' · el índice se ha reiniciado ' + r.index.crashes + ' vez/veces' : ''}</div></div>
      <div class="mm-panel"><h3>${icon('folder')}Dónde está todo</h3><div class="mm-rowset">
        <div class="ln"><div class="grow">Recuerdos, hechos y recetas<small class="mono">memory/layers/</small></div><b>${bytes(r.sizes.episodic + r.sizes.semantic + r.sizes.skill)}</b></div>
        <div class="ln"><div class="grow">Esencial<small class="mono">memory/core.json</small></div><b>${bytes(r.sizes.core)}</b></div>
        <div class="ln"><div class="grow">Notas<small class="mono">memory/notes/ · ${r.sizes.notes.files} archivos</small></div><b>${bytes(r.sizes.notes.bytes)}</b></div>
        <div class="ln"><div class="grow">Índice y registros (se rehacen solos)<small class="mono">data/memory/</small></div><b>${bytes(r.sizes.data.bytes)}</b></div>
        ${r.sizes.diary.files ? `<div class="ln"><div class="grow">Diario anterior<small class="mono">.skills/memory_v2/</small></div><b>${bytes(r.sizes.diary.bytes)}</b></div>` : ''}</div>
        <div class="row wrap" style="margin-top:12px;gap:6px"><button class="sk-btn sm" id="mmExport">${icon('download')}Exportar copia</button><button class="sk-btn sm" id="mmImport">${icon('upload')}Importar</button><button class="sk-btn sm" id="mmRev2">${icon('recycle')}Repaso</button></div><div class="sk-hint" style="margin-top:8px">Son archivos de texto normales: se pueden leer, copiar y abrir con otras herramientas (las notas, con Obsidian).</div></div>
    </div>
    ${r.legacy.length ? `<section class="mm-sec" style="margin-top:16px"><h2>${icon('recycle')}Restos del sistema anterior</h2><div class="mm-panel"><div class="mm-rowset">${r.legacy.map((l) => `<div class="ln"><div class="grow">${esc(l.what)}<small>${l.files} archivo(s) que ya no usa nadie</small></div><b>${bytes(l.bytes)}</b></div>`).join('')}</div><div class="row" style="margin-top:10px"><button class="sk-btn sm danger" id="mmClean">${icon('trash-2')}Limpiar…</button><span class="xs dim">No se borra nada sin que lo confirmes por escrito.</span></div></div></section>` : ''}
  </div>`;
  $$('[data-go]', v).forEach((b) => (b.onclick = () => go(b.dataset.go)));
  $('#mmDiag').onclick = async (e) => { const b = e.currentTarget; b.disabled = true; b.innerHTML = '<span class="sk-spin" style="width:14px;height:14px;border-width:2px"></span> Probando…'; const x = await app.api('diagnose', {}); app.diag = x.tests ? x : null; if (!x.tests) fail(x); else toast(x.ok ? 'Todo en orden' : 'Algo no ha ido bien: mira el detalle', { kind: x.ok ? 'ok' : 'bad' }); vSalud(); };
  $('#mmSync').onclick = async () => { toast('Poniendo al día…', { kind: 'info', ms: 1500 }); const x = await app.api('sync', {}); if (!x.ok) return fail(x); toast('Índice al día en ' + x.ms + ' ms', { kind: 'ok' }); await app.reloadState(); vSalud(); };
  $('#mmReindex').onclick = async () => { if (!(await confirm({ title: 'Releer todas las conversaciones', text: 'Se vuelven a leer todos los archivos desde cero, en segundo plano. Solo hace falta si sospechas que falta algo.', ok: 'Releer' }))) return; toast('Releyendo en segundo plano…', { kind: 'info' }); const x = await app.api('sync', { force: true }); if (!x.ok) return fail(x); toast('Hecho en ' + (x.ms / 1000).toFixed(1).replace('.', ',') + ' s', { kind: 'ok' }); await app.reloadState(); vSalud(); };
  $('#mmRev2').onclick = () => SH.reviewSheet();
  $('#mmExport').onclick = async () => { const res = await app.fetch('/api/memory?action=export'); if (!res.ok) return toast('No se pudo exportar', { kind: 'bad' }); const blob = await res.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'bytgon-memoria-' + dayKey(Date.now()) + '.json'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Copia descargada', { kind: 'ok' }); };
  $('#mmImport').onclick = () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'application/json,.json'; inp.onchange = async () => { const f = inp.files[0]; if (!f) return; let data; try { data = JSON.parse(await f.text()); } catch { return toast('Ese archivo no es una copia válida', { kind: 'bad' }); } const x = await app.api('import', { data }); if (!x.ok) return fail(x); toast(`Importado: ${x.done.items} recuerdos, ${x.done.core} líneas esenciales, ${x.done.notes} notas (${x.done.skipped} ya estaban)`, { kind: 'ok', ms: 7000 }); app.refresh(); }; inp.click(); };
  const cl = $('#mmClean'); if (cl) cl.onclick = async () => { const word = await prompt({ title: 'Limpiar restos del sistema anterior', label: `Se borrarán ${r.legacy.reduce((n, l) => n + l.files, 0)} archivo(s) (${bytes(r.legacy.reduce((n, l) => n + l.bytes, 0))}) que ya no usa nadie. Escribe LIMPIAR para confirmar.`, placeholder: 'LIMPIAR', ok: 'Borrar', validate: (x) => (x.trim() === 'LIMPIAR' ? '' : 'Escribe LIMPIAR en mayúsculas') }); if (!word) return; const x = await app.api('clean_legacy', { ids: r.legacy.map((l) => l.id), confirm: 'LIMPIAR' }); if (!x.ok) return fail(x); toast(`Borrados ${x.files} archivo(s): ${bytes(x.bytes)} libres`, { kind: 'ok' }); vSalud(); };
}

/* ───────── Ajustes ───────── */
function vAjustes() {
  const v = $('#mmView'); const s = app.data.settings; const sw = (on, attr) => `<button class="sk-switch ${on ? 'on' : ''}" role="switch" aria-checked="${on ? 'true' : 'false'}" ${attr}></button>`;
  const srcLn = (k) => `<div class="ln"><div class="grow"><b>${icon(SOURCE[k].ic)} ${SOURCE[k].l}</b><small>${esc(SOURCE[k].d)}${k === 'tool' ? ' · tarda más y ocupa más memoria' : ''}</small></div>${sw(!!s.index[SRC_KEY[k]], `data-src="${k}"`)}</div>`;
  v.innerHTML = `<div class="mm-page"><div class="mm-h"><h1>Ajustes</h1><span class="sub">se aplican al momento, sin reiniciar</span></div>
    <div class="mm-cols">
      <div class="mm-panel"><h3>${icon('database')}Qué se indexa</h3><div class="mm-rowset">${Object.keys(SOURCE).map(srcLn).join('')}</div><div class="sk-hint" style="margin-top:10px">Por defecto, solo tus mensajes, tus notas y los recuerdos: ligero e inmediato. Los documentos, el código y la actividad de herramientas se suman cuando tú quieras, y en la Red puedes elegir en cada momento cuáles ver.</div>
        <div class="f" style="margin-top:12px"><div class="lb small b">Otras carpetas con documentos</div><div class="col" style="gap:5px;margin-top:5px" id="mmFolders">${(s.index.folders || []).map((f, i) => `<div class="row"><span class="mono small grow ell">${esc((f && f.path) || f)}</span><button class="sk-ib sm" data-rmf="${i}" aria-label="Quitar">${icon('x')}</button></div>`).join('') || '<span class="small dim">Ninguna.</span>'}</div><div class="mm-add" style="margin-top:6px"><input class="sk-in" id="mmFolderIn" placeholder="/home/usuario/apuntes  o  docs/manuales"><button class="sk-btn sm" id="mmFolderAdd">${icon('plus')}Añadir</button></div></div></div>
      <div class="mm-panel"><h3>${icon('sparkles')}Cuando pides recordar algo</h3><div class="mm-seg" id="mmCap">${[['auto', 'Guardarlo siempre'], ['ask', 'Preguntarme'], ['off', 'No intervenir']].map(([k, l]) => `<button data-cap="${k}" class="${s.capture === k ? 'on' : ''}">${l}</button>`).join('')}</div><div class="sk-hint" style="margin-top:8px">${s.capture === 'auto' ? 'Si dices «recuerda que…» y el agente no lo apunta, lo guarda el sistema con tus palabras. Lo dudoso va a la bandeja.' : s.capture === 'ask' ? 'Nada se guarda solo: todo lo que parezca digno de recordar va a la bandeja para que decidas.' : 'Solo se guarda lo que el agente decida guardar.'}</div>
        <h3 style="margin-top:16px">${icon('search')}Evocación en cada mensaje</h3><div class="mm-rowset"><div class="ln"><div class="grow">Notas como máximo por mensaje<small>0 = no evocar nada automáticamente</small></div><input class="sk-in" type="number" min="0" max="12" id="mmRMax" value="${s.recall_max}" style="width:70px"></div><div class="ln"><div class="grow">Exigencia<small>más alta = solo lo que venga muy al caso</small></div><input class="sk-range" type="range" min="15" max="70" step="1" id="mmRMin" value="${Math.round(s.recall_min * 100)}" style="width:130px"><span class="num small" id="mmRMinV" style="min-width:34px;text-align:right">${Math.round(s.recall_min * 100)}</span></div></div>
        <button class="sk-btn sm" id="mmTry" style="margin-top:10px">${icon('sparkles')}Probar con un mensaje</button></div>
      <div class="mm-panel"><h3>${icon('shield')}Privacidad y orden</h3><div class="mm-rowset">
        <div class="ln"><div class="grow"><b>Ocultar claves y contraseñas</b><small>Lo que parezca un secreto se sustituye por «[secreto oculto]» antes de guardarse</small></div>${sw(s.scrub_secrets !== false, 'data-set="scrub_secrets"')}</div>
        <div class="ln"><div class="grow"><b>Repaso nocturno</b><small>Une duplicados y archiva estados caducados, él solo, cada noche. Sin coste y reversible; nunca borra</small></div>${sw(s.consolidate.auto === true, 'data-cons')}</div>
        <div class="ln"><div class="grow">Hora del repaso<small>hora del servidor</small></div><select class="sk-in" id="mmConsH" style="width:90px">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === Number(s.consolidate.hour) ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select></div></div>
        <div class="sk-hint" style="margin-top:10px">Búsqueda por significado con servicios externos: <b>apagada</b>. La memoria encuentra por palabras, raíces y asociaciones aprendidas de tus propias conversaciones, sin enviar nada fuera.</div></div>
      <div class="mm-panel"><h3>${icon('fingerprint')}Tamaño de la memoria esencial</h3><div class="mm-rowset">${app.data.labels.blocks.map((b) => `<div class="ln"><div class="grow">${esc(app.data.labels.core[b])}<small>caracteres como máximo</small></div><input class="sk-in" type="number" min="300" max="6000" step="100" data-budget="${b}" value="${s.core_budget[b]}" style="width:90px"></div>`).join('')}</div><div class="sk-hint" style="margin-top:10px">Lo esencial viaja en cada conversación: cuanto más corto, más barato y más claro para el modelo.</div></div>
    </div></div>`;
  const patch = async (p, msg = 'Guardado') => { const r = await app.api('settings', { patch: p }); if (!r.ok) return fail(r); app.data.settings = r.settings; toast(msg, { kind: 'ok', ms: 1500 }); vAjustes(); return r; };
  $$('[data-src]', v).forEach((b) => (b.onclick = async () => { const k = b.dataset.src; const on = !b.classList.contains('on'); await patch({ index: { [SRC_KEY[k]]: on } }, on ? SOURCE[k].l + ': indexando en segundo plano…' : SOURCE[k].l + ' ya no se indexa'); if (!on && app.red.sources) { app.red.sources = app.red.sources.filter((x) => x !== k); store.set('mm2_red', app.red); } }));
  $$('[data-set]', v).forEach((b) => (b.onclick = () => patch({ [b.dataset.set]: !b.classList.contains('on') })));
  $('[data-cons]', v).onclick = (e) => patch({ consolidate: { auto: !e.currentTarget.classList.contains('on') } }); $('#mmConsH').onchange = (e) => patch({ consolidate: { hour: Number(e.target.value) } });
  $$('[data-cap]', v).forEach((b) => (b.onclick = () => patch({ capture: b.dataset.cap })));
  $('#mmRMax').onchange = (e) => patch({ recall_max: Math.max(0, Math.min(12, Number(e.target.value) || 0)) }); const rm = $('#mmRMin'); rm.oninput = () => { $('#mmRMinV').textContent = rm.value; }; rm.onchange = () => patch({ recall_min: Number(rm.value) / 100 });
  $$('[data-budget]', v).forEach((b) => (b.onchange = () => patch({ core_budget: { [b.dataset.budget]: Math.max(300, Math.min(6000, Number(b.value) || 2000)) } })));
  $('#mmTry').onclick = () => SH.explainSheet();
  const addF = async () => { const p = $('#mmFolderIn').value.trim(); if (!p) return; const folders = (s.index.folders || []).concat([{ path: p, as: 'auto' }]); await patch({ index: { folders } }, 'Carpeta añadida' + (s.index.docs ? '' : ': activa «Documentos» para indexarla')); };
  $('#mmFolderAdd').onclick = addF; $('#mmFolderIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addF(); } });
  $$('[data-rmf]', v).forEach((b) => (b.onclick = () => patch({ index: { folders: (s.index.folders || []).filter((_, i) => i !== Number(b.dataset.rmf)) } }, 'Carpeta quitada')));
}

/* ───────── arranque ───────── */
window.BytgonMemoriaBoot = async function (ctx) {
  app.api = ctx.api; app.fetch = ctx.fetch; app.user = ctx.user; app.tz = ctx.tz || 0;
  try { if (new URLSearchParams(location.search).get('vivo')) app.red.view = 'vivo'; } catch {}   /* ventana compañera «Cerebro en vivo» */
  try { installTooltips(document); } catch {}
  renderTop(); await load(); renderTop();
  app.api('live&beats=1').then((s) => { if (s && s.ok) { for (const c of s.convs || []) liveSet.set(c.id, !!c.running); app.liveRun = [...liveSet.values()].some(Boolean); pill(); if (s.brain && Date.now() - s.brain.at < 120000 && s.brain.op !== 'clear') app.pendingBrain = app.pendingBrain || s.brain; } });
  const h = (location.hash || '').replace(/^#\/?/, ''); go(VIEWS.some((x) => x.id === h) ? h : 'inicio');
  connect();
  window.addEventListener('hashchange', () => { const x = (location.hash || '').replace(/^#\/?/, ''); if (x && x !== app.view && VIEWS.some((y) => y.id === x)) go(x); });
  document.addEventListener('keydown', (e) => { const mod = e.ctrlKey || e.metaKey; if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); const q = $('#mmQuick'); if (q) { q.focus(); q.select(); } } else if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '') && !document.querySelector('.sk-dim')) { e.preventDefault(); const q = $('#mmQuick'); if (q) q.focus(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && app.data) app.refresh(); });
};
export default { app, go, render, BUILD };
