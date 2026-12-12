// lib/video-remotion.js — Bytgon Video Studio 3 (v208) · Remotion al servicio del editor
// =====================================================================================
// Dos usos, un solo paquete (bundle) en caché:
//   · motor de exportación «Remotion»: la composición BvsStudio aloja el compositor del editor (video-render.html) y Remotion
//     dirige el render fotograma a fotograma → salida idéntica al visor por construcción;
//   · pre-render de los clips «motion» (composición heredada BvsUniversal) con alfa para el motor ffmpeg.
// Qué arregla respecto a la v198:
//   · el motor «Remotion» pasaba el proyecto bvs-3 a la composición bvs-2 y buscaba los medios en public/assets/<id>.<ext>
//     (desde la v198 viven en assets/<id>/original.<ext>) → 404 en cada exportación;
//   · cada render volvía a empaquetar con webpack (15–20 s) y COPIABA engine/public (379 MB) a /tmp/remotion-webpack-bundle-*
//     sin borrarlo nunca (2,5 GB de basura en el disco). Ahora el paquete se construye una vez por versión de las
//     fuentes, vive en <DATA>/engine-cache/ y su carpeta pública son enlaces (fuentes y recursos de los motions del usuario).
// El motor Remotion es opcional (<DATA>/engine con node_modules): si falta, el worker cae a otro motor y lo dice.
// =====================================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

export const ENGINE_FILES = ['index.ts', 'Root.tsx', 'BvsStudio.tsx', 'UniversalVideo.tsx', 'fonts.ts', 'motions/registry.tsx'];
export const engineDir = (DATA) => path.join(DATA, 'engine');
export const cacheDir = (DATA) => path.join(DATA, 'engine-cache');
const readJson = (f, fb = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } };
const writable = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } };

/** ¿está instalado el motor? (sin cargarlo) */
export function remotionStatus(DATA) {
  const E = engineDir(DATA); const pkg = readJson(path.join(E, 'node_modules', 'remotion', 'package.json'));
  if (!pkg) return { installed: false, reason: 'El motor Remotion no está instalado en este servidor' };
  for (const m of ['@remotion/bundler', '@remotion/renderer', 'react', 'react-dom']) if (!fs.existsSync(path.join(E, 'node_modules', m, 'package.json'))) return { installed: false, version: pkg.version, reason: `Al motor Remotion le falta el paquete ${m}` };
  return { installed: true, version: pkg.version, studio: fs.existsSync(path.join(E, 'src', 'BvsStudio.tsx')) };
}
/** copia a <DATA>/engine/src las fuentes de la plantilla del repo que hayan cambiado (nunca toca motions/user*) */
export function syncEngineSources(DATA, templateDir, log = () => {}) {
  const E = engineDir(DATA); const out = { copied: [], skipped: null }; if (!templateDir || !fs.existsSync(path.join(templateDir, 'src'))) { out.skipped = 'sin plantilla'; return out; }
  const list = [...ENGINE_FILES]; try { for (const f of fs.readdirSync(path.join(templateDir, 'src', 'motions', 'builtin'))) if (/\.tsx?$/.test(f)) list.push('motions/builtin/' + f); } catch {}
  for (const rel of list) { const src = path.join(templateDir, 'src', rel), dst = path.join(E, 'src', rel); if (!fs.existsSync(src)) continue; let same = false; try { same = fs.readFileSync(src).equals(fs.readFileSync(dst)); } catch {} if (same) continue; try { fs.mkdirSync(path.dirname(dst), { recursive: true }); try { if (fs.lstatSync(dst).isSymbolicLink()) fs.unlinkSync(dst); } catch {} fs.copyFileSync(src, dst); out.copied.push(rel); } catch (e) { out.skipped = `no pude actualizar ${rel}: ${e.message}`; log('[remotion] ' + out.skipped); return out; } }
  /* el índice de motions del usuario debe existir aunque no haya ninguno */
  const ui = path.join(E, 'src', 'motions', 'user-index.ts'); if (!fs.existsSync(ui)) { try { fs.mkdirSync(path.dirname(ui), { recursive: true }); fs.writeFileSync(ui, "import type React from 'react';\nexport const USER_MOTIONS: Record<string, React.FC<any>> = {};\n"); } catch {} }
  if (out.copied.length) log('[remotion] fuentes del motor actualizadas: ' + out.copied.join(', '));
  return out;
}
/** carpeta pública mínima del paquete: enlaces a las fuentes del repo y a los recursos de los motions del usuario (sin copiar medios) */
function preparePublic(DATA, repoRoot) {
  const pub = path.join(cacheDir(DATA), 'public'); fs.mkdirSync(pub, { recursive: true });
  const link = (target, name) => { const dst = path.join(pub, name); try { const cur = fs.readlinkSync(dst); if (cur === target) return; fs.unlinkSync(dst); } catch { try { fs.rmSync(dst, { recursive: true, force: true }); } catch {} } try { fs.symlinkSync(target, dst); } catch {} };
  const fonts = path.join(repoRoot, 'fonts'); if (fs.existsSync(fonts)) link(fonts, 'fonts');
  const motions = path.join(DATA, 'motions'); try { for (const f of fs.readdirSync(motions)) if (/\.(png|jpe?g|webp|gif|svg|mp4|webm|mov|mp3|wav|m4a|json|ttf|otf|woff2?)$/i.test(f)) link(path.join(motions, f), f); } catch {}
  return pub;
}
function sourcesKey(DATA, version) {
  const E = engineDir(DATA); const h = crypto.createHash('sha1'); h.update('bvs-bundle-2|' + version);
  const walk = (dir, rel = '') => { let names = []; try { names = fs.readdirSync(dir).sort(); } catch { return; } for (const n of names) { const p = path.join(dir, n), r = rel + '/' + n; let st; try { st = fs.statSync(p); } catch { continue; } if (st.isDirectory()) walk(p, r); else if (/\.(tsx?|jsx?|json|css)$/.test(n)) { h.update(r); h.update(fs.readFileSync(p)); } } };
  walk(path.join(E, 'src')); try { h.update(fs.readdirSync(path.join(DATA, 'motions')).sort().join('|')); } catch {}
  return h.digest('hex').slice(0, 16);
}
/** paquete webpack del motor, en caché por versión de las fuentes. Devuelve la carpeta (serveUrl). */
export async function ensureBundle(DATA, { repoRoot, log = () => {}, onProgress = null } = {}) {
  const st = remotionStatus(DATA); if (!st.installed) throw new Error(st.reason); const E = engineDir(DATA); const C = cacheDir(DATA); fs.mkdirSync(C, { recursive: true });
  const key = sourcesKey(DATA, st.version); const out = path.join(C, 'bundle-' + key); const mark = path.join(out, 'bvs-ok.json');
  if (fs.existsSync(mark) && fs.existsSync(path.join(out, 'index.html'))) return { serveUrl: out, cached: true, key };
  const req = createRequire(path.join(E, 'package.json')); const { bundle } = req('@remotion/bundler'); const publicDir = preparePublic(DATA, repoRoot); const t0 = Date.now();
  try { fs.rmSync(out, { recursive: true, force: true }); } catch {}
  await bundle({ entryPoint: path.join(E, 'src', 'index.ts'), outDir: out, publicDir, enableCaching: writable(path.join(E, 'node_modules')), onProgress: (p) => { if (onProgress) onProgress(p / 100); } });
  fs.writeFileSync(mark, JSON.stringify({ key, at: new Date().toISOString(), remotion: st.version, ms: Date.now() - t0 }));
  /* paquetes de versiones anteriores de las fuentes: son caché propia, se sueltan */
  try { for (const d of fs.readdirSync(C)) if (/^bundle-[0-9a-f]{16}$/.test(d) && d !== 'bundle-' + key) fs.rmSync(path.join(C, d), { recursive: true, force: true }); } catch {}
  log(`[remotion] paquete del motor construido en ${((Date.now() - t0) / 1000).toFixed(1)} s (${key})`);
  return { serveUrl: out, cached: false, key };
}
function renderer(DATA) { const req = createRequire(path.join(engineDir(DATA), 'package.json')); return req('@remotion/renderer'); }
/** navegador para Remotion: el MISMO Chromium sin cabeza que usa el resto del editor y con su misma forma de leer el vídeo. Remotion
 *  no deja añadir argumentos al navegador, así que se le entrega un lanzador (un script de dos líneas en la caché del motor) que
 *  arranca ese Chromium con `--disable-gpu`: sin él, Chromium convierte cada fotograma de vídeo a RGB por la vía «GPU» (interpola el
 *  color de otra manera) y los bordes de color salen distintos a los de los otros motores (medido: 38 dB frente a más de 45 dB).
 *  Si el lanzador no arranca se usa el Chromium directamente; BVS_REMOTION_BROWSER=own vuelve al navegador propio de Remotion. */
const _launcher = new Map();
function browserFor(findChrome, DATA) {
  if (process.env.BVS_REMOTION_BROWSER === 'own') return null;
  let chrome = null; try { chrome = findChrome && findChrome(); } catch {}
  if (!chrome || !/headless-shell/.test(chrome)) return null;
  if (process.env.BVS_REMOTION_BROWSER === 'plain' || !DATA) return chrome;
  if (_launcher.has(chrome)) return _launcher.get(chrome);
  let use = chrome;
  try {
    const file = path.join(cacheDir(DATA), 'chromium-bvs.sh'); const body = `#!/bin/sh\n# Bytgon Video Studio · lanzador del Chromium del motor Remotion (se regenera solo)\nexec '${chrome.replace(/'/g, `'\\''`)}' "$@" --disable-gpu --enable-unsafe-swiftshader\n`;
    fs.mkdirSync(path.dirname(file), { recursive: true }); let cur = null; try { cur = fs.readFileSync(file, 'utf8'); } catch {}
    if (cur !== body) fs.writeFileSync(file, body, { mode: 0o755 }); fs.chmodSync(file, 0o755);
    const r = spawnSync(file, ['--version'], { timeout: 15000, encoding: 'utf8' }); if (r.status === 0) use = file;
  } catch {}
  _launcher.set(chrome, use); return use;
}
const CODEC = { h264: 'h264', h265: 'h265', vp9: 'vp9', prores: 'prores' };
/**
 * Motor «Remotion» del editor: vídeo SIN audio en `output` (el worker le une después el audio del grafo ffmpeg sin recodificar).
 * @param {object} o { DATA, repoRoot, project, page, render:{width,height,fps,start,end}, output, codec, crf, preset, imageFormat, log, onProgress(p,msg), isCancelled(), findChrome }
 */
export async function renderStudio(o) {
  const { DATA, project, page, render, output, log = () => {} } = o; const R = renderer(DATA); const { serveUrl, cached } = await ensureBundle(DATA, { repoRoot: o.repoRoot, log, onProgress: (p) => o.onProgress && o.onProgress(0.02 + 0.06 * p, 'Preparando Remotion…') });
  if (o.onProgress) o.onProgress(0.08, cached ? 'Remotion listo' : 'Remotion empaquetado');
  const codec = CODEC[o.codec] || 'h264'; const browserExecutable = browserFor(o.findChrome, o.DATA); const chromiumOptions = { gl: o.gl || 'swangle' };
  /* con el lanzador (Chromium del editor sin GPU) la página puede leer con el <video> clásico lo que no admite la decodificación exacta
     (vídeo girado del móvil, WebM, MP4 fragmentado): medido, píxel a píxel igual que el motor «navegador». Sin el lanzador ese <video>
     no entrega fotogramas a WebGL dentro de Remotion, y la página exige decodificación exacta en todos los vídeos (lo dice claro). */
  const launcher = !!browserExecutable && path.basename(browserExecutable) === 'chromium-bvs.sh';
  const inputProps = { page: launcher ? page + '&soft=1' : page, project, render }; const { cancelSignal, cancel } = R.makeCancelSignal(); const watch = setInterval(() => { try { if (o.isCancelled && o.isCancelled()) cancel(); } catch {} }, 400);
  try {
    const composition = await R.selectComposition({ serveUrl, id: 'BvsStudio', inputProps, browserExecutable, chromiumOptions, timeoutInMilliseconds: 240000, logLevel: 'error' });
    const png = o.imageFormat !== 'jpeg'; let frames = 0;
    await R.renderMedia({ composition, serveUrl, inputProps, codec, outputLocation: output, overwrite: true, muted: true, enforceAudioTrack: false, concurrency: 1, browserExecutable, chromiumOptions, cancelSignal, timeoutInMilliseconds: 240000, logLevel: 'error',
      imageFormat: png ? 'png' : 'jpeg', ...(png ? {} : { jpegQuality: 100 }), colorSpace: 'bt709',
      ...(codec === 'prores' ? { proResProfile: 'hq', pixelFormat: 'yuv422p10le' } : { pixelFormat: 'yuv420p', crf: Number.isFinite(+o.crf) ? Math.round(+o.crf) : 16 }), ...(codec === 'h264' || codec === 'h265' ? { x264Preset: o.preset || 'medium' } : {}),
      /* la MISMA conversión RGB → YUV que el motor «navegador» (swscale bicúbico, bt709 limitado). La de fábrica de Remotion (zscale)
         submuestrea el color de otra manera: medido con una carta de barras, 30 dB en los planos de color frente a los otros motores y
         flecos de color en los bordes; con esta, los tres motores salen iguales. El zscale del final no toca un píxel (misma matriz y
         rango de entrada y de salida): solo etiqueta transferencia y primarios bt709 (el PNG de entrada llega etiquetado sRGB). */
      ffmpegOverride: ({ args }) => args.map((x) => (x === 'zscale=matrix=709:matrixin=709:range=limited' ? `scale=flags=bicubic:out_color_matrix=bt709:out_range=tv,format=${codec === 'prores' ? 'yuv422p10le' : 'yuv420p'},zscale=matrix=709:matrixin=709:range=limited:rangein=limited:transfer=709:transferin=709:primaries=709:primariesin=709` : x)),
      onBrowserLog: (l) => { if (l && (l.type === 'error' || /bvs|Bytgon/i.test(l.text || ''))) log('[remotion·página] ' + String(l.text || '').slice(0, 300)); },
      onProgress: ({ renderedFrames, encodedFrames, progress }) => { frames = renderedFrames || frames; if (o.onProgress) o.onProgress(0.08 + 0.84 * (progress || 0), `Remotion · fotograma ${renderedFrames || 0}/${composition.durationInFrames}${encodedFrames ? ` · codificados ${encodedFrames}` : ''}`); } });
    return { frames: composition.durationInFrames, width: composition.width, height: composition.height, fps: composition.fps };
  } finally { clearInterval(watch); }
}
/** pre-render de un clip «motion» (composición heredada BvsUniversal) → MOV con alfa o MP4 */
export async function renderMotion(o) {
  const { DATA, miniProject, outFile, transparent = true, log = () => {} } = o; const R = renderer(DATA); const { serveUrl } = await ensureBundle(DATA, { repoRoot: o.repoRoot, log });
  const inputProps = { project: miniProject, render: { width: miniProject.settings.width, height: miniProject.settings.height, fps: miniProject.settings.fps } }; const browserExecutable = null /* los «motion» (HTML/CSS de Remotion) siguen con el navegador propio de Remotion, como en la v198 */; const { cancelSignal, cancel } = R.makeCancelSignal(); const watch = setInterval(() => { try { if (o.isCancelled && o.isCancelled()) cancel(); } catch {} }, 400);
  try { const composition = await R.selectComposition({ serveUrl, id: 'BvsUniversal', inputProps, browserExecutable, logLevel: 'error' });
    await R.renderMedia({ composition, serveUrl, inputProps, codec: transparent ? 'prores' : 'h264', proResProfile: transparent ? '4444' : undefined, imageFormat: transparent ? 'png' : 'jpeg', pixelFormat: transparent ? 'yuva444p10le' : undefined, outputLocation: outFile, overwrite: true, browserExecutable, cancelSignal, logLevel: 'error', concurrency: 1 });
    return fs.existsSync(outFile);
  } finally { clearInterval(watch); }
}
/** por si una versión antigua dejó paquetes temporales de ESTE proceso en /tmp (los que crea bundle() sin outDir) */
export function sweepTmpBundles(sinceMs, log = () => {}) { let n = 0; try { const os = createRequire(import.meta.url)('node:os'); const tmp = os.tmpdir(); for (const d of fs.readdirSync(tmp)) { if (!/^remotion-webpack-bundle-/.test(d)) continue; const p = path.join(tmp, d); let st; try { st = fs.statSync(p); } catch { continue; } if (st.birthtimeMs >= sinceMs - 1000 || st.mtimeMs >= sinceMs - 1000) { try { fs.rmSync(p, { recursive: true, force: true }); n++; } catch {} } } } catch {} if (n) log(`[remotion] ${n} paquete(s) temporal(es) retirado(s)`); return n; }
