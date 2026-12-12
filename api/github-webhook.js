// /api/github-webhook.js
// Bytgon — Modo Desarrollador (GitHub Webhook → git pull + rebuild)
// =====================================================================
// Configurar en GitHub:
//   Settings → Webhooks → Add webhook
//   Payload URL: https://tu-vps.tld/api/github-webhook
//   Content type: application/json
//   Secret: <el mismo valor que GITHUB_WEBHOOK_SECRET en tu .env>
//   Events: Just the push event
//
// Verificación HMAC SHA-256 (X-Hub-Signature-256) constant-time.
// DESACTIVADO en Vercel (retorna 501) — usa la integración nativa allí.
// =====================================================================

import crypto from 'node:crypto';
import path from 'node:path';
import { isVercel } from '../lib/vps-detect.js';
import { gitPull, runBuild, loadAppState, spawnBackend, chooseFreePort, APPS_ROOT } from '../lib/vps-deploy.js';
import { deployVhost, nginxAvailable } from '../lib/nginx-manager.js';
import { getEnv } from '../lib/env-cascade.js';

export const config = { runtime: 'nodejs', api: { bodyParser: false } };

function readRaw(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end',  () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function verifySig(secret, raw, header) {
  if (!header || !header.startsWith('sha256=')) return false;
  const mac = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from('sha256=' + mac, 'utf8');
  const b = Buffer.from(header, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (isVercel()) return res.status(501).json({ ok:false, error:'VPS-only endpoint disabled on Vercel' });
  if (req.method !== 'POST') return res.status(405).json({ ok:false, error:'POST only' });

  try {
    const raw = await readRaw(req);
    const secret = await getEnv('GITHUB_WEBHOOK_SECRET');
    if (!secret) return res.status(500).json({ ok:false, error:'GITHUB_WEBHOOK_SECRET not configured' });
    if (!verifySig(secret, raw, req.headers['x-hub-signature-256'])) {
      return res.status(401).json({ ok:false, error:'invalid signature' });
    }

    const event = req.headers['x-github-event'] || '';
    if (event === 'ping') return res.status(200).json({ ok:true, pong:true });
    if (event !== 'push') return res.status(200).json({ ok:true, ignored:event });

    const payload = JSON.parse(raw.toString('utf8'));
    const repoName = payload?.repository?.name || 'app';
    const name = repoName.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 64);
    const dir  = path.join(APPS_ROOT, name);

    // Respondemos ya a GitHub (timeout 10s); el trabajo continúa en background
    res.status(202).json({ ok:true, queued:true, app: name });

    // ---- background pipeline ----
    (async () => {
      try {
        await gitPull(dir);
        const build = await runBuild(dir);
        if (!build.ok && !build.skipped) {
          console.error('[bytgon] build failed', build);
          return;
        }
        const state = (await loadAppState(name)) || {};
        const port = state.port || (await chooseFreePort());

        // Reinicia el backend (mata el anterior si existe)
        if (state.pid) { try { process.kill(state.pid, 'SIGTERM'); } catch {} }
        await spawnBackend(dir, port, name);

        if (await nginxAvailable()) {
          await deployVhost({ name, domain: state.domain || '', port, root: dir });
        }
        console.log('[bytgon] webhook deploy ok:', name);
      } catch (e) {
        console.error('[bytgon] webhook deploy failed:', e);
      }
    })();
  } catch (e) {
    if (!res.headersSent) res.status(500).json({ ok:false, error:String(e?.message||e) });
  }
}
