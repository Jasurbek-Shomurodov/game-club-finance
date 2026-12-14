import { describe, expect, it } from 'vitest';
import type { ExpenseRow } from './dashboardMetrics';
import {
  buildFilteredMoneyReport,
  buildMoneyReport,
  buildMultiFilteredMoneyReport,
  collapseCategoryFilters,
  collectedPaidBarPurchases,
  collectedPaidExpensesByMethod,
  expandCategoryFilters,
  dollarsHeldAtPeriodEnd,
  earlierDaysRange,
  expensesFromSource,
  moneyLeftByMethod,
  periodOwnLeft,
  withCollectedPaidExpenses,
  type MoneyReportCategoryFilter,
} from './moneyReport';

describe('money report', () => {
  it('carries resolved creator names into report activities', () => {
    const report = buildMoneyReport(
      [{
        date: '2026-08-25',
        cash_income: 100,
        terminal_income: 0,
        card_income: 0,
        creator_name: 'Cash Admin',
      }],
      [{
        id: 'expense',
        date: '2026-08-25',
        amount: 40,
        category: 'rent',
        payment_method: 'cash',
        payment_source: 'game_club',
        comment: null,
        created_at: '2026-08-25T10:00:00Z',
        creator_name: 'Expense Admin',
      }],
    );

    expect(report.days[0].activities.map((activity) => activity.createdByName)).toEqual([
      'Cash Admin',
      'Expense Admin',
    ]);
  });

  it('shows collected, expenses, and money left by payment method', () => {
    const report = buildMoneyReport(
      [
        {
          date: '2026-08-25',
          cash_income: 1_000_000,
          terminal_income: 2_000_000,
          card_income: 300_000,
          playstation_income: 200_000,
        },
      ],
      [
        {
          id: 'cash-expense',
          date: '2026-08-25',
          amount: 150_000,
          category: 'other',
          payment_method: 'cash',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-08-25T10:00:00Z',
        },
        {
          id: 'terminal-expense',
          date: '2026-08-25',
          amount: 250_000,
          category: 'other',
          payment_method: 'terminal',
          payment_source: 'game_club',
          comment: null,
          created_at: '2026-08-25T11:00:00Z',
        },
        {
          id: 'bar-expense',
          date: '2026-08-25',
          amount: 900_000,
          category: 'other',
          payment_method: 'cash',
          payment_source: 'bar',
          comment: null,
          created_at: '2026-08-25T12:00:00Z',
        },
      ],
      [{ date: '2026-08-25', amount: 50_000, payment_method: 'card' }],
    );

    expect(report.paymentMethods.cash).toEqual({
      opening: 0,
      collected: 1_000_000,
      expenses: 150_000,
      exchanged: 0,
      exchangedIn: 0,
      exchangedOut: 0,
      left: 850_000,
    });
    expect(report.paymentMethods.terminal.left).toBe(1_750_000);
    expect(report.paymentMethods.card).toEqual({
      opening: 0,
      collected: 350_000,
      expenses: 0,
      exchanged: 0,
      exchangedIn: 0,
      exchangedOut: 0,
      left: 350_000,
    });
    expect(report.paymentMethods.playstation.left).toBe(200_000);
    expect(report.totalCollected).toBe(3_550_000);
    expect(report.gameClubExpenses).toBe(400_000);
    expect(report.barExpenses).toBe(900_000);
    expect(report.gameClubLeft).toBe(3_150_000);
    expect(report.barLeft).toBe(-900_000);
    expect(report.days).toEqual([
      {
        date: '2026-08-25',
        cash: 850_000,
        terminal: 1_750_000,
        card: 350_000,
        playstation: 200_000,
        total: 3_150_000,
        // Money in: the takings and the 50 000 paid back; income: the takings alone, no debt written (D8).
        received: 3_550_000,
        income: 3_500_000,
        debtsWritten: 0,
        expenses: 1_300_000,
        gameClubExpenses: 400_000,
        barExpenses: 900_000,
        barSales: 0,
        barPurchases: 0,
        barLeft: -900_000,
        activities: [
          {
            id: null,
            source: 'daily_cash',
            kind: 'income',
            category: null,
            amount: 3_500_000,
            paymentMethod: null,
            comment: null,
            createdAt: null,
            paymentBreakdown: {
              cash: 1_000_000,
              terminal: 2_000_000,
              card: 300_000,
              playstation: 200_000,
            },
          },
          {
            id: null,
            source: 'debt_payment',
            kind: 'debt_payment',
            category: null,
            amount: 50_000,
            paymentMethod: 'card',
            comment: null,
            createdAt: null,
          },
          {
            id: 'cash-expense',
            source: 'expense',
            kind: 'expense',
            category: 'other',
            amount: -150_000,
            paymentMethod: 'cash',
            paymentSource: 'game_club',
            comment: null,
            createdAt: '2026-08-25T10:00:00Z',
          },
          {
            id: 'terminal-expense',
            source: 'expense',
            kind: 'expense',
            category: 'other',
            amount: -250_000,
            paymentMethod: 'terminal',
            paymentSource: 'game_club',
            comment: null,
            createdAt: '2026-08-25T11:00:00Z',
          },
          {
            id: 'bar-expense',
            source: 'expense',
            kind: 'expense',
            category: 'other',
            amount: -900_000,
            paymentMethod: 'cash',
            paymentSource: 'bar',
            comment: null,
            createdAt: '2026-08-25T12:00:00Z',
          },
        ],
      },
    ]);
  });

  it('sorts daily closeouts newest first and includes expense-only dates', () => {
    const report = buildMoneyReport(
      [{ date: '2026-08-24', cash_income: 100, terminal_income: 0, card_income: 0 }],
      [{
        id: 'expense-only',
        date: '2026-08-25',
        amount: 40,
        category: 'other',
        payment_method: 'cash',
        payment_source: 'game_club',
        comment: null,
        created_at: '2026-08-25T10:00:00Z',
      }],
    );

    expect(report.days.map((day) => day.date)).toEqual(['2026-08-25', '2026-08-24']);
    expect(report.days[0].total).toBe(-40);
    expect(report.days[0].activities).toEqual([
      {
        id: 'expense-only',
        source: 'expense',
        kind: 'expense',
        category: 'other',
        amount: -40,
        paymentMethod: 'cash',
        paymentSource: 'game_club',
        comment: null,
        createdAt: '2026-08-25T10:00:00Z',
      },
    ]);
    expect(report.days[1].activities).toEqual([
      {
        id: null,
        source: 'daily_cash',
        kind: 'income',
        category: null,
        amount: 100,
        paymentMethod: null,
        comment: null,
        createdAt: null,
        paymentBreakdown: { cash: 100, terminal: 0, card: 0, playstation: 0 },
      },
    ]);
  });

  it('includes bar expenses in daily closeouts without deducting them from game-club balances', () => {
    const report = buildMoneyReport([], [{
      id: 'bar-expense',
      date: '2026-08-26',
      amount: 75_000,
      category: 'food_drinks',
      payment_method: 'cash',
      payment_source: 'bar',
      comment: 'Bar supplies',
      created_at: '2026-08-26T09:00:00Z',
    }]);

    expect(report.gameClubExpenses).toBe(0);
    expect(report.barExpenses).toBe(75_000);
    expect(report.gameClubLeft).toBe(0);
    expect(report.barLeft).toBe(-75_000);
    expect(report.days).toHaveLength(1);
    expect(report.days[0]).toMatchObject({
      date: '2026-08-26',
      expenses: 75_000,
      total: 0,
    });
    expect(report.days[0].activities[0]).toMatchObject({
      id: 'bar-expense',
      paymentSource: 'bar',
      amount: -75_000,
    });
  });

  it('keeps bar cash left apart from game-club money left', () => {
    const report = buildMoneyReport(
      [{ date: '2026-08-26', cash_income: 1_000, terminal_income: 0, card_income: 0 }],
      [{
        id: 'bar-expense',
        date: '2026-08-26',
        amount: 100,
        category: 'food_drinks',
        payment_method: 'cash',
        payment_source: 'bar',
        comment: null,
        created_at: '2026-08-26T09:00:00Z',
      }],
      [],
      [{ date: '2026-08-26', bar_income: 800 }],
      [{ date: '2026-08-26', quantity: 2, cost_price: 150 }],
    );

    expect(report.barLeft).toBe(400);
    expect(report.gameClubLeft).toBe(1_000);
    expect(report.barExpenses).toBe(100);
    expect(report.gameClubExpenses).toBe(0);
  });

  it("gives each day its money received and its income, a debt written as income on its day even with no entry, and changes no period figure (D8, REP-R92, REP-R93)", () => {
    const cash = [{ date: '2026-11-03', cash_income: 500_000, terminal_income: 100_000, card_income: 0, playstation_income: 20_000 }];
    const debtPayments = [{ date: '2026-11-03', amount: 40_000, payment_method: 'cash' as const }, { date: '2026-11-14', amount: 100_000, payment_method: 'cash' as const }];
    const debts = [{ id: 'd1', date: '2026-11-03', amount: 70_000 }, { id: 'd2', date: '2026-11-08', amount: 300_000 }];
    const withDebts = buildMoneyReport(cash, [], debtPayments, [], [], [], [], [], debts);
    const without = buildMoneyReport(cash, [], debtPayments);
    const byDate = new Map(withDebts.days.map((day) => [day.date, day]));
    expect(byDate.get('2026-11-03')).toMatchObject({ received: 660_000, income: 690_000, debtsWritten: 70_000, total: 660_000 });
    // The debt-only day is a day of the report, with no entry and no money moved.
    expect(byDate.get('2026-11-08')).toMatchObject({ received: 0, income: 300_000, debtsWritten: 300_000, total: 0, cash: 0, expenses: 0, activities: [] });
    // The day of a debt paid back and nothing else: money in, no income.
    expect(byDate.get('2026-11-14')).toMatchObject({ received: 100_000, income: 0, debtsWritten: 0, cash: 100_000 });
    expect(withDebts.days.map((day) => day.date)).toEqual(['2026-11-14', '2026-11-08', '2026-11-03']);
    // Every period figure is the same with or without the debts.
    expect({ ...withDebts, days: [] }).toEqual({ ...without, days: [] });
    // Without the debts read, a day's income is its takings alone.
    expect(without.days.find((day) => day.date === '2026-11-03')).toMatchObject({ received: 660_000, income: 620_000, debtsWritten: 0 });
  });

  it('shows the bar sales of the period and of each day apart from game-club income (REP-R86)', () => {
    const report = buildMoneyReport(
      [
        { date: '2026-12-10', cash_income: 1_000, terminal_income: 0, card_income: 0 },
        { date: '2026-12-11', cash_income: 2_000, terminal_income: 0, card_income: 0 },
      ],
      [],
      [],
      [
        { date: '2026-12-10', bar_income: 300 },
        { date: '2026-12-10', bar_income: 200 },
        { date: '2026-12-11', bar_income: 400 },
      ],
    );

    expect(report.barSales).toBe(900);
    expect(report.totalCollected).toBe(3_000);
    const byDate = new Map(report.days.map((day) => [day.date, day]));
    expect(byDate.get('2026-12-10')).toMatchObject({ barSales: 500, received: 1_000, total: 1_000 });
    expect(byDate.get('2026-12-11')).toMatchObject({ barSales: 400, received: 2_000, total: 2_000 });
  });

  it('shows the stock bought for the bar in the period and on each day, at cost, apart from the day total (REP-R87)', () => {
    const report = buildMoneyReport(
      [{ date: '2026-12-10', cash_income: 1_000, terminal_income: 0, card_income: 0 }],
      [],
      [],
      [],
      [
        { date: '2026-12-10', quantity: 12, cost_price: 10_833 },
        { date: '2026-12-10', quantity: 24, cost_price: 10_000 },
        { date: '2026-12-11', quantity: 10, cost_price: 11_000 },
      ],
    );

    expect(report.barPurchases).toBe(479_996);
    const byDate = new Map(report.days.map((day) => [day.date, day]));
    expect(byDate.get('2026-12-10')).toMatchObject({ barPurchases: 369_996, total: 1_000, received: 1_000 });
  });

  it('shows what the bar kept each day: sales less stock bought and the bar expenses the reserve did not pay (REP-R89)', () => {
    const expense = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
      id, date: '2026-12-10', amount, category: 'food_drinks', payment_method: 'cash', payment_source: 'bar' as const,
      comment: null, created_at: '2026-12-10T09:00:00Z', ...extra,
    });
    const report = buildMoneyReport(
      [{ date: '2026-12-10', cash_income: 2_680_000, terminal_income: 0, card_income: 0 }],
      [expense('a', 183_900), expense('b', 50_000, { paid_from_reserve: true })],
      [],
      [{ date: '2026-12-10', bar_income: 593_000 }],
      [{ date: '2026-12-10', quantity: 1, cost_price: 4_346_388 }],
    );

    expect(report.days[0]).toMatchObject({ barLeft: 593_000 - 4_346_388 - 183_900, total: 2_680_000 });
  });

  it('leaves what collected bar money paid out of the day\'s bar left: it never left the bar till (REP-R89)', () => {
    const expense = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
      id, date: '2026-12-10', amount, category: 'food_drinks', payment_method: 'cash', payment_source: 'bar' as const,
      comment: null, created_at: '2026-12-10T09:00:00Z', ...extra,
    });
    const expenses = withCollectedPaidExpenses([expense('till', 30_000), expense('paid', 70_000)], [{ kind: 'expense', id: 'paid' }]);
    const moves = [
      { kind: 'expense', id: 'paid', date: '2026-12-10', method: 'bar', amount: -70_000 },
      { kind: 'expense', id: 'purchase-1', date: '2026-12-10', method: 'bar', amount: -240_000 },
      { kind: 'expense', id: 'club-expense', date: '2026-12-10', method: 'cash', amount: -5_000 },
      { kind: 'collect', id: 'c', date: '2026-12-10', method: 'bar', amount: 500_000 },
    ];
    const purchases = collectedPaidBarPurchases(moves, expenses);
    expect(purchases).toEqual([{ date: '2026-12-10', amount: 240_000 }]);

    const report = buildMoneyReport(
      [{ date: '2026-12-10', cash_income: 1_000, terminal_income: 0, card_income: 0 }],
      expenses,
      [],
      [{ date: '2026-12-10', bar_income: 600_000 }],
      [{ date: '2026-12-10', quantity: 24, cost_price: 10_000 }, { date: '2026-12-10', quantity: 10, cost_price: 11_000 }],
      [],
      [],
      purchases,
    );

    // Sales 600 000 − till-paid stock 110 000 − till-paid expense 30 000; the lists still name everything.
    expect(report.days[0]).toMatchObject({ barLeft: 460_000, barPurchases: 350_000, barExpenses: 100_000 });
    // The period's bar money left still counts them: collected money is bar money too.
    expect(report.barLeft).toBe(600_000 - 350_000 - 100_000);
  });

  it('leaves purchases the reserve paid out of game-club expenses, so collected minus expenses is money left', () => {
    const expense = (id: string, amount: number, extra: Record<string, unknown> = {}) => ({
      id, date: '2026-11-11', amount, category: 'investments', payment_method: 'cash', payment_source: 'game_club' as const,
      comment: null, created_at: `2026-11-11T09:0${id.length}:00Z`, ...extra,
    });
    const report = buildMoneyReport(
      [{ date: '2026-11-11', cash_income: 7_288_000, terminal_income: 0, card_income: 0 }],
      [
        expense('salary', 5_135_000, { category: 'salary' }),
        expense('pc', 7_200_000, { paid_from_reserve: true }),
        expense('usd', 100, { payment_method: 'usd' }),
      ],
    );

    expect(report.paymentMethods.cash.expenses).toBe(5_135_000);
    expect(report.gameClubExpenses).toBe(5_135_000);
    expect(report.gameClubLeft).toBe(report.totalCollected - report.gameClubExpenses);
    expect(report.days[0].gameClubExpenses).toBe(5_135_000);
    expect(report.days[0].total).toBe(report.days[0].income - report.days[0].gameClubExpenses);
    // "Game club expenses" is every Game Club expense; the reserve's part is named beside it.
    expect(report.gameClubReservePaidExpenses).toBe(7_200_100);
    expect(report.gameClubAllExpenses).toBe(12_335_100);
  });

  it('keeps an expense collected money paid off the day\'s cash and total, but in the period\'s money left (owner\'s rule, 11 Dec 2026)', () => {
    // 8 Dec 2026: 2 565 000 came in, and a 3 000 000 cash expense was paid out of collected money.
    const date = '2026-12-08';
    const expenses = withCollectedPaidExpenses<ExpenseRow>(
      [
        { id: 'x1', date, amount: 3_000_000, category: 'investments', payment_method: 'cash', payment_source: 'game_club' as const, comment: null, created_at: `${date}T12:00:00Z` },
        { id: 'x2', date, amount: 20_000, category: 'supplies', payment_method: 'cash', payment_source: 'game_club' as const, comment: null, created_at: `${date}T13:00:00Z` },
      ],
      [
        { kind: 'collect', id: 'c1' },
        { kind: 'expense', id: 'x1' },
      ],
    );
    expect(expenses.map((row) => row.paid_from_collected ?? false)).toEqual([true, false]);

    const report = buildMoneyReport(
      [{ id: 'd1', date, cash_income: 1_893_000, terminal_income: 614_000, card_income: 0, comment: null, created_at: `${date}T07:57:00Z` }],
      expenses,
      [
        { id: 'p1', date, amount: 38_000, payment_method: 'cash', comment: null, created_at: `${date}T23:12:00Z` },
        { id: 'p2', date, amount: 20_000, payment_method: 'cash', comment: null, created_at: `${date}T23:13:00Z` },
      ],
    );
    const day = report.days[0];

    // The day shows the till's own money: the collected-paid expense never left it.
    expect(day.cash).toBe(1_893_000 + 58_000 - 20_000);
    expect(day.terminal).toBe(614_000);
    expect(day.total).toBe(day.cash + day.terminal);
    // It is still a Game Club expense of the day and of the period.
    expect(day.gameClubExpenses).toBe(3_020_000);
    expect(report.gameClubExpenses).toBe(3_020_000);
    // The period's money left counts it, as collected money is part of that left (Where the money is).
    expect(report.paymentMethods.cash.left).toBe(day.cash - 3_000_000);
    expect(collectedPaidExpensesByMethod(expenses)).toEqual({ cash: 3_000_000, terminal: 0, card: 0, playstation: 0 });
  });

  it('marks nothing when collected money paid no expense', () => {
    const rows = [{ id: 'x1', date: '2026-12-08', amount: 1, category: 'other', comment: null, created_at: '2026-12-08T00:00:00Z' }];
    expect(withCollectedPaidExpenses(rows, [{ kind: 'reserve', id: 'x1' }])).toEqual(rows);
    expect(collectedPaidExpensesByMethod(rows)).toEqual({ cash: 0, terminal: 0, card: 0, playstation: 0 });
  });

  it('marks only an expense the reserve paid with paidFromReserve, for the entry sheet', () => {
    const report = buildMoneyReport([], [
      { id: 'reserve', date: '2026-11-11', amount: 500, category: 'other', payment_method: 'cash', payment_source: 'game_club', paid_from_reserve: true, comment: null, created_at: '2026-11-11T09:00:00Z' },
      { id: 'till', date: '2026-11-11', amount: 300, category: 'other', payment_method: 'cash', payment_source: 'game_club', paid_from_reserve: false, comment: null, created_at: '2026-11-11T09:01:00Z' },
      { id: 'bar', date: '2026-11-11', amount: 200, category: 'other', payment_method: 'card', payment_source: 'bar', comment: null, created_at: '2026-11-11T09:02:00Z' },
    ]);
    const byId = new Map(report.days[0].activities.map((activity) => [activity.id, activity]));

    expect(byId.get('reserve')?.paidFromReserve).toBe(true);
    expect(byId.get('till')).not.toHaveProperty('paidFromReserve');
    expect(byId.get('bar')).not.toHaveProperty('paidFromReserve');
  });

  it('keeps bar expenses out of every Game Club expense total, reserve-paid ones included', () => {
    const report = buildMoneyReport([], [
      { id: 'a', date: '2026-11-11', amount: 500, category: 'other', payment_method: 'cash', payment_source: 'bar', comment: null, created_at: '2026-11-11T09:00:00Z' },
      { id: 'b', date: '2026-11-11', amount: 300, category: 'other', payment_method: 'cash', payment_source: 'bar', paid_from_reserve: true, comment: null, created_at: '2026-11-11T09:01:00Z' },
      { id: 'c', date: '2026-11-11', amount: 200, category: 'other', payment_method: 'card', payment_source: null, comment: null, created_at: '2026-11-11T09:02:00Z' },
    ]);

    expect(report.gameClubExpenses).toBe(200);
    expect(report.gameClubReservePaidExpenses).toBe(0);
    expect(report.gameClubAllExpenses).toBe(200);
  });

  it('filters the complete report by activity and expense category', () => {
    const cashRows = [
      { date: '2026-08-25', cash_income: 1_000, terminal_income: 0, card_income: 0 },
    ];
    const expenseRows = [
      {
        id: 'rent',
        date: '2026-08-25',
        amount: 300,
        category: 'rent',
        payment_method: 'cash',
        payment_source: 'game_club' as const,
        comment: null,
        created_at: '2026-08-25T10:00:00Z',
      },
      {
        id: 'salary',
        date: '2026-08-25',
        amount: 200,
        category: 'salary',
        payment_method: 'cash',
        payment_source: 'game_club' as const,
        comment: null,
        created_at: '2026-08-25T11:00:00Z',
      },
    ];
    const debtRows = [{ date: '2026-08-25', amount: 100, payment_method: 'card' }];

    const income = buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'income');
    expect(income.totalCollected).toBe(1_000);
    expect(income.gameClubExpenses).toBe(0);
    expect(income.barExpenses).toBe(0);
    expect(income.days[0].activities.map((activity) => activity.kind)).toEqual(['income']);

    // Money in lists exactly the rows behind the unfiltered "total collected".
    const moneyIn = buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'money_in');
    expect(moneyIn.totalCollected).toBe(buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'all').totalCollected);
    expect(moneyIn.totalCollected).toBe(1_100);
    expect(moneyIn.gameClubExpenses).toBe(0);
    expect(moneyIn.days[0].activities.map((activity) => activity.kind).sort()).toEqual(['debt_payment', 'income']);

    const expenses = buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'expense');
    expect(expenses.totalCollected).toBe(0);
    expect(expenses.gameClubExpenses).toBe(500);
    expect(expenses.barExpenses).toBe(0);
    expect(expenses.days[0].activities).toHaveLength(2);

    const rent = buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'expense:rent');
    expect(rent.gameClubExpenses).toBe(300);
    expect(rent.days[0].activities.map((activity) => activity.category)).toEqual(['rent']);

    const debtPayments = buildFilteredMoneyReport(cashRows, expenseRows, debtRows, 'debt_payment');
    expect(debtPayments.totalCollected).toBe(100);
    expect(debtPayments.days[0].activities.map((activity) => activity.kind)).toEqual(['debt_payment']);
  });
});

describe('multi-filtered money report', () => {
  const date = '2026-08-25';
  const cashRows = [{ id: 'income', date, cash_income: 1_000, terminal_income: 0, card_income: 0, playstation_income: 0 }];
  const expense = (id: string, amount: number, category: string) => ({
    id, date, amount, category, payment_method: 'cash', payment_source: 'game_club' as const, comment: null, created_at: `${date}T1${id.length}:00:00Z`,
  });
  const expenseRows = [expense('rent', 300, 'rent'), expense('salary', 200, 'salary'), expense('legacy', 50, 'old_kind')];
  const debtRows = [{ id: 'debt', date, amount: 100, payment_method: 'card' }];
  const exchangeRows = [{ id: 'x', date, from_method: 'cash' as const, to_method: 'terminal' as const, from_amount: 70, to_amount: 70, rate: null }];
  const build = (...filters: MoneyReportCategoryFilter[]) => buildMultiFilteredMoneyReport(
    cashRows, expenseRows, debtRows, filters, [{ date, bar_income: 900 }], [], exchangeRows,
  );
  const ids = (report: ReturnType<typeof build>) => report.days.flatMap((day) => day.activities.map((activity) => activity.id));

  it('shows the union of the chosen filters', () => {
    expect(ids(build('expense:rent', 'expense:salary'))).toEqual(['rent', 'salary']);
    expect(build('expense:rent', 'expense:salary').gameClubExpenses).toBe(500);
    expect(ids(build('income', 'exchange'))).toEqual(['income', 'x']);
    expect(ids(build('debt_payment', 'expense:rent'))).toEqual(['debt', 'rent']);
    // `expense` keeps expenses under any category, an old one too.
    expect(ids(build('money_in', 'expense'))).toEqual(['income', 'debt', 'rent', 'salary', 'legacy']);
  });

  it('is the whole picture with no filters or with `all`', () => {
    const whole = buildMoneyReport(cashRows, expenseRows, debtRows, [{ date, bar_income: 900 }], [], exchangeRows);
    expect(build()).toEqual(whole);
    expect(build('all', 'income')).toEqual(whole);
    expect(build().barLeft).toBe(900);
  });

  it('matches the single filter it extends', () => {
    for (const filter of ['income', 'money_in', 'debt_payment', 'expense', 'expense:rent', 'exchange'] as const) {
      expect(build(filter)).toEqual(buildFilteredMoneyReport(cashRows, expenseRows, debtRows, filter, [{ date, bar_income: 900 }], [], exchangeRows));
    }
  });
});

describe('category filter choices', () => {
  const categories = ['rent', 'salary', 'internet'];

  it('expands a filter into the picker choices it stands for', () => {
    expect(expandCategoryFilters(['money_in'], categories)).toEqual(['income', 'debt_payment']);
    expect(expandCategoryFilters(['expense', 'expense:rent'], categories)).toEqual(['expense:rent', 'expense:salary', 'expense:internet']);
    expect(expandCategoryFilters(['all'], categories)).toEqual([]);
    expect(expandCategoryFilters(['exchange', 'income'], categories)).toEqual(['exchange', 'income']);
  });

  it('collapses whole groups back into one filter, in the picker’s order', () => {
    expect(collapseCategoryFilters(['debt_payment', 'income'], categories)).toEqual(['money_in']);
    expect(collapseCategoryFilters(['expense:internet', 'expense:rent', 'expense:salary', 'income'], categories)).toEqual(['income', 'expense']);
    expect(collapseCategoryFilters(['expense:salary', 'exchange', 'expense:rent'], categories)).toEqual(['exchange', 'expense:rent', 'expense:salary']);
    // Everything chosen is no filter at all.
    expect(collapseCategoryFilters(['money_in', 'exchange', 'expense'], categories)).toEqual([]);
    expect(collapseCategoryFilters([], categories)).toEqual([]);
    // An old category the picker lists while it is chosen survives another choice.
    expect(collapseCategoryFilters(['expense:old_kind', 'exchange'], [...categories, 'old_kind'])).toEqual(['exchange', 'expense:old_kind']);
  });
});

it.each(['all','expense','expense:salary'] as const)('counts salary payments from both sources for %s without double-deducting cash', (filter) => {
  const rows = [
    {id:'bar',date:'2026-09-26',amount:100000,category:'salary',payment_method:'cash',payment_source:'bar' as const,comment:null,created_at:'2026-09-26T10:00:00Z'},
    {id:'club',date:'2026-09-26',amount:50000,category:'salary',payment_method:'cash',payment_source:'game_club' as const,comment:null,created_at:'2026-09-26T10:00:00Z'},
  ];
  const report=buildFilteredMoneyReport([],rows,[],filter);
  expect(report.gameClubExpenses).toBe(50000);
  expect(report.barExpenses).toBe(100000);
  expect(report.days[0].expenses).toBe(150000);
  expect(report.paymentMethods.cash.expenses).toBe(50000);
  expect(report.gameClubLeft).toBe(-50000);
  expect(report.barLeft).toBe(-100000);
});

it('splits a day header expenses so income minus game-club expenses equals the day total', () => {
  const report = buildMoneyReport(
    [{ date: '2026-09-26', cash_income: 300_000, terminal_income: 0, card_income: 0, playstation_income: 0 }],
    [
      { id: 'bar', date: '2026-09-26', amount: 100_000, category: 'other', payment_method: 'cash', payment_source: 'bar', comment: null, created_at: '2026-09-26T10:00:00Z' },
      { id: 'club', date: '2026-09-26', amount: 50_000, category: 'other', payment_method: 'cash', payment_source: 'game_club', comment: null, created_at: '2026-09-26T11:00:00Z' },
    ],
  );
  const [day] = report.days;
  expect(day).toMatchObject({ received: 300_000, expenses: 150_000, gameClubExpenses: 50_000, barExpenses: 100_000, total: 250_000 });
  expect(day.income - day.gameClubExpenses).toBe(day.total);
});

describe('expensesFromSource', () => {
  const rows = [
    { id: 'club', payment_source: 'game_club' as const },
    { id: 'unmarked', payment_source: null },
    { id: 'bar', payment_source: 'bar' as const },
  ];

  it('keeps only the side a money-flow link came from; unmarked rows are game club money', () => {
    expect(expensesFromSource(rows, 'bar').map((row) => row.id)).toEqual(['bar']);
    expect(expensesFromSource(rows, 'game_club').map((row) => row.id)).toEqual(['club', 'unmarked']);
    expect(expensesFromSource(rows, null)).toBe(rows);
  });

  it('moves money between methods and into dollars without changing collections', () => {
    const report = buildMoneyReport(
      [{ date: '2026-08-25', cash_income: 1_000_000, terminal_income: 500_000, card_income: 0, playstation_income: 0, created_at: '2026-08-25T10:00:00Z' }],
      [],
      [],
      [],
      [],
      [
        { id: 'x1', date: '2026-08-25', from_method: 'terminal', to_method: 'cash', from_amount: 200_000, to_amount: 200_000, rate: null, created_at: '2026-08-25T11:00:00Z' },
        { id: 'x2', date: '2026-08-25', from_method: 'cash', to_method: 'usd', from_amount: 640_000, to_amount: 50, rate: 12_800, created_at: '2026-08-25T12:00:00Z' },
      ],
    );

    expect(report.totalCollected).toBe(1_500_000);
    expect(report.paymentMethods.cash).toEqual({ opening: 0, collected: 1_000_000, expenses: 0, exchanged: -440_000, exchangedIn: 200_000, exchangedOut: 640_000, left: 560_000 });
    expect(report.paymentMethods.terminal).toEqual({ opening: 0, collected: 500_000, expenses: 0, exchanged: -200_000, exchangedIn: 0, exchangedOut: 200_000, left: 300_000 });
    expect(report.usd).toBe(50);
    // The $50 are the owner reserve's (143, 156): the 640 000 paid for them left Game Club money.
    expect(report.gameClubLeft).toBe(860_000);
    expect(report.days[0].total).toBe(860_000);
    const day = report.days[0];
    expect(day.income).toBe(1_500_000);
    expect(day.expenses).toBe(0);
    expect(day.activities.filter((activity) => activity.kind === 'exchange').map((activity) => activity.exchange)).toEqual([
      { from: 'terminal', to: 'cash', fromAmount: 200_000, toAmount: 200_000, rate: null },
      { from: 'cash', to: 'usd', fromAmount: 640_000, toAmount: 50, rate: 12_800 },
    ]);
  });
});

describe('period own left', () => {
  it('is the method\'s money left over the period\'s own days, as Reports counts nothing carried in', () => {
    const report = buildMoneyReport(
      [{ id: 'c1', date: '2026-11-12', cash_income: 900_000, terminal_income: 0, card_income: 0, playstation_income: 0, comment: null, created_by: null, created_at: '2026-11-12T10:00:00Z' }],
      [{ id: 'e1', date: '2026-11-13', amount: 1_200_000, category: 'rent', payment_method: 'cash', payment_source: 'game_club', comment: null, created_by: null, created_at: '2026-11-13T10:00:00Z' }],
      [],
    );
    // Paid from money collected before the period: the range shows the cash it took, not a balance.
    expect(report.paymentMethods.cash.opening).toBe(0);
    expect(report.paymentMethods.cash.left).toBe(-300_000);
    expect(periodOwnLeft(report.paymentMethods.cash)).toBe(-300_000);
  });
});

describe('money left by method', () => {
  it('takes each method\'s money left', () => {
    const report = buildMoneyReport(
      [{ date: '2026-11-03', cash_income: 800_000, terminal_income: 300_000, card_income: 20_000, playstation_income: 50_000 }],
      [{ id: 'e1', date: '2026-11-04', amount: 200_000, category: 'supplies', payment_method: 'terminal', comment: '', created_at: '2026-11-04T10:00:00Z' }],
    );
    expect(moneyLeftByMethod(report.paymentMethods)).toEqual({ cash: 800_000, terminal: 100_000, card: 20_000, playstation: 50_000 });
  });
});

describe('dollars held at a period end', () => {
  const exchange = (id: string, date: string, from: 'cash' | 'usd', to: 'cash' | 'usd', fromAmount: number, toAmount: number) => ({
    id, date, from_method: from, to_method: to, from_amount: fromAmount, to_amount: toAmount, rate: 12_500, comment: '', created_by: null, created_at: `${date}T10:00:00Z`,
  });

  it('covers every day before the period from the ledger start', () => {
    expect(earlierDaysRange('2026-11-01')).toEqual({ from: '2000-01-01', to: '2026-10-31' });
    expect(earlierDaysRange('2026-03-01')).toEqual({ from: '2000-01-01', to: '2026-02-28' });
    expect(earlierDaysRange('2026-11-15')).toEqual({ from: '2000-01-01', to: '2026-11-14' });
    expect(earlierDaysRange('2000-01-01')).toBeNull();
    expect(earlierDaysRange('not a date')).toBeNull();
  });

  it('adds the period\'s movement to what earlier days left, so selling dollars bought earlier is not negative', () => {
    // October: $200 bought, $30 spent. November: $80 of it sold.
    const earlier = [exchange('x1', '2026-10-05', 'cash', 'usd', 2_500_000, 200)];
    const earlierSpent = [{ date: '2026-10-20', amount: 375_000, payment_method: 'usd', usd_amount: 30 }];
    const november = buildMoneyReport([], [], [], [], [], [exchange('x2', '2026-11-10', 'usd', 'cash', 80, 1_000_000)]);

    expect(november.usd).toBe(-80);
    expect(dollarsHeldAtPeriodEnd(earlier, earlierSpent, november.usd)).toBe(90);
    expect(dollarsHeldAtPeriodEnd([], [], 40.5)).toBe(40.5);
  });
});
