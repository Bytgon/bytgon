// lib/ll-run.js — 🚀 LAUNCH LAB · cómo se ejecuta el código AJENO (v228)
// ============================================================================
// Lo que despliega el Launch Lab no es código de Bytgon: es el repositorio, la
// carpeta o el ZIP de quien sea, y su `npm install` ejecuta guiones de cientos
// de paquetes. Esta es la ÚNICA puerta por la que ese código se ejecuta:
//
//   · ENTORNO MÍNIMO: PATH, HOME propio, LANG, PORT y las variables que el
//     dueño le puso a ESA app. Nunca las de la casa (claves de IA, testigos,
//     secretos del servidor…).
//   · EN UN SERVIDOR (root + systemd): cada compilación y cada app es una
//     unidad transitoria de systemd con un usuario SIN privilegios, la carpeta
//     de Bytgon inaccesible, las demás apps invisibles, el sistema de solo
//     lectura salvo su carpeta, sin /home ni /root, y con límites de memoria,
//     procesos y CPU. Parar la unidad para TODO su árbol de procesos, y las
//     apps sobreviven al reinicio de Bytgon.
//   · EN UN ORDENADOR (sin root o sin systemd): mismo usuario, entorno mínimo
//     y grupo de procesos propio (parar mata el grupo entero).
//
// Sin dependencias. No toca la red. No lee el .env.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

export const LL_BUILD = '228.0';
const DEF_USER = 'bytgon-apps';
const BASE_PATH = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const inside = (a, b) => a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep);

/** Dónde se busca `node`, `npm`… dentro del aislamiento: el sistema, y la carpeta del node que mueve Bytgon si no es de un usuario. */
export function safePath() {
  const d = path.dirname(process.execPath);
  const hidden = mode() === 'systemd' && (inside(d, '/root') || inside(d, '/home'));   /* aislada, la app no ve /root ni /home */
  return (BASE_PATH.split(':').includes(d) || hidden) ? BASE_PATH : d + ':' + BASE_PATH;
}
export function centralRoot() { return path.resolve(process.env.BYTGON_PROJECT_ROOT || process.cwd()); }
function have(bin) { try { return spawnSync('which', [bin], { encoding: 'utf8', env: { PATH: BASE_PATH } }).status === 0; } catch { return false; } }

let _mode = null;
/** 'systemd' (servidor: aislamiento completo) o 'plain' (ordenador: entorno mínimo y grupo de procesos). */
export function mode() {
  const force = String(process.env.BYTGON_LL_SANDBOX || '').toLowerCase();
  if (force === 'off' || force === 'plain') return 'plain';
  if (_mode) return _mode;
  const root = typeof process.getuid === 'function' && process.getuid() === 0;
  _mode = (process.platform === 'linux' && root && fs.existsSync('/run/systemd/system') && have('systemd-run') && have('systemctl')) ? 'systemd' : 'plain';
  return _mode;
}

/* ───────────── el usuario sin privilegios de las apps ───────────── */
export function sandboxUser() { return String(process.env.BYTGON_LL_USER || DEF_USER).replace(/[^A-Za-z0-9_-]/g, '') || DEF_USER; }
function idOf(user) {
  const u = spawnSync('id', ['-u', user], { encoding: 'utf8' }); const g = spawnSync('id', ['-g', user], { encoding: 'utf8' });
  return (u.status === 0 && g.status === 0) ? { uid: Number(String(u.stdout).trim()), gid: Number(String(g.stdout).trim()) } : null;
}
let _ids = null;
/** Devuelve { user, uid, gid } (lo crea la primera vez, solo en un servidor). null en modo 'plain'. */
export function ensureUser() {
  if (mode() !== 'systemd') return null;
  if (_ids) return _ids;
  const user = sandboxUser(); let ids = idOf(user);
  if (!ids && user === DEF_USER) {
    spawnSync('useradd', ['--system', '--no-create-home', '--home-dir', '/nonexistent', '--shell', '/usr/sbin/nologin', user], { encoding: 'utf8' });
    ids = idOf(user);
  }
  if (!ids || !ids.uid) throw new Error('No hay un usuario sin privilegios para las apps («' + user + '»): no se ejecuta nada como root');
  _ids = { user, ...ids }; return _ids;
}
/** La carpeta de una versión pasa a ser del usuario de las apps: es lo único donde puede escribir. */
export function giveTo(dir) {
  const ids = ensureUser(); if (!ids) return false;
  return spawnSync('chown', ['-R', ids.uid + ':' + ids.gid, dir]).status === 0;
}

/* ───────────── el entorno ───────────── */
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
/** El entorno de una compilación o de una app: lo mínimo + lo que el dueño le puso a ESA app. Nada de la casa. */
export function minimalEnv({ appEnv = {}, port = null, home = '/tmp', name = '', build = false } = {}) {
  const env = { PATH: safePath(), HOME: home, LANG: 'C.UTF-8', npm_config_cache: path.join(home, '.npm'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' };
  if (build) env.CI = '1'; else env.NODE_ENV = 'production';      /* al compilar no se fija NODE_ENV: hacen falta las dependencias de desarrollo */
  if (port) env.PORT = String(port);
  if (name) env.LL_APP = name;
  for (const [k, v] of Object.entries(appEnv || {})) if (ENV_NAME.test(k) && typeof v === 'string') env[k] = v;
  return env;
}
/** Las variables de una unidad viajan en un archivo que solo lee root (nunca en la línea de órdenes, que se ve con `ps`). */
export function writeEnvFile(file, env) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const esc = (v) => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, '\\n') + '"';
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, Object.entries(env || {}).filter(([k]) => ENV_NAME.test(k)).map(([k, v]) => k + '=' + esc(v)).join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  return file;
}

/* ───────────── las propiedades del aislamiento (modo systemd) ───────────── */
export function sandboxProps({ cwd, rw = [], appsDir = '', appDir = '', limits = {} } = {}) {
  const ids = ensureUser(); const central = centralRoot(); const p = [];
  const add = (k, v) => { p.push('-p', k + '=' + v); };
  const all = [cwd, ...rw, appDir].filter(Boolean);
  add('User', ids.user); add('Group', String(ids.gid)); add('WorkingDirectory', cwd); add('UMask', '0022');
  add('NoNewPrivileges', 'yes'); add('ProtectSystem', 'strict'); add('PrivateDevices', 'yes');
  add('ProtectKernelTunables', 'yes'); add('ProtectKernelModules', 'yes'); add('ProtectControlGroups', 'yes');
  add('RestrictSUIDSGID', 'yes'); add('LockPersonality', 'yes'); add('TimeoutStopSec', '8');
  add('ProtectHome', all.some((d) => inside(d, '/home') || inside(d, '/root')) ? 'no' : 'yes');
  add('PrivateTmp', all.some((d) => inside(d, '/tmp') || inside(d, '/var/tmp')) ? 'no' : 'yes');
  /* las demás apps, invisibles: de la carpeta de apps solo se ve la propia */
  if (appsDir && appDir && inside(appDir, appsDir) && appDir !== appsDir) { add('TemporaryFileSystem', appsDir + ':ro'); add('BindPaths', appDir); }
  for (const d of rw) add('ReadWritePaths', d);
  /* la casa, invisible (salvo que la app viva DENTRO de la casa: una instalación de pruebas) */
  if (central && central !== '/' && fs.existsSync(central) && !all.some((d) => inside(d, central))) add('InaccessiblePaths', central);
  add('MemoryMax', String(limits.memory || process.env.BYTGON_LL_MEMORY || '1G'));
  add('TasksMax', String(limits.tasks || process.env.BYTGON_LL_TASKS || 512));
  add('CPUQuota', String(limits.cpu || process.env.BYTGON_LL_CPU || '200%'));
  if (String(process.env.BYTGON_LL_NET || '') === 'local') { add('IPAddressDeny', 'any'); add('IPAddressAllow', 'localhost'); }   /* bancos de pruebas: sin salida */
  return p;
}
const SD_ENV = () => ({ PATH: safePath(), LANG: 'C.UTF-8' });
function sysctl(args) { return new Promise((resolve) => { const c = spawn('systemctl', args, { stdio: ['ignore', 'pipe', 'ignore'], env: SD_ENV() }); let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('error', () => resolve({ code: -1, out })); c.on('close', (code) => resolve({ code, out })); }); }

/* ───────────── un trabajo que termina (instalar dependencias, compilar) ───────────── */
const _jobs = new Map();
/** Lanza una orden aislada y espera. La salida va al registro (archivo), nunca a memoria. → { code, canceled, timedOut } */
export function runJob({ key = '', unit = '', cmd, args = [], cwd, env = {}, envFile = '', logFile, timeoutMs = 20 * 60 * 1000, rw = [], appsDir = '', appDir = '' } = {}) {
  return new Promise((resolve) => {
    let fd = null; try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fd = fs.openSync(logFile, 'a'); } catch {}
    const stdio = ['ignore', fd ?? 'ignore', fd ?? 'ignore'];
    let child = null, canceled = false, timedOut = false, done = false; const sys = mode() === 'systemd';
    const finish = (code) => { if (done) return; done = true; clearTimeout(t); if (key) _jobs.delete(key); if (fd != null) { try { fs.closeSync(fd); } catch {} } if (sys && envFile) { try { fs.unlinkSync(envFile); } catch {} } resolve({ code, canceled, timedOut }); };
    const kill = () => { if (sys) sysctl(['stop', unit]); else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} } } };
    const t = setTimeout(() => { timedOut = true; kill(); }, timeoutMs + (sys ? 4000 : 0));
    try {
      if (sys) {
        writeEnvFile(envFile, env);
        child = spawn('systemd-run', ['--quiet', '--wait', '--collect', '--pipe', '--unit', unit, ...sandboxProps({ cwd, rw, appsDir, appDir }), '-p', 'EnvironmentFile=' + envFile, '-p', 'RuntimeMaxSec=' + Math.ceil(timeoutMs / 1000), '--', cmd, ...args], { stdio, env: SD_ENV() });
      } else child = spawn(cmd, args, { cwd, env, stdio, detached: true });
    } catch (e) { if (fd != null) { try { fs.writeSync(fd, '\n[launch lab] no se pudo lanzar: ' + String(e && e.message || e) + '\n'); } catch {} } return finish(-1); }
    if (key) _jobs.set(key, { cancel: () => { canceled = true; kill(); } });
    child.on('error', (e) => { if (fd != null) { try { fs.writeSync(fd, '\n[launch lab] no se pudo lanzar «' + cmd + '»: ' + String(e && e.message || e) + '\n'); } catch {} } finish(-1); });
    child.on('close', (code) => finish(code == null ? -1 : code));
  });
}
export function cancelJob(key) { const j = _jobs.get(key); if (!j) return false; j.cancel(); return true; }
export function jobRunning(key) { return _jobs.has(key); }

/* ───────────── un proceso que se queda (la app) ───────────── */
export function unitPid(unit) { const r = spawnSync('systemctl', ['show', unit, '-p', 'MainPID', '--value'], { encoding: 'utf8', env: SD_ENV() }); return Number(String(r.stdout || '').trim()) || null; }
export function unitActive(unit) { if (!unit) return false; const r = spawnSync('systemctl', ['is-active', unit], { encoding: 'utf8', env: SD_ENV() }); return /^(active|activating|reloading)/.test(String(r.stdout || '').trim()); }
/** Arranca la app. → { unit, pid } (unit = null en modo 'plain') */
export function startProc({ unit = '', cmd, args = [], cwd, env = {}, envFile = '', logFile, keepAlive = false, rw = [], appsDir = '', appDir = '' } = {}) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  if (mode() === 'systemd') {
    writeEnvFile(envFile, env);
    const a = ['--quiet', '--collect', '--unit', unit, ...sandboxProps({ cwd, rw, appsDir, appDir }), '-p', 'EnvironmentFile=' + envFile, '-p', 'StandardOutput=append:' + logFile, '-p', 'StandardError=append:' + logFile];
    if (keepAlive) a.push('-p', 'Restart=on-failure', '-p', 'RestartSec=3');
    const r = spawnSync('systemd-run', [...a, '--', cmd, ...args], { encoding: 'utf8', env: SD_ENV() });
    if (r.status !== 0) throw new Error('no se pudo arrancar la app aislada: ' + String(r.stderr || r.stdout || r.error || '').trim().slice(0, 300));
    return { unit, pid: unitPid(unit) };
  }
  const out = fs.openSync(logFile, 'a');
  const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', out, out] });
  child.on('error', () => {}); child.unref(); try { fs.closeSync(out); } catch {}
  return { unit: null, pid: child.pid || null };
}
let _alive = new Map();
/** ¿Sigue viva? (en modo systemd se pregunta por la unidad; el resultado vale 1,5 s) */
export function procAlive({ unit = null, pid = null } = {}) {
  if (unit && mode() === 'systemd') {
    const c = _alive.get(unit); if (c && Date.now() - c.t < 1500) return c.v;
    const v = unitActive(unit); _alive.set(unit, { t: Date.now(), v }); if (_alive.size > 200) _alive = new Map(); return v;
  }
  if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; }
}
/** Para la app ENTERA (la unidad, o el grupo de procesos). */
export async function stopProc({ unit = null, pid = null } = {}, { graceMs = 4000 } = {}) {
  if (unit && mode() === 'systemd') { _alive.delete(unit); await sysctl(['stop', unit]); return true; }
  if (!pid) return false;
  const sig = (s) => { try { process.kill(-pid, s); return true; } catch { try { process.kill(pid, s); return true; } catch { return false; } } };
  if (!sig('SIGTERM')) return false;
  const t0 = Date.now();
  while (Date.now() - t0 < graceMs) { try { process.kill(pid, 0); } catch { return true; } await new Promise((r) => setTimeout(r, 120)); }
  sig('SIGKILL'); return true;
}

/* ───────────── medir antes de copiar ───────────── */
export function freeBytes(dir) { try { const s = fs.statfsSync(dir); return Number(s.bavail) * Number(s.bsize); } catch { return null; } }
/** Tamaño de un árbol sin seguir enlaces. Para en cuanto pasa de `cap`. skip(rel, esCarpeta) deja fuera lo que no se va a copiar. */
export function treeSize(dir, { cap = Infinity, skip = () => false } = {}) {
  let bytes = 0, files = 0, over = false;
  const walk = (d, rel) => {
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (over) return; const r = rel ? rel + '/' + e.name : e.name;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) { if (!skip(r, true)) walk(path.join(d, e.name), r); continue; }
      if (!e.isFile() || skip(r, false)) continue;
      try { bytes += fs.statSync(path.join(d, e.name)).size; files++; } catch {}
      if (bytes > cap) { over = true; return; }
    }
  };
  walk(dir, '');
  return { bytes, files, over };
}
