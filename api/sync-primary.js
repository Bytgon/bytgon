// /api/sync-primary.js — Bytgon principal + sincronización protegida (v48)
// ============================================================================
// Panel de control del "Bytgon principal" y del sync REST guardado
// (lib/bytgon-sync.js). Funciona igual en Desktop, VPS y (lectura) Vercel.
//
// Auth: el MISMO bearer que el resto del admin (Firebase ID token, o la
// sesión local de escritorio — ambos pasan por verifyFirebaseHeaderOrThrow).
//
// GET  ?action=status      → estado completo: nodo, principal, dispositivos,
//                            diferencias local↔GitHub, pendientes
// GET  ?action=pending     → lista de cambios entrantes retenidos (principal)
// GET  ?action=devices     → dispositivos registrados
// POST { action:'set_primary', primary:'vps'|'desktop'|'github'|'mobile' }
// POST { action:'register_device', kind, version?, host? }
// POST { action:'mark_asked' }             (la pregunta de elección ya se mostró)
// POST { action:'pull', dryRun? }          (GitHub → este nodo, con guardia)
// POST { action:'push', message? }         (este nodo → GitHub, seguro)
// POST { action:'sync' }                   (pull + push)
// POST { action:'approve', id }            (aplicar un pendiente)
// POST { action:'reject', id }             (descartar un pendiente)
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import {
  syncStatus, pullFromGithub, pushToGithub, fullSync,
  listPending, approvePending, rejectPending,
  resolvePrimary, setPrimary, markPrimaryAsked,
  loadDevices, registerDevice, thisNode,
  startSyncJob, getSyncJob, /* v67 — jobs en 2º plano (adiós 502) */
} from '../lib/bytgon-sync.js';
/* v66 — 🔌 Conexiones: el push/pull explícito debe hablar con el GitHub REAL
   aunque el Modo Autónomo esté redirigiendo el estado a la central. */
import { runWithRealGithub } from '../lib/connections.js';

export const config = { runtime: 'nodejs', maxDuration: 300 };

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  try {
    await verifyFirebaseHeaderOrThrow(req);
  } catch (e) {
    return res.status(401).json({ ok: false, error: String(e?.message || e) });
  }

  try {
    const url = new URL(req.url, 'http://x');
    let action = url.searchParams.get('action') || '';
    let body = {};
    if (req.method === 'POST') {
      body = await readBody(req);
      action = body.action || action;
    }

    switch (action) {
      case '':
      case 'status': {
        // registrar de paso este nodo (barato y mantiene devices.json vivo)
        try { registerDevice(thisNode()); } catch {}
        return res.json(await syncStatus());
      }
      case 'pending':
        return res.json({ ok: true, ...listPending() });
      case 'devices':
        return res.json({ ok: true, node: thisNode(), primary: resolvePrimary(), ...loadDevices() });
      case 'set_primary': {
        const cfg = setPrimary(String(body.primary || ''), 'user');
        return res.json({ ok: true, primary: cfg });
      }
      case 'register_device': {
        const kind = String(body.kind || thisNode());
        if (!['vps', 'desktop', 'github', 'mobile'].includes(kind)) return res.status(400).json({ ok: false, error: 'kind inválido' });
        return res.json({ ok: true, devices: registerDevice(kind, body).devices });
      }
      case 'mark_asked':
        return res.json({ ok: true, primary: markPrimaryAsked() });
      case 'pull':
        return res.json(await runWithRealGithub(() => pullFromGithub({ dryRun: !!body.dryRun }))); /* v66 */
      case 'push':
        return res.json(await runWithRealGithub(() => pushToGithub({ message: body.message }))); /* v66 */
      case 'sync':
        return res.json(await runWithRealGithub(() => fullSync({ force: !!body.force }))); /* v66 */
      /* v67 — versión ASÍNCRONA con progreso: la petición vuelve al instante
         (adiós 502 con árboles pesados) y el panel hace polling con 'job'. */
      case 'push_async': return res.json(startSyncJob('push', { message: body.message, exclude_cats: body.exclude_cats, exclude: body.exclude })); /* v71: selección */
      case 'pull_async': return res.json(startSyncJob('pull', { dryRun: !!body.dryRun }));
      case 'sync_async': return res.json(startSyncJob('sync', { message: body.message }));
      case 'job': {
        const j = getSyncJob(body.id || url.searchParams.get('id'));
        return j ? res.json({ ok: true, job: j }) : res.status(404).json({ ok: false, error: 'job desconocido (¿reinició el server?)' });
      }
      case 'approve':
        return res.json(approvePending(String(body.id || '')));
      case 'reject':
        return res.json(rejectPending(String(body.id || '')));
      default:
        return res.status(400).json({ ok: false, error: 'action desconocida: ' + action });
    }
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
