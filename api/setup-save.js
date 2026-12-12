// /api/setup-save.js
// POST { keys: { KEY: value, ... } }
// Guarda variables del instalador en el .env de este equipo y en el proceso en marcha (efecto inmediato, sin reiniciar).
// Auth: el propio equipo, el pase de instalación o el dueño. Ver api/_setup-auth.js.
// v222 — LISTA BLANCA: solo se aceptan las variables que el instalador maneja (claves de servicios `*_API_KEY`, correo, Firebase,
//   GitHub y Vercel). Antes valía cualquier nombre salvo PATH, HOME y NODE_OPTIONS, y el servicio corre como root. Los valores no
//   pueden llevar saltos de línea y se escriben entre comillas cuando hace falta (un valor con «#» o espacios ya no rompe el .env).
//   Y ya no se dice «guardado en Vercel + repo» cuando no es verdad: se cuenta lo que pasó.
import fs from 'node:fs';
import path from 'node:path';
import { authorizeSetup, setCors } from './_setup-auth.js';
import { isVercel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 60 };

// Nunca permitir sobreescribir estas por el instalador (seguridad del agente).
const BLOCKED = new Set(['PATH', 'HOME', 'NODE_OPTIONS']);
/* v222 — lo ÚNICO que el instalador puede escribir */
const ALLOWED = [
  /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*_API_KEY$/,                 // claves de IA y de servicios: GROQ_API_KEY, BYTGON_ROUTER_API_KEY, RESEND_API_KEY, SERPER_API_KEY…
  /^(FROM_EMAIL|ADMIN_EMAILS)$/,
  /^(NEXT_PUBLIC_|VITE_)?FIREBASE_[A-Z0-9_]+$/,
  /^GITHUB_(TOKEN|REPO|BRANCH)$/,
  /^VERCEL_(TOKEN|API_TOKEN|PROJECT_ID|TEAM_ID|ORG_ID)$/,
];
export const allowedKey = (k) => !BLOCKED.has(k) && k.length <= 64 && ALLOWED.some((r) => r.test(k));
/** Un valor tal como lo lee lib/env-cascade.js: sin saltos de línea; si lleva espacios, «#», comillas o barras, como cadena JSON
    entre comillas dobles (es lo que ese lector sabe deshacer). */
export function envValue(v) { const s = String(v).replace(/[\r\n\u0000]+/g, ' ').trim(); return /^[^\s#"'\\]*$/.test(s) ? s : JSON.stringify(s); }

export function writeLocalDotenv(clean) {
  if (isVercel()) return { skipped: true, reason: 'vercel' };
  const p = process.env.BYTGON_DOTENV_PATH || path.join(process.cwd(), '.env');
  let current = '';
  try { current = fs.readFileSync(p, 'utf8'); } catch {}
  const lines = current.split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const line of lines) {
    const m = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (m && Object.prototype.hasOwnProperty.call(clean, m[1]) && !seen.has(m[1])) {
      out.push(`${m[1]}=${envValue(clean[m[1]])}`);
      seen.add(m[1]);
    } else if (m && seen.has(m[1]) && Object.prototype.hasOwnProperty.call(clean, m[1])) {
      // drop duplicate of a key we already wrote
    } else {
      out.push(line);
    }
  }
  const missing = Object.keys(clean).filter((k) => !seen.has(k));
  if (missing.length) {
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(`# --- bytgon setup (${new Date().toISOString()}) ---`);
    for (const k of missing) out.push(`${k}=${envValue(clean[k])}`);
  }
  try {
    fs.writeFileSync(p, out.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
    return { ok: true, path: p, keys: Object.keys(clean).length };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });

  const auth = authorizeSetup(req);
  if (!auth.ok) return res.status(401).json({ ok: false, error: 'Unauthorized', reason: auth.via });

  /* v171 — en el VPS (server.js) el cuerpo NO viene parseado en req.body (eso es
     de Vercel): antes «Guardar» devolvía 400 «keys object required» siempre. */
  let body = req.body;
  if (body == null) { try { const chunks = []; for await (const c of req) chunks.push(c); body = Buffer.concat(chunks).toString('utf8'); } catch { body = ''; } }
  if (typeof body === 'string') { try { body = body ? JSON.parse(body) : {}; } catch { return res.status(400).json({ ok: false, error: 'invalid JSON' }); } }
  if (!body || typeof body.keys !== 'object' || !body.keys) return res.status(400).json({ ok: false, error: 'keys object required' });

  const clean = {}; const rejected = [];
  for (const [k, v] of Object.entries(body.keys)) {
    if (v == null || v === '') continue;
    const kk = String(k).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!allowedKey(kk)) { rejected.push(String(k).slice(0, 64)); continue; }   /* v222: lista blanca */
    const val = String(v).replace(/[\r\n\u0000]+/g, ' ').trim(); if (!val || val.length > 4096) { rejected.push(String(k).slice(0, 64)); continue; }
    clean[kk] = val;
  }
  if (!Object.keys(clean).length) return res.status(400).json({ ok: false, error: rejected.length ? 'El instalador no guarda esa variable: ' + rejected.join(', ') : 'no valid keys', rejected });

  // 1) Efecto inmediato en el proceso vivo (VPS) — el admin funciona sin reiniciar.
  for (const [k, v] of Object.entries(clean)) process.env[k] = v;

  // 2) v222 — ya no se intenta «Vercel + repositorio» desde aquí (desde la v211 no hacía nada y aun así se anunciaba como hecho).
  const remote = { skipped: true };

  // 3) .env local del VPS.
  const local = writeLocalDotenv(clean);

  return res.status(200).json({
    ok: true,
    saved: Object.keys(clean),
    rejected: rejected.length ? rejected : undefined,
    remote,
    local,
    note: local && local.ok
      ? 'Guardado en este equipo (.env). Ya está en uso, sin reiniciar.'
      : (local && local.skipped ? 'En uso en este proceso. En un despliegue sin disco, ponla también en las variables del proyecto.' : 'En uso en este proceso, pero NO se pudo escribir el .env: ' + ((local && local.error) || 'error')),
  });
}
