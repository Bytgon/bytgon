// assets/pixel/app.js — v226 · PIXEL LAB 2: la página (/pixel-lab.html)
// ============================================================================
// Un editor de pixel-art de verdad, pensado primero para el dedo: lienzo en <canvas> con zoom y arrastre, lápiz que no deja huecos,
// goma, relleno, cuentagotas, línea, rectángulo, elipse, selección que se mueve, espejo, deshacer y rehacer; fotogramas con su
// duración y «piel de cebolla»; paleta (también sacada de tu avatar); importar y exportar; y los dibujos GUARDADOS EN EL SERVIDOR,
// para que te sigan a cualquier aparato. El dibujo que elijas como mascota es el dragón de píxeles que vuela por tu panel.
// El núcleo (herramientas y formatos) está en assets/pixel/core.js y se prueba aparte.
// ============================================================================
import { icon, esc, toast, undoToast, menu, dialog, confirm, prompt, form, theme, el, download, fmtAgo, debounce, throttle } from '/assets/studio-kit/kit.js?v=2550';
import * as C from '/assets/pixel/core.js?v=226';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const TOOLS = [['pencil', 'Lápiz', 'pencil', 'B'], ['eraser', 'Goma', 'eraser', 'E'], ['fill', 'Relleno', 'paint-bucket', 'G'], ['picker', 'Cuentagotas', 'pipette', 'I'], ['line', 'Línea', 'minus', 'L'], ['rect', 'Rectángulo', 'square', 'R'], ['ellipse', 'Elipse', 'circle', 'O'], ['select', 'Seleccionar y mover', 'box-select', 'M'], ['hand', 'Mover la vista', 'hand', 'H']];
const DURS = [[0, 'Automática'], [80, '0,08 s'], [120, '0,12 s'], [200, '0,2 s'], [300, '0,3 s'], [500, '0,5 s'], [800, '0,8 s'], [1200, '1,2 s'], [2000, '2 s']];
const LS_OLD = 'bytgon_custom_dragon_v1', LS_MASCOT = 'bytgon_mascot_v2', LS_DRAFT = 'bytgon_pixel_draft', LS_UI = 'bytgon_pixel_ui';
const S = { token: null, boot: null, doc: null, base: null, fi: 0, tool: 'pencil', color: 0, filled: false, mirror: false, grid: true, onion: false, view: { s: 16, ox: 0, oy: 0, fit: true },
  undo: [], redo: [], dirty: false, saving: false, again: false, saveErr: '', rev: 0, sel: null, stroke: null, hover: null, playing: true, space: false };
window.__px = { S, C };
const ls = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } }, del(k) { try { localStorage.removeItem(k); } catch {} } };
const px = () => S.doc.frames[S.fi].px;

/* ───────────────────────────── servidor ───────────────────────────── */
async function call(url, opts = {}) {
  try { const t = await S.token(); const r = await fetch(url, { cache: 'no-store', ...opts, headers: { Authorization: 'Bearer ' + t, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } }); let j = null; try { j = await r.json(); } catch {} return j || { ok: false, error: 'El servidor no ha contestado bien (' + r.status + ').' }; }
  catch (e) { return { ok: false, error: 'Sin conexión con tu Bytgon.', offline: true }; }
}
const get = (q) => call('/api/pixel?' + q);
const post = (body) => call('/api/pixel', { method: 'POST', body: JSON.stringify(body) });

/* ───────────────────────────── guardar ───────────────────────────── */
function paintSaved() { const e = $('#pxSaved'); if (!e) return; const st = S.saveErr ? 'bad' : (S.saving || S.dirty ? 'busy' : 'ok'); const tx = S.saveErr ? S.saveErr : (S.saving ? 'Guardando…' : (S.dirty ? 'Sin guardar' : 'Guardado'));
  if (e.dataset.st !== st) e.dataset.st = st; if (e.title !== tx) e.title = tx; let t = e.firstElementChild; if (!t) { t = document.createElement('span'); e.appendChild(t); } if (t.textContent !== tx) t.textContent = tx; }
const draftSoon = throttle(() => { if (S.doc) ls.set(LS_DRAFT, JSON.stringify({ id: S.doc.id, base: S.base, at: Date.now(), doc: C.toJSON(S.doc) })); }, 500);
const saveSoon = debounce(() => saveNow(), 1200);
/** Algo ha cambiado en el dibujo: se apunta, se guarda un borrador aquí al momento y se guarda en el servidor enseguida. */
function touch() { S.dirty = true; S.rev++; draftSoon(); saveSoon(); paintSaved(); }
/** Si este dibujo es la mascota, su copia en este navegador se pone al día: el panel que esté abierto en otra pestaña la cambia al momento. */
function cacheMascot() { if (!(S.doc && S.boot && S.boot.active && S.boot.active === S.doc.id)) return; const j = C.toJSON(S.doc); ls.set(LS_MASCOT, JSON.stringify({ etag: 'lab-' + Date.now().toString(36), doc: { v: 2, w: j.w, h: j.h, fps: j.fps, palette: j.palette, frames: j.frames } })); }
async function saveNow(force = false) {
  if (!S.doc) return false; if (S.saving) { S.again = true; return false; }
  S.saving = true; paintSaved(); const rev = S.rev;
  const r = await post({ action: 'save', id: S.doc.id || '', doc: C.toJSON(S.doc), base: S.base, force });
  S.saving = false;
  if (r.ok) {
    S.saveErr = ''; S.base = r.updatedAt; S.doc.id = r.id; if (rev === S.rev) { S.dirty = false; ls.del(LS_DRAFT); }
    const i = S.boot.items.findIndex((x) => x.id === r.id); if (i >= 0) S.boot.items[i] = r.item; else S.boot.items.unshift(r.item);
    cacheMascot();
  } else if (r.code === 'changed') {
    S.saveErr = 'Ha cambiado fuera de aquí'; paintSaved();
    const keep = await confirm({ title: 'Este dibujo ha cambiado desde que lo abriste aquí', text: 'Lo has guardado desde otro aparato, o lo ha retocado tu agente. ¿Con cuál te quedas?', detail: 'El que no elijas no se pierde: queda en «Versiones anteriores».', ok: 'Con lo de aquí', cancel: 'Con lo otro' });
    S.saveErr = ''; if (keep) return saveNow(true);
    await post({ action: 'stash', id: S.doc.id, doc: C.toJSON(S.doc) });   /* lo de esta pantalla se aparta como versión antes de abrir lo otro */
    await openDoc(S.doc.id, { fresh: true }); return false;
  } else { S.saveErr = r.offline ? 'Sin conexión: guardado en este aparato' : 'No se pudo guardar'; setTimeout(() => { if (S.dirty) saveSoon(); }, 8000); }
  paintSaved(); if (S.again || (S.dirty && !S.saveErr)) { S.again = false; saveSoon(); }
  return !!r.ok;
}

/* ───────────────────────────── deshacer y rehacer ───────────────────────────── */
function paintHist() { const u = $('#pxUndo'), r = $('#pxRedo'); if (u) u.disabled = !S.undo.length; if (r) r.disabled = !S.redo.length; }
const UNDO_BYTES = 24 * 1024 * 1024;
const stepBytes = (st) => (st.k === 'px' ? st.a.byteLength + st.b.byteLength : [st.a, st.b].reduce((n, d) => n + d.frames.reduce((m, f) => m + f.px.byteLength, 0), 0));
function pushUndo(step) { step.n = stepBytes(step); S.undo.push(step); let total = S.undo.reduce((n, x) => n + (x.n || 0), 0); while (S.undo.length > 1 && (S.undo.length > 80 || total > UNDO_BYTES)) total -= S.undo.shift().n || 0; S.redo.length = 0; paintHist(); }
/** Un cambio de píxeles en el fotograma actual: `before` es la copia de antes del trazo. */
function commitPx(before) { pushUndo({ k: 'px', fi: S.fi, a: before, b: px().slice() }); touch(); paintFrames(); paintPreview(); }
/** Un cambio de estructura (fotogramas, tamaño, paleta…): se guarda el documento de antes y el de después. */
function structural(fn) { const a = C.cloneDoc(S.doc); const afi = S.fi; if (fn() === false) return false; pushUndo({ k: 'doc', a, afi, b: C.cloneDoc(S.doc), bfi: S.fi }); touch(); paintAll(); return true; }
function applyStep(step, back) {
  dropSel();
  if (step.k === 'px') { S.fi = Math.min(step.fi, S.doc.frames.length - 1); S.doc.frames[S.fi].px.set(back ? step.a : step.b); }
  else { const d = C.cloneDoc(back ? step.a : step.b); d.id = S.doc.id; S.doc = d; S.fi = Math.min(back ? step.afi : step.bfi, d.frames.length - 1); S.color = Math.min(S.color, d.palette.length - 1); fitView(); }
  touch(); paintAll();
}
function undo() { const s = S.undo.pop(); if (!s) return; S.redo.push(s); applyStep(s, true); paintHist(); }
function redo() { const s = S.redo.pop(); if (!s) return; S.undo.push(s); applyStep(s, false); paintHist(); }

/* ───────────────────────────── el lienzo ───────────────────────────── */
let cv, ctx, off, offCtx, stage, dpr = 1, checker = null;
/** Ajusta el dibujo a la pantalla SIN que lo tapen la barra de zoom ni el rótulo de tamaño (abajo): si a los lados no queda sitio para ellos, se deja libre esa franja. */
function fitView() {
  if (!stage || !S.doc) return; const r = stage.getBoundingClientRect(); const pad = 18, band = 62, side = 172;
  const size = (low) => { const s = Math.max(1, Math.min((r.width - pad * 2) / S.doc.w, (r.height - pad - low) / S.doc.h)); return s >= 4 ? Math.floor(s) : Math.floor(s * 10) / 10; };
  let low = pad, s = size(pad); if ((r.width - S.doc.w * s) / 2 < side) { low = band; s = size(band); }
  S.view = { s, ox: Math.round((r.width - S.doc.w * s) / 2), oy: Math.round(pad + (r.height - pad - low - S.doc.h * s) / 2), fit: true };
}
function sizeCanvas() { if (!cv) return; const r = stage.getBoundingClientRect(); dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1)); const w = Math.max(50, Math.round(r.width * dpr)), h = Math.max(50, Math.round(r.height * dpr)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } if (S.view.fit) fitView(); draw(); }
function zoomAt(factor, cx, cy) { const v = S.view; const r = stage.getBoundingClientRect(); if (cx == null) { cx = r.width / 2; cy = r.height / 2; } const ns = Math.max(1, Math.min(64, v.s * factor)); const ax = (cx - v.ox) / v.s, ay = (cy - v.oy) / v.s; v.s = ns >= 4 ? Math.round(ns) : Math.round(ns * 10) / 10; v.ox = Math.round(cx - ax * v.s); v.oy = Math.round(cy - ay * v.s); v.fit = false; clampView(); draw(); paintBadge(); }
function clampView() { const v = S.view; const r = stage.getBoundingClientRect(); const aw = S.doc.w * v.s, ah = S.doc.h * v.s, m = 40; v.ox = Math.max(m - aw, Math.min(r.width - m, v.ox)); v.oy = Math.max(m - ah, Math.min(r.height - m, v.oy)); }
const cellAt = (clientX, clientY) => { const r = cv.getBoundingClientRect(); return { x: Math.floor((clientX - r.left - S.view.ox) / S.view.s), y: Math.floor((clientY - r.top - S.view.oy) / S.view.s) }; };
const inside = (c) => c.x >= 0 && c.y >= 0 && c.x < S.doc.w && c.y < S.doc.h;
function blit(target, doc, fi, buf) { const w = doc.w, h = doc.h; if (off.width !== w || off.height !== h) { off.width = w; off.height = h; } const im = offCtx.createImageData(w, h); const rgb = doc.palette.map(C.hexToRgb); const p = buf || doc.frames[fi].px; for (let i = 0; i < p.length; i++) { const v = p[i]; if (v < 0 || !rgb[v]) continue; im.data[i * 4] = rgb[v][0]; im.data[i * 4 + 1] = rgb[v][1]; im.data[i * 4 + 2] = rgb[v][2]; im.data[i * 4 + 3] = 255; } offCtx.putImageData(im, 0, 0); return off; }
function draw() {
  if (!ctx || !S.doc) return; const d = S.doc, v = S.view; const W = cv.width, H = cv.height;
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, W, H); ctx.imageSmoothingEnabled = false;
  const x0 = Math.round(v.ox * dpr), y0 = Math.round(v.oy * dpr), s = v.s * dpr, aw = d.w * s, ah = d.h * s;
  /* fondo de transparencia (damero) */
  if (!checker) { const c = document.createElement('canvas'); c.width = c.height = 2; const g = c.getContext('2d'); g.fillStyle = '#f4f6fa'; g.fillRect(0, 0, 2, 2); g.fillStyle = '#d5dae4'; g.fillRect(0, 0, 1, 1); g.fillRect(1, 1, 1, 1); checker = ctx.createPattern(c, 'repeat'); }
  ctx.save(); ctx.beginPath(); ctx.rect(x0, y0, aw, ah); ctx.clip(); ctx.translate(x0, y0); ctx.scale(s / 2, s / 2); ctx.fillStyle = checker; ctx.fillRect(0, 0, d.w * 2, d.h * 2); ctx.restore();
  if (S.onion && S.fi > 0) { ctx.globalAlpha = 0.3; ctx.drawImage(blit(off, d, S.fi - 1), x0, y0, aw, ah); ctx.globalAlpha = 1; }
  ctx.drawImage(blit(off, d, S.fi), x0, y0, aw, ah);
  /* selección flotante (lo que se está moviendo) */
  if (S.sel && S.sel.buf) { const f = S.sel; const tmp = new Int16Array(d.w * d.h).fill(C.T); C.paste(tmp, d.w, d.h, f.buf, f.x, f.y); ctx.drawImage(blit(off, d, S.fi, tmp), x0, y0, aw, ah); }
  /* rejilla */
  if (S.grid && s >= 6) { ctx.lineWidth = 1; ctx.beginPath(); for (let x = 1; x < d.w; x++) { const q = Math.round(x0 + x * s) + 0.5; ctx.moveTo(q, y0); ctx.lineTo(q, y0 + ah); } for (let y = 1; y < d.h; y++) { const q = Math.round(y0 + y * s) + 0.5; ctx.moveTo(x0, q); ctx.lineTo(x0 + aw, q); } ctx.strokeStyle = 'rgba(110,120,140,.28)'; ctx.stroke(); }
  if (S.mirror) { ctx.beginPath(); const q = Math.round(x0 + aw / 2) + 0.5; ctx.moveTo(q, y0 - 6 * dpr); ctx.lineTo(q, y0 + ah + 6 * dpr); ctx.strokeStyle = 'rgba(224,0,122,.75)'; ctx.lineWidth = Math.max(1, dpr); ctx.setLineDash([4 * dpr, 4 * dpr]); ctx.stroke(); ctx.setLineDash([]); }
  ctx.strokeStyle = 'rgba(90,100,120,.5)'; ctx.lineWidth = 1; ctx.strokeRect(x0 - 0.5, y0 - 0.5, aw + 1, ah + 1);
  if (S.sel) { const r = S.sel.buf ? { x0: S.sel.x, y0: S.sel.y, x1: S.sel.x + S.sel.buf.w - 1, y1: S.sel.y + S.sel.buf.h - 1 } : S.sel; const ax = Math.min(r.x0, r.x1), ay = Math.min(r.y0, r.y1), bx = Math.max(r.x0, r.x1) + 1, by = Math.max(r.y0, r.y1) + 1; ctx.lineWidth = Math.max(1.5, 1.5 * dpr); ctx.setLineDash([5 * dpr, 4 * dpr]); ctx.strokeStyle = '#0c36ad'; ctx.strokeRect(x0 + ax * s, y0 + ay * s, (bx - ax) * s, (by - ay) * s); ctx.lineDashOffset = 4.5 * dpr; ctx.strokeStyle = '#fff'; ctx.strokeRect(x0 + ax * s, y0 + ay * s, (bx - ax) * s, (by - ay) * s); ctx.setLineDash([]); ctx.lineDashOffset = 0; }
  if (S.hover && inside(S.hover) && !S.stroke && s >= 4) { ctx.lineWidth = Math.max(1, dpr); ctx.strokeStyle = 'rgba(12,54,173,.9)'; ctx.strokeRect(x0 + S.hover.x * s + 0.5, y0 + S.hover.y * s + 0.5, s - 1, s - 1); }
}
function paintBadge() { const b = $('#pxBadge'); if (!b) return; const h = S.hover && inside(S.hover) ? S.hover.x + ', ' + S.hover.y : ''; b.innerHTML = `<span>${S.doc.w}×${S.doc.h}</span><span>${Math.round(S.view.s * 100) / 100}×</span>${h ? `<span>${h}</span>` : ''}`; }

/* ───────────────────────────── punteros: pintar, mover, pellizcar ───────────────────────────── */
const ptrs = new Map(); let gesture = null;
function valueFor(tool) { return tool === 'eraser' ? C.T : S.color; }
function startStroke(e, c) {
  const t = S.tool, d = S.doc;
  if (t === 'picker') { if (inside(c)) { const v = px()[c.y * d.w + c.x]; if (v >= 0) { S.color = v; paintColors(); toast('Color ' + d.palette[v], { ms: 1200 }); } else toast('Ahí no hay color (es transparente).', { ms: 1600 }); } setTool(S.prevTool || 'pencil'); return; }
  if (t === 'fill') { if (!inside(c)) return; const before = px().slice(); if (C.flood(px(), d.w, d.h, c.x, c.y, S.color)) { if (S.mirror) { const mx = d.w - 1 - c.x; if (px()[c.y * d.w + mx] !== S.color) C.flood(px(), d.w, d.h, mx, c.y, S.color); } commitPx(before); draw(); } return; }
  if (t === 'select') {
    const f = S.sel; const r = f ? (f.buf ? { x0: f.x, y0: f.y, x1: f.x + f.buf.w - 1, y1: f.y + f.buf.h - 1 } : f) : null;
    if (r && c.x >= Math.min(r.x0, r.x1) && c.x <= Math.max(r.x0, r.x1) && c.y >= Math.min(r.y0, r.y1) && c.y <= Math.max(r.y0, r.y1)) { if (!f.buf) liftSel(); S.stroke = { t: 'move', sx: c.x, sy: c.y, ox: S.sel.x, oy: S.sel.y }; return; }
    dropSel(); S.stroke = { t: 'marquee', sx: c.x, sy: c.y }; S.sel = { x0: c.x, y0: c.y, x1: c.x, y1: c.y }; draw(); return;
  }
  dropSel();
  S.stroke = { t, sx: c.x, sy: c.y, lx: c.x, ly: c.y, before: px().slice(), changed: false };
  if (t === 'pencil' || t === 'eraser') { if (C.setPx(px(), d.w, d.h, c.x, c.y, valueFor(t), S.mirror)) S.stroke.changed = true; }
  else shapeTo(c);
  draw();
}
function shapeTo(c) { const k = S.stroke, d = S.doc; px().set(k.before); const v = S.color; if (k.t === 'line') C.line(px(), d.w, d.h, k.sx, k.sy, c.x, c.y, v, S.mirror); else if (k.t === 'rect') C.rect(px(), d.w, d.h, k.sx, k.sy, c.x, c.y, v, S.filled, S.mirror); else if (k.t === 'ellipse') C.ellipse(px(), d.w, d.h, k.sx, k.sy, c.x, c.y, v, S.filled, S.mirror); k.changed = true; }
function moveStroke(c) {
  const k = S.stroke, d = S.doc; if (!k) return;
  if (k.t === 'pencil' || k.t === 'eraser') { if (C.line(px(), d.w, d.h, k.lx, k.ly, c.x, c.y, valueFor(k.t), S.mirror)) k.changed = true; k.lx = c.x; k.ly = c.y; }
  else if (k.t === 'marquee') { S.sel = { x0: k.sx, y0: k.sy, x1: Math.max(0, Math.min(d.w - 1, c.x)), y1: Math.max(0, Math.min(d.h - 1, c.y)) }; }
  else if (k.t === 'move') { S.sel.x = k.ox + (c.x - k.sx); S.sel.y = k.oy + (c.y - k.sy); S.sel.moved = true; }
  else shapeTo(c);
  draw();
}
function endStroke() {
  const k = S.stroke; S.stroke = null; if (!k) return;
  if (k.t === 'marquee') { const r = S.sel; if (r) { r.x0 = Math.max(0, Math.min(S.doc.w - 1, r.x0)); r.y0 = Math.max(0, Math.min(S.doc.h - 1, r.y0)); } paintSelBar(); draw(); return; }
  if (k.t === 'move') { paintSelBar(); draw(); return; }
  if (k.changed) { let same = true; const p = px(); for (let i = 0; i < p.length; i++) if (p[i] !== k.before[i]) { same = false; break; } if (!same) commitPx(k.before); }
  draw();
}
function cancelStroke() { const k = S.stroke; S.stroke = null; if (k && k.before) px().set(k.before); if (k && k.t === 'marquee') S.sel = null; draw(); }
/** Levanta la selección: lo de dentro pasa a «flotar» y su hueco queda transparente (se puede deshacer entero). */
function liftSel() { const r = S.sel, d = S.doc; const before = px().slice(); const buf = C.cut(px(), d.w, d.h, r.x0, r.y0, r.x1, r.y1, true); S.sel = { buf, x: buf.x, y: buf.y, before, moved: false }; }
/** Suelta la selección donde esté (si flotaba, se pega y cuenta como un solo cambio). */
function dropSel() { const f = S.sel; S.sel = null; paintSelBar(); if (!f || !f.buf) return; C.paste(px(), S.doc.w, S.doc.h, f.buf, f.x, f.y); let same = true; const p = px(); for (let i = 0; i < p.length; i++) if (p[i] !== f.before[i]) { same = false; break; } if (!same) commitPx(f.before); }
function selAction(a) {
  const d = S.doc; if (!S.sel) return; if (!S.sel.buf) liftSel(); const f = S.sel;
  if (a === 'delete') { S.sel = null; paintSelBar(); commitPx(f.before); draw(); return; }
  if (a === 'fliph' || a === 'flipv') f.buf.px = C.flip(f.buf.px, f.buf.w, f.buf.h, a === 'fliph');
  if (a === 'dup') { C.paste(px(), d.w, d.h, f.buf, f.x, f.y); f.x = Math.min(d.w - 1, f.x + 1); f.y = Math.min(d.h - 1, f.y + 1); }
  f.moved = true; draw();
}
function paintSelBar() { let b = $('#pxSelBar'); if (!S.sel || S.stroke) { if (b) b.remove(); return; } if (!b) { b = el('<div class="px-selbar" id="pxSelBar" role="toolbar" aria-label="Selección"></div>'); stage.appendChild(b); b.addEventListener('click', (e) => { const x = e.target.closest('button'); if (!x) return; if (x.dataset.a === 'done') { dropSel(); draw(); } else selAction(x.dataset.a); }); }
  b.innerHTML = `<button type="button" data-a="fliph" title="Voltear a los lados" aria-label="Voltear la selección a los lados">${icon('flip-horizontal')}</button><button type="button" data-a="flipv" title="Voltear arriba y abajo" aria-label="Voltear la selección arriba y abajo">${icon('flip-vertical')}</button><button type="button" data-a="dup" title="Duplicar" aria-label="Duplicar la selección">${icon('copy')}</button><button type="button" data-a="delete" title="Borrar" aria-label="Borrar lo seleccionado">${icon('trash-2')}</button><button type="button" data-a="done">${icon('check')} Listo</button>`; }

function bindCanvas() {
  cv.addEventListener('contextmenu', (e) => e.preventDefault());
  cv.addEventListener('pointerdown', (e) => {
    try { cv.setPointerCapture(e.pointerId); } catch {}
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.size === 2) { cancelStroke(); const [a, b] = Array.from(ptrs.values()); gesture = { t: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; return; }
    if (ptrs.size > 2) return;
    if (e.button === 1 || S.space || S.tool === 'hand') { gesture = { t: 'pan', x: e.clientX, y: e.clientY }; stage.classList.add('pan'); return; }
    const c = cellAt(e.clientX, e.clientY);
    if (e.button === 2) { if (inside(c)) { const v = px()[c.y * S.doc.w + c.x]; if (v >= 0) { S.color = v; paintColors(); } } return; }
    startStroke(e, c);
  });
  cv.addEventListener('pointermove', (e) => {
    const c = cellAt(e.clientX, e.clientY);
    if (!ptrs.has(e.pointerId)) { if (e.pointerType === 'mouse') { S.hover = c; draw(); paintBadge(); } return; }
    const prev = ptrs.get(e.pointerId); ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture && gesture.t === 'pinch') { if (ptrs.size < 2) return; const [a, b] = Array.from(ptrs.values()); const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1; const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2; const r = cv.getBoundingClientRect(); S.view.ox += cx - gesture.cx; S.view.oy += cy - gesture.cy; S.view.fit = false; const f = dist / gesture.d; if (Math.abs(f - 1) > 0.02) { zoomAt(f, cx - r.left, cy - r.top); gesture.d = dist; } else { clampView(); draw(); } gesture.cx = cx; gesture.cy = cy; return; }
    if (gesture && gesture.t === 'pan') { S.view.ox += e.clientX - prev.x; S.view.oy += e.clientY - prev.y; S.view.fit = false; clampView(); draw(); return; }
    S.hover = c; moveStroke(c); paintBadge();
  });
  const up = (e) => { if (!ptrs.has(e.pointerId)) return; ptrs.delete(e.pointerId); try { cv.releasePointerCapture(e.pointerId); } catch {}
    if (gesture) { if (ptrs.size === 0) { gesture = null; stage.classList.remove('pan'); } else if (gesture.t === 'pinch' && ptrs.size === 1) { const p = Array.from(ptrs.values())[0]; gesture = { t: 'pan', x: p.x, y: p.y }; } return; }
    if (e.type === 'pointercancel') cancelStroke(); else endStroke(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (!ptrs.size) { S.hover = null; draw(); paintBadge(); } });
  cv.addEventListener('wheel', (e) => { e.preventDefault(); const r = cv.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  /* con el teclado: flechas mueven el cursor, Espacio o Intro pintan (para quien no puede usar ratón ni dedo) */
  cv.addEventListener('keydown', (e) => {
    const k = e.key; const d = S.doc; let h = S.hover && inside(S.hover) ? S.hover : { x: Math.floor(d.w / 2), y: Math.floor(d.h / 2) };
    if (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown') { e.preventDefault(); h = { x: Math.max(0, Math.min(d.w - 1, h.x + (k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0))), y: Math.max(0, Math.min(d.h - 1, h.y + (k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0))) }; S.hover = h; draw(); paintBadge(); }
    else if (k === 'Enter') { e.preventDefault(); e.stopPropagation(); S.hover = h; const t = S.tool;   /* (Espacio no: es «mover la vista» también con el lienzo enfocado) */ if (t === 'pencil' || t === 'eraser' || t === 'fill' || t === 'picker') { startStroke(e, h); endStroke(); } }
  });
}

/* ───────────────────────────── cromo: herramientas, colores, fotogramas, vista ───────────────────────────── */
function setTool(t) { if (t !== 'picker') S.prevTool = t; if (S.tool === 'select' && t !== 'select') { dropSel(); draw(); } S.tool = t; paintTools(); }
function paintTools() {
  const host = $('#pxTools'); if (!host) return;
  host.innerHTML = TOOLS.map(([id, name, ic, key]) => `<button type="button" class="px-tool" role="radio" data-tool="${id}" aria-checked="${S.tool === id}" aria-label="${esc(name)}" title="${esc(name)} (${key})">${icon(ic)}</button>`).join('') +
    `<span class="sep" aria-hidden="true"></span>` +
    `<button type="button" class="px-tool" data-opt="filled" aria-pressed="${S.filled}" aria-label="Formas rellenas" title="Rectángulos y elipses rellenos">${icon('droplet')}</button>` +
    `<button type="button" class="px-tool" data-opt="mirror" aria-pressed="${S.mirror}" aria-label="Espejo" title="Espejo: lo que pintas a un lado se pinta en el otro">${icon('flip-horizontal')}</button>` +
    `<button type="button" class="px-tool" data-opt="grid" aria-pressed="${S.grid}" aria-label="Rejilla" title="Rejilla">${icon('grid-3x3')}</button>`;
}
function paintColors() {
  const host = $('#pxColors'); if (!host) return; const d = S.doc; const cur = d.palette[S.color] || '#000000';
  host.innerHTML = `<h3>${icon('palette')} Colores <span class="sp"></span></h3>
    <div class="px-cur"><span class="chip" style="background:${cur}" title="Cambiar este color"><input type="color" id="pxPick" value="${cur}" aria-label="Cambiar el color elegido"></span><div><b>Color elegido</b><div class="hex">${cur}</div></div><span class="sp" style="flex:1"></span><button type="button" class="px-btn ic" id="pxSwMore" aria-label="Opciones de la paleta" title="Opciones de la paleta">${icon('ellipsis')}</button></div>
    <div class="px-sw" role="radiogroup" aria-label="Paleta">${d.palette.map((c, i) => `<button type="button" role="radio" aria-checked="${i === S.color}" data-c="${i}" style="background:${c}" aria-label="Color ${c}" title="${c}"></button>`).join('')}<button type="button" class="add" id="pxAddColor" aria-label="Añadir un color" title="Añadir un color">${icon('plus')}</button></div>`;
}
function thumb(canvas, doc, fi) { canvas.width = doc.w; canvas.height = doc.h; const g = canvas.getContext('2d'); const im = C.toRGBA(doc, fi, 1); g.putImageData(new ImageData(im.data, im.width, im.height), 0, 0); }
function paintFrames() {
  const host = $('#pxFrames'); if (!host) return; const d = S.doc; const f = d.frames[S.fi];
  host.innerHTML = `<h3>${icon('film')} Fotogramas <span class="sp"></span><span style="text-transform:none;letter-spacing:0;font-weight:650">${S.fi + 1} de ${d.frames.length}</span></h3>
    <div class="px-frames" role="listbox" aria-label="Fotogramas">${d.frames.map((x, i) => `<button type="button" class="px-frame" role="option" aria-selected="${i === S.fi}" aria-current="${i === S.fi}" data-f="${i}" aria-label="Fotograma ${i + 1}"><canvas class="tr-bg"></canvas><small>${i + 1}</small></button>`).join('')}</div>
    <div class="px-row tight"><button type="button" class="px-btn ic" data-fa="add" aria-label="Fotograma nuevo en blanco" title="Fotograma nuevo en blanco">${icon('plus')}</button><button type="button" class="px-btn ic" data-fa="dup" aria-label="Duplicar este fotograma" title="Duplicar este fotograma">${icon('copy')}</button><button type="button" class="px-btn ic" data-fa="left" aria-label="Mover antes" title="Mover antes" ${S.fi === 0 ? 'disabled' : ''}>${icon('arrow-left')}</button><button type="button" class="px-btn ic" data-fa="right" aria-label="Mover después" title="Mover después" ${S.fi === d.frames.length - 1 ? 'disabled' : ''}>${icon('arrow-right')}</button><button type="button" class="px-btn ic" data-fa="del" aria-label="Borrar este fotograma" title="Borrar este fotograma" ${d.frames.length < 2 ? 'disabled' : ''}>${icon('trash-2')}</button><button type="button" class="px-btn ic" data-fa="onion" aria-pressed="${S.onion}" aria-label="Ver el fotograma anterior debajo" title="Piel de cebolla: ver el fotograma anterior debajo">${icon('layers')}</button></div>
    <div class="px-pair"><label>Este fotograma dura<select class="px-sel" id="pxDur">${DURS.map(([ms, l]) => `<option value="${ms}" ${ms === (f.ms | 0) ? 'selected' : ''}>${l}</option>`).join('')}${DURS.some(([ms]) => ms === (f.ms | 0)) ? '' : `<option value="${f.ms | 0}" selected>${(f.ms / 1000).toString().replace('.', ',')} s</option>`}</select></label><label>Ritmo del resto<select class="px-sel" id="pxFps">${[1, 2, 3, 4, 6, 8, 10, 12, 15, 24].map((n) => `<option value="${n}" ${n === d.fps ? 'selected' : ''}>${n} por segundo</option>`).join('')}</select></label></div>`;
  $$('.px-frame canvas', host).forEach((c, i) => thumb(c, d, i));
  const strip = $('.px-frames', host), cur = $('.px-frame[aria-current="true"]', host);   /* la tira se desplaza ella: nunca la página */
  if (strip && cur) { const a = cur.offsetLeft - strip.offsetLeft, b = a + cur.offsetWidth; if (a < strip.scrollLeft) strip.scrollLeft = Math.max(0, a - 8); else if (b > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = b - strip.clientWidth + 8; }
}
let playTimer = null, playAt = 0;
function paintPreview() {
  const host = $('#pxPrev'); if (!host) return; const d = S.doc; const mine = S.boot.active && S.boot.active === d.id;
  if (!$('#pxPrevCv', host)) host.innerHTML = `<h3>${icon('sparkles')} Así se ve <span class="sp"></span></h3><div class="px-prev"><div class="box tr-bg"><canvas id="pxPrevCv"></canvas></div><div class="t"><p id="pxPrevT"></p><div class="px-row"><button type="button" class="px-btn" id="pxPlay"></button><button type="button" class="px-btn" id="pxMascot"></button></div></div></div>`;
  $('#pxPrevT').textContent = mine ? 'Este dibujo es tu mascota: es el dragón de píxeles que vuela por tu panel.' : 'Puedes poner este dibujo de mascota: será el dragón de píxeles que vuela por tu panel.';
  $('#pxPlay').innerHTML = (S.playing ? icon('pause') + ' Parar' : icon('play') + ' Animar'); $('#pxPlay').disabled = d.frames.length < 2;
  const m = $('#pxMascot'); m.className = 'px-btn' + (mine ? ' on' : ' pri'); m.innerHTML = mine ? icon('check') + ' Es tu mascota' : icon('star') + ' Usar de mascota'; m.setAttribute('aria-pressed', mine ? 'true' : 'false');
  const cvp = $('#pxPrevCv'); const sc = Math.max(1, Math.floor(104 / Math.max(d.w, d.h))); cvp.width = d.w; cvp.height = d.h; cvp.style.width = d.w * sc + 'px'; cvp.style.height = d.h * sc + 'px';
  const show = (i) => { const im = C.toRGBA(S.doc, Math.min(i, S.doc.frames.length - 1), 1); cvp.getContext('2d').putImageData(new ImageData(im.data, im.width, im.height), 0, 0); };
  clearTimeout(playTimer);
  if (S.playing && d.frames.length > 1) { const tick = () => { playAt = (playAt + 1) % S.doc.frames.length; show(playAt); playTimer = setTimeout(tick, C.frameMs(S.doc, playAt)); }; playAt = Math.min(playAt, d.frames.length - 1); show(playAt); playTimer = setTimeout(tick, C.frameMs(d, playAt)); }
  else show(S.fi);
}
function paintName() { $('#pxNameT').textContent = S.doc ? S.doc.name : '…'; document.title = (S.doc ? S.doc.name + ' · ' : '') + 'Pixel Lab · Bytgon'; }
function paintAll() { paintName(); paintTools(); paintColors(); paintFrames(); paintPreview(); paintSelBar(); paintHist(); paintSaved(); draw(); paintBadge(); }

/* ───────────────────────────── acciones ───────────────────────────── */
function frameAction(a) {
  const d = S.doc;
  if (a === 'onion') { S.onion = !S.onion; paintFrames(); draw(); return; }
  if (a === 'add' || a === 'dup') { if (d.frames.length >= C.MAX_FRAMES) return toast('No caben más de ' + C.MAX_FRAMES + ' fotogramas.', { kind: 'warn' }); structural(() => { d.frames.splice(S.fi + 1, 0, { ms: d.frames[S.fi].ms | 0, px: a === 'dup' ? px().slice() : new Int16Array(d.w * d.h).fill(C.T) }); S.fi++; }); return; }
  if (a === 'del') { if (d.frames.length < 2) return; structural(() => { d.frames.splice(S.fi, 1); S.fi = Math.max(0, S.fi - 1); }); return; }
  if (a === 'left' || a === 'right') { const to = S.fi + (a === 'left' ? -1 : 1); if (to < 0 || to >= d.frames.length) return; structural(() => { const [f] = d.frames.splice(S.fi, 1); d.frames.splice(to, 0, f); S.fi = to; }); }
}
function transform(kind) {
  dropSel(); const d = S.doc;
  if (kind === 'rot' && d.w !== d.h) { structural(() => { const fr = d.frames.map((f) => ({ ms: f.ms, r: C.rotate(f.px, d.w, d.h) })); d.frames = fr.map((x) => ({ ms: x.ms, px: x.r.px })); const w = d.w; d.w = d.h; d.h = w; }); fitView(); draw(); return; }
  const before = px().slice(); const out = kind === 'rot' ? C.rotate(px(), d.w, d.h).px : kind === 'fliph' ? C.flip(px(), d.w, d.h, true) : kind === 'flipv' ? C.flip(px(), d.w, d.h, false) : kind === 'clear' ? new Int16Array(d.w * d.h).fill(C.T) : C.shift(px(), d.w, d.h, kind === 'left' ? -1 : kind === 'right' ? 1 : 0, kind === 'up' ? -1 : kind === 'down' ? 1 : 0);
  px().set(out); commitPx(before); draw();
}
async function resizeDialog() {
  const d = S.doc; const r = await form({ title: 'Tamaño del lienzo', sub: 'En celdas. El dibujo se conserva centrado; lo que no quepa se recorta.', fields: [{ key: 'w', label: 'Ancho', type: 'number', value: d.w, min: C.MIN_SIDE, max: C.MAX_SIDE }, { key: 'h', label: 'Alto', type: 'number', value: d.h, min: C.MIN_SIDE, max: C.MAX_SIDE }], ok: 'Cambiar', validate: (o) => (!(o.w >= C.MIN_SIDE && o.w <= C.MAX_SIDE && o.h >= C.MIN_SIDE && o.h <= C.MAX_SIDE) ? 'Entre ' + C.MIN_SIDE + ' y ' + C.MAX_SIDE + ' celdas de lado.' : '') });
  if (!r || (r.w === d.w && r.h === d.h)) return; dropSel(); structural(() => { const nd = C.resizeDoc(S.doc, r.w, r.h); nd.id = S.doc.id; S.doc = nd; }); fitView(); draw(); paintBadge();
}
async function paletteMenu(anchor) {
  const d = S.doc; const used = (i) => d.frames.some((f) => f.px.includes(i));
  menu([{ label: 'Sacar la paleta de mi avatar', icon: 'sparkles', run: avatarPalette }, { label: 'Quitar los colores que no uso', icon: 'eraser', run: () => structural(() => { const cur = d.palette[S.color]; C.compactPalette(d, []); S.color = Math.max(0, d.palette.indexOf(cur)); if (!d.palette.length) { d.palette.push('#1a1030'); S.color = 0; } }) },
    { label: 'Quitar el color elegido', icon: 'trash-2', disabled: d.palette.length < 2, sub: used(S.color) ? 'lo pintado con él queda transparente' : '', run: () => structural(() => { const i = S.color; for (const f of d.frames) for (let k = 0; k < f.px.length; k++) { if (f.px[k] === i) f.px[k] = C.T; else if (f.px[k] > i) f.px[k]--; } d.palette.splice(i, 1); S.color = Math.max(0, i - 1); }) },
    { sep: true }, { label: 'Paleta de la casa', icon: 'palette', run: () => structural(() => { for (const c of C.DEF_PALETTE) C.colorIndex(d, c); }) }], { anchor, align: 'end' });
}
async function avatarPalette() {
  try { const v = await call('/api/avatar?action=view'); const poses = (v && v.view && v.view.poses) || {}; const src = ['base', 'thinking', 'sleeping'].map((p) => poses[p] && poses[p].image).find((x) => typeof x === 'string' && x.startsWith('/api/asset?')) || '';
    if (!src) return toast('Todavía no hay una imagen de tu avatar de la que sacar colores.', { kind: 'warn', ms: 5000 });
    const url = src + '&w=512'; const t = await S.token(); const r = await fetch(url, { headers: { Authorization: 'Bearer ' + t } }); if (!r.ok) throw new Error('imagen');
    const bmp = await createImageBitmap(await r.blob()); const c = document.createElement('canvas'); c.width = 96; c.height = Math.max(1, Math.round(96 * bmp.height / bmp.width)); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0, c.width, c.height);
    const cols = C.dominantColors(g.getImageData(0, 0, c.width, c.height).data, 10); if (!cols.length) throw new Error('vacía');
    structural(() => { for (const hex of cols) C.colorIndex(S.doc, hex); }); toast('Añadidos ' + cols.length + ' colores de tu avatar.', { kind: 'ok' });
  } catch { toast('No he podido leer la imagen de tu avatar.', { kind: 'bad' }); }
}

/* ───────────────────────────── abrir, crear, galería ───────────────────────────── */
function setDoc(doc, base) { clearTimeout(playTimer); S.doc = doc; S.base = base || null; S.fi = 0; S.color = Math.min(S.color, Math.max(0, doc.palette.length - 1)); if (!doc.palette.length) { doc.palette.push('#1a1030'); S.color = 0; } S.undo = []; S.redo = []; S.sel = null; S.stroke = null; S.dirty = false; S.saveErr = ''; playAt = 0; fitView(); paintAll(); ls.set(LS_UI, JSON.stringify({ last: doc.id || '' })); }
async function openDoc(id, { fresh = false } = {}) {
  if (!fresh && S.dirty) await saveNow();
  const r = await get('action=get&id=' + encodeURIComponent(id)); if (!r.ok) { toast(r.error || 'No se ha podido abrir.', { kind: 'bad' }); return false; }
  try { setDoc(C.fromJSON(r.doc), r.doc.updatedAt); return true; } catch (e) { toast('Ese dibujo no se puede abrir: ' + e.message, { kind: 'bad' }); return false; }
}
async function createDoc(doc, { activate = false } = {}) {
  if (S.dirty) await saveNow();
  const r = await post({ action: 'save', doc: C.toJSON(doc) }); if (!r.ok) { toast(r.error || 'No se ha podido crear.', { kind: 'bad' }); return false; }
  S.boot.items.unshift(r.item); doc.id = r.id; setDoc(doc, r.updatedAt); if (activate) await setMascot(true, { quiet: true }); return true;
}
/** El dragón de la casa (el de fábrica), como dibujo editable. */
async function houseDragon() {
  const txt = await (await fetch('/assets/dragon-frames.js', { cache: 'force-cache' })).text(); const COL = { PRIMARY: '#03a9f4', MID: '#2196f3', DARK: '#3f51b5', CYAN: '#00bcd4', ACCENT: '#ffc107', ACCENT2: '#ff9800', WHITE: '#ffffff', OUTLINE: '#000010' };
  const frames = []; let max = 0; const re = /f\d+:\s*`([^`]*)`/g; let m;
  while ((m = re.exec(txt))) { const cells = []; const r2 = /(-?\d+)px\s+(-?\d+)px\s+0\s+0\s+\{\{C_([A-Z0-9]+)\}\}/g; let q; while ((q = r2.exec(m[1]))) { const x = Math.round(+q[1] / 10), y = Math.round(+q[2] / 10); if (x >= 0 && y >= 0 && COL[q[3]]) { cells.push([x, y, COL[q[3]]]); max = Math.max(max, x, y); } } if (cells.length) frames.push(cells); }
  if (!frames.length) throw new Error('sin fotogramas'); const side = Math.max(C.MIN_SIDE, Math.min(C.MAX_SIDE, max + 2));
  const doc = C.newDoc({ w: side, h: side, name: 'Mi dragón', palette: Object.values(COL), fps: 2 }); doc.frames = frames.map((cells) => { const p = new Int16Array(side * side).fill(C.T); for (const [x, y, hex] of cells) if (x < side && y < side) p[y * side + x] = C.colorIndex(doc, hex); return { ms: 0, px: p }; });
  return doc;
}
async function newDialog({ first = false } = {}) {
  const body = el(`<div class="px-new">${[['dragon', 'El dragón de la casa', 'para retocarlo a tu gusto'], ['16', 'En blanco · 16 × 16', 'iconos y mascotas pequeñas'], ['24', 'En blanco · 24 × 24', 'un poco más de detalle'], ['32', 'En blanco · 32 × 32', 'personajes'], ['48', 'En blanco · 48 × 48', 'escenas pequeñas'], ['64', 'En blanco · 64 × 64', 'el más grande']].map(([v, a, b]) => `<button type="button" data-v="${v}"><b>${a}</b><small>${b}</small></button>`).join('')}</div>`);
  let pick = null; await dialog({ title: first ? 'Tu primer dibujo' : 'Dibujo nuevo', sub: 'Elige con qué empezar. Luego puedes cambiar el tamaño.', body, buttons: first ? false : [{ label: 'Cancelar', value: null }], dismiss: !first, width: 560, onOpen: (api) => { body.addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) { pick = b.dataset.v; api.close(true); } }); } });
  if (!pick) return false;
  let doc; if (pick === 'dragon') { try { doc = await houseDragon(); } catch { doc = C.newDoc({ w: 16, h: 16, name: (window.BytgonI18n ? window.BytgonI18n.t('Mi dibujo') : 'Mi dibujo') }); } } else doc = C.newDoc({ w: +pick, h: +pick, name: (window.BytgonI18n ? window.BytgonI18n.t('Mi dibujo') : 'Mi dibujo') });
  return createDoc(doc);
}
async function gallery() {
  if (S.dirty) await saveNow(); const b = await get('action=boot'); if (b.ok) S.boot = b;
  const body = el('<div></div>'); let api = null;
  const paint = () => { body.innerHTML = `<div class="px-gal">${S.boot.items.map((it) => `<div class="px-item" data-id="${it.id}" role="button" tabindex="0" aria-label="Abrir ${esc(it.name)}"><span class="th tr-bg"><canvas></canvas></span>${S.boot.active === it.id ? '<span class="star">Mascota</span>' : ''}<button type="button" class="more" data-more="${it.id}" aria-label="Opciones de ${esc(it.name)}">${icon('ellipsis')}</button><div><b>${esc(it.name)}</b><small>${it.w}×${it.h} · ${it.frames} ${it.frames === 1 ? 'fotograma' : 'fotogramas'} · ${esc(fmtAgo(it.updatedAt))}</small></div></div>`).join('')}</div>`;
    $$('.px-item', body).forEach((card) => { const it = S.boot.items.find((x) => x.id === card.dataset.id); if (it && it.p && it.d) { try { thumb($('canvas', card), C.fromJSON({ v: 2, w: it.w, h: it.h, palette: it.p, frames: [{ d: it.d }] }), 0); } catch {} } }); };
  paint();
  const open = async (id) => { api.close(null); if (id !== S.doc.id) await openDoc(id); };
  body.addEventListener('click', async (e) => {
    const more = e.target.closest('[data-more]'); if (more) { e.stopPropagation(); const id = more.dataset.more; const it = S.boot.items.find((x) => x.id === id);
      menu([{ label: 'Abrir', icon: 'folder-open', run: () => open(id) }, { label: 'Cambiar el nombre', icon: 'pencil', run: async () => { const n = await prompt({ title: 'Nombre del dibujo', value: it.name, validate: (v) => (v.trim() ? '' : 'Ponle un nombre.') }); if (n == null) return; const r = await post({ action: 'rename', id, name: n }); if (r.ok) { it.name = r.item.name; if (S.doc.id === id) { S.doc.name = r.item.name; S.base = r.updatedAt; paintName(); } paint(); } else toast(r.error, { kind: 'bad' }); } },
        { label: 'Duplicar', icon: 'copy', run: async () => { const r = await post({ action: 'duplicate', id }); if (r.ok) { S.boot.items.unshift(r.item); const b2 = await get('action=boot'); if (b2.ok) S.boot = b2; paint(); } else toast(r.error, { kind: 'bad' }); } },
        { sep: true }, { label: 'Borrar', icon: 'trash-2', danger: true, disabled: S.boot.items.length < 2, sub: S.boot.items.length < 2 ? 'es el único' : '', run: async () => { const r = await post({ action: 'delete', id }); if (!r.ok) return toast(r.error, { kind: 'bad' }); S.boot.items = S.boot.items.filter((x) => x.id !== id); if (r.wasActive) { S.boot.active = null; ls.del(LS_MASCOT); } if (S.doc.id === id) { S.dirty = false; await openDoc(S.boot.items[0].id, { fresh: true }); } paint(); paintPreview();
          undoToast('«' + it.name + '» está en la papelera.', async () => { const u = await post({ action: 'restore', id, activate: r.wasActive }); if (u.ok) { const b3 = await get('action=boot'); if (b3.ok) S.boot = b3; paintPreview(); toast('De vuelta.', { kind: 'ok' }); } else toast(u.error, { kind: 'bad' }); }); } }], { anchor: more, align: 'end' }); return; }
    const card = e.target.closest('.px-item'); if (card) open(card.dataset.id);
  });
  body.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('px-item')) { e.preventDefault(); open(e.target.dataset.id); } });
  const v = await dialog({ title: 'Mis dibujos', sub: 'Se guardan en tu Bytgon: los tienes en cualquier aparato.', body, width: 720, buttons: [{ label: 'Cerrar', value: null }, { label: 'Dibujo nuevo', value: 'new', primary: true, icon: 'plus' }], onOpen: (a) => { api = a; } });
  if (v === 'new') newDialog();
}
async function setMascot(on, { quiet = false } = {}) {
  if (S.dirty || !S.doc.id) await saveNow();
  const r = await post({ action: 'activate', id: on ? S.doc.id : '' }); if (!r.ok) { toast(r.error || 'No se ha podido.', { kind: 'bad' }); return false; }
  S.boot.active = r.active; S.boot.decided = true;
  if (on) { cacheMascot(); if (!quiet) toast('Hecho: es tu mascota. La verás volar por tu panel.', { kind: 'ok' }); } else { ls.del(LS_MASCOT); if (!quiet) toast('Vuelve el dragón de la casa.', { kind: 'ok' }); }
  paintPreview(); return true;
}

/** Al volver a esta pestaña: si el dibujo cambió fuera (otro aparato, o tu agente) y aquí no hay nada sin guardar, se pone al día. */
let freshAt = 0;
async function freshen() {
  if (!S.doc || !S.doc.id || S.dirty || S.saving || S.stroke || S.sel || document.querySelector('.sk-dim') || Date.now() - freshAt < 4000) return; freshAt = Date.now();
  const id = S.doc.id; const b = await get('action=boot'); if (!b.ok || S.dirty || S.saving || !S.doc || S.doc.id !== id) return;   /* si mientras tanto ha seguido dibujando, no se toca */
  S.boot = b; const it = b.items.find((x) => x.id === id);
  if (!it) { toast('Este dibujo ya no está: se borró desde otro sitio.', { kind: 'warn', ms: 5000 }); if (b.items.length) await openDoc(b.items[0].id, { fresh: true }); else await newDialog({ first: true }); return; }
  if (it.updatedAt !== S.base) { if (await openDoc(id, { fresh: true })) toast('Dibujo puesto al día: había cambiado fuera de aquí.', { ms: 3500 }); } else paintPreview();
}

/* ───────────────────────────── importar y exportar ───────────────────────────── */
function pickFile(accept) { return new Promise((resolve) => { const inp = $('#pxFile'); inp.value = ''; inp.accept = accept; inp.onchange = () => resolve(inp.files && inp.files[0] ? inp.files[0] : null); inp.click(); }); }
async function importFile(file) {
  if (!file) return; const name = String(file.name || 'importado').replace(/\.[a-z0-9]+$/i, '').slice(0, 50) || 'Importado';
  try {
    if (/\.json$/i.test(file.name) || file.type === 'application/json') { const doc = C.fromJSON(JSON.parse(await file.text())); doc.id = ''; if (!doc.name || doc.name === 'Mi dibujo' || doc.name === (window.BytgonI18n ? window.BytgonI18n.t('Mi dibujo') : 'Mi dibujo')) doc.name = name; await createDoc(doc); return toast('Importado como dibujo nuevo.', { kind: 'ok' }); }
    let frames, sw, sh;
    if (/\.gif$/i.test(file.name) || file.type === 'image/gif') { const g = C.decodeGif(new Uint8Array(await file.arrayBuffer())); frames = g.frames; sw = g.w; sh = g.h; }
    else { const bmp = await createImageBitmap(file); const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height; const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); frames = [{ ms: 0, rgba: g.getImageData(0, 0, c.width, c.height).data }]; sw = c.width; sh = c.height; }
    const big = Math.max(sw, sh) > C.MAX_SIDE; const sizes = [16, 24, 32, 48, 64];
    const o = await form({ title: 'Importar «' + file.name + '»', sub: sw + ' × ' + sh + ' px' + (frames.length > 1 ? ' · ' + frames.length + ' fotogramas' : ''), ok: 'Importar', fields: [
      ...(frames.length === 1 ? [{ key: 'cols', label: '¿Es una hoja de sprites? Columnas', type: 'number', value: 1, min: 1, max: 60 }, { key: 'rows', label: 'Filas', type: 'number', value: 1, min: 1, max: 60 }] : []),
      { key: 'side', label: big ? 'Lado mayor del dibujo, en celdas (la imagen se reduce)' : 'Lado mayor del dibujo, en celdas', type: 'select', value: big ? 32 : 0, options: [...(big ? [] : [{ v: 0, l: 'Como viene (' + sw + ' × ' + sh + ')' }]), ...sizes.map((n) => ({ v: n, l: String(n) }))] },
      { key: 'where', label: 'Dónde', type: 'seg', value: 'new', options: [{ v: 'new', l: 'Dibujo nuevo' }, { v: 'frames', l: 'Fotogramas de este dibujo' }] }] });
    if (!o) return;
    const cols = Math.max(1, o.cols | 0 || 1), rows = Math.max(1, o.rows | 0 || 1);
    if (cols * rows > 1) { const fw = Math.floor(sw / cols), fh = Math.floor(sh / rows), src = frames[0].rgba, out = []; for (let ry = 0; ry < rows; ry++) for (let cx = 0; cx < cols && out.length < C.MAX_FRAMES; cx++) { const buf = new Uint8ClampedArray(fw * fh * 4); for (let y = 0; y < fh; y++) buf.set(src.subarray(((ry * fh + y) * sw + cx * fw) * 4, ((ry * fh + y) * sw + cx * fw + fw) * 4), y * fw * 4); out.push({ ms: 0, rgba: buf }); } frames = out; sw = fw; sh = fh; }
    let w = sw, h = sh; const side = +o.side || 0; if (side) { const k = side / Math.max(sw, sh); w = Math.max(C.MIN_SIDE, Math.round(sw * k)); h = Math.max(C.MIN_SIDE, Math.round(sh * k)); } w = Math.max(C.MIN_SIDE, Math.min(C.MAX_SIDE, w)); h = Math.max(C.MIN_SIDE, Math.min(C.MAX_SIDE, h));
    const intoThis = o.where === 'frames'; if (intoThis) { w = S.doc.w; h = S.doc.h; }
    const target = intoThis ? S.doc : C.newDoc({ w, h, name, palette: [] });
    const made = frames.slice(0, C.MAX_FRAMES).map((f) => ({ ms: f.ms || 0, px: C.fromRGBA(target, (sw === w && sh === h) ? f.rgba : C.downscale(f.rgba, sw, sh, w, h), w, h) }));
    if (intoThis) { if (S.doc.frames.length + made.length > C.MAX_FRAMES) return toast('No caben: el dibujo pasaría de ' + C.MAX_FRAMES + ' fotogramas.', { kind: 'warn' }); structural(() => { S.doc.frames.splice(S.fi + 1, 0, ...made); S.fi++; }); toast(made.length === 1 ? 'Añadido como fotograma.' : 'Añadidos ' + made.length + ' fotogramas.', { kind: 'ok' }); }
    else { target.frames = made; if (!target.palette.length) target.palette.push('#1a1030'); await createDoc(target); toast('Importado como dibujo nuevo.', { kind: 'ok' }); }
  } catch (e) { toast('No he podido importar ese archivo: ' + String(e && e.message || e), { kind: 'bad', ms: 6500 }); }
}
function pngBlob(doc, frames, scale, cols) { const n = frames.length; cols = Math.max(1, Math.min(n, cols || n)); const rows = Math.ceil(n / cols); const c = document.createElement('canvas'); c.width = doc.w * scale * cols; c.height = doc.h * scale * rows; const g = c.getContext('2d'); frames.forEach((fi, i) => { const im = C.toRGBA(doc, fi, scale); g.putImageData(new ImageData(im.data, im.width, im.height), (i % cols) * doc.w * scale, Math.floor(i / cols) * doc.h * scale); }); return new Promise((resolve) => c.toBlob(resolve, 'image/png')); }
async function exportDialog() {
  dropSel(); const d = S.doc; const safe = (d.name || 'dibujo').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'dibujo';
  const def = Math.max(1, Math.min(16, Math.floor(512 / Math.max(d.w, d.h))));
  const o = await form({ title: 'Exportar «' + d.name + '»', ok: 'Descargar', fields: [
    { key: 'kind', label: 'Formato', type: 'select', value: d.frames.length > 1 ? 'gif' : 'png', options: [{ v: 'png', l: 'PNG · este fotograma (fondo transparente)' }, ...(d.frames.length > 1 ? [{ v: 'gif', l: 'GIF animado' }, { v: 'sheet', l: 'PNG · hoja de sprites (todos los fotogramas)' }] : []), { v: 'css', l: 'CSS · sin imágenes (para una web)' }, { v: 'json', l: 'Archivo de Pixel Lab (.json), para volver a abrirlo' }] },
    { key: 'scale', label: 'Ampliación (cada celda medirá estos píxeles)', type: 'select', value: def, options: [1, 2, 4, 8, 10, 16, 24, 32].map((n) => ({ v: n, l: n + '×  →  ' + d.w * n + ' × ' + d.h * n + ' px' })) }] });
  if (!o) return; const sc = Math.max(1, Math.min(32, +o.scale || def));
  if (o.kind === 'png') download(await pngBlob(d, [S.fi], sc, 1), safe + '.png');
  else if (o.kind === 'sheet') download(await pngBlob(d, d.frames.map((_, i) => i), sc, Math.min(d.frames.length, 8)), safe + '-hoja.png');
  else if (o.kind === 'gif') download(new Blob([C.encodeGif(d, { scale: sc })], { type: 'image/gif' }), safe + '.gif');
  else if (o.kind === 'css') download(new Blob([C.toCss(d, { cell: sc, name: safe })], { type: 'text/css' }), safe + '.css');
  else download(new Blob([JSON.stringify(C.toJSON(d))], { type: 'application/json' }), safe + '.json');
}
async function versionsDialog() {
  const r = await get('action=versions&id=' + encodeURIComponent(S.doc.id)); const list = (r.ok && r.versions) || [];
  if (!list.length) return toast('Este dibujo todavía no tiene versiones anteriores guardadas.', { ms: 4500 });
  const body = el(`<div class="col" style="gap:8px">${list.map((v) => `<button type="button" class="px-btn" data-at="${v.at}" style="justify-content:flex-start">${icon('history')} ${esc(new Date(v.at).toLocaleString())}</button>`).join('')}</div>`); let at = 0;
  await dialog({ title: 'Versiones anteriores', sub: 'Al elegir una, el dibujo vuelve a como estaba entonces (se puede deshacer).', body, onOpen: (api) => body.addEventListener('click', (e) => { const b = e.target.closest('[data-at]'); if (b) { at = +b.dataset.at; api.close(true); } }) });
  if (!at) return; const g = await get('action=version&id=' + encodeURIComponent(S.doc.id) + '&at=' + at); if (!g.ok) return toast(g.error, { kind: 'bad' });
  try { const old = C.fromJSON(g.doc); structural(() => { old.id = S.doc.id; old.name = S.doc.name; S.doc = old; S.fi = 0; }); fitView(); draw(); toast('Recuperada. Si no era esta, pulsa Deshacer.', { kind: 'ok' }); } catch (e) { toast('Esa versión no se puede abrir.', { kind: 'bad' }); }
}
function keysDialog() { dialog({ title: 'Atajos de teclado', width: 460, body: `<div class="px-keys">${[...TOOLS.map(([, n, , k]) => [k, n]), ['Ctrl + Z', 'Deshacer'], ['Ctrl + Mayús + Z', 'Rehacer'], ['X', 'Formas rellenas'], ['S', 'Espejo'], ['#', 'Rejilla'], [', y .', 'Fotograma anterior y siguiente'], ['+ y −', 'Acercar y alejar'], ['0', 'Ajustar a la pantalla'], ['Espacio (mantener)', 'Mover la vista'], ['Flechas, en el lienzo', 'Mover el cursor; Intro pinta'], ['Supr', 'Borrar lo seleccionado'], ['Esc', 'Soltar la selección']].map(([k, n]) => `<kbd>${esc(k)}</kbd><span>${esc(n)}</span>`).join('')}</div>` }); }
function moreMenu(anchor) {
  menu([{ label: 'Mis dibujos', icon: 'folder-open', run: gallery }, { label: 'Dibujo nuevo', icon: 'file-plus', run: () => newDialog() }, { label: 'Cambiar el nombre', icon: 'pencil', run: async () => { const n = await prompt({ title: 'Nombre del dibujo', value: S.doc.name, validate: (v) => (v.trim() ? '' : 'Ponle un nombre.') }); if (n == null || n.trim() === S.doc.name) return; S.doc.name = n.trim().slice(0, 60); paintName(); touch(); } },
    { sep: true }, { label: 'Importar una imagen, un GIF o un dibujo', icon: 'upload', run: async () => importFile(await pickFile('.png,.jpg,.jpeg,.webp,.gif,.json,image/*,application/json')) }, { label: 'Exportar', icon: 'download', run: exportDialog },
    { sep: true }, { label: 'Tamaño del lienzo', icon: 'maximize', run: resizeDialog }, { label: 'Voltear a los lados', icon: 'flip-horizontal', run: () => transform('fliph') }, { label: 'Voltear arriba y abajo', icon: 'flip-vertical', run: () => transform('flipv') }, { label: 'Girar', icon: 'rotate-cw', run: () => transform('rot') },
    { label: 'Mover el dibujo', icon: 'move', children: [{ label: 'A la izquierda', run: () => transform('left') }, { label: 'A la derecha', run: () => transform('right') }, { label: 'Arriba', run: () => transform('up') }, { label: 'Abajo', run: () => transform('down') }] }, { label: 'Vaciar este fotograma', icon: 'eraser', run: () => transform('clear') },
    { sep: true }, { label: 'Versiones anteriores', icon: 'history', run: versionsDialog }, { label: 'Atajos de teclado', icon: 'keyboard', run: keysDialog }, { label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: toggleTheme }], { anchor, align: 'end' });
}
function toggleTheme() { theme.toggle(); $('#pxTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); draw(); }

/* ───────────────────────────── arranque ───────────────────────────── */
function shell() {
  $('#pxBody').innerHTML = `<aside class="px-tools" id="pxTools" role="radiogroup" aria-label="Herramientas"></aside>
    <main class="px-stage" id="pxStage"><canvas id="pxCanvas" tabindex="0" role="img" aria-label="Lienzo. Con las flechas mueves el cursor; con Intro pintas."></canvas><div class="px-badge" id="pxBadge" aria-hidden="true"></div>
      <div class="px-zoom" role="group" aria-label="Zoom"><button type="button" id="pxZoomOut" aria-label="Alejar" title="Alejar (−)">${icon('zoom-out')}</button><button type="button" id="pxZoomFit" aria-label="Ajustar a la pantalla" title="Ajustar a la pantalla (0)">${icon('maximize')}</button><button type="button" id="pxZoomIn" aria-label="Acercar" title="Acercar (+)">${icon('zoom-in')}</button></div></main>
    <aside class="px-side" id="pxSide"><section class="px-card" id="pxColors" aria-label="Colores"></section><section class="px-card" id="pxFrames" aria-label="Fotogramas"></section><section class="px-card" id="pxPrev" aria-label="Vista previa y mascota"></section></aside>`;
  stage = $('#pxStage'); cv = $('#pxCanvas'); ctx = cv.getContext('2d'); off = document.createElement('canvas'); offCtx = off.getContext('2d');
  $('#pxUndo').innerHTML = icon('undo-2'); $('#pxRedo').innerHTML = icon('redo-2'); $('#pxMore').innerHTML = icon('ellipsis-vertical'); $('#pxTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon');
  if (!$('#pxName .bgi')) $('#pxName').insertAdjacentHTML('beforeend', icon('chevron-down'));
  $('#pxUndo').onclick = undo; $('#pxRedo').onclick = redo; $('#pxTheme').onclick = toggleTheme; $('#pxMore').onclick = (e) => moreMenu(e.currentTarget); $('#pxName').onclick = gallery;
  $('#pxZoomIn').onclick = () => zoomAt(1.25); $('#pxZoomOut').onclick = () => zoomAt(0.8); $('#pxZoomFit').onclick = () => { fitView(); draw(); paintBadge(); };
  $('#pxTools').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.tool) setTool(b.dataset.tool); else if (b.dataset.opt) { S[b.dataset.opt] = !S[b.dataset.opt]; paintTools(); draw(); } });
  $('#pxColors').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.c != null) { S.color = +b.dataset.c; if (S.tool === 'eraser' || S.tool === 'picker' || S.tool === 'hand') setTool('pencil'); paintColors(); } else if (b.id === 'pxAddColor') { const inp = document.createElement('input'); inp.type = 'color'; inp.value = S.doc.palette[S.color] || '#3f6bd6'; inp.style.cssText = 'position:fixed;left:-99px;top:0;opacity:0'; inp.id = 'pxNewColor'; document.body.appendChild(inp); inp.addEventListener('change', () => { const c = C.normHex(inp.value); inp.remove(); if (!c) return; if (S.doc.palette.length >= C.MAX_COLORS && S.doc.palette.indexOf(c) < 0) return toast('La paleta está llena (' + C.MAX_COLORS + ' colores).', { kind: 'warn' }); const had = S.doc.palette.indexOf(c); if (had >= 0) { S.color = had; paintColors(); return; } structural(() => { S.color = C.colorIndex(S.doc, c); }); if (S.tool === 'eraser') setTool('pencil'); }); inp.click(); } else if (b.id === 'pxSwMore') paletteMenu(b); });
  /* cambiar el color elegido recolorea todo lo pintado con él (es una paleta) */
  $('#pxColors').addEventListener('change', (e) => { if (e.target.id !== 'pxPick') return; const c = C.normHex(e.target.value); if (!c || c === S.doc.palette[S.color]) return; const at = S.doc.palette.indexOf(c); if (at >= 0 && at !== S.color) { toast('Ese color ya está en la paleta.', { ms: 2200 }); S.color = at; paintColors(); return; } structural(() => { S.doc.palette[S.color] = c; }); });
  $('#pxFrames').addEventListener('click', (e) => { const f = e.target.closest('[data-f]'); if (f) { dropSel(); S.fi = +f.dataset.f; paintFrames(); paintPreview(); draw(); return; } const b = e.target.closest('[data-fa]'); if (b) frameAction(b.dataset.fa); });
  $('#pxFrames').addEventListener('change', (e) => { if (e.target.id === 'pxDur') structural(() => { S.doc.frames[S.fi].ms = +e.target.value || 0; }); else if (e.target.id === 'pxFps') structural(() => { S.doc.fps = Math.max(1, Math.min(30, +e.target.value || 4)); }); });
  $('#pxPrev').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; if (b.id === 'pxPlay') { S.playing = !S.playing; paintPreview(); } else if (b.id === 'pxMascot') setMascot(!(S.boot.active && S.boot.active === S.doc.id)); });
  bindCanvas();
  new ResizeObserver(() => sizeCanvas()).observe(stage); window.addEventListener('bytgon-theme', () => draw());
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented) return; const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); if (typing || document.querySelector('.sk-dim')) return;
    const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; } if (mod && k === 'y') { e.preventDefault(); redo(); return; } if (mod && k === 's') { e.preventDefault(); saveNow(); return; } if (mod || e.altKey) return;
    if (k === ' ') { if (!S.space) { S.space = true; stage.classList.add('pan'); } e.preventDefault(); return; }
    const tool = TOOLS.find((x) => x[3].toLowerCase() === k); if (tool) { setTool(tool[0]); return; }
    if (k === 'x') { S.filled = !S.filled; paintTools(); } else if (k === 's') { S.mirror = !S.mirror; paintTools(); draw(); } else if (k === '#') { S.grid = !S.grid; paintTools(); draw(); }
    else if (k === ',' || k === '.') { dropSel(); S.fi = Math.max(0, Math.min(S.doc.frames.length - 1, S.fi + (k === ',' ? -1 : 1))); paintFrames(); paintPreview(); draw(); }
    else if (k === '+' || k === '=') zoomAt(1.25); else if (k === '-') zoomAt(0.8); else if (k === '0') { fitView(); draw(); paintBadge(); }
    else if (k === 'escape' && S.sel) { dropSel(); draw(); } else if ((k === 'delete' || k === 'backspace') && S.sel) { e.preventDefault(); selAction('delete'); }
  });
  document.addEventListener('keyup', (e) => { if (e.key === ' ') { S.space = false; if (!gesture) stage.classList.remove('pan'); } });
  window.addEventListener('pagehide', () => { if (S.dirty && S.doc) ls.set(LS_DRAFT, JSON.stringify({ id: S.doc.id, base: S.base, at: Date.now(), doc: C.toJSON(S.doc) })); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { if (S.dirty) saveNow(); } else freshen(); });
  window.addEventListener('focus', () => freshen());
}
/** El dibujo del Pixel Lab de antes vivía SOLO en este navegador (o publicado a mano): pasa a tu Bytgon y, si todavía no habías elegido
    mascota, lo sigue siendo. Solo se quita de aquí cuando el servidor ya lo tiene. */
async function rescueLegacy() {
  let old = null, from = 'local'; try { old = JSON.parse(ls.get(LS_OLD) || 'null'); } catch {}
  if (!old && !S.boot.items.length && !S.boot.decided && S.boot.published) { try { const r = await fetch('/assets/dragon-custom.json', { cache: 'no-store' }); if (r.ok) { old = await r.json(); from = 'published'; } } catch {} }
  if (!old || C.problem(old)) return false;
  let doc; try { doc = C.fromJSON(old); } catch { return false; }
  doc.id = ''; doc.name = S.boot.items.length ? 'Mi dragón (de este navegador)' : 'Mi dragón'; const activate = !S.boot.decided;
  if (!(await createDoc(doc, { activate }))) return false;
  if (from === 'local') ls.del(LS_OLD);
  toast(activate ? 'Tu dibujo de antes está aquí, guardado en tu Bytgon, y sigue siendo tu mascota.' : 'Había un dibujo guardado solo en este navegador: ya está en «Mis dibujos».', { kind: 'ok', ms: 6500 });
  return true;
}
window.PixelLabBoot = async function ({ token }) {
  S.token = token; const b = await get('action=boot');
  if (!b.ok) { $('#pxBody').innerHTML = `<div class="px-load">${esc(b.error || 'No se ha podido abrir Pixel Lab.')}<br><button class="px-btn pri" type="button" onclick="location.reload()">Reintentar</button></div>`; return; }
  S.boot = b; shell();
  /* un borrador que no llegó al servidor (se cerró la página sin conexión) tiene preferencia */
  let draft = null; try { draft = JSON.parse(ls.get(LS_DRAFT) || 'null'); } catch {}
  if (draft && draft.doc && (!draft.id || b.items.some((x) => x.id === draft.id))) { try { const doc = C.fromJSON(draft.doc); doc.id = draft.id || ''; setDoc(doc, draft.base); S.dirty = true; saveSoon(); paintSaved(); return; } catch { ls.del(LS_DRAFT); } }
  if (await rescueLegacy()) return;
  if (!b.items.length) {
    let doc; try { doc = await houseDragon(); } catch { doc = C.newDoc({ w: 16, h: 16, name: 'Mi dibujo' }); }
    if (!(await createDoc(doc))) { setDoc(doc, null); S.saveErr = 'No se pudo guardar'; paintSaved(); }
    return;
  }
  let last = ''; try { last = (JSON.parse(ls.get(LS_UI) || '{}') || {}).last || ''; } catch {}
  const want = new URLSearchParams(location.search).get('d') || last; const id = b.items.some((x) => x.id === want) ? want : b.items[0].id;
  if (!(await openDoc(id, { fresh: true }))) await newDialog({ first: true });
};
