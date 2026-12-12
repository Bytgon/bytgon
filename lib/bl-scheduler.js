// lib/bl-scheduler.js — Bytgon Blog 2 · v196 · PLANIFICADOR en proceso: publica a la hora los artículos programados
// (y avisa a los buscadores por IndexNow y al dueño), envía el boletín semanal, detecta contenido caducado y recalcula
// la salud del blog una vez al día. Arranca con la primera petición al blog o al panel; sobrevive mientras viva el proceso.
// =====================================================================
import U, { nowIso } from './bl-util.js';
import { localParts } from './an-util.js';
import ST from './bl-store.js';
import F from './bl-feeds.js';
import N from './bl-notify.js';

let timer = null; let running = false; let ORIGIN_OF = () => ''; const state = { started_at: null, last_tick: null, ticks: 0, published: 0, errors: [] };
export function setOriginResolver(fn) { ORIGIN_OF = fn; }
export function status() { return { ...state, running: !!timer }; }
export function start({ origin = null, intervalMs = 60000 } = {}) { if (origin) ORIGIN_OF = () => origin; if (timer) return; state.started_at = nowIso(); timer = setInterval(() => { tick().catch(() => {}); }, intervalMs); timer.unref(); setTimeout(() => { tick().catch(() => {}); }, 1500); }
export function stop() { if (timer) clearInterval(timer); timer = null; }
const originFor = (site) => { const o = typeof ORIGIN_OF === 'function' ? ORIGIN_OF(site) : ''; return String(o || site.url || '').replace(/\/+$/, ''); };
/** tras publicar (manual o programado): IndexNow + aviso + registro */
export async function afterPublish(site, post, { origin = null, notifyOwner = true, reason = 'publicado' } = {}) {
  const o = (origin || originFor(site)); const url = o + ST.postPath(site, post); const st = site.settings; const out = { url, indexnow: null, notified: null };
  if (st.indexnow && st.indexnow.enabled !== false && site.method !== 'snippet' && /^https:\/\//.test(o)) { try { const r = await F.indexNowSubmit(site, [url, o + st.base_path], { origin: o }); ST.indexnowPush(site.id, { ok: r.ok, status: r.status, urls: r.urls, note: r.note || r.error, post: post.id, reason }); out.indexnow = r; } catch (e) { out.indexnow = { ok: false, error: String(e.message || e) }; } }
  if (notifyOwner && st.notify && st.notify.on_publish !== false) { try { out.notified = await N.notify(site, { kind: 'publish', level: 'good', title: `Artículo ${reason}: ${post.title}`, text: `${post.excerpt || ''}\n\nSEO ${post.seo && post.seo.score != null ? post.seo.score + '/100' : 'sin medir'} · ${post.stats && post.stats.words} palabras`, url }); } catch {} }
  else { try { ST.logActivity(site.id, { kind: 'publish', level: 'good', title: `Artículo ${reason}: ${post.title}`, url }); } catch {} }
  return out;
}
export async function tick(now = Date.now()) {
  if (running) return; running = true; state.last_tick = nowIso(); state.ticks++;
  try {
    for (const site of ST.sites()) {
      try {
        const due = ST.publishDue(site.id, now); for (const p of due) { state.published++; await afterPublish(site, p, { reason: 'publicado a la hora programada' }); }
        const st = site.settings; const lp = localParts(now, st.timezone || 'Europe/Madrid'); const status = site.status || {};
        /* boletín semanal: día y hora locales, como mucho una vez cada 6 días */
        if (st.newsletter && st.newsletter.enabled && st.newsletter.weekly && lp.weekday === Number(st.newsletter.weekday) && lp.hour === Number(st.newsletter.hour)) { const last = st.newsletter.last_sent_at ? Date.parse(st.newsletter.last_sent_at) : 0; if (now - last > 6 * 86400e3) { const since = last || now - 7 * 86400e3; const posts = ST.listPosts(site.id, { publicOnly: true, per_page: 12 }).rows.filter((e) => Date.parse(e.published_at) > since).map((e) => ST.getPost(site.id, e.id)).filter(Boolean); if (posts.length) { const MEDIA = await import('./bl-media.js'); await N.sendNewsletter(site, { posts, origin: originFor(site), basePath: st.base_path, media: MEDIA.default.resolver(site) }); } else ST.updateSite(site.id, { settings: { newsletter: { last_sent_at: nowIso() } } }); } }
        /* contenido caducado: una vez por semana, a las 8 hora local */
        if (st.notify && st.notify.on_stale !== false && lp.hour === 8) { const last = status.last_stale_notice_at ? Date.parse(status.last_stale_notice_at) : 0; if (now - last > 6.5 * 86400e3) { const stale = ST.listPosts(site.id, { stale_days: (st.seo && st.seo.stale_days) || 180, per_page: 10 }); if (stale.total) { await N.notify(site, { kind: 'stale', level: 'warn', title: `${stale.total} artículo(s) llevan más de ${(st.seo && st.seo.stale_days) || 180} días sin actualizar`, text: stale.rows.map((e) => '· ' + e.title).join('\n') + '\n\nRevísalos: el contenido actualizado se cita hasta 4 veces más en las respuestas de IA.', url: originFor(site) + '/blog.html#/blog/' + site.id + '/posts?stale=1' }); } ST.updateSite(site.id, { status: { last_stale_notice_at: nowIso() } }); } }
        /* salud diaria (a las 4 hora local) */
        if (lp.hour === 4) { const last = status.last_health_at ? Date.parse(status.last_health_at) : 0; if (now - last > 20 * 3600e3) { try { const H = await import('./bl-health.js'); await H.default.audit(site, { origin: originFor(site) }); } catch {} ST.updateSite(site.id, { status: { last_health_at: nowIso() } }); } }
      } catch (e) { state.errors.push({ t: nowIso(), site: site.id, error: String(e.message || e).slice(0, 200) }); if (state.errors.length > 50) state.errors.shift(); }
    }
  } finally { running = false; }
}
export default { start, stop, tick, status, afterPublish, setOriginResolver };
