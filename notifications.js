import * as L from './logic.js';
import { taxReminders } from './taxes.js';

const SERVER_URL = 'https://repetytorii-reminders.repetytorii.workers.dev';
const SERVICE_WORKER = 'sw.js';
const DAYS_AHEAD = 60;
const MAX_TIMES = 500; // The server refuses longer lists.
const SERVER_LEAD_MS = 15 * 60 * 1000; // The server pushes this long before each time.
const TAX_REMINDER_TIME = '10:00';
const LOCALE = 'uk-UA';
// sw.js reads the list by the same two names.
const LIST_CACHE = 'lesson-reminders';
const LIST_FILE = 'lessons.json';
const ENABLED_KEY = 'repetytorii-reminders';
const SYNCED_KEY = 'repetytorii-reminders-synced';
const COMMIT_DELAY_MS = 2000;
const TIMEOUT_MS = 15000;
const SECTION_ID = 'reminders';
const TEXT = {
  HOME_SCREEN: 'Щоб увімкнути сповіщення, відкрийте застосунок з іконки на початковому екрані.',
  OLD_SYSTEM: 'Для сповіщень потрібна iOS 16.4 або новіша.',
  DENIED: 'Сповіщення заборонено. Дозвольте їх на iPhone: Параметри → Сповіщення → Repetytorii.',
  NO_CONNECTION: 'Немає звʼязку із сервером. Перевірте інтернет.',
  TAXES: `Про податки нагадаємо о ${TAX_REMINDER_TIME}: за 14 днів і за 1 день до строку декларації та за 5 днів і за 1 день до строку сплати.`,
  TIMEOUT: 'Телефон не відповів вчасно. Спробуйте ще раз.',
};

// --- Pure part ---

export function lessonStart(date, time) {
  const start = L.fromIso(date);
  const [hours, minutes] = time.split(':').map(Number);
  start.setHours(hours, minutes);
  return start.getTime();
}

// Members already marked absent are left out.
function pupilNames(state, lesson) {
  if (!lesson.isGroup) return lesson.title;
  return state.students.filter(({ id }) => lesson.members.includes(id) && !L.isAbsent(lesson, id))
    .map(({ name }) => name).sort((a, b) => a.localeCompare(b, LOCALE)).join(', ');
}

// A lesson with any status is held, cancelled or moved away; the new time of a moved one is a separate lesson.
export function upcomingLessons(state, now) {
  const today = L.toIso(new Date(now));
  return L.occurrences(state, L.KIND.BIOLOGY, today, L.addDays(today, DAYS_AHEAD)).filter((lesson) => !lesson.status)
    .map((lesson) => {
      const body = pupilNames(state, lesson);
      return {
        at: lessonStart(lesson.date, lesson.time), id: lesson.ownerId,
        title: `${lesson.isGroup ? 'Групове заняття' : 'Заняття'} о ${lesson.time}`, ...(body && { body }),
      };
    })
    .filter((lesson) => lesson.at > now);
}

const dayMonth = (iso) => L.fromIso(iso).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' });

// sw.js shows the title and body as they are and remembers shown entries by `at` and `id`.
// `at` is later than the reminder because the server pushes in advance.
export function upcomingTaxes(state, now) {
  const today = L.toIso(new Date(now));
  const until = L.addDays(today, DAYS_AHEAD);
  return taxReminders(state, today).filter(({ date }) => date <= until)
    .map(({ quarter, isDeclaration, date }) => ({
      at: lessonStart(date, TAX_REMINDER_TIME) + SERVER_LEAD_MS,
      id: `${quarter.id}-${isDeclaration ? 'declaration' : 'payment'}`,
      title: isDeclaration ? `Декларація до ${dayMonth(quarter.declareBy)}` : `Податки до ${dayMonth(quarter.payBy)}`,
    }))
    .filter(({ at }) => at > now);
}

export const upcomingReminders = (state, now) =>
  [...upcomingLessons(state, now), ...upcomingTaxes(state, now)].sort((a, b) => a.at - b.at);

// The nearest ones are enough: the list is sent again as time passes.
export const startTimes = (reminders) => [...new Set(reminders.map(({ at }) => at))].slice(0, MAX_TIMES);

// --- Phone and server ---

async function api(method, path, data) {
  let response;
  try {
    response = await fetch(SERVER_URL + path, {
      method, signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(data && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    });
  } catch (cause) {
    throw new Error(TEXT.NO_CONNECTION, { cause });
  }
  if (response.ok) return response;
  const { error } = await response.json().catch(() => ({}));
  throw new Error(`Сервер відповів помилкою: ${error ?? response.status}.`);
}

// These browser calls can wait forever, for example when the service worker was not installed.
function within(promise) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(TEXT.TIMEOUT)), TIMEOUT_MS); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function pushManager() {
  await within(navigator.serviceWorker.register(SERVICE_WORKER));
  return (await within(navigator.serviceWorker.ready)).pushManager;
}

async function subscribe(manager) {
  const { publicKey } = await (await api('GET', '/key')).json();
  return within(manager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey }));
}

function blockedReason() {
  // navigator.standalone exists only on Apple devices: false means a Safari tab.
  if (navigator.standalone === false) return TEXT.HOME_SCREEN;
  if (!['PushManager', 'Notification'].every((name) => name in globalThis) || !navigator.serviceWorker) return TEXT.OLD_SYSTEM;
  return Notification.permission === 'denied' ? TEXT.DENIED : '';
}

const isEnabled = () => Boolean(localStorage.getItem(ENABLED_KEY)) && !blockedReason() && Notification.permission === 'granted';

export function createReminders({ getState, esc }) {
  let problem = '';
  let busyText = '';
  let timer;
  let queue = Promise.resolve();

  function content() {
    const blocked = blockedReason();
    if (blocked) return `<p class="muted">${blocked}</p>`;
    if (busyText) return `<p class="muted">${busyText}</p>`;
    if (!isEnabled()) {
      return `<button class="primary" data-action="enable-reminders">Увімкнути сповіщення</button>
        <p class="muted">За 15 хвилин до заняття. ${TEXT.TAXES}</p>
        ${problem && `<p class="muted">Не увімкнено. ${esc(problem)}</p>`}`;
    }
    return `<p class="credit">Увімкнено: за 15 хвилин до заняття</p>
      <p class="muted">${TEXT.TAXES}</p>
      ${problem && `<p class="muted">Останні зміни ще не передано. ${esc(problem)} Застосунок спробує знову сам.</p>`}
      <button class="secondary" data-action="disable-reminders">Вимкнути</button>`;
  }

  // Only this section is redrawn: replacing the whole sheet would break an open file picker.
  function draw() {
    const section = document.getElementById(SECTION_ID);
    if (section) section.innerHTML = content();
  }

  // One task at a time. A failure is shown in the settings and never reaches the rest of the app.
  function enqueue(task) {
    queue = queue.then(task).then(() => { problem = ''; }, (error) => {
      problem = error.message;
      console.error(error);
    }).then(draw);
    return queue;
  }

  async function send() {
    if (!isEnabled()) return;
    const list = upcomingReminders(getState(), Date.now());
    await (await caches.open(LIST_CACHE)).put(LIST_FILE, new Response(JSON.stringify(list)));
    const manager = await pushManager();
    const { endpoint } = await manager.getSubscription() ?? await subscribe(manager);
    const data = { endpoint, times: startTimes(list) };
    // Written only after success, so anything unsent differs from it and is sent on the next occasion.
    const wanted = JSON.stringify(data);
    if (localStorage.getItem(SYNCED_KEY) === wanted) return;
    await api('PUT', '/subscription', data);
    localStorage.setItem(SYNCED_KEY, wanted);
  }

  function sync() {
    clearTimeout(timer);
    return isEnabled() ? enqueue(send) : queue;
  }

  function changed() {
    clearTimeout(timer);
    timer = setTimeout(sync, COMMIT_DELAY_MS);
  }

  async function enable() {
    // iOS asks only during the tap itself, so nothing may be awaited before this line.
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return draw();
    localStorage.setItem(ENABLED_KEY, 'on');
    busyText = 'Вмикаємо…';
    draw();
    await sync();
    if (problem) localStorage.removeItem(ENABLED_KEY);
    busyText = '';
    draw();
  }

  async function disable() {
    busyText = 'Вимикаємо…';
    draw();
    await enqueue(async () => {
      const subscription = await (await pushManager()).getSubscription();
      await subscription?.unsubscribe();
      localStorage.removeItem(ENABLED_KEY);
      localStorage.removeItem(SYNCED_KEY);
      await caches.delete(LIST_CACHE);
      // Offline is fine: the push address is dead now, and the server deletes it after the first refused push.
      if (subscription) await api('DELETE', '/subscription', { endpoint: subscription.endpoint }).catch(console.warn);
    });
    busyText = '';
    draw();
  }

  function start() {
    // Also when hidden: the app can be closed before the delay after a change is over.
    document.addEventListener('visibilitychange', sync);
    addEventListener('online', sync);
    return sync();
  }

  return {
    start, changed,
    section: () => `<h3>Сповіщення</h3><div id="${SECTION_ID}">${content()}</div>`,
    actions: { 'enable-reminders': enable, 'disable-reminders': disable },
  };
}
