import { describe, expect, it } from 'vitest';
import { absentDates, applySalaryPaymentChanges, calculateSalaries, combineSalaryMonths, countsAsSalaryPaid, dailyBasePay, employeeLoans, isEmployeeLoan, isShortageCharge, deactivatedFrom, deactivationCancelsRates, displayedRate, earliestActivationDate, earliestDeactivationDate, employeeStatus, isSalaryAdvance, maxSalaryPayment, rateInForce, salaryAdvanceOutstanding, salaryAdvancesPaid, salaryBalance, salaryBalanceAfterPayment, salaryBalanceLimits, salaryCashOutForMonth, salaryPaymentCap, salaryEarnings, salaryExpensesOfEntries, salaryPaymentsBySource, salaryOwed, salaryRunningBalances, scheduledDeactivation, settledSalaryBalance, shownSalaryBalance, canDeleteSalaryRate, type SalaryEmployee, type SalaryEntry, type SalaryRate } from './salaries';
import { formatCurrency } from '@/lib/formatters';

const employee: SalaryEmployee = { id: 'one', club_id: 'club', name: 'Employee', job_title: '', joined_on: '2026-09-01' };
const rate: SalaryRate = { id: 'rate', employee_id: 'one', effective_date: '2026-09-01', salary_type: 'daily', amount: 100, kpi_percent: 10, active: true };
function entry(kind: SalaryEntry['kind'], amount: number, date = '2026-09-10'): SalaryEntry {
  return { id: kind, employee_id: 'one', date, kind, amount, comment: '', payment_method: kind === 'payment' ? 'cash' : null, payment_source: kind === 'payment' ? 'game_club' : null, created_at: '' };
}
const profit = (earned: number, month = '2026-09') => ({ period_month: `${month}-01`, game_club_earned: earned, bar_earned: 0, game_club_withdrawn: 0, bar_withdrawn: 0 });
function calculate(overrides: Partial<Parameters<typeof calculateSalaries>[0]> = {}) {
  return calculateSalaries({ employees: [employee], rates: [rate], entries: [], monthlyProfit: [profit(12000)], throughDate: '2026-09-10', ...overrides });
}

describe('salary accrual and owner profit after all salary costs', () => {
  it('solves KPI after base AND KPI costs, independently of owner withdrawals', () => {
    const row = calculate({ monthlyProfit: [{ ...profit(12000), game_club_withdrawn: 8000 }] }).one[0];
    expect(row).toMatchObject({ base: 1000, kpi: 1000, kpiProfit: 10000, earned: 2000, balance: 2000 });
  });
  it('records payment once against balance without changing KPI even across months', () => {
    const original = calculate().one[0];
    const paid = calculate({ entries: [entry('payment', 500)], monthlyProfit: [profit(11500)] }).one[0];
    expect(paid.kpi).toBe(original.kpi);
    expect(paid.balance).toBe(1500);
    const later = calculate({ throughDate: '2026-10-01', entries: [entry('payment', 500, '2026-10-01')], monthlyProfit: [profit(12000), profit(-500, '2026-10')] }).one;
    expect(later[0].paid).toBe(0);
    expect(later[1]).toMatchObject({ base: 100, paid: 500, kpi: 0, balance: -400 });
  });
  it('a "did not come" day earns no base pay, and a deleted one restores it', () => {
    const absent = calculate({ entries: [entry('absence', 0, '2026-09-05')], monthlyProfit: [profit(0)] }).one[0];
    expect(absent).toMatchObject({ base: 900, earned: 900 });
    const deleted = calculate({ entries: [{ ...entry('absence', 0, '2026-09-05'), deleted_at: '2026-09-06' }], monthlyProfit: [profit(0)] }).one[0];
    expect(deleted.base).toBe(1000);
    const monthly = calculate({ rates: [{ ...rate, salary_type: 'monthly', amount: 3000, kpi_percent: 0 }], entries: [entry('absence', 0, '2026-09-02'), entry('absence', 0, '2026-09-20')], monthlyProfit: [] }).one[0];
    expect(monthly.base).toBe(900); // 10 days of 100, one absent; the 20th is after the through date
  });
  it('a "did not come" day earns no profit KPI either', () => {
    // Base 900 for 9 paid days; profit 12000 - 900 = 11100; share 10% * 9/10 = 9%.
    const row = calculate({ entries: [entry('absence', 0, '2026-09-05')] }).one[0];
    expect(row.effectiveKpiPercent).toBe(9);
    expect(row.kpi).toBe(Math.round(11100 / 1.09 * 0.09 * 100) / 100);
    expect(row.kpiByDay['2026-09-05']).toBeUndefined();
  });
  it('lists only live absences of the employee', () => {
    const other = { ...entry('absence', 0, '2026-09-03'), employee_id: 'two' };
    expect([...absentDates([entry('absence', 0, '2026-09-02'), entry('fine', 50, '2026-09-04'), other], 'one')]).toEqual(['2026-09-02']);
    expect(dailyBasePay(employee, [rate], '2026-09-02', new Set(['2026-09-02']))).toBeUndefined();
  });
  it('bonuses add and fines deduct, including the effect on after-salary profit', () => {
    const row = calculate({ entries: [entry('bonus', 300), entry('fine', 80)] }).one[0];
    expect(row).toMatchObject({ base: 1000, bonus: 300, fine: 80, kpi: 980, earned: 2200 });
  });
  it('uses a common remaining-profit base for multiple employees', () => {
    const second = { ...employee, id: 'two' };
    const rows = calculate({ employees: [employee, second], rates: [rate, { ...rate, id: 'r2', employee_id: 'two', kpi_percent: 20 }], monthlyProfit: [profit(15000)] });
    expect(rows.one[0]).toMatchObject({ base: 1000, kpi: 1000, kpiProfit: 10000 });
    expect(rows.two[0]).toMatchObject({ base: 1000, kpi: 2000, kpiProfit: 10000 });
  });
  it('prorates monthly salary using actual month length, including leap February', () => {
    const rows = calculate({ employees: [{ ...employee, joined_on: '2024-02-15' }], rates: [{ ...rate, effective_date: '2024-02-15', salary_type: 'monthly', amount: 2900, kpi_percent: 0 }], throughDate: '2024-02-29', monthlyProfit: [] }).one;
    expect(rows[0].base).toBe(1500);
  });
  it('preserves earlier rates and stops/restarts accrual on effective dates', () => {
    const rows = calculate({ rates: [rate, { ...rate, id: '2', effective_date: '2026-09-05', amount: 200, kpi_percent: 20 }, { ...rate, id: '3', effective_date: '2026-09-08', active: false }, { ...rate, id: '4', effective_date: '2026-09-10', amount: 300, kpi_percent: 0 }] }).one;
    expect(rows[0].base).toBe(1300); // 4*100 + 3*200 + 1*300
    expect(rows[0].effectiveKpiPercent).toBe(10); // (4*10 + 3*20) / 10
  });
  it('weights KPI for mid-month joining and ignores future payments', () => {
    const row = calculate({ employees: [{ ...employee, joined_on: '2026-09-06' }], rates: [{ ...rate, effective_date: '2026-09-06' }], entries: [entry('payment', 999, '2026-09-11')] }).one[0];
    expect(row).toMatchObject({ base: 500, effectiveKpiPercent: 5, paid: 0 });
  });
  it('does not accrue KPI on a loss and preserves overpayments as credit', () => {
    const rows = calculate({ monthlyProfit: [profit(-2000)], entries: [entry('payment', 1500)] }).one;
    expect(rows[0].kpi).toBe(0);
    expect(salaryBalance(rows)).toBe(-500);
  });
  it('carries balances across months without using another month profit for KPI', () => {
    const rows = calculate({ throughDate: '2026-10-02', monthlyProfit: [profit(14000), profit(0, '2026-10')] }).one;
    expect(rows[0]).toMatchObject({ base: 3000, kpi: 1000 });
    expect(rows[1]).toMatchObject({ base: 200, kpi: 0 });
    expect(salaryBalance(rows)).toBe(4200);
  });
  it('charges a bonus or fine of a month without active days to the employee\'s last group', () => {
    const left: SalaryEmployee = { ...employee, id: 'two', name: 'Left' };
    const rates = [rate, { ...rate, id: 'left', employee_id: 'two', kpi_percent: 0 }, { ...rate, id: 'left-off', employee_id: 'two', effective_date: '2026-09-10', active: false }];
    const october = { employees: [employee, left], rates, monthlyProfit: [profit(0), profit(12000, '2026-10')], throughDate: '2026-10-10' };
    const baseline = calculateSalaries({ ...october, entries: [] }).one[1];
    expect(baseline).toMatchObject({ base: 1000, kpi: 1000 });
    const bonus = { ...entry('bonus', 1100, '2026-10-05'), employee_id: 'two' };
    const withBonus = calculateSalaries({ ...october, entries: [bonus] });
    expect(withBonus.one[1]).toMatchObject({ kpi: 900, kpiProfit: 9000 });
    expect(withBonus.two[1]).toMatchObject({ base: 0, bonus: 1100, kpi: 0, balance: 1100 });
    const withFine = calculateSalaries({ ...october, entries: [{ ...entry('fine', 1100, '2026-10-05'), employee_id: 'two' }] });
    expect(withFine.one[1].kpi).toBe(1100);
  });
  it('leaves other groups alone when a month without active days has a bonus', () => {
    const left: SalaryEmployee = { ...employee, id: 'two', name: 'Left' };
    const rates = [rate, { ...rate, id: 'left', employee_id: 'two', kpi_percent: 0, kpi_game_club: false }, { ...rate, id: 'left-off', employee_id: 'two', effective_date: '2026-09-10', active: false, kpi_game_club: false }];
    const october = { employees: [employee, left], rates, monthlyProfit: [profit(0), profit(12000, '2026-10')], throughDate: '2026-10-10' };
    const bonus = { ...entry('bonus', 1100, '2026-10-05'), employee_id: 'two' };
    expect(calculateSalaries({ ...october, entries: [bonus] }).one[1].kpi).toBe(calculateSalaries({ ...october, entries: [] }).one[1].kpi);
  });
  it('handles no employees and no income', () => {
    expect(calculate({ employees: [], rates: [] })).toEqual({});
    expect(calculate({ monthlyProfit: [] }).one[0]).toMatchObject({ base: 1000, kpi: 0 });
  });
  it('adds every employee month together for the club-wide history', () => {
    const second = { ...employee, id: 'two' };
    const rows = calculate({ throughDate: '2026-10-02', employees: [employee, second], rates: [rate, { ...rate, id: 'r2', employee_id: 'two' }], entries: [entry('payment', 500)] });
    const combined = combineSalaryMonths(rows);
    expect(combined.map((month) => month.month)).toEqual(['2026-09', '2026-10']);
    expect(combined[0].base).toBe(rows.one[0].base + rows.two[0].base);
    expect(combined[0].paid).toBe(500);
    expect(salaryBalance(combined)).toBe(salaryBalance(rows.one) + salaryBalance(rows.two));
    expect(combineSalaryMonths({})).toEqual([]);
  });
  it('keeps future employees at zero without reducing current employees KPI', () => {
    const upcoming = { ...employee, id:'future', joined_on:'2026-10-01' };
    const futureRate = { ...rate, id:'future-rate', employee_id:'future', effective_date:'2026-10-01' };
    const rows = calculate({employees:[employee,upcoming],rates:[rate,futureRate]});
    expect(salaryBalance(rows.future)).toBe(0);
    expect(rows.one).toEqual(calculate().one);
    const started = calculate({employees:[upcoming], rates:[futureRate],throughDate:'2026-10-01',monthlyProfit:[]});
    expect(salaryBalance(started.future)).toBe(100);
  });

  it('supports KPI-only employees with zero daily or monthly base salary', () => {
    for (const salary_type of ['daily', 'monthly'] as const) {
      const row = calculate({ rates: [{ ...rate, salary_type, amount: 0 }], monthlyProfit: [profit(11000)] }).one[0];
      expect(row).toMatchObject({ base: 0, kpi: 1000, kpiProfit: 10000, earned: 1000, balance: 1000 });
    }
  });

  it('excludes deleted entries and rates without removing audit history', () => {
    const deleted_at = '2026-09-10T12:00:00Z';
    const rows = calculate({rates:[rate,{...rate,id:'deleted',effective_date:'2026-09-05',amount:9999,deleted_at}],entries:[{...entry('bonus',500),deleted_at},{...entry('fine',200),deleted_at},{...entry('payment',500),deleted_at}]});
    expect(rows).toEqual(calculate());
  });

});

it('keeps the final live rate available for editing, ignoring deleted history and other staff',()=>{
 expect(canDeleteSalaryRate([rate],rate)).toBe(false);
 expect(canDeleteSalaryRate([rate,{...rate,id:'deleted',deleted_at:'2026-09-24'},{...rate,id:'other',employee_id:'two'}],rate)).toBe(false);
 expect(canDeleteSalaryRate([rate,{...rate,id:'replacement'}],rate)).toBe(true);
});

describe('KPI basis and profit pools', () => {
  const mixed = { ...profit(12000), bar_earned: 6000, game_club_withdrawn: 4000, bar_withdrawn: 1000 };
  it('takes KPI from the ticked pool only', () => {
    const gameClub = calculate({ rates: [{ ...rate, kpi_game_club: true, kpi_bar: false }], monthlyProfit: [mixed] }).one[0];
    const bar = calculate({ rates: [{ ...rate, kpi_game_club: false, kpi_bar: true }], monthlyProfit: [mixed] }).one[0];
    const both = calculate({ monthlyProfit: [mixed] }).one[0];
    expect(gameClub).toMatchObject({ kpi: 1000, kpiProfit: 10000 });
    expect(bar).toMatchObject({ kpi: 454.55, kpiProfit: 4545.45 });
    expect(both.kpi).toBe(1545.45);
  });
  it('adds back only salary payments paid from the ticked pools', () => {
    const payment = { ...entry('payment', 500), payment_source: 'bar' };
    const gameClub = calculate({ rates: [{ ...rate, kpi_bar: false }], entries: [payment], monthlyProfit: [profit(12000)] }).one[0];
    expect(gameClub.kpi).toBe(1000);
  });
  it('does not deduct investment expenses from overall-profit KPI, only every other expense', () => {
    // 12000 earned already has 3000 of investments (game club) and 500 (bar) taken off.
    const invested = { ...mixed, game_club_investments: 3000, bar_investments: 500 };
    expect(calculate({ rates: [{ ...rate, kpi_bar: false }], monthlyProfit: [invested] }).one[0]).toMatchObject({ kpi: 1272.73, kpiProfit: 12727.27 });
    expect(calculate({ rates: [{ ...rate, kpi_game_club: false }], monthlyProfit: [invested] }).one[0]).toMatchObject({ kpi: 500, kpiProfit: 5000 });
    expect(calculate({ rates: [{ ...rate, kpi_basis: 'owner_profit' }], monthlyProfit: [invested] }).one[0].kpi).toBe(500);
    expect(applySalaryPaymentChanges([invested], [], [entry('payment', 500)])[0]).toMatchObject({ game_club_earned: 11500, game_club_investments: 3000 });
  });
  it('does not let a purchase the owner reserve paid lower profit before payroll (156)', () => {
    // Same base as investments: the reserve paid 3000 (game club) and 500 (bar), so they come back.
    const reservePaid = { ...mixed, game_club_reserve_paid: 3000, bar_reserve_paid: 500 };
    expect(calculate({ rates: [{ ...rate, kpi_bar: false }], monthlyProfit: [reservePaid] }).one[0]).toMatchObject({ kpi: 1272.73, kpiProfit: 12727.27 });
    expect(calculate({ rates: [{ ...rate, kpi_game_club: false }], monthlyProfit: [reservePaid] }).one[0]).toMatchObject({ kpi: 500, kpiProfit: 5000 });
  });
  it('owner profit basis is a percentage of what the owner withdrew from the ticked pools', () => {
    const base = { ...rate, kpi_basis: 'owner_profit' as const };
    expect(calculate({ rates: [base], monthlyProfit: [mixed] }).one[0]).toMatchObject({ kpi: 500, kpiProfit: 5000 });
    expect(calculate({ rates: [{ ...base, kpi_bar: false }], monthlyProfit: [mixed] }).one[0].kpi).toBe(400);
    expect(calculate({ rates: [{ ...base, kpi_game_club: false }], monthlyProfit: [mixed] }).one[0].kpi).toBe(100);
    expect(calculate({ rates: [base], monthlyProfit: [profit(12000)] }).one[0].kpi).toBe(0);
  });
  it('keeps groups with different bases independent', () => {
    const second = { ...employee, id: 'two' };
    const rows = calculate({
      employees: [employee, second],
      rates: [rate, { ...rate, id: 'r2', employee_id: 'two', kpi_percent: 20, kpi_basis: 'owner_profit' }],
      monthlyProfit: [mixed],
    });
    expect(rows.one[0].kpi).toBe(1545.45);
    expect(rows.two[0].kpi).toBe(1000);
  });
});

describe('Game Club income KPI basis', () => {
  const income = { ...rate, amount: 0, kpi_basis: 'game_club_income' as const, kpi_game_club: true, kpi_bar: false };
  const days = [{ date: '2026-09-01', amount: 5000000 }, { date: '2026-09-02', amount: 2000000 }, { date: '2026-09-10', amount: 3000000 }, { date: '2026-09-11', amount: 9000000 }];
  it('pays the percentage of each day income on that day, before any expense', () => {
    const row = calculate({ rates: [income], dailyIncome: days, monthlyProfit: [profit(-50000000)] }).one[0];
    expect(row).toMatchObject({ kpi: 1000000, kpiProfit: 10000000, earned: 1000000 });
    expect(row.kpiByDay).toEqual({ '2026-09-01': 500000, '2026-09-02': 200000, '2026-09-10': 300000 });
  });
  it('pays no income KPI on a day the employee did not come', () => {
    const row = calculate({ rates: [income], dailyIncome: days, entries: [entry('absence', 0, '2026-09-01')], monthlyProfit: [] }).one[0];
    expect(row.kpi).toBe(500000);
    expect(row.kpiByDay).toEqual({ '2026-09-02': 200000, '2026-09-10': 300000 });
  });
  it('counts only active days of the income rate and is not shared with profit groups', () => {
    const second = { ...employee, id: 'two' };
    const rows = calculate({
      employees: [employee, second],
      rates: [{ ...income, effective_date: '2026-09-02' }, { ...rate, id: 'r2', employee_id: 'two' }],
      dailyIncome: days,
      monthlyProfit: [profit(12000)],
    });
    expect(rows.one[0].kpi).toBe(500000);
    expect(rows.two[0]).toMatchObject({ base: 1000, kpi: 1000, kpiProfit: 10000 });
  });
  it('earns nothing on a day whose discounts exceed its income, without touching other days', () => {
    // Migration 147 nets Game Club discounts out of each day, so a day can be negative.
    const net = [{ date: '2026-09-01', amount: 4705000 }, { date: '2026-09-02', amount: -295000 }];
    const row = calculate({ rates: [income], dailyIncome: net, monthlyProfit: [profit(0)] }).one[0];
    expect(row.kpi).toBe(470500);
    expect(row.kpiByDay).toEqual({ '2026-09-01': 470500 });
  });
  it('earns nothing without income data, so older databases show no income KPI', () => {
    expect(calculate({ rates: [income] }).one[0].kpi).toBe(0);
  });
});

describe('rate in force and employee status', () => {
  const rates: SalaryRate[] = [
    { ...rate, id: 'old', effective_date: '2026-09-01' },
    { ...rate, id: 'new', effective_date: '2026-09-20', active: false },
    { ...rate, id: 'gone', effective_date: '2026-09-15', deleted_at: '2026-09-16T00:00:00Z' },
    { ...rate, id: 'other', employee_id: 'two', effective_date: '2026-10-05' },
  ];
  it('picks the latest live rate effective on the date', () => {
    expect(rateInForce(rates, 'one', '2026-09-16')?.id).toBe('old');
    expect(rateInForce(rates, 'one', '2026-09-20')?.id).toBe('new');
    expect(rateInForce(rates, 'two', '2026-09-20')).toBeUndefined();
  });
  it('shows the first future rate for staff who have not started', () => {
    expect(displayedRate(rates, 'two', '2026-09-20')?.id).toBe('other');
    expect(displayedRate(rates, 'one', '2026-09-16')?.id).toBe('old');
    expect(displayedRate(rates, 'nobody', '2026-09-16')).toBeUndefined();
  });
  it('finds a future deactivation and ignores one that already happened', () => {
    expect(scheduledDeactivation(rates, 'one', '2026-09-16')).toBe('2026-09-20');
    expect(scheduledDeactivation(rates, 'one', '2026-09-20')).toBeUndefined();
    expect(scheduledDeactivation([...rates, { ...rate, id: 'raise', effective_date: '2026-09-18' }], 'one', '2026-09-16')).toBeUndefined();
    expect(scheduledDeactivation(rates, 'two', '2026-09-20')).toBeUndefined();
  });
  it('allows activating from the start of the current inactive stretch', () => {
    // 'one' is active from 09-01 and inactive from 09-20.
    expect(earliestActivationDate(employee, rates, '2026-09-24')).toBe('2026-09-20');
    expect(earliestActivationDate({ ...employee, id: 'nobody' }, rates, '2026-09-24')).toBe('2026-09-01');
  });
  it('allows deactivating from the first rate past later salary changes', () => {
    const raised = [...rates, { ...rate, id: 'raise', effective_date: '2026-09-25' }];
    expect(earliestDeactivationDate(employee, rates)).toBe('2026-09-01');
    expect(earliestDeactivationDate(employee, raised)).toBe('2026-09-01');
    expect(earliestDeactivationDate({ ...employee, joined_on: '2026-09-05' }, rates)).toBe('2026-09-05');
    expect(earliestDeactivationDate(employee, rates.map((r) => ({ ...r, effective_date: '2026-09-03' })))).toBe('2026-09-03');
    expect(earliestDeactivationDate({ ...employee, id: 'nobody' }, rates)).toBe('2026-09-01');
    expect(deactivationCancelsRates(raised, 'one', '2026-09-24')).toBe(true);
    expect(deactivationCancelsRates(raised, 'one', '2026-09-25')).toBe(false);
    expect(deactivationCancelsRates(rates, 'one', '2026-09-10')).toBe(false);
  });
  it('dates a deactivation from the start of the inactive stretch in force', () => {
    const repeated = [...rates, { ...rate, id: 'still-off', effective_date: '2026-09-22', active: false }];
    expect(deactivatedFrom(repeated, 'one', '2026-09-19')).toBeUndefined();
    expect(deactivatedFrom(repeated, 'one', '2026-09-23')).toBe('2026-09-20');
    expect(deactivatedFrom([...repeated, { ...rate, id: 'back', effective_date: '2026-09-23' }], 'one', '2026-09-24')).toBeUndefined();
    expect(deactivatedFrom(rates, 'two', '2026-09-20')).toBeUndefined();
  });
  it('classifies upcoming, active and inactive employees', () => {
    const future = { ...employee, id: 'two', joined_on: '2026-10-05' };
    expect(employeeStatus(future, displayedRate(rates, 'two', '2026-09-20'), '2026-09-20')).toBe('upcoming');
    expect(employeeStatus(employee, displayedRate(rates, 'one', '2026-09-16'), '2026-09-16')).toBe('active');
    expect(employeeStatus(employee, displayedRate(rates, 'one', '2026-09-20'), '2026-09-20')).toBe('inactive');
    expect(employeeStatus(employee, undefined, '2026-09-20')).toBe('inactive');
  });
});

describe('earnings split', () => {
  it('adds fixed pay and KPI across months, leaving out bonuses, fines and payments', () => {
    const month = { month: '2026-09', base: 100.5, bonus: 40, fine: 10, kpi: 20.25, paid: 50, earned: 150.75, balance: 100.75, kpiProfit: 0, effectiveKpiPercent: 0, kpiByDay: {} };
    expect(salaryEarnings([month, { ...month, month: '2026-10', base: 200 }])).toMatchObject({ base: 300.5, kpi: 40.5 });
    expect(salaryEarnings([])).toEqual({ base: 0, kpi: 0, bonus: 0, fine: 0, earned: 0, paid: 0 });
  });
});

describe('salary payments by source', () => {
  it('splits live payments through the date by source and skips bonuses, fines and deleted rows', () => {
    const rows: SalaryEntry[] = [
      { ...entry('payment', 100), id: 'a' },
      { ...entry('payment', 40.5), id: 'b', payment_source: 'bar' },
      { ...entry('payment', 7), id: 'c', deleted_at: '2026-09-11T00:00:00Z' },
      { ...entry('payment', 9, '2026-09-20'), id: 'd' },
      { ...entry('bonus', 50), id: 'e' },
    ];
    expect(salaryPaymentsBySource(rows, '2026-09-15')).toEqual({ one: { game_club: 100, bar: 40.5 } });
    expect(salaryPaymentsBySource([], '2026-09-15')).toEqual({});
  });
});

describe('applying salary payment changes to loaded profit', () => {
  const payment = (id: string, amount: number, source: 'game_club' | 'bar', date = '2026-09-10', deleted = false): SalaryEntry => ({
    ...entry('payment', amount, date), id, payment_source: source, deleted_at: deleted ? '2026-09-11T00:00:00Z' : null,
  });
  it('lowers earned cash for new payments and restores it for deleted ones', () => {
    const before = [payment('a', 300, 'bar')];
    const after = [payment('a', 300, 'bar', '2026-09-10', true), payment('b', 500, 'game_club'), { ...entry('bonus', 50), id: 'c' }];
    expect(applySalaryPaymentChanges([profit(12000)], before, after)).toEqual([{ ...profit(11500), bar_earned: 300 }]);
  });
  it('adds a month row when the payment month has none and keeps rows untouched without changes', () => {
    const rows = [profit(12000)];
    expect(applySalaryPaymentChanges(rows, [], [payment('a', 200, 'bar', '2026-10-02')])).toEqual([profit(12000), { ...profit(0, '2026-10'), bar_earned: -200 }]);
    expect(applySalaryPaymentChanges(rows, [payment('a', 1, 'bar')], [payment('a', 1, 'bar')])).toBe(rows);
  });
  it('keeps KPI identical to a full reload after a payment', () => {
    const loaded = calculate().one[0];
    const patched = calculate({ entries: [entry('payment', 500)], monthlyProfit: applySalaryPaymentChanges([profit(12000)], [], [entry('payment', 500)]) }).one[0];
    expect(patched.kpi).toBe(loaded.kpi);
    expect(patched.balance).toBe(loaded.balance - 500);
  });
});

describe('dailyBasePay', () => {
  it('pays the rate in force each day, so a raise counts from its effective date', () => {
    const raise: SalaryRate = { ...rate, id: 'raise', effective_date: '2026-09-15', amount: 140 };
    expect(dailyBasePay(employee, [rate, raise], '2026-09-14')).toBe(100);
    expect(dailyBasePay(employee, [rate, raise], '2026-09-15')).toBe(140);
    expect(dailyBasePay(employee, [rate, { ...raise, deleted_at: '2026-09-20T00:00:00Z' }], '2026-09-20')).toBe(100);
  });

  it('splits a monthly rate over the days of that month', () => {
    const monthly: SalaryRate = { ...rate, salary_type: 'monthly', amount: 3_000_000 };
    expect(dailyBasePay(employee, [monthly], '2026-09-10')).toBe(100_000);
    expect(dailyBasePay(employee, [monthly], '2026-10-10')).toBe(96_774.19);
  });

  it('pays nothing before joining or while inactive', () => {
    expect(dailyBasePay({ ...employee, joined_on: '2026-09-05' }, [rate], '2026-09-04')).toBeUndefined();
    expect(dailyBasePay(employee, [rate, { ...rate, id: 'off', effective_date: '2026-09-10', active: false }], '2026-09-12')).toBeUndefined();
  });
});

describe('KPI by day', () => {
  const total = (byDay: Record<string, number>) => Math.round(Object.values(byDay).reduce((sum, amount) => sum + amount, 0) * 100) / 100;

  it('spreads the month KPI over the days worked so the days add up to it', () => {
    const row = calculate().one[0];
    expect(row.kpi).toBe(1000);
    expect(Object.keys(row.kpiByDay)).toHaveLength(10);
    expect(row.kpiByDay['2026-09-01']).toBe(100);
    expect(row.kpiByDay['2026-09-10']).toBe(100);
    expect(total(row.kpiByDay)).toBe(row.kpi);
  });

  it('weights each day by the KPI percent in force and skips inactive or zero-percent days', () => {
    const row = calculate({ rates: [rate, { ...rate, id: '2', effective_date: '2026-09-05', amount: 200, kpi_percent: 20 }, { ...rate, id: '3', effective_date: '2026-09-08', active: false }, { ...rate, id: '4', effective_date: '2026-09-10', amount: 300, kpi_percent: 0 }] }).one[0];
    expect(Math.abs(row.kpiByDay['2026-09-05'] - row.kpiByDay['2026-09-01'] * 2)).toBeLessThanOrEqual(1);
    expect(row.kpiByDay).not.toHaveProperty('2026-09-08');
    expect(row.kpiByDay).not.toHaveProperty('2026-09-10');
    expect(total(row.kpiByDay)).toBe(row.kpi);
  });

  it('keeps whole sums per day and lets the last day carry the remainder', () => {
    const row = calculate({ monthlyProfit: [profit(12345.67)], throughDate: '2026-09-07' }).one[0];
    const amounts = Object.values(row.kpiByDay);
    expect(amounts.slice(0, -1).every(Number.isInteger)).toBe(true);
    expect(total(row.kpiByDay)).toBe(row.kpi);
  });

  it('starts on the joining day and stays empty on a loss', () => {
    const joined = calculate({ employees: [{ ...employee, joined_on: '2026-09-06' }], rates: [{ ...rate, effective_date: '2026-09-06' }] }).one[0];
    expect(Object.keys(joined.kpiByDay).sort()[0]).toBe('2026-09-06');
    expect(total(joined.kpiByDay)).toBe(joined.kpi);
    expect(calculate({ monthlyProfit: [profit(-2000)] }).one[0].kpiByDay).toEqual({});
  });

  describe('follows each day\'s income', () => {
    // 1-10 September, 10% of the Game Club: KPI 1000 for the month.
    const flat = (amount: number, overrides: Record<string, number> = {}) => Array.from({ length: 10 }, (_, index) => {
      const date = `2026-09-${String(index + 1).padStart(2, '0')}`;
      return { date, amount: overrides[date] ?? amount };
    });

    it('gives a day with twice the income about twice the KPI, without changing the month', () => {
      const row = calculate({ dailyIncome: flat(1000, { '2026-09-03': 2000 }) }).one[0];
      expect(row.kpi).toBe(calculate().one[0].kpi);
      expect(Math.abs(row.kpiByDay['2026-09-03'] - row.kpiByDay['2026-09-01'] * 2)).toBeLessThanOrEqual(1);
      expect(row.kpiByDay['2026-09-01']).toBeLessThan(100);
      expect(Object.values(row.kpiByDay).slice(0, -1).every(Number.isInteger)).toBe(true);
      expect(total(row.kpiByDay)).toBe(row.kpi);
    });

    it('weights a bar-only rate by bar sales and a Game Club-only rate by Game Club income', () => {
      const dailyIncome = flat(100, { '2026-09-01': 5000 });
      const dailyBarIncome = flat(100, { '2026-09-05': 1000 });
      const monthlyProfit = [{ ...profit(12000), bar_earned: 12000 }];
      const barOnly = calculate({ rates: [{ ...rate, kpi_game_club: false }], monthlyProfit, dailyIncome, dailyBarIncome }).one[0];
      expect(barOnly.kpiByDay['2026-09-05']).toBeGreaterThan(barOnly.kpiByDay['2026-09-01'] * 9);
      expect(Math.abs(barOnly.kpiByDay['2026-09-01'] - barOnly.kpiByDay['2026-09-02'])).toBeLessThanOrEqual(1);
      expect(total(barOnly.kpiByDay)).toBe(barOnly.kpi);

      const gameClubOnly = calculate({ rates: [{ ...rate, kpi_bar: false }], monthlyProfit, dailyIncome, dailyBarIncome }).one[0];
      expect(gameClubOnly.kpiByDay['2026-09-01']).toBeGreaterThan(gameClubOnly.kpiByDay['2026-09-05'] * 40);
      expect(Math.abs(gameClubOnly.kpiByDay['2026-09-05'] - gameClubOnly.kpiByDay['2026-09-02'])).toBeLessThanOrEqual(1);
      expect(total(gameClubOnly.kpiByDay)).toBe(gameClubOnly.kpi);

      // Both pools add the day's Game Club income and bar sales.
      const both = calculate({ monthlyProfit, dailyIncome, dailyBarIncome }).one[0];
      expect(both.kpiByDay['2026-09-01']).toBeGreaterThan(both.kpiByDay['2026-09-05']);
      expect(both.kpiByDay['2026-09-05']).toBeGreaterThan(both.kpiByDay['2026-09-02'] * 4);
      expect(total(both.kpiByDay)).toBe(both.kpi);
    });

    it('leaves a last day with no income yet (today) empty: the last day with income carries the remainder', () => {
      const row = calculate({ monthlyProfit: [profit(12345.67)], dailyIncome: flat(1000, { '2026-09-10': 0 }) }).one[0];
      expect(row.kpi % 1).not.toBe(0);
      expect(row.kpiByDay['2026-09-10']).toBeUndefined();
      expect(Object.keys(row.kpiByDay).sort().at(-1)).toBe('2026-09-09');
      expect(Object.keys(row.kpiByDay)).toHaveLength(9);
      expect(Object.entries(row.kpiByDay).filter(([date]) => date < '2026-09-09').every(([, amount]) => Number.isInteger(amount))).toBe(true);
      expect(total(row.kpiByDay)).toBe(row.kpi);
    });

    it('gives an absent day nothing however busy it was', () => {
      const row = calculate({ entries: [entry('absence', 0, '2026-09-05')], dailyIncome: flat(1000, { '2026-09-05': 50_000 }) }).one[0];
      expect(row.kpiByDay['2026-09-05']).toBeUndefined();
      expect(Object.keys(row.kpiByDay)).toHaveLength(9);
      expect(total(row.kpiByDay)).toBe(row.kpi);
    });

    it('counts a loss day as no income and falls back to an even split with no income at all', () => {
      const loss = calculate({ dailyIncome: flat(1000, { '2026-09-01': -5000 }) }).one[0];
      expect(loss.kpiByDay['2026-09-01']).toBeUndefined();
      expect(Math.abs(loss.kpiByDay['2026-09-02'] - 1000 / 9)).toBeLessThanOrEqual(1);
      expect(total(loss.kpiByDay)).toBe(loss.kpi);

      const none = calculate({ dailyIncome: flat(0, { '2026-09-01': -5000 }) }).one[0];
      expect(Object.values(none.kpiByDay)).toEqual(Array(10).fill(100));
    });

    it('keeps each rate period\'s share of the month and splits it by income inside the period', () => {
      // 10% on 1-5 September, 20% on 6-10: the second period earns twice the first.
      const rates = [rate, { ...rate, id: 'raise', effective_date: '2026-09-06', kpi_percent: 20 }];
      const row = calculate({ rates, dailyIncome: flat(1000, { '2026-09-02': 9000, '2026-09-09': 100 }) }).one[0];
      const sumOf = (from: string, to: string) => Object.entries(row.kpiByDay)
        .filter(([date]) => date >= from && date <= to).reduce((sum, [, amount]) => sum + amount, 0);
      expect(Math.abs(sumOf('2026-09-06', '2026-09-10') - sumOf('2026-09-01', '2026-09-05') * 2)).toBeLessThanOrEqual(3);
      expect(row.kpiByDay['2026-09-02']).toBeGreaterThan(row.kpiByDay['2026-09-01'] * 8);
      expect(row.kpiByDay['2026-09-09']).toBeLessThan(row.kpiByDay['2026-09-08'] / 5);
      expect(total(row.kpiByDay)).toBe(row.kpi);
    });
  });

  it('adds every employee day together for the club-wide history', () => {
    const second = { ...employee, id: 'two' };
    const rows = calculate({ employees: [employee, second], rates: [rate, { ...rate, id: 'r2', employee_id: 'two', kpi_percent: 20 }], monthlyProfit: [profit(15000)] });
    const [combined] = combineSalaryMonths(rows);
    expect(combined.kpiByDay['2026-09-03']).toBe(rows.one[0].kpiByDay['2026-09-03'] + rows.two[0].kpiByDay['2026-09-03']);
    expect(total(combined.kpiByDay)).toBe(combined.kpi);
  });
});

describe('salaryPaymentCap: a payment never goes above the balance (SAL-R39, SAL-R76)', () => {
  const cap = (overrides: Partial<Parameters<typeof salaryPaymentCap>[0]> & Pick<Parameters<typeof salaryPaymentCap>[0], 'kind'>) => salaryPaymentCap({
    maxPayment: 2_433_651, loansOutstanding: 200_000, sourceHeld: 14_514_000, ...overrides,
  });

  it('caps a payment at the balance when the source holds more (the owner\'s screenshot: 2 433 651 owed, 14 514 000 held)', () => {
    expect(cap({ kind: 'payment' })).toEqual({ max: 2_433_651, limitedBy: 'balance' });
  });

  it('caps a payment at the source when it holds less than the balance, and names the source on a tie', () => {
    expect(cap({ kind: 'payment', sourceHeld: 500_000.9 })).toEqual({ max: 500_000, limitedBy: 'source' });
    expect(cap({ kind: 'payment', sourceHeld: 2_433_651 })).toEqual({ max: 2_433_651, limitedBy: 'source' });
  });

  it('caps a payment at the balance alone when the source is unknown or not limited', () => {
    expect(cap({ kind: 'payment', sourceHeld: null })).toEqual({ max: 2_433_651, limitedBy: 'balance' });
  });

  it('allows no payment on a settled balance or an advance, whatever the source holds', () => {
    // `maxSalaryPayment` is 0 for both.
    expect(cap({ kind: 'payment', maxPayment: 0 })).toEqual({ max: 0, limitedBy: 'balance' });
    expect(cap({ kind: 'payment', maxPayment: 0, sourceHeld: 0 })).toEqual({ max: 0, limitedBy: 'balance' });
  });

  it('caps a payment at the source alone while the balance is unknown, and not at all when neither is known', () => {
    expect(cap({ kind: 'payment', maxPayment: null, sourceHeld: 300_000 })).toEqual({ max: 300_000, limitedBy: 'source' });
    expect(cap({ kind: 'payment', maxPayment: null, sourceHeld: null })).toEqual({ max: null, limitedBy: null });
  });

  it('lets an advance and a loan go above the balance: only the source caps them (unchanged, SAL-R76)', () => {
    for (const kind of ['advance', 'loan'] as const) {
      expect(cap({ kind })).toEqual({ max: 14_514_000, limitedBy: 'source' });
      expect(cap({ kind, maxPayment: 0 })).toEqual({ max: 14_514_000, limitedBy: 'source' });
      expect(cap({ kind, sourceHeld: null })).toEqual({ max: null, limitedBy: null });
    }
  });

  it('caps a debt repayment at what is owed, and taken from salary at the balance too (SAL-R71)', () => {
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'owner' })).toEqual({ max: 200_000, limitedBy: 'debt' });
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'owner', maxPayment: 0 })).toEqual({ max: 200_000, limitedBy: 'debt' });
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'salary' })).toEqual({ max: 200_000, limitedBy: 'debt' });
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'salary', maxPayment: 50_000 })).toEqual({ max: 50_000, limitedBy: 'balance' });
    // The balance is an advance: nothing can be taken from salary.
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'salary', maxPayment: 0 })).toEqual({ max: 0, limitedBy: 'balance' });
    // A bar shortage at a fraction of a sum: whole sums only.
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'owner', loansOutstanding: 69_999.9 })).toEqual({ max: 69_999, limitedBy: 'debt' });
    // The server knows only the balance; the database checks what is owed.
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'salary', loansOutstanding: null })).toEqual({ max: 2_433_651, limitedBy: 'balance' });
    expect(cap({ kind: 'loan_repayment', repaidFrom: 'owner', loansOutstanding: null })).toEqual({ max: null, limitedBy: null });
  });

  it('never caps a bonus, a fine or an absence', () => {
    for (const kind of ['bonus', 'fine', 'absence'] as const) expect(cap({ kind })).toEqual({ max: null, limitedBy: null });
  });

  it('names the kinds the balance limits, the ones /api/salaries checks', () => {
    expect(salaryBalanceLimits('payment')).toBe(true);
    expect(salaryBalanceLimits('loan_repayment', 'salary')).toBe(true);
    expect(salaryBalanceLimits('loan_repayment', 'owner')).toBe(false);
    for (const kind of ['advance', 'loan', 'bonus', 'fine', 'absence'] as const) expect(salaryBalanceLimits(kind)).toBe(false);
  });
});

describe('maxSalaryPayment', () => {
  const month = (balance: number) => ({ month: '2026-11', base: 0, bonus: 0, fine: 0, kpi: 0, paid: 0, earned: 0, balance, kpiProfit: 0, effectiveKpiPercent: 0, kpiByDay: {} });

  it('allows paying exactly what is owed and nothing more', () => {
    const max = maxSalaryPayment([month(150000), month(50000)]);
    expect(max).toBe(200000);
    expect(200000 > max).toBe(false);
    expect(200001 > max).toBe(true);
  });

  it('allows nothing once the balance is settled or advanced', () => {
    expect(maxSalaryPayment([])).toBe(0);
    expect(maxSalaryPayment([month(-5000)])).toBe(0);
    expect(maxSalaryPayment([month(-0.4)])).toBe(0);
    expect(Object.is(maxSalaryPayment([month(-0.4)]), -0)).toBe(false);
  });

  // [qa 2026-12-12] A balance with a fraction is shown rounded (formatCurrency); the owner types whole sums.
  it('caps at the balance in whole sums, as shown, so the shown balance can be paid exactly', () => {
    const owed = [month(1234567.6)];
    expect(formatCurrency(salaryBalance(owed))).toBe('1 234 568');
    expect(maxSalaryPayment(owed)).toBe(1234568);
    expect(1234568 > maxSalaryPayment(owed)).toBe(false);
    expect(1234569 > maxSalaryPayment(owed)).toBe(true);
    // Rounded down below half a sum, half away from zero at exactly half, as the page shows it.
    expect(maxSalaryPayment([month(1234567.4)])).toBe(1234567);
    expect(maxSalaryPayment([month(1000.5)])).toBe(1001);
    expect(maxSalaryPayment([month(300.25), month(200.3)])).toBe(501);
    expect(maxSalaryPayment([month(1.4)])).toBe(1);
  });

  // [qa 2026-12-12] Under one sum either way is settled: the page shows 0, so nothing more can be paid.
  it('allows nothing on a settled balance under one sum', () => {
    expect(maxSalaryPayment([month(0.7)])).toBe(0);
    expect(maxSalaryPayment([month(0.6)])).toBe(0);
    expect(maxSalaryPayment([month(0.99)])).toBe(0);
    expect(maxSalaryPayment([month(-0.5)])).toBe(0);
    expect(maxSalaryPayment([month(1)])).toBe(1);
  });
});

describe('settled salary balance', () => {
  const month = (balance: number) => ({ month: '2026-11', base: 0, bonus: 0, fine: 0, kpi: 0, paid: 0, earned: 0, balance, kpiProfit: 0, effectiveKpiPercent: 0, kpiByDay: {} });

  it('reads under one sum left either way as settled', () => {
    expect(settledSalaryBalance(0.4)).toBe(0);
    expect(settledSalaryBalance(-0.4)).toBe(0);
    expect(settledSalaryBalance(0.99)).toBe(0);
    expect(settledSalaryBalance(-0.99)).toBe(0);
    expect(settledSalaryBalance(1)).toBe(1);
    expect(settledSalaryBalance(-1)).toBe(-1);
    expect(settledSalaryBalance(1234567.6)).toBe(1234567.6);
  });

  it('leaves nothing owed after paying the shown balance of a fractional one', () => {
    const owed = [month(1234567.6)];
    const paid = maxSalaryPayment(owed);
    expect(salaryBalanceAfterPayment(owed, paid)).toBe(-0.4);
    expect(settledSalaryBalance(salaryBalanceAfterPayment(owed, paid))).toBe(0);
    expect(salaryOwed([month(1234567.6), month(-1234568)])).toBe(0);
    expect(salaryOwed([month(0.4)])).toBe(0);
  });

  it('shows 0.7 owed as settled: 0 on the card, no payment cap, nothing in Total due', () => {
    const owed = [month(0.7)];
    expect(shownSalaryBalance(owed)).toBe(0);
    expect(maxSalaryPayment(owed)).toBe(0);
    expect(salaryOwed(owed)).toBe(0);
    // The club-wide Total due adds each employee's owed amount: the settled one adds nothing.
    const due = [owed, [month(150000)]].reduce((sum, months) => sum + salaryOwed(months), 0);
    expect(due).toBe(150000);
  });

  it('shows -0.5 as settled, not an advance', () => {
    const advanced = [month(-0.5)];
    expect(shownSalaryBalance(advanced)).toBe(0);
    expect(shownSalaryBalance(advanced) < 0).toBe(false);
    expect(maxSalaryPayment(advanced)).toBe(0);
    expect(salaryOwed(advanced)).toBe(0);
  });

  it('keeps a balance from one sum up either way as it is', () => {
    expect(shownSalaryBalance([month(1234567.6)])).toBe(1234567.6);
    expect(shownSalaryBalance([month(-1)])).toBe(-1);
    expect(shownSalaryBalance([month(150000), month(-149999.5)])).toBe(0);
  });

  it('owes the positive balance from one sum up, nothing when advanced', () => {
    expect(salaryOwed([month(150000), month(50000.5)])).toBe(200000.5);
    expect(salaryOwed([month(1)])).toBe(1);
    expect(salaryOwed([month(-5000)])).toBe(0);
    expect(salaryOwed([])).toBe(0);
  });
});

describe('employee loans', () => {
  const noKpi = { ...rate, kpi_percent: 0 };
  const loan = (amount: number, date = '2026-09-02', id = `loan-${date}`): SalaryEntry => ({ ...entry('payment', amount, date), id, is_loan: true });
  const repayment = (amount: number, from: 'salary' | 'owner', date = '2026-09-05', id = `repay-${from}-${date}`): SalaryEntry => (
    { ...entry('payment', amount, date), id, kind: 'loan_repayment', loan_repaid_from: from, payment_method: null }
  );

  it('keeps a loan out of salary paid: the balance is what was earned', () => {
    // Base 100 a day, no KPI; 9000 lent on the 2nd.
    const months = calculate({ rates: [noKpi], entries: [loan(9000)], monthlyProfit: [], throughDate: '2026-09-10' }).one;
    expect(months[0]).toMatchObject({ earned: 1000, paid: 0, balance: 1000 });
    expect(maxSalaryPayment(months)).toBe(1000);
  });

  it('counts a repayment taken from salary as paid, and one handed to the owner not at all', () => {
    const entries = [loan(9000), repayment(400, 'salary'), repayment(250, 'owner'), entry('payment', 100, '2026-09-06')];
    const months = calculate({ rates: [noKpi], entries, monthlyProfit: [], throughDate: '2026-09-10' }).one;
    expect(months[0]).toMatchObject({ earned: 1000, paid: 500, balance: 500 });
    expect(countsAsSalaryPaid(loan(1))).toBe(false);
    expect(countsAsSalaryPaid(repayment(1, 'salary'))).toBe(true);
    expect(countsAsSalaryPaid(repayment(1, 'owner'))).toBe(false);
    expect(countsAsSalaryPaid(entry('payment', 1))).toBe(true);
    expect(countsAsSalaryPaid(entry('bonus', 1))).toBe(false);
  });

  it('sums what was lent, what came back each way and what is left, per employee, through a date', () => {
    const entries = [
      loan(9000),
      loan(1000, '2026-09-03'),
      repayment(400, 'salary'),
      repayment(250, 'owner'),
      repayment(50, 'owner', '2026-09-20', 'later'),
      { ...loan(700, '2026-09-04', 'deleted'), deleted_at: '2026-09-04' },
      { ...loan(300, '2026-09-04', 'other'), employee_id: 'two' },
      entry('payment', 100, '2026-09-06'),
      { ...entry('bonus', 10), is_loan: true },
    ];
    expect(employeeLoans(entries, '2026-09-10')).toEqual({
      one: { given: 10000, shortagesCharged: 0, repaidFromSalary: 400, repaidToOwner: 250, outstanding: 9350, since: '2026-09-02' },
      two: { given: 300, shortagesCharged: 0, repaidFromSalary: 0, repaidToOwner: 0, outstanding: 300, since: '2026-09-04' },
    });
    expect(employeeLoans(entries, '2026-09-30').one.outstanding).toBe(9300);
    expect(employeeLoans([entry('payment', 100)], '2026-09-30')).toEqual({});
  });

  it('is told apart from a payment and left out of the payment split and the advances', () => {
    expect(isEmployeeLoan(loan(10))).toBe(true);
    expect(isEmployeeLoan(entry('payment', 10))).toBe(false);
    expect(isEmployeeLoan({ ...entry('bonus', 10), is_loan: true })).toBe(false);
    const entries = [loan(9000), { ...entry('payment', 100, '2026-09-06'), payment_source: 'bar' }];
    expect(salaryPaymentsBySource(entries, '2026-09-30')).toEqual({ one: { game_club: 0, bar: 100 } });
    expect(salaryAdvancesPaid(entries, '2026-09-01', '2026-09-30')).toEqual({});
  });
});

describe('bar shortages charged to an employee (migration 215)', () => {
  const noKpi = { ...rate, kpi_percent: 0 };
  const charge = (amount: number, date = '2026-09-03', id = `charge-${date}`): SalaryEntry => (
    { ...entry('payment', amount, date), id, kind: 'shortage_charge', payment_method: null, payment_source: null }
  );
  const loan = (amount: number, date = '2026-09-02', id = `loan-${date}`): SalaryEntry => ({ ...entry('payment', amount, date), id, is_loan: true });
  const repayment = (amount: number, from: 'salary' | 'owner', date = '2026-09-05', id = `repay-${from}-${date}`): SalaryEntry => (
    { ...entry('payment', amount, date), id, kind: 'loan_repayment', loan_repaid_from: from, payment_method: null }
  );

  it('changes what the employee owes and nothing else: earned, paid, balance and KPI stay', () => {
    const monthProfit = [profit(10000)];
    const without = calculate({ entries: [], monthlyProfit: monthProfit }).one;
    const withCharge = calculate({ entries: [charge(1250000)], monthlyProfit: monthProfit }).one;
    expect(withCharge).toEqual(without);
    expect(countsAsSalaryPaid(charge(1))).toBe(false);
    expect(isShortageCharge(charge(1))).toBe(true);
    expect(isShortageCharge(loan(1))).toBe(false);
    expect(salaryPaymentsBySource([charge(1000)], '2026-09-30')).toEqual({});
    expect(salaryAdvancesPaid([charge(1000)], '2026-09-01', '2026-09-30')).toEqual({});
    expect(applySalaryPaymentChanges(monthProfit, [], [charge(1000)])).toBe(monthProfit);
  });

  it('adds to the one owes pot with loans, and repayments lower it whichever they came from', () => {
    const entries = [
      loan(9000),
      charge(1250),
      charge(500, '2026-09-04', 'second'),
      { ...charge(700, '2026-09-04', 'deleted'), deleted_at: '2026-09-04' },
      { ...charge(300, '2026-09-04', 'other'), employee_id: 'two' },
      repayment(400, 'salary'),
      repayment(250, 'owner'),
      charge(99, '2026-09-20', 'later'),
    ];
    expect(employeeLoans(entries, '2026-09-10')).toEqual({
      one: { given: 9000, shortagesCharged: 1750, repaidFromSalary: 400, repaidToOwner: 250, outstanding: 10100, since: '2026-09-02' },
      // A shortage charge alone owes, and a repayment is never dated before it.
      two: { given: 0, shortagesCharged: 300, repaidFromSalary: 0, repaidToOwner: 0, outstanding: 300, since: '2026-09-04' },
    });
    expect(employeeLoans(entries, '2026-09-30').one.outstanding).toBe(10199);
    // The first live debt sets the earliest repayment date, a charge before any loan included.
    expect(employeeLoans([loan(100, '2026-09-08'), charge(50, '2026-09-03'), { ...charge(9, '2026-09-01', 'gone'), deleted_at: 'x' }], '2026-09-30').one.since).toBe('2026-09-03');
  });

  it('counts a repayment from salary as paid, as it does for a loan', () => {
    const months = calculate({ rates: [noKpi], entries: [charge(5000), repayment(400, 'salary')], monthlyProfit: [], throughDate: '2026-09-10' }).one;
    expect(months[0]).toMatchObject({ earned: 1000, paid: 400, balance: 600 });
  });
});

describe('salary advances', () => {
  const advance = (amount: number, date = '2026-09-02', id = `advance-${date}`): SalaryEntry => ({ ...entry('payment', amount, date), id, is_advance: true });

  it('counts an advance as paid, leaving a negative balance that later earnings offset', () => {
    // Base 100 a day, no KPI; 1000 paid on the 2nd, before it is earned.
    const noKpi = { ...rate, kpi_percent: 0 };
    const early = calculate({ rates: [noKpi], entries: [advance(1000)], monthlyProfit: [], throughDate: '2026-09-02' }).one;
    expect(early[0]).toMatchObject({ earned: 200, paid: 1000, balance: -800 });
    expect(salaryBalance(early)).toBe(-800);
    expect(salaryAdvanceOutstanding(early)).toBe(800);
    expect(maxSalaryPayment(early)).toBe(0);
    expect(salaryBalanceAfterPayment(early, 200)).toBe(-1000);

    const later = calculate({ rates: [noKpi], entries: [advance(1000)], monthlyProfit: [], throughDate: '2026-09-15' }).one;
    expect(salaryBalance(later)).toBe(500);
    expect(salaryAdvanceOutstanding(later)).toBe(0);
  });

  it('carries an unearned advance into the next month', () => {
    const noKpi = { ...rate, kpi_percent: 0 };
    // 4000 paid on 25 September against 3000 earned that month (30 days of 100), then 100 a day in October.
    const months = calculate({ rates: [noKpi], entries: [advance(4000, '2026-09-25')], monthlyProfit: [], throughDate: '2026-10-05' }).one;
    expect(months.map((month) => month.balance)).toEqual([-1000, 500]);
    expect(salaryAdvanceOutstanding(months)).toBe(500);
  });

  it('is told apart from a plain payment and summed per employee for the month', () => {
    expect(isSalaryAdvance(advance(10))).toBe(true);
    expect(isSalaryAdvance(entry('payment', 10))).toBe(false);
    expect(isSalaryAdvance({ ...entry('bonus', 10), is_advance: true })).toBe(false);
    const entries = [
      advance(300, '2026-09-02', 'a'),
      advance(200, '2026-09-10', 'b'),
      advance(50, '2026-08-31', 'before'),
      advance(70, '2026-09-11', 'after'),
      { ...advance(40, '2026-09-05', 'deleted'), deleted_at: '2026-09-06' },
      { ...advance(25, '2026-09-04', 'other'), employee_id: 'two' },
      entry('payment', 900, '2026-09-03'),
    ];
    expect(salaryAdvancesPaid(entries, '2026-09-01', '2026-09-10')).toEqual({ one: 500, two: 25 });
  });
});

describe('leftovers carry into the next month', () => {
  const month = (m: string, balance: number) => ({ month: m, base: 0, bonus: 0, fine: 0, kpi: 0, paid: 0, earned: 0, balance, kpiProfit: 0, effectiveKpiPercent: 0, kpiByDay: {} });

  it('carries an owed remainder and an advance forward, in month order', () => {
    const rows = salaryRunningBalances([month('2026-12', 36_900), month('2026-10', -201_000), month('2026-11', 1_037_100)]);
    expect(rows.map((r) => [r.month, r.carriedIn, r.closing])).toEqual([
      ['2026-10', 0, -201_000],
      ['2026-11', -201_000, 836_100],
      ['2026-12', 836_100, 873_000],
    ]);
  });

  it('closes the last month at the all-time balance', () => {
    const months = [month('2026-10', 10.105), month('2026-11', -5.1)];
    expect(salaryRunningBalances(months).at(-1)?.closing).toBe(salaryBalance(months));
    expect(salaryRunningBalances([])).toEqual([]);
  });
});

describe('salary cash out of a month (V1, D1)', () => {
  const expense = (date: string, amount: number | string | null, category = 'salary') => ({ date, amount, category });

  it('adds every salary expense dated in the month, whatever it paid or came from, and nothing else', () => {
    const rows = [
      expense('2026-09-01', 1000), // a payment
      expense('2026-09-15', 250), // an advance or a loan: cash left all the same
      expense('2026-09-30', '125.5'), // amounts may arrive as numeric strings
      expense('2026-09-20', null),
      expense('2026-08-31', 9999), // last month
      expense('2026-10-01', 9999), // next month
      expense('2026-09-10', 9999, 'utilities'),
    ];
    expect(salaryCashOutForMonth(rows, '2026-09')).toBe(1375.5);
    expect(salaryCashOutForMonth(rows, '2026-07')).toBe(0);
    expect(salaryCashOutForMonth([], '2026-09')).toBe(0);
  });

  it('the expenses the entries wrote: one per live payment (advances and loans too), of its amount on its date', () => {
    const entries: SalaryEntry[] = [
      entry('payment', 500, '2026-09-05'),
      { ...entry('payment', 300, '2026-09-06'), is_advance: true },
      { ...entry('payment', 200, '2026-09-07'), is_loan: true },
      { ...entry('payment', 700, '2026-09-08'), deleted_at: '2026-09-09T00:00:00Z' },
      entry('bonus', 100, '2026-09-08'),
      entry('fine', 50, '2026-09-08'),
      entry('absence', 0, '2026-09-08'),
      { ...entry('loan_repayment', 80, '2026-09-09'), loan_repaid_from: 'salary' },
      entry('shortage_charge', 40, '2026-09-09'),
    ];
    expect(salaryExpensesOfEntries(entries)).toEqual([
      expense('2026-09-05', 500),
      expense('2026-09-06', 300),
      expense('2026-09-07', 200),
    ]);
    // Cash out counts the loan; paid counts the repayment from salary instead.
    expect(salaryCashOutForMonth(salaryExpensesOfEntries(entries), '2026-09')).toBe(1000);
    expect(entries.filter((row) => !row.deleted_at && countsAsSalaryPaid(row)).reduce((sum, row) => sum + row.amount, 0)).toBe(880);
  });
});

describe('a change counts from its date, from January 2027 (SAL-R87)', () => {
  const day = (month: string, number: number) => `${month}-${String(number).padStart(2, '0')}`;
  const staff = [{ ...employee, joined_on: '2026-12-01' }, { ...employee, id: 'two', joined_on: '2026-12-01' }];
  const terms = (employeeId: string, effectiveDate: string, changes: Partial<SalaryRate> = {}): SalaryRate => ({
    ...rate, id: `${employeeId}-${effectiveDate}`, employee_id: employeeId, effective_date: effectiveDate, ...changes,
  });
  const inMonth = (kind: SalaryEntry['kind'], amount: number, date: string, employeeId = 'one'): SalaryEntry => ({ ...entry(kind, amount, date), id: `${kind}-${employeeId}-${date}`, employee_id: employeeId });
  const sumOf = (byDay: Record<string, number>) => Math.round(Object.values(byDay).reduce((sum, amount) => sum + amount, 0) * 100) / 100;
  /** The month's rows through its 10th, by employee: 10% for both staff unless told otherwise, 12 000 earned. */
  function month(name: string, overrides: Partial<Parameters<typeof calculateSalaries>[0]> = {}) {
    const rows = calculateSalaries({
      employees: [staff[0]], rates: [terms('one', '2026-12-01')], entries: [], monthlyProfit: [profit(12000, name)], throughDate: day(name, 10), ...overrides,
    });
    return Object.fromEntries(Object.entries(rows).map(([id, months]) => [id, months.find((row) => row.month === name)!]));
  }
  const january = (overrides: Partial<Parameters<typeof calculateSalaries>[0]> = {}) => month('2027-01', overrides);

  describe('moves no earlier day, the employee\'s own or a colleague\'s', () => {
    const changeDay = '2027-01-06';
    const base = {
      employees: staff,
      rates: [terms('one', '2026-12-01'), terms('two', '2026-12-01', { kpi_percent: 5, salary_type: 'monthly' as const, amount: 3100 })],
      entries: [inMonth('bonus', 300, '2027-01-02'), inMonth('fine', 90, '2027-01-03', 'two')],
      monthlyProfit: [{ ...profit(1_200_000, '2027-01'), bar_earned: 400_000, game_club_withdrawn: 500_000, bar_withdrawn: 100_000 }],
      dailyIncome: Array.from({ length: 10 }, (_, index) => ({ date: day('2027-01', index + 1), amount: 50_000 + (index % 4) * 30_000 })),
      dailyBarIncome: Array.from({ length: 10 }, (_, index) => ({ date: day('2027-01', index + 1), amount: 10_000 + (index % 3) * 20_000 })),
    };
    const before = january(base);
    const off = terms('two', '2026-12-20', { active: false });
    const newcomer = { ...employee, id: 'three', joined_on: changeDay };

    it.each<[string, Partial<Parameters<typeof calculateSalaries>[0]>, Partial<Parameters<typeof calculateSalaries>[0]>?]>([
      ['a KPI % raise', { rates: [...base.rates, terms('one', changeDay, { kpi_percent: 20 })] }],
      ['a salary raise', { rates: [...base.rates, terms('one', changeDay, { amount: 5000 })] }],
      ['a KPI basis change', { rates: [...base.rates, terms('one', changeDay, { kpi_basis: 'owner_profit' })] }],
      ['a change to the Game Club income basis', { rates: [...base.rates, terms('one', changeDay, { kpi_basis: 'game_club_income', kpi_bar: false })] }],
      ['a pool change', { rates: [...base.rates, terms('one', changeDay, { kpi_bar: false })] }],
      ['a deactivation', { rates: [...base.rates, terms('one', changeDay, { active: false })] }],
      ['an activation', { rates: [...base.rates, off, terms('two', changeDay)] }, { rates: [...base.rates, off] }],
      ['a new colleague', { employees: [...staff, newcomer], rates: [...base.rates, terms('three', changeDay, { amount: 2000 })] }],
      ['an absence', { entries: [...base.entries, inMonth('absence', 0, changeDay)] }],
    ])('%s', (_label, changes, unchanged) => {
      const was = unchanged ? january({ ...base, ...unchanged }) : before;
      const is = january({ ...base, ...changes });
      for (const id of ['one', 'two']) {
        for (let number = 1; number < 6; number += 1) {
          const date = day('2027-01', number);
          expect(Math.abs((is[id].kpiByDay[date] ?? 0) - (was[id].kpiByDay[date] ?? 0))).toBeLessThan(1);
        }
        expect(sumOf(is[id].kpiByDay)).toBe(is[id].kpi);
      }
      // The change does count, from its date.
      expect([is.one.kpi, is.two.kpi]).not.toEqual([was.one.kpi, was.two.kpi]);
    });

    it('raises every day from the change on', () => {
      const raised = january({ ...base, rates: [...base.rates, terms('one', changeDay, { kpi_percent: 20 })] });
      for (let number = 6; number <= 10; number += 1) {
        const date = day('2027-01', number);
        expect(raised.one.kpiByDay[date]).toBeGreaterThan(before.one.kpiByDay[date] * 1.5);
      }
    });
  });

  it('pays each day at its own terms', () => {
    // Days 1-5: (12000 - 10 x 100) / 1.1 x 10% / 10 = 100 a day.
    // From the 6th at 20%: 11000 / 1.2 x 20% / 10 = 183.33 a day, so 500 + 916.67.
    const raise = january({ rates: [terms('one', '2026-12-01'), terms('one', '2027-01-06', { kpi_percent: 20 })] }).one;
    expect(raise).toMatchObject({ base: 1000, kpi: 1416.67, earned: 2416.67, balance: 2416.67, effectiveKpiPercent: 15 });
    // 5 days of 1000 and 5 of 916.67.
    expect(raise.kpiProfit).toBe(9583.33);
    expect(Object.values(raise.kpiByDay).slice(0, 5)).toEqual([100, 100, 100, 100, 100]);
    expect(sumOf(raise.kpiByDay)).toBe(1416.67);
    // From the 6th at 200 a day: (12000 - 10 x 200) / 1.1 x 10% / 10 = 90.91 a day, so 500 + 454.55.
    const salary = january({ rates: [terms('one', '2026-12-01'), terms('one', '2027-01-06', { amount: 200 })] }).one;
    expect(salary).toMatchObject({ base: 1500, kpi: 954.55 });
  });

  it('equals the one-figure formula while the terms stay the same and nobody is absent', () => {
    const data = (name: string) => ({
      employees: staff,
      rates: [terms('one', '2026-12-01'), terms('two', '2026-12-01', { kpi_percent: 20 })],
      entries: [inMonth('bonus', 300, day(name, 4)), inMonth('fine', 80, day(name, 5), 'two')],
      monthlyProfit: [profit(15220, name)],
      dailyIncome: [{ date: day(name, 2), amount: 3000 }, { date: day(name, 7), amount: 1000 }, { date: day(name, 8), amount: -500 }],
    });
    // (15220 - 2000 base - 300 + 80) / 1.3 = 10000.
    const rows = january(data('2027-01'));
    expect(rows.one).toMatchObject({ kpi: 1000, kpiProfit: 10000, kpiByDay: { '2027-01-02': 750, '2027-01-07': 250 } });
    expect(rows.two).toMatchObject({ kpi: 2000, kpiProfit: 10000 });
    const december = month('2026-12', data('2026-12'));
    for (const id of ['one', 'two']) {
      const { kpiByDay, ...figures } = december[id];
      expect(rows[id]).toMatchObject({ ...figures, month: '2027-01' });
      expect(Object.values(rows[id].kpiByDay)).toEqual(Object.values(kpiByDay));
    }
  });

  it('keeps December 2026 as it was: a change there still weighs the whole month', () => {
    const row = month('2026-12', { rates: [terms('one', '2026-12-01'), terms('one', '2026-12-06', { kpi_percent: 20 })] }).one;
    // 15% weighted over the month: 11000 / 1.15 x 15%.
    expect(row).toMatchObject({ base: 1000, kpi: 1434.78, kpiProfit: 9565.22, earned: 2434.78, effectiveKpiPercent: 15 });
    expect(Object.values(row.kpiByDay)).toEqual([96, 95, 96, 96, 95, 192, 191, 191, 191, 191.78]);
  });

  it('gives a day its part of the month\'s income, so a part month is paid by the days worked', () => {
    const dailyIncome = [{ date: '2027-01-02', amount: 9000 }, { date: '2027-01-08', amount: 1000 }];
    // Joined on the 6th: only the 8th's tenth of (12000 - 1000) / 1.1 x 10%.
    const joined = january({ employees: [{ ...staff[0], joined_on: '2027-01-06' }], rates: [terms('one', '2027-01-06')], dailyIncome }).one;
    expect(joined).toMatchObject({ base: 500, kpi: 100, kpiByDay: { '2027-01-08': 100 } });
    // Absent on the busy day: nine tenths of the month's KPI are gone, and the 8th is as before.
    const absent = january({ dailyIncome, entries: [inMonth('absence', 0, '2027-01-02')] }).one;
    expect(absent).toMatchObject({ base: 900, kpi: 100, kpiByDay: { '2027-01-08': 100 } });
  });

  it('splits a month without income evenly and gives no KPI on a loss', () => {
    expect(Object.values(january().one.kpiByDay)).toEqual(Array(10).fill(100));
    expect(january({ monthlyProfit: [profit(-2000, '2027-01')] }).one).toMatchObject({ kpi: 0, kpiByDay: {} });
    expect(january({ monthlyProfit: [] }).one.kpi).toBe(0);
  });

  it('keeps the earlier days when only the later terms make a loss', () => {
    // From the 6th: 10 x 2000 of base pay is more than the 12000 earned.
    const row = january({ rates: [terms('one', '2026-12-01'), terms('one', '2027-01-06', { amount: 2000 })] }).one;
    expect(row.kpi).toBe(500);
    expect(row.kpiByDay).toEqual(Object.fromEntries([1, 2, 3, 4, 5].map((number) => [day('2027-01', number), 100])));
  });

  it('counts a bonus and a fine for the whole month, an absent day too', () => {
    // (12000 - 1000 + 110) / 1.1 x 10%.
    expect(january({ entries: [inMonth('fine', 110, '2027-01-09')] }).one.kpi).toBe(1010);
    expect(january({ entries: [inMonth('bonus', 110, '2027-01-09')] }).one.kpi).toBe(990);
    // On the absent 9th a colleague's pot still counts the absent employee's fine, but not their base pay.
    const rows = january({
      employees: staff, rates: [terms('one', '2026-12-01'), terms('two', '2026-12-01', { amount: 0, kpi_percent: 0 })],
      entries: [inMonth('fine', 1100, '2027-01-09', 'two'), inMonth('absence', 0, '2027-01-09', 'two')],
    });
    expect(rows.one.kpi).toBe(1100);
  });

  it('counts a deactivated employee\'s fine against their last active group only', () => {
    const fined = (changes: Partial<SalaryRate>) => january({
      employees: staff,
      rates: [terms('one', '2026-12-01'), terms('two', '2026-12-01', { kpi_percent: 0, ...changes }), terms('two', '2026-12-20', { active: false, kpi_percent: 0, ...changes })],
      entries: [inMonth('fine', 1100, '2027-01-05', 'two')],
    }).one.kpi;
    expect(fined({})).toBe(1100);
    expect(fined({ kpi_game_club: false })).toBe(1000);
    expect(fined({ kpi_basis: 'game_club_income', kpi_bar: false })).toBe(1000);
  });

  it('counts a bonus of someone whose terms only start later in their first group', () => {
    const rows = january({
      employees: staff,
      rates: [terms('one', '2026-12-01'), terms('two', '2026-12-01', { active: false }), terms('two', '2027-01-06', { amount: 0, kpi_percent: 0 })],
      entries: [inMonth('bonus', 1100, '2027-01-07', 'two')],
    });
    expect(rows.one.kpi).toBe(900);
  });

  it('takes an owner-profit change from its date too', () => {
    const withdrawn = [{ ...profit(12000, '2027-01'), game_club_withdrawn: 4000, bar_withdrawn: 1000 }];
    const first = terms('one', '2026-12-01', { kpi_basis: 'owner_profit' });
    // 10% of 5000 is 50 a day, 20% is 100 a day.
    const row = january({ rates: [first, terms('one', '2027-01-06', { kpi_basis: 'owner_profit', kpi_percent: 20 })], monthlyProfit: withdrawn }).one;
    expect(row).toMatchObject({ kpi: 750, kpiProfit: 5000 });
    expect(Object.values(row.kpiByDay)).toEqual([50, 50, 50, 50, 50, 100, 100, 100, 100, 100]);
    // Game Club withdrawals alone from the 6th: 40 a day.
    expect(january({ rates: [first, terms('one', '2027-01-06', { kpi_basis: 'owner_profit', kpi_bar: false })], monthlyProfit: withdrawn }).one.kpi).toBe(450);
  });

  it('applies from the first day of January for a change made in December', () => {
    const rows = calculateSalaries({
      employees: [staff[0]], rates: [terms('one', '2026-12-01'), terms('one', '2026-12-20', { kpi_percent: 20 })], entries: [],
      monthlyProfit: [profit(12000, '2026-12'), profit(13000, '2027-01')], throughDate: '2027-01-10',
    }).one;
    // (13000 - 1000) / 1.2 x 20%.
    expect(rows[1]).toMatchObject({ month: '2027-01', kpi: 2000, effectiveKpiPercent: 20 });
  });
});
