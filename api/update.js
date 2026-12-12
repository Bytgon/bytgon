// /api/update.js — 🚀 ACTUALIZACIONES · la puerta del dueño de una semilla (v170)
// ============================================================================
// La usa el banner del panel (assets/bytgon-update.js). Misma auth que todo lo
// admin (Google, 🎫 Pase de Casa, Desktop) salvo «ping», que es público y sin
// secretos (lo sondea el banner mientras el servicio reinicia, y el script).
//
//   GET  ?action=ping                → {ok, version, publisher, uptime}  (público)
//   GET  ?action=status              → versión actual, última comprobación,
//                                      disponible, trabajo en curso, resultado de
//                                      la última aplicación, copias de seguridad
//   POST ?action=check {force?}      → consulta el feed (caché 6 h)
//   POST ?action=apply {password?}   → reclama (valida la contraseña YA) y aplica
//                                      en segundo plano; sondea status
//   POST ?action=rollback {version, restart?} → restaura la copia de seguridad
//   POST ?action=dismiss {version?}  → silenciar esa versión
//
// Nunca expone seed_secret. En serverless: honestidad total (no aplica).
// ============================================================================

import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import * as U from '../lib/updater.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') return resolve(req.body);
    if (typeof req.body === 'string') { try { return resolve(JSON.parse(req.body)); } catch { return resolve({}); } }
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > 1e6) { reject(new Error('Cuerpo demasiado grande.')); try { req.destroy(); } catch {} } });
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { reject(new Error('JSON inválido.')); } });
    req.on('error', reject);
  });
}
function hostOf(req) {
  return String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }

  const url = new URL(req.url, 'http://x');
  const action = url.searchParams.get('action') || 'status';

  try { U.assertUpdaterLocal(action); }
  catch (e) { return json(res, e.status || 400, { ok: false, error: String(e.message || e), not_local: true }); }

  if (action === 'ping') {
    return json(res, 200, { ok: true, service: 'bytgon-update', version: U.currentVersion(), publisher: U.isPublisher(), uptime: Math.round(process.uptime()), pid: process.pid, at: new Date().toISOString() });
  }

  /* v176 — AVISO EMPUJADO por Bytgon Cloud al publicar: pública, firmada (HMAC con sha256 del secreto de esta semilla), fresca (±10 min).
     Fuerza la comprobación del feed: el banner sale al abrir el panel (o en ≤1 min si ya está abierto) y los dueños reciben el correo. */
  if (action === 'cloud-notify') {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST' });
    const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const now = Date.now(); const hits = (globalThis.__bytNotifyHits ||= new Map()); const h = hits.get(ip) || []; const recent = h.filter((t) => now - t < 3600e3); if (recent.length >= 20) return json(res, 429, { ok: false, code: 'rate-limited' }); recent.push(now); hits.set(ip, recent);
    let body = {}; try { body = await readBody(req); } catch { return json(res, 400, { ok: false, code: 'bad-body' }); }
    const v = U.verifyCloudNotify(body); if (!v.ok) return json(res, 403, { ok: false, code: v.code });
    if (U.isPublisher()) return json(res, 200, { ok: true, publisher: true });
    try { const r = await U.check({ force: true, domain: hostOf(req) }); return json(res, 200, { ok: true, available: !!r.available, latest_version: r.latest ? r.latest.version : null, current: r.current }); }
    catch (e) { return json(res, 200, { ok: false, code: e?.code || 'check-failed' }); }
  }

  try { await verifyFirebaseHeaderOrThrow(req); }
  catch (e) { return json(res, 401, { ok: false, error: 'auth: ' + (e.message || e) }); }

  let body = {};
  if (req.method === 'POST') {
    try { body = await readBody(req); }
    catch (e) { return json(res, 400, { ok: false, error: String(e.message || e) }); }
  }

  try {
    if (action === 'status') return json(res, 200, U.status());

    if (action === 'check') {
      const r = await U.check({ force: !!body.force || url.searchParams.get('force') === '1', domain: hostOf(req) });
      return json(res, 200, r);
    }

    if (action === 'apply') {
      const r = await U.startApply({ password: String(body.password || ''), version: String(body.version || ''), domain: hostOf(req) });
      return json(res, 200, r);
    }

    if (action === 'rollback') {
      const r = U.rollback(String(body.version || ''), { restart: body.restart !== false });
      return json(res, 200, { ok: true, ...r });
    }

    if (action === 'dismiss') return json(res, 200, U.dismiss(String(body.version || '')));

    if (action === 'backups') return json(res, 200, { ok: true, backups: U.listBackups() });

    return json(res, 400, { ok: false, error: 'action desconocida: ' + action });
  } catch (e) {
    return json(res, e?.status || 500, { ok: false, error: String(e?.message || e).slice(0, 400), code: e?.code || 'error' });
  }
}
