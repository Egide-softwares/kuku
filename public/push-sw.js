// Part of the service worker: shows push messages and opens the app when one is tapped.
/* global self, clients, URL */
self.addEventListener('push', (event) => {
  const { title, body, url, tag } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, tag, data: { url }, icon: '/icon-192.png', badge: '/icon-192.png' }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url ?? '/', self.location.origin).href;
  event.waitUntil((async () => {
    const [open] = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!open) return clients.openWindow(url);
    await open.focus();
    open.postMessage({ open: url });
  })());
});
