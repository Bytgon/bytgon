// /api/admin-resync.js
// Re-descarga/repara variables de Vercel al .env local del VPS sin reiniciar.
// POST /api/admin-resync -> { ok, added, replaced, kept, total, missing, warning? }

export const config = { runtime: 'nodejs', maxDuration: 30 };

import { timingSafeEqual } from 'node:crypto';
import { hasUsableEnvValue, pullAllFromVercel } from '../lib/env-cascade.js';
import { isVercel } from '../lib/vps-detect.js';

function safeEq(a, b) {
  if (!a || !b) return false;
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

function checkToken(req) {
  const got = req.headers['x-admin-token']
    || req.headers['x-vps-env-token']
    || (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
    || (req.url.includes('token=') ? new URL(req.url, 'http://x').searchParams.get('token') : '');
  const candidates = [
    process.env.ADMIN_TOKEN,
    process.env.CRON_SECRET,
    process.env.BYTGON_VPS_ENV_EXPORT_TOKEN,
    process.env.VERCEL_API_TOKEN,
    process.env.VERCEL_TOKEN,
  ].filter(hasUsableEnvValue);
  return candidates.length > 0 && candidates.some((token) => safeEq(got, token));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization,x-admin-token,x-vps-env-token');
    return res.status(204).end();
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  if (!checkToken(req)) return res.status(401).json({ ok: false, error: 'Unauthorized' });

  if (isVercel()) return res.status(200).json({ ok: true, skipped: true, reason: 'running on Vercel' });

  const r = await pullAllFromVercel();
  return res.status(r.ok ? 200 : 500).json(r);
}
