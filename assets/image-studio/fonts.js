// assets/image-studio/fonts.js — Bytgon Image Studio 2 · fuentes: pack OFL de la casa (/assets/fonts), fuentes del sistema,
// fuentes subidas por el usuario, carga perezosa con FontFace, previsualización en el selector y conversión texto→trazado
// con opentype.js (para «convertir a trazados», texto en trazado exacto y exportación PDF sin depender de la fuente).
import { store } from '../studio-kit/kit.js?v=2550';

export const SYSTEM_FONTS = ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New', 'Impact', 'Comic Sans MS', 'Segoe UI', 'system-ui'];
export class Fonts {
  constructor(app) { this.app = app; this.catalog = []; this.uploaded = []; this.loaded = new Set(); this.loading = new Map(); this.recent = store.get('ims_fonts_recent', []); this.ot = null; this.otFonts = new Map(); }
  async init() {
    try { const r = await this.app.api('fonts_catalog'); this.catalog = r.families || []; this.uploaded = r.uploaded || []; } catch { try { const r = await fetch('/assets/fonts/catalog.json').then((x) => x.json()); this.catalog = r.families || []; } catch {} }
    // declarar @font-face de todo el catálogo (sin descargar: el navegador solo baja lo que se usa)
    const css = []; for (const f of this.catalog) for (const file of f.files) css.push(`@font-face{font-family:"${f.family}";font-style:${file.style};font-weight:${file.weight};font-display:swap;src:url("/assets/fonts/${file.file}") format("woff2");${file.range ? 'unicode-range:' + file.range + ';' : ''}}`);
    for (const u of this.uploaded) css.push(`@font-face{font-family:"${u.family}";src:url("${u.url}");font-display:swap;}`);
    let st = document.getElementById('ims-fonts'); if (!st) { st = document.createElement('style'); st.id = 'ims-fonts'; document.head.appendChild(st); } st.textContent = css.join('\n');
  }
  families() { const cat = this.catalog.map((f) => ({ family: f.family, category: f.category, weights: f.weights, source: 'pack' })); const up = this.uploaded.map((u) => ({ family: u.family, category: 'subida', weights: [400], source: 'upload' })); const sys = SYSTEM_FONTS.map((s) => ({ family: s, category: 'sistema', weights: [400, 700], source: 'system' })); return [...up, ...cat, ...sys]; }
  byName(name) { return this.catalog.find((f) => f.family.toLowerCase() === String(name || '').toLowerCase()) || null; }
  cssFamily(name) { return name || 'Inter'; }
  weightsOf(name) { const f = this.byName(name); return f ? f.weights : [400, 700]; }
  /** Garantiza que la fuente está cargada (para que Fabric mida bien) */
  async ensure(family, weight = 400, italic = false) {
    const key = `${family}|${weight}|${italic ? 'i' : 'n'}`; if (this.loaded.has(key)) return true; if (this.loading.has(key)) return this.loading.get(key);
    const p = (async () => { try { await document.fonts.load(`${italic ? 'italic ' : ''}${weight} 16px "${family}"`); this.loaded.add(key); return true; } catch { return false; } })();
    this.loading.set(key, p); const r = await p; this.loading.delete(key); return r;
  }
  async ensureDoc(doc) { const M = await import('./model.js?v=255'); const seen = new Set(); const jobs = []; for (const L of M.allLayers(doc)) if (L.type === 'text') { const f = L.props.font || {}; const k = `${f.family}|${f.weight}|${f.italic}`; if (!seen.has(k)) { seen.add(k); jobs.push(this.ensure(f.family, f.weight || 400, !!f.italic)); } for (const r of L.props.runs || []) if (r.style && (r.style.family || r.style.weight)) jobs.push(this.ensure(r.style.family || f.family, r.style.weight || f.weight || 400, !!(r.style.italic ?? f.italic))); } await Promise.all(jobs); }
  touch(family) { this.recent = [family, ...this.recent.filter((x) => x !== family)].slice(0, 8); store.set('ims_fonts_recent', this.recent); }
  async upload(file) { const r = await this.app.upload(file, { kind: 'font', name: file.name }); if (!r.ok) throw new Error(r.error || 'no se pudo subir la fuente'); this.uploaded.push({ family: r.family, file: r.path, url: r.url, uploaded: true }); const st = document.getElementById('ims-fonts'); if (st) st.textContent += `\n@font-face{font-family:"${r.family}";src:url("${r.url}");font-display:swap;}`; return r; }
  /* ── opentype.js: texto → trazados ── */
  async opentype() { if (this.ot) return this.ot; this.ot = (await import('../vendor/opentype-2.0.0.min.mjs')); return this.ot.default || this.ot; }
  /** Fuente opentype para una familia/peso. El pack web es woff2 (opentype no lo lee), así que se usa la copia WOFF de assets/fonts-ot o la fuente subida. */
  async otFont(family, weight = 400, italic = false) {
    const key = `${family}|${weight}|${italic ? 'i' : 'n'}`; if (this.otFonts.has(key)) return this.otFonts.get(key);
    const ot = await this.opentype(); const up = this.uploaded.find((u) => u.family === family); let url = null;
    if (up && /\.(ttf|otf|woff)$/i.test(up.file)) url = up.url; else { const f = this.byName(family); if (f) { const w = f.weights.includes(weight) ? weight : f.weights.reduce((a, b) => (Math.abs(b - weight) < Math.abs(a - weight) ? b : a)); url = `/assets/fonts-ot/${f.slug}/${w}${italic ? 'i' : ''}.woff`; } }
    if (!url) throw new Error('No tengo el archivo TTF de ' + family);
    const buf = await fetch(url).then((r) => { if (!r.ok) throw new Error('fuente no disponible en TTF: ' + family); return r.arrayBuffer(); });
    const font = ot.parse(buf); this.otFonts.set(key, font); return font;
  }
  /** Trazado SVG (coordenadas del mundo) de una capa de texto; null si no hay TTF. */
  async textToPathD(L) {
    const f = L.props.font || {}; let font; try { font = await this.otFont(f.family, f.weight || 400, !!f.italic); } catch (e) { console.warn(e.message); return null; }
    const M = await import('./model.js?v=255'); const size = f.size || 16, lh = (f.lineHeight || 1.2) * size; const lines = String(L.props.text || '').split('\n'); const parts = []; const ls = f.letterSpacing || 0;
    const total = lines.length * lh; const y0 = L.props.vAlign === 'middle' ? L.y + (L.h - total) / 2 : L.props.vAlign === 'bottom' ? L.y + L.h - total : L.y;
    lines.forEach((line, i) => { const text = f.case === 'upper' ? line.toUpperCase() : f.case === 'lower' ? line.toLowerCase() : line; const adv = font.getAdvanceWidth(text, size, { letterSpacing: ls / size }); const x = L.props.align === 'center' ? L.x + (L.w - adv) / 2 : L.props.align === 'right' ? L.x + L.w - adv : L.x; const y = y0 + i * lh + size * 0.8; const p = font.getPath(text, x, y, size, { letterSpacing: ls / size }); const d = p.toPathData(2); if (d) parts.push(d); });
    const d = parts.join(''); if (!d) return null;
    return L.rotation ? M.transformPathD(d, (p) => M.rotatePt(p, M.center(L), L.rotation)) : d;
  }
}
