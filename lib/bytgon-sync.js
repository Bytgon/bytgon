// lib/bytgon-sync.js — Motor de sincronización con Bytgon principal protegido (v48)
// ============================================================================
// Sincroniza el árbol local (Desktop o VPS) con el repo GitHub usando SOLO la
// REST API (repo-core.js) — no requiere git instalado. Reglas del "Bytgon
// principal" (instrucción del usuario, al pie de la letra):
//
//   · El principal se elige explícitamente (memory/primary.json). Si no hay
//     elección: VPS si existe/ha existido un VPS registrado → si no, Desktop
//     si está instalado → si no, GitHub.
//   · En el nodo PRINCIPAL nada entrante sobreescribe ni borra: lo que AÑADE
//     se aplica solo (se "suma"); lo que MODIFICA o BORRA archivos existentes
//     queda PENDIENTE de revisión del usuario (se guarda aparte, sin tocar
//     nada) hasta que lo apruebe o rechace.
//   · En nodos NO principales todo se aplica, pero SIEMPRE con copia de
//     seguridad previa en .bytgon-sync/backup/ — nada se pierde jamás.
//   · El push NUNCA borra en remoto desde un nodo no principal, y usa
//     commits sobre base_tree (repo-core) → jamás pisa el resto del repo.
//
// Estado por nodo (NO se sincroniza): .bytgon-sync/
//   state.json     manifiesto de la última sincronización {path:{sha,mtime,size}}
//   pending.json   cambios entrantes retenidos en el principal
//   pending/<id>   contenido retenido (bytes tal cual)
//   backup/<ts>/   copias de seguridad previas a cada aplicación
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { listTree, readFile, commitFiles } from './repo-core.js';
import { isVps, isServerless } from './vps-detect.js';

const LOCAL_REPO = 'local/bytgon';
const MAX_PUSH_BYTES = 40 * 1024 * 1024; // archivos mayores no se suben por REST

function ROOT() {
  return process.env.BYTGON_PROJECT_ROOT || process.cwd();
}
function syncDir() { return path.join(ROOT(), '.bytgon-sync'); }
function stateFile() { return path.join(syncDir(), 'state.json'); }
function pendingFile() { return path.join(syncDir(), 'pending.json'); }
function primaryFile() { return path.join(ROOT(), 'memory', 'primary.json'); }
function devicesFile() { return path.join(ROOT(), 'memory', 'devices.json'); }
function mobileDevicesFile() { return path.join(ROOT(), 'memory', '.desktop', 'mobile-devices.json'); }

// Nodos que pueden ser "Bytgon principal". 'mobile' incluido (v48.3): el
// usuario puede marcar su móvil como principal aunque no aloje el árbol —
// lo protege su nodo casa (ver guardActive/hasMobilePaired).
const PRIMARY_KINDS = ['vps', 'desktop', 'github', 'mobile'];

/* ------------------------------ utils ------------------------------ */

function readJson(f, fb = null) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } }
function writeJsonAtomic(f, o) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(o, null, 2));
  fs.renameSync(tmp, f);
}
function gitBlobSha(buf) {
  const h = crypto.createHash('sha1');
  h.update(`blob ${buf.length}\0`); h.update(buf);
  return h.digest('hex');
}

const IGNORE_SEGMENTS = ['.git', 'node_modules', '.bytgon-video', '.bytgon-sync'];
const IGNORE_PREFIXES = ['desktop/node_modules/', 'desktop/dist/', 'memory/.desktop/'];
function ignored(rel) {
  const p = rel.replace(/\\/g, '/');
  if (/\.local\.json$/i.test(p)) return true;
  if (IGNORE_PREFIXES.some((x) => p.startsWith(x))) return true;
  const segs = p.split('/');
  return segs.some((s) => IGNORE_SEGMENTS.includes(s));
}

/* sha local con caché mtime+size */
const _shaCache = new Map();
function localSha(abs, st) {
  const hit = _shaCache.get(abs);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.sha;
  const sha = gitBlobSha(fs.readFileSync(abs));
  _shaCache.set(abs, { mtime: st.mtimeMs, size: st.size, sha });
  return sha;
}

function walkLocal() {
  const out = new Map(); // rel -> {abs, size, mtime}
  const stack = [''];
  while (stack.length) {
    const dirRel = stack.pop();
    const dirAbs = path.join(ROOT(), dirRel);
    let names = [];
    try { names = fs.readdirSync(dirAbs); } catch { continue; }
    for (const name of names) {
      const rel = dirRel ? `${dirRel}/${name}` : name;
      if (ignored(rel)) continue;
      const abs = path.join(dirAbs, name);
      let st;
      try { st = fs.statSync(abs); } catch { continue; }
      if (st.isDirectory()) stack.push(rel);
      else out.set(rel, { abs, size: st.size, mtime: st.mtimeMs, st });
    }
  }
  return out;
}

function backupPath(rel) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  return path.join(syncDir(), 'backup', ts, rel.replace(/\//g, path.sep));
}
function backupFile(rel) {
  const abs = path.join(ROOT(), rel.replace(/\//g, path.sep));
  if (!fs.existsSync(abs)) return null;
  const dest = backupPath(rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(abs, dest);
  return dest;
}

/* ------------------------- nodo / principal ------------------------- */

export function thisNode() {
  const k = String(process.env.BYTGON_NODE_KIND || '').toLowerCase();
  if (k === 'vps' || k === 'desktop' || k === 'github') return k;
  if (isVps()) return 'vps';
  if (process.env.BYTGON_LOCAL_MODE === '1') return 'desktop';
  /* v205 · «lo local prevalece»: un proceso residente (no serverless) NUNCA es «el nodo GitHub». Es un servidor sin nginx
     (Docker, Caddy, Apache) o un ordenador: su árbol en disco es el que manda. Antes caía aquí como 'github'. */
  if (!isServerless()) return process.platform === 'linux' ? 'vps' : 'desktop';
  return 'github';
}
/** Cómo se resolvían el nodo y la central ANTES de la v205 (solo lo usa la migración de Conexiones para conservar, tal cual,
 *  el comportamiento de una instalación antigua que vivía en GitHub). */
export function legacyNodeAndPrimary() {
  const k = String(process.env.BYTGON_NODE_KIND || '').toLowerCase();
  const node = (k === 'vps' || k === 'desktop' || k === 'github') ? k : isVps() ? 'vps' : process.env.BYTGON_LOCAL_MODE === '1' ? 'desktop' : 'github';
  const cfg = loadPrimaryConfig(); if (cfg && PRIMARY_KINDS.includes(cfg.primary) && cfg.selectedBy === 'user') return { node, primary: cfg.primary, via: 'user' };
  const d = loadDevices().devices || {};
  if (d.vps) return { node, primary: 'vps', via: 'auto-vps' }; if (d.desktop) return { node, primary: 'desktop', via: 'auto-desktop' }; if (d.github) return { node, primary: 'github', via: 'auto-github' };
  if (d.mobile || hasMobilePaired()) return { node, primary: 'mobile', via: 'auto-mobile' };
  return { node, primary: 'github', via: 'auto-default' };
}

export function loadDevices() {
  return readJson(devicesFile(), { devices: {} }) || { devices: {} };
}

export function registerDevice(kind, info = {}) {
  const d = loadDevices();
  const now = new Date().toISOString();
  const prev = d.devices[kind] || {};
  d.devices[kind] = {
    ...prev,
    firstSeen: prev.firstSeen || now,
    lastSeen: now,
    version: info.version || prev.version || process.env.BYTGON_FIX_VERSION || '',
    host: info.host || prev.host || '',
  };
  writeJsonAtomic(devicesFile(), d);
  return d;
}

export function loadPrimaryConfig() {
  return readJson(primaryFile(), null);
}

/** ¿Este nodo aloja al menos un móvil emparejado (no revocado)? Su árbol es
 *  la copia física de los datos del móvil, así que si el móvil es principal,
 *  ESTE nodo es quien lo protege. (mobile-devices.json NO se sincroniza, así
 *  que solo el nodo casa del móvil responde true.) */
function hasMobilePaired() {
  try {
    const j = JSON.parse(fs.readFileSync(mobileDevicesFile(), 'utf8'));
    return Array.isArray(j.devices) && j.devices.some((d) => d && !d.revoked);
  } catch { return false; }
}

/** Reglas del usuario (v48.3):
 *  elección explícita del usuario (incluye 'mobile')
 *  → si no: VPS activo → Desktop → GitHub+Vercel → Móvil → (por defecto GitHub).
 */
export function resolvePrimary() {
  const cfg = loadPrimaryConfig();
  if (cfg && PRIMARY_KINDS.includes(cfg.primary) && cfg.selectedBy === 'user') {
    return { primary: cfg.primary, via: 'user', askedAt: cfg.askedAt || null };
  }
  /* v205 — instalación antigua cuya central era GitHub: la migración lo dejó escrito para que nada cambie hasta que su dueño decida */
  if (cfg && PRIMARY_KINDS.includes(cfg.primary) && cfg.selectedBy === 'legacy') {
    return { primary: cfg.primary, via: 'legacy', askedAt: cfg.askedAt || null };
  }
  const d = loadDevices().devices || {};
  if (d.vps) return { primary: 'vps', via: 'auto-vps', askedAt: cfg?.askedAt || null };
  if (d.desktop) return { primary: 'desktop', via: 'auto-desktop', askedAt: cfg?.askedAt || null };
  if (d.github) return { primary: 'github', via: 'auto-github', askedAt: cfg?.askedAt || null };
  if (d.mobile || hasMobilePaired()) return { primary: 'mobile', via: 'auto-mobile', askedAt: cfg?.askedAt || null };
  /* v205 · «lo local prevalece»: sin elección del usuario ni dispositivos registrados, en un servidor u ordenador la central es
     ESTE nodo (antes era GitHub, y bastaba añadir un token para que cada guardado se convirtiera en un commit). */
  if (!isServerless()) return { primary: thisNode(), via: 'auto-local', askedAt: cfg?.askedAt || null };
  return { primary: 'github', via: 'auto-default', askedAt: cfg?.askedAt || null };
}

export function setPrimary(primary, selectedBy = 'user') {
  if (!PRIMARY_KINDS.includes(primary)) throw new Error('primary inválido');
  const cfg = { primary, selectedBy, updatedAt: new Date().toISOString(), askedAt: loadPrimaryConfig()?.askedAt || null };
  writeJsonAtomic(primaryFile(), cfg);
  return cfg;
}

export function markPrimaryAsked() {
  const cfg = loadPrimaryConfig() || { primary: null, selectedBy: null };
  cfg.askedAt = new Date().toISOString();
  writeJsonAtomic(primaryFile(), cfg);
  return cfg;
}

/** ¿La protección del principal está activa EN ESTE nodo?
 *  · true si este nodo ES el principal, o
 *  · true si el principal es el móvil y este nodo lo aloja (nodo casa).
 *  El móvil no tiene árbol propio: su copia vive en su nodo casa, que es
 *  quien la blinda cuando el usuario marca el móvil como principal. */
function guardActive() {
  const p = resolvePrimary().primary;
  if (p === thisNode()) return true;
  if (p === 'mobile' && hasMobilePaired()) return true;
  return false;
}

/* --------------------------- credenciales --------------------------- */

function creds() {
  const repo = process.env.GITHUB_REPO || '';
  const token = process.env.GITHUB_TOKEN || '';
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!repo || !token || repo === LOCAL_REPO || token === 'bytgon-local') {
    return null; // instalación puramente local: no hay con qué sincronizar
  }
  /* v66 — 🔌 Conexiones: si el usuario APAGÓ GitHub (interruptor maestro en
     memory/connections.json), el sync queda desconectado con elegancia.
     Lectura directa del JSON (sin imports) para evitar ciclos de módulos. */
  try {
    const c = JSON.parse(fs.readFileSync(path.join(ROOT(), 'memory', 'connections.json'), 'utf8'));
    if (c && c.github && c.github.enabled === false) return null;
  } catch {}
  return { repo, token, branch };
}

/* ----------------------------- pendientes ---------------------------- */

export function listPending() {
  return readJson(pendingFile(), { items: [] }) || { items: [] };
}

function savePending(p) { writeJsonAtomic(pendingFile(), p); }

function addPending(item) {
  const p = listPending();
  // dedup por ruta+tipo: la versión más reciente sustituye a la anterior
  p.items = p.items.filter((x) => !(x.path === item.path && x.type === item.type));
  p.items.push(item);
  savePending(p);
}

export function approvePending(id) {
  const p = listPending();
  const item = p.items.find((x) => x.id === id);
  if (!item) return { ok: false, error: 'pendiente no encontrado' };
  const abs = path.join(ROOT(), item.path.replace(/\//g, path.sep));
  backupFile(item.path);
  if (item.type === 'delete') {
    try { if (fs.existsSync(abs)) fs.unlinkSync(abs); } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  } else {
    const stash = path.join(syncDir(), 'pending', item.id);
    if (!fs.existsSync(stash)) return { ok: false, error: 'contenido retenido no encontrado' };
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.copyFileSync(stash, abs);
    try { fs.unlinkSync(stash); } catch {}
  }
  // actualizar manifiesto para que no se re-detecte
  const state = readJson(stateFile(), { files: {} }) || { files: {} };
  if (item.type === 'delete') delete state.files[item.path];
  else state.files[item.path] = { sha: item.remoteSha };
  writeJsonAtomic(stateFile(), state);
  p.items = p.items.filter((x) => x.id !== id);
  savePending(p);
  return { ok: true, applied: item };
}

export function rejectPending(id) {
  const p = listPending();
  const item = p.items.find((x) => x.id === id);
  if (!item) return { ok: false, error: 'pendiente no encontrado' };
  const stash = path.join(syncDir(), 'pending', item.id);
  if (fs.existsSync(stash)) {
    const dest = backupPath('rechazados/' + item.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try { fs.renameSync(stash, dest); } catch { try { fs.copyFileSync(stash, dest); fs.unlinkSync(stash); } catch {} }
  }
  // recordar la decisión: este sha remoto queda descartado para esta ruta
  const state = readJson(stateFile(), { files: {} }) || { files: {} };
  state.rejected = state.rejected || {};
  state.rejected[item.path] = item.remoteSha;
  writeJsonAtomic(stateFile(), state);
  p.items = p.items.filter((x) => x.id !== id);
  savePending(p);
  return { ok: true, rejected: item };
}

/* ------------------------------- status ------------------------------ */

let _busy = false;

export async function syncStatus() {
  const c = creds();
  const node = thisNode();
  const primary = resolvePrimary();
  const pending = listPending();
  const base = {
    ok: true,
    node,
    primary: primary.primary,
    primary_via: primary.via,
    guard_active: guardActive(),
    hosts_mobile: hasMobilePaired(),
    devices: loadDevices().devices,
    pending_count: pending.items.length,
    github_connected: !!c,
    busy: _busy,
  };
  if (!c) return { ...base, note: 'Instalación local pura: no hay GitHub real conectado, no se necesita sync.' };

  try {
    const state = readJson(stateFile(), { files: {} }) || { files: {} };
    const remote = await listTree(c.repo, c.branch, c.token, '');
    const remoteMap = new Map();
    for (const it of remote.items) if (it.type === 'file' && !ignored(it.path)) remoteMap.set(it.path, it.sha);
    const local = walkLocal();

    let remoteNew = 0, remoteChanged = 0, remoteDeleted = 0, localNew = 0, localChanged = 0, localDeleted = 0;
    for (const [p, sha] of remoteMap) {
      const l = local.get(p);
      const st = state.files[p];
      if (!l) {
        if (!st) remoteNew++;          // nuevo en remoto, nunca visto aquí
        else localDeleted++;           // existía tras el último sync y se borró aquí
        continue;
      }
      const ls = localSha(l.abs, l.st);
      if (ls !== sha) {
        if (st && st.sha === ls) remoteChanged++;       // solo cambió el remoto
        else if (st && st.sha === sha) localChanged++;  // solo cambió el local
        else { remoteChanged++; localChanged++; }       // divergencia doble
      }
    }
    for (const [p] of local) {
      if (!remoteMap.has(p) && !state.files[p]) localNew++;
    }
    for (const p of Object.keys(state.files)) {
      if (!remoteMap.has(p) && local.has(p)) remoteDeleted++; // borrado en remoto
    }
    return { ...base, head: remote.head, remoteNew, remoteChanged, remoteDeleted, localNew, localChanged, localDeleted };
  } catch (e) {
    return { ...base, ok: false, error: String(e?.message || e) };
  }
}

/* -------------------------------- pull ------------------------------- */

export async function pullFromGithub({ dryRun = false, onProgress } = {}) {
  const c = creds();
  if (!c) return { ok: false, error: 'No hay GitHub real conectado (o está APAGADO en 🔌 Conexiones).' };
  if (_busy) return { ok: false, error: 'sync en curso' };
  _busy = true;
  const prog = (p) => { try { if (onProgress) onProgress(p); } catch {} }; /* v67 */
  try {
    const guard = guardActive();
    const state = readJson(stateFile(), { files: {} }) || { files: {} };
    state.files = state.files || {};
    const rejected = state.rejected || {};
    prog({ phase: 'scan', note: 'leyendo el árbol de GitHub…' });
    const remote = await listTree(c.repo, c.branch, c.token, '');
    const remoteFiles = remote.items.filter((i) => i.type === 'file' && !ignored(i.path));
    const local = walkLocal();

    const applied = [], held = [], skipped = [], backedUp = [];
    let _pi = 0; /* v67 — progreso */

    for (const rf of remoteFiles) {
      if ((_pi++ % 10) === 0) prog({ phase: 'pull', done_files: _pi, total_files: remoteFiles.length, current: rf.path, applied: applied.length, held: held.length });
      const l = local.get(rf.path);
      const abs = path.join(ROOT(), rf.path.replace(/\//g, path.sep));

      if (l) {
        const ls = localSha(l.abs, l.st);
        if (ls === rf.sha) { state.files[rf.path] = { sha: rf.sha }; continue; } // idénticos
        const st = state.files[rf.path];
        if (st && st.sha === ls) {
          // remoto cambió, local intacto desde el último sync
          if (rejected[rf.path] === rf.sha) { skipped.push(rf.path); continue; }
          if (guard) {
            if (!dryRun) await holdIncoming(c, rf, 'modify');
            held.push(rf.path);
          } else if (!dryRun) {
            const b = backupFile(rf.path); if (b) backedUp.push(rf.path);
            await downloadTo(c, rf.path, abs);
            state.files[rf.path] = { sha: rf.sha };
            applied.push(rf.path);
          }
          continue;
        }
        // divergencia: ambos cambiaron desde el último sync (o no hay estado)
        if (rejected[rf.path] === rf.sha) { skipped.push(rf.path); continue; }
        if (guard) {
          if (!dryRun) await holdIncoming(c, rf, 'modify');
          held.push(rf.path);
        } else if (!dryRun) {
          const b = backupFile(rf.path); if (b) backedUp.push(rf.path);
          await downloadTo(c, rf.path, abs);
          state.files[rf.path] = { sha: rf.sha };
          applied.push(rf.path);
        }
        continue;
      }

      // no existe en local
      const st = state.files[rf.path];
      if (st) {
        // existía y se borró localmente → en el principal el borrado local manda
        // (no re-descargar); en no principal el remoto manda (volver a bajar).
        if (guard) { skipped.push(rf.path); continue; }
      }
      if (!dryRun) {
        await downloadTo(c, rf.path, abs);
        state.files[rf.path] = { sha: rf.sha };
        applied.push(rf.path);
      } else applied.push(rf.path);
    }

    // borrados remotos: en state pero ya no en remoto
    const remoteSet = new Set(remoteFiles.map((f) => f.path));
    const deletions = [];
    for (const p of Object.keys(state.files)) {
      if (remoteSet.has(p)) continue;
      if (!local.has(p)) { delete state.files[p]; continue; } // ya no está en ningún lado
      if (guard) {
        if (!dryRun) addPending({ id: newId(), type: 'delete', path: p, remoteSha: null, at: new Date().toISOString(), from: 'github' });
        held.push(p + ' (borrado)');
      } else if (!dryRun) {
        const b = backupFile(p); if (b) backedUp.push(p);
        try { fs.unlinkSync(path.join(ROOT(), p.replace(/\//g, path.sep))); } catch {}
        delete state.files[p];
        deletions.push(p);
      }
    }

    if (!dryRun) {
      state.lastRemoteHead = remote.head;
      state.lastPullAt = new Date().toISOString();
      writeJsonAtomic(stateFile(), state);
    }
    return {
      ok: true, dryRun, guard, head: remote.head,
      applied: applied.length, held: held.length, deleted: deletions.length,
      backedUp: backedUp.length, skipped: skipped.length,
      held_paths: held.slice(0, 100), applied_paths: applied.slice(0, 100),
      note: guard
        ? 'Este nodo es el Bytgon PRINCIPAL: lo que añade se aplicó; modificaciones y borrados quedaron pendientes de tu aprobación.'
        : 'Nodo no principal: cambios aplicados con copia de seguridad previa.',
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally { _busy = false; }
}

function newId() { return Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }

async function downloadTo(c, rel, abs) {
  const f = await readFile(c.repo, c.branch, c.token, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from(f.base64 || '', 'base64'));
}

async function holdIncoming(c, rf, type) {
  const id = newId();
  const stash = path.join(syncDir(), 'pending', id);
  fs.mkdirSync(path.dirname(stash), { recursive: true });
  const f = await readFile(c.repo, c.branch, c.token, rf.path);
  fs.writeFileSync(stash, Buffer.from(f.base64 || '', 'base64'));
  addPending({ id, type, path: rf.path, remoteSha: rf.sha, size: rf.size || 0, at: new Date().toISOString(), from: 'github' });
}

/* -------------------------------- push ------------------------------- */

/* v67 — Volcado por LOTES con memoria acotada + progreso en vivo.
 * Antes: TODOS los archivos cambiados se cargaban en RAM como base64 a la vez
 * y se subían en un único commit → con vídeos/media el proceso moría por OOM
 * o Nginx cortaba por timeout (el famoso 502). Ahora:
 *   · se escanea primero (solo metadatos),
 *   · se sube en lotes de ≤25MB / ≤150 archivos (un commit por lote, base_tree
 *     como siempre: jamás pisa el resto),
 *   · el estado se guarda tras CADA lote (si algo corta, lo hecho no se repite),
 *   · onProgress(p) informa fase/archivo/lote/bytes (para los jobs async),
 *   · los >MAX_PUSH_BYTES se reportan SIEMPRE en skipped_big (los vídeos
 *     gigantes viven en la central: GitHub no acepta >100MB). */
const MAX_BATCH_BYTES = 25 * 1024 * 1024;
const MAX_BATCH_FILES = 150;

/* v71 — clasificación para ORDENAR el volcado: lo vital primero, lo pesado
 * al final (si algo corta a mitad, el funcionamiento ya está a salvo). */
export function pushClass(rel) {
  const p = String(rel), x = p.toLowerCase();
  if (/^(history|memory|data|research|\.skills|\.bytgon-sync|\.files-lab|tmp)\//.test(p)) return 'data';
  if (/^(api|lib|skills|models|\.github|scripts)\//.test(p) || /^(server\.js|vercel\.json|package(-lock)?\.json|[^/]*\.html|[^/]*\.md)$/.test(p) || /^assets\/[^/]+\.(js|css)$/.test(x)) return 'core';
  if (/\.(png|jpe?g|webp|gif|svg|ico|mp4|webm|mov|avi|mp3|wav|ogg|flac|glb|gltf|fbx|bvh|stl|zip|rar|7z|apk|exe)$/.test(x) || /^(assets\/(3d|generated|music|video|avatars|testimonials|webs|apps|mobile-builds)|3d|music|image-studio|video|_backups|updates)\//.test(p)) return 'media';
  return 'extra';
}
const PUSH_ORDER = { core: 0, data: 1, extra: 2, media: 3 };

/* v71 — exclude_cats: ['media','extra'…] · exclude: prefijos de ruta.
 * Reintentos por lote (×3 con espera) y si un lote se resiste, se APUNTA en
 * failed[] y se SIGUE con el resto: un tropiezo ya no corta el volcado. */
export async function pushToGithub({ message, onProgress, exclude_cats, exclude } = {}) {
  const c = creds();
  if (!c) return { ok: false, error: 'No hay GitHub real conectado (o está APAGADO en 🔌 Conexiones).' };
  if (_busy) return { ok: false, error: 'sync en curso' };
  _busy = true;
  const prog = (p) => { try { if (onProgress) onProgress(p); } catch {} };
  try {
    const node = thisNode();
    const isPrimary = guardActive();
    const state = readJson(stateFile(), { files: {} }) || { files: {} };
    state.files = state.files || {};
    prog({ phase: 'scan', note: 'comparando la central con GitHub…' });
    const local = walkLocal();

    // Árbol remoto actual: un nodo NO principal jamás pisa cambios remotos
    // que aún no ha reconciliado (podrían venir del principal).
    const remote = await listTree(c.repo, c.branch, c.token, '');
    const remoteMap = new Map();
    for (const it of remote.items) if (it.type === 'file') remoteMap.set(it.path, it.sha);

    const exCats = Array.isArray(exclude_cats) ? exclude_cats : [];
    const exPref = (Array.isArray(exclude) ? exclude : []).map((s) => String(s || '').replace(/^\/+/, '')).filter(Boolean);
    const candidates = []; // {rel, abs, size, sha, cls} — SIN contenido (memoria acotada)
    const tooBig = [];
    const conflicted = [];
    const skippedByUser = [];
    for (const [rel, l] of local) {
      if (l.size > MAX_PUSH_BYTES) { tooBig.push({ path: rel, size: l.size }); continue; }
      const cls = pushClass(rel); /* v71 */
      if (exCats.includes(cls) || exPref.some((x) => rel === x || rel.startsWith(x.replace(/\/+$/, '') + '/'))) { skippedByUser.push(rel); continue; }
      const ls = localSha(l.abs, l.st);
      const st = state.files[rel];
      if (st && st.sha === ls) continue; // sin cambios desde el último sync
      const remoteSha = remoteMap.get(rel);
      if (remoteSha === ls) { state.files[rel] = { sha: ls }; continue; } // ya idénticos
      if (!isPrimary && remoteSha && (!st || st.sha !== remoteSha)) {
        conflicted.push(rel);
        continue;
      }
      candidates.push({ rel, abs: l.abs, size: l.size, sha: ls, cls });
    }
    /* v71 — ORDEN: núcleo → datos → añadidos → media; y dentro, pequeños antes */
    candidates.sort((a, b) => (PUSH_ORDER[a.cls] - PUSH_ORDER[b.cls]) || (a.size - b.size));

    // borrados locales → solo el PRINCIPAL propaga borrados al repo
    const deletions = [];
    if (isPrimary) {
      for (const p of Object.keys(state.files)) {
        if (!local.has(p)) deletions.push(p);
      }
    }

    if (!candidates.length && !deletions.length) {
      writeJsonAtomic(stateFile(), state);
      prog({ phase: 'done', total_files: 0, done_files: 0 });
      return {
        ok: true, noop: true, conflicted: conflicted.slice(0, 50), conflicted_count: conflicted.length,
        skipped_big: tooBig.slice(0, 50), skipped_big_count: tooBig.length,
        note: conflicted.length
          ? `Nada subido: ${conflicted.length} ruta(s) tienen cambios remotos sin reconciliar (haz pull primero).`
          : 'Nada que subir: todo al día.' + (tooBig.length ? ` (${tooBig.length} archivo(s) grandes viven solo en la central.)` : ''),
      };
    }

    // LOTES por bytes/archivos
    const batches = [];
    let cur = [], curBytes = 0;
    for (const f of candidates) {
      if (cur.length && (curBytes + f.size > MAX_BATCH_BYTES || cur.length >= MAX_BATCH_FILES)) { batches.push(cur); cur = []; curBytes = 0; }
      cur.push(f); curBytes += f.size;
    }
    if (cur.length) batches.push(cur);
    if (!batches.length && deletions.length) batches.push([]); // solo borrados

    const totalBytes = candidates.reduce((a, f) => a + f.size, 0);
    const commitsDone = [];
    const failed = []; /* v71 — lotes que se resistieron: se apuntan y SEGUIMOS */
    let pushedCount = 0, doneBytes = 0, deletionsDone = false;

    for (let bi = 0; bi < batches.length; bi++) {
      const batch = batches[bi];
      prog({
        phase: 'push', batch: bi + 1, batches: batches.length,
        done_files: pushedCount, total_files: candidates.length,
        done_bytes: doneBytes, total_bytes: totalBytes,
        current: batch[0] ? batch[0].rel : '(borrados)',
      });
      const files = [];
      for (const f of batch) {
        prog({ current: f.rel, done_files: pushedCount, done_bytes: doneBytes });
        try { files.push({ path: f.rel, base64: fs.readFileSync(f.abs).toString('base64') }); }
        catch (e) { failed.push({ path: f.rel, error: 'lectura: ' + (e?.message || e) }); }
      }
      const isLast = bi === batches.length - 1;
      const withDel = isLast ? [...files, ...deletions.map((p) => ({ path: p, delete: true }))] : files;
      const baseMsg = message || `bytgon-sync(${node}): ${candidates.length} cambio(s)${deletions.length ? `, ${deletions.length} borrado(s)` : ''}`;
      /* v71 — reintento ×3 con respiro; si aún falla, este lote a failed[] y a por el siguiente */
      let r = null, lastErr = null;
      for (let attempt = 1; attempt <= 3 && !r; attempt++) {
        try {
          r = await commitFiles(c.repo, c.branch, c.token, withDel, {
            message: baseMsg + (batches.length > 1 ? ` (parte ${bi + 1}/${batches.length})` : ''),
          });
        } catch (e) {
          lastErr = e;
          prog({ note: `⚠ lote ${bi + 1}: intento ${attempt} falló (${String(e?.message || e).slice(0, 120)})${attempt < 3 ? ' — reintentando…' : ''}` });
          if (attempt < 3) await new Promise((rs) => setTimeout(rs, attempt * 2500));
        }
      }
      if (!r) {
        for (const f of batch) failed.push({ path: f.rel, error: String(lastErr?.message || lastErr).slice(0, 200) });
        continue; /* estado NO se marca: estos se reintentan en el próximo volcado */
      }
      if (r.commit) commitsDone.push(r.commit);
      for (const f of batch) if (!failed.some((x) => x.path === f.rel)) { state.files[f.rel] = { sha: f.sha }; pushedCount++; doneBytes += f.size; }
      if (isLast) { for (const p of deletions) delete state.files[p]; deletionsDone = true; }
      state.lastPushAt = new Date().toISOString();
      if (r.commit) state.lastRemoteHead = r.commit;
      writeJsonAtomic(stateFile(), state); // por lote: nada se repite si algo corta
      prog({ done_files: pushedCount, done_bytes: doneBytes, commits: commitsDone.length });
    }

    prog({ phase: 'done', done_files: pushedCount, total_files: candidates.length, commits: commitsDone.length, failed: failed.length });
    return {
      ok: failed.length === 0, commit: commitsDone[commitsDone.length - 1] || null, commits: commitsDone,
      batches: batches.length, pushed: pushedCount, deleted: deletionsDone ? deletions.length : 0,
      failed_count: failed.length, failed: failed.slice(0, 50),
      skipped_by_user: skippedByUser.length ? skippedByUser.length : undefined,
      skipped_big: tooBig.slice(0, 50), skipped_big_count: tooBig.length,
      conflicted: conflicted.slice(0, 50), conflicted_count: conflicted.length,
      note: (isPrimary
        ? 'Push del principal: cambios y borrados propagados (sin force, sobre base_tree'
        : 'Push de nodo no principal: solo añade/actualiza (sin borrados remotos'
      ) + (batches.length > 1 ? `, en ${batches.length} lotes` : '') + ').'
        + (tooBig.length ? ` ${tooBig.length} archivo(s) >${Math.round(MAX_PUSH_BYTES / 1048576)}MB se quedaron SOLO en la central (GitHub no acepta gigantes): ` + tooBig.slice(0, 5).map((t) => t.path).join(', ') + (tooBig.length > 5 ? '…' : '') : '')
        + (conflicted.length ? ` ${conflicted.length} ruta(s) con cambios remotos sin reconciliar se omitieron: haz pull primero.` : ''),
    };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  } finally { _busy = false; }
}

/** pull + push en una pasada (el orden protege al principal primero). */
export async function fullSync(opts = {}) {
  const pull = await pullFromGithub(opts);
  if (!pull.ok && !opts.force) return { ok: false, stage: 'pull', pull };
  const push = await pushToGithub(opts);
  return { ok: push.ok, pull, push };
}

/* ============================================================================
   v67 — TRABAJOS DE SYNC EN SEGUNDO PLANO (adiós al 502)
   El push/pull de un árbol con media puede tardar muchos minutos: ninguna
   petición HTTP debe esperar tanto (Nginx corta → 502). Los paneles ahora
   lanzan un JOB que corre aquí (proceso persistente del VPS/Desktop) y hacen
   polling del progreso. La ventana de GitHub REAL se aplica dentro del job.
============================================================================ */

const _syncJobs = new Map(); // id -> { id, op, startedAt, done, ok, progress, result, error }

function _syncJobId() { return 'sj-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'); }

export function startSyncJob(op, opts = {}) {
  if (!['push', 'pull', 'sync'].includes(op)) return { ok: false, error: 'op inválida: ' + op };
  if (_busy) return { ok: false, error: 'Ya hay una sincronización en curso — espera a que termine.' };
  // limpieza: conserva los últimos 12 jobs
  if (_syncJobs.size > 12) {
    const olds = [..._syncJobs.values()].filter((j) => j.done).sort((a, b) => a.startedAt - b.startedAt);
    for (const j of olds.slice(0, _syncJobs.size - 12)) _syncJobs.delete(j.id);
  }
  const id = _syncJobId();
  const job = { id, op, startedAt: Date.now(), done: false, ok: null, progress: { phase: 'arrancando' }, result: null, error: null };
  _syncJobs.set(id, job);
  (async () => {
    try {
      let real = (fn) => fn();
      try { const cn = await import('./connections.js'); if (cn.runWithRealGithub) real = cn.runWithRealGithub; } catch {}
      const onProgress = (p) => { job.progress = { ...job.progress, ...p, at: Date.now() }; };
      let r;
      if (op === 'push') r = await real(() => pushToGithub({ message: opts.message, exclude_cats: opts.exclude_cats, exclude: opts.exclude, onProgress })); /* v71 */
      else if (op === 'pull') r = await real(() => pullFromGithub({ dryRun: !!opts.dryRun, onProgress }));
      else r = await real(async () => {
        const pull = await pullFromGithub({ onProgress });
        if (!pull.ok) return { ok: false, stage: 'pull', pull };
        const push = await pushToGithub({ message: opts.message, exclude_cats: opts.exclude_cats, exclude: opts.exclude, onProgress }); /* v71 */
        return { ok: push.ok, pull, push };
      });
      job.result = r; job.ok = !!(r && r.ok);
      if (!job.ok && r && r.error) job.error = r.error;
    } catch (e) {
      job.ok = false; job.error = String(e?.message || e);
    } finally {
      job.done = true; job.finishedAt = Date.now();
    }
  })();
  return { ok: true, job_id: id };
}

export function getSyncJob(id) {
  const j = _syncJobs.get(String(id || ''));
  return j ? { ...j } : null;
}
