// assets/files/viewer.js — v218 · FILES LAB 2: la VISTA PREVIA (y el editor de texto)
// =====================================================================================================================
// Se abre encima de la carpeta (#/ver/<ubicación>/<ruta>). El contenido llega por flujo (rangos): un vídeo de 2 GB se ve y se
// salta sin bajarlo entero. Lo que podría ejecutar código (html, svg, js…) se enseña como texto, nunca se carga como página.
//   imagen (clic = tamaño real) · vídeo · audio · PDF · texto y código (con editor) · lo demás: ficha y «Descargar»
// El editor no pisa: guarda con la fecha y el tamaño con que abrió el archivo; si en el disco ya es otro, lo dice y deja elegir.
// Flechas ← → (o los botones) pasan al anterior y al siguiente de la carpeta; Esc cierra.
// =====================================================================================================================
import { icon, esc, confirm, toast, menu, dialog } from '/assets/studio-kit/kit.js?v=2550';
import { S, get, post, bus, emit, rawUrl, hrefDir, hrefFile, parent, base, join, visible, TYPE_NAME, fmtSize, fmtDate, go } from './core.js?v=255';
import * as ops from './ops.js?v=255';

let V = null;   // la vista abierta: { root, path, el, dirty, text… }

export const isOpen = () => !!V;
export function close({ silent = false } = {}) {
  if (!V) return; const v = V; V = null; document.removeEventListener('keydown', onKey, true); window.removeEventListener('beforeunload', onUnload);
  try { v.el.querySelectorAll('video,audio').forEach((m) => { m.pause(); m.removeAttribute('src'); m.load(); }); } catch { /* ya */ }
  v.el.remove(); if (!silent) emit('viewer-closed');
}
function onUnload(e) { if (V && V.dirty) { e.preventDefault(); e.returnValue = ''; } }
async function leaveOk() { if (!V || !V.dirty) return true; return confirm({ title: 'Hay cambios sin guardar', text: 'Si sales ahora, lo que has escrito en «' + base(V.path) + '» se pierde.', ok: 'Salir sin guardar', cancel: 'Seguir editando', danger: true }); }
export async function requestClose() { if (!(await leaveOk())) return false; const v = V; close(); if (v) go(hrefDir(v.root, parent(v.path))); return true; }
function onKey(e) {
  if (!V || document.querySelector('.sk-dim')) return;
  const typing = e.target && (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'INPUT');
  if (e.key === 'Escape') { e.preventDefault(); requestClose(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && V.editing) { e.preventDefault(); save(); return; }
  if (typing) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); } else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
}
function siblings() { if (!S.cur || !V || S.cur.root !== V.root || S.cur.path !== parent(V.path)) return []; return visible().filter((e) => e.k === 'f'); }
async function step(d) { const list = siblings(); const i = list.findIndex((e) => e.n === base(V.path)); if (i < 0 || !list.length) return; const n = list[(i + d + list.length) % list.length]; if (n.n === base(V.path)) return; if (!(await leaveOk())) return; V.dirty = false; go(hrefFile(V.root, join(parent(V.path), n.n))); }

/** Abre un archivo. `entry` = lo que se sabe de él por la lista (si no, se pregunta al servidor). */
export async function open(root, path, entry = null) {
  if (V && V.root === root && V.path === path) return;
  close({ silent: true });
  const el = document.createElement('div'); el.className = 'fl-view'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Vista previa de ' + base(path));
  el.innerHTML = `<header><button class="fl-ib" data-a="close" type="button" title="Cerrar (Esc)" aria-label="Cerrar la vista previa">${icon('arrow-left')}</button><div class="nm"><b></b><small></small></div><button class="fl-ib" data-a="edit" type="button" title="Editar" aria-label="Editar el texto" hidden>${icon('pencil')}</button><button class="fl-ib" data-a="dl" type="button" title="Descargar" aria-label="Descargar">${icon('download')}</button><button class="fl-ib" data-a="more" type="button" title="Más" aria-label="Más acciones" aria-haspopup="menu">${icon('ellipsis')}</button></header><div class="fl-stage"><div class="fl-load"><span class="sk-spin"></span></div></div><footer hidden></footer>`;
  document.body.appendChild(el);
  V = { root, path, el, dirty: false, editing: false, entry: entry || null };
  el.querySelector('.nm b').textContent = base(path);
  el.addEventListener('click', onClick); document.addEventListener('keydown', onKey, true); window.addEventListener('beforeunload', onUnload);
  let e = entry;
  if (!e) { try { e = (await get('info', { root, path })).entry; } catch (err) { if (V && V.el === el) fail(err.message); return; } }
  if (!V || V.el !== el) return; V.entry = e;
  if (e.k === 'd') { close({ silent: true }); go(hrefDir(root, path)); return; }
  if (!e.x) post('touch', { root, path, k: 'f' }).then(() => emit('boot')).catch(() => {});   /* queda en «lo último que has abierto», sea del tipo que sea */
  el.querySelector('.nm small').textContent = [TYPE_NAME[e.t] || 'Archivo', fmtSize(e.s || 0), fmtDate(e.m)].filter(Boolean).join(' · ');
  paint(e);
  const list = siblings(); if (list.length > 1) { const st = el.querySelector('.fl-stage'); st.insertAdjacentHTML('beforeend', `<button class="nav prev" data-a="prev" type="button" aria-label="Anterior">${icon('chevron-left')}</button><button class="nav next" data-a="next" type="button" aria-label="Siguiente">${icon('chevron-right')}</button>`); }
}
function stage() { return V.el.querySelector('.fl-stage'); }
function keepNav(html) { const st = stage(); const navs = Array.from(st.querySelectorAll('.nav')); st.innerHTML = html; navs.forEach((n) => st.appendChild(n)); return st; }
function fail(msg, e = null) { keepNav(`<div class="none">${icon('circle-alert')}<b>${esc(base(V.path))}</b><span>${esc(msg)}</span>${e && !e.x ? `<button class="fl-b" data-a="dl" type="button">${icon('download')} Descargar</button>` : ''}</div>`); }
function paint(e) {
  const { root, path } = V; const st = stage(); st.classList.remove('zoom');
  if (e.x) return fail('Este archivo lleva credenciales. Files Lab no lo abre ni lo descarga: si necesitas verlo, hazlo desde la terminal.', e);
  if (e.b) return fail('Es un enlace roto: apunta a algo que ya no existe.', { x: 1 });
  const url = rawUrl(root, path);
  if (e.t === 'image') { const svg = /\.svg$/i.test(e.n); keepNav(`<img class="pic" alt="${esc(e.n)}" src="${esc(rawUrl(root, path, { img: svg }))}">`); const img = st.querySelector('img'); img.onerror = () => fail('No se puede enseñar esta imagen en el navegador.', e); if (svg) V.el.querySelector('[data-a="edit"]').hidden = false; return; }
  if (e.t === 'video') { keepNav(`<video controls playsinline preload="metadata" src="${esc(url)}"></video>`); const v = st.querySelector('video'); v.onerror = () => fail('El navegador no puede reproducir este vídeo (su formato no es de los que entiende). Descárgalo para verlo.', e); return; }
  if (e.t === 'audio') { keepNav(`<div class="aud">${icon('music')}<b>${esc(e.n)}</b><audio controls preload="metadata" src="${esc(url)}"></audio></div>`); st.querySelector('audio').onerror = () => fail('El navegador no puede reproducir este audio. Descárgalo para oírlo.', e); return; }
  if (e.t === 'pdf') { keepNav(`<iframe title="${esc(e.n)}" src="${esc(url)}"></iframe>`); return; }
  if (e.t === 'text' || e.t === 'code') return loadText(e);
  keepNav(`<div class="none">${icon(e.t === 'archive' ? 'archive' : 'file')}<b>${esc(e.n)}</b><span>${esc((TYPE_NAME[e.t] || 'Archivo') + ' · ' + fmtSize(e.s || 0))}<br>No hay vista previa para este tipo.</span><button class="fl-b primary" data-a="dl" type="button">${icon('download')} Descargar</button><button class="fl-b" data-a="astext" type="button">Abrir como texto</button></div>`);
}
async function loadText(e, { edit = false } = {}) {
  const el = V.el; keepNav(`<div class="fl-load"><span class="sk-spin"></span></div>`); let j;
  try { j = await get('text', { root: V.root, path: V.path }); } catch (err) { if (V && V.el === el) fail(err.message, e); return; }
  if (!V || V.el !== el) return;
  if (j.binary) return fail('No es texto: es un archivo binario.', e);
  V.text = j.text; V.m = j.m; V.s = j.size; V.eol = j.eol === 'crlf' ? 'crlf' : 'lf'; V.bom = !!j.bom; V.truncated = !!j.truncated;
  const want = edit || S.editNext === V.root + ':' + V.path; S.editNext = null;
  V.el.querySelector('[data-a="edit"]').hidden = V.truncated;
  if (want && !V.truncated) return startEdit();
  V.editing = false; V.dirty = false;
  const st = keepNav(`<pre class="txt" tabindex="0"></pre>`); st.querySelector('pre').textContent = j.text;
  const ft = V.el.querySelector('footer'); ft.hidden = !V.truncated; if (V.truncated) ft.innerHTML = `${icon('info')} Se enseña el primer megabyte de ${esc(fmtSize(j.size))}. Para verlo entero, descárgalo.<span class="sp"></span>`;
}
function startEdit() {
  V.editing = true; V.dirty = false; const st = keepNav(`<textarea class="ed" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Texto de ${esc(base(V.path))}"></textarea>`);
  const ta = st.querySelector('textarea'); ta.value = V.text.replace(/\r\n/g, '\n'); ta.addEventListener('input', () => { if (!V.dirty) { V.dirty = true; footer(); } });
  ta.addEventListener('keydown', (e) => { if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); const a = ta.selectionStart, b = ta.selectionEnd; ta.setRangeText('  ', a, b, 'end'); ta.dispatchEvent(new Event('input')); } });
  V.el.querySelector('[data-a="edit"]').hidden = true; footer(); setTimeout(() => { try { ta.focus({ preventScroll: true }); } catch { /* sin foco */ } }, 30);
}
function footer() {
  const ft = V.el.querySelector('footer'); ft.hidden = false;
  ft.innerHTML = `<span class="${V.dirty ? 'dirty' : ''}">${V.dirty ? 'Cambios sin guardar' : 'Sin cambios'}</span><span>· ${V.eol === 'crlf' ? 'saltos de Windows (CRLF)' : 'saltos LF'}${V.bom ? ' · con marca BOM' : ''}</span><span class="sp"></span><button class="fl-b" data-a="cancel" type="button">${V.dirty ? 'Descartar' : 'Cerrar el editor'}</button><button class="fl-b primary" data-a="save" type="button"${V.dirty ? '' : ' disabled'}>${icon('save')} Guardar</button>`;
}
async function save({ overwrite = false, force = false } = {}) {
  if (!V || !V.editing) return; const ta = V.el.querySelector('textarea.ed'); if (!ta) return; const text = ta.value; const v = V;
  try {
    const r = await post('write', { root: v.root, path: v.path, text, eol: v.eol, bom: v.bom, ifM: overwrite ? null : v.m, ifS: overwrite ? null : v.s, force });
    if (V !== v) return; v.m = r.m; v.s = r.s; v.text = text; v.dirty = false; footer(); toast('Guardado.' + (r.version ? ' La versión anterior queda en «Información».' : ''), { kind: 'ok' }); emit('reload');
  } catch (e) {
    if (e.code === 'changed') { const pick = await menuChoice('El archivo ha cambiado en el disco mientras lo editabas (otra pestaña, el agente o la terminal).', [['Guardar lo mío encima', 'mine'], ['Descartar lo mío y cargar lo del disco', 'theirs'], ['Seguir editando', null]]);
      if (pick === 'mine') return save({ overwrite: true, force }); if (pick === 'theirs') { v.dirty = false; return loadText(v.entry, { edit: true }); } return; }
    if (e.data && e.data.needs === 'force') { if (await confirm({ title: 'Es parte de Bytgon', text: 'Vas a cambiar un archivo del sistema de Bytgon. Si algo deja de funcionar, la versión anterior queda guardada en «Información».', ok: 'Guardar', danger: true })) return save({ overwrite, force: true }); return; }
    toast(e.message, { kind: 'bad', ms: 7000 });
  }
}
function menuChoice(text, options) { return dialog({ title: 'El archivo ha cambiado', body: `<div class="bigtext">${esc(text)}</div>`, width: 480, buttons: options.map(([label, value], i) => ({ label, value, primary: i === 0 })) }); }

async function onClick(ev) {
  const b = ev.target.closest('[data-a]'); const img = ev.target.closest('img.pic');
  if (img && !b) { stage().classList.toggle('zoom'); return; }
  if (!b || !V) return; const a = b.dataset.a; const { root, path } = V;
  if (a === 'close') return requestClose();
  if (a === 'dl') return ops.download(root, path);
  if (a === 'prev') return step(-1); if (a === 'next') return step(1);
  if (a === 'astext') return loadText({ ...V.entry, t: 'text' });
  if (a === 'edit') { if (V.text == null) return loadText(V.entry, { edit: true }); return startEdit(); }
  if (a === 'save') return save();
  if (a === 'cancel') { if (V.dirty && !(await confirm({ title: 'Descartar los cambios', text: 'Lo que has escrito y no has guardado se pierde.', ok: 'Descartar', danger: true }))) return; V.dirty = false; return loadText(V.entry); }
  if (a === 'more') return menu([
    { label: 'Descargar', icon: 'download', run: () => ops.download(root, path) },
    { label: 'Renombrar', icon: 'pencil', run: async () => { if (await leaveOk()) { V.dirty = false; await ops.rename(root, path); } } },
    { label: 'Mover a…', icon: 'arrow-right', run: async () => { if (await leaveOk()) { V.dirty = false; await ops.moveOrCopy('move', [{ root, path }]); } } },
    { label: 'Copiar a…', icon: 'copy', run: () => ops.moveOrCopy('copy', [{ root, path }]) },
    { label: 'Copiar la ruta', icon: 'link', run: () => ops.copyPath(root, path) },
    { label: 'Información y versiones', icon: 'info', run: () => ops.showInfo(root, path) },
    { sep: true },
    { label: 'Tirar a la papelera', icon: 'trash-2', danger: true, run: async () => { if (await leaveOk()) { V.dirty = false; await ops.trash([{ root, path }]); requestClose(); } } },
  ], { anchor: b, align: 'end' });
}
/* si el archivo abierto se renombra, se mueve o cambia por fuera */
bus.addEventListener('file-changed', (e) => { if (V && e.detail && e.detail.root === V.root && e.detail.path === V.path && !V.dirty) { V.text = null; paint(V.entry); } });
