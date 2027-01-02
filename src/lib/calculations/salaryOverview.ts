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
  salaryCashOutForMonth,
  salaryEarnings,
  salaryExpensesOfEntries,
  salaryOwed,
  salaryPaymentsBySource,
  salaryRunningBalances,
  scheduledDeactivation,
  settledSalaryBalance,
  shownSalaryBalance,
  type EmployeeLoanTotals,
  type SalaryDailyIncome,
  type SalaryEmployee,
  type SalaryEmployeeStatus,
  type SalaryEntry,
  type SalaryMonth,
  type SalaryProfitMonth,
  type SalaryRate,
} from './salaries';
import { roundMoney } from './roundMoney';
import { outstandingDebtSplit, shortageRepaidByRepayment, shortageSalaryRows } from './shortageCharges';
import { monthRange } from '@/lib/utils';

/**
 * Every salary figure of a club in one result, built from the salary ledger by
 * one pure function (`buildSalaryOverview`). The Salaries page (cards, glance,
 * history, record form) reads only this; any other surface that shows a
 * salary figure loads it through `loadSalaryOverview` (src/lib/usecases/salaries.ts).
 */

/** Everything the salary figures are computed from, as the database holds it through one business date. */
export interface SalaryLedger {
  /** Every employee, hidden (deleted) ones too: their fixed pay is part of the KPI groups. */
  employees: SalaryEmployee[];
  rates: SalaryRate[];
  /** Entries dated through the business date, with where each payment's money came from (212). */
  entries: SalaryEntry[];
  /** Who deleted each deleted rate or entry, by user id. */
  deleterNames: Record<string, string>;
  /** `get_salary_profit_snapshot` `monthlyBalances`. */
  monthlyProfit: SalaryProfitMonth[];
  /** `get_salary_profit_snapshot` `dailyGameClubIncome` (absent before migration 134). */
  dailyIncome: SalaryDailyIncome[];
  /** `get_salary_daily_bar_income` (migration 214): each day's part of the month's profit KPI. Empty before 214 and for a member who may not read bar sales. */
  dailyBarIncome: SalaryDailyIncome[];
}

export const EMPTY_SALARY_LEDGER: SalaryLedger = {
  employees: [], rates: [], entries: [], deleterNames: {}, monthlyProfit: [], dailyIncome: [], dailyBarIncome: [],
};

export interface SalaryOverviewParams {
  /** The club's business date: entries after it never count, and it decides who is active. */
  throughDate: string;
  /** The month the per-employee month figures are for (yyyy-MM); the business month by default. */
  month?: string;
  /** One employee's history; without it the history figures cover every shown employee. */
  employeeId?: string;
}

export type SalaryEarnings = ReturnType<typeof salaryEarnings>;
export type SalaryRunningMonth = ReturnType<typeof salaryRunningBalances>[number];

/** Rate shown for an employee, the rate in force on the business date, and the resulting status. */
export interface SalaryRateSummary {
  current: SalaryRate | undefined;
  display: SalaryRate | undefined;
  status: SalaryEmployeeStatus;
  /** Future date this employee is due to stop accruing, if one is set. */
  deactivatesOn: string | undefined;
  /** First day without accrual for an employee who is inactive now. */
  deactivatedFrom: string | undefined;
}

/** One employee's figures for the overview's month. */
export interface SalaryEmployeeMonthFigures {
  /** Base, KPI, bonus, fine, earned and paid of that month alone. */
  earnings: SalaryEarnings;
  /** What earlier months left, owed or advanced, read as settled under one sum either way. */
  carriedIn: number;
  /** The month's closing balance (carried in + the month's balance), read as settled. */
  closing: number;
  /**
   * What the month alone left: its earned minus paid (negative when more was paid than earned),
   * in whole sums as the page shows them, so the shown `carriedIn` plus this is the shown
   * `closing` figure for figure (SAL-R82). 0 for a month with nothing in it.
   */
  left: number;
  /** Live payments of the month (through its last day, or the business date in the business month), by the side they came from (Game Club, Bar). */
  paidBySource: { game_club: number; bar: number };
  /** Live advances of the month, bounded the same way (part of paid). */
  advancesPaid: number;
  /** Debt repayments of the month taken from salary, bounded the same way (part of paid, no cash moved). */
  loanRepaidFromSalary: number;
}

/** One employee's salary figures, all months together unless named otherwise. */
export interface SalaryEmployeeFigures {
  months: SalaryMonth[];
  /** Base, KPI, bonus, fine, earned and paid across every month. */
  totals: SalaryEarnings;
  /** The balance as shown: positive owed, negative an advance, under one sum either way 0. */
  balance: number;
  /** What the club owes the employee (0 when settled or advanced). */
  owed: number;
  /** The most a new salary payment may be, in whole sums. */
  maxPayment: number;
  month: SalaryEmployeeMonthFigures;
  /** Loans and bar shortages charged to them, what came back, and what is still owed. */
  loans: EmployeeLoanTotals;
  /** What is still owed, split into loans and bar shortages (repayments take the oldest first). */
  debt: { loans: number; shortages: number };
}

/** Loans and bar shortages of a set of employees, added together. */
export interface SalaryDebtTotals {
  given: number;
  shortagesCharged: number;
  outstanding: number;
  owedLoans: number;
  owedShortages: number;
}

/** The history's figures: one employee, or every shown employee added together. */
export interface SalaryHistoryFigures {
  months: SalaryMonth[];
  /** Each month with what carried into it and its closing balance, oldest first. */
  running: SalaryRunningMonth[];
  totals: SalaryEarnings;
  /** The overview's month among `months`, if any. */
  thisMonth: SalaryMonth | undefined;
  /** KPI earned per day across `months`. */
  kpiByDay: Record<string, number>;
  /** One employee's shown balance (negative an advance), or the club's active total due. */
  due: number;
  debt: SalaryDebtTotals;
  /** Anything was ever lent or charged. */
  everOwed: boolean;
  /**
   * The shortage part of each live debt repayment from salary through the
   * business date, by salary entry id (`shortageRepaidByRepayment`): what the
   * transaction row names as repaid shortages, a salary cost with no cash (228).
   */
  shortageRepaidByEntry: Record<string, number>;
}

export interface SalaryClubFigures {
  /** Shown employees whose rate in force on the business date is active. */
  activeCount: number;
  /** Shown employees who join after the business date with active terms. */
  upcomingCount: number;
  /** Shown employees whose displayed rate is active: their balance counts toward the total due. */
  activeIds: ReadonlySet<string>;
  /** Total due: what is owed to active staff; an advance or a settled balance adds nothing. */
  activeDue: number;
  /** What is still owed to deactivated staff. */
  inactiveDue: number;
  /** Every shown employee's months added together. */
  months: SalaryMonth[];
  /** The overview's month among `months`, if any. */
  thisMonth: SalaryMonth | undefined;
  /** The overview's month in the three meanings "salary of the month" has. */
  monthSalary: SalaryMonthMoney;
}

/**
 * "Salary of the month" means three things, each named once (V1 in
 * docs/plans/unified-repositories-use-cases.md): no surface may show one of
 * them under another's name. Decision D1 (14 Dec 2026,
 * docs/plans/close-known-differences.md): "salaries of the month" on every
 * surface is `paid`, the Salaries page's figure; the Telegram report shows it
 * as "Зарплаты за месяц" and the month's `loans` on their own line beside it.
 */
export interface SalaryMonthMoney {
  /** Accrued for the month: base + KPI + bonus - fine of the shown employees (`thisMonth.earned`). */
  earned: number;
  /** Paid as salary in the month by the shown employees: payments and advances, no loans, plus debt repaid from salary (`countsAsSalaryPaid`). */
  paid: number;
  /** Lent to the shown employees in the month (live loans, 209): cash out, but not salary (D1). */
  loans: number;
  /**
   * The part of `paid` that was bar shortages repaid from salary in the month
   * (`shortageSalaryRows`): no cash moved, and accounting profit counts it as
   * a salary expense (docs/plans/shortage-charge-bar-cost-credit.md).
   */
  repaidFromSalaryShortages: number;
  /**
   * Cash that left as salary in the month (`salaryCashOutForMonth`): every
   * live payment's salary expense, advances and loans too, of every employee,
   * hidden ones included, since the money left either way. No surface shows
   * it as "salaries" (D1); it is `paid` + `loans` less what was repaid from
   * salary, for the shown employees.
   */
  cashOut: number;
}

export interface SalaryOverview {
  throughDate: string;
  month: string;
  employeeId: string | undefined;
  ledger: SalaryLedger;
  /** `calculateSalaries` per employee, hidden employees too. */
  balances: Record<string, SalaryMonth[]>;
  summaries: Map<string, SalaryRateSummary>;
  /** Employees not hidden by the owner, in ledger order; every list, total and history covers only them. */
  employees: SalaryEmployee[];
  /** Rates and entries of the shown employees. */
  rates: SalaryRate[];
  entries: SalaryEntry[];
  /** Per employee, hidden employees too. */
  byEmployee: Record<string, SalaryEmployeeFigures>;
  club: SalaryClubFigures;
  history: SalaryHistoryFigures;
}

const NO_LOANS: EmployeeLoanTotals = { given: 0, shortagesCharged: 0, repaidFromSalary: 0, repaidFromSalaryShortages: 0, repaidToOwner: 0, outstanding: 0, since: '' };
const NO_DEBT = { loans: 0, shortages: 0 };
const NO_PAID_BY_SOURCE = { game_club: 0, bar: 0 };

/** An amount in whole sums as `formatCurrency` shows it: half away from zero, never −0. */
const shownWholeSums = (amount: number) => (Math.sign(amount) * Math.round(Math.abs(amount))) || 0;

function employeeFigures(months: SalaryMonth[], month: string, extra: Pick<SalaryEmployeeFigures, 'loans' | 'debt'> & Omit<SalaryEmployeeMonthFigures, 'earnings' | 'carriedIn' | 'closing' | 'left'>): SalaryEmployeeFigures {
  const monthRow = months.find((row) => row.month === month);
  const balance = shownSalaryBalance(months);
  const running = salaryRunningBalances(months).find((row) => row.month === month);
  // Whatever earlier months left, owed or advanced, carries into this month.
  const carriedIn = running ? settledSalaryBalance(running.carriedIn) : balance;
  const closing = running ? settledSalaryBalance(running.closing) : balance;
  return {
    months,
    totals: salaryEarnings(months),
    balance,
    owed: salaryOwed(months),
    maxPayment: maxSalaryPayment(months),
    month: {
      earnings: salaryEarnings(monthRow ? [monthRow] : []),
      carriedIn,
      closing,
      // The month's earned − paid (closing − carried in), taken from the two shown figures so the three add up.
      left: shownWholeSums(closing) - shownWholeSums(carriedIn),
      paidBySource: extra.paidBySource,
      advancesPaid: extra.advancesPaid,
      loanRepaidFromSalary: extra.loanRepaidFromSalary,
    },
    loans: extra.loans,
    debt: extra.debt,
  };
}

/** The figures of an employee the overview does not know: nothing earned, paid or owed. */
export const EMPTY_SALARY_EMPLOYEE_FIGURES: SalaryEmployeeFigures = employeeFigures([], '', {
  loans: NO_LOANS, debt: NO_DEBT, paidBySource: NO_PAID_BY_SOURCE, advancesPaid: 0, loanRepaidFromSalary: 0,
});

/** One employee's figures, or empty ones for an id the overview does not know. */
export function salaryEmployeeFigures(overview: Pick<SalaryOverview, 'byEmployee'>, employeeId: string | undefined | null): SalaryEmployeeFigures {
  return (employeeId ? overview.byEmployee[employeeId] : undefined) ?? EMPTY_SALARY_EMPLOYEE_FIGURES;
}

/**
 * Every salary figure the Salaries page shows, from one ledger read:
 * `calculateSalaries` per employee (SAL-R16), the totals of the headline cards
 * (SAL-R19 to R24), the card and balance-modal figures (SAL-R24, R25, R55),
 * the Payroll glance (SAL-R26), the history (SAL-R23, R29) and the debts
 * (SAL-R72). Pure, so an optimistic change re-derives it without a refetch.
 */
export function buildSalaryOverview(ledger: SalaryLedger, params: SalaryOverviewParams): SalaryOverview {
  const { throughDate, employeeId } = params;
  const month = params.month ?? throughDate.slice(0, 7);
  const { from: monthStart, to: monthEnd } = monthRange(month);
  // The month's own payments, advances and repayments: an earlier month ends at
  // its last day, the business month at the business date.
  const monthThrough = monthEnd < throughDate ? monthEnd : throughDate;
  const balances = calculateSalaries({ ...ledger, throughDate });
  // One pass per employee instead of re-filtering every rate on each lookup.
  const summaries = new Map<string, SalaryRateSummary>(ledger.employees.map((employee) => {
    const display = displayedRate(ledger.rates, employee.id, throughDate);
    return [employee.id, {
      current: rateInForce(ledger.rates, employee.id, throughDate),
      display,
      status: employeeStatus(employee, display, throughDate),
      deactivatesOn: scheduledDeactivation(ledger.rates, employee.id, throughDate),
      deactivatedFrom: deactivatedFrom(ledger.rates, employee.id, throughDate),
    }];
  }));
  // Hidden employees stay in the ledger for the KPI calculation above, which
  // their fixed pay is part of, but leave every list, total and history.
  const employees = ledger.employees.filter((employee) => !employee.deleted_at);
  const shownIds = new Set(employees.map((employee) => employee.id));
  const rates = ledger.rates.filter((rate) => shownIds.has(rate.employee_id));
  const entries = ledger.entries.filter((entry) => shownIds.has(entry.employee_id));

  const monthEntries = ledger.entries.filter((entry) => entry.date >= monthStart);
  const paidBySource = salaryPaymentsBySource(monthEntries, monthThrough);
  const advancesPaid = salaryAdvancesPaid(ledger.entries, monthStart, monthThrough);
  // Loans (209) and bar shortages charged to staff (215), through the business date.
  const loans = employeeLoans(ledger.entries, throughDate);
  // The shortage part of each repayment from salary, through the business date.
  const shortageRepaid: Record<string, number> = {};
  const repaidParts = shortageRepaidByRepayment(ledger.entries, throughDate);
  for (const entry of ledger.entries) {
    const part = repaidParts[entry.id];
    if (part !== undefined) shortageRepaid[entry.employee_id] = roundMoney((shortageRepaid[entry.employee_id] ?? 0) + part);
  }
  const debtSplit = outstandingDebtSplit(ledger.entries, throughDate);
  const monthLoans = employeeLoans(monthEntries, monthThrough);
  const byEmployee: Record<string, SalaryEmployeeFigures> = Object.fromEntries(ledger.employees.map((employee) => [
    employee.id,
    employeeFigures(balances[employee.id] ?? [], month, {
      loans: loans[employee.id] ? { ...loans[employee.id], repaidFromSalaryShortages: shortageRepaid[employee.id] ?? 0 } : NO_LOANS,
      debt: debtSplit[employee.id] ?? NO_DEBT,
      paidBySource: paidBySource[employee.id] ?? NO_PAID_BY_SOURCE,
      advancesPaid: advancesPaid[employee.id] ?? 0,
      loanRepaidFromSalary: monthLoans[employee.id]?.repaidFromSalary ?? 0,
    }),
  ]));
  const figuresOf = (id: string) => byEmployee[id] ?? EMPTY_SALARY_EMPLOYEE_FIGURES;

  const activeShown = employees.filter((employee) => summaries.get(employee.id)?.display?.active);
  // Deactivated staff keep their balance on their card but stay out of the club's total due;
  // under one sum owed reads as settled and adds nothing.
  const activeDue = activeShown.reduce((sum, employee) => sum + figuresOf(employee.id).owed, 0);
  const inactiveDue = [...employees].sort((a, b) => a.name.localeCompare(b.name))
    .filter((employee) => !summaries.get(employee.id)?.display?.active)
    .reduce((sum, employee) => sum + figuresOf(employee.id).owed, 0);
  const clubMonths = combineSalaryMonths(Object.fromEntries(employees.map((employee) => [employee.id, balances[employee.id] ?? []])));
  const clubThisMonth = clubMonths.find((row) => row.month === month);
  const club: SalaryClubFigures = {
    activeCount: employees.filter((employee) => summaries.get(employee.id)?.current?.active).length,
    upcomingCount: employees.filter((employee) => summaries.get(employee.id)?.status === 'upcoming').length,
    activeIds: new Set(activeShown.map((employee) => employee.id)),
    activeDue,
    inactiveDue,
    months: clubMonths,
    thisMonth: clubThisMonth,
    monthSalary: {
      earned: clubThisMonth?.earned ?? 0,
      paid: clubThisMonth?.paid ?? 0,
      loans: roundMoney(employees.reduce((sum, employee) => sum + (monthLoans[employee.id]?.given ?? 0), 0)),
      repaidFromSalaryShortages: roundMoney(shortageSalaryRows(entries, monthStart, monthThrough).reduce((sum, row) => sum + row.amount, 0)),
      cashOut: salaryCashOutForMonth(salaryExpensesOfEntries(ledger.entries.filter((entry) => entry.date <= monthThrough)), month),
    },
  };

  // Without an employee the history covers the whole club.
  const historyMonths = employeeId ? balances[employeeId] ?? [] : clubMonths;
  const historyEmployee = employeeId ? employees.find((employee) => employee.id === employeeId) : undefined;
  const debt = (employeeId ? (historyEmployee ? [historyEmployee] : []) : employees).reduce<SalaryDebtTotals>((sum, employee) => {
    const own = figuresOf(employee.id);
    return {
      given: sum.given + own.loans.given,
      shortagesCharged: sum.shortagesCharged + own.loans.shortagesCharged,
      outstanding: sum.outstanding + own.loans.outstanding,
      owedLoans: sum.owedLoans + own.debt.loans,
      owedShortages: sum.owedShortages + own.debt.shortages,
    };
  }, { given: 0, shortagesCharged: 0, outstanding: 0, owedLoans: 0, owedShortages: 0 });
  const history: SalaryHistoryFigures = {
    months: historyMonths,
    running: salaryRunningBalances(historyMonths),
    totals: salaryEarnings(historyMonths),
    thisMonth: historyMonths.find((row) => row.month === month),
    kpiByDay: Object.assign({}, ...historyMonths.map((row) => row.kpiByDay)) as Record<string, number>,
    // One employee's negative balance is an advance; the club's due never nets one against another.
    due: employeeId ? shownSalaryBalance(historyMonths) : activeDue,
    debt,
    everOwed: debt.given + debt.shortagesCharged > 0,
    shortageRepaidByEntry: repaidParts,
  };

  return { throughDate, month, employeeId, ledger, balances, summaries, employees, rates, entries, byEmployee, club, history };
}

/**
 * The overview after an entry was recorded or deleted: only the entries were
 * re-read, and each payment's linked salary expense is applied to the loaded
 * profit (`applySalaryPaymentChanges`) so the KPI matches a full reload (SAL-R30).
 */
export function withSalaryEntries(overview: SalaryOverview, changes: { entries: SalaryEntry[]; deleterNames: Record<string, string> }): SalaryOverview {
  const { ledger } = overview;
  return buildSalaryOverview({
    ...ledger,
    entries: changes.entries,
    deleterNames: { ...ledger.deleterNames, ...changes.deleterNames },
    monthlyProfit: applySalaryPaymentChanges(ledger.monthlyProfit, ledger.entries, changes.entries),
  }, { throughDate: overview.throughDate, month: overview.month, employeeId: overview.employeeId });
}

/**
 * Base pay earned on a day by these employees together, for the history
 * calendar: each one's `dailyBasePay`, nothing on a day marked absent (SAL-R27).
 */
export function salaryBasePayOn(staff: readonly SalaryEmployee[], rates: SalaryRate[], entries: SalaryEntry[]): (date: string) => number {
  const absent = new Map(staff.map((employee) => [employee.id, absentDates(entries, employee.id)]));
  return (date) => staff.reduce((sum, employee) => sum + (dailyBasePay(employee, rates, date, absent.get(employee.id)) ?? 0), 0);
}
