import { describe, expect, it, vi } from 'vitest';
import { fetchMonthOwnerWithdrawals, type OwnerProfitDb } from './ownerProfit';

type Call = [string, unknown[]];

/**
 * The Telegram report's read of the month's owner withdrawals, moved out of
 * `sendDailyFinanceReport.ts` unchanged (slice 5b): the same table, columns,
 * club and month filters, id order and paging as `getMonthWithdrawalRows`
 * sent on 13 December 2026 (HEAD 64e4a2d), and the `{ data, error }` result
 * as it came.
 */
function fakeDb(pages: { data: unknown[] | null; error: unknown }[]) {
  const calls: Call[] = [];
  const from = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'order']) {
      chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
    }
    chain.range = (...args: unknown[]) => {
      calls.push(['range', args]);
      return Promise.resolve(pages.shift() ?? { data: [], error: null });
    };
    return chain;
  });
  return { db: { from } as unknown as OwnerProfitDb, from, calls };
}

describe('fetchMonthOwnerWithdrawals', () => {
  it("reads the club's withdrawals of the month in id order with the report's columns", async () => {
    const rows = [
      { id: 'w-1', period_month: '2026-11-01', source: 'game_club', amount: 1_000_000 },
      { id: 'w-2', period_month: '2026-11-01', source: 'reserve', amount: '250000' },
    ];
    const { db, from, calls } = fakeDb([{ data: rows, error: null }]);
    await expect(fetchMonthOwnerWithdrawals(db, 'club-1', '2026-11-01')).resolves.toEqual({ data: rows, error: null });
    expect(from).toHaveBeenCalledWith('owner_withdrawals');
    expect(calls).toEqual([
      ['select', ['id,period_month,source,amount']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['period_month', '2026-11-01']],
      ['order', ['id', { ascending: true }]],
      ['range', [0, 999]],
    ]);
  });

  it('reads past the 1,000-row cap page by page', async () => {
    const page = Array.from({ length: 1_000 }, (_, i) => ({ id: `w-${i}`, period_month: '2026-11-01', source: 'bar', amount: 1 }));
    const { db, from } = fakeDb([{ data: page, error: null }, { data: [page[0]], error: null }]);
    const result = await fetchMonthOwnerWithdrawals(db, 'club-1', '2026-11-01');
    expect(result.data).toHaveLength(1_001);
    expect(from).toHaveBeenCalledTimes(2);
  });

  it('gives the database error back instead of throwing', async () => {
    const failure = { code: '42501', message: 'permission denied' };
    const { db } = fakeDb([{ data: null, error: failure }]);
    await expect(fetchMonthOwnerWithdrawals(db, 'club-1', '2026-11-01')).resolves.toEqual({ data: null, error: failure });
  });
});
