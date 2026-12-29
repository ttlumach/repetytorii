const CACHE = 'repetytorii-v5';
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
const SHOWN_FILE = 'shown-taxes.json';
const REMIND_WITHIN_MS = 16 * 60 * 1000;
const GENERAL = { title: 'Скоро заняття', body: '' };

function lessonReminder(soon) {
  const [{ at, time }] = soon;
  const isOneTime = soon.every((lesson) => lesson.at === at);
  return {
    title: `Заняття о ${time}`,
    body: isOneTime ? soon.map(({ title }) => title).join(', ') : soon.map((lesson) => `${lesson.time} ${lesson.title}`).join('\n'),
  };
}

// Tax entries bring their own body and are shown apart from lessons.
function dueReminders(list, shown, now) {
  const soon = list.filter(({ at }) => at > now && at <= now + REMIND_WITHIN_MS);
  const lessons = soon.filter(({ body }) => !body);
  const taxes = soon.filter(({ body }) => body);
  // A lesson's own push can come minutes after the tax one: the tax text is not repeated then.
  const due = [...(lessons.length ? [lessonReminder(lessons)] : []), ...taxes.filter(({ at }) => !shown.includes(at))];
  if (due.length) return due;
  return taxes.length ? taxes : [GENERAL];
}

async function readList(file) {
  const saved = await (await caches.open(LIST_CACHE)).match(file);
  return saved ? saved.json() : [];
}

// iOS cancels the subscription when a push shows nothing, so a failed read still shows the general text.
async function remind() {
  const now = Date.now();
  const due = await Promise.all([readList(LIST_FILE), readList(SHOWN_FILE)])
    .then(([list, shown]) => dueReminders(list, shown, now))
    .catch((error) => { console.error(error); return [GENERAL]; });
  await Promise.all(due.map(({ title, body }) => self.registration.showNotification(title, { body, icon: 'icon.png' })));
  const shownTaxes = due.filter(({ at }) => at).map(({ at }) => at);
  if (shownTaxes.length) await (await caches.open(LIST_CACHE)).put(SHOWN_FILE, new Response(JSON.stringify(shownTaxes)));
}

self.addEventListener('push', (event) => event.waitUntil(remind()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find(({ url }) => url.startsWith(self.registration.scope));
    return open ? open.focus() : self.clients.openWindow('./');
  }));
});
