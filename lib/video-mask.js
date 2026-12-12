// lib/video-mask.js — rasteriza máscaras del modelo (misma SDF que el shader) a PNG en escala de gris para `alphamerge`,
// y expone las «épocas» de una máscara animada (cuándo cambia) para generar solo los fotogramas necesarios.
import * as M from '../assets/video-studio/model.js';
import { encodePng } from './video-png.js';
/** PNG gris (8 bits) de w×h con el alfa de la máscara en el instante local tau. `scale` reduce la resolución de cálculo. */
export function rasterizeMask(clip, mask, w, h, tau = 0, { scale = 1 } = {}) {
  const W = Math.max(1, Math.round(w * scale)), H = Math.max(1, Math.round(h * scale)); const px = new Uint8Array(W * H); const inv = 1 / scale; const f = M.makeMaskSampler(mask, tau, clip);
  for (let y = 0; y < H; y++) { const py = (y + 0.5) * inv - h / 2; for (let x = 0; x < W; x++) { const pxx = (x + 0.5) * inv - w / 2; px[y * W + x] = Math.round(255 * f(pxx, py)); } }
  return { png: encodePng(px, W, H, 1), width: W, height: H };
}
/** true si algún parámetro de la máscara tiene keyframes */
export function maskAnimated(clip) { const k = clip.keyframes || {}; return Object.keys(k).some((p) => p.startsWith('mask.') && k[p] && k[p].length); }
/** rangos [t0,t1) locales en los que la máscara es constante (fuera de los keyframes no cambia) */
export function maskEpochs(clip) { const k = clip.keyframes || {}; const ts = new Set([0, clip.duration]); for (const p of Object.keys(k)) if (p.startsWith('mask.')) for (const f of k[p]) ts.add(M.clamp(f.t, 0, clip.duration)); const arr = [...ts].sort((a, b) => a - b); const out = []; for (let i = 0; i < arr.length - 1; i++) out.push({ t0: arr[i], t1: arr[i + 1], constant: false }); return out; }
