// lib/video-subtitles.js
// Bytgon Video Studio — voz→texto con tiempos por palabra (v1.2)
// =====================================================================
// Motores: whisper.cpp local · Groq · OpenAI · Python (faster-whisper /
// openai-whisper). El usuario elige preferido/orden/modelos/claves desde
// el Studio (estilo "Proveedores & LLMs Nexus") y todo se guarda en
//   <DATA>/subs-config.json
// Claves: primero las del Studio, si no las del entorno con la MISMA
// convención del Nexus de Bytgon: ${PROVEEDOR}_API_KEY.
// Instaladores integrados (trabajos en 2.º plano con log en vivo):
//   · whisper.cpp  → Windows: binario oficial de releases + modelo de HF
//                    Linux/mac: clona y compila con cmake + modelo de HF
//   · faster-whisper → pip install (con reintento --break-system-packages)
// Caché de transcripciones por asset+idioma → cambiar de plantilla es
// instantáneo. Trabajos en <DATA>/subs/<jobId>/status.json.
// =====================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DATA_DIR, assetDir, loadAssetMeta, writeJsonAtomic, readJson, newId } from './video-store.js';
import { ffmpegPath, run, probeFile } from './video-media.js';

export const SUBS_DIR = path.join(DATA_DIR, 'subs');
const CONFIG_FILE = path.join(DATA_DIR, 'subs-config.json');
const WCPP_DIR = path.join(DATA_DIR, 'whisper.cpp');

const OPENAI_BASE = () => process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1';
const GROQ_BASE = () => process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1';
const HF_MODEL_URL = (m) => `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${m}.bin`;

function ensure(dir) { fs.mkdirSync(dir, { recursive: true }); return dir; }
const r3 = (n) => Math.round((Number(n) || 0) * 1000) / 1000;
const IS_WIN = process.platform === 'win32';

/* ═══════════════ configuración persistente ═══════════════ */

const DEFAULT_CONFIG = {
  preferred: '',                 // '' = automático según order
  order: ['whisper-cpp', 'groq', 'openai', 'python'],
  models: { groq: 'whisper-large-v3-turbo', openai: 'whisper-1' },
  keys: { groq: '', openai: '' },      // si vacío → env ${PROV}_API_KEY (Nexus)
  whisperBin: '', whisperModel: '', pythonBin: '',
};

export function loadSubsConfig() {
  const c = readJson(CONFIG_FILE, {}) || {};
  return {
    ...DEFAULT_CONFIG, ...c,
    models: { ...DEFAULT_CONFIG.models, ...(c.models || {}) },
    keys: { ...DEFAULT_CONFIG.keys, ...(c.keys || {}) },
    order: Array.isArray(c.order) && c.order.length ? c.order : DEFAULT_CONFIG.order,
  };
}

export function saveSubsConfig(patch = {}) {
  const cur = loadSubsConfig();
  const next = { ...cur, ...patch };
  if (patch.models) next.models = { ...cur.models, ...patch.models };
  if (patch.keys) {
    next.keys = { ...cur.keys };
    for (const k of ['groq', 'openai']) if (k in patch.keys) next.keys[k] = String(patch.keys[k] || '');
  }
  if (patch.order) next.order = patch.order.filter((x) => DEFAULT_CONFIG.order.includes(x));
  writeJsonAtomic(CONFIG_FILE, next);
  _pyCache = undefined;                 // re-detectar tras cambios
  return next;
}

/** Resolución simple de Python para otros módulos (demucs, etc.). */
export function resolvePython() {
  const cfg = loadSubsConfig();
  if (cfg.pythonBin) return { bin: cfg.pythonBin, pre: [] };
  for (const n of ['python3', 'python']) { const p = which(n); if (p) return { bin: p, pre: [] }; }
  const py = which('py'); if (py) return { bin: py, pre: ['-3'] };
  return null;
}

export function publicSubsConfig() {
  const c = loadSubsConfig();
  const mask = (k) => (k ? '••••' + String(k).slice(-4) : '');
  return { ...c, keys: { groq: mask(c.keys.groq), openai: mask(c.keys.openai) } };
}

function getKey(provider) {
  const c = loadSubsConfig();
  if (c.keys[provider]) return { key: c.keys[provider], source: 'studio' };
  const env = process.env[`${provider.toUpperCase()}_API_KEY`];   // convención Nexus
  if (env) return { key: env, source: 'nexus/env' };
  return { key: '', source: null };
}

/* ═══════════════ detección de binarios (Windows-aware) ═══════════════ */

function which(bin) {
  const exts = IS_WIN
    ? ['', ...String(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';')]
    : [''];
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    for (const ext of exts) {
      const p = path.join(d, bin + ext);
      try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {}
    }
  }
  return null;
}

function firstExisting(paths) {
  for (const p of paths.filter(Boolean)) { try { fs.accessSync(p, fs.constants.X_OK); return p; } catch {} }
  return null;
}

export function findWhisperCpp() {
  const cfg = loadSubsConfig();
  const home = process.env.HOME || process.env.USERPROFILE || '/root';
  const names = ['whisper-cli', 'whisper-cpp', 'whisper.cpp', 'whisper'];
  const exe = (p) => IS_WIN && !/\.exe$/i.test(p) ? p + '.exe' : p;
  const cands = [
    cfg.whisperBin, process.env.WHISPER_CPP_BIN,
    ...names.map((n) => which(n)),
    ...['whisper-cli', 'main', 'whisper'].flatMap((b) => [
      exe(path.join(WCPP_DIR, 'bin', b)),
      exe(path.join(WCPP_DIR, 'src', 'build', 'bin', b)),
      exe(path.join(WCPP_DIR, 'src', b)),
      exe(path.join('/opt/whisper.cpp/build/bin', b)),
      exe(path.join('/opt/whisper.cpp', b)),
      exe(path.join(home, 'whisper.cpp/build/bin', b)),
      exe(path.join(home, 'whisper.cpp', b)),
    ]),
  ];
  return firstExisting(cands);
}

export function findWhisperModel() {
  const cfg = loadSubsConfig();
  if (cfg.whisperModel && fs.existsSync(cfg.whisperModel)) return cfg.whisperModel;
  if (process.env.WHISPER_MODEL && fs.existsSync(process.env.WHISPER_MODEL)) return process.env.WHISPER_MODEL;
  const home = process.env.HOME || process.env.USERPROFILE || '/root';
  const dirs = [
    path.join(WCPP_DIR, 'models'), path.join(DATA_DIR, 'models'),
    path.join(WCPP_DIR, 'src', 'models'),
    '/opt/whisper.cpp/models', path.join(home, 'whisper.cpp/models'), '/opt/models',
  ];
  const prefer = ['small', 'base', 'medium', 'tiny', 'large'];
  const found = [];
  for (const d of dirs) {
    try { for (const f of fs.readdirSync(d)) if (/^ggml-.*\.bin$/.test(f)) found.push(path.join(d, f)); } catch {}
  }
  found.sort((a, b) => {
    const rank = (f) => { const i = prefer.findIndex((p) => f.includes(p)); return i < 0 ? 99 : i; };
    return rank(a) - rank(b);
  });
  return found[0] || null;
}

let _pyCache;                      // {bin, pre[], flavor} | null
export async function detectPython(force = false) {
  if (_pyCache !== undefined && !force) return _pyCache;
  const cfg = loadSubsConfig();
  const cands = [];
  if (cfg.pythonBin) cands.push({ bin: cfg.pythonBin, pre: [] });
  for (const n of ['python3', 'python']) { const p = which(n); if (p) cands.push({ bin: p, pre: [] }); }
  const py = which('py'); if (py) cands.push({ bin: py, pre: ['-3'] });
  for (const c of cands) {
    const t1 = await run(c.bin, [...c.pre, '-c', 'import faster_whisper;print("ok")'], { timeoutMs: 25000 });
    if (t1.ok && t1.out.includes('ok')) return (_pyCache = { ...c, flavor: 'faster' });
  }
  for (const c of cands) {
    const t2 = await run(c.bin, [...c.pre, '-c', 'import whisper;print("ok")'], { timeoutMs: 25000 });
    if (t2.ok && t2.out.includes('ok')) return (_pyCache = { ...c, flavor: 'openai' });
  }
  return (_pyCache = null);
}

/* ═══════════════ listado y selección de motores ═══════════════ */

export async function listEngines() {
  const cfg = loadSubsConfig();
  const out = [];
  const bin = findWhisperCpp();
  const model = findWhisperModel();
  out.push({
    id: 'whisper-cpp', name: 'Whisper local (whisper.cpp)',
    ready: !!(bin && model), installable: true, free: true, offline: true,
    detail: bin ? (model ? `${path.basename(bin)} + ${path.basename(model)}` : 'binario OK · falta modelo (instálalo abajo)')
      : 'no instalado',
    bin: bin || '', model: model || '',
  });
  const gk = getKey('groq');
  out.push({
    id: 'groq', name: 'Groq · Whisper', ready: !!gk.key, installable: false, free: true,
    model: cfg.models.groq, models: ['whisper-large-v3-turbo', 'whisper-large-v3'],
    keySource: gk.source, detail: gk.key ? `clave ${gk.source} · ${cfg.models.groq}` : 'añade tu GROQ_API_KEY (gratis en console.groq.com)',
  });
  const ok = getKey('openai');
  out.push({
    id: 'openai', name: 'OpenAI · Whisper', ready: !!ok.key, installable: false,
    model: cfg.models.openai, models: ['whisper-1'],
    keySource: ok.source, detail: ok.key ? `clave ${ok.source} · ${cfg.models.openai}` : 'añade tu OPENAI_API_KEY',
  });
  const pyd = await detectPython();
  out.push({
    id: 'python', name: 'Python (faster-whisper)', ready: !!pyd, installable: true, free: true, offline: true,
    detail: pyd ? `${pyd.flavor}-whisper (${path.basename(pyd.bin)})` : 'no instalado (pip)',
  });
  // ordenar según preferencia del usuario
  const order = [cfg.preferred, ...cfg.order].filter(Boolean);
  out.sort((a, b) => {
    const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  return out;
}

export async function pickEngine(preferred) {
  const cfg = loadSubsConfig();
  const engines = await listEngines();
  const order = [preferred, cfg.preferred, process.env.SUBS_ENGINE, ...cfg.order].filter(Boolean);
  for (const id of order) {
    const e = engines.find((x) => x.id === id);
    if (e?.ready) return e.id;
  }
  return engines.find((e) => e.ready)?.id || null;
}

/* ═══════════════ extracción de audio ═══════════════ */

async function extractAudio(srcFile, outFile, { format = 'wav', range = null } = {}) {
  const ff = ffmpegPath();
  if (!ff) throw new Error('ffmpeg no disponible');
  const args = ['-y'];
  if (range) args.push('-ss', String(Math.max(0, range.start)));
  args.push('-i', srcFile);
  if (range) args.push('-t', String(Math.max(0.1, range.end - range.start)));
  args.push('-vn', '-ac', '1', '-ar', '16000');
  if (format === 'wav') args.push('-c:a', 'pcm_s16le');
  else args.push('-c:a', 'libmp3lame', '-b:a', '64k');
  args.push(outFile);
  const r = await run(ff, args, { timeoutMs: 15 * 60_000 });
  if (!r.ok) throw new Error('extracción de audio falló: ' + r.err.slice(-300));
  return outFile;
}

/* ═══════════════ backends de transcripción ═══════════════ */

async function sttWhisperCpp(wav, { language, onProgress }) {
  const bin = findWhisperCpp();
  const model = findWhisperModel();
  if (!bin || !model) throw new Error('whisper.cpp sin binario o modelo');
  const prefix = wav.replace(/\.wav$/, '');
  const args = ['-m', model, '-f', wav, '-oj', '-of', prefix, '-ml', '1',
    '-t', String(Math.max(1, (os.cpus()?.length || 2) - 1)),
    '-l', language && language !== 'auto' ? language : 'auto'];
  onProgress?.(0.1, 'Transcribiendo con whisper.cpp…');
  const r = await run(bin, args, {
    timeoutMs: 60 * 60_000,
    onLine: (l) => { const m = /progress\s*=\s*(\d+)/.exec(l); if (m) onProgress?.(0.1 + 0.85 * (+m[1] / 100), `whisper ${m[1]} %`); },
  });
  if (!r.ok) throw new Error('whisper.cpp falló: ' + (r.err || r.out).slice(-400));
  const json = readJson(prefix + '.json', null);
  if (!json?.transcription) throw new Error('whisper.cpp: JSON de salida inválido');
  const words = [];
  for (const seg of json.transcription) {
    const text = String(seg.text || '').trim();
    if (!text) continue;
    const s = (seg.offsets?.from ?? 0) / 1000;
    const e = (seg.offsets?.to ?? 0) / 1000;
    words.push({ w: text, s: r3(s), e: r3(Math.max(e, s + 0.05)) });
  }
  return { words, language: json.result?.language || language || 'auto' };
}

async function sttPython(wav, { language, onProgress }) {
  const pyd = await detectPython();
  if (!pyd) throw new Error('python whisper no disponible');
  onProgress?.(0.08, `Transcribiendo con ${pyd.flavor}-whisper…`);
  const langArg = language && language !== 'auto' ? JSON.stringify(language) : 'None';
  const script = pyd.flavor === 'faster' ? `
import json,sys
from faster_whisper import WhisperModel
m=WhisperModel("small",compute_type="int8")
segs,info=m.transcribe(sys.argv[1],word_timestamps=True,language=${langArg})
out=[]
for s in segs:
    for w in (s.words or []):
        out.append({"w":w.word.strip(),"s":round(w.start,3),"e":round(w.end,3)})
print(json.dumps({"words":out,"language":info.language}))
` : `
import json,sys,whisper
m=whisper.load_model("small")
r=m.transcribe(sys.argv[1],word_timestamps=True${language && language !== 'auto' ? ',language=' + JSON.stringify(language) : ''})
out=[]
for s in r["segments"]:
    for w in s.get("words",[]):
        out.append({"w":w["word"].strip(),"s":round(w["start"],3),"e":round(w["end"],3)})
print(json.dumps({"words":out,"language":r.get("language","auto")}))
`;
  const r = await run(pyd.bin, [...pyd.pre, '-c', script, wav], { timeoutMs: 60 * 60_000 });
  if (!r.ok) throw new Error('python whisper falló: ' + (r.err || '').slice(-400));
  const j = JSON.parse(r.out.trim().split('\n').pop());
  return { words: j.words.map((w) => ({ w: w.w, s: r3(w.s), e: r3(w.e) })), language: j.language };
}

function buildMultipart(fields, fileField, filePath, filename, mime) {
  const boundary = '----bvs' + crypto.randomBytes(10).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    for (const val of Array.isArray(v) ? v : [v]) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${val}\r\n`));
    }
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`));
  parts.push(fs.readFileSync(filePath));
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function sttApiCompatible(base, key, model, mp3, { language, onProgress, label }) {
  const info = await probeFile(mp3);
  const dur = info.duration || 0;
  const CHUNK = 480;
  const chunks = [];
  if (dur > 590) {
    const dir = ensure(mp3 + '.chunks');
    const n = Math.ceil(dur / CHUNK);
    for (let i = 0; i < n; i++) {
      const out = path.join(dir, `c${i}.mp3`);
      await extractAudio(mp3, out, { format: 'mp3', range: { start: i * CHUNK, end: Math.min(dur, (i + 1) * CHUNK) } });
      chunks.push({ file: out, offset: i * CHUNK });
    }
  } else chunks.push({ file: mp3, offset: 0 });

  const words = [];
  let lang = language && language !== 'auto' ? language : null;
  for (let i = 0; i < chunks.length; i++) {
    onProgress?.(0.1 + 0.85 * (i / chunks.length), `${label}: trozo ${i + 1}/${chunks.length}…`);
    const fields = {
      model, response_format: 'verbose_json',
      'timestamp_granularities[]': ['word', 'segment'], temperature: '0',
    };
    if (lang) fields.language = lang;
    const { body, contentType } = buildMultipart(fields, 'file', chunks[i].file, 'audio.mp3', 'audio/mpeg');
    const res = await fetch(`${base}/audio/transcriptions`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': contentType }, body,
    });
    const txt = await res.text();
    if (!res.ok) throw new Error(`${label} [${res.status}]: ${txt.slice(0, 300)}`);
    const j = JSON.parse(txt);
    lang = lang || j.language || null;
    const off = chunks[i].offset;
    if (Array.isArray(j.words) && j.words.length) {
      for (const w of j.words) words.push({ w: String(w.word || '').trim(), s: r3(off + w.start), e: r3(off + w.end) });
    } else if (Array.isArray(j.segments)) {
      for (const s of j.segments) {
        const toks = String(s.text || '').trim().split(/\s+/).filter(Boolean);
        const span = Math.max(0.2, s.end - s.start);
        toks.forEach((t, k) => words.push({
          w: t, s: r3(off + s.start + (span * k) / toks.length), e: r3(off + s.start + (span * (k + 1)) / toks.length),
        }));
      }
    }
  }
  return { words: words.filter((w) => w.w), language: lang || 'auto' };
}

/* ═══════════════ trabajos + caché ═══════════════ */

function jobDir(id) { return path.join(SUBS_DIR, id); }
function jobStatusFile(id) { return path.join(jobDir(id), 'status.json'); }
export function loadSubsJob(id) { return readJson(jobStatusFile(String(id || '')), null); }

function setJob(id, patch) {
  const cur = loadSubsJob(id) || {};
  const next = { ...cur, ...patch, jobId: id, updatedAt: new Date().toISOString() };
  if (patch.logLine) {
    next.log = [...(cur.log || []), String(patch.logLine).slice(0, 400)].slice(-80);
    delete next.logLine;
  }
  writeJsonAtomic(jobStatusFile(id), next);
}

function cacheFile(assetId, language) {
  return path.join(assetDir(assetId), `transcript-${language || 'auto'}.json`);
}
export function loadTranscriptCache(assetId, language) {
  return readJson(cacheFile(assetId, language), null)
    || (language !== 'auto' ? null : readJson(cacheFile(assetId, 'auto'), null));
}

export function startTranscription({ assetId, language = 'auto', engine = null, range = null, force = false }) {
  ensure(SUBS_DIR);
  const meta = loadAssetMeta(assetId);
  if (!meta) throw new Error('asset no encontrado: ' + assetId);
  if (meta.type === 'image') throw new Error('el asset es una imagen (sin audio)');
  if (meta.hasAudio === false) throw new Error('el asset no tiene pista de audio');

  const jobId = newId('s');
  ensure(jobDir(jobId));
  setJob(jobId, {
    kind: 'transcribe', state: 'queued', progress: 0, message: 'En cola…',
    assetId, language, range, startedAt: new Date().toISOString(),
  });

  (async () => {
    try {
      if (!force && !range) {
        const cached = loadTranscriptCache(assetId, language);
        if (cached?.words?.length) {
          setJob(jobId, { state: 'done', progress: 1, message: 'Recuperado de caché', engine: cached.engine, language: cached.language, words: cached.words, cached: true, finishedAt: new Date().toISOString() });
          return;
        }
      }
      const eng = await pickEngine(engine);
      if (!eng) {
        setJob(jobId, {
          state: 'error',
          message: 'No hay motor voz→texto listo. Instala whisper.cpp / faster-whisper desde la pestaña Subs, o añade GROQ_API_KEY / OPENAI_API_KEY.',
          engines: await listEngines(), finishedAt: new Date().toISOString(),
        });
        return;
      }
      setJob(jobId, { state: 'extracting', progress: 0.03, message: 'Extrayendo audio…', engine: eng });
      const src = path.join(assetDir(assetId), `original.${meta.ext}`);
      const wantWav = eng === 'whisper-cpp' || eng === 'python';
      const audio = path.join(jobDir(jobId), wantWav ? 'audio.wav' : 'audio.mp3');
      await extractAudio(src, audio, { format: wantWav ? 'wav' : 'mp3', range });

      const onProgress = (p, msg) => setJob(jobId, { state: 'transcribing', progress: Math.min(0.97, p), message: msg });
      const cfg = loadSubsConfig();
      let result;
      if (eng === 'whisper-cpp') result = await sttWhisperCpp(audio, { language, onProgress });
      else if (eng === 'python') result = await sttPython(audio, { language, onProgress });
      else if (eng === 'groq') result = await sttApiCompatible(GROQ_BASE(), getKey('groq').key, process.env.GROQ_STT_MODEL || cfg.models.groq, audio, { language, onProgress, label: 'Groq' });
      else result = await sttApiCompatible(OPENAI_BASE(), getKey('openai').key, process.env.OPENAI_STT_MODEL || cfg.models.openai, audio, { language, onProgress, label: 'OpenAI' });

      let words = result.words;
      if (range?.start) words = words.map((w) => ({ ...w, s: r3(w.s + range.start), e: r3(w.e + range.start) }));
      words = words.filter((w) => w.w && /\S/.test(w.w)).map((w) => ({ ...w, w: w.w.replace(/\s+/g, ' ') }));

      if (!range) {
        writeJsonAtomic(cacheFile(assetId, result.language || language), {
          assetId, engine: eng, language: result.language || language,
          createdAt: new Date().toISOString(), words,
        });
      }
      const text = words.map((w) => w.w).join(' ');
      setJob(jobId, { state: 'done', progress: 1, message: `Listo · ${words.length} palabras`, engine: eng, language: result.language || language, words, text, finishedAt: new Date().toISOString() });
    } catch (e) {
      setJob(jobId, { state: 'error', message: String(e?.message || e).slice(0, 500), finishedAt: new Date().toISOString() });
    } finally {
      try { for (const f of fs.readdirSync(jobDir(jobId))) if (/\.(wav|mp3)$/.test(f) || f.endsWith('.chunks')) fs.rmSync(path.join(jobDir(jobId), f), { recursive: true, force: true }); } catch {}
    }
  })();

  return jobId;
}

/* ═══════════════ instaladores integrados ═══════════════ */

async function downloadTo(url, dest, onPct) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'User-Agent': 'bytgon-video-studio' } });
  if (!res.ok || !res.body) throw new Error(`descarga ${res.status}: ${url}`);
  const total = Number(res.headers.get('content-length') || 0);
  ensure(path.dirname(dest));
  let got = 0;
  const counter = async function* (src) {
    for await (const chunk of src) { got += chunk.length; if (total && onPct) onPct(got / total, got); yield chunk; }
  };
  await pipeline(res.body, counter, fs.createWriteStream(dest));
  return dest;
}

function findFileRec(dir, matcher, depth = 4) {
  if (depth < 0) return null;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isFile() && matcher(e.name)) return p;
    if (e.isDirectory()) { const f = findFileRec(p, matcher, depth - 1); if (f) return f; }
  }
  return null;
}

export function startInstall(what, opts = {}) {
  ensure(SUBS_DIR);
  const jobId = newId('i');
  ensure(jobDir(jobId));
  setJob(jobId, { kind: 'install', what, state: 'running', progress: 0, message: 'Iniciando…', startedAt: new Date().toISOString() });
  const log = (line) => setJob(jobId, { logLine: line });
  const prog = (p, msg) => setJob(jobId, { progress: Math.min(0.99, p), message: msg });

  (async () => {
    try {
      if (what === 'faster-whisper') await installFasterWhisper({ log, prog });
      else if (what === 'whisper-cpp') await installWhisperCpp({ log, prog, model: opts.model ?? 'small' });
      else throw new Error('instalador desconocido: ' + what);
      setJob(jobId, { state: 'done', progress: 1, message: 'Instalado ✓', finishedAt: new Date().toISOString(), engines: await listEngines() });
    } catch (e) {
      setJob(jobId, { state: 'error', message: String(e?.message || e).slice(0, 600), finishedAt: new Date().toISOString() });
    }
  })();
  return jobId;
}

async function installFasterWhisper({ log, prog }) {
  const cands = [];
  for (const n of ['python3', 'python']) { const p = which(n); if (p) cands.push({ bin: p, pre: [] }); }
  const py = which('py'); if (py) cands.push({ bin: py, pre: ['-3'] });
  if (!cands.length) throw new Error('No encuentro Python. Instala Python 3.9+ (python.org) y reintenta.');
  const c = cands[0];
  prog(0.05, `pip install faster-whisper (${path.basename(c.bin)})…`);
  const args = [...c.pre, '-m', 'pip', 'install', '--upgrade', 'faster-whisper'];
  let r = await run(c.bin, args, { timeoutMs: 20 * 60_000, onLine: log });
  if (!r.ok && /No module named pip/i.test(r.err + r.out)) {
    prog(0.15, 'pip no estaba: instalándolo (ensurepip)…');
    await run(c.bin, [...c.pre, '-m', 'ensurepip', '--upgrade'], { timeoutMs: 5 * 60_000, onLine: log });
    r = await run(c.bin, args, { timeoutMs: 20 * 60_000, onLine: log });
  }
  if (!r.ok && /externally-managed/i.test(r.err + r.out)) {
    prog(0.3, 'Reintentando con --break-system-packages…');
    r = await run(c.bin, [...args, '--break-system-packages'], { timeoutMs: 20 * 60_000, onLine: log });
  }
  if (!r.ok) throw new Error('pip falló: ' + (r.err || r.out).slice(-400));
  prog(0.9, 'Verificando importación…');
  const v = await run(c.bin, [...c.pre, '-c', 'import faster_whisper;print("ok")'], { timeoutMs: 60_000 });
  if (!v.ok) throw new Error('instalado pero no importa: ' + (v.err || '').slice(-300));
  saveSubsConfig({ pythonBin: c.bin });
  log('faster-whisper listo ✓ (el modelo "small" se descarga solo en el primer uso)');
}

async function installWhisperCpp({ log, prog, model }) {
  ensure(WCPP_DIR);
  let bin = null;

  // idempotente: si el binario ya está, solo instala lo que falte (p.ej. el modelo)
  const prev = loadSubsConfig().whisperBin;
  const found = (prev && fs.existsSync(prev)) ? prev : findWhisperCpp();
  if (found) {
    bin = found;
    log('binario ya presente ✓ ' + bin + ' — instalando solo lo que falta');
    prog(0.55, 'Binario ya instalado ✓');
  } else if (IS_WIN) {
    prog(0.03, 'Buscando binario oficial (GitHub releases)…');
    let dlUrl = null, dlName = 'whisper-bin-x64.zip';
    try {
      const rel = await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases/latest',
        { headers: { 'User-Agent': 'bytgon-video-studio', Accept: 'application/vnd.github+json' } }).then((r) => r.json());
      const assets = rel.assets || [];
      const pick = assets.find((a) => /^whisper-bin-x64\.zip$/i.test(a.name))
        || assets.find((a) => /bin-x64\.zip$/i.test(a.name) && !/cu(da|blas)/i.test(a.name))
        || assets.find((a) => /bin-x64\.zip$/i.test(a.name));
      if (pick) { dlUrl = pick.browser_download_url; dlName = pick.name; log(`release ${rel.tag_name} · ${pick.name}`); }
      else log('API de GitHub sin assets (¿límite de peticiones?): usando enlace directo');
    } catch (e) { log('API de GitHub no disponible (' + e.message + '): usando enlace directo'); }
    if (!dlUrl) dlUrl = 'https://github.com/ggml-org/whisper.cpp/releases/latest/download/whisper-bin-x64.zip';
    const zip = path.join(WCPP_DIR, dlName);
    await downloadTo(dlUrl, zip, (p) => prog(0.05 + 0.2 * p, `Descargando binario ${(p * 100) | 0} %`));
    prog(0.27, 'Extrayendo…');
    const binDir = ensure(path.join(WCPP_DIR, 'bin'));
    let extracted = false;
    if (which('tar')) {
      const t = await run('tar', ['-xf', zip, '-C', binDir], { timeoutMs: 120_000, onLine: log });
      extracted = t.ok;
      if (!t.ok) log('tar falló, probando PowerShell…');
    }
    if (!extracted) {
      const ps = await run('powershell', ['-NoProfile', '-Command',
        `Expand-Archive -LiteralPath '${zip.replace(/'/g, "''")}' -DestinationPath '${binDir.replace(/'/g, "''")}' -Force`],
        { timeoutMs: 180_000, onLine: log });
      if (!ps.ok) throw new Error('extracción falló (tar y PowerShell): ' + (ps.err || '').slice(-200));
    }
    bin = findFileRec(binDir, (n) => /^(whisper-cli|main|whisper)\.exe$/i.test(n));
    if (!bin) throw new Error('no encontré whisper-cli.exe dentro del zip');
  } else {
    let need = ['git', 'cmake'].filter((b) => !which(b));
    let cc = which('cc') || which('gcc') || which('clang');
    if ((need.length || !cc) && process.getuid && process.getuid() === 0 && which('apt-get')) {
      prog(0.04, 'Instalando herramientas de compilación (apt-get)…');
      log('# apt-get install -y build-essential cmake git');
      await run('apt-get', ['update', '-qq'], { timeoutMs: 5 * 60_000, onLine: log });
      await run('apt-get', ['install', '-y', '-qq', 'build-essential', 'cmake', 'git'], { timeoutMs: 15 * 60_000, onLine: log });
      need = ['git', 'cmake'].filter((b) => !which(b));
      cc = which('cc') || which('gcc') || which('clang');
    }
    if (need.length || !cc) {
      throw new Error(`Faltan herramientas de compilación (${[...need, !cc && 'compilador C'].filter(Boolean).join(', ')}). ` +
        'En Debian/Ubuntu: apt-get install -y build-essential cmake git — y reintenta (este instalador lo hace solo si el proceso corre como root).');
    }
    const srcDir = path.join(WCPP_DIR, 'src');
    if (!fs.existsSync(path.join(srcDir, 'CMakeLists.txt'))) {
      prog(0.05, 'Clonando whisper.cpp…');
      const g = await run('git', ['clone', '--depth', '1', 'https://github.com/ggml-org/whisper.cpp', srcDir], { timeoutMs: 10 * 60_000, onLine: log });
      if (!g.ok) throw new Error('git clone falló: ' + g.err.slice(-300));
    }
    prog(0.15, 'Configurando (cmake)…');
    let r = await run('cmake', ['-B', 'build', '-DCMAKE_BUILD_TYPE=Release'], { cwd: srcDir, timeoutMs: 10 * 60_000, onLine: log });
    if (!r.ok) throw new Error('cmake config falló: ' + (r.err || r.out).slice(-400));
    prog(0.25, 'Compilando (esto tarda 1-3 min)…');
    r = await run('cmake', ['--build', 'build', '-j', String(Math.max(1, (os.cpus()?.length || 2))), '--config', 'Release'],
      { cwd: srcDir, timeoutMs: 30 * 60_000, onLine: (l) => { log(l); const m = /\[\s*(\d+)%\]/.exec(l); if (m) prog(0.25 + 0.35 * (+m[1] / 100), `Compilando ${m[1]} %`); } });
    if (!r.ok) throw new Error('compilación falló: ' + (r.err || r.out).slice(-400));
    bin = firstExisting([
      path.join(srcDir, 'build', 'bin', 'whisper-cli'),
      path.join(srcDir, 'build', 'bin', 'main'),
      path.join(srcDir, 'main'),
    ]);
    if (!bin) throw new Error('compiló pero no encuentro el binario');
  }

  saveSubsConfig({ whisperBin: bin });
  log('binario listo: ' + bin);

  if (model && model !== 'none') {
    const dest = path.join(WCPP_DIR, 'models', `ggml-${model}.bin`);
    if (!fs.existsSync(dest)) {
      prog(0.62, `Descargando modelo ggml-${model} (Hugging Face)…`);
      try {
        await downloadTo(HF_MODEL_URL(model), dest, (p, got) => prog(0.62 + 0.36 * p, `Modelo ${(p * 100) | 0} % (${(got / 1048576) | 0} MB)`));
      } catch (e) {
        throw new Error(`Binario instalado ✓ pero el modelo falló (${e.message}). ` +
          `Descárgalo manualmente: curl -L -o "${dest}" ${HF_MODEL_URL(model)}`);
      }
    }
    saveSubsConfig({ whisperModel: dest });
    log('modelo listo: ' + dest);
  }
}
