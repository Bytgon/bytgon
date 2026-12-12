// lib/an-sites.js — Bytgon Analytics 2 · v195 · TUS WEBS: detección en el VPS, instalación en un clic (nginx sub_filter,
// reversible al 100 %: la web no se toca, solo el vhost con marcadores y copia de seguridad), inyección en archivos HTML
// (idempotente, con copia), fragmento para pegar, verificación real, estado de la instalación y proxy firmado de fondo.
// Sin dependencias. Español. Cuando el proceso Bytgon es root lo hace él mismo; si no, ayudante con sudo o comando.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import { S, hmac, safeEq } from './an-util.js';

const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
const SITES_ENABLED = () => process.env.BYTGON_NGINX_SITES_ENABLED || '/etc/nginx/sites-enabled';
const NGINX_CONF_DIR = () => process.env.BYTGON_NGINX_CONF_DIR || '/etc/nginx/bytgon-analytics';
const localBase = () => (process.env.BYTGON_LOCAL_BASE || ('http://127.0.0.1:' + (process.env.PORT || '4000'))).replace(/\/+$/, '');
export const SCRIPT_VERSION = 3;
const MARK_START = (key) => `<!-- bytgon-analytics:start ${key} -->`;
const MARK_END = '<!-- bytgon-analytics:end -->';
const MARK_RE = /<!-- bytgon-analytics:start [^>]*-->[\s\S]*?<!-- bytgon-analytics:end -->\s*/g;
const NG_MARK_RE = /[ \t]*# bytgon-analytics:start[^\n]*\n[\s\S]*?# bytgon-analytics:end[^\n]*\n?/g;
export const isRoot = () => { if (process.env.BYTGON_NGINX_FORCE_ROOT === '1') return true; try { return typeof process.getuid === 'function' && process.getuid() === 0; } catch { return false; } };

/* ───────────────────────── fragmento ───────────────────────── */
export function snippet(site, origin, { collect = null, r = null } = {}) { const o = String(origin || site.origin || '').replace(/\/+$/, ''); const st = site.settings || {}; const attrs = [`data-site="${site.key}"`]; if (collect) attrs.push(`data-collect="${collect}"`); if (r) attrs.push(`data-r="${r}"`); if (st.respect_dnt) attrs.push('data-respect-dnt="1"'); if (st.respect_gpc) attrs.push('data-respect-gpc="1"'); if (st.track && st.track.hash) attrs.push('data-hash="1"'); return `<script defer src="${o}/assets/bytgon-a.js?v=${SCRIPT_VERSION}" ${attrs.join(' ')}></script>`; }
export function snippetBlock(site, origin) { return `${MARK_START(site.key)}\n${snippet(site, origin)}\n${MARK_END}\n`; }
export function originOf(req) { const h = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim(); const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim() || (/^(localhost|127\.0\.0\.1)/.test(h) ? 'http' : 'https'); return h ? proto + '://' + h : ''; }
/** origen público del agente: BYTGON_PUBLIC_URL → instalacion.json → petición */
export function publicOrigin(req = null) { const e = String(process.env.BYTGON_PUBLIC_URL || '').replace(/\/+$/, ''); if (/^https?:\/\//.test(e)) return e; try { const j = JSON.parse(fs.readFileSync(path.join(ROOT(), '.bytgon-sync', 'instalacion.json'), 'utf8')); for (const k of ['url_dominio', 'url_https', 'url']) if (/^https?:\/\//.test(String(j[k] || ''))) return String(j[k]).replace(/\/+$/, ''); } catch {} return req ? originOf(req) : ''; }

/* ───────────────────────── detección de webs en el VPS ───────────────────────── */
function parseVhost(txt, file) {
  const out = []; const blocks = []; let depth = 0, cur = null;
  for (const line of String(txt).split('\n')) { const l = line.replace(/#.*$/, '').trim(); if (!l) continue; if (depth === 0 && /^server\s*\{/.test(l)) { cur = { file, server_name: [], root: '', proxy: '', listen: [], ssl: false, redirect: false }; depth = 1; continue; } if (!cur) continue; depth += (l.match(/\{/g) || []).length - (l.match(/\}/g) || []).length; let m; if ((m = /^server_name\s+(.+?);/.exec(l))) cur.server_name.push(...m[1].split(/\s+/)); else if ((m = /^root\s+(.+?);/.exec(l))) { if (!cur.root) cur.root = m[1].replace(/^"|"$/g, ''); } else if ((m = /^proxy_pass\s+(.+?);/.exec(l))) { if (!cur.proxy) cur.proxy = m[1]; } else if ((m = /^listen\s+(.+?);/.exec(l))) { cur.listen.push(m[1]); if (/ssl|443/.test(m[1])) cur.ssl = true; } else if (/^return\s+30[1278]/.test(l) && depth === 1) cur.redirect = true; if (depth <= 0) { blocks.push(cur); cur = null; } }
  if (cur) blocks.push(cur);
  for (const b of blocks) { const names = b.server_name.filter((n) => n && n !== '_' && !n.startsWith('~') && !/^\d+\.\d+\.\d+\.\d+$/.test(n)); if (!names.length) continue; out.push({ ...b, server_name: names, primary: names.find((n) => !n.startsWith('www.')) || names[0] }); }
  return out;
}
export function installedKeyIn(vhostText) { const m = /# bytgon-analytics:start ([A-Za-z0-9_-]+)\n/.exec(String(vhostText || '')); return m ? m[1] : ''; }
export function detectSites({ registered = [] } = {}) {
  const found = new Map();
  try { for (const f of fs.readdirSync(SITES_ENABLED())) { const file = path.join(SITES_ENABLED(), f); let txt = ''; try { if (!fs.statSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink()) continue; txt = fs.readFileSync(file, 'utf8'); } catch { continue; } const key = installedKeyIn(txt); for (const b of parseVhost(txt, file)) { const k = b.primary; const prev = found.get(k); const serves = !!(b.proxy || b.root) && !b.redirect; const cand = { host: k, names: b.server_name, vhost: file, root: b.root, proxy: b.proxy, ssl: b.ssl || (prev && prev.ssl) || false, kind: b.proxy ? 'app' : b.root ? 'static' : 'otro', serves, installed_key: key || (prev && prev.installed_key) || '' }; if (!prev || (!prev.serves && serves) || (cand.ssl && !prev.ssl && serves)) found.set(k, { ...(prev || {}), ...cand, serves: serves || (prev && prev.serves) || false }); } } } catch {}
  for (const c of found.values()) { c.url = (c.ssl ? 'https://' : 'http://') + c.host; c.writable = c.root ? canWriteHtml(c.root) : false; c.html_files = c.root ? countHtml(c.root) : 0; const reg = registered.find((s) => s.host === c.host || (c.names || []).includes(s.host)); c.site_id = reg ? reg.id : null; c.installed = !!c.installed_key; c.installed_matches = !!(reg && c.installed_key === reg.key); c.local_bytgon = /127\.0\.0\.1:(4000|\$)|localhost:4000/.test(c.proxy || '') ; }
  try { for (const d of fs.readdirSync('/var/www')) { const dir = path.join('/var/www', d); const roots = [dir, path.join(dir, 'html'), path.join(dir, 'public')]; const r = roots.find((x) => { try { return fs.existsSync(path.join(x, 'index.html')); } catch { return false; } }); if (r && ![...found.values()].some((c) => c.root === r || c.host === d || (c.names || []).includes(d))) found.set('dir:' + d, { host: d === 'html' ? 'carpeta /var/www/html' : d, names: [], vhost: '', root: r, proxy: '', ssl: false, kind: 'static', serves: true, writable: canWriteHtml(r), html_files: countHtml(r), url: '', folder_only: true, site_id: null, installed: false }); } } catch {}
  return [...found.values()].filter((c) => c.serves).sort((a, b) => (b.site_id ? 1 : 0) - (a.site_id ? 1 : 0) || a.host.localeCompare(b.host));
}
function canWriteHtml(root) { try { const f = path.join(root, 'index.html'); fs.accessSync(fs.existsSync(f) ? f : root, fs.constants.W_OK); return true; } catch { return false; } }
function countHtml(root, max = 3000) { let n = 0; const walk = (dir, depth) => { if (n >= max || depth > 6) return; let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of ents) { if (e.name.startsWith('.') || e.name === 'node_modules') continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, depth + 1); else if (/\.html?$/i.test(e.name)) n++; } }; walk(root, 0); return n; }
export function listHtml(root, max = 2000) { const out = []; const walk = (dir, depth) => { if (out.length >= max || depth > 6) return; let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of ents) { if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'vendor') continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, depth + 1); else if (/\.html?$/i.test(e.name)) out.push(p); } }; walk(root, 0); return out; }
export function resolveTarget(input, registered = []) {
  const s = String(input || '').trim(); if (!s) return { ok: false, error: 'Escribe la URL de tu web o la ruta de su carpeta.' };
  if (s.startsWith('/')) { const p = path.resolve(s); if (!fs.existsSync(p)) return { ok: false, error: 'No existe esa ruta en este servidor: ' + p }; const st = fs.statSync(p); const root = st.isDirectory() ? p : path.dirname(p); const file = st.isDirectory() ? null : p; const c = detectSites({ registered }).find((x) => x.root && (root === x.root || root.startsWith(x.root + '/'))); return { ok: true, kind: 'static', root, file, host: c ? c.host : '', url: c ? c.url : '', vhost: c ? c.vhost : '', writable: canWriteHtml(root), html_files: file ? 1 : countHtml(root), method: c && c.vhost ? 'nginx' : 'files' }; }
  let host = ''; let url = s; try { const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); host = u.hostname.replace(/^www\./, '').toLowerCase(); url = u.origin; } catch { return { ok: false, error: 'Esa dirección no parece válida.' }; }
  const c = detectSites({ registered }).find((x) => x.host === host || (x.names || []).includes(host) || (x.names || []).includes('www.' + host));
  if (!c) return { ok: true, kind: 'external', host, url, root: '', writable: false, html_files: 0, method: 'snippet', note: 'Esta web no está servida por el nginx de este servidor: pega el fragmento en su HTML (o en su gestor: WordPress, Shopify, Webflow, Framer, Wix...).' };
  return { ok: true, kind: c.kind, host, url: c.url || url, root: c.root, vhost: c.vhost, proxy: c.proxy, writable: c.writable, html_files: c.html_files, method: 'nginx', installed_key: c.installed_key };
}

/* ───────────────────────── inyección en archivos (webs sin vhost local) ───────────────────────── */
function backupDir(siteId) { return path.join(ROOT(), 'data', 'analytics', 'sites', siteId, 'backup'); }
function injectHtml(html, block) { let out = String(html).replace(MARK_RE, ''); if (/<\/head>/i.test(out)) return out.replace(/<\/head>/i, block + '</head>'); if (/<head[^>]*>/i.test(out)) return out.replace(/<head[^>]*>/i, (m) => m + '\n' + block); if (/<body[^>]*>/i.test(out)) return out.replace(/<body[^>]*>/i, (m) => m + '\n' + block); return block + out; }
export function injectFiles(site, { root, file = null, origin = '', dryRun = false, maxFiles = 2000 } = {}) {
  const block = snippetBlock(site, origin); const files = file ? [file] : listHtml(root, maxFiles); const res = { ok: true, files: files.length, changed: 0, already: 0, skipped: 0, errors: [], examples: [] };
  for (const f of files) {
    let html; try { html = fs.readFileSync(f, 'utf8'); } catch { res.errors.push({ file: f, error: 'no se pudo leer' }); continue; }
    if (html.includes(MARK_START(site.key)) && html.includes(snippet(site, origin))) { res.already++; continue; }
    const next = injectHtml(html, block); if (next === html) { res.skipped++; continue; }
    if (dryRun) { res.changed++; if (res.examples.length < 5) res.examples.push(f); continue; }
    try { const rel = path.relative(root || path.dirname(f), f).replace(/^(\.\.\/)+/, ''); const bk = path.join(backupDir(site.id), rel); if (!fs.existsSync(bk)) { fs.mkdirSync(path.dirname(bk), { recursive: true }); fs.copyFileSync(f, bk); } fs.writeFileSync(f, next); res.changed++; if (res.examples.length < 5) res.examples.push(f); }
    catch (e) { res.errors.push({ file: f, error: /EACCES|EPERM/.test(String(e.code || e.message)) ? 'sin permiso de escritura' : String(e.message).slice(0, 120) }); }
  }
  res.needs_root = res.errors.some((e) => /permiso/.test(e.error)); res.ok = res.errors.length === 0; return res;
}
export function removeFiles(site, { root, file = null, maxFiles = 2000 } = {}) { const files = file ? [file] : listHtml(root, maxFiles); const res = { ok: true, files: files.length, changed: 0, errors: [] }; for (const f of files) { try { const html = fs.readFileSync(f, 'utf8'); MARK_RE.lastIndex = 0; if (!MARK_RE.test(html)) { MARK_RE.lastIndex = 0; continue; } MARK_RE.lastIndex = 0; fs.writeFileSync(f, html.replace(MARK_RE, '')); res.changed++; } catch (e) { res.errors.push({ file: f, error: String(e.message).slice(0, 120) }); } } res.needs_root = res.errors.some((e) => /EACCES|EPERM|permission/i.test(e.error)); res.ok = !res.errors.length; return res; }
export function rootCommand(site, { mode = 'files', root = '', vhost = '', origin = '' } = {}) { const script = path.join(ROOT(), 'scripts', 'bytgon-analytics-inject.sh'); if (mode === 'nginx') return `sudo bash ${script} nginx "${vhost}" ${Buffer.from(nginxConf(site, origin, localBase())).toString('base64')}`; if (mode === 'nginx-remove') return `sudo bash ${script} nginx-remove "${vhost}"`; if (mode === 'remove') return `sudo bash ${script} remove "${root}"`; return `sudo bash ${script} files "${root}" ${Buffer.from(snippet(site, origin)).toString('base64')}`; }
export function sudoHelperAvailable() { return new Promise((resolve) => { try { const p = spawn('sudo', ['-n', 'bash', path.join(ROOT(), 'scripts', 'bytgon-analytics-inject.sh'), 'check'], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', (code) => resolve(code === 0 && /ok/.test(out))); p.on('error', () => resolve(false)); setTimeout(() => { try { p.kill(); } catch {} resolve(false); }, 5000); } catch { resolve(false); } }); }
export function runRootHelper(args) { return new Promise((resolve) => { try { const p = spawn('sudo', ['-n', 'bash', path.join(ROOT(), 'scripts', 'bytgon-analytics-inject.sh'), ...args], { stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.on('close', (code) => resolve({ ok: code === 0, code, out: out.slice(-4000), err: err.slice(-2000) })); p.on('error', (e) => resolve({ ok: false, code: -1, out: '', err: String(e.message) })); setTimeout(() => { try { p.kill(); } catch {} }, 60000); } catch (e) { resolve({ ok: false, code: -1, out: '', err: String(e.message) }); } }); }

/* ───────────────────────── nginx: config generada e instalación directa (reversible) ───────────────────────── */
/** la config que se incluye en el vhost: sirve el script y el colector DESDE EL MISMO DOMINIO de la web (sin CORS/CSP) */
export function nginxConf(site, origin, base) {
  const lb = (base || localBase()).replace(/\/+$/, '');
  const st = site.settings || {}; const attrs = [`data-site="${site.key}"`, 'data-collect="/_bytgon/c"', 'data-r="/_bytgon/r.js"']; if (st.respect_dnt) attrs.push('data-respect-dnt="1"'); if (st.respect_gpc) attrs.push('data-respect-gpc="1"'); if (st.track && st.track.hash) attrs.push('data-hash="1"'); const snip = `<script defer src="/_bytgon/a.js?v=${SCRIPT_VERSION}" ${attrs.join(' ')}></script>`;
  return [
    `# Bytgon Analytics - ${site.host} - el seguimiento se sirve DESDE ESTE MISMO DOMINIO (evita CORS y CSP). Generado por Bytgon; no editar a mano.`,
    `location = /_bytgon/a.js { proxy_pass ${lb}/assets/bytgon-a.js; proxy_set_header Host $host; proxy_hide_header Cache-Control; add_header Cache-Control "public, max-age=1800" always; }`,
    `location = /_bytgon/r.js { proxy_pass ${lb}/assets/bytgon-r.js; proxy_set_header Host $host; proxy_hide_header Cache-Control; add_header Cache-Control "public, max-age=1800" always; }`,
    `location = /_bytgon/c { proxy_pass ${lb}/api/analytics-collect; proxy_set_header Host $host; proxy_set_header X-Forwarded-For $remote_addr; proxy_set_header X-Forwarded-Proto $scheme; proxy_set_header X-Real-IP $remote_addr; client_max_body_size 4m; proxy_read_timeout 30s; }`,
    `sub_filter '</head>' '${snip}</head>';`,
    `sub_filter_once on;`,
    `sub_filter_types text/html;`,
    `proxy_set_header Accept-Encoding "";`,
    ``,
  ].join('\n');
}
function runSync(bin, args) { try { const out = execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }); return { ok: true, out: String(out || '').slice(-4000), err: '' }; } catch (e) { return { ok: false, out: String(e.stdout || '').slice(-4000), err: String(e.stderr || e.message || '').slice(-4000) }; } }
const nginxTest = () => runSync(process.env.BYTGON_NGINX_BIN || 'nginx', ['-t']);
const nginxReload = () => runSync(process.env.BYTGON_SYSTEMCTL_BIN || 'systemctl', ['reload', 'nginx']);
export function cleanupStrayNginxBackups() { let moved = 0; const dir = SITES_ENABLED(); const stray = path.join(NGINX_CONF_DIR(), 'stray'); try { for (const f of fs.readdirSync(dir)) { if (!/\.bytgon-analytics\.bak$/.test(f)) continue; const src = path.join(dir, f); try { fs.mkdirSync(stray, { recursive: true }); fs.renameSync(src, path.join(stray, f + '.' + Date.now())); moved++; } catch { try { fs.unlinkSync(src); moved++; } catch {} } } } catch {} return moved; }
/** inserta el include SOLO en los server{} que sirven contenido (proxy_pass o root), y Accept-Encoding "" junto a cada proxy_pass */
function insertNginxInclude(text, includeBlock, key) {
  const lines = text.split('\n'); let depth = 0; let cur = null; const blocks = [];
  for (let i = 0; i < lines.length; i++) { const nc = lines[i].replace(/#.*$/, ''); if (depth === 0 && /^\s*server\s*\{/.test(nc)) cur = { open: i, serves: false, close: -1, redirect: false }; if (cur && (/\bproxy_pass\b/.test(nc) || /^\s*root\s+\S/.test(nc))) cur.serves = true; if (cur && depth === 1 && /^\s*return\s+30[1278]\b/.test(nc)) cur.redirect = true; for (const ch of nc) { if (ch === '{') depth++; else if (ch === '}') { depth--; if (depth === 0 && cur) { cur.close = i; blocks.push(cur); cur = null; } } } }
  const serving = blocks.filter((b) => b.serves && !b.redirect && b.close > b.open); if (!serving.length) return { text, count: 0 };
  const inserts = [];
  for (const b of serving) { inserts.push({ at: b.open, block: includeBlock }); for (let i = b.open + 1; i < b.close; i++) { const m = lines[i].match(/^(\s*)proxy_pass\b/); if (m) { const ind = m[1]; inserts.push({ at: i, block: ind + '# bytgon-analytics:start ' + key + '-ae\n' + ind + 'proxy_set_header Accept-Encoding "";\n' + ind + '# bytgon-analytics:end' }); } } }
  for (const ins of inserts.sort((a, c) => c.at - a.at)) lines.splice(ins.at + 1, 0, ins.block);
  return { text: lines.join('\n'), count: serving.length };
}
function vhostOf(site, registered = []) { if (site.vhost && fs.existsSync(site.vhost)) return site.vhost; try { const c = detectSites({ registered }).find((x) => x.host === site.host && x.vhost); return c ? c.vhost : ''; } catch { return ''; } }
const confPathFor = (vh) => path.join(NGINX_CONF_DIR(), path.basename(vh).replace(/[^A-Za-z0-9._-]/g, '_') + '.conf');
function backupVhost(vh, tag) { try { const dir = path.join(NGINX_CONF_DIR(), 'backups'); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, path.basename(vh).replace(/[^A-Za-z0-9._-]/g, '_') + '.' + tag + '.' + Date.now() + '.conf'); fs.copyFileSync(vh, f); return f; } catch { return ''; } }
export function installNginx(site, { vhost = '', origin = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, needs_root: false, error: 'No se encontró el vhost de nginx de esta web en ' + SITES_ENABLED() + '.' };
  if (!isRoot()) return { ok: false, needs_root: true, error: 'Bytgon no es root en este servidor: usa el ayudante con sudo o el comando.' };
  cleanupStrayNginxBackups();
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'No se pudo leer el vhost: ' + vh }; }
  const confPath = confPathFor(vh); const includeBlock = '    # bytgon-analytics:start ' + site.key + '\n    include ' + confPath + ';\n    # bytgon-analytics:end';
  const base = orig.replace(NG_MARK_RE, ''); NG_MARK_RE.lastIndex = 0;
  const { text: injected, count } = insertNginxInclude(base, includeBlock, site.key); if (!count) return { ok: false, error: 'Ningún bloque server de ese vhost sirve contenido (ni proxy_pass ni root): no hay dónde instalar.' };
  const bk = backupVhost(vh, 'install'); const prevConf = fs.existsSync(confPath) ? fs.readFileSync(confPath, 'utf8') : null;
  try { fs.mkdirSync(NGINX_CONF_DIR(), { recursive: true }); fs.writeFileSync(confPath, nginxConf(site, origin, localBase())); } catch (e) { return { ok: false, error: 'No se pudo escribir la config de nginx: ' + e.message }; }
  const restore = () => { try { fs.writeFileSync(vh, orig); } catch {} try { if (prevConf != null) fs.writeFileSync(confPath, prevConf); else fs.unlinkSync(confPath); } catch {} };
  try { fs.writeFileSync(vh, injected); } catch (e) { restore(); return { ok: false, error: 'No se pudo escribir el vhost: ' + e.message }; }
  const t = nginxTest(); if (!t.ok) { restore(); cleanupStrayNginxBackups(); return { ok: false, error: 'nginx -t falló: NO se ha tocado la web (vhost restaurado tal cual estaba).', nginx_error: (t.err || t.out).slice(-800) }; }
  const r = nginxReload(); if (!r.ok) { restore(); nginxReload(); return { ok: false, error: 'No se pudo recargar nginx: vhost restaurado.', nginx_error: (r.err || r.out).slice(-800) }; }
  return { ok: true, changed: count, method: 'nginx', vhost: vh, conf: confPath, backup: bk, unchanged_vhost: injected === orig };
}
export function removeNginx(site, { vhost = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, error: 'vhost desconocido' };
  if (!isRoot()) return { ok: false, needs_root: true, error: 'Bytgon no es root: usa el comando.' };
  cleanupStrayNginxBackups();
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'no se pudo leer el vhost' }; }
  NG_MARK_RE.lastIndex = 0; const has = NG_MARK_RE.test(orig); NG_MARK_RE.lastIndex = 0; const confPath = confPathFor(vh);
  if (!has) { try { fs.unlinkSync(confPath); } catch {} return { ok: true, changed: 0 }; }
  const cleaned = orig.replace(NG_MARK_RE, ''); NG_MARK_RE.lastIndex = 0; const bk = backupVhost(vh, 'remove');
  try { fs.writeFileSync(vh, cleaned); } catch (e) { return { ok: false, error: e.message }; }
  const t = nginxTest(); if (!t.ok) { try { fs.writeFileSync(vh, orig); } catch {} return { ok: false, error: 'nginx -t falló: vhost restaurado.', nginx_error: (t.err || t.out).slice(-800) }; }
  try { fs.unlinkSync(confPath); } catch {}
  const r = nginxReload(); return { ok: r.ok, changed: 1, backup: bk, nginx_error: r.ok ? undefined : (r.err || r.out).slice(-800) };
}
/** regenera la config incluida (p. ej. versión nueva del script) sin tocar el vhost; si el vhost no tiene marcadores, instala */
export function updateNginx(site, { vhost = '', origin = '' } = {}) {
  const vh = vhost || vhostOf(site); if (!vh) return { ok: false, error: 'vhost desconocido' }; if (!isRoot()) return { ok: false, needs_root: true };
  let orig; try { orig = fs.readFileSync(vh, 'utf8'); } catch { return { ok: false, error: 'no se pudo leer el vhost' }; }
  if (installedKeyIn(orig) !== site.key) return installNginx(site, { vhost: vh, origin });
  const confPath = confPathFor(vh); const prev = fs.existsSync(confPath) ? fs.readFileSync(confPath, 'utf8') : null; const next = nginxConf(site, origin, localBase()); if (prev === next) return { ok: true, changed: 0, up_to_date: true };
  try { fs.mkdirSync(NGINX_CONF_DIR(), { recursive: true }); fs.writeFileSync(confPath, next); } catch (e) { return { ok: false, error: e.message }; }
  const t = nginxTest(); if (!t.ok) { try { if (prev != null) fs.writeFileSync(confPath, prev); } catch {} return { ok: false, error: 'nginx -t falló: config anterior restaurada.', nginx_error: (t.err || t.out).slice(-800) }; }
  const r = nginxReload(); return { ok: r.ok, changed: 1, nginx_error: r.ok ? undefined : (r.err || r.out).slice(-800) };
}
export function nginxStatus(site) { const vh = vhostOf(site); if (!vh) return { vhost: '', installed: false }; let txt = ''; try { txt = fs.readFileSync(vh, 'utf8'); } catch { return { vhost: vh, installed: false, error: 'no legible' }; } const key = installedKeyIn(txt); const confPath = confPathFor(vh); let conf = ''; try { conf = fs.readFileSync(confPath, 'utf8'); } catch {} return { vhost: vh, installed: !!key, key_matches: key === site.key, conf: confPath, conf_exists: !!conf, conf_current: conf === nginxConf(site, '', localBase()), has_r: /_bytgon\/r\.js/.test(conf), script_version: (/[?&]v=(\d+)/.exec(conf) || [])[1] || null }; }

/* ───────────────────────── verificación real ───────────────────────── */
export async function verify(site, { url = null, timeoutMs = 12000 } = {}) {
  const target = url || site.url; const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs); const out = { ok: false, url: target, checks: [] };
  try {
    const r = await fetch(target, { redirect: 'follow', signal: ctl.signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; Bytgon-Analytics-Verify/2.0; +https://bytgon.com)', accept: 'text/html' } });
    const html = (await r.text()).slice(0, 3 * 1024 * 1024); out.status = r.status; out.final_url = r.url || target; out.bytes = html.length;
    const found = html.includes('data-site="' + site.key + '"') || html.includes("data-site='" + site.key + "'"); const other = /bytgon-a\.js|\/_bytgon\/a\.js/.test(html) && !found; const m = /src="([^"]*(?:bytgon-a\.js|_bytgon\/a\.js)[^"]*)"/.exec(html);
    out.found = found; out.other_key = other; out.script_src = m ? m[1] : ''; out.script_version = m ? Number((/[?&]v=(\d+)/.exec(m[1]) || [])[1] || 0) : 0;
    out.checks.push({ name: 'La web responde', ok: r.status < 400, detail: 'HTTP ' + r.status }); out.checks.push({ name: 'El script está en el HTML', ok: found, detail: found ? 'clave correcta' : other ? 'hay un script de Bytgon pero con OTRA clave' : 'no aparece' });
    if (found && m) { try { const su = new URL(m[1], out.final_url).href; const rs = await fetch(su, { signal: ctl.signal, headers: { 'user-agent': 'Bytgon-Analytics-Verify/2.0' } }); const js = await rs.text(); out.checks.push({ name: 'El script se descarga', ok: rs.ok && /bytgon/i.test(js), detail: 'HTTP ' + rs.status + ' · ' + Math.round(js.length / 1024) + ' KB' }); } catch (e) { out.checks.push({ name: 'El script se descarga', ok: false, detail: String(e.message || e).slice(0, 100) }); } }
    if (found) { const cm = /data-collect="([^"]+)"/.exec(html); if (cm) { try { const cu = new URL(cm[1], out.final_url).href + '?cfg=' + encodeURIComponent(site.key); const rc = await fetch(cu, { signal: ctl.signal }); const j = await rc.json().catch(() => null); out.checks.push({ name: 'El colector responde', ok: !!(j && j.ok), detail: 'HTTP ' + rc.status }); } catch (e) { out.checks.push({ name: 'El colector responde', ok: false, detail: String(e.message || e).slice(0, 100) }); } } }
    const last = site.status && site.status.last_event_at ? Date.parse(site.status.last_event_at) : 0; out.checks.push({ name: 'Llegan datos', ok: !!last && Date.now() - last < 48 * 3600e3, detail: last ? 'último dato ' + new Date(last).toLocaleString('es-ES') : 'todavía ninguno' });
    out.ok = out.checks.filter((c) => c.name !== 'Llegan datos').every((c) => c.ok); return out;
  } catch (e) { out.error = e.name === 'AbortError' ? 'La web no respondió a tiempo.' : String(e.message || e).slice(0, 160); out.checks.push({ name: 'La web responde', ok: false, detail: out.error }); return out; }
  finally { clearTimeout(t); }
}

/* ───────────────────────── fondo firmado (respaldo cuando no hay instantánea) ───────────────────────── */
function snapSecret() { const fp = path.join(ROOT(), 'data', 'analytics', '.snapshot-secret'); try { const v = fs.readFileSync(fp, 'utf8').trim(); if (v) return v; } catch {} const sec = crypto.randomBytes(32).toString('hex'); try { fs.mkdirSync(path.dirname(fp), { recursive: true }); fs.writeFileSync(fp, sec, { mode: 0o600 }); } catch {} return sec; }
export function signSnapshot(url, exp) { return hmac(snapSecret(), String(url) + '|' + String(exp)); }
export function snapshotUrl(url, ttlMs = 900000) { const exp = Date.now() + ttlMs; return '/api/analytics-snapshot?u=' + encodeURIComponent(url) + '&x=' + exp + '&s=' + signSnapshot(url, exp); }
export function verifySnapshot(url, exp, sig) { if (!url || !exp || !sig) return false; if (Date.now() > Number(exp)) return false; try { return safeEq(sig, signSnapshot(String(url), Number(exp))); } catch { return false; } }
/** tickets firmados de corta duración (SSE del tiempo real, enlaces públicos) */
export function ticket(kind, data, ttlMs = 10 * 60e3) { const exp = Date.now() + ttlMs; const body = Buffer.from(JSON.stringify({ k: kind, d: data, x: exp })).toString('base64url'); return body + '.' + hmac(snapSecret(), body); }
export function readTicket(t, kind) { try { const [body, sig] = String(t || '').split('.'); if (!body || !sig || !safeEq(sig, hmac(snapSecret(), body))) return null; const j = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); if (j.k !== kind || Date.now() > j.x) return null; return j.d; } catch { return null; } }

export default { SCRIPT_VERSION, isRoot, snippet, snippetBlock, originOf, publicOrigin, installedKeyIn, detectSites, listHtml, resolveTarget, injectFiles, removeFiles, rootCommand, sudoHelperAvailable, runRootHelper, nginxConf, cleanupStrayNginxBackups, installNginx, removeNginx, updateNginx, nginxStatus, verify, signSnapshot, snapshotUrl, verifySnapshot, ticket, readTicket };
