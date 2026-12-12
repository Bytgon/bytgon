// workers/vectorize.worker.js — vectorización en segundo plano: vtracer (wasm, MIT/Apache) con imagetracer (dominio público)
// como respaldo. Mensajes: {id, rgba, w, h, options, engine:'vtracer'|'imagetracer'} → {id, svg, ms} | {id, error}
let vt = null, vtFailed = false;
async function ensureVt() { if (vt || vtFailed) return vt; try { importScripts('/assets/vendor/vtracer/vtracer-browser.js'); vt = await self.initVtracer('/assets/vendor/vtracer/vtracer_wasm_bg.wasm'); } catch (e) { vtFailed = true; console.warn('[vectorize.worker] vtracer no disponible:', e && e.message); } return vt; }
let it = null; function ensureIt() { if (it) return it; try { importScripts('/assets/vendor/imagetracer-1.2.6.js'); it = self.ImageTracer; } catch (e) { console.warn('[vectorize.worker] imagetracer no disponible:', e && e.message); } return it; }
const VT_ALLOW = ['preset', 'clustering', 'hierarchical', 'mode', 'filterSpeckle', 'colorPrecision', 'layerDifference', 'cornerThreshold', 'lengthThreshold', 'maxIterations', 'spliceThreshold', 'simplify', 'pathPrecision', 'palette', 'maxColors', 'optimize', 'binaryThreshold', 'adaptive', 'adaptiveWindow', 'adaptiveT', 'watershedDetail'];
function grayscale(rgba) { for (let i = 0; i < rgba.length; i += 4) { const y = Math.round(0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2]); rgba[i] = rgba[i + 1] = rgba[i + 2] = y; } }
function flattenAlpha(rgba, bg = 255) { for (let i = 0; i < rgba.length; i += 4) { const a = rgba[i + 3] / 255; if (a < 1) { rgba[i] = Math.round(rgba[i] * a + bg * (1 - a)); rgba[i + 1] = Math.round(rgba[i + 1] * a + bg * (1 - a)); rgba[i + 2] = Math.round(rgba[i + 2] * a + bg * (1 - a)); rgba[i + 3] = 255; } } }
self.onmessage = async (ev) => {
  const { id, rgba, w, h, options = {}, engine = 'vtracer' } = ev.data; const t0 = Date.now();
  try {
    const data = new Uint8ClampedArray(rgba); if (options.grayscale) grayscale(data); flattenAlpha(data, options.bgWhite === false ? 0 : 255);
    let svg = null, used = engine;
    if (engine !== 'imagetracer') { const v = await ensureVt(); if (v) { const o = {}; for (const k of VT_ALLOW) if (options[k] !== undefined && options[k] !== null && options[k] !== '') o[k] = options[k]; svg = v.vectorize_rgba(new Uint8Array(data.buffer), w, h, o); used = 'vtracer'; } }
    if (!svg) { const I = ensureIt(); if (!I) throw new Error('ningún motor de vectorización disponible'); const imgd = { width: w, height: h, data }; const o = { ltres: options.lengthThreshold ?? 1, qtres: options.spliceThreshold ? options.spliceThreshold / 45 : 1, pathomit: options.filterSpeckle ?? 8, rightangleenhance: true, numberofcolors: options.maxColors || 16, mincolorratio: 0, colorquantcycles: 3, blurradius: 0, strokewidth: 0, linefilter: false, scale: 1, roundcoords: 2, viewbox: true, desc: false }; if (options.clustering === 'bw') { o.numberofcolors = 2; o.pal = [{ r: 0, g: 0, b: 0, a: 255 }, { r: 255, g: 255, b: 255, a: 255 }]; } svg = I.imagedataToSVG(imgd, o); used = 'imagetracer'; }
    if (options.ignoreWhite) svg = svg.replace(/<path[^>]*fill="(#f[c-f]f[c-f]f[c-f]|#ffffff|rgb\(25[0-5],\s*25[0-5],\s*25[0-5]\))"[^>]*\/>/gi, '');
    self.postMessage({ id, svg, ms: Date.now() - t0, engine: used });
  } catch (e) { self.postMessage({ id, error: String(e && e.message || e) }); }
};
