// assets/memoria/notas.js — Bytgon Memoria 2 (v205) · NOTAS: cuaderno de archivos Markdown enlazados (memory/notes/).
// Lista con búsqueda y etiquetas, editor con guardado solo, vista previa, autocompletado de [[enlaces]], enlaces entrantes,
// menciones sin enlazar, ideas de la nota y notas parecidas. Nota diaria y plantillas. En el teléfono: lista → editor a pantalla completa.
import { $, $$, el, esc, icon, toast, undoToast, confirm, prompt, menu, dialog, debounce, narrow, store } from '/assets/studio-kit/kit.js?v=2550';
import { app, fdate, ago, short, tag, md, dayKey, nfmt } from './util.js?v=2550';

const N = { root: null, list: [], tags: [], templates: [], cur: null, dirty: false, saving: false, names: [], ac: null, timer: 0, trash: 0 };
const fail = (r, m = 'No se pudo') => { toast((r && r.error) || m, { kind: 'bad', ms: 6000 }); return null; };

export function mount(view) {
  N.root = view; view.classList.add('fill');
  view.innerHTML = `<div class="mm-notes" id="mmNotes"><div class="mm-nlist" id="mmNList"></div><section class="mm-editor" id="mmEditor"></section></div>`;
  loadList().then(() => { const p = app.notes.path; app.notes.path = ''; if (p === '__new__' || (p && p.startsWith('__new__:'))) newNote(p.slice(8)); else if (p === '__daily__') openDaily(); else if (p) open(p); else if (!narrow() && N.list.length) open(N.list[0].path); else editorEmpty(); });
}
export function unmount() { flush(); closeAc(); if (N.root) N.root.classList.remove('fill'); N.root = null; N.cur = null; }
export function refresh() { if (N.root && !N.dirty) loadList(); }

async function loadList() {
  const p = new URLSearchParams(); if (app.notes.q) p.set('q', app.notes.q); if (app.notes.tag) p.set('tag', app.notes.tag);
  const r = await app.api('notes&' + p.toString()); if (!N.root) return; if (!r.ok) { $('#mmNList', N.root).innerHTML = `<div class="mm-empty">${esc(r.error || 'No se pudo cargar')}</div>`; return; }
  N.list = r.notes; N.tags = r.tags; N.templates = r.templates; N.trash = r.trash; paintList();
  app.api('note_names').then((x) => { if (x.ok) N.names = x.names; });
}
function paintList() {
  const l = $('#mmNList', N.root); if (!l) return; const cur = N.cur && N.cur.path;
  l.innerHTML = `<div class="row" style="gap:6px"><div class="mm-search" style="max-width:none"><input id="mmNQ" type="search" placeholder="Buscar en las notas…" value="${esc(app.notes.q)}" autocomplete="off">${icon('search')}</div><button class="sk-ib lg" id="mmNNew" aria-label="Nueva nota" data-tip="Nueva nota">${icon('plus')}</button></div>
    <div class="row wrap" style="gap:5px"><button class="mm-fchip" id="mmNDaily">${icon('calendar-days')}Hoy</button>${app.notes.tag ? `<button class="mm-fchip on" data-tag="">#${esc(app.notes.tag)} ${icon('x')}</button>` : N.tags.slice(0, 8).map((t) => `<button class="mm-fchip" data-tag="${esc(t.tag)}">#${esc(t.tag)} <span class="c">${t.n}</span></button>`).join('')}${N.trash ? `<button class="mm-fchip" id="mmNTrash">${icon('trash-2')}${N.trash}</button>` : ''}</div>
    ${N.list.length ? N.list.map((n) => `<button class="mm-item ${n.path === cur ? 'on' : ''}" data-p="${esc(n.path)}"><div class="mid"><div class="t one">${n.pinned ? icon('pin') + ' ' : ''}${esc(n.title)}</div><div class="sn" style="-webkit-line-clamp:2">${esc(n.excerpt)}</div><div class="d"><span>${ago(n.updated)}</span>${n.tags.slice(0, 3).map((t) => `<span>#${esc(t)}</span>`).join('')}${n.links ? `<span>${icon('link')}${n.links}</span>` : ''}</div></div></button>`).join('')
      : `<div class="mm-empty">${icon('notebook-pen')}<h3>${app.notes.q || app.notes.tag ? 'Ninguna nota coincide' : 'Tu cuaderno está vacío'}</h3><p class="small">Las notas son archivos de texto que puedes enlazar entre sí con [[dobles corchetes]]. El agente también las lee y las encuentra al buscar.</p></div>`}`;
  const q = $('#mmNQ', l); q.oninput = debounce(() => { app.notes.q = q.value.trim(); loadList().then(() => { const n = $('#mmNQ', N.root); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }); }, 220);
  $('#mmNNew', l).onclick = (e) => menu(N.templates.map((t) => ({ label: t.name, icon: t.id === 'vacia' ? 'file' : 'layout-template', run: () => newNote('', t.id) })), { anchor: e.currentTarget, align: 'end' });
  $('#mmNDaily', l).onclick = () => openDaily(); const tr = $('#mmNTrash', l); if (tr) tr.onclick = trashSheet;
  $$('[data-tag]', l).forEach((b) => (b.onclick = () => { app.notes.tag = b.dataset.tag; loadList(); }));
  $$('[data-p]', l).forEach((b) => (b.onclick = () => open(b.dataset.p)));
}
function editorEmpty() { const e = $('#mmEditor', N.root); if (!e) return; $('#mmNotes', N.root).classList.remove('editing'); e.innerHTML = `<div class="mm-empty" style="margin:auto;background:transparent">${icon('notebook-pen')}<h3>Elige una nota o crea una</h3><p class="small">Atajos: <kbd>Ctrl</kbd>+<kbd>S</kbd> guarda · escribe <kbd>[[</kbd> para enlazar otra nota.</p><p><button class="sk-btn primary" id="mmNNew2">${icon('plus')}Nueva nota</button></p></div>`; $('#mmNNew2', e).onclick = () => newNote(''); }

/* v255 · idiomas: las plantillas de fábrica llegan del servidor en español; con la interfaz en inglés se escriben en inglés (las del usuario, no) */
const TPL_EN = { 'Qué es': 'What it is', 'Por qué importa': 'Why it matters', 'Siguiente paso': 'Next step', 'Objetivo': 'Goal', 'Estado': 'Status', 'Decisiones': 'Decisions', 'Pendiente': 'To do', 'Enlaces': 'Links', 'Quién es': 'Who they are', 'Cómo contactar': 'How to reach them', 'Cosas a recordar': 'Things to remember', 'Temas': 'Topics', 'Acuerdos': 'Agreements', 'Tareas': 'Tasks', 'Para qué sirve': 'What it\u2019s for', 'Pasos': 'Steps', 'Comprobación': 'Check', 'Si falla': 'If it fails' };
const TPL_TAG_EN = { proyecto: 'project', persona: 'person', reunion: 'meeting', procedimiento: 'procedure' };
const TPL_MES_EN = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const TPL_MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function tplLang(body, tags) {
  const I = typeof window !== 'undefined' ? window.BytgonI18n : null; if (!I || I.lang !== 'en') return { body, tags };
  const b = String(body || '').replace(/^## (.+)$/gm, (m, h) => '## ' + (TPL_EN[h] || h))
    .replace(/^\*\*Fecha:\*\* (\d{1,2}) de (\S+) de (\d{4})$/m, (m, d, mo, y) => { const i = TPL_MES_EN.indexOf(mo); return '**Date:** ' + (i >= 0 ? TPL_MONTH[i] + ' ' + d + ', ' + y : d + ' ' + mo + ' ' + y); })
    .replace(/^\*\*Con:\*\*/m, '**With:**');
  return { body: b, tags: (tags || []).map((x) => TPL_TAG_EN[x] || x) };
}
async function newNote(title = '', tpl = 'vacia') {
  await flush(); let body = '', tags = [];
  if (tpl && tpl !== 'vacia') { const t = await app.api('template&id=' + encodeURIComponent(tpl)); if (t.ok) { body = t.body; tags = t.tags || []; if (!String(tpl).startsWith('file:')) ({ body, tags } = tplLang(body, tags)); } }
  if (!title) { title = await prompt({ title: 'Nueva nota', label: 'Título', placeholder: 'De qué va', ok: 'Crear', validate: (v) => (v.trim() ? '' : 'Ponle un título') }); if (!title) return; }
  const r = await app.api('note_save', { note: { title: title.trim(), content: '# ' + title.trim() + '\n\n' + body, tags } }); if (!r.ok) return fail(r);
  await loadList(); show(r.note); const ta = $('#mmNBody', N.root); if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
async function openDaily() { await flush(); const r = await app.api('daily&day=' + dayKey(Date.now())); if (!r.ok) return fail(r); if (r.note.created_now) await loadList(); show(r.note); }
async function open(p) { await flush(); const r = await app.api('note&path=' + encodeURIComponent(p)); if (!N.root) return; if (!r.ok) { fail(r, 'Esa nota ya no existe'); return loadList(); } show(r.note, r); }

function show(n, extra = null) {
  N.cur = { ...n, ideas: (extra && extra.ideas) || [], similar: (extra && extra.similar) || [] }; N.dirty = false; const e = $('#mmEditor', N.root); if (!e) return; $('#mmNotes', N.root).classList.add('editing');
  const split = app.notes.preview && !narrow();
  e.innerHTML = `<div class="head"><button class="sk-ib" id="mmNBack" aria-label="Volver a la lista" style="display:${narrow() ? '' : 'none'}">${icon('arrow-left')}</button><input class="title" id="mmNTitle" value="${esc(n.title)}" aria-label="Título" placeholder="Título"><span class="xs dim" id="mmNState"></span>
      <button class="sk-ib ${n.pinned ? 'on' : ''}" id="mmNPin" aria-label="Fijar" data-tip="Fijar arriba">${icon('pin')}</button><button class="sk-ib ${app.notes.preview ? 'on' : ''}" id="mmNPrev" aria-label="Vista previa" data-tip="Vista previa">${icon('eye')}</button><button class="sk-ib" id="mmNMore" aria-label="Más">${icon('ellipsis-vertical')}</button></div>
    <div class="tools">${[['bold', '**', '**', 'Negrita'], ['italic', '*', '*', 'Cursiva'], ['heading', '## ', '', 'Título'], ['list', '- ', '', 'Lista'], ['square-check', '- [ ] ', '', 'Tarea'], ['link', '[[', ']]', 'Enlazar una nota'], ['hash', '#', '', 'Etiqueta'], ['text-quote', '> ', '', 'Cita']].map(([ic, a, b, t]) => `<button class="sk-ib" data-w="${esc(a)}|${esc(b)}" data-tip="${t}" aria-label="${t}">${icon(ic)}</button>`).join('')}<span class="grow"></span><input class="sk-in sm" id="mmNTags" style="max-width:240px" placeholder="etiquetas, separadas por comas" value="${esc(n.tags.join(', '))}" aria-label="Etiquetas"></div>
    <div class="body ${split ? 'split' : ''}" id="mmNBodyWrap"><textarea class="md" id="mmNBody" spellcheck="true" aria-label="Contenido de la nota" style="${app.notes.preview && narrow() ? 'display:none' : ''}">${esc(n.content)}</textarea>${app.notes.preview ? `<div class="mm-prev" id="mmNPreview"></div>` : ''}</div>
    <div class="mm-foot" id="mmNFoot"></div>`;
  const ta = $('#mmNBody', e), ti = $('#mmNTitle', e), tg = $('#mmNTags', e);
  const touch = () => { N.dirty = true; state('sin guardar'); clearTimeout(N.timer); N.timer = setTimeout(save, 1400); if (app.notes.preview) preview(); };
  ta.addEventListener('input', () => { touch(); acCheck(ta); }); ti.addEventListener('input', touch); tg.addEventListener('input', touch);
  ta.addEventListener('keydown', (ev) => { if (N.ac && acKey(ev)) return; if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); save(true); } else if (ev.key === 'Tab') { ev.preventDefault(); wrap(ta, '  ', ''); } else if (ev.key === 'Enter') { const before = ta.value.slice(0, ta.selectionStart); const line = before.slice(before.lastIndexOf('\n') + 1); const m = /^(\s*)([-*]|\d+[.)])(\s+\[[ xX]\])?\s+/.exec(line); if (m) { if (line.trim() === m[0].trim()) { ev.preventDefault(); ta.setRangeText('', ta.selectionStart - line.length, ta.selectionStart, 'end'); touch(); } else { ev.preventDefault(); const next = /^\d+/.test(m[2]) ? (parseInt(m[2], 10) + 1) + m[2].replace(/^\d+/, '') : m[2]; ta.setRangeText('\n' + m[1] + next + (m[3] ? ' [ ]' : '') + ' ', ta.selectionStart, ta.selectionEnd, 'end'); touch(); } } } });
  ta.addEventListener('blur', () => setTimeout(closeAc, 150));
  $$('[data-w]', e).forEach((b) => (b.onclick = () => { const [a, c] = b.dataset.w.split('|'); wrap(ta, a, c); touch(); if (a === '[[') acCheck(ta); }));
  $('#mmNBack', e).onclick = async () => { await flush(); N.cur = null; $('#mmNotes', N.root).classList.remove('editing'); loadList(); };
  $('#mmNPin', e).onclick = async () => { const r = await app.api('note_save', { note: { path: N.cur.path, pinned: !N.cur.pinned, base_updated: N.dirty ? undefined : N.cur.updated } }); if (!r.ok) return fail(r); N.cur.pinned = r.note.pinned; N.cur.updated = r.note.updated; $('#mmNPin', e).classList.toggle('on', N.cur.pinned); loadList(); };
  $('#mmNPrev', e).onclick = async () => { app.notes.preview = !app.notes.preview; store.set('mm2_prev', app.notes.preview); await flush(); const cur = N.cur; show(cur, cur); };
  $('#mmNMore', e).onclick = (ev) => menu([
    { label: 'Copiar enlace [[…]]', icon: 'link', run: async () => { try { await navigator.clipboard.writeText('[[' + N.cur.title + ']]'); toast('Copiado', { kind: 'ok' }); } catch {} } },
    { label: 'Alias (otros nombres)…', icon: 'tags', run: async () => { const v = await prompt({ title: 'Otros nombres de esta nota', label: 'Separados por comas: sirven para enlazarla y para encontrar menciones', value: (N.cur.aliases || []).join(', ') }); if (v == null) return; await flush(); const r = await app.api('note_save', { note: { path: N.cur.path, aliases: v.split(',').map((x) => x.trim()).filter(Boolean) } }); if (r.ok) { toast('Guardado', { kind: 'ok' }); open(N.cur.path); } else fail(r); } },
    { label: 'Guardar como plantilla', icon: 'layout-template', run: async () => { await flush(); const r = await app.api('note_save', { note: { title: N.cur.title, content: $('#mmNBody', N.root).value, folder: 'plantillas', tags: ['plantilla', ...N.cur.tags] } }); if (r.ok) { toast('Plantilla creada', { kind: 'ok' }); loadList(); } else fail(r); } },
    { sep: true }, { label: 'Mover a la papelera', icon: 'trash-2', danger: true, run: async () => { const p = N.cur.path, t = N.cur.title; N.dirty = false; clearTimeout(N.timer); const r = await app.api('note_delete', { path: p }); if (!r.ok) return fail(r); N.cur = null; editorEmpty(); await loadList(); undoToast('«' + short(t, 40) + '» está en la papelera', async () => { const u = await app.api('note_restore', { id: r.trash }); if (u.ok) { await loadList(); open(u.note.path); } else fail(u); }); } }], { anchor: ev.currentTarget, align: 'end' });
  if (app.notes.preview) preview(); foot(); paintList(); state('');
}
const state = (t) => { const s = $('#mmNState', N.root); if (s) s.textContent = t; };
function wrap(ta, a, b) { const s = ta.selectionStart, e = ta.selectionEnd; const sel = ta.value.slice(s, e); if (!b && /^(#|-|>|\d)/.test(a)) { const ls = ta.value.lastIndexOf('\n', s - 1) + 1; ta.setRangeText(a, ls, ls, 'preserve'); ta.setSelectionRange(s + a.length, e + a.length); } else { ta.setRangeText(a + sel + b, s, e, 'select'); ta.setSelectionRange(s + a.length, s + a.length + sel.length); } ta.focus(); }
function preview() { const p = $('#mmNPreview', N.root); if (!p) return; const known = new Set(N.names.map((n) => n.title.toLowerCase())); p.innerHTML = md($('#mmNBody', N.root).value, { resolve: (t) => known.has(t.toLowerCase()) || N.list.some((n) => n.title.toLowerCase() === t.toLowerCase()) });
  $$('[data-wl]', p).forEach((a) => (a.onclick = async () => { const t = a.dataset.wl; const hit = N.names.find((n) => n.title.toLowerCase() === t.toLowerCase()); if (hit) open(hit.path); else if (await confirm({ title: 'Esa nota aún no existe', text: '¿Crear «' + t + '»?', ok: 'Crear' })) newNote(t); }));
  $$('[data-tag]', p).forEach((s) => (s.onclick = () => { app.notes.tag = s.dataset.tag.toLowerCase(); loadList(); })); }
function foot() {
  const f = $('#mmNFoot', N.root); if (!f || !N.cur) return; const n = N.cur; const col = (t, html) => (html ? `<div><h4>${t}</h4><div class="col" style="gap:4px">${html}</div></div>` : '');
  const html = col('La enlazan (' + n.backlinks.length + ')', n.backlinks.map((b) => `<button class="mm-ctx" data-p="${esc(b.path)}"><b>${esc(b.title)}</b><div class="xs muted">${esc(short(b.context, 110))}</div></button>`).join('')) +
    col('La mencionan sin enlazar (' + n.mentions.length + ')', n.mentions.map((b) => `<button class="mm-ctx" data-p="${esc(b.path)}"><b>${esc(b.title)}</b><div class="xs muted">${esc(short(b.context, 110))}</div></button>`).join('')) +
    col('Enlaza a', n.out.map((o) => (o.exists ? `<button class="mm-chip" data-p="${esc(o.path)}">${esc(o.title)}</button>` : `<button class="mm-chip" data-mk="${esc(o.target)}" style="opacity:.75">${esc(o.target)} ${icon('plus')}</button>`)).join('')) +
    col('Ideas de esta nota', (n.ideas || []).length ? `<div class="mm-chips">${n.ideas.slice(0, 14).map((i) => `<button class="mm-chip" data-idea="${esc(i.label)}">${esc(i.label)}</button>`).join('')}</div>` : '') +
    col('Se parecen', (n.similar || []).slice(0, 6).map((s) => `<button class="mm-chip" data-${s.type === 'note' ? 'p' : 'file'}="${esc(s.path)}">${esc(s.title || s.path)}</button>`).join(''));
  f.innerHTML = html || '<div class="dim">Sin enlaces todavía. Escribe <kbd>[[</kbd> para enlazar otra nota.</div>'; f.style.display = narrow() && !html ? 'none' : '';
  $$('[data-p]', f).forEach((b) => (b.onclick = () => open(b.dataset.p))); $$('[data-mk]', f).forEach((b) => (b.onclick = () => newNote(b.dataset.mk)));
  $$('[data-idea]', f).forEach((b) => (b.onclick = () => { app.search.q = b.dataset.idea; app.go('buscar'); })); $$('[data-file]', f).forEach((b) => (b.onclick = async () => (await import('./sheets.js?v=2550')).fileSheet(b.dataset.file)));
}
async function save(loud = false) {
  clearTimeout(N.timer); if (!N.cur || !N.dirty || N.saving || !N.root) return; const ta = $('#mmNBody', N.root), ti = $('#mmNTitle', N.root), tg = $('#mmNTags', N.root); if (!ta) return;
  N.saving = true; state('guardando…'); const snapshot = ta.value;
  const r = await app.api('note_save', { note: { path: N.cur.path, title: ti.value.trim() || N.cur.title, content: snapshot, tags: tg.value.split(',').map((x) => x.trim()).filter(Boolean), base_updated: N.cur.updated } });
  N.saving = false; if (!N.root || !N.cur) return;
  if (!r.ok) { state('no guardado'); if (r._status === 409) { const ok = await confirm({ title: 'La nota cambió por otro lado', text: r.error, ok: 'Quedarme con lo mío', cancel: 'Recargar la otra versión', danger: true }); if (ok) { N.cur.updated = 0; const x = await app.api('note_save', { note: { path: N.cur.path, title: ti.value.trim(), content: ta.value, tags: tg.value.split(',').map((y) => y.trim()).filter(Boolean) } }); if (x.ok) { N.cur = { ...N.cur, ...x.note }; N.dirty = false; state('guardado'); } } else { N.dirty = false; open(N.cur.path); } } else fail(r); return; }
  const titleChanged = r.note.title !== N.cur.title; N.cur = { ...N.cur, ...r.note }; N.dirty = ta.value !== snapshot; state(N.dirty ? 'sin guardar' : 'guardado ' + new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })); if (N.dirty) N.timer = setTimeout(save, 1200);
  if (r.relinked) toast('Título cambiado: ' + r.relinked + ' nota(s) que la enlazaban se han actualizado', { kind: 'ok', ms: 5000 }); if (loud) toast('Guardado', { kind: 'ok', ms: 1400 });
  foot(); if (titleChanged || loud) loadList(); else { const item = $(`#mmNList [data-p="${CSS.escape(N.cur.path)}"] .sn`, N.root); if (item) item.textContent = r.note.excerpt; }
}
async function flush() { if (N.dirty) await save(); }

/* autocompletado de [[enlaces]] */
function acCheck(ta) { const before = ta.value.slice(0, ta.selectionStart); const m = /\[\[([^\[\]\n]{0,60})$/.exec(before); if (!m) return closeAc(); const q = m[1].toLowerCase(); const items = N.names.filter((n) => n.path !== (N.cur && N.cur.path) && n.title.toLowerCase().includes(q)).slice(0, 8); if (!items.length && !q) return closeAc();
  if (!N.ac) { N.ac = el('<div class="mm-ac"></div>'); document.body.appendChild(N.ac); } const r = ta.getBoundingClientRect(); const lines = before.split('\n'); const lh = parseFloat(getComputedStyle(ta).lineHeight) || 22; const top = Math.min(r.bottom - 40, r.top + 16 + lines.length * lh - ta.scrollTop + 4);
  N.ac.style.left = Math.min(window.innerWidth - 330, r.left + 18 + Math.min(360, lines[lines.length - 1].length * 7.2)) + 'px'; N.ac.style.top = Math.max(60, Math.min(window.innerHeight - 250, top)) + 'px';
  N.ac.innerHTML = items.map((n, i) => `<button data-i="${i}" class="${i === 0 ? 'on' : ''}">${esc(n.title)}${n.alias ? ' <span class="dim xs">alias</span>' : ''}</button>`).join('') + (q && !items.some((n) => n.title.toLowerCase() === q) ? `<button data-new="1" class="${items.length ? '' : 'on'}">${icon('plus')} Crear «${esc(m[1])}»</button>` : '');
  N.ac._items = items; N.ac._q = m[1]; N.ac._ta = ta; $$('button', N.ac).forEach((b) => (b.onmousedown = (e) => { e.preventDefault(); acPick(b); })); }
function acPick(b) { const ta = N.ac._ta; const title = b.dataset.new ? N.ac._q : N.ac._items[Number(b.dataset.i)].title; const s = ta.selectionStart; const start = ta.value.lastIndexOf('[[', s); const after = ta.value.slice(s, s + 2) === ']]' ? 2 : 0; ta.setRangeText('[[' + title + ']]', start, s + after, 'end'); closeAc(); ta.dispatchEvent(new Event('input')); ta.focus(); }
function acKey(e) { const bs = $$('button', N.ac); let i = bs.findIndex((b) => b.classList.contains('on')); if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); bs[i] && bs[i].classList.remove('on'); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length; bs[i].classList.add('on'); return true; } if (e.key === 'Enter' || e.key === 'Tab') { if (i >= 0) { e.preventDefault(); acPick(bs[i]); return true; } } if (e.key === 'Escape') { e.preventDefault(); closeAc(); return true; } return false; }
function closeAc() { if (N.ac) { N.ac.remove(); N.ac = null; } }

async function trashSheet() {
  const r = await app.api('notes_trash'); if (!r.ok) return fail(r); const body = el(`<div class="col" style="gap:6px">${r.trash.map((t) => `<div class="mm-item" style="cursor:default"><div class="ic note">${icon('file')}</div><div class="mid"><div class="t one">${esc(t.path.replace(/^memory\/(notes|knowledge)\//, ''))}</div><div class="d"><span>borrada ${ago(t.deleted)}</span></div></div><div class="acts"><button class="sk-btn sm" data-r="${esc(t.id)}">${icon('rotate-ccw')}Recuperar</button></div></div>`).join('') || '<div class="mm-empty">La papelera está vacía.</div>'}</div>`);
  await dialog({ title: 'Papelera de notas', sub: 'Los archivos siguen en memory/notes/.trash/ hasta que los borres tú', body, width: 560, buttons: [{ label: 'Cerrar', value: null }], onOpen(api) { $$('[data-r]', body).forEach((b) => (b.onclick = async () => { const u = await app.api('note_restore', { id: b.dataset.r }); if (!u.ok) return fail(u); toast('Recuperada', { kind: 'ok' }); api.close(null); await loadList(); open(u.note.path); })); } });
}
