// lib/plantar.js — 🌱 PLANTAR · siembra Bytgon en otros servidores (v166)
// ============================================================================
// Tres caminos para que una 🥚 semilla nazca en un VPS nuevo SIN saber de
// terminales:
//   A · ENLACE DE SIEMBRA (ticket): la central sirve un script bash de UNA
//       línea `curl … | sudo bash` que baja la semilla (zip) y ejecuta
//       scripts/instalar-bytgon.sh. Se pega en la consola web del proveedor.
//   B · CLOUD-INIT: el mismo enlace envuelto en #cloud-config para pegarlo en
//       el campo «user data» al CREAR el VPS: cuando enciende, ya vive Bytgon.
//   C · SIEMBRA POR SSH desde el navegador: el dueño escribe IP + usuario +
//       contraseña (o clave) del VPS nuevo y la central sube la semilla y
//       ejecuta el instalador allí, con el registro en vivo. Cero terminal.
//
// Tickets: .bytgon-sync/plantar/tickets.json (0600; es runtime → jamás viaja
// en una semilla). Token de 192 bits en la URL; caducan (días) y se agotan
// (usos). Cada descarga y cada «plantar-listo» quedan anotados.
// Reglas: JAMÁS en serverless. La contraseña SSH nunca se guarda ni se escribe
// en el log: viaja a ssh por SSH_ASKPASS desde un archivo 0600 que se borra al
// terminar. Cero dependencias nuevas (ssh/scp del sistema).
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { isServerless, envLabel } from './vps-detect.js';
import { semillaPath } from './replica-engine.js';

export const PLANTAR_DIR = '.bytgon-sync/plantar';
export function plantarRoot() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
const nowIso = () => new Date().toISOString();

export function assertPlantarLocal(op = 'plantar') {
  if (isServerless()) {
    const e = new Error(`🌱 La siembra sale de tu CENTRAL (VPS/Desktop) — "${op}" llegó a ${envLabel()} (serverless).`);
    e.code = 'NOT_LOCAL'; e.status = 400; throw e;
  }
}

/* ------------------------------------------------------------------ */
/* validaciones (todo lo que viaja a una línea de comandos pasa por aquí) */
/* ------------------------------------------------------------------ */

export const RE = {
  token: /^[A-Za-z0-9_-]{20,64}$/,
  host: /^(?=.{1,253}$)(([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]*[a-z0-9])?|\d{1,3}(\.\d{1,3}){3})$/i,
  user: /^[a-z_][a-z0-9_.-]{0,31}$/i,
  dir: /^\/[A-Za-z0-9_.\/-]{0,120}$/,
  base: /^https?:\/\/[A-Za-z0-9.-]+(:\d{2,5})?$/,
  dominio: /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
};
function bad(msg) { const e = new Error(msg); e.status = 400; return e; }
export function validarDestino(o = {}) {
  const host = String(o.host || '').trim().toLowerCase();
  if (!RE.host.test(host)) throw bad('host/IP no válido');
  const port = parseInt(o.port || 22, 10);
  if (!(port >= 1 && port <= 65535)) throw bad('puerto SSH no válido');
  const user = String(o.user || 'root').trim();
  if (!RE.user.test(user)) throw bad('usuario no válido');
  const dir = String(o.dir || '/opt/bytgon').trim();
  if (!RE.dir.test(dir) || dir.includes('..')) throw bad('carpeta de destino no válida (ejemplo: /opt/bytgon)');
  const dominio = String(o.dominio || '').trim().toLowerCase();
  if (dominio && !RE.dominio.test(dominio)) throw bad('dominio no válido');
  const puerto = parseInt(o.puerto || 4000, 10);
  if (!(puerto >= 1024 && puerto <= 65535)) throw bad('puerto de Bytgon no válido');
  return { host, port, user, dir, dominio, puerto };
}

/* ------------------------------------------------------------------ */
/* tickets                                                             */
/* ------------------------------------------------------------------ */

function ticketsFile() { return path.join(plantarRoot(), PLANTAR_DIR, 'tickets.json'); }
export function loadTickets() {
  try {
    const j = JSON.parse(fs.readFileSync(ticketsFile(), 'utf8'));
    if (j && Array.isArray(j.tickets)) return j;
  } catch {}
  return { v: 1, tickets: [] };
}
export function saveTickets(data) {
  const file = ticketsFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
  return data;
}
export function newToken() { return crypto.randomBytes(24).toString('base64url'); }
function timingEq(a, b) {
  const aa = Buffer.from(String(a || '')); const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb);
}

export function createTicket({ seed, days = 7, maxUses = 3, origin = '', label = '' } = {}) {
  assertPlantarLocal('ticket');
  const p = semillaPath(seed);
  if (!p || !fs.existsSync(p)) throw bad('semilla no encontrada: ' + String(seed || ''));
  days = Math.min(90, Math.max(1, parseInt(days, 10) || 7));
  maxUses = Math.min(50, Math.max(1, parseInt(maxUses, 10) || 3));
  const data = loadTickets();
  const t = {
    id: 't' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'),
    token: newToken(),
    seed: String(seed),
    label: String(label || '').slice(0, 80),
    origin: RE.base.test(String(origin || '')) ? String(origin) : '',
    createdAt: nowIso(),
    expiresAt: new Date(Date.now() + days * 864e5).toISOString(),
    maxUses,
    downloads: [],
    sprouts: [],
  };
  data.tickets.unshift(t);
  if (data.tickets.length > 100) data.tickets.length = 100;
  saveTickets(data);
  return t;
}
export function findTicket(token, data = loadTickets()) {
  const tok = String(token || '');
  if (!RE.token.test(tok)) return null;
  for (const t of data.tickets) if (timingEq(t.token, tok)) return t;
  return null;
}
export function ticketStatus(t) {
  if (!t) return 'no-existe';
  if (Date.parse(t.expiresAt) < Date.now()) return 'caducado';
  if ((t.downloads || []).length >= (t.maxUses || 1)) return 'agotado';
  return 'activo';
}
/** { ok, ticket, status } — sin lanzar */
export function checkTicket(token) {
  const data = loadTickets();
  const t = findTicket(token, data);
  const status = ticketStatus(t);
  return { ok: status === 'activo', ticket: t, status, data };
}
export function noteDownload(token, { ip = '', ua = '' } = {}) {
  const data = loadTickets();
  const t = findTicket(token, data);
  if (!t) return false;
  t.downloads.push({ at: nowIso(), ip: String(ip).slice(0, 64), ua: String(ua).slice(0, 120) });
  saveTickets(data);
  return true;
}
export function noteSprout(token, info = {}) {
  const data = loadTickets();
  const t = findTicket(token, data);
  if (!t) return false;
  const url = String(info.url || '').trim();
  if (!/^https?:\/\/[A-Za-z0-9.\-:\[\]]+\/?$/.test(url) || url.length > 200) return false;
  t.sprouts.push({
    at: nowIso(), url,
    ip: String(info.ip || '').slice(0, 64),
    node: String(info.node || '').slice(0, 20),
    instalador: parseInt(info.instalador, 10) || 0,
    nginx: !!info.nginx,
  });
  if (t.sprouts.length > 20) t.sprouts.shift();
  saveTickets(data);
  return true;
}
export function deleteTicket(id) {
  const data = loadTickets();
  const n = data.tickets.length;
  data.tickets = data.tickets.filter((t) => t.id !== String(id));
  if (data.tickets.length === n) return { ok: false, error: 'ticket no encontrado' };
  saveTickets(data);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* enlaces, script de siembra y cloud-init                             */
/* ------------------------------------------------------------------ */

/** Origen público de la central visto desde la petición (detrás de nginx/
 *  Cloudflare llegan X-Forwarded-*). Si es loopback/privado, vale mejor el
 *  origin que guardó el lab al crear el ticket o BYTGON_PUBLIC_URL. */
export function requestBase(req, fallback = '') {
  let got = '';
  try {
    const h = (req && req.headers) || {};
    const host = String(h['x-forwarded-host'] || h.host || '').split(',')[0].trim();
    const proto = String(h['x-forwarded-proto'] || ((req.socket && req.socket.encrypted) ? 'https' : 'http')).split(',')[0].trim();
    if (host && /^[A-Za-z0-9.\-:\[\]]+$/.test(host) && /^https?$/.test(proto)) got = `${proto}://${host}`;
  } catch {}
  const isLocal = (u) => /^https?:\/\/(127\.|localhost|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]|0\.0\.0\.0)/i.test(u);
  const pub = String(process.env.BYTGON_PUBLIC_URL || '').replace(/\/+$/, '');
  if (got && !isLocal(got)) return got;
  if (fallback && !isLocal(fallback)) return fallback;
  if (pub && RE.base.test(pub)) return pub;
  return got || fallback || '';
}
export function plantarUrl(base, token) { return `${String(base).replace(/\/+$/, '')}/api/replica?action=plantar&t=${token}`; }
export function oneLiner(base, token) { return `curl -fsSL "${plantarUrl(base, token)}" | sudo bash`; }
export function semillaUrl(base, token) { return `${String(base).replace(/\/+$/, '')}/api/replica?action=semilla-publica&t=${token}`; }

export function genBootstrap({ base, token, dir = '' } = {}) {
  const file = path.join(plantarRoot(), 'scripts', 'plantar-bytgon.sh');
  let text = fs.readFileSync(file, 'utf8');
  text = text.split('__BASE__').join(String(base || '').replace(/\/+$/, ''));
  text = text.split('__TICKET__').join(String(token || ''));
  if (dir && RE.dir.test(dir)) text = text.replace('${BYTGON_DIR:-/opt/bytgon}', '${BYTGON_DIR:-' + dir + '}');
  return text;
}

export function genCloudInit({ base, token, dominio = '' } = {}) {
  const extra = dominio && RE.dominio.test(dominio) ? ` --dominio ${dominio}` : '';
  return [
    '#cloud-config',
    '# 🌱 Bytgon — pega TODO esto en el campo «user data / cloud-init» al crear el VPS',
    '# (Ubuntu/Debian recomendado). Al primer arranque baja la semilla, instala',
    '# Node, el servicio, nginx y el firewall. Registro: /var/log/bytgon-siembra.log',
    '# Cuando el VPS encienda (2-4 min), abre http://LA-IP-DEL-VPS/',
    'package_update: true',
    'packages:',
    '  - curl',
    '  - unzip',
    'runcmd:',
    `  - [ bash, -c, "curl -fsSL '${plantarUrl(base, token)}' | bash -s --${extra} > /var/log/bytgon-siembra.log 2>&1" ]`,
    '',
  ].join('\n');
}

export function ticketView(t, base) {
  const b = base || t.origin || '';
  return {
    id: t.id, seed: t.seed, label: t.label, createdAt: t.createdAt, expiresAt: t.expiresAt,
    maxUses: t.maxUses, downloads: (t.downloads || []).length, sprouts: t.sprouts || [],
    status: ticketStatus(t), token: t.token, base: b,
    links: b ? { plantar: plantarUrl(b, t.token), comando: oneLiner(b, t.token), semilla: semillaUrl(b, t.token) } : null,
  };
}
export function listTickets(base) { return loadTickets().tickets.map((t) => ticketView(t, base || t.origin)); }

/* ------------------------------------------------------------------ */
/* SSH: comprobar y sembrar                                            */
/* ------------------------------------------------------------------ */

export function sshAvailable() {
  const has = (b) => { try { return spawnSync('sh', ['-c', `command -v ${b}`], { stdio: 'pipe' }).status === 0; } catch { return false; } };
  return { ssh: has('ssh'), scp: has('scp') };
}
export function probeTcp(host, port = 22, ms = 6000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    let done = false;
    const fin = (ok, error) => { if (done) return; done = true; try { s.destroy(); } catch {} resolve({ ok, ms: Date.now() - t0, error }); };
    const s = net.connect({ host, port, timeout: ms });
    s.on('connect', () => fin(true));
    s.on('timeout', () => fin(false, 'tiempo agotado'));
    s.on('error', (e) => fin(false, e.code || e.message));
  });
}

export function buildSshArgs({ port = 22, knownHosts, keyFile = '', password = '' } = {}) {
  const a = [
    '-o', 'StrictHostKeyChecking=accept-new',
    '-o', `UserKnownHostsFile=${knownHosts}`,
    '-o', 'ConnectTimeout=25',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=8',
    '-o', 'LogLevel=ERROR',
    '-o', 'NumberOfPasswordPrompts=1',
  ];
  if (keyFile) a.push('-i', keyFile, '-o', 'IdentitiesOnly=yes', '-o', 'PreferredAuthentications=publickey', '-o', 'BatchMode=yes');
  else if (password) a.push('-o', 'PreferredAuthentications=password,keyboard-interactive', '-o', 'PubkeyAuthentication=no', '-o', 'BatchMode=no');
  else a.push('-o', 'PreferredAuthentications=publickey', '-o', 'BatchMode=yes');
  return { ssh: ['-p', String(port), ...a], scp: ['-P', String(port), '-q', ...a] };
}

/** Ejecuta un proceso en su propio grupo (sin terminal → ssh usa SSH_ASKPASS),
 *  con límite de tiempo y las líneas en vivo. Nunca lanza. */
export function runProc(cmd, args, { env = {}, input = null, onLine = () => {}, timeoutMs = 600000, cwd } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    } catch (e) { return resolve({ code: -1, out: '', err: String(e?.message || e), timedOut: false }); }
    let out = '', err = '', timedOut = false;
    const bufs = { out: '', err: '' };
    const feed = (s, which) => {
      bufs[which] += s;
      const parts = bufs[which].split(/\r?\n/);
      bufs[which] = parts.pop();
      for (const l of parts) if (l.trim()) { try { onLine(l, which); } catch {} }
    };
    child.stdout.on('data', (d) => { const s = d.toString(); out += s; feed(s, 'out'); });
    child.stderr.on('data', (d) => { const s = d.toString(); err += s; feed(s, 'err'); });
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch {} }
    }, timeoutMs);
    child.on('error', (e) => { err += String(e?.message || e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      for (const w of ['out', 'err']) if (bufs[w].trim()) { try { onLine(bufs[w], w); } catch {} }
      resolve({ code: code === null ? -1 : code, out, err, timedOut });
    });
    try { if (input != null) child.stdin.write(input); } catch {}
    try { child.stdin.end(); } catch {}
  });
}

/**
 * 🌱 Siembra por SSH: sube la semilla y el script al VPS nuevo y ejecuta el
 * instalador allí. opts: { host, port, user, password | privateKey, seed,
 * dir, dominio, puerto, base, label }. onLog(línea). Devuelve el resultado
 * (nunca lanza tras la validación).
 */
export async function sowBySsh(opts = {}, onLog = () => {}) {
  assertPlantarLocal('plantar-ssh');
  const d = validarDestino(opts);
  const password = String(opts.password || '');
  const privateKey = String(opts.privateKey || '');
  const seedFile = semillaPath(opts.seed);
  if (!seedFile || !fs.existsSync(seedFile)) throw bad('semilla no encontrada');
  const av = sshAvailable();
  if (!av.ssh || !av.scp) throw bad('la central no tiene ssh/scp instalados (apt install openssh-client)');
  if (!password && !privateKey) throw bad('hace falta la contraseña o la clave privada del VPS');

  const base = RE.base.test(String(opts.base || '')) ? String(opts.base) : (process.env.BYTGON_PUBLIC_URL || '');
  const scrub = (s) => (password ? String(s).split(password).join('••••') : String(s));
  const log = (m) => onLog(scrub(m));
  const t0 = Date.now();
  const secs = () => ((Date.now() - t0) / 1000).toFixed(0) + 's';

  // ticket propio de esta siembra (anota la descarga y el brote)
  let ticket = null;
  try { ticket = createTicket({ seed: opts.seed, days: 2, maxUses: 3, origin: base, label: 'ssh:' + d.user + '@' + d.host }); } catch {}
  const token = ticket ? ticket.token : '';

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bytgon-plantar-'));
  try { fs.chmodSync(tmp, 0o700); } catch {}
  const knownHosts = path.join(tmp, 'known_hosts');
  const env = {};
  let keyFile = '';
  try {
    if (privateKey) {
      keyFile = path.join(tmp, 'key');
      fs.writeFileSync(keyFile, privateKey.replace(/\r\n/g, '\n').replace(/\n*$/, '\n'), { mode: 0o600 });
    } else {
      const pwFile = path.join(tmp, 'pw');
      fs.writeFileSync(pwFile, password, { mode: 0o600 });
      const ask = path.join(tmp, 'askpass.sh');
      fs.writeFileSync(ask, '#!/bin/sh\ncat "$BYTGON_PW_FILE"\n', { mode: 0o700 });
      Object.assign(env, { SSH_ASKPASS: ask, SSH_ASKPASS_REQUIRE: 'force', DISPLAY: 'bytgon:0', BYTGON_PW_FILE: pwFile });
    }
    const args = buildSshArgs({ port: d.port, knownHosts, keyFile, password });
    const target = `${d.user}@${d.host}`;
    const result = { ok: false, host: d.host, user: d.user, dir: d.dir, url: '', setupUrl: '', httpsUrl: '', code: null, ticket: ticket ? ticket.id : null };

    log(`🔌 conectando a ${target}:${d.port}…`);
    const probe = await probeTcp(d.host, d.port, 8000);
    if (!probe.ok) { result.error = `el puerto ${d.port} de ${d.host} no responde (${probe.error}). ¿IP correcta? ¿SSH abierto?`; log('✕ ' + result.error); return result; }

    const hello = await runProc('ssh', [...args.ssh, target, '--', 'echo BYTGON_SSH_OK; id -u; command -v sudo || echo nosudo; uname -m; head -n1 /etc/os-release 2>/dev/null'],
      { env, timeoutMs: 90000, onLine: (l, w) => { if (w === 'err') log('ssh: ' + l); } });
    if (!/BYTGON_SSH_OK/.test(hello.out)) {
      const e = scrub((hello.err || '').trim()).split('\n').slice(-2).join(' · ');
      result.error = /denied|authentication/i.test(e) ? 'el VPS rechazó la contraseña/clave (Permission denied)' : ('no pude entrar por SSH: ' + (e || 'sin respuesta'));
      log('✕ ' + result.error); return result;
    }
    const lines = hello.out.split('\n').map((s) => s.trim()).filter(Boolean);
    const i = lines.indexOf('BYTGON_SSH_OK');
    const uid = lines[i + 1] || '?'; const sudoBin = lines[i + 2] || 'nosudo'; const arch = lines[i + 3] || '?'; const osl = (lines[i + 4] || '').replace(/^PRETTY_NAME=/, '').replace(/"/g, '');
    log(`✓ dentro (${d.user}, uid ${uid}, ${arch}${osl ? ', ' + osl : ''}) · ${secs()}`);
    let elev = '';
    if (uid !== '0') {
      if (sudoBin === 'nosudo') { result.error = `${d.user} no es root y el VPS no tiene sudo: entra como root`; log('✕ ' + result.error); return result; }
      elev = password ? "sudo -S -p '' -H " : 'sudo -n -H ';
    }

    // subir semilla + script
    const boot = path.join(tmp, 'plantar-bytgon.sh');
    fs.writeFileSync(boot, genBootstrap({ base, token, dir: d.dir }), { mode: 0o755 });
    const mb = (fs.statSync(seedFile).size / 1048576).toFixed(1);
    log(`⬆ subiendo la semilla (${mb} MB) y el script de siembra…`);
    const up = await runProc('scp', [...args.scp, seedFile, boot, `${target}:/tmp/`], { env, timeoutMs: 1200000, onLine: (l, w) => { if (w === 'err') log('scp: ' + l); } });
    if (up.code !== 0) { result.error = 'la subida falló' + (up.timedOut ? ' (tiempo agotado)' : ''); log('✕ ' + result.error); return result; }
    const remoteZip = '/tmp/' + path.basename(seedFile);
    log(`✓ subida completa · ${secs()}`);

    // ejecutar el instalador allí
    const extra = (d.dominio ? ' --dominio ' + d.dominio : '') + (d.puerto !== 4000 ? ' --puerto ' + d.puerto : '');
    const cmd = `${elev}env BYTGON_ZIP=${remoteZip} BYTGON_DIR=${d.dir} BYTGON_CENTRAL=${base || ''} BYTGON_TICKET=${token} bash /tmp/plantar-bytgon.sh${extra}`;
    log('🌱 sembrando… (Node, dependencias, servicio, nginx, firewall — unos minutos)');
    const run = await runProc('ssh', [...args.ssh, target, '--', cmd], {
      env, input: (elev && password) ? password + '\n' : null, timeoutMs: 1800000,
      onLine: (l) => {
        const m = l.match(/^BYTGON_(URL|SETUP_URL|HTTPS_URL)=(\S+)/);
        if (m) { if (m[1] === 'URL') result.url = m[2]; else if (m[1] === 'SETUP_URL') result.setupUrl = m[2]; else result.httpsUrl = m[2]; return; }
        // sin códigos de color en el registro del lab
        log(l.replace(/\x1b\[[0-9;]*m/g, ''));
      },
    });
    result.code = run.code;
    await runProc('ssh', [...args.ssh, target, '--', `${elev}rm -f ${remoteZip} /tmp/plantar-bytgon.sh`], { env, input: (elev && password) ? password + '\n' : null, timeoutMs: 60000 }).catch(() => {});
    if (run.timedOut) { result.error = 'la siembra tardó demasiado (30 min) — mira el VPS: journalctl -u bytgon'; log('✕ ' + result.error); return result; }
    if (run.code !== 0 || !result.url) { result.error = `el instalador terminó con error (código ${run.code}). Revisa el registro de arriba.`; log('✕ ' + result.error); return result; }
    result.ok = true;
    if (token) { try { noteSprout(token, { url: result.url, ip: d.host, instalador: 166, nginx: !/:\d+\/$/.test(result.url) }); } catch {} }
    log(`🟢 BYTGON VIVE EN ${result.url} · ${secs()}`);
    return result;
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
}

export default {
  createTicket, checkTicket, findTicket, noteDownload, noteSprout, deleteTicket, listTickets, ticketView,
  requestBase, oneLiner, plantarUrl, semillaUrl, genBootstrap, genCloudInit,
  sshAvailable, probeTcp, buildSshArgs, runProc, sowBySsh, validarDestino, RE,
};
