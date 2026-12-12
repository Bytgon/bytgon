// lib/shield-gate.js — Escudo Bytgon: puerta de peticiones (VPS/Desktop)
// ============================================================================
// SOLO se usa si el operador arranca con `node server.shield.js` (opt-in).
// Evalúa las reglas del nivel 3 BLINDADO antes de dejar pasar una petición
// /api/* protegida. Con el Escudo apagado/pausado/nivel<3 deja pasar TODO
// sin tocar nada (y con coste ~0: config cacheada).
//
// Anti-bloqueo: si el almacén falla y el modo estricto está apagado, ABRE.
// /api/shield (incluida la recuperación) JAMÁS se bloquea.
// ============================================================================

import { loadConfig, evaluateAccess, requestIp } from './shield-core.js';

let _last = { at: 0, cfg: null };
const TTL = 10_000;

async function currentConfig() {
  const now = Date.now();
  if (_last.cfg && now - _last.at < TTL) return _last.cfg;
  try {
    const cfg = await loadConfig();
    _last = { at: now, cfg };
    return cfg;
  } catch {
    // Almacén caído: usa la última conocida; si nunca hubo, null → abre.
    return _last.cfg || null;
  }
}

function readCookie(req, name) {
  const raw = req.headers && req.headers.cookie;
  if (!raw) return null;
  for (const part of String(raw).split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

/**
 * Devuelve null si la petición puede pasar; si debe bloquearse, devuelve
 * { status, body } para responder sin invocar el handler real.
 */
export async function gateRequest(req) {
  try {
    const path = String(req.url || '/').split('?')[0];
    if (!path.startsWith('/api/')) return null;
    const cfg = await currentConfig();
    if (!cfg) return null; // sin config conocida → comportamiento original intacto
    const verdict = evaluateAccess(cfg, {
      path,
      method: req.method,
      ip: requestIp(req),
      deviceToken: req.headers['x-shield-device'] || readCookie(req, 'bshield_dev') || null,
      cronSecret: req.headers['x-cron-secret'] || null,
    });
    if (verdict.allow) return null;
    return {
      status: 403,
      body: {
        ok: false,
        shield: true,
        error: 'Escudo Bytgon: acceso bloqueado por tus reglas (' + (verdict.layer || verdict.reason) + ').',
        hint: 'Si eres tú, entra desde un dispositivo/IP admitido, o usa tu Kit de Recuperación en /shield.html (pestaña Recuperación).',
      },
    };
  } catch {
    return null; // la puerta nunca rompe el servidor
  }
}

export function bustGateCache() { _last = { at: 0, cfg: null }; }
