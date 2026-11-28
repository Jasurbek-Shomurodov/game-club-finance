import { describe, expect, it } from 'vitest';
import type { MoneyDetailRow } from './moneyDetails';
import { sharePercent, summarizeMoneyDetailRows } from './moneyDetailsSummary';

function row(date: string, collectedTotal: number, deductionsTotal: number): MoneyDetailRow {
  return { date, collected: [], collectedTotal, deductions: [], deductionsTotal, moneyLeft: collectedTotal - deductionsTotal };
}

describe('summarizeMoneyDetailRows', () => {
  it('adds the days and finds the best and weakest day', () => {
    const summary = summarizeMoneyDetailRows([
      row('2026-11-01', 1_242_000, 0),
      row('2026-11-02', 773_000, 3_479_000),
      row('2026-11-03', 2_000_000, 679_000),
    ]);
    expect(summary.collected).toBe(4_015_000);
    expect(summary.deductions).toBe(4_158_000);
    expect(summary.moneyLeft).toBe(-143_000);
    expect(summary.best).toEqual({ date: '2026-11-03', moneyLeft: 1_321_000 });
    expect(summary.worst).toEqual({ date: '2026-11-02', moneyLeft: -2_706_000 });
    expect(summary.maxAbsDay).toBe(2_706_000);
    expect(summary.averagePerDay).toBe(-47_667);
    expect(summary.keptPercent).toBe(-4);
  });

  it('handles an empty range and a range with nothing collected', () => {
    const empty = summarizeMoneyDetailRows([]);
    expect(empty).toMatchObject({ collected: 0, moneyLeft: 0, keptPercent: null, averagePerDay: 0, best: null, worst: null, maxAbsDay: 0 });
    expect(summarizeMoneyDetailRows([row('2026-11-01', 0, 50_000)]).keptPercent).toBeNull();
  });
});

describe('summarizeMoneyDetailRows: deductions and collected per day', () => {
  it('splits the deductions into expenses and net reserve moves', () => {
    const summary = summarizeMoneyDetailRows([
      {
        date: '2026-11-01',
        collected: [],
        collectedTotal: 1_000_000,
        deductions: [
          { kind: 'expense', category: 'rent', comment: null, amount: 300_000 },
          { kind: 'reserve', amount: 200_000 },
        ],
        deductionsTotal: 500_000,
        moneyLeft: 500_000,
      },
      {
        date: '2026-11-02',
        collected: [],
        collectedTotal: 0,
        deductions: [{ kind: 'reserve', amount: -50_000 }],
        deductionsTotal: -50_000,
        moneyLeft: 50_000,
      },
    ]);
    expect(summary.deductionsByKind).toEqual({ purchase: 0, expense: 300_000, reserve: 150_000 });
    expect(summary.deductionsByKind.expense + summary.deductionsByKind.reserve).toBe(summary.deductions);
  });

  it('divides collected money by the days through the latest day with money in, as the dashboard does', () => {
    const rows = [row('2026-11-01', 1_000_000, 0), row('2026-11-03', 2_000_000, 0), row('2026-11-05', 0, 400_000)];
    const range = { from: '2026-11-01', to: '2026-11-30' };
    // 1–3 Nov is three days; the expense-only day after it does not stretch the count.
    expect(summarizeMoneyDetailRows(rows, { range, side: 'game_club' }).collectedPerDay).toBe(1_000_000);
    expect(summarizeMoneyDetailRows(rows, { range, side: 'bar' }).collectedPerDay).toBe(1_000_000);
    // Nothing came in: the whole range counts, and the figure is 0.
    expect(summarizeMoneyDetailRows([row('2026-11-05', 0, 400_000)], { range, side: 'game_club' }).collectedPerDay).toBe(0);
    expect(summarizeMoneyDetailRows(rows).collectedPerDay).toBe(0);
  });
});

describe('sharePercent', () => {
  it('clamps to 0–100 and guards an empty whole', () => {
    expect(sharePercent(25, 100)).toBe(25);
    expect(sharePercent(150, 100)).toBe(100);
    expect(sharePercent(-5, 100)).toBe(0);
    expect(sharePercent(5, 0)).toBe(0);
  });
});
