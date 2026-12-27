import { describe, expect, it } from 'vitest';
import {
  buildPlaystationDaily,
  BAR_COST_TARGET,
  OTHER_CATEGORY,
  buildCategoryComparison,
  buildCategoryDetail,
  buildFinancialAnalysis,
  buildMonthlyAnalysis,
  buildOverallSummary,
  buildPaymentMethodFlow,
  moneyInParts,
  buildSideComparisons,
  firstLedgerDate,
  ledgersInRange,
  monthsSpanned,
  barFlow,
  foldCategories,
  gameClubFlow,
  groupExpensesByCategory,
  groupExpensesByCategoryPerSide,
  type AnalysisLedgers,
  visiblePaymentMethodRows,
} from './financialAnalysis';
import { calculateDashboardTotals, calculateGameClubMoneyLeftByPaymentMethod, type ExpenseRow } from './dashboardMetrics';
import type { MoneyExchangeRow } from './moneyExchanges';
import { BAR_LEFT, GAME_CLUB_LEFT, buildDrillSankey } from './sankeyDrill';

const total = (nodes: Array<{ amount: number }>) => nodes.reduce((sum, node) => sum + node.amount, 0);

function expense(id: string, date: string, amount: number, category: string, extra: Partial<ExpenseRow> = {}): ExpenseRow {
  return { id, date, amount, category, comment: null, created_at: `${date}T10:00:00Z`, ...extra };
}

const range = { from: '2026-09-01', to: '2026-09-03' };

const ledgers: AnalysisLedgers = {
  cashRows: [
    { date: '2026-09-01', cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 20_000 },
    { date: '2026-09-02', cash_income: 80_000, terminal_income: 0, card_income: 30_000, playstation_income: 0 },
  ],
  stockRows: [
    { date: '2026-09-01', bar_income: 40_000, bar_cost: 25_000, bar_profit: 15_000, sold_quantity: 4 },
    { date: '2026-09-03', bar_income: 10_000, bar_cost: 5_000, bar_profit: 5_000, sold_quantity: 1 },
  ],
  purchaseRows: [],
  expenseRows: [
    expense('e1', '2026-09-01', 60_000, 'rent', { payment_method: 'cash', payment_source: 'game_club' }),
    expense('e2', '2026-09-02', 30_000, 'salary', { payment_method: 'terminal', payment_source: 'game_club' }),
    expense('e3', '2026-09-03', 10_000, 'supplies', { payment_method: 'cash', payment_source: 'bar' }),
  ],
  debtRows: [{ date: '2026-09-02', amount: 15_000, remaining_amount: 15_000, status: 'unpaid' }],
  debtPaymentRows: [{ date: '2026-09-03', amount: 5_000, payment_method: 'card' }],
};

describe('buildFinancialAnalysis', () => {
  const analysis = buildFinancialAnalysis(range, ledgers);

  it('keeps game club and bar indicators separate and agrees with the dashboard', () => {
    const dashboard = calculateDashboardTotals(
      ledgers.cashRows, ledgers.stockRows, [], ledgers.expenseRows, [], ledgers.debtRows, ledgers.debtPaymentRows,
    );
    expect(analysis.totals.gameClubProfit).toBe(dashboard.gameClubProfit);
    expect(analysis.totals.barProfit).toBe(dashboard.barProfit);
    // Game club: 280k collected + 15k new debt in; 90k game-club-paid expenses out.
    expect(analysis.indicators.gameClub).toEqual({
      income: 295_000,
      spent: 90_000,
      left: 205_000,
      marginPct: 69.5,
      // Like the dashboard: through the latest cash entry or new debt (Sep 2), not the range end.
      averageDailyIncome: Math.round(295_000 / 2),
    });
    expect(analysis.indicators.gameClub.left).toBe(dashboard.gameClubProfit);
    // Bar: 50k sales in; 30k cost of goods sold + 10k bar-paid expenses out.
    expect(analysis.indicators.bar).toEqual({
      income: 50_000,
      spent: 40_000,
      left: 10_000,
      marginPct: 20,
      // Through the latest stock count (Sep 3).
      averageDailyIncome: Math.round(50_000 / 3),
    });
    expect(analysis.indicators.bar.left).toBe(dashboard.barProfit);
    expect(gameClubFlow(dashboard)).toEqual({ income: 295_000, spent: 90_000, left: 205_000 });
    expect(barFlow(dashboard)).toEqual({ income: 50_000, spent: 40_000, left: 10_000 });
  });

  it('splits income by source without counting debts twice', () => {
    expect(analysis.sources).toEqual([
      { key: 'computers', amount: 260_000 },
      { key: 'playstation', amount: 20_000 },
      { key: 'bar', amount: 50_000 },
      { key: 'debts', amount: 15_000 },
    ]);
  });

  it('draws a balanced game club sankey from game club money only', () => {
    const sankey = buildDrillSankey({ kind: 'gameClub' }, ledgers);
    expect(sankey.sources.map((node) => node.key)).toEqual(['computers', 'playstation', 'debts']);
    expect(total(sankey.sources)).toBe(295_000);
    expect(sankey.targets.map((node) => [node.key, node.amount])).toEqual([
      ['rent', 60_000], ['salary', 30_000], [GAME_CLUB_LEFT, 205_000],
    ]);
    expect(total(sankey.sources)).toBe(total(sankey.targets));
  });

  it('draws a balanced bar sankey from bar money only', () => {
    const sankey = buildDrillSankey({ kind: 'bar' }, ledgers);
    expect(sankey.sources.map((node) => [node.key, node.amount])).toEqual([['bar', 50_000]]);
    expect(sankey.targets.map((node) => [node.key, node.amount])).toEqual([
      [BAR_COST_TARGET, 30_000], ['supplies', 10_000], [BAR_LEFT, 10_000],
    ]);
    expect(total(sankey.sources)).toBe(total(sankey.targets));
  });

  it('covers a game club loss with a shortfall without touching bar money', () => {
    const losing = { ...ledgers, expenseRows: [...ledgers.expenseRows, expense('e4', '2026-09-03', 400_000, 'repair')] };
    const gameClub = buildDrillSankey({ kind: 'gameClub' }, losing);
    expect(gameClub.sources.find((node) => node.key === 'shortfall')?.amount).toBe(195_000);
    expect(gameClub.sources.some((node) => node.key === 'bar')).toBe(false);
    expect(gameClub.targets.some((node) => node.key === GAME_CLUB_LEFT)).toBe(false);
    expect(total(gameClub.sources)).toBe(total(gameClub.targets));

    const bar = buildDrillSankey({ kind: 'bar' }, losing);
    expect(bar.sources.map((node) => node.key)).toEqual(['bar']);
    expect(bar.targets.find((node) => node.key === BAR_LEFT)?.amount).toBe(10_000);

    const analysisWithLoss = buildFinancialAnalysis(range, losing);
    expect(analysisWithLoss.indicators.gameClub.left).toBe(-195_000);
    expect(analysisWithLoss.indicators.bar.left).toBe(10_000);
  });

  it('builds one daily row per date with spending groups by payment source', () => {
    expect(analysis.daily.map((day) => day.date)).toEqual(['2026-09-01', '2026-09-02', '2026-09-03']);
    expect(analysis.daily).toEqual([
      { date: '2026-09-01', gameClubIncome: 170_000, barSales: 40_000, barCost: 25_000, barChargedToStaff: 0, gameClubExpenses: 60_000, gameClubSalaryRepaidShortages: 0, barExpenses: 0, barSalaryRepaidShortages: 0, barProfit: 15_000 },
      { date: '2026-09-02', gameClubIncome: 125_000, barSales: 0, barCost: 0, barChargedToStaff: 0, gameClubExpenses: 30_000, gameClubSalaryRepaidShortages: 0, barExpenses: 0, barSalaryRepaidShortages: 0, barProfit: 0 },
      { date: '2026-09-03', gameClubIncome: 0, barSales: 10_000, barCost: 5_000, barChargedToStaff: 0, gameClubExpenses: 0, gameClubSalaryRepaidShortages: 0, barExpenses: 10_000, barSalaryRepaidShortages: 0, barProfit: -5_000 },
    ]);
  });

  it('nets game-club money per payment method and ignores bar-paid expenses', () => {
    expect(analysis.paymentMethods).toEqual([
      { method: 'cash', income: 180_000, expenses: 60_000, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 120_000 },
      { method: 'terminal', income: 50_000, expenses: 30_000, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 20_000 },
      { method: 'card', income: 35_000, expenses: 0, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 35_000 },
      { method: 'playstation', income: 20_000, expenses: 0, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 20_000 },
    ]);
  });

  it('lists the largest payments first', () => {
    expect(analysis.largest.map((row) => row.id)).toEqual(['e1', 'e2', 'e3']);
  });
});

describe('expense categories', () => {
  it('groups, sorts and folds small categories into other', () => {
    const rows = ['a', 'b', 'c', 'd'].map((category, index) => expense(category, '2026-09-01', (4 - index) * 10, category));
    rows.push(expense('o', '2026-09-01', 5, OTHER_CATEGORY));
    const grouped = groupExpensesByCategory(rows);
    expect(grouped.map((row) => row.category)).toEqual(['a', 'b', 'c', 'd', OTHER_CATEGORY]);
    const folded = foldCategories(grouped, 2);
    expect(folded.map((row) => [row.category, row.amount])).toEqual([['a', 40], ['b', 30], [OTHER_CATEGORY, 35]]);
  });

  it('groups each side on its own, with shares of that side only', () => {
    const rows = [
      expense('1', '2026-09-01', 300, 'rent', { payment_source: 'game_club' }),
      expense('2', '2026-09-01', 100, 'cleaning'),
      expense('3', '2026-09-01', 50, 'cleaning', { payment_source: 'bar' }),
    ];
    expect(groupExpensesByCategoryPerSide(rows).map((row) => [row.side, row.category, row.amount, row.share])).toEqual([
      ['game_club', 'rent', 300, 75],
      ['game_club', 'cleaning', 100, 25],
      ['bar', 'cleaning', 50, 100],
    ]);
  });

  it('compares categories with the previous period', () => {
    const rows = buildCategoryComparison(
      [expense('1', '2026-09-01', 150, 'rent'), expense('2', '2026-09-01', 20, 'repair')],
      [expense('3', '2026-08-01', 100, 'rent'), expense('4', '2026-08-01', 50, 'tax')],
    );
    expect(rows).toEqual([
      { category: 'rent', current: 150, previous: 100, change: 50, changePct: 50 },
      { category: 'tax', current: 0, previous: 50, change: -50, changePct: -100 },
      { category: 'repair', current: 20, previous: 0, change: 20, changePct: null },
    ]);
  });
});

describe('buildMonthlyAnalysis', () => {
  it('returns the last twelve months ending with the business month', () => {
    const months = buildMonthlyAnalysis('2026-09-15', ledgers);
    expect(months).toHaveLength(12);
    expect(months[0].month).toBe('2025-10-01');
    expect(months[11]).toEqual({ month: '2026-09-01', gameClubIncome: 295_000, gameClubLeft: 205_000, barSales: 50_000, barLeft: 10_000 });
    expect(months[10]).toEqual({ month: '2026-08-01', gameClubIncome: 0, gameClubLeft: 0, barSales: 0, barLeft: 0 });
  });
});

describe('overall helpers', () => {
  it('finds the first dated ledger row', () => {
    expect(firstLedgerDate(ledgers)).toBe('2026-09-01');
    expect(firstLedgerDate({ cashRows: [], stockRows: [], expenseRows: [], debtRows: [], debtPaymentRows: [] })).toBeNull();
  });

  it('counts calendar months inclusively', () => {
    expect(monthsSpanned('2025-11-20', '2026-02-03')).toBe(4);
    expect(monthsSpanned('2026-10-01', '2026-10-25')).toBe(1);
    expect(monthsSpanned('2026-11-01', '2026-10-25')).toBe(1);
  });

  it('summarises each side separately', () => {
    const row = (month: string, gameClubLeft: number, barLeft: number) => ({
      month, gameClubIncome: gameClubLeft === 0 ? 0 : 100, gameClubLeft, barSales: barLeft === 0 ? 0 : 50, barLeft,
    });
    const summary = buildOverallSummary([row('2026-07-01', 0, 0), row('2026-08-01', 300, -20), row('2026-09-01', -60, 40)]);
    expect(summary.months).toBe(3);
    expect(summary.gameClub).toEqual({
      averageMonthlyProfit: 80,
      best: { month: '2026-08-01', profit: 300 },
      worst: { month: '2026-09-01', profit: -60 },
      lossMonths: 1,
    });
    expect(summary.bar.best).toEqual({ month: '2026-09-01', profit: 40 });
    expect(summary.bar.worst).toEqual({ month: '2026-08-01', profit: -20 });
    expect(buildOverallSummary([]).gameClub).toEqual({ averageMonthlyProfit: 0, best: null, worst: null, lossMonths: 0 });
  });

  it('leaves the month still running out of the average, best, worst and loss months', () => {
    const row = (month: string, gameClubLeft: number, barLeft: number) => ({
      month, gameClubIncome: 100, gameClubLeft, barSales: 50, barLeft,
    });
    // October is half over: its loss so far and its small bar profit say nothing about a month yet.
    const rows = [row('2026-08-01', 300, 20), row('2026-09-01', 100, 40), row('2026-10-01', -500, 1)];
    const summary = buildOverallSummary(rows, '2026-10');
    expect(summary.months).toBe(3);
    expect(summary.gameClub).toEqual({
      averageMonthlyProfit: 200,
      best: { month: '2026-08-01', profit: 300 },
      worst: { month: '2026-09-01', profit: 100 },
      lossMonths: 0,
    });
    expect(summary.bar.worst).toEqual({ month: '2026-08-01', profit: 20 });
    // Only the running month in the history: nothing finished to summarise yet.
    expect(buildOverallSummary([row('2026-10-01', -500, 1)], '2026-10').gameClub)
      .toEqual({ averageMonthlyProfit: 0, best: null, worst: null, lossMonths: 0 });
  });
});

describe('buildSideComparisons', () => {
  const history: AnalysisLedgers = {
    cashRows: [
      { date: '2026-09-05', cash_income: 100, terminal_income: 0, card_income: 0, playstation_income: 20 },
      { date: '2026-09-14', cash_income: 900, terminal_income: 0, card_income: 0 },
      { date: '2026-10-05', cash_income: 300, terminal_income: 0, card_income: 0, playstation_income: 30 },
    ],
    stockRows: [
      { date: '2026-09-03', bar_income: 50, bar_cost: 20, bar_profit: 30, sold_quantity: 1 },
      { date: '2026-10-03', bar_income: 80, bar_cost: 30, bar_profit: 50, sold_quantity: 1 },
    ],
    purchaseRows: [],
    expenseRows: [
      expense('e1', '2026-09-06', 40, 'rent'),
      expense('e2', '2026-10-14', 70, 'rent'),
      expense('e3', '2026-10-02', 10, 'supplies', { payment_source: 'bar' }),
    ],
    debtRows: [],
    debtPaymentRows: [],
  };

  it('measures each side over its own compared stretches', () => {
    const result = buildSideComparisons(history, {
      gameClub: { current: { from: '2026-10-01', to: '2026-10-05' }, previous: { from: '2026-09-01', to: '2026-09-05' } },
      bar: { current: { from: '2026-10-01', to: '2026-10-03' }, previous: { from: '2026-09-01', to: '2026-09-03' } },
    });
    // The 14 October expense and the 14 September takings sit outside the game club's five days.
    expect(result.gameClub.now).toMatchObject({ income: 330, spent: 0, left: 330 });
    expect(result.gameClub.before).toMatchObject({ income: 120, spent: 0, left: 120 });
    expect(result.gameClub.beforeTotals.playstationIncome).toBe(20);
    expect(result.bar.now).toMatchObject({ income: 80, spent: 40, left: 40 });
    expect(result.bar.before).toMatchObject({ income: 50, spent: 20, left: 30 });
  });

  it('slices every ledger to a range', () => {
    const sliced = ledgersInRange({ ...history, reserveMoves: [{ date: '2026-10-04', source: 'game_club', method: 'cash', amount: 5 }] }, { from: '2026-10-01', to: '2026-10-04' });
    expect(sliced.cashRows).toEqual([]);
    expect(sliced.stockRows.map((row) => row.date)).toEqual(['2026-10-03']);
    expect(sliced.expenseRows.map((row) => row.id)).toEqual(['e3']);
    expect(sliced.reserveMoves).toHaveLength(1);
    expect(sliced.purchaseRows).toEqual([]);
  });
});

describe('buildCategoryDetail', () => {
  const current = [
    expense('1', '2026-09-01', 100, 'rent'),
    expense('2', '2026-09-03', 50, 'rent', { payment_source: 'bar' }),
    expense('3', '2026-09-02', 30, 'tax'),
    expense('4', '2026-09-02', 20, OTHER_CATEGORY),
  ];
  const previous = [expense('5', '2026-08-01', 120, 'rent'), expense('6', '2026-08-01', 10, 'tax')];
  const top = foldCategories(groupExpensesByCategory(current), 1);

  it('lists one category newest first with totals and change', () => {
    const detail = buildCategoryDetail('rent', current, previous, top);
    expect(detail.rows.map((row) => row.id)).toEqual(['2', '1']);
    expect(detail).toMatchObject({ total: 150, count: 2, average: 75, previousTotal: 120, changePct: 25, share: 75, gameClubTotal: 100, barTotal: 50 });
  });

  it('collects every folded category for the other slice', () => {
    const detail = buildCategoryDetail(OTHER_CATEGORY, current, previous, top);
    expect(detail.rows.map((row) => row.id).sort()).toEqual(['3', '4']);
    expect(detail.total).toBe(50);
    expect(detail.previousTotal).toBe(10);
  });
});

describe('visiblePaymentMethodRows', () => {
  const rows = [
    { method: 'cash' as const, income: 0, expenses: 0, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 0 },
    { method: 'terminal' as const, income: 0, expenses: 0, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 0 },
    { method: 'card' as const, income: 5_000, expenses: 1_000, exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 4_000 },
  ];

  it('keeps a switched-off method that moved money in the period', () => {
    expect(visiblePaymentMethodRows(rows, ['cash', 'terminal']).map((row) => row.method))
      .toEqual(['cash', 'terminal', 'card']);
  });

  it('hides a switched-off method with no money', () => {
    expect(visiblePaymentMethodRows(rows, ['card']).map((row) => row.method)).toEqual(['card']);
  });

  it('keeps a switched-off method that only exchanged money', () => {
    const exchangedOnly = [{ method: 'terminal' as const, income: 0, expenses: 0, exchanged: -500, exchangedIn: 0, exchangedOut: 500, left: -500 }];
    expect(visiblePaymentMethodRows(exchangedOnly, ['card'])).toEqual(exchangedOnly);
  });
});

describe('buildPaymentMethodFlow', () => {
  const exchange = (from_method: MoneyExchangeRow['from_method'], to_method: MoneyExchangeRow['to_method'], from_amount: number, to_amount: number): MoneyExchangeRow => ({
    id: `${from_method}-${to_method}`, date: '2026-09-02', from_method, to_method, from_amount, to_amount, rate: to_method === 'usd' ? 12_500 : null,
  });
  const rows = {
    ...ledgers,
    cashRows: [{ date: '2026-09-02', cash_income: 5_000_000, terminal_income: 1_000_000, card_income: 300_000, playstation_income: 200_000 }],
    expenseRows: [
      expense('e1', '2026-09-02', 100_000, 'rent', { payment_method: 'cash', payment_source: 'game_club' }),
      expense('e2', '2026-09-02', 50_000, 'repair', { payment_method: 'playstation', payment_source: 'game_club' }),
      expense('e3', '2026-09-02', 70_000, 'cleaning', { payment_method: 'cash', payment_source: 'bar' }),
    ],
    debtPaymentRows: [{ date: '2026-09-02', amount: 40_000, payment_method: 'terminal' }],
  };

  it('moves exchanged money between methods, as Reports and Money Taken do', () => {
    const exchanges = [exchange('cash', 'card', 2_000_000, 2_000_000), exchange('terminal', 'usd', 500_000, 40)];
    const flow = buildPaymentMethodFlow(rows, exchanges);
    const expected = calculateGameClubMoneyLeftByPaymentMethod(rows.cashRows, rows.expenseRows, rows.debtPaymentRows, exchanges);

    expect(Object.fromEntries(flow.map((row) => [row.method, row.left]))).toEqual(expected);
    expect(flow.find((row) => row.method === 'cash')).toMatchObject({ income: 5_000_000, expenses: 100_000, exchanged: -2_000_000, exchangedIn: 0, exchangedOut: 2_000_000, left: 2_900_000 });
    expect(flow.find((row) => row.method === 'playstation')).toMatchObject({ exchanged: 0, exchangedIn: 0, exchangedOut: 0, left: 150_000 });
  });

  it('matches the money-left calculation without exchanges', () => {
    const flow = buildPaymentMethodFlow(rows);
    expect(Object.fromEntries(flow.map((row) => [row.method, row.left])))
      .toEqual(calculateGameClubMoneyLeftByPaymentMethod(rows.cashRows, rows.expenseRows, rows.debtPaymentRows));
  });

  it('says how much of the method that holds QR money is QR, and nothing without a QR amount', () => {
    const withQr = { ...rows, cashRows: [...rows.cashRows, { date: '2026-09-03', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 0, qr_income: 616_000, qr_kind: 'auto' as const }] };
    const flow = buildPaymentMethodFlow(withQr);
    expect(flow.map(({ method, qr }) => [method, qr])).toEqual([['cash', undefined], ['terminal', 616_000], ['card', undefined], ['playstation', undefined]]);
    expect(flow.find((row) => row.method === 'terminal')?.income).toBe(1_000_000 + 40_000 + 616_000);
    for (const row of buildPaymentMethodFlow(rows)) expect(row).not.toHaveProperty('qr');
    // What came in is drawn apart, and only there.
    expect(flow.map(moneyInParts).flat().filter(({ amount }) => amount === 1_040_000 || amount === 616_000)).toEqual([{ method: 'terminal', amount: 1_040_000 }, { method: 'qr', amount: 616_000 }]);
    for (const row of buildPaymentMethodFlow(rows)) expect(moneyInParts(row)).toEqual([{ method: row.method, amount: row.income }]);
  });

  it('reaches the analysis through its options', () => {
    const analysis = buildFinancialAnalysis(range, rows, { exchangeRows: [exchange('cash', 'card', 2_000_000, 2_000_000)] });
    expect(analysis.paymentMethods.find((row) => row.method === 'card')?.exchanged).toBe(2_000_000);
  });
});

describe('buildPlaystationDaily', () => {
  it('lists PlayStation money each day through today, with its running total', () => {
    const rows = buildPlaystationDaily(
      { from: '2026-11-01', to: '2026-11-30' },
      [
        { date: '2026-11-01', cash_income: 100, terminal_income: 0, card_income: 0, playstation_income: 20_000 },
        { date: '2026-11-03', cash_income: 100, terminal_income: 0, card_income: 0, playstation_income: 30_000 },
        { date: '2026-11-03', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: null as never },
        { date: '2026-11-05', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 99_000 },
      ],
      '2026-11-04',
    );
    expect(rows).toEqual([
      { date: '2026-11-01', amount: 20_000, running: 20_000 },
      { date: '2026-11-02', amount: 0, running: 20_000 },
      { date: '2026-11-03', amount: 30_000, running: 50_000 },
      { date: '2026-11-04', amount: 0, running: 50_000 },
    ]);
  });

  it('keeps the first day of a period that has not started yet', () => {
    expect(buildPlaystationDaily({ from: '2026-12-01', to: '2026-12-31' }, [], '2026-11-18')).toEqual([
      { date: '2026-12-01', amount: 0, running: 0 },
    ]);
  });
});
