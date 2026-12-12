// assets/base/app.js — v230 · BASE LAB 2: la página (/base-lab.html)
// ============================================================================
// Bytgon Base es «el backend de tus webs» en tu propio servidor: usuarios, base de datos y archivos por proyecto. Esta página es su
// panel: lista de proyectos y ficha de cada uno (resumen y cómo conectarlo, usuarios, datos, archivos, reglas, actividad y ajustes).
// El motor es el de siempre (/api/base-admin): esta página es su interfaz nueva. No guarda nada en el navegador.
// ============================================================================
import { icon, esc, toast, menu, dialog, confirm, theme, el, download } from '/assets/studio-kit/kit.js?v=2550';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TABS = [['proyectos', 'Proyectos', 'package'], ['guia', 'Guía', 'book-open']];
const SECS = [['resumen', 'Resumen'], ['usuarios', 'Usuarios'], ['datos', 'Datos'], ['archivos', 'Archivos'], ['reglas', 'Reglas'], ['actividad', 'Actividad'], ['ajustes', 'Ajustes']];
const LEVELS = [['public', 'cualquiera'], ['auth', 'con sesión'], ['owner', 'su dueño'], ['self', 'uno mismo'], ['admin', 'administradores'], ['none', 'nadie']];
const ST_LEVELS = [['public', 'cualquiera'], ['auth', 'con sesión'], ['userFolder', 'cada uno en su carpeta'], ['admin', 'administradores'], ['none', 'nadie']];
const S = { token: null, tab: '', projects: null, mailer: null, open: '', sec: 'resumen', p: null, rules: null, stats: null, col: '', q: '' };
window.__bs = { S };
const fmtDate = (t) => { if (!t) return '—'; const d = new Date(t); return isNaN(d) ? '—' : d.toLocaleString('es-ES', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
const fmtMB = (b) => { const n = Number(b) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : n >= 1024 ? Math.round(n / 1024) + ' KB' : n + ' B'; };
const note = (kind, ic, html) => `<div class="bs-note ${kind}">${icon(ic)}<div>${html}</div></div>`;
const sw = (attrs, title, sub = '', on = false) => `<button type="button" class="bs-sw" role="switch" aria-checked="${on ? 'true' : 'false'}" ${attrs}><span class="t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span><i aria-hidden="true"></i></button>`;
const opts = (list, cur) => list.map(([v, t]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`).join('');
const PID = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])$/;

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts2 = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts2, headers: { Authorization: 'Bearer ' + t, ...(opts2.body ? { 'Content-Type': 'application/json' } : {}) } }); if (opts2.raw) return r; let j = null; try { j = await r.json(); } catch {} if (j && typeof j === 'object') { if (!r.ok && j.ok === undefined) j.ok = false; j.status = r.status; return j; } return { ok: false, status: r.status, error: 'El servidor no ha contestado bien (' + r.status + ').' }; }
  catch (e) { return opts2.raw ? null : { ok: false, status: 0, error: 'Sin conexión con tu Bytgon.' }; }
}
const api = (action, body, params) => { const q = new URLSearchParams({ action, ...(S.open ? { project: S.open } : {}), ...(params || {}) }); return body !== undefined ? call('/api/base-admin?' + q, { method: 'POST', body: JSON.stringify({ ...(S.open ? { project: S.open } : {}), ...body }) }) : call('/api/base-admin?' + q); };
const fail = (r, what = 'No se pudo') => { toast(what + ': ' + (r.error || ''), { kind: 'bad', ms: 7000 }); return false; };
const copy = async (txt, what = 'Copiado') => {
  let done = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(txt); done = true; } } catch { /* se prueba el otro */ }
  if (!done) { try { const ta = document.createElement('textarea'); ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); done = document.execCommand('copy') === true; ta.remove(); } catch { done = false; } }
  toast(done ? what : 'No he podido copiar: selecciona el texto y cópialo a mano.', done ? { kind: 'ok', ms: 1800 } : { kind: 'warn', ms: 5000 });
};
/** Un diálogo con campos; devuelve { campo: valor } o null. */
function ask({ title, sub = '', fields, ok = 'Guardar', danger = false }) {
  const body = el(`<div>${fields.map((f) => `<label class="bs-f"><span>${f.label}</span>${f.type === 'textarea' ? `<textarea class="bs-in bs-ta" data-k="${f.k}" spellcheck="false">${esc(f.value || '')}</textarea>` : `<input class="bs-in ${f.mono ? 'mono' : ''}" data-k="${f.k}" type="${f.type || 'text'}" value="${esc(f.value || '')}" placeholder="${esc(f.ph || '')}" autocomplete="${f.type === 'password' ? 'new-password' : 'off'}" autocapitalize="none" spellcheck="false">`}</label>`).join('')}<small class="muted" data-msg></small></div>`);
  return dialog({ title, sub, body, width: 520, buttons: [{ label: 'Cancelar', value: null }, { label: ok, value: 'ok', danger, primary: !danger }] }).then((v) => (v === 'ok' ? Object.fromEntries($$('[data-k]', body).map((x) => [x.dataset.k, x.value])) : null));
}

/* ───────────────────────────── vista: proyectos ───────────────────────────── */
const viewProyectos = () => `<div id="pjHome"><h1>Tus proyectos</h1><p class="muted">Cada proyecto es el «backend» de una web: sus usuarios, su base de datos y sus archivos, guardados en este servidor. Tu web se conecta con una línea.</p>
  <section class="bs-card"><div class="bs-head"><h2>${icon('package')} Proyectos</h2></div><div class="bs-list" id="pjList"><div class="bs-load"><span class="sk-spin"></span> Leyendo…</div></div></section>
  <section class="bs-card"><h2>${icon('plus')} Nuevo proyecto</h2><div class="bs-grid2"><label class="bs-f"><span>Nombre</span><input class="bs-in" id="pjName" placeholder="Mi tienda" maxlength="80" autocomplete="off"></label><label class="bs-f"><span>Identificador (minúsculas, cifras y guiones)</span><input class="bs-in mono" id="pjId" placeholder="mi-tienda" maxlength="48" autocapitalize="none" autocomplete="off" spellcheck="false"></label></div>
    <div class="bs-row"><button type="button" class="bs-btn pri" id="pjGo">${icon('plus')} Crear proyecto</button><span class="muted" id="pjMsg"></span></div></section></div>
  <div id="pjSheet" hidden></div>`;
function paintProjects() {
  const L = $('#pjList'); if (!L || !S.projects) return;
  if ($('#bsWhere')) $('#bsWhere').textContent = S.projects.length === 1 ? '1 proyecto' : S.projects.length + ' proyectos';
  L.innerHTML = S.projects.length ? S.projects.map((p) => { const st = p.stats || {}; return `<div class="bs-item" data-p="${esc(p.id)}">${icon('package')}<div class="b"><b>${esc(p.name)}</b> <span class="bs-pill">${esc(p.id)}</span>
      <small>${Number(st.users) || 0} usuarios · ${Number(st.docs) || 0} documentos · ${Number(st.storageFiles) || 0} archivos (${fmtMB(st.storageBytes)}) · creado ${esc(fmtDate(p.createdAt))}</small></div>
      <div class="acts"><button type="button" class="bs-btn pri" data-pa="open">Abrir</button></div></div>`; }).join('') : '<div class="bs-empty">Todavía no hay ningún proyecto. Crea el primero aquí abajo.</div>';
}
async function loadProjects() {
  const was = S.open; S.open = ''; const r = await api('summary'); S.open = was;
  if (!r.ok) { $('#pjList').innerHTML = note(r.not_local ? 'warn' : 'bad', 'triangle-alert', `<b>${r.not_local ? 'Bytgon Base vive en tu propio servidor.' : 'No se pudo leer.'}</b> ${esc(r.error || '')}`); S.projects = S.projects || []; return; }
  S.projects = r.projects || []; S.mailer = r.mailer; paintProjects();
}
function bindProyectos() {
  const slug = (t) => String(t).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  $('#pjName').addEventListener('input', () => { const i = $('#pjId'); if (!i.dataset.touched) i.value = slug($('#pjName').value); });
  $('#pjId').addEventListener('input', () => { $('#pjId').dataset.touched = '1'; });
  $('#pjGo').onclick = async () => {
    const name = $('#pjName').value.trim(), id = $('#pjId').value.trim(); const say = (t) => { $('#pjMsg').textContent = t; };
    if (!name) return say('Ponle un nombre.'); if (!PID.test(id)) return say('El identificador: minúsculas, cifras y guiones (de 2 a 48).');
    say('Creando…'); const was = S.open; S.open = ''; const r = await api('project-create', { id, name }); S.open = was; say('');
    if (!r.ok) return say(r.error || 'No se pudo crear.');
    $('#pjName').value = ''; $('#pjId').value = ''; delete $('#pjId').dataset.touched; await loadProjects(); location.hash = '#/p/' + r.project.id;
  };
  $('#v-proyectos').addEventListener('click', (e) => { const b = e.target.closest('[data-pa]'); const row = e.target.closest('[data-p]'); if (b && row) location.hash = '#/p/' + row.dataset.p; });
}

/* ───────────────────────────── ficha de un proyecto ───────────────────────────── */
async function openProject() {
  const box = $('#pjSheet'), home = $('#pjHome');
  if (!S.open) { box.hidden = true; home.hidden = false; return; }
  home.hidden = true; box.hidden = false;
  if (!S.p || S.p.id !== S.open) { box.innerHTML = `<a class="bs-back" href="#/proyectos">${icon('arrow-left')} Proyectos</a><div class="bs-load"><span class="sk-spin"></span> Leyendo…</div>`; const r = await api('project-get'); if (!r.ok) { box.innerHTML = `<a class="bs-back" href="#/proyectos">${icon('arrow-left')} Proyectos</a>` + note('warn', 'triangle-alert', esc(r.error || 'Ese proyecto no existe.')); return; } S.p = r.project; S.rules = r.rules; S.stats = r.stats; S.col = ''; S.q = ''; }
  paintSheet();
}
function paintSheet() {
  const box = $('#pjSheet'); const p = S.p; if (!p) return;
  box.innerHTML = `<a class="bs-back" href="#/proyectos">${icon('arrow-left')} Proyectos</a><div class="bs-head"><h1>${esc(p.name)}</h1><span class="bs-pill">${esc(p.id)}</span></div>
    <div class="bs-seg" id="shSecs">${SECS.map(([id, t]) => `<button type="button" data-sec="${id}" aria-pressed="${S.sec === id}">${t}</button>`).join('')}</div>
    <section class="bs-card" id="shBody"><div class="bs-load"><span class="sk-spin"></span> Leyendo…</div></section>`;
  $('#shSecs').onclick = (e) => { const b = e.target.closest('[data-sec]'); if (!b) return; S.sec = b.dataset.sec; paintSheet(); };
  { const cur = $('#shSecs [aria-pressed="true"]'), strip = $('#shSecs'); if (cur && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2); }
  ({ resumen: secResumen, usuarios: secUsuarios, datos: secDatos, archivos: secArchivos, reglas: secReglas, actividad: secActividad, ajustes: secAjustes })[S.sec]($('#shBody'), p);
}
async function secResumen(box, p) {
  const r = await api('stats'); if (r.ok) S.stats = r.stats; const st = S.stats || {};
  const snippet = `<script src="${location.origin}/assets/bytgon-base.js"></scr` + `ipt>\n<script>\n  const base = BytgonBase.init({ projectId: '${p.id}', apiKey: '${p.apiKey}', baseUrl: '${location.origin}' });\n</scr` + `ipt>`;
  box.innerHTML = `<h2>${icon('package')} Resumen</h2><div class="bs-stats"><div class="bs-stat"><small>Usuarios</small><b>${Number(st.users) || 0}</b><span>${p.auth && p.auth.allowSignup ? 'registro abierto' : 'registro cerrado'}</span></div><div class="bs-stat"><small>Documentos</small><b>${Number(st.docs) || 0}</b><span>${Number(st.collections) || 0} colecciones</span></div><div class="bs-stat"><small>Archivos</small><b>${Number(st.storageFiles) || 0}</b><span>${fmtMB(st.storageBytes)}</span></div></div>
    <h2 style="margin-top:18px">${icon('link')} Conectar tu web</h2><p class="muted">Pega esto en tu página. La clave del proyecto es pública (identifica el proyecto, no da permisos): lo que cada visitante puede hacer lo deciden las <b>Reglas</b>.</p>
    <code class="bs-code" id="rsSnip">${esc(snippet)}</code><div class="bs-row"><button type="button" class="bs-btn" id="rsCopy">${icon('copy')} Copiar</button><button type="button" class="bs-btn" id="rsKey">${icon('copy')} Copiar solo la clave</button></div>
    ${S.mailer === false ? note('warn', 'triangle-alert', '<b>El correo no está configurado en este Bytgon.</b> «Entrar con código» no podrá enviar el código por correo: puedes dárselo tú desde Usuarios.') : ''}`;
  $('#rsCopy').onclick = () => copy(snippet, 'Fragmento copiado'); $('#rsKey').onclick = () => copy(p.apiKey, 'Clave copiada');
}
async function secUsuarios(box) {
  box.innerHTML = `<div class="bs-head"><h2>${icon('eye')} Usuarios</h2><span class="sp"></span><button type="button" class="bs-btn pri" id="usNew">${icon('plus')} Nuevo usuario</button></div>
    <label class="bs-f"><span>Buscar por correo o nombre</span><input class="bs-in" id="usQ" value="${esc(S.q)}" type="search" autocomplete="off"></label><div class="bs-list" id="usList"><div class="bs-load"><span class="sk-spin"></span></div></div>`;
  const load = async () => { const r = await api('users-list', undefined, { q: S.q, limit: '200' }); const L = $('#usList'); if (!L) return; if (!r.ok) { L.innerHTML = note('bad', 'triangle-alert', esc(r.error || '')); return; }
    L.innerHTML = r.users.length ? r.users.map((u) => `<div class="bs-item ${u.disabled ? '' : 'ok'}" data-u="${esc(u.uid)}" data-mail="${esc(u.email)}">${icon(u.disabled ? 'lock' : 'circle-check')}<div class="b"><b>${esc(u.email)}</b> ${u.emailVerified ? '<span class="bs-pill ok">verificado</span>' : '<span class="bs-pill">sin verificar</span>'}${u.disabled ? ' <span class="bs-pill warn">desactivado</span>' : ''}
      <small>${u.displayName ? esc(u.displayName) + ' · ' : ''}alta ${esc(fmtDate(u.createdAt))}${u.lastLoginAt ? ' · última entrada ' + esc(fmtDate(u.lastLoginAt)) : ''}</small></div><div class="acts"><button type="button" class="bs-btn ic" data-um aria-label="Acciones de ${esc(u.email)}" aria-haspopup="menu">${icon('ellipsis-vertical')}</button></div></div>`).join('') : `<div class="bs-empty">${S.q ? 'Nadie coincide con esa búsqueda.' : 'Todavía no hay usuarios. Se crean solos cuando alguien se registra en tu web, o aquí.'}</div>`;
    L.dataset.users = JSON.stringify(r.users.map((u) => [u.uid, u.emailVerified, u.disabled])); };
  let t = null; $('#usQ').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { S.q = $('#usQ').value.trim(); load(); }, 300); });
  $('#usNew').onclick = async () => { const v = await ask({ title: 'Nuevo usuario', fields: [{ k: 'email', label: 'Correo', type: 'email' }, { k: 'name', label: 'Nombre (opcional)' }, { k: 'password', label: 'Contraseña (mínimo 6)', type: 'password' }], ok: 'Crear' }); if (!v) return; const r = await api('user-create', { email: v.email.trim(), name: v.name.trim(), password: v.password, verified: true }); if (!r.ok) return fail(r, 'No se pudo crear'); toast('Usuario creado.', { kind: 'ok' }); load(); };
  $('#usList').addEventListener('click', (e) => { const b = e.target.closest('[data-um]'); const row = e.target.closest('[data-u]'); if (!b || !row) return; const uid = row.dataset.u, mail = row.dataset.mail; const meta = (JSON.parse($('#usList').dataset.users || '[]').find((x) => x[0] === uid)) || [uid, false, false];
    const up = async (body, okText) => { const r = await api('user-update', { uid, ...body }); if (!r.ok) return fail(r); toast(okText, { kind: 'ok', ms: 2200 }); load(); };
    menu([{ label: meta[1] ? 'Quitar «verificado»' : 'Marcar como verificado', icon: 'check', run: () => up({ verified: !meta[1] }, 'Hecho.') }, { label: meta[2] ? 'Volver a activar' : 'Desactivar (no podrá entrar)', icon: meta[2] ? 'play' : 'lock', run: () => up({ disabled: !meta[2] }, meta[2] ? 'Activado.' : 'Desactivado: sus sesiones se han cerrado.') },
      { label: 'Cambiar su contraseña…', icon: 'house:key', run: async () => { const v = await ask({ title: 'Contraseña nueva para ' + mail, fields: [{ k: 'password', label: 'Contraseña (mínimo 6)', type: 'password' }], ok: 'Cambiar' }); if (!v) return; const r = await api('user-set-password', { uid, password: v.password }); if (!r.ok) return fail(r); toast('Contraseña cambiada.', { kind: 'ok' }); } },
      { label: 'Darle un código de entrada…', icon: 'send', run: async () => { const r = await api('user-code-issue', { email: mail, purpose: 'login' }); if (!r.ok) return fail(r); const body = el(`<div><p>Dale este código a <b>${esc(mail)}</b> (vale ${Number(r.expiresInMin) || 10} minutos):</p><code class="bs-code" style="font-size:22px;text-align:center;letter-spacing:.2em">${esc(r.code)}</code></div>`); dialog({ title: 'Código de entrada', body, width: 420, buttons: [{ label: 'Copiar', value: 'c', onClick: () => { copy(String(r.code), 'Código copiado'); return false; } }, { label: 'Cerrar', value: null }] }); } },
      { sep: true }, { label: 'Borrar el usuario…', icon: 'trash-2', danger: true, run: async () => { if (!(await confirm({ title: '¿Borrar a ' + mail + '?', text: 'Se borra su cuenta de este proyecto. Los documentos que creó se quedan.', ok: 'Borrar', cancel: 'Cancelar', danger: true }))) return; const r = await api('user-delete', { uid }); if (!r.ok) return fail(r); toast('Usuario borrado.', { kind: 'ok' }); load(); } }], { anchor: b, align: 'end' }); });
  load();
}
async function secDatos(box) {
  const crumbs = () => { const segs = S.col ? S.col.split('/') : []; let acc = []; return `<div class="bs-chips"><button type="button" class="bs-btn" data-go="">${icon('package')} Colecciones</button>${segs.map((s, i) => { acc.push(s); return i % 2 === 0 ? `<button type="button" class="bs-btn" data-go="${esc(acc.join('/'))}">${esc(s)}</button>` : `<span class="bs-pill">${esc(s)}</span>`; }).join('')}</div>`; };
  box.innerHTML = `<div class="bs-head"><h2>${icon('list')} Datos</h2><span class="sp"></span><button type="button" class="bs-btn pri" id="dbNew">${icon('plus')} ${S.col ? 'Nuevo documento' : 'Nueva colección'}</button></div><div id="dbCrumbs">${crumbs()}</div><div class="bs-list" id="dbList" style="margin-top:12px"><div class="bs-load"><span class="sk-spin"></span></div></div>`;
  const L = $('#dbList');
  if (!S.col) { const r = await api('db-collections'); if (!r.ok) { L.innerHTML = note('bad', 'triangle-alert', esc(r.error || '')); } else L.innerHTML = r.collections.length ? `<div class="bs-chips">${r.collections.map((c) => `<button type="button" class="bs-btn" data-go="${esc(typeof c === 'string' ? c : c.name || c.id)}">${icon('folder')} ${esc(typeof c === 'string' ? c : c.name || c.id)}${c && c.docs != null ? ` <small>(${Number(c.docs) || 0})</small>` : ''}</button>`).join('')}</div>` : '<div class="bs-empty">La base de datos está vacía. Las colecciones aparecen solas cuando tu web guarda algo, o crea una aquí.</div>'; }
  else { const r = await api('db-query', { col: S.col, limit: 100 }); if (!r.ok) L.innerHTML = note('bad', 'triangle-alert', esc(r.error || '')); else L.innerHTML = (r.docs.length ? r.docs.map((d) => `<div class="bs-item" data-doc="${esc(d.path)}">${icon('list')}<div class="b"><b class="mono">${esc(d.id)}</b><span class="prev">${esc(JSON.stringify(d.data).slice(0, 160))}</span></div><div class="acts"><button type="button" class="bs-btn" data-da="edit">Abrir</button><button type="button" class="bs-btn ic" data-da="del" aria-label="Borrar ${esc(d.id)}">${icon('trash-2')}</button></div></div>`).join('') : '<div class="bs-empty">Esta colección no tiene documentos.</div>') + (r.total > r.docs.length ? `<small class="muted">Se enseñan ${r.docs.length} de ${r.total}.</small>` : ''); }
  const editDoc = async (path, isNew) => { let data = {}; if (!isNew) { const r = await api('db-get', undefined, { path }); if (!r.ok || !r.doc) return fail(r.ok ? { error: 'Ese documento ya no existe.' } : r); data = r.doc.data; }
    const v = await ask({ title: isNew ? 'Nuevo documento' : path, sub: isNew ? 'En «' + S.col + '»' : '', fields: [...(isNew ? [{ k: 'id', label: 'Identificador (vacío = uno automático)', mono: true }] : []), { k: 'json', label: 'Contenido (JSON)', type: 'textarea', value: JSON.stringify(data, null, 2) }], ok: 'Guardar' }); if (!v) return;
    let obj; try { obj = JSON.parse(v.json || '{}'); } catch (e) { return toast('Ese JSON no es válido: ' + e.message, { kind: 'bad', ms: 7000 }); } if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return toast('El contenido tiene que ser un objeto { … }.', { kind: 'warn', ms: 6000 });
    const id = isNew ? (String(v.id || '').trim() || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)) : ''; const r = await api('db-set', { path: isNew ? S.col + '/' + id : path, data: obj, merge: false }); if (!r.ok) return fail(r, 'No se pudo guardar'); toast('Guardado.', { kind: 'ok', ms: 2000 }); secDatos(box); };
  box.onclick = async (e) => { const go = e.target.closest('[data-go]'); if (go) { S.col = go.dataset.go; return secDatos(box); }
    const b = e.target.closest('[data-da]'); const row = e.target.closest('[data-doc]'); if (!b || !row) return; const path = row.dataset.doc;
    if (b.dataset.da === 'edit') return editDoc(path, false);
    if (await confirm({ title: '¿Borrar el documento ' + path.split('/').pop() + '?', text: 'Se borra de «' + S.col + '». No se puede deshacer.', ok: 'Borrar', cancel: 'Cancelar', danger: true })) { const r = await api('db-delete', { path }); if (!r.ok) return fail(r); toast('Borrado.', { kind: 'ok', ms: 2000 }); secDatos(box); } };
  $('#dbNew').onclick = async () => { if (S.col) return editDoc('', true); const v = await ask({ title: 'Nueva colección', sub: 'Una colección existe cuando tiene al menos un documento: se crea con el primero.', fields: [{ k: 'col', label: 'Nombre de la colección', mono: true, ph: 'productos' }], ok: 'Seguir' }); if (!v) return; const c = String(v.col || '').trim(); if (!/^[A-Za-z0-9_-]{1,60}$/.test(c)) return toast('El nombre: letras, cifras, guion y guion bajo.', { kind: 'warn', ms: 6000 }); S.col = c; await secDatos(box); editDoc('', true); };
}
async function secArchivos(box) {
  box.innerHTML = `<div class="bs-head"><h2>${icon('folder')} Archivos</h2></div><div class="bs-grid2"><label class="bs-f"><span>Subir a la carpeta (opcional)</span><input class="bs-in mono" id="stPrefix" placeholder="publico/" autocapitalize="none" spellcheck="false"></label><label class="bs-f"><span>Archivo (hasta 25 MB)</span><input class="bs-in" id="stFile" type="file"></label></div>
    <div class="bs-row"><button type="button" class="bs-btn pri" id="stUp">${icon('upload')} Subir</button></div><div class="bs-list" id="stList" style="margin-top:12px"><div class="bs-load"><span class="sk-spin"></span></div></div>`;
  const load = async () => { const r = await api('st-list'); const L = $('#stList'); if (!L) return; if (!r.ok) { L.innerHTML = note('bad', 'triangle-alert', esc(r.error || '')); return; }
    L.innerHTML = r.files.length ? r.files.map((f) => `<div class="bs-item" data-f="${esc(f.path)}">${icon('folder')}<div class="b"><b class="mono">${esc(f.path)}</b><small>${fmtMB(f.size)} · ${esc(f.contentType || '')} · ${esc(fmtDate(f.at))}</small></div><div class="acts"><button type="button" class="bs-btn" data-fa="dl">Descargar</button><button type="button" class="bs-btn ic" data-fa="del" aria-label="Borrar ${esc(f.path)}">${icon('trash-2')}</button></div></div>`).join('') : '<div class="bs-empty">No hay archivos. Los suben los usuarios de tu web (según las Reglas) o tú desde aquí.</div>'; };
  $('#stUp').onclick = async () => { const f = $('#stFile').files[0]; if (!f) return toast('Elige un archivo.', { kind: 'warn' }); if (f.size > 25 * 1048576) return toast('Pasa de 25 MB.', { kind: 'warn' });
    const b64 = await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = () => res(null); fr.readAsDataURL(f); }); if (b64 == null) return toast('No se pudo leer el archivo.', { kind: 'bad' });
    const prefix = $('#stPrefix').value.trim().replace(/^\/+/, '').replace(/\/*$/, (m) => (m ? '/' : '')); const r = await api('st-put', { path: (prefix && !prefix.endsWith('/') ? prefix + '/' : prefix) + f.name, base64: b64, contentType: f.type || 'application/octet-stream' }); if (!r.ok) return fail(r, 'No se pudo subir'); toast('Subido.', { kind: 'ok', ms: 2000 }); $('#stFile').value = ''; load(); };
  $('#stList').addEventListener('click', async (e) => { const b = e.target.closest('[data-fa]'); const row = e.target.closest('[data-f]'); if (!b || !row) return; const p = row.dataset.f;
    if (b.dataset.fa === 'dl') { const r = await call('/api/base-admin?' + new URLSearchParams({ action: 'st-get', project: S.open, path: p }), { raw: true }); if (!r || !r.ok) return toast('No se pudo descargar.', { kind: 'bad' }); download(await r.blob(), p.split('/').pop()); return; }
    if (await confirm({ title: '¿Borrar ' + p + '?', text: 'Dejará de estar disponible para tu web. No se puede deshacer.', ok: 'Borrar', cancel: 'Cancelar', danger: true })) { const r = await api('st-delete', { path: p }); if (!r.ok) return fail(r); toast('Borrado.', { kind: 'ok', ms: 2000 }); load(); } });
  load();
}
async function secReglas(box) {
  const r = await api('rules-get'); if (!r.ok) { box.innerHTML = note('bad', 'triangle-alert', esc(r.error || '')); return; } S.rules = r.rules; const R = S.rules;
  const row = (name, c, fixed) => `<div class="n">${fixed ? `<b>${esc(name)}</b>` : `<input class="bs-in mono" data-rn value="${esc(name)}" placeholder="coleccion" aria-label="Colección" autocapitalize="none" spellcheck="false">`}</div>${['read', 'create', 'update', 'delete'].map((k) => `<select class="bs-in" data-rk="${k}" aria-label="${k}">${opts(LEVELS, c[k] || 'auth')}</select>`).join('')}${fixed ? '<span></span>' : `<button type="button" class="bs-btn ic" data-rdel aria-label="Quitar esta regla">${icon('trash-2')}</button>`}`;
  box.innerHTML = `<h2>${icon('lock')} Reglas</h2><p class="muted">Quién puede leer, crear, cambiar y borrar. <b>cualquiera</b> = sin entrar · <b>con sesión</b> = cualquier usuario del proyecto · <b>su dueño</b> = quien creó el documento · <b>uno mismo</b> = el documento que se llama como su usuario · <b>administradores</b> = los de Ajustes.</p>
    <div class="bs-rules" id="rlGrid"><b class="h">Colección</b><small class="h">Leer</small><small class="h">Crear</small><small class="h">Cambiar</small><small class="h">Borrar</small><span class="h"></span>
      <div class="bs-rrow" data-def style="display:contents">${row('Todas las demás', R.defaults || {}, true)}</div>
      ${Object.entries(R.collections || {}).map(([n, c]) => `<div class="bs-rrow" data-col style="display:contents">${row(n, c, false)}</div>`).join('')}</div>
    <div class="bs-row"><button type="button" class="bs-btn" id="rlAdd">${icon('plus')} Regla para una colección</button></div>
    <h2 style="margin-top:18px">${icon('folder')} Archivos</h2><div class="bs-grid2"><label class="bs-f"><span>Quién puede ver</span><select class="bs-in" id="rlSr">${opts(ST_LEVELS, (R.storage || {}).read || 'public')}</select></label><label class="bs-f"><span>Quién puede subir</span><select class="bs-in" id="rlSw">${opts(ST_LEVELS, (R.storage || {}).write || 'userFolder')}</select></label>
      <label class="bs-f"><span>Tamaño máximo por archivo (MB)</span><input class="bs-in" id="rlSm" type="number" min="1" max="500" value="${Math.max(1, Math.round(((R.storage || {}).maxBytes || 5242880) / 1048576))}"></label><label class="bs-f"><span>Tipos admitidos (separados por comas)</span><input class="bs-in mono" id="rlSt" value="${esc(((R.storage || {}).contentTypes || []).join(', '))}" placeholder="image/, application/pdf" autocapitalize="none" spellcheck="false"></label></div>
    <div class="bs-row"><button type="button" class="bs-btn pri" id="rlSave">Guardar reglas</button></div>`;
  $('#rlAdd').onclick = () => { $('#rlGrid').insertAdjacentHTML('beforeend', `<div class="bs-rrow" data-col style="display:contents">${row('', { read: 'auth', create: 'auth', update: 'owner', delete: 'owner' }, false)}</div>`); const ins = $$('#rlGrid [data-rn]'); ins[ins.length - 1].focus(); };
  $('#rlGrid').addEventListener('click', (e) => { const d = e.target.closest('[data-rdel]'); if (d) d.closest('.bs-rrow').remove(); });
  $('#rlSave').onclick = async () => { const read = (rowEl) => Object.fromEntries($$('[data-rk]', rowEl).map((x) => [x.dataset.rk, x.value])); const cols = {}; let bad = '';
    for (const rowEl of $$('#rlGrid [data-col]')) { const n = $('[data-rn]', rowEl).value.trim(); if (!n) continue; if (!/^[A-Za-z0-9_\-/*]{1,120}$/.test(n)) { bad = n; break; } cols[n] = read(rowEl); }
    if (bad) return toast('«' + bad + '» no vale como nombre de colección.', { kind: 'warn', ms: 6000 });
    const rules = { v: 1, defaults: { ...read($('#rlGrid [data-def]')), ownerField: (R.defaults || {}).ownerField || 'uid' }, collections: cols, storage: { read: $('#rlSr').value, write: $('#rlSw').value, maxBytes: Math.max(1, Number($('#rlSm').value) || 5) * 1048576, contentTypes: $('#rlSt').value.split(',').map((x) => x.trim()).filter(Boolean) } };
    const s = await api('rules-set', { rules }); if (!s.ok) return fail(s, 'No se pudieron guardar'); S.rules = s.rules; toast('Reglas guardadas. Valen desde ya.', { kind: 'ok', ms: 3000 }); };
}
async function secActividad(box) {
  const r = await api('journal', undefined, { n: '100' }); const T = { set: 'guardado', create: 'creado', update: 'cambiado', delete: 'borrado' };
  box.innerHTML = `<div class="bs-head"><h2>${icon('clock')} Actividad</h2><span class="sp"></span><button type="button" class="bs-btn" id="acRe">${icon('refresh-cw')} Actualizar</button></div>` + (!r.ok ? note('bad', 'triangle-alert', esc(r.error || '')) : r.entries.length ? `<div class="bs-list">${r.entries.slice().reverse().map((e) => `<div class="bs-item">${icon(e.type === 'delete' ? 'trash-2' : 'pencil')}<div class="b"><b class="mono">${esc(e.col || '')}/${esc(e.id || '')}</b><small>${esc(T[e.type] || e.type || '')} · ${esc(fmtDate(e.ts))}</small></div></div>`).join('')}</div>` : '<div class="bs-empty">Todavía no ha cambiado nada en la base de datos.</div>');
  $('#acRe').onclick = () => secActividad(box);
}
async function secAjustes(box, p) {
  box.innerHTML = `<h2>${icon('settings')} Ajustes</h2><label class="bs-f"><span>Nombre</span><input class="bs-in" id="ajName" value="${esc(p.name)}" maxlength="80"></label>
    <div id="ajSw">${sw('data-s="signup"', 'Registro abierto', 'Cualquiera puede crearse una cuenta en tu web.', !!(p.auth && p.auth.allowSignup))}${sw('data-s="code"', 'Entrar con un código', 'Además de con contraseña, con un código de seis cifras.', !!(p.auth && p.auth.codeLogin))}</div>
    <label class="bs-f"><span>Administradores (identificadores de usuario, separados por comas)</span><input class="bs-in mono" id="ajAdmins" value="${esc(((p.auth && p.auth.adminUids) || []).join(', '))}" autocapitalize="none" spellcheck="false"></label>
    <div class="bs-row"><button type="button" class="bs-btn pri" id="ajSave">Guardar ajustes</button></div>
    <h2 style="margin-top:18px">${icon('house:key')} Clave del proyecto</h2><p class="muted">Si la cambias, las webs que usen la anterior dejan de conectar hasta que pongas la nueva.</p><div class="bs-row"><button type="button" class="bs-btn" id="ajRotate">${icon('refresh-cw')} Cambiar la clave…</button><button type="button" class="bs-btn" id="ajExport">${icon('upload')} Exportar todo (JSON)</button><span class="sp"></span><button type="button" class="bs-btn danger" id="ajDelete">${icon('trash-2')} Borrar el proyecto…</button></div>`;
  $('#ajSw').addEventListener('click', (e) => { const b = e.target.closest('.bs-sw'); if (b) b.setAttribute('aria-checked', b.getAttribute('aria-checked') === 'true' ? 'false' : 'true'); });
  const on = (k) => $(`#ajSw [data-s="${k}"]`).getAttribute('aria-checked') === 'true';
  $('#ajSave').onclick = async () => { const r = await api('project-update', { name: $('#ajName').value.trim(), auth: { allowSignup: on('signup'), codeLogin: on('code'), adminUids: $('#ajAdmins').value.split(',').map((x) => x.trim()).filter(Boolean) } }); if (!r.ok) return fail(r, 'No se pudo guardar'); S.p = r.project; toast('Ajustes guardados.', { kind: 'ok', ms: 2500 }); $('#pjSheet h1').textContent = r.project.name; loadProjects(); };
  $('#ajRotate').onclick = async () => { if (!(await confirm({ title: '¿Cambiar la clave de «' + p.name + '»?', text: 'Las webs que usen la clave de ahora dejarán de conectar hasta que les pongas la nueva.', ok: 'Cambiar la clave', cancel: 'Cancelar', danger: true }))) return; const r = await api('project-rotate-key', {}); if (!r.ok) return fail(r); S.p = r.project; toast('Clave cambiada. Cópiala en Resumen.', { kind: 'ok', ms: 4000 }); };
  $('#ajExport').onclick = async () => { const r = await api('export'); if (!r.ok) return fail(r, 'No se pudo exportar'); download(new Blob([JSON.stringify(r.dump, null, 2)], { type: 'application/json' }), 'bytgon-base-' + p.id + '.json'); };
  $('#ajDelete').onclick = async () => { const v = await ask({ title: '¿Borrar el proyecto «' + p.name + '»?', sub: 'Se borran sus usuarios, sus datos y sus archivos. No se puede deshacer. Para confirmar, escribe su identificador: ' + p.id, fields: [{ k: 'id', label: 'Identificador', mono: true }], ok: 'Borrar el proyecto', danger: true }); if (!v) return; if (v.id.trim() !== p.id) return toast('El identificador no coincide: no se ha borrado nada.', { kind: 'warn', ms: 5000 }); const r = await api('project-delete', {}); if (!r.ok) return fail(r, 'No se pudo borrar'); toast('Proyecto borrado.', { kind: 'ok' }); S.p = null; location.hash = '#/proyectos'; loadProjects(); };
}

/* ───────────────────────────── vista: guía ───────────────────────────── */
const viewGuia = () => `<h1>Cómo funciona</h1><section class="bs-card bs-guide">
  <p><b>Qué es.</b> El backend de tus webs, en tu servidor: cuentas de usuario (con contraseña o con un código de seis cifras), una base de datos de documentos organizada en colecciones, y archivos. Cada web tiene su <b>proyecto</b>, con sus datos aparte.</p>
  <p><b>Conectar una web.</b> En el proyecto → Resumen tienes el fragmento para pegar: carga <span class="mono">/assets/bytgon-base.js</span> y llama a <span class="mono">BytgonBase.init</span> con el identificador y la clave del proyecto. La clave es pública: identifica el proyecto, no da permisos.</p>
  <p><b>Quién puede qué.</b> Lo deciden las <b>Reglas</b> de cada proyecto, colección a colección. De fábrica: hay que tener sesión para leer y crear, y solo el dueño de un documento lo cambia o lo borra.</p>
  <p><b>Tú lo ves todo.</b> Desde aquí puedes crear, cambiar y borrar usuarios, documentos y archivos sin pasar por las reglas, y exportar el proyecto entero.</p>
  <p><b>Dónde está.</b> En <span class="mono">data/base/</span> de tu Bytgon: no sale de tu servidor y no viaja en semillas ni en actualizaciones.</p>
  <p><a href="/deploy-lab.html">Desplegar una web (Launch Lab)</a> · <a href="/base-lab-classic.html">Versión clásica del Base Lab</a></p></section>`;

/* ═════════════════════════════ arranque ═════════════════════════════ */
const VIEWS = { proyectos: [viewProyectos, bindProyectos], guia: [viewGuia, null] };
function route() {
  const m = location.hash.match(/^#\/p\/([a-z0-9-]+)/); let t = m ? 'proyectos' : (location.hash.match(/^#\/([a-z]+)/) || [])[1]; if (!VIEWS[t]) t = 'proyectos'; S.tab = t;
  const was = S.open; S.open = m ? m[1] : ''; if (S.open !== was) { S.sec = 'resumen'; if (!S.open) S.p = null; }
  for (const [id] of TABS) { const sec = $('#v-' + id); if (sec) sec.hidden = id !== t; }
  $$('#bsNav a, #bsTabs a').forEach((a) => { if (a.dataset.tab === t) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.title = (S.open ? S.open + ' · ' : (TABS.find((x) => x[0] === t) || [])[1] + ' · ') + 'Base Lab · Bytgon';
  if (t === 'proyectos') openProject();
  window.scrollTo(0, 0);
}
function toggleTheme() { theme.toggle(); $('#bsTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
function moreMenu(anchor) {
  menu([{ label: 'Recargar', icon: 'refresh-cw', run: () => { loadProjects(); if (S.open) { S.p = null; openProject(); } } }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme },
    { sep: true }, { label: 'Versión clásica del Base Lab', icon: 'history', run: () => { location.href = '/base-lab-classic.html'; } }, { label: 'Launch Lab', icon: 'rocket', run: () => { location.href = '/deploy-lab.html'; } }, { label: 'Ir al panel', icon: 'send', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor, align: 'end' });
}
window.BaseLabBoot = async function ({ token }) {
  S.token = token;
  $('#bsNav').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}">${icon(ic)} ${t}</a>`).join('');
  $('#bsTabs').innerHTML = TABS.map(([id, t, ic]) => `<a href="#/${id}" data-tab="${id}" aria-label="${t}">${icon(ic)}<span>${t}</span></a>`).join('');
  $('#bsTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#bsTheme').onclick = toggleTheme; $('#bsMore').innerHTML = icon('ellipsis-vertical'); $('#bsMore').onclick = (e) => moreMenu(e.currentTarget);
  $('#bsMain').innerHTML = TABS.map(([id]) => `<section class="bs-view" id="v-${id}" hidden>${VIEWS[id][0]()}</section>`).join('');
  for (const [id] of TABS) { const bind = VIEWS[id][1]; if (bind) bind(); }
  document.body.classList.add('ready');
  window.addEventListener('hashchange', route); route();
  await loadProjects();
};
