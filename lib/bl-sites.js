// lib/bl-sites.js — Bytgon Blog 2 · v196 · INSTALACIÓN EN UN CLIC (nginx, mismo dominio, reversible al 100 %), subdominio
// para webs externas, fragmento del botón, verificación real y estado. Reutiliza la detección de webs y los tickets de
// Analytics 2 (lib/an-sites.js). Marcadores propios «# bytgon-blog:start KEY» · include en /etc/nginx/bytgon-blog/.
// Convive con Analytics 2 en el mismo vhost: no repite directivas únicas (sub_filter_once / sub_filter_types son las de
// nginx por defecto) y usa otro patrón de sub_filter ('</body>').
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import SI from './an-sites.js';
import U, { S, hostOf } from './bl-util.js';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const SITES_ENABLED = () => process.env.BYTGON_NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
const SITES_AVAILABLE = () => process.env.BYTGON_NGINX_SITES_AVAILABLE || '/etc/nginx/sites-available';
const CONF_DIR = () => process.env.BYTGON_NGINX_BLOG_DIR || '/etc/nginx/bytgon-blog';
const localBase = () => (process.env.BYTGON_LOCAL_BASE || ('http://127.0.0.1:' + (process.env.PORT || '4000'))).replace(/\/+$/, '');
export const NAV_VERSION = 196;
const NG_MARK_RE = /[ \t]*# bytgon-blog:start[^\n]*\n[\s\S]*?# bytgon-blog:end[^\n]*\n?/g;
export const { detectSites, resolveTarget, isRoot, publicOrigin, originOf, ticket, readTicket, snapshotUrl, listHtml } = SI;

/* ───────────────────────── fragmento (webs externas / instaladas a mano) ───────────────────────── */
export function navScriptUrl(site, { origin = '', basePath = null } = {}) { const bp = basePath != null ? basePath : (site.settings.base_path || '/blog'); return (site.method === 'nginx' ? '' : origin.replace(/\/+$/, '')) + (site.method === 'nginx' ? bp + '/_nav.js' : '/api/blog-public/_nav.js?site=' + encodeURIComponent(site.key)) + (site.method === 'nginx' ? '?v=' + NAV_VERSION : '&v=' + NAV_VERSION); }
export function snippet(site, origin) { return `<script defer src="${navScriptUrl(site, { origin })}" data-bytgon-blog="${site.key}"></script>`; }

/* ───────────────────────── nginx ───────────────────────── */
export function installedKeyIn(vhostText) { const m = /# bytgon-blog:start ([A-Za-z0-9_-]+)\n/.exec(String(vhostText || '')); return m ? m[1] : ''; }
const confPathFor = (vh) => path.join(CONF_DIR(), path.basename(vh).replace(/[^A-Za-z0-9._-]/g, '_') + '.conf');
const upstreamOf = (site) => { if (site.proxy) return site.proxy; if (site.root) return 'root:' + site.root; try { const c = SI.detectSites({ registered: [] }).find((x) => x.host === site.host); if (c) return c.proxy || (c.root ? 'root:' + c.root : ''); } catch {} return ''; };
/** la config incluida en el vhost: el blog se sirve desde ESTE dominio (sin CORS, sin CSP ajena), el botón se inyecta en la web */
export function nginxConf(site, base) {
  const lb = (base || localBase()).replace(/\/+$/, ''); const st = site.settings; const bp = st.base_path || '/blog'; const key = site.key; const inKey = st.indexnow && st.indexnow.key;
  const hdr = `proxy_http_version 1.1; proxy_set_header Host $host; proxy_set_header X-Forwarded-Host $host; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Real-IP $remote_addr; proxy_set_header X-Bytgon-Blog-Key ${key}; proxy_set_header X-Bytgon-Blog-Path $request_uri; proxy_set_header Accept-Encoding ""; proxy_read_timeout 60s; proxy_connect_timeout 10s; client_max_body_size 2m; proxy_hide_header X-Frame-Options; proxy_hide_header Content-Security-Policy;`;
  const gz = 'gzip on; gzip_vary on; gzip_comp_level 5; gzip_min_length 1024; gzip_types text/html text/css text/plain text/xml application/xml application/rss+xml application/atom+xml application/json application/javascript image/svg+xml application/feed+json text/markdown;';
  const lines = [
    `# Bytgon Blog - ${site.host} - el blog se sirve DESDE ESTE MISMO DOMINIO en ${bp} (agente Bytgon). Generado por Bytgon; no editar a mano.`,
    `location = ${bp} { proxy_pass ${lb}/api/blog-public/; ${hdr} ${gz} }`,
    `location ^~ ${bp}/ { proxy_pass ${lb}/api/blog-public/; ${hdr} ${gz} }`,
  ];
  if (inKey && st.indexnow.enabled !== false) lines.push(`location = /${inKey}.txt { default_type text/plain; add_header Cache-Control "public, max-age=86400" always; return 200 "${inKey}"; }`);
  if (st.robots_merge !== false) { const up = upstreamOf(site); lines.push(`location = /robots.txt { proxy_pass ${lb}/api/blog-public/robots.txt; proxy_http_version 1.1; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Bytgon-Blog-Key ${key}; proxy_set_header X-Bytgon-Upstream "${up.replace(/"/g, '')}"; proxy_set_header Accept-Encoding ""; proxy_read_timeout 15s; }`); }
  if (st.nav && st.nav.enabled !== false) lines.push(`sub_filter '</body>' '<script defer src="${bp}/_nav.js?v=${NAV_VERSION}" data-bytgon-blog="${key}"></script></body>';`, `proxy_set_header Accept-Encoding "";`);
  lines.push(''); return lines.join('\n');
}
function runSync(bin, args) { try { const out = execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }); return { ok: true, out: String(out || '').slice(-4000), err: '' }; } catch (e) { return { ok: false, out: String(e.stdout || '').slice(-4000), err: String(e.stderr || e.message || '').slice(-4000) }; } }
const nginxTest = () => runSync(process.env.BYTGON_NGINX_BIN || 'nginx', ['-t']);
const nginxReload = () => runSync(process.env.BYTGON_SYSTEMCTL_BIN || 'systemctl', ['reload', 'nginx']);
function insertInclude(text, includeBlock, key) {
  const lines = text.split('\n'); let depth = 0; let cur = null; const blocks = [];
  for (let i = 0; i < lines.length; i++) { const nc = lines[i].replace(/#.*$/, ''); if (depth === 0 && /^\s*server\s*\{/.test(nc)) cur = { open: i, serves: false, close: -1, redirect: false }; if (cur && (/\bproxy_pass\b/.test(nc) || /^\s*root\s+\S/.test(nc))) cur.serves = true; if (cur && depth === 1 && /^\s*return\s+30[1278]\b/.test(nc)) cur.redirect = true; for (const ch of nc) { if (ch === '{') depth++; else if (ch === '}') { depth--; if (depth === 0 && cur) { cur.close = i; blocks.push(cur); cur = null; } } } }
  const serving = blocks.filter((b) => b.serves && !b.redirect && b.close > b.open); if (!serving.length) return { text, count: 0 };
  const inserts = []; for (const b of serving) { inserts.push({ at: b.open, block: includeBlock }); for (let i = b.open + 1; i < b.close; i++) { const m = lines[i].match(/^(\s*)proxy_pass\b/); if (m) { const ind = m[1]; inserts.push({ at: i, block: ind + '# bytgon-blog:start ' + key + '-ae\n' + ind + 'proxy_set_header Accept-Encoding "";\n' + ind + '# bytgon-blog:end' }); } } }
  for (const ins of inserts.sort((a, c) => c.at - a.at)) lines.splice(ins.at + 1, 0, ins.block);
  return { text: lines.join('\n'), count: serving.length };
}
function vhostOf(site) { if (site.vhost && fs.existsSync(site.vhost)) return site.vhost; try { const c = SI.detectSites({ registered: [] }).find((x) => (x.host === site.host || (x.names || []).includes(site.host)) && x.vhost); return c ? c.vhost : ''; } catch { return ''; } }
function backupVhost(vh, tag) { try { const dir = path.join(CONF_DIR(), 'backups'); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, path.basename(vh).replace(/[^A-Za-z0-9._-]/g, '_') + '.' + tag + '.' + Date.now() + '.conf'); fs.copyFileSync(vh, f); return f; } catch { return ''; } }
export function installNginx(site, { vhost = '', base = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, error: 'No se encontró el vhost de nginx de esta web en ' + SITES_ENABLED() + '.' };
  if (!isRoot()) return { ok: false, needs_root: true, error: 'Bytgon no es root en este servidor: usa el ayudante con sudo o el comando.' };
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'No se pudo leer el vhost: ' + vh }; }
  const confPath = confPathFor(vh); const includeBlock = '    # bytgon-blog:start ' + site.key + '\n    include ' + confPath + ';\n    # bytgon-blog:end';
  const cleaned = orig.replace(NG_MARK_RE, ''); NG_MARK_RE.lastIndex = 0;
  const { text: injected, count } = insertInclude(cleaned, includeBlock, site.key); if (!count) return { ok: false, error: 'Ningún bloque server de ese vhost sirve contenido (ni proxy_pass ni root): no hay dónde instalar.' };
  const bk = backupVhost(vh, 'install'); const prevConf = fs.existsSync(confPath) ? fs.readFileSync(confPath, 'utf8') : null;
  try { fs.mkdirSync(CONF_DIR(), { recursive: true }); fs.writeFileSync(confPath, nginxConf(site, base || localBase())); } catch (e) { return { ok: false, error: 'No se pudo escribir la config de nginx: ' + e.message }; }
  const restore = () => { try { fs.writeFileSync(vh, orig); } catch {} try { if (prevConf != null) fs.writeFileSync(confPath, prevConf); else fs.unlinkSync(confPath); } catch {} };
  try { fs.writeFileSync(vh, injected); } catch (e) { restore(); return { ok: false, error: 'No se pudo escribir el vhost: ' + e.message }; }
  const t = nginxTest(); if (!t.ok) { restore(); return { ok: false, error: 'nginx -t falló: NO se ha tocado la web (vhost restaurado tal cual estaba).', nginx_error: (t.err || t.out).slice(-900) }; }
  const r = nginxReload(); if (!r.ok) { restore(); nginxReload(); return { ok: false, error: 'No se pudo recargar nginx: vhost restaurado.', nginx_error: (r.err || r.out).slice(-900) }; }
  return { ok: true, changed: count, method: 'nginx', vhost: vh, conf: confPath, backup: bk, version: NAV_VERSION, unchanged_vhost: injected === orig };
}
export function updateNginx(site, { vhost = '', base = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, error: 'vhost desconocido' }; if (!isRoot()) return { ok: false, needs_root: true };
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'no se pudo leer el vhost' }; }
  if (installedKeyIn(orig) !== site.key) return installNginx(site, { vhost: vh, base });
  const confPath = confPathFor(vh); const prev = fs.existsSync(confPath) ? fs.readFileSync(confPath, 'utf8') : null; const next = nginxConf(site, base || localBase()); if (prev === next) return { ok: true, changed: 0, up_to_date: true, version: NAV_VERSION };
  try { fs.mkdirSync(CONF_DIR(), { recursive: true }); fs.writeFileSync(confPath, next); } catch (e) { return { ok: false, error: e.message }; }
  const t = nginxTest(); if (!t.ok) { try { if (prev != null) fs.writeFileSync(confPath, prev); else fs.unlinkSync(confPath); } catch {} return { ok: false, error: 'nginx -t falló: config anterior restaurada.', nginx_error: (t.err || t.out).slice(-900) }; }
  const r = nginxReload(); return { ok: r.ok, changed: 1, version: NAV_VERSION, nginx_error: r.ok ? undefined : (r.err || r.out).slice(-900) };
}
export function removeNginx(site, { vhost = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, error: 'vhost desconocido' }; if (!isRoot()) return { ok: false, needs_root: true, error: 'Bytgon no es root: usa el comando.' };
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'no se pudo leer el vhost' }; }
  NG_MARK_RE.lastIndex = 0; const has = NG_MARK_RE.test(orig); NG_MARK_RE.lastIndex = 0; const confPath = confPathFor(vh);
  if (!has) { try { fs.unlinkSync(confPath); } catch {} return { ok: true, changed: 0 }; }
  const cleaned = orig.replace(NG_MARK_RE, ''); NG_MARK_RE.lastIndex = 0; const bk = backupVhost(vh, 'remove');
  try { fs.writeFileSync(vh, cleaned); } catch (e) { return { ok: false, error: e.message }; }
  const t = nginxTest(); if (!t.ok) { try { fs.writeFileSync(vh, orig); } catch {} return { ok: false, error: 'nginx -t falló: vhost restaurado.', nginx_error: (t.err || t.out).slice(-900) }; }
  try { fs.unlinkSync(confPath); } catch {}
  const r = nginxReload(); return { ok: r.ok, changed: 1, backup: bk, nginx_error: r.ok ? undefined : (r.err || r.out).slice(-900) };
}
export function nginxStatus(site) { const vh = vhostOf(site); if (!vh) return { vhost: '', installed: false }; let txt = ''; try { txt = fs.readFileSync(vh, 'utf8'); } catch { return { vhost: vh, installed: false, error: 'no legible' }; } const key = installedKeyIn(txt); const confPath = confPathFor(vh); let conf = ''; try { conf = fs.readFileSync(confPath, 'utf8'); } catch {} const ver = Number((/_nav\.js\?v=(\d+)/.exec(conf) || [])[1] || 0); return { vhost: vh, installed: !!key, key_matches: key === site.key, conf: confPath, conf_exists: !!conf, conf_current: conf === nginxConf(site, localBase()), version: ver || null, up_to_date: conf === nginxConf(site, localBase()), analytics_present: /bytgon-analytics:start/.test(txt) }; }

/* ───────────────────────── subdominio (webs externas): blog.tudominio.com → agente ───────────────────────── */
export function subdomainVhost(site, { domain, base = '' } = {}) { const lb = (base || localBase()).replace(/\/+$/, ''); const d = String(domain || '').toLowerCase().replace(/[^a-z0-9.-]/g, ''); return [`# Bytgon Blog - ${d} - blog de ${site.host} servido por el agente Bytgon (subdominio). Generado por Bytgon; no editar a mano.`, `# bytgon-blog:start ${site.key}`, 'server {', '    listen 80;', '    listen [::]:80;', `    server_name ${d};`, '    location /.well-known/acme-challenge/ { root /var/www/html; }', `    location / { proxy_pass ${lb}/api/blog-public/; proxy_http_version 1.1; proxy_set_header Host $host; proxy_set_header X-Forwarded-Host $host; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; proxy_set_header X-Real-IP $remote_addr; proxy_set_header X-Bytgon-Blog-Key ${site.key}; proxy_set_header X-Bytgon-Blog-Path $request_uri; proxy_set_header Accept-Encoding ""; proxy_read_timeout 60s; gzip on; gzip_vary on; gzip_types text/html text/css text/plain text/xml application/xml application/rss+xml application/atom+xml application/json application/javascript image/svg+xml; }`, '}', `# bytgon-blog:end`, ''].join('\n'); }
export function installSubdomain(site, { domain, base = '', email = '' } = {}) {
  const d = String(domain || '').toLowerCase().trim(); if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return { ok: false, error: 'Dominio no válido.' }; if (!isRoot()) return { ok: false, needs_root: true, error: 'Bytgon no es root en este servidor.' };
  const file = path.join(SITES_AVAILABLE(), 'bytgon-blog-' + d + '.conf'); const link = path.join(SITES_ENABLED(), 'bytgon-blog-' + d + '.conf'); const prev = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  try { fs.mkdirSync(SITES_AVAILABLE(), { recursive: true }); fs.mkdirSync(SITES_ENABLED(), { recursive: true }); fs.writeFileSync(file, subdomainVhost(site, { domain: d, base })); if (!fs.existsSync(link)) fs.symlinkSync(file, link); } catch (e) { return { ok: false, error: 'No se pudo escribir el vhost: ' + e.message }; }
  const t = nginxTest(); if (!t.ok) { try { if (prev != null) fs.writeFileSync(file, prev); else { fs.unlinkSync(link); fs.unlinkSync(file); } } catch {} return { ok: false, error: 'nginx -t falló: no se ha activado el subdominio.', nginx_error: (t.err || t.out).slice(-900) }; }
  const r = nginxReload(); if (!r.ok) return { ok: false, error: 'No se pudo recargar nginx.', nginx_error: (r.err || r.out).slice(-900) };
  let cert = { ok: false, note: 'Sin certificado todavía.' }; const certbot = process.env.BYTGON_CERTBOT_BIN || 'certbot'; const has = runSync('bash', ['-lc', 'command -v ' + certbot]).ok; if (has && process.env.BYTGON_SKIP_CERTBOT !== '1') { const c = runSync(certbot, ['--nginx', '-d', d, '--non-interactive', '--agree-tos', '--redirect', ...(email ? ['-m', email] : ['--register-unsafely-without-email'])]); cert = c.ok ? { ok: true, note: 'Certificado HTTPS emitido y redirección activada.' } : { ok: false, note: 'certbot no pudo emitir el certificado (¿apunta ya el DNS a este servidor?).', error: (c.err || c.out).slice(-600) }; } else if (!has) cert.note = 'certbot no está instalado: el subdominio responde por http; instala certbot para HTTPS.';
  return { ok: true, vhost: file, domain: d, cert };
}
export function removeSubdomain(site, { domain } = {}) { const d = String(domain || site.blog_host || '').toLowerCase().trim(); if (!d) return { ok: false, error: 'sin dominio' }; if (!isRoot()) return { ok: false, needs_root: true }; const file = path.join(SITES_AVAILABLE(), 'bytgon-blog-' + d + '.conf'); const link = path.join(SITES_ENABLED(), 'bytgon-blog-' + d + '.conf'); let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch {} if (txt && !txt.includes('# bytgon-blog:start ' + site.key)) return { ok: false, error: 'Ese vhost no lo generó este blog.' }; try { fs.unlinkSync(link); } catch {} try { fs.unlinkSync(file); } catch {} const t = nginxTest(); if (!t.ok) return { ok: false, error: 'nginx -t falló tras retirar el subdominio.', nginx_error: (t.err || t.out).slice(-900) }; const r = nginxReload(); return { ok: r.ok }; }

/* ───────────────────────── ayudante con sudo (instalaciones no-root) ───────────────────────── */
export function rootCommand(site, { mode = 'nginx', vhost = '', base = '' } = {}) { const script = path.join(ROOT(), 'scripts', 'bytgon-blog-inject.sh'); if (mode === 'nginx-remove') return `sudo bash ${script} nginx-remove "${vhost}"`; return `sudo bash ${script} nginx "${vhost}" ${Buffer.from(nginxConf(site, base || localBase())).toString('base64')} ${site.key}`; }
export function sudoHelperAvailable() { return new Promise((resolve) => { try { const p = spawn('sudo', ['-n', 'bash', path.join(ROOT(), 'scripts', 'bytgon-blog-inject.sh'), 'check'], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', (code) => resolve(code === 0 && /ok/.test(out))); p.on('error', () => resolve(false)); setTimeout(() => { try { p.kill(); } catch {} resolve(false); }, 5000); } catch { resolve(false); } }); }
export function runRootHelper(args) { return new Promise((resolve) => { try { const p = spawn('sudo', ['-n', 'bash', path.join(ROOT(), 'scripts', 'bytgon-blog-inject.sh'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => resolve({ ok: code === 0, code, out: out.slice(-4000), err: err.slice(-2000) })); p.on('error', (e) => resolve({ ok: false, code: -1, out: '', err: String(e.message) })); setTimeout(() => { try { p.kill(); } catch {} }, 60000); } catch (e) { resolve({ ok: false, code: -1, out: '', err: String(e.message) }); } }); }

/* ───────────────────────── verificación real ───────────────────────── */
async function fetchText(url, { timeoutMs = 12000, accept = 'text/html' } = {}) { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs); try { const r = await fetch(url, { redirect: 'follow', signal: ctl.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Bytgon-Blog-Verify/2.0; +https://bytgon.com)', accept } }); const text = (await r.text()).slice(0, 3 * 1024 * 1024); return { ok: r.ok, status: r.status, text, url: r.url || url, type: r.headers.get('content-type') || '' }; } catch (e) { return { ok: false, status: 0, text: '', error: e.name === 'AbortError' ? 'no respondió a tiempo' : String(e.message || e).slice(0, 120) }; } finally { clearTimeout(t); } }
export async function verify(site, { origin = '' } = {}) {
  const base = site.method === 'subdomain' && site.blog_host ? 'https://' + site.blog_host : String(site.url || '').replace(/\/+$/, ''); const bp = site.method === 'subdomain' ? '' : (site.settings.base_path || '/blog'); const out = { ok: false, url: base + bp, checks: [] }; const add = (name, ok, detail = '') => out.checks.push({ name, ok, detail });
  const home = await fetchText(base + '/'); add('La web responde', home.ok, home.ok ? 'HTTP ' + home.status : home.error || 'HTTP ' + home.status);
  const v = await fetchText(base + bp + '/_v', { accept: 'application/json' }); let vj = null; try { vj = JSON.parse(v.text); } catch {} add('El blog responde en ' + (bp || '/'), !!(vj && vj.ok && vj.key === site.key), vj && vj.ok ? 'v' + vj.version + (vj.key === site.key ? ' · clave correcta' : ' · OTRA clave') : v.error || 'HTTP ' + v.status); out.version = vj && vj.version;
  if (site.method !== 'subdomain') { const navRe = new RegExp(bp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/_nav\\.js'); add('El botón del menú está en la web', navRe.test(home.text), navRe.test(home.text) ? 'script presente en la portada' : 'no aparece el script del botón (¿vhost sin sub_filter o HTML comprimido por la app?)'); }
  const sm = await fetchText(base + bp + '/sitemap.xml', { accept: 'application/xml' }); add('Sitemap válido', sm.ok && /<(sitemapindex|urlset)\b/.test(sm.text) && U.xmlWellFormed(sm.text), sm.ok ? 'HTTP ' + sm.status : sm.error || 'HTTP ' + sm.status);
  const st = site.settings; if (st.indexnow && st.indexnow.enabled !== false && st.indexnow.key && site.method !== 'subdomain') { const k = await fetchText(base + '/' + st.indexnow.key + '.txt', { accept: 'text/plain' }); add('Clave IndexNow publicada', k.ok && k.text.trim() === st.indexnow.key, k.ok ? (k.text.trim() === st.indexnow.key ? 'correcta' : 'contenido distinto') : k.error || 'HTTP ' + k.status); }
  if (st.robots_merge !== false && site.method !== 'subdomain') { const rb = await fetchText(base + '/robots.txt', { accept: 'text/plain' }); add('robots.txt con el sitemap del blog', rb.ok && rb.text.includes(bp + '/sitemap.xml'), rb.ok ? (rb.text.includes('bytgon-blog') ? 'fusionado' : 'sin el bloque del blog') : rb.error || 'HTTP ' + rb.status); }
  out.ok = out.checks.every((c) => c.ok); return out;
}
export default { NAV_VERSION, detectSites, resolveTarget, isRoot, publicOrigin, originOf, ticket, readTicket, snapshotUrl, listHtml, navScriptUrl, snippet, installedKeyIn, nginxConf, installNginx, updateNginx, removeNginx, nginxStatus, subdomainVhost, installSubdomain, removeSubdomain, rootCommand, sudoHelperAvailable, runRootHelper, verify };
