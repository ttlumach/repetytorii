// Ukrainian sole proprietor (ФОП), group 3, no VAT, no ЄСВ. Checked for 2026-2027.
import { addDays, toIso, weekday } from './logic.js';

export const SINGLE_TAX_PERCENT = 5;
export const MILITARY_LEVY_PERCENT = 1;
const DECLARATION_DAYS = 40; // after the quarter ends
const PAYMENT_DAYS = 10; // after the declaration deadline
const MONTHS_IN_QUARTER = 3;
const FRIDAY = 4;

export function quarterOf(iso) {
  const [year, month] = iso.split('-').map(Number);
  const number = Math.ceil(month / MONTHS_IN_QUARTER);
  return { id: `${year}-Q${number}`, year, number };
}

// Weekend deadlines are moved back to Friday: safe whether or not the tax office moves them forward.
const safeDate = (iso) => addDays(iso, Math.min(0, FRIDAY - weekday(iso)));
const percentOf = (amount, percent) => Math.round(amount * percent) / 100;

function describeQuarter({ id, year, number }, income) {
  const lastDay = toIso(new Date(year, number * MONTHS_IN_QUARTER, 0));
  const declaration = addDays(lastDay, DECLARATION_DAYS);
  const singleTax = percentOf(income, SINGLE_TAX_PERCENT);
  const militaryLevy = percentOf(income, MILITARY_LEVY_PERCENT);
  return {
    id, year, number, income, singleTax, militaryLevy,
    total: Math.round((singleTax + militaryLevy) * 100) / 100,
    declareBy: safeDate(declaration),
    payBy: safeDate(addDays(declaration, PAYMENT_DAYS)),
  };
}

// Income counts on the day money is received. Newest quarter first; the current one is always listed.
export function taxQuarters(state, today) {
  const current = quarterOf(today);
  const found = new Map([[current.id, { quarter: current, income: 0 }]]);
  for (const payment of state.payments) {
    const quarter = quarterOf(payment.date);
    if (!found.has(quarter.id)) found.set(quarter.id, { quarter, income: 0 });
    found.get(quarter.id).income += payment.amount;
  }
  return [...found.values()]
    .map(({ quarter, income }) => ({ ...describeQuarter(quarter, income), paidOn: state.taxesPaid?.[quarter.id] }))
    .sort((a, b) => b.id.localeCompare(a.id));
}

export function setTaxPaid(state, quarterId, date) {
  state.taxesPaid = { ...state.taxesPaid };
  if (date) state.taxesPaid[quarterId] = date;
  else delete state.taxesPaid[quarterId];
}
