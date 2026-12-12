// lib/bl-notify.js — Bytgon Blog 2 · v196 · AVISOS AL DUEÑO (correo + Telegram, como Analytics 2) y BOLETÍN de la casa
// (doble confirmación, resumen semanal, baja en un clic). Correo con lib/mailer.js (Resend); Telegram con lib/telegram-core.js.
// =====================================================================
import U, { esc, S, nowIso, fmtDate } from './bl-util.js';
import I18N from './bl-i18n.js';
import ST from './bl-store.js';

export async function channels() { try { const A = await import('./an-alerts.js'); return await A.channelsStatus(); } catch { return { email: { ready: false, note: 'Sin módulo de correo.' }, telegram: { ready: !!process.env.TELEGRAM_BOT_TOKEN } }; } }
export async function sendEmail(to, subject, html, text) { try { const M = await import('./mailer.js'); if (!M.mailerReady()) return { ok: false, error: 'Correo no configurado (RESEND_API_KEY).' }; const r = await M.sendMail({ to, subject, html, text }); return r && r.ok ? { ok: true, id: r.id } : { ok: false, error: (r && (r.detail || r.reason || r.error)) || 'fallo al enviar' }; } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 200) }; } }
export async function sendTelegram(text) { try { const tg = await import('./telegram-core.js'); const r = await tg.tgNotify({ repo: process.env.GITHUB_REPO, branch: process.env.GITHUB_BRANCH || 'main', ghToken: process.env.GITHUB_TOKEN }, { text }); return r && r.ok ? { ok: true } : { ok: false, error: (r && r.error) || 'fallo al enviar' }; } catch (e) { return { ok: false, error: String(e.message || e).slice(0, 200) }; } }
const adminEmail = () => String(process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim()).filter(Boolean)[0] || '';
export function recipients(site) { const n = site.settings.notify || {}; return { email: String(n.email || adminEmail() || '').trim(), telegram: !!n.telegram }; }
/** aviso al dueño: correo y/o Telegram según ajustes; siempre queda en la actividad del blog */
export async function notify(site, { kind, title, text, html = '', level = 'info', url = '' }) {
  const rec = recipients(site); const item = { kind, level, title, text: String(text || '').slice(0, 600), url, sent: {} };
  if (rec.email) { const r = await sendEmail(rec.email, `[Bytgon Blog] ${site.name}: ${title}`, html || noticeHtml(site, { title, text, url, level }), title + '\n\n' + text + (url ? '\n' + url : '')); item.sent.email = r.ok ? 'ok' : 'error: ' + r.error; }
  if (rec.telegram) { const r = await sendTelegram(`${level === 'bad' ? 'AVISO' : level === 'good' ? 'PUBLICADO' : 'INFO'} · ${site.name}\n${title}\n\n${text}${url ? '\n' + url : ''}`.slice(0, 3800)); item.sent.telegram = r.ok ? 'ok' : 'error: ' + r.error; }
  if (!rec.email && !rec.telegram) item.sent.none = 'sin canal configurado';
  try { ST.logActivity(site.id, item); } catch {} return item;
}
function shell(site, inner, { origin = '', unsubscribe = '' } = {}) { const brand = (site.settings.skin && site.settings.skin.overrides && site.settings.skin.overrides.brand) || (site.settings.skin && site.settings.skin.fetched && site.settings.skin.fetched.tokens && site.settings.skin.fetched.tokens.brand) || '#1247d9'; return `<!doctype html><html><body style="margin:0;background:#f4f6fb;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b1a3a"><div style="max-width:600px;margin:0 auto;padding:28px 16px"><div style="background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f5"><div style="background:${brand};color:#fff;padding:18px 24px;font-weight:800;font-size:18px">${esc(site.settings.title || site.name)}</div><div style="padding:24px;font-size:16px;line-height:1.6">${inner}</div></div><p style="color:#6b7a99;font-size:12px;margin:14px 6px 0">${esc(site.name)}${origin ? ` · <a href="${esc(origin)}" style="color:#6b7a99">${esc(origin.replace(/^https?:\/\//, ''))}</a>` : ''}${unsubscribe ? ` · <a href="${esc(unsubscribe)}" style="color:#6b7a99">${esc(I18N.t(site.settings.lang)('unsubscribe'))}</a>` : ''}</p></div></body></html>`; }
function noticeHtml(site, { title, text, url, level }) { return shell(site, `<h2 style="margin:0 0 10px;font-size:20px">${esc(title)}</h2><p style="margin:0 0 14px;white-space:pre-line">${esc(text)}</p>${url ? `<p><a href="${esc(url)}" style="display:inline-block;background:#1247d9;color:#fff;text-decoration:none;padding:10px 16px;border-radius:999px;font-weight:700">Abrir</a></p>` : ''}`); }
const btn = (href, label) => `<a href="${esc(href)}" style="display:inline-block;background:#1247d9;color:#fff;text-decoration:none;padding:12px 20px;border-radius:999px;font-weight:700">${esc(label)}</a>`;

/* ───────────────────────── boletín ───────────────────────── */
export function links(site, sub, { origin, basePath }) { const o = String(origin || site.url).replace(/\/+$/, ''); return { confirm: o + basePath + '/_sub/confirm?t=' + encodeURIComponent(sub.token), bye: o + basePath + '/_sub/bye?t=' + encodeURIComponent(sub.token) }; }
export async function sendConfirm(site, sub, { origin, basePath }) { const T = I18N.t(sub.lang || site.settings.lang); const L = links(site, sub, { origin, basePath }); const html = shell(site, `<h2 style="margin:0 0 10px;font-size:22px">${esc(T('confirm_title'))}</h2><p>${esc(T('confirm_body', { site: site.settings.title || site.name }))}</p><p style="margin:18px 0">${btn(L.confirm, T('confirm_btn'))}</p><p style="color:#6b7a99;font-size:13px">${esc(L.confirm)}</p>`, { origin: String(origin || site.url) }); return sendEmail(sub.email, `${T('confirm_title')} · ${site.settings.title || site.name}`, html, `${T('confirm_title')}\n${T('confirm_body', { site: site.name })}\n${L.confirm}`); }
export function newsletterHtml(site, posts, { origin, basePath, sub = null, lang = null, media = null }) {
  const l = lang || (sub && sub.lang) || site.settings.lang; const T = I18N.t(l); const o = String(origin || site.url).replace(/\/+$/, ''); const L = sub ? links(site, sub, { origin, basePath }) : { bye: '' };
  const items = posts.map((p) => { const url = o + ST.postPath(site, p); const cov = p.cover && p.cover.media && media ? media(p.cover.media, { origin: o }) : null; return `<div style="margin:0 0 22px;padding:0 0 22px;border-bottom:1px solid #e2e8f5">${cov ? `<a href="${esc(url)}"><img src="${esc(cov.largest || cov.src)}" alt="" width="552" style="width:100%;height:auto;border-radius:12px;display:block;margin-bottom:12px"></a>` : ''}<h3 style="margin:0 0 6px;font-size:19px"><a href="${esc(url)}" style="color:#0b1a3a;text-decoration:none">${esc(p.title)}</a></h3><p style="margin:0 0 10px;color:#33456b">${esc(p.excerpt || '')}</p><a href="${esc(url)}" style="color:#1247d9;font-weight:700;text-decoration:none">${esc(T('read_more'))} →</a></div>`; }).join('');
  const html = shell(site, `<p style="margin:0 0 18px;color:#6b7a99">${esc(T('newsletter_intro'))}</p>${items}<p style="margin:0"><a href="${esc(o + basePath)}" style="color:#1247d9;font-weight:700;text-decoration:none">${esc(T('all_posts'))} →</a></p>`, { origin: o, unsubscribe: L.bye });
  const text = `${T('newsletter_intro')}\n\n` + posts.map((p) => `${p.title}\n${o + ST.postPath(site, p)}\n${p.excerpt || ''}`).join('\n\n') + (L.bye ? `\n\n${T('unsubscribe')}: ${L.bye}` : '');
  return { subject: T('newsletter_subject', { site: site.settings.title || site.name }), html, text };
}
/** envía el boletín a los confirmados (o a un correo de prueba) */
export async function sendNewsletter(site, { posts, origin, basePath, to = null, media = null }) {
  if (!posts || !posts.length) return { ok: false, error: 'No hay artículos nuevos que enviar.' };
  if (to) { const m = newsletterHtml(site, posts, { origin, basePath, media }); const r = await sendEmail(to, '[Prueba] ' + m.subject, m.html, m.text); return { ok: r.ok, sent: r.ok ? 1 : 0, error: r.error }; }
  const subs = ST.subscribers(site.id).filter((s) => s.status === 'confirmed'); let sent = 0, failed = 0; const errors = [];
  for (const sub of subs) { const m = newsletterHtml(site, posts, { origin, basePath, sub, media }); const r = await sendEmail(sub.email, m.subject, m.html, m.text); if (r.ok) sent++; else { failed++; if (errors.length < 5) errors.push(sub.email + ': ' + r.error); } await U.sleep(120); }
  ST.updateSite(site.id, { settings: { newsletter: { last_sent_at: nowIso() } } }); try { ST.logActivity(site.id, { kind: 'newsletter', title: 'Boletín enviado', text: `${sent} enviados · ${failed} fallidos · ${posts.length} artículos`, level: failed ? 'warn' : 'good' }); } catch {}
  return { ok: sent > 0 || !subs.length, sent, failed, total: subs.length, errors };
}
export default { channels, sendEmail, sendTelegram, recipients, notify, links, sendConfirm, newsletterHtml, sendNewsletter };
