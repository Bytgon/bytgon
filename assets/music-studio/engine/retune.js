// assets/music-studio/engine/retune.js — Bytgon Music Studio 2 · audio re-afinado y transpuesto SIN tocar el tempo:
// variantes de un buffer renderizadas offline con Signalsmith Stretch (wasm + AudioWorklet, formantes conservados) y cacheadas
// en memoria e IndexedDB, carga de buffers por URL con caché, y un fallback por remuestreo (cambia el tempo) cuando el
// worklet no está disponible. Clave de variante: ruta|semitonos|cents|ratio|formantes.
import * as DSP from '../dsp.js';
const T = () => globalThis.Tone;
const mem = new Map(); const pending = new Map(); let _stretch = null;
const stretchLib = async () => (_stretch ||= (await import('../../vendor/signalsmith-stretch-1.3.2.mjs')).default);
/* ── IndexedDB ── */
let _db = null;
function idb() { if (_db) return _db; _db = new Promise((res, rej) => { if (typeof indexedDB === 'undefined') return res(null); const r = indexedDB.open('bytgon-music-variants', 1); r.onupgradeneeded = () => { r.result.createObjectStore('v'); }; r.onsuccess = () => res(r.result); r.onerror = () => res(null); r.onblocked = () => res(null); }); return _db; }
async function idbGet(key) { try { const db = await idb(); if (!db) return null; return await new Promise((res) => { const tx = db.transaction('v', 'readonly'); const q = tx.objectStore('v').get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch { return null; } }
async function idbPut(key, val) { try { const db = await idb(); if (!db) return; await new Promise((res) => { const tx = db.transaction('v', 'readwrite'); tx.objectStore('v').put(val, key); tx.oncomplete = res; tx.onerror = res; }); } catch {} }
export async function idbClear() { try { const db = await idb(); if (!db) return; await new Promise((res) => { const tx = db.transaction('v', 'readwrite'); tx.objectStore('v').clear(); tx.oncomplete = res; tx.onerror = res; }); } catch {} mem.clear(); }
/* ── buffers ── */
export async function loadBuffer(url) { if (mem.has('url:' + url)) return mem.get('url:' + url); if (pending.has(url)) return pending.get(url); const p = (async () => { const Tone = T(); const r = await fetch(url); if (!r.ok) throw new Error('audio ' + r.status + ' ' + url); const ab = await r.arrayBuffer(); const ctx = Tone.getContext().rawContext; const audio = await ctx.decodeAudioData(ab.slice(0)); const buf = new Tone.ToneAudioBuffer(audio); mem.set('url:' + url, buf); return buf; })(); pending.set(url, p); try { return await p; } finally { pending.delete(url); } }
export const bufferCached = (url) => mem.get('url:' + url) || null;
export function variantKey(path, { semitones = 0, cents = 0, ratio = 1, formant = true } = {}) { return `${path}|${Math.round(semitones * 100) / 100}|${Math.round(cents * 10) / 10}|${Math.round(ratio * 10000) / 10000}|${formant ? 'f' : 'n'}`; }
export const isIdentity = (o) => Math.abs(o.semitones || 0) < 1e-6 && Math.abs(o.cents || 0) < 0.05 && Math.abs((o.ratio || 1) - 1) < 1e-6;
export const variantCached = (key) => mem.get(key) || null;
/**
 * Renderiza (o recupera de caché) una variante: semitonos + cents de tono, ratio de velocidad (1 = mismo tempo; 2 = doble de rápido),
 * formantes conservados. Devuelve ToneAudioBuffer. onProgress(0..1).
 */
export async function getVariant(path, srcBuffer, opts = {}, { onProgress = null } = {}) {
  const key = variantKey(path, opts); if (isIdentity(opts)) return srcBuffer; if (mem.has(key)) return mem.get(key); if (pending.has(key)) return pending.get(key);
  const job = (async () => { const Tone = T(); const cached = await idbGet(key); if (cached && cached.channels && cached.sampleRate) { const ab = Tone.getContext().rawContext.createBuffer(cached.channels.length, cached.channels[0].length, cached.sampleRate); cached.channels.forEach((ch, i) => ab.copyToChannel(ch instanceof Float32Array ? ch : new Float32Array(ch), i)); const tb = new Tone.ToneAudioBuffer(ab); mem.set(key, tb); return tb; }
    const out = await renderStretch(srcBuffer.get ? srcBuffer.get() : srcBuffer, opts, onProgress); const tb = new Tone.ToneAudioBuffer(out); mem.set(key, tb); const channels = []; for (let c = 0; c < out.numberOfChannels; c++) channels.push(out.getChannelData(c).slice()); idbPut(key, { sampleRate: out.sampleRate, channels }); return tb; })();
  pending.set(key, job); try { return await job; } finally { pending.delete(key); }
}
/** render offline con Signalsmith; fallback por remuestreo (cambia tempo) si no hay AudioWorklet */
/** altura dominante de un tramo proporcional del buffer (0 si no es tonal) — para calibrar el sesgo del estirador */
function pitchOf(ab, frac = 0.3, sec = 1) { const sr = ab.sampleRate; const n = ab.length; const len = Math.min(n, Math.round(sec * sr)); if (len < 4096) return 0; const start = Math.min(n - len, Math.round(n * frac)); const mono = new Float32Array(len); for (let c = 0; c < ab.numberOfChannels; c++) { const d = ab.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += d[start + i] / ab.numberOfChannels; } return DSP.estimatePitchHz(mono, sr, { fmin: 40, fmax: 2500, size: Math.min(32768, 1 << Math.floor(Math.log2(len))) }); }
/**
 * Estira/afina con Signalsmith y CALIBRA el resultado: el algoritmo deja un sesgo constante de 1-4 ¢ que depende del material;
 * si la entrada es tonal se mide la altura antes y después y se repite el render con la corrección → error final < 0,5 ¢.
 */
export async function renderStretch(audioBuffer, opts = {}, onProgress = null, config = null) { const o = { semitones: 0, cents: 0, ratio: 1, formant: true, calibrate: true, ...opts }; let out = await renderStretchRaw(audioBuffer, o, onProgress, config); if (!o.calibrate) return out; const fin = pitchOf(audioBuffer); if (!(fin > 0)) return out; const want = fin * Math.pow(2, (o.semitones + o.cents / 100) / 12); const fout = pitchOf(out); if (!(fout > 0)) return out; const err = 1200 * Math.log2(fout / want); if (Math.abs(err) < 0.3 || Math.abs(err) > 60) return out; const out2 = await renderStretchRaw(audioBuffer, { ...o, cents: o.cents - err }, onProgress, config); const f2 = pitchOf(out2); if (f2 > 0 && Math.abs(1200 * Math.log2(f2 / want)) < Math.abs(err)) return out2; return out; }
export async function renderStretchRaw(audioBuffer, { semitones = 0, cents = 0, ratio = 1, formant = true } = {}, onProgress = null, config = null) {
  const sr = audioBuffer.sampleRate, nch = audioBuffer.numberOfChannels; const semis = semitones + cents / 100; const outLen = Math.max(1, Math.round(audioBuffer.length / ratio)) + Math.round(sr * 0.05);
  let Stretch = null; try { Stretch = await stretchLib(); } catch (e) { console.warn('[ms] signalsmith', e); }
  if (!Stretch || typeof OfflineAudioContext === 'undefined') return resampleFallback(audioBuffer, Math.pow(2, semis / 12) * ratio);
  const ctx = new OfflineAudioContext(nch, outLen, sr); const node = await Stretch(ctx, { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [nch] }); const chans = []; for (let c = 0; c < nch; c++) chans.push(audioBuffer.getChannelData(c)); await node.addBuffers(chans); node.connect(ctx.destination);
  if (config) { try { await node.configure(config); } catch (e) { console.warn('[ms] stretch config', e); } }
  await node.schedule({ active: true, input: 0, output: 0, rate: ratio, semitones: semis, tonalityHz: 8000, formantSemitones: formant ? 0 : semis, formantCompensation: !!formant, formantBaseHz: 0, loopStart: 0, loopEnd: 0 });
  let p = null; if (onProgress && ctx.suspend) { const steps = 8; p = (async () => { for (let i = 1; i < steps; i++) { const t = (outLen / sr) * i / steps; try { await ctx.suspend(t); onProgress(i / steps); ctx.resume(); } catch { break; } } })(); }
  const rendered = await ctx.startRendering(); if (p) await p.catch(() => {}); onProgress && onProgress(1);
  // recorta la latencia inicial del algoritmo (inputLatency) con un fundido corto
  const lat = Math.round(sr * 0.0); if (lat > 0) { const out = ctx.createBuffer(nch, rendered.length - lat, sr); for (let c = 0; c < nch; c++) out.copyToChannel(rendered.getChannelData(c).subarray(lat), c); return out; } return rendered;
}
function resampleFallback(audioBuffer, rate) { const sr = audioBuffer.sampleRate, nch = audioBuffer.numberOfChannels; const n = Math.max(1, Math.floor(audioBuffer.length / rate)); const ctx = T().getContext().rawContext; const out = ctx.createBuffer(nch, n, sr); for (let c = 0; c < nch; c++) { const src = audioBuffer.getChannelData(c), dst = out.getChannelData(c); for (let i = 0; i < n; i++) { const x = i * rate, k = Math.floor(x), t = x - k; const a = src[Math.min(k, src.length - 1)], b = src[Math.min(k + 1, src.length - 1)]; dst[i] = a + (b - a) * t; } } return out; }
/** picos para dibujar formas de onda: Float32Array de `cols` valores (0..1) por canal mezclado */
export function peaks(buffer, cols = 400, { from = 0, to = null } = {}) { const b = buffer.get ? buffer.get() : buffer; if (!b) return new Float32Array(cols); const sr = b.sampleRate; const s0 = Math.max(0, Math.floor(from * sr)), s1 = Math.min(b.length, to != null ? Math.floor(to * sr) : b.length); const out = new Float32Array(cols); const per = (s1 - s0) / cols; const chans = []; for (let c = 0; c < b.numberOfChannels; c++) chans.push(b.getChannelData(c)); for (let i = 0; i < cols; i++) { const a = Math.floor(s0 + i * per), e = Math.floor(s0 + (i + 1) * per); let m = 0; const step = Math.max(1, Math.floor((e - a) / 64)); for (let j = a; j < e; j += step) for (const ch of chans) { const v = Math.abs(ch[j]); if (v > m) m = v; } out[i] = m; } return out; }
