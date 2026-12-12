#!/usr/bin/env node
/* ============================================================================
 * bytgon-bridge.cjs — 🐲 EL PUENTE LOCAL DE BYTGON (v158)
 * ============================================================================
 * Da a Bytgon MANOS REALES sobre TU ordenador: abrir apps, ejecutar comandos,
 * ver y cerrar procesos, leer/escribir archivos en todo el disco, hacer
 * capturas de pantalla y mover el ratón / escribir por teclado en cualquier
 * aplicación. (El control del VPS ya lo tenía; esto es tu PC de verdad.)
 *
 * v158 · MANO HUMANA: además del clic puntual, ahora el agente ARRASTRA y
 * DIBUJA a mano alzada (trazos con duración fluida — Paint, seleccionar
 * texto/áreas, mover sliders y ventanas, drag-and-drop), MANTIENE pulsado el
 * botón o una tecla modificadora entre acciones (Shift+clic múltiple) y usa
 * la RUEDA. Nuevas acciones: mouse_drag, mouse_down, mouse_up, mouse_scroll,
 * key_down, key_up, release_all. Con watchdog anti-«tecla pegada».
 *
 * v224 · PARADA DE VERDAD: /stop mata la acción en curso, suelta botones y
 * teclas y vacía la cola; las acciones van DE UNA EN UNA; la captura dice su
 * tamaño real y nunca se trunca; y el texto que escribe el agente viaja
 * codificado: jamás se interpreta como parte de un guion.
 *
 * NOTA: extensión .cjs a propósito — el proyecto Bytgon usa "type":"module"
 * en su package.json, así que un .js se trataría como ES module y `require`
 * fallaría. Con .cjs, Node lo ejecuta SIEMPRE como CommonJS. (v154)
 *
 * CÓMO SE USA (comodísimo):
 *   1. Ten Node.js instalado (node.org).
 *   2. Doble clic en bytgon-bridge.bat  (Windows)  ·  bytgon-bridge.command (mac)
 *      …o en una terminal:   node bytgon-bridge.cjs
 *   3. Copia el CÓDIGO que aparece y pégalo UNA vez en el panel de Bytgon
 *      (botón 🖥 “Control del PC” junto al buscador). Listo para siempre.
 *
 * SEGURIDAD DE RAÍZ:
 *   · Solo escucha en 127.0.0.1 (tu propia máquina; NADIE de la red entra).
 *   · Cada petición necesita tu TOKEN secreto → ninguna web puede usarlo.
 *   · Lista de comandos catastróficos SIEMPRE bloqueada (formatear, borrar la
 *     raíz del sistema, apagar…), pases el token que pases.
 *   · Todo local: el token vive en tu carpeta de usuario, no se sube a nada.
 *
 * Sin dependencias: solo Node puro. En Windows el ratón/teclado/captura usan
 * PowerShell (ya viene con Windows). En mac, osascript/screencapture (ya
 * vienen). En Linux, xdotool/scrot si los tienes. Si instalas @nut-tree-fork/
 * nut-js, se usa para ratón/teclado de precisión en cualquier sistema.
 * ========================================================================== */
'use strict';

const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { spawn, exec, execFile } = require('child_process');

const VERSION = '224';
const HOST = '127.0.0.1';
const PORT = parseInt(process.env.BYTGON_BRIDGE_PORT, 10) || 8765;
const PLATFORM = process.platform; // 'win32' | 'darwin' | 'linux'
const HOME = os.homedir();
const CFG_DIR = path.join(HOME, '.bytgon-bridge');
const TOKEN_FILE = path.join(CFG_DIR, 'token.json');
const SHOT_DIR = path.join(CFG_DIR, 'shots');

/* Orígenes permitidos (de dónde puede venir el panel). '*' de fábrica porque
 * el TOKEN ya es la barrera real; puedes restringir con BYTGON_BRIDGE_ORIGIN. */
const ALLOW_ORIGIN = process.env.BYTGON_BRIDGE_ORIGIN || '*';

/* ─────────────────────── token + PIN de emparejamiento ─────────────────── */
function ensureCfg() { try { fs.mkdirSync(CFG_DIR, { recursive: true }); fs.mkdirSync(SHOT_DIR, { recursive: true }); } catch (e) {} }
function loadOrCreateToken() {
  ensureCfg();
  try {
    const j = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    if (j && j.token) return j.token;
  } catch (e) {}
  const token = 'BYTGON-' + crypto.randomBytes(9).toString('hex').toUpperCase().replace(/(.{4})/g, '$1-').replace(/-$/, '');
  try { fs.writeFileSync(TOKEN_FILE, JSON.stringify({ token, created: Date.now() }, null, 2), { mode: 0o600 }); } catch (e) {}
  return token;
}
const TOKEN = loadOrCreateToken();
const PIN = crypto.randomBytes(4).toString('hex').toUpperCase(); // 8 hex chars
const PAIR_WINDOW_MS = 10 * 60 * 1000;
const startedAt = Date.now();
let pinTries = 0;

/* ───────────────────────── comandos catastróficos ───────────────────────── */
const FORBIDDEN = [
  { rx: /(^|[;&|]\s*)rm\s+(-[A-Za-z]+\s+)*(\/|"\/"|~)\s*($|[;&|])/, why: 'borrar la raíz o el home entero' },
  { rx: /(^|[;&|]\s*)rm\s+(-[A-Za-z]+\s+)*\/(bin|boot|etc|lib|usr|var|System|Applications)(\/)?(\s|$|[;&|])/, why: 'borrar carpetas vitales del sistema' },
  { rx: /\b(mkfs|format)\b[^\n]*\b(\/dev\/|[c-z]:)/i, why: 'formatear un disco' },
  { rx: /\bdd\b[^|\n]*of=\/dev\/(sd|nvme|vd|xvd|disk)/i, why: 'machacar un disco con dd' },
  { rx: /:\(\)\s*\{\s*:\|:&\s*\};\s*:/, why: 'fork bomb' },
  { rx: /\b(shutdown|halt|poweroff)\b/i, why: 'apagar el equipo' },
  { rx: /Remove-Item[^\n]*\b[Cc]:\\(\s|\\|$)/, why: 'borrar la raíz de C:' },
  { rx: /\bformat\s+[c-zC-Z]:/, why: 'formatear una unidad' },
  { rx: /\brd\s+\/s\s+\/q\s+[c-zC-Z]:\\?(\s|$)/i, why: 'borrar en cadena la raíz de una unidad' }
];
function catastrofico(cmd) {
  const s = String(cmd || '');
  for (const f of FORBIDDEN) if (f.rx.test(s)) return f.why;
  return null;
}

/* ─────────────────────────── utilidades de shell ────────────────────────── */
function runShell(command, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const bad = catastrofico(command);
    if (bad) return resolve({ error: 'BLOQUEADO por seguridad (' + bad + '). Reformula sin eso.', blocked: true });
    const cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : HOME;
    const timeout = Math.min(Math.max(parseInt(opts.timeout_ms, 10) || 120000, 1000), 600000);
    let file, args;
    if (PLATFORM === 'win32') { file = process.env.ComSpec || 'cmd.exe'; args = ['/d', '/s', '/c', command]; }
    else { file = '/bin/sh'; args = ['-c', command]; }
    if (opts.detach) {
      try {
        const child = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true });
        child.unref();
        return resolve({ ok: true, detached: true, pid: child.pid, note: 'Lanzado suelto (no espero su salida).' });
      } catch (e) { return resolve({ error: String(e && e.message || e) }); }
    }
    /* v224 · spawn() con grupo de procesos propio: al PARAR (o al vencer el tiempo) se mata el árbol entero, no solo el intérprete */
    let ch;
    try { ch = track(spawn(file, args, { cwd, windowsHide: true, detached: PLATFORM !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })); }
    catch (e) { return resolve({ ok: false, code: 1, stdout: '', stderr: String(e && e.message || e), cwd }); }
    let out = '', errS = '', done = false, timedOut = false, grace = null;
    ch.stdout.setEncoding('utf8'); ch.stderr.setEncoding('utf8');
    ch.stdout.on('data', (d) => { if (out.length < 8 * 1024 * 1024) out += d; });
    ch.stderr.on('data', (d) => { if (errS.length < 1024 * 1024) errS += d; });
    const timer = setTimeout(() => { timedOut = true; killTree(ch); }, timeout);
    const fin = (code, signal, spawnErr) => {
      if (done) return; done = true; clearTimeout(timer); if (grace) clearTimeout(grace);
      resolve({
        ok: !spawnErr && code === 0,
        code: typeof code === 'number' ? code : 1,
        stdout: out.slice(0, 200000),
        stderr: (errS || (spawnErr ? String(spawnErr.message || spawnErr) : '')).slice(0, 60000),
        cwd,
        killed: signal ? true : undefined,
        timed_out: timedOut ? true : undefined,
        stopped: (signal && !timedOut && Date.now() - lastStopAt < 4000) ? true : undefined
      });
    };
    ch.on('error', (e) => fin(1, null, e));
    ch.on('close', (code, signal) => fin(code, signal, null));
    ch.on('exit', (code, signal) => { grace = setTimeout(() => fin(code, signal, null), 400); });   /* por si un nieto suelto retiene la salida */
  });
}

function psRun(script, timeoutMs) {
  /* PowerShell one-shot (Windows) devolviendo stdout.
     v158 — timeout configurable: un trazo largo (sys_mouse_drag con duración)
     puede pasar de los 60s por defecto. */
  return new Promise((resolve) => {
    const ps = process.env.SystemRoot ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
    const to = Math.min(Math.max(parseInt(timeoutMs, 10) || 60000, 1000), 300000);
    track(execFile(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: to, windowsHide: true, maxBuffer: 32 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') })));
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, Math.max(0, ms | 0))); }

/* ─────────────── v224 · texto del agente: SIEMPRE como dato, nunca como código ───────────────
   PowerShell trata como comilla también las tipográficas (’ ‘) y dentro de comillas dobles ejecuta $(…): un texto leído de una
   web podía acabar ejecutándose. Ahora viaja en base64 y el guion solo lo descodifica. En shell, comillas simples de verdad. */
function psB64(text) { return "[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('" + Buffer.from(String(text == null ? '' : text), 'utf8').toString('base64') + "'))"; }
function shq(text) { return "'" + String(text == null ? '' : text).replace(/'/g, "'\\''") + "'"; }
function sendKeysEscape(text) { return String(text == null ? '' : text).replace(/[+^%~(){}\[\]]/g, '{$&}'); }
function psTypeScript(text) { return PS_DPI + 'Add-Type -AssemblyName System.Windows.Forms;$t=' + psB64(sendKeysEscape(text)) + ';[System.Windows.Forms.SendKeys]::SendWait($t)'; }
function psKeysScript(seq) { return PS_DPI + 'Add-Type -AssemblyName System.Windows.Forms;$t=' + psB64(seq) + ';[System.Windows.Forms.SendKeys]::SendWait($t)'; }
function psClipScript(text) { return 'Set-Clipboard -Value (' + psB64(text) + ')'; }
/* En pantallas con escala (125-150 %) un proceso que no se declara «consciente de DPI» captura recortado y mueve el cursor en
   otro sistema de coordenadas. Declarándolo, captura y cursor usan los mismos píxeles físicos. */
const PS_DPI = "Add-Type -Name Dpi -Namespace Wd -MemberDefinition '[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();' -ErrorAction SilentlyContinue;try{[Wd.Dpi]::SetProcessDPIAware()|Out-Null}catch{};";
/* el tamaño de un PNG está en su cabecera (IHDR): vale para cualquier sistema, sin preguntarle nada */
function pngSize(buf) { try { if (buf && buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) }; } catch (e) {} return null; }

/* ─────────────── v224 · UNA acción cada vez, y PARAR que para ───────────────
   children = procesos que el puente tiene lanzados ahora mismo (un comando, un guion de ratón…). /stop los mata, suelta lo que
   estuviera pulsado y sube stopEpoch: lo que esperaba en la cola ya no empieza. */
const children = new Set();
let stopEpoch = 0, lastStopAt = 0, running = null, chain = Promise.resolve();
const recent = new Map();   /* id de acción → resultado: un reintento de red con el mismo id NO repite el clic */
function track(ch) { try { children.add(ch); const off = () => children.delete(ch); ch.on('exit', off); ch.on('error', off); } catch (e) {} return ch; }
function killTree(ch) {
  try {
    if (PLATFORM === 'win32' && ch.pid) execFile('taskkill', ['/PID', String(ch.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else { try { process.kill(-ch.pid, 'SIGKILL'); } catch (e) { ch.kill('SIGKILL'); } }
  } catch (e) {}
}
function enqueue(id, action, args) {
  if (id && recent.has(id)) return Promise.resolve(Object.assign({}, recent.get(id), { repeated: true }));
  const ep = stopEpoch;
  const run = async () => {
    if (ep !== stopEpoch) return { error: 'Detenido por el usuario antes de empezar.', stopped: true };
    running = { id: id || null, action, since: Date.now() };
    try {
      const r = await dispatch(action, args);
      if (ep !== stopEpoch) return { error: 'Detenido por el usuario.', stopped: true };
      return r;
    } finally { running = null; }
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  if (id) p.then((r) => { recent.set(id, r); if (recent.size > 60) recent.delete(recent.keys().next().value); }, () => {});
  return p;
}
async function stopAll() {
  stopEpoch++; lastStopAt = Date.now();
  const was = running ? running.action : null;
  const list = Array.from(children); for (const ch of list) killTree(ch);
  let released = null; try { released = await releaseHeld(); } catch (e) {}
  return { ok: true, stopped: true, killed: list.length, was, released };
}
function osaRun(script) {
  return new Promise((resolve) => {
    track(execFile('osascript', ['-e', script], { timeout: 30000, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') })));
  });
}
function which(bin) {
  return new Promise((resolve) => {
    const cmd = PLATFORM === 'win32' ? 'where' : 'which';
    execFile(cmd, [bin], { timeout: 5000 }, (err, out) => resolve(!err && String(out).trim() ? String(out).trim().split(/\r?\n/)[0] : null));
  });
}

/* ─────────────────── backend nativo: ratón / teclado / captura ───────────── */
let NUT = null;
try { NUT = require('@nut-tree-fork/nut-js'); } catch (e) { try { NUT = require('@nut-tree/nut-js'); } catch (e2) { NUT = null; } }
/* v158 — nut.js más suave para los trazos (menos "teleport") */
if (NUT) { try { NUT.mouse.config.autoDelayMs = 1; NUT.mouse.config.mouseSpeed = 3000; NUT.keyboard.config.autoDelayMs = 1; } catch (e) {} }

/* v158 — ESTADO SOSTENIDO: qué botones/teclas están «apretados» ahora mismo.
   El agente puede hacer sys_mouse_down / sys_key_down y mantenerlos entre
   varias llamadas (arrastrar mientras teclea, Shift+clic múltiple…). Red de
   seguridad: un watchdog suelta lo que lleve demasiado tiempo pulsado para
   que NUNCA quede el ratón/teclado «pegado» y el PC inservible. */
const held = { btn: {}, key: {} };
const HELD_AUTO_MS = 45000;   // si algo lleva >45s pulsado, se suelta solo
function heldMark(kind, name) { held[kind][name] = Date.now(); }
function heldClear(kind, name) { delete held[kind][name]; }
async function releaseHeld(only) {
  const out = { buttons: [], keys: [] };
  for (const b in held.btn) { if (only && only !== 'btn') break; try { await mouseButton({ button: b }, false, true); } catch (e) {} out.buttons.push(b); }
  for (const k in held.key) { if (only && only !== 'key') break; try { await keyState({ key: k }, false, true); } catch (e) {} out.keys.push(k); }
  return out;
}
setInterval(async () => {
  const now = Date.now();
  for (const b in held.btn) if (now - held.btn[b] > HELD_AUTO_MS) { try { await mouseButton({ button: b }, false, true); } catch (e) {} console.log('  ⏱ auto-suelto botón «' + b + '» (llevaba demasiado pulsado).'); }
  for (const k in held.key) if (now - held.key[k] > HELD_AUTO_MS) { try { await keyState({ key: k }, false, true); } catch (e) {} console.log('  ⏱ auto-suelto tecla «' + k + '» (llevaba demasiado pulsada).'); }
}, 5000).unref();

async function detectCaps() {
  const caps = { os: PLATFORM, shell: true, apps: true, fs: true, screenshot: false, mouse: false, keyboard: false, clipboard: false, window: false, backend: NUT ? 'nut.js' : 'nativo' };
  if (NUT) { caps.screenshot = true; caps.mouse = true; caps.keyboard = true; }
  if (PLATFORM === 'win32') { caps.screenshot = true; caps.mouse = true; caps.keyboard = true; caps.clipboard = true; caps.window = true; }
  else if (PLATFORM === 'darwin') {
    caps.screenshot = true; caps.keyboard = true; caps.clipboard = true; caps.window = true;
    if (await which('cliclick')) caps.mouse = true;
  } else {
    if (await which('scrot') || await which('import') || await which('gnome-screenshot')) caps.screenshot = true;
    if (await which('xdotool')) { caps.mouse = true; caps.keyboard = true; caps.window = true; }
    if (await which('xclip') || await which('xsel')) caps.clipboard = true;
  }
  /* v158 — MANO HUMANA: arrastrar/dibujar, botón sostenido, rueda y teclas
     modificadoras sostenidas. Van con el ratón/teclado ya detectados, PERO se
     anuncian como flags PROPIOS para que un panel/servidor nuevo declare las
     herramientas sys_mouse_drag/down/up/scroll y sys_key_down/up SOLO si el
     puente es ≥v158 (los puentes viejos no las traen → degradación limpia).
     · scroll en mac necesita nut.js (cliclick no tiene rueda). */
  caps.mouse_drag = caps.mouse;
  caps.mouse_hold = caps.mouse;
  caps.mouse_scroll = !!(caps.mouse && (NUT || PLATFORM === 'win32' || PLATFORM === 'linux'));
  caps.key_hold = caps.keyboard;
  caps.feature_level = 158;
  return caps;
}

/* ---- captura de pantalla → PNG base64 ---- */
async function screenshot() {
  ensureCfg();
  let screenRect = null;   /* v224 · Windows: dónde empieza el escritorio (un monitor a la izquierda del principal tiene x negativa) */
  const out = path.join(SHOT_DIR, 'shot_' + Date.now() + '.png');
  /* La captura usa SIEMPRE la vía nativa del SO (fiable y sin dependencias);
     nut.js se reserva para ratón/teclado, donde su API es estable. */
  if (PLATFORM === 'win32') {
    const script = PS_DPI +
      'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;' +
      '$b=[System.Windows.Forms.SystemInformation]::VirtualScreen;' +
      '$bmp=New-Object System.Drawing.Bitmap($b.Width,$b.Height);' +
      '$g=[System.Drawing.Graphics]::FromImage($bmp);' +
      '$g.CopyFromScreen($b.X,$b.Y,0,0,$bmp.Size);' +
      '$bmp.Save("' + out.replace(/\\/g, '\\\\') + '",[System.Drawing.Imaging.ImageFormat]::Png);' +
      '$g.Dispose();$bmp.Dispose();' +
      'Write-Output ([string]$b.X + [char]44 + [string]$b.Y + [char]44 + [string]$b.Width + [char]44 + [string]$b.Height)';
    const r = await psRun(script);
    if (!fs.existsSync(out)) return { error: 'No se pudo capturar la pantalla. ' + (r.err || '') };
    { const m = /(-?\d+),(-?\d+),(\d+),(\d+)/.exec(String(r.out || '')); if (m) screenRect = { x: +m[1], y: +m[2], width: +m[3], height: +m[4] }; }
  } else if (PLATFORM === 'darwin') {
    const r = await runShell('screencapture -x ' + JSON.stringify(out));
    if (!fs.existsSync(out)) return { error: 'No se pudo capturar (screencapture). ' + (r.stderr || '') };
  } else {
    let done = false;
    for (const c of ['scrot -o ' + JSON.stringify(out), 'import -window root ' + JSON.stringify(out), 'gnome-screenshot -f ' + JSON.stringify(out)]) {
      const r = await runShell(c); if (fs.existsSync(out)) { done = true; break; }
    }
    if (!done) return { error: 'No hay herramienta de captura (instala scrot o imagemagick).' };
  }
  try {
    const buf = fs.readFileSync(out);
    const b64 = buf.toString('base64');
    try { fs.unlinkSync(out); } catch (e) {}
    /* v224 · nunca se trunca (un PNG cortado es una imagen rota): el panel la reduce antes de enseñársela al modelo. Y se dice su
       tamaño REAL y el origen del escritorio: sin eso, las coordenadas que elige el modelo sobre la imagen reducida no cuadran. */
    if (buf.length > 80 * 1024 * 1024) return { error: 'La captura pesa demasiado (' + Math.round(buf.length / 1048576) + ' MB). Cierra algún monitor o baja la resolución.' };
    const sz = pngSize(buf) || {};
    return { ok: true, mime: 'image/png', base64: b64, bytes: buf.length, width: sz.width || null, height: sz.height || null,
      origin_x: screenRect ? screenRect.x : 0, origin_y: screenRect ? screenRect.y : 0 };
  } catch (e) { return { error: 'Captura hecha pero no pude leerla: ' + e.message }; }
}

/* ---- mover ratón ---- */
async function mouseMove(x, y) {
  x = Math.round(+x); y = Math.round(+y);
  if (!isFinite(x) || !isFinite(y)) return { error: 'x/y inválidos' };
  if (NUT) { try { await NUT.mouse.setPosition(new NUT.Point(x, y)); return { ok: true, x, y }; } catch (e) {} }
  if (PLATFORM === 'win32') {
    const r = await psRun(PS_DPI + 'Add-Type -AssemblyName System.Windows.Forms;[System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point(' + x + ',' + y + ')');
    return r.ok ? { ok: true, x, y } : { error: r.err || 'fallo al mover el ratón' };
  }
  if (PLATFORM === 'darwin') { if (await which('cliclick')) { await runShell('cliclick m:' + x + ',' + y); return { ok: true, x, y }; } return { error: 'Instala cliclick (brew install cliclick) o @nut-tree-fork/nut-js para mover el ratón en mac.' }; }
  if (await which('xdotool')) { await runShell('xdotool mousemove ' + x + ' ' + y); return { ok: true, x, y }; }
  return { error: 'Instala xdotool para mover el ratón en Linux.' };
}

/* ---- clic ---- */
async function click(a) {
  const btn = (a.button || 'left').toLowerCase();
  const dbl = !!a.double;
  if (a.x != null && a.y != null) { const mv = await mouseMove(a.x, a.y); if (mv.error) return mv; }
  if (NUT) {
    try {
      const B = NUT.Button[btn === 'right' ? 'RIGHT' : btn === 'middle' ? 'MIDDLE' : 'LEFT'];
      if (dbl) await NUT.mouse.doubleClick(B); else await NUT.mouse.click(B);
      return { ok: true };
    } catch (e) {}
  }
  if (PLATFORM === 'win32') {
    const map = { left: [2, 4], right: [8, 16], middle: [32, 64] };
    const ev = map[btn] || map.left;
    const one = 'Add-Type -Name M -Namespace W -MemberDefinition \'[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,int e);\';[W.M]::mouse_event(' + ev[0] + ',0,0,0,0);[W.M]::mouse_event(' + ev[1] + ',0,0,0,0);';
    const script = dbl ? (one + 'Start-Sleep -Milliseconds 60;' + one) : one;
    const r = await psRun(script);
    return r.ok ? { ok: true, button: btn, double: dbl } : { error: r.err || 'fallo al clicar' };
  }
  if (PLATFORM === 'darwin') { if (await which('cliclick')) { const c = btn === 'right' ? 'rc' : 'c'; await runShell('cliclick ' + (dbl ? 'dc' : c) + ':.'); return { ok: true }; } return { error: 'Instala cliclick o nut.js para clicar en mac.' }; }
  if (await which('xdotool')) { const b = btn === 'right' ? 3 : btn === 'middle' ? 2 : 1; await runShell('xdotool click ' + (dbl ? '--repeat 2 ' : '') + b); return { ok: true }; }
  return { error: 'Instala xdotool para clicar en Linux.' };
}

/* ---- escribir texto ---- */
async function typeText(text) {
  text = String(text == null ? '' : text);
  if (NUT) { try { await NUT.keyboard.type(text); return { ok: true, typed: text.length }; } catch (e) {} }
  if (PLATFORM === 'win32') {
    const r = await psRun(psTypeScript(text));
    return r.ok ? { ok: true, typed: text.length } : { error: r.err || 'fallo al escribir' };
  }
  if (PLATFORM === 'darwin') { const r = await osaRun('tell application "System Events" to keystroke ' + JSON.stringify(text)); return r.ok ? { ok: true, typed: text.length } : { error: r.err }; }
  if (await which('xdotool')) { await runShell('xdotool type --clearmodifiers -- ' + shq(text)); return { ok: true, typed: text.length }; }
  return { error: 'Instala xdotool para escribir en Linux.' };
}

/* ---- pulsar teclas/atajos: "ctrl+s", "enter", "cmd+space" ---- */
async function pressKey(keys) {
  const combo = String(keys || '').trim();
  if (!combo) return { error: 'Falta la tecla.' };
  const parts = combo.toLowerCase().split('+').map(s => s.trim());
  if (NUT) {
    try {
      const K = NUT.Key, map = { ctrl: K.LeftControl, control: K.LeftControl, alt: K.LeftAlt, shift: K.LeftShift, cmd: K.LeftCmd, win: K.LeftWin, meta: K.LeftCmd, enter: K.Return, return: K.Return, tab: K.Tab, esc: K.Escape, escape: K.Escape, space: K.Space, up: K.Up, down: K.Down, left: K.Left, right: K.Right, del: K.Delete, delete: K.Delete, backspace: K.Backspace, home: K.Home, end: K.End };
      const keyObjs = parts.map(p => map[p] || (K[p.toUpperCase()] ) || (p.length === 1 ? K[p.toUpperCase()] : null)).filter(Boolean);
      if (keyObjs.length) { await NUT.keyboard.type.apply(NUT.keyboard, keyObjs); return { ok: true, keys: combo }; }
    } catch (e) {}
  }
  if (PLATFORM === 'win32') {
    const mod = { ctrl: '^', control: '^', alt: '%', shift: '+', win: '^{ESC}' };
    const special = { enter: '{ENTER}', return: '{ENTER}', tab: '{TAB}', esc: '{ESC}', escape: '{ESC}', space: ' ', up: '{UP}', down: '{DOWN}', left: '{LEFT}', right: '{RIGHT}', del: '{DEL}', delete: '{DEL}', backspace: '{BACKSPACE}', home: '{HOME}', end: '{END}', pageup: '{PGUP}', pagedown: '{PGDN}', f1: '{F1}', f2: '{F2}', f3: '{F3}', f4: '{F4}', f5: '{F5}', f6: '{F6}', f7: '{F7}', f8: '{F8}', f9: '{F9}', f10: '{F10}', f11: '{F11}', f12: '{F12}' };
    let seq = '';
    for (const p of parts) { if (mod[p]) seq += mod[p]; }
    const last = parts[parts.length - 1];
    seq += special[last] || last;
    const r = await psRun(psKeysScript(seq));
    return r.ok ? { ok: true, keys: combo } : { error: r.err || 'fallo al pulsar' };
  }
  if (PLATFORM === 'darwin') {
    const mods = parts.slice(0, -1).map(p => ({ cmd: 'command', ctrl: 'control', control: 'control', alt: 'option', option: 'option', shift: 'shift' }[p])).filter(Boolean);
    const last = parts[parts.length - 1];
    const special = { enter: 'return', return: 'return', tab: 'tab', esc: 'escape', escape: 'escape', space: 'space' };
    let scr;
    if (special[last]) scr = 'tell application "System Events" to key code ' + ({ return: 36, tab: 48, escape: 53, space: 49 }[special[last]] || 36) + (mods.length ? ' using {' + mods.map(m => m + ' down').join(',') + '}' : '');
    else scr = 'tell application "System Events" to keystroke ' + JSON.stringify(last) + (mods.length ? ' using {' + mods.map(m => m + ' down').join(',') + '}' : '');
    const r = await osaRun(scr);
    return r.ok ? { ok: true, keys: combo } : { error: r.err };
  }
  if (await which('xdotool')) {
    /* v158 · seguridad — mapea nombres y símbolos comunes a keysyms X y RECHAZA
       cualquier parte que no sea alfanumérica (bloquea inyección de shell sin
       perder atajos como ctrl+/ o cmd+,). */
    var SYM = { '/': 'slash', '.': 'period', ',': 'comma', '-': 'minus', '=': 'equal', ';': 'semicolon', "'": 'apostrophe', '[': 'bracketleft', ']': 'bracketright', '\\': 'backslash', '`': 'grave', ' ': 'space' };
    var NAME = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', cmd: 'super', win: 'super', meta: 'super', enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', space: 'space', tab: 'Tab', up: 'Up', down: 'Down', left: 'Left', right: 'Right', del: 'Delete', 'delete': 'Delete', backspace: 'BackSpace', home: 'Home', end: 'End', pageup: 'Prior', pagedown: 'Next' };
    var bad = null;
    var xk = parts.map(function (p) { var m = NAME[p] || SYM[p]; if (m) return m; if (/^[a-z0-9]$/.test(p) || /^f([1-9]|1[0-2])$/.test(p)) return p; bad = p; return ''; }).join('+');
    if (bad != null) return { error: 'Atajo con carácter no permitido: ' + bad };
    await runShell('xdotool key --clearmodifiers ' + xk);
    return { ok: true, keys: combo };
  }
  return { error: 'Instala xdotool para atajos de teclado en Linux.' };
}

/* ══════════════════════════════════════════════════════════════════════════
 * v158 · MANO HUMANA — ratón continuo, estado sostenido, rueda y teclas mod.
 *   sys_mouse_drag  · arrastrar/soltar y trazos a mano alzada (Paint, seleccionar)
 *   sys_mouse_down / sys_mouse_up  · mantener el botón mientras se hace otra cosa
 *   sys_mouse_scroll · rueda vertical/horizontal
 *   sys_key_down / sys_key_up  · Shift/Ctrl/Alt/Win sostenidos (selección múltiple)
 * Mismo estilo que el resto: nut.js primero; luego PowerShell / cliclick+osascript
 * / xdotool. Todo devuelve objeto (nunca lanza al servidor). ══════════════════ */

/* PowerShell reutilizable: mouse_event (dwData int → admite rueda con signo) y
   keybd_event; System.Windows.Forms/Drawing para mover el cursor. */
const PS_ME = 'Add-Type -Name Me -Namespace Wm -MemberDefinition \'[DllImport("user32.dll")]public static extern void mouse_event(uint f,int x,int y,int d,int e);\' -ErrorAction SilentlyContinue;';
const PS_KE = 'Add-Type -Name Ke -Namespace Wk -MemberDefinition \'[DllImport("user32.dll")]public static extern void keybd_event(byte b,byte s,uint f,int e);\' -ErrorAction SilentlyContinue;';
const PS_FORMS = PS_DPI + 'Add-Type -AssemblyName System.Windows.Forms,System.Drawing;';
function psPoint(x, y) { return '[System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point(' + Math.round(x) + ',' + Math.round(y) + ');'; }
function winBtnPair(btn) { return ({ left: [2, 4], right: [8, 16], middle: [32, 64] })[btn] || [2, 4]; }
function xBtnNum(btn) { return btn === 'right' ? 3 : btn === 'middle' ? 2 : 1; }
function nutBtn(btn) { return NUT.Button[btn === 'right' ? 'RIGHT' : btn === 'middle' ? 'MIDDLE' : 'LEFT']; }
function normBtn(b) { b = String(b || 'left').toLowerCase(); return (b === 'left' || b === 'right' || b === 'middle') ? b : 'left'; }

/* mapa de teclas para keybd_event (Windows) — modificadoras + comunes + letras/números */
function winVK(key) {
  const M = { shift: 0x10, ctrl: 0x11, control: 0x11, alt: 0x12, menu: 0x12, win: 0x5B, cmd: 0x5B, meta: 0x5B, super: 0x5B,
    enter: 0x0D, return: 0x0D, tab: 0x09, esc: 0x1B, escape: 0x1B, space: 0x20, backspace: 0x08, del: 0x2E, delete: 0x2E,
    up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22, capslock: 0x14 };
  if (M[key] != null) return M[key];
  if (/^[a-z]$/.test(key)) return key.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0);
  if (/^f([1-9]|1[0-2])$/.test(key)) return 0x70 + (parseInt(key.slice(1), 10) - 1);
  return null;
}
function nutKey(key) {
  const K = NUT.Key, M = { shift: K.LeftShift, ctrl: K.LeftControl, control: K.LeftControl, alt: K.LeftAlt, win: K.LeftWin, cmd: K.LeftCmd, meta: K.LeftCmd, super: K.LeftWin,
    enter: K.Return, return: K.Return, tab: K.Tab, esc: K.Escape, escape: K.Escape, space: K.Space, backspace: K.Backspace, del: K.Delete, delete: K.Delete,
    up: K.Up, down: K.Down, left: K.Left, right: K.Right, home: K.Home, end: K.End };
  if (M[key]) return M[key];
  if (/^[0-9]$/.test(key)) return K['Num' + key];   // v158 — nut.js: dígitos = Num0..Num9
  if (/^[a-z]$/.test(key)) return K[key.toUpperCase()];
  if (/^f([1-9]|1[0-2])$/.test(key)) return K[key.toUpperCase()];
  return null;
}
function macMod(key) { return ({ shift: 'shift', ctrl: 'control', control: 'control', alt: 'option', option: 'option', cmd: 'command', win: 'command', meta: 'command' })[key] || null; }
function xKey(key) { return ({ ctrl: 'ctrl', control: 'ctrl', alt: 'alt', shift: 'shift', win: 'super', cmd: 'super', meta: 'super', enter: 'Return', return: 'Return', esc: 'Escape', escape: 'Escape', space: 'space', del: 'Delete', delete: 'Delete', up: 'Up', down: 'Down', left: 'Left', right: 'Right' })[key] || key; }

/* ---- construir un trazo suave: anchors (from → points… → to) interpolados ---- */
function buildDragPath(a) {
  const fx = Math.round(+a.from_x), fy = Math.round(+a.from_y);
  if (!isFinite(fx) || !isFinite(fy)) return { error: 'from_x/from_y inválidos.' };
  const anchors = [[fx, fy]];
  if (Array.isArray(a.points)) {
    for (const p of a.points.slice(0, 400)) {
      const x = Math.round(+(p && p.x)), y = Math.round(+(p && p.y));
      if (isFinite(x) && isFinite(y)) anchors.push([x, y]);
    }
  }
  const tx = Math.round(+a.to_x), ty = Math.round(+a.to_y);
  if (isFinite(tx) && isFinite(ty)) anchors.push([tx, ty]);
  if (anchors.length < 2) return { error: 'Indica al menos to_x/to_y o un array points con destino.' };
  const dur = Math.min(Math.max(parseInt(a.duration_ms, 10) || 400, 0), 20000);
  const segLen = []; let total = 0;
  for (let i = 1; i < anchors.length; i++) { const L = Math.hypot(anchors[i][0] - anchors[i - 1][0], anchors[i][1] - anchors[i - 1][1]); segLen.push(L); total += L; }
  const target = Math.max(anchors.length - 1, Math.min(300, Math.round(dur / 12) || Math.round(total / 8) || 12));
  const route = [];   // v158 — no sombrear el módulo require('path')
  for (let i = 1; i < anchors.length; i++) {
    const x0 = anchors[i - 1][0], y0 = anchors[i - 1][1], x1 = anchors[i][0], y1 = anchors[i][1];
    const n = Math.max(1, Math.round(target * (segLen[i - 1] / (total || 1))));
    for (let s = 1; s <= n; s++) { const t = s / n; route.push([Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t)]); }
  }
  if (!route.length) route.push([anchors[anchors.length - 1][0], anchors[anchors.length - 1][1]]);
  const last = anchors[anchors.length - 1];
  return { fx, fy, tx: last[0], ty: last[1], path: route, dur, stepDelay: dur > 0 ? dur / route.length : 0 };
}

async function mouseDrag(a) {
  const btn = normBtn(a.button);
  const P = buildDragPath(a);
  if (P.error) return P;
  const nowMoved = { from: [P.fx, P.fy], to: [P.tx, P.ty], points: P.path.length, button: btn, duration_ms: P.dur };
  if (NUT) {
    try {
      const B = nutBtn(btn);
      await NUT.mouse.setPosition(new NUT.Point(P.fx, P.fy));
      await NUT.mouse.pressButton(B);
      const ep0 = stopEpoch;
      try { for (const pt of P.path) { if (ep0 !== stopEpoch) break; await NUT.mouse.setPosition(new NUT.Point(pt[0], pt[1])); if (P.stepDelay >= 1) await sleep(P.stepDelay); } }
      finally { await NUT.mouse.releaseButton(B); }
      return { ok: true, dragged: nowMoved };
    } catch (e) { /* cae al backend del SO */ }
  }
  if (PLATFORM === 'win32') {
    const dn = winBtnPair(btn)[0], up = winBtnPair(btn)[1];
    /* v158 — dos arrays PARALELOS (no anidados): con 1 solo punto, @(x,y)
       anidado lo aplanaría PowerShell y el drag soltaría en el sitio erróneo.
       $xs=@(500) conserva Count=1. try/finally: el botón SIEMPRE se suelta. */
    const xsLit = P.path.map((p) => p[0]).join(',');
    const ysLit = P.path.map((p) => p[1]).join(',');
    const delay = P.stepDelay >= 1 ? 'Start-Sleep -Milliseconds ' + Math.round(P.stepDelay) + ';' : '';
    const script = PS_FORMS + PS_ME + psPoint(P.fx, P.fy) +
      '[Wm.Me]::mouse_event(' + dn + ',0,0,0,0);' +
      'try{$xs=@(' + xsLit + ');$ys=@(' + ysLit + ');' +
      'for($i=0;$i -lt $xs.Count;$i++){[System.Windows.Forms.Cursor]::Position=New-Object System.Drawing.Point($xs[$i],$ys[$i]);' + delay + '}}' +
      'finally{[Wm.Me]::mouse_event(' + up + ',0,0,0,0);}';
    heldMark('btn', btn);   /* v224 · si PARAR mata el guion a mitad, su «finally» no corre: así el botón se suelta igual */
    const r = await psRun(script, P.dur + 20000);
    heldClear('btn', btn);
    return r.ok ? { ok: true, dragged: nowMoved } : { error: r.err || 'fallo al arrastrar' };
  }
  if (PLATFORM === 'darwin') {
    if (await which('cliclick')) {
      /* cliclick solo arrastra con el botón IZQUIERDO (dd/du). Para derecho/medio
         hace falta nut.js. */
      if (btn !== 'left') return { error: 'En mac el arrastre con el botón ' + btn + ' necesita @nut-tree-fork/nut-js (cliclick solo arrastra con el izquierdo).' };
      const seg = ['cliclick', 'dd:' + P.fx + ',' + P.fy];
      const w = P.stepDelay >= 1 ? Math.min(500, Math.round(P.stepDelay)) : 0;
      for (const p of P.path) { if (w) seg.push('w:' + w); seg.push('m:' + p[0] + ',' + p[1]); }
      seg.push('du:' + P.tx + ',' + P.ty);
      heldMark('btn', btn); /* red de seguridad: si el proceso muere a mitad, el watchdog lo suelta */
      const r = await runShell(seg.join(' '), { timeout_ms: P.dur + 20000 });
      heldClear('btn', btn);
      return r.ok ? { ok: true, dragged: nowMoved } : { error: r.stderr || 'fallo al arrastrar (cliclick)' };
    }
    return { error: 'Instala cliclick (brew install cliclick) o @nut-tree-fork/nut-js para arrastrar en mac.' };
  }
  if (await which('xdotool')) {
    const b = xBtnNum(btn);
    let seq = 'mousemove ' + P.fx + ' ' + P.fy + ' mousedown ' + b;
    for (const p of P.path) seq += ' mousemove ' + p[0] + ' ' + p[1];
    seq += ' mouseup ' + b;
    heldMark('btn', btn); /* red de seguridad mientras dura el trazo */
    const r = await runShell('xdotool ' + seq, { timeout_ms: P.dur + 20000 });
    heldClear('btn', btn);
    return r.ok ? { ok: true, dragged: nowMoved } : { error: r.stderr || 'fallo al arrastrar (xdotool)' };
  }
  return { error: 'Instala xdotool para arrastrar en Linux.' };
}

/* down/up individuales (mantener pulsado entre llamadas). internal=true evita
   re-registrar en held cuando lo llama el watchdog / releaseHeld. */
async function mouseButton(a, down, internal) {
  const btn = normBtn(a.button);
  if (a.x != null && a.y != null) { const mv = await mouseMove(a.x, a.y); if (mv.error) return mv; }
  let ok = false, errMsg = '';
  if (NUT) {
    try { const B = nutBtn(btn); if (down) await NUT.mouse.pressButton(B); else await NUT.mouse.releaseButton(B); ok = true; } catch (e) { errMsg = String(e && e.message || e); }
  }
  if (!ok && PLATFORM === 'win32') {
    const flag = winBtnPair(btn)[down ? 0 : 1];
    const r = await psRun(PS_ME + '[Wm.Me]::mouse_event(' + flag + ',0,0,0,0);');
    ok = r.ok; errMsg = r.err;
  } else if (!ok && PLATFORM === 'darwin') {
    if (btn !== 'left') return { error: 'En mac mantener el botón ' + btn + ' pulsado necesita @nut-tree-fork/nut-js (cliclick solo sostiene el izquierdo con dd/du).' };
    if (await which('cliclick')) {
      const pt = (a.x != null && a.y != null) ? (Math.round(a.x) + ',' + Math.round(a.y)) : '.';
      const r = await runShell('cliclick ' + (down ? 'dd' : 'du') + ':' + pt); ok = r.ok;
    } else errMsg = 'Instala cliclick o @nut-tree-fork/nut-js para mantener el botón en mac.';
  } else if (!ok && PLATFORM !== 'win32') {
    if (await which('xdotool')) { const r = await runShell('xdotool mouse' + (down ? 'down' : 'up') + ' ' + xBtnNum(btn)); ok = r.ok; if (!ok) errMsg = r.stderr; }
    else errMsg = 'Instala xdotool para mantener el botón en Linux.';
  }
  if (!ok) return { error: errMsg || 'fallo al mantener el botón' };
  if (!internal) { if (down) heldMark('btn', btn); else heldClear('btn', btn); }
  else if (!down) heldClear('btn', btn);
  return { ok: true, button: btn, state: down ? 'down' : 'up' };
}

/* rueda: dy>0 baja, dy<0 sube; dx>0 derecha, dx<0 izquierda. Unidad = muescas. */
async function mouseScroll(a) {
  let dx = Math.round(+a.dx || 0), dy = Math.round(+a.dy || 0);
  if (!dx && !dy) return { error: 'Indica dx y/o dy (cantidad de scroll en muescas; dy>0 baja, dy<0 sube).' };
  dx = Math.max(-100, Math.min(100, dx)); dy = Math.max(-100, Math.min(100, dy));
  if (a.x != null && a.y != null) { const mv = await mouseMove(a.x, a.y); if (mv.error) return mv; }
  if (NUT) {
    try {
      if (dy > 0) await NUT.mouse.scrollDown(dy); else if (dy < 0) await NUT.mouse.scrollUp(-dy);
      if (dx > 0) await NUT.mouse.scrollRight(dx); else if (dx < 0) await NUT.mouse.scrollLeft(-dx);
      return { ok: true, dx, dy };
    } catch (e) { /* cae al backend del SO */ }
  }
  if (PLATFORM === 'win32') {
    let scr = PS_ME;
    if (dy) scr += '[Wm.Me]::mouse_event(0x0800,0,0,' + (-dy * 120) + ',0);';   // WHEEL: + = arriba → invertimos
    if (dx) scr += '[Wm.Me]::mouse_event(0x1000,0,0,' + (dx * 120) + ',0);';    // HWHEEL: + = derecha
    const r = await psRun(scr);
    return r.ok ? { ok: true, dx, dy } : { error: r.err || 'fallo al hacer scroll' };
  }
  if (PLATFORM === 'linux' && await which('xdotool')) {
    if (dy) { const b = dy > 0 ? 5 : 4; await runShell('xdotool click --repeat ' + Math.abs(dy) + ' ' + b); }
    if (dx) { const b = dx > 0 ? 7 : 6; await runShell('xdotool click --repeat ' + Math.abs(dx) + ' ' + b); }
    return { ok: true, dx, dy };
  }
  if (PLATFORM === 'darwin') return { error: 'La rueda en mac necesita @nut-tree-fork/nut-js (cliclick no tiene scroll). Instálalo: npm i -g @nut-tree-fork/nut-js.' };
  return { error: 'No hay backend de scroll en este sistema (instala @nut-tree-fork/nut-js o xdotool).' };
}

/* teclas sostenidas (modificadoras y normales). internal=true → viene del watchdog */
async function keyState(a, down, internal) {
  const key = String(a.key || '').trim().toLowerCase();
  if (!key) return { error: 'Falta key (shift, ctrl, alt, win, o una tecla).' };
  /* v158 · seguridad — solo alfanumérico: mata cualquier inyección de shell en
     la rama xdotool (una tecla sostenida siempre es shift/ctrl/letra/f5…). */
  if (!/^[a-z0-9]+$/.test(key)) return { error: 'Tecla no válida para mantener: ' + key + ' (usa shift, ctrl, alt, win o una tecla simple).' };
  let ok = false, errMsg = '';
  if (NUT) {
    try { const kk = nutKey(key); if (kk != null) { if (down) await NUT.keyboard.pressKey(kk); else await NUT.keyboard.releaseKey(kk); ok = true; } } catch (e) { errMsg = String(e && e.message || e); }
  }
  if (!ok && PLATFORM === 'win32') {
    const vk = winVK(key);
    if (vk == null) return { error: 'Tecla no reconocida para mantener: ' + key };
    const r = await psRun(PS_KE + '[Wk.Ke]::keybd_event(' + vk + ',0,' + (down ? 0 : 2) + ',0);');
    ok = r.ok; errMsg = r.err;
  } else if (!ok && PLATFORM === 'darwin') {
    const mod = macMod(key);
    if (!mod) return { error: 'En mac solo se pueden MANTENER las modificadoras (shift, ctrl, alt/option, cmd): ' + key };
    if (await which('cliclick')) { const r = await runShell('cliclick ' + (down ? 'kd' : 'ku') + ':' + ({ control: 'ctrl', option: 'alt', command: 'cmd', shift: 'shift' }[mod] || mod)); ok = r.ok; }
    else { const r = await osaRun('tell application "System Events" to key ' + (down ? 'down' : 'up') + ' ' + mod); ok = r.ok; errMsg = r.err; }
  } else if (!ok && PLATFORM !== 'win32') {
    if (await which('xdotool')) { const r = await runShell('xdotool key' + (down ? 'down' : 'up') + ' ' + xKey(key)); ok = r.ok; if (!ok) errMsg = r.stderr; }
    else errMsg = 'Instala xdotool para mantener teclas en Linux.';
  }
  if (!ok) return { error: errMsg || 'fallo al mantener la tecla' };
  if (!internal) { if (down) heldMark('key', key); else heldClear('key', key); }
  else if (!down) heldClear('key', key);
  return { ok: true, key, state: down ? 'down' : 'up' };
}

/* ---- apps ---- */
async function openApp(a) {
  const app = String(a.app || '').trim();
  if (!app) return { error: 'Falta el nombre/ruta de la app.' };
  const extra = a.args ? (' ' + a.args) : '';
  if (PLATFORM === 'win32') return await runShell('start "" ' + JSON.stringify(app) + extra, { detach: true });
  if (PLATFORM === 'darwin') return await runShell('open ' + (app.indexOf('/') < 0 ? '-a ' : '') + JSON.stringify(app) + (extra ? ' --args' + extra : ''), { detach: true });
  return await runShell(JSON.stringify(app) + extra + ' >/dev/null 2>&1 &', { detach: true });
}
async function listApps() {
  if (PLATFORM === 'win32') {
    const r = await psRun('Get-Process | Where-Object {$_.MainWindowTitle} | Select-Object Id,ProcessName,MainWindowTitle | ConvertTo-Json -Compress');
    let wins = []; try { wins = JSON.parse(r.out || '[]'); if (!Array.isArray(wins)) wins = [wins]; } catch (e) {}
    return { ok: true, windows: wins.map(w => ({ pid: w.Id, name: w.ProcessName, title: w.MainWindowTitle })) };
  }
  if (PLATFORM === 'darwin') {
    const r = await osaRun('tell application "System Events" to get name of (every process whose background only is false)');
    return { ok: true, apps: String(r.out || '').split(',').map(s => s.trim()).filter(Boolean) };
  }
  const r = await runShell("ps -e -o pid=,comm= | head -n 200");
  return { ok: true, processes: String(r.stdout || '').trim().split('\n').map(l => l.trim()) };
}
async function closeApp(a) {
  if (a.pid) {
    if (PLATFORM === 'win32') return await runShell('taskkill /PID ' + parseInt(a.pid, 10) + ' /T /F');
    return await runShell('kill ' + parseInt(a.pid, 10));
  }
  const name = String(a.name || '').trim();
  if (!name) return { error: 'Indica name o pid.' };
  if (PLATFORM === 'win32') return await runShell('taskkill /IM ' + JSON.stringify(name.endsWith('.exe') ? name : name + '.exe') + ' /T /F');
  if (PLATFORM === 'darwin') { const r = await osaRun('tell application ' + JSON.stringify(name) + ' to quit'); return r.ok ? { ok: true } : await runShell('pkill -x ' + shq(name)); }
  return await runShell('pkill -f ' + shq(name));
}

/* ---- ventanas: minimizar / restaurar / maximizar / enfocar / cerrar ----
   Herramienta DEDICADA para que el agente NO tenga que adivinar con el ratón
   (antes cerraba la ventana en vez de minimizarla). Busca por título (parcial)
   o por pid. */
function psStr(s) { return '(' + psB64(s) + ')'; }   /* v224 · antes: comillas simples duplicadas (las tipográficas rompían la orden) */
async function windowOp(a) {
  const op = String(a.op || 'focus').toLowerCase();
  const title = String(a.title || '').trim();
  if (!title && !a.pid) return { error: 'Indica title (parcial) o pid de la ventana.' };
  if (PLATFORM === 'win32') {
    const finder = a.pid
      ? ('Get-Process -Id ' + parseInt(a.pid, 10) + ' -ErrorAction SilentlyContinue')
      : ('Get-Process | Where-Object { $_.MainWindowTitle -and $_.MainWindowTitle -like ' + psStr('*' + title + '*') + ' }');
    if (op === 'close') {
      const r = await psRun('$w=' + finder + ' | Select-Object -First 1; if($w){$w.CloseMainWindow()|Out-Null;Write-Output "ok"}else{Write-Output "nowin"}');
      if (/nowin/.test(r.out)) return { error: 'No encontré una ventana que coincida con ' + (title || a.pid) + '.' };
      return r.ok ? { ok: true, op } : { error: r.err || 'fallo al cerrar' };
    }
    const code = { minimize: 6, maximize: 3, restore: 9, focus: 9 }[op];
    if (code == null) return { error: 'op de ventana desconocida (minimize|maximize|restore|focus|close).' };
    const script =
      "Add-Type -Name Win -Namespace W -MemberDefinition '[DllImport(\"user32.dll\")]public static extern bool ShowWindowAsync(IntPtr h,int n);[DllImport(\"user32.dll\")]public static extern bool SetForegroundWindow(IntPtr h);' -ErrorAction SilentlyContinue;" +
      '$p=' + finder + ' | Select-Object -First 1;' +
      'if($p -and $p.MainWindowHandle -ne 0){[W.Win]::ShowWindowAsync($p.MainWindowHandle,' + code + ')|Out-Null;' +
      ((op === 'focus' || op === 'restore' || op === 'maximize') ? '[W.Win]::SetForegroundWindow($p.MainWindowHandle)|Out-Null;' : '') +
      'Write-Output "ok"}else{Write-Output "nowin"}';
    const r = await psRun(script);
    if (/nowin/.test(r.out)) return { error: 'No encontré una ventana visible que coincida con ' + (title || a.pid) + '.' };
    return r.ok ? { ok: true, op, title: title || null } : { error: r.err || 'fallo' };
  }
  if (PLATFORM === 'darwin') {
    if (op === 'focus' || op === 'restore') { const r = await osaRun('tell application ' + JSON.stringify(title) + ' to activate'); return r.ok ? { ok: true, op } : { error: r.err }; }
    if (op === 'minimize') { await osaRun('tell application ' + JSON.stringify(title) + ' to activate'); const r = await osaRun('tell application "System Events" to keystroke "m" using command down'); return r.ok ? { ok: true, op } : { error: r.err }; }
    if (op === 'maximize') { const r = await osaRun('tell application ' + JSON.stringify(title) + ' to activate'); return r.ok ? { ok: true, op, note: 'traída al frente (mac no tiene "maximizar" universal)' } : { error: r.err }; }
    if (op === 'close') { await osaRun('tell application ' + JSON.stringify(title) + ' to activate'); const r = await osaRun('tell application "System Events" to keystroke "w" using command down'); return r.ok ? { ok: true, op } : { error: r.err }; }
    return { error: 'op de ventana desconocida.' };
  }
  if (await which('xdotool')) {
    const sel = a.pid ? ('$(xdotool search --pid ' + parseInt(a.pid, 10) + ' | head -1)') : ('$(xdotool search --name ' + shq(title) + ' | head -1)');
    const cmd = { minimize: 'windowminimize', maximize: 'windowsize 100% 100%', restore: 'windowactivate', focus: 'windowactivate', close: 'windowclose' }[op];
    if (!cmd) return { error: 'op de ventana desconocida.' };
    await runShell('W=' + sel + '; [ -n "$W" ] && xdotool ' + cmd + ' "$W"');
    return { ok: true, op };
  }
  return { error: 'Instala xdotool para gestionar ventanas en Linux.' };
}

/* ---- portapapeles ---- */
async function clipboard(a) {
  const op = a.op || 'read';
  if (op === 'write') {
    const text = String(a.text == null ? '' : a.text);
    if (PLATFORM === 'win32') { const r = await psRun(psClipScript(text)); return r.ok ? { ok: true } : { error: r.err }; }
    if (PLATFORM === 'darwin') return await new Promise(res => { const p = spawn('pbcopy'); p.on('close', () => res({ ok: true })); p.stdin.end(text); });
    const bin = await which('xclip') ? 'xclip -selection clipboard' : (await which('xsel') ? 'xsel --clipboard --input' : null);
    if (!bin) return { error: 'Instala xclip para el portapapeles en Linux.' };
    return await new Promise(res => { const p = spawn('sh', ['-c', bin]); p.on('close', () => res({ ok: true })); p.stdin.end(text); });
  }
  if (PLATFORM === 'win32') { const r = await psRun('Get-Clipboard -Raw'); return { ok: true, text: r.out }; }
  if (PLATFORM === 'darwin') { const r = await runShell('pbpaste'); return { ok: true, text: r.stdout }; }
  const r = await runShell('xclip -selection clipboard -o 2>/dev/null || xsel --clipboard --output 2>/dev/null');
  return { ok: true, text: r.stdout };
}

/* ---- archivos (todo el disco, más allá de la carpeta del navegador) ---- */
async function fsOp(a) {
  const op = a.op || '';
  const p = a.path ? path.resolve(a.path) : null;
  try {
    if (op === 'list') {
      const items = fs.readdirSync(p, { withFileTypes: true }).slice(0, 2000).map(d => {
        let size = null, mtime = null; try { const st = fs.statSync(path.join(p, d.name)); size = st.size; mtime = st.mtime.toISOString(); } catch (e) {}
        return { name: d.name, kind: d.isDirectory() ? 'dir' : 'file', size, modified: mtime };
      });
      return { ok: true, path: p, entries: items };
    }
    if (op === 'read') {
      const st = fs.statSync(p);
      if (a.encoding === 'base64') { if (st.size > 8 * 1024 * 1024) return { error: 'Archivo >8MB para base64.' }; return { ok: true, path: p, size: st.size, base64: fs.readFileSync(p).toString('base64') }; }
      let txt = fs.readFileSync(p, 'utf8');
      const total = txt.split('\n').length;
      if (a.start_line || a.end_line) { const L = txt.split('\n'); txt = L.slice((a.start_line || 1) - 1, a.end_line || L.length).join('\n'); }
      if (txt.length > 200000) txt = txt.slice(0, 200000) + '\n…[recortado]';
      return { ok: true, path: p, size: st.size, total_lines: total, content: txt };
    }
    if (op === 'write') {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      const data = a.encoding === 'base64' ? Buffer.from(String(a.content || '').replace(/^data:[^,]*,/, ''), 'base64') : String(a.content == null ? '' : a.content);
      if (a.append) fs.appendFileSync(p, data); else fs.writeFileSync(p, data);
      return { ok: true, path: p, bytes: fs.statSync(p).size };
    }
    if (op === 'mkdir') { fs.mkdirSync(p, { recursive: true }); return { ok: true, path: p }; }
    if (op === 'delete') {
      const bad = catastrofico('rm -rf ' + p); if (bad) return { error: 'BLOQUEADO (' + bad + ').' };
      const st = fs.statSync(p);
      if (st.isDirectory() && !a.recursive) return { error: 'Es carpeta: pasa recursive:true.' };
      fs.rmSync(p, { recursive: !!a.recursive, force: true });
      return { ok: true, path: p, deleted: true };
    }
    if (op === 'move') { const to = path.resolve(a.to); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.renameSync(p, to); return { ok: true, from: p, to }; }
    if (op === 'stat') { const st = fs.statSync(p); return { ok: true, path: p, kind: st.isDirectory() ? 'dir' : 'file', size: st.size, modified: st.mtime.toISOString() }; }
    return { error: 'op desconocida: ' + op + ' (list|read|write|mkdir|delete|move|stat).' };
  } catch (e) { return { error: String(e && e.message || e) }; }
}

/* ─────────────────────────── despachador de acciones ────────────────────── */
async function dispatch(action, args) {
  args = args || {};
  switch (action) {
    case 'exec': case 'run': return await runShell(args.command, args);   /* v224 · «run» = lo que mandaba el panel para sys_run */
    case 'open_app': return await openApp(args);
    case 'list_apps': return await listApps();
    case 'close_app': return await closeApp(args);
    case 'window': return await windowOp(args);
    case 'screenshot': return await screenshot();
    case 'mouse_move': return await mouseMove(args.x, args.y);
    case 'click': return await click(args);
    case 'mouse_drag': return await mouseDrag(args);
    case 'mouse_down': return await mouseButton(args, true, false);
    case 'mouse_up': return await mouseButton(args, false, false);
    case 'mouse_scroll': return await mouseScroll(args);
    case 'type': return await typeText(args.text);
    case 'key': return await pressKey(args.keys);
    case 'key_down': return await keyState(args, true, false);
    case 'key_up': return await keyState(args, false, false);
    case 'release_all': return { ok: true, released: await releaseHeld() }; /* soltar TODO lo sostenido (red de seguridad) */
    case 'clipboard': return await clipboard(args);
    case 'fs': return await fsOp(args);
    default: return { error: 'Acción desconocida: ' + action };
  }
}

/* ──────────────────────────────── servidor HTTP ─────────────────────────── */
function cors(req, res) {
  const origin = ALLOW_ORIGIN === '*' ? (req.headers.origin || '*') : ALLOW_ORIGIN;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'POST, GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'content-type, x-bytgon-bridge');
  res.setHeader('Access-Control-Allow-Private-Network', 'true'); // clave para que el panel (https) llegue a 127.0.0.1
  res.setHeader('Cache-Control', 'no-store');
}
function send(res, code, obj) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); }
function readBody(req) {
  return new Promise((resolve) => {
    const chunks = []; let len = 0;
    req.on('data', c => { len += c.length; if (len < 24 * 1024 * 1024) chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

let CAPS = null;
const server = http.createServer(async (req, res) => {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = (req.url || '/').split('?')[0];

  /* /ping — sin token: solo dice que el puente existe (para que el panel lo detecte) */
  if (url === '/ping' || url === '/') {
    return send(res, 200, { ok: true, bridge: 'bytgon', version: VERSION, needs_token: true });   /* v224 · sin código no se dice ni el nombre del equipo ni el sistema */
  }

  const body = await readBody(req);

  /* /claim — emparejamiento cómodo: durante 10 min tras arrancar, con el PIN de consola */
  if (url === '/claim') {
    if (Date.now() - startedAt > PAIR_WINDOW_MS) return send(res, 403, { error: 'Ventana de emparejamiento cerrada. Reinicia el puente o pega el código completo.' });
    if (pinTries >= 8) return send(res, 429, { error: 'Demasiados intentos. Reinicia el puente.' });
    if (String(body.pin || '').toUpperCase().replace(/\s/g, '') !== PIN) { pinTries++; return send(res, 401, { error: 'PIN incorrecto.', tries_left: 8 - pinTries }); }
    return send(res, 200, { ok: true, token: TOKEN, caps: CAPS });
  }

  /* resto: exige token */
  const tok = req.headers['x-bytgon-bridge'] || body.token;
  if (tok !== TOKEN) return send(res, 401, { error: 'Token inválido o ausente.' });

  if (url === '/hello') return send(res, 200, { ok: true, version: VERSION, os: PLATFORM, host: os.hostname(), home: HOME, caps: CAPS, features: { stop: true, queue: true, shot_size: true } });
  /* v224 · PARAR: no espera a la cola. Mata lo que corre, suelta lo pulsado y lo pendiente ya no empieza. */
  if (url === '/stop') { try { const r = await stopAll(); console.log('  ⏹ PARADO por el usuario' + (r.was ? ' (estaba: ' + r.was + ')' : '') + '.'); return send(res, 200, r); } catch (e) { return send(res, 200, { ok: false, error: String(e && e.message || e) }); } }
  if (url === '/status') return send(res, 200, { ok: true, version: VERSION, running: running ? { action: running.action, ms: Date.now() - running.since } : null });
  if (url === '/act') {
    const action = String(body.action || '');
    try {
      const t0 = Date.now();
      const result = await enqueue(String(body.id || '').slice(0, 80), action, body.args || {});   /* v224 · de una en una */
      return send(res, 200, { ok: !(result && result.error), action, ms: Date.now() - t0, result });
    } catch (e) { return send(res, 200, { ok: false, action, result: { error: String(e && e.message || e) } }); }
  }
  return send(res, 404, { error: 'Ruta desconocida.' });
});

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') { console.error('\n⚠  El puerto ' + PORT + ' ya está en uso. ¿Otro Puente abierto? Ciérralo o usa BYTGON_BRIDGE_PORT=otro.\n'); process.exit(1); }
  console.error('Error del servidor:', e && e.message || e);
});

if (process.env.BYTGON_BRIDGE_AS_MODULE === '1') {   /* solo los bancos: cargar sus piezas sin arrancar el servidor */
  module.exports = { VERSION, psB64, shq, sendKeysEscape, psTypeScript, psKeysScript, psClipScript, psStr, pngSize, PS_DPI, catastrofico, enqueue, stopAll, runShell, server,
    _state: () => ({ stopEpoch, running, children: children.size }) };
} else (async () => {
  CAPS = await detectCaps();
  server.listen(PORT, HOST, () => {
    const line = '─'.repeat(58);
    console.log('\n' + line);
    console.log('  🐲  PUENTE LOCAL DE BYTGON  ·  v' + VERSION + '  ·  activo');
    console.log(line);
    console.log('  Escuchando en   http://' + HOST + ':' + PORT + '  (solo tu PC)');
    console.log('  Sistema         ' + PLATFORM + '   ·   backend ' + CAPS.backend);
    console.log('  Capacidades     ' + Object.keys(CAPS).filter(k => CAPS[k] === true).join(', '));
    if (CAPS.mouse_drag) console.log('  🖐 Mano humana   arrastrar/dibujar, botón y teclas sostenidos, rueda' + (CAPS.mouse_scroll ? '' : ' (rueda: instala nut.js)'));
    console.log('');
    console.log('  ┌─ PARA CONECTAR EN EL PANEL (una vez) ─────────────────┐');
    console.log('  │  Opción rápida (10 min):  PIN =  ' + PIN + '                 │');
    console.log('  │  Opción siempre:  pega este código completo:          │');
    console.log('  │  ' + TOKEN);
    console.log('  └───────────────────────────────────────────────────────┘');
    console.log('');
    console.log('  Abre Bytgon → botón 🖥 “Control del PC” → Conectar.');
    console.log('  Para PARAR al agente: el botón «Parar» del panel (corta la acción en curso).');
    console.log('  Para cerrar el puente: Ctrl+C  (o cierra esta ventana).');
    console.log(line + '\n');
    if (!CAPS.mouse || !CAPS.screenshot) {
      console.log('  ℹ  Ratón/captura por instalar en este sistema. En Windows y mac');
      console.log('     funcionan de fábrica; en Linux: sudo apt install scrot xdotool');
      console.log('     o instala  npm i -g @nut-tree-fork/nut-js  para precisión total.\n');
    }
  });
})();

process.on('SIGINT', async () => {
  /* v158 — soltar TODO lo que quedara pulsado antes de irnos (que nunca quede
     un botón/tecla «pegado» tras cerrar el puente). */
  try { await releaseHeld(); } catch (e) {}
  console.log('\n👋  Puente cerrado. Bytgon ya no puede tocar este PC.\n');
  process.exit(0);
});
process.on('uncaughtException', (e) => { try { console.error('Aviso (seguimos vivos):', e && e.message || e); } catch (x) {} });
