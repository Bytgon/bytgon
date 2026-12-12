// /api/desktop-session.js — Sesión local de Bytgon Desktop (v48)
// =====================================================================
// SOLO responde con sesión cuando:
//   · el servidor corre en modo local (BYTGON_LOCAL_MODE=1), y
//   · la petición llega REALMENTE por loopback sin cabeceras de proxy
//     (misma regla de confianza que el instalador: api/_setup-auth.js).
//
// Devuelve un JWT local con formato Firebase que TODOS los endpoints
// admin existentes aceptan (ver lib/desktop-local.js). Lo usan:
//   · assets/local-session.js → login automático del panel en local
//   · el shell de escritorio → ticks del scheduler y sync
//
// En Vercel/VPS sin modo local responde { local_mode:false } y el
// panel sigue con el login Google de siempre. Cero impacto.
// =====================================================================

import { isTrustedLocal, setCors } from './_setup-auth.js';

export const config = { runtime: 'nodejs', maxDuration: 10 };

export default async function handler(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'GET only' });

  if (process.env.BYTGON_LOCAL_MODE !== '1') {
    return res.status(404).json({ ok: false, local_mode: false });
  }
  if (!isTrustedLocal(req)) {
    return res.status(401).json({ ok: false, local_mode: true, error: 'solo loopback' });
  }

  try {
    const mod = await import('../lib/desktop-local.js');
    const token = mod.mintLocalJwt();
    const ttl = 12 * 60 * 60;
    return res.status(200).json({
      ok: true,
      local_mode: true,
      email: mod.LOCAL_EMAIL,
      token,
      expires_in: ttl,
      storage: mod.isLocalStorage() ? 'local' : 'github',
      node_kind: process.env.BYTGON_NODE_KIND || 'desktop',
      version: process.env.BYTGON_FIX_VERSION || '',
    });
  } catch (e) {
    return res.status(500).json({ ok: false, error: String(e?.message || e) });
  }
}
