/* gestoria-sw.js — Bytgon Gestoría · v201 · service worker: recibe los avisos Web Push y abre la Gestoría al tocarlos. Sin caché de
   archivos (la casa ya cachea /assets con ?v=; así nunca sirve una versión vieja). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Bytgon Gestoría', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'Bytgon Gestoría'; const opts = { body: d.body || '', icon: '/apple-touch-icon.png', badge: '/apple-touch-icon.png', tag: d.tag || 'gestoria', renotify: true, data: { url: d.url || '/gestoria.html', at: d.at || Date.now() }, timestamp: d.at || Date.now(), requireInteraction: d.level === 'bad' };
  e.waitUntil(self.registration.showNotification(title, opts));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || '/gestoria.html';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => { for (const c of list) { if ('focus' in c && c.url && c.url.includes('/gestoria')) { c.navigate(url); return c.focus(); } } return self.clients.openWindow(url); }));
});
