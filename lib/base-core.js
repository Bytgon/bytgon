// lib/base-core.js — 🧡 BYTGON BASE · El cimiento nativo (v163)
// ============================================================================
// El «Firebase de la casa»: backend propio para las apps de los usuarios,
// viviendo 100% en la CENTRAL (VPS/Desktop), sin ninguna cuenta externa.
// Pilares (los mismos que las apps reales de bytgon-game-world usan hoy):
//
//   · PROYECTOS   — cada app tiene su proyecto con su apiKey y su modo:
//                   'native' (todo aquí) o 'firebase' (externo, como siempre).
//   · AUTH        — usuarios finales con email+contraseña y/o código de 6
//                   dígitos al correo (sin contraseña). JWT RS256 firmado con
//                   la MISMA identidad local de la casa (lib/desktop-local.js)
//                   pero con audiencia 'bytgon-base:<proyecto>' → un token de
//                   app JAMÁS vale como token de admin (aud/iss distintos).
//   · DB          — base documental estilo Firestore: colecciones y docs
//                   (subcolecciones incluidas: threads/t1/messages), consultas
//                   where/orderBy/limit, count, sentinelas (serverTimestamp,
//                   increment, arrayUnion/Remove, deleteField) y TIEMPO REAL
//                   por journal + SSE (api/base.js action=watch).
//   · STORAGE     — archivos por proyecto con reglas (carpeta del usuario,
//                   tamaño y tipo), URLs públicas o autenticadas.
//   · REGLAS      — presets sencillos inspirados en las firestore.rules
//                   reales de la casa: public / auth / owner / self / admin /
//                   none / flag:<campo>, con immutable y maxBytes.
//
// Reglas de la casa respetadas:
//   · JAMÁS en Vercel/serverless (assertBaseLocal) — honestidad total.
//   · Rutas selladas dentro de data/base/<proyecto> (nada de .. ni absolutas).
//   · Escrituras atómicas (tmp+rename) y papelera propia antes de borrar.
//   · Cero dependencias nuevas. Español para el usuario.
//   · data/base/ está en .gitignore y bloqueado como estático (server.js
//     v163): los datos de los usuarios finales no viajan a GitHub ni se
//     sirven por accidente.
// Lo usan: api/base.js (API pública para apps), api/base-admin.js (panel
// base-lab.html del dueño) y assets/bytgon-base.js (SDK + compat Firebase).
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { isServerless, envLabel } from './vps-detect.js';
import { getLocalIdentity } from './desktop-local.js';

export const BASE_DIR = 'data/base';
const TOKEN_TTL = 60 * 60;               // 1 h access token
const REFRESH_DAYS = 90;                 // refresh tokens
const CODE_TTL_MS = 10 * 60 * 1000;      // códigos de 6 dígitos
const CODE_RESEND_MS = 60 * 1000;        // mínimo entre envíos por email
const CODE_MAX_TRIES = 5;

/* ------------------------------------------------------------------ */
/* entorno y rutas selladas                                            */
/* ------------------------------------------------------------------ */

export function baseRoot() {
  return process.env.BYTGON_PROJECT_ROOT || process.cwd();
}

export function assertBaseLocal(op = 'bytgon-base') {
  if (isServerless()) {
    const e = new Error(`🧡 Bytgon Base vive en tu CENTRAL (VPS/Desktop) y "${op}" llegó a ${envLabel()} (serverless, sin disco persistente). Abre esta app/panel desde el dominio de tu VPS.`);
    e.code = 'NOT_LOCAL';
    e.status = 400;
    throw e;
  }
}

function absOf(...rel) {
  const clean = rel.join('/').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (clean.includes('..')) return null;
  const root = path.normalize(baseRoot());
  const abs = path.normalize(path.join(root, clean));
  if (!abs.startsWith(root)) return null;
  return abs;
}

function readJson(file, fb = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fb; }
}

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function writeBufAtomic(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}

const nowIso = () => new Date().toISOString();
const rand = (n = 24) => crypto.randomBytes(n).toString('base64url');

/* papelera propia de Base: antes de borrar, se aparta (recuperable) */
function baseTrash(pid, relInsideProject, abs) {
  try {
    if (!fs.existsSync(abs)) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const dest = absOf(BASE_DIR, pid, '.trash', ts + '__' + relInsideProject.split('/').join('__'));
    if (!dest) return null;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(abs, dest);
    return dest;
  } catch { return null; }
}

/* mutex por proyecto (proceso único del VPS): serializa escrituras JSON */
const _locks = new Map();
export async function withProjectLock(pid, fn) {
  const prev = _locks.get(pid) || Promise.resolve();
  let release;
  const next = new Promise((r) => { release = r; });
  _locks.set(pid, prev.then(() => next));
  await prev;
  try { return await fn(); }
  finally { release(); if (_locks.get(pid) === next) _locks.delete(pid); }
}

/* ------------------------------------------------------------------ */
/* PROYECTOS                                                           */
/* ------------------------------------------------------------------ */

function projectsFile() { return absOf(BASE_DIR, 'projects.json'); }

const PID_RE = /^[a-z0-9][a-z0-9\-]{1,48}$/;
export function sanitizeProjectId(s) {
  const v = String(s || '').trim().toLowerCase().replace(/[^a-z0-9\-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return PID_RE.test(v) ? v : '';
}

export function loadProjects() {
  const data = readJson(projectsFile(), null);
  if (!data || typeof data !== 'object' || !Array.isArray(data.projects)) {
    return { v: 1, createdAt: nowIso(), projects: [] };
  }
  return data;
}

function saveProjects(data) { writeJsonAtomic(projectsFile(), data); return data; }

const DEFAULT_LIMITS = { maxDocBytes: 256 * 1024, maxUploadBytes: 25 * 1024 * 1024, maxQueryLimit: 500 };

export function getProject(pid) {
  const id = sanitizeProjectId(pid);
  if (!id) return null;
  return loadProjects().projects.find((p) => p.id === id) || null;
}

export async function createProject({ id, name }) {
  assertBaseLocal('crear proyecto');
  const pid = sanitizeProjectId(id || name);
  if (!pid) throw Object.assign(new Error('ID de proyecto inválido (usa minúsculas, números y guiones, 2-48).'), { status: 400 });
  return withProjectLock('_projects', async () => {
    const data = loadProjects();
    if (data.projects.some((p) => p.id === pid)) throw Object.assign(new Error(`Ya existe el proyecto "${pid}".`), { status: 409 });
    const project = {
      id: pid,
      name: String(name || pid).slice(0, 80),
      createdAt: nowIso(),
      mode: 'native',                       // 'native' | 'firebase' (externo)
      apiKey: 'bb_' + rand(24),
      firebaseConfig: null,                 // si mode='firebase': config pegada por el dueño
      auth: { allowSignup: true, codeLogin: true, adminUids: [] },
      limits: { ...DEFAULT_LIMITS },
    };
    data.projects.push(project);
    saveProjects(data);
    // reglas por defecto sensatas (las de la casa)
    writeJsonAtomic(rulesFile(pid), defaultRules());
    return project;
  });
}

export async function updateProject(pid, patch = {}) {
  assertBaseLocal('actualizar proyecto');
  return withProjectLock('_projects', async () => {
    const data = loadProjects();
    const p = data.projects.find((x) => x.id === sanitizeProjectId(pid));
    if (!p) throw Object.assign(new Error('Proyecto no encontrado.'), { status: 404 });
    if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim().slice(0, 80);
    if (patch.mode === 'native' || patch.mode === 'firebase') p.mode = patch.mode;
    if (patch.firebaseConfig !== undefined) {
      p.firebaseConfig = (patch.firebaseConfig && typeof patch.firebaseConfig === 'object') ? patch.firebaseConfig : null;
    }
    if (patch.auth && typeof patch.auth === 'object') {
      if (typeof patch.auth.allowSignup === 'boolean') p.auth.allowSignup = patch.auth.allowSignup;
      if (typeof patch.auth.codeLogin === 'boolean') p.auth.codeLogin = patch.auth.codeLogin;
      if (Array.isArray(patch.auth.adminUids)) p.auth.adminUids = patch.auth.adminUids.map(String).slice(0, 50);
    }
    if (patch.limits && typeof patch.limits === 'object') {
      for (const k of Object.keys(DEFAULT_LIMITS)) {
        const v = Number(patch.limits[k]);
        if (Number.isFinite(v) && v > 0) p.limits[k] = Math.floor(v);
      }
    }
    saveProjects(data);
    return p;
  });
}

export async function rotateProjectKey(pid) {
  assertBaseLocal('rotar clave');
  return withProjectLock('_projects', async () => {
    const data = loadProjects();
    const p = data.projects.find((x) => x.id === sanitizeProjectId(pid));
    if (!p) throw Object.assign(new Error('Proyecto no encontrado.'), { status: 404 });
    p.apiKey = 'bb_' + rand(24);
    saveProjects(data);
    return p;
  });
}

export async function deleteProject(pid) {
  assertBaseLocal('borrar proyecto');
  return withProjectLock('_projects', async () => {
    const data = loadProjects();
    const id = sanitizeProjectId(pid);
    const idx = data.projects.findIndex((x) => x.id === id);
    if (idx < 0) throw Object.assign(new Error('Proyecto no encontrado.'), { status: 404 });
    data.projects.splice(idx, 1);
    saveProjects(data);
    // el árbol del proyecto entero va a la papelera de Base (recuperable)
    const dir = absOf(BASE_DIR, id);
    let trashed = null;
    if (dir && fs.existsSync(dir)) {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const dest = absOf(BASE_DIR, '.trash-projects', ts + '__' + id);
      if (dest) { fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.renameSync(dir, dest); trashed = dest; }
    }
    return { ok: true, deleted: id, trashed: !!trashed };
  });
}

export function checkApiKey(project, key) {
  const a = Buffer.from(String(key || ''));
  const b = Buffer.from(String(project?.apiKey || ''));
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/* info pública del proyecto (para el SDK — sin secretos del servidor) */
export function publicProjectConfig(p) {
  return {
    projectId: p.id,
    name: p.name,
    mode: p.mode,
    firebase: p.mode === 'firebase' ? (p.firebaseConfig || null) : null,
    auth: { allowSignup: !!p.auth?.allowSignup, codeLogin: !!p.auth?.codeLogin },
  };
}

/* ------------------------------------------------------------------ */
/* USUARIOS + JWT                                                      */
/* ------------------------------------------------------------------ */

function usersFile(pid) { return absOf(BASE_DIR, pid, 'users.json'); }

function loadUsers(pid) {
  const d = readJson(usersFile(pid), null);
  if (!d || !Array.isArray(d.users)) return { v: 1, users: [] };
  return d;
}
function saveUsers(pid, d) { writeJsonAtomic(usersFile(pid), d); }

const normEmail = (e) => String(e || '').trim().toLowerCase();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function timingEq(a, b) {
  const aa = Buffer.from(String(a || '')); const bb = Buffer.from(String(b || ''));
  return aa.length === bb.length && aa.length > 0 && crypto.timingSafeEqual(aa, bb);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    uid: u.uid, email: u.email, displayName: u.name || null, photoURL: u.photoURL || null,
    emailVerified: !!u.verified, disabled: !!u.disabled, providers: u.providers || [],
    createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null,
  };
}

export async function createUser(pid, { email, password, name, verified = false, provider = 'password' }) {
  assertBaseLocal('crear usuario');
  const e = normEmail(email);
  if (!EMAIL_RE.test(e)) throw Object.assign(new Error('Email inválido.'), { status: 400 });
  if (password !== undefined && password !== null && String(password).length > 0 && String(password).length < 6) {
    throw Object.assign(new Error('La contraseña debe tener al menos 6 caracteres.'), { status: 400 });
  }
  return withProjectLock(pid, async () => {
    const d = loadUsers(pid);
    if (d.users.some((u) => u.emailLower === e)) throw Object.assign(new Error('Ese email ya está registrado.'), { status: 409, code: 'email-already-in-use' });
    const u = {
      uid: 'u_' + rand(14),
      email: String(email).trim(), emailLower: e,
      name: String(name || '').slice(0, 80) || null, photoURL: null,
      verified: !!verified, disabled: false,
      providers: [provider],
      createdAt: nowIso(), lastLoginAt: null,
      refresh: [],
    };
    if (password) { u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPassword(password, u.salt); }
    d.users.push(u);
    saveUsers(pid, d);
    return u;
  });
}

export function findUserByEmail(pid, email) {
  const e = normEmail(email);
  return loadUsers(pid).users.find((u) => u.emailLower === e) || null;
}
export function getUser(pid, uid) {
  return loadUsers(pid).users.find((u) => u.uid === String(uid)) || null;
}
export function listUsers(pid, { q = '', limit = 200 } = {}) {
  let list = loadUsers(pid).users;
  const s = String(q || '').trim().toLowerCase();
  if (s) list = list.filter((u) => u.emailLower.includes(s) || String(u.name || '').toLowerCase().includes(s) || u.uid.includes(s));
  return list.slice(0, Math.max(1, Math.min(1000, limit))).map(publicUser);
}

export async function mutateUser(pid, uid, fn) {
  assertBaseLocal('modificar usuario');
  return withProjectLock(pid, async () => {
    const d = loadUsers(pid);
    const u = d.users.find((x) => x.uid === String(uid));
    if (!u) throw Object.assign(new Error('Usuario no encontrado.'), { status: 404 });
    const r = fn(u, d);
    saveUsers(pid, d);
    return r === undefined ? u : r;
  });
}

export async function deleteUser(pid, uid) {
  assertBaseLocal('borrar usuario');
  return withProjectLock(pid, async () => {
    const d = loadUsers(pid);
    const before = d.users.length;
    d.users = d.users.filter((x) => x.uid !== String(uid));
    if (d.users.length === before) throw Object.assign(new Error('Usuario no encontrado.'), { status: 404 });
    saveUsers(pid, d);
    return { ok: true };
  });
}

export function verifyUserPassword(pid, email, password) {
  const u = findUserByEmail(pid, email);
  if (!u || u.disabled || !u.hash || !password) return null;
  let calc; try { calc = hashPassword(password, u.salt); } catch { return null; }
  return timingEq(calc, u.hash) ? u : null;
}

/* ---- tokens de sesión (JWT RS256 con la identidad local de la casa) ---- */

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const b64urlToBuf = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

export function mintBaseToken(project, user, ttl = TOKEN_TTL) {
  const id = getLocalIdentity();
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: id.kid, typ: 'JWT' };
  const payload = {
    iss: 'bytgon-base/' + project.id,
    aud: 'bytgon-base:' + project.id,
    sub: user.uid, uid: user.uid,
    email: user.email, email_verified: !!user.verified,
    name: user.name || undefined,
    iat: now, exp: now + ttl,
  };
  const signing = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signing); signer.end();
  return signing + '.' + b64url(signer.sign(id.privateKeyPem));
}

export function verifyBaseToken(project, jwt) {
  try {
    const parts = String(jwt || '').split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
    const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
    const id = getLocalIdentity();
    if (header.kid !== id.kid) return null;
    const v = crypto.createVerify('RSA-SHA256');
    v.update(parts[0] + '.' + parts[1]); v.end();
    if (!v.verify(crypto.createPublicKey(id.publicKeyPem), b64urlToBuf(parts[2]))) return null;
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp < now) return null;
    if (payload.aud !== 'bytgon-base:' + project.id) return null;
    if (payload.iss !== 'bytgon-base/' + project.id) return null;
    return payload;
  } catch { return null; }
}

/* refresh tokens: 'br.<uid>.<secreto>' — solo se guarda su HMAC.
   Separador '.' porque uid y secreto son base64url (pueden llevar '_' y '-',
   pero JAMÁS un punto) → el parseo es inequívoco. */
function refreshHmac(secret) {
  let key = '';
  try { key = getLocalIdentity().secret; } catch {}
  return crypto.createHmac('sha256', 'bytgon-base|' + key).update(String(secret)).digest('hex');
}

export async function issueRefreshToken(pid, user, ua = '') {
  const secret = rand(32);
  const token = `br.${user.uid}.${secret}`;
  await mutateUser(pid, user.uid, (u) => {
    u.refresh = (u.refresh || []).slice(-9);
    u.refresh.push({ id: rand(6), hash: refreshHmac(secret), createdAt: nowIso(), ua: String(ua || '').slice(0, 120) });
    u.lastLoginAt = nowIso();
  });
  return token;
}

export function verifyRefreshToken(pid, token) {
  const m = /^br\.(u_[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ''));
  if (!m) return null;
  const u = getUser(pid, m[1]);
  if (!u || u.disabled) return null;
  const h = refreshHmac(m[2]);
  return (u.refresh || []).some((r) => timingEq(r.hash, h)) ? u : null;
}

export async function revokeRefreshToken(pid, token) {
  const m = /^br\.(u_[A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(token || ''));
  if (!m) return { ok: false };
  const h = refreshHmac(m[2]);
  try {
    await mutateUser(pid, m[1], (u) => { u.refresh = (u.refresh || []).filter((r) => !timingEq(r.hash, h)); });
    return { ok: true };
  } catch { return { ok: false }; }
}

/* ---- códigos de 6 dígitos (login sin contraseña / verificar / reset) ---- */

function codesFile(pid) { return absOf(BASE_DIR, pid, 'codes.json'); }

export async function requestCode(pid, email, purpose = 'login') {
  assertBaseLocal('pedir código');
  const e = normEmail(email);
  if (!EMAIL_RE.test(e)) throw Object.assign(new Error('Email inválido.'), { status: 400 });
  return withProjectLock(pid, async () => {
    const d = readJson(codesFile(pid), { v: 1, codes: [], sent: {} });
    const now = Date.now();
    d.codes = (d.codes || []).filter((c) => c.exp > now);                 // purga caducados
    d.sent = d.sent || {};
    for (const [k, v] of Object.entries(d.sent)) { if (now - v > 60 * 60 * 1000) delete d.sent[k]; }
    const sentKey = e + '|' + purpose;
    if (d.sent[sentKey] && now - d.sent[sentKey] < CODE_RESEND_MS) {
      throw Object.assign(new Error('Espera un momento antes de pedir otro código.'), { status: 429 });
    }
    d.sent[sentKey] = now;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    d.codes = d.codes.filter((c) => !(c.emailLower === e && c.purpose === purpose));
    d.codes.push({ emailLower: e, purpose, hash: refreshHmac('code|' + pid + '|' + purpose + '|' + e + '|' + code), exp: now + CODE_TTL_MS, tries: 0, at: now });
    writeJsonAtomic(codesFile(pid), d);
    return { code, email: e };
  });
}

export async function verifyCode(pid, email, purpose, code) {
  assertBaseLocal('verificar código');
  const e = normEmail(email);
  return withProjectLock(pid, async () => {
    const d = readJson(codesFile(pid), { v: 1, codes: [] });
    const now = Date.now();
    const rec = (d.codes || []).find((c) => c.emailLower === e && c.purpose === purpose && c.exp > now);
    if (!rec) return { ok: false, error: 'Código caducado o no pedido — pide uno nuevo.' };
    rec.tries = (rec.tries || 0) + 1;
    if (rec.tries > CODE_MAX_TRIES) {
      d.codes = d.codes.filter((c) => c !== rec);
      writeJsonAtomic(codesFile(pid), d);
      return { ok: false, error: 'Demasiados intentos — pide un código nuevo.' };
    }
    const good = timingEq(rec.hash, refreshHmac('code|' + pid + '|' + purpose + '|' + e + '|' + String(code || '').trim()));
    if (good) d.codes = d.codes.filter((c) => c !== rec);
    writeJsonAtomic(codesFile(pid), d);
    return good ? { ok: true, email: e } : { ok: false, error: 'Código incorrecto.' };
  });
}

/* ------------------------------------------------------------------ */
/* DB DOCUMENTAL                                                       */
/* ------------------------------------------------------------------ */

const SEG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._\-]{0,118}[A-Za-z0-9_\-])?$/;

/** Parte y valida una ruta lógica 'col/doc/col2/doc2…'. */
export function parsePath(p) {
  const segs = String(p || '').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (!segs.length) throw Object.assign(new Error('Ruta vacía.'), { status: 400 });
  for (const s of segs) {
    if (!SEG_RE.test(s) || s === '.trash' || s.endsWith('__sub')) {
      throw Object.assign(new Error('Segmento de ruta inválido: ' + s), { status: 400 });
    }
  }
  return segs;
}

/** Carpeta física de una colección lógica (docs intermedios → '<id>__sub'). */
function colDirOf(pid, colSegs) {
  const parts = [];
  for (let i = 0; i < colSegs.length; i++) {
    parts.push(i % 2 === 1 ? colSegs[i] + '__sub' : colSegs[i]);
  }
  return absOf(BASE_DIR, pid, 'db', ...parts);
}

function docFileOf(pid, segs) {
  const colSegs = segs.slice(0, -1);
  const id = segs[segs.length - 1];
  return path.join(colDirOf(pid, colSegs), id + '.json');
}

export function autoId() {
  return 'd' + Date.now().toString(36) + rand(8).replace(/[^A-Za-z0-9]/g, '').slice(0, 10);
}

/* sentinelas del SDK → valores reales */
function isPlainObject(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function resolveValue(v, oldV) {
  if (isPlainObject(v) && typeof v.__op === 'string') {
    if (v.__op === 'serverTimestamp') return { __ts: Date.now() };
    if (v.__op === 'increment') return (Number(oldV) || 0) + (Number(v.n) || 0);
    if (v.__op === 'arrayUnion') {
      const cur = Array.isArray(oldV) ? oldV.slice() : [];
      for (const x of (Array.isArray(v.values) ? v.values : [])) {
        if (!cur.some((c) => JSON.stringify(c) === JSON.stringify(x))) cur.push(x);
      }
      return cur;
    }
    if (v.__op === 'arrayRemove') {
      const cur = Array.isArray(oldV) ? oldV.slice() : [];
      const rm = (Array.isArray(v.values) ? v.values : []).map((x) => JSON.stringify(x));
      return cur.filter((c) => !rm.includes(JSON.stringify(c)));
    }
    if (v.__op === 'delete') return undefined;
  }
  if (isPlainObject(v)) {
    const out = {};
    for (const [k, x] of Object.entries(v)) {
      const r = resolveValue(x, isPlainObject(oldV) ? oldV[k] : undefined);
      if (r !== undefined) out[k] = r;
    }
    return out;
  }
  return v;
}

/** aplica data (con sentinelas y claves 'a.b.c') sobre base */
function applyData(base, data, { merge = false } = {}) {
  const out = merge && isPlainObject(base) ? JSON.parse(JSON.stringify(base)) : {};
  for (const [rawKey, v] of Object.entries(data || {})) {
    const segs = String(rawKey).split('.');
    let node = out, oldNode = isPlainObject(base) ? base : {};
    for (let i = 0; i < segs.length - 1; i++) {
      const k = segs[i];
      if (!isPlainObject(node[k])) node[k] = isPlainObject(oldNode?.[k]) ? JSON.parse(JSON.stringify(oldNode[k])) : {};
      node = node[k];
      oldNode = isPlainObject(oldNode?.[k]) ? oldNode[k] : {};
    }
    const leaf = segs[segs.length - 1];
    const r = resolveValue(v, oldNode ? oldNode[leaf] : undefined);
    if (r === undefined) delete node[leaf];
    else node[leaf] = r;
  }
  return out;
}

export function dbGet(pid, logicalPath) {
  const segs = parsePath(logicalPath);
  if (segs.length % 2 !== 0) throw Object.assign(new Error('Una ruta de documento tiene un número PAR de segmentos (colección/doc).'), { status: 400 });
  const file = docFileOf(pid, segs);
  if (!file) throw Object.assign(new Error('Ruta inválida.'), { status: 400 });
  const raw = readJson(file, null);
  if (!raw) return null;
  return { id: segs[segs.length - 1], path: segs.join('/'), data: raw.data || {}, meta: raw.meta || {} };
}

export async function dbSet(pid, logicalPath, data, { merge = false, uid = null, maxDocBytes = DEFAULT_LIMITS.maxDocBytes } = {}) {
  assertBaseLocal('escribir documento');
  const segs = parsePath(logicalPath);
  if (segs.length % 2 !== 0) throw Object.assign(new Error('Ruta de documento inválida (colección/doc).'), { status: 400 });
  if (!isPlainObject(data)) throw Object.assign(new Error('Los datos del documento deben ser un objeto.'), { status: 400 });
  return withProjectLock(pid, async () => {
    const file = docFileOf(pid, segs);
    const prev = readJson(file, null);
    const newData = applyData(prev?.data, data, { merge });
    const doc = {
      data: newData,
      meta: {
        createdAt: prev?.meta?.createdAt || nowIso(),
        updatedAt: nowIso(),
        owner: prev?.meta?.owner || uid || null,
      },
    };
    const buf = Buffer.from(JSON.stringify(doc));
    if (buf.length > maxDocBytes) throw Object.assign(new Error(`Documento demasiado grande (${buf.length} bytes; máximo ${maxDocBytes}).`), { status: 413 });
    writeBufAtomic(file, buf);
    journalAppend(pid, { col: segs.slice(0, -1).join('/'), id: segs[segs.length - 1], type: 'set' });
    return { id: segs[segs.length - 1], path: segs.join('/'), data: newData, meta: doc.meta, existed: !!prev };
  });
}

export async function dbDelete(pid, logicalPath) {
  assertBaseLocal('borrar documento');
  const segs = parsePath(logicalPath);
  if (segs.length % 2 !== 0) throw Object.assign(new Error('Ruta de documento inválida.'), { status: 400 });
  return withProjectLock(pid, async () => {
    const file = docFileOf(pid, segs);
    if (!file || !fs.existsSync(file)) return { ok: true, existed: false };
    baseTrash(pid, 'db/' + segs.join('/') + '.json', file);
    // si el doc tenía subcolecciones, también se apartan
    const subDir = path.join(path.dirname(file), segs[segs.length - 1] + '__sub');
    if (fs.existsSync(subDir)) baseTrash(pid, 'db/' + segs.join('/') + '__sub', subDir);
    journalAppend(pid, { col: segs.slice(0, -1).join('/'), id: segs[segs.length - 1], type: 'delete' });
    return { ok: true, existed: true };
  });
}

/* --- consultas --- */

function fieldOf(obj, dotted) {
  let v = obj;
  for (const k of String(dotted).split('.')) { if (!isPlainObject(v) && !Array.isArray(v)) return undefined; v = v?.[k]; }
  return v;
}
const tsMs = (v) => (isPlainObject(v) && typeof v.__ts === 'number') ? v.__ts : null;

function cmp(a, b) {
  const ta = tsMs(a), tb = tsMs(b);
  if (ta !== null && tb !== null) return ta - tb;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
  return String(a ?? '').localeCompare(String(b ?? ''));
}
const eq = (a, b) => {
  const ta = tsMs(a), tb = tsMs(b);
  if (ta !== null || tb !== null) return ta === tb;
  return JSON.stringify(a) === JSON.stringify(b);
};

function matchWhere(data, [field, op, val]) {
  const v = fieldOf(data, field);
  switch (op) {
    case '==': return eq(v, val);
    case '!=': return !eq(v, val);
    case '<': return v !== undefined && cmp(v, val) < 0;
    case '<=': return v !== undefined && cmp(v, val) <= 0;
    case '>': return v !== undefined && cmp(v, val) > 0;
    case '>=': return v !== undefined && cmp(v, val) >= 0;
    case 'array-contains': return Array.isArray(v) && v.some((x) => eq(x, val));
    case 'array-contains-any': return Array.isArray(v) && Array.isArray(val) && v.some((x) => val.some((y) => eq(x, y)));
    case 'in': return Array.isArray(val) && val.some((y) => eq(v, y));
    case 'not-in': return Array.isArray(val) && !val.some((y) => eq(v, y));
    default: throw Object.assign(new Error('Operador no soportado: ' + op), { status: 400 });
  }
}

export function dbQuery(pid, colPath, { where = [], orderBy = [], limit = 100, offset = 0, maxQueryLimit = DEFAULT_LIMITS.maxQueryLimit } = {}) {
  const colSegs = parsePath(colPath);
  if (colSegs.length % 2 !== 1) throw Object.assign(new Error('Una ruta de colección tiene un número IMPAR de segmentos.'), { status: 400 });
  const dir = colDirOf(pid, colSegs);
  const out = [];
  if (dir && fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const raw = readJson(path.join(dir, name), null);
      if (!raw) continue;
      const id = name.slice(0, -5);
      const data = raw.data || {};
      let ok = true;
      for (const w of where) { if (!matchWhere(data, w)) { ok = false; break; } }
      if (ok) out.push({ id, path: colSegs.join('/') + '/' + id, data, meta: raw.meta || {} });
    }
  }
  const ord = Array.isArray(orderBy) && orderBy.length ? orderBy : [];
  if (ord.length) {
    out.sort((a, b) => {
      for (const [f, dirn] of ord) {
        const c = cmp(fieldOf(a.data, f), fieldOf(b.data, f));
        if (c !== 0) return String(dirn).toLowerCase() === 'desc' ? -c : c;
      }
      return a.id.localeCompare(b.id);
    });
  } else {
    out.sort((a, b) => a.id.localeCompare(b.id));
  }
  const lim = Math.max(1, Math.min(maxQueryLimit, Number(limit) || 100));
  const off = Math.max(0, Number(offset) || 0);
  return { docs: out.slice(off, off + lim), total: out.length };
}

export function dbCount(pid, colPath, where = []) {
  const r = dbQuery(pid, colPath, { where, limit: 1, maxQueryLimit: 1 });
  return r.total;
}

/** Lista colecciones: raíz (parent='') o subcolecciones de un doc. */
export function dbListCollections(pid, parentDocPath = '') {
  let dir;
  if (!parentDocPath) {
    dir = absOf(BASE_DIR, pid, 'db');
  } else {
    const segs = parsePath(parentDocPath);
    if (segs.length % 2 !== 0) throw Object.assign(new Error('parent debe ser una ruta de documento.'), { status: 400 });
    const file = docFileOf(pid, segs);
    dir = file ? path.join(path.dirname(file), segs[segs.length - 1] + '__sub') : null;
  }
  const out = [];
  if (dir && fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      const st = fs.statSync(path.join(dir, name));
      if (st.isDirectory() && !name.endsWith('__sub') && name !== '.trash') {
        let docs = 0;
        try { docs = fs.readdirSync(path.join(dir, name)).filter((f) => f.endsWith('.json')).length; } catch {}
        out.push({ name, docs });
      }
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/* --- journal + tiempo real --- */

function journalFile(pid) { return absOf(BASE_DIR, pid, 'journal.jsonl'); }
const _seq = new Map();      // pid -> último seq conocido
const _watchers = new Map(); // pid -> Set<fn(evt)>

function lastSeq(pid) {
  if (_seq.has(pid)) return _seq.get(pid);
  let n = 0;
  try {
    const raw = fs.readFileSync(journalFile(pid), 'utf8');
    const lines = raw.trim().split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      try { n = JSON.parse(lines[i]).seq || 0; break; } catch {}
    }
  } catch {}
  _seq.set(pid, n);
  return n;
}

function journalAppend(pid, { col, id, type }) {
  try {
    const seq = lastSeq(pid) + 1;
    _seq.set(pid, seq);
    const entry = { seq, ts: Date.now(), col, id, type };
    const file = journalFile(pid);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(entry) + '\n');
    // rotación suave: si pasa de ~2MB, deja la mitad final
    try {
      const st = fs.statSync(file);
      if (st.size > 2 * 1024 * 1024) {
        const raw = fs.readFileSync(file, 'utf8');
        const lines = raw.trim().split('\n');
        fs.writeFileSync(file, lines.slice(Math.floor(lines.length / 2)).join('\n') + '\n');
      }
    } catch {}
    const set = _watchers.get(pid);
    if (set) for (const fn of set) { try { fn(entry); } catch {} }
  } catch {}
}

export function journalTail(pid, n = 50) {
  try {
    const raw = fs.readFileSync(journalFile(pid), 'utf8');
    return raw.trim().split('\n').slice(-Math.max(1, Math.min(500, n))).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** Suscripción en proceso (api/base.js la usa para el SSE). Devuelve unsubscribe. */
export function subscribe(pid, fn) {
  if (!_watchers.has(pid)) _watchers.set(pid, new Set());
  _watchers.get(pid).add(fn);
  return () => { try { _watchers.get(pid)?.delete(fn); } catch {} };
}

/* ------------------------------------------------------------------ */
/* REGLAS                                                              */
/* ------------------------------------------------------------------ */

function rulesFile(pid) { return absOf(BASE_DIR, pid, 'rules.json'); }

export function defaultRules() {
  return {
    v: 1,
    defaults: { read: 'auth', create: 'auth', update: 'owner', delete: 'owner', ownerField: 'uid' },
    collections: {
      // el patrón de la casa: perfiles públicos, cada uno el suyo
      users: { read: 'public', create: 'self', update: 'self', delete: 'none' },
    },
    storage: { read: 'public', write: 'userFolder', maxBytes: 5 * 1024 * 1024, contentTypes: ['image/'] },
  };
}

export function loadRules(pid) {
  const r = readJson(rulesFile(pid), null);
  if (!r || typeof r !== 'object') return defaultRules();
  if (!r.defaults) r.defaults = defaultRules().defaults;
  if (!r.collections) r.collections = {};
  if (!r.storage) r.storage = defaultRules().storage;
  return r;
}

export async function saveRules(pid, rules) {
  assertBaseLocal('guardar reglas');
  const LEVELS = ['public', 'auth', 'owner', 'self', 'admin', 'none'];
  const okLevel = (v, forRead = false) => LEVELS.includes(v) || (forRead && /^flag:[A-Za-z0-9_.]{1,40}$/.test(String(v)));
  const clean = { v: 1, defaults: {}, collections: {}, storage: {} };
  const src = rules && typeof rules === 'object' ? rules : {};
  const d = src.defaults || {};
  clean.defaults = {
    read: okLevel(d.read, true) ? d.read : 'auth',
    create: okLevel(d.create) ? d.create : 'auth',
    update: okLevel(d.update) ? d.update : 'owner',
    delete: okLevel(d.delete) ? d.delete : 'owner',
    ownerField: String(d.ownerField || 'uid').slice(0, 40),
  };
  for (const [key, c] of Object.entries(src.collections || {})) {
    if (!/^[A-Za-z0-9_\-]{1,60}(\/\*\/[A-Za-z0-9_\-]{1,60}){0,3}$/.test(key)) continue;
    const cc = {};
    for (const op of ['read', 'create', 'update', 'delete']) {
      if (c[op] !== undefined && okLevel(c[op], op === 'read')) cc[op] = c[op];
    }
    if (c.ownerField) cc.ownerField = String(c.ownerField).slice(0, 40);
    if (Array.isArray(c.immutable)) cc.immutable = c.immutable.map(String).slice(0, 20);
    if (Number.isFinite(Number(c.maxBytes)) && Number(c.maxBytes) > 0) cc.maxBytes = Math.floor(Number(c.maxBytes));
    clean.collections[key] = cc;
  }
  const s = src.storage || {};
  clean.storage = {
    read: ['public', 'auth', 'userFolder', 'admin', 'none'].includes(s.read) ? s.read : 'public',
    write: ['public', 'auth', 'userFolder', 'admin', 'none'].includes(s.write) ? s.write : 'userFolder',
    maxBytes: Number.isFinite(Number(s.maxBytes)) && Number(s.maxBytes) > 0 ? Math.floor(Number(s.maxBytes)) : 5 * 1024 * 1024,
    contentTypes: Array.isArray(s.contentTypes) ? s.contentTypes.map(String).slice(0, 20) : ['image/'],
  };
  return withProjectLock(pid, async () => { writeJsonAtomic(rulesFile(pid), clean); return clean; });
}

// Regla efectiva para una ruta de colección: 'threads/t1/messages' casa con
// la clave patrón «threads/&#42;/messages», si no con 'threads', si no defaults.
export function ruleFor(rules, colPath) {
  const segs = String(colPath).split('/').filter(Boolean);
  const colNames = segs.filter((_, i) => i % 2 === 0);
  const pattern = colNames.join('/*/');
  const first = colNames[0];
  const c = rules.collections[pattern] || rules.collections[first] || {};
  return { ...rules.defaults, ...c };
}

function isProjectAdmin(project, auth) {
  return !!(auth && auth.uid && (project.auth?.adminUids || []).includes(auth.uid));
}

/**
 * ¿Puede hacerse esta operación de DB? { ok, error? }
 * op: 'read'|'create'|'update'|'delete' · auth: payload del token o null.
 */
export function checkDbAccess(project, rules, { op, colPath, docId, existing, incoming, auth }) {
  if (isProjectAdmin(project, auth)) return { ok: true };
  const r = ruleFor(rules, colPath);
  let level = r[op] || 'none';
  // flag:<campo> — lectura pública si el doc tiene <campo>===true; si no, dueño/self
  if (op === 'read' && /^flag:/.test(level)) {
    const flag = level.slice(5);
    if (existing && fieldOf(existing.data, flag) === true) return { ok: true };
    level = 'owner';
  }
  const ownerField = r.ownerField || 'uid';
  const isOwner = () => {
    if (!auth?.uid) return false;
    const d = (op === 'create') ? incoming : (existing?.data || incoming);
    return fieldOf(d || {}, ownerField) === auth.uid || (existing?.meta?.owner && existing.meta.owner === auth.uid);
  };
  const decide = () => {
    switch (level) {
      case 'public': return true;
      case 'auth': return !!auth?.uid;
      case 'self': return !!auth?.uid && docId === auth.uid;
      case 'owner': return isOwner();
      case 'admin': return false; // ya cubierto arriba
      case 'none': default: return false;
    }
  };
  if (!decide()) {
    return { ok: false, error: auth?.uid ? 'Las reglas del proyecto no permiten esta operación.' : 'Necesitas iniciar sesión para esto.' };
  }
  // validaciones extra en escrituras
  if ((op === 'update') && existing && Array.isArray(r.immutable)) {
    for (const f of r.immutable) {
      if (incoming && Object.prototype.hasOwnProperty.call(incoming, f)) {
        const oldV = fieldOf(existing.data, f);
        if (oldV !== undefined && !eq(resolveValue(incoming[f], oldV), oldV)) {
          return { ok: false, error: `El campo "${f}" es inmutable en esta colección.` };
        }
      }
    }
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* STORAGE                                                             */
/* ------------------------------------------------------------------ */

const ST_SEG_RE = /^[A-Za-z0-9](?:[A-Za-z0-9 ._\-]{0,118})$/;

export function sanitizeStoragePath(p) {
  const segs = String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (!segs.length || segs.length > 12) return null;
  for (const s of segs) { if (!ST_SEG_RE.test(s) || s.includes('..') || s === '.trash') return null; }
  return segs.join('/');
}

function storageIndexFile(pid) { return absOf(BASE_DIR, pid, 'storage-index.json'); }
function storageAbs(pid, cleanPath) { return absOf(BASE_DIR, pid, 'storage', cleanPath); }

export function checkStorageAccess(project, rules, { op, cleanPath, auth }) {
  if (isProjectAdmin(project, auth)) return { ok: true };
  const s = rules.storage || defaultRules().storage;
  const level = op === 'read' ? (s.read || 'public') : (s.write || 'userFolder');
  switch (level) {
    case 'public': return { ok: true };
    case 'auth': return auth?.uid ? { ok: true } : { ok: false, error: 'Necesitas iniciar sesión.' };
    case 'userFolder': {
      if (!auth?.uid) return { ok: false, error: 'Necesitas iniciar sesión.' };
      if (op === 'read') return { ok: true }; // lectura: como auth
      return cleanPath.startsWith('users/' + auth.uid + '/')
        ? { ok: true }
        : { ok: false, error: 'Solo puedes escribir dentro de tu carpeta: users/' + auth.uid + '/…' };
    }
    case 'admin': return { ok: false, error: 'Solo los administradores del proyecto.' };
    case 'none': default: return { ok: false, error: 'El storage está cerrado por reglas.' };
  }
}

export async function storagePut(pid, cleanPath, buf, { contentType = 'application/octet-stream', uid = null, rules, project }) {
  assertBaseLocal('subir archivo');
  const s = (rules?.storage) || defaultRules().storage;
  const maxBytes = Math.min(Number(s.maxBytes) || 5 * 1024 * 1024, Number(project?.limits?.maxUploadBytes) || DEFAULT_LIMITS.maxUploadBytes);
  if (buf.length > maxBytes) throw Object.assign(new Error(`Archivo demasiado grande (${buf.length} bytes; máximo ${maxBytes}).`), { status: 413 });
  const types = Array.isArray(s.contentTypes) && s.contentTypes.length ? s.contentTypes : null;
  if (types && !types.some((t) => String(contentType).startsWith(t))) {
    throw Object.assign(new Error(`Tipo no permitido (${contentType}). Permitidos: ${types.join(', ')}`), { status: 400 });
  }
  return withProjectLock(pid, async () => {
    const abs = storageAbs(pid, cleanPath);
    if (!abs) throw Object.assign(new Error('Ruta inválida.'), { status: 400 });
    writeBufAtomic(abs, buf);
    const idx = readJson(storageIndexFile(pid), { v: 1, files: {} });
    idx.files[cleanPath] = { contentType: String(contentType).slice(0, 120), size: buf.length, by: uid, at: nowIso() };
    writeJsonAtomic(storageIndexFile(pid), idx);
    return { ok: true, path: cleanPath, size: buf.length, contentType };
  });
}

export function storageGet(pid, cleanPath) {
  const abs = storageAbs(pid, cleanPath);
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) return null;
  const idx = readJson(storageIndexFile(pid), { files: {} });
  const meta = idx.files?.[cleanPath] || {};
  return { buf: fs.readFileSync(abs), contentType: meta.contentType || 'application/octet-stream', size: fs.statSync(abs).size, meta };
}

export function storageList(pid, prefix = '') {
  const idx = readJson(storageIndexFile(pid), { files: {} });
  const clean = prefix ? sanitizeStoragePath(prefix) : '';
  const out = [];
  for (const [p, m] of Object.entries(idx.files || {})) {
    if (clean && !p.startsWith(clean)) continue;
    const abs = storageAbs(pid, p);
    if (!abs || !fs.existsSync(abs)) continue;   // índice honesto
    out.push({ path: p, ...m });
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function storageDelete(pid, cleanPath) {
  assertBaseLocal('borrar archivo');
  return withProjectLock(pid, async () => {
    const abs = storageAbs(pid, cleanPath);
    if (!abs || !fs.existsSync(abs)) return { ok: true, existed: false };
    baseTrash(pid, 'storage/' + cleanPath, abs);
    const idx = readJson(storageIndexFile(pid), { v: 1, files: {} });
    delete idx.files[cleanPath];
    writeJsonAtomic(storageIndexFile(pid), idx);
    return { ok: true, existed: true };
  });
}

/* ------------------------------------------------------------------ */
/* ESTADÍSTICAS + EXPORT                                               */
/* ------------------------------------------------------------------ */

export function projectStats(pid) {
  const users = loadUsers(pid).users.length;
  const cols = dbListCollections(pid);
  let docs = 0;
  const countDir = (dir) => {
    let n = 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        const a = path.join(dir, name);
        const st = fs.statSync(a);
        if (st.isDirectory()) { if (name !== '.trash') n += countDir(a); }
        else if (name.endsWith('.json')) n++;
      }
    } catch {}
    return n;
  };
  const dbDir = absOf(BASE_DIR, pid, 'db');
  if (dbDir && fs.existsSync(dbDir)) docs = countDir(dbDir);
  let stBytes = 0, stFiles = 0;
  for (const f of storageList(pid)) { stBytes += f.size || 0; stFiles++; }
  return { users, collections: cols.length, docs, storageFiles: stFiles, storageBytes: stBytes, lastSeq: lastSeq(pid) };
}

export function exportProject(pid) {
  const project = getProject(pid);
  if (!project) throw Object.assign(new Error('Proyecto no encontrado.'), { status: 404 });
  const dump = { v: 1, exportedAt: nowIso(), project, rules: loadRules(pid), users: loadUsers(pid).users, db: {} };
  const walk = (colPath) => {
    const { docs } = dbQuery(pid, colPath, { limit: 100000, maxQueryLimit: 100000 });
    dump.db[colPath] = docs.map((d) => ({ id: d.id, data: d.data, meta: d.meta }));
    for (const d of docs) {
      for (const sub of dbListCollections(pid, colPath + '/' + d.id)) walk(colPath + '/' + d.id + '/' + sub.name);
    }
  };
  for (const c of dbListCollections(pid)) walk(c.name);
  dump.storage = storageList(pid); // solo índice (los bytes viven en la central)
  return dump;
}
