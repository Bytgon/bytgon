// workers/bgremove.worker.js — quitar fondo / seleccionar sujeto en el navegador, sin coste y sin subir datos:
// Transformers.js (Apache-2.0) + MODNet (Apache-2.0, 6,6 MB cuantizado, autoalojado en /assets/models/modnet) por defecto;
// BEN2 (MIT, ~220 MB, desde Hugging Face bajo demanda) como «alta calidad». Mensajes: {id, rgba, w, h, model} → {id, mask(Uint8 alpha), w, h, ms}
let T = null; const pipes = new Map();
async function lib() { if (T) return T; T = await import('/assets/vendor/transformers-4.3.2.web.min.js'); T.env.allowLocalModels = true; T.env.localModelPath = '/assets/models/'; T.env.useBrowserCache = true; return T; }
async function pipe(model) {
  if (pipes.has(model)) return pipes.get(model); const t = await lib();
  const p = (async () => {
    if (model === 'ben2') { t.env.allowRemoteModels = true; try { return await t.pipeline('background-removal', 'onnx-community/BEN2-ONNX', { dtype: 'fp16', device: 'wasm', progress_callback: (x) => self.postMessage({ progress: x }) }); } catch (e) { return await t.pipeline('image-segmentation', 'onnx-community/BEN2-ONNX', { dtype: 'fp16', device: 'wasm', progress_callback: (x) => self.postMessage({ progress: x }) }); } }
    t.env.allowRemoteModels = false; try { return await t.pipeline('background-removal', 'modnet', { dtype: 'q8', device: 'wasm', progress_callback: (x) => self.postMessage({ progress: x }) }); } catch (e) { t.env.allowRemoteModels = true; return await t.pipeline('background-removal', 'Xenova/modnet', { dtype: 'q8', device: 'wasm', progress_callback: (x) => self.postMessage({ progress: x }) }); }
  })();
  pipes.set(model, p); try { return await p; } catch (e) { pipes.delete(model); throw e; }
}
self.onmessage = async (ev) => {
  const { id, rgba, w, h, model = 'modnet' } = ev.data; const t0 = Date.now();
  try {
    const t = await lib(); const P = await pipe(model);
    const img = new t.RawImage(new Uint8ClampedArray(rgba), w, h, 4);
    const out = await P(img); const res = Array.isArray(out) ? out[0] : out;
    // la salida es una RawImage RGBA con alfa = máscara (background-removal) o {mask} (image-segmentation)
    let mask;
    if (res && res.mask) { const mk = res.mask; const m = mk.channels === 1 ? mk.data : (() => { const d = new Uint8ClampedArray(mk.width * mk.height); for (let i = 0; i < d.length; i++) d[i] = mk.data[i * mk.channels]; return d; })(); mask = mk.width === w && mk.height === h ? m : resample(m, mk.width, mk.height, w, h); }
    else if (res && res.data) { const ch = res.channels || 4; const m = new Uint8ClampedArray(res.width * res.height); for (let i = 0; i < m.length; i++) m[i] = ch === 4 ? res.data[i * 4 + 3] : res.data[i * ch]; mask = res.width === w && res.height === h ? m : resample(m, res.width, res.height, w, h); }
    else throw new Error('salida del modelo no reconocida');
    self.postMessage({ id, mask: mask.buffer, w, h, ms: Date.now() - t0, model }, [mask.buffer]);
  } catch (e) { self.postMessage({ id, error: String(e && e.message || e) }); }
};
function resample(src, sw, sh, dw, dh) { const out = new Uint8ClampedArray(dw * dh); for (let y = 0; y < dh; y++) { const sy = Math.min(sh - 1, Math.floor(y * sh / dh)); for (let x = 0; x < dw; x++) { const sx = Math.min(sw - 1, Math.floor(x * sw / dw)); out[y * dw + x] = src[sy * sw + sx]; } } return out; }
