// server.js
// Bytgon — Servidor HTTP unificado para VPS (no se usa en Vercel)
// =====================================================================
// En VPS:
//   1. Lee .env local e inyecta sólo valores reales en process.env.
//   2. Bloquea el arranque hasta reparar/importar variables desde Vercel.
//      - encrypted: se desencriptan por endpoint individual.
//      - sensitive: se importan con api/vps-env-export.js si ya está
//        desplegado en Vercel; si no, se informa exactamente qué falta.
//   3. Sirve estáticos y enruta /api/* a handlers compatibles con Vercel.
// =====================================================================

import http from 'node:http';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isVercel } from './lib/vps-detect.js';
import { noteRequestHost, autoRepairFromNginx } from './lib/domain-auto.js';
/* v272 · direcciones conocidas (lib/dr-hosts.js). Se carga aparte: si la pieza faltara o fallara al cargar, el servidor arranca y
   atiende igual que antes. */
let guardaDirecciones = null;
import('./lib/dr-hosts.js').then((m) => { guardaDirecciones = m.guarda; globalThis.__bytgonDirecciones = m.DR_BUILD; }).catch((e) => console.warn('[direcciones] la guarda no ha cargado:', e && e.message));
/* v254 · A-8 · carga: el tope del cuerpo de cada petición a /api/ (lib/sg-body.js). Si el módulo faltara, el servidor arranca igual
   y lo dice: mejor sin tope que sin servidor. */
let bodyGuard254 = () => false;
try { ({ bodyGuard: bodyGuard254 } = await import('./lib/sg-body.js')); } catch (e) { console.warn('[bytgon] ⚠ sin tope de cuerpos en /api (lib/sg-body.js):', (e && e.message) || e); }
import {
  hasUsableEnvValue,
  pullAllFromVercel,
  readLocalDotenv,
  syncMissingFromRemote,
} from './lib/env-cascade.js';

if (isVercel()) {
  console.log('[bytgon] running on Vercel — server.js is a no-op here');
  process.exit(0);
}

// La raíz del proyecto es SIEMPRE la carpeta donde vive este server.js
// (jamás process.cwd(): si el WorkingDirectory del servicio systemd no
// coincide, la auto-reparación buscaría los vhosts en la carpeta
// equivocada y "no haría nada").
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT || '4000', 10);
/* v252 · EN QUÉ DIRECCIÓN ESCUCHA. Sin BYTGON_HOST, como siempre: en todas (así entra nginx y entra tu red). Con
   BYTGON_HOST=127.0.0.1 (lo escribe el instalador de un ordenador personal) Bytgon solo se abre desde ese mismo equipo: nadie de
   la red —la wifi de una cafetería, por ejemplo— llega siquiera a su puerta. Vale una dirección IP o «localhost»; cualquier otra
   cosa se ignora (y se dice) para que un valor mal escrito no deje el servidor sin arrancar. Se lee al ir a escuchar, cuando el
   .env ya está cargado. */
function listenHost() {
  const raw = String(process.env.BYTGON_HOST || '').trim(); if (!raw) return '';
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|[0-9a-f:]*:[0-9a-f:]*)$/i.test(raw)) return raw;
  console.warn('[bytgon] BYTGON_HOST no es una dirección válida: se ignora y se escucha en todas, como siempre.');
  return '';
}
export const BYTGON_FIX_VERSION = '46.5';
process.env.BYTGON_FIX_VERSION = BYTGON_FIX_VERSION;
process.env.BYTGON_PROJECT_ROOT = ROOT;
const API_DIR = path.join(ROOT, 'api');

/* v168 · «Bytgon API Router» (api.bytgon.com) es un servicio externo: aquí solo vive su
   INTEGRACIÓN como proveedor de IA (api/admin-providers.js · admin.html · api/admin-ai.js). */

function injectLocalEnv() {
  const localEnv = readLocalDotenv();
  for (const [k, v] of Object.entries(localEnv)) {
    // No inyectar sobres cifrados de Vercel guardados por pulls antiguos.
    if (!hasUsableEnvValue(v)) continue;
    if (process.env[k] === undefined || process.env[k] === '') process.env[k] = v;
  }
}

injectLocalEnv();

// v48 — Bytgon Desktop: modo local OPCIONAL. Es un no-op total salvo que el
// shell de escritorio (u operador) arranque con BYTGON_LOCAL_MODE=1. En ese
// caso rellena env que falten, acepta sesión local y (sin GitHub real)
// emula el almacén sobre el disco. En Vercel/VPS normal no cambia NADA.
if (process.env.BYTGON_LOCAL_MODE === '1') {
  try {
    const { installLocalMode } = await import('./lib/desktop-local.js');
    installLocalMode(ROOT);
  } catch (e) {
    console.warn('[bytgon] modo local no disponible:', e?.message || e);
  }
}

/* v154.2 — 🏠 PASE DE CASA A PRUEBA DE RESTART. En un nodo HÍBRIDO (Firebase
   real + Pase de Casa) BYTGON_LOCAL_MODE no está a '1', así que el runtime
   local sólo se instalaba «en caliente» en la primera petición a /api/owner.
   Tras un `systemctl restart`, la página ya tenía su token cacheado y no
   volvía a llamar a /api/owner enseguida → durante una ventana el servidor
   NO tenía la clave local fusionada ni local@bytgon en ADMIN_EMAILS, y el
   pase daba "unknown kid" y luego "not admin": se caían la Terminal, el
   avatar (incluido Avatar Lab, que tiene su propio verificador) y el guardado
   de conversaciones. Instalándolo AQUÍ, al arrancar, si ya hay dueño
   registrado, no hay ninguna ventana: todo acepta el pase desde el primer
   instante. Idempotente y sólo en VPS/Desktop (nunca en Vercel). */
if (process.env.BYTGON_LOCAL_MODE !== '1' && !isVercel()) {
  try {
    const { loadOwners, isClaimed } = await import('./lib/owner-store.js');
    if (isClaimed(loadOwners(ROOT))) {
      const { ensureLocalRuntime } = await import('./lib/desktop-local.js');
      ensureLocalRuntime(ROOT);
      console.log('[bytgon] 🏠 Pase de Casa: runtime local instalado al arrancar (sin ventana tras restart)');
    }
  } catch (e) {
    console.warn('[bytgon] pre-instalación del Pase de Casa falló:', e?.message || e);
  }
}

/* v66 — 🔌 Conexiones: interruptores GitHub/Vercel del usuario + MODO
   AUTÓNOMO (los guardados de estado van a la central sin commits calientes)
   + sincronización programada + supervisor del Launch Lab. No-op si falla. */
try {
  const { installConnections } = await import('./lib/connections.js');
  installConnections(ROOT);
} catch (e) {
  console.warn('[bytgon] conexiones v66 no disponibles:', e?.message || e);
}

const ADMIN_CORE = ['FIREBASE_PROJECT_ID', 'ADMIN_EMAILS', 'GITHUB_TOKEN', 'GITHUB_REPO'];
function adminCoreMissing() {
  return ADMIN_CORE.filter((k) => !hasUsableEnvValue(process.env[k]));
}

async function bootstrapEnv() {
  /* v66 — Conexiones: si el usuario APAGÓ Vercel, el VPS arranca solo con su
     .env local y jamás intenta importar env desde Vercel (funciona perfecto
     aunque la cuenta Vercel esté cancelada). */
  let vercelOff = false, githubOff = false;
  try { const c = (await import('./lib/connections.js')).connectionsConfig(); vercelOff = c?.vercel?.enabled === false; githubOff = c?.github?.enabled === false; } catch {}
  if (vercelOff) console.log('[bytgon] 🔌 Vercel APAGADO — arrancando 100% con el .env local de este servidor.');
  const hasVercelCreds = !vercelOff && hasUsableEnvValue(process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN)
    && hasUsableEnvValue(process.env.VERCEL_PROJECT_ID);

  if (hasVercelCreds) {
    const r = await pullAllFromVercel();
    if (r.ok) {
      console.log(`[bytgon] env from Vercel: +${r.added} new, ${r.replaced || 0} repaired, ${r.kept} kept, ${r.total} total`);
      if (r.decrypted) console.log(`[bytgon] env decrypted from Vercel individual API: ${r.decrypted}`);
      if (r.sensitive_unresolved?.length) {
        console.warn(`[bytgon] Vercel sensitive envs not exportable by REST: ${r.sensitive_unresolved.join(', ')}`);
        console.warn('[bytgon] Deploy api/vps-env-export.js on Vercel once, then restart VPS or POST /api/admin-resync.');
      }
      if (r.warning) console.warn('[bytgon] env warning:', r.warning);
    } else {
      console.warn('[bytgon] Vercel pull failed:', r.error || 'unknown');
      console.warn('[bytgon] Revisa VERCEL_TOKEN/VERCEL_API_TOKEN, VERCEL_PROJECT_ID y VERCEL_TEAM_ID si aplica.');
    }
  } else if (vercelOff && githubOff) {
    /* v205 · lo local prevalece: con los dos apagados el arranque no consulta NADA fuera (antes se traía las variables de
       Vercel aunque el interruptor estuviera en OFF, y el servidor no abría el puerto hasta que esa llamada terminaba) */
    console.log('[bytgon] 🔌 GitHub APAGADO — arranque sin llamadas externas.');
  } else {
    if (!vercelOff) console.warn('[bytgon] Vercel credentials missing in .env — using old GitHub fallback.');
    const r = await syncMissingFromRemote([
      'FIREBASE_PROJECT_ID', 'ADMIN_EMAILS', 'GITHUB_TOKEN', 'GITHUB_REPO',
      'OPENAI_API_KEY', 'GEMINI_API_KEY', 'ANTHROPIC_API_KEY',
      'GITHUB_WEBHOOK_SECRET', 'ADMIN_TOKEN', 'CRON_SECRET',
    ], { vercel: !vercelOff, github: !githubOff });
    console.log('[bytgon] env cascade sync:', r);
  }

  const requiredForAdmin = ['FIREBASE_PROJECT_ID', 'ADMIN_EMAILS', 'GITHUB_TOKEN', 'GITHUB_REPO'];
  const missingAdmin = requiredForAdmin.filter((k) => !hasUsableEnvValue(process.env[k]));
  if (missingAdmin.length) {
    console.warn(`[bytgon] admin still missing env vars: ${missingAdmin.join(', ')}`);
    console.warn('[bytgon] If they are Vercel type=sensitive, REST cannot reveal them. Use the included Vercel runtime bridge or add them once to VPS .env.');
  }
}

const handlerCache = new Map();
async function loadHandler(name) {
  /* v214 · los archivos `api/_*.js` son módulos auxiliares y versiones «legacy» que otras rutas importan: no son rutas públicas.
     Tampoco lo es nada cuyo nombre no sea letras, cifras, guiones o puntos. */
  if (!name || name.startsWith('_') || name.startsWith('.') || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name)) return null;
  if (handlerCache.has(name)) return handlerCache.get(name);
  const file = path.join(API_DIR, `${name}.js`);
  if (!fs.existsSync(file)) return null;
  const mod = await import(`${pathToFileURL(file).href}?t=${fs.statSync(file).mtimeMs}`);
  const handler = mod.default || mod.handler;
  handlerCache.set(name, handler);
  return handler;
}

const GZ_EXT = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json', '.md', '.txt', '.map']); const GZ_CACHE = new Map(); /* v183 */
const MIME = {
  '.md': 'text/plain; charset=utf-8', '.txt': 'text/plain; charset=utf-8', /* v183: la documentación se LEE en el navegador (antes se descargaba como octet-stream) */
  '.html': 'text/html; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', /* v201 */ '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
  /* v197 · estudios: wasm (vtracer), fuentes del pack, modelos ONNX */
  '.wasm': 'application/wasm', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.onnx': 'application/octet-stream',
};

function safeJoin(base, target) {
  /* v214 · `startsWith(base)` a secas daba por buena una carpeta HERMANA cuyo nombre empieza igual (…/bytgon-router, …/bytgon-ai):
     ahora la ruta tiene que ser la raíz o colgar de ella. */
  const root = path.resolve(base);
  const p = path.normalize(path.join(root, target));
  if (p !== root && !p.startsWith(root + path.sep)) return null;
  return p;
}

function attachVercelCompat(req, res, parsed) {
  const query = Object.fromEntries(new URLSearchParams(parsed.query || ''));
  req.query = query;
  req.cookies = req.cookies || {};
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(o));
    return res;
  };
  res.send = (body) => {
    if (typeof body === 'object' && body !== null && !Buffer.isBuffer(body)) return res.json(body);
    res.end(body);
    return res;
  };
}

// CORS central para TODO /api/*: permite que el admin/setup servidos desde
// otro origen (dominio nuevo aún sin proxy, respaldo de api-base.js, la
// extensión Companion…) puedan llamar al API sin tocar cada handler.
// Los handlers que ya ponen sus propias cabeceras simplemente las
// sobreescriben con el mismo valor (setHeader reemplaza, no duplica).
/* v225 · ¿LLEGA POR EL BUCLE LOCAL PERO NO ES «DE CASA»?
   En un Bytgon instalado en un ordenador, una petición que llega por 127.0.0.1 sin cabeceras de proxy cuenta como «el dueño»
   (así entra el panel sin contraseña). Pero el navegador de esa máquina también manda por 127.0.0.1 lo que le pida CUALQUIER web
   abierta en él: una página ajena podía pedir /api/desktop-session y leer la sesión del dueño (la API responde a cualquier origen).
   El navegador dice de dónde viene cada petición —Origin y Sec-Fetch-Site, que una página no puede falsear—: si no viene de este
   mismo Bytgon, o si pregunta por un nombre que no es el del bucle local (un nombre de fuera que apunta aquí, un proxy que no se
   anuncia), NO es una petición de casa. Las herramientas del propio equipo (consola, escritorio, tareas) no mandan esas cabeceras
   y siguen igual. */
function notReallyLocal(req) {
  const h = req.headers || {};
  if (h['x-forwarded-for'] || h['x-real-ip']) return false;                                   /* ya la marcó un proxy: no es local */
  const ra = String((req.socket && req.socket.remoteAddress) || '');
  if (!/^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra)) return false;       /* solo interesa lo que llega por el bucle local */
  const LOOP = /^(localhost|127\.0\.0\.1|\[::1\])$/i;
  if (!LOOP.test(String(h.host || '').replace(/:\d+$/, ''))) return true;                       /* pregunta por OTRO nombre */
  const origin = h.origin;
  if (origin != null && origin !== '') {
    if (origin === 'null') return true;                                                       /* un marco aislado, un archivo… */
    try {
      const o = new URL(String(origin));
      if (o.host === String(h.host || '')) return false;
      const port = o.port || (o.protocol === 'https:' ? '443' : '80');
      return !(LOOP.test(o.hostname) && port === String(req.socket.localPort));               /* este mismo Bytgon, por otro de sus nombres */
    } catch { return true; }
  }
  const sfs = String(h['sec-fetch-site'] || '').toLowerCase();
  return !!sfs && sfs !== 'same-origin' && sfs !== 'none';
}

function applyApiCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',
    'authorization,content-type,x-setup-token,x-admin-token,x-bytgon-companion,x-bytgon-source,x-no-piggyback,x-base-key,x-base-project,x-bytgon-device');
  res.setHeader('Access-Control-Max-Age', '86400');
}

// Seguridad: rutas que JAMÁS deben servirse como estático.
// Antes, GET /.env devolvía el .env con todas las claves, y
// /.skills/mcp_tokens/*.json devolvía tokens OAuth. Bloqueado.
/* ═══ v214 · CIERRE DE ESTÁTICOS ═══
   Hasta la v213 se entregaba a cualquiera todo archivo de la carpeta del proyecto que no estuviera en esta lista de vetos. Desde
   fuera se podían leer los documentos internos de la raíz (notas de trabajo, traspasos), guiones de `skills/` (uno llevaba una clave
   antigua), `ops/`, copias viejas del agente (`main.js`), compilaciones de escritorio… y los JSON de la carpeta del avatar (logros en
   texto libre). Además de lo que ya se vetaba, ahora:
   · de la RAÍZ solo salen páginas (.html), imágenes, iconos, hojas de estilo, tipos de letra y medios; los service workers (`*sw.js`);
     el puente local (`bytgon-bridge.*`); `bytgon-api(.local).json`, `manifest.json` y `*.webmanifest`; `robots/ads/llms/security.txt`;
     `sitemap*.xml`; y la documentación del producto que abren los menús (README*, BYTGON_MAPA_MAESTRO, BYTGON_ESQUEMA_v*,
     BYTGON_GUIA_*, THIRD_PARTY_LICENSES). Ningún otro .md, .txt, .json, .js ni archivo de configuración.
   · no se sirve ninguna carpeta interna (skills, docs, ops, temp, hotfix, patch, prompts, guiones, ideas, mejoras, borrador, etc, opt,
     bin, compilaciones y fuentes de escritorio/móvil, motor de vídeo opcional, node_modules…).
   · en ninguna carpeta se sirven guiones ni volcados (.py .sh .ps1 .bat .cmd .sql .log .bak).
   · de `memory/avatars?/` solo imágenes y vídeo (el arte del dragón): sus JSON salen únicamente por su API, con sesión.
   Lo que una página necesita de verdad (assets/, models/, fonts/, icons/, images/, music/, 3d/, downloads/…) sigue igual. */
const STATIC_ROOT_DOC_OK = /^(readme[\w.-]*|bytgon_mapa_maestro|bytgon_esquema_v[\w.-]+|bytgon_guia_[\w-]+|third_party_licenses)\.md$/;
const STATIC_ROOT_TXT_OK = /^(robots|ads|app-ads|llms|llms-full|humans|security)\.txt$/;
const STATIC_ROOT_JSON_OK = /^(bytgon-api(\.local)?|manifest)\.json$/;
const STATIC_ROOT_JS_OK = /^(bytgon-bridge\.(js|cjs)|[\w.-]*sw\.js)$/;
const STATIC_ROOT_MISC_OK = /^(sitemap[\w.-]*\.xml|browserconfig\.xml)$/;
const STATIC_BRIDGE_LAUNCHER = /^\/bytgon-bridge\.(bat|command)$/;
const STATIC_INTERNAL_DIRS = /^\/(skills|docs|ops|temp|hotfix|patch|prompts|guiones|ideas|mejoras|borrador|etc|opt|bin|mobile|builds|builds-ios|ios-builds|android-builds|android-template|extension|desktop|desktop-3d|desktop-build|remotion|remotion-engine|remotion-test|remotion-dragon-v1|unity-ar-build|chrome-shots|fidelity-music|node_modules)(\/|$)/;
const STATIC_AVATAR_MEDIA = /^\/memory\/avatars?\/.+\.(png|jpe?g|webp|gif|avif|svg|mp4|webm|mov|m4v)$/;
/* v254 · F-9 · estudios: las carpetas de datos de los estudios (music/, images/, 3d/) se servían enteras: cualquiera, sin sesión, leía
   el índice de la biblioteca de música (/music/library.json: renders, stems y subidas con su nombre), los proyectos, los ajustes y las
   marcas, y se bajaba los huevos de Génesis (los modelos que entrena el dueño, 36 MB cada uno). Ahora de esas carpetas solo salen por
   su dirección los MEDIOS (imágenes, audio, vídeo, fuentes, modelos 3D: los que el editor pinta y suena sin cabeceras); sus índices,
   proyectos y ajustes, solo por la API de cada estudio, con sesión; y los huevos, solo por la suya (/api/genesis-store). */
const STATIC_STUDIO_DATA = /^\/(music|images|3d)\//;
const STATIC_STUDIO_MEDIA = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|wav|mp3|ogg|oga|opus|m4a|aac|flac|mid|midi|sfz|mp4|webm|mov|m4v|glb|gltf|bin|ktx2|hdr|woff2?|ttf|otf)$/;
/* ═══ v237 · LA RUTA QUE SE COMPRUEBA ES LA QUE SE LEE ═══
   Las reglas de abajo miran cómo EMPIEZA la dirección («/data/», «/memory/», «/lib/»…), pero el archivo se abría después de que
   `path.join` juntara las barras: con una barra de más (`//data/…`) o con la barra codificada (`/%2Fdata/…`) ninguna regla
   coincidía y el archivo se entregaba igual, sin sesión. Desde fuera se podía leer casi todo lo privado de la instalación
   (credenciales guardadas en `data/`, la memoria, las conversaciones, los documentos internos de la raíz).
   Ahora: · solo se atiende como archivo una dirección CANÓNICA (sin `//`, sin `.` ni `..`, sin `\`, sin barras ni nulos
            codificados): todo lo demás es un 404;
          · las reglas se aplican, además, a la ruta REAL del archivo si un enlace del propio árbol lleva a otra parte de él;
          · solo se entregan archivos normales (un zócalo, una tubería o un dispositivo no lo son);
          · el código de `api/` no es un archivo público (a `/api/*` de verdad lo atiende su rama, antes de llegar aquí). */
function isCanonicalStatic(raw, decoded) {
  const d = String(decoded || '');
  if (d.charAt(0) !== '/' || d.includes('\0') || d.includes('\\')) return false;
  if (/%2f|%5c|%00/i.test(String(raw || ''))) return false;
  return path.posix.normalize(d) === d;
}
const ROOT_REAL = (() => { try { return fs.realpathSync(ROOT); } catch { return path.resolve(ROOT); } })();
function servableReal(file) {
  try {
    const real = fs.realpathSync(file);
    if (real === file) return true;
    if (real.startsWith(ROOT_REAL + path.sep)) return !isForbiddenStatic('/' + path.relative(ROOT_REAL, real).split(path.sep).join('/'));
    return true;   // un enlace que sale de la instalación lo puso su dueño: se sirve como siempre
  } catch { return false; }
}
function isForbiddenStatic(pathname) {
  const p = pathname.toLowerCase();
  if (p === '/api' || p.startsWith('/api/')) return true;   // v237
  if (p.startsWith('/.well-known/acme-challenge/')) return false; // Let's Encrypt
  if (/(^|\/)\./.test(p)) return true;                    // dotfiles y dotdirs (.env, .git, .skills, .github…)
  if (/\.(env|pem|key|sqlite|db)(\.|$)/.test(p)) return true;
  if (p === '/server.js' || p.startsWith('/lib/') || p.startsWith('/scripts/')) return true;
  /* v163 · 🧡 Bytgon Base: los datos de los usuarios finales (users.json,
     documentos, storage) viven en data/base/ y SOLO se sirven por su API
     con reglas (api/base.js). Jamás como estáticos. */
  if (p.startsWith('/data/base/')) return true;
  /* v170 · privacidad: las carpetas de DATOS del usuario (conversaciones, memoria,
     uso, temporales, investigación, releases, copias) JAMÁS se sirven como estáticos.
     Solo por sus APIs autenticadas (conv-sync, admin-memory, admin-repo, asset…).
     Excepción: el arte del dragón en memory/avatars/ y memory/avatar/ (v214: solo imágenes y vídeo). */
  if (/^\/(history|data|tmp|research|updates|_backups|research)\//.test(p)) return true;
  if (p.startsWith('/memory/') && !STATIC_AVATAR_MEDIA.test(p)) return true;
  if (p === '/history' || p === '/memory' || p === '/data') return true;
  /* v214 */
  if (STATIC_INTERNAL_DIRS.test(p) && !/^\/remotion-test\/[^/]+\.(mp4|webm)$/.test(p)) return true;   // (los tres vídeos de muestra que usa dragon-player.html siguen saliendo)
  if (p.startsWith('/downloads/docs/')) return true;       // notas internas guardadas junto a las descargas
  if (STATIC_STUDIO_DATA.test(p) && !STATIC_STUDIO_MEDIA.test(p)) return true;   /* v254 · F-9 · regla: índices, proyectos y ajustes de los estudios */
  if (p === '/models/bytgon-genesis/eggs' || p.startsWith('/models/bytgon-genesis/eggs/')) return true;   /* v254 · F-9: los huevos de Génesis */
  if ((/\.(py|sh|ps1|bat|cmd|command|sql|log)$/.test(p) || /\.bak(\.|$)/.test(p)) && !STATIC_BRIDGE_LAUNCHER.test(p)) return true;
  const root = /^\/([^/]+)$/.exec(p);
  if (root) {
    const f = root[1]; const ext = (/\.([a-z0-9]+)$/.exec(f) || [])[1] || '';
    if (ext === 'md') return !STATIC_ROOT_DOC_OK.test(f);
    if (ext === 'txt') return !STATIC_ROOT_TXT_OK.test(f);
    if (ext === 'json') return !STATIC_ROOT_JSON_OK.test(f);
    if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return !STATIC_ROOT_JS_OK.test(f);
    if (/^(xml|yml|yaml|toml|ts|tsx|jsx|java|map|diff|patch|lock)$/.test(ext)) return !STATIC_ROOT_MISC_OK.test(f);
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = url.parse(req.url || '/');
    /* v237 · una dirección mal codificada es un 400 (antes, un 500 con el texto del error) */
    let pathname; try { pathname = decodeURIComponent(parsed.pathname || '/'); } catch { res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('bad request'); }

    // v172 — dominios por INTENCIÓN: la cabecera Host solo se OBSERVA (para sugerirla en
    // Setup → 🌐). Nunca crea vhosts ni pide certificados: eso solo lo hace el dueño
    // (Setup / scripts/bytgon-domain.sh / instalador). Ver lib/domain-auto.js.
    noteRequestHost(req, PORT);

    /* v225 · lo que llega por el bucle local desde OTRA web del navegador (o preguntando por un nombre de fuera) se marca como
       llegado de fuera: ninguna comprobación de «petición local» lo dará por bueno (ver notReallyLocal) */
    try { if (notReallyLocal(req)) { req.headers['x-forwarded-for'] = 'otra-web-del-navegador'; req.headers['x-bytgon-not-local'] = '1'; } else if (req.headers['x-bytgon-not-local']) delete req.headers['x-bytgon-not-local']; } catch {}

    /* v272 · a un nombre de internet que esta casa no conoce no se le sirven las páginas ni la entrada (421). Las IP, los nombres de
       la propia red, /assets/ y el resto de /api/ siguen igual. Ante cualquier duda o fallo, la guarda deja pasar. */
    if (guardaDirecciones && guardaDirecciones(req, res, pathname)) return;

    if (pathname.startsWith('/api/')) {
      applyApiCors(req, res);
      if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
      const name = pathname.slice(5).replace(/\/+$|^\/+/, '').split('/')[0];
      /* v254 · A-8 · tope: varias rutas leían el cuerpo entero antes de saber quién llamaba, y sin límite: unas pocas peticiones anónimas
         de 200 MB agotaban la memoria. Ahora cada ruta tiene su tope (lib/sg-body.js) y una petición que se pasa recibe un 413 sin
         que la ruta llegue a leer nada. */
      if (bodyGuard254(req, res, name)) return;
      const h = await loadHandler(name);
      if (!h) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({ ok: false, error: 'api not found', route: name }));
      }
      attachVercelCompat(req, res, parsed);
      /* v209 · `return h(...)` sin `await` dejaba fuera de este try cualquier fallo asíncrono de un manejador: la promesa rechazada
         quedaba sin dueño y Node cerraba el proceso entero. Así cayó el servicio el 8-nov y el 14-nov-2026 con una petición anónima a
         /api/contact (un manejador de estilo «edge» que aquí no puede funcionar). Con `await`, el fallo acaba en el catch de abajo:
         un 500 para esa petición y el servidor sigue en pie. */
      const out = await h(req, res);
      /* v209 · un manejador de estilo «edge» devuelve un Response en vez de escribir en `res`: se entrega tal cual. Antes la petición se
         quedaba colgada para siempre (un zócalo abierto por cada visita anónima a /api/contact o /api/domain). */
      if (out && typeof out === 'object' && typeof out.status === 'number' && typeof out.arrayBuffer === 'function' && !res.headersSent && !res.writableEnded) {
        res.statusCode = out.status; try { out.headers.forEach((v, k) => { try { res.setHeader(k, v); } catch {} }); } catch {}
        res.end(Buffer.from(await out.arrayBuffer()));
      }
      return;
    }

    if (!isCanonicalStatic(parsed.pathname || '/', pathname) || isForbiddenStatic(pathname)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('not found'); }   /* v237 */

    // Instalador: si faltan claves de admin, envía a /setup.html en vez de un 500.
    if ((pathname === '/admin' || pathname === '/admin.html') && adminCoreMissing().length) {
      res.writeHead(302, { Location: '/setup.html' });
      return res.end();
    }

    /* v216 · /admin (sin .html) caía en la web pública: ahora lleva al panel, conservando los parámetros. /home e /inicio, al Inicio. */
    if (pathname === '/admin') { res.writeHead(302, { Location: '/admin.html' + (parsed.search || ''), 'Cache-Control': 'no-store' }); return res.end(); }
    if (pathname === '/home' || pathname === '/inicio') { res.writeHead(302, { Location: '/home.html', 'Cache-Control': 'no-store' }); return res.end(); }

    let rel = pathname === '/' ? '/index.html' : pathname;
    let file = safeJoin(ROOT, rel);
    /* v237 · solo archivos normales; y si un enlace del árbol lleva a una zona privada de la propia instalación, tampoco */
    let st237 = null; try { st237 = file ? fs.statSync(file) : null; } catch {}
    if (st237 && st237.isFile() && !servableReal(file)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end('not found'); }
    if (!file || !st237 || !st237.isFile()) {
      /* ═══ v148 · FIN DE LOS ARCHIVOS FANTASMA ═══
         Antes, CUALQUIER archivo que faltara (un .svg, un .png, un .js…)
         recibía index.html ENTERO (84 KB) con estado 200. Una página con 100
         iconos que no estaban en el VPS se comía ~10 MB de basura y tardaba
         una eternidad en abrir, mientras el servidor parecía sano. Ahora un
         recurso con extensión que no existe responde 404 al instante (rápido
         y honesto); el fallback a index.html se conserva SOLO para rutas de
         navegación sin extensión (comportamiento SPA de siempre). */
      const looksLikeFile = /\.[a-z0-9]{2,5}$/i.test(pathname);
      if (looksLikeFile) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end('not found');
      }
      file = path.join(ROOT, 'index.html');
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
    }
    res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
    /* v197 · módulos ESM de los estudios (imports internos sin ?v=): revalidar siempre con Last-Modified → 304 cuando no cambian */
    if (/^\/assets\/(image-studio|studio-kit|video-studio|music-studio|gestoria|tasklab|memoria)\//.test(pathname)) {
      try {
        const stm = fs.statSync(file); const lm = stm.mtime.toUTCString();
        res.setHeader('Cache-Control', 'no-cache'); res.setHeader('Last-Modified', lm);
        const ims = req.headers['if-modified-since'];
        if (ims && new Date(ims).getTime() >= Math.floor(stm.mtimeMs / 1000) * 1000) { res.writeHead(304); return res.end(); }
      } catch {}
    }
    /* ═══ v96 ⚡ CACHÉ DE ESTÁTICOS (zona quirúrgica) ═══
       /assets/* viaja con cache-busters ?v=NN por toda la casa → caché
       larga segura (las visitas repetidas no re-descargan ni un byte);
       los .html siempre frescos (no-cache revalida con el disco). */
    try {
      const ext = path.extname(file).toLowerCase();
      if (/^\/assets\/(image-studio|studio-kit|video-studio|music-studio|gestoria|tasklab|memoria)\//.test(pathname)) { /* v197: ya lleva no-cache */ }
      else if (pathname.startsWith('/assets/') || ['.js','.css','.png','.jpg','.jpeg','.webp','.svg','.gif','.ico','.woff','.woff2','.mp3','.mp4','.glb'].includes(ext)) {
        res.setHeader('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=604800, stale-while-revalidate=86400' : 'public, max-age=3600');
      } else if (ext === '.html') {
        res.setHeader('Cache-Control', 'no-cache');
        /* v216 · el panel y el Inicio se REVALIDAN: antes se bajaban enteros en cada entrada (el panel son 267 KB comprimidos) aunque no
           hubieran cambiado. Solo estas dos páginas, que son del dueño: a las webs públicas nginx les inyecta fragmentos (Blog,
           Analytics) y un 304 dejaría al visitante con el fragmento antiguo. */
        if ((pathname === '/admin.html' || pathname === '/home.html') && req.method === 'GET') {
          const stH = fs.statSync(file); res.setHeader('Last-Modified', stH.mtime.toUTCString());
          const imsH = req.headers['if-modified-since'];
          if (imsH && new Date(imsH).getTime() >= Math.floor(stH.mtimeMs / 1000) * 1000) { res.writeHead(304); return res.end(); }
        }
      }
    } catch {}
    /* ═══ v183 ⚡ COMPRESIÓN de estáticos de texto (html/js/css/svg/json/md/txt): gzip con caché en memoria por archivo+mtime.
       nginx solo comprime text/html; el admin (824 KB), la hoja de iconos (117 KB) y los módulos (850 KB) viajan ahora
       a ~¼ de su tamaño. Content-Encoding lo respeta nginx tal cual; sin gzip en Accept-Encoding, se sirve como siempre. */
    try {
      const ext = path.extname(file).toLowerCase();
      if (GZ_EXT.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) && req.method === 'GET') {
        const st = fs.statSync(file);
        if (st.size >= 1024 && st.size <= 12 * 1024 * 1024) {
          const key = file + ':' + st.mtimeMs + ':' + st.size;
          let buf = GZ_CACHE.get(key);
          if (!buf) { buf = zlib.gzipSync(fs.readFileSync(file), { level: 6 }); if (GZ_CACHE.size > 160) GZ_CACHE.clear(); GZ_CACHE.set(key, buf); }
          res.setHeader('Content-Encoding', 'gzip'); res.setHeader('Vary', 'Accept-Encoding'); res.setHeader('Content-Length', buf.length);
          return res.end(buf);
        }
      }
    } catch {}
    /* v237 · el flujo tiene quien escuche sus errores: antes, un archivo que no se podía abrir (un zócalo, un permiso) cerraba el
       proceso entero con una sola petición anónima */
    const rs237 = fs.createReadStream(file);
    rs237.on('error', (e) => {
      console.warn('[bytgon] no se pudo servir', pathname, '·', (e && e.code) || e);
      try { if (!res.headersSent) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.end('not found'); } else res.destroy(); } catch {}
    });
    res.on('close', () => { try { rs237.destroy(); } catch {} });
    rs237.pipe(res);
  } catch (e) {
    console.error('[bytgon] request error:', e);
    /* v209 · si la respuesta ya terminó no se escribe más (escribir tras el final emite un error sin oyente = otra caída), y si la
       cabecera aún no salió el error va como JSON para /api/* (el panel lo sabe leer) y como texto para lo demás. */
    if (res.writableEnded || res.destroyed) return;
    try {
      if (!res.headersSent) {
        res.statusCode = 500;
        if (String(req.url || '').startsWith('/api/')) { res.setHeader('Content-Type', 'application/json; charset=utf-8'); return res.end(JSON.stringify({ ok: false, error: String(e?.message || e).slice(0, 500) })); }
      }
      res.end(String(e?.message || e));
    } catch {}
  }
});

/* ═══ v237 · UN FALLO SUELTO NO CIERRA EL SERVIDOR ═══
   No había nadie escuchando los fallos que se escapan de una petición (un flujo que no abre, una promesa rechazada en un
   manejador): Node cerraba el proceso, y con él los turnos en marcha y el freno de contraseñas. Ahora se anotan y el servidor
   sigue. Dos excepciones: mientras arranca (si no llega a escuchar, mejor que systemd lo intente otra vez) y una racha de
   fallos (más de 40 en un minuto = algo está roto de verdad: se reinicia). */
let LISTENING_237 = false; const FAULTS_237 = [];
function fault237(kind, e) {
  const now = Date.now(); FAULTS_237.push(now); while (FAULTS_237.length && now - FAULTS_237[0] > 60000) FAULTS_237.shift();
  try { console.error(`[bytgon] ${kind} (el servidor sigue en pie):`, (e && e.stack) || e); } catch {}
  if (!LISTENING_237) process.exit(1);
  if (FAULTS_237.length > 40) { try { console.error('[bytgon] demasiados fallos seguidos: se reinicia el proceso'); } catch {} process.exit(1); }
}
process.on('uncaughtException', (e) => fault237('excepción sin capturar', e));
process.on('unhandledRejection', (e) => fault237('promesa rechazada sin dueño', e));
server.on('error', (e) => { try { console.error('[bytgon] el servidor no puede escuchar:', (e && e.message) || e); } catch {} process.exit(1); });

bootstrapEnv()
  .catch((e) => console.warn('[bytgon] bootstrapEnv error:', e?.message || e))
  .finally(() => {
    const HOST = listenHost();   /* v252 · BYTGON_HOST */
    server.listen(...(HOST ? [PORT, HOST] : [PORT]), () => {
      LISTENING_237 = true;   /* v237 */
      const uid = typeof process.getuid === 'function' ? process.getuid() : 'n/a';
      console.log(`[bytgon] v${BYTGON_FIX_VERSION} listening on http://127.0.0.1:${PORT} · root=${ROOT} · cwd=${process.cwd()} · uid=${uid}` + (HOST ? ` · solo en ${HOST} (BYTGON_HOST)` : ''));
      /* v201 · Bytgon Gestoría: el planificador de avisos (vencimientos, resúmenes, novedades legales) arranca con el servidor */
      import('./lib/ge-scheduler.js').then((m) => m.start({ origin: () => process.env.BYTGON_PUBLIC_URL || ('http://127.0.0.1:' + PORT) })).catch((e) => console.warn('[gestoria] planificador no arrancó:', e && e.message));
      /* v202 · Task Lab 2: el planificador RESIDENTE de tareas arranca con el servidor (y systemd lo mantiene). Ya no depende de que
         haya una pestaña del panel abierta dando «latidos»: despierta solo a la hora exacta de cada tarea y retoma lo que un reinicio
         dejó a medias. El agente se llama por 127.0.0.1:PORT, nunca por el dominio público. */
      process.env.PORT = String(PORT);
      import('./lib/tl-engine.js').then((m) => { globalThis.__bytgonTaskLabBoot = true; m.start(); }).catch((e) => console.warn('[tasklab] el planificador no arrancó:', e && e.message));
      /* v205 · Memoria 2: el motor de memoria arranca con el servidor. Su índice vive en un hilo aparte (worker): ni el arranque ni
         las consultas esperan por él, y nunca bloquea al resto del panel. Sin red: todo es disco local. */
      import('./lib/mm-engine.js').then((m) => { globalThis.__bytgonMemoryBoot = true; m.default.start(); console.log('[memoria] motor en marcha (v' + m.ENGINE_BUILD + ') · datos en ' + ROOT + '/memory'); }).catch((e) => console.warn('[memoria] el motor no arrancó:', e && e.message));
      /* v223 · Guardar aparte: unos minutos después de un arranque sano, lo que el manifiesto marca como RETIRADO y sigue en esta
         instalación tal como se repartió se mueve a .archivo/ (nada se borra; lo que el dueño cambió, no se toca). Nunca en la
         central que publica, y se apaga con BYTGON_RETIRADOS_OFF=1. */
      import('./lib/retirados.js').then((m) => m.arrancar({ root: ROOT })).catch((e) => console.warn('[retirados] no arrancó:', e && e.message));
      // Auto-reparación de dominios: escanea la config real de Nginx,
      // desactiva vhosts estáticos rotos que capturan dominios sin proxy
      // /api (la causa del "devolvió HTML en vez de JSON"), aprovisiona
      // los vhosts correctos con HTTPS, endurece los que sirven el
      // proyecto y añade HTTPS autofirmado a la IP (default 443).
      // Reintentos al arrancar por si Nginx tarda; luego cada 10 min.
      for (const ms of [2500, 30000, 120000]) {
        setTimeout(() => { try { autoRepairFromNginx(PORT, ROOT); } catch {} }, ms);
      }
      const t = setInterval(() => { try { autoRepairFromNginx(PORT, ROOT); } catch {} }, 10 * 60 * 1000);
      if (typeof t.unref === 'function') t.unref();
    });
  });
