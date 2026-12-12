// lib/vps-detect.js
// Bytgon — Detección de entorno de ejecución
// =====================================================================
// Garantiza que el código nativo del VPS (nginx, descompresión, bash)
// NO se ejecute jamás dentro de Vercel u otro entorno serverless.
// =====================================================================

import fs from 'node:fs';

export function isVercel() {
  // VERCEL=1 lo inyecta tanto la build como el runtime de Vercel
  return !!(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NOW_REGION);
}

export function isServerless() {
  return isVercel()
      || !!process.env.AWS_LAMBDA_FUNCTION_NAME
      || !!process.env.NETLIFY
      || !!process.env.CF_PAGES;
}

/** Devuelve true si estamos en un VPS Linux con acceso a sistema. */
export function isVps() {
  if (isServerless()) return false;
  if (process.platform !== 'linux') return false;
  try {
    fs.accessSync('/etc/nginx', fs.constants.R_OK);
    return true;
  } catch { return false; }
}

/** Lanza una excepción si la operación es exclusiva del VPS. */
export function assertVps(opName = 'operation') {
  if (isServerless()) {
    const err = new Error(`[bytgon] "${opName}" only available on self-hosted VPS (not on Vercel/serverless).`);
    err.code = 'NOT_VPS';
    throw err;
  }
}

export function envLabel() {
  if (isVercel())     return 'vercel';
  if (isServerless()) return 'serverless';
  if (isVps())        return 'vps';
  return 'local';
}
