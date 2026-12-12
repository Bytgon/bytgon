// lib/bl-perf.js — Bytgon Blog 2 · v196 · RENDIMIENTO del blog con Bytgon Analytics 2 (misma casa, mismos datos):
// visitas por artículo, procedencia (buscadores, asistentes de IA, redes…), atención y scroll, conversiones, Web Vitals,
// 404 bajo /blog, tendencia frente al periodo anterior y enlace automático de la web con Analytics (objetivos del blog).
// =====================================================================
import U, { round } from './bl-util.js';
import { delta } from './an-util.js';
import ST from './bl-store.js';
import AN from './an-store.js';
import Q from './an-query.js';

export function analyticsSite(site) { const st = site.settings || {}; return (st.analytics_site && AN.siteById(st.analytics_site)) || AN.siteByHost(site.host) || null; }
/** enlaza (o crea) la web en Analytics 2 y asegura los objetivos del blog */
export function ensure(site, { origin = '', install = false } = {}) {
  let an = analyticsSite(site); let created = false;
  if (!an) { try { an = AN.createSite({ name: site.name, url: site.url, origin, method: site.method === 'nginx' ? 'nginx' : 'snippet', vhost: site.vhost || '' }); created = true; } catch (e) { return { ok: false, error: e.message }; } }
  const bp = site.settings.base_path || '/blog'; const goals = (an.settings.goals || []).slice(); let changed = false;
  if (!goals.some((g) => g.type === 'path' && g.match === bp + '/' )) { goals.push({ name: 'Leer un artículo del blog', type: 'path', match: bp + '/', op: 'starts', worth: 1 }); changed = true; }
  if (!goals.some((g) => g.type === 'event' && g.match === 'blog_subscribe')) { goals.push({ name: 'Suscripción al blog', type: 'event', match: 'blog_subscribe', op: 'is', worth: 5 }); changed = true; }
  if (changed) AN.updateSite(an.id, { settings: { goals } });
  if (site.settings.analytics_site !== an.id) ST.updateSite(site.id, { settings: { analytics_site: an.id } });
  return { ok: true, site: { id: an.id, name: an.name, host: an.host, method: an.method, key: an.key }, created, goals_added: changed };
}
function load(an, body) { const range = Q.rangeOf(body, an.settings.timezone, an.id); const { days, sessions } = Q.loadSessions(an.id, range, { force: true }); return { range, days, sessions }; }
const under = (p, bp) => p === bp || p.startsWith(bp + '/');
function blogSessions(sessions, bp) { return sessions.filter((s) => (s.pages || []).some((pg) => under(pg.p, bp))); }
function pageStats(sessions, days, bp) { const m = new Map(); for (const s of sessions) { const seen = new Set(); for (const pg of s.pages || []) { if (!under(pg.p, bp)) continue; const o = m.get(pg.p) || { path: pg.p, title: '', views: 0, visitors: new Set(), visits: new Set(), time: 0, timed: 0, scroll: 0, scrolled: 0, ai: new Set(), search: new Set(), entries: 0, exits: 0, conv: 0, nf: 0 }; o.views++; o.visitors.add(s.v); o.visits.add(s.id); if (pg.title && !o.title) o.title = pg.title; if (pg.d) { o.time += pg.d; o.timed++; } if (pg.sc) { o.scroll += pg.sc; o.scrolled++; } if (pg.nf) o.nf++; if (s.ch === 'ai') o.ai.add(s.id); if (s.ch === 'search') o.search.add(s.id); if (!seen.has(pg.p)) { seen.add(pg.p); } m.set(pg.p, o); } if (s.pages && s.pages.length) { const first = s.pages[0].p, last = s.pages[s.pages.length - 1].p; if (m.has(first)) m.get(first).entries++; if (m.has(last)) { m.get(last).exits++; if (s.conv && s.conv.length) m.get(last).conv += s.conv.length; } } }
  return [...m.values()].map((o) => ({ path: o.path, title: o.title, views: o.views, visitors: o.visitors.size, visits: o.visits.size, avg_time: o.timed ? Math.round(o.time / o.timed) : 0, avg_scroll: o.scrolled ? Math.round(o.scroll / o.scrolled) : 0, ai_visits: o.ai.size, search_visits: o.search.size, ai_share: o.visits.size ? round((o.ai.size / o.visits.size) * 100, 1) : 0, entries: o.entries, exits: o.exits, exit_rate: o.views ? round((o.exits / o.views) * 100, 1) : 0, conversions: o.conv, nf: o.nf })).sort((a, b) => b.views - a.views); }
function sum(sessions) { let pv = 0, eng = 0, conv = 0, bounces = 0; const vis = new Set(); for (const s of sessions) { vis.add(s.v); pv += s.pv || 0; eng += s.eng || 0; conv += (s.conv || []).length; if (Q.isBounce(s)) bounces++; } return { visits: sessions.length, visitors: vis.size, pageviews: pv, avg_time: sessions.length ? Math.round(eng / sessions.length) : 0, conversions: conv, bounce_rate: sessions.length ? round((bounces / sessions.length) * 100, 1) : 0 }; }
function cmp(cur, prev) { const out = {}; for (const k of Object.keys(cur)) out[k] = { value: cur[k], prev: prev ? prev[k] : null, delta: prev ? delta(cur[k], prev[k]) : null }; return out; }
/** resumen del blog en un periodo */
export function overview(site, body = {}) {
  const an = analyticsSite(site); if (!an) return { ok: false, reason: 'no_analytics', note: 'Esta web no está en Bytgon Analytics todavía.' }; const bp = site.settings.base_path || '/blog';
  const { range, days, sessions } = load(an, body); const blog = blogSessions(sessions, bp); const all = sum(sessions); const cur = sum(blog);
  let prev = null; if (range.prev) { const pr = Q.loadSessions(an.id, { ...range.prev, exact: true }, { force: true }); prev = sum(blogSessions(pr.sessions, bp)); }
  const pages = pageStats(blog, days, bp); const blogPv = pages.reduce((a, p) => a + p.views, 0); const bySource = Q.breakdown(blog, 'source', { limit: 12 }).rows; const channels = Q.breakdown(blog, 'channel', { limit: 10 }).rows; const aiSessions = blog.filter((s) => s.ch === 'ai'); const assistants = Q.breakdown(aiSessions, 'source', { limit: 10 }).rows;
  const vit = Q.vitals(days, { limit: 3000 }); const vpages = vit.pages.filter((p) => under(p.path, bp)); const vsum = {}; for (const k of ['lcp', 'inp', 'cls', 'fcp', 'ttfb']) { const vals = vpages.filter((p) => p[k]).map((p) => ({ n: p[k].n, p75: p[k].p75, good: p[k].dist.good })); if (!vals.length) { vsum[k] = null; continue; } const n = vals.reduce((a, v) => a + v.n, 0); vsum[k] = { n, p75: k === 'cls' ? round(vals.reduce((a, v) => a + v.p75 * v.n, 0) / n, 3) : Math.round(vals.reduce((a, v) => a + v.p75 * v.n, 0) / n), good_pct: Math.round(vals.reduce((a, v) => a + v.good * v.n, 0) / n), rating: Q.rating(k, vals.reduce((a, v) => a + v.p75 * v.n, 0) / n) }; }
  const nf = Q.notFound(days, { limit: 300 }).filter((x) => under(x.path, bp)).slice(0, 20); const ts = Q.timeseries(blog, range).points.map((p) => ({ t: p.t, visits: p.visits, visitors: p.visitors, pageviews: p.pageviews, partial: p.partial }));
  const entries = blog.filter((s) => s.pages && s.pages.length && under(s.pages[0].p, bp)).length; const goals = Q.goalsReport(blog, an.settings.goals || []);
  return { ok: true, analytics: { id: an.id, name: an.name }, range, metrics: cmp(cur, prev), share_of_site: { visits: all.visits ? round((cur.visits / all.visits) * 100, 1) : 0, pageviews: all.pageviews ? round((blogPv / all.pageviews) * 100, 1) : 0 }, entries, entries_share: cur.visits ? round((entries / cur.visits) * 100, 1) : 0, timeseries: ts, pages: pages.slice(0, 50), sources: bySource, channels, ai: { visits: aiSessions.length, share: cur.visits ? round((aiSessions.length / cur.visits) * 100, 1) : 0, assistants }, countries: Q.breakdown(blog, 'country', { limit: 8 }).rows, devices: Q.breakdown(blog, 'device', { limit: 4 }).rows, vitals: vsum, vitals_pages: vpages.slice(0, 20).map((p) => ({ path: p.path, n: p.n, lcp: p.lcp && p.lcp.p75, inp: p.inp && p.inp.p75, cls: p.cls && p.cls.p75, worst: p.worst })), not_found: nf, goals: goals.map((g) => ({ name: g.name, conversions: g.conversions, rate: g.rate })), live: AN.realtime(an.id).active };
}
/** métricas por artículo (mapa ruta → métricas) con tendencia */
export function posts(site, body = {}) {
  const an = analyticsSite(site); if (!an) return { ok: false, reason: 'no_analytics' }; const bp = site.settings.base_path || '/blog'; const { range, days, sessions } = load(an, body); const cur = pageStats(blogSessions(sessions, bp), days, bp); let prevMap = {}; if (range.prev) { const pr = Q.loadSessions(an.id, { ...range.prev, exact: true }, { force: true }); for (const p of pageStats(blogSessions(pr.sessions, bp), pr.days, bp)) prevMap[p.path] = p; }
  const out = {}; for (const p of cur) out[p.path] = { ...p, prev_views: prevMap[p.path] ? prevMap[p.path].views : 0, delta: prevMap[p.path] ? delta(p.views, prevMap[p.path].views) : null }; for (const [path, p] of Object.entries(prevMap)) if (!out[path]) out[path] = { path, title: p.title, views: 0, visitors: 0, visits: 0, avg_time: 0, avg_scroll: 0, ai_visits: 0, search_visits: 0, ai_share: 0, prev_views: p.views, delta: -100 };
  return { ok: true, range, pages: out };
}
/** ficha de un artículo */
export function post(site, p, body = {}) {
  const an = analyticsSite(site); if (!an) return { ok: false, reason: 'no_analytics' }; const bp = site.settings.base_path || '/blog'; const path = ST.postPath(site, p); const { range, days, sessions } = load(an, body); const withPage = sessions.filter((s) => (s.pages || []).some((x) => x.p === path));
  const st = pageStats(withPage, days, bp).find((x) => x.path === path) || null; let prev = null; if (range.prev) { const pr = Q.loadSessions(an.id, { ...range.prev, exact: true }, { force: true }); prev = pageStats(pr.sessions.filter((s) => (s.pages || []).some((x) => x.p === path)), pr.days, bp).find((x) => x.path === path) || null; }
  const vit = Q.vitals(days, { limit: 3000 }).pages.find((x) => x.path === path) || null;
  return { ok: true, range, path, stats: st, prev, delta: st && prev ? delta(st.views, prev.views) : null, timeseries: Q.timeseries(withPage, range).points.map((x) => ({ t: x.t, visits: x.visits, partial: x.partial })), sources: Q.breakdown(withPage, 'source', { limit: 8 }).rows, channels: Q.breakdown(withPage, 'channel', { limit: 8 }).rows, assistants: Q.breakdown(withPage.filter((s) => s.ch === 'ai'), 'source', { limit: 6 }).rows, countries: Q.breakdown(withPage, 'country', { limit: 6 }).rows, devices: Q.breakdown(withPage, 'device', { limit: 4 }).rows, next: Q.nextPages(withPage, path, { limit: 6 }), prev_pages: Q.prevPages(withPage, path, { limit: 6 }), scroll: Q.scrollDistribution(withPage, path), vitals: vit ? { lcp: vit.lcp, inp: vit.inp, cls: vit.cls, fcp: vit.fcp, ttfb: vit.ttfb, n: vit.n, worst: vit.worst } : null, conversions: Q.goalsReport(withPage, an.settings.goals || []).map((g) => ({ name: g.name, conversions: g.conversions })), panel: '/analytics.html#/site/' + an.id + '/content?path=' + encodeURIComponent(path) };
}
/** artículos con caída de tráfico (para el detector de contenido caducado) */
export function declining(site, { range = '30d' } = {}) { const r = posts(site, { range }); if (!r.ok) return []; return Object.values(r.pages).filter((p) => p.prev_views >= 20 && p.delta != null && p.delta <= -40).sort((a, b) => a.delta - b.delta).slice(0, 20); }
export default { analyticsSite, ensure, overview, posts, post, declining };
