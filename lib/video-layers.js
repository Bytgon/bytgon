// lib/video-layers.js — Node ↔ Chromium sin cabeza: abre video-render.html servido por el propio Bytgon, carga el proyecto y
// (a) renderiza las capas HTML (texto/formas/stickers) a PNG con alfa para el compilador ffmpeg, deduplicando por épocas,
// (b) renderiza fotogramas completos para el motor «navegador». Sin dependencias (CDP por tubería).
import fs from 'node:fs';
import path from 'node:path';
import { Headless } from './video-headless.js';
import { mediaToken } from './video-store.js';
export function serverBase() { return process.env.BYTGON_INTERNAL_BASE || `http://127.0.0.1:${process.env.PORT || 4000}`; }
export class RenderPage {
  constructor({ base = serverBase(), log = null, width = 1920, height = 1080 } = {}) { this.base = base; this.log = log || (() => {}); this.width = width; this.height = height; this.h = null; this.page = null; }
  async open(project, { width, height, layersOnly = false } = {}) { this.h = await new Headless({ log: this.log }).launch(); this.page = await this.h.newPage({ width: Math.max(320, width || this.width), height: Math.max(240, height || this.height) }); const url = `${this.base}/video-render.html?mt=${encodeURIComponent(mediaToken())}&base=${encodeURIComponent(this.base)}`; await this.page.goto(url, { timeoutMs: 60000 }); const ok = await this.page.waitFor(() => window.__bvsRenderReady === true, 30000); if (!ok) throw new Error('la página de render no arrancó: ' + (this.page.errors[0] || this.page.console[0] || 'sin detalle')); const info = await this.page.evaluate(async (p, o) => window.BVS_RENDER.load(p, o), project, { width: width || project.settings.width, height: height || project.settings.height, skipProbe: !!layersOnly }); this.info = info; if (this.page.errors.length) this.log('[render-page] errores: ' + this.page.errors.slice(0, 3).join(' | ')); return info; }
  async frame(t, opts = {}) { const b64 = await this.page.evaluate(async (tt, o) => window.BVS_RENDER.frame(tt, o), t, opts); return Buffer.from(b64, 'base64'); }
  async layer(clipId, tau, opts = {}) { const r = await this.page.evaluate(async (id, tt, o) => window.BVS_RENDER.layer(id, tt, o), clipId, tau, opts); if (!r || r.empty) return null; return { png: Buffer.from(r.png, 'base64'), x: r.x, y: r.y, w: r.w, h: r.h }; }
  async close() { try { if (this.h) await this.h.close(); } catch {} this.h = null; this.page = null; }
}
/** `env.layers` del compilador: jobs [{clipId, clip, epochs, fps, W, H}] → { clipId: [{tau0,tau1,file|pattern,startNumber,x,y,w,h}] } */
export async function renderHtmlLayers(jobs, { tmpDir, project, base, log = () => {}, onProgress = null, page: existing = null }) {
  if (!jobs.length) return {}; const first = jobs[0]; const rp = existing || new RenderPage({ base, log, width: first.W, height: first.H }); if (!existing) await rp.open(project, { width: first.W, height: first.H, layersOnly: true }); const out = {}; let done = 0; const total = jobs.reduce((n, j) => n + j.epochs.reduce((m, e) => m + (e.mode === 'frames' ? e.frames : 1), 0), 0);
  try { for (const job of jobs) { const segs = []; const dir = path.join(tmpDir, `layer-${job.clipId}`); fs.mkdirSync(dir, { recursive: true }); let k = 0;
      for (const e of job.epochs) { if (e.mode === 'static') { const tau = Math.min(e.t1 - 1e-4, (e.t0 + e.t1) / 2); const r = await rp.layer(job.clipId, tau); done++; if (onProgress) onProgress(done / total); if (!r) continue; const f = path.join(dir, `s${k++}.png`); fs.writeFileSync(f, r.png); segs.push({ tau0: e.t0, tau1: e.t1, file: f, x: r.x, y: r.y, w: r.w, h: r.h }); }
        else { // secuencia: caja envolvente común a toda la época para que todos los PNG midan igual
          const n = Math.max(1, e.frames); const frames = []; let bx0 = 1e9, by0 = 1e9, bx1 = -1e9, by1 = -1e9; for (let i = 0; i < n; i++) { const tau = Math.min(e.t1 - 1e-4, e.t0 + (i + 0.5) / job.fps); const r = await rp.layer(job.clipId, tau, { pad: 8 }); done++; if (onProgress) onProgress(done / total); frames.push(r); if (r) { bx0 = Math.min(bx0, r.x); by0 = Math.min(by0, r.y); bx1 = Math.max(bx1, r.x + r.w); by1 = Math.max(by1, r.y + r.h); } } if (bx1 <= bx0) continue; const W = bx1 - bx0, H = by1 - by0; const sdir = path.join(dir, `seq${k++}`); fs.mkdirSync(sdir, { recursive: true }); const { decodePng, encodePng } = await import('./video-png.js'); for (let i = 0; i < n; i++) { const r = frames[i]; const full = new Uint8Array(W * H * 4); if (r) { const d = decodePng(r.png); for (let y = 0; y < d.height; y++) { const dy = y + r.y - by0; if (dy < 0 || dy >= H) continue; const dx = r.x - bx0; full.set(d.data.subarray(y * d.width * 4, (y + 1) * d.width * 4), (dy * W + dx) * 4); } } fs.writeFileSync(path.join(sdir, String(i).padStart(6, '0') + '.png'), encodePng(full, W, H, 4)); } segs.push({ tau0: e.t0, tau1: e.t1, pattern: path.join(sdir, '%06d.png'), startNumber: 0, x: bx0, y: by0, w: W, h: H }); } }
      out[job.clipId] = segs; } }
  finally { if (!existing) await rp.close(); }
  return out;
}
