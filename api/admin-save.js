// /api/admin-save.js — Vercel Serverless Function (Node.js, ESM)
// Verifies Firebase ID token, checks email allowlist, then commits files to GitHub.
//
// Required ENV VARS in Vercel:
//   FIREBASE_PROJECT_ID    e.g. "mi-proyecto-admin"
//   ADMIN_EMAILS           comma-separated list, e.g. "you@gmail.com"
//   GITHUB_TOKEN           Personal Access Token with "Contents: Read & Write" on the repo
//   GITHUB_REPO            "owner/repo" e.g. "yourname/bytgon"
//   GITHUB_BRANCH          default branch, e.g. "main"

export const config = { runtime: 'nodejs', maxDuration: 60 };

/* ═══ v95 ⚡ DOCTRINA CENTRAL=VPS ═══
   En el VPS, el editor del sitio LEE y ESCRIBE en el DISCO de la central:
   tu VPS sirve la web, así que escribir local ES desplegar (al instante,
   sin GitHub y sin esperar a Vercel). GitHub queda para cuando TÚ
   vuelques (Files Lab ⬆ / Launch Lab). En Vercel/serverless todo sigue
   igual que siempre (commit → deploy). */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { isVps as _isVpsSave } from '../lib/vps-detect.js';
const isVpsSave = () => { try { return _isVpsSave() || process.env.BYTGON_FORCE_VPS === '1'; } catch { return process.env.BYTGON_FORCE_VPS === '1'; } };
const SAVE_ROOT = () => process.env.BYTGON_LOCAL_ROOT || process.cwd();
const CENTRAL_BRANCH = 'central · vps';
async function localWalkFiles(exts, cap = 4000) {
  const root = SAVE_ROOT(), out = [];
  const forbidden = /^(?:\.git|\.github\/workflows|node_modules|\.next|dist|build|api|\.bytgon-sync|\.files-lab|_backups|updates)(?:\/|$)/i;
  async function walk(rel) {
    if (out.length >= cap) return;
    let ents; try { ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (out.length >= cap) return;
      const rp = rel ? rel + '/' + e.name : e.name;
      if (e.name.startsWith('.env') || forbidden.test(rp)) continue;
      if (e.isDirectory()) { if (!e.name.startsWith('.')) await walk(rp); }
      else {
        const m = rp.toLowerCase().match(/\.([a-z0-9]+)$/);
        if (m && exts.has(m[1])) { try { const st = await fsp.stat(path.join(root, rp)); out.push({ path: rp, size: st.size }); } catch {} }
      }
    }
  }
  await walk('');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

const enc = new TextEncoder();
const dec = new TextDecoder();

// ---- tiny JWT verify for Firebase ID tokens (RS256) ----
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
async function importPemKey(pem) {
  const der = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const bin = Buffer.from(der, 'base64');
  return crypto.subtle.importKey(
    'spki', bin,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false, ['verify']
  );
}
async function verifyFirebaseIdToken(idToken, projectId) {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed token');
  const header = JSON.parse(b64urlToBuf(parts[0]).toString('utf8'));
  const payload = JSON.parse(b64urlToBuf(parts[1]).toString('utf8'));
  const sig = b64urlToBuf(parts[2]);
  const data = enc.encode(parts[0] + '.' + parts[1]);

  // Convert PKCS#1 PEM cert from Google to a usable key (extract public key from cert)
  const keys = await getGoogleKeys();
  const certPem = keys[header.kid];
  if (!certPem) throw new Error('Unknown key id');

  // Use X.509 cert -> SubjectPublicKeyInfo. WebCrypto can't parse X.509 directly.
  // Workaround: extract the public key using a manual ASN.1 trick is heavy.
  // Use Node's built-in crypto for verification instead.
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
async function ghRequest(path, { method = 'GET', body, token, raw } = {}) {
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
  if (raw) return r;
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

async function getFileSha(repo, branch, path, token) {
  try {
    const data = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}?ref=${encodeURIComponent(branch)}`, { token });
    return data.sha || null;
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

async function putFile(repo, branch, path, contentBase64, message, token) {
  const sha = await getFileSha(repo, branch, path, token);
  return ghRequest(`/repos/${repo}/contents/${encodeURIComponent(path).replace(/%2F/g, '/')}`, {
    method: 'PUT',
    token,
    body: {
      message,
      content: contentBase64,
      branch,
      ...(sha ? { sha } : {})
    }
  });
}

// ---- main handler ----
export default async function handler(req, res) {
  // CORS (same-origin in prod; broad here for safety)
  res.setHeader('Cache-Control', 'no-store');
  // v46.4 — CORS también en las respuestas reales (antes solo en OPTIONS).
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

  // Auth
  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) return res.status(401).json({ error: 'Missing bearer token' });
  let claims;
  try { claims = await verifyFirebaseIdToken(m[1], projectId); }
  catch (e) { return res.status(401).json({ error: 'Invalid token: ' + e.message }); }

  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) {
    return res.status(403).json({ error: 'Not allowed: ' + email }); }

  // GET: original behavior + v12.1 actions ?action=list&path=... | ?action=read&path=...
  if (req.method === 'GET') {
    const url = new URL(req.url, 'http://x');
    const action = url.searchParams.get('action');
    const qPath = url.searchParams.get('path');
    try {
      if (action === 'list' && qPath) {
        // Validate path stays within repo and is one of the allowed dirs
        if (!/^[\.A-Za-z0-9_\-/]+$/.test(qPath) || qPath.includes('..')) return res.status(400).json({ error:'bad path' });
        try {
          const items = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(qPath)}?ref=${encodeURIComponent(branch)}`, { token });
          if (!Array.isArray(items)) return res.status(200).json({ items: [] });
          return res.status(200).json({ items: items.map(i => ({ name:i.name, path:i.path, type:i.type, size:i.size })) });
        } catch (e) {
          if (e.status === 404) return res.status(200).json({ items: [] });
          throw e;
        }
      }
      if (action === 'read' && qPath) {
        if (!/^[\.A-Za-z0-9_\-/]+$/.test(qPath) || qPath.includes('..')) return res.status(400).json({ error:'bad path' });
        const data = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(qPath)}?ref=${encodeURIComponent(branch)}`, { token });
        return res.status(200).json({ path:qPath, sha:data.sha, content: Buffer.from(data.content||'','base64').toString('utf8'), size:data.size });
      }
      // v39 — listfiles: recursive tree of editable web pages
      if (action === 'listfiles') {
        const extParam = (url.searchParams.get('ext') || 'html,htm,xhtml,php,jsx,tsx,vue,svelte,astro,md,mdx,ejs,njk,hbs,handlebars,pug,jade').toLowerCase();
        const exts = new Set(extParam.split(',').map(s => s.trim()).filter(Boolean));
        /* v95: en el VPS, la lista sale del DISCO de la central (0 GitHub) */
        if (isVpsSave()) {
          try { const files = await localWalkFiles(exts); return res.status(200).json({ files, branch: CENTRAL_BRANCH, src: 'vps' }); }
          catch (e) { /* cae al camino GitHub */ }
        }
        try {
          const tree = await ghRequest(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`, { token });
          const forbidden = /^(?:\.git|\.github\/workflows|node_modules|\.next|dist|build|api)(?:\/|$)/i;
          const files = (tree.tree || [])
            .filter(n => n.type === 'blob' && !forbidden.test(n.path))
            .map(n => ({ path: n.path, size: n.size }))
            .filter(n => {
              const m = n.path.toLowerCase().match(/\.([a-z0-9]+)$/);
              return m && exts.has(m[1]);
            })
            .sort((a,b) => a.path.localeCompare(b.path));
          return res.status(200).json({ files, branch });
        } catch (e) {
          return res.status(500).json({ error: e.message, files: [] });
        }
      }
      // v39 — getfile: read any text file from repo (default index.html for back-compat)
      const filePath = (url.searchParams.get('file') || 'index.html').replace(/^\/+/, '');
      if (!/^[\.A-Za-z0-9_\-/]+$/.test(filePath) || filePath.includes('..')) {
        return res.status(400).json({ error: 'bad file path' });
      }
      /* v95 ⚡ VPS-PRIMERO: el editor lee de TU CENTRAL — cero GitHub */
      if (isVpsSave()) {
        const abs = path.join(SAVE_ROOT(), filePath);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          return res.status(200).json({
            html: await fsp.readFile(abs, 'utf8'),
            sha: null,
            branch: CENTRAL_BRANCH,
            path: filePath,
            src: 'vps'
          });
        }
      }
      const data = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(filePath).replace(/%2F/g,'/')}?ref=${encodeURIComponent(branch)}`, { token });
      return res.status(200).json({
        html: Buffer.from(data.content, 'base64').toString('utf8'),
        sha: data.sha,
        branch,
        path: filePath
      });
    } catch (e) {
      return res.status(e.status || 500).json({ error: e.message });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // POST: { html: string, assets?: [{ path, contentBase64 }], message?: string }
  let body;
  try {
    if (req.body && typeof req.body === 'object') body = req.body;
    else {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    }
  } catch { return res.status(400).json({ error: 'Bad JSON body' }); }

  // v12.1 — Two POST modes:
  //   A) Legacy: { html, assets, message }   -> commit index.html + assets
  //   B) New:    { ops: [{type, path, ...}] } -> generic ops (write_binary, delete, apply_proposal)
  if (Array.isArray(body?.ops)) {
    // v31.2 — broader self-edit allow-list (admin.html + ALL api/*.js + skills/* + memory/* + history/* + assets/*).
    // Only block .git, workflows, .env files.
    const isForbidden = (p) => /^\.git(\/|$)/i.test(p) || /^\.github\/workflows/i.test(p) || /(^|\/)\.env($|\.[a-z]+$)/i.test(p) || p.includes('..');
    const results = [];
    /* v95 ⚡ VPS: las ops del agente también escriben EN LA CENTRAL */
    if (isVpsSave()) {
      for (const op of body.ops) {
        try {
          if (!op || typeof op.type !== 'string' || typeof op.path !== 'string') { results.push({ ok: false, error: 'bad op' }); continue; }
          if (isForbidden(op.path) || !/^[\.A-Za-z0-9_\-/]+$/.test(op.path)) { results.push({ ok: false, error: 'bad/forbidden path: ' + op.path }); continue; }
          const absOp = path.join(SAVE_ROOT(), op.path);
          if (op.type === 'write_binary') {
            let b64 = String(op.base64 || '').replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
            if (!b64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) { results.push({ ok: false, error: 'bad base64' }); continue; }
            await fsp.mkdir(path.dirname(absOp), { recursive: true });
            await fsp.writeFile(absOp, Buffer.from(b64, 'base64'));
            results.push({ ok: true, path: op.path, src: 'vps' });
          } else if (op.type === 'delete') {
            if (fs.existsSync(absOp)) await fsp.unlink(absOp);
            results.push({ ok: true, deleted: op.path, src: 'vps' });
          } else if (op.type === 'apply_proposal') {
            const proposal = JSON.parse(await fsp.readFile(absOp, 'utf8'));
            if (!proposal.file || !proposal.new_content_b64 || isForbidden(proposal.file)) { results.push({ ok: false, error: 'invalid proposal' }); continue; }
            const absT = path.join(SAVE_ROOT(), proposal.file);
            await fsp.mkdir(path.dirname(absT), { recursive: true });
            await fsp.writeFile(absT, Buffer.from(proposal.new_content_b64, 'base64'));
            try { await fsp.unlink(absOp); } catch {}
            results.push({ ok: true, applied: proposal.file, src: 'vps' });
          } else results.push({ ok: false, error: 'unknown op type: ' + op.type });
        } catch (e) { results.push({ ok: false, error: e.message, path: op?.path }); }
      }
      return res.status(200).json({ ok: true, results, src: 'vps', note: 'ops escritas EN TU CENTRAL (VPS)' });
    }
    try {
      for (const op of body.ops) {
        if (!op || typeof op.type !== 'string' || typeof op.path !== 'string') {
          results.push({ ok:false, error:'bad op' }); continue;
        }
        if (isForbidden(op.path) || !/^[\.A-Za-z0-9_\-/]+$/.test(op.path)) {
          results.push({ ok:false, error:'bad/forbidden path: '+op.path }); continue;
        }
        const msg = (op.message || `admin op ${op.type} ${op.path}`).slice(0,200) + ` (${email})`;
        try {
          if (op.type === 'write_binary') {
            let b64 = String(op.base64||'').replace(/^data:[^;]+;base64,/,'').replace(/\s+/g,'');
            if (!b64) { results.push({ ok:false, error:'missing base64' }); continue; }
            if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) { results.push({ ok:false, error:'invalid base64 format' }); continue; }
            const r = await putFile(repo, branch, op.path, b64, msg, token);
            results.push({ ok:true, path:op.path, sha:r.content?.sha });

          } else if (op.type === 'delete') {
            // Need current sha
            const cur = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(op.path)}?ref=${encodeURIComponent(branch)}`, { token });
            await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(op.path)}`, {
              method:'DELETE', token,
              body: JSON.stringify({ message: msg, sha: cur.sha, branch })
            });
            results.push({ ok:true, deleted: op.path });
          } else if (op.type === 'apply_proposal') {
            // Read proposal JSON
            const cur = await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(op.path)}?ref=${encodeURIComponent(branch)}`, { token });
            const proposal = JSON.parse(Buffer.from(cur.content||'','base64').toString('utf8'));
            if (!proposal.file || !proposal.new_content_b64) { results.push({ ok:false, error:'invalid proposal' }); continue; }
            if (!(allowedSelf.has(proposal.file) || proposal.file.startsWith('skills/'))) {
              results.push({ ok:false, error:'proposal targets non-allowed file: '+proposal.file }); continue;
            }
            const r = await putFile(repo, branch, proposal.file, proposal.new_content_b64, `apply proposal: ${proposal.file} (${email})`, token);
            // Delete the proposal file after applying
            try { await ghRequest(`/repos/${repo}/contents/${encodeURIComponent(op.path)}`, { method:'DELETE', token, body: JSON.stringify({ message:'remove applied proposal', sha: cur.sha, branch }) }); } catch {}
            results.push({ ok:true, applied: proposal.file, sha: r.content?.sha });
          } else {
            results.push({ ok:false, error:'unknown op type: '+op.type });
          }
        } catch (e) {
          results.push({ ok:false, error:e.message, path:op.path });
        }
      }
      return res.status(200).json({ ok:true, results });
    } catch (e) {
      return res.status(500).json({ error: e.message, results });
    }
  }

  const { html, assets = [], message, path: targetPath } = body || {};
  if (typeof html !== 'string') return res.status(400).json({ error: 'Missing or invalid html or use ops[] for non-html commits' });
  // v39 — accept arbitrary target page path (default: index.html for back-compat).
  // Drop the legacy >=200 char rule so tiny stub pages also save.
  if (html.length < 1) return res.status(400).json({ error: 'Empty html body' });
  const filePath = (typeof targetPath === 'string' && targetPath.trim()) ? targetPath.trim().replace(/^\/+/, '') : 'index.html';
  if (!/^[\.A-Za-z0-9_\-/]+$/.test(filePath) || filePath.includes('..')) {
    return res.status(400).json({ error: 'Invalid target path: ' + filePath });
  }
  // Forbid sensitive paths
  if (/^\.git(\/|$)/i.test(filePath) || /^\.github\/workflows/i.test(filePath) || /(^|\/)\.env($|\.[a-z]+$)/i.test(filePath)) {
    return res.status(403).json({ error: 'Forbidden path: ' + filePath });
  }
  if (!Array.isArray(assets)) return res.status(400).json({ error: 'assets must be array' });
  if (assets.length > 30) return res.status(400).json({ error: 'Too many assets in one save (max 30)' });

  // Validate asset paths and sizes
  for (const a of assets) {
    if (!a || typeof a.path !== 'string' || typeof a.contentBase64 !== 'string') {
      return res.status(400).json({ error: 'Bad asset entry' });
    }
    if (!/^assets\/[A-Za-z0-9._\-/]+\.[A-Za-z0-9]{2,5}$/.test(a.path) || a.path.includes('..')) {
      return res.status(400).json({ error: 'Invalid asset path: ' + a.path });
    }
    /* v187 · VPS primero: hasta 512 MB por activo en disco local (BYTGON_ASSET_MAX_MB); vía GitHub, 95 MB (tope de su API) */
    const _capMb = isVpsSave() ? (parseInt(process.env.BYTGON_ASSET_MAX_MB, 10) || 512) : 95;
    if (a.contentBase64.length > Math.ceil(_capMb * 1024 * 1024 * 4 / 3)) {
      return res.status(413).json({ error: `Asset too large (max ${_capMb}MB): ` + a.path });
    }
  }

  const commitMsg = (typeof message === 'string' && message.trim()) ? message.slice(0, 200) : `admin: update content (${email})`;

  /* v95 ⚡ VPS: GUARDAR = escribir EN LA CENTRAL. Tu VPS sirve la web,
     así que este guardado está EN VIVO al instante — sin GitHub, sin
     esperar a Vercel. GitHub: cuando TÚ vuelques (Files Lab ⬆). */
  if (isVpsSave()) {
    try {
      const committed = [];
      for (const a of assets) {
        const absA = path.join(SAVE_ROOT(), a.path);
        await fsp.mkdir(path.dirname(absA), { recursive: true });
        await fsp.writeFile(absA, Buffer.from(a.contentBase64, 'base64'));
        committed.push(a.path);
      }
      const absHtml = path.join(SAVE_ROOT(), filePath);
      await fsp.mkdir(path.dirname(absHtml), { recursive: true });
      await fsp.writeFile(absHtml, html, 'utf8');
      return res.status(200).json({ ok: true, assets: committed, branch: CENTRAL_BRANCH, path: filePath, src: 'vps',
        note: 'Guardado EN TU CENTRAL — tu VPS ya sirve este cambio al instante. GitHub queda para cuando TÚ vuelques (Files Lab ⬆ / 🔁 Sync).' });
    } catch (e) { return res.status(500).json({ error: 'central write: ' + e.message }); }
  }

  try {
    // 1) commit each asset first
    const committed = [];
    for (const a of assets) {
      await putFile(repo, branch, a.path, a.contentBase64, `${commitMsg} — ${a.path}`, token);
      committed.push(a.path);
    }
    // 2) commit target page (default: index.html)
    const htmlB64 = Buffer.from(html, 'utf8').toString('base64');
    await putFile(repo, branch, filePath, htmlB64, commitMsg, token);

    return res.status(200).json({ ok: true, assets: committed, branch, path: filePath });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message, data: e.data });
  }
}
