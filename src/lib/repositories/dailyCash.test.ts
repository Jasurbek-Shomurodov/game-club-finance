import { describe, expect, it, vi } from 'vitest';
import { fetchDailyCashEntry, fetchDailyCashGlanceRows, fetchDayTerminal, fetchTerminalMissingDates, type DailyCashDb } from './dailyCash';

type Call = [string, unknown[]];

/**
 * The Daily Cash page's two reads, moved out of the page unchanged: the same
 * table, columns, club and date filters and order as `DailyCashPage.tsx` and
 * `DailyCashMonthGlance.tsx` sent on 13 December 2026 (HEAD 40fbf0f), and the
 * database error thrown as it came.
 */
function fakeDb(result: { data: unknown; error: unknown }) {
  const calls: Call[] = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'lte', 'order', 'range']) {
    chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
  }
  chain.maybeSingle = (...args: unknown[]) => { calls.push(['maybeSingle', args]); return Promise.resolve(result); };
  chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve(result).then(resolve, reject);
  const from = vi.fn(() => chain);
  return { db: { from } as unknown as DailyCashDb, from, calls };
}

const ENTRY = { id: 'cash-1', club_id: 'club-1', date: '2026-11-20', cash_income: 500_000, terminal_income: 0, card_income: 0, playstation_income: 0 };

describe('fetchDailyCashEntry', () => {
  it("reads the club's one entry for the date with the page's columns", async () => {
    const { db, from, calls } = fakeDb({ data: ENTRY, error: null });
    await expect(fetchDailyCashEntry(db, 'club-1', '2026-11-20')).resolves.toBe(ENTRY);
    expect(from).toHaveBeenCalledWith('daily_cash_entries');
    expect(calls).toEqual([
      ['select', ['id,club_id,date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,qr_counted_from,qr_counted_until,qr_services,terminal_kind,comment,created_by,created_at,updated_at']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['date', '2026-11-20']],
      ['maybeSingle', []],
    ]);
  });

  it('gives null for a day without an entry and throws the database error as it came', async () => {
    await expect(fetchDailyCashEntry(fakeDb({ data: null, error: null }).db, 'club-1', '2026-11-20')).resolves.toBeNull();
    const failure = { code: '42501', message: 'permission denied' };
    await expect(fetchDailyCashEntry(fakeDb({ data: null, error: failure }).db, 'club-1', '2026-11-20')).rejects.toBe(failure);
  });
});

describe('fetchDayTerminal', () => {
  it('reads the saved Terminal of the club\'s date and where it comes from, null without an entry', async () => {
    const { db, calls } = fakeDb({ data: { terminal_income: '900', terminal_kind: 'report' }, error: null });
    await expect(fetchDayTerminal(db, 'club-1', '2026-11-20')).resolves.toEqual({ terminal_kind: 'report', amount: 900 });
    expect(calls.slice(1, 3)).toEqual([['eq', ['club_id', 'club-1']], ['eq', ['date', '2026-11-20']]]);
    await expect(fetchDayTerminal(fakeDb({ data: null, error: null }).db, 'club-1', '2026-11-20')).resolves.toBeNull();
    await expect(fetchDayTerminal(fakeDb({ data: null, error: { code: 'x' } }).db, 'club-1', '2026-11-20')).rejects.toEqual({ code: 'x' });
  });
});

describe('fetchTerminalMissingDates', () => {
  it('reads the club\'s days without a terminal report between the two dates, and throws the database error as it came', async () => {
    const { db, from, calls } = fakeDb({ data: [{ date: '2026-12-02' }, { date: '2026-12-05' }], error: null });
    await expect(fetchTerminalMissingDates(db, 'club-1', '2026-12-01', '2026-12-31')).resolves.toEqual(['2026-12-02', '2026-12-05']);
    expect(from).toHaveBeenCalledWith('daily_cash_entries');
    expect(calls.slice(0, 6)).toEqual([
      ['select', ['date']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['terminal_kind', 'missing']],
      ['gte', ['date', '2026-12-01']],
      ['lte', ['date', '2026-12-31']],
      ['order', ['date', { ascending: true }]],
    ]);
    const failure = { code: '57014', message: 'timeout' };
    await expect(fetchTerminalMissingDates(fakeDb({ data: null, error: failure }).db, 'club-1', '2026-12-01', '2026-12-31')).rejects.toBe(failure);
  });
});

describe('fetchDailyCashGlanceRows', () => {
  it("reads the club's amounts between the two dates, oldest first", async () => {
    const rows = [{ date: '2026-10-01', cash_income: 1, terminal_income: 2, card_income: 3, playstation_income: null }];
    const { db, from, calls } = fakeDb({ data: rows, error: null });
    await expect(fetchDailyCashGlanceRows(db, 'club-1', '2026-10-01', '2026-11-30')).resolves.toBe(rows);
    expect(from).toHaveBeenCalledWith('daily_cash_entries');
    expect(calls).toEqual([
      ['select', ['date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,terminal_kind']],
      ['eq', ['club_id', 'club-1']],
      ['gte', ['date', '2026-10-01']],
      ['lte', ['date', '2026-11-30']],
      ['order', ['date', { ascending: true }]],
    ]);
  });

  it('reads no data as no rows and throws the database error as it came', async () => {
    await expect(fetchDailyCashGlanceRows(fakeDb({ data: null, error: null }).db, 'club-1', '2026-10-01', '2026-11-30')).resolves.toEqual([]);
    const failure = { code: '57014', message: 'timeout' };
    await expect(fetchDailyCashGlanceRows(fakeDb({ data: null, error: failure }).db, 'club-1', '2026-10-01', '2026-11-30')).rejects.toBe(failure);
  });
});
