// lib/updater.js — 🚀 ACTUALIZACIONES · el cliente de updates de cada semilla (v170)
// ============================================================================
// Cada Bytgon nacido de una semilla se actualiza SOLO desde el Bytgon Cloud
// (https://api.bytgon.com/api/cloud · override: env BYTGON_CLOUD_URL):
//
//   currentVersion()   → VERSION-SEMILLA.json.version · si no, el mayor
//                        CHANGELOG_vNNN del árbol · si no, «167».
//   check()            → feed de versiones (caché 6 h). NUNCA en la central
//                        publicadora (.bytgon-sync/publisher.json o env
//                        BYTGON_CLOUD_PUBLISH_TOKEN → esta casa NO se auto-actualiza).
//   claim({password})  → reclama la versión al cloud (él anota ip/dominio/versión).
//   download()         → updates/staging/<v>.zip con sha256 verificado.
//   startApply()       → extrae con rutas seguras (sin «..», sin absolutas, solo
//                        archivos que el manifiesto clasifique como sistema/
//                        opcional y JAMÁS zonas personales), node --check de TODO
//                        el .js ANTES de copiar, copia de seguridad de cada archivo
//                        sobrescrito, copia atómica (tmp + rename), npm install si
//                        cambió package.json, VERSION-SEMILLA.json al final, y
//                        reinicio DESACOPLADO (scripts/aplicar-update.sh: reinicia,
//                        espera /api/ping 90 s y revierte si no responde).
//   rollback(version)  → restaura la copia de seguridad (manual) y devuelve a su
//                        sitio lo que esa versión guardó aparte (v223).
//
// v223 · LO RETIRADO: lo que el manifiesto marca como retirado (RETIRED) no se copia
// aunque venga en el paquete, y cada instalación lo guarda aparte en .archivo/ unos
// minutos después de arrancar bien la versión nueva (lib/retirados.js; nunca antes:
// si el arranque falla, scripts/aplicar-update.sh revierte y todo sigue en su sitio).
//
// LISTA DURA (independiente del manifiesto — tus cosas son tuyas): una
// actualización jamás escribe en .env* · history/ · memory/ · data/ · .skills/
// · .bytgon-sync/ · .files-lab/ · node_modules/ · .git/ · updates/ · tmp/.
// Identidad: .bytgon-sync/cloud.json {install_id, seed_id, seed_secret} (0600;
// el secreto NUNCA sale por la API). Cero dependencias. JAMÁS en serverless.
// ============================================================================

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isServerless, envLabel } from './vps-detect.js';
import { manifest as localManifest, replicaRoot } from './replica-engine.js';
import * as RET from './retirados.js';   /* v223 · guardar aparte */
/* v254 · E-4 · carga: la firma de las actualizaciones (lib/sg-firma.js). Si el módulo faltara, el actualizador funciona como antes y
   lo dice (una instalación rota no debe quedarse además sin poder actualizarse). */
let SGF = null; try { SGF = await import('./sg-firma.js'); } catch (e) { try { console.warn('[updater] ⚠ sin comprobación de firma (lib/sg-firma.js):', (e && e.message) || e); } catch { /* nada */ } }

export const UPDATER_VERSION = 170;
export const UPDATER_BUILD = '223.0';   /* v223 · UPDATER_VERSION no cambia: viaja en la cabecera con la que el cliente se presenta al Bytgon Cloud */
export const DEFAULT_CLOUD_URL = 'https://api.bytgon.com/api/cloud';
export const FALLBACK_VERSION = '167';
export const CHECK_TTL_MS = 6 * 60 * 60 * 1000;   /* v176: el aviso llega EMPUJADO por la central al publicar (cloud-notify); este sondeo cada 6 h es solo red de seguridad. «No volver a avisar» silencia SOLO esa versión. */
export const STAGING_DIR = 'updates/staging';
export const BACKUP_ROOT = '.bytgon-sync/backup';
export const STATE_FILE = '.bytgon-sync/update-state.json';
export const RESULT_FILE = '.bytgon-sync/update-result.json';
export const CLOUD_FILE = '.bytgon-sync/cloud.json';
export const PUBLISHER_FILE = '.bytgon-sync/publisher.json';
export const STAGES = ['claim', 'downloading', 'verifying', 'backup', 'applying', 'npm', 'restarting', 'checking', 'reverting'];

/* zonas que una actualización JAMÁS toca (primer segmento de la ruta) */
export const UPDATE_DENY_FIRST = ['.git', '.skills', '.bytgon-sync', '.files-lab', 'history', 'memory', 'data',
  'node_modules', 'updates', 'tmp', 'temp', '_backups', 'versiones', 'downloads', '.bytgon-video'];
const MAX_ZIP_BYTES = 1024 * 1024 * 1024;
const MAX_ENTRY_BYTES = 300 * 1024 * 1024;
const NOT_JS_HEADER = /^\s*(\/\/[^\n]*\n)*\s*package\s+[a-z][\w.]*\s*;/;   // plantillas Java del Forge con extensión .js

const ROOT = () => replicaRoot();
const nowIso = () => new Date().toISOString();
const abs = (rel) => path.join(ROOT(), rel);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function cloudUrl() { return String(process.env.BYTGON_CLOUD_URL || DEFAULT_CLOUD_URL).trim().replace(/\/+$/, ''); }
export function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha256File(file) { const h = crypto.createHash('sha256'); h.update(fs.readFileSync(file)); return h.digest('hex'); }
function readJson(rel, fallback = null) { try { return JSON.parse(fs.readFileSync(abs(rel), 'utf8')); } catch { return fallback; } }
function writeJson(rel, obj, mode = 0o644) {
  const f = abs(rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { mode });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, mode); } catch {}
}
function err(msg, code = 'error', status = 500, extra = {}) { const e = new Error(msg); e.code = code; e.status = status; Object.assign(e, extra); return e; }

export function assertUpdaterLocal(op = 'actualizar') {
  if (isServerless()) throw err(`🚀 Las actualizaciones se aplican en tu VPS/Desktop — "${op}" llegó a ${envLabel()} (serverless).`, 'NOT_LOCAL', 400, { not_local: true });
}

/* ------------------------------------------------------------------ */
/* 1 · VERSIONES                                                       */
/* ------------------------------------------------------------------ */

export function parseVersion(v) {
  const s = String(v ?? '').trim();
  return /^\d{1,6}(\.\d{1,6}){0,3}$/.test(s) ? s : null;
}
export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x < y ? -1 : 1; }
  return 0;
}
export function versionFromChangelogs(root = ROOT()) {
  let max = null;
  try {
    for (const n of fs.readdirSync(root)) {
      const m = /^CHANGELOG_v(\d+)/i.exec(n);
      if (m && (max === null || compareVersions(m[1], max) > 0)) max = m[1];
    }
  } catch {}
  return max;
}
export function currentVersion() {
  const vs = readJson('VERSION-SEMILLA.json');
  const v = vs && parseVersion(vs.version);
  if (v) return v;
  return versionFromChangelogs() || FALLBACK_VERSION;
}
export function isPublisher() {
  return !!String(process.env.BYTGON_CLOUD_PUBLISH_TOKEN || '').trim() || fs.existsSync(abs(PUBLISHER_FILE));
}

/* ------------------------------------------------------------------ */
/* 2 · EL CLOUD (JSON {ok,…} / {ok:false,error,code})                   */
/* ------------------------------------------------------------------ */

/* La URL lleva la operación en la RUTA y en ?action= (vale para /api/cloud/<op>
   y para /api/cloud?action=<op>: el router de la casa enruta por el primer
   segmento y cada handler lee lo que prefiera). */
export async function cloudCall(name, { method = 'GET', query = null, body = null, timeoutMs = 20000 } = {}) {
  /* v252 · privacidad: con BYTGON_CLOUD=0 no se llama a Bytgon Cloud para NADA (tampoco para preguntar por versiones nuevas) */
  if (String(process.env.BYTGON_CLOUD || '').trim() === '0') throw err('Bytgon Cloud está desactivado en esta instalación (BYTGON_CLOUD=0): no se pregunta por versiones nuevas', 'disabled', 503);
  const base = cloudUrl();
  const u = new URL(base + '/' + name);
  u.searchParams.set('action', name);
  if (query) for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
  const init = { method, headers: { accept: 'application/json', 'user-agent': 'bytgon-updater/' + UPDATER_VERSION }, signal: AbortSignal.timeout(timeoutMs) };
  if (body) { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(u, init); }
  catch (e) { throw err('no llego al Bytgon Cloud (' + base + '): ' + String(e?.cause?.code || e?.message || e).slice(0, 120), 'network', 502); }
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch {}
  if (!j || typeof j !== 'object') throw err(`respuesta no JSON del cloud (HTTP ${r.status}) en ${name}`, 'bad-response', 502);
  if (j.ok === undefined) j.ok = r.ok;
  if (!j.ok) { j.code = j.code || (r.status === 404 ? 'not-found' : r.status === 401 || r.status === 403 ? 'unauthorized' : 'cloud-error'); j.error = j.error || `cloud HTTP ${r.status}`; j.status = r.status; }
  return j;
}

/* ------------------------------------------------------------------ */
/* 3 · IDENTIDAD DE LA INSTALACIÓN (.bytgon-sync/cloud.json)          */
/* ------------------------------------------------------------------ */

export function installInfo() { return readJson('.bytgon-sync/instalacion.json', {}) || {}; }
function hostOf(u) { try { return new URL(String(u)).host; } catch { return ''; } }
const isLoop = (h) => /^(localhost|127\.|\[?::1|0\.0\.0\.0)/i.test(String(h || ''));
export function guessDomain(hint = '') {
  const h = String(hint || '').trim().toLowerCase().split(',')[0].trim();
  if (h && !isLoop(h) && /^[a-z0-9.\-:[\]]{1,200}$/.test(h)) return h;
  const inst = installInfo();
  for (const k of ['url_dominio', 'url_https', 'url']) { const x = hostOf(inst[k]); if (x && !isLoop(x)) return x; }
  const pub = hostOf(process.env.BYTGON_PUBLIC_URL || ''); if (pub) return pub;
  return String(inst.ip || 'local').slice(0, 200);      /* v252 · privacidad: el nombre del equipo no se declara */
}
export function loadIdentity() { const j = readJson(CLOUD_FILE); return (j && typeof j === 'object') ? j : null; }
function saveIdentity(j) { writeJson(CLOUD_FILE, j, 0o600); }
/** lo que SÍ puede salir por la API (jamás seed_secret) */
export function publicIdentity() {
  const j = loadIdentity();
  return j ? { install_id: j.install_id || null, seed_id: j.seed_id || null, domain: j.domain || null, registered_at: j.registered_at || null } : null;
}

/** Devuelve {install_id, seed_id, seed_secret}; registra en el cloud si hace falta.
 *  Si la casa trae lib/bytgon-cloud.js (ensureRegistered), manda él. */
export async function cloudIdentity({ domain = '', force = false } = {}) {
  try {
    const mod = await import('./bytgon-cloud.js');
    if (mod && typeof mod.ensureRegistered === 'function') {
      const r = await mod.ensureRegistered({ domain, version: currentVersion(), force });
      const id = loadIdentity();
      if (id && id.seed_id && id.seed_secret) return id;
      if (r && r.seed_id && r.seed_secret) return r;
    }
  } catch { /* sin módulo o falló: seguimos con el registro mínimo */ }

  let id = loadIdentity() || {};
  if (!id.install_id) { id.install_id = crypto.randomUUID(); id.created_at = nowIso(); saveIdentity(id); }
  const dom = guessDomain(domain);
  const registered = !!(id.seed_id && id.seed_secret);
  const domainChanged = !!(dom && id.domain && dom !== id.domain && Date.now() - Date.parse(id.registered_at || 0) > 24 * 3600e3);
  if (registered && !force && !domainChanged) return id;
  const r = await cloudCall('seed-register', { method: 'POST', body: {
    install_id: id.install_id, domain: dom, version: currentVersion(), node: process.version, os: `${os.platform()} ${os.release()}`,
  } });
  if (!r.ok || !r.seed_id) throw err('el cloud no registró esta instalación: ' + (r.error || r.code || ''), r.code || 'unregistered', 502);
  id = { ...id, seed_id: String(r.seed_id), seed_secret: r.seed_secret ? String(r.seed_secret) : id.seed_secret, domain: dom, registered_at: nowIso() };
  if (!id.seed_secret) throw err('el cloud no devolvió seed_secret', 'unregistered', 502);
  saveIdentity(id);
  return id;
}

/* ------------------------------------------------------------------ */
/* 4 · ESTADO, FEED Y RECLAMACIÓN                                      */
/* ------------------------------------------------------------------ */

function loadState() { return readJson(STATE_FILE, {}) || {}; }
function saveState(s) { writeJson(STATE_FILE, s); }
export function readResult() { return readJson(RESULT_FILE); }
export function writeResult(obj) { writeJson(RESULT_FILE, { ...obj, at: nowIso() }); }

function sanitizeLatest(l) {
  return {
    version: String(l.version),
    notes: String(l.notes || '').slice(0, 20000),
    size: Number(l.size) || 0,
    sha256: /^[a-f0-9]{64}$/i.test(String(l.sha256 || '')) ? String(l.sha256).toLowerCase() : '',
    requires_password: !!l.requires_password,
    published_at: l.published_at || null,
    min_version: parseVersion(l.min_version) || null,
  };
}
function summarize(st, current, cached) {
  const latest = st.latest || null;
  const dismissed = !!(latest && st.dismissed && st.dismissed === latest.version);
  const tooOld = !!(latest && latest.min_version && compareVersions(current, latest.min_version) < 0);
  return { current, latest, available: !!latest && !dismissed && !tooOld, dismissed, too_old: tooOld, checked_at: st.checked_at || null, cached, last_error: st.last_error || null };
}

export async function check({ force = false, domain = '' } = {}) {
  assertUpdaterLocal('comprobar');
  const current = currentVersion();
  if (isPublisher()) return { ok: true, publisher: true, current, latest: null, available: false, reason: 'central-publicadora' };
  const st = loadState();
  if (!force && st.checked_at && st.current === current && Date.now() - Date.parse(st.checked_at) < CHECK_TTL_MS) {
    return { ok: true, publisher: false, ...summarize(st, current, true) };
  }
  try {
    const id = await cloudIdentity({ domain });
    const r = await cloudCall('updates-feed', { query: { current, seed_id: id.seed_id } });
    if (!r.ok) throw err(r.error || 'feed', r.code || 'feed', 502);
    const l = r.latest;
    const latest = (l && parseVersion(l.version) && compareVersions(l.version, current) > 0) ? sanitizeLatest(l) : null;
    Object.assign(st, { checked_at: nowIso(), current, latest, last_error: null });
    /* v176 — aviso por correo a los dueños, UNA vez por versión (en segundo plano, jamás bloquea la comprobación) */
    if (latest && st.notified_version !== latest.version) { st.notified_version = latest.version; saveState(st); notifyOwners(latest, { domain }).then((r) => { try { const s2 = loadState(); s2.notified = { version: latest.version, at: nowIso(), ...r }; saveState(s2); } catch {} }).catch(() => {}); }
    else saveState(st);
    return { ok: true, publisher: false, ...summarize(st, current, false) };
  } catch (e) {
    st.last_error = { at: nowIso(), error: String(e?.message || e).slice(0, 300), code: e?.code || 'error' };
    saveState(st);
    return { ok: false, publisher: false, ...summarize(st, current, false), error: st.last_error.error, code: st.last_error.code };
  }
}

/* v176 — correo a los dueños (owners.json, máx. 3) cuando aparece una versión nueva: Resend propio si lo hay; si no, relay de
   Bytgon Cloud (`mail-update`, plantilla fija y límites). Enlace a la página pública de la versión y al panel. */
export async function notifyOwners(latest, { domain = '' } = {}) {
  let emails = [];
  try { const os = await import('./owner-store.js'); emails = (os.loadOwners().emails || []).map((e) => e.email).filter(Boolean).slice(0, 3); } catch {}
  if (!emails.length) return { ok: false, reason: 'sin correos de dueño' };
  const host = String(guessDomain(domain) || '').replace(/^https?:\/\//, '');
  const page = cloudUrl().replace(/\/api\/cloud$/, '') + '/cloud/update/' + latest.version;
  const panel = host ? 'https://' + host + '/admin.html?update=' + encodeURIComponent(latest.version) : '';
  const sent = [];
  for (const to of emails) {
    try {
      const m = await import('./mailer.js');
      if (m.mailerReady()) {
        const r = await m.sendMail({ to, subject: `Bytgon v${latest.version} disponible para tu panel`, html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0f172a"><h2 style="color:#0c36ad;margin:0 0 12px">Bytgon v${latest.version} disponible</h2><p>Hay una versión nueva para tu Bytgon${host ? ' en <b>' + host + '</b>' : ''}.</p>${panel ? '<p><a href="' + panel + '" style="display:inline-block;background:#1247d9;color:#fff;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:12px">Actualizar mi Bytgon ahora</a></p><p style="color:#475569">Se abre tu panel con el aviso ya desplegado: un clic en «Actualizar ahora» y listo.</p>' : '<p>Abre tu panel y pulsa <b>«Actualizar ahora»</b>.</p>'}<p style="color:#475569">Detalles de la versión: <a href="${page}">${page}</a></p></div>`, text: `Nueva versión de Bytgon v${latest.version}.${panel ? ' Actualiza en un clic: ' + panel : ' Abre tu panel y pulsa Actualizar ahora.'} Detalles: ${page}` });
        sent.push({ to, ok: !!(r && r.ok), via: 'resend' });
      } else {
        const id = await cloudIdentity({ domain });
        const r = await cloudCall('mail-update', { method: 'POST', body: { seed_id: id.seed_id, seed_secret: id.seed_secret, to, version: latest.version, domain: host } });
        sent.push({ to, ok: !!(r && r.ok), via: 'bytgon-cloud', code: r && r.code });
      }
    } catch (e) { sent.push({ to, ok: false, error: String(e?.message || e).slice(0, 120) }); }
  }
  return { ok: sent.some((x) => x.ok), sent };
}

/* v176 — AVISO EMPUJADO desde la central (cloud-notify): la central firma seed_id|version|ts con HMAC-SHA256 y clave sha256(seed_secret).
   Aquí tenemos el secreto: derivamos la misma clave y comprobamos firma y frescura (±10 min). Puro, sin red. */
export function verifyCloudNotify({ seed_id = '', version = '', ts = '', sig = '' } = {}) {
  const id = loadIdentity() || {};
  if (!id.seed_id || !id.seed_secret) return { ok: false, code: 'unregistered' };
  if (String(seed_id) !== String(id.seed_id)) return { ok: false, code: 'bad-seed' };
  if (!parseVersion(version)) return { ok: false, code: 'bad-version' };
  const t = Number(ts); if (!t || Math.abs(Date.now() - t) > 10 * 60e3) return { ok: false, code: 'stale' };
  const key = crypto.createHash('sha256').update(String(id.seed_secret)).digest('hex');
  const expect = crypto.createHmac('sha256', key).update(String(id.seed_id) + '|' + String(version) + '|' + String(ts)).digest('hex');
  const a = Buffer.from(String(sig || '')), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, code: 'bad-signature' };
  return { ok: true, version: parseVersion(version) };
}

export function dismiss(version) {
  const st = loadState();
  const v = parseVersion(version) || (st.latest && st.latest.version) || null;
  if (!v) throw err('no hay versión que silenciar', 'nothing', 400);
  st.dismissed = v; saveState(st);
  return { ok: true, dismissed: v };
}

export async function claim({ password = '', version = '', domain = '' } = {}) {
  assertUpdaterLocal('reclamar');
  const st = loadState();
  const target = parseVersion(version) || (st.latest && st.latest.version) || null;
  if (!target) throw err('no hay ninguna versión nueva que reclamar (comprueba primero)', 'nothing', 400);
  const id = await cloudIdentity({ domain });
  const body = { seed_id: id.seed_id, seed_secret: id.seed_secret, version: target, current: currentVersion(), domain: id.domain || guessDomain(domain) };
  if (password) body.password = String(password);
  const r = await cloudCall('updates-claim', { method: 'POST', body });
  if (!r.ok) {
    const code = r.code || (r.status === 403 || r.status === 401 ? 'bad-password' : 'claim');
    if (code === 'unregistered') { const cur = loadIdentity() || {}; delete cur.seed_id; delete cur.seed_secret; delete cur.install_id; saveIdentity(cur); }   // v170.1 — identidad nueva completa: el cloud no reexpide el secreto de un install_id ya registrado
    const msg = code === 'bad-password' ? 'contraseña de actualización incorrecta'
      : code === 'not-found' ? 'esa versión ya no está publicada'
      : code === 'unregistered' ? 'esta instalación no está registrada en el cloud (se registrará de nuevo; inténtalo otra vez)'
      : (r.error || 'el cloud rechazó la reclamación');
    throw err(msg, code, code === 'bad-password' ? 403 : code === 'not-found' ? 404 : 502);
  }
  if (!/^https?:\/\//i.test(String(r.download_url || ''))) throw err('el cloud no devolvió una URL de descarga', 'bad-response', 502);
  const latest = st.latest && st.latest.version === target ? st.latest : {};
  return {
    ok: true, version: target, download_url: String(r.download_url),
    sha256: String(r.sha256 || latest.sha256 || '').toLowerCase(),
    size: Number(r.size || latest.size || 0),
    requires_password: !!latest.requires_password,
  };
}

/* ------------------------------------------------------------------ */
/* 5 · DESCARGA (sha256 verificado, en streaming)                      */
/* ------------------------------------------------------------------ */

export async function download({ download_url, sha256: expect = '', size = 0, version }, onLog = () => {}) {
  const v = parseVersion(version); if (!v) throw err('versión no válida', 'bad-version', 400);
  const dir = abs(STAGING_DIR); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, v + '.zip'); const tmp = file + '.part';
  const r = await fetch(download_url, { signal: AbortSignal.timeout(15 * 60e3), headers: { 'user-agent': 'bytgon-updater/' + UPDATER_VERSION } });
  if (!r.ok || !r.body) throw err('descarga rechazada: HTTP ' + r.status, 'download', 502);
  const h = crypto.createHash('sha256'); let n = 0;
  try {
    await pipeline(Readable.fromWeb(r.body), async function* (src) {
      for await (const chunk of src) { n += chunk.length; if (n > MAX_ZIP_BYTES) throw err('descarga demasiado grande', 'too-big', 502); h.update(chunk); yield chunk; }
    }, fs.createWriteStream(tmp));
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
  const got = h.digest('hex');
  if (expect && got !== expect) { try { fs.unlinkSync(tmp); } catch {} throw err(`sha256 de la descarga no coincide (esperado ${expect.slice(0, 12)}…, recibido ${got.slice(0, 12)}…)`, 'sha256', 502); }
  if (size && n !== size) onLog(`⚠ tamaño recibido ${n} ≠ anunciado ${size} (sha256 correcto: sigo)`);
  fs.renameSync(tmp, file);
  onLog(`descargado ${(n / 1048576).toFixed(1)} MB · sha256 ${got.slice(0, 12)}… ✓`);
  return { file, rel: STAGING_DIR + '/' + v + '.zip', bytes: n, sha256: got };
}

/* ------------------------------------------------------------------ */
/* 6 · LECTOR ZIP (Node puro) + POLÍTICA DE RUTAS                      */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xFFFFFFFF; for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

export function readZipEntries(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw err('zip vacío o truncado', 'bad-zip', 400);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) { if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw err('zip inválido (sin directorio central)', 'bad-zip', 400);
  const total = buf.readUInt16LE(eocd + 10);
  const cdStart = buf.readUInt32LE(eocd + 16);
  if (total === 0xFFFF || cdStart === 0xFFFFFFFF) throw err('zip64 no soportado', 'bad-zip', 400);
  const entries = []; let p = cdStart;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw err('directorio central corrupto', 'bad-zip', 400);
    const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const extAttr = buf.readUInt32LE(p + 38), localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (flags & 1) throw err('zip cifrado no soportado: ' + name, 'bad-zip', 400);
    if (method !== 0 && method !== 8) throw err('método de compresión no soportado en ' + name, 'bad-zip', 400);
    const unixMode = (extAttr >>> 16) & 0xFFFF;
    entries.push({ name, method, crc, csize, usize, localOffset, mode: unixMode & 0o777,
      isDir: name.endsWith('/') || (unixMode & 0xF000) === 0x4000, isSymlink: (unixMode & 0xF000) === 0xA000 });
  }
  return entries;
}
export function zipEntryData(buf, e) {
  const p = e.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== 0x04034b50) throw err('cabecera local corrupta: ' + e.name, 'bad-zip', 400);
  const nlen = buf.readUInt16LE(p + 26), elen = buf.readUInt16LE(p + 28);
  const start = p + 30 + nlen + elen;
  if (start + e.csize > buf.length) throw err('entrada truncada: ' + e.name, 'bad-zip', 400);
  const raw = buf.subarray(start, start + e.csize);
  const data = e.method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }) : Buffer.from(raw);
  if (data.length !== e.usize) throw err('tamaño inesperado en ' + e.name, 'bad-zip', 400);
  if (crc32(data) !== e.crc) throw err('CRC incorrecto en ' + e.name, 'bad-zip', 400);
  return data;
}

/** ruta relativa segura o null */
export function safeRelPath(name) {
  const p = String(name || '').split('\\').join('/');
  if (!p || p.includes('\0') || p.startsWith('/') || /^[a-zA-Z]:/.test(p) || p.startsWith('//')) return null;
  const segs = p.split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return null;
  return p;
}
export function isDeniedPath(p) {
  const first = p.split('/')[0];
  if (first === '.env' || first.startsWith('.env.')) return true;
  return UPDATE_DENY_FIRST.includes(first);
}
/** ¿Puede una actualización escribir esta ruta? (lista dura + manifiesto) */
export function updatePathVerdict(name, M = localManifest()) {
  const p = safeRelPath(name);
  if (!p) return { ok: false, reason: 'ruta no válida' };
  if (isDeniedPath(p)) return { ok: false, reason: 'zona personal protegida' };
  if (p === 'VERSION-SEMILLA.json') return { ok: true, path: p, special: 'version' };
  const c = M.classify(p);
  if (c.cat === 'system' || c.cat === 'optional') return { ok: true, path: p, cat: c.cat, group: c.group || null };
  return { ok: false, reason: 'categoría «' + c.cat + '» (solo sistema y grupos opcionales)' };
}
function evalManifest(code) {
  const mod = { exports: {} };
  new Function('module', 'exports', 'self', 'window', code)(mod, mod.exports, undefined, undefined);
  if (!mod.exports || typeof mod.exports.classify !== 'function') throw new Error('manifiesto sin classify()');
  return mod.exports;
}

/** Abre y JUZGA un zip de actualización: rechaza entero si hay cualquier ruta
 *  prohibida; exige VERSION-SEMILLA.json con versión (y que coincida). */
export function inspectUpdateZip(file, { expectVersion = '' } = {}) {
  const st = fs.statSync(file);
  if (st.size > MAX_ZIP_BYTES) throw err('zip demasiado grande', 'too-big', 400);
  const buf = fs.readFileSync(file);
  const entries = readZipEntries(buf);
  /* v254 · E-4 · firma: antes se ejecutaba el manifiesto que trae el paquete (es código) sin haber comprobado nada, y el único control
     era un sha256 que llegaba en la misma respuesta que el enlace. Ahora, si esta instalación confía en alguna clave de Bytgon, el
     paquete tiene que llevar su firma (en VERSION-SEMILLA.json, que lista cada archivo con su sha256) y cada archivo tiene que estar
     en esa lista; si no, no se instala NADA. Y el manifiesto solo se ejecuta si es el que se firmó. */
  const firma254 = !!(SGF && SGF.exigida());
  if (firma254) {
    const ve = entries.find((e) => e.name === 'VERSION-SEMILLA.json' && !e.isDir);
    if (!ve) throw err('actualización RECHAZADA: no trae VERSION-SEMILLA.json y esta instalación exige la firma de Bytgon. No se ha instalado nada.', 'sin-firma', 400);
    let meta0; try { meta0 = JSON.parse(zipEntryData(buf, ve).toString('utf8')); } catch { throw err('actualización RECHAZADA: VERSION-SEMILLA.json ilegible. No se ha instalado nada.', 'sin-firma', 400); }
    const v0 = SGF.verificar(meta0);
    if (!v0.ok) throw err('actualización RECHAZADA: ' + v0.error + '. No se ha instalado nada.', v0.code || 'firma', 400);
    const dec0 = new Map(); for (const f of (Array.isArray(meta0.files) ? meta0.files : [])) if (f && f.path) dec0.set(String(f.path), String(f.sha256 || '').toLowerCase());
    for (const e of entries) { if (e.isDir || e.name === 'VERSION-SEMILLA.json') continue; if (!/^[a-f0-9]{64}$/.test(dec0.get(e.name) || '')) throw err('actualización RECHAZADA: trae un archivo que la firma no cubre → ' + e.name + '. No se ha instalado nada.', 'firma-archivo', 400); }
    const me = entries.find((e) => e.name === 'assets/bytgon-manifest.js' && !e.isDir);
    if (me && sha256(zipEntryData(buf, me)) !== dec0.get(me.name)) throw err('actualización RECHAZADA: el manifiesto del paquete no es el que se firmó. No se ha instalado nada.', 'firma-archivo', 400);
  }
  let M = null, manifestFromZip = false;
  const mEntry = entries.find((e) => e.name === 'assets/bytgon-manifest.js');
  if (mEntry && !mEntry.isDir) {
    try { M = evalManifest(zipEntryData(buf, mEntry).toString('utf8')); manifestFromZip = true; }
    catch (e) { throw err('el manifiesto que trae la actualización no carga: ' + String(e?.message || e).slice(0, 120), 'bad-manifest', 400); }
  }
  if (!M) M = localManifest();
  const files = []; const rejected = []; const retired = []; let total = 0;
  for (const e of entries) {
    if (e.isDir) continue;
    const v = updatePathVerdict(e.name, M);
    if (!v.ok) { rejected.push({ path: e.name, reason: v.reason }); continue; }
    /* v223 · un archivo retirado que aun así viene en el paquete no se copia (y no por eso se rechaza la actualización entera) */
    if (!v.special && typeof M.isRetired === 'function' && M.isRetired(v.path)) { retired.push(v.path); continue; }
    if (e.isSymlink) { rejected.push({ path: e.name, reason: 'enlace simbólico' }); continue; }
    if (e.usize > MAX_ENTRY_BYTES) { rejected.push({ path: e.name, reason: 'demasiado grande' }); continue; }
    total += e.usize;
    files.push({ ...e, path: v.path, special: v.special || null, cat: v.cat || null, group: v.group || null });
  }
  if (rejected.length) {
    throw err('actualización RECHAZADA: trae rutas no permitidas → ' + rejected.slice(0, 5).map((r) => `${r.path} (${r.reason})`).join(' · ') + (rejected.length > 5 ? ` · +${rejected.length - 5} más` : ''), 'forbidden-path', 400, { rejected });
  }
  const vEntry = files.find((f) => f.special === 'version');
  if (!vEntry) throw err('la actualización no trae VERSION-SEMILLA.json', 'no-version', 400);
  let meta; try { meta = JSON.parse(zipEntryData(buf, vEntry).toString('utf8')); } catch { throw err('VERSION-SEMILLA.json de la actualización ilegible', 'no-version', 400); }
  const version = parseVersion(meta && meta.version);
  if (!version) throw err('la actualización no declara una versión válida', 'no-version', 400);
  if (expectVersion && compareVersions(version, expectVersion) !== 0) throw err(`la actualización dice ser v${version} pero se reclamó v${expectVersion}`, 'version-mismatch', 400);
  const declared = new Map();
  if (Array.isArray(meta.files)) for (const f of meta.files) if (f && f.path) declared.set(String(f.path), f);
  return { buf, entries, files, meta, version, declared, manifestFromZip, total, retired, firma: firma254 ? 'comprobada' : 'no-exigida' };   /* v254 · E-4 · resultado */
}

/* ------------------------------------------------------------------ */
/* 7 · STAGING, node --check, COPIA DE SEGURIDAD, COPIA ATÓMICA        */
/* ------------------------------------------------------------------ */

function stagingDir(version) { return abs(path.join(STAGING_DIR, version)); }

/** Extrae los archivos permitidos a updates/staging/<v>/ (verificando el sha256
 *  declarado por el release para cada uno). */
export function stageUpdate(insp, onLog = () => {}) {
  const dir = stagingDir(insp.version);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const staged = [];
  for (const f of insp.files) {
    if (f.special === 'version') continue;
    const data = zipEntryData(insp.buf, f);
    const sum = sha256(data);
    const d = insp.declared.get(f.path);
    if (d && d.sha256 && String(d.sha256).toLowerCase() !== sum) throw err(`sha256 de ${f.path} no coincide con el declarado por el release`, 'sha256-file', 400);
    const dest = path.join(dir, f.path);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
    staged.push({ path: f.path, size: data.length, sha256: sum, staged: dest, cat: f.cat, group: f.group });
  }
  onLog(`extraídos ${staged.length} archivos en ${STAGING_DIR}/${insp.version}/`);
  return { version: insp.version, dir, files: staged, meta: insp.meta };
}

/** node --check de TODO .js/.mjs/.cjs del staging (en paralelo, 4 a la vez) */
export async function nodeCheckStaged(staged, onLog = () => {}) {
  const js = staged.files.filter((f) => /\.(js|mjs|cjs)$/i.test(f.path) && !/\.min\.js$/i.test(f.path));
  const failures = []; let checked = 0, skipped = 0, i = 0;
  const worker = async () => {
    while (i < js.length) {
      const f = js[i++];
      try {
        const head = fs.readFileSync(f.staged, 'utf8').slice(0, 4000);
        if (NOT_JS_HEADER.test(head)) { skipped++; continue; }
      } catch {}
      const r = await new Promise((res) => {
        const ch = spawn(process.execPath, ['--check', f.staged], { stdio: ['ignore', 'ignore', 'pipe'] });
        let e = ''; ch.stderr.on('data', (d) => { e += d; });
        const t = setTimeout(() => { try { ch.kill('SIGKILL'); } catch {} }, 30000);
        ch.on('close', (code) => { clearTimeout(t); res({ code, stderr: e }); });
        ch.on('error', (x) => { clearTimeout(t); res({ code: 1, stderr: String(x?.message || x) }); });
      });
      checked++;
      if (r.code !== 0) failures.push({ path: f.path, error: String(r.stderr || '').split('\n').filter(Boolean).slice(0, 3).join(' ').slice(0, 300) });
      if (checked % 50 === 0) onLog(`node --check … ${checked}/${js.length}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, os.cpus().length)) }, worker));
  onLog(`node --check: ${checked} js comprobados${skipped ? ` (+${skipped} .js que no son JS, saltados)` : ''} · ${failures.length} fallos`);
  return { ok: failures.length === 0, checked, skipped, failures };
}

function fileMode(file) { try { return fs.statSync(file).mode & 0o777; } catch { return null; } }
function defaultMode(p) { return /\.(sh|command)$/i.test(p) ? 0o755 : 0o644; }
function atomicCopy(src, dest, mode) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.bytgon-upd-tmp';
  fs.copyFileSync(src, tmp);
  try { fs.chmodSync(tmp, mode); } catch {}
  fs.renameSync(tmp, dest);
}

/** Qué cambia de verdad (sha256 igual → no se toca) */
export function planCopy(staged, onLog = () => {}) {
  const changed = [], unchanged = [];
  for (const f of staged.files) {
    const dest = abs(f.path);
    const existed = fs.existsSync(dest);
    if (existed) {
      let same = false; try { same = fs.statSync(dest).isFile() && sha256File(dest) === f.sha256; } catch {}
      if (same) { unchanged.push(f); continue; }
    }
    changed.push({ ...f, existed, mode: existed ? (fileMode(dest) ?? defaultMode(f.path)) : defaultMode(f.path) });
  }
  const vExisted = fs.existsSync(abs('VERSION-SEMILLA.json'));
  changed.push({ path: 'VERSION-SEMILLA.json', existed: vExisted, mode: vExisted ? (fileMode(abs('VERSION-SEMILLA.json')) ?? 0o644) : 0o644, special: 'version', staged: null });
  onLog(`cambian ${changed.length - 1} archivos · ${unchanged.length} ya idénticos`);
  return { version: staged.version, changed, unchanged, meta: staged.meta };
}

export function backupDirFor(version) { return abs(path.join(BACKUP_ROOT, 'update-' + version)); }

/** Copia de seguridad de cada archivo que se va a sobrescribir + manifest.json + files.txt */
export function makeBackup(version, plan, onLog = () => {}) {
  const dir = backupDirFor(version);
  if (fs.existsSync(dir)) fs.renameSync(dir, dir + '.' + Date.now().toString(36));
  fs.mkdirSync(dir, { recursive: true });
  const files = []; let copied = 0;
  for (const f of plan.changed) {
    if (f.existed) { const src = abs(f.path); const dst = path.join(dir, f.path); fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); try { fs.chmodSync(dst, f.mode); } catch {} copied++; }
    files.push({ path: f.path, existed: !!f.existed, mode: f.mode });
  }
  const manifest = { version, prev_version: currentVersion(), at: nowIso(), root: ROOT(), files };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  fs.writeFileSync(path.join(dir, 'files.txt'), files.map((f) => `${f.existed ? 1 : 0}\t${f.path}`).join('\n') + '\n');
  onLog(`copia de seguridad: ${copied} archivos en ${BACKUP_ROOT}/update-${version}/`);
  return dir;
}

export function copyFiles(plan, onLog = () => {}) {
  let n = 0;
  for (const f of plan.changed) {
    if (f.special === 'version') continue;
    atomicCopy(f.staged, abs(f.path), f.mode);
    n++;
    if (n % 100 === 0) onLog(`copiando… ${n}`);
  }
  onLog(`copiados ${n} archivos (tmp + rename)`);
  return n;
}

/* v254 · E-4 · npm: el «npm install» de una actualización corre SIN las claves de la casa en su entorno (antes heredaba todo el .env y
   cualquier guion de instalación de una dependencia podía leerlas). Solo pasa lo que npm necesita para trabajar. */
export function npmEnv254() {
  const keep = /^(PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|LC_[A-Z]+|TZ|TMPDIR|TEMP|TMP|NODE_ENV|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|HTTPS?_PROXY|NO_PROXY|https?_proxy|no_proxy|npm_config_[a-z_]+|NPM_CONFIG_[A-Z_]+|XDG_[A-Z_]+|FFMPEG_[A-Z_]+|PUPPETEER_[A-Z_]+)$/;
  const out = {}; for (const [k, v] of Object.entries(process.env)) if (keep.test(k) && v != null) out[k] = v;
  out.CI = '1'; return out;
}
export function npmInstall(onLog = () => {}) {
  onLog('package.json cambió → npm install --omit=dev … (puede tardar)');
  const r = spawnSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: ROOT(), timeout: 15 * 60e3, encoding: 'utf8', env: npmEnv254() });
  if (r.error || r.status !== 0) { onLog('⚠ npm install no terminó bien (Bytgon arranca igual; reintenta luego a mano): ' + String(r.error?.message || r.stderr || '').slice(0, 200)); return { ok: false }; }
  onLog('npm install ✓');
  return { ok: true };
}

export function writeVersionFile(version, meta = {}, plan = null) {
  const prev = readJson('VERSION-SEMILLA.json', null);
  const base = (prev && typeof prev === 'object') ? prev : { semilla: 1 };
  const out = {
    ...base, version, updated_at: nowIso(), from_version: base.version || currentVersion(),
    update: { notes: String(meta.notes || '').slice(0, 4000), built_at: meta.built_at || null, files_in_release: Array.isArray(meta.files) ? meta.files.length : null, files_applied: plan ? plan.changed.length - 1 : null },
  };
  writeJson('VERSION-SEMILLA.json', out);
  return out;
}

function cleanupStaging(version) {
  try { fs.rmSync(stagingDir(version), { recursive: true, force: true }); } catch {}
  try {
    const dir = abs(STAGING_DIR);
    const zips = fs.readdirSync(dir).filter((n) => n.endsWith('.zip')).map((n) => ({ n, t: fs.statSync(path.join(dir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const z of zips.slice(2)) fs.unlinkSync(path.join(dir, z.n));
  } catch {}
}

/* ------------------------------------------------------------------ */
/* 8 · RESTAURAR (copia de seguridad → árbol)                          */
/* ------------------------------------------------------------------ */

export function listBackups() {
  const dir = abs(BACKUP_ROOT);
  let names = []; try { names = fs.readdirSync(dir).filter((n) => /^update-/.test(n)); } catch { return []; }
  const out = [];
  for (const n of names) {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, n, 'manifest.json'), 'utf8'));
      out.push({ dir: n, version: m.version, prev_version: m.prev_version, at: m.at, files: (m.files || []).length, restorable: n === 'update-' + m.version });
    } catch {}
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export function restoreBackup(version, onLog = () => {}) {
  const v = parseVersion(version); if (!v) throw err('versión no válida', 'bad-version', 400);
  const dir = backupDirFor(v);
  let m; try { m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); } catch { throw err(`no hay copia de seguridad de v${v} (${BACKUP_ROOT}/update-${v}/manifest.json)`, 'no-backup', 404); }
  let restored = 0, removed = 0;
  for (const f of m.files || []) {
    const p = safeRelPath(f.path); if (!p) continue;
    const dest = abs(p);
    if (f.existed) { const src = path.join(dir, p); if (!fs.existsSync(src)) { onLog('⚠ falta en la copia: ' + p); continue; } atomicCopy(src, dest, f.mode || defaultMode(p)); restored++; }
    else { try { fs.unlinkSync(dest); removed++; } catch {} }
  }
  onLog(`restaurados ${restored} archivos · retirados ${removed} nuevos (v${v} → v${m.prev_version || '?'})`);
  return { ok: true, version: v, prev_version: m.prev_version || null, restored, removed };
}

/* ------------------------------------------------------------------ */
/* 9 · REINICIO DESACOPLADO (scripts/aplicar-update.sh)                */
/* ------------------------------------------------------------------ */

function envPort() { try { const m = /^PORT=(\d+)/m.exec(fs.readFileSync(abs('.env'), 'utf8')); return m ? m[1] : ''; } catch { return ''; } }
function unitMatchesRoot(root) {
  try {
    const r = spawnSync('systemctl', ['show', 'bytgon', '-p', 'LoadState', '-p', 'ExecStart', '-p', 'WorkingDirectory'], { encoding: 'utf8', timeout: 5000 });
    const t = String(r.stdout || '');
    if (!/LoadState=loaded/.test(t)) return false;
    const real = fs.realpathSync(root);
    return t.includes(real + '/server.js') || t.includes('WorkingDirectory=' + real + '\n');
  } catch { return false; }
}

/** Lanza el script FUERA del proceso (y fuera del cgroup del servicio: systemd-run
 *  cuando somos root y la unidad «bytgon» es la de esta raíz; si no, setsid). */
export function launchRestart(version, { noRevert = false } = {}) {
  if (process.env.BYTGON_UPDATE_NO_RESTART === '1') return { via: 'none', skipped: true };
  const root = ROOT();
  const script = path.join(root, 'scripts', 'aplicar-update.sh');
  if (!fs.existsSync(script)) throw err('falta scripts/aplicar-update.sh', 'no-script', 500);
  const port = String(process.env.PORT || envPort() || 4000);
  const args = [script, version]; if (noRevert) args.push('--sin-revertir');
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  if (isRoot && unitMatchesRoot(root)) {
    const unit = 'bytgon-update-' + version.split('.').join('-') + '-' + Date.now().toString(36);
    const r = spawnSync('systemd-run', ['--unit', unit, '--collect', '--quiet',
      '--setenv', 'BYTGON_PROJECT_ROOT=' + root, '--setenv', 'BYTGON_PORT=' + port,
      '--setenv', 'PATH=' + (process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'),
      '/usr/bin/env', 'bash', ...args], { timeout: 15000, encoding: 'utf8' });
    if (!r.error && r.status === 0) return { via: 'systemd-run', unit };
  }
  const logFile = abs(`.bytgon-sync/update-${version}.log`);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const out = fs.openSync(logFile, 'a');
  const child = spawn('bash', args, { cwd: root, env: { ...process.env, BYTGON_PROJECT_ROOT: root, BYTGON_PORT: port }, detached: true, stdio: ['ignore', out, out] });
  child.on('error', (e) => { try { fs.appendFileSync(logFile, `[updater] no pude lanzar el script: ${e?.message || e}\n`); } catch {} });   // sin bash (Windows): no tumba el servidor
  child.unref();
  try { fs.closeSync(out); } catch {}
  return { via: 'detached', pid: child.pid };
}

/* ------------------------------------------------------------------ */
/* 10 · APLICAR (trabajo en segundo plano) · ROLLBACK · STATUS         */
/* ------------------------------------------------------------------ */

let _job = null;
export function currentJob() { return _job; }

export async function startApply({ password = '', domain = '', version = '' } = {}) {
  assertUpdaterLocal('aplicar');
  if (isPublisher()) throw err('esta instalación es la CENTRAL publicadora: no se auto-actualiza', 'publisher', 400);
  if (_job) throw err('ya hay una actualización en marcha (v' + _job.version + ')', 'busy', 409);
  const st = loadState();
  const target = parseVersion(version) || (st.latest && st.latest.version) || null;
  if (!target) throw err('no hay ninguna versión nueva (comprueba primero)', 'nothing', 400);
  /* la reclamación es SÍNCRONA: la contraseña se valida aquí y la respuesta es inmediata */
  const c = await claim({ password, version: target, domain });
  const job = _job = { version: target, stage: 'claim', started_at: nowIso(), log: [], from: currentVersion() };
  const log = (m) => { job.log.push(`[${new Date().toLocaleTimeString()}] ${m}`); if (job.log.length > 300) job.log.shift(); };
  const stage = (s) => { job.stage = s; writeResult({ version: target, from: job.from, ok: null, stage: s, error: null }); };
  (async () => {
    let backupDir = null, applied = false;
    try {
      stage('claim'); log(`✓ v${target} reclamada al cloud`);
      stage('downloading'); const dl = await download({ ...c, version: target }, log);
      stage('verifying');
      const insp = inspectUpdateZip(dl.file, { expectVersion: target });
      log(insp.firma === 'comprobada' ? '🔏 firma de Bytgon comprobada ✓' : '⚠ esta instalación aún no comprueba firmas (no tiene ninguna clave de Bytgon)');   /* v254 · E-4 · registro */
      log(`zip verificado: ${insp.files.length} archivos${insp.manifestFromZip ? ' · con manifiesto nuevo' : ''}${insp.retired && insp.retired.length ? ` · ${insp.retired.length} retirados que no se copian` : ''}`);
      const staged = stageUpdate(insp, log);
      const chk = await nodeCheckStaged(staged, log);
      if (!chk.ok) throw err('node --check falló: ' + chk.failures.slice(0, 3).map((f) => `${f.path} → ${f.error}`).join(' · '), 'syntax', 400);
      stage('backup');
      const plan = planCopy(staged, log);
      backupDir = makeBackup(target, plan, log);
      stage('applying'); applied = true;
      copyFiles(plan, log);
      if (plan.changed.some((f) => f.path === 'package.json')) { stage('npm'); npmInstall(log); }
      writeVersionFile(target, insp.meta, plan);
      log(`VERSION-SEMILLA.json → v${target}`);
      const st2 = loadState(); Object.assign(st2, { latest: null, checked_at: null, current: target, dismissed: null }); saveState(st2);
      if (process.env.BYTGON_UPDATE_NO_RESTART === '1') {
        writeResult({ version: target, from: job.from, ok: true, stage: 'done', restarted: false, files: plan.changed.length - 1, backup: BACKUP_ROOT + '/update-' + target, note: 'BYTGON_UPDATE_NO_RESTART=1: aplicado sin reiniciar' });
        log('✅ aplicado sin reiniciar (BYTGON_UPDATE_NO_RESTART=1)');
      } else {
        stage('restarting');
        const r = launchRestart(target);
        log(`reinicio lanzado (${r.via}) — el script comprueba /api/ping y revierte si falla`);
      }
    } catch (e) {
      const msg = String(e?.message || e).slice(0, 400);
      log('✕ ' + msg);
      let reverted = false;
      if (applied && backupDir) { try { restoreBackup(target, log); reverted = true; } catch (e2) { log('✕ no pude revertir: ' + String(e2?.message || e2)); } }
      writeResult({ version: target, from: job.from, ok: false, stage: job.stage, error: msg, code: e?.code || 'error', reverted });
    } finally {
      _job = null;
      cleanupStaging(target);
    }
  })();
  return { ok: true, started: true, version: target, requires_password: c.requires_password };
}

export function rollback(version, { restart = true } = {}) {
  assertUpdaterLocal('revertir');
  if (_job) throw err('hay una actualización en marcha', 'busy', 409);
  const log = [];
  const r = restoreBackup(version, (m) => log.push(m));
  /* v223 · lo que se guardó aparte al llegar a esa versión vuelve a su sitio: la versión anterior puede nombrarlo */
  let aparte = 0;
  try { const d = RET.deshacerVersion({ root: ROOT(), version: r.version, onLog: (m) => log.push(m) }); aparte = d.devueltos || 0; }
  catch (e) { log.push('⚠ no pude devolver lo guardado aparte: ' + String(e?.message || e).slice(0, 160)); }
  const st = loadState(); Object.assign(st, { latest: null, checked_at: null, current: currentVersion() }); saveState(st);
  let launched = { via: 'none', skipped: true };
  if (restart) { try { launched = launchRestart(r.version, { noRevert: true }); } catch (e) { log.push('⚠ ' + e.message); } }
  writeResult({ version: r.version, ok: true, stage: 'rolled-back', restored: r.restored, removed: r.removed, aparte, prev_version: r.prev_version, restarted: launched.via !== 'none', error: null });
  return { ...r, aparte, restart: launched, log };
}

export function status() {
  const current = currentVersion();
  const st = loadState();
  const result = readResult();
  const job = _job ? { version: _job.version, stage: _job.stage, started_at: _job.started_at, from: _job.from, log: _job.log.slice(-40) } : null;
  const busyResult = !!(result && result.ok === null && STAGES.includes(result.stage) && Date.now() - Date.parse(result.at || 0) < 15 * 60e3);
  return {
    ok: true, ...summarize(st, current, true), current, publisher: isPublisher(), cloud_url: cloudUrl(),
    identity: publicIdentity(), applying: job, busy: !!job || busyResult, result, backups: listBackups().slice(0, 10),
    no_restart: process.env.BYTGON_UPDATE_NO_RESTART === '1', updater: UPDATER_VERSION, updater_build: UPDATER_BUILD,
    aparte: (() => { try { return RET.leerEstado(ROOT()).ultimo; } catch { return null; } })(),   /* v223 · la última pasada de «guardar aparte» */
  };
}
