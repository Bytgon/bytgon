// api/admin-domain-add.js
// Endpoint para añadir un (sub)dominio al VPS sin tocar /etc/nginx a mano.
// Sólo VPS. Requiere admin token. Ejecuta scripts/bytgon-add-domain.sh con sudo.
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { isVercel } from '../lib/vps-detect.js';

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      try { resolve(JSON.parse(b || '{}')); } catch { resolve({}); }
    });
  });
}

export default async function handler(req, res) {
  if (isVercel()) return json(res, 400, { ok: false, error: 'Only available on VPS' });
  if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'POST only' });

  const token = req.headers['x-admin-token'] || '';
  const expected = process.env.ADMIN_TOKEN || '';
  if (!expected || token !== expected) {
    return json(res, 401, { ok: false, error: 'unauthorized' });
  }

  const body = await readBody(req);
  const domain = String(body.domain || '').trim().toLowerCase();
  const port = String(body.port || process.env.PORT || '4000');
  const root = String(body.root || process.cwd());
  const ssl = body.ssl === false ? '--no-ssl' : '';

  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    return json(res, 400, { ok: false, error: 'invalid domain' });
  }
  if (!/^\d{2,5}$/.test(port)) {
    return json(res, 400, { ok: false, error: 'invalid port' });
  }

  const script = path.join(process.cwd(), 'scripts', 'bytgon-add-domain.sh');
  if (!fs.existsSync(script)) {
    return json(res, 500, { ok: false, error: 'scripts/bytgon-add-domain.sh missing' });
  }

  const args = ['-n', 'bash', script, domain, port, root];
  if (ssl) args.push(ssl);

  const p = spawn('sudo', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  p.stdout.on('data', (d) => (out += d.toString()));
  p.stderr.on('data', (d) => (err += d.toString()));
  p.on('close', (code) => {
    if (code === 0) return json(res, 200, { ok: true, domain, log: out });
    return json(res, 500, {
      ok: false,
      code,
      error: 'script failed (¿sudo sin password para nginx/certbot?)',
      stdout: out,
      stderr: err,
    });
  });
  p.on('error', (e) => json(res, 500, { ok: false, error: String(e?.message || e) }));
}
