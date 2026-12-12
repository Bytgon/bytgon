// /api/connections.js — v66 «🔌 Conexiones» — interruptores GitHub/Vercel
// ============================================================================
// Panel de control de las conexiones externas de Bytgon. El usuario decide:
//   · si GitHub se usa "en caliente" (cada guardado), como espejo manual o
//     programado, o se apaga del todo;
//   · si Vercel existe para Bytgon o no (y si sus auto-deploys por commit
//     quedan bloqueados vía vercel.json git.deploymentEnabled).
// Todo lo demás (Modo Autónomo, redirector de estado, sync programado) vive
// en lib/connections.js. Auth: el mismo bearer del resto del admin.
//
// GET  ?action=status  → config + efectivo + estado del auto-sync + vercel.json
// POST { action:'set', github?:{enabled,mode,auto_push_every_h,auto_pull_every_h}, vercel?:{enabled} }
// POST { action:'sync_now', op:'push'|'pull'|'sync', message? }   (GitHub real)
// POST { action:'vercel_git', enabled:true|false }  (auto-deploys de Vercel por commit)
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import {
  connectionsConfig, saveConnections, effectiveConnections,
  autoSyncState, autoSyncTick, runWithRealGithub,
} from '../lib/connections.js';
import { isServerless, envLabel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}
async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }

/** Lee vercel.json (central si hay árbol; si no, GitHub real). */
async function readVercelJson() {
  if (!isServerless()) {
    try { return { from: 'central', json: JSON.parse(fs.readFileSync(path.join(ROOT(), 'vercel.json'), 'utf8')) }; } catch {}
  }
  try {
    const repo = process.env.GITHUB_REPO, token = process.env.GITHUB_TOKEN, branch = process.env.GITHUB_BRANCH || 'main';
    if (!repo || !token) return { from: null, json: null };
    const rc = await import('../lib/repo-core.js');
    const f = await runWithRealGithub(() => rc.readFile(repo, branch, token, 'vercel.json'));
    return { from: 'github', json: JSON.parse(f.text || '{}') };
  } catch { return { from: null, json: null }; }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return res.status(401).json({ ok: false, error: String(e?.message || e) }); }

  try {
    const url = new URL(req.url, 'http://x');
    let action = url.searchParams.get('action') || 'status';
    let body = {};
    if (req.method === 'POST') { body = await readBody(req); action = body.action || action; }

    if (action === 'status') {
      const v = await readVercelJson();
      const gitCfg = v.json && v.json.git ? v.json.git : null;
      return res.json({
        ok: true,
        env: envLabel(),
        config: connectionsConfig(),
        effective: effectiveConnections(),
        auto: autoSyncState(),
        vercel_git_deploy: gitCfg ? gitCfg.deploymentEnabled !== false : true, // sin bloque git = auto-deploys ON
        vercel_json_from: v.from,
        note_serverless: isServerless()
          ? 'Estás en Vercel/serverless: la configuración de Conexiones vive en la CENTRAL. Ábrela desde el dominio de tu VPS para cambiarla.'
          : null,
      });
    }

    if (action === 'set') {
      if (isServerless()) return res.status(400).json({ ok: false, error: 'La configuración vive en la central. Abre este panel desde el dominio de tu VPS (o Desktop) para cambiarla.' });
      const cfg = saveConnections({ github: body.github, vercel: body.vercel });
      const eff = effectiveConnections();
      return res.json({
        ok: true, config: cfg, effective: eff,
        note: eff.autonomous
          ? '🔌 Modo Autónomo ACTIVO: los guardados rutinarios (chats, memoria, scheduler, estudios) viven en tu central; GitHub solo cuando tú quieras.'
          : (eff.github.hot ? 'GitHub en caliente: cada guardado también commitea (y Vercel puede rebuildear).' : (eff.github.enabled ? 'GitHub como espejo manual/programado.' : 'GitHub APAGADO por completo.')),
      });
    }

    if (action === 'sync_now') {
      const eff = effectiveConnections();
      if (!eff.github.configured) return res.status(400).json({ ok: false, error: 'GitHub no está configurado (GITHUB_TOKEN/GITHUB_REPO).' });
      if (!eff.github.enabled) return res.status(400).json({ ok: false, error: 'GitHub está APAGADO en Conexiones. Enciéndelo para sincronizar.' });
      const op = String(body.op || 'sync');
      const sync = await import('../lib/bytgon-sync.js');
      /* v67 — por defecto ASÍNCRONO con job + progreso (adiós 502).
         body.wait===true mantiene el modo antiguo (espera el resultado). */
      if (['push', 'pull', 'sync'].includes(op) && body.wait !== true) {
        return res.json(sync.startSyncJob(op, { message: body.message || 'bytgon: volcado manual (🔌 Conexiones)', dryRun: !!body.dryRun, exclude_cats: body.exclude_cats, exclude: body.exclude })); /* v71 */
      }
      if (op === 'push') return res.json(await runWithRealGithub(() => sync.pushToGithub({ message: body.message || 'bytgon: volcado manual (Conexiones v66)' })));
      if (op === 'pull') return res.json(await runWithRealGithub(() => sync.pullFromGithub({ dryRun: !!body.dryRun })));
      if (op === 'sync') return res.json(await runWithRealGithub(() => sync.fullSync({})));
      if (op === 'tick') return res.json(await autoSyncTick(body.force || null));
      return res.status(400).json({ ok: false, error: 'op desconocida: ' + op });
    }

    /* v67 — estado de un job de sync (polling del panel) */
    if (action === 'sync_job') {
      const sync = await import('../lib/bytgon-sync.js');
      const j = sync.getSyncJob(body.id || url.searchParams.get('id'));
      return j ? res.json({ ok: true, job: j }) : res.status(404).json({ ok: false, error: 'job desconocido (¿reinició el server?)' });
    }

    if (action === 'vercel_git') {
      // Bloquea/permite los auto-deploys de Vercel por commit editando
      // vercel.json → git.deploymentEnabled. Central primero; commit a GitHub
      // real para que Vercel lo lea (si GitHub está configurado).
      const enabled = body.enabled !== false;
      const v = await readVercelJson();
      if (!v.json) return res.status(400).json({ ok: false, error: 'No pude leer vercel.json (¿árbol/GitHub accesibles?).' });
      v.json.git = { ...(v.json.git || {}), deploymentEnabled: enabled };
      const text = JSON.stringify(v.json, null, 2) + '\n';
      const out = { ok: true, enabled, central: false, github: false };
      if (!isServerless()) {
        try { fs.writeFileSync(path.join(ROOT(), 'vercel.json'), text); out.central = true; } catch (e) { out.central_error = e.message; }
      }
      try {
        const repo = process.env.GITHUB_REPO, token = process.env.GITHUB_TOKEN, branch = process.env.GITHUB_BRANCH || 'main';
        if (repo && token) {
          const rc = await import('../lib/repo-core.js');
          const r = await runWithRealGithub(() => rc.commitFiles(repo, branch, token, [{ path: 'vercel.json', content: text }], {
            message: `bytgon: auto-deploys de Vercel ${enabled ? 'ACTIVADOS' : 'BLOQUEADOS'} (Conexiones v66)`,
          }));
          out.github = true; out.commit = r.commit || null;
        }
      } catch (e) { out.github_error = e.message; }
      out.note = enabled
        ? 'Vercel volverá a construir en cada push a la rama.'
        : '🧯 Vercel YA NO construirá con cada commit (git.deploymentEnabled=false). Los push manuales a GitHub tampoco disparan builds.';
      return res.json(out);
    }

    return res.status(400).json({ ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
