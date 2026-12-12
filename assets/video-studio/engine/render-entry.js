// assets/video-studio/engine/render-entry.js — página de render sin interfaz (video-render.html) para Chromium sin cabeza:
// el worker de exportación carga aquí el proyecto y pide fotogramas completos (motor «navegador») o capas sueltas con alfa
// (texto, formas, stickers → PNG para el motor ffmpeg). Mismo compositor, mismo texto, misma salida que el visor.
// v208 (Video Studio 3):
//   · stream(): la página recorre ella sola los fotogramas y envía cada uno EN CRUDO (RGBA) por HTTP al worker, que lo pasa a
//     ffmpeg. Sin PNG, sin base64 por CDP y sin esperar a requestAnimationFrame (en Chromium sin cabeza con dibujo por
//     software cada rAF costaba ~700 ms a 1080×1920; leer los píxeles cuesta ~2 ms).
//   · modo anfitrión (?host=1): la página vive en un iframe de la composición Remotion «BvsStudio», que le entrega el proyecto
//     y le pide cada fotograma por mensajes (postMessage). Es el motor «Remotion»: mismo compositor, otro director de orquesta.
import * as M from '../model.js';
import { Compositor } from './compositor.js';
import { MediaProvider } from './media.js';
const q = new URL(location.href).searchParams; const MT = q.get('mt') || ''; const BASE = q.get('base') || ''; const HOST = q.get('host') === '1';
const state = { project: null, C: null, media: null, W: 0, H: 0, fonts: false, stream: null, late: 0 };
function fileUrl(id, kind) { return `${BASE}/api/video-studio/file?id=${encodeURIComponent(id)}&kind=${encodeURIComponent(kind)}${MT ? '&mt=' + MT : ''}`; }
async function waitFonts(project) { const fams = new Set(); for (const { clip } of M.allClips(project, { comps: true })) if (clip.type === 'text') fams.add((clip.style && clip.style.fontFamily) || 'Poppins'); try { for (const f of fams) { const fam = f.split(',')[0].replace(/["']/g, '').trim(); await document.fonts.load(`700 40px "${fam}"`).catch(() => {}); await document.fonts.load(`400 40px "${fam}"`).catch(() => {}); } await document.fonts.ready; } catch {} }
const tick = () => new Promise((r) => setTimeout(r, 4));
/** espera a que las fuentes de vídeo/imagen de los clips activos en t tengan EXACTAMENTE su fotograma listo.
 *  (sin requestAnimationFrame: en la página de render nada depende de la pantalla) */
async function waitMedia(t, timeoutMs = 12000) {
  const media = state.media; const active = M.clipsAtWithTails(state.project, t).filter(({ clip }) => clip.type === 'video' || clip.type === 'image'); if (media.bindLanes) media.bindLanes(t, active, { lookahead: false });
  /* vídeo: decodificación exacta en secuencia; lo que no pueda ir así (otro contenedor, códec o rotación) usa el <video> */
  let viaElement = active.filter(({ clip }) => clip.type === 'video'); if (media.exact && !state.noExact) { try { viaElement = await media.prepareExact(t, active); } catch (e) { console.warn('[bvs] fuentes exactas: ' + e.message); } }
  const slow = new Set(viaElement.map((e) => e.clip.id)); const t0 = performance.now();
  while (performance.now() - t0 < timeoutMs) { let ok = true;
    for (const ent of active) { const clip = ent.clip; const meta = media.assets[clip.assetId]; if (!meta) continue; if (clip.type === 'image') { const e = media.imageEntry(clip.assetId); if (!e.ready && !media.failed.has(clip.assetId)) ok = false; continue; } if (!slow.has(clip.id)) continue; const v = media.videoFor(clip, meta); if (media.failed.has(v.key)) continue; const want = media.seekTimeFor(ent, t, meta); if (!v.ready || v.el.readyState < 2) { ok = false; continue; } if (Math.abs(v.el.currentTime - want) > 0.0005 + 0.25 / Math.max(1, meta.fps || 30) || v.seeking) { if (!v.seeking) media.seekTo(v, want); ok = false; } }
    if (ok) return true; await tick(); }
  state.late++; return false;
}
/** comprueba al cargar que CADA vídeo del proyecto se puede decodificar aquí (exacto o <video>); si no, error claro → el worker cambia de motor */
async function probeSources(p) { const media = state.media; const seen = new Map(); for (const { clip } of M.allClips(p, { comps: true })) { if (clip.type !== 'video' || clip.enabled === false) continue; const meta = media.assets[clip.assetId]; if (!meta) continue; const variant = media.variantFor(clip, meta); const k = clip.assetId + ':' + variant; if (!seen.has(k)) seen.set(k, { clip, meta, variant }); }
  const bad = []; for (const { clip, meta } of seen.values()) { const ent = { clip, track: null }; let viaEl = [ent]; if (media.exact && !state.noExact) { try { viaEl = await media.prepareExact(clip.start, [ent]); } catch { viaEl = [ent]; } } if (!viaEl.length) continue;
    const v = media.videoFor(clip, meta); const t0 = performance.now(); while (!v.ready && !media.failed.has(v.key) && performance.now() - t0 < 15000) await tick(); if (!v.ready) bad.push(`«${meta.name || clip.assetId}»${meta.vcodec ? ' (' + meta.vcodec + ')' : ''}`); }
  if (bad.length) throw new Error(`Chromium no puede decodificar ${bad.join(', ')} en este servidor`); }
function size(p, width, height) { const pw = p.settings.width, ph = p.settings.height; const W = width || pw, H = height || ph; const S = Math.min(W / pw, H / ph); return { rs: S, RW: Math.max(2, Math.round(pw * S)), RH: Math.max(2, Math.round(ph * S)) }; }
const API = {
  /** carga el proyecto. width/height = tamaño de SALIDA: el lienzo del proyecto se encaja dentro (contener) y el worker pone las bandas */
  async load(project, opts0 = {}) { const { width, height, renderScale = 1 } = opts0;
    const p = M.migrate(project); state.project = p; const cv = document.getElementById('c'); state.W = p.settings.width; state.H = p.settings.height; const sz = width ? size(p, width, height) : { rs: renderScale };
    state.C = new Compositor(cv, { W: p.settings.width, H: p.settings.height, renderScale: sz.rs }); state.noExact = q.get('exact') === '0'; state.media = new MediaProvider(state.C, { fileUrl, proxy: 'original', exact: true }); state.media.setProject(p); await waitFonts(p); if (!opts0.skipProbe) await probeSources(p);
    /* modo anfitrión (motor Remotion): con el Chromium propio de Remotion el <video> clásico no entrega fotogramas a WebGL, así que se
       exige decodificación exacta en TODOS los vídeos y, si alguno no la admite, se dice claro (el worker pasa a otro motor). Con el
       lanzador de Bytgon (?soft=1: el Chromium del editor, sin GPU) el <video> funciona igual que en el motor «navegador». */
    if (HOST && !opts0.skipProbe && q.get('soft') !== '1') { const no = Object.entries(state.media.exactInfo()).filter(([, v]) => !v.ok); if (no.length) { const names = no.map(([k, v]) => { const a = state.media.assets[k.split(':')[0]]; return `«${(a && a.name) || k}» (${v.why})`; }); throw new Error(`el motor Remotion necesita leer el vídeo fotograma a fotograma y no puede con ${names.join(', ')}`); } }
    for (const { clip } of M.allClips(p)) { if (clip.type === 'image') state.media.imageEntry(clip.assetId); }
    return { W: state.W, H: state.H, RW: state.C.RW, RH: state.C.RH, duration: M.computeDuration(p), background: p.settings.background || '#000000', sources: state.media.exactInfo() };
  },
  /** fotograma completo en t → PNG base64 (compatibilidad y capturas sueltas) */
  async frame(t, { transparent = false } = {}) { await waitMedia(t); state.C.render(state.project, t, state.media, { transparent }); return state.C.canvas.toDataURL('image/png').split(',')[1]; },
  /** dibuja el fotograma en t y lo deja en el lienzo (modo anfitrión) */
  async draw(t) { const ok = await waitMedia(t); state.C.render(state.project, t, state.media, { transparent: false }); return ok; },
  /** v208 · motor «navegador»: recorre [start, start + frames/fps) y POSTea cada fotograma en crudo (RGBA, de abajo arriba) a `url`.
   *  Devuelve enseguida; el progreso y el final llegan al worker por HTTP (/frame, /done, /error). */
  stream({ url, start = 0, frames = 1, fps = 30, end = 1e9 } = {}) {
    const C = state.C, gl = C.gl; const W = C.RW, H = C.RH; const buf = new Uint8Array(W * H * 4); const st = state.stream = { done: 0, total: frames, error: null, stop: false, late: 0 };
    const post = (path, body, type = 'text/plain') => fetch(url + path, { method: 'POST', mode: 'cors', headers: { 'Content-Type': type }, body });
    const tm = st.ms = { wait: 0, render: 0, read: 0, post: 0 }; const now = () => performance.now();
    (async () => { try { for (let i = 0; i < frames; i++) { if (st.stop) break; const t = Math.min(start + (i + 0.5) / fps, end - 1e-4); const a0 = now(); const okMedia = await waitMedia(t); if (!okMedia) st.late++; const a1 = now(); C.renderInto(state.project, t, state.media, buf); const a2 = now(); const a3 = a2; const r = await post(`/frame?i=${i}${okMedia ? '' : '&late=1'}`, buf); if (!r.ok) throw new Error(`el worker rechazó el fotograma ${i} (HTTP ${r.status})`); tm.wait += a1 - a0; tm.render += a2 - a1; tm.read += a3 - a2; tm.post += now() - a3; st.done = i + 1; }
      await post(`/done?n=${st.done}&late=${st.late}`, JSON.stringify({ ms: Object.fromEntries(Object.entries(tm).map(([k, v]) => [k, Math.round(v / Math.max(1, st.done))])) })); }
    catch (e) { st.error = String((e && e.message) || e); try { await post('/error', st.error); } catch {} } })();
    return { W, H, frames };
  },
  stopStream() { if (state.stream) state.stream.stop = true; },
  /** una capa sola (clip) en tau local → PNG con alfa recortado a su caja envolvente (px de salida) */
  async layer(clipId, tau, { pad = 0 } = {}) { const f = M.findClip(state.project, clipId); if (!f) throw new Error('clip no encontrado: ' + clipId); const clip = f.clip; const t = clip.start + tau; if (clip.type === 'video' || clip.type === 'image') await waitMedia(t); const C = state.C; C.render(state.project, t, state.media, { transparent: true, onlyClipIds: [clipId] }); const rs = C.rs; let b; try { const src = state.media.textCache.get(clipId); const box = src && src.r ? src.r.box : null; b = C.layerBounds(clip, tau, { box }); if (src && src.r) { b.x += (src.r.offset.x || 0); b.y += (src.r.offset.y || 0); const ex = Math.max(0, (src.r.scale - 1) * b.w / 2); b.x -= ex; b.y -= ex; b.w += ex * 2; b.h += ex * 2; } } catch { b = { x: 0, y: 0, w: state.W, h: state.H }; } const m = (pad + 24) * rs; let x = Math.floor(b.x * rs - m), y = Math.floor(b.y * rs - m), w = Math.ceil(b.w * rs + m * 2), h = Math.ceil(b.h * rs + m * 2); x = Math.max(0, x); y = Math.max(0, y); w = Math.min(C.RW - x, w); h = Math.min(C.RH - y, h); if (w <= 0 || h <= 0) return { empty: true }; const tmp = document.createElement('canvas'); tmp.width = w; tmp.height = h; tmp.getContext('2d').drawImage(C.canvas, x, y, w, h, 0, 0, w, h); return { png: tmp.toDataURL('image/png').split(',')[1], x, y, w, h }; },
  layerBounds(clipId, tau) { const f = M.findClip(state.project, clipId); if (!f) return null; return state.C.layerBounds(f.clip, tau); },
  stats() { return state.C ? { ...state.C.stats, late: state.late, sources: state.media.exactInfo() } : null; },
};
window.BVS_RENDER = API; window.__bvsRenderReady = true;
/* ── modo anfitrión: la composición Remotion «BvsStudio» dirige esta página por mensajes ── */
if (HOST && window.parent && window.parent !== window) {
  const say = (msg) => { try { window.parent.postMessage({ source: 'bvs-render', ...msg }, '*'); } catch {} };
  let chain = Promise.resolve();
  window.addEventListener('message', (e) => { const d = e.data || {}; if (!d || d.source !== 'bvs-host') return;
    if (d.type === 'hello') { say({ type: state.project ? 'ready' : 'boot' }); return; }
    if (d.type === 'load') { chain = chain.then(async () => { try { const info = await API.load(d.project, d.opts || {}); document.body.style.background = info.background; say({ type: 'ready', info }); } catch (err) { say({ type: 'error', message: 'no pude cargar el proyecto: ' + ((err && err.message) || err) }); } }); return; }
    if (d.type === 'frame') { chain = chain.then(async () => { try { const ok = await API.draw(d.t); say({ type: 'frame', id: d.id, late: !ok }); } catch (err) { say({ type: 'error', message: `fotograma ${d.id}: ` + ((err && err.message) || err) }); } }); } });
  window.addEventListener('error', (e) => say({ type: 'error', message: String(e.message || e.error || 'error en la página de render') }));
  say({ type: 'boot' });
}
