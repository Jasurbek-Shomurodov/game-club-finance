import { describe, expect, it } from 'vitest';
import { calculateOutstandingDebtsAsOf } from '@/lib/calculations/debtsView';
import { buildDailyFinanceReportInput } from '@/lib/usecases/telegramReportFigures';
import {
  buildDailyGameClubIncomeSeries,
  buildDailyPlaystationIncomeSeries,
  formatRussianDailyFinanceReportCaption,
  formatRussianDailyFinanceReport,
  formatRussianStockAdjustmentsCaption,
  hasStockAdjustments,
  internetPaymentDueDate,
  monthStartIso,
  previousComparableMonthRangeIso,
  REPORT_MONEY_CHECK_MAX,
  REPORT_UNCOLLECTED_DAYS_MAX,
  reportDayMoneyChecks,
  reportMoneyCheckText,
  runningDailyAverage,
  selectDayPaymentMethods,
  selectReportDayMethods,
  summarizeMonthMoney,
  summarizeStockCorrectionsForReport,
  lowStockItemLabel,
  summarizeStockWriteOffsForReport,
} from './dailyFinanceReport';
import type { MoneyCheck } from '../calculations/moneyChecks';
import { listLowStockProducts } from '../calculations/stock';
import { isIsoDate, nextDailyReportBusinessDateIso, previousClubBusinessDateIso } from './sendDailyFinanceReport';

describe('formatRussianDailyFinanceReport', () => {
  it('leaves the title, the date and the club name to the image: an empty caption without anything to flag', () => {
    expect(formatRussianDailyFinanceReportCaption({
      clubName: 'Main Game Club',
      businessDateLabel: '27 августа 2026',
      gameClubIncome: 0,
      computerIncome: 0,
      debtIncome: 0,
      playstationIncome: 0,
      barSales: 0,
      barCost: 0,
      gameClubProfit: 0,
      barProfit: 0,
      stockPurchases: 0,
      gameClubExpenses: 0,
      barExpenses: 0,
      gameClubExpenseCategories: [],
      barExpenseCategories: [],
      monthToDateRevenue: 0,
      gameClubMoneyLeft: 0,
      averageDailyGameClubIncome: 0,
      barMoneyLeft: 0,
      inventoryValue: 0,
      activeDebts: 0,
    })).toBe('');
  });

  it('lists the uncollected days oldest first, counts those past the limit and keeps the caption short', () => {
    const empty = {
      clubName: 'Main Game Club', businessDateLabel: '27 декабря 2026', gameClubIncome: 0, computerIncome: 0, debtIncome: 0,
      playstationIncome: 0, barSales: 0, barCost: 0, gameClubProfit: 0, barProfit: 0, stockPurchases: 0, gameClubExpenses: 0,
      barExpenses: 0, gameClubExpenseCategories: [], barExpenseCategories: [], monthToDateRevenue: 0, gameClubMoneyLeft: 0,
      averageDailyGameClubIncome: 0, barMoneyLeft: 0, inventoryValue: 0, activeDebts: 0,
    };
    const days = Array.from({ length: 12 }, (_, index) => ({
      date: `2026-12-${String(index + 1).padStart(2, '0')}`,
      amount: 1_000_000,
      byMethod: { cash: 1_000_000 },
    }));
    const lines = formatRussianDailyFinanceReportCaption({ ...empty, uncollectedDays: days }).split('\n');
    expect(lines[0]).toBe('⏳ Не собрано: 12 дней, 12 000 000 UZS');
    expect(lines[1]).toBe('  • 1 декабря: 1 000 000 UZS');
    expect(lines).toHaveLength(REPORT_UNCOLLECTED_DAYS_MAX + 2);
    expect(lines.at(-1)).toBe('  • и ещё 2 дня');
    expect(formatRussianDailyFinanceReportCaption({ ...empty, uncollectedDays: days.slice(0, 1) }))
      .toBe('⏳ Не собрано: 1 день, 1 000 000 UZS\n  • 1 декабря: 1 000 000 UZS');
    expect(formatRussianDailyFinanceReportCaption({ ...empty, uncollectedDays: [] })).toBe('✅ Все дни собраны');
    expect(formatRussianDailyFinanceReport({ ...empty, uncollectedDays: days.slice(0, 5) }))
      .toContain('\n\n⏳ Не собрано: 5 дней, 5 000 000 UZS\n');
  });

  it('formats the saved Russian Telegram daily finance template', () => {
    const message = formatRussianDailyFinanceReport({
        clubName: 'Pixel Game Zone',
        businessDateLabel: '4 июля 2026',
        gameClubIncome: 0,
        computerIncome: 0,
        debtIncome: 0,
        playstationIncome: 0,
        barSales: 931_000,
        barCost: 400_000,
        gameClubProfit: 0,
        barProfit: 531_000,
        stockPurchases: 668_000,
        gameClubExpenses: 0,
        barExpenses: 0,
        gameClubExpenseCategories: [],
        barExpenseCategories: [],
        monthToDateRevenue: 4_000_000,
        gameClubMoneyLeft: 3_024_000,
        averageDailyGameClubIncome: 756_000,
        barMoneyLeft: 2_311_000,
        inventoryValue: 8_473_309,
        activeDebts: 0,
      });

    expect(message).toContain('🍫 Продажи бара: 931 000 UZS\n');
    expect(message).toContain('🎮 Прибыль клуба: 0 UZS');
    expect(message).toContain('🍫 Прибыль бара: 531 000 UZS');
    // Club and bar money are separate businesses: nothing adds them together.
    expect(message).not.toContain('Выручка за день');
    expect(message).not.toContain('Валовая прибыль');
    expect(message).not.toContain('Чистая прибыль');
    expect(message).not.toContain('клуб + бар');
    expect(message).toContain('🗓 Доход клуба с начала месяца: 4 000 000 UZS');
    expect(message).toContain('📈 Средний дневной доход клуба за месяц: 756 000 UZS');
    // The bar's money left goes by the name it has on every screen ("Bar left for {period}").
    expect(message).toContain('🧾 Остаток бара за месяц: 2 311 000 UZS');
    expect(message).not.toContain('Остаток денег бара');
    expect(message).not.toContain('Средний доход клуба в день');
  });

  it('uses daily rows for the report day and month-to-date rows for balances', () => {
    const input = buildDailyFinanceReportInput({
      clubName: 'Pixel Game Club',
      businessDate: '2026-07-04',
      businessDateLabel: '4 июля 2026',
      cashRows: [
        {
          date: '2026-07-04',
          cash_income: 500_000,
          terminal_income: 120_000,
          card_income: 80_000,
          playstation_income: 50_000,
        },
      ],
      stockRows: [
        {
          date: '2026-07-04',
          bar_income: 300_000,
          bar_profit: 100_000,
          bar_cost: 200_000,
          sold_quantity: 10,
        },
      ],
      stockPurchaseRows: [{ date: '2026-07-04', quantity: 2, cost_price: 50_000 }],
      expenseRows: [
        {
          id: 'game-club-expense',
          date: '2026-07-04',
          amount: 80_000,
          category: 'salary',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-04T10:00:00Z',
        },
        {
          id: 'custom-game-club-expense',
          date: '2026-07-04',
          amount: 40_000,
          category: 'other',
          payment_source: 'game_club',
          comment: 'Elektrenergiya',
          created_at: '2026-07-04T10:30:00Z',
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
      monthCashRows: [
        {
          date: '2026-07-01',
          cash_income: 1_000_000,
          terminal_income: 100_000,
          card_income: 0,
          playstation_income: 0,
        },
        {
          date: '2026-07-04',
          cash_income: 500_000,
          terminal_income: 120_000,
          card_income: 80_000,
          playstation_income: 50_000,
        },
      ],
      monthStockRows: [
        {
          date: '2026-07-01',
          bar_income: 400_000,
          bar_profit: 150_000,
          bar_cost: 250_000,
          sold_quantity: 14,
        },
        {
          date: '2026-07-04',
          bar_income: 300_000,
          bar_profit: 100_000,
          bar_cost: 200_000,
          sold_quantity: 10,
        },
      ],
      monthStockPurchaseRows: [
        { date: '2026-07-01', quantity: 5, cost_price: 20_000 },
        { date: '2026-07-04', quantity: 2, cost_price: 50_000 },
      ],
      monthExpenseRows: [
        {
          id: 'month-game-club-expense',
          date: '2026-07-01',
          amount: 100_000,
          category: 'salary',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-07-01T10:00:00Z',
        },
        {
          id: 'month-bar-expense',
          date: '2026-07-04',
          amount: 40_000,
          category: 'repair',
          payment_source: 'bar',
          comment: null,
          created_at: '2026-07-04T11:00:00Z',
        },
      ],
      debtRows: [
        { date: '2026-07-04', amount: 90_000, remaining_amount: 90_000, status: 'unpaid' },
        { remaining_amount: 20_000, status: 'paid' },
      ],
      productRows: [
        { current_stock: 3, cost_price: 12_000 },
        { current_stock: 2, cost_price: 7_000 },
      ],
    });

    expect(input).toMatchObject({
      gameClubIncome: 840_000,
      computerIncome: 790_000,
      debtIncome: 90_000,
      playstationIncome: 50_000,
      barSales: 300_000,
      barCost: 200_000,
      gameClubProfit: 720_000,
      barProfit: 60_000,
      stockPurchases: 100_000,
      gameClubExpenses: 120_000,
      barExpenses: 40_000,
      gameClubExpenseCategories: [
        { name: 'Зарплата', amount: 80_000 },
        { name: 'Elektrenergiya', amount: 40_000 },
      ],
      barExpenseCategories: [{ name: 'Ремонт', amount: 40_000 }],
      monthToDateRevenue: 1_940_000,
      gameClubMoneyLeft: 1_750_000,
      averageDailyGameClubIncome: 485_000,
      barMoneyLeft: 560_000,
      inventoryValue: 50_000,
      activeDebts: 90_000,
    });
  });

  it('carries the day\'s debt repayments apart from income and prints them as their own line', () => {
    const base = {
      businessDate: '2026-07-04',
      businessDateLabel: '4 июля 2026',
      clubName: 'Club',
      cashRows: [{ date: '2026-07-04', cash_income: 100_000, terminal_income: 0, card_income: 0, playstation_income: 0 }],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [],
      debtRows: [{ date: '2026-07-01', amount: 200_000, remaining_amount: 50_000, status: 'partial' }],
      debtPaymentRows: [
        { id: 'p1', date: '2026-07-04', amount: 150_000, payment_method: 'cash' },
        { id: 'p2', date: '2026-07-02', amount: 30_000, payment_method: 'card' },
      ],
    };
    const input = buildDailyFinanceReportInput(base as never);

    expect(input.debtPaymentsReceived).toBe(150_000);
    expect(input.debtIncome).toBe(0);
    expect(input.gameClubIncome).toBe(100_000);
    expect(formatRussianDailyFinanceReport(input)).toContain('🤝 Погашение долгов: 150 000 UZS (не входит в доход)');
  });

  it('formats each business with its own expenses and profit, never a combined total', () => {
    const message = formatRussianDailyFinanceReport({
        clubName: 'Main Game Club',
        businessDateLabel: '3 июля 2026',
        gameClubIncome: 1_904_000,
        computerIncome: 1_904_000,
        debtIncome: 0,
        playstationIncome: 0,
        barSales: 592_000,
        barCost: 250_000,
        gameClubProfit: 1_340_000,
        barProfit: 282_000,
        stockPurchases: 0,
        gameClubExpenses: 564_000,
        barExpenses: 60_000,
        gameClubExpenseCategories: [
          { name: 'Зарплата', amount: 340_000 },
          { name: 'Пополнение Номера', amount: 224_000 },
        ],
        barExpenseCategories: [{ name: 'Еда / Напитки', amount: 60_000 }],
        monthToDateRevenue: 5_000_000,
        gameClubMoneyLeft: 2_941_000,
        averageDailyGameClubIncome: 980_333,
        barMoneyLeft: 1_084_000,
        inventoryValue: 8_473_309,
        activeDebts: 0,
      });

    expect(message).toContain(`🎮 Доход клуба: 1 904 000 UZS
  • Компьютеры: 1 904 000 UZS (100%)
  • Новые долги: 0 UZS (0%)
  • PlayStation: 0 UZS (0%)
💸 Расходы из денег клуба: 564 000 UZS
  - Зарплата: 340 000 UZS
  - Пополнение Номера: 224 000 UZS
🎮 Прибыль клуба: 1 340 000 UZS`);
    expect(message).toContain(`🍫 Продажи бара: 592 000 UZS
📉 Себестоимость бара: 250 000 UZS
💸 Расходы из денег бара: 60 000 UZS
  - Еда / Напитки: 60 000 UZS
🍫 Прибыль бара: 282 000 UZS`);
    expect(message).not.toContain('624 000');
    expect(message).not.toContain('Выручка за день');
    expect(message).not.toContain('KPI и бонусы');
  });

  it('uses the saved description for other expenses and falls back when it is blank', () => {
    const input = buildDailyFinanceReportInput({
      clubName: 'Pixel Game Club',
      businessDate: '2026-08-25',
      businessDateLabel: '25 августа 2026',
      cashRows: [],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [
        {
          id: 'described-other',
          date: '2026-08-25',
          amount: 3_541_000,
          category: 'other',
          payment_source: 'game_club',
          comment: '  Elektrenergiya  ',
          created_at: '2026-08-25T17:56:47Z',
        },
        {
          id: 'blank-other',
          date: '2026-08-25',
          amount: 25_000,
          category: 'other',
          payment_source: 'game_club',
          comment: '   ',
          created_at: '2026-08-25T18:00:00Z',
        },
      ],
      debtRows: [],
    });

    expect(input.gameClubExpenseCategories).toEqual([
      { name: 'Elektrenergiya', amount: 3_541_000 },
      { name: 'Другое', amount: 25_000 },
    ]);
  });

  it('keeps club month revenue separate and compares monthly metrics with the prior month', () => {
    const currentCash = {
      date: '2026-08-28',
      cash_income: 2_000_000,
      terminal_income: 0,
      card_income: 0,
      playstation_income: 0,
    };
    const currentStock = {
      date: '2026-08-28',
      bar_income: 1_000_000,
      bar_profit: 600_000,
      bar_cost: 400_000,
      sold_quantity: 10,
    };
    const currentBarExpense = {
      id: 'current-bar-expense',
      date: '2026-08-28',
      amount: 100_000,
      category: 'other',
      payment_source: 'bar' as const,
      comment: null,
      created_at: '2026-08-28T10:00:00Z',
    };
    const previousBarExpense = {
      ...currentBarExpense,
      id: 'previous-bar-expense',
      date: '2026-07-28',
      created_at: '2026-07-28T10:00:00Z',
    };

    const input = buildDailyFinanceReportInput({
      clubName: 'Main Game Club',
      businessDate: '2026-08-28',
      businessDateLabel: '28 августа 2026',
      cashRows: [currentCash],
      stockRows: [currentStock],
      stockPurchaseRows: [{ date: '2026-08-28', quantity: 1, cost_price: 100_000 }],
      expenseRows: [currentBarExpense],
      monthCashRows: [currentCash],
      monthStockRows: [currentStock],
      monthStockPurchaseRows: [{ date: '2026-08-28', quantity: 1, cost_price: 100_000 }],
      monthExpenseRows: [currentBarExpense],
      previousMonthCashRows: [{ ...currentCash, date: '2026-07-28', cash_income: 1_000_000 }],
      previousMonthStockRows: [{ ...currentStock, date: '2026-07-28', bar_income: 500_000 }],
      previousMonthStockPurchaseRows: [{ date: '2026-07-28', quantity: 1, cost_price: 100_000 }],
      previousMonthExpenseRows: [previousBarExpense],
      previousMonthInventoryRows: [{
        product_id: 'product-1',
        date: '2026-07-28',
        closing_stock: 1,
        cost_price: 100_000,
        products: { tracks_inventory: true },
      }],
      productRows: [{ current_stock: 2, cost_price: 100_000, tracks_inventory: true }],
      debtRows: [],
    });

    expect(input.monthToDateRevenue).toBe(2_000_000);
    expect(input.monthToDateRevenue).not.toBe(3_000_000);
    expect(input.averageDailyGameClubIncomeChange).toBe(100);
    expect(input.barMoneyLeftChange).toBe(167);
    expect(input.inventoryValueChange).toBe(100);
    expect(input.monthBarSales).toBe(1_000_000);
    expect(input).not.toHaveProperty('monthTotalIncome');
    expect(input).not.toHaveProperty('monthSankey');
    expect(input.monthGameClubProfit).toBe(2_000_000);
    expect(input.monthBarProfit).toBe(500_000);
    const nodes = (list: { key: string; amount: number }[] | undefined) =>
      list?.map(({ key, amount }) => ({ key, amount }));
    // Club money and bar money flow in separate Sankeys; neither carries the other's income.
    expect(nodes(input.monthGameClubSankey?.sources)).toEqual([{ key: 'computers', amount: 2_000_000 }]);
    expect(nodes(input.monthGameClubSankey?.targets)).toEqual([{ key: '__game_club_left', amount: 2_000_000 }]);
    expect(input.monthGameClubSankey?.income).toBe(2_000_000);
    expect(nodes(input.monthBarSankey?.sources)).toEqual([{ key: 'bar', amount: 1_000_000 }]);
    expect(nodes(input.monthBarSankey?.targets)).toEqual([
      { key: '__bar_cost', amount: 400_000 },
      { key: 'other', amount: 100_000 },
      { key: '__bar_left', amount: 500_000 },
    ]);
    expect(input.monthBarSankey?.income).toBe(1_000_000);
    expect(input.monthDailyGameClubIncome).toHaveLength(28);
    expect(input.monthDailyGameClubIncome?.[0]).toEqual({ date: '2026-08-01', amount: 0 });
    expect(input.monthDailyGameClubIncome?.[27]).toEqual({ date: '2026-08-28', amount: 2_000_000 });
  });

  it('adds recorded debts to the day they were given in the month income series', () => {
    const series = buildDailyGameClubIncomeSeries(
      [
        { date: '2026-08-01', cash_income: 100, terminal_income: 50, card_income: 25, playstation_income: 10 },
        { date: '2026-08-02', cash_income: 200, terminal_income: 0, card_income: 0 },
      ],
      [{ date: '2026-08-02', amount: 40, remaining_amount: 40, status: 'active' }],
      { from: '2026-08-01', to: '2026-08-03' },
    );

    expect(series).toEqual([
      { date: '2026-08-01', amount: 185 },
      { date: '2026-08-02', amount: 240 },
      { date: '2026-08-03', amount: 0 },
    ]);
  });

  it('lists low-stock products in the text report and counts them in the caption', () => {
    const baseRows = {
      clubName: 'Main Game Club',
      businessDate: '2026-09-29',
      businessDateLabel: '29 сентября 2026',
      cashRows: [],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [],
      debtRows: [],
    };
    const product = { tracks_inventory: true, is_active: true, is_deleted: false };
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      lowStockProductRows: [
        { ...product, name: 'Cola', current_stock: 3, low_stock_threshold: null },
        { ...product, name: 'Red Bull', current_stock: 0, low_stock_threshold: 6 },
        { ...product, name: 'Water', current_stock: 40, low_stock_threshold: 10 },
      ],
    });

    expect(formatRussianDailyFinanceReport(input).split('\n').slice(-3)).toEqual([
      '⚠️ Заканчивается на складе (2):',
      '  • Red Bull: нет в наличии',
      '  • Cola: 3 шт. (порог 5)',
    ]);
    // The image lists them; the caption does not count them.
    expect(formatRussianDailyFinanceReportCaption(input)).not.toContain('Заканчивается');

    const healthy = buildDailyFinanceReportInput(baseRows);
    expect(healthy.lowStockProducts).toBeUndefined();
    expect(formatRussianDailyFinanceReport(healthy)).not.toContain('Заканчивается');
    expect(formatRussianDailyFinanceReportCaption(healthy)).not.toContain('Заканчивается');
  });
});

describe('previousClubBusinessDateIso', () => {
  it('uses the day before the club\'s current Tashkent business date', () => {
    // 01:00 UTC is 06:00 in Tashkent.
    expect(previousClubBusinessDateIso(new Date('2026-07-05T01:00:00.000Z'), 0)).toBe('2026-07-04');
    expect(previousClubBusinessDateIso(new Date('2026-07-01T01:00:00.000Z'), 0)).toBe('2026-06-30');
  });

  it('never reports a business day that is still open', () => {
    // 06:00 in Tashkent: a club opening at 08:00 is still in its 4 July day.
    expect(previousClubBusinessDateIso(new Date('2026-07-05T01:00:00.000Z'), 8)).toBe('2026-07-03');
    // 08:00 in Tashkent: the 4 July day has just closed.
    expect(previousClubBusinessDateIso(new Date('2026-07-05T03:00:00.000Z'), 8)).toBe('2026-07-04');
  });
});

describe('isIsoDate', () => {
  it('accepts only real calendar dates', () => {
    expect(isIsoDate('2026-02-28')).toBe(true);
    expect(isIsoDate('2028-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(isIsoDate('2026-02-31')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-1-01')).toBe(false);
  });
});

describe('monthStartIso', () => {
  it('returns the first date of the same month', () => {
    expect(monthStartIso('2026-07-04')).toBe('2026-07-01');
  });

  it('builds a previous comparable month-to-date range', () => {
    expect(previousComparableMonthRangeIso('2026-08-28')).toEqual({
      from: '2026-07-01',
      to: '2026-07-28',
    });
    expect(previousComparableMonthRangeIso('2026-03-31')).toEqual({
      from: '2026-02-01',
      to: '2026-02-28',
    });
  });
});


it('keeps dated report inventory unchanged after product archival and ignores future closings', () => {
  const rows = {
    clubName: 'Test', businessDate: '2026-09-02', businessDateLabel: '2 September',
    cashRows: [], stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [],
    inventoryRows: [
      { product_id: 'tracked', date: '2026-09-01', closing_stock: 10, cost_price: 8, products: { tracks_inventory: true } },
      { product_id: 'tracked', date: '2026-09-02', closing_stock: 7, cost_price: 6, products: { tracks_inventory: true } },
      { product_id: 'tracked', date: '2026-09-03', closing_stock: 99, cost_price: 99, products: { tracks_inventory: true } },
      { product_id: 'made-to-order', date: '2026-09-02', closing_stock: 10, cost_price: 10, products: { tracks_inventory: false } },
    ],
  };
  const before = buildDailyFinanceReportInput({ ...rows, productRows: [{ current_stock: 7, cost_price: 6 }] });
  const after = buildDailyFinanceReportInput({ ...rows, productRows: [] });
  expect(before.inventoryValue).toBe(42);
  expect(after).toEqual(before);
  expect(buildDailyFinanceReportInput({ ...rows, inventoryRows: [], productRows: [{ current_stock: 7, cost_price: 6 }] }).inventoryValue).toBe(0);
});

it('values the warehouse from each product\'s latest count when the report day was not counted', () => {
  const input = buildDailyFinanceReportInput({
    clubName: 'Test', businessDate: '2026-09-03', businessDateLabel: '3 September',
    cashRows: [], stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [],
    inventoryRows: [
      { product_id: 'cola', date: '2026-09-01', closing_stock: 10, cost_price: 8, products: { tracks_inventory: true } },
      { product_id: 'cola', date: '2026-09-02', closing_stock: 7, cost_price: 6, products: { tracks_inventory: true } },
      { product_id: 'water', date: '2026-08-20', closing_stock: 5, cost_price: 2, products: { tracks_inventory: true } },
    ],
    previousMonthInventoryRows: [
      { product_id: 'cola', date: '2026-08-03', closing_stock: 26, cost_price: 2, products: { tracks_inventory: true } },
    ],
  });

  expect(input.inventoryValue).toBe(52);
  expect(input.inventoryValueChange).toBe(0);
});

describe('the stock value basis of the report date (D3)', () => {
  // Counted on 2 September: 7 x 6 = 42; the catalog today: 20 x 6 = 120.
  const report = (businessDate: string, extra: { currentBusinessDate?: string | null; liveStockProducts?: { current_stock: number; cost_price: number }[] }) => buildDailyFinanceReportInput({
    clubName: 'Test', businessDate, businessDateLabel: businessDate,
    cashRows: [], stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [],
    inventoryRows: [
      { product_id: 'cola', date: '2026-09-02', closing_stock: 7, cost_price: 6, products: { tracks_inventory: true } },
    ],
    ...extra,
  });
  const liveStockProducts = [{ current_stock: 20, cost_price: 6 }];

  it('values the primary date (the last closed day) on the live catalog', () => {
    expect(report('2026-09-09', { currentBusinessDate: '2026-09-10', liveStockProducts }).inventoryValue).toBe(120);
  });

  it('values a catch-up or resent earlier day of the running month on its saved counts', () => {
    expect(report('2026-09-08', { currentBusinessDate: '2026-09-10', liveStockProducts }).inventoryValue).toBe(42);
    expect(report('2026-09-03', { currentBusinessDate: '2026-09-10', liveStockProducts }).inventoryValue).toBe(42);
  });

  it('stays on the saved counts when the live catalog could not be read', () => {
    expect(report('2026-09-09', { currentBusinessDate: '2026-09-10', liveStockProducts: undefined }).inventoryValue).toBe(42);
  });
});

describe('calculateOutstandingDebtsAsOf', () => {
  const debts = [
    { id: 'old', date: '2026-09-01', amount: 100, remaining_amount: 0, status: 'paid' },
    { id: 'partial', date: '2026-09-02', amount: 50, remaining_amount: 20, status: 'partial' },
    { id: 'future', date: '2026-09-05', amount: 70, remaining_amount: 70, status: 'unpaid' },
  ];

  it('matches the live balance when nothing was recorded after the report date', () => {
    expect(calculateOutstandingDebtsAsOf(debts, [], '2026-09-10')).toBe(90);
  });

  it('rewinds later payments and ignores later debts for a past report date', () => {
    expect(calculateOutstandingDebtsAsOf(debts, [
      { debt_id: 'old', date: '2026-09-04', amount: 60 },
      { debt_id: 'partial', date: '2026-09-04', amount: 30 },
      { debt_id: 'future', date: '2026-09-06', amount: 0 },
    ], '2026-09-03')).toBe(110);
  });
});

describe('promo giveaways in the daily report', () => {
  const baseRows = {
    clubName: 'Pixel',
    businessDate: '2026-09-29',
    businessDateLabel: '29 сентября 2026',
    cashRows: [],
    stockRows: [],
    stockPurchaseRows: [],
    expenseRows: [],
    debtRows: [],
  };

  it('lists given-away units with their promotion and cost, largest first', () => {
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      giveawayRows: [
        { product_id: 'a', giveaway_quantity: '2', giveaway_cost: '12000', products: { name: 'Fanta' }, promotions: null },
        { product_id: 'b', giveaway_quantity: 20, giveaway_cost: 60000, products: [{ name: 'Coca-Cola' }], promotions: [{ name: 'Cola for 50k' }] },
        { product_id: 'c', giveaway_quantity: 0, giveaway_cost: 0, products: { name: 'Water' }, promotions: null },
      ],
    });
    expect(input.promoGiveaways).toEqual([
      { productName: 'Coca-Cola', promotionName: 'Cola for 50k', quantity: 20, cost: 60000 },
      { productName: 'Fanta', promotionName: null, quantity: 2, cost: 12000 },
    ]);
    const text = formatRussianDailyFinanceReport(input);
    expect(text).toContain('🎁 Бонусы по акциям: 22 шт., себестоимость 72 000 UZS');
    expect(text).toContain('  • Coca-Cola: 20 шт. — Cola for 50k');
    expect(text).toContain('  • Fanta: 2 шт.');
    expect(formatRussianDailyFinanceReportCaption(input)).toContain('🎁 Бонусы по акциям: 22 шт.');

    const none = buildDailyFinanceReportInput({ ...baseRows, giveawayRows: [] });
    expect(none.promoGiveaways).toEqual([]);
    expect(formatRussianDailyFinanceReport(none)).not.toContain('Бонусы');
    expect(buildDailyFinanceReportInput(baseRows).promoGiveaways).toBeUndefined();
  });
});

describe('bar write-offs in the daily report', () => {
  const baseRows = {
    clubName: 'Pixel',
    businessDate: '2026-11-13',
    businessDateLabel: '13 ноября 2026',
    cashRows: [],
    stockRows: [],
    stockPurchaseRows: [],
    expenseRows: [],
    debtRows: [],
  };

  it('lists shortage and expired write-offs with their loss, largest first, and skips free-text adjustments', () => {
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      writeOffRows: [
        { product_id: 'a', adjustment_quantity: '-2', adjustment_reason: 'shortage', cost_price: '5874.35', products: { name: 'Coca cola 0,5' } },
        { product_id: 'b', adjustment_quantity: -3, adjustment_reason: 'expired: sour', cost_price: 7333, products: [{ name: 'Saber' }] },
        { product_id: 'c', adjustment_quantity: -1, adjustment_reason: 'broken bottle', cost_price: 2000, products: { name: 'Water' } },
      ],
    });
    expect(input.stockWriteOffs).toEqual([
      { productName: 'Saber', kind: 'expired', note: 'sour', quantity: 3, cost: 21999 },
      { productName: 'Coca cola 0,5', kind: 'shortage', note: '', quantity: 2, cost: 11748.7 },
    ]);
    const text = formatRussianDailyFinanceReport(input);
    expect(text).toContain('🗑 Списания бара: 5 шт., убыток 33 748 UZS');
    expect(text).toContain('  • Saber — просрочка (sour): 3 шт., 21 999 UZS');
    expect(text).toContain('  • Coca cola 0,5 — недостача: 2 шт., 11 749 UZS');
    expect(text).not.toContain('Water');
    expect(formatRussianDailyFinanceReportCaption(input)).toContain('🗑 Списания бара: 33 748 UZS');

    const none = buildDailyFinanceReportInput({ ...baseRows, writeOffRows: [] });
    expect(formatRussianDailyFinanceReport(none)).not.toContain('Списания');
    expect(buildDailyFinanceReportInput(baseRows).stockWriteOffs).toBeUndefined();
  });
});

describe('worth checking in the daily report', () => {
  const baseRows = {
    clubName: 'Pixel',
    businessDate: '2026-11-20',
    businessDateLabel: '20 ноября 2026',
    cashRows: [],
    stockRows: [],
    stockPurchaseRows: [],
    expenseRows: [],
    debtRows: [],
  };
  const day = { from: '2026-11-20', to: '2026-11-20' };
  const duplicate = (count: number, date = '2026-11-20'): MoneyCheck => ({
    kind: 'duplicate_expense', severity: 'danger', side: 'game_club', date, range: { from: date, to: date },
    category: 'supplies', amount: 150_000, count, recordIds: Array.from({ length: count }, (_, index) => `e${index}`),
  });
  const lowDay = (side: 'game_club' | 'bar', severity: 'warning' | 'danger', amount: number): MoneyCheck => ({
    kind: 'low_income_day', severity, side, date: '2026-11-20', range: day, amount, usual: 1_000_000,
  });
  const spike: MoneyCheck = {
    kind: 'category_spike', severity: 'danger', side: 'game_club', date: null, range: { from: '2026-11-01', to: '2026-11-20' },
    category: 'repair', amount: 900_000, usual: 200_000,
  };
  const shortage: MoneyCheck = {
    kind: 'repeated_shortage', severity: 'warning', side: 'bar', date: null, range: { from: '2026-11-01', to: '2026-11-20' },
    category: 'shortage', amount: 90_000, count: 4,
  };

  it('keeps only the report date\'s duplicates and low days, danger first, at most three', () => {
    const checks = reportDayMoneyChecks([
      lowDay('game_club', 'warning', 550_000),
      spike,
      shortage,
      duplicate(2, '2026-11-19'),
      lowDay('bar', 'danger', 100_000),
      duplicate(2),
      { ...duplicate(3), category: 'cleaning', amount: 40_000, recordIds: ['x', 'y', 'z'] },
    ], '2026-11-20');
    expect(REPORT_MONEY_CHECK_MAX).toBe(3);
    expect(checks.map((check) => [check.kind, check.side, check.amount])).toEqual([
      ['duplicate_expense', 'game_club', 150_000],
      ['low_income_day', 'bar', 100_000],
      ['duplicate_expense', 'game_club', 40_000],
    ]);
  });

  it('adds a "Стоит проверить" block and caption line only when something was found', () => {
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      moneyChecks: [duplicate(2), lowDay('game_club', 'warning', 550_000), spike],
    });
    const text = formatRussianDailyFinanceReport(input);
    expect(text).toContain([
      '🔎 Стоит проверить:',
      '  • 🔴 Повтор расхода: Расходные материалы и хозтовары: 150 000 UZS (2 одинаковые записи из денег клуба)',
      '  • 🟡 Низкий доход клуба: 550 000 UZS (обычно 1 000 000 UZS в этот день недели)',
    ].join('\n'));
    expect(text).not.toContain('Ремонт');
    expect(formatRussianDailyFinanceReportCaption(input)).toContain('🔎 Стоит проверить: 2');

    const bar = buildDailyFinanceReportInput({ ...baseRows, moneyChecks: [lowDay('bar', 'danger', 100_000), { ...duplicate(5), side: 'bar' }] });
    expect(formatRussianDailyFinanceReport(bar)).toContain('🔴 Низкие продажи бара: 100 000 UZS');
    expect(formatRussianDailyFinanceReport(bar)).toContain('(5 одинаковых записей из денег бара)');

    for (const rows of [{ ...baseRows, moneyChecks: [] }, { ...baseRows, moneyChecks: [spike, shortage] }, baseRows]) {
      const none = buildDailyFinanceReportInput(rows);
      expect(formatRussianDailyFinanceReport(none)).not.toContain('Стоит проверить');
      expect(formatRussianDailyFinanceReportCaption(none)).not.toContain('Стоит проверить');
    }
    expect(buildDailyFinanceReportInput(baseRows).moneyChecks).toBeUndefined();
  });

  it('falls back to the category key for a category without a Russian label', () => {
    expect(reportMoneyCheckText({ ...duplicate(2), category: 'custom_thing' }).title).toBe('Повтор расхода: custom_thing');
  });
});

describe('internet payment reminder', () => {
  it('fires on the day before the payment day', () => {
    expect(internetPaymentDueDate('2026-10-19', 20)).toBe('2026-10-20');
    expect(internetPaymentDueDate('2026-10-18', 20)).toBeNull();
    expect(internetPaymentDueDate('2026-10-20', 20)).toBeNull();
    expect(internetPaymentDueDate('2026-10-31', 1)).toBe('2026-11-01');
    expect(internetPaymentDueDate('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('moves a day past the end of a short month to its last day', () => {
    expect(internetPaymentDueDate('2026-02-27', 31)).toBe('2026-02-28');
    expect(internetPaymentDueDate('2028-02-28', 30)).toBe('2028-02-29');
    expect(internetPaymentDueDate('2026-09-29', 31)).toBe('2026-09-30');
    expect(internetPaymentDueDate('2026-10-30', 31)).toBe('2026-10-31');
    expect(internetPaymentDueDate('2026-10-29', 30)).toBe('2026-10-30');
  });

  it('is off without a valid payment day', () => {
    expect(internetPaymentDueDate('2026-10-19', null)).toBeNull();
    expect(internetPaymentDueDate('2026-10-19', undefined)).toBeNull();
    expect(internetPaymentDueDate('2026-10-19', 0)).toBeNull();
    expect(internetPaymentDueDate('2026-10-19', 32)).toBeNull();
  });

  it('adds the reminder to the text report and caption on the send date before the payment day', () => {
    const baseRows = {
      clubName: 'Main Game Club',
      businessDate: '2026-10-18',
      businessDateLabel: '18 октября 2026',
      cashRows: [],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [],
      debtRows: [],
      internetPaymentDay: 20,
    };
    const input = buildDailyFinanceReportInput({ ...baseRows, sendDate: '2026-10-19' });

    expect(input.internetPaymentDueDate).toBe('2026-10-20');
    expect(formatRussianDailyFinanceReport(input).split('\n').at(-1)).toMatch(/^🌐 Завтра оплата интернета \(20 .+ 2026\)$/);
    const captionLines = formatRussianDailyFinanceReportCaption(input).split('\n');
    expect(captionLines[0]).toBe('📈 Инвестировано за месяц: 0 UZS');
    expect(captionLines[1]).toMatch(/^🌐 Завтра оплата интернета/);

    const otherDay = buildDailyFinanceReportInput({ ...baseRows, sendDate: '2026-10-18' });
    expect(otherDay.internetPaymentDueDate).toBeNull();
    expect(formatRussianDailyFinanceReport(otherDay)).not.toContain('интернет');
    expect(formatRussianDailyFinanceReportCaption(otherDay)).not.toContain('интернет');
  });
});

describe('PlayStation in the daily report', () => {
  it('lists PlayStation money per calendar day and its running daily average', () => {
    const series = buildDailyPlaystationIncomeSeries([
      { date: '2026-11-01', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 30_000 },
      { date: '2026-11-03', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: 60_000 },
      { date: '2026-11-03', cash_income: 0, terminal_income: 0, card_income: 0, playstation_income: null as never },
    ], { from: '2026-11-01', to: '2026-11-03' });
    expect(series).toEqual([
      { date: '2026-11-01', amount: 30_000 },
      { date: '2026-11-02', amount: 0 },
      { date: '2026-11-03', amount: 60_000 },
    ]);
    expect(runningDailyAverage(series).map((point) => point.amount)).toEqual([30_000, 15_000, 30_000]);
  });

  it('writes the month and its daily average, with the change only when last month had sales', () => {
    const base = {
      clubName: 'Club', businessDateLabel: '3 ноября 2026', gameClubIncome: 0, computerIncome: 0, debtIncome: 0, playstationIncome: 0,
      barSales: 0, barCost: 0, gameClubProfit: 0, barProfit: 0, stockPurchases: 0, gameClubExpenses: 0, barExpenses: 0,
      gameClubExpenseCategories: [], barExpenseCategories: [], monthToDateRevenue: 0, gameClubMoneyLeft: 0,
      averageDailyGameClubIncome: 0, barMoneyLeft: 0, inventoryValue: 0, activeDebts: 0,
    };
    const text = formatRussianDailyFinanceReport({ ...base, monthPlaystationIncome: 90_000, averageDailyPlaystationIncome: 30_000, averageDailyPlaystationIncomeChange: 25 });
    expect(text).toContain('🕹 PlayStation за месяц: 90 000 UZS');
    expect(text).toContain('🕹 Средние продажи PlayStation в день: 30 000 UZS (+25% к прошлому месяцу)');
    const noChange = formatRussianDailyFinanceReport({ ...base, monthPlaystationIncome: 90_000, averageDailyPlaystationIncome: 30_000, averageDailyPlaystationIncomeChange: null });
    expect(noChange).toContain('🕹 Средние продажи PlayStation в день: 30 000 UZS\n');
    expect(formatRussianDailyFinanceReport(base)).not.toContain('PlayStation за месяц');
    // The bar's average per day sits with its other month figures, like the club's and PlayStation's.
    expect(formatRussianDailyFinanceReport({ ...base, averageDailyBarSales: 625_824, averageDailyBarSalesChange: 8 }))
      .toContain('🍫 Средние продажи бара в день: 625 824 UZS (+8% к прошлому месяцу)');
  });
});

describe('stock corrections in the daily report', () => {
  const rows = [
    { product_id: 'a', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 5000, products: { name: 'Cola' } },
    { product_id: 'b', adjustment_quantity: 3, adjustment_reason: 'correction: нашли', cost_price: 4000, products: { name: 'Snickers' } },
    { product_id: 'c', adjustment_quantity: 1, adjustment_reason: 'found', cost_price: 4000, products: { name: 'Mars' } },
  ];

  it('keeps corrections apart from write-offs and ignores free-text adjustments', () => {
    expect(summarizeStockWriteOffsForReport(rows)).toEqual([
      { productName: 'Cola', kind: 'shortage', note: '', quantity: 2, cost: 10000 },
    ]);
    expect(summarizeStockCorrectionsForReport(rows)).toEqual([
      { productName: 'Snickers', note: 'нашли', quantity: 3, value: 12000 },
    ]);
  });

  it('captions the write-offs image with the loss and the units corrected', () => {
    const input = {
      businessDateLabel: '18 ноября 2026',
      stockWriteOffs: summarizeStockWriteOffsForReport(rows),
      stockCorrections: summarizeStockCorrectionsForReport(rows),
    } as Parameters<typeof formatRussianStockAdjustmentsCaption>[0];
    expect(hasStockAdjustments(input)).toBe(true);
    expect(hasStockAdjustments({ stockWriteOffs: [], stockCorrections: [] })).toBe(false);
    expect(formatRussianStockAdjustmentsCaption(input).split('\n')).toEqual([
      '🗑 Списания и корректировки бара',
      'Рабочий день: 18 ноября 2026',
      'Списано: 2 шт., убыток 10 000 UZS',
      'Корректировки: +3 шт. (больше ожидаемого)',
    ]);
  });

  it('adds one line for the day\'s shortages charged to employees, and none when nothing was charged (215)', () => {
    const base = {
      businessDate: '2026-11-18', businessDateLabel: '18 ноября 2026', clubName: 'Club',
      cashRows: [], stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [], writeOffRows: rows,
    };
    // No stock rows, so no charge credit: the line says nothing about bar cost (228).
    const line = '👤 На сотрудников: 1 250 000 UZS (Бобур, Иззат)';
    const charged = buildDailyFinanceReportInput({ ...base, shortageCharges: { amount: 1_250_000, names: ['Бобур', 'Иззат'] } } as never);
    expect(formatRussianStockAdjustmentsCaption(charged).split('\n')).toEqual([
      '🗑 Списания и корректировки бара',
      'Рабочий день: 18 ноября 2026',
      'Списано: 2 шт., убыток 10 000 UZS',
      line,
      'Корректировки: +3 шт. (больше ожидаемого)',
    ]);
    const caption = formatRussianDailyFinanceReportCaption(charged).split('\n');
    expect(caption[caption.indexOf('🗑 Списания бара: 10 000 UZS') + 1]).toBe(line);
    expect(formatRussianDailyFinanceReport(charged)).toContain(`  • Cola — недостача: 2 шт., 10 000 UZS\n${line}\n`);

    for (const shortageCharges of [undefined, null, { amount: 0, names: [] }]) {
      const input = buildDailyFinanceReportInput({ ...base, shortageCharges } as never);
      expect(input.stockShortageCharges).toBeUndefined();
      for (const text of [formatRussianStockAdjustmentsCaption(input), formatRussianDailyFinanceReportCaption(input), formatRussianDailyFinanceReport(input)]) {
        expect(text).not.toContain('На сотрудников');
      }
    }
    // The line belongs to the write-offs: with none listed it is not printed.
    const noWriteOffs = buildDailyFinanceReportInput({ ...base, writeOffRows: undefined, shortageCharges: { amount: 5_000, names: ['Бобур'] } } as never);
    expect(formatRussianDailyFinanceReportCaption(noWriteOffs)).not.toContain('На сотрудников');
  });
});

describe('shortages charged to staff and repaid from salary (228)', () => {
  const stockRow = (date: string, chargeCredit: number) => ({
    product_id: 'cola', date, bar_income: 100_000, bar_cost: 60_000 - chargeCredit, bar_profit: 40_000 + chargeCredit,
    sold_quantity: 10, closing_stock: 5, cost_price: 6_000, charge_credit: chargeCredit,
  });
  const base = {
    businessDate: '2026-11-18', businessDateLabel: '18 ноября 2026', clubName: 'Club',
    cashRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [],
  };

  it('prints what charges took off bar cost under the day\'s cost and under the month\'s bar profit', () => {
    const input = buildDailyFinanceReportInput({
      ...base,
      stockRows: [stockRow('2026-11-18', 12_000)],
      monthStockRows: [stockRow('2026-11-05', 30_000), stockRow('2026-11-18', 12_000)],
    } as never);
    expect(input.barCost).toBe(48_000);
    expect(input.barChargedToStaff).toBe(12_000);
    expect(input.monthBarChargedToStaff).toBe(42_000);
    const message = formatRussianDailyFinanceReport(input);
    expect(message).toContain('📉 Себестоимость бара: 48 000 UZS\n👤 Возмещено сотрудниками: −12 000 UZS\n💸 Расходы из денег бара');
    // Under the profit the credit raised it, so it is written with a plus.
    expect(message).toContain('🍫 Прибыль бара за месяц: 122 000 UZS\n👤 Возмещено сотрудниками: +42 000 UZS (снижена себестоимость)\n');

    // Nothing charged: no line, day or month.
    const plain = formatRussianDailyFinanceReport(buildDailyFinanceReportInput({
      ...base, stockRows: [stockRow('2026-11-18', 0)], monthStockRows: [stockRow('2026-11-18', 0)],
    } as never));
    expect(plain).not.toContain('Возмещено сотрудниками');
  });

  it('says what of the charged money came off bar cost: all of it, part of it, or nothing', () => {
    const writeOffRows = [{ product_id: 'cola', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 6_000, products: { name: 'Cola' } }];
    const input = (chargeCredit: number, amount: number) => buildDailyFinanceReportInput({
      ...base, stockRows: [stockRow('2026-11-18', chargeCredit)], writeOffRows,
      shortageCharges: { amount, names: ['Бобур'] },
    } as never);
    // Charged at cost: the whole charge came off.
    const whole = input(12_000, 12_000);
    const wholeLine = '👤 На сотрудников: 12 000 UZS (Бобур), вычтено из себестоимости';
    expect(formatRussianDailyFinanceReport(whole)).toContain(wholeLine);
    expect(formatRussianDailyFinanceReportCaption(whole)).toContain(wholeLine);
    expect(formatRussianStockAdjustmentsCaption(whole)).toContain(wholeLine);
    // Charged at sale price: only the write-off cost came off.
    const part = input(12_000, 20_000);
    const partLine = '👤 На сотрудников: 20 000 UZS (Бобур), из себестоимости вычтено 12 000 UZS';
    expect(formatRussianDailyFinanceReport(part)).toContain(partLine);
    expect(formatRussianDailyFinanceReportCaption(part)).toContain(partLine);
    expect(formatRussianStockAdjustmentsCaption(part)).toContain(partLine);
    // Nothing came off (a database before 228): no note.
    expect(formatRussianDailyFinanceReport(input(0, 20_000))).toMatch(/^👤 На сотрудников: 20 000 UZS \(Бобур\)$/m);
  });

  it('prints the month\'s shortages kept back from salary under the salaries, both sides, with no cash', () => {
    const input = buildDailyFinanceReportInput({
      ...base,
      stockRows: [],
      salaryMonth: { paid: 900_000, loans: 200_000 },
      shortageSalaryRows: [
        { date: '2026-10-30', amount: 99_000, payment_source: 'game_club' },
        { date: '2026-11-03', amount: 50_000, payment_source: 'game_club' },
        { date: '2026-11-18', amount: 25_000, payment_source: 'bar' },
      ],
    } as never);
    expect(input.monthMoney?.salaryRepaidShortages).toBe(75_000);
    expect(formatRussianDailyFinanceReport(input)).toContain([
      '👥 Зарплаты за месяц: 900 000 UZS',
      '↩️ Удержано из зарплаты за недостачи: 75 000 UZS (без наличных)',
      '🤝 Займы сотрудникам: 200 000 UZS',
    ].join('\n'));
    // The month's money is unchanged by it: it is a profit line, not cash.
    const none = buildDailyFinanceReportInput({ ...base, stockRows: [], salaryMonth: { paid: 900_000, loans: 0 } } as never);
    expect(none.monthMoney?.byMethod).toEqual(input.monthMoney?.byMethod);
    expect(none.monthMoney?.salaryRepaidShortages).toBe(0);
    expect(formatRussianDailyFinanceReport(none)).not.toContain('Удержано из зарплаты');
  });
});

describe('nextDailyReportBusinessDateIso', () => {
  it('judges a 07:50 Tashkent run at the 08:00 report for a club whose day starts at 08:00', () => {
    // 02:50 UTC = 07:50 Tashkent: the business day is still the 21st, but the
    // 08:00 report will carry the 21st.
    expect(nextDailyReportBusinessDateIso(new Date('2026-11-22T02:50:00.000Z'), 8)).toBe('2026-11-21');
    expect(previousClubBusinessDateIso(new Date('2026-11-22T02:50:00.000Z'), 8)).toBe('2026-11-20');
  });

  it('matches the last closed day once the report time has passed', () => {
    expect(nextDailyReportBusinessDateIso(new Date('2026-11-22T09:00:00.000Z'), 8)).toBe('2026-11-21');
    expect(nextDailyReportBusinessDateIso(new Date('2026-11-22T02:50:00.000Z'), 6)).toBe('2026-11-21');
  });
});

describe('summarizeMonthMoney', () => {
  const expense = (id: string, category: string, amount: number, extra: Record<string, unknown> = {}) => ({
    id, date: '2026-11-10', amount, category, comment: null, created_at: '2026-11-10T10:00:00Z', ...extra,
  });

  it('splits club money by method and totals investments, reserve, withdrawals, salaries and loans', () => {
    const result = summarizeMonthMoney({
      month: '2026-11',
      cashRows: [{ date: '2026-11-10', cash_income: 1_000_000, terminal_income: 3_000_000, card_income: 0, playstation_income: 200_000 }],
      expenseRows: [
        expense('a', 'investments', 500_000, { payment_method: 'cash' }),
        expense('b', 'investments', 100_000, { payment_source: 'bar' }),
        expense('c', 'salary', 400_000, { payment_method: 'terminal' }),
      ],
      debtPaymentRows: [{ date: '2026-11-11', amount: 50_000, payment_method: 'cash' }],
      exchangeRows: [{ id: 'x', date: '2026-11-12', from_method: 'terminal', to_method: 'cash', from_amount: 300_000, to_amount: 300_000 } as never],
      reserveMoves: [
        { date: '2026-11-12', source: 'game_club', method: 'terminal', amount: 1_000_000 },
        { date: '2026-11-15', source: 'game_club', method: 'terminal', amount: -200_000 },
      ],
      withdrawalRows: [
        { period_month: '2026-11-01', source: 'game_club', amount: 700_000 },
        { period_month: '2026-11-01', source: 'bar', amount: '50000' },
        { period_month: '2026-10-01', source: 'game_club', amount: 999_999 },
      ],
      // The Salaries page's paid and loans (D1), not the 400 000 salary expense above.
      salaryMonth: { paid: 350_000.004, loans: 120_000 },
    });

    expect(result.byMethod).toEqual({ cash: 850_000, terminal: 1_500_000, card: 0, playstation: 200_000 });
    expect(result.invested).toEqual({ gameClub: 500_000, bar: 100_000 });
    expect(result.reserve).toEqual({ deposited: 1_000_000, returned: 200_000, net: 800_000 });
    expect(result.withdrawn).toEqual({ gameClub: 700_000, bar: 50_000 });
    expect(result.salaries).toBe(350_000);
    expect(result.loans).toBe(120_000);
  });

  it('leaves withdrawals and salaries out when they could not be read', () => {
    const result = summarizeMonthMoney({ month: '2026-11', cashRows: [], expenseRows: [], debtPaymentRows: [] });
    expect(result.withdrawn).toBeUndefined();
    expect(result.salaries).toBeUndefined();
    expect(result.loans).toBeUndefined();
    expect(result.reserve.net).toBe(0);
  });

  it('keeps what the owner took from the reserve out of the month withdrawals and gives it its own line (218, TG-R58)', () => {
    const result = summarizeMonthMoney({
      month: '2026-11', cashRows: [], expenseRows: [], debtPaymentRows: [],
      withdrawalRows: [
        { period_month: '2026-11-01', source: 'game_club', amount: 700_000 },
        { period_month: '2026-11-01', source: 'reserve', amount: '1200000' },
        { period_month: '2026-10-01', source: 'reserve', amount: 5 },
      ],
    });
    expect(result.withdrawn).toEqual({ gameClub: 700_000, bar: 0 });
    expect(result.fromReserve).toBe(1_200_000);

    const empty = {
      clubName: 'Main Game Club', businessDateLabel: '20 ноября 2026', gameClubIncome: 0, computerIncome: 0, debtIncome: 0,
      playstationIncome: 0, barSales: 0, barCost: 0, gameClubProfit: 0, barProfit: 0, stockPurchases: 0, gameClubExpenses: 0,
      barExpenses: 0, gameClubExpenseCategories: [], barExpenseCategories: [], monthToDateRevenue: 0, gameClubMoneyLeft: 0,
      averageDailyGameClubIncome: 0, barMoneyLeft: 0, inventoryValue: 0, activeDebts: 0,
    };
    const message = formatRussianDailyFinanceReport({ ...empty, monthMoney: result });
    expect(message).toContain('👤 Выведено владельцами: 700 000 UZS\n🏦 Из резерва владельцем: 1 200 000 UZS');
    expect(formatRussianDailyFinanceReport({ ...empty, monthMoney: { ...result, fromReserve: 0 } })).not.toContain('Из резерва владельцем');
  });

  it("prints the Salaries page's paid as the month's salaries and the loans on their own line under it (D1)", () => {
    const empty = {
      clubName: 'Main Game Club', businessDateLabel: '20 ноября 2026', gameClubIncome: 0, computerIncome: 0, debtIncome: 0,
      playstationIncome: 0, barSales: 0, barCost: 0, gameClubProfit: 0, barProfit: 0, stockPurchases: 0, gameClubExpenses: 0,
      barExpenses: 0, gameClubExpenseCategories: [], barExpenseCategories: [], monthToDateRevenue: 0, gameClubMoneyLeft: 0,
      averageDailyGameClubIncome: 0, barMoneyLeft: 0, inventoryValue: 0, activeDebts: 0,
    };
    const month = (salaryMonth?: { paid: number; loans: number }) => summarizeMonthMoney({
      month: '2026-11', cashRows: [], expenseRows: [], debtPaymentRows: [], salaryMonth,
    });
    const lent = formatRussianDailyFinanceReport({ ...empty, monthMoney: month({ paid: 900_000, loans: 200_000 }) });
    expect(lent).toContain('👥 Зарплаты за месяц: 900 000 UZS\n🤝 Займы сотрудникам: 200 000 UZS');
    // No loan in the month: no loans line.
    const noLoan = formatRussianDailyFinanceReport({ ...empty, monthMoney: month({ paid: 900_000, loans: 0 }) });
    expect(noLoan).toContain('👥 Зарплаты за месяц: 900 000 UZS');
    expect(noLoan).not.toContain('Займы сотрудникам');
    // A salary ledger that could not be read: neither line, never a 0.
    const unread = formatRussianDailyFinanceReport({ ...empty, monthMoney: month() });
    expect(unread).not.toContain('Зарплаты за месяц');
    expect(unread).not.toContain('Займы сотрудникам');
  });
});

describe('payments of the day', () => {
  const flow = (moneyIn: number, moneyOut = 0) => ({ moneyIn, moneyOut, net: moneyIn - moneyOut });
  const zero = flow(0);

  it('shows enabled methods, any other method with money, and PlayStation only when it moved money', () => {
    expect(selectDayPaymentMethods(
      { cash: flow(500_000, 20_000), terminal: zero, card: flow(0, 10_000), playstation: zero },
      ['cash', 'terminal'],
    )).toEqual([
      { method: 'cash', moneyIn: 500_000, moneyOut: 20_000, net: 480_000 },
      { method: 'terminal', moneyIn: 0, moneyOut: 0, net: 0 },
      { method: 'card', moneyIn: 0, moneyOut: 10_000, net: -10_000 },
    ]);
    expect(selectDayPaymentMethods(
      { cash: flow(1), terminal: zero, card: zero, playstation: flow(300_000) },
      ['cash'],
    ).map((item) => item.method)).toEqual(['cash', 'playstation']);
  });

  it('is empty when no method moved money that day', () => {
    expect(selectDayPaymentMethods({ cash: zero, terminal: zero, card: zero, playstation: zero }, ['cash', 'terminal', 'card']))
      .toEqual([]);
  });

  it('builds the day section from the report day only and lists it in the text report', () => {
    const input = buildDailyFinanceReportInput({
      clubName: 'Pixel',
      businessDate: '2026-11-20',
      businessDateLabel: '20 ноября 2026',
      cashRows: [{ date: '2026-11-20', cash_income: 900_000, terminal_income: 400_000, card_income: 0, playstation_income: 0 }],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [
        { id: 'a', date: '2026-11-20', amount: 100_000, category: 'supplies', payment_method: 'cash', payment_source: 'game_club', comment: null, created_at: '' },
        { id: 'b', date: '2026-11-20', amount: 70_000, category: 'supplies', payment_method: 'cash', payment_source: 'bar', comment: null, created_at: '' },
      ],
      debtRows: [],
      // Month-to-date payments: only the report day's count.
      debtPaymentRows: [
        { date: '2026-11-03', amount: 999_000, payment_method: 'terminal' },
        { date: '2026-11-20', amount: 50_000, payment_method: 'cash' },
      ],
      enabledPaymentMethods: ['cash', 'terminal'],
    });

    expect(input.dayByMethod).toEqual([
      { method: 'cash', moneyIn: 950_000, moneyOut: 100_000, exchanged: 0, net: 850_000 },
      { method: 'terminal', moneyIn: 400_000, moneyOut: 0, exchanged: 0, net: 400_000 },
    ]);
    const lines = formatRussianDailyFinanceReport(input).split('\n');
    expect(lines).toContain('💳 Оплаты за день (клуб, без бара):');
    expect(lines).toContain('  • Наличные: 850 000 UZS (приход 950 000 UZS, расход 100 000 UZS)');
    expect(lines).toContain('  • Терминал: 400 000 UZS (приход 400 000 UZS, расход 0 UZS)');
    expect(lines.some((line) => line.includes('Карта:') && line.includes('приход'))).toBe(false);
    expect(formatRussianDailyFinanceReportCaption(input)).not.toContain('Оплаты за день');
  });

  it("counts the day's exchanges as Reports' day does and prints them on the method's line (D2)", () => {
    const input = buildDailyFinanceReportInput({
      clubName: 'Pixel',
      businessDate: '2026-11-10',
      businessDateLabel: '10 ноября 2026',
      cashRows: [{ date: '2026-11-10', cash_income: 800_000, terminal_income: 300_000, card_income: 0, playstation_income: 0 }],
      stockRows: [],
      stockPurchaseRows: [],
      expenseRows: [],
      debtRows: [],
      monthExchangeRows: [
        { id: 'usd', date: '2026-11-10', from_method: 'cash', to_method: 'usd', from_amount: 360_000, to_amount: 30, rate: 12_000 },
        // Another day of the month: not this day's money.
        { id: 'earlier', date: '2026-11-03', from_method: 'terminal', to_method: 'cash', from_amount: 50_000, to_amount: 50_000, rate: null },
      ],
      enabledPaymentMethods: ['cash', 'terminal'],
    });

    expect(input.dayByMethod).toEqual([
      { method: 'cash', moneyIn: 800_000, moneyOut: 0, exchanged: -360_000, net: 440_000 },
      { method: 'terminal', moneyIn: 300_000, moneyOut: 0, exchanged: 0, net: 300_000 },
    ]);
    const lines = formatRussianDailyFinanceReport(input).split('\n');
    expect(lines).toContain('  • Наличные: 440 000 UZS (приход 800 000 UZS, расход 0 UZS, обмен −360 000 UZS)');
    expect(lines).toContain('  • Терминал: 300 000 UZS (приход 300 000 UZS, расход 0 UZS)');
  });

  it('has the QR payments in every income, on their own line beside Terminal, and says when they are not counted (243)', () => {
    const report = (row: object) => buildDailyFinanceReportInput({
      clubName: 'Pixel', businessDate: '2026-12-27', businessDateLabel: '27 декабря 2026',
      cashRows: [{ date: '2026-12-27', cash_income: 100_000, terminal_income: 50_000, card_income: 0, playstation_income: 0, ...row }],
      stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [], enabledPaymentMethods: ['cash', 'terminal'],
    });
    const counted = report({ qr_income: 616_000, qr_kind: 'auto' });
    expect(counted).toMatchObject({ gameClubIncome: 766_000, computerIncome: 766_000, qrIncome: 616_000, monthToDateRevenue: 766_000 });
    const lines = formatRussianDailyFinanceReport(counted).split('\n');
    expect(lines).toContain('  • из них QR-оплаты: 616 000 UZS');
    const at = lines.indexOf('  • Терминал: 50 000 UZS (приход 50 000 UZS, расход 0 UZS)');
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe('  • QR-код: 616 000 UZS (приход 616 000 UZS, расход 0 UZS)');
    const uncounted = report({ qr_income: null, qr_kind: 'auto' });
    expect(uncounted).toMatchObject({ gameClubIncome: 150_000, qrUncounted: true });
    for (const text of [formatRussianDailyFinanceReport(uncounted), formatRussianDailyFinanceReportCaption(uncounted)]) expect(text).toContain('⚠️ QR-оплаты за день не посчитаны, доход без них.');
    // Typed by hand: the same figures.
    expect(report({ qr_income: 616_000, qr_kind: 'manual' })).toEqual(counted);
    const before = formatRussianDailyFinanceReport(report({}));
    expect(before).toBe(formatRussianDailyFinanceReport(report({ qr_income: null, qr_kind: null })));
    expect(before).not.toContain('QR');
  });

  it('says that the day\'s Terminal has no approved report, in the text, the caption and the methods, never a 0 (265)', () => {
    const report = (row: { terminal_kind?: 'report' | 'missing' | 'maintenance' | null }) => buildDailyFinanceReportInput({
      clubName: 'Pixel', businessDate: '2026-12-27', businessDateLabel: '27 декабря 2026',
      cashRows: [{ date: '2026-12-27', cash_income: 100_000, terminal_income: 0, card_income: 0, playstation_income: 0, ...row }],
      stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [], enabledPaymentMethods: ['cash', 'terminal'],
    });
    const missing = report({ terminal_kind: 'missing' });
    const text = formatRussianDailyFinanceReport(missing);
    const WARNING = '⚠️ Терминал: нет отчёта за день, доход без него. Отправьте фото с подписью /terminal 27.12.2026';
    for (const said of [text, formatRussianDailyFinanceReportCaption(missing)]) expect(said.split('\n')).toContain(WARNING);
    expect(text).toContain('  • Терминал: нет отчёта (расход 0 UZS)');
    // The month's money left below is an amount as before.
    expect(text.slice(0, text.indexOf('🗓'))).not.toContain('Терминал: 0');
    // It is listed also where the club does not use the method.
    expect(selectReportDayMethods({ cash: flow(5), terminal: zero, card: zero, playstation: zero }, ['cash'], undefined, true).map(({ method, missing: none }) => [method, none])).toEqual([['cash', undefined], ['terminal', true]]);
    // A report of 0 and a typed 0 read as before.
    const typed = formatRussianDailyFinanceReport(report({}));
    for (const terminal_kind of ['report', 'maintenance', null] as const) expect(formatRussianDailyFinanceReport(report({ terminal_kind }))).toBe(typed);
    expect(typed).toContain('  • Терминал: 0 UZS (приход 0 UZS, расход 0 UZS)');
    expect(typed).not.toContain('нет отчёта');
  });

  it('lists QR right after Terminal, which keeps what it paid and exchanged, on a day with a QR amount', () => {
    const lines = (terminal: Partial<ReturnType<typeof flow>> & { exchanged?: number }, enabled: ('cash' | 'terminal' | 'card')[], qr?: number) => selectReportDayMethods(
      { cash: flow(1_848_000, 480_000), terminal: { ...zero, ...terminal }, card: zero, playstation: zero }, enabled, qr,
    ).map(({ method, moneyIn, moneyOut, exchanged, net }) => [method, moneyIn, moneyOut, exchanged ?? 0, net]);
    const cash = ['cash', 1_848_000, 480_000, 0, 1_368_000];
    expect(lines(flow(898_500), ['cash', 'terminal', 'card'], 778_500)).toEqual([cash, ['terminal', 120_000, 0, 0, 120_000], ['qr', 778_500, 0, 0, 778_500], ['card', 0, 0, 0, 0]]);
    expect(lines({ moneyIn: 898_500, moneyOut: 200_000, exchanged: -50_000, net: 648_500 }, ['cash', 'terminal'], 778_500))
      .toEqual([cash, ['terminal', 120_000, 200_000, -50_000, -130_000], ['qr', 778_500, 0, 0, 778_500]]);
    // 0 is an amount; none is a day without the field or not counted yet.
    expect(lines(flow(120_000), ['cash', 'terminal'], 0)).toEqual([cash, ['terminal', 120_000, 0, 0, 120_000], ['qr', 0, 0, 0, 0]]);
    expect(lines(flow(120_000), ['cash', 'terminal'])).toEqual([cash, ['terminal', 120_000, 0, 0, 120_000]]);
    // A Terminal the club does not use is there only for money of its own.
    expect(lines(flow(778_500), ['cash'], 778_500)).toEqual([cash, ['qr', 778_500, 0, 0, 778_500]]);
    expect(lines(zero, ['cash'], 0)).toEqual([cash, ['qr', 0, 0, 0, 0]]);
    expect(lines(flow(778_500, 1), ['cash'], 778_500).map(([method]) => method)).toEqual(['cash', 'terminal', 'qr']);
    expect(selectReportDayMethods({ cash: zero, terminal: zero, card: zero, playstation: zero }, ['cash', 'terminal'], 0)).toEqual([]);
  });

  it('lists a method an exchange alone moved that day', () => {
    expect(selectDayPaymentMethods(
      { cash: zero, terminal: zero, card: { moneyIn: 0, moneyOut: 0, exchanged: 50_000, net: 50_000 }, playstation: zero },
      ['cash'],
    ).map((item) => item.method)).toEqual(['cash', 'card']);
  });

  it('shows every method when the enabled list is unknown, and nothing on a day without money', () => {
    const base = {
      clubName: 'Pixel', businessDate: '2026-11-20', businessDateLabel: '20 ноября 2026',
      stockRows: [], stockPurchaseRows: [], expenseRows: [], debtRows: [],
    };
    const withMoney = buildDailyFinanceReportInput({
      ...base,
      cashRows: [{ date: '2026-11-20', cash_income: 10_000, terminal_income: 0, card_income: 0 }],
    });
    expect(withMoney.dayByMethod?.map((item) => item.method)).toEqual(['cash', 'terminal', 'card']);

    const empty = buildDailyFinanceReportInput({ ...base, cashRows: [] });
    expect(empty.dayByMethod).toEqual([]);
    expect(formatRussianDailyFinanceReport(empty)).not.toContain('Оплаты за день');
  });
});

describe('where the money is, in the caption', () => {
  const baseRows = {
    clubName: 'Pixel',
    businessDate: '2026-11-24',
    businessDateLabel: '24 ноября 2026',
    // The month so far: cash 3 000 000, terminal 1 000 000, PlayStation 234 000.
    cashRows: [{ date: '2026-11-24', cash_income: 1_000_000, terminal_income: 0, card_income: 0, playstation_income: 0 }],
    monthCashRows: [
      { date: '2026-11-10', cash_income: 2_000_000, terminal_income: 1_000_000, card_income: 0, playstation_income: 234_000 },
      { date: '2026-11-24', cash_income: 1_000_000, terminal_income: 0, card_income: 0, playstation_income: 0 },
    ],
    stockRows: [],
    stockPurchaseRows: [],
    expenseRows: [],
    debtRows: [],
    sendDate: '2026-11-25',
  };
  const collectedMoves = [
    { kind: 'collect' as const, id: 'c1', date: '2026-11-20', method: 'cash' as const, amount: 2_500_000, comment: null, createdBy: 'u', createdAt: '2026-11-20T10:00:00Z' },
    { kind: 'expense' as const, id: 'e1', date: '2026-11-21', method: 'cash' as const, amount: -500_000, comment: null, createdBy: 'u', createdAt: '2026-11-21T10:00:00Z' },
  ];

  it('opens with the till, collected money, the reserve and all of it, then the flags', () => {
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      collectedMoves,
      reserveHoldings: { sums: 15_000_000, usd: 1_200 },
      moneyChecks: [],
    });
    expect(input.moneyWhereabouts).toEqual({
      kassa: 2_234_000, collected: 2_000_000, reserveSums: 15_000_000, reserveUsd: 1_200, totalSums: 19_234_000,
    });
    expect(formatRussianDailyFinanceReportCaption({ ...input, promoGiveaways: [{ productName: 'Cola', promotionName: null, quantity: 2, cost: 6_000 }] }).split('\n')).toEqual([
      '👛 У администратора: 2 234 000 UZS',
      '💼 Собрано: 2 000 000 UZS',
      '🏦 В резерве: 15 000 000 UZS + $1 200',
      '💰 Всего денег: 19 234 000 UZS + $1 200',
      '📈 Инвестировано за месяц: 0 UZS',
      '🎁 Бонусы по акциям: 2 шт.',
    ]);
  });

  it('shows no dollars when the USD account is empty', () => {
    const input = buildDailyFinanceReportInput({ ...baseRows, collectedMoves: [], reserveHoldings: { sums: 0, usd: 0 } });
    expect(formatRussianDailyFinanceReportCaption(input)).toBe([
      '👛 У администратора: 4 234 000 UZS',
      '💼 Собрано: 0 UZS',
      '🏦 В резерве: 0 UZS',
      '💰 Всего денег: 4 234 000 UZS',
      '📈 Инвестировано за месяц: 0 UZS',
    ].join('\n'));
  });

  it('adds the month\'s investments in both businesses under the money lines', () => {
    const investment = (date: string, amount: number, payment_source: 'game_club' | 'bar') => ({
      id: `inv-${date}-${payment_source}`, date, category: 'investments', amount, payment_source, payment_method: 'cash', comment: null, created_at: `${date}T10:00:00Z`,
    });
    const input = buildDailyFinanceReportInput({
      ...baseRows,
      collectedMoves: [],
      reserveHoldings: { sums: 0, usd: 0 },
      monthExpenseRows: [investment('2026-11-05', 3_000_000, 'game_club'), investment('2026-11-12', 500_000, 'bar')],
    });
    expect(formatRussianDailyFinanceReportCaption(input).split('\n')).toContain('📈 Инвестировано за месяц: 3 500 000 UZS');
  });

  it('leaves the lines out, never shows them as 0, when any part could not be read', () => {
    for (const rows of [{ collectedMoves }, { reserveHoldings: { sums: 1, usd: 0 } }, {}]) {
      const input = buildDailyFinanceReportInput({ ...baseRows, ...rows });
      expect(input.moneyWhereabouts).toBeUndefined();
      expect(formatRussianDailyFinanceReportCaption(input)).toBe('📈 Инвестировано за месяц: 0 UZS');
    }
  });

  it('totals the month\'s collected money for the month image: collected, spent and moved to the reserve, without the bar', () => {
    const move = (kind: 'collect' | 'expense' | 'reserve', id: string, date: string, method: 'cash' | 'terminal' | 'bar', amount: number) => (
      { kind, id, date, method, amount, comment: null, createdBy: 'u', createdAt: `${date}T10:00:00Z` }
    );
    const moves = [
      move('collect', 'c1', '2026-11-05', 'cash', 2_500_000),
      move('collect', 'c1', '2026-11-05', 'terminal', 1_000_000),
      move('collect', 'c2', '2026-11-20', 'cash', 400_000),
      move('expense', 'e1', '2026-11-21', 'cash', -500_000),
      move('expense', 'e2', '2026-11-22', 'terminal', -250_000),
      move('reserve', 'r1', '2026-11-23', 'cash', -1_200_000),
      // The bar's line (201) is never part of a Game Club figure.
      move('collect', 'b1', '2026-11-10', 'bar', 900_000),
      move('expense', 'b2', '2026-11-11', 'bar', -300_000),
    ];
    const input = buildDailyFinanceReportInput({ ...baseRows, collectedMoves: moves, reserveHoldings: { sums: 0, usd: 0 } });

    expect(input.collectedMoney).toEqual({ collected: 3_900_000, spent: 750_000, toReserve: 1_200_000 });
    // What is left of it is the "Собрано" figure of where the money is.
    const { collected, spent, toReserve } = input.collectedMoney!;
    expect(collected - spent - toReserve).toBe(input.moneyWhereabouts!.collected);
    expect(input.moneyWhereabouts!.collected).toBe(1_950_000);
  });

  it('gives the month\'s collected money as zeros when nothing was collected, and leaves it out when the moves could not be read', () => {
    const none = buildDailyFinanceReportInput({ ...baseRows, collectedMoves: [], reserveHoldings: { sums: 0, usd: 0 } });
    expect(none.collectedMoney).toEqual({ collected: 0, spent: 0, toReserve: 0 });
    expect(none.moneyWhereabouts!.collected).toBe(0);

    for (const rows of [{ reserveHoldings: { sums: 1, usd: 0 } }, {}]) {
      expect(buildDailyFinanceReportInput({ ...baseRows, ...rows }).collectedMoney).toBeUndefined();
    }
  });
});

describe('ingredients in the daily report (263)', () => {
  const rows = [
    { product_id: 'a', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 5000, products: { name: 'Cola', unit: 'pcs' } },
    { product_id: 's', adjustment_quantity: -200, adjustment_reason: 'shortage', cost_price: 10, products: [{ name: 'Сахар', unit: 'g' }] },
    { product_id: 'm', adjustment_quantity: 50, adjustment_reason: 'correction', cost_price: 4, products: { name: 'Сироп', unit: 'ml' } },
  ];

  it('are in their own unit and never added to pieces, which read as before', () => {
    const stockWriteOffs = summarizeStockWriteOffsForReport(rows);
    const stockCorrections = summarizeStockCorrectionsForReport(rows);
    expect(stockWriteOffs).toEqual([
      { productName: 'Cola', kind: 'shortage', note: '', quantity: 2, cost: 10000 },
      { productName: 'Сахар', kind: 'shortage', note: '', unit: 'g', quantity: 200, cost: 2000 },
    ]);
    const caption = formatRussianStockAdjustmentsCaption({ businessDateLabel: '18 ноября 2026', stockWriteOffs, stockCorrections } as Parameters<typeof formatRussianStockAdjustmentsCaption>[0]);
    expect(caption).toContain('Списано: 2 шт. + 200 г, убыток 12 000 UZS');
    expect(caption).toContain('Корректировки: +50 мл (больше ожидаемого)');
  });

  it('are low in stock in their own unit', () => {
    const [sugar, cola] = listLowStockProducts([
      { name: 'Сахар', current_stock: 300, low_stock_threshold: 500, unit: 'g' }, { name: 'Cola', current_stock: 3, low_stock_threshold: 5, unit: 'pcs' },
    ]).sort((a, b) => b.currentStock - a.currentStock);
    expect(lowStockItemLabel(sugar)).toBe('Сахар: 300 г (порог 500)');
    expect(lowStockItemLabel(cola)).toBe('Cola: 3 шт. (порог 5)');
    expect(cola).not.toHaveProperty('unit');
  });
});
