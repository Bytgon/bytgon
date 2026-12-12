// /api/admin-vercel.js — v37 "Vercel control"
// Manage your Vercel project's deployments from inside the agent: list deploys,
// trigger a manual redeploy, roll back by promoting a previous deployment.
//
// Auth: same Firebase ID token + ADMIN_EMAILS allowlist used by the rest.
//
// ENV vars expected:
//   FIREBASE_PROJECT_ID, ADMIN_EMAILS
//   VERCEL_TOKEN (or VERCEL_API_TOKEN), VERCEL_PROJECT_ID (or pass body.project)
//   VERCEL_TEAM_ID (optional — only needed for team-scoped tokens)
//
// Actions:
//   GET  ?action=project                          → project info (name, framework, latest deploy)
//   GET  ?action=deployments[&limit=20&state=]    → list deployments (newest first)
//   GET  ?action=deployment&id=<dpl_xxx>          → one deployment + readyState + url
//   POST { action:'redeploy', id?, target?, name? }  → trigger a new deployment cloning <id> (or HEAD)
//   POST { action:'promote',  id }                → promote that deployment to production (rollback)
//   POST { action:'cancel',   id }                → cancel a deployment
//   POST { action:'delete',   id }                → delete a deployment

export const config = { runtime: 'nodejs', maxDuration: 60 };

/* ----- Firebase verify (same as admin-save/repo) ----- */
const enc = new TextEncoder();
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
function b64urlToBuf(s){ s=s.replace(/-/g,'+').replace(/_/g,'/'); while(s.length%4) s+='='; return Buffer.from(s,'base64'); }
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
  v.update(parts[0] + '.' + parts[1]); v.end();
  if (!v.verify(pub, sig)) throw new Error('Bad signature');
  const now = Math.floor(Date.now()/1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  return payload;
}

/* ----- Vercel fetch ----- */
async function vercel(path, { method='GET', token, body, team } = {}) {
  const sep = path.includes('?') ? '&' : '?';
  const url = `https://api.vercel.com${path}${team ? sep + 'teamId=' + encodeURIComponent(team) : ''}`;
  const r = await fetch(url, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      ...(body ? { 'Content-Type':'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const err = new Error(`Vercel ${method} ${path} → ${r.status}: ${typeof data==='string'?data:(data?.error?.message||JSON.stringify(data))}`);
    err.status = r.status; err.data = data;
    throw err;
  }
  return data;
}

async function resolveProject(token, team, projectInput) {
  if (!projectInput) throw new Error('Missing VERCEL_PROJECT_ID');
  if (/^prj_/.test(projectInput)) return { id: projectInput };
  const p = await vercel(`/v9/projects/${encodeURIComponent(projectInput)}`, { token, team });
  return { id: p.id, name: p.name, framework: p.framework };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }

  const projectIdFb = process.env.FIREBASE_PROJECT_ID;
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!projectIdFb || !allowed.length) return res.status(500).json({ error:'Server not configured (FIREBASE_PROJECT_ID/ADMIN_EMAILS).' });

  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) return res.status(401).json({ error: 'Missing bearer token' });
  let claims;
  try { claims = await verifyFirebaseIdToken(m[1], projectIdFb); }
  catch (e) { return res.status(401).json({ error: 'Invalid token: ' + e.message }); }
  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || !allowed.includes(email)) return res.status(403).json({ error: 'Not allowed: ' + email });

  /* v66 — 🔌 Conexiones: si el usuario APAGÓ Vercel, este endpoint no llama a
     la API de Vercel para nada y lo dice claro. Su plataforma de deploys es el
     🚀 Launch Lab (/deploy-lab.html). Reactivable en Conexiones. */
  try {
    const m = await import('../lib/connections.js');
    if (!m.effectiveConnections().vercel.enabled) {
      return res.status(400).json({ error: '🔌 Vercel está APAGADO por ti (Conexiones). Tu central hace todo el trabajo y el 🚀 Launch Lab (/deploy-lab.html) es tu plataforma de deploys. Enciéndelo en 🔌 Conexiones si algún día lo quieres.', vercel_off: true });
    }
  } catch {}

  try {
    const url = new URL(req.url, 'http://x');
    let action = url.searchParams.get('action');
    let body = {};
    if (req.method === 'POST') {
      const chunks=[]; for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      try { body = raw ? JSON.parse(raw) : {}; } catch { return res.status(400).json({ error:'Invalid JSON' }); }
      action = body.action || action;
    }

    const vTok = body.token || process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN;
    const vTeam = body.team || process.env.VERCEL_TEAM_ID || null;
    const vProjInput = body.project || process.env.VERCEL_PROJECT_ID;
    if (!vTok) return res.status(400).json({ error:'Missing VERCEL_TOKEN' });
    if (!vProjInput) return res.status(400).json({ error:'Missing VERCEL_PROJECT_ID' });

    const proj = await resolveProject(vTok, vTeam, vProjInput);
    const projectId = proj.id;

    if (req.method === 'GET') {
      if (action === 'project') {
        const p = await vercel(`/v9/projects/${projectId}`, { token: vTok, team: vTeam });
        return res.json({ ok:true, project: {
          id:p.id, name:p.name, framework:p.framework, accountId:p.accountId,
          targets: p.targets || null,
          latestProductionUrl: p.targets?.production?.url || null,
          latestProductionAlias: p.targets?.production?.alias || null,
          updatedAt: p.updatedAt
        } });
      }

      if (action === 'deployments') {
        const limit = Math.min(parseInt(url.searchParams.get('limit')||'20',10)||20, 100);
        const state = url.searchParams.get('state'); // BUILDING / READY / ERROR / CANCELED / QUEUED
        const target = url.searchParams.get('target'); // production / preview
        const q = new URLSearchParams({ projectId, limit:String(limit) });
        if (state) q.set('state', state);
        if (target) q.set('target', target);
        const d = await vercel(`/v6/deployments?${q}`, { token: vTok, team: vTeam });
        return res.json({ ok:true, deployments: (d.deployments||[]).map(x => ({
          uid: x.uid, name: x.name, url: x.url, source: x.source,
          state: x.state, readyState: x.readyState, type: x.type,
          target: x.target, created: x.created, ready: x.ready,
          creator: x.creator?.username || x.creator?.email || '',
          meta: { sha: x.meta?.githubCommitSha, msg: x.meta?.githubCommitMessage, branch: x.meta?.githubCommitRef },
          inspectorUrl: x.inspectorUrl
        })) });
      }

      if (action === 'deployment') {
        const id = url.searchParams.get('id');
        if (!id) return res.status(400).json({ error:'missing id' });
        const d = await vercel(`/v13/deployments/${encodeURIComponent(id)}`, { token: vTok, team: vTeam });
        return res.json({ ok:true, deployment: d });
      }

      return res.status(400).json({ error:'unknown action' });
    }

    if (req.method !== 'POST') return res.status(405).json({ error:'Method not allowed' });

    if (action === 'redeploy') {
      // If id provided, fetch that deployment to clone its gitSource. Otherwise re-trigger the latest READY.
      let src = body.id;
      let dep = null;
      if (src) {
        dep = await vercel(`/v13/deployments/${encodeURIComponent(src)}`, { token: vTok, team: vTeam });
      } else {
        const ls = await vercel(`/v6/deployments?projectId=${projectId}&limit=1&state=READY`, { token: vTok, team: vTeam });
        dep = ls.deployments?.[0];
        if (!dep) return res.status(404).json({ error:'no previous deployment to redeploy' });
        // fetch full details
        dep = await vercel(`/v13/deployments/${encodeURIComponent(dep.uid)}`, { token: vTok, team: vTeam });
      }
      const target = body.target || dep.target || 'production';
      const name = body.name || dep.name || proj.name;
      const gitSource = dep.gitSource || dep.meta?.gitSource || null;
      if (!gitSource) {
        return res.status(400).json({ error:'cannot redeploy: no gitSource on selected deployment. Try connecting the project to GitHub.' });
      }
      // Force a fresh build (no cache) for true "manual deploy"
      const create = await vercel('/v13/deployments', {
        method:'POST', token: vTok, team: vTeam,
        body: { name, project: projectId, target, gitSource }
      });
      return res.json({ ok:true, deployment: { uid: create.id || create.uid, url: create.url, readyState: create.readyState, target } });
    }

    if (action === 'promote') {
      const id = body.id;
      if (!id) return res.status(400).json({ error:'missing id' });
      // Promote = re-route production alias to that deployment
      const out = await vercel(`/v10/projects/${projectId}/promote/${encodeURIComponent(id)}`, {
        method:'POST', token: vTok, team: vTeam
      });
      return res.json({ ok:true, promoted: id, result: out || null });
    }

    if (action === 'cancel') {
      const id = body.id;
      if (!id) return res.status(400).json({ error:'missing id' });
      const out = await vercel(`/v12/deployments/${encodeURIComponent(id)}/cancel`, {
        method:'PATCH', token: vTok, team: vTeam
      });
      return res.json({ ok:true, canceled: id, result: out });
    }

    if (action === 'delete') {
      const id = body.id;
      if (!id) return res.status(400).json({ error:'missing id' });
      const out = await vercel(`/v13/deployments/${encodeURIComponent(id)}`, {
        method:'DELETE', token: vTok, team: vTeam
      });
      return res.json({ ok:true, deleted: id, result: out });
    }

    return res.status(400).json({ error:'unknown action' });
  } catch (e) {
    const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
    return res.status(status).json({ error: e.message || String(e), data: e.data || null });
  }
}
