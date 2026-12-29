const CACHE = 'repetytorii-v7';
const CACHE_PREFIX = 'repetytorii-';
const FILES = ['./', 'index.html', 'style.css', 'theme.css', 'waltz.css', 'app.js', 'theme.js', 'waltz.js', 'logic.js', 'notifications.js', 'taxes.js', 'manifest.json', 'icon.png'];

// The rounded font is cached too, so the app looks the same offline.
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => event.waitUntil(caches.keys()
  .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE).map((key) => caches.delete(key))))
  .then(() => self.clients.claim())));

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

// --- Reminders: the push is empty, the text comes from the list notifications.js keeps on this phone ---

const LIST_CACHE = 'lesson-reminders';
const LIST_FILE = 'lessons.json';
const SHOWN_FILE = 'shown.json';
const REMIND_WITHIN_MS = 16 * 60 * 1000;
const GENERAL = { title: 'Скоро заняття' };

// Only lists saved before v7 have entries without an id. The oldest ones have names and sums in their title and body.
const isOldWaltz = ({ id, isWaltz, title }) => !id && (isWaltz || title === 'Вальс');
const oldTitle = ({ time, text }) => text ?? (time ? `Заняття о ${time}` : 'Податки');

// The list is sorted by time. Each entry is announced once per start time; when all were, the nearest is repeated.
function dueReminders(list, shown, now) {
  const due = list.filter((entry) => entry.at > now && entry.at <= now + REMIND_WITHIN_MS && !isOldWaltz(entry))
    .map((entry) => (entry.id ? entry : { at: entry.at, title: oldTitle(entry) }));
  const fresh = due.filter(({ at, id }) => !shown.some((item) => item.at === at && item.id === id));
  if (fresh.length) return fresh;
  return [due[0] ?? GENERAL];
}

async function readList(file) {
  const saved = await (await caches.open(LIST_CACHE)).match(file);
  return saved ? saved.json() : [];
}

// iOS cancels the subscription when a push shows nothing, so a failed read still shows the general text.
async function remind() {
  const now = Date.now();
  let shown = [];
  let due = [GENERAL];
  try {
    const list = await readList(LIST_FILE);
    shown = await readList(SHOWN_FILE);
    due = dueReminders(list, shown, now);
  } catch (error) {
    console.error(error);
  }
  await Promise.all(due.map(({ title, body }) => self.registration.showNotification(title, { body, icon: 'icon.png' })));
  const announced = due.filter(({ at }) => at).map(({ at, id }) => ({ at, id }));
  if (!announced.length) return;
  const remembered = [...shown.filter(({ at }) => at > now), ...announced];
  await (await caches.open(LIST_CACHE)).put(SHOWN_FILE, new Response(JSON.stringify(remembered)));
}

// One at a time: pushes that arrive together must see what the previous one has shown.
let queue = Promise.resolve();
self.addEventListener('push', (event) => {
  const work = queue.then(remind);
  queue = work.catch(() => {}); // The failure itself is reported through waitUntil.
  event.waitUntil(work);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find(({ url }) => url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
