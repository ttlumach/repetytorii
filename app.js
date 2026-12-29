import * as L from './logic.js';
import { MILITARY_LEVY_PERCENT, SINGLE_TAX_PERCENT, setTaxPaid, taxQuarters } from './taxes.js';
import { initTheme, transition } from './theme.js';

const { KIND, TYPE, STATUS, ATTENDANCE } = L;
const APP_NAME = 'Repetytorii';
const STORAGE_KEY = 'repetytorii-data';
// Always the same name, so a new copy replaces the old one in Files.
const BACKUP_FILE_NAME = 'repetytorii.json';
const UNSAVED_KEY = 'repetytorii-unsaved-since';
const DEFAULT_TIME = '15:00';
const DEFAULT_END_TIME = '16:00';
const DEFAULT_FORMAT = 'Онлайн';
const LOCALE = 'uk-UA';
const TAB = { LESSONS: 'lessons', TOPICS: 'topics', WALTZ: 'waltz', PAYMENTS: 'payments' };
const VIEW = { CALENDAR: 'calendar', TIMETABLE: 'timetable', PEOPLE: 'people', LIST: 'list', TAXES: 'taxes' };
const TAX_REMINDER_DAYS = 14;
const MAX_DOTS = 4;
const MONTH_LENGTH = 'YYYY-MM'.length;
const NEW_GROUP = 'new';
const SLOT_LISTS = ['slots', 'groupSlots'];
const OWNER_SEPARATOR = ':';
const FILTER_ALL = 'all';
const DAYS = ['Понеділок', 'Вівторок', 'Середа', 'Четвер', 'Пʼятниця', 'Субота', 'Неділя'];
const DAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'];
const TABS = {
  [TAB.LESSONS]: { label: 'Заняття', title: 'Заняття з біології', icon: '<path d="M8 5h13v11a5 5 0 0 1-5 5H3V10a5 5 0 0 1 5-5z"/><path d="M3.500 10.500H21M8.500 3v4M16 3v4"/><path d="M9 17.500c0-2.600 1.800-4 5.500-4 0 2.800-1.900 4.300-5.500 4z"/>' },
  [TAB.TOPICS]: { label: 'Теми', title: 'Теми з біології', icon: '<path d="M5 19C4 10 10 4 20.500 3.500 21 14 15 20 5 19z"/><path d="M3 21C7 15.500 11 11.500 15.500 8.500M9.500 14V9.800M9.500 14.200h4.700"/>' },
  [TAB.WALTZ]: { label: 'Вальс', title: 'Вальс', icon: '<path d="M9.500 17V6.500C13 6.500 17 5.500 20.500 3v12"/><path d="M9.500 17c0 2.500-2 4-6 4 0-3 2-4.800 6-4zM20.500 15c0 2.500-2 4-6 4 0-3 2-4.800 6-4z"/>' },
  [TAB.PAYMENTS]: { label: 'Оплата', title: 'Оплата', icon: '<path d="M8 5.500h13.500V14a5 5 0 0 1-5 5H2.500v-8.500a5 5 0 0 1 5.500-5z"/><path d="M2.500 10.500h19M6.500 15h4"/>' },
};
const ERROR_TEXT = {
  TARGET_TAKEN: 'На цей день і годину це заняття вже записане. Оберіть інший час.',
  END_BEFORE_START: 'Кінець заняття має бути пізніше за початок.',
  EMPTY_TOPIC: 'Введіть номер або назву теми.',
  MOVED_LESSON_ALREADY_MARKED: 'Перенесене заняття вже позначене. Спочатку скиньте позначку там.',
};

const $ = (selector) => document.querySelector(selector);
const sheet = $('#sheet');

// --- Storage: a damaged save is never overwritten ---

let state = load();
function load() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw === null) return L.emptyState();
  try {
    return L.validateState(JSON.parse(raw));
  } catch (error) {
    document.body.innerHTML = '<p class="empty">Не вдалося прочитати збережені дані. Вони не видалені. Не видаляйте застосунок.</p>';
    throw error;
  }
}

function commit(change, draw = render) {
  const before = JSON.stringify(state);
  try {
    change();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    localStorage.setItem(UNSAVED_KEY, localStorage.getItem(UNSAVED_KEY) ?? today());
  } catch (error) {
    state = JSON.parse(before);
    render();
    alert(ERROR_TEXT[error.message] ?? `Не збережено: ${error.message}`);
    return false;
  }
  draw();
  return true;
}

// --- Formatting ---

const today = () => L.toIso(new Date());
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const money = (amount) => `${amount.toLocaleString(LOCALE, { maximumFractionDigits: 2 })} ₴`;
const formatDate = (iso, options = { day: 'numeric', month: 'long' }) => L.fromIso(iso).toLocaleDateString(LOCALE, options);
const byName = (a, b) => a.name.localeCompare(b.name, LOCALE);
const slotsText = (owner) => L.activeSlots(owner)
  .sort((a, b) => a.day - b.day || a.time.localeCompare(b.time))
  .map((slot) => `${DAYS_SHORT[slot.day]} ${slot.time}`).join(', ') || 'без розкладу';
const initials = (name) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean);
const newTopics = (text) => lines(text).map((line) => L.makeTopic('', line));
const topicLabel = (topic) => [topic.number && `Тема ${topic.number}`, topic.name].filter(Boolean).join('. ');
const shortDates = (dates) => dates.map((date) => formatDate(date, { day: 'numeric', month: 'short' })).join(', ');
const find = (list, id) => list.find((item) => item.id === id);
const activeStudents = () => state.students.filter((student) => !student.archived).sort(byName);
const activeGroups = () => state.groups.filter((group) => !group.archived).sort(byName);

function balanceText(studentId) {
  const value = L.balance(state, studentId);
  if (value > 0) return `<span class="credit">наперед: ${money(value)}</span>`;
  if (value < 0) return `<span class="debt">не оплачено: ${money(-value)}</span>`;
  return '';
}

function progressText(item) {
  const topic = L.findTopic(state, item.topicId);
  const label = topic && esc(topicLabel(topic));
  const parts = [];
  if (label) parts.push(item.topicDone ? `<span class="finished">${label} · завершено</span>` : label);
  if (item.note) parts.push(esc(item.note));
  return parts.join(' · ');
}

// --- Screens ---

const ui = {
  tab: TAB.LESSONS,
  view: { [TAB.LESSONS]: VIEW.CALENDAR, [TAB.WALTZ]: VIEW.CALENDAR, [TAB.PAYMENTS]: VIEW.LIST },
  day: today(),
  filter: FILTER_ALL,
  person: '', // personValue of the child whose payments are shown, '' = everyone
  sheet: null, // { render, ...context }
};

const segments = (action, options, current) => `<div class="segments">${options.map(([value, label]) =>
  `<button data-action="${action}" data-id="${value}" aria-pressed="${value === current}">${label}</button>`).join('')}</div>`;

const card = ({ action, id, classes = '', left = '', title, sub = '', right = '' }) =>
  `<button class="card ${classes}" data-action="${action}" data-id="${esc(id)}">${left}
    <span class="body"><span class="name">${esc(title)}</span>${sub && `<br><span class="muted">${sub}</span>`}</span>${right}</button>`;

const MARKS = {
  [STATUS.HELD]: '<span class="mark held" aria-label="Відбулося">✓</span>',
  [STATUS.CANCELLED]: '<span class="mark cancelled" aria-label="Не відбулося">✕</span>',
};

const lessonClass = (lesson) => {
  if (lesson.kind === KIND.WALTZ) return KIND.WALTZ;
  return lesson.isGroup ? TYPE.GROUP : TYPE.INDIVIDUAL;
};

function lessonCard(lesson, covered) {
  const notes = [];
  if (lesson.kind === KIND.WALTZ) {
    const paid = state.payments.filter((payment) => payment.lessonKey === lesson.key);
    notes.push(`Були: ${lesson.present?.length ?? 0} з ${waltzMembers(lesson).length}`);
    if (paid.length) notes.push(money(paid.reduce((sum, payment) => sum + payment.amount, 0)));
  } else if (lesson.isGroup) {
    notes.push(esc(lesson.members.map((id) => find(state.students, id)?.name).join(', ')) || 'Ще немає учасників');
  }
  const names = (ids) => esc(ids.map((id) => find(state.students, id).name).join(', '));
  if (lesson.kind === KIND.BIOLOGY) {
    const absent = lesson.members.filter((id) => L.isAbsent(lesson, id));
    if (absent.length) notes.push(`Не було: ${names(absent)}`);
    if (lesson.members.some((id) => L.attendanceOf(lesson, id) === ATTENDANCE.FREE)) notes.push('безкоштовно');
  }
  const prepaid = [...(covered.get(lesson.key) ?? [])];
  if (prepaid.length) notes.push(`<span class="credit">Оплачено наперед${lesson.isGroup ? `: ${names(prepaid)}` : ''}</span>`);
  if (lesson.movedTo) notes.push(`Перенесено на ${formatDate(lesson.movedTo.date)}, ${lesson.movedTo.time}`);
  if (lesson.movedFrom) notes.push(`Перенесено з ${formatDate(lesson.movedFrom.date)}, ${lesson.movedFrom.time}`);
  const progress = progressText(lesson);
  const previous = !lesson.status && !progress && L.previousProgress(state, lesson);
  if (progress) notes.push(`<br>${progress}`);
  else if (previous) notes.push(`<br>Минулого разу: ${progressText(previous)}`);
  return card({
    action: 'open-lesson', id: lesson.key, classes: `${lessonClass(lesson)} ${lesson.status ?? ''}`,
    left: `<span class="time">${lesson.time}</span>`, title: lesson.title, sub: notes.join(' · ').replaceAll(' · <br>', '<br>').replace(/^<br>/, ''), right: MARKS[lesson.status] ?? '',
  });
}

const quarterTitle = (quarter) => `${quarter.number} квартал ${quarter.year}`;

function taxCard(quarter, isDeclaration) {
  const isLate = !quarter.paidOn && quarter.payBy < today();
  const text = isDeclaration
    ? `подати декларацію до ${formatDate(quarter.declareBy)}`
    : `${isLate ? '<span class="debt">прострочено:</span> ' : ''}сплатити до ${formatDate(quarter.payBy)}`;
  return card({
    action: 'open-taxes', id: quarter.id, classes: 'tax', title: `Податки за ${quarterTitle(quarter)}`,
    sub: quarter.paidOn ? 'сплачено' : text, right: `<span class="amount">${money(quarter.total)}</span>`,
  });
}

// Tax deadlines belong in the main calendar; near or missed ones are also pinned on top.
function taxCalendar(kind) {
  const quarters = kind === KIND.BIOLOGY ? taxQuarters(state, today()).filter((quarter) => quarter.income > 0) : [];
  const soon = L.addDays(today(), TAX_REMINDER_DAYS);
  return {
    pinned: quarters.filter((quarter) => !quarter.paidOn && quarter.payBy <= soon).map((quarter) => taxCard(quarter)).join(''),
    onDate: (date) => quarters.map((quarter) => {
      if (quarter.declareBy === date) return taxCard(quarter, true);
      return quarter.payBy === date ? taxCard(quarter) : '';
    }).join(''),
  };
}

function dayCell(date, lessons, hasTax) {
  const dots = lessons.slice(0, MAX_DOTS).map((lesson) => `<i class="${lessonClass(lesson)} ${lesson.status ?? ''}"></i>`);
  if (hasTax) dots.unshift('<i class="tax-dot"></i>');
  const classes = [
    date.slice(0, MONTH_LENGTH) === ui.day.slice(0, MONTH_LENGTH) ? '' : 'outside', date === today() ? 'today' : '',
  ].join(' ');
  const label = `${formatDate(date)}, занять: ${lessons.length}${hasTax ? ', податки' : ''}`;
  return `<button class="cell ${classes}" data-action="day" data-id="${date}" aria-pressed="${date === ui.day}" aria-label="${label}">
    <span>${Number(date.slice(-2))}</span><span class="dots">${dots.join('')}</span></button>`;
}

function calendar(kind) {
  const days = L.monthGrid(ui.day);
  const lessons = L.occurrences(state, kind, days[0], days.at(-1));
  const onDay = (date) => lessons.filter((lesson) => lesson.date === date);
  const { covered } = L.ledgers(state, today());
  const taxes = taxCalendar(kind);
  const cards = taxes.onDate(ui.day) + onDay(ui.day).map((lesson) => lessonCard(lesson, covered)).join('');
  return `${taxes.pinned}<section class="month">
      <div class="toolbar">
        <button class="icon-button" data-action="month" data-id="-1" aria-label="Попередній місяць">‹</button>
        <button class="range" data-action="day" data-id="${today()}" aria-label="До сьогоднішнього дня">${monthTitle({ date: ui.day })}</button>
        <button class="icon-button" data-action="month" data-id="1" aria-label="Наступний місяць">›</button>
      </div>
      <div class="grid">${DAYS_SHORT.map((name) => `<span class="muted">${name}</span>`).join('')}
        ${days.map((date) => dayCell(date, onDay(date), Boolean(taxes.onDate(date)))).join('')}</div>
    </section>
    <h2 class="day-title">${DAYS[L.weekday(ui.day)]}, ${formatDate(ui.day)}</h2>
    ${cards || '<p class="empty">Цього дня занять немає</p>'}
    <button class="secondary" data-action="new-extra">＋ Додати заняття на цей день</button>`;
}

function studentCard(student) {
  const group = find(state.groups, student.groupId);
  const parts = [];
  if (student.type !== TYPE.GROUP) parts.push(`${slotsText(student)}, ${money(student.price)}`);
  if (group) parts.push(`${esc(group.name)}: ${slotsText(group)}, ${money(student.groupPrice)}`);
  parts.push(balanceText(student.id));
  return card({
    action: 'edit-student', id: student.id, classes: student.type === TYPE.GROUP ? TYPE.GROUP : TYPE.INDIVIDUAL,
    title: student.name, sub: parts.filter(Boolean).join('<br>'),
  });
}

function timetableDay(day, rows) {
  return `<tbody>${rows.map((row, index) => `<tr class="${L.timetableRowType(row)}" data-action="edit-row" data-id="${row.id}">
    ${index ? '' : `<th scope="rowgroup" rowspan="${rows.length}">${DAYS[day]}</th>`}
    <td><button aria-label="Змінити: ${DAYS[day]}, ${row.start}">${row.start}–${row.end}</button></td>
    <td>${esc(row.pupils)}</td><td>${esc(row.format)}</td></tr>`).join('')}</tbody>`;
}

function timetableView() {
  const rows = L.timetableRows(state);
  const days = DAYS.map((_, day) => [day, rows.filter((row) => row.day === day)]).filter(([, own]) => own.length);
  return `<div class="toolbar"><div class="legend muted"><span class="individual">Індивідуальне</span><span class="group">Групове</span><span class="free">Вільно</span></div>
    <button class="icon-button plus" data-action="new-row" aria-label="Додати час у графік">＋</button></div>
    ${days.length ? `<table class="timetable"><thead><tr><th>День</th><th>Час</th><th>Учень/учні</th><th>Формат</th></tr></thead>
      ${days.map(([day, own]) => timetableDay(day, own)).join('')}</table>` : '<p class="empty">Натисніть ＋, щоб додати перший час.</p>'}`;
}

function lessonsScreen() {
  const view = ui.view[TAB.LESSONS];
  const tabs = segments('view', [[VIEW.CALENDAR, 'Календар'], [VIEW.TIMETABLE, 'Графік'], [VIEW.PEOPLE, 'Учні']], view);
  if (view === VIEW.TIMETABLE) return tabs + timetableView();
  const head = `${tabs}
    <div class="toolbar"><div class="legend muted"><span class="individual">Індивідуальне</span><span class="group">Групове</span></div>
    <button class="icon-button plus" data-action="new-student" aria-label="Додати учня">＋</button></div>`;
  if (view === VIEW.CALENDAR) return head + calendar(KIND.BIOLOGY);
  const students = activeStudents().map(studentCard).join('');
  const groups = activeGroups().map((group) => card({
    action: 'edit-group', id: group.id, classes: TYPE.GROUP, title: group.name,
    sub: `${slotsText(group)} · ${esc(L.groupStudents(state, group.id).map((s) => s.name).join(', ')) || 'немає учасників'}`,
  })).join('');
  return `${head}${students || '<p class="empty">Натисніть ＋, щоб додати першого учня.</p>'}${groups && `<h3>Групи</h3>${groups}`}`;
}

function topicsScreen() {
  const tiles = activeStudents().map((student) => {
    const topics = [...student.topics, ...(find(state.groups, student.groupId)?.topics ?? [])];
    const done = topics.filter((topic) => topic.done).length;
    return `<button class="tile" data-action="open-topics" data-id="${student.id}">
      <span class="avatar">${esc(initials(student.name))}</span>${esc(student.name)}
      <br><span class="muted">${topics.length ? `вивчено ${done} з ${topics.length}` : 'тем ще немає'}</span></button>`;
  }).join('');
  return `<div class="toolbar"><span class="muted">Натисніть на учня, щоб відкрити теми</span>
    <button class="icon-button plus" data-action="new-topics" aria-label="Додати учня і теми">＋</button></div>
    ${tiles ? `<div class="tiles">${tiles}</div>` : '<p class="empty">Учні зʼявляться тут автоматично після запису на заняття.</p>'}`;
}

function waltzScreen() {
  const view = ui.view[TAB.WALTZ];
  const head = `${segments('view', [[VIEW.CALENDAR, 'Календар'], [VIEW.PEOPLE, 'Групи']], view)}
    <div class="toolbar"><span class="muted">Групи та відвідування</span>
    <button class="icon-button plus" data-action="new-waltz" aria-label="Додати групу">＋</button></div>`;
  if (view === VIEW.CALENDAR) return head + calendar(KIND.WALTZ);
  const groups = state.waltzGroups.filter((group) => !group.archived).sort(byName).map((group) => card({
    action: 'edit-waltz', id: group.id, classes: KIND.WALTZ, title: group.name,
    sub: `${slotsText(group)} · ${esc(group.members.filter((m) => !m.archived).map((m) => m.name).join(', ')) || 'немає учасників'}`,
  })).join('');
  return head + (groups || '<p class="empty">Натисніть ＋, щоб створити першу групу.</p>');
}

function paymentCard(payment, covers) {
  const extra = [formatDate(payment.date)];
  if (payment.kind === KIND.WALTZ) extra.push('вальс');
  const dates = covers.get(payment.id);
  if (dates) extra.push(`за ${shortDates(dates)}`);
  if (payment.note) extra.push(esc(payment.note));
  return card({
    action: 'edit-payment', id: payment.id, title: payment.name, sub: extra.join(' · '),
    right: `<span class="amount">${money(payment.amount)}</span>`,
  });
}

const moneyCard = (name, text, amount, tone) => `<div class="card"><span class="body">${esc(name)}<br><span class="muted">${text}</span></span>
  <span class="${tone} amount">${money(amount)}</span></div>`;

function balanceSections(students) {
  const debts = students.filter((item) => item.unpaid.length).map((item) =>
    moneyCard(item.name, `за ${shortDates(item.unpaid.map((lesson) => lesson.date))}`, -item.balance, 'debt')).join('');
  const prepaid = students.filter((item) => item.balance > 0).map((item) => {
    const parts = [];
    if (item.upcoming.length) parts.push(`оплачені: ${shortDates(item.upcoming)}`);
    if (item.reserve) parts.push(`у резерві: ${money(item.reserve)}`);
    return moneyCard(item.name, parts.join(' · '), item.balance, 'credit');
  }).join('');
  return `${prepaid && `<h3>Оплачено наперед</h3>${prepaid}`}${debts && `<h3>Не оплачено</h3>${debts}`}`;
}

function taxesView() {
  const quarters = taxQuarters(state, today());
  const years = [...new Set(quarters.map((quarter) => quarter.year))];
  return `${years.map((year) => {
    const own = quarters.filter((quarter) => quarter.year === year);
    return `<h3 class="toolbar"><span>${year} рік</span><span>${money(own.reduce((sum, quarter) => sum + quarter.total, 0))}</span></h3>
      ${own.map((quarter) => `<div class="member tax-quarter"><h2>${quarterTitle(quarter)}</h2><dl>
        <dt>Дохід</dt><dd>${money(quarter.income)}</dd>
        <dt>Єдиний податок, ${SINGLE_TAX_PERCENT}%</dt><dd>${money(quarter.singleTax)}</dd>
        <dt>Військовий збір, ${MILITARY_LEVY_PERCENT}%</dt><dd>${money(quarter.militaryLevy)}</dd>
        <dt><b>Разом сплатити</b></dt><dd><b>${money(quarter.total)}</b></dd>
        <dt>Подати декларацію до</dt><dd>${formatDate(quarter.declareBy, FULL_DATE)}</dd>
        <dt>Сплатити до</dt><dd>${formatDate(quarter.payBy, FULL_DATE)}</dd></dl>
        <label class="check"><input type="checkbox" data-change="tax-paid" data-id="${quarter.id}" ${quarter.paidOn ? 'checked' : ''}>
        ${quarter.paidOn ? `Сплачено ${formatDate(quarter.paidOn)}` : 'Сплачено'}</label></div>`).join('')}`;
  }).join('')}
  <p class="muted">ФОП 3 група, без ПДВ і без ЄСВ. Дохід рахується за датою оплати: біологія і вальс разом. Якщо строк припадає на вихідний, показано попередню пʼятницю.</p>`;
}
const FULL_DATE = { day: 'numeric', month: 'long', year: 'numeric' };

function paymentsScreen() {
  const view = ui.view[TAB.PAYMENTS];
  const head = segments('view', [[VIEW.LIST, 'Оплати'], [VIEW.TAXES, 'Податки']], view);
  return head + (view === VIEW.TAXES ? taxesView() : paymentsView());
}

// Everyone who is active or has ever paid, within the chosen subject.
function personFilter() {
  const hasPaid = (person) => state.payments.some((payment) => payment.personId === person.id);
  const group = (label, kind, people) => {
    const items = people.filter((person) => !person.archived || hasPaid(person)).sort(byName)
      .map((person) => [personValue(kind, person.id), person.name]);
    const isHidden = !items.length || (ui.filter !== FILTER_ALL && ui.filter !== kind);
    return isHidden ? '' : `<optgroup label="${label}">${options(items, ui.person)}</optgroup>`;
  };
  return `<select data-change="person-filter" aria-label="Показати оплати учня">${options([['', 'Усі учні']], ui.person)}
    ${group('Біологія', KIND.BIOLOGY, state.students)}
    ${group('Вальс', KIND.WALTZ, state.waltzGroups.flatMap((item) => item.members))}</select>`;
}

function paymentsView() {
  const { covers, students } = L.ledgers(state, today());
  const rows = state.payments
    .filter((payment) => ui.filter === FILTER_ALL || payment.kind === ui.filter)
    .filter((payment) => !ui.person || personValue(payment.kind, payment.personId) === ui.person)
    .map((payment) => ({ date: payment.date, amount: payment.amount, html: paymentCard(payment, covers) }));
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const list = [...groupByMonth(rows)].map(([title, items]) => `<h3 class="toolbar"><span>${title}</span>
    <span>${money(items.reduce((sum, item) => sum + item.amount, 0))}</span></h3>${items.map((item) => item.html).join('')}`).join('');
  return `${segments('filter', [[FILTER_ALL, 'Усі'], [KIND.BIOLOGY, 'Біологія'], [KIND.WALTZ, 'Вальс']], ui.filter)}
    ${personFilter()}
    <div class="toolbar"><span class="muted">${ui.person ? `Усього оплачено: <b>${money(rows.reduce((sum, row) => sum + row.amount, 0))}</b>` : 'Проведені заняття вносяться самі'}</span>
    <button class="icon-button plus" data-action="new-payment" aria-label="Додати оплату">＋</button></div>
    ${ui.filter === KIND.WALTZ ? '' : balanceSections(students.filter((item) => !ui.person || personValue(KIND.BIOLOGY, item.id) === ui.person))}${list || '<p class="empty">Оплат ще немає.</p>'}`;
}

const monthTitle = (row) => formatDate(row.date, { month: 'long', year: 'numeric' });
function groupByMonth(rows) {
  const months = new Map();
  for (const row of rows) months.set(monthTitle(row), [...(months.get(monthTitle(row)) ?? []), row]);
  return months;
}

const SCREENS = {
  [TAB.LESSONS]: lessonsScreen, [TAB.TOPICS]: topicsScreen, [TAB.WALTZ]: waltzScreen, [TAB.PAYMENTS]: paymentsScreen,
};

let finishSwap = () => {};
// Swaps the screen exactly once, even when the next tap comes before the effect ends.
function navigate(kind, current, to, change) {
  finishSwap();
  const from = current();
  if (from === to) return;
  let isDone = false;
  const swap = () => { if (!isDone) { isDone = true; change(); } };
  finishSwap = swap;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { swap(); return; }
  const buttons = [...document.querySelectorAll(`[data-action="${kind}"]`)];
  const position = (id) => buttons.findIndex((button) => button.dataset.id === id);
  const rect = buttons[position(to)].getBoundingClientRect();
  transition({
    kind, from, swap, direction: Math.sign(position(to) - position(from)),
    origin: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
  });
}

// The reminder stays until a copy is saved; ✕ hides it for the rest of the day.
let reminderHiddenOn = '';
function renderReminder() {
  $('#reminder').hidden = reminderHiddenOn === today() || !L.isBackupDue(localStorage.getItem(UNSAVED_KEY), today());
}
function markBackedUp() {
  localStorage.removeItem(UNSAVED_KEY);
  renderReminder();
}

function renderScreen() {
  renderReminder();
  document.body.dataset.tab = ui.tab;
  $('#title').textContent = TABS[ui.tab].title;
  $('#screen').innerHTML = SCREENS[ui.tab]();
  $('#tabs').innerHTML = Object.entries(TABS).map(([id, tab]) =>
    `<button data-action="tab" data-id="${id}" ${id === ui.tab ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${tab.icon}</svg>${tab.label}</button>`).join('');
}

function render() {
  renderScreen();
  // Clearing a mark can remove a lesson whose weekly slot no longer exists.
  if (ui.sheet?.render === lessonSheet && !currentLesson()) closeSheet();
  else if (ui.sheet) renderSheet();
}

// --- Sheets ---

function renderSheet() {
  const { title, body } = ui.sheet.render(ui.sheet);
  sheet.innerHTML = `<div class="sheet-head"><h2>${esc(title)}</h2>
    <button class="icon-button" data-action="close" aria-label="Закрити">✕</button></div>${body}`;
}

function openSheet(renderFn, context = {}) {
  ui.sheet = { render: renderFn, ...context };
  renderSheet();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
const closeSheet = () => sheet.close();
sheet.addEventListener('close', () => { ui.sheet = null; sheet.innerHTML = ''; renderScreen(); });
sheet.addEventListener('click', (event) => { if (event.target === sheet) closeSheet(); });

const field = (label, name, type, value, attributes = '') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${attributes}></label>`;
const options = (items, selected) => items.map(([value, label]) =>
  `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');

const slotsEditor = (list, slots, label = 'Дні тижня та години') => `<label>${label}</label>${slots.map((slot, index) => `<div class="row">
    <select name="${list}-day" aria-label="День тижня">${options(DAYS.map((name, day) => [day, name]), slot.day)}</select>
    <input name="${list}-time" type="time" value="${slot.time}" required aria-label="Година">
    <button type="button" class="icon-button" data-action="remove-slot" data-id="${list}${OWNER_SEPARATOR}${index}" aria-label="Прибрати день">✕</button></div>`).join('')}
  <button type="button" class="secondary" data-action="add-slot" data-id="${list}">＋ Ще один день</button>`;

const fromField = (draft) => field(draft.id ? 'Зміни розкладу діють з' : 'Займається з', 'from', 'date', draft.from, 'required');
const defaultSlots = () => [{ day: L.weekday(today()), time: DEFAULT_TIME }];
const copySlots = (owner) => L.activeSlots(owner).map(({ day, time }) => ({ day, time }));

// Copies form inputs into the draft, so adding a row does not lose typed text.
function readDraft() {
  const form = sheet.querySelector('form');
  const { draft } = ui.sheet;
  const data = new FormData(form);
  const isSlot = (name) => SLOT_LISTS.some((list) => name.startsWith(`${list}-`));
  for (const [name, value] of data) if (!isSlot(name)) draft[name] = value.trim();
  for (const list of SLOT_LISTS) {
    if (!form.querySelector(`[data-action="add-slot"][data-id="${list}"]`)) continue;
    const times = data.getAll(`${list}-time`);
    draft[list] = data.getAll(`${list}-day`).map((day, index) => ({ day: Number(day), time: times[index] }));
  }
  return draft;
}

function studentSheet({ draft }) {
  const hasIndividual = draft.type !== TYPE.GROUP;
  const hasGroup = draft.type !== TYPE.INDIVIDUAL;
  const priceField = (label, name) => field(label, name, 'number', draft[name], 'required min="0" step="any" inputmode="decimal"');
  let groupPart = '';
  if (hasGroup) {
    const list = activeGroups().map((group) => [group.id, `${group.name} (${slotsText(group)})`]);
    groupPart = `<label>Група<select name="groupId" data-refresh>${options([...list, [NEW_GROUP, '＋ Створити нову групу']], draft.groupId)}</select></label>`;
    if (draft.groupId === NEW_GROUP) {
      groupPart += field('Назва нової групи', 'groupName', 'text', draft.groupName, 'required')
        + slotsEditor('groupSlots', draft.groupSlots, 'Коли займається група');
    } else {
      const members = L.groupStudents(state, draft.groupId).filter((student) => student.id !== draft.id);
      groupPart += `<p class="muted">Уже в групі: ${esc(members.map((s) => s.name).join(', ')) || 'нікого'}. Дні та години беруться з групи.</p>`;
    }
    groupPart += priceField('Ціна групового заняття, ₴', 'groupPrice');
  }
  return {
    title: draft.id ? 'Учень' : 'Новий учень',
    body: `<form data-submit="save-student">
      ${field('Імʼя та прізвище', 'name', 'text', draft.name, 'required autocomplete="off"')}
      <label>Тип заняття<select name="type" data-refresh>${options([
        [TYPE.INDIVIDUAL, 'Індивідуальне'], [TYPE.GROUP, 'Групове'], [TYPE.BOTH, 'Індивідуальне і групове'],
      ], draft.type)}</select></label>
      ${hasIndividual ? slotsEditor('slots', draft.slots, 'Індивідуальні заняття') + priceField('Ціна індивідуального заняття, ₴', 'price') : ''}
      ${groupPart}
      ${fromField(draft)}
      <button class="primary">Зберегти</button></form>
      ${draft.id ? '<button class="danger" data-action="delete-student">Прибрати учня</button>' : ''}`,
  };
}

function saveStudent() {
  const draft = readDraft();
  const saved = commit(() => {
    let student = find(state.students, draft.id);
    if (!student) {
      student = { id: L.makeId(), slots: [], topics: [], joined: draft.from };
      state.students.push(student);
    }
    let groupId = draft.type === TYPE.INDIVIDUAL ? null : draft.groupId;
    if (groupId === NEW_GROUP) {
      const group = { id: L.makeId(), name: draft.groupName, slots: [], topics: [] };
      L.applySlots(group, draft.groupSlots, draft.from);
      state.groups.push(group);
      groupId = group.id;
    }
    if (groupId && groupId !== student.groupId) student.joined = draft.from;
    Object.assign(student, {
      name: draft.name, type: draft.type, groupId, price: Number(draft.price), groupPrice: Number(draft.groupPrice),
    });
    L.applySlots(student, draft.type === TYPE.GROUP ? [] : draft.slots, draft.from);
  });
  if (saved) closeSheet();
}

function timetableSheet({ draft }) {
  return {
    title: draft.id ? 'Час у графіку' : 'Новий час у графіку',
    body: `<form data-submit="save-row">
      <label>День<select name="day">${options(DAYS.map((name, day) => [day, name]), draft.day)}</select></label>
      <div class="row">${field('Початок', 'start', 'time', draft.start, 'required')}${field('Кінець', 'end', 'time', draft.end, 'required')}</div>
      ${field('Учень/учні (порожньо, якщо вільно)', 'pupils', 'text', draft.pupils, 'autocomplete="off"')}
      ${field('Формат', 'format', 'text', draft.format, 'autocomplete="off"')}
      <p class="muted">Зміни тут не впливають на календар.</p>
      <button class="primary">Зберегти</button></form>
      ${draft.id ? '<button class="danger" data-action="delete-row">Видалити з графіка</button>' : ''}`,
  };
}

function groupSheet({ draft }) {
  const members = L.groupStudents(state, draft.id);
  return {
    title: 'Група',
    body: `<form data-submit="save-group">${field('Назва', 'name', 'text', draft.name, 'required')}
      ${slotsEditor('slots', draft.slots)}${fromField(draft)}<button class="primary">Зберегти</button></form>
      <h3>Учасники</h3>${members.map(studentCard).join('') || '<p class="muted">Немає учасників</p>'}
      <button class="secondary" data-action="add-member">＋ Додати учасника</button>
      ${members.length ? '' : '<button class="danger" data-action="delete-group">Прибрати групу</button>'}`,
  };
}

function waltzSheet({ draft }) {
  return {
    title: draft.id ? 'Група вальсу' : 'Нова група вальсу',
    body: `<form data-submit="save-waltz">${field('Назва', 'name', 'text', draft.name, 'required')}
      ${slotsEditor('slots', draft.slots)}${fromField(draft)}
      <h3>Учасники</h3>${draft.members.map((member, index) => `<div class="row"><span>${esc(member.name)}</span>
        <button type="button" class="icon-button" data-action="remove-waltz-member" data-id="${index}" aria-label="Прибрати: ${esc(member.name)}">✕</button></div>`).join('')}
      <label>Додати учасників (кожне імʼя з нового рядка)<textarea name="newMembers">${esc(draft.newMembers)}</textarea></label>
      <button class="primary">Зберегти</button></form>
      ${draft.id ? '<button class="danger" data-action="delete-waltz">Прибрати групу</button>' : ''}`,
  };
}

function saveWaltz() {
  const draft = readDraft();
  const saved = commit(() => {
    let group = find(state.waltzGroups, draft.id);
    if (!group) {
      group = { id: L.makeId(), slots: [], members: [] };
      state.waltzGroups.push(group);
    }
    group.name = draft.name;
    for (const member of group.members) member.archived = !draft.members.some((item) => item.id === member.id);
    group.members.push(...lines(draft.newMembers).map((name) => ({ id: L.makeId(), name })));
    L.applySlots(group, draft.slots, draft.from);
  });
  if (saved) closeSheet();
}

function currentLesson() {
  const { key, date, kind } = ui.sheet;
  return L.occurrences(state, kind, date, date).find((lesson) => lesson.key === key);
}

// Current members plus anyone already marked for this lesson.
function waltzMembers(lesson) {
  const group = find(state.waltzGroups, lesson.ownerId);
  return group.members.filter((member) => (!group.archived && !member.archived)
    || lesson.present?.includes(member.id) || L.waltzPayment(state, lesson.key, member.id));
}

function waltzLessonBody(lesson, expandedId) {
  return waltzMembers(lesson).map((member) => {
    const isPresent = lesson.present?.includes(member.id);
    const payment = L.waltzPayment(state, lesson.key, member.id);
    const isOpen = member.id === expandedId;
    const summary = [isPresent ? '✓ був/була' : '', payment ? money(payment.amount) : ''].filter(Boolean).join(' · ');
    return `<div class="member"><button class="member-head" data-action="expand" data-id="${member.id}" aria-expanded="${isOpen}">
      <span>${esc(member.name)}<br><span class="muted">${summary || 'не позначено'}</span></span><span class="plus">${isOpen ? '−' : '＋'}</span></button>
      ${isOpen ? `<label class="check"><input type="checkbox" data-change="present" data-id="${member.id}" ${isPresent ? 'checked' : ''}>Був/була на занятті</label>
        <label>Оплата, ₴<input type="number" min="0" step="any" inputmode="decimal" data-change="waltz-amount" data-id="${member.id}" value="${payment?.amount ?? ''}"></label>` : ''}</div>`;
  }).join('') || '<p class="muted">У групі ще немає учасників.</p>';
}

function topicChoices(lesson) {
  if (!lesson.isGroup) return [[lesson.title, find(state.students, lesson.ownerId).topics]];
  const members = lesson.members.map((id) => find(state.students, id));
  return [['Групові', find(state.groups, lesson.ownerId).topics], ...members.map((student) => [student.name, student.topics])];
}

function progressEditor(lesson) {
  const previous = L.previousProgress(state, lesson);
  const topicPart = lesson.kind === KIND.WALTZ ? '' : `<label>Тема<select data-change="lesson-topic">${options([['', 'Не вибрано']], lesson.topicId ?? '')}
      ${topicChoices(lesson).filter(([, topics]) => topics.length).map(([name, topics]) =>
        `<optgroup label="${esc(name)}">${options(topics.map((topic) => [topic.id, topicLabel(topic)]), lesson.topicId)}</optgroup>`).join('')}</select></label>
    ${lesson.topicId ? `<label class="check"><input type="checkbox" class="topic-check" data-change="topic-done" ${lesson.topicDone ? 'checked' : ''}>Тему завершено</label>`
      : '<p class="muted">Нові теми додаються у вкладці «Теми».</p>'}`;
  return `${previous ? `<p class="previous"><b>Минулого разу, ${formatDate(previous.date)}:</b><br>${progressText(previous)}</p>` : ''}${topicPart}
    <label>Де зупинились на цьому занятті<textarea data-change="note" placeholder="Наприклад: 8-й слайд">${esc(lesson.note)}</textarea></label>`;
}

const ATTENDANCE_LABELS = {
  [ATTENDANCE.PRESENT]: 'Був/була',
  [ATTENDANCE.FREE]: 'Був/була, безкоштовно',
  [ATTENDANCE.EXCUSED]: 'Не було, попередили (без оплати)',
  [ATTENDANCE.UNEXCUSED]: 'Не було, не попередили (з оплатою)',
};

function memberRow(lesson, id) {
  const attendance = L.attendanceOf(lesson, id);
  const isCharged = [ATTENDANCE.PRESENT, ATTENDANCE.UNEXCUSED].includes(attendance);
  const details = lesson.status === STATUS.CANCELLED ? '' : `<div class="row">
      <select class="attendance" data-change="attendance" data-id="${id}" aria-label="Присутність">${options(Object.entries(ATTENDANCE_LABELS), attendance)}</select>
      ${isCharged ? `<input class="charge" type="number" min="0" step="any" inputmode="decimal" data-change="charge" data-id="${id}" value="${L.priceFor(state, lesson, id)}" aria-label="Ціна заняття, ₴">` : ''}</div>`;
  return `<div class="member"><div class="row"><span>${esc(find(state.students, id).name)}<br><span class="muted">${balanceText(id)}</span></span>
    <button class="pay-button" data-action="pay-lesson" data-id="${id}">₴ Оплата</button></div>${details}</div>`;
}

function lessonSheet(context) {
  const lesson = currentLesson();
  const when = `<p class="muted">${DAYS[L.weekday(lesson.date)]}, ${formatDate(lesson.date)}, ${lesson.time}</p>`;
  if (lesson.kind === KIND.WALTZ) return { title: lesson.title, body: when + waltzLessonBody(lesson, context.expandedId) + progressEditor(lesson) };

  const members = lesson.members.map((id) => memberRow(lesson, id)).join('');
  const button = (status, label, action = 'mark') =>
    `<button data-action="${action}" data-id="${status}" aria-pressed="${lesson.status === status}">${label}</button>`;
  const moveForm = context.isMoving ? `<form data-submit="move"><div class="row">
      ${field('Новий день', 'date', 'date', lesson.date, 'required')}${field('Година', 'time', 'time', lesson.time, 'required')}</div>
      <button class="primary">Перенести</button></form>` : '';
  if (lesson.status === STATUS.MOVED) {
    return {
      title: lesson.title,
      body: `${when}<p>Перенесено на ${formatDate(lesson.movedTo.date)}, ${lesson.movedTo.time}. Позначте заняття там.</p>
        <button class="secondary" data-action="clear">Скасувати перенесення</button>`,
    };
  }
  return {
    title: lesson.title,
    body: `${when}${members || '<p class="muted">Ще немає учасників</p>'}
      <div class="statuses">${button(STATUS.HELD, '✓<br>Відбулося')}${button(STATUS.CANCELLED, '✕<br>Не відбулося')}${button(STATUS.MOVED, '→<br>Перенесено', 'start-move')}</div>
      ${moveForm}${progressEditor(lesson)}${lesson.status ? '<button class="secondary" data-action="clear">Скинути позначку</button>' : ''}
      ${lesson.extra ? '<button class="danger" data-action="remove-extra">Видалити заняття</button>' : ''}`,
  };
}

function topicList(owner, title) {
  return `<h3>${esc(title)}</h3>${owner.topics.map((topic) => `<div class="row"><label class="check">
      <input type="checkbox" class="topic-check" data-change="topic" data-id="${topic.id}" ${topic.done ? 'checked' : ''}>
      <span class="${topic.done ? 'finished' : ''}">${esc(topicLabel(topic))}</span></label>
      <button class="icon-button" data-action="delete-topic" data-id="${topic.id}" aria-label="Видалити тему">✕</button></div>`).join('') || '<p class="muted">Тем ще немає.</p>'}
    <form class="row topic-form" data-submit="add-topic"><input type="hidden" name="ownerId" value="${owner.id}">
      <input name="number" inputmode="numeric" placeholder="№" aria-label="Номер теми" autocomplete="off">
      <input name="topicName" placeholder="Назва теми" aria-label="Назва теми" autocomplete="off">
      <button class="icon-button plus" aria-label="Додати тему">＋</button></form>`;
}

function topicsSheet({ studentId }) {
  const student = find(state.students, studentId);
  const group = find(state.groups, student.groupId);
  return {
    title: student.name,
    body: `${topicList(student, 'Індивідуальні теми')}${group ? topicList(group, `Групові теми: ${group.name}`) : ''}`,
  };
}

function extraSheet({ kind, day }) {
  const groups = (kind === KIND.WALTZ ? state.waltzGroups.filter((group) => !group.archived) : activeGroups()).map((group) => [group.id, group.name]);
  const students = kind === KIND.WALTZ ? [] : activeStudents().map((student) => [student.id, student.name]);
  if (!groups.length && !students.length) return { title: 'Нове заняття', body: '<p class="empty">Спочатку додайте учня або групу.</p>' };
  return {
    title: 'Нове заняття',
    body: `<form data-submit="save-extra"><label>Хто<select name="ownerId">
        ${students.length ? `<optgroup label="Індивідуально">${options(students)}</optgroup>` : ''}
        ${groups.length ? `<optgroup label="Група">${options(groups)}</optgroup>` : ''}</select></label>
      <div class="row">${field('День', 'date', 'date', day, 'required')}${field('Година', 'time', 'time', DEFAULT_TIME, 'required')}</div>
      <p class="muted">Разове заняття поза графіком.</p><button class="primary">Додати</button></form>`,
  };
}

const newTopicsSheet = () => ({
  title: 'Новий учень і теми',
  body: `<form data-submit="save-topic-student">${field('Імʼя та прізвище', 'name', 'text', '', 'required autocomplete="off"')}
    <label>Теми (кожна з нового рядка)<textarea name="topics"></textarea></label>
    <p class="muted">Дні та оплату можна додати пізніше: Заняття → Учні.</p><button class="primary">Зберегти</button></form>`,
});

const PERSON_SEPARATOR = ':';
const personValue = (kind, id) => `${kind}${PERSON_SEPARATOR}${id}`;
function paymentPeople(draft) {
  const waltz = state.waltzGroups.flatMap((group) => group.members.map((member) => ({ ...member, archived: member.archived || group.archived })));
  const list = (people, kind) => people.filter((person) => !person.archived || personValue(kind, person.id) === draft.person)
    .sort(byName).map((person) => [personValue(kind, person.id), person.name]);
  return { biology: list(state.students, KIND.BIOLOGY), waltz: list(waltz, KIND.WALTZ) };
}

function paymentSheet({ draft }) {
  const people = paymentPeople(draft);
  if (!people.biology.length && !people.waltz.length) return { title: 'Нова оплата', body: '<p class="empty">Спочатку додайте учня.</p>' };
  return {
    title: draft.id ? 'Оплата' : 'Нова оплата',
    body: `<form data-submit="save-payment">
      <label>Хто оплатив<select name="person" required><optgroup label="Біологія">${options(people.biology, draft.person)}</optgroup><optgroup label="Вальс">${options(people.waltz, draft.person)}</optgroup></select></label>
      ${field('Дата оплати', 'date', 'date', draft.date, 'required')}
      ${field('Сума, ₴', 'amount', 'number', draft.amount, 'required min="0" step="any" inputmode="decimal"')}
      <p class="muted">Сума сама розподіляється на заняття за датою. Решта лишається в резерві.</p>
      ${field('Примітка', 'note', 'text', draft.note)}
      <button class="primary">Зберегти</button></form>
      ${draft.id ? '<button class="danger" data-action="delete-payment">Видалити оплату</button>' : ''}`,
  };
}

function savePayment() {
  const draft = readDraft();
  const saved = commit(() => {
    const [kind, personId] = draft.person.split(PERSON_SEPARATOR);
    const people = kind === KIND.BIOLOGY ? state.students : state.waltzGroups.flatMap((group) => group.members);
    let payment = find(state.payments, draft.id) ?? L.autoPaymentOn(state, personId, draft.date);
    if (!payment) {
      payment = { id: L.makeId() };
      state.payments.push(payment);
    }
    // A payment reassigned to someone else no longer belongs to the original lesson.
    if (payment.personId !== personId) delete payment.lessonKey;
    Object.assign(payment, {
      kind, personId, name: find(people, personId).name, date: draft.date,
      amount: Number(draft.amount), note: draft.note, edited: true,
    });
  });
  if (saved) closeSheet();
}

const backupSheet = () => ({
  title: 'Резервна копія',
  body: `<p>Дані зберігаються лише на цьому телефоні. Якщо видалити застосунок, вони зникнуть. Час від часу зберігайте копію у «Файли», щоразу в ту саму папку, і натискайте «Замінити».</p>
    <button class="primary" data-action="export">Зберегти копію</button>
    <label>Відновити з копії<input type="file" accept="application/json,.json" data-change="import"></label>`,
});

async function exportBackup() {
  const file = new File([JSON.stringify(state)], BACKUP_FILE_NAME, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      markBackedUp();
    } catch (error) {
      if (error.name !== 'AbortError') alert(`Копію не збережено: ${error.message}`);
    }
    return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href));
  markBackedUp();
}

async function importBackup(input) {
  const [file] = input.files;
  if (!file) return;
  let data;
  try {
    data = L.validateState(JSON.parse(await file.text()));
  } catch {
    alert('Цей файл не є копією Repetytorii. Поточні дані не змінено.');
    return;
  }
  if (!confirm('Замінити всі поточні дані даними з копії?')) return;
  if (!commit(() => { state = data; })) return;
  markBackedUp();
  closeSheet();
}

// --- Actions ---

const blankStudent = (extra = {}) => ({
  name: '', type: TYPE.INDIVIDUAL, groupSlots: defaultSlots(), groupPrice: '', groupId: activeGroups()[0]?.id ?? NEW_GROUP, groupName: `Група ${state.groups.length + 1}`,
  slots: defaultSlots(), price: '', from: today(), ...extra,
});

function removeOwner(collection, question) {
  if (!confirm(question)) return;
  const { id } = ui.sheet.draft;
  closeSheet();
  commit(() => L.endOwner(state, find(state[collection], id), today()));
}

const ACTIONS = {
  tab: (id) => navigate('tab', () => ui.tab, id, () => { ui.tab = id; ui.day = today(); render(); scrollTo(0, 0); }),
  view: (id) => navigate('view', () => ui.view[ui.tab], id, () => { ui.view[ui.tab] = id; render(); }),
  filter: (id) => { ui.filter = id; ui.person = ''; render(); },
  day: (date) => { ui.day = date; render(); },
  month: (offset) => {
    const start = L.monthStart(ui.day, Number(offset));
    ui.day = start === L.monthStart(today()) ? today() : start;
    render();
  },
  close: closeSheet,
  backup: () => openSheet(backupSheet),
  export: exportBackup,
  'hide-reminder': () => { reminderHiddenOn = today(); renderReminder(); },

  'new-student': () => openSheet(studentSheet, { draft: blankStudent() }),
  'edit-student': (id) => {
    const student = find(state.students, id);
    openSheet(studentSheet, { draft: blankStudent({
      id, name: student.name, type: student.type, price: student.price, groupPrice: student.groupPrice,
      slots: copySlots(student),
      ...(student.groupId && { groupId: student.groupId }),
    }) });
  },
  'delete-student': () => removeOwner('students', 'Прибрати учня зі списків і майбутнього розкладу? Проведені заняття й оплати залишаться.'),
  'edit-group': (id) => {
    const group = find(state.groups, id);
    openSheet(groupSheet, { draft: { id, name: group.name, slots: copySlots(group), from: today() } });
  },
  'add-member': () => openSheet(studentSheet, { draft: blankStudent({ type: TYPE.GROUP, groupId: ui.sheet.draft.id }) }),
  'delete-group': () => removeOwner('groups', 'Прибрати групу?'),
  'add-slot': (list) => { readDraft()[list].push(...defaultSlots()); renderSheet(); },
  'remove-slot': (id) => {
    const [list, index] = id.split(OWNER_SEPARATOR);
    readDraft()[list].splice(Number(index), 1);
    renderSheet();
  },

  'new-row': () => openSheet(timetableSheet, { draft: {
    day: L.weekday(today()), start: DEFAULT_TIME, end: DEFAULT_END_TIME, pupils: '', format: DEFAULT_FORMAT,
  } }),
  'edit-row': (id) => openSheet(timetableSheet, { draft: { ...find(state.timetable, id) } }),
  'delete-row': () => {
    if (!confirm('Видалити цей час із графіка?')) return;
    const { id } = ui.sheet.draft;
    closeSheet();
    commit(() => { state.timetable = state.timetable.filter((row) => row.id !== id); });
  },

  'new-waltz': () => openSheet(waltzSheet, { draft: {
    name: `Група ${state.waltzGroups.length + 1}`, slots: defaultSlots(), members: [], newMembers: '', from: today(),
  } }),
  'edit-waltz': (id) => {
    const group = find(state.waltzGroups, id);
    openSheet(waltzSheet, { draft: {
      id, name: group.name, slots: copySlots(group), members: group.members.filter((m) => !m.archived), newMembers: '', from: today(),
    } });
  },
  'remove-waltz-member': (id) => { readDraft().members.splice(Number(id), 1); renderSheet(); },
  'delete-waltz': () => removeOwner('waltzGroups', 'Прибрати групу з майбутнього розкладу? Минулі заняття й оплати залишаться.'),

  'open-lesson': (key) => {
    const kind = ui.tab === TAB.WALTZ ? KIND.WALTZ : KIND.BIOLOGY;
    openSheet(lessonSheet, { key, kind, date: key.split(L.KEY_SEPARATOR)[1] });
  },
  mark: (status) => { ui.sheet.isMoving = false; commit(() => L.markLesson(state, currentLesson(), status)); },
  clear: () => commit(() => L.clearStatus(state, currentLesson())),
  'new-extra': () => openSheet(extraSheet, { kind: ui.tab === TAB.WALTZ ? KIND.WALTZ : KIND.BIOLOGY, day: ui.day }),
  'remove-extra': () => {
    if (confirm('Видалити це заняття?')) commit(() => L.removeExtraLesson(state, currentLesson()));
  },
  'start-move': () => { ui.sheet.isMoving = true; renderSheet(); },
  expand: (id) => { ui.sheet.expandedId = ui.sheet.expandedId === id ? null : id; renderSheet(); },

  'open-topics': (id) => openSheet(topicsSheet, { studentId: id }),
  'new-topics': () => openSheet(newTopicsSheet),
  'delete-topic': (id) => {
    if (!confirm('Видалити тему?')) return;
    commit(() => {
      for (const owner of [...state.students, ...state.groups]) owner.topics = owner.topics.filter((topic) => topic.id !== id);
    });
  },

  'open-taxes': () => { ui.tab = TAB.PAYMENTS; ui.view[TAB.PAYMENTS] = VIEW.TAXES; render(); scrollTo(0, 0); },
  'pay-lesson': (id) => {
    const lesson = currentLesson();
    const own = L.findLessonPayment(state, lesson.key, id);
    openSheet(paymentSheet, { draft: {
      date: lesson.date, amount: L.priceFor(state, lesson, id), note: '', ...own, person: personValue(KIND.BIOLOGY, id),
    } });
  },
  'new-payment': () => openSheet(paymentSheet, { draft: { person: ui.person, date: today(), amount: '', note: '' } }),
  'edit-payment': (id) => {
    const payment = find(state.payments, id);
    openSheet(paymentSheet, { draft: { ...payment, person: personValue(payment.kind, payment.personId) } });
  },
  'delete-payment': () => {
    if (!confirm('Видалити оплату?')) return;
    const { id } = ui.sheet.draft;
    closeSheet();
    commit(() => { state.payments = state.payments.filter((payment) => payment.id !== id); });
  },
};

const SUBMITS = {
  'save-student': saveStudent,
  'save-waltz': saveWaltz,
  'save-row': () => {
    const draft = readDraft();
    if (commit(() => L.saveTimetableRow(state, draft))) closeSheet();
  },
  'save-payment': savePayment,
  'save-group': () => {
    const draft = readDraft();
    const saved = commit(() => {
      const group = find(state.groups, draft.id);
      group.name = draft.name;
      L.applySlots(group, draft.slots, draft.from);
    });
    if (saved) closeSheet();
  },
  'save-topic-student': (data) => {
    const saved = commit(() => state.students.push({
      id: L.makeId(), name: data.get('name').trim(), type: TYPE.INDIVIDUAL, groupId: null, price: 0, groupPrice: 0,
      joined: today(), slots: [], topics: newTopics(data.get('topics')),
    }));
    if (saved) closeSheet();
  },
  'add-topic': (data) => commit(() => {
    const topic = L.makeTopic(data.get('number').trim(), data.get('topicName').trim());
    if (!topicLabel(topic)) throw new Error('EMPTY_TOPIC');
    find([...state.students, ...state.groups], data.get('ownerId')).topics.push(topic);
  }),
  'save-extra': (data) => {
    if (commit(() => L.addExtraLesson(state, ui.sheet.kind, data.get('ownerId'), data.get('date'), data.get('time')))) {
      ui.day = data.get('date');
      closeSheet();
    }
  },
  move: (data) => {
    if (commit(() => L.moveLesson(state, currentLesson(), data.get('date'), data.get('time')))) {
      ui.day = data.get('date');
      closeSheet();
      render();
    }
  },
};

const CHANGES = {
  attendance: (input) => commit(() => L.setAttendance(state, currentLesson(), input.dataset.id, input.value)),
  // Redrawing the sheet here would swallow the tap that ended the typing.
  charge: (input) => commit(() => L.setCharge(state, currentLesson(), input.dataset.id, Number(input.value)), renderScreen),
  'lesson-topic': (input) => commit(() => L.setProgress(state, currentLesson(), { topicId: input.value, topicDone: false })),
  'topic-done': (input) => commit(() => L.setProgress(state, currentLesson(), { topicDone: input.checked })),
  present: (input) => commit(() => L.setPresent(state, currentLesson(), input.dataset.id, input.checked)),
  'waltz-amount': (input) => {
    const lesson = currentLesson();
    const member = waltzMembers(lesson).find((item) => item.id === input.dataset.id);
    commit(() => L.setWaltzPayment(state, lesson, member, Number(input.value)), renderScreen);
  },
  note: renderScreen,
  topic: (input) => commit(() => {
    L.findTopic(state, input.dataset.id).done = input.checked;
  }),
  'person-filter': (input) => { ui.person = input.value; render(); },
  'tax-paid': (input) => commit(() => setTaxPaid(state, input.dataset.id, input.checked && today())),
  import: importBackup,
};

document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (button) ACTIONS[button.dataset.action](button.dataset.id);
});
document.addEventListener('submit', (event) => {
  event.preventDefault();
  const nameInput = event.target.elements.name;
  if (nameInput && !nameInput.value.trim()) {
    nameInput.value = '';
    nameInput.reportValidity();
    return;
  }
  SUBMITS[event.target.dataset.submit](new FormData(event.target));
});
// Notes are saved while typing, so closing the app mid-sentence loses nothing.
document.addEventListener('input', ({ target }) => {
  if (target.dataset.change === 'note') commit(() => L.setProgress(state, currentLesson(), { note: target.value.trim() }), () => {});
});
document.addEventListener('change', (event) => {
  const { target } = event;
  if (target.dataset.change) CHANGES[target.dataset.change](target);
  if ('refresh' in target.dataset) { readDraft(); renderSheet(); }
});

// The app can stay open in the background for days.
document.addEventListener('visibilitychange', renderReminder);

document.title = APP_NAME;
initTheme();
render();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
