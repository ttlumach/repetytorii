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
const textOf = ({ title, body }) => (body === undefined ? title : `${title} | ${body}`);
const onMonday = (state, now = MORNING) => upcomingLessons(state, now)
  .filter(({ at }) => at < lessonStart('2026-01-06', '00:00')).map(textOf);

test('held and cancelled lessons are left out, a moved one counts at its new time', () => {
  const state = setup();
  assert.deepEqual(onMonday(state), ['Заняття о 15:00 | A', 'Заняття о 15:00 | B']);
  L.markLesson(state, lessonOf(state, 'a'), L.STATUS.CANCELLED);
  assert.deepEqual(onMonday(state), ['Заняття о 15:00 | B']);
  L.moveLesson(state, lessonOf(state, 'b'), MONDAY, '17:30');
  assert.deepEqual(onMonday(state), ['Заняття о 17:30 | B']);
  L.markLesson(state, lessonOf(state, 'b'), L.STATUS.HELD);
  L.clearStatus(state, lessonOf(state, 'a'));
  L.markLesson(state, lessonOf(state, 'a'), L.STATUS.HELD);
  assert.deepEqual(onMonday(state), []);
});

test('waltz and the timetable never give reminders', () => {
  const state = setup([]);
  state.waltz.slots.push({ day: 0, time: '12:00', from: MONDAY });
  L.saveTimetableRow(state, { day: 0, start: '10:00', end: '11:00', pupils: 'C', format: '' });
  assert.deepEqual(upcomingReminders(state, MORNING), []);
});

test('a lesson moved to another date is reminded about on the new date only', () => {
  const state = setup();
  L.moveLesson(state, lessonOf(state, 'a'), '2026-01-07', '17:30');
  assert.deepEqual(onMonday(state), ['Заняття о 15:00 | B']);
  const moved = upcomingLessons(state, MORNING).filter(({ at }) => L.toIso(new Date(at)) === '2026-01-07');
  assert.deepEqual(moved, [{ at: lessonStart('2026-01-07', '17:30'), id: 'a', title: 'Заняття о 17:30', body: 'A' }]);
  assert.ok(startTimes(upcomingReminders(state, MORNING)).includes(lessonStart('2026-01-07', '17:30')));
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

test('tax reminders: 10:00 local time, own text, only within 60 days', () => {
  const state = setup();
  state.payments.push({ date: '2026-12-31', amount: 15550 });
  const taxes = upcomingTaxes(state, lessonStart('2026-12-31', '08:00'));
  assert.deepEqual(taxes.map(({ at }) => at + 15 * MINUTE),
    ['2027-01-26', '2027-02-08', '2027-02-14', '2027-02-18'].map((date) => lessonStart(date, '10:30')));
  const declaration = 'Декларація до 9 лютого';
  const payment = 'Податки до 19 лютого';
  assert.deepEqual(taxes.map(textOf), [declaration, declaration, payment, payment]);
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

test('a group lesson lists its members by name without absent ones, never the group title', () => {
  const state = setup([]);
  state.groups.push({ id: 'g', name: 'GROUP', slots: [{ day: 0, time: '16:00', from: MONDAY }] });
  const [first, second] = state.students;
  Object.assign(first, { name: 'Їжак', type: L.TYPE.GROUP, groupId: 'g' });
  Object.assign(second, { name: 'Іван', type: L.TYPE.GROUP, groupId: 'g' });
  assert.deepEqual(onMonday(state), ['Групове заняття о 16:00 | Іван, Їжак']);
  L.setAttendance(state, lessonOf(state, 'g'), 'b', L.ATTENDANCE.EXCUSED);
  assert.deepEqual(onMonday(state), ['Групове заняття о 16:00 | Їжак']);
  L.setAttendance(state, lessonOf(state, 'g'), 'a', L.ATTENDANCE.UNEXCUSED);
  assert.deepEqual(onMonday(state), ['Групове заняття о 16:00']);
  L.setAttendance(state, lessonOf(state, 'g'), 'a', L.ATTENDANCE.FREE);
  first.name = 'Марія';
  assert.deepEqual(onMonday(state), ['Групове заняття о 16:00 | Марія']);
  second.groupId = null;
  L.moveLesson(state, lessonOf(state, 'g'), MONDAY, '18:00');
  assert.deepEqual(onMonday(state), ['Групове заняття о 18:00 | Марія']);
  assert.doesNotMatch(JSON.stringify(upcomingLessons(state, MORNING)), /GROUP/);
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
    registration: { scope, showNotification: async (title, { body }) => { shown.push(textOf({ title, body })); } },
    clients: { matchAll: async () => windows, openWindow: async (url) => { opened.push(url); } },
  };
  vm.runInNewContext(readFileSync(new URL('./sw.js', import.meta.url), 'utf8'),
    { self, caches, Date: { now: () => now }, URL, Response, console: { error() {} } });
  const fire = async (name, extra) => {
    let work;
    handlers[name]({ waitUntil: (promise) => { work = promise; }, ...extra });
    await work;
  };
  return { fire, shown, opened };
}

async function phoneWith(list, shownBefore = []) {
  const caches = fakeCaches();
  const store = await caches.open('lesson-reminders');
  const save = (entries) => store.put('lessons.json', new Response(JSON.stringify(entries)));
  await save(list);
  await store.put('shown.json', new Response(JSON.stringify(shownBefore)));
  return {
    save,
    push: async (now) => {
      const { fire, shown } = worker(caches, now);
      await fire('push');
      return shown;
    },
    remembered: async () => (await store.match('shown.json')).json(),
    caches,
  };
}
const pushText = async (list, now) => (await phoneWith(list)).push(now);
const at = (time) => lessonStart(MONDAY, time);
const lesson = (time, name = 'Марія') => ({ at: at(time), id: name, title: `Заняття о ${time}`, body: name });
const tax = { at: at('10:15'), id: 'tax', title: 'Податки до 19 лютого' };

test('push text of real lessons and taxes, nothing due', async () => {
  const state = setup();
  state.payments.push({ date: '2025-12-31', amount: 15550 });
  const list = upcomingReminders(state, MORNING);
  assert.deepEqual(await pushText(list, at('14:45')), ['Заняття о 15:00 | A', 'Заняття о 15:00 | B']);
  assert.deepEqual(await pushText(list, at('15:00')), ['Скоро заняття']);
  assert.deepEqual(await pushText(list, at('14:00')), ['Скоро заняття']);
  assert.deepEqual(await pushText(list, lessonStart('2026-01-26', '10:00')), ['Декларація до 9 лютого']);
  assert.deepEqual(await pushText(list, lessonStart('2026-02-14', '10:00')), ['Податки до 19 лютого']);
});

test('each lesson is announced once per start time', async () => {
  const phone = await phoneWith([lesson('16:00'), lesson('16:10'), lesson('16:20')]);
  assert.deepEqual(await phone.push(at('15:45')), ['Заняття о 16:00 | Марія']);
  assert.deepEqual(await phone.push(at('15:55')), ['Заняття о 16:10 | Марія']);
  assert.deepEqual((await phone.remembered()).map((item) => item.at), [at('16:00'), at('16:10')]);
  assert.deepEqual(await phone.push(at('15:56')), ['Заняття о 16:00 | Марія'], 'all shown: the nearest again');
  assert.deepEqual(await phone.push(at('16:05')), ['Заняття о 16:20 | Марія']);
  assert.deepEqual((await phone.remembered()).map((item) => item.at), [at('16:10'), at('16:20')], 'past times are dropped');
});

test('a lesson moved to an announced time is announced, a changed text is not a new lesson', async () => {
  const phone = await phoneWith([lesson('16:00')]);
  await phone.push(at('15:45'));
  await phone.save([{ ...lesson('16:00'), body: 'Марійка' }, lesson('16:00', 'Іван')]);
  assert.deepEqual(await phone.push(at('15:50')), ['Заняття о 16:00 | Іван']);
});

test('a missed push: both times are announced, pushes arriving together do not repeat them', async () => {
  const both = ['Заняття о 16:00 | Марія', 'Заняття о 16:10 | Марія'];
  const { caches } = await phoneWith([lesson('16:00'), lesson('16:10')]);
  const { fire, shown } = worker(caches, at('15:55'));
  await Promise.all([fire('push'), fire('push')]);
  assert.deepEqual(shown, [...both, both[0]]);
});

test('taxes and lessons stay separate and are not repeated', async () => {
  assert.deepEqual(await pushText([lesson('10:15'), tax], at('10:00')), ['Заняття о 10:15 | Марія', tax.title]);
  const phone = await phoneWith([tax, lesson('10:20')]);
  assert.deepEqual(await phone.push(at('10:00')), [tax.title]);
  assert.deepEqual(await phone.push(at('10:05')), ['Заняття о 10:20 | Марія']);
});

test('lists saved by earlier versions give texts without names or sums', async () => {
  const v6 = [
    { at: at('12:00'), time: '12:00', isWaltz: false },
    { at: at('12:00'), time: '12:00', isWaltz: true },
    { at: at('12:00'), text: 'Податки: сплатити до 19 лютого' },
  ];
  const phone = await phoneWith(v6, [at('11:50'), at('12:00')]); // v6 remembered plain times.
  assert.deepEqual(await phone.push(at('11:45')), ['Заняття о 12:00', 'Податки: сплатити до 19 лютого']);
  assert.ok((await phone.remembered()).every((item) => item.at === at('12:00')));
  assert.deepEqual(await pushText([v6[1]], at('11:45')), ['Скоро заняття']);
  const older = [
    { at: at('10:15'), time: '10:15', title: 'Вальс' },
    { at: at('10:15'), time: '10:15', title: 'Олена' },
    { at: at('10:15'), title: 'Податки за 4 квартал 2026', body: 'Сплатити до 19 лютого. Сума: 933 ₴' },
  ];
  assert.deepEqual(await pushText(older, at('10:00')), ['Заняття о 10:15', 'Податки']);
});

test('a push shows a notification even without a readable list', async () => {
  const empty = worker(fakeCaches(), MORNING);
  await empty.fire('push');
  const broken = worker({ open: async () => { throw new Error('x'); } }, MORNING);
  await broken.fire('push');
  assert.deepEqual([...empty.shown, ...broken.shown], ['Скоро заняття', 'Скоро заняття']);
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

  state.students[0].name = 'Марія';
  await listeners.visibilitychange();
  const saved = await (await (await fakes.caches.open('lesson-reminders')).match('lessons.json')).json();
  assert.deepEqual(saved.slice(0, 2).map(textOf), ['Заняття о 15:00 | B', 'Заняття о 15:00 | Марія']);
  assert.equal(requests.length, 2, 'a new name is saved on the phone only');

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
  assert.doesNotMatch(JSON.stringify(requests), /Марія|Заняття/);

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
