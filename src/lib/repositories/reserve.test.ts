import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadOwnerProfit } from '@/lib/usecases/ownerProfit';
import { fetchReserveLedgers } from './reserve';

/**
 * The reserve repository. Its reads are `fetchOwnerReserve`'s as it stood on
 * 13 December 2026 (HEAD 88fa849, `src/lib/supabase/ownerMoney.ts`): these are
 * its tests, moved with it, plus the one failure rule every surface reads the
 * reserve by since decision D5 (14 December 2026): a failed read rejects.
 */

/** A chainable query that records its filters and resolves to `result`. */
function query(result: { data: unknown; error: unknown }) {
  const calls: Array<[string, unknown[]]> = [];
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'in', 'or', 'not', 'gte', 'lte', 'order', 'range']) {
    chain[method] = vi.fn((...args: unknown[]) => { calls.push([method, args]); return chain; });
  }
  chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return { chain, calls };
}

const empty = () => query({ data: [], error: null });

const snapshotPayload = {
  monthlyBalances: [
    { period_month: '2026-09-01', game_club_earned: 1_000, game_club_withdrawn: 400, bar_earned: 300, bar_withdrawn: 0 },
    { period_month: '2026-10-01', game_club_earned: 500, game_club_withdrawn: 0, bar_earned: 200, bar_withdrawn: 50 },
  ],
  withdrawalRows: [],
  paymentMethodBalancesByMonth: {},
};

/** `tables` answers each table's reads; any other table reads as empty. */
function client(tables: Record<string, ReturnType<typeof query>>, rpc: (name: string) => unknown) {
  return {
    from: vi.fn((table: string) => (tables[table] ?? empty()).chain),
    rpc: vi.fn(async (name: string) => rpc(name)),
  } as unknown as SupabaseClient;
}

/** A client whose two `expenses` reads answer apart: the reserve purchases (`.or`) and the dollar expenses (`payment_method = usd`). */
function expensesClient(purchases: { data: unknown; error: unknown }, dollars: { data: unknown; error: unknown }) {
  return {
    from: vi.fn((table: string) => {
      if (table !== 'expenses') return empty().chain;
      // Both reads chain the same way; which one it is shows only in its filters, so answer at `then`.
      const calls: Array<[string, unknown[]]> = [];
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'in', 'or', 'not', 'gte', 'lte', 'order', 'range']) {
        chain[method] = vi.fn((...args: unknown[]) => { calls.push([method, args]); return chain; });
      }
      chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
        calls.some(([method]) => method === 'or') ? purchases : dollars,
      ).then(resolve);
      return chain;
    }),
    rpc: vi.fn(async () => null),
  } as unknown as SupabaseClient;
}

const entry = { id: 'r1', club_id: 'club-1', kind: 'deposit', period_month: '2026-10-01', source: 'bar', payment_method: null, amount: '500', comment: null, collection_date: null, created_by: 'u1', created_at: '2026-10-05T10:00:00Z' };
const purchase = { id: 'e1', date: '2026-10-06', amount: '120', payment_source: 'bar', payment_method: 'cash', category: 'equipment', comment: null, created_at: '2026-10-06T10:00:00Z' };

describe('fetchReserveLedgers', () => {
  const read = fetchReserveLedgers;

  it('reads only the reserve ledgers, never the owner profit snapshot', async () => {
    const entries = query({ data: [entry], error: null });
    const expenses = query({ data: [purchase], error: null });
    const supabase = client({ owner_reserve_entries: entries, expenses }, () => ({ data: snapshotPayload, error: null }));

    const result = await read(supabase, 'club-1', '2026-10-25');

    expect(supabase.rpc).not.toHaveBeenCalled();
    const tables = (supabase.from as ReturnType<typeof vi.fn>).mock.calls.map(([table]) => table).sort();
    expect(tables).toEqual(['expenses', 'expenses', 'money_exchanges', 'owner_reserve_entries', 'owner_withdrawals']);
    expect(entries.calls).toContainEqual(['eq', ['club_id', 'club-1']]);
    expect(result.reserveSupported).toBe(true);
    expect(result.reserveEntries).toEqual([{ ...entry, amount: 500 }]);
    expect(result.reserveExpenses).toEqual([{ ...purchase, amount: 120 }]);
  });

  it('agrees with the reserve fields of Owner Profit\'s read (loadOwnerProfit)', async () => {
    const tables = () => ({
      owner_reserve_entries: query({ data: [entry], error: null }),
      expenses: query({ data: [purchase], error: null }),
    });
    const rpc = () => ({ data: snapshotPayload, error: null });
    const reserve = await read(client(tables(), rpc), 'club-1', '2026-10-25');
    const money = await loadOwnerProfit(client(tables(), rpc), 'club-1', { businessToday: '2026-10-25' });
    expect(reserve).toEqual({
      reserveEntries: money.reserveEntries,
      reserveExpenses: money.reserveExpenses,
      exchangeRows: money.exchangeRows,
      dollarExpenses: money.dollarExpenses,
      reserveSupported: money.reserveSupported,
      reserveWithdrawals: money.reserveWithdrawals,
      poolWithdrawalsSupported: money.poolWithdrawalsSupported,
    });
  });

  it('has no reserve before migration 136 and throws any other entries error', async () => {
    const missing = client({
      owner_reserve_entries: query({ data: null, error: { code: '42P01', message: 'relation "public.owner_reserve_entries" does not exist' } }),
    }, () => null);
    await expect(read(missing, 'club-1', '2026-10-25')).resolves.toMatchObject({ reserveSupported: false, reserveEntries: [], reserveExpenses: [] });

    const denied = client({ owner_reserve_entries: query({ data: null, error: { code: '42501', message: 'reserve denied' } }) }, () => null);
    await expect(read(denied, 'club-1', '2026-10-25')).rejects.toThrow('reserve denied');
  });

  it('reads what the owner took from the reserve (218), and nothing before 218', async () => {
    const took = { id: 'w1', club_id: 'club-1', amount: '300', comment: 'took it home today', taken_on: '2026-10-20', period_month: '2026-10-01', created_by: 'u1', created_at: '2026-10-20T10:00:00Z' };
    const withdrawals = query({ data: [took], error: null });
    const result = await read(client({ owner_withdrawals: withdrawals }, () => null), 'club-1', '2026-10-25');
    expect(withdrawals.calls).toEqual(expect.arrayContaining([['eq', ['club_id', 'club-1']], ['eq', ['source', 'reserve']]]));
    expect(result).toMatchObject({ poolWithdrawalsSupported: true, reserveWithdrawals: [{ ...took, amount: 300 }] });

    const before = client({ owner_withdrawals: query({ data: null, error: { code: '42703', message: 'column owner_withdrawals.taken_on does not exist' } }) }, () => null);
    await expect(read(before, 'club-1', '2026-10-25')).resolves.toMatchObject({ poolWithdrawalsSupported: false, reserveWithdrawals: [] });

    const denied = client({ owner_withdrawals: query({ data: null, error: { code: '42501', message: 'withdrawals denied' } }) }, () => null);
    await expect(read(denied, 'club-1', '2026-10-25')).rejects.toThrow('withdrawals denied');
  });

  it('reads exchanges and dollar expenses through the business date, for the club', async () => {
    const exchanges = query({ data: [], error: null });
    await read(client({ money_exchanges: exchanges }, () => null), 'club-1', '2026-10-25');
    expect(exchanges.calls).toEqual(expect.arrayContaining([['eq', ['club_id', 'club-1']], ['lte', ['date', '2026-10-25']]]));
  });
});

describe('a failed reserve read fails the figure (decision D5)', () => {
  const dollar = { id: 'e9', date: '2026-10-07', amount: '240000', payment_method: 'usd', usd_amount: '20', usd_rate: '12000' };
  const rpc = () => ({ data: snapshotPayload, error: null });

  it('reads the purchases and the dollars when every read succeeds', async () => {
    const ledgers = await fetchReserveLedgers(expensesClient({ data: [purchase], error: null }, { data: [dollar], error: null }), 'club-1', '2026-10-25');
    expect(ledgers).toMatchObject({ reserveSupported: true, reserveExpenses: [{ ...purchase, amount: 120 }], dollarExpenses: [dollar] });
  });

  it('a club with no reserve rows (empty, not failed) holds nothing', async () => {
    const ledgers = await fetchReserveLedgers(client({}, () => null), 'club-1', '2026-10-25');
    expect(ledgers).toMatchObject({ reserveSupported: true, reserveEntries: [], reserveExpenses: [], dollarExpenses: [], reserveWithdrawals: [] });
  });

  it('a failed reserve-purchase read rejects, on the Reserve page and in Owner Profit\'s read alike', async () => {
    const failing = () => expensesClient({ data: null, error: { code: '500', message: 'purchases unavailable' } }, { data: [], error: null });
    await expect(fetchReserveLedgers(failing(), 'club-1', '2026-10-25')).rejects.toThrow('purchases unavailable');
    const ownerProfitClient = failing();
    (ownerProfitClient as unknown as { rpc: unknown }).rpc = vi.fn(async () => rpc());
    await expect(loadOwnerProfit(ownerProfitClient, 'club-1', { businessToday: '2026-10-25' })).rejects.toThrow('purchases unavailable');
  });

  it('a failed dollar-expense read rejects', async () => {
    const failing = () => expensesClient({ data: [], error: null }, { data: null, error: { code: '500', message: 'dollars unavailable' } });
    await expect(fetchReserveLedgers(failing(), 'club-1', '2026-10-25')).rejects.toMatchObject({ message: 'dollars unavailable' });
  });

  it('a database before 124 (no dollar amounts) is not a failed read: no dollar spending', async () => {
    const before124 = expensesClient({ data: [], error: null }, { data: null, error: { code: '42703', message: 'column expenses.usd_amount does not exist' } });
    await expect(fetchReserveLedgers(before124, 'club-1', '2026-10-25')).resolves.toMatchObject({ reserveSupported: true, dollarExpenses: [] });
  });
});
