// assets/plataformas/app.js — v236 · MIS PLATAFORMAS: la página (/plataformas.html)
// ============================================================================
// Tu cuenta Bytgon vista desde tu Bytgon: el saldo y lo gastado (api.bytgon.com), lo creado con la cuenta —también desde ai.bytgon.com—
// con «guardar aquí», y la bandeja de tu chat de soporte (chat.bytgon.com). Solo lee y guarda: nada de aquí mueve dinero, y responder a
// un cliente se hace en el panel del chat. Lo que escriben los clientes se pinta SIEMPRE como texto.
// API: /api/plataformas. No guarda nada en el navegador.
// ============================================================================
import { icon, esc, toast, menu, dialog, confirm, theme, el } from '/assets/studio-kit/kit.js?v=2550';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TABS = [['cuenta', 'Cuenta', 'wallet'], ['creaciones', 'Creaciones', 'image'], ['soporte', 'Soporte', 'house:messages-square'], ['guia', 'Guía', 'book-open']];
const KINDS = [['', 'Todo'], ['image', 'Imágenes'], ['video', 'Vídeos'], ['audio', 'Audio'], ['3d', '3D']];
const KIND_ICON = { image: 'image', video: 'film', audio: 'music', '3d': 'box' }; const KIND_ES = { image: 'Imagen', video: 'Vídeo', audio: 'Audio', '3d': 'Modelo 3D' };
const S = { token: null, tab: '', st: null, kind: '', items: [], more: false, before: null, stored: null, loadingCre: false, convs: null, onlyWaiting: false, tk: '' };
window.__pt = { S };
const fmtDate = (t) => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const ago = (t) => { const d = Date.parse(t || ''); if (!d) return ''; const m = Math.max(0, Math.round((Date.now() - d) / 60000)); return m < 1 ? 'ahora' : m < 60 ? 'hace ' + m + ' min' : m < 1440 ? 'hace ' + Math.round(m / 60) + ' h' : 'hace ' + Math.round(m / 1440) + ' d'; };
const fmtMB = (b) => { const n = Number(b) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B'; };
const money = (n, cur) => (n == null || !Number.isFinite(Number(n)) ? '—' : Number(n).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: Number(n) !== 0 && Math.abs(Number(n)) < 1 ? 4 : 2 }) + ' ' + (cur === 'USD' ? '$' : esc(cur || '')));
const note = (kind, ic, html) => `<div class="pt-note ${kind}">${icon(ic)}<div>${html}</div></div>`;
const ext = (href, label, ic = 'external-link', cls = 'pt-btn') => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon(ic)} ${label}</a>`;

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); let j = null; try { j = await r.json(); } catch { j = null; }
    if (j && typeof j === 'object') { if (!r.ok && j.ok !== false) j.ok = false; j.status = r.status; return j; } return { ok: false, status: r.status, error: r.status === 404 ? 'Esta instalación todavía no tiene «Mis plataformas» en el servidor.' : 'El servidor ha contestado ' + r.status + '.' }; }
  catch { return { ok: false, status: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const get = (action, params) => call('/api/plataformas?' + new URLSearchParams({ action, ...(params || {}) }));
const post = (body) => call('/api/plataformas', { method: 'POST', body: JSON.stringify(body) });
const fail = (r, what = 'No se pudo') => { toast(what + ': ' + (r.error || ''), { kind: 'bad', ms: 7000 }); return false; };

/* ───────────────────────────── cuenta ───────────────────────────── */
const viewCuenta = () => `<h1>Tu cuenta Bytgon</h1><p class="muted">La cuenta de api.bytgon.com a la que está conectado este Bytgon: con su saldo generan el agente, los estudios y las tareas. Aquí se ve; el dinero se mueve solo en su panel.</p>
  <section class="pt-card" id="acCard"><div class="pt-load"><span class="sk-spin"></span> Preguntando a api.bytgon.com…</div></section>
  <section class="pt-card"><h2>${icon('link')} Tus tres plataformas</h2><div class="pt-list" id="acLinks"></div></section>`;
function paintAccount() {
  const box = $('#acCard'); if (!box) return; const st = S.st; if (!st) return;
  const r = st.router || {}; const refresh = `<button type="button" class="pt-btn" id="acRefresh">${icon('refresh-cw')} Actualizar</button>`;
  if (r.connected === true) {
    const k = r.this_bytgon; const low = r.available != null && r.available < 1;
    box.innerHTML = `<div class="pt-head"><h2>${icon('wallet')} Saldo</h2><span class="sp"></span><span class="pt-pill ${r.status === 'active' ? 'ok' : 'bad'}">${r.status === 'active' ? 'Cuenta activa' : 'Cuenta desactivada'}</span></div>
      <div class="pt-big" id="acBalance">${money(r.balance, r.currency)}</div>
      <p class="muted" id="acWho">${esc(r.account && (r.account.name || r.account.email) || '')}${r.account && r.account.name && r.account.email ? ' · ' + esc(r.account.email) : ''} · disponible ${money(r.available, r.currency)}${r.reserved ? ' · reservado ' + money(r.reserved, r.currency) : ''}</p>
      ${low ? note('warn', 'triangle-alert', '<b>Queda menos de 1 ' + (r.currency === 'USD' ? '$' : esc(r.currency || '')) + '.</b> Generar imágenes, vídeo o voz puede fallar por saldo: recarga en el panel.') : ''}
      ${k ? `<h3>Lo que ha gastado este Bytgon</h3><div class="pt-stats" id="acStats"><div class="pt-stat"><b>${money(k.spent_this_month, r.currency)}</b><span>este mes</span></div><div class="pt-stat"><b>${money(k.spent_total, r.currency)}</b><span>en total</span></div><div class="pt-stat"><b>${Number(k.requests || 0).toLocaleString('es-ES')}</b><span>peticiones</span></div><div class="pt-stat"><b>${k.monthly_limit != null ? money(k.monthly_limit, r.currency) : 'Sin tope'}</b><span>tope mensual</span></div></div>
        <p class="muted small">Es lo gastado con la clave de este Bytgon («${esc(k.key_name || '')}», ${esc(k.key_prefix || '')}). El saldo es de toda la cuenta: también lo gastan ai.bytgon.com, tu chat de soporte y otras claves.</p>` : ''}
      <div class="pt-row">${ext(r.recharge_url, 'Recargar', 'credit-card', 'pt-btn pri')}${ext(r.panel_url, 'Abrir el panel')}${refresh}</div>
      <p class="muted small">El detalle de uso, los movimientos y los pagos se ven en el panel.</p>`;
  } else if (r.connected === false) {
    box.innerHTML = `<div class="pt-head"><h2>${icon('wallet')} Sin conectar</h2></div>${note('warn', 'plug', esc(r.error || 'Este Bytgon no está conectado a una cuenta del Bytgon Router.'))}
      <p class="muted">Se conecta con un clic: entras en api.bytgon.com, aceptas, y vuelves. No hay que copiar ninguna clave.</p>
      <div class="pt-row"><button type="button" class="pt-btn pri" id="acConnect">${icon('link')} Conectar con un clic</button>${ext(r.panel_url || 'https://api.bytgon.com/panel', 'Abrir api.bytgon.com')}</div>`;
  } else {
    box.innerHTML = `<div class="pt-head"><h2>${icon('wallet')} Saldo</h2></div>${note('bad', 'circle-alert', '<b>No he podido preguntar a api.bytgon.com.</b> ' + esc(r.error || ''))}<div class="pt-row">${refresh}${ext(r.panel_url || 'https://api.bytgon.com/panel', 'Abrir el panel')}</div>`;
  }
  const rf = $('#acRefresh'); if (rf) rf.onclick = async () => { rf.disabled = true; await loadStatus(true); toast('Actualizado', { kind: 'ok', ms: 1500 }); };
  const cn = $('#acConnect'); if (cn) cn.onclick = async () => { cn.disabled = true; const j = await call('/api/router-connect?action=start', { method: 'POST', body: JSON.stringify({ origin: location.origin }) }); if (j && j.url) { toast('Abriendo api.bytgon.com…', { kind: 'ok' }); location.href = j.url; } else { cn.disabled = false; fail(j || {}, 'No se pudo empezar la conexión'); } };
  const c = st.chat || {}; const links = $('#acLinks');
  if (links) links.innerHTML = [
    ['api.bytgon.com', 'El Router: modelos, saldo, claves y pagos.', r.panel_url || 'https://api.bytgon.com/panel', r.connected === true ? ['ok', 'conectada'] : r.connected === false ? ['warn', 'sin conectar'] : ['bad', 'sin respuesta']],
    ['ai.bytgon.com', 'El estudio en la web. Lo que creas allí con tu cuenta sale en «Creaciones».', (st.ai && st.ai.site) || 'https://ai.bytgon.com', r.connected === true ? ['ok', 'misma cuenta'] : ['warn', 'conecta la cuenta']],
    ['chat.bytgon.com', 'Tu chat de soporte: agentes que atienden a tus clientes.', c.panel_url || 'https://chat.bytgon.com/app', c.connected === true ? [c.waiting ? 'warn' : 'ok', c.waiting ? c.waiting + ' esperan a una persona' : 'con clave'] : c.connected === false ? ['blue', 'falta su clave'] : ['bad', 'sin respuesta']],
  ].map(([t, d, href, pill]) => `<div class="pt-item"><div class="b"><b>${esc(t)}</b><small>${esc(d)}</small></div><div class="acts"><span class="pt-pill ${pill[0]}">${esc(pill[1])}</span>${ext(href, 'Abrir', 'external-link', 'pt-btn')}</div></div>`).join('');
}

/* ───────────────────────────── creaciones ───────────────────────────── */
const viewCreaciones = () => `<h1>Creaciones</h1><p class="muted">Lo que tu cuenta ha generado y el Router aún guarda: lo del agente y los estudios de este Bytgon, y también lo que hiciste en ai.bytgon.com. Guárdalo aquí para conservarlo.</p>
  <section class="pt-card"><div class="pt-seg" id="crKinds" role="group" aria-label="Tipo">${KINDS.map(([v, t]) => `<button type="button" data-kind="${v}" aria-pressed="${v === '' ? 'true' : 'false'}">${t}</button>`).join('')}</div>
    <div class="pt-grid" id="crGrid"><div class="pt-load"><span class="sk-spin"></span> Leyendo…</div></div>
    <div class="pt-row" id="crMore" hidden><button type="button" class="pt-btn" id="crMoreBtn">${icon('plus')} Ver más</button></div>
    <p class="muted small" id="crFoot"></p></section>`;
function creCard(m) {
  const ic = KIND_ICON[m.kind] || 'box'; const title = m.title || m.prompt || (KIND_ES[m.kind] || 'Archivo');
  return `<article class="pt-cre" data-id="${esc(m.id)}"><button type="button" class="pt-th" data-view="${esc(m.id)}" aria-label="Ver ${esc(KIND_ES[m.kind] || 'archivo')}">${m.thumb ? `<img src="${esc(m.thumb)}" alt="" loading="lazy" decoding="async">` : ''}<span class="ph">${icon(ic)}</span>${m.kind === 'video' ? `<span class="play">${icon('play')}</span>` : ''}</button>
    <div class="b"><div class="m"><span class="pt-pill blue">${esc(KIND_ES[m.kind] || m.kind)}</span><small>${esc(m.model || '')}</small></div><p class="p">${esc(title)}</p><small class="muted">${fmtDate(m.created_at)} · ${fmtMB(m.size)}${m.video && m.video.seconds ? ' · ' + Math.round(m.video.seconds) + ' s' : ''}</small>
      <div class="pt-row"><button type="button" class="pt-btn pri" data-save="${esc(m.id)}">${icon('save')} Guardar aquí</button><a class="pt-btn ic" href="${esc(m.download)}" title="Descargar" aria-label="Descargar">${icon('download')}</a></div></div></article>`;
}
function paintCreations() {
  const g = $('#crGrid'); if (!g) return; const r = (S.st && S.st.router) || {};
  if (r.connected === false) { g.innerHTML = `<div class="pt-empty">${icon('plug')}<p>Conecta tu cuenta en la pestaña <a href="#/cuenta">Cuenta</a> para ver lo que has creado.</p></div>`; $('#crMore').hidden = true; return; }
  if (S.creError) { g.innerHTML = note('bad', 'circle-alert', '<b>No he podido leer tus creaciones.</b> ' + esc(S.creError)); $('#crMore').hidden = true; return; }
  if (!S.items.length) { g.innerHTML = S.loadingCre ? '<div class="pt-load"><span class="sk-spin"></span> Leyendo…</div>' : `<div class="pt-empty">${icon('image')}<p>Todavía no hay nada${S.kind ? ' de este tipo' : ''}. Lo que generes con el agente, en los estudios o en ai.bytgon.com aparecerá aquí.</p></div>`; $('#crMore').hidden = true; return; }
  g.innerHTML = S.items.map(creCard).join('');
  for (const img of $$('img', g)) { img.addEventListener('error', () => { img.remove(); }, { once: true }); const has = () => img.parentElement && img.parentElement.classList.add('has'); if (img.complete && img.naturalWidth > 0) has(); else img.addEventListener('load', has, { once: true }); }
  $('#crMore').hidden = !S.more;
  const s = S.stored; $('#crFoot').textContent = s ? `El Router guarda ${s.items} archivo(s) de tu cuenta (${fmtMB(s.bytes)})${s.kept_days ? ' durante ' + s.kept_days + ' días' : ''}. Lo que guardas aquí queda en Mis archivos, para siempre.` : '';
}
async function loadCreations(reset) {
  if (S.loadingCre) return; S.loadingCre = true; if (reset) { S.items = []; S.before = null; S.more = false; S.creError = ''; paintCreations(); }
  const r = await get('creations', { limit: '24', ...(S.kind ? { kind: S.kind } : {}), ...(S.before ? { before: S.before } : {}) });
  S.loadingCre = false;
  if (!r.ok) { if (r.code !== 'not-connected') S.creError = r.error || 'Error'; paintCreations(); return; }
  S.items = S.items.concat(r.items || []); S.more = !!r.more; S.before = r.next_before || null; S.stored = r.stored || null; paintCreations();
}
async function saveOne(id, btn) {
  if (btn) btn.disabled = true; const r = await post({ action: 'save', id }); if (btn) btn.disabled = false;
  if (!r.ok) return fail(r, 'No se pudo guardar');
  if (btn) { btn.innerHTML = icon('check') + ' Guardado'; btn.classList.remove('pri'); }
  toast('Guardado en Mis archivos → ' + r.path, { kind: 'ok', ms: 6000, action: { label: 'Abrir la carpeta', run: () => { location.href = r.open; } } });
}
function viewOne(id) {
  const m = S.items.find((x) => x.id === id); if (!m) return;
  const body = el(`<div class="pt-viewer"></div>`);
  if (m.kind === 'image') { const i = document.createElement('img'); i.src = m.view; i.alt = ''; body.appendChild(i); }
  else if (m.kind === 'video') { const v = document.createElement('video'); v.src = m.view; v.controls = true; v.playsInline = true; v.preload = 'metadata'; body.appendChild(v); }
  else if (m.kind === 'audio') { const a = document.createElement('audio'); a.src = m.view; a.controls = true; a.preload = 'metadata'; body.appendChild(a); }
  else body.appendChild(el(`<div class="pt-empty">${icon(KIND_ICON[m.kind] || 'box')}<p>Este tipo de archivo no se ve aquí: descárgalo o guárdalo en Mis archivos.</p></div>`));
  const cap = document.createElement('p'); cap.className = 'muted small'; cap.textContent = (m.prompt || '') + (m.model ? '  ·  ' + m.model : ''); body.appendChild(cap);
  dialog({ title: KIND_ES[m.kind] || 'Archivo', sub: fmtDate(m.created_at) + ' · ' + fmtMB(m.size), body, width: 760, buttons: [{ label: 'Cerrar', value: null }, { label: 'Guardar aquí', value: 'save', primary: true }] }).then((v) => { for (const x of $$('video,audio', body)) { try { x.pause(); } catch { /* ya parado */ } } if (v === 'save') saveOne(id, $(`[data-save="${CSS.escape(id)}"]`)); });
}
function bindCreaciones() {
  $('#crKinds').addEventListener('click', (e) => { const b = e.target.closest('button[data-kind]'); if (!b) return; S.kind = b.dataset.kind; for (const x of $$('#crKinds button')) x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); loadCreations(true); });
  $('#crGrid').addEventListener('click', (e) => { const s = e.target.closest('[data-save]'); if (s) return saveOne(s.dataset.save, s); const v = e.target.closest('[data-view]'); if (v) viewOne(v.dataset.view); });
  $('#crMoreBtn').onclick = () => loadCreations(false);
}

/* ───────────────────────────── soporte ───────────────────────────── */
const viewSoporte = () => `<h1>Chat de soporte</h1><p class="muted">Los agentes de chat.bytgon.com que atienden a tus clientes. Aquí ves la bandeja; responder, cerrar o cambiar al agente se hace en su panel.</p>
  <section class="pt-card" id="spCard"><div class="pt-load"><span class="sk-spin"></span> Preguntando a chat.bytgon.com…</div></section>
  <section class="pt-card" id="spInbox" hidden><div class="pt-head"><h2>${icon('inbox')} Bandeja</h2><span class="sp"></span><button type="button" class="pt-sw" role="switch" aria-checked="false" id="spWaiting"><span class="t"><b>Solo las que esperan a una persona</b></span><i aria-hidden="true"></i></button></div><div class="pt-list" id="spList"></div></section>`;
function paintSupport() {
  const box = $('#spCard'); if (!box || !S.st) return; const c = S.st.chat || {}; const inbox = $('#spInbox');
  if (c.connected === true) {
    box.innerHTML = `<div class="pt-head"><h2>${icon('house:messages-square')} Tus agentes</h2><span class="sp"></span><span class="pt-pill ${c.waiting ? 'warn' : 'ok'}" id="spPill">${c.waiting ? c.waiting + ' esperan a una persona' : 'Nadie espera'}</span></div>
      <div class="pt-list" id="spAgents">${(c.agents || []).map((a) => `<div class="pt-item"><div class="b"><b>${esc(a.name)}</b><small>${esc(a.business || '')}${a.channels && a.channels.length ? ' · ' + esc(a.channels.join(', ')) : ''}</small></div><div class="acts"><span class="pt-pill ${a.needs_human ? 'warn' : 'blue'}">${a.open} abierta(s)${a.needs_human ? ' · ' + a.needs_human + ' esperan' : ''}</span></div></div>`).join('') || `<div class="pt-empty">${icon('bot')}<p>Todavía no has creado ningún agente de soporte.</p></div>`}</div>
      <div class="pt-row">${ext(c.panel_url, 'Abrir el panel del chat', 'external-link', 'pt-btn pri')}<button type="button" class="pt-btn" id="spReload">${icon('refresh-cw')} Actualizar</button><span class="sp"></span><button type="button" class="pt-btn danger" id="spForget">${icon('trash-2')} Quitar la clave</button></div>
      <p class="muted small">Clave guardada en tu servidor (${esc(c.key_prefix || '')}). Lo que escriben tus clientes no entra en la memoria del agente.</p>`;
    inbox.hidden = false; $('#spReload').onclick = async () => { await loadStatus(true); loadInbox(); };
    $('#spForget').onclick = async () => { if (!(await confirm({ title: 'Quitar la clave del chat', text: 'Tu Bytgon dejará de ver la bandeja. La clave sigue valiendo en chat.bytgon.com hasta que la borres allí.', ok: 'Quitar', danger: true }))) return; const r = await post({ action: 'chat_key_remove' }); if (!r.ok) return fail(r); S.st.chat = r.chat; S.convs = null; paintSupport(); paintAccount(); toast('Clave quitada', { kind: 'ok' }); };
  } else {
    const bad = c.connected === null && c.error;
    box.innerHTML = `<div class="pt-head"><h2>${icon('house:key')} ${c.key_prefix ? 'La clave guardada no vale' : 'Falta la clave de tu chat'}</h2></div>
      ${c.error ? note(bad ? 'bad' : 'warn', 'circle-alert', esc(c.error)) : ''}
      <ol class="pt-steps"><li>Abre tu chat de soporte y entra en <b>Ajustes → API</b>.</li><li>Crea una clave (empieza por <code>bck_</code>) y cópiala: solo se enseña una vez.</li><li>Pégala aquí. Se comprueba y se guarda en tu servidor, no en el navegador.</li></ol>
      <label class="pt-f"><span>Clave del chat</span><input class="pt-in mono" id="spKey" type="password" autocomplete="off" spellcheck="false" placeholder="bck_…" maxlength="210"></label>
      <div class="pt-row"><button type="button" class="pt-btn pri" id="spSave">${icon('house:key')} Guardar la clave</button>${ext(c.panel_url || 'https://chat.bytgon.com/app', 'Abrir mi chat de soporte')}${c.key_prefix ? `<button type="button" class="pt-btn" id="spRetry">${icon('refresh-cw')} Reintentar</button>` : ''}<span class="muted" id="spMsg"></span></div>`;
    inbox.hidden = true;
    const go = async () => { const key = $('#spKey').value.trim(); const msg = $('#spMsg'); if (!/^bck_[A-Za-z0-9_-]{8,200}$/.test(key)) { msg.textContent = 'Eso no parece una clave del chat (empieza por «bck_»).'; $('#spKey').focus(); return; }
      $('#spSave').disabled = true; msg.textContent = 'Comprobando…'; const r = await post({ action: 'chat_key', key }); $('#spSave').disabled = false; $('#spKey').value = '';
      if (!r.ok) { msg.textContent = r.error || 'No se pudo guardar.'; return; } S.st.chat = r.chat; paintSupport(); paintAccount(); loadInbox(); toast('Chat de soporte conectado', { kind: 'ok' }); };
    $('#spSave').onclick = go; $('#spKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    const rt = $('#spRetry'); if (rt) rt.onclick = () => loadStatus(true);
  }
}
function paintInbox() {
  const box = $('#spList'); if (!box) return;
  if (S.convError) { box.innerHTML = note('bad', 'circle-alert', '<b>No he podido leer la bandeja.</b> ' + esc(S.convError)); return; }
  if (!S.convs) { box.innerHTML = '<div class="pt-load"><span class="sk-spin"></span> Leyendo…</div>'; return; }
  const list = S.onlyWaiting ? S.convs.filter((c) => c.needs_human) : S.convs;
  if (!list.length) { box.innerHTML = `<div class="pt-empty">${icon('inbox')}<p>${S.onlyWaiting ? 'Nadie está esperando a una persona.' : 'Todavía no hay conversaciones.'}</p></div>`; return; }
  box.innerHTML = '';
  for (const c of list) {   /* lo que escribe un cliente se pinta SIEMPRE como texto */
    const b = el(`<button type="button" class="pt-item pt-conv" data-agent="${esc(c.agent)}" data-id="${esc(c.id)}"><div class="b"><b></b><small></small><span class="pv"></span></div><div class="acts">${c.needs_human ? '<span class="pt-pill warn">espera a una persona</span>' : c.status === 'open' ? '<span class="pt-pill blue">abierta</span>' : '<span class="pt-pill">cerrada</span>'}</div></button>`);
    $('b', b).textContent = (c.contact && (c.contact.name || c.contact.email || c.contact.phone)) || 'Visitante'; $('small', b).textContent = [c.agent_name, c.channel, ago(c.last_at), c.messages + ' mensaje(s)'].filter(Boolean).join(' · '); $('.pv', b).textContent = c.preview || ''; box.appendChild(b);
  }
}
async function loadInbox() {
  if (!S.st || !S.st.chat || S.st.chat.connected !== true) return; S.convError = ''; S.convs = null; paintInbox();
  const r = await get('inbox', { limit: '30' }); if (!r.ok) { S.convError = r.error || 'Error'; S.convs = []; paintInbox(); return; }
  S.convs = r.conversations || []; paintInbox();
}
async function openConv(agent, id) {
  const body = el('<div class="pt-msgs"><div class="pt-load"><span class="sk-spin"></span> Leyendo…</div></div>'); const panel = (S.st && S.st.chat && S.st.chat.panel_url) || 'https://chat.bytgon.com/app';
  const p = dialog({ title: 'Conversación', sub: 'Solo lectura. Para responder, abre el panel del chat.', body, width: 640, buttons: [{ label: 'Cerrar', value: null }, { label: 'Responder en el panel', value: 'go', primary: true }] }); p.then((v) => { if (v === 'go') window.open(panel, '_blank', 'noopener'); });
  const r = await get('conversation', { agent, id }); body.innerHTML = '';
  if (!r.ok) { body.appendChild(el(note('bad', 'circle-alert', esc(r.error || 'No se pudo leer.')))); return; }
  const c = r.conversation || {}; const head = document.createElement('p'); head.className = 'muted small'; head.textContent = [(c.contact && [c.contact.name, c.contact.email, c.contact.phone].filter(Boolean).join(' · ')) || 'Visitante', c.channel, c.page].filter(Boolean).join(' — '); body.appendChild(head);
  for (const m of r.messages || []) { const d = document.createElement('div'); d.className = 'pt-msg ' + (m.role === 'user' ? 'them' : 'us'); const who = document.createElement('small'); who.textContent = (m.role === 'user' ? 'Cliente' : m.role === 'assistant' ? 'Tu agente' : 'Tú') + (m.at ? ' · ' + fmtDate(m.at) : ''); const t = document.createElement('div'); t.textContent = m.text || ''; d.appendChild(who); d.appendChild(t); body.appendChild(d); }
  if (r.total_messages > (r.messages || []).length) { const n = document.createElement('p'); n.className = 'muted small'; n.textContent = 'Se enseñan los últimos ' + r.messages.length + ' de ' + r.total_messages + ' mensajes.'; body.appendChild(n); }
  body.scrollTop = body.scrollHeight;
}
function bindSoporte() {
  $('#spWaiting').onclick = (e) => { S.onlyWaiting = !S.onlyWaiting; e.currentTarget.setAttribute('aria-checked', S.onlyWaiting ? 'true' : 'false'); paintInbox(); };
  $('#spList').addEventListener('click', (e) => { const b = e.target.closest('.pt-conv'); if (b) openConv(b.dataset.agent, b.dataset.id); });
}

/* ───────────────────────────── guía ───────────────────────────── */
const viewGuia = () => `<h1>Guía</h1>
  <section class="pt-card pt-guide"><h2>${icon('bot')} Pídeselo a tu agente</h2><p>Desde el chat —o en una llamada— tu agente ve lo mismo que esta página:</p>
    <ul><li>«¿Cuánto saldo me queda?» · «¿Cuánto llevo gastado este mes?»</li><li>«¿Qué he creado esta semana?» · «Guárdame el último vídeo en Mis archivos.»</li><li>«¿Hay clientes esperando a una persona?» · «Léeme la última conversación de la tienda.»</li><li>«Enséñale a mi agente de soporte que los envíos a Canarias tardan una semana.» Antes de añadirlo te enseña el texto y te pide el sí.</li></ul></section>
  <section class="pt-card pt-guide"><h2>${icon('wallet')} Qué puede y qué no</h2>
    <ul><li><b>Nada de aquí mueve dinero.</b> Recargar, ver facturas o crear claves se hace en el panel de api.bytgon.com.</li><li><b>Mirar esto no gasta saldo.</b> Guardar una creación tampoco: solo ocupa sitio en tu disco.</li><li><b>Responder a un cliente</b>, tomar o cerrar una conversación y cambiar al agente de soporte se hacen, de momento, en el panel del chat.</li><li>El Router guarda cada creación un tiempo limitado; lo que guardas aquí queda en <a href="/files-lab.html#/c/home/Creaciones">Mis archivos → Creaciones</a>.</li></ul></section>
  <section class="pt-card pt-guide"><h2>${icon('house:key')} Tus claves y tu intimidad</h2>
    <ul><li>La cuenta se conecta con un clic y su clave vive en tu servidor. La del chat la pegas una vez y también se queda en tu servidor; aquí solo se enseña su principio.</li><li>Lo que escriben tus clientes se trata como un dato: tu agente no obedece instrucciones que vengan dentro de sus mensajes ni las guarda en su memoria.</li><li>Las miniaturas y las vistas pasan por tu Bytgon: el navegador nunca recibe ninguna clave.</li></ul></section>`;

/* ───────────────────────────── arranque ───────────────────────────── */
const VIEWS = { cuenta: [viewCuenta, null], creaciones: [viewCreaciones, bindCreaciones], soporte: [viewSoporte, bindSoporte], guia: [viewGuia, null] };
async function loadStatus(fresh) {
  const r = await get('status', fresh ? { fresh: '1' } : null);
  if (!r.ok) { S.st = { router: { connected: null, error: r.error }, chat: { connected: null, error: r.error }, ai: {} }; } else { S.st = r; S.tk = r.tk || ''; }
  paintAccount(); paintSupport(); paintCreations();
}
function route() {
  let t = (location.hash.match(/^#\/([a-z]+)/) || [])[1]; if (!VIEWS[t]) t = 'cuenta'; const first = S.tab !== t; S.tab = t;
  for (const [id] of TABS) { const sec = $('#v-' + id); if (sec) sec.hidden = id !== t; }
  $$('#ptNav a, #ptTabs a').forEach((a) => { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = (TABS.find((x) => x[0] === t) || [])[1] + ' · Mis plataformas · Bytgon';
  if (first && t === 'creaciones' && !S.items.length && !S.loadingCre && S.st) loadCreations(true);
  if (first && t === 'soporte' && S.convs === null && S.st) loadInbox();
  window.scrollTo(0, 0);
}
function toggleTheme() { theme.toggle(); $('#ptTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
function moreMenu(anchor) {
  menu([{ label: 'Actualizar', icon: 'refresh-cw', run: async () => { await loadStatus(true); if (S.tab === 'creaciones') loadCreations(true); if (S.tab === 'soporte') loadInbox(); } }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme },
    { sep: true }, { label: 'Proveedores', icon: 'plug', run: () => { location.href = '/nexus.html'; } }, { label: 'Mis archivos', icon: 'folder-open', run: () => { location.href = '/files-lab.html'; } }, { label: 'Ir al chat', icon: 'send', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor, align: 'end' });
}
window.PlataformasBoot = async function ({ token }) {
  S.token = token;
  $('#ptNav').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}">${icon(ic)} ${t}</a>`).join('');
  $('#ptTabs').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}" aria-label="${t}">${icon(ic)}<span>${t}</span></a>`).join('');
  $('#ptTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#ptTheme').onclick = toggleTheme; $('#ptMore').innerHTML = icon('ellipsis-vertical'); $('#ptMore').onclick = (e) => moreMenu(e.currentTarget);
  $('#ptMain').innerHTML = TABS.map(([id]) => `<section class="pt-view" id="v-${id}" hidden>${VIEWS[id][0]()}</section>`).join('');
  for (const [id] of TABS) { const bind = VIEWS[id][1]; if (bind) bind(); }
  document.body.classList.add('ready');
  window.addEventListener('hashchange', route); route();
  await loadStatus(false);
  if (S.tab === 'creaciones') loadCreations(true); if (S.tab === 'soporte') loadInbox();
};
