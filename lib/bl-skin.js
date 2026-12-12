// lib/bl-skin.js — Bytgon Blog 2 · v196 · PIEL NATIVA: el blog se viste con los «tokens» de la web (tipografía, colores,
// radio, logo, enlaces del menú y del pie) extraídos de dos formas que se complementan:
//   · en el servidor (sin navegador): portada + sus hojas de estilo del mismo origen → variables CSS, fuente, theme-color, logo, pie;
//   · en el navegador del dueño (al «aprender la piel» desde el panel): el script del botón mide el menú REAL aunque lo pinte
//     JavaScript, los colores calculados y el modo oscuro, y lo envía firmado al agente.
// Prioridad: ajustes manuales > aprendido en el navegador > extraído en el servidor > valores por defecto.
// =====================================================================
import U, { S, isValidColor, inkFor, parseColor, toHex, mix, contrast, nowIso } from './bl-util.js';
import SI from './an-sites.js';

export const DEFAULT_TOKENS = { font: "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif", mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", brand: '#1247d9', brand_ink: '#ffffff', ink: '#0b1a3a', muted: '#6b7a99', bg: '#ffffff', bg2: '#f6f8fd', surface: '#ffffff', border: '#e2e8f5', radius: '14px', radius_sm: '9px', nav_h: '64px', link: '', max_w: '1200px', text_w: '760px' };
export const DEFAULT_DARK = { ink: '#e9eefc', muted: '#93a3c4', bg: '#070d1c', bg2: '#0b1428', surface: '#0e1730', border: '#1b2847' };
const VAR_CANDIDATES = {
  brand: ['--b-600', '--brand', '--brand-color', '--primary', '--color-primary', '--primary-color', '--accent', '--color-accent', '--accent-color', '--main', '--main-color', '--theme-color', '--blue', '--bs-primary', '--wp--preset--color--primary', '--color-brand', '--clr-primary'],
  ink: ['--ink', '--text', '--text-color', '--fg', '--foreground', '--color-text', '--body-color', '--bs-body-color', '--wp--preset--color--foreground', '--color-fg', '--clr-text'],
  muted: ['--muted', '--text-muted', '--color-muted', '--gray', '--grey', '--secondary-text', '--bs-secondary-color', '--subtle'],
  bg: ['--bg', '--background', '--bg-color', '--color-bg', '--body-bg', '--bs-body-bg', '--wp--preset--color--background', '--page-bg', '--clr-bg'],
  bg2: ['--bg-2', '--bg2', '--bg-alt', '--background-alt', '--bg-secondary', '--surface-2', '--bs-tertiary-bg', '--color-bg-2'],
  surface: ['--surface', '--card', '--panel', '--card-bg', '--surface-color', '--color-surface', '--bs-body-bg', '--paper'],
  border: ['--border', '--line', '--border-color', '--color-border', '--bs-border-color', '--divider', '--stroke'],
  radius: ['--r', '--radius', '--border-radius', '--bs-border-radius', '--rounded', '--radius-md', '--radius-lg'],
  radius_sm: ['--r-sm', '--radius-sm', '--bs-border-radius-sm', '--radius-small'],
  font: ['--font', '--font-family', '--font-sans', '--body-font', '--bs-body-font-family', '--wp--preset--font-family--body', '--font-base', '--ff-body'],
  mono: ['--mono', '--font-mono', '--font-monospace', '--bs-font-monospace', '--ff-mono'],
  nav_h: ['--nav-h', '--header-h', '--header-height', '--nav-height', '--topbar-h'],
  link: ['--link', '--link-color', '--color-link', '--bs-link-color', '--a-color'],
};
const UA = 'Mozilla/5.0 (compatible; BytgonBlog/2.0; +https://bytgon.com)';

/* ───────────────────────── CSS: variables, bloques y resolución ───────────────────────── */
function stripComments(css) { return String(css || '').replace(/\/\*[\s\S]*?\*\//g, ''); }
/** devuelve { light: {var: val}, dark: {var: val}, body: {fontFamily, color, background} } de una hoja */
export function parseCss(css) {
  const s = stripComments(css).replace(/@(import|charset|namespace|layer)\s[^;{]*;/g, ''); const light = {}, dark = {}; const body = {};
  const blockRe = /([^{}]+)\{([^{}]*)\}/g; let m; let dept = 0;
  const mediaDark = []; const mdRe = /@media[^{]*prefers-color-scheme\s*:\s*dark[^{]*\{/g; let mm; while ((mm = mdRe.exec(s))) { let i = mm.index + mm[0].length, depth = 1; const start = i; while (i < s.length && depth) { if (s[i] === '{') depth++; else if (s[i] === '}') depth--; i++; } mediaDark.push(s.slice(start, i - 1)); }
  const collect = (txt, into, onlyRoot) => { let r; const re = /([^{}]+)\{([^{}]*)\}/g; while ((r = re.exec(txt))) { const sel = r[1].split(/[;}]/).pop().trim(); const decls = r[2]; if (!/^:root\b|^html\b|^body\b|\[data-|\.dark\b|\.theme-dark|\.night/.test(sel) && !/^:root/.test(sel) && onlyRoot) continue; const isDark = /\[data-(theme|mode|color-scheme|bytheme|scheme)\s*=\s*["']?(dark|night|black)/i.test(sel) || /\.(dark|theme-dark|night|dark-mode)\b/.test(sel) || /html\.dark|body\.dark/.test(sel); const isRootish = /^(:root|html|body)(\b|:|\[|\.)/.test(sel) || /^\[data-/.test(sel) || isDark; if (!isRootish) continue; const target = into === 'auto' ? (isDark ? dark : light) : into === 'dark' ? dark : light; let d; const dr = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);?/g; while ((d = dr.exec(decls))) { if (into === 'dark' && target[d[1]] != null) continue; target[d[1]] = d[2].trim(); } if (/^body\b|^html\b/.test(sel) && !isDark) { const ff = /font-family\s*:\s*([^;]+)/i.exec(decls); if (ff && !body.fontFamily) body.fontFamily = ff[1].trim(); const col = /(?:^|;|\s)color\s*:\s*([^;]+)/i.exec(decls); if (col && !body.color) body.color = col[1].trim(); const bg = /background(?:-color)?\s*:\s*([^;]+)/i.exec(decls); if (bg && !body.background) body.background = bg[1].trim(); } } };
  collect(s.replace(/@media[^{]*\{[\s\S]*?\}\s*\}/g, (blk) => /prefers-color-scheme\s*:\s*dark/.test(blk) ? '' : blk), 'auto', true);
  for (const md of mediaDark) collect(md, 'dark', true);
  return { light, dark, body };
}
function resolveVar(val, map, depth = 0) { const v = String(val || '').trim(); if (!v || depth > 4) return v; const m = /^var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)$/.exec(v); if (m) return map[m[1]] != null ? resolveVar(map[m[1]], map, depth + 1) : m[2] ? resolveVar(m[2], map, depth + 1) : ''; return v.replace(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g, (x, name, fb) => map[name] != null ? resolveVar(map[name], map, depth + 1) : fb || ''); }
const cleanColor = (v) => { const s = resolveVar(v, {}).trim().replace(/\s*!important/, ''); if (isValidColor(s)) return toHex(parseColor(s)); const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(s); if (m) return toHex([+m[1], +m[2], +m[3]]); const NAMED = { white: '#ffffff', black: '#000000', navy: '#001f3f', blue: '#0000ff', red: '#ff0000', green: '#008000', gray: '#808080', grey: '#808080' }; return NAMED[s.toLowerCase()] || ''; };
const cleanLen = (v) => { const s = String(v || '').trim(); return /^\d+(\.\d+)?(px|rem|em)$/.test(s) ? s : ''; };
const cleanFont = (v) => { const s = String(v || '').trim().replace(/\s*!important/, ''); return s && s.length < 200 && !/url\(|expression|javascript/i.test(s) ? s : ''; };
function pickVar(map, keys, clean) { for (const k of keys) if (map[k] != null) { const v = clean(resolveVar(map[k], map)); if (v) return { value: v, from: k }; } return null; }
export function tokensFromCss(parsed) {
  const out = { tokens: {}, dark: {}, found: {} }; const L = parsed.light || {}; const D = parsed.dark || {};
  for (const [tk, keys] of Object.entries(VAR_CANDIDATES)) { const clean = ['radius', 'radius_sm', 'nav_h'].includes(tk) ? cleanLen : ['font', 'mono'].includes(tk) ? cleanFont : cleanColor; const p = pickVar(L, keys, clean); if (p) { out.tokens[tk] = p.value; out.found[tk] = p.from; } if (Object.keys(D).length) { const merged = { ...L, ...D }; const pd = pickVar(D, keys, clean); if (pd && clean !== cleanLen && clean !== cleanFont) out.dark[tk] = clean(resolveVar(D[pd.from], merged)) || pd.value; } }
  if (!out.tokens.font && parsed.body && parsed.body.fontFamily) out.tokens.font = cleanFont(resolveVar(parsed.body.fontFamily, L));
  if (!out.tokens.ink && parsed.body && parsed.body.color) out.tokens.ink = cleanColor(resolveVar(parsed.body.color, L));
  if (!out.tokens.bg && parsed.body && parsed.body.background) out.tokens.bg = cleanColor(resolveVar(parsed.body.background, L));
  /* sanidad: la marca no puede ser blanco/negro puro ni igual que el fondo */
  if (out.tokens.brand && (/#f{6}$|#0{6}$/i.test(out.tokens.brand) || out.tokens.brand === out.tokens.bg)) delete out.tokens.brand;
  return out;
}

/* ───────────────────────── HTML de la portada ───────────────────────── */
const attrOf = (tag, name) => { const m = new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(tag); return m ? U.decodeEntities(m[2] != null ? m[2] : m[3] != null ? m[3] : m[4]) : ''; };
function absUrl(href, base) { try { return new URL(href, base).href; } catch { return ''; } }
export function parseHome(html, baseUrl) {
  const s = String(html || ''); const out = { title: '', site_name: '', lang: '', theme_color: '', icons: [], logo: '', brand_name: '', nav_links: [], footer_links: [], theme_attr: '', styles_inline: [], styles_links: [], js_menu: false, description: '' };
  out.lang = (/<html[^>]*\slang\s*=\s*["']?([a-zA-Z-]+)/i.exec(s) || [])[1] || ''; out.title = U.decodeEntities(U.stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(s) || [])[1] || '')).trim();
  const metas = s.match(/<meta\b[^>]*>/gi) || []; for (const m of metas) { const name = (attrOf(m, 'name') || attrOf(m, 'property')).toLowerCase(); const c = attrOf(m, 'content'); if (name === 'theme-color' && !out.theme_color) out.theme_color = c; if (name === 'og:site_name') out.site_name = c; if (name === 'description' && !out.description) out.description = c; if (name === 'application-name' && !out.site_name) out.site_name = c; }
  for (const l of s.match(/<link\b[^>]*>/gi) || []) { const rel = (attrOf(l, 'rel') || '').toLowerCase(); const href = attrOf(l, 'href'); if (!href) continue; if (/icon/.test(rel)) out.icons.push({ rel, href: absUrl(href, baseUrl), sizes: attrOf(l, 'sizes'), type: attrOf(l, 'type') }); if (/stylesheet/.test(rel)) out.styles_links.push(absUrl(href, baseUrl)); }
  for (const st of s.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []) out.styles_inline.push(st.replace(/^<style[^>]*>|<\/style>$/gi, ''));
  const htmlTag = (/<html\b[^>]*>/i.exec(s) || [''])[0]; const ta = /\s(data-(?:theme|mode|color-scheme|bytheme|scheme))\s*=\s*["']?([a-zA-Z-]+)/i.exec(htmlTag); if (ta) out.theme_attr = ta[1];
  /* logo: imagen dentro de header/nav/.brand/.logo o con alt/src que lo diga */
  const headerHtml = (/<header\b[\s\S]*?<\/header>/i.exec(s) || /<nav\b[\s\S]*?<\/nav>/i.exec(s) || [''])[0];
  const imgs = (headerHtml || s).match(/<img\b[^>]*>/gi) || []; for (const im of imgs) { const src = attrOf(im, 'src'); const alt = attrOf(im, 'alt'); const cls = attrOf(im, 'class'); if (!src || /^data:/.test(src)) continue; if (/logo|brand|mark/i.test(src + ' ' + alt + ' ' + cls) || headerHtml) { out.logo = absUrl(src, baseUrl); out.brand_name = alt || ''; break; } }
  if (!out.logo) { const svgLogo = /<a\b[^>]*class="[^"]*\b(brand|logo)\b[^"]*"[^>]*>[\s\S]*?<img\b[^>]*src="([^"]+)"/i.exec(s); if (svgLogo) out.logo = absUrl(svgLogo[2], baseUrl); }
  const brandA = /<a\b[^>]*class="[^"]*\b(brand|logo|navbar-brand|site-title)\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(s); if (brandA) { const txt = U.stripTags(brandA[2].replace(/<small[\s\S]*?<\/small>/gi, '')).replace(/\s+/g, ' ').trim(); if (txt && !out.brand_name) out.brand_name = txt.slice(0, 60); }
  /* enlaces del menú (si el menú viene en el HTML) y del pie */
  const linksOf = (frag, max) => { const out2 = []; const seen = new Set(); for (const a of frag.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || []) { const href = attrOf(a, 'href'); const text = U.stripTags(a.replace(/<(small|sup|em)\b[\s\S]*?<\/\1>/gi, '')).replace(/\s+/g, ' ').trim(); if (!href || !text || text.length > 40 || /^(#|javascript:|mailto:|tel:)/i.test(href)) continue; const key = text.toLowerCase(); if (seen.has(key)) continue; seen.add(key); out2.push({ label: text, href: absUrl(href, baseUrl) }); if (out2.length >= max) break; } return out2; };
  const navHtml = (/<nav\b[\s\S]*?<\/nav>/i.exec(headerHtml || s) || [''])[0] || headerHtml; out.nav_links = linksOf(navHtml || '', 12);
  const footHtml = (/<footer\b[\s\S]*?<\/footer>/i.exec(s) || [''])[0]; out.footer_links = linksOf(footHtml, 24);
  out.js_menu = /id="topbar"\s*>\s*<\/(div|header)>|<(div|header)[^>]*id="(topbar|header|nav|navbar|site-header)"[^>]*>\s*<\/(div|header)>/i.test(s) || (!out.nav_links.length && /<script/i.test(s));
  return out;
}
async function get(url, { timeoutMs = 12000, maxBytes = 600 * 1024, accept = 'text/html' } = {}) { const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), timeoutMs); try { const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'user-agent': UA, accept } }); const txt = (await r.text()).slice(0, maxBytes); return { ok: r.ok, status: r.status, text: txt, url: r.url || url, type: r.headers.get('content-type') || '' }; } catch (e) { return { ok: false, status: 0, text: '', error: String(e.message || e).slice(0, 120) }; } finally { clearTimeout(t); } }
/** extracción en el servidor: portada + CSS del mismo origen → { ok, fetched } */
export async function fetchSkin(site, { url = null } = {}) {
  const target = url || site.url; const r = await get(target); if (!r.ok) return { ok: false, error: r.error || ('HTTP ' + r.status) };
  const home = parseHome(r.text, r.url); const origin = (() => { try { return new URL(r.url).origin; } catch { return site.url; } })();
  let css = home.styles_inline.join('\n'); const sameOrigin = home.styles_links.filter((u) => u.startsWith(origin)).slice(0, 5); for (const u of sameOrigin) { const c = await get(u, { maxBytes: 450 * 1024, accept: 'text/css,*/*' }); if (c.ok) css += '\n' + c.text; }
  const parsed = parseCss(css); const tk = tokensFromCss(parsed);
  if (!tk.tokens.brand && home.theme_color && isValidColor(home.theme_color)) { tk.tokens.brand = toHex(parseColor(home.theme_color)); tk.found.brand = 'theme-color'; }
  const fetched = { at: nowIso(), url: r.url, lang: home.lang, title: home.title, site_name: home.site_name, description: home.description, theme_color: home.theme_color, theme_attr: home.theme_attr, icons: home.icons.slice(0, 6), logo: home.logo, brand_name: home.brand_name || home.site_name, nav_links: home.nav_links, footer_links: home.footer_links, js_menu: home.js_menu, tokens: tk.tokens, dark: tk.dark, found: tk.found, css_files: sameOrigin.length, has_dark: Object.keys(tk.dark).length > 0 };
  return { ok: true, fetched };
}

/* ───────────────────────── aprendizaje en el navegador (ticket firmado) ───────────────────────── */
export function learnTicket(site) { return SI.ticket('bl-learn', { site: site.id }, 30 * 60e3); }
export function readLearnTicket(t) { return SI.readTicket(t, 'bl-learn'); }
/** normaliza lo que envía el navegador del dueño */
export function normLearned(payload) {
  const p = payload && typeof payload === 'object' ? payload : {}; const links = (arr) => U.arr(arr, 20).map((l) => ({ label: S(l && l.label, 60).replace(/\s+/g, ' ').trim(), href: S(l && l.href, 500) })).filter((l) => l.label && l.href && !/^(javascript:|#$)/i.test(l.href));
  const tk = {}; const t = p.tokens || {}; for (const k of ['brand', 'brand_ink', 'ink', 'muted', 'bg', 'bg2', 'surface', 'border', 'link']) { const c = cleanColor(t[k]); if (c) tk[k] = c; } for (const k of ['font', 'mono']) { const f = cleanFont(t[k]); if (f) tk[k] = f; } for (const k of ['radius', 'radius_sm', 'nav_h']) { const l = cleanLen(t[k]); if (!l) continue; if (k !== 'nav_h' && (parseFloat(l) > 40 || /%/.test(l))) continue; /* píldora: no vale para tarjetas */ if (k === 'nav_h' && (parseFloat(l) < 40 || parseFloat(l) > 140)) continue; tk[k] = l; }
  const dk = {}; const d = p.dark || {}; for (const k of ['ink', 'muted', 'bg', 'bg2', 'surface', 'border', 'brand']) { const c = cleanColor(d[k]); if (c) dk[k] = c; }
  return { at: nowIso(), nav_links: links(p.nav), mobile_links: links(p.mobile), footer_links: links(p.footer), brand: { name: S(p.brand && p.brand.name, 60), logo: S(p.brand && p.brand.logo, 500), href: S(p.brand && p.brand.href, 300) || '/' }, theme: { attr: S(p.theme && p.theme.attr, 40), value: S(p.theme && p.theme.value, 20), key: S(p.theme && p.theme.key, 60), dark_now: !!(p.theme && p.theme.dark_now) }, tokens: tk, dark: dk, nav_style: { font_size: cleanLen(p.nav_style && p.nav_style.font_size), font_weight: S(p.nav_style && p.nav_style.font_weight, 10), padding: S(p.nav_style && p.nav_style.padding, 40), radius: cleanLen(p.nav_style && p.nav_style.radius), color: cleanColor(p.nav_style && p.nav_style.color) }, viewport: S(p.viewport, 20), ua: S(p.ua, 120) };
}

/* ───────────────────────── tokens efectivos y CSS ───────────────────────── */
/** defaults ← fetched ← learned ← overrides manuales; devuelve { tokens, dark, brand, nav_links, footer_links, theme, has_dark, sources } */
export function effective(site) {
  const sk = (site.settings && site.settings.skin) || {}; const F = sk.fetched || {}; const Lr = sk.learned || {}; const O = sk.overrides || {};
  const tokens = { ...DEFAULT_TOKENS }; const sources = {}; const apply = (src, name) => { for (const [k, v] of Object.entries(src || {})) if (v) { tokens[k] = v; sources[k] = name; } };
  apply(F.tokens, 'web'); if (Lr.tokens) apply(Lr.tokens, 'navegador'); apply(sk.tokens && Object.keys(sk.tokens).length && !sk.overrides ? sk.tokens : null, 'manual'); apply(O, 'manual');
  if (!tokens.brand_ink || sources.brand_ink !== 'manual') tokens.brand_ink = inkFor(tokens.brand); if (!tokens.link) tokens.link = tokens.brand;
  if (contrast(tokens.ink, tokens.bg) < 4.5) { tokens.ink = inkFor(tokens.bg) === '#ffffff' ? '#e9eefc' : '#0b1a3a'; } if (contrast(tokens.muted, tokens.bg) < 3) tokens.muted = mix(tokens.ink, tokens.bg, 0.45);
  if (!tokens.bg2 || sources.bg2 == null) tokens.bg2 = mix(tokens.bg, tokens.ink, 0.035); if (!tokens.border || sources.border == null) tokens.border = mix(tokens.bg, tokens.ink, 0.12); if (!tokens.surface) tokens.surface = tokens.bg;
  const hasDarkSrc = Object.keys(F.dark || {}).length > 0 || Object.keys(Lr.dark || {}).length > 0 || Object.keys(sk.dark_overrides || {}).length > 0 || sk.theme === 'dark' || !!(Lr.theme && Lr.theme.attr) || !!F.theme_attr || !!sk.theme_attr;
  const dark = { ...DEFAULT_DARK, brand: tokens.brand, brand_ink: tokens.brand_ink, ...(F.dark || {}), ...(Lr.dark || {}), ...(sk.dark_overrides || {}) }; if (!dark.link) dark.link = mix(dark.brand, '#ffffff', 0.35); if (contrast(dark.ink, dark.bg) < 4.5) dark.ink = '#e9eefc'; if (contrast(dark.muted, dark.bg) < 3) dark.muted = mix(dark.ink, dark.bg, 0.45); if (!dark.bg2) dark.bg2 = mix(dark.bg, dark.ink, 0.05); if (!dark.border) dark.border = mix(dark.bg, dark.ink, 0.14); if (!dark.surface) dark.surface = mix(dark.bg, dark.ink, 0.04);
  const brand = { name: (sk.brand && sk.brand.name) || (Lr.brand && Lr.brand.name) || F.brand_name || F.site_name || site.name || site.host, logo: (sk.brand && sk.brand.logo) || (Lr.brand && Lr.brand.logo) || F.logo || '', href: (sk.brand && sk.brand.href) || (Lr.brand && Lr.brand.href) || '/' };
  const nav_links = (sk.nav_links && sk.nav_links.length ? sk.nav_links : null) || (Lr.nav_links && Lr.nav_links.length ? Lr.nav_links : null) || F.nav_links || [];
  const footer_links = (sk.footer_links && sk.footer_links.length ? sk.footer_links : null) || (Lr.footer_links && Lr.footer_links.length ? Lr.footer_links : null) || F.footer_links || [];
  const theme = { mode: sk.theme || 'auto', attr: sk.theme_attr || (Lr.theme && Lr.theme.attr) || F.theme_attr || '', key: sk.theme_key || (Lr.theme && Lr.theme.key) || '', has_dark: hasDarkSrc || sk.theme === 'auto' && false };
  theme.has_dark = sk.theme === 'light' ? false : sk.theme === 'dark' ? true : hasDarkSrc;
  return { tokens, dark, brand, nav_links: nav_links.slice(0, 12), footer_links: footer_links.slice(0, 24), theme, sources, icons: F.icons || [], learned_at: Lr.at || null, fetched_at: F.at || null };
}
/** color y tinta del botón «Blog» del menú */
export function navColors(site) { const st = site.settings || {}; const e = effective(site); const bg = st.nav && st.nav.color && isValidColor(st.nav.color) ? toHex(parseColor(st.nav.color)) : e.tokens.brand; const ink = st.nav && st.nav.ink && isValidColor(st.nav.ink) ? toHex(parseColor(st.nav.ink)) : inkFor(bg); return { bg, ink, contrast: contrast(bg, ink), auto: !(st.nav && st.nav.color) }; }
/** variables CSS para las páginas del blog (claro + oscuro) */
export function cssVars(site) {
  const e = effective(site); const t = e.tokens; const d = e.dark; const v = (o, dark = false) => Object.entries({ font: o.font || t.font, mono: o.mono || t.mono, brand: o.brand || t.brand, 'brand-ink': o.brand_ink || t.brand_ink, ink: o.ink, muted: o.muted, bg: o.bg, 'bg-2': o.bg2, surface: o.surface, border: o.border, link: o.link || (dark ? d.link : t.link), r: o.radius || t.radius, 'r-sm': o.radius_sm || t.radius_sm, 'nav-h': o.nav_h || t.nav_h, 'max-w': t.max_w, 'text-w': t.text_w }).map(([k, val]) => `--bl-${k}:${val}`).join(';');
  const light = `:root{${v(t)};color-scheme:light}`; const darkSel = e.theme.attr ? `html[${e.theme.attr}="dark"],html[${e.theme.attr}="night"],html.dark,html[data-bl-theme="dark"]` : 'html.dark,html[data-theme="dark"],html[data-bl-theme="dark"]';
  const darkCss = e.theme.has_dark ? `${darkSel}{${v(d, true)};color-scheme:dark}` + (e.theme.mode === 'auto' && !e.theme.attr ? `@media (prefers-color-scheme:dark){html:not([data-bl-theme="light"]){${v(d, true)};color-scheme:dark}}` : '') : '';
  return { light, dark: darkCss, css: light + darkCss, effective: e };
}
/** pequeño script inline que replica el tema de la web (mismo atributo y misma clave de localStorage) antes de pintar */
export function themeScript(site) { const e = effective(site); if (!e.theme.has_dark) return ''; const attr = e.theme.attr || 'data-bl-theme'; const keys = U.uniq([e.theme.key, 'byt_router_theme', 'theme', 'color-theme', 'colorScheme', 'color-scheme', 'darkMode', 'mode', 'prefers-color-scheme', 'ui-theme'].filter(Boolean)); return `(function(){try{var h=document.documentElement,v=null,K=${JSON.stringify(keys)};for(var i=0;i<K.length&&!v;i++){try{var x=localStorage.getItem(K[i]);if(x&&/^(dark|light|auto|night|day|system)$/i.test(x))v=x.toLowerCase()}catch(e){}}try{var b=localStorage.getItem('bl_theme');if(b)v=b}catch(e){}var d=v==='dark'||v==='night'||((!v||v==='auto'||v==='system')&&matchMedia('(prefers-color-scheme: dark)').matches);if(v==='light'||v==='day')d=false;h.setAttribute(${JSON.stringify(attr)},d?'dark':'light');h.setAttribute('data-bl-theme',d?'dark':'light');}catch(e){}})();`; }
export default { DEFAULT_TOKENS, DEFAULT_DARK, parseCss, tokensFromCss, parseHome, fetchSkin, learnTicket, readLearnTicket, normLearned, effective, navColors, cssVars, themeScript };
