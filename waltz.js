// The waltz tab: attendance, pairs and payments of the group. Every member pays only for themself.
import * as L from './logic.js';

const { ATTENDANCE, KIND } = L;
const VIEW = { LESSON: 'lesson', MEMBERS: 'members' };
const LESSON_PACKS = [1, 4, 8];
const RECENT_PAYMENTS = 4;
const RECENT_LESSONS = 12;
const DAYS_AHEAD = 28;
const MAX_UNDO = 50;
const AMOUNT = /^\d{1,6}$/;
const NAME_SEPARATORS = /[\n,;]+/;
const TICK = '<path d="M4 12l5 6L20 6"/>';
const STATUS = {
  [ATTENDANCE.PRESENT]: { css: 'present', card: 'є', full: 'Є на занятті', note: 'платить', icon: TICK },
  [ATTENDANCE.FREE]: { css: 'free-visit', card: 'є, безкоштовно', full: 'Є, безкоштовно', note: 'не платить', icon: TICK },
  [ATTENDANCE.EXCUSED]: { css: 'excused', card: 'немає', full: 'Немає, попередили', note: 'не платить', icon: '<path d="M5 5l14 14M19 5L5 19"/>' },
  [ATTENDANCE.UNEXCUSED]: { css: 'unexcused', card: 'немає, платить', full: 'Немає, не попередили', note: 'платить', icon: '<path d="M12 3v11M12 20v.5"/>' },
};
const UNMARKED = { css: 'none', card: 'не відмічено', icon: '' };

const pluralRules = new Intl.PluralRules('uk-UA');
const plural = (n, one, few, many) => ({ one, few })[pluralRules.select(n)] ?? many;
const lessonCount = (n) => `${n} ${plural(n, 'заняття', 'заняття', 'занять')}`;
const memberCount = (n) => `${n} ${plural(n, 'учасник', 'учасники', 'учасників')}`;
const cleanName = (name) => name.trim().replace(/\s+/g, ' ');
const parseNames = (text) => text.split(NAME_SEPARATORS).map(cleanName).filter(Boolean);
const scrollToTop = () => document.body.scrollTo(0, 0);

export function createWaltz(app) {
  const { esc, money, formatDate } = app;
  // date: '' = the default lesson; person: whose sheet is open; pick: the first member of a new pair.
  const ui = { view: VIEW.LESSON, date: '', pick: '', names: '', person: '' };
  const history = [];
  let isUndoHidden = false;
  // The date of the lesson on screen. It can differ from currentDate() when the day changed without a redraw.
  let drawnDate = '';

  // --- Data shortcuts ---

  const nameOf = (id) => L.waltzMember(app.getState(), id).name;
  const partnerOf = (id) => L.waltzPartner(app.getState(), id);
  const balanceOf = (id) => L.waltzBalance(app.getState(), id);
  const statusOf = (id) => L.waltzMark(app.getState(), drawnDate, id);
  const members = () => L.waltzMembers(app.getState());
  const singles = () => members().filter(({ id }) => !partnerOf(id));
  const debtors = () => members().filter(({ id }) => balanceOf(id) < 0);
  const totalDebt = () => debtors().reduce((sum, { id }) => sum - balanceOf(id), 0);

  // From the first known lesson to 4 weeks ahead of today, or of the first lesson if it is still to come.
  function lessons() {
    const { slots, lessons: records } = app.getState().waltz;
    const starts = slots.map((slot) => slot.from).sort();
    const today = app.today();
    const first = [today, ...starts, ...Object.keys(records)].sort()[0];
    const base = starts[0] > today ? starts[0] : today;
    return L.waltzLessons(app.getState(), first, L.addDays(base, DAYS_AHEAD));
  }
  function currentDate() {
    if (ui.date) return ui.date;
    const today = app.today(), all = lessons();
    return (all.findLast(({ date }) => date <= today) ?? all[0])?.date ?? today;
  }
  // Without this, clearing the last mark of an off-schedule lesson would jump to another date.
  const keepDate = () => { ui.date = drawnDate; return ui.date; };
  const dayText = (date) => `${app.DAYS_SHORT[L.weekday(date)]}, ${formatDate(date)}`;

  const priceToday = () => L.waltzPrice(app.getState(), app.today());
  const slotsText = (slots) => slots.map((slot) => `${app.DAYS_SHORT[slot.day]} ${slot.time}`).join(', ') || 'без занять';
  const currentSlots = () => L.waltzSlots(app.getState(), L.waltzScheduleDate(app.getState(), app.today()));
  const plansText = () => L.waltzPlans(app.getState(), app.today())
    .map(({ date, slots, price }) => `з ${formatDate(date)}: ${slotsText(slots)}, ${money(price)}`).join('; ');

  function balanceView(id) {
    const value = balanceOf(id), price = priceToday();
    if (value < 0) return { css: 'debt', text: `борг ${money(-value)}` };
    if (value === 0) return { css: 'zero', text: 'оплачено' };
    const whole = L.lessonsCovered(value, price), rest = L.roundMoney(value - whole * price);
    return { css: 'credit', text: `наперед: ${[whole && lessonCount(whole), rest && money(rest)].filter(Boolean).join(' + ')}` };
  }

  // --- Changes: each one can be undone ---

  const isWaltzPayment = (payment) => payment.kind === KIND.WALTZ;
  const snapshot = () => {
    const { waltz, payments } = app.getState();
    return JSON.stringify({ waltz, payments: payments.filter(isWaltzPayment) });
  };

  // Redrawing replaces the buttons, so keyboard and VoiceOver focus is put back.
  function keepFocus(redraw) {
    const { action, id } = document.activeElement?.dataset ?? {};
    const result = redraw();
    if (action) {
      [...document.querySelectorAll(`#screen [data-action="${action}"], #undo [data-action="${action}"]`)]
        .find((button) => button.dataset.id === id)?.focus({ preventScroll: true });
    }
    return result;
  }

  function act(label, change, excusedId = '') {
    history.push({ label, excusedId, before: snapshot(), view: ui.view, date: ui.date });
    const wasHidden = isUndoHidden;
    isUndoHidden = false;
    const isSaved = keepFocus(() => app.commit(() => change(app.getState())));
    if (!isSaved) {
      ui.date = history.pop().date;
      isUndoHidden = wasHidden;
      renderUndo(true);
    } else if (history.length > MAX_UNDO) history.shift();
    return isSaved;
  }
  function actInSheet(...args) {
    if (act(...args)) app.closeSheet();
  }

  function undo() {
    const last = history.pop();
    if (!last) return;
    const place = { ...ui };
    Object.assign(ui, { view: last.view, date: last.date, pick: '' });
    const isSaved = keepFocus(() => app.commit(() => {
      const state = app.getState(), saved = JSON.parse(last.before);
      const dates = new Set([...Object.keys(state.waltz.lessons), ...Object.keys(saved.waltz.lessons)]);
      const notes = [...dates].map((date) => [date, L.waltzNote(state, date)]);
      state.waltz = saved.waltz;
      state.payments = [...state.payments.filter((payment) => !isWaltzPayment(payment)), ...saved.payments];
      // Notes are typed text, not a step: undoing a mark must not lose them.
      for (const [date, note] of notes) if (L.waltzNote(state, date) !== note) L.setWaltzNote(state, date, note);
    }));
    if (isSaved) return;
    history.push(last);
    Object.assign(ui, place);
    app.render();
  }

  function renderUndo(isOpen) {
    const bar = document.querySelector('#undo'), last = history.at(-1);
    bar.hidden = !isOpen || isUndoHidden || !last;
    bar.innerHTML = bar.hidden ? '' : `<div class="line"><span>${esc(last.label)}</span>
      <button type="button" class="back" data-action="waltz-undo">Скасувати</button>
      <button type="button" class="close" data-action="waltz-hide-undo" aria-label="Сховати">✕</button></div>
      ${last.excusedId ? '<button type="button" class="more" data-action="waltz-unexcused">Не попередили: заняття платне</button>' : ''}`;
  }
  // Called when the tab is left or the data is replaced, so the opened lesson and the picked member go too.
  function resetUndo() {
    history.length = 0;
    isUndoHidden = false;
    Object.assign(ui, { date: '', pick: '', person: '' });
  }
  const showDefaultLesson = () => Object.assign(ui, { view: VIEW.LESSON, date: '', pick: '' });

  const mark = (id, status, run = act, date = drawnDate) => {
    ui.date = date;
    return run(`${nameOf(id)}: ${status ? STATUS[status].full.toLowerCase() : UNMARKED.card}`,
      (state) => L.markWaltz(state, date, [id], status), status === ATTENDANCE.EXCUSED ? id : '');
  };
  function makePair(a, b, run = act) {
    ui.pick = '';
    run(`Нова пара: ${nameOf(a)} й ${nameOf(b)}`, (state) => L.pairWaltz(state, a, b));
  }
  const split = (id, run = act) =>
    run(`Розʼєднано: ${nameOf(id)} і ${nameOf(partnerOf(id))}`, (state) => L.unpairWaltz(state, id));

  // --- Screens ---

  function half(member) {
    const { id, name } = member, status = statusOf(id), funds = balanceView(id);
    const view = STATUS[status] ?? UNMARKED;
    const isEarly = !status && member.joined > drawnDate;
    return `<div class="half">
      <button type="button" class="toggle ${view.css}" data-action="waltz-toggle" data-id="${esc(id)}"><svg viewBox="0 0 24 24" aria-hidden="true">${view.icon}</svg><span class="who"><b>${esc(name)}</b><small>${isEarly ? 'ще не в групі' : view.card}</small></span></button>
      <button type="button" class="money ${funds.css}" data-action="waltz-pay" data-id="${esc(id)}" aria-label="${esc(name)}: ${funds.text}. Прийняти оплату">${funds.text}</button></div>`;
  }
  const halves = (list) => `<div class="pair">${list.map(half).join('')}${list.length % 2 ? '<div class="half"></div>' : ''}</div>`;

  function noteEditor(date) {
    const state = app.getState(), previous = L.previousWaltzNote(state, date);
    return `${previous ? `<p class="previous"><b>Минулого разу, ${formatDate(previous.date)}:</b><br>${esc(previous.note)}</p>` : ''}
      <label>Де зупинились на цьому занятті<textarea data-input="waltz-note" data-id="${date}" placeholder="Наприклад: крок з поворотом">${esc(L.waltzNote(state, date))}</textarea></label>`;
  }

  const slotsHint = () => (currentSlots().length ? '' : `<div class="setup"><p>Дні занять ще не вказані. Вкажіть їх, і дати зʼявляться самі.</p>
    <button type="button" class="primary" data-action="waltz-settings">Дні та ціна</button></div>`);

  function lessonScreen() {
    const state = app.getState(), date = drawnDate, all = lessons();
    const expected = L.waltzExpected(state, date), former = expected.filter((member) => member.archived);
    if (!members().length && !former.length) {
      return `<p class="empty">У групі ще немає учасників</p>
        <button type="button" class="primary" data-action="waltz-view" data-id="${VIEW.MEMBERS}">Додати учасників</button>`;
    }
    const { total, came, absent, left } = L.waltzStats(state, date);
    const time = all.find((lesson) => lesson.date === date)?.time;
    const before = all.findLast((lesson) => lesson.date < date)?.date, after = all.find((lesson) => lesson.date > date)?.date;
    const owing = debtors().length, alone = singles();
    const detail = left === total ? 'ще не відмічено' : [`немає ${absent}`, left && `не відмічено ${left}`].filter(Boolean).join(', ');
    const allLabel = left === total ? 'Усі були' : 'Решта були';
    const step = (target, sign, label) => `<button type="button" class="icon-button" data-action="waltz-date" data-id="${target ?? ''}" aria-label="${label}" ${target ? '' : 'disabled'}>${sign}</button>`;
    return `${slotsHint()}<section class="lesson-bar" aria-label="Заняття">
        <div class="toolbar">${step(before, '‹', 'Попереднє заняття')}
          <button type="button" class="date" data-action="waltz-dates">${dayText(date)}${time ? `, ${time}` : ''}<span aria-hidden="true">▾</span></button>
          ${step(after, '›', 'Наступне заняття')}</div>
        <div class="sum"><p class="count"><b>Є ${came} з ${total}</b><span>${total ? detail : 'нікого немає у списку'}</span></p>
          ${total ? `<button type="button" class="all" data-action="waltz-all" ${left ? '' : 'disabled'}>${left ? allLabel : '✓ Усіх відмічено'}</button>` : ''}</div>
      </section>
      ${owing ? `<button type="button" class="owed" data-action="waltz-debts"><span class="debt">Борг групи: ${money(totalDebt())}, ${memberCount(owing)}</span></button>` : ''}
      ${state.waltz.pairs.map((pair) => halves(pair.map((id) => L.waltzMember(state, id)))).join('')}
      ${alone.length ? `<div class="between"><h3>Без пари</h3>${alone.length > 1 ? `<button type="button" class="link" data-action="waltz-view" data-id="${VIEW.MEMBERS}">Утворити пару</button>` : ''}</div>${halves(alone)}` : ''}
      ${former.length ? `<div class="between"><h3>Уже не в групі</h3></div>${halves(former)}` : ''}
      ${left < total ? '<button type="button" class="link quiet" data-action="waltz-clear">Зняти всі позначки цього заняття</button>' : ''}
      ${noteEditor(date)}`;
  }

  function addForm() {
    const names = parseNames(ui.names);
    const known = names.filter((name) => members().some((member) => member.name.toLowerCase() === name.toLowerCase()));
    return {
      isEmpty: !names.length,
      button: names.length > 1 ? `Додати ${names.length} ${plural(names.length, 'учасника', 'учасників', 'учасників')}` : 'Додати',
      hint: known.length ? `Уже є в групі: ${known.join(', ')}. Додасться ще раз` : 'Кілька імен: через кому або з нового рядка',
    };
  }

  function soloCard({ id, name }) {
    const isPicked = ui.pick === id;
    return `<div class="${isPicked ? 'picked' : ''}"><button type="button" class="pick" data-action="waltz-pick" data-id="${esc(id)}" aria-pressed="${isPicked}">${isPicked ? '✓ ' : ''}${esc(name)}</button>
      <button type="button" class="icon-button" data-action="waltz-member" data-id="${esc(id)}" aria-label="Змінити: ${esc(name)}">⋯</button></div>`;
  }

  function membersScreen() {
    // An imported copy can lack the picked member.
    if (ui.pick && !L.waltzMember(app.getState(), ui.pick)) ui.pick = '';
    const { waltz } = app.getState(), alone = singles(), form = addForm();
    const slots = currentSlots(), plans = plansText();
    let hint = 'Щоб дати пару, відкрийте «⋯»';
    if (alone.length > 1) hint = ui.pick ? `${esc(nameOf(ui.pick))} + … Торкніться другого учасника` : 'Торкніться двох, щоб утворити пару';
    if (!alone.length) hint = 'Усі учасники мають пару';
    return `<div class="between"><span class="muted">${slots.length ? slotsText(slots) : 'дні не вказані'}, заняття ${money(priceToday())}</span><button type="button" class="link" data-action="waltz-settings">Дні та ціна</button></div>
      ${plans && `<p class="hint">Заплановано ${plans}</p>`}
      <form class="add" data-submit="waltz-add"><label for="waltz-names">Додати учасників</label>
        <textarea id="waltz-names" name="names" rows="1" data-input="waltz-names" placeholder="Імʼя або кілька через кому" autocomplete="off" aria-describedby="waltz-names-hint">${esc(ui.names)}</textarea>
        <p class="hint" id="waltz-names-hint">${esc(form.hint)}</p>
        <button class="primary" id="waltz-names-add" ${form.isEmpty ? 'disabled' : ''}>${form.button}</button></form>
      ${members().length ? `<div class="between"><h3>Без пари: ${alone.length}</h3>${ui.pick ? '<button type="button" class="link" data-action="waltz-unpick">Скинути вибір</button>' : ''}</div>
      <p class="hint ${ui.pick ? 'active' : ''}" role="status">${hint}</p><div class="solo">${alone.map(soloCard).join('')}</div>` : ''}
      ${waltz.pairs.length ? `<div class="between"><h3>Пари: ${waltz.pairs.length}</h3></div><p class="hint">Торкніться імені, щоб змінити імʼя чи партнера</p>` : ''}
      ${waltz.pairs.map((pair) => `<div class="edit">${pair.map((id) => `<button type="button" class="person" data-action="waltz-member" data-id="${esc(id)}">${esc(nameOf(id))}</button>`).join('')}
        <button type="button" class="split" data-action="waltz-split" data-id="${esc(pair[0])}" aria-label="Розʼєднати: ${esc(pair.map(nameOf).join(' і '))}">Розʼєднати</button></div>`).join('')}`;
  }

  function screen() {
    drawnDate = currentDate();
    return `<div class="wz">${app.segments('waltz-view', [[VIEW.LESSON, 'Заняття'], [VIEW.MEMBERS, 'Учасники']], ui.view)}
    ${ui.view === VIEW.LESSON ? lessonScreen() : membersScreen()}</div>`;
  }

  // --- Sheets ---

  const sheetOf = (title, body) => ({ title, body: `<div class="wz">${body}</div>` });
  // A sheet is redrawn once more after its member was removed, just before it closes.
  const personSheet = (draw) => (context) => {
    const member = L.waltzMember(app.getState(), context.id);
    return member ? sheetOf(member.name, draw(member, context)) : sheetOf('', '');
  };

  const paySheet = personSheet(({ id }, { draft }) => {
    const { payments } = app.getState(), price = priceToday();
    const view = balanceView(id), debt = -balanceOf(id), status = statusOf(id);
    const recent = payments.filter((payment) => isWaltzPayment(payment) && payment.personId === id).reverse()
      .sort((a, b) => b.date.localeCompare(a.date)).slice(0, RECENT_PAYMENTS);
    return `<p class="sheet-balance ${view.css}">${view.text}</p>
      <form data-submit="waltz-pay" novalidate>
        ${app.field('Дата оплати', 'date', 'date', draft.date, 'required')}
        <div class="quick">${LESSON_PACKS.map((count) => `<button type="button" data-action="waltz-pay-pack" data-id="${count}">${money(count * price)}<span>${lessonCount(count)}</span></button>`).join('')}</div>
        ${debt > 0 ? `<button type="button" class="secondary" data-action="waltz-pay-debt">Закрити борг: ${money(debt)}</button>` : ''}
        <label for="waltz-amount">Інша сума, ₴</label>
        <div class="row with-button"><input id="waltz-amount" name="amount" inputmode="numeric" autocomplete="off" aria-describedby="waltz-pay-error"><button class="primary">Прийняти</button></div>
        <p class="error" id="waltz-pay-error" role="alert"></p></form>
      <h3>Заняття ${formatDate(drawnDate)}</h3>
      <div class="statuses">${Object.entries(STATUS).map(([key, item]) => `<button type="button" data-action="waltz-status" data-id="${key}" aria-pressed="${status === key}">${item.full}<br><small>${item.note}</small></button>`).join('')}</div>
      ${status ? '<button type="button" class="link quiet" data-action="waltz-status" data-id="">Зняти позначку</button>' : ''}
      ${recent.length ? `<h3>Останні оплати</h3><ul class="pays">${recent.map((payment) => `<li><span>${formatDate(payment.date)}: <b>${money(payment.amount)}</b></span><button type="button" class="link" data-action="waltz-pay-remove" data-id="${esc(payment.id)}" aria-label="Прибрати оплату ${money(payment.amount)}, ${formatDate(payment.date)}">Прибрати</button></li>`).join('')}</ul>` : ''}`;
  });

  const memberSheet = personSheet(({ id, name }) => {
    const partner = partnerOf(id);
    const others = members().filter((member) => member.id !== id && member.id !== partner)
      .sort((a, b) => Boolean(partnerOf(a.id)) - Boolean(partnerOf(b.id)) || a.name.localeCompare(b.name, app.LOCALE));
    return `<form data-submit="waltz-rename"><label for="waltz-rename">Імʼя</label>
        <div class="row with-button"><input id="waltz-rename" name="name" value="${esc(name)}" required autocomplete="off"><button class="primary">Зберегти</button></div></form>
      <h3>${partner ? `Зараз у парі: ${esc(nameOf(partner))}` : 'Зараз без пари'}</h3>
      ${partner ? '<button type="button" class="secondary" data-action="waltz-split-member">Розʼєднати пару</button>' : ''}
      ${others.length ? `<h3>${partner ? 'Змінити партнера' : 'Обрати партнера'}</h3><p class="hint">Попередні партнери залишаться без пари</p>
      <div class="partners">${others.map((member) => `<button type="button" data-action="waltz-partner" data-id="${esc(member.id)}">${esc(member.name)}<small>${partnerOf(member.id) ? `у парі: ${esc(nameOf(partnerOf(member.id)))}` : 'без пари'}</small></button>`).join('')}</div>` : ''}
      <button type="button" class="danger" data-action="waltz-remove">Видалити з групи${balanceOf(id) ? ` (${balanceView(id).text})` : ''}</button>`;
  });

  function datesSheet() {
    const state = app.getState(), today = app.today(), all = lessons();
    const next = all.find(({ date }) => date > today);
    const recent = [...all.filter(({ date }) => date <= today).slice(-RECENT_LESSONS), ...(next ? [next] : [])];
    return sheetOf('Дата заняття', `${recent.reverse().map(({ date }) => {
      const { total, came, left } = L.waltzStats(state, date);
      const isOpen = date === drawnDate;
      return `<button type="button" class="card" data-action="waltz-date" data-id="${date}" ${isOpen ? 'aria-current="date"' : ''}><span class="body"><span class="name">${dayText(date)}</span>${isOpen ? '<br><span class="muted">відкрито зараз</span>' : ''}</span><span class="muted">${left === total ? 'не відмічено' : `${came} з ${total}`}</span></button>`;
    }).join('')}
      <form data-submit="waltz-date"><label for="waltz-other-date">Інша дата</label>
        <div class="row with-button"><input id="waltz-other-date" name="date" type="date" required><button class="primary">Відкрити</button></div></form>`);
  }

  function debtsSheet() {
    const list = debtors();
    return sheetOf(list.length ? `Борг: ${money(totalDebt())}` : 'Боргів немає', list.map(({ id, name }) =>
      `<button type="button" class="card" data-action="waltz-pay" data-id="${esc(id)}"><span class="body name">${esc(name)}</span><span class="amount debt">${money(-balanceOf(id))}</span></button>`).join(''));
  }

  function settingsSheet({ draft }) {
    const plans = plansText();
    return sheetOf('Дні та ціна', `${plans && `<p class="hint">Заплановано ${plans}</p>
      <button type="button" class="secondary" data-action="waltz-cancel-plans">Скасувати заплановане</button>`}<form data-submit="waltz-settings">
      ${app.slotsEditor('slots', draft.slots)}
      ${app.field('Ціна заняття, ₴', 'price', 'number', draft.price, 'required min="1" step="any" inputmode="decimal"')}
      ${app.field('Зміни діють з', 'from', 'date', draft.from, 'required')}
      <p class="hint">Уже відмічені заняття зберігають свою ціну.</p>
      <button class="primary">Зберегти</button></form>`);
  }

  function openPerson(sheet, id) {
    ui.person = id;
    keepDate();
    app.openSheet(sheet, { id, draft: { date: app.today() } });
  }

  // --- Actions ---

  function pay(amount, date, label = 'оплата') {
    if (!date) {
      showPayError('Оберіть дату оплати', '#sheet [name="date"]');
      return;
    }
    const id = ui.person;
    actInSheet(`${nameOf(id)}: ${label} ${money(amount)}`, (state) => L.addWaltzPayment(state, id, amount, date));
  }
  function showPayError(text, input) {
    document.querySelector('#waltz-pay-error').textContent = text;
    document.querySelector(input).focus();
  }
  function openDate(date) {
    ui.date = date;
    keepFocus(app.render);
    app.closeSheet();
    scrollToTop();
  }

  const actions = {
    'waltz-view': (view) => { Object.assign(ui, { view, pick: '' }); keepFocus(app.render); scrollToTop(); },
    'waltz-date': openDate,
    'waltz-dates': () => app.openSheet(datesSheet),
    'waltz-debts': () => app.openSheet(debtsSheet),
    'waltz-toggle': (id) => mark(id, statusOf(id) === ATTENDANCE.PRESENT ? ATTENDANCE.EXCUSED : ATTENDANCE.PRESENT),
    'waltz-all': () => {
      const date = keepDate(), state = app.getState();
      const rest = L.waltzExpected(state, date).map(({ id }) => id).filter((id) => !L.waltzMark(state, date, id));
      act(`Відмічено: ${memberCount(rest.length)}`, (data) => L.markWaltz(data, date, rest, ATTENDANCE.PRESENT));
    },
    'waltz-clear': () => {
      const date = keepDate();
      act(`Позначки ${formatDate(date)} знято`, (state) => L.clearWaltzMarks(state, date));
    },
    'waltz-undo': undo,
    'waltz-hide-undo': () => { isUndoHidden = true; renderUndo(true); },
    'waltz-unexcused': () => {
      const { excusedId, view, date } = history.at(-1);
      ui.view = view;
      mark(excusedId, ATTENDANCE.UNEXCUSED, act, date);
    },
    'waltz-pay': (id) => openPerson(paySheet, id),
    'waltz-pay-pack': (count) => pay(L.roundMoney(Number(count) * priceToday()), app.readDraft().date),
    'waltz-pay-debt': () => pay(-balanceOf(ui.person), app.readDraft().date, 'борг закрито,'),
    'waltz-pay-remove': (id) => {
      const { amount } = app.getState().payments.find((payment) => payment.id === id);
      actInSheet(`${nameOf(ui.person)}: оплату ${money(amount)} прибрано`, (state) => {
        state.payments = state.payments.filter((payment) => payment.id !== id);
      });
    },
    'waltz-status': (status) => mark(ui.person, status, actInSheet),
    'waltz-member': (id) => openPerson(memberSheet, id),
    'waltz-pick': (id) => {
      if (ui.pick && ui.pick !== id) {
        makePair(ui.pick, id);
        return;
      }
      ui.pick = ui.pick === id ? '' : id;
      keepFocus(app.render);
    },
    'waltz-unpick': () => { ui.pick = ''; app.render(); },
    'waltz-split': (id) => split(id),
    'waltz-split-member': () => split(ui.person, actInSheet),
    'waltz-partner': (id) => makePair(ui.person, id, actInSheet),
    'waltz-remove': () => {
      const id = ui.person;
      ui.pick = '';
      actInSheet(`${nameOf(id)}: видалено з групи`, (state) => L.removeWaltzMember(state, id));
    },
    'waltz-settings': () => {
      const from = L.waltzScheduleDate(app.getState(), app.today());
      app.openSheet(settingsSheet, { draft: { slots: currentSlots(), price: priceToday(), from } });
    },
    'waltz-cancel-plans': () => {
      const today = app.today();
      actInSheet('Заплановане скасовано', (state) => L.cancelWaltzPlans(state, today));
    },
  };

  const submits = {
    'waltz-add': (data) => {
      const typed = data.get('names'), names = parseNames(typed);
      if (!names.length) return;
      // The first members count on every date, so earlier lessons can still be filled in.
      const hasMarks = Object.values(app.getState().waltz.lessons).some(({ marks }) => Object.keys(marks).length);
      const joined = hasMarks ? [app.today(), drawnDate].sort()[0] : '';
      ui.names = '';
      if (!act(`Додано: ${names.join(', ')}`, (state) => L.addWaltzMembers(state, names, joined))) {
        ui.names = typed;
        app.render();
      }
      document.querySelector('#waltz-names').focus();
    },
    'waltz-pay': (data) => {
      const amount = data.get('amount').replace(/\s/g, '');
      if (!AMOUNT.test(amount) || !Number(amount)) showPayError('Введіть суму цілим числом, наприклад 250', '#waltz-amount');
      else pay(Number(amount), data.get('date'));
    },
    'waltz-rename': (data) => {
      const id = ui.person, name = cleanName(data.get('name'));
      if (name === nameOf(id)) app.closeSheet();
      else actInSheet(`${nameOf(id)}: нове імʼя ${name}`, (state) => L.renameWaltzMember(state, id, name));
    },
    'waltz-date': (data) => openDate(data.get('date')),
    'waltz-settings': () => {
      const draft = app.readDraft(), { from } = draft, today = app.today(), price = Number(draft.price);
      // The form shows the current values, so an untouched one must not cancel what is planned before that date.
      const keepsSlots = from > L.waltzScheduleDate(app.getState(), today) && L.isSameSchedule(currentSlots(), draft.slots);
      const keepsPrice = from > today && price === priceToday();
      actInSheet('Дні та ціну збережено', (state) => {
        L.saveWaltzSettings(state, { slots: keepsSlots ? undefined : draft.slots, price: keepsPrice ? undefined : price }, from);
        // A day that was opened only because there was no schedule gives way to the real lessons.
        if (!lessons().some(({ date }) => date === ui.date)) ui.date = '';
      });
    },
  };

  const inputs = {
    'waltz-names': (element) => {
      ui.names = element.value;
      const form = addForm(), button = document.querySelector('#waltz-names-add');
      button.disabled = form.isEmpty;
      button.textContent = form.button;
      document.querySelector('#waltz-names-hint').textContent = form.hint;
    },
    // Saved while typing and without a redraw, which would close the keyboard.
    'waltz-note': ({ dataset, value }) => {
      ui.date = dataset.id;
      app.commit(() => L.setWaltzNote(app.getState(), dataset.id, value.trim()), () => {});
    },
  };

  return { screen, actions, submits, inputs, renderUndo, resetUndo, showDefaultLesson };
}
