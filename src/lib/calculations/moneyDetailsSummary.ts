// Range-level figures for the money-details pages, built only from the per-day
// rows so the summary always agrees with the days listed under it.

import { calculateAverageDailyIncome, getAverageIncomeDayCounts } from './dashboardMetrics';
import type { MoneyDetailLine, MoneyDetailRow } from './moneyDetails';

export interface MoneyDetailsSummary {
  collected: number;
  deductions: number;
  /** The deductions split by what they are: stock purchases, expenses and net money put into the reserve. */
  deductionsByKind: Record<MoneyDetailLine['kind'], number>;
  moneyLeft: number;
  /** Share of collected money that stayed (0–100), null when nothing was collected. */
  keptPercent: number | null;
  /** Mean money left per listed day; 0 for an empty range. */
  averagePerDay: number;
  /**
   * Collected money per day by the dashboard's rule (getAverageIncomeDayCounts):
   * the days from the range start through the side's latest day with money in,
   * or the whole range when nothing came in. 0 without a range.
   */
  collectedPerDay: number;
  best: { date: string; moneyLeft: number } | null;
  worst: { date: string; moneyLeft: number } | null;
  /** Largest absolute daily money left, for scaling bars; 0 for an empty range. */
  maxAbsDay: number;
}

export function summarizeMoneyDetailRows(
  rows: readonly MoneyDetailRow[],
  /** The page's range and side; without it `collectedPerDay` is 0. */
  period?: { range: { from: string; to: string }; side: 'game_club' | 'bar' },
): MoneyDetailsSummary {
  let collected = 0;
  let deductions = 0;
  const deductionsByKind: MoneyDetailsSummary['deductionsByKind'] = { purchase: 0, expense: 0, reserve: 0 };
  let moneyLeft = 0;
  let best: MoneyDetailsSummary['best'] = null;
  let worst: MoneyDetailsSummary['worst'] = null;
  let maxAbsDay = 0;

  for (const row of rows) {
    collected += row.collectedTotal;
    deductions += row.deductionsTotal;
    for (const line of row.deductions) deductionsByKind[line.kind] += line.amount;
    moneyLeft += row.moneyLeft;
    if (!best || row.moneyLeft > best.moneyLeft) best = { date: row.date, moneyLeft: row.moneyLeft };
    if (!worst || row.moneyLeft < worst.moneyLeft) worst = { date: row.date, moneyLeft: row.moneyLeft };
    maxAbsDay = Math.max(maxAbsDay, Math.abs(row.moneyLeft));
  }

  return {
    collected,
    deductions,
    deductionsByKind,
    moneyLeft,
    keptPercent: collected > 0 ? Math.round((moneyLeft / collected) * 100) : null,
    averagePerDay: rows.length ? Math.round(moneyLeft / rows.length) : 0,
    collectedPerDay: period ? collectedPerDay(rows, period.range, period.side) : 0,
    best,
    worst,
    maxAbsDay,
  };
}

/** Collected money divided by the dashboard's day count for the side: days with money in stand for its entries. */
function collectedPerDay(rows: readonly MoneyDetailRow[], range: { from: string; to: string }, side: 'game_club' | 'bar'): number {
  const entered = rows.filter((row) => row.collectedTotal !== 0);
  const total = entered.reduce((sum, row) => sum + row.collectedTotal, 0);
  const days = getAverageIncomeDayCounts(range, side === 'bar'
    ? { cashRows: [], stockRows: entered }
    : { cashRows: entered, stockRows: [] });
  return calculateAverageDailyIncome(total, side === 'bar' ? days.bar : days.gameClub);
}

/** Share of `part` in `whole` as a 0–100 width, clamped so bars never overflow. */
export function sharePercent(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}
