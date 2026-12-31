import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchShortageChargeLedger, fetchShortageChargeOfEntry, fetchShortageChargePeople, fetchShortageSalaryRows, shortageChargeErrorCode } from './shortageCharges';

type Result = { data: unknown; error: { code?: string; message?: string } | null };

/** A query builder that records its filters and answers with `result` (once per range page). */
function builder(result: Result, filters: Array<[string, unknown]>) {
  const chain: Record<string, unknown> = {};
  for (const method of ['select', 'is', 'lte', 'gte', 'or', 'order', 'in']) chain[method] = (...args: unknown[]) => { filters.push([method, args[0]]); return chain; };
  chain.eq = (column: string, value: unknown) => { filters.push([column, value]); return chain; };
  chain.range = () => Promise.resolve(result);
  chain.maybeSingle = () => Promise.resolve(result);
  chain.then = (resolve: (value: Result) => unknown) => Promise.resolve(result).then(resolve);
  return chain;
}

function client(answers: { rpc?: Result; tables?: Record<string, Result> }) {
  const filters: Record<string, Array<[string, unknown]>> = {};
  const db = {
    rpc: vi.fn((name: string, args: unknown) => {
      filters[`rpc:${name}`] = [['args', args]];
      return builder(answers.rpc ?? { data: [], error: null }, filters[`rpc:${name}`]);
    }),
    from: vi.fn((table: string) => {
      filters[table] = [];
      return builder(answers.tables?.[table] ?? { data: [], error: null }, filters[table]);
    }),
  };
  return { db: db as unknown as SupabaseClient, filters };
}

describe('fetchShortageChargeLedger', () => {
  it('reads nothing as unsupported before migration 215', async () => {
    const { db } = client({ rpc: { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.get_stock_shortage_charges' } } });
    expect(await fetchShortageChargeLedger(db, 'club', '2026-12-01', '2026-12-31', '2026-12-11')).toEqual({ supported: false, rows: [], recovered: {} });
  });

  it('throws any other failure', async () => {
    const { db } = client({ rpc: { data: null, error: { code: '42501', message: 'Only a club owner can read shortage charges.' } } });
    await expect(fetchShortageChargeLedger(db, 'club', '2026-12-01', '2026-12-31', '2026-12-11')).rejects.toMatchObject({ code: '42501' });
  });

  it('maps the rows and works out what came back of each charge, scoped to the club', async () => {
    const { db, filters } = client({
      rpc: {
        data: [{
          stock_date: '2026-12-08', product_id: 'cola', charged_units: '2', charged_value: '16000', charged_amount: '16000',
          charges: [{ charge_id: 'c1', batch_id: 'b1', salary_entry_id: 'e1', employee_id: 'izzat', employee_name: 'Izzat', basis: 'sale', units: 2, value: 16000, amount: 16000, charge_amount: 16000, entry_date: '2026-12-08', created_at: 't' }],
        }],
        error: null,
      },
      tables: {
        salary_entries: {
          data: [
            { id: 'e1', employee_id: 'izzat', date: '2026-12-08', kind: 'shortage_charge', amount: 16000, created_at: 't1' },
            { id: 'r1', employee_id: 'izzat', date: '2026-12-09', kind: 'loan_repayment', amount: 6000, loan_repaid_from: 'owner', created_at: 't2' },
          ],
          error: null,
        },
      },
    });
    const ledger = await fetchShortageChargeLedger(db, 'club', '2026-12-01', '2026-12-31', '2026-12-11');
    expect(ledger.supported).toBe(true);
    expect(ledger.rows).toEqual([{
      date: '2026-12-08', productId: 'cola', chargedUnits: 2, chargedValue: 16000, chargedAmount: 16000,
      charges: [{ chargeId: 'c1', batchId: 'b1', salaryEntryId: 'e1', employeeId: 'izzat', employeeName: 'Izzat', basis: 'sale', units: 2, value: 16000, amount: 16000, chargeAmount: 16000, entryDate: '2026-12-08', createdAt: 't' }],
    }]);
    expect(ledger.recovered).toEqual({ e1: 6000 });
    expect(filters['rpc:get_stock_shortage_charges']).toContainEqual(['args', { p_club_id: 'club', p_from: '2026-12-01', p_to: '2026-12-31' }]);
    expect(filters.salary_entries).toContainEqual(['club_id', 'club']);
    expect(filters.salary_entries).toContainEqual(['in', 'employee_id']);
  });
});

describe('fetchShortageSalaryRows', () => {
  // A bar salary paid on the 1st, a 50 000 charge on the 5th, then 80 000 repaid from salary on the 10th:
  // 50 000 of it pays the shortage (dated the 10th), the rest the older loan.
  const entries = [
    { id: 'l1', employee_id: 'izzat', date: '2026-11-20', kind: 'loan', amount: 30_000, created_at: 't0' },
    { id: 'p1', employee_id: 'izzat', date: '2026-12-01', kind: 'payment', amount: 1_000_000, payment_source: 'bar', created_at: 't1' },
    { id: 'c1', employee_id: 'izzat', date: '2026-12-05', kind: 'shortage_charge', amount: 50_000, created_at: 't2' },
    { id: 'r1', employee_id: 'izzat', date: '2026-12-10', kind: 'loan_repayment', amount: 80_000, loan_repaid_from: 'salary', created_at: 't3' },
  ];

  it('reads the club\'s live salary repayments, then their employees\' debts and payments, through the end date', async () => {
    const { db, filters } = client({ tables: { salary_entries: { data: entries, error: null } } });
    expect(await fetchShortageSalaryRows(db, 'club', '2026-12-01', '2026-12-31')).toEqual([{ date: '2026-12-10', amount: 50_000, payment_source: 'bar' }]);
    // The second read (the entries) is the one left recorded.
    expect(filters.salary_entries).toEqual(expect.arrayContaining([['club_id', 'club'], ['in', 'employee_id'], ['is', 'deleted_at'], ['lte', 'date']]));
    // Outside the range: nothing.
    expect(await fetchShortageSalaryRows(db, 'club', '2026-11-01', '2026-11-30')).toEqual([]);
  });

  it('reads nothing with no salary repayment, an empty range, or a database before loan_repaid_from', async () => {
    const none = client({ tables: { salary_entries: { data: [], error: null } } });
    expect(await fetchShortageSalaryRows(none.db, 'club', '2026-12-01', '2026-12-31')).toEqual([]);
    expect(none.db.from).toHaveBeenCalledTimes(1);
    expect(await fetchShortageSalaryRows(none.db, 'club', '2026-12-31', '2026-12-01')).toEqual([]);
    const old = client({ tables: { salary_entries: { data: null, error: { code: '42703', message: 'column salary_entries.loan_repaid_from does not exist' } } } });
    expect(await fetchShortageSalaryRows(old.db, 'club', '2026-12-01', '2026-12-31')).toEqual([]);
  });

  it('throws any other failure, so no profit leaves out a shortage repaid from salary', async () => {
    const { db } = client({ tables: { salary_entries: { data: null, error: { code: '42501', message: 'permission denied' } } } });
    await expect(fetchShortageSalaryRows(db, 'club', '2026-12-01', '2026-12-31')).rejects.toMatchObject({ code: '42501' });
  });
});

describe('fetchShortageChargePeople', () => {
  it('offers the club\'s active employees who joined by today, with their absences on the charged days, those who came first', async () => {
    const { db, filters } = client({
      tables: {
        salary_employees: {
          data: [
            { id: 'izzat', name: 'Izzat', joined_on: '2026-01-01', deleted_at: null },
            { id: 'amir', name: 'Amir', joined_on: '2026-01-01', deleted_at: null },
            { id: 'bobur', name: 'Bobur', joined_on: '2026-01-01', deleted_at: null },
            { id: 'aziz', name: 'Aziz', joined_on: '2026-01-01', deleted_at: null },
            { id: 'later', name: 'Later', joined_on: '2026-12-20', deleted_at: null },
            { id: 'off', name: 'Off', joined_on: '2026-01-01', deleted_at: null },
          ],
          error: null,
        },
        salary_rates: {
          data: [
            { id: 'r1', employee_id: 'izzat', effective_date: '2026-01-01', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r2', employee_id: 'amir', effective_date: '2026-01-01', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r6', employee_id: 'bobur', effective_date: '2026-01-01', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r7', employee_id: 'aziz', effective_date: '2026-01-01', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r3', employee_id: 'later', effective_date: '2026-12-20', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r4', employee_id: 'off', effective_date: '2026-01-01', active: true, amount: 1, salary_type: 'daily', kpi_percent: 0 },
            { id: 'r5', employee_id: 'off', effective_date: '2026-12-01', active: false, amount: 1, salary_type: 'daily', kpi_percent: 0 },
          ],
          error: null,
        },
        salary_entries: { data: [{ employee_id: 'izzat', date: '2026-12-08' }, { employee_id: 'izzat', date: '2026-12-09' }, { employee_id: 'aziz', date: '2026-12-02' }], error: null },
      },
    });
    expect(await fetchShortageChargePeople(db, 'club', ['2026-12-08', '2026-12-02'], '2026-12-11')).toEqual([
      { id: 'amir', name: 'Amir', joinedOn: '2026-01-01', absentDates: [] },
      { id: 'bobur', name: 'Bobur', joinedOn: '2026-01-01', absentDates: [] },
      { id: 'aziz', name: 'Aziz', joinedOn: '2026-01-01', absentDates: ['2026-12-02'] },
      { id: 'izzat', name: 'Izzat', joinedOn: '2026-01-01', absentDates: ['2026-12-08'] },
    ]);
    for (const table of ['salary_employees', 'salary_rates', 'salary_entries']) expect(filters[table]).toContainEqual(['club_id', 'club']);
  });
});

describe('fetchShortageChargeOfEntry', () => {
  it('is null before migration 215 or when the entry has no charge', async () => {
    expect(await fetchShortageChargeOfEntry(client({ tables: { stock_shortage_charges: { data: null, error: { code: 'PGRST205', message: 'Could not find the table public.stock_shortage_charges' } } } }).db, 'club', 'e1')).toBeNull();
    expect(await fetchShortageChargeOfEntry(client({ tables: { stock_shortage_charges: { data: null, error: null } } }).db, 'club', 'e1')).toBeNull();
  });

  it('reads the charge\'s lines with their product names', async () => {
    const { db } = client({
      tables: {
        stock_shortage_charges: { data: { id: 'c1', basis: 'cost', amount: '9000' }, error: null },
        stock_shortage_charge_lines: { data: [{ stock_date: '2026-12-08', product_id: 'cola', units: '2', unit_price: '4500', amount: '9000' }], error: null },
        products: { data: [{ id: 'cola', name: 'Cola' }], error: null },
      },
    });
    expect(await fetchShortageChargeOfEntry(db, 'club', 'e1')).toEqual({
      basis: 'cost', amount: 9000,
      lines: [{ date: '2026-12-08', productId: 'cola', productName: 'Cola', units: 2, unitPrice: 4500, amount: 9000 }],
    });
  });

  it('says what an ingredient is counted in, and nothing for pieces (263)', async () => {
    const line = (product_id: string) => ({ stock_date: '2026-12-08', product_id, units: '2', unit_price: '10', amount: '20' });
    const { db, filters } = client({
      tables: {
        stock_shortage_charges: { data: { id: 'c1', basis: 'cost', amount: '40' }, error: null },
        stock_shortage_charge_lines: { data: [line('cola'), line('sugar')], error: null },
        products: { data: [{ id: 'cola', name: 'Cola', unit: 'pcs' }, { id: 'sugar', name: 'Sugar', unit: 'g' }], error: null },
      },
    });
    const charge = await fetchShortageChargeOfEntry(db, 'club', 'e1');
    expect(charge?.lines[0]).not.toHaveProperty('unit');
    expect(charge?.lines[1]).toMatchObject({ productName: 'Sugar', unit: 'g' });
    expect(JSON.stringify(filters.products)).toContain('club');
  });
});

describe('shortageChargeErrorCode', () => {
  it('maps each refusal of charge_stock_shortage to a stable code', () => {
    expect(shortageChargeErrorCode({ code: '23514', hint: 'not_a_shortage' })).toBe('not_a_shortage');
    expect(shortageChargeErrorCode({ code: '23514', hint: 'shortage_overcharged' })).toBe('overcharged');
    expect(shortageChargeErrorCode({ code: '23514', hint: 'shortage_shares_too_large' })).toBe('shares_too_large');
    expect(shortageChargeErrorCode({ code: '23514', hint: 'shortage_share_too_small' })).toBe('share_too_small');
    expect(shortageChargeErrorCode({ code: '23514', hint: 'employee_not_active' })).toBe('employee_not_active');
    expect(shortageChargeErrorCode({ code: '42501', message: 'Only a club owner can charge a shortage to an employee.' })).toBe('forbidden');
    expect(shortageChargeErrorCode({ code: 'P0001', message: 'This request has already been used for a different entry.' })).toBe('request_conflict');
    expect(shortageChargeErrorCode({ code: 'P0001', message: 'Employee does not belong to this club.' })).toBe('employee_not_found');
    expect(shortageChargeErrorCode({ code: 'P0001', message: 'Invalid shortage charge.' })).toBe('invalid');
    expect(shortageChargeErrorCode({ code: 'PGRST202', message: 'Could not find the function public.charge_stock_shortage' })).toBe('migration_required');
    expect(shortageChargeErrorCode({ code: 'XX000', message: 'boom' })).toBe('failed');
  });
});
