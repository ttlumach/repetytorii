import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as L from './logic.js';
import { setTaxPaid } from './taxes.js';
import { createReminders, lessonStart, startTimes, upcomingLessons, upcomingReminders, upcomingTaxes } from './notifications.js';

process.env.TZ = 'Europe/Kyiv';
const MONDAY = '2026-01-05';
const MORNING = lessonStart(MONDAY, '08:00');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function setup(slots = [{ day: 0, time: '15:00', from: MONDAY }]) {
  const state = L.emptyState();
  const student = (id) => ({ id, name: id.toUpperCase(), type: L.TYPE.INDIVIDUAL, groupId: null, price: 1, groupPrice: 1, joined: MONDAY, topics: [], slots: structuredClone(slots) });
  state.students.push(student('a'), student('b'));
  return state;
}
const lessonOf = (state, ownerId, date = MONDAY) =>
  L.occurrences(state, L.KIND.BIOLOGY, date, date).find((lesson) => lesson.ownerId === ownerId);
const onMonday = (state, now = MORNING) => upcomingLessons(state, now)
  .filter(({ at }) => at < lessonStart('2026-01-06', '00:00')).map(({ time, title }) => `${time} ${title}`);

test('held and cancelled lessons are left out, a moved one counts at its new time', () => {
  const state = setup();
  assert.deepEqual(onMonday(state), ['15:00 A', '15:00 B']);
  L.markLesson(state, lessonOf(state, 'a'), L.STATUS.CANCELLED);
  assert.deepEqual(onMonday(state), ['15:00 B']);
  L.moveLesson(state, lessonOf(state, 'b'), MONDAY, '17:30');
  assert.deepEqual(onMonday(state), ['17:30 B']);
  L.markLesson(state, lessonOf(state, 'b'), L.STATUS.HELD);
  L.clearStatus(state, lessonOf(state, 'a'));
  L.markLesson(state, lessonOf(state, 'a'), L.STATUS.HELD);
  assert.ok(!onMonday(state).includes('15:00 A'));
});

test('waltz counts only with a time, the timetable never', () => {
  const state = setup([]);
  state.waltz.slots.push({ day: 0, time: '12:00', from: MONDAY });
  state.waltz.lessons['2026-01-06'] = { marks: {}, note: 'x' };
  L.saveTimetableRow(state, { day: 0, start: '10:00', end: '11:00', pupils: 'C', format: '' });
  const lessons = upcomingLessons(state, MORNING);
  assert.deepEqual(lessons[0], { at: MORNING + 4 * HOUR, time: '12:00', title: 'Вальс' });
  assert.equal(lessons.length, 9); // Mondays within 60 days.
});

test('started lessons are dropped, lessons at one time are one start', () => {
  const state = setup();
  assert.deepEqual(onMonday(state, lessonStart(MONDAY, '15:00')), []);
  const lessons = upcomingLessons(state, MORNING);
  assert.deepEqual([lessons.length, startTimes(lessons).length], [18, 9]);
  assert.equal(startTimes(Array.from({ length: 600 }, (_, at) => ({ at }))).length, 500);
});

test('the clock time stays the same across a DST change', () => {
  const state = setup([{ day: 5, time: '15:00', from: MONDAY }, { day: 6, time: '15:00', from: MONDAY }]);
  const [saturday, sunday] = startTimes(upcomingLessons(state, lessonStart('2026-03-28', '08:00')));
  assert.equal(sunday - saturday, 23 * HOUR);
  assert.equal(new Date(sunday).getHours(), 15);
});

const plain = (text) => text.replace(/\s/g, ' '); // The number format uses non-breaking spaces.

test('tax reminders: 10:00 local time, own text, only within 60 days', () => {
  const state = setup();
  state.payments.push({ date: '2026-12-31', amount: 15550 });
  const taxes = upcomingTaxes(state, lessonStart('2026-12-31', '08:00'));
  assert.deepEqual(taxes.map(({ at }) => at + 15 * MINUTE),
    ['2027-01-26', '2027-02-08', '2027-02-14', '2027-02-18'].map((date) => lessonStart(date, '10:30')));
  assert.deepEqual([taxes[0].title, plain(taxes[0].body)], ['Податки за 4 квартал 2026', 'Подати декларацію до 9 лютого. Сума: 933 ₴']);
  assert.equal(plain(taxes[2].body), 'Сплатити до 19 лютого. Сума: 933 ₴');
  assert.equal(upcomingTaxes(state, lessonStart('2026-12-09', '08:00')).length, 1);
  assert.equal(upcomingTaxes(state, lessonStart('2027-02-08', '10:15')).length, 2);
  const list = upcomingReminders(state, lessonStart('2026-12-31', '08:00'));
  assert.ok(list.every(({ at }, index) => !index || list[index - 1].at <= at));
  setTaxPaid(state, '2026-Q4', '2027-01-10');
  assert.deepEqual(upcomingTaxes(state, lessonStart('2027-01-10', '08:00')), []);
});

test('tax reminders stay at 10:00 after a DST change', () => {
  const state = setup([]);
  state.payments.push({ date: '2027-03-01', amount: 100 }, { date: '2027-09-01', amount: 100 });
  // Seen from winter time for summer days, and from summer time for winter days.
  for (const [from, day] of [['2027-03-20', '2027-04-26'], ['2027-10-20', '2027-10-26'], ['2027-10-20', '2027-11-08']]) {
    const reminder = upcomingTaxes(state, lessonStart(from, '08:00')).find(({ at }) => L.toIso(new Date(at)) === day);
    const shownAt = new Date(reminder.at - 15 * MINUTE);
    assert.deepEqual([shownAt.getHours(), shownAt.getMinutes()], [10, 0]);
  }
});

// --- Service worker: run as a classic script with a fake browser ---

function fakeCaches() {
  const stores = new Map();
  return {
    stores,
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { put: async (key, value) => { store.set(key, value); }, match: async (key) => store.get(key)?.clone() };
    },
    delete: async (name) => stores.delete(name),
  };
}

function worker(caches, now, windows = []) {
  const handlers = {};
  const shown = [];
  const opened = [];
  const scope = 'https://x.test/app/';
  const self = {
    addEventListener: (name, handler) => { handlers[name] = handler; },
    registration: { scope, showNotification: async (title, { body }) => { shown.push([title, body]); } },
    clients: { matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  vm.runInNewContext(readFileSync(new URL('./sw.js', import.meta.url), 'utf8'),
    { self, caches, Date: { now: () => now }, URL, Response, console: { error() {} } });
  const fire = async (name, extra) => {
    let work;
    handlers[name]({ waitUntil: (promise) => { work = promise; }, ...extra });
    await work;
  };
  return { fire, shown, opened, scope };
}

async function pushText(lessons, now) {
  const caches = fakeCaches();
  await (await caches.open('lesson-reminders')).put('lessons.json', new Response(JSON.stringify(lessons)));
  const { fire, shown } = worker(caches, now);
  await fire('push');
  return shown;
}

test('push text: the next lesson, several at once, close times, nothing', async () => {
  const lessons = upcomingLessons(setup(), MORNING);
  const three = lessonStart(MONDAY, '15:00');
  assert.deepEqual(await pushText(lessons, three - 15 * MINUTE), [['Заняття о 15:00', 'A, B']]);
  assert.deepEqual(await pushText(lessons, three), [['Скоро заняття', '']]);
  assert.deepEqual(await pushText(lessons, three - HOUR), [['Скоро заняття', '']]);
  const close = [{ at: three, time: '15:00', title: 'A' }, { at: three + 10 * MINUTE, time: '15:10', title: 'Вальс' }];
  assert.deepEqual(await pushText(close, three - 5 * MINUTE), [['Заняття о 15:00', '15:00 A\n15:10 Вальс']]);
});

test('a tax push has its own text, lessons near it stay separate, nothing is repeated', async () => {
  const ten = lessonStart(MONDAY, '10:00');
  const tax = { at: ten + 15 * MINUTE, title: 'Податки', body: 'Сплатити' };
  const lesson = (time) => ({ at: lessonStart(MONDAY, time), time, title: 'A' });
  assert.deepEqual(await pushText([tax], ten), [['Податки', 'Сплатити']]);
  assert.deepEqual(await pushText([lesson('10:15'), tax], ten), [['Заняття о 10:15', 'A'], ['Податки', 'Сплатити']]);
  assert.deepEqual(await pushText([lesson('10:10'), tax], ten - 5 * MINUTE), [['Заняття о 10:10', 'A']]);

  const caches = fakeCaches();
  await (await caches.open('lesson-reminders')).put('lessons.json', new Response(JSON.stringify([tax, lesson('10:20')])));
  const first = worker(caches, ten);
  await first.fire('push');
  const second = worker(caches, ten + 5 * MINUTE);
  await second.fire('push');
  assert.deepEqual([first.shown, second.shown], [[['Податки', 'Сплатити']], [['Заняття о 10:20', 'A']]]);
});

test('a push shows a notification even without a readable list', async () => {
  const empty = worker(fakeCaches(), MORNING);
  await empty.fire('push');
  const broken = worker({ open: async () => { throw new Error('x'); } }, MORNING);
  await broken.fire('push');
  assert.deepEqual([...empty.shown, ...broken.shown], [['Скоро заняття', ''], ['Скоро заняття', '']]);
});

test('a tap focuses the open app or opens it', async () => {
  let focused = 0;
  const notification = { close() {} };
  const open = worker(fakeCaches(), 0, [{ url: 'https://x.test/app/index.html', focus: async () => { focused += 1; } }]);
  await open.fire('notificationclick', { notification });
  const closed = worker(fakeCaches(), 0, [{ url: 'https://x.test/other/' }]);
  await closed.fire('notificationclick', { notification });
  assert.deepEqual([focused, open.opened, closed.opened], [1, [], ['./']]);
});

// --- Enabling, syncing and disabling with a fake phone and server ---

test('enable, offline retry, lost subscription, disable', async (t) => {
  const state = setup();
  const memory = new Map();
  const listeners = {};
  const requests = [];
  const section = { innerHTML: '' };
  let isOffline = true;
  let subscription = null;
  let count = 0;
  const manager = {
    getSubscription: async () => subscription,
    subscribe: async ({ applicationServerKey }) => {
      assert.equal(applicationServerKey, 'key');
      count += 1;
      subscription = { endpoint: `https://push.test/${count}`, unsubscribe: async () => { subscription = null; return true; } };
      return subscription;
    },
  };
  const Notification = { permission: 'default', requestPermission: async () => { Notification.permission = 'granted'; return 'granted'; } };
  const fakes = {
    Notification, PushManager: class {}, caches: fakeCaches(),
    localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: (key) => memory.delete(key) },
    navigator: { standalone: true, serviceWorker: { register: async () => {}, ready: Promise.resolve({ pushManager: manager }) } },
    document: { getElementById: () => section, addEventListener: (name, handler) => { listeners[name] = handler; } },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    fetch: async (url, { method, body }) => {
      if (isOffline) throw new TypeError('offline');
      requests.push([method, new URL(url).pathname, body && JSON.parse(body)]);
      return method === 'GET' ? Response.json({ publicKey: 'key' }) : new Response(null, { status: 204 });
    },
  };
  for (const [name, value] of Object.entries(fakes)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => (original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name]));
  }
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.timers.enable({ apis: ['Date'], now: MORNING });

  const { start, section: html, actions } = createReminders({ getState: () => state, esc: String });
  await start();
  assert.match(html(), /enable-reminders/);

  await actions['enable-reminders']();
  assert.match(section.innerHTML, /Не увімкнено.*Перевірте інтернет/);

  isOffline = false;
  await actions['enable-reminders']();
  assert.match(section.innerHTML, /Увімкнено: за 15 хвилин.*Про податки нагадаємо/s);
  assert.deepEqual(requests.map(([method, path]) => `${method} ${path}`), ['GET /key', 'PUT /subscription']);
  assert.deepEqual(Object.keys(requests[1][2]), ['endpoint', 'times']);
  await listeners.visibilitychange();
  assert.equal(requests.length, 2, 'an unchanged list is not sent again');

  isOffline = true;
  for (const id of ['a', 'b']) L.markLesson(state, lessonOf(state, id), L.STATUS.CANCELLED);
  await listeners.visibilitychange();
  assert.match(section.innerHTML, /Увімкнено.*ще не передано/s);
  isOffline = false;
  await listeners.online();
  assert.equal(requests.at(-1)[2].times.length, 8);
  assert.doesNotMatch(section.innerHTML, /ще не передано/);

  state.payments.push({ date: '2025-12-31', amount: 100 });
  await listeners.visibilitychange();
  assert.equal(requests.at(-1)[2].times.length, 12);
  assert.ok(requests.at(-1)[2].times.every(Number.isInteger), 'the server gets only times');

  subscription = null;
  await listeners.visibilitychange();
  assert.equal(requests.at(-1)[2].endpoint, 'https://push.test/2');

  await actions['disable-reminders']();
  assert.deepEqual(requests.at(-1), ['DELETE', '/subscription', { endpoint: 'https://push.test/2' }]);
  assert.deepEqual([memory.size, fakes.caches.stores.size, subscription], [0, 0, null]);
  assert.match(section.innerHTML, /enable-reminders/);

  Notification.permission = 'denied';
  assert.match(html(), /Параметри → Сповіщення/);
  fakes.navigator.standalone = false;
  assert.match(html(), /початковому екрані/);
});
