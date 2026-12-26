import { describe, expect, it } from 'vitest';
import {
  afterClearing,
  checkRecount,
  COUNT_MAX_AGE_MS,
  fillChoice,
  isOldCount,
  onlinePartInEntry,
  onlinePartInTerminal,
  usableCount,
  type CountInUse,
  type FillChoice,
  type OnlinePart,
  type OnlinePartInForm,
  type RecordedCount,
} from './onlinePaymentsCount';

const count: CountInUse = {
  status: 'counted', id: 'count-1', total: 616_000, services: [], countedFrom: '2026-12-25T01:00:00Z', countedUntil: '2026-12-25T18:40:00Z', inEntry: 'none', flags: 0, unapproved: [],
  clubId: 'club', date: '2026-12-25', receivedAt: 1_000,
};

describe('what the saved entry holds of the online payments', () => {
  const recorded = (over: Partial<RecordedCount> = {}): RecordedCount => ({ id: 'a', total: 300_000.4, countedAt: '2026-12-25T10:00:00Z', saved: false, ...over });
  const entry = (countId: string | null, savedAt = '2026-12-25T12:00:00Z', terminal = 400_000) => ({ terminal, countId, savedAt });

  it.each<[string, Parameters<typeof onlinePartInEntry>[0], RecordedCount[], OnlinePart]>([
    ['no entry', null, [recorded()], 'none'],
    ['never counted', entry(null), [], 'none'],
    ['the count it names', entry('b'), [recorded(), recorded({ id: 'b', total: 384_000, saved: true })], 384_000],
    ['saved below the count it names', entry('b', undefined, 383_999), [recorded({ id: 'b', total: 384_000, saved: true })], 'unknown'],
    ['a named count that is gone, as after a move to another date', entry('b'), [], 'unknown'],
    ['changed by hand after its count', entry(null), [recorded({ saved: true })], 'unknown'],
    ['saved without a count after a look at one', entry(null), [recorded()], 'unknown'],
    ['counted only after the save, and not used', entry(null, '2026-12-25T09:00:00Z'), [recorded()], 'none'],
  ])('%s', (_, saved, counts, part) => {
    expect(onlinePartInEntry(saved, counts)).toBe(part);
  });
});

describe('filling Terminal from a count', () => {
  /** What the dialog offers, or the amount that is filled without one. */
  const offer = (terminal: number, inForm: OnlinePartInForm, inEntry: OnlinePart, total: number) => fillChoice(terminal, onlinePartInTerminal(terminal, inForm, inEntry), total);
  const ask = (replace: number, add: number | null): FillChoice => ({ kind: 'ask', replace, add });
  const fill = (amount: number): FillChoice => ({ kind: 'fill', amount });

  it.each<[string, number, OnlinePartInForm, OnlinePart, number, FillChoice]>([
    ['an empty field', 0, null, 'none', 616_000, fill(616_000)],
    ['an empty field after anything', 0, 'unknown', 'unknown', 616_000, fill(616_000)],
    ['typed, never counted', 34_000, null, 'none', 616_000, ask(616_000, 650_000)],
    ['typed anew, never counted', 34_000, 'cleared', 'none', 616_000, ask(616_000, 650_000)],
    ['the amount is the total', 616_000, null, 'none', 616_000, fill(616_000)],
    ['the amount is the total, whatever it was', 616_000, 'unknown', 'unknown', 616_000, fill(616_000)],
    ['exactly what the count filled', 500_000, 500_000, 'none', 616_000, fill(616_000)],
    ['34 000 typed on top of the count in the form', 650_000, 616_000, 'none', 700_000, ask(700_000, 734_000)],
    ['the same, saved and opened again', 650_000, null, 616_000, 700_000, ask(700_000, 734_000)],
    ['the typed part happens to make the new total', 700_000, 616_000, 'none', 700_000, ask(700_000, 784_000)],
    ['the same total again', 650_000, null, 616_000, 616_000, fill(650_000)],
    ['the form knows better than the entry', 750_000, 700_000, 616_000, 716_000, ask(716_000, 766_000)],
    ['below its count in the form', 566_000, 616_000, 'none', 616_000, ask(616_000, null)],
    ['saved below its count', 250_000, null, 'unknown', 384_000, ask(384_000, null)],
    ['typed below the count of the entry', 250_000, null, 300_000, 384_000, ask(384_000, null)],
    ['cleared and typed anew after a count in the form', 650_000, 'unknown', 'none', 700_000, ask(700_000, null)],
    ['cleared and typed anew over a counted entry', 650_000, 'cleared', 616_000, 700_000, ask(700_000, null)],
    ['changed by hand after its count', 734_000, null, 'unknown', 700_000, ask(700_000, null)],
    ['left from a refused count', 384_000, 'unknown', 300_000, 300_000, ask(300_000, null)],
  ])('%s', (_, terminal, inForm, inEntry, total, expected) => {
    expect(offer(terminal, inForm, inEntry, total)).toEqual(expected);
  });

  it('remembers that an emptied field held a count', () => {
    expect([null, 'cleared', 616_000, 'unknown'].map((part) => afterClearing(part as OnlinePartInForm))).toEqual(['cleared', 'cleared', 'unknown', 'unknown']);
  });

  /**
   * Random days at the form: count, type, clear, save, reload, a refused or a
   * failed count, a delete. `truth` is what the amount really holds, kept apart
   * from the code under test: the counted money and what was typed on top; null
   * once a person replaced counted money with a figure of their own: the field
   * was emptied, or saved below that money. (Before a save only the amount at
   * the tap matters: while it is typed, it is below for a moment.) The form
   * and the database are followed as the page, its hook and migration 239 do it.
   */
  it('never offers a sum with the online money twice or without what was typed, whatever happened before', () => {
    let seed = 20_261_225;
    // mulberry32: the same days every run.
    const random = (below: number) => {
      seed = (seed + 0x6d2b79f5) | 0;
      let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
      return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * below);
    };
    type Truth = { online: number; rest: number } | null;
    const seen = { add: 0, exchanged: 0, noAdd: 0, filled: 0 };

    for (let day = 0; day < 12_000; day += 1) {
      let clock = Date.parse('2026-12-25T05:00:00Z');
      let online = random(4) * 100_000;
      let ids = 0;
      let counts: RecordedCount[] = [];
      let entry: { terminal: number; countId: string | null; savedAt: string; truth: Truth } | null = null;
      let terminal = 0;
      let truth: Truth = { online: 0, rest: 0 };
      let inForm: OnlinePartInForm = null;
      let held: CountInUse | null = null;
      let refused = false;
      const steps: string[] = [];

      const load = () => {
        terminal = entry?.terminal ?? 0;
        truth = entry ? entry.truth : { online: 0, rest: 0 };
        inForm = terminal === 0 ? 'cleared' : null;
        held = null;
        refused = false;
      };
      const type = (amount: number) => {
        if (amount === terminal) return;
        refused = false;
        if (amount === 0) {
          held = null;
          inForm = afterClearing(inForm);
          // Counted money is gone; a figure typed next may be meant to have it.
          truth = truth && truth.online === 0 ? { online: 0, rest: 0 } : null;
        } else if (truth) truth = { online: truth.online, rest: amount - truth.online };
        terminal = amount;
      };
      const known = () => (truth && truth.rest >= 0 ? truth : null);
      const accept = (count: CountInUse, amount: number, rest: number) => {
        held = count;
        refused = false;
        inForm = count.total;
        terminal = amount;
        truth = { online: count.total, rest };
      };
      const take = (): CountInUse | null => {
        if (online === 0) return null;
        const id = String(ids += 1);
        const inEntry = onlinePartInEntry(entry, counts);
        counts.push({ id, total: online, countedAt: new Date(clock += 1_000).toISOString(), saved: false });
        return { ...count, id, total: online, inEntry };
      };
      const tap = () => {
        const taken = take();
        if (!taken) return;
        const really = known();
        const choice = fillChoice(terminal, onlinePartInTerminal(terminal, inForm, taken.inEntry), taken.total);
        const context = `${steps.join(' ')} | ${terminal} + ${taken.total}`;
        if (choice.kind === 'fill') {
          seen.filled += 1;
          // The amount stays, or is all of the online money and what was typed.
          if (choice.amount !== terminal) expect(choice.amount, context).toBe((really?.rest ?? 0) + taken.total);
          return accept(taken, choice.amount, choice.amount - taken.total);
        }
        expect(choice.replace, context).toBe(taken.total);
        if (choice.add === null) seen.noAdd += 1;
        else {
          expect(really, context).not.toBeNull();
          expect(choice.add, context).toBe(really!.rest + taken.total);
          seen.add += 1;
          if (really!.online > 0) seen.exchanged += 1;
        }
        // A count in use under an amount that still holds it is always known.
        if (held && terminal >= held.total) expect(choice.add, context).not.toBeNull();
        const answer = random(3);
        if (answer === 0) accept(taken, choice.replace, 0);
        else if (answer === 1 && choice.add !== null) accept(taken, choice.add, choice.add - taken.total);
      };
      const store = (named: CountInUse | null) => {
        clock += 1_000;
        truth = known();
        if (named) counts = counts.filter(({ saved }) => !saved).map((item) => (item.id === named.id ? { ...item, saved: true } : item));
        // forget_payment_count: another amount without a count.
        const countId: string | null = named?.id ?? (entry && entry.terminal === terminal ? entry.countId : null);
        entry = { terminal, countId, savedAt: new Date(clock).toISOString(), truth };
        load();
      };
      const save = (old: boolean) => {
        if (refused) return;
        let named = terminal > 0 ? held : null;
        if (named && old) {
          const result = checkRecount(terminal, named, random(4) === 0 ? null : take(), 0);
          if (result.kind === 'failed') return;
          if (result.kind === 'changed') {
            expect(result.amount, steps.join(' ')).toBe((known()?.rest ?? NaN) + result.count.total);
            if (random(2) === 0) return;
            accept(result.count, result.amount, result.amount - result.count.total);
            named = result.count;
          }
          if (result.kind === 'typed_over') named = null;
          if (result.kind === 'ready') named = result.count;
        }
        if (named && random(4) === 0) {
          // Refused by the database.
          held = null;
          inForm = 'unknown';
          refused = true;
          return;
        }
        store(named);
      };

      load();
      for (let step = 0; step < 14; step += 1) {
        const action = ['tap', 'tap', 'tap', 'type', 'type', 'more', 'clear', 'save', 'save', 'old save', 'reload', 'pay', 'pay', 'delete'][random(14)];
        steps.push(`${action}(${terminal})`);
        if (action === 'tap') tap();
        else if (action === 'type') type(random(12) * 50_000);
        else if (action === 'more') type(terminal + 34_000);
        else if (action === 'clear') type(0);
        else if (action === 'save') save(false);
        else if (action === 'old save') save(true);
        else if (action === 'reload') load();
        else if (action === 'pay') online += (1 + random(4)) * 21_000;
        else if (entry) { entry = null; counts = counts.filter(({ saved }) => !saved); load(); }
      }
    }
    // Every kind of answer was really met.
    for (const [kind, times] of Object.entries(seen)) expect(times, kind).toBeGreaterThan(500);
  });
});

describe('a count in the form', () => {
  it('is used only for its own club and date, and with an amount in Terminal', () => {
    expect(usableCount(count, 'club', '2026-12-25', 1)).toBe(count);
    expect(usableCount(count, 'other', '2026-12-25', 1)).toBeNull();
    expect(usableCount(count, 'club', '2026-12-24', 1)).toBeNull();
    expect(usableCount(count, 'club', '2026-12-25', 0)).toBeNull();
    expect(usableCount(null, 'club', '2026-12-25', 1)).toBeNull();
  });

  it('is taken again at Save when it is older than fifteen minutes', () => {
    expect(isOldCount(count, 1_000 + COUNT_MAX_AGE_MS)).toBe(false);
    expect(isOldCount(count, 1_001 + COUNT_MAX_AGE_MS)).toBe(true);
  });

  it('counted again at Save, goes on with the same total and asks about another one', () => {
    const again = { ...count, id: 'count-2' };
    expect(checkRecount(650_000, count, again, 9)).toEqual({ kind: 'ready', count: again });
    const more = { ...again, total: 700_000 };
    expect(checkRecount(650_000, count, more, 9)).toEqual({ kind: 'changed', count: more, amount: 734_000 });
  });

  it('stays in use when it cannot be counted again, and the next Save goes on with it', () => {
    const now = 1_001 + COUNT_MAX_AGE_MS;
    const kept = { ...count, receivedAt: now };
    expect(checkRecount(650_000, count, null, now)).toEqual({ kind: 'failed', refused: { status: 'failed' }, count: kept });
    expect(checkRecount(650_000, count, null, now, { status: 'signed_out' })).toMatchObject({ kind: 'failed', refused: { status: 'signed_out' } });
    expect(isOldCount(kept, now + 60_000)).toBe(false);
  });

  it('counted again at Save, never works on an amount that was typed over', () => {
    const more = { ...count, id: 'count-2', total: 700_000 };
    expect(checkRecount(615_999, count, more, 9)).toEqual({ kind: 'typed_over' });
    expect(checkRecount(616_000, count, more, 9)).toMatchObject({ kind: 'changed', amount: 700_000 });
  });
});
