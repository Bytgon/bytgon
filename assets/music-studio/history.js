// assets/music-studio/history.js — historial por comandos con nombre sobre el documento mus-2 (mismo diseño que Video Studio 2):
// cada transacción guarda una copia del estado anterior (restaurada EN SITIO para conservar la identidad de app.p), fusiona
// transacciones consecutivas con la misma clave (arrastres, deslizadores, knobs) y recuerda la selección (notas o clips).
import * as M from './model.js';
const restoreInto = (target, src) => { for (const k of Object.keys(target)) delete target[k]; Object.assign(target, src); };
export class History {
  constructor(app, { limit = 200, coalesceMs = 1200 } = {}) { this.app = app; this.limit = limit; this.coalesceMs = coalesceMs; this.undoStack = []; this.redoStack = []; this.listeners = new Set(); this.lastName = ''; }
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of [...this.listeners]) { try { fn(); } catch (e) { console.error('[ms] historial', e); } } }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoName() { const e = this.undoStack[this.undoStack.length - 1]; return e ? e.name : ''; }
  get redoName() { const e = this.redoStack[this.redoStack.length - 1]; return e ? e.name : ''; }
  entries() { return this.undoStack.map((e, i) => ({ i, name: e.name, at: e.at })); }
  clear() { this.undoStack = []; this.redoStack = []; this.emit(); }
  snapshotSel() { return this.app.sel ? this.app.sel.snapshot() : null; }
  /** ejecuta fn(project) como transacción con nombre; `key` fusiona transacciones consecutivas (≤ coalesceMs) en una sola entrada */
  txn(name, fn, { key = null } = {}) {
    const app = this.app; if (!app.p) return undefined; const now = Date.now(); const before = M.clone(app.p);
    let res; try { res = fn(app.p); } catch (e) { restoreInto(app.p, before); throw e; }
    const top = this.undoStack[this.undoStack.length - 1];
    if (key && top && top.key === key && now - top.at < this.coalesceMs) { top.at = now; top.name = name; }
    else { this.undoStack.push({ name, key, at: now, before, selection: this.snapshotSel() }); if (this.undoStack.length > this.limit) this.undoStack.shift(); }
    this.redoStack = []; this.lastName = name; this.emit(); return res;
  }
  breakCoalesce() { const top = this.undoStack[this.undoStack.length - 1]; if (top) top.at = 0; }
  undo() { const e = this.undoStack.pop(); if (!e) return null; const app = this.app; this.redoStack.push({ name: e.name, key: e.key, at: Date.now(), after: M.clone(app.p), selection: this.snapshotSel() }); restoreInto(app.p, e.before); if (app.sel && e.selection) app.sel.restore(e.selection); this.emit(); return e.name; }
  redo() { const r = this.redoStack.pop(); if (!r) return null; const app = this.app; this.undoStack.push({ name: r.name, key: r.key, at: 0, before: M.clone(app.p), selection: this.snapshotSel() }); restoreInto(app.p, r.after); if (app.sel && r.selection) app.sel.restore(r.selection); this.emit(); return r.name; }
  jumpTo(i) { let n = null; while (this.undoStack.length > i + 1) n = this.undo(); return n; }
}
