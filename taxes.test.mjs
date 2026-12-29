import test from 'node:test';
import assert from 'node:assert/strict';
import { setTaxPaid, taxCards, taxQuarters, taxReminders } from './taxes.js';

process.env.TZ = 'Europe/Kyiv';
const income = (...dates) => ({ payments: dates.map((date) => ({ date, amount: 1000 })) });
const cards = (state, today) => {
  const { overdue, next } = taxCards(state, today);
  return [overdue.map(({ id }) => id), next.quarter.id];
};

test('the running quarter: first and last day, both dates, the sum grows', () => {
  const state = income('2027-01-01');
  const { next } = taxCards(state, '2027-01-01');
  assert.deepEqual([next.quarter.declareBy, next.quarter.payBy, next.quarter.total], ['2027-05-10', '2027-05-20', 60]);
  assert.deepEqual([next.isRunning, next.isUrgent], [true, false]);
  state.payments.push({ date: '2027-03-31', amount: 500 });
  const last = taxCards(state, '2027-03-31').next;
  assert.deepEqual([last.quarter.id, last.isRunning, last.quarter.total], ['2027-Q1', true, 90]);
  const ended = taxCards(state, '2027-04-01').next;
  assert.deepEqual([ended.quarter.id, ended.isRunning, ended.quarter.total], ['2027-Q1', false, 90]);
});

test('the card is noticeable from 14 days before the nearest date', () => {
  const at = (today) => {
    const { isUrgent, daysLeft, isDeclarationOver } = taxCards(income('2027-02-01'), today).next;
    return [isUrgent, daysLeft, isDeclarationOver];
  };
  assert.deepEqual(at('2027-04-25'), [false, 15, false]);
  assert.deepEqual(at('2027-04-26'), [true, 14, false]);
  assert.deepEqual(at('2027-05-10'), [true, 0, false]);
  assert.deepEqual(at('2027-05-11'), [true, 9, true]);
  assert.deepEqual(at('2027-05-20'), [true, 0, true]);
});

test('the day after the payment deadline: overdue plus the next one', () => {
  const state = income('2027-02-01', '2027-04-05');
  assert.deepEqual(cards(state, '2027-05-20'), [[], '2027-Q1']);
  assert.deepEqual(cards(state, '2027-05-21'), [['2027-Q1'], '2027-Q2']);
  assert.deepEqual(cards(state, '2027-08-21'), [['2027-Q1', '2027-Q2'], '2027-Q3']);
  setTaxPaid(state, '2027-Q1', '2027-05-25');
  assert.deepEqual(cards(state, '2027-05-25'), [[], '2027-Q2']);
});

test('paid early: the next quarter appears at once', () => {
  const state = income('2027-02-01');
  setTaxPaid(state, '2027-Q1', '2027-04-02');
  assert.deepEqual(cards(state, '2027-04-02'), [[], '2027-Q2']);
  setTaxPaid(state, '2027-Q1', false);
  assert.deepEqual(cards(state, '2027-04-02'), [[], '2027-Q1']);
});

test('zero income: the current quarter, never urgent; a paid or future one is handled', () => {
  assert.deepEqual(cards(income(), '2027-04-30'), [[], '2027-Q2']);
  assert.equal(taxCards(income(), '2027-04-30').next.isUrgent, false);
  const state = income('2027-04-10', '2027-07-01');
  setTaxPaid(state, '2027-Q2', '2027-04-30');
  assert.deepEqual(cards(state, '2027-04-30'), [[], '2027-Q2']);
});

test('year change', () => {
  const state = income('2026-12-31', '2027-01-01');
  assert.deepEqual(cards(state, '2026-12-31'), [[], '2026-Q4']);
  assert.deepEqual(cards(state, '2027-01-01'), [[], '2026-Q4']);
  const { quarter } = taxCards(state, '2027-01-01').next;
  assert.deepEqual([quarter.declareBy, quarter.payBy, quarter.total], ['2027-02-09', '2027-02-19', 60]);
  assert.deepEqual(cards(state, '2027-02-20'), [['2026-Q4'], '2027-Q1']);
  assert.deepEqual(taxQuarters(income(), '2027-01-01').map(({ id }) => id), ['2027-Q1']);
});

test('reminder days, none for paid quarters or without income', () => {
  const state = income('2026-12-31');
  assert.deepEqual(taxReminders(state, '2027-01-10').map(({ date }) => date), ['2027-01-26', '2027-02-08', '2027-02-14', '2027-02-18']);
  setTaxPaid(state, '2026-Q4', '2027-01-10');
  assert.deepEqual(taxReminders(state, '2027-01-10'), []);
});
