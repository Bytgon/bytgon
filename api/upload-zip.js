// /api/upload-zip.js
// Bytgon — Modo Usuario (drag & drop .zip → app desplegada)
// =====================================================================
// POST multipart/form-data o application/zip
//   campos opcionales: name, domain
// Flujo:
//   1. Recibe .zip
//   2. Descomprime en /var/www/automaticas/<name>/
//   3. npm install + npm run build
//   4. Elige puerto libre y lanza backend
//   5. Escribe vhost en Nginx y hace `nginx -s reload`
//
// DESACTIVADO automáticamente en Vercel (retorna 501).
// Requiere SIEMPRE autenticación (v214): sesión del dueño, ADMIN_TOKEN o petición local.
// =====================================================================

import path from 'node:path';
import { isVercel } from '../lib/vps-detect.js';
import { extractZip, runBuild, chooseFreePort, spawnBackend, APPS_ROOT } from '../lib/vps-deploy.js';
import { deployVhost, nginxAvailable } from '../lib/nginx-manager.js';
import { getEnvSync } from '../lib/env-cascade.js';
import { timingSafeEqual } from 'node:crypto';

export const config = { runtime: 'nodejs', api: { bodyParser: false } };

function bad(res, code, msg) { res.status(code).json({ ok: false, error: msg }); }

async function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end',  () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Extrae el primer archivo .zip de un body multipart muy simple
function parseMultipartZip(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/.exec(contentType || '');
  if (!m) return null;
  const boundary = '--' + (m[1] || m[2]);
  const bnd = Buffer.from(boundary);
  const parts = [];
  let start = 0;
  while (true) {
    const idx = buf.indexOf(bnd, start);
    if (idx < 0) break;
    if (start > 0) parts.push(buf.slice(start, idx - 2)); // -\r\n
    start = idx + bnd.length;
    if (buf.slice(start, start + 2).toString() === '--') break;
    start += 2; // \r\n
  }
  for (const p of parts) {
    const headEnd = p.indexOf('\r\n\r\n');
    if (headEnd < 0) continue;
    const head = p.slice(0, headEnd).toString();
    const data = p.slice(headEnd + 4);
    if (/filename=.*\.zip/i.test(head) || /application\/zip/i.test(head)) {
      return data;
    }
  }
  return null;
}

/* v214 · SIEMPRE con credencial.
   Hasta la v213, si ADMIN_TOKEN no estaba definido esta ruta dejaba pasar a cualquiera («modo dev»): un zip anónimo se extraía, se
   compilaba (npm install + build) y se arrancaba con el usuario del servicio. Ahora solo entra:
     · el dueño con su sesión (Authorization: Bearer …, la misma del panel),
     · quien presente ADMIN_TOKEN (cabecera x-admin-token o Bearer), si está definido en el servidor,
     · o una petición hecha desde la propia máquina, sin pasar por el proxy.
   Sin nada de eso: 401, sin leer el cuerpo. */
function isLocalRequest(req) { const ra = String((req.socket && req.socket.remoteAddress) || ''); return /^(::1|127\.\d+\.\d+\.\d+|::ffff:127\.\d+\.\d+\.\d+)$/.test(ra) && !req.headers['x-forwarded-for'] && !req.headers['x-forwarded-host'] && !req.headers['x-real-ip']; }
function sameSecret(a, b) { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && timingSafeEqual(x, y); }
async function isAuthed(req) {
  const auth = String(req.headers.authorization || '');
  const bearer = (/^Bearer\s+(\S+)/i.exec(auth) || [])[1] || '';
  let adminToken = ''; try { adminToken = getEnvSync('ADMIN_TOKEN') || ''; } catch { adminToken = process.env.ADMIN_TOKEN || ''; }
  if (adminToken && (sameSecret(req.headers['x-admin-token'], adminToken) || sameSecret(bearer, adminToken))) return true;
  if (bearer) { try { const { verifyFirebaseHeaderOrThrow } = await import('./_bytgon_auth.js'); await verifyFirebaseHeaderOrThrow(req); return true; } catch { /* no es el dueño */ } }
  return isLocalRequest(req);
}

export default async function handler(req, res) {
  if (isVercel()) return res.status(501).json({ ok:false, error:'VPS-only endpoint disabled on Vercel' });
  if (req.method !== 'POST') return bad(res, 405, 'POST only');
  if (!(await isAuthed(req))) return bad(res, 401, 'unauthorized');

  try {
    const body = await readBody(req);
    let zip = body;
    const ct = req.headers['content-type'] || '';
    if (ct.includes('multipart/form-data')) {
      zip = parseMultipartZip(body, ct);
      if (!zip) return bad(res, 400, 'no .zip file in form');
    }
    if (!zip || zip.length < 4 || zip[0] !== 0x50 || zip[1] !== 0x4b) {
      return bad(res, 400, 'invalid zip payload');
    }

    const url = new URL(req.url, 'http://localhost');
    const name = (url.searchParams.get('name') || req.headers['x-app-name'] || 'app')
      .toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 64) || 'app';
    const domain = url.searchParams.get('domain') || req.headers['x-app-domain'] || '';

    const targetDir = path.join(APPS_ROOT, name);
    await extractZip(zip, targetDir);

    const build = await runBuild(targetDir);
    if (!build.ok && !build.skipped) {
      return res.status(500).json({ ok:false, stage: build.stage, error: build.stderr });
    }

    const port = await chooseFreePort();
    const spawned = await spawnBackend(targetDir, port, name);
    if (!spawned.ok) {
      // No hay backend Node: aún podemos servir estáticos por nginx
    }

    if (!(await nginxAvailable())) {
      return res.status(200).json({
        ok: true, warning: 'nginx not installed; static files written but vhost not configured',
        dir: targetDir, port: spawned.ok ? port : null
      });
    }

    const vhost = await deployVhost({ name, domain, port, root: targetDir });
    if (!vhost.ok) return res.status(500).json({ ok:false, ...vhost });

    res.status(200).json({
      ok: true,
      name, domain: domain || null, port,
      dir: targetDir,
      vhost: vhost.conf,
      message: 'Deployed. Visit http://' + (domain || 'your-server-ip')
    });
  } catch (e) {
    res.status(500).json({ ok:false, error: String(e?.message || e) });
  }
}
