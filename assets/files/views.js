// assets/files/views.js — v218 · FILES LAB 2: el ESCRITORIO, el EXPLORADOR, la PAPELERA y la BÚSQUEDA
// =====================================================================================================================
// Escritorio  = ubicaciones + lo que has fijado (se mueve y se agrupa, con el mismo motor que el Inicio) + recientes + más usadas.
// Explorador  = una carpeta en cuadrícula (con miniaturas) o en lista. Un clic abre; se selecciona con la casilla redonda, con
//               Ctrl/Mayús o manteniendo pulsado en el teléfono; con algo seleccionado, tocar otro lo añade o lo quita.
//               Menú con clic derecho, con «⋯» o desde la barra de selección. Arrastrar archivos desde el ordenador los sube;
//               arrastrar elementos sobre una carpeta (o sobre las migas y el lateral) los mueve (con Ctrl, los copia).
// =====================================================================================================================
import { icon, esc, toast, menu, confirm, dialog, form, el, isTouch } from '/assets/studio-kit/kit.js?v=2550';
import { createDesk } from '/assets/home/desk.js?v=216';
import { S, get, post, emit, join, parent, base, hrefDir, hrefFile, hrefSearch, rootName, rootIcon, typeIcon, typeOfName, hasThumb, thumbUrl, metaLine, fmtDate, fmtSize, visible, entry, selItems, setPrefs, savePins, pinsShown, isPinned, go } from './core.js?v=255';
import * as ops from './ops.js?v=255';

const main = () => document.getElementById('flMain');
const $ = (s, r = document) => r.querySelector(s);
const scrolls = new Map();   // carpeta → desplazamiento, para volver donde se estaba
let desk = null;
const rnd = () => Math.random().toString(36).slice(2, 9);

/* ═════════════════════════ escritorio ═════════════════════════ */
function pinMeta(it) {
  if (it.items) return { label: it.t || 'Grupo', group: true };
  if (it.href) return { label: it.t || it.href, href: it.href, ext: /^https?:/i.test(it.href), ic: 'link' };
  const name = it.t || base(it.path) || rootName(it.root);
  if (it.k === 'f') { const t = typeOfName(base(it.path)); return { label: name, href: hrefFile(it.root, it.path), ic: typeIcon({ k: 'f', t }), thumb: (t === 'image' || t === 'video') && S.caps.thumbs && !/\.(svg|ico|heic)$/i.test(it.path) ? thumbUrl(it.root, it.path, 160) : '' };  }
  return { label: name, href: hrefDir(it.root, it.path), ic: it.path ? 'folder' : rootIcon(it.root) };
}
function pinTile(it) {
  const m = pinMeta(it);
  if (m.group) { const minis = (it.items || []).slice(0, 4).map((x) => icon(pinMeta(x).ic || 'folder')).join(''); return { cls: 'folder', label: m.label, html: `<span class="ic">${minis}</span><span class="nm">${esc(m.label)}</span>` }; }
  return { href: m.href, target: m.ext ? '_blank' : '', cls: m.ext ? 'ext' : '', label: m.label, html: `<span class="ic">${m.thumb ? `<img alt="" loading="lazy" decoding="async" src="${esc(m.thumb)}" onerror="this.replaceWith(Object.assign(document.createElement('span'),{innerHTML:this.dataset.fb}).firstChild)" data-fb='${icon(m.ic)}'>` : icon(m.ic)}</span><span class="nm">${esc(m.label)}</span>` };
}
function chip(r, sub) {
  const isDir = r.k === 'd'; const name = base(r.path) || rootName(r.root); const t = isDir ? '' : typeOfName(name);
  const th = !isDir && !r.x && (t === 'image' || t === 'video') && S.caps.thumbs && !/\.(svg|ico|heic)$/i.test(name) ? `<img alt="" loading="lazy" decoding="async" src="${esc(thumbUrl(r.root, r.path, 320))}" onerror="this.remove()">` : '';
  return `<a class="fl-chip" href="${esc(isDir ? hrefDir(r.root, r.path) : hrefFile(r.root, r.path))}" title="${esc(ops.where(r.root, r.path))}"><span class="th">${th || icon(isDir ? 'folder' : typeIcon({ k: 'f', t }))}</span><b>${esc(name)}</b><small>${esc(sub)}</small></a>`;
}
export function diskHtml() {
  const d = S.disk || {}; if (!d.total) return ''; const used = d.total - d.free, pct = Math.round(used * 100 / d.total);
  return `<div class="fl-disk" title="Disco donde vive tu Bytgon"><b>${esc(fmtSize(d.free))}</b> libres de ${esc(fmtSize(d.total))}<div class="fl-meter"><i class="${pct > 92 ? 'bad' : pct > 80 ? 'warn' : ''}" style="width:${pct}%"></i></div>${pct > 92 ? 'Queda poco sitio: vacía la papelera o borra lo que no uses.' : pct + ' % ocupado'}</div>`;
}
export function renderDesk() {
  S.cur = null; S.sel.clear(); const m = main(); const p = S.desk.prefs || {};
  const locs = S.roots.map((r) => `<a class="fl-loc" href="${hrefDir(r.id)}" data-drop-root="${esc(r.id)}" data-drop-path="" title="${esc(r.hint)}"><span class="ic">${icon(r.icon)}</span><span><b>${esc(r.name)}</b><small>${esc(r.sub || '')}</small></span></a>`).join('') +
    `<a class="fl-loc" href="#/papelera"><span class="ic">${icon('trash-2')}</span><span><b>Papelera</b><small>${S.trashN ? esc(S.trashN + (S.trashN === 1 ? ' elemento' : ' elementos')) : 'Vacía'}</small></span></a>`;
  m.innerHTML = `
    <div class="fl-hello"><div><h1>Tu escritorio</h1><p class="only-wide">Tus carpetas a mano, lo último que has abierto y todo lo que hay en tu Bytgon.</p></div></div>
    ${p.intro ? '' : `<div class="fl-intro" id="flIntro">${icon('sparkles')}<div>Este es el <b>Files Lab nuevo</b>. Fija aquí tus carpetas (menú «⋯» de cualquier carpeta), muévelas y agrúpalas. <b>Mis archivos</b> es tu espacio privado y <b>Proyecto</b>, la instalación de Bytgon. Lo que tires va a la papelera. La versión de antes sigue en «⋯» → «Versión clásica».<br><button type="button" id="flIntroOk">Entendido</button></div></div>`}
    <section class="fl-sec" aria-label="Ubicaciones"><div class="fl-locs">${locs}</div></section>
    <section class="fl-sec" aria-label="Fijados"><div class="fl-sec-h"><h2>Fijado en tu escritorio</h2><button class="fl-link" id="flDeskEdit" type="button">${icon('pencil')}<span>Editar</span></button></div>
      <div class="fl-editbar" id="flEditbar"><button class="fl-b" data-a="addDir" type="button">${icon('folder-plus')} Añadir una carpeta</button><button class="fl-b" data-a="addLink" type="button">${icon('link')} Añadir un enlace</button><button class="fl-b" data-a="reset" type="button">${icon('rotate-ccw')} Restablecer</button><span style="flex:1"></span><button class="fl-b primary" data-a="done" type="button">Listo</button></div>
      <div class="hm-desk" id="flDesk"></div></section>
    ${S.recents.length ? `<section class="fl-sec" aria-label="Recientes"><div class="fl-sec-h"><h2>Lo último que has abierto</h2></div><div class="fl-strip">${S.recents.map((r) => chip(r, fmtDate(r.at))).join('')}</div></section>` : ''}
    ${S.used.length ? `<section class="fl-sec" aria-label="Más usadas"><div class="fl-sec-h"><h2>Tus carpetas más usadas</h2></div><div class="fl-strip">${S.used.map((r) => chip({ ...r, k: 'd' }, r.n + ' veces')).join('')}</div></section>` : ''}
    <div class="only-narrow">${diskHtml()}</div>`;
  if (desk) { try { desk.destroy(); } catch { /* ya */ } }
  desk = createDesk($('#flDesk', m), { tile: pinTile, canNest: true,
    onChange: (items) => savePins(items),
    onOpen: (it, e) => { if (desk.editing) { e.preventDefault(); return; } if (it.items) { e.preventDefault(); openGroup(it); } },
    onRemove: (it) => { savePins(desk.items().filter((x) => x !== it)); desk.set(pinsShown()); },
    makeFolder: (a, b) => ({ id: 'f_' + rnd(), t: (window.BytgonI18n ? window.BytgonI18n.t('Grupo') : 'Grupo'), items: [b, a].filter((x) => !x.items).concat([b, a].filter((x) => x.items).flatMap((x) => x.items)) }),
    after: (root) => { if (!root.querySelector('.hm-tile[data-id]')) { const d = document.createElement('div'); d.className = 'hm-empty'; d.textContent = 'Aún no has fijado nada. En cualquier carpeta, abre su menú «⋯» y elige «Fijar en mi escritorio».'; root.appendChild(d); } } });
  desk.set(pinsShown());
  const edit = (on) => { desk.setEditing(on); $('#flEditbar', m).classList.toggle('on', on); $('#flDeskEdit', m).classList.toggle('on', on); };
  $('#flDeskEdit', m).onclick = () => edit(!desk.editing);
  $('#flEditbar', m).onclick = async (e) => { const b = e.target.closest('[data-a]'); if (!b) return; const a = b.dataset.a;
    if (a === 'done') return edit(false);
    if (a === 'addDir') { const to = await ops.pickFolder({ title: 'Fijar una carpeta en tu escritorio', ok: 'Fijar esta carpeta' }); if (to) { if (isPinned(to.root, to.path)) return toast('Ya está en tu escritorio.', { kind: 'info' }); await savePins([...pinsShown(), { root: to.root, path: to.path, k: 'd' }]); desk.set(pinsShown()); } return; }
    if (a === 'addLink') { const v = await form({ title: 'Añadir un enlace', fields: [{ key: 't', label: 'Nombre', type: 'text', value: '' }, { key: 'href', label: 'Dirección', type: 'text', value: 'https://', help: 'Una dirección web o una página de tu Bytgon (por ejemplo /video-studio.html).' }], ok: 'Añadir', validate: (x) => (/^https?:\/\/\S+$/i.test(x.href.trim()) || /^\/(?!\/)\S*$/.test(x.href.trim())) ? '' : 'Escribe una dirección que empiece por https:// o por /.' }); if (v) { await savePins([...pinsShown(), { href: v.href.trim(), t: v.t.trim() }]); desk.set(pinsShown()); } return; }
    if (a === 'reset') { if (await confirm({ title: 'Restablecer tu escritorio', text: 'Vuelven las carpetas de fábrica y se quitan tus fijados, grupos y enlaces (los archivos no se tocan).', ok: 'Restablecer', danger: true })) { await savePins(null); desk.set(pinsShown()); } } };
  const io = $('#flIntroOk', m); if (io) io.onclick = () => { setPrefs({ intro: true }); $('#flIntro', m).remove(); };
  m.scrollTop = scrolls.get('desk') || 0;
}
function openGroup(group) {
  const body = el(`<div><input class="sk-in" id="flGroupName" value="${esc(group.t || 'Grupo')}" maxlength="40" aria-label="Nombre del grupo" style="width:100%;height:44px;font-weight:700;margin-bottom:12px"><div class="hm-desk" id="flGroupGrid"></div></div>`);
  let inner = null, organizing = false; const sync = () => { savePins(desk.items()); desk.repaint && desk.repaint(); };
  dialog({ title: 'Grupo', body, width: 560, buttons: [
    { label: 'Deshacer el grupo', left: true, danger: true, onClick: () => { const items = desk.items(); const i = items.indexOf(group); if (i >= 0) items.splice(i, 1, ...group.items); desk.set(items); savePins(items); return true; } },
    { label: 'Organizar', onClick: (api) => { organizing = !organizing; inner.setEditing(organizing); const b = Array.from(api.ft.querySelectorAll('button')).find((x) => /Organizar|Hecho/.test(window.BytgonI18n ? window.BytgonI18n.orig(x) : x.textContent)); if (b) b.textContent = organizing ? 'Hecho' : 'Organizar'; return false; } },
    { label: 'Cerrar', value: null, primary: true } ],
    onOpen: (api) => {
      inner = createDesk($('#flGroupGrid', api.box), { tile: pinTile, canNest: false, onChange: (items) => { group.items = items; sync(); }, onOpen: (it, e) => { if (inner.editing) e.preventDefault(); else api.close && api.close(null); },
        onRemove: (it) => { group.items = group.items.filter((x) => x !== it); inner.set(group.items); const items = desk.items(); items.splice(items.indexOf(group) + 1, 0, it); desk.set(items); savePins(items); } });
      inner.set(group.items);
      const name = $('#flGroupName', api.box); name.addEventListener('input', () => { group.t = name.value.trim().slice(0, 40) || 'Grupo'; }); name.addEventListener('change', sync);
    } }).then(() => { if (inner) inner.destroy(); sync(); });
}

/* ═════════════════════════ explorador ═════════════════════════ */
function marks(e) { const a = []; if (e.x) a.push(`<i title="Lleva credenciales">${icon('lock')}</i>`); if (e.y) a.push(`<i title="Parte de Bytgon">${icon('shield')}</i>`); if (e.l) a.push(`<i title="Enlace a ${esc(e.l)}">${icon('link')}</i>`); return a.length ? `<span class="mk">${a.join('')}</span>` : ''; }
function tileHtml(e) {
  const p = join(S.cur.path, e.n); const href = e.k === 'd' ? hrefDir(S.cur.root, p) : hrefFile(S.cur.root, p);
  const th = hasThumb(e) && S.caps.thumbs ? `<img alt="" loading="lazy" decoding="async" src="${esc(thumbUrl(S.cur.root, p, 320, e.m))}">` : icon(typeIcon(e));
  const sel = S.sel.has(e.n);
  return `<div class="fl-it${sel ? ' sel' : ''}${S.clip && S.clip.kind === 'move' && S.clip.items.some((c) => c.root === S.cur.root && c.path === p) ? ' cut' : ''}" data-n="${esc(e.n)}" data-k="${e.k}" role="option" aria-selected="${sel}"${isTouch ? '' : ' draggable="true"'}>` +
    `<a class="go" href="${esc(href)}" title="${esc(e.n)}" draggable="false"><span class="th">${th}${e.t === 'video' ? `<span class="play">${icon('play')}</span>` : ''}${marks(e)}</span><span class="nm">${esc(e.n)}</span><span class="mt">${esc(metaLine(e))}</span></a>` +
    `<span class="ck" data-a="ck" role="checkbox" tabindex="-1" aria-checked="${sel}" aria-label="Seleccionar ${esc(e.n)}"></span>` +
    `<button class="mo" data-a="mo" type="button" tabindex="-1" aria-label="Acciones de ${esc(e.n)}" aria-haspopup="menu">${icon('ellipsis')}</button></div>`;
}
export async function renderDir(root, path, { keep = false } = {}) {
  const m = main(); const key = root + ':' + path; const same = S.cur && S.cur.root === root && S.cur.path === path;
  if (!same) { S.sel.clear(); S.focus = ''; if (!keep) m.innerHTML = `<div class="fl-load"><span class="sk-spin"></span> Abriendo…</div>`; }
  let j;
  try { j = await get('list', { root, path, hidden: S.hidden, see: !keep && !same }); }
  catch (e) { S.cur = null; m.innerHTML = `<div class="fl-empty">${icon('circle-alert')}<b>${esc(e.status === 404 ? 'Esa carpeta ya no existe' : 'No se puede abrir')}</b><br>${esc(e.message)}<br><a class="fl-b" href="#/">Ir al escritorio</a> ${path ? `<a class="fl-b" href="${hrefDir(root, parent(path))}">Subir un nivel</a>` : ''}</div>`; emit('painted'); return false; }
  S.cur = { root: j.root, path: j.path, entries: j.entries, more: j.more, hiddenN: j.hidden };
  for (const n of [...S.sel]) if (!entry(n)) S.sel.delete(n);
  paintDir(); if (!keep) m.scrollTop = scrolls.get(key) || 0; emit('painted'); return true;
}
export function paintDir() {
  if (!S.cur) return; const m = main(); const p = S.desk.prefs || {}; const list = visible(); const c = S.cur; const top = m.scrollTop;
  const nd = list.filter((e) => e.k === 'd').length, nf = list.length - nd; const pinned = isPinned(c.root, c.path);
  const segs = c.path ? c.path.split('/') : []; let acc = '';
  const mcrumbs = `<nav class="fl-crumbs fl-mcrumbs" aria-label="Dónde estás"><a href="${hrefDir(c.root)}" data-drop-root="${esc(c.root)}" data-drop-path="">${icon(rootIcon(c.root))}<span>${esc(rootName(c.root))}</span></a>${segs.slice(0, -1).map((s) => { acc = join(acc, s); return `<span class="sep">${icon('chevron-right')}</span><a href="${hrefDir(c.root, acc)}" data-drop-root="${esc(c.root)}" data-drop-path="${esc(acc)}"><span>${esc(s)}</span></a>`; }).join('')}</nav>`;
  m.innerHTML = `${segs.length ? mcrumbs : ''}
    <div class="fl-bar"><h1 class="ti">${esc(base(c.path) || rootName(c.root))}</h1><span class="cnt">${esc([nd ? nd + (nd === 1 ? ' carpeta' : ' carpetas') : '', nf ? nf + (nf === 1 ? ' archivo' : ' archivos') : ''].filter(Boolean).join(' · ') || 'vacía')}</span><span class="sp"></span>
      ${S.clip ? `<button class="fl-b primary" data-a="paste" type="button">${icon('clipboard-paste')} Pegar ${S.clip.items.length}</button>` : ''}
      <button class="fl-ib" data-a="pin" type="button" title="${pinned ? 'Quitar de mi escritorio' : 'Fijar en mi escritorio'}" aria-label="${pinned ? 'Quitar esta carpeta de mi escritorio' : 'Fijar esta carpeta en mi escritorio'}" aria-pressed="${pinned}">${icon(pinned ? 'pin-off' : 'pin')}</button>
      <button class="fl-ib" data-a="sort" type="button" title="Ordenar" aria-label="Ordenar" aria-haspopup="menu">${icon('arrow-up-down')}</button>
      <button class="fl-ib" data-a="view" type="button" title="${p.view === 'list' ? 'Ver en cuadrícula' : 'Ver en lista'}" aria-label="${p.view === 'list' ? 'Ver en cuadrícula' : 'Ver en lista'}">${icon(p.view === 'list' ? 'layout-grid' : 'list')}</button></div>
    ${c.more ? `<div class="fl-note warn">${icon('circle-alert')} Esta carpeta tiene más de ${(S.caps.listMax || 5000).toLocaleString('es')} elementos: se enseñan los primeros. Usa el buscador para encontrar el resto.</div>` : ''}
    ${c.hiddenN && !S.hidden ? `<div class="fl-note">${icon('eye-off')} ${c.hiddenN === 1 ? 'Hay 1 elemento oculto' : 'Hay ' + c.hiddenN + ' elementos ocultos'} (su nombre empieza por punto). <button class="fl-link" data-a="hidden" type="button">Enseñarlos</button></div>` : ''}
    ${list.length ? `<div class="fl-grid${S.sel.size ? ' selmode' : ''}" id="flGrid" data-view="${p.view === 'list' ? 'list' : 'grid'}" role="listbox" aria-multiselectable="true" aria-label="Contenido de ${esc(base(c.path) || rootName(c.root))}" tabindex="0">${list.map(tileHtml).join('')}</div>`
      : `<div class="fl-empty">${icon('folder-open')}<b>Esta carpeta está vacía</b><br>Arrastra archivos aquí, o<br><button class="fl-b primary" data-a="upload" type="button">${icon('upload')} Subir archivos</button><button class="fl-b" data-a="mkdir" type="button">${icon('folder-plus')} Nueva carpeta</button></div>`}`;
  m.scrollTop = top; markFocus(); selBar();
}
function markFocus() { const g = $('#flGrid'); if (!g) return; g.querySelectorAll('.fl-it.cur').forEach((x) => x.classList.remove('cur')); if (S.focus) { const it = itemEl(S.focus); if (it) it.classList.add('cur'); } }
const itemEl = (name) => { const g = $('#flGrid'); return g ? Array.from(g.children).find((x) => x.dataset.n === name) || null : null; };
function syncSel() { const g = $('#flGrid'); if (g) { g.classList.toggle('selmode', S.sel.size > 0); for (const it of g.children) { const on = S.sel.has(it.dataset.n); if (it.classList.contains('sel') !== on) { it.classList.toggle('sel', on); it.setAttribute('aria-selected', String(on)); const ck = it.querySelector('.ck'); if (ck) ck.setAttribute('aria-checked', String(on)); } } } selBar(); }
export function clearSel() { if (S.sel.size) { S.sel.clear(); syncSel(); } }
let anchor = '';
function toggleSel(name, range = false) {
  if (range && anchor && entry(anchor)) { const names = visible().map((e) => e.n); const a = names.indexOf(anchor), b = names.indexOf(name); if (a >= 0 && b >= 0) { for (const n of names.slice(Math.min(a, b), Math.max(a, b) + 1)) S.sel.add(n); syncSel(); return; } }
  if (S.sel.has(name)) S.sel.delete(name); else S.sel.add(name); anchor = name; S.focus = name; markFocus(); syncSel();
}
export function selectAll() { if (!S.cur) return; for (const e of S.cur.entries) S.sel.add(e.n); syncSel(); }

/* la barra de lo seleccionado */
function selBar() {
  let bar = $('#flSel'); const n = S.sel.size;
  if (!n || !S.cur) { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'flSel'; bar.className = 'fl-selbar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Acciones sobre lo seleccionado'); document.body.appendChild(bar);
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-a]'); if (!b) return; const items = selItems(); const a = b.dataset.a;
      if (a === 'x') return clearSel(); if (a === 'dl') return items.forEach((it) => ops.download(it.root, it.path));
      if (a === 'move') return ops.moveOrCopy('move', items); if (a === 'copy') return ops.moveOrCopy('copy', items); if (a === 'trash') return ops.trash(items);
      if (a === 'more') return menu(selMenu(), { anchor: b, align: 'end' }); }); }
  const one = n === 1 ? entry([...S.sel][0]) : null; const files = [...S.sel].map(entry).filter((e) => e && e.k === 'f' && !e.x);
  bar.innerHTML = `<b aria-label="${n} ${n === 1 ? 'seleccionado' : 'seleccionados'}"><span class="n">${n}</span><span class="w"> ${n === 1 ? 'seleccionado' : 'seleccionados'}</span></b>${files.length === n && n <= 8 ? `<button data-a="dl" type="button" title="Descargar" aria-label="Descargar">${icon('download')}<span>Descargar</span></button>` : ''}<button data-a="move" type="button" title="Mover a…" aria-label="Mover a otra carpeta">${icon('arrow-right')}<span>Mover</span></button><button data-a="copy" type="button" title="Copiar a…" aria-label="Copiar a otra carpeta">${icon('copy')}<span>Copiar</span></button><button data-a="trash" type="button" title="Tirar a la papelera" aria-label="Tirar a la papelera">${icon('trash-2')}<span>Tirar</span></button><button data-a="more" type="button" title="Más" aria-label="Más acciones" aria-haspopup="menu">${icon('ellipsis')}</button><button data-a="x" type="button" title="Quitar la selección (Esc)" aria-label="Quitar la selección">${icon('x')}</button>`;
  void one;
}
function selMenu() { const items = selItems(); const one = items.length === 1 ? entry([...S.sel][0]) : null; const c = S.cur;
  return [ one ? { label: 'Renombrar', icon: 'pencil', run: () => ops.rename(c.root, items[0].path) } : null,
    { label: 'Duplicar aquí', icon: 'copy-plus', run: () => ops.duplicate(items) },
    { label: 'Cortar', icon: 'scissors', sub: 'Ctrl+X', run: () => { ops.clip('move', items); clearSel(); paintDir(); } }, { label: 'Copiar', icon: 'clipboard-copy', sub: 'Ctrl+C', run: () => { ops.clip('copy', items); clearSel(); paintDir(); } },
    one ? { label: isPinned(c.root, items[0].path) ? 'Quitar de mi escritorio' : 'Fijar en mi escritorio', icon: 'pin', run: () => ops.togglePin(c.root, items[0].path, one.k) } : null,
    one ? { label: 'Información', icon: 'info', run: () => ops.showInfo(c.root, items[0].path) } : null,
    { sep: true }, { label: 'Seleccionar todo', icon: 'square-check', sub: 'Ctrl+A', run: selectAll } ].filter(Boolean); }
function itemMenu(name, where) {
  const e = entry(name); if (!e) return; const c = S.cur; const p = join(c.path, name); const it = [{ root: c.root, path: p }]; const pinned = isPinned(c.root, p);
  return menu([
    { label: e.k === 'd' ? 'Abrir' : 'Ver', icon: e.k === 'd' ? 'folder-open' : 'eye', run: () => go(e.k === 'd' ? hrefDir(c.root, p) : hrefFile(c.root, p)) },
    e.k === 'f' && !e.x ? { label: 'Descargar', icon: 'download', run: () => ops.download(c.root, p) } : null,
    { sep: true },
    { label: 'Renombrar', icon: 'pencil', sub: 'F2', run: () => ops.rename(c.root, p) },
    { label: 'Mover a…', icon: 'arrow-right', run: () => ops.moveOrCopy('move', it) },
    { label: 'Copiar a…', icon: 'copy', run: () => ops.moveOrCopy('copy', it) },
    { label: 'Duplicar aquí', icon: 'copy-plus', run: () => ops.duplicate(it) },
    { sep: true },
    { label: pinned ? 'Quitar de mi escritorio' : 'Fijar en mi escritorio', icon: pinned ? 'pin-off' : 'pin', run: async () => { await ops.togglePin(c.root, p, e.k); } },
    { label: 'Seleccionar', icon: 'square-check', run: () => toggleSel(name) },
    { label: 'Copiar la ruta', icon: 'link', run: () => ops.copyPath(c.root, p) },
    { label: 'Información', icon: 'info', run: () => ops.showInfo(c.root, p) },
    { sep: true },
    { label: 'Tirar a la papelera', icon: 'trash-2', danger: true, sub: 'Supr', run: () => ops.trash(it) },
  ].filter(Boolean), where);
}
export function sortMenu(anchorEl) { const p = S.desk.prefs || {}; const set = (x) => { setPrefs(x); paintDir(); };
  return menu([{ title: true, label: 'Ordenar por' }, ...[['name', 'Nombre'], ['date', 'Fecha'], ['size', 'Tamaño'], ['type', 'Tipo']].map(([k, l]) => ({ label: l, checked: (p.sort || 'name') === k, run: () => set({ sort: k }) })), { sep: true }, { label: 'De menor a mayor (A → Z)', checked: (p.dir || 1) === 1, run: () => set({ dir: 1 }) }, { label: 'De mayor a menor (Z → A)', checked: p.dir === -1, run: () => set({ dir: -1 }) }], anchorEl ? { anchor: anchorEl, align: 'end' } : {}); }
function bgMenu(x, y) { return menu([
  { label: 'Nueva carpeta', icon: 'folder-plus', run: () => ops.newFolder() }, { label: 'Nuevo archivo de texto', icon: 'file-plus', run: () => ops.newText() },
  { label: 'Subir archivos', icon: 'upload', run: () => $('#flFile').click() }, { label: 'Subir una carpeta', icon: 'folder-plus', run: () => $('#flDir').click() },
  S.clip ? { label: 'Pegar ' + S.clip.items.length + (S.clip.items.length === 1 ? ' elemento' : ' elementos'), icon: 'clipboard-paste', sub: 'Ctrl+V', run: () => ops.paste() } : null,
  { sep: true }, { label: 'Seleccionar todo', icon: 'square-check', sub: 'Ctrl+A', run: selectAll },
  { label: 'Enseñar los ocultos', checked: S.hidden, run: () => { S.hidden = !S.hidden; setPrefs({ hidden: S.hidden }); emit('reload'); } }, { label: 'Actualizar', icon: 'refresh-cw', run: () => emit('reload') } ].filter(Boolean), { x, y }); }

/* ── gestos y clics de la vista principal (una sola vez) ── */
let lastTouch = 0, pressTimer = null, pressed = '', lastLong = 0, swallowClick = false;
export function wireMain() {
  const m = main();
  m.addEventListener('scroll', () => { const k = S.route.name === 'desk' ? 'desk' : S.cur ? S.cur.root + ':' + S.cur.path : ''; if (k) scrolls.set(k, m.scrollTop); }, { passive: true });
  m.addEventListener('pointerdown', (e) => { swallowClick = false;   /* gesto nuevo: el clic del anterior ya no llegará */
    if (e.pointerType !== 'touch') return; lastTouch = Date.now(); const it = e.target.closest('.fl-it'); clearTimeout(pressTimer); if (!it || e.target.closest('[data-a]')) return; const sx = e.clientX, sy = e.clientY; pressed = it.dataset.n;
    const cancel = (ev) => { if (ev.type === 'pointermove' && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 12) return; clearTimeout(pressTimer); m.removeEventListener('pointermove', cancel); m.removeEventListener('pointerup', cancel); m.removeEventListener('pointercancel', cancel); };
    m.addEventListener('pointermove', cancel); m.addEventListener('pointerup', cancel); m.addEventListener('pointercancel', cancel);
    pressTimer = setTimeout(() => { cancel({ type: 'x' }); lastLong = Date.now(); swallowClick = true; try { navigator.vibrate && navigator.vibrate(12); } catch { /* sin vibración */ } toggleSel(pressed); }, 460); });
  m.addEventListener('click', (e) => {
    const act = e.target.closest('[data-a]'); const it = e.target.closest('.fl-it');
    if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); return; }   /* el clic con que termina una pulsación larga no abre nada (solo ese: el toque siguiente ya cuenta) */
    if (it && S.cur) { const name = it.dataset.n;
      if (act && act.dataset.a === 'ck') { e.preventDefault(); return toggleSel(name, e.shiftKey); }
      if (act && act.dataset.a === 'mo') { e.preventDefault(); S.focus = name; markFocus(); return itemMenu(name, { anchor: act, align: 'end' }); }
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); return toggleSel(name); }
      if (e.shiftKey) { e.preventDefault(); return toggleSel(name, true); }
      if (S.sel.size) { e.preventDefault(); return toggleSel(name); }
      S.focus = name; return; }   /* sin selección: el enlace abre la carpeta o el archivo */
    if (act) { const a = act.dataset.a;
      if (a === 'paste') return ops.paste(); if (a === 'sort') return sortMenu(act);
      if (a === 'view') { setPrefs({ view: (S.desk.prefs.view === 'list') ? 'grid' : 'list' }); return paintDir(); }
      if (a === 'pin' && S.cur) return ops.togglePin(S.cur.root, S.cur.path, 'd').then(paintDir);
      if (a === 'hidden') { S.hidden = true; setPrefs({ hidden: true }); return emit('reload'); }
      if (a === 'upload') return $('#flFile').click(); if (a === 'mkdir') return ops.newFolder();
      return; }
    if (S.cur && S.sel.size && (e.target === m || e.target.id === 'flGrid')) clearSel();
  });
  m.addEventListener('contextmenu', (e) => {
    if (e.target.closest('input,textarea,.sel-ok')) return; const it = e.target.closest('.fl-it'); if (!S.cur) return; e.preventDefault();
    if (Date.now() - lastTouch < 1500) { if (it && Date.now() - lastLong > 900) { clearTimeout(pressTimer); lastLong = Date.now(); swallowClick = true; toggleSel(it.dataset.n); } return; }   /* con el dedo, mantener pulsado = seleccionar (el navegador lo avisa como «menú contextual») */
    if (it) { const name = it.dataset.n; S.focus = name; markFocus(); if (S.sel.size > 1 && S.sel.has(name)) return menu(selMenu().concat([{ sep: true }, { label: 'Tirar a la papelera', icon: 'trash-2', danger: true, run: () => ops.trash(selItems()) }]), { x: e.clientX, y: e.clientY }); return itemMenu(name, { x: e.clientX, y: e.clientY }); }
    return bgMenu(e.clientX, e.clientY);
  });
  /* arrastrar elementos de la carpeta (solo con ratón) */
  m.addEventListener('dragstart', (e) => { const it = e.target.closest && e.target.closest('.fl-it'); if (!it || !S.cur) return; const name = it.dataset.n; const names = S.sel.has(name) ? [...S.sel] : [name];
    const items = names.map((n) => ({ root: S.cur.root, path: join(S.cur.path, n) })); e.dataTransfer.setData('application/x-bytgon-files', JSON.stringify(items)); e.dataTransfer.setData('text/plain', names.join('\n')); e.dataTransfer.effectAllowed = 'copyMove'; });
}
/** Destinos de soltar: carpetas de la lista, migas, lateral y tarjetas de ubicación (cualquier cosa con data-drop-root). */
export function wireDrops(rootEl) {
  let hot = null, depth = 0; const mark = (t) => { if (hot === t) return; if (hot) hot.classList.remove('drop-into'); hot = t; if (hot) hot.classList.add('drop-into'); };
  const target = (e) => { const it = e.target.closest && e.target.closest('.fl-it[data-k="d"]'); if (it && S.cur) return { el: it, root: S.cur.root, path: join(S.cur.path, it.dataset.n) }; const d = e.target.closest && e.target.closest('[data-drop-root]'); if (d) return { el: d, root: d.dataset.dropRoot, path: d.dataset.dropPath || '' }; return null; };
  const kinds = (e) => { const t = Array.from((e.dataTransfer && e.dataTransfer.types) || []); return { ours: t.includes('application/x-bytgon-files'), files: t.includes('Files') }; };
  rootEl.addEventListener('dragenter', (e) => { const k = kinds(e); if (!k.ours && !k.files) return; e.preventDefault(); depth++; if (k.files && rootEl.id === 'flMain') rootEl.classList.add('dropping'); });
  rootEl.addEventListener('dragover', (e) => { const k = kinds(e); if (!k.ours && !k.files) return; const t = target(e); if (k.ours && !t) { mark(null); return; } e.preventDefault(); e.dataTransfer.dropEffect = k.files ? 'copy' : (e.ctrlKey ? 'copy' : 'move'); mark(t ? t.el : null); });
  rootEl.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) { mark(null); rootEl.classList.remove('dropping'); } });
  rootEl.addEventListener('drop', async (e) => { const k = kinds(e); if (!k.ours && !k.files) return; e.preventDefault(); e.stopPropagation(); const t = target(e); depth = 0; mark(null); document.getElementById('flMain').classList.remove('dropping');
    if (k.ours) { if (!t) return; let items = []; try { items = JSON.parse(e.dataTransfer.getData('application/x-bytgon-files')); } catch { return; } items = items.filter((it) => !(it.root === t.root && (it.path === t.path || parent(it.path) === t.path))); if (!items.length) return; return ops.transfer(e.ctrlKey ? 'copy' : 'move', items, { root: t.root, path: t.path }); }
    const files = await ops.filesFromDrop(e.dataTransfer); if (!files.length) return;
    if (t) return ops.upload(files, t.root, t.path); if (S.cur) return ops.upload(files, S.cur.root, S.cur.path); return ops.upload(files, 'home', ''); });
}

/* ── teclado del explorador ── */
export function gridKey(e) {
  if (!S.cur) return false; const list = visible(); if (!list.length && !(e.ctrlKey || e.metaKey)) return false; const g = $('#flGrid'); const mod = e.ctrlKey || e.metaKey; const k = e.key;
  const names = list.map((x) => x.n); let i = names.indexOf(S.focus);
  const cols = (() => { if (!g || g.dataset.view === 'list' || g.children.length < 2) return 1; const y = g.children[0].offsetTop; let n = 0; for (const c of g.children) { if (c.offsetTop !== y) break; n++; } return Math.max(1, n); })();
  const move = (to) => { to = Math.max(0, Math.min(names.length - 1, to)); S.focus = names[to]; if (e.shiftKey) { if (!anchor) anchor = names[i < 0 ? to : i]; S.sel.clear(); const a = names.indexOf(anchor); for (const n of names.slice(Math.min(a, to), Math.max(a, to) + 1)) S.sel.add(n); syncSel(); } markFocus(); const it = itemEl(S.focus); if (it) it.scrollIntoView({ block: 'nearest' }); };
  if (k === 'ArrowRight') { move(i < 0 ? 0 : i + 1); return true; } if (k === 'ArrowLeft') { move(i < 0 ? 0 : i - 1); return true; }
  if (k === 'ArrowDown') { move(i < 0 ? 0 : i + cols); return true; } if (k === 'ArrowUp') { move(i < 0 ? 0 : i - cols); return true; }
  if (k === 'Home') { move(0); return true; } if (k === 'End') { move(names.length - 1); return true; }
  if (mod && k.toLowerCase() === 'a') { selectAll(); return true; }
  if (mod && k.toLowerCase() === 'v') { if (S.clip) { ops.paste(); return true; } return false; }
  const picked = S.sel.size ? selItems() : (S.focus && entry(S.focus) ? [{ root: S.cur.root, path: join(S.cur.path, S.focus) }] : []);
  if (mod && k.toLowerCase() === 'c') { if (picked.length && !String(getSelection()).length) { ops.clip('copy', picked); return true; } return false; }
  if (mod && k.toLowerCase() === 'x') { if (picked.length) { ops.clip('move', picked); paintDir(); return true; } return false; }
  if (k === 'Escape') { if (S.sel.size) { clearSel(); return true; } if (S.clip) { S.clip = null; paintDir(); return true; } return false; }
  if (k === 'Backspace') { if (S.cur.path) go(hrefDir(S.cur.root, parent(S.cur.path))); else go('#/'); return true; }
  if (!S.focus || i < 0) return false; const cur = entry(S.focus); const p = join(S.cur.path, S.focus);
  if (k === 'Enter') { go(cur.k === 'd' ? hrefDir(S.cur.root, p) : hrefFile(S.cur.root, p)); return true; }
  if (k === ' ') { toggleSel(S.focus); return true; }
  if (k === 'F2') { ops.rename(S.cur.root, p); return true; }
  if (k === 'Delete') { ops.trash(picked); return true; }
  return false;
}

/* ═════════════════════════ papelera ═════════════════════════ */
export async function renderTrash() {
  S.cur = null; S.sel.clear(); const m = main(); m.innerHTML = `<div class="fl-load"><span class="sk-spin"></span></div>`; let j;
  try { j = await get('trash'); } catch (e) { m.innerHTML = `<div class="fl-empty">${icon('circle-alert')}${esc(e.message)}</div>`; return; }
  S.trashN = j.items.length; emit('trash-count');
  m.innerHTML = `<div class="fl-bar"><h1 class="ti">Papelera</h1><span class="cnt">${j.items.length ? esc(j.items.length + (j.items.length === 1 ? ' elemento' : ' elementos') + ' · ' + fmtSize(j.total)) : 'vacía'}</span><span class="sp"></span>${j.items.length ? `<button class="fl-b danger" data-a="empty" type="button">${icon('trash-2')} Vaciar la papelera</button>` : ''}</div>
    ${j.items.length ? `<div class="fl-note">${icon('info')} Lo que hay aquí sigue ocupando sitio hasta que lo borres para siempre. Restaurar lo devuelve a su carpeta; si allí ya hay otra cosa con ese nombre, vuelve como «nombre (restaurado)».</div><div class="fl-rows" id="flTrash">${j.items.map((it) => `<div class="fl-row" data-id="${esc(it.id)}"><span class="ic">${icon(it.k === 'd' ? 'folder' : typeIcon({ k: 'f', t: typeOfName(it.name) }))}</span><span class="tx"><b>${esc(it.name)}</b><small>${esc(ops.where(it.root, parent(it.path)))} · ${esc(fmtDate(it.at))} · ${esc(fmtSize(it.size))}${it.legacy ? ' · papelera antigua' : ''}</small></span><button class="fl-b" data-a="restore" type="button">Restaurar</button><button class="fl-ib" data-a="purge" type="button" title="Borrar para siempre" aria-label="Borrar ${esc(it.name)} para siempre">${icon('x')}</button></div>`).join('')}</div>`
      : `<div class="fl-empty">${icon('trash-2')}<b>La papelera está vacía</b><br>Lo que tires desde Files Lab aparece aquí y se puede restaurar.</div>`}`;
  m.onclick = null; const rows = $('#flTrash', m);
  m.querySelectorAll('[data-a]').forEach((b) => { b.onclick = async () => { const a = b.dataset.a; const row = b.closest('[data-id]'); const id = row && row.dataset.id; const it = id && j.items.find((x) => x.id === id);
    if (a === 'restore') { try { const r = await post('restore', { ids: [id] }); if (r.failed && r.failed.length) throw new Error(r.failed[0].error); const d = r.done[0]; toast('«' + base(d.path) + '» vuelve a ' + ops.where(d.root, parent(d.path)) + (d.renamed ? ' (con otro nombre: ya había uno igual).' : '.'), { kind: 'ok', action: { label: 'Ir', run: () => go(hrefDir(d.root, parent(d.path))) } }); renderTrash(); emit('boot'); } catch (e) { toast(e.message, { kind: 'bad' }); } }
    if (a === 'purge') { if (!(await confirm({ title: 'Borrar para siempre', text: '«' + it.name + '» se borrará del disco. Esto no se puede deshacer.', ok: 'Borrar para siempre', danger: true }))) return; try { await post('purge', { ids: [id] }); renderTrash(); emit('boot'); } catch (e) { toast(e.message, { kind: 'bad' }); } }
    if (a === 'empty') { if (!(await confirm({ title: 'Vaciar la papelera', text: 'Se borrarán del disco ' + j.items.length + (j.items.length === 1 ? ' elemento' : ' elementos') + ' (' + fmtSize(j.total) + '). Esto no se puede deshacer.', ok: 'Vaciar la papelera', danger: true }))) return; try { const r = await post('purge', { all: true }); toast('Papelera vacía: ' + fmtSize(r.bytes || 0) + ' liberados.', { kind: 'ok' }); renderTrash(); emit('boot'); } catch (e) { toast(e.message, { kind: 'bad' }); } } }; });
  void rows;
}

/* ═════════════════════════ búsqueda ═════════════════════════ */
export async function renderSearch(root, q) {
  S.cur = null; S.sel.clear(); const m = main();
  const scope = S.roots.map((r) => `<a class="fl-link${r.id === root ? ' on' : ''}" href="${hrefSearch(r.id, q)}">${icon(r.icon)}<span>${esc(r.name)}</span></a>`).join('');
  m.innerHTML = `<div class="fl-bar"><h1 class="ti">Buscar «${esc(q)}»</h1><span class="sp"></span>${scope}</div><div class="fl-load"><span class="sk-spin"></span> Buscando en ${esc(rootName(root))}…</div>`;
  let j; try { j = await get('search', { root, path: '', q, hidden: S.hidden }); } catch (e) { m.querySelector('.fl-load').outerHTML = `<div class="fl-empty">${icon('search')}${esc(e.message)}</div>`; return; }
  if (S.route.name !== 'search' || S.route.q !== q || S.route.root !== root) return;
  const rows = j.results.map((r) => `<a class="fl-row" href="${esc(r.k === 'd' ? hrefDir(r.root, r.path) : hrefFile(r.root, r.path))}"><span class="ic">${icon(r.x ? 'lock' : typeIcon(r))}</span><span class="tx"><b>${esc(r.n)}</b><small>${esc(ops.where(r.root, parent(r.path)))}${r.k === 'f' ? ' · ' + esc(fmtSize(r.s || 0)) + ' · ' + esc(fmtDate(r.m)) : ''}</small></span>${icon('chevron-right', 'dim')}</a>`).join('');
  m.querySelector('.fl-load').outerHTML = (j.partial ? `<div class="fl-note warn">${icon('circle-alert')} ${j.results.length >= 200 ? 'Hay más de 200 resultados: se enseñan los primeros.' : 'No dio tiempo a recorrerlo todo (' + j.scanned.toLocaleString('es') + ' elementos mirados).'} Afina el texto para acotar.</div>` : '') +
    (j.results.length ? `<div class="fl-rows">${rows}</div>` : `<div class="fl-empty">${icon('search')}<b>Nada con ese nombre en ${esc(rootName(root))}</b><br>Se busca en los nombres de archivos y carpetas (sin distinguir tildes ni mayúsculas). ${S.hidden ? '' : 'Los ocultos no se miran.'}</div>`);
}
