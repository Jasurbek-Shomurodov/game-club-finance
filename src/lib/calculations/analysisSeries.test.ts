import { describe, expect, it } from 'vitest';
import {
  buildCalendarHeatmap,
  buildCategorySeries,
  buildMonthForecast,
  buildYearOverYear,
  buildOwnerMonthSeries,
  buildPeriodSeries,
  buildProfitMonths,
  buildWeekdayPattern,
  buildWeeklyAverages,
  granularityRange,
  periodStart,
  weekdayOf,
} from './analysisSeries';
import { analysisTotals, barFlow, gameClubFlow, type AnalysisLedgers } from './financialAnalysis';
import type { ExpenseRow } from './dashboardMetrics';
import type { AvailableSourceBalance } from './availableMoney';

function expense(id: string, date: string, amount: number, category: string, extra: Partial<ExpenseRow> = {}): ExpenseRow {
  return { id, date, amount, category, comment: null, created_at: `${date}T10:00:00Z`, ...extra };
}

// 2026-09-28 is a Monday; the range crosses a week and a month boundary.
const range = { from: '2026-09-28', to: '2026-10-06' };

const ledgers: AnalysisLedgers = {
  cashRows: [
    { date: '2026-09-28', cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 20_000 },
    { date: '2026-10-01', cash_income: 80_000, terminal_income: 0, card_income: 30_000, playstation_income: 0 },
    { date: '2026-10-05', cash_income: 60_000, terminal_income: 0, card_income: 0, playstation_income: 10_000 },
  ],
  stockRows: [
    { date: '2026-09-29', bar_income: 40_000, bar_cost: 25_000, bar_profit: 15_000, sold_quantity: 4 },
    { date: '2026-10-05', bar_income: 10_000, bar_cost: 5_000, bar_profit: 5_000, sold_quantity: 1 },
  ],
  purchaseRows: [],
  expenseRows: [
    expense('e1', '2026-09-30', 30_000, 'rent'),
    expense('e2', '2026-10-02', 12_000, 'cleaning', { payment_source: 'bar' }),
    expense('e3', '2026-10-06', 8_000, 'snacks'),
  ],
  debtRows: [{ amount: 15_000, date: '2026-10-01', remaining_amount: 15_000, status: 'unpaid' }],
  debtPaymentRows: [],
};

describe('period buckets', () => {
  it('starts weeks on Monday and months on the first', () => {
    expect(weekdayOf('2026-09-28')).toBe(0);
    expect(weekdayOf('2026-10-04')).toBe(6);
    expect(periodStart('2026-10-04', 'week')).toBe('2026-09-28');
    expect(periodStart('2026-10-05', 'week')).toBe('2026-10-05');
    expect(periodStart('2026-10-17', 'month')).toBe('2026-10-01');
    expect(periodStart('2026-10-17', 'day')).toBe('2026-10-17');
  });

  it('limits days and weeks to their windows and never starts before the history', () => {
    const history = { from: '2026-01-15', to: '2026-10-25' };
    expect(granularityRange(history, 'month')).toEqual(history);
    expect(granularityRange(history, 'day')).toEqual({ from: '2026-09-25', to: '2026-10-25' });
    // 2026-10-25 is a Sunday; its week starts 2026-10-19, and 26 weeks span back to 2026-04-27.
    expect(granularityRange(history, 'week')).toEqual({ from: '2026-04-27', to: '2026-10-25' });
    expect(granularityRange({ from: '2026-10-20', to: '2026-10-25' }, 'day')).toEqual({ from: '2026-10-20', to: '2026-10-25' });
  });
});

describe('buildPeriodSeries', () => {
  it('matches the canonical side totals whatever the granularity', () => {
    const totals = analysisTotals(ledgers);
    for (const granularity of ['day', 'week', 'month'] as const) {
      const rows = buildPeriodSeries(range, ledgers, granularity);
      const sum = (pick: (row: (typeof rows)[number]) => number) => rows.reduce((total, row) => total + pick(row), 0);
      expect(sum((row) => row.gameClubLeft)).toBe(gameClubFlow(totals).left);
      expect(sum((row) => row.barLeft)).toBe(barFlow(totals).left);
      expect(sum((row) => row.computers + row.playstation + row.debts)).toBe(totals.gameClubIncome);
      expect(rows.at(-1)?.gameClubCumulative).toBe(gameClubFlow(totals).left);
      expect(rows.at(-1)?.barCumulative).toBe(barFlow(totals).left);
    }
  });

  it('groups days into weeks and months with each bucket’s last day', () => {
    const weeks = buildPeriodSeries(range, ledgers, 'week');
    expect(weeks.map((row) => [row.period, row.end])).toEqual([['2026-09-28', '2026-10-04'], ['2026-10-05', '2026-10-06']]);
    expect(weeks[0]).toMatchObject({
      gameClubIncome: 170_000 + 110_000 + 15_000,
      gameClubSpent: 30_000,
      barSales: 40_000,
      barSpent: 25_000 + 12_000,
      computers: 150_000 + 110_000,
      playstation: 20_000,
      debts: 15_000,
    });
    const months = buildPeriodSeries(range, ledgers, 'month');
    expect(months.map((row) => row.period)).toEqual(['2026-09-01', '2026-10-01']);
    expect(months[0]).toMatchObject({ gameClubLeft: 170_000 - 30_000, barLeft: 40_000 - 25_000, gameClubCumulative: 140_000 });
    expect(buildPeriodSeries(range, ledgers, 'day')).toHaveLength(9);
  });
});

describe('the bar of a bucket: one pass over its rows (D6)', () => {
  // November: two days of 2 000 bar sales at 1 000.7549 cost of goods each. Each day rounds to
  // 999.25 of bar profit, so the days add up to 1 998.50; the month in one pass is 1 998.49.
  const november: AnalysisLedgers = {
    cashRows: [],
    stockRows: [
      { date: '2026-11-01', bar_income: 2_000, bar_cost: 1_000.7549, bar_profit: 999.2451, sold_quantity: 1 },
      { date: '2026-11-02', bar_income: 2_000, bar_cost: 1_000.7549, bar_profit: 999.2451, sold_quantity: 1 },
    ],
    purchaseRows: [],
    expenseRows: [],
    debtRows: [],
    debtPaymentRows: [],
  };
  const totals = analysisTotals(november);

  it("gives a month bucket the month's bar profit, and spent as sales minus it", () => {
    const [month] = buildPeriodSeries({ from: '2026-11-01', to: '2026-11-30' }, november, 'month');
    expect(totals.barProfit).toBe(1_998.49);
    expect(month.barLeft).toBe(totals.barProfit);
    expect(month.barCumulative).toBe(totals.barProfit);
    expect(month.barSales).toBe(4_000);
    expect(month.barSpent).toBe(2_001.51);
    expect(Math.round((month.barSales - month.barSpent) * 100)).toBe(Math.round(month.barLeft * 100));
  });

  it("gives the forecast this month's and last month's bar profit in one pass", () => {
    expect(buildMonthForecast('2026-11-02', november).bar).toMatchObject({ incomeToDate: 4_000, profitToDate: 1_998.49 });
    expect(buildMonthForecast('2026-12-01', november).bar).toMatchObject({ lastMonthIncome: 4_000, lastMonthProfit: 1_998.49 });
  });
});

describe('buildWeekdayPattern', () => {
  it('averages only the days each side recorded income', () => {
    const rows = buildWeekdayPattern(range, ledgers);
    expect(rows).toHaveLength(7);
    // Two Mondays with game club income (28 Sep, 5 Oct); the bar sold only on 5 Oct.
    expect(rows[0]).toMatchObject({ gameClubAverage: (170_000 + 70_000) / 2, gameClubDays: 2, barAverage: 10_000, barDays: 1 });
    // Thursday 1 Oct includes the new debt, as game club income does.
    expect(rows[3]).toMatchObject({ gameClubAverage: 125_000, gameClubDays: 1, barDays: 0, barAverage: 0 });
    expect(rows[6]).toMatchObject({ gameClubAverage: 0, gameClubDays: 0 });
  });
});

describe('buildCategorySeries', () => {
  it('folds categories outside the top list into other, per bucket', () => {
    const top = [{ category: 'rent', amount: 30_000, share: 60, count: 1 }, { category: 'other', amount: 20_000, share: 40, count: 2 }];
    expect(buildCategorySeries(range, ledgers.expenseRows, 'week', top)).toEqual([
      { period: '2026-09-28', rent: 30_000, other: 12_000 },
      { period: '2026-10-05', other: 8_000 },
    ]);
    expect(buildCategorySeries(range, ledgers.expenseRows, 'day', top)).toHaveLength(9);
  });
});

describe('buildOwnerMonthSeries', () => {
  it('lists each month oldest first with withdrawals and what is left', () => {
    const side = (earned: number, withdrawn: number): AvailableSourceBalance => ({
      earned,
      withdrawn,
      available: earned - withdrawn,
      overdrawnBy: Math.max(0, withdrawn - earned),
    });
    const month = (gameClub: AvailableSourceBalance, bar: AvailableSourceBalance) => ({ gameClub, bar, hasOverWithdrawal: false, invalidWithdrawals: [] });
    expect(buildOwnerMonthSeries({
      '2026-10': month(side(100, 40), side(50, 60)),
      '2026-09': month(side(80, 0), side(30, 30)),
    })).toEqual([
      { month: '2026-09-01', gameClubWithdrawn: 0, gameClubLeft: 80, barWithdrawn: 30, barLeft: 0 },
      { month: '2026-10-01', gameClubWithdrawn: 40, gameClubLeft: 60, barWithdrawn: 60, barLeft: -10 },
    ]);
  });
});

describe('buildProfitMonths', () => {
  it('gives each side its own profit and margin', () => {
    const rows = [
      { month: '2026-09-01', gameClubIncome: 200, gameClubLeft: 50, barSales: 0, barLeft: -10 },
      { month: '2026-10-01', gameClubIncome: 300, gameClubLeft: -30, barSales: 100, barLeft: 33 },
    ];
    expect(buildProfitMonths(rows, 'gameClub')).toEqual([
      { month: '2026-09-01', profit: 50, marginPct: 25 },
      { month: '2026-10-01', profit: -30, marginPct: -10 },
    ]);
    expect(buildProfitMonths(rows, 'bar')).toEqual([
      { month: '2026-09-01', profit: -10, marginPct: null },
      { month: '2026-10-01', profit: 33, marginPct: 33 },
    ]);
  });
});

describe('buildMonthForecast', () => {
  it('stretches each side’s pace through its latest entry over the month', () => {
    // Business today is 6 Oct: game club entries through 5 Oct, bar through 5 Oct; 31 days in October.
    const forecast = buildMonthForecast('2026-10-06', ledgers);
    expect(forecast).toMatchObject({ month: '2026-10', daysInMonth: 31 });
    const clubIncome = 110_000 + 15_000 + 70_000;
    expect(forecast.gameClub).toMatchObject({
      daysCounted: 5,
      incomeToDate: clubIncome,
      profitToDate: clubIncome - 8_000,
      projectedIncome: Math.round(clubIncome * 31 / 5),
      // Expenses are not stretched over the month: the 8 000 paid so far is counted once.
      projectedProfit: Math.round(clubIncome * 31 / 5) - 8_000,
      lastMonthIncome: 170_000,
      lastMonthProfit: 140_000,
    });
    // The bar's cost of goods grows with its sales (5 000 → 31 000); its 12 000 expense does not.
    expect(forecast.bar).toMatchObject({
      daysCounted: 5,
      incomeToDate: 10_000,
      profitToDate: 10_000 - 5_000 - 12_000,
      projectedIncome: 62_000,
      projectedProfit: 62_000 - 31_000 - 12_000,
    });
    expect(forecast.days).toHaveLength(31);
    expect(forecast.days[4]).toMatchObject({ gameClubActual: clubIncome, gameClubProjected: clubIncome });
    expect(forecast.days[5]).toMatchObject({ gameClubActual: null, gameClubProjected: Math.round(clubIncome + clubIncome / 5) });
    expect(forecast.days[30].gameClubProjected).toBe(Math.round(clubIncome * 31 / 5));
    // September has 30 days; the 28th carries its first entry.
    expect(forecast.days[27].gameClubLastMonth).toBe(170_000);
    expect(forecast.days[30].gameClubLastMonth).toBeNull();
  });

  it('counts shortages repaid from salary once, like a bill, in each side\'s projected profit (228)', () => {
    const withRepaid: AnalysisLedgers = {
      ...ledgers,
      shortageSalaryRows: [
        { date: '2026-10-03', amount: 2_000, payment_source: 'bar' },
        { date: '2026-10-03', amount: 3_000, payment_source: 'game_club' },
      ],
    };
    const plain = buildMonthForecast('2026-10-06', ledgers);
    const forecast = buildMonthForecast('2026-10-06', withRepaid);
    expect(forecast.bar.profitToDate).toBe(plain.bar.profitToDate - 2_000);
    expect(forecast.bar.projectedProfit).toBe((plain.bar.projectedProfit ?? 0) - 2_000);
    expect(forecast.gameClub.profitToDate).toBe(plain.gameClub.profitToDate - 3_000);
    expect(forecast.gameClub.projectedProfit).toBe((plain.gameClub.projectedProfit ?? 0) - 3_000);
  });

  it('forecasts PlayStation money on its own, over the Game Club days counted', () => {
    const forecast = buildMonthForecast('2026-10-06', ledgers);
    // 10 000 on 5 Oct; the Game Club has 5 days counted, so 2 000 a day over 31 days.
    expect(forecast.playstation).toMatchObject({
      daysCounted: 5,
      incomeToDate: 10_000,
      profitToDate: 10_000,
      projectedIncome: 62_000,
      lastMonthIncome: 20_000,
    });
    expect(forecast.days[3]).toMatchObject({ playstationActual: 0 });
    expect(forecast.days[4]).toMatchObject({ playstationActual: 10_000, playstationProjected: 10_000 });
    expect(forecast.days[30].playstationProjected).toBe(62_000);
    expect(forecast.days[27].playstationLastMonth).toBe(20_000);
  });

  it('counts a one-off bill once instead of stretching it over the month (the audit case)', () => {
    // 2 Nov: 3 000 000 on the 1st and the 2nd, 20 000 000 rent paid on the 1st.
    const november: AnalysisLedgers = {
      cashRows: [
        { date: '2026-11-01', cash_income: 3_000_000, terminal_income: 0, card_income: 0, playstation_income: 0 },
        { date: '2026-11-02', cash_income: 3_000_000, terminal_income: 0, card_income: 0, playstation_income: 0 },
        { date: '2026-11-03', cash_income: 3_000_000, terminal_income: 0, card_income: 0, playstation_income: 0 },
      ],
      stockRows: [],
      purchaseRows: [],
      expenseRows: [expense('rent', '2026-11-01', 20_000_000, 'rent')],
      debtRows: [],
      debtPaymentRows: [],
    };
    // Two counted days are too few to project at all: no −210 000 000 forecast.
    const early = buildMonthForecast('2026-11-02', november);
    expect(early.gameClub).toMatchObject({ daysCounted: 2, incomeToDate: 6_000_000, profitToDate: -14_000_000, projectedIncome: null, projectedProfit: null });
    expect(early.days.every((row) => row.gameClubProjected === null)).toBe(true);
    expect(early.days[1].gameClubActual).toBe(6_000_000);
    // From the third day: 3 000 000 a day over 30 days, minus the rent once.
    const third = buildMonthForecast('2026-11-03', november);
    expect(third.gameClub).toMatchObject({ daysCounted: 3, projectedIncome: 90_000_000, projectedProfit: 70_000_000 });
    expect(third.days[29].gameClubProjected).toBe(90_000_000);
  });

  it('does not project a side without entries this month', () => {
    const forecast = buildMonthForecast('2026-11-03', ledgers);
    expect(forecast.gameClub).toMatchObject({ daysCounted: 0, projectedIncome: null, projectedProfit: null, lastMonthIncome: 195_000 });
    expect(forecast.days.every((row) => row.gameClubActual === null && row.gameClubProjected === null)).toBe(true);
  });
});

describe('buildYearOverYear', () => {
  it('puts each year’s money in under its calendar month', () => {
    const rows = [
      { month: '2025-12-01', gameClubIncome: 10, gameClubLeft: 1, barSales: 5, barLeft: 1 },
      { month: '2026-01-01', gameClubIncome: 20, gameClubLeft: 2, barSales: 6, barLeft: 1 },
      { month: '2026-12-01', gameClubIncome: 30, gameClubLeft: 3, barSales: 7, barLeft: 1 },
    ];
    const result = buildYearOverYear(rows, 'gameClub');
    expect(result.years).toEqual(['2025', '2026']);
    expect(result.rows[0]).toEqual({ month: 1, 2026: 20 });
    expect(result.rows[11]).toEqual({ month: 12, 2025: 10, 2026: 30 });
    expect(buildYearOverYear(rows, 'bar').rows[11]).toEqual({ month: 12, 2025: 5, 2026: 7 });
  });
});

describe('buildCalendarHeatmap', () => {
  it('lays days out by week and weekday, starting at the first week with history', () => {
    const heatmap = buildCalendarHeatmap(range, ledgers, 'gameClub');
    expect(heatmap.weeks.map((week) => week.start)).toEqual(['2026-09-28', '2026-10-05']);
    expect(heatmap.weeks[0].days[0]).toMatchObject({ date: '2026-09-28', value: 170_000 });
    expect(heatmap.weeks[0].days[1]).toMatchObject({ value: 0, level: 0 });
    // Days after the range end are not drawn as zero.
    expect(heatmap.weeks[1].days[2]).toMatchObject({ date: '2026-10-07', value: null });
    expect(heatmap.max).toBe(170_000);
    const levels = heatmap.weeks.flatMap((week) => week.days).filter((day) => day.value).map((day) => day.level);
    expect(Math.max(...levels)).toBe(4);
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(1);
  });
});

describe('buildWeeklyAverages', () => {
  it('averages each week over its days, stopping the current week at the latest entry', () => {
    const result = buildWeeklyAverages(range, ledgers);
    const periods = buildPeriodSeries(range, ledgers, 'week');
    expect(result.weeks.map((row) => row.period)).toEqual(['2026-09-28', '2026-10-05']);
    // Both sides last entered on 2026-10-05: the second week counts one day, not two.
    expect(result.weeks.map((row) => [row.gameClubDays, row.barDays])).toEqual([[7, 7], [1, 1]]);
    expect(result.weeks[0].barAverage).toBe(Math.round(40_000 / 7));
    expect(result.weeks[1].barAverage).toBe(10_000);
    expect(result.weeks[0].gameClubAverage).toBe(Math.round(periods[0].gameClubIncome / 7));
    expect(result.weeks[1].gameClubIncome).toBe(periods[1].gameClubIncome);
    expect(result.barAverage).toBe(Math.round(50_000 / 8));
    expect(result.barWeekly).toBe(Math.round((50_000 * 7) / 8));
  });

  it('counts no days for a side in a week after its latest entry', () => {
    const later = { from: range.from, to: '2026-10-13' };
    const result = buildWeeklyAverages(later, { ...ledgers, stockRows: ledgers.stockRows.slice(0, 1) });
    expect(result.weeks.map((row) => row.barDays)).toEqual([2, 0, 0]);
    expect(result.weeks.map((row) => row.barAverage)).toEqual([20_000, 0, 0]);
    expect(result.barAverage).toBe(20_000);
  });

  it('is empty without any ledger rows', () => {
    const empty = { cashRows: [], stockRows: [], purchaseRows: [], expenseRows: [], debtRows: [], debtPaymentRows: [] };
    const result = buildWeeklyAverages(range, empty);
    expect(result.gameClubAverage).toBe(0);
    expect(result.barWeekly).toBe(0);
  });
});
