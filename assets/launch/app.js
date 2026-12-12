// assets/launch/app.js — v229 · LAUNCH LAB 2: la página (/deploy-lab.html)
// ============================================================================
// Desplegar webs y apps en tu propio servidor: lista de apps y ficha de cada una (resumen, registro EN VIVO con «cancelar»,
// versiones para volver atrás, variables, ajustes y dominio) y un asistente para crear una nueva desde GitHub, una carpeta del
// proyecto o un ZIP. El motor es /api/deploy-lab (v228: cada app aislada, sin corte). Con un servidor anterior a la v228 la página
// funciona igual y dice que el aislamiento llega al reiniciar.
// ============================================================================
import { icon, esc, toast, menu, confirm, theme } from '/assets/studio-kit/kit.js?v=2550';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TABS = [['apps', 'Apps', 'rocket'], ['nueva', 'Nueva app', 'plus'], ['guia', 'Guía', 'book-open']];
const SECS = [['resumen', 'Resumen'], ['registro', 'Registro'], ['versiones', 'Versiones'], ['variables', 'Variables'], ['ajustes', 'Ajustes']];
const S = { token: null, tab: '', st: null, apps: null, open: '', sec: 'resumen', log: { kind: 'build', rel: '', pos: 0, text: '' }, kind: 'github', busy: {}, timer: null, logTimer: null };
window.__ll = { S };
const fmtDate = (t) => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const ago = (t) => { if (!t) return '—'; const ms = Date.now() - new Date(t).getTime(); if (!(ms >= 0)) return fmtDate(t); const m = Math.round(ms / 60000); if (m < 1) return 'ahora'; if (m < 60) return 'hace ' + m + ' min'; const h = Math.round(m / 60); if (h < 48) return 'hace ' + h + ' h'; return 'hace ' + Math.round(h / 24) + ' días'; };
const server228 = () => !!(S.st && parseFloat(S.st.build) >= 228);
const note = (kind, ic, html) => `<div class="ll-note ${kind}">${icon(ic)}<div>${html}</div></div>`;
const sw = (attrs, title, sub = '', on = false) => `<button type="button" class="ll-sw" role="switch" aria-checked="${on ? 'true' : 'false'}" ${attrs}><span class="t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><i aria-hidden="true"></i></button>`;
const NAME = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); let j = null; try { j = await r.json(); } catch {} if (j && typeof j === 'object') { if (!r.ok && j.ok === undefined) j.ok = false; j.status = r.status; return j; } return { ok: false, status: r.status, error: 'El servidor no ha contestado bien (' + r.status + ').' }; }
  catch (e) { return { ok: false, status: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const api = (action, body, params) => (body !== undefined ? call('/api/deploy-lab?action=' + encodeURIComponent(action), { method: 'POST', body: JSON.stringify({ action, ...body }) }) : call('/api/deploy-lab?' + new URLSearchParams({ action, ...(params || {}) })));
const copy = async (txt, what = 'Copiado') => {
  let done = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(txt); done = true; } } catch { /* se prueba el otro */ }
  if (!done) { try { const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); done = document.execCommand('copy') === true; ta.remove(); } catch { done = false; } }
  toast(done ? what : 'No he podido copiar: selecciona el texto y cópialo a mano.', done ? { kind: 'ok', ms: 1800 } : { kind: 'warn', ms: 5000 });
};
const app = (name) => (S.apps || []).find((a) => a.name === name) || null;

/* ───────────────────────────── piezas ───────────────────────────── */
function stateOf(a) {
  if (a.deploying) return ['warn', 'desplegando…', 'clock'];
  if (a.running) return ['ok', 'en marcha', 'circle-check'];
  const last = (a.releases || []).slice(-1)[0];
  if (!a.current) return ['', last && last.ok === false ? 'el último despliegue falló' : 'sin desplegar', last && last.ok === false ? 'triangle-alert' : 'package'];
  return ['', 'parada', 'square'];
}
function whereOf(a) {
  if (a.url) return `<span class="url"><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.url)}</a>${a.url_note ? ` <small>· ${esc(a.url_note)}</small>` : ''}</span>`;
  if (a.local_url) return `<span class="url"><span class="mono">${esc(a.local_url)}</span> <small>· ${esc(a.url_note || 'solo desde el propio equipo')}</small></span>`;
  return '<span class="url"><small>sin dirección todavía</small></span>';
}
const sourceOf = (a) => { const s = a.source || {}; return s.kind === 'github' ? `GitHub · ${esc(s.repo || '')} (${esc(s.branch || 'main')})` : s.kind === 'local' ? `carpeta del proyecto · /${esc(s.path || '')}` : 'ZIP subido'; };
function statusCard() {
  const st = S.st; if (!st) return '<div class="ll-load"><span class="sk-spin"></span> Leyendo…</div>';
  if (st.ok === false) return note('bad', 'triangle-alert', `<b>No se pudo leer el estado.</b> ${esc(st.error || '')}`);
  let h = '';
  if (st.is_vps === false) h += note('warn', 'triangle-alert', `<b>El Launch Lab trabaja en un servidor.</b> ${esc(st.note || 'Abre este panel desde el dominio de tu servidor.')}`);
  if (st.is_vps !== false && !server228()) h += note('warn', 'triangle-alert', '<b>El aislamiento llega al reiniciar Bytgon.</b> El servidor en marcha es anterior: hasta entonces lo que despliegues corre sin aislar, y «cancelar» no está disponible.');
  const iso = st.sandbox === 'systemd' ? `aisladas (usuario sin privilegios «${esc(st.sandbox_user || 'bytgon-apps')}», sin acceso a tu Bytgon)` : st.sandbox === 'plain' ? 'con entorno mínimo (este equipo no tiene systemd o no es root)' : '—';
  h += `<div class="ll-stats"><div class="ll-stat"><small>Apps</small><b>${Number(st.apps_count) || 0}</b><span>${Number(st.running) || 0} en marcha</span></div><div class="ll-stat"><small>Cómo se ejecutan</small><b>${st.sandbox === 'systemd' ? 'Aisladas' : st.sandbox === 'plain' ? 'Entorno mínimo' : 'Sin aislar'}</b><span>${iso}</span></div><div class="ll-stat"><small>Motor</small><b>${esc(String(st.build || 'anterior'))}</b><span>${st.server_ip ? 'servidor ' + esc(st.server_ip) : ''}</span></div></div>`;
  return h;
}
function appCard(a) {
  const [k, label, ic] = stateOf(a); const last = (a.releases || []).slice(-1)[0];
  return `<div class="ll-item ${k === 'ok' ? 'ok' : ''}" data-app="${esc(a.name)}">${icon(ic)}<div class="b"><b>${esc(a.name)}</b> <span class="ll-pill ${k}">${esc(label)}</span>${whereOf(a)}
      <small>${sourceOf(a)}${last ? ' · último despliegue ' + esc(ago(last.at)) + (last.ok === false ? (last.canceled ? ' (cancelado)' : a.running ? ' (falló: sigue en marcha la anterior)' : ' (falló)') : '') : ''}</small></div>
      <div class="acts">${a.deploying ? `<button type="button" class="ll-btn" data-aa="log">${icon('list')} Ver</button>` : `<button type="button" class="ll-btn pri" data-aa="deploy">${icon('rocket')} Desplegar</button>`}<button type="button" class="ll-btn" data-aa="open">Abrir</button><button type="button" class="ll-btn ic" data-aa="more" aria-label="Más acciones de ${esc(a.name)}" aria-haspopup="menu">${icon('ellipsis-vertical')}</button></div></div>`;
}

/* ───────────────────────────── vista: apps ───────────────────────────── */
const viewApps = () => `<div id="apHome"><h1>Tus apps</h1><p class="muted">Webs y apps desplegadas en este servidor. Cada una corre aparte de tu Bytgon, guarda sus últimas versiones para volver atrás, y desplegar una versión nueva no corta la que está en marcha.</p>
  <section class="ll-card"><div id="apStatus">${statusCard()}</div></section>
  <section class="ll-card"><div class="ll-head"><h2>${icon('rocket')} Apps</h2><span class="sp"></span><a class="ll-btn pri" href="#/nueva">${icon('plus')} Nueva app</a></div><div class="ll-list" id="apList"><div class="ll-load"><span class="sk-spin"></span> Leyendo…</div></div></section></div>
  <div id="apSheet" hidden></div>`;
function paintApps() {
  $('#apStatus').innerHTML = statusCard();
  if ($('#llWhere')) $('#llWhere').textContent = S.apps ? (S.apps.length === 1 ? '1 app' : S.apps.length + ' apps') : '';
  const L = $('#apList'); if (!L) return;
  if (!S.apps) return;
  L.innerHTML = S.apps.length ? S.apps.map(appCard).join('') : `<div class="ll-empty">Todavía no hay ninguna app. <a href="#/nueva">Despliega la primera</a>: un repositorio de GitHub, una carpeta del proyecto o un ZIP.</div>`;
}
async function loadApps({ quiet = false } = {}) {
  const [st, ap] = await Promise.all([api('status'), api('apps')]);
  S.st = st; if (ap.ok && Array.isArray(ap.apps)) S.apps = ap.apps; else if (!quiet || !S.apps) { S.apps = S.apps || []; if (st.is_vps !== false && ap.error) toast('No se pudo leer la lista: ' + ap.error, { kind: 'bad' }); }
  paintApps(); if (S.open) paintSheet({ keep: true });
}
async function act(name, what, extra = {}) {
  if (S.busy[name]) return; S.busy[name] = what;
  const texts = { deploy: 'Despliegue en marcha: sigue el registro.', start: 'Arrancada.', stop: 'Parada.', restart: 'Reiniciada.', cancel: 'Cancelando…' };
  const r = await api(what, { name, ...extra }); delete S.busy[name];
  if (!r.ok) toast((r.code === 'needs-restart' ? '' : 'No se pudo: ') + (r.error || ''), { kind: 'bad', ms: 7000 }); else toast(r.note || texts[what] || 'Hecho.', { kind: 'ok', ms: 2500 });
  await loadApps({ quiet: true }); tick(); return r;   /* (tick: si ahora hay un despliegue en marcha, se mira más a menudo) */
}
async function removeApp(name) {
  const a = app(name); if (!a) return;
  const yes = await confirm({ title: '¿Borrar la app «' + name + '»?', text: 'Se para, se quita su sitio de nginx y se borran sus archivos y sus versiones de este servidor. No se puede deshacer.', ok: 'Borrar la app', cancel: 'Cancelar', danger: true });
  if (!yes) return; const r = await api('delete', { name, remove_files: true });
  if (!r.ok) return toast('No se pudo borrar: ' + (r.error || ''), { kind: 'bad' });
  toast('App borrada.', { kind: 'ok' }); if (S.open === name) location.hash = '#/apps'; await loadApps({ quiet: true });
}
function appMenu(a, anchor) {
  menu([a.running ? { label: 'Parar', icon: 'square', run: () => act(a.name, 'stop') } : { label: 'Arrancar', icon: 'play', run: () => act(a.name, 'start'), disabled: !a.current },
    { label: 'Reiniciar', icon: 'refresh-cw', run: () => act(a.name, 'restart'), disabled: !a.current }, { label: 'Ver el registro', icon: 'list', run: () => openApp(a.name, 'registro') },
    { sep: true }, { label: 'Borrar la app…', icon: 'trash-2', danger: true, run: () => removeApp(a.name) }], { anchor, align: 'end' });
}
function bindApps() {
  $('#v-apps').addEventListener('click', (e) => {
    const b = e.target.closest('[data-aa]'); const card = e.target.closest('[data-app]'); if (!b || !card) return; const a = app(card.dataset.app); if (!a) return;
    const k = b.dataset.aa;
    if (k === 'open') openApp(a.name, 'resumen'); else if (k === 'log') openApp(a.name, 'registro'); else if (k === 'more') appMenu(a, b);
    else if (k === 'deploy') deployNow(a);
  });
}
async function deployNow(a) {
  if (a.source && a.source.kind === 'zip') { toast('Esta app se despliega subiendo un ZIP: hazlo desde su ficha → Ajustes.', { ms: 6000 }); return openApp(a.name, 'ajustes'); }
  const r = await act(a.name, 'deploy'); if (r && r.ok) openApp(a.name, 'registro', { fresh: true });
}

/* ───────────────────────────── ficha de una app ───────────────────────────── */
function openApp(name, sec = 'resumen', { fresh = false } = {}) { S.sec = sec; if (fresh || S.open !== name) S.log = { kind: 'build', rel: '', pos: 0, text: '' }; if (location.hash !== '#/app/' + name) location.hash = '#/app/' + name; else { S.open = name; paintSheet(); } }
function paintSheet({ keep = false } = {}) {
  const box = $('#apSheet'), home = $('#apHome'); const a = app(S.open);
  if (!S.open) { box.hidden = true; home.hidden = false; stopLog(); return; }
  home.hidden = true; box.hidden = false;
  if (!a) { box.innerHTML = `<a class="ll-back" href="#/apps">${icon('arrow-left')} Apps</a>` + (S.apps ? note('warn', 'triangle-alert', 'Esa app no existe (o se ha borrado).') : '<div class="ll-load"><span class="sk-spin"></span> Leyendo…</div>'); return; }
  const [k, label] = stateOf(a);
  let kept = false;
  const head = `<a class="ll-back" href="#/apps">${icon('arrow-left')} Apps</a><div class="ll-head"><h1>${esc(a.name)}</h1><span class="ll-pill ${k}" id="shState">${esc(label)}</span><span class="sp"></span>
    <div class="ll-acts">${a.deploying ? (server228() ? `<button type="button" class="ll-btn" id="shCancel">${icon('x')} Cancelar el despliegue</button>` : `<button type="button" class="ll-btn" id="shWait" disabled title="Cancelar llega al reiniciar Bytgon">${icon('clock')} Desplegando…</button>`) : `<button type="button" class="ll-btn pri" id="shDeploy">${icon('rocket')} Desplegar</button>`}
    <button type="button" class="ll-btn ic" id="shMore" aria-label="Más acciones" aria-haspopup="menu">${icon('ellipsis-vertical')}</button></div></div>
    <div class="ll-seg" id="shSecs">${SECS.map(([id, t]) => `<button type="button" data-sec="${id}" aria-pressed="${S.sec === id}">${t}</button>`).join('')}</div>`;
  if (keep && box.dataset.app === a.name && box.dataset.sec === S.sec && ['registro', 'variables', 'ajustes'].includes(S.sec)) {
    /* no se repinta lo que el usuario está leyendo o escribiendo: solo la cabecera */
    const old = $('#shBody'); box.innerHTML = head; box.appendChild(old); kept = true;
  } else { box.innerHTML = head + `<section class="ll-card" id="shBody">${secHtml(a)}</section>`; if (S.sec === 'registro') startLog(a); else stopLog(); }
  box.dataset.app = a.name; box.dataset.sec = S.sec;
  $('#shSecs').onclick = (e) => { const b = e.target.closest('[data-sec]'); if (!b) return; S.sec = b.dataset.sec; paintSheet(); loadApps({ quiet: true }); };   /* al cambiar de sección, el estado al día */
  { const cur = $('#shSecs [aria-pressed="true"]'), strip = $('#shSecs'); if (cur && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2); }   /* la sección elegida, siempre a la vista */
  const d = $('#shDeploy'); if (d) d.onclick = () => deployNow(a); const c = $('#shCancel'); if (c) c.onclick = () => act(a.name, 'cancel');
  $('#shMore').onclick = (e) => appMenu(a, e.currentTarget);
  if (!kept) bindSec(a);   /* lo conservado ya tiene sus manejadores: engancharlos otra vez los duplicaría */
}
function secHtml(a) {
  if (S.sec === 'registro') return `<h2>${icon('list')} Registro <span class="sp"></span><div class="ll-seg" id="lgKind"><button type="button" data-k="build" aria-pressed="${S.log.kind === 'build'}">Despliegue</button><button type="button" data-k="run" aria-pressed="${S.log.kind === 'run'}">Ejecución</button></div></h2>
    <pre class="ll-log live" id="lgBox" tabindex="0" aria-live="off">${esc(S.log.text)}</pre><small id="lgInfo" class="muted"></small>`;
  if (S.sec === 'versiones') { const rs = (a.releases || []).slice().reverse();
    return `<h2>${icon('history')} Versiones</h2>` + (rs.length ? `<div class="ll-list">${rs.map((r) => `<div class="ll-item ${r.id === a.current ? 'ok' : ''}" data-rel="${esc(r.id)}">${icon(r.ok === false ? (r.canceled ? 'x' : 'triangle-alert') : r.id === a.current ? 'circle-check' : 'package')}<div class="b"><b>${esc(fmtDate(r.at))}</b> ${r.id === a.current ? '<span class="ll-pill ok">la que está puesta</span>' : r.ok === false ? `<span class="ll-pill">${r.canceled ? 'cancelada' : 'falló'}</span>` : ''}
      <small>${r.sha ? 'commit ' + esc(String(r.sha).slice(0, 7)) + ' · ' : ''}${esc(r.type || '')}${r.error ? ' · ' + esc(r.error) : ''}</small></div><div class="acts"><button type="button" class="ll-btn" data-ra="log">Registro</button>${r.ok !== false && r.id !== a.current ? '<button type="button" class="ll-btn" data-ra="back">Volver a esta</button>' : ''}</div></div>`).join('')}</div><small class="muted">Se conservan en el servidor las cinco últimas que funcionaron.</small>` : '<div class="ll-empty">Todavía no se ha desplegado ninguna versión.</div>');
  }
  if (S.sec === 'variables') { const ks = Object.keys(a.env || {});
    return `<h2>${icon('house:key')} Variables de esta app</h2><p class="muted">La app <b>no recibe las variables de tu Bytgon</b>: solo las que pongas aquí. Se guardan en el servidor (solo las lee el administrador), nunca se vuelven a enseñar, y se aplican en el siguiente despliegue o arranque.</p>
    <div class="ll-vars" id="vrList">${ks.length ? ks.map((k2) => `<div class="ll-var"><code>${esc(k2)}</code><span class="muted">•••</span><button type="button" class="ll-btn ic" data-vdel="${esc(k2)}" aria-label="Quitar ${esc(k2)}">${icon('trash-2')}</button></div>`).join('') : '<div class="ll-empty">Sin variables propias.</div>'}</div>
    <div class="ll-grid2" style="margin-top:12px"><label class="ll-f"><span>Nombre</span><input class="ll-in mono" id="vrName" placeholder="MI_VARIABLE" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><label class="ll-f"><span>Valor</span><input class="ll-in mono" id="vrValue" type="password" autocomplete="new-password" spellcheck="false"></label></div>
    <div class="ll-row"><button type="button" class="ll-btn pri" id="vrAdd">${icon('plus')} Guardar variable</button></div>`;
  }
  if (S.sec === 'ajustes') { const s = a.source || {};
    return `<h2>${icon('settings')} Ajustes</h2>
    <label class="ll-f"><span>Dominios (separados por comas; apunta antes su DNS a este servidor)</span><input class="ll-in mono" id="stDomains" value="${esc((a.domains || []).join(', '))}" placeholder="miweb.com, www.miweb.com" autocapitalize="none" spellcheck="false"></label>
    ${s.kind === 'github' ? `<div class="ll-grid2"><label class="ll-f"><span>Repositorio</span><input class="ll-in mono" id="stRepo" value="${esc(s.repo || '')}" autocapitalize="none" spellcheck="false"></label><label class="ll-f"><span>Rama</span><input class="ll-in mono" id="stBranch" value="${esc(s.branch || 'main')}" autocapitalize="none" spellcheck="false"></label></div>` : s.kind === 'local' ? `<label class="ll-f"><span>Carpeta del proyecto</span><input class="ll-in mono" id="stPath" value="${esc(s.path || '')}" autocapitalize="none" spellcheck="false"></label>` : `<label class="ll-f"><span>Subir una versión nueva (ZIP)</span><input class="ll-in" id="stZip" type="file" accept=".zip,application/zip"></label><div class="ll-row"><button type="button" class="ll-btn pri" id="stZipGo">${icon('upload')} Subir y desplegar</button></div>`}
    <div class="ll-grid2"><label class="ll-f"><span>Orden de compilación propia (opcional)</span><input class="ll-in mono" id="stBuild" value="${esc(a.build_cmd || '')}" placeholder="npm run build:prod" autocapitalize="none" spellcheck="false"></label><label class="ll-f"><span>Carpeta de salida (webs estáticas)</span><input class="ll-in mono" id="stOut" value="${esc(a.output_dir || '')}" placeholder="dist" autocapitalize="none" spellcheck="false"></label></div>
    <div id="stSw">${sw('data-s="keep"', 'Mantenerla viva', 'Si se cae, se vuelve a levantar sola.', a.keep_alive !== false)}${s.kind === 'github' ? sw('data-s="auto"', 'Desplegar sola cuando cambie el repositorio', 'Se mira la rama cada pocos minutos.', !!(a.auto_deploy && a.auto_deploy.enabled)) : ''}</div>
    <div class="ll-row"><button type="button" class="ll-btn pri" id="stSave">Guardar ajustes</button><span class="sp"></span><button type="button" class="ll-btn danger" id="stDelete">${icon('trash-2')} Borrar la app…</button></div>`;
  }
  const last = (a.releases || []).slice(-1)[0];
  return `<h2>${icon('rocket')} Resumen</h2><dl class="ll-kv"><dt>Dirección</dt><dd>${whereOf(a)}</dd><dt>Estado</dt><dd>${esc(stateOf(a)[1])}${a.port ? ' · puerto interno ' + esc(String(a.port)) : ''}</dd>
    <dt>Cómo se ejecuta</dt><dd>${a.sandbox === 'systemd' ? 'aislada: usuario sin privilegios, sin acceso a tu Bytgon, con límite de memoria' : a.sandbox === 'plain' ? 'con entorno mínimo (sin las variables de tu Bytgon)' : 'sin aislar (llega al reiniciar Bytgon)'}</dd>
    <dt>Fuente</dt><dd>${sourceOf(a)}</dd><dt>Tipo</dt><dd>${esc(a.kind_detected || a.type || 'auto')}</dd><dt>Último despliegue</dt><dd>${last ? esc(fmtDate(last.at)) + (last.ok === false ? ' — ' + esc(last.error || 'falló') : ' — correcto') : 'ninguno todavía'}</dd>
    <dt>Variables propias</dt><dd>${Object.keys(a.env || {}).length}</dd></dl>
    ${a.local_url && !a.url ? `<div class="ll-row" style="margin-top:12px"><button type="button" class="ll-btn" id="rsCopy">${icon('copy')} Copiar la dirección interna</button></div>` : ''}`;
}
function bindSec(a) {
  const on = (sel, fn) => { const x = $(sel); if (x) x.onclick = fn; };
  on('#rsCopy', () => copy(a.local_url, 'Dirección copiada'));
  on('#lgKind', (e) => { const b = e.target.closest('[data-k]'); if (!b) return; S.log = { kind: b.dataset.k, rel: '', pos: 0, text: '' }; paintSheet(); });
  const body = $('#shBody');
  if (S.sec === 'versiones') body.onclick = async (e) => { const b = e.target.closest('[data-ra]'); const row = e.target.closest('[data-rel]'); if (!b || !row) return; const rel = row.dataset.rel;
    if (b.dataset.ra === 'log') { S.log = { kind: 'build', rel, pos: 0, text: '' }; S.sec = 'registro'; return paintSheet(); }
    if (await confirm({ title: '¿Volver a la versión del ' + fmtDate((a.releases.find((r) => r.id === rel) || {}).at) + '?', text: 'Arranca esa versión en otro puerto y, solo si responde, pasa a ser la buena: no hay corte.', ok: 'Volver a esta', cancel: 'Cancelar' })) act(a.name, 'rollback', { release: rel }); };
  if (S.sec === 'variables') {
    body.onclick = async (e) => { const d = e.target.closest('[data-vdel]'); if (!d) return; if (!(await confirm({ title: '¿Quitar la variable ' + d.dataset.vdel + '?', text: 'Dejará de pasarse a la app en el siguiente arranque.', ok: 'Quitar', cancel: 'Cancelar', danger: true }))) return; const r = await api('set', { name: a.name, env_patch: { [d.dataset.vdel]: '' } }); if (!r.ok) return toast('No se pudo: ' + (r.error || ''), { kind: 'bad' }); await loadApps({ quiet: true }); paintSheet(); };
    on('#vrAdd', async () => { const n = $('#vrName').value.trim(), v = $('#vrValue').value; if (!/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(n)) return toast('El nombre solo puede llevar letras, cifras y guion bajo, y no empezar por cifra.', { kind: 'warn', ms: 6000 }); if (!v) return toast('Escribe el valor.', { kind: 'warn' });
      const r = await api('set', { name: a.name, env_patch: { [n]: v } }); if (!r.ok) return toast('No se pudo: ' + (r.error || ''), { kind: 'bad' }); toast('Guardada. Se aplicará en el siguiente despliegue o arranque.', { kind: 'ok', ms: 4000 }); await loadApps({ quiet: true }); paintSheet(); });
  }
  if (S.sec === 'ajustes') {
    $('#stSw').addEventListener('click', (e) => { const b = e.target.closest('.ll-sw'); if (b) b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); });
    on('#stSave', async () => { const s = a.source || {}; const val = (id) => ($(id) ? $(id).value.trim() : undefined); const chk = (k2) => { const x = $(`#stSw [data-s="${k2}"]`); return x ? x.getAttribute('aria-checked') === 'true' : undefined; };
      const spec = { name: a.name, domains: val('#stDomains'), build_cmd: val('#stBuild') || '', output_dir: val('#stOut') || '', keep_alive: chk('keep'), source: s.kind === 'github' ? { kind: 'github', repo: val('#stRepo'), branch: val('#stBranch') || 'main' } : s.kind === 'local' ? { kind: 'local', path: val('#stPath') } : { kind: 'zip' } };
      if (chk('auto') !== undefined) spec.auto_deploy = { enabled: chk('auto') };
      const r = await api('set', spec); if (!r.ok) return toast('No se pudo guardar: ' + (r.error || ''), { kind: 'bad', ms: 7000 }); toast('Ajustes guardados. Los dominios se aplican en el siguiente despliegue.', { kind: 'ok', ms: 4500 }); await loadApps({ quiet: true }); });
    on('#stDelete', () => removeApp(a.name));
    on('#stZipGo', async () => { const f = $('#stZip').files[0]; if (!f) return toast('Elige un archivo ZIP.', { kind: 'warn' }); const z = await zip64(f); if (!z) return; const r = await act(a.name, 'deploy', { zip_base64: z }); if (r && r.ok) openApp(a.name, 'registro', { fresh: true }); });
  }
}
/* el registro, en vivo: se pide solo lo nuevo (logs&from=); con un servidor anterior, la cola entera cada vez */
function stopLog() { clearTimeout(S.logTimer); S.logTimer = null; }
function startLog(a) { stopLog(); pullLog(a.name); }
async function pullLog(name) {
  if (S.open !== name || S.sec !== 'registro' || document.hidden) { S.logTimer = setTimeout(() => pullLog(name), 1500); return; }
  const L = S.log; const p = { name, kind: L.kind }; if (L.rel) p.release = L.rel; if (server228()) p.from = String(L.pos);
  const r = await api('logs', undefined, p); const box = $('#lgBox'); if (S.open !== name || S.sec !== 'registro' || !box) return;
  if (r.ok) {
    if (L.kind === 'build' && !L.rel && r.release) L.rel = r.release;          /* el registro se queda con SU versión (al acabar no salta al de la que está puesta) */
    if (r.deploying) L.live = true; else if (L.live) { L.live = false; loadApps({ quiet: true }); }   /* acaba de terminar: el estado, al día ya */
    const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
    if (r.next !== undefined && server228()) { if (r.size < L.pos) { L.pos = 0; L.text = ''; } else if (r.log) { L.text += r.log; L.pos = r.next; } } else L.text = r.log || '';
    if (L.text.length > 400000) L.text = '…\n' + L.text.slice(-300000);
    if (box.textContent !== L.text) { box.textContent = L.text; if (stick) box.scrollTop = box.scrollHeight; }
    const a = app(name); $('#lgInfo').textContent = L.kind === 'build' ? (a && a.deploying ? 'Desplegando… el registro se actualiza solo.' : (L.text ? '' : 'Todavía no hay ningún despliegue.')) : (L.text ? 'Lo que escribe la app mientras funciona.' : 'La app todavía no ha escrito nada.');
  }
  const a = app(name); S.logTimer = setTimeout(() => pullLog(name), a && a.deploying ? 1000 : L.kind === 'run' ? 3000 : 5000);
}
function zip64(file) {
  if (file.size > 80 * 1048576) { toast('El ZIP pasa de 80 MB. Súbelo a un repositorio o ponlo en una carpeta del proyecto.', { kind: 'warn', ms: 7000 }); return Promise.resolve(null); }
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => { toast('No se pudo leer el archivo.', { kind: 'bad' }); res(null); }; fr.readAsDataURL(file); });
}

/* ───────────────────────────── vista: nueva app ───────────────────────────── */
const viewNueva = () => `<h1>Nueva app</h1><p class="muted">Dile de dónde sale el código. El Launch Lab lo descarga, instala sus dependencias, lo compila, lo arranca y comprueba que responde.</p>
  <section class="ll-card"><h2>${icon('plus')} Qué desplegar</h2>
    <label class="ll-f"><span>Nombre (letras minúsculas, cifras y guiones)</span><input class="ll-in mono" id="nwName" placeholder="mi-web" maxlength="40" autocapitalize="none" autocomplete="off" spellcheck="false"></label>
    <div class="ll-f"><span>De dónde sale</span><div class="ll-seg" id="nwKind"><button type="button" data-k="github" aria-pressed="true">GitHub</button><button type="button" data-k="local" aria-pressed="false">Carpeta del proyecto</button><button type="button" data-k="zip" aria-pressed="false">Un ZIP</button></div></div>
    <div id="nwSrc"></div>
    <label class="ll-f"><span>Dominio (opcional; puedes ponerlo después)</span><input class="ll-in mono" id="nwDomain" placeholder="miweb.com" autocapitalize="none" spellcheck="false"></label>
    <div class="ll-row"><button type="button" class="ll-btn pri" id="nwGo">${icon('rocket')} Crear y desplegar</button><span id="nwMsg" class="muted"></span></div></section>`;
function paintSrc() {
  const k = S.kind;
  $('#nwSrc').innerHTML = k === 'github' ? `<div class="ll-grid2"><label class="ll-f"><span>Repositorio (usuario/repositorio o su dirección)</span><input class="ll-in mono" id="nwRepo" placeholder="usuario/mi-web" autocapitalize="none" spellcheck="false"></label><label class="ll-f"><span>Rama</span><input class="ll-in mono" id="nwBranch" value="main" autocapitalize="none" spellcheck="false"></label></div><small class="muted">Los repositorios privados necesitan GitHub conectado en tu Bytgon.</small>`
    : k === 'local' ? `<label class="ll-f"><span>Carpeta dentro del proyecto</span><input class="ll-in mono" id="nwPath" placeholder="assets/webs/mi-web" autocapitalize="none" spellcheck="false"></label><small class="muted">Una carpeta concreta, nunca la raíz. No se copian <span class="mono">.env</span> ni archivos de claves.</small>`
      : `<label class="ll-f"><span>Archivo ZIP (hasta 80 MB)</span><input class="ll-in" id="nwZip" type="file" accept=".zip,application/zip"></label>`;
}
function bindNueva() {
  paintSrc();
  $('#nwKind').onclick = (e) => { const b = e.target.closest('[data-k]'); if (!b) return; S.kind = b.dataset.k; $$('#nwKind button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); paintSrc(); };
  $('#nwGo').onclick = async () => {
    const name = $('#nwName').value.trim().toLowerCase(); const msg = $('#nwMsg'); const say = (t) => { msg.textContent = t; };
    if (!NAME.test(name)) return say('Pon un nombre: minúsculas, cifras y guiones (por ejemplo «mi-web»).');
    if (app(name)) return say('Ya hay una app con ese nombre.');
    const spec = { name, domains: $('#nwDomain').value.trim() }; let zip = null;
    if (S.kind === 'github') { const repo = $('#nwRepo').value.trim(); if (!repo) return say('Escribe el repositorio.'); spec.source = { kind: 'github', repo, branch: $('#nwBranch').value.trim() || 'main' }; }
    else if (S.kind === 'local') { const p = $('#nwPath').value.trim().replace(/^\/+|\/+$/g, ''); if (!p) return say('Escribe la carpeta (no la raíz).'); spec.source = { kind: 'local', path: p }; }
    else { const f = $('#nwZip').files[0]; if (!f) return say('Elige el archivo ZIP.'); zip = await zip64(f); if (!zip) return; spec.source = { kind: 'zip' }; }
    say('Creando…'); $('#nwGo').disabled = true;
    const c = await api('create', spec); if (!c.ok) { $('#nwGo').disabled = false; return say('No se pudo crear: ' + (c.error || '')); }
    const d = await api('deploy', zip ? { name, zip_base64: zip } : { name }); $('#nwGo').disabled = false; say('');
    await loadApps({ quiet: true });
    if (!d.ok) { toast('Creada, pero el despliegue no ha empezado: ' + (d.error || ''), { kind: 'bad', ms: 7000 }); return openApp(name, 'resumen'); }
    $('#nwName').value = ''; openApp(name, 'registro', { fresh: true });
  };
}

/* ───────────────────────────── vista: guía ───────────────────────────── */
const viewGuia = () => `<h1>Cómo funciona</h1><section class="ll-card ll-guide">
  <p><b>Qué hace.</b> Toma el código de un repositorio de GitHub, de una carpeta del proyecto o de un ZIP; instala sus dependencias, lo compila, lo arranca y comprueba que responde. Si le pones un dominio, escribe su sitio en nginx y pide el certificado.</p>
  <p><b>Cada app, aparte de tu Bytgon.</b> Lo que despliegas no es código de Bytgon y se trata como tal: en un servidor corre con un usuario sin privilegios, no puede leer la carpeta de Bytgon ni las de las otras apps, solo escribe en la suya y tiene un límite de memoria. <b>No recibe tus claves</b>: si necesita una variable, pónsela en su ficha → Variables.</p>
  <p><b>Sin cortes.</b> Una versión nueva arranca en otro puerto; si responde, pasa a ser la buena y se para la anterior. Si no responde, no se cambia nada. Puedes <b>cancelar</b> un despliegue y <b>volver</b> a cualquiera de las últimas versiones.</p>
  <p><b>La dirección.</b> Con dominio (y su DNS apuntando aquí) se sirve por <span class="mono">https://</span> en cuanto hay certificado; hasta entonces, por <span class="mono">http://</span>. Sin dominio, la app solo se abre desde el propio servidor.</p>
  <p><b>Límites.</b> Fuente de hasta 1 GB, compilación de hasta 20 minutos, y siempre se deja 1 GB libre en el disco.</p>
  <p><a href="/terminal.html">Abrir la terminal</a> · <a href="/deploy-lab-classic.html">Versión clásica del Launch Lab</a></p></section>`;

/* ═════════════════════════════ arranque ═════════════════════════════ */
const VIEWS = { apps: [viewApps, bindApps], nueva: [viewNueva, bindNueva], guia: [viewGuia, null] };
function route() {
  const m = location.hash.match(/^#\/app\/([a-z0-9-]+)/); let t = m ? 'apps' : (location.hash.match(/^#\/([a-z]+)/) || [])[1]; if (!VIEWS[t]) t = 'apps'; S.tab = t;
  S.open = m ? m[1] : ''; if (!m) stopLog();
  for (const [id] of TABS) { const sec = $('#v-' + id); if (sec) sec.hidden = id !== t; }
  $$('#llNav a, #llTabs a').forEach((a) => { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = (S.open ? S.open + ' · ' : (TABS.find((x) => x[0] === t) || [])[1] + ' · ') + 'Launch Lab · Bytgon';
  if (t === 'apps') paintSheet();
  window.scrollTo(0, 0);
}
function toggleTheme() { theme.toggle(); $('#llTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
function moreMenu(anchor) {
  menu([{ label: 'Recargar', icon: 'refresh-cw', run: () => loadApps() }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme },
    { sep: true }, { label: 'Versión clásica del Launch Lab', icon: 'history', run: () => { location.href = '/deploy-lab-classic.html'; } }, { label: 'Terminal', icon: 'house:terminal', run: () => { location.href = '/terminal.html'; } }, { label: 'Ir al panel', icon: 'send', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor, align: 'end' });
}
function tick() { clearTimeout(S.timer); const any = (S.apps || []).some((a) => a.deploying); S.timer = setTimeout(async () => { if (!document.hidden) await loadApps({ quiet: true }); tick(); }, any ? 2500 : 15000); }
window.LaunchLabBoot = async function ({ token }) {
  S.token = token;
  $('#llNav').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}">${icon(ic)} ${t}</a>`).join('');
  $('#llTabs').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}" aria-label="${t}">${icon(ic)}<span>${t}</span></a>`).join('');
  $('#llTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#llTheme').onclick = toggleTheme; $('#llMore').innerHTML = icon('ellipsis-vertical'); $('#llMore').onclick = (e) => moreMenu(e.currentTarget);
  $('#llMain').innerHTML = TABS.map(([id]) => `<section class="ll-view" id="v-${id}" hidden>${VIEWS[id][0]()}</section>`).join('');
  for (const [id] of TABS) { const bind = VIEWS[id][1]; if (bind) bind(); }
  document.body.classList.add('ready');
  window.addEventListener('hashchange', route); route();
  await loadApps();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadApps({ quiet: true }); });
  tick();
};
