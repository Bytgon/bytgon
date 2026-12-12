// lib/nginx-self-heal.js
// Bytgon — Auto-reparación Nginx para dominios/subdominios en VPS
// ============================================================================
// Objetivo: si un dominio nuevo (ej. panel.midominio.com) sirve admin.html pero sus
// rutas /api/* devuelven HTML o 405, este módulo repara Nginx automáticamente:
//   - Añade un proxy /api/ -> http://127.0.0.1:PORT a vhosts existentes.
//   - Crea un vhost catch-all HTTP para dominios nuevos que apunten al VPS.
//   - (v172) Ya NO crea vhosts por la cabecera Host: solo dominios asignados (lib/domain-auto.js).
//   - Valida con nginx -t y recarga sin romper Vercel/serverless.
//
// Se ejecuta solo en VPS Linux con /etc/nginx. En Vercel es no-op.
// ============================================================================

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { isVercel, isVps } from './vps-detect.js';

const SITES_AVAILABLE = '/etc/nginx/sites-available';
const SITES_ENABLED = '/etc/nginx/sites-enabled';
const STATE_DIR = '/var/lib/bytgon';
const KNOWN_DOMAINS = path.join(STATE_DIR, 'known-domains.json');
const CATCHALL_NAME = '00-bytgon-catchall.conf';
const MARKER_START = '# >>> BYTGON_API_PROXY_AUTOFIX';
const MARKER_END = '# <<< BYTGON_API_PROXY_AUTOFIX';
const inFlight = new Set();

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d.toString(); });
    p.stderr.on('data', (d) => { stderr += d.toString(); });
    p.on('close', (code) => resolve({ code, stdout, stderr }));
    p.on('error', (err) => resolve({ code: -1, stdout, stderr: String(err?.message || err) }));
  });
}

function q(value) {
  return JSON.stringify(String(value));
}

function sanitizeRoot(root) {
  const resolved = path.resolve(root || process.cwd());
  if (/[\n\r;]/.test(resolved)) throw new Error('Invalid nginx root');
  return resolved;
}

export function normalizeHost(input) {
  return String(input || '')
    .split(',')[0]
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0];
}

export function isValidDomainHost(host) {
  const h = normalizeHost(host);
  if (!h || h === 'localhost') return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) return false;
  if (h.startsWith('[') || h.endsWith('.local')) return false;
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h);
}

async function readKnownDomains() {
  try {
    const raw = await fs.readFile(KNOWN_DOMAINS, 'utf8');
    return new Set(JSON.parse(raw));
  } catch {
    return new Set();
  }
}

async function writeKnownDomains(set) {
  try {
    await fs.mkdir(STATE_DIR, { recursive: true });
    await fs.writeFile(KNOWN_DOMAINS, JSON.stringify([...set].sort(), null, 2), 'utf8');
  } catch (error) {
    console.warn('[bytgon-nginx] no se pudo guardar known-domains:', error?.message || error);
  }
}

function renderApiProxyBlock(port) {
  return `${MARKER_START}
    # Estas dos reglas evitan que /api/* caiga en index.html o devuelva 405.
    location = /api {
        return 308 /api/;
    }

    location ^~ /api/ {
        proxy_pass http://127.0.0.1:${Number(port) || 4000};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header X-Forwarded-Port \$server_port;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
        proxy_buffering off;
    }
${MARKER_END}`;
}

function findNamedBlocks(text, name) {
  const blocks = [];
  const re = new RegExp(`(^|\\n)(\\s*)${name}\\s*\\{`, 'g');
  let match;
  while ((match = re.exec(text))) {
    const headerStart = match.index + match[1].length;
    const open = text.indexOf('{', headerStart);
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
      const ch = text[i];
      if (ch === '{') depth += 1;
      if (ch === '}') depth -= 1;
      if (depth === 0) {
        blocks.push({ start: headerStart, end: i + 1, open, close: i, text: text.slice(headerStart, i + 1) });
        re.lastIndex = i + 1;
        break;
      }
    }
  }
  return blocks;
}

function stripMarkedBlock(serverBlock) {
  let out = serverBlock;
  while (out.includes(MARKER_START) && out.includes(MARKER_END)) {
    const a = out.indexOf(MARKER_START);
    const b = out.indexOf(MARKER_END, a);
    if (a < 0 || b < 0) break;
    const after = b + MARKER_END.length;
    out = out.slice(0, a).replace(/[ \t]*$/u, '') + out.slice(after);
  }
  return out;
}

function stripApiLocations(serverBlock) {
  let out = stripMarkedBlock(serverBlock);
  const locs = findNamedBlocks(out, 'location').reverse();
  for (const loc of locs) {
    const header = out.slice(loc.start, loc.open).trim();
    if (/^location\s+(=\s*)?\/api\/?\s*$/u.test(header) || /^location\s+\^~\s+\/api\/?\s*$/u.test(header)) {
      out = out.slice(0, loc.start).replace(/[ \t]*$/u, '') + out.slice(loc.end);
    }
  }
  return out;
}

function serverLooksLikeBytgonApp(serverBlock, root) {
  if (process.env.BYTGON_NGINX_REPAIR_SCOPE === 'all') return true;
  const normalizedRoot = sanitizeRoot(root);
  const compact = serverBlock.replace(/\s+/g, ' ');
  return serverBlock.includes('BYTGON_API_PROXY_AUTOFIX')
    || /tag:bytgon|Auto-generated by Bytgon|Auto-generado por Bytgon|Bytgon/i.test(serverBlock)
    || serverBlock.includes(normalizedRoot)
    || serverBlock.includes(q(normalizedRoot))
    || /try_files\s+\$uri\s+\$uri\/\s+\/index\.html/i.test(compact)
    || /try_files\s+\$uri\s+\/index\.html/i.test(compact)
    || /listen\s+[^;]*default_server/i.test(serverBlock)
    || /server_name\s+[^;]*bytgon\.com/i.test(serverBlock);
}

function patchOneServerBlock(serverBlock, port) {
  const open = serverBlock.indexOf('{');
  const close = serverBlock.lastIndexOf('}');
  if (open < 0 || close < open) return serverBlock;

  let body = serverBlock.slice(open + 1, close);
  body = stripApiLocations(`server {${body}}`).replace(/^server\s*\{/u, '').replace(/\}\s*$/u, '');

  const apiBlock = `\n${renderApiProxyBlock(port)}\n`;
  const insertAt = body.search(/\n\s*location\s+\/\s*\{/u);
  if (insertAt >= 0) {
    body = body.slice(0, insertAt) + apiBlock + body.slice(insertAt);
  } else {
    body = `${body.replace(/\s*$/u, '')}${apiBlock}`;
  }

  if (!/client_max_body_size\s+/i.test(body)) {
    body = `\n    client_max_body_size 200m;${body}`;
  }

  return `${serverBlock.slice(0, open + 1)}${body}\n${serverBlock.slice(close)}`;
}

function patchNginxConfigText(text, port, root) {
  const blocks = findNamedBlocks(text, 'server');
  if (!blocks.length) return { changed: false, text };

  let out = '';
  let last = 0;
  let changed = false;
  for (const block of blocks) {
    out += text.slice(last, block.start);
    let nextBlock = block.text;
    if (serverLooksLikeBytgonApp(block.text, root)) {
      nextBlock = patchOneServerBlock(block.text, port);
      if (nextBlock !== block.text) changed = true;
    }
    out += nextBlock;
    last = block.end;
  }
  out += text.slice(last);
  return { changed, text: out };
}

async function pathExists(file) {
  try { await fs.access(file); return true; } catch { return false; }
}

async function listEnabledConfFiles() {
  const result = new Set();
  for (const dir of [SITES_ENABLED, SITES_AVAILABLE]) {
    let entries = [];
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.name.endsWith('.conf')) continue;
      const file = path.join(dir, entry.name);
      try {
        const real = await fs.realpath(file);
        result.add(real);
      } catch {
        result.add(file);
      }
    }
  }
  return [...result];
}

async function hasDefaultServer80() {
  const files = await listEnabledConfFiles();
  for (const file of files) {
    try {
      const text = await fs.readFile(file, 'utf8');
      if (/listen\s+[^;]*80[^;]*default_server/i.test(text)) return true;
    } catch { /* ignore */ }
  }
  return false;
}

function renderCatchAllVhost({ port, root, useDefaultServer }) {
  const defaultFlag = useDefaultServer ? ' default_server' : '';
  return `# Auto-generado por Bytgon — catch-all para dominios nuevos
server {
    listen 80${defaultFlag};
    listen [::]:80${defaultFlag};
    server_name _;

    root ${q(sanitizeRoot(root))};
    index index.html;
    client_max_body_size 200m;

${renderApiProxyBlock(port)}

    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files \$uri =404;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }

    # tag:bytgon-catchall
}
`;
}

async function ensureCatchAllVhost({ port, root }) {
  await fs.mkdir(SITES_AVAILABLE, { recursive: true });
  await fs.mkdir(SITES_ENABLED, { recursive: true });
  const useDefaultServer = !(await hasDefaultServer80());
  const target = path.join(SITES_AVAILABLE, CATCHALL_NAME);
  const link = path.join(SITES_ENABLED, CATCHALL_NAME);
  const conf = renderCatchAllVhost({ port, root, useDefaultServer });
  const old = await fs.readFile(target, 'utf8').catch(() => '');
  if (old !== conf) await fs.writeFile(target, conf, { mode: 0o644 });
  if (!(await pathExists(link))) {
    try { await fs.symlink(target, link); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
}

async function patchEnabledNginxConfigs({ port, root }) {
  const changed = [];
  const files = await listEnabledConfFiles();
  for (const file of files) {
    let text;
    try { text = await fs.readFile(file, 'utf8'); } catch { continue; }
    const patched = patchNginxConfigText(text, port, root);
    if (!patched.changed || patched.text === text) continue;
    await fs.copyFile(file, `${file}.bytgon.bak`).catch(() => {});
    await fs.writeFile(file, patched.text, 'utf8');
    changed.push(file);
  }
  return changed;
}

async function reloadNginxOrRollback(backups) {
  const test = await run('nginx', ['-t']);
  if (test.code !== 0) {
    for (const [file, backup] of backups) {
      if (backup == null) await fs.unlink(file).catch(() => {});
      else await fs.writeFile(file, backup, 'utf8').catch(() => {});
    }
    return { ok: false, stage: 'nginx -t', stderr: test.stderr || test.stdout };
  }

  let reload = await run('systemctl', ['reload', 'nginx']);
  if (reload.code !== 0) reload = await run('nginx', ['-s', 'reload']);
  if (reload.code !== 0) return { ok: false, stage: 'nginx reload', stderr: reload.stderr || reload.stdout };
  return { ok: true };
}

export async function installNginxSelfHeal({ port = process.env.PORT || 4000, root = process.cwd() } = {}) {
  if (isVercel() || !isVps()) return { ok: true, skipped: true, reason: 'not-vps' };
  const p = Number(port) || 4000;
  const r = sanitizeRoot(root);
  const filesBefore = new Map();

  try {
    for (const file of await listEnabledConfFiles()) {
      filesBefore.set(file, await fs.readFile(file, 'utf8').catch(() => null));
    }

    await ensureCatchAllVhost({ port: p, root: r });
    const changed = await patchEnabledNginxConfigs({ port: p, root: r });

    for (const file of await listEnabledConfFiles()) {
      if (!filesBefore.has(file)) filesBefore.set(file, null);
    }

    const reload = await reloadNginxOrRollback(filesBefore);
    if (!reload.ok) {
      console.warn(`[bytgon-nginx] reparación revertida (${reload.stage}):`, String(reload.stderr || '').slice(0, 600));
      return reload;
    }

    if (changed.length) console.log(`[bytgon-nginx] /api reparado en ${changed.length} vhost(s).`);
    return { ok: true, changed, catchall: true };
  } catch (error) {
    console.warn('[bytgon-nginx] self-heal falló:', error?.message || error);
    return { ok: false, error: String(error?.message || error) };
  }
}

function renderDomainVhost({ host, port, root }) {
  return `# Auto-generado por Bytgon para ${host}
server {
    listen 80;
    listen [::]:80;
    server_name ${host};

    root ${q(sanitizeRoot(root))};
    index index.html;
    client_max_body_size 200m;

${renderApiProxyBlock(port)}

    location /.well-known/acme-challenge/ {
        root /var/www/html;
    }

    location /assets/ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files \$uri =404;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }

    # tag:bytgon-domain=${host}
}
`;
}

async function tryCertbot(host) {
  const certbot = await run('which', ['certbot']);
  if (certbot.code !== 0) return false;
  const email = process.env.CERTBOT_EMAIL || process.env.ADMIN_EMAIL || `admin@${host.split('.').slice(-2).join('.')}`;
  const r = await run('certbot', ['--nginx', '-n', '--agree-tos', '--redirect', '--email', email, '-d', host]);
  if (r.code !== 0) {
    console.warn(`[bytgon-nginx] certbot no pudo emitir ${host}:`, String(r.stderr || r.stdout).slice(0, 500));
    return false;
  }
  return true;
}

export async function ensureDomainVhost({ host, port = process.env.PORT || 4000, root = process.cwd() } = {}) {
  if (isVercel() || !isVps()) return { ok: true, skipped: true, reason: 'not-vps' };
  const h = normalizeHost(host);
  if (!isValidDomainHost(h)) return { ok: false, skipped: true, reason: 'invalid-host' };
  /* v172 — dominios por INTENCIÓN: este módulo ya no crea vhosts por su cuenta. Delega en
     lib/domain-auto.js, que solo aprovisiona hosts ASIGNADOS por el dueño/instalador y jamás
     pisa un vhost ajeno. El código antiguo de abajo queda inalcanzable a propósito. */
  try {
    const da = await import('./domain-auto.js');
    const r = da.provisionDomain(h, Number(port) || 4000, { force: true, projectDir: sanitizeRoot(root) });
    return { ok: !!r.ok, host: h, reason: r.reason, conflicts: r.conflicts || [], policy: da.POLICY };
  } catch (error) { return { ok: false, host: h, error: String(error?.message || error) }; }
  // eslint-disable-next-line no-unreachable
  if (inFlight.has(h)) return { ok: true, pending: true };

  inFlight.add(h);
  try {
    const known = await readKnownDomains();
    const target = path.join(SITES_AVAILABLE, `${h}.conf`);
    const link = path.join(SITES_ENABLED, `${h}.conf`);

    if (!(await pathExists(target))) {
      await fs.mkdir(SITES_AVAILABLE, { recursive: true });
      await fs.writeFile(target, renderDomainVhost({ host: h, port: Number(port) || 4000, root: sanitizeRoot(root) }), { mode: 0o644 });
    }
    if (!(await pathExists(link))) {
      await fs.mkdir(SITES_ENABLED, { recursive: true });
      try { await fs.symlink(target, link); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }

    const patched = await patchEnabledNginxConfigs({ port: Number(port) || 4000, root: sanitizeRoot(root) });
    const reload = await reloadNginxOrRollback(new Map([[target, null]]));
    if (!reload.ok) return reload;

    known.add(h);
    await writeKnownDomains(known);
    // Si certbot existe y DNS ya apunta al VPS, emitirá HTTPS. Si falla, no rompe nada.
    tryCertbot(h).catch(() => {});
    return { ok: true, host: h, patched };
  } catch (error) {
    console.warn(`[bytgon-nginx] no se pudo crear vhost para ${h}:`, error?.message || error);
    return { ok: false, host: h, error: String(error?.message || error) };
  } finally {
    inFlight.delete(h);
  }
}

export function nginxSelfHealMiddleware() {
  /* v172 — el tráfico observado JAMÁS aprovisiona nada: solo se anota para sugerirlo en Setup → 🌐. */
  let note = null;
  import('./domain-auto.js').then((m) => { note = m.noteRequestHost; }).catch(() => {});
  return (req, _res, next) => {
    try { if (note) note(req); } catch { /* nunca romper la petición */ }
    next();
  };
}
