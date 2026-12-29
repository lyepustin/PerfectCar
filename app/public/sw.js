const PREFIX = 'perfectcar-';
const CACHE = `${PREFIX}1`;
const scope = self.registration.scope;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // Las copias son de todo el dominio: las de otras webs no se tocan.
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

// Siempre se pide a la red; la copia guardada solo sirve cuando no hay conexión.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith(scope) || request.url.startsWith(`${scope}api/`)) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      const cache = await caches.open(CACHE);
      if (response.ok && !response.redirected) await cache.put(request, response.clone());
      // Un 404 en la portada significa que el código ha cambiado: fuera las copias.
      else if (response.status === 404 && request.url === scope) await caches.delete(CACHE);
      return response;
    } catch (error) {
      const saved = await caches.match(request) ?? (request.mode === 'navigate' ? await caches.match(scope) : undefined);
      if (saved) return saved;
      throw error;
    }
  })());
});

self.addEventListener('push', (event) => {
  let message = {};
  try { message = event.data?.json() ?? {}; } catch { /* aviso sin datos */ }
  event.waitUntil(self.registration.showNotification(message.title ?? 'PerfectCar', {
    body: message.body ?? 'Hay novedades.',
    icon: `${scope}icono-192.png`,
    data: { path: message.path ?? '' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL(event.notification.data?.path ?? '', scope).href;
    const target = url.startsWith(scope) ? url : scope;
    const open = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((client) => client.url.startsWith(scope));
    if (!open) return self.clients.openWindow(target);
    await open.focus();
    return open.navigate(target);
  })());
});
