// assets/image-studio/app.js — Bytgon Image Studio 2 · controlador: estado (documento, selección, contexto, herramienta),
// transacciones con historial, sincronización con el motor, guardado (autoguardado con fusión, borrador local, sondeo del
// agente), comandos (paleta, menús, atajos) y arranque de módulos (herramientas, paneles, importación/exportación, IA).
import * as fabric from '../vendor/fabric-7.4.0.min.mjs';
import Kit, { $, $$, el, icon, esc, toast, undoToast, confirm, prompt as promptDlg, dialog, Shortcuts, Commands, store, debounce, theme, isMac, narrow, menu, describeCombo } from '../studio-kit/kit.js?v=2550';
import * as M from './model.js?v=255';
import { Engine, setFabric } from './engine.js?v=255';
import { History } from './history.js?v=255';
import { Fonts } from './fonts.js?v=255';
import { Sticky } from './styles.js?v=255';
import { makeGeometry } from './geometry.js?v=255';
import * as idb from '../vendor/idb-keyval-6.3.0.mjs';

export const IMS_V = '197';
export class App {
  constructor({ apiFn, root = document }) {
    this.apiFn = apiFn; this.root = root; this.doc = null; this.sel = new Set(); this.ctx = null; this.tool = 'select'; this.listeners = new Map(); this.serverRev = 0; this.baseJson = null; this.dirty = false; this.saving = false; this.savedAt = 0; this.pending = []; this.modules = {}; this.projectId = null; this.online = true; this.readOnly = false; this.sessionCost = 0; this.budget = store.get('ims_budget', { session: 2, warn: 1 });
    this.commands = new Commands({ storeKey: 'ims_cmd_recent' }); this.shortcuts = new Shortcuts({ when: () => !this.isEditingText() }); this.engine = null; this.history = null; this.fonts = new Fonts(this); this.sticky = new Sticky(this); this.geometry = null;
    this.saveSoon = debounce(() => this.saveNow().catch(() => {}), 1200); this.draftSoon = debounce(() => this.saveDraft(), 600); this.beforeSave = [];
  }
  /* ── eventos ── */
  on(ev, fn) { (this.listeners.get(ev) || this.listeners.set(ev, new Set()).get(ev)).add(fn); return () => this.listeners.get(ev).delete(fn); }
  emit(ev, data) { const s = this.listeners.get(ev); if (s) for (const fn of [...s]) { try { fn(data); } catch (e) { console.error('[ims] evento', ev, e); } } }
  /* ── API ── */
  async api(action, body = {}) { return this.apiFn(action, body); }
  async upload(fileOrBlob, { kind = 'image', name = 'archivo', project = '', layer = '' } = {}) { return this.apiFn('__upload', { file: fileOrBlob, kind, name, project, layer }); }
  isEditingText() { try { const o = this.engine && this.engine.canvas.getActiveObject(); return !!(o && o.isEditing); } catch { return false; } }
  layer(id) { return M.findLayer(this.doc, id); }
  layers(ids = this.sel) { return [...ids].map((id) => this.layer(id)).filter(Boolean); }
  artboard() { const a = M.artboards(this.doc); if (this.sel.size) { const first = this.layer([...this.sel][0]); if (first) { if (first.type === 'frame' && first.props.artboard) return first; const ab = M.parentArtboard(this.doc, first.id); if (ab) return ab; } } return a[0] || null; }
  /* ── arranque ── */
  async boot() {
    setFabric(fabric);
    try { if (window.paper) { const scope = new window.paper.PaperScope(); const cv = document.createElement('canvas'); cv.width = 10; cv.height = 10; scope.setup(cv); scope.settings.insertItems = false; this.geometry = makeGeometry(scope); } } catch (e) { console.warn('[ims] Paper.js no disponible', e); }
    this.engine = new Engine(this, { canvasEl: $('#imsCanvas', this.root), host: $('#imsStage', this.root) }); this.engine.geometry = this.geometry; this.engine.init();
    this.history = new History(this); this.history.onChange(() => this.emit('history'));
    await Promise.all([this.fonts.init(), this.sticky.loadServer().then((s) => { if (s && s.budget) this.budget = { ...this.budget, ...s.budget }; })]);
    this.registerCoreCommands(); this.bindCoreShortcuts(); this.bindCanvasEvents();
    for (const m of Object.values(this.modules)) { try { await m.install?.(this); } catch (e) { console.error('[ims] módulo', m.name, e); } }
    Kit.installTooltips(this.root);
    window.addEventListener('beforeunload', (e) => { if (this.dirty) { this.saveDraft(); e.preventDefault(); e.returnValue = ''; } });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.pollNow(); });
    window.addEventListener('online', () => { this.online = true; this.emit('net'); this.saveSoon(); }); window.addEventListener('offline', () => { this.online = false; this.emit('net'); });
    this.pollTimer = setInterval(() => this.pollNow(), 4000);
    window.IMS = this; this.emit('ready');
    const pid = new URL(location.href).searchParams.get('project') || store.get('ims_last_project', null);
    if (pid) { try { await this.loadProject(pid); } catch (e) { toast('No se pudo abrir el proyecto: ' + e.message, { kind: 'bad' }); this.openBrowser(); } } else this.openBrowser();
  }
  use(mod) { this.modules[mod.name] = mod; return this; }
  /* ── documento ── */
  async setDoc(doc, { rev = null, keepView = false, keepSel = false } = {}) {
    this.doc = M.normalize(M.migrate(doc)); this.projectId = this.doc.id; if (rev != null) this.serverRev = rev; else this.serverRev = this.doc.rev || 0; this.baseJson = JSON.stringify(this.doc); this.dirty = false;
    if (!keepSel) { this.sel = new Set(); this.ctx = null; } this.history.clear();
    await this.fonts.ensureDoc(this.doc).catch(() => {});
    await this.engine.renderAll(); if (!keepView) this.engine.fitAll();
    if (this.doc.brand && !store.get('ims_brand_applied:' + this.doc.id)) { /* el brand kit del proyecto fija los estilos iniciales */ this.sticky.applyBrand(this.doc.brand); store.set('ims_brand_applied:' + this.doc.id, 1); }
    const u = new URL(location.href); if (u.searchParams.get('project') !== this.doc.id) { u.searchParams.set('project', this.doc.id); history.replaceState(null, '', u); }
    this.emit('doc'); this.emit('selection'); this.emit('history'); this.emit('save');
  }
  async loadProject(id) {
    const r = await this.api('project_get', { id }); if (!r.ok) throw new Error(r.error || 'no encontrado');
    await this.setDoc(r.project, { rev: r.project.rev });
    toast(r.project.name, { kind: 'ok', ms: 1600, icon: 'folder-open' }); store.set('ims_last_project', id);
    try { const d = await idb.get('ims:draft:' + id); if (d && d.rev >= r.project.rev && d.ts > new Date(r.project.updatedAt).getTime() + 1500 && JSON.stringify(d.doc) !== JSON.stringify(r.project)) toast('Hay cambios sin guardar de la última sesión', { kind: 'warn', ms: 12000, action: { label: 'Recuperar', run: async () => { await this.setDoc(d.doc, { rev: this.serverRev, keepView: true }); this.markDirty(); } } }); } catch {}
  }
  async newProject(opts = {}) { const r = await this.api('project_create', opts); if (!r.ok) throw new Error(r.error || 'no se pudo crear'); await this.setDoc(r.project, { rev: r.project.rev }); store.set('ims_last_project', r.project.id); return r.project; }
  async openBrowser() { if (this.modules.panels && this.modules.panels.openProjects) return this.modules.panels.openProjects(this); }
  /* ── transacciones ── */
  txn(name, fn, { key = null, silent = false, resync = 'auto' } = {}) {
    if (this.readOnly) { toast('Proyecto de solo lectura', { kind: 'warn' }); return null; }
    const selBefore = [...this.sel]; let result; result = this.history.txn(name, fn, { key, selection: { before: selBefore, after: null } });
    const e = this.history.undoStack[this.history.undoStack.length - 1]; const ids = e && e.ts >= Date.now() - 50 ? this.history.affectedIds(e) : [];
    if (e) e.selAfter = [...this.sel];
    if (ids.length || resync === 'all') { if (resync === 'transform') this.engine.syncTransforms(ids); else this.engine.syncLayers(ids).then(() => { this.engine.selectIds([...this.sel].filter((id) => this.layer(id)), { silent: true }); }); }
    this.afterChange(ids, { silent }); return result;
  }
  /** Ejecuta ops del modelo (las mismas que usa el agente) dentro de una transacción */
  ops(name, list, opts = {}) { let res; this.txn(name, (doc) => { res = M.applyOps(doc, list, { geometry: this.geometry, vectorize: this.vectorizeSync || null }); const bad = res.filter((r) => !r.ok); if (bad.length && !opts.quiet) toast(bad[0].error || 'operación fallida', { kind: 'warn' }); }, opts); return res; }
  update(ids, props, name = 'Cambiar propiedades', key = null) { ids = [...ids]; if (!ids.length) return; const res = this.ops(name, [{ op: 'update', ids, props }], { key }); for (const id of ids) { const L = this.layer(id); if (L) this.sticky.learn(L, props); } return res; }
  afterChange(ids, { silent = false } = {}) { this.sel = new Set([...this.sel].filter((id) => this.layer(id))); this.markDirty(); this.emit('change', { ids }); if (!silent) this.emit('selection'); }
  markDirty() { this.dirty = true; this.emit('save'); this.saveSoon(); this.draftSoon(); }
  /* ── selección ── */
  select(ids, { add = false, toggle = false, silent = false, enterCtx = false } = {}) {
    ids = [...new Set([].concat(ids || []).filter((id) => this.layer(id)))];
    if (toggle) { const s = new Set(this.sel); for (const id of ids) s.has(id) ? s.delete(id) : s.add(id); this.sel = s; } else if (add) { this.sel = new Set([...this.sel, ...ids]); } else this.sel = new Set(ids);
    // nunca mezclar una capa con uno de sus ancestros
    for (const id of [...this.sel]) for (const a of M.ancestorsOf(this.doc, id)) if (this.sel.has(a.id)) this.sel.delete(id);
    if (enterCtx && ids.length === 1) { const e = M.findEntry(this.doc, ids[0]); if (e && e.parent && !(e.parent.type === 'frame' && e.parent.props.artboard)) this.ctx = e.parent.id; }
    this.engine.selectIds([...this.sel], { silent: true }); if (!silent) this.emit('selection');
  }
  deselect() { if (!this.sel.size && !this.ctx) return; this.sel = new Set(); this.engine.canvas.discardActiveObject(); this.engine.canvas.requestRenderAll(); this.emit('selection'); }
  selectAll() { const ctx = this.ctx ? this.layer(this.ctx) : (this.artboard() || null); const arr = ctx ? ctx.children : this.doc.layers.filter((L) => !(L.type === 'frame' && L.props.artboard)); this.select(arr.filter((L) => !L.locked && !L.hidden).map((L) => L.id)); }
  selectInverse() { const ctx = this.ctx ? this.layer(this.ctx) : this.artboard(); const arr = ctx ? ctx.children : this.doc.layers; this.select(arr.filter((L) => !this.sel.has(L.id) && !L.locked && !L.hidden).map((L) => L.id)); }
  selectSame(kind) { const ref = this.layers()[0]; if (!ref) return; const key = (L) => kind === 'fill' ? JSON.stringify(L.fills[0] || null) : kind === 'stroke' ? JSON.stringify((L.strokes[0] || {}).color || null) : kind === 'font' ? (L.type === 'text' ? L.props.font.family : null) : kind === 'effects' ? JSON.stringify(L.effects) : L.type; const k = key(ref); const out = []; M.walk(this.doc, (L) => { if (L.hidden || (L.type === 'frame' && L.props.artboard)) return; if (key(L) === k && (!L.children || L.type === 'frame')) out.push(L.id); }); this.select(out); }
  enter(id) { const L = this.layer(id); if (!L || !L.children) return; this.ctx = id; this.engine.hideEnteredBool(); this.engine.canvas.requestRenderAll(); this.deselect(); this.emit('ctx'); }
  exitCtx() { if (!this.ctx) { this.deselect(); return; } const cur = this.ctx; const e = M.findEntry(this.doc, cur); this.ctx = e && e.parent && !(e.parent.type === 'frame' && e.parent.props.artboard) ? e.parent.id : null; this.engine.hideEnteredBool(); this.select([cur]); this.emit('ctx'); }
  selectionBounds() { return M.selectionBounds(this.doc, [...this.sel]); }
  /* ── herramientas ── */
  setTool(name, opts = {}) { if (this.tool === name && !opts.force) return; const prev = this.tool; this.tool = name; this.emit('tool', { tool: name, prev }); }
  /* ── guardado ── */
  async saveNow({ withThumb = null } = {}) {
    if (!this.doc || !this.dirty || this.saving || !this.online || this.readOnly) return false;
    this.saving = true; this.emit('save');
    try {
      for (const fn of this.beforeSave) { try { await fn(); } catch (e) { console.warn('[ims] beforeSave', e); } }
      const needThumb = withThumb ?? (Date.now() - (this._thumbAt || 0) > 20000); let thumb = null; if (needThumb) { try { thumb = await this.engine.thumbnail(480); this._thumbAt = Date.now(); } catch {} }
      const r = await this.api('project_save', { id: this.doc.id, project: this.doc, if_rev: this.serverRev, base_rev: this.serverRev, note: 'guardado desde el estudio', thumb });
      if (r.ok) { this.serverRev = r.rev; this.doc.rev = r.rev; this.baseJson = JSON.stringify(this.doc); this.dirty = false; this.savedAt = Date.now(); idb.del('ims:draft:' + this.doc.id).catch(() => {}); if (r.merged && r.project) { const sel = [...this.sel]; await this.setDoc(r.project, { rev: r.rev, keepView: true, keepSel: true }); this.select(sel, { silent: true }); if (r.merged.conflicts && r.merged.conflicts.length) toast(`Fusionado con cambios del agente (${r.merged.conflicts.length} capa${r.merged.conflicts.length === 1 ? '' : 's'} en conflicto: mandan tus cambios)`, { kind: 'warn', ms: 6000 }); } }
      else if (r._status === 409 && r.project) { const mg = M.mergeDocs(JSON.parse(this.baseJson || 'null') || r.project, this.doc, r.project); const sel = [...this.sel]; await this.setDoc(mg.doc, { rev: r.rev, keepView: true, keepSel: true }); this.select(sel, { silent: true }); this.dirty = true; this.saveSoon(); }
      else throw new Error(r.error || 'no se pudo guardar');
    } catch (e) { console.warn('[ims] guardar', e); this.saveError = e.message; this.emit('save'); setTimeout(() => this.saveSoon(), 5000); return false; }
    finally { this.saving = false; this.emit('save'); }
    return true;
  }
  async saveDraft() { if (!this.doc || !this.dirty) return; try { await idb.set('ims:draft:' + this.doc.id, { rev: this.serverRev, ts: Date.now(), doc: this.doc }); } catch {} }
  async pollNow() { if (!this.doc || this.dirty || this.saving || document.visibilityState !== 'visible' || !this.online) return; try { const r = await this.api('project_rev', { id: this.doc.id }); if (r && r.ok && r.rev > this.serverRev) { const full = await this.api('project_get', { id: this.doc.id }); if (full.ok && !this.dirty) { const sel = [...this.sel]; const ctx = this.ctx; await this.setDoc(full.project, { rev: full.project.rev, keepView: true, keepSel: true }); this.ctx = ctx; this.select(sel, { silent: true }); this.emit('selection'); toast('El agente ha actualizado el diseño', { kind: 'info', ms: 2200, icon: 'bot' }); } } } catch {} }
  /* ── canvas → modelo (eventos de Fabric) ── */
  bindCanvasEvents() {
    const c = this.engine.canvas; const E = this.engine; let dragIds = null, moved = false, altDup = false;
    c.on('selection:created', (e) => this.onFabricSelection(e)); c.on('selection:updated', (e) => this.onFabricSelection(e)); c.on('selection:cleared', () => { if (E.suppress || this._toolSelecting || this.tool !== 'select') return; if (this.sel.size) { this.sel = new Set(); this.emit('selection'); } });
    c.on('object:moving', (e) => { if (!dragIds) { dragIds = this.activeIds(); this.history.begin(); moved = false; altDup = !!(e.e && e.e.altKey); if (altDup) this.duplicateInPlace(); } moved = true; this.applySnap(e, 'move'); this.liveSizeOf(e.target); });
    c.on('object:scaling', (e) => { if (!dragIds) { dragIds = this.activeIds(); this.history.begin(); } moved = true; this.applySnap(e, 'scale'); this.liveSizeOf(e.target); });
    c.on('object:rotating', (e) => { if (!dragIds) { dragIds = this.activeIds(); this.history.begin(); } moved = true; const t = e.target; if (e.e && e.e.shiftKey) { t.angle = Math.round(t.angle / 15) * 15; } E.liveSize = { x: E.toScreen(t.getCenterPoint()).x, y: E.toScreen(t.getCenterPoint()).y + 30, text: Math.round(M.normDeg(t.angle)) + '°' }; });
    c.on('object:skewing', () => { if (!dragIds) { dragIds = this.activeIds(); this.history.begin(); } moved = true; });
    c.on('object:modified', (e) => { E.snapLines = []; E.liveSize = null; E.measure = null; if (!dragIds) { dragIds = this.activeIds(); this.history.begin(); } const t = e.target; const objs = t && t.type === 'activeselection' ? t.getObjects() : [t]; const changed = E.commitTransforms(objs); if (e.action === 'resizing' && t && t.imsLayer && t.imsLayer.type === 'text') { const L = this.layer(t.imsId); if (L) { L.w = t.width; L.props.autoSize = 'auto-height'; E.syncTextBox(L, t); } } const name = ({ drag: 'Mover', scale: 'Escalar', scaleX: 'Escalar', scaleY: 'Escalar', rotate: 'Rotar', skewX: 'Sesgar', skewY: 'Sesgar', resizing: 'Redimensionar', corner: 'Esquinas', lineEnd: 'Línea' })[e.action] || 'Transformar'; const n = changed.length; this.history.commit(`${name}${n > 1 ? ' ' + n + ' capas' : ''}`, { selection: { before: dragIds, after: [...this.sel] } }); dragIds = null; moved = false; this.afterChange(changed); E.syncTransforms(changed); if (t && t.type === 'activeselection') { for (const o of objs) o.setCoords(); } c.requestRenderAll(); });
    c.on('mouse:up', () => { if (dragIds && !moved) { this.history.cancel(); dragIds = null; } E.snapLines = []; E.liveSize = null; E.measure = null; c.requestRenderAll(); });
    c.on('mouse:wheel', (e) => { const ev = e.e; ev.preventDefault(); const pt = { x: ev.offsetX, y: ev.offsetY }; if (ev.ctrlKey || ev.metaKey) { const f = Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0015)); E.zoomBy(f, pt); } else if (ev.shiftKey) E.pan(-(ev.deltaY || ev.deltaX), 0); else E.pan(-ev.deltaX, -ev.deltaY); });
    c.on('mouse:over', (e) => { const t = e.target; if (t && t.imsId && !t.imsArtboard) { E.hoverId = E.resolveTarget(t); } else E.hoverId = null; if (this.tool === 'select') c.requestRenderAll(); });
    c.on('mouse:out', () => { if (E.hoverId) { E.hoverId = null; c.requestRenderAll(); } });
    c.on('contextmenu', (e) => { const ev = e.e; ev.preventDefault(); const t = c.findTarget(ev); if (t && t.imsId && !t.imsArtboard) { const id = E.resolveTarget(t, { deep: ev.ctrlKey || ev.metaKey }); if (id && !this.sel.has(id)) this.select([id]); } this.emit('contextmenu', { e: ev, target: t }); });
  }
  activeIds() { const o = this.engine.canvas.getActiveObject(); if (!o) return [...this.sel]; return (o.type === 'activeselection' ? o.getObjects() : [o]).map((x) => x.imsId).filter(Boolean); }
  onFabricSelection(e) {
    if (this.engine.suppress || this._toolSelecting || this.tool !== 'select') return;
    const objs = this.engine.canvas.getActiveObjects(); if (!objs.length) return;
    const deep = e.e && (e.e.ctrlKey || e.e.metaKey); const ids = [...new Set(objs.map((o) => this.engine.resolveTarget(o, { deep })).filter((id) => id && this.layer(id)))]; if (!ids.length) return;
    const same = ids.length === this.sel.size && ids.every((id) => this.sel.has(id));
    if (!same) { this.sel = new Set(ids); for (const id of [...this.sel]) for (const a of M.ancestorsOf(this.doc, id)) if (this.sel.has(a.id)) this.sel.delete(id); const want = [...this.sel].flatMap((id) => this.engine.leafIds(id)); const have = objs.map((o) => o.imsId); if (want.length !== have.length || want.some((id) => !have.includes(id))) this.engine.selectIds([...this.sel], { silent: true }); }
    this.emit('selection');
  }
  applySnap(e, mode) {
    const E = this.engine; const t = e.target; if (!t || !this.doc.settings.snap || (this.doc.settings.snap.objects === false && !(this.doc.settings.grid && this.doc.settings.grid.snap))) { E.snapLines = []; return; }
    if (e.e && (e.e.ctrlKey || e.e.metaKey)) { E.snapLines = []; return; }
    const ids = this.activeIds(); const cands = E.snapCandidates(ids.flatMap((id) => [id, ...M.descendants(this.layer(id) || {}).map((d) => d.id)]));
    const br = t.getBoundingRect(); const rect = E.toScene({ x: br.left, y: br.top }); const rect2 = E.toScene({ x: br.left + br.width, y: br.top + br.height }); const R = { x: rect.x, y: rect.y, w: rect2.x - rect.x, h: rect2.y - rect.y };
    if (mode === 'move') { const s = E.snapRect(R, cands, { grid: this.doc.settings.grid && this.doc.settings.grid.snap ? this.doc.settings.grid : null }); if (s.dx || s.dy) { t.set({ left: t.left + s.dx, top: t.top + s.dy }); t.setCoords(); } E.snapLines = s.lines; if (this.doc.settings.snap.distances !== false && e.e && e.e.altKey) E.measure = E.distanceLines({ ...R, x: R.x + s.dx, y: R.y + s.dy }, ids); else E.measure = null; }
    else E.snapLines = [];
  }
  liveSizeOf(t) { if (!t) return; const br = t.getBoundingRect(); const w = t.width * Math.abs(t.scaleX), h = t.height * Math.abs(t.scaleY); const txt = t.type === 'activeselection' ? `${Math.round(br.width / this.engine.zoom)} × ${Math.round(br.height / this.engine.zoom)}` : `${Math.round(w)} × ${Math.round(h)}`; this.engine.liveSize = { x: br.left + br.width / 2, y: br.top + br.height + 8, text: txt }; }
  duplicateInPlace() { const ids = [...this.sel]; if (!ids.length) return; const res = this.ops('Duplicar', [{ op: 'duplicate', ids, inPlace: true, keepName: true }], { quiet: true }); const out = res && res[0] && res[0].ids; if (out) { /* la copia se queda; la selección arrastrada es la original */ } }
  /* ── acciones de capa (usadas por comandos, menús y paneles) ── */
  deleteSelection() { const ids = [...this.sel]; if (!ids.length) return; const names = ids.map((id) => (this.layer(id) || {}).name).filter(Boolean); this.ops(`Eliminar ${ids.length > 1 ? ids.length + ' capas' : (names[0] || 'capa')}`, [{ op: 'remove', ids }]); this.sel = new Set(); this.emit('selection'); undoToast(`${ids.length > 1 ? ids.length + ' capas eliminadas' : 'Capa eliminada'}`, () => this.undo()); }
  undo() { const e = this.history.undo(); if (!e) return; this.engine.renderAll().then(() => { const sel = (e.selBefore || []).filter((id) => this.layer(id)); this.sel = new Set(sel); this.engine.selectIds(sel, { silent: true }); this.emit('selection'); }); this.afterChange(this.history.affectedIds(e), { silent: true }); toast('Deshacer: ' + e.name, { kind: 'info', ms: 1200, icon: 'undo-2' }); }
  redo() { const e = this.history.redo(); if (!e) return; this.engine.renderAll().then(() => { const sel = (e.selAfter || []).filter((id) => this.layer(id)); this.sel = new Set(sel); this.engine.selectIds(sel, { silent: true }); this.emit('selection'); }); this.afterChange(this.history.affectedIds(e), { silent: true }); toast('Rehacer: ' + e.name, { kind: 'info', ms: 1200, icon: 'redo-2' }); }
  group(type = 'group') { const ids = [...this.sel]; if (!ids.length) return; if (type === 'bool' && ids.length < 2) { toast('Selecciona al menos dos formas', { kind: 'warn' }); return; } const res = this.ops({ group: 'Agrupar', frame: 'Crear marco', mask: 'Crear máscara', bool: 'Combinar formas' }[type], [{ op: 'group', ids, type, kind: this._boolKind || 'union', maskType: 'alpha' }]); const id = res && res[0] && res[0].id; if (id) this.select([id]); }
  ungroup() { const ids = [...this.sel].filter((id) => (this.layer(id) || {}).children); if (!ids.length) return; const res = this.ops('Desagrupar', [{ op: 'ungroup', ids }]); if (res && res[0] && res[0].ids) this.select(res[0].ids); }
  reorder(to) { const ids = [...this.sel]; if (!ids.length) return; this.ops({ front: 'Traer al frente', back: 'Enviar al fondo', forward: 'Adelante', backward: 'Atrás' }[to], [{ op: 'reorder', ids, to }]); }
  align(h, v, to) { const ids = [...this.sel]; if (!ids.length) return; this.ops('Alinear', [{ op: 'align', ids, h, v, to: to || (ids.length === 1 ? 'artboard' : 'selection') }]); }
  distribute(axis) { const ids = [...this.sel]; if (ids.length < 3) { toast('Selecciona al menos tres capas', { kind: 'warn' }); return; } this.ops('Distribuir', [{ op: 'distribute', ids, axis }]); }
  tidy() { const ids = [...this.sel]; if (ids.length < 2) return; this.ops('Ordenar', [{ op: 'tidy', ids, gap: 16 }]); }
  flip(axis) { const ids = [...this.sel]; if (!ids.length) return; this.ops(axis === 'h' ? 'Voltear horizontal' : 'Voltear vertical', [{ op: 'flip', ids, axis, together: ids.length > 1 }]); }
  rotateBy(deg) { const ids = [...this.sel]; if (!ids.length) return; this.ops(`Rotar ${deg}°`, [{ op: 'rotate', ids, by: deg, together: ids.length > 1 }]); }
  nudge(dx, dy) { const ids = [...this.sel]; if (!ids.length) return; this.ops('Mover', [{ op: 'move', ids, dx, dy }], { key: 'nudge:' + ids.join(','), quiet: true }); this.engine.syncTransforms(ids); }
  setOpacity(v) { const ids = [...this.sel]; if (!ids.length) return; this.ops('Opacidad', [{ op: 'set_opacity', ids, opacity: v }], { key: 'opacity:' + ids.join(',') }); }
  toggleLock() { const Ls = this.layers(); if (!Ls.length) return; const lock = !Ls.every((L) => L.locked); this.ops(lock ? 'Bloquear' : 'Desbloquear', [{ op: 'lock', ids: Ls.map((L) => L.id), locked: lock }]); }
  toggleHide() { const Ls = this.layers(); if (!Ls.length) return; const hide = !Ls.every((L) => L.hidden); this.ops(hide ? 'Ocultar' : 'Mostrar', [{ op: 'hide', ids: Ls.map((L) => L.id), hidden: hide }]); }
  duplicate() { const ids = [...this.sel]; if (!ids.length) return; const res = this.ops('Duplicar', [{ op: 'duplicate', ids, dx: 24, dy: 24 }]); if (res && res[0] && res[0].ids) this.select(res[0].ids); }
  async renameSelected() { const L = this.layers()[0]; if (!L) return; const name = await promptDlg({ title: 'Renombrar capa', value: L.name, label: 'Nombre' }); if (name != null && name !== L.name) this.ops('Renombrar', [{ op: 'rename', id: L.id, name }]); }
  boolean(kind) { const ids = [...this.sel]; if (ids.length < 2) { toast('Selecciona al menos dos formas', { kind: 'warn' }); return; } this._boolKind = kind; this.group('bool'); this._boolKind = null; }
  flatten() { const ids = [...this.sel]; if (!ids.length) return; const res = this.ops('Aplanar', [{ op: 'flatten', ids }]); if (res && res[0] && res[0].ids) this.select(res[0].ids); }
  outlineStroke() { const ids = [...this.sel].filter((id) => (this.layer(id) || { strokes: [] }).strokes.length); if (!ids.length) { toast('La selección no tiene trazo', { kind: 'warn' }); return; } this.ops('Contornear trazo', [{ op: 'outline_stroke', ids }]); }
  async offsetPath() { const ids = [...this.sel]; if (!ids.length) return; const v = await promptDlg({ title: 'Desplazar trazado', label: 'Cantidad en px (negativo encoge)', value: '10', type: 'number' }); if (v == null) return; this.ops('Desplazar trazado', [{ op: 'offset_path', ids, amount: Number(v) }]); }
  setCornerRadius(id, r, idx) { const L = this.layer(id); if (!L) return; const cur = Array.isArray(L.props.r) ? L.props.r : [0, 0, 0, 0]; const next = idx == null ? [r, r, r, r] : cur.map((v, i) => (i === idx ? r : v)); this.ops('Esquinas', [{ op: 'update', ids: [id], props: { r: next } }], { key: 'corner:' + id, quiet: true }); }
  setLineEnd(id, which, pt, shift) { const L = this.layer(id); if (!L || !L.props.line) return; const l = { ...L.props.line }; if (shift) { const ox = which === 'a' ? l.x2 : l.x1, oy = which === 'a' ? l.y2 : l.y1; const ang = Math.atan2(pt.y - oy, pt.x - ox); const snap = Math.round(ang / (Math.PI / 12)) * (Math.PI / 12); const len = Math.hypot(pt.x - ox, pt.y - oy); pt = { x: ox + Math.cos(snap) * len, y: oy + Math.sin(snap) * len }; } if (which === 'a') { l.x1 = pt.x; l.y1 = pt.y; } else { l.x2 = pt.x; l.y2 = pt.y; } this.ops('Línea', [{ op: 'update', ids: [id], props: { line: l } }], { key: 'line:' + id, quiet: true }); }
  onTextTyping(id, o) { if (!this.layer(id)) return; this.dirty = true; this.emit('save'); }
  onTextEdited(id, o) { const L = this.layer(id); if (!L) return; const before = this._textBefore != null ? this._textBefore : L.props.text; this.txn('Editar texto', (doc) => { const X = M.findLayer(doc, id); if (!X) return; X.props.text = o.text; X.w = o.width; X.h = o.height; const c = o.getCenterPoint(); X.x = c.x - X.w / 2; X.y = c.y - X.h / 2; if (!X.name || X.name === M.defaultName('text', { props: { text: before } })) X.name = M.defaultName('text', X); X.props.runs = this.stylesToRuns(o); }, { resync: 'transform' }); this._textBefore = null; }
  stylesToRuns(o) { const runs = []; const styles = o.styles || {}; const lines = String(o.text || '').split('\n'); let off = 0; for (let li = 0; li < lines.length; li++) { const ls = styles[li] || {}; for (let ci = 0; ci < lines[li].length; ci++) { const st = ls[ci]; if (!st || !Object.keys(st).length) continue; const style = {}; if (st.fill) style.color = st.fill; if (st.fontWeight) style.weight = st.fontWeight; if (st.fontStyle === 'italic') style.italic = true; if (st.fontSize) style.size = st.fontSize; if (st.fontFamily) style.family = st.fontFamily; if (st.underline) style.underline = true; if (st.linethrough) style.linethrough = true; if (st.textBackgroundColor) style.bg = st.textBackgroundColor; const gi = off + ci; const last = runs[runs.length - 1]; if (last && last.end === gi && JSON.stringify(last.style) === JSON.stringify(style)) last.end++; else runs.push({ start: gi, end: gi + 1, style }); } off += lines[li].length + 1; } return runs; }
  /* ── comandos ── */
  registerCoreCommands() {
    const C = this.commands; const has = () => this.sel.size > 0; const multi = () => this.sel.size > 1; const grp = () => this.layers().some((L) => L.children);
    C.add([
      { id: 'file.new', title: 'Nuevo proyecto', icon: 'file-plus', key: 'mod+alt+n', group: 'Archivo', run: () => this.modules.panels?.newProjectDialog(this) },
      { id: 'file.open', title: 'Abrir proyecto…', icon: 'folder-open', key: 'mod+o', group: 'Archivo', run: () => this.openBrowser() },
      { id: 'file.save', title: 'Guardar ahora', icon: 'save', key: 'mod+s', group: 'Archivo', run: async () => { this.dirty = true; const ok = await this.saveNow({ withThumb: true }); toast(ok ? 'Guardado' : 'No se pudo guardar', { kind: ok ? 'ok' : 'bad', ms: 1400 }); } },
      { id: 'file.export', title: 'Exportar…', icon: 'download', key: 'mod+shift+e', group: 'Archivo', run: () => this.modules.io?.exportDialog(this) },
      { id: 'file.import', title: 'Importar imágenes o SVG…', icon: 'image-plus', key: 'mod+shift+k', group: 'Archivo', run: () => this.modules.io?.importFiles(this) },
      { id: 'file.rename', title: 'Renombrar proyecto', icon: 'pencil', group: 'Archivo', run: async () => { const n = await promptDlg({ title: 'Nombre del proyecto', value: this.doc.name }); if (n) this.ops('Renombrar proyecto', [{ op: 'rename', name: n }]); } },
      { id: 'file.versions', title: 'Versiones del proyecto…', icon: 'history', group: 'Archivo', run: () => this.modules.panels?.versionsDialog(this) },
      { id: 'edit.undo', title: 'Deshacer', icon: 'undo-2', key: 'mod+z', group: 'Edición', when: () => this.history.canUndo, run: () => this.undo() },
      { id: 'edit.redo', title: 'Rehacer', icon: 'redo-2', key: 'mod+shift+z', group: 'Edición', when: () => this.history.canRedo, run: () => this.redo() },
      { id: 'edit.delete', title: 'Eliminar', icon: 'trash-2', key: 'del', group: 'Edición', when: has, run: () => this.deleteSelection() },
      { id: 'edit.duplicate', title: 'Duplicar', icon: 'copy', key: 'mod+d', group: 'Edición', when: has, run: () => this.duplicate() },
      { id: 'edit.selectAll', title: 'Seleccionar todo', icon: 'box-select', key: 'mod+a', group: 'Selección', run: () => this.selectAll() },
      { id: 'edit.selectNone', title: 'Deseleccionar', icon: 'square-dashed', key: 'esc', group: 'Selección', run: () => this.exitCtx(), hidden: true },
      { id: 'edit.selectInverse', title: 'Invertir selección', icon: 'square-dashed-mouse-pointer', key: 'mod+shift+a', group: 'Selección', run: () => this.selectInverse() },
      { id: 'sel.sameFill', title: 'Seleccionar mismo relleno', icon: 'paint-bucket', group: 'Selección', when: has, run: () => this.selectSame('fill') },
      { id: 'sel.sameStroke', title: 'Seleccionar mismo trazo', icon: 'pen-tool', group: 'Selección', when: has, run: () => this.selectSame('stroke') },
      { id: 'sel.sameFont', title: 'Seleccionar misma fuente', icon: 'type', group: 'Selección', when: () => this.layers().some((L) => L.type === 'text'), run: () => this.selectSame('font') },
      { id: 'sel.sameType', title: 'Seleccionar mismo tipo', icon: 'shapes', group: 'Selección', when: has, run: () => this.selectSame('type') },
      { id: 'layer.group', title: 'Agrupar', icon: 'group', key: 'mod+g', group: 'Capa', when: has, run: () => this.group('group') },
      { id: 'layer.ungroup', title: 'Desagrupar', icon: 'ungroup', key: 'mod+shift+g', group: 'Capa', when: grp, run: () => this.ungroup() },
      { id: 'layer.frame', title: 'Crear marco con la selección', icon: 'frame', key: 'mod+alt+g', group: 'Capa', when: has, run: () => this.group('frame') },
      { id: 'layer.mask', title: 'Usar como máscara', icon: 'blend', key: 'mod+alt+m', group: 'Capa', when: multi, run: () => this.group('mask') },
      { id: 'layer.rename', title: 'Renombrar capa', icon: 'pencil', key: 'mod+r', group: 'Capa', when: has, run: () => this.renameSelected() },
      { id: 'layer.lock', title: 'Bloquear / desbloquear', icon: 'lock', key: 'mod+shift+l', group: 'Capa', when: has, run: () => this.toggleLock() },
      { id: 'layer.hide', title: 'Ocultar / mostrar', icon: 'eye-off', key: 'mod+shift+h', group: 'Capa', when: has, run: () => this.toggleHide() },
      { id: 'layer.front', title: 'Traer al frente', icon: 'bring-to-front', key: 'mod+alt+bracketright', group: 'Orden', when: has, run: () => this.reorder('front') },
      { id: 'layer.back', title: 'Enviar al fondo', icon: 'send-to-back', key: 'mod+alt+bracketleft', group: 'Orden', when: has, run: () => this.reorder('back') },
      { id: 'layer.forward', title: 'Adelante', icon: 'arrow-up', key: 'mod+bracketright', group: 'Orden', when: has, run: () => this.reorder('forward') },
      { id: 'layer.backward', title: 'Atrás', icon: 'arrow-down', key: 'mod+bracketleft', group: 'Orden', when: has, run: () => this.reorder('backward') },
      { id: 'bool.union', title: 'Unir formas', icon: 'squares-unite', key: 'alt+shift+u', group: 'Formas', when: multi, run: () => this.boolean('union') },
      { id: 'bool.subtract', title: 'Restar formas', icon: 'squares-subtract', key: 'alt+shift+s', group: 'Formas', when: multi, run: () => this.boolean('subtract') },
      { id: 'bool.intersect', title: 'Intersecar formas', icon: 'squares-intersect', key: 'alt+shift+i', group: 'Formas', when: multi, run: () => this.boolean('intersect') },
      { id: 'bool.exclude', title: 'Excluir formas', icon: 'squares-exclude', key: 'alt+shift+e', group: 'Formas', when: multi, run: () => this.boolean('exclude') },
      { id: 'bool.flatten', title: 'Aplanar (convertir en trazado)', icon: 'vector-square', key: 'alt+shift+f', group: 'Formas', when: has, run: () => this.flatten() },
      { id: 'path.outline', title: 'Contornear trazo', icon: 'spline', key: 'mod+alt+o', group: 'Formas', when: has, run: () => this.outlineStroke() },
      { id: 'path.offset', title: 'Desplazar trazado…', icon: 'expand', group: 'Formas', when: has, run: () => this.offsetPath() },
      { id: 'arrange.left', title: 'Alinear a la izquierda', icon: 'align-start-vertical', key: 'alt+a', group: 'Alinear', when: has, run: () => this.align('left') },
      { id: 'arrange.hcenter', title: 'Centrar horizontalmente', icon: 'align-center-vertical', key: 'alt+h', group: 'Alinear', when: has, run: () => this.align('center') },
      { id: 'arrange.right', title: 'Alinear a la derecha', icon: 'align-end-vertical', key: 'alt+d', group: 'Alinear', when: has, run: () => this.align('right') },
      { id: 'arrange.top', title: 'Alinear arriba', icon: 'align-start-horizontal', key: 'alt+w', group: 'Alinear', when: has, run: () => this.align(null, 'top') },
      { id: 'arrange.vcenter', title: 'Centrar verticalmente', icon: 'align-center-horizontal', key: 'alt+v', group: 'Alinear', when: has, run: () => this.align(null, 'middle') },
      { id: 'arrange.bottom', title: 'Alinear abajo', icon: 'align-end-horizontal', key: 'alt+s', group: 'Alinear', when: has, run: () => this.align(null, 'bottom') },
      { id: 'arrange.center', title: 'Centrar en la mesa', icon: 'crosshair', key: 'alt+shift+c', group: 'Alinear', when: has, run: () => this.align('center', 'middle', 'artboard') },
      { id: 'arrange.disth', title: 'Distribuir horizontalmente', icon: 'align-horizontal-distribute-center', key: 'alt+shift+h', group: 'Alinear', when: () => this.sel.size > 2, run: () => this.distribute('h') },
      { id: 'arrange.distv', title: 'Distribuir verticalmente', icon: 'align-vertical-distribute-center', key: 'alt+shift+v', group: 'Alinear', when: () => this.sel.size > 2, run: () => this.distribute('v') },
      { id: 'arrange.tidy', title: 'Ordenar en rejilla', icon: 'layout-grid', key: 'mod+alt+t', group: 'Alinear', when: multi, run: () => this.tidy() },
      { id: 'arrange.flipH', title: 'Voltear horizontal', icon: 'flip-horizontal', key: 'shift+h', group: 'Transformar', when: has, run: () => this.flip('h') },
      { id: 'arrange.flipV', title: 'Voltear vertical', icon: 'flip-vertical', key: 'shift+v', group: 'Transformar', when: has, run: () => this.flip('v') },
      { id: 'arrange.rot90', title: 'Rotar 90°', icon: 'rotate-cw', key: 'mod+shift+r', group: 'Transformar', when: has, run: () => this.rotateBy(90) },
      { id: 'arrange.rotm90', title: 'Rotar -90°', icon: 'rotate-ccw', group: 'Transformar', when: has, run: () => this.rotateBy(-90) },
      { id: 'view.zoomIn', title: 'Acercar', icon: 'zoom-in', key: 'mod+equal,mod+plus,equal', group: 'Vista', run: () => this.engine.zoomBy(1.25) },
      { id: 'view.zoomOut', title: 'Alejar', icon: 'zoom-out', key: 'mod+minus,minus', group: 'Vista', run: () => this.engine.zoomBy(0.8) },
      { id: 'view.fit', title: 'Ajustar a la ventana', icon: 'maximize', key: 'shift+1', group: 'Vista', run: () => this.engine.fitAll() },
      { id: 'view.fitSel', title: 'Zoom a la selección', icon: 'scan', key: 'shift+2', group: 'Vista', when: has, run: () => this.engine.fitSelection() },
      { id: 'view.100', title: 'Zoom 100 %', icon: 'maximize-2', key: 'shift+0,mod+0', group: 'Vista', run: () => this.engine.zoom100() },
      { id: 'view.rulers', title: 'Reglas', icon: 'ruler', key: 'shift+r', group: 'Vista', run: () => { this.engine.showRulers = !this.engine.showRulers; store.set('ims_rulers', this.engine.showRulers); this.emit('viewport'); } },
      { id: 'view.grid', title: 'Cuadrícula', icon: 'grid-3x3', key: 'mod+quote', group: 'Vista', run: () => { this.doc.settings.grid.show = !this.doc.settings.grid.show; this.engine.canvas.requestRenderAll(); this.emit('view'); this.markDirty(); } },
      { id: 'view.snapGrid', title: 'Imán a la cuadrícula', icon: 'grid-2x2', key: 'mod+shift+quote', group: 'Vista', run: () => { this.doc.settings.grid.snap = !this.doc.settings.grid.snap; this.emit('view'); this.markDirty(); } },
      { id: 'view.snap', title: 'Imán a objetos (guías inteligentes)', icon: 'magnet', key: 'alt+mod+quote', group: 'Vista', run: () => { this.doc.settings.snap.objects = !this.doc.settings.snap.objects; this.emit('view'); this.markDirty(); } },
      { id: 'view.guides', title: 'Guías', icon: 'route', key: 'mod+semicolon', group: 'Vista', run: () => { this.engine.showGuides = !this.engine.showGuides; this.engine.canvas.requestRenderAll(); this.emit('view'); } },
      { id: 'view.clearGuides', title: 'Borrar todas las guías', icon: 'eraser', group: 'Vista', run: () => this.ops('Borrar guías', [{ op: 'set_guides', guides: [] }]) },
      { id: 'view.safe', title: 'Zonas seguras de la plataforma', icon: 'smartphone', key: 'shift+s', group: 'Vista', run: () => { const ab = this.artboard(); this.engine.safeZone = this.engine.safeZone ? null : (ab && M.SAFE_ZONES[ab.props.preset] ? ab.props.preset : 'ig_story'); this.engine.canvas.requestRenderAll(); this.emit('view'); } },
      { id: 'view.pixelGrid', title: 'Rejilla de píxeles al acercar', icon: 'grid-2x2', group: 'Vista', run: () => { this.engine.pixelGrid = !this.engine.pixelGrid; this.engine.canvas.requestRenderAll(); } },
      { id: 'view.theme', title: 'Cambiar tema día / noche', icon: 'sun-moon', key: 'mod+shift+t', group: 'Vista', run: () => theme.toggle() },
      { id: 'view.panels', title: 'Ocultar / mostrar paneles', icon: 'panel-left', key: 'mod+backslash', group: 'Vista', run: () => this.emit('togglePanels') },
      { id: 'canvas.resize', title: 'Tamaño de la mesa…', icon: 'scaling', key: 'mod+alt+c', group: 'Mesa', run: () => this.modules.panels?.resizeDialog(this) },
      { id: 'canvas.addArtboard', title: 'Añadir mesa', icon: 'square-plus', key: 'shift+a', group: 'Mesa', run: () => { const r = this.ops('Añadir mesa', [{ op: 'add_artboard' }]); if (r && r[0] && r[0].id) { this.select([r[0].id]); this.engine.fitAll(); } } },
      { id: 'help.shortcuts', title: 'Atajos de teclado', icon: 'keyboard', key: 'mod+slash,mod+shift+question', group: 'Ayuda', run: () => this.shortcuts.sheet() },
      { id: 'help.palette', title: 'Paleta de comandos', icon: 'command', key: 'mod+k,mod+p', group: 'Ayuda', run: () => this.commands.palette() },
      { id: 'help.agent', title: 'Copiar contexto para el agente', icon: 'bot', group: 'Ayuda', run: async () => { try { const r = await this.api('project_describe', { id: this.doc.id }); await Kit.copyText(`Proyecto Image Studio abierto: ${this.doc.id} (rev ${r.rev}). Edítalo con img_studio_ops. Estado actual:\n${r.describe}`); toast('Contexto copiado: pégaselo al agente en el chat', { kind: 'ok' }); } catch (e) { toast(e.message, { kind: 'bad' }); } } },
    ]);
    for (let i = 0; i <= 9; i++) C.add({ id: 'opacity.' + i, title: `Opacidad ${i === 0 ? 100 : i * 10} %`, group: 'Transformar', key: String(i), hidden: true, when: has, run: () => this.setOpacity(i === 0 ? 1 : i / 10) });
  }
  bindCoreShortcuts() {
    const S = this.shortcuts;
    for (const c of this.commands.all()) if (c.key) S.bind(c.key, () => this.commands.run(c.id), { desc: c.title, group: c.group, id: c.id, when: () => this.commands.enabled(c) });
    for (const c of this.commands.map.values()) if (c.hidden && c.key) S.bind(c.key, () => this.commands.run(c.id), { id: c.id, when: () => this.commands.enabled(c) });
    S.bind('left,right,up,down,shift+left,shift+right,shift+up,shift+down', (e) => { const step = e.shiftKey ? 10 : 1; const k = e.key.replace('Arrow', '').toLowerCase(); this.nudge(k === 'left' ? -step : k === 'right' ? step : 0, k === 'up' ? -step : k === 'down' ? step : 0); }, { desc: 'Mover 1 px (Shift: 10 px)', group: 'Edición', repeat: true, when: () => this.sel.size > 0 });
    S.bind('backspace', () => this.deleteSelection(), { when: () => this.sel.size > 0 });
    S.bind('enter', () => { const L = this.layers()[0]; if (!L) return; if (this.sel.size === 1 && L.children) this.enter(L.id); else if (L.type === 'text') this.modules.tools?.editText(this, L.id); else if (['path', 'rect', 'ellipse', 'polygon', 'star', 'line'].includes(L.type)) this.setTool('node'); }, { desc: 'Entrar en grupo / editar texto o nodos', group: 'Selección', when: () => this.sel.size === 1 });
    S.bind('tab,shift+tab', (e) => { const cur = this.layers()[0]; const arr = cur ? M.findEntry(this.doc, cur.id).siblings : (this.artboard() || { children: [] }).children; if (!arr.length) return; const i = cur ? arr.findIndex((L) => L.id === cur.id) : -1; const n = arr.length; const next = arr[((i + (e.shiftKey ? -1 : 1)) % n + n) % n]; if (next) this.select([next.id]); }, { desc: 'Capa siguiente / anterior', group: 'Selección' });
  }
}
