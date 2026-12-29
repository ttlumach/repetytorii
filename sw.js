const CACHE = 'repetytorii-v2';
const FILES = ['./', 'index.html', 'style.css', 'theme.css', 'app.js', 'theme.js', 'logic.js', 'taxes.js', 'manifest.json', 'icon.png'];

// The rounded font is cached too, so the app looks the same offline.
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(caches.delete('repetytorii-v1').then(() => self.clients.claim())));

// Opens instantly from the cache; a newer version is fetched for the next launch.
self.addEventListener('fetch', (event) => {
  const { method, url } = event.request;
  const isOurs = url.startsWith(self.registration.scope) || FONT_HOSTS.includes(new URL(url).hostname);
  if (method !== 'GET' || !isOurs) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(event.request);
    const update = fetch(event.request, { cache: 'no-cache' }).then(async (response) => {
      if (response.ok) await cache.put(event.request, response.clone());
      return response;
    });
    if (!cached) return update;
    // Offline is expected here: the cached copy is already being served.
    event.waitUntil(update.catch(() => {}));
    return cached;
  }));
});
