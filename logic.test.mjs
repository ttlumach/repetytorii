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

const { PRESENT, FREE, EXCUSED, UNEXCUSED } = L.ATTENDANCE;
const FRIDAY = '2026-01-09';
const NEXT_FRIDAY = '2026-01-16';

function waltzSetup(names = ['A', 'B', 'C', 'D']) {
  const state = L.emptyState();
  state.waltz.members = names.map((name) => ({ id: name.toLowerCase(), name, joined: MONDAY }));
  L.saveWaltzSettings(state, { slots: [{ day: 4, time: '18:00' }], price: L.WALTZ_PRICE }, MONDAY);
  return state;
}

test('waltz: only present and unexcused are charged', () => {
  const state = waltzSetup();
  [PRESENT, UNEXCUSED, FREE, EXCUSED].forEach((status, index) => L.markWaltz(state, FRIDAY, ['abcd'[index]], status));
  assert.deepEqual([...'abcd'].map((id) => L.waltzBalance(state, id)), [-L.WALTZ_PRICE, -L.WALTZ_PRICE, 0, 0]);
  L.markWaltz(state, FRIDAY, ['a'], EXCUSED);
  assert.equal(L.waltzMark(state, FRIDAY, 'a'), EXCUSED);
  assert.equal(L.waltzBalance(state, 'a'), 0);
});

test('waltz: a prepayment is used up lesson by lesson and turns into debt', () => {
  const state = waltzSetup();
  L.addWaltzPayment(state, 'a', 2 * L.WALTZ_PRICE, MONDAY);
  const { id, ...payment } = state.payments[0];
  assert.ok(id);
  assert.deepEqual(payment, {
    kind: L.KIND.WALTZ, personId: 'a', name: 'A', date: MONDAY, amount: 2 * L.WALTZ_PRICE, note: '', edited: true,
  });
  const balances = [FRIDAY, NEXT_FRIDAY, '2026-01-23'].map((date) => {
    L.markWaltz(state, date, ['a', 'b'], PRESENT);
    return L.waltzBalance(state, 'a');
  });
  assert.deepEqual(balances, [L.WALTZ_PRICE, 0, -L.WALTZ_PRICE]);
  assert.equal(L.waltzBalance(state, 'b'), -3 * L.WALTZ_PRICE);
  assert.equal(state.payments.length, 1);
});

test('waltz: a new price applies from its date and only to lessons without marks', () => {
  const state = waltzSetup();
  L.markWaltz(state, FRIDAY, ['a'], PRESENT);
  L.saveWaltzSettings(state, { slots: L.activeSlots(state.waltz), price: 200 }, NEXT_FRIDAY);
  L.markWaltz(state, FRIDAY, ['b'], PRESENT);
  L.markWaltz(state, NEXT_FRIDAY, ['a'], PRESENT);
  assert.equal(L.waltzBalance(state, 'b'), -L.WALTZ_PRICE);
  assert.equal(L.waltzBalance(state, 'a'), -L.WALTZ_PRICE - 200);
  L.setWaltzNote(state, FRIDAY, 'n');
  L.clearWaltzMarks(state, FRIDAY);
  L.markWaltz(state, FRIDAY, ['b'], PRESENT);
  assert.equal(L.waltzBalance(state, 'b'), -L.WALTZ_PRICE);
});

test('waltz: price changes are kept by date', () => {
  const state = waltzSetup();
  const save = (price, from) => {
    L.saveWaltzSettings(state, { slots: L.waltzSlots(state, from), price }, from);
    return state.waltz.prices.slice(1).map((item) => [item.from, item.price]);
  };
  assert.deepEqual(save(L.WALTZ_PRICE, FRIDAY), []);
  assert.deepEqual(save(150, '2026-02-01'), [['2026-02-01', 150]]);
  assert.deepEqual(save(L.WALTZ_PRICE, FRIDAY), [['2026-02-01', 150]]);
  assert.deepEqual(['2026-01-31', '2026-02-01'].map((date) => L.waltzPrice(state, date)), [L.WALTZ_PRICE, 150]);
  assert.deepEqual(save(160, '2026-03-01'), [['2026-02-01', 150], ['2026-03-01', 160]]);
  assert.deepEqual(save(140, '2026-02-01'), [['2026-02-01', 140]]);
  assert.deepEqual(save(150, NEXT_FRIDAY), [[NEXT_FRIDAY, 150]]);
  assert.deepEqual(save(L.WALTZ_PRICE, NEXT_FRIDAY), []);
});

test('waltz: an earlier start moves unchanged days back and replaces a later plan', () => {
  const state = waltzSetup();
  const friday = { day: 4, time: '18:00' }, saturday = { day: 5, time: '12:00' }, sunday = { day: 6, time: '12:00' };
  const save = (slots, from) => { L.saveWaltzSettings(state, { slots }, from); return state.waltz.slots; };
  assert.deepEqual(save([friday], '2025-12-01'), [{ ...friday, from: '2025-12-01' }]);
  save([saturday], '2026-02-01');
  const planned = structuredClone(state.waltz.slots);
  assert.deepEqual(save([friday], MONDAY), planned);
  assert.deepEqual(L.waltzPlans(state, MONDAY), [{ date: '2026-02-01', slots: [saturday], price: L.WALTZ_PRICE }]);
  assert.deepEqual(save([friday, sunday], '2026-01-12'), [{ ...friday, from: '2025-12-01' }, { ...sunday, from: '2026-01-12' }]);
  assert.deepEqual(save([sunday], '2026-02-01').map((slot) => slot.until), ['2026-02-01', undefined]);
  L.saveWaltzSettings(state, { price: 150 }, '2026-03-01');
  assert.deepEqual(L.waltzPlans(state, '2026-01-12').map(({ date }) => date), ['2026-02-01', '2026-03-01']);
  L.cancelWaltzPlans(state, '2026-01-12');
  assert.deepEqual(L.waltzPlans(state, '2026-01-12'), []);
  assert.deepEqual(L.waltzSlots(state, '2026-06-01'), [friday, sunday]);
  assert.equal(L.waltzPrice(state, '2026-06-01'), L.WALTZ_PRICE);
});

test('waltz: cancelling plans keeps a schedule that has not started yet', () => {
  const state = waltzSetup();
  L.cancelWaltzPlans(state, '2025-12-29');
  assert.equal(L.waltzScheduleDate(state, '2025-12-29'), MONDAY);
  assert.equal(state.waltz.slots.length, 1);
});

test('waltz: fractional prices leave no tiny debt', () => {
  for (let kopecks = 10000; kopecks <= 20000; kopecks += 1) {
    const state = waltzSetup(['A']);
    state.waltz.prices[0].price = kopecks / 100;
    for (const date of [FRIDAY, NEXT_FRIDAY, '2026-01-23']) L.markWaltz(state, date, ['a'], PRESENT);
    L.addWaltzPayment(state, 'a', (3 * kopecks) / 100, FRIDAY);
    assert.equal(L.waltzBalance(state, 'a'), 0);
    assert.equal(L.lessonsCovered((3 * kopecks) / 100, kopecks / 100), 3);
    assert.equal(L.lessonsCovered((3 * kopecks - 1) / 100, kopecks / 100), 2);
  }
});

test('waltz: expected members and stats follow the joining date, marks and removal', () => {
  const state = waltzSetup();
  L.addWaltzMembers(state, [' E ', '', 'F'], NEXT_FRIDAY);
  assert.deepEqual(L.waltzMembers(state).slice(4).map(({ name, joined }) => [name, joined]), [['E', NEXT_FRIDAY], ['F', NEXT_FRIDAY]]);
  assert.deepEqual(L.waltzStats(state, FRIDAY), { total: 4, came: 0, absent: 0, left: 4 });
  L.markWaltz(state, FRIDAY, ['a', L.waltzMembers(state)[4].id], PRESENT);
  L.markWaltz(state, FRIDAY, ['b'], FREE);
  L.markWaltz(state, FRIDAY, ['c'], UNEXCUSED);
  assert.deepEqual(L.waltzStats(state, FRIDAY), { total: 5, came: 3, absent: 1, left: 1 });
  L.removeWaltzMember(state, 'a');
  assert.equal(L.waltzStats(state, FRIDAY).total, 5);
  assert.deepEqual(L.waltzExpected(state, NEXT_FRIDAY).map(({ name }) => name), ['B', 'C', 'D', 'E', 'F']);
});

test('waltz: a new pair dissolves the old ones and takes the place of the first', () => {
  const state = waltzSetup(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
  L.pairWaltz(state, 'a', 'b');
  L.pairWaltz(state, 'c', 'd');
  L.pairWaltz(state, 'e', 'f');
  L.pairWaltz(state, 'c', 'a');
  assert.deepEqual(state.waltz.pairs, [['c', 'a'], ['e', 'f']]);
  assert.deepEqual(['a', 'b', 'c', 'd'].map((id) => L.waltzPartner(state, id)), ['c', undefined, 'a', undefined]);
  L.pairWaltz(state, 'g', 'c');
  assert.deepEqual(state.waltz.pairs, [['e', 'f'], ['g', 'c']]);
  L.pairWaltz(state, 'c', 'g');
  assert.deepEqual(state.waltz.pairs, [['e', 'f'], ['c', 'g']]);
  L.unpairWaltz(state, 'f');
  assert.deepEqual(state.waltz.pairs, [['c', 'g']]);
  assert.throws(() => L.pairWaltz(state, 'a', 'a'), /PAIR_NEEDS_TWO/);
});

test('waltz: removing a member unpairs, keeps history and deletes only the unused', () => {
  const state = waltzSetup();
  L.pairWaltz(state, 'a', 'b');
  L.pairWaltz(state, 'c', 'd');
  L.markWaltz(state, FRIDAY, ['a'], EXCUSED);
  L.addWaltzPayment(state, 'c', 100, FRIDAY);
  L.renameWaltzMember(state, 'c', 'Z');
  for (const id of ['a', 'b', 'c']) L.removeWaltzMember(state, id);
  assert.deepEqual(state.waltz.pairs, []);
  assert.deepEqual(state.waltz.members.map(({ id, archived }) => [id, archived]), [['a', true], ['c', true], ['d', undefined]]);
  assert.deepEqual(L.waltzMembers(state).map(({ id }) => id), ['d']);
  assert.equal(L.waltzMember(state, 'c').name, 'Z');
  assert.equal(L.waltzBalance(state, 'c'), 100);
});

test('waltz: a record without marks and note is removed', () => {
  const state = waltzSetup();
  L.markWaltz(state, FRIDAY, ['a'], undefined);
  L.clearWaltzMarks(state, FRIDAY);
  L.setWaltzNote(state, FRIDAY, ' ');
  assert.deepEqual(state.waltz.lessons, {});
  L.markWaltz(state, FRIDAY, ['a', 'b'], PRESENT);
  L.markWaltz(state, FRIDAY, ['a'], '');
  assert.deepEqual(state.waltz.lessons, { [FRIDAY]: { marks: { b: PRESENT }, price: L.WALTZ_PRICE } });
  L.setWaltzNote(state, FRIDAY, 'n');
  L.clearWaltzMarks(state, FRIDAY);
  assert.deepEqual(state.waltz.lessons, { [FRIDAY]: { marks: {}, note: 'n' } });
  L.setWaltzNote(state, FRIDAY, '');
  assert.deepEqual(state.waltz.lessons, {});
});

test('waltz: lesson dates follow slot changes and include recorded dates once', () => {
  const state = waltzSetup();
  const dates = (to = '2026-01-25') => L.waltzLessons(state, MONDAY, to).map(({ date, time }) => `${date} ${time}`);
  L.markWaltz(state, FRIDAY, ['a'], PRESENT);
  L.setWaltzNote(state, '2026-01-07', 'n');
  L.saveWaltzSettings(state, { slots: [{ day: 5, time: '11:00' }, { day: 5, time: '09:00' }], price: L.WALTZ_PRICE }, '2026-01-12');
  assert.deepEqual(dates(), ['2026-01-07 ', '2026-01-09 18:00', '2026-01-17 09:00', '2026-01-24 09:00']);
  assert.deepEqual(dates('2026-01-08'), ['2026-01-07 ']);
  assert.deepEqual(L.waltzLessons(L.emptyState(), MONDAY, FRIDAY), []);
});

test('waltz: the previous note comes from the latest earlier lesson that has one', () => {
  const state = waltzSetup();
  L.setWaltzNote(state, FRIDAY, 'first');
  L.markWaltz(state, NEXT_FRIDAY, ['a'], PRESENT);
  L.setWaltzNote(state, '2026-01-23', 'third');
  assert.equal(L.waltzNote(state, FRIDAY), 'first');
  assert.equal(L.waltzNote(state, NEXT_FRIDAY), '');
  assert.deepEqual(L.previousWaltzNote(state, '2026-01-23'), { date: FRIDAY, note: 'first' });
  assert.equal(L.previousWaltzNote(state, FRIDAY), undefined);
});

function oldState(waltzGroups, lessonList = []) {
  const { waltz, ...state } = setup();
  const records = lessonList.map((record) => [L.lessonKey(record.ownerId, record.date, record.time), { kind: L.KIND.WALTZ, ...record }]);
  return { ...state, waltzGroups, lessons: Object.fromEntries(records) };
}

test('waltz: old groups are merged into one, payments stay unchanged', () => {
  const slot = { day: 4, time: '18:00', from: MONDAY };
  const closed = { day: 1, time: '17:00', from: '2025-12-01', until: MONDAY };
  const state = oldState([
    { id: 'w', name: 'W', slots: [closed, slot], members: [{ id: 'a', name: 'A', archived: false }, { id: 'b', name: 'B', archived: true }] },
    { id: 'x', name: 'X', archived: true, slots: [{ ...slot, day: 2, until: FRIDAY }], members: [{ id: 'c', name: 'C' }] },
    { id: 'y', name: 'Y', slots: [{ ...slot }], members: [] },
  ], [
    { ownerId: 'w', date: FRIDAY, time: '18:00', present: ['a', 'b'], note: 'one' },
    { ownerId: 'y', date: FRIDAY, time: '18:00', note: 'two' },
    { ownerId: 'x', date: '2026-01-02', time: '10:00', present: ['c'] },
    { ownerId: 'w', date: NEXT_FRIDAY, time: '18:00', status: CANCELLED },
  ]);
  L.markLesson(state, lessons(state, 'vera')[0], HELD);
  state.payments.push({
    id: 'q', kind: L.KIND.WALTZ, personId: 'a', name: 'A', date: FRIDAY, amount: 150, note: '', lessonKey: L.lessonKey('w', FRIDAY, '18:00'), edited: false,
  });
  const payments = structuredClone(state.payments);
  const migrated = L.validateState(state);
  assert.deepEqual(migrated.waltz, {
    prices: [{ from: '', price: L.WALTZ_PRICE }],
    slots: [closed, slot],
    members: [
      { id: 'a', name: 'A', joined: '2025-12-01' },
      { id: 'b', name: 'B', joined: '2025-12-01', archived: true },
      { id: 'c', name: 'C', joined: '2026-01-02', archived: true },
    ],
    pairs: [],
    lessons: {
      [FRIDAY]: { price: L.WALTZ_PRICE, marks: { a: PRESENT, b: PRESENT }, note: 'one\ntwo' },
      '2026-01-02': { price: L.WALTZ_PRICE, marks: { c: PRESENT } },
    },
  });
  assert.equal('waltzGroups' in migrated, false);
  assert.deepEqual(Object.values(migrated.lessons).map((record) => record.kind), [L.KIND.BIOLOGY]);
  assert.deepEqual(migrated.payments, payments);
  assert.equal(L.waltzBalance(migrated, 'a'), 150 - L.WALTZ_PRICE);
  const again = structuredClone(migrated);
  assert.deepEqual(L.validateState(migrated), again);
});

test('waltz: old data without groups or without any dates still opens', () => {
  assert.deepEqual(L.validateState(oldState([])).waltz, L.emptyState().waltz);
  const state = L.validateState(oldState([{ id: 'w', name: 'W', slots: [], members: [{ id: 'a', name: 'A' }] }]));
  assert.deepEqual(L.waltzExpected(state, MONDAY).map(({ id }) => id), ['a']);
});

test('waltz payments count as taxable income on the payment date', () => {
  const state = waltzSetup();
  L.addWaltzPayment(state, 'a', 1000, '2026-04-01');
  pay(state, 'vera', 500, '2026-04-02');
  assert.equal(taxQuarters(state, '2026-04-03')[0].income, 1500);
  assert.equal(L.balance(state, 'a'), 0);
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
  const broken = (change) => {
    const state = waltzSetup();
    change(state);
    assert.throws(() => L.validateState(state), /damaged/);
  };
  broken((state) => { delete state.waltz; });
  broken((state) => { state.waltz = null; });
  broken((state) => { state.waltz = []; });
  broken((state) => { state.waltz.prices[0].price = '135'; });
  broken((state) => { state.waltz.prices = []; });
  broken((state) => { state.waltz.prices[0].from = MONDAY; });
  broken((state) => { delete state.waltz.pairs; });
  broken((state) => { state.waltz.lessons = []; });
  broken((state) => { state.waltz.lessons[FRIDAY] = { note: 'n' }; });
  assert.throws(() => L.validateState(oldState([{ id: 'w', name: 'W', slots: [] }])), /damaged/);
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
