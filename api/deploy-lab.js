// /api/deploy-lab.js — v66 «🚀 LAUNCH LAB» — el Vercel de TU VPS
// ============================================================================
// API del panel deploy-lab.html y de la tool deploy_lab del agente.
// Deploys ilimitados desde GitHub / árbol de la central / ZIP, con builds,
// releases, rollback instantáneo, dominios+HTTPS, logs y supervisor.
// Motor: lib/deploy-engine.js (solo VPS; en Vercel responde honestamente).
// Auth: mismo bearer del admin (Firebase / sesión local del Desktop).
//
// GET  ?action=status                         → resumen del Launch Lab
// GET  ?action=apps                           → lista de apps
// GET  ?action=app&name=x                     → una app (releases incluidas)
// GET  ?action=logs&name=x&kind=build|run[&release=]  → tail del log
// POST { action:'create'|'set', name, source:{kind,repo,branch,path}, domains, type, build_cmd, output_dir, keep_alive, auto_deploy, env }
// POST { action:'deploy', name, zip_base64? }  (zip_base64 solo para kind:zip)
// POST { action:'rollback', name, release }
// POST { action:'start'|'stop'|'restart'|'delete', name }
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isVps, envLabel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('x-ll-build', '228.0');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}
async function readBody(req, maxBytes = 120 * 1024 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; let total = 0;
  for await (const c of req) { total += c.length; if (total > maxBytes) throw new Error('Body demasiado grande'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

const NOT_VPS_MSG = 'El Launch Lab vive en tu VPS (la central): ahí es donde se despliegan las apps. Abre este panel desde el dominio del VPS. En Vercel no hay disco persistente ni nginx — y precisamente de eso te libera el Launch Lab.';

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return res.status(401).json({ ok: false, error: String(e?.message || e) }); }

  let eng;
  try { eng = await import('../lib/deploy-engine.js'); }
  catch (e) { return res.status(500).json({ ok: false, error: 'deploy-engine no disponible: ' + (e?.message || e) }); }

  try {
    const url = new URL(req.url, 'http://x');
    let action = url.searchParams.get('action') || 'status';
    let body = {};
    if (req.method === 'POST') { body = await readBody(req); action = body.action || action; }

    if (action === 'status') {
      return res.json({ ...eng.launchLabStatus(), env: envLabel(), note: isVps() ? null : NOT_VPS_MSG });
    }
    if (!isVps()) return res.status(400).json({ ok: false, env: envLabel(), error: NOT_VPS_MSG });

    switch (action) {
      case 'apps': return res.json({ ok: true, apps: eng.listApps().map((a) => ({ ...a, deploying: eng.isDeploying(a.name) })) });
      case 'app': {
        const nm = url.searchParams.get('name') || body.name || '';
        const a = eng.getApp(nm);
        return a ? res.json({ ok: true, app: { ...a, deploying: eng.isDeploying(nm) } }) : res.status(404).json({ ok: false, error: 'App no encontrada' });
      }
      case 'logs':
        return res.json(eng.appLogs(url.searchParams.get('name') || body.name || '', {
          kind: url.searchParams.get('kind') || body.kind || 'build',
          release: url.searchParams.get('release') || body.release || undefined,
          from: url.searchParams.get('from') ?? body.from ?? null,   /* v228: seguir el registro en vivo (solo lo nuevo) */
        }));
      case 'create':
      case 'set': {
        const app = eng.upsertApp(body);
        return res.json({ ok: true, app, note: action === 'create' ? 'App registrada. Lanza su primer deploy cuando quieras.' : 'Configuración guardada.' });
      }
      case 'deploy': {
        /* v67 — por defecto ASÍNCRONO: el deploy (clone+build) puede tardar
           muchos minutos → la petición vuelve al instante y el panel sigue el
           build log en vivo (adiós 502). body.wait===true = modo antiguo. */
        if (body.wait === true) return res.json(await eng.deployApp(body.name, { zipBase64: body.zip_base64 }));
        if (eng.isDeploying(body.name)) return res.json({ ok: false, error: 'Ya hay un deploy en curso de ' + body.name });
        eng.deployApp(body.name, { zipBase64: body.zip_base64 }).catch(() => {});
        return res.json({ ok: true, started: true, name: body.name, note: 'Deploy en marcha — sigue el build log en vivo.' });
      }
      case 'cancel':   /* v228 · (si el motor que está en memoria es el de antes de reiniciar, todavía no sabe cancelar: se dice) */
        if (typeof eng.cancelDeploy !== 'function') return res.status(409).json({ ok: false, code: 'needs-restart', error: 'Cancelar un despliegue llega al reiniciar Bytgon' });
        return res.json(eng.cancelDeploy(body.name));
      case 'rollback': return res.json(await eng.rollbackApp(body.name, body.release));
      case 'start': return res.json(await eng.startApp(body.name));
      case 'stop': return res.json(await eng.stopApp(body.name));
      case 'restart': { await eng.stopApp(body.name).catch(() => {}); return res.json(await eng.startApp(body.name)); }
      case 'delete': return res.json(await eng.deleteApp(body.name, { removeFiles: body.remove_files !== false }));
      default: return res.status(400).json({ ok: false, error: 'action desconocida: ' + action });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
