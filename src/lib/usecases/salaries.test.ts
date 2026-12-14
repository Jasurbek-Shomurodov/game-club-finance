import { describe, expect, it, vi } from 'vitest';
import { buildSalaryOverview, EMPTY_SALARY_LEDGER } from '@/lib/calculations/salaryOverview';
import type { SalaryDb } from '@/lib/repositories/salaries';
import { loadSalaryEmployeeFiguresToday, loadSalaryEntryChanges, loadSalaryOverview } from './salaries';

type Result = { data: unknown; error: unknown };

/**
 * A server-side client: a plain object with `from` and `rpc`, no browser, no
 * `window` and no client factory, as the cookie server client or the
 * service-role client of a cron route would be.
 */
function serverClient(tables: Record<string, Result>, rpcs: Record<string, Result> = {}) {
  const from = vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    for (const method of ['select', 'eq', 'lte', 'in', 'or', 'order', 'range']) chain[method] = () => chain;
    chain.then = (resolve: (value: unknown) => unknown) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(resolve);
    chain.single = () => Promise.resolve(tables[table] ?? { data: null, error: null });
    return chain;
  });
  const rpc = vi.fn(async (name: string) => rpcs[name] ?? { data: null, error: null });
  return { db: { from, rpc } as unknown as SalaryDb, from, rpc };
}

const employee = { id: 'emp-1', club_id: 'club-1', name: 'Izzat', job_title: 'Admin', joined_on: '2026-10-01' };
const rate = { id: 'rate-1', employee_id: 'emp-1', effective_date: '2026-10-01', salary_type: 'daily', amount: 100_000, kpi_percent: 10, kpi_basis: 'overall_profit', active: true };
const payment = { id: 'entry-1', employee_id: 'emp-1', date: '2026-10-10', kind: 'payment', amount: 300_000, comment: '', payment_method: 'cash', payment_source: 'game_club', created_at: '2026-10-10T10:00:00Z' };
const deleted = { ...payment, id: 'entry-2', deleted_at: '2026-10-11T00:00:00Z', deleted_by: 'user-a' };
const monthlyBalances = [{ period_month: '2026-10-01', game_club_earned: 5_000_000, bar_earned: 0, game_club_withdrawn: 0, bar_withdrawn: 0 }];

function ledgerClient() {
  return serverClient({
    salary_employees: { data: [employee], error: null },
    salary_rates: { data: [rate], error: null },
    salary_entries: { data: [payment, deleted], error: null },
    profiles: { data: [{ id: 'user-a', full_name: 'Aziz' }], error: null },
  }, {
    get_salary_profit_snapshot: { data: { monthlyBalances, dailyGameClubIncome: [{ date: '2026-10-05', amount: 800_000 }] }, error: null },
  });
}

describe('loadSalaryOverview', () => {
  it('reads the ledger through the repository with the client it is given and computes the overview', async () => {
    const { db, rpc } = ledgerClient();
    const overview = await loadSalaryOverview(db, 'club-1', { throughDate: '2026-10-20' });

    expect(rpc).toHaveBeenCalledWith('get_salary_profit_snapshot', { p_club_id: 'club-1', p_through_date: '2026-10-20' });
    expect(overview).toEqual(buildSalaryOverview({
      employees: [employee], rates: [rate], entries: [payment, deleted], deleterNames: { 'user-a': 'Aziz' },
      monthlyProfit: monthlyBalances, dailyIncome: [{ date: '2026-10-05', amount: 800_000 }], dailyBarIncome: [],
    } as Parameters<typeof buildSalaryOverview>[0], { throughDate: '2026-10-20' }));
    expect(overview.byEmployee['emp-1'].totals.paid).toBe(300_000);
    expect(overview.byEmployee['emp-1'].totals.base).toBe(2_000_000);
    expect(overview.club.activeDue).toBe(overview.byEmployee['emp-1'].owed);
  });

  it('keeps the history scope it was asked for', async () => {
    const overview = await loadSalaryOverview(ledgerClient().db, 'club-1', { throughDate: '2026-10-20', employeeId: 'emp-1' });
    expect(overview.employeeId).toBe('emp-1');
    expect(overview.history.due).toBe(overview.byEmployee['emp-1'].balance);
  });

  it('fails closed: a failed ledger read throws instead of a partial payroll', async () => {
    const error = { code: '42501', message: 'denied' };
    const { db } = serverClient({ salary_rates: { data: null, error } });
    await expect(loadSalaryOverview(db, 'club-1', { throughDate: '2026-10-20' })).rejects.toBe(error);
  });

  it('stops before computing once a newer request replaced it', async () => {
    const overview = await loadSalaryOverview(ledgerClient().db, 'club-1', { throughDate: '2026-10-20' }, { isCurrent: () => false });
    expect(overview).toEqual(buildSalaryOverview(EMPTY_SALARY_LEDGER, { throughDate: '2026-10-20' }));
  });
});

describe('loadSalaryEntryChanges', () => {
  it('re-reads only the entries and their deleters', async () => {
    const { db, from, rpc } = ledgerClient();
    await expect(loadSalaryEntryChanges(db, 'club-1', '2026-10-20')).resolves.toEqual({
      entries: [payment, deleted], deleterNames: { 'user-a': 'Aziz' },
    });
    expect(from.mock.calls.map(([table]) => table)).toEqual(['salary_entries', 'expenses', 'profiles']);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('loadSalaryEmployeeFiguresToday (the /api/salaries payment guard, SAL-R39)', () => {
  function todayClient(clubs: Result = { data: { business_day_start_hour: 6 }, error: null }) {
    return serverClient({
      salary_employees: { data: [employee], error: null },
      salary_rates: { data: [rate], error: null },
      salary_entries: { data: [payment, deleted], error: null },
      profiles: { data: [{ id: 'user-a', full_name: 'Aziz' }], error: null },
      clubs,
    }, {
      get_salary_profit_snapshot: { data: { monthlyBalances, dailyGameClubIncome: [{ date: '2026-10-05', amount: 800_000 }] }, error: null },
    });
  }

  it('reads the club\'s business today and returns the employee\'s figures as the page computes them', async () => {
    const { db, rpc } = todayClient();
    // 03:00 in Tashkent on 21 October: a club whose day starts at 06:00 is still on 20 October.
    const figures = await loadSalaryEmployeeFiguresToday(db, 'club-1', 'emp-1', { now: new Date('2026-10-20T22:00:00Z') });
    expect(rpc).toHaveBeenCalledWith('get_salary_profit_snapshot', { p_club_id: 'club-1', p_through_date: '2026-10-20' });
    const page = await loadSalaryOverview(ledgerClient().db, 'club-1', { throughDate: '2026-10-20' });
    expect(figures).toEqual(page.byEmployee['emp-1']);
    expect(figures?.maxPayment).toBe(page.byEmployee['emp-1'].maxPayment);
  });

  it('is null for an employee the club does not have, and throws a failed read', async () => {
    expect(await loadSalaryEmployeeFiguresToday(todayClient().db, 'club-1', 'emp-9', { now: new Date('2026-10-20T12:00:00Z') })).toBeNull();
    const error = { code: 'PGRST116', message: 'no rows' };
    await expect(loadSalaryEmployeeFiguresToday(todayClient({ data: null, error }).db, 'club-1', 'emp-1')).rejects.toBe(error);
  });
});
