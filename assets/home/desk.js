// assets/home/desk.js — v216 · REJILLA DE ACCESOS QUE SE MUEVEN (ratón, dedo y teclado), con carpetas de un nivel
// =====================================================================================================================
// La usa el Inicio (/home.html) y está hecha para reutilizarse (el escritorio de Files Lab). No sabe nada de labs: recibe una lista
// de elementos { id, … } (una carpeta lleva además `items: [...]`) y una función que dice cómo se pinta cada uno.
//
//   const desk = createDesk(raíz, {
//     tile(item) → { href?, target?, cls?, html, label },   // html = lo de dentro de la ficha (icono + nombre)
//     canNest: true,                                        // ¿se pueden hacer carpetas soltando una ficha sobre otra?
//     onChange(items, por qué),                             // el orden (o el contenido de una carpeta) ha cambiado
//     onOpen(item, evento),                                 // se ha abierto una ficha (clic o toque sin arrastrar)
//     onRemove(item),                                       // se ha pulsado la ✕ de una ficha en modo edición
//     makeFolder(a, b) → carpeta,                           // crear la carpeta que resulta de soltar `a` sobre `b`
//   });
//   desk.set(items) · desk.items() · desk.setEditing(sí) · desk.editing · desk.destroy()
//
// Cómo se arrastra: con ratón, moviendo la ficha más de 6 px; con el dedo, manteniéndola pulsada ~380 ms (así desplazar la página
// con el dedo sigue funcionando). Soltar ENTRE fichas las reordena; mantener una ficha medio segundo SOBRE el centro de otra la
// mete en esa carpeta (o crea una). Esc cancela. Con teclado: en modo edición, Alt + flechas mueve la ficha enfocada.
// =====================================================================================================================
const LONG_MS = 380, INTO_MS = 520, MOVE_PX = 6, TOUCH_SLOP = 9;
const reduced = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } };

export function createDesk(root, opts = {}) {
  let list = [], editing = false, drag = null, pending = null, suppressClick = 0, alive = true;
  const byId = (id) => list.find((x) => x.id === id) || null;
  const tiles = () => Array.from(root.querySelectorAll(':scope > .hm-tile[data-id]'));

  function paint() {
    const active = document.activeElement && root.contains(document.activeElement) ? document.activeElement.getAttribute('data-id') : null;
    root.textContent = '';
    for (const it of list) {
      const t = opts.tile(it) || {}; const isLink = !!t.href && !editing;
      const el = document.createElement(isLink ? 'a' : 'button');
      el.className = 'hm-tile' + (t.cls ? ' ' + t.cls : ''); el.dataset.id = it.id; el.draggable = false;
      if (isLink) { el.href = t.href; if (t.target) { el.target = t.target; el.rel = 'noopener'; } } else el.type = 'button';
      if (t.label) { el.title = t.label; el.setAttribute('aria-label', t.label + (editing ? ' · Alt + flechas para moverlo' : '')); }
      el.innerHTML = t.html || '';
      if (opts.onRemove) { const rm = document.createElement('span'); rm.className = 'rm'; rm.setAttribute('role', 'button'); rm.setAttribute('aria-label', 'Quitar ' + (t.label || '')); rm.dataset.rm = '1'; rm.textContent = '✕'; el.appendChild(rm); }
      root.appendChild(el);
    }
    if (opts.after) { try { opts.after(root, editing); } catch { /* adorno */ } }
    root.classList.toggle('editing', editing);
    if (active) { const again = root.querySelector('.hm-tile[data-id="' + CSS.escape(active) + '"]'); if (again) again.focus({ preventScroll: true }); }
  }
  const commit = (why) => { const order = tiles().map((t) => byId(t.dataset.id)).filter(Boolean); const rest = list.filter((x) => !order.includes(x)); list = order.concat(rest); if (opts.onChange) opts.onChange(list.slice(), why); };

  /* ── animación al recolocar (FLIP): cada ficha sale de donde estaba ── */
  function flip(mutate) {
    if (reduced()) { mutate(); return; }
    const before = new Map(tiles().map((t) => [t, t.getBoundingClientRect()]));
    mutate();
    for (const t of tiles()) { const a = before.get(t); if (!a || t === (drag && drag.el)) continue; const b = t.getBoundingClientRect(); const dx = a.left - b.left, dy = a.top - b.top; if (!dx && !dy) continue;
      t.style.transition = 'none'; t.style.transform = `translate(${dx}px,${dy}px)`; requestAnimationFrame(() => { t.style.transition = 'transform .18s cubic-bezier(.2,.8,.2,1)'; t.style.transform = ''; setTimeout(() => { t.style.transition = ''; }, 200); }); }
  }

  /* ── arrastre ── */
  function begin(p) {
    const el = p.el, r = el.getBoundingClientRect();
    const ghost = el.cloneNode(true); ghost.classList.add('hm-ghost'); ghost.classList.remove('drag-src'); ghost.removeAttribute('data-id'); ghost.style.width = r.width + 'px'; ghost.style.height = r.height + 'px'; ghost.style.left = r.left + 'px'; ghost.style.top = r.top + 'px'; ghost.style.animation = 'none';
    document.body.appendChild(ghost);
    drag = { el, id: el.dataset.id, ghost, ox: p.x - r.left, oy: p.y - r.top, start: tiles().map((t) => t.dataset.id), into: null, intoAt: 0, intoTimer: 0, pointerId: p.pointerId, moved: false };
    el.classList.add('drag-src'); root.classList.add('dragging');
    try { el.setPointerCapture(p.pointerId); } catch { /* sin captura */ }
    try { if (p.touch && navigator.vibrate) navigator.vibrate(8); } catch { /* sin vibración */ }
    move(p.x, p.y);
  }
  function clearInto() { if (!drag) return; clearTimeout(drag.intoTimer); drag.intoTimer = 0; if (drag.into) drag.into.classList.remove('drop-into'); drag.into = null; drag.intoCand = null; }
  function move(x, y) {
    if (!drag) return;
    drag.ghost.style.left = (x - drag.ox) + 'px'; drag.ghost.style.top = (y - drag.oy) + 'px';
    /* desplazamiento automático cerca de los bordes */
    const edge = 56; drag.scrollV = y < edge ? -Math.ceil((edge - y) / 4) : y > innerHeight - edge ? Math.ceil((y - (innerHeight - edge)) / 4) : 0; if (drag.scrollV && !drag.raf) autoScroll();
    const under = document.elementFromPoint(x, y); const over = under && under.closest ? under.closest('.hm-tile[data-id]') : null;
    if (!over || over === drag.el || over.parentElement !== root) { if (!over || over.parentElement !== root) clearInto(); return; }
    const r = over.getBoundingClientRect(); const cx = (x - r.left) / r.width, cy = (y - r.top) / r.height;
    const central = cx > 0.28 && cx < 0.72 && cy > 0.15 && cy < 0.8;
    const src = byId(drag.id), dst = byId(over.dataset.id);
    const nestable = opts.canNest !== false && src && dst && !Array.isArray(src.items);
    if (central && nestable) {
      if (drag.intoCand !== over) { clearInto(); drag.intoCand = over; drag.intoTimer = setTimeout(() => { if (drag && drag.intoCand === over) { drag.into = over; over.classList.add('drop-into'); } }, INTO_MS); }
      return;
    }
    clearInto();
    const before = cx < 0.5; const ref = before ? over : over.nextElementSibling;
    if (ref === drag.el || (before && over.previousElementSibling === drag.el) || (!before && over.nextElementSibling === drag.el)) return;
    flip(() => root.insertBefore(drag.el, ref && ref.classList.contains('hm-tile') && ref.dataset.id ? ref : firstNonTile()));
    drag.moved = true;
  }
  const firstNonTile = () => Array.from(root.children).find((c) => !c.dataset.id) || null;
  function autoScroll() { if (!drag || !drag.scrollV) { if (drag) drag.raf = 0; return; } window.scrollBy(0, drag.scrollV); drag.raf = requestAnimationFrame(autoScroll); }
  function end(cancel) {
    if (!drag) return; const d = drag; drag = null; clearTimeout(d.intoTimer); cancelAnimationFrame(d.raf || 0);
    d.ghost.remove(); d.el.classList.remove('drag-src'); root.classList.remove('dragging'); if (d.into) d.into.classList.remove('drop-into');
    try { d.el.releasePointerCapture(d.pointerId); } catch { /* ya suelta */ }
    suppressClick = Date.now();
    if (cancel) { const map = new Map(tiles().map((t) => [t.dataset.id, t])); const stop = firstNonTile(); for (const id of d.start) { const t = map.get(id); if (t) root.insertBefore(t, stop); } return; }
    if (d.into) { const a = byId(d.id), b = byId(d.into.dataset.id); if (a && b && a !== b) {
        if (Array.isArray(b.items)) { b.items.push(a); list = list.filter((x) => x !== a); }
        else if (opts.makeFolder) { const f = opts.makeFolder(a, b); if (f) { const i = list.indexOf(b); list = list.filter((x) => x !== a && x !== b); list.splice(Math.min(i, list.length), 0, f); } }
        paint(); if (opts.onChange) opts.onChange(list.slice(), 'folder'); return; } }
    if (d.moved) commit('order');
  }

  /* ── oyentes ── */
  function onDown(e) {
    if (!alive || drag || e.button > 0) return; const el = e.target.closest && e.target.closest('.hm-tile[data-id]'); if (!el || el.parentElement !== root) return;
    if (e.target.closest('[data-rm]')) return;
    const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
    pending = { el, x: e.clientX, y: e.clientY, pointerId: e.pointerId, touch, timer: 0 };
    if (touch) pending.timer = setTimeout(() => { if (pending && pending.el === el) { const p = pending; pending = null; begin(p); } }, LONG_MS);
  }
  function onMove(e) {
    if (drag) { if (e.pointerId === drag.pointerId) { e.preventDefault(); move(e.clientX, e.clientY); } return; }
    if (!pending || e.pointerId !== pending.pointerId) return;
    const dx = e.clientX - pending.x, dy = e.clientY - pending.y, dist = Math.hypot(dx, dy);
    if (pending.touch) { if (dist > TOUCH_SLOP) { clearTimeout(pending.timer); pending = null; } return; }   /* el dedo se ha movido antes de tiempo: es un desplazamiento */
    if (dist > MOVE_PX) { const p = pending; pending = null; p.x = e.clientX; p.y = e.clientY; begin({ ...p, x: e.clientX - dx, y: e.clientY - dy }); move(e.clientX, e.clientY); }
  }
  function onUp(e) { if (pending) { clearTimeout(pending.timer); pending = null; } if (drag && e.pointerId === drag.pointerId) end(false); }
  function onCancel(e) { if (pending) { clearTimeout(pending.timer); pending = null; } if (drag && (!e || e.pointerId === drag.pointerId)) end(true); }
  function onTouchMove(e) { if (drag) e.preventDefault(); }           /* mientras se arrastra, la página no se desplaza con el dedo */
  function onContext(e) { if (drag || pending) e.preventDefault(); }
  function onKey(e) {
    if (e.key === 'Escape' && drag) { e.preventDefault(); end(true); return; }
    const el = e.target.closest && e.target.closest('.hm-tile[data-id]'); if (!el || el.parentElement !== root) return;
    if (editing && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault(); const all = tiles(), i = all.indexOf(el); let j = i;
      if (e.key === 'ArrowLeft') j = i - 1; else if (e.key === 'ArrowRight') j = i + 1;
      else { const r = el.getBoundingClientRect(); const cols = Math.max(1, all.filter((t) => Math.abs(t.getBoundingClientRect().top - r.top) < 4).length); j = i + (e.key === 'ArrowUp' ? -cols : cols); }
      j = Math.max(0, Math.min(all.length - 1, j)); if (j === i) return;
      flip(() => root.insertBefore(el, j > i ? all[j].nextElementSibling : all[j])); el.focus({ preventScroll: false }); commit('order'); return;
    }
    if (editing && (e.key === 'Delete' || e.key === 'Backspace') && opts.onRemove) { e.preventDefault(); const it = byId(el.dataset.id); if (it) opts.onRemove(it); }
  }
  function onClick(e) {
    const el = e.target.closest && e.target.closest('.hm-tile[data-id]'); if (!el || el.parentElement !== root) return;
    if (Date.now() - suppressClick < 350) { e.preventDefault(); e.stopPropagation(); return; }            /* era el final de un arrastre */
    const it = byId(el.dataset.id); if (!it) return;
    if (e.target.closest('[data-rm]')) { e.preventDefault(); e.stopPropagation(); if (opts.onRemove) opts.onRemove(it); return; }
    if (opts.onOpen) opts.onOpen(it, e, el);
  }
  root.addEventListener('pointerdown', onDown);
  root.addEventListener('pointermove', onMove);
  root.addEventListener('pointerup', onUp);
  root.addEventListener('pointercancel', onCancel);
  root.addEventListener('touchmove', onTouchMove, { passive: false });
  root.addEventListener('contextmenu', onContext);
  root.addEventListener('keydown', onKey);
  root.addEventListener('click', onClick);
  root.addEventListener('dragstart', (e) => e.preventDefault());
  const onDocKey = (e) => { if (e.key === 'Escape' && drag) { e.preventDefault(); end(true); } };
  document.addEventListener('keydown', onDocKey);
  const onBlur = () => onCancel(null);
  window.addEventListener('blur', onBlur);

  return {
    set(items) { list = Array.isArray(items) ? items.slice() : []; if (drag) end(true); paint(); },
    items() { return list.slice(); },
    setEditing(on) { on = !!on; if (on === editing) return; editing = on; if (drag) end(true); paint(); },
    get editing() { return editing; },
    get dragging() { return !!drag; },
    repaint: paint,
    destroy() { alive = false; if (drag) end(true); document.removeEventListener('keydown', onDocKey); window.removeEventListener('blur', onBlur); root.textContent = ''; },
  };
}
