// api/admin-nginx-repair.js — forzar la reparación de Nginx desde el admin (v172)
// Antes: si ADMIN_TOKEN no estaba definido, CUALQUIERA podía llamarlo y creaba un
// vhost para la cabecera Host que enviara (captura de dominios). Ahora exige la
// sesión del dueño / token del instalador / localhost (api/_setup-auth.js) y solo
// repara lo NUESTRO (lib/domain-auto.js, política v172). En Vercel es no-op.
import { autoRepairFromNginx, auditDomains, provisionDomain, isValidHost, POLICY } from '../lib/domain-auto.js';
import { isVercel, isVps } from '../lib/vps-detect.js';
import { authorizeSetup } from './_setup-auth.js';

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}
function readBody(req) {
  return new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 4096) { resolve({}); try { req.destroy(); } catch {} } }); req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); } }); req.on('error', () => resolve({})); });
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') { res.setHeader('Allow', 'GET, POST'); return send(res, 405, { ok: false, error: 'Method not allowed' }); }
  const auth = authorizeSetup(req);
  if (!auth.ok) return send(res, 401, { ok: false, error: 'Unauthorized', via: auth.via });
  if (isVercel() || !isVps()) return send(res, 200, { ok: true, skipped: true, reason: 'not-vps' });

  const port = Number(process.env.PORT || 4000);
  const root = process.env.BYTGON_PROJECT_ROOT || process.cwd();
  const body = req.method === 'POST' ? await readBody(req) : {};
  const host = req.method === 'POST' ? String(body.host || '').split(':')[0].toLowerCase() : '';   /* v237: el host, solo por POST y en el cuerpo (por GET solo repasa lo que ya hay) */
  const repair = autoRepairFromNginx(port, root);
  // v172: un host solo se aprovisiona si ya está ASIGNADO (jamás por la cabecera Host de la petición)
  const domain = host && isValidHost(host) ? provisionDomain(host, port, { force: true, projectDir: root }) : null;
  const audit = await auditDomains({ port, projectDir: root, dns: false });
  return send(res, repair.ok ? 200 : 500, { ok: repair.ok, policy: POLICY, repair, domain, audit: { captures: audit.captures, conflicts: audit.conflicts, junk: audit.junk, suspicious: audit.suspicious } });
}
