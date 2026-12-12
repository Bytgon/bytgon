// lib/bl-blocks.js — Bytgon Blog 2 · v196 · documento por BLOQUES: normalización, render a HTML semántico, HTML → bloques,
// texto plano y estadísticas. El editor del panel edita bloques; el servidor es quien los convierte en HTML (saneado siempre).
// =====================================================================
// Tipos: paragraph · heading · list · quote · code · image · gallery · video · audio · table · answer (respuesta directa) ·
//        keypoints (lo esencial) · data (datos propios) · faq · callout · button · divider · embed · html · toc · newsletter · steps
// =====================================================================
import U, { esc, attr, sanitizeHtml, sanitizeInline, stripTags, slugify, decodeEntities, wordCount, S, uid } from './bl-util.js';
import I18N from './bl-i18n.js';

export const TYPES = ['paragraph', 'heading', 'list', 'quote', 'code', 'image', 'gallery', 'video', 'audio', 'table', 'answer', 'keypoints', 'data', 'faq', 'callout', 'button', 'divider', 'embed', 'html', 'toc', 'newsletter', 'steps'];
export const LIMITS = { blocks: 600, inline: 20000, items: 200, rows: 500, cols: 24, code: 60000, html: 60000 };
const inl = (v, max = LIMITS.inline) => sanitizeInline(String(v == null ? '' : v).slice(0, max)).trim();
const txt = (v, max = 400) => S(v, max);
const id8 = () => 'b' + Math.random().toString(36).slice(2, 10);
const URLish = (v) => { const s = String(v || '').trim().slice(0, 2000); return /^(https?:)?\/\//i.test(s) || /^[/#?]/.test(s) || /^mailto:|^tel:/i.test(s) ? s : ''; };

/* ───────────────────────── normalización ───────────────────────── */
export function normBlock(b) {
  if (!b || typeof b !== 'object') return null; const type = TYPES.includes(b.type) ? b.type : 'paragraph'; const o = { id: /^[A-Za-z0-9_-]{1,32}$/.test(String(b.id || '')) ? String(b.id) : id8(), type };
  switch (type) {
    case 'paragraph': o.html = inl(b.html != null ? b.html : b.text != null ? esc(b.text) : ''); if (b.align === 'center') o.align = 'center'; if (b.lead) o.lead = true; break;
    case 'heading': o.level = Math.min(4, Math.max(2, Number(b.level) || 2)); o.html = inl(b.html != null ? b.html : esc(b.text || ''), 600); if (b.anchor) o.anchor = slugify(b.anchor, { max: 60 }); break;
    case 'list': o.style = b.style === 'ol' ? 'ol' : b.style === 'check' ? 'check' : 'ul'; o.items = U.arr(b.items, LIMITS.items).map((x) => inl(typeof x === 'string' ? x : x && x.html != null ? x.html : esc(x && x.text || ''), 4000)).filter(Boolean); if (o.style === 'ol' && Number(b.start) > 1) o.start = Math.min(9999, Number(b.start)); break;
    case 'quote': o.html = inl(b.html != null ? b.html : esc(b.text || '')); if (b.cite) o.cite = txt(b.cite, 200); if (URLish(b.url)) o.url = URLish(b.url); break;
    case 'code': o.code = String(b.code == null ? '' : b.code).slice(0, LIMITS.code); o.lang = String(b.lang || '').toLowerCase().replace(/[^a-z0-9+#-]/g, '').slice(0, 20); if (b.caption) o.caption = txt(b.caption, 200); break;
    case 'image': if (b.media) o.media = txt(b.media, 64); if (!o.media && URLish(b.src)) o.src = URLish(b.src); o.alt = txt(b.alt, 300); if (b.caption) o.caption = inl(b.caption, 600); if (b.credit) o.credit = inl(b.credit, 300); if (URLish(b.link)) o.link = URLish(b.link); o.width = ['normal', 'wide', 'full', 'small'].includes(b.width) ? b.width : 'normal'; if (Number(b.w) > 0 && Number(b.h) > 0) { o.w = Math.round(Number(b.w)); o.h = Math.round(Number(b.h)); } break;
    case 'gallery': o.items = U.arr(b.items, 60).map((x) => ({ media: x && x.media ? txt(x.media, 64) : undefined, src: x && !x.media && URLish(x.src) ? URLish(x.src) : undefined, alt: txt(x && x.alt, 300), caption: x && x.caption ? inl(x.caption, 400) : undefined })).filter((x) => x.media || x.src); o.columns = Math.min(4, Math.max(2, Number(b.columns) || 3)); break;
    case 'video': if (b.media) o.media = txt(b.media, 64); if (!o.media && URLish(b.url)) o.url = URLish(b.url); if (b.poster) o.poster = txt(b.poster, 64); if (b.caption) o.caption = inl(b.caption, 600); if (b.transcript) o.transcript = String(b.transcript).slice(0, 40000); if (b.title) o.title = txt(b.title, 200); break;
    case 'audio': if (b.media) o.media = txt(b.media, 64); if (!o.media && URLish(b.url)) o.url = URLish(b.url); if (b.caption) o.caption = inl(b.caption, 600); if (b.transcript) o.transcript = String(b.transcript).slice(0, 40000); break;
    case 'table': { const rows = U.arr(b.rows, LIMITS.rows).map((r) => U.arr(r, LIMITS.cols).map((c) => inl(c, 2000))); o.header = U.arr(b.header, LIMITS.cols).map((c) => inl(c, 400)); o.rows = rows; if (b.caption) o.caption = inl(b.caption, 400); if (b.compact) o.compact = true; if (b.sortable) o.sortable = true; if (b.highlight != null && b.highlight !== '') o.highlight = Math.max(0, Math.min(LIMITS.cols, Number(b.highlight) || 0)); break; }
    case 'answer': o.html = inl(b.html != null ? b.html : esc(b.text || ''), 2000); if (b.question) o.question = txt(b.question, 300); break;
    case 'keypoints': o.items = U.arr(b.items, 20).map((x) => inl(typeof x === 'string' ? x : esc(x && x.text || ''), 600)).filter(Boolean); if (b.title) o.title = txt(b.title, 120); break;
    case 'data': o.title = txt(b.title, 200); o.rows = U.arr(b.rows, 100).map((r) => Array.isArray(r) ? [inl(r[0], 300), inl(r[1], 300), r[2] != null ? inl(r[2], 300) : undefined].filter((x) => x !== undefined) : [inl(r && r.label, 300), inl(r && r.value, 300)]).filter((r) => r[0] || r[1]); if (b.source) o.source = txt(b.source, 200); if (URLish(b.source_url)) o.source_url = URLish(b.source_url); if (b.date) o.date = txt(b.date, 40); if (b.method) o.method = inl(b.method, 600); if (b.note) o.note = inl(b.note, 600); if (b.header) o.header = U.arr(b.header, 3).map((c) => inl(c, 200)); break;
    case 'faq': o.items = U.arr(b.items, 40).map((x) => ({ q: txt(x && x.q, 300), a: inl(x && (x.a != null ? x.a : x.html), 4000) })).filter((x) => x.q && x.a); if (b.title) o.title = txt(b.title, 120); break;
    case 'callout': o.kind = ['info', 'tip', 'warn', 'success', 'note'].includes(b.kind) ? b.kind : 'info'; if (b.title) o.title = txt(b.title, 160); o.html = inl(b.html != null ? b.html : esc(b.text || ''), 4000); break;
    case 'button': o.label = txt(b.label, 80) || 'Más información'; o.url = URLish(b.url) || '#'; o.style = b.style === 'secondary' ? 'secondary' : 'primary'; if (b.newtab) o.newtab = true; if (b.align === 'center') o.align = 'center'; break;
    case 'divider': break;
    case 'embed': o.url = URLish(b.url); if (b.caption) o.caption = inl(b.caption, 400); if (b.title) o.title = txt(b.title, 200); if (b.html) o.html = sanitizeHtml(String(b.html).slice(0, 20000)); break;
    case 'html': o.html = sanitizeHtml(String(b.html == null ? '' : b.html).slice(0, LIMITS.html)); break;
    case 'toc': if (b.title) o.title = txt(b.title, 80); break;
    case 'newsletter': if (b.title) o.title = txt(b.title, 120); if (b.text) o.text = txt(b.text, 300); break;
    case 'steps': o.items = U.arr(b.items, 40).map((x) => ({ title: txt(x && x.title, 200), html: inl(x && x.html != null ? x.html : esc(x && x.text || ''), 4000) })).filter((x) => x.title || x.html); if (b.title) o.title = txt(b.title, 120); break;
  }
  return o;
}
export function normBlocks(blocks) { const seen = new Set(); return U.arr(blocks, LIMITS.blocks).map(normBlock).filter(Boolean).map((b) => { if (seen.has(b.id)) b.id = id8(); seen.add(b.id); return b; }); }

/* ───────────────────────── proveedores de vídeo / embeds ───────────────────────── */
export function parseVideoUrl(url) {
  const s = String(url || ''); let m;
  if ((m = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/.exec(s))) { const t = /[?&]t=(\d+)/.exec(s); return { provider: 'youtube', id: m[1], start: t ? Number(t[1]) : 0, embed: 'https://www.youtube-nocookie.com/embed/' + m[1] + '?autoplay=1&rel=0' + (t ? '&start=' + t[1] : ''), poster: 'https://i.ytimg.com/vi/' + m[1] + '/hqdefault.jpg', poster_hd: 'https://i.ytimg.com/vi/' + m[1] + '/maxresdefault.jpg', watch: 'https://www.youtube.com/watch?v=' + m[1] }; }
  if ((m = /vimeo\.com\/(?:video\/)?(\d{6,12})/.exec(s))) return { provider: 'vimeo', id: m[1], embed: 'https://player.vimeo.com/video/' + m[1] + '?autoplay=1&dnt=1', poster: '', watch: 'https://vimeo.com/' + m[1] };
  if (/\.(mp4|webm|mov|m4v)(\?|$)/i.test(s)) return { provider: 'file', src: s, type: /\.webm/i.test(s) ? 'video/webm' : 'video/mp4' };
  return null;
}
export function parseEmbedUrl(url) {
  const s = String(url || ''); let m; const v = parseVideoUrl(s); if (v && v.provider !== 'file') return { kind: 'video', ...v };
  if ((m = /open\.spotify\.com\/(track|album|playlist|episode|show)\/([A-Za-z0-9]+)/.exec(s))) return { kind: 'iframe', provider: 'spotify', embed: 'https://open.spotify.com/embed/' + m[1] + '/' + m[2], height: m[1] === 'track' || m[1] === 'episode' ? 152 : 352 };
  if ((m = /soundcloud\.com\/[\w-]+\/[\w-]+/.exec(s))) return { kind: 'iframe', provider: 'soundcloud', embed: 'https://w.soundcloud.com/player/?url=' + encodeURIComponent(s) + '&visual=false', height: 166 };
  if (/google\.[a-z.]+\/maps|maps\.app\.goo\.gl/.test(s)) return { kind: 'iframe', provider: 'maps', embed: /\/embed/.test(s) ? s : '', height: 400 };
  if (/codepen\.io\/[\w-]+\/pen\/([\w-]+)/.test(s)) return { kind: 'iframe', provider: 'codepen', embed: s.replace('/pen/', '/embed/') + '?default-tab=result', height: 400 };
  if ((m = /(?:twitter|x)\.com\/[\w]+\/status\/(\d+)/.exec(s))) return { kind: 'card', provider: 'x', url: s };
  if (/figma\.com\/(file|design|proto)\//.test(s)) return { kind: 'iframe', provider: 'figma', embed: 'https://www.figma.com/embed?embed_host=bytgon&url=' + encodeURIComponent(s), height: 450 };
  return { kind: 'card', provider: 'link', url: s };
}

/* ───────────────────────── render ───────────────────────── */
/**
 * render(blocks, ctx) → { html, text, toc, stats, faq, answer, keypoints, data, images, videos, embeds, headings }
 *   ctx.media(id) → { src, srcset, avif, webp, w, h, alt, lqip, type, duration } | null
 *   ctx.basePath, ctx.lang, ctx.host (para distinguir enlaces internos), ctx.lazyFrom (índice de imagen desde el que se usa loading=lazy)
 */
export function render(blocks, ctx = {}) {
  const T = I18N.t(ctx.lang || 'es'); const basePath = ctx.basePath || '/blog'; const media = typeof ctx.media === 'function' ? ctx.media : () => null;
  const out = []; const texts = []; const toc = []; const seenIds = new Set(); const faq = []; const data = []; const images = []; const videos = []; const embeds = []; const headings = [];
  let answer = ''; let keypoints = []; let imgN = 0; let tocAt = -1; let tocTitle = '';
  const st = { words: 0, h2: 0, h3: 0, h4: 0, paragraphs: 0, lists: 0, tables: 0, images: 0, images_no_alt: 0, videos: 0, embeds: 0, code: 0, quotes: 0, links_internal: 0, links_external: 0, has_answer: false, has_keypoints: false, has_data: false, has_faq: false, has_steps: false, has_newsletter: false, buttons: 0, callouts: 0, longest_paragraph: 0, first_heading_at_word: -1 };
  const isInternal = (href) => { if (!href) return false; if (href.startsWith('#')) return false; if (href.startsWith('/')) return true; try { const u = new URL(href); return !!ctx.host && (u.hostname === ctx.host || u.hostname === 'www.' + ctx.host); } catch { return false; } };
  const countLinks = (html) => { for (const l of U.links(html)) { if (isInternal(l.href)) st.links_internal++; else if (/^https?:/i.test(l.href)) st.links_external++; } };
  const addText = (t) => { const s = stripTags(t).replace(/\s+/g, ' ').trim(); if (s) { texts.push(s); st.words += wordCount(s); } return s; };
  const hid = (text, want) => { let id = want || slugify(text, { max: 60 }) || 'seccion'; const base = id; let k = 2; while (seenIds.has(id)) id = base + '-' + k++; seenIds.add(id); return id; };
  const picture = (m, alt, { lazy = true, sizes = '(min-width: 900px) 760px, 100vw', cls = '' } = {}) => {
    if (!m) return ''; const w = m.w || 1200, h = m.h || 675; const a = `alt="${attr(alt || m.alt || '')}"`; const dims = `width="${w}" height="${h}"`; const ld = lazy ? 'loading="lazy" decoding="async"' : 'fetchpriority="high" decoding="async"';
    const srcs = (m.avif ? `<source type="image/avif" srcset="${attr(m.avif)}" sizes="${sizes}">` : '') + (m.webp ? `<source type="image/webp" srcset="${attr(m.webp)}" sizes="${sizes}">` : '');
    const style = m.lqip ? ` style="background:url(${m.lqip}) center/cover"` : '';
    return `<picture>${srcs}<img src="${attr(m.src)}"${m.srcset ? ` srcset="${attr(m.srcset)}" sizes="${sizes}"` : ''} ${a} ${dims} ${ld}${cls ? ` class="${cls}"` : ''}${style}></picture>`;
  };
  const resolveImg = (b) => { if (b.media) { const m = media(b.media); if (m) return { ...m, alt: b.alt || m.alt || '' }; return null; } if (b.src) return { src: b.src, w: b.w || 0, h: b.h || 0, alt: b.alt || '' }; return null; };
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]; if (!b) continue;
    switch (b.type) {
      case 'paragraph': { if (!b.html) break; st.paragraphs++; const s = addText(b.html); const n = wordCount(s); if (n > st.longest_paragraph) st.longest_paragraph = n; countLinks(b.html); out.push(`<p${b.lead ? ' class="bl-lead"' : ''}${b.align === 'center' ? ' style="text-align:center"' : ''}>${b.html}</p>`); break; }
      case 'heading': { const text = addText(b.html); const id = hid(text, b.anchor); st['h' + b.level]++; if (st.first_heading_at_word < 0) st.first_heading_at_word = st.words - wordCount(text); toc.push({ level: b.level, id, text }); headings.push({ level: b.level, text, id }); out.push(`<h${b.level} id="${id}">${b.html}</h${b.level}>`); break; }
      case 'list': { if (!b.items.length) break; st.lists++; for (const it of b.items) { addText(it); countLinks(it); } const tag = b.style === 'ol' ? 'ol' : 'ul'; out.push(`<${tag}${b.style === 'check' ? ' class="bl-check"' : ''}${b.start ? ` start="${b.start}"` : ''}>${b.items.map((it) => `<li>${it}</li>`).join('')}</${tag}>`); break; }
      case 'quote': { if (!b.html) break; st.quotes++; addText(b.html); countLinks(b.html); out.push(`<blockquote${b.url ? ` cite="${attr(b.url)}"` : ''}><p>${b.html}</p>${b.cite ? `<footer>— ${b.url ? `<a href="${attr(b.url)}" rel="noopener">${esc(b.cite)}</a>` : esc(b.cite)}</footer>` : ''}</blockquote>`); break; }
      case 'code': { st.code++; out.push(`<figure class="bl-code"><pre${b.lang ? ` data-lang="${attr(b.lang)}"` : ''}><code${b.lang ? ` class="language-${attr(b.lang)}"` : ''}>${esc(b.code)}</code></pre>${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>`); break; }
      case 'image': { const m = resolveImg(b); if (!m) break; st.images++; if (!(b.alt || '').trim()) st.images_no_alt++; images.push({ src: m.src, alt: b.alt || '', w: m.w, h: m.h, media: b.media || null, caption: b.caption ? stripTags(b.caption) : '' }); const lazy = imgN++ >= (ctx.lazyFrom == null ? 1 : ctx.lazyFrom); const sizes = b.width === 'full' ? '100vw' : b.width === 'wide' ? '(min-width: 1100px) 1040px, 100vw' : b.width === 'small' ? '(min-width: 700px) 420px, 100vw' : '(min-width: 900px) 760px, 100vw'; let pic = picture(m, b.alt, { lazy, sizes }); if (b.link) pic = `<a href="${attr(b.link)}"${/^https?:/i.test(b.link) ? ' rel="noopener"' : ''}>${pic}</a>`; if (b.caption) addText(b.caption); out.push(`<figure class="bl-img bl-w-${b.width || 'normal'}">${pic}${b.caption || b.credit ? `<figcaption>${b.caption || ''}${b.credit ? `<span class="bl-credit">${b.credit}</span>` : ''}</figcaption>` : ''}</figure>`); break; }
      case 'gallery': { const items = b.items.map((it) => ({ it, m: resolveImg(it) })).filter((x) => x.m); if (!items.length) break; st.images += items.length; for (const { it, m } of items) { images.push({ src: m.src, alt: it.alt || '', w: m.w, h: m.h, media: it.media || null }); if (!(it.alt || '').trim()) st.images_no_alt++; } out.push(`<div class="bl-gallery bl-cols-${b.columns}">${items.map(({ it, m }) => `<figure>${picture(m, it.alt, { lazy: true, sizes: `(min-width: 900px) ${Math.round(760 / b.columns)}px, 50vw` })}${it.caption ? `<figcaption>${it.caption}</figcaption>` : ''}</figure>`).join('')}</div>`); break; }
      case 'video': {
        st.videos++; let inner = ''; let v = null; let poster = b.poster ? media(b.poster) : null;
        if (b.media) { const m = media(b.media); if (!m) break; v = { provider: 'file', src: m.src, type: m.type || 'video/mp4', duration: m.duration }; if (!poster && m.poster) poster = m.poster; }
        else if (b.url) { v = parseVideoUrl(b.url); if (!v) break; }
        if (!v) break; videos.push({ ...v, caption: b.caption ? stripTags(b.caption) : '', title: b.title || '', transcript: !!b.transcript, poster: poster ? poster.src : v.poster || '' });
        if (v.provider === 'file') inner = `<video controls preload="metadata" playsinline${poster ? ` poster="${attr(poster.src)}"` : ''}${poster && poster.w ? ` width="${poster.w}" height="${poster.h}"` : ' width="1280" height="720"'}><source src="${attr(v.src)}" type="${attr(v.type)}">${T('read_more')}</video>`;
        else inner = `<div class="bl-lite" data-embed="${attr(v.provider)}" data-src="${attr(v.embed)}"><a class="bl-lite-a" href="${attr(v.watch)}" rel="noopener" target="_blank" aria-label="${attr(b.title || 'Vídeo')}">${poster || v.poster ? `<img src="${attr(poster ? poster.src : v.poster)}" alt="${attr(b.title || '')}" width="1280" height="720" loading="lazy" decoding="async">` : ''}<span class="bl-play" aria-hidden="true"></span></a></div>`;
        if (b.caption) addText(b.caption); if (b.transcript) addText(b.transcript);
        out.push(`<figure class="bl-video">${inner}${b.caption ? `<figcaption>${b.caption}</figcaption>` : ''}${b.transcript ? `<details class="bl-transcript"><summary>${esc(T('markdown_version') === 'x' ? '' : 'Transcripción')}</summary><div>${esc(b.transcript).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>').replace(/^/, '<p>').replace(/$/, '</p>')}</div></details>` : ''}</figure>`); break;
      }
      case 'audio': { const src = b.media ? (media(b.media) || {}).src : b.url; if (!src) break; st.videos++; if (b.caption) addText(b.caption); if (b.transcript) addText(b.transcript); out.push(`<figure class="bl-audio"><audio controls preload="none" src="${attr(src)}"></audio>${b.caption ? `<figcaption>${b.caption}</figcaption>` : ''}${b.transcript ? `<details class="bl-transcript"><summary>Transcripción</summary><div><p>${esc(b.transcript).replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p></div></details>` : ''}</figure>`); break; }
      case 'table': { if (!b.rows.length && !b.header.length) break; st.tables++; for (const c of b.header) addText(c); for (const r of b.rows) for (const c of r) { addText(c); countLinks(c); } const hl = b.highlight; out.push(`<div class="bl-table-wrap"><table class="bl-table${b.compact ? ' bl-compact' : ''}"${b.sortable ? ' data-sortable="1"' : ''}>${b.caption ? `<caption>${b.caption}</caption>` : ''}${b.header.length ? `<thead><tr>${b.header.map((c, i) => `<th scope="col"${hl === i + 1 ? ' class="bl-hl"' : ''}>${c}</th>`).join('')}</tr></thead>` : ''}<tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${c}</th>` : `<td${hl === i + 1 ? ' class="bl-hl"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); break; }
      case 'answer': { if (!b.html) break; st.has_answer = true; answer = addText(b.html); out.push(`<aside class="bl-answer" data-type="answer"><p class="bl-label">${esc(T('direct_answer'))}</p>${b.question ? `<p class="bl-q"><strong>${esc(b.question)}</strong></p>` : ''}<p class="bl-a">${b.html}</p></aside>`); break; }
      case 'keypoints': { if (!b.items.length) break; st.has_keypoints = true; keypoints = b.items.map((x) => stripTags(x)); for (const it of b.items) addText(it); out.push(`<aside class="bl-keypoints" data-type="keypoints"><p class="bl-label">${esc(b.title || T('key_points'))}</p><ul>${b.items.map((x) => `<li>${x}</li>`).join('')}</ul></aside>`); break; }
      case 'data': { if (!b.rows.length) break; st.has_data = true; data.push({ title: b.title, rows: b.rows.map((r) => r.map((c) => stripTags(c))), source: b.source || '', source_url: b.source_url || '', date: b.date || '', method: b.method ? stripTags(b.method) : '' }); addText(b.title); for (const r of b.rows) for (const c of r) addText(c); const head = b.header && b.header.length ? `<thead><tr>${b.header.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead>` : ''; const meta = [b.source ? `<span>${esc(T('source'))}: ${b.source_url ? `<a href="${attr(b.source_url)}" rel="noopener">${b.source}</a>` : b.source}</span>` : '', b.date ? `<span>${esc(T('date'))}: <time datetime="${attr(b.date)}">${esc(b.date)}</time></span>` : '', b.method ? `<span>${esc(T('method'))}: ${b.method}</span>` : ''].filter(Boolean).join(' · '); out.push(`<figure class="bl-data" data-type="data"><figcaption><span class="bl-label">${esc(T('own_data'))}</span>${b.title ? `<strong>${esc(b.title)}</strong>` : ''}</figcaption><table>${head}<tbody>${b.rows.map((r) => `<tr>${r.map((c, i) => i === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>${meta ? `<footer class="bl-data-meta">${meta}</footer>` : ''}${b.note ? `<p class="bl-note">${b.note}</p>` : ''}</figure>`); break; }
      case 'faq': { if (!b.items.length) break; st.has_faq = true; const items = b.items.map((x) => { addText(x.q); addText(x.a); countLinks(x.a); faq.push({ q: x.q, a: stripTags(x.a) }); const id = hid(x.q); return `<div class="bl-faq-item" id="${id}"><h3>${esc(x.q)}</h3><div class="bl-faq-a">${/<p[\s>]/.test(x.a) ? x.a : `<p>${x.a}</p>`}</div></div>`; }); const hidx = hid(b.title || T('faq')); toc.push({ level: 2, id: hidx, text: b.title || T('faq') }); headings.push({ level: 2, text: b.title || T('faq'), id: hidx }); st.h2++; out.push(`<section class="bl-faq" data-type="faq"><h2 id="${hidx}">${esc(b.title || T('faq'))}</h2>${items.join('')}</section>`); break; }
      case 'callout': { if (!b.html) break; st.callouts++; addText(b.html); countLinks(b.html); out.push(`<aside class="bl-callout bl-callout-${b.kind}" role="note">${b.title ? `<strong class="bl-callout-title">${esc(b.title)}</strong>` : ''}<div>${/<p[\s>]/.test(b.html) ? b.html : `<p>${b.html}</p>`}</div></aside>`); break; }
      case 'button': { st.buttons++; if (isInternal(b.url)) st.links_internal++; else if (/^https?:/i.test(b.url)) st.links_external++; out.push(`<p class="bl-cta${b.align === 'center' ? ' bl-center' : ''}"><a class="bl-btn bl-btn-${b.style}" href="${attr(b.url)}"${b.newtab ? ' target="_blank" rel="noopener"' : /^https?:/i.test(b.url) ? ' rel="noopener"' : ''}>${esc(b.label)}</a></p>`); break; }
      case 'divider': out.push('<hr>'); break;
      case 'embed': {
        if (b.html) { st.embeds++; out.push(`<figure class="bl-embed">${b.html}${b.caption ? `<figcaption>${b.caption}</figcaption>` : ''}</figure>`); break; }
        if (!b.url) break; const e = parseEmbedUrl(b.url); st.embeds++; embeds.push({ provider: e.provider, url: b.url }); let inner;
        if (e.kind === 'video') { videos.push({ provider: e.provider, id: e.id, title: b.title || '', poster: e.poster || '', watch: e.watch }); inner = `<div class="bl-lite" data-embed="${attr(e.provider)}" data-src="${attr(e.embed)}"><a class="bl-lite-a" href="${attr(e.watch)}" rel="noopener" target="_blank" aria-label="${attr(b.title || 'Vídeo')}">${e.poster ? `<img src="${attr(e.poster)}" alt="${attr(b.title || '')}" width="1280" height="720" loading="lazy" decoding="async">` : ''}<span class="bl-play" aria-hidden="true"></span></a></div>`; }
        else if (e.kind === 'iframe' && e.embed) inner = `<div class="bl-lite bl-lite-${attr(e.provider)}" data-embed="${attr(e.provider)}" data-src="${attr(e.embed)}" style="--bl-embed-h:${Number(e.height) || 400}px"><a class="bl-lite-a bl-lite-card" href="${attr(b.url)}" rel="noopener" target="_blank">${esc(b.title || b.url)}<span class="bl-lite-hint">${esc(T('read_more'))}</span></a></div>`;
        else inner = `<a class="bl-card" href="${attr(b.url)}" rel="noopener" target="_blank"><span class="bl-card-t">${esc(b.title || b.url)}</span><span class="bl-card-u">${esc((() => { try { return new URL(b.url).hostname; } catch { return b.url; } })())}</span></a>`;
        if (b.caption) addText(b.caption); out.push(`<figure class="bl-embed">${inner}${b.caption ? `<figcaption>${b.caption}</figcaption>` : ''}</figure>`); break;
      }
      case 'html': { if (!b.html) break; addText(b.html); countLinks(b.html); for (const im of U.images(b.html)) { st.images++; if (!(im.alt || '').trim()) st.images_no_alt++; images.push({ src: im.src, alt: im.alt || '' }); } out.push(`<div class="bl-html">${b.html}</div>`); break; }
      case 'toc': tocAt = out.length; tocTitle = b.title || ''; out.push('<!--bl:toc-->'); break;
      case 'newsletter': { st.has_newsletter = true; out.push(`<aside class="bl-news" data-type="newsletter"><form method="post" action="${attr(basePath)}/_sub" data-form="subscribe" class="bl-sub"><h3>${esc(b.title || T('subscribe'))}</h3><p>${esc(b.text || T('subscribe_text'))}</p><div class="bl-sub-row"><input type="email" name="email" required placeholder="${attr(T('email'))}" aria-label="${attr(T('email'))}" autocomplete="email"><button type="submit" class="bl-btn bl-btn-primary">${esc(T('subscribe_btn'))}</button></div><input type="hidden" name="lang" value="${attr(ctx.lang || 'es')}"><input type="text" name="website" class="bl-hp" tabindex="-1" autocomplete="off" aria-hidden="true"><p class="bl-sub-msg" aria-live="polite"></p></form></aside>`); break; }
      case 'steps': { if (!b.items.length) break; st.has_steps = true; const hidx = hid(b.title || T('steps')); st.h2++; toc.push({ level: 2, id: hidx, text: b.title || T('steps') }); headings.push({ level: 2, text: b.title || T('steps'), id: hidx }); out.push(`<section class="bl-steps" data-type="steps"><h2 id="${hidx}">${esc(b.title || T('steps'))}</h2><ol>${b.items.map((x, k) => { addText(x.title); addText(x.html); countLinks(x.html); const sid = hid(x.title || T('step') + ' ' + (k + 1)); return `<li id="${sid}"><h3>${esc(x.title || T('step') + ' ' + (k + 1))}</h3><div>${/<p[\s>]/.test(x.html) ? x.html : `<p>${x.html}</p>`}</div></li>`; }).join('')}</ol></section>`); break; }
    }
  }
  const tocHtml = toc.length >= 2 ? `<nav class="bl-toc" aria-label="${attr(T('toc'))}" data-type="toc"><p class="bl-label">${esc(tocTitle || T('in_this_article'))}</p><ol>${toc.filter((h) => h.level <= 3).map((h) => `<li class="bl-toc-l${h.level}"><a href="#${h.id}">${esc(h.text)}</a></li>`).join('')}</ol></nav>` : '';
  if (tocAt >= 0) out[tocAt] = tocHtml;
  const text = texts.join('\n');
  return { html: out.join('\n'), text, toc, tocHtml, stats: st, faq, answer, keypoints, data, images, videos, embeds, headings };
}
/** texto plano de un documento de bloques (sin render completo) */
export function plainText(blocks) { return render(blocks, { media: () => ({ src: '' }) }).text; }

/* ───────────────────────── HTML → bloques (importación y salida de la IA) ───────────────────────── */
const VOID = new Set(['br', 'hr', 'img', 'input', 'source', 'track', 'meta', 'link', 'wbr', 'embed', 'area', 'base', 'col', 'param']);
const BLOCKY = new Set(['p', 'div', 'section', 'article', 'aside', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'table', 'blockquote', 'pre', 'figure', 'hr', 'details', 'nav', 'header', 'footer', 'main', 'form', 'dl', 'iframe', 'video', 'audio']);
export function topLevel(html) {
  const s = String(html || ''); const out = []; const re = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g; let m; let i = 0; let depth = 0; let start = -1; let openEnd = -1; let startTag = null;
  const pushText = (t) => { const x = t.replace(/^\s+|\s+$/g, ''); if (x) out.push({ text: x }); };
  while ((m = re.exec(s))) {
    const full = m[0]; const tag = m[1].toLowerCase(); const closing = full.startsWith('</'); const selfC = /\/\s*>$/.test(full) || VOID.has(tag);
    if (depth === 0) { if (closing) { i = re.lastIndex; continue; } pushText(s.slice(i, m.index)); if (selfC) { out.push({ tag, attrs: full, inner: '', raw: full }); i = re.lastIndex; continue; } start = m.index; openEnd = re.lastIndex; startTag = tag; depth = 1; continue; }
    if (!closing && !selfC && tag === startTag) { if ((startTag === 'p' || startTag === 'li') && BLOCKY.has(tag)) { out.push({ tag: startTag, attrs: s.slice(start, openEnd), inner: s.slice(openEnd, m.index), raw: s.slice(start, m.index) }); start = m.index; openEnd = re.lastIndex; depth = 1; } else depth++; continue; }
    if (!closing && (startTag === 'p') && BLOCKY.has(tag) && tag !== 'p') { /* <p> sin cerrar seguido de un bloque: cierre implícito */ out.push({ tag: 'p', attrs: s.slice(start, openEnd), inner: s.slice(openEnd, m.index), raw: s.slice(start, m.index) }); if (selfC) { out.push({ tag, attrs: full, inner: '', raw: full }); depth = 0; i = re.lastIndex; continue; } start = m.index; openEnd = re.lastIndex; startTag = tag; depth = 1; continue; }
    if (closing && tag === startTag) { depth--; if (depth === 0) { out.push({ tag: startTag, attrs: s.slice(start, openEnd), inner: s.slice(openEnd, m.index), raw: s.slice(start, re.lastIndex) }); i = re.lastIndex; } }
  }
  if (depth > 0) out.push({ tag: startTag, attrs: s.slice(start, openEnd), inner: s.slice(openEnd), raw: s.slice(start) }); else pushText(s.slice(i));
  return out;
}
const getAttr = (tagStr, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tagStr || ''); return m ? decodeEntities(m[2] != null ? m[2] : m[3] != null ? m[3] : m[4]) : ''; };
const onlyTag = (inner, tag) => { const t = inner.replace(/<figcaption[\s\S]*?<\/figcaption>/i, '').replace(/<\/?(a|picture|source|noscript|span)\b[^>]*>/gi, '').trim(); return new RegExp('^<' + tag + '\\b[^>]*>(?:\\s*</' + tag + '>)?$', 'i').test(t); };
function imageFrom(raw, caption = '') { const src = getAttr(raw, 'data-src') || getAttr(raw, 'src') || (getAttr(raw, 'srcset') || '').split(',')[0].trim().split(/\s+/)[0]; if (!src || /^data:/.test(src)) return null; const b = { type: 'image', src, alt: getAttr(raw, 'alt'), caption: caption || getAttr(raw, 'title') || undefined }; const w = Number(getAttr(raw, 'width')), h = Number(getAttr(raw, 'height')); if (w && h) { b.w = w; b.h = h; } return b; }
function listItems(inner) { const items = []; for (const li of topLevel(inner)) { if (li.tag === 'li') { const sub = li.inner.replace(/<(ul|ol)\b[\s\S]*?<\/\1>/gi, (m) => '<br>' + topLevel(m)[0].inner.replace(/<li\b[^>]*>/gi, '• ').replace(/<\/li>/gi, '<br>')); items.push(sub.replace(/(<br>\s*)+$/, '')); } else if (li.text) items.push(li.text); } return items; }
function tableFrom(inner) { const header = []; const rows = []; const cells = (tr) => { const out = []; for (const c of topLevel(tr)) if (c.tag === 'td' || c.tag === 'th') out.push(c.inner.trim()); return out; }; const trs = []; const walk = (h) => { for (const x of topLevel(h)) { if (x.tag === 'tr') trs.push(x); else if (['thead', 'tbody', 'tfoot'].includes(x.tag)) walk(x.inner); } }; walk(inner); let first = true; for (const tr of trs) { const cs = cells(tr.inner); if (!cs.length) continue; if (first && /<th\b/i.test(tr.inner) && !/<td\b/i.test(tr.inner)) { header.push(...cs); first = false; continue; } first = false; rows.push(cs); } const cap = (/<caption[^>]*>([\s\S]*?)<\/caption>/i.exec(inner) || [])[1]; return { type: 'table', header, rows, caption: cap ? cap.trim() : undefined }; }
export function fromHtml(html, { h1To = 2 } = {}) {
  let s = String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, '').replace(/\r\n?/g, '\n');
  if (!/<(p|div|h[1-6]|ul|ol|table|blockquote|pre|figure)\b/i.test(s) && /\n\s*\n/.test(s)) s = s.split(/\n\s*\n/).map((x) => '<p>' + x.replace(/\n/g, '<br>') + '</p>').join('\n');
  const blocks = []; let inline = [];
  const flushInline = () => { if (inline.length) { const h = inline.join(' ').trim(); if (h) blocks.push({ type: 'paragraph', html: h }); inline = []; } };
  const push = (b) => { flushInline(); if (b) blocks.push(b); };
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.text) { inline.push(n.text); continue; }
      const t = n.tag; const cls = (getAttr(n.attrs, 'class') || '').toLowerCase();
      let m;
      if ((m = /^h([1-6])$/.exec(t))) { const lv = Number(m[1]) === 1 ? h1To : Number(m[1]); push({ type: 'heading', level: Math.min(4, Math.max(2, lv)), html: n.inner }); continue; }
      if (t === 'p') { if (onlyTag(n.inner, 'img')) { const im = /<img\b[^>]*>/i.exec(n.inner); push(imageFrom(im ? im[0] : '')); continue; } if (/<img\b/i.test(n.inner)) { const parts = n.inner.split(/(<img\b[^>]*>)/i); for (const part of parts) { if (/^<img\b/i.test(part)) push(imageFrom(part)); else if (stripTags(part).trim()) push({ type: 'paragraph', html: part }); } continue; } if (onlyTag(n.inner, 'iframe')) { const f = /<iframe\b[^>]*>/i.exec(n.inner); push({ type: 'embed', url: getAttr(f ? f[0] : '', 'src') }); continue; } if (/^\s*(<br\s*\/?>\s*|&nbsp;|\s)*$/i.test(n.inner)) continue; push({ type: 'paragraph', html: n.inner }); continue; }
      if (t === 'ul' || t === 'ol') { push({ type: 'list', style: t, items: listItems(n.inner), start: Number(getAttr(n.attrs, 'start')) || undefined }); continue; }
      if (t === 'blockquote') { const cite = (/<(cite|footer)[^>]*>([\s\S]*?)<\/\1>/i.exec(n.inner) || [])[2]; const body = n.inner.replace(/<(cite|footer)[^>]*>[\s\S]*?<\/\1>/gi, ''); push({ type: 'quote', html: stripTags(body).trim() ? body.replace(/<\/?p\b[^>]*>/gi, (x) => x.startsWith('</') ? '<br><br>' : '').replace(/(<br>\s*)+$/, '') : '', cite: cite ? stripTags(cite).replace(/^[—–-]\s*/, '') : undefined, url: getAttr(n.attrs, 'cite') || undefined }); continue; }
      if (t === 'pre') { const code = (/<code\b([^>]*)>([\s\S]*?)<\/code>/i.exec(n.inner)); const lang = ((/language-([\w+#-]+)/.exec((code ? code[1] : '') + ' ' + n.attrs) || [])[1]) || getAttr(n.attrs, 'data-lang'); push({ type: 'code', code: decodeEntities(stripTags((code ? code[2] : n.inner).replace(/<br\s*\/?>/gi, '\n'))), lang: lang || '' }); continue; }
      if (t === 'table') { push(tableFrom(n.inner)); continue; }
      if (t === 'hr') { push({ type: 'divider' }); continue; }
      if (t === 'img') { push(imageFrom(n.attrs)); continue; }
      if (t === 'iframe') { push({ type: 'embed', url: getAttr(n.attrs, 'src') }); continue; }
      if (t === 'video') { const src = getAttr(n.attrs, 'src') || getAttr((/<source\b[^>]*>/i.exec(n.inner) || [''])[0], 'src'); if (src) push({ type: 'video', url: src, poster: undefined }); continue; }
      if (t === 'audio') { const src = getAttr(n.attrs, 'src') || getAttr((/<source\b[^>]*>/i.exec(n.inner) || [''])[0], 'src'); if (src) push({ type: 'audio', url: src }); continue; }
      if (t === 'figure') { const cap = (/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/i.exec(n.inner) || [])[1] || ''; const imgs = n.inner.match(/<img\b[^>]*>/gi) || []; if (imgs.length > 1) { push({ type: 'gallery', items: imgs.map((im) => imageFrom(im)).filter(Boolean).map((b) => ({ src: b.src, alt: b.alt })) }); continue; } if (imgs.length === 1) { const b = imageFrom(imgs[0], cap.trim()); if (b) { const a = /<a\b[^>]*href="([^"]*)"/i.exec(n.inner); if (a && !/\.(jpe?g|png|webp|avif|gif)(\?|$)/i.test(a[1])) b.link = a[1]; push(b); } continue; } if (/<iframe\b/i.test(n.inner)) { push({ type: 'embed', url: getAttr((/<iframe\b[^>]*>/i.exec(n.inner) || [''])[0], 'src'), caption: cap.trim() || undefined }); continue; } if (/<video\b/i.test(n.inner)) { const src = getAttr((/<source\b[^>]*>/i.exec(n.inner) || [''])[0], 'src') || getAttr((/<video\b[^>]*>/i.exec(n.inner) || [''])[0], 'src'); if (src) push({ type: 'video', url: src, caption: cap.trim() || undefined }); continue; } if (/<blockquote\b/i.test(n.inner)) { walk(topLevel(n.inner)); continue; } if (/<pre\b/i.test(n.inner)) { walk(topLevel(n.inner)); continue; } if (/<table\b/i.test(n.inner)) { walk(topLevel(n.inner)); continue; } walk(topLevel(n.inner)); continue; }
      if (t === 'details') { const sum = (/<summary[^>]*>([\s\S]*?)<\/summary>/i.exec(n.inner) || [])[1] || ''; const body = n.inner.replace(/<summary[^>]*>[\s\S]*?<\/summary>/i, ''); const last = blocks[blocks.length - 1]; const item = { q: stripTags(sum).trim(), a: body.trim() }; if (last && last.type === 'faq' && !inline.length) last.items.push(item); else push({ type: 'faq', items: [item] }); continue; }
      if (t === 'div' || t === 'section' || t === 'article' || t === 'aside' || t === 'main' || t === 'header' || t === 'footer' || t === 'nav' || t === 'form' || t === 'dl') {
        if (/\b(answer|respuesta|tldr|tl-dr)\b/.test(cls)) { push({ type: 'answer', html: stripTags(n.inner).trim() ? n.inner.replace(/<\/?p\b[^>]*>/gi, ' ') : '' }); continue; }
        if (/\b(keypoints|key-points|takeaways|esencial|summary-box)\b/.test(cls)) { const items = listItems((/<(ul|ol)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(n.inner) || [])[2] || ''); if (items.length) { push({ type: 'keypoints', items }); continue; } }
        if (/\b(callout|alert|notice|warning|tip|note|info-box)\b/.test(cls)) { const kind = /warn|alert|danger/.test(cls) ? 'warn' : /tip|success/.test(cls) ? 'tip' : 'info'; push({ type: 'callout', kind, html: n.inner.replace(/<\/?(div|section)\b[^>]*>/gi, '') }); continue; }
        if (/\bfaq\b/.test(cls)) { const items = []; const kids = topLevel(n.inner); for (let k = 0; k < kids.length; k++) { const q = kids[k]; if (/^h[2-6]$/.test(q.tag || '') && kids[k + 1] && kids[k + 1].tag === 'p') { items.push({ q: stripTags(q.inner).trim(), a: kids[k + 1].inner }); k++; } } if (items.length) { push({ type: 'faq', items }); continue; } }
        if (/<(p|div|h[1-6]|ul|ol|table|blockquote|pre|figure|img|iframe|section|article|details|hr)\b/i.test(n.inner)) { flushInline(); walk(topLevel(n.inner)); continue; }
        if (stripTags(n.inner).trim()) push({ type: 'paragraph', html: n.inner }); continue;
      }
      inline.push(n.raw || n.inner || '');
    }
  };
  walk(topLevel(s)); flushInline();
  return normBlocks(blocks);
}
export function fromMarkdown(md) { return fromHtml(U.mdToHtml(md)); }
/** la IA devuelve a veces {blocks:[...]} y otras HTML/Markdown: unificar */
export function coerceBlocks(input) { if (Array.isArray(input)) return normBlocks(input); if (input && Array.isArray(input.blocks)) return normBlocks(input.blocks); const s = String(input || ''); if (!s.trim()) return []; if (/<(p|h[1-6]|ul|ol|div|table|blockquote)\b/i.test(s)) return fromHtml(s); return fromMarkdown(s); }
/** ids de medios usados en un documento */
export function mediaIds(blocks) { const ids = new Set(); for (const b of blocks || []) { if (b.media) ids.add(b.media); if (b.poster) ids.add(b.poster); if (Array.isArray(b.items)) for (const it of b.items) if (it && it.media) ids.add(it.media); } return [...ids]; }
/** primer párrafo útil / respuesta directa para el extracto automático */
export function autoExcerpt(blocks, max = 160) { const ans = (blocks || []).find((b) => b.type === 'answer' && b.html); if (ans) return U.excerptOf(stripTags(ans.html), max); const p = (blocks || []).find((b) => b.type === 'paragraph' && wordCount(stripTags(b.html)) >= 8); return p ? U.excerptOf(stripTags(p.html), max) : ''; }
export default { TYPES, LIMITS, normBlock, normBlocks, parseVideoUrl, parseEmbedUrl, render, plainText, topLevel, fromHtml, fromMarkdown, coerceBlocks, mediaIds, autoExcerpt };
