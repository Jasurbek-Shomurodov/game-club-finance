import { describe, expect, it } from 'vitest';
import { serverTodayIso } from '../utils';
import { AFTERWARDS, countProblems, edgesAfter, paymentDayProblems, paymentDaySteps, START_HOUR } from './__tests__/paymentDaySteps';
import { arePaymentsKnown, fixedQrRanges, isSilenceSuspicious, paymentCalendar, qrDay, shiftPaymentDate, type FirstSave, type SavedDay, type SavedPaymentCount } from './paymentDays';

/** A moment by the clubs' clock. */
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`);
const count = (date: string, from: Date, until: Date): SavedPaymentCount => ({ date, counted_from: from.toISOString(), counted_until: until.toISOString() });
const save = (date: string, when: Date): FirstSave => ({ date, created_at: when.toISOString() });
const day = (date: string) => ({ from: date, to: date });
/** The days as they are at `now`; without it, long after them. */
const calendar = ({ counts = [], saves = [] }: { counts?: SavedPaymentCount[]; saves?: FirstSave[] } = {}, now = AFTERWARDS) => paymentCalendar(START_HOUR, { counts, saves }, now);
const [D24, D25, D26, D27] = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'];
const EVENING = at(D25, '23:40');
const CUTOFF = at(D26, '06:00');
const closeOf = (date: string, state?: Parameters<typeof calendar>[0]) => { const { at: moment, kind } = calendar(state).close(date); return [kind, moment]; };

describe('where a day\'s online payments end', () => {
  it('is its saved count, else its first save, else the start hour of the next day', () => {
    const counted = [count(D25, at(D25, '06:00'), EVENING)];
    expect(closeOf(D25, { counts: counted, saves: [save(D25, at(D25, '20:00'))] })).toEqual(['closed', EVENING]);
    expect(closeOf(D25, { saves: [save(D25, EVENING)] })).toEqual(['closed', EVENING]);
    expect(closeOf(D25)).toEqual(['open', CUTOFF]);
    // A month and a year end like any day.
    expect(paymentCalendar(0, { counts: [], saves: [] }, AFTERWARDS).close('2026-12-31').at.toISOString()).toBe('2026-12-31T19:00:00.000Z');
  });

  it('may be the next morning, and the next day starts there', () => {
    const closed = { saves: [save(D25, at(D26, '09:00')), save(D26, at(D26, '23:00'))] };
    expect(closeOf(D25, closed)).toEqual(['closed', at(D26, '09:00')]);
    expect(calendar(closed).range(day(D26))).toEqual({ start: at(D26, '09:00'), end: at(D26, '23:00') });
    expect([at(D26, '08:59'), at(D26, '09:00'), at(D26, '23:00')].map(calendar(closed).dateOf)).toEqual([D25, D26, D27]);
    expect(closeOf(D25, { counts: [count(D25, at(D25, '06:00'), at(D26, '09:00'))], saves: [save(D25, at(D26, '09:01'))] })).toEqual(['closed', at(D26, '09:00')]);
  });

  it('is the cutoff, and says so, for a day entered afterwards or before it began', () => {
    for (const [moment, end] of [[at(D26, '18:00'), at(D26, '18:00')], [new Date(at(D26, '18:00').getTime() + 1), CUTOFF], [at(D25, '06:00'), CUTOFF], [at('2026-12-29', '12:00'), CUTOFF]]) {
      expect(closeOf(D25, { saves: [save(D25, moment)] })).toEqual([end === CUTOFF ? 'later' : 'closed', end]);
    }
    for (const created_at of [null, 'broken']) expect(closeOf(D25, { saves: [{ date: D25, created_at }] })).toEqual(['later', CUTOFF]);
    expect(closeOf(D25, { counts: [count(D25, at(D24, '06:00'), at(D25, '06:00'))] })).toEqual(['open', CUTOFF]);
  });

  it('stays where the day was closed when the next one is entered minutes later, and is the cutoff when that one was there first', () => {
    const together = { saves: [save(D25, at(D26, '12:00')), save(D26, at(D26, '12:05'))] };
    expect(closeOf(D25, together)).toEqual(['closed', at(D26, '12:00')]);
    expect(closeOf(D26, together)).toEqual(['later', at(D27, '06:00')]);
    for (const time of ['12:00', '12:05', '17:00']) {
      const after = { saves: [save(D26, at(D26, '12:00')), save(D25, at(D26, time))] };
      expect(closeOf(D25, after), time).toEqual(['later', CUTOFF]);
      expect(closeOf(D26, after), time).toEqual(['later', at(D27, '06:00')]);
    }
    const apart = { saves: [save(D25, at(D26, '12:00')), save(D26, at(D26, '13:00'))] };
    expect([closeOf(D25, apart)[1], closeOf(D26, apart)[1]]).toEqual([at(D26, '12:00'), at(D26, '13:00')]);
    // Next to a saved count it is the save that gives way.
    const counted = { counts: [count(D25, at(D25, '06:00'), at(D26, '12:00'))], saves: [save(D25, at(D26, '12:00')), save(D26, at(D26, '12:30'))] };
    expect([closeOf(D25, counted), closeOf(D26, counted)]).toEqual([['closed', at(D26, '12:00')], ['later', at(D27, '06:00')]]);
  });

  it('is where the next day\'s saved count began, whatever happened to the day since', () => {
    const next = count(D26, EVENING, at(D26, '23:00'));
    const own = count(D25, at(D25, '06:00'), EVENING);
    for (const state of [{ counts: [own, next] }, { counts: [next] }, { counts: [next], saves: [save(D25, at(D26, '10:00'))] }]) {
      expect(closeOf(D25, state)[1]).toEqual(EVENING);
      expect(calendar(state).range(day(D26))).toEqual({ start: EVENING, end: at(D26, '23:00') });
      expect(calendar(state).dateOf(at(D26, '01:00'))).toBe(D26);
    }
    // The 27th does not reach past the 26th, which nobody counted.
    expect(closeOf(D25, { counts: [count(D27, at(D27, '06:00'), at(D27, '23:00'))] })).toEqual(['open', CUTOFF]);
    // The start hour was changed since: not inside the day any more.
    expect(closeOf(D25, { counts: [count(D26, at(D25, '05:00'), at(D26, '23:00'))] })).toEqual(['open', CUTOFF]);
  });

  it('starts a month where the last day of the month before it was closed', () => {
    const closed = calendar({ saves: [save('2026-11-30', at('2026-12-01', '01:30'))] });
    expect(closed.range({ from: '2026-12-01', to: '2026-12-31' })).toEqual({ start: at('2026-12-01', '01:30'), end: at('2027-01-01', '06:00') });
  });
});

describe('the club\'s current day', () => {
  const current = (now: Date, state?: Parameters<typeof calendar>[0]) => { const { date, since } = calendar(state, now).current(); return [date, since.at, since.kind]; };
  const later = (moment: Date, ms: number) => new Date(moment.getTime() + ms);
  const [D28, NIGHT] = ['2026-12-28', at(D27, '06:00')];

  it.each<[string, Date]>([['before midnight', at(D26, '23:30')], ['between midnight and the start hour', at(D27, '01:30')]])('changes the moment the day is closed, %s', (_name, closed) => {
    for (const state of [{ saves: [save(D26, closed)] }, { counts: [count(D26, CUTOFF, closed)], saves: [save(D26, later(closed, 60_000))] }]) {
      expect(current(later(closed, -1), state)).toEqual([D26, CUTOFF, 'open']);
      // A payment of that very moment is the next day's.
      for (const now of [closed, later(closed, 60_000), at(D27, '05:59'), NIGHT, at(D27, '20:00')]) expect(current(now, state), now.toISOString()).toEqual([D27, closed, 'closed']);
      // Nobody closed the 27th: it goes on until it is closed, or for twelve hours.
      for (const now of [at(D28, '06:00'), at(D28, '18:00')]) expect(current(now, state)).toEqual([D27, closed, 'closed']);
      expect(current(later(at(D28, '18:00'), 1), state)).toEqual([D28, at(D28, '06:00'), 'open']);
    }
  });

  it('stays the day that is not closed, for twelve hours after its cutoff', () => {
    for (const now of [later(NIGHT, -1), NIGHT, at(D27, '08:00'), at(D27, '09:00'), at(D27, '18:00')]) {
      expect(current(now), now.toISOString()).toEqual([D26, CUTOFF, 'open']);
      expect(calendar({}, now).waiting).toBe(now < NIGHT ? null : D26);
    }
    // It has everything up to now, and the next day nothing yet.
    const nine = calendar({}, at(D27, '09:00'));
    expect(nine.close(D26)).toEqual({ at: at(D27, '09:00'), kind: 'waiting' });
    expect(nine.range(day(D27))).toEqual({ start: at(D27, '09:00'), end: at(D28, '06:00') });
    expect([at(D27, '05:59'), at(D27, '08:59')].map(nine.dateOf)).toEqual([D26, D26]);
    // Then nobody closed it.
    const tooLate = later(at(D27, '18:00'), 1);
    expect(current(tooLate)).toEqual([D27, NIGHT, 'open']);
    expect(calendar({}, tooLate).close(D26)).toEqual({ at: NIGHT, kind: 'open' });
    expect(calendar({}, tooLate).dateOf(at(D27, '08:59'))).toBe(D27);
  });

  it('closed at 08:00 ends there, and at its cutoff once the next day has an entry', () => {
    const morning = at(D27, '08:00');
    for (const now of [morning, at(D27, '09:00')]) expect(current(now, { saves: [save(D26, morning)] })).toEqual([D27, morning, 'closed']);
    expect(current(at(D27, '09:00'), { saves: [save(D27, morning)] })).toEqual([D28, morning, 'closed']);
    expect(calendar({ saves: [save(D27, morning)] }, at(D27, '09:00')).close(D26)).toEqual({ at: NIGHT, kind: 'open' });
    // An entry that tells no moment ends it at the cutoff too, and so does one made more than twelve hours after it.
    expect(current(at(D27, '09:00'), { saves: [{ date: D26, created_at: null }] })).toEqual([D27, NIGHT, 'later']);
    expect(current(at(D27, '18:05'), { saves: [save(D26, at(D27, '18:01'))] })).toEqual([D27, NIGHT, 'later']);
  });

  it('never waits for a group without a club', () => {
    const nobody = paymentCalendar(START_HOUR, null, at(D27, '09:00'));
    expect([nobody.waiting, nobody.current(), nobody.close(D26)]).toEqual([null, { date: D27, since: { at: NIGHT, kind: 'open' } }, { at: NIGHT, kind: 'open' }]);
  });

  it('goes back when the entry is deleted, and on from the new closing when it is saved again', () => {
    const [first, now, again] = [at(D26, '23:30'), at(D27, '00:10'), at(D27, '00:20')];
    expect(current(now, { saves: [save(D26, first)] })[0]).toBe(D27);
    expect(current(now)).toEqual([D26, CUTOFF, 'open']);
    expect(current(at(D27, '00:30'), { saves: [save(D26, again)] })).toEqual([D27, again, 'closed']);
  });

  it('goes over the end of a month and of a year', () => {
    expect(current(at('2026-11-30', '23:30'), { saves: [save('2026-11-30', at('2026-11-30', '23:00'))] })[0]).toBe('2026-12-01');
    expect(current(at('2026-12-31', '23:30'), { saves: [save('2026-12-31', at('2026-12-31', '23:00'))] })[0]).toBe('2027-01-01');
  });

  it('is never more than one date ahead, whatever has an entry', () => {
    const noon = at(D26, '12:00');
    const saves = [save(D26, noon), save(D27, noon), save(D28, noon)];
    expect(current(at(D26, '13:00'), { saves })).toEqual([D27, noon, 'closed']);
  });
});

describe('what a new count covers', () => {
  const newCount = (date: string, now: Date, state?: Parameters<typeof calendar>[0]) => { const range = calendar(state, now).newCount(date); return range && ('why' in range ? range : [range.start, range.end]); };
  const START = at(D25, '06:00');

  it('is from the close of the day before up to now, also the next morning', () => {
    for (const now of [EVENING, at(D26, '09:00'), at(D26, '18:00')]) expect(newCount(D25, now)).toEqual([START, now]);
    expect(newCount(D25, EVENING, { saves: [save(D24, at(D25, '09:00'))] })).toEqual([at(D25, '09:00'), EVENING]);
    // An earlier save or count of the day does not limit it while the day runs.
    expect(newCount(D25, at(D26, '01:00'), { counts: [count(D25, START, EVENING)], saves: [save(D25, EVENING)] })).toEqual([START, at(D26, '01:00')]);
  });

  it('is up to the cutoff when it is too late to be a close', () => {
    expect(newCount(D25, new Date(at(D26, '18:00').getTime() + 1))).toEqual([START, CUTOFF]);
    // The next day is closed already.
    expect(newCount(D25, at(D26, '14:00'), { saves: [save(D26, at(D26, '13:00'))] })).toEqual([START, CUTOFF]);
  });

  it('is up to the close of a day that is over and has its entry', () => {
    const now = at(D26, '10:00');
    expect(newCount(D25, now, { saves: [save(D25, EVENING)] })).toEqual([START, EVENING]);
    expect(newCount(D25, now, { saves: [save(D25, at(D26, '09:00'))] })).toEqual([START, at(D26, '09:00')]);
    expect(newCount(D25, now, { counts: [count(D25, START, EVENING)], saves: [save(D25, at(D25, '20:00'))] })).toEqual([START, EVENING]);
    expect(newCount(D25, at('2026-12-29', '10:00'), { saves: [save(D25, at('2026-12-28', '10:00'))] })).toEqual([START, CUTOFF]);
  });

  it('never takes what the next day\'s saved count has', () => {
    const next = count(D26, EVENING, at(D26, '23:00'));
    for (const saves of [[], [save(D25, at(D26, '09:00'))]]) expect(newCount(D25, at(D27, '10:00'), { counts: [next], saves })).toEqual([START, EVENING]);
  });

  it('begins where the app shows the day to begin, before and after the day is saved with it', () => {
    // The 25th was closed at 09:00 and the 26th entered at 09:30, by hand.
    const closed = save(D25, at(D26, '09:00'));
    const now = at(D26, '09:30');
    for (const saves of [[closed], [closed, save(D26, now)]]) {
      expect(newCount(D26, now, { saves })).toEqual([at(D26, '09:00'), now]);
      expect(calendar({ saves }, now).range(day(D26)).start).toEqual(at(D26, '09:00'));
    }
  });

  it('waits for the day before while that can still be closed', () => {
    const open = { dayBefore: D25, why: 'open' };
    for (const time of ['06:00', '09:00', '18:00']) expect(newCount(D26, at(D26, time)), time).toEqual(open);
    expect(newCount(D26, new Date(at(D26, '18:00').getTime() + 1))).toEqual([CUTOFF, new Date(at(D26, '18:00').getTime() + 1)]);
    // The day has an entry, by hand; the entry is deleted.
    expect(newCount(D26, at(D26, '10:00'), { saves: [save(D26, at(D26, '09:00'))] })).toEqual([CUTOFF, at(D26, '10:00')]);
    expect(newCount(D26, at(D26, '10:00'))).toEqual(open);
  });

  it('waits for a count of the day before when that was entered after it: only that tells where it ends', () => {
    const [counted, now] = [at(D26, '12:30'), at(D26, '13:00')];
    const saves = [save(D26, at(D26, '10:00')), save(D25, at(D26, '12:00'))];
    expect(newCount(D26, now, { saves })).toEqual({ dayBefore: D25, why: 'unclear' });
    expect(newCount(D25, counted, { saves })).toEqual([START, CUTOFF]);
    expect(newCount(D26, now, { saves, counts: [count(D25, START, CUTOFF)] })).toEqual([CUTOFF, now]);
  });

  it('is nothing for a day that has not started', () => {
    expect(newCount(D26, CUTOFF, { saves: [save(D25, EVENING)] })).toBeNull();
    expect(newCount(D27, CUTOFF)).toBeNull();
  });
});

it('puts every payment in exactly one day through any week, and keeps what a saved count has', () => {
  const seen = { morning: 0, later: 0, open: 0, limited: 0, ahead: 0, behind: 0, blocked: 0 };
  for (let seed = 1; seed <= 60; seed += 1) {
    const counts = new Map<string, SavedPaymentCount>();
    const saves = new Map<string, FirstSave>();
    const trail: string[] = [];
    for (const step of paymentDaySteps(seed)) {
      const { date } = step;
      const state = () => ({ counts: [...counts.values()], saves: [...saves.values()] });
      trail.push(`${step.kind} ${date} ${step.at.toISOString()}`);
      if (step.kind === 'delete') { saves.delete(date); counts.delete(date); }
      else if (step.kind === 'move') {
        const [entry, to] = [saves.get(date), shiftPaymentDate(date, -1)];
        if (entry && !saves.has(to)) { saves.delete(date); counts.delete(date); saves.set(to, { ...entry, date: to }); }
      } else {
        if (step.kind !== 'save') {
          const range = paymentCalendar(START_HOUR, state(), step.at).newCount(date)!;
          if ('why' in range) { seen.blocked += 1; continue; }
          if (range.end <= range.start) expect(range, trail.join('\n')).toBeNull();
          if (counts.has(shiftPaymentDate(date, 1))) seen.limited += 1;
          counts.set(date, count(date, range.start, range.end));
        }
        if (!saves.has(date)) saves.set(date, save(date, step.at));
      }
      // Now, and at the moments around it when a day can begin or stop waiting.
      const yesterday = shiftPaymentDate(serverTodayIso(step.at, START_HOUR), -1);
      const problems = [step.at, ...edgesAfter(yesterday).filter((now) => now >= step.at)].flatMap((now) => [...paymentDayProblems(state(), now), ...countProblems(state(), now)]);
      if (problems.length > 0) expect(problems, trail.join('\n')).toEqual([]);
      const live = paymentCalendar(START_HOUR, state(), step.at);
      // Today is the business date or one beside it, has this moment, and begins where the day before it ended.
      const businessDate = serverTodayIso(step.at, START_HOUR);
      const { date: today, since } = live.current();
      expect([yesterday, businessDate, shiftPaymentDate(businessDate, 1)], trail.join('\n')).toContain(today);
      expect(since.at <= step.at && step.at <= live.close(today).at, trail.join('\n')).toBe(true);
      expect(since.at).toEqual(live.range({ from: today, to: today }).start);
      if (today > businessDate) seen.ahead += 1;
      if (today < businessDate) seen.behind += 1;
      const shown = paymentCalendar(START_HOUR, state(), AFTERWARDS);
      const { at: end, kind } = shown.close(date);
      if (kind === 'open' || kind === 'later') seen[kind] += 1;
      else if (end > at(shiftPaymentDate(date, 1), '06:00')) seen.morning += 1;
    }
  }
  for (const [kind, times] of Object.entries(seen)) expect(times, kind).toBeGreaterThan(15);
}, 20_000);

/** A day whose QR amount was counted over this time (243). */
const counted = (date: string, from: Date, until: Date, services: SavedDay['qr_services'] = []): SavedDay => ({
  ...save(date, until), qr_kind: 'auto', qr_income: 0, qr_counted_from: from.toISOString(), qr_counted_until: until.toISOString(), qr_services: services,
});

describe('a day whose QR amount is fixed', () => {
  it('has exactly the time that was counted, whatever its save and the day before it say', () => {
    const saves = [save(D24, at(D25, '03:00')), counted(D25, at(D25, '02:00'), at(D25, '23:40'))];
    expect(fixedQrRanges(saves)).toEqual([count(D25, at(D25, '02:00'), at(D25, '23:40'))]);
    expect(calendar({ saves }).range(day(D25))).toEqual({ start: at(D25, '02:00'), end: at(D25, '23:40') });
    expect(calendar({ saves }).range(day(D24)).end).toEqual(at(D25, '02:00'));
    expect(calendar({ saves }).range(day(D26)).start).toEqual(at(D25, '23:40'));
  });

  it('is none while it is typed, not counted yet, or before the field', () => {
    expect(fixedQrRanges([save(D24, EVENING), { ...save(D25, EVENING), qr_kind: 'auto', qr_income: null }, { ...save(D26, EVENING), qr_kind: 'manual', qr_income: 5 }])).toEqual([]);
  });
});

describe('what a first save puts into the QR amount', () => {
  const range = (date: string, now: Date, saves: SavedDay[] = [], counts: SavedPaymentCount[] = []) => {
    const { start, end } = calendar({ saves, counts }, now).saveRange(date);
    return [start, end];
  };

  it('is from the close of the day before up to the save, also the next morning', () => {
    const before = save(D24, at(D24, '23:00'));
    expect(range(D25, EVENING, [before])).toEqual([at(D24, '23:00'), EVENING]);
    expect(range(D25, at(D26, '03:00'), [before])).toEqual([at(D24, '23:00'), at(D26, '03:00')]);
  });

  it('is up to the cutoff when it is too late to be the close, or when the next day is saved already', () => {
    const before = save(D24, at(D24, '23:00'));
    expect(range(D25, at(D26, '18:01'), [before])).toEqual([at(D24, '23:00'), CUTOFF]);
    expect(range(D25, at(D26, '12:00'), [before, save(D26, at(D26, '11:00'))])).toEqual([at(D24, '23:00'), CUTOFF]);
  });

  it('never waits for the day before: it begins at the start hour, and that day then ends there', () => {
    const first = range(D25, EVENING);
    expect(first).toEqual([at(D25, '06:00'), EVENING]);
    expect(range(D24, at(D26, '00:10'), [counted(D25, first[0], first[1])])).toEqual([at(D24, '06:00'), at(D25, '06:00')]);
  });

  it('takes nothing another day has: a saved count, a QR amount on either side', () => {
    expect(range(D25, EVENING, [], [count(D24, at(D24, '06:00'), at(D25, '09:00'))])).toEqual([at(D25, '09:00'), EVENING]);
    expect(range(D25, AFTERWARDS, [counted(D24, at(D24, '06:00'), at(D25, '01:00')), counted(D26, at(D26, '02:00'), at(D26, '23:00'))])).toEqual([at(D25, '01:00'), at(D26, '02:00')]);
  });
});

describe('who fills the QR field of a day', () => {
  const now = { count: 4, total: 700.4 };
  const club = { entry: null, startsOn: D25, isCounted: true, now };
  const services = [{ name: 'Click', count: 2, total: 500 }, { name: 'Payme', count: 1, total: 100.4 }];

  it('is nobody before the start or without one; else the app with a group, a person without', () => {
    expect([qrDay(D24, club), qrDay(D25, { ...club, startsOn: null })]).toEqual([null, null]);
    expect(qrDay(D25, club)).toEqual({ kind: 'auto', late: null });
    expect(qrDay(D26, { ...club, isCounted: false })).toEqual({ kind: 'manual', late: null });
  });

  it('is the app only when every group was linked by the day\'s own start', () => {
    const dayStart = at(D25, '06:00');
    const by = (ms: number) => new Date(dayStart.getTime() + ms);
    expect(arePaymentsKnown([], dayStart)).toBe(false);
    expect([-1, 0, 1].map((ms) => arePaymentsKnown([by(ms)], dayStart))).toEqual([true, true, false]);
    // A second source linked later: the first one alone does not tell the day.
    expect(arePaymentsKnown([at(D24, '12:00'), at(D25, '15:00')], dayStart)).toBe(false);
    expect(arePaymentsKnown([at(D24, '12:00'), at(D25, '15:00')], at(D26, '06:00'))).toBe(true);
  });

  it('without any payment is suspicious after twelve hours, or once the day is over', () => {
    const counted = (ms: number) => ({ start: at(D25, '06:00'), end: new Date(at(D25, '18:00').getTime() + ms) });
    expect([counted(-1), counted(0), counted(3_600_000)].map((range) => isSilenceSuspicious(range, false))).toEqual([false, true, true]);
    // Closed at 03:00 of the next date, the day after it has less than that before its cutoff is reached.
    expect(isSilenceSuspicious({ start: at(D25, '19:00'), end: at(D26, '06:00') }, true)).toBe(true);
  });

  it('is what the saved entry says, whatever the club has now', () => {
    expect(qrDay(D25, { ...club, entry: save(D25, EVENING) })).toBeNull();
    expect(qrDay(D25, { ...club, entry: { ...save(D25, EVENING), qr_kind: 'manual', qr_income: 5 } })).toEqual({ kind: 'manual', late: null });
    expect(qrDay(D24, { ...club, startsOn: null, isCounted: false, entry: { ...save(D24, EVENING), qr_kind: 'auto', qr_income: null } })).toEqual({ kind: 'auto', late: null });
  });

  it('names the payments that came after the amount was fixed, and nothing when there are none or fewer', () => {
    const entry = counted(D25, at(D25, '06:00'), EVENING, services);
    expect(qrDay(D25, { ...club, entry })).toEqual({ kind: 'auto', late: { count: 1, total: 100 } });
    expect(qrDay(D25, { ...club, entry, now: { count: 3, total: 600.4 } })).toEqual({ kind: 'auto', late: null });
    expect(qrDay(D25, { ...club, entry, now: { count: 2, total: 500 } })).toEqual({ kind: 'auto', late: null });
  });
});
