const CACHE = 'repetytorii-v6';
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
const MINUTE_MS = 60 * 1000;
const REMIND_WITHIN_MS = 16 * MINUTE_MS;
const GENERAL = { text: 'Скоро заняття' };
const OLD_TAX_TEXT = 'Податки'; // For lists saved before v6: their own tax text has a sum in it.
const pluralRules = new Intl.PluralRules('uk-UA');

function plural(count, one, few, many) {
  return `${count} ${{ one, few }[pluralRules.select(count)] ?? many}`;
}

function minutesText(ms) {
  return plural(Math.max(1, Math.round(ms / MINUTE_MS)), 'хвилину', 'хвилини', 'хвилин');
}

// All lessons of one start time.
function startReminder(lessons, now) {
  const [{ at, time }] = lessons;
  const count = lessons.filter(({ isWaltz }) => !isWaltz).length;
  const names = [
    ...(count ? [count > 1 ? plural(count, 'заняття', 'заняття', 'занять') : 'заняття'] : []),
    ...(count < lessons.length ? ['вальс'] : []),
  ].join(' і ');
  return { at, text: `${names[0].toUpperCase()}${names.slice(1)} о ${time}, через ${minutesText(at - now)}` };
}

// Only lessons have a time; tax entries bring their own text. Each start time is announced once.
function dueReminders(list, shown, now) {
  const soon = list.filter(({ at }) => at > now && at <= now + REMIND_WITHIN_MS);
  const lessons = soon.filter(({ time }) => time);
  const taxes = soon.filter(({ time }) => !time).map(({ at, text = OLD_TAX_TEXT }) => ({ at, text }));
  const starts = [...new Set(lessons.map(({ at }) => at))].map((start) => startReminder(lessons.filter(({ at }) => at === start), now));
  const due = [...starts, ...taxes].sort((a, b) => a.at - b.at);
  const fresh = due.filter(({ at }) => !shown.includes(at));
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
  await Promise.all(due.map(({ text }) => self.registration.showNotification(text, { icon: 'icon.png' })));
  const starts = due.filter(({ at }) => at).map(({ at }) => at);
  if (!starts.length) return;
  const remembered = [...new Set([...shown.filter((at) => at > now), ...starts])];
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
