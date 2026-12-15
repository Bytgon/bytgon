#!/usr/bin/env node
// scripts/direcciones.mjs — v272 · las direcciones que atiende este Bytgon, desde la consola del servidor.
//
//   node scripts/direcciones.mjs                     qué nombres conoce, cuáles han llegado y desde cuándo lo exige
//   node scripts/direcciones.mjs --anadir <nombre>   añade un dominio tuyo (p. ej. midominio.com)
//   node scripts/direcciones.mjs --quitar <nombre>   lo quita de la lista
//   node scripts/direcciones.mjs --cerrar            empieza a exigirlo ya (sin esperar a los 7 días)
//   node scripts/direcciones.mjs --aprender [días]   vuelve a atender cualquier nombre unos días (1–30; de fábrica 7)
//
// No hace falta reiniciar: el Bytgon en marcha lee el cambio en un par de segundos. En un Bytgon que vive en un contenedor:
//   docker exec bytgon-<nombre> node scripts/direcciones.mjs …
// Para apagarlo del todo en una instalación: BYTGON_DIRECCIONES_OFF=1 en su .env y reiniciar.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!process.env.BYTGON_PROJECT_ROOT) process.env.BYTGON_PROJECT_ROOT = ROOT;
const EN = /^en/i.test(String(process.env.BYTGON_LANG || process.env.LC_ALL || process.env.LANG || ''));
const T = (es, en) => (EN ? en : es);
const DR = await import(path.join(ROOT, 'lib', 'dr-hosts.js'));
const root = DR.raiz();
const args = process.argv.slice(2);
const dia = (iso) => { const t = Date.parse(iso); return t ? new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC' : '—'; };

function ver() {
  const e = DR.estado(root);
  const MODO = {
    apagado: T('APAGADO (BYTGON_DIRECCIONES_OFF=1): atiende cualquier nombre que apunte a este servidor', 'OFF (BYTGON_DIRECCIONES_OFF=1): it serves any name pointing at this server'),
    esperando: T('ATIENDE TODO, de momento: empezará a contar ' + e.ventana_dias + ' días cuando el dueño entre con su pase', 'SERVING EVERYTHING for now: the ' + e.ventana_dias + '-day count starts when the owner signs in with their pass'),
    aprendiendo: T('APRENDIENDO: atiende todo y apunta los nombres por los que entra el dueño. Lo exigirá desde el ' + dia(e.aprende_hasta), 'LEARNING: serving everything and noting the names the owner signs in through. Enforced from ' + dia(e.aprende_hasta)),
    cerrado: T('CERRADO desde el ' + dia(e.aprende_hasta) + ': a un nombre que no conoce no le sirve páginas ni la entrada', 'CLOSED since ' + dia(e.aprende_hasta) + ': unknown names get no pages and no sign-in'),
  };
  console.log(T('Direcciones de este Bytgon', 'Addresses of this Bytgon') + ' · ' + root);
  console.log('  ' + MODO[e.modo]);
  const POR = { dueno: T('por ella entra el dueño', 'the owner signs in through it'), mano: T('añadida a mano', 'added by hand'), registro: T('dominio asignado', 'assigned domain'), nginx: 'nginx', certificado: T('con certificado', 'has a certificate'), blog: 'Blog', analytics: 'Analytics', entorno: T('configuración', 'configuration') };
  console.log('\n' + T('Conoce (también sus subdominios; y siempre: IP, localhost y los nombres de la propia red):', 'Known (subdomains too; and always: IPs, localhost and local-network names):'));
  if (!e.conocidas.length && !e.servidor.length) console.log('  ' + T('(ningún nombre todavía)', '(no names yet)'));
  for (const c of e.conocidas) console.log('  ✓ ' + c.host.padEnd(40) + ' ' + (POR[c.por] || c.por));
  for (const c of e.servidor) console.log('  ✓ ' + c.host.padEnd(40) + ' ' + T('del servidor', 'from the server') + ' · ' + (POR[c.por] || c.por));
  const otras = e.modo === 'cerrado' ? e.rechazos : e.vistas;
  if (otras.length) {
    console.log('\n' + (e.modo === 'cerrado' ? T('Nombres rechazados (apuntan aquí y no son de esta casa):', 'Rejected names (they point here and are not this house’s):') : T('Han llegado con otros nombres (si alguno es tuyo, añádelo; los demás dejarán de atenderse):', 'Other names seen (add the ones that are yours; the rest will stop being served):')));
    for (const v of otras.slice(0, 30)) console.log('  · ' + v.host.padEnd(40) + ' ' + String(v.n).padStart(6) + ' ' + (v.n === 1 ? T('petición', 'request') : T('peticiones', 'requests')) + ' · ' + T('última', 'last') + ' ' + dia(v.ultima) + (v.cloudflare ? ' · Cloudflare' : ''));
  }
  console.log('\n' + T('Añadir uno tuyo:  node scripts/direcciones.mjs --anadir <nombre>', 'Add one of yours:  node scripts/direcciones.mjs --anadir <name>'));
}

const orden = args[0] || '--ver';
let r = null;
if (orden === '--ver' || orden === '--estado') { ver(); process.exit(0); }
else if (orden === '--anadir' || orden === '--añadir' || orden === '--add') r = DR.anadir(root, args[1]);
else if (orden === '--quitar' || orden === '--remove') r = DR.quitar(root, args[1]);
else if (orden === '--cerrar' || orden === '--close') r = DR.cerrar(root);
else if (orden === '--aprender' || orden === '--learn') r = DR.aprender(root, args[1]);
else { console.error(T('Uso: node scripts/direcciones.mjs [--ver | --anadir <nombre> | --quitar <nombre> | --cerrar | --aprender [días]]', 'Usage: node scripts/direcciones.mjs [--ver | --anadir <name> | --quitar <name> | --cerrar | --aprender [days]]')); process.exit(2); }
if (!r.ok) { console.error('✗ ' + r.error); process.exit(1); }
console.log('✓ ' + ({
  '--anadir': T('añadida: ', 'added: ') + r.host, '--añadir': T('añadida: ', 'added: ') + r.host, '--add': T('añadida: ', 'added: ') + r.host,
  '--quitar': T('quitada: ', 'removed: ') + r.host, '--remove': T('quitada: ', 'removed: ') + r.host,
  '--cerrar': T('desde ahora solo atiende las direcciones que conoce', 'from now on it only serves the addresses it knows'), '--close': T('desde ahora solo atiende las direcciones que conoce', 'from now on it only serves the addresses it knows'),
  '--aprender': T('atiende cualquier nombre durante ' + r.dias + ' día(s) y apunta por cuáles entra el dueño', 'serving any name for ' + r.dias + ' day(s), noting the ones the owner signs in through'), '--learn': T('atiende cualquier nombre durante ' + r.dias + ' día(s) y apunta por cuáles entra el dueño', 'serving any name for ' + r.dias + ' day(s), noting the ones the owner signs in through'),
}[orden]) + '\n');
ver();
