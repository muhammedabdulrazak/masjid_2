const name = 'masjid-shell-v1';
self.addEventListener('install', (event) =>
  event.waitUntil(
    caches
      .open(name)
      .then((c) => c.addAll(['/admin/mark.svg', '/admin/offline.html'])),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (
    url.origin !== location.origin ||
    !url.pathname.startsWith('/admin/') ||
    event.request.method !== 'GET'
  )
    return;
  if (event.request.mode === 'navigate')
    event.respondWith(
      fetch(event.request).catch(() => caches.match('/admin/offline.html')),
    );
  else if (url.pathname.startsWith('/admin/assets/'))
    event.respondWith(
      caches.match(event.request).then(
        (r) =>
          r ||
          fetch(event.request).then(async (res) => {
            if (res.ok)
              await (await caches.open(name)).put(event.request, res.clone());
            return res;
          }),
      ),
    );
});
