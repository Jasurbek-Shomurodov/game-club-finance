import { describe, expect, it } from 'vitest';
import type { OwnerReserveEntry } from '@/types';
import { calculateFinancialReportTotals, calculateManualIncome, sumDebtIncome } from './dailyReport';
import {
  calculateDashboardTotals,
  calculateGameClubDayByPaymentMethod,
  calculateInventoryValue,
  calculateInventoryValueFromLatestStockCounts,
  type DailyCashRow,
  type DebtPaymentValueRow,
  type ExpenseRow,
  type InventorySnapshotRow,
  type ProductValueRow,
  type StockCountRow,
  type StockPurchaseCostRow,
} from './dashboardMetrics';
import { buildMoneyReport, dollarsHeldAtPeriodEnd, moneyLeftByMethod } from './moneyReport';
import { buildMonthlyReport } from './monthlyReport';
import { analysisTotals } from './financialAnalysis';
import { buildDashboardDaySummary } from './dashboardDay';
import { debtsOpenAsOf, type DashboardDebtRow, type LaterDebtPaymentRow } from './dashboardSnapshot';
import { dollarReserveEntries, reserveBalances, reserveHoldingsOn, reserveSumsHeld, type ReservePaidExpense } from './ownerReserve';
import { isReservePaidExpense, type ReserveMove } from './reserveMoves';
import { dollarsForMonth, exchangeNetByMethod, heldDollars, type MoneyExchangeRow } from './moneyExchanges';
import { collectedMovesWithin, type CollectedMoneyMove } from './collectedMoney';
import { buildCollectedView, buildMoneyWhereabouts } from './moneyWhereaboutsView';
import { salaryCashOutForMonth, type SalaryEmployee, type SalaryEntry, type SalaryRate } from './salaries';
import { buildSalaryOverview, EMPTY_SALARY_LEDGER } from './salaryOverview';
import { calculateOutstandingDebtsAsOf } from './debtsView';
import { inventoryValueOn } from './inventoryView';
import type { ShortageSalaryRow } from './shortageCharges';
import { summarizeMonthMoney } from '@/lib/telegram/dailyFinanceReport';

/**
 * Level 1 of the cross-surface agreement test (docs/plans/unified-repositories-use-cases.md, 3.6):
 * one in-memory month of rows, and every formula that claims the same figure
 * returns the same number. The owner's decisions of section 5 of the plan
 * (D1 to D9, closed by docs/plans/close-known-differences.md) are asserted as
 * agreements under "closed decisions"; a new disagreement gets its own
 * decision id before it is pinned here.
 *
 * The month is July 2026 so the day stock purchases start coming off bar money
 * (2026-07-02, STOCK_PURCHASE_DEDUCTION_START_DATE) and the day before it are
 * in it. Collected bar money starts later, on 2026-12-01 (BAR_BALANCE_START,
 * 230), so its moves are December's.
 */
const MONTH = { from: '2026-07-01', to: '2026-07-31' };
const TODAY = '2026-07-31';
const at = (date: string) => `${date}T12:00:00Z`;

const cashRows: DailyCashRow[] = [
  { date: '2026-07-01', cash_income: 800_000, terminal_income: 300_000, card_income: 100_000, playstation_income: 60_000 },
  { date: '2026-07-02', cash_income: 700_000, terminal_income: 240_000, card_income: 160_000, playstation_income: 40_000 },
  { date: '2026-07-10', cash_income: 1_000_000, terminal_income: 400_000, card_income: 200_000, playstation_income: 80_000 },
  { date: '2026-07-20', cash_income: 600_000, terminal_income: 200_000, card_income: 120_000, playstation_income: 0 },
];

const stockRows: StockCountRow[] = [
  { date: '2026-07-01', bar_income: 957_000, bar_cost: 520_000, bar_profit: 437_000, sold_quantity: 120 },
  // A 30 000 shortage charged to staff: its row's cost is already net of it (228).
  { date: '2026-07-02', bar_income: 410_000, bar_cost: 230_000, bar_profit: 180_000, sold_quantity: 55, charge_credit: 30_000 },
  { date: '2026-07-20', bar_income: 380_000, bar_cost: 200_000, bar_profit: 180_000, sold_quantity: 50 },
];

/**
 * Shortages repaid from salary (shortage-charge-bar-cost-credit.md): each lowers its
 * side's profit on its day and never moves money, so no money-left figure may change.
 */
const shortageSalaryRows: ShortageSalaryRow[] = [
  { date: '2026-07-02', amount: 18_000, payment_source: 'bar' },
  { date: '2026-07-20', amount: 12_000, payment_source: 'game_club' },
];

/** The 1 July purchase is before the deduction start and takes nothing from bar money. */
const purchaseRows: StockPurchaseCostRow[] = [
  { date: '2026-07-01', quantity: 24, cost_price: 5_000 },
  { date: '2026-07-02', quantity: 40, cost_price: 6_000 },
  { date: '2026-07-20', quantity: 30, cost_price: 7_000 },
];

const expense = (id: string, date: string, amount: number, extra: Partial<ExpenseRow>): ExpenseRow => ({
  id, date, amount, category: 'other', payment_source: 'game_club', payment_method: 'cash', comment: null, created_at: at(date), ...extra,
});

const expenseRows: ExpenseRow[] = [
  // Payroll: a payment, an advance and a loan (the loan's cash left the till too).
  expense('s1', '2026-07-05', 1_000_000, { category: 'salary' }),
  expense('s2', '2026-07-12', 500_000, { category: 'salary', payment_method: 'card' }),
  expense('s3', '2026-07-14', 300_000, { category: 'salary' }),
  expense('e1', '2026-07-02', 150_000, { category: 'utilities' }),
  expense('e2', '2026-07-10', 90_000, { category: 'internet', payment_method: 'terminal' }),
  expense('e3', '2026-07-10', 25_000, { category: 'repair', payment_method: 'playstation' }),
  expense('e5', '2026-07-16', 800_000, { category: 'equipment', paid_from_reserve: true }),
  expense('e6', '2026-07-18', 70_000, { category: 'cleaning', paid_from_collected: true }),
  expense('e7', '2026-07-20', 250_000, { category: 'equipment', payment_method: 'usd', usd_amount: 20, usd_rate: 12_500 }),
  expense('e4', '2026-07-15', 60_000, { category: 'supplies', payment_source: 'bar' }),
  expense('e8', '2026-07-21', 90_000, { category: 'equipment', payment_source: 'bar', paid_from_reserve: true }),
  expense('e9', '2026-07-22', 40_000, { category: 'supplies', payment_source: 'bar', paid_from_collected: true }),
];

const debts: DashboardDebtRow[] = [
  { id: 'd0', date: '2026-06-20', amount: 400_000, remaining_amount: 0, status: 'paid' },
  { id: 'd1', date: '2026-07-01', amount: 300_000, remaining_amount: 200_000, status: 'partial' },
  { id: 'd2', date: '2026-07-20', amount: 150_000, remaining_amount: 150_000, status: 'unpaid' },
];
const monthDebts = debts.filter((debt) => debt.date >= MONTH.from && debt.date <= MONTH.to);
const debtPayments: (DebtPaymentValueRow & LaterDebtPaymentRow)[] = [
  { debt_id: 'd0', date: '2026-07-02', amount: 400_000, payment_method: 'terminal' },
  { debt_id: 'd1', date: '2026-07-15', amount: 100_000, payment_method: 'cash' },
];

const exchanges: MoneyExchangeRow[] = [
  { id: 'x0', date: '2026-06-15', from_method: 'cash', to_method: 'usd', from_amount: 600_000, to_amount: 50, rate: 12_000, created_at: at('2026-06-15') },
  { id: 'x1', date: '2026-07-10', from_method: 'cash', to_method: 'terminal', from_amount: 50_000, to_amount: 50_000, rate: null, created_at: at('2026-07-10') },
  { id: 'x2', date: '2026-07-10', from_method: 'cash', to_method: 'usd', from_amount: 1_200_000, to_amount: 100, rate: 12_000, created_at: at('2026-07-10') },
];
const monthExchanges = exchanges.filter((row) => row.date >= MONTH.from);
const dollarExpenses = expenseRows.filter((row) => row.payment_method === 'usd');

const reserveEntry = (id: string, extra: Partial<OwnerReserveEntry>): OwnerReserveEntry => ({
  id, club_id: 'club', kind: 'deposit', period_month: '2026-07-01', source: 'game_club', payment_method: 'cash', amount: 0,
  comment: null, collection_date: null, created_by: 'owner', created_at: at(extra.entry_date ?? '2026-07-01'), ...extra,
});
const reserveEntries: OwnerReserveEntry[] = [
  reserveEntry('r1', { period_month: '2026-06-01', entry_date: '2026-06-30', amount: 1_000_000 }),
  reserveEntry('r2', { entry_date: '2026-07-25', payment_method: 'terminal', amount: 500_000 }),
  reserveEntry('r3', { entry_date: '2026-07-25', source: 'bar', payment_method: null, amount: 200_000 }),
  reserveEntry('r4', { entry_date: '2026-07-28', kind: 'return', payment_method: 'card', amount: 100_000 }),
];
const reserveLedger = [...reserveEntries, ...dollarReserveEntries(exchanges, 'club')];
const reserveExpenses: ReservePaidExpense[] = expenseRows.filter(isReservePaidExpense).map((row) => ({
  id: row.id, date: row.date, amount: row.amount, payment_source: row.payment_source ?? null, payment_method: row.payment_method ?? null,
  category: row.category, comment: row.comment, created_at: row.created_at, usd_amount: row.usd_amount, usd_rate: row.usd_rate,
}));
const reserveWithdrawals = [{ id: 'w-reserve', amount: 50_000, comment: null, taken_on: '2026-07-29', created_at: at('2026-07-29') }];

/** The month's moves as get_reserve_moves returns them (162): entries by their day, and dollar exchanges as `usd`. */
const reserveMoves: ReserveMove[] = [
  ...reserveEntries.map((entry) => ({
    date: entry.entry_date ?? entry.period_month, source: entry.source, method: entry.payment_method,
    amount: entry.kind === 'deposit' ? entry.amount : -entry.amount,
  })),
  ...exchanges.filter((row) => row.to_method === 'usd' || row.from_method === 'usd').map((row) => ({
    date: row.date, source: 'game_club' as const, method: 'usd',
    amount: row.to_method === 'usd' ? Number(row.from_amount) : -Number(row.to_amount),
  })),
].filter((move) => move.date >= MONTH.from && move.date <= MONTH.to);

const collectedMove = (id: string, kind: CollectedMoneyMove['kind'], date: string, method: CollectedMoneyMove['method'], amount: number): CollectedMoneyMove => ({
  id, kind, date, method, amount, comment: null, createdBy: 'collector', createdAt: at(date),
});
const collectedMoves: CollectedMoneyMove[] = [
  // June's Game Club money holds nothing in July (it starts each month at zero).
  collectedMove('c0', 'collect', '2026-06-20', 'cash', 999_000),
  collectedMove('c1', 'collect', '2026-07-01', 'cash', 300_000),
  collectedMove('c3', 'collect', '2026-07-10', 'cash', 400_000),
  collectedMove('c3', 'collect', '2026-07-10', 'terminal', 100_000),
  collectedMove('e6', 'expense', '2026-07-18', 'cash', -70_000),
  collectedMove('w-collected', 'withdrawal', '2026-07-29', 'cash', -50_000),
];

/** December's bar moves, with the bar's first day (230) and a collection the day before it, which no balance holds. */
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const barCollectedMoves: CollectedMoneyMove[] = [
  collectedMove('b0', 'collect', '2026-11-30', 'bar', 777_000),
  collectedMove('b1', 'collect', '2026-12-01', 'bar', 200_000),
  collectedMove('b2', 'expense', '2026-12-22', 'bar', -40_000),
];

// --- Each surface's figures, computed the way that surface computes them today. ---

/** Dashboard, Telegram's month totals and Financial Analysis. */
const dashboard = calculateDashboardTotals(cashRows, stockRows, purchaseRows, expenseRows, [], monthDebts, debtPayments, debts, reserveMoves, shortageSalaryRows);
const analysis = analysisTotals({ cashRows, stockRows, purchaseRows, expenseRows, debtRows: monthDebts, debtPaymentRows: debtPayments, reserveMoves, shortageSalaryRows });
/** Daily and Monthly Report, Daily Cash. */
const report = calculateFinancialReportTotals({
  manualIncome: cashRows.reduce((sum, row) => sum + calculateManualIncome(row), 0),
  debtIncome: sumDebtIncome(monthDebts),
  stockRows,
  purchaseRows,
  expenseRows,
  reserveMoves,
  shortageSalaryRows,
});
/** Reports, the assistant and the money-details pages. */
const moneyReport = buildMoneyReport(
  cashRows.map((row) => ({ ...row })),
  expenseRows.map((row) => ({ ...row })),
  debtPayments,
  stockRows,
  purchaseRows,
  monthExchanges,
  reserveMoves,
  [],
  // The debts written in the month: each day's income and "On debt" (D8).
  monthDebts,
);
/** Telegram's "money of the month". */
const telegramMonth = summarizeMonthMoney({
  month: '2026-07',
  cashRows,
  expenseRows,
  debtPaymentRows: debtPayments,
  exchangeRows: monthExchanges,
  reserveMoves,
});
const reserveToday = reserveHoldingsOn(
  { reserveEntries: reserveLedger, reserveExpenses, exchangeRows: exchanges, dollarExpenses, reserveWithdrawals },
  TODAY,
);
const monthCollectedMoves = collectedMovesWithin(collectedMoves, MONTH);
/** Telegram: the month's own moves, with its own month money per method. */
const telegramWhereabouts = buildMoneyWhereabouts({ day: TODAY, left: telegramMonth.byMethod, collectedMoves: monthCollectedMoves, reserve: reserveToday }).summary!;
/** Reports: every move read (they reach back before the month), with its method cards. */
const reportsWhereabouts = buildMoneyWhereabouts({ day: TODAY, left: moneyLeftByMethod(moneyReport.paymentMethods), collectedMoves });
const reportsCollectedNow = reportsWhereabouts.collectedByMethod;
const reportsKassa = reportsWhereabouts.tillByMethod;
const collectedPage = buildCollectedView(collectedMoves, { range: MONTH, businessToday: TODAY }).summary;
const reportsBarCollected = buildMoneyWhereabouts({ day: DECEMBER.to, left: moneyLeftByMethod(moneyReport.paymentMethods), collectedMoves: barCollectedMoves }).collectedByMethod.bar;
const collectedPageBar = buildCollectedView(barCollectedMoves, { range: DECEMBER, businessToday: DECEMBER.to }).summary.held.bar;
const sumOf = (values: object) => (Object.values(values) as number[]).reduce((sum, value) => sum + value, 0);
const sumDebts = (rows: readonly { remaining_amount: number }[]) => rows.reduce((sum, row) => sum + row.remaining_amount, 0);
const daySummaries = [...new Set([...cashRows, ...stockRows, ...expenseRows, ...monthDebts, ...debtPayments].map((row) => row.date))]
  .map((date) => buildDashboardDaySummary({ cashRows, stockRows, expenseRows, debtRows: monthDebts, debtPaymentRows: debtPayments, shortageSalaryRows }, date));

const AGREEMENTS: { figure: string; values: Record<string, number> }[] = [
  {
    figure: 'Game Club income (collections + new debts)',
    values: {
      dashboard: dashboard.gameClubIncome,
      analysis: analysis.gameClubIncome,
      reports: report.gameClubIncome,
      dashboardDays: daySummaries.reduce((sum, day) => sum + day.gameClub.income, 0),
      // Reports' days count the debts written too (D8).
      moneyReportDays: moneyReport.days.reduce((sum, day) => sum + day.income, 0),
    },
  },
  {
    figure: 'Game Club expenses (every one the Bar did not pay)',
    values: { dashboard: dashboard.gameClubExpenses, analysis: analysis.gameClubExpenses, reports: report.gameClubExpenses, moneyReport: moneyReport.gameClubAllExpenses, dashboardDays: daySummaries.reduce((sum, day) => sum + day.gameClub.expenses, 0) },
  },
  {
    figure: 'Game Club profit',
    values: { dashboard: dashboard.gameClubProfit, analysis: analysis.gameClubProfit, reports: report.gameClubProfit, dashboardDays: daySummaries.reduce((sum, day) => sum + day.gameClub.profit, 0) },
  },
  {
    figure: 'Game Club money collected (collections + debt payments)',
    values: {
      dashboard: dashboard.gameClubIncome - dashboard.debtIncome + dashboard.debtPaymentsCollected,
      moneyReport: moneyReport.totalCollected,
      // The days' money received, on the Dashboard's day sheets and Reports' days (D8).
      dashboardDays: daySummaries.reduce((sum, day) => sum + day.gameClub.received, 0),
      moneyReportDays: moneyReport.days.reduce((sum, day) => sum + day.received, 0),
    },
  },
  {
    figure: 'Game Club money left',
    values: { dashboard: dashboard.gameClubMoneyLeft, analysis: analysis.gameClubMoneyLeft, moneyReport: moneyReport.gameClubLeft, telegramByMethod: sumOf(telegramMonth.byMethod) },
  },
  ...(['cash', 'terminal', 'card', 'playstation'] as const).map((method) => ({
    figure: `Game Club money left: ${method}`,
    values: { moneyReport: moneyReport.paymentMethods[method].left, telegram: telegramMonth.byMethod[method] },
  })),
  {
    figure: 'Bar sales',
    values: { dashboard: dashboard.barSales, analysis: analysis.barSales, reports: report.barSales, moneyReport: moneyReport.barSales, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.sales, 0) },
  },
  {
    figure: 'Bar cost of goods sold',
    values: { dashboard: dashboard.barCost, reports: report.barCost, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.cost, 0) },
  },
  {
    figure: 'Bar expenses',
    values: { dashboard: dashboard.barExpenses, reports: report.barExpenses, moneyReport: moneyReport.barExpenses, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.expenses, 0) },
  },
  {
    figure: 'Bar cost charged to staff (shortages)',
    values: { dashboard: dashboard.barChargedToStaff, analysis: analysis.barChargedToStaff, reports: report.barChargedToStaff, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.chargedToStaff, 0) },
  },
  {
    figure: 'Shortages repaid from bar salaries',
    values: { dashboard: dashboard.barSalaryRepaidShortages, analysis: analysis.barSalaryRepaidShortages, reports: report.barSalaryRepaidShortages, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.salaryRepaidShortages, 0) },
  },
  {
    figure: 'Shortages repaid from Game Club salaries',
    values: { dashboard: dashboard.gameClubSalaryRepaidShortages, analysis: analysis.gameClubSalaryRepaidShortages, reports: report.gameClubSalaryRepaidShortages, dashboardDays: daySummaries.reduce((sum, day) => sum + day.gameClub.salaryRepaidShortages, 0) },
  },
  {
    figure: 'Bar profit',
    values: { dashboard: dashboard.barProfit, analysis: analysis.barProfit, reports: report.barProfit, dashboardDays: daySummaries.reduce((sum, day) => sum + day.bar.profit, 0) },
  },
  {
    figure: 'Stock purchases taken off bar money',
    values: { dashboard: dashboard.stockPurchaseCost, reports: report.stockPurchaseCost, moneyReport: moneyReport.barPurchases },
  },
  {
    figure: 'Bar money left',
    values: { dashboard: dashboard.barIncome, analysis: analysis.barIncome, reports: report.barCashLeft, moneyReport: moneyReport.barLeft },
  },
  ...['2026-06-30', '2026-07-10', TODAY].map((asOf) => ({
    figure: `Debts open at the end of ${asOf}`,
    values: {
      dashboard: sumDebts(debtsOpenAsOf(debts, debtPayments, asOf)),
      telegram: calculateOutstandingDebtsAsOf(debts, debtPayments, asOf),
    },
  })),
  {
    // Decision D7 (14 Dec 2026): a debt counts once, however often its row is read (`oncePerDebt`).
    figure: 'Debts open when the rows repeat a debt',
    values: {
      dashboard: sumDebts(debtsOpenAsOf([debts[1], debts[1], debts[2]], [], TODAY)),
      telegram: calculateOutstandingDebtsAsOf([debts[1], debts[1], debts[2]], [], TODAY),
    },
  },
  {
    figure: 'Debts open today',
    values: { dashboardHeadline: dashboard.activeDebts, debtsOpenAsOf: sumDebts(debtsOpenAsOf(debts, debtPayments, TODAY)) },
  },
  {
    figure: 'Reserve sums held today',
    values: {
      reservePage: reserveSumsHeld(reserveBalances(reserveLedger, reserveExpenses, reserveWithdrawals)),
      dashboardAndTelegram: reserveToday.sums,
    },
  },
  {
    figure: 'Reserve dollars held today',
    values: {
      dashboardAndTelegram: reserveToday.usd,
      heldDollars: heldDollars(exchanges, dollarExpenses),
      dollarsForMonth: dollarsForMonth(exchanges, '2026-07', dollarExpenses).heldUsd,
      reportsPeriodEnd: dollarsHeldAtPeriodEnd(exchanges.filter((row) => row.date < MONTH.from), [], moneyReport.usd),
    },
  },
  {
    figure: 'Game Club collected money held today',
    values: { reports: reportsCollectedNow.total, collectedPage: collectedPage.held.total, telegram: telegramWhereabouts.collected },
  },
  {
    figure: 'Bar collected money held at the end of December',
    values: { reports: reportsBarCollected, collectedPage: collectedPageBar },
  },
  {
    figure: 'Game Club till (with the admin) today',
    values: { reports: reportsKassa.total, telegram: telegramWhereabouts.kassa },
  },
];

describe('cross-surface agreement, level 1 (July 2026)', () => {
  it('the fixture carries the boundary days as each formula reads them', () => {
    // 2026-07-01's 120 000 purchase is before the deduction start; 07-02 and 07-20 count.
    expect(report.stockPurchaseCost).toBe(450_000);
    // The bar's first day sells into bar money.
    expect(report.barSales).toBe(1_747_000);
    expect(report.gameClubIncome).toBe(5_450_000);
    expect(report.gameClubExpenses).toBe(3_185_000);
    // 1 747 000 sales - 450 000 stock - 100 000 bar-paid (not the reserve's 90 000) - 200 000 into the reserve.
    expect(report.barCashLeft).toBe(997_000);
    // 5 000 000 + 500 000 debt payments - 2 135 000 till-and-collected expenses - 1 600 000 into the reserve.
    expect(moneyReport.gameClubLeft).toBe(1_765_000);
    expect(reserveToday).toEqual({ sums: 660_000, usd: 130 });
    expect(reportsCollectedNow).toMatchObject({ total: 680_000, bar: 0 });
    // 200 000 collected on the bar's first day less the 40 000 it paid; 30 November's is in no balance.
    expect(reportsBarCollected).toBe(160_000);
    // The charge credit is shown, not taken again (the row's cost is net); the repaid shortages lower
    // profit only: 437 000 + 180 000 + 180 000 - 200 000 bar expenses (reserve's 90 000 included) - 18 000.
    expect(report.barChargedToStaff).toBe(30_000);
    expect(report.barCost).toBe(950_000);
    expect(report.barProfit).toBe(1_747_000 - 950_000 - report.barExpenses - 18_000);
    expect(report.gameClubProfit).toBe(5_450_000 - 3_185_000 - 12_000);
  });

  it.each(AGREEMENTS)('$figure', ({ values }) => {
    const [first] = Object.values(values);
    expect(values).toEqual(Object.fromEntries(Object.keys(values).map((surface) => [surface, first])));
  });
});

/**
 * Decision D6 (14 Dec 2026): a month whose bar costs have fractions of a tiyin.
 * Each surface rounds the month once over all its rows; the Monthly Report's
 * day rows are rounded per day and their column can be a tiyin off its total
 * (MR-R06), so its total is not the days added up.
 */
describe('D6: the month is rounded once on every surface, with sub-tiyin bar costs', () => {
  const days = ['2026-07-02', '2026-07-03', '2026-07-04'];
  const fractionStock: StockCountRow[] = days.map((date) => ({ date, bar_income: 5_000, bar_cost: 3_333.3333333333, bar_profit: 1_666.6666666667, sold_quantity: 3 }));
  const fractionPurchases: StockPurchaseCostRow[] = days.map((date) => ({ date, quantity: 3, cost_price: 333.3349 }));
  const fractionExpenses: ExpenseRow[] = [expense('fb1', '2026-07-03', 1_000.2474, { payment_source: 'bar' }), expense('fb2', '2026-07-04', 1_000.2474, { payment_source: 'bar' })];
  const noRows = { cashRows: [], debtRows: [] };
  const monthlyReport = buildMonthlyReport({ ...noRows, stockTotalRows: fractionStock, purchaseRows: fractionPurchases, expenseRows: fractionExpenses }, [], []);
  const monthly = monthlyReport.totals;
  const dashboardMonth = calculateDashboardTotals([], fractionStock, fractionPurchases, fractionExpenses, [], []);
  const reportsMonth = buildMoneyReport([], fractionExpenses, [], fractionStock, fractionPurchases);
  const analysisMonth = analysisTotals({ cashRows: [], stockRows: fractionStock, purchaseRows: fractionPurchases, expenseRows: fractionExpenses, debtRows: [], debtPaymentRows: [], reserveMoves: [] });

  it('the Monthly Report, the Dashboard and Reports show one month', () => {
    expect({
      barCost: { monthlyReport: monthly.barCost, dashboard: dashboardMonth.barCost },
      barProfit: { monthlyReport: monthly.barProfit, dashboard: dashboardMonth.barProfit, analysis: analysisMonth.barProfit },
      barCashLeft: { monthlyReport: monthly.barCashLeft, dashboard: dashboardMonth.barIncome, analysis: analysisMonth.barIncome, reports: reportsMonth.barLeft },
      barExpenses: { monthlyReport: monthly.barExpenses, dashboard: dashboardMonth.barExpenses, reports: reportsMonth.barExpenses },
      stockPurchaseCost: { monthlyReport: monthly.stockPurchaseCost, dashboard: dashboardMonth.stockPurchaseCost, reports: reportsMonth.barPurchases },
    }).toEqual({
      // 10 000.00 (each day 3 333.33: the days add to 9 999.99).
      barCost: { monthlyReport: 10_000, dashboard: 10_000 },
      // 15 000 - 10 000 - 2 000.4948 = 2 999.5052.
      barProfit: { monthlyReport: 2_999.51, dashboard: 2_999.51, analysis: 2_999.51 },
      // 15 000 - 3 000.0141 - 2 000.4948 = 9 999.4911 (the days add to 9 999.50).
      barCashLeft: { monthlyReport: 9_999.49, dashboard: 9_999.49, analysis: 9_999.49, reports: 9_999.49 },
      // 2 000.4948 (each day 1 000.25: the days add to 2 000.50).
      barExpenses: { monthlyReport: 2_000.49, dashboard: 2_000.49, reports: 2_000.49 },
      // 3 000.0141 (each day 1 000.00: the days add to 3 000.00).
      stockPurchaseCost: { monthlyReport: 3_000.01, dashboard: 3_000.01, reports: 3_000.01 },
    });
  });

  it("the Monthly Report's day rows, rounded per day, add up to a tiyin off its total (MR-R06)", () => {
    const column = (key: 'barCost' | 'barCashLeft' | 'barExpenses' | 'stockPurchaseCost') =>
      Math.round(monthlyReport.days.reduce((sum, day) => sum + day[key], 0) * 100) / 100;
    expect({ barCost: column('barCost'), barCashLeft: column('barCashLeft'), barExpenses: column('barExpenses'), stockPurchaseCost: column('stockPurchaseCost') })
      .toEqual({ barCost: 9_999.99, barCashLeft: 9_999.5, barExpenses: 2_000.5, stockPurchaseCost: 3_000 });
  });
});

// --- Known differences: real disagreements today, each waiting on an owner decision. ---

const salaryEntry = (id: string, date: string, amount: number, extra: Partial<SalaryEntry>): SalaryEntry => ({
  id, employee_id: 'employee-1', date, kind: 'payment', amount, comment: 'July', payment_method: 'cash', payment_source: 'game_club', created_at: at(date), ...extra,
});
const salaryEntries: SalaryEntry[] = [
  salaryEntry('se1', '2026-07-05', 1_000_000, {}),
  salaryEntry('se2', '2026-07-12', 500_000, { is_advance: true, payment_method: 'card' }),
  salaryEntry('se3', '2026-07-14', 300_000, { is_loan: true }),
  // Paid back from salary: no cash moves and no expense, but it counts as salary paid.
  salaryEntry('se4', '2026-07-28', 100_000, { kind: 'loan_repayment', loan_repaid_from: 'salary', payment_method: null }),
];
const salaryEmployee: SalaryEmployee = { id: 'employee-1', club_id: 'club', name: 'Employee', job_title: 'Admin', joined_on: '2026-07-01' };
const salaryRate: SalaryRate = { id: 'rate-1', employee_id: 'employee-1', effective_date: '2026-07-01', salary_type: 'monthly', amount: 3_000_000, kpi_percent: 0, active: true };
/**
 * The Salaries page's month (V1): earned, paid and cash out, each named once.
 * The KPI's profit base against Owner Profit's earned needs the
 * `get_salary_profit_snapshot` and owner-money RPCs, so it waits for the level-2 harness.
 */
const salaryMonth = buildSalaryOverview(
  { ...EMPTY_SALARY_LEDGER, employees: [salaryEmployee], rates: [salaryRate], entries: salaryEntries },
  { throughDate: TODAY },
).club.monthSalary;

const exchangeDay = '2026-07-10';
const inventoryProducts: ProductValueRow[] = [
  { current_stock: 8, cost_price: 10_000 },
  { current_stock: 30, cost_price: 5_000 },
];
const inventoryCounts: InventorySnapshotRow[] = [
  { product_id: 'cola', date: '2026-07-30', closing_stock: 10, cost_price: 10_000 },
  { product_id: 'chips', date: '2026-07-30', closing_stock: 25, cost_price: 5_000 },
];
const dashboardDay = (date: string) => daySummaries.find((day) => day.date === date)!;
const reportsDay = (date: string) => moneyReport.days.find((day) => day.date === date)!;

describe('closed decisions (docs/plans/close-known-differences.md)', () => {
  it("D1: Telegram's salaries are the Salaries page's paid, the loan on its own line; with the repayment from salary they make the cash out", () => {
    const telegram = summarizeMonthMoney({
      month: '2026-07', cashRows, expenseRows, debtPaymentRows: debtPayments, exchangeRows: monthExchanges, reserveMoves,
      salaryMonth: { paid: salaryMonth.paid, loans: salaryMonth.loans },
    });
    // 1 000 000 paid + 500 000 advance + 100 000 loan repaid from salary; the 300 000 loan apart.
    expect({ salaries: telegram.salaries, loans: telegram.loans }).toEqual({ salaries: 1_600_000, loans: 300_000 });
    expect({ paid: salaryMonth.paid, loans: salaryMonth.loans }).toEqual({ paid: 1_600_000, loans: 300_000 });
    // The cash out is no surface's "salaries" any more: every salary expense, the loan too, not the repayment.
    expect(salaryMonth.cashOut).toBe(salaryCashOutForMonth(expenseRows, '2026-07'));
    expect(salaryMonth.cashOut).toBe(salaryMonth.paid + salaryMonth.loans - 100_000);
    // Earned is a third meaning: the month's accrual, never shown as either.
    expect(salaryMonth.earned).toBe(3_000_000);
    // A salary ledger that could not be read shows no salary line rather than 0.
    expect(telegramMonth.salaries).toBeUndefined();
  });

  it("D2: Reports' day and Telegram's (and the owner bot's) day are one function, the exchange day too", () => {
    for (const day of moneyReport.days) {
      const telegram = calculateGameClubDayByPaymentMethod(day.date, cashRows, expenseRows, debtPayments, monthExchanges);
      expect({ date: day.date, cash: day.cash, terminal: day.terminal, card: day.card, playstation: day.playstation }).toEqual({
        date: day.date, cash: telegram.cash.net, terminal: telegram.terminal.net, card: telegram.card.net, playstation: telegram.playstation.net,
      });
    }
    const exchangeDayFlows = calculateGameClubDayByPaymentMethod(exchangeDay, cashRows, expenseRows, debtPayments, monthExchanges);
    const exchanged = exchangeNetByMethod(monthExchanges.filter((row) => row.date === exchangeDay));
    expect(exchangeDayFlows.cash.exchanged).toBe(exchanged.cash);
    expect(exchangeDayFlows.terminal.exchanged).toBe(exchanged.terminal);
    expect(exchangeDayFlows.cash.net).toBe(exchangeDayFlows.cash.moneyIn - exchangeDayFlows.cash.moneyOut + exchangeDayFlows.cash.exchanged!);
  });

  it("D8: a day's income and money received are one figure each on the Dashboard's day sheet and Reports' day", () => {
    // 1 July: the 300 000 debt written is income, not money in; 2 July: the 400 000 paid back is money in, not income.
    for (const date of ['2026-07-01', '2026-07-02']) {
      const dashboardFigures = { income: dashboardDay(date).gameClub.income, received: dashboardDay(date).gameClub.received };
      expect(dashboardFigures).toEqual({ income: reportsDay(date).income, received: reportsDay(date).received });
    }
    expect(dashboardDay('2026-07-01').gameClub.income - dashboardDay('2026-07-01').gameClub.received).toBe(300_000);
    expect(reportsDay('2026-07-01').debtsWritten).toBe(300_000);
    expect(dashboardDay('2026-07-02').gameClub.received - dashboardDay('2026-07-02').gameClub.income).toBe(400_000);
    expect(dashboardDay('2026-07-02').gameClub.debtsPaidBack).toBe(400_000);
    // Every day either view has: a day Reports does not list (a stock count alone) has neither figure.
    const dates = new Set([...daySummaries, ...moneyReport.days].map((day) => day.date));
    for (const date of dates) {
      const sheet = buildDashboardDaySummary({ cashRows, stockRows, expenseRows, debtRows: monthDebts, debtPaymentRows: debtPayments }, date).gameClub;
      const reports = moneyReport.days.find((day) => day.date === date) ?? { income: 0, received: 0 };
      expect({ date, income: sheet.income, received: sheet.received }).toEqual({ date, income: reports.income, received: reports.received });
    }
  });

  it('D3: the stock value is live in the running month and the last closing counts in a past month, on the Dashboard and in Telegram', () => {
    const live = calculateInventoryValue(inventoryProducts);
    const counted = calculateInventoryValueFromLatestStockCounts(inventoryCounts, TODAY);
    expect(live - counted).toBe(5_000);
    // July seen in July (the Dashboard's month, a July report sent in July).
    expect(inventoryValueOn({ asOf: TODAY, businessToday: TODAY, products: inventoryProducts, rows: inventoryCounts })).toBe(live);
    // July seen from August (the Dashboard's last month, the report on 31 July sent on 1 August).
    expect(inventoryValueOn({ asOf: TODAY, businessToday: '2026-08-01', products: inventoryProducts, rows: inventoryCounts })).toBe(counted);
  });
});
