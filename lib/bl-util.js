// lib/bl-util.js — Bytgon Blog 2 · v196 · utilidades compartidas del blog (sin dependencias)
// =====================================================================
// Texto seguro, slugs en español, fechas, lectura, HTML (escape, texto plano, saneado por lista blanca, títulos con ancla),
// Markdown básico → HTML, estimación de anchura en píxeles (títulos y descripciones), sílabas y legibilidad en español e inglés.
// Reutiliza lo ya probado en Analytics 2 (lib/an-util.js) y añade lo propio del blog.
// =====================================================================
import crypto from 'node:crypto';
import U, { S, num, esc, readJson, writeJson, newId, nowIso, hmac, safeEq } from './an-util.js';

export { S, num, esc, readJson, writeJson, newId, nowIso, hmac, safeEq };
export const uid = (p = '') => p + Date.now().toString(36) + crypto.randomBytes(4).toString('hex');
export const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
export const round = (n, d = 0) => Math.round(num(n) * Math.pow(10, d)) / Math.pow(10, d);
export const sha1 = (s) => crypto.createHash('sha1').update(String(s)).digest('hex');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ───────── slugs (español y multilingüe) ───────── */
const SLUG_MAP = { ñ: 'n', ç: 'c', ß: 'ss', æ: 'ae', ø: 'o', œ: 'oe', ł: 'l', đ: 'd', þ: 'th', '&': ' y ', '+': ' mas ', '@': ' a ', '€': ' euros ', $: ' dolares ', '%': ' por ciento ' };
export function slugify(s, { max = 90, keepStop = true } = {}) {
  let t = String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  t = t.replace(/[ñçßæøœłđþ&+@€$%]/g, (c) => SLUG_MAP[c] || c);
  t = t.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-{2,}/g, '-');
  if (!keepStop) t = t.split('-').filter((w) => !STOP_ES.has(w) && !STOP_EN.has(w)).join('-') || t;
  if (t.length > max) { t = t.slice(0, max); t = t.replace(/-[^-]*$/, '') || t; }
  return t;
}
/** slug corto para SEO: quita palabras vacías y deja ≤ 6 palabras con sentido */
const SLUG_KEEP = new Set(['como', 'que', 'cuando', 'donde', 'cual', 'cuales', 'quien', 'cuanto', 'porque', 'es', 'no', 'sin', 'vs', 'how', 'to', 'what', 'when', 'where', 'why', 'which', 'who', 'not', 'is']);
export function seoSlug(title, { max = 7 } = {}) { const words = slugify(title).split('-').filter(Boolean); const keep = words.filter((w) => SLUG_KEEP.has(w) || (!STOP_ES.has(w) && !STOP_EN.has(w) && w.length > 1)); const base = (keep.length >= 2 ? keep : words).slice(0, max); return base.join('-') || 'articulo'; }

/* ───────── fechas ───────── */
export const iso = (d = Date.now()) => new Date(d).toISOString();
export function fmtDate(d, lang = 'es', tz = 'Europe/Madrid', opts = {}) { try { return new Intl.DateTimeFormat(lang, { timeZone: tz, dateStyle: 'long', ...opts }).format(new Date(d)); } catch { return String(d).slice(0, 10); } }
export function fmtDateShort(d, lang = 'es', tz = 'Europe/Madrid') { try { return new Intl.DateTimeFormat(lang, { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d)); } catch { return String(d).slice(0, 10); } }
export function isoWithTz(d, tz = 'Europe/Madrid') {
  /* ISO 8601 con desfase horario de la zona de la web (Google recomienda incluir la zona) */
  try { const dt = new Date(d); const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'longOffset' }).formatToParts(dt); const g = (t) => (p.find((x) => x.type === t) || {}).value || ''; let off = g('timeZoneName').replace('GMT', '') || '+00:00'; if (off === '' || off === 'Z') off = '+00:00'; if (/^[+-]\d{2}$/.test(off)) off += ':00'; return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}${off}`; } catch { return iso(d); }
}
export const daysAgo = (d) => (Date.now() - new Date(d).getTime()) / 86400e3;
export function rfc822(d) { return new Date(d).toUTCString(); }

/* ───────── palabras vacías ───────── */
export const STOP_ES = new Set('a al algo alguna algunas alguno algunos ante antes aquel aquella aquellas aquellos aqui asi aun aunque bajo bien cada casi como con contra cual cuales cuando cuanto de del desde donde dos e el ella ellas ellos en entre era eran es esa esas ese eso esos esta estaba estaban estamos estan estar estas este esto estos fue fueron ha habia han hasta hay la las le les lo los mas me mi mis mientras muy nada ni no nos nosotros o os otra otras otro otros para pero poco por porque que quien quienes se sea sean segun ser si sin sino sobre solo son su sus tal tambien tan tanto te tener tiene tienen toda todas todo todos tras tu tus un una unas uno unos y ya yo'.split(' '));
export const STOP_EN = new Set('a an and are as at be been but by for from has have how in is it its of on or that the this to was were what when where which who why will with you your'.split(' '));
export const isStop = (w, lang = 'es') => (lang === 'en' ? STOP_EN : STOP_ES).has(String(w).toLowerCase()) || STOP_ES.has(String(w).toLowerCase());

/* ───────── HTML ───────── */
export const stripTags = (html) => String(html || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|blockquote|section|article|figcaption|td|th)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
export const words = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z0-9ñ]+(?:[-'][a-z0-9ñ]+)*/g) || [];
export const wordCount = (text) => (String(text || '').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || []).length;
export const sentences = (text) => String(text || '').replace(/\s+/g, ' ').split(/(?<=[.!?…])\s+(?=[A-ZÁÉÍÓÚÑ¿¡"“(])|\n+/).map((s) => s.trim()).filter((s) => s.length > 1);
export function readingTime(text, wpm = 220) { const n = wordCount(text); return { words: n, minutes: Math.max(1, Math.round(n / wpm)) }; }
export function excerptOf(text, max = 160) { const t = String(text || '').replace(/\s+/g, ' ').trim(); if (t.length <= max) return t; const cut = t.slice(0, max); const i = cut.lastIndexOf(' '); return (i > max * 0.6 ? cut.slice(0, i) : cut).replace(/[,;:.\-–—]+$/, '') + '…'; }
export function decodeEntities(s) { return String(s || '').replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' }[k])); }
export function attr(s) { return esc(s).replace(/\n/g, ' '); }

/* saneado por lista blanca: etiquetas y atributos permitidos en el cuerpo de un artículo; href/src seguros; rel en externos */
const ALLOWED = { a: ['href', 'title', 'rel', 'target', 'class', 'id', 'aria-label', 'download'], abbr: ['title'], b: [], strong: [], i: [], em: [], u: [], s: [], del: ['datetime'], ins: ['datetime'], mark: [], small: [], sup: [], sub: [], code: ['class'], kbd: [], pre: ['class', 'data-lang'], br: [], hr: [], p: ['class', 'id'], div: ['class', 'id', 'role', 'aria-label', 'data-block', 'data-type', 'data-src', 'data-id'], span: ['class', 'id', 'aria-label', 'data-type'], blockquote: ['cite', 'class'], q: ['cite'], cite: [], h1: ['id', 'class'], h2: ['id', 'class'], h3: ['id', 'class'], h4: ['id', 'class'], h5: ['id', 'class'], h6: ['id', 'class'], ul: ['class'], ol: ['class', 'start', 'type', 'reversed'], li: ['class', 'value'], dl: [], dt: [], dd: [], table: ['class'], thead: [], tbody: [], tfoot: [], tr: [], th: ['scope', 'colspan', 'rowspan', 'class'], td: ['colspan', 'rowspan', 'class'], caption: [], figure: ['class', 'id'], figcaption: ['class'], img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding', 'class', 'srcset', 'sizes', 'fetchpriority', 'style'], picture: [], source: ['src', 'srcset', 'type', 'media', 'sizes'], video: ['src', 'poster', 'controls', 'muted', 'loop', 'autoplay', 'playsinline', 'preload', 'width', 'height', 'class'], audio: ['src', 'controls', 'preload', 'class'], track: ['src', 'kind', 'srclang', 'label', 'default'], iframe: ['src', 'title', 'width', 'height', 'allow', 'allowfullscreen', 'loading', 'referrerpolicy', 'class', 'frameborder'], details: ['open', 'class'], summary: [], section: ['class', 'id', 'aria-label'], article: ['class'], aside: ['class', 'aria-label'], time: ['datetime'], button: ['type', 'class', 'data-action', 'aria-label'], input: ['type', 'name', 'placeholder', 'required', 'class', 'aria-label', 'autocomplete'], form: ['action', 'method', 'class', 'data-form'], label: ['for', 'class'], address: [], nav: ['class', 'aria-label'], svg: ['viewBox', 'width', 'height', 'class', 'aria-hidden', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'xmlns'], path: ['d', 'fill', 'stroke'], circle: ['cx', 'cy', 'r', 'fill', 'stroke'], rect: ['x', 'y', 'width', 'height', 'rx', 'fill', 'stroke'], line: ['x1', 'y1', 'x2', 'y2', 'stroke'], polyline: ['points', 'fill', 'stroke'], polygon: ['points', 'fill', 'stroke'], use: ['href'] };
const IFRAME_HOSTS = ['www.youtube-nocookie.com', 'www.youtube.com', 'player.vimeo.com', 'open.spotify.com', 'w.soundcloud.com', 'www.google.com', 'maps.google.com', 'codepen.io', 'bandcamp.com', 'embed.music.apple.com', 'platform.twitter.com', 'www.instagram.com', 'www.tiktok.com', 'www.figma.com', 'docs.google.com'];
const URL_OK = (v, { allowData = false } = {}) => { const s = String(v || '').trim(); if (!s) return ''; if (/^(https?:)?\/\//i.test(s) || /^[/#?.]/.test(s) || /^mailto:|^tel:/i.test(s)) return s; if (allowData && /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml);base64,/i.test(s)) return s; if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return ''; return s; };
export function sanitizeHtml(html, { allowIframes = true, allowData = false, extraTags = null } = {}) {
  let out = String(html || '');
  out = out.replace(/<!--[\s\S]*?-->/g, '').replace(/<\?[\s\S]*?\?>/g, '').replace(/<(script|style|object|embed|applet|meta|link|base|noscript|template)\b[\s\S]*?(<\/\1\s*>|\/>)/gi, '');
  out = out.replace(/<iframe\b([^>]*)>[\s\S]*?<\/iframe\s*>|<iframe\b([^>]*)\/?>/gi, (m, a1, a2) => { const src = decodeEntities((/\ssrc\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(a1 || a2 || '') || []).slice(2).find(Boolean) || ''); let okHost = false; try { okHost = allowIframes && IFRAME_HOSTS.includes(new URL(src, 'https://x').hostname); } catch {} return okHost ? m : ''; });
  const allow = extraTags ? { ...ALLOWED, ...extraTags } : ALLOWED;
  out = out.replace(/<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^>]*)?)\s*(\/?)>/g, (m, tag, attrs, selfClose) => {
    const t = tag.toLowerCase(); const closing = m.startsWith('</');
    if (!allow[t]) return '';
    if (closing) return '</' + t + '>';
    const keep = [];
    const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g; let a;
    while ((a = re.exec(attrs || ''))) {
      const name = a[1].toLowerCase(); let val = a[3] != null ? a[3] : a[4] != null ? a[4] : a[5] != null ? a[5] : '';
      if (name.startsWith('on')) continue; if (!allow[t].includes(name) && !(name === 'style' && t === 'img')) continue;
      val = decodeEntities(val);
      if (name === 'href' || name === 'src' || name === 'poster' || name === 'cite' || name === 'action') { val = URL_OK(val, { allowData: allowData && t === 'img' }); if (!val) continue; if (t === 'iframe') { try { const h = new URL(val, 'https://x').hostname; if (!allowIframes || !IFRAME_HOSTS.includes(h)) return ''; } catch { return ''; } } }
      if (name === 'srcset') { val = val.split(',').map((x) => x.trim()).filter((x) => URL_OK(x.split(/\s+/)[0])).join(', '); if (!val) continue; }
      if (name === 'style' && t === 'img') { if (!/^(\s*(aspect-ratio|width|height|max-width|object-fit|object-position|background(-color)?|--[a-z-]+)\s*:\s*[^;{}<>]+;?\s*)+$/i.test(val)) continue; }
      if (name === 'target' && val !== '_blank') continue;
      if (name === 'class') val = val.split(/\s+/).filter((c) => /^[a-zA-Z_][\w-]*$/.test(c)).join(' ');
      if (name === 'id') val = val.replace(/[^\w-]/g, '');
      keep.push(name + '="' + attr(val) + '"');
    }
    if (t === 'a') { const href = (keep.find((k) => k.startsWith('href=')) || ''); if (/^href="(https?:)?\/\//.test(href) && !keep.some((k) => k.startsWith('rel='))) keep.push('rel="noopener"'); if (keep.some((k) => k === 'target="_blank"') && !keep.some((k) => /rel=".*noopener/.test(k))) { const i = keep.findIndex((k) => k.startsWith('rel=')); if (i >= 0) keep[i] = keep[i].replace(/"$/, ' noopener"'); else keep.push('rel="noopener"'); } }
    if (t === 'iframe') { if (!keep.some((k) => k.startsWith('loading='))) keep.push('loading="lazy"'); if (!keep.some((k) => k.startsWith('referrerpolicy='))) keep.push('referrerpolicy="strict-origin-when-cross-origin"'); }
    if (t === 'img' && !keep.some((k) => k.startsWith('alt='))) keep.push('alt=""');
    const self = ['br', 'hr', 'img', 'source', 'track', 'input', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use'].includes(t) || selfClose;
    return '<' + t + (keep.length ? ' ' + keep.join(' ') : '') + (self && ['br', 'hr', 'img', 'source', 'track', 'input', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use'].includes(t) ? '>' : '>');
  });
  return out;
}
/** inline: solo marcas de texto (negrita, cursiva, enlace, código, marca, sup/sub, salto) */
export function sanitizeInline(html) { return sanitizeHtml(html, { allowIframes: false, extraTags: null }).replace(/<\/?(p|div|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|blockquote|section|article|figure|figcaption|pre|img|video|audio|iframe|hr|details|summary|form|input|button|label|nav|aside|dl|dt|dd|picture|source|svg|path|circle|rect|line|polyline|polygon|use|time|address|caption|tfoot|q|cite|abbr|kbd|track)\b[^>]*>/gi, ''); }

/** títulos del HTML (h2-h4) con id de ancla único; devuelve { html, toc:[{level,id,text}] } */
export function headingsWithIds(html, { min = 2, max = 4 } = {}) {
  const toc = []; const seen = new Set();
  const out = String(html || '').replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/gi, (m, lv, attrs, inner) => {
    const level = Number(lv); if (level < min || level > max) return m;
    const text = stripTags(inner).replace(/\s+/g, ' ').trim(); let id = (/\sid="([^"]+)"/.exec(attrs) || [])[1] || slugify(text, { max: 60 }) || 'seccion';
    let base = id, k = 2; while (seen.has(id)) id = base + '-' + k++; seen.add(id);
    toc.push({ level, id, text }); const rest = attrs.replace(/\sid="[^"]*"/, '');
    return `<h${lv}${rest} id="${id}">${inner}</h${lv}>`;
  });
  return { html: out, toc };
}
export function headings(html) { const out = []; String(html || '').replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, lv, inner) => { out.push({ level: Number(lv), text: stripTags(inner).replace(/\s+/g, ' ').trim() }); return m; }); return out; }
export function paragraphs(html) { const out = []; String(html || '').replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (m, inner) => { const t = stripTags(inner).replace(/\s+/g, ' ').trim(); if (t) out.push(t); return m; }); return out; }
export function links(html) { const out = []; const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi; let m; while ((m = re.exec(String(html || '')))) { const href = (/\shref="([^"]*)"/i.exec(m[1]) || [])[1] || ''; const rel = (/\srel="([^"]*)"/i.exec(m[1]) || [])[1] || ''; out.push({ href, text: stripTags(m[2]).trim(), rel }); } return out; }
export function images(html) { const out = []; const re = /<img\b([^>]*)>/gi; let m; while ((m = re.exec(String(html || '')))) { const g = (n) => (new RegExp('\\s' + n + '="([^"]*)"', 'i').exec(m[1]) || [])[1]; out.push({ src: g('src') || '', alt: g('alt'), width: g('width'), height: g('height') }); } return out; }

/* ───────── Markdown básico → HTML (importación y escritura rápida) ───────── */
export function mdToHtml(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n'); const out = []; let i = 0; const inline = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>').replace(/`([^`]+)`/g, '<code>$1</code>').replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (m, alt, src, title) => `<img src="${attr(src)}" alt="${attr(alt)}"${title ? ` title="${attr(title)}"` : ''}>`).replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, href) => `<a href="${attr(href)}">${t}</a>`).replace(/~~([^~]+)~~/g, '<s>$1</s>').replace(/==([^=]+)==/g, '<mark>$1</mark>');
  while (i < lines.length) {
    const l = lines[i];
    if (/^\s*$/.test(l)) { i++; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(l))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (/^```/.test(l)) { const lang = l.replace(/^```\s*/, '').trim(); const buf = []; i++; while (i < lines.length && !/^```/.test(lines[i])) buf.push(lines[i++]); i++; out.push(`<pre${lang ? ` data-lang="${attr(lang)}"` : ''}><code>${esc(buf.join('\n'))}</code></pre>`); continue; }
    if (/^>\s?/.test(l)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(`<blockquote>${mdToHtml(buf.join('\n'))}</blockquote>`); continue; }
    if (/^\s*[-*+]\s+/.test(l)) { const items = []; while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*+]\s+/, '')); out.push('<ul>' + items.map((x) => `<li>${inline(x)}</li>`).join('') + '</ul>'); continue; }
    if (/^\s*\d+[.)]\s+/.test(l)) { const items = []; while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+[.)]\s+/, '')); out.push('<ol>' + items.map((x) => `<li>${inline(x)}</li>`).join('') + '</ol>'); continue; }
    if (/^\|/.test(l) && i + 1 < lines.length && /^\|?\s*:?-{2,}/.test(lines[i + 1])) { const rows = []; while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]); const cells = (r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()); const head = cells(rows[0]); const body = rows.slice(2).map(cells); out.push('<table><thead><tr>' + head.map((c) => `<th>${inline(c)}</th>`).join('') + '</tr></thead><tbody>' + body.map((r) => '<tr>' + r.map((c) => `<td>${inline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table>'); continue; }
    if ((m = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)\s*$/.exec(l))) { out.push(`<figure><img src="${attr(m[2])}" alt="${attr(m[1])}">${m[3] ? `<figcaption>${esc(m[3])}</figcaption>` : ''}</figure>`); i++; continue; }
    const buf = []; while (i < lines.length && !/^\s*$/.test(lines[i]) && !/^(#{1,6}\s|```|>\s?|\s*[-*+]\s|\s*\d+[.)]\s|\|)/.test(lines[i])) buf.push(lines[i++]);
    if (buf.length) out.push(`<p>${inline(buf.join(' '))}</p>`); else i++;
  }
  return out.join('\n');
}
/** HTML → Markdown (para la versión .md de cada artículo y llms-full.txt) */
export function htmlToMd(html) {
  let s = String(html || '');
  s = s.replace(/<pre([^>]*)>\s*<code[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, (m, attrs, code) => '\n```' + ((/data-lang="([^"]*)"/.exec(attrs) || [])[1] || '') + '\n' + decodeEntities(stripTags(code.replace(/<br\s*\/?>/gi, '\n'))) + '\n```\n');
  s = s.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (m, lv, inner) => '\n' + '#'.repeat(Number(lv)) + ' ' + stripTags(inner) + '\n');
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (m, inner) => '- ' + stripTags(inner.replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, '*$2*').replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')) + '\n');
  s = s.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (m, inner) => '\n' + stripTags(inner).split('\n').map((x) => '> ' + x).join('\n') + '\n');
  s = s.replace(/<figure[^>]*>[\s\S]*?<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*>[\s\S]*?<\/figure>/gi, (m, src, alt) => `\n![${decodeEntities(alt)}](${src})\n`).replace(/<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"[^>]*>/gi, (m, src, alt) => `![${decodeEntities(alt)}](${src})`);
  s = s.replace(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, href, t) => `[${stripTags(t)}](${href})`).replace(/<(strong|b)>([\s\S]*?)<\/\1>/gi, '**$2**').replace(/<(em|i)>([\s\S]*?)<\/\1>/gi, '*$2*').replace(/<code>([\s\S]*?)<\/code>/gi, '`$1`');
  s = s.replace(/<table[\s\S]*?<\/table>/gi, (t) => { const rows = []; t.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/gi, (m, r) => { const cells = []; r.replace(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi, (mm, c) => { cells.push(stripTags(c).replace(/\|/g, '\\|')); return mm; }); rows.push(cells); return m; }); if (!rows.length) return ''; const w = rows[0].length; return '\n| ' + rows[0].join(' | ') + ' |\n|' + ' --- |'.repeat(w) + '\n' + rows.slice(1).map((r) => '| ' + r.join(' | ') + ' |').join('\n') + '\n'; });
  s = s.replace(/<hr\s*\/?>/gi, '\n---\n').replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>|<\/div>|<\/section>|<\/figure>/gi, '\n\n');
  s = stripTags(s).replace(/\n{3,}/g, '\n\n').trim();
  return s;
}

/* ───────── anchura en píxeles (Google: título ≈ 580 px a 20 px Arial, descripción ≈ 920 px a 14 px) ───────── */
const W20 = { ' ': 5.6, '!': 5.6, '"': 7.1, '#': 11.1, $: 11.1, '%': 17.8, '&': 13.3, "'": 3.8, '(': 6.7, ')': 6.7, '*': 7.8, '+': 11.7, ',': 5.6, '-': 6.7, '.': 5.6, '/': 5.6, 0: 11.1, 1: 11.1, 2: 11.1, 3: 11.1, 4: 11.1, 5: 11.1, 6: 11.1, 7: 11.1, 8: 11.1, 9: 11.1, ':': 5.6, ';': 5.6, '<': 11.7, '=': 11.7, '>': 11.7, '?': 11.1, '@': 20.3, A: 13.3, B: 13.3, C: 14.4, D: 14.4, E: 13.3, F: 12.2, G: 15.6, H: 14.4, I: 5.6, J: 10, K: 13.3, L: 11.1, M: 16.7, N: 14.4, O: 15.6, P: 13.3, Q: 15.6, R: 14.4, S: 13.3, T: 12.2, U: 14.4, V: 13.3, W: 18.9, X: 13.3, Y: 13.3, Z: 12.2, '[': 5.6, '\\': 5.6, ']': 5.6, '^': 9.4, _: 11.1, a: 11.1, b: 11.1, c: 10, d: 11.1, e: 11.1, f: 5.6, g: 11.1, h: 11.1, i: 4.4, j: 4.4, k: 10, l: 4.4, m: 16.7, n: 11.1, o: 11.1, p: 11.1, q: 11.1, r: 6.7, s: 10, t: 5.6, u: 11.1, v: 10, w: 14.4, x: 10, y: 10, z: 10, '|': 5.2, '·': 6.7, '–': 11.1, '—': 20, '¿': 12.2, '¡': 6.7 };
export function pixelWidth(str, fontPx = 20) { let w = 0; for (const ch of String(str || '')) { const base = W20[ch]; const n = base != null ? base : /[A-ZÁÉÍÓÚÑÜ]/.test(ch) ? 13.3 : /[a-záéíóúñü]/.test(ch) ? 11.1 : 11.1; w += n; } return Math.round(w * (fontPx / 20)); }
export const TITLE_PX_MAX = 580; export const DESC_PX_MAX = 920;

/* ───────── sílabas y legibilidad ───────── */
const VOW = 'aeiouáéíóúü'; const STRONG = 'aeoáéóíú';
export function syllablesEs(word) {
  const w = String(word || '').toLowerCase().replace(/[^a-záéíóúüñ]/g, ''); if (!w) return 0; let n = 0, i = 0;
  while (i < w.length) { if (VOW.includes(w[i])) { n++; let j = i + 1; while (j < w.length && VOW.includes(w[j])) { const a = w[j - 1], b = w[j]; const hiatus = (STRONG.includes(a) && STRONG.includes(b)) || /[íú]/.test(a) || /[íú]/.test(b); if (hiatus) n++; j++; } i = j; } else i++; }
  return Math.max(1, n);
}
export function syllablesEn(word) { const w = String(word || '').toLowerCase().replace(/[^a-z]/g, ''); if (!w) return 0; if (w.length <= 3) return 1; let s = (w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '').match(/[aeiouy]{1,2}/g) || []).length; return Math.max(1, s); }
/** Fernández-Huerta (español) o Flesch (inglés): 0-100 (más alto = más fácil) con etiqueta */
export function readability(text, lang = 'es') {
  const ws = (String(text || '').match(/[\p{L}]+(?:['’-][\p{L}]+)*/gu) || []); const sents = Math.max(1, sentences(text).length); const nw = Math.max(1, ws.length);
  const syl = ws.reduce((a, w) => a + (lang === 'en' ? syllablesEn(w) : syllablesEs(w)), 0);
  const P = (syl / nw) * 100; const F = nw / sents;
  const score = lang === 'en' ? 206.835 - 1.015 * F - 84.6 * (syl / nw) : 206.84 - 0.6 * P - 1.02 * F;
  const sc = Math.round(clamp(score, 0, 100));
  const label = sc >= 90 ? 'muy fácil' : sc >= 80 ? 'fácil' : sc >= 70 ? 'bastante fácil' : sc >= 60 ? 'normal' : sc >= 50 ? 'algo difícil' : sc >= 30 ? 'difícil' : 'muy difícil';
  const longS = sentences(text).filter((s) => wordCount(s) > 30).length;
  return { score: sc, label, words: nw, sentences: sents, avg_sentence: round(F, 1), syllables_per_word: round(syl / nw, 2), long_sentences: longS, long_pct: round((longS / sents) * 100, 0) };
}
/** frases en voz pasiva (aprox.): "fue/fueron/ha sido/han sido + participio", "se + verbo 3ª persona" cuenta como impersonal, no se penaliza igual */
export function passiveCount(text, lang = 'es') { const t = String(text || '').toLowerCase(); if (lang === 'en') return (t.match(/\b(is|are|was|were|be|been|being)\s+(\w+ed|\w+en)\b/g) || []).length; return (t.match(/\b(fue|fueron|es|son|era|eran|ha sido|han sido|había sido|habían sido|será|serán|sido)\s+\w+(ado|ada|ados|adas|ido|ida|idos|idas)\b/g) || []).length; }
export const TRANSITIONS_ES = ['además', 'sin embargo', 'por tanto', 'por lo tanto', 'en cambio', 'por ejemplo', 'es decir', 'en resumen', 'primero', 'después', 'finalmente', 'también', 'aunque', 'porque', 'así que', 'en consecuencia', 'de hecho', 'en primer lugar', 'por último', 'mientras', 'incluso', 'no obstante', 'en definitiva', 'asimismo', 'por eso'];
export function transitionRate(text) { const ss = sentences(text); if (!ss.length) return 0; const n = ss.filter((s) => { const l = s.toLowerCase(); return TRANSITIONS_ES.some((t) => l.includes(t)); }).length; return round((n / ss.length) * 100, 0); }

/* ───────── números, fechas y entidades (señales de concreción) ───────── */
export function concreteSignals(text) { const t = String(text || ''); const numbers = (t.match(/(?<![\w.])\d{1,3}(?:[.,]\d{3})*(?:[.,]\d+)?\s?(%|€|\$|km|kg|ms|s\b|h\b|min\b|mb|gb|px|millones|miles)?/gi) || []).length; const years = (t.match(/\b(19|20)\d{2}\b/g) || []).length; const dates = (t.match(/\b\d{1,2}\s+de\s+[a-záéíóú]+(?:\s+de\s+\d{4})?\b|\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gi) || []).length; const entities = new Set((t.match(/\b(?:[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?:\s+(?:de|del|la|y|&)?\s*[A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)+|[A-Z][a-zA-Z]+\s?\d+(?:\.\d+)?)\b/g) || []).filter((e) => !/^(En|El|La|Los|Las|Un|Una|Por|Para|Con|Sin|Si|No|Es|Son|Cuando|Donde|Como|Qué|Cómo|Cuál|Hay)\b/.test(e))); return { numbers, years, dates, entities: [...entities].slice(0, 40), score: Math.min(10, numbers + years + dates + entities.size) }; }
/** términos frecuentes (sin vacías) para sugerir palabras clave */
export function termFrequency(text, { lang = 'es', min = 3, top = 25 } = {}) { const ws = words(text).filter((w) => w.length >= min && !isStop(w, lang) && !/^\d+$/.test(w)); const uni = {}; const bi = {}; for (let i = 0; i < ws.length; i++) { uni[ws[i]] = (uni[ws[i]] || 0) + 1; if (i + 1 < ws.length) { const b = ws[i] + ' ' + ws[i + 1]; bi[b] = (bi[b] || 0) + 1; } } const rows = (m, minN) => Object.entries(m).filter(([, n]) => n >= minN).sort((a, b) => b[1] - a[1]).slice(0, top).map(([k, n]) => ({ term: k, n })); return { unigrams: rows(uni, 2), bigrams: rows(bi, 2), total: ws.length }; }
export function keywordDensity(text, kw) { const k = normalize(kw); if (!k) return { count: 0, density: 0 }; const t = normalize(text); const n = t.split(k).length - 1; const total = Math.max(1, wordCount(text)); const kwWords = k.split(' ').length; return { count: n, density: round(((n * kwWords) / total) * 100, 2) }; }
export const normalize = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9ñ\s]/g, ' ').replace(/\s+/g, ' ').trim();
export const includesNorm = (hay, needle) => !!normalize(needle) && normalize(hay).includes(normalize(needle));

/* ───────── duplicados (tejas de 5 palabras, Jaccard) ───────── */
export function shingles(text, k = 5) { const ws = words(text); const out = new Set(); for (let i = 0; i + k <= ws.length; i++) out.add(ws.slice(i, i + k).join(' ')); return out; }
export function jaccard(a, b) { if (!a.size || !b.size) return 0; let inter = 0; for (const x of a) if (b.has(x)) inter++; return inter / (a.size + b.size - inter); }

/* ───────── colores (contraste WCAG para el botón del menú y la piel) ───────── */
export function parseColor(c) { const s = String(c || '').trim().toLowerCase(); let m; if ((m = /^#([0-9a-f]{3,4})$/.exec(s))) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]; } if ((m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s))) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]; if ((m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s))) return [+m[1], +m[2], +m[3]]; return null; }
export function luminance(rgb) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); }
export function contrast(a, b) { const la = luminance(parseColor(a) || [0, 0, 0]), lb = luminance(parseColor(b) || [255, 255, 255]); const [x, y] = la > lb ? [la, lb] : [lb, la]; return round((x + 0.05) / (y + 0.05), 2); }
export function inkFor(bg) { return contrast(bg, '#ffffff') >= contrast(bg, '#0b1a3a') ? '#ffffff' : '#0b1a3a'; }
export const toHex = (rgb) => '#' + rgb.map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
export function mix(a, b, t) { const x = parseColor(a) || [0, 0, 0], y = parseColor(b) || [255, 255, 255]; return toHex(x.map((v, i) => v + (y[i] - v) * t)); }
export function isValidColor(c) { return !!parseColor(c); }

/* ───────── XML y JSON ───────── */
export const xmlEsc = (s) => String(s == null ? '' : s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
export function jsonLd(obj) { return '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, '\\u003c').replace(/-->/g, '--\\u003e') + '</script>'; }
export function safeJson(s, d = null) { try { return JSON.parse(s); } catch { return d; } }
/** comprobación simple de XML bien formado (etiquetas balanceadas) para los sitemaps y feeds generados */
export function xmlWellFormed(xml) { const s = String(xml || '').replace(/<\?xml[^>]*\?>/, '').replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, ''); const stack = []; const re = /<(\/?)([A-Za-z_][\w:.-]*)([^<>]*?)(\/?)>/g; const badText = (t) => /[<>&]/.test(t.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, '')); let m, last = 0; while ((m = re.exec(s))) { if (badText(s.slice(last, m.index))) return false; last = re.lastIndex; if (m[4]) continue; if (m[1]) { if (stack.pop() !== m[2]) return false; } else stack.push(m[2]); } return stack.length === 0 && !badText(s.slice(last)); }

/* ───────── varios ───────── */
export function pick(obj, keys) { const o = {}; for (const k of keys) if (obj && obj[k] !== undefined) o[k] = obj[k]; return o; }
export function uniq(arr) { return [...new Set(arr)]; }
export function arr(v, max = 100) { return (Array.isArray(v) ? v : v == null || v === '' ? [] : [v]).slice(0, max); }
export function bool(v, d = false) { if (v === undefined || v === null) return d; if (typeof v === 'boolean') return v; return ['1', 'true', 'yes', 'si', 'sí', 'on'].includes(String(v).toLowerCase()); }
export function pathJoin(...parts) { return ('/' + parts.map((p) => String(p || '').replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')).replace(/\/{2,}/g, '/'); }
export function hostOf(url) { return U.hostOf(url); }
export default { S, num, esc, readJson, writeJson, newId, nowIso, hmac, safeEq, uid, clamp, round, sha1, sleep, slugify, seoSlug, iso, fmtDate, fmtDateShort, isoWithTz, daysAgo, rfc822, STOP_ES, STOP_EN, isStop, stripTags, words, wordCount, sentences, readingTime, excerptOf, decodeEntities, attr, sanitizeHtml, sanitizeInline, headingsWithIds, headings, paragraphs, links, images, mdToHtml, htmlToMd, pixelWidth, TITLE_PX_MAX, DESC_PX_MAX, syllablesEs, syllablesEn, readability, passiveCount, TRANSITIONS_ES, transitionRate, concreteSignals, termFrequency, keywordDensity, normalize, includesNorm, shingles, jaccard, parseColor, luminance, contrast, inkFor, toHex, mix, isValidColor, xmlEsc, jsonLd, safeJson, xmlWellFormed, pick, uniq, arr, bool, pathJoin, hostOf };
