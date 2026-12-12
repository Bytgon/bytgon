// api/music-studio.js
// ============================================================================
// BYTGON MUSIC STUDIO — backend (v50.0)
// El "FL Studio del futuro" de Bytgon: DAW colaborativo humano + agente.
// Proyectos musicales (patrones, piano roll, playlist, mixer, acordes,
// automatizaciones) que el usuario edita en music-studio.html y el agente
// edita al milímetro con operaciones quirúrgicas (action=project_ops)
// + describe + control de revisiones (mismo patrón que image-studio.js).
//
// Incluye además:
//   · Compositor algorítmico consciente de tonalidad/acordes (op "generate"):
//     melodías, bajos, acordes, arpegios y baterías por estilo, con seed.
//   · Generación IA de audio multi-proveedor (Replicate MusicGen [+melody],
//     fal.ai Stable Audio, Stability Audio 2, Hugging Face, ElevenLabs SFX)
//     con cadenas de fallback como el Image Studio.
//   · Buscador de samples de uso libre (Freesound, Jamendo, Archive.org)
//     + importación por URL (para Looperman y similares: pega el enlace
//     de descarga y se guarda en el repo).
//   · Separación de stems (voz/batería/bajo/otros) vía Replicate demucs.
//
// Persistencia (GitHub repo, igual patrón que image-studio.js):
//   music/projects/<id>.json → documento del proyecto
//   music/samples/*          → samples importados/grabados
//   music/renders/*          → exportaciones (WAV) del Studio
//   assets/audio/*           → biblioteca de audio compartida
//
// Auth: Firebase bearer + ADMIN_EMAILS (idéntico al resto de endpoints).
//
// POST /api/music-studio { action, ... } — acciones:
//   ping
//   providers {user_keys?} | provider_test {provider, api_key?, user_keys?}
//   project_list | project_get {id, brief?} | project_describe {id}
//   project_create {name?, bpm?, key?, scale?, template?}
//   project_save {id, project, if_rev?}    (UI: documento completo)
//   project_ops {id, ops:[...], if_rev?}   (agente: quirúrgico)
//   project_delete {id} | project_duplicate {id, name?}
//   ops_help
//   library_list {dirs?, limit?} | library_save {path?, base64|data_url, message?}
//   library_delete {path}
//   samples_search {query, provider?, page?, max_duration?, user_keys?}
//   sample_import {url, name?, folder?}
//   ai_generate {prompt, kind?, duration?, provider?, model?, melody?(audio),
//                save_to?, user_keys?}   → guarda audio en el repo
//   stems_split {audio, stems?, provider?, save_to?, user_keys?}
//
// "audio"/"melody" aceptan: ruta del repo (music/…, assets/…), URL https,
// o data:base64 — igual que "image" en image-studio.js.
// ============================================================================

import crypto from 'node:crypto';

/* ====================== Firebase token verifier (mirror image-studio.js) */
const JWKS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let _jwksCache = { at: 0, keys: {} };
async function _getJwks() {
  if (Date.now() - _jwksCache.at < 60*60*1000 && Object.keys(_jwksCache.keys).length) return _jwksCache.keys;
  const r = await fetch(JWKS_URL); const k = await r.json();
  _jwksCache = { at: Date.now(), keys: k }; return k;
}
function _b64uDecode(s){ s = s.replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const [h, p, s] = String(idToken||'').split('.');
  if (!h || !p || !s) throw new Error('Bad token');
  const head = JSON.parse(_b64uDecode(h).toString('utf8'));
  const payload = JSON.parse(_b64uDecode(p).toString('utf8'));
  const jwks = await _getJwks(); const cert = jwks[head.kid];
  if (!cert) throw new Error('No matching key');
  const pubKey = crypto.createPublicKey(cert);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), pubKey, _b64uDecode(s));
  if (!ok) throw new Error('Bad signature');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  if (Math.floor(Date.now()/1000) > payload.exp) throw new Error('Token expired');
  return payload;
}

/* ====================== GitHub helpers (self-contained) */
import fs from 'node:fs';
import nodePath from 'node:path';
import { spawn } from 'node:child_process';
import { readWavMono, analyzeAudio as dspAnalyze, camelotOf, camelotToKey, camelotNeighbors,
         parseRoman, chordMidisOf, segmentPitchNotes } from '../lib/music-dsp.mjs';
import { PROGRESSIONS as MASTER_PROGRESSIONS, expandProgression, suggestProgressions } from '../lib/music-progressions.mjs';

/* ══════════ MODO LOCAL (v51): si MUSIC_LOCAL_DIR está definido, la
   persistencia usa el disco en vez de GitHub (tests y despliegues locales). ══════════ */
const LDIR = process.env.MUSIC_LOCAL_DIR || '';
const lpath = (p) => nodePath.join(LDIR, p);
function lread(p) {
  try { return fs.readFileSync(lpath(p)); }
  catch { const e = new Error('404 local: ' + p); e.status = 404; throw e; }
}
function lwrite(p, buf) {
  fs.mkdirSync(nodePath.dirname(lpath(p)), { recursive: true });
  fs.writeFileSync(lpath(p), buf);
}

async function gh(path, { method='GET', body, token, raw } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
      'User-Agent': 'bytgon-music-studio',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (raw && r.ok) return Buffer.from(await r.arrayBuffer());
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = typeof data==='string' ? data.slice(0,300) : (data?.message || JSON.stringify(data).slice(0,300));
    const e = new Error(`GitHub ${method} ${path} -> ${r.status}: ${msg}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
const ghEnc = p => encodeURIComponent(p).replace(/%2F/g,'/');
async function ghGetSha(repo, branch, path, token) {
  if (LDIR) { try { fs.statSync(lpath(path)); return 'local'; } catch { return null; } }
  try { const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token }); return d.sha || null; }
  catch (e) { if (e.status === 404) return null; throw e; }
}
async function ghWriteB64(repo, branch, path, contentB64, msg, token) {
  if (LDIR) { lwrite(path, Buffer.from(contentB64, 'base64')); return { ok: true, local: true }; }
  const sha = await ghGetSha(repo, branch, path, token);
  return gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'PUT', token, body: {
    message: msg, branch, content: contentB64, ...(sha?{sha}:{})
  }});
}
async function ghWriteText(repo, branch, path, text, msg, token) {
  return ghWriteB64(repo, branch, path, Buffer.from(text,'utf8').toString('base64'), msg, token);
}
async function ghReadText(repo, branch, path, token) {
  if (LDIR) return lread(path).toString('utf8');
  const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token });
  if (Array.isArray(d)) throw new Error('dir');
  return d.encoding === 'base64' ? Buffer.from(d.content,'base64').toString('utf8') : (d.content || '');
}
async function ghReadRaw(repo, branch, path, token) {
  // Binario del repo. LDIR → disco. GitHub → media-type RAW (sirve >1MB).
  if (LDIR) return lread(path);
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), Accept: 'application/vnd.github.raw', 'User-Agent': 'bytgon-music' },
  });
  if (r.status === 404) throw new Error('no existe en el repo: ' + path);
  if (!r.ok) throw new Error(`GitHub ${r.status} leyendo ${path}`);
  return Buffer.from(await r.arrayBuffer());
}
function localRootsFor() {
  const roots = [];
  if (LDIR) roots.push(LDIR);
  roots.push(process.cwd());
  try { roots.push(nodePath.resolve(new URL('..', import.meta.url).pathname)); } catch {}
  if (process.env.BYTGON_ROOT) roots.push(process.env.BYTGON_ROOT);
  return roots;
}
async function readJsonSmart(repo, branch, path, token, def = null) {
  // Disco local PRIMERO (VPS tras unzip, aunque no esté subido a GitHub) → repo.
  for (const root of localRootsFor()) {
    try {
      const abs = nodePath.resolve(root, path);
      if (abs.startsWith(nodePath.resolve(root)) && fs.existsSync(abs)) {
        return JSON.parse(fs.readFileSync(abs, 'utf8'));
      }
    } catch {}
  }
  return readJson(repo, branch, path, token, def);
}
async function ghDelete(repo, branch, path, msg, token) {
  if (LDIR) { try { fs.unlinkSync(lpath(path)); } catch {} return { ok: true }; }
  const sha = await ghGetSha(repo, branch, path, token); if (!sha) return { ok:true };
  return gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'DELETE', token, body: { message: msg, branch, sha }});
}
async function ghList(repo, branch, dir, token) {
  if (LDIR) {
    try {
      return fs.readdirSync(lpath(dir), { withFileTypes: true })
        .filter((e) => e.isFile() || e.isDirectory())
        .map((e) => e.isDirectory() ? ({ name: e.name, path: dir + '/' + e.name, type: 'dir' }) : ({ name: e.name, path: dir + '/' + e.name, type: 'file',
          size: fs.statSync(lpath(dir + '/' + e.name)).size,
          download_url: '/' + dir + '/' + e.name }));
    } catch { return []; }
  }
  try { const d = await gh(`/repos/${repo}/contents/${ghEnc(dir)}?ref=${encodeURIComponent(branch)}`, { token });
    return Array.isArray(d) ? d : []; } catch (e) { if (e.status===404) return []; throw e; }
}
async function readJson(repo, branch, path, token, def=null) {
  try { return JSON.parse(await ghReadText(repo, branch, path, token) || 'null') ?? def; }
  catch (e) { if (e.status === 404) return def; throw e; }
}

/* ====================== utiles */
const PROJECTS_DIR = 'music/projects';
const LIBRARY_DIRS = ['music/samples', 'music/renders', 'assets/audio', 'assets/generated', 'assets/music/factory'];
const AUDIO_EXT = /[.](wav|mp3|ogg|oga|webm|m4a|aac|flac|opus|aiff?|sfz|mid|midi)$/i;

function safeId(s) {
  return String(s||'').toLowerCase().trim().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0, 64) || ('mus_'+crypto.randomBytes(4).toString('hex'));
}
function newId(prefix='m') { return `${prefix}_${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`; }
function newUid(prefix='n') { return prefix + crypto.randomBytes(4).toString('hex'); }
function clamp(n, a, b) { n = Number(n); if (!Number.isFinite(n)) n = a; return Math.min(b, Math.max(a, n)); }
function safeRepoPath(p) {
  p = String(p||'').replace(/^\/+/,'').replace(/\.\./g,'').trim();
  if (!p) throw new Error('path vacío');
  if (/^public\//i.test(p)) throw new Error('No uses /public (rompe Vercel). Usa music/samples/…');
  return p;
}
function extOfAudioMime(m) {
  m = String(m||'').toLowerCase();
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('flac')) return 'flac';
  if (m.includes('aac') || m.includes('mp4') || m.includes('m4a')) return 'm4a';
  return 'wav';
}
function mimeOfExt(path) {
  const e = String(path).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || 'wav';
  return { wav:'audio/wav', mp3:'audio/mpeg', ogg:'audio/ogg', oga:'audio/ogg', webm:'audio/webm',
    m4a:'audio/mp4', aac:'audio/aac', flac:'audio/flac', aif:'audio/aiff', aiff:'audio/aiff' }[e] || 'audio/wav';
}

// Resuelve "audio" (ruta repo | https URL | dataURL) → { buf, mime }
async function resolveAudio(repo, branch, token, audio) {
  if (!audio) throw new Error('audio requerido');
  const s = String(audio);
  if (s.startsWith('data:')) {
    const mime = s.slice(5, s.indexOf(';')) || 'audio/wav';
    return { buf: Buffer.from(s.split(',',2)[1] || '', 'base64'), mime };
  }
  if (/^https?:\/\//i.test(s)) {
    const r = await fetch(s, { headers:{ 'User-Agent':'bytgon-music-studio' }, redirect:'follow' });
    if (!r.ok) throw new Error(`No pude descargar el audio (${r.status})`);
    const mime = (r.headers.get('content-type') || 'audio/wav').split(';')[0];
    return { buf: Buffer.from(await r.arrayBuffer()), mime };
  }
  const path = safeRepoPath(s);
  if (LDIR) return { buf: lread(path), mime: mimeOfExt(path) };
  const buf = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token, raw:true });
  return { buf, mime: mimeOfExt(path) };
}
function bad400(res, msg){ return res.status(400).json({ error: msg }); }

/* ─────────── v52: trabajos de instalación de packs ─────────── */
const MJOBS = new Map();
function newMJob(kind){ const id='mj_'+crypto.randomBytes(4).toString('hex');
  const j={ id, kind, state:'running', progress:0, message:'Preparando…', log:[], files:0 };
  MJOBS.set(id,j); if (MJOBS.size>30) MJOBS.delete(MJOBS.keys().next().value); return j; }
const mlog=(j)=>(t)=>{ j.log.push(String(t).slice(0,200)); if(j.log.length>60) j.log.shift(); };

function startCatalogInstall({ url, name, license, repo, branch, token }) {
  const j = newMJob('catalog-install'); const log = mlog(j);
  (async () => {
    const tmpDir = nodePath.join(LDIR || '/tmp', '.mus-dl');
    fs.mkdirSync(tmpDir, { recursive: true });
    j.message = 'Descargando…';
    const r = await fetch(url, { redirect: 'follow' });
    if (!r.ok) throw new Error('descarga HTTP ' + r.status);
    const total = Number(r.headers.get('content-length')) || 0;
    const chunks = []; let got = 0;
    for await (const c of r.body) { chunks.push(Buffer.from(c)); got += c.length;
      if (total) { j.progress = Math.min(0.6, 0.6*got/total); j.message = `Descargando ${(got/1e6).toFixed(1)}/${(total/1e6).toFixed(1)} MB`; } }
    const buf = Buffer.concat(chunks);
    log(`descargado ${(buf.length/1e6).toFixed(1)} MB de ${url}`);
    const isZip = buf.slice(0,2).toString('ascii') === 'PK' || /\.zip($|\?)/i.test(url);
    const isTar = /[.](tar[.](gz|xz|bz2)|tgz|txz)($|[?])/i.test(url) || buf.slice(0,3).toString('hex')==='1f8b08' || buf.slice(0,6).toString('hex')==='fd377a585a00';
    const destDir = `music/samples/${name}`;
    const put = async (rel, data) => {
      const p = safeRepoPath(destDir + '/' + rel.replace(/\\/g,'/').split('/').pop());
      if (!LDIR && data.length > 8*1024*1024) { log('omitido (>8MB en modo GitHub): '+rel); return; }
      await ghWriteB64(repo, branch, p, data.toString('base64'), 'pack: '+name, token);
      j.files++;
    };
    if (isTar) {
      j.message = 'Descomprimiendo (tar)…'; j.progress = 0.65;
      const tpath = nodePath.join(tmpDir, name + '.tar');
      fs.writeFileSync(tpath, buf);
      const outDir = nodePath.join(tmpDir, name);
      fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
      const tz = await new Promise((resv) => { const c = spawn('tar', ['-xf', tpath, '-C', outDir]);
        let err=''; c.stderr.on('data',d=>err+=d); c.on('error',()=>resv({ok:false,err:'tar no instalado'}));
        c.on('close',code=>resv({ok:code===0,err})); });
      if (!tz.ok) throw new Error('tar: ' + tz.err.slice(-160));
      const files = fs.readdirSync(outDir, { recursive: true })
        .map(String).filter(f => /[.](wav|mp3|ogg|flac|sfz|mid|midi)$/i.test(f));
      j.message = `Instalando ${files.length} archivos…`;
      let i = 0;
      for (const f of files.slice(0, 400)) {
        await put(f, fs.readFileSync(nodePath.join(outDir, f)));
        j.progress = 0.65 + 0.34 * (++i / Math.max(1, Math.min(400, files.length)));
      }
      fs.rmSync(outDir, { recursive: true, force: true }); try{fs.unlinkSync(tpath);}catch{}
    } else if (isZip) {
      j.message = 'Descomprimiendo…'; j.progress = 0.65;
      const zpath = nodePath.join(tmpDir, name + '.zip');
      fs.writeFileSync(zpath, buf);
      const outDir = nodePath.join(tmpDir, name);
      fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
      const uz = await new Promise((resv) => { const c = spawn('unzip', ['-o','-qq', zpath, '-d', outDir]);
        let err=''; c.stderr.on('data',d=>err+=d); c.on('error',()=>resv({ok:false,err:'unzip no instalado'}));
        c.on('close',code=>resv({ok:code===0,err})); });
      if (!uz.ok) throw new Error('unzip: ' + uz.err.slice(-160));
      const files = fs.readdirSync(outDir, { recursive: true })
        .map(String).filter(f => /\.(wav|mp3|ogg|flac|sfz|mid|midi)$/i.test(f));
      j.message = `Instalando ${files.length} archivos…`;
      let i = 0;
      for (const f of files.slice(0, 400)) {
        await put(f, fs.readFileSync(nodePath.join(outDir, f)));
        j.progress = 0.65 + 0.34 * (++i / Math.min(400, files.length));
      }
      fs.rmSync(outDir, { recursive: true, force: true }); try{fs.unlinkSync(zpath);}catch{}
    } else {
      const fname = decodeURIComponent(url.split('/').pop().split('?')[0] || (name + '.bin')).slice(-80);
      await put(fname, buf); j.progress = 0.98;
    }
    j.state='done'; j.progress=1;
    j.message = `✓ ${j.files} archivos en ${destDir}` + (license ? ` · licencia: ${license}` : '');
    log(j.message);
  })().catch(e => { j.state='error'; j.message = String(e.message||e); mlog(j)('❌ '+j.message); });
  return j.id;
}

/* ─────────── v52.1: wav-con-ogg-embebido → PCM (samples de FL) ─────────── */
async function fixOggWavBuf(buf, tmpDir) {
  try {
    if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF') return buf;
    let o = 12, af = 1, dOff = -1, dLen = 0;
    while (o + 8 <= buf.length) {
      const id = buf.toString('ascii', o, o + 4), len = buf.readUInt32LE(o + 4);
      if (id === 'fmt ') af = buf.readUInt16LE(o + 8);
      if (id === 'data') { dOff = o + 8; dLen = len; }
      o += 8 + len + (len % 2);
    }
    if (af === 1 || af === 3 || dOff < 0) return buf;
    const sig = buf.indexOf('OggS', dOff);
    if (sig < 0) return buf;
    fs.mkdirSync(tmpDir, { recursive: true });
    const oggP = nodePath.join(tmpDir, 'x_' + crypto.randomBytes(3).toString('hex') + '.ogg');
    const wavP = oggP.replace(/\.ogg$/, '.wav');
    fs.writeFileSync(oggP, buf.slice(sig, dOff + dLen));
    const r = await new Promise((resv) => { const c = spawn('ffmpeg', ['-v','error','-y','-i', oggP, '-acodec','pcm_s16le','-ar','44100', wavP]);
      c.on('error', () => resv(false)); c.on('close', (code) => resv(code === 0)); });
    const out = r && fs.existsSync(wavP) ? fs.readFileSync(wavP) : buf;
    try { fs.unlinkSync(oggP); fs.unlinkSync(wavP); } catch {}
    return out;
  } catch { return buf; }
}

function startFlpImport({ path, name, repo, branch, token }) {
  const j = newMJob('flp-import'); const log = mlog(j);
  (async () => {
    const tmpDir = nodePath.join(LDIR || '/tmp', '.mus-flp', name);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir, { recursive: true });
    j.message = 'Leyendo archivo…';
    const raw = await ghReadRaw(repo, branch, path, token);
    if (!raw || !raw.length) throw new Error('archivo vacío o inexistente: ' + path);
    let flpPath = null;
    const sampleMap = new Map();            // basename(lower) → ruta en repo
    const destDir = `assets/music/factory/${name}`;
    if (/\.zip$/i.test(path) || raw.slice(0, 2).toString('ascii') === 'PK') {
      j.message = 'Descomprimiendo…'; j.progress = 0.1;
      const zp = nodePath.join(tmpDir, 'in.zip');
      fs.writeFileSync(zp, raw);
      const uz = await new Promise((resv) => { const c = spawn('unzip', ['-o','-qq', zp, '-d', tmpDir]);
        let err = ''; c.stderr.on('data', (d) => err += d); c.on('error', () => resv({ ok:false, err:'unzip no instalado' }));
        c.on('close', (code) => resv({ ok: code === 0, err })); });
      if (!uz.ok) throw new Error('unzip: ' + uz.err.slice(-140));
      const files = fs.readdirSync(tmpDir, { recursive: true }).map(String);
      flpPath = files.filter((f) => /\.flp$/i.test(f)).map((f) => nodePath.join(tmpDir, f))[0] || null;
      const wavs = files.filter((f) => /\.(wav|mp3|ogg|flac)$/i.test(f));
      j.message = `Instalando ${wavs.length} samples…`;
      let i = 0;
      for (const f of wavs.slice(0, 400)) {
        let b = fs.readFileSync(nodePath.join(tmpDir, f));
        if (/\.wav$/i.test(f)) b = await fixOggWavBuf(b, tmpDir);
        const base = f.replace(/\\/g,'/').split('/').pop();
        const dst = safeRepoPath(destDir + '/' + base);
        await ghWriteB64(repo, branch, dst, b.toString('base64'), 'flp samples: ' + name, token);
        sampleMap.set(base.toLowerCase(), dst);
        j.files++; j.progress = 0.1 + 0.45 * (++i / Math.max(1, Math.min(400, wavs.length)));
      }
    } else {
      flpPath = nodePath.join(tmpDir, 'in.flp');
      fs.writeFileSync(flpPath, raw);
    }
    if (!flpPath) throw new Error('no encontré ningún .flp dentro (¿zip sin proyecto?)');
    // samples ya existentes en la fábrica también valen para el mapeo
    try {
      const idx = await readJsonSmart(repo, branch, 'assets/music/factory/index.json', token, { items: [] });
      for (const it of (idx.items||[])) sampleMap.set(String(it.file).split('/').pop().toLowerCase(), 'assets/music/factory/' + it.file);
    } catch {}
    j.message = 'Convirtiendo el .flp (pyflp)…'; j.progress = 0.6;
    const py = await new Promise((resv) => {
      const c = spawn('python3', [new URL('../scripts/flp2bytgon.py', import.meta.url).pathname, flpPath]);
      let out = '', err = '';
      c.stdout.on('data', (d) => out += d); c.stderr.on('data', (d) => err += d);
      c.on('error', (e) => resv({ ok:false, err: String(e) }));
      c.on('close', () => { try { resv({ ok:true, data: JSON.parse(out) }); } catch { resv({ ok:false, err: (err || out).slice(-200) }); } });
    });
    if (!py.ok || !py.data?.ok) throw new Error('flp2bytgon: ' + (py.err || py.data?.error || 'salida ilegible') + ' — ¿pyflp instalado? pip install pyflp');
    const F = py.data;
    j.message = 'Construyendo el proyecto Bytgon…'; j.progress = 0.75;
    const proj = defaultProject({ name: F.title || name, bpm: Math.round(F.tempo) || 120 });
    proj.instruments = []; proj.patterns = []; proj.tracks = [];
    const ppq = F.ppq || 96;
    const iidToInst = new Map();
    let chN = 0;
    for (const ch of F.channels) {
      if (ch.type === 'Automation' || ch.type === 'Layer') continue;
      const inst = { id: newUid('i'), name: (ch.name || ch.type || ('Canal ' + ch.iid)).slice(0, 40),
        channel: Math.min(9, chN++), type: 'synth',
        preset: { wave: 'saw', attack: 0.004, decay: 0.15, sustain: 0.7, release: 0.12, gain: 0.85, cutoff: 9000 } };
      if (ch.sample) {
        const base = ch.sample.split('/').pop().toLowerCase();
        const hit = sampleMap.get(base);
        inst.type = 'sampler';
        inst.preset = { sample: hit || null, root: 60, gain: 0.9 };
        if (!hit) { inst.name += ' ⚠'; F.avisos.push(`sample no encontrado: ${base} (súbelo a la fábrica y reasigna con 🔁)`); }
      } else if (ch.type === 'Instrument') {
        inst.name += ' (plugin FL→synth)';
      }
      iidToInst.set(ch.iid, inst);
      proj.instruments.push(inst);
    }
    const patByIdx = new Map();
    for (const pat of F.patterns) {
      const maxTick = Math.max(ppq * 16, ...pat.notes.map((n) => n.pos + n.len));
      const bars = Math.max(1, Math.min(64, Math.ceil(maxTick / (ppq * 4))));
      const bp = { id: newUid('p'), name: (pat.name || ('Pat ' + pat.index)).slice(0, 40), bars, notes: {} };
      for (const n of pat.notes) {
        const inst = iidToInst.get(n.rack);
        if (!inst) continue;
        (bp.notes[inst.id] = bp.notes[inst.id] || []).push({
          id: newUid('n'), start: n.pos / ppq, len: Math.max(0.1, n.len / ppq),
          pitch: Math.max(0, Math.min(127, n.key)), vel: Math.max(0.05, Math.min(1, n.vel / 100)),
          pan: Math.max(-1, Math.min(1, (n.pan - 64) / 64)), prob: 1, slide: 0 });
      }
      patByIdx.set(pat.index, bp);
      proj.patterns.push(bp);
    }
    const items = (F.playlist || []).filter((it) => it.pattern != null && patByIdx.has(it.pattern));
    if (items.length) {
      const trackNos = [...new Set(items.map((i2) => i2.track))].sort((a, b) => a - b);
      for (const tn of trackNos.slice(0, 24)) {
        const tr = { id: newUid('t'), name: 'FL Track ' + tn, clips: [] };
        for (const it of items.filter((x) => x.track === tn)) {
          const bp = patByIdx.get(it.pattern);
          tr.clips.push({ id: newUid('c'), type: 'pattern', patternId: bp.id,
            start: it.pos / ppq, len: Math.max(1, (it.len || bp.bars * 4 * ppq) / ppq) });
        }
        proj.tracks.push(tr);
      }
    } else {
      const tr = { id: newUid('t'), name: 'Import', clips: [] };
      let cur = 0;
      for (const bp of proj.patterns) { tr.clips.push({ id: newUid('c'), type: 'pattern', patternId: bp.id, start: cur, len: bp.bars * 4 }); cur += bp.bars * 4; }
      proj.tracks.push(tr);
      if (proj.patterns.length) F.avisos.push('sin playlist en el .flp: patrones colocados en secuencia');
    }
    await saveMusicProject(repo, branch, token, proj, 'importado de FL: ' + name, 'flp-import');
    j.state = 'done'; j.progress = 1;
    j.result = { projectId: proj.id, name: proj.name, bpm: proj.meta.bpm,
      instruments: proj.instruments.length, patterns: proj.patterns.length,
      clips: proj.tracks.reduce((a, t) => a + t.clips.length, 0),
      notas: proj.patterns.reduce((a, p2) => a + Object.values(p2.notes).reduce((x, arr) => x + arr.length, 0), 0),
      avisos: F.avisos.slice(0, 12) };
    j.message = `✓ Proyecto "${proj.name}" importado (${j.result.instruments} instrumentos · ${j.result.patterns} patrones · ${j.result.notas} notas)`;
    log(j.message);
  })().catch((e) => { j.state = 'error'; j.message = String(e.message || e).slice(0, 240); mlog(j)('❌ ' + j.message); });
  return j.id;
}

/* ─────────── v52: parser SFZ mínimo (region/group con opcodes clave) ─────────── */
function parseSfz(txt, sfzPath) {
  const dir = sfzPath.split('/').slice(0,-1).join('/');
  const clean = String(txt).replace(/\/\/[^\n]*/g, '');
  const chunks = clean.split(/(<group>|<region>|<global>|<control>)/i);
  let globalOp = {}, groupOp = {}, defaultPath = '';
  const regions = [];
  const parseOps = (seg) => { const o = {};
    for (const m of seg.matchAll(/([a-z0-9_]+)=([^\s]+(?:\s(?!(?:[a-z0-9_]+=))[^\s]+)*)/gi)) o[m[1].toLowerCase()] = m[2];
    return o; };
  for (let i = 1; i < chunks.length; i += 2) {
    const tag = chunks[i].toLowerCase(), ops = parseOps(chunks[i+1] || '');
    if (tag === '<control>') { if (ops.default_path) defaultPath = ops.default_path.replace(/\\/g,'/'); continue; }
    if (tag === '<global>') { globalOp = ops; continue; }
    if (tag === '<group>')  { groupOp = ops; continue; }
    const o = { ...globalOp, ...groupOp, ...ops };
    if (!o.sample) continue;
    const noteNum = (v, d) => { if (v==null) return d;
      const n = Number(v); if (Number.isFinite(n)) return n;
      const mm = /^([a-gA-G])(#|b)?(-?\d+)$/.exec(String(v).trim()); if (!mm) return d;
      const base = { c:0,d:2,e:4,f:5,g:7,a:9,b:11 }[mm[1].toLowerCase()];
      return (Number(mm[3])+1)*12 + base + (mm[2]==='#'?1:mm[2]==='b'?-1:0); };
    const lo = noteNum(o.lokey ?? o.key, 0), hi = noteNum(o.hikey ?? o.key, 127);
    regions.push({ sample: (dir? dir+'/':'') + (defaultPath||'') + o.sample.replace(/\\/g,'/'),
      lokey: lo, hikey: hi, pitch_keycenter: noteNum(o.pitch_keycenter ?? o.key, Math.round((lo+hi)/2)),
      lovel: Number(o.lovel ?? 0)||0, hivel: Number(o.hivel ?? 127)||127,
      tune: Number(o.tune||0)||0, volume: Number(o.volume||0)||0 });
  }
  return regions;
}

async function decodeToPcm(buf, mime = 'audio/wav') {
  if (/wav|wave/i.test(mime) || buf.slice(0, 4).toString('ascii') === 'RIFF') {
    const r = readWavMono(buf);
    return { data: r.data, sampleRate: r.sampleRate };
  }
  // mp3/ogg/m4a… → ffmpeg → f32le mono 22050
  return await new Promise((resolve, reject) => {
    const ff = spawn('ffmpeg', ['-hide_banner','-loglevel','error','-i','pipe:0','-f','f32le','-ac','1','-ar','22050','pipe:1']);
    const chunks = []; let err = '';
    ff.stdout.on('data', (c) => chunks.push(c));
    ff.stderr.on('data', (c) => { err += c; });
    ff.on('error', () => reject(new Error('ffmpeg no disponible: sube WAV o instala ffmpeg')));
    ff.on('close', (code) => {
      if (code !== 0) return reject(new Error('decodificación falló: ' + err.slice(-160)));
      const b = Buffer.concat(chunks);
      const data = new Float32Array(b.buffer, b.byteOffset, Math.floor(b.length / 4));
      resolve({ data: Float32Array.from(data), sampleRate: 22050 });
    });
    ff.stdin.end(buf);
  });
}
function toDataUrl(buf, mime='audio/wav') { return `data:${mime};base64,${buf.toString('base64')}`; }
async function fetchAudioAsDataUrl(url) {
  const r = await fetch(url, { redirect:'follow' });
  if (!r.ok) throw new Error(`descarga ${r.status}`);
  const mime = (r.headers.get('content-type')||'audio/wav').split(';')[0];
  return toDataUrl(Buffer.from(await r.arrayBuffer()), mime.startsWith('audio')||mime.includes('octet') ? mime : 'audio/wav');
}
async function saveToLibrary(repo, branch, token, { buf, mime }, save_to, note) {
  const ext = extOfAudioMime(mime||'audio/wav');
  const path = safeRepoPath(save_to || `music/samples/gen_${Date.now()}_${crypto.randomBytes(2).toString('hex')}.${ext}`);
  { const capMb = LDIR ? (parseInt(process.env.BYTGON_AUDIO_MAX_MB, 10) || 400) : 40; if (buf.length > capMb*1024*1024) throw new Error(`Audio demasiado grande para el repo (>${capMb}MB). Genera algo más corto.`); }   /* v187 · VPS: 400 MB */
  await ghWriteB64(repo, branch, path, buf.toString('base64'), note || `music-studio: ${path}`, token);
  return { path, url: `/api/asset?path=${encodeURIComponent(path)}`, bytes: buf.length };
}

/* ============================================================================
   TEORÍA MUSICAL compartida (mismas convenciones que music-studio.html)
============================================================================ */
const NOTE_NAMES = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const SCALES = {
  major:        [0,2,4,5,7,9,11],
  minor:        [0,2,3,5,7,8,10],
  harm_minor:   [0,2,3,5,7,8,11],
  mel_minor:    [0,2,3,5,7,9,11],
  dorian:       [0,2,3,5,7,9,10],
  phrygian:     [0,1,3,5,7,8,10],
  lydian:       [0,2,4,6,7,9,11],
  mixolydian:   [0,2,4,5,7,9,10],
  locrian:      [0,1,3,5,6,8,10],
  pent_major:   [0,2,4,7,9],
  pent_minor:   [0,3,5,7,10],
  blues:        [0,3,5,6,7,10],
  chromatic:    [0,1,2,3,4,5,6,7,8,9,10,11],
};
const CHORD_TYPES = {
  maj:[0,4,7], min:[0,3,7], dim:[0,3,6], aug:[0,4,8],
  maj7:[0,4,7,11], min7:[0,3,7,10], dom7:[0,4,7,10], m7b5:[0,3,6,10],
  sus2:[0,2,7], sus4:[0,5,7], add9:[0,4,7,14], min9:[0,3,7,10,14], maj9:[0,4,7,11,14],
  '5':[0,7],
};
function noteNameToPc(name) {
  const m = String(name||'').trim().toUpperCase().match(/^([A-G])([#B]?)/);
  if (!m) return 0;
  let pc = { C:0, D:2, E:4, F:5, G:7, A:9, B:11 }[m[1]] ?? 0;
  if (m[2] === '#') pc += 1;
  if (m[2] === 'B') pc -= 1;
  return ((pc % 12) + 12) % 12;
}
function nameToMidi(name, defOct=4) {
  const m = String(name||'').trim().match(/^([A-Ga-g])([#b]?)(-?\d+)?$/);
  if (!m) return null;
  const pc = noteNameToPc(m[1] + (m[2]||''));
  const oct = m[3] != null ? parseInt(m[3],10) : defOct;
  return clamp((oct + 1) * 12 + pc, 0, 127);
}
function midiToName(n) { n = Math.round(n); return NOTE_NAMES[((n%12)+12)%12] + (Math.floor(n/12) - 1); }
function scalePcs(keyPc, scale) {
  const iv = SCALES[scale] || SCALES.minor;
  return iv.map(i => (keyPc + i) % 12);
}
function snapToScale(midi, keyPc, scale) {
  const pcs = scalePcs(keyPc, scale);
  for (let d = 0; d <= 6; d++) {
    if (pcs.includes(((midi - d) % 12 + 12) % 12)) return midi - d;
    if (pcs.includes(((midi + d) % 12 + 12) % 12)) return midi + d;
  }
  return midi;
}
function chordMidis(rootPc, type, baseOct=4) {
  const iv = CHORD_TYPES[type] || CHORD_TYPES.min;
  return iv.map(i => (baseOct + 1) * 12 + rootPc + i);
}
function chordAtBeat(project, beat) {
  const list = project.chords || [];
  for (const c of list) if (beat >= c.start && beat < c.start + c.len) return c;
  return list.length ? list[list.length-1] : null;
}
// RNG con seed (mulberry32) para generadores reproducibles
function rng(seed) {
  let t = (Number(seed) || Date.now()) >>> 0;
  return function() {
    t += 0x6D2B79F5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/* ============================================================================
   DOCUMENTO del proyecto (misma estructura que music-studio.html)
============================================================================ */
const DRUM_PITCHES = { kick:36, snare:38, clap:39, rim:37, hat:42, openhat:46, tom_low:41, tom_mid:45, tom_high:48, crash:49, ride:51, shaker:70, cowbell:56, perc:63 };
function defaultChannelStrip(i, name) {
  return {
    id: 'ch'+i, name: name || ('Canal '+(i+1)), gain: 0.8, pan: 0, mute: false, solo: false,
    eq: { on: false, low: 0, mid: 0, high: 0 },
    filter: { on: false, type: 'lowpass', freq: 12000, q: 0.8 },
    dist: { on: false, amount: 0.25 },
    comp: { on: false, threshold: -20, ratio: 3, attack: 0.01, release: 0.2, makeup: 0 },
    delay: { on: false, time: 0.375, sync: true, feedback: 0.32, mix: 0.22 },
    reverb: { on: false, size: 0.45, damp: 0.5, mix: 0.22 },
    sidechain: { on: false, source: '', amount: 0.6, release: 0.24 },
    autotune: { on: false, retune: 40, amount: 1, humanize: 0, flex: 0, vibrato: 0 },
  };
}
function defaultProject({ name, bpm, key, scale, timesig } = {}) {
  const now = new Date().toISOString();
  const channels = [];
  const chNames = ['Drums','Bass','Chords','Lead','Vocal','Sampler','FX','Extra 1','Extra 2','Extra 3'];
  for (let i = 0; i < 10; i++) channels.push(defaultChannelStrip(i, chNames[i]));
  const instruments = [
    { id: newUid('i'), name: 'Bytgon Kit 808', type: 'drums', channel: 0, preset: { kit: '808', gain: 0.9, pads: {} } },
    { id: newUid('i'), name: 'Bajo Sub', type: 'synth', channel: 1, preset: { wave:'sine', wave2:'triangle', mix2:0.25, detune:0, unison:1, spread:0, sub:0.6, noise:0, attack:0.005, decay:0.18, sustain:0.7, release:0.12, filterType:'lowpass', cutoff:520, resonance:1, envAmt:300, fAttack:0.004, fDecay:0.15, glide:0.04, gain:0.9, octave:-1 } },
    { id: newUid('i'), name: 'Teclas Soft', type: 'synth', channel: 2, preset: { wave:'triangle', wave2:'sine', mix2:0.4, detune:6, unison:2, spread:0.3, sub:0.1, noise:0.01, attack:0.01, decay:0.3, sustain:0.55, release:0.5, filterType:'lowpass', cutoff:3200, resonance:0.6, envAmt:900, fAttack:0.01, fDecay:0.35, glide:0, gain:0.6, octave:0 } },
    { id: newUid('i'), name: 'Lead Saw', type: 'synth', channel: 3, preset: { wave:'sawtooth', wave2:'square', mix2:0.35, detune:12, unison:5, spread:0.6, sub:0.15, noise:0, attack:0.01, decay:0.2, sustain:0.75, release:0.25, filterType:'lowpass', cutoff:5200, resonance:1.4, envAmt:1600, fAttack:0.005, fDecay:0.3, glide:0, gain:0.55, octave:0 } },
  ];
  const pat = { id: newUid('p'), name: 'Patrón 1', bars: 4, color: '#7c5cf0', notes: {} };
  const trackDefs = [ ['Batería','#F6B84B'], ['Bajo','#2FBE8F'], ['Acordes','#27D3F5'], ['Lead','#A78BFA'], ['Voz','#EE6FA8'], ['Audio / FX','#8B98AD'] ];
  const tracks = trackDefs.map((t, i) => ({ id: newUid('t'), name: t[0], color: t[1], channel: Math.min(i, 9), clips: [] }));
  return {
    id: newId('mus'), name: String(name||'Canción sin título').slice(0,120), rev: 0,
    createdAt: now, updatedAt: now, kind: 'music',
    meta: {
      bpm: clamp(bpm || 120, 20, 999), timesig: Array.isArray(timesig) && timesig.length===2 ? timesig : [4,4],
      key: NOTE_NAMES.includes(String(key||'').toUpperCase().replace('B#','C')) ? String(key).toUpperCase() : (key ? String(key) : 'A'),
      scale: SCALES[scale] ? scale : 'minor',
      swing: 0, a4: 440, loopStart: 0, loopEnd: 16, snap: 0.25,
      analysis: null,
    },
    chords: [],
    instruments, patterns: [pat], tracks,
    mixer: { channels, master: { gain: 0.85, eq: { on:false, low:0, mid:0, high:0 }, comp: { on:false, threshold:-14, ratio:2, attack:0.01, release:0.25, makeup:0 }, limiter: { on:true, ceiling:-0.3, drive:0 } } },
    automation: [], markers: [], assetsMeta: {},
    log: []
  };
}

/* ============================================================================
   OPS quirúrgicas del agente
============================================================================ */
function findPattern(p, id) { return (p.patterns||[]).find(x => x.id === id || x.name === id); }
function findInstrument(p, id) { return (p.instruments||[]).find(x => x.id === id || x.name === id); }
function findTrack(p, id) { return (p.tracks||[]).find(x => x.id === id || x.name === id); }
function findClip(p, id) {
  for (const t of p.tracks||[]) { const c = (t.clips||[]).find(x => x.id === id); if (c) return { track: t, clip: c }; }
  return null;
}
function channelIndex(p, ref) {
  if (ref == null || ref === '') return -1;
  const chs = p.mixer.channels;
  if (typeof ref === 'number') return (ref >= 0 && ref < chs.length) ? ref : -1;
  const i = chs.findIndex(c => c.id === ref || c.name.toLowerCase() === String(ref).toLowerCase());
  return i;
}
function normNote(a, defLen=0.25) {
  const pitch = a.pitch != null ? clamp(Math.round(a.pitch), 0, 127) : (nameToMidi(a.name) ?? 60);
  return { id: newUid(), start: Math.max(0, Number(a.start)||0), len: Math.max(1/64, Number(a.len)||defLen),
    pitch, vel: clamp(a.vel ?? 0.8, 0.02, 1), pan: clamp(a.pan ?? 0, -1, 1),
    prob: clamp(a.prob ?? 1, 0, 1), slide: Math.max(0, Number(a.slide)||0) };
}
function mergeObj(dst, src, allowed) {
  for (const [k,v] of Object.entries(src||{})) {
    if (!allowed.includes(k)) continue;
    if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object') Object.assign(dst[k], v);
    else dst[k] = v;
  }
}
const CLIP_KEYS = ['start','len','offset','gain','pitch','warp','origBpm','reverse','followChords','fadeIn','fadeOut','name','patternId','asset'];
const STRIP_KEYS = ['name','gain','pan','mute','solo','eq','filter','dist','comp','delay','reverb','sidechain','autotune'];

const OPS = {
  set_meta(p, a) {
    const m = p.meta;
    if (a.bpm != null) m.bpm = clamp(a.bpm, 20, 999);
    if (a.key != null) m.key = String(a.key).slice(0,2).toUpperCase().replace(/^([A-G])B$/, '$1b');
    if (a.scale != null && SCALES[a.scale]) m.scale = a.scale;
    if (Array.isArray(a.timesig) && a.timesig.length === 2) m.timesig = [clamp(a.timesig[0],1,16), clamp(a.timesig[1],1,32)];
    if (a.swing != null) m.swing = clamp(a.swing, 0, 0.8);
    if (a.a4 != null) m.a4 = clamp(a.a4, 400, 480);
    if (a.loopStart != null) m.loopStart = Math.max(0, Number(a.loopStart)||0);
    if (a.loopEnd != null) m.loopEnd = Math.max(1, Number(a.loopEnd)||16);
    if (a.name) p.name = String(a.name).slice(0,120);
    return { ok:true, meta: { bpm:m.bpm, key:m.key, scale:m.scale, timesig:m.timesig, swing:m.swing, a4:m.a4 } };
  },
  set_chords(p, a) {
    if (!Array.isArray(a.chords)) return { ok:false, error:'chords[] requerido: [{start,len,root:"A",type:"min"}]' };
    p.chords = a.chords.slice(0,256).map(c => ({ start: Math.max(0,Number(c.start)||0), len: Math.max(0.25,Number(c.len)||4),
      root: String(c.root||'A').slice(0,2), type: CHORD_TYPES[c.type] ? c.type : 'min' })).sort((x,y)=>x.start-y.start);
    return { ok:true, chords: p.chords.length };
  },
  /** v52: aplica una progresión (id de la DB o romanos ["I","V","vi","IV"]) a la tonalidad del proyecto. */
  apply_progression(p, a) {
    let keyPc = NOTE_NAMES.indexOf(p.meta.key) >= 0 ? NOTE_NAMES.indexOf(p.meta.key) : 0;
    let scale = String(p.meta.scale||'major').includes('min') ? 'minor' : 'major';
    const romanArr = Array.isArray(a.roman) ? a.roman
      : (MASTER_PROGRESSIONS.find(x=>x.id===a.id)?.roman || String(a.id||'').split(/[\s,>|-]+/).filter(Boolean));
    // modo implícito de la progresión: si difiere del proyecto, usa la tonalidad RELATIVA
    const first = String(romanArr[0]||'I').replace(/^[b#]/, '');
    const progMinor = /^[a-g]|^[iv]+(?![A-Z])/.test(first) && first[0] === first[0].toLowerCase();
    const projMinor = scale === 'minor';
    if (progMinor !== projMinor) {
      if (projMinor) { keyPc = (keyPc + 3) % 12; scale = 'major'; }   // Am → C
      else { keyPc = (keyPc + 9) % 12; scale = 'minor'; }             // C → Am
    }
    const bpc = Math.max(0.5, Math.min(8, Number(a.bars_per_chord)||1));
    const ex = expandProgression(romanArr, keyPc, scale, bpc, p.meta.timesig?.[0]||4);
    if (!ex.length) return { ok:false, error:'progresión no reconocida (id de la DB o roman:["i","VI","III","VII"])' };
    const reps = Math.max(1, Math.min(8, Number(a.repeat)||1));
    const span = ex[ex.length-1].start + ex[ex.length-1].len;
    p.chords = [];
    for (let r=0; r<reps; r++) for (const c of ex)
      p.chords.push({ start: c.start + r*span, len: c.len, root: c.root, type: c.type.startsWith('min')||c.type==='m_add9'||c.type==='m7b5' ? 'min' : (c.type==='dim'||c.type==='dim7') ? 'dim' : 'maj' });
    return { ok:true, applied: a.id || 'custom', chords: p.chords.length,
             roman: ex.map(c=>c.roman).join('–'), preview: ex.map(c=>c.root+(/min/.test(c.type)?'m':'')).join(' ') };
  },

  add_marker(p, a) { p.markers = p.markers||[]; p.markers.push({ t: Math.max(0,Number(a.t)||0), label: String(a.label||'marca').slice(0,60) }); p.markers.sort((x,y)=>x.t-y.t); return { ok:true }; },
  remove_marker(p, a) { p.markers = (p.markers||[]).filter(m => m.label !== a.label && m.t !== a.t); return { ok:true }; },

  add_instrument(p, a) {
    const type = ['synth','sampler','drums'].includes(a.type) ? a.type : 'synth';
    const ch = channelIndex(p, a.channel);
    const inst = { id: newUid('i'), name: String(a.name || (type+' nuevo')).slice(0,60), type,
      channel: ch >= 0 ? ch : 3, preset: (a.preset && typeof a.preset === 'object') ? a.preset : {} };
    if (type === 'sampler' && a.sample) inst.preset.sample = String(a.sample);
    if (type === 'drums' && !inst.preset.kit) inst.preset.kit = '808';
    p.instruments.push(inst);
    return { ok:true, instrumentId: inst.id };
  },
  update_instrument(p, a) {
    const inst = findInstrument(p, a.instrumentId || a.id); if (!inst) return { ok:false, error:'instrumento no encontrado' };
    if (a.name) inst.name = String(a.name).slice(0,60);
    const ch = channelIndex(p, a.channel); if (ch >= 0) inst.channel = ch;
    if (a.preset && typeof a.preset === 'object') Object.assign(inst.preset, a.preset);
    return { ok:true, instrumentId: inst.id };
  },
  remove_instrument(p, a) {
    const i = p.instruments.findIndex(x => x.id === (a.instrumentId||a.id) || x.name === (a.instrumentId||a.id));
    if (i < 0) return { ok:false, error:'instrumento no encontrado' };
    const [inst] = p.instruments.splice(i,1);
    for (const pat of p.patterns) delete (pat.notes||{})[inst.id];
    return { ok:true };
  },

  add_pattern(p, a) {
    const pat = { id: newUid('p'), name: String(a.name||('Patrón '+(p.patterns.length+1))).slice(0,60),
      bars: clamp(a.bars||4, 1, 64), color: a.color || '#7c5cf0', notes: {} };
    p.patterns.push(pat);
    return { ok:true, patternId: pat.id };
  },
  remove_pattern(p, a) {
    const i = p.patterns.findIndex(x => x.id === (a.patternId||a.id) || x.name === (a.patternId||a.id));
    if (i < 0) return { ok:false, error:'patrón no encontrado' };
    const [pat] = p.patterns.splice(i,1);
    for (const t of p.tracks) t.clips = (t.clips||[]).filter(c => c.patternId !== pat.id);
    return { ok:true };
  },
  set_steps(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const inst = findInstrument(p, a.instrumentId); if (!inst) return { ok:false, error:'instrumento no encontrado' };
    let steps = a.steps;
    const stepLen = a.stepLen || 0.25; // 16ths
    const pitch = a.pitch != null ? clamp(Math.round(a.pitch),0,127) : (DRUM_PITCHES[a.pad] ?? DRUM_PITCHES.kick);
    if (typeof steps === 'string') steps = steps.split('').map(ch => (ch === 'x' || ch === 'X' || ch === '1') ? 1 : 0);
    if (!Array.isArray(steps)) return { ok:false, error:'steps: string "x---x---…" o array' };
    pat.notes[inst.id] = pat.notes[inst.id] || [];
    if (a.replace !== false) pat.notes[inst.id] = pat.notes[inst.id].filter(n => n.pitch !== pitch);
    steps.forEach((v, i) => {
      const on = typeof v === 'object' ? true : !!v;
      if (!on) return;
      const vel = typeof v === 'object' ? clamp(v.vel ?? 0.85, 0.02, 1) : 0.85;
      pat.notes[inst.id].push(normNote({ start: i * stepLen, len: stepLen, pitch, vel }));
    });
    return { ok:true, count: pat.notes[inst.id].length, pad: pitch };
  },
  add_notes(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const inst = findInstrument(p, a.instrumentId); if (!inst) return { ok:false, error:'instrumento no encontrado' };
    if (!Array.isArray(a.notes) || !a.notes.length) return { ok:false, error:'notes[] requerido: [{start,len,pitch|name,vel?}]' };
    if (a.replace) pat.notes[inst.id] = [];
    const arr = (pat.notes[inst.id] = pat.notes[inst.id] || []);
    const ids = [];
    for (const n of a.notes.slice(0, 2000)) { const nn = normNote(n); arr.push(nn); ids.push(nn.id); }
    arr.sort((x,y) => x.start - y.start || x.pitch - y.pitch);
    return { ok:true, added: ids.length, ids: ids.slice(0,40) };
  },
  update_notes(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const inst = findInstrument(p, a.instrumentId); if (!inst) return { ok:false, error:'instrumento no encontrado' };
    const arr = pat.notes[inst.id] || [];
    const ids = a.ids ? new Set(a.ids) : null;
    let n = 0;
    for (const note of arr) {
      if (ids && !ids.has(note.id)) continue;
      if (a.where) {
        if (a.where.pitch != null && note.pitch !== a.where.pitch) continue;
        if (a.where.from != null && note.start < a.where.from) continue;
        if (a.where.to != null && note.start >= a.where.to) continue;
      }
      const s = a.set || {};
      if (s.start != null) note.start = Math.max(0, Number(s.start));
      if (s.dstart != null) note.start = Math.max(0, note.start + Number(s.dstart));
      if (s.len != null) note.len = Math.max(1/64, Number(s.len));
      if (s.pitch != null) note.pitch = clamp(Math.round(s.pitch), 0, 127);
      if (s.dpitch != null) note.pitch = clamp(note.pitch + Math.round(s.dpitch), 0, 127);
      if (s.vel != null) note.vel = clamp(s.vel, 0.02, 1);
      if (s.pan != null) note.pan = clamp(s.pan, -1, 1);
      if (s.prob != null) note.prob = clamp(s.prob, 0, 1);
      if (s.slide != null) note.slide = Math.max(0, Number(s.slide));
      n++;
    }
    return { ok:true, updated: n };
  },
  remove_notes(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const inst = findInstrument(p, a.instrumentId); if (!inst) return { ok:false, error:'instrumento no encontrado' };
    const arr = pat.notes[inst.id] || [];
    if (a.all) { pat.notes[inst.id] = []; return { ok:true, removed: arr.length }; }
    const ids = new Set(a.ids || []);
    const before = arr.length;
    pat.notes[inst.id] = arr.filter(n => !ids.has(n.id) &&
      !(a.where && (a.where.pitch == null || n.pitch === a.where.pitch) &&
        (a.where.from == null || n.start >= a.where.from) && (a.where.to == null || n.start < a.where.to) && (a.where.pitch != null || a.where.from != null || a.where.to != null)));
    return { ok:true, removed: before - pat.notes[inst.id].length };
  },
  quantize(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const grid = Number(a.grid) || 0.25;
    const strength = clamp(a.strength ?? 1, 0, 1);
    const swing = clamp(a.swing ?? 0, 0, 0.8);
    const instIds = a.instrumentId ? [findInstrument(p, a.instrumentId)?.id].filter(Boolean) : Object.keys(pat.notes||{});
    let n = 0;
    for (const iid of instIds) for (const note of pat.notes[iid]||[]) {
      let q = Math.round(note.start / grid) * grid;
      const idx = Math.round(q / grid);
      if (swing > 0 && idx % 2 === 1) q += grid * swing * 0.5;
      note.start = note.start + (q - note.start) * strength;
      n++;
    }
    return { ok:true, quantized: n };
  },
  humanize(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const r = rng(a.seed || Date.now());
    const timing = clamp(a.timing ?? 0.02, 0, 0.2), velAmt = clamp(a.velocity ?? 0.12, 0, 0.6);
    const instIds = a.instrumentId ? [findInstrument(p, a.instrumentId)?.id].filter(Boolean) : Object.keys(pat.notes||{});
    let n = 0;
    for (const iid of instIds) for (const note of pat.notes[iid]||[]) {
      note.start = Math.max(0, note.start + (r()-0.5) * 2 * timing);
      note.vel = clamp(note.vel + (r()-0.5) * 2 * velAmt, 0.05, 1);
      n++;
    }
    return { ok:true, humanized: n };
  },
  transpose(p, a) {
    const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
    const semis = Math.round(a.semitones || 0);
    const keyPc = noteNameToPc(p.meta.key), scale = p.meta.scale;
    const instIds = a.instrumentId ? [findInstrument(p, a.instrumentId)?.id].filter(Boolean) : Object.keys(pat.notes||{});
    let n = 0;
    for (const iid of instIds) {
      const inst = p.instruments.find(x=>x.id===iid);
      if (inst && inst.type === 'drums' && !a.includeDrums) continue;
      for (const note of pat.notes[iid]||[]) {
        note.pitch = clamp(note.pitch + semis, 0, 127);
        if (a.toScale) note.pitch = snapToScale(note.pitch, keyPc, scale);
        n++;
      }
    }
    return { ok:true, transposed: n };
  },
  generate(p, a) { return generateInto(p, a); },

  add_track(p, a) {
    const ch = channelIndex(p, a.channel);
    const t = { id: newUid('t'), name: String(a.name||('Pista '+(p.tracks.length+1))).slice(0,60),
      color: a.color || '#8B98AD', channel: ch >= 0 ? ch : Math.min(p.tracks.length, 9), clips: [] };
    p.tracks.push(t);
    return { ok:true, trackId: t.id };
  },
  update_track(p, a) {
    const t = findTrack(p, a.trackId || a.id); if (!t) return { ok:false, error:'pista no encontrada' };
    if (a.name) t.name = String(a.name).slice(0,60);
    if (a.color) t.color = String(a.color).slice(0,16);
    const ch = channelIndex(p, a.channel); if (ch >= 0) t.channel = ch;
    return { ok:true };
  },
  remove_track(p, a) {
    const i = p.tracks.findIndex(x => x.id === (a.trackId||a.id) || x.name === (a.trackId||a.id));
    if (i < 0) return { ok:false, error:'pista no encontrada' };
    p.tracks.splice(i,1);
    return { ok:true };
  },
  reorder_track(p, a) {
    const i = p.tracks.findIndex(x => x.id === (a.trackId||a.id));
    if (i < 0) return { ok:false, error:'pista no encontrada' };
    const [t] = p.tracks.splice(i,1);
    const to = clamp(a.to ?? p.tracks.length, 0, p.tracks.length);
    p.tracks.splice(to, 0, t);
    return { ok:true, index: to };
  },

  add_clip(p, a) {
    const t = findTrack(p, a.trackId); if (!t) return { ok:false, error:'pista no encontrada (trackId por id o nombre)' };
    const type = a.asset ? 'audio' : 'pattern';
    let len = Number(a.len) || 0;
    let patternId = null;
    if (type === 'pattern') {
      const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patternId requerido/no encontrado para clip de patrón' };
      patternId = pat.id;
      if (!len) len = pat.bars * p.meta.timesig[0];
    } else if (!len) len = 4;
    const clip = { id: newUid('c'), type, patternId, asset: a.asset ? String(a.asset) : null,
      start: Math.max(0, Number(a.start)||0), len, offset: Math.max(0, Number(a.offset)||0),
      gain: clamp(a.gain ?? 1, 0, 4), pitch: clamp(a.pitch ?? 0, -48, 48),
      warp: ['off','repitch','stretch','auto'].includes(a.warp) ? a.warp : (type==='audio' ? 'auto' : 'off'),
      origBpm: a.origBpm ? clamp(a.origBpm, 20, 999) : null,
      reverse: !!a.reverse, followChords: !!a.followChords,
      fadeIn: Math.max(0, Number(a.fadeIn)||0), fadeOut: Math.max(0, Number(a.fadeOut)||0),
      name: a.name ? String(a.name).slice(0,60) : null };
    t.clips.push(clip);
    t.clips.sort((x,y)=>x.start-y.start);
    return { ok:true, clipId: clip.id };
  },
  update_clip(p, a) {
    const f = findClip(p, a.clipId); if (!f) return { ok:false, error:'clip no encontrado' };
    mergeObj(f.clip, a.set || a, CLIP_KEYS);
    if (a.set?.start != null || a.start != null) f.clip.start = Math.max(0, Number(f.clip.start)||0);
    return { ok:true };
  },
  move_clip(p, a) {
    const f = findClip(p, a.clipId); if (!f) return { ok:false, error:'clip no encontrado' };
    if (a.start != null) f.clip.start = Math.max(0, Number(a.start));
    if (a.dstart != null) f.clip.start = Math.max(0, f.clip.start + Number(a.dstart));
    if (a.trackId && a.trackId !== f.track.id) {
      const dst = findTrack(p, a.trackId); if (!dst) return { ok:false, error:'pista destino no encontrada' };
      f.track.clips = f.track.clips.filter(c => c.id !== f.clip.id);
      dst.clips.push(f.clip); dst.clips.sort((x,y)=>x.start-y.start);
    }
    return { ok:true, start: f.clip.start };
  },
  split_clip(p, a) {
    const f = findClip(p, a.clipId); if (!f) return { ok:false, error:'clip no encontrado' };
    const at = Number(a.at);
    if (!(at > f.clip.start && at < f.clip.start + f.clip.len)) return { ok:false, error:'"at" (beat absoluto) debe caer dentro del clip' };
    const right = JSON.parse(JSON.stringify(f.clip));
    right.id = newUid('c');
    const leftLen = at - f.clip.start;
    right.start = at; right.len = f.clip.len - leftLen;
    right.offset = (f.clip.offset||0) + leftLen;
    right.fadeIn = 0; f.clip.fadeOut = 0;
    f.clip.len = leftLen;
    f.track.clips.push(right); f.track.clips.sort((x,y)=>x.start-y.start);
    return { ok:true, leftId: f.clip.id, rightId: right.id };
  },
  duplicate_clip(p, a) {
    const f = findClip(p, a.clipId); if (!f) return { ok:false, error:'clip no encontrado' };
    const c = JSON.parse(JSON.stringify(f.clip)); c.id = newUid('c');
    c.start = a.start != null ? Math.max(0,Number(a.start)) : f.clip.start + f.clip.len;
    f.track.clips.push(c); f.track.clips.sort((x,y)=>x.start-y.start);
    return { ok:true, clipId: c.id };
  },
  remove_clip(p, a) {
    for (const t of p.tracks) {
      const i = (t.clips||[]).findIndex(c => c.id === a.clipId);
      if (i >= 0) { t.clips.splice(i,1); return { ok:true }; }
    }
    return { ok:false, error:'clip no encontrado' };
  },

  set_channel(p, a) {
    const i = channelIndex(p, a.channel ?? a.index ?? a.id);
    if (i < 0) return { ok:false, error:'canal no encontrado (usa índice 0-9, id "ch0" o nombre)' };
    const ch = p.mixer.channels[i];
    mergeObj(ch, a.set || a, STRIP_KEYS);
    ch.gain = clamp(ch.gain, 0, 2); ch.pan = clamp(ch.pan, -1, 1);
    return { ok:true, channel: ch.id, name: ch.name };
  },
  set_master(p, a) {
    const m = p.mixer.master;
    mergeObj(m, a.set || a, ['gain','eq','comp','limiter']);
    m.gain = clamp(m.gain, 0, 2);
    return { ok:true };
  },
  set_automation(p, a) {
    if (!a.target) return { ok:false, error:'target requerido, p.ej. "ch0.gain", "ch3.filter.freq", "master.gain"' };
    p.automation = p.automation || [];
    let lane = p.automation.find(l => l.target === a.target);
    if (a.points === null) { p.automation = p.automation.filter(l => l.target !== a.target); return { ok:true, removed: a.target }; }
    if (!Array.isArray(a.points)) return { ok:false, error:'points[] requerido: [{t(beats), v}]' };
    const pts = a.points.slice(0,512).map(pt => ({ t: Math.max(0,Number(pt.t)||0), v: Number(pt.v)||0 })).sort((x,y)=>x.t-y.t);
    if (lane) lane.points = pts;
    else p.automation.push({ id: newUid('a'), target: String(a.target), points: pts });
    return { ok:true, target: a.target, points: pts.length };
  },
  arrange(p, a) {
    const from = Math.max(0, Number(a.fromBeat)||0), to = Math.max(from, Number(a.toBeat)||from);
    const span = to - from;
    if (a.op === 'duplicate_range') {
      const at = a.atBeat != null ? Math.max(0,Number(a.atBeat)) : to;
      for (const t of p.tracks) {
        const copies = [];
        for (const c of t.clips||[]) if (c.start >= from && c.start < to) {
          const d = JSON.parse(JSON.stringify(c)); d.id = newUid('c'); d.start = at + (c.start - from); copies.push(d);
        }
        t.clips.push(...copies); t.clips.sort((x,y)=>x.start-y.start);
      }
      return { ok:true, duplicated: span, at };
    }
    if (a.op === 'delete_range') {
      for (const t of p.tracks) {
        t.clips = (t.clips||[]).filter(c => !(c.start >= from && c.start < to));
        for (const c of t.clips) if (c.start >= to) c.start -= span;
      }
      return { ok:true, deleted: span };
    }
    if (a.op === 'insert_silence') {
      for (const t of p.tracks) for (const c of t.clips||[]) if (c.start >= from) c.start += span;
      return { ok:true, inserted: span };
    }
    return { ok:false, error:'op de arrange desconocida: duplicate_range | delete_range | insert_silence' };
  },
  rename(p, a) {
    if (a.patternId) { const x = findPattern(p, a.patternId); if (!x) return { ok:false, error:'patrón no encontrado' }; x.name = String(a.name||'').slice(0,60); return { ok:true }; }
    if (a.trackId) { const x = findTrack(p, a.trackId); if (!x) return { ok:false, error:'pista no encontrada' }; x.name = String(a.name||'').slice(0,60); return { ok:true }; }
    if (a.instrumentId) { const x = findInstrument(p, a.instrumentId); if (!x) return { ok:false, error:'instrumento no encontrado' }; x.name = String(a.name||'').slice(0,60); return { ok:true }; }
    p.name = String(a.name || p.name).slice(0,120);
    return { ok:true };
  },
  clear(p, a) {
    const scope = a.scope || 'notes';
    if (scope === 'notes') { for (const pat of p.patterns) pat.notes = {}; return { ok:true }; }
    if (scope === 'playlist') { for (const t of p.tracks) t.clips = []; return { ok:true }; }
    if (scope === 'automation') { p.automation = []; return { ok:true }; }
    if (scope === 'all') { for (const pat of p.patterns) pat.notes = {}; for (const t of p.tracks) t.clips = []; p.automation = []; return { ok:true }; }
    return { ok:false, error:'scope: notes | playlist | automation | all' };
  },
};
export const MUSIC_OP_NAMES = Object.keys(OPS);

export function applyMusicOps(p, ops) {
  const results = [];
  for (const op of ops || []) {
    const fn = OPS[op?.op];
    if (!fn) { results.push({ op: op?.op, ok:false, error:'op desconocida. Usa ops_help.' }); continue; }
    try { results.push({ op: op.op, ...(fn(p, op) || { ok:true }) }); }
    catch (e) { results.push({ op: op.op, ok:false, error:String(e.message||e).slice(0,160) }); }
  }
  return results;
}
/* ============================================================================
   COMPOSITOR ALGORÍTMICO — generadores conscientes de tonalidad y acordes.
   El agente (o la UI) pide: generate {patternId, instrumentId, kind, style?,
   bars?, seed?, density?, octave?, replace?}
   kind: drums | melody | bass | chords | arp
============================================================================ */
const DRUM_STYLES = {
  trap:      { kick:'x--x--x---x--x--', snare:'----x-------x---', hat:'xxxxxxxxxxxxxxxx', openhat:'------x-------x-', hatRolls:true },
  house:     { kick:'x---x---x---x---', snare:'----x-------x---', hat:'--x---x---x---x-', openhat:'--x---x---x---x-', clap:'----x-------x---' },
  techno:    { kick:'x---x---x---x---', snare:'--------x-------', hat:'-x-x-x-x-x-x-x-x', perc:'---x------x-----' },
  edm:       { kick:'x---x---x---x---', clap:'----x-------x---', hat:'-x-x-x-x-x-x-x-x', crash:'x---------------' },
  reggaeton: { kick:'x---x---x---x---', snare:'---x--x----x--x-', hat:'x-x-x-x-x-x-x-x-' },
  hiphop:    { kick:'x-----x---x-----', snare:'----x-------x---', hat:'x-x-x-x-x-x-x-x-' },
  lofi:      { kick:'x------x--x-----', snare:'----x-------x---', hat:'x-x-x-x-x-xxx-x-' },
  dnb:       { kick:'x---------x-----', snare:'----x-------x---', hat:'x-x-x-x-x-x-x-x-', ride:'x---x---x---x---' },
  pop:       { kick:'x-------x---x---', snare:'----x-------x---', hat:'x-x-x-x-x-x-x-x-', clap:'----x-------x---' },
  futurebass:{ kick:'x------x----x---', snare:'----x-------x---', hat:'xx-xx-xx-xx-xxxx', openhat:'--x-------x-----' },
  ballad:    { kick:'x-------x-------', snare:'----x-------x---', hat:'x---x---x---x---' },
};
const PROGRESSIONS = {
  minor: [ ['i','VI','III','VII'], ['i','iv','VII','III'], ['i','VII','VI','VII'], ['i','iv','v','i'], ['i','VI','VII','v'] ],
  major: [ ['I','V','vi','IV'], ['I','IV','V','IV'], ['vi','IV','I','V'], ['I','vi','ii','V'], ['I','iii','IV','V'] ],
};
const ROMAN = { i:0, ii:1, iii:2, iv:3, v:4, vi:5, vii:6 };
function romanToChord(sym, keyPc, scale) {
  const deg = ROMAN[sym.toLowerCase()] ?? 0;
  const pcs = scalePcs(keyPc, scale);
  const rootPc = pcs[deg % pcs.length];
  const third = pcs[(deg+2) % pcs.length], fifth = pcs[(deg+4) % pcs.length];
  const t3 = ((third - rootPc)+12)%12, t5 = ((fifth - rootPc)+12)%12;
  let type = 'min';
  if (t3 === 4) type = t5 === 8 ? 'aug' : 'maj';
  else if (t3 === 3) type = t5 === 6 ? 'dim' : 'min';
  return { root: NOTE_NAMES[rootPc], type };
}
function pickWeighted(r, items) {
  const total = items.reduce((s,x)=>s+x[1],0);
  let v = r()*total;
  for (const [it,w] of items) { v -= w; if (v <= 0) return it; }
  return items[items.length-1][0];
}
function generateInto(p, a) {
  const pat = findPattern(p, a.patternId); if (!pat) return { ok:false, error:'patrón no encontrado' };
  const inst = findInstrument(p, a.instrumentId); if (!inst) return { ok:false, error:'instrumento no encontrado' };
  const kind = a.kind || (inst.type === 'drums' ? 'drums' : 'melody');
  const r = rng(a.seed ?? Date.now());
  const bars = clamp(a.bars || pat.bars || 4, 1, 64);
  const beatsPerBar = p.meta.timesig[0];
  const totalBeats = bars * beatsPerBar;
  const keyPc = noteNameToPc(p.meta.key), scale = p.meta.scale;
  const density = clamp(a.density ?? 0.6, 0.05, 1);
  const notes = [];
  const chordFor = beat => {
    const c = chordAtBeat(p, beat + (a.atBeat||0));
    if (c) return { rootPc: noteNameToPc(c.root), type: c.type };
    // sin pista de acordes: progresión implícita por compás
    const bank = PROGRESSIONS[scale === 'major' || scale === 'lydian' || scale === 'mixolydian' ? 'major' : 'minor'];
    const prog = bank[Math.floor((a.seed ?? 7) % bank.length)];
    const sym = prog[Math.floor(beat/beatsPerBar) % prog.length];
    const ch = romanToChord(sym, keyPc, scale);
    return { rootPc: noteNameToPc(ch.root), type: ch.type };
  };

  if (kind === 'drums') {
    const style = DRUM_STYLES[a.style] || DRUM_STYLES[pickWeighted(r, [['trap',2],['house',2],['pop',2],['hiphop',1],['edm',1]])];
    for (const [pad, patStr] of Object.entries(style)) {
      if (pad === 'hatRolls') continue;
      const pitch = DRUM_PITCHES[pad] ?? DRUM_PITCHES.perc;
      for (let bar = 0; bar < bars; bar++) {
        for (let i = 0; i < 16; i++) {
          if (patStr[i % patStr.length] !== 'x') continue;
          if (r() > (0.85 + density*0.15)) continue;
          const vel = pad==='hat' ? 0.5 + 0.25*((i%4===0)?1:r()) : (i%8===0 ? 0.95 : 0.8+0.15*r());
          notes.push(normNote({ start: bar*beatsPerBar + i*0.25, len: 0.25, pitch, vel }));
        }
        // rolls de hats estilo trap al final del compás
        if (style.hatRolls && r() < 0.6) {
          const st = bar*beatsPerBar + (beatsPerBar - 1);
          const div = pickWeighted(r, [[8,2],[6,1],[12,1]]);
          for (let k = 0; k < div/2; k++) notes.push(normNote({ start: st + k*(1/(div/2))*0.5 + 0.5, len: 0.1, pitch: DRUM_PITCHES.hat, vel: 0.4 + 0.4*(k/(div/2)) }));
        }
      }
    }
  } else if (kind === 'chords') {
    const baseOct = clamp(a.octave ?? 4, 1, 7);
    const rhythm = a.style === 'stabs' ? [0, 1.5, 3] : a.style === 'pump' ? [0,1,2,3] : [0];
    for (let bar = 0; bar < bars; bar++) {
      const beat0 = bar * beatsPerBar;
      const { rootPc, type } = chordFor(beat0);
      const mids = chordMidis(rootPc, type, baseOct);
      if (r() < 0.35 && CHORD_TYPES[type+'7']) mids.push((baseOct+1)*12 + rootPc + CHORD_TYPES[type+'7'][3]);
      for (const rb of rhythm) {
        if (rb >= beatsPerBar) continue;
        const len = a.style === 'stabs' ? 0.5 : a.style === 'pump' ? 0.9 : beatsPerBar;
        mids.forEach((m, vi) => notes.push(normNote({ start: beat0 + rb, len, pitch: clamp(m,24,108), vel: 0.62 + 0.06*vi + 0.08*r() })));
      }
    }
  } else if (kind === 'bass') {
    const baseOct = clamp(a.octave ?? 2, 0, 4);
    for (let bar = 0; bar < bars; bar++) {
      const beat0 = bar * beatsPerBar;
      const { rootPc } = chordFor(beat0);
      const root = (baseOct+1)*12 + rootPc;
      const patStyle = a.style || pickWeighted(r, [['pulse',2],['offbeat',2],['walk',1],['long',1]]);
      if (patStyle === 'long') notes.push(normNote({ start: beat0, len: beatsPerBar, pitch: root, vel: 0.85 }));
      else if (patStyle === 'offbeat') { for (let b = 0; b < beatsPerBar; b++) notes.push(normNote({ start: beat0 + b + 0.5, len: 0.45, pitch: root, vel: 0.8 })); }
      else if (patStyle === 'walk') {
        const pcs = scalePcs(keyPc, scale);
        let cur = root;
        for (let b = 0; b < beatsPerBar; b++) {
          notes.push(normNote({ start: beat0 + b, len: 0.9, pitch: cur, vel: 0.82 }));
          const dir = r() < 0.5 ? 1 : -1;
          cur = snapToScale(clamp(cur + dir * pickWeighted(r,[[1,2],[2,2],[3,1]]), root-7, root+9), keyPc, scale);
        }
      } else { // pulse
        for (let i = 0; i < beatsPerBar*2; i++) {
          if (r() > density + 0.3) continue;
          const oct8 = (i%4===2 && r()<0.3) ? 12 : 0;
          notes.push(normNote({ start: beat0 + i*0.5, len: 0.42, pitch: root + oct8, vel: i%2===0 ? 0.88 : 0.7 }));
        }
      }
    }
  } else if (kind === 'arp') {
    const baseOct = clamp(a.octave ?? 4, 1, 7);
    const div = a.style === 'fast' ? 0.25 : 0.5;
    const mode = pickWeighted(r, [['up',2],['updown',2],['random',1]]);
    for (let bar = 0; bar < bars; bar++) {
      const beat0 = bar * beatsPerBar;
      const { rootPc, type } = chordFor(beat0);
      const mids = chordMidis(rootPc, type, baseOct).concat(chordMidis(rootPc, type, baseOct+1).slice(0,1));
      let seq = mids.slice();
      if (mode === 'updown') seq = mids.concat(mids.slice(1,-1).reverse());
      for (let i = 0; i*div < beatsPerBar; i++) {
        const m = mode === 'random' ? mids[Math.floor(r()*mids.length)] : seq[i % seq.length];
        notes.push(normNote({ start: beat0 + i*div, len: div*0.9, pitch: clamp(m,24,108), vel: 0.6 + 0.2*r() }));
      }
    }
  } else { // melody
    const baseOct = clamp(a.octave ?? 4, 1, 7);
    const pcs = scalePcs(keyPc, scale);
    let cur = (baseOct+1)*12 + keyPc + (r()<0.5?0:7);
    const motifRhythm = [];
    { // motivo rítmico de 1 compás, reutilizado con variaciones (así suena musical)
      let t = 0;
      while (t < beatsPerBar) {
        const d = pickWeighted(r, [[0.5, 4],[0.25, density>0.6?3:1],[1, 2],[1.5, 1]]);
        if (t + d > beatsPerBar) break;
        motifRhythm.push([t, d]);
        t += d + (r() < (1-density)*0.5 ? 0.5 : 0);
      }
    }
    for (let bar = 0; bar < bars; bar++) {
      const beat0 = bar * beatsPerBar;
      const { rootPc, type } = chordFor(beat0);
      const chordSet = chordMidis(rootPc, type, baseOct).map(m => ((m%12)+12)%12);
      const vary = bar > 0 && r() < 0.4;
      for (const [t, d] of motifRhythm) {
        if (vary && r() < 0.25) continue;
        const strong = (t % 1) === 0;
        let target;
        if (strong && r() < 0.7) { // nota del acorde en tiempos fuertes
          const pc = chordSet[Math.floor(r()*chordSet.length)];
          target = cur + (((pc - cur) % 12) + 12) % 12; if (target - cur > 6) target -= 12;
        } else {
          const step = pickWeighted(r, [[1,4],[2,3],[-1,4],[-2,3],[4,1],[-4,1],[0,1]]);
          target = cur + step;
        }
        target = snapToScale(clamp(target, (baseOct)*12+12, (baseOct+2)*12+16), keyPc, scale);
        cur = target;
        notes.push(normNote({ start: beat0 + t, len: Math.min(d*0.95, 2), pitch: cur, vel: strong ? 0.8+0.12*r() : 0.6+0.15*r() }));
      }
      if (bar % 4 === 3) cur = (baseOct+1)*12 + keyPc + (r()<0.6?0:7); // resolver
    }
  }
  if (a.replace !== false) pat.notes[inst.id] = [];
  pat.notes[inst.id] = (pat.notes[inst.id]||[]).concat(notes).sort((x,y)=>x.start-y.start||x.pitch-y.pitch);
  if (bars > pat.bars) pat.bars = bars;
  return { ok:true, kind, generated: notes.length, patternId: pat.id, instrumentId: inst.id };
}

/* ============================================================================
   DESCRIBE — resumen legible para el agente
============================================================================ */
function db(g) { return g <= 0.0001 ? '-inf' : (20*Math.log10(g)).toFixed(1); }
export function describeMusicProject(p) {
  const L = [];
  const m = p.meta;
  L.push(`Proyecto "${p.name}" (id ${p.id}, rev ${p.rev}) — ${m.bpm} BPM, ${m.timesig[0]}/${m.timesig[1]}, ${m.key} ${m.scale}, swing ${Math.round((m.swing||0)*100)}%, A4=${m.a4}Hz, loop ${m.loopStart}→${m.loopEnd} beats.`);
  if ((p.chords||[]).length) L.push('Acordes: ' + p.chords.map(c=>`${c.root}${c.type}@${c.start}(${c.len})`).join(' · '));
  L.push(`Instrumentos (${p.instruments.length}):`);
  for (const i of p.instruments) L.push(`  ${i.id} "${i.name}" [${i.type}] → canal ${i.channel} (${p.mixer.channels[i.channel]?.name||'?'})${i.type==='sampler'&&i.preset?.sample?` sample=${i.preset.sample}`:''}${i.type==='drums'?` kit=${i.preset?.kit||'808'}`:''}`);
  L.push(`Patrones (${p.patterns.length}):`);
  for (const pat of p.patterns) {
    const per = Object.entries(pat.notes||{}).map(([iid, arr]) => {
      const inst = p.instruments.find(x=>x.id===iid);
      if (!arr.length) return null;
      const lo = Math.min(...arr.map(n=>n.pitch)), hi = Math.max(...arr.map(n=>n.pitch));
      return `${inst?inst.name:iid}: ${arr.length} notas [${midiToName(lo)}–${midiToName(hi)}]`;
    }).filter(Boolean);
    L.push(`  ${pat.id} "${pat.name}" (${pat.bars} compases) ${per.length? '— '+per.join(' · ') : '— vacío'}`);
  }
  L.push(`Playlist (${p.tracks.length} pistas):`);
  for (const t of p.tracks) {
    const clips = (t.clips||[]).map(c => c.type==='pattern'
      ? `[${c.id} pat:${(findPattern(p,c.patternId)||{}).name||c.patternId} @${c.start}+${c.len}]`
      : `[${c.id} audio:${String(c.asset||'').split('/').pop()} @${c.start}+${c.len}${c.warp && c.warp!=='off'?' warp:'+c.warp:''}${c.pitch?' pitch:'+c.pitch:''}${c.followChords?' sigue-acordes':''}]`).join(' ');
    L.push(`  ${t.id} "${t.name}" → canal ${t.channel}: ${clips || '(vacía)'}`);
  }
  const chs = p.mixer.channels.map((c,i) => {
    const fx = [c.eq?.on&&'EQ', c.filter?.on&&'FLT', c.dist?.on&&'DIST', c.comp?.on&&'COMP', c.delay?.on&&'DLY', c.reverb?.on&&'RVB', c.sidechain?.on&&('SC←'+c.sidechain.source), c.autotune?.on&&'TUNE'].filter(Boolean).join('+');
    return `${i}:"${c.name}" ${db(c.gain)}dB pan${c.pan>0?'R':c.pan<0?'L':'C'}${Math.abs(Math.round(c.pan*100))||''}${c.mute?' MUTE':''}${c.solo?' SOLO':''}${fx?' ['+fx+']':''}`;
  });
  L.push('Mixer: ' + chs.join(' · '));
  const ms = p.mixer.master;
  L.push(`Master: ${db(ms.gain)}dB${ms.limiter?.on?` limiter@${ms.limiter.ceiling}dB`:''}${ms.comp?.on?' +glue':''}${ms.eq?.on?' +EQ':''}`);
  if ((p.automation||[]).length) L.push('Automatizaciones: ' + p.automation.map(l=>`${l.target}(${l.points.length}pts)`).join(' · '));
  if ((p.markers||[]).length) L.push('Marcadores: ' + p.markers.map(mk=>`${mk.label}@${mk.t}`).join(' · '));
  if (m.analysis) L.push('Análisis UI (niveles por canal, dB): ' + JSON.stringify(m.analysis).slice(0, 400));
  return L.join('\n');
}

/* ---------------- proyectos: persistencia GitHub ---------------- */
function projectPath(id) { return `${PROJECTS_DIR}/${safeId(id)}.json`; }
export async function loadMusicProject(repo, branch, token, id) {
  return readJson(repo, branch, projectPath(id), token, null);
}
async function saveMusicProject(repo, branch, token, p, note, by = '') {
  p.rev = (p.rev || 0) + 1;
  p.updatedAt = new Date().toISOString();
  p.log = (p.log || []).slice(-299);
  p.log.push({ rev: p.rev, at: p.updatedAt, by: String(by || '').slice(0, 40), note: String(note||'').slice(0,140) });
  await ghWriteText(repo, branch, projectPath(p.id), JSON.stringify(p), `music-studio: ${p.name} rev${p.rev} — ${note||''}`.slice(0,100), token);
  if (LDIR) {                                  // 🕘 instantánea local de la revisión
    try {
      const rd = `${PROJECTS_DIR}/${safeId(p.id)}.revs`;
      lwrite(`${rd}/${p.rev}.json`, Buffer.from(JSON.stringify(p)));
      const revs = fs.readdirSync(lpath(rd)).map((f) => Number(f.replace('.json',''))).filter(Number.isFinite).sort((a,b)=>a-b);
      for (const r of revs.slice(0, Math.max(0, revs.length - 80))) { try { fs.unlinkSync(lpath(`${rd}/${r}.json`)); } catch {} }
    } catch (e) { console.error('[music snapshot]', e.message); }
  }
  return p;
}
export async function listMusicProjects(repo, branch, token) {
  const entries = await ghList(repo, branch, PROJECTS_DIR, token);
  const out = [];
  for (const e of entries) {
    if (e.type !== 'file' || !/\.json$/i.test(e.name)) continue;
    try {
      const p = await readJson(repo, branch, `${PROJECTS_DIR}/${e.name}`, token, null);
      if (p) out.push({ id:p.id, name:p.name, rev:p.rev, updatedAt:p.updatedAt, bpm:p.meta?.bpm, key:(p.meta?.key||'')+' '+(p.meta?.scale||''), patterns:(p.patterns||[]).length, tracks:(p.tracks||[]).length });
    } catch {}
  }
  return out.sort((a,b) => String(b.updatedAt||'').localeCompare(String(a.updatedAt||'')));
}

/* ---------------- plantillas de proyecto ---------------- */
export const MUSIC_TEMPLATES = {
  vacio:      { name:'Vacío', bpm:120, key:'A', scale:'minor' },
  trap:       { name:'Trap', bpm:140, key:'C#', scale:'minor', style:'trap' },
  house:      { name:'House', bpm:124, key:'A', scale:'minor', style:'house' },
  edm:        { name:'EDM Drop', bpm:128, key:'F', scale:'minor', style:'edm' },
  reggaeton:  { name:'Reggaetón', bpm:95, key:'D', scale:'minor', style:'reggaeton' },
  lofi:       { name:'Lo-Fi Chill', bpm:82, key:'D', scale:'dorian', style:'lofi' },
  futurebass: { name:'Future Bass', bpm:150, key:'G', scale:'major', style:'futurebass' },
  pop:        { name:'Pop', bpm:100, key:'C', scale:'major', style:'pop' },
  hiphop:     { name:'Hip-Hop Boom Bap', bpm:90, key:'F#', scale:'minor', style:'hiphop' },
  dnb:        { name:'Drum & Bass', bpm:174, key:'E', scale:'minor', style:'dnb' },
  cinematic:  { name:'Banda sonora', bpm:80, key:'D', scale:'minor', style:'ballad' },
  ballad:     { name:'Balada', bpm:72, key:'G', scale:'major', style:'ballad' },
};
function buildMusicTemplate(kind, name) {
  const t = MUSIC_TEMPLATES[kind] || MUSIC_TEMPLATES.vacio;
  const p = defaultProject({ name: name || t.name, bpm: t.bpm, key: t.key, scale: t.scale });
  if (t.style) {
    const pat = p.patterns[0];
    const drums = p.instruments.find(i=>i.type==='drums');
    const bass = p.instruments.find(i=>i.name==='Bajo Sub');
    const keys = p.instruments.find(i=>i.name==='Teclas Soft');
    const seed = 12345;
    // progresión de acordes por defecto (4 compases)
    const keyPc = noteNameToPc(t.key);
    const bank = PROGRESSIONS[['major','lydian','mixolydian'].includes(t.scale)?'major':'minor'];
    const prog = bank[0];
    p.chords = prog.map((sym, i) => { const c = romanToChord(sym, keyPc, p.meta.scale); return { start: i*p.meta.timesig[0], len: p.meta.timesig[0], root: c.root, type: c.type }; });
    if (drums) generateInto(p, { patternId: pat.id, instrumentId: drums.id, kind:'drums', style: t.style, bars: 4, seed });
    if (bass) generateInto(p, { patternId: pat.id, instrumentId: bass.id, kind:'bass', bars: 4, seed, style:'pulse' });
    if (keys) generateInto(p, { patternId: pat.id, instrumentId: keys.id, kind:'chords', bars: 4, seed });
    const dTrack = p.tracks[0];
    const len = 4 * p.meta.timesig[0];
    if (dTrack) dTrack.clips.push({ id:newUid('c'), type:'pattern', patternId: pat.id, asset:null, start:0, len, offset:0, gain:1, pitch:0, warp:'off', origBpm:null, reverse:false, followChords:false, fadeIn:0, fadeOut:0, name:null });
    p.meta.loopEnd = len;
  }
  return p;
}
/* ============================================================================
   PROVEEDORES DE AUDIO IA + BÚSQUEDA DE SAMPLES — registro data-driven
   key: user_keys[<alias>] (panel 🧠/🔌) → env → null. (patrón image-studio)
============================================================================ */
function keyFor(userKeys, aliases, envs) {
  for (const a of aliases||[]) { const v = userKeys?.[a]; if (v) return String(v).split(/[\n,;]+/)[0].trim(); }
  for (const e of envs||[]) { if (process.env[e]) return String(process.env[e]).split(/[\n,;]+/)[0].trim(); }
  return null;
}
export const AUDIO_PROVIDERS = [
  /* v185 · Bytgon API Router: música completa (Lyria 3) con la misma key que el chat; se cobra por canción. Beta: el modelo responde por
     chat/completions con salida de audio (modalities text+audio). */
  { id:'bytgon_router', name:'Bytgon API Router · Lyria 3 (canciones)', icon:'🔀', caps:['music','sample'], beta:true,
    models:['lyria-3-pro-preview','lyria-3-clip-preview'], aliases:['bytgon_router','bytgon_router_key','bytgon_router_api_key','bytgon-router','BYTGON_ROUTER_API_KEY'], envs:['BYTGON_ROUTER_API_KEY'],
    key_url:'https://api.bytgon.com/panel#keys', note:'Canciones completas (Lyria 3 Pro, hasta ~3 min) y clips cortos (Lyria 3 Clip) con la key del router. Beta.' },
  { id:'replicate', name:'Replicate · MusicGen + Demucs', icon:'🔁', caps:['music','sample','melody','stems'],
    models:['meta/musicgen','ryan5453/demucs'], aliases:['replicate','REPLICATE_API_TOKEN','replicate_api_token'], envs:['REPLICATE_API_TOKEN'],
    key_url:'https://replicate.com/account/api-tokens', note:'Texto→música (MusicGen, admite melodía guía tarareada) y separación de stems (Demucs).' },
  { id:'fal', name:'fal.ai · Stable Audio', icon:'⚡', caps:['music','sample'],
    models:['fal-ai/stable-audio'], aliases:['fal','FAL_KEY','fal_key'], envs:['FAL_KEY'],
    key_url:'https://fal.ai/dashboard/keys', note:'Stable Audio: texto→audio rápido (loops, FX, música).' },
  { id:'stability', name:'Stability · Stable Audio 2', icon:'🎛️', caps:['music','sample'],
    models:['stable-audio-2'], aliases:['stability','STABILITY_API_KEY','stability_api_key'], envs:['STABILITY_API_KEY'],
    key_url:'https://platform.stability.ai/account/keys', note:'Stable Audio 2.0: hasta 3 min, gran calidad.' },
  { id:'huggingface', name:'Hugging Face · MusicGen', icon:'🤗', caps:['music','sample'],
    models:['facebook/musicgen-small'], aliases:['huggingface','hf','HF_TOKEN','hf_token'], envs:['HF_TOKEN','HUGGINGFACE_API_KEY'],
    key_url:'https://huggingface.co/settings/tokens', note:'MusicGen small vía Inference API (gratis con límites).' },
  { id:'elevenlabs', name:'ElevenLabs · SFX', icon:'🔊', caps:['sample','sfx'],
    models:['sound-generation'], aliases:['elevenlabs','ELEVENLABS_API_KEY','XI_API_KEY','xi_api_key'], envs:['ELEVENLABS_API_KEY','XI_API_KEY'],
    key_url:'https://elevenlabs.io/app/settings/api-keys', note:'Efectos de sonido y texturas por texto (hasta 22s).' },
  { id:'freesound', name:'Freesound (búsqueda CC)', icon:'🔎', caps:['search'],
    aliases:['freesound','FREESOUND_API_KEY','freesound_api_key'], envs:['FREESOUND_API_KEY'],
    key_url:'https://freesound.org/apiv2/apply/', note:'Cientos de miles de samples Creative Commons con preview.' },
  { id:'jamendo', name:'Jamendo (música CC)', icon:'🎵', caps:['search'],
    aliases:['jamendo','JAMENDO_CLIENT_ID','jamendo_client_id'], envs:['JAMENDO_CLIENT_ID'],
    key_url:'https://devportal.jamendo.com/', note:'Música completa Creative Commons.' },
  { id:'archive', name:'Archive.org (dominio público)', icon:'🏛️', free:true, caps:['search'],
    note:'Audio libre de archive.org, sin key.' },
  { id:'looperman', name:'Looperman (navegar + importar)', icon:'🌀', free:true, caps:['browse'],
    key_url:'https://www.looperman.com/loops',
    note:'Sin API pública: navega la web, copia la URL del loop descargado o su enlace directo y usa "Importar por URL".' },
];
function providerKey(p, userKeys) { return p.free ? 'free' : keyFor(userKeys, p.aliases, p.envs); }
function routerBaseUrl() { return String(process.env.BYTGON_ROUTER_BASE_URL || 'https://api.bytgon.com/v1').replace(/\/+$/, ''); }   /* v185 */
export function musicProvidersStatus(userKeys) {
  return AUDIO_PROVIDERS.map(p => ({ id:p.id, name:p.name, icon:p.icon||'🎚️', caps:p.caps, models:p.models||[],
    free:!!p.free, has_key: !!providerKey(p, userKeys), key_url:p.key_url||null, note:p.note||'' }));
}
export async function musicProviderTest(repo, branch, token, { provider, api_key, user_keys }) {
  const p = AUDIO_PROVIDERS.find(x => x.id === String(provider||'').toLowerCase());
  if (!p) throw new Error('Proveedor desconocido: ' + provider);
  if (p.free) return { ok:true, provider:p.id, note:'Gratis, siempre disponible.' };
  const key = api_key || providerKey(p, user_keys||{});
  if (!key) return { ok:false, provider:p.id, error:'Sin key. Consíguela en ' + (p.key_url||'su web') };
  try {
    if (p.id === 'bytgon_router') { const r = await fetch(routerBaseUrl() + '/me', { headers:{ Authorization:'Bearer '+key, 'x-bytgon-source':'bytgon-superagent' } }); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'replicate') { const r = await fetch('https://api.replicate.com/v1/account', { headers:{ Authorization:'Bearer '+key } }); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'fal') { const r = await fetch('https://fal.run/fal-ai/any-llm/models', { headers:{ Authorization:'Key '+key } }); if (r.status === 401 || r.status === 403) throw new Error('HTTP '+r.status); }
    else if (p.id === 'stability') { const r = await fetch('https://api.stability.ai/v1/user/account', { headers:{ Authorization:'Bearer '+key } }); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'huggingface') { const r = await fetch('https://huggingface.co/api/whoami-v2', { headers:{ Authorization:'Bearer '+key } }); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'elevenlabs') { const r = await fetch('https://api.elevenlabs.io/v1/user', { headers:{ 'xi-api-key': key } }); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'freesound') { const r = await fetch('https://freesound.org/apiv2/search/text/?query=kick&page_size=1&token='+encodeURIComponent(key)); if (!r.ok) throw new Error('HTTP '+r.status); }
    else if (p.id === 'jamendo') { const r = await fetch('https://api.jamendo.com/v3.0/tracks/?client_id='+encodeURIComponent(key)+'&format=json&limit=1'); const j = await r.json().catch(()=>({})); if (j?.headers?.status === 'failed') throw new Error(j.headers.error_message||'client_id inválido'); }
    else return { ok:true, provider:p.id, note:'Key guardada (se validará al primer uso).' };
    return { ok:true, provider:p.id };
  } catch (e) { return { ok:false, provider:p.id, error:'Key inválida o sin acceso: '+String(e.message||e).slice(0,120), key_url:p.key_url }; }
}

/* ---------------- replicate runner (mirror image-studio) ---------------- */
async function replicateRun(slug, input, key, { pollMax = 110 } = {}) {
  const r = await fetch(`https://api.replicate.com/v1/models/${slug}/predictions`, {
    method:'POST', headers:{ 'Authorization':'Bearer '+key, 'Content-Type':'application/json', 'Prefer':'wait=60' },
    body: JSON.stringify({ input }) });
  let data = await r.json().catch(()=>({}));
  if (!r.ok && r.status !== 201) throw new Error(data?.detail || data?.title || `replicate ${r.status}`);
  for (let i=0; i<pollMax && data.status && !['succeeded','failed','canceled'].includes(data.status); i++) {
    await new Promise(s=>setTimeout(s, 2000));
    const pr = await fetch(`https://api.replicate.com/v1/predictions/${data.id}`, { headers:{ 'Authorization':'Bearer '+key } });
    data = await pr.json().catch(()=>data);
  }
  if (data.status === 'failed') throw new Error('replicate: ' + (data.error || 'failed'));
  if (data.status && data.status !== 'succeeded') throw new Error('replicate: timeout (' + data.status + ')');
  return data.output;
}
async function outputToAudio(out) {
  if (Array.isArray(out)) out = out[0];
  if (out && typeof out === 'object' && out.audio) out = out.audio;
  if (typeof out === 'string' && out.startsWith('http')) return fetchAudioAsDataUrl(out);
  if (typeof out === 'string' && out.startsWith('data:')) return out;
  throw new Error('salida de audio no reconocida');
}

/* ---------------- generación IA de audio (con fallback) ---------------- */
export async function generateAudio(repo, branch, token, args) {
  const userKeys = args.user_keys || {};
  const prompt = String(args.prompt||'').trim();
  if (!prompt) throw new Error('prompt requerido');
  const duration = clamp(args.duration || 8, 1, 180);
  const kind = String(args.kind||'sample'); // sample | music | sfx | melody
  let melodyDataUrl = null;
  if (args.melody) { const m = await resolveAudio(repo, branch, token, args.melody); melodyDataUrl = toDataUrl(m.buf, m.mime); }
  const tried = [];
  const wanted = String(args.provider||'').toLowerCase();
  /* v185 · música completa: primero el router (Lyria 3, canciones) si hay key; samples/loops: Replicate primero y el router como alternativa */
  let chain = melodyDataUrl ? ['replicate'] : (kind === 'sfx' ? ['elevenlabs','fal','stability','replicate','huggingface'] : kind === 'music' ? ['bytgon_router','replicate','fal','stability','huggingface','elevenlabs'] : ['replicate','bytgon_router','fal','stability','huggingface','elevenlabs']);
  if (wanted) chain = [wanted, ...chain.filter(c=>c!==wanted)];
  for (const id of chain) {
    const p = AUDIO_PROVIDERS.find(x=>x.id===id); if (!p) continue;
    const key = providerKey(p, userKeys);
    if (!key || key === 'free') { tried.push({ provider:id, skipped:'sin key' }); continue; }
    try {
      let dataUrl = null;
      if (id === 'bytgon_router') {
        /* v185 · Lyria por el router: chat/completions con salida de audio; el audio vuelve en choices[0].message.audio.data (base64) */
        const model = (args.model && /lyria|music/i.test(String(args.model))) ? String(args.model) : (duration > 35 ? 'lyria-3-pro-preview' : 'lyria-3-clip-preview');
        const text = prompt + (duration ? ` (duración aproximada: ${Math.round(duration)} segundos)` : '');
        const r = await fetch(routerBaseUrl() + '/chat/completions', {
          method:'POST', headers:{ 'Authorization':'Bearer '+key, 'Content-Type':'application/json', 'x-bytgon-source':'bytgon-superagent' },
          body: JSON.stringify({ model, messages:[{ role:'user', content: text }], modalities:['text','audio'], audio:{ format:'mp3' } }) });
        const data = await r.json().catch(()=>({}));
        if (!r.ok) throw new Error(data?.error?.message || `router ${r.status}`);
        const msg = data?.choices?.[0]?.message || {};
        const a = msg.audio || null;
        const b64 = (a && (a.data || a.b64_json)) || msg.audio_data || null;
        if (b64) dataUrl = 'data:audio/' + String((a && a.format) || 'mp3').toLowerCase().replace(/^mp3$/, 'mpeg') + ';base64,' + String(b64).replace(/\s+/g, '');
        else { const u = (a && a.url) || data?.data?.[0]?.url || (data?.bytgon?.media?.[0]?.url) || null; if (!u) throw new Error('router: la respuesta no trae audio'); dataUrl = await fetchAudioAsDataUrl(u + (u.includes('/v1/media/') ? (u.includes('?') ? '&' : '?') + 'key=' + encodeURIComponent(key) : '')); }
      } else if (id === 'replicate') {
        const input = { prompt, duration: Math.round(clamp(duration,1,30)), output_format:'mp3',
          model_version: melodyDataUrl ? 'stereo-melody-large' : (args.model && /melody/.test(args.model) ? 'stereo-melody-large' : 'stereo-large'),
          normalization_strategy:'peak' };
        if (melodyDataUrl) input.input_audio = melodyDataUrl;
        dataUrl = await outputToAudio(await replicateRun('meta/musicgen', input, key));
      } else if (id === 'fal') {
        const r = await fetch('https://fal.run/fal-ai/stable-audio', {
          method:'POST', headers:{ 'Authorization':'Key '+key, 'Content-Type':'application/json' },
          body: JSON.stringify({ prompt, seconds_total: Math.round(clamp(duration,1,47)), steps: 100 }) });
        const data = await r.json().catch(()=>({}));
        if (!r.ok) throw new Error(data?.detail?.[0]?.msg || data?.detail || `fal ${r.status}`);
        const u = data.audio_file?.url || data.audio?.url;
        if (!u) throw new Error('fal: sin audio');
        dataUrl = await fetchAudioAsDataUrl(u);
      } else if (id === 'stability') {
        const form = new FormData();
        form.set('prompt', prompt);
        form.set('duration', String(Math.round(clamp(duration,1,180))));
        form.set('output_format', 'mp3');
        const r = await fetch('https://api.stability.ai/v2beta/audio/stable-audio-2/text-to-audio', {
          method:'POST', headers:{ 'Authorization':'Bearer '+key, 'Accept':'audio/*' }, body: form });
        if (!r.ok) { const t = await r.text(); throw new Error(`stability ${r.status}: ${t.slice(0,140)}`); }
        dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), (r.headers.get('content-type')||'audio/mpeg').split(';')[0]);
      } else if (id === 'huggingface') {
        const r = await fetch('https://api-inference.huggingface.co/models/facebook/musicgen-small', {
          method:'POST', headers:{ 'Authorization':'Bearer '+key, 'Content-Type':'application/json' },
          body: JSON.stringify({ inputs: prompt }) });
        if (!r.ok) { const t = await r.text(); throw new Error(`hf ${r.status}: ${t.slice(0,140)}`); }
        dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), (r.headers.get('content-type')||'audio/flac').split(';')[0]);
      } else if (id === 'elevenlabs') {
        const r = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
          method:'POST', headers:{ 'xi-api-key': key, 'Content-Type':'application/json' },
          body: JSON.stringify({ text: prompt, duration_seconds: clamp(duration, 0.5, 22), prompt_influence: 0.3 }) });
        if (!r.ok) { const t = await r.text(); throw new Error(`elevenlabs ${r.status}: ${t.slice(0,140)}`); }
        dataUrl = toDataUrl(Buffer.from(await r.arrayBuffer()), 'audio/mpeg');
      }
      if (!dataUrl) continue;
      tried.push({ provider:id, ok:true });
      const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'audio/mpeg';
      const buf = Buffer.from(dataUrl.split(',',2)[1], 'base64');
      let saved = null;
      if (args.save_to !== false) saved = await saveToLibrary(repo, branch, token, { buf, mime }, typeof args.save_to === 'string' ? args.save_to : null, 'music-studio IA: ' + prompt.slice(0,60));
      return { ok:true, provider:id, kind, duration, prompt, mime, data_url: dataUrl, ...(saved||{}), tried };
    } catch (e) { tried.push({ provider:id, error: String(e.message||e).slice(0,200) }); }
  }
  const err = new Error(melodyDataUrl
    ? 'Melodía→música necesita Replicate (MusicGen melody). Añade REPLICATE_API_TOKEN.'
    : 'No hay proveedor de audio IA disponible. Añade la key del Bytgon API Router (Lyria 3, canciones) o una de Replicate, fal, Stability, Hugging Face o ElevenLabs (panel 🔌 Conexiones del Music Studio o env de Vercel).');
  err.tried = tried; throw err;
}

/* ---------------- separación de stems (Demucs) ---------------- */
export async function splitStems(repo, branch, token, args) {
  const userKeys = args.user_keys || {};
  const p = AUDIO_PROVIDERS.find(x=>x.id==='replicate');
  const key = providerKey(p, userKeys);
  if (!key) { const e = new Error('Separación de stems necesita REPLICATE_API_TOKEN (Demucs).'); e.tried=[{provider:'replicate',skipped:'sin key'}]; throw e; }
  const audio = await resolveAudio(repo, branch, token, args.audio);
  const out = await replicateRun('ryan5453/demucs', {
    audio: toDataUrl(audio.buf, audio.mime),
    stem: args.stems === 'vocals' ? 'vocals' : 'none',
    output_format: 'mp3',
  }, key, { pollMax: 140 });
  const stems = {};
  const base = safeRepoPath(typeof args.save_to === 'string' ? args.save_to : `music/samples/stems_${Date.now().toString(36)}`).replace(/\.(wav|mp3|ogg|m4a|flac|webm)$/i,'');
  const entries = (out && typeof out === 'object' && !Array.isArray(out)) ? Object.entries(out) : [['audio', out]];
  for (const [nameRaw, val] of entries) {
    if (!val) continue;
    const name = String(nameRaw).toLowerCase();
    try {
      const dataUrl = await outputToAudio(val);
      const mime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'audio/mpeg';
      const buf = Buffer.from(dataUrl.split(',',2)[1], 'base64');
      const saved = await saveToLibrary(repo, branch, token, { buf, mime }, `${base}_${name}.${extOfAudioMime(mime)}`, 'music-studio: stem '+name);
      stems[name] = saved;
    } catch (e) { stems[name] = { error: String(e.message||e).slice(0,120) }; }
  }
  if (!Object.keys(stems).length) throw new Error('Demucs no devolvió stems');
  return { ok:true, provider:'replicate', stems };
}

/* ---------------- búsqueda de samples de uso libre ---------------- */
export async function searchSamples(repo, branch, token, args) {
  const userKeys = args.user_keys || {};
  const q = String(args.query||'').trim();
  if (!q) throw new Error('query requerida');
  const page = clamp(args.page || 1, 1, 40);
  const maxDur = clamp(args.max_duration || 120, 1, 900);
  const wanted = String(args.provider||'').toLowerCase();
  const results = [];
  const errors = [];
  const want = id => !wanted || wanted === id;

  if (want('freesound')) {
    const key = keyFor(userKeys, ['freesound','FREESOUND_API_KEY','freesound_api_key'], ['FREESOUND_API_KEY']);
    if (key) {
      try {
        const u = `https://freesound.org/apiv2/search/text/?query=${encodeURIComponent(q)}&page=${page}&page_size=24&fields=id,name,previews,duration,license,username,tags&filter=${encodeURIComponent('duration:[0 TO '+maxDur+']')}&token=${encodeURIComponent(key)}`;
        const r = await fetch(u); const j = await r.json().catch(()=>({}));
        if (!r.ok) throw new Error(j?.detail || 'HTTP '+r.status);
        for (const s of j.results||[]) results.push({
          provider:'freesound', id:String(s.id), name:s.name, by:s.username,
          duration: Math.round((s.duration||0)*10)/10, license:s.license, tags:(s.tags||[]).slice(0,6),
          preview_url: s.previews?.['preview-hq-mp3'] || s.previews?.['preview-lq-mp3'] || null,
          import_url: s.previews?.['preview-hq-mp3'] || null,
          page_url: `https://freesound.org/s/${s.id}/`,
        });
      } catch (e) { errors.push({ provider:'freesound', error:String(e.message||e).slice(0,140) }); }
    } else if (wanted === 'freesound') errors.push({ provider:'freesound', error:'sin key (FREESOUND_API_KEY)' });
  }
  if (want('jamendo')) {
    const key = keyFor(userKeys, ['jamendo','JAMENDO_CLIENT_ID','jamendo_client_id'], ['JAMENDO_CLIENT_ID']);
    if (key) {
      try {
        const u = `https://api.jamendo.com/v3.0/tracks/?client_id=${encodeURIComponent(key)}&format=json&limit=24&offset=${(page-1)*24}&search=${encodeURIComponent(q)}&audioformat=mp32&include=licenses`;
        const r = await fetch(u); const j = await r.json().catch(()=>({}));
        if (j?.headers?.status === 'failed') throw new Error(j.headers.error_message||'error jamendo');
        for (const s of j.results||[]) results.push({
          provider:'jamendo', id:String(s.id), name:s.name, by:s.artist_name,
          duration: s.duration||0, license: s.license_ccurl || 'CC', tags:[],
          preview_url: s.audio || null, import_url: s.audiodownload || s.audio || null,
          page_url: s.shareurl || null,
        });
      } catch (e) { errors.push({ provider:'jamendo', error:String(e.message||e).slice(0,140) }); }
    } else if (wanted === 'jamendo') errors.push({ provider:'jamendo', error:'sin key (JAMENDO_CLIENT_ID)' });
  }
  if (want('archive')) {
    try {
      const qq = encodeURIComponent(`(${q}) AND mediatype:(audio)`);
      const u = `https://archive.org/advancedsearch.php?q=${qq}&fl%5B%5D=identifier&fl%5B%5D=title&fl%5B%5D=creator&fl%5B%5D=licenseurl&rows=16&page=${page}&output=json&sort%5B%5D=downloads+desc`;
      const r = await fetch(u, { headers:{ 'User-Agent':'bytgon-music-studio' } }); const j = await r.json().catch(()=>({}));
      for (const s of j?.response?.docs||[]) results.push({
        provider:'archive', id:s.identifier, name:s.title||s.identifier, by:Array.isArray(s.creator)?s.creator[0]:(s.creator||'—'),
        duration: 0, license: s.licenseurl || 'dominio público / ver ficha', tags:[],
        preview_url: null, import_url: null,
        page_url: `https://archive.org/details/${s.identifier}`,
        hint: 'Abre la ficha, copia la URL directa del archivo de audio y usa "Importar por URL".',
      });
    } catch (e) { errors.push({ provider:'archive', error:String(e.message||e).slice(0,140) }); }
  }
  return { ok:true, query:q, page, results, errors,
    looperman: { browse:'https://www.looperman.com/loops?keys='+encodeURIComponent(q), note:'Looperman no tiene API: navega, descarga o copia el enlace del loop y usa "Importar por URL" (sample_import).' } };
}
export async function importSample(repo, branch, token, args) {
  const url = String(args.url||'').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('url https requerida');
  const a = await resolveAudio(repo, branch, token, url);
  if (!/audio|octet|video\/webm/.test(a.mime) && !AUDIO_EXT.test(url)) throw new Error('La URL no parece audio ('+a.mime+'). Copia el enlace DIRECTO al archivo.');
  const rawName = args.name || decodeURIComponent(url.split('/').pop().split('?')[0] || 'sample');
  const base = rawName.replace(/\.[a-z0-9]+$/i,'').replace(/[^a-zA-Z0-9 _-]+/g,'').trim().replace(/\s+/g,'_').slice(0,48) || 'sample';
  const ext = (rawName.match(/\.([a-z0-9]{2,5})$/i)?.[1] || extOfAudioMime(a.mime)).toLowerCase();
  const folder = safeRepoPath(args.folder || 'music/samples');
  const saved = await saveToLibrary(repo, branch, token, { buf:a.buf, mime:a.mime }, `${folder}/${base}_${Date.now().toString(36)}.${ext}`, 'music-studio: import '+base);
  return { ok:true, ...saved, name: base, source: url };
}

/* ---------------- biblioteca de audio del repo ---------------- */
export async function libraryList(repo, branch, token, { dirs, limit } = {}) {
  const useDirs = Array.isArray(dirs) && dirs.length ? dirs.map(safeRepoPath) : LIBRARY_DIRS;
  const out = [];
  for (const dir of useDirs) {
    const entries = await ghList(repo, branch, dir, token);
    const dirsIn = [];
    for (const e of entries) {
      if (e.type === 'dir') { dirsIn.push(e.name); continue; }
      if (e.type !== 'file' || !AUDIO_EXT.test(e.name)) continue;
      out.push({ path: `${dir}/${e.name}`, name: e.name, size: e.size, dir, url: `/api/asset?path=${encodeURIComponent(dir + '/' + e.name)}` });
    }
    for (const sub of dirsIn.slice(0, 24)) {            // v52: packs = subcarpetas (1 nivel)
      const kids = await ghList(repo, branch, `${dir}/${sub}`, token);
      for (const e of kids) {
        if (e.type !== 'file' || !AUDIO_EXT.test(e.name)) continue;
        out.push({ path: `${dir}/${sub}/${e.name}`, name: `${sub}/${e.name}`, size: e.size, dir: `${dir}/${sub}`,
                   pack: sub, url: `/api/asset?path=${encodeURIComponent(dir + '/' + sub + '/' + e.name)}` });
      }
    }
  }
  out.sort((a,b) => b.name.localeCompare(a.name));
  return out.slice(0, clamp(limit||400, 1, 1000));
}

/* ====================== agent-facing exports (admin-ai.js) ====================== */
export async function agentMusicProjects(repo, branch, token, args = {}) {
  const op = String(args.op||'list');
  if (op === 'list') return { ok:true, projects: await listMusicProjects(repo, branch, token), templates: Object.keys(MUSIC_TEMPLATES) };
  if (op === 'create') {
    const p = args.template ? buildMusicTemplate(String(args.template), args.name) : defaultProject(args);
    if (args.bpm) p.meta.bpm = clamp(args.bpm, 20, 999);
    if (args.key) OPS.set_meta(p, { key: args.key });
    if (args.scale && SCALES[args.scale]) p.meta.scale = args.scale;
    await saveMusicProject(repo, branch, token, p, 'creado por el agente');
    return { ok:true, project_id: p.id, rev: p.rev, describe: describeMusicProject(p), open_url: `/music-studio.html?project=${p.id}` };
  }
  const p = await loadMusicProject(repo, branch, token, args.project_id || args.id);
  if (!p) return { error:'Proyecto no encontrado. Usa op:"list".' };
  if (op === 'get') return { ok:true, project: p };
  if (op === 'describe') return { ok:true, id:p.id, rev:p.rev, describe: describeMusicProject(p), open_url:`/music-studio.html?project=${p.id}` };
  if (op === 'delete') { await ghDelete(repo, branch, projectPath(p.id), 'music-studio: delete '+p.id, token); return { ok:true, deleted:p.id }; }
  if (op === 'duplicate') {
    const c = JSON.parse(JSON.stringify(p)); c.id = newId('mus'); c.name = args.name || (p.name+' (copia)'); c.rev = 0; c.log = [];
    await saveMusicProject(repo, branch, token, c, 'duplicado de '+p.id);
    return { ok:true, project_id: c.id };
  }
  return { error:'op desconocida: '+op };
}
export async function agentMusicOps(repo, branch, token, { project_id, ops, if_rev, return_project }) {
  const p = await loadMusicProject(repo, branch, token, project_id);
  if (!p) return { error:'Proyecto no encontrado: '+project_id };
  if (if_rev != null && Number(if_rev) !== p.rev) return { error:'conflicto de revisión', rev: p.rev, hint:'relee con op:"describe" y reintenta' };
  if (!Array.isArray(ops) || !ops.length) return { error:'ops[] requerido. Consulta ops_help.', ops_help: MUSIC_OP_NAMES };
  const results = applyMusicOps(p, ops);
  const okCount = results.filter(r=>r.ok).length;
  await saveMusicProject(repo, branch, token, p, `agente: ${okCount}/${results.length} ops (${ops.slice(0,5).map(o=>o.op).join(',')}${ops.length>5?'…':''})`);
  const out = { ok:true, rev: p.rev, results, describe: describeMusicProject(p) };
  if (return_project) out.project = p;
  return out;
}
export async function agentMusicGenerate(repo, branch, token, args, userKeys) {
  const r = await generateAudio(repo, branch, token, { ...args, user_keys: userKeys });
  if (args.insert_into_project && r.path) {
    const p = await loadMusicProject(repo, branch, token, args.insert_into_project);
    if (p) {
      const track = args.trackId ? findTrack(p, args.trackId) : (p.tracks.find(t=>/audio|fx/i.test(t.name)) || p.tracks[p.tracks.length-1]);
      if (track) {
        const res = OPS.add_clip(p, { trackId: track.id, asset: r.path, start: args.atBeat ?? 0, len: args.lenBeats || Math.max(1, Math.round((r.duration||8) * p.meta.bpm / 60)), warp: args.warp || 'auto', name: 'IA: '+String(args.prompt||'').slice(0,24) });
        await saveMusicProject(repo, branch, token, p, 'audio IA insertado');
        r.inserted = { project_id: p.id, trackId: track.id, clipId: res.clipId, rev: p.rev };
      }
    }
  }
  const { data_url, ...rest } = r; // no inflar el contexto del agente con base64
  return { ...rest, preview: r.path ? `/api/asset?path=${encodeURIComponent(r.path)}` : '(data_url omitido)' };
}
export async function agentMusicSamples(repo, branch, token, args = {}, userKeys) {
  const op = String(args.op||'search');
  if (op === 'search') return await searchSamples(repo, branch, token, { ...args, user_keys: userKeys });
  if (op === 'import') return await importSample(repo, branch, token, args);
  if (op === 'library') return { ok:true, audio: await libraryList(repo, branch, token, args) };
  if (op === 'delete') { await ghDelete(repo, branch, safeRepoPath(args.path), 'music-studio: delete '+args.path, token); return { ok:true, deleted: args.path }; }
  return { error:'op desconocida: '+op };
}
export async function agentMusicStems(repo, branch, token, args, userKeys) {
  return await splitStems(repo, branch, token, { ...args, user_keys: userKeys });
}
export async function agentMusicProviders(repo, branch, token, args = {}, userKeys) {
  const op = String(args.op||'list');
  if (op === 'list') return { ok:true, providers: musicProvidersStatus(userKeys), hint:'Para proveedores nuevos usa mcp_hub_research y di al usuario dónde pegar la key (panel 🔌 Conexiones del Music Studio o env de Vercel).' };
  if (op === 'test') return await musicProviderTest(repo, branch, token, { provider: args.provider, api_key: args.api_key, user_keys: userKeys });
  return { error:'op desconocida: '+op };
}

/* ====================== HTTP handler ====================== */
export default async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Access-Control-Allow-Origin','*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods','POST,GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','authorization,content-type');
    return res.status(204).end();
  }
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!LDIR && (!projectId || !ghToken || !repo)) return res.status(500).json({ error:'Server not configured (FIREBASE_PROJECT_ID / GITHUB_TOKEN / GITHUB_REPO)' });
  if (req.method !== 'POST') return res.status(405).json({ error:'Use POST' });

  // v51: el agente/tests pueden autenticar con token de administrador local
  const altWant = process.env.MUSIC_TEST_BYPASS || process.env.VIDEO_STUDIO_TOKEN || process.env.ADMIN_TOKEN || '';
  const altGot = req.headers['x-video-token'] || req.headers['x-admin-token'] || '';
  let email;
  if (altWant && altGot === altWant) {
    email = 'agent@bytgon.local';
  } else {
    const authH = req.headers.authorization || '';
    const m = authH.match(/^Bearer\s+(.+)$/i);
    if (!m) return res.status(401).json({ error:'Missing bearer token' });
    let claims;
    try { claims = await verifyFirebaseIdToken(m[1], projectId); }
    catch (e) { return res.status(401).json({ error:'Invalid token: '+e.message }); }
    const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
    email = (claims.email||'').toLowerCase();
    if (!claims.email_verified || (allowed.length && !allowed.includes(email))) return res.status(403).json({ error:'Not allowed: '+email });
  }

  let body;
  try { if (req.body && typeof req.body === 'object') body = req.body;
    else { const chunks=[]; for await (const c of req) chunks.push(c); body = JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}'); }
  } catch { return res.status(400).json({ error:'Bad JSON body' }); }

  const action = body?.action;
  try {
    switch (action) {
      case 'ping': return res.json({ ok:true, ts: Date.now() });
      case 'providers': return res.json({ ok:true, providers: musicProvidersStatus(body.user_keys||{}) });
      case 'provider_test': return res.json(await musicProviderTest(repo, branch, ghToken, body));
      case 'project_list': return res.json({ ok:true, projects: await listMusicProjects(repo, branch, ghToken), templates: Object.entries(MUSIC_TEMPLATES).map(([k,v])=>({ id:k, ...v })) });
      case 'project_get': {
        const p = await loadMusicProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error:'no encontrado' });
        if (body.brief) return res.json({ ok:true, id:p.id, name:p.name, rev:p.rev, updatedAt:p.updatedAt, bpm:p.meta?.bpm });
        return res.json({ ok:true, project: p });
      }
      case 'project_describe': {
        const p = await loadMusicProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error:'no encontrado' });
        return res.json({ ok:true, id:p.id, rev:p.rev, describe: describeMusicProject(p) });
      }
      case 'project_create': {
        const p = body.template ? buildMusicTemplate(String(body.template), body.name) : defaultProject(body);
        if (body.bpm) p.meta.bpm = clamp(body.bpm, 20, 999);
        await saveMusicProject(repo, branch, ghToken, p, 'creado por '+email);
        return res.json({ ok:true, project: p });
      }
      case 'project_save': {
        const id = safeId(body.id || body.project?.id);
        if (!id || !body.project) return res.status(400).json({ error:'id y project requeridos' });
        const current = await loadMusicProject(repo, branch, ghToken, id);
        if (current && body.if_rev != null && Number(body.if_rev) !== current.rev) {
          return res.status(409).json({ error:'conflicto de revisión', rev: current.rev });
        }
        const p = body.project;
        p.id = id; p.rev = current?.rev ?? p.rev ?? 0;
        p.patterns = Array.isArray(p.patterns) ? p.patterns.slice(0, 128) : [];
        p.tracks = Array.isArray(p.tracks) ? p.tracks.slice(0, 64) : [];
        await saveMusicProject(repo, branch, ghToken, p, body.note || 'guardado UI', email);
        return res.json({ ok:true, rev: p.rev });
      }
      case 'project_ops': {
        const r = await agentMusicOps(repo, branch, ghToken, { project_id: body.id, ops: body.ops, if_rev: body.if_rev, return_project: body.return === 'project' });
        return res.status(r.error && /conflicto/.test(r.error) ? 409 : r.error ? 400 : 200).json(r);
      }
      case 'project_delete': {
        await ghDelete(repo, branch, projectPath(body.id), 'music-studio: delete', ghToken);
        return res.json({ ok:true, deleted: body.id });
      }
      case 'project_duplicate': return res.json(await agentMusicProjects(repo, branch, ghToken, { op:'duplicate', project_id: body.id, name: body.name }));
      case 'ops_help': return res.json({ ok:true, ops: MUSIC_OP_NAMES, templates: Object.keys(MUSIC_TEMPLATES), drum_pads: DRUM_PITCHES, scales: Object.keys(SCALES), chord_types: Object.keys(CHORD_TYPES), generate_kinds:['drums','melody','bass','chords','arp'], drum_styles: Object.keys(DRUM_STYLES) });
      /* ═══ 🏭 v52.1: fábrica de samples con metadatos ═══ */
      case 'factory_index': {
        const idx = await readJsonSmart(repo, branch, 'assets/music/factory/index.json', ghToken, { items: [] });
        return res.json({ ok:true, items: idx.items || [] });
      }
      /* ═══ 🏝️ v52.1: demos instalables (proyectos completos) ═══ */
      case 'demo_install': {
        const id = safeId(String(body.id||'')).slice(0,40);
        if (!id) return bad400(res, 'id de demo requerido (p.ej. island_reggae)');
        const demo = await readJsonSmart(repo, branch, `assets/music/demos/${id}.json`, ghToken, null);
        if (!demo) return res.status(404).json({ error: 'demo no encontrada: ' + id });
        const proj = JSON.parse(JSON.stringify(demo));
        proj.id = 'mus_' + crypto.randomBytes(5).toString('hex');
        proj.name = body.name || proj.name || id;
        proj.rev = 1; proj.createdAt = new Date().toISOString(); proj.updatedAt = proj.createdAt;
        await saveMusicProject(repo, branch, ghToken, proj, 'demo instalada: ' + id, email);
        return res.json({ ok:true, project: proj, rev: proj.rev });
      }
      /* ═══ 📥 v52.1: IMPORTAR PROYECTO DE FL STUDIO (.flp / .zip) ═══ */
      case 'flp_import': {
        const path = safeRepoPath(String(body.path||''));
        if (!/\.(flp|zip)$/i.test(path)) return bad400(res, 'path debe ser un .flp o .zip (súbelo a la biblioteca primero)');
        const name = safeId((body.name || path.split('/').pop().replace(/\.[^.]+$/, '')).replace(/[^a-z0-9_-]/gi,'_')).slice(0,40) || 'flp';
        const jobId = startFlpImport({ path, name, repo, branch, token: ghToken });
        return res.json({ ok:true, jobId, name });
      }
      case 'flp_status': {
        const j = MJOBS.get(String(body.jobId||''));
        if (!j) return res.status(404).json({ error:'trabajo no encontrado' });
        return res.json({ ok:true, job: j });
      }

      /* ═══ 📚 v52: progresiones maestras + Camelot ═══ */
      case 'progression_list': {
        const q = String(body.q||'').toLowerCase();
        let list = MASTER_PROGRESSIONS;
        if (body.genre) list = list.filter(p=>p.genres.some(g=>g.includes(String(body.genre).toLowerCase())));
        if (body.mood)  list = list.filter(p=>p.mood.some(m=>m.includes(String(body.mood).toLowerCase())));
        if (q) list = list.filter(p=>(p.name+' '+p.genres.join(' ')+' '+p.mood.join(' ')+' '+p.roman.join(' ')).toLowerCase().includes(q));
        return res.json({ ok:true, total: MASTER_PROGRESSIONS.length, progressions: list.map(p=>({ id:p.id, name:p.name, roman:p.roman, genres:p.genres, mood:p.mood, why:p.why })) });
      }
      case 'progression_suggest': {
        const keyPc = Math.max(0, NOTE_NAMES.indexOf(String(body.key||'C').slice(0,2)));
        const out = suggestProgressions({ keyPc, scale: body.scale||'major',
          containsRootPc: body.contains_root!=null ? NOTE_NAMES.indexOf(String(body.contains_root).slice(0,2)) : null,
          genre: body.genre||null, mood: body.mood||null, limit: Math.min(16, Number(body.limit)||8) });
        return res.json({ ok:true, suggestions: out.map(p=>({ id:p.id, name:p.name, roman:p.roman, why:p.why })) });
      }
      case 'camelot': {
        if (body.code) { const k = camelotToKey(body.code); if (!k) return bad400(res,'código Camelot inválido (1A..12B)');
          return res.json({ ok:true, ...k, key: NOTE_NAMES[k.keyPc], neighbors: camelotNeighbors(k.code) }); }
        const pc = NOTE_NAMES.indexOf(String(body.key||'C').slice(0,2));
        const code = camelotOf(pc<0?0:pc, body.scale||'major');
        return res.json({ ok:true, code, neighbors: camelotNeighbors(code) });
      }

      /* ═══ 🧲 v52: catálogo de packs libres — instalación con un clic ═══ */
      case 'catalog_list': {
        const cat = await readJsonSmart(repo, branch, 'assets/music/catalog.json', ghToken, { items: [] });
        return res.json({ ok:true, items: cat.items || [] });
      }
      case 'catalog_install': {
        const cat = await readJsonSmart(repo, branch, 'assets/music/catalog.json', ghToken, { items: [] });
        const it = body.id ? (cat.items||[]).find(x=>x.id===body.id) : null;
        const url = it?.url || body.url;
        if (!url || !/^https?:\/\//.test(url)) return bad400(res, 'pásame id del catálogo o url http(s)');
        const name = safeId((it?.id || body.name || 'pack').replace(/[^a-z0-9_-]/gi,'_')).slice(0,40) || 'pack';
        const jobId = startCatalogInstall({ url, name, license: it?.license || body.license || '', repo, branch, token: ghToken });
        return res.json({ ok:true, jobId, name, url });
      }
      case 'catalog_status': {
        const j = MJOBS.get(String(body.jobId||''));
        if (!j) return res.status(404).json({ error:'trabajo no encontrado' });
        return res.json({ ok:true, job: j });
      }

      /* ═══ 🎹 v52: SFZ (instrumentos multisampleados reales) ═══ */
      case 'sfz_parse': {
        const path = safeRepoPath(String(body.path||''));
        if (!/\.sfz$/i.test(path)) return bad400(res, 'path debe ser un .sfz de la biblioteca');
        const txt = await ghReadText(repo, branch, path, ghToken);
        const regions = parseSfz(txt, path);
        return res.json({ ok:true, path, regions: regions.slice(0, 512), total: regions.length });
      }

      /* ═══ 🕘 v51: historial de movimientos + volver a cualquier revisión ═══ */
      case 'project_history': {
        const p = await loadMusicProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error:'no encontrado' });
        const log = [...(p.log||[])].reverse();
        if (LDIR) {
          const rd = `${PROJECTS_DIR}/${safeId(p.id)}.revs`;
          let revs = new Set();
          try { revs = new Set(fs.readdirSync(lpath(rd)).map((f)=>Number(f.replace('.json','')))); } catch {}
          return res.json({ ok:true, rev: p.rev, mode:'local',
            history: log.map((h)=>({ ...h, restorable: revs.has(h.rev) })) });
        }
        // GitHub: cada guardado es un commit → git ES el historial
        let commits = [];
        try {
          const cs = await gh(`/repos/${repo}/commits?path=${ghEnc(projectPath(p.id))}&sha=${encodeURIComponent(branch)}&per_page=80`, { token: ghToken });
          commits = (cs||[]).map((c)=>({ sha:c.sha, short:c.sha.slice(0,7), at:c.commit?.author?.date, note:(c.commit?.message||'').slice(0,140) }));
        } catch (e) { console.error('[music history]', e.message); }
        return res.json({ ok:true, rev: p.rev, mode:'github', history: log, commits });
      }
      case 'project_restore': {
        const p = await loadMusicProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error:'no encontrado' });
        let snap = null, from = '';
        if (LDIR && body.rev != null) {
          const f = `${PROJECTS_DIR}/${safeId(p.id)}.revs/${Number(body.rev)}.json`;
          try { snap = JSON.parse(lread(f).toString('utf8')); from = 'rev ' + Number(body.rev); } catch {}
        } else if (body.sha) {
          try {
            const raw = await gh(`/repos/${repo}/contents/${ghEnc(projectPath(p.id))}?ref=${encodeURIComponent(String(body.sha))}`, { token: ghToken, raw:true });
            snap = JSON.parse(raw.toString('utf8')); from = String(body.sha).slice(0,7);
          } catch (e) { return res.status(404).json({ error:'no pude leer esa revisión: '+e.message }); }
        }
        if (!snap) return res.status(404).json({ error:'revisión no disponible (local: rev con snapshot · GitHub: sha del commit)' });
        const restored = { ...snap, id: p.id, rev: p.rev, log: p.log || [] };  // el rev sigue adelante
        await saveMusicProject(repo, branch, ghToken, restored, `↩ Vuelta a ${from}`, email);
        return res.json({ ok:true, rev: restored.rev, restoredFrom: from, describe: describeMusicProject(restored) });
      }

      /* ═══ 🔍 v51: detectar BPM + tonalidad + ACORDES de cualquier audio ═══ */
      case 'analyze': {
        const { buf, mime } = await resolveAudio(repo, branch, ghToken, body.audio);
        const pcm = await decodeToPcm(buf, mime);
        const az = dspAnalyze(pcm.data, pcm.sampleRate, { bpmHint: body.bpm_hint ? Number(body.bpm_hint) : undefined });
        let applied = null;
        if (body.write_to?.id) {
          const p = await loadMusicProject(repo, branch, ghToken, body.write_to.id);
          if (!p) return res.status(404).json({ error:'proyecto destino no encontrado' });
          if (body.write_to.set_key !== false) { p.meta.key = az.key; p.meta.scale = az.scale === 'minor' ? 'minor' : 'major'; }
          if (body.write_to.set_bpm) p.meta.bpm = clamp(az.bpm, 20, 999);
          if (body.write_to.set_chords !== false) p.chords = az.chords.map((c)=>({ start:c.start, len:c.len, root:c.root, type:c.type==='min'?'min':'maj' }));
          await saveMusicProject(repo, branch, ghToken, p, `🔍 análisis: ${az.key} ${az.scale}, ${az.chords.length} acordes`, email);
          applied = { id: p.id, rev: p.rev };
        }
        return res.json({ ok:true, bpm: az.bpm, key: az.key, scale: az.scale, bars: az.bars,
          chords: az.chords.map((c)=>({ start:c.start, len:c.len, root:c.root, type:c.type, conf:c.conf })), applied });
      }

      /* ═══ 🎁 v51: índice del pack local de samples/loops ═══ */
      case 'pack_index': {
        const idx = await readJson(repo, branch, 'assets/music/pack/index.json', ghToken, null);
        if (!idx) return res.status(404).json({ error:'pack no encontrado: ejecuta node scripts/gen-music-pack.mjs' });
        return res.json({ ok:true, ...idx });
      }

      case 'library_list': return res.json({ ok:true, audio: await libraryList(repo, branch, ghToken, body) });
      case 'library_save': {
        if (!body.base64 && !body.data_url) return res.status(400).json({ error:'base64 o data_url requerido' });
        const b64 = body.base64 || String(body.data_url).split(',',2)[1];
        const mime = body.data_url?.startsWith('data:') ? body.data_url.slice(5, body.data_url.indexOf(';')) : (body.mime||'audio/wav');
        const saved = await saveToLibrary(repo, branch, ghToken, { buf: Buffer.from(b64,'base64'), mime }, body.path, body.message || `music-studio: audio por ${email}`);
        return res.json({ ok:true, ...saved });
      }
      case 'library_delete': {
        await ghDelete(repo, branch, safeRepoPath(body.path), 'music-studio: delete '+body.path, ghToken);
        return res.json({ ok:true, deleted: body.path });
      }
      case 'samples_search': {
        try { return res.json(await searchSamples(repo, branch, ghToken, body)); }
        catch (e) { return res.status(502).json({ error:String(e.message||e) }); }
      }
      case 'sample_import': {
        try { return res.json(await importSample(repo, branch, ghToken, body)); }
        catch (e) { return res.status(502).json({ error:String(e.message||e) }); }
      }
      case 'ai_generate': {
        try { return res.json(await generateAudio(repo, branch, ghToken, body)); }
        catch (e) { return res.status(502).json({ error:String(e.message||e), tried: e.tried||[] }); }
      }
      case 'stems_split': {
        try { return res.json(await splitStems(repo, branch, ghToken, body)); }
        catch (e) { return res.status(502).json({ error:String(e.message||e), tried: e.tried||[] }); }
      }
      default: return res.status(400).json({ error:'Unknown action: '+action });
    }
  } catch (e) {
    console.error('[music-studio] error', e);
    return res.status(500).json({ error: String(e.message||e) });
  }
}

/* v199 · Music Studio 2: este archivo es la API ANTIGUA conservada como módulo auxiliar (proveedores de IA, búsqueda e importación
   de samples, stems, instalación de packs, importación FLP, SFZ, decodificación). La API nueva (api/music-studio.js) importa de aquí
   lo que sigue valiendo; las ops/proyectos antiguos ya no se usan (el modelo mus-2 vive en assets/music-studio/). */
export { startFlpImport, startCatalogInstall, parseSfz, decodeToPcm, resolveAudio, saveToLibrary, MJOBS, readJsonSmart, safeRepoPath, mimeOfExt, extOfAudioMime, defaultProject as legacyDefaultProject, applyMusicOps as legacyApplyMusicOps };
