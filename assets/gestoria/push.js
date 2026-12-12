// assets/gestoria/push.js — Bytgon Gestoría · v201.1 · service worker de avisos y suscripción Web Push.
// El service worker vive en su PROPIO alcance (/gestoria): con «/» compartía sitio con el de otros estudios de la casa y el último en
// registrarse expulsaba al otro (y con él, la suscripción push). Si quedó un registro antiguo nuestro en «/», se retira.
import { t } from './i18n.js?v=255';
export const SW_SCOPE = '/gestoria';
export async function registerSW() {
  if (!('serviceWorker' in navigator)) return null;
  try { for (const r of await navigator.serviceWorker.getRegistrations()) { const url = (r.active || r.waiting || r.installing || {}).scriptURL || ''; if (/\/gestoria-sw\.js$/.test(url) && new URL(r.scope).pathname === '/') await r.unregister(); } } catch {}
  return navigator.serviceWorker.register('/gestoria-sw.js', { scope: SW_SCOPE });
}
const activated = (reg) => new Promise((res) => { const sw = reg.installing || reg.waiting; if (reg.active || !sw) return res(); sw.addEventListener('statechange', () => { if (sw.state === 'activated') res(); }); setTimeout(res, 5000); });
function urlB64(s) { const pad = '='.repeat((4 - (s.length % 4)) % 4); const b = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/')); const out = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i); return out; }
/** ¿este dispositivo ya tiene los avisos activados? */
export async function pushState() { try { if (!('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported'; if (Notification.permission === 'denied') return 'denied'; const reg = await navigator.serviceWorker.getRegistration(SW_SCOPE + '/'); const sub = reg && (await reg.pushManager.getSubscription()); return sub ? 'on' : 'off'; } catch { return 'off'; } }
/** pide permiso, suscribe este dispositivo y lo registra en el servidor */
export async function enablePush(app) {
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) { app.toast(t('push_unsupported'), 'warn', { ms: 7000 }); return false; }
    const reg = await registerSW(); await activated(reg);
    const perm = await Notification.requestPermission(); if (perm !== 'granted') { app.toast(t('push_denied'), 'warn', { ms: 7000 }); return false; }
    const key = (await app.api('push_key', {})).publicKey;
    const old = await reg.pushManager.getSubscription(); if (old) { try { await old.unsubscribe(); } catch {} }
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
    await app.api('push_subscribe', { subscription: sub.toJSON(), ua: navigator.userAgent.slice(0, 200) });
    if (app.state.channels && app.state.channels.browser) { app.state.channels.browser.ready = true; app.state.channels.browser.subscriptions = (app.state.channels.browser.subscriptions || 0) + 1; }
    app.toast(t('set_push_on'), 'ok'); return true;
  } catch (e) { app.toast(String(e.message || e), 'bad', { ms: 7000 }); return false; }
}
export default { SW_SCOPE, registerSW, enablePush, pushState };
