// /api/vps-env-export.js
// Bridge seguro para que un VPS pueda importar variables Vercel type=sensitive.
// Debe estar desplegado en Vercel. No se usa en el VPS salvo como endpoint local no-op.
//
// POST /api/vps-env-export  { keys:["FIREBASE_PROJECT_ID", ...] }
// Header: x-vps-env-token = BYTGON_VPS_ENV_EXPORT_TOKEN o VERCEL_API_TOKEN o VERCEL_TOKEN

export const config = { runtime: 'nodejs', maxDuration: 10 };

import { timingSafeEqual } from 'node:crypto';

const DENY_KEYS = new Set([
  'BYTGON_VPS_ENV_EXPORT_TOKEN',
  'VERCEL_TOKEN',
  'VERCEL_API_TOKEN',
  'VERCEL_PROJECT_ID',
  'VERCEL_TEAM_ID',
]);

const DEFAULT_KEYS = [
  'FIREBASE_PROJECT_ID', 'ADMIN_EMAILS', 'GITHUB_TOKEN', 'GITHUB_REPO', 'GITHUB_BRANCH',
  'CRON_SECRET', 'ADMIN_TOKEN', 'GITHUB_WEBHOOK_SECRET',
  'SERPER_API_KEY', 'MANUS_API_KEY', 'HUGGING_FACE_API_KEY', 'POYO_API_KEY',
  'VERCEL_AUTOMATION_BYPASS_SECRET',
  'MCP_ENCRYPTION_KEY', 'SESSION_SECRET',
  'BROWSERLESS_TOKEN', 'BROWSERLESS_URL', 'SCRAPINGBEE_API_KEY',
];

function safeEq(a, b) {
  if (!a || !b) return false;
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return timingSafeEqual(aa, bb);
}

function authorized(req) {
  const got = req.headers['x-vps-env-token'] || (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const candidates = [
    process.env.BYTGON_VPS_ENV_EXPORT_TOKEN,
    process.env.VERCEL_API_TOKEN,
    process.env.VERCEL_TOKEN,
  ].filter((v) => typeof v === 'string' && v.length >= 20);
  return candidates.some((token) => safeEq(got, token));
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body || '{}'); } catch { return {}; } }
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    return {};
  }
}

function cleanKeys(input) {
  const raw = Array.isArray(input) && input.length ? input : DEFAULT_KEYS;
  return [...new Set(raw.map((k) => String(k || '').trim()).filter(Boolean))]
    .filter((k) => /^[A-Z][A-Z0-9_]{1,120}$/.test(k))
    .filter((k) => !DENY_KEYS.has(k));
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization,x-vps-env-token');
    return res.status(204).end();
  }
  /* v214 · este puente solo tiene sentido desplegado en Vercel (entrega variables al VPS). En un servidor propio no existe. */
  if (!(process.env.VERCEL || process.env.VERCEL_ENV || process.env.VERCEL_URL)) return res.status(404).json({ ok: false, error: 'not found' });
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  if (!authorized(req)) return res.status(401).json({ ok: false, error: 'Unauthorized' });

  const body = await readBody(req);
  const keys = cleanKeys(body.keys);
  const env = {};
  const missing = [];
  for (const key of keys) {
    const value = process.env[key];
    if (typeof value === 'string' && value.length > 0) env[key] = value;
    else missing.push(key);
  }

  return res.status(200).json({ ok: true, count: Object.keys(env).length, env, missing });
}
