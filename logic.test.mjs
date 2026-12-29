import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from './logic.js';
import { setTaxPaid, taxQuarters } from './taxes.js';

const MONDAY = '2026-01-05';
const PRICE = 200;
const GROUP_PRICE = 150;
const { HELD, CANCELLED } = L.STATUS;

function setup() {
  const state = L.emptyState();
  const student = (id, extra = {}) => ({
    id, name: id, type: L.TYPE.INDIVIDUAL, groupId: null, price: PRICE, groupPrice: GROUP_PRICE, joined: MONDAY, topics: [],
    slots: [{ day: 0, time: '10:00', from: MONDAY }], ...extra,
  });
  state.students.push(student('vera'));
  state.groups.push({ id: 'g', name: 'G', topics: [], slots: [{ day: 1, time: '12:00', from: MONDAY }] });
  state.students.push(student('ann', { groupId: 'g', type: L.TYPE.GROUP, slots: [] }));
  state.students.push(student('bob', { groupId: 'g', type: L.TYPE.BOTH, slots: [{ day: 0, time: '15:00', from: MONDAY }] }));
  return state;
}
const lessons = (state, owner) =>
  L.occurrences(state, L.KIND.BIOLOGY, MONDAY, L.addDays(MONDAY, 27)).filter((lesson) => !owner || lesson.ownerId === owner);
const money = (state) => state.payments.reduce((sum, payment) => sum + payment.amount, 0);
const pay = (state, personId, amount, date = MONDAY) => state.payments.push({
  id: `p${state.payments.length}`, kind: L.KIND.BIOLOGY, personId, name: personId, date, amount, note: '', edited: true,
});
const ledger = (state, id) => L.ledgers(state, MONDAY).students.find((item) => item.id === id);

test('weekly slots generate lessons, also across a DST change', () => {
  assert.equal(lessons(setup()).length, 12);
  assert.equal(L.addDays('2026-03-28', 2), '2026-03-30');
  assert.equal(L.weekStart('2026-01-11'), MONDAY);
});

test('month grid has full weeks, month offset crosses the year', () => {
  const days = L.monthGrid('2026-12-29');
  assert.deepEqual([days[0], days.at(-1), days.length], ['2026-11-30', '2027-01-03', 35]);
  assert.equal(L.monthGrid('2027-02-10').length, 28);
  assert.equal(L.monthStart('2026-12-31', 1), '2027-01-01');
});

test('held lesson records one payment, clearing removes it', () => {
  const state = setup();
  const [first] = lessons(state, 'vera');
  L.markLesson(state, first, HELD);
  L.markLesson(state, first, HELD);
  assert.equal(money(state), PRICE);
  L.clearStatus(state, first);
  assert.equal(state.payments.length, 0);
  assert.deepEqual(state.lessons, {});
});

test('cancelled lesson invents no money, earlier money goes to the next lesson', () => {
  const state = setup();
  const [first, second] = lessons(state, 'vera');
  L.markLesson(state, first, CANCELLED);
  assert.equal(money(state), 0);
  pay(state, 'vera', PRICE);
  assert.deepEqual(ledger(state, 'vera').upcoming, [second.date]);
  L.markLesson(state, second, HELD);
  assert.equal(L.balance(state, 'vera'), 0);
  assert.equal(money(state), PRICE);
});

test('prepayment for 3 covers the next lessons, the 4th is charged', () => {
  const state = setup();
  pay(state, 'vera', 3 * PRICE);
  const all = lessons(state, 'vera');
  L.markLesson(state, all[0], HELD);
  assert.deepEqual(ledger(state, 'vera').upcoming, [all[1].date, all[2].date]);
  assert.deepEqual(L.ledgers(state, MONDAY).covers.get('p0'), all.slice(0, 3).map((lesson) => lesson.date));
  all.slice(1).forEach((lesson) => L.markLesson(state, lesson, HELD));
  assert.equal(money(state), 4 * PRICE);
});

test('one 350 payment covers an individual and a group lesson', () => {
  const state = setup();
  pay(state, 'bob', PRICE + GROUP_PRICE);
  assert.deepEqual(ledger(state, 'bob').upcoming, ['2026-01-05', '2026-01-06']);
  L.markLesson(state, lessons(state, 'bob')[0], HELD);
  L.markLesson(state, lessons(state, 'g')[0], HELD);
  assert.equal(L.balance(state, 'bob'), 0);
  assert.equal(L.balance(state, 'ann'), 0);
  assert.equal(money(state), PRICE + 2 * GROUP_PRICE);
});

test('money that does not reach a full lesson stays in reserve', () => {
  const state = setup();
  pay(state, 'vera', 300);
  assert.equal(ledger(state, 'vera').reserve, 100);
  const [first, second] = lessons(state, 'vera');
  L.markLesson(state, first, HELD);
  L.markLesson(state, second, HELD);
  assert.equal(money(state), 2 * PRICE);
});

test('absence: warned is free, not warned is charged; free lesson costs nothing', () => {
  const state = setup();
  const [lesson] = lessons(state, 'g');
  L.setAttendance(state, lesson, 'ann', L.ATTENDANCE.UNEXCUSED);
  L.setAttendance(state, lesson, 'bob', L.ATTENDANCE.EXCUSED);
  L.markLesson(state, lesson, HELD);
  assert.deepEqual(state.payments.map((payment) => payment.personId), ['ann']);
  L.setAttendance(state, lesson, 'bob', L.ATTENDANCE.PRESENT);
  assert.equal(money(state), 2 * GROUP_PRICE);
  L.setAttendance(state, lesson, 'bob', L.ATTENDANCE.FREE);
  assert.equal(money(state), GROUP_PRICE);
  assert.equal(L.balance(state, 'bob'), 0);
});

test('price can be changed for one lesson, later price changes keep history', () => {
  const state = setup();
  const [lesson] = lessons(state, 'g');
  L.setCharge(state, lesson, 'bob', PRICE);
  L.markLesson(state, lesson, HELD);
  assert.equal(money(state), PRICE + GROUP_PRICE);
  state.students[2].groupPrice = 500;
  assert.equal(L.balance(state, 'bob'), 0);
});

test('deleting a payment leaves the lesson unpaid', () => {
  const state = setup();
  L.markLesson(state, lessons(state, 'vera')[0], HELD);
  state.payments = [];
  assert.deepEqual(ledger(state, 'vera').unpaid, [{ date: MONDAY, amount: PRICE }]);
});

test('moving creates a target lesson, rejects a taken time and can be undone', () => {
  const state = setup();
  const [first, second] = lessons(state, 'vera');
  assert.throws(() => L.moveLesson(state, first, second.date, second.time), /TARGET_TAKEN/);
  L.moveLesson(state, first, '2026-01-07', '15:00');
  const target = lessons(state, 'vera').find((lesson) => lesson.movedFrom);
  L.setProgress(state, target, { note: 'RNA' });
  L.markLesson(state, target, HELD);
  assert.throws(() => L.clearStatus(state, lessons(state, 'vera')[0]), /ALREADY_MARKED/);
  L.clearStatus(state, target);
  L.clearStatus(state, lessons(state, 'vera')[0]);
  assert.equal(lessons(state, 'vera').length, 4);
  assert.equal(lessons(state, 'vera')[0].note, 'RNA');
});

test('extra lesson can be added, charged and removed', () => {
  const state = setup();
  L.addExtraLesson(state, L.KIND.BIOLOGY, 'ann', '2026-01-08', '18:20');
  assert.throws(() => L.addExtraLesson(state, L.KIND.BIOLOGY, 'ann', '2026-01-08', '18:20'), /TARGET_TAKEN/);
  const [lesson] = lessons(state, 'ann');
  L.markLesson(state, lesson, HELD);
  assert.equal(money(state), PRICE);
  L.removeExtraLesson(state, lessons(state, 'ann')[0]);
  assert.equal(lessons(state, 'ann').length, 0);
  assert.equal(money(state), 0);
});

test('schedule change and removing a student keep history', () => {
  const state = setup();
  L.markLesson(state, lessons(state, 'vera')[0], HELD);
  L.applySlots(state.students[0], [{ day: 2, time: '09:00' }], '2026-01-14');
  assert.deepEqual(lessons(state, 'vera').map((lesson) => lesson.date),
    ['2026-01-05', '2026-01-12', '2026-01-14', '2026-01-21', '2026-01-28']);
  L.endOwner(state, state.students[0], '2026-01-06');
  assert.equal(lessons(state, 'vera').length, 1);
  assert.equal(money(state), PRICE);
});

test('finishing a topic in a lesson ticks it, undoing unticks it', () => {
  const state = setup();
  const topic = L.makeTopic('1', '');
  state.groups[0].topics.push(topic);
  const [first, second] = lessons(state, 'g');
  L.setProgress(state, first, { topicId: topic.id, note: 's5' });
  assert.equal(L.previousProgress(state, second).note, 's5');
  assert.equal(L.previousProgress(state, first), undefined);
  L.setProgress(state, second, { topicId: topic.id, topicDone: true });
  assert.equal(topic.done, true);
  L.setProgress(state, second, { topicId: '' });
  assert.equal(topic.done, false);
  L.setProgress(state, first, { topicId: '', note: '' });
  assert.deepEqual(state.lessons, {});
});

test('waltz attendance and payment are independent', () => {
  const state = setup();
  const member = { id: 'm', name: 'M' };
  state.waltzGroups.push({ id: 'w', name: 'W', slots: [{ day: 4, time: '18:00', from: MONDAY }], members: [member] });
  const [lesson] = L.occurrences(state, L.KIND.WALTZ, MONDAY, L.addDays(MONDAY, 6));
  L.setPresent(state, lesson, 'm', true);
  L.setWaltzPayment(state, lesson, member, 150);
  L.setWaltzPayment(state, lesson, member, 180);
  assert.equal(money(state), 180);
  L.setWaltzPayment(state, lesson, member, 0);
  assert.equal(state.payments.length, 0);
  assert.deepEqual(state.lessons[lesson.key].present, ['m']);
});

test('group 3 taxes: rates, 2027 deadlines and paid mark', () => {
  const state = setup();
  for (const date of ['2026-12-31', '2027-01-01', '2027-04-01', '2027-07-01', '2027-10-01']) pay(state, 'vera', 1000, date);
  const quarters = taxQuarters(state, '2027-01-01').reverse();
  assert.deepEqual(quarters.map((quarter) => [quarter.declareBy, quarter.payBy]), [
    ['2027-02-09', '2027-02-19'], ['2027-05-10', '2027-05-20'], ['2027-08-09', '2027-08-19'],
    ['2027-11-09', '2027-11-19'], ['2028-02-09', '2028-02-18'], // 19 Feb 2028 is a Saturday
  ]);
  assert.deepEqual([quarters[0].singleTax, quarters[0].militaryLevy, quarters[0].total], [50, 10, 60]);
  setTaxPaid(state, '2026-Q4', '2027-02-01');
  assert.equal(taxQuarters(state, '2027-01-01').at(-1).paidOn, '2027-02-01');
});

test('damaged import is rejected', () => {
  assert.throws(() => L.validateState({ version: L.SCHEMA_VERSION }));
  L.validateState(setup());
});

test('timetable is separate from the calendar and old copies still open', () => {
  const state = setup();
  const calendar = () => L.occurrences(state, L.KIND.BIOLOGY, MONDAY, L.addDays(MONDAY, L.DAYS_IN_WEEK));
  const before = calendar();
  L.saveTimetableRow(state, { day: '1', start: '16:00', end: '17:00', pupils: '', format: 'x' });
  L.saveTimetableRow(state, { day: '0', start: '17:10', end: '18:10', pupils: 'A', format: 'x' });
  L.saveTimetableRow(state, { day: '0', start: '09:30', end: '10:30', pupils: 'B', format: 'x' });
  assert.deepEqual(L.timetableRows(state).map((row) => [row.day, row.start]), [[0, '09:30'], [0, '17:10'], [1, '16:00']]);
  L.saveTimetableRow(state, { ...L.timetableRows(state)[0], pupils: 'C' });
  assert.deepEqual(L.timetableRows(state).map((row) => row.pupils), ['C', 'A', '']);
  const types = ['', 'A B', 'A + B', 'A, B', 'Аня і Богдан'].map((pupils) => L.timetableRowType({ pupils }));
  assert.deepEqual(types, [L.FREE_ROW, L.TYPE.INDIVIDUAL, L.TYPE.GROUP, L.TYPE.GROUP, L.TYPE.GROUP]);
  assert.throws(() => L.saveTimetableRow(state, { day: '0', start: '10:00', end: '10:00' }), /END_BEFORE_START/);
  assert.deepEqual(calendar(), before);
  delete state.timetable;
  assert.deepEqual(L.validateState(state).timetable, []);
});

test('backup reminder comes a week after the first unsaved change', () => {
  assert.equal(L.isBackupDue(null, '2026-12-29'), false);
  assert.equal(L.isBackupDue('2026-12-23', '2026-12-29'), false);
  assert.equal(L.isBackupDue('2026-12-22', '2026-12-29'), true);
});
