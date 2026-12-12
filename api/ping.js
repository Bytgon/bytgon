// /api/ping.js
// Endpoint público ultraligero de salud. NO expone secretos.
// Lo usa assets/api-base.js para detectar en <100 ms si un origen sirve el
// API real (JSON) o solo estáticos (HTML). También sirve para diagnóstico:
//
//   curl -s https://TU-DOMINIO/api/ping        → debe devolver JSON
//   curl -s -H "Host: dominio" http://127.0.0.1/api/ping   (test local Nginx)
//
// Funciona igual en Vercel (función serverless) y en el VPS (server.js).

export const config = { runtime: 'nodejs', maxDuration: 10 };

function envLabel() {
  if (process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION) return 'vercel';
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) return 'serverless';
  if (process.env.NETLIFY) return 'netlify';
  return 'vps';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type,x-setup-token,x-admin-token');
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method === 'HEAD') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(200).end();
  }

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0].trim();

  return res.status(200).json({
    ok: true,
    service: 'bytgon',
    // Versión del fix que está EJECUTANDO el proceso. Si aquí no aparece
    // la versión que acabas de subir, el servicio systemd está ejecutando
    // otra copia del proyecto (mira: systemctl cat bytgon).
    fix: process.env.BYTGON_FIX_VERSION || null,
    root: process.env.BYTGON_PROJECT_ROOT || null,
    env: envLabel(),
    host,
    // Pista para descubrir el despliegue de Vercel desde el propio API
    // (VERCEL_URL la inyecta Vercel en runtime; en VPS estará vacía).
    vercel_url: process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '',
    node: process.version,
    now: new Date().toISOString(),
  });
}
