// assets/image-studio/history.js — Bytgon Image Studio 2 · historial por comandos (sin snapshots del documento entero).
// Cada transacción guarda SOLO las capas que cambiaron (antes/después, con su posición en el árbol) y las propiedades del
// documento que cambiaron. Coalescencia por clave (400 ms) para sliders/arrastres, redo preservado hasta una acción nueva,
// 200 pasos, nombres legibles («Mover 3 capas»), marcas con nombre (checkpoints) y miniaturas opcionales.
import { indexDoc, findEntry, findLayer, clone, refitGroups } from './model.js?v=255';

const DOC_KEYS = ['name', 'settings', 'brand', 'styles'];
function snapshot(doc) { const idx = indexDoc(doc); const m = new Map(); for (const [id, e] of idx) m.set(id, { json: JSON.stringify(stripKids(e.layer)), parent: e.parent ? e.parent.id : null, index: e.index }); return { layers: m, doc: Object.fromEntries(DOC_KEYS.map((k) => [k, JSON.stringify(doc[k] ?? null)])) }; }
function stripKids(L) { if (!L.children) return L; const { children, ...rest } = L; rest.__kids = children.map((c) => c.id); return rest; }
function diff(a, b) {
  const changed = [], added = [], removed = [];
  for (const [id, B] of b.layers) { const A = a.layers.get(id); if (!A) added.push({ id, after: B }); else if (A.json !== B.json || A.parent !== B.parent || A.index !== B.index) changed.push({ id, before: A, after: B }); }
  for (const [id, A] of a.layers) if (!b.layers.has(id)) removed.push({ id, before: A });
  const docChanges = {}; for (const k of DOC_KEYS) if (a.doc[k] !== b.doc[k]) docChanges[k] = { before: a.doc[k], after: b.doc[k] };
  return { changed, added, removed, doc: docChanges, empty: !changed.length && !added.length && !removed.length && !Object.keys(docChanges).length };
}
/** Reconstruye una capa desde su JSON plano; devuelve la capa y los ids de sus hijos (se reenganchan después) */
function reviveLayer(entry) { const L = JSON.parse(entry.json); const kids = L.__kids || null; delete L.__kids; if (kids) L.children = []; return { L, kids }; }
/** Aplica un estado (mapa id→entrada) de un conjunto de ids al documento: quita las capas afectadas y las vuelve a insertar en su sitio */
function applyState(doc, ids, state) {
  // 1) quitar del árbol todas las capas afectadas (recordando sus hijos vivos para reengancharlos)
  const pool = new Map(); const detach = (id) => { const e = findEntry(doc, id); if (e) { e.siblings.splice(e.index, 1); for (const k of e.layer.children || []) pool.set(k.id, k); pool.set(id, e.layer); } };
  for (const id of ids) detach(id);
  // 2) construir las capas del estado objetivo y reenganchar hijos (reconstruidos o vivos)
  const built = new Map(), kidsOf = new Map(); const order = [...ids].filter((id) => state.has(id));
  for (const id of order) { const { L, kids } = reviveLayer(state.get(id)); built.set(id, L); if (kids) kidsOf.set(id, kids); }
  for (const [id, kids] of kidsOf) built.get(id).children = kids.map((k) => built.get(k) || pool.get(k)).filter(Boolean);
  // 3) insertar las de primer nivel (las que no van dentro de otra reconstruida) en orden de índice
  const byParent = new Map(); for (const id of order) { const ent = state.get(id); if (ent.parent && built.has(ent.parent)) continue; const key = ent.parent || ''; (byParent.get(key) || byParent.set(key, []).get(key)).push({ id, ent }); }
  for (const [parentId, list] of byParent) { list.sort((a, b) => a.ent.index - b.ent.index); for (const { id, ent } of list) { const arr = parentId ? (findLayer(doc, parentId) || {}).children : doc.layers; if (!arr) { doc.layers.push(built.get(id)); continue; } if (arr.some((x) => x.id === id)) continue; arr.splice(Math.min(ent.index, arr.length), 0, built.get(id)); } }
  refitGroups(doc);
}
export class History {
  constructor(app, { limit = 200, coalesceMs = 400 } = {}) { this.app = app; this.limit = limit; this.coalesceMs = coalesceMs; this.undoStack = []; this.redoStack = []; this.marks = []; this.listeners = new Set(); this._open = null; }
  get doc() { return this.app.doc; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of this.listeners) { try { fn(this); } catch {} } }
  get canUndo() { return this.undoStack.length > 0; } get canRedo() { return this.redoStack.length > 0; }
  /** Ejecuta fn(doc) y registra la diferencia. key: coalesce (p. ej. 'opacity:l_1'); quiet: no marca el documento como cambiado */
  txn(name, fn, { key = null, selection = null } = {}) {
    const before = snapshot(this.doc); let result;
    try { result = fn(this.doc); } catch (e) { console.error('[historia] fallo en', name, e); throw e; }
    const after = snapshot(this.doc); const d = diff(before, after);
    if (d.empty) return result;
    const entry = { name, ts: Date.now(), key, before, after, diff: d, selBefore: selection ? selection.before : null, selAfter: selection ? selection.after : null };
    const last = this.undoStack[this.undoStack.length - 1];
    if (key && last && last.key === key && entry.ts - last.ts < this.coalesceMs * 4 && Date.now() - last.firstTs < 60000) { last.after = after; last.diff = diff(last.before, after); last.ts = entry.ts; last.name = name; if (selection) last.selAfter = selection.after; }
    else { entry.firstTs = entry.ts; this.undoStack.push(entry); if (this.undoStack.length > this.limit) this.undoStack.shift(); this.redoStack = []; }
    this.emit(); return result;
  }
  /** Transacción abierta para arrastres: begin() toma el «antes», commit(name) cierra; cancel() restaura */
  begin() { this._open = { before: snapshot(this.doc) }; }
  commit(name, { selection = null } = {}) { if (!this._open) return false; const before = this._open.before; this._open = null; const after = snapshot(this.doc); const d = diff(before, after); if (d.empty) return false; this.undoStack.push({ name, ts: Date.now(), firstTs: Date.now(), key: null, before, after, diff: d, selBefore: selection ? selection.before : null, selAfter: selection ? selection.after : null }); if (this.undoStack.length > this.limit) this.undoStack.shift(); this.redoStack = []; this.emit(); return true; }
  cancel() { if (!this._open) return; const before = this._open.before; this._open = null; const cur = snapshot(this.doc); const d = diff(cur, before); this._apply(d, 'after'); this.emit(); }
  _apply(d, dir) {
    // dir 'before' → volver al estado anterior; 'after' → al posterior
    const ids = new Set(); for (const c of d.changed) ids.add(c.id); for (const a of d.added) ids.add(a.id); for (const r of d.removed) ids.add(r.id);
    const target = new Map(); for (const c of d.changed) target.set(c.id, c[dir]); if (dir === 'before') for (const r of d.removed) target.set(r.id, r.before); else for (const a of d.added) target.set(a.id, a.after);
    applyState(this.doc, ids, target);
    for (const [k, v] of Object.entries(d.doc)) this.doc[k] = JSON.parse(v[dir]);
  }
  undo() { const e = this.undoStack.pop(); if (!e) return null; this._apply(e.diff, 'before'); this.redoStack.push(e); this.emit(); return e; }
  redo() { const e = this.redoStack.pop(); if (!e) return null; this._apply(e.diff, 'after'); this.undoStack.push(e); this.emit(); return e; }
  /** Vuelve a un índice de la pila (0 = estado inicial) */
  goTo(index) { while (this.undoStack.length > index) { if (!this.undo()) break; } while (this.undoStack.length < index && this.redoStack.length) { this.redo(); } }
  mark(name) { this.marks.push({ name: name || 'Marca ' + (this.marks.length + 1), at: this.undoStack.length, ts: Date.now() }); this.emit(); }
  list() { return this.undoStack.map((e, i) => ({ i: i + 1, name: e.name, ts: e.ts, layers: e.diff.changed.length + e.diff.added.length + e.diff.removed.length, thumb: e.thumb || null, mark: this.marks.find((m) => m.at === i + 1) || null })); }
  clear() { this.undoStack = []; this.redoStack = []; this.marks = []; this._open = null; this.emit(); }
  affectedIds(e) { const s = new Set(); for (const c of e.diff.changed) s.add(c.id); for (const a of e.diff.added) s.add(a.id); for (const r of e.diff.removed) s.add(r.id); return [...s]; }
}
export { snapshot as snapshotDoc, diff as diffSnapshots };
