// /api/vps-status.js
// Bytgon — Endpoint de diagnóstico del entorno actual.
// Sirve para que el frontend sepa si las funciones VPS están disponibles.
// Funciona en Vercel (devuelve env=vercel) y en VPS.

import { envLabel, isVercel, isVps } from '../lib/vps-detect.js';
import { nginxAvailable } from '../lib/nginx-manager.js';
import { readLocalDotenv } from '../lib/env-cascade.js';

export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  const env = envLabel();
  const out = {
    ok: true,
    env,
    isVercel: isVercel(),
    isVps: isVps(),
    nginx: false,
    dotenvKeys: Object.keys(readLocalDotenv()).length,
    features: {
      uploadZip: !isVercel(),
      githubWebhook: !isVercel(),
      vercelDeploy: true
    }
  };
  if (!isVercel()) {
    try { out.nginx = await nginxAvailable(); } catch {}
  }
  res.status(200).json(out);
}
