#!/usr/bin/env node
// scripts/retirar.mjs — 📦 GUARDAR APARTE desde la consola (v223)
// ============================================================================
//   node scripts/retirar.mjs                       → qué hay guardado aparte y qué queda pendiente
//   node scripts/retirar.mjs --plan                → qué pasaría con cada archivo de la lista (no toca nada)
//   node scripts/retirar.mjs --aplicar             → guarda aparte lo pendiente (.archivo/<fecha>-v<versión>/)
//        [--solo ruta,ruta] [--solo-archivo lista.txt] [--forzar ruta,ruta] [--central] [--motivo "texto"]
//   node scripts/retirar.mjs --deshacer <lote> [--ruta ruta,ruta] [--volver-a-retirar]
//   node scripts/retirar.mjs --comprobar <ruta> [ruta…]
//        → ANTES de apuntar un archivo en la lista del manifiesto: ¿lo nombra algo vivo de lo que viaja?
//          Sale con 1 si queda alguna referencia viva (páginas, assets, api, lib, servidor, skills, guiones).
//
// La raíz es la carpeta de la instalación (BYTGON_PROJECT_ROOT o la que contiene scripts/).
// Nada se borra: se mueve, con un índice para devolverlo. En la central que publica solo actúa con --central.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.BYTGON_PROJECT_ROOT || path.join(AQUI, '..'));
process.env.BYTGON_PROJECT_ROOT = ROOT;
const R = await import('../lib/retirados.js');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : ''; };
const csv = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
const kb = (n) => ((Number(n) || 0) / 1024).toFixed(1) + ' KB';
const out = (s = '') => process.stdout.write(s + '\n');

function estado() {
  const r = R.resumen({ root: ROOT });
  out(`📦 Guardar aparte · v${r.build} · instalación v${r.version || '?'}${r.central ? ' · CENTRAL que publica (aquí no actúa solo)' : ''}`);
  out(`   la lista del manifiesto tiene ${r.lista} archivos retirados`);
  out(`   ${r.central ? 'siguen en su sitio en esta central (ya no viajan)' : 'pendientes de guardar aparte'}: ${r.pendientes.length}` + (r.pendientes.length ? '\n' + r.pendientes.map((p) => `     · ${p.path} (${kb(p.size)}) — ${p.why}`).join('\n') : ''));
  if (r.cambiados.length) out(`   se quedan porque los has cambiado: ${r.cambiados.length}\n` + r.cambiados.map((p) => `     · ${p.path}`).join('\n'));
  if (r.conservados.length) out(`   se quedan porque los devolviste tú: ${r.conservados.length}\n` + r.conservados.map((p) => `     · ${p.path}`).join('\n'));
  if (r.otros.length) out(`   no se tocan (enlace, fuera de la instalación o zona protegida): ${r.otros.length}\n` + r.otros.map((p) => `     · ${p.path} (${p.estado})`).join('\n'));
  out(`   lotes en ${r.carpeta}/: ${r.lotes.length}`);
  for (const l of r.lotes) out(`     · ${l.lote}` + (l.manual ? ' (guardado a mano por una versión anterior' + (l.indice ? '; ver su INDICE.md)' : ')') : ` — ${l.items.length} archivos`));
  return 0;
}

function plan() {
  const p = R.plan({ root: ROOT, force: csv(val('--forzar')), solo: soloArg() });
  const NOM = { archivar: 'se guardaría aparte', ausente: 'no está aquí', cambiado: 'SE QUEDA: lo has cambiado', conservado: 'SE QUEDA: lo devolviste tú', protegido: 'zona protegida', enlace: 'es un enlace: no se toca', fuera: 'sale de la instalación: no se toca', raro: 'no es un archivo normal' };
  for (const i of p.items) out(`${(NOM[i.estado] || i.estado).padEnd(30)} ${i.path}`);
  out(`— ${p.total} en la lista · ` + Object.entries(p.cuenta).map(([k, v]) => `${k}: ${v}`).join(' · '));
  return 0;
}

function soloArg() {
  const a = csv(val('--solo'));
  const f = val('--solo-archivo');
  if (f) for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const s = l.trim(); if (s && !s.startsWith('#')) a.push(s); }
  return a.length ? a : null;
}

function aplicar() {
  const r = R.aplicar({ root: ROOT, motivo: val('--motivo') || 'consola', force: csv(val('--forzar')), solo: soloArg(), central: has('--central'), onLog: (m) => out('   ' + m) });
  if (!r.ok) { out('✕ ' + (r.error || r.code)); return 1; }
  if (r.saltado === 'central') { out('Esta es la central que publica: no se toca nada sin --central (y entonces, mejor con --solo).'); return 2; }
  out(`✓ guardados aparte: ${r.archivados.length}` + (r.lote ? ` → ${R.ARCHIVE_DIR}/${r.lote}/` : '') + ` · se quedan: ${r.quedan.length} · fallos: ${r.fallos.length}`);
  for (const f of r.fallos) out(`   ✕ ${f.path}: ${f.error}`);
  return r.fallos.length ? 1 : 0;
}

function deshacer() {
  const lote = val('--deshacer');
  if (!lote) { out('uso: node scripts/retirar.mjs --deshacer <lote> [--ruta ruta,ruta]'); return 2; }
  const r = R.deshacer({ root: ROOT, lote, rutas: csv(val('--ruta')).length ? csv(val('--ruta')) : null, conservar: !has('--volver-a-retirar'), onLog: (m) => out('   ' + m) });
  if (!r.ok) { out('✕ ' + (r.error || r.code)); return 1; }
  out(`✓ devueltos a su sitio: ${r.devueltos.length}` + (r.ocupados.length ? ` · en su sitio ya hay otro archivo (no se pisa): ${r.ocupados.join(', ')}` : '') + (r.fallos.length ? ` · fallos: ${r.fallos.length}` : ''));
  for (const f of r.fallos) out(`   ✕ ${f.path}: ${f.error}`);
  return r.fallos.length ? 1 : 0;
}

/* ───────── --comprobar: ¿quién lo nombra en lo que viaja? ───────── */
function comprobar(paths) {
  const M = R.loadManifest(ROOT);
  if (!M) { out('✕ no pude leer assets/bytgon-manifest.js'); return 2; }
  const TEXT = /\.(js|mjs|cjs|html|htm|json|md|css|txt|sh|py|svg|webmanifest|ya?ml|bat|command|diff|tsx?|jsx)$/i;
  const texts = [];
  const names = new Map();   /* cuántos archivos comparten cada nombre: un nombre corriente no identifica a nadie */
  (function walk(rel) {
    let ds = []; try { ds = fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true }); } catch { return; }
    for (const d of ds) {
      if (d.name === 'node_modules' || d.name === '.git' || d.isSymbolicLink()) continue;
      const r = rel ? rel + '/' + d.name : d.name;
      const c = M.classify(r);
      if (d.isDirectory()) { if (c.cat === 'heavy' || c.cat === 'secret' || c.cat === 'runtime') continue; walk(r); continue; }
      names.set(d.name, (names.get(d.name) || 0) + 1);
      if ((c.cat !== 'system' && c.cat !== 'optional') || c.retired || !TEXT.test(r)) continue;
      let st; try { st = fs.statSync(path.join(ROOT, r)); } catch { continue; }
      if (st.size > 6 * 1024 * 1024) continue;
      texts.push({ path: r, text: fs.readFileSync(path.join(ROOT, r), 'utf8') });
    }
  })('');
  const klass = (p) => (p === 'assets/bytgon-manifest.js' ? 'manifiesto' : p === 'assets/bytgon-apps.js' ? 'catálogo' : p === 'server.js' ? 'servidor'
    : /^scripts\/.*(test|banco|probe)/i.test(p) ? 'bancos' : /^scripts\/.*\.txt$/i.test(p) ? 'documentos' : /^scripts\//.test(p) ? 'guiones' : /^api\//.test(p) ? 'api' : /^lib\//.test(p) ? 'lib' : /^assets\//.test(p) ? 'assets'
      : /^skills\//.test(p) ? 'skills' : (/\.(md|txt)$/i.test(p) || /^docs\//.test(p)) ? 'documentos' : (/\.html$/i.test(p) && !p.includes('/')) ? 'páginas' : 'otros');
  const VIVAS = ['páginas', 'assets', 'api', 'lib', 'servidor', 'skills', 'guiones', 'otros'];   /* un guion que no es un banco también es código vivo */
  let vivas = 0;
  out(`lo que viaja: ${texts.length} archivos de texto leídos`);
  for (const c of paths) {
    const base = path.basename(c);
    const corriente = (names.get(base) || 0) > 2;
    const dos = c.split('/').slice(-2).join('/');   /* «carpeta/nombre» */
    const needles = corriente ? new Set([c, dos]) : new Set([c, '/' + base, "'" + base, '"' + base, '`' + base, './' + base]);
    /* una ruta de API se nombra sin extensión: «/api/<nombre>» seguido de algo que no sea parte de un nombre */
    const apiRe = /^api\/[^/]+\.js$/.test(c) ? new RegExp('/api/' + base.replace(/\.js$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Za-z0-9_.-])') : null;
    const refs = {};
    for (const t of texts) { if (t.path === c) continue; let hit = false; for (const nd of needles) if (t.text.includes(nd)) { hit = true; break; } if (!hit && apiRe && apiRe.test(t.text)) hit = true; if (hit) (refs[klass(t.path)] = refs[klass(t.path)] || []).push(t.path); }
    const v = VIVAS.flatMap((k) => refs[k] || []);
    vivas += v.length;
    const resto = Object.entries(refs).filter(([k]) => !VIVAS.includes(k)).map(([k, a]) => `${k}: ${a.length}`).join(' · ');
    out(`${v.length ? '✕' : '✓'} ${c}${fs.existsSync(path.join(ROOT, c)) ? '' : ' (no existe aquí)'} — referencias vivas: ${v.length}` + (v.length ? ' → ' + v.slice(0, 6).join(', ') + (v.length > 6 ? ' …' : '') : '') + (resto ? ` · solo lo mencionan: ${resto}` : ''));
  }
  out(vivas ? `\n✕ quedan ${vivas} referencias vivas: antes de retirarlo hay que tocar a quien lo usa.` : '\n✓ nada vivo los nombra: se pueden apuntar en RETIRED (assets/bytgon-manifest.js).');
  return vivas ? 1 : 0;
}

let code = 0;
if (has('--comprobar')) { const i = argv.indexOf('--comprobar'); code = comprobar(argv.slice(i + 1).filter((a) => !a.startsWith('--'))); }
else if (has('--aplicar')) code = aplicar();
else if (has('--deshacer')) code = deshacer();
else if (has('--plan')) code = plan();
else code = estado();
process.exit(code);
