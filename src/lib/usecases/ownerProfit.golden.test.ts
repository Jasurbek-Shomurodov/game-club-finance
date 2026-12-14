import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchOwnerMoney as oldFetchOwnerMoney } from './__tests__/oldOwnerMoney';
import { loadOwnerProfit } from './ownerProfit';

/**
 * Golden test for Owner Profit's read moving into one repository and one use
 * case (docs/plans/unified-repositories-use-cases.md, slice 5a). The oracle is
 * `fetchOwnerMoney` as it stood at HEAD 20db3f8, copied verbatim into
 * __tests__/oldOwnerMoney.ts. On the same answers from the database,
 * `loadOwnerProfit` must make the same reads with the same arguments, in the
 * same order, and give the same value or the same error: through the bundle
 * (150), the snapshot with methods (076), the 050 snapshot with its methods
 * read, the raw ledgers before 050, each missing table or column, each failed
 * read and a superseded load.
 */

type Result = { data: unknown; error: unknown };
type Call = [string, unknown[]];
interface Read { table: string; calls: Call[] }

const ok = (data: unknown): Result => ({ data, error: null });
const fail = (error: unknown): Result => ({ data: null, error });
const missingFunction = (name: string) => fail({ code: 'PGRST202', message: `Could not find the function public.${name}` });
const missingTable = (name: string) => fail({ code: '42P01', message: `relation "public.${name}" does not exist` });
const missingColumn = (column: string) => fail({ code: '42703', message: `column owner_withdrawals.${column} does not exist` });

const has = (read: Read, method: string, ...args: unknown[]) => read.calls.some(
  ([name, values]) => name === method && JSON.stringify(values) === JSON.stringify(args),
);
const selected = (read: Read) => String(read.calls.find(([name]) => name === 'select')?.[1][0] ?? '');

/** Names each different read so one table of answers serves both implementations. */
function kind(read: Read): string {
  if (read.table === 'expenses') {
    if (has(read, 'eq', 'category', 'investments')) return 'investments';
    if (has(read, 'or', 'paid_from_reserve.eq.true,payment_method.eq.usd')) return 'reserve_expenses';
    if (has(read, 'eq', 'payment_method', 'usd')) return 'dollar_expenses';
    return 'expenses';
  }
  if (read.table === 'owner_withdrawals') {
    if (has(read, 'eq', 'source', 'reserve')) return 'reserve_withdrawals';
    return selected(read) === 'id,payment_method' ? 'withdrawal_methods' : 'owner_withdrawals';
  }
  return read.table;
}

/** A client answering every read from `answers` (by kind) and every RPC from `rpcs`, logging each call. */
function fakeClient(answers: Record<string, Result>, rpcs: Record<string, Result>) {
  const log: string[] = [];
  const from = vi.fn((table: string) => {
    const read: Read = { table, calls: [] };
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'in', 'or', 'not', 'gte', 'lte', 'lt', 'order', 'range', 'returns']) {
      chain[method] = (...args: unknown[]) => { read.calls.push([method, args]); return chain; };
    }
    chain.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => {
      log.push(`from ${table} ${JSON.stringify(read.calls)}`);
      return Promise.resolve(answers[kind(read)] ?? ok([])).then(resolve, reject);
    };
    return chain;
  });
  const rpc = vi.fn(async (name: string, args: unknown) => {
    log.push(`rpc ${name} ${JSON.stringify(args)}`);
    return rpcs[name] ?? missingFunction(name);
  });
  return { supabase: { from, rpc } as unknown as SupabaseClient, log };
}

/** A small seeded generator, so each scenario is the same on every run. */
function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TODAY = '2026-11-20';
const MONTHS = ['2026-08', '2026-09', '2026-10', '2026-11'];
const METHODS = ['cash', 'terminal', 'card', 'playstation'] as const;

function ledgers(seed: number) {
  const next = random(seed);
  const pick = <T,>(values: readonly T[]) => values[Math.floor(next() * values.length)];
  const sum = (max: number) => Math.round(next() * max) * 1_000;
  const day = (month: string) => `${month}-${String(1 + Math.floor(next() * 28)).padStart(2, '0')}`;
  const withdrawals = Array.from({ length: 8 }, (_, index) => {
    const source = pick(['game_club', 'game_club', 'bar', 'reserve'] as const);
    const month = pick(MONTHS);
    return {
      id: `w${index}`, club_id: 'club-1', period_month: `${month}-01`, source,
      payment_method: source === 'game_club' ? pick([...METHODS, null]) : null,
      amount: sum(300), comment: null, created_by: 'u1', created_at: `${day(month)}T10:00:00Z`, updated_at: `${day(month)}T10:00:00Z`,
      paid_from_collected: next() < 0.3, taken_on: null,
    };
  });
  const methodBalances = () => Object.fromEntries(METHODS.filter(() => next() < 0.8).map((method) => [method, sum(900) - 100_000]));
  const payload = {
    monthlyBalances: MONTHS.map((month) => ({
      period_month: `${month}-01`,
      game_club_earned: sum(2_000), game_club_withdrawn: sum(500), bar_earned: sum(400) + 0.1, bar_withdrawn: sum(100),
    })),
    withdrawalRows: withdrawals.filter((row) => row.source !== 'reserve' || next() < 0.5),
    paymentMethodBalancesByMonth: Object.fromEntries(MONTHS.map((month) => [month, methodBalances()])),
  };
  const carryovers = Array.from({ length: 3 }, (_, index) => {
    const from = MONTHS[index];
    const source = pick(['game_club', 'bar'] as const);
    return {
      id: `c${index}`, club_id: 'club-1', from_month: `${from}-01`, to_month: `${MONTHS[index + 1]}-01`, source,
      payment_method: source === 'game_club' ? pick(METHODS) : null, amount: String(sum(200)), comment: null, created_by: 'u1', created_at: `${from}-28T10:00:00Z`,
    };
  });
  const reserveEntries = Array.from({ length: 4 }, (_, index) => {
    const month = pick(MONTHS);
    const source = pick(['game_club', 'bar'] as const);
    return {
      id: `r${index}`, club_id: 'club-1', kind: pick(['deposit', 'deposit', 'return'] as const), period_month: `${month}-01`, source,
      payment_method: source === 'game_club' ? pick(METHODS) : null, amount: sum(300), comment: null, collection_date: null,
      entry_date: day(month), from_collected: false, created_by: 'u1', created_at: `${month}-15T10:00:00Z`,
    };
  });
  const reserveExpenses = [{
    id: 'e1', date: day('2026-10'), amount: sum(100), payment_source: 'game_club', payment_method: 'cash', category: 'equipment',
    comment: null, created_at: '2026-10-10T10:00:00Z', paid_from_reserve: true, salary_entry_id: null,
  }];
  const exchanges = [{ id: 'x1', date: day('2026-10'), from_method: 'cash', to_method: 'usd', from_amount: 240_000, to_amount: 20, rate: 12_000, comment: null }];
  const dollarExpenses = [{ id: 'd1', date: day('2026-11'), amount: 120_000, payment_method: 'usd', usd_amount: 10, usd_rate: 12_000 }];
  const reserveWithdrawals = [{ id: 'rw1', club_id: 'club-1', period_month: '2026-11-01', amount: sum(50), comment: 'took', taken_on: '2026-11-05', created_by: 'u1', created_at: '2026-11-05T10:00:00Z' }];
  const investments = [{ date: day('2026-09'), amount: sum(100), payment_source: pick(['game_club', 'bar']) }];
  const table = {
    daily_cash_entries: MONTHS.map((month) => ({ date: day(month), cash_income: sum(900), terminal_income: sum(500), card_income: sum(300), playstation_income: sum(200) })),
    daily_stock_counts: MONTHS.map((month) => ({ date: day(month), bar_income: sum(200), bar_profit: sum(100), bar_cost: sum(100), sold_quantity: 3 })),
    stock_purchases: MONTHS.map((month) => ({ date: day(month), quantity: 4, cost_price: 2_333.33 })),
    expenses: MONTHS.map((month, index) => ({
      id: `x${index}`, date: day(month), amount: sum(300), category: pick(['internet', 'investments', 'salary']), payment_method: pick(METHODS),
      payment_source: pick(['game_club', 'bar']), comment: null, created_at: `${month}-10T10:00:00Z`,
    })),
    debt_payments: [{ date: day('2026-10'), amount: sum(100), payment_method: pick(METHODS) }],
    owner_withdrawals: withdrawals.filter((row) => row.source !== 'reserve'),
  };
  const withdrawalMethods = withdrawals.filter((row) => row.payment_method).map((row) => ({ id: row.id, payment_method: row.payment_method }));
  return { payload, carryovers, reserveEntries, reserveExpenses, exchanges, dollarExpenses, reserveWithdrawals, investments, table, withdrawalMethods };
}

type Fixture = ReturnType<typeof ledgers>;

/** The separate reads' answers (the bundle not used), with `overrides` by kind. */
function separate(f: Fixture, overrides: Record<string, Result> = {}): Record<string, Result> {
  return {
    owner_profit_carryovers: ok(f.carryovers),
    investments: ok(f.investments),
    money_exchanges: ok(f.exchanges),
    dollar_expenses: ok(f.dollarExpenses),
    owner_reserve_entries: ok(f.reserveEntries),
    reserve_expenses: ok(f.reserveExpenses),
    reserve_withdrawals: ok(f.reserveWithdrawals),
    withdrawal_methods: ok(f.withdrawalMethods),
    daily_cash_entries: ok(f.table.daily_cash_entries),
    daily_stock_counts: ok(f.table.daily_stock_counts),
    stock_purchases: ok(f.table.stock_purchases),
    expenses: ok(f.table.expenses),
    debt_payments: ok(f.table.debt_payments),
    owner_withdrawals: ok(f.table.owner_withdrawals),
    ...overrides,
  };
}

const bundle = (f: Fixture, extra: Record<string, unknown> = {}) => ({
  get_owner_money_bundle: ok({
    snapshot: f.payload, carryovers: f.carryovers, investments: f.investments, exchanges: f.exchanges, dollarExpenses: f.dollarExpenses,
    reserveEntries: f.reserveEntries, reserveExpenses: f.reserveExpenses, reserveWithdrawals: f.reserveWithdrawals, ...extra,
  }),
});

interface Scenario {
  name: string;
  answers: (f: Fixture) => Record<string, Result>;
  rpcs: (f: Fixture) => Record<string, Result>;
}

const SCENARIOS: Scenario[] = [
  { name: 'the bundle (150)', answers: () => ({}), rpcs: bundle },
  { name: 'a bundle from before 218 (no reserve withdrawals)', answers: () => ({}), rpcs: (f) => bundle(f, { reserveWithdrawals: undefined }) },
  { name: 'a bundle without a snapshot falls back to the separate reads', answers: separate, rpcs: (f) => ({ get_owner_money_bundle: ok({ carryovers: [] }), get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a refused bundle falls back to the separate reads', answers: separate, rpcs: (f) => ({ get_owner_money_bundle: fail({ code: '42501', message: 'denied' }), get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'the snapshot with methods (076)', answers: separate, rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'the 050 snapshot and its methods read', answers: separate, rpcs: (f) => ({ get_owner_profit_snapshot: ok(f.payload) }) },
  { name: 'the 050 snapshot before 066 (no payment_method column)', answers: (f) => separate(f, { withdrawal_methods: missingColumn('payment_method') }), rpcs: (f) => ({ get_owner_profit_snapshot: ok(f.payload) }) },
  { name: 'the raw ledgers before 050', answers: separate, rpcs: () => ({}) },
  { name: 'the raw ledgers before 066', answers: (f) => separate(f, { withdrawal_methods: missingColumn('payment_method') }), rpcs: () => ({}) },
  { name: 'a snapshot without method balances falls back to the raw ledgers', answers: separate, rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok({ ...f.payload, paymentMethodBalancesByMonth: undefined }) }) },
  { name: 'before 071 (no carryovers table)', answers: (f) => separate(f, { owner_profit_carryovers: missingTable('owner_profit_carryovers') }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'before the reserve (no reserve tables)', answers: (f) => separate(f, { owner_reserve_entries: missingTable('owner_reserve_entries'), reserve_withdrawals: missingColumn('taken_on') }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed investments read hides investments', answers: (f) => separate(f, { investments: fail({ code: '42501', message: 'investments denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  // Since decision D5 both reject these two (the oracle reads the reserve through the same repository).
  { name: 'a failed dollar expense read', answers: (f) => separate(f, { dollar_expenses: fail({ code: '42501', message: 'dollars denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed reserve purchase read', answers: (f) => separate(f, { reserve_expenses: fail({ code: '42501', message: 'purchases denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed carryovers read', answers: (f) => separate(f, { owner_profit_carryovers: fail({ code: '42501', message: 'carryovers denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed reserve read', answers: (f) => separate(f, { owner_reserve_entries: fail({ code: '42501', message: 'reserve denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed exchange read', answers: (f) => separate(f, { money_exchanges: fail({ code: '42501', message: 'exchanges denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot_with_methods: ok(f.payload) }) },
  { name: 'a failed snapshot', answers: separate, rpcs: () => ({ get_owner_profit_snapshot_with_methods: fail({ code: '42501', message: 'snapshot denied' }) }) },
  { name: 'a failed 050 snapshot', answers: separate, rpcs: () => ({ get_owner_profit_snapshot: fail({ code: '42501', message: 'old snapshot denied' }) }) },
  { name: 'a failed methods read', answers: (f) => separate(f, { withdrawal_methods: fail({ code: '42501', message: 'methods denied' }) }), rpcs: (f) => ({ get_owner_profit_snapshot: ok(f.payload) }) },
  { name: 'a failed raw ledger read', answers: (f) => separate(f, { debt_payments: fail({ code: '42501', message: 'debts denied' }) }), rpcs: () => ({}) },
];

async function settle(promise: Promise<unknown>) {
  return promise.then((value) => ({ value }), (error: unknown) => ({ error: error instanceof Error ? `${error.constructor.name}: ${error.message}` : error }));
}

describe('loadOwnerProfit gives what fetchOwnerMoney gave (golden)', () => {
  it.each(SCENARIOS.flatMap((scenario) => [1, 2, 3].map((seed) => ({ ...scenario, seed }))))('$name (seed $seed)', async ({ answers, rpcs, seed }) => {
    const f = ledgers(seed);
    const oldClient = fakeClient(answers(f), rpcs(f));
    const newClient = fakeClient(answers(f), rpcs(f));
    const expected = await settle(oldFetchOwnerMoney(oldClient.supabase, 'club-1', TODAY));
    const actual = await settle(loadOwnerProfit(newClient.supabase, 'club-1', { businessToday: TODAY }));
    expect(actual).toEqual(expected);
    expect(newClient.log).toEqual(oldClient.log);
    // Not a vacuous match: a read either fails, or gives every month.
    if ('value' in expected) expect(Object.keys((expected.value as { balancesByMonth: object }).balancesByMonth).sort()).toEqual(MONTHS);
    else expect(JSON.stringify(expected.error)).toMatch(/denied/);
  });

  it.each([1, 2, 3])('a load superseded after its %i-th check stops where the old one stopped', async (stopAfter) => {
    const f = ledgers(7);
    const run = async (load: (client: SupabaseClient, isCurrent: () => boolean) => Promise<unknown>) => {
      const client = fakeClient(separate(f), { get_owner_profit_snapshot: ok(f.payload) });
      let checks = 0;
      const value = await load(client.supabase, () => (checks += 1) < stopAfter);
      return { value, log: client.log, checks };
    };
    const expected = await run((client, isCurrent) => oldFetchOwnerMoney(client, 'club-1', TODAY, isCurrent));
    const actual = await run((client, isCurrent) => loadOwnerProfit(client, 'club-1', { businessToday: TODAY }, { isCurrent }));
    expect(actual).toEqual(expected);
  });
});
