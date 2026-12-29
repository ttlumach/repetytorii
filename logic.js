// Pure data logic: no DOM, no storage. Dates are local "YYYY-MM-DD" strings.

export const SCHEMA_VERSION = 2;
export const DAYS_IN_WEEK = 7;
const PREPAID_HORIZON_DAYS = 182;
export const KIND = { BIOLOGY: 'biology', WALTZ: 'waltz' };
export const TYPE = { INDIVIDUAL: 'individual', GROUP: 'group', BOTH: 'both' };
export const ATTENDANCE = { PRESENT: 'present', FREE: 'free', EXCUSED: 'excused', UNEXCUSED: 'unexcused' };
export const STATUS = { HELD: 'held', CANCELLED: 'cancelled', MOVED: 'moved' };

const COLLECTIONS = ['students', 'groups', 'waltzGroups', 'payments'];

export function emptyState() {
  return { version: SCHEMA_VERSION, students: [], groups: [], waltzGroups: [], payments: [], lessons: {}, timetable: [] };
}

export function validateState(data) {
  const valid = data && data.version === SCHEMA_VERSION
    && COLLECTIONS.every((name) => Array.isArray(data[name]))
    && data.lessons && typeof data.lessons === 'object' && !Array.isArray(data.lessons);
  if (!valid) throw new Error('Unsupported or damaged data file');
  data.timetable ??= []; // Copies saved before the timetable existed.
  if (!Array.isArray(data.timetable)) throw new Error('Unsupported or damaged data file');
  return data;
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

function describeOwner(state, kind, owner, date) {
  if (kind === KIND.WALTZ) {
    return { title: owner.name, isGroup: true, members: owner.members.filter((m) => !m.archived).map((m) => m.id) };
  }
  if (state.groups.includes(owner)) {
    const members = groupStudents(state, owner.id).filter((student) => student.joined <= date);
    return { title: owner.name, isGroup: true, members: members.map((student) => student.id) };
  }
  return { title: owner.name, isGroup: false, members: [owner.id] };
}

const ownersOf = (state, kind) =>
  (kind === KIND.WALTZ ? state.waltzGroups : [...state.students, ...state.groups]);

export function occurrences(state, kind, from, to) {
  const found = new Map();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const day = weekday(date);
    for (const owner of ownersOf(state, kind)) {
      for (const slot of owner.slots) {
        if (slot.day !== day || date < slot.from || (slot.until && date >= slot.until)) continue;
        const key = lessonKey(owner.id, date, slot.time);
        found.set(key, { key, kind, ownerId: owner.id, date, time: slot.time, ...describeOwner(state, kind, owner, date) });
      }
    }
  }
  for (const [key, record] of Object.entries(state.lessons)) {
    if (record.kind !== kind || record.date < from || record.date > to) continue;
    const owner = ownersOf(state, kind).find((item) => item.id === record.ownerId);
    // Unmarked lessons follow the current group; marked ones keep their snapshot.
    const live = owner && !record.status ? describeOwner(state, kind, owner, record.date) : {};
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
  && !record.present?.length && !hasPayment(state, key);

// An empty record would stay in the calendar even after its weekly slot is removed.
function pruneRecord(state, key) {
  if (state.lessons[key] && isEmptyRecord(state, key, state.lessons[key])) delete state.lessons[key];
}

export function endOwner(state, owner, today) {
  for (const slot of owner.slots) if (slot.until > today) slot.until = today;
  applySlots(owner, [], today);
  owner.archived = true;
  for (const [key, record] of Object.entries(state.lessons)) {
    const isMarked = record.status || hasProgress(record) || record.present?.length || hasPayment(state, key);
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
  const owner = ownersOf(state, kind).find((item) => item.id === ownerId);
  state.lessons[key] = { kind, ownerId, date, time, ...describeOwner(state, kind, owner, date), extra: true };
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

// --- Waltz attendance ---

export const waltzPayment = findLessonPayment;

export function setPresent(state, lesson, memberId, isPresent) {
  const record = ensureRecord(state, lesson);
  const others = (record.present ?? []).filter((id) => id !== memberId);
  record.present = isPresent ? [...others, memberId] : others;
  pruneRecord(state, lesson.key);
}

export function setWaltzPayment(state, lesson, member, amount) {
  ensureRecord(state, lesson);
  const existing = findLessonPayment(state, lesson.key, member.id);
  if (!amount) {
    state.payments = state.payments.filter((payment) => payment !== existing);
    pruneRecord(state, lesson.key);
  } else if (existing) {
    existing.amount = amount;
  } else {
    state.payments.push({
      id: makeId(), kind: KIND.WALTZ, personId: member.id, name: member.name,
      date: lesson.date, amount, note: '', lessonKey: lesson.key, edited: false,
    });
  }
}
