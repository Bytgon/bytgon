// lib/bl-import.js — Bytgon Blog 2 · v196 · IMPORTAR desde WordPress (WXR), archivos Markdown con front-matter y
// exportaciones de Bytgon Blog. Descarga las imágenes a la biblioteca (opcional) y conserva slugs, fechas, categorías,
// etiquetas y autores. Nunca pisa un artículo más reciente salvo que se pida «sustituir».
// =====================================================================
import U, { S, decodeEntities, slugify, nowIso } from './bl-util.js';
import ST from './bl-store.js';
import B from './bl-blocks.js';
import M from './bl-media.js';

const cdata = (s) => String(s || '').replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
const tag = (xml, name, { html = false } = {}) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i').exec(xml); if (!m) return ''; const raw = m[1]; const isC = /^\s*<!\[CDATA\[/.test(raw); const v = cdata(raw); return (html && isC ? v : decodeEntities(v)).trim(); };
const tags = (xml, name) => { const out = []; const re = new RegExp('<' + name + '(\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'gi'); let m; while ((m = re.exec(xml))) out.push({ attrs: m[1] || '', value: decodeEntities(cdata(m[2])).trim() }); return out; };
const attrOf = (attrs, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*"([^"]*)"', 'i').exec(attrs || ''); return m ? decodeEntities(m[1]) : ''; };
/** parsea un WXR (export de WordPress) → { posts, pages, categories, tags, authors, attachments } */
export function parseWxr(xml) {
  const s = String(xml || ''); if (!/<rss\b|<channel\b/i.test(s)) throw new Error('El archivo no parece una exportación de WordPress (WXR).');
  const out = { title: tag(s, 'title'), link: tag(s, 'link'), posts: [], pages: [], categories: [], tags: [], authors: [], attachments: {} };
  for (const a of tags(s, 'wp:author')) out.authors.push({ login: tag(a.value, 'wp:author_login'), name: tag(a.value, 'wp:author_display_name') || tag(a.value, 'wp:author_login'), email: tag(a.value, 'wp:author_email') });
  for (const c of tags(s, 'wp:category')) out.categories.push({ slug: tag(c.value, 'wp:category_nicename'), name: tag(c.value, 'wp:cat_name'), parent: tag(c.value, 'wp:category_parent'), description: tag(c.value, 'wp:category_description') });
  for (const t of tags(s, 'wp:tag')) out.tags.push({ slug: tag(t.value, 'wp:tag_slug'), name: tag(t.value, 'wp:tag_name') });
  const items = s.split(/<item\b[^>]*>/i).slice(1).map((x) => x.split(/<\/item>/i)[0]);
  for (const it of items) {
    const type = tag(it, 'wp:post_type'); const status = tag(it, 'wp:status'); const id = tag(it, 'wp:post_id');
    if (type === 'attachment') { out.attachments[id] = { url: tag(it, 'wp:attachment_url') || tag(it, 'guid'), title: tag(it, 'title'), alt: (tags(it, 'wp:postmeta').find((m) => tag(m.value, 'wp:meta_key') === '_wp_attachment_image_alt') || { value: '' }).value ? tag((tags(it, 'wp:postmeta').find((m) => tag(m.value, 'wp:meta_key') === '_wp_attachment_image_alt') || {}).value || '', 'wp:meta_value') : '' }; continue; }
    if (type !== 'post' && type !== 'page') continue;
    const cats = tags(it, 'category').map((c) => ({ domain: attrOf(c.attrs, 'domain'), nicename: attrOf(c.attrs, 'nicename'), name: c.value }));
    const thumb = (tags(it, 'wp:postmeta').map((m) => ({ k: tag(m.value, 'wp:meta_key'), v: tag(m.value, 'wp:meta_value') })).find((m) => m.k === '_thumbnail_id') || {}).v;
    const date = tag(it, 'wp:post_date_gmt') || tag(it, 'wp:post_date'); const iso = date && !/^0000/.test(date) ? new Date(date.replace(' ', 'T') + 'Z').toISOString() : null;
    const post = { wp_id: id, type, title: tag(it, 'title'), slug: tag(it, 'wp:post_name') || slugify(tag(it, 'title')), link: tag(it, 'link'), content: tag(it, 'content:encoded', { html: true }), excerpt: tag(it, 'excerpt:encoded', { html: true }), status: status === 'publish' ? 'published' : status === 'future' ? 'scheduled' : 'draft', date: iso, modified: (tag(it, 'wp:post_modified_gmt') ? new Date(tag(it, 'wp:post_modified_gmt').replace(' ', 'T') + 'Z').toISOString() : null), author: tag(it, 'dc:creator'), categories: cats.filter((c) => c.domain === 'category').map((c) => ({ slug: c.nicename, name: c.name })), tags: cats.filter((c) => c.domain === 'post_tag').map((c) => ({ slug: c.nicename, name: c.name })), thumbnail_id: thumb || '', parent: tag(it, 'wp:post_parent') };
    (type === 'page' ? out.pages : out.posts).push(post);
  }
  for (const p of out.posts) if (p.thumbnail_id && out.attachments[p.thumbnail_id]) p.cover_url = out.attachments[p.thumbnail_id].url;
  return out;
}
/** WordPress: convierte [shortcodes] habituales y el HTML con wpautop a bloques */
function wpHtml(html) { return String(html || '').replace(/\[caption[^\]]*\]([\s\S]*?)\[\/caption\]/gi, (m, inner) => { const img = /<img[^>]*>/i.exec(inner); const cap = inner.replace(/<img[^>]*>/i, '').replace(/<\/?a[^>]*>/gi, '').trim(); return img ? `<figure>${img[0]}${cap ? `<figcaption>${cap}</figcaption>` : ''}</figure>` : inner; }).replace(/\[embed\]([\s\S]*?)\[\/embed\]/gi, '<p><iframe src="$1"></iframe></p>').replace(/\[(gallery|audio|video|playlist|shortcode)[^\]]*\]/gi, '').replace(/<!-- wp:[^>]*-->|<!-- \/wp:[^>]*-->/g, ''); }
/**
 * importWxr(siteId, xml, { downloadMedia, mode, maxMedia }) → resumen
 */
export async function importWxr(siteId, xml, { downloadMedia = true, mode = 'merge', maxMedia = 150, onlyPublished = false } = {}) {
  const site = ST.siteById(siteId); if (!site) throw new Error('Blog no encontrado.'); const w = parseWxr(xml); const res = { posts: 0, pages: 0, skipped: 0, media: 0, media_failed: 0, categories: 0, tags: 0, authors: 0, redirects: 0, errors: [] };
  const catMap = {}; for (const c of w.categories) { try { const ex = ST.taxBySlug(siteId, 'category', c.slug) || ST.taxonomy(siteId).categories.find((x) => U.normalize(x.name) === U.normalize(c.name || '')); const it = ex ? ST.upsertTax(siteId, 'category', { id: ex.id, description: ex.description || c.description }) : ST.upsertTax(siteId, 'category', { name: c.name || c.slug, slug: c.slug, description: c.description }); catMap[c.slug] = it.id; if (!ex) res.categories++; } catch {} } for (const c of w.categories) if (c.parent && catMap[c.parent] && catMap[c.slug]) { try { ST.upsertTax(siteId, 'category', { id: catMap[c.slug], parent: catMap[c.parent] }); } catch {} }
  const tagMap = {}; for (const t of w.tags) { try { const ex = ST.taxBySlug(siteId, 'tag', t.slug) || ST.taxonomy(siteId).tags.find((x) => U.normalize(x.name) === U.normalize(t.name || '')); const it = ex || ST.upsertTax(siteId, 'tag', { name: t.name || t.slug, slug: t.slug }); tagMap[t.slug] = it.id; if (!ex) res.tags++; } catch {} }
  const auMap = {}; for (const a of w.authors) { try { const nm = a.name || a.login; const ex = ST.taxonomy(siteId).authors.find((x) => (a.email && x.email && x.email.toLowerCase() === String(a.email).toLowerCase()) || U.normalize(x.name) === U.normalize(nm)); const it = ex || ST.upsertTax(siteId, 'author', { name: nm, email: a.email }); auMap[a.login] = it.id; if (!ex) res.authors++; } catch {} }
  const mediaCache = new Map(); let mediaCount = 0;
  const fetchMedia = async (url, alt = '') => { if (!downloadMedia || !url || mediaCount >= maxMedia) return null; if (mediaCache.has(url)) return mediaCache.get(url); try { const m = await M.addFromUrl(siteId, url, { alt, source: 'wordpress' }); mediaCache.set(url, m.id); mediaCount++; res.media++; return m.id; } catch { res.media_failed++; mediaCache.set(url, null); return null; } };
  for (const p of [...w.posts, ...w.pages]) {
    if (onlyPublished && p.status !== 'published') { res.skipped++; continue; }
    try {
      let blocks = B.fromHtml(wpHtml(p.content));
      if (downloadMedia) for (const b of blocks) { if (b.type === 'image' && b.src && /^https?:/.test(b.src)) { const id = await fetchMedia(b.src, b.alt); if (id) { b.media = id; delete b.src; } } if (b.type === 'gallery') for (const it of b.items) { if (it.src && /^https?:/.test(it.src)) { const id = await fetchMedia(it.src, it.alt); if (id) { it.media = id; delete it.src; } } } }
      let cover = null; if (p.cover_url) { const id = await fetchMedia(p.cover_url, (w.attachments[p.thumbnail_id] || {}).alt || ''); cover = id ? { media: id, alt: (w.attachments[p.thumbnail_id] || {}).alt || '' } : { src: p.cover_url, alt: '' }; }
      const ex = ST.getPostBySlug(siteId, p.slug, { includeDrafts: true }); if (ex && mode === 'merge' && p.modified && Date.parse(ex.updated_at) >= Date.parse(p.modified)) { res.skipped++; continue; }
      const saved = ST.savePost(siteId, { id: ex ? ex.id : undefined, title: p.title || 'Sin título', slug: p.slug, blocks, excerpt: p.excerpt ? U.stripTags(p.excerpt) : undefined, status: p.status, published_at: p.date, modified_at: p.modified, publish_at: p.status === 'scheduled' ? p.date : undefined, type: p.type === 'page' ? 'page' : 'article', author: auMap[p.author] || '', category: (p.categories[0] && catMap[p.categories[0].slug]) || '', tags: p.tags.map((t) => tagMap[t.slug]).filter(Boolean), cover, meta: { wp_id: p.wp_id, wp_link: p.link } }, { revision: false, actor: 'importación WordPress' });
      if (p.type === 'page') res.pages++; else res.posts++;
      /* redirección desde la URL antigua de WordPress si está en el mismo dominio */
      try { const old = new URL(p.link); if (old.hostname.replace(/^www\./, '') === site.host) { const from = old.pathname.replace(/\/+$/, ''); const to = ST.postPath(site, saved); if (from && from !== to && saved.status === 'published') { ST.addRedirect(siteId, { from, to, code: 301, reason: 'wordpress' }); res.redirects++; } } } catch {}
    } catch (e) { res.errors.push((p.title || p.slug) + ': ' + String(e.message || e).slice(0, 120)); }
  }
  return res;
}
/** front-matter YAML sencillo (clave: valor, listas [a, b] o - a) */
export function parseFrontMatter(md) { const s = String(md || '').replace(/\r\n?/g, '\n'); const m = /^---\n([\s\S]*?)\n---\n?/.exec(s); if (!m) return { data: {}, body: s }; const data = {}; let lastKey = null; for (const line of m[1].split('\n')) { const kv = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line); if (kv) { let v = kv[2].trim(); if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean); else if (/^["'].*["']$/.test(v)) v = v.slice(1, -1); else if (v === 'true') v = true; else if (v === 'false') v = false; else if (v === '') v = null; data[kv[1]] = v; lastKey = kv[1]; } else if (/^\s*-\s+/.test(line) && lastKey) { if (!Array.isArray(data[lastKey])) data[lastKey] = data[lastKey] ? [data[lastKey]] : []; data[lastKey].push(line.replace(/^\s*-\s+/, '').replace(/^["']|["']$/g, '')); } } return { data, body: s.slice(m[0].length) }; }
export function importMarkdown(siteId, files, { status = 'draft', lang = null } = {}) {
  const site = ST.siteById(siteId); if (!site) throw new Error('Blog no encontrado.'); const res = { posts: 0, errors: [] };
  for (const f of U.arr(files, 500)) { try { const { data, body } = parseFrontMatter(f.content || ''); let md = body; let title = data.title || ''; if (!title) { const h = /^#\s+(.+)$/m.exec(md); if (h) { title = h[1].trim(); md = md.replace(h[0], ''); } } if (!title) title = String(f.name || 'Sin título').replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]/g, ' '); const tagsL = U.arr(data.tags).map((t) => ST.resolveTax(siteId, 'tag', t).id); const cat = data.category ? ST.resolveTax(siteId, 'category', data.category).id : (data.categories ? ST.resolveTax(siteId, 'category', U.arr(data.categories)[0]).id : ''); const au = data.author ? ST.resolveTax(siteId, 'author', data.author).id : ''; const p = ST.savePost(siteId, { title, slug: data.slug || undefined, markdown: md, excerpt: data.description || data.excerpt || data.summary || undefined, status: data.draft === true ? 'draft' : (data.status || status), published_at: data.date ? new Date(data.date).toISOString() : undefined, lang: data.lang || lang || undefined, tags: tagsL, category: cat, author: au, cover: data.cover || data.image ? { src: String(data.cover || data.image), alt: data.cover_alt || '' } : undefined, seo: { focus_keyword: data.keyword || data.focus_keyword || '', meta_description: data.description || '' } }, { revision: false, actor: 'importación Markdown' }); if (p) res.posts++; } catch (e) { res.errors.push((f.name || '?') + ': ' + String(e.message || e).slice(0, 120)); } }
  return res;
}
export default { parseWxr, importWxr, parseFrontMatter, importMarkdown };
