// lib/deploy-engine.js — v66 «LAUNCH LAB» · el motor de despliegue de TU VPS
// ============================================================================
// Todo lo que hace Vercel, en tu propia máquina y sin límites ni facturas:
//
//   · Deploy desde GitHub (cualquier repo/rama, público o privado con tu
//     token), desde una carpeta del árbol local de la central, o desde un ZIP.
//   · Build automático (npm/pnpm/bun install + build) con log completo.
//   · Detección de tipo: sitio ESTÁTICO (dist/build/out/public/raíz) servido
//     por Nginx + micro-servidor propio, o app NODE (start/server.js) en su
//     puerto, con proxy completo.
//   · RELEASES inmutables + symlink `current` → rollback INSTANTÁNEO.
//   · Dominios: vhost Nginx automático por app (y HTTPS best-effort con
//     certbot si está instalado). Sin dominio: http://IP:puerto.
//   · Auto-deploy opcional: sondeo de GitHub cada N min (sin configurar
//     webhooks) — si hay commit nuevo, se redespliega solo.
//   · Supervisor: keep_alive revive procesos caídos (lo llama el bucle de
//     lib/connections.js cada minuto).
//
// Registro:   /var/lib/bytgon/deploy-lab/apps.json   (0600)
// Apps:       /var/www/automaticas/_launchlab/<name>/releases/<id>/ + current
// Logs:       /var/lib/bytgon/deploy-lab/logs/<name>/build-<id>.log · run.log
//
// Reusa lib/vps-deploy.js (extractZip, runBuild, chooseFreePort) y el patrón
// nginx de lib/nginx-manager.js. Solo VPS (assertVps): en Vercel lo dice claro.
// ============================================================================

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { assertVps, isVps } from './vps-detect.js';
import { extractZip, chooseFreePort, APPS_ROOT } from './vps-deploy.js';
import * as LL from './ll-run.js';   /* v228 · la única puerta por la que se ejecuta código ajeno */

const STATE_DIR = process.env.BYTGON_STATE_DIR || '/var/lib/bytgon';
const LAB_DIR = path.join(STATE_DIR, 'deploy-lab');
const LOGS_DIR = path.join(LAB_DIR, 'logs');
const REG_FILE = path.join(LAB_DIR, 'apps.json');
const APPS_DIR = path.join(APPS_ROOT, '_launchlab');
const KEEP_RELEASES = 5;
const RESERVED_NAMES = new Set(['bytgon', 'default', 'nginx', 'api', 'www']);

/* --------------------------------- utils ---------------------------------- */

function nowId() { return new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19) + '-' + Math.random().toString(36).slice(2, 6); }
function safeName(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  if (!s || RESERVED_NAMES.has(s)) throw new Error('Nombre de app inválido o reservado: ' + name);
  return s;
}
function redact(s) {
  const tok = process.env.GITHUB_TOKEN || '';
  let out = String(s || '');
  if (tok) out = out.split(tok).join('***');
  return out.replace(/x-access-token:[^@]+@/g, 'x-access-token:***@');
}
/* v228 · las herramientas del PROPIO motor (git, unzip, nginx, certbot) no reciben el entorno de la casa: solo lo que necesitan */
function toolEnv() { return { PATH: LL.safePath(), HOME: os.tmpdir(), LANG: 'C.UTF-8', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1' }; }
function run(cmd, args, { cwd, env, timeoutMs = 15 * 60 * 1000 } = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: { ...toolEnv(), ...(env || {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', done = false;
    const cap = (a, d) => (a.length < 400000 ? a + d : a);          /* nunca más de ~400 KB en memoria */
    const t = setTimeout(() => { if (!done) { try { p.kill('SIGKILL'); } catch {} } }, timeoutMs);
    p.stdout.on('data', (d) => { out = cap(out, d); });
    p.stderr.on('data', (d) => { err = cap(err, d); });
    p.on('close', (code) => { done = true; clearTimeout(t); resolve({ code, out: redact(out), err: redact(err) }); });
    p.on('error', (e) => { done = true; clearTimeout(t); resolve({ code: -1, out: '', err: redact(String(e?.message || e)) }); });
  });
}
const mb = (b) => (b / 1048576).toFixed(b < 10485760 ? 1 : 0) + ' MB';
function appendLog(file, text) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, text); } catch {}
}
function tailFile(file, maxBytes = 60 * 1024) {
  try {
    const st = fs.statSync(file);
    const fd = fs.openSync(file, 'r');
    const start = Math.max(0, st.size - maxBytes);
    const buf = Buffer.alloc(st.size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    return (start > 0 ? '…(recortado)…\n' : '') + buf.toString('utf8');
  } catch { return ''; }
}
function pidAlive(pid) { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } }

/* -------------------------------- registro -------------------------------- */

function loadReg() {
  try { return JSON.parse(fs.readFileSync(REG_FILE, 'utf8')); } catch { return { apps: {} }; }
}
function saveReg(reg) {
  fs.mkdirSync(LAB_DIR, { recursive: true });
  const tmp = REG_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, REG_FILE);
}
function appDir(name) { return path.join(APPS_DIR, name); }
function releasesDir(name) { return path.join(appDir(name), 'releases'); }
function currentLink(name) { return path.join(appDir(name), 'current'); }
function buildLogFile(name, rel) { return path.join(LOGS_DIR, name, `build-${rel}.log`); }
function runLogFile(name) { return path.join(LOGS_DIR, name, 'run.log'); }

export function listApps() {
  const reg = loadReg();
  return Object.values(reg.apps).map((a) => publicApp(a));
}
export function getApp(name) {
  const a = loadReg().apps[safeName(name)];
  return a ? publicApp(a) : null;
}
function publicApp(a) {
  const running = LL.procAlive({ unit: a.unit, pid: a.pid });
  const u = appUrls(a);
  return { ...a, running, url: u.url, local_url: u.local, https: u.https, url_note: u.note, sandbox: LL.mode(),
    env: a.env ? Object.fromEntries(Object.keys(a.env).map((k) => [k, '•••'])) : undefined };
}
/* v228 · la dirección que DE VERDAD abre: https solo si hay certificado; sin dominio, la app solo se ve desde el propio equipo
   (antes se enseñaba http://IP:puerto, que el cortafuegos no deja pasar, y https:// aunque el certificado hubiera fallado) */
function certFor(domain) { try { return fs.existsSync(path.join(process.env.BYTGON_LE_DIR || '/etc/letsencrypt/live', domain, 'fullchain.pem')); } catch { return false; } }
function appUrls(a) {
  const d = (a.domains || [])[0]; const local = a.port ? `http://127.0.0.1:${a.port}` : null;
  if (d) { const https = certFor(d); return { url: (https ? 'https://' : 'http://') + d, https, local, note: https ? '' : 'sin certificado todavía: se sirve por http' }; }
  return { url: null, https: false, local, note: a.port ? 'sin dominio: solo se abre desde el propio equipo (ponle un dominio para verla desde fuera)' : '' };
}
function appUrl(a) { return appUrls(a).url; }
let _ipCache = null;
function serverIp() {
  if (_ipCache) return _ipCache;
  try {
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) for (const n of list || []) {
      if (n.family === 'IPv4' && !n.internal) { _ipCache = n.address; return _ipCache; }
    }
  } catch {}
  return (_ipCache = '127.0.0.1');
}

/* ------------------------------ crear / editar ----------------------------- */

/** spec: { name, source:{kind:'github'|'local'|'zip', repo?, branch?, path?},
 *          domains?:[], type?:'auto'|'static'|'node', build_cmd?, output_dir?,
 *          keep_alive?, auto_deploy?:{enabled, every_min}, env?:{} } */
export function upsertApp(spec) {
  assertVps('upsertApp');
  const name = safeName(spec.name);
  const reg = loadReg();
  const prev = reg.apps[name] || {};
  const src = spec.source || prev.source || {};
  if (!['github', 'local', 'zip'].includes(src.kind || '')) throw new Error('source.kind debe ser github | local | zip');
  if (src.kind === 'github' && !src.repo) throw new Error('source.repo requerido (owner/repo o URL)');
  if (src.kind === 'local' && !src.path && src.path !== '') throw new Error('source.path requerido (carpeta del árbol de la central)');
  const app = {
    name,
    source: { kind: src.kind, repo: src.repo || null, branch: src.branch || 'main', path: src.path ?? null },
    domains: normDomains(spec.domains ?? prev.domains),
    type: ['auto', 'static', 'node'].includes(spec.type) ? spec.type : (prev.type || 'auto'),
    build_cmd: typeof spec.build_cmd === 'string' ? spec.build_cmd.slice(0, 300) : (prev.build_cmd || ''),
    output_dir: typeof spec.output_dir === 'string' ? spec.output_dir.replace(/^\/+|\/+$/g, '').slice(0, 120) : (prev.output_dir || ''),
    keep_alive: spec.keep_alive != null ? !!spec.keep_alive : (prev.keep_alive !== false),
    auto_deploy: {
      enabled: !!(spec.auto_deploy?.enabled ?? prev.auto_deploy?.enabled),
      every_min: Math.max(1, Math.min(1440, Number(spec.auto_deploy?.every_min ?? prev.auto_deploy?.every_min) || 5)),
      last_check: prev.auto_deploy?.last_check || 0,
      last_sha: prev.auto_deploy?.last_sha || null,
    },
    /* v69 — env con PARCHE: env sustituye todo; env_patch fusiona
       (KEY="" borra esa clave, el resto quedan intactas). */
    env: (() => {
      let e = spec.env && typeof spec.env === 'object' && !Array.isArray(spec.env) ? sanitizeEnv(spec.env) : { ...(prev.env || {}) };
      if (spec.env_patch && typeof spec.env_patch === 'object') {
        for (const [k, v] of Object.entries(sanitizeEnv(spec.env_patch))) {
          if (v === '') delete e[k]; else e[k] = v;
        }
      }
      return e;
    })(),
    port: prev.port || null, pid: prev.pid || null, kind_detected: prev.kind_detected || null,
    releases: prev.releases || [], current: prev.current || null,
    createdAt: prev.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(),
  };
  reg.apps[name] = app;
  saveReg(reg);
  return publicApp(app);
}
function normDomains(d) {
  const list = Array.isArray(d) ? d : String(d || '').split(/[,\s]+/);
  return [...new Set(list.map((x) => String(x || '').trim().toLowerCase()).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x)))].slice(0, 8);
}
function sanitizeEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    const key = String(k).replace(/[^\w]/g, '').slice(0, 64);
    if (key && typeof v === 'string' && v.length < 4000) out[key] = v;
  }
  return out;
}

/* --------------------------------- fuente --------------------------------- */

function githubCloneUrl(repoSpec) {
  let r = String(repoSpec || '').trim();
  let m = /^https?:\/\/github\.com\/([^/]+\/[^/#?]+?)(\.git)?([/#?].*)?$/i.exec(r);
  if (m) r = m[1];
  if (!/^[\w.-]+\/[\w.-]+$/.test(r)) throw new Error('Repo no reconocido: usa owner/repo o URL de github.com');
  const tok = process.env.GITHUB_TOKEN || '';
  return { plain: `https://github.com/${r}.git`, auth: tok ? `https://x-access-token:${tok}@github.com/${r}.git` : `https://github.com/${r}.git`, slug: r };
}

/* v228 · qué no se copia NUNCA de la casa a una web publicada, y cuánto como mucho */
const PERSONAL_FIRST = new Set(['history', 'memory', 'data', '.skills', '.bytgon-sync', '.bytgon-video', '.bytgon-music', '.files-lab', '.archivo', '.git', '.github', 'node_modules', '.claude', 'lib', 'api', 'scripts']);
const SKIP_COPY = /(^|\/)(\.git|node_modules|\.bytgon-sync|\.bytgon-video|\.skills|\.archivo)(\/|$)/;
const SECRET_FILE = /(^|\/)(\.env(\.[^/]*)?|token\.json|credentials?\.json|client_secret[^/]*\.json|id_(rsa|dsa|ecdsa|ed25519)[^/]*|\.npmrc|\.netrc|accounts\.local\.json|owners\.json)$|\.(pem|key|p12|p8|pfx|jks|keystore|mobileprovision)$/i;
function maxSourceBytes() { return Math.max(1, Number(process.env.BYTGON_LL_MAX_SOURCE_MB) || 1024) * 1048576; }
function minFreeBytes() { const v = Number(process.env.BYTGON_LL_MIN_FREE_MB); return (Number.isFinite(v) && v >= 0 ? v : 1024) * 1048576; }
/** medir antes de copiar: ni una fuente desmedida ni dejar el disco sin sitio */
function guardSize(m, where, log) {
  const free = LL.freeBytes(where);
  if (m.over || m.bytes > maxSourceBytes()) throw new Error('La fuente pasa de ' + mb(maxSourceBytes()) + ': no se despliega (¿es la carpeta correcta?)');
  if (free != null && free - m.bytes * 2 < minFreeBytes()) throw new Error('No hay disco suficiente: la fuente ocupa ' + mb(m.bytes) + ' y quedan ' + mb(free) + ' libres (se dejan siempre ' + mb(minFreeBytes()) + ')');
  log(`· fuente: ${m.files == null ? '' : m.files + ' archivos, '}${mb(m.bytes)} · disco libre: ${free == null ? '?' : mb(free)}\n`);
}
/** un enlace que apunta FUERA de la versión se quita (una web estática lo serviría: un archivo del sistema, las claves de la casa…) */
function stripOutsideLinks(dir) {
  let n = 0, base = ''; try { base = fs.realpathSync(dir); } catch { return 0; }
  const walk = (d, depth) => {
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const f = path.join(d, e.name);
      if (e.isSymbolicLink()) { let real = ''; try { real = fs.realpathSync(f); } catch {} if (!real || !(real === base || real.startsWith(base + path.sep))) { try { fs.unlinkSync(f); n++; } catch {} } continue; }
      if (e.isDirectory() && e.name !== 'node_modules' && depth < 40) walk(f, depth + 1);
    }
  };
  walk(dir, 0); return n;
}

async function fetchSource(app, relDir, log, zipBuffer) {
  const src = app.source;
  const freeNow = LL.freeBytes(path.dirname(relDir));
  if (freeNow != null && freeNow < minFreeBytes()) throw new Error('No hay disco suficiente para desplegar: quedan ' + mb(freeNow) + ' (se dejan siempre ' + mb(minFreeBytes()) + ')');
  if (src.kind === 'github') {
    const u = githubCloneUrl(src.repo);
    log(`⬇ git clone ${u.slug} (rama ${src.branch})…\n`);
    const r = await run('git', ['clone', '--depth', '1', '--single-branch', '--no-tags', '--branch', src.branch, u.auth, relDir]);
    if (r.code !== 0) throw new Error('git clone falló: ' + (r.err || r.out).slice(0, 600));
    const sha = await run('git', ['-C', relDir, 'rev-parse', 'HEAD']);
    const head = sha.code === 0 ? sha.out.trim() : null;
    await fsp.rm(path.join(relDir, '.git'), { recursive: true, force: true }).catch(() => {});
    guardSize(LL.treeSize(relDir, { cap: maxSourceBytes() }), path.dirname(relDir), log);
    log(`✔ código en el release (${head ? head.slice(0, 7) : '?'})\n`);
    return { sha: head };
  }
  if (src.kind === 'local') {
    /* la carpeta es OBLIGATORIA y nunca es la casa entera ni una zona personal (antes, con la ruta vacía, se copiaba TODO
       —claves, conversaciones y memoria incluidas— a la web publicada) */
    const rootDir = LL.centralRoot();
    const clean = String(src.path || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean || clean.split('/').some((x) => x === '..' || x === '.' || x === '')) throw new Error('Elige una carpeta del proyecto (no la raíz entera): por ejemplo «assets/webs/mi-web»');
    const first = clean.split('/')[0];
    if (PERSONAL_FIRST.has(first) || first.startsWith('.env')) throw new Error('«' + first + '» es una zona interna de la casa y no se publica como web');
    let rootReal = '', real = ''; try { rootReal = fs.realpathSync(rootDir); real = fs.realpathSync(path.join(rootDir, clean)); } catch {}
    if (!real || !(real.startsWith(rootReal + path.sep)) || !fs.statSync(real).isDirectory()) throw new Error('Carpeta no encontrada en la central: /' + clean);
    const skip = (rel, isDir) => SKIP_COPY.test(rel) || (!isDir && SECRET_FILE.test(rel));
    guardSize(LL.treeSize(real, { cap: maxSourceBytes(), skip }), path.dirname(relDir), log);
    log(`⬇ copiando /${clean} del árbol de la central (sin .env ni archivos de claves)…\n`);
    await fsp.cp(real, relDir, {
      recursive: true, verbatimSymlinks: true,
      filter: (f) => { const rel = path.relative(real, f).split(path.sep).join('/'); if (!rel) return true; let st; try { st = fs.lstatSync(f); } catch { return false; } return !skip(rel, st.isDirectory()); },
    });
    log('✔ copia hecha\n');
    return { sha: null };
  }
  if (src.kind === 'zip') {
    if (!zipBuffer || !zipBuffer.length) throw new Error('Falta el ZIP (source.kind=zip)');
    /* cuánto ocupa DESCOMPRIMIDO, antes de descomprimir (un ZIP de 1 MB puede llevar gigas) */
    const tmp = path.join(os.tmpdir(), `bytgon-ll-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.zip`);
    await fsp.writeFile(tmp, zipBuffer, { mode: 0o600 });
    let total = null;
    try { const l = await run('unzip', ['-l', tmp], { timeoutMs: 60e3 }); const m = /^\s*(\d+)\s+(\d+) files?\s*$/m.exec(l.out || ''); if (l.code === 0 && m) total = { bytes: Number(m[1]), files: Number(m[2]), over: Number(m[1]) > maxSourceBytes() }; }
    finally { await fsp.unlink(tmp).catch(() => {}); }
    if (!total) throw new Error('El ZIP no se puede leer');
    guardSize(total, path.dirname(relDir), log);
    log(`⬇ descomprimiendo ZIP (${(zipBuffer.length / 1048576).toFixed(1)}MB)…\n`);
    await extractZip(zipBuffer, relDir);
    log('✔ ZIP extraído\n');
    return { sha: null };
  }
  throw new Error('source.kind desconocido');
}

/* ------------------------------ detección tipo ----------------------------- */

const STATIC_DIRS = ['dist', 'build', 'out', 'public', '_site', 'www'];
function detectApp(relDir, app) {
  let type = app.type;
  let output = app.output_dir || '';
  let pkg = null;
  try { pkg = JSON.parse(fs.readFileSync(path.join(relDir, 'package.json'), 'utf8')); } catch {}
  const hasServer = !!(pkg?.scripts?.start) || fs.existsSync(path.join(relDir, 'server.js')) || fs.existsSync(path.join(relDir, 'index.js'));
  if (type === 'auto') type = (pkg && hasServer && !onlyStaticStart(pkg)) ? 'node' : 'static';
  if (type === 'static' && !output) {
    for (const d of STATIC_DIRS) {
      if (fs.existsSync(path.join(relDir, d, 'index.html'))) { output = d; break; }
    }
    if (!output && fs.existsSync(path.join(relDir, 'index.html'))) output = '.';
    if (!output) output = fs.existsSync(path.join(relDir, STATIC_DIRS[0])) ? STATIC_DIRS[0] : '.';
  }
  return { type, output: output || '.', pkg };
}
function onlyStaticStart(pkg) {
  const s = String(pkg?.scripts?.start || '');
  return /^(serve|http-server|vite preview)/.test(s.trim());
}

/* ------------------------------ procesos ----------------------------------- */

const STATIC_SERVER_SRC = `// Bytgon Launch Lab · micro-servidor estático (v228) — generado, no editar
const http=require('http'),fs=require('fs'),path=require('path');
const DIR=path.resolve(process.env.LL_DIR||'.'),PORT=+(process.env.PORT||8080);
const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.svg':'image/svg+xml','.ico':'image/x-icon','.webp':'image/webp','.txt':'text/plain','.wasm':'application/wasm','.mp4':'video/mp4','.mp3':'audio/mpeg','.woff2':'font/woff2','.map':'application/json'};
http.createServer((req,res)=>{try{
 let p='/';try{p=decodeURIComponent((req.url||'/').split('?')[0]);}catch(e){res.writeHead(400);return res.end();}
 if(p.split('/').some(x=>x.startsWith('.')&&x!=='.well-known')){res.writeHead(404);return res.end('not found');}
 let f=path.normalize(path.join(DIR,p));
 if(f!==DIR&&!f.startsWith(DIR+path.sep)){res.writeHead(403);return res.end();}
 if(fs.existsSync(f)&&fs.statSync(f).isDirectory())f=path.join(f,'index.html');
 if(!fs.existsSync(f))f=path.join(DIR,'index.html');
 if(!fs.existsSync(f)){res.writeHead(404);return res.end('not found');}
 res.setHeader('Content-Type',MIME[path.extname(f).toLowerCase()]||'application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');
 fs.createReadStream(f).pipe(res);
}catch(e){res.writeHead(500);res.end('error');}}).listen(PORT,'127.0.0.1',()=>console.log('[launchlab] static on 127.0.0.1:'+PORT));
`;

/** Reutiliza el puerto histórico de la app SOLO si sigue libre (estabilidad
 *  para nginx); si lo ocupó otro proceso, elige uno nuevo. */
async function ensurePort(want) {
  if (!want) return await chooseFreePort();
  const free = await new Promise((res) => {
    const s = net.createServer(); s.unref();
    s.once('error', () => res(false));
    s.listen(want, '127.0.0.1', () => s.close(() => res(true)));
  });
  return free ? want : await chooseFreePort();
}

function shortId(x) { return String(x || '').replace(/[^A-Za-z0-9]/g, '').slice(-12) || 'x'; }
function unitName(name, kind, relId) { return `bytgon-ll-${name}-${kind}-${shortId(relId)}`; }
function envFileOf(name, kind) { return path.join(LAB_DIR, 'env', `${name}.${kind}.env`); }
function homeOf(name) { const h = path.join(appDir(name), '.home'); fs.mkdirSync(h, { recursive: true }); return h; }
function buildTimeoutMs() { const sec = Number(process.env.BYTGON_LL_BUILD_SEC); return sec > 0 ? sec * 1000 : Math.max(1, Number(process.env.BYTGON_LL_BUILD_MIN) || 20) * 60 * 1000; }   /* (…_SEC: para los bancos) */

/** v228 · instalar dependencias y compilar: código AJENO → aislado, con tiempo máximo, y su salida al registro (no a memoria) */
async function buildSandboxed(app, relDir, relId, logFile, log) {
  const name = app.name; const home = homeOf(name);
  const env = LL.minimalEnv({ appEnv: app.env, home, name, build: true });
  const how = LL.mode() === 'systemd' ? 'aislado: usuario sin privilegios, sin acceso a la casa' : 'entorno mínimo';
  const job = (cmd, args) => LL.runJob({ key: name, unit: unitName(name, 'build', relId + Date.now()), cmd, args, cwd: relDir, env, envFile: envFileOf(name, 'build'), logFile,
    timeoutMs: buildTimeoutMs(), rw: [relDir, home], appsDir: APPS_DIR, appDir: appDir(name) });
  const must = (r, stage) => {
    if (r.canceled) { const e = new Error('Despliegue cancelado'); e.code = 'CANCELED'; throw e; }
    if (r.timedOut) throw new Error(`«${stage}» pasó del tiempo máximo (${buildTimeoutMs() >= 60000 ? Math.round(buildTimeoutMs() / 60000) + ' min' : Math.round(buildTimeoutMs() / 1000) + ' s'}) y se ha parado`);
    if (r.code !== 0) throw new Error(`Falló «${stage}» (código ${r.code}): mira el registro de compilación`);
  };
  LL.giveTo(relDir); LL.giveTo(home);
  let pkg = null; try { pkg = JSON.parse(fs.readFileSync(path.join(relDir, 'package.json'), 'utf8')); } catch {}
  if (pkg) {
    const inst = fs.existsSync(path.join(relDir, 'bun.lockb')) ? ['bun', ['install']]
      : fs.existsSync(path.join(relDir, 'pnpm-lock.yaml')) ? ['pnpm', ['install', '--frozen-lockfile=false']]
        : ['npm', ['install', '--no-audit', '--no-fund']];
    log(`🔧 instalando dependencias con ${inst[0]} (${how})…\n`);
    must(await job(inst[0], inst[1]), inst[0] + ' install');
    if (pkg.scripts && pkg.scripts.build) { log('🔧 compilando (run build)…\n'); must(await job(inst[0] === 'bun' ? 'bun' : 'npm', ['run', 'build']), 'build'); }
  } else log('· sin package.json: no hay nada que compilar\n');
  if (app.build_cmd) { log(`🔧 orden de compilación propia: ${app.build_cmd}\n`); must(await job('bash', ['-c', app.build_cmd]), 'orden de compilación propia'); }
}

/** Arranca una versión en un puerto libre, aislada. NO para la que esté en marcha (eso lo decide quien llama). → { pid, port, unit } */
async function spawnApp(app, relDir, detected, { relId = '' } = {}) {
  const name = app.name;
  const logFile = runLogFile(name);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const port = await ensurePort(app.port);
  const home = homeOf(name);
  const env = LL.minimalEnv({ appEnv: app.env, port, home, name });
  let cmd, args;
  if (detected.type === 'static') {
    const serveFile = path.join(relDir, '_bytgon_serve.cjs');
    fs.writeFileSync(serveFile, STATIC_SERVER_SRC);
    env.LL_DIR = path.resolve(relDir, detected.output === '.' ? '' : detected.output);
    cmd = 'node'; args = ['_bytgon_serve.cjs'];
  } else {
    const pkg = detected.pkg || {};
    if (pkg.scripts?.start) { cmd = 'npm'; args = ['start']; }
    else if (fs.existsSync(path.join(relDir, 'server.js'))) { cmd = 'node'; args = ['server.js']; }
    else if (fs.existsSync(path.join(relDir, 'index.js'))) { cmd = 'node'; args = ['index.js']; }
    else throw new Error('App node sin script start ni server.js/index.js');
  }
  LL.giveTo(relDir); LL.giveTo(home);
  const rid = relId || path.basename(relDir);
  appendLog(logFile, `\n===== ${new Date().toISOString()} · ${name} · ${cmd} ${args.join(' ')} · puerto ${port} · ${LL.mode() === 'systemd' ? 'aislada' : 'entorno mínimo'} =====\n`);
  const p = LL.startProc({ unit: unitName(name, 'run', rid + Date.now()), cmd, args, cwd: relDir, env, envFile: envFileOf(name, 'run-' + shortId(rid)), logFile,
    keepAlive: app.keep_alive !== false, rw: [relDir, home], appsDir: APPS_DIR, appDir: appDir(name) });
  return { pid: p.pid, port, unit: p.unit };
}
/** ¿está viva la app que dice el registro? */
function appAlive(a) { return LL.procAlive({ unit: a.unit, pid: a.pid }); }

function healthCheck(port, tries = Math.max(3, Number(process.env.BYTGON_LL_HEALTH_TRIES) || 30), delayMs = 700) {
  return new Promise((resolve) => {
    let n = 0;
    const attempt = () => {
      n++;
      const req = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2500 }, (res) => {
        res.resume(); resolve({ ok: true, status: res.statusCode });
      });
      req.on('timeout', () => { req.destroy(); next(); });
      req.on('error', next);
      function next() { if (n >= tries) resolve({ ok: false }); else setTimeout(attempt, delayMs); }
    };
    attempt();
  });
}

/* --------------------------------- nginx ----------------------------------- */

function vhostName(name) { return `bytgon-app-${name}`; }
function buildAppVhost(app, detected, relDir) {
  const domains = (app.domains || []).join(' ');
  const port = app.port;
  if (detected.type === 'static') {
    const root = path.join(currentLink(app.name), detected.output === '.' ? '' : detected.output);
    return `# Auto-generated by Bytgon Launch Lab v228 — do not edit
server {
    listen 80;
    listen [::]:80;
    server_name ${domains};
    root ${JSON.stringify(root)};
    index index.html;
    client_max_body_size 200m;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location ~ /\\.(?!well-known) { deny all; }
    location / { try_files $uri $uri/ /index.html; }
    # tag:bytgon-launchlab=${app.name}
}
`;
  }
  return `# Auto-generated by Bytgon Launch Lab v66 — do not edit
server {
    listen 80;
    listen [::]:80;
    server_name ${domains};
    client_max_body_size 200m;
    location /.well-known/acme-challenge/ { root /var/www/html; }
    location / {
        proxy_pass http://127.0.0.1:${Number(port) || 8080};
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 600s;
        proxy_buffering off;
    }
    # tag:bytgon-launchlab=${app.name}
}
`;
}
/* v228 · dónde vive nginx (BYTGON_NGINX_DIR = carpeta de pruebas: se escriben los archivos y NO se llama a nginx ni a certbot) */
function nginxDirs() { const b = process.env.BYTGON_NGINX_DIR || '/etc/nginx'; return { avail: path.join(b, 'sites-available'), enabled: path.join(b, 'sites-enabled'), dry: !!process.env.BYTGON_NGINX_DIR || String(process.env.BYTGON_DOMAIN_TEST || '') === '1' }; }
/** ¿otro vhost (que no es el de esta app) sirve ya ese nombre? → su archivo, o null */
function domainTakenBy(domain, self) {
  const { enabled } = nginxDirs(); let list = []; try { list = fs.readdirSync(enabled); } catch { return null; }
  for (const f of list) {
    if (f === vhostName(self) + '.conf') continue;
    let t = ''; try { t = fs.readFileSync(path.join(enabled, f), 'utf8'); } catch { continue; }
    for (const m of t.matchAll(/^\s*server_name\s+([^;]+);/gm)) if (m[1].trim().split(/\s+/).includes(domain)) return f;
  }
  return null;
}
async function applyVhost(app, detected, relDir, log) {
  if (!(app.domains || []).length) return { skipped: 'sin dominio' };
  const N = nginxDirs();
  if (!N.dry) { const which = await run('which', ['nginx']); if (which.code !== 0) { log('⚠ nginx no instalado — la app queda en su puerto\n'); return { skipped: 'nginx no instalado' }; } }
  /* un nombre, un dueño: si ese dominio ya lo sirve otro sitio de este servidor, el Launch Lab no escribe encima */
  for (const d of app.domains) { const other = domainTakenBy(d, app.name); if (other) { log(`⚠ ${d} ya lo sirve otro sitio de este servidor (${other}): no se toca. Quítalo de allí o usa otro nombre.\n`); return { ok: false, error: `${d} ya lo sirve otro sitio de este servidor (${other})`, conflict: other }; } }
  const target = path.join(N.avail, vhostName(app.name) + '.conf');
  const link = path.join(N.enabled, vhostName(app.name) + '.conf');
  let backup = null;
  try { backup = await fsp.readFile(target, 'utf8'); } catch {}
  await fsp.mkdir(N.avail, { recursive: true }).catch(() => {});
  await fsp.mkdir(N.enabled, { recursive: true }).catch(() => {});
  await fsp.writeFile(target, buildAppVhost(app, detected, relDir), { mode: 0o644 });
  try { await fsp.symlink(target, link); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  if (N.dry) { log(`✔ vhost escrito para ${app.domains.join(', ')} (modo de pruebas: no se recarga nginx)\n`); return { ok: true, conf: target, dry: true }; }
  const test = await run('nginx', ['-t']);
  if (test.code !== 0) {
    if (backup !== null) await fsp.writeFile(target, backup); else { await fsp.unlink(target).catch(() => {}); await fsp.unlink(link).catch(() => {}); }
    log('⚠ nginx -t falló: ' + test.err.slice(0, 300) + '\n');
    return { ok: false, error: 'nginx -t: ' + test.err.slice(0, 300) };
  }
  let rel = await run('systemctl', ['reload', 'nginx']);
  if (rel.code !== 0) rel = await run('nginx', ['-s', 'reload']);
  log(rel.code === 0 ? `✔ vhost activo para ${app.domains.join(', ')}\n` : '⚠ nginx reload falló\n');
  // HTTPS best-effort (no bloquea el deploy) — y se dice lo que pasó de verdad
  let https = app.domains.every((d) => certFor(d));
  const cb = await run('which', ['certbot']);
  if (!https && cb.code === 0) {
    log('🔐 intentando HTTPS con certbot…\n');
    const args = ['--nginx', '--non-interactive', '--agree-tos', '--register-unsafely-without-email', '--redirect'];
    for (const d of app.domains) args.push('-d', d);
    const c = await run('certbot', args, { timeoutMs: 3 * 60 * 1000 });
    https = app.domains.every((d) => certFor(d));
    log(https ? '✔ HTTPS activo\n' : ('ℹ sin HTTPS todavía (se sirve por http): ' + (c.err || c.out).trim().split('\n').slice(-2).join(' ').slice(0, 220) + '\n'));
  }
  return { ok: true, conf: target, https };
}

/* --------------------------------- deploy ---------------------------------- */

const _deployBusy = new Set();

/* v67 — ¿hay un deploy en curso? (para el modo asíncrono del panel) */
export function isDeploying(name) {
  try { return _deployBusy.has(safeName(name)); } catch { return false; }
}

const _cancel = new Set();
const _deployRel = new Map();   /* v229 · la versión que se está desplegando ahora (para seguir SU registro en vivo) */
/** v228 · cancelar un despliegue en curso (para la compilación entera; la versión que estaba en marcha no se toca) */
export function cancelDeploy(name) {
  name = safeName(name);
  if (!_deployBusy.has(name)) return { ok: false, error: 'No hay ningún despliegue en curso de ' + name };
  _cancel.add(name); LL.cancelJob(name);
  return { ok: true, canceling: name };
}
function checkCancel(name) { if (_cancel.has(name)) { const e = new Error('Despliegue cancelado'); e.code = 'CANCELED'; throw e; } }
async function pointCurrent(name, relDir) {
  const cur = currentLink(name);
  const tmpLink = cur + '.tmp-' + Date.now();
  await fsp.symlink(relDir, tmpLink).catch(async (e) => { if (e.code === 'EEXIST') { await fsp.unlink(tmpLink); await fsp.symlink(relDir, tmpLink); } else throw e; });
  await fsp.rename(tmpLink, cur);
}

export async function deployApp(name, { zipBase64 } = {}) {
  assertVps('deployApp');
  name = safeName(name);
  if (_deployBusy.has(name)) return { ok: false, error: 'Ya hay un deploy en curso de ' + name };
  _deployBusy.add(name); _cancel.delete(name);
  const relId = nowId();
  _deployRel.set(name, relId);
  const logFile = buildLogFile(name, relId);
  const log = (s) => appendLog(logFile, s);
  const relDir = path.join(releasesDir(name), relId);
  let fresh = null;   /* la versión nueva, mientras no sea «la buena» */
  try {
    const reg = loadReg();
    const app = reg.apps[name];
    if (!app) throw new Error('App no registrada: ' + name);
    await fsp.mkdir(relDir, { recursive: true });
    log(`===== LAUNCH LAB deploy ${name} · release ${relId} · motor ${LL.LL_BUILD} (${LL.mode() === 'systemd' ? 'aislado' : 'entorno mínimo'}) =====\n`);

    // 1) fuente (medida antes de copiar; sin enlaces que apunten fuera)
    const zipBuffer = zipBase64 ? Buffer.from(String(zipBase64).replace(/\s+/g, ''), 'base64') : null;
    const src = await fetchSource(app, relDir, log, zipBuffer);
    const cut = stripOutsideLinks(relDir); if (cut) log(`· ${cut} enlace(s) que apuntaban fuera de la app: quitados\n`);
    checkCancel(name);

    // 2) compilar: código ajeno → aislado, con tiempo máximo
    await buildSandboxed(app, relDir, relId, logFile, log);
    stripOutsideLinks(relDir);
    checkCancel(name);

    // 3) arrancar la versión NUEVA en otro puerto, sin tocar la que está en marcha
    const detected = detectApp(relDir, app);
    log(`🔎 tipo: ${detected.type}${detected.type === 'static' ? ' · salida: ' + detected.output : ''}\n`);
    const old = { unit: app.unit || null, pid: app.pid || null, alive: appAlive(app) };
    fresh = await spawnApp(app, relDir, detected, { relId });
    log(`▶ versión nueva en el puerto ${fresh.port}${fresh.unit ? ' (unidad ' + fresh.unit + ')' : ' (pid ' + fresh.pid + ')'}\n`);
    const health = await healthCheck(fresh.port);
    checkCancel(name);
    if (!health.ok) {
      /* si la nueva no responde NO se cambia nada: la anterior sigue sirviendo */
      await LL.stopProc(fresh); fresh = null;
      throw new Error('La versión nueva no respondió' + (old.alive ? ': la anterior sigue en marcha, sin cambios' : '') + ' (mira el registro de ejecución)');
    }
    log(`✔ salud OK (HTTP ${health.status})\n`);

    // 4) current → la nueva (atómico) y nginx al puerto nuevo…
    app.pid = fresh.pid; app.port = fresh.port; app.unit = fresh.unit; app.kind_detected = detected.type;
    await pointCurrent(name, relDir);
    const vhost = await applyVhost(app, detected, relDir, log);
    // 5) …y solo entonces se para la anterior
    if (old.alive) { await LL.stopProc(old); log('■ versión anterior parada (sin corte)\n'); }
    fresh = null;

    // 6) registro + retención
    app.releases = [...(app.releases || []), { id: relId, at: new Date().toISOString(), sha: src.sha, ok: true, type: detected.type, output: detected.output }].slice(-30);
    app.current = relId;
    if (src.sha) app.auto_deploy.last_sha = src.sha;
    app.updatedAt = new Date().toISOString();
    reg.apps[name] = app;
    saveReg(reg);
    await pruneReleases(name, app);
    const u = appUrls(app);
    log(`✅ DEPLOY OK · ${u.url || u.local || 'sin dirección aún'}${u.note ? ' · ' + u.note : ''}\n`);
    return { ok: true, app: publicApp(app), release: relId, health, vhost, url: u.url, local_url: u.local, build_log: tailFile(logFile, 20 * 1024) };
  } catch (e) {
    const canceled = !!(e && e.code === 'CANCELED');
    if (fresh) { try { await LL.stopProc(fresh); } catch {} }
    log((canceled ? '⏹ ' : '❌ ') + String(e?.message || e) + '\n');
    /* la versión que no llegó a ser la buena no se queda ocupando disco */
    try { let cur = ''; try { cur = fs.realpathSync(currentLink(name)); } catch {} if (fs.existsSync(relDir) && cur !== fs.realpathSync(relDir)) await fsp.rm(relDir, { recursive: true, force: true }); } catch {}
    try {
      const reg = loadReg(); const app = reg.apps[name];
      if (app) { app.releases = [...(app.releases || []), { id: relId, at: new Date().toISOString(), ok: false, canceled: canceled || undefined, error: String(e?.message || e).slice(0, 300) }].slice(-30); saveReg(reg); }
    } catch {}
    return { ok: false, canceled, error: String(e?.message || e), release: relId, build_log: tailFile(logFile, 20 * 1024) };
  } finally { _deployBusy.delete(name); _cancel.delete(name); _deployRel.delete(name); }
}

async function pruneReleases(name, app) {
  try {
    const dir = releasesDir(name);
    const keep = new Set((app.releases || []).filter((r) => r.ok !== false).slice(-KEEP_RELEASES).map((r) => r.id));
    keep.add(app.current);
    for (const d of await fsp.readdir(dir)) {
      if (!keep.has(d)) await fsp.rm(path.join(dir, d), { recursive: true, force: true }).catch(() => {});
    }
  } catch {}
}

export async function rollbackApp(name, releaseId) {
  assertVps('rollbackApp');
  name = safeName(name);
  const reg = loadReg();
  const app = reg.apps[name];
  if (!app) throw new Error('App no registrada: ' + name);
  const relDir = path.join(releasesDir(name), String(releaseId || '').replace(/[^A-Za-z0-9._-]/g, ''));
  if (!releaseId || !fs.existsSync(relDir)) throw new Error('Release no disponible en disco: ' + releaseId + ' (solo se conservan las últimas ' + KEEP_RELEASES + ')');
  const detected = detectApp(relDir, app);
  const old = { unit: app.unit || null, pid: app.pid || null, alive: appAlive(app) };
  const proc = await spawnApp(app, relDir, detected, { relId: releaseId });
  const health = await healthCheck(proc.port);
  if (!health.ok) { await LL.stopProc(proc); throw new Error('Esa versión no respondió al arrancar: no se ha cambiado nada'); }
  app.pid = proc.pid; app.port = proc.port; app.unit = proc.unit; app.kind_detected = detected.type;
  await pointCurrent(name, relDir);
  app.current = releaseId; app.updatedAt = new Date().toISOString();
  saveReg(reg);
  await applyVhost(app, detected, relDir, () => {});
  if (old.alive) await LL.stopProc(old);
  return { ok: true, app: publicApp(app), health, note: 'Rollback instantáneo a ' + releaseId };
}

/* ----------------------------- start/stop/logs ----------------------------- */

export async function stopApp(name) {
  assertVps('stopApp');
  name = safeName(name);
  const reg = loadReg(); const app = reg.apps[name];
  if (!app) throw new Error('App no registrada: ' + name);
  /* v228 · se para la app ENTERA: la unidad, o el grupo de procesos (antes solo el proceso padre: con `npm start` el hijo seguía vivo) */
  if (appAlive(app)) await LL.stopProc({ unit: app.unit, pid: app.pid });
  const r2 = loadReg(); const a2 = r2.apps[name] || app;
  a2.pid = null; a2.unit = null; a2.keep_alive = false; a2.updatedAt = new Date().toISOString();
  r2.apps[name] = a2; saveReg(r2);
  return { ok: true, stopped: name };
}
export async function startApp(name) {
  assertVps('startApp');
  name = safeName(name);
  const reg = loadReg(); const app = reg.apps[name];
  if (!app) throw new Error('App no registrada: ' + name);
  const relDir = fs.existsSync(currentLink(name)) ? fs.realpathSync(currentLink(name)) : null;
  if (!relDir) throw new Error('Sin release desplegado aún — haz un deploy primero');
  if (appAlive(app)) return { ok: true, app: publicApp(app), note: 'Ya estaba en marcha' };
  const detected = detectApp(relDir, app);
  app.keep_alive = true;
  const proc = await spawnApp(app, relDir, detected, { relId: path.basename(relDir) });
  app.pid = proc.pid; app.port = proc.port; app.unit = proc.unit; app.updatedAt = new Date().toISOString();
  saveReg(reg);
  await applyVhost(app, detected, relDir, () => {}).catch(() => {});
  const health = await healthCheck(proc.port, 12);   /* v228: se espera un momento a que escuche, y se dice */
  return { ok: true, app: publicApp(app), health, note: health.ok ? '' : 'Arrancada, pero todavía no responde: mira el registro de ejecución' };
}
export async function deleteApp(name, { removeFiles = true } = {}) {
  assertVps('deleteApp');
  name = safeName(name);
  const reg = loadReg(); const app = reg.apps[name];
  if (!app) return { ok: true, already: true };
  if (_deployBusy.has(name)) { _cancel.add(name); LL.cancelJob(name); }
  if (appAlive(app)) await LL.stopProc({ unit: app.unit, pid: app.pid });
  const N = nginxDirs(); let had = false;
  for (const f of [path.join(N.enabled, vhostName(name) + '.conf'), path.join(N.avail, vhostName(name) + '.conf')]) {
    await fsp.unlink(f).then(() => { had = true; }).catch(() => {});
  }
  if (had && !N.dry) await run('systemctl', ['reload', 'nginx']).catch(() => {});
  if (removeFiles) await fsp.rm(appDir(name), { recursive: true, force: true }).catch(() => {});
  try { for (const f of fs.readdirSync(path.join(LAB_DIR, 'env'))) if (f.startsWith(name + '.')) fs.unlinkSync(path.join(LAB_DIR, 'env', f)); } catch {}
  const r2 = loadReg(); delete r2.apps[name];
  saveReg(r2);
  return { ok: true, deleted: name };
}
/** El registro de una compilación o de la ejecución. Con `from` (posición en bytes) devuelve solo lo nuevo: para seguirlo en vivo. */
export function appLogs(name, { kind = 'build', release, maxBytes = 60 * 1024, from = null } = {}) {
  name = safeName(name);
  let file, rel;
  if (kind === 'run') file = runLogFile(name);
  else {
    const app = loadReg().apps[name];
    rel = release || _deployRel.get(name) || app?.current || (app?.releases || []).slice(-1)[0]?.id;   /* v229: el despliegue en curso, si lo hay */
    if (!rel) return { ok: true, kind, log: '', next: 0, size: 0, deploying: _deployBusy.has(name) };
    file = buildLogFile(name, String(rel).replace(/[^A-Za-z0-9._-]/g, ''));
  }
  let size = 0; try { size = fs.statSync(file).size; } catch {}
  const f = Number(from);
  if (from != null && from !== '' && Number.isFinite(f) && f >= 0) {
    const start = Math.min(f, size); const len = Math.min(size - start, maxBytes); let log = '';
    let end = 0;
    if (len > 0) { try { const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, start); fs.closeSync(fd);
      /* cada trozo acaba en un carácter ENTERO (un emoji o una tilde ocupan varios bytes: cortados por la mitad saldrían rotos) */
      end = len; let i = end - 1; while (i >= 0 && i >= end - 4 && (buf[i] & 0xC0) === 0x80) i--;
      if (i >= 0 && buf[i] >= 0xC0) { const need = buf[i] >= 0xF0 ? 4 : buf[i] >= 0xE0 ? 3 : 2; if (end - i < need && start + len < size) end = i; }
      log = buf.subarray(0, end).toString('utf8'); } catch {} }
    return { ok: true, kind, release: rel, log, next: start + end, size, deploying: _deployBusy.has(name) };
  }
  return { ok: true, kind, release: rel, log: tailFile(file, maxBytes), next: size, size, deploying: _deployBusy.has(name) };
}

/* -------------------------------- supervisor -------------------------------- */

let _supBusy = false;
/** Aplica un mini-parche al registro RE-LEYÉNDOLO (evita pisar deploys concurrentes). */
function patchReg(name, fn) {
  const reg = loadReg();
  const app = reg.apps[name];
  if (!app) return;
  fn(app);
  saveReg(reg);
}
export async function superviseApps() {
  if (!isVps() || _supBusy) return;
  _supBusy = true;
  try {
    const snapshot = Object.values(loadReg().apps);
    for (const app of snapshot) {
      if (_deployBusy.has(app.name)) continue;
      // keep-alive: revivir procesos caídos desde current
      if (app.keep_alive && app.current && !appAlive(app)) {
        try {
          const relDir = fs.realpathSync(currentLink(app.name));
          const detected = detectApp(relDir, app);
          const proc = await spawnApp(app, relDir, detected, { relId: path.basename(relDir) });
          patchReg(app.name, (a) => { a.pid = proc.pid; a.port = proc.port; a.unit = proc.unit; });
          appendLog(runLogFile(app.name), `\n[supervisor] ${new Date().toISOString()} · revivido pid ${proc.pid}\n`);
        } catch (e) { appendLog(runLogFile(app.name), `\n[supervisor] no pude revivir: ${e.message}\n`); }
      }
      // auto-deploy por sondeo de GitHub (sin webhooks que configurar)
      const ad = app.auto_deploy || {};
      if (ad.enabled && app.source?.kind === 'github' && Date.now() - (ad.last_check || 0) >= (ad.every_min || 5) * 60e3) {
        patchReg(app.name, (a) => { a.auto_deploy = { ...(a.auto_deploy || {}), last_check: Date.now() }; });
        try {
          const u = githubCloneUrl(app.source.repo);
          const r = await run('git', ['ls-remote', u.auth, 'refs/heads/' + (app.source.branch || 'main')], { timeoutMs: 30e3 });
          const sha = r.code === 0 ? (r.out.split(/\s/)[0] || '').trim() : null;
          if (sha && sha !== ad.last_sha) {
            appendLog(buildLogFile(app.name, 'auto'), `\n[auto-deploy] ${new Date().toISOString()} · commit nuevo ${sha.slice(0, 7)} → deploy\n`);
            deployApp(app.name).catch(() => {});
          }
        } catch {}
      }
    }
  } finally { _supBusy = false; }
}

export function launchLabStatus() {
  const apps = isVps() ? listApps() : [];
  return {
    ok: true, is_vps: isVps(), apps_root: APPS_DIR, apps_count: apps.length, build: LL.LL_BUILD, sandbox: LL.mode(), sandbox_user: LL.mode() === 'systemd' ? LL.sandboxUser() : null,
    running: apps.filter((a) => a.running).length, server_ip: isVps() ? serverIp() : null,
  };
}
