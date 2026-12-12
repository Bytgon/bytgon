// ═══════════════════════════════════════════════════════════════════════════
// lib/video-audio.js — LABORATORIO DE AUDIO del Video Studio (v1.6)
//
//  • karaokeFast : quita la voz al instante (cancelación de fase L−R, ffmpeg)
//  • demucs      : separación IA voz/música (pip install demucs; el modelo
//                  htdemucs se descarga solo la primera vez en tu máquina)
//  • trabajos con progreso/log en vivo, mismo patrón que los instaladores STT
// ═══════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, newId, clampNum } from './video-store.js';
import { run, ffmpegPath } from './video-media.js';
import { resolvePython } from './video-subtitles.js';

const TMP = path.join(DATA_DIR, 'tmp');

/* ------------------------------ trabajos ------------------------------ */
const JOBS = new Map();
export function audioJob(id) { return JOBS.get(id) || null; }
function newJob(kind) {
  const id = newId('aj');
  const j = { id, kind, state: 'running', progress: 0, message: 'Preparando…', log: [], startedAt: Date.now() };
  JOBS.set(id, j);
  if (JOBS.size > 40) JOBS.delete(JOBS.keys().next().value);
  return j;
}
const mkLog = (j) => (line) => {
  const t = String(line || '').trimEnd();
  if (!t) return;
  j.log.push(t.slice(0, 220));
  if (j.log.length > 90) j.log.shift();
};

/* ------------------------- estado de los motores ------------------------- */
export async function demucsReady() {
  const py = resolvePython();
  if (!py) return { ready: false, detail: 'sin python' };
  if (process.env.BVS_FAKE_DEMUCS) return { ready: true, detail: 'demucs (fake de test)', py };
  const r = await run(py.bin, [...py.pre, '-c', 'import demucs, importlib.metadata as m; print(m.version("demucs"))'], { timeoutMs: 30_000 });
  return r.ok
    ? { ready: true, detail: 'demucs ' + (r.out || '').trim() + ' (' + path.basename(py.bin) + ')', py }
    : { ready: false, detail: 'no instalado (pip)', py };
}
export async function audioEngines() {
  const d = await demucsReady();
  return [
    { id: 'karaoke', name: 'Quitar voz al instante (cancelación de fase)', ready: !!ffmpegPath(), free: true, offline: true, detail: 'ffmpeg · funciona mejor con voz centrada en estéreo' },
    { id: 'demucs', name: 'Separación IA voz/música (Demucs)', ready: d.ready, free: true, offline: true, installable: true, detail: d.detail },
  ];
}

/* --------------------------- instalador demucs --------------------------- */
export function startInstallDemucs() {
  const j = newJob('install-demucs');
  const log = mkLog(j);
  (async () => {
    const py = resolvePython();
    if (!py) throw new Error('no encuentro Python (python3 / python / py): instálalo y reintenta');
    const prog = (p, m) => { j.progress = p; if (m) j.message = m; };
    prog(0.05, 'pip install demucs (torch tarda un poco)…');
    const args = [...py.pre, '-m', 'pip', 'install', '--upgrade', 'demucs'];
    let r = await run(py.bin, args, { timeoutMs: 40 * 60_000, onLine: log });
    if (!r.ok && /No module named pip/i.test(r.err + r.out)) {
      prog(0.1, 'pip no estaba: ensurepip…');
      await run(py.bin, [...py.pre, '-m', 'ensurepip', '--upgrade'], { timeoutMs: 5 * 60_000, onLine: log });
      r = await run(py.bin, args, { timeoutMs: 40 * 60_000, onLine: log });
    }
    if (!r.ok && /externally-managed/i.test(r.err + r.out)) {
      prog(0.15, 'entorno gestionado: reintento con --break-system-packages…');
      r = await run(py.bin, [...args, '--break-system-packages'], { timeoutMs: 40 * 60_000, onLine: log });
    }
    if (!r.ok) throw new Error('pip falló: ' + (r.err || r.out || '').slice(-260));
    const chk = await demucsReady();
    if (!chk.ready) throw new Error('demucs no importa tras instalar: ' + chk.detail);
    j.state = 'done'; j.progress = 1;
    j.message = 'Demucs listo ✓ (el modelo htdemucs se descarga solo en la primera separación)';
  })().catch((e) => { j.state = 'error'; j.message = String(e.message || e); mkLog(j)('❌ ' + j.message); });
  return j.id;
}

/* ----------------------- karaoke: quitar voz (ya) ----------------------- */
export async function karaokeFast(srcFile, outFile) {
  const ff = ffmpegPath();
  if (!ff) throw new Error('ffmpeg no disponible');
  const r = await run(ff, ['-y', '-i', srcFile, '-vn',
    '-af', 'aformat=channel_layouts=stereo,pan=stereo|c0=c0-c1|c1=c1-c0',
    '-c:a', 'aac', '-b:a', '192k', outFile], { timeoutMs: 15 * 60_000 });
  if (!r.ok || !fs.existsSync(outFile)) throw new Error('karaoke falló: ' + (r.err || '').slice(-220));
  return outFile;
}

/* ----------------------- demucs: voz ↔ resto (IA) ----------------------- */
async function runDemucs(srcFile, outDir, j) {
  const log = mkLog(j);
  if (process.env.BVS_FAKE_DEMUCS) {
    const r = await run(process.env.BVS_FAKE_DEMUCS, [srcFile, outDir], { timeoutMs: 60_000, onLine: log });
    if (!r.ok) throw new Error('fake demucs falló');
  } else {
    const { ready, py, detail } = await demucsReady();
    if (!ready) throw new Error('demucs no está instalado (' + detail + '): usa el botón Instalar');
    const args = [...py.pre, '-m', 'demucs.separate', '--two-stems', 'vocals', '-n', 'htdemucs', '-o', outDir, srcFile];
    log('$ python ' + args.join(' '));
    const r = await run(py.bin, args, {
      timeoutMs: 60 * 60_000,
      onLine: (l) => {
        log(l);
        const m = /(\d{1,3})%\|/.exec(l) || /(\d{1,3})%/.exec(l);
        if (m) { j.progress = 0.1 + 0.8 * Math.min(99, +m[1]) / 100; j.message = `Separando… ${m[1]} %`; }
      },
    });
    if (!r.ok) throw new Error('demucs falló: ' + (r.err || '').slice(-260));
  }
  const base = path.basename(srcFile).replace(/\.[^.]+$/, '');
  const find = (n) => {
    const cands = [
      path.join(outDir, 'htdemucs', base, n),
      ...(fs.existsSync(outDir) ? fs.readdirSync(outDir, { recursive: true })
        .filter((f) => String(f).endsWith(n)).map((f) => path.join(outDir, String(f))) : []),
    ];
    return cands.find((p) => fs.existsSync(p)) || null;
  };
  const vocals = find('vocals.wav'), rest = find('no_vocals.wav');
  if (!vocals || !rest) throw new Error('no encuentro vocals/no_vocals en la salida de demucs');
  return { vocals, rest };
}

/* --------------------------- orquestador de jobs --------------------------- */
/** mode: 'stems' (IA: voz + música) | 'karaoke' (rápido: solo música) */
export function startSeparation({ srcFile, baseName, mode = 'stems', importFromLocal }) {
  const j = newJob('separate-' + mode);
  const log = mkLog(j);
  (async () => {
    fs.mkdirSync(TMP, { recursive: true });
    const clean = String(baseName || 'audio').replace(/\.[^.]+$/, '').slice(0, 48);
    const out = [];
    if (mode === 'karaoke') {
      j.message = 'Cancelando la voz (ffmpeg)…'; j.progress = 0.2;
      const f = path.join(TMP, `karaoke-${Date.now()}.m4a`);
      await karaokeFast(srcFile, f);
      j.progress = 0.75; j.message = 'Importando a la mediateca…';
      const a = await importFromLocal(f, `🎼 música (sin voz) — ${clean}.m4a`);
      out.push({ kind: 'music', assetId: a.id, name: a.name });
      try { fs.unlinkSync(f); } catch {}
    } else {
      j.message = 'Separando con IA (demucs)…'; j.progress = 0.08;
      const dir = path.join(TMP, `stems-${Date.now()}`);
      fs.mkdirSync(dir, { recursive: true });
      const { vocals, rest } = await runDemucs(srcFile, dir, j);
      j.progress = 0.9; j.message = 'Importando pistas a la mediateca…';
      const av = await importFromLocal(vocals, `🎤 voz — ${clean}.wav`);
      const am = await importFromLocal(rest, `🎼 música — ${clean}.wav`);
      out.push({ kind: 'vocals', assetId: av.id, name: av.name });
      out.push({ kind: 'music', assetId: am.id, name: am.name });
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    }
    j.assets = out; j.state = 'done'; j.progress = 1; j.message = '✓ Separación completa';
    log('✓ ' + out.map((x) => x.name).join(' · '));
  })().catch((e) => { j.state = 'error'; j.message = String(e.message || e); log('❌ ' + j.message); });
  return j.id;
}

export function clampSepMode(m) { return ['stems', 'karaoke'].includes(m) ? m : 'stems'; }
export { clampNum };
