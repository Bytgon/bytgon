#!/usr/bin/env node
// instaladores/ci/comprobar-desinstalado.mjs — ¿se ha desinstalado DE VERDAD? Las poscondiciones, miradas desde fuera.
//   node instaladores/ci/comprobar-desinstalado.mjs <carpeta de Bytgon> <puerto> [archivo con lo que dijo la desinstalación] [código con que salió]
// Sale con 1 si queda algo: la carpeta, un servidor contestando en su puerto, el arranque automático, los accesos, la entrada de
// «Aplicaciones» de Windows o el último paso sin borrar; o si la desinstalación dijo algo que no debía («No se ha encontrado el
// archivo por lotes») o no dijo que había terminado.
import fs from 'node:fs'; import os from 'node:os'; import net from 'node:net'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [home, puerto = '4000', salida = '', codigo = ''] = process.argv.slice(2); let mal = 0;
if (!home) { console.error('uso: comprobar-desinstalado.mjs <carpeta de Bytgon> <puerto> [salida.txt] [código]'); process.exit(2); }
const t = (que, ok, det = '') => { console.log((ok ? '  ✓ ' : '  ✗ ') + que + (ok || det === '' ? '' : '  → ' + det)); if (!ok) mal++; };
const WIN = process.platform === 'win32', MAC = process.platform === 'darwin'; const H = os.homedir();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abre = (port) => new Promise((res) => { const s = net.connect({ host: '127.0.0.1', port, timeout: 2000 }); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); s.on('timeout', () => { s.destroy(); res(false); }); });

/* en Windows lo último (Node, el mando, la carpeta) lo borra el último paso cuando Node ya ha salido: se le dan unos segundos */
let hay = fs.existsSync(home); for (let i = 0; i < 30 && hay; i++) { await sleep(500); hay = fs.existsSync(home); }
t('la carpeta de Bytgon ya no existe (' + home + ')', !hay, hay ? fs.readdirSync(home).slice(0, 12).join(', ') : '');
let vivo = await abre(Number(puerto)); for (let i = 0; i < 20 && vivo; i++) { await sleep(500); vivo = await abre(Number(puerto)); }
t('en su puerto (' + puerto + ') ya no contesta nadie: no queda un servidor huérfano', !vivo);
const restos = [];
if (WIN) {
  const ap = process.env.APPDATA || path.join(H, 'AppData', 'Roaming');
  for (const f of [path.join(ap, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'Bytgon.cmd'), path.join(H, 'Desktop', 'Bytgon.lnk'), path.join(H, 'Desktop', 'Bytgon.cmd'), path.join(H, 'OneDrive', 'Desktop', 'Bytgon.lnk')]) if (fs.existsSync(f)) restos.push(f);
  const tmp = process.env.TEMP || os.tmpdir(); let l = []; try { l = fs.readdirSync(tmp); } catch { l = []; }
  for (const f of l) if (/^bytgon-remate-\d+\.cmd$/i.test(f)) restos.push(path.join(tmp, f) + ' (el último paso no se ha borrado a sí mismo)');
  const rq = spawnSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s'], { encoding: 'utf8' });
  for (const x of String(rq.stdout || '').split(/\r?\n/)) if (/InstallLocation/i.test(x) && x.toLowerCase().includes(path.resolve(home).toLowerCase())) restos.push('registro (Aplicaciones): ' + x.trim());
} else {
  for (const f of [path.join(H, '.config', 'systemd', 'user', 'bytgon.service'), path.join(H, 'Library', 'LaunchAgents', 'com.bytgon.agente.plist'), path.join(H, '.local', 'share', 'applications', 'bytgon.desktop')]) if (fs.existsSync(f)) restos.push(f);
  const enl = path.join(H, '.local', 'bin', 'bytgon'); try { if (fs.lstatSync(enl).isSymbolicLink() && fs.readlinkSync(enl).startsWith(home)) restos.push(enl + ' (un enlace que ya no lleva a ningún sitio)'); } catch { /* no estaba */ }
  /* ningún proceso con «server.js» lanzado desde esa carpeta (donde el sistema deje saberlo) */
  const ps = spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' }); for (const x of String(ps.stdout || '').split('\n')) if (x.includes(home) && /server\.js/.test(x)) restos.push('proceso: ' + x.trim().slice(0, 120));
}
t('no queda arranque automático, ni accesos, ni entrada en Aplicaciones, ni el último paso, ni procesos', restos.length === 0, restos.join(' ¦ '));
if (salida) {
  let dicho = ''; try { dicho = fs.readFileSync(salida, 'latin1'); } catch { dicho = ''; }
  t('la desinstalación no se quedó sin su archivo a medias («No se ha encontrado el archivo por lotes» / «The batch file cannot be found»)', !/archivo por lotes|batch file cannot be found|cannot find the batch/i.test(dicho), (dicho.match(/.*(archivo por lotes|batch file).*/i) || [''])[0].slice(0, 160));
  t('y dijo que había terminado', /se ha quitado de este equipo|has been removed from this machine/.test(dicho) && !/NO se ha desinstalado|has NOT been/.test(dicho), dicho.slice(-300).replace(/\r?\n/g, ' ¦ '));
}
if (codigo !== '') t('y salió con código 0', String(codigo).trim() === '0', codigo);
console.log(mal ? `\n${mal} comprobación(es) fallan: la desinstalación NO ha quedado limpia` : '\ndesinstalado de verdad'); process.exit(mal ? 1 : 0);
