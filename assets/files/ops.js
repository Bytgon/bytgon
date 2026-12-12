// assets/files/ops.js — v218 · FILES LAB 2: lo que se HACE con los archivos (y cómo se deshace)
// =====================================================================================================================
// Todo pasa por /api/files. Regla de la casa: nada se pierde sin querer —
//   · tirar = a la papelera, con «Deshacer» en el aviso;   · mover y renombrar se deshacen;   · copiar se deshace tirando la copia;
//   · lo que es parte de Bytgon pide una confirmación expresa (el servidor contesta `needs: force`);
//   · lo único sin vuelta atrás es «borrar para siempre» en la papelera, y lo dice.
// =====================================================================================================================
import { icon, esc, dialog, confirm, prompt, toast, undoToast, copyText, busy, el } from '/assets/studio-kit/kit.js?v=2550';
import { S, get, post, emit, join, parent, base, rawUrl, rootName, rootIcon, hrefFile, fmtSize, fmtDate, TYPE_NAME, savePins, pinsShown, isPinned, go } from './core.js?v=255';

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);
const bad = (e) => toast(e && e.message ? e.message : String(e), { kind: 'bad', ms: 6000 });
export const reload = () => emit('reload');

/** Lanza una operación; si el servidor pide confirmación expresa (piezas de Bytgon), la pide y repite con `force`. */
async function withForce(run, what) {
  let out;
  try { out = await run(false); } catch (e) { if (e.data && e.data.needs === 'force') out = { failed: [{ needs: 'force', error: e.message }], done: [] }; else throw e; }
  const need = (out.failed || []).filter((f) => f.needs === 'force');
  if (!need.length) return out;
  const yes = await confirm({ title: 'Es parte de Bytgon', text: (need.length === 1 && need[0].path ? '«' + base(need[0].path) + '» está' : plural(need.length, 'elemento está', 'elementos están')) + ' dentro de una carpeta del sistema de Bytgon. ' + what, ok: 'Sí, seguir', danger: true, detail: 'Si no sabes para qué sirve, mejor déjalo como está.' });
  if (!yes) return { ...out, cancelled: true };
  const again = await run(true); again.done = [...(out.done || []), ...(again.done || [])]; return again;
}
function report(out, okText) {
  const hard = (out.failed || []).filter((f) => !f.soft && f.needs !== 'force');
  if (hard.length) toast(hard.length === 1 ? (base(hard[0].path || '') ? '«' + base(hard[0].path) + '»: ' : '') + hard[0].error : hard.length + ' elementos no se han podido: ' + hard[0].error, { kind: 'bad', ms: 7000 });
  for (const f of (out.failed || []).filter((x) => x.soft)) toast(f.error, { kind: 'warn', ms: 6000 });
  return (out.done || []).length ? okText : '';
}

/* ── crear ── */
const nameRule = (v) => { const n = String(v || '').trim(); if (!n) return 'Escribe un nombre.'; if (/[\\/]/.test(n) || n === '.' || n === '..') return 'No puede llevar barras ni ser «.» o «..».'; if (new Blob([n]).size > 255) return 'Es demasiado largo.'; return ''; };
export async function newFolder(root = S.cur && S.cur.root, path = S.cur && S.cur.path) {
  if (!root) { root = 'home'; path = ''; }
  const name = await prompt({ title: 'Nueva carpeta', label: 'En ' + where(root, path), value: (window.BytgonI18n ? window.BytgonI18n.t('Carpeta nueva') : 'Carpeta nueva'), ok: 'Crear', validate: nameRule }); if (name == null) return null;
  try { const r = await post('mkdir', { root, path, name: name.trim() }); toast('Carpeta creada.', { kind: 'ok' }); reload(); return r; } catch (e) { bad(e); return null; }
}
export async function newText(root = S.cur && S.cur.root, path = S.cur && S.cur.path) {
  if (!root) { root = 'home'; path = ''; }
  const name = await prompt({ title: 'Nuevo archivo de texto', label: 'En ' + where(root, path), value: (window.BytgonI18n ? window.BytgonI18n.t('nota.txt') : 'nota.txt'), ok: 'Crear y abrir', validate: nameRule }); if (name == null) return null;
  try { const r = await post('newfile', { root, path, name: name.trim(), text: '' }); reload(); S.editNext = root + ':' + r.path; go(hrefFile(root, r.path)); return r; } catch (e) { bad(e); return null; }
}
export const where = (root, path) => rootName(root) + (path ? ' › ' + path.split('/').join(' › ') : '');

/* ── renombrar ── */
export async function rename(root, path) {
  const old = base(path); const dot = old.lastIndexOf('.');
  const name = await prompt({ title: 'Renombrar', value: old, ok: 'Renombrar', validate: (v) => nameRule(v) || (v.trim() === old ? 'Es el mismo nombre.' : '') }); if (name == null) return;
  try {
    const out = await withForce((force) => post('rename', { root, path, name: name.trim(), force }), 'Si lo renombras, lo que dependa de ese nombre dejará de encontrarlo.');
    if (out.cancelled || !out.path) return;
    undoToast('Renombrado a «' + base(out.path) + '».', async () => { await post('rename', { root, path: out.path, name: old, force: true }); reload(); }); reload();
  } catch (e) { bad(e); }
  void dot;
}

/* ── papelera ── */
export async function trash(items) {
  if (!items || !items.length) return;
  try {
    const out = await withForce((force) => post('trash', { items, force }), 'Irá a la papelera (se puede restaurar), pero Bytgon puede dejar de funcionar mientras falte.');
    if (out.cancelled) return;
    const ids = (out.done || []).map((d) => d.id); const txt = report(out, ids.length === 1 ? '«' + base(out.done[0].path) + '» está en la papelera.' : ids.length + ' elementos en la papelera.');
    if (txt) undoToast(txt, async () => { const r = await post('restore', { ids }); if (r.failed && r.failed.length) toast(r.failed[0].error, { kind: 'bad' }); reload(); emit('trash'); });
    S.sel.clear(); reload(); emit('trash');
  } catch (e) { bad(e); }
}

/* ── mover y copiar ── */
export async function transfer(kind, items, to) {
  if (!items || !items.length) return null;
  try {
    const out = await withForce((force) => post(kind, { items, to, force }), kind === 'move' ? 'Si lo mueves, lo que dependa de esa ruta dejará de encontrarlo.' : '');
    if (out.cancelled) return null;
    const real = (out.done || []).filter((d) => !d.same); const n = real.length; const dest = where(to.root, to.path);
    const txt = report({ ...out, done: real }, kind === 'move' ? (n === 1 ? '«' + base(real[0].from) + '» movido a ' + dest + '.' : n + ' elementos movidos a ' + dest + '.') : (n === 1 ? 'Copia hecha en ' + dest + (real[0].renamed ? ' como «' + real[0].renamed + '».' : '.') : n + ' copias hechas en ' + dest + '.'));
    if (txt) undoToast(txt, async () => {
      if (kind === 'move') { for (const d of real) { try { await post('move', { items: [{ root: d.toRoot, path: d.to }], to: { root: d.root, path: parent(d.from) }, force: true }); const back = join(parent(d.from), base(d.to)); if (base(d.to) !== base(d.from)) await post('rename', { root: d.root, path: back, name: base(d.from), force: true }); } catch (e) { bad(e); } } }
      else await post('trash', { items: real.map((d) => ({ root: d.toRoot, path: d.to })), force: true });
      reload(); emit('trash');
    });
    S.sel.clear(); reload(); return out;
  } catch (e) { bad(e); return null; }
}
export async function moveOrCopy(kind, items) {
  if (!items || !items.length) return;
  const to = await pickFolder({ title: (kind === 'move' ? 'Mover ' : 'Copiar ') + (items.length === 1 ? '«' + base(items[0].path) + '»' : items.length + ' elementos') + ' a…', ok: kind === 'move' ? 'Mover aquí' : 'Copiar aquí', start: S.cur ? { root: S.cur.root, path: S.cur.path } : { root: 'home', path: '' } });
  if (to) await transfer(kind, items, to);
}
export const duplicate = (items) => transfer('copy', items, { root: items[0].root, path: parent(items[0].path) });
export function clip(kind, items) { if (!items.length) return; S.clip = { kind, items }; emit('clip'); toast(plural(items.length, 'elemento', 'elementos') + (kind === 'move' ? ' para mover' : ' para copiar') + '. Ve a la carpeta de destino y pulsa «Pegar».', { kind: 'info', ms: 4500 }); }
export async function paste(root = S.cur && S.cur.root, path = S.cur && S.cur.path) { if (!S.clip || !root) return; const c = S.clip; if (c.kind === 'move') { S.clip = null; emit('clip'); } await transfer(c.kind, c.items, { root, path }); }

/** Diálogo para elegir una carpeta de destino. Devuelve { root, path } o null. */
export function pickFolder({ title = 'Elige una carpeta', ok = 'Elegir', start = { root: 'home', path: '' } } = {}) {
  return new Promise((resolve) => {
    let cur = { root: start.root, path: start.path }; let picked = null;
    const body = el(`<div class="fl-pick"><div class="where"></div><div class="path" aria-label="Carpeta elegida"></div><div class="list" role="listbox" aria-label="Carpetas"></div></div>`);
    const elWhere = body.querySelector('.where'), elPath = body.querySelector('.path'), elList = body.querySelector('.list');
    const paint = async () => {
      elWhere.innerHTML = S.roots.map((r) => `<button type="button" class="fl-link${r.id === cur.root ? ' on' : ''}" data-root="${esc(r.id)}">${icon(r.icon)}<span>${esc(r.name)}</span></button>`).join('');
      const segs = cur.path ? cur.path.split('/') : []; let acc = '';
      elPath.innerHTML = `<button type="button" class="fl-link" data-path="">${icon(rootIcon(cur.root))}<span>${esc(rootName(cur.root))}</span></button>` + segs.map((s) => { acc = join(acc, s); return `${icon('chevron-right', 'dim')}<button type="button" class="fl-link" data-path="${esc(acc)}"><span>${esc(s)}</span></button>`; }).join('');
      elList.innerHTML = `<div class="none"><span class="sk-spin"></span></div>`;
      try { const j = await get('list', { root: cur.root, path: cur.path, hidden: S.hidden }); const dirs = j.entries.filter((e) => e.k === 'd').sort((a, b) => a.n.localeCompare(b.n, 'es', { numeric: true }));
        elList.innerHTML = dirs.length ? dirs.map((d) => `<button type="button" role="option" data-go="${esc(d.n)}">${icon('folder')}<span>${esc(d.n)}</span></button>`).join('') : `<div class="none">No hay más carpetas aquí dentro.</div>`; }
      catch (e) { elList.innerHTML = `<div class="none">${esc(e.message)}</div>`; }
    };
    body.addEventListener('click', (e) => { const r = e.target.closest('[data-root]'), p = e.target.closest('[data-path]'), g = e.target.closest('[data-go]');
      if (r) { cur = { root: r.dataset.root, path: '' }; paint(); } else if (p) { cur.path = p.dataset.path; paint(); } else if (g) { cur.path = join(cur.path, g.dataset.go); paint(); } });
    dialog({ title, body, width: 520, buttons: [
      { label: 'Nueva carpeta', left: true, icon: 'folder-plus', onClick: async () => { const r = await newFolder(cur.root, cur.path); if (r) { cur.path = r.path; paint(); } return false; } },
      { label: 'Cancelar', value: null }, { label: ok, value: true, primary: true, onClick: () => { picked = { ...cur }; return true; } } ], onOpen: paint }).then((v) => resolve(v === true ? picked : null));
  });
}

/* ── descargar, copiar ruta, fijar ── */
/* v254 · A-16 · descarga: con un pase para ESE archivo (15 minutos) que se pide con la sesión; si el servidor aún no lo da, el de siempre */
export async function download(root, path) {
  let href = rawUrl(root, path, { dl: true });
  try { const j = await get('pass', { root, path }); if (j && j.tk) href = '/api/files?' + new URLSearchParams({ action: 'raw', root, path, dl: '1', tk: j.tk }).toString(); } catch { /* servidor anterior o sin permiso: el enlace de siempre */ }
  const a = document.createElement('a'); a.href = href; a.download = base(path); a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
}
export async function copyPath(root, path) { const full = (root === 'home' ? 'data/files/home/' : '') + path; const ok = await copyText(full); toast(ok ? 'Ruta copiada: ' + full : 'No se pudo copiar la ruta.', { kind: ok ? 'ok' : 'bad' }); }
export async function togglePin(root, path, k = 'd') {
  const cur = pinsShown().map((x) => ({ ...x })); const has = isPinned(root, path);
  const strip = (l) => l.map((x) => x.items ? { ...x, items: strip(x.items) } : x).filter((x) => x.items || !(x.root === root && x.path === path));
  const next = has ? strip(cur) : [...cur, { root, path, k }];
  await savePins(next); toast(has ? 'Quitado de tu escritorio.' : '«' + (base(path) || rootName(root)) + '» está en tu escritorio.', { kind: 'ok' });
}

/* ── información ── */
export async function showInfo(root, path) {
  const b = busy('Mirando…'); let j, vs = null;
  try { j = await get('info', { root, path, size: true }); if (j.entry.k === 'f' && !j.entry.x) { try { vs = await get('versions', { root, path }); } catch { /* sin versiones */ } } } catch (e) { b.done(); return bad(e); } b.done();
  const e = j.entry; const rows = [['Nombre', e.n], ['Dónde', where(root, parent(path))], ['Tipo', e.k === 'd' ? 'Carpeta' : (TYPE_NAME[e.t] || 'Archivo')]];
  if (e.k === 'f') rows.push(['Tamaño', fmtSize(e.s || 0) + ' (' + (e.s || 0).toLocaleString('es') + ' bytes)']);
  if (e.k === 'd' && j.du) rows.push(['Contenido', (j.du.files + (j.du.capped ? '+' : '')).toLocaleString('es') + ' archivos en ' + j.du.dirs.toLocaleString('es') + ' carpetas · ' + fmtSize(j.du.total) + (j.du.capped ? ' o más (no se ha recorrido entera)' : '')]);
  rows.push(['Cambiado', new Date(e.m).toLocaleString('es')]);
  if (e.l) rows.push(['Enlace a', e.l + (e.b ? ' (roto)' : '')]);
  if (e.x) rows.push(['Protegido', 'Lleva credenciales: Files Lab no lo abre ni lo copia.']);
  if (e.y) rows.push(['Bytgon', e.y === 2 ? 'Pieza de Bytgon: aquí no se mueve ni se tira.' : 'Dentro de una carpeta del sistema: pide confirmación.']);
  const body = el(`<div><dl class="fl-kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`);
  if (vs && vs.versions.length) { const box = el(`<div style="margin-top:16px"><h2 style="margin-bottom:8px">Versiones anteriores (al guardar desde aquí)</h2><div class="fl-rows"></div></div>`);
    for (const v of vs.versions) { const row = el(`<div class="fl-row"><span class="ic">${icon('history')}</span><span class="tx"><b>${esc(fmtDate(v.at))}</b><small>${esc(fmtSize(v.size))}</small></span><button type="button" class="fl-b">Restaurar</button></div>`);
      row.querySelector('button').onclick = async () => { if (!(await confirm({ title: 'Restaurar esta versión', text: 'El archivo volverá a como estaba el ' + new Date(v.at).toLocaleString('es') + '. Lo que hay ahora se guarda también como versión.', ok: 'Restaurar' }))) return; try { await post('version_restore', { root, path, id: v.id }); toast('Versión restaurada.', { kind: 'ok' }); reload(); emit('file-changed', { root, path }); } catch (err) { bad(err); } };
      box.querySelector('.fl-rows').appendChild(row); } body.appendChild(box); }
  dialog({ title: 'Información', body, width: 520, buttons: [{ label: 'Copiar ruta', left: true, onClick: () => { copyPath(root, path); return false; } }, { label: 'Cerrar', value: null, primary: true }] });
}

/* ── subir ── */
let queue = null; const waiters = new Map();   // clave de la cola → { resolve }
function ensureQueue() {
  if (queue) return queue; if (!window.BytgonUpload) throw new Error('El transporte de subidas no está cargado.');
  queue = window.BytgonUpload.createQueue({ endpoint: '/api/upload-stream', storageKey: 'bytgon_uploads_fl2', concurrency: 2, authHeader: async () => ({ Authorization: 'Bearer ' + (await S.token()) }),
    onUpdate: (snap) => { for (const it of snap.items) { const w = waiters.get(it.key); if (w && (it.state === 'done' || it.state === 'error' || it.state === 'cancelled')) { waiters.delete(it.key); w(it); } } emit('uploads', snap); } });
  return queue;
}
export const uploads = () => (queue ? queue.snapshot() : { items: [], totals: { count: 0, idle: true } });
export function uploadsClear() { if (queue) { queue.clearCompleted(); emit('uploads', queue.snapshot()); } }
export function uploadCancel(key) { if (queue) queue.cancel(key); }
/** Sube archivos a una carpeta. `files` = [{ file: File, dir?: 'sub/carpeta' }] o un FileList. */
export async function upload(files, root = S.cur && S.cur.root, path = S.cur && S.cur.path) {
  const list = Array.from(files || []).map((f) => (f instanceof File ? { file: f, dir: (f.webkitRelativePath || '').split('/').slice(0, -1).join('/') } : f)).filter((x) => x && x.file);
  if (!list.length) return; if (!root) { root = 'home'; path = ''; }
  let plan;
  try { plan = await post('upload_plan', { root, path, files: list.map((x) => ({ name: x.file.name, size: x.file.size, dir: x.dir || '' })) }); } catch (e) { return bad(e); }
  let q; try { q = ensureQueue(); } catch (e) { return bad(e); }
  const renamed = plan.plan.filter((p) => p.was).length;
  const jobs = plan.plan.map((p, i) => new Promise((res) => { const key = q.add({ source: list[i].file, path: p.upload, name: p.name }); waiters.set(key, res); }));
  toast('Subiendo ' + plural(list.length, 'archivo', 'archivos') + ' a ' + where(root, path) + (renamed ? ' (' + plural(renamed, 'nombre cambiado', 'nombres cambiados') + ' para no pisar)' : '') + '…', { kind: 'info', ms: 3500 });
  const results = await Promise.all(jobs); const okN = results.filter((r) => r.state === 'done').length, errN = results.filter((r) => r.state === 'error').length;
  if (okN) { toast(okN === 1 ? '«' + results.find((r) => r.state === 'done').name + '» subido.' : okN + ' archivos subidos.', { kind: 'ok' }); if (S.cur && S.cur.root === root && (S.cur.path === path || S.cur.path.startsWith(path))) reload(); emit('uploaded', { root, path }); }
  if (errN) toast(errN === 1 ? 'No se pudo subir «' + results.find((r) => r.state === 'error').name + '»: ' + (results.find((r) => r.state === 'error').error || 'error') : errN + ' archivos no se han podido subir.', { kind: 'bad', ms: 8000 });
}
/** Lo que se suelta desde el ordenador (archivos y carpetas enteras). */
export async function filesFromDrop(dt) {
  const out = []; const items = dt && dt.items ? Array.from(dt.items) : [];
  const entries = items.map((i) => (i.kind === 'file' && i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  if (!entries.some(Boolean)) return Array.from((dt && dt.files) || []).map((f) => ({ file: f, dir: '' }));
  const readAll = (reader) => new Promise((res) => { const acc = []; const step = () => reader.readEntries((batch) => { if (!batch.length) return res(acc); acc.push(...batch); step(); }, () => res(acc)); step(); });
  const walk = async (en, dir) => { if (out.length >= 500) return; if (en.isFile) { const f = await new Promise((res) => en.file(res, () => res(null))); if (f) out.push({ file: f, dir }); } else if (en.isDirectory) { for (const c of await readAll(en.createReader())) await walk(c, join(dir, en.name)); } };
  for (const en of entries) if (en) await walk(en, '');
  if (out.length >= 500) toast('Solo se suben 500 archivos de una vez: repite con el resto.', { kind: 'warn', ms: 6000 });
  return out;
}
