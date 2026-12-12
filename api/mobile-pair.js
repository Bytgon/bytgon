// /api/mobile-pair.js — v48.2 · Emparejamiento de la app móvil Bytgon
// =====================================================================
// La app Android/iOS se empareja UNA vez con tu Bytgon (VPS o Desktop) y
// recibe sesiones firmadas por el propio nodo (los mismos JWT locales de
// lib/desktop-local.js que TODOS los endpoints admin ya aceptan cuando
// BYTGON_LOCAL_MODE=1). Sin depender del login de Google dentro de un
// WebView (Google lo bloquea) y sin tocar ningún endpoint existente.
//
// Flujo:
//   1. En el panel (ya autenticado) abres /mobile-pair.html → POST create
//      → código de emparejamiento (id.secreto). Se guarda HASHEADO en
//      memory/.desktop/mobile-devices.json (fuera del sync y del repo).
//   2. La app guarda el código y pide sesión: POST {action:'token', code}
//      → JWT local de 12h. Lo renueva sola (el código es la credencial
//      del dispositivo; revocable desde el panel).
//
// Requiere BYTGON_LOCAL_MODE=1 en el nodo (Desktop ya lo tiene; en el
// VPS: añade la línea al .env y reinicia — el login Google normal sigue
// funcionando igual, las claves reales de Google se fusionan).
//
// GET  → { ok, enabled } · con bearer admin además { devices:[…] }
// POST { action:'create', label? }      (bearer admin) → { id, code }
// POST { action:'token', code, device? }               → { token, exp, email }
// POST { action:'revoke', id }          (bearer admin) → { ok }
// v222 — la lista dice cuáles están REVOCADOS (antes seguían en la tabla como si nada) y un código que no se estrena en 15 minutos
//   caduca (antes valía para siempre). Para abrir el panel en el teléfono sin app, ver /api/entrar (código de un solo uso, QR).
// =====================================================================

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { verifyFirebaseHeaderOrThrow } from './_bytgon_auth.js';
import { isVercel } from '../lib/vps-detect.js';

export const config = { runtime: 'nodejs', maxDuration: 15 };

function ROOT() { return process.env.BYTGON_PROJECT_ROOT || process.cwd(); }
function storeFile() { return path.join(ROOT(), 'memory', '.desktop', 'mobile-devices.json'); }

function cors(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
}

function enabled() { return process.env.BYTGON_LOCAL_MODE === '1' && !isVercel(); }

function loadStore() {
  try { return JSON.parse(fs.readFileSync(storeFile(), 'utf8')); } catch { return { devices: [] }; }
}
function saveStore(s) {
  fs.mkdirSync(path.dirname(storeFile()), { recursive: true });
  const tmp = storeFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
  fs.renameSync(tmp, storeFile());
  try { fs.chmodSync(storeFile(), 0o600); } catch {}
}
function sha(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function timingEq(a, b) {
  const A = Buffer.from(String(a)), B = Buffer.from(String(b));
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = []; for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { return {}; }
}

const HINT_OFF = 'Emparejamiento desactivado: añade BYTGON_LOCAL_MODE=1 al .env de tu VPS/Desktop y reinicia el servidor (el login Google del panel sigue funcionando igual).';

export default async function handler(req, res) {
  cors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const out = { ok: true, enabled: enabled(), node: process.env.BYTGON_NODE_KIND || (enabled() ? 'local' : 'remoto') };
    if (!enabled()) out.hint = HINT_OFF;
    try {
      await verifyFirebaseHeaderOrThrow(req);
      out.devices = loadStore().devices.map((d) => ({ id: d.id, label: d.label, createdAt: d.createdAt, lastSeen: d.lastSeen || null, device: d.device || '', revoked: !!d.revoked, revokedAt: d.revokedAt || null, expired: !d.revoked && !d.lastSeen && !!d.expiresAt && Date.now() > Date.parse(d.expiresAt) }));
      out.build = '222';
    } catch { /* sin bearer: solo estado */ }
    return res.status(200).json(out);
  }

  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'GET/POST' });

  try {
    const body = await readBody(req);
    const action = String(body.action || '');

    if (action === 'token') {
      if (!enabled()) return res.status(409).json({ ok: false, enabled: false, error: HINT_OFF });
      const code = String(body.code || '').trim();
      const dot = code.indexOf('.');
      if (dot < 1) return res.status(400).json({ ok: false, error: 'código inválido' });
      const id = code.slice(0, dot), secret = code.slice(dot + 1);
      const store = loadStore();
      const dev = store.devices.find((d) => d.id === id && !d.revoked);
      if (!dev || !timingEq(sha(secret), dev.secretHash)) {
        return res.status(401).json({ ok: false, error: 'código no válido o revocado' });
      }
      /* v222 — un código que nunca se usó caduca a los 15 minutos de crearse */
      if (!dev.lastSeen && dev.expiresAt && Date.now() > Date.parse(dev.expiresAt)) return res.status(401).json({ ok: false, code: 'expired', error: 'código caducado: genera otro en el panel' });
      dev.lastSeen = new Date().toISOString();
      if (body.device && !dev.device) dev.device = String(body.device).slice(0, 80);
      saveStore(store);
      // v48.3 — registrar 'mobile' en el censo de dispositivos para que las
      // reglas de principal automáticas puedan elegirlo (VPS>Desktop>GitHub>Móvil)
      // y para que el nodo casa sepa que aloja un móvil (protección si es principal).
      try {
        const sync = await import('../lib/bytgon-sync.js');
        sync.registerDevice('mobile', { device: dev.device || '', host: '' });
      } catch { /* best-effort */ }
      const mod = await import('../lib/desktop-local.js');
      const ttl = 12 * 60 * 60;
      return res.status(200).json({
        ok: true,
        token: mod.mintLocalJwt(ttl),
        exp: Math.floor(Date.now() / 1000) + ttl,
        email: mod.LOCAL_EMAIL,
        node: process.env.BYTGON_NODE_KIND || 'local',
        version: process.env.BYTGON_FIX_VERSION || '',
      });
    }

    // create / revoke → requieren admin autenticado (panel)
    await verifyFirebaseHeaderOrThrow(req);

    if (action === 'create') {
      if (!enabled()) return res.status(409).json({ ok: false, enabled: false, error: HINT_OFF });
      const id = 'mob' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
      const secret = crypto.randomBytes(18).toString('base64url');
      const store = loadStore();
      store.devices.push({
        id,
        secretHash: sha(secret),
        label: String(body.label || 'Móvil').slice(0, 60),
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),   /* v222: para estrenarlo */
      });
      saveStore(store);
      return res.status(200).json({ ok: true, id, code: id + '.' + secret, expires_in: 900 });
    }

    if (action === 'revoke') {
      const store = loadStore();
      const dev = store.devices.find((d) => d.id === String(body.id || ''));
      if (!dev) return res.status(404).json({ ok: false, error: 'dispositivo no encontrado' });
      dev.revoked = true; dev.revokedAt = new Date().toISOString();
      saveStore(store);
      return res.status(200).json({ ok: true, revoked: dev.id });
    }

    return res.status(400).json({ ok: false, error: 'action desconocida' });
  } catch (e) {
    const msg = String(e?.message || e);
    return res.status(/unauthorized/i.test(msg) ? 401 : 500).json({ ok: false, error: msg });
  }
}
