// assets/video-studio/history.js — historial por comandos con nombre sobre el documento bvs-3. Cada transacción guarda una
// copia del estado anterior (restaurada EN SITIO para conservar la identidad del objeto app.p que comparten los módulos),
// fusiona transacciones consecutivas con la misma clave (arrastres y deslizadores) y recuerda la selección.
import * as M from './model.js';
const restoreInto = (target, src) => { for (const k of Object.keys(target)) delete target[k]; Object.assign(target, src); };
export class History {
  constructor(app, { limit = 150, coalesceMs = 1200 } = {}) { this.app = app; this.limit = limit; this.coalesceMs = coalesceMs; this.undoStack = []; this.redoStack = []; this.listeners = new Set(); this.lastName = ''; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of [...this.listeners]) { try { fn(); } catch (e) { console.error('[vs] historial', e); } } }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoName() { const e = this.undoStack[this.undoStack.length - 1]; return e ? e.name : ''; }
  get redoName() { const e = this.redoStack[this.redoStack.length - 1]; return e ? e.name : ''; }
  entries() { return this.undoStack.map((e, i) => ({ i, name: e.name, at: e.at })); }
  clear() { this.undoStack = []; this.redoStack = []; this.emit(); }
  /** ejecuta fn(project) como transacción con nombre; `key` fusiona transacciones consecutivas (≤ coalesceMs) en una sola entrada */
  txn(name, fn, { key = null, selection = null } = {}) {
    const app = this.app; if (!app.p) return undefined; const now = Date.now(); const top = this.undoStack[this.undoStack.length - 1];
    /* v208: durante un arrastre (misma clave) la entrada ya tiene su «antes»: no se vuelve a copiar el proyecto entero en cada
       movimiento del ratón (era una copia JSON completa 60 veces por segundo: tirones en proyectos grandes) */
    const merge = !!(key && top && top.key === key && now - top.at < this.coalesceMs); const before = merge ? null : M.clone(app.p);
    let res; try { res = fn(app.p); } catch (e) { if (before) restoreInto(app.p, before); throw e; }
    if (merge) { top.at = now; top.name = name; }
    else { this.undoStack.push({ name, key, at: now, before, selection: selection || [...app.sel] }); if (this.undoStack.length > this.limit) this.undoStack.shift(); }
    this.redoStack = []; this.lastName = name; this.emit(); return res;
  }
  /** marca el fin de un arrastre: la siguiente transacción con la misma clave empieza una entrada nueva */
  breakCoalesce() { const top = this.undoStack[this.undoStack.length - 1]; if (top) top.at = 0; }
  undo() { const e = this.undoStack.pop(); if (!e) return null; const app = this.app; this.redoStack.push({ name: e.name, key: e.key, at: Date.now(), after: M.clone(app.p), selection: [...app.sel] }); restoreInto(app.p, e.before); app.sel = new Set(e.selection.filter((id) => M.findClip(app.p, id))); this.emit(); return e.name; }
  redo() { const r = this.redoStack.pop(); if (!r) return null; const app = this.app; this.undoStack.push({ name: r.name, key: r.key, at: 0, before: M.clone(app.p), selection: [...app.sel] }); restoreInto(app.p, r.after); app.sel = new Set(r.selection.filter((id) => M.findClip(app.p, id))); this.emit(); return r.name; }
  /** vuelve a un punto concreto del historial (índice de entries()) */
  jumpTo(i) { let n = null; while (this.undoStack.length > i + 1) n = this.undo(); return n; }
}
