// /api/admin-env.js
// v31.3 — Persist API keys reliably to BOTH:
//   1) Vercel project env vars (via Vercel REST API) — survives across deploys
//   2) .env at the root of the GitHub repo — readable by the agent at runtime
//
// POST body:
//   {
//     keys:   { KEY_NAME: "value", ... },   // required, plain object
//     vercel: { token, project },           // optional; if missing, uses env VERCEL_TOKEN/VERCEL_PROJECT_ID
//     write_env: true,                      // optional; commit .env in repo (default true)
//     vercel_targets: ["production","preview","development"]  // default all three
//   }
//
// Returns per-key status so the panel can display real errors.

export const config = { runtime: 'nodejs' };

function bad(res, code, msg) {
  res.status(code).json({ ok:false, error: msg });
}

async function ghGetFile(repo, branch, path, token) {
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path)}?ref=${encodeURIComponent(branch)}`, {
    headers: { Authorization: 'Bearer '+token, Accept:'application/vnd.github+json' }
  });
  if (r.status === 404) return { sha: null, content: '' };
  if (!r.ok) throw new Error(`GET ${path} ${r.status}`);
  const j = await r.json();
  return { sha: j.sha, content: Buffer.from(j.content||'', 'base64').toString('utf8') };
}
async function ghPutFile(repo, branch, path, content, message, token, sha) {
  const body = { message, branch, content: Buffer.from(content,'utf8').toString('base64') };
  if (sha) body.sha = sha;
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURIComponent(path)}`, {
    method:'PUT',
    headers:{ Authorization:'Bearer '+token, Accept:'application/vnd.github+json' },
    body: JSON.stringify(body)
  });
  if (!r.ok) throw new Error(`PUT ${path} ${r.status}: ${(await r.text()).slice(0,200)}`);
  return r.json();
}

function mergeDotenv(existing, updates) {
  const lines = existing.split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const m = line.match(/^([A-Z0-9_]+)\s*=/i);
    if (m && Object.prototype.hasOwnProperty.call(updates, m[1])) {
      out.push(`${m[1]}=${updates[m[1]]}`);
      seen.add(m[1]);
    } else {
      out.push(line);
    }
  }
  for (const [k,v] of Object.entries(updates)) {
    if (!seen.has(k)) out.push(`${k}=${v}`);
  }
  // strip leading empty lines
  while (out.length && out[0].trim()==='') out.shift();
  return out.join('\n').replace(/\n+$/,'') + '\n';
}

async function vercelResolveProject(token, projectInput) {
  if (!projectInput) return { error:'no project id/slug' };
  if (/^prj_/.test(projectInput)) return { id: projectInput };
  // Try by slug
  const r = await fetch(`https://api.vercel.com/v9/projects/${encodeURIComponent(projectInput)}`, {
    headers: { Authorization:'Bearer '+token }
  });
  if (!r.ok) return { error: `project lookup ${r.status}: ${(await r.text()).slice(0,200)}` };
  const j = await r.json();
  return { id: j.id };
}

async function vercelUpsertEnv(token, projectId, key, value, targets) {
  // Find existing
  const list = await fetch(`https://api.vercel.com/v9/projects/${projectId}/env?decrypt=false`, {
    headers: { Authorization:'Bearer '+token }
  });
  if (!list.ok) return { ok:false, error:`list env ${list.status}` };
  const lj = await list.json();
  const existing = (lj.envs||[]).filter(e => e.key === key);
  // Delete duplicates to avoid stale conflict
  for (const e of existing) {
    await fetch(`https://api.vercel.com/v9/projects/${projectId}/env/${e.id}`, {
      method:'DELETE', headers:{ Authorization:'Bearer '+token }
    });
  }
  const r = await fetch(`https://api.vercel.com/v10/projects/${projectId}/env?upsert=true`, {
    method:'POST',
    headers:{ Authorization:'Bearer '+token, 'Content-Type':'application/json' },
    body: JSON.stringify({ key, value, type:'encrypted', target: targets })
  });
  if (!r.ok) return { ok:false, error:`POST env ${r.status}: ${(await r.text()).slice(0,200)}` };
  return { ok:true };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') { res.status(200).end(); return; }
  if (req.method !== 'POST') return bad(res, 405, 'POST only');

  /* v214 · SIEMPRE con la sesión del dueño. Esta ruta escribe variables en Vercel y en el .env del repositorio con las credenciales
     del servidor y no comprobaba quién llamaba (en un servidor propio no llegaba a actuar solo porque `req.body` venía vacío; en
     Vercel, sí). Entra el dueño con su sesión (Authorization: Bearer …) o una petición hecha desde la propia máquina. */
  {
    const ra = String((req.socket && req.socket.remoteAddress) || '');
    const local = /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip'];
    let owner = false;
    if (/^Bearer\s+\S+/i.test(String(req.headers.authorization || ''))) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); owner = true; } catch { /* no es el dueño */ } }
    if (!owner && !local) return bad(res, 401, 'Unauthorized: inicia sesión');
  }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return bad(res, 400, 'invalid JSON'); } }
  if (!body || typeof body !== 'object') return bad(res, 400, 'body required');

  const keys = body.keys && typeof body.keys === 'object' ? body.keys : null;
  if (!keys || !Object.keys(keys).length) return bad(res, 400, 'keys object required');

  // Sanitize keys (uppercase, [A-Z0-9_])
  const clean = {};
  for (const [k,v] of Object.entries(keys)) {
    if (v == null || v === '') continue;
    const kk = String(k).toUpperCase().replace(/[^A-Z0-9_]/g,'_');
    clean[kk] = String(v);
  }
  if (!Object.keys(clean).length) return bad(res, 400, 'no valid keys');

  const result = { ok:true, vercel:{ skipped:true }, github:{ skipped:true }, keys: Object.keys(clean) };

  // --- Vercel ---
  const vTok = body.vercel?.token || process.env.VERCEL_TOKEN || process.env.VERCEL_API_TOKEN;
  const vProj = body.vercel?.project || process.env.VERCEL_PROJECT_ID;
  const targets = Array.isArray(body.vercel_targets) ? body.vercel_targets : ['production','preview','development'];
  /* v205 · lo local prevalece: con Vercel apagado en Conexiones (lo normal en un servidor u ordenador) las claves que se guardan
     NO se envían a Vercel. Antes se enviaban siempre que hubiera credenciales, estuviera como estuviera el interruptor. */
  let vercelOn = true;
  try { const [{ connectionsConfig }, { isServerless }] = await Promise.all([import('../lib/connections.js'), import('../lib/vps-detect.js')]); if (!isServerless() && connectionsConfig().vercel.enabled === false) { vercelOn = false; result.vercel = { skipped: true, reason: 'vercel_off', note: 'Vercel está apagado en Conexiones: la clave se guarda solo en este servidor.' }; } } catch {}
  if (vercelOn && vTok && vProj) {
    const proj = await vercelResolveProject(vTok, vProj);
    if (proj.error) {
      result.vercel = { ok:false, error: proj.error };
    } else {
      const perKey = {};
      let okN = 0, failN = 0;
      for (const [k,v] of Object.entries(clean)) {
        const r = await vercelUpsertEnv(vTok, proj.id, k, v, targets);
        perKey[k] = r;
        if (r.ok) okN++; else failN++;
      }
      result.vercel = { ok: failN===0, project_id: proj.id, ok_count: okN, fail_count: failN, per_key: perKey };
    }
  }

  // --- GitHub .env ---
  const ghTok = process.env.GITHUB_TOKEN;
  const repo  = process.env.GITHUB_REPO;
  const branch= process.env.GITHUB_BRANCH || 'main';
  const writeEnv = body.write_env !== false;
  if (writeEnv && ghTok && repo) {
    try {
      const cur = await ghGetFile(repo, branch, '.env', ghTok);
      const merged = mergeDotenv(cur.content || '', clean);
      if (merged !== cur.content) {
        await ghPutFile(repo, branch, '.env', merged, `agent: update ${Object.keys(clean).length} env keys [skip ci]`, ghTok, cur.sha);
      }
      // Also ensure .env is gitignored to avoid the panel re-displaying it as a tracked file warning.
      try {
        const gi = await ghGetFile(repo, branch, '.gitignore', ghTok);
        if (!/^\.env$/m.test(gi.content || '')) {
          const newGi = (gi.content || '').replace(/\s*$/,'') + '\n.env\n';
          await ghPutFile(repo, branch, '.gitignore', newGi, 'agent: add .env to .gitignore [skip ci]', ghTok, gi.sha);
        }
      } catch {}
      result.github = { ok:true, path:'.env', keys_written: Object.keys(clean).length };
    } catch (e) {
      result.github = { ok:false, error: String(e.message||e) };
    }
  }

  // If neither backend succeeded, mark overall failure but still return 200 with detail.
  const anyOk = result.vercel?.ok || result.github?.ok;
  if (!anyOk) result.ok = false;
  res.status(200).json(result);
}
