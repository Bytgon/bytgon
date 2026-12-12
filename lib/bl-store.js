// lib/bl-store.js — Bytgon Blog 2 · v196 · ALMACÉN en data/blog/: webs (blogs), artículos por bloques con revisiones,
// slugs únicos con redirección 301 automática, estados (borrador · revisión · programado · publicado · archivado),
// taxonomías (categorías con jerarquía, etiquetas, autores, series), redirecciones, suscriptores del boletín,
// búsquedas internas, ideas y calendario, salud, registro de IndexNow. Escritura atómica. Sin dependencias.
// Compatible con el sites.json del v192 (lo importa y lo migra la primera vez).
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import U, { S, num, readJson, writeJson, nowIso, slugify, seoSlug, stripTags, wordCount, readingTime, excerptOf, uid, hostOf } from './bl-util.js';
import { writeJsonGz, readJsonGz } from './an-util.js';
import B from './bl-blocks.js';
import I18N from './bl-i18n.js';

export const VERSION = 2;
const ROOT = () => process.env.BYTGON_PROJECT_ROOT || process.cwd();
export const BASE = () => path.join(ROOT(), 'data', 'blog');
const SITES_FILE = () => path.join(BASE(), 'sites.json');
export const siteDir = (id) => path.join(BASE(), 'sites', String(id).replace(/[^A-Za-z0-9_-]/g, ''));
const postsDir = (id) => path.join(siteDir(id), 'posts');
const postFile = (id, pid) => path.join(postsDir(id), String(pid).replace(/[^A-Za-z0-9_-]/g, '') + '.json');
const revDir = (id, pid) => path.join(siteDir(id), 'revisions', String(pid).replace(/[^A-Za-z0-9_-]/g, ''));
const f = (id, name) => path.join(siteDir(id), name);
export const LIMITS = { sites: 200, posts: 20000, revisions: 40, title: 220, slug: 120, excerpt: 500, tags_per_post: 25, redirects: 5000, subscribers: 100000, ideas: 2000, search_terms: 3000 };
export const STATUSES = ['draft', 'review', 'scheduled', 'published', 'archived'];
export const POST_TYPES = ['article', 'news', 'pillar', 'page'];

/* ───────────────────────── ajustes por defecto ───────────────────────── */
export const DEFAULT_SETTINGS = () => ({
  title: '', tagline: '', description: '', lang: 'es', langs: ['es'], timezone: 'Europe/Madrid', base_path: '/blog', per_page: 12,
  nav: { label: 'Blog', color: '', ink: '', auto_color: true, icon: 'blog', mobile: true, enabled: true },
  skin: { mode: 'tokens', theme: 'auto', tokens: {}, dark: {}, nav_links: [], footer_links: [], brand: { name: '', logo: '', href: '/' }, theme_attr: '', theme_key: '', header_html: '', footer_html: '', custom_css: '', learned_at: null, fetched_at: null, source: '' },
  organization: { name: '', legal_name: '', logo: '', url: '', sameAs: [], email: '' },
  default_author: '', default_category: '',
  show: { categories: true, tags: true, authors: true, search: true, toc: true, related: true, reading_time: true, share: true, newsletter: false, breadcrumbs: true, dates: true, progress: true, archive: true, series: true, credit: true, featured: true, markdown_link: true, preferred_source: false, theme_toggle: true },
  ai_policy: 'search', content_signal: true, robots_merge: true, robots_extra: '',
  indexnow: { enabled: true, key: '' },
  feeds: { rss: true, atom: true, json: true, llms: true, markdown: true, news: false },
  newsletter: { enabled: false, from_name: '', weekly: true, weekday: 1, hour: 9, last_sent_at: null },
  analytics_site: '', notify: { email: '', telegram: false, on_publish: true, on_schedule: true, on_stale: true },
  ai: { model: 'auto', tone: 'cercano, claro y experto', audience: '', images: false, cost_ack: false, language_style: '' },
  seo: { title_suffix: '', news_mode: false, schema_type: 'BlogPosting', noindex_tags: false, noindex_authors: false, noindex_archive: true, noindex_search: true, stale_days: 180 },
  deleted_redirect: 'gone', // gone (410) | index (301 al índice) | category
});
export function migrateSettings(st) {
  const d = DEFAULT_SETTINGS(); const s = { ...d, ...(st || {}) };
  for (const k of ['nav', 'skin', 'organization', 'show', 'indexnow', 'feeds', 'newsletter', 'notify', 'ai', 'seo']) s[k] = { ...d[k], ...(st && st[k] && typeof st[k] === 'object' ? st[k] : {}) };
  s.skin.brand = { ...d.skin.brand, ...((st && st.skin && st.skin.brand) || {}) };
  if (st && st.nav_label && !st.nav) s.nav.label = S(st.nav_label, 40); if (st && st.nav_color && !st.nav) s.nav.color = S(st.nav_color, 40); if (st && st.nav_auto_color === false && !st.nav) s.nav.auto_color = false;
  if (st && st.ai_search === false && !st.feeds) s.feeds.llms = false; if (st && st.llms_txt === false) s.feeds.llms = false; if (st && st.rss === false) s.feeds.rss = false;
  s.lang = I18N.normLang(s.lang); s.langs = U.uniq([s.lang, ...U.arr(s.langs, 12).map(I18N.normLang)]);
  s.base_path = '/' + String(s.base_path || '/blog').replace(/^\/+|\/+$/g, '').replace(/[^A-Za-z0-9_/-]/g, '').slice(0, 40) || '/blog'; if (s.base_path === '/') s.base_path = '/blog';
  s.per_page = U.clamp(num(s.per_page, 12), 3, 60);
  if (!['search', 'all', 'none'].includes(s.ai_policy)) s.ai_policy = 'search';
  s.nav.label = S(s.nav.label, 40) || 'Blog'; s.nav.color = U.isValidColor(s.nav.color) ? s.nav.color : ''; s.nav.ink = U.isValidColor(s.nav.ink) ? s.nav.ink : '';
  if (!['tokens', 'real'].includes(s.skin.mode)) s.skin.mode = 'tokens'; if (!['auto', 'light', 'dark'].includes(s.skin.theme)) s.skin.theme = 'auto';
  s.skin.nav_links = U.arr(s.skin.nav_links, 20).map((l) => ({ label: S(l && l.label, 60), href: S(l && l.href, 400) })).filter((l) => l.label && l.href);
  s.skin.footer_links = U.arr(s.skin.footer_links, 40).map((l) => ({ label: S(l && l.label, 60), href: S(l && l.href, 400) })).filter((l) => l.label && l.href);
  s.skin.custom_css = String(s.skin.custom_css || '').slice(0, 20000); s.skin.header_html = String(s.skin.header_html || '').slice(0, 60000); s.skin.footer_html = String(s.skin.footer_html || '').slice(0, 60000);
  s.organization.sameAs = U.arr(s.organization.sameAs, 20).map((x) => S(x, 300)).filter((x) => /^https?:\/\//.test(x));
  if (!s.indexnow.key || !/^[A-Za-z0-9-]{8,128}$/.test(s.indexnow.key)) s.indexnow.key = crypto.randomBytes(16).toString('hex');
  s.newsletter.weekday = U.clamp(num(s.newsletter.weekday, 1), 0, 6); s.newsletter.hour = U.clamp(num(s.newsletter.hour, 9), 0, 23);
  if (!['gone', 'index', 'category'].includes(s.deleted_redirect)) s.deleted_redirect = 'gone';
  if (!['BlogPosting', 'Article', 'NewsArticle'].includes(s.seo.schema_type)) s.seo.schema_type = 'BlogPosting'; s.seo.stale_days = U.clamp(num(s.seo.stale_days, 180), 14, 1460);
  s.robots_extra = String(s.robots_extra || '').slice(0, 4000);
  return s;
}

/* ───────────────────────── webs ───────────────────────── */
let SITES = null;
export function sites() {
  if (SITES) return SITES.sites;
  let raw = readJson(SITES_FILE(), null);
  if (Array.isArray(raw)) { /* v192: lista plana con settings antiguos */ raw = { v: 1, sites: raw.map(migrateV1Site) }; SITES = raw; saveSites(); }
  else if (!raw || !Array.isArray(raw.sites)) raw = { v: VERSION, sites: [] };
  SITES = raw; for (const s of SITES.sites) { s.settings = migrateSettings(s.settings); s.status = s.status || {}; s.counts = s.counts || { posts: 0, published: 0, drafts: 0, scheduled: 0 }; }
  return SITES.sites;
}
function migrateV1Site(o) { const st = o.settings || {}; return { id: String(o.id || uid('b')), key: /^[A-Za-z0-9_-]{8,}$/.test(String(o.key || '')) ? o.key : crypto.randomBytes(9).toString('base64url'), name: S(o.name, 80), url: S(o.url, 300), host: S(o.host, 200) || hostOf(o.url), created_at: o.created_at || nowIso(), method: S(st.method || o.method, 20) || 'nginx', vhost: S(st.vhost || o.vhost, 300), root: S(st.root || o.root, 400), proxy: '', origin: S(st.origin || o.origin, 200), status: { installed_at: st.installed_at || null, verified_at: null, verified: st.verified == null ? null : !!st.verified, version: null }, settings: migrateSettings({ title: st.title, tagline: st.tagline, description: st.description, lang: st.lang, timezone: st.timezone, base_path: st.base_path, per_page: st.per_page, nav: { label: st.nav_label, color: st.nav_color, auto_color: st.nav_auto_color }, organization: st.organization, default_author: st.default_author, analytics_site: st.analytics_site, feeds: { llms: st.llms_txt !== false && st.ai_search !== false, rss: st.rss !== false } }), counts: { posts: 0, published: 0, drafts: 0, scheduled: 0 }, migrated_from: 'v192' }; }
export function saveSites() { writeJson(SITES_FILE(), { v: VERSION, updated_at: nowIso(), sites: sites() }); }
export const siteById = (id) => sites().find((s) => s.id === String(id || '')) || null;
export const siteByKey = (key) => sites().find((s) => s.key === String(key || '')) || null;
/** por Host: exacto, www., alias (settings.hosts) o subdominio blog. */
export function siteByHost(host) { const h = String(host || '').toLowerCase().replace(/:\d+$/, '').replace(/^www\./, ''); if (!h) return null; return sites().find((s) => s.host === h) || sites().find((s) => (s.hosts || []).includes(h)) || sites().find((s) => s.method === 'subdomain' && s.blog_host === h) || null; }
export function createSite({ name = '', url = '', origin = '', method = 'nginx', root = '', vhost = '', proxy = '', settings = null } = {}) {
  const list = sites(); if (list.length >= LIMITS.sites) throw new Error('Máximo ' + LIMITS.sites + ' blogs.');
  const host = hostOf(url); if (!host) throw new Error('Pon la URL de la web (por ejemplo https://miweb.com).');
  if (list.some((s) => s.host === host)) throw new Error('Esa web ya tiene blog: ' + host);
  const st = migrateSettings(settings || {}); if (!st.title) st.title = (S(name, 80) || host) + ' · Blog';
  const site = { id: uid('b'), key: crypto.randomBytes(9).toString('base64url'), name: S(name, 80) || host, url: /^https?:\/\//i.test(url) ? S(url, 300).replace(/\/+$/, '') : 'https://' + host, host, hosts: [], created_at: nowIso(), updated_at: nowIso(), method: ['nginx', 'files', 'snippet', 'subdomain'].includes(method) ? method : 'nginx', root: S(root, 400), vhost: S(vhost, 300), proxy: S(proxy, 200), origin: S(origin, 200), blog_host: '', status: { installed_at: null, verified_at: null, verified: null, version: null, nav_seen_at: null, last_publish_at: null, last_indexnow_at: null }, settings: st, counts: { posts: 0, published: 0, drafts: 0, scheduled: 0 }, cache_v: 1 };
  list.push(site); saveSites(); fs.mkdirSync(postsDir(site.id), { recursive: true }); ensureTaxonomy(site.id); return site;
}
export function updateSite(id, patch = {}) {
  const s = siteById(id); if (!s) throw new Error('Blog no encontrado.');
  for (const k of ['name', 'url', 'origin', 'method', 'root', 'vhost', 'proxy', 'blog_host']) if (patch[k] !== undefined) s[k] = S(patch[k], k === 'root' ? 400 : 300);
  if (patch.url) { s.url = s.url.replace(/\/+$/, ''); const h = hostOf(s.url); if (h) s.host = h; }
  if (Array.isArray(patch.hosts)) s.hosts = patch.hosts.map((x) => S(x, 200).toLowerCase()).filter(Boolean).slice(0, 10);
  if (patch.settings && typeof patch.settings === 'object') { const prevBase = s.settings.base_path; const merged = { ...s.settings }; for (const [k, v] of Object.entries(patch.settings)) merged[k] = v && typeof v === 'object' && !Array.isArray(v) && s.settings[k] && typeof s.settings[k] === 'object' && !Array.isArray(s.settings[k]) ? { ...s.settings[k], ...v } : v; s.settings = migrateSettings(merged); if (s.settings.base_path !== prevBase) s.rerender_needed = true; }
  if (patch.status && typeof patch.status === 'object') s.status = { ...(s.status || {}), ...patch.status };
  s.updated_at = nowIso(); s.cache_v = (s.cache_v || 1) + 1; saveSites(); return s;
}
export function deleteSite(id) { const list = sites(); const i = list.findIndex((s) => s.id === String(id)); if (i < 0) return false; list.splice(i, 1); saveSites(); try { fs.rmSync(siteDir(String(id)), { recursive: true, force: true }); } catch {} INDEX.delete(String(id)); TAX.delete(String(id)); return true; }
export function bumpCache(id) { const s = siteById(id); if (s) { s.cache_v = (s.cache_v || 1) + 1; saveSites(); } }
export function publicSite(s) { if (!s) return null; return { ...s, blog_url: blogUrl(s) }; }
export const blogUrl = (s) => String(s.url || '').replace(/\/+$/, '') + (s.settings.base_path || '/blog');
export function siteLangs(s) { return s.settings.langs && s.settings.langs.length ? s.settings.langs : [s.settings.lang || 'es']; }

/* ───────────────────────── taxonomía ───────────────────────── */
const TAX = new Map();
function ensureTaxonomy(id) { const file = f(id, 'taxonomy.json'); let t = readJson(file, null); if (!t) { t = { categories: [], tags: [], authors: [], series: [] }; writeJson(file, t); } for (const k of ['categories', 'tags', 'authors', 'series']) if (!Array.isArray(t[k])) t[k] = []; TAX.set(id, t); return t; }
export function taxonomy(id) { if (TAX.has(id)) return TAX.get(id); return ensureTaxonomy(id); }
function saveTax(id) { writeJson(f(id, 'taxonomy.json'), taxonomy(id)); bumpCache(id); }
const KINDS = { category: 'categories', tag: 'tags', author: 'authors', series: 'series' };
function uniqueSlug(list, want, exceptId) { let base = slugify(want, { max: 80 }) || 'item'; let slug = base, k = 2; while (list.some((x) => x.slug === slug && x.id !== exceptId)) slug = base + '-' + k++; return slug; }
export function upsertTax(id, kind, item = {}) {
  const key = KINDS[kind]; if (!key) throw new Error('Tipo de taxonomía desconocido: ' + kind); const t = taxonomy(id); const list = t[key];
  const existing = item.id ? list.find((x) => x.id === item.id) : null; const name = S(item.name, 120) || (existing && existing.name) || ''; if (!name) throw new Error('Falta el nombre.');
  const o = existing || { id: uid(kind[0]), created_at: nowIso() }; o.name = name; o.slug = uniqueSlug(list, item.slug || name, o.id); o.description = S(item.description, 600); o.updated_at = nowIso();
  if (item.i18n && typeof item.i18n === 'object') o.i18n = Object.fromEntries(Object.entries(item.i18n).slice(0, 12).map(([l, v]) => [I18N.normLang(l), S(v, 120)]).filter(([, v]) => v));
  if (kind === 'category') { o.parent = item.parent && item.parent !== o.id && list.some((x) => x.id === item.parent) ? item.parent : (item.parent === '' ? '' : o.parent || ''); o.color = U.isValidColor(item.color) ? item.color : o.color || ''; o.order = num(item.order, o.order || 0); o.seo = { title: S(item.seo && item.seo.title, 120), description: S(item.seo && item.seo.description, 300) }; }
  if (kind === 'author') { o.role = S(item.role, 120); o.bio = S(item.bio, 2000); o.photo = S(item.photo, 300); o.email = S(item.email, 200); o.url = S(item.url, 300); o.sameAs = U.arr(item.sameAs, 12).map((x) => S(x, 300)).filter((x) => /^https?:\/\//.test(x)); o.credentials = U.arr(item.credentials, 12).map((x) => S(x, 160)).filter(Boolean); o.job_title = S(item.job_title, 120); o.works_for = S(item.works_for, 120); o.lang = item.lang ? I18N.normLang(item.lang) : o.lang || ''; o.knows_about = U.arr(item.knows_about, 20).map((x) => S(x, 80)).filter(Boolean); }
  if (kind === 'series') { o.pillar = S(item.pillar, 64); o.cover = S(item.cover, 64); o.order = num(item.order, o.order || 0); o.seo = { title: S(item.seo && item.seo.title, 120), description: S(item.seo && item.seo.description, 300) }; }
  if (kind === 'tag') { o.seo = { title: S(item.seo && item.seo.title, 120), description: S(item.seo && item.seo.description, 300) }; }
  if (!existing) list.push(o); saveTax(id); return o;
}
export function deleteTax(id, kind, itemId) {
  const key = KINDS[kind]; if (!key) return false; const t = taxonomy(id); const i = t[key].findIndex((x) => x.id === itemId); if (i < 0) return false; t[key].splice(i, 1);
  if (kind === 'category') for (const c of t.categories) if (c.parent === itemId) c.parent = '';
  saveTax(id);
  for (const e of postIndex(id)) { let changed = false; const p = getPost(id, e.id); if (!p) continue; if (kind === 'category' && p.category === itemId) { p.category = ''; changed = true; } if (kind === 'tag' && p.tags.includes(itemId)) { p.tags = p.tags.filter((x) => x !== itemId); changed = true; } if (kind === 'author' && p.author === itemId) { p.author = ''; changed = true; } if (kind === 'author' && p.coauthors.includes(itemId)) { p.coauthors = p.coauthors.filter((x) => x !== itemId); changed = true; } if (kind === 'series' && p.series === itemId) { p.series = ''; changed = true; } if (changed) writePost(id, p, { touch: false }); }
  return true;
}
export function reorderTax(id, kind, ids) { const key = KINDS[kind]; if (!key) return false; const t = taxonomy(id); const order = new Map(U.arr(ids, 500).map((x, i) => [x, i])); for (const it of t[key]) if (order.has(it.id)) it.order = order.get(it.id); t[key].sort((a, b) => (a.order || 0) - (b.order || 0)); saveTax(id); return true; }
export function taxBySlug(id, kind, slug) { const key = KINDS[kind]; return (taxonomy(id)[key] || []).find((x) => x.slug === slug) || null; }
export function taxById(id, kind, itemId) { const key = KINDS[kind]; return (taxonomy(id)[key] || []).find((x) => x.id === itemId) || null; }
export function taxName(item, lang) { if (!item) return ''; return (item.i18n && item.i18n[lang]) || item.name; }
/** resuelve un nombre/slug/id a un elemento, creándolo si no existe (herramientas del chat e importación) */
export function resolveTax(id, kind, value, { create = true } = {}) { if (!value) return null; const key = KINDS[kind]; const list = taxonomy(id)[key]; const v = String(value).trim(); const hit = list.find((x) => x.id === v) || list.find((x) => x.slug === slugify(v)) || list.find((x) => x.name.toLowerCase() === v.toLowerCase()); if (hit) return hit; if (!create) return null; return upsertTax(id, kind, { name: v }); }
export function categoryPath(id, catId) { const out = []; let cur = taxById(id, 'category', catId); let guard = 0; while (cur && guard++ < 8) { out.unshift(cur); cur = cur.parent ? taxById(id, 'category', cur.parent) : null; } return out; }

/* ───────────────────────── artículos ───────────────────────── */
const INDEX = new Map();
export function postIndex(id) { if (INDEX.has(id)) return INDEX.get(id); const idx = readJson(f(id, 'index.json'), { posts: [] }); const list = Array.isArray(idx.posts) ? idx.posts : []; INDEX.set(id, list); return list; }
function saveIndex(id) { writeJson(f(id, 'index.json'), { v: VERSION, updated_at: nowIso(), posts: postIndex(id) }); recount(id); }
function recount(id) { const s = siteById(id); if (!s) return; const idx = postIndex(id); s.counts = { posts: idx.length, published: idx.filter((e) => e.status === 'published').length, drafts: idx.filter((e) => e.status === 'draft' || e.status === 'review').length, scheduled: idx.filter((e) => e.status === 'scheduled').length }; s.cache_v = (s.cache_v || 1) + 1; saveSites(); }
export function getPost(id, pid) { if (!pid) return null; const p = readJson(postFile(id, pid), null); return p && p.id ? p : null; }
export function getPostBySlug(id, slug, { lang = null, includeDrafts = false } = {}) { const sl = String(slug || '').toLowerCase(); const cands = postIndex(id).filter((e) => e.slug === sl && (includeDrafts || e.status === 'published') && (!lang || e.lang === lang)); const e = cands[0] || (lang ? null : postIndex(id).find((x) => x.slug === sl && (includeDrafts || x.status === 'published'))); return e ? getPost(id, e.id) : null; }
function indexEntry(p) { return { id: p.id, slug: p.slug, title: p.title, status: p.status, type: p.type, lang: p.lang, group: p.group, created_at: p.created_at, updated_at: p.updated_at, published_at: p.published_at, publish_at: p.publish_at, modified_at: p.modified_at, category: p.category, tags: p.tags, author: p.author, series: p.series, series_order: p.series_order, featured: !!p.featured, sticky: !!p.sticky, score: p.seo.score, cover: p.cover && (p.cover.media || p.cover.src) ? { media: p.cover.media || '', src: p.cover.src || '', alt: p.cover.alt || '' } : null, excerpt: p.excerpt, words: p.stats.words, reading: p.stats.reading, focus_keyword: p.seo.focus_keyword, noindex: !!p.seo.noindex, revision: p.revision }; }
function uniquePostSlug(id, want, exceptId, lang) { let base = slugify(want, { max: LIMITS.slug }) || 'articulo'; if (/^(pagina|categoria|etiqueta|autor|tema|archivo|buscar|sitemap|rss|atom|feed|llms|_[a-z]+|es|en|fr|de|sv|pt|it|ca|robots)$/.test(base)) base = base + '-articulo'; let slug = base, k = 2; const idx = postIndex(id); while (idx.some((e) => e.slug === slug && e.id !== exceptId && (e.lang === lang || !lang))) slug = base + '-' + k++; return slug; }
function normSeo(seo = {}, prev = {}) { const s = seo && typeof seo === 'object' ? seo : {}; const o = { ...prev }; const set = (k, v) => { if (v !== undefined) o[k] = v; }; set('focus_keyword', s.focus_keyword !== undefined ? S(s.focus_keyword, 120) : undefined); set('secondary_keywords', s.secondary_keywords !== undefined ? U.arr(s.secondary_keywords, 20).map((x) => S(x, 80)).filter(Boolean) : undefined); set('entities', s.entities !== undefined ? U.arr(s.entities, 30).map((x) => S(x, 80)).filter(Boolean) : undefined); set('questions', s.questions !== undefined ? U.arr(s.questions, 20).map((x) => S(x, 200)).filter(Boolean) : undefined); set('meta_title', s.meta_title !== undefined ? S(s.meta_title, 160) : undefined); set('meta_description', s.meta_description !== undefined ? S(s.meta_description, 320) : undefined); set('canonical', s.canonical !== undefined ? S(s.canonical, 400) : undefined); set('noindex', s.noindex !== undefined ? !!s.noindex : undefined); set('og_image', s.og_image !== undefined ? S(s.og_image, 64) : undefined); set('schema_type', s.schema_type !== undefined && ['BlogPosting', 'Article', 'NewsArticle', 'TechArticle', 'HowTo'].includes(s.schema_type) ? s.schema_type : undefined); set('sources', s.sources !== undefined ? U.arr(s.sources, 30).map((x) => ({ title: S(x && x.title, 200), url: S(x && x.url, 400) })).filter((x) => x.url) : undefined); set('reviewed_at', s.reviewed_at !== undefined ? (s.reviewed_at ? new Date(s.reviewed_at).toISOString() : '') : undefined); set('reviewed_by', s.reviewed_by !== undefined ? S(s.reviewed_by, 64) : undefined); set('intent', s.intent !== undefined && ['informational', 'commercial', 'transactional', 'navigational', ''].includes(s.intent) ? s.intent : undefined); set('score', s.score !== undefined ? (s.score == null ? null : U.clamp(num(s.score, 0), 0, 100)) : undefined); set('report_summary', s.report_summary !== undefined ? (s.report_summary && typeof s.report_summary === 'object' ? s.report_summary : null) : undefined); set('ai_score', s.ai_score !== undefined ? (s.ai_score == null ? null : U.clamp(num(s.ai_score, 0), 0, 100)) : undefined); if (!o.secondary_keywords) o.secondary_keywords = []; if (!o.entities) o.entities = []; if (!o.questions) o.questions = []; if (!o.sources) o.sources = []; if (o.score === undefined) o.score = null; return o; }
/**
 * savePost(siteId, data, opts) — crea o actualiza. data.blocks (preferido) | data.body (HTML) | data.markdown.
 *   Guarda revisión si cambia el contenido; slug único; 301 si el slug de un publicado cambia; estados y fechas coherentes.
 */
export function savePost(id, data = {}, { revision = true, actor = 'panel', render = null } = {}) {
  const site = siteById(id); if (!site) throw new Error('Blog no encontrado.'); const idx = postIndex(id); const prev = data.id ? getPost(id, data.id) : null;
  if (!prev && idx.length >= LIMITS.posts) throw new Error('Límite de artículos alcanzado.');
  const p = prev ? { ...prev } : { id: uid('p'), created_at: nowIso(), revision: 0, status: 'draft', type: 'article', lang: site.settings.lang, group: '', translations: {}, author: site.settings.default_author || '', coauthors: [], category: site.settings.default_category || '', tags: [], series: '', series_order: 0, featured: false, sticky: false, cover: null, blocks: [], body_html: '', text: '', excerpt: '', seo: normSeo({}), stats: { words: 0, reading: 1 }, published_at: null, publish_at: null, modified_at: null, meta: {} };
  if (data.title !== undefined) p.title = S(data.title, LIMITS.title); if (!p.title) p.title = prev ? prev.title : 'Sin título';
  if (data.subtitle !== undefined) p.subtitle = S(data.subtitle, 300);
  if (data.lang !== undefined) p.lang = I18N.normLang(data.lang);
  if (data.type !== undefined && POST_TYPES.includes(data.type)) p.type = data.type;
  if (data.author !== undefined) p.author = S(data.author, 64); if (data.coauthors !== undefined) p.coauthors = U.arr(data.coauthors, 6).map((x) => S(x, 64)).filter(Boolean);
  if (data.category !== undefined) p.category = S(data.category, 64); if (data.tags !== undefined) p.tags = U.uniq(U.arr(data.tags, LIMITS.tags_per_post).map((x) => S(x, 64)).filter(Boolean));
  if (data.series !== undefined) p.series = S(data.series, 64); if (data.series_order !== undefined) p.series_order = num(data.series_order, 0);
  if (data.featured !== undefined) p.featured = !!data.featured; if (data.sticky !== undefined) p.sticky = !!data.sticky;
  if (data.group !== undefined) p.group = S(data.group, 64); if (data.translations !== undefined && data.translations && typeof data.translations === 'object') p.translations = Object.fromEntries(Object.entries(data.translations).slice(0, 12).map(([l, v]) => [I18N.normLang(l), S(v, 64)]).filter(([, v]) => v));
  if (data.cover !== undefined) p.cover = data.cover && typeof data.cover === 'object' && (data.cover.media || data.cover.src) ? { media: S(data.cover.media, 64), src: S(data.cover.src, 500), alt: S(data.cover.alt, 300), caption: S(data.cover.caption, 400), credit: S(data.cover.credit, 200), focal: ['top', 'center', 'bottom'].includes(data.cover.focal) ? data.cover.focal : 'center' } : null;
  if (data.meta && typeof data.meta === 'object') p.meta = { ...(p.meta || {}), ...Object.fromEntries(Object.entries(data.meta).slice(0, 30).map(([k, v]) => [S(k, 40), typeof v === 'string' ? S(v, 2000) : v])) };
  p.seo = normSeo(data.seo, p.seo);
  /* contenido */
  let blocks = null; if (Array.isArray(data.blocks)) blocks = B.normBlocks(data.blocks); else if (data.body !== undefined) blocks = B.fromHtml(data.body); else if (data.markdown !== undefined) blocks = B.fromMarkdown(data.markdown);
  const contentChanged = !!blocks && JSON.stringify(blocks) !== JSON.stringify(p.blocks);
  if (blocks) p.blocks = blocks;
  const r = (render || defaultRender)(site, p); p.body_html = r.html; p.text = r.text; p.toc = r.toc; p.stats = { words: r.stats.words, reading: readingTime(r.text).minutes, ...r.stats }; p.derived = { faq: r.faq, answer: r.answer, keypoints: r.keypoints, data: r.data, images: r.images, videos: r.videos, headings: r.headings };
  if (data.excerpt !== undefined) p.excerpt = S(data.excerpt, LIMITS.excerpt); if (!p.excerpt || (p.excerpt_auto && contentChanged)) { p.excerpt = B.autoExcerpt(p.blocks) || excerptOf(p.text, 160); p.excerpt_auto = true; } if (data.excerpt) p.excerpt_auto = false;
  /* slug (único por idioma) + redirección si cambia estando publicado */
  const wantSlug = data.slug !== undefined && String(data.slug).trim() ? data.slug : (prev ? prev.slug : (data.slug_from_title === false ? p.title : seoSlug(p.title)));
  const newSlug = uniquePostSlug(id, wantSlug, p.id, p.lang);
  if (prev && prev.slug !== newSlug && prev.status === 'published') addRedirect(id, { from: postPath(site, prev), to: postPath(site, { ...p, slug: newSlug }), code: 301, reason: 'slug' });
  p.slug = newSlug;
  /* estado y fechas */
  const now = nowIso(); const wasStatus = p.status;
  if (data.status !== undefined && STATUSES.includes(data.status)) p.status = data.status;
  if (data.publish_at !== undefined) p.publish_at = data.publish_at ? new Date(data.publish_at).toISOString() : null;
  if (p.status === 'scheduled') { if (!p.publish_at || isNaN(Date.parse(p.publish_at))) p.status = 'published'; else if (Date.parse(p.publish_at) <= Date.now()) p.status = 'published'; }
  if (p.status === 'published') { if (!p.published_at) p.published_at = p.publish_at && Date.parse(p.publish_at) <= Date.now() ? p.publish_at : now; if (data.published_at) p.published_at = new Date(data.published_at).toISOString(); if (contentChanged && prev && prev.status === 'published') p.modified_at = now; if (data.modified_at) p.modified_at = new Date(data.modified_at).toISOString(); if (!p.modified_at) p.modified_at = p.published_at; }
  if (p.status !== 'published' && wasStatus === 'published' && prev) p.unpublished_at = now;
  p.updated_at = now; p.updated_by = S(actor, 60);
  /* revisión del estado anterior */
  if (prev && revision && (contentChanged || prev.title !== p.title || JSON.stringify(prev.seo) !== JSON.stringify(p.seo))) { pushRevision(id, prev); p.revision = (prev.revision || 0) + 1; }
  writePost(id, p, { touch: true }); return p;
}
function defaultRender(site, p) { let MEDIA = null; try { MEDIA = _mediaResolver ? _mediaResolver(site) : null; } catch {} return B.render(p.blocks, { basePath: site.settings.base_path, lang: p.lang, host: site.host, media: MEDIA || (() => null) }); }
let _mediaResolver = null; export function setMediaResolver(fn) { _mediaResolver = fn; }
function writePost(id, p, { touch = true } = {}) { fs.mkdirSync(postsDir(id), { recursive: true }); writeJson(postFile(id, p.id), p); const idx = postIndex(id); const i = idx.findIndex((e) => e.id === p.id); const e = indexEntry(p); if (i >= 0) idx[i] = e; else idx.push(e); saveIndex(id); if (touch) { const s = siteById(id); if (s && p.status === 'published') { s.status.last_publish_at = s.status.last_publish_at || p.published_at; saveSites(); } } }
export function postPath(site, p) { const base = site.settings.base_path || '/blog'; const def = site.settings.lang || 'es'; return base + (p.lang && p.lang !== def ? '/' + p.lang : '') + '/' + p.slug; }
export function postUrl(site, p) { return String(site.url || '').replace(/\/+$/, '') + postPath(site, p); }
export function deletePost(id, pid, { redirect = null } = {}) {
  const site = siteById(id); const p = getPost(id, pid); if (!p) return false;
  if (p.status === 'published') { const mode = redirect || site.settings.deleted_redirect; const from = postPath(site, p); if (mode === 'index') addRedirect(id, { from, to: site.settings.base_path, code: 301, reason: 'deleted' }); else if (mode === 'category' && p.category) { const c = taxById(id, 'category', p.category); addRedirect(id, { from, to: site.settings.base_path + '/categoria/' + (c ? c.slug : ''), code: 301, reason: 'deleted' }); } else addRedirect(id, { from, to: '', code: 410, reason: 'deleted' }); }
  try { fs.unlinkSync(postFile(id, pid)); } catch {} try { fs.rmSync(revDir(id, pid), { recursive: true, force: true }); } catch {}
  const idx = postIndex(id); const i = idx.findIndex((e) => e.id === pid); if (i >= 0) idx.splice(i, 1); saveIndex(id); return true;
}
export function duplicatePost(id, pid) { const p = getPost(id, pid); if (!p) return null; const copy = { ...p, id: undefined, title: p.title + ' (copia)', slug: undefined, status: 'draft', published_at: null, publish_at: null, modified_at: null, featured: false, sticky: false, group: '', translations: {} }; delete copy.id; return savePost(id, { ...copy, blocks: p.blocks }, { revision: false }); }
export function setStatus(id, pid, status, { publish_at = null, actor = 'panel' } = {}) { if (!STATUSES.includes(status)) throw new Error('Estado no válido.'); return savePost(id, { id: pid, status, publish_at: status === 'scheduled' ? publish_at : undefined }, { revision: false, actor }); }
/** artículos programados cuya hora ya pasó → publicados (lo llama el planificador); devuelve los publicados */
export function publishDue(id, now = Date.now()) { const out = []; for (const e of postIndex(id).filter((x) => x.status === 'scheduled' && x.publish_at && Date.parse(x.publish_at) <= now)) { const p = savePost(id, { id: e.id, status: 'published' }, { revision: false, actor: 'planificador' }); out.push(p); } return out; }
export function listPosts(id, { status = null, category = null, tag = null, author = null, series = null, lang = null, type = null, q = '', sort = 'recent', page = 1, per_page = 50, publicOnly = false, year = null, month = null, featured = null, exclude = null, ids = null, group = null, stale_days = null } = {}) {
  const site = siteById(id); let rows = postIndex(id).slice(); const now = Date.now();
  if (publicOnly) rows = rows.filter((e) => e.status === 'published' && (!e.publish_at || Date.parse(e.publish_at) <= now || e.published_at));
  if (status) rows = rows.filter((e) => Array.isArray(status) ? status.includes(e.status) : e.status === status);
  if (category) { const cats = new Set([category, ...taxonomy(id).categories.filter((c) => c.parent === category).map((c) => c.id)]); rows = rows.filter((e) => cats.has(e.category)); }
  if (tag) rows = rows.filter((e) => (e.tags || []).includes(tag)); if (author) rows = rows.filter((e) => e.author === author); if (series) rows = rows.filter((e) => e.series === series);
  if (lang) rows = rows.filter((e) => e.lang === lang); if (type) rows = rows.filter((e) => e.type === type); if (featured != null) rows = rows.filter((e) => !!e.featured === !!featured); if (group) rows = rows.filter((e) => e.group === group);
  if (exclude) rows = rows.filter((e) => e.id !== exclude); if (ids) { const set = new Set(ids); rows = rows.filter((e) => set.has(e.id)); }
  if (year) rows = rows.filter((e) => { const d = e.published_at || e.created_at; return d && d.startsWith(String(year) + (month ? '-' + String(month).padStart(2, '0') : '')); });
  if (stale_days) rows = rows.filter((e) => e.status === 'published' && U.daysAgo(e.modified_at || e.published_at) > stale_days);
  if (q) { const qq = U.normalize(q); rows = rows.filter((e) => U.normalize(e.title + ' ' + (e.excerpt || '') + ' ' + (e.focus_keyword || '') + ' ' + e.slug).includes(qq)); }
  const dateOf = (e) => Date.parse(e.published_at || e.publish_at || e.updated_at || e.created_at) || 0;
  const sorters = { recent: (a, b) => dateOf(b) - dateOf(a), oldest: (a, b) => dateOf(a) - dateOf(b), updated: (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at), title: (a, b) => a.title.localeCompare(b.title, site ? site.settings.lang : 'es'), score: (a, b) => (b.score || 0) - (a.score || 0), score_asc: (a, b) => (a.score || 0) - (b.score || 0), words: (a, b) => (b.words || 0) - (a.words || 0), series: (a, b) => (a.series_order || 0) - (b.series_order || 0) || dateOf(a) - dateOf(b) };
  rows.sort(sorters[sort] || sorters.recent); if (publicOnly && sort === 'recent') rows.sort((a, b) => (b.sticky ? 1 : 0) - (a.sticky ? 1 : 0) || dateOf(b) - dateOf(a));
  const total = rows.length; const pp = U.clamp(num(per_page, 50), 1, 500); const pg = Math.max(1, num(page, 1)); const pages = Math.max(1, Math.ceil(total / pp));
  return { total, page: pg, pages, per_page: pp, rows: rows.slice((pg - 1) * pp, pg * pp) };
}
export function searchPosts(id, q, { lang = null, limit = 20, publicOnly = true } = {}) {
  const qq = U.normalize(q); if (!qq) return []; const terms = qq.split(' ').filter((t) => t.length > 1); if (!terms.length) return [];
  const out = []; for (const e of postIndex(id)) { if (publicOnly && e.status !== 'published') continue; if (lang && e.lang !== lang) continue; const p = getPost(id, e.id); if (!p) continue; const title = U.normalize(p.title), text = U.normalize(p.text || ''), ex = U.normalize(p.excerpt || ''); let score = 0; for (const t of terms) { if (title.includes(t)) score += 10; if (ex.includes(t)) score += 4; if ((p.seo.focus_keyword && U.normalize(p.seo.focus_keyword).includes(t))) score += 6; const n = text.split(t).length - 1; score += Math.min(8, n); } if (title.includes(qq)) score += 20; if (score > 0) out.push({ e, score, snippet: snippetFor(p.text, terms) }); }
  out.sort((a, b) => b.score - a.score); return out.slice(0, limit).map((x) => ({ ...x.e, snippet: x.snippet, score_search: x.score }));
}
function snippetFor(text, terms) { const t = String(text || ''); const low = U.normalize(t); let pos = -1; for (const term of terms) { const i = low.indexOf(term); if (i >= 0 && (pos < 0 || i < pos)) pos = i; } if (pos < 0) return excerptOf(t, 150); const start = Math.max(0, pos - 60); return (start > 0 ? '…' : '') + excerptOf(t.slice(start), 170); }

/* ───────────────────────── revisiones ───────────────────────── */
function pushRevision(id, p) { const dir = revDir(id, p.id); fs.mkdirSync(dir, { recursive: true }); const name = String(Date.parse(p.updated_at || p.created_at) || Date.now()) + '.json.gz'; writeJsonGz(path.join(dir, name), { ...p, _rev_saved_at: nowIso() }); const files = fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort(); while (files.length > LIMITS.revisions) { try { fs.unlinkSync(path.join(dir, files.shift())); } catch { break; } } }
export function revisions(id, pid) { const dir = revDir(id, pid); let files = []; try { files = fs.readdirSync(dir).filter((x) => x.endsWith('.json.gz')).sort().reverse(); } catch { return []; } return files.map((fn) => { const r = readJsonGz(path.join(dir, fn), null); return r ? { ts: Number(fn.replace('.json.gz', '')), saved_at: r._rev_saved_at, title: r.title, status: r.status, words: r.stats && r.stats.words, revision: r.revision, updated_by: r.updated_by, excerpt: r.excerpt } : null; }).filter(Boolean); }
export function revision(id, pid, ts) { const r = readJsonGz(path.join(revDir(id, pid), String(Number(ts)) + '.json.gz'), null); return r || null; }
export function restoreRevision(id, pid, ts, { actor = 'panel' } = {}) { const r = revision(id, pid, ts); if (!r) throw new Error('Revisión no encontrada.'); return savePost(id, { id: pid, title: r.title, subtitle: r.subtitle, blocks: r.blocks, excerpt: r.excerpt, seo: r.seo, cover: r.cover, category: r.category, tags: r.tags, author: r.author }, { revision: true, actor }); }

/* ───────────────────────── traducciones (hreflang) ───────────────────────── */
export function translationsOf(id, p) { const out = {}; const site = siteById(id); if (!site) return out; const idx = postIndex(id); const grp = p.group; const members = grp ? idx.filter((e) => e.group === grp && e.status === 'published') : []; for (const m of members) out[m.lang] = { id: m.id, slug: m.slug, path: postPath(site, m) }; for (const [l, pid] of Object.entries(p.translations || {})) { const e = idx.find((x) => x.id === pid && x.status === 'published'); if (e) out[e.lang] = { id: e.id, slug: e.slug, path: postPath(site, e) }; } if (p.status === 'published') out[p.lang] = { id: p.id, slug: p.slug, path: postPath(site, p) }; return out; }
export function linkTranslations(id, ids) { const group = uid('g'); for (const pid of U.arr(ids, 12)) { const p = getPost(id, pid); if (p) savePost(id, { id: pid, group }, { revision: false }); } return group; }

/* ───────────────────────── redirecciones ───────────────────────── */
export function redirects(id) { const r = readJson(f(id, 'redirects.json'), { rules: [] }); return Array.isArray(r.rules) ? r.rules : []; }
function saveRedirects(id, rules) { writeJson(f(id, 'redirects.json'), { v: VERSION, rules: rules.slice(-LIMITS.redirects) }); bumpCache(id); }
export function addRedirect(id, { from, to = '', code = 301, reason = 'manual' } = {}) { const rules = redirects(id); const fr = normPath(from); if (!fr) return null; const tt = to ? normPath(to) : ''; if (tt && tt === fr) return null; const filtered = rules.filter((r) => r.from !== fr); for (const r of filtered) if (r.to === fr && tt) r.to = tt; /* evita cadenas */ const rule = { from: fr, to: tt, code: [301, 302, 307, 308, 410].includes(Number(code)) ? Number(code) : 301, reason: S(reason, 30), created_at: nowIso(), hits: 0 }; if (rule.code !== 410 && !rule.to) return null; filtered.push(rule); saveRedirects(id, filtered); return rule; }
export function removeRedirect(id, from) { const rules = redirects(id); const n = rules.length; const next = rules.filter((r) => r.from !== normPath(from)); if (next.length !== n) saveRedirects(id, next); return next.length !== n; }
export function resolveRedirect(id, pathname) { const p = normPath(pathname); const rules = redirects(id); const r = rules.find((x) => x.from === p); if (!r) return null; r.hits = (r.hits || 0) + 1; r.last_hit = nowIso(); if (!_redirectSaveTimer) { _redirectSaveTimer = setTimeout(() => { _redirectSaveTimer = null; try { writeJson(f(id, 'redirects.json'), { v: VERSION, rules }); } catch {} }, 5000); _redirectSaveTimer.unref && _redirectSaveTimer.unref(); } return r; }
let _redirectSaveTimer = null;
function normPath(p) { let s = String(p || '').trim(); if (!s) return ''; try { if (/^https?:\/\//i.test(s)) s = new URL(s).pathname; } catch {} s = s.split('?')[0].split('#')[0]; if (!s.startsWith('/')) s = '/' + s; s = s.replace(/\/{2,}/g, '/'); if (s.length > 1) s = s.replace(/\/+$/, ''); return s.toLowerCase().slice(0, 500); }

/* ───────────────────────── suscriptores (boletín, doble confirmación) ───────────────────────── */
export function subscribers(id) { const r = readJson(f(id, 'subscribers.json'), { list: [] }); return Array.isArray(r.list) ? r.list : []; }
function saveSubs(id, list) { writeJson(f(id, 'subscribers.json'), { v: VERSION, list: list.slice(-LIMITS.subscribers) }); }
export function addSubscriber(id, email, { lang = 'es', source = 'blog' } = {}) { const e = String(email || '').trim().toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e) || e.length > 200) return { ok: false, error: 'email' }; const list = subscribers(id); let s = list.find((x) => x.email === e); if (s && s.status === 'confirmed') return { ok: true, already: true, sub: s }; if (!s) { s = { id: uid('n'), email: e, status: 'pending', token: crypto.randomBytes(18).toString('base64url'), created_at: nowIso(), lang: I18N.normLang(lang), source: S(source, 30) }; list.push(s); } else { s.token = s.token || crypto.randomBytes(18).toString('base64url'); s.status = 'pending'; s.lang = I18N.normLang(lang); } saveSubs(id, list); return { ok: true, sub: s }; }
export function confirmSubscriber(id, token) { const list = subscribers(id); const s = list.find((x) => x.token === String(token || '') && token); if (!s) return null; s.status = 'confirmed'; s.confirmed_at = nowIso(); saveSubs(id, list); return s; }
export function unsubscribe(id, token) { const list = subscribers(id); const s = list.find((x) => x.token === String(token || '') && token); if (!s) return null; s.status = 'unsubscribed'; s.unsubscribed_at = nowIso(); saveSubs(id, list); return s; }
export function deleteSubscriber(id, subId) { const list = subscribers(id); const n = list.length; const next = list.filter((x) => x.id !== subId && x.email !== subId); if (next.length !== n) saveSubs(id, next); return next.length !== n; }
export function subscriberStats(id) { const l = subscribers(id); return { total: l.length, confirmed: l.filter((x) => x.status === 'confirmed').length, pending: l.filter((x) => x.status === 'pending').length, unsubscribed: l.filter((x) => x.status === 'unsubscribed').length, last_30d: l.filter((x) => x.status === 'confirmed' && U.daysAgo(x.confirmed_at || x.created_at) <= 30).length }; }

/* ───────────────────────── búsquedas internas (anónimas) ───────────────────────── */
export function logSearch(id, q, results = 0) { const term = U.normalize(q).slice(0, 80); if (!term || term.length < 2) return; const file = f(id, 'search-log.json'); const log = readJson(file, { terms: {} }); const t = log.terms[term] || { n: 0, zero: 0, first: nowIso() }; t.n++; if (!results) t.zero++; t.last = nowIso(); log.terms[term] = t; const keys = Object.keys(log.terms); if (keys.length > LIMITS.search_terms) { for (const k of keys.sort((a, b) => log.terms[a].n - log.terms[b].n).slice(0, keys.length - LIMITS.search_terms)) delete log.terms[k]; } writeJson(file, log); }
export function topSearches(id, { limit = 30, days = 90 } = {}) { const log = readJson(f(id, 'search-log.json'), { terms: {} }); const since = Date.now() - days * 86400e3; return Object.entries(log.terms).filter(([, t]) => Date.parse(t.last) >= since).map(([term, t]) => ({ term, n: t.n, zero: t.zero, zero_rate: t.n ? Math.round((t.zero / t.n) * 100) : 0, last: t.last })).sort((a, b) => b.n - a.n).slice(0, limit); }

/* ───────────────────────── ideas y calendario ───────────────────────── */
export function ideas(id) { const r = readJson(f(id, 'ideas.json'), { list: [] }); return Array.isArray(r.list) ? r.list : []; }
function saveIdeas(id, list) { writeJson(f(id, 'ideas.json'), { v: VERSION, list: list.slice(-LIMITS.ideas) }); }
export function upsertIdea(id, idea = {}) { const list = ideas(id); const ex = idea.id ? list.find((x) => x.id === idea.id) : null; const o = ex || { id: uid('i'), created_at: nowIso(), status: 'idea' }; for (const k of ['title', 'focus_keyword', 'intent', 'cluster', 'notes', 'source', 'lang', 'series', 'category']) if (idea[k] !== undefined) o[k] = S(idea[k], k === 'notes' ? 2000 : 200); if (idea.questions !== undefined) o.questions = U.arr(idea.questions, 12).map((x) => S(x, 200)).filter(Boolean); if (idea.status !== undefined && ['idea', 'planned', 'writing', 'written', 'discarded'].includes(idea.status)) o.status = idea.status; if (idea.planned_for !== undefined) o.planned_for = idea.planned_for ? String(idea.planned_for).slice(0, 10) : ''; if (idea.post_id !== undefined) o.post_id = S(idea.post_id, 64); if (idea.priority !== undefined) o.priority = U.clamp(num(idea.priority, 2), 1, 3); if (idea.score !== undefined) o.score = U.clamp(num(idea.score, 0), 0, 100); if (!o.title) throw new Error('La idea necesita un título.'); o.updated_at = nowIso(); if (!ex) list.push(o); saveIdeas(id, list); return o; }
export function deleteIdea(id, ideaId) { const list = ideas(id); const n = list.length; const next = list.filter((x) => x.id !== ideaId); if (next.length !== n) saveIdeas(id, next); return next.length !== n; }
export function calendar(id, { from, to } = {}) { const items = []; for (const e of postIndex(id)) { const d = e.status === 'scheduled' ? e.publish_at : e.status === 'published' ? e.published_at : null; if (!d) continue; const day = d.slice(0, 10); if ((from && day < from) || (to && day > to)) continue; items.push({ kind: 'post', day, id: e.id, title: e.title, status: e.status, lang: e.lang, score: e.score }); } for (const i of ideas(id)) { if (!i.planned_for || i.status === 'written' || i.status === 'discarded') continue; if ((from && i.planned_for < from) || (to && i.planned_for > to)) continue; items.push({ kind: 'idea', day: i.planned_for, id: i.id, title: i.title, status: i.status, focus_keyword: i.focus_keyword }); } items.sort((a, b) => a.day.localeCompare(b.day)); return items; }

/* ───────────────────────── salud, IndexNow, registro ───────────────────────── */
export function health(id) { return readJson(f(id, 'health.json'), null); }
export function saveHealth(id, report) { writeJson(f(id, 'health.json'), { ...report, saved_at: nowIso() }); }
export function indexnowLog(id, limit = 50) { const r = readJson(f(id, 'indexnow.json'), { log: [] }); return (Array.isArray(r.log) ? r.log : []).slice(-limit).reverse(); }
export function indexnowPush(id, item) { const file = f(id, 'indexnow.json'); const r = readJson(file, { log: [] }); const log = Array.isArray(r.log) ? r.log : []; log.push({ t: nowIso(), ...item }); writeJson(file, { log: log.slice(-300) }); const s = siteById(id); if (s && item.ok) { s.status.last_indexnow_at = nowIso(); saveSites(); } }
export function activity(id, limit = 40) { const r = readJson(f(id, 'activity.json'), { log: [] }); return (Array.isArray(r.log) ? r.log : []).slice(-limit).reverse(); }
export function logActivity(id, item) { const file = f(id, 'activity.json'); const r = readJson(file, { log: [] }); const log = Array.isArray(r.log) ? r.log : []; log.push({ t: nowIso(), ...item }); writeJson(file, { log: log.slice(-500) }); }

/* ───────────────────────── exportar / importar ───────────────────────── */
export function exportSite(id) { const s = siteById(id); if (!s) throw new Error('Blog no encontrado.'); return { bytgon_blog: VERSION, exported_at: nowIso(), site: { name: s.name, url: s.url, host: s.host, settings: s.settings }, taxonomy: taxonomy(id), posts: postIndex(id).map((e) => getPost(id, e.id)).filter(Boolean), redirects: redirects(id), ideas: ideas(id), subscribers: subscribers(id).map((x) => ({ email: x.email, status: x.status, lang: x.lang, created_at: x.created_at, confirmed_at: x.confirmed_at })) }; }
export function importBundle(id, bundle, { mode = 'merge', actor = 'importación' } = {}) {
  const s = siteById(id); if (!s) throw new Error('Blog no encontrado.'); if (!bundle || !Array.isArray(bundle.posts)) throw new Error('El archivo no parece una exportación de Bytgon Blog.');
  const out = { posts: 0, categories: 0, tags: 0, authors: 0, series: 0, redirects: 0, ideas: 0, skipped: 0 }; const map = { category: {}, tag: {}, author: {}, series: {} };
  if (mode === 'replace') { for (const e of postIndex(id).slice()) deletePost(id, e.id, { redirect: 'none' }); saveRedirects(id, []); }
  if (bundle.taxonomy) for (const [kind, key] of Object.entries(KINDS)) for (const it of U.arr(bundle.taxonomy[key], 2000)) { try { const { id: oldId, ...rest } = it; const ex = taxBySlug(id, kind, it.slug || slugify(it.name)); const saved = ex ? upsertTax(id, kind, { ...rest, id: ex.id }) : upsertTax(id, kind, rest); map[kind][oldId] = saved.id; out[key]++; } catch {} }
  if (bundle.taxonomy) for (const it of U.arr(bundle.taxonomy.categories, 2000)) { if (it && it.parent && map.category[it.id] && map.category[it.parent]) { try { upsertTax(id, 'category', { id: map.category[it.id], parent: map.category[it.parent] }); } catch {} } }
  for (const p of bundle.posts) { try { const ex = p.slug ? getPostBySlug(id, p.slug, { includeDrafts: true, lang: p.lang }) : null; if (ex && mode === 'merge' && Date.parse(ex.updated_at) >= Date.parse(p.updated_at || 0)) { out.skipped++; continue; } savePost(id, { id: ex ? ex.id : undefined, title: p.title, subtitle: p.subtitle, slug: p.slug, lang: p.lang, type: p.type, status: p.status === 'published' ? 'published' : p.status || 'draft', published_at: p.published_at, publish_at: p.publish_at, modified_at: p.modified_at, blocks: p.blocks || undefined, body: p.blocks ? undefined : p.body_html || p.body, excerpt: p.excerpt, cover: p.cover, seo: p.seo, category: map.category[p.category] || p.category || '', tags: (p.tags || []).map((t) => map.tag[t] || t), author: map.author[p.author] || p.author || '', coauthors: (p.coauthors || []).map((a) => map.author[a] || a), series: map.series[p.series] || p.series || '', series_order: p.series_order, featured: p.featured, sticky: p.sticky, group: p.group, meta: p.meta }, { revision: false, actor }); out.posts++; } catch { out.skipped++; } }
  for (const r of U.arr(bundle.redirects, 5000)) { if (addRedirect(id, r)) out.redirects++; }
  for (const i of U.arr(bundle.ideas, 2000)) { try { const { id: _i, ...rest } = i; upsertIdea(id, rest); out.ideas++; } catch {} }
  if (Array.isArray(bundle.subscribers)) { const list = subscribers(id); for (const x of bundle.subscribers.slice(0, LIMITS.subscribers)) { if (x && x.email && !list.some((y) => y.email === x.email)) list.push({ id: uid('n'), email: String(x.email).toLowerCase(), status: x.status === 'confirmed' ? 'confirmed' : 'pending', token: crypto.randomBytes(18).toString('base64url'), created_at: x.created_at || nowIso(), confirmed_at: x.confirmed_at || null, lang: I18N.normLang(x.lang), source: 'import' }); } saveSubs(id, list); }
  return out;
}
/** vuelve a renderizar todos los artículos (cambio de base_path, de medios o de versión del render) */
export function rerenderAll(id) { let n = 0; const site = siteById(id); for (const e of postIndex(id)) { const p = getPost(id, e.id); if (!p) continue; const r = defaultRender(site, p); p.body_html = r.html; p.text = r.text; p.toc = r.toc; p.stats = { ...p.stats, ...r.stats, reading: readingTime(r.text).minutes }; p.derived = { faq: r.faq, answer: r.answer, keypoints: r.keypoints, data: r.data, images: r.images, videos: r.videos, headings: r.headings }; writePost(id, p, { touch: false }); n++; } if (site) { delete site.rerender_needed; saveSites(); } return n; }
export function storageStats(id) { const dir = siteDir(id); return { total: U.dirSize ? 0 : 0, posts: postIndex(id).length, media_bytes: dirSize(path.join(dir, 'media')), revisions_bytes: dirSize(path.join(dir, 'revisions')), cache_bytes: dirSize(path.join(dir, 'cache')) }; }
function dirSize(dir) { let n = 0; const walk = (d, depth) => { if (depth > 6) return; let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; } for (const e of ents) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p, depth + 1); else { try { n += fs.statSync(p).size; } catch {} } } }; walk(dir, 0); return n; }
export function _resetForTests() { SITES = null; INDEX.clear(); TAX.clear(); }
export default { VERSION, BASE, siteDir, LIMITS, STATUSES, POST_TYPES, DEFAULT_SETTINGS, migrateSettings, sites, saveSites, siteById, siteByKey, siteByHost, createSite, updateSite, deleteSite, bumpCache, publicSite, blogUrl, siteLangs, taxonomy, upsertTax, deleteTax, reorderTax, taxBySlug, taxById, taxName, resolveTax, categoryPath, postIndex, getPost, getPostBySlug, savePost, setMediaResolver, postPath, postUrl, deletePost, duplicatePost, setStatus, publishDue, listPosts, searchPosts, revisions, revision, restoreRevision, translationsOf, linkTranslations, redirects, addRedirect, removeRedirect, resolveRedirect, subscribers, addSubscriber, confirmSubscriber, unsubscribe, deleteSubscriber, subscriberStats, logSearch, topSearches, ideas, upsertIdea, deleteIdea, calendar, health, saveHealth, indexnowLog, indexnowPush, activity, logActivity, exportSite, importBundle, rerenderAll, storageStats, _resetForTests };
