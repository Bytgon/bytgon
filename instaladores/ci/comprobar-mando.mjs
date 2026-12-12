#!/usr/bin/env node
// instaladores/ci/comprobar-mando.mjs — ¿el mando «bytgon» reconoce y maneja SU servidor en este sistema?
//   node instaladores/ci/comprobar-mando.mjs <carpeta de Bytgon (~/Bytgon o %LOCALAPPDATA%\Bytgon)>
// Lo que en Windows y en macOS no funcionaba (el mando solo sabía reconocer su proceso con /proc, que es de Linux): «estado» decía
// PARADO con Bytgon en marcha y «parar» no paraba nada. Aquí se mira DESDE FUERA: si el puerto contesta o no. Sale con 1 si falla.
import fs from 'node:fs'; import net from 'node:net'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
const [home] = process.argv.slice(2); if (!home) { console.error('uso: comprobar-mando.mjs <carpeta de Bytgon>'); process.exit(2); }
let mal = 0; const t = (que, ok, det = '') => { console.log((ok ? '  ✓ ' : '  ✗ ') + que + (ok || det === '' ? '' : '  → ' + String(det).replace(/\r?\n/g, ' ¦ ').slice(0, 400))); if (!ok) mal++; };
const WIN = process.platform === 'win32'; const L = path.join(home, WIN ? 'bytgon.cmd' : 'bytgon');
const app = JSON.parse(fs.readFileSync(path.join(home, 'instalacion.json'), 'utf8')).app;
const puerto = Number((/^PORT=(\d+)$/m.exec(fs.readFileSync(path.join(app, '.env'), 'utf8')) || [])[1]) || 4000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abre = () => new Promise((res) => { const s = net.connect({ host: '127.0.0.1', port: puerto, timeout: 2000 }); s.on('connect', () => { s.destroy(); res(true); }); s.on('error', () => res(false)); s.on('timeout', () => { s.destroy(); res(false); }); });
const hasta = async (quiero, seg) => { for (let i = 0; i < seg * 2; i++) { if ((await abre()) === quiero) return true; await sleep(500); } return false; };
/* el mando, como lo lanza una persona: en Windows a través de cmd (es un .cmd) */
const mando = (...a) => { const r = WIN ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `""${L}" ${a.join(' ')}"`], { encoding: 'utf8', windowsVerbatimArguments: true, timeout: 180000 }) : spawnSync(L, a, { encoding: 'utf8', timeout: 180000 }); return { rc: r.status, out: String(r.stdout || '') + String(r.stderr || '') }; };
const EN_MARCHA = /EN MARCHA|RUNNING/, PARADO = /PARADO|STOPPED/;

t(`Bytgon contesta en su puerto (${puerto}) antes de empezar`, await hasta(true, 20));
let r = mando('estado'); t('«estado» lo ve EN MARCHA y dice su proceso', r.rc === 0 && EN_MARCHA.test(r.out) && /(proceso|process) \d+/.test(r.out), r.out);
t('         y recuerda cómo desinstalar', /desinstalar|uninstall/.test(r.out), r.out);
r = mando('parar'); const cerrado = await hasta(false, 20);
t('«parar» termina bien y el puerto deja de contestar (lo ha parado DE VERDAD)', r.rc === 0 && cerrado, r.out);
r = mando('estado'); t('«estado» lo ve PARADO', r.rc === 0 && PARADO.test(r.out) && !EN_MARCHA.test(r.out), r.out);
r = mando('parar'); t('«parar» otra vez: nada que parar, y lo dice sin error', r.rc === 0, r.out);
r = mando('iniciar'); const abierto = await hasta(true, 60);
t('«iniciar» lo arranca y vuelve a contestar', r.rc === 0 && abierto, r.out);
r = mando('iniciar'); t('«iniciar» con Bytgon ya en marcha: lo reconoce como SUYO (no dice que el puerto es de otro)', r.rc === 0 && !/no es el de|not the one in/.test(r.out), r.out);
r = mando('reiniciar'); t('«reiniciar» lo para y lo vuelve a arrancar', r.rc === 0 && (await hasta(true, 60)), r.out);
r = mando('ayuda'); t('«ayuda» dice cómo desinstalar', r.rc === 0 && /desinstalar|uninstall/.test(r.out), r.out);
console.log(mal ? `\n${mal} comprobación(es) fallan` : '\nel mando reconoce y maneja su servidor'); process.exit(mal ? 1 : 0);
