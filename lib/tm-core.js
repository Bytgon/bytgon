// lib/tm-core.js — v219 · TERMINAL DE BYTGON: sesiones de terminal de verdad, que no se cortan
// =====================================================================================================================
// Cada SESIÓN es un proceso anfitrión propio (lib/tm-host.py: pseudoterminal + anillo con lo último pintado + socket local) que
// vive FUERA del servidor de Bytgon: reiniciar Bytgon, cerrar el navegador o perder la red no cortan lo que esté corriendo.
// Este módulo es la parte de Node: lanza anfitriones, los encuentra, y engancha clientes (varios a la vez) a cada uno.
//   caps()                      qué hay en esta máquina (python, shell, claude) y si las sesiones sobreviven a un reinicio
//   list()                      sesiones vivas: nombre, cuándo nació, quién mira, qué corre y dónde, título, última actividad
//   create({ name, cwd, cols, rows, cmd })   →  { name }
//   attach({ name, cols, rows, since, onFrame, onClose }) →  { write, resize, signal, pause, resume, close }
//   kill(name) · rename(name, to) · tail(name, lines) · input(name, texto)
//   claude.list() · claude.logs(id) · claude.stop(id)        las sesiones de Claude Code de esta máquina
// El entorno de las sesiones es limpio: NO heredan las variables del servicio (las claves del .env de Bytgon no pasan al shell).
// =====================================================================================================================
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const TM_BUILD = '219.0';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const HOST = path.join(HERE, 'tm-host.py');
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const dataDir = () => path.join(ROOT(), 'data', 'terminal');
export const okName = (n) => /^[a-z0-9][a-z0-9_-]{0,31}$/.test(String(n || ''));
export const MAX_SESSIONS = 24;
const err = (message, status = 400, code = 'error') => Object.assign(new Error(message), { status, code });

function which(bin) { for (const d of ['/usr/bin', '/bin', '/usr/local/bin', '/opt/homebrew/bin', '/usr/sbin']) { const p = path.join(d, bin); try { if (fs.statSync(p).isFile()) return p; } catch { /* siguiente */ } } return ''; }
const HOME = () => process.env.HOME || (process.getuid && process.getuid() === 0 ? '/root' : os.homedir() || '/tmp');
const SHELL = () => { const s = process.env.SHELL; if (s && s.startsWith('/') && fs.existsSync(s)) return s; return which('bash') || which('zsh') || '/bin/sh'; };
/** El entorno con el que nacen las sesiones: lo mínimo. El shell de inicio carga lo suyo (.profile, .bashrc, nvm…). */
export function cleanEnv(extra = {}) {
  let user = process.env.USER || process.env.LOGNAME || ''; if (!user) { try { user = process.getuid && process.getuid() === 0 ? 'root' : os.userInfo().username; } catch { /* sin usuario */ } }
  const e = { HOME: HOME(), SHELL: SHELL(), PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LANG: process.env.LANG && /UTF-?8/i.test(process.env.LANG) ? process.env.LANG : 'C.UTF-8', TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  if (user) { e.USER = user; e.LOGNAME = user; }
  if (process.platform === 'darwin') e.PATH = '/opt/homebrew/bin:' + e.PATH;
  if (process.env.BYTGON_TERM_RING) e.BYTGON_TERM_RING = process.env.BYTGON_TERM_RING;
  return { ...e, ...extra };
}
function run(bin, args, { timeout = 8000, env = cleanEnv(), cwd = HOME(), max = 2 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => { execFile(bin, args, { timeout, env, cwd, maxBuffer: max, windowsHide: true }, (e, stdout, stderr) => resolve({ ok: !e, code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, out: String(stdout || ''), err: String(stderr || (e && e.message) || '') })); });
}

/** La carpeta de los sockets: dentro de los datos de Bytgon; si la ruta no cabe en un socket (100 bytes), una privada en la temporal. */
export function runDir() {
  let d = process.env.BYTGON_TERM_RUN || path.join(dataDir(), 'run');
  if (Buffer.byteLength(path.join(d, 'x'.repeat(32) + '.sock')) > 100) d = path.join(os.tmpdir(), 'byt-term-' + (process.getuid ? process.getuid() : 0) + '-' + crypto.createHash('sha1').update(ROOT()).digest('hex').slice(0, 10));
  try { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); const st = fs.lstatSync(d);
    if (!st.isDirectory() || (process.getuid && st.uid !== process.getuid())) throw err('La carpeta de sesiones no es tuya: ' + d, 500, 'run_dir');
    if ((st.mode & 0o077) !== 0) fs.chmodSync(d, 0o700);
  } catch (e) { if (e.code === 'run_dir') throw e; }
  return d;
}
const sockOf = (name) => path.join(runDir(), name + '.sock');

let _caps = null, _capsAt = 0;
export async function caps({ fresh = false } = {}) {
  if (_caps && !fresh && Date.now() - _capsAt < 60000) return _caps;
  const python = process.platform === 'win32' ? '' : which('python3'); const sdr = which('systemd-run');
  const isRoot = !!(process.getuid && process.getuid() === 0);
  let inService = false; try { inService = /\.service(\/|$)/m.test(fs.readFileSync('/proc/self/cgroup', 'utf8')); } catch { /* no es Linux */ }
  /* ¿sobreviven las sesiones a un reinicio del servicio?  scope = grupo propio del sistema · detached = nadie las mata · service = mueren con él */
  let persist = !inService ? 'detached' : (sdr && isRoot ? 'scope' : 'service');
  if (process.env.BYTGON_TERM_SCOPE === '1' && sdr && isRoot) persist = 'scope'; else if (process.env.BYTGON_TERM_SCOPE === '0') persist = inService ? 'service' : 'detached';
  let claude = (_caps && _caps.claudePath) || '';
  if (!claude || !fs.existsSync(claude)) { claude = ''; const r = await run(SHELL(), ['-lic', 'command -v claude 2>/dev/null || true'], { timeout: 6000 }); const line = r.out.split('\n').map((x) => x.trim()).filter((x) => x.startsWith('/')).pop(); if (line && fs.existsSync(line)) claude = line; }
  let host = ''; try { host = os.hostname(); } catch { /* sin nombre */ }
  _caps = { ok: !!python, python: !!python, persist, shell: SHELL(), home: HOME(), user: cleanEnv().USER || '', host, claude: !!claude, claudePath: claude, platform: process.platform, root: isRoot, project: ROOT() };
  _capsAt = Date.now(); return _caps;
}

/* ── hablar con un anfitrión ── */
const frame = (t, payload) => { const p = payload == null ? Buffer.alloc(0) : (Buffer.isBuffer(payload) ? payload : Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8')); const h = Buffer.alloc(5); h.write(t, 0, 'latin1'); h.writeUInt32BE(p.length, 1); return Buffer.concat([h, p]); };
/** Abre una conexión con el anfitrión de `name` y entrega sus tramas una a una. */
function connect(name, { onFrame, onClose }) {
  const sock = net.createConnection(sockOf(name)); let buf = Buffer.alloc(0), closed = false;
  sock.on('data', (chunk) => { buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 5) { const n = buf.readUInt32BE(1); if (buf.length < 5 + n) break; const t = String.fromCharCode(buf[0]); const p = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n); try { onFrame(t, p); } catch { /* el cliente decide */ } } });
  const done = (e) => { if (closed) return; closed = true; try { onClose(e || null); } catch { /* nada */ } };
  sock.on('error', done); sock.on('close', () => done(null));
  return sock;
}
/** Una pregunta de ida y vuelta (Q, T, N): manda una trama y devuelve el JSON de la respuesta. */
function ask(name, t, payload, { timeout = 2500 } = {}) {
  return new Promise((resolve, reject) => { let out = null; const timer = setTimeout(() => { try { sock.destroy(); } catch { /* ya */ } reject(err('La sesión no responde.', 504, 'timeout')); }, timeout);
    const sock = connect(name, { onFrame: (_t, p) => { try { out = JSON.parse(p.toString('utf8')); } catch { out = {}; } }, onClose: (e) => { clearTimeout(timer); if (out) resolve(out); else reject(e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') ? err('Esa sesión ya no existe.', 404, 'gone') : err('La sesión no responde.', 502, 'host')); } });
    sock.on('connect', () => sock.write(frame(t, payload))); });
}

export async function list() {
  let names = []; try { names = fs.readdirSync(runDir()).filter((f) => f.endsWith('.sock')).map((f) => f.slice(0, -5)).filter(okName); } catch { return []; }
  const out = await Promise.all(names.map(async (name) => { try { const i = await ask(name, 'Q', null, { timeout: 1500 }); return { name, created: i.created, clients: i.clients, cols: i.cols, rows: i.rows, alt: !!i.alt, title: i.title || '', cmd: (i.fg && i.fg.name) || '', cwd: (i.fg && i.fg.cwd) || '', idle: !!(i.fg && i.fg.shell), last_out: i.last_out || 0, last_in: i.last_in || 0, bells: i.bells || 0, last_bell: i.last_bell || 0, pid: i.pid, seq: i.seq }; }
    catch (e) { if (e.code === 'gone') { try { fs.unlinkSync(sockOf(name)); } catch { /* otro lo quitó */ } } return null; } }));
  return out.filter(Boolean).sort((a, b) => (a.created || 0) - (b.created || 0));
}
function safeCwd(cwd) { try { const p = path.resolve(String(cwd || HOME())); if (fs.statSync(p).isDirectory()) return p; } catch { /* no existe */ } return HOME(); }
const clampC = (n) => Math.max(20, Math.min(400, parseInt(n, 10) || 120)), clampR = (n) => Math.max(5, Math.min(200, parseInt(n, 10) || 32));

/** Crea una sesión (o dice que ya existe). `cmd` = lo que arranca dentro (p. ej. `claude`); al acabar, queda el shell. */
export async function create({ name = '', cwd = '', cols = 120, rows = 32, cmd = '' } = {}) {
  const c = await caps(); if (!c.ok) throw err(c.platform === 'win32' ? 'En Windows todavía no hay terminal en directo.' : 'Esta máquina no tiene python3: la terminal no puede abrir una pseudoterminal.', 501, 'no_pty');
  const cur = await list();
  if (name && !okName(name)) throw err('Nombre de sesión no válido: usa letras minúsculas, números y guiones (hasta 32).', 400, 'name');
  if (!name) { let i = 1; const used = new Set(cur.map((s) => s.name)); while (used.has('sesion-' + i)) i++; name = 'sesion-' + i; }
  if (cur.some((s) => s.name === name)) return { name, existed: true };
  if (cur.length >= MAX_SESSIONS) throw err('Hay demasiadas sesiones abiertas (' + MAX_SESSIONS + '): cierra alguna.', 429, 'too_many');
  cwd = safeCwd(cwd); cols = clampC(cols); rows = clampR(rows); const start = String(cmd || '').slice(0, 600).trim();
  const sh = c.shell; const prog = start ? [sh, '-lic', start + '\nexec ' + JSON.stringify(sh) + ' -l'] : [sh, '-l', '-i'];
  const args = [HOST, sockOf(name), String(cols), String(rows), cwd, '--', ...prog]; const env = cleanEnv({ BYTGON_TERM_SESSION: name });
  let r = null, persist = c.persist;
  if (c.persist === 'scope') {
    /* el anfitrión nace en su propio grupo del sistema: no muere cuando se reinicia el servicio de Bytgon */
    r = await run(which('systemd-run'), ['--scope', '--quiet', '--collect', '--unit=bytgon-term-' + name + '-' + crypto.randomBytes(3).toString('hex'), which('python3'), ...args], { timeout: 12000, env });
    if (!r.ok || !/^ok /m.test(r.out)) { r = null; persist = 'service'; }
  }
  if (!r) r = await run(which('python3'), args, { timeout: 12000, env });
  if (!r.ok || !/^ok /m.test(r.out)) { if (/err exists/.test(r.out)) return { name, existed: true }; throw err('No se pudo abrir la sesión: ' + (r.out + ' ' + r.err).trim().slice(0, 200), 500, 'host'); }
  return { name, persist };
}
export async function kill(name) {
  if (!okName(name)) throw err('Sesión no válida.');
  await new Promise((resolve) => { const sock = connect(name, { onFrame: () => {}, onClose: () => resolve() }); sock.on('connect', () => sock.write(frame('K'))); setTimeout(() => { try { sock.destroy(); } catch { /* ya */ } resolve(); }, 4000).unref(); });
  for (let i = 0; i < 40 && fs.existsSync(sockOf(name)); i++) await new Promise((r) => setTimeout(r, 100));
  return { ok: !fs.existsSync(sockOf(name)) };
}
export async function rename(name, to) {
  if (!okName(name) || !okName(to)) throw err('Nombre no válido: letras minúsculas, números y guiones (hasta 32).', 400, 'name');
  if (fs.existsSync(sockOf(to))) throw err('Ya hay una sesión con ese nombre.', 409, 'exists');
  const r = await ask(name, 'N', { to: sockOf(to) }); if (!r.ok) throw err(r.error === 'exists' ? 'Ya hay una sesión con ese nombre.' : 'No se pudo cambiar el nombre.', 409, 'exists');
  return { ok: true, name: to };
}
/** Las últimas líneas de la sesión como texto (sin códigos de color): lo que «ve» el agente. */
export async function tail(name, lines = 60) { if (!okName(name)) throw err('Sesión no válida.'); const r = await ask(name, 'T', { lines: Math.max(1, Math.min(2000, parseInt(lines, 10) || 60)) }, { timeout: 4000 }); return { ok: true, name, text: r.text || '', cmd: (r.fg && r.fg.name) || '', cwd: (r.fg && r.fg.cwd) || '', idle: !!(r.fg && r.fg.shell), alt: !!r.alt, last_out: r.last_out || 0, title: r.title || '' }; }
/** Escribe en una sesión sin engancharse (el agente): el texto tal cual; para pulsar Enter, que acabe en \n. */
export function input(name, data) {
  if (!okName(name)) return Promise.reject(err('Sesión no válida.'));
  return new Promise((resolve, reject) => { const sock = connect(name, { onFrame: () => {}, onClose: (e) => { if (e) reject(e.code === 'ENOENT' || e.code === 'ECONNREFUSED' ? err('Esa sesión ya no existe.', 404, 'gone') : err('La sesión no responde.', 502, 'host')); else resolve({ ok: true }); } });
    sock.on('connect', () => { sock.end(frame('I', Buffer.from(String(data), 'utf8'))); }); });
}

/** Engancha un cliente a una sesión. `onFrame(tipo, contenido)` recibe H P D Z E X; devuelve con qué escribir, cambiar tamaño y soltarse. */
export function attach({ name, cols, rows, since, onFrame = () => {}, onClose = () => {} } = {}) {
  if (!okName(name)) return Promise.reject(err('Sesión no válida.'));
  if (!fs.existsSync(sockOf(name))) return Promise.reject(err('Esa sesión ya no existe.', 404, 'gone'));
  return new Promise((resolve, reject) => { let ready = false;
    const sock = connect(name, { onFrame, onClose: (e) => { if (!ready) { reject(e && (e.code === 'ENOENT' || e.code === 'ECONNREFUSED') ? err('Esa sesión ya no existe.', 404, 'gone') : err('La sesión no responde.', 502, 'host')); return; } onClose(e); } });
    sock.on('connect', () => { ready = true; const a = {}; if (cols && rows) { a.cols = clampC(cols); a.rows = clampR(rows); } if (Number.isInteger(since) && since >= 0) a.since = since; sock.write(frame('A', a));
      resolve({ write: (d) => { try { sock.write(frame('I', d)); } catch { /* cerrado */ } }, reply: (d) => { try { sock.write(frame('J', d)); } catch { /* cerrado */ } }, resize: (cc, rr) => { try { sock.write(frame('R', [clampC(cc), clampR(rr)])); } catch { /* cerrado */ } }, signal: (sig) => { try { sock.write(frame('S', JSON.stringify(sig))); } catch { /* cerrado */ } },
        pause: () => { try { sock.pause(); } catch { /* ya */ } }, resume: () => { try { sock.resume(); } catch { /* ya */ } }, close: () => { try { sock.destroy(); } catch { /* ya */ } } }); }); });
}

/* ── Claude Code: las sesiones de esta máquina (las de cualquier terminal y las de segundo plano) ── */
const okId = (id) => /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/.test(String(id || ''));
async function claudeRun(args, opts = {}) { const c = await caps(); if (!c.claude) throw err('Claude Code no está instalado en esta máquina.', 404, 'no_claude'); const env = cleanEnv(); env.PATH = path.dirname(c.claudePath) + ':' + env.PATH; return run(c.claudePath, args, { timeout: 15000, env, cwd: c.project, ...opts }); }
export const claude = {
  async list({ all = true } = {}) {
    const r = await claudeRun(all ? ['agents', '--json', '--all'] : ['agents', '--json']); let arr = [];
    try { const i = r.out.indexOf('['); arr = JSON.parse(r.out.slice(i < 0 ? 0 : i)); } catch { if (!r.ok) throw err('Claude Code no ha dado la lista de sesiones.', 502, 'claude'); }
    return (Array.isArray(arr) ? arr : []).map((a) => ({ id: String(a.id || '').slice(0, 64), name: String(a.name || '').slice(0, 160), cwd: String(a.cwd || '').slice(0, 300), kind: String(a.kind || ''), state: String(a.state || a.status || ''), status: String(a.status || ''), pid: Number(a.pid) || 0, started: Number(a.startedAt) || 0, sessionId: String(a.sessionId || '').slice(0, 64) })).filter((a) => a.id || a.sessionId);
  },
  async logs(id) { if (!okId(id)) throw err('Identificador no válido.'); const r = await claudeRun(['logs', id], { max: 4 * 1024 * 1024 }); if (!r.ok && !r.out) throw err('No hay registro de esa sesión: ' + r.err.trim().slice(0, 160), 404, 'no_logs'); return { ok: true, id, text: r.out.slice(-600 * 1024) }; },
  async stop(id) { if (!okId(id)) throw err('Identificador no válido.'); const r = await claudeRun(['stop', id]); if (!r.ok) throw err('No se pudo parar: ' + (r.err || r.out).trim().slice(0, 160), 409, 'claude'); return { ok: true, id }; },
};

/** Rastro de quién abrió qué y cuándo (data/terminal/access.log; se recorta al pasar de 1 MB). */
export function audit(line) {
  try { const f = path.join(dataDir(), 'access.log'); fs.mkdirSync(dataDir(), { recursive: true }); try { if (fs.statSync(f).size > 1024 * 1024) fs.renameSync(f, f + '.1'); } catch { /* aún no existe */ }
    fs.appendFileSync(f, new Date().toISOString() + ' ' + String(line).replace(/[\r\n]+/g, ' ').slice(0, 300) + '\n', { mode: 0o600 }); } catch { /* el rastro es opcional */ }
}
export default { TM_BUILD, MAX_SESSIONS, okName, cleanEnv, runDir, caps, list, create, kill, rename, tail, input, attach, claude, audit };
