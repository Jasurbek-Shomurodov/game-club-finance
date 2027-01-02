import { beforeEach, describe, expect, it, vi } from 'vitest';

type Result = { data: unknown; error: unknown };
type Call = [string, unknown[]];

import { isSalaryAdvance } from '@/lib/calculations/salaries';
import {
  fetchSalaryEntries,
  fetchSalaryLedger,
  fetchSalaryPaymentRecord,
  lookupLatestSalaryRate,
  lookupSalaryEditAccess,
  lookupSalaryEmployee,
  lookupSalaryEntry,
  lookupSalaryPaymentExpense,
  lookupSalaryRate,
  type SalaryDb,
} from './salaries';

// The repository takes the client as an argument: these fakes are passed in, nothing is mocked.
const state = { db: null as unknown };
const client = () => state.db as SalaryDb;

/**
 * A client whose every `from(table)` starts a fresh chainable read that
 * records its filters and resolves to `tables[table]` (an empty page by default).
 * The profit snapshot RPC resolves to `rpcResult`; any other RPC to `rpcs[name]`
 * (nothing by default), or throws it when it is an Error.
 */
function fakeDb(tables: Record<string, Result>, rpcResult: Result = { data: null, error: null }, rpcs: Record<string, Result | Error> = {}) {
  const reads: Array<{ table: string; calls: Call[] }> = [];
  const from = vi.fn((table: string) => {
    const calls: Call[] = [];
    reads.push({ table, calls });
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'lte', 'in', 'or', 'order', 'range']) {
      chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
    }
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(resolve);
    return chain;
  });
  const rpc = vi.fn(async (name: string) => {
    if (name === 'get_salary_profit_snapshot') return rpcResult;
    const result = rpcs[name] ?? { data: null, error: null };
    if (result instanceof Error) throw result;
    return result;
  });
  state.db = { from, rpc };
  const readsOf = (table: string) => reads.filter((read) => read.table === table).map((read) => read.calls);
  return { from, rpc, reads, readsOf };
}

const employee = { id: 'emp-1', club_id: 'club-1', name: 'Izzat' };
const liveRate = { id: 'rate-1', employee_id: 'emp-1', deleted_by: null };
const deletedRate = { id: 'rate-2', employee_id: 'emp-1', deleted_by: 'user-a' };
const liveEntry = { id: 'entry-1', employee_id: 'emp-1', date: '2026-10-05', amount: 100_000 };
const deletedEntryA = { id: 'entry-2', employee_id: 'emp-1', date: '2026-10-06', amount: 50_000, deleted_by: 'user-a' };
const deletedEntryB = { id: 'entry-3', employee_id: 'emp-1', date: '2026-10-07', amount: 20_000, deleted_by: 'user-b' };

beforeEach(() => { state.db = null; });

describe('fetchSalaryLedger', () => {
  it('scopes every table read to the club and limits entries to the through date', async () => {
    const db = fakeDb({});
    await fetchSalaryLedger(client(), 'club-1', '2026-10-25');

    const ledgerReads = db.reads.filter((read) => read.table !== 'profiles');
    expect(ledgerReads.map((read) => read.table).sort()).toEqual(['expenses', 'salary_employees', 'salary_entries', 'salary_rates']);
    for (const read of ledgerReads) {
      expect(read.calls).toContainEqual(['eq', ['club_id', 'club-1']]);
      // A stable order is what makes fetchAllRows paging safe.
      expect(read.calls).toContainEqual(['order', ['id']]);
    }
    expect(db.readsOf('salary_entries')[0]).toContainEqual(['lte', ['date', '2026-10-25']]);
    // Employees and rates are not date-limited: a future-dated rate still shows on the page.
    expect(db.readsOf('salary_employees')[0].some(([method]) => method === 'lte')).toBe(false);
    expect(db.readsOf('salary_rates')[0].some(([method]) => method === 'lte')).toBe(false);
  });

  it('asks the profit snapshot and daily bar income RPCs for the same club and date', async () => {
    const db = fakeDb({});
    await fetchSalaryLedger(client(), 'club-1', '2026-10-25');
    expect(db.rpc).toHaveBeenCalledTimes(2);
    expect(db.rpc).toHaveBeenCalledWith('get_salary_profit_snapshot', { p_club_id: 'club-1', p_through_date: '2026-10-25' });
    expect(db.rpc).toHaveBeenCalledWith('get_salary_daily_bar_income', { p_club_id: 'club-1', p_through_date: '2026-10-25' });
  });

  it('returns the daily bar income rows (214)', async () => {
    const rows = [{ date: '2026-10-05', amount: 120_000 }, { date: '2026-10-06', amount: 80_000 }];
    fakeDb({}, { data: {}, error: null }, { get_salary_daily_bar_income: { data: rows, error: null } });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ dailyBarIncome: rows });
  });

  it.each([
    ['a missing function (no migration 214)', { data: null, error: { code: 'PGRST202', message: 'function not found' } }],
    ['a member who may not read bar sales', { data: null, error: { code: '42501', message: 'Not authorized to read this club bar sales.' } }],
    ['no rows', { data: null, error: null }],
    ['a payload that is not a list', { data: { date: '2026-10-05' }, error: null }],
  ])('has no daily bar income, and still loads the page, on %s', async (_label, result) => {
    fakeDb({ salary_employees: { data: [employee], error: null } }, { data: {}, error: null }, { get_salary_daily_bar_income: result });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ employees: [employee], dailyBarIncome: [] });
  });

  it.each([
    ['a database error', { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }],
    ['an error without a code', { data: null, error: { message: 'Internal Server Error' } }],
    ['a function missing inside it', { data: null, error: { code: '42883', message: 'function club_business_date(uuid) does not exist' } }],
  ])('throws on a failed bar sales read, which would move the KPI: %s', async (_label, result) => {
    fakeDb({ salary_employees: { data: [employee], error: null } }, { data: {}, error: null }, { get_salary_daily_bar_income: result });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).rejects.toBe(result.error);
  });

  it('throws when the bar sales request itself fails', async () => {
    fakeDb({}, { data: {}, error: null }, { get_salary_daily_bar_income: new Error('network down') });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).rejects.toThrow('network down');
  });

  it('returns the rows with the RPC month balances and daily income', async () => {
    const monthlyBalances = [{ period_month: '2026-10-01', game_club_earned: 900_000, bar_earned: 100_000 }];
    const dailyGameClubIncome = [{ date: '2026-10-05', amount: 300_000 }];
    fakeDb(
      {
        salary_employees: { data: [employee], error: null },
        salary_rates: { data: [liveRate], error: null },
        salary_entries: { data: [liveEntry], error: null },
      },
      { data: { monthlyBalances, dailyGameClubIncome }, error: null },
    );

    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toEqual({
      employees: [employee],
      rates: [liveRate],
      entries: [liveEntry],
      deleterNames: {},
      monthlyProfit: monthlyBalances,
      dailyIncome: dailyGameClubIncome,
      dailyBarIncome: [],
    });
  });

  it('defaults month balances and daily income to empty when the RPC payload lacks them', async () => {
    // Before migration 134 the payload has no dailyGameClubIncome.
    fakeDb({}, { data: { monthlyBalances: [{ period_month: '2026-10-01' }] }, error: null });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({
      monthlyProfit: [{ period_month: '2026-10-01' }],
      dailyIncome: [],
    });

    fakeDb({}, { data: {}, error: null });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ monthlyProfit: [], dailyIncome: [] });

    fakeDb({}, { data: null, error: null });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toEqual({
      employees: [], rates: [], entries: [], deleterNames: {}, monthlyProfit: [], dailyIncome: [], dailyBarIncome: [],
    });
  });

  it.each([
    ['salary_employees'],
    ['salary_rates'],
    ['salary_entries'],
  ])('throws a failed %s read instead of showing partial payroll', async (table) => {
    const error = { code: '42501', message: `denied ${table}` };
    const db = fakeDb({ [table]: { data: null, error } });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).rejects.toBe(error);
    // Nothing is looked up after a failure.
    expect(db.readsOf('profiles')).toEqual([]);
  });

  it('throws a failed profit snapshot', async () => {
    const error = { code: 'XX000', message: 'snapshot failed' };
    fakeDb({ salary_entries: { data: [deletedEntryA], error: null } }, { data: null, error });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).rejects.toBe(error);
  });

  it('names the people who deleted rates and entries, asking for each id once', async () => {
    const db = fakeDb({
      salary_rates: { data: [liveRate, deletedRate], error: null },
      salary_entries: { data: [liveEntry, deletedEntryA, deletedEntryB], error: null },
      profiles: { data: [{ id: 'user-a', full_name: '  Aziz Karimov ' }, { id: 'user-b', full_name: 'Bek' }], error: null },
    });

    const result = await fetchSalaryLedger(client(), 'club-1', '2026-10-25');

    // user-a deleted a rate and an entry: one id, not two.
    expect(db.readsOf('profiles')).toEqual([[['select', ['id,full_name']], ['in', ['id', ['user-a', 'user-b']]]]]);
    expect(result.deleterNames).toEqual({ 'user-a': 'Aziz Karimov', 'user-b': 'Bek' });
  });

  it('drops deleters without a usable name', async () => {
    fakeDb({
      salary_entries: { data: [deletedEntryA, deletedEntryB, { ...deletedEntryB, id: 'entry-4', deleted_by: 'user-c' }], error: null },
      profiles: { data: [{ id: 'user-a', full_name: '   ' }, { id: 'user-b', full_name: null }, { id: 'user-c', full_name: 'Sardor' }], error: null },
    });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ deleterNames: { 'user-c': 'Sardor' } });
  });

  it('has no names when the profiles read returns nothing', async () => {
    fakeDb({ salary_entries: { data: [deletedEntryA], error: null }, profiles: { data: null, error: null } });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ deleterNames: {} });
  });

  it('does not read profiles when nothing was deleted', async () => {
    const db = fakeDb({
      salary_rates: { data: [liveRate, { id: 'rate-3' }], error: null },
      salary_entries: { data: [liveEntry, { ...liveEntry, id: 'entry-9', deleted_by: '' }], error: null },
    });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).resolves.toMatchObject({ deleterNames: {} });
    expect(db.readsOf('profiles')).toEqual([]);
  });

  it('throws a failed profiles read', async () => {
    const error = { code: '42501', message: 'profiles denied' };
    fakeDb({ salary_entries: { data: [deletedEntryA], error: null }, profiles: { data: null, error } });
    await expect(fetchSalaryLedger(client(), 'club-1', '2026-10-25')).rejects.toBe(error);
  });
});

describe('fetchSalaryEntries', () => {
  it('reads only the club entries through the date, with their deleters', async () => {
    const db = fakeDb({
      salary_entries: { data: [liveEntry, deletedEntryA], error: null },
      profiles: { data: [{ id: 'user-a', full_name: 'Aziz' }], error: null },
    });

    await expect(fetchSalaryEntries(client(), 'club-1', '2026-10-25')).resolves.toEqual({
      entries: [liveEntry, deletedEntryA],
      deleterNames: { 'user-a': 'Aziz' },
    });

    expect(db.reads.map((read) => read.table)).toEqual(['salary_entries', 'expenses', 'profiles']);
    expect(db.readsOf('salary_entries')[0]).toEqual([
      ['select', ['*']],
      ['eq', ['club_id', 'club-1']],
      ['lte', ['date', '2026-10-25']],
      ['order', ['id']],
      ['range', [0, 999]],
    ]);
    // Employees, rates and profit are unchanged by an entry, so they are not re-read.
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('marks payments the reserve or collected money paid, from their linked salary expenses (212)', async () => {
    const reserve = { ...liveEntry, id: 'entry-5', kind: 'payment' };
    const collected = { ...liveEntry, id: 'entry-6', kind: 'payment' };
    const db = fakeDb({
      salary_entries: { data: [liveEntry, reserve, collected], error: null },
      expenses: { data: [
        { id: 'expense-1', salary_entry_id: 'entry-5', paid_from_reserve: true, paid_from_collected: false },
        { id: 'expense-2', salary_entry_id: 'entry-6', paid_from_reserve: false, paid_from_collected: true },
      ], error: null },
    });
    const { entries } = await fetchSalaryEntries(client(), 'club-1', '2026-10-25');
    expect(entries).toEqual([
      liveEntry,
      { ...reserve, paid_from_reserve: true, paid_from_collected: false },
      { ...collected, paid_from_reserve: false, paid_from_collected: true },
    ]);
    expect(db.readsOf('expenses')[0]).toEqual([
      ['select', ['id, salary_entry_id, paid_from_reserve, paid_from_collected']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['category', 'salary']],
      ['lte', ['date', '2026-10-25']],
      ['or', ['paid_from_reserve.eq.true,paid_from_collected.eq.true']],
      ['order', ['id']],
      ['range', [0, 999]],
    ]);
  });

  it('keeps the entries when the marks cannot be read (no expenses access)', async () => {
    fakeDb({
      salary_entries: { data: [liveEntry], error: null },
      expenses: { data: null, error: { code: '42501', message: 'denied' } },
    });
    await expect(fetchSalaryEntries(client(), 'club-1', '2026-10-25')).resolves.toEqual({ entries: [liveEntry], deleterNames: {} });
  });

  it('reads is_advance with every column, so a database before migration 197 simply has no advances', async () => {
    const advance = { ...liveEntry, id: 'entry-7', kind: 'payment', is_advance: true };
    const db = fakeDb({ salary_entries: { data: [advance, liveEntry], error: null } });
    const { entries } = await fetchSalaryEntries(client(), 'club-1', '2026-10-25');
    // select('*') never names the column, so it cannot fail where the column is missing.
    expect(db.readsOf('salary_entries')[0]).toContainEqual(['select', ['*']]);
    expect(entries.map((entry) => isSalaryAdvance(entry))).toEqual([true, false]);
  });

  it('returns no entries and reads no profiles for an empty ledger', async () => {
    const db = fakeDb({});
    await expect(fetchSalaryEntries(client(), 'club-1', '2026-10-25')).resolves.toEqual({ entries: [], deleterNames: {} });
    expect(db.readsOf('profiles')).toEqual([]);
  });

  it('throws a failed entries read', async () => {
    const error = { code: '42501', message: 'denied' };
    fakeDb({ salary_entries: { data: null, error } });
    await expect(fetchSalaryEntries(client(), 'club-1', '2026-10-25')).rejects.toBe(error);
  });

  it('reads every page of a long ledger', async () => {
    const page = Array.from({ length: 1_000 }, (_, index) => ({ id: `entry-${index}` }));
    const calls: Call[][] = [];
    let reads = 0;
    state.db = {
      rpc: vi.fn(),
      from: vi.fn((table: string) => {
        const mine: Call[] = [];
        const chain: Record<string, unknown> = {};
        for (const method of ['select', 'eq', 'lte', 'or', 'order', 'range']) {
          chain[method] = (...args: unknown[]) => { mine.push([method, args]); return chain; };
        }
        // No payment here was paid from the reserve or collected money.
        if (table === 'expenses') {
          chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
          return chain;
        }
        calls.push(mine);
        chain.then = (resolve: (value: unknown) => unknown) => {
          reads += 1;
          return Promise.resolve({ data: reads === 1 ? page : [{ id: 'entry-last' }], error: null }).then(resolve);
        };
        return chain;
      }),
    };

    const result = await fetchSalaryEntries(client(), 'club-1', '2026-10-25');

    expect(result.entries).toHaveLength(1_001);
    expect(calls[1]).toContainEqual(['range', [1_000, 1_999]]);
    // The second page is still the same club and date window.
    expect(calls[1]).toContainEqual(['eq', ['club_id', 'club-1']]);
    expect(calls[1]).toContainEqual(['lte', ['date', '2026-10-25']]);
  });
});

/** A client for one-row reads: each `from(table)` records its chain and `maybeSingle()` resolves to `rows[table]`. */
function singleRowDb(rows: Record<string, Result>) {
  const reads: Array<{ table: string; calls: Call[] }> = [];
  const db = {
    rpc: vi.fn(),
    from: vi.fn((table: string) => {
      const calls: Call[] = [];
      reads.push({ table, calls });
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'is', 'order', 'limit']) {
        chain[method] = (...args: unknown[]) => { calls.push([method, args]); return chain; };
      }
      chain.maybeSingle = () => { calls.push(['maybeSingle', []]); return Promise.resolve(rows[table] ?? { data: null, error: null }); };
      return chain;
    }),
  };
  return { db: db as unknown as SalaryDb, reads };
}

describe('fetchSalaryPaymentRecord', () => {
  it('reads the expense\'s entry, then the entry\'s employee, both within the club', async () => {
    const { db, reads } = singleRowDb({
      expenses: { data: { salary_entry_id: 'entry-1' }, error: null },
      salary_entries: { data: { employee_id: 'emp-1' }, error: null },
    });
    await expect(fetchSalaryPaymentRecord(db, 'club-1', 'expense-1')).resolves.toEqual({ entryId: 'entry-1', employeeId: 'emp-1' });
    expect(reads).toEqual([
      { table: 'expenses', calls: [['select', ['salary_entry_id']], ['eq', ['club_id', 'club-1']], ['eq', ['id', 'expense-1']], ['maybeSingle', []]] },
      { table: 'salary_entries', calls: [['select', ['employee_id']], ['eq', ['club_id', 'club-1']], ['eq', ['id', 'entry-1']], ['maybeSingle', []]] },
    ]);
  });

  it('is null for a payment without a linked entry, or an entry without an employee', async () => {
    const unlinked = singleRowDb({ expenses: { data: { salary_entry_id: null }, error: null } });
    await expect(fetchSalaryPaymentRecord(unlinked.db, 'club-1', 'expense-1')).resolves.toBeNull();
    expect(unlinked.reads.map((read) => read.table)).toEqual(['expenses']);
    const missing = singleRowDb({ expenses: { data: null, error: null } });
    await expect(fetchSalaryPaymentRecord(missing.db, 'club-1', 'expense-1')).resolves.toBeNull();
    const noEmployee = singleRowDb({ expenses: { data: { salary_entry_id: 'entry-1' }, error: null }, salary_entries: { data: null, error: null } });
    await expect(fetchSalaryPaymentRecord(noEmployee.db, 'club-1', 'expense-1')).resolves.toBeNull();
  });

  it.each(['expenses', 'salary_entries'])('throws a failed %s read: it is not a payment without an entry', async (table) => {
    const error = { code: '42501', message: 'denied' };
    const { db } = singleRowDb({ expenses: { data: { salary_entry_id: 'entry-1' }, error: null }, [table]: { data: null, error } });
    await expect(fetchSalaryPaymentRecord(db, 'club-1', 'expense-1')).rejects.toBe(error);
  });
});

describe('the salary route\'s lookups', () => {
  it('read one row of the club by id with the named columns, and hand back the result as it is', async () => {
    const error = { code: '42703', message: 'column is_loan does not exist' };
    const { db, reads } = singleRowDb({
      salary_employees: { data: { name: 'Izzat' }, error: null },
      salary_entries: { data: null, error },
      salary_rates: { data: { effective_date: '2026-10-01' }, error: null },
      expenses: { data: { id: 'expense-1', paid_from_reserve: true }, error: null },
    });
    // The route decides what a failure means: nothing here throws.
    await expect(lookupSalaryEmployee(db, 'club-1', 'emp-1', 'name')).resolves.toEqual({ data: { name: 'Izzat' }, error: null });
    await expect(lookupSalaryEntry(db, 'club-1', 'entry-1', 'kind, is_loan')).resolves.toEqual({ data: null, error });
    await expect(lookupSalaryRate(db, 'club-1', 'rate-1', 'effective_date')).resolves.toEqual({ data: { effective_date: '2026-10-01' }, error: null });
    await expect(lookupSalaryPaymentExpense(db, 'club-1', 'entry-1')).resolves.toEqual({ data: { id: 'expense-1', paid_from_reserve: true }, error: null });
    expect(reads).toEqual([
      { table: 'salary_employees', calls: [['select', ['name']], ['eq', ['club_id', 'club-1']], ['eq', ['id', 'emp-1']], ['maybeSingle', []]] },
      { table: 'salary_entries', calls: [['select', ['kind, is_loan']], ['eq', ['club_id', 'club-1']], ['eq', ['id', 'entry-1']], ['maybeSingle', []]] },
      { table: 'salary_rates', calls: [['select', ['effective_date']], ['eq', ['club_id', 'club-1']], ['eq', ['id', 'rate-1']], ['maybeSingle', []]] },
      { table: 'expenses', calls: [['select', ['*']], ['eq', ['club_id', 'club-1']], ['eq', ['salary_entry_id', 'entry-1']], ['maybeSingle', []]] },
    ]);
  });

  it('asks the payroll RPCs\' own permission check, salary editing in the club, and hands back the answer as it is', async () => {
    const rpc = vi.fn(async () => ({ data: false, error: null }));
    await expect(lookupSalaryEditAccess({ rpc } as unknown as SalaryDb, 'club-1')).resolves.toEqual({ data: false, error: null });
    expect(rpc).toHaveBeenCalledWith('current_user_can_access_club_feature', { p_club_id: 'club-1', p_feature_key: 'salaries' });
  });

  it('finds the employee\'s newest live rate', async () => {
    const { db, reads } = singleRowDb({ salary_rates: { data: { id: 'rate-2', created_at: '2026-11-01T10:00:00Z' }, error: null } });
    await expect(lookupLatestSalaryRate(db, 'club-1', 'emp-1')).resolves.toEqual({ data: { id: 'rate-2', created_at: '2026-11-01T10:00:00Z' }, error: null });
    expect(reads[0].calls).toEqual([
      ['select', ['id, created_at']],
      ['eq', ['club_id', 'club-1']],
      ['eq', ['employee_id', 'emp-1']],
      ['is', ['deleted_at', null]],
      ['order', ['created_at', { ascending: false }]],
      ['limit', [1]],
      ['maybeSingle', []],
    ]);
  });
});
