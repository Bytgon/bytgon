// lib/replica-engine.js — 🥚 SEMILLA LAB · El motor de réplica (v164)
// ============================================================================
// Reproduce tu Bytgon: empaqueta una SEMILLA (zip) con el sistema completo
// y los grupos opcionales que elijas, SIN tus cosas personales — para
// regalárselo a un amigo o publicar la versión limpia oficial.
//
//   · Clasifica TODO el árbol con el manifiesto canónico
//     (assets/bytgon-manifest.js — un solo origen de verdad).
//   · Presets: 'clean' (🌍 oficial limpia) · 'friend' (🎁 para un amigo)
//     · 'backup' (💾 respaldo completo con tus datos, SIN secretos).
//   · SANEA los datos personales incrustados en el código (correos,
//     dominio, config de Firebase propia) con reemplazos quirúrgicos
//     literales — y lo cuenta todo en SANEADO.md.
//   · GENERA lo que a una instalación nueva le hace falta: README de
//     bienvenida, .env.example (escaneado del código real), portada
//     index.html de la casa (si la web personal no viaja; v275: la
//     plantilla assets/entrada/portada.html), VERSION-SEMILLA,
//     y LICENSE si se elige una.
//   · VERIFICA antes de empaquetar: node --check de cada .js del plan +
//     lista de imprescindibles presente.
//   · 🧪 ENSAYO DE ARRANQUE: materializa la semilla en una carpeta
//     temporal, arranca su server.js de verdad y comprueba /api/ping y
//     /setup.html — «esta semilla nace viva».
//   · ZIP propio en Node puro (zlib deflateRaw + CRC32): cero dependencias.
//
// Reglas de la casa: JAMÁS en serverless; secretos (.env, .skills,
// memory/.desktop) NUNCA viajan; las semillas viven en
// .bytgon-sync/semillas/ (fuera de GitHub y de los estáticos).
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { isServerless, envLabel } from './vps-detect.js';

export function replicaRoot() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }

export function assertReplicaLocal(op = 'semilla') {
  if (isServerless()) {
    const e = new Error(`🥚 Las semillas nacen en tu CENTRAL (VPS/Desktop) — "${op}" llegó a ${envLabel()} (serverless). Abre el Semilla Lab desde el dominio de tu VPS.`);
    e.code = 'NOT_LOCAL'; e.status = 400; throw e;
  }
}

/* el manifiesto canónico (UMD): el repo es "type":"module", así que lo
 * cargamos evaluando el archivo con un module falso — un solo origen de
 * verdad para navegador Y servidor, sin duplicar ni una línea. */
/* v223 · se vuelve a leer si el archivo cambia. Antes se guardaba para siempre: un servidor sin reiniciar tras instalar una versión
 * decidía qué viaja con el manifiesto ANTERIOR (dejaba fuera las carpetas nuevas) y metía en el paquete el archivo nuevo. */
export const ENGINE_BUILD = '223.0';
export const MANIFEST_FRESH = true;
let _manifest = null, _manifestKey = '';
export function manifest() {
  const file = path.join(replicaRoot(), 'assets', 'bytgon-manifest.js');
  let key = file; try { const st = fs.statSync(file); key = file + ':' + st.mtimeMs + ':' + st.size; } catch {}
  if (_manifest && _manifestKey === key) return _manifest;
  const code = fs.readFileSync(file, 'utf8');
  const mod = { exports: {} };
  new Function('module', 'exports', 'self', 'window', code)(mod, mod.exports, undefined, undefined);
  if (!mod.exports || typeof mod.exports.classify !== 'function') throw new Error('assets/bytgon-manifest.js no cargó bien');
  _manifest = mod.exports; _manifestKey = key;
  return _manifest;
}

const SEMILLAS_DIR = '.bytgon-sync/semillas';
const nowIso = () => new Date().toISOString();

/* ------------------------------------------------------------------ */
/* 1 · INVENTARIO                                                      */
/* ------------------------------------------------------------------ */

const WALK_SKIP_SEGS = new Set(['node_modules', '.git']);

/* Paseo con PODA: las carpetas 'heavy' y 'secret' no se recorren por dentro
 * (jamás viajan en ninguna semilla) — en árboles con backups/builds gigantes
 * esto ahorra el 95% del trabajo. Las 'runtime' SÍ se listan (el preset
 * backup las necesita). withFileTypes: un solo stat por ARCHIVO. */
export function walkAll(maxFiles = 200000) {
  const ROOT = replicaRoot();
  const M = manifest();
  const out = [];
  const pruned = [];
  const stack = [''];
  while (stack.length && out.length < maxFiles) {
    const rel = stack.pop();
    const abs = rel ? path.join(ROOT, rel) : ROOT;
    let dirents = [];
    try { dirents = fs.readdirSync(abs, { withFileTypes: true }); } catch { continue; }
    for (const d of dirents) {
      const name = d.name;
      if (WALK_SKIP_SEGS.has(name)) continue;
      if (d.isSymbolicLink && d.isSymbolicLink()) continue;
      const childRel = rel ? rel + '/' + name : name;
      if (d.isDirectory()) {
        const c = M.classify(childRel);
        if (c.cat === 'heavy' || c.cat === 'secret') { pruned.push({ path: childRel, cat: c.cat }); continue; }
        stack.push(childRel);
      } else {
        let st; try { st = fs.statSync(path.join(abs, name)); } catch { continue; }
        out.push({ path: childRel, size: st.size, mtime: st.mtimeMs });
      }
    }
  }
  out.pruned = pruned;
  return out;
}

export function scanInventory() {
  assertReplicaLocal('inventario');
  const M = manifest();
  const files = walkAll();
  const cats = {};   // cat -> {files,bytes}
  const groups = {}; // groupId -> {files,bytes}
  const otros = [];
  for (const f of files) {
    const c = M.classify(f.path);
    f.cat = c.cat; f.group = c.group || null; if (c.retired) f.retired = true;   /* v223 */
    if (!cats[c.cat]) cats[c.cat] = { files: 0, bytes: 0 };
    cats[c.cat].files++; cats[c.cat].bytes += f.size;
    if (c.cat === 'optional') {
      if (!groups[c.group]) groups[c.group] = { files: 0, bytes: 0 };
      groups[c.group].files++; groups[c.group].bytes += f.size;
    }
    if (c.cat === 'otros' && otros.length < 400) otros.push({ path: f.path, size: f.size });
  }
  return { ok: true, generatedAt: nowIso(), manifestVersion: M.version, total: files.length, cats, groups, otros, files, pruned: files.pruned || [] };
}

/* ------------------------------------------------------------------ */
/* 2 · SANEADO (reemplazos quirúrgicos literales)                      */
/* ------------------------------------------------------------------ */

export const SANITIZE_RULES = [
  { find: 'tu-correo@ejemplo.com', repl: 'tu-correo@ejemplo.com', que: 'correo personal' },
  { find: 'hola@tudominio.com', repl: 'hola@tudominio.com', que: 'correo del dominio' },
  { find: 'https://bytgon.example', repl: 'https://bytgon.example', que: 'dominio personal' },
  { find: 'TU_FIREBASE_API_KEY', repl: 'TU_FIREBASE_API_KEY', que: 'apiKey de Firebase propia (pública por diseño, pero tuya)' },
  { find: 'TU-PROYECTO.firebaseapp.com', repl: 'TU-PROYECTO.firebaseapp.com', que: 'authDomain de Firebase propio' },
  { find: 'TU-PROYECTO-FIREBASE', repl: 'TU-PROYECTO-FIREBASE', que: 'projectId de Firebase propio' },
];
const SANITIZABLE_EXT = /\.(js|mjs|cjs|html|json|md|css|txt)$/i;

export function sanitizeText(text) {
  let out = String(text); const hits = [];
  for (const r of SANITIZE_RULES) {
    let n = 0;
    if (out.includes(r.find)) { n = out.split(r.find).length - 1; out = out.split(r.find).join(r.repl); }
    if (n) hits.push({ que: r.que, find: r.find, n });
  }
  return { text: out, hits };
}

/* ------------------------------------------------------------------ */
/* 3 · GENERADORES                                                     */
/* ------------------------------------------------------------------ */

export function genEnvExample() {
  const ROOT = replicaRoot();
  const vars = new Set();
  const scanDir = (rel) => {
    const abs = path.join(ROOT, rel);
    let names = []; try { names = fs.readdirSync(abs); } catch { return; }
    for (const n of names) {
      if (!/\.(js|mjs)$/i.test(n)) continue;
      try {
        const t = fs.readFileSync(path.join(abs, n), 'utf8');
        for (const m of t.matchAll(/process\.env\.([A-Z][A-Z0-9_]{2,})/g)) vars.add(m[1]);
      } catch {}
    }
  };
  scanDir('api'); scanDir('lib');
  try { for (const m of fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8').matchAll(/process\.env\.([A-Z][A-Z0-9_]{2,})/g)) vars.add(m[1]); } catch {}
  const SKIP = new Set(['VERCEL', 'VERCEL_ENV', 'NOW_REGION', 'AWS_LAMBDA_FUNCTION_NAME', 'NETLIFY', 'CF_PAGES', 'PATH', 'HOME', 'PORT', 'NODE_ENV', 'LOVABLE_API_KEY', 'BVS_REMOTION_BROWSER']);
  const first = [
    ['# ── Núcleo (con el 🏠 Modo Fácil del instalador, TODO esto es opcional) ──', null],
    ['FIREBASE_PROJECT_ID', 'tu proyecto de Firebase (login Google del panel; opcional con Pase de Casa)'],
    ['ADMIN_EMAILS', 'emails admin separados por coma'],
    ['GITHUB_TOKEN', 'token con scope repo (espejo GitHub; opcional)'],
    ['GITHUB_REPO', 'usuario/repositorio'],
    ['GITHUB_BRANCH', 'main'],
    ['VERCEL_TOKEN', 'deploys en Vercel (opcional)'],
    ['VERCEL_PROJECT_ID', 'prj_…'],
    ['# ── Inteligencia (al menos UNA key; hay gratuitas) ──', null],
    ['GROQ_API_KEY', 'gratis en console.groq.com'],
    ['GEMINI_API_KEY', 'gratis en aistudio.google.com'],
    ['OPENROUTER_API_KEY', 'gratis en openrouter.ai'],
    ['OPENAI_API_KEY', ''], ['ANTHROPIC_API_KEY', ''], ['MISTRAL_API_KEY', ''],
    ['# ── Correo (códigos de 6 dígitos del Pase y de Bytgon Base) ──', null],
    ['RESEND_API_KEY', 're_… (resend.com)'],
    ['FROM_EMAIL', 'hola@tudominio.com'],
    ['# ── Seguridad del instalador/cron ──', null],
    ['SETUP_TOKEN', 'tu pase de instalación: lo crea el instalador; solo quien lo traiga puede crear el acceso de dueño desde fuera'],
    ['ADMIN_TOKEN', ''], ['CRON_SECRET', ''],
  ];
  const used = new Set(first.filter(([k, v]) => v !== null).map(([k]) => k));
  const lines = ['# 🐲 Bytgon — variables de entorno (.env)',
    '# Copia este archivo a “.env” y rellena SOLO lo que uses.',
    '# Camino fácil: no rellenes nada. El instalador (scripts/instalar-bytgon.sh) crea el .env y te da un enlace con tu pase de instalación.', ''];
  for (const [k, v] of first) {
    if (v === null) { lines.push('', k); continue; }
    lines.push(`${k}=${''}${v ? '            # ' + v : ''}`);
  }
  const rest = [...vars].filter((v) => !used.has(v) && !SKIP.has(v)).sort();
  if (rest.length) {
    lines.push('', '# ── Resto de integraciones opcionales (detectadas en el código) ──');
    for (const v of rest) lines.push(`# ${v}=`);
  }
  return lines.join('\n') + '\n';
}

export function genReadme({ credit = 'Bytgon', licencia = 'none', preset = 'clean' } = {}) {
  const lic = licencia === 'mit' ? 'Licencia: MIT (ver LICENSE).'
    : licencia === 'apache2' ? 'Licencia: Apache 2.0 (ver LICENSE).'
    : 'Licencia: la que indica el archivo LICENSE de esta carpeta.';
  return `# 🐲 BYTGON — tu SuperAgente autoalojado

> Un agente de IA con manos que vive EN TU máquina: lee y escribe su propio
> código, crea música, imágenes, vídeo y 3D en estudios en vivo, publica en
> redes, programa tareas autónomas, tiene memoria de largo plazo, un cerebro
> indexador, backend nativo para tus apps (🧡 Bytgon Base), mascota evolutiva
> y modelos locales propios que nacen de un huevo (🥚 Génesis).
> Esta carpeta es una SEMILLA${preset === 'clean' ? ' (versión limpia oficial)' : ''}: plántala y crece tu propio Bytgon.

## Nace en UN paso (Linux/VPS)

\`\`\`bash
# 1 · descomprime la semilla en su carpeta
unzip semilla-bytgon-*.zip -d /opt/bytgon && cd /opt/bytgon
# 2 · el instalador hace TODO: Node 22 + npm si faltan, dependencias,
#     servicio siempre encendido, nginx en el puerto 80 y firewall
sudo bash scripts/instalar-bytgon.sh
# 3 · al terminar te enseña UN enlace: http://TU-IP/setup.html?token=…  (lleva tu pase de instalación)
\`\`\`

Abres ese enlace, escribes tu correo (y, si quieres, una contraseña) y pulsas
**«Crear mi acceso y entrar»**: ya estás dentro, sin cuentas externas. La IA y
todo lo demás se conectan después, desde el panel.

- El enlace lleva tu **pase de instalación**: mientras no crees tu acceso, nadie
  de fuera puede crearlo sin él. ¿Lo pierdes? \`sudo bash scripts/instalar-bytgon.sh --enlace\`
  lo vuelve a enseñar. Desde el propio equipo (\`http://127.0.0.1:4000\`) no hace falta.
- Después, para entrar desde otro aparato: \`/pase.html\` (un código a tu correo, tu
  contraseña o Google) o, ya dentro, **Pase de casa → «Emparejar otro aparato»**:
  sale un código QR y el teléfono entra apuntándole con la cámara.

- ¿Sin terminal? Quien te regaló esta semilla puede plantarla por ti desde su
  🥚 Semilla Lab (🌱 Plantar: enlace de una línea, cloud-init o siembra por SSH).
- Micrófono/cámara: \`https://TU-IP/\` (autofirmado; acepta el aviso una vez).
- Dominio propio: apunta el DNS a la IP y abre \`http://tudominio/\` — Bytgon
  crea el HTTPS real (Let's Encrypt) él solo.
- Solo probar sin instalar nada: \`bash scripts/instalar-bytgon.sh --probar\`.
- Windows/Mac: instala Node ≥20, y en la carpeta: \`npm install\` + \`node server.js\`.
- ¿Servicios externos? El camino clásico (Firebase + GitHub + Vercel) sigue
  disponible en el mismo instalador — todo es opcional y conviven.

## El mapa de la casa

| Puerta | Qué hay |
|---|---|
| \`/setup.html\` | Instalador: crea tu acceso (lo demás es opcional) |
| \`/pase.html\` | Pase de casa: entrar, y quién más puede entrar (emparejar con QR) |
| \`/admin.html\` | EL PANEL: chat con el agente + administración |
| \`/files-lab.html\` | Explorador GitHub+VPS con diffs, historial y papelera |
| \`/deploy-lab.html\` | 🚀 Launch Lab: el «Vercel» de tu servidor |
| \`/base-lab.html\` | 🧡 Bytgon Base: el «Firebase» de tu casa para tus apps |
| \`/seed-lab.html\` | 🥚 Semilla Lab: clona/regala tu Bytgon (como esta semilla) |
| \`/brain.html\` · \`/task-lab.html\` · estudios 🎨🎧🎬🧊 | Cerebro, planner y estudios creativos |

Documentación completa: \`BYTGON_MAPA_MAESTRO.md\` (si esta semilla incluye docs).

## Notas de esta semilla

- Sin datos personales del origen: sin conversaciones, memoria, avatar ni claves.
- \`.env.example\` lista todas las variables — ninguna es obligatoria en modo 🏠.
- Los archivos con la etiqueta 🐲 en los labs son del SISTEMA: no los borres.

${lic}
Créditos: ${credit}. Hecho con cuidado y con cariño. 💛
`;
}

/* v275 · LA PORTADA de una instalación nueva es una página de la casa (logotipo, día y noche, iconos propios, español e inglés).
   Su plantilla vive en assets/entrada/portada.html — el mismo archivo con el que lib/pt-portada.js pone al día, en las
   instalaciones que ya existían, la portada genérica que repartieron las semillas anteriores (una tarjeta con emojis). Si la
   plantilla faltara en este árbol, sale una mínima con el logotipo. */
export function genIndexGeneric() {
  try {
    const t = fs.readFileSync(path.join(replicaRoot(), 'assets', 'entrada', 'portada.html'), 'utf8');
    if (t.length > 1500 && t.includes('/setup.html') && t.includes('/pase.html') && t.includes('/admin.html')) return t;
  } catch { /* sin plantilla en este árbol: la mínima de abajo */ }
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Bytgon</title>
<link rel="icon" type="image/png" href="/assets/bytgon-favicon.png">
<style>
  body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f3f6fc;color:#0c0d0d;text-align:center}
  main{padding:24px;max-width:520px}
  img{width:96px;height:97px}
  h1{margin:12px 0 4px;font-size:40px;letter-spacing:-.03em}
  p{margin:0 0 24px;color:#5a6170;font-size:17px}
  a{display:inline-block;margin:5px;padding:14px 22px;border-radius:15px;text-decoration:none;font-weight:700;background:#fff;color:#0c0d0d;box-shadow:0 1px 3px rgba(12,54,173,.10),0 8px 28px rgba(12,54,173,.08)}
  a.p{background:#FFDA40}
  @media (prefers-color-scheme:dark){body{background:#0A1122;color:#EAF2FF}p{color:#8FA6C8}a{background:#13203f;color:#EAF2FF;box-shadow:none}a.p{background:#FFDA40;color:#0c0d0d}}
</style>
</head>
<body>
<main>
  <img src="/assets/bytgon-mark.svg" alt="">
  <h1>Bytgon</h1>
  <p>Tu agente personal de IA. Abierto. Privado. Tuyo.</p>
  <a class="p" href="/admin.html">Abrir mi Bytgon</a>
  <a href="/pase.html">Pase de casa</a>
  <a href="/setup.html">Instalación y ajustes</a>
</main>
</body>
</html>
`;
}

function genLicense(licencia, credit) {
  const year = new Date().getFullYear();
  if (licencia === 'mit') {
    return `MIT License

Copyright (c) ${year} ${credit}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
  }
  if (licencia === 'apache2') {
    return `Copyright ${year} ${credit}

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

(Texto completo de la licencia: incluye el archivo oficial desde
https://www.apache.org/licenses/LICENSE-2.0.txt al publicar.)
`;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* 4 · EL PLAN                                                         */
/* ------------------------------------------------------------------ */

export function buildPlan(opts = {}) {
  assertReplicaLocal('plan');
  const M = manifest();
  const preset = ['clean', 'friend', 'backup'].includes(opts.preset) ? opts.preset : 'friend';
  const sanitize = opts.sanitize !== false && preset !== 'backup';
  const licencia = ['mit', 'apache2'].includes(opts.licencia) ? opts.licencia : 'none';
  const credit = String(opts.credit || 'Bytgon').slice(0, 120);

  // grupos: por defecto los del preset; opts.groups los pisa uno a uno
  const groups = {};
  for (const [id, g] of Object.entries(M.GROUPS)) {
    groups[id] = (opts.groups && typeof opts.groups[id] === 'boolean') ? opts.groups[id] : !!g.def[preset];
  }

  const inv = opts._inventory || scanInventory();
  const entries = []; const skipped = { secret: 0, heavy: 0, runtime: 0, otros: 0, group: 0, retired: 0 };
  let bytes = 0;
  for (const f of inv.files) {
    const cat = f.cat;
    if (f.retired) { skipped.retired++; continue; }                           // v223 · retirado: no viaja en ningún preajuste
    if (cat === 'secret') { skipped.secret++; continue; }                    // JAMÁS
    if (cat === 'heavy') { skipped.heavy++; continue; }
    if (cat === 'runtime') { if (preset !== 'backup') { skipped.runtime++; continue; } }
    if (cat === 'otros') { if (preset !== 'backup') { skipped.otros++; continue; } }
    if (cat === 'optional' && !groups[f.group]) { skipped.group++; continue; }
    const needsSan = sanitize && SANITIZABLE_EXT.test(f.path);
    entries.push({ path: f.path, size: f.size, action: needsSan ? 'sanitize' : 'copy' });
    bytes += f.size;
  }

  const generated = [];
  generated.push({ path: 'README_BYTGON.md', content: genReadme({ credit, licencia, preset }) });
  generated.push({ path: '.env.example', content: genEnvExample() });
  if (!groups.web && !entries.some((e) => e.path === 'index.html')) {
    generated.push({ path: 'index.html', content: genIndexGeneric() });
  }
  const lic = genLicense(licencia, credit);
  if (lic) generated.push({ path: 'LICENSE', content: lic });
  generated.push({
    path: 'VERSION-SEMILLA.json',
    /* v170: la semilla nace sabiendo su versión (la del árbol que la creó) para
       que el cliente de actualizaciones (lib/updater.js) compare con el cloud */
    content: JSON.stringify({ semilla: 1, version: detectVersion(), fecha: nowIso(), preset, sanitize, licencia, credit, grupos: groups, archivos: entries.length + 2, bytes, manifest: M.version }, null, 2),
  });

  return { ok: true, preset, sanitize, licencia, credit, groups, entries, generated, skipped, bytes, createdAt: nowIso() };
}

/* ------------------------------------------------------------------ */
/* 5 · VERIFICACIÓN                                                    */
/* ------------------------------------------------------------------ */

const REQUIRED_MIN = [
  'server.js', 'package.json', 'vercel.json', 'setup.html', 'pase.html', 'admin.html',
  'files-lab.html', 'deploy-lab.html', 'base-lab.html', 'seed-lab.html', 'brain.html',
  'assets/api-base.js', 'assets/auth-watchdog.js', 'assets/local-session.js',
  'assets/bytgon-manifest.js', 'assets/bytgon-base.js',
  'api/ping.js', 'api/admin-ai.js', 'api/owner.js', 'api/setup-status.js', 'api/base.js', 'api/replica.js',
  'lib/vps-detect.js', 'lib/desktop-local.js', 'lib/owner-store.js', 'lib/base-core.js', 'lib/replica-engine.js',
  'lib/plantar.js',                                              /* v166 🌱 */
  'scripts/instalar-bytgon.sh', 'scripts/plantar-bytgon.sh',    /* v166 🌱 */
  'lib/updater.js', 'api/update.js', 'assets/bytgon-update.js', 'scripts/aplicar-update.sh',   /* v170 🚀 */
  'lib/retirados.js', 'lib/sm-scan.js', 'api/retirados.js', 'scripts/retirar.mjs',             /* v223 📦 guardar aparte + escáner */
];

export function verifyPlan(plan, onLog = () => {}) {
  assertReplicaLocal('verificar');
  const ROOT = replicaRoot();
  const have = new Set(plan.entries.map((e) => e.path).concat(plan.generated.map((g) => g.path)));
  const missing = REQUIRED_MIN.filter((p) => !have.has(p));
  const jsFiles = plan.entries.filter((e) => /\.(js|mjs|cjs)$/i.test(e.path) && !/\.min\.js$/i.test(e.path));
  const failures = [];
  let checked = 0, skippedNoJs = 0;
  const tmp = plan.sanitize ? fs.mkdtempSync(path.join(os.tmpdir(), 'semilla-check-')) : null;
  for (const e of jsFiles) {
    let target = path.join(ROOT, e.path);
    try {
      const raw0 = fs.readFileSync(target, 'utf8');
      /* Hallazgo v164: en la casa hay .js que NO son JavaScript (p.ej.
         3d-studio.js raíz = plantilla JAVA del Forge APK). Se detectan por
         su cabecera y se saltan honestamente en vez de dar falso rojo. */
      if (/^\s*(\/\/[^\n]*\n)*\s*package\s+[a-z][\w.]*\s*;/.test(raw0)) { skippedNoJs++; continue; }
      if (e.action === 'sanitize') {
        const { text } = sanitizeText(raw0);
        target = path.join(tmp, e.path.replace(/[\\/]/g, '__'));
        fs.writeFileSync(target, text);
      }
      const r = spawnSync(process.execPath, ['--check', target], { timeout: 20000 });
      checked++;
      if (r.status !== 0) failures.push({ path: e.path, error: String(r.stderr || '').split('\n').slice(0, 3).join(' ').slice(0, 300) });
    } catch (err) { failures.push({ path: e.path, error: String(err?.message || err).slice(0, 200) }); }
    if (checked % 25 === 0) onLog(`node --check … ${checked}/${jsFiles.length}`);
  }
  try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  const ok = failures.length === 0 && missing.length === 0;
  onLog(`verificación: ${checked} js comprobados${skippedNoJs ? ` (+${skippedNoJs} .js que no son JS, saltados: plantillas Java del Forge)` : ''} · ${failures.length} fallos · ${missing.length} imprescindibles ausentes`);
  return { ok, checked, skippedNoJs, failures, missing };
}

/* ------------------------------------------------------------------ */
/* 6 · ZIP puro (Node, cero dependencias)                              */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function dosDateTime(d = new Date()) {
  const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() / 2) & 31);
  const date = (((d.getFullYear() - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
  return { time, date };
}

/** Escritor ZIP secuencial sobre un fd. add(name, buf) · close() */
export function createZipWriter(outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const fd = fs.openSync(outFile, 'w');
  let offset = 0;
  const central = [];
  const { time, date } = dosDateTime();
  function w(buf) { fs.writeSync(fd, buf); offset += buf.length; }
  function add(name, data) {
    const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
    const crc = crc32(data);
    let stored = data, method = 0;
    if (data.length > 256) {
      const def = zlib.deflateRawSync(data, { level: 6 });
      if (def.length < data.length) { stored = def; method = 8; }
    }
    const zip64 = data.length >= 0xFFFFFFFF || stored.length >= 0xFFFFFFFF;
    if (zip64) throw new Error('archivo demasiado grande para este zip: ' + name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); // UTF-8
    lh.writeUInt16LE(method, 8); lh.writeUInt16LE(time, 10); lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(stored.length, 18); lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(0, 28);
    const localOffset = offset;
    w(lh); w(nameBuf); w(stored);
    central.push({ nameBuf, crc, csize: stored.length, usize: data.length, method, localOffset });
  }
  function close() {
    const cdStart = offset;
    for (const e of central) {
      const ch = Buffer.alloc(46);
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6);
      ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(e.method, 10);
      ch.writeUInt16LE(time, 12); ch.writeUInt16LE(date, 14);
      ch.writeUInt32LE(e.crc, 16); ch.writeUInt32LE(e.csize, 20); ch.writeUInt32LE(e.usize, 24);
      ch.writeUInt16LE(e.nameBuf.length, 28);
      ch.writeUInt32LE(0, 30); ch.writeUInt32LE(0, 34);   // extra/comment/disk/attrs internos
      ch.writeUInt32LE(0x81A40000, 38);                    // permisos unix 0644
      ch.writeUInt32LE(e.localOffset, 42);
      w(ch); w(e.nameBuf);
    }
    const cdSize = offset - cdStart;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(central.length, 8); eocd.writeUInt16LE(central.length, 10);
    eocd.writeUInt32LE(cdSize, 12); eocd.writeUInt32LE(cdStart, 16);
    w(eocd);
    fs.closeSync(fd);
    return { files: central.length, bytes: offset };
  }
  return { add, close };
}

/* ------------------------------------------------------------------ */
/* 7 · EMPAQUETAR                                                      */
/* ------------------------------------------------------------------ */

const MAX_FILE_BYTES = 300 * 1024 * 1024;

export function packReplica(plan, onLog = () => {}) {
  assertReplicaLocal('empaquetar');
  const ROOT = replicaRoot();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const name = `semilla-bytgon-${plan.preset}-${stamp}.zip`;
  const outFile = path.join(ROOT, SEMILLAS_DIR, name);
  const zip = createZipWriter(outFile);
  const report = [];
  let done = 0, sanFiles = 0, sanHits = 0;
  for (const e of plan.entries) {
    try {
      if (e.size > MAX_FILE_BYTES) { onLog(`⚠ omitido (>300MB): ${e.path}`); continue; }
      let buf = fs.readFileSync(path.join(ROOT, e.path));
      if (e.action === 'sanitize') {
        const { text, hits } = sanitizeText(buf.toString('utf8'));
        if (hits.length) { buf = Buffer.from(text, 'utf8'); sanFiles++; for (const h of hits) sanHits += h.n; report.push({ path: e.path, hits }); }
      }
      zip.add(e.path, buf);
      done++;
      if (done % 200 === 0) onLog(`empaquetando… ${done}/${plan.entries.length}`);
    } catch (err) { onLog(`⚠ no se pudo incluir ${e.path}: ${String(err?.message || err).slice(0, 120)}`); }
  }
  for (const g of plan.generated) zip.add(g.path, Buffer.from(g.content, 'utf8'));
  if (plan.sanitize) {
    const md = ['# 🧼 SANEADO.md — datos personales retirados de esta semilla', '',
      `Archivos saneados: ${sanFiles} · reemplazos: ${sanHits}`, '',
      ...report.slice(0, 200).map((r) => `- \`${r.path}\`: ` + r.hits.map((h) => `${h.que} ×${h.n}`).join(' · ')),
      '', 'Los reemplazos son literales y quirúrgicos: el código funciona igual;',
      'configura tus propios valores en el instalador (/setup.html).'];
    zip.add('SANEADO.md', Buffer.from(md.join('\n') + '\n', 'utf8'));
  }
  const res = zip.close();
  onLog(`🥚 semilla lista: ${name} · ${res.files} archivos · ${(res.bytes / 1048576).toFixed(1)} MB`);
  return { ok: true, file: SEMILLAS_DIR + '/' + name, name, files: res.files, bytes: res.bytes, sanFiles, sanHits };
}

/* ------------------------------------------------------------------ */
/* 8 · 🧪 ENSAYO DE ARRANQUE (la semilla nace y respira)               */
/* ------------------------------------------------------------------ */

function freePort() {
  return 20000 + Math.floor(Math.random() * 20000);
}

export async function ensayoArranque(plan, onLog = () => {}) {
  assertReplicaLocal('ensayo');
  const ROOT = replicaRoot();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'semilla-ensayo-'));
  onLog('materializando la semilla en ' + tmp + ' …');
  let n = 0;
  for (const e of plan.entries) {
    try {
      if (e.size > MAX_FILE_BYTES) continue;
      let buf = fs.readFileSync(path.join(ROOT, e.path));
      if (e.action === 'sanitize') buf = Buffer.from(sanitizeText(buf.toString('utf8')).text, 'utf8');
      const dest = path.join(tmp, e.path);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
      n++;
    } catch {}
  }
  for (const g of plan.generated) {
    const dest = path.join(tmp, g.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, g.content);
  }
  onLog(`materializados ${n} archivos + ${plan.generated.length} generados. Arrancando server.js…`);

  const port = freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    BYTGON_LOCAL_MODE: '1',
    BYTGON_PROJECT_ROOT: tmp,
    // limpiar credenciales del padre: la semilla debe nacer sola
    FIREBASE_PROJECT_ID: '', ADMIN_EMAILS: '', GITHUB_TOKEN: '', GITHUB_REPO: '',
    VERCEL_TOKEN: '', VERCEL_API_TOKEN: '', VERCEL_PROJECT_ID: '', RESEND_API_KEY: '',
  };
  const child = spawn(process.execPath, ['server.js'], { cwd: tmp, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let bootLog = '';
  child.stdout.on('data', (d) => { bootLog += d; });
  child.stderr.on('data', (d) => { bootLog += d; });

  const base = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  let ping = false, setupOk = false, adminOk = false;
  while (Date.now() - t0 < 30000) {
    await new Promise((r) => setTimeout(r, 700));
    try {
      const r = await fetch(base + '/api/ping', { signal: AbortSignal.timeout(2500) });
      if (r.ok) { ping = true; break; }
    } catch {}
    if (child.exitCode !== null) break;
  }
  if (ping) {
    try { setupOk = (await fetch(base + '/setup.html', { signal: AbortSignal.timeout(3000) })).ok; } catch {}
    try { adminOk = [200, 302].includes((await fetch(base + '/admin.html', { redirect: 'manual', signal: AbortSignal.timeout(3000) })).status); } catch {}
  }
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 400));
  try { child.kill('SIGKILL'); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}

  const ok = ping && setupOk && adminOk;
  onLog(ok
    ? `🟢 LA SEMILLA NACE VIVA: /api/ping ✓ · /setup.html ✓ · /admin.html ✓ (${((Date.now() - t0) / 1000).toFixed(1)}s)`
    : `✕ ensayo fallido — ping:${ping} setup:${setupOk} admin:${adminOk}`);
  return { ok, ping, setupOk, adminOk, seconds: +((Date.now() - t0) / 1000).toFixed(1), bootLogTail: bootLog.split('\n').slice(-14).join('\n') };
}

/* ------------------------------------------------------------------ */
/* 9 · SEMILLAS GUARDADAS + TRABAJOS                                   */
/* ------------------------------------------------------------------ */

export function listSemillas() {
  const dir = path.join(replicaRoot(), SEMILLAS_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => n.endsWith('.zip')).map((n) => {
    const st = fs.statSync(path.join(dir, n));
    return { name: n, size: st.size, mtime: st.mtimeMs };
  }).sort((a, b) => b.mtime - a.mtime);
}
export function semillaPath(name) {
  const clean = String(name || '');
  if (!/^semilla-bytgon-[\w.\-]+\.zip$/.test(clean)) return null;
  return path.join(replicaRoot(), SEMILLAS_DIR, clean);
}
export function deleteSemilla(name) {
  const p = semillaPath(name);
  if (!p || !fs.existsSync(p)) return { ok: false, error: 'no encontrada' };
  fs.unlinkSync(p);
  return { ok: true };
}

/* trabajos en memoria (el empaquetado y la siembra tardan). v166: registro
 * GENÉRICO — lo usan las semillas y 🌱 Plantar (lib/plantar.js) con el mismo
 * sondeo ?action=status del lab. */
const _jobs = new Map();
export function getJob(id) { return _jobs.get(String(id)) || null; }
export function createJob(kind = 'semilla') {
  const id = 'j' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const job = { id, kind, state: 'running', startedAt: nowIso(), log: [], result: null, error: null };
  _jobs.set(id, job);
  if (_jobs.size > 30) { const first = _jobs.keys().next().value; _jobs.delete(first); }
  const log = (m) => { job.log.push(`[${new Date().toLocaleTimeString()}] ${m}`); if (job.log.length > 600) job.log.shift(); };
  const done = (result) => { job.state = 'done'; job.result = result; job.endedAt = nowIso(); };
  const fail = (error, result = null) => { job.state = 'error'; job.error = String(error?.message || error).slice(0, 400); if (result) job.result = result; job.endedAt = nowIso(); };
  return { id, job, log, done, fail };
}

/* v223 · 🔎 EL ESCÁNER — lo que va a viajar se mira TAL COMO VIAJA (ya saneado): un secreto para la construcción; el rastro de esta
 * instalación se informa. lib/sm-scan.js nunca devuelve el valor encontrado: archivo, línea, tipo y una huella corta. */
function scanTravel(SC, plan, onLog) {
  /* en un respaldo viajan también tus datos (y es para ti): se miran solo los archivos del sistema y de los grupos */
  const M = manifest();
  const entries = plan.preset === 'backup' ? plan.entries.filter((e) => { const c = M.classify(e.path).cat; return c === 'system' || c === 'optional'; }) : plan.entries;
  return SC.scanPlan({ entries, generated: plan.generated }, { root: replicaRoot(), onLog, ignore: new Set(SANITIZE_RULES.map((r) => r.find)),
    sanitize: (rel, text) => (plan.sanitize && SANITIZABLE_EXT.test(rel) ? sanitizeText(text).text : text) });
}
function scanPublic(SC, scan) {
  return { build: SC.SCAN_BUILD, files: scan.files, blocking: scan.blocking.length,
    secrets: scan.secrets.slice(0, 200).map((x) => ({ id: x.id, path: x.path, line: x.line, rule: x.rule, que: x.que, hint: x.hint, allowed: !!x.allowed })),
    trace: SC.traceSummary(scan.trace) };
}
/** Escanea un paquete ya construido (lo que hay DENTRO del zip es lo que saldría) */
async function scanZip(U, buf, onLog) {
  const SC = await import('./sm-scan.js');
  const map = new Map(); const entries = [];
  for (const e of U.readZipEntries(buf)) { if (e.isDir) continue; map.set(e.name, e); entries.push({ path: e.name, size: e.usize }); }
  const scan = SC.scanPlan({ entries, generated: [] }, { root: replicaRoot(), onLog, read: (rel) => U.zipEntryData(buf, map.get(rel)) });
  return { SC, scan };
}
const SECRETS_MSG = (n) => `construcción parada: ${n} posible${n === 1 ? '' : 's'} secreto${n === 1 ? '' : 's'} en lo que iba a viajar (míralos abajo; si alguno no lo es, márcalo y vuelve a construir)`;

export function startSeedJob(opts) {
  assertReplicaLocal('trabajo');
  const { id, job, log } = createJob('semilla');
  (async () => {
    try {
      log('📦 inventariando el árbol…');
      const inv = scanInventory();
      log(`inventario: ${inv.total} archivos`);
      const plan = buildPlan({ ...opts, _inventory: inv });
      log(`plan «${plan.preset}»: ${plan.entries.length} archivos + ${plan.generated.length} generados · ${(plan.bytes / 1048576).toFixed(1)} MB`);
      /* v223 · lo primero (tarda menos de un segundo): ¿va algún secreto en lo que viaja? */
      const SC = await import('./sm-scan.js');
      const scan = scanTravel(SC, plan, log);
      for (const l of SC.reportLines(scan)) log(l);
      if (scan.blocking.length && plan.preset === 'backup') log('⚠ es un respaldo para ti: se construye igualmente, pero guárdalo como guardarías una contraseña');
      else if (scan.blocking.length) { job.state = 'error'; job.error = SECRETS_MSG(scan.blocking.length); job.result = { scan: scanPublic(SC, scan) }; return; }
      log('🔬 verificando (node --check + imprescindibles)…');
      /* v223 · la misma verificación, sin bloquear el servidor: con verifyPlan() (síncrona) Bytgon entero dejaba de responder
         mientras se comprobaba el código de la semilla (más de un minuto) */
      const ver = await verifyPlanAsync(plan, log);
      if (!ver.ok) {
        job.state = 'error';
        job.error = 'verificación fallida: ' + (ver.missing.length ? 'faltan ' + ver.missing.join(', ') : '') + ver.failures.map((f) => ` ${f.path}`).join(',');
        job.result = { verify: ver };
        return;
      }
      let ensayo = null;
      if (opts.ensayo !== false) {
        log('🧪 ensayo de arranque (la semilla nace en una carpeta temporal)…');
        ensayo = await ensayoArranque(plan, log);
        if (!ensayo.ok) { job.state = 'error'; job.error = 'el ensayo de arranque falló'; job.result = { verify: ver, ensayo }; return; }
      }
      log('🗜 empaquetando el zip…');
      const pack = packReplica(plan, log);
      job.state = 'done';
      job.result = { verify: ver, ensayo, pack, scan: scanPublic(SC, scan), plan: { preset: plan.preset, groups: plan.groups, sanitize: plan.sanitize, licencia: plan.licencia, credit: plan.credit, files: plan.entries.length, bytes: plan.bytes, skipped: plan.skipped } };
    } catch (e) {
      job.state = 'error'; job.error = String(e?.message || e).slice(0, 400);
      log('✕ ' + job.error);
    }
  })();
  return { id };
}

/* ------------------------------------------------------------------ */
/* 10 · 🚀 RELEASE — actualizaciones para TODAS las semillas (v170)    */
/* ------------------------------------------------------------------ */
/* La central construye un zip de ACTUALIZACIÓN (sistema 🐲 saneado + los
 * grupos opcionales que marque el dueño; jamás secretos, datos vivos, peso
 * muerto ni «otros»), con VERSION-SEMILLA.json {version, built_at, files:[
 * {path, sha256, size}], notes} y el CHANGELOG del release; lo verifica
 * (node --check + imprescindibles), lo guarda en .bytgon-sync/releases/ y lo
 * publica por partes en el Bytgon Cloud (api.bytgon.com/api/cloud) con
 * BYTGON_CLOUD_PUBLISH_TOKEN del .env de la central. Cada semilla lo aplica
 * con lib/updater.js. La política de rutas es UNA (updater.updatePathVerdict).
 * Se importa lib/updater.js en diferido para no exigir un reinicio de la casa
 * al añadir estas funciones (la caché ESM del proceso vivo). */

export const RELEASES_DIR = '.bytgon-sync/releases';
const PUBLISHER_FILE = '.bytgon-sync/publisher.json';
const RELEASE_SKIP = new Set(['bytgon-api.json']);     // config por instalación: un update no la pisa
const sha256hex = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** versión de ESTE árbol: VERSION-SEMILLA.json.version → mayor CHANGELOG_vNNN → «167» */
export function detectVersion(root = replicaRoot()) {
  try { const v = JSON.parse(fs.readFileSync(path.join(root, 'VERSION-SEMILLA.json'), 'utf8')).version; if (/^\d{1,6}(\.\d{1,6}){0,3}$/.test(String(v))) return String(v); } catch {}
  let max = null;
  try { for (const n of fs.readdirSync(root)) { const m = /^CHANGELOG_v(\d+)/i.exec(n); if (m && (max === null || Number(m[1]) > Number(max))) max = m[1]; } } catch {}
  return max || '167';
}
/* v176 — la próxima release = máx(versión de ESTA central, última publicada + 1). Antes era siempre «actual + 1»: la central decía
   v174 y publicaba v175, y una segunda publicación sin cambios repetía el número. Ahora la central v176 publica v176; si ya está
   publicada, la siguiente. */
export function lastPublishedVersion() { let max = null; for (const p of (readPublisher().published || [])) { const v = String(p.version || ''); if (/^\d+/.test(v) && (max === null || parseInt(v, 10) > parseInt(max, 10))) max = v; } return max; }
export function nextReleaseVersion() { const cur = parseInt(detectVersion().split('.')[0], 10) || 0; const last = lastPublishedVersion(); const lastN = last ? parseInt(last, 10) : 0; return String(Math.max(cur, lastN + 1)); }
export function releaseFile(version) { return path.join(replicaRoot(), RELEASES_DIR, `bytgon-update-${version}.zip`); }
function releaseSidecar(version) { return path.join(replicaRoot(), RELEASES_DIR, `bytgon-update-${version}.json`); }
function readPublisher() { try { return JSON.parse(fs.readFileSync(path.join(replicaRoot(), PUBLISHER_FILE), 'utf8')) || {}; } catch { return {}; } }

export function listReleases() {
  const dir = path.join(replicaRoot(), RELEASES_DIR);
  if (!fs.existsSync(dir)) return [];
  const published = new Map((readPublisher().published || []).map((p) => [String(p.version), p]));
  return fs.readdirSync(dir).filter((n) => /^bytgon-update-[\d.]+\.zip$/.test(n)).map((n) => {
    const version = n.slice('bytgon-update-'.length, -4);
    const st = fs.statSync(path.join(dir, n));
    let side = {}; try { side = JSON.parse(fs.readFileSync(releaseSidecar(version), 'utf8')); } catch {}
    return { version, name: n, size: st.size, mtime: st.mtimeMs, sha256: side.sha256 || null, files: side.files || null, notes: side.notes || '', built_at: side.built_at || null, verify: side.verify || null, published: published.get(version) || null };
  }).sort((a, b) => b.mtime - a.mtime);
}
export function deleteRelease(version) {
  const v = String(version || ''); if (!/^\d{1,6}(\.\d{1,6}){0,3}$/.test(v)) return { ok: false, error: 'versión no válida' };
  const f = releaseFile(v); if (!fs.existsSync(f)) return { ok: false, error: 'no encontrado' };
  fs.unlinkSync(f); try { fs.unlinkSync(releaseSidecar(v)); } catch {}   /* (su lista de archivos, bytgon-update-<v>.files.json, se queda: v227) */
  return { ok: true };
}

/* ═══ v227 · Semilla Lab 2: qué lleva cada versión, qué cambia entre dos, y un borrador de notas ═══ */
export const LAB_BUILD = 227;
function releaseFilesSidecar(version) { return path.join(replicaRoot(), RELEASES_DIR, `bytgon-update-${version}.files.json`); }
/** La lista de archivos (ruta, sha256, tamaño) de una versión construida. Sale del VERSION-SEMILLA.json de dentro de su zip y se
 *  guarda al lado (bytgon-update-<v>.files.json) para no volver a leer el zip entero. null si esa versión no está aquí. */
export async function releaseFilesList(version) {
  const v = String(version || ''); if (!/^\d{1,6}(\.\d{1,6}){0,3}$/.test(v)) return null;
  const zipFile = releaseFile(v); const side = releaseFilesSidecar(v); const st = fs.existsSync(zipFile) ? fs.statSync(zipFile) : null;
  /* la lista guardada vale si es la de ESE zip… o si el zip ya se borró para liberar espacio (la lista se conserva a propósito) */
  try { const j = JSON.parse(fs.readFileSync(side, 'utf8')); if (j && Array.isArray(j.files) && (!st || j.zip_size === st.size)) return j.files; } catch {}
  if (!st) return null;
  const U = await import('./updater.js');
  let meta = null;
  try { const buf = fs.readFileSync(zipFile); const e = U.readZipEntries(buf).find((x) => x.name === 'VERSION-SEMILLA.json'); if (!e) return null; meta = JSON.parse(U.zipEntryData(buf, e).toString('utf8')); } catch { return null; }
  if (!meta || !Array.isArray(meta.files)) return null;
  const files = meta.files.map((f) => ({ path: String(f.path), sha256: String(f.sha256 || ''), size: Number(f.size) || 0 }));
  try { fs.writeFileSync(side, JSON.stringify({ version: v, zip_size: st.size, files })); } catch {}
  return files;
}
/** Qué cambia entre dos versiones construidas (por ruta y sha256). Sin `against`: la última PUBLICADA anterior a `version` que siga
 *  guardada en esta central. Las listas van ordenadas y recortadas a 600 (los recuentos, enteros). */
export async function releaseDiff(version, against = '') {
  const v = String(version || ''); const cur = await releaseFilesList(v);
  if (!cur) return { ok: false, code: 'no-release', error: 'esa versión no está construida en esta central' };
  const U = await import('./updater.js');
  let base = String(against || '');
  if (base && !/^\d{1,6}(\.\d{1,6}){0,3}$/.test(base)) return { ok: false, code: 'bad-version', error: 'versión de referencia no válida' };
  if (!base) {   /* la publicada más reciente anterior a esta de la que aún se sepa qué llevaba */
    const c = (readPublisher().published || []).map((p) => String(p.version || '')).filter((x) => /^\d{1,6}(\.\d{1,6}){0,3}$/.test(x) && U.compareVersions(x, v) < 0).sort((a, b) => U.compareVersions(b, a));
    for (const x of c.slice(0, 12)) { if (await releaseFilesList(x)) { base = x; break; } }
  }
  const bytes = cur.reduce((a, f) => a + f.size, 0);
  if (!base) return { ok: true, version: v, against: null, total: cur.length, bytes, same: 0, counts: { added: cur.length, changed: 0, removed: 0 }, bytes_changed: bytes, added: [], changed: [], removed: [], note: 'No hay ninguna versión publicada anterior guardada en esta central con la que comparar.' };
  const old = await releaseFilesList(base);
  if (!old) return { ok: false, code: 'no-base', error: 'la versión ' + base + ' ya no está guardada en esta central' };
  const m = new Map(old.map((f) => [f.path, f])); const added = [], changed = []; let same = 0;
  for (const f of cur) { const o = m.get(f.path); if (!o) added.push({ path: f.path, size: f.size }); else { if (o.sha256 !== f.sha256) changed.push({ path: f.path, size: f.size, was: o.size }); else same++; m.delete(f.path); } }
  const removed = [...m.values()].map((f) => ({ path: f.path, size: f.size }));
  const cap = (a) => a.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0)).slice(0, 600);
  return { ok: true, version: v, against: base, total: cur.length, bytes, same, counts: { added: added.length, changed: changed.length, removed: removed.length },
    bytes_changed: added.concat(changed).reduce((a, f) => a + f.size, 0), added: cap(added), changed: cap(changed), removed: cap(removed) };
}
/** Borra el zip de una versión de ESTA central conservando su lista de archivos (pesa poco y permite seguir comparando). */
export async function forgetRelease(version) { try { await releaseFilesList(version); } catch {} return deleteRelease(version); }
/** Borrador de notas para la próxima versión: los títulos de los CHANGELOG_vNNN posteriores a la última publicada. Solo lee la
 *  primera línea de título de cada uno; quien publica lo revisa y lo cambia. */
export function releaseNotesDraft() {
  const root = replicaRoot(); const last = lastPublishedVersion(); const lastN = last ? parseInt(last, 10) : 0; const items = [];
  try {
    for (const n of fs.readdirSync(root)) {
      const m = /^CHANGELOG_v(\d+)(?:\.(\d+))?[_.\-].*\.md$/i.exec(n); if (!m) continue; const num = Number(m[1]); if (!(num > lastN)) continue;
      let title = '';
      try { const fd = fs.openSync(path.join(root, n), 'r'); const b = Buffer.alloc(700); const k = fs.readSync(fd, b, 0, 700, 0); fs.closeSync(fd); title = (b.subarray(0, k).toString('utf8').split('\n').find((l) => /^#\s+\S/.test(l)) || '').replace(/^#\s+/, '').trim(); } catch {}
      /* «v226 · Pixel Lab 2» → «Pixel Lab 2»; «🐲 CHANGELOG v170 · …» → «…» */
      title = title.replace(/^[^\p{L}\p{N}]*(?:CHANGELOG\s+)?v\d+(?:\.\d+)*\s*[·:—-]\s*/iu, '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s*\(\d{1,2}[-\/ ][a-zñ]{3,10}[-\/ ]\d{4}\)\s*$/i, '').trim().slice(0, 160);
      items.push({ version: m[2] ? m[1] + '.' + m[2] : m[1], n: num + (m[2] ? Number('0.' + m[2]) : 0), title, file: n });
    }
  } catch {}
  items.sort((a, b) => a.n - b.n);
  /* una central que nunca ha publicado tendría aquí TODOS sus changelogs: se queda con los de su versión actual; y nunca más de 40 */
  const top = items.length ? Math.floor(items[items.length - 1].n) : 0; const pick = (last ? items : items.filter((x) => Math.floor(x.n) === top)).slice(-40);
  const out = pick.map(({ n, ...x }) => x);
  return { ok: true, since: last || null, items: out, text: out.filter((x) => x.title).map((x) => '· ' + x.title).join('\n') };
}

export async function releaseInfo() {
  const U = await import('./updater.js');
  const M = manifest();
  const groupsMeta = {};
  for (const [id, g] of Object.entries(M.GROUPS)) groupsMeta[id] = { emoji: g.emoji, label: g.label, desc: g.desc, def: g.def };
  return {
    cloud_url: U.cloudUrl(), publish_token_set: !!String(process.env.BYTGON_CLOUD_PUBLISH_TOKEN || '').trim(),
    publisher: U.isPublisher(), current_version: detectVersion(), next_version: nextReleaseVersion(), last_published: lastPublishedVersion(),
    releases: listReleases(), published: readPublisher().published || [], groupsMeta, lab_build: LAB_BUILD,
  };
}

/** verifyPlan sin bloquear el bucle de eventos (node --check en paralelo, 4 a la
 *  vez): la casa sigue respondiendo mientras se construye un release. Misma
 *  salida que verifyPlan. */
export async function verifyPlanAsync(plan, onLog = () => {}) {
  assertReplicaLocal('verificar');
  const ROOT = replicaRoot();
  const have = new Set(plan.entries.map((e) => e.path).concat(plan.generated.map((g) => g.path)));
  const missing = REQUIRED_MIN.filter((p) => !have.has(p));
  const jsFiles = plan.entries.filter((e) => /\.(js|mjs|cjs)$/i.test(e.path) && !/\.min\.js$/i.test(e.path));
  const failures = [];
  let checked = 0, skippedNoJs = 0, i = 0;
  const tmp = plan.sanitize ? fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-')) : null;
  const worker = async () => {
    while (i < jsFiles.length) {
      const e = jsFiles[i++];
      let target = path.join(ROOT, e.path);
      try {
        const raw0 = fs.readFileSync(target, 'utf8');
        if (/^\s*(\/\/[^\n]*\n)*\s*package\s+[a-z][\w.]*\s*;/.test(raw0)) { skippedNoJs++; continue; }
        if (e.action === 'sanitize') { target = path.join(tmp, e.path.split('/').join('__')); fs.writeFileSync(target, sanitizeText(raw0).text); }
        const r = await new Promise((res) => {
          const ch = spawn(process.execPath, ['--check', target], { stdio: ['ignore', 'ignore', 'pipe'] });
          let err = ''; ch.stderr.on('data', (d) => { err += d; });
          const t = setTimeout(() => { try { ch.kill('SIGKILL'); } catch {} }, 30000);
          ch.on('close', (code) => { clearTimeout(t); res({ code, err }); });
          ch.on('error', (x) => { clearTimeout(t); res({ code: 1, err: String(x?.message || x) }); });
        });
        checked++;
        if (r.code !== 0) failures.push({ path: e.path, error: String(r.err || '').split('\n').slice(0, 3).join(' ').slice(0, 300) });
      } catch (err) { failures.push({ path: e.path, error: String(err?.message || err).slice(0, 200) }); }
      if (checked % 50 === 0) onLog(`node --check … ${checked}/${jsFiles.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, os.cpus().length)) }, worker));
  try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  const ok = failures.length === 0 && missing.length === 0;
  onLog(`verificación: ${checked} js comprobados${skippedNoJs ? ` (+${skippedNoJs} .js que no son JS, saltados)` : ''} · ${failures.length} fallos · ${missing.length} imprescindibles ausentes`);
  return { ok, checked, skippedNoJs, failures, missing };
}

/** Construye y verifica el zip de actualización. Devuelve {ok, version, size, sha256, files, filesList, verify…} */
export async function buildRelease({ version = '', notes = '', groups = {} } = {}, onLog = () => {}) {
  assertReplicaLocal('release');
  const U = await import('./updater.js');
  const ROOT = replicaRoot();
  const M = manifest();
  const v = U.parseVersion(version) || nextReleaseVersion();
  onLog(`🚀 release v${v}: inventariando el árbol…`);
  const inv = scanInventory();
  const g = {};
  for (const [id, meta] of Object.entries(M.GROUPS)) g[id] = (groups && typeof groups[id] === 'boolean') ? groups[id] : !!meta.def.clean;
  const plan = buildPlan({ preset: 'clean', sanitize: true, groups: g, _inventory: inv });
  plan.entries = plan.entries.filter((e) => !RELEASE_SKIP.has(e.path) && U.updatePathVerdict(e.path, M).ok);
  plan.generated = [];
  const bytes = plan.entries.reduce((a, e) => a + e.size, 0);
  onLog(`plan: ${plan.entries.length} archivos (${(bytes / 1048576).toFixed(1)} MB) · grupos: ${Object.entries(g).filter(([, on]) => on).map(([k]) => k).join(', ') || 'ninguno (solo sistema 🐲)'}`);
  /* v223 · lo primero (tarda menos de un segundo): el escáner. Con un secreto dentro, no se construye */
  const SC = await import('./sm-scan.js');
  const scan = scanTravel(SC, plan, onLog);
  for (const l of SC.reportLines(scan)) onLog(l);
  if (scan.blocking.length) return { ok: false, version: v, scan: scanPublic(SC, scan), error: SECRETS_MSG(scan.blocking.length) };
  onLog('🔬 verificando (node --check + imprescindibles)…');
  const verify = await verifyPlanAsync(plan, onLog);
  if (!verify.ok) {
    return { ok: false, version: v, verify, error: 'verificación fallida: ' + (verify.missing.length ? 'faltan ' + verify.missing.join(', ') + ' ' : '') + verify.failures.map((f) => f.path + ' → ' + f.error).slice(0, 5).join(' · ') };
  }
  onLog('🗜 empaquetando (sha256 por archivo)…');
  const outFile = releaseFile(v);
  try { fs.unlinkSync(outFile); } catch {}
  const zip = createZipWriter(outFile);
  const files = []; let sanFiles = 0, done = 0;
  for (const e of plan.entries) {
    if (e.size > MAX_FILE_BYTES) { onLog(`⚠ omitido (>300MB): ${e.path}`); continue; }
    let buf = fs.readFileSync(path.join(ROOT, e.path));
    if (e.action === 'sanitize') { const { text, hits } = sanitizeText(buf.toString('utf8')); if (hits.length) { buf = Buffer.from(text, 'utf8'); sanFiles++; } }
    zip.add(e.path, buf);
    files.push({ path: e.path, sha256: sha256hex(buf), size: buf.length });
    if (++done % 200 === 0) onLog(`empaquetando… ${done}/${plan.entries.length}`);
  }
  const clRe = new RegExp('^CHANGELOG_v' + v.split('.').join('\\.') + '[_.\\-]', 'i');
  let changelog = null;
  if (!files.some((f) => clRe.test(f.path))) {
    changelog = `CHANGELOG_v${v}_ACTUALIZACION.md`;
    const md = `# 🐲 CHANGELOG v${v} · actualización publicada desde la central (${nowIso().slice(0, 10)})\n\n${String(notes || '').trim() || '(sin notas)'}\n\n---\n\n${files.length} archivos · construido con 🥚 Semilla Lab → 🚀 Lanzar update.\n`;
    const b = Buffer.from(md, 'utf8');
    zip.add(changelog, b); files.push({ path: changelog, sha256: sha256hex(b), size: b.length });
  }
  const meta = { release: 1, version: v, built_at: nowIso(), notes: String(notes || '').slice(0, 20000), from_version: detectVersion(), groups: g, manifest: M.version, files };
  /* v254 · E-4 · firmar: la central firma el paquete (VERSION-SEMILLA.json entero, con la lista de archivos y su sha256) si tiene la
     clave privada (.bytgon-sync/firma/clave.json). Las instalaciones que confían en esa clave no instalan nada que no la lleve. */
  try { const F = await import('./sg-firma.js'); const f = F.firmar(meta); if (f) { meta.firma = f; onLog('🔏 firmada con la clave de Bytgon ' + f.kid); } else onLog('⚠ sin firmar: esta instalación no tiene la clave privada de Bytgon (.bytgon-sync/firma/clave.json)'); }
  catch (e) { onLog('⚠ sin firmar: ' + String((e && e.message) || e).slice(0, 160)); }
  zip.add('VERSION-SEMILLA.json', Buffer.from(JSON.stringify(meta, null, 2), 'utf8'));
  const res = zip.close();
  const sha256 = sha256hex(fs.readFileSync(outFile));
  const side = { version: v, name: path.basename(outFile), size: res.bytes, sha256, built_at: meta.built_at, notes: meta.notes, files: files.length, groups: g, verify: { ok: verify.ok, checked: verify.checked, skippedNoJs: verify.skippedNoJs }, sanFiles, changelog,
    scan: { build: SC.SCAN_BUILD, files: scan.files, secrets: 0, allowed: scan.secrets.length, trace: SC.traceSummary(scan.trace) }, retired_skipped: plan.skipped.retired || 0 };
  side.firma = meta.firma ? meta.firma.kid : null;   /* v254 · E-4 · ficha */
  fs.writeFileSync(releaseSidecar(v), JSON.stringify(side, null, 2));
  try { fs.writeFileSync(releaseFilesSidecar(v), JSON.stringify({ version: v, zip_size: fs.statSync(outFile).size, files })); } catch { /* v227: sin esa lista, las diferencias se leen del zip */ }
  onLog(`🚀 release listo: ${side.name} · ${files.length} archivos · ${(res.bytes / 1048576).toFixed(1)} MB · sha256 ${sha256.slice(0, 12)}…`);
  return { ok: true, ...side, file: RELEASES_DIR + '/' + side.name, filesList: files, skipped: plan.skipped };
}

/** Sube el zip por partes (≤2 MB en base64) y publica (contraseña opcional). */
export async function publishRelease({ version, password = '', notes } = {}, onLog = () => {}) {
  assertReplicaLocal('publicar');
  const U = await import('./updater.js');
  const token = String(process.env.BYTGON_CLOUD_PUBLISH_TOKEN || '').trim();
  if (!token) { const e = new Error('falta BYTGON_CLOUD_PUBLISH_TOKEN en el .env de la central (la misma clave que tiene el Bytgon Cloud); ponla y reinicia el servicio'); e.code = 'no-token'; e.status = 400; throw e; }
  const v = U.parseVersion(version);
  if (!v) { const e = new Error('versión no válida'); e.status = 400; throw e; }
  const file = releaseFile(v);
  if (!fs.existsSync(file)) { const e = new Error(`no existe el release v${v}: constrúyelo primero`); e.status = 404; throw e; }
  let side = {}; try { side = JSON.parse(fs.readFileSync(releaseSidecar(v), 'utf8')); } catch {}
  const buf = fs.readFileSync(file);
  /* v254 · E-4 · publicar: con claves de confianza en esta central, un paquete sin firma válida no se publica (todas las instalaciones
     que ya tienen la clave lo rechazarían). Sin claves, como siempre. */
  try {
    const F = await import('./sg-firma.js');
    if (F.claves().length && !/^(no|off|0|false)$/i.test(String(process.env.BYTGON_UPDATE_FIRMA || '').trim())) {
      const ve = U.readZipEntries(buf).find((x) => x.name === 'VERSION-SEMILLA.json'); let m = null; try { m = ve ? JSON.parse(U.zipEntryData(buf, ve).toString('utf8')) : null; } catch { m = null; }
      const vf = m ? F.verificar(m) : { ok: false, error: 'no trae VERSION-SEMILLA.json' };
      if (!vf.ok) { const e = new Error('no se publica: ' + vf.error + ' — vuelve a construir la actualización en esta central (que la firma sola)'); e.code = 'sin-firma'; e.status = 400; throw e; }
      onLog('🔏 firma de Bytgon comprobada (' + vf.kid + ')');
    }
  } catch (e) { if (e && e.code === 'sin-firma') throw e; }
  { /* v223 · lo que se publica llega a todas las instalaciones: se escanea el paquete tal cual, lo construyera quien lo construyera */
    const { SC, scan } = await scanZip(U, buf, onLog);
    for (const l of SC.reportLines(scan)) onLog(l);
    if (scan.blocking.length) { const e = new Error('no se publica: ' + SECRETS_MSG(scan.blocking.length).replace('construcción parada: ', '') + ' — vuelve a construir la actualización'); e.code = 'secretos'; e.status = 400; e.scan = scanPublic(SC, scan); throw e; }
  }
  const sha256 = sha256hex(buf);
  const PART = 1536 * 1024;
  const parts = Math.max(1, Math.ceil(buf.length / PART));
  const upload_id = crypto.randomUUID();
  onLog(`☁ subiendo v${v} (${(buf.length / 1048576).toFixed(1)} MB) en ${parts} partes a ${U.cloudUrl()}…`);
  for (let i = 0; i < parts; i++) {
    const chunk = buf.subarray(i * PART, Math.min(buf.length, (i + 1) * PART));
    let last = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const r = await U.cloudCall('updates-upload-part', { method: 'POST', timeoutMs: 120000, body: { publish_token: token, upload_id, part: i + 1, parts, data_b64: chunk.toString('base64') } })
        .catch((e) => ({ ok: false, error: e.message, code: e.code }));
      if (r.ok) { last = null; break; }
      last = r; onLog(`⚠ parte ${i + 1}/${parts}: ${r.error || r.code} · reintento ${attempt}/3`);
      await new Promise((res) => setTimeout(res, 1500 * attempt));
    }
    if (last) { const e = new Error(`subida fallida en la parte ${i + 1}/${parts}: ${last.error || last.code}`); e.code = last.code || 'upload'; throw e; }
    if ((i + 1) % 5 === 0 || i + 1 === parts) onLog(`  ${i + 1}/${parts} partes ✓`);
  }
  const body = { publish_token: token, upload_id, version: v, notes: String(notes ?? side.notes ?? '').slice(0, 20000), sha256, size: buf.length, files: side.files || null, built_at: side.built_at || null };
  if (password) body.password = String(password);
  const r = await U.cloudCall('updates-publish', { method: 'POST', timeoutMs: 120000, body });
  if (!r.ok) { const e = new Error('el cloud no publicó: ' + (r.error || r.code)); e.code = r.code || 'publish'; throw e; }
  /* esta instalación es la CENTRAL publicadora: jamás se auto-actualiza */
  const pub = readPublisher();
  pub.publisher = true; pub.since = pub.since || nowIso();
  pub.published = [...(pub.published || []).filter((p) => String(p.version) !== v), { version: v, at: nowIso(), size: buf.length, sha256, requires_password: !!password }].slice(-100);
  fs.mkdirSync(path.join(replicaRoot(), '.bytgon-sync'), { recursive: true });
  fs.writeFileSync(path.join(replicaRoot(), PUBLISHER_FILE), JSON.stringify(pub, null, 2));
  onLog(`✅ v${v} publicada para todas las semillas${password ? ' (con contraseña)' : ''}`);
  return { ok: true, version: v, size: buf.length, sha256, parts, requires_password: !!password, cloud: { version: r.version || v }, notified: r.notified || null };
}

/** Instalaciones registradas + reclamaciones (para 📡 Instalaciones) */
export async function cloudInstallations({ version = '' } = {}) {
  const U = await import('./updater.js');
  const token = String(process.env.BYTGON_CLOUD_PUBLISH_TOKEN || '').trim();
  if (!token) return { ok: false, code: 'no-token', error: 'falta BYTGON_CLOUD_PUBLISH_TOKEN en el .env de la central', seeds: [], claims: [] };
  const safe = (p) => p.catch((e) => ({ ok: false, error: String(e?.message || e), code: e?.code || 'error' }));
  const [s, c] = await Promise.all([
    safe(U.cloudCall('seeds-list', { query: { publish_token: token } })),
    safe(U.cloudCall('updates-claims', { query: { publish_token: token, version: version || undefined } })),
  ]);
  const seeds = s.ok ? (s.seeds || s.list || s.items || []) : [];
  const claims = c.ok ? (c.claims || c.list || c.items || []) : [];
  const errors = [];
  if (!s.ok) errors.push('seeds-list: ' + (s.error || s.code));
  if (!c.ok) errors.push('updates-claims: ' + (c.error || c.code));
  let self_seed_id = ''; try { const bc = await import('./bytgon-cloud.js'); self_seed_id = String(bc.readCloudState().seed_id || ''); } catch {}
  return { ok: s.ok || c.ok, seeds, claims, attempts: c.ok ? (c.attempts || []) : [], self_seed_id, errors, cloud_url: U.cloudUrl() };
}

export function startReleaseJob(opts = {}) {
  assertReplicaLocal('release');
  const { id, log, done, fail } = createJob('release');
  buildRelease(opts, log).then((r) => (r.ok ? done(r) : fail(r.error || 'el release falló', r))).catch((e) => { log('✕ ' + (e?.message || e)); fail(e); });
  return { id };
}
export function startPublishJob(opts = {}) {
  assertReplicaLocal('publicar');
  const { id, log, done, fail } = createJob('publish');
  publishRelease(opts, log).then((r) => done(r)).catch((e) => { log('✕ ' + (e?.message || e)); fail(e, e && e.scan ? { scan: e.scan } : null); });
  return { id };
}
