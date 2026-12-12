// api/domain-diag.js
// =====================================================================
// v46.5 — Diagnóstico del sistema de dominios. Responde la pregunta
// "¿por qué no se reparó?": qué versión del fix está EJECUTANDO el
// proceso, con qué uid, desde qué carpeta, si ve Nginx, si `nginx -t`
// pasa, qué vhosts hay activos, el resultado de la última reparación
// automática y el estado de certbot por dominio. No expone secretos.
//
//   curl -s http://TU-IP/api/domain-diag | python3 -m json.tool
//
// v167 — `?host=midominio.com` añade el estado HTTPS de ese host (cert
// Let's Encrypt / autofirmado, DNS → ¿esta IP?, último intento de certbot y
// próximo reintento). Setup → 🌐 Dominio y HTTPS lo usa para contarte la
// verdad. `?host=…&dns=1` fuerza la comprobación DNS ahora.
// =====================================================================
import { getDiagInfo, getSslStatus, dnsPointsHere, isValidHost } from '../lib/domain-auto.js';
import { authorizeSetup } from './_setup-auth.js';   /* v172: los hosts observados en el tráfico solo con sesión */

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  let d = {};
  try { d = getDiagInfo(parseInt(process.env.PORT || '4000', 10)); if (!authorizeSetup(req).ok) delete d.observed; }
  catch (e) { d = { error: String(e?.message || e) }; }
  try {
    const q = req.query || {};
    const host = String(q.host || (req.headers['x-forwarded-host'] || req.headers.host || '')).split(',')[0].trim().split(':')[0].toLowerCase();
    if (host) {
      if (q.dns === '1' && isValidHost(host)) { try { await dnsPointsHere(host, { force: true }); } catch {} }
      d.host = getSslStatus(host);
    }
  } catch (e) { d.hostError = String(e?.message || e); }
  return res.status(200).json({ ok: true, ...d });
}

export const config = { runtime: 'nodejs', maxDuration: 15 };
