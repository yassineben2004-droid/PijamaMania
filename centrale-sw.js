// Service worker della Centrale: riceve le notifiche dei nuovi ordini e delle approvazioni dell'Ufficio.
// Non mette in cache niente (i dati devono essere sempre freschi).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { title: 'Centrale', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || '🛒 Nuovo ordine', {
    body: d.body || '',
    tag: d.tag || 'ordine',
    icon: '/img/centrale/icona-192.png',
    badge: '/img/centrale/icona-192.png',
    data: { url: d.url || '/centrale' },
    vibrate: [80, 40, 80],
    renotify: true
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/centrale';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => {
    for (const c of l) if (c.url.includes('/centrale')) { c.focus(); c.postMessage({ tipo: url.includes('#ufficio') ? 'ufficio' : 'nuovo-ordine' }); return; }
    return self.clients.openWindow(url);
  }));
});
