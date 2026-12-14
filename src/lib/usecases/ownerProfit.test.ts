import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { EMPTY_OWNER_MONEY, loadOwnerProfit } from './ownerProfit';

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

function client(tables: Record<string, ReturnType<typeof query>>, rpc: (name: string) => unknown) {
  return {
    from: vi.fn((table: string) => (tables[table] ?? empty()).chain),
    rpc: vi.fn(async (name: string) => rpc(name)),
  } as unknown as SupabaseClient;
}

describe('loadOwnerProfit', () => {
  it('reads monthly balances from the owner profit snapshot, scoped to the club', async () => {
    const carryovers = query({
      data: [{ id: 'c1', from_month: '2026-09-01', to_month: '2026-10-01', source: 'bar', payment_method: null, amount: '100' }],
      error: null,
    });
    const supabase = client({ owner_profit_carryovers: carryovers }, () => ({ data: snapshotPayload, error: null }));

    const result = await loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' });

    expect(supabase.rpc).toHaveBeenCalledWith('get_owner_profit_snapshot_with_methods', { p_club_id: 'club-1', p_through_date: '2026-10-25' });
    expect(carryovers.calls).toContainEqual(['eq', ['club_id', 'club-1']]);
    expect(result.carryoversSupported).toBe(true);
    expect(result.carryovers[0].amount).toBe(100);
    // The bar carryover moves 100 out of September and into October.
    expect(result.balancesByMonth['2026-09'].bar.available).toBe(200);
    expect(result.balancesByMonth['2026-10'].bar.available).toBe(250);
    expect(result.balancesByMonth['2026-09'].gameClub).toMatchObject({ earned: 1_000, withdrawn: 400, available: 600 });
  });

  it('reads investment expenses for the club and hides them when the read fails', async () => {
    const investments = query({ data: [{ date: '2026-10-03', amount: '2000', payment_source: 'bar' }], error: null });
    const supabase = client({ expenses: investments }, () => ({ data: snapshotPayload, error: null }));
    const result = await loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' });
    expect(investments.calls).toContainEqual(['eq', ['club_id', 'club-1']]);
    expect(investments.calls).toContainEqual(['eq', ['category', 'investments']]);
    expect(result.investments).toEqual([{ date: '2026-10-03', amount: '2000', payment_source: 'bar' }]);

    // Only the investments read fails; a failed reserve purchase or dollar read would fail the load (D5).
    const failing = client({}, () => ({ data: snapshotPayload, error: null }));
    (failing as unknown as { from: unknown }).from = vi.fn((table: string) => {
      const read = empty();
      read.chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(
        table === 'expenses' && read.calls.some(([method, args]) => method === 'eq' && args[0] === 'category' && args[1] === 'investments')
          ? { data: null, error: { message: 'denied' } }
          : { data: [], error: null },
      ).then(resolve);
      return read.chain;
    });
    await expect(loadOwnerProfit(failing, 'club-1', { businessToday: '2026-10-25' })).resolves.toMatchObject({ investments: [] });
  });

  it('stops early when the load is superseded', async () => {
    const supabase = client({}, () => ({ data: snapshotPayload, error: null }));
    await expect(loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' }, { isCurrent: () => false })).resolves.toBe(EMPTY_OWNER_MONEY);
  });

  it('throws a snapshot error that is not a missing function', async () => {
    const supabase = client({}, () => ({ data: null, error: { code: '42501', message: 'permission denied' } }));
    await expect(loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' })).rejects.toThrow('permission denied');
  });
});

describe('loadOwnerProfit from the bundle (migration 150)', () => {
  const bundle = {
    snapshot: snapshotPayload,
    carryovers: [{ id: 'c1', from_month: '2026-09-01', to_month: '2026-10-01', source: 'bar', payment_method: null, amount: 100 }],
    investments: [{ date: '2026-10-03', amount: 2000, payment_source: 'bar' }],
    exchanges: [],
    dollarExpenses: [],
    reserveEntries: [{ id: 'r1', club_id: 'club-1', kind: 'deposit', period_month: '2026-10-01', source: 'bar', payment_method: null, amount: 50 }],
    reserveExpenses: [],
  };

  it('builds the same balances from one request and reads no table', async () => {
    const supabase = client({}, (name) => (name === 'get_owner_money_bundle' ? { data: bundle, error: null } : { data: null, error: { message: 'unexpected' } }));

    const result = await loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' });

    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('get_owner_money_bundle', { p_club_id: 'club-1', p_through_date: '2026-10-25' });
    expect(supabase.from).not.toHaveBeenCalled();
    expect(result.carryoversSupported).toBe(true);
    expect(result.methodsSupported).toBe(true);
    expect(result.reserveSupported).toBe(true);
    expect(result.investments).toEqual(bundle.investments);
    expect(result.reserveEntries.map((entry) => entry.id)).toEqual(['r1']);
    // The bar carryover moves 100 out of September; the reserve holds 50 of October.
    expect(result.balancesByMonth['2026-09'].bar.available).toBe(200);
    expect(result.balancesByMonth['2026-10'].bar.available).toBe(200);
  });

  it('takes reserve withdrawals from the bundle (218), and none from an older bundle', async () => {
    const took = { id: 'w1', club_id: 'club-1', amount: 30, comment: 'took it home today', taken_on: '2026-10-20', period_month: '2026-10-01', created_by: 'u1', created_at: 'x' };
    const rpc = (data: unknown) => (name: string) => (name === 'get_owner_money_bundle' ? { data, error: null } : { data: null, error: { message: 'unexpected' } });
    const result = await loadOwnerProfit(client({}, rpc({ ...bundle, reserveWithdrawals: [took] })), 'club-1', { businessToday: '2026-10-25' });
    expect(result).toMatchObject({ poolWithdrawalsSupported: true, reserveWithdrawals: [took] });
    // A reserve withdrawal is no month's profit: October's bar is as without it.
    expect(result.balancesByMonth['2026-10'].bar.available).toBe(200);
    await expect(loadOwnerProfit(client({}, rpc(bundle)), 'club-1', { businessToday: '2026-10-25' }))
      .resolves.toMatchObject({ poolWithdrawalsSupported: false, reserveWithdrawals: [] });
  });

  it('keeps a reserve row out of the month withdrawals even if a snapshot lists it', async () => {
    const rows = [
      { id: 'w1', club_id: 'club-1', period_month: '2026-10-01', source: 'game_club', payment_method: 'cash', amount: 10, comment: null, created_by: 'u1', created_at: 'x', updated_at: 'x' },
      { id: 'w2', club_id: 'club-1', period_month: '2026-10-01', source: 'reserve', payment_method: null, amount: 20, comment: null, created_by: 'u1', created_at: 'x', updated_at: 'x' },
    ];
    const supabase = client({}, (name) => (name === 'get_owner_money_bundle'
      ? { data: { ...bundle, snapshot: { ...snapshotPayload, withdrawalRows: rows } }, error: null }
      : { data: null, error: { message: 'unexpected' } }));
    expect((await loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' })).withdrawals.map((row) => row.id)).toEqual(['w1']);
  });

  it('makes the separate reads when the bundle is missing or fails', async () => {
    for (const error of [{ code: 'PGRST202', message: 'Could not find the function public.get_owner_money_bundle' }, { code: '42501', message: 'permission denied for table expenses' }]) {
      const supabase = client({}, (name) => (name === 'get_owner_money_bundle' ? { data: null, error } : { data: snapshotPayload, error: null }));
      const result = await loadOwnerProfit(supabase, 'club-1', { businessToday: '2026-10-25' });
      expect(supabase.rpc).toHaveBeenCalledWith('get_owner_profit_snapshot_with_methods', { p_club_id: 'club-1', p_through_date: '2026-10-25' });
      expect(supabase.from).toHaveBeenCalledWith('owner_profit_carryovers');
      expect(result.balancesByMonth['2026-09'].gameClub.available).toBe(600);
    }
  });
});
