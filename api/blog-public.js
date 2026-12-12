// api/blog-public.js — Bytgon Blog 2 · v196 · PÁGINAS PÚBLICAS del blog (sin autenticación), servidas DENTRO del dominio
// de la web del usuario a través de nginx (cabeceras X-Bytgon-Blog-Key / X-Bytgon-Blog-Path), por subdominio (Host) o en
// modo vista previa (/api/blog-public/s/<clave>/…) para webs externas.
// =====================================================================
// Rutas (relativas a la base del blog, p. ej. /blog):
//   /  /pagina/N  /<slug>  /<slug>.md  /categoria/<c>  /etiqueta/<t>  /autor/<a>  /tema/<s>  /archivo[/AAAA[/MM]]  /buscar?q=
//   /<idioma>/…  (idiomas distintos del principal)
//   /sitemap.xml  /sitemap-posts.xml  /sitemap-images.xml  /sitemap-news.xml  /rss.xml  /atom.xml  /feed.json  /llms.txt  /llms-full.txt
//   /_nav.js (botón del menú)  /_v (verificación)  /_s?q= (búsqueda JSON)  /_sub (boletín: POST, confirm, bye)  /_learn (POST, piel)
//   /_m/<archivo> (medios)  /_og/<archivo>|/_og/p/<post>.png|/_og/site.png (imagen social)  /_p/<ticket> (vista previa de borrador)
//   /robots.txt (fusionado con el de la web; lo proxea nginx)
// Caché en memoria por versión del blog, ETag, gzip, cabeceras de seguridad propias (CSP por hash) y redirecciones 301/410.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import U, { S, esc, nowIso } from '../lib/bl-util.js';
import ST from '../lib/bl-store.js';
import M from '../lib/bl-media.js';
import R from '../lib/bl-render.js';
import F from '../lib/bl-feeds.js';
import SEO from '../lib/bl-seo.js';
import SK from '../lib/bl-skin.js';
import BS from '../lib/bl-sites.js';
import I18N from '../lib/bl-i18n.js';
import N from '../lib/bl-notify.js';
import SCHED from '../lib/bl-scheduler.js';

export const config = { runtime: 'nodejs', maxDuration: 30 };
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
ST.setMediaResolver((site) => M.resolver(site));
let booted = false; function boot(req) { if (booted) return; booted = true; try { SCHED.setOriginResolver((site) => String(site.url || '')); SCHED.start(); } catch {} }

/* ───────────────────────── utilidades de petición/respuesta ───────────────────────── */
const hdr = (req, k) => String((req.headers || {})[k] || '').split(',')[0].trim();
function hostOf(req) { return (hdr(req, 'x-forwarded-host') || hdr(req, 'host')).replace(/:\d+$/, '').toLowerCase(); }
function schemeOf(req) { return hdr(req, 'x-forwarded-proto') || (/^(localhost|127\.0\.0\.1)/.test(hostOf(req)) ? 'http' : 'https'); }
function fullPath(req) { const h = hdr(req, 'x-bytgon-blog-path'); if (h) return h; return String(req.url || '/').replace(/^\/api\/blog-public/, '') || '/'; }
function ipOf(req) { return hdr(req, 'x-real-ip') || hdr(req, 'x-forwarded-for') || (req.socket && req.socket.remoteAddress) || ''; }
function readBody(req, max = 256 * 1024) { return new Promise((resolve) => { if (req.body && typeof req.body === 'object') return resolve(req.body); const chunks = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { try { req.destroy(); } catch {} resolve(null); } chunks.push(c); }); req.on('end', () => { const raw = Buffer.concat(chunks).toString('utf8'); const ct = String(req.headers['content-type'] || ''); if (/json/.test(ct)) { try { resolve(JSON.parse(raw || '{}')); } catch { resolve(null); } } else if (/x-www-form-urlencoded/.test(ct)) resolve(Object.fromEntries(new URLSearchParams(raw))); else { try { resolve(JSON.parse(raw)); } catch { resolve(Object.fromEntries(new URLSearchParams(raw))); } } }); req.on('error', () => resolve(null)); }); }
const EMBED_FRAMES = 'https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://open.spotify.com https://w.soundcloud.com https://www.google.com https://maps.google.com https://codepen.io https://www.figma.com https://docs.google.com';
/* CSP por hash: cada <script> inline (sin src, ejecutable) entra en script-src como 'sha256-…'. Así el HTML no cambia por
 * petición (nada de nonces), la caché y los 304 son correctos y una recarga nunca deja los scripts bloqueados. */
function inlineHashes(body) { const src = Buffer.isBuffer(body) ? body.toString('utf8') : String(body == null ? '' : body); const out = []; const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi; let m; while ((m = re.exec(src))) { const at = m[1] || ''; if (/\ssrc\s*=/i.test(at)) continue; if (/type\s*=\s*["']?(application\/(ld\+)?json|text\/(template|plain))/i.test(at)) continue; out.push(" 'sha256-" + crypto.createHash('sha256').update(m[2], 'utf8').digest('base64') + "'"); } return out.join(''); }
function send(req, res, code, type, body, { cache = 'no-store', etag = true, extra = null, nonce = '', ancestors = '', etagSource = null } = {}) {
  if (res.headersSent) return; res.statusCode = code; res.setHeader('Content-Type', type); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); res.setHeader('Cache-Control', cache); res.setHeader('Vary', 'Accept-Encoding'); res.setHeader('X-Bytgon-Blog', String(R.RENDER_VERSION));
  if (/text\/html/.test(type)) { res.setHeader('Content-Security-Policy', `default-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; img-src 'self' data: https: blob:; media-src 'self' https: data: blob:; font-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self'${inlineHashes(body)}; connect-src 'self' https:; frame-src ${EMBED_FRAMES}; frame-ancestors 'self'${ancestors ? ' ' + ancestors : ''}`); res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()'); }
  if (extra) for (const [k, v] of Object.entries(extra)) res.setHeader(k, v);
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body == null ? '' : body), 'utf8');
  if (etag && code === 200) { const tag = '"' + crypto.createHash('sha1').update(etagSource != null ? String(etagSource) : buf).digest('base64url').slice(0, 20) + '"'; res.setHeader('ETag', tag); if (String(req.headers['if-none-match'] || '') === tag) { res.statusCode = 304; return res.end(); } }
  const ae = String(req.headers['accept-encoding'] || ''); if (/\bgzip\b/.test(ae) && buf.length > 1024 && /^(text\/|application\/(json|xml|rss|atom|feed|javascript|manifest))/.test(type)) { buf = zlib.gzipSync(buf, { level: 5 }); res.setHeader('Content-Encoding', 'gzip'); }
  res.setHeader('Content-Length', buf.length); if (req.method === 'HEAD') return res.end(); res.end(buf);
}
const json = (req, res, code, obj, cache = 'no-store') => send(req, res, code, 'application/json; charset=utf-8', JSON.stringify(obj), { cache, etag: false });
function redirect(res, code, to) { res.statusCode = code; res.setHeader('Location', to); res.setHeader('Cache-Control', code === 301 ? 'public, max-age=3600' : 'no-store'); res.end(); }

/* ───────────────────────── datos del sitio (caché por versión) ───────────────────────── */
const DATA = new Map(); const HTML = new Map(); const ROBOTS = new Map(); const MAX_HTML = 600;
function siteData(site) {
  const c = DATA.get(site.id); if (c && c.v === site.cache_v) return c.data;
  const index = ST.postIndex(site.id); const now = Date.now(); const published = index.filter((e) => e.status === 'published' && (!e.publish_at || Date.parse(e.publish_at) <= now || e.published_at)).sort((a, b) => (b.sticky ? 1 : 0) - (a.sticky ? 1 : 0) || Date.parse(b.published_at || 0) - Date.parse(a.published_at || 0));
  const taxonomy = ST.taxonomy(site.id); const counts = { cat: {}, tag: {}, author: {}, series: {} }; for (const e of published) { if (e.category) { counts.cat[e.category] = (counts.cat[e.category] || 0) + 1; const c2 = taxonomy.categories.find((x) => x.id === e.category); if (c2 && c2.parent) counts.cat[c2.parent] = (counts.cat[c2.parent] || 0) + 1; } for (const t of e.tags || []) counts.tag[t] = (counts.tag[t] || 0) + 1; if (e.author) counts.author[e.author] = (counts.author[e.author] || 0) + 1; if (e.series) counts.series[e.series] = (counts.series[e.series] || 0) + 1; }
  const data = { index, published, taxonomy, counts, langsWithPosts: U.uniq(published.map((e) => e.lang)), css: R.blogCss(site), authors: Object.fromEntries(taxonomy.authors.map((a) => [a.id, a])), categories: Object.fromEntries(taxonomy.categories.map((a) => [a.id, a])), tags: Object.fromEntries(taxonomy.tags.map((a) => [a.id, a])), series: Object.fromEntries(taxonomy.series.map((a) => [a.id, a])), lastmod: published.length ? published.map((e) => e.modified_at || e.published_at).sort().pop() : null };
  DATA.set(site.id, { v: site.cache_v, data }); if (HTML.size > MAX_HTML) HTML.clear(); return data;
}
function cacheKey(site, parts) { return [site.id, site.cache_v, ...parts].join('|'); }
function cached(site, key, build) { const k = cacheKey(site, key); const c = HTML.get(k); if (c && Date.now() - c.t < 600e3) return c.v; const v = build(); if (HTML.size >= MAX_HTML) HTML.delete(HTML.keys().next().value); HTML.set(k, { t: Date.now(), v }); return v; }

/* ───────────────────────── resolución del blog y de la base ───────────────────────── */
function resolveSite(req, pathname, query) {
  const key = hdr(req, 'x-bytgon-blog-key'); const host = hostOf(req);
  if (key) { const site = ST.siteByKey(key); if (site) { const sub = site.method === 'subdomain' && site.blog_host && host === site.blog_host; const b = sub ? '' : site.settings.base_path; return { site, basePath: b, routeBase: b, mode: sub ? 'subdomain' : 'nginx' }; } }
  const m = /^\/s\/([A-Za-z0-9_-]{8,})(\/|$)/.exec(pathname); if (m) { const site = ST.siteByKey(m[1]); if (site) return { site, basePath: '/api/blog-public/s/' + m[1], routeBase: '/s/' + m[1], mode: 'preview' }; }
  if (query.site) { const site = ST.siteByKey(query.site); if (site) return { site, basePath: '', routeBase: '', mode: 'snippet' }; }
  if (host) { const site = ST.siteByHost(host); if (site) { const sub = site.method === 'subdomain' && site.blog_host === host; const b = sub ? '' : site.settings.base_path; return { site, basePath: b, routeBase: b, mode: sub ? 'subdomain' : 'nginx' }; } }
  return null;
}
function originFor(req, site, mode) { if (mode === 'preview' || mode === 'snippet') return BS.publicOrigin(req) || BS.originOf(req); if (mode === 'subdomain') return 'https://' + site.blog_host; const h = hostOf(req); if (h && (h === site.host || h === 'www.' + site.host || (site.hosts || []).includes(h))) return schemeOf(req) + '://' + h; return String(site.url || '').replace(/\/+$/, ''); }
function blogPathFor(site, mode, origin, basePath) { if (mode === 'nginx') return basePath; if (mode === 'subdomain') return 'https://' + site.blog_host; if (site.blog_host) return 'https://' + site.blog_host; return origin + '/api/blog-public/s/' + site.key; }

/* ───────────────────────── handler ───────────────────────── */
export default async function handler(req, res) {
  try {
    boot(req);
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.statusCode = 405; return res.end(); }
    const raw = fullPath(req); let u; try { u = new URL(raw, 'http://x'); } catch { u = new URL('/', 'http://x'); } let pathname; try { pathname = decodeURIComponent(u.pathname); } catch { pathname = u.pathname; } const query = Object.fromEntries(u.searchParams);
    if (pathname === '/robots.txt') return robots(req, res);
    const rs = resolveSite(req, pathname, query); if (!rs) return json(req, res, 404, { ok: false, error: 'blog no encontrado' });
    const { site, basePath, routeBase, mode } = rs; const origin = originFor(req, site, mode); const st = site.settings;
    let rest = pathname; if (routeBase && rest === routeBase + '/') return redirect(res, 301, basePath + (u.search || '')); if (routeBase) { if (rest === routeBase) rest = '/'; else if (rest.startsWith(routeBase + '/')) rest = rest.slice(routeBase.length); else return notFound(req, res, { site, basePath, origin, mode, lang: st.lang, pathname }); }
    rest = rest.replace(/\/{2,}/g, '/') || '/'; const qs = u.search || '';
    if (rest.length > 1 && rest.endsWith('/') && !/^\/_/.test(rest)) return redirect(res, 301, (basePath || '') + rest.replace(/\/+$/, '') + qs);
    const langs = ST.siteLangs(site); const def = st.lang || 'es'; let lang = def; const lm = /^\/([a-z]{2})(\/|$)/.exec(rest); if (lm && langs.includes(lm[1]) && lm[1] !== def) { lang = lm[1]; rest = rest.slice(3) || '/'; }
    const D = siteData(site); const media = M.resolver(site, { basePath: basePath || '' }); const nonce = crypto.randomBytes(12).toString('base64url'); const ancestors = BS.publicOrigin(req) || '';
    const ctx = () => R.makeContext({ site, origin, basePath: basePath || '', lang, media, taxonomy: D.taxonomy, counts: D.counts, latest: D.published.filter((e) => e.lang === lang).slice(0, 6), langsWithPosts: D.langsWithPosts, nonce, css: D.css, ogDefault: origin + (basePath || '') + '/_og/site.png' });
    const html = (code, body, cache = 'public, max-age=60, stale-while-revalidate=600') => send(req, res, code, 'text/html; charset=utf-8', body, { cache, ancestors });
    const pub = (l = lang) => D.published.filter((e) => e.lang === l);
    const pageOf = (s) => Math.max(1, Number(s) || 1);
    const pathFor = (p) => R.pathFor(site, p, basePath || '');
    const feedCtx = () => ({ origin, basePath: basePath || '', posts: pub().map((e) => ST.getPost(site.id, e.id)).filter(Boolean), pathFor, authors: D.authors, categories: D.categories, media, lang, taxonomy: D.taxonomy, langs, getPost: (id) => ST.getPost(site.id, id) });
    let m;
    /* ── utilidades internas ── */
    if (rest === '/_v') return json(req, res, 200, { ok: true, version: R.RENDER_VERSION, key: site.key, host: site.host, base: basePath, mode, lang: def, langs, posts: D.published.length, cache_v: site.cache_v }, 'no-store');
    if (rest === '/_nav.js') return navScript(req, res, { site, origin, basePath, mode, query });
    if (rest === '/_s') { const q = S(query.q, 80); const rows = q.length >= 2 ? ST.searchPosts(site.id, q, { lang, limit: 8 }) : []; if (q.length >= 3) ST.logSearch(site.id, q, rows.length); return json(req, res, 200, { ok: true, q, rows: rows.map((e) => ({ title: e.title, url: pathFor(e), snippet: e.snippet, excerpt: e.excerpt })) }, 'no-store'); }
    if (rest === '/_sub' && req.method === 'POST') return subscribe(req, res, { site, origin, basePath, lang, ctx, html });
    if (rest === '/_sub/confirm' || rest === '/_sub/bye') { const T = I18N.t(lang); const sub = rest.endsWith('confirm') ? ST.confirmSubscriber(site.id, query.t) : ST.unsubscribe(site.id, query.t); return html(sub ? 200 : 404, R.renderNotice(ctx(), { title: sub ? (rest.endsWith('confirm') ? T('subscribe_done') : T('unsubscribed')) : T('not_found'), text: sub ? '' : T('not_found_text'), canonical: origin + basePath + rest }), 'no-store'); }
    if (rest === '/_learn' && req.method === 'POST') { const body = await readBody(req, 512 * 1024); if (!body) return json(req, res, 400, { ok: false, error: 'JSON no válido' }); const tk = SK.readLearnTicket(body.ticket); if (!tk || tk.site !== site.id) return json(req, res, 403, { ok: false, error: 'ticket no válido o caducado' }); const learned = SK.normLearned(body); ST.updateSite(site.id, { settings: { skin: { learned, learned_at: learned.at } } }); DATA.delete(site.id); return json(req, res, 200, { ok: true, nav_links: learned.nav_links.length, tokens: Object.keys(learned.tokens).length }); }
    if ((m = /^\/_m\/([A-Za-z0-9._-]+)$/.exec(rest))) return serveFile(req, res, M.fileFor(site.id, m[1]));
    if ((m = /^\/_og\/p\/([A-Za-z0-9_-]+)\.png$/.exec(rest))) { const post = ST.getPost(site.id, m[1]); if (!post) return json(req, res, 404, { ok: false }); const f = await ogFor(site, post); return serveFile(req, res, f ? M.ogFileFor(site.id, f.file) : null, { cache: 'public, max-age=86400' }); }
    if (rest === '/_og/site.png') { const nc = SK.navColors(site); const f = await M.socialImage(site.id, { title: st.title || site.name, site_name: site.host, brand: nc.bg, ink: nc.ink, kicker: st.tagline || st.nav.label, lang: def }); return serveFile(req, res, f ? M.ogFileFor(site.id, f.file) : null, { cache: 'public, max-age=86400' }); }
    if ((m = /^\/_og\/([a-f0-9]{16,40}\.(?:png|jpg))$/.exec(rest))) return serveFile(req, res, M.ogFileFor(site.id, m[1]));
    if ((m = /^\/_p\/([A-Za-z0-9_.-]+)$/.exec(rest))) { const tk = BS.readTicket(m[1], 'bl-preview'); if (!tk || tk.site !== site.id) return html(403, R.renderNotice(ctx(), { title: 'Vista previa caducada', text: 'Vuelve a abrir la vista previa desde el panel.', canonical: origin + basePath + rest }), 'no-store'); const post = ST.getPost(site.id, tk.post); if (!post) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); lang = post.lang || lang; return html(200, renderPostPage(ctx(), { site, post, D, origin, basePath, lang, media, preview: true }), 'no-store'); }
    if (/^\/_/.test(rest)) return json(req, res, 404, { ok: false, error: 'ruta interna desconocida' });
    if (req.method === 'POST') { res.statusCode = 405; return res.end(); }
    /* ── feeds y archivos para máquinas ── */
    if (rest === '/sitemap.xml') { if (!st.feeds || st.feeds.sitemap === false) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); return send(req, res, 200, 'application/xml; charset=utf-8', cached(site, ['smi', basePath], () => F.sitemapIndex(site, { origin, basePath: basePath || '', lastmod: D.lastmod, images: true, news: !!(st.feeds && st.feeds.news) })), { cache: 'public, max-age=300' }); }
    if (rest === '/sitemap-posts.xml') return send(req, res, 200, 'application/xml; charset=utf-8', cached(site, ['smp', basePath], () => F.sitemapPosts(site, { origin, basePath: basePath || '', posts: D.published, taxonomy: D.taxonomy, langs })), { cache: 'public, max-age=300' });
    if (rest === '/sitemap-images.xml') return send(req, res, 200, 'application/xml; charset=utf-8', cached(site, ['smim', basePath], () => F.sitemapImages(site, { origin, basePath: basePath || '', posts: D.published.map((e) => ST.getPost(site.id, e.id)).filter(Boolean), media, pathFor })), { cache: 'public, max-age=300' });
    if (rest === '/sitemap-news.xml') return send(req, res, 200, 'application/xml; charset=utf-8', cached(site, ['smn', basePath, new Date().toISOString().slice(0, 13)], () => F.sitemapNews(site, { origin, basePath: basePath || '', posts: D.published, pathFor })), { cache: 'public, max-age=300' });
    if (rest === '/rss.xml' && st.feeds.rss) return send(req, res, 200, 'application/rss+xml; charset=utf-8', cached(site, ['rss', basePath, lang], () => F.rss(site, feedCtx())), { cache: 'public, max-age=300' });
    if (rest === '/atom.xml' && st.feeds.atom) return send(req, res, 200, 'application/atom+xml; charset=utf-8', cached(site, ['atom', basePath, lang], () => F.atom(site, feedCtx())), { cache: 'public, max-age=300' });
    if (rest === '/feed.json' && st.feeds.json) return send(req, res, 200, 'application/feed+json; charset=utf-8', cached(site, ['jf', basePath, lang], () => F.jsonFeed(site, feedCtx())), { cache: 'public, max-age=300' });
    if (rest === '/llms.txt' && st.feeds.llms) return send(req, res, 200, 'text/plain; charset=utf-8', cached(site, ['llms', basePath, lang], () => F.llmsTxt(site, { ...feedCtx(), posts: pub() })), { cache: 'public, max-age=600' });
    if (rest === '/llms-full.txt' && st.feeds.llms) return send(req, res, 200, 'text/plain; charset=utf-8', cached(site, ['llmsf', basePath, lang], () => F.llmsFull(site, { ...feedCtx(), posts: pub() })), { cache: 'public, max-age=600' });
    /* ── páginas ── */
    if (rest === '/' || (m = /^\/pagina\/(\d+)$/.exec(rest))) { const page = m ? pageOf(m[1]) : 1; if (m && page === 1) return redirect(res, 301, ((basePath || '') + (lang !== def ? '/' + lang : '')) || '/'); const all = pub(); const pp = st.per_page; const pages = Math.max(1, Math.ceil(all.length / pp)); if (page > pages && all.length) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); const rel = (basePath || '') + (lang !== def ? '/' + lang : '') + (page > 1 ? '/pagina/' + page : ''); const canonical = origin + (rel || '/'); return html(200, cached(site, ['idx', basePath, lang, page], () => R.renderIndex(ctx(), { posts: all.slice((page - 1) * pp, page * pp), page, pages, total: all.length, kind: 'index', canonical }))); }
    if ((m = /^\/(categoria|etiqueta|autor|tema)\/([a-z0-9-]+)(?:\/pagina\/(\d+))?$/.exec(rest))) {
      const kind = { categoria: 'category', etiqueta: 'tag', autor: 'author', tema: 'series' }[m[1]]; const item = ST.taxBySlug(site.id, kind, m[2]); if (!item) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); const page = pageOf(m[3]); const base = origin + (basePath || '') + '/' + m[1] + '/' + item.slug; const canonical = base + (page > 1 ? '/pagina/' + page : '');
      const C = ctx(); const name = C.taxName(item);
      if (kind === 'series') { const rows = ST.listPosts(site.id, { publicOnly: true, series: item.id, sort: 'series', per_page: 200 }).rows; const pillar = item.pillar ? rows.find((e) => e.id === item.pillar) || D.published.find((e) => e.id === item.pillar) : null; return html(200, cached(site, ['ser', basePath, lang, item.id], () => R.renderSeries(C, { series: item, pillar, posts: rows, canonical }))); }
      const L = ST.listPosts(site.id, { publicOnly: true, [kind]: item.id, lang: kind === 'author' ? null : lang, page, per_page: st.per_page });
      if (kind === 'author') return html(200, cached(site, ['au', basePath, lang, item.id, page], () => R.renderAuthor(C, { author: item, posts: L.rows, page, pages: L.pages, total: L.total, canonical })));
      const T = I18N.t(lang); const description = (item.seo && item.seo.description) || item.description || (kind === 'tag' ? T('tag_desc', { name }) : T('entries_in', { name }));
      return html(200, cached(site, [kind, basePath, lang, item.id, page], () => R.renderIndex(C, { posts: L.rows, page, pages: L.pages, total: L.total, kind, heading: kind === 'category' ? name : '#' + name, description, active: item.id, canonical, item })));
    }
    if ((m = /^\/archivo(?:\/(\d{4})(?:\/(\d{1,2}))?)?$/.exec(rest))) { if (!st.show.archive) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); const C = ctx(); const T = I18N.t(lang); const all = pub(); if (m[1]) { const y = m[1], mo = m[2] ? String(Number(m[2])).padStart(2, '0') : null; const rows = all.filter((e) => (e.published_at || '').startsWith(y + (mo ? '-' + mo : ''))); const label = mo ? new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: st.timezone }).format(new Date(Date.UTC(+y, +mo - 1, 15))) : y; return html(200, R.renderIndex(C, { posts: rows, page: 1, pages: 1, total: rows.length, kind: 'archive', heading: mo ? T('month_archive', { month: label }) : T('year_archive', { year: y }), description: T('posts_count', { n: rows.length }), canonical: origin + (basePath || '') + '/archivo/' + y + (mo ? '/' + mo : '') })); } const groups = []; for (const e of all) { const d = e.published_at || ''; const key = d.slice(0, 7); let g = groups.find((x) => x.key === key); if (!g) { g = { key, year: d.slice(0, 4), month: d.slice(5, 7), label: new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: st.timezone }).format(new Date(d)), posts: [] }; groups.push(g); } g.posts.push(e); } return html(200, cached(site, ['arch', basePath, lang], () => R.renderArchive(C, { groups, canonical: origin + (basePath || '') + '/archivo' }))); }
    if (rest === '/buscar') { const q = S(query.q, 80); const rows = q ? ST.searchPosts(site.id, q, { lang, limit: 40 }) : []; if (q) ST.logSearch(site.id, q, rows.length); return html(200, R.renderSearch(ctx(), { q, rows, canonical: origin + (basePath || '') + (lang !== def ? '/' + lang : '') + '/buscar' }), 'no-store'); }
    if ((m = /^\/([a-z0-9][a-z0-9-]{0,140})(\.md)?$/.exec(rest))) {
      const post = ST.getPostBySlug(site.id, m[1], { lang }); if (!post) { const rd = ST.resolveRedirect(site.id, pathname); if (rd) { if (rd.code === 410) return html(410, R.renderError(ctx(), { code: 410, canonical: origin + pathname, latest: pub().slice(0, 3) }), 'no-store'); return redirect(res, rd.code, rd.to + (qs || '')); } return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); }
      if (m[2]) { if (!st.feeds.markdown) return notFound(req, res, { site, basePath, origin, mode, lang, pathname }); const au = D.authors[post.author]; const cat = D.categories[post.category]; return send(req, res, 200, 'text/markdown; charset=utf-8', cached(site, ['md', basePath, post.id], () => F.postMarkdown(site, post, { origin, basePath: basePath || '', pathFor, author: au, category: cat, tags: (post.tags || []).map((t) => (D.tags[t] || {}).name).filter(Boolean) })), { cache: 'public, max-age=300' }); }
      return html(200, cached(site, ['post', basePath, lang, post.id], () => renderPostPage(ctx(), { site, post, D, origin, basePath, lang, media })));
    }
    return notFound(req, res, { site, basePath, origin, mode, lang, pathname });
  } catch (e) { console.error('[blog-public]', e && e.stack || e); try { res.statusCode = 500; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Error del blog.'); } catch {} }
}
function renderPostPage(C, { site, post, D, origin, basePath, lang, media, preview = false }) {
  const author = D.authors[post.author] || null; const coauthors = (post.coauthors || []).map((a) => D.authors[a]).filter(Boolean); const category = D.categories[post.category] || null; const categoryPath = category ? ST.categoryPath(site.id, category.id) : []; const postTags = (post.tags || []).map((t) => D.tags[t]).filter(Boolean); const series = post.series ? D.series[post.series] || null : null;
  const seriesPosts = series ? ST.listPosts(site.id, { publicOnly: true, series: series.id, sort: 'series', per_page: 100 }).rows : []; const sameLang = D.published.filter((e) => e.lang === post.lang); const i = sameLang.findIndex((e) => e.id === post.id); const prev = i >= 0 && i + 1 < sameLang.length ? sameLang[i + 1] : null; const next = i > 0 ? sameLang[i - 1] : null;
  const related = SEO.relatedPosts(post, D.index, { limit: 3, lang: post.lang }); const translations = ST.translationsOf(site.id, post); const cov = post.cover && post.cover.media ? media(post.cover.media) : null; const ogImage = cov ? origin + (cov.crops && cov.crops['16x9'] ? cov.crops['16x9'] : cov.largest) : origin + (basePath || '') + '/_og/p/' + post.id + '.png';
  return R.renderPost(C, { post, author, coauthors, category, categoryPath, postTags, series, seriesPosts, related, prev, next, translations, ogImage, preview });
}
function notFound(req, res, { site, basePath, origin, mode, lang, pathname }) { const rd = ST.resolveRedirect(site.id, pathname); if (rd) { if (rd.code === 410) { const D = siteData(site); const C = R.makeContext({ site, origin, basePath: basePath || '', lang, media: M.resolver(site, { basePath: basePath || '' }), taxonomy: D.taxonomy, counts: D.counts, latest: [], langsWithPosts: D.langsWithPosts, nonce: crypto.randomBytes(12).toString('base64url'), css: D.css }); return send(req, res, 410, 'text/html; charset=utf-8', R.renderError(C, { code: 410, canonical: origin + pathname, latest: D.published.slice(0, 3) }), { cache: 'no-store', nonce: C.nonce }); } return redirect(res, rd.code, rd.to); } const D = siteData(site); const nonce = crypto.randomBytes(12).toString('base64url'); const C = R.makeContext({ site, origin, basePath: basePath || '', lang, media: M.resolver(site, { basePath: basePath || '' }), taxonomy: D.taxonomy, counts: D.counts, latest: [], langsWithPosts: D.langsWithPosts, nonce, css: D.css }); return send(req, res, 404, 'text/html; charset=utf-8', R.renderError(C, { code: 404, canonical: origin + pathname, latest: D.published.filter((e) => e.lang === lang).slice(0, 3) }), { cache: 'no-store', nonce }); }
async function ogFor(site, post) { const nc = SK.navColors(site); const cover = post.cover && post.cover.media ? M.largestFile(site.id, post.cover.media) : null; const cat = post.category ? ST.taxById(site.id, 'category', post.category) : null; return M.socialImage(site.id, { title: post.title, site_name: site.host, brand: nc.bg, ink: nc.ink, cover, kicker: cat ? cat.name : site.settings.nav.label, lang: post.lang }); }
function serveFile(req, res, f, { cache = 'public, max-age=31536000, immutable' } = {}) {
  if (!f) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain'); return res.end('not found'); }
  res.setHeader('Content-Type', f.mime); res.setHeader('Cache-Control', cache); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Access-Control-Allow-Origin', '*');
  const size = f.size; const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (range && /^(video|audio)\//.test(f.mime)) { let start = range[1] ? Number(range[1]) : 0; let end = range[2] ? Number(range[2]) : size - 1; if (start >= size || end >= size || start > end) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${size}`); return res.end(); } end = Math.min(end, start + 4 * 1024 * 1024 - 1); res.statusCode = 206; res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`); res.setHeader('Content-Length', end - start + 1); if (req.method === 'HEAD') return res.end(); return fs.createReadStream(f.path, { start, end }).pipe(res); }
  res.statusCode = 200; res.setHeader('Content-Length', size); if (req.method === 'HEAD') return res.end(); fs.createReadStream(f.path).pipe(res);
}
let NAV_SRC = ''; function navScript(req, res, { site, origin, basePath, mode, query }) {
  if (!NAV_SRC || process.env.BYTGON_BLOG_DEV === '1') { try { NAV_SRC = fs.readFileSync(path.join(ROOT(), 'assets', 'bytgon-blog-nav.js'), 'utf8'); } catch { NAV_SRC = ''; } }
  const st = site.settings; const nc = SK.navColors(site); const cfg = { path: blogPathFor(site, mode, origin, basePath), label: st.nav.label || 'Blog', color: st.nav.color || '', ink: st.nav.ink || '', auto: st.nav.auto_color !== false, icon: st.nav.icon || 'blog', mobile: st.nav.mobile !== false, key: site.key, sub: st.tagline || '', v: BS.NAV_VERSION, brand: nc.bg };
  if (st.nav.enabled === false) return send(req, res, 200, 'application/javascript; charset=utf-8', '/* Bytgon Blog: boton desactivado */', { cache: 'public, max-age=300' });
  return send(req, res, 200, 'application/javascript; charset=utf-8', 'window.__BLNAV=' + JSON.stringify(cfg) + ';\n' + NAV_SRC, { cache: 'public, max-age=1800' });
}
const SUB_RATE = new Map();
async function subscribe(req, res, { site, origin, basePath, lang, ctx, html }) {
  const body = (await readBody(req, 64 * 1024)) || {}; const wantsJson = /json/.test(String(req.headers.accept || '')) || /json/.test(String(req.headers['content-type'] || '')); const T = I18N.t(body.lang || lang); const st = site.settings;
  const reply = (ok, message, code = 200) => wantsJson ? json(req, res, code, { ok, message }) : html(code, R.renderNotice(ctx(), { title: ok ? T('subscribe') : T('subscribe_error'), text: message, canonical: origin + (basePath || '') }), 'no-store');
  if (!st.newsletter || !st.newsletter.enabled) return reply(false, T('subscribe_error'), 404);
  if (body.website) return reply(true, T('subscribe_check')); /* honeypot: fingimos éxito */
  const ip = ipOf(req); const now = Date.now(); const r = SUB_RATE.get(ip) || { n: 0, t0: now }; if (now - r.t0 > 3600e3) { r.n = 0; r.t0 = now; } r.n++; SUB_RATE.set(ip, r); if (SUB_RATE.size > 5000) SUB_RATE.clear(); if (r.n > 12) return reply(false, T('subscribe_error'), 429);
  const add = ST.addSubscriber(site.id, body.email, { lang: body.lang || lang, source: 'blog' }); if (!add.ok) return reply(false, T('subscribe_error'), 400);
  if (add.already) return reply(true, T('subscribe_done'));
  let canMail = false; try { const MM = await import('../lib/mailer.js'); canMail = !!(MM.mailerReady && MM.mailerReady()); } catch {}
  if (!canMail) { ST.confirmSubscriber(site.id, add.sub.token); return reply(true, T('subscribe_done')); }
  const sent = await N.sendConfirm(site, add.sub, { origin, basePath: basePath || '' }); if (!sent.ok) { /* nunca dejamos al lector sin respuesta: confirmamos directo y avisamos en la actividad */ ST.confirmSubscriber(site.id, add.sub.token); try { ST.logActivity(site.id, { kind: 'newsletter', level: 'warn', title: 'Alta confirmada sin correo de confirmación', text: 'El correo no pudo enviarse: ' + (sent.error || 'error') }); } catch {} return reply(true, T('subscribe_done')); }
  return reply(true, T('subscribe_check'));
}
async function robots(req, res) {
  const key = hdr(req, 'x-bytgon-blog-key'); const site = key ? ST.siteByKey(key) : ST.siteByHost(hostOf(req)); if (!site) return send(req, res, 200, 'text/plain; charset=utf-8', 'User-agent: *\nAllow: /\n', { cache: 'public, max-age=300' });
  const hh = hostOf(req); const origin = hh && site.blog_host && hh === site.blog_host ? 'https://' + site.blog_host : hh && (hh === site.host || hh === 'www.' + site.host || (site.hosts || []).includes(hh)) ? schemeOf(req) + '://' + hh : (String(site.url || '').replace(/\/+$/, '') || schemeOf(req) + '://' + site.host); const basePath = site.settings.base_path; const up = hdr(req, 'x-bytgon-upstream'); const ck = site.id + '|' + up; const c = ROBOTS.get(ck); let upstream = c && Date.now() - c.t < 600e3 ? c.v : null;
  if (upstream == null) { upstream = ''; try { if (up.startsWith('root:')) { const f = path.join(up.slice(5), 'robots.txt'); if (fs.existsSync(f)) upstream = fs.readFileSync(f, 'utf8').slice(0, 64 * 1024); } else if (/^https?:\/\//.test(up)) { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 4000); try { const r = await fetch(up.replace(/\/+$/, '') + '/robots.txt', { signal: ctl.signal, headers: { host: site.host, 'user-agent': 'BytgonBlog/2.0 (robots merge)' } }); if (r.ok && /text/.test(r.headers.get('content-type') || 'text')) upstream = (await r.text()).slice(0, 64 * 1024); } finally { clearTimeout(t); } } } catch {} if (/<html|<!doctype/i.test(upstream)) upstream = ''; ROBOTS.set(ck, { t: Date.now(), v: upstream }); }
  return send(req, res, 200, 'text/plain; charset=utf-8', F.robotsMerged(site, upstream, { origin, basePath }), { cache: 'public, max-age=300' });
}
export function _clearCaches() { DATA.clear(); HTML.clear(); ROBOTS.clear(); }
