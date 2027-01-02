import { addDays, differenceInCalendarDays, eachMonthOfInterval, format, parseISO } from 'date-fns';
import { monthRange } from '../utils';
import type { OwnerProfitMonthlyBalanceRow } from '@/lib/calculations/ownerProfitSnapshot';
// The one money rounding rule (D6).
import { roundMoney as money } from './roundMoney';

/** A payroll profit month: Owner Profit cash plus investment expenses per pool (migration 109). */
export interface SalaryProfitMonth extends OwnerProfitMonthlyBalanceRow {
  game_club_investments?: number;
  bar_investments?: number;
  /**
   * Purchases the owner reserve paid that month, investments aside (156). The
   * reserve paid them, so they do not lower profit before payroll, as on Owner Profit.
   */
  game_club_reserve_paid?: number;
  bar_reserve_paid?: number;
}

export interface SalaryEmployee {
  id: string;
  club_id: string;
  name: string;
  job_title: string;
  joined_on: string;
  /** Hidden by the owner (migration 122); the row still counts towards KPI. */
  deleted_at?: string | null;
}

/**
 * `overall_profit`: profit earned every day (Owner Profit "earned" cash, before withdrawals).
 * `owner_profit`: only money the owner has actually withdrawn.
 * `game_club_income`: each day's Game Club income less that day's Game Club
 *   customer discounts and corrections / mistakes (`discount`, `correction`
 *   expenses), before any other expense (134, 147, 207, 211; repairs not subtracted).
 */
export type KpiBasis = 'owner_profit' | 'overall_profit' | 'game_club_income';

export const KPI_BASES: readonly KpiBasis[] = ['overall_profit', 'owner_profit', 'game_club_income'];

/**
 * One business date's income. `dailyIncome`: Game Club income (cash + terminal
 * + card + PlayStation) less that date's Game Club `discount` and `correction`
 * expenses (migrations 147, 207, 211); can be negative. `dailyBarIncome`: that
 * date's bar sales from the closing stock counts (migration 214).
 */
export interface SalaryDailyIncome {
  date: string;
  amount: number;
}

export const DEFAULT_KPI_BASIS: KpiBasis = 'overall_profit';

/**
 * The first month whose profit KPI is worked out day by day, so a change of
 * terms or an absence counts from its date (`profitKpiByDay`; owner, 2 January
 * 2027). Earlier months keep the figures they were paid by (`profitKpiByMonth`).
 */
export const KPI_BY_DAY_FROM = '2027-01';

export interface SalaryRate {
  deleted_at?: string | null;
  deleted_by?: string | null;
  delete_reason?: string | null;
  id: string;
  employee_id: string;
  effective_date: string;
  salary_type: 'daily' | 'monthly';
  amount: number;
  kpi_percent: number;
  /** Which profit the KPI percentage is taken from; absent on rates saved before migration 070. */
  kpi_basis?: KpiBasis;
  kpi_game_club?: boolean;
  kpi_bar?: boolean;
  active: boolean;
}

export interface SalaryEntry {
  deleted_at?: string | null;
  deleted_by?: string | null;
  delete_reason?: string | null;
  id: string;
  employee_id: string;
  date: string;
  /** `absence` (migration 153): a "did not come" day with amount 0; that day earns no base pay. */
  /**
   * `loan_repayment` (migration 209): what an employee paid back on a loan, with no
   * cash moving in the till; `loan_repaid_from` says how.
   */
  /**
   * `shortage_charge` (migration 215): a bar shortage charged to the employee
   * as a debt, in the same "owes" pot as a loan and repaid the same way. No
   * cash moves; earned, paid and the salary balance are unchanged by it.
   */
  kind: 'payment' | 'bonus' | 'fine' | 'absence' | 'loan_repayment' | 'shortage_charge';
  amount: number;
  comment: string;
  payment_method: string | null;
  payment_source: string | null;
  created_at: string;
  /**
   * A payment made before it was earned (migration 197). It counts as paid
   * exactly like any payment; absent on databases before 197.
   */
  is_advance?: boolean;
  /**
   * A loan given to the employee (migration 209): a payment whose cash left the
   * till like any payment, but which is not salary and does not count as paid.
   * Absent on databases before 209.
   */
  is_loan?: boolean;
  /**
   * How a `loan_repayment` was paid back: `salary` (taken from the employee's
   * salary, so it counts as salary paid) or `owner` (handed to the owner, so it
   * only lowers the loan). Null on every other kind.
   */
  loan_repaid_from?: 'salary' | 'owner' | null;
  /**
   * Read from the linked salary expense (migration 212), not stored on the
   * entry: the reserve or collected money paid it instead of the till. Only
   * where the money came from; it counts as paid exactly like any payment.
   */
  paid_from_reserve?: boolean;
  paid_from_collected?: boolean;
}

export interface SalaryMonth {
  month: string;
  base: number;
  bonus: number;
  fine: number;
  kpi: number;
  paid: number;
  earned: number;
  balance: number;
  /** The profit the KPI came from: the group with the employee's largest share, after its fixed pay and KPI. */
  kpiProfit: number;
  /** The KPI percentage weighted by the days worked at it, over the month's elapsed days. */
  effectiveKpiPercent: number;
  kpiByDay: Record<string, number>;
}

/** The employees who share a KPI basis and its profit pools. */
interface KpiGroup {
  key: string;
  basis: KpiBasis;
  gameClub: boolean;
  bar: boolean;
}

/** One employee's month before profit KPI. */
interface PayrollRow {
  employee: SalaryEmployee;
  /** Live rates, oldest first. */
  terms: SalaryRate[];
  absent: Set<string>;
  base: number;
  bonus: number;
  fine: number;
  paid: number;
  /** Base pay + bonus - fine. */
  fixed: number;
  activeDays: number;
  weightedPercent: number;
  /** KPI on daily Game Club income, credited on the day the income came in. */
  income: { kpi: number; base: number; share: number; byDay: Record<string, number> };
  /** Every profit group of the employee's active rates: the time-weighted percentage and the active days in it. */
  configs: Map<string, { group: KpiGroup; share: number; days: number }>;
  spans: { key: string; start: string; days: number; percent: number; absent: Set<string>; weight: (date: string) => number }[];
  /**
   * The group of the latest active terms started by this month's end; it
   * carries bonuses and fines of a month the employee was never active in.
   */
  lastGroup: string | null;
}

/** A month's profit KPI: what each group's percentages were taken from, and each employee's KPI by employee id. */
interface ProfitKpi {
  groupProfit: Map<string, number>;
  employees: Map<string, { kpi: number; byDay: Record<string, number> }>;
}

/** The profit group a rate belongs to; null on `game_club_income`, which forms none. */
function kpiGroup(rate: SalaryRate): KpiGroup | null {
  const basis = rate.kpi_basis ?? DEFAULT_KPI_BASIS;
  if (basis === 'game_club_income') return null;
  const gameClub = rate.kpi_game_club ?? true;
  const bar = rate.kpi_bar ?? true;
  return { key: `${basis}:${gameClub ? 1 : 0}${bar ? 1 : 0}`, basis, gameClub, bar };
}

/** Base pay of `days` days in a month, not rounded: a monthly rate is split evenly over the month's days. */
function basePay(rate: SalaryRate, days: number, daysInMonth: number): number {
  return Number(rate.amount) * days / (rate.salary_type === 'monthly' ? daysInMonth : 1);
}

/**
 * Each salary rate chooses a KPI basis and the profit pools (Game Club, Bar) it
 * is taken from. Employees sharing a basis + pools form a group:
 *  - overall_profit: earned cash of the ticked pools before withdrawals, plus
 *    linked salary payments and investment expenses paid from those pools (every
 *    other expense still counts), minus the group's fixed pay
 *    (base + bonus - fine): residual = max(0, profit - fixed) / (1 + sum(shares)).
 *    From January 2027 each day takes its part of that on the day's own terms
 *    (`profitKpiByDay`), so a change of terms never moves the KPI of earlier days.
 *    Payment timing therefore cannot change KPI or deduct salary twice.
 *  - owner_profit: the amount the owner withdrew from the ticked pools in the
 *    month; KPI is the percentage of that amount.
 *  - game_club_income: the percentage of each active day's Game Club income
 *    less customer discounts and corrections / mistakes, credited on that day. A day below
 *    zero earns nothing. No other expense is deducted and it forms no group.
 * A day marked absent earns neither base pay nor KPI on any basis.
 * `kpiByDay` is the month's KPI by day, by each day's income from the rate's
 * pools. From January 2027 the month's KPI is the sum of its days; before, the
 * month's figure is only split over them (`spreadKpiOverDays`).
 * Groups are independent: overlapping pools are not netted against each other.
 * Current/historical months remain estimates when underlying finance is edited.
 */
export function calculateSalaries({ employees, rates, entries, monthlyProfit, dailyIncome = [], dailyBarIncome = [], throughDate }: {
  employees: SalaryEmployee[];
  rates: SalaryRate[];
  entries: SalaryEntry[];
  monthlyProfit: SalaryProfitMonth[];
  /**
   * Game Club income per day: the `game_club_income` basis, and each day's part
   * of the month's profit KPI for rates that take KPI from the Game Club.
   */
  dailyIncome?: SalaryDailyIncome[];
  /** Bar sales per day: each day's part of the month's profit KPI for rates that take KPI from the bar. */
  dailyBarIncome?: SalaryDailyIncome[];
  throughDate: string;
}): Record<string, SalaryMonth[]> {
  const byDate = (rows: SalaryDailyIncome[]) => {
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(row.date, (totals.get(row.date) ?? 0) + Number(row.amount));
    return totals;
  };
  const incomeOn = byDate(dailyIncome);
  const barOn = byDate(dailyBarIncome);
  // A day's weight in a month's profit KPI: its income from the rate's pools, a loss counting as none.
  const dayIncome = (gameClub: boolean, bar: boolean) => (date: string) => (
    (gameClub ? Math.max(0, incomeOn.get(date) ?? 0) : 0) + (bar ? Math.max(0, barOn.get(date) ?? 0) : 0)
  );
  const result: Record<string, SalaryMonth[]> = Object.fromEntries(employees.map((e) => [e.id, []]));
  const firstDate = employees.reduce((date, e) => e.joined_on < date ? e.joined_on : date, throughDate);
  const profits = new Map(monthlyProfit.map((row) => [row.period_month.slice(0, 7), row]));
  const employeeRates = new Map(employees.map((e) => [e.id, rates.filter((r) => !r.deleted_at && r.employee_id === e.id).sort((a, b) => a.effective_date.localeCompare(b.effective_date))]));
  for (const date of eachMonthOfInterval({ start: parseISO(firstDate), end: parseISO(throughDate) })) {
    const month = format(date, 'yyyy-MM');
    const { from, to } = monthRange(month);
    const end = to < throughDate ? to : throughDate;
    const daysInMonth = differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
    const elapsedDays = differenceInCalendarDays(parseISO(end), parseISO(from)) + 1;
    const monthEntries = entries.filter((e) => !e.deleted_at && e.date >= from && e.date <= end);
    const rows = employees.map((employee): PayrollRow => {
      const absent = absentDates(monthEntries, employee.id);
      let base = 0;
      let weightedPercent = 0;
      let activeDays = 0;
      let lastGroup: string | null = null;
      const configs: PayrollRow['configs'] = new Map();
      const spans: PayrollRow['spans'] = [];
      const income: PayrollRow['income'] = { kpi: 0, base: 0, share: 0, byDay: {} };
      const terms = employeeRates.get(employee.id) ?? [];
      for (const [index, rate] of terms.entries()) {
        if (!rate.active) continue;
        const start = [from, employee.joined_on, rate.effective_date].sort().at(-1)!;
        const next = terms[index + 1]?.effective_date;
        const inclusiveDays = differenceInCalendarDays(parseISO(end), parseISO(start)) + 1;
        const days = Math.max(0, next ? Math.min(inclusiveDays, differenceInCalendarDays(parseISO(next), parseISO(start))) : inclusiveDays);
        let paidDays = days;
        for (let day = 0; day < days && absent.size; day += 1) {
          if (absent.has(format(addDays(parseISO(start), day), 'yyyy-MM-dd'))) paidDays -= 1;
        }
        base += basePay(rate, paidDays, daysInMonth);
        // Absent days earn no KPI: they drop out of the weighted percentage.
        const share = Number(rate.kpi_percent) * paidDays / elapsedDays;
        weightedPercent += share;
        activeDays += days;
        const group = kpiGroup(rate);
        if (!group) {
          if (rate.effective_date <= end) lastGroup = null;
          income.share += share;
          for (let day = 0; day < days; day += 1) {
            const date = format(addDays(parseISO(start), day), 'yyyy-MM-dd');
            if (absent.has(date)) continue;
            const taken = incomeOn.get(date) ?? 0;
            const amount = money(Math.max(0, taken) * Number(rate.kpi_percent) / 100);
            income.base += taken;
            income.kpi += amount;
            if (amount > 0) income.byDay[date] = amount;
          }
          continue;
        }
        if (rate.effective_date <= end) lastGroup = group.key;
        const config = configs.get(group.key) ?? { group, share: 0, days: 0 };
        config.share += share;
        config.days += days;
        configs.set(group.key, config);
        if (paidDays > 0) spans.push({ key: group.key, start, days, percent: Number(rate.kpi_percent), absent, weight: dayIncome(group.gameClub, group.bar) });
      }
      const employeeEntries = monthEntries.filter((e) => e.employee_id === employee.id);
      const sum = (kind: SalaryEntry['kind']) => money(employeeEntries.filter((e) => e.kind === kind).reduce((s, e) => s + Number(e.amount), 0));
      const bonus = sum('bonus');
      const fine = sum('fine');
      // Income-basis days count in activeDays, so their share of fixed pay is
      // deducted from no profit group.
      // A loan is cash out but not salary; a repayment taken from salary is salary paid without cash.
      const paid = money(employeeEntries.filter(countsAsSalaryPaid).reduce((s, e) => s + Number(e.amount), 0));
      return { employee, terms, absent, base: money(base), bonus, fine, paid, weightedPercent, activeDays, configs, spans, lastGroup, income, fixed: money(base) + bonus - fine };
    });

    const profitRow = profits.get(month);
    const paidFrom = (source: string) => monthEntries.filter((e) => e.kind === 'payment' && e.payment_source === source).reduce((s, e) => s + Number(e.amount), 0);
    // What a group's KPI is taken from, before its fixed pay.
    const poolProfit = ({ basis, gameClub, bar }: KpiGroup) => {
      if (basis === 'owner_profit') {
        return (gameClub ? Number(profitRow?.game_club_withdrawn ?? 0) : 0) + (bar ? Number(profitRow?.bar_withdrawn ?? 0) : 0);
      }
      return (gameClub
        ? Number(profitRow?.game_club_earned ?? 0) + Number(profitRow?.game_club_investments ?? 0)
          + Number(profitRow?.game_club_reserve_paid ?? 0) + paidFrom('game_club')
        : 0)
        + (bar
          ? Number(profitRow?.bar_earned ?? 0) + Number(profitRow?.bar_investments ?? 0)
            + Number(profitRow?.bar_reserve_paid ?? 0) + paidFrom('bar')
          : 0);
    };
    const profitKpi = month >= KPI_BY_DAY_FROM
      ? profitKpiByDay({ rows, poolProfit, dayIncome, from, elapsedDays, daysInMonth })
      : profitKpiByMonth({ rows, poolProfit, elapsedDays });

    for (const row of rows) {
      if (row.employee.joined_on > end) continue;
      let primaryBase = 0;
      let primaryShare = -1;
      for (const [key, config] of row.configs) {
        if (config.share > primaryShare) { primaryShare = config.share; primaryBase = profitKpi.groupProfit.get(key) ?? 0; }
      }
      if (row.income.share > primaryShare) primaryBase = row.income.base;
      const { kpi: shared, byDay: kpiByDay } = profitKpi.employees.get(row.employee.id)!;
      const kpi = money(shared + row.income.kpi);
      const earned = money(row.base + row.bonus - row.fine + kpi);
      for (const [date, amount] of Object.entries(row.income.byDay)) kpiByDay[date] = money((kpiByDay[date] ?? 0) + amount);
      result[row.employee.id].push({ month, base: row.base, bonus: row.bonus, fine: row.fine, paid: row.paid, kpi, earned, balance: money(earned - row.paid), kpiProfit: money(primaryBase), effectiveKpiPercent: row.weightedPercent, kpiByDay });
    }
  }
  return result;
}

/**
 * Profit KPI of a month before `KPI_BY_DAY_FROM`: one figure per group for the
 * whole month, with every rate's percentage and fixed pay weighted by its days,
 * so a change of terms also moves the days before it. Kept as it was, since
 * those months were paid by it.
 */
function profitKpiByMonth({ rows, poolProfit, elapsedDays }: {
  rows: PayrollRow[];
  poolProfit: (group: KpiGroup) => number;
  elapsedDays: number;
}): ProfitKpi {
  const groups = new Map<string, { group: KpiGroup; share: number; fixed: number }>();
  for (const row of rows) {
    for (const [key, config] of row.configs) {
      const total = groups.get(key) ?? { group: config.group, share: 0, fixed: 0 };
      total.share += config.share / 100;
      total.fixed += row.activeDays ? row.fixed * config.days / row.activeDays : key === row.lastGroup ? row.fixed : 0;
      groups.set(key, total);
    }
  }
  const groupProfit = new Map([...groups].map(([key, { group, share, fixed }]) => [
    key,
    group.basis === 'owner_profit' ? poolProfit(group) : Math.max(0, poolProfit(group) - fixed) / (1 + share),
  ]));
  return {
    groupProfit,
    employees: new Map(rows.map((row) => {
      const kpi = money([...row.configs].reduce((sum, [key, config]) => sum + (groupProfit.get(key) ?? 0) * config.share / 100, 0));
      const byDay = spreadKpiOverDays(kpi, row.spans.map((span) => ({ ...span, perDay: (groupProfit.get(span.key) ?? 0) * span.percent / elapsedDays / 100 })));
      return [row.employee.id, { kpi, byDay }];
    })),
  };
}

/**
 * Profit KPI of a month from `KPI_BY_DAY_FROM` on. Each elapsed day earns what
 * the month would earn had that day's terms held all month, times the day's
 * part of the month's income from the group's pools (an even part when the
 * month has none). So a change of KPI, pools, salary or status, or an absence,
 * moves no day before it, neither the employee's own nor a colleague's; with
 * the same terms all month it is the one-figure formula of `profitKpiByMonth`.
 * Bonuses and fines still belong to the whole month: every day deducts them
 * from the group each employee is attached to on that day (`attachedTerms`).
 */
function profitKpiByDay({ rows, poolProfit, dayIncome, from, elapsedDays, daysInMonth }: {
  rows: PayrollRow[];
  poolProfit: (group: KpiGroup) => number;
  dayIncome: (gameClub: boolean, bar: boolean) => (date: string) => number;
  from: string;
  elapsedDays: number;
  daysInMonth: number;
}): ProfitKpi {
  const dates = Array.from({ length: elapsedDays }, (_, index) => format(addDays(parseISO(from), index), 'yyyy-MM-dd'));
  const groups = new Map(rows.flatMap((row) => [...row.configs].map(([key, { group }]) => [key, group] as const)));
  // Who earns KPI on each day and on which terms, and whose group carries their bonuses and fines.
  const days = dates.map((date) => rows.map((row) => {
    const rate = termsOn(row.terms, date);
    const works = rate?.active && row.employee.joined_on <= date && !row.absent.has(date);
    const attached = attachedTerms(row.terms, date);
    return {
      row,
      rate: works ? rate : undefined,
      group: works ? kpiGroup(rate)?.key : undefined,
      attachedGroup: attached && kpiGroup(attached)?.key,
    };
  }));

  // What the group's percentages are taken from on each day.
  const pots = new Map([...groups].map(([key, group]) => {
    const profit = poolProfit(group);
    const incomes = dates.map(dayIncome(group.gameClub, group.bar));
    const monthIncome = incomes.reduce((sum, income) => sum + income, 0);
    return [key, days.map((staff, index) => {
      const dayPart = monthIncome > 0 ? incomes[index] / monthIncome : 1 / elapsedDays;
      if (group.basis === 'owner_profit') return dayPart * profit;
      let fixed = 0;
      let shares = 0;
      for (const member of staff) {
        if (member.attachedGroup === key) fixed += member.row.bonus - member.row.fine;
        if (!member.rate || member.group !== key) continue;
        fixed += basePay(member.rate, elapsedDays, daysInMonth);
        shares += Number(member.rate.kpi_percent) / 100;
      }
      return dayPart * Math.max(0, profit - fixed) / (1 + shares);
    })];
  }));

  return {
    groupProfit: new Map([...pots].map(([key, pot]) => [key, pot.reduce((sum, amount) => sum + amount, 0)])),
    employees: new Map(rows.map((row, employeeIndex) => {
      const earned = days.flatMap((staff, index) => {
        const { rate, group } = staff[employeeIndex];
        return rate && group ? [{ date: dates[index], amount: (pots.get(group)?.[index] ?? 0) * Number(rate.kpi_percent) / 100 }] : [];
      });
      const kpi = money(earned.reduce((sum, day) => sum + day.amount, 0));
      return [row.employee.id, { kpi, byDay: wholeSumsByDay(kpi, earned) }];
    })),
  };
}

/** The terms in force on `date` among one employee's live rates, oldest first. */
function termsOn(terms: SalaryRate[], date: string): SalaryRate | undefined {
  return terms.filter((rate) => rate.effective_date <= date).at(-1);
}

/**
 * The active terms whose group carries an employee's bonuses and fines on
 * `date`: the ones in force (an absent day too), otherwise their latest active
 * ones before it, otherwise their first active ones after it.
 */
function attachedTerms(terms: SalaryRate[], date: string): SalaryRate | undefined {
  const active = terms.filter((rate) => rate.active);
  return termsOn(active, date) ?? active[0];
}

/** Days an employee is marked as not having come in (live `absence` entries). */
export function absentDates(entries: SalaryEntry[], employeeId: string): Set<string> {
  return new Set(entries.filter((e) => e.kind === 'absence' && !e.deleted_at && e.employee_id === employeeId).map((e) => e.date));
}

/**
 * A month's profit KPI by day, before `KPI_BY_DAY_FROM`. Each span (a rate
 * period) keeps its share of the month, `perDay` x its worked days, so the
 * split between rate periods follows the KPI percent in force. Within a span
 * the share follows each worked day's `weight` (its income from the rate's
 * pools): a busy day earns more, a quiet day less. A span with no income on
 * any worked day is split evenly.
 */
function spreadKpiOverDays(kpi: number, spans: { start: string; days: number; perDay: number; absent: Set<string>; weight: (date: string) => number }[]): Record<string, number> {
  const days = spans.flatMap(({ start, days: count, perDay, absent, weight }) => {
    const worked = Array.from({ length: count }, (_, index) => format(addDays(parseISO(start), index), 'yyyy-MM-dd'))
      .filter((date) => !absent.has(date));
    const weights = worked.map((date) => Math.max(0, weight(date)));
    const totalWeight = weights.reduce((sum, value) => sum + value, 0);
    const share = perDay * worked.length;
    return worked.map((date, index) => ({ date, amount: totalWeight > 0 ? share * weights[index] / totalWeight : perDay }));
  });
  return wholeSumsByDay(kpi, days);
}

/**
 * Each day's KPI in whole sums by cumulative rounding. The last day with a
 * share carries the remainder (not a later day with no income, such as today
 * before its income is in) and the days add up exactly to `kpi`; days with
 * nothing are left out.
 */
function wholeSumsByDay(kpi: number, days: { date: string; amount: number }[]): Record<string, number> {
  const result: Record<string, number> = {};
  if (kpi <= 0) return result;
  // With no positive share anywhere (a zero percent), the last day carries it all, as before.
  const lastShare = days.reduce((last, day, index) => day.amount > 0 ? index : last, days.length - 1);
  let running = 0;
  let shown = 0;
  days.forEach(({ date, amount: dayShare }, index) => {
    if (index > lastShare) return;
    running += dayShare;
    const upTo = index === lastShare ? kpi : Math.min(kpi, Math.round(running));
    const amount = money(upTo - shown);
    shown = upTo;
    if (amount > 0) result[date] = amount;
  });
  return result;
}

export function salaryBalance(months: SalaryMonth[]): number {
  return money(months.reduce((sum, month) => sum + month.balance, 0));
}

/**
 * Each month with what carried into it from earlier months (`carriedIn`) and
 * its closing balance (`closing` = carriedIn + the month's own balance). A
 * leftover, owed or advanced, always moves into the next month.
 */
export function salaryRunningBalances(months: SalaryMonth[]): (SalaryMonth & { carriedIn: number; closing: number })[] {
  let running = 0;
  return [...months].sort((a, b) => a.month.localeCompare(b.month)).map((month) => {
    const carriedIn = money(running);
    running = money(running + month.balance);
    return { ...month, carriedIn, closing: running };
  });
}

/**
 * The most a new salary payment (or a debt repayment taken from salary) may
 * be: what the employee is owed now in whole sums, never below zero. A
 * balance under one sum either way is settled (`settledSalaryBalance`), so
 * nothing more can be paid. Otherwise amounts are typed in whole sums and the
 * page shows the balance rounded (half away from zero, as `formatCurrency`),
 * so the cap is that rounded figure: the owner can always pay exactly what is
 * shown, and the fraction left over reads as settled.
 */
export function maxSalaryPayment(months: SalaryMonth[]): number {
  return Math.max(0, Math.round(shownSalaryBalance(months)));
}

/** What the record form records: an entry kind, or an advance or a loan (payments marked 197 and 209). */
export type SalaryRecordKind = SalaryEntry['kind'] | 'advance' | 'loan';

/**
 * Whether the employee's balance limits this amount (owner's rule, 14 December
 * 2026: a payment never goes above the balance; for more, record an advance):
 * a payment, and a debt repayment taken from salary (SAL-R71). An advance and
 * a loan are paid before, or apart from, what is earned.
 */
export function salaryBalanceLimits(kind: SalaryRecordKind, repaidFrom?: 'salary' | 'owner' | null): boolean {
  return kind === 'payment' || (kind === 'loan_repayment' && repaidFrom === 'salary');
}

export interface SalaryPaymentCap {
  /** The most the amount may be, in whole sums; null when nothing limits it, or nothing is known yet. */
  max: number | null;
  /** What sets `max`: the employee's balance, what the chosen source holds, or what they owe. */
  limitedBy: 'balance' | 'source' | 'debt' | null;
}

const wholeSums = (amount: number | null) => (amount === null ? null : Math.max(0, Math.floor(amount)));

/**
 * The most a recorded amount may be (SAL-R39, SAL-R71, SAL-R76), the one rule
 * the record form's field, its save check and /api/salaries use:
 *
 * - a payment: the balance (`maxSalaryPayment`) and what the chosen source
 *   holds, whichever is lower; the balance when the source is unknown or not
 *   limited. A balance of 0 (settled or an advance) allows nothing.
 * - an advance or a loan: what the source holds only.
 * - a debt repayment: what the employee owes, and taken from salary also the
 *   balance.
 * - a bonus, a fine or an absence: nothing.
 *
 * Each figure is null when it is not known here (the server passes null for
 * the source and the debt, which the database checks itself). On a tie the
 * source or the debt is named, since an advance would not get past it, except
 * a balance of 0, which is named whatever else holds 0.
 */
export function salaryPaymentCap({ kind, repaidFrom = null, maxPayment, loansOutstanding, sourceHeld }: {
  kind: SalaryRecordKind;
  repaidFrom?: 'salary' | 'owner' | null;
  /** The employee's `maxPayment` (`maxSalaryPayment`); null while unknown. */
  maxPayment: number | null;
  /** What the employee owes on loans and bar shortages; null when not known here. */
  loansOutstanding: number | null;
  /** What the chosen source and method hold; null when unknown or not limited. */
  sourceHeld: number | null;
}): SalaryPaymentCap {
  const balance = salaryBalanceLimits(kind, repaidFrom) ? wholeSums(maxPayment) : null;
  const other = kind === 'payment' || kind === 'advance' || kind === 'loan' ? wholeSums(sourceHeld)
    : kind === 'loan_repayment' ? wholeSums(loansOutstanding) : null;
  const otherLimit = kind === 'loan_repayment' ? 'debt' : 'source';
  if (balance !== null && (other === null || balance < other || balance === 0)) return { max: balance, limitedBy: 'balance' };
  if (other !== null) return { max: other, limitedBy: otherLimit };
  return { max: null, limitedBy: null };
}

/** A balance under one sum either way cannot be paid in whole sums: it reads as settled (0). */
export function settledSalaryBalance(balance: number): number {
  return Math.abs(balance) < 1 ? 0 : balance;
}

/**
 * The balance as the Salaries page shows it, all months together: positive is
 * owed, negative an advance, and under one sum either way settled (0). Every
 * label, sign, colour and figure of a balance on the page reads this.
 */
export function shownSalaryBalance(months: SalaryMonth[]): number {
  return settledSalaryBalance(salaryBalance(months));
}

/** What the club still owes the employee, all months together: 0 when settled (under one sum) or advanced. */
export function salaryOwed(months: SalaryMonth[]): number {
  return Math.max(0, shownSalaryBalance(months));
}

/** A live or deleted payment recorded as a loan to the employee (migration 209): cash out, not salary. */
export function isEmployeeLoan(entry: Pick<SalaryEntry, 'kind' | 'is_loan'>): boolean {
  return entry.kind === 'payment' && entry.is_loan === true;
}

/**
 * Whether an entry lowers the salary balance as "paid": every payment that is
 * not a loan, and a loan repayment taken from the employee's salary.
 */
export function countsAsSalaryPaid(entry: Pick<SalaryEntry, 'kind' | 'is_loan' | 'loan_repaid_from'>): boolean {
  if (entry.kind === 'payment') return !isEmployeeLoan(entry);
  return entry.kind === 'loan_repayment' && entry.loan_repaid_from === 'salary';
}

/**
 * What one employee owes: everything lent, bar shortages charged to them, what
 * came back each way, and what is still owed. Loans and shortage charges are
 * one pot (migration 215): repayments lower it whichever they came from.
 */
export interface EmployeeLoanTotals {
  given: number;
  /** Live bar shortage charges (migration 215). */
  shortagesCharged: number;
  repaidFromSalary: number;
  /**
   * The part of `repaidFromSalary` that paid back bar shortage charges
   * (`shortageRepaidByRepayment`, oldest debt first): a salary expense of
   * accounting profit with no cash moving. Set by `buildSalaryOverview`;
   * `employeeLoans` leaves it out.
   */
  repaidFromSalaryShortages?: number;
  repaidToOwner: number;
  /** given + shortagesCharged - both repayments; the database keeps it at zero or above. */
  outstanding: number;
  /**
   * The date of the first live debt, a loan or a shortage charge: a repayment
   * is never dated before it (209's RPC for loans, 215's
   * `salary_entries_repayment_after_debt` for both). Empty when there is none.
   */
  since: string;
}

/** A live or deleted salary entry that charges a bar shortage to the employee (migration 215). */
export function isShortageCharge(entry: Pick<SalaryEntry, 'kind'>): boolean {
  return entry.kind === 'shortage_charge';
}

/** Debt totals per employee from the live entries dated through `throughDate`; employees owing nothing ever are absent. */
export function employeeLoans(entries: SalaryEntry[], throughDate: string): Record<string, EmployeeLoanTotals> {
  const result: Record<string, EmployeeLoanTotals> = {};
  for (const entry of entries) {
    if (entry.deleted_at || entry.date > throughDate) continue;
    const loan = isEmployeeLoan(entry);
    const charge = isShortageCharge(entry);
    if (!loan && !charge && entry.kind !== 'loan_repayment') continue;
    const totals = result[entry.employee_id] ?? { given: 0, shortagesCharged: 0, repaidFromSalary: 0, repaidToOwner: 0, outstanding: 0, since: '' };
    const amount = Number(entry.amount);
    if ((loan || charge) && (!totals.since || entry.date < totals.since)) totals.since = entry.date;
    if (loan) totals.given = money(totals.given + amount);
    else if (charge) totals.shortagesCharged = money(totals.shortagesCharged + amount);
    else if (entry.loan_repaid_from === 'salary') totals.repaidFromSalary = money(totals.repaidFromSalary + amount);
    else totals.repaidToOwner = money(totals.repaidToOwner + amount);
    totals.outstanding = money(totals.given + totals.shortagesCharged - totals.repaidFromSalary - totals.repaidToOwner);
    result[entry.employee_id] = totals;
  }
  return result;
}

/** A live or deleted payment recorded as an advance (paid before it was earned). */
export function isSalaryAdvance(entry: Pick<SalaryEntry, 'kind' | 'is_advance'>): boolean {
  return entry.kind === 'payment' && entry.is_advance === true;
}

/**
 * What the employee has been paid ahead of their earnings, all months
 * together: the negative part of the balance, 0 when nothing is ahead. Later
 * earnings (base, KPI, bonuses) reduce it; it carries across months.
 */
export function salaryAdvanceOutstanding(months: SalaryMonth[]): number {
  return Math.max(0, money(-salaryBalance(months)));
}

/** The all-time balance once a new payment or advance of `amount` is recorded (negative: an advance). */
export function salaryBalanceAfterPayment(months: SalaryMonth[], amount: number): number {
  return money(salaryBalance(months) - amount);
}

/** A `salary` expense as the salary cash-out figure reads it. */
export interface SalaryExpenseRow {
  date: string;
  category: string;
  amount: number | string | null;
}

/**
 * Salary cash out of a month (yyyy-MM): every `salary` expense dated in it,
 * Game Club and Bar, whichever money paid it (the till, the reserve or
 * collected money), an advance and a loan to an employee too. The one
 * definition of the cash that left as salary (`SalaryMonthMoney.cashOut`).
 * It is neither the Salaries page's paid (`countsAsSalaryPaid`: no loans,
 * plus debt repaid from salary) nor its earned (the accrual). Since decision
 * D1 (14 Dec 2026, docs/plans/close-known-differences.md) no surface shows it
 * as the month's salaries: the Telegram report's "Зарплаты за месяц" is the
 * Salaries page's paid, with the month's loans on their own line. Summed as
 * stored, not rounded.
 */
export function salaryCashOutForMonth(expenseRows: readonly SalaryExpenseRow[], month: string): number {
  return expenseRows
    .filter((row) => row.category === 'salary' && row.date.slice(0, 7) === month)
    .reduce((sum, row) => sum + Number(row.amount ?? 0), 0);
}

/**
 * The `salary` expenses the salary entries wrote: every live payment (an
 * advance and a loan too) has one of its amount on its date (059), deleted
 * with it (113). A bonus, fine, absence, debt repayment or shortage charge
 * moves no cash and has none.
 */
export function salaryExpensesOfEntries(entries: readonly SalaryEntry[]): SalaryExpenseRow[] {
  return entries
    .filter((entry) => !entry.deleted_at && entry.kind === 'payment')
    .map((entry) => ({ date: entry.date, category: 'salary', amount: entry.amount }));
}

/** Live advances per employee dated from `fromDate` through `throughDate` (both inclusive). */
export function salaryAdvancesPaid(entries: SalaryEntry[], fromDate: string, throughDate: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.deleted_at || !isSalaryAdvance(entry) || entry.date < fromDate || entry.date > throughDate) continue;
    result[entry.employee_id] = money((result[entry.employee_id] ?? 0) + Number(entry.amount));
  }
  return result;
}

/** Each part of the balance across the given months: earned = base + kpi + bonus - fine, balance = earned - paid. */
export function salaryEarnings(months: SalaryMonth[]): { base: number; kpi: number; bonus: number; fine: number; earned: number; paid: number } {
  const total = (key: 'base' | 'kpi' | 'bonus' | 'fine' | 'earned' | 'paid') => money(months.reduce((sum, month) => sum + month[key], 0));
  return { base: total('base'), kpi: total('kpi'), bonus: total('bonus'), fine: total('fine'), earned: total('earned'), paid: total('paid') };
}

/** Salary paid to each employee through the given date, split by the profit source it came from. */
export function salaryPaymentsBySource(entries: SalaryEntry[], throughDate: string): Record<string, { game_club: number; bar: number }> {
  const result: Record<string, { game_club: number; bar: number }> = {};
  for (const entry of entries) {
    if (entry.deleted_at || entry.kind !== 'payment' || isEmployeeLoan(entry) || entry.date > throughDate) continue;
    const totals = result[entry.employee_id] ??= { game_club: 0, bar: 0 };
    const source = entry.payment_source === 'bar' ? 'bar' : 'game_club';
    totals[source] = money(totals[source] + Number(entry.amount));
  }
  return result;
}

/**
 * Every employee's months added together, oldest first, for the club-wide
 * history. KPI profit and percentage are per-employee figures, so they are 0.
 */
export function combineSalaryMonths(byEmployee: Record<string, SalaryMonth[]>): SalaryMonth[] {
  const totals = new Map<string, SalaryMonth>();
  for (const months of Object.values(byEmployee)) {
    for (const row of months) {
      const total = totals.get(row.month) ?? { month: row.month, base: 0, bonus: 0, fine: 0, kpi: 0, paid: 0, earned: 0, balance: 0, kpiProfit: 0, effectiveKpiPercent: 0, kpiByDay: {} };
      total.base = money(total.base + row.base);
      total.bonus = money(total.bonus + row.bonus);
      total.fine = money(total.fine + row.fine);
      total.kpi = money(total.kpi + row.kpi);
      total.paid = money(total.paid + row.paid);
      total.earned = money(total.earned + row.earned);
      total.balance = money(total.balance + row.balance);
      for (const [date, amount] of Object.entries(row.kpiByDay)) total.kpiByDay[date] = money((total.kpiByDay[date] ?? 0) + amount);
      totals.set(row.month, total);
    }
  }
  return [...totals.values()].sort((a, b) => a.month.localeCompare(b.month));
}

/** Keep an editable baseline; deleted audit rows do not count as a live rate. */
export function canDeleteSalaryRate(rates: SalaryRate[], rate: SalaryRate): boolean {
  return !rate.deleted_at && rates.some((other) => other.employee_id === rate.employee_id && other.id !== rate.id && !other.deleted_at);
}

const liveRatesFor = (rates: SalaryRate[], employeeId: string) => rates.filter((r) => !r.deleted_at && r.employee_id === employeeId);

/** The live rate in force on `date`: the latest one effective on or before it. */
export function rateInForce(rates: SalaryRate[], employeeId: string, date: string): SalaryRate | undefined {
  let current: SalaryRate | undefined;
  for (const rate of liveRatesFor(rates, employeeId)) {
    if (rate.effective_date <= date && (!current || rate.effective_date > current.effective_date)) current = rate;
  }
  return current;
}

/**
 * Base pay earned on one day: the daily rate in force, or a monthly rate split
 * evenly over that month's days, the same proration `calculateSalaries` uses.
 * Undefined before joining, while inactive, or on a day marked absent.
 */
export function dailyBasePay(employee: SalaryEmployee, rates: SalaryRate[], date: string, absent?: Set<string>): number | undefined {
  if (date < employee.joined_on || absent?.has(date)) return undefined;
  const rate = rateInForce(rates, employee.id, date);
  if (!rate?.active) return undefined;
  if (rate.salary_type === 'daily') return money(Number(rate.amount));
  const { from, to } = monthRange(date.slice(0, 7));
  return money(Number(rate.amount) / (differenceInCalendarDays(parseISO(to), parseISO(from)) + 1));
}

/** Rate to show for an employee: the one in force, or the first future one for staff who have not started yet. */
export function displayedRate(rates: SalaryRate[], employeeId: string, date: string): SalaryRate | undefined {
  const current = rateInForce(rates, employeeId, date);
  if (current) return current;
  let first: SalaryRate | undefined;
  for (const rate of liveRatesFor(rates, employeeId)) {
    if (!first || rate.effective_date < first.effective_date) first = rate;
  }
  return first;
}

/** The future date an active employee is due to be deactivated on, if one is set. */
export function scheduledDeactivation(rates: SalaryRate[], employeeId: string, date: string): string | undefined {
  const shown = displayedRate(rates, employeeId, date);
  if (!shown?.active) return undefined;
  const after = shown.effective_date > date ? shown.effective_date : date;
  const next = liveRatesFor(rates, employeeId)
    .filter((rate) => rate.effective_date > after)
    .sort((a, b) => a.effective_date.localeCompare(b.effective_date))[0];
  return next && !next.active ? next.effective_date : undefined;
}

/** The first day of the inactive stretch in force on `date`, if the employee is inactive then. */
export function deactivatedFrom(rates: SalaryRate[], employeeId: string, date: string): string | undefined {
  let from: string | undefined;
  const past = liveRatesFor(rates, employeeId)
    .filter((rate) => rate.effective_date <= date)
    .sort((a, b) => b.effective_date.localeCompare(a.effective_date));
  for (const rate of past) {
    if (rate.active) break;
    from = rate.effective_date;
  }
  return from;
}

/** Deactivation needs terms in force to copy, so it cannot predate joining or the first rate. */
export function earliestDeactivationDate(employee: SalaryEmployee, rates: SalaryRate[]): string {
  const first = liveRatesFor(rates, employee.id)
    .reduce<string | undefined>((earliest, rate) => (!earliest || rate.effective_date < earliest ? rate.effective_date : earliest), undefined);
  return first && first > employee.joined_on ? first : employee.joined_on;
}

/**
 * The earliest day an inactive employee can be activated from: the start of
 * the inactive stretch in force on `today` (choosing it cancels the gap), or
 * the joining date when nothing marks where the stretch began.
 */
export function earliestActivationDate(employee: SalaryEmployee, rates: SalaryRate[], today: string): string {
  const from = deactivatedFrom(rates, employee.id, today);
  return from && from > employee.joined_on ? from : employee.joined_on;
}

/** Whether deactivating from `date` would cancel a salary change dated after it. */
export function deactivationCancelsRates(rates: SalaryRate[], employeeId: string, date: string): boolean {
  return liveRatesFor(rates, employeeId).some((rate) => rate.active && rate.effective_date > date);
}

export type SalaryEmployeeStatus = 'upcoming' | 'active' | 'inactive';

/** Upcoming staff join after `date` with active terms; otherwise the displayed rate decides. */
export function employeeStatus(employee: SalaryEmployee, rate: SalaryRate | undefined, date: string): SalaryEmployeeStatus {
  if (!rate?.active) return 'inactive';
  return employee.joined_on > date ? 'upcoming' : 'active';
}

/**
 * Every live salary payment also writes a salary expense, which lowers the
 * earned cash of its source in its month. After a payment is recorded or
 * deleted, apply that same change to already loaded monthly profit rows instead
 * of reloading the whole profit snapshot. Other finance edits still need a reload.
 */
export function applySalaryPaymentChanges(
  monthlyProfit: SalaryProfitMonth[],
  previousEntries: SalaryEntry[],
  nextEntries: SalaryEntry[],
): SalaryProfitMonth[] {
  const livePayments = (entries: SalaryEntry[]) => new Map(entries
    .filter((e) => !e.deleted_at && e.kind === 'payment' && (e.payment_source === 'game_club' || e.payment_source === 'bar'))
    .map((e) => [e.id, e]));
  const before = livePayments(previousEntries);
  const after = livePayments(nextEntries);
  const deltas = new Map<string, { game_club: number; bar: number }>();
  const add = (entry: SalaryEntry, sign: 1 | -1) => {
    const month = entry.date.slice(0, 7);
    const delta = deltas.get(month) ?? { game_club: 0, bar: 0 };
    delta[entry.payment_source as 'game_club' | 'bar'] += sign * Number(entry.amount);
    deltas.set(month, delta);
  };
  for (const [id, entry] of after) if (!before.has(id)) add(entry, -1);
  for (const [id, entry] of before) if (!after.has(id)) add(entry, 1);
  if (deltas.size === 0) return monthlyProfit;

  const rows = monthlyProfit.map((row) => {
    const delta = deltas.get(row.period_month.slice(0, 7));
    if (!delta) return row;
    deltas.delete(row.period_month.slice(0, 7));
    return {
      ...row,
      game_club_earned: money(Number(row.game_club_earned) + delta.game_club),
      bar_earned: money(Number(row.bar_earned) + delta.bar),
    };
  });
  for (const [month, delta] of deltas) {
    rows.push({ period_month: `${month}-01`, game_club_earned: money(delta.game_club), bar_earned: money(delta.bar), game_club_withdrawn: 0, bar_withdrawn: 0 });
  }
  return rows;
}
