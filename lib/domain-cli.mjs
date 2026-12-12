#!/usr/bin/env node
// lib/domain-cli.mjs — 🌐 Dominios de Bytgon por INTENCIÓN (v172) · línea de órdenes
// =====================================================================
// Lo llama scripts/bytgon-domain.sh (como root). Órdenes:
//   audit                     informe completo sin cambiar nada (capturas, basura, sospechosos, conflictos)
//   list                      dominios del registro y su estado
//   assign <host…> [--takeover] [--by owner|installer|script] [--solo-registro]
//                  [--upstream PUERTO] [--vhost-file RUTA] [--rewrite]
//                             asignar a Bytgon (vhost + HTTPS). Con un vhost AJENO que ya lo sirva,
//                             se niega salvo --takeover (copia de seguridad del ajeno; reversible con release).
//                             Si el vhost YA existe se CONSERVA tal cual (= confirmar); --rewrite lo regenera
//                             (con copia previa). --upstream N proxya a otro servicio local (p. ej. 4100).
//                             --vhost-file RUTA instala ese archivo como vhost «a medida»: Bytgon no lo
//                             reescribe, endurece ni toca su TLS nunca (solo mantiene el enlace).
//   release <host…>           liberar: Bytgon deja de servirlo (rol external) y restaura lo que tomó
//   forget <host…>            olvidar un heredado/basura (vhost nuestro a copia + fuera del registro)
//   clean [--sospechosos]     olvida la basura evidente (y los sospechosos bajo comodín DNS si se pide)
//   migrate                   registrar heredados + liberar capturas + olvidar basura (idempotente)
//   restore-vhost <copia>     restaurar un vhost ajeno desde /etc/nginx/bytgon-disabled/<copia>
// Opciones: --json · --puerto N · --dir RUTA · --reiniciar (si el proceso en marcha aún usa la política
//           antigua, reinicia el servicio bytgon) · --sin-dns (no consultar DNS)
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flags = {}; const words = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) { const k = a.slice(2); const eq = k.indexOf('='); if (eq >= 0) flags[k.slice(0, eq)] = k.slice(eq + 1); else if (['puerto', 'dir', 'by', 'upstream', 'vhost-file'].includes(k) && argv[i + 1] && !argv[i + 1].startsWith('--')) flags[k] = argv[++i]; else flags[k] = true; }
  else words.push(a);
}
const cmd = words.shift() || 'audit';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = path.resolve(flags.dir || process.env.BYTGON_PROJECT_ROOT || path.join(HERE, '..'));
process.env.BYTGON_PROJECT_ROOT = DIR;
function envPort() { try { const m = fs.readFileSync(path.join(DIR, '.env'), 'utf8').match(/^PORT=\s*"?(\d{2,5})"?/m); return m ? m[1] : ''; } catch { return ''; } }
const PORT = parseInt(flags.puerto || process.env.PORT || envPort() || '4000', 10);
process.env.PORT = String(PORT);
const JSON_OUT = !!flags.json;
const out = (o) => { if (JSON_OUT) console.log(JSON.stringify(o, null, 2)); };
const say = (s) => { if (!JSON_OUT) console.log(s); };

const da = await import('./domain-auto.js');

/* v222 — en MODO DE PRUEBAS (BYTGON_DOMAIN_TEST=1: así la lanzan los bancos) esta consola JAMÁS habla con un servicio en marcha.
   En un servidor de verdad, el que responde en el puerto 4000 es el Bytgon real: un banco le llegó a pedir que diese de alta en
   el nginx de producción sus dominios de pega. En pruebas todo se hace aquí, sobre las carpetas que digan las variables. */
const TEST_MODE = process.env.BYTGON_DOMAIN_TEST === '1';
function runningPolicy() {
  if (TEST_MODE) return { up: false, policy: null };
  try {
    const r = execFileSync('curl', ['-s', '-m', '4', `http://127.0.0.1:${PORT}/api/domain-diag`], { stdio: 'pipe' }).toString();
    const j = JSON.parse(r); return { up: true, policy: j.policy || 'antigua', fix: j.fix || null };
  } catch { return { up: false, policy: null }; }
}
function serviceMatchesDir() {
  try { const s = execFileSync('systemctl', ['show', 'bytgon', '-p', 'ExecStart', '-p', 'WorkingDirectory'], { stdio: 'pipe' }).toString(); return s.includes(DIR); } catch { return false; }
}
function maybeRestart(after) {
  const rp = runningPolicy();
  if (!rp.up) { say(`ℹ el servicio no responde en 127.0.0.1:${PORT}; cuando arranque aplicará la política ${da.POLICY} sola.`); return { restarted: false, policy: null }; }
  if (rp.policy === da.POLICY) { say(`✓ el proceso en marcha ya usa la política ${da.POLICY}.`); return { restarted: false, policy: rp.policy }; }
  if (flags.reiniciar) {
    if (!serviceMatchesDir()) { say(`⚠ la unidad systemd «bytgon» no apunta a ${DIR}: no reinicio nada (hazlo a mano).`); return { restarted: false, policy: rp.policy }; }
    try { execFileSync('systemctl', ['restart', 'bytgon'], { stdio: 'pipe' }); } catch (e) { say('✕ systemctl restart bytgon falló: ' + String(e.message).slice(0, 200)); return { restarted: false, policy: rp.policy }; }
    for (let i = 0; i < 40; i++) { const p = runningPolicy(); if (p.up) { say(`✓ servicio reiniciado · política en marcha: ${p.policy}`); return { restarted: true, policy: p.policy }; } execFileSync('sleep', ['1']); }
    say('⚠ el servicio no respondió tras el reinicio: mira journalctl -u bytgon -n 40'); return { restarted: true, policy: null };
  }
  say(`⚠ ATENCIÓN: el proceso en marcha (fix ${rp.fix || '?'}) aún ejecuta la política ANTIGUA de dominios${after ? ' y podría volver a capturar lo que acabas de liberar' : ''}.\n   Reinícialo:  sudo systemctl restart bytgon   (o repite esta orden con --reiniciar)`);
  return { restarted: false, policy: rp.policy };
}
function localAssign(host, takeover, by) {
  if (TEST_MODE) return null;   /* v222: en pruebas no se le pide nada al servicio en marcha */
  // el proceso en marcha (root) crea el vhost y pide el certificado dentro de su propio bucle
  try {
    const r = execFileSync('curl', ['-s', '-m', '25', '-X', 'POST', '-H', 'Content-Type: application/json', '-H', `Host: 127.0.0.1:${PORT}`,
      '-d', JSON.stringify({ host, action: 'assign', allow: true, takeover: !!takeover, by }), `http://127.0.0.1:${PORT}/api/domain-register`], { stdio: 'pipe' }).toString();
    return JSON.parse(r);
  } catch { return null; }
}

const hosts = words.map((h) => String(h).toLowerCase().replace(/^https?:\/\//, '').split('/')[0]);
const need = () => { if (!hosts.length) { console.error('falta el host (p. ej. midominio.com)'); process.exit(2); } for (const h of hosts) if (!da.isValidHost(h)) { console.error('host no válido: ' + h); process.exit(2); } };
const dnsOpt = flags['sin-dns'] ? false : true;
let code = 0;

if (cmd === 'audit') {
  const a = await da.auditDomains({ port: PORT, projectDir: DIR, dns: dnsOpt, freshDns: true });
  out(a);
  if (!JSON_OUT) {
    say(`🌐 Auditoría de dominios · política ${a.policy} · IP pública ${a.public_ip || '?'} · raíz ${DIR}`);
    const line = (t, arr, f) => { say(`\n${t} (${arr.length})`); for (const x of arr) say('   ' + f(x)); if (!arr.length) say('   —'); };
    line('⛔ CAPTURAS (vhost nuestro sobre un dominio que sirve OTRA web) → «release»', a.captures, (c) => `${c.host}  ← también en ${c.foreign.join(', ')}${c.inactive ? ' (no activo)' : ''} · ${c.why}`);
    line('⚠ CONFLICTOS (asignados por el dueño que otro vhost también reclama)', a.conflicts, (c) => `${c.host}  ← ${c.foreign.join(', ')}`);
    line('🗑 BASURA (se olvida con «clean»)', a.junk, (j) => `${j.host} · ${j.why}`);
    line('⏳ PENDIENTES de verificar (Cloudflare/DNS fuera; la sonda de origen decide en dos pasadas)', a.pending, (j) => `${j.host} · ${j.why}`);
    line('🤔 SOSPECHOSOS (comodín DNS; «clean --sospechosos» para olvidarlos)', a.suspicious, (j) => `${j.host} · ${j.why}`);
    line('📜 HEREDADOS sin confirmar (funcionan; confirma con «assign» o libera con «release»)', a.legacy, (l) => `${l.host} · ${l.letsencrypt ? "Let's Encrypt" : 'sin cert real'}${l.cloudflare ? ' · Cloudflare' : ''}${l.dns_ok === false ? ' · DNS fuera' : ''}${l.enabled ? '' : ' · sin vhost activo'}`);
    line('✅ ASIGNADOS', a.assigned, (x) => `${x.host} · ${x.role} · por ${x.by} · ${x.at}${x.enabled ? '' : ' · (vhost pendiente)'}`);
    line('🕊 EXTERNOS (de otras webs de esta máquina; Bytgon no los toca)', a.external, (x) => `${x.host} · ${x.by} · ${x.at}`);
    line('📦 Copias de vhosts AJENOS desactivados por Bytgon (restaurables con «restore-vhost <copia>»)', a.foreign_disabled, (b) => `${b.backup}  (era ${b.original}${b.symlink ? ', symlink' : ''}, ${b.at})`);
    if (a.observed.length) line('👀 Hosts vistos en el tráfico desde el arranque (solo información)', a.observed, (o) => `${o.host} ×${o.n}${o.cloudflare ? ' · Cloudflare' : ''}${o.role ? ' · ' + o.role : ''}`);
    const rp = runningPolicy(); say(`\nProceso en marcha: ${rp.up ? 'política ' + rp.policy : 'no responde en :' + PORT}`);
  }
} else if (cmd === 'list') {
  const o = da.domainsOverview(); out(o);
  if (!JSON_OUT) { for (const d of o.domains) say(`${(d.role || 'sin registro').padEnd(9)} ${d.host.padEnd(40)} ${d.https.padEnd(12)} por ${d.by || '—'}${d.conflicts.length ? '  ⚠ también: ' + d.conflicts.join(', ') : ''}`); if (!o.domains.length) say('(sin dominios)'); }
} else if (cmd === 'assign') {
  need();
  const res = [];
  for (const h of hosts) {
    if (flags['solo-registro']) { const e = da.assignDomain(h, { by: flags.by || 'script' }); res.push({ host: h, ok: !!e, registry_only: true }); say(`✓ ${h} asignado en el registro (el servicio creará el vhost en su siguiente pasada)`); continue; }
    const rp = runningPolicy();
    const special = !!(flags.upstream || flags['vhost-file'] || flags.rewrite);
    if (flags['vhost-file'] && !fs.existsSync(flags['vhost-file'])) { console.error('no existe ' + flags['vhost-file']); process.exit(2); }
    let r = null;
    if (!special && rp.up && rp.policy === da.POLICY) { r = localAssign(h, !!flags.takeover, flags.by || 'script'); }
    if (!r) r = da.provisionDomain(h, PORT, { force: true, projectDir: DIR, assign: { by: flags.by || 'script' }, takeover: !!flags.takeover, upstream: flags.upstream ? parseInt(flags.upstream, 10) : undefined, vhostFile: flags['vhost-file'] ? path.resolve(flags['vhost-file']) : undefined, rewrite: !!flags.rewrite });
    res.push({ host: h, ...r });
    if (r.ok) say(`✓ ${h} → Bytgon (${r.reason || 'listo'})${r.custom ? ' · vhost a medida (Bytgon no lo reescribirá)' : (r.upstream && r.upstream !== PORT ? ' · proxy → 127.0.0.1:' + r.upstream : '')}${r.backup ? ' · anterior en ' + r.backup : ''}${r.takeover && r.takeover.length ? ' · control tomado: copias en /etc/nginx/bytgon-disabled/' : ''}`);
    else if (r.reason === 'foreign-vhost' || r.error === 'foreign-vhost') { code = 3; say(`⛔ ${h}: ya lo sirve otro vhost de esta máquina: ${(r.conflicts || []).join(', ')}\n   Si de verdad quieres dárselo a Bytgon (la otra web dejará de responder en ese nombre): repite con --takeover`); }
    else { code = 1; say(`✕ ${h}: ${r.error || r.reason || r.note || 'no se pudo'}`); }
  }
  out(res);
} else if (cmd === 'release' || cmd === 'forget') {
  need();
  const res = [];
  for (const h of hosts) {
    const r = cmd === 'release' ? da.releaseDomain(h, { port: PORT, projectDir: DIR, by: flags.by || 'script', note: 'liberado por scripts/bytgon-domain.sh' }) : da.forgetDomain(h, { port: PORT, projectDir: DIR });
    res.push(r);
    if (r.ok) say(`🕊 ${h} ${cmd === 'release' ? 'liberado (rol external: Bytgon no volverá a tocarlo)' : 'olvidado'} · ${r.disabled.length} archivo(s) a copia de seguridad${r.restored.length ? ' · restaurados: ' + r.restored.join(', ') : ''}`);
    else { code = 1; say(`✕ ${h}: ${r.error || r.reason || 'no se pudo'}`); }
  }
  out(res);
  maybeRestart(true);
} else if (cmd === 'clean') {
  const a = await da.auditDomains({ port: PORT, projectDir: DIR, dns: dnsOpt, freshDns: true });
  const targets = [...a.junk.map((j) => j.host), ...(flags.sospechosos ? a.suspicious.map((s) => s.host) : [])];
  const res = [];
  for (const h of targets) { const r = da.forgetDomain(h, { port: PORT, projectDir: DIR }); res.push(r); say(r.ok ? `🗑 ${h} olvidado` : `✕ ${h}: ${r.error || r.reason}`); if (!r.ok) code = 1; }
  if (!targets.length) say('nada que limpiar');
  if (a.suspicious.length && !flags.sospechosos) say(`ℹ ${a.suspicious.length} sospechoso(s) bajo comodín DNS: repite con --sospechosos para olvidarlos también`);
  out(res);
} else if (cmd === 'migrate') {
  const r = await da.migrateRegistry({ port: PORT, projectDir: DIR, dns: dnsOpt, force: !!flags.force });
  out(r);
  say(`🧭 migración ${da.POLICY}: ${r.registered.length} registrado(s), ${r.released.length} liberado(s) [${r.released.join(', ')}], ${r.forgotten.length} olvidado(s) [${r.forgotten.join(', ')}]${r.errors.length ? ' · errores: ' + r.errors.join(' | ') : ''}`);
  maybeRestart(r.released.length > 0);
} else if (cmd === 'restore-vhost') {
  const b = words[0]; if (!b) { console.error('falta la copia (ruta en /etc/nginx/bytgon-disabled/)'); process.exit(2); }
  const r = da.restoreVhost(b); out(r);
  if (r.ok) say(`✓ restaurado ${r.restored}`); else { code = 1; say('✕ ' + r.error); }
} else {
  console.error('orden desconocida: ' + cmd + '\n' + fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 16).join('\n'));
  code = 2;
}
process.exit(code);
