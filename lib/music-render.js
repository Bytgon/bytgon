// lib/music-render.js — Bytgon Music Studio 2 · render SIN CABEZA en el servidor: abre music-render.html en Chromium (CDP, igual
// que el Video Studio) y ejecuta el MISMO motor de audio que el editor (Tone.Offline) para producir el WAV de un proyecto o de
// sus stems; la codificación a MP3/FLAC/OGG la hace ffmpeg (api/music-studio.js). Lo usan el agente (music_render) y la cola
// de trabajos; el navegador del usuario nunca participa. Reutiliza lib/video-headless.js (Chromium compartido y perezoso).
import fs from 'node:fs';
import path from 'node:path';
import { sharedHeadless, findChrome } from './video-headless.js';
import * as ST from './music-store.js';
export const available = () => !!findChrome();
function baseUrl() { return process.env.BYTGON_SELF_URL || `http://127.0.0.1:${process.env.PORT || 4000}`; }
/**
 * Renderiza el proyecto (ya migrado a mus-2) y devuelve { wav: Buffer, duration, sampleRate, peakDb, ms }.
 * opts: fromTick, toTick, tailSec, sampleRate, bits, soloChannels, timeoutMs, onLog
 */
export async function renderProject(project, { fromTick = 0, toTick = null, tailSec = 1.5, sampleRate = 44100, bits = 24, soloChannels = null, timeoutMs = 10 * 60 * 1000, onLog = null, libraryMeta = null } = {}) {
  if (!findChrome()) throw Object.assign(new Error('Chromium no disponible para el render en servidor (BYTGON_CHROME)'), { status: 503 });
  const h = await sharedHeadless({ log: onLog || (() => {}) }); const page = await h.newPage({ width: 800, height: 400 });
  try {
    await page.goto(baseUrl() + '/music-render.html?v=199', { waitUntil: 'load', timeoutMs: 60000 });
    const ready = await page.waitFor(() => window.MusicRender && window.MusicRender.ready, 30000); if (!ready) throw new Error('la página de render no inicializó (' + page.errors.slice(0, 2).join(' | ') + ')');
    const t0 = Date.now(); const meta = libraryMeta || Object.fromEntries(ST.scanLibrary({ limit: 20000 }).filter((it) => it.bpm || it.key || it.refHz).map((it) => [it.path, { bpm: it.bpm, key: it.key, scale: it.scale, refHz: it.refHz || 440, duration: it.duration, kind: it.kind }]));
    const src = `(async () => { try { const r = await window.MusicRender.render(${JSON.stringify(project)}, ${JSON.stringify({ fromTick, toTick, tailSec, sampleRate, bits, soloChannels, libraryMeta: meta })}); return JSON.stringify({ ok: true, ...r }); } catch (e) { return JSON.stringify({ ok: false, error: String(e && e.stack || e) }); } })()`;
    const raw = await h.send('Runtime.evaluate', { expression: src, awaitPromise: true, returnByValue: true }, page.sessionId, timeoutMs); const res = JSON.parse(raw.result.value); if (!res.ok) throw new Error('render: ' + res.error.slice(0, 300));
    const wav = Buffer.from(res.base64, 'base64'); return { wav, duration: res.duration, sampleRate: res.sampleRate, peakDb: res.peakDb, ms: Date.now() - t0, stats: res.stats, pageErrors: page.errors.slice(0, 5) };
  } finally { try { await page.close(); } catch {} }
}
/** render + archivo WAV en music/renders (o la carpeta dada); devuelve la ruta relativa */
export async function renderToFile(project, { dir = ST.DIRS.renders, name = null, ...opts } = {}) { const r = await renderProject(project, opts); fs.mkdirSync(dir, { recursive: true }); const base = String(name || project.name || 'render').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80); let out = path.join(dir, `${base}.wav`); if (fs.existsSync(out)) out = path.join(dir, `${base}-${Date.now().toString(36)}.wav`); fs.writeFileSync(out, r.wav); return { file: out, rel: path.relative(ST.ROOT, out).replace(/\\/g, '/'), duration: r.duration, peakDb: r.peakDb, ms: r.ms, stats: r.stats }; }
