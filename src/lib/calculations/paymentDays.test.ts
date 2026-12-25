import { describe, expect, it } from 'vitest';
import { paymentDayProblems, paymentDaySteps, START_HOUR } from './__tests__/paymentDaySteps';
import { paymentCalendar, shiftPaymentDate, type FirstSave, type SavedPaymentCount } from './paymentDays';

/** A moment by the clubs' clock. */
const at = (date: string, time: string) => new Date(`${date}T${time}:00+05:00`);
const count = (date: string, from: Date, until: Date): SavedPaymentCount => ({ date, counted_from: from.toISOString(), counted_until: until.toISOString() });
const save = (date: string, when: Date): FirstSave => ({ date, created_at: when.toISOString() });
const day = (date: string) => ({ from: date, to: date });
const calendar = ({ counts = [], saves = [] }: { counts?: SavedPaymentCount[]; saves?: FirstSave[] } = {}) => paymentCalendar(START_HOUR, { counts, saves });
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
    expect(paymentCalendar(0, { counts: [], saves: [] }).close('2026-12-31').at.toISOString()).toBe('2026-12-31T19:00:00.000Z');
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

  it('is the cutoff for both of two days that were entered together, in either order', () => {
    for (const [first, second] of [[D25, D26], [D26, D25]]) {
      const together = { saves: [save(first, at(D26, '12:00')), save(second, at(D26, '12:05'))] };
      expect(closeOf(D25, together)).toEqual(['later', CUTOFF]);
      expect(closeOf(D26, together)).toEqual(['later', at(D27, '06:00')]);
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

describe('what a new count covers', () => {
  const newCount = (date: string, now: Date, state?: Parameters<typeof calendar>[0]) => { const range = calendar(state).newCount(date, now); return range && [range.start, range.end]; };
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

  it('begins at the same moment before and after the day is saved with it', () => {
    // The 25th was closed at 09:00 and the 26th is counted at 09:30: its own save, half an hour away, changes nothing.
    const closed = save(D25, at(D26, '09:00'));
    const now = at(D26, '09:30');
    for (const saves of [[closed], [closed, save(D26, now)]]) expect(newCount(D26, now, { saves })?.[0]).toEqual(at(D26, '09:00'));
  });

  it('is nothing for a day that has not started', () => {
    expect(newCount(D26, CUTOFF)).toBeNull();
  });
});

it('puts every payment in exactly one day through any week, and keeps what a saved count has', () => {
  const seen = { morning: 0, later: 0, open: 0, limited: 0 };
  for (let seed = 1; seed <= 150; seed += 1) {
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
          const range = paymentCalendar(START_HOUR, state()).newCount(date, step.at)!;
          if (range.end <= range.start) expect(range, trail.join('\n')).toBeNull();
          if (counts.has(shiftPaymentDate(date, 1))) seen.limited += 1;
          counts.set(date, count(date, range.start, range.end));
        }
        if (!saves.has(date)) saves.set(date, save(date, step.at));
      }
      const problems = paymentDayProblems(state());
      if (problems.length > 0) expect(problems, trail.join('\n')).toEqual([]);
      const { at: end, kind } = paymentCalendar(START_HOUR, state()).close(date);
      if (kind !== 'closed') seen[kind] += 1;
      else if (end > at(shiftPaymentDate(date, 1), '06:00')) seen.morning += 1;
    }
  }
  for (const [kind, times] of Object.entries(seen)) expect(times, kind).toBeGreaterThan(50);
}, 20_000);
