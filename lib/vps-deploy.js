// lib/vps-deploy.js
// Bytgon — Pipeline de despliegue en el VPS (drop-and-go)
// =====================================================================
// Funciones reutilizables por /api/upload-zip y /api/github-webhook:
//   - extractZip(buffer, targetDir)
//   - runBuild(targetDir)         → npm install + npm run build
//   - gitPull(targetDir)
//   - chooseFreePort()
//   - registerBackend(name, dir, port)  → arranca el proceso supervisado
// =====================================================================

import fs from 'node:fs/promises';
import { existsSync, createWriteStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { assertVps } from './vps-detect.js';

export const APPS_ROOT = process.env.BYTGON_APPS_ROOT || '/var/www/automaticas';
const STATE_DIR        = process.env.BYTGON_STATE_DIR  || '/var/lib/bytgon';

function execCapture(cmd, args, cwd, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, {
      cwd, env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: os.tmpdir(), LANG: 'C.UTF-8', ...env },   /* v228: nunca el entorno de la casa */
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '', stderr = '';
    p.stdout.on('data', d => stdout += d.toString());
    p.stderr.on('data', d => stderr += d.toString());
    p.on('close', code => resolve({ code, stdout, stderr }));
    p.on('error', err  => resolve({ code: -1, stdout, stderr: String(err) }));
  });
}

/** Descomprime un .zip nativo usando `unzip` (estándar en Debian/Ubuntu). */
export async function extractZip(zipBuffer, targetDir) {
  assertVps('extractZip');
  await fs.mkdir(targetDir, { recursive: true });
  const tmp = path.join(os.tmpdir(), `bytgon-${Date.now()}.zip`);
  await fs.writeFile(tmp, zipBuffer);
  const r = await execCapture('unzip', ['-o', '-q', tmp, '-d', targetDir]);
  await fs.unlink(tmp).catch(()=>{});
  if (r.code !== 0) throw new Error(`unzip failed: ${r.stderr || r.stdout}`);

  // Si el zip tiene una sola carpeta raíz, "promover" su contenido
  const entries = await fs.readdir(targetDir);
  if (entries.length === 1) {
    const only = path.join(targetDir, entries[0]);
    const st = await fs.stat(only);
    if (st.isDirectory()) {
      const inner = await fs.readdir(only);
      for (const f of inner) {
        await fs.rename(path.join(only, f), path.join(targetDir, f));
      }
      await fs.rmdir(only).catch(()=>{});
    }
  }
  return targetDir;
}

/** Instala dependencias y compila si hay script `build`. */
export async function runBuild(dir, logFile) {
  assertVps('runBuild');
  const log = logFile ? createWriteStream(logFile, { flags: 'a' }) : null;
  const append = (s) => log && log.write(s);

  const pkgPath = path.join(dir, 'package.json');
  if (!existsSync(pkgPath)) {
    append('[bytgon] no package.json — skipping build\n');
    return { ok: true, skipped: true };
  }
  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf8'));

  // install
  const installer = existsSync(path.join(dir, 'bun.lockb')) ? ['bun', ['install']]
                 : existsSync(path.join(dir, 'pnpm-lock.yaml')) ? ['pnpm', ['install', '--frozen-lockfile=false']]
                 : ['npm', ['install', '--no-audit', '--no-fund']];
  append(`[bytgon] installing with ${installer[0]}...\n`);
  const ri = await execCapture(installer[0], installer[1], dir);
  append(ri.stdout); append(ri.stderr);
  if (ri.code !== 0) return { ok: false, stage: 'install', stderr: ri.stderr };

  // build (si existe)
  if (pkg.scripts && pkg.scripts.build) {
    append('[bytgon] running build...\n');
    const rb = await execCapture(installer[0] === 'bun' ? 'bun' : 'npm', ['run', 'build'], dir);
    append(rb.stdout); append(rb.stderr);
    if (rb.code !== 0) return { ok: false, stage: 'build', stderr: rb.stderr };
  }
  return { ok: true };
}

export async function gitPull(dir) {
  assertVps('gitPull');
  const r = await execCapture('git', ['pull', '--ff-only'], dir);
  if (r.code !== 0) throw new Error(`git pull failed: ${r.stderr}`);
  return r.stdout;
}

/** Encuentra un puerto TCP libre por encima de 4000. */
export function chooseFreePort(start = 4000) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port || start));
    });
  });
}

/**
 * Persiste metadata sobre una app desplegada (puerto, dir, pid).
 */
export async function saveAppState(name, data) {
  await fs.mkdir(STATE_DIR, { recursive: true });
  const f = path.join(STATE_DIR, `${name}.json`);
  await fs.writeFile(f, JSON.stringify(data, null, 2), { mode: 0o600 });
  return f;
}
export async function loadAppState(name) {
  try { return JSON.parse(await fs.readFile(path.join(STATE_DIR, `${name}.json`), 'utf8')); }
  catch { return null; }
}

/**
 * Arranca un backend Node desacoplado (detached) en el puerto dado.
 * No requiere PM2: usa `setsid` y redirige logs a archivo.
 * Para una solución robusta en producción, recomendamos systemd
 * (ver scripts/install-vps.sh).
 */
export async function spawnBackend(dir, port, name) {
  assertVps('spawnBackend');
  const pkg = JSON.parse(await fs.readFile(path.join(dir, 'package.json'), 'utf8'));
  const startCmd = (pkg.scripts && pkg.scripts.start) ? ['npm', ['start']]
                 : existsSync(path.join(dir, 'server.js')) ? ['node', ['server.js']]
                 : existsSync(path.join(dir, 'index.js'))  ? ['node', ['index.js']]
                 : null;
  if (!startCmd) return { ok: false, error: 'no start script' };

  const logFile = path.join(STATE_DIR, `${name}.log`);
  await fs.mkdir(STATE_DIR, { recursive: true });
  const out = await fs.open(logFile, 'a');
  const child = spawn(startCmd[0], startCmd[1], {
    cwd: dir,
    env: { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: dir, LANG: 'C.UTF-8', NODE_ENV: 'production', PORT: String(port), BYTGON_APP_NAME: name },   /* v228: nunca el entorno de la casa */
    detached: true,
    stdio: ['ignore', out.fd, out.fd]
  });
  child.unref();
  await saveAppState(name, { pid: child.pid, port, dir, startedAt: Date.now() });
  return { ok: true, pid: child.pid, logFile };
}
