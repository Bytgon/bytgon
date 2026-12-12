// assets/files/app.js — v218 · FILES LAB 2: arranque, cáscara (barra, lateral, pestañas del teléfono) y rutas
// =====================================================================================================================
// La página pide UNA vez `boot` (ubicaciones, tu escritorio, recientes, más usadas, disco y el pase de lectura) y después pinta
// la vista que diga la dirección (ver core.js). Todo lo que cambia archivos avisa por el bus (`reload`, `boot`, `trash`…).
// =====================================================================================================================
import { icon, esc, toast, menu, theme } from '/assets/studio-kit/kit.js?v=2550';
import { S, V, get, bus, emit, parseHash, hrefDir, hrefSearch, join, parent, base, rootName, rootIcon, setPrefs, pinsShown, go, fmtSize } from './core.js?v=255';
import * as views from './views.js?v=255';
import * as viewer from './viewer.js?v=255';
import * as ops from './ops.js?v=255';

const $ = (s, r = document) => r.querySelector(s);
const main = () => $('#flMain');

/* ── cáscara ── */
function paintSide() {
  const side = $('#flSide'); if (!side) return; const r = S.route; const at = (name, root) => r.name === name && (root === undefined || r.root === root) ? ' on' : '';
  const pins = []; const walk = (l) => l.forEach((x) => { if (x.items) walk(x.items); else if (x.root && x.k !== 'f') pins.push(x); }); walk(pinsShown());
  side.innerHTML = `<a class="fl-nav${at('desk')}" href="#/">${icon('layout-grid')}<span>Escritorio</span></a>` +
    S.roots.map((x) => `<a class="fl-nav${(r.name === 'dir' || r.name === 'file') && r.root === x.id ? ' on' : ''}" href="${hrefDir(x.id)}" data-drop-root="${esc(x.id)}" data-drop-path="" title="${esc(x.hint)}">${icon(x.icon)}<span>${esc(x.name)}</span></a>`).join('') +
    `<a class="fl-nav${at('trash')}" href="#/papelera">${icon('trash-2')}<span>Papelera</span>${S.trashN ? `<span class="n">${S.trashN}</span>` : ''}</a>` +
    (pins.length ? `<h2>En tu escritorio</h2>` + pins.slice(0, 10).map((x) => `<a class="fl-nav" href="${hrefDir(x.root, x.path)}" data-drop-root="${esc(x.root)}" data-drop-path="${esc(x.path)}" title="${esc(ops.where(x.root, x.path))}">${icon(x.path ? 'folder' : rootIcon(x.root))}<span>${esc(x.t || base(x.path) || rootName(x.root))}</span></a>`).join('') : '') +
    views.diskHtml();
}
function paintCrumbs() {
  const c = $('#flCrumbs'); if (!c) return; const r = S.route; let html = '';
  if (r.name === 'dir' || r.name === 'file') { const path = r.name === 'file' ? parent(r.path) : r.path; const segs = path ? path.split('/') : []; let acc = '';
    html = `<a href="${hrefDir(r.root)}" data-drop-root="${esc(r.root)}" data-drop-path="">${icon(rootIcon(r.root))}<span>${esc(rootName(r.root))}</span></a>` + segs.map((s, i) => { acc = join(acc, s); const last = i === segs.length - 1; return `<span class="sep">${icon('chevron-right')}</span>` + (last ? `<span class="cur"><span>${esc(s)}</span></span>` : `<a href="${hrefDir(r.root, acc)}" data-drop-root="${esc(r.root)}" data-drop-path="${esc(acc)}"><span>${esc(s)}</span></a>`); }).join(''); }
  else if (r.name === 'trash') html = `<span class="cur">${icon('trash-2')}<span>Papelera</span></span>`;
  else if (r.name === 'search') html = `<span class="cur">${icon('search')}<span>Buscar en ${esc(rootName(r.root))}</span></span>`;
  else html = `<span class="cur">${icon('layout-grid')}<span>Escritorio</span></span>`;
  c.innerHTML = html; c.scrollLeft = c.scrollWidth;
}
function paintTabs() {
  const t = $('#flTabs'); if (!t) return; const r = S.route; const last = S.desk.prefs && S.desk.prefs.last; const files = S.cur ? hrefDir(S.cur.root, S.cur.path) : last ? hrefDir(last.root, last.path) : hrefDir('home');
  t.innerHTML = `<a href="#/" class="${r.name === 'desk' ? 'on' : ''}">${icon('layout-grid')}<span>Escritorio</span></a><a href="${esc(files)}" class="${r.name === 'dir' || r.name === 'file' ? 'on' : ''}">${icon('folder')}<span>Archivos</span></a><button type="button" class="up" data-a="up" aria-label="Subir archivos">${icon('plus')}<span>Subir</span></button><a href="#/papelera" class="${r.name === 'trash' ? 'on' : ''}">${icon('trash-2')}<span>Papelera</span></a>`;
}
function paintShell() { paintSide(); paintCrumbs(); paintTabs(); const q = $('#flQ'); if (q && S.route.name === 'search' && document.activeElement !== q) q.value = S.route.q; if (q && S.route.name !== 'search' && document.activeElement !== q) q.value = ''; document.title = (S.route.name === 'dir' ? (base(S.route.path) || rootName(S.route.root)) + ' · ' : S.route.name === 'file' ? base(S.route.path) + ' · ' : S.route.name === 'trash' ? 'Papelera · ' : '') + 'Files Lab · Bytgon'; }

/* ── rutas ── */
let seq = 0;
async function route() {
  const r = parseHash(); const my = ++seq; S.route = r;
  if (r.name !== 'file' && viewer.isOpen()) viewer.close({ silent: true });
  paintShell();
  if (r.name === 'desk') { views.renderDesk(); views.clearSel(); return; }
  if (r.name === 'trash') return views.renderTrash();
  if (r.name === 'search') return views.renderSearch(r.root, r.q);
  if (r.name === 'dir') { await views.renderDir(r.root, r.path); if (my === seq) { paintTabs(); } return; }
  if (r.name === 'file') { const dir = parent(r.path);
    if (!S.cur || S.cur.root !== r.root || S.cur.path !== dir) { const ok = await views.renderDir(r.root, dir, { keep: false }); if (my !== seq) return; if (!ok) return; }
    const e = S.cur ? S.cur.entries.find((x) => x.n === base(r.path)) : null; S.focus = base(r.path);
    return viewer.open(r.root, r.path, e); }
}
async function loadBoot({ quiet = false } = {}) {
  const j = await get('boot'); S.roots = j.roots; S.desk = j.desk || { pins: null, prefs: {} }; S.recents = j.recents || []; S.used = j.used || []; S.disk = j.disk || {}; S.tk = j.tk; S.caps = j.caps || {}; S.trashN = (j.trash && j.trash.n) || 0; S.factory = j.factory || [];
  if (!quiet) S.hidden = !!(S.desk.prefs && S.desk.prefs.hidden);
  return j;
}
let bootTimer = null;
function refreshBoot() { clearTimeout(bootTimer); bootTimer = setTimeout(async () => { try { await loadBoot({ quiet: true }); paintShell(); if (S.route.name === 'desk' && !document.querySelector('.sk-dim') && !document.querySelector('.hm-desk.editing')) views.renderDesk(); } catch { /* se reintenta en el siguiente cambio */ } }, 500); }

/* ── subidas en curso ── */
function paintUploads(snap) {
  let box = $('#flXfer'); const items = (snap && snap.items) || [];
  if (!items.length) { if (box) box.remove(); return; }
  if (!box) { box = document.createElement('div'); box.id = 'flXfer'; box.className = 'fl-xfer'; box.setAttribute('role', 'status'); box.setAttribute('aria-label', 'Subidas'); document.body.appendChild(box);
    box.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (!b) return; if (b.dataset.a === 'x') { ops.uploadsClear(); if (ops.uploads().totals.idle) { box.remove(); } } else if (b.dataset.a === 'cancel') ops.uploadCancel(b.dataset.k); }); }
  const t = snap.totals; const active = items.filter((i) => i.state === 'uploading' || i.state === 'queued').length;
  const label = { queued: 'en cola', uploading: '', done: 'subido', error: 'falló', paused: 'en pausa', cancelled: 'cancelado' };
  box.innerHTML = `<header><span>${active ? 'Subiendo ' + active + (active === 1 ? ' archivo' : ' archivos') + ' · ' + (t.pct || 0) + ' %' : (t.failed ? t.failed + (t.failed === 1 ? ' subida falló' : ' subidas fallaron') : 'Subidas terminadas')}</span><span class="sp"></span>${active ? '' : `<button class="fl-ib" data-a="x" type="button" aria-label="Cerrar la lista de subidas">${icon('x')}</button>`}</header><div class="bar"><i style="width:${active ? (t.pct || 0) : 100}%"></i></div>
    <ul>${items.slice(-40).map((i) => `<li class="${i.state === 'done' ? 'ok' : i.state === 'error' ? 'err' : ''}" title="${esc(i.error || i.path || '')}"><span class="nm">${esc(i.name)}</span><span class="st">${esc(i.state === 'uploading' ? (i.pct || 0) + ' % de ' + fmtSize(i.size) : (label[i.state] || i.state) + (i.state === 'error' && i.error ? ': ' + String(i.error).slice(0, 60) : ''))}</span>${i.state === 'uploading' || i.state === 'queued' ? `<button class="fl-ib" data-a="cancel" data-k="${esc(i.key)}" type="button" aria-label="Cancelar la subida de ${esc(i.name)}">${icon('x')}</button>` : ''}</li>`).join('')}</ul>`;
}

/* ── barra de arriba ── */
function wireTop() {
  $('#flUp').innerHTML = icon('upload'); $('#flNew').innerHTML = icon('plus'); $('#flMore').innerHTML = icon('ellipsis');
  const th = $('#flTheme'); const paintTheme = () => { th.innerHTML = icon(document.documentElement.getAttribute('data-bytheme') === 'night' ? 'sun' : 'moon'); }; paintTheme();
  th.onclick = () => { window.byToggleTheme(); paintTheme(); };
  const dest = () => (S.cur ? { root: S.cur.root, path: S.cur.path } : { root: 'home', path: '' });
  $('#flUp').onclick = () => $('#flFile').click();
  $('#flFile').onchange = (e) => { const f = Array.from(e.target.files || []); e.target.value = ''; const d = dest(); ops.upload(f, d.root, d.path); };
  $('#flDir').onchange = (e) => { const f = Array.from(e.target.files || []); e.target.value = ''; const d = dest(); ops.upload(f, d.root, d.path); };
  $('#flNew').onclick = (e) => { const d = dest(); menu([{ title: true, label: 'En ' + ops.where(d.root, d.path) }, { label: 'Nueva carpeta', icon: 'folder-plus', run: () => ops.newFolder(d.root, d.path) }, { label: 'Nuevo archivo de texto', icon: 'file-plus', run: () => ops.newText(d.root, d.path) }, { sep: true }, { label: 'Subir archivos', icon: 'upload', run: () => $('#flFile').click() }, { label: 'Subir una carpeta entera', icon: 'folder-plus', run: () => $('#flDir').click() }], { anchor: e.currentTarget, align: 'end' }); };
  $('#flMore').onclick = (e) => { const p = S.desk.prefs || {}; menu([
    { label: 'Enseñar los ocultos', checked: S.hidden, run: () => { S.hidden = !S.hidden; setPrefs({ hidden: S.hidden }); emit('reload'); } },
    { label: 'Ver en lista', checked: p.view === 'list', run: () => { setPrefs({ view: p.view === 'list' ? 'grid' : 'list' }); if (S.cur) views.paintDir(); } },
    { label: document.documentElement.getAttribute('data-bytheme') === 'night' ? 'Modo día' : 'Modo noche', icon: 'sun-moon', run: () => { window.byToggleTheme(); paintTheme(); } },
    { sep: true },
    { label: 'Inicio de Bytgon', icon: 'home', run: () => { location.href = '/home.html'; } }, { label: 'Ir a mi chat', icon: 'house:bot', run: () => { location.href = '/admin.html?chat=1'; } },
    S.caps.classic ? { label: 'Versión clásica', icon: 'history', sub: 'subir y fusionar, árbol, terminal…', run: () => { location.href = '/files-lab-classic.html'; } } : null,
  ].filter(Boolean), { anchor: e.currentTarget, align: 'end' }); };
  $('#flSearch').onsubmit = (e) => { e.preventDefault(); const q = $('#flQ').value.trim(); if (q.length < 2) { toast('Escribe al menos dos letras.', { kind: 'info' }); return; } const root = S.cur ? S.cur.root : (S.route.root || 'home'); go(hrefSearch(root, q)); $('#flQ').blur(); };
  $('#flTabs').addEventListener('click', (e) => { if (e.target.closest('[data-a="up"]')) $('#flFile').click(); });
}

/* ── teclado ── */
function onKey(e) {
  if (viewer.isOpen() || document.querySelector('.sk-dim,.sk-menu')) return;
  const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
  if (typing) { if (e.key === 'Escape' && t.id === 'flQ') { t.value = ''; t.blur(); } return; }
  if (e.key === '/' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f')) { e.preventDefault(); $('#flQ').focus(); return; }
  if (S.route.name === 'dir' && views.gridKey(e)) { e.preventDefault(); }
}

/** Arranque (lo llama la página cuando ya hay sesión). */
export async function boot(ctx) {
  S.token = ctx.token; theme && void theme;
  try { await loadBoot(); }
  catch (e) { main().innerHTML = `<div class="fl-empty">${icon('circle-alert')}<b>${esc(e.code === 'not_local' ? 'Files Lab necesita el disco de tu Bytgon' : e.status === 404 ? 'Falta una pieza del Files Lab nuevo' : 'No se pudo abrir Files Lab')}</b><br>${esc(e.status === 404 ? 'El servidor no tiene todavía la API de archivos de esta versión.' : e.message)}<br><a class="fl-b" href="/files-lab-classic.html">Abrir la versión clásica</a> <a class="fl-b" href="/admin.html?chat=1">Ir al chat</a></div>`; document.body.classList.add('ready'); return; }
  wireTop(); views.wireMain(); views.wireDrops(main()); views.wireDrops($('#flSide')); views.wireDrops($('#flCrumbs'));
  bus.addEventListener('route', route); window.addEventListener('hashchange', route);
  bus.addEventListener('reload', async () => { if (S.route.name === 'dir' || S.route.name === 'file') { if (S.cur) await views.renderDir(S.cur.root, S.cur.path, { keep: true }); } else if (S.route.name === 'trash') views.renderTrash(); else if (S.route.name === 'search') views.renderSearch(S.route.root, S.route.q); refreshBoot(); });
  bus.addEventListener('boot', refreshBoot); bus.addEventListener('trash', refreshBoot); bus.addEventListener('uploaded', refreshBoot);
  bus.addEventListener('desk', () => { paintSide(); if (S.cur) views.paintDir(); });
  bus.addEventListener('clip', () => { if (S.cur) views.paintDir(); });
  bus.addEventListener('trash-count', paintSide);
  bus.addEventListener('uploads', (e) => paintUploads(e.detail));
  bus.addEventListener('viewer-closed', () => { /* la dirección ya vuelve a la carpeta */ });
  document.addEventListener('keydown', onKey);
  /* pegar una captura o archivos copiados = subirlos a la carpeta abierta */
  document.addEventListener('paste', (e) => { const t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return; const files = Array.from((e.clipboardData && e.clipboardData.files) || []); if (!files.length) return; e.preventDefault(); const d = S.cur ? S.cur : { root: 'home', path: '' }; const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-');
    ops.upload(files.map((f) => ({ file: f.name && f.name !== 'image.png' ? f : new File([f], 'captura-' + stamp + '.png', { type: f.type }), dir: '' })), d.root, d.path); });
  /* por dónde se entra: el escritorio, o la última carpeta si así lo prefieres */
  if (!location.hash || location.hash === '#' || location.hash === '#/') { const p = S.desk.prefs || {}; if (p.start === 'last' && p.last) history.replaceState(null, '', hrefDir(p.last.root, p.last.path)); }
  await route(); document.body.classList.add('ready');
}
window.FilesLabBoot = boot;
window.FilesLab = { state: S, version: V, go, reload: () => emit('reload') };
