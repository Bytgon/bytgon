/* tasklab-sw.js — Bytgon Task Lab 2 · v202 · service worker: recibe los avisos Web Push (una tarea falló, se bloqueó, necesita tu
   aprobación, un recordatorio…) y abre el Task Lab al tocarlos. Vive en su propio alcance (/task-lab) para no expulsar al de otros
   labs. Sin caché de archivos: la casa ya versiona /assets con ?v=, así nunca sirve una versión vieja. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Bytgon · Task Lab', body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'Bytgon · Task Lab';
  const opts = { body: d.body || '', icon: '/apple-touch-icon.png', badge: '/apple-touch-icon.png', tag: d.tag || 'tasklab', renotify: true, data: { url: d.url || '/task-lab.html', at: d.at || Date.now() }, timestamp: d.at || Date.now(), requireInteraction: d.level === 'bad' };
  e.waitUntil(self.registration.showNotification(title, opts));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || '/task-lab.html';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => { for (const c of list) { if ('focus' in c && c.url && c.url.includes('/task-lab')) { c.navigate(url); return c.focus(); } } return self.clients.openWindow(url); }));
});
