import { describe, expect, it } from 'vitest';
import {
  absentDates,
  applySalaryPaymentChanges,
  calculateSalaries,
  combineSalaryMonths,
  dailyBasePay,
  deactivatedFrom,
  displayedRate,
  employeeLoans,
  employeeStatus,
  maxSalaryPayment,
  rateInForce,
  salaryAdvancesPaid,
  salaryBalance,
  salaryCashOutForMonth,
  salaryEarnings,
  salaryExpensesOfEntries,
  salaryOwed,
  salaryPaymentsBySource,
  salaryRunningBalances,
  scheduledDeactivation,
  settledSalaryBalance,
  shownSalaryBalance,
  type SalaryEmployee,
  type SalaryEntry,
  type SalaryRate,
} from './salaries';
import { outstandingDebtSplit } from './shortageCharges';
import { toDonutSlices } from '@/components/charts/donutSlices';
import {
  buildSalaryOverview,
  EMPTY_SALARY_EMPLOYEE_FIGURES,
  EMPTY_SALARY_LEDGER,
  salaryBasePayOn,
  salaryEmployeeFigures,
  withSalaryEntries,
  type SalaryLedger,
} from './salaryOverview';

/**
 * Golden test for the salary overview (docs/plans/unified-repositories-use-cases.md,
 * slice 1a). `pageOracle` is the Salaries page's own reducers as they stood on
 * 13 December 2026 (SalaryManager, EmployeesView, PayrollGlance, HistoryView,
 * OperationsForms), copied verbatim before they were removed from the page:
 * every figure `buildSalaryOverview` returns must equal what the page computed.
 * The owed donut is folded as the page folds it (`toDonutSlices`, at most
 * `categoricalColors.length` slices); its callbacks are left out on both sides.
 */

const TODAY = '2026-11-20';
/** An amount in whole sums as `formatCurrency` shows it (half away from zero). */
const shownWhole = (amount: number) => (Math.sign(amount) * Math.round(Math.abs(amount))) || 0;
const club = 'club';
const person = (id: string, name: string, joined_on: string, deleted_at: string | null = null): SalaryEmployee => ({ id, club_id: club, name, job_title: 'Admin', joined_on, deleted_at });
const rate = (id: string, employee_id: string, effective_date: string, fields: Partial<SalaryRate> = {}): SalaryRate => ({
  id, employee_id, effective_date, salary_type: 'daily', amount: 100_000, kpi_percent: 0, kpi_basis: 'overall_profit', kpi_game_club: true, kpi_bar: true, active: true, ...fields,
});
let seq = 0;
const entry = (employee_id: string, date: string, kind: SalaryEntry['kind'], amount: number, fields: Partial<SalaryEntry> = {}): SalaryEntry => {
  seq += 1;
  const paysOut = kind === 'payment';
  return {
    id: `entry-${seq}`, employee_id, date, kind, amount, comment: '', payment_method: paysOut ? 'cash' : null, payment_source: paysOut ? 'game_club' : null,
    created_at: `${date}T10:00:${String(seq).padStart(2, '0')}Z`, ...fields,
  };
};

const employees: SalaryEmployee[] = [
  person('bobur', 'Bobur', '2026-09-01'), // daily pay, KPI on overall profit from both pools
  person('aziz', 'Aziz', '2026-09-01'), // monthly pay, KPI on owner profit (Game Club only)
  person('dilnoza', 'Dilnoza', '2026-10-01'), // KPI on Game Club income
  person('kamola', 'Kamola', '2026-08-01'), // deactivated from 15 October, still owed
  person('zafar', 'Zafar', '2026-10-01'), // deactivated with an advance not yet worked off
  person('farrukh', 'Farrukh', '2026-12-01'), // upcoming: joins after the business date
  person('gulnora', 'Gulnora', '2026-09-01', '2026-11-05T09:00:00Z'), // hidden by the owner, still in the KPI groups
  person('murod', 'Murod', '2026-11-01'), // paid the shown balance: 0.67 left, read as settled
  // Three more active staff owed this month's pay, so six are owed and the donut folds its tail into "Other".
  person('nodir', 'Nodir', '2026-11-01'),
  person('otabek', 'Otabek', '2026-11-01'),
  person('sevara', 'Sevara', '2026-11-01'),
];

const rates: SalaryRate[] = [
  rate('r-bobur', 'bobur', '2026-09-01', { amount: 100_000, kpi_percent: 5 }),
  rate('r-bobur-raise', 'bobur', '2026-11-10', { amount: 120_000, kpi_percent: 5 }),
  rate('r-bobur-deleted', 'bobur', '2026-10-05', { amount: 999_999, deleted_at: '2026-10-06T00:00:00Z', deleted_by: 'user-a', delete_reason: 'typo' }),
  rate('r-aziz', 'aziz', '2026-09-01', { salary_type: 'monthly', amount: 3_000_000, kpi_percent: 10, kpi_basis: 'owner_profit', kpi_bar: false }),
  rate('r-dilnoza', 'dilnoza', '2026-10-01', { amount: 80_000, kpi_percent: 2.5, kpi_basis: 'game_club_income', kpi_bar: false }),
  rate('r-kamola', 'kamola', '2026-08-01', { amount: 50_000, kpi_percent: 3 }),
  rate('r-kamola-off', 'kamola', '2026-10-15', { amount: 50_000, kpi_percent: 3, active: false }),
  rate('r-zafar', 'zafar', '2026-10-01', { amount: 40_000 }),
  rate('r-zafar-off', 'zafar', '2026-10-11', { amount: 40_000, active: false }),
  rate('r-farrukh', 'farrukh', '2026-12-01', { amount: 90_000, kpi_percent: 4 }),
  rate('r-gulnora', 'gulnora', '2026-09-01', { amount: 60_000, kpi_percent: 3 }),
  rate('r-murod', 'murod', '2026-11-01', { salary_type: 'monthly', amount: 1_000_000 }),
  rate('r-nodir', 'nodir', '2026-11-01', { amount: 70_000 }),
  rate('r-otabek', 'otabek', '2026-11-01', { amount: 60_000 }),
  rate('r-sevara', 'sevara', '2026-11-01', { amount: 50_000 }),
];

const entries: SalaryEntry[] = [
  // Bobur: payments from both sides, a reserve- and a collected-paid one (212), an advance (197),
  // a bonus, a fine, a day off, a loan (209) and repayments both ways, a deleted payment.
  entry('bobur', '2026-10-05', 'payment', 1_000_000),
  entry('bobur', '2026-10-20', 'payment', 500_000, { payment_source: 'bar' }),
  entry('bobur', '2026-10-25', 'payment', 300_000, { paid_from_reserve: true, payment_method: 'cash' }),
  entry('bobur', '2026-11-03', 'payment', 400_000, { paid_from_collected: true, payment_method: 'terminal' }),
  entry('bobur', '2026-11-12', 'payment', 700_000, { is_advance: true }),
  entry('bobur', '2026-11-04', 'bonus', 150_000),
  entry('bobur', '2026-11-06', 'fine', 50_000),
  entry('bobur', '2026-11-07', 'absence', 0),
  entry('bobur', '2026-10-10', 'payment', 600_000, { is_loan: true }),
  entry('bobur', '2026-11-08', 'loan_repayment', 200_000, { loan_repaid_from: 'salary' }),
  entry('bobur', '2026-11-15', 'loan_repayment', 100_000, { loan_repaid_from: 'owner' }),
  entry('bobur', '2026-11-09', 'payment', 250_000, { deleted_at: '2026-11-09T12:00:00Z', deleted_by: 'user-b', delete_reason: 'twice' }),
  // Aziz: paid in both months, part from the bar.
  entry('aziz', '2026-10-31', 'payment', 2_500_000),
  entry('aziz', '2026-11-15', 'payment', 1_000_000, { payment_source: 'bar' }),
  // Dilnoza: a bar shortage charged to her (215), part repaid from salary, and an advance this month.
  entry('dilnoza', '2026-10-28', 'shortage_charge', 120_000),
  entry('dilnoza', '2026-11-10', 'loan_repayment', 20_000, { loan_repaid_from: 'salary' }),
  entry('dilnoza', '2026-11-11', 'payment', 900_000, { is_advance: true }),
  // Kamola: deactivated and owed.
  entry('kamola', '2026-09-30', 'payment', 1_000_000),
  // Zafar: paid ahead of what he earned before he was deactivated.
  entry('zafar', '2026-10-05', 'payment', 600_000, { is_advance: true }),
  // Gulnora: hidden, but her payments still change the KPI base.
  entry('gulnora', '2026-10-15', 'payment', 800_000),
  entry('gulnora', '2026-11-02', 'bonus', 40_000),
  // Murod: the whole shown balance, 666 667 rounded down a fraction: 0.67 left.
  entry('murod', '2026-11-20', 'payment', 666_666),
];

const monthlyProfit = [
  { period_month: '2026-08-01', game_club_earned: 4_000_000, bar_earned: 1_000_000, game_club_withdrawn: 1_000_000, bar_withdrawn: 0 },
  { period_month: '2026-09-01', game_club_earned: 20_000_000, bar_earned: 5_000_000, game_club_withdrawn: 6_000_000, bar_withdrawn: 1_000_000, game_club_investments: 1_000_000, bar_reserve_paid: 200_000 },
  { period_month: '2026-10-01', game_club_earned: 18_500_000, bar_earned: 4_200_000, game_club_withdrawn: 5_000_000, bar_withdrawn: 500_000, game_club_reserve_paid: 300_000 },
  { period_month: '2026-11-01', game_club_earned: 9_750_000, bar_earned: 2_100_000, game_club_withdrawn: 2_500_000, bar_withdrawn: 0 },
];
const dailyIncome = ['2026-10-02', '2026-10-15', '2026-11-03', '2026-11-07', '2026-11-12', '2026-11-19']
  .map((date, index) => ({ date, amount: [1_200_000, 900_000, 1_500_000, -100_000, 1_100_000, 700_000][index] }));
const dailyBarIncome = [{ date: '2026-11-03', amount: 300_000 }, { date: '2026-11-12', amount: 450_000 }];

const ledger: SalaryLedger = {
  employees, rates, entries, deleterNames: { 'user-a': 'Aziz Karimov', 'user-b': 'Bek' }, monthlyProfit, dailyIncome, dailyBarIncome,
};

/** The Salaries page's reducers, copied as they stood before this slice. */
function pageOracle(data: SalaryLedger, today: string, employeeId?: string) {
  // SalaryManager.tsx
  const balances = calculateSalaries({ ...data, throughDate: today });
  const summaries = new Map(data.employees.map((employee) => {
    const display = displayedRate(data.rates, employee.id, today);
    return [employee.id, { current: rateInForce(data.rates, employee.id, today), display, status: employeeStatus(employee, display, today), deactivatesOn: scheduledDeactivation(data.rates, employee.id, today), deactivatedFrom: deactivatedFrom(data.rates, employee.id, today) }];
  }));
  const shown = data.employees.filter((e) => !e.deleted_at);
  const shownRates = (() => { const ids = new Set(shown.map((e) => e.id)); return data.rates.filter((r) => ids.has(r.employee_id)); })();
  const shownEntries = (() => { const ids = new Set(shown.map((e) => e.id)); return data.entries.filter((e) => ids.has(e.employee_id)); })();
  const historyEmployee = shown.find((employee) => employee.id === employeeId);
  const upcomingCount = shown.filter((e) => summaries.get(e.id)?.status === 'upcoming').length;
  const activeCount = shown.filter((e) => summaries.get(e.id)?.current?.active).length;
  const activeIds = new Set(shown.filter((e) => summaries.get(e.id)?.display?.active).map((e) => e.id));
  const due = shown
    .filter((e) => summaries.get(e.id)?.display?.active)
    .reduce((sum, e) => sum + salaryOwed(balances[e.id] ?? []), 0);
  const historyMonths = employeeId
    ? balances[employeeId] ?? []
    : combineSalaryMonths(Object.fromEntries(shown.map((e) => [e.id, balances[e.id] ?? []])));
  const paidBySource = salaryPaymentsBySource(data.entries.filter((entry) => entry.date >= `${today.slice(0, 7)}-01`), today);
  const advancesPaid = salaryAdvancesPaid(data.entries, `${today.slice(0, 7)}-01`, today);
  const loans = employeeLoans(data.entries, today);
  const debtSplit = outstandingDebtSplit(data.entries, today);
  const loanRepaidFromSalary = Object.fromEntries(Object.entries(employeeLoans(data.entries.filter((entry) => entry.date >= `${today.slice(0, 7)}-01`), today))
    .map(([id, totals]) => [id, totals.repaidFromSalary]));
  const thisMonth = historyMonths.find((month) => month.month === today.slice(0, 7));
  const maxPayment = (id: string) => maxSalaryPayment(balances[id] ?? []);
  const deletionBalance = (id: string) => shownSalaryBalance(balances[id] ?? []);
  const dueValueHistory = employeeId ? shownSalaryBalance(historyMonths) : due;
  const historyTotals = salaryEarnings(historyMonths);
  const historyLoan = (employeeId ? (historyEmployee ? [historyEmployee] : []) : shown).reduce((sum, employee) => ({
    given: sum.given + (loans[employee.id]?.given ?? 0),
    shortagesCharged: sum.shortagesCharged + (loans[employee.id]?.shortagesCharged ?? 0),
    outstanding: sum.outstanding + (loans[employee.id]?.outstanding ?? 0),
    owedLoans: sum.owedLoans + (debtSplit[employee.id]?.loans ?? 0),
    owedShortages: sum.owedShortages + (debtSplit[employee.id]?.shortages ?? 0),
  }), { given: 0, shortagesCharged: 0, outstanding: 0, owedLoans: 0, owedShortages: 0 });
  const everOwed = historyLoan.given + historyLoan.shortagesCharged > 0;

  // EmployeesView.tsx
  const month = today.slice(0, 7);
  const sorted = [...shown].sort((a, b) => a.name.localeCompare(b.name));
  const inactive = sorted.filter((employee) => !summaries.get(employee.id)?.display?.active);
  const inactiveDue = inactive.reduce((sum, employee) => sum + salaryOwed(balances[employee.id] ?? []), 0);
  const card = (id: string) => {
    const months = balances[id] ?? [];
    const cardMonth = months.find((row) => row.month === month);
    const earnings = salaryEarnings(cardMonth ? [cardMonth] : []);
    const totalBalance = shownSalaryBalance(months);
    const running = salaryRunningBalances(months).find((row) => row.month === month);
    const carried = running ? settledSalaryBalance(running.carriedIn) : totalBalance;
    const balance = running ? settledSalaryBalance(running.closing) : totalBalance;
    return {
      earnings, totalBalance, carried, balance,
      loanLeft: loans[id]?.outstanding ?? 0,
      advanced: advancesPaid[id] ?? 0,
      paidSources: (['game_club', 'bar'] as const).map((source) => ({ source, amount: paidBySource[id]?.[source] ?? 0 })),
      shortages: debtSplit[id]?.shortages ?? 0,
      owedLoans: debtSplit[id]?.loans ?? 0,
      repaidFromSalary: loanRepaidFromSalary[id] ?? 0,
    };
  };

  // PayrollGlance.tsx
  const combined = combineSalaryMonths(Object.fromEntries(shown.map((employee) => [employee.id, balances[employee.id] ?? []])));
  const owedSlices = toDonutSlices(shown
    .filter((employee) => activeIds.has(employee.id))
    .map((employee) => ({ key: employee.id, label: employee.name, value: salaryOwed(balances[employee.id] ?? []) })), { key: 'other', label: 'Other' });
  const owedTotal = owedSlices.reduce((sum, slice) => sum + slice.value, 0);
  const glanceCurrent = new Map(combined.map((row) => [row.month, row])).get(month);

  // HistoryView.tsx
  const staff = historyEmployee ? [historyEmployee] : shown;
  const absent = new Map(staff.map((employee) => [employee.id, absentDates(shownEntries, employee.id)]));
  const earnedOn = (date: string) => staff.reduce((sum, employee) => sum + (dailyBasePay(employee, shownRates, date, absent.get(employee.id)) ?? 0), 0);
  const kpiByDay = Object.assign({}, ...historyMonths.map((row) => row.kpiByDay));
  const running = salaryRunningBalances(historyMonths);

  // OperationsForms.tsx (the balance tile; the advance's "Balance after" uses salaryBalance of the same months)
  const formBalance = (id: string) => shownSalaryBalance(balances[id] ?? []);

  return {
    balances, summaries, shown, shownRates, shownEntries, upcomingCount, activeCount, activeIds, due, historyMonths, thisMonth, maxPayment, deletionBalance,
    dueValueHistory, historyTotals, historyLoan, everOwed, inactiveDue, card, combined, owedSlices, owedTotal, glanceCurrent, staff, earnedOn, kpiByDay, running,
    formBalance, loans, debtSplit,
  };
}

function expectSameFigures(data: SalaryLedger, today: string, employeeId?: string) {
  const oracle = pageOracle(data, today, employeeId);
  const overview = buildSalaryOverview(data, { throughDate: today, employeeId });

  // The KPI calculation itself is unchanged: the balances are calculateSalaries' own.
  expect(overview.balances).toEqual(oracle.balances);
  expect(overview.summaries).toEqual(oracle.summaries);
  expect(overview.employees).toEqual(oracle.shown);
  expect(overview.rates).toEqual(oracle.shownRates);
  expect(overview.entries).toEqual(oracle.shownEntries);

  // Headline cards (SAL-R03, R04, R19 to R23, R72).
  expect(overview.club.activeCount).toBe(oracle.activeCount);
  expect(overview.club.upcomingCount).toBe(oracle.upcomingCount);
  expect(overview.club.activeIds).toEqual(oracle.activeIds);
  expect(overview.club.activeDue).toBe(oracle.due);
  expect(overview.history.due).toBe(oracle.dueValueHistory);
  expect(overview.history.months).toEqual(oracle.historyMonths);
  expect(overview.history.thisMonth).toEqual(oracle.thisMonth);
  expect(overview.history.totals).toEqual(oracle.historyTotals);
  expect(overview.history.debt).toEqual(oracle.historyLoan);
  expect(overview.history.everOwed).toBe(oracle.everOwed);

  // Employees tab: the deactivated total and every card (SAL-R07 to R10, R24, R25, R55, R72).
  expect(overview.club.inactiveDue).toBe(oracle.inactiveDue);
  for (const employee of data.employees) {
    const card = oracle.card(employee.id);
    const figures = salaryEmployeeFigures(overview, employee.id);
    expect(figures.months).toEqual(oracle.balances[employee.id]);
    expect(figures.month.earnings).toEqual(card.earnings);
    expect(figures.balance).toBe(card.totalBalance);
    expect(figures.month.carriedIn).toBe(card.carried);
    expect(figures.month.closing).toBe(card.balance);
    // What the month alone left (SAL-R82): the shown carried-in plus it is the shown month balance, which in the
    // business month is the shown balance (the record form's tile), and it is the month's earned − paid, whole sums apart.
    expect(figures.month.left).toBe(shownWhole(card.balance) - shownWhole(card.carried));
    expect(shownWhole(card.carried) + figures.month.left).toBe(shownWhole(figures.month.closing));
    expect(Math.abs(figures.month.left - (card.earnings.earned - card.earnings.paid))).toBeLessThan(2);
    expect(shownWhole(figures.month.closing)).toBe(shownWhole(figures.balance));
    expect(figures.loans.outstanding).toBe(card.loanLeft);
    expect(figures.month.advancesPaid).toBe(card.advanced);
    expect((['game_club', 'bar'] as const).map((source) => ({ source, amount: figures.month.paidBySource[source] }))).toEqual(card.paidSources);
    expect(figures.debt.shortages).toBe(card.shortages);
    expect(figures.debt.loans).toBe(card.owedLoans);
    expect(figures.month.loanRepaidFromSalary).toBe(card.repaidFromSalary);
    // The record form's cap and balance tile, the delete warning, and the repayment checks (SAL-R38, R39, R46, R71).
    expect(figures.maxPayment).toBe(oracle.maxPayment(employee.id));
    expect(figures.balance).toBe(oracle.deletionBalance(employee.id));
    expect(figures.balance).toBe(oracle.formBalance(employee.id));
    expect(figures.loans.since).toBe(oracle.loans[employee.id]?.since ?? '');
    expect(figures.totals).toEqual(salaryEarnings(oracle.balances[employee.id]));
  }

  // Payroll glance (SAL-R26): the same combined months, each slice's value, and the donut total.
  expect(overview.club.months).toEqual(oracle.combined);
  expect(overview.club.thisMonth).toEqual(oracle.glanceCurrent);
  // As PayrollGlance folds them.
  const slices = toDonutSlices(overview.employees
    .filter((employee) => overview.club.activeIds.has(employee.id))
    .map((employee) => ({ key: employee.id, label: employee.name, value: salaryEmployeeFigures(overview, employee.id).owed })), { key: 'other', label: 'Other' });
  expect(slices).toEqual(oracle.owedSlices);
  expect(overview.club.activeDue).toBeCloseTo(oracle.owedTotal, 6);

  // History body (SAL-R14, R27, R29).
  expect(overview.history.kpiByDay).toEqual(oracle.kpiByDay);
  expect(overview.history.running).toEqual(oracle.running);
  // As HistoryView picks them: the history's employee, or everyone shown.
  const historyEmployee = overview.employees.find((employee) => employee.id === employeeId);
  const staff = historyEmployee ? [historyEmployee] : overview.employees;
  const basePayOn = salaryBasePayOn(staff, overview.rates, overview.entries);
  for (const date of ['2026-08-15', '2026-09-30', '2026-10-14', '2026-10-15', '2026-11-07', '2026-11-10', '2026-11-20', '2026-12-01']) {
    expect(basePayOn(date)).toBe(oracle.earnedOn(date));
  }
  return { overview, oracle, slices };
}

describe('buildSalaryOverview: the page figures, unchanged (golden test)', () => {
  it('club-wide: every card, glance and history figure equals the page reducers', () => {
    const { overview, slices } = expectSameFigures(ledger, TODAY);
    // The fixture reaches every case it is meant to.
    // Six active staff are owed: the donut shows four and folds the two smallest into "Other".
    expect(slices.map((slice) => slice.key)).toEqual(['bobur', 'aziz', 'dilnoza', 'nodir', 'other']);
    expect(slices.at(-1)?.value).toBe(overview.byEmployee.otabek.owed + overview.byEmployee.sevara.owed);
    expect(overview.summaries.get('farrukh')?.status).toBe('upcoming');
    expect(overview.summaries.get('kamola')?.display?.active).toBe(false);
    expect(overview.employees.map((employee) => employee.id)).not.toContain('gulnora');
    expect(overview.byEmployee.gulnora.months.length).toBeGreaterThan(0);
    expect(salaryBalance(overview.byEmployee.murod.months)).toBeCloseTo(0.67, 2);
    expect(overview.byEmployee.murod).toMatchObject({ balance: 0, owed: 0, maxPayment: 0 });
    expect(overview.byEmployee.zafar.balance).toBeLessThan(0);
    expect(overview.byEmployee.kamola.owed).toBeGreaterThan(0);
    expect(overview.club.inactiveDue).toBe(overview.byEmployee.kamola.owed);
    expect(overview.byEmployee.aziz.totals.kpi).toBeGreaterThan(0); // owner-profit KPI
    expect(overview.byEmployee.bobur.totals.kpi).toBeGreaterThan(0); // overall-profit KPI
    expect(overview.byEmployee.dilnoza.totals.kpi).toBeGreaterThan(0); // Game Club income KPI
    expect(overview.byEmployee.bobur.month).toMatchObject({ advancesPaid: 700_000, loanRepaidFromSalary: 200_000 });
    expect(overview.byEmployee.bobur.month.paidBySource).toEqual({ game_club: 1_100_000, bar: 0 });
    expect(overview.byEmployee.bobur.loans).toMatchObject({ given: 600_000, outstanding: 300_000, since: '2026-10-10' });
    expect(overview.byEmployee.dilnoza.debt).toEqual({ loans: 0, shortages: 100_000 });
    expect(overview.history.everOwed).toBe(true);
    expect(overview.club).toMatchObject({ activeCount: 7, upcomingCount: 1 });
  });

  it.each([
    ['an active employee with loans, advances and repayments', 'bobur'],
    ['an employee with a bar shortage', 'dilnoza'],
    ['a deactivated employee', 'kamola'],
    ['an employee with an advance', 'zafar'],
    ['an upcoming employee', 'farrukh'],
    ['a settled employee', 'murod'],
    ['a hidden employee', 'gulnora'],
    ['an unknown employee', 'nobody'],
  ])('one employee\'s history: %s', (_label, employeeId) => {
    expectSameFigures(ledger, TODAY, employeeId);
  });

  it('other business dates: the first of a month, and before anyone joined', () => {
    expectSameFigures(ledger, '2026-11-01');
    expectSameFigures(ledger, '2026-10-31', 'bobur');
    expectSameFigures({ ...ledger, employees: [person('later', 'Later', '2027-01-01')], rates: [rate('r-later', 'later', '2027-01-01')], entries: [] }, TODAY);
  });

  it('a month paid ahead of what it earned left a negative amount, and the carried-in amount still adds up to the balance (SAL-R82)', () => {
    // Joined 21 October at 100 000 a day: October earned 1 100 000 and carried it into November; by 5 November it
    // earned 500 000 and was paid 800 000, so November alone left −300 000 and the balance is 800 000.
    const data: SalaryLedger = {
      ...ledger,
      employees: [person('ahead', 'Ahead', '2026-10-21')],
      rates: [rate('r-ahead', 'ahead', '2026-10-21')],
      entries: [entry('ahead', '2026-11-03', 'payment', 800_000)],
    };
    const { month } = buildSalaryOverview(data, { throughDate: '2026-11-05' }).byEmployee.ahead;
    expect(month).toMatchObject({ carriedIn: 1_100_000, left: -300_000, closing: 800_000 });
    expect(month.earnings).toMatchObject({ earned: 500_000, paid: 800_000 });
  });

  it('an empty ledger has nothing earned, owed or paid', () => {
    const { overview } = expectSameFigures(EMPTY_SALARY_LEDGER, TODAY);
    expect(overview.club).toMatchObject({ activeCount: 0, upcomingCount: 0, activeDue: 0, inactiveDue: 0, months: [], thisMonth: undefined });
    expect(overview.history).toMatchObject({ due: 0, everOwed: false, months: [] });
    expect(salaryEmployeeFigures(overview, 'nobody')).toBe(EMPTY_SALARY_EMPLOYEE_FIGURES);
    expect(salaryEmployeeFigures(overview, undefined)).toBe(EMPTY_SALARY_EMPLOYEE_FIGURES);
    expect(EMPTY_SALARY_EMPLOYEE_FIGURES).toMatchObject({ balance: 0, owed: 0, maxPayment: 0, loans: { outstanding: 0, since: '' }, debt: { loans: 0, shortages: 0 } });
  });

  it('defaults the month to the business month, and can be asked for another', () => {
    expect(buildSalaryOverview(ledger, { throughDate: TODAY }).month).toBe('2026-11');
    const october = buildSalaryOverview(ledger, { throughDate: TODAY, month: '2026-10' });
    expect(october.byEmployee.bobur.month.earnings).toEqual(salaryEarnings(october.byEmployee.bobur.months.filter((row) => row.month === '2026-10')));
  });

  it('an earlier month counts its own payments, advances and repayments only (October asked on 20 November)', () => {
    const october = buildSalaryOverview(ledger, { throughDate: TODAY, month: '2026-10' });
    // November's advance (12 Nov), payment from collected money (3 Nov) and repayment from salary (8 Nov) stay out.
    expect(october.byEmployee.bobur.month).toMatchObject({
      advancesPaid: 0,
      loanRepaidFromSalary: 0,
      paidBySource: { game_club: 1_300_000, bar: 500_000 },
    });
    expect(october.byEmployee.dilnoza.month).toMatchObject({ advancesPaid: 0, loanRepaidFromSalary: 0, paidBySource: { game_club: 0, bar: 0 } });
    expect(october.byEmployee.zafar.month).toMatchObject({ advancesPaid: 600_000, paidBySource: { game_club: 600_000, bar: 0 } });
    expect(october.byEmployee.aziz.month.paidBySource).toEqual({ game_club: 2_500_000, bar: 0 });
    // The month's paid figures agree with what the month's row counts as paid.
    for (const id of ['bobur', 'aziz', 'zafar']) {
      const { paidBySource, earnings } = october.byEmployee[id].month;
      expect(paidBySource.game_club + paidBySource.bar).toBe(earnings.paid);
    }
    // Loans and debts stay as of the business date, whatever month is asked.
    expect(october.byEmployee.bobur.loans).toEqual(buildSalaryOverview(ledger, { throughDate: TODAY }).byEmployee.bobur.loans);
    // In the business month the bound is the business date: November's own figures.
    const november = buildSalaryOverview(ledger, { throughDate: TODAY, month: '2026-11' });
    expect(november.byEmployee.bobur.month).toMatchObject({ advancesPaid: 700_000, loanRepaidFromSalary: 200_000 });
  });
});

describe('withSalaryEntries: the optimistic update after a write (SAL-R30)', () => {
  it('equals the page\'s merge of re-read entries, profit change included', () => {
    const recorded = entry('aziz', '2026-11-18', 'payment', 400_000);
    const deletedBefore = entries.find((row) => row.kind === 'bonus' && row.employee_id === 'bobur')!;
    const nextEntries = [...entries.filter((row) => row !== deletedBefore), { ...deletedBefore, deleted_at: '2026-11-19T00:00:00Z', deleted_by: 'user-c' }, recorded];
    const changes = { entries: nextEntries, deleterNames: { 'user-c': 'Sardor' } };

    for (const employeeId of [undefined, 'aziz']) {
      const before = buildSalaryOverview(ledger, { throughDate: TODAY, employeeId });
      const after = withSalaryEntries(before, changes);
      // The page's own setData merge before this slice.
      const merged: SalaryLedger = {
        ...ledger,
        entries: changes.entries,
        deleterNames: { ...ledger.deleterNames, ...changes.deleterNames },
        monthlyProfit: applySalaryPaymentChanges(ledger.monthlyProfit, ledger.entries, changes.entries),
      };
      expect(after.ledger).toEqual(merged);
      expect(after.employeeId).toBe(employeeId);
      expectSameFigures(merged, TODAY, employeeId);
      expect(after).toEqual(buildSalaryOverview(merged, { throughDate: TODAY, employeeId }));
      // A payment lowers the KPI base like a full reload would; the payment itself counts as paid.
      expect(after.byEmployee.aziz.totals.paid).toBe(before.byEmployee.aziz.totals.paid + 400_000);
      expect(after.ledger.deleterNames).toEqual({ 'user-a': 'Aziz Karimov', 'user-b': 'Bek', 'user-c': 'Sardor' });
    }
  });
});

describe('the month\'s salary in its three meanings (V1)', () => {
  it('names earned, paid and cash out apart: November through 20 November', () => {
    const { club } = buildSalaryOverview(ledger, { throughDate: TODAY });
    expect(club.monthSalary.earned).toBe(club.thisMonth!.earned);
    expect(club.monthSalary.paid).toBe(club.thisMonth!.paid);
    // Paid: payments and advances of the shown staff, plus debt repaid from salary (Bobur 200 000, Dilnoza 20 000).
    expect(club.monthSalary.paid).toBe(400_000 + 700_000 + 200_000 + 1_000_000 + 900_000 + 20_000 + 666_666);
    // Cash out: every live payment's salary expense; no repayment, the deleted payment left out.
    expect(club.monthSalary.cashOut).toBe(400_000 + 700_000 + 1_000_000 + 900_000 + 666_666);
    expect(club.monthSalary.cashOut).toBe(salaryCashOutForMonth(salaryExpensesOfEntries(entries), '2026-11'));
  });

  it('cash out counts a loan and a hidden employee\'s payment, which paid leaves out (October)', () => {
    const { club } = buildSalaryOverview(ledger, { throughDate: TODAY, month: '2026-10' });
    // Bobur 1 000 000 + 500 000 (bar) + 300 000 (reserve) + 600 000 (a loan); Aziz 2 500 000; Zafar 600 000; Gulnora (hidden) 800 000.
    expect(club.monthSalary.cashOut).toBe(6_300_000);
    expect(club.monthSalary.paid).toBe(club.thisMonth!.paid);
    expect(club.monthSalary.paid).toBe(1_000_000 + 500_000 + 300_000 + 2_500_000 + 600_000);
    // Loans (D1): what the shown staff were lent in the month, Bobur's 600 000; the Telegram report's loans line.
    expect(club.monthSalary.loans).toBe(600_000);
  });

  it('loans are what the month lent, never salary paid, and leave hidden staff out like paid (D1)', () => {
    const { club } = buildSalaryOverview(ledger, { throughDate: TODAY });
    // November lent nothing to the shown staff.
    expect(club.monthSalary.loans).toBe(0);
    const lent = { ...ledger, entries: [...entries, entry('aziz', '2026-11-18', 'payment', 250_000, { is_loan: true })] };
    const after = buildSalaryOverview(lent, { throughDate: TODAY }).club.monthSalary;
    expect(after.loans).toBe(250_000);
    expect(after.paid).toBe(club.monthSalary.paid);
    expect(after.cashOut).toBe(club.monthSalary.cashOut + 250_000);
  });

  it('names the part of paid that was bar shortages repaid from salary (shortage-charge-bar-cost-credit.md)', () => {
    const overview = buildSalaryOverview(ledger, { throughDate: TODAY });
    // Dilnoza's 20 000 paid back her charge; Bobur's 200 000 paid back his loan, no shortage.
    expect(overview.club.monthSalary.repaidFromSalaryShortages).toBe(20_000);
    expect(overview.byEmployee.dilnoza.loans.repaidFromSalaryShortages).toBe(20_000);
    expect(overview.byEmployee.bobur.loans.repaidFromSalaryShortages).toBe(0);
    expect(overview.byEmployee.kamola.loans.repaidFromSalaryShortages).toBe(0);
    // October repaid nothing from salary.
    expect(buildSalaryOverview(ledger, { throughDate: TODAY, month: '2026-10' }).club.monthSalary.repaidFromSalaryShortages).toBe(0);
    // A repayment to the owner is no salary expense.
    const toOwner = { ...ledger, entries: [...entries, entry('dilnoza', '2026-11-12', 'loan_repayment', 30_000, { loan_repaid_from: 'owner' })] };
    expect(buildSalaryOverview(toOwner, { throughDate: TODAY }).club.monthSalary.repaidFromSalaryShortages).toBe(20_000);
  });

  it('counts a repayment made before the charge it pays in the charge\'s month, the month and the employee alike', () => {
    // Aziz: lent 30 000 on 5 Oct, repaid 80 000 from salary on 31 Oct, charged 50 000 on 5 Nov.
    const early = { ...ledger, entries: [...entries,
      entry('aziz', '2026-10-05', 'payment', 30_000, { is_loan: true }),
      entry('aziz', '2026-10-31', 'loan_repayment', 80_000, { loan_repaid_from: 'salary' }),
      entry('aziz', '2026-11-05', 'shortage_charge', 50_000),
    ] };
    const october = buildSalaryOverview(early, { throughDate: '2026-10-31', month: '2026-10' });
    expect(october.club.monthSalary.repaidFromSalaryShortages).toBe(0);
    expect(october.byEmployee.aziz.loans.repaidFromSalaryShortages).toBe(0);
    const november = buildSalaryOverview(early, { throughDate: TODAY });
    expect(november.club.monthSalary.repaidFromSalaryShortages).toBe(20_000 + 50_000);
    expect(november.byEmployee.aziz.loans.repaidFromSalaryShortages).toBe(50_000);
    // Read later, October still has none: the piece sits on the charge's day.
    expect(buildSalaryOverview(early, { throughDate: TODAY, month: '2026-10' }).club.monthSalary.repaidFromSalaryShortages).toBe(0);
  });

  it('a payment dated after the business date is not cash out yet, and an empty ledger has none', () => {
    const later = { ...ledger, entries: [...entries, entry('aziz', '2026-11-25', 'payment', 5_000_000)] };
    expect(buildSalaryOverview(later, { throughDate: TODAY }).club.monthSalary.cashOut)
      .toBe(buildSalaryOverview(ledger, { throughDate: TODAY }).club.monthSalary.cashOut);
    expect(buildSalaryOverview(EMPTY_SALARY_LEDGER, { throughDate: TODAY }).club.monthSalary).toEqual({ earned: 0, paid: 0, loans: 0, repaidFromSalaryShortages: 0, cashOut: 0 });
  });
});
