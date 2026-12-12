// lib/desktop-local.js — Bytgon Desktop · Modo Local (v48)
// =====================================================================
// SOLO se activa cuando BYTGON_LOCAL_MODE=1 (lo pone el shell de
// escritorio, o un usuario avanzado a mano). En Vercel y en un VPS
// normal este módulo NUNCA se importa → cero cambios de comportamiento.
//
// Qué hace (todo en un único punto, sin tocar ningún handler):
//
//  1. ENV por defecto: si faltan FIREBASE_PROJECT_ID / ADMIN_EMAILS /
//     GITHUB_TOKEN / GITHUB_REPO se rellenan con valores locales para
//     que el panel arranque sin ningún token externo (instrucción:
//     "no es obligatorio tener github ni vercel conectados").
//
//  2. SESIÓN LOCAL: genera un par de claves RSA (una vez, guardado en
//     memory/.desktop/identity.json) y emite JWTs con el MISMO formato
//     que los ID tokens de Firebase. Intercepta la descarga de claves
//     públicas de Google (googleapis .../x509/...) y añade la nuestra,
//     de modo que TODOS los verificadores existentes (admin-ai,
//     admin-repo, admin-cron, …) aceptan la sesión local sin cambiar
//     ni una línea suya. Online se fusionan con las claves reales de
//     Google → el login Google normal sigue funcionando a la vez.
//
//  3. ALMACÉN LOCAL: cuando GITHUB_REPO es el repo virtual
//     "local/bytgon", intercepta fetch() a api.github.com y emula la
//     API de GitHub (contents / git data / commits) sobre el disco
//     local. El cerebro, la memoria, el scheduler, Files Lab, Image
//     Studio, conv-sync… funcionan 100% offline con el árbol local
//     como repositorio. Si el usuario conecta un GitHub real, el
//     interceptor NO actúa (la URL ya no apunta al repo virtual) y
//     todo va contra GitHub exactamente igual que hoy.
//
// Nada de esto se ejecuta si BYTGON_LOCAL_MODE !== '1'.
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const LOCAL_REPO = 'local/bytgon';
export const LOCAL_EMAIL = 'local@bytgon';
export const LOCAL_PROJECT_ID = 'bytgon-local';
const LOCAL_KID = 'bytgon-local-key';
const GOOGLE_KEYS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let ROOT = process.env.BYTGON_PROJECT_ROOT || process.cwd();
let installed = false;
let identity = null;

/* ------------------------------------------------------------------ */
/* utils                                                               */
/* ------------------------------------------------------------------ */

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function gitBlobSha(buf) {
  const h = crypto.createHash('sha1');
  h.update(`blob ${buf.length}\0`);
  h.update(buf);
  return h.digest('hex');
}

function readJsonSafe(file, fb = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fb; }
}

function writeJsonAtomic(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

/* Rutas del emulador que se excluyen de listados/árboles (secretos y
 * carpetas pesadas). El agente sigue pudiendo leerlas explícitamente
 * si conoce la ruta — igual que en un repo real con .gitignore. */
const WALK_EXCLUDE = [
  '.git', 'node_modules', '.bytgon-video', '.bytgon-sync',
  path.join('desktop', 'node_modules'), path.join('desktop', 'dist'),
  path.join('memory', '.desktop'),
];
function isExcluded(rel) {
  const p = rel.split('/').join(path.sep);
  return WALK_EXCLUDE.some((x) => p === x || p.startsWith(x + path.sep));
}

/* Normaliza y asegura que una ruta relativa del emulador no escapa de ROOT. */
function safeAbs(rel) {
  const clean = String(rel || '').replace(/^\/+|\/+$/g, '');
  if (!clean || clean.includes('..') || path.isAbsolute(clean)) return null;
  const abs = path.normalize(path.join(ROOT, clean));
  if (!abs.startsWith(path.normalize(ROOT))) return null;
  return abs;
}

/* ------------------------------------------------------------------ */
/* identidad local (claves RSA + secreto)                              */
/* ------------------------------------------------------------------ */

function identityFile() {
  return path.join(ROOT, 'memory', '.desktop', 'identity.json');
}

export function getLocalIdentity() {
  if (identity) return identity;
  const file = identityFile();
  let id = readJsonSafe(file);
  if (!id || !id.privateKeyPem || !id.publicKeyPem) {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    id = {
      kid: LOCAL_KID,
      privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
      secret: crypto.randomBytes(24).toString('hex'),
      createdAt: new Date().toISOString(),
    };
    writeJsonAtomic(file, id);
    try { fs.chmodSync(file, 0o600); } catch {}
  }
  identity = id;
  return id;
}

/* JWT con el mismo formato que un ID token de Firebase, firmado con la
 * clave local. Los verificadores existentes lo validan contra la clave
 * pública que servimos en la intercepción de googleapis. */
export function mintLocalJwt(ttlSeconds = 12 * 60 * 60) {
  const id = getLocalIdentity();
  const projectId = process.env.FIREBASE_PROJECT_ID || LOCAL_PROJECT_ID;
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', kid: id.kid, typ: 'JWT' };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: now,
    user_id: 'local-desktop',
    sub: 'local-desktop',
    iat: now,
    exp: now + ttlSeconds,
    email: LOCAL_EMAIL,
    email_verified: true,
    firebase: { sign_in_provider: 'custom', identities: {} },
  };
  const signing = b64url(JSON.stringify(header)) + '.' + b64url(JSON.stringify(payload));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signing);
  signer.end();
  const sig = signer.sign(id.privateKeyPem);
  return signing + '.' + b64url(sig);
}

/* ------------------------------------------------------------------ */
/* journal de commits locales                                          */
/* ------------------------------------------------------------------ */

function journalFile() {
  return path.join(ROOT, '.bytgon-sync', 'local-commits.jsonl');
}

let _journalCache = null;
function readJournal() {
  if (_journalCache) return _journalCache;
  try {
    const raw = fs.readFileSync(journalFile(), 'utf8');
    _journalCache = raw.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { _journalCache = []; }
  return _journalCache;
}

function appendJournal(entry) {
  const list = readJournal();
  list.push(entry);
  fs.mkdirSync(path.dirname(journalFile()), { recursive: true });
  fs.appendFileSync(journalFile(), JSON.stringify(entry) + '\n');
}

const SEED_SHA = '0000000000000000000000000000000000000000';
function headSha() {
  const j = readJournal();
  return j.length ? j[j.length - 1].sha : SEED_SHA;
}

function newCommitSha(message, files) {
  const h = crypto.createHash('sha1');
  h.update(headSha() + '\n' + message + '\n' + JSON.stringify(files) + '\n' + Date.now() + Math.random());
  return h.digest('hex');
}

function journalCommit(message, files) {
  const sha = newCommitSha(message, files);
  appendJournal({
    sha,
    parents: [headSha()],
    message: String(message || '').slice(0, 500),
    files, // [{path, status: added|modified|removed}]
    author: LOCAL_EMAIL,
    date: new Date().toISOString(),
  });
  return sha;
}

/* ------------------------------------------------------------------ */
/* emulador de la API de GitHub sobre el disco local                   */
/* ------------------------------------------------------------------ */

function fileEntry(rel, abs, withContent) {
  const buf = fs.readFileSync(abs);
  const sha = gitBlobSha(buf);
  const e = {
    name: path.basename(rel),
    path: rel,
    sha,
    size: buf.length,
    type: 'file',
    html_url: '',
    download_url: '',
  };
  if (withContent) {
    e.encoding = 'base64';
    e.content = buf.toString('base64');
  }
  return { entry: e, buf };
}

function listLocalDir(rel) {
  const abs = rel ? safeAbs(rel) : ROOT;
  if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) return null;
  const out = [];
  for (const name of fs.readdirSync(abs)) {
    const childRel = rel ? `${rel}/${name}` : name;
    if (isExcluded(childRel)) continue;
    const childAbs = path.join(abs, name);
    let st;
    try { st = fs.statSync(childAbs); } catch { continue; }
    if (st.isDirectory()) {
      out.push({ name, path: childRel, sha: null, size: 0, type: 'dir' });
    } else {
      // sha por archivo solo en listados pequeños (coste razonable)
      let sha = null;
      try { if (st.size < 5 * 1024 * 1024) sha = gitBlobSha(fs.readFileSync(childAbs)); } catch {}
      out.push({ name, path: childRel, sha, size: st.size, type: 'file' });
    }
  }
  return out;
}

function walkLocalTree(rel = '') {
  const out = [];
  const start = rel ? safeAbs(rel) : ROOT;
  if (!start || !fs.existsSync(start)) return out;
  const stack = [rel];
  while (stack.length) {
    const dirRel = stack.pop();
    const dirAbs = dirRel ? safeAbs(dirRel) : ROOT;
    if (!dirAbs) continue;
    let names = [];
    try { names = fs.readdirSync(dirAbs); } catch { continue; }
    for (const name of names) {
      const childRel = dirRel ? `${dirRel}/${name}` : name;
      if (isExcluded(childRel)) continue;
      const childAbs = path.join(dirAbs, name);
      let st;
      try { st = fs.statSync(childAbs); } catch { continue; }
      if (st.isDirectory()) {
        out.push({ path: childRel, mode: '040000', type: 'tree', sha: 'dir-' + childRel.length });
        stack.push(childRel);
      } else {
        out.push({ path: childRel, mode: '100644', type: 'blob', size: st.size, sha: quickSha(childAbs, st) });
      }
    }
  }
  return out;
}

/* sha con caché por (ruta, mtime, size) para no re-hashear árboles enteros */
const _shaCache = new Map();
function quickSha(abs, st) {
  const key = abs;
  const hit = _shaCache.get(key);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.sha;
  let sha;
  try { sha = gitBlobSha(fs.readFileSync(abs)); } catch { sha = SEED_SHA; }
  _shaCache.set(key, { mtime: st.mtimeMs, size: st.size, sha });
  return sha;
}

/* staging para el flujo git-data de repo-core (blobs → trees → commit → ref) */
const _stagedBlobs = new Map();   // sha -> Buffer
const _stagedTrees = new Map();   // sha -> [{path, sha|null, mode}]
const _stagedCommits = new Map(); // sha -> { treeSha, message }
let _applyLock = Promise.resolve();

function stageBlob(content, encoding) {
  const buf = encoding === 'base64'
    ? Buffer.from(String(content || '').replace(/\s+/g, ''), 'base64')
    : Buffer.from(String(content ?? ''), 'utf8');
  const sha = gitBlobSha(buf);
  _stagedBlobs.set(sha, buf);
  return sha;
}

function applyStagedCommit(commitSha) {
  const c = _stagedCommits.get(commitSha);
  if (!c) return { ok: false, error: 'commit no staged: ' + commitSha };
  const entries = _stagedTrees.get(c.treeSha) || [];
  const files = [];
  for (const e of entries) {
    const abs = safeAbs(e.path);
    if (!abs) continue;
    if (e.sha === null || e.sha === undefined) {
      try { if (fs.existsSync(abs)) { fs.unlinkSync(abs); files.push({ path: e.path, status: 'removed' }); } } catch {}
    } else {
      const buf = _stagedBlobs.get(e.sha);
      if (!buf) continue;
      const existed = fs.existsSync(abs);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
      files.push({ path: e.path, status: existed ? 'modified' : 'added' });
    }
  }
  // journal con el MISMO sha que devolvimos en POST /git/commits
  appendJournal({
    sha: commitSha,
    parents: [headSha()],
    message: c.message,
    files,
    author: LOCAL_EMAIL,
    date: new Date().toISOString(),
  });
  _stagedCommits.delete(commitSha);
  _stagedTrees.delete(c.treeSha);
  return { ok: true, files };
}

function ghCommitShape(j) {
  return {
    sha: j.sha,
    html_url: '',
    parents: (j.parents || []).map((p) => ({ sha: p })),
    commit: {
      message: j.message || '',
      author: { name: 'Bytgon Local', email: j.author || LOCAL_EMAIL, date: j.date },
      committer: { name: 'Bytgon Local', email: j.author || LOCAL_EMAIL, date: j.date },
    },
    author: { login: 'bytgon-local' },
  };
}

async function readBodyJson(init) {
  try {
    const b = init && init.body;
    if (!b) return {};
    if (typeof b === 'string') return JSON.parse(b);
    if (Buffer.isBuffer(b)) return JSON.parse(b.toString('utf8'));
    return {};
  } catch { return {}; }
}

/* Router del emulador. url = URL ya parseada de api.github.com */
async function emulateGithub(url, init) {
  const method = ((init && init.method) || 'GET').toUpperCase();
  const accept = String((init && init.headers && (init.headers.Accept || init.headers.accept)) || '');
  const parts = url.pathname.split('/').filter(Boolean); // repos owner name ...
  if (parts[0] !== 'repos' || parts.length < 3) {
    return jsonResponse({ message: 'local emulator: solo /repos/*' }, 404);
  }
  const rest = parts.slice(3); // después de /repos/:owner/:name
  const sub = rest[0] || '';

  // ---- meta del repo -------------------------------------------------
  if (!sub) {
    return jsonResponse({ name: 'bytgon', full_name: LOCAL_REPO, default_branch: 'main', private: true });
  }

  // ---- contents ------------------------------------------------------
  if (sub === 'contents') {
    const rel = decodeURIComponent(rest.slice(1).join('/'));
    if (method === 'GET') {
      const abs = rel ? safeAbs(rel) : ROOT;
      if (!abs || !fs.existsSync(abs)) return jsonResponse({ message: 'Not Found' }, 404);
      if (fs.statSync(abs).isDirectory()) {
        const items = listLocalDir(rel);
        return jsonResponse(items || []);
      }
      if (/\.raw(\b|$)/.test(accept) || accept.includes('v3.raw')) {
        const buf = fs.readFileSync(abs);
        return new Response(buf, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
      }
      const { entry } = fileEntry(rel, abs, true);
      return jsonResponse(entry);
    }
    if (method === 'PUT') {
      const body = await readBodyJson(init);
      const abs = safeAbs(rel);
      if (!abs) return jsonResponse({ message: 'ruta inválida' }, 422);
      const exists = fs.existsSync(abs);
      if (exists && body.sha) {
        const curSha = gitBlobSha(fs.readFileSync(abs));
        if (String(body.sha) !== curSha) {
          return jsonResponse({ message: `sha mismatch (esperado ${curSha})` }, 409);
        }
      }
      const buf = Buffer.from(String(body.content || '').replace(/\s+/g, ''), 'base64');
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, buf);
      const sha = gitBlobSha(buf);
      const commitSha = journalCommit(body.message || `update ${rel}`, [{ path: rel, status: exists ? 'modified' : 'added' }]);
      return jsonResponse({
        content: { name: path.basename(rel), path: rel, sha, size: buf.length, type: 'file' },
        commit: { sha: commitSha, message: body.message || '' },
      }, exists ? 200 : 201);
    }
    if (method === 'DELETE') {
      const body = await readBodyJson(init);
      const abs = safeAbs(rel);
      if (!abs || !fs.existsSync(abs)) return jsonResponse({ message: 'Not Found' }, 404);
      fs.unlinkSync(abs);
      const commitSha = journalCommit(body.message || `delete ${rel}`, [{ path: rel, status: 'removed' }]);
      return jsonResponse({ content: null, commit: { sha: commitSha } });
    }
  }

  // ---- git data ------------------------------------------------------
  if (sub === 'git') {
    const kind = rest[1] || '';
    if (kind === 'ref' || kind === 'refs') {
      const isPatch = method === 'PATCH';
      if (!isPatch) {
        return jsonResponse({ ref: 'refs/heads/main', object: { sha: headSha(), type: 'commit' } });
      }
      const body = await readBodyJson(init);
      const result = await (_applyLock = _applyLock.then(() => {
        try { return applyStagedCommit(String(body.sha || '')); }
        catch (e) { return { ok: false, error: String(e?.message || e) }; }
      }, () => ({ ok: false, error: 'lock previo falló' })));
      if (!result.ok) return jsonResponse({ message: result.error }, 422);
      return jsonResponse({ ref: 'refs/heads/main', object: { sha: headSha(), type: 'commit' } });
    }
    if (kind === 'commits') {
      if (method === 'POST') {
        const body = await readBodyJson(init);
        const sha = newCommitSha(body.message || '', [{ tree: body.tree }]);
        _stagedCommits.set(sha, { treeSha: String(body.tree || ''), message: String(body.message || '').slice(0, 500) });
        return jsonResponse({ sha, tree: { sha: body.tree }, message: body.message || '' }, 201);
      }
      const sha = rest[2] || '';
      const j = readJournal().find((e) => e.sha === sha);
      return jsonResponse({
        sha: sha || headSha(),
        tree: { sha: 'tree-' + (sha || headSha()) },
        parents: (j?.parents || []).map((p) => ({ sha: p })),
        message: j?.message || '',
        author: { name: 'Bytgon Local', date: j?.date || new Date().toISOString() },
      });
    }
    if (kind === 'blobs') {
      if (method === 'POST') {
        const body = await readBodyJson(init);
        const sha = stageBlob(body.content, body.encoding);
        return jsonResponse({ sha }, 201);
      }
      const sha = rest[2] || '';
      const staged = _stagedBlobs.get(sha);
      if (staged) {
        return jsonResponse({ sha, size: staged.length, content: staged.toString('base64'), encoding: 'base64' });
      }
      return jsonResponse({ message: 'blob no disponible en modo local (usa contents)' }, 404);
    }
    if (kind === 'trees') {
      if (method === 'POST') {
        const body = await readBodyJson(init);
        const entries = Array.isArray(body.tree) ? body.tree.map((t) => ({ path: t.path, sha: t.sha ?? null, mode: t.mode })) : [];
        const sha = 'stagedtree-' + crypto.randomBytes(8).toString('hex');
        _stagedTrees.set(sha, entries);
        return jsonResponse({ sha, tree: entries }, 201);
      }
      // GET /git/trees/:cualquierRef?recursive=1 → árbol actual del disco
      return jsonResponse({ sha: 'tree-' + headSha(), truncated: false, tree: walkLocalTree('') });
    }
  }

  // ---- commits (historial) -------------------------------------------
  if (sub === 'commits') {
    if (rest.length >= 2 && rest[1]) {
      const sha = decodeURIComponent(rest[1]);
      const j = readJournal().find((e) => e.sha === sha || e.sha.startsWith(sha));
      if (!j) return jsonResponse({ message: 'Not Found' }, 404);
      return jsonResponse({
        ...ghCommitShape(j),
        stats: { additions: 0, deletions: 0, total: (j.files || []).length },
        files: (j.files || []).map((f) => ({ filename: f.path, status: f.status, additions: 0, deletions: 0, patch: null })),
      });
    }
    const per = Math.min(parseInt(url.searchParams.get('per_page') || '40', 10) || 40, 100);
    const page = Math.max(parseInt(url.searchParams.get('page') || '1', 10) || 1, 1);
    const pathFilter = url.searchParams.get('path') || '';
    let list = readJournal().slice().reverse();
    if (pathFilter) {
      list = list.filter((e) => (e.files || []).some((f) => f.path === pathFilter || f.path.startsWith(pathFilter.replace(/\/+$/, '') + '/')));
    }
    const slice = list.slice((page - 1) * per, (page - 1) * per + per);
    return jsonResponse(slice.map(ghCommitShape));
  }

  // ---- branches --------------------------------------------------------
  if (sub === 'branches') {
    return jsonResponse([{ name: 'main', commit: { sha: headSha() } }]);
  }

  // ---- compare / merges / actions --------------------------------------
  if (sub === 'compare') {
    return jsonResponse({ status: 'identical', ahead_by: 0, behind_by: 0, files: [], commits: [] });
  }
  if (sub === 'merges') {
    return jsonResponse({ message: 'merge entre ramas no disponible en modo local (conecta un GitHub real)' }, 409);
  }
  if (sub === 'actions') {
    return jsonResponse({ message: 'GitHub Actions requiere un repositorio GitHub real conectado. Conéctalo en Setup para builds APK/iOS y agentes en CI.' }, 400);
  }

  return jsonResponse({ message: `local emulator: ruta no soportada (${method} ${url.pathname})` }, 404);
}

/* ------------------------------------------------------------------ */
/* intercepción de claves públicas de Google                           */
/* ------------------------------------------------------------------ */

let _googleKeysCache = { at: 0, body: null };
async function googleKeysResponse(realFetch) {
  const now = Date.now();
  if (_googleKeysCache.body && now - _googleKeysCache.at < 55 * 60 * 1000) {
    return jsonResponse(_googleKeysCache.body);
  }
  const id = getLocalIdentity();
  let keys = {};
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => { try { ctl.abort(); } catch {} }, 3500);
    const r = await realFetch(GOOGLE_KEYS_URL, { signal: ctl.signal });
    clearTimeout(t);
    if (r.ok) keys = await r.json();
  } catch { /* offline → solo la clave local */ }
  keys = { ...keys, [id.kid]: id.publicKeyPem };
  _googleKeysCache = { at: now, body: keys };
  return jsonResponse(keys);
}

/* ------------------------------------------------------------------ */
/* instalación del modo local                                          */
/* ------------------------------------------------------------------ */

export function isLocalStorage() {
  return (process.env.GITHUB_REPO || '') === LOCAL_REPO;
}

export function installLocalMode(projectRoot, opts = {}) {
  if (installed) return { ok: true, already: true };
  // v49 — opts.force permite activarlo en caliente (api/owner.js en VPS/Desktop)
  // sin exigir el flag de entorno. Nunca se usa en Vercel (lo evita el llamante).
  if (!opts.force && process.env.BYTGON_LOCAL_MODE !== '1') return { ok: false, skipped: 'BYTGON_LOCAL_MODE!=1' };
  if (opts.force && process.env.BYTGON_LOCAL_MODE !== '1') process.env.BYTGON_LOCAL_MODE = '1';
  if (projectRoot) ROOT = projectRoot;

  // 1) ENV por defecto — solo rellena lo que falte (jamás pisa valores reales)
  const id = getLocalIdentity();
  if (!process.env.FIREBASE_PROJECT_ID) process.env.FIREBASE_PROJECT_ID = LOCAL_PROJECT_ID;
  const emails = String(process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!emails.includes(LOCAL_EMAIL)) emails.push(LOCAL_EMAIL);
  process.env.ADMIN_EMAILS = emails.join(',');
  if (!process.env.GITHUB_REPO) process.env.GITHUB_REPO = LOCAL_REPO;
  if (!process.env.GITHUB_TOKEN) process.env.GITHUB_TOKEN = 'bytgon-local';
  if (!process.env.GITHUB_BRANCH) process.env.GITHUB_BRANCH = 'main';
  if (!process.env.CRON_SECRET) process.env.CRON_SECRET = id.secret;

  // 2) interceptor global de fetch (claves Google + repo virtual local)
  const realFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = async function bytgonLocalFetch(input, init) {
    let href = '';
    try {
      if (typeof input === 'string') href = input;
      else if (input instanceof URL) href = input.href;
      else if (input && typeof input.url === 'string') href = input.url;
    } catch {}

    if (href.startsWith(GOOGLE_KEYS_URL)) {
      return googleKeysResponse(realFetch);
    }

    if (href.startsWith('https://api.github.com/')) {
      try {
        const url = new URL(href);
        const m = /^\/repos\/([^/]+)\/([^/]+)(\/|$)/.exec(url.pathname);
        if (m && `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}` === LOCAL_REPO) {
          // repo virtual → disco local. Merge init de un Request si hiciera falta.
          let effInit = init;
          if (!effInit && input && typeof input === 'object' && typeof input.url === 'string') {
            effInit = { method: input.method, headers: Object.fromEntries((input.headers || new Headers()).entries?.() || []) };
          }
          return await emulateGithub(url, effInit || {});
        }
      } catch (e) {
        return jsonResponse({ message: 'local emulator error: ' + String(e?.message || e) }, 500);
      }
    }

    return realFetch(input, init);
  };

  installed = true;
  console.log(`[bytgon] modo local activo · repo virtual=${isLocalStorage() ? LOCAL_REPO : 'github real (' + process.env.GITHUB_REPO + ')'} · root=${ROOT}`);
  return { ok: true, storage: isLocalStorage() ? 'local' : 'github' };
}

/* v49 — Activa el runtime local SIN exigir BYTGON_LOCAL_MODE=1 de antemano.
 * Lo usa api/owner.js: cuando el dueño de un VPS remoto reclama su sesión,
 * parcheamos el interceptor de claves de Google en caliente para que el JWT
 * local sea aceptado por todos los verificadores, sin reiniciar el proceso.
 * El llamante DEBE garantizar que no estamos en Vercel. Idempotente. */
export function ensureLocalRuntime(projectRoot) {
  return installLocalMode(projectRoot, { force: true });
}

export function isLocalRuntimeInstalled() {
  return installed;
}

/* v66 — Conexiones/Modo Autónomo: lib/connections.js reutiliza el emulador
 * GitHub-sobre-disco del Desktop SIN instalar el interceptor global ni el
 * modo local completo. Redirige llamadas de ESTADO del repo real al árbol
 * de la central cuando GitHub no está "en caliente". projectRoot fija la
 * raíz del árbol (el ROOT del server del VPS). */
export function localGithubEmulator(url, init, projectRoot) {
  if (projectRoot) ROOT = projectRoot;
  return emulateGithub(url, init);
}
