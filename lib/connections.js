// lib/connections.js — v66 «Conexiones + Modo Autónomo de la central»
// ============================================================================
// La ÚNICA fuente de verdad sobre qué servicios externos usa Bytgon y CUÁNDO.
// El usuario decide desde el panel (🔌 Conexiones en files-lab / deploy-lab):
//
//   · GitHub:  enabled (interruptor maestro) + mode:
//        'central' (POR DEFECTO) → GitHub "en caliente" SOLO si la central es
//                    GitHub. Si la central es el VPS/Desktop, los guardados
//                    rutinarios (conversaciones, memoria, scheduler, estudios,
//                    media generada…) viven en el ÁRBOL DE LA CENTRAL y GitHub
//                    pasa a ser un ESPEJO que se sincroniza solo cuando el
//                    usuario quiere (⬆/⬇ manual) o cuando lo programe.
//        'auto'   → como siempre: cada guardado también commitea a GitHub.
//        'manual' → nunca en caliente, aunque la central sea GitHub no-VPS.
//     + auto_push_every_h / auto_pull_every_h (0 = apagado): sincronización
//       programada de la central ↔ GitHub, sin intervención.
//   · Vercel:  enabled (interruptor maestro). En OFF: admin-vercel responde
//     que está desactivado, el panel lo oculta, el agente no lo usa, y el
//     arranque del VPS no intenta importar env desde Vercel. Todo sigue
//     funcionando aunque el usuario cancele su cuenta Vercel.
//
// EL MODO AUTÓNOMO (la magia): cuando GitHub NO está "en caliente" y este
// proceso corre en el VPS/Desktop, se instala un interceptor de fetch que
// redirige llamadas a api.github.com del repo real al emulador GitHub-sobre-
// disco que ya usa el Desktop (lib/desktop-local.js):
//   · ESPEJO (enabled, no hot): SOLO las RUTAS DE ESTADO (history/, memory/,
//     data/, .skills/, estudios, media generada…) por la API de contents.
//   · OFF total (enabled=false): TODO el repo se emula sobre la central,
//     como el modo local del Desktop — nada toca GitHub jamás.
// Resultado: conv-sync, memoria, cerebro, scheduler, custom tools, ledger de
// uso y estudios siguen funcionando EXACTAMENTE igual, pero el estado vive en
// la central y NO se generan commits (ni builds de Vercel) por cada acción.
// Cero cambios en los códigos de esos sistemas.
//
// Las operaciones EXPLÍCITAS siguen yendo a GitHub real: Files Lab (commits
// multi-archivo via Git Data API), sync_primary push/pull (envueltos en
// runWithRealGithub), files_vps (git nativo), Actions, tarballs, código.
//
// Config en memory/connections.json (runtime, NO se sincroniza como código):
//   { github: { enabled, mode, auto_push_every_h, auto_pull_every_h },
//     vercel: { enabled }, updatedAt }
// Estado del auto-sync en .bytgon-sync/auto-sync.json (últimos resultados).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isVps, isServerless, envLabel } from './vps-detect.js';
import { resolvePrimary, thisNode, legacyNodeAndPrimary } from './bytgon-sync.js';

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function configFile() { return path.join(ROOT(), 'memory', 'connections.json'); }
function autoStateFile() { return path.join(ROOT(), '.bytgon-sync', 'auto-sync.json'); }

/* v205 · «LO LOCAL PREVALECE». En un servidor u ordenador (todo lo que no sea serverless) GitHub y Vercel están APAGADOS
   por defecto: el árbol en disco es el almacén, nada sale del equipo y nada genera commits ni builds hasta que el usuario
   encienda el interruptor en 🔌 Conexiones. En serverless (Vercel) no hay disco propio y GitHub sigue siendo el almacén.
   Las instalaciones ANTERIORES con credenciales reales que nunca tocaron Conexiones conservan exactamente lo que hacían:
   la migración de arranque (seedConnectionsFile) lo deja escrito, visible y reversible. */
const LEGACY_DEFAULTS = {
  github: { enabled: true, mode: 'central', auto_push_every_h: 0, auto_pull_every_h: 0 },
  vercel: { enabled: true },
};
const LOCAL_FIRST = {
  github: { enabled: false, mode: 'manual', auto_push_every_h: 0, auto_pull_every_h: 0 },
  vercel: { enabled: false },
};
const defaults = () => (isServerless() ? LEGACY_DEFAULTS : LOCAL_FIRST);

/* --------------------------------- config --------------------------------- */

function readJson(f, fb = null) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } }
function writeJsonAtomic(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2));
  fs.renameSync(tmp, f);
}

/** Config cruda con defaults (lectura síncrona y barata; cache 5s). */
let _cfgCache = { at: 0, cfg: null };
export function connectionsConfig() {
  const now = Date.now();
  if (_cfgCache.cfg && now - _cfgCache.at < 5000) return _cfgCache.cfg;
  const raw = readJson(configFile(), null) || {};
  const DEFAULTS = defaults();
  const cfg = {
    github: { ...DEFAULTS.github, ...(raw.github || {}) },
    vercel: { ...DEFAULTS.vercel, ...(raw.vercel || {}) },
    updatedAt: raw.updatedAt || null,
    ...(raw.seededBy ? { seededBy: raw.seededBy } : {}),
  };
  if (!['central', 'auto', 'manual'].includes(cfg.github.mode)) cfg.github.mode = 'central';
  cfg.github.auto_push_every_h = clampH(cfg.github.auto_push_every_h);
  cfg.github.auto_pull_every_h = clampH(cfg.github.auto_pull_every_h);
  _cfgCache = { at: now, cfg };
  return cfg;
}
function clampH(v) { const n = Number(v) || 0; return Math.max(0, Math.min(168, Math.round(n * 100) / 100)); }

export function saveConnections(patch = {}) {
  const cur = connectionsConfig();
  const next = {
    github: { ...cur.github, ...(patch.github || {}) },
    vercel: { ...cur.vercel, ...(patch.vercel || {}) },
    updatedAt: new Date().toISOString(),
  };
  /* v205 — encendido solo si se pide de forma explícita (antes cualquier guardado parcial los dejaba en «encendido») */
  const on = (v) => v === true || v === 1 || v === 'true' || v === '1';
  next.github.enabled = on(next.github.enabled);
  next.vercel.enabled = on(next.vercel.enabled);
  if (!['central', 'auto', 'manual'].includes(next.github.mode)) next.github.mode = 'central';
  next.github.auto_push_every_h = clampH(next.github.auto_push_every_h);
  next.github.auto_pull_every_h = clampH(next.github.auto_pull_every_h);
  writeJsonAtomic(configFile(), next);
  _cfgCache = { at: 0, cfg: null };
  return next;
}

/* ------------------------------- efectivo -------------------------------- */

export function githubConfigured() {
  const repo = process.env.GITHUB_REPO || '';
  const token = process.env.GITHUB_TOKEN || '';
  return !!(repo && token && repo !== 'local/bytgon' && token !== 'bytgon-local');
}
export function vercelConfigured() {
  return !!((process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN) && process.env.VERCEL_PROJECT_ID);
}

/** Foto completa: qué hay conectado, qué está permitido y qué está "en caliente". */
export function effectiveConnections() {
  const cfg = connectionsConfig();
  let central = 'github', node = 'github';
  try { node = thisNode(); central = resolvePrimary().primary || 'github'; } catch {}
  const ghConf = githubConfigured();
  const ghEnabled = ghConf && cfg.github.enabled !== false;
  // "hot" = los guardados rutinarios TAMBIÉN commitean a GitHub al instante.
  let hot;
  if (!ghEnabled) hot = false;
  else if (isServerless()) hot = true;              // serverless no tiene árbol local: sin GitHub no habría dónde guardar
  else if (cfg.github.mode === 'auto') hot = true;
  else if (cfg.github.mode === 'manual') hot = false;
  else hot = central === 'github';                  // mode 'central' (default): obedece a la central
  const autonomous = !isServerless() && ghConf && !hot; // interceptor de estado activo
  return {
    env: envLabel(), node, central,
    github: {
      configured: ghConf, enabled: cfg.github.enabled !== false, mode: cfg.github.mode, hot,
      auto_push_every_h: cfg.github.auto_push_every_h, auto_pull_every_h: cfg.github.auto_pull_every_h,
    },
    vercel: { configured: vercelConfigured(), enabled: cfg.vercel.enabled !== false },
    autonomous,
  };
}

/* --------------------- ventana de GitHub REAL (sync) ---------------------- */
// Las operaciones EXPLÍCITAS de espejo (sync_primary push/pull, sincronización
// programada, commits de código) se envuelven aquí: dentro de la ventana el
// interceptor NO redirige nada y todo va contra el GitHub real.

const _realALS = new AsyncLocalStorage();
export function runWithRealGithub(fn) { return _realALS.run(true, fn); }
export function inRealGithubWindow() { return _realALS.getStore() === true; }

/* ----------------------- rutas de ESTADO (runtime) ------------------------ */
// Espejo del §6 del MAPA MAESTRO («datos runtime; NO código fuente») + media
// generada por los estudios. Solo estas rutas se redirigen a la central en
// Modo Autónomo; el código fuente y las acciones explícitas van a GitHub real.

export const STATE_PREFIXES = [
  'history/', 'memory/', 'data/', '.skills/', '.files-lab/', 'tmp/', 'research/',
  '3d/', 'music/', 'image-studio/', 'video/',
  'assets/3d/', 'assets/generated/', 'assets/music/', 'assets/video/',
  'assets/avatars/', 'assets/testimonials/',
  'skills/aprendidas/', 'models/bytgon-genesis/eggs/',
];
export function isStatePath(rel) {
  const p = String(rel || '').replace(/^\/+/, '');
  return STATE_PREFIXES.some((x) => p === x.slice(0, -1) || p.startsWith(x));
}

/* --------------------- interceptor (Modo Autónomo) ------------------------ */

let _installed = false;
let _emulator = null; // (url, init) => Response — perezoso, del desktop-local

async function loadEmulator() {
  if (_emulator) return _emulator;
  const mod = await import('./desktop-local.js');
  if (typeof mod.localGithubEmulator !== 'function') throw new Error('desktop-local sin localGithubEmulator (v66)');
  _emulator = (url, init) => mod.localGithubEmulator(url, init, ROOT());
  return _emulator;
}

/** ¿Esta llamada a api.github.com debe redirigirse a la central?
 *  · Modo ESPEJO (enabled pero no hot): solo la API de contents (o commits
 *    con ?path=) sobre RUTAS DE ESTADO — el código y las acciones explícitas
 *    siguen yendo al GitHub real.
 *  · GitHub OFF total (hardOff): TODO el repo se emula sobre la central,
 *    exactamente como el modo local del Desktop — nada toca GitHub. */
function shouldRedirect(url, hardOff) {
  const repo = process.env.GITHUB_REPO || '';
  if (!repo || repo === 'local/bytgon') return false;
  const m = /^\/repos\/([^/]+)\/([^/]+)(\/|$)/.exec(url.pathname);
  if (!m) return false;
  if (`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}` !== repo) return false;
  if (hardOff) return true;
  const rest = url.pathname.replace(m[0], '').replace(/^\/+/, '');
  if (rest.startsWith('contents/')) {
    const rel = decodeURIComponent(rest.slice('contents/'.length));
    return isStatePath(rel);
  }
  if (rest === 'commits' || rest === 'commits/') {
    const p = url.searchParams.get('path') || '';
    return !!p && isStatePath(p);
  }
  return false;
}

/** v205 — PRIMER ARRANQUE con «lo local prevalece»: si memory/connections.json no existe, se escribe UNA vez.
 *  · Sin credenciales reales de GitHub ni de Vercel (semilla recién plantada, modo local): todo apagado. Si más adelante el
 *    usuario añade un token, sigue apagado hasta que lo encienda él.
 *  · Con credenciales reales (instalación anterior que nunca abrió Conexiones): se conserva lo que hacía. Si GitHub era su
 *    almacén en caliente queda como «auto» —su historial vive allí— y la central sigue siendo la que era.
 *  Nunca toca un archivo que ya exista. No se ejecuta en serverless. */
export function seedConnectionsFile() {
  try {
    if (isServerless() || fs.existsSync(configFile())) return null;
    const gh = githubConfigured(), vc = vercelConfigured(); const at = new Date().toISOString(); let cfg;
    if (!gh && !vc) cfg = { github: { ...LOCAL_FIRST.github }, vercel: { ...LOCAL_FIRST.vercel }, updatedAt: null, seededBy: 'v205-local-first', seededAt: at };
    else {
      const legacy = legacyNodeAndPrimary(); const wasHot = gh && legacy.primary === 'github';
      cfg = { github: { enabled: gh, mode: wasHot ? 'auto' : 'central', auto_push_every_h: 0, auto_pull_every_h: 0 }, vercel: { enabled: vc }, updatedAt: null, seededBy: 'v205-legacy', seededAt: at, legacy: { node: legacy.node, primary: legacy.primary, via: legacy.via } };
      /* la central era GitHub y este nodo no: se deja escrito para que la protección del principal siga igual */
      if (wasHot && legacy.node !== 'github' && legacy.via !== 'user') { const pf = path.join(ROOT(), 'memory', 'primary.json'); if (!fs.existsSync(pf)) writeJsonAtomic(pf, { primary: 'github', selectedBy: 'legacy', updatedAt: at, askedAt: null }); }
    }
    writeJsonAtomic(configFile(), cfg); _cfgCache = { at: 0, cfg: null };
    try { console.log(`[bytgon] 🔌 conexiones: primer arranque v205 → ${cfg.seededBy === 'v205-local-first' ? 'GitHub y Vercel APAGADOS (lo local prevalece; se encienden en Conexiones)' : 'instalación anterior con credenciales: se conserva su comportamiento (GitHub ' + (cfg.github.enabled ? cfg.github.mode : 'apagado') + ', Vercel ' + (cfg.vercel.enabled ? 'encendido' : 'apagado') + ')'}`); } catch {}
    return cfg;
  } catch (e) { try { console.warn('[connections] no pude escribir la configuración inicial:', e?.message || e); } catch {} return null; }
}

/** Instala el interceptor + el bucle de auto-sync + el supervisor de apps.
 *  Idempotente. NO hace nada en serverless. Llamado desde server.js (VPS). */
export function installConnections(projectRoot) {
  if (_installed) return { ok: true, already: true };
  if (isServerless()) return { ok: false, skipped: 'serverless' };
  if (projectRoot && !process.env.BYTGON_PROJECT_ROOT) process.env.BYTGON_PROJECT_ROOT = projectRoot;
  seedConnectionsFile();

  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async function bytgonConnectionsFetch(input, init) {
    let href = '';
    try {
      if (typeof input === 'string') href = input;
      else if (input instanceof URL) href = input.href;
      else if (input && typeof input.url === 'string') href = input.url;
    } catch {}
    /* v205 — Vercel APAGADO es apagado de verdad: ninguna parte de Bytgon habla con la API de Vercel (antes, guardar una clave
       social o arrancar el servidor seguían llamándola aunque el interruptor estuviera en OFF). Respuesta local e inmediata. */
    /* (comprobar un token que el usuario acaba de escribir en el instalador —GET /v2/user— es una acción suya y sí pasa) */
    if (href.startsWith('https://api.vercel.com/') && !/^https:\/\/api\.vercel\.com\/v2\/user(\?|$)/.test(href)) {
      try { if (connectionsConfig().vercel.enabled === false) return new Response(JSON.stringify({ error: { code: 'vercel_off', message: 'Vercel está apagado en Conexiones: este servidor no usa servicios externos hasta que lo enciendas.' } }), { status: 503, headers: { 'content-type': 'application/json', 'x-bytgon-local': 'vercel-off' } }); } catch {}
    }
    if (href.startsWith('https://api.github.com/') && !inRealGithubWindow()) {
      try {
        const eff = effectiveConnections();
        if (eff.autonomous) {
          const hardOff = !eff.github.enabled;
          const url = new URL(href);
          if (hardOff && url.pathname.startsWith('/search/')) {
            // GitHub OFF: las búsquedas de código no tocan GitHub (respuesta vacía honesta)
            return new Response(JSON.stringify({ total_count: 0, incomplete_results: false, items: [], note: 'GitHub apagado por el usuario (Conexiones v66)' }), { status: 200, headers: { 'content-type': 'application/json' } });
          }
          if (shouldRedirect(url, hardOff)) {
            const emu = await loadEmulator();
            let effInit = init;
            if (!effInit && input && typeof input === 'object' && typeof input.url === 'string') {
              effInit = { method: input.method, headers: Object.fromEntries((input.headers || new Headers()).entries?.() || []) };
            }
            return await emu(url, effInit || {});
          }
        }
      } catch (e) {
        try { console.warn('[connections] redirector:', e?.message || e); } catch {}
      }
    }
    return realFetch(input, init);
  };

  // Bucle de fondo (1/min): sincronización programada + supervisor del Launch Lab.
  const t = setInterval(() => { autoSyncTick().catch(() => {}); superviseTick().catch(() => {}); }, 60 * 1000);
  if (typeof t.unref === 'function') t.unref();

  _installed = true;
  try {
    const eff = effectiveConnections();
    console.log(`[bytgon] 🔌 conexiones v66 · github=${eff.github.configured ? (eff.github.enabled ? (eff.github.hot ? 'HOT' : 'espejo (' + eff.github.mode + ')') : 'OFF') : 'no configurado'} · vercel=${eff.vercel.configured ? (eff.vercel.enabled ? 'ON' : 'OFF') : 'no configurado'} · modo autónomo=${eff.autonomous ? 'ACTIVO (estado→central, sin commits calientes)' : 'inactivo'}`);
  } catch {}
  return { ok: true };
}
export function connectionsInstalled() { return _installed; }

/* --------------------------- auto-sync programado -------------------------- */

export function autoSyncState() {
  return readJson(autoStateFile(), { lastPushAt: 0, lastPullAt: 0, log: [] }) || { lastPushAt: 0, lastPullAt: 0, log: [] };
}
function pushAutoLog(st, entry) {
  st.log = [...(st.log || []), { at: new Date().toISOString(), ...entry }].slice(-20);
  writeJsonAtomic(autoStateFile(), st);
}

let _autoBusy = false;
export async function autoSyncTick(force = null) {
  if (_autoBusy) return { ok: false, busy: true };
  const eff = effectiveConnections();
  if (!eff.github.configured || !eff.github.enabled) return { ok: false, skipped: 'github off' };
  if (isServerless()) return { ok: false, skipped: 'serverless' };
  const st = autoSyncState();
  const now = Date.now();
  const pushEveryMs = eff.github.auto_push_every_h * 3600e3;
  const pullEveryMs = eff.github.auto_pull_every_h * 3600e3;
  const wantPush = force === 'push' || (pushEveryMs > 0 && now - (st.lastPushAt || 0) >= pushEveryMs);
  const wantPull = force === 'pull' || (pullEveryMs > 0 && now - (st.lastPullAt || 0) >= pullEveryMs);
  if (!wantPush && !wantPull) return { ok: true, idle: true };
  _autoBusy = true;
  try {
    const sync = await import('./bytgon-sync.js');
    const out = {};
    if (wantPull) {
      out.pull = await runWithRealGithub(() => sync.pullFromGithub({}));
      st.lastPullAt = Date.now();
      pushAutoLog(st, { kind: 'pull', ok: !!out.pull.ok, note: out.pull.note || out.pull.error || '', applied: out.pull.applied, held: out.pull.held });
    }
    if (wantPush) {
      out.push = await runWithRealGithub(() => sync.pushToGithub({ message: 'bytgon: sincronización programada (v66 Conexiones)' }));
      st.lastPushAt = Date.now();
      pushAutoLog(st, { kind: 'push', ok: !!out.push.ok, note: out.push.note || out.push.error || '', pushed: out.push.pushed, commit: out.push.commit || null });
    }
    return { ok: true, ...out };
  } catch (e) {
    try { pushAutoLog(autoSyncState(), { kind: 'error', ok: false, note: String(e?.message || e) }); } catch {}
    return { ok: false, error: String(e?.message || e) };
  } finally { _autoBusy = false; }
}

/* ------------------- supervisor del Launch Lab (apps) ---------------------- */

async function superviseTick() {
  if (!isVps()) return;
  try {
    const eng = await import('./deploy-engine.js');
    if (typeof eng.superviseApps === 'function') await eng.superviseApps();
  } catch {}
}
