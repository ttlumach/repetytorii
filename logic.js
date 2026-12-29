// Pure data logic: no DOM, no storage. Dates are local "YYYY-MM-DD" strings.

export const SCHEMA_VERSION = 2;
export const DAYS_IN_WEEK = 7;
const PREPAID_HORIZON_DAYS = 182;
export const KIND = { BIOLOGY: 'biology', WALTZ: 'waltz' };
export const TYPE = { INDIVIDUAL: 'individual', GROUP: 'group', BOTH: 'both' };
export const ATTENDANCE = { PRESENT: 'present', FREE: 'free', EXCUSED: 'excused', UNEXCUSED: 'unexcused' };
export const STATUS = { HELD: 'held', CANCELLED: 'cancelled', MOVED: 'moved' };

const COLLECTIONS = ['students', 'groups', 'payments'];
export const WALTZ_PRICE = 135;

const emptyWaltz = () => ({ prices: [{ from: '', price: WALTZ_PRICE }], slots: [], members: [], pairs: [], lessons: {} });

export function emptyState() {
  return { version: SCHEMA_VERSION, students: [], groups: [], waltz: emptyWaltz(), payments: [], lessons: {}, timetable: [] };
}

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const arePricesValid = (prices) => Array.isArray(prices) && prices[0]?.from === ''
  && prices.every((item) => isRecord(item) && typeof item.from === 'string' && Number.isFinite(item.price));

const isWaltzValid = (waltz) => isRecord(waltz) && arePricesValid(waltz.prices)
  && ['slots', 'members', 'pairs'].every((name) => Array.isArray(waltz[name]))
  && waltz.slots.every(isRecord) && waltz.members.every(isRecord) && waltz.pairs.every(Array.isArray)
  && isRecord(waltz.lessons) && Object.values(waltz.lessons).every((record) => isRecord(record) && isRecord(record.marks));

const areWaltzGroupsValid = (groups) => Array.isArray(groups) && groups.every((group) => isRecord(group)
  && [group.slots, group.members].every((list) => Array.isArray(list) && list.every(isRecord)));

export function validateState(data) {
  const valid = data && data.version === SCHEMA_VERSION
    && COLLECTIONS.every((name) => Array.isArray(data[name]))
    && isRecord(data.lessons)
    && (data.waltz === undefined ? areWaltzGroupsValid(data.waltzGroups) : isWaltzValid(data.waltz));
  if (!valid) throw new Error('Unsupported or damaged data file');
  data.timetable ??= []; // Copies saved before the timetable existed.
  if (!Array.isArray(data.timetable)) throw new Error('Unsupported or damaged data file');
  if (!data.waltz) migrateWaltzGroups(data);
  return data;
}

// Copies saved before there was one waltz group: all groups are merged, payments stay as they are.
function migrateWaltzGroups(data) {
  const waltz = emptyWaltz();
  const old = Object.entries(data.lessons).filter(([, record]) => record.kind === KIND.WALTZ);
  const startOf = (groups) => [
    ...groups.flatMap((group) => group.slots.map((slot) => slot.from)),
    ...old.filter(([, record]) => groups.some((group) => group.id === record.ownerId)).map(([, record]) => record.date),
  ].sort()[0];
  for (const group of data.waltzGroups) {
    // An unknown start is '': the member counts on every date.
    const joined = startOf([group]) ?? startOf(data.waltzGroups) ?? '';
    for (const { id, name, archived } of group.members) {
      waltz.members.push({ id, name, joined, ...(archived || group.archived ? { archived: true } : {}) });
    }
    if (group.archived) continue;
    const isKnown = (slot) => waltz.slots.some((item) =>
      ['day', 'time', 'from', 'until'].every((name) => item[name] === slot[name]));
    waltz.slots.push(...group.slots.filter((slot) => !isKnown(slot)));
  }
  for (const [key, { date, present = [], note }] of old) {
    delete data.lessons[key];
    if (!present.length && !note) continue;
    const record = waltz.lessons[date] ??= { marks: {} };
    if (present.length) record.price = WALTZ_PRICE;
    for (const id of present) record.marks[id] = ATTENDANCE.PRESENT;
    if (note) record.note = record.note ? `${record.note}\n${note}` : note;
  }
  data.waltz = waltz;
  delete data.waltzGroups;
}

const ID_BYTES = 16;
// crypto.randomUUID is missing when the app is opened over plain http on a local network.
export const makeId = () =>
  [...crypto.getRandomValues(new Uint8Array(ID_BYTES))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

// --- Dates ---

export function toIso(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function fromIso(iso) {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day);
}

export function addDays(iso, count) {
  const date = fromIso(iso);
  date.setDate(date.getDate() + count);
  return toIso(date);
}

// unsavedSince: the day of the first change that is not in any backup copy yet.
const BACKUP_REMINDER_DAYS = 7;
export const isBackupDue = (unsavedSince, today) =>
  Boolean(unsavedSince) && today >= addDays(unsavedSince, BACKUP_REMINDER_DAYS);

// Monday = 0 ... Sunday = 6
export const weekday = (iso) => (fromIso(iso).getDay() + DAYS_IN_WEEK - 1) % DAYS_IN_WEEK;
export const weekStart = (iso) => addDays(iso, -weekday(iso));

export function monthStart(iso, offset = 0) {
  const date = fromIso(iso);
  return toIso(new Date(date.getFullYear(), date.getMonth() + offset, 1));
}

// Full weeks (Monday to Sunday) that contain the month.
export function monthGrid(iso) {
  const lastDay = addDays(monthStart(iso, 1), -1);
  const days = [];
  for (let date = weekStart(monthStart(iso)); date <= lastDay || days.length % DAYS_IN_WEEK; date = addDays(date, 1)) days.push(date);
  return days;
}

// --- Schedule ---

export const activeSlots = (owner) => owner.slots.filter((slot) => !slot.until);

// Closes removed slots instead of deleting them, so past lessons stay in the calendar.
export function applySlots(owner, wanted, from) {
  const same = (a, b) => a.day === b.day && a.time === b.time;
  for (const slot of activeSlots(owner)) {
    if (!wanted.some((item) => same(item, slot))) slot.until = from;
  }
  owner.slots = owner.slots.filter((slot) => !slot.until || slot.until > slot.from);
  for (const item of wanted) {
    if (!activeSlots(owner).some((slot) => same(slot, item))) {
      owner.slots.push({ day: item.day, time: item.time, from });
    }
  }
}

export const KEY_SEPARATOR = '|';
export const lessonKey = (ownerId, date, time) => [ownerId, date, time].join(KEY_SEPARATOR);

export const groupStudents = (state, groupId) =>
  state.students.filter((student) => student.groupId === groupId && !student.archived);

function describeOwner(state, owner, date) {
  if (state.groups.includes(owner)) {
    const members = groupStudents(state, owner.id).filter((student) => student.joined <= date);
    return { title: owner.name, isGroup: true, members: members.map((student) => student.id) };
  }
  return { title: owner.name, isGroup: false, members: [owner.id] };
}

const ownersOf = (state) => [...state.students, ...state.groups];
const isSlotOpen = (slot, date) => date >= slot.from && !(slot.until && date >= slot.until);
const slotCovers = (slot, date) => slot.day === weekday(date) && isSlotOpen(slot, date);

export function occurrences(state, kind, from, to) {
  const found = new Map();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const owner of ownersOf(state)) {
      for (const slot of owner.slots) {
        if (!slotCovers(slot, date)) continue;
        const key = lessonKey(owner.id, date, slot.time);
        found.set(key, { key, kind, ownerId: owner.id, date, time: slot.time, ...describeOwner(state, owner, date) });
      }
    }
  }
  for (const [key, record] of Object.entries(state.lessons)) {
    if (record.kind !== kind || record.date < from || record.date > to) continue;
    const owner = ownersOf(state).find((item) => item.id === record.ownerId);
    // Unmarked lessons follow the current group; marked ones keep their snapshot.
    const live = owner && !record.status ? describeOwner(state, owner, record.date) : {};
    found.set(key, { ...record, ...live, key });
  }
  return [...found.values()].sort((a, b) =>
    a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title));
}

function ensureRecord(state, lesson) {
  const { key, ...data } = lesson;
  state.lessons[key] = { ...data, ...state.lessons[key], members: lesson.members, title: lesson.title };
  return state.lessons[key];
}

const hasPayment = (state, key) => state.payments.some((payment) => payment.lessonKey === key);
const PROGRESS_FIELDS = ['note', 'topicId', 'topicDone'];
const hasProgress = (record) => PROGRESS_FIELDS.some((name) => record[name]);
const isEmptyRecord = (state, key, record) => !record.status && !record.movedFrom && !record.extra && !hasProgress(record)
  && !Object.keys(record.attendance ?? {}).length && !Object.keys(record.charges ?? {}).length
  && !hasPayment(state, key);

// An empty record would stay in the calendar even after its weekly slot is removed.
function pruneRecord(state, key) {
  if (state.lessons[key] && isEmptyRecord(state, key, state.lessons[key])) delete state.lessons[key];
}

export function endOwner(state, owner, today) {
  for (const slot of owner.slots) if (slot.until > today) slot.until = today;
  applySlots(owner, [], today);
  owner.archived = true;
  for (const [key, record] of Object.entries(state.lessons)) {
    const isMarked = record.status || hasProgress(record) || hasPayment(state, key);
    if (record.ownerId === owner.id && record.date >= today && !isMarked) delete state.lessons[key];
  }
}

const byTime = (a, b) => (a.date + a.time).localeCompare(b.date + b.time);

function assertFree(state, kind, key, date) {
  if (occurrences(state, kind, date, date).some((item) => item.key === key)) throw new Error('TARGET_TAKEN');
}

// --- General weekly timetable: a plain table, not connected to the calendar ---

export const timetableRows = (state) =>
  [...state.timetable].sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));

// Pupils are free text here, so several names are recognised by what separates them.
const SEVERAL_PUPILS = /[+,;&/]|\s(?:і|й|та)\s/i;
export const FREE_ROW = 'free';
export function timetableRowType({ pupils }) {
  if (!pupils) return FREE_ROW;
  return SEVERAL_PUPILS.test(pupils) ? TYPE.GROUP : TYPE.INDIVIDUAL;
}

export function saveTimetableRow(state, { id, day, start, end, pupils, format }) {
  if (end <= start) throw new Error('END_BEFORE_START');
  const row = { id: id ?? makeId(), day: Number(day), start, end, pupils, format };
  state.timetable = [...state.timetable.filter((item) => item.id !== row.id), row];
}

// --- Topics and progress: which topic, where the lesson stopped ---

export const makeTopic = (number, name) => ({ id: makeId(), number, name, done: false });

export const findTopic = (state, topicId) => (topicId
  ? [...state.students, ...state.groups].flatMap((owner) => owner.topics).find((topic) => topic.id === topicId)
  : undefined);

export function setProgress(state, lesson, changes) {
  const record = ensureRecord(state, lesson);
  const finishedBefore = record.topicDone && record.topicId;
  Object.assign(record, changes);
  if (!record.topicId) record.topicDone = false;
  const finishedNow = record.topicDone && record.topicId;
  if (finishedBefore && finishedBefore !== finishedNow) {
    const stillDone = Object.values(state.lessons).some((item) => item.topicDone && item.topicId === finishedBefore);
    const topic = findTopic(state, finishedBefore);
    if (topic && !stillDone) topic.done = false;
  }
  if (finishedNow) findTopic(state, finishedNow).done = true;
  pruneRecord(state, lesson.key);
}

export const previousProgress = (state, lesson) => Object.values(state.lessons)
  .filter((record) => record.ownerId === lesson.ownerId && hasProgress(record) && byTime(record, lesson) < 0)
  .sort(byTime).at(-1);

// --- Attendance and prices ---

export const attendanceOf = (record, studentId) => record.attendance?.[studentId] ?? ATTENDANCE.PRESENT;
export const isAbsent = (record, studentId) =>
  [ATTENDANCE.EXCUSED, ATTENDANCE.UNEXCUSED].includes(attendanceOf(record, studentId));

// The price is stored when a lesson is held, so later price changes do not rewrite history.
export function priceFor(state, lesson, studentId) {
  const student = state.students.find((item) => item.id === studentId);
  return lesson.charges?.[studentId] ?? (lesson.isGroup ? student.groupPrice : student.price);
}

export const chargeFor = (state, lesson, studentId) =>
  ([ATTENDANCE.FREE, ATTENDANCE.EXCUSED].includes(attendanceOf(lesson, studentId)) ? 0 : priceFor(state, lesson, studentId));

const heldLessons = (state, studentId) =>
  Object.values(state.lessons).filter((record) => record.status === STATUS.HELD && record.members.includes(studentId)
    && record.kind === KIND.BIOLOGY);
const paymentsOf = (state, studentId) =>
  state.payments.filter((payment) => payment.kind === KIND.BIOLOGY && payment.personId === studentId);

// Money received minus the price of held lessons: positive = reserve, negative = debt.
export function balance(state, studentId) {
  const paid = paymentsOf(state, studentId).reduce((sum, payment) => sum + payment.amount, 0);
  return heldLessons(state, studentId).reduce((sum, record) => sum - chargeFor(state, record, studentId), paid);
}

export const findLessonPayment = (state, key, personId) =>
  state.payments.find((payment) => payment.lessonKey === key && payment.personId === personId);

// Keeps the payment the app records by itself equal to what the reserve does not cover.
function syncAutoPayment(state, key, studentId) {
  state.payments = state.payments.filter((payment) =>
    payment.lessonKey !== key || payment.personId !== studentId || payment.edited);
  const record = state.lessons[key];
  if (record?.status !== STATUS.HELD) return;
  const charge = chargeFor(state, record, studentId);
  const due = charge - Math.max(0, balance(state, studentId) + charge);
  if (due <= 0) return;
  state.payments.push({
    id: makeId(), kind: KIND.BIOLOGY, personId: studentId, date: record.date, amount: due, note: '', lessonKey: key, edited: false,
    name: state.students.find((item) => item.id === studentId).name,
  });
}

// HELD uses the reserve or records a payment. CANCELLED costs nothing, so money already paid stays for the next lesson.
export function markLesson(state, lesson, status) {
  if (state.lessons[lesson.key]?.status === STATUS.MOVED) clearStatus(state, lesson);
  const record = ensureRecord(state, lesson);
  record.status = status;
  if (status === STATUS.HELD) {
    record.charges = Object.fromEntries(record.members.map((id) => [id, priceFor(state, record, id)]));
  }
  for (const id of record.members) syncAutoPayment(state, lesson.key, id);
}

export function clearStatus(state, lesson) {
  const record = state.lessons[lesson.key];
  if (!record) return;
  if (record.status === STATUS.MOVED) {
    const targetKey = lessonKey(record.ownerId, record.movedTo.date, record.movedTo.time);
    const target = state.lessons[targetKey];
    if (target?.status) throw new Error('MOVED_LESSON_ALREADY_MARKED');
    if (target && hasProgress(target)) for (const name of PROGRESS_FIELDS) record[name] = target[name];
    delete state.lessons[targetKey];
  }
  delete record.status;
  delete record.movedTo;
  delete record.attendance;
  delete record.charges;
  for (const id of record.members) syncAutoPayment(state, lesson.key, id);
  pruneRecord(state, lesson.key);
}

// Attendance and price can be set before or after the lesson is marked as held.
export function setAttendance(state, lesson, studentId, value) {
  const record = ensureRecord(state, lesson);
  record.attendance = { ...record.attendance, [studentId]: value };
  if (value === ATTENDANCE.PRESENT) delete record.attendance[studentId];
  syncAutoPayment(state, lesson.key, studentId);
  pruneRecord(state, lesson.key);
}

export function setCharge(state, lesson, studentId, amount) {
  const record = ensureRecord(state, lesson);
  record.charges = { ...record.charges, [studentId]: amount };
  syncAutoPayment(state, lesson.key, studentId);
}

export function moveLesson(state, lesson, date, time) {
  const targetKey = lessonKey(lesson.ownerId, date, time);
  assertFree(state, lesson.kind, targetKey, date);
  clearStatus(state, lesson);
  const record = ensureRecord(state, lesson);
  record.status = STATUS.MOVED;
  record.movedTo = { date, time };
  state.lessons[targetKey] = {
    kind: lesson.kind, ownerId: lesson.ownerId, date, time, title: lesson.title,
    isGroup: lesson.isGroup, members: lesson.members, movedFrom: { date: lesson.date, time: lesson.time },
  };
}

// A one-off lesson outside the weekly schedule.
export function addExtraLesson(state, kind, ownerId, date, time) {
  const key = lessonKey(ownerId, date, time);
  assertFree(state, kind, key, date);
  const owner = ownersOf(state).find((item) => item.id === ownerId);
  state.lessons[key] = { kind, ownerId, date, time, ...describeOwner(state, owner, date), extra: true };
}

export function removeExtraLesson(state, lesson) {
  setProgress(state, lesson, { topicId: '', topicDone: false });
  clearStatus(state, lesson);
  state.payments = state.payments.filter((payment) => payment.lessonKey !== lesson.key || payment.edited);
  delete state.lessons[lesson.key];
}

// Same-day money replaces the payment the app recorded by itself, so it is not counted twice.
export const autoPaymentOn = (state, personId, date) =>
  paymentsOf(state, personId).find((payment) => payment.date === date && payment.lessonKey && !payment.edited);

// Spreads each student's money over lessons, oldest first: held lessons, then upcoming ones.
// covers: payment id -> lesson dates; covered: lesson key -> student ids whose upcoming lesson is already paid.
export function ledgers(state, today) {
  const covers = new Map();
  const covered = new Map();
  const students = [];
  let open;
  for (const student of state.students) {
    const payments = paymentsOf(state, student.id).sort((a, b) => a.date.localeCompare(b.date));
    const purse = payments.map((payment) => ({ id: payment.id, left: payment.amount }));
    let total = balance(state, student.id);
    const spend = (lesson, price) => {
      let due = price;
      for (const part of purse) {
        const used = Math.min(part.left, due);
        if (!used) continue;
        part.left -= used;
        due -= used;
        covers.set(part.id, [...(covers.get(part.id) ?? []), lesson.date]);
      }
      return due;
    };
    const unpaid = [];
    for (const record of heldLessons(state, student.id).sort(byTime)) {
      const due = spend(record, chargeFor(state, record, student.id));
      if (due) unpaid.push({ date: record.date, amount: due });
    }
    const upcoming = [];
    const credit = total;
    if (total > 0) {
      // Lessons since the latest payment may still be unmarked, so they are counted too.
      const start = [payments.at(-1).date, today].sort()[0];
      open ??= occurrences(state, KIND.BIOLOGY, addDays(today, -PREPAID_HORIZON_DAYS), addDays(today, PREPAID_HORIZON_DAYS));
      for (const lesson of open) {
        if (lesson.status || lesson.date < start || !lesson.members.includes(student.id)) continue;
        const price = chargeFor(state, lesson, student.id);
        if (!price) continue;
        if (price > total) break;
        total -= price;
        spend(lesson, price);
        upcoming.push(lesson.date);
        covered.set(lesson.key, (covered.get(lesson.key) ?? new Set()).add(student.id));
      }
    }
    students.push({ id: student.id, name: student.name, balance: credit, upcoming, reserve: Math.max(0, total), unpaid });
  }
  return { covers, covered, students };
}

// --- Waltz: one group, everyone pays for themself ---

export const waltzMembers = (state) => state.waltz.members.filter((member) => !member.archived);
export const waltzMember = (state, id) => state.waltz.members.find((member) => member.id === id);
export const waltzPartner = (state, id) =>
  state.waltz.pairs.find((pair) => pair.includes(id))?.find((other) => other !== id);

// Weekly slots plus every date that has a record. The time is '' outside the schedule.
export function waltzLessons(state, from, to) {
  const { slots, lessons } = state.waltz;
  const found = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const [time] = slots.filter((slot) => slotCovers(slot, date)).map((slot) => slot.time).sort();
    if (time !== undefined || lessons[date]) found.push({ date, time: time ?? '' });
  }
  return found;
}

export const waltzMark = (state, date, id) => state.waltz.lessons[date]?.marks[id];

export const waltzExpected = (state, date) => state.waltz.members.filter((member) =>
  waltzMark(state, date, member.id) || (!member.archived && member.joined <= date));

export function waltzStats(state, date) {
  const marks = waltzExpected(state, date).map((member) => waltzMark(state, date, member.id));
  const count = (...values) => marks.filter((mark) => values.includes(mark)).length;
  return {
    total: marks.length,
    came: count(ATTENDANCE.PRESENT, ATTENDANCE.FREE),
    absent: count(ATTENDANCE.EXCUSED, ATTENDANCE.UNEXCUSED),
    left: count(undefined),
  };
}

// Prices are sorted by date and the first one has no start, so every date has a price.
export const waltzPrice = (state, date) => state.waltz.prices.findLast((item) => item.from <= date).price;

function editWaltzLesson(state, date, change) {
  const { lessons } = state.waltz;
  const record = lessons[date] ??= { marks: {} };
  change(record);
  // The price is stored with the first mark, so later price changes do not rewrite history.
  if (Object.keys(record.marks).length) record.price ??= waltzPrice(state, date);
  else delete record.price;
  if (record.price === undefined && !record.note) delete lessons[date];
}

export const markWaltz = (state, date, ids, status) => editWaltzLesson(state, date, ({ marks }) => {
  for (const id of ids) {
    if (status) marks[id] = status;
    else delete marks[id];
  }
});

export const clearWaltzMarks = (state, date) => editWaltzLesson(state, date, (record) => { record.marks = {}; });

export const setWaltzNote = (state, date, note) => editWaltzLesson(state, date, (record) => {
  if (note.trim()) record.note = note;
  else delete record.note;
});

export const waltzNote = (state, date) => state.waltz.lessons[date]?.note ?? '';

export function previousWaltzNote(state, date) {
  const last = Object.keys(state.waltz.lessons).filter((item) => item < date && waltzNote(state, item)).sort().at(-1);
  return last && { date: last, note: waltzNote(state, last) };
}

// Sums of fractional prices drift by tiny amounts. Adding 0 turns -0 into 0.
const KOPECKS = 100;
export const roundMoney = (amount) => Math.round(amount * KOPECKS) / KOPECKS + 0;

// Counted in whole kopecks, so that money for exactly 3 lessons is never 2.
export const lessonsCovered = (amount, price) =>
  (price > 0 ? Math.floor(Math.round(amount * KOPECKS) / Math.round(price * KOPECKS)) : 0);

const waltzPaymentsOf = (state, id) =>
  state.payments.filter((payment) => payment.kind === KIND.WALTZ && payment.personId === id);

// Same meaning as balance(): positive = paid ahead, negative = debt.
export function waltzBalance(state, id) {
  const paid = waltzPaymentsOf(state, id).reduce((sum, payment) => sum + payment.amount, 0);
  return roundMoney(Object.values(state.waltz.lessons)
    .filter((record) => [ATTENDANCE.PRESENT, ATTENDANCE.UNEXCUSED].includes(record.marks[id]))
    .reduce((sum, record) => sum - record.price, paid));
}

export function addWaltzMembers(state, names, joined) {
  const wanted = names.map((name) => name.trim()).filter(Boolean);
  state.waltz.members.push(...wanted.map((name) => ({ id: makeId(), name, joined })));
}

export function renameWaltzMember(state, id, name) {
  waltzMember(state, id).name = name;
}

export function removeWaltzMember(state, id) {
  unpairWaltz(state, id);
  const hasHistory = waltzPaymentsOf(state, id).length || Object.values(state.waltz.lessons).some((record) => record.marks[id]);
  if (hasHistory) waltzMember(state, id).archived = true;
  else state.waltz.members = state.waltz.members.filter((member) => member.id !== id);
}

export function pairWaltz(state, a, b) {
  if (a === b) throw new Error('PAIR_NEEDS_TWO');
  const { pairs } = state.waltz;
  const old = pairs.find((pair) => pair.includes(a));
  const next = pairs.map((pair) => (pair === old ? [a, b] : pair)).filter((pair) => pair.includes(a) || !pair.includes(b));
  state.waltz.pairs = old ? next : [...next, [a, b]];
}

export function unpairWaltz(state, id) {
  state.waltz.pairs = state.waltz.pairs.filter((pair) => !pair.includes(id));
}

export function addWaltzPayment(state, id, amount, date) {
  state.payments.push({
    id: makeId(), kind: KIND.WALTZ, personId: id, name: waltzMember(state, id).name, date, amount, note: '', edited: true,
  });
}

// --- Waltz days and price: both are valid from a date, so planned changes can exist ---

const isSameSlot = (a, b) => a.day === b.day && a.time === b.time;
export const isSameSchedule = (a, b) => a.length === b.length && a.every((slot) => b.some((other) => isSameSlot(slot, other)));

export const waltzSlots = (state, date) => state.waltz.slots.filter((slot) => isSlotOpen(slot, date))
  .map(({ day, time }) => ({ day, time })).sort((a, b) => a.day - b.day || a.time.localeCompare(b.time));

// The day whose schedule is the current one: today, or the first day of a schedule that has not started yet.
export function waltzScheduleDate(state, today) {
  if (waltzSlots(state, today).length) return today;
  return state.waltz.slots.map((slot) => slot.from).filter((from) => from > today).sort()[0] ?? today;
}

// Days and price as they will be after each planned change.
export function waltzPlans(state, today) {
  const start = waltzScheduleDate(state, today);
  const dates = [
    ...state.waltz.prices.map((item) => item.from).filter((from) => from > today),
    ...state.waltz.slots.flatMap(({ from, until }) => [from, until]).filter((date) => date > start),
  ];
  return [...new Set(dates)].sort().map((date) => ({ date, slots: waltzSlots(state, date), price: waltzPrice(state, date) }));
}

export function cancelWaltzPlans(state, today) {
  const { waltz } = state, start = waltzScheduleDate(state, today);
  waltz.prices = waltz.prices.filter((item) => item.from <= today);
  waltz.slots = waltz.slots.filter((slot) => slot.from <= start);
  for (const slot of waltz.slots) if (slot.until > start) delete slot.until;
}

// The new days replace everything planned from that date on; days that go on without a break stay one slot.
function setWaltzSlots(state, wanted, from) {
  if (isSameSchedule(waltzSlots(state, from), wanted)) return;
  const slots = state.waltz.slots.filter((slot) => slot.from < from)
    .map((slot) => (isSlotOpen(slot, from) ? { ...slot, until: from } : slot));
  for (const { day, time } of wanted) {
    const open = slots.find((slot) => slot.until === from && isSameSlot(slot, { day, time }));
    if (open) delete open.until;
    else slots.push({ day, time, from });
  }
  state.waltz.slots = slots;
}

function setWaltzPrice(state, price, from) {
  if (waltzPrice(state, from) === price) return;
  const earlier = state.waltz.prices.filter((item) => item.from < from);
  state.waltz.prices = earlier.at(-1).price === price ? earlier : [...earlier, { from, price }];
}

// Slots or price that are left out stay as they are, planned changes included.
export function saveWaltzSettings(state, { slots, price }, from) {
  if (slots) {
    const isFirst = (slot, index) => slots.findIndex((other) => isSameSlot(slot, other)) === index;
    setWaltzSlots(state, slots.filter(isFirst), from);
  }
  if (price !== undefined) setWaltzPrice(state, roundMoney(price), from);
}
