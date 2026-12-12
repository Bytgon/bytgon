// assets/studio-kit/kit.js — Bytgon Studio Kit · v197 (ESM, sin dependencias)
// Base común de los estudios (Image / Video / Music): iconos, DOM, diálogos propios (nunca prompt/alert/confirm),
// menús contextuales, paleta de comandos, registro de comandos, gestor de atajos + hoja de atajos, tooltips con atajo,
// toasts (con «Deshacer»), selector de color completo, campos numéricos con expresiones y arrastre, divisores,
// secciones plegables, gestos táctiles, tema de la casa, almacenamiento seguro y utilidades.
export const KIT_V = '2011';
export const ICONS_STUDIO = '/assets/bytgon-studio-icons.svg?v=' + KIT_V;
export const ICONS_HOUSE = '/assets/bytgon-icons.svg?v=184';
export const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || '') || /Macintosh/i.test(navigator.userAgent || '');
export const isTouch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
export const narrow = () => window.innerWidth < 760;

/* ─── utilidades ─── */
export const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
export const lerp = (a, b, t) => a + (b - a) * t;
export const round = (n, d = 2) => { const p = 10 ** d; return Math.round(n * p) / p; };
export const uid = (p = 'k') => p + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const raf = () => new Promise((r) => requestAnimationFrame(r));
export function debounce(fn, ms = 150) { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(t); d.flush = (...a) => { clearTimeout(t); fn(...a); }; return d; }
export function throttle(fn, ms = 50) { let last = 0, t, args; return (...a) => { args = a; const now = Date.now(); if (now - last >= ms) { last = now; fn(...args); } else { clearTimeout(t); t = setTimeout(() => { last = Date.now(); fn(...args); }, ms - (now - last)); } }; }
export const fmtBytes = (n) => { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'; return (n / 1073741824).toFixed(2) + ' GB'; };
export function fmtAgo(ts) { const d = (Date.now() - new Date(ts).getTime()) / 1000; if (!isFinite(d)) return ''; if (d < 45) return 'ahora'; if (d < 3600) return Math.round(d / 60) + ' min'; if (d < 86400) return Math.round(d / 3600) + ' h'; if (d < 86400 * 30) return Math.round(d / 86400) + ' d'; return new Date(ts).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }); }
export const fmtUsd = (n) => (n == null || !isFinite(n)) ? '—' : (n < 0.01 ? '<$0.01' : '$' + Number(n).toFixed(n < 1 ? 3 : 2));
export function download(data, name, type) { const url = data instanceof Blob ? URL.createObjectURL(data) : data; const a = document.createElement('a'); a.href = url; a.download = name || 'archivo'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); setTimeout(() => { a.remove(); if (data instanceof Blob) URL.revokeObjectURL(url); }, 1500); }
export const readFileAs = (file, as = 'dataURL') => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error || new Error('No se pudo leer el archivo')); if (as === 'text') r.readAsText(file); else if (as === 'buffer') r.readAsArrayBuffer(file); else r.readAsDataURL(file); });
export const loadImage = (src, cross = true) => new Promise((res, rej) => { const im = new Image(); if (cross) im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => rej(new Error('No se pudo cargar la imagen')); im.src = src; });
export async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch { try { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); return true; } catch { return false; } } }
export function dataURLtoBlob(u) { const [h, b] = u.split(','); const mime = (h.match(/data:([^;]+)/) || [])[1] || 'application/octet-stream'; const bin = atob(b); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); return new Blob([arr], { type: mime }); }
export const inInput = (el = document.activeElement) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

/* ─── almacenamiento seguro ─── */
export const store = {
  get(k, def = null) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { if (v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

/* ─── DOM ─── */
export function icon(name, cls = '') {
  // 'house:palette' → sprite de la casa; por defecto el sprite de estudio (Lucide)
  let href; if (name.startsWith('house:')) href = ICONS_HOUSE + '#bgi-' + name.slice(6); else href = ICONS_STUDIO + '#bsi-' + name;
  return `<svg class="bgi${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="${href}"/></svg>`;
}
export function el(html) { const t = document.createElement('template'); t.innerHTML = String(html).trim(); return t.content.firstElementChild; }
export function els(html) { const t = document.createElement('template'); t.innerHTML = String(html).trim(); return Array.from(t.content.children); }
export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v); else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2).toLowerCase(), v); else if (k === 'html') e.innerHTML = v; else if (k === 'dataset') Object.assign(e.dataset, v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) { if (kid == null || kid === false) continue; e.append(kid instanceof Node ? kid : document.createTextNode(String(kid))); }
  return e;
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
export function on(target, ev, fn, opts) { target.addEventListener(ev, fn, opts); return () => target.removeEventListener(ev, fn, opts); }
export function kbd(combo) { return `<kbd>${esc(describeCombo(combo))}</kbd>`; }

/* ─── tema de la casa ─── */
export const theme = {
  current() { return document.documentElement.getAttribute('data-bytheme') === 'night' ? 'night' : 'day'; },
  isNight() { return this.current() === 'night'; },
  toggle() { if (typeof window.byToggleTheme === 'function') window.byToggleTheme(); else { const n = this.isNight() ? 'day' : 'night'; document.documentElement.setAttribute('data-bytheme', n); try { document.cookie = 'by_theme=' + n + ';path=/;max-age=31536000'; localStorage.setItem('by_theme_global', n); } catch {} } },
  on(fn) { const mo = new MutationObserver(() => fn(this.current())); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bytheme'] }); return () => mo.disconnect(); },
};

/* ─── foco atrapado (diálogos) ─── */
function trapFocus(root) {
  const sel = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const h = (e) => { if (e.key !== 'Tab') return; const f = $$(sel, root).filter((x) => x.offsetParent !== null || x === document.activeElement); if (!f.length) { e.preventDefault(); return; } const i = f.indexOf(document.activeElement); if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && (i === f.length - 1 || i < 0)) { e.preventDefault(); f[0].focus(); } };
  root.addEventListener('keydown', h); return () => root.removeEventListener('keydown', h);
}

/* ─── diálogos ─── */
const dialogStack = [];
export function dialog({ title = '', sub = '', body = '', buttons = null, width = 520, cls = '', sheet = false, dismiss = true, onOpen = null, onKey = null, focus = null } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const dim = el(`<div class="sk-dim" role="presentation"></div>`);
    const box = el(`<div class="sk-dialog${sheet || narrow() ? ' sheet' : ''}${cls ? ' ' + cls : ''}" role="dialog" aria-modal="true" tabindex="-1" style="--w:${width}px"></div>`);
    if (title) box.appendChild(el(`<div class="hd"><div class="grow"><h3>${esc(title)}</h3>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>${dismiss ? `<button class="sk-ib" data-x aria-label="Cerrar">${icon('x')}</button>` : ''}</div>`));
    const bd = el(`<div class="bd"></div>`); if (body instanceof Node) bd.appendChild(body); else if (Array.isArray(body)) body.forEach((b) => bd.append(b instanceof Node ? b : el(b))); else bd.innerHTML = body; box.appendChild(bd);
    let ft = null;
    if (buttons !== false) {
      const btns = buttons || [{ label: 'Cerrar', value: null }];
      ft = el(`<div class="ft"></div>`);
      for (const b of btns) { const bt = el(`<button class="sk-btn ${b.primary ? 'primary' : ''} ${b.danger ? 'danger' : ''} ${b.left ? 'left' : ''}" type="button">${b.icon ? icon(b.icon) : ''}${esc(b.label)}</button>`); bt.onclick = async () => { if (typeof b.onClick === 'function') { const r = await b.onClick(api); if (r === false) return; } close(b.value !== undefined ? b.value : b.label); }; if (b.primary) bt.dataset.primary = '1'; ft.appendChild(bt); }
      box.appendChild(ft);
    }
    dim.appendChild(box); document.body.appendChild(dim);
    const untrap = trapFocus(box);
    let closed = false;
    const docKey = (e) => { if (e.key === 'Escape' && dismiss && dialogStack[dialogStack.length - 1] === api && !box.contains(e.target)) { e.stopPropagation(); close(null); } };
    document.addEventListener('keydown', docKey, true);
    const close = (v) => { if (closed) return; closed = true; untrap(); document.removeEventListener('keydown', docKey, true); dim.remove(); dialogStack.splice(dialogStack.indexOf(api), 1); try { prevFocus && prevFocus.focus && prevFocus.focus(); } catch {} resolve(v); };
    const api = { close, box, bd, ft, dim, setTitle(t) { const hh = $('h3', box); if (hh) hh.textContent = t; } };
    dialogStack.push(api);
    if (dismiss) { dim.addEventListener('pointerdown', (e) => { if (e.target === dim) close(null); }); const xb = $('[data-x]', box); if (xb) xb.onclick = () => close(null); }
    box.addEventListener('keydown', (e) => {
      if (onKey && onKey(e, api) === false) return;
      if (e.key === 'Escape' && dismiss) { e.stopPropagation(); close(null); }
      else if (e.key === 'Enter' && !e.shiftKey && !(e.target.tagName === 'TEXTAREA') && !(e.target.tagName === 'BUTTON' && !e.target.dataset.primary)) { const p = ft && $('[data-primary]', ft); if (p) { e.preventDefault(); p.click(); } }
    });
    requestAnimationFrame(() => { const f = focus ? $(focus, box) : ($('input,textarea,select', bd) || $('[data-primary]', box) || box); try { f.focus(); if (f.select && f.tagName === 'INPUT') f.select(); } catch {} });
    if (onOpen) onOpen(api);
  });
}
export const topDialog = () => dialogStack[dialogStack.length - 1] || null;
export async function alertDialog(text, { title = 'Aviso', ok = 'Entendido' } = {}) { return dialog({ title, body: `<div class="bigtext">${esc(text)}</div>`, buttons: [{ label: ok, value: true, primary: true }], width: 440 }); }
export async function confirm({ title = '¿Seguro?', text = '', ok = 'Aceptar', cancel = 'Cancelar', danger = false, detail = '' } = {}) {
  const v = await dialog({ title, body: `<div class="bigtext">${esc(text)}</div>${detail ? `<div class="sk-hint">${esc(detail)}</div>` : ''}`, buttons: [{ label: cancel, value: false }, { label: ok, value: true, primary: !danger, danger }], width: 440 });
  return v === true;
}
export async function prompt({ title = '', label = '', value = '', placeholder = '', ok = 'Aceptar', cancel = 'Cancelar', type = 'text', validate = null, help = '', multiline = false, width = 460 } = {}) {
  let out = null;
  const field = el(`<div class="f">${label ? `<label>${esc(label)}</label>` : ''}${multiline ? `<textarea class="sk-in" rows="4" placeholder="${esc(placeholder)}">${esc(value)}</textarea>` : `<input class="sk-in" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}">`}${help ? `<div class="help">${esc(help)}</div>` : ''}<div class="err"></div></div>`);
  const inp = $('input,textarea', field), err = $('.err', field);
  const v = await dialog({ title, body: field, width, buttons: [{ label: cancel, value: null }, { label: ok, value: true, primary: true, onClick() { const val = inp.value; if (validate) { const m = validate(val); if (m) { err.textContent = m; inp.focus(); return false; } } out = val; return true; } }] });
  return v === true ? out : null;
}
/** Formulario genérico: fields:[{key,label,type:text|number|select|check|color|textarea|range|seg,value,options:[{v,l}],min,max,step,help,placeholder}] */
export async function form({ title = '', sub = '', fields = [], ok = 'Aceptar', cancel = 'Cancelar', width = 520, validate = null, extra = '' } = {}) {
  const body = el(`<div class="col" style="gap:12px"></div>`); const refs = {};
  for (const f of fields) {
    const w = el(`<div class="f"></div>`); if (f.label && f.type !== 'check') w.appendChild(el(`<label>${esc(f.label)}</label>`));
    let input;
    if (f.type === 'select') { input = el(`<select class="sk-in"></select>`); for (const o of f.options || []) { const opt = document.createElement('option'); opt.value = o.v ?? o; opt.textContent = o.l ?? o; if (String(opt.value) === String(f.value)) opt.selected = true; input.appendChild(opt); } }
    else if (f.type === 'check') { input = el(`<label class="sk-check"><input type="checkbox" ${f.value ? 'checked' : ''}> <span>${esc(f.label || '')}</span></label>`); }
    else if (f.type === 'textarea') { input = el(`<textarea class="sk-in" rows="${f.rows || 4}" placeholder="${esc(f.placeholder || '')}">${esc(f.value ?? '')}</textarea>`); }
    else if (f.type === 'seg') { input = el(`<div class="sk-seg block" data-v="${esc(f.value ?? '')}"></div>`); for (const o of f.options || []) { const b = el(`<button type="button" class="${String(o.v ?? o) === String(f.value) ? 'on' : ''}">${esc(o.l ?? o)}</button>`); b.onclick = () => { $$('button', input).forEach((x) => x.classList.remove('on')); b.classList.add('on'); input.dataset.v = String(o.v ?? o); input.dispatchEvent(new Event('change')); }; input.appendChild(b); } }
    else if (f.type === 'range') { input = el(`<div class="row"><input class="sk-range" type="range" min="${f.min ?? 0}" max="${f.max ?? 100}" step="${f.step ?? 1}" value="${f.value ?? 0}"><span class="num small" style="min-width:36px;text-align:right">${esc(f.value ?? 0)}</span></div>`); $('input', input).oninput = (e) => { $('span', input).textContent = e.target.value; }; }
    else if (f.type === 'html') { input = el(`<div>${f.html || ''}</div>`); }
    else { input = el(`<input class="sk-in" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} ${f.step != null ? `step="${f.step}"` : ''}>`); }
    w.appendChild(input); if (f.help) w.appendChild(el(`<div class="help">${esc(f.help)}</div>`)); body.appendChild(w); refs[f.key] = { f, input };
  }
  if (extra) body.appendChild(extra instanceof Node ? extra : el(extra));
  const err = el(`<div class="err"></div>`); body.appendChild(err);
  const read = () => { const o = {}; for (const [k, { f, input }] of Object.entries(refs)) { if (f.type === 'check') o[k] = $('input', input).checked; else if (f.type === 'seg') o[k] = input.dataset.v; else if (f.type === 'range') o[k] = Number($('input', input).value); else if (f.type === 'number') o[k] = input.value === '' ? null : Number(input.value); else if (f.type === 'html') continue; else o[k] = input.value; } return o; };
  let out = null;
  const v = await dialog({ title, sub, body, width, buttons: [{ label: cancel, value: null }, { label: ok, value: true, primary: true, onClick() { const o = read(); if (validate) { const m = validate(o); if (m) { err.textContent = m; return false; } } out = o; return true; } }] });
  return v === true ? out : null;
}

/* ─── toasts ─── */
let toastHost = null;
function toastRoot() { if (!toastHost || !toastHost.isConnected) { toastHost = el(`<div class="sk-toasts" aria-live="polite"></div>`); document.body.appendChild(toastHost); } return toastHost; }
export function toast(text, { kind = 'info', ms = 3200, action = null, icon: ic = null, sticky = false } = {}) {
  const root = toastRoot(); const icons = { ok: 'circle-check', bad: 'circle-alert', warn: 'triangle-alert', info: 'info' };
  const t = el(`<div class="sk-toast ${kind}" role="status" style="--ms:${ms}ms">${icon(ic || icons[kind] || 'info')}<div class="tx">${esc(text)}</div>${action ? `<button class="act" type="button">${esc(action.label)}</button>` : ''}<button class="x" aria-label="Cerrar">${icon('x')}</button>${action && !sticky ? '<div class="bar"><i></i></div>' : ''}</div>`);
  let done = false; const close = () => { if (done) return; done = true; t.remove(); };
  $('.x', t).onclick = close;
  if (action) $('.act', t).onclick = async () => { close(); try { await action.run(); } catch (e) { toast(String(e.message || e), { kind: 'bad' }); } };
  root.appendChild(t); while (root.children.length > 4) root.firstElementChild.remove();
  if (!sticky) setTimeout(close, ms);
  return { close, el: t };
}
export const undoToast = (text, undo, ms = 8000) => toast(text, { kind: 'ok', ms, action: { label: 'Deshacer', run: undo } });

/* ─── menús (contextual y anclado) ─── */
let openMenus = [];
export function closeMenus() { for (const m of openMenus.splice(0)) m.remove(); }
/** items: {label, icon, key(combo), run, disabled, checked, danger, sep:true, title:true, children:[...], sub:'texto'} */
export function menu(items, { x = 0, y = 0, anchor = null, align = 'start', parent = null, onClose = null } = {}) {
  if (!parent) closeMenus();
  return new Promise((resolve) => {
    const m = el(`<div class="sk-menu" role="menu" tabindex="-1"></div>`);
    let resolved = false; const finish = (v) => { if (resolved) return; resolved = true; if (!parent) { closeMenus(); document.removeEventListener('pointerdown', outside, true); window.removeEventListener('resize', closeAll); window.removeEventListener('blur', closeAll); document.removeEventListener('keydown', keys, true); } else { m.remove(); openMenus.splice(openMenus.indexOf(m), 1); } onClose && onClose(v); resolve(v); };
    const closeAll = () => finish(null);
    const outside = (e) => { if (!openMenus.some((mm) => mm.contains(e.target))) finish(null); };
    const focusables = [];
    for (const it of items) {
      if (!it) continue;
      if (it.sep) { m.appendChild(el(`<div class="sep"></div>`)); continue; }
      if (it.title) { m.appendChild(el(`<div class="ttl">${esc(it.title === true ? it.label : it.title)}</div>`)); continue; }
      const row = el(`<button class="it ${it.disabled ? 'dis' : ''} ${it.danger ? 'danger' : ''}" type="button" role="menuitem" ${it.disabled ? 'aria-disabled="true"' : ''}>${it.checked !== undefined ? `<span class="chk">${it.checked ? icon('check') : ''}</span>` : (it.icon ? icon(it.icon) : '<span class="chk"></span>')}<span class="lbl">${esc(it.label)}</span>${it.sub ? `<span class="sub small">${esc(it.sub)}</span>` : ''}${it.key ? `<span class="key">${esc(describeCombo(it.key))}</span>` : ''}${it.children ? `<span class="sub">${icon('chevron-right')}</span>` : ''}</button>`);
      if (!it.disabled) {
        if (it.children) { let sub = null; const openSub = () => { if (sub) return; const r = row.getBoundingClientRect(); sub = menu(it.children, { x: r.right + 2, y: r.top - 6, parent: m, onClose: (v) => { sub = null; if (v !== null && v !== undefined) finish(v); } }); }; row.addEventListener('pointerenter', openSub); row.addEventListener('click', openSub); }
        else row.addEventListener('click', async (e) => { e.stopPropagation(); finish(it); try { it.run && (await it.run(e)); } catch (err) { toast(String(err.message || err), { kind: 'bad' }); } });
        focusables.push(row);
      }
      m.appendChild(row);
    }
    document.body.appendChild(m); openMenus.push(m);
    // posición dentro del viewport
    const r = m.getBoundingClientRect(); const vw = window.innerWidth, vh = window.innerHeight;
    if (anchor) { const a = anchor.getBoundingClientRect(); x = align === 'end' ? a.right - r.width : a.left; y = a.bottom + 4; if (y + r.height > vh - 8) y = Math.max(8, a.top - r.height - 4); }
    if (x + r.width > vw - 8) x = Math.max(8, vw - r.width - 8); if (y + r.height > vh - 8) y = Math.max(8, vh - r.height - 8);
    m.style.left = x + 'px'; m.style.top = y + 'px';
    let fi = -1; const setF = (i) => { focusables.forEach((f) => f.classList.remove('focus')); fi = (i + focusables.length) % focusables.length; const f = focusables[fi]; if (f) { f.classList.add('focus'); f.focus(); } };
    const keys = (e) => { if (openMenus[openMenus.length - 1] !== m) return; if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } else if (e.key === 'ArrowDown') { e.preventDefault(); setF(fi + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); setF(fi - 1); } else if (e.key === 'Enter' || e.key === ' ') { if (fi >= 0) { e.preventDefault(); focusables[fi].click(); } } else if (e.key === 'ArrowLeft' && parent) { e.preventDefault(); finish(null); } else if (e.key === 'ArrowRight' && fi >= 0) { focusables[fi].dispatchEvent(new Event('pointerenter')); } };
    if (!parent) { setTimeout(() => { document.addEventListener('pointerdown', outside, true); window.addEventListener('resize', closeAll); window.addEventListener('blur', closeAll); document.addEventListener('keydown', keys, true); }, 0); m.focus(); } else { document.addEventListener('keydown', keys, true); m.addEventListener('pointerleave', () => {}, { once: true }); }
  });
}
export function contextMenu(e, items) { e.preventDefault(); e.stopPropagation(); return menu(items, { x: e.clientX, y: e.clientY }); }

/* ─── atajos ─── */
const KEYNAMES = { ' ': 'space', spacebar: 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right', escape: 'esc', delete: 'del', backspace: 'backspace', enter: 'enter', tab: 'tab', '+': 'plus', '=': 'equal', '-': 'minus', ',': 'comma', '.': 'period', '/': 'slash', '[': 'bracketleft', ']': 'bracketright', '?': 'question', '\\': 'backslash', '`': 'backquote', ';': 'semicolon', "'": 'quote', '<': 'less', '>': 'greater' };
const PRETTY = isMac
  ? { mod: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘', space: 'Espacio', up: '↑', down: '↓', left: '←', right: '→', esc: 'Esc', del: '⌫', backspace: '⌫', enter: '↩', tab: '⇥', plus: '+', equal: '=', minus: '-', comma: ',', period: '.', slash: '/', bracketleft: '[', bracketright: ']', question: '?', backquote: '`', less: '<', greater: '>' }
  : { mod: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Win', space: 'Espacio', up: '↑', down: '↓', left: '←', right: '→', esc: 'Esc', del: 'Supr', backspace: 'Retroceso', enter: 'Intro', tab: 'Tab', plus: '+', equal: '=', minus: '-', comma: ',', period: '.', slash: '/', bracketleft: '[', bracketright: ']', question: '?', backquote: '`', less: '<', greater: '>' };
export function parseCombo(combo) { const parts = String(combo).toLowerCase().split('+').map((s) => s.trim()).filter(Boolean); const o = { mod: false, ctrl: false, alt: false, shift: false, meta: false, key: '' }; for (const p of parts) { if (p in o && p !== 'key') o[p] = true; else o.key = KEYNAMES[p] || p; } return o; }
export function describeCombo(combo) { if (!combo) return ''; const c = parseCombo(combo); const seq = []; if (c.mod) seq.push(PRETTY.mod); if (c.ctrl) seq.push(PRETTY.ctrl); if (c.alt) seq.push(PRETTY.alt); if (c.shift) seq.push(PRETTY.shift); if (c.meta && !c.mod) seq.push(PRETTY.meta); seq.push(PRETTY[c.key] || (c.key.length === 1 ? c.key.toUpperCase() : c.key.charAt(0).toUpperCase() + c.key.slice(1))); return seq.join(isMac ? '' : '+'); }
export function eventKey(e) { const k = String(e.key || '').toLowerCase(); let key = KEYNAMES[k] || k; if (/^digit\d$/.test(String(e.code || '').toLowerCase())) key = e.code.slice(5); if (/^key[a-z]$/i.test(String(e.code || '')) && /[^a-z0-9]/.test(key)) key = e.code.slice(3).toLowerCase(); return key; }
export class Shortcuts {
  constructor({ target = window, when = null } = {}) { this.binds = []; this.when = when; this.enabled = true; this.target = target; this.repeatOk = new Set(['up', 'down', 'left', 'right', 'bracketleft', 'bracketright', 'equal', 'minus', 'plus', 'z', 'y']); this._h = (e) => this.handle(e); target.addEventListener('keydown', this._h); }
  destroy() { this.target.removeEventListener('keydown', this._h); }
  /** bind('mod+shift+z', fn, {desc, group, allowInInput, when, id, preventRepeat}) ; combos múltiples separados por coma */
  bind(combos, fn, opts = {}) { for (const c of String(combos).split(',')) { const combo = c.trim(); if (!combo) continue; this.binds.push({ combo, parsed: parseCombo(combo), fn, priority: 0, ...opts }); } this.binds.sort((a, b) => (b.priority || 0) - (a.priority || 0)); return this; }
  unbind(id) { this.binds = this.binds.filter((b) => b.id !== id); }
  matches(b, e) { const p = b.parsed; const key = eventKey(e); if (p.key !== key) return false; const mod = isMac ? e.metaKey : e.ctrlKey; if (p.mod !== !!mod) return false; if (!p.mod && !p.ctrl && !p.meta) { if (e.ctrlKey || e.metaKey) return false; } else { if (p.ctrl && !e.ctrlKey) return false; if (p.meta && !e.metaKey) return false; } if (p.alt !== !!e.altKey) return false; if (p.shift !== !!e.shiftKey) return false; return true; }
  handle(e) {
    if (!this.enabled || e.defaultPrevented) return; if (dialogStack.length || openMenus.length) return;
    const typing = inInput(e.target);
    for (const b of this.binds) {
      if (!this.matches(b, e)) continue; if (typing && !b.allowInInput) continue; if (this.when && !this.when(e, b)) continue; if (b.when && !b.when(e)) continue; if (e.repeat && !(b.repeat || this.repeatOk.has(b.parsed.key))) { e.preventDefault(); return; }
      e.preventDefault(); e.stopPropagation(); try { b.fn(e); } catch (err) { console.error('[kit] atajo', b.combo, err); toast(String(err.message || err), { kind: 'bad' }); } return;
    }
  }
  list() { const g = {}; for (const b of this.binds) { if (!b.desc) continue; const k = b.group || 'General'; (g[k] ||= []); const prev = g[k].find((x) => x.desc === b.desc); if (prev) prev.combos.push(b.combo); else g[k].push({ desc: b.desc, combos: [b.combo] }); } return g; }
  sheet(extraGroups = {}) {
    const g = { ...this.list(), ...extraGroups }; const body = el(`<div class="sk-grid2" style="gap:14px 22px"></div>`);
    for (const [name, rows] of Object.entries(g)) { const col = el(`<div><div class="lbl" style="font-size:10.5px;letter-spacing:.8px;text-transform:uppercase;color:var(--dim);font-weight:700;margin-bottom:6px">${esc(name)}</div></div>`); for (const r of rows) col.appendChild(el(`<div class="row between" style="padding:3px 0;gap:12px"><span class="small">${esc(r.desc)}</span><span class="nowrap">${r.combos.map((c) => `<kbd>${esc(describeCombo(c))}</kbd>`).join(' ')}</span></div>`)); body.appendChild(col); }
    return dialog({ title: 'Atajos de teclado', sub: isMac ? '⌘ = Comando · ⌥ = Opción · ⇧ = Mayúsculas' : 'Ctrl, Alt y Shift; Espacio = mano temporal', body, width: 820 });
  }
}

/* ─── registro de comandos + paleta ─── */
export class Commands {
  constructor({ storeKey = 'sk_cmd_recent' } = {}) { this.map = new Map(); this.storeKey = storeKey; }
  /** add({id,title,desc,icon,key,group,run,when,hidden}) */
  add(c) { if (Array.isArray(c)) { c.forEach((x) => this.add(x)); return this; } this.map.set(c.id, c); return this; }
  get(id) { return this.map.get(id); }
  enabled(c) { try { return !c.when || !!c.when(); } catch { return false; } }
  async run(id, ...a) { const c = this.map.get(id); if (!c) throw new Error('Comando desconocido: ' + id); if (!this.enabled(c)) return false; const rec = store.get(this.storeKey, []); store.set(this.storeKey, [id, ...rec.filter((x) => x !== id)].slice(0, 12)); return c.run(...a); }
  all() { return Array.from(this.map.values()).filter((c) => !c.hidden); }
  menuItem(id, extra = {}) { const c = this.map.get(id); if (!c) return null; return { label: c.title, icon: c.icon, key: c.key, disabled: !this.enabled(c), run: () => this.run(id), ...extra }; }
  palette() {
    const cmds = this.all(); const recent = store.get(this.storeKey, []);
    const body = el(`<div></div>`); const q = el(`<div class="q">${icon('search')}<input type="text" placeholder="Escribe un comando o una herramienta…" autocomplete="off" spellcheck="false"><kbd>Esc</kbd></div>`); const list = el(`<div class="list" role="listbox"></div>`); const hint = el(`<div class="hint"><span><kbd>↑</kbd><kbd>↓</kbd> moverse</span><span><kbd>↩</kbd> ejecutar</span><span>Busca por nombre, grupo o atajo</span></div>`);
    body.append(q, list, hint); const inp = $('input', q); let rows = [], sel = 0, api = null;
    const I18 = window.BytgonI18n, EN = !!(I18 && I18.lang === 'en'), T = (x) => (EN && x ? I18.t(x) : (x || ''));   /* v255 · se busca y se resalta sobre el texto que se VE */
    const score = (c, s) => { if (!s) return recent.includes(c.id) ? 50 - recent.indexOf(c.id) : 1; const t = ((EN ? T(c.title) + ' ' + T(c.desc) + ' ' + T(c.group) + ' ' : '') + c.title + ' ' + (c.desc || '') + ' ' + (c.group || '') + ' ' + describeCombo(c.key || '')).toLowerCase(); const words = s.toLowerCase().split(/\s+/).filter(Boolean); let sc = 0; for (const w of words) { const i = t.indexOf(w); if (i < 0) { let j = 0, k = 0; while (j < t.length && k < w.length) { if (t[j] === w[k]) k++; j++; } if (k < w.length) return 0; sc += 1; } else sc += (T(c.title).toLowerCase().startsWith(w) || c.title.toLowerCase().startsWith(w)) ? 20 : (i < T(c.title).length ? 10 : 4); } return sc; };   /* v255 */
    const mark = (title, s) => { if (!s) return esc(title); const i = title.toLowerCase().indexOf(s.toLowerCase().split(/\s+/)[0]); if (i < 0) return esc(title); const w = s.split(/\s+/)[0]; return esc(title.slice(0, i)) + '<b>' + esc(title.slice(i, i + w.length)) + '</b>' + esc(title.slice(i + w.length)); };
    const render = () => { const s = inp.value.trim(); rows = cmds.map((c) => ({ c, s: score(c, s) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 40).map((x) => x.c); sel = 0; list.innerHTML = ''; if (!rows.length) { list.appendChild(el(`<div class="sk-empty">Nada coincide con «${esc(s)}»</div>`)); return; } rows.forEach((c, i) => { const en = this.enabled(c); const r = el(`<div class="it ${i === sel ? 'on' : ''}" role="option" style="${en ? '' : 'opacity:.45'}">${icon(c.icon || 'command')}<div class="t"><div${EN ? ' data-i18n="no"' : ''}>${mark(T(c.title), s)}</div>${c.desc ? `<div class="d">${esc(c.desc)}</div>` : ''}</div>${c.group ? `<span class="g">${esc(c.group)}</span>` : ''}${c.key ? `<kbd>${esc(describeCombo(c.key))}</kbd>` : ''}</div>`); r.onclick = () => pick(c); r.onpointermove = () => { if (sel !== i) { sel = i; $$('.it', list).forEach((x, j) => x.classList.toggle('on', j === sel)); } }; list.appendChild(r); }); };
    const pick = (c) => { if (!c) return; api && api.close(c.id); setTimeout(() => this.run(c.id).catch((e) => toast(String(e.message || e), { kind: 'bad' })), 10); };
    inp.oninput = render;
    const p = dialog({ body, buttons: false, cls: 'sk-palette', width: 620, dismiss: true, onOpen: (a) => { api = a; render(); }, onKey: (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = clamp(sel + (e.key === 'ArrowDown' ? 1 : -1), 0, Math.max(0, rows.length - 1)); $$('.it', list).forEach((x, j) => x.classList.toggle('on', j === sel)); const cur = $$('.it', list)[sel]; cur && cur.scrollIntoView({ block: 'nearest' }); return false; } if (e.key === 'Enter') { e.preventDefault(); pick(rows[sel]); return false; } return true; } });
    return p;
  }
}

/* ─── tooltips delegados: [data-tip="texto"] [data-key="mod+z"] ─── */
let tipEl = null, tipTimer = 0, tipTarget = null;
function hideTip() { clearTimeout(tipTimer); if (tipEl) { tipEl.remove(); tipEl = null; } tipTarget = null; }
function showTip(t) { hideTip(); const text = t.getAttribute('data-tip') || t.getAttribute('aria-label') || ''; if (!text) return; const key = t.getAttribute('data-key'); const desc = t.getAttribute('data-tip-desc'); tipEl = el(`<div class="sk-tip" role="tooltip"><span>${esc(text)}</span>${desc ? `<span class="d">${esc(desc)}</span>` : ''}${key ? `<kbd>${esc(describeCombo(key))}</kbd>` : ''}</div>`); document.body.appendChild(tipEl); const r = t.getBoundingClientRect(), tr = tipEl.getBoundingClientRect(); const side = t.getAttribute('data-tip-side') || (r.left < 80 ? 'right' : r.right > window.innerWidth - 80 ? 'left' : 'bottom'); let x, y; if (side === 'right') { x = r.right + 8; y = r.top + r.height / 2 - tr.height / 2; } else if (side === 'left') { x = r.left - tr.width - 8; y = r.top + r.height / 2 - tr.height / 2; } else if (side === 'top') { x = r.left + r.width / 2 - tr.width / 2; y = r.top - tr.height - 8; } else { x = r.left + r.width / 2 - tr.width / 2; y = r.bottom + 8; } x = clamp(x, 6, window.innerWidth - tr.width - 6); y = clamp(y, 6, window.innerHeight - tr.height - 6); tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px'; tipTarget = t; }
export function installTooltips(root = document) {
  root.addEventListener('pointerover', (e) => { const t = e.target.closest && e.target.closest('[data-tip],[aria-label][data-tipauto]'); if (!t || t === tipTarget) return; if (isTouch && e.pointerType === 'touch') return; clearTimeout(tipTimer); tipTimer = setTimeout(() => showTip(t), 480); });
  root.addEventListener('pointerout', (e) => { const t = e.target.closest && e.target.closest('[data-tip],[aria-label][data-tipauto]'); if (t && (!e.relatedTarget || !t.contains(e.relatedTarget))) hideTip(); });
  root.addEventListener('pointerdown', hideTip, true); root.addEventListener('keydown', hideTip, true); window.addEventListener('scroll', hideTip, true);
}

/* ─── color ─── */
const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', cyan: '#00ffff', magenta: '#ff00ff', gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', brown: '#a52a2a', transparent: 'rgba(0,0,0,0)', none: 'rgba(0,0,0,0)' };
export function parseColor(s) {
  if (s && typeof s === 'object' && 'r' in s) return { r: s.r, g: s.g, b: s.b, a: s.a ?? 1 };
  s = String(s || '').trim().toLowerCase(); if (!s) return null; if (NAMED[s]) s = NAMED[s];
  let m;
  if ((m = s.match(/^#([0-9a-f]{3,8})$/))) { let hx = m[1]; if (hx.length === 3 || hx.length === 4) hx = hx.split('').map((c) => c + c).join(''); const n = parseInt(hx.slice(0, 6), 16); return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: hx.length === 8 ? parseInt(hx.slice(6, 8), 16) / 255 : 1 }; }
  if ((m = s.match(/^rgba?\(([^)]+)\)$/))) { const p = m[1].split(/[\s,\/]+/).filter(Boolean).map((x) => x.endsWith('%') ? parseFloat(x) * 2.55 : parseFloat(x)); return { r: clamp(Math.round(p[0] || 0), 0, 255), g: clamp(Math.round(p[1] || 0), 0, 255), b: clamp(Math.round(p[2] || 0), 0, 255), a: p[3] == null ? 1 : clamp(p[3] > 1 ? p[3] / 100 : p[3], 0, 1) }; }
  if ((m = s.match(/^hsla?\(([^)]+)\)$/))) { const p = m[1].split(/[\s,\/]+/).filter(Boolean); const hh = parseFloat(p[0]) || 0, ss = parseFloat(p[1]) / 100, l = parseFloat(p[2]) / 100; const { r, g, b } = hslToRgb(hh, ss, l); return { r, g, b, a: p[3] == null ? 1 : clamp(parseFloat(p[3]) > 1 ? parseFloat(p[3]) / 100 : parseFloat(p[3]), 0, 1) }; }
  return null;
}
const h2 = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
export function toHex(c, withAlpha = 'auto') { const o = typeof c === 'string' ? parseColor(c) : c; if (!o) return ''; const base = '#' + h2(o.r) + h2(o.g) + h2(o.b); if (withAlpha === true || (withAlpha === 'auto' && (o.a ?? 1) < 1)) return base + h2((o.a ?? 1) * 255); return base; }
export function toCss(c) { const o = typeof c === 'string' ? parseColor(c) : c; if (!o) return 'transparent'; return (o.a ?? 1) >= 1 ? toHex(o, false) : `rgba(${Math.round(o.r)},${Math.round(o.g)},${Math.round(o.b)},${round(o.a, 3)})`; }
export function rgbToHsv(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let hh = 0; if (d) { if (mx === r) hh = ((g - b) / d) % 6; else if (mx === g) hh = (b - r) / d + 2; else hh = (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; } return { h: hh, s: mx ? d / mx : 0, v: mx }; }
export function hsvToRgb(hh, s, v) { const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c; let r = 0, g = 0, b = 0; const k = Math.floor(((hh % 360) + 360) % 360 / 60); [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k].forEach((val, i) => { if (i === 0) r = val; else if (i === 1) g = val; else b = val; }); return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) }; }
export function rgbToHsl(r, g, b) { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let hh = 0, s = 0; const l = (mx + mn) / 2; const d = mx - mn; if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); if (mx === r) hh = ((g - b) / d + (g < b ? 6 : 0)); else if (mx === g) hh = (b - r) / d + 2; else hh = (r - g) / d + 4; hh *= 60; } return { h: hh, s, l }; }
export function hslToRgb(hh, s, l) { hh = ((hh % 360) + 360) % 360; const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = l - c / 2; const k = Math.floor(hh / 60); const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][k]; return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) }; }
export function luminance(c) { const o = typeof c === 'string' ? parseColor(c) : c; if (!o) return 1; const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(o.r) + 0.7152 * f(o.g) + 0.0722 * f(o.b); }
export const contrastInk = (bg) => luminance(bg) > 0.45 ? '#0c0d0d' : '#ffffff';
export function colorDistance(a, b) { const A = parseColor(a), B = parseColor(b); if (!A || !B) return 1e9; return Math.sqrt((A.r - B.r) ** 2 + (A.g - B.g) ** 2 + (A.b - B.b) ** 2); }
const RECENT_KEY = 'sk_colors_recent';
export const recentColors = { get() { return store.get(RECENT_KEY, []); }, push(c) { const hex = toHex(c); if (!hex) return; const list = [hex, ...this.get().filter((x) => colorDistance(x, hex) > 6)].slice(0, 16); store.set(RECENT_KEY, list); return list; } };
export const PALETTE_BASE = ['#000000', '#ffffff', '#0c0d0d', '#5a6170', '#9ca3af', '#e5e7eb', '#0c36ad', '#2a78d6', '#27d3f5', '#1baf7a', '#0ca30c', '#ffda40', '#eda100', '#eb6834', '#d03b3b', '#e87ba4', '#6250d6', '#a78bfa', '#7c3aed', '#14b8a6', '#f97316', '#ef4444', '#f59e0b', '#84cc16'];

/** Selector de color completo. opts: {value, onChange(css), onCommit(css), allowNone, docColors:[], eyedropper(fn→Promise<css>), compact} */
export class ColorPicker {
  constructor(opts = {}) {
    this.o = opts; this.hsv = { h: 0, s: 1, v: 1 }; this.a = 1; this.mode = store.get('sk_color_mode', 'hex'); this.none = false;
    this.el = el(`<div class="sk-color"><div class="sv"><div class="k"></div></div><div class="sl hue"><div class="k"></div></div><div class="sl alpha"><div class="k"></div></div><div class="ins"><div class="sk-seg"><button data-m="hex">HEX</button><button data-m="rgb">RGB</button><button data-m="hsl">HSL</button></div><div class="vals"></div></div><div class="prev"><div class="sq"></div><div class="grow small mono hexout"></div>${opts.eyedropper !== false ? `<button class="sk-ib" data-eye data-tip="Cuentagotas (I)">${icon('pipette')}</button>` : ''}${opts.allowNone ? `<button class="sk-ib" data-none data-tip="Sin color">${icon('ban')}</button>` : ''}</div><div class="lbl"><span>Recientes</span></div><div class="sw recent"></div>${opts.docColors && opts.docColors.length ? `<div class="lbl"><span>Del documento</span></div><div class="sw doc"></div>` : ''}<div class="lbl"><span>Paleta</span></div><div class="sw base"></div></div>`);
    this.sv = $('.sv', this.el); this.hue = $('.hue', this.el); this.al = $('.alpha', this.el); this.vals = $('.vals', this.el);
    this.set(opts.value || '#0c36ad', true);
    const drag = (zone, fn) => { let active = false; const mv = (e) => { if (!active) return; const r = zone.getBoundingClientRect(); fn(clamp((e.clientX - r.left) / r.width, 0, 1), clamp((e.clientY - r.top) / r.height, 0, 1)); }; zone.addEventListener('pointerdown', (e) => { active = true; zone.setPointerCapture(e.pointerId); mv(e); e.preventDefault(); }); zone.addEventListener('pointermove', mv); const up = () => { if (!active) return; active = false; this.commit(); }; zone.addEventListener('pointerup', up); zone.addEventListener('pointercancel', up); };
    drag(this.sv, (x, y) => { this.hsv.s = x; this.hsv.v = 1 - y; this.none = false; this.render(); this.change(); });
    drag(this.hue, (x) => { this.hsv.h = x * 360; this.none = false; this.render(); this.change(); });
    drag(this.al, (x) => { this.a = round(x, 3); this.none = false; this.render(); this.change(); });
    $$('.sk-seg button', this.el).forEach((b) => { b.onclick = () => { this.mode = b.dataset.m; store.set('sk_color_mode', this.mode); this.render(); }; });
    const eye = $('[data-eye]', this.el); if (eye) eye.onclick = async () => { try { let css = null; if (typeof opts.eyedropper === 'function') css = await opts.eyedropper(); else if (window.EyeDropper) { const r = await new window.EyeDropper().open(); css = r.sRGBHex; } if (css) { this.set(css); this.change(); this.commit(); } } catch {} };
    const nb = $('[data-none]', this.el); if (nb) nb.onclick = () => { this.none = true; this.render(); this.change(); this.commit(); };
    this.renderSwatches();
  }
  renderSwatches() {
    const fill = (box, colors) => { if (!box) return; box.innerHTML = ''; for (const c of colors) { const b = el(`<button type="button" style="--c:${esc(toCss(c))}" data-tip="${esc(toHex(c))}"></button>`); if (parseColor(c)?.a === 0) b.classList.add('tr'); b.onclick = () => { this.set(c); this.change(); this.commit(); }; box.appendChild(b); } };
    fill($('.sw.recent', this.el), recentColors.get().length ? recentColors.get() : PALETTE_BASE.slice(0, 8)); fill($('.sw.doc', this.el), (this.o.docColors || []).slice(0, 24)); fill($('.sw.base', this.el), PALETTE_BASE);
  }
  css() { if (this.none) return null; const { r, g, b } = hsvToRgb(this.hsv.h, this.hsv.s, this.hsv.v); return toCss({ r, g, b, a: this.a }); }
  set(css, silent = false) { if (css == null || css === 'none' || css === '') { this.none = true; this.render(); return; } const c = parseColor(css); if (!c) return; this.none = false; const hsv = rgbToHsv(c.r, c.g, c.b); if (hsv.s > 0 || hsv.v > 0) this.hsv.h = hsv.s === 0 ? this.hsv.h : hsv.h; this.hsv.s = hsv.s; this.hsv.v = hsv.v; this.a = c.a ?? 1; this.render(); if (!silent) this.change(); }
  change() { this.o.onChange && this.o.onChange(this.css()); }
  commit() { const c = this.css(); if (c) recentColors.push(c); this.renderSwatches(); this.o.onCommit && this.o.onCommit(c); }
  render() {
    const { h: hh, s, v } = this.hsv; const { r, g, b } = hsvToRgb(hh, s, v); const css = this.none ? 'transparent' : toCss({ r, g, b, a: this.a });
    this.el.style.setProperty('--h', hh.toFixed(1)); $('.sv .k', this.el).style.left = (s * 100) + '%'; $('.sv .k', this.el).style.top = ((1 - v) * 100) + '%';
    $('.hue .k', this.el).style.left = (hh / 360 * 100) + '%'; $('.hue .k', this.el).style.setProperty('--c', `hsl(${hh} 100% 50%)`); $('.alpha .k', this.el).style.left = (this.a * 100) + '%'; $('.alpha .k', this.el).style.setProperty('--c', css);
    $('.prev .sq', this.el).style.setProperty('--c', css); $('.hexout', this.el).textContent = this.none ? 'Sin color' : toHex({ r, g, b, a: this.a });
    $$('.sk-seg button', this.el).forEach((x) => x.classList.toggle('on', x.dataset.m === this.mode));
    const mk = (label, val, min, max, apply) => { const f = el(`<div class="sk-num" data-tip="${label}"><input type="text" value="${esc(val)}" aria-label="${label}"></div>`); const inp = $('input', f); inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const n = parseFloat(inp.value) || 0; inp.value = String(clamp(n + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), min, max)); apply(inp.value); this.change(); } }; inp.onchange = () => { apply(inp.value); this.change(); this.commit(); }; return f; };
    this.vals.innerHTML = '';
    if (this.mode === 'hex') { this.vals.appendChild(mk('HEX', this.none ? '' : toHex({ r, g, b, a: this.a }), 0, 0, (v2) => { const c = parseColor(v2.startsWith('#') ? v2 : '#' + v2); if (c) this.set(c, true); })); }
    else if (this.mode === 'rgb') { const setc = (i) => (v2) => { const cur = hsvToRgb(this.hsv.h, this.hsv.s, this.hsv.v); const arr = [cur.r, cur.g, cur.b]; arr[i] = clamp(Math.round(parseFloat(v2) || 0), 0, 255); this.set({ r: arr[0], g: arr[1], b: arr[2], a: this.a }, true); }; this.vals.append(mk('R', r, 0, 255, setc(0)), mk('G', g, 0, 255, setc(1)), mk('B', b, 0, 255, setc(2)), mk('A', Math.round(this.a * 100), 0, 100, (v2) => { this.a = clamp((parseFloat(v2) || 0) / 100, 0, 1); this.render(); })); }
    else { const hsl = rgbToHsl(r, g, b); const seth = (i) => (v2) => { const cur = rgbToHsl(r, g, b); const arr = [cur.h, cur.s * 100, cur.l * 100]; arr[i] = parseFloat(v2) || 0; const rgb = hslToRgb(arr[0], clamp(arr[1], 0, 100) / 100, clamp(arr[2], 0, 100) / 100); this.set({ ...rgb, a: this.a }, true); if (arr[1] === 0) this.hsv.h = arr[0]; }; this.vals.append(mk('H', Math.round(hsl.h), 0, 360, seth(0)), mk('S', Math.round(hsl.s * 100), 0, 100, seth(1)), mk('L', Math.round(hsl.l * 100), 0, 100, seth(2)), mk('A', Math.round(this.a * 100), 0, 100, (v2) => { this.a = clamp((parseFloat(v2) || 0) / 100, 0, 1); this.render(); })); }
  }
}
/** Popover de color anclado a un elemento. Devuelve {close}. */
export function colorPopover(anchor, opts = {}) {
  closePopovers();
  const pop = el(`<div class="sk-pop" tabindex="-1"></div>`); const picker = new ColorPicker({ ...opts, onChange: (c) => { if (anchor && anchor.style) anchor.style.setProperty('--c', c || 'transparent'); opts.onChange && opts.onChange(c); } });
  pop.appendChild(picker.el); if (opts.extra) pop.appendChild(opts.extra instanceof Node ? opts.extra : el(opts.extra)); document.body.appendChild(pop); popovers.push(pop);
  placePopover(pop, anchor, opts.point);
  const close = () => { pop.remove(); popovers.splice(popovers.indexOf(pop), 1); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', keys, true); opts.onClose && opts.onClose(picker.css()); };
  const outside = (e) => { if (!pop.contains(e.target) && !(anchor && anchor.contains && anchor.contains(e.target))) close(); };
  const keys = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', keys, true); }, 0);
  return { close, picker, el: pop };
}
const popovers = [];
export function closePopovers() { for (const p of popovers.splice(0)) p.remove(); }
export function placePopover(pop, anchor, point) { const r = pop.getBoundingClientRect(); let x, y; if (point) { x = point.x; y = point.y; } else { const a = anchor.getBoundingClientRect(); x = a.left; y = a.bottom + 6; if (y + r.height > window.innerHeight - 8) y = a.top - r.height - 6; if (y < 8) { y = 8; x = a.right + 8; } } x = clamp(x, 8, window.innerWidth - r.width - 8); y = clamp(y, 8, window.innerHeight - r.height - 8); pop.style.left = x + 'px'; pop.style.top = y + 'px'; }
/** Popover genérico con contenido propio */
export function popover(anchor, content, { point = null, onClose = null, cls = '' } = {}) {
  closePopovers(); const pop = el(`<div class="sk-pop ${cls}" tabindex="-1"></div>`); pop.append(content instanceof Node ? content : el(content)); document.body.appendChild(pop); popovers.push(pop); placePopover(pop, anchor, point);
  const close = () => { if (!pop.isConnected) return; pop.remove(); popovers.splice(popovers.indexOf(pop), 1); document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', keys, true); onClose && onClose(); };
  const outside = (e) => { if (!pop.contains(e.target) && !(anchor && anchor.contains && anchor.contains(e.target))) close(); }; const keys = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', keys, true); }, 0);
  return { close, el: pop };
}

/* ─── campos numéricos con expresiones y arrastre ─── */
/** Evalúa '+10', '-5', '*2', '/2', '50%', '10+5*2' sobre `current`. Devuelve número o NaN. */
export function evalExpr(text, current = 0) {
  let s = String(text).trim().replace(/,/g, '.'); if (!s) return NaN;
  s = s.replace(/[^\d.+\-*/%()\s]/g, ''); if (!s) return NaN;
  if (/^[+*/]/.test(s)) s = `(${current})${s}`; // '+10' → actual+10 · '*2' → actual*2 · '-5' se queda como valor absoluto
  s = s.replace(/(\d+(?:\.\d+)?)%/g, (_, n) => `((${n})/100*(${current}))`);
  if (!/^[\d.+\-*/()\s]+$/.test(s)) return NaN;
  try { const v = Function('"use strict";return (' + s + ')')(); return typeof v === 'number' && isFinite(v) ? v : NaN; } catch { return NaN; }
}
export const isRelativeExpr = (raw) => /^\s*[+*/]/.test(String(raw)) || /%\s*$/.test(String(raw));
/** numField(wrapper .sk-num | input, {min,max,step,unit,precision,get(),set(v,{commit}),mixed,label(el para arrastrar)}) */
export function numField(target, o = {}) {
  const inp = target.tagName === 'INPUT' ? target : $('input', target); const wrap = target.tagName === 'INPUT' ? target.closest('.sk-num') : target;
  const prec = o.precision ?? 2, step = o.step ?? 1, min = o.min ?? -Infinity, max = o.max ?? Infinity;
  const fmt = (v) => (v == null || !isFinite(v)) ? '' : String(round(v, prec));
  const api = { get value() { return o.get ? o.get() : parseFloat(inp.value); }, refresh() { const v = o.get ? o.get() : null; if (o.mixed && o.mixed()) { inp.value = ''; inp.placeholder = 'Mixto'; wrap && wrap.classList.add('mixed'); } else { inp.value = fmt(v); inp.placeholder = ''; wrap && wrap.classList.remove('mixed'); } } };
  const apply = (v, commit = true) => { if (!isFinite(v)) { api.refresh(); return; } v = clamp(round(v, prec), min, max); o.set && o.set(v, { commit }); if (!o.get) inp.value = fmt(v); else api.refresh(); };
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('change', () => { const raw = inp.value.trim(); if (!raw) { api.refresh(); return; } if (o.relative && isRelativeExpr(raw)) { o.relative(raw); api.refresh(); return; } const cur = o.get ? (o.mixed && o.mixed() ? 0 : o.get()) : parseFloat(inp.dataset.prev || '0'); const v = evalExpr(raw, cur || 0); apply(v, true); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.dispatchEvent(new Event('change')); inp.blur(); } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const cur = parseFloat(inp.value); const base = isFinite(cur) ? cur : (o.get ? o.get() : 0); const d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? step * 10 : e.altKey ? step / 10 : step); apply((base || 0) + d, false); api._dirty = true; } else if (e.key === 'Escape') { api.refresh(); inp.blur(); } });
  inp.addEventListener('blur', () => { if (api._dirty) { api._dirty = false; o.set && o.set(parseFloat(inp.value), { commit: true, fromDrag: true }); } });
  // rueda sobre el campo enfocado
  inp.addEventListener('wheel', (e) => { if (document.activeElement !== inp) return; e.preventDefault(); const cur = parseFloat(inp.value) || 0; apply(cur + (e.deltaY < 0 ? step : -step) * (e.shiftKey ? 10 : 1), false); api._dirty = true; }, { passive: false });
  // arrastre horizontal en la etiqueta: cambia el valor
  const lab = o.label || (wrap && wrap.previousElementSibling && wrap.previousElementSibling.matches('label,.lab') ? wrap.previousElementSibling : null);
  if (lab && !o.noScrub) { let sx = 0, sv = 0, moved = false, pid = null; lab.addEventListener('pointerdown', (e) => { if (o.mixed && o.mixed()) return; sx = e.clientX; sv = o.get ? o.get() : parseFloat(inp.value) || 0; moved = false; pid = e.pointerId; lab.setPointerCapture(pid); e.preventDefault(); }); lab.addEventListener('pointermove', (e) => { if (pid === null) return; const dx = e.clientX - sx; if (Math.abs(dx) > 2) moved = true; if (!moved) return; const mult = e.shiftKey ? step * 10 : e.altKey ? step / 10 : step; apply(sv + Math.round(dx / 3) * mult, false); }); const end = () => { if (pid === null) return; lab.releasePointerCapture(pid); pid = null; if (moved) o.set && o.set(parseFloat(inp.value), { commit: true, fromDrag: true }); }; lab.addEventListener('pointerup', end); lab.addEventListener('pointercancel', end); }
  api.refresh(); return api;
}

/* ─── divisores ─── */
export function splitter(handle, { axis = 'x', get, set, min = 160, max = 640, key = null, onEnd = null } = {}) {
  let start = 0, base = 0, pid = null;
  handle.addEventListener('pointerdown', (e) => { pid = e.pointerId; handle.setPointerCapture(pid); start = axis === 'x' ? e.clientX : e.clientY; base = get(); handle.classList.add('on'); document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'; e.preventDefault(); });
  handle.addEventListener('pointermove', (e) => { if (pid === null) return; const d = (axis === 'x' ? e.clientX : e.clientY) - start; set(clamp(base + d * (handle.dataset.invert ? -1 : 1), min, max)); });
  const end = () => { if (pid === null) return; handle.releasePointerCapture(pid); pid = null; handle.classList.remove('on'); document.body.style.cursor = ''; if (key) store.set(key, get()); onEnd && onEnd(get()); };
  handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
  handle.addEventListener('dblclick', () => { set(clamp(handle.dataset.default ? Number(handle.dataset.default) : (min + max) / 2, min, max)); if (key) store.set(key, get()); onEnd && onEnd(get()); });
  if (key) { const v = store.get(key, null); if (v != null) set(clamp(v, min, max)); }
}

/* ─── secciones plegables ─── */
export function section({ id, title, open = true, tools = '', body = null, key = null }) {
  const saved = key ? store.get(key + ':' + id, null) : null; const isOpen = saved == null ? open : saved;
  const s = el(`<section class="sk-sec ${isOpen ? '' : 'closed'}" data-sec="${esc(id)}"><div class="hd">${icon('chevron-down', 'chev')}<span>${esc(title)}</span><span class="tools">${tools}</span></div><div class="bd"></div></section>`);
  if (body) $('.bd', s).append(body instanceof Node ? body : el(body));
  $('.hd', s).addEventListener('click', (e) => { if (e.target.closest('.tools')) return; s.classList.toggle('closed'); if (key) store.set(key + ':' + id, !s.classList.contains('closed')); });
  return s;
}

/* ─── gestos táctiles (pinch / pan a dos dedos / tap / doble tap / pulsación larga) ─── */
export function gestures(elm, { onPinchStart, onPinch, onPinchEnd, onTap, onDoubleTap, onLongPress, onTwoFingerTap } = {}) {
  const pts = new Map(); let pinch = null, lastTap = 0, lpTimer = 0, moved = false, start = null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y); const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  elm.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'touch') return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false; start = { x: e.clientX, y: e.clientY, t: Date.now() }; clearTimeout(lpTimer); if (pts.size === 1) lpTimer = setTimeout(() => { if (!moved && pts.size === 1 && onLongPress) onLongPress(e); }, 550); if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d0: dist(a, b), c0: mid(a, b), c: mid(a, b), scale: 1 }; clearTimeout(lpTimer); onPinchStart && onPinchStart(pinch); } }, { passive: true });
  elm.addEventListener('pointermove', (e) => { if (!pts.has(e.pointerId)) return; const p = pts.get(e.pointerId); if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) moved = true; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (pinch && pts.size >= 2) { const [a, b] = [...pts.values()]; const c = mid(a, b); const sc = dist(a, b) / pinch.d0; const dx = c.x - pinch.c.x, dy = c.y - pinch.c.y; pinch.c = c; const r = elm.getBoundingClientRect(); onPinch && onPinch({ scale: sc / pinch.scale, total: sc, cx: c.x - r.left, cy: c.y - r.top, dx, dy }); pinch.scale = sc; } }, { passive: true });
  const up = (e) => { if (!pts.has(e.pointerId)) return; pts.delete(e.pointerId); clearTimeout(lpTimer); if (pinch && pts.size < 2) { onPinchEnd && onPinchEnd(pinch); pinch = null; if (pts.size === 0 && !moved && Date.now() - start.t < 250 && onTwoFingerTap) onTwoFingerTap(e); return; } if (pts.size === 0 && !moved && start && Date.now() - start.t < 300) { const now = Date.now(); if (now - lastTap < 320 && onDoubleTap) { onDoubleTap(e); lastTap = 0; } else { lastTap = now; onTap && onTap(e); } } };
  elm.addEventListener('pointerup', up); elm.addEventListener('pointercancel', up);
}

/* ─── overlay de trabajo (con progreso y cancelar) ─── */
export function busy(text = 'Trabajando…', { cancel = null, sub = '' } = {}) {
  const b = el(`<div class="sk-busy" role="alert"><div class="box"><div class="sk-spin"></div><div class="t">${esc(text)}</div><div class="s">${esc(sub)}</div><div class="bar ind"><i></i></div>${cancel ? `<button class="sk-btn sm" style="margin-top:8px">Cancelar</button>` : ''}</div></div>`);
  if (cancel) $('button', b).onclick = () => { cancel(); api.done(); };
  document.body.appendChild(b);
  const api = { el: b, set(pct, t2, s2) { const bar = $('.bar', b); if (pct == null) bar.classList.add('ind'); else { bar.classList.remove('ind'); bar.style.setProperty('--p', clamp(pct, 0, 100) + '%'); } if (t2) $('.t', b).textContent = t2; if (s2 != null) $('.s', b).textContent = s2; }, done() { b.remove(); } };
  return api;
}

/* ─── pequeña ayuda de arrastrar y soltar archivos ─── */
export function fileDrop(zone, onFiles, { label = 'Suelta aquí tus archivos', accept = null } = {}) {
  let over = null, depth = 0;
  zone.addEventListener('dragenter', (e) => { if (![...(e.dataTransfer?.types || [])].includes('Files')) return; e.preventDefault(); depth++; if (!over) { over = el(`<div class="sk-dropzone">${esc(label)}</div>`); zone.appendChild(over); } });
  zone.addEventListener('dragover', (e) => { if (![...(e.dataTransfer?.types || [])].includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  zone.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth && over) { over.remove(); over = null; } });
  zone.addEventListener('drop', (e) => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); depth = 0; if (over) { over.remove(); over = null; } const files = [...e.dataTransfer.files].filter((f) => !accept || accept.test(f.name) || accept.test(f.type)); if (files.length) onFiles(files, e); });
}
export function pickFiles({ accept = '', multiple = true } = {}) { return new Promise((res) => { const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; i.style.display = 'none'; document.body.appendChild(i); i.onchange = () => { res([...i.files]); i.remove(); }; i.oncancel = () => { res([]); i.remove(); }; i.click(); }); }

/* ─── exportación agrupada ─── */
export const Kit = { KIT_V, icon, el, els, h, $, $$, on, esc, clamp, lerp, round, uid, sleep, raf, debounce, throttle, fmtBytes, fmtAgo, fmtUsd, download, readFileAs, loadImage, copyText, dataURLtoBlob, inInput, store, theme, dialog, alert: alertDialog, confirm, prompt, form, toast, undoToast, menu, contextMenu, closeMenus, Shortcuts, Commands, describeCombo, parseCombo, kbd, installTooltips, parseColor, toHex, toCss, rgbToHsv, hsvToRgb, rgbToHsl, hslToRgb, luminance, contrastInk, colorDistance, recentColors, ColorPicker, colorPopover, popover, closePopovers, evalExpr, numField, splitter, section, gestures, busy, fileDrop, pickFiles, isMac, isTouch, narrow };
export default Kit;
