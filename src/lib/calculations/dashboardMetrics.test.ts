import { describe, expect, it } from 'vitest';
import { buildInventoryValue } from './inventoryView';
import type { MoneyExchangeRow } from './moneyExchanges';
import {
  withRunningDailyAverages,
  buildDailySalesLines,
  buildPeriodTrend,
  calculateAverageDailyIncome,
  calculateAverageWeeklyIncome,
  calculateDashboardTotals,
  calculateGameClubDayByPaymentMethod,
  calculateGameClubMoneyLeftByPaymentMethod,
  calculateInventoryValue,
  calculateInventoryValueFromLatestStockCounts,
  countDashboardRangeDays,
  countDashboardRangeDaysThroughDate,
  getAverageIncomeDayCounts,
  getDashboardComparisonRange,
  getDashboardRange,
  getLatestRowDateInRange,
  getPreviousDashboardRange,
  getSideComparisonRanges,
  localIsoDate,
  percentChange,
  gameClubIncomeParts,
} from './dashboardMetrics';

describe('dashboard metrics', () => {
  it('includes daily cash entry in game club income and profit', () => {
    const totals = calculateDashboardTotals(
      [
        {
          date: '2026-06-03',
          cash_income: 3_222_222,
          terminal_income: 100_000,
          card_income: 50_000,
          playstation_income: 200_000,
        },
      ],
      [],
      [],
      [],
      [],
      [],
    );

    expect(totals.cashIncome).toBe(3_222_222);
    expect(totals.computerIncome).toBe(3_372_222);
    expect(totals.playstationIncome).toBe(200_000);
    expect(totals.gameClubIncome).toBe(3_572_222);
    expect(totals.gameClubProfit).toBe(3_572_222);
    expect(totals.gameClubMoneyLeft).toBe(3_572_222);
  });

  it('deducts stock purchases from July 2 onward from closing stock bar income', () => {
    const totals = calculateDashboardTotals(
      [],
      [
        {
          date: '2026-07-02',
          bar_income: 30_000,
          bar_profit: 9_600,
          bar_cost: 20_400,
          sold_quantity: 2,
        },
        {
          date: '2026-07-02',
          bar_income: 48_000,
          bar_profit: 17_314.285714285714,
          bar_cost: 30_685.714285714286,
          sold_quantity: 4,
        },
      ],
      [
        { date: '2026-07-01', quantity: 10, cost_price: 10_000 },
        { date: '2026-07-02', quantity: 2, cost_price: 10_000 },
      ],
      [],
      [],
      [],
    );

    expect(totals.barSales).toBe(78_000);
    expect(totals.barCost).toBeCloseTo(51_085.714285714286);
    expect(totals.stockPurchaseCost).toBe(20_000);
    expect(totals.barIncome).toBe(58_000);
    expect(totals.barProfit).toBeCloseTo(26_914.285714285714);
    expect(totals.gameClubProfit).toBe(0);
  });

  it('combines cash, closing stock, expenses, inventory, and debts per side of the club', () => {
    const totals = calculateDashboardTotals(
      [
        {
          date: '2026-07-02',
          cash_income: 3_222_222,
          terminal_income: 0,
          card_income: 0,
          playstation_income: 100_000,
        },
      ],
      [
        {
          date: '2026-07-02',
          bar_income: 78_000,
          bar_profit: 26_914.285714285714,
          bar_cost: 51_085.714285714286,
          sold_quantity: 6,
        },
      ],
      [{ date: '2026-07-02', quantity: 2, cost_price: 10_000 }],
      [
        {
          id: 'expense-1',
          date: '2026-07-02',
          amount: 120_000,
          category: 'cleaning',
          comment: null,
          created_at: '2026-07-02T04:11:28.668588+00:00',
        },
      ],
      [{ current_stock: 20, cost_price: 7_671.428571428572 }],
      [
        { remaining_amount: 100_000, status: 'unpaid' },
        { remaining_amount: 50_000, status: 'paid' },
      ],
    );

    expect(totals.gameClubIncome).toBe(3_322_222);
    expect(totals.barSales).toBe(78_000);
    expect(totals.stockPurchaseCost).toBe(20_000);
    expect(totals.barIncome).toBe(58_000);
    expect(totals.barProfit).toBeCloseTo(26_914.285714285714);
    expect(totals.totalExpenses).toBe(120_000);
    expect(totals.gameClubExpenses).toBe(120_000);
    expect(totals.barExpenses).toBe(0);
    expect(totals.gameClubMoneyLeft).toBe(3_202_222);
    expect(totals.gameClubProfit).toBe(3_202_222);
    expect(totals.inventoryValue).toBeCloseTo(153_428.57142857145);
    expect(totals.activeDebts).toBe(100_000);
    expect(totals.activeDebtCount).toBe(1);
  });

  it('recognizes issued debt as revenue but not as collected money', () => {
    const debt = {
      date: '2026-07-04',
      amount: 120_000,
      remaining_amount: 120_000,
      status: 'unpaid',
    };
    const totals = calculateDashboardTotals([], [], [], [], [], [debt]);

    expect(totals.debtIncome).toBe(120_000);
    expect(totals.computerIncome).toBe(120_000);
    expect(totals.gameClubIncome).toBe(120_000);
    expect(totals.gameClubProfit).toBe(120_000);
    expect(totals.gameClubMoneyLeft).toBe(0);
    expect(totals.activeDebts).toBe(120_000);
  });

  it('treats repayments as collections without recognizing income twice', () => {
    const totals = calculateDashboardTotals(
      [],
      [],
      [],
      [],
      [],
      [],
      [{ date: '2026-07-05', amount: 50_000, payment_method: 'cash' }],
    );

    expect(totals.debtIncome).toBe(0);
    expect(totals.debtPaymentsCollected).toBe(50_000);
    expect(totals.gameClubProfit).toBe(0);
    expect(totals.gameClubMoneyLeft).toBe(50_000);
  });

  it('calculates percentage changes against negative previous values', () => {
    expect(percentChange(8_902_000, -700_000)).toBe(1372);
    expect(percentChange(-1_000, -500)).toBe(-100);
    expect(percentChange(-500, -1_000)).toBe(50);
    expect(percentChange(8_902_000, 0)).toBeNull();
  });

  it('compares calendar months without leaking a day from the month before', () => {
    // A finished month (today is later) compares in full.
    expect(
      getDashboardComparisonRange('month', { from: '2026-07-01', to: '2026-07-31' }, '2026-08-10'),
    ).toEqual({ from: '2026-06-01', to: '2026-06-30' });
    expect(
      getDashboardComparisonRange('lastMonth', { from: '2026-06-01', to: '2026-06-30' }, '2026-07-14'),
    ).toEqual({ from: '2026-05-01', to: '2026-05-31' });
    // The month's last day is already the full month.
    expect(
      getDashboardComparisonRange('month', { from: '2026-07-01', to: '2026-07-31' }, '2026-07-31'),
    ).toEqual({ from: '2026-06-01', to: '2026-06-30' });
  });

  it('compares month-to-date with the same days of the previous month', () => {
    expect(
      getDashboardComparisonRange('month', { from: '2026-10-01', to: '2026-10-31' }, '2026-10-14'),
    ).toEqual({ from: '2026-09-01', to: '2026-09-14' });
    // The previous month's last day clamps a later day-of-month.
    expect(
      getDashboardComparisonRange('month', { from: '2026-03-01', to: '2026-03-31' }, '2026-03-30'),
    ).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(
      getDashboardComparisonRange('month', { from: '2026-05-01', to: '2026-05-31' }, '2026-05-01'),
    ).toEqual({ from: '2026-04-01', to: '2026-04-01' });
  });

  it('compares other in-progress ranges with the same elapsed days', () => {
    // Wednesday of the week 2026-06-01..07 compares with last Monday..Wednesday.
    expect(
      getDashboardComparisonRange('week', { from: '2026-06-01', to: '2026-06-07' }, '2026-06-03'),
    ).toEqual({ from: '2026-05-25', to: '2026-05-27' });
    // A range that ends today is already complete.
    expect(
      getDashboardComparisonRange('last7Days', { from: '2026-06-01', to: '2026-06-07' }, '2026-06-07'),
    ).toEqual({ from: '2026-05-25', to: '2026-05-31' });
  });

  it('ends each side\'s "vs last month" on its own latest entered day while the month runs', () => {
    const october = { from: '2026-10-01', to: '2026-10-31' };
    const ranges = getSideComparisonRanges('month', october, '2026-10-14', {
      // Today's cash is not entered yet; a new debt was entered on the 12th.
      cashRows: [{ date: '2026-10-05' }, { date: '2026-10-11' }],
      debtRows: [{ date: '2026-10-12' }, {}],
      stockRows: [{ date: '2026-10-09' }],
    });
    expect(ranges.gameClub).toEqual({
      current: { from: '2026-10-01', to: '2026-10-12' },
      previous: { from: '2026-09-01', to: '2026-09-12' },
    });
    expect(ranges.bar).toEqual({
      current: { from: '2026-10-01', to: '2026-10-09' },
      previous: { from: '2026-09-01', to: '2026-09-09' },
    });
  });

  it('compares a side with no entries yet through today, and a finished month in full', () => {
    const october = { from: '2026-10-01', to: '2026-10-31' };
    const empty = getSideComparisonRanges('month', october, '2026-10-14', { cashRows: [], stockRows: [] });
    expect(empty.bar).toEqual({ current: { from: '2026-10-01', to: '2026-10-14' }, previous: { from: '2026-09-01', to: '2026-09-14' } });
    // An entry dated after today does not move the comparison past today.
    const future = getSideComparisonRanges('month', october, '2026-10-14', { cashRows: [{ date: '2026-10-20' }], stockRows: [] });
    expect(future.gameClub.current.to).toBe('2026-10-14');

    const september = { from: '2026-09-01', to: '2026-09-30' };
    const past = getSideComparisonRanges('lastMonth', september, '2026-10-14', { cashRows: [{ date: '2026-09-03' }], stockRows: [] });
    expect(past.gameClub).toEqual({ current: september, previous: { from: '2026-08-01', to: '2026-08-31' } });
    expect(past.bar).toEqual(past.gameClub);
  });

  it('on the month\'s last day compares a side that has not entered it with one day less', () => {
    const october = { from: '2026-10-01', to: '2026-10-31' };
    const lastDay = getSideComparisonRanges('month', october, '2026-10-31', {
      cashRows: [{ date: '2026-10-31' }],
      stockRows: [{ date: '2026-10-30' }],
    });
    // The game club entered the 31st: the whole month against the whole month before.
    expect(lastDay.gameClub).toEqual({ current: october, previous: { from: '2026-09-01', to: '2026-09-30' } });
    // The bar's last count is the 30th: 1-30 October against 1-30 September.
    expect(lastDay.bar).toEqual({
      current: { from: '2026-10-01', to: '2026-10-30' },
      previous: { from: '2026-09-01', to: '2026-09-30' },
    });
    // August has 31 days: a side through the 30th compares with 1-30 July, not all of it.
    const august = getSideComparisonRanges('month', { from: '2026-08-01', to: '2026-08-31' }, '2026-08-31', {
      cashRows: [{ date: '2026-08-30' }],
      stockRows: [],
    });
    expect(august.gameClub.previous).toEqual({ from: '2026-07-01', to: '2026-07-30' });
  });

  it('calculates inventory value from latest closing stock per product', () => {
    expect(
      calculateInventoryValueFromLatestStockCounts([
        { product_id: 'cola', date: '2026-06-01', closing_stock: 10, cost_price: 4_000 },
        { product_id: 'cola', date: '2026-06-30', closing_stock: 7, cost_price: 4_500 },
        { product_id: 'water', date: '2026-06-12', closing_stock: 12, cost_price: 2_000 },
      ], '2026-06-30'),
    ).toBe(55_500);
  });

  it('drops a deleted product from stock value from the business date it was deleted', () => {
    // Deleted 23 Nov, 18:43 Tashkent, after that day's count was saved.
    const kurt = { tracks_inventory: true, deleted_at: '2026-11-23T13:43:30.38+00:00' };
    const rows = [
      { product_id: 'kurt', date: '2026-11-22', closing_stock: 17, cost_price: 8_000, products: kurt },
      { product_id: 'kurt', date: '2026-11-23', closing_stock: 17, cost_price: 8_000, products: kurt },
      { product_id: 'cola', date: '2026-11-23', closing_stock: 10, cost_price: 4_000, products: { tracks_inventory: true, deleted_at: null } },
    ];
    const upTo = (date: string) => rows.filter((row) => row.date <= date);

    // The day before, the units were still on the shelf.
    expect(calculateInventoryValueFromLatestStockCounts(upTo('2026-11-22'), '2026-11-22')).toBe(136_000);
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-23')).toBe(40_000);
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-30')).toBe(40_000);
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-30' })).toBe(40_000);
  });

  it('dates a deletion in Tashkent time, not UTC', () => {
    // 20:30 UTC on 23 Nov is 01:30 on 24 Nov in Tashkent.
    const rows = [{
      product_id: 'kurt', date: '2026-11-23', closing_stock: 5, cost_price: 1_000,
      products: [{ tracks_inventory: true, deleted_at: '2026-11-23T20:30:00+00:00' }],
    }];
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-23')).toBe(5_000);
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-24')).toBe(0);
  });

  it('dates a deletion in the club\'s business days', () => {
    // 01:30 Tashkent on 24 Nov is still the 23rd's business day when the day starts at 06:00.
    const rows = [{
      product_id: 'kurt', date: '2026-11-23', closing_stock: 5, cost_price: 1_000,
      products: { tracks_inventory: true, deleted_at: '2026-11-23T20:30:00+00:00' },
    }];
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-23', 6)).toBe(0);
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-22', 6)).toBe(5_000);
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: '2026-11-23', businessDayStartHour: 6 })).toBe(0);
    // A midnight start keeps it on the 24th.
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-23', 0)).toBe(5_000);
  });

  it('ignores an unreadable deletion time', () => {
    const rows = [{ product_id: 'kurt', date: '2026-11-23', closing_stock: 5, cost_price: 1_000, products: { deleted_at: 'not a date' } }];
    expect(calculateInventoryValueFromLatestStockCounts(rows, '2026-11-30')).toBe(5_000);
  });

  it('uses the selected month closing stock for the last-month dashboard', () => {
    const rows = [
      { product_id: 'cola', date: '2026-06-30', closing_stock: 9, cost_price: 4_000 },
      { product_id: 'cola', date: '2026-07-31', closing_stock: 7, cost_price: 4_500 },
      { product_id: 'water', date: '2026-07-15', closing_stock: 12, cost_price: 2_000 },
      { product_id: 'cola', date: '2026-08-01', closing_stock: 6, cost_price: 4_500 },
    ];
    const july = { from: '2026-07-01', to: '2026-07-31' };

    // The month's end leaves out the 1 August count; the running month's live value is the Dashboard's (dashboardSnapshot.test.ts).
    expect(buildInventoryValue({ basis: 'counted', rows, asOf: july.to })).toBe(55_500);
  });

  it('excludes made-to-order products from current and historical inventory value', () => {
    expect(calculateInventoryValue([
      { current_stock: 10, cost_price: 4_000, tracks_inventory: true },
      { current_stock: 922, cost_price: 11_000, tracks_inventory: false },
    ])).toBe(40_000);

    expect(calculateInventoryValueFromLatestStockCounts([
      {
        product_id: 'hot-dog',
        date: '2026-07-22',
        closing_stock: 922,
        cost_price: 11_000,
        products: { tracks_inventory: false },
      },
      {
        product_id: 'cola',
        date: '2026-07-22',
        closing_stock: 10,
        cost_price: 4_000,
        products: { tracks_inventory: true },
      },
    ], '2026-07-22')).toBe(40_000);
  });

  it('subtracts expenses from the selected money source only', () => {
    const totals = calculateDashboardTotals(
      [
        {
          date: '2026-07-04',
          cash_income: 500_000,
          terminal_income: 0,
          card_income: 0,
          playstation_income: 0,
        },
      ],
      [{ date: '2026-07-04', bar_income: 300_000, bar_profit: 100_000, bar_cost: 200_000, sold_quantity: 10 }],
      [{ date: '2026-07-04', quantity: 2, cost_price: 50_000 }],
      [
        {
          id: 'game-club-expense',
          date: '2026-07-04',
          amount: 120_000,
          category: 'salary',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-04T10:00:00Z',
        },
        {
          id: 'bar-expense',
          date: '2026-07-04',
          amount: 40_000,
          category: 'repair',
          payment_source: 'bar',
          comment: null,
          created_at: '2026-07-04T11:00:00Z',
        },
      ],
      [],
      [],
    );

    expect(totals.stockPurchaseCost).toBe(100_000);
    expect(totals.gameClubExpenses).toBe(120_000);
    expect(totals.barExpenses).toBe(40_000);
    expect(totals.gameClubMoneyLeft).toBe(380_000);
    expect(totals.barIncome).toBe(160_000);
    expect(totals.barProfit).toBe(60_000);
    expect(totals.totalExpenses).toBe(160_000);
    expect(totals.gameClubProfit).toBe(380_000);
  });

  it('takes PlayStation expenses from PlayStation money, never from a card or the bar', () => {
    const expense = (id: string, amount: number, payment_source: 'game_club' | 'bar') => ({
      id, date: '2026-07-04', amount, category: 'repair', payment_method: 'playstation', payment_source, comment: null, created_at: '2026-07-04T10:00:00Z',
    });
    const breakdown = calculateGameClubMoneyLeftByPaymentMethod(
      [{ date: '2026-07-04', cash_income: 500, terminal_income: 0, card_income: 100, playstation_income: 300 }],
      [expense('game-club', 120, 'game_club'), expense('bar', 50, 'bar')],
    );

    expect(breakdown).toEqual({ cash: 500, terminal: 0, card: 100, playstation: 180 });
  });

  it('leaves every UZS method alone for an expense paid from dollars', () => {
    const breakdown = calculateGameClubMoneyLeftByPaymentMethod(
      [{ date: '2026-07-04', cash_income: 500, terminal_income: 0, card_income: 100, playstation_income: 300 }],
      [{
        id: 'usd', date: '2026-07-04', amount: 1_260_000, category: 'repair', payment_method: 'usd', payment_source: 'game_club',
        usd_amount: 100, usd_rate: 12_600, comment: null, created_at: '2026-07-04T10:00:00Z',
      }],
    );

    expect(breakdown).toEqual({ cash: 500, terminal: 0, card: 100, playstation: 300 });
  });

  it('breaks game club money left down by payment method', () => {
    const breakdown = calculateGameClubMoneyLeftByPaymentMethod(
      [
        {
          date: '2026-07-04',
          cash_income: 500_000,
          terminal_income: 300_000,
          card_income: 100_000,
          playstation_income: 50_000,
        },
      ],
      [
        {
          id: 'cash-expense',
          date: '2026-07-04',
          amount: 120_000,
          category: 'salary',
          payment_method: 'cash',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-04T10:00:00Z',
        },
        {
          id: 'terminal-expense',
          date: '2026-07-04',
          amount: 50_000,
          category: 'repair',
          payment_method: 'terminal',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-04T11:00:00Z',
        },
        {
          id: 'transfer-expense',
          date: '2026-07-04',
          amount: 40_000,
          category: 'internet',
          payment_method: 'transfer',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-04T12:00:00Z',
        },
        {
          id: 'bar-expense',
          date: '2026-07-04',
          amount: 10_000,
          category: 'cleaning',
          payment_method: 'cash',
          payment_source: 'bar',
          comment: null,
          created_at: '2026-07-04T13:00:00Z',
        },
      ],
    );

    expect(breakdown).toEqual({
      cash: 380_000,
      terminal: 250_000,
      card: 60_000,
      playstation: 50_000,
    });
    expect(Object.values(breakdown).reduce((sum, value) => sum + value, 0)).toBe(740_000);
  });

  it('adds debt collections to the selected money-left payment bucket', () => {
    const breakdown = calculateGameClubMoneyLeftByPaymentMethod(
      [],
      [],
      [
        { date: '2026-07-04', amount: 30_000, payment_method: 'cash' },
        { date: '2026-07-04', amount: 20_000, payment_method: 'terminal' },
        { date: '2026-07-04', amount: 10_000, payment_method: 'transfer' },
      ],
    );

    expect(breakdown).toEqual({ cash: 30_000, terminal: 20_000, card: 10_000, playstation: 0 });
  });

  it('builds a trend that keeps game club income and bar sales apart', () => {
    const trend = buildPeriodTrend(
      { from: '2026-06-26', to: '2026-07-02' },
      [{ date: '2026-07-02', cash_income: 1_000, terminal_income: 2_000, card_income: 3_000, playstation_income: 5_000 }],
      [{ date: '2026-07-02', bar_income: 4_000, bar_profit: 1_000, bar_cost: 3_000, sold_quantity: 1 }],
    );

    expect(trend).toHaveLength(7);
    expect(trend[0]).toEqual({ date: '2026-06-26', gameClubIncome: 0, barSales: 0 });
    expect(trend[6]).toEqual({ date: '2026-07-02', gameClubIncome: 11_000, barSales: 4_000 });
  });

  it('builds a month trend from the selected month range, including early-month data', () => {
    const range = getDashboardRange('month', '2026-06-03');
    const trend = buildPeriodTrend(
      range,
      [{ date: '2026-06-03', cash_income: 5_000_000, terminal_income: 775_000, card_income: 1_840_000, playstation_income: 200_000 }],
      [{ date: '2026-06-03', bar_income: 126_000, bar_profit: 60_000, bar_cost: 66_000, sold_quantity: 3 }],
    );

    expect(trend).toHaveLength(30);
    expect(trend[0]).toEqual({ date: '2026-06-01', gameClubIncome: 0, barSales: 0 });
    expect(trend[2]).toEqual({ date: '2026-06-03', gameClubIncome: 7_815_000, barSales: 126_000 });
    expect(trend[29]).toEqual({ date: '2026-06-30', gameClubIncome: 0, barSales: 0 });
  });

  it('builds a week trend for the exact selected dashboard week', () => {
    const range = getDashboardRange('week', '2026-06-03');
    const trend = buildPeriodTrend(
      range,
      [{ date: '2026-06-01', cash_income: 100, terminal_income: 200, card_income: 300 }],
      [{ date: '2026-06-07', bar_income: 50, bar_profit: 20, bar_cost: 30, sold_quantity: 1 }],
    );

    expect(trend).toHaveLength(7);
    expect(trend[0]).toEqual({ date: '2026-06-01', gameClubIncome: 600, barSales: 0 });
    expect(trend[6]).toEqual({ date: '2026-06-07', gameClubIncome: 0, barSales: 50 });
  });

  it('builds a today trend for only the selected date', () => {
    const range = getDashboardRange('today', '2026-06-03');
    const trend = buildPeriodTrend(
      range,
      [{ date: '2026-06-03', cash_income: 1_000, terminal_income: 0, card_income: 0 }],
      [],
    );

    expect(trend).toEqual([{ date: '2026-06-03', gameClubIncome: 1_000, barSales: 0 }]);
  });

  it('includes debt revenue on its issue date in the game club trend', () => {
    const trend = buildPeriodTrend(
      { from: '2026-06-03', to: '2026-06-03' },
      [],
      [],
      [{ date: '2026-06-03', amount: 75_000, remaining_amount: 75_000, status: 'unpaid' }],
    );

    expect(trend).toEqual([{ date: '2026-06-03', gameClubIncome: 75_000, barSales: 0 }]);
  });

  it('uses local dates instead of UTC conversion for ranges', () => {
    const localDate = new Date(2026, 5, 3, 1, 0, 0);

    expect(localIsoDate(localDate)).toBe('2026-06-03');
    expect(getDashboardRange('today', '2026-06-03')).toEqual({
      from: '2026-06-03',
      to: '2026-06-03',
    });
    expect(getDashboardRange('yesterday', '2026-06-03')).toEqual({
      from: '2026-06-02',
      to: '2026-06-02',
    });
    expect(getDashboardRange('last7Days', '2026-06-03')).toEqual({
      from: '2026-05-28',
      to: '2026-06-03',
    });
    expect(getDashboardRange('week', '2026-06-03')).toEqual({
      from: '2026-06-01',
      to: '2026-06-07',
    });
    expect(getDashboardRange('lastWeek', '2026-06-03')).toEqual({
      from: '2026-05-25',
      to: '2026-05-31',
    });
    expect(getDashboardRange('month', '2026-06-03')).toEqual({
      from: '2026-06-01',
      to: '2026-06-30',
    });
    expect(getDashboardRange('lastMonth', '2026-06-03')).toEqual({
      from: '2026-05-01',
      to: '2026-05-31',
    });
    expect(getDashboardRange('custom', '2026-06-03', { from: '2026-06-10', to: '2026-06-03' })).toEqual({
      from: '2026-06-03',
      to: '2026-06-10',
    });
    expect(getPreviousDashboardRange({ from: '2026-06-01', to: '2026-06-07' })).toEqual({
      from: '2026-05-25',
      to: '2026-05-31',
    });
  });

  it('counts range days and averages daily income', () => {
    expect(countDashboardRangeDays({ from: '2026-07-01', to: '2026-07-31' })).toBe(31);
    expect(calculateAverageDailyIncome(10_000, 3)).toBe(3_333);
  });

  it('averages weekly income as seven of the same counted days', () => {
    expect(calculateAverageWeeklyIncome(10_000, 3)).toBe(23_333);
    expect(calculateAverageWeeklyIncome(1_400_000, 14)).toBe(700_000);
    expect(calculateAverageWeeklyIncome(5_000, 0)).toBe(35_000);
  });

  it('averages game club income through the latest daily cashier entry date', () => {
    const range = { from: '2026-07-01', to: '2026-07-05' };
    const latestCashierEntryDate = getLatestRowDateInRange(
      [
        { date: '2026-07-01', cash_income: 1_000, terminal_income: 0, card_income: 0 },
        { date: '2026-07-04', cash_income: 1_000, terminal_income: 0, card_income: 0 },
      ],
      range,
    );

    expect(latestCashierEntryDate).toBe('2026-07-04');
    expect(countDashboardRangeDaysThroughDate(range, latestCashierEntryDate)).toBe(4);
    expect(calculateAverageDailyIncome(10_254_000, 4)).toBe(2_563_500);
  });

  it('counts average days per business through each side\'s latest entry', () => {
    const range = { from: '2026-07-01', to: '2026-07-31' };

    expect(getAverageIncomeDayCounts(range, {
      cashRows: [{ date: '2026-07-03' }, { date: '2026-08-02' }],
      debtRows: [{ date: '2026-07-05' }, {}],
      stockRows: [{ date: '2026-07-02' }, { date: '2026-06-30' }],
    })).toEqual({ gameClub: 5, bar: 2 });
    // Without entries in the range, the whole range counts.
    expect(getAverageIncomeDayCounts(range, { cashRows: [], stockRows: [] })).toEqual({ gameClub: 31, bar: 31 });
  });
});

describe('calculateGameClubDayByPaymentMethod', () => {
  const day = '2026-11-20';
  const expense = (
    id: string,
    amount: number,
    payment_method: string,
    extra: { date?: string; payment_source?: 'game_club' | 'bar'; paid_from_reserve?: boolean; paid_from_collected?: boolean } = {},
  ) => ({
    id, date: extra.date ?? day, amount, category: 'supplies', payment_method,
    payment_source: extra.payment_source ?? 'game_club' as const, paid_from_reserve: extra.paid_from_reserve ?? false,
    paid_from_collected: extra.paid_from_collected ?? false,
    comment: null, created_at: `${day}T10:00:00Z`,
  });

  it('leaves an expense collected money paid out of the day: the till kept that money (owner\'s rule, 11 Dec 2026)', () => {
    const result = calculateGameClubDayByPaymentMethod(
      day,
      [{ date: day, cash_income: 1_951_000, terminal_income: 614_000, card_income: 0 }],
      [expense('collected', 3_000_000, 'cash', { paid_from_collected: true }), expense('till', 51_000, 'cash')],
    );

    expect(result.cash).toEqual({ moneyIn: 1_951_000, moneyOut: 51_000, exchanged: 0, net: 1_900_000 });
    expect(result.terminal).toEqual({ moneyIn: 614_000, moneyOut: 0, exchanged: 0, net: 614_000 });
  });

  it('adds the day takings and debt payments per method and takes the day expenses out', () => {
    const result = calculateGameClubDayByPaymentMethod(
      day,
      [
        { date: day, cash_income: 800_000, terminal_income: 300_000, card_income: 100_000, playstation_income: 150_000 },
        { date: day, cash_income: 200_000, terminal_income: 0, card_income: 0 },
      ],
      [expense('a', 120_000, 'cash'), expense('b', 40_000, 'terminal'), expense('c', 30_000, 'playstation')],
      [
        { date: day, amount: 50_000, payment_method: 'cash' },
        { date: day, amount: 25_000, payment_method: 'card' },
      ],
    );

    expect(result).toEqual({
      cash: { moneyIn: 1_050_000, moneyOut: 120_000, exchanged: 0, net: 930_000 },
      terminal: { moneyIn: 300_000, moneyOut: 40_000, exchanged: 0, net: 260_000 },
      card: { moneyIn: 125_000, moneyOut: 0, exchanged: 0, net: 125_000 },
      playstation: { moneyIn: 150_000, moneyOut: 30_000, exchanged: 0, net: 120_000 },
    });
  });

  it('leaves bar-paid, reserve-paid and dollar expenses out of every method', () => {
    const result = calculateGameClubDayByPaymentMethod(
      day,
      [{ date: day, cash_income: 500_000, terminal_income: 0, card_income: 0 }],
      [
        expense('bar', 70_000, 'cash', { payment_source: 'bar' }),
        expense('reserve', 90_000, 'cash', { paid_from_reserve: true }),
        expense('usd', 1_260_000, 'usd'),
      ],
    );

    expect(result.cash).toEqual({ moneyIn: 500_000, moneyOut: 0, exchanged: 0, net: 500_000 });
    expect(result.card).toEqual({ moneyIn: 0, moneyOut: 0, exchanged: 0, net: 0 });
  });

  it('ignores rows from other days', () => {
    const result = calculateGameClubDayByPaymentMethod(
      day,
      [
        { date: '2026-11-19', cash_income: 999_000, terminal_income: 999_000, card_income: 999_000, playstation_income: 999_000 },
        { date: day, cash_income: 10_000, terminal_income: 0, card_income: 0 },
      ],
      [expense('old', 5_000, 'cash', { date: '2026-11-19' }), expense('next', 6_000, 'terminal', { date: '2026-11-21' })],
      [{ date: '2026-11-21', amount: 7_000, payment_method: 'terminal' }],
    );

    expect(result).toEqual({
      cash: { moneyIn: 10_000, moneyOut: 0, exchanged: 0, net: 10_000 },
      terminal: { moneyIn: 0, moneyOut: 0, exchanged: 0, net: 0 },
      card: { moneyIn: 0, moneyOut: 0, exchanged: 0, net: 0 },
      playstation: { moneyIn: 0, moneyOut: 0, exchanged: 0, net: 0 },
    });
  });

  it("counts the day's exchanges as Reports' day does (D2): cash sent into dollars is not in the till", () => {
    const exchange = (
      id: string, date: string, from_method: MoneyExchangeRow['from_method'], to_method: MoneyExchangeRow['to_method'], from_amount: number, to_amount: number,
    ): MoneyExchangeRow => ({ id, date, from_method, to_method, from_amount, to_amount, rate: null, created_at: `${date}T12:00:00Z` });
    const result = calculateGameClubDayByPaymentMethod(
      day,
      [{ date: day, cash_income: 800_000, terminal_income: 300_000, card_income: 0 }],
      [expense('a', 20_000, 'cash')],
      [],
      [
        exchange('usd', day, 'cash', 'usd', 360_000, 30),
        exchange('swap', day, 'terminal', 'cash', 50_000, 50_000),
        exchange('other day', '2026-11-19', 'cash', 'usd', 999_000, 80),
      ],
    );

    expect(result.cash).toEqual({ moneyIn: 800_000, moneyOut: 20_000, exchanged: -310_000, net: 470_000 });
    expect(result.terminal).toEqual({ moneyIn: 300_000, moneyOut: 0, exchanged: -50_000, net: 250_000 });
    expect(result.playstation.exchanged).toBe(0);
  });

  it('rounds each figure to the tiyin (D6)', () => {
    const result = calculateGameClubDayByPaymentMethod(day, [{ date: day, cash_income: 0.1, terminal_income: 0, card_income: 0 }], [expense('a', 0.3, 'cash')], [{ date: day, amount: 0.2, payment_method: 'cash' }]);
    expect(result.cash).toEqual({ moneyIn: 0.3, moneyOut: 0.3, exchanged: 0, net: 0 });
  });

  it('shows a negative net when a method paid out more than it took in', () => {
    const result = calculateGameClubDayByPaymentMethod(day, [], [expense('a', 40_000, 'terminal')]);
    expect(result.terminal).toEqual({ moneyIn: 0, moneyOut: 40_000, exchanged: 0, net: -40_000 });
  });
});

describe('withRunningDailyAverages', () => {
  const rows = [
    { date: '2026-10-01', gameClubIncome: 300, barSales: 30 },
    { date: '2026-10-02', gameClubIncome: 100, barSales: 0 },
    { date: '2026-10-03', gameClubIncome: 200, barSales: 60 },
  ];

  it('averages each side from the first day through every day', () => {
    const result = withRunningDailyAverages(rows, { gameClub: '2026-10-03', bar: '2026-10-03' });
    expect(result.map((row) => row.gameClubAverage)).toEqual([300, 200, 200]);
    expect(result.map((row) => row.barAverage)).toEqual([30, 15, 30]);
  });

  it('ends each line at that side\'s latest entry', () => {
    const result = withRunningDailyAverages(rows, { gameClub: '2026-10-03', bar: '2026-10-01' });
    expect(result.map((row) => row.barAverage)).toEqual([30, null, null]);
    expect(result[2].gameClubAverage).toBe(200);
  });

  it('draws every day when a side has no entries', () => {
    const result = withRunningDailyAverages(rows, { gameClub: null, bar: null });
    expect(result.every((row) => row.gameClubAverage !== null && row.barAverage !== null)).toBe(true);
  });
});

describe('buildDailySalesLines', () => {
  const rows = [
    { date: '2026-10-01', gameClubIncome: 300, barSales: 30 },
    { date: '2026-10-02', gameClubIncome: 100, barSales: 0 },
    { date: '2026-10-03', gameClubIncome: 0, barSales: 0 },
  ];
  const cashRows = [
    { date: '2026-10-01', playstation_income: 50 },
    { date: '2026-10-01', playstation_income: 20 },
    { date: '2026-10-02' },
  ];

  it('draws Game Club, PlayStation and bar sales for every recorded day', () => {
    const result = buildDailySalesLines(rows, cashRows, { gameClub: '2026-10-03', bar: '2026-10-03' });
    expect(result).toEqual([
      { date: '2026-10-01', gameClub: 300, playstation: 70, bar: 30 },
      { date: '2026-10-02', gameClub: 100, playstation: 0, bar: 0 },
      { date: '2026-10-03', gameClub: 0, playstation: 0, bar: 0 },
    ]);
  });

  it('ends each line at its side\'s latest entry', () => {
    const result = buildDailySalesLines(rows, cashRows, { gameClub: '2026-10-02', bar: '2026-10-01' });
    expect(result[2]).toEqual({ date: '2026-10-03', gameClub: null, playstation: null, bar: null });
    expect(result[1]).toMatchObject({ gameClub: 100, playstation: 0, bar: null });
  });
});

describe('gameClubIncomeParts', () => {
  it('splits Game Club income into daily cash and new debts', () => {
    expect(gameClubIncomeParts({ gameClubIncome: 3_450_000, debtIncome: 800_000 })).toEqual({ dailyCash: 2_650_000, newDebts: 800_000 });
    expect(gameClubIncomeParts({ gameClubIncome: 0, debtIncome: 0 })).toEqual({ dailyCash: 0, newDebts: 0 });
  });
});
