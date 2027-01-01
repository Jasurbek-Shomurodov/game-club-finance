import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { COLLECTIONS_MARKED_FROM } from '@/lib/calculations/collectedMoney';
import { readMigration } from './__tests__/snapshotDatabase';
import {
  deleteMoneyCollection,
  fetchBarDayFlows,
  fetchCollectedMoneyMoves,
  fetchCollectedMoneyMovesWithOwnDays,
  fetchCollectedPaidExpenseIds,
  fetchCollectionBalances,
  isCollectedInsufficientError,
  isReserveRequestReusedError,
  moveCollectedToReserve,
} from './moneyCollections';

const client = (result: { data: unknown; error: { code?: string; message: string } | null }) => {
  const rpc = vi.fn(() => Promise.resolve(result));
  return { supabase: { rpc } as unknown as SupabaseClient, rpc };
};
const missing = (name: string) => ({ code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` });

describe('fetchCollectedMoneyMoves', () => {
  it('reads the moves of a range', async () => {
    const { supabase, rpc } = client({ data: [{ kind: 'collect', id: 'r', date: '2026-11-02', method: 'cash', amount: 5 }], error: null });
    expect(await fetchCollectedMoneyMoves(supabase, 'c', '2026-11-01', '2026-11-30')).toHaveLength(1);
    expect(rpc).toHaveBeenCalledWith('get_collected_money_moves', { p_club_id: 'c', p_from: '2026-11-01', p_to: '2026-11-30' });
  });

  it('is empty before migration 169 and throws on other errors', async () => {
    expect(await fetchCollectedMoneyMoves(client({ data: null, error: missing('get_collected_money_moves') }).supabase, 'c', 'a', 'b')).toEqual([]);
    await expect(fetchCollectedMoneyMoves(client({ data: null, error: { message: 'boom' } }).supabase, 'c', 'a', 'b')).rejects.toThrow('boom');
  });
});

describe('fetchCollectedMoneyMovesWithOwnDays', () => {
  const move = (id: string, kind = 'collect') => ({ kind, id, date: '2026-12-02', method: 'cash', amount: kind === 'collect' ? 5 : -5 });
  function read(own: { data: unknown; error: { code?: string; message: string } | null }) {
    const filters: unknown[][] = [];
    const query: Record<string, unknown> = { range: async () => own };
    for (const step of ['select', 'eq', 'or', 'gte', 'lte', 'order']) {
      query[step] = (...args: unknown[]) => { filters.push([step, ...args]); return query; };
    }
    const supabase = { rpc: async () => ({ data: [move('own'), move('hand'), move('own', 'expense')], error: null }), from: () => query };
    return { filters, moves: fetchCollectedMoneyMovesWithOwnDays(supabase as unknown as SupabaseClient, 'club', '2026-12-01', '2026-12-10') };
  }

  it('marks the collections that are a day\'s own, scoped to the club and range', async () => {
    const { moves, filters } = read({ data: [{ request_id: 'own' }], error: null });
    expect((await moves).map(({ id, kind, ownDay }) => [id, kind, ownDay])).toEqual([['own', 'collect', true], ['hand', 'collect', undefined], ['own', 'expense', undefined]]);
    expect(filters).toEqual([['select', 'request_id'], ['eq', 'club_id', 'club'], ['or', 'own_day.eq.true,created_at.lt.2026-12-26T12:52:00Z'], ['gte', 'date', '2026-12-01'], ['lte', 'date', '2026-12-10'], ['order', 'id']]);
  });

  it('takes the collections from before the mark for a day\'s own from the same moment as get_day_close_ledger (250)', () => {
    const written = readMigration('250_day_close_ledger_old_closes.sql').match(/v_marked_from constant timestamptz := timestamptz '([^']+)'/)?.[1];
    expect(new Date(`${written}:00`).toISOString()).toBe(new Date(COLLECTIONS_MARKED_FROM).toISOString());
  });

  it('marks none before migration 249, and throws on any other error', async () => {
    const before = await read({ data: null, error: { code: '42703', message: 'column money_collections.own_day does not exist' } }).moves;
    expect(before.some(({ ownDay }) => ownDay)).toBe(false);
    await expect(read({ data: null, error: { message: 'boom' } }).moves).rejects.toThrow('boom');
  });
});

describe('fetchCollectionBalances', () => {
  it('reads a day, is null before 169 and throws otherwise', async () => {
    const balances = await fetchCollectionBalances(client({ data: { cash: { till: 10, collected: 2 } }, error: null }).supabase, 'c', 'd');
    expect(balances?.cash).toEqual({ till: 10, collected: 2 });
    // Before 201 the bar's line reads as nothing.
    expect(balances?.bar).toEqual({ till: 0, shownTill: 0, collected: 0, collectedSpendable: 0, monthSales: 0 });
    expect(await fetchCollectionBalances(client({ data: null, error: missing('get_collection_balances') }).supabase, 'c', 'd')).toBeNull();
    await expect(fetchCollectionBalances(client({ data: null, error: { message: 'boom' } }).supabase, 'c', 'd')).rejects.toThrow('boom');
  });

  it('reads the bar\'s own line (201), its till as shown apart from what a collection may take (225)', async () => {
    const balances = await fetchCollectionBalances(client({
      data: { cash: { till: 10, collected: 2 }, bar: { till: 700, shown_till: 650, collected: 300, collected_spendable: 120, month_sales: 5_000 } }, error: null,
    }).supabase, 'c', 'd');
    expect(balances?.bar).toEqual({ till: 700, shownTill: 650, collected: 300, collectedSpendable: 120, monthSales: 5_000 });
    expect(balances?.cash).toEqual({ till: 10, collected: 2 });
  });
});

describe('fetchBarDayFlows', () => {
  it('reads a day\'s bar flows (205), is null before 205 and throws otherwise', async () => {
    const { supabase, rpc } = client({ data: { sales: 900, purchases: 100, expenses: 0, reserve: 0, withdrawals: 0, collected: 50, counted: true }, error: null });
    expect(await fetchBarDayFlows(supabase, 'c', '2026-12-02')).toEqual({
      sales: 900, purchases: 100, expenses: 0, reserve: 0, withdrawals: 0, collected: 50, counted: true,
    });
    expect(rpc).toHaveBeenCalledWith('get_bar_day_money', { p_club_id: 'c', p_date: '2026-12-02' });
    expect(await fetchBarDayFlows(client({ data: null, error: missing('get_bar_day_money') }).supabase, 'c', 'd')).toBeNull();
    await expect(fetchBarDayFlows(client({ data: null, error: { message: 'boom' } }).supabase, 'c', 'd')).rejects.toThrow('boom');
  });
});

describe('fetchBarDayFlows: a day only partly counted', () => {
  const read = async (rows: number | null, products: number | null, { counted = true, error = null as { message: string } | null } = {}) => {
    const filters: unknown[][] = [];
    const supabase = {
      rpc: async () => ({ data: { sales: 900, purchases: 0, expenses: 0, reserve: 0, withdrawals: 0, collected: 0, counted }, error: null }),
      from: (table: string) => {
        const query: Record<string, unknown> = { limit: async () => ({ data: [], count: table === 'products' ? products : rows, error }) };
        for (const step of ['select', 'eq']) query[step] = (...args: unknown[]) => { filters.push([table, step, ...args]); return query; };
        return query;
      },
    };
    const flows = await fetchBarDayFlows(supabase as unknown as SupabaseClient, 'club', '2027-01-01');
    return { flows, filters };
  };

  it('is not counted while at most half of the products have a row, whatever one shelf count sold (WO-R48)', async () => {
    const { flows, filters } = await read(1, 102);
    expect(flows).toMatchObject({ sales: 900, counted: false });
    expect(filters.filter(([, step]) => step === 'eq')).toEqual(expect.arrayContaining([
      ['daily_stock_counts', 'eq', 'club_id', 'club'], ['daily_stock_counts', 'eq', 'date', '2027-01-01'], ['products', 'eq', 'club_id', 'club'],
    ]));
    expect((await read(51, 102)).flows?.counted).toBe(false);
    expect((await read(52, 102)).flows?.counted).toBe(true);
    expect((await read(102, 102)).flows?.counted).toBe(true);
  });

  it('does not wait for rows that never come', async () => {
    vi.useFakeTimers();
    try {
      const query: Record<string, unknown> = { limit: () => new Promise(() => undefined) };
      for (const step of ['select', 'eq']) query[step] = () => query;
      const supabase = { rpc: async () => ({ data: { sales: 900, counted: true }, error: null }), from: () => query };
      const flows = fetchBarDayFlows(supabase as unknown as SupabaseClient, 'club', '2027-01-01');
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await flows).toMatchObject({ sales: 900, counted: true });
    } finally { vi.useRealTimers(); }
  });

  it('keeps the word of the database when the rows cannot be read, and never turns a day without sales into a counted one', async () => {
    expect((await read(0, 102)).flows?.counted).toBe(true);
    expect((await read(null, null)).flows?.counted).toBe(true);
    expect((await read(1, 102, { error: { message: 'down' } })).flows?.counted).toBe(true);
    expect((await read(102, 102, { counted: false })).flows?.counted).toBe(false);
  });
});

describe('owner actions', () => {
  it('call their RPCs', async () => {
    const { supabase, rpc } = client({ data: true, error: null });
    await deleteMoneyCollection(supabase, 'c', 'r');
    expect(rpc).toHaveBeenCalledWith('delete_money_collection', { p_club_id: 'c', p_request_id: 'r' });
    await moveCollectedToReserve(supabase, { clubId: 'c', id: 'i', date: 'd', method: 'card', amount: 7, comment: null });
    expect(rpc).toHaveBeenCalledWith('move_collected_to_reserve', {
      p_club_id: 'c', p_id: 'i', p_date: 'd', p_payment_method: 'card', p_amount: 7, p_comment: null,
    });
    await moveCollectedToReserve(supabase, { clubId: 'c', id: 'j', date: 'd', method: 'bar', amount: 9, comment: null });
    expect(rpc).toHaveBeenCalledWith('move_collected_to_reserve', {
      p_club_id: 'c', p_id: 'j', p_date: 'd', p_payment_method: 'bar', p_amount: 9, p_comment: null,
    });
  });
});

describe('isCollectedInsufficientError', () => {
  it('knows the 169 refusal by hint or message', () => {
    expect(isCollectedInsufficientError({ hint: 'COLLECTED_INSUFFICIENT' })).toBe(true);
    expect(isCollectedInsufficientError({ message: 'Insufficient collected money: cash would be negative by 5' })).toBe(true);
    expect(isCollectedInsufficientError({ message: 'other' })).toBe(false);
    expect(isCollectedInsufficientError(null)).toBe(false);
  });
});

describe('isReserveRequestReusedError', () => {
  it('knows the 201 refusal of a reused request id by message or hint', () => {
    expect(isReserveRequestReusedError({ message: 'This request has already been used for a different reserve entry.' })).toBe(true);
    expect(isReserveRequestReusedError({ hint: 'reserve_request_reused' })).toBe(true);
    expect(isReserveRequestReusedError({ message: 'This request has already been used for a different entry.' })).toBe(false);
    expect(isReserveRequestReusedError(null)).toBe(false);
  });
});

describe('fetchCollectedPaidExpenseIds', () => {
  const table = (result: { data: unknown; error: { code?: string; message: string } | null }) => {
    const calls: unknown[][] = [];
    const query = {
      select: (...args: unknown[]) => { calls.push(['select', ...args]); return query; },
      eq: (...args: unknown[]) => { calls.push(['eq', ...args]); return query; },
      in: (...args: unknown[]) => { calls.push(['in', ...args]); return Promise.resolve(result); },
    };
    const from = vi.fn(() => query);
    return { supabase: { from } as unknown as SupabaseClient, from, calls };
  };

  it('reads only the club\'s expenses collected money paid, among the ids asked for', async () => {
    const { supabase, from, calls } = table({ data: [{ id: 'e2' }], error: null });
    await expect(fetchCollectedPaidExpenseIds(supabase, 'club-1', ['e1', 'e2', 'e1'])).resolves.toEqual(new Set(['e2']));
    expect(from).toHaveBeenCalledWith('expenses');
    expect(calls).toEqual([
      ['select', 'id'],
      ['eq', 'club_id', 'club-1'],
      ['eq', 'paid_from_collected', true],
      ['in', 'id', ['e1', 'e2']],
    ]);
  });

  it('asks nothing for no ids, and reads a database before 169 as nothing paid from collected money', async () => {
    const none = table({ data: [], error: null });
    await expect(fetchCollectedPaidExpenseIds(none.supabase, 'club-1', [])).resolves.toEqual(new Set());
    expect(none.from).not.toHaveBeenCalled();
    const old = table({ data: null, error: { code: '42703', message: 'column expenses.paid_from_collected does not exist' } });
    await expect(fetchCollectedPaidExpenseIds(old.supabase, 'club-1', ['e1'])).resolves.toEqual(new Set());
    const failed = table({ data: null, error: { code: '500', message: 'boom' } });
    await expect(fetchCollectedPaidExpenseIds(failed.supabase, 'club-1', ['e1'])).rejects.toMatchObject({ message: 'boom' });
  });
});
