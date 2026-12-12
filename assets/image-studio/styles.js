// assets/image-studio/styles.js — Bytgon Image Studio 2 · estilos PEGAJOSOS por herramienta (el color se elige ANTES de
// pintar y no se restablece nunca), colores recientes y del documento, estilos de texto y de efectos guardados, Brand Kit
// como origen de los estilos iniciales del proyecto. Persistencia en localStorage + servidor (settings) + documento.
import { store, recentColors } from '../studio-kit/kit.js?v=2550';
import * as M from './model.js?v=255';

export const TOOL_DEFAULTS = {
  brush: { color: '#0c36ad', size: 12, hardness: 0.85, opacity: 1, flow: 1, smoothing: 0.4, pressure: true, spacing: 0.15 },
  pencil: { color: '#0c0d0d', size: 3, smoothing: 2.5, fill: null },
  eraser: { size: 24, hardness: 0.9, opacity: 1 },
  pen: { stroke: '#0c0d0d', strokeWidth: 2, fill: null },
  rect: { fill: '#dfe4ee', stroke: null, strokeWidth: 0, r: 0 },
  ellipse: { fill: '#dfe4ee', stroke: null, strokeWidth: 0 },
  polygon: { fill: '#dfe4ee', stroke: null, strokeWidth: 0, sides: 6 },
  star: { fill: '#FFDA40', stroke: null, strokeWidth: 0, points: 5, inner: 0.5 },
  line: { stroke: '#0c0d0d', strokeWidth: 3, caps: ['none', 'none'] },
  arrow: { stroke: '#0c0d0d', strokeWidth: 3, caps: ['none', 'arrow'] },
  text: { fill: '#0c0d0d', family: 'Inter', size: 48, weight: 400, italic: false, align: 'left', lineHeight: 1.2, letterSpacing: 0 },
  frame: { fill: '#ffffff', clip: true },
  bucket: { color: '#0c36ad', tolerance: 24, contiguous: true },
  wand: { tolerance: 32, contiguous: true },
  gradient: { stops: [{ offset: 0, color: '#0c36ad' }, { offset: 1, color: '#27d3f5' }] },
};
export class Sticky {
  constructor(app) { this.app = app; this.byTool = { ...TOOL_DEFAULTS, ...(store.get('ims_sticky', {}) || {}) }; this.global = store.get('ims_sticky_global', { linkColors: false }); this.textStyles = store.get('ims_text_styles', []); this.effectPresets = store.get('ims_effect_presets', []); }
  get(tool) { return { ...(TOOL_DEFAULTS[tool] || {}), ...(this.byTool[tool] || {}) }; }
  set(tool, patch) { this.byTool[tool] = { ...this.get(tool), ...patch }; store.set('ims_sticky', this.byTool); const c = patch && (patch.color || patch.fill || patch.stroke); if (this.global.linkColors && c) { for (const t of Object.keys(TOOL_DEFAULTS)) { if (t === tool) continue; const cur = this.byTool[t] || {}; if ('color' in TOOL_DEFAULTS[t]) cur.color = c; if ('fill' in TOOL_DEFAULTS[t] && TOOL_DEFAULTS[t].fill) cur.fill = c; if ('stroke' in TOOL_DEFAULTS[t] && TOOL_DEFAULTS[t].stroke) cur.stroke = c; this.byTool[t] = cur; } store.set('ims_sticky', this.byTool); } if (c) recentColors.push(c); this.app.emit('sticky', tool); this.syncServer(); }
  /** Al cambiar una propiedad en el inspector, la herramienta correspondiente la recuerda (como tldraw) */
  learn(L, patch) { const t = L.type === 'polygon' ? 'polygon' : L.type; if (!TOOL_DEFAULTS[t]) return; const p = {}; if (patch.fill !== undefined && 'fill' in TOOL_DEFAULTS[t]) p.fill = patch.fill; if (patch.stroke !== undefined && 'stroke' in TOOL_DEFAULTS[t]) p.stroke = patch.stroke; if (patch.strokeWidth !== undefined && 'strokeWidth' in TOOL_DEFAULTS[t]) p.strokeWidth = patch.strokeWidth; if (L.type === 'text') { if (patch.fontFamily) p.family = patch.fontFamily; if (patch.fontSize) p.size = patch.fontSize; if (patch.fontWeight) p.weight = patch.fontWeight; if (patch.fill) p.fill = patch.fill; } if (Object.keys(p).length) { this.byTool[t] = { ...this.get(t), ...p }; store.set('ims_sticky', this.byTool); this.app.emit('sticky', t); } }
  reset(tool) { if (tool) delete this.byTool[tool]; else this.byTool = {}; store.set('ims_sticky', this.byTool); this.app.emit('sticky', tool); }
  setGlobal(patch) { this.global = { ...this.global, ...patch }; store.set('ims_sticky_global', this.global); }
  /** El Brand Kit fija los colores iniciales de las herramientas en este proyecto */
  applyBrand(brand) { if (!brand || !brand.colors || !brand.colors.length) return; const [c0, c1] = brand.colors; this.set('brush', { color: c0 }); this.set('rect', { fill: c1 || c0 }); this.set('ellipse', { fill: c1 || c0 }); this.set('star', { fill: c1 || c0 }); this.set('line', { stroke: c0 }); this.set('arrow', { stroke: c0 }); this.set('pen', { stroke: c0 }); if (brand.fonts && brand.fonts[0]) this.set('text', { family: brand.fonts[0], fill: brand.colors[brand.colors.length - 1] || c0 }); }
  syncServer() { clearTimeout(this._t); this._t = setTimeout(() => { this.app.api('settings_save', { settings: { nextStyle: { byTool: this.byTool, global: this.global } } }).catch(() => {}); }, 2000); }
  async loadServer() { try { const r = await this.app.api('settings_get'); const ns = r.settings && r.settings.nextStyle; if (ns && ns.byTool && !Object.keys(store.get('ims_sticky', {}) || {}).length) { this.byTool = { ...TOOL_DEFAULTS, ...ns.byTool }; store.set('ims_sticky', this.byTool); } return r.settings || {}; } catch { return {}; } }
  docColors() { return M.docColors(this.app.doc).map((c) => c.color).filter((c) => !/^rgba\(0,\s*0,\s*0,\s*0\)$/.test(c)).slice(0, 24); }
  selectionColors() { if (!this.app.sel.size) return []; return M.docColors(this.app.doc, [...this.app.sel]).map((c) => c.color); }
  saveTextStyle(name, L) { const f = L.props.font; const st = { id: 'ts_' + Date.now().toString(36), name: name || `${f.family} ${Math.round(f.size)}`, font: { ...f }, align: L.props.align, fill: L.fills[0] ? L.fills[0].color : '#0c0d0d' }; this.textStyles.push(st); store.set('ims_text_styles', this.textStyles); return st; }
  removeTextStyle(id) { this.textStyles = this.textStyles.filter((s) => s.id !== id); store.set('ims_text_styles', this.textStyles); }
  saveEffectPreset(name, effects) { const p = { id: 'fx_' + Date.now().toString(36), name: name || 'Efecto', effects: JSON.parse(JSON.stringify(effects)) }; this.effectPresets.push(p); store.set('ims_effect_presets', this.effectPresets); return p; }
}
/** Efectos de texto, expresados como rellenos/trazos/efectos del modelo */
export const TEXT_EFFECTS = {
  none: { name: 'Ninguno', apply: (L) => { L.strokes = []; L.effects = []; } },
  shadow: { name: 'Sombra', apply: (L) => { L.effects = [M.dropShadow({ color: 'rgba(0,0,0,.45)', x: 4, y: 6, blur: 10 })]; } },
  lift: { name: 'Elevar', apply: (L) => { L.effects = [M.dropShadow({ color: 'rgba(0,0,0,.25)', x: 0, y: 14, blur: 28 })]; } },
  hollow: { name: 'Hueco', apply: (L) => { const c = L.fills[0] ? L.fills[0].color : '#0c0d0d'; L.strokes = [M.stroke(c, Math.max(1, (L.props.font.size || 48) / 24), { align: 'center' })]; L.fills = [M.solid('rgba(0,0,0,0)')]; } },
  outline: { name: 'Contorno', apply: (L) => { L.strokes = [M.stroke('#0c0d0d', Math.max(1, (L.props.font.size || 48) / 16), { align: 'outside', join: 'round' })]; } },
  neon: { name: 'Neón', apply: (L) => { const c = L.fills[0] ? L.fills[0].color : '#27d3f5'; L.effects = [M.dropShadow({ color: c, x: 0, y: 0, blur: 12 }), M.dropShadow({ color: c, x: 0, y: 0, blur: 36 })]; } },
  glitch: { name: 'Eco', apply: (L) => { L.effects = [M.dropShadow({ color: 'rgba(255,0,80,.8)', x: -4, y: 0, blur: 0 }), M.dropShadow({ color: 'rgba(0,200,255,.8)', x: 4, y: 0, blur: 0 })]; } },
  emboss: { name: 'Relieve', apply: (L) => { L.effects = [M.dropShadow({ color: 'rgba(255,255,255,.7)', x: -2, y: -2, blur: 1 }), M.dropShadow({ color: 'rgba(0,0,0,.45)', x: 2, y: 2, blur: 2 })]; } },
  background: { name: 'Fondo', apply: (L) => { L.props.bg = { color: '#FFDA40', pad: 12, r: 8 }; } },
};
