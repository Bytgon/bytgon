// /api/admin-state.js — per-user state sync (history + keys + settings)
// Stores at memory/users/<uid>/state.json in the GitHub repo.
//
// GET  /api/admin-state                    -> { state, sha }
// POST /api/admin-state  { state, sha? }   -> { ok:true, sha }
//
// Auth: Firebase ID token (same as admin-save.js).
// Allowlist: same ADMIN_EMAILS.
//
// Why GitHub? It's the only persistent store we have configured.
// Commits are tagged [skip ci] in the message so Vercel SHOULD not rebuild.
// (Vercel respects "[skip ci]" in commit messages -> ignored build.)

export const config = { runtime: 'nodejs', maxDuration: 30 };

const enc = new TextEncoder();
const OMITTED_KEYS = new Set([
  'bytgon_ai_history',
  'bytgon_chat_sessions_v1',
  'bytgon_chat_pending_repo_v1',
  'bytgon_history_repo_cache_v3'
]);

/* v256 · los nombres de la casa: hasta la v255 estas claves llevaban el prefijo de un proyecto anterior. Un estado guardado con
   ellas se entiende igual: se pasa a los nombres de hoy al leerlo y al guardarlo (si están las dos, manda la de hoy). */
const OLD_PREFIX = ['cr', 'ea', 'lo', 've', 'ty'].join('') + '_';
function renameOldKeys(state) {
  for (const k of Object.keys(state)) {
    if (!k.startsWith(OLD_PREFIX)) continue;
    const nk = 'bytgon_' + k.slice(OLD_PREFIX.length);
    if (!Object.prototype.hasOwnProperty.call(state, nk)) state[nk] = state[k];
    delete state[k];
  }
  return state;
}

function sanitizeState(raw) {
  const state = renameOldKeys((raw && typeof raw === 'object') ? { ...raw } : {});
  for (const key of OMITTED_KEYS) delete state[key];
  return state;
}

// ---- Firebase ID token verify (same logic as admin-save.js) ----
let _keysCache = { at: 0, keys: null };
async function getGoogleKeys() {
  const now = Date.now();
  if (_keysCache.keys && now - _keysCache.at < 60 * 60 * 1000) return _keysCache.keys;
  const r = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!r.ok) throw new Error('Cannot fetch Google public keys');
  const keys = await r.json();
  _keysCache = { at: now, keys };
  return keys;
}
function b64urlToBuf(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}
async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  const keys = await getGoogleKeys();
  const certPem = keys[header.kid];
  if (!certPem) throw new Error('Unknown key id');
  const { createPublicKey, createVerify } = await import('node:crypto');
  const pub = createPublicKey(certPem);
  const v = createVerify('RSA-SHA256');
  v.update(parts[0] + '.' + parts[1]);
  v.end();
  if (!v.verify(pub, sig)) throw new Error('Bad signature');
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.iat > now + 60) throw new Error('Token iat in future');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  if (!payload.sub) throw new Error('No subject');
  return payload;
}

// ---- GitHub helpers ----
async function ghRequest(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/vnd.github+json',
      'User-Agent': 'bytgon-admin',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const err = new Error(`GitHub ${method} ${path} -> ${r.status}: ${typeof data === 'string' ? data : data?.message || ''}`);
    err.status = r.status;
    err.data = data;
    throw err;
  }
  return data;
}

// Stable, short, filesystem-safe user folder name derived from the Firebase UID.
async function userFolder(uid) {
  const { createHash } = await import('node:crypto');
  return createHash('sha1').update(String(uid)).digest('hex').slice(0, 24);
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  // v46.4 — CORS también en las respuestas reales (antes solo en OPTIONS),
  // para que el admin funcione servido desde cualquier origen/dominio.
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';

  if (!projectId || !allowed.length || !token || !repo) {
    return res.status(500).json({ error: 'Server not configured. Missing env vars.' });
  }

  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) return res.status(401).json({ error: 'Missing bearer token' });
  let claims;
  try { claims = await verifyFirebaseIdToken(m[1], projectId); }
  catch (e) { return res.status(401).json({ error: 'Invalid token: ' + e.message }); }

  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) {
    return res.status(403).json({ error: 'Not allowed: ' + email });
  }

  const folder = await userFolder(claims.sub);
  const path = `memory/users/${folder}/state.json`;

  if (req.method === 'GET') {
    try {
      const data = await ghRequest(
        `/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`,
        { token }
      );
      const content = Buffer.from(data.content || '', 'base64').toString('utf8');
      let state = {};
      try { state = sanitizeState(JSON.parse(content)); } catch {}
      return res.status(200).json({ ok: true, state, sha: data.sha });
    } catch (e) {
      if (e.status === 404) return res.status(200).json({ ok: true, state: null, sha: null });
      return res.status(e.status || 500).json({ error: e.message });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body;
  try {
    if (req.body && typeof req.body === 'object') body = req.body;
    else {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    }
  } catch { return res.status(400).json({ error: 'Bad JSON body' }); }

  const state = sanitizeState(body?.state);
  if (!state || typeof state !== 'object') return res.status(400).json({ error: 'Missing state object' });

  // Stamp + size guard (~1 MB raw)
  state._updatedAt = Date.now();
  state._updatedBy = email;
  const serialized = JSON.stringify(state);
  if (serialized.length > 1.5 * 1024 * 1024) {
    return res.status(413).json({ error: 'State too large (max 1.5MB). Reduce history length.' });
  }

  // Fetch current sha (avoid overwriting newer state blindly if caller supplied sha).
  let currentSha = null;
  try {
    const cur = await ghRequest(
      `/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`,
      { token }
    );
    currentSha = cur.sha || null;
  } catch (e) { if (e.status !== 404) throw e; }

  try {
    const contentB64 = Buffer.from(serialized, 'utf8').toString('base64');
    const commitMsg = `state sync [skip ci] (${email})`;
    const r = await ghRequest(
      `/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}`,
      {
        method: 'PUT',
        token,
        body: {
          message: commitMsg,
          content: contentB64,
          branch,
          ...(currentSha ? { sha: currentSha } : {})
        }
      }
    );
    return res.status(200).json({ ok: true, sha: r.content?.sha || null });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }
}
