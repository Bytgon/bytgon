// /api/companion-config.js — PUBLIC endpoint used by the Bytgon Pixel Companion
// extension to discover the API base when it cannot detect it from the admin
// page. It does NOT return the companion token (only confirms the deployment
// is reachable and exposes safe metadata).
import { setCors, getCompanionToken } from './_companion-auth.js';

export const config = { runtime: 'nodejs' };

export default function handler(req, res) {
  if (setCors(req, res)) return;
  const host = req.headers['x-forwarded-host'] || req.headers.host || process.env.VERCEL_URL || '';
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const apiBase = host ? `${proto}://${host}` : '';
  res.status(200).json({
    ok: true,
    apiBase,
    apiPath: '/api/admin-ai',
    hasCompanionToken: !!getCompanionToken(),
    pairUrl: apiBase ? apiBase + '/' : ''
  });
}
