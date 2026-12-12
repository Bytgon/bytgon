// assets/home/home.js — v216 · INICIO de Bytgon: buscador limpio + escritorio de accesos + conversaciones recientes
// =====================================================================================================================
// Una página ligera (no carga el panel): una petición (/api/panel?action=boot) y ya está pintada. Todo lo que enseña sale del
// registro único (assets/bytgon-apps.js) y de las preferencias guardadas en el servidor (lib/pn-store.js), así que el escritorio es el
// mismo en el ordenador y en el móvil.
//   · «Buscar»              → resultados de la web (el buscador del agente) y, encima, lo que coincide en tu Bytgon
//   · «Iniciar conversación» → abre el chat con una conversación NUEVA y envía lo escrito (/admin.html?nueva=1&ask=…&enviar=1)
//   · escritorio             → accesos y carpetas que se mueven (assets/home/desk.js); «Editar» para añadir, quitar y agrupar
//   · casilla del pie        → «Entrar siempre directo al chat» (cookie by_home + preferencia en el servidor)
// Arranque: window.BytgonHomeBoot({ token() }) lo llama home.html cuando hay sesión.
// =====================================================================================================================
import { icon, esc, $, $$, toast, dialog, confirm, form, debounce, theme } from '/assets/studio-kit/kit.js?v=2550';
import { createDesk } from '/assets/home/desk.js?v=216';

const Apps = window.BytgonApps;
const S = { token: null, exist: null, prefs: { entry: 'home', desk: null, intro: true }, usage: {}, recents: [], convs: null, engine: 'libre', desk: null, sug: [], sugIdx: -1, stale: false };
const view = () => $('#hmView');
const uid = (p) => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const ago = (ts) => { const d = (Date.now() - Number(ts || 0)) / 1000; if (!isFinite(d) || !ts) return ''; if (d < 60) return 'ahora'; if (d < 3600) return 'hace ' + Math.round(d / 60) + ' min'; if (d < 86400) return 'hace ' + Math.round(d / 3600) + ' h'; if (d < 172800) return 'ayer'; if (d < 604800) return 'hace ' + Math.round(d / 86400) + ' días'; try { return new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'short' }); } catch { return ''; } };
const hi = (name) => icon('house:' + name);

/* ───────────────────────── servidor ───────────────────────── */
async function call(url, body) {
  try { const tok = await S.token(); const init = body === undefined ? { headers: { Authorization: 'Bearer ' + tok } } : { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify(body), keepalive: true };
    const r = await fetch(url, init); const j = await r.json().catch(() => ({})); Object.defineProperty(j, '_status', { value: r.status, enumerable: false }); return j;
  } catch { const j = { ok: false, offline: true }; Object.defineProperty(j, '_status', { value: 0, enumerable: false }); return j; }
}
const savePrefs = debounce(async (home) => { if (S.stale) return; const r = await call('/api/panel', { action: 'prefs', home }); if (!r.ok && !r.offline) toast('No se ha podido guardar tu escritorio: ' + (r.error || 'el servidor no responde'), { kind: 'bad' }); else if (r.offline) toast('Sin conexión: el cambio no se ha guardado.', { kind: 'bad' }); }, 350);
function setEntryCookie(v) { try { document.cookie = 'by_home=' + (v === 'chat' ? 'chat' : 'home') + ';path=/;max-age=31536000;SameSite=Lax'; } catch { /* sin cookies */ } try { localStorage.setItem('by_home', v === 'chat' ? 'chat' : 'home'); } catch { /* sin almacén */ } }

/* ───────────────────────── escritorio: de las preferencias a fichas y vuelta ───────────────────────── */
function fromPref(x) {
  if (!x || !x.id) return null;
  if (/^f_/.test(x.id)) return { id: x.id, kind: 'folder', t: x.t || (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta'), items: (x.items || []).map(fromPref).filter((y) => y && y.kind !== 'folder') };
  if (/^l_/.test(x.id)) return x.href && x.t ? { id: x.id, kind: 'link', t: x.t, href: x.href, i: x.i || '' } : null;
  const a = Apps.byId(x.id); if (!a || !Apps.exists(a, S.exist)) return null;
  return { id: a.id, kind: 'app', app: a };
}
const toPref = (it) => it.kind === 'folder' ? { id: it.id, t: it.t, items: it.items.map(toPref) } : it.kind === 'link' ? { id: it.id, t: it.t, href: it.href, ...(it.i ? { i: it.i } : {}) } : { id: it.id };
function deskItems() { const d = S.prefs.desk; const src = Array.isArray(d) ? d : Apps.defaults().map((id) => ({ id })); return src.map(fromPref).filter(Boolean); }
function meta(it) {
  if (it.kind === 'app') return { t: it.app.t, d: it.app.d || '', i: it.app.i, href: Apps.url(it.app), ext: !!it.app.ext };
  let host = ''; try { host = new URL(it.href, location.href).hostname.replace(/^www\./, ''); } catch { /* ruta local */ }
  const local = it.href.charAt(0) === '/';
  return { t: it.t, d: local ? it.href : host, i: it.i || (local ? 'app-window' : 'globe'), href: it.href, ext: !local };
}
function tileOf(it) {
  if (it.kind === 'folder') { const four = it.items.slice(0, 4).map((x) => hi(meta(x).i)).join(''); return { cls: 'folder', html: `<span class="ic">${four || hi('folder')}</span><span class="nm">${esc(it.t)}</span>`, label: `${it.t} · carpeta con ${it.items.length}` }; }
  const m = meta(it); return { href: m.href, target: m.ext ? '_blank' : '', cls: m.ext ? 'ext' : '', html: `<span class="ic">${hi(m.i)}</span><span class="nm">${esc(m.t)}</span>`, label: m.t + (m.d ? ' · ' + m.d : '') };
}
function persistDesk(items) { S.prefs.desk = items.map(toPref); savePrefs({ desk: S.prefs.desk }); }
function countUse(it) { if (it.kind === 'folder' || S.stale) return; const u = S.usage[it.id] || { n: 0 }; S.usage[it.id] = { n: u.n + 1, last: Date.now() }; call('/api/panel', { action: 'used', id: it.id }); }
const inDesk = (id) => { const walk = (arr) => arr.some((x) => x.id === id || (x.items && walk(x.items))); return walk(S.desk ? S.desk.items() : []); };

function mountDesk() {
  const root = $('#hmDesk');
  S.desk = createDesk(root, {
    tile: tileOf, canNest: true,
    makeFolder: (a, b) => ({ id: uid('f_'), kind: 'folder', t: (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta'), items: [b, a] }),
    onChange: (items) => { persistDesk(items); paintDeskExtras(); },
    onOpen: (it, e) => { if (it.kind === 'folder') { e.preventDefault(); openFolder(it); return; } if (S.desk.editing) { e.preventDefault(); return; } countUse(it); },
    onRemove: (it) => removeFromDesk(it),
    after: (el, editing) => {
      if (!S.desk) return;
      if (!el.querySelector('.hm-tile[data-id]') && !editing) { const d = document.createElement('div'); d.className = 'hm-empty'; d.innerHTML = 'Tu escritorio está vacío. Pulsa <b>Editar</b> para poner aquí los labs y estudios que más usas.'; el.appendChild(d); }
      if (editing) { const b = document.createElement('button'); b.type = 'button'; b.className = 'hm-tile hm-add'; b.id = 'hmAddTile'; b.innerHTML = `<span class="ic">${icon('plus')}</span><span class="nm">Añadir</span>`; b.onclick = openCatalog; el.appendChild(b); }
    },
  });
  S.desk.set(deskItems());
}
function paintDeskExtras() { const eb = $('#hmEditBar'), bt = $('#hmEdit'); if (!S.desk) return; eb.classList.toggle('on', S.desk.editing); bt.classList.toggle('on', S.desk.editing); bt.innerHTML = S.desk.editing ? `${icon('check')} Listo` : `${icon('pencil')} Editar`; bt.setAttribute('aria-pressed', S.desk.editing ? 'true' : 'false'); }
function setEditing(on) { S.desk.setEditing(on); paintDeskExtras(); if (on) toast('Arrastra para ordenar; suelta una ficha sobre otra para hacer una carpeta.', { ms: 4200 }); }
async function removeFromDesk(it) {
  if (it.kind === 'folder' && it.items.length) { const ok = await confirm({ title: 'Quitar la carpeta', text: `«${it.t}» tiene ${it.items.length} accesos. ¿Quitar la carpeta y todo lo que lleva dentro?`, ok: 'Quitar', danger: true, detail: 'No se borra nada de tu Bytgon: solo dejan de estar en el escritorio.' }); if (!ok) return; }
  const items = S.desk.items().filter((x) => x !== it); S.desk.set(items); persistDesk(items);
}
function addToDesk(it) { const items = S.desk.items(); items.push(it); S.desk.set(items); persistDesk(items); }

/* ── carpeta abierta ── */
function openFolder(folder) {
  const body = document.createElement('div');
  body.innerHTML = `<input class="hm-folder-name" id="hmFolderName" value="${esc(folder.t)}" maxlength="40" aria-label="Nombre de la carpeta"><div class="hm-desk hm-folder" id="hmFolderGrid"></div>`;
  let inner = null, organizing = false;
  const sync = () => { S.desk.repaint(); persistDesk(S.desk.items()); };
  dialog({ title: (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta'), body, width: 560, buttons: [
    { label: 'Deshacer carpeta', left: true, danger: true, onClick: () => { const items = S.desk.items(); const i = items.indexOf(folder); if (i >= 0) items.splice(i, 1, ...folder.items); S.desk.set(items); persistDesk(items); return true; } },
    { label: 'Organizar', onClick: (api) => { organizing = !organizing; inner.setEditing(organizing); const b = Array.from(api.ft.querySelectorAll('button')).find((x) => /Organizar|Hecho/.test(window.BytgonI18n ? window.BytgonI18n.orig(x) : x.textContent)); if (b) b.textContent = organizing ? 'Hecho' : 'Organizar'; return false; } },
    { label: 'Cerrar', value: null, primary: true } ],
    onOpen: (api) => {
      inner = createDesk($('#hmFolderGrid', api.box), { tile: tileOf, canNest: false,
        onChange: (items) => { folder.items = items; sync(); },
        onOpen: (it, e) => { if (inner.editing) { e.preventDefault(); return; } countUse(it); },
        onRemove: (it) => { folder.items = folder.items.filter((x) => x !== it); inner.set(folder.items); const items = S.desk.items(); items.splice(items.indexOf(folder) + 1, 0, it); S.desk.set(items); persistDesk(items); toast('«' + meta(it).t + '» vuelve al escritorio.'); },
        after: (el) => { if (!el.querySelector('.hm-tile[data-id]')) { const d = document.createElement('div'); d.className = 'hm-empty'; d.textContent = 'Carpeta vacía. Suelta fichas sobre ella desde el escritorio.'; el.appendChild(d); } } });
      inner.set(folder.items);
      const name = $('#hmFolderName', api.box); name.addEventListener('input', () => { folder.t = name.value.trim().slice(0, 40) || (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta'); }); name.addEventListener('change', sync);
      requestAnimationFrame(() => { try { api.box.focus(); } catch { /* sin foco */ } });
    } }).then(() => { if (inner) inner.destroy(); const n = $('#hmFolderName'); folder.t = (folder.t || (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta')); sync(); });
}

/* ── catálogo: añadir o quitar accesos ── */
function openCatalog() {
  const body = document.createElement('div');
  const rows = () => { let html = ''; for (const g of Apps.groups) { const items = Apps.list({ exist: S.exist }).filter((a) => a.g === g.id && a.id !== 'inicio'); if (!items.length) continue; html += `<div class="hm-cat-gb" data-g="${esc(g.id)}"><div class="hm-cat-g">${esc(g.t)}</div>`; for (const a of items) { const on = inDesk(a.id); html += `<button type="button" class="hm-cat-row${on ? ' on' : ''}" data-id="${esc(a.id)}" data-find="${esc(norm(a.t + ' ' + (a.d || '') + ' ' + (a.k || '') + ' ' + g.t + (window.BytgonI18n && window.BytgonI18n.lang === 'en' ? ' ' + window.BytgonI18n.t(a.t) + ' ' + window.BytgonI18n.t(a.d || '') + ' ' + window.BytgonI18n.t(g.t) : '')))}" aria-pressed="${on}"><span class="ic">${hi(a.i)}</span><span class="tx"><b>${esc(a.t)}</b><span>${esc(a.d || '')}</span></span><span class="st">${icon(on ? 'check' : 'plus')}</span></button>`; } html += '</div>'; } return html; };
  body.innerHTML = `<div class="hm-cat-find"><input type="search" id="hmCatFind" placeholder="Buscar un lab, un estudio o una herramienta…" autocomplete="off" aria-label="Buscar"></div><div id="hmCatList">${rows()}</div>`;
  dialog({ title: 'Añadir al escritorio', sub: 'Toca para poner o quitar. Lo que quites no se borra de tu Bytgon.', body, width: 560, buttons: [{ label: 'Listo', value: null, primary: true }],
    onOpen: (api) => {
      const list = $('#hmCatList', api.box), find = $('#hmCatFind', api.box);
      list.addEventListener('click', (e) => { const row = e.target.closest('.hm-cat-row'); if (!row) return; const a = Apps.byId(row.dataset.id); if (!a) return; const on = inDesk(a.id);
        if (on) { const strip = (arr) => arr.filter((x) => { if (x.items) x.items = strip(x.items); return x.id !== a.id; }); const items = strip(S.desk.items()); S.desk.set(items); persistDesk(items); } else addToDesk({ id: a.id, kind: 'app', app: a });
        row.classList.toggle('on', !on); row.setAttribute('aria-pressed', String(!on)); $('.st', row).innerHTML = icon(!on ? 'check' : 'plus'); });
      find.addEventListener('input', () => { const q = norm(find.value).trim().split(/\s+/).filter(Boolean); $$('.hm-cat-row', list).forEach((r) => { r.hidden = !q.every((w) => r.dataset.find.includes(w)); }); $$('.hm-cat-gb', list).forEach((g) => { g.hidden = !g.querySelector('.hm-cat-row:not([hidden])'); }); });
    } });
}
async function addLink() {
  const v = await form({ title: 'Añadir un enlace', sub: 'Una web o una página de tu Bytgon que quieras tener a mano.', ok: 'Añadir', width: 460, fields: [ { key: 't', label: 'Nombre', type: 'text', value: '', placeholder: 'Mi web' }, { key: 'href', label: 'Dirección', type: 'text', value: '', placeholder: 'https://…' } ],
    validate: (o) => { if (!String(o.t || '').trim()) return 'Ponle un nombre.'; let h = String(o.href || '').trim(); if (!h) return 'Falta la dirección.'; if (/^\/\//.test(h)) return 'Esa dirección no es válida.'; if (!/^(https?:\/\/|\/)/i.test(h)) h = 'https://' + h; try { const u = new URL(h, location.origin); if (!/^https?:$/.test(u.protocol)) return 'Solo direcciones http o https.'; } catch { return 'Esa dirección no es válida.'; } return ''; } });
  if (!v) return; let h = String(v.href).trim(); if (!/^(https?:\/\/|\/)/i.test(h)) h = 'https://' + h;
  addToDesk({ id: uid('l_'), kind: 'link', t: String(v.t).trim().slice(0, 60), href: h, i: '' });
}
async function resetDesk() { const ok = await confirm({ title: 'Restablecer el escritorio', text: '¿Volver al escritorio de fábrica? Se pierden tu orden, tus carpetas y tus enlaces.', ok: 'Restablecer', danger: true }); if (!ok) return; S.prefs.desk = null; savePrefs({ desk: null }); S.desk.set(deskItems()); }

/* ───────────────────────── conversaciones recientes ───────────────────────── */
function paintRecents() {
  const sec = $('#hmRecentSec'), box = $('#hmRecent'); if (!S.recents.length) { sec.hidden = true; return; }
  sec.hidden = false;
  box.innerHTML = S.recents.slice(0, 6).map((c, i) => `<a class="hm-conv${i === 0 ? ' last' : ''}" href="/admin.html?c=${encodeURIComponent(c.id)}"><span class="ic">${i === 0 ? icon('arrow-right') : hi('messages-square')}</span><span class="tx"><b>${esc(c.title)}</b><span>${i === 0 ? 'Continuar · ' : ''}${esc(ago(c.updatedAt))}${c.count ? ' · ' + c.count + ' mensajes' : ''}</span></span></a>`).join('');
}

/* ───────────────────────── buscador ───────────────────────── */
/* v237 · EL ENVÍO NO VIAJA EN LA DIRECCIÓN. Antes, «…&enviar=1» bastaba para que el panel mandara el texto al agente: un enlace
   preparado por otro hacía lo mismo. Ahora la dirección solo lleva el texto (queda escrito, sin enviar) y, cuando eres TÚ quien
   pulsa aquí, el Inicio deja en este navegador un testigo de un solo uso que el panel comprueba y gasta: otra web no puede ponerlo. */
const askUrl = (q) => q ? '/admin.html?nueva=1&ask=' + encodeURIComponent(q) : '/admin.html?nueva=1';
function startChat(q) {
  q = String(q || '').trim().slice(0, 2000); if (!q) { location.href = askUrl(''); return; }
  let k = '';
  try { const a = new Uint32Array(4); crypto.getRandomValues(a); k = Array.from(a, (n) => n.toString(36)).join(''); localStorage.setItem('by_ask_v237', JSON.stringify({ k, t: Date.now(), q })); } catch { k = ''; }
  location.href = askUrl(q) + (k ? '&enviar=1&k=' + k : '');
}
document.addEventListener('click', (e) => {   // los enlaces «pregúntaselo a Bytgon»: con un clic normal, lo mismo que el botón
  const a = e.target && e.target.closest ? e.target.closest('a[data-ask]') : null;
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault(); startChat(a.getAttribute('data-ask'));
});
async function loadConvs() { if (S.convs) return; S.convs = S.recents.slice(); const r = await call('/api/conv-sync?action=conv-index'); if (r && Array.isArray(r.conversations)) S.convs = r.conversations.map((c) => ({ id: String(c.id), title: String(c.summary || 'Conversación').slice(0, 90), count: Number(c.count) || 0, updatedAt: Number(c.updatedAt) || 0 })); }
function matches(q) {
  const words = norm(q).split(/\s+/).filter(Boolean); if (!words.length) return { apps: [], convs: [] };
  return { apps: Apps.search(q, { exist: S.exist }).filter((a) => a.id !== 'inicio'), convs: (S.convs || S.recents).filter((c) => { const t = norm(c.title); return words.every((w) => t.includes(w)); }) };
}
function paintSug() {
  const box = $('#hmSug'), inp = $('#hmQ'), q = inp.value.trim();
  if (S.sugOff || document.activeElement !== inp) { box.hidden = true; S.sug = []; S.sugIdx = -1; inp.setAttribute('aria-expanded', 'false'); return; }
  const sug = [];
  if (!q) {   /* barra vacía: lo que más usas y tus últimas conversaciones, pero SOLO si se ha tocado la barra a propósito (o flecha abajo):
                 al llegar a la página, con el foco puesto solo, taparía los dos botones */
    if (!S.sugAsk) { box.hidden = true; S.sug = []; S.sugIdx = -1; inp.setAttribute('aria-expanded', 'false'); return; }
    Object.keys(S.usage).map((id) => ({ id, n: (S.usage[id] || {}).n || 0, a: Apps.byId(id) })).filter((x) => x.a && x.n > 0 && Apps.exists(x.a, S.exist)).sort((x, y) => y.n - x.n).slice(0, 4).forEach((x) => sug.push({ k: 'app', a: x.a, used: true }));
    if (sug.length) S.recents.slice(0, 2).forEach((c) => sug.push({ k: 'conv', c }));
    if (!sug.length) { box.hidden = true; S.sug = []; S.sugIdx = -1; inp.setAttribute('aria-expanded', 'false'); return; }
  } else { const m = matches(q); sug.push({ k: 'web', q }); m.apps.slice(0, 4).forEach((a) => sug.push({ k: 'app', a })); m.convs.slice(0, 3).forEach((c) => sug.push({ k: 'conv', c })); sug.push({ k: 'ask', q }); }
  S.sug = sug; if (S.sugIdx >= sug.length) S.sugIdx = -1;
  const row = (s, i) => { const on = i === S.sugIdx ? ' on' : ''; const id = 'hmOpt' + i;
    if (s.k === 'web') return `<button type="button" role="option" id="${id}" class="hm-opt${on}" data-i="${i}"><span class="ic">${icon('search')}</span><span class="tx"><b>${esc(s.q)}</b><span>Buscar en la web</span></span><kbd>Intro</kbd></button>`;
    if (s.k === 'ask') return `<button type="button" role="option" id="${id}" class="hm-opt${on}" data-i="${i}"><span class="ic">${hi('message-square-plus')}</span><span class="tx"><b>${esc(s.q)}</b><span>Iniciar una conversación con Bytgon</span></span><kbd>Ctrl Intro</kbd></button>`;
    if (s.k === 'app') return `<a role="option" id="${id}" class="hm-opt${on}" data-i="${i}" href="${esc(Apps.url(s.a))}"${s.a.ext ? ' target="_blank" rel="noopener"' : ''}><span class="ic">${hi(s.a.i)}</span><span class="tx"><b>${esc(s.a.t)}</b><span>${esc(s.used ? 'De lo que más usas' : (s.a.d || 'Abrir'))}</span></span></a>`;
    return `<a role="option" id="${id}" class="hm-opt${on}" data-i="${i}" href="/admin.html?c=${encodeURIComponent(s.c.id)}"><span class="ic">${hi('messages-square')}</span><span class="tx"><b>${esc(s.c.title)}</b><span>Conversación · ${esc(ago(s.c.updatedAt))}</span></span></a>`; };
  box.innerHTML = sug.map(row).join(''); box.hidden = false; inp.setAttribute('aria-expanded', 'true'); if (S.sugIdx >= 0) inp.setAttribute('aria-activedescendant', 'hmOpt' + S.sugIdx); else inp.removeAttribute('aria-activedescendant');
}
function runSug(s) { if (!s) return; if (s.k === 'web') return search(s.q); if (s.k === 'ask') return startChat(s.q); if (s.k === 'app') { const it = { id: s.a.id, kind: 'app', app: s.a }; countUse(it); if (s.a.ext) window.open(Apps.url(s.a), '_blank', 'noopener'); else location.href = Apps.url(s.a); return; } location.href = '/admin.html?c=' + encodeURIComponent(s.c.id); }
function search(q) { q = String(q || '').trim(); if (!q) { $('#hmQ').focus(); return; } S.sugOff = true; $('#hmSug').hidden = true; if (matchMedia('(hover: none)').matches) { try { $('#hmQ').blur(); } catch { /* sin foco */ } }   /* buscado: las sugerencias no vuelven hasta que se escriba otra cosa; en el teléfono se guarda el teclado */
  const h = '#/buscar/' + encodeURIComponent(q); if (location.hash === h) route(); else location.hash = h; }

let searchSeq = 0;
async function showResults(q) {
  const my = ++searchSeq; document.body.classList.add('searching'); $('#hmHomeView').hidden = true; const out = $('#hmResults'); out.hidden = false; const inp = $('#hmQ'); if (inp.value.trim() !== q) inp.value = q; $('#hmClear').hidden = !q;
  await loadConvs(); const m = matches(q);
  const own = [...m.apps.slice(0, 4).map((a) => `<a class="hm-chip" href="${esc(Apps.url(a))}"${a.ext ? ' target="_blank" rel="noopener"' : ''}>${hi(a.i)}<span>${esc(a.t)}</span></a>`), ...m.convs.slice(0, 3).map((c) => `<a class="hm-chip" href="/admin.html?c=${encodeURIComponent(c.id)}">${hi('messages-square')}<span>${esc(c.title)}</span></a>`)];
  const head = `<div class="hm-own"><a class="hm-chip" id="hmAskThis" href="${esc(askUrl(q))}" data-ask="${esc(q)}" style="background:var(--accent);color:var(--accent-ink)">${hi('message-square-plus')}<span>Preguntárselo a Bytgon</span></a>${own.join('')}</div>`;
  out.innerHTML = head + `<div class="hm-res-h" aria-live="polite">Buscando en la web…</div><div class="hm-skel"></div><div class="hm-skel"></div><div class="hm-skel"></div>`;
  const r = await call('/api/panel?action=search&n=10&q=' + encodeURIComponent(q)); if (my !== searchSeq) return;
  const eng = { brave: 'Brave', serper: 'Google (Serper)', tavily: 'Tavily', duckduckgo: 'DuckDuckGo', wikipedia: 'Wikipedia' }[r.provider] || '';
  if (r.ok && r.results && r.results.length) {
    out.innerHTML = head + `<div class="hm-res-h" aria-live="polite"><span><b>${r.results.length}</b> resultados de la web${eng ? ' · ' + esc(eng) : ''}</span></div>` +
      r.results.map((x) => `<a class="hm-res" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer"><div class="host">${icon('globe')}<span>${esc(x.host || '')}</span></div><h3>${esc(x.title)}</h3>${x.snippet ? `<p>${esc(x.snippet)}</p>` : ''}</a>`).join('') +
      (r.note ? `<div class="hm-note">${esc(r.note)}</div>` : (r.provider === 'duckduckgo' ? `<div class="hm-note">Resultados de DuckDuckGo. Con una clave de Brave, Serper o Tavily en <a href="/admin.html?abrir=keys">Keys de herramientas</a> la búsqueda es más completa y más rápida.</div>` : ''));
  } else {
    const why = r.offline ? 'Sin conexión con tu Bytgon.' : r._status === 404 ? 'El buscador del Inicio aún no está en marcha en este servidor (falta reiniciar Bytgon tras actualizar).' : (r.error || 'El buscador no ha respondido.');
    out.innerHTML = head + `<div class="hm-note" role="status">${esc(why)} Puedes <a href="${esc(askUrl(q))}" data-ask="${esc(q)}">preguntárselo a Bytgon</a>: él también busca en internet.</div>`;
  }
}
function showHome() { searchSeq++; document.body.classList.remove('searching'); $('#hmResults').hidden = true; $('#hmHomeView').hidden = false; }
function route() { const m = /^#\/buscar\/(.+)$/.exec(location.hash || ''); if (m) { let q = ''; try { q = decodeURIComponent(m[1]); } catch { q = m[1]; } showResults(q.slice(0, 300)); } else showHome(); }

function wireSearch() {
  const inp = $('#hmQ'), box = $('#hmSug'), clear = $('#hmClear'), formEl = $('#hmSearch');
  const repaint = debounce(paintSug, 60);
  inp.addEventListener('input', () => { clear.hidden = !inp.value; S.sugIdx = -1; S.sugOff = false; if (inp.value) S.sugAsk = false; loadConvs().then(repaint); repaint(); });
  inp.addEventListener('focus', paintSug);
  inp.addEventListener('pointerdown', () => { if (!inp.value) { S.sugAsk = true; S.sugOff = false; setTimeout(paintSug, 0); } });
  inp.addEventListener('blur', () => { S.sugAsk = false; });
  inp.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); startChat(inp.value); return; }
    if (e.key === 'ArrowDown' && !inp.value && !S.sug.length) { S.sugAsk = true; S.sugOff = false; paintSug(); if (S.sug.length) { e.preventDefault(); S.sugIdx = 0; paintSug(); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!S.sug.length) return; e.preventDefault(); const n = S.sug.length; S.sugIdx = e.key === 'ArrowDown' ? (S.sugIdx + 1) % n : (S.sugIdx <= 0 ? n - 1 : S.sugIdx - 1); paintSug(); const el = $('#hmOpt' + S.sugIdx); if (el) el.scrollIntoView({ block: 'nearest' }); return; }
    if (e.key === 'Enter' && S.sugIdx >= 0 && S.sug[S.sugIdx]) { e.preventDefault(); runSug(S.sug[S.sugIdx]); return; }
    if (e.key === 'Escape') { S.sugAsk = false; if (!box.hidden) { e.preventDefault(); box.hidden = true; S.sugIdx = -1; } else if (inp.value) { inp.value = ''; clear.hidden = true; } }
  });
  box.addEventListener('pointerdown', (e) => { if (e.target.closest('.hm-opt')) e.preventDefault(); });      /* el toque en una sugerencia no le quita el foco a la barra antes de tiempo */
  box.addEventListener('click', (e) => { const o = e.target.closest('.hm-opt'); if (!o) return; const s = S.sug[Number(o.dataset.i)]; if (!s) return; if (s.k === 'web' || s.k === 'ask') { e.preventDefault(); runSug(s); } else if (s.k === 'app') countUse({ id: s.a.id, kind: 'app' }); });
  document.addEventListener('pointerdown', (e) => { if (!formEl.contains(e.target)) { box.hidden = true; S.sugIdx = -1; } });
  formEl.addEventListener('submit', (e) => { e.preventDefault(); search(inp.value); });
  clear.addEventListener('click', () => { inp.value = ''; clear.hidden = true; box.hidden = true; inp.focus(); if (/^#\/buscar\//.test(location.hash)) history.pushState(null, '', location.pathname + location.search), showHome(); });
  $('#hmAsk').addEventListener('click', () => startChat(inp.value));
  document.addEventListener('keydown', (e) => { if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !document.querySelector('.sk-dim')) { e.preventDefault(); inp.focus(); inp.select(); } });
  window.addEventListener('hashchange', route);
}

/* ───────────────────────── arranque ───────────────────────── */
function paintTheme() { const b = $('#hmTheme'); if (b) b.innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); }
function wireChrome() {
  $('#hmTheme').addEventListener('click', () => { theme.toggle(); paintTheme(); }); theme.on(paintTheme); paintTheme();
  $('#hmEdit').addEventListener('click', () => setEditing(!S.desk.editing));
  $('#hmEbAdd').addEventListener('click', openCatalog); $('#hmEbLink').addEventListener('click', addLink); $('#hmEbReset').addEventListener('click', resetDesk); $('#hmEbDone').addEventListener('click', () => setEditing(false));
  $('#hmEbFolder').addEventListener('click', () => { addToDesk({ id: uid('f_'), kind: 'folder', t: (window.BytgonI18n ? window.BytgonI18n.t('Carpeta') : 'Carpeta'), items: [] }); toast('Carpeta creada: suelta fichas sobre ella.'); });
  const chk = $('#hmDirect'); chk.checked = S.prefs.entry === 'chat';
  chk.addEventListener('change', async () => { const v = chk.checked ? 'chat' : 'home'; S.prefs.entry = v; setEntryCookie(v); const r = S.stale ? { ok: true } : await call('/api/panel', { action: 'prefs', home: { entry: v } });
    if (!r.ok) { toast('No se ha podido guardar en el servidor; en este navegador sí queda puesto.', { kind: 'bad' }); return; }
    toast(v === 'chat' ? 'Hecho: al entrar irás directo al chat. El Inicio sigue en el menú del chat.' : 'Hecho: al entrar verás el Inicio.', { kind: 'ok', ms: 4200 }); });
  const intro = $('#hmIntro'); if (!S.prefs.intro) { intro.hidden = false; $('#hmIntroOk').addEventListener('click', () => { intro.hidden = true; S.prefs.intro = true; if (!S.stale) call('/api/panel', { action: 'prefs', home: { intro: true } }); }); }
}
export async function boot(ctx) {
  if (!Apps) { location.replace('/admin.html?chat=1'); return; }   /* sin el registro de labs no hay Inicio que pintar: al chat */
  S.token = ctx.token;
  const b = await call('/api/panel?action=boot');
  if (b._status === 401) { location.replace('/admin.html?chat=1'); return; }
  if (b.ok) { S.exist = b.exist || null; S.prefs = Object.assign({ entry: 'home', desk: null, intro: false }, b.prefs || {}); S.usage = b.usage || {}; S.recents = Array.isArray(b.recents) ? b.recents : []; S.engine = b.search || 'libre'; }
  else { S.stale = true; let e = ''; try { e = localStorage.getItem('by_home') || ''; } catch { /* sin almacén */ } S.prefs.entry = e === 'chat' ? 'chat' : 'home'; }   /* servidor sin la API (o sin conexión): el Inicio funciona igual, sin guardar */
  /* quien entró por el panel con «directo al chat» guardado en el servidor pero sin la marca en este navegador: se le lleva al chat */
  if (b.ok) { let had = ''; try { had = (document.cookie.match(/(?:^|; )by_home=(chat|home)/) || [])[1] || ''; } catch { /* sin cookies */ } setEntryCookie(S.prefs.entry); if (S.prefs.entry === 'chat' && had !== 'chat' && /[?&]de=panel\b/.test(location.search)) { location.replace('/admin.html?chat=1'); return; } }
  mountDesk(); paintDeskExtras(); paintRecents(); wireSearch(); wireChrome(); route();
  document.body.classList.add('ready');
  if (S.stale && !b.offline) toast('El Inicio aún no puede guardar tu escritorio: falta reiniciar Bytgon tras actualizar.', { ms: 6000 });
  if (b.offline) toast('Sin conexión con tu Bytgon.', { kind: 'bad' });
  const inp = $('#hmQ'); if (!('ontouchstart' in window) && !location.hash) { try { inp.focus({ preventScroll: true }); } catch { /* sin foco */ } }
}
window.BytgonHomeBoot = boot;
window.BytgonHome = { state: S, search, startChat };
