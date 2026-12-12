// /api/admin-companion-token.js — Authenticated endpoint: returns the derived
// companion token so the admin page can postMessage it to the installed
// Bytgon Pixel Companion extension (zero-setup pairing).
//
// Reuses the same Firebase verification logic as admin-ai.js but kept tiny
// here so the extension never needs to touch admin-ai for pairing.
import { setCors, getCompanionToken } from './_companion-auth.js';

export const config = { runtime: 'nodejs' };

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
function b64urlToBuf(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64'); }
async function verify(idToken, projectId) {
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
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp < now) throw new Error('Token expired');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  return payload;
}

export default async function handler(req, res) {
  if (setCors(req, res)) return;
  try {
    const projectId = process.env.FIREBASE_PROJECT_ID;
    const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    if (!projectId || !allowed.length) return res.status(500).json({ error: 'Server not configured' });
    const authH = req.headers.authorization || '';
    const m = authH.match(/^Bearer\s+(.+)$/i);
    if (!m) return res.status(401).json({ error: 'Missing bearer token' });
    const claims = await verify(m[1], projectId);
    const email = (claims.email || '').toLowerCase();
    if (!claims.email_verified || !allowed.includes(email)) {
      return res.status(403).json({ error: 'Not allowed' });
    }
    const token = getCompanionToken();
    if (!token) return res.status(500).json({ error: 'Cannot derive companion token (set CRON_SECRET or BYTGON_COMPANION_TOKEN env var)' });
    const host = req.headers['x-forwarded-host'] || req.headers.host || process.env.VERCEL_URL || '';
    const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    res.status(200).json({ ok: true, companionToken: token, apiBase: host ? `${proto}://${host}` : '' });
  } catch (e) {
    res.status(401).json({ error: String(e.message || e) });
  }
}
