// /api/_companion-auth.js — derives a stable companion token from existing env
// so the Bytgon Pixel Companion browser extension can authenticate without the
// user pasting any token manually. The token is the same on every request as
// long as the underlying secrets do not change.
//
// Priority:
//   1. BYTGON_COMPANION_TOKEN (explicit override)
//   2. HMAC-SHA256(CRON_SECRET || FIREBASE_PROJECT_ID, 'bytgon-companion-v1')
//
// Either CRON_SECRET or FIREBASE_PROJECT_ID is required (both are already
// configured in every Bytgon deployment).
import { createHmac } from 'node:crypto';

export function getCompanionToken() {
  const override = process.env.BYTGON_COMPANION_TOKEN;
  if (override && override.length >= 16) return override;
  const secret = process.env.CRON_SECRET || process.env.FIREBASE_PROJECT_ID || '';
  const seed = (process.env.FIREBASE_PROJECT_ID || '') + '|' + (process.env.GITHUB_REPO || '');
  if (!secret) return null;
  return 'bcx_' + createHmac('sha256', secret).update('bytgon-companion-v1|' + seed).digest('hex').slice(0, 48);
}

export function setCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Bytgon-Companion, X-Bytgon-Source, X-Cron-Secret, X-No-Piggyback');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Vary', 'Origin');
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }
  return false;
}
