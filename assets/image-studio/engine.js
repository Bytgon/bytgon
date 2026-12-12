// assets/image-studio/engine.js — Bytgon Image Studio 2 · motor de lienzo sobre Fabric.js 7.4 (MIT, vendorizado).
// Modelo plano: cada capa HOJA del documento es un objeto Fabric de primer nivel (en orden z); los contenedores (grupos,
// marcos, máscaras, booleanas) no son grupos de Fabric sino unidades de selección y recorte → multi-selección y rotación
// en bloque triviales, sin las trampas de los grupos anidados. Marcos y mesas recortan a sus descendientes con clipPath
// absoluto; las máscaras con el objeto máscara; las booleanas se dibujan como un trazado calculado con Paper.js.
// Viewport real (zoom al cursor, pan), reglas, cuadrícula, guías, imán con guías inteligentes, controles de la casa,
// esquinas editables, texto editable, imágenes con ajustes (filtros 2D propios), capas raster pintables, exportación.
import * as M from './model.js?v=255';
import { parseColor, toCss, theme, store } from '../studio-kit/kit.js?v=2550';

let fabric = null; // namespace ESM de Fabric (se inyecta en init)
export const setFabric = (f) => { fabric = f; };
export const X = {}; // clases y filtros propios (el namespace ESM de Fabric es de solo lectura)
const r2 = (n) => Math.round(n * 100) / 100;
const deg2rad = (d) => (d * Math.PI) / 180;
export const SEL_COLOR = () => getComputedStyle(document.documentElement).getPropertyValue('--sel').trim() || '#0c36ad';

/* ─── filtros 2D propios (exposición, luces/sombras, temperatura/tinte, niveles, curvas, posterizar, umbral, viñeta, nitidez) ─── */
function defineFilters() {
  const { BaseFilter } = fabric.filters; if (X.IMSAdjust) return;
  class IMSAdjust extends BaseFilter {
    static type = 'IMSAdjust'; static defaults = { exposure: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, levels: null, curves: null, posterize: 0, threshold: 0, vignette: 0 };
    isNeutralState() { return !this.exposure && !this.highlights && !this.shadows && !this.temperature && !this.tint && !this.levels && !this.curves && !this.posterize && !this.threshold && !this.vignette; }
    applyTo2d({ imageData: { data, width, height } }) {
      const lut = [new Uint8ClampedArray(256), new Uint8ClampedArray(256), new Uint8ClampedArray(256)];
      const ex = Math.pow(2, (this.exposure || 0) / 100 * 2); const lv = this.levels || null; const cv = this.curves || null;
      const curveLUT = (pts) => { if (!pts || pts.length < 2) return null; const s = [...pts].sort((a, b) => a[0] - b[0]); const out = new Float32Array(256); for (let x = 0; x < 256; x++) { let i = 0; while (i < s.length - 2 && x > s[i + 1][0]) i++; const [x0, y0] = s[i], [x1, y1] = s[i + 1]; const t = x1 === x0 ? 0 : Math.min(1, Math.max(0, (x - x0) / (x1 - x0))); const tt = t * t * (3 - 2 * t); out[x] = y0 + (y1 - y0) * tt; } return out; };
      const cAll = cv ? curveLUT(cv.rgb) : null, cR = cv ? curveLUT(cv.r) : null, cG = cv ? curveLUT(cv.g) : null, cB = cv ? curveLUT(cv.b) : null;
      for (let c = 0; c < 3; c++) for (let v = 0; v < 256; v++) { let x = v * ex; if (lv) { const inB = lv.inBlack ?? 0, inW = lv.inWhite ?? 255, gm = lv.gamma ?? 1, oB = lv.outBlack ?? 0, oW = lv.outWhite ?? 255; x = Math.min(1, Math.max(0, (x - inB) / Math.max(1, inW - inB))); x = Math.pow(x, 1 / gm) * (oW - oB) + oB; } if (cAll) x = cAll[Math.min(255, Math.max(0, Math.round(x)))]; const cc = c === 0 ? cR : c === 1 ? cG : cB; if (cc) x = cc[Math.min(255, Math.max(0, Math.round(x)))]; if (this.posterize >= 2) { const n = this.posterize; x = Math.round(Math.round(x / 255 * (n - 1)) / (n - 1) * 255); } lut[c][v] = x; }
      const temp = (this.temperature || 0) / 100, tint = (this.tint || 0) / 100, hi = (this.highlights || 0) / 100, sh = (this.shadows || 0) / 100, thr = this.threshold || 0, vig = (this.vignette || 0) / 100; const cx = width / 2, cy = height / 2, maxD = Math.hypot(cx, cy);
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        let r = lut[0][data[i]], g = lut[1][data[i + 1]], b = lut[2][data[i + 2]];
        if (temp) { r += temp * 30; b -= temp * 30; } if (tint) { g -= tint * 30; r += tint * 10; b += tint * 10; }
        if (hi || sh) { const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255; const wh = lum * lum, ws = (1 - lum) * (1 - lum); const d = hi * wh * 60 + sh * ws * 60; r += d; g += d; b += d; }
        if (vig) { const x = p % width, y = (p - x) / width; const d = Math.hypot(x - cx, y - cy) / maxD; const f = 1 - vig * d * d * 1.4; r *= f; g *= f; b *= f; }
        if (thr) { const lum = r * 0.299 + g * 0.587 + b * 0.114; const v = lum >= thr ? 255 : 0; r = g = b = v; }
        data[i] = r < 0 ? 0 : r > 255 ? 255 : r; data[i + 1] = g < 0 ? 0 : g > 255 ? 255 : g; data[i + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
      }
    }
  }
  class IMSSharpen extends BaseFilter {
    static type = 'IMSSharpen'; static defaults = { amount: 0 };
    isNeutralState() { return !this.amount; }
    applyTo2d({ imageData: { data, width, height } }) { const a = (this.amount || 0) / 100; const src = new Uint8ClampedArray(data); const k = [0, -a, 0, -a, 1 + 4 * a, -a, 0, -a, 0]; for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) for (let c = 0; c < 3; c++) { let s = 0, ki = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += src[((y + dy) * width + (x + dx)) * 4 + c] * k[ki++]; data[(y * width + x) * 4 + c] = s < 0 ? 0 : s > 255 ? 255 : s; } }
  }
  class IMSGradientMap extends BaseFilter {
    static type = 'IMSGradientMap'; static defaults = { stops: null };
    isNeutralState() { return !this.stops || this.stops.length < 2; }
    applyTo2d({ imageData: { data } }) { const st = [...this.stops].sort((a, b) => a.offset - b.offset).map((s) => ({ o: s.offset, c: parseColor(s.color) || { r: 0, g: 0, b: 0 } })); const lut = []; for (let v = 0; v < 256; v++) { const t = v / 255; let i = 0; while (i < st.length - 2 && t > st[i + 1].o) i++; const a = st[i], b = st[i + 1]; const k = b.o === a.o ? 0 : Math.min(1, Math.max(0, (t - a.o) / (b.o - a.o))); lut.push([a.c.r + (b.c.r - a.c.r) * k, a.c.g + (b.c.g - a.c.g) * k, a.c.b + (b.c.b - a.c.b) * k]); } for (let i = 0; i < data.length; i += 4) { const l = Math.round(data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114); const c = lut[l]; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; } }
  }
  X.IMSAdjust = IMSAdjust; X.IMSSharpen = IMSSharpen; X.IMSGradientMap = IMSGradientMap;
  try { fabric.classRegistry.setClass(IMSAdjust); fabric.classRegistry.setClass(IMSSharpen); fabric.classRegistry.setClass(IMSGradientMap); } catch {}
}
/** props.adjust → lista de filtros Fabric */
export function adjustToFilters(adj = {}) {
  const F = fabric.filters, out = []; const n = (k) => Number(adj[k]) || 0;
  if (n('brightness')) out.push(new F.Brightness({ brightness: n('brightness') / 100 }));
  if (n('contrast')) out.push(new F.Contrast({ contrast: n('contrast') / 100 }));
  if (n('saturation')) out.push(new F.Saturation({ saturation: n('saturation') / 100 }));
  if (n('vibrance')) out.push(new F.Vibrance({ vibrance: n('vibrance') / 100 }));
  if (n('hue')) out.push(new F.HueRotation({ rotation: n('hue') / 180 }));
  if (n('gamma') && n('gamma') !== 1) out.push(new F.Gamma({ gamma: [n('gamma'), n('gamma'), n('gamma')] }));
  if (n('exposure') || n('highlights') || n('shadows') || n('temperature') || n('tint') || adj.levels || adj.curves || n('posterize') || n('threshold') || n('vignette')) out.push(new X.IMSAdjust({ exposure: n('exposure'), highlights: n('highlights'), shadows: n('shadows'), temperature: n('temperature'), tint: n('tint'), levels: adj.levels || null, curves: adj.curves || null, posterize: n('posterize'), threshold: n('threshold'), vignette: n('vignette') }));
  if (n('blur')) out.push(new F.Blur({ blur: Math.min(1, n('blur') / 100) }));
  if (n('sharpen')) out.push(new X.IMSSharpen({ amount: n('sharpen') }));
  if (n('noise')) out.push(new F.Noise({ noise: n('noise') * 2 }));
  if (n('pixelate') >= 2) out.push(new F.Pixelate({ blocksize: Math.round(n('pixelate')) }));
  if (n('grayscale')) out.push(new F.Grayscale({ mode: 'luminosity' }));
  if (n('sepia')) out.push(new F.Sepia());
  if (n('invert')) out.push(new F.Invert());
  if (adj.gradientMap && adj.gradientMap.length >= 2) out.push(new X.IMSGradientMap({ stops: adj.gradientMap }));
  if (adj.preset && F[adj.preset] && ['BlackWhite', 'Brownie', 'Kodachrome', 'Polaroid', 'Technicolor', 'Vintage'].includes(adj.preset)) out.push(new F[adj.preset]());
  return out;
}

/* ─── rellenos → Fabric ─── */
export function fillToFabric(f, L, w, h) {
  if (!f || f.on === false) return null;
  if (f.type === 'solid') { const c = parseColor(f.color); if (!c) return f.color; if ((f.opacity ?? 1) < 1) c.a = (c.a ?? 1) * f.opacity; return toCss(c); }
  if (f.type === 'linear' || f.type === 'radial' || f.type === 'angular' || f.type === 'diamond') {
    const from = f.from || { x: 0, y: 0 }, to = f.to || { x: 1, y: 1 }; const stops = (f.stops || []).map((s) => ({ offset: Math.min(1, Math.max(0, s.offset)), color: (() => { const c = parseColor(s.color) || { r: 0, g: 0, b: 0, a: 1 }; if (s.opacity != null) c.a = (c.a ?? 1) * s.opacity; if ((f.opacity ?? 1) < 1) c.a = (c.a ?? 1) * f.opacity; return toCss(c); })() }));
    if (f.type === 'angular' || f.type === 'diamond') { // Fabric no tiene cónicos: se rasterizan a un patrón del tamaño de la capa
      const cvs = document.createElement('canvas'); const W = Math.max(2, Math.min(2048, Math.round(w))), H = Math.max(2, Math.min(2048, Math.round(h))); cvs.width = W; cvs.height = H; const ctx = cvs.getContext('2d');
      if (f.type === 'angular' && ctx.createConicGradient) { const ang = Math.atan2((to.y - from.y) * H, (to.x - from.x) * W); const g = ctx.createConicGradient(ang, from.x * W, from.y * H); for (const s of stops) g.addColorStop(s.offset, s.color); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); }
      else { const img = ctx.createImageData(W, H); const d = img.data; const cx = from.x * W, cy = from.y * H; const rx = Math.abs((to.x - from.x) * W) || W / 2, ry = Math.abs((to.y - from.y) * H) || H / 2; const col = (t) => { let i = 0; while (i < stops.length - 2 && t > stops[i + 1].offset) i++; const a = stops[i], b = stops[i + 1] || a; const k = b.offset === a.offset ? 0 : Math.min(1, Math.max(0, (t - a.offset) / (b.offset - a.offset))); const A = parseColor(a.color), B = parseColor(b.color); return [A.r + (B.r - A.r) * k, A.g + (B.g - A.g) * k, A.b + (B.b - A.b) * k, ((A.a ?? 1) + ((B.a ?? 1) - (A.a ?? 1)) * k) * 255]; }; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const t = Math.min(1, Math.abs(x - cx) / rx + Math.abs(y - cy) / ry); const c = col(t); const o = (y * W + x) * 4; d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = c[3]; } ctx.putImageData(img, 0, 0); }
      return new fabric.Pattern({ source: cvs, repeat: 'no-repeat', offsetX: -w / 2, offsetY: -h / 2, patternTransform: [w / W, 0, 0, h / H, 0, 0] });
    }
    const coords = f.type === 'radial' ? { x1: (from.x - 0.5) * w, y1: (from.y - 0.5) * h, x2: (from.x - 0.5) * w, y2: (from.y - 0.5) * h, r1: 0, r2: Math.hypot((to.x - from.x) * w, (to.y - from.y) * h) || Math.max(w, h) / 2 } : { x1: (from.x - 0.5) * w, y1: (from.y - 0.5) * h, x2: (to.x - 0.5) * w, y2: (to.y - 0.5) * h };
    return new fabric.Gradient({ type: f.type === 'radial' ? 'radial' : 'linear', gradientUnits: 'pixels', coords, colorStops: stops });
  }
  if (f.type === 'image' && f._el) { const el = f._el; const iw = el.naturalWidth || el.width, ih = el.naturalHeight || el.height; if (!iw || !ih) return null; const mode = f.mode || 'crop'; let s = mode === 'fit' ? Math.min(w / iw, h / ih) : mode === 'tile' ? (f.scale || 1) : Math.max(w / iw, h / ih); if (mode === 'fill') s = Math.max(w / iw, h / ih); const ox = mode === 'tile' ? 0 : (w - iw * s) / 2, oy = mode === 'tile' ? 0 : (h - ih * s) / 2; return new fabric.Pattern({ source: el, repeat: mode === 'tile' ? 'repeat' : 'no-repeat', offsetX: -w / 2 + ox + (f.offset ? f.offset.x || 0 : 0), offsetY: -h / 2 + oy + (f.offset ? f.offset.y || 0 : 0), patternTransform: [s, 0, 0, s, 0, 0] }); }
  return null;
}
function strokeColor(s) { if (!s || s.on === false || !s.width) return null; const c = parseColor(s.color); if (!c) return s.color; if ((s.opacity ?? 1) < 1) c.a = (c.a ?? 1) * s.opacity; return toCss(c); }
function shadowOf(L) { const e = (L.effects || []).find((x) => x.type === 'dropShadow' && x.on !== false); if (!e) return null; return new fabric.Shadow({ color: e.color || 'rgba(0,0,0,.35)', blur: Number(e.blur) || 0, offsetX: Number(e.x) || 0, offsetY: Number(e.y) || 0, affectStroke: true, nonScaling: true }); }
const supportsCtxFilter = (() => { try { return typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype; } catch { return false; } })();
function extraFilterCss(L) { const fx = (L.effects || []).filter((e) => e.on !== false); const parts = []; let first = true; for (const e of fx) { if (e.type === 'dropShadow') { if (first) { first = false; continue; } parts.push(`drop-shadow(${r2(e.x || 0)}px ${r2(e.y || 0)}px ${r2((e.blur || 0) / 2)}px ${e.color || 'rgba(0,0,0,.35)'})`); } else if (e.type === 'layerBlur' && e.radius) parts.push(`blur(${r2(e.radius / 2)}px)`); } return parts.join(' '); }

/* ─── subclase de Path con rellenos/trazos múltiples, alineación de trazo, puntas y efectos extra ─── */
function defineClasses() {
  if (X.IMSPath) return;
  class IMSPath extends fabric.Path {
    static type = 'IMSPath';
    _renderPaintInOrder(ctx) {
      const L = this.imsLayer; if (!L) return super._renderPaintInOrder(ctx);
      const fills = (L.fills || []).filter((f) => f.on !== false), strokes = (L.strokes || []).filter((s) => s.on !== false && s.width > 0);
      const extraFx = supportsCtxFilter ? extraFilterCss(L) : '';
      if (extraFx) { ctx.save(); ctx.filter = extraFx; }
      // trazos exteriores primero (debajo del relleno)
      for (const s of strokes) if (s.align === 'outside') this._imsStroke(ctx, s, 2, false);
      for (let i = 0; i < fills.length; i++) { const f = fills[i]; if (i === fills.length - 1 && this.fill) { this._renderFill(ctx); continue; } const fab = this._imsFills ? this._imsFills[i] : null; if (!fab) continue; ctx.save(); ctx.fillStyle = typeof fab === 'string' ? fab : fab.toLive(ctx); if (typeof fab !== 'string' && fab.gradientUnits !== 'percentage' && fab.patternTransform) { ctx.transform(...fab.patternTransform); } else if (typeof fab !== 'string' && fab.offsetX !== undefined) ctx.translate(fab.offsetX || 0, fab.offsetY || 0); if (typeof fab !== 'string' && fab.patternTransform) { ctx.translate(-(fab.offsetX || 0) / (fab.patternTransform[0] || 1), -(fab.offsetY || 0) / (fab.patternTransform[3] || 1)); } ctx.fill(this.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'); ctx.restore(); }
      if (!fills.length && this.fill) this._renderFill(ctx);
      for (const s of strokes) { if (s.align === 'inside') this._imsStroke(ctx, s, 2, true); else if (s.align !== 'outside') this._imsStroke(ctx, s, 1, false); }
      if (extraFx) ctx.restore();
      if (this.imsCaps && this.imsCaps.length) { const s0 = strokes[0]; ctx.save(); const col = strokeColor(s0) || '#000'; for (const cp of this.imsCaps) { const p = new Path2D(cp.d); if (cp.fill) { ctx.fillStyle = col; ctx.fill(p); } else { ctx.strokeStyle = col; ctx.lineWidth = (s0 ? s0.width : 2) / (this.strokeUniform ? Math.abs(this.scaleX) || 1 : 1); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(p); } } ctx.restore(); }
    }
    _imsStroke(ctx, s, mult, clip) {
      const col = strokeColor(s); if (!col) return; ctx.save(); if (clip) ctx.clip(this.fillRule === 'evenodd' ? 'evenodd' : 'nonzero');
      const sx = Math.abs(this.scaleX) || 1, sy = Math.abs(this.scaleY) || 1; if (this.strokeUniform) ctx.scale(1 / sx, 1 / sy);
      ctx.lineWidth = s.width * mult; ctx.lineCap = s.cap || 'round'; ctx.lineJoin = s.join || 'round'; ctx.miterLimit = s.miter || 4; ctx.strokeStyle = col; if (s.dash && s.dash.length) ctx.setLineDash(s.dash.map((d) => Math.max(0.01, d))); if (s.dashOffset) ctx.lineDashOffset = s.dashOffset;
      if (this.strokeUniform) { ctx.restore(); ctx.save(); if (clip) ctx.clip(this.fillRule === 'evenodd' ? 'evenodd' : 'nonzero'); const p = new Path2D(); const m = ctx.getTransform(); void m; ctx.lineWidth = s.width * mult; ctx.lineCap = s.cap || 'round'; ctx.lineJoin = s.join || 'round'; ctx.strokeStyle = col; if (s.dash && s.dash.length) ctx.setLineDash(s.dash.map((d) => Math.max(0.01, d))); void p; ctx.save(); ctx.scale(1 / sx, 1 / sy); ctx.lineWidth = s.width * mult; ctx.restore(); }
      ctx.stroke(); ctx.restore();
    }
  }
  class IMSText extends fabric.Textbox { static type = 'IMSText'; render(ctx) { const L = this.imsLayer; const fx = L && supportsCtxFilter ? extraFilterCss(L) : ''; if (fx) { ctx.save(); ctx.filter = fx; super.render(ctx); ctx.restore(); } else super.render(ctx); } }
  class IMSIText extends fabric.IText { static type = 'IMSIText'; render(ctx) { const L = this.imsLayer; const fx = L && supportsCtxFilter ? extraFilterCss(L) : ''; if (fx) { ctx.save(); ctx.filter = fx; super.render(ctx); ctx.restore(); } else super.render(ctx); } }
  class IMSImage extends fabric.FabricImage { static type = 'IMSImage'; render(ctx) { const L = this.imsLayer; const fx = L && supportsCtxFilter ? extraFilterCss(L) : ''; if (fx) { ctx.save(); ctx.filter = fx; super.render(ctx); ctx.restore(); } else super.render(ctx); } }
  X.IMSPath = IMSPath; X.IMSText = IMSText; X.IMSIText = IMSIText; X.IMSImage = IMSImage;
  try { fabric.classRegistry.setClass(IMSPath); fabric.classRegistry.setClass(IMSText); fabric.classRegistry.setClass(IMSImage); } catch {}
}

/* ─── el motor ─── */
export class Engine {
  constructor(app, { canvasEl, host } = {}) {
    this.app = app; this.host = host; this.el = canvasEl; this.objs = new Map(); this.images = new Map(); this.rasters = new Map(); this.imageFills = new Map(); this.ready = false; this.suppress = 0; this.snapLines = []; this.measure = null; this.labels = []; this.lassoPts = null; this.marquee = null; this.hoverId = null;
    this.showGrid = false; this.showRulers = store.get('ims_rulers', true) !== false; this.showGuides = true; this.pixelGrid = true; this.safeZone = null; this._pending = new Set(); this.geometry = null; this.overlayHooks = new Set();
  }
  init() {
    defineFilters(); defineClasses();
    try { fabric.setFilterBackend(new fabric.Canvas2dFilterBackend()); } catch {}
    fabric.config.configure({ NUM_FRACTION_DIGITS: 4, perfLimitSizeTotal: 16777216, maxCacheSideLimit: 8192, minCacheSideLimit: 256 });
    const c = new fabric.Canvas(this.el, { preserveObjectStacking: true, selection: true, renderOnAddRemove: false, enableRetinaScaling: true, stopContextMenu: true, fireRightClick: true, fireMiddleClick: true, uniformScaling: true, uniScaleKey: 'shiftKey', centeredKey: 'altKey', altActionKey: 'shiftKey', selectionKey: 'shiftKey', backgroundColor: '', selectionColor: 'rgba(12,54,173,.10)', selectionBorderColor: SEL_COLOR(), selectionLineWidth: 1, selectionFullyContained: false, targetFindTolerance: 6, perPixelTargetFind: false, hoverCursor: 'default', moveCursor: 'move', allowTouchScrolling: false });
    this.canvas = c; this.ready = true;
    c.on('after:render', (e) => this.drawOverlay(e.ctx));
    const ro = new ResizeObserver(() => this.resize()); ro.observe(this.host); this.resize();
    theme.on(() => { c.selectionBorderColor = SEL_COLOR(); for (const o of this.objs.values()) this.styleControls(o); c.requestRenderAll(); });
  }
  resize() { const r = this.host.getBoundingClientRect(); if (!r.width || !r.height) return; this.canvas.setDimensions({ width: Math.round(r.width), height: Math.round(r.height) }); this.canvas.calcOffset(); this.canvas.requestRenderAll(); this.app.emit && this.app.emit('viewport'); }
  /* ── viewport ── */
  get zoom() { return this.canvas.getZoom(); }
  get vpt() { return this.canvas.viewportTransform; }
  toScene(p) { const v = this.vpt; return { x: (p.x - v[4]) / v[0], y: (p.y - v[5]) / v[3] }; }
  toScreen(p) { const v = this.vpt; return { x: p.x * v[0] + v[4], y: p.y * v[3] + v[5] }; }
  setZoom(z, at) { z = Math.min(64, Math.max(0.02, z)); const pt = at || { x: this.canvas.width / 2, y: this.canvas.height / 2 }; this.canvas.zoomToPoint(new fabric.Point(pt.x, pt.y), z); this.afterViewport(); }
  zoomBy(f, at) { this.setZoom(this.zoom * f, at); }
  pan(dx, dy) { const v = [...this.vpt]; v[4] += dx; v[5] += dy; this.canvas.setViewportTransform(v); this.afterViewport(); }
  setViewport(zoom, tx, ty) { this.canvas.setViewportTransform([zoom, 0, 0, zoom, tx, ty]); this.afterViewport(); }
  fitTo(bounds, { padding = 48 } = {}) { if (!bounds || !bounds.w || !bounds.h) return; const W = this.canvas.width, H = this.canvas.height; const z = Math.min((W - padding * 2) / bounds.w, (H - padding * 2) / bounds.h, 32); const tx = (W - bounds.w * z) / 2 - bounds.x * z, ty = (H - bounds.h * z) / 2 - bounds.y * z; this.setViewport(z, tx, ty); }
  fitAll() { const abs = M.artboards(this.app.doc); const b = abs.length ? M.unionBounds(abs.map(M.bounds)) : M.unionBounds(this.app.doc.layers.map(M.bounds)); this.fitTo(b); }
  fitSelection() { const b = M.selectionBounds(this.app.doc, [...this.app.sel]); if (b) this.fitTo(b, { padding: 80 }); }
  zoom100(at) { const c = { x: this.canvas.width / 2, y: this.canvas.height / 2 }; const sc = at || this.toScene(c); this.setViewport(1, c.x - sc.x, c.y - sc.y); }
  afterViewport() { for (const o of this.canvas.getObjects()) o.setCoords(); this.canvas.requestRenderAll(); this.app.emit && this.app.emit('viewport'); }
  /* ── construcción de objetos ── */
  styleControls(o) { const sel = SEL_COLOR(); o.set({ transparentCorners: false, cornerColor: '#ffffff', cornerStrokeColor: sel, cornerStyle: 'rect', cornerSize: 9, touchCornerSize: 24, borderColor: sel, borderScaleFactor: 1.5, borderOpacityWhenMoving: 0.6, padding: 0, strokeUniform: true, objectCaching: true, noScaleCache: true, centeredRotation: true, snapAngle: 0, perPixelTargetFind: false }); if (o.controls && o.controls.mtr) { o.controls.mtr.offsetY = 28; o.controls.mtr.withConnection = false; o.controls.mtr.cursorStyle = 'grab'; } }
  localPathD(L) { // trazado en coordenadas locales (sin rotación, origen en la esquina de la caja)
    const flat = { ...L, rotation: 0 }; const d = M.shapeToPathD(flat); return M.translatePathD(d, -L.x, -L.y);
  }
  async buildObject(L, ab) {
    let o = null; const common = { imsId: L.id, imsLayer: L, visible: !L.hidden, opacity: L.opacity ?? 1, globalCompositeOperation: L.blend && L.blend !== 'normal' ? L.blend : 'source-over', selectable: !L.locked, evented: !L.locked, lockMovementX: !!L.locked, lockMovementY: !!L.locked, flipX: !!L.flipX, flipY: !!L.flipY, skewX: L.skewX || 0, skewY: L.skewY || 0 };
    if (L.type === 'text') {
      const f = L.props.font || M.defaultTextStyle(); const text = this.caseText(L.props.text || '', f.case); const styles = this.runsToStyles(L, text);
      const autoW = L.props.autoSize === 'auto-width'; const TextCls = autoW ? X.IMSIText : X.IMSText;
      o = new TextCls(text, { ...common, ...(autoW ? {} : { width: Math.max(2, L.w) }), fontFamily: this.app.fonts ? this.app.fonts.cssFamily(f.family) : f.family, fontSize: f.size, fontWeight: f.weight || 400, fontStyle: f.italic ? 'italic' : 'normal', underline: !!f.underline, linethrough: !!f.linethrough, textAlign: L.props.align || 'left', lineHeight: f.lineHeight || 1.2, charSpacing: f.size ? (f.letterSpacing || 0) / f.size * 1000 : 0, fill: fillToFabric(L.fills[0], L, L.w, L.h) || 'rgba(0,0,0,0)', stroke: strokeColor(L.strokes[0]), strokeWidth: L.strokes[0] && L.strokes[0].width ? L.strokes[0].width : 0, paintFirst: L.strokes[0] && L.strokes[0].align === 'outside' ? 'stroke' : 'fill', splitByGrapheme: false, editable: !L.locked, styles, shadow: shadowOf(L), originX: 'center', originY: 'center', left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0 });
      if (autoW) { try { o.initDimensions(); } catch {} }
      if (L.props.onPath && L.props.onPath.d) { try { const p = new fabric.Path(M.translatePathD(L.props.onPath.d, -L.x - L.w / 2, -L.y - L.h / 2), { visible: false }); o.set({ path: p, pathStartOffset: L.props.onPath.startOffset || 0, pathSide: L.props.onPath.side || 'left', pathAlign: L.props.onPath.align || 'baseline' }); } catch {} }
      this.syncTextBox(L, o);
    } else if (L.type === 'image' || L.type === 'raster') {
      const el = L.type === 'raster' ? this.rasterSurface(L) : await this.imageElement(L);
      if (!el) { o = new X.IMSPath(this.localPathD({ ...L, type: 'rect' }), { ...common, fill: 'rgba(120,140,170,.18)', stroke: 'rgba(120,140,170,.5)', strokeWidth: 1, strokeDashArray: [6, 4], originX: 'center', originY: 'center', left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0 }); o.imsPlaceholder = true; o.set({ width: L.w, height: L.h, pathOffset: new fabric.Point(L.w / 2, L.h / 2) }); }
      else {
        const nw = el.naturalWidth || el.width || L.props.nw || 1, nh = el.naturalHeight || el.height || L.props.nh || 1; const crop = L.props.crop && L.props.crop.w ? L.props.crop : null;
        o = new X.IMSImage(el, { ...common, originX: 'center', originY: 'center', left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0, cropX: crop ? crop.x : 0, cropY: crop ? crop.y : 0, width: crop ? crop.w : nw, height: crop ? crop.h : nh, scaleX: L.w / (crop ? crop.w : nw), scaleY: L.h / (crop ? crop.h : nh), shadow: shadowOf(L), stroke: strokeColor(L.strokes[0]), strokeWidth: L.strokes[0] && L.strokes[0].width ? L.strokes[0].width : 0 });
        if (L.type === 'image') { const fl = adjustToFilters(L.props.adjust || {}); if (fl.length) { o.filters = fl; try { o.applyFilters(); } catch (e) { console.warn('filtros', e); } } }
        if (L.props.r && L.props.r.some(Boolean)) { const rp = new fabric.Path(this.localPathD({ ...L, type: 'rect' }), { originX: 'center', originY: 'center', left: 0, top: 0 }); rp.set({ left: 0, top: 0 }); o.clipPath = rp; }
      }
    } else if (L.type === 'frame') {
      // la mesa / marco dibuja su fondo y borde; los hijos se renderizan aparte con recorte
      o = new X.IMSPath(this.localPathD({ ...L, type: 'rect', props: { r: L.props.r || [0, 0, 0, 0] } }), { ...common, selectable: false, evented: !!L.props.artboard || !L.locked, fill: fillToFabric(L.fills[0], L, L.w, L.h) || 'rgba(0,0,0,0)', stroke: strokeColor(L.strokes[0]), strokeWidth: L.strokes[0] && L.strokes[0].width ? L.strokes[0].width : 0, shadow: L.props.artboard && !L.fills.length ? null : (L.props.artboard ? new fabric.Shadow({ color: 'rgba(0,0,0,.18)', blur: 24, offsetY: 6 }) : shadowOf(L)), originX: 'center', originY: 'center', left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0 });
      o.imsFrame = true; o.hoverCursor = 'default'; if (L.props.artboard) { o.imsArtboard = true; o.selectable = false; }
    } else if (L.type === 'bool') {
      const d = this.geometry ? this.geometry.layerToPathD(L) : ''; const src = L.children[L.children.length - 1] || L;
      if (d) { o = new X.IMSPath(d, { ...common, imsLayer: { ...src, fills: src.fills, strokes: src.strokes, effects: L.effects }, fill: fillToFabric(src.fills[0], src, L.w, L.h) || 'rgba(0,0,0,0)', stroke: strokeColor(src.strokes[0]), strokeWidth: src.strokes[0] && src.strokes[0].width ? src.strokes[0].width : 0, shadow: shadowOf(L) }); o.imsLayer = { ...src, id: L.id, effects: L.effects }; }
    } else {
      const d = this.localPathD(L); if (!d) return null;
      const fills = (L.fills || []).filter((f) => f.on !== false); const primary = fills.length ? fillToFabric(fills[fills.length - 1], L, L.w, L.h) : null;
      o = new X.IMSPath(d, { ...common, fill: primary || 'rgba(0,0,0,0)', stroke: (() => { const s = L.strokes.find((x) => x.on !== false && x.width > 0 && (x.align || 'center') === 'center'); return s ? strokeColor(s) : null; })(), strokeWidth: 0, originX: 'center', originY: 'center', left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0, shadow: shadowOf(L), fillRule: L.props.fillRule || 'nonzero' });
      // los trazos los pinta la subclase (alineación y múltiples); Fabric solo necesita saber el grosor para la caja
      const sw = Math.max(0, ...L.strokes.filter((s) => s.on !== false).map((s) => (s.align === 'center' || !s.align ? s.width : s.align === 'outside' ? s.width * 2 : 0)));
      o.set({ strokeWidth: sw, stroke: o.stroke || (sw ? 'rgba(0,0,0,0)' : null) });
      o._imsFills = fills.map((f) => fillToFabric(f, L, L.w, L.h));
      if (L.type === 'line') { o.imsCaps = M.lineCapPaths(L).map((cp) => ({ d: M.translatePathD(cp.d, -L.x - L.w / 2 + 0, -L.y - L.h / 2 + 0), fill: cp.fill })); o.set({ fill: 'rgba(0,0,0,0)' }); const l = L.props.line; const bx = Math.min(l.x1, l.x2), by = Math.min(l.y1, l.y2); o.imsCaps = M.lineCapPaths(L).map((cp) => ({ d: M.translatePathD(cp.d, -bx - L.w / 2, -by - L.h / 2), fill: cp.fill })); o.set({ left: bx + L.w / 2, top: by + L.h / 2, angle: 0, padding: 6 }); if (L.w < 1 || L.h < 1) o.set({ width: Math.max(L.w, 1), height: Math.max(L.h, 1) }); }
      if (L.type === 'path') { o.set({ left: L.x + L.w / 2, top: L.y + L.h / 2 }); }
    }
    if (!o) return null;
    o.imsId = L.id; o.imsLayer = o.imsLayer || L; this.styleControls(o);
    this.applyClip(o, L, ab);
    if (L.type === 'rect') this.addCornerControls(o, L);
    if (L.type === 'line') this.addLineControls(o, L);
    if (L.type === 'text') { o.on('editing:exited', () => this.app.onTextEdited && this.app.onTextEdited(L.id, o)); o.on('changed', () => this.app.onTextTyping && this.app.onTextTyping(L.id, o)); }
    return o;
  }
  caseText(t, mode) { if (!mode || mode === 'none') return t; if (mode === 'upper') return t.toUpperCase(); if (mode === 'lower') return t.toLowerCase(); if (mode === 'title') return t.replace(/(^|\s)(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); return t; }
  runsToStyles(L, text) { const runs = Array.isArray(L.props.runs) ? L.props.runs : []; if (!runs.length) return {}; const styles = {}; const lines = text.split('\n'); let off = 0; for (let li = 0; li < lines.length; li++) { const line = lines[li]; for (let ci = 0; ci < line.length; ci++) { const gi = off + ci; for (const r of runs) if (gi >= r.start && gi < r.end) { const st = r.style || {}; const fs = {}; if (st.color) fs.fill = st.color; if (st.weight) fs.fontWeight = st.weight; if (st.italic) fs.fontStyle = 'italic'; if (st.size) fs.fontSize = st.size; if (st.family) fs.fontFamily = this.app.fonts ? this.app.fonts.cssFamily(st.family) : st.family; if (st.underline) fs.underline = true; if (st.linethrough) fs.linethrough = true; if (st.bg) fs.textBackgroundColor = st.bg; (styles[li] ||= {})[ci] = { ...(styles[li][ci] || {}), ...fs }; } } off += line.length + 1; } return styles; }
  syncTextBox(L, o) { // el alto del texto lo decide Fabric: lo volvemos al modelo (sin historial)
    try { o.initDimensions && o.initDimensions(); } catch {} const h = o.height, w = o.width; if (L.props.autoSize !== 'fixed') { if (Math.abs(h - L.h) > 0.5 || (L.props.autoSize === 'auto-width' && Math.abs(w - L.w) > 0.5)) { const c = M.center(L); L.h = h; if (L.props.autoSize === 'auto-width') L.w = w; if (L.props.vAlign === 'top' || !L.props.vAlign) { L.y = c.y - (L.h / 2) + (L.h - h) / 2; } L.x = c.x - L.w / 2; L.y = c.y - L.h / 2; o.set({ left: L.x + L.w / 2, top: L.y + L.h / 2 }); } }
  }
  applyClip(o, L, ab) {
    // recorte por el marco/mesa contenedor más cercano (y por máscara si procede)
    const chain = M.ancestorsOf(this.app.doc, L.id); let clip = null;
    for (let i = chain.length - 1; i >= 0; i--) { const A = chain[i]; if (A.type === 'frame' && A.props.clip !== false) { clip = new fabric.Path(M.shapeToPathD({ ...A, type: 'rect', props: { r: A.props.r || [0, 0, 0, 0] } }), { absolutePositioned: true, originX: 'left', originY: 'top' }); const b = M.bounds(A); clip.set({ left: b.x, top: b.y }); break; } }
    for (let i = chain.length - 1; i >= 0; i--) { const A = chain[i]; if (A.type === 'mask' && A.children[0] && A.children[0].id !== L.id && !M.isDescendant(this.app.doc, L.id, A.children[0].id)) { const mk = A.children[0]; const d = mk.type === 'text' || mk.type === 'image' || mk.type === 'raster' ? (this.geometry ? this.geometry.layerToPathD(mk) : M.shapeToPathD({ ...mk, type: 'rect', props: {} })) : M.shapeToPathD(mk); if (d) { const mp = new fabric.Path(d, { absolutePositioned: true, originX: 'left', originY: 'top' }); const b = M.pathBounds(d); mp.set({ left: b.x, top: b.y }); if (clip) { const g = new fabric.Group([clip, mp], { absolutePositioned: true }); g.set({ clipPath: undefined }); mp.clipPath = clip; clip = mp; } else clip = mp; } break; } }
    o.clipPath = clip || undefined; void ab;
  }
  addCornerControls(o, L) {
    const self = this; const ctl = new fabric.Control({ x: -0.5, y: -0.5, offsetX: 16, offsetY: 16, cursorStyle: 'pointer', actionName: 'corner', sizeX: 10, sizeY: 10,
      positionHandler(dim, finalMatrix, fo) { const r = Math.min((fo.imsLayer.props.r || [0])[0] || 0, Math.min(fo.width, fo.height) / 2); const off = Math.max(10, r) ; const p = new fabric.Point(-fo.width / 2 + off, -fo.height / 2 + off); return fabric.util.transformPoint(p, fabric.util.multiplyTransformMatrices(fo.canvas.viewportTransform, fo.calcTransformMatrix())); },
      actionHandler(e, t, x, y) { const fo = t.target; const local = fabric.util.sendPointToPlane(new fabric.Point(x, y), undefined, fo.calcTransformMatrix()); const r = Math.max(0, Math.min(Math.min(fo.width, fo.height) / 2, Math.min(local.x + fo.width / 2, local.y + fo.height / 2) - 0)); const all = !e.altKey; self.app.setCornerRadius && self.app.setCornerRadius(fo.imsId, Math.round(r), all ? null : 0); return true; },
      render(ctx, left, top, s, fo) { if (!fo || fo.imsLayer.type !== 'rect' || self.app.sel.size !== 1) return; ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = SEL_COLOR(); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(left, top, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore(); } });
    o.controls = { ...fabric.controlsUtils.createObjectDefaultControls(), corner: ctl }; this.styleControls(o);
  }
  addLineControls(o, L) {
    const self = this; const mk = (which) => new fabric.Control({ cursorStyle: 'crosshair', actionName: 'lineEnd', sizeX: 12, sizeY: 12,
      positionHandler(dim, fm, fo) { const l = fo.imsLayer.props.line; const bx = Math.min(l.x1, l.x2), by = Math.min(l.y1, l.y2); const p = which === 'a' ? { x: l.x1 - bx - fo.width / 2, y: l.y1 - by - fo.height / 2 } : { x: l.x2 - bx - fo.width / 2, y: l.y2 - by - fo.height / 2 }; return fabric.util.transformPoint(new fabric.Point(p.x, p.y), fabric.util.multiplyTransformMatrices(fo.canvas.viewportTransform, fo.calcTransformMatrix())); },
      actionHandler(e, t, x, y) { const fo = t.target; const sp = { x, y }; self.app.setLineEnd && self.app.setLineEnd(fo.imsId, which, sp, e.shiftKey); return true; },
      render(ctx, left, top) { ctx.save(); ctx.fillStyle = '#fff'; ctx.strokeStyle = SEL_COLOR(); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(left, top, 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore(); } });
    o.controls = { a: mk('a'), b: mk('b'), mtr: fabric.controlsUtils.createObjectDefaultControls().mtr }; o.hasBorders = false; this.styleControls(o);
  }
  async imageElement(L) {
    const src = L.props.src || ''; if (!src) return null; const key = this.assetUrl(src); if (this.images.has(key)) return this.images.get(key);
    try { const el = await this.loadImg(key); this.images.set(key, el); L.props.nw = L.props.nw || el.naturalWidth; L.props.nh = L.props.nh || el.naturalHeight; return el; } catch { return null; }
  }
  loadImg(url) { return new Promise((res, rej) => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => rej(new Error('imagen no disponible: ' + url)); im.src = url; }); }
  assetUrl(src) { if (!src) return ''; if (/^(data:|blob:|https?:\/\/|\/)/.test(src)) return src; return '/' + String(src).split('/').map(encodeURIComponent).join('/'); }
  rasterSurface(L) { let s = this.rasters.get(L.id); if (!s) { s = document.createElement('canvas'); s.width = Math.max(1, Math.round(L.props.nw || L.w)); s.height = Math.max(1, Math.round(L.props.nh || L.h)); this.rasters.set(L.id, s); if (L.props.src) { this.loadImg(this.assetUrl(L.props.src) + (L.props.v ? '?v=' + L.props.v : '')).then((im) => { s.getContext('2d').drawImage(im, 0, 0, s.width, s.height); const o = this.objs.get(L.id); if (o) { o.dirty = true; this.canvas.requestRenderAll(); } }).catch(() => {}); } } return s; }
  /* ── render completo e incremental ── */
  async renderAll() {
    const c = this.canvas; const doc = this.app.doc; this.suppress++;
    try {
      const active = this.app.sel ? [...this.app.sel] : []; c.discardActiveObject(); c.remove(...c.getObjects()); this.objs.clear(); this.labels = [];
      const order = []; const rec = (arr, ab) => { for (const L of arr) { if (L.type === 'frame') { order.push({ L, ab: L.props.artboard ? L : ab }); rec(L.children, L.props.artboard ? L : ab); } else if (L.type === 'bool') order.push({ L, ab }); else if (L.children) rec(L.children, ab); else order.push({ L, ab }); } };
      rec(doc.layers, null);
      const built = await Promise.all(order.map(({ L, ab }) => this.buildObject(L, ab).catch((e) => { console.warn('capa', L.id, e); return null; })));
      for (const o of built) if (o) { c.add(o); this.objs.set(o.imsId, o); }
      this.hideEnteredBool(); c.requestRenderAll();
      if (active.length) this.selectIds(active, { silent: true });
    } finally { this.suppress--; }
  }
  /** Re-sincroniza solo las capas indicadas (y sus descendientes hoja) */
  async syncLayers(ids) {
    const doc = this.app.doc; const c = this.canvas; const todo = new Set();
    for (const id of ids) { const L = M.findLayer(doc, id); if (!L) { const o = this.objs.get(id); if (o) { c.remove(o); this.objs.delete(id); } for (const [oid, oo] of this.objs) if (!M.findLayer(doc, oid)) { c.remove(oo); this.objs.delete(oid); } continue; } todo.add(id); if (L.children) for (const d of M.descendants(L)) todo.add(d.id); }
    // si cambió la estructura (orden o nuevas capas), re-render completo es más seguro
    const flat = this.flatOrder(); const existing = c.getObjects().map((o) => o.imsId); const structural = flat.length !== existing.length || flat.some((id, i) => existing[i] !== id);
    if (structural) return this.renderAll();
    this.suppress++;
    try { for (const id of todo) { const L = M.findLayer(doc, id); if (!L || (L.children && L.type !== 'frame' && L.type !== 'bool')) continue; const old = this.objs.get(id); const idx = old ? c.getObjects().indexOf(old) : -1; const o = await this.buildObject(L, M.parentArtboard(doc, id)); if (!o) continue; if (old) { c.remove(old); c.insertAt(idx, o); } else c.add(o); this.objs.set(id, o); } this.hideEnteredBool(); c.requestRenderAll(); } finally { this.suppress--; }
  }
  flatOrder() { const out = []; const rec = (arr) => { for (const L of arr) { if (L.type === 'frame') { out.push(L.id); rec(L.children); } else if (L.type === 'bool') out.push(L.id); else if (L.children) rec(L.children); else out.push(L.id); } }; rec(this.app.doc.layers); return out; }
  hideEnteredBool() { const ctx = this.app.ctx; for (const o of this.objs.values()) { const L = M.findLayer(this.app.doc, o.imsId); if (!L) continue; if (L.type === 'bool') o.visible = !L.hidden && ctx !== L.id; } }
  /** Actualiza transformaciones de los objetos desde el modelo sin reconstruir (movimientos/rotaciones) */
  syncTransforms(ids) { for (const id of ids) { const L = M.findLayer(this.app.doc, id); const o = this.objs.get(id); if (!L || !o) continue; if (L.type === 'line') { const l = L.props.line; o.set({ left: Math.min(l.x1, l.x2) + L.w / 2, top: Math.min(l.y1, l.y2) + L.h / 2 }); } else { o.set({ left: L.x + L.w / 2, top: L.y + L.h / 2, angle: L.rotation || 0, flipX: !!L.flipX, flipY: !!L.flipY, opacity: L.opacity, visible: !L.hidden }); if (o.type === 'IMSImage' || o.type === 'image') { const nw = o.width, nh = o.height; o.set({ scaleX: L.w / nw, scaleY: L.h / nh }); } } o.setCoords(); } this.canvas.requestRenderAll(); }
  /* ── selección ── */
  leafIds(id) { const L = M.findLayer(this.app.doc, id); if (!L) return []; if (L.type === 'frame') return [id, ...M.descendants(L).filter((d) => !d.children || d.type === 'frame' || d.type === 'bool').map((d) => d.id)]; if (L.type === 'bool') return [id]; if (L.children) return M.descendants(L).filter((d) => !d.children || d.type === 'frame' || d.type === 'bool').map((d) => d.id); return [id]; }
  selectIds(ids, { silent = false } = {}) {
    const c = this.canvas; const objs = []; for (const id of ids) for (const lid of this.leafIds(id)) { const o = this.objs.get(lid); if (o && !objs.includes(o)) objs.push(o); }
    this.suppress++;
    try { c.discardActiveObject(); if (objs.length === 1) { objs[0].set({ selectable: true }); c.setActiveObject(objs[0]); } else if (objs.length > 1) { const sel = new fabric.ActiveSelection(objs, { canvas: c }); this.styleControls(sel); sel.set({ hasControls: true, lockScalingFlip: true }); c.setActiveObject(sel); sel.setCoords(); } c.requestRenderAll(); } finally { this.suppress--; }
    if (!silent) this.app.emit && this.app.emit('selection');
  }
  /** Convierte el objeto Fabric bajo el cursor en el id a seleccionar según el contexto (grupo entrado, mesa) */
  resolveTarget(o, { deep = false } = {}) {
    if (!o || !o.imsId) return null; if (o.imsArtboard) return null; const doc = this.app.doc; const id = o.imsId; if (deep) return id;
    const chain = M.ancestorsOf(doc, id); // [mesa?, g1, g2 …]
    const ctxId = this.app.ctx; let startIdx = 0; for (let i = 0; i < chain.length; i++) if (chain[i].type === 'frame' && chain[i].props.artboard) startIdx = i + 1; if (ctxId) { const k = chain.findIndex((a) => a.id === ctxId); if (k >= 0) startIdx = k + 1; }
    const unit = chain[startIdx]; return unit ? unit.id : id;
  }
  /* ── superposiciones: cuadrícula, guías, imán, etiquetas de mesa, lazo, medidas ── */
  drawOverlay(ctx) {
    const c = this.canvas; const v = this.vpt; const z = v[0]; const W = c.width, H = c.height; const doc = this.app.doc; if (!doc) return;
    ctx.save(); ctx.setTransform(c.getRetinaScaling(), 0, 0, c.getRetinaScaling(), 0, 0);
    const sel = SEL_COLOR(); const night = theme.isNight(); const ink = night ? 'rgba(234,242,255,.85)' : 'rgba(12,13,13,.75)';
    // etiquetas de mesa
    for (const ab of M.artboards(doc)) { const p = this.toScreen({ x: ab.x, y: ab.y }); ctx.font = '600 11px system-ui, sans-serif'; ctx.fillStyle = this.app.sel && this.app.sel.has(ab.id) ? sel : ink; const label = `${ab.name}  ${Math.round(ab.w)} × ${Math.round(ab.h)}`; ctx.fillText(label, p.x + 1, p.y - 6); this.labels = this.labels.filter((l) => l.id !== ab.id); this.labels.push({ id: ab.id, x: p.x, y: p.y - 18, w: ctx.measureText(label).width + 4, h: 16 }); if (this.app.sel && this.app.sel.has(ab.id)) { ctx.strokeStyle = sel; ctx.lineWidth = 1.5; const q = this.toScreen({ x: ab.x + ab.w, y: ab.y + ab.h }); ctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y); } }
    // cuadrícula
    const grid = doc.settings && doc.settings.grid; if (grid && grid.show && grid.size * z >= 6) { ctx.strokeStyle = night ? 'rgba(234,242,255,.07)' : 'rgba(12,13,13,.07)'; ctx.lineWidth = 1; for (const ab of M.artboards(doc)) { const p0 = this.toScreen({ x: ab.x, y: ab.y }), p1 = this.toScreen({ x: ab.x + ab.w, y: ab.y + ab.h }); ctx.save(); ctx.beginPath(); ctx.rect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y); ctx.clip(); ctx.beginPath(); for (let x = ab.x; x <= ab.x + ab.w; x += grid.size) { const s = this.toScreen({ x, y: 0 }).x; ctx.moveTo(s, p0.y); ctx.lineTo(s, p1.y); } for (let y = ab.y; y <= ab.y + ab.h; y += grid.size) { const s = this.toScreen({ x: 0, y }).y; ctx.moveTo(p0.x, s); ctx.lineTo(p1.x, s); } ctx.stroke(); ctx.restore(); } }
    // rejilla de píxeles al hacer mucho zoom
    if (this.pixelGrid && z >= 8) { ctx.strokeStyle = night ? 'rgba(234,242,255,.08)' : 'rgba(12,13,13,.08)'; ctx.lineWidth = 1; ctx.beginPath(); const sx0 = Math.floor(this.toScene({ x: 0, y: 0 }).x), sx1 = Math.ceil(this.toScene({ x: W, y: 0 }).x), sy0 = Math.floor(this.toScene({ x: 0, y: 0 }).y), sy1 = Math.ceil(this.toScene({ x: 0, y: H }).y); for (let x = sx0; x <= sx1; x++) { const s = this.toScreen({ x, y: 0 }).x; ctx.moveTo(s, 0); ctx.lineTo(s, H); } for (let y = sy0; y <= sy1; y++) { const s = this.toScreen({ x: 0, y }).y; ctx.moveTo(0, s); ctx.lineTo(W, s); } ctx.stroke(); }
    // guías
    if (this.showGuides && doc.settings && doc.settings.guides) { ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--guide').trim() || '#e0007a'; ctx.lineWidth = 1; for (const g of doc.settings.guides) { ctx.beginPath(); if (g.axis === 'x') { const s = this.toScreen({ x: g.pos, y: 0 }).x; ctx.moveTo(s, 0); ctx.lineTo(s, H); } else { const s = this.toScreen({ x: 0, y: g.pos }).y; ctx.moveTo(0, s); ctx.lineTo(W, s); } ctx.stroke(); } }
    // zonas seguras de plataforma
    if (this.safeZone) { for (const ab of M.artboards(doc)) { const sz = M.SAFE_ZONES[this.safeZone] || M.SAFE_ZONES[ab.props.preset]; if (!sz) continue; const p0 = this.toScreen({ x: ab.x, y: ab.y }), p1 = this.toScreen({ x: ab.x + ab.w, y: ab.y + ab.h }); ctx.fillStyle = 'rgba(224,0,122,.10)'; if (sz.top) ctx.fillRect(p0.x, p0.y, p1.x - p0.x, sz.top * z); if (sz.bottom) ctx.fillRect(p0.x, p1.y - sz.bottom * z, p1.x - p0.x, sz.bottom * z); if (sz.left) ctx.fillRect(p0.x, p0.y, sz.left * z, p1.y - p0.y); if (sz.right) ctx.fillRect(p1.x - sz.right * z, p0.y, sz.right * z, p1.y - p0.y); } }
    // líneas de imán
    if (this.snapLines.length) { ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--snap').trim() || '#ff2d8f'; ctx.lineWidth = 1; ctx.setLineDash([]); for (const l of this.snapLines) { const a = this.toScreen({ x: l.x1, y: l.y1 }), b = this.toScreen({ x: l.x2, y: l.y2 }); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); if (l.label) { ctx.font = '600 10px system-ui, sans-serif'; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; const tw = ctx.measureText(l.label).width + 8; ctx.fillStyle = ctx.strokeStyle; ctx.fillRect(mx - tw / 2, my - 8, tw, 16); ctx.fillStyle = '#fff'; ctx.fillText(l.label, mx - tw / 2 + 4, my + 4); } } }
    // medidas (Alt)
    if (this.measure) { ctx.strokeStyle = '#ff2d8f'; ctx.fillStyle = '#ff2d8f'; ctx.lineWidth = 1; ctx.font = '600 10px system-ui, sans-serif'; for (const m of this.measure) { const a = this.toScreen(m.a), b = this.toScreen(m.b); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); const tw = ctx.measureText(m.label).width + 8; const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; ctx.fillRect(mx - tw / 2, my - 8, tw, 16); ctx.fillStyle = '#fff'; ctx.fillText(m.label, mx - tw / 2 + 4, my + 4); ctx.fillStyle = '#ff2d8f'; } }
    // lazo / marquesina propia
    if (this.lassoPts && this.lassoPts.length > 1) { ctx.strokeStyle = sel; ctx.fillStyle = 'rgba(12,54,173,.08)'; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.beginPath(); this.lassoPts.forEach((p, i) => { const s = this.toScreen(p); i ? ctx.lineTo(s.x, s.y) : ctx.moveTo(s.x, s.y); }); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.setLineDash([]); }
    if (this.marquee) { const a = this.toScreen({ x: this.marquee.x, y: this.marquee.y }), b = this.toScreen({ x: this.marquee.x + this.marquee.w, y: this.marquee.y + this.marquee.h }); ctx.strokeStyle = sel; ctx.fillStyle = 'rgba(12,54,173,.08)'; ctx.lineWidth = 1; ctx.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y); }
    // tamaño en vivo mientras se transforma
    if (this.liveSize) { const { x, y, text } = this.liveSize; ctx.font = '600 11px system-ui, sans-serif'; const tw = ctx.measureText(text).width + 10; ctx.fillStyle = sel; ctx.fillRect(x - tw / 2, y, tw, 18); ctx.fillStyle = '#fff'; ctx.fillText(text, x - tw / 2 + 5, y + 13); }
    // hover (resaltado suave del objeto bajo el cursor)
    if (this.hoverId && this.app.sel && !this.app.sel.has(this.hoverId) && this.app.tool === 'select') { const L = M.findLayer(doc, this.hoverId); if (L) { const b = M.bounds(L); const a = this.toScreen({ x: b.x, y: b.y }), bb = this.toScreen({ x: b.x + b.w, y: b.y + b.h }); ctx.strokeStyle = sel; ctx.lineWidth = 1; ctx.globalAlpha = 0.7; ctx.strokeRect(a.x, a.y, bb.x - a.x, bb.y - a.y); ctx.globalAlpha = 1; } }
    for (const fn of this.overlayHooks) { try { fn(ctx, this); } catch (err) { console.warn('overlay', err); } }
    ctx.restore();
    if (this.app.drawRulers) this.app.drawRulers();
  }
  /* ── imán ── */
  snapCandidates(excludeIds) {
    const doc = this.app.doc; const xs = [], ys = []; const add = (b, kind) => { xs.push({ v: b.x, kind, b }, { v: b.x + b.w / 2, kind, b, mid: true }, { v: b.x + b.w, kind, b }); ys.push({ v: b.y, kind, b }, { v: b.y + b.h / 2, kind, b, mid: true }, { v: b.y + b.h, kind, b }); };
    const ex = new Set(excludeIds); const vis = this.visibleScene();
    for (const ab of M.artboards(doc)) { add({ x: ab.x, y: ab.y, w: ab.w, h: ab.h }, 'artboard'); }
    M.walk(doc, (L, parent) => { if (ex.has(L.id) || L.hidden) return; if (L.type === 'frame' && L.props.artboard) return; if (parent && ex.has(parent.id)) return; const b = M.bounds(L); if (b.x > vis.x + vis.w || b.x + b.w < vis.x || b.y > vis.y + vis.h || b.y + b.h < vis.y) return; add(b, 'object'); });
    if (this.showGuides && doc.settings.guides) for (const g of doc.settings.guides) (g.axis === 'x' ? xs : ys).push({ v: g.pos, kind: 'guide' });
    return { xs, ys };
  }
  visibleScene() { const a = this.toScene({ x: 0, y: 0 }), b = this.toScene({ x: this.canvas.width, y: this.canvas.height }); return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y }; }
  /** Dado el rect en movimiento, devuelve {dx, dy, lines} para pegarlo a los candidatos */
  snapRect(rect, cands, { threshold = 6, grid = null } = {}) {
    const th = threshold / this.zoom; const edgesX = [rect.x, rect.x + rect.w / 2, rect.x + rect.w], edgesY = [rect.y, rect.y + rect.h / 2, rect.y + rect.h]; let best = { dx: null, dy: null, dxd: th, dyd: th, lx: null, ly: null };
    for (const e of edgesX) for (const c of cands.xs) { const d = Math.abs(c.v - e); if (d < best.dxd) { best.dxd = d; best.dx = c.v - e; best.lx = c; } }
    for (const e of edgesY) for (const c of cands.ys) { const d = Math.abs(c.v - e); if (d < best.dyd) { best.dyd = d; best.dy = c.v - e; best.ly = c; } }
    if (grid && grid.snap && grid.size) { const gs = grid.size; if (best.dx === null) { const gx = Math.round(rect.x / gs) * gs; if (Math.abs(gx - rect.x) < th) best.dx = gx - rect.x; } if (best.dy === null) { const gy = Math.round(rect.y / gs) * gs; if (Math.abs(gy - rect.y) < th) best.dy = gy - rect.y; } }
    const lines = []; const vis = this.visibleScene();
    if (best.lx) { const v = best.lx.v; const b = best.lx.b; const y0 = b ? Math.min(b.y, rect.y + (best.dy || 0)) : vis.y, y1 = b ? Math.max(b.y + b.h, rect.y + rect.h + (best.dy || 0)) : vis.y + vis.h; lines.push({ x1: v, y1: y0, x2: v, y2: y1 }); }
    if (best.ly) { const v = best.ly.v; const b = best.ly.b; const x0 = b ? Math.min(b.x, rect.x + (best.dx || 0)) : vis.x, x1 = b ? Math.max(b.x + b.w, rect.x + rect.w + (best.dx || 0)) : vis.x + vis.w; lines.push({ x1: x0, y1: v, x2: x1, y2: v }); }
    return { dx: best.dx || 0, dy: best.dy || 0, lines };
  }
  /** Distancias al vecino más cercano a cada lado (guías inteligentes con medida) */
  distanceLines(rect, excludeIds) {
    const doc = this.app.doc; const ex = new Set(excludeIds); const out = []; const ab = M.artboards(doc).find((a) => rect.x >= a.x - 1 && rect.x + rect.w <= a.x + a.w + 1 && rect.y >= a.y - 1 && rect.y + rect.h <= a.y + a.h + 1); const others = [];
    M.walk(doc, (L) => { if (ex.has(L.id) || L.hidden || (L.type === 'frame' && L.props.artboard) || L.children) return; others.push(M.bounds(L)); });
    const overlapY = (b) => b.y < rect.y + rect.h && b.y + b.h > rect.y, overlapX = (b) => b.x < rect.x + rect.w && b.x + b.w > rect.x;
    let left = null, right = null, top = null, bottom = null;
    for (const b of others) { if (overlapY(b)) { if (b.x + b.w <= rect.x && (!left || b.x + b.w > left.x + left.w)) left = b; if (b.x >= rect.x + rect.w && (!right || b.x < right.x)) right = b; } if (overlapX(b)) { if (b.y + b.h <= rect.y && (!top || b.y + b.h > top.y + top.h)) top = b; if (b.y >= rect.y + rect.h && (!bottom || b.y < bottom.y)) bottom = b; } }
    const cy = rect.y + rect.h / 2, cx = rect.x + rect.w / 2;
    if (left) out.push({ a: { x: left.x + left.w, y: cy }, b: { x: rect.x, y: cy }, label: Math.round(rect.x - (left.x + left.w)) + '' }); else if (ab) out.push({ a: { x: ab.x, y: cy }, b: { x: rect.x, y: cy }, label: Math.round(rect.x - ab.x) + '' });
    if (right) out.push({ a: { x: rect.x + rect.w, y: cy }, b: { x: right.x, y: cy }, label: Math.round(right.x - (rect.x + rect.w)) + '' }); else if (ab) out.push({ a: { x: rect.x + rect.w, y: cy }, b: { x: ab.x + ab.w, y: cy }, label: Math.round(ab.x + ab.w - (rect.x + rect.w)) + '' });
    if (top) out.push({ a: { x: cx, y: top.y + top.h }, b: { x: cx, y: rect.y }, label: Math.round(rect.y - (top.y + top.h)) + '' }); else if (ab) out.push({ a: { x: cx, y: ab.y }, b: { x: cx, y: rect.y }, label: Math.round(rect.y - ab.y) + '' });
    if (bottom) out.push({ a: { x: cx, y: rect.y + rect.h }, b: { x: cx, y: bottom.y }, label: Math.round(bottom.y - (rect.y + rect.h)) + '' }); else if (ab) out.push({ a: { x: cx, y: rect.y + rect.h }, b: { x: cx, y: ab.y + ab.h }, label: Math.round(ab.y + ab.h - (rect.y + rect.h)) + '' });
    return out.filter((m) => Number(m.label) > 0);
  }
  /* ── lectura de transformaciones de Fabric → modelo ── */
  readTransform(o) {
    // devuelve {x,y,w,h,rotation,flipX,flipY} en el mundo para un objeto Fabric (hoja)
    const w = o.width * Math.abs(o.scaleX), h = o.height * Math.abs(o.scaleY); const c = o.getCenterPoint(); const angle = M.normDeg(o.angle || 0);
    return { x: c.x - w / 2, y: c.y - h / 2, w, h, rotation: angle, flipX: !!o.flipX, flipY: !!o.flipY, skewX: o.skewX || 0, skewY: o.skewY || 0 };
  }
  /** Tras una transformación de Fabric (incluida ActiveSelection), vuelca al modelo todas las hojas afectadas */
  commitTransforms(objs) {
    const doc = this.app.doc; const changed = [];
    for (const o of objs) { const L = M.findLayer(doc, o.imsId); if (!L) continue; const t = this.readTransform(o);
      if (L.type === 'line') { const l = L.props.line; const bx = Math.min(l.x1, l.x2), by = Math.min(l.y1, l.y2); const m = o.calcTransformMatrix(); const p1 = fabric.util.transformPoint(new fabric.Point(l.x1 - bx - L.w / 2, l.y1 - by - L.h / 2), m), p2 = fabric.util.transformPoint(new fabric.Point(l.x2 - bx - L.w / 2, l.y2 - by - L.h / 2), m); L.props.line = { x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y }; const b = M.bounds(L); Object.assign(L, { x: b.x, y: b.y, w: b.w, h: b.h, rotation: 0 }); changed.push(L.id); continue; }
      if (L.type === 'path' && (Math.abs(t.w - L.w) > 0.01 || Math.abs(t.h - L.h) > 0.01) && !t.rotation && !L.rotation) { // escalar un trazado: aplicar al d
        const sx = L.w ? t.w / L.w : 1, sy = L.h ? t.h / L.h : 1; const c0 = M.center(L); L.props.d = M.transformPathD(L.props.d, (p) => ({ x: (t.x + t.w / 2) + (p.x - c0.x) * sx * (t.flipX !== L.flipX ? -1 : 1), y: (t.y + t.h / 2) + (p.y - c0.y) * sy * (t.flipY !== L.flipY ? -1 : 1) })); const b = M.pathBounds(L.props.d); Object.assign(L, { x: b.x, y: b.y, w: b.w, h: b.h }); for (const s of L.strokes) if (Math.abs(sx - sy) < 1e-6 && false) s.width *= sx; changed.push(L.id); continue; }
      if (L.type === 'text' && Math.abs(t.w - L.w) > 0.01 && Math.abs((t.w / L.w) - (t.h / L.h)) < 1e-3 && Math.abs(o.scaleX - 1) > 1e-6) { // escalar texto uniformemente = tamaño de fuente
        L.props.font.size = Math.max(1, (L.props.font.size || 16) * Math.abs(o.scaleX)); L.props.autoSize = L.props.autoSize || 'auto-height';
      } else if (L.type === 'text' && Math.abs(o.scaleX - 1) > 1e-6 && Math.abs(o.scaleY - 1) < 1e-6) { /* cambio de ancho de caja: lo gestiona Textbox (width) */ }
      Object.assign(L, { x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, flipX: t.flipX, flipY: t.flipY, skewX: t.skewX, skewY: t.skewY });
      if (L.type === 'frame' && L.props.artboard) { /* mover la mesa mueve a sus hijos */ }
      changed.push(L.id);
    }
    M.refitGroups(doc); return changed;
  }
  /* ── exportación ── */
  /** PNG/JPG/WebP del rectángulo `rect` del mundo, a `scale` (1 = píxeles del documento). Oculta temporalmente ids `hide`. */
  async exportRaster(rect, { format = 'png', quality = 0.92, scale = 1, hide = [], background = null, onlyIds = null } = {}) {
    const c = this.canvas; const vp = [...c.viewportTransform]; const active = c.getActiveObject(); c.discardActiveObject(); const hidden = [];
    for (const id of hide) { const o = this.objs.get(id); if (o && o.visible) { o.visible = false; hidden.push(o); } }
    const only = onlyIds ? new Set(onlyIds.flatMap((id) => this.leafIds(id))) : null;
    try { c.setViewportTransform([1, 0, 0, 1, 0, 0]); c.calcViewportBoundaries(); const prevBg = c.backgroundColor; if (background) c.backgroundColor = background; const el = c.toCanvasElement(scale, { left: rect.x, top: rect.y, width: rect.w, height: rect.h, filter: (o) => !o.imsOverlay && (!only || only.has(o.imsId)) && !(o.imsArtboard && only) }); c.backgroundColor = prevBg; const mime = format === 'jpg' || format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png'; const blob = await new Promise((res) => el.toBlob(res, mime, quality)); return { blob, width: el.width, height: el.height, canvas: el }; }
    finally { for (const o of hidden) o.visible = true; c.setViewportTransform(vp); const live = active && (active.type === 'activeselection' ? active.getObjects().every((o) => c.getObjects().includes(o)) : c.getObjects().includes(active)); if (live) { this.suppress++; try { c.setActiveObject(active); } finally { this.suppress--; } } c.requestRenderAll(); }
  }
  async thumbnail(maxSide = 480) { const abs = M.artboards(this.app.doc); const b = abs.length ? M.bounds(abs[0]) : M.unionBounds(this.app.doc.layers.map(M.bounds)); if (!b.w || !b.h) return null; const scale = Math.min(1, maxSide / Math.max(b.w, b.h)); const r = await this.exportRaster(b, { format: 'png', scale, background: '#ffffff' }); return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(r.blob); }); }
  /** Color del píxel bajo un punto del mundo (cuentagotas) */
  pickColor(scenePt) { try { const el = this.canvas.toCanvasElement(1, { left: scenePt.x * this.zoom + this.vpt[4] - 0.5, top: scenePt.y * this.zoom + this.vpt[5] - 0.5, width: 1, height: 1 }); const d = el.getContext('2d').getImageData(0, 0, 1, 1).data; if (!d[3]) return null; return toCss({ r: d[0], g: d[1], b: d[2], a: 1 }); } catch { return null; } }
  /** Datos de píxeles de una imagen/raster para varita mágica, quitar fondo, etc. */
  layerPixels(L) { if (L.type === 'raster') { const s = this.rasters.get(L.id); return s ? { canvas: s, w: s.width, h: s.height } : null; } const o = this.objs.get(L.id); const el = o && o._element; if (!el) return null; const cv = document.createElement('canvas'); cv.width = el.naturalWidth || el.width; cv.height = el.naturalHeight || el.height; cv.getContext('2d').drawImage(el, 0, 0); return { canvas: cv, w: cv.width, h: cv.height }; }
}
