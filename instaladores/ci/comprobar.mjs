#!/usr/bin/env node
// instaladores/ci/comprobar.mjs — ¿ha quedado bien instalado? Mira un Bytgon recién puesto por el instalador local.
//   node instaladores/ci/comprobar.mjs <carpeta de Bytgon (~/Bytgon o %LOCALAPPDATA%\Bytgon)> [huevo esperado]
// Sale con 1 si algo no cuadra. No cambia nada salvo crear el acceso de dueño de esa instalación de pruebas (al final).
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [home, huevo = 'agua'] = process.argv.slice(2); let mal = 0;
const t = (que, ok, det = '') => { console.log((ok ? '  ✓ ' : '  ✗ ') + que + (ok || det === '' ? '' : '  → ' + det)); if (!ok) mal++; };
const ficha = JSON.parse(fs.readFileSync(path.join(home, 'instalacion.json'), 'utf8')); const app = ficha.app;
const env = fs.readFileSync(path.join(app, '.env'), 'utf8'); const val = (k) => (new RegExp('^' + k + '=(.*)$', 'm').exec(env) || [])[1];
t('el .env trae PORT, SETUP_TOKEN, BYTGON_HUEVO y BYTGON_HOST=127.0.0.1', /^\d+$/.test(val('PORT') || '') && /^[0-9a-f]{32}$/.test(val('SETUP_TOKEN') || '') && val('BYTGON_HUEVO') === huevo && val('BYTGON_HOST') === '127.0.0.1', JSON.stringify({ p: val('PORT'), h: val('BYTGON_HUEVO'), host: val('BYTGON_HOST') }));
t('el .env trae el idioma de la instalación (BYTGON_LANG = es o en)', /^(es|en)$/.test(val('BYTGON_LANG') || ''), String(val('BYTGON_LANG')));
t('el mando y su copia están en su sitio', fs.existsSync(path.join(home, process.platform === 'win32' ? 'bytgon.cmd' : 'bytgon')) && fs.existsSync(path.join(home, 'mando.mjs')));
/* v261 · desinstalar tiene que ser fácil de encontrar: un archivo en la carpeta (su nombre, en el idioma de la instalación) y una nota */
const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const des = (WIN ? ['Desinstalar Bytgon.cmd', 'Uninstall Bytgon.cmd'] : MAC ? ['Desinstalar Bytgon.command', 'Uninstall Bytgon.command'] : ['desinstalar.sh', 'uninstall.sh']).filter((f) => fs.existsSync(path.join(home, f)));
const notas = ['COMO-DESINSTALAR.txt', 'HOW-TO-UNINSTALL.txt'].filter((f) => fs.existsSync(path.join(home, f)));
t('en la carpeta hay UN archivo para desinstalar y su nota (con la orden y cómo conservar los datos)', des.length === 1 && notas.length === 1 && /--conservar-datos|--keep-data/.test(fs.readFileSync(path.join(home, notas[0]), 'utf8')) && (WIN || (fs.statSync(path.join(home, des[0])).mode & 0o111) !== 0), JSON.stringify([des, notas]));
if (WIN) {
  const malo = ['bytgon.cmd', ...des].filter((f) => { const x = fs.readFileSync(path.join(home, f), 'latin1'); return /(^|[^\r])\n/.test(x) || /[^\x00-\x7e]/.test(x) || !x.endsWith('\r\n'); });
  t('los .cmd que deja el instalador llevan saltos CRLF y solo ASCII', malo.length === 0, malo.join(', '));
  const rq = spawnSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall', '/s'], { encoding: 'utf8' }); const lin = String(rq.stdout || '').split(/\r?\n/);
  const esta = lin.some((l) => /InstallLocation/i.test(l) && l.toLowerCase().includes(path.resolve(home).toLowerCase())) && lin.some((l) => /UninstallString/i.test(l) && /Bytgon/i.test(l));
  t('Bytgon sale en Configuración → Aplicaciones (registro del usuario) con su orden de desinstalar', esta, lin.filter((l) => /Bytgon/i.test(l)).slice(0, 4).join(' ¦ '));
}
const base = 'http://127.0.0.1:' + val('PORT'); const FUERA = { 'x-forwarded-for': '203.0.113.9', 'x-forwarded-proto': 'http', 'x-forwarded-host': 'ejemplo.test' };
const pide = async (p, o = {}) => { const r = await fetch(base + p, { redirect: 'manual', signal: AbortSignal.timeout(15000), ...o }); const b = Buffer.from(await r.arrayBuffer()); let j = {}; try { j = JSON.parse(b.toString('utf8')); } catch { /* no es JSON */ } return { s: r.status, j, b, h: r.headers }; };
let r = await pide('/api/ping'); t('Bytgon responde', r.s === 200 && r.j.ok === true, r.s);
{ const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(String(p)); } }; const igual = WIN || MAC ? real(r.j.root || '').toLowerCase() === real(app).toLowerCase() : real(r.j.root || '') === real(app);
  t('y dice de qué carpeta es (así reconoce el mando SU proceso donde no hay /proc: Windows y macOS)', igual, String(r.j.root)); }
r = await pide('/setup.html', { headers: FUERA }); t('abre el instalador de la casa', r.s === 200 && r.b.length > 3000, r.s);
r = await pide('/api/asset?path=memory/avatars/bytgon_sphere.png&w=512', { headers: FUERA }); t('enseña el huevo elegido (' + huevo + ')', r.s === 200 && r.h.get('x-bytgon-huevo') === huevo, [r.s, r.h.get('x-bytgon-huevo')].join(' '));
r = await pide('/api/owner?action=status', { headers: FUERA }); t('desde fuera hace falta el pase de instalación', r.j.claim_open === true && r.j.claim_needs_pass === true, JSON.stringify(r.j).slice(0, 120));
r = await pide('/api/owner?action=claim', { method: 'POST', headers: { ...FUERA, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'prueba@ejemplo.test' }) }); t('sin el pase no se puede crear el acceso (403)', r.s === 403, r.s);
r = await pide('/api/owner?action=claim', { method: 'POST', headers: { ...FUERA, 'content-type': 'application/json', 'x-setup-token': val('SETUP_TOKEN') }, body: JSON.stringify({ email: 'prueba@ejemplo.test' }) }); t('con el pase, sí', r.s === 200 && r.j.claimed === true, r.s);
r = await pide('/api/huevo', { headers: { ...FUERA, Authorization: 'Bearer ' + (r.j.token || '') } }); t('el dueño ve sus cuatro huevos', r.s === 200 && (r.j.huevos || []).length === 4 && r.j.elegido === huevo, r.s);
console.log(mal ? `\n${mal} comprobación(es) fallan` : '\ntodo bien'); process.exit(mal ? 1 : 0);
