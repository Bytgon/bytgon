// lib/tl-notify.js — 🐲 Bytgon · Task Lab 2 (v202) · AVISOS
// =====================================================================
// Un aviso por cosa que pasa y por canal elegido, sin duplicados: bandeja del Task Lab (siempre), push del navegador
// (también con la pestaña cerrada y en el móvil), correo, Telegram, ntfy y webhook. Reutiliza las piezas de la casa
// (lib/ge-webpush.js, lib/mailer.js, lib/telegram-core.js) con sus exportaciones de siempre; las claves VAPID del Task
// Lab son propias (data/tasklab/vapid.json) para no tocar los datos de otros labs. Nunca lanza.
// =====================================================================
import fs from 'node:fs';
import path from 'node:path';
import ST from './tl-store.js';

export const TL_NOTIFY_BUILD = '202.0';
export const CHANNELS = ['inapp', 'browser', 'email', 'telegram', 'ntfy', 'webhook'];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const within = (p, ms = 15000) => Promise.race([p, new Promise((_, rj) => setTimeout(() => rj(new Error('tiempo agotado')), ms))]);
const publicUrl = () => String(process.env.BYTGON_PUBLIC_URL || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
let _bus = null;
export function setBus(fn) { _bus = typeof fn === 'function' ? fn : null; }

/* ───── claves VAPID propias ───── */
const VAPID = () => path.join(ST.dataDir(), 'vapid.json');
export async function vapidKeys() {
  try { const k = JSON.parse(fs.readFileSync(VAPID(), 'utf8')); if (k && k.publicKey && k.privateKey) return k; } catch {}
  const WP = (await import('./ge-webpush.js')).default; const k = WP.generateVapid();
  fs.mkdirSync(path.dirname(VAPID()), { recursive: true }); fs.writeFileSync(VAPID(), JSON.stringify(k, null, 2), { mode: 0o600 });
  return k;
}
export function subscriptions() { return ST.peek('push').subscriptions || []; }
export function subscribe(sub, { ua = '', by = '' } = {}) {
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) throw Object.assign(new Error('Suscripción no válida'), { status: 400 });
  ST.update('push', (d) => { d.subscriptions = (d.subscriptions || []).filter((s) => s.endpoint !== sub.endpoint); d.subscriptions.push({ endpoint: sub.endpoint, keys: { p256dh: String(sub.keys.p256dh), auth: String(sub.keys.auth) }, ua: String(ua).slice(0, 200), by: String(by).slice(0, 120), at: ST.nowIso() }); if (d.subscriptions.length > 30) d.subscriptions = d.subscriptions.slice(-30); });
  return { ok: true, count: subscriptions().length };
}
export function unsubscribe(endpoint) { ST.update('push', (d) => { d.subscriptions = (d.subscriptions || []).filter((s) => s.endpoint !== endpoint); }); return { ok: true, count: subscriptions().length }; }

/* ───── bandeja ───── */
export function inbox({ unread = false, limit = 100 } = {}) { const items = ST.peek('inbox').items || []; return structuredClone((unread ? items.filter((i) => !i.read) : items).slice(0, limit)); }
export function unreadCount() { return (ST.peek('inbox').items || []).filter((i) => !i.read).length; }
export function markRead(ids = null) { ST.update('inbox', (d) => { const set = ids ? new Set(ids) : null; let n = 0; for (const i of d.items) if (!i.read && (!set || set.has(i.id))) { i.read = true; n++; } if (!n) return false; }); return { ok: true, unread: unreadCount() }; }
function pushInbox(msg) {
  const item = { id: ST.newId('n'), at: ST.nowIso(), kind: msg.kind || 'info', level: msg.level || 'info', title: String(msg.title || '').slice(0, 200), text: String(msg.text || '').slice(0, 1200), url: msg.url || null, task_id: msg.task_id || null, run_id: msg.run_id || null, read: false };
  ST.update('inbox', (d) => { d.items.unshift(item); if (d.items.length > 300) d.items.length = 300; });
  if (_bus) { try { _bus('notify', item); } catch {} }
  return item;
}

/* ───── canales ───── */
async function sendBrowser(settings, msg) {
  const subs = subscriptions(); if (!subs.length) return { ok: false, error: 'ningún dispositivo suscrito' };
  const WP = (await import('./ge-webpush.js')).default; const keys = await vapidKeys();
  const payload = { title: msg.title, body: msg.text, url: msg.url || '/task-lab.html', tag: (msg.kind || 'tasklab') + ':' + (msg.task_id || ''), level: msg.level || 'info', at: Date.now() };
  const res = await Promise.all(subs.map((s) => WP.send(s, payload, { keys, ttl: 86400, urgency: msg.level === 'bad' ? 'high' : 'normal' })));
  const gone = subs.filter((s, i) => res[i] && res[i].gone); for (const g of gone) { try { unsubscribe(g.endpoint); } catch {} }
  const okN = res.filter((r) => r && r.ok).length;
  return okN ? { ok: true, sent: okN } : { ok: false, error: (res.find((r) => r && r.error) || {}).error || 'el servicio push rechazó el envío' };
}
function emailHtml(msg) {
  const color = msg.level === 'bad' ? '#b42318' : msg.level === 'warn' ? '#9a5b00' : msg.level === 'good' ? '#006300' : '#0c36ad';
  return `<!doctype html><html><body style="margin:0;background:#f3f6fc;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0c0d0d"><div style="max-width:560px;margin:24px auto;background:#fff;border-radius:16px;padding:28px 28px 20px"><div style="font-size:12px;letter-spacing:.8px;text-transform:uppercase;color:${color};font-weight:700">Bytgon · Task Lab</div><h2 style="margin:8px 0 10px;font-size:20px">${esc(msg.title)}</h2><div style="font-size:15px;line-height:1.55;white-space:pre-wrap">${esc(msg.text)}</div>${msg.url ? `<p style="margin:18px 0 6px"><a href="${esc(msg.url)}" style="display:inline-block;background:#0c36ad;color:#fff;text-decoration:none;border-radius:10px;padding:10px 16px;font-weight:600">Abrir en el Task Lab</a></p>` : ''}<p style="margin:18px 0 0;font-size:12px;color:#5a6170">Recibes este aviso porque lo activaste en Task Lab → Ajustes → Avisos.</p></div></body></html>`;
}
async function sendEmail(settings, msg) {
  const to = String((settings.channels.email && settings.channels.email.to) || (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'local@bytgon')[0] || '').trim();
  if (!to) return { ok: false, error: 'sin correo de destino' };
  const Mz = await import('./mailer.js'); if (!Mz.mailerReady()) return { ok: false, error: 'correo no configurado (RESEND_API_KEY)' };
  const r = await Mz.sendMail({ to, subject: '[Task Lab] ' + msg.title, html: emailHtml(msg), text: msg.title + '\n\n' + msg.text + (msg.url ? '\n' + msg.url : '') });
  return r && r.ok ? { ok: true } : { ok: false, error: (r && (r.detail || r.reason)) || 'no se pudo enviar' };
}
async function sendTelegram(settings, msg) {
  const T = await import('./telegram-core.js');
  const tag = msg.level === 'bad' ? 'FALLO' : msg.level === 'warn' ? 'ATENCIÓN' : msg.level === 'good' ? 'HECHO' : 'AVISO';
  const r = await T.tgNotify({ repo: process.env.GITHUB_REPO, branch: process.env.GITHUB_BRANCH || 'main', ghToken: process.env.GITHUB_TOKEN }, { text: `${tag} · Task Lab\n${msg.title}\n\n${msg.text}${msg.url ? '\n' + msg.url : ''}`.slice(0, 3800) });
  return r && r.ok ? { ok: true, sent: (r.sent || []).length } : { ok: false, error: (r && r.error) || 'no se pudo enviar' };
}
async function sendNtfy(settings, msg) {
  const n = settings.channels.ntfy || {}; if (!n.topic) return { ok: false, error: 'falta el tema (topic) de ntfy' };
  const server = String(n.server || 'https://ntfy.sh').replace(/\/+$/, '');
  const headers = { Title: Buffer.from(String(msg.title || ''), 'utf8').toString('latin1'), Priority: msg.level === 'bad' ? 'high' : 'default', Tags: msg.level === 'bad' ? 'warning' : msg.level === 'good' ? 'white_check_mark' : 'calendar' };
  if (n.token) headers.Authorization = 'Bearer ' + n.token; if (msg.url) headers.Click = msg.url;
  const r = await fetch(`${server}/${encodeURIComponent(n.topic)}`, { method: 'POST', headers, body: String(msg.text || msg.title || ''), signal: AbortSignal.timeout(12000) });
  return r.ok ? { ok: true } : { ok: false, error: 'ntfy respondió ' + r.status };
}
async function sendWebhook(settings, msg) {
  const w = settings.channels.webhook || {}; if (!/^https?:\/\//.test(w.url || '')) return { ok: false, error: 'URL de webhook no válida' };
  const body = w.kind === 'discord' ? { content: `**${msg.title}**\n${msg.text}${msg.url ? '\n' + msg.url : ''}`.slice(0, 1900), username: 'Bytgon Task Lab' } : w.kind === 'slack' ? { text: `*${msg.title}*\n${msg.text}${msg.url ? '\n<' + msg.url + '>' : ''}` } : { source: 'bytgon-tasklab', kind: msg.kind, level: msg.level, title: msg.title, text: msg.text, url: msg.url || null, task_id: msg.task_id || null, run_id: msg.run_id || null, at: ST.nowIso() };
  const r = await fetch(w.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
  return r.ok ? { ok: true } : { ok: false, error: 'el webhook respondió ' + r.status };
}
const SENDERS = { browser: sendBrowser, email: sendEmail, telegram: sendTelegram, ntfy: sendNtfy, webhook: sendWebhook };

function quietNow(settings) {
  const q = settings.quiet || {}; if (q.from == null || q.to == null) return false;
  let h; try { h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: settings.tz || 'UTC' }).format(new Date())); } catch { h = new Date().getUTCHours(); }
  return q.from > q.to ? (h >= q.from || h < q.to) : (h >= q.from && h < q.to);
}
/** Estado de cada canal para Ajustes. */
export async function channelsStatus(settings = ST.settings()) {
  const ch = settings.channels || {}; let mail = false, mailTo = ''; try { const Mz = await import('./mailer.js'); mail = Mz.mailerReady(); } catch {}
  mailTo = String((ch.email && ch.email.to) || (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim()).filter((s) => s && s !== 'local@bytgon')[0] || '');
  let tgChats = 0; try { const T = await import('./telegram-core.js'); const st = await within(T.tgReadState({ repo: process.env.GITHUB_REPO, branch: process.env.GITHUB_BRANCH || 'main', ghToken: process.env.GITHUB_TOKEN }), 6000); tgChats = ((st && st.chats) || []).length + (T.tgEnvChatIds() || []).length; } catch {}
  return {
    inapp: { enabled: true, ready: true },
    browser: { enabled: ch.browser.enabled !== false, ready: subscriptions().length > 0, devices: subscriptions().length },
    email: { enabled: !!ch.email.enabled, ready: mail && !!mailTo, to: mailTo, hint: mail ? '' : 'Falta RESEND_API_KEY en el servidor' },
    telegram: { enabled: !!ch.telegram.enabled, ready: !!process.env.TELEGRAM_BOT_TOKEN && tgChats > 0, chats: tgChats, hint: process.env.TELEGRAM_BOT_TOKEN ? (tgChats ? '' : 'Empareja tu chat con el bot') : 'Falta TELEGRAM_BOT_TOKEN en el servidor' },
    ntfy: { enabled: !!ch.ntfy.enabled, ready: !!ch.ntfy.topic },
    webhook: { enabled: !!ch.webhook.enabled, ready: /^https?:\/\//.test(ch.webhook.url || '') },
  };
}
/**
 * Envía un aviso. msg: { kind, level: good|bad|warn|info, title, text, url, task_id, run_id }
 * Siempre queda en la bandeja; el resto de canales, si están activados (los silenciosos respetan las horas de calma).
 */
export async function send(msg, { settings = ST.settings(), channels = null } = {}) {
  const out = {};
  const m = { ...msg, url: msg.url ? (/^https?:/.test(msg.url) ? msg.url : publicUrl() + msg.url) : (publicUrl() ? publicUrl() + '/task-lab.html' + (msg.task_id ? '#t=' + msg.task_id : '') : null) };
  try { out.inapp = { ok: true, id: pushInbox({ ...m, url: msg.url || ('/task-lab.html' + (msg.task_id ? '#t=' + msg.task_id : '')) }).id }; } catch (e) { out.inapp = { ok: false, error: String(e && e.message || e) }; }
  const quiet = quietNow(settings) && m.level !== 'bad';
  const active = channels || Object.keys(SENDERS).filter((c) => settings.channels[c] && settings.channels[c].enabled && (c !== 'browser' || subscriptions().length));
  await Promise.all(active.filter((c) => SENDERS[c]).map(async (c) => {
    if (quiet && !channels) { out[c] = { ok: false, skipped: 'horas de calma' }; return; }
    try { out[c] = await within(SENDERS[c](settings, m), 20000); } catch (e) { out[c] = { ok: false, error: String(e && e.message || e).slice(0, 160) }; }
  }));
  return out;
}
export async function test(channel, settings = ST.settings()) {
  const msg = { kind: 'test', level: 'good', title: 'Prueba de avisos del Task Lab', text: `Si lees esto, los avisos llegan bien por ${channel}.` };
  if (channel === 'inapp') return { ok: true, id: pushInbox({ ...msg, url: '/task-lab.html' }).id };
  if (!SENDERS[channel]) return { ok: false, error: 'canal desconocido' };
  try { return await within(SENDERS[channel](settings, { ...msg, url: publicUrl() ? publicUrl() + '/task-lab.html' : null }), 20000); } catch (e) { return { ok: false, error: String(e && e.message || e).slice(0, 160) }; }
}
export default { TL_NOTIFY_BUILD, CHANNELS, setBus, vapidKeys, subscriptions, subscribe, unsubscribe, inbox, unreadCount, markRead, channelsStatus, send, test };
