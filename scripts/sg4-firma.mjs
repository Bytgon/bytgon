#!/usr/bin/env node
// scripts/sg4-firma.mjs — v254 · la FIRMA de las actualizaciones de Bytgon (lib/sg-firma.js), desde la consola.
//   node scripts/sg4-firma.mjs                     estado: en qué claves confía esta instalación y si puede firmar
//   node scripts/sg4-firma.mjs --crear [--nota principal]
//        SOLO en la central que publica: crea la clave privada (.bytgon-sync/firma/clave.json, 0600, nunca viaja) y añade su
//        pública a lib/sg-firma-claves.json (esa sí viaja: con la siguiente actualización, todas las instalaciones la tendrán y desde
//        la otra ya no instalarán nada sin esa firma). No pisa una clave que ya exista.
//   node scripts/sg4-firma.mjs --respaldo <archivo>
//        crea una SEGUNDA clave (de reserva) cuya privada se escribe en <archivo> para guardarla FUERA del servidor (un USB, un gestor
//        de contraseñas) y añade su pública a las de confianza: si un día se pierde la principal, con esta se sigue publicando.
//   node scripts/sg4-firma.mjs --comprobar <zip>   ¿lleva ese paquete una firma válida para esta instalación?
// Variables: BYTGON_PROJECT_ROOT (la instalación; por defecto la carpeta de arriba), BYTGON_FIRMA_PRIVADA, BYTGON_FIRMA_CLAVES.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = process.env.BYTGON_PROJECT_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.BYTGON_PROJECT_ROOT = ROOT;
const F = await import('../lib/sg-firma.js');
const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? (process.argv[i + 1] || '') : null; };
try {
  if (process.argv.includes('--crear')) {
    const r = F.crear({ nota: arg('--nota') || 'principal' });
    console.log(`✓ clave creada · ${r.kid}\n  privada: ${r.privada} (0600 · no viaja · haz una copia FUERA del servidor)\n  pública añadida a: ${r.claves}`);
    console.log('  Lo siguiente: construir y publicar una actualización (sale firmada) para que las instalaciones reciban la clave.');
  } else if (arg('--respaldo') !== null) {
    const dest = arg('--respaldo'); if (!dest) throw new Error('falta el archivo: --respaldo <archivo>');
    const r = F.crear({ nota: 'respaldo', privadaEn: path.resolve(dest) });
    console.log(`✓ clave de RESPALDO creada · ${r.kid}\n  privada: ${r.privada} → muévela FUERA del servidor y bórrala de aquí\n  pública añadida a: ${r.claves}`);
  } else if (arg('--comprobar') !== null) {
    const U = await import('../lib/updater.js'); const f = path.resolve(arg('--comprobar') || '');
    const buf = fs.readFileSync(f); const e = U.readZipEntries(buf).find((x) => x.name === 'VERSION-SEMILLA.json');
    if (!e) throw new Error('ese zip no trae VERSION-SEMILLA.json');
    const v = F.verificar(JSON.parse(U.zipEntryData(buf, e).toString('utf8')));
    console.log(v.ok ? `✓ firma válida (clave ${v.kid})` : `✕ ${v.error} [${v.code}]`); process.exitCode = v.ok ? 0 : 1;
  } else {
    const s = F.estado();
    console.log(`Firma de actualizaciones (lib/sg-firma.js ${s.build})\n  claves de confianza: ${s.claves.length ? s.claves.map((k) => k.kid + (k.nota ? ' (' + k.nota + ')' : '')).join(', ') : 'ninguna (esta instalación acepta paquetes sin firma, como antes)'}`);
    console.log(`  exige la firma: ${s.exigida ? 'sí' : 'no'}\n  puede firmar: ${s.puede_firmar ? 'sí · clave ' + s.kid_firma + (s.firma_de_confianza ? '' : ' (⚠ su pública NO está entre las de confianza)') : 'no (no es la central que publica)'}`);
  }
} catch (e) { console.error('✕ ' + ((e && e.message) || e)); process.exitCode = 1; }
