import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatasetLoader } from '@/lib/assistant/loaders';
import { barMoneyNowFigures, barTillBreakdown } from '@/lib/calculations/barTillBreakdown';
import type { BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { COLLECTED_METHODS, type CollectionBalances } from '@/lib/calculations/collectedMoney';
import { buildDashboardDataFromSnapshot, getDashboardSnapshotRanges } from '@/lib/calculations/dashboardSnapshot';
import { buildDashboardDaySummary } from '@/lib/calculations/dashboardDay';
import { isMoneyDay } from '@/lib/calculations/closeoutDays';
import { buildDebtsPeriodView } from '@/lib/calculations/debtPeriod';
import { buildDebtsView, calculateOutstandingDebtsAsOf, debtsOpenAsOf } from '@/lib/calculations/debtsView';
import { buildFinancialAnalysis, ledgersInRange, type FinancialAnalysis } from '@/lib/calculations/financialAnalysis';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import { buildClubMoney } from '@/lib/calculations/clubMoney';
import { buildBarMoneyDetails, type MoneyDetails } from '@/lib/calculations/moneyDetails';
import { summarizeMoneyDetailRows } from '@/lib/calculations/moneyDetailsSummary';
import { moneySourceHeld, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import { buildCollectedView, buildPeriodMoneyWhereabouts, type MoneyWhereaboutsView } from '@/lib/calculations/moneyWhereaboutsView';
import { barShareReadDates, collectedHeldByLine, collectedHeldForMonth, type CollectedHeldByLine } from '@/lib/calculations/ownerWithdrawalPools';
import type { MonthlyReport, MonthlyReportTotals } from '@/lib/calculations/monthlyReport';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import type { ProductSalesRow } from '@/lib/calculations/productSales';
import { summarizePurchaseSpending, type PurchaseSpendingSummary } from '@/lib/calculations/purchaseHistory';
import { buildOwnerProfitHistory, buildOwnerProfitMonth, type OwnerProfitHistory, type OwnerProfitMonth } from '@/lib/calculations/ownerProfitView';
import { withdrawnBySourceForMonth } from '@/lib/calculations/ownerProfitSnapshot';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { fetchSalaryLedger } from '@/lib/repositories/salaries';
import { fetchAnalysisLedgers } from '@/lib/supabase/analysisLedgers';
import { fetchBarTillBreakdown } from '@/lib/supabase/barTillBreakdown';
import { fetchCommandSearchData } from '@/lib/supabase/commandSearch';
import { fetchDashboardSnapshot } from '@/lib/supabase/dashboardSnapshot';
import { purchaseHeld } from '@/lib/calculations/purchaseMoneySource';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { salaryPaymentHeld } from '@/lib/salaryPaidFrom';
import { salaryPaymentCap } from '@/lib/calculations/salaries';
import type { SalaryEmployeeFigures } from '@/lib/calculations/salaryOverview';
import type { DailyFinanceReportInput } from '@/lib/telegram/dailyFinanceReport';
import { openOwnerBotDay, type OwnerBotDayState } from '@/lib/telegram/ownerBot/actions';
import { fetchOwnerBotDayOn } from '@/lib/telegram/ownerBot/day';
import type { OwnerBotDay } from '@/lib/telegram/ownerBot/texts';
import { buildDailyFinanceTelegramReport } from '@/lib/telegram/sendDailyFinanceReport';
import { loadBarSummary, loadBarTillBridge, type ClubBarSummary, type BarMoneyNow } from './bar';
import { loadDailyReport, loadMonthlyReport, type ClubDailyReport } from './clubMoney';
import { loadDebtPaymentsAfter, loadDebts, loadDebtsAsOf, type DebtsAsOfRows } from './debts';
import { loadProductSales, loadPurchaseSpendingRows } from './inventory';
import { loadBarMoneyDetails } from './moneyDetails';
import { loadMoneyReport, withMoneyReportAuthors } from './moneyReport';
import { loadMoneySourceHoldings } from './moneySources';
import { loadOwnerProfit } from './ownerProfit';
import { loadBarShareReads, loadBarTillNow, loadCollectedMoney, readMoneyWhereabouts } from './moneyWhereabouts';
import { loadReserve, loadReserveSumsOn, type ClubReserve } from './reserve';
import { loadSalaryEmployeeFiguresToday, loadSalaryOverview } from './salaries';
import { BUSINESS_DATE, MONTH, OWNER_TELEGRAM_ID, RANGE, startAgreementClub, type AgreementClub } from './__tests__/agreementClub';

/**
 * Level 2 of the cross-surface agreement test (docs/plans/unified-repositories-use-cases.md, 3.6).
 * Level 1 (src/lib/calculations/agreement.test.ts) holds the formulas to one
 * number on in-memory rows; this holds the surfaces' real entry points to one
 * number on one club in PGlite with every migration, read through supabase-js,
 * RLS and the RPCs: a page or the Telegram report that reads a figure some
 * other way fails here even when every formula agrees. Each surface is read by
 * the functions it calls itself: Reports' `loadReport` calls `loadMoneyReport`
 * and then `withMoneyReportAuthors`, the assistant's money dataset
 * `loadMoneyReport` alone with Reports' options but no debts written (through `createDatasetLoader`, D4), the Dashboard
 * `fetchDashboardSnapshot` and `buildDashboardDataFromSnapshot`, Salaries
 * `loadSalaryOverview`, Owner Profit `loadOwnerProfit` (its month through
 * `buildOwnerProfitMonth`, its History tab `withdrawnBySourceForMonth`),
 * Financial Analysis' owner money `buildOwnerProfitHistory` over the same
 * read, Telegram
 * `buildDailyFinanceTelegramReport`, the Monthly Report `loadMonthlyReport` (the
 * page's own use case: its rows and reserve moves, one
 * `calculateFinancialReportTotals` per day for its rows and one over the whole
 * month for its totals, D6) and the Daily
 * Report `loadDailyReport` for each of the month's days. The reserve: the
 * Dashboard, Telegram, the Reserve page and the assistant's outlook
 * `loadReserve` (a failed read rejects on each, D5), Owner Profit's card `buildReserveView` over
 * its own `loadOwnerProfit` read, Reports (and the expense form)
 * `loadReserveSumsOn`, the database's two balance RPCs. Collected money and
 * the till: Reports' "Where the money is" (`readMoneyWhereabouts` and
 * `buildPeriodMoneyWhereabouts` over its `loadMoneyReport`, for the month and
 * for a span that starts mid-month), the Collected page (`loadCollectedMoney`,
 * `buildCollectedView`), Telegram's whereabouts, the balances RPC as the
 * Collect, expense and salary forms read it (`fetchCollectionBalances`,
 * `moneySourceHeld`), Owner Profit's collected lines (`collectedHeldForMonth`
 * with `loadBarShareReads`), the bar till breakdown and the owner money bot's
 * /today. Debts still owed: the Dashboard (its total, its debtors list, and
 * December seen from January through `debtsOpenAsOf`), the Debts page
 * (`loadDebts`, `buildDebtsView`, its dated card over `loadDebtPaymentsAfter`),
 * the command palette (`fetchCommandSearchData`), the assistant's debts table
 * and Telegram (`loadDebtsAsOf` with the service client), a debt counted once
 * however often it is read (D7). A day's income and money received: the
 * Dashboard's day sheet and Reports' day, on the day a debt was written and the
 * day part of it was paid back (D8: one day function, `dayIncomeAndReceived`). The bar stock: the stock value at December's end on the Dashboard
 * (December seen from January, and January's "last month" comparison) and
 * in Telegram, and the running month's live value on the Dashboard and in
 * Telegram (D3: one basis rule, `inventoryValueOn`); units sold,
 * sales and cost of goods per product as Products and Stock Purchase read them
 * (`loadProductSales`) and as the assistant's product_sales table gives them;
 * stock purchases on Stock Purchase (`loadPurchaseSpendingRows`,
 * `summarizePurchaseSpending`) for the month and for a day, against Reports,
 * the Dashboard, the Monthly and Daily Report and Telegram's day; low stock on
 * the Dashboard, in Telegram and in the assistant's stock table. A day's
 * payment lines and bar sales: the owner money bot's day message
 * (`fetchOwnerBotDayOn`, the service client), Telegram's "Оплаты за день", the
 * Daily Report and the Dashboard's day sheet, each method's net Reports' day
 * (D2: the day's exchanges counted). The month's salaries: the Salaries page's
 * paid and loans, and Telegram's "Зарплаты за месяц" and loans line (D1).
 * The bar (docs/plans/one-bar-use-case.md): bar profit, bar left for the
 * month and "In the bar till now" from the one use case (`loadBarSummary`)
 * against every surface that shows them, the bar money details page
 * (`loadBarMoneyDetails`, its headline as the page shows it) and Financial
 * Analysis (`fetchAnalysisLedgers`, `buildFinancialAnalysis`) among them, its
 * bridge from profit to money left, and its bridge from the month's bar left to
 * the till now, ending in Reports' card; and bar money taken in the month, on
 * the Collected page's bar card and in its own summary. Last, bar profit
 * carried over from November (234): in every bar till and in no other figure.
 * A page's own rendering is not run.
 *
 * The club and its December are in __tests__/agreementClub.ts; one of its
 * products costs a fraction of a sum, so figures are compared to the tiyin
 * (`shown`); the money figures that add the month in one pass are rounded to
 * it themselves (D6). The owner's decisions D1 to D9 (section 5 of the plan,
 * closed by docs/plans/close-known-differences.md) are agreements here and in
 * "closed decisions"; what differs by definition (B1) is pinned in
 * BY_DESIGN_DIFFERENCES.
 */

const telegramInputs: DailyFinanceReportInput[] = [];
// Telegram's figures are what it hands the image renderer; the PNGs themselves are not under test.
vi.mock('@/lib/telegram/dailyFinanceReportImage', () => ({
  renderDailyFinanceReportPng: vi.fn(async (input: DailyFinanceReportInput) => {
    telegramInputs.push(input);
    return null;
  }),
  renderMonthlyFinanceReportPng: vi.fn(async () => null),
  renderForecastReportPng: vi.fn(async () => null),
  renderStockAdjustmentsReportPng: vi.fn(async () => null),
}));

/** The day 360 000 cash went into dollars (D2: every day line counts it, as Reports does) and the collect day. */
const EXCHANGE_DAY = '2026-12-10';
/** The day 70 000 of collected money paid a cleaning bill (D4: the assistant's day reads it as Reports' does). */
const COLLECTED_SPEND_DAY = '2026-12-21';
/** A day before the cleaning bill, the salary (25 December) and the loan (26 December): B1. */
const EARLIER_DAY = '2026-12-20';
/** The day 30 Chips were bought at 2 333.33 (69 999.90): a day's stock purchases. */
const PURCHASE_DAY = '2026-12-04';
/** The day the 300 000 debt was written (no other record that day), and the day 100 000 of it was paid back (nothing else either) (D8). */
const DEBT_DAY = '2026-12-08';
const DEBT_PAYMENT_DAY = '2026-12-14';

interface Surfaces {
  reports: MoneyReport;
  assistantReport: MoneyReport;
  assistantMoney: Record<string, unknown>[];
  assistantSummary: Record<string, unknown>[];
  dashboard: NonNullable<ReturnType<typeof buildDashboardDataFromSnapshot>>['totals'];
  salaryMonth: Awaited<ReturnType<typeof loadSalaryOverview>>['club']['monthSalary'];
  kpiBase: Awaited<ReturnType<typeof fetchSalaryLedger>>['monthlyProfit'][number];
  ownerMonth: Awaited<ReturnType<typeof loadOwnerProfit>>['balancesByMonth'][string];
  /** Owner Profit's December as the page shows it (`buildOwnerProfitMonth` with its collected money). */
  ownerProfit: OwnerProfitMonth;
  /** Owner Profit's History tab: December's month-profit withdrawals per side. */
  ownerHistoryTab: Record<'game_club' | 'bar', number>;
  /** Financial Analysis' owner money through December (`buildOwnerProfitHistory`). */
  analysisOwner: OwnerProfitHistory;
  telegram: DailyFinanceReportInput;
  telegramExchangeDay: DailyFinanceReportInput;
  monthlyReport: MonthlyReportTotals;
  monthlyDays: MonthlyReport['days'];
  /** The Daily Report of each Monthly Report row's date, in the same order. */
  dailyReports: ClubDailyReport[];
  /** The Dashboard's Reserve card (useReserve) for the running month. */
  dashboardReserve: ClubReserve;
  /** The Reserve page (useReserve). */
  reservePage: ClubReserve;
  /** Owner Profit's Reserve card: buildReserveView over the ledgers its loadOwnerProfit read carries. */
  ownerProfitReserve: ReturnType<typeof buildReserveView>;
  /** The assistant's outlook (its reserveSums row). */
  assistantOutlook: Record<string, unknown>[];
  /** Reports' "In the reserve" on the business today (get_owner_reserve_balances, also the expense form's read). */
  reportsReserveToday: number | null;
  /** Reports' "In the reserve" for the same day seen from a later business today (get_owner_reserve_sums_on, 195). */
  reportsReserveOnTheDay: number | null;
  /** D5: what the Reserve page's read and the Dashboard's (counted at another day) do when the reserve-purchase read fails. */
  reservePageOnFailedRead: unknown;
  dashboardOnFailedRead: unknown;
  /** Reports' "Where the money is" for the month (it reaches today: the period's own cards and moves). */
  reportsWhereabouts: MoneyWhereaboutsView;
  /** The same for 15-31 December: the till's balance is read from the 1st of the month. */
  reportsWhereaboutsMidMonth: MoneyWhereaboutsView;
  /** Reports and the Collected page in January, with December's collected bar money carried over (13 January). */
  reportsWhereaboutsJanuary: MoneyWhereaboutsView;
  collectedPageJanuary: ReturnType<typeof buildCollectedView>;
  /** Reports' "Bar money now": the bar till today, collected bar money and the shortfall. */
  reportsBarMoney: BarMoneyNow;
  /** Its till, "In the bar till now" everywhere else. */
  reportsBarTill: number | null;
  /** The bar money details page's "In the bar till now" line (`loadBarTillNow`). */
  barMoneyDetailsTillNow: number | null;
  /** The Collected page's held card for December. */
  collectedPage: ReturnType<typeof buildCollectedView>;
  /** get_collection_balances on the business today: the Collect form, the forms' "Paid from" limits, Owner Profit. */
  balances: CollectionBalances;
  /** The expense form's holdings (useMoneySourceHoldings' three reads). */
  expenseForm: MoneySourceHoldings;
  /** Owner Profit's collected money of December's lines (`collectedHeldForMonth`). */
  ownerProfitCollected: CollectedHeldByLine;
  /** Reports' bar till breakdown sheet (get_bar_till_breakdown). */
  barTillLines: ReturnType<typeof barTillBreakdown>;
  /** The owner money bot's /today (owner_bot_today). */
  ownerBot: OwnerBotDayState;
  /** An earlier day (B1): Reports for 1-20 December, the balances RPC and the owner bot on 20 December. */
  reportsWhereaboutsEarlierDay: MoneyWhereaboutsView;
  balancesEarlierDay: CollectionBalances;
  ownerBotEarlierDay: OwnerBotDayState;
  /** The owner bot's day message (`fetchOwnerBotDayOn`, the service client, slice 8b): its per-method day lines and bar sales, on the purchase day and on the exchange day. */
  ownerBotMessage: OwnerBotDay;
  ownerBotMessageExchangeDay: OwnerBotDay;
  /** The Dashboard's whole read of the month (its debtors list and day sheets, D8). */
  dashboardData: NonNullable<ReturnType<typeof buildDashboardDataFromSnapshot>>;
  /** The Dashboard on December seen from January (a past month: debts open at its end, from the debts repository). */
  dashboardLastMonth: NonNullable<ReturnType<typeof buildDashboardDataFromSnapshot>>['totals'];
  /** The Debts page: its cards over the whole ledger (`loadDebts`, `buildDebtsView`). */
  debtsPage: ReturnType<typeof buildDebtsView>;
  /** The Debts page's dated card: `?asOf` the business today and 10 December, `?from&to` the month and the debt's day. */
  debtsOpenOnToday: number;
  debtsOpenOnExchangeDay: number;
  debtsAddedInMonth: number;
  debtsAddedOnDebtDay: number;
  /** The command palette's debtors (`fetchCommandSearchData` through `loadDebtors`). */
  commandPaletteDebtors: { name: string; remaining: number }[];
  /** The assistant's debts table (open debts, `loadDebtRecords`). */
  assistantDebts: Record<string, unknown>[];
  /** What the Telegram report read its debts from (`loadDebtsAsOf` with the service client), for D7. */
  telegramDebtRows: DebtsAsOfRows;
  /** The Dashboard of January (the running month on 13 January): its "last month" stock value is December's. */
  dashboardJanuary: NonNullable<ReturnType<typeof buildDashboardDataFromSnapshot>>;
  /** Sales per product in December as Products and Stock Purchase read them (`loadProductSales`). */
  productSales: ProductSalesRow[];
  /** The assistant's product_sales table for December. */
  assistantProductSales: Record<string, unknown>[];
  /** The assistant's stock table. */
  assistantStock: Record<string, unknown>[];
  /** Stock Purchase's spending card for December and for the purchase day (`loadPurchaseSpendingRows`). */
  purchaseSpendingMonth: PurchaseSpendingSummary;
  purchaseSpendingDay: PurchaseSpendingSummary;
  /** The Telegram report of the purchase day. */
  telegramPurchaseDay: DailyFinanceReportInput;
  /** The employee's figures as the Salaries page computes them (card, record form) and as /api/salaries reads them for its guard. */
  salaryEmployee: { page: SalaryEmployeeFigures; route: SalaryEmployeeFigures | null };
  /** The one bar use case for December and the bar till today (`loadBarSummary`). */
  bar: ClubBarSummary;
  /** The Collected page's bar card for December (`loadBarSummary` without the bridge). */
  collectedBar: ClubBarSummary;
  /** The bar money details page's rows and range totals for December (`loadBarMoneyDetails`). */
  barMoneyDetails: Required<MoneyDetails>;
  /**
   * The bridge to the till as the Dashboard (over its month's `data.bar`) and the bar money details page
   * (over `loadBarMoneyDetails`' `bar`) read it: `loadBarTillBridge` with the till line's figure.
   */
  pageTillBridges: { dashboard: BarTillBridgeLine[] | null; barMoneyDetails: BarTillBridgeLine[] | null };
  /** Financial Analysis of December as its page builds it (`fetchAnalysisLedgers`, `ledgersInRange`, `buildFinancialAnalysis`). */
  analysis: FinancialAnalysis;
}

let club: AgreementClub;
let s: Surfaces;

/** The owner's requests, except that the reserve-purchase read (`expenses` filtered on `paid_from_reserve`) fails. */
const failingReservePurchases: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('/rest/v1/expenses') && url.includes('paid_from_reserve')) {
    return new Response(JSON.stringify({ code: 'XX000', message: 'reserve purchases unavailable', details: null, hint: null }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }
  return fetch(input, init);
};

async function readTelegram(businessDate: string, now: string) {
  const before = telegramInputs.length;
  await buildDailyFinanceTelegramReport(club.service, { businessDate, chatId: 'agreement-chat', clubId: club.clubId, now: new Date(now) });
  expect(telegramInputs.length).toBe(before + 1);
  return telegramInputs[telegramInputs.length - 1];
}

/** The month after the club's, seen from its 13th (the clock's day): nothing is recorded in it. */
const JANUARY = { from: '2027-01-01', to: '2027-01-31' };
const JANUARY_TODAY = '2027-01-13';

beforeAll(async () => {
  // The club's month is December 2026, the first the bar till counts (230). The clock is set after it, for the
  // app and for PGlite's now() alike, so the database takes the month's dates whatever the real day is.
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true, now: new Date('2027-01-13T07:00:00Z') });
  club = await startAgreementClub();
  const { member, clubId } = club;
  const ranges = getDashboardSnapshotRanges(BUSINESS_DATE);
  const midMonth = { from: '2026-12-15', to: BUSINESS_DATE };
  const earlierDay = { from: '2026-12-01', to: EARLIER_DAY };
  const [reports, assistantReport, snapshot, overview, ledger, owner] = await Promise.all([
    // What the Reports page reads and builds (ReportsPage `loadReport`).
    loadMoneyReport(member, clubId, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: true })
      .then((money) => withMoneyReportAuthors(member, clubId, RANGE, money)),
    // The same use case as the assistant's money dataset calls it: Reports' options (D4), but no
    // debts written, since the assistant reads only period figures and no day row.
    loadMoneyReport(member, clubId, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: false }),
    fetchDashboardSnapshot(member, clubId, ranges),
    loadSalaryOverview(member, clubId, { throughDate: BUSINESS_DATE, month: MONTH }),
    fetchSalaryLedger(member, clubId, BUSINESS_DATE),
    loadOwnerProfit(member, clubId, { businessToday: BUSINESS_DATE }),
  ]);
  if (snapshot.error || !snapshot.data) throw snapshot.error ?? new Error('no dashboard snapshot');
  const dashboard = buildDashboardDataFromSnapshot({ ...ranges, payload: snapshot.data, businessToday: BUSINESS_DATE });
  const loader = createDatasetLoader({ supabase: member, clubId, businessToday: BUSINESS_DATE, role: 'owner', featureAccess: null });
  const [assistantMoney, assistantSummary, assistantOutlook, dashboardReserve, reservePage, reportsReserveToday, reportsReserveOnTheDay] = await Promise.all([
    loader.load({ dataset: 'money', ...RANGE }),
    loader.load({ dataset: 'summary', ...RANGE }),
    loader.load({ dataset: 'outlook', ...RANGE }),
    // The Dashboard in the running month: read through the business today and counted at it.
    loadReserve(member, clubId, { throughDate: BUSINESS_DATE, asOf: BUSINESS_DATE }),
    loadReserve(member, clubId, { throughDate: BUSINESS_DATE }),
    loadReserveSumsOn(member, clubId, { day: BUSINESS_DATE, businessToday: BUSINESS_DATE }),
    loadReserveSumsOn(member, clubId, { day: BUSINESS_DATE, businessToday: '2027-01-13' }),
  ]);
  const failing = await club.signInOwner(failingReservePurchases);
  const settle = (read: Promise<unknown>) => read.then(() => 'read', (error: unknown) => error);
  const [reservePageOnFailedRead, dashboardOnFailedRead] = await Promise.all([
    settle(loadReserve(failing, clubId, { throughDate: BUSINESS_DATE })),
    settle(loadReserve(failing, clubId, { throughDate: BUSINESS_DATE, asOf: '2026-12-15' })),
  ]);
  // Collected money and the till, as each surface reads them.
  const [midMonthReport, whereaboutsReads, midMonthReads, collectedRows, balances, formSources, barShareReads, barFlows, ownerBot, barMoneyDetailsTillNow] = await Promise.all([
    loadMoneyReport(member, clubId, midMonth, { dollarAmounts: true, collectedPaid: true, debtsWritten: true }),
    readMoneyWhereabouts(member, clubId, { period: RANGE, businessToday: BUSINESS_DATE, reserve: true }),
    readMoneyWhereabouts(member, clubId, { period: midMonth, businessToday: BUSINESS_DATE, reserve: true }),
    loadCollectedMoney(member, clubId, RANGE),
    fetchCollectionBalances(member, clubId, BUSINESS_DATE),
    // What the expense form, the salary record form and Owner Profit's reserve read for "Paid from" (`useMoneySourceHoldings`).
    loadMoneySourceHoldings(member, clubId, BUSINESS_DATE, { isOwner: true }),
    loadBarShareReads(member, clubId, barShareReadDates(MONTH, BUSINESS_DATE)),
    fetchBarTillBreakdown(member, clubId, BUSINESS_DATE),
    openOwnerBotDay(club.service, { telegramUserId: OWNER_TELEGRAM_ID, clubId, businessDate: BUSINESS_DATE }),
    // The bar money details page's "In the bar till now" line.
    loadBarTillNow(member, clubId, BUSINESS_DATE),
  ]);
  const [earlierDayReport, earlierDayReads, balancesEarlierDay, ownerBotEarlierDay] = await Promise.all([
    loadMoneyReport(member, clubId, earlierDay, { dollarAmounts: true, collectedPaid: true, debtsWritten: true }),
    readMoneyWhereabouts(member, clubId, { period: earlierDay, businessToday: BUSINESS_DATE, reserve: true }),
    fetchCollectionBalances(member, clubId, EARLIER_DAY),
    openOwnerBotDay(club.service, { telegramUserId: OWNER_TELEGRAM_ID, clubId, businessDate: EARLIER_DAY }),
  ]);
  if (!balances || !balancesEarlierDay || !barFlows || whereaboutsReads.barMoneyNow === null) throw new Error('collected money could not be read');
  const [januaryReport, januaryReads, januaryRows] = await Promise.all([
    loadMoneyReport(member, clubId, JANUARY, { dollarAmounts: true, collectedPaid: true, debtsWritten: true }),
    readMoneyWhereabouts(member, clubId, { period: JANUARY, businessToday: JANUARY_TODAY, reserve: false }),
    loadCollectedMoney(member, clubId, JANUARY),
  ]);
  // Debts, as each surface reads them.
  const lastMonthRanges = getDashboardSnapshotRanges('2027-01-13', MONTH);
  const [debtLedger, laterThanToday, laterThanExchangeDay, commandSearch, assistantDebts, lastMonthSnapshot, telegramDebts] = await Promise.all([
    loadDebts(member, clubId),
    loadDebtPaymentsAfter(member, clubId, BUSINESS_DATE),
    loadDebtPaymentsAfter(member, clubId, EXCHANGE_DAY),
    fetchCommandSearchData(member, clubId, { products: false, debts: true }),
    loader.load({ dataset: 'debts' }),
    fetchDashboardSnapshot(member, clubId, lastMonthRanges),
    loadDebtsAsOf(club.service, clubId, { asOf: BUSINESS_DATE, addedFrom: '2026-11-01' }),
  ]);
  if (lastMonthSnapshot.error || !lastMonthSnapshot.data || !telegramDebts.data) throw new Error('debts could not be read');
  const dashboardLastMonth = buildDashboardDataFromSnapshot({ ...lastMonthRanges, payload: lastMonthSnapshot.data, businessToday: '2027-01-13' });
  if (!dashboardLastMonth) throw new Error('no dashboard for the past month');
  // The bar stock, as each surface reads it.
  const januaryRanges = getDashboardSnapshotRanges('2027-01-13');
  const purchaseScope = (bounds: { from: string; to: string }) => ({ bounds, productIds: null, paymentMethods: null, search: null });
  const [januarySnapshot, productSales, assistantProductSales, assistantStock, purchasesMonth, purchasesDay] = await Promise.all([
    fetchDashboardSnapshot(member, clubId, januaryRanges),
    loadProductSales(member, clubId, RANGE),
    loader.load({ dataset: 'product_sales', ...RANGE }),
    loader.load({ dataset: 'stock' }),
    loadPurchaseSpendingRows(member, clubId, purchaseScope(RANGE)),
    loadPurchaseSpendingRows(member, clubId, purchaseScope({ from: PURCHASE_DAY, to: PURCHASE_DAY })),
  ]);
  if (januarySnapshot.error || !januarySnapshot.data || purchasesMonth.error || purchasesDay.error) throw new Error('the bar stock could not be read');
  const dashboardJanuary = buildDashboardDataFromSnapshot({ ...januaryRanges, payload: januarySnapshot.data, businessToday: '2027-01-13' });
  if (!dashboardJanuary) throw new Error('no dashboard for January');
  const periodTotal = (...args: Parameters<typeof buildDebtsPeriodView>) => buildDebtsPeriodView(...args)!.total;
  const ownerProfitCollected = collectedHeldForMonth({
    onDay: collectedHeldByLine(balances),
    barReads: barShareReads,
    barLeftByMonth: Object.fromEntries(Object.entries(owner.balancesByMonth).map(([month, balance]) => [month, balance.bar.available])),
    month: MONTH,
  });
  if (!ownerProfitCollected) throw new Error('Owner Profit has no collected money for the month');
  const kpiBase = ledger.monthlyProfit.find((row) => row.period_month.startsWith(MONTH));
  if (!dashboard || !kpiBase) throw new Error('a surface returned nothing for the seeded month');
  // The bar: its one use case, the bar money details page and Financial Analysis.
  const [bar, collectedBar, barMoneyDetails, analysisLedgers] = await Promise.all([
    loadBarSummary(member, clubId, RANGE, BUSINESS_DATE),
    loadBarSummary(member, clubId, RANGE, BUSINESS_DATE, { tillBridge: false }),
    loadBarMoneyDetails(member, clubId, RANGE.from, RANGE.to),
    fetchAnalysisLedgers(member, clubId, RANGE),
  ]);
  // What the Monthly Report page reads and shows (useMonthlyReport), and the Daily Report (useDailyReport) of each of its days.
  const monthly = await loadMonthlyReport(member, clubId, RANGE);
  const dailyReports = await Promise.all(monthly.days.map((day) => loadDailyReport(member, clubId, day.date)));
  // The owner bot's day message, as /today and the morning message read it (the service role).
  const [ownerBotMessage, ownerBotMessageExchangeDay] = await Promise.all([
    fetchOwnerBotDayOn(club.service, { id: clubId, name: 'Agreement club' }, PURCHASE_DAY),
    fetchOwnerBotDayOn(club.service, { id: clubId, name: 'Agreement club' }, EXCHANGE_DAY),
  ]);
  s = {
    reports: reports.report,
    assistantReport: assistantReport.report,
    assistantMoney: assistantMoney.table.rows,
    assistantSummary: assistantSummary.table.rows,
    dashboard: dashboard.totals,
    salaryMonth: overview.club.monthSalary,
    kpiBase,
    ownerMonth: owner.balancesByMonth[MONTH],
    ownerProfit: buildOwnerProfitMonth(owner, { month: MONTH, collected: ownerProfitCollected }),
    ownerHistoryTab: withdrawnBySourceForMonth(owner.withdrawals, MONTH),
    analysisOwner: buildOwnerProfitHistory(owner, MONTH),
    telegram: await readTelegram(BUSINESS_DATE, '2027-01-01T03:00:00Z'),
    telegramExchangeDay: await readTelegram(EXCHANGE_DAY, '2026-12-11T03:00:00Z'),
    monthlyReport: monthly.totals,
    monthlyDays: monthly.days,
    dailyReports,
    dashboardReserve,
    reservePage,
    ownerProfitReserve: buildReserveView(owner, { asOf: BUSINESS_DATE }),
    assistantOutlook: assistantOutlook.table.rows,
    reportsReserveToday,
    reportsReserveOnTheDay,
    reservePageOnFailedRead,
    dashboardOnFailedRead,
    reportsWhereabouts: buildPeriodMoneyWhereabouts({
      period: RANGE,
      businessToday: BUSINESS_DATE,
      periodMethods: reports.report.paymentMethods,
      periodCollectedMoves: reports.ledgers.collectedMoves,
      tillBalance: whereaboutsReads.tillBalance,
      barTillOnDay: whereaboutsReads.barTillOnBalanceDay,
      barCollectedOnDay: whereaboutsReads.barCollectedOnBalanceDay,
    }),
    reportsWhereaboutsMidMonth: buildPeriodMoneyWhereabouts({
      period: midMonth,
      businessToday: BUSINESS_DATE,
      periodMethods: midMonthReport.report.paymentMethods,
      periodCollectedMoves: midMonthReport.ledgers.collectedMoves,
      tillBalance: midMonthReads.tillBalance,
      barTillOnDay: midMonthReads.barTillOnBalanceDay,
      barCollectedOnDay: midMonthReads.barCollectedOnBalanceDay,
    }),
    reportsWhereaboutsJanuary: buildPeriodMoneyWhereabouts({
      period: JANUARY,
      businessToday: JANUARY_TODAY,
      periodMethods: januaryReport.report.paymentMethods,
      periodCollectedMoves: januaryReport.ledgers.collectedMoves,
      tillBalance: januaryReads.tillBalance,
      barTillOnDay: januaryReads.barTillOnBalanceDay,
      barCollectedOnDay: januaryReads.barCollectedOnBalanceDay,
    }),
    collectedPageJanuary: buildCollectedView(januaryRows.moves, { range: JANUARY, businessToday: JANUARY_TODAY }),
    reportsBarMoney: whereaboutsReads.barMoneyNow,
    reportsBarTill: whereaboutsReads.barMoneyNow.till,
    barMoneyDetailsTillNow,
    collectedPage: buildCollectedView(collectedRows.moves, { range: RANGE, businessToday: BUSINESS_DATE }),
    balances,
    expenseForm: formSources.holdings,
    ownerProfitCollected,
    barTillLines: barTillBreakdown(barFlows, whereaboutsReads.barMoneyNow.till),
    ownerBot,
    reportsWhereaboutsEarlierDay: buildPeriodMoneyWhereabouts({
      period: earlierDay,
      businessToday: BUSINESS_DATE,
      periodMethods: earlierDayReport.report.paymentMethods,
      periodCollectedMoves: earlierDayReport.ledgers.collectedMoves,
      tillBalance: earlierDayReads.tillBalance,
      barTillOnDay: earlierDayReads.barTillOnBalanceDay,
      barCollectedOnDay: earlierDayReads.barCollectedOnBalanceDay,
    }),
    balancesEarlierDay,
    ownerBotEarlierDay,
    ownerBotMessage,
    ownerBotMessageExchangeDay,
    dashboardData: dashboard,
    dashboardLastMonth: dashboardLastMonth.totals,
    debtsPage: buildDebtsView(debtLedger, { today: BUSINESS_DATE }),
    debtsOpenOnToday: periodTotal(debtLedger, laterThanToday, { kind: 'openOn', asOf: BUSINESS_DATE }),
    debtsOpenOnExchangeDay: periodTotal(debtLedger, laterThanExchangeDay, { kind: 'openOn', asOf: EXCHANGE_DAY }),
    debtsAddedInMonth: periodTotal(debtLedger, [], { kind: 'added', ...RANGE }),
    debtsAddedOnDebtDay: periodTotal(debtLedger, [], { kind: 'added', from: DEBT_DAY, to: DEBT_DAY }),
    commandPaletteDebtors: commandSearch.debtors,
    assistantDebts: assistantDebts.table.rows,
    telegramDebtRows: telegramDebts.data,
    dashboardJanuary,
    productSales,
    assistantProductSales: assistantProductSales.table.rows,
    assistantStock: assistantStock.table.rows,
    purchaseSpendingMonth: summarizePurchaseSpending(purchasesMonth.data ?? []),
    purchaseSpendingDay: summarizePurchaseSpending(purchasesDay.data ?? []),
    telegramPurchaseDay: await readTelegram(PURCHASE_DAY, '2026-12-05T03:00:00Z'),
    salaryEmployee: {
      page: overview.byEmployee[overview.employees[0].id],
      // The route's payment guard (SAL-R39) on the business date: 17:00 in Tashkent on 31 December.
      route: await loadSalaryEmployeeFiguresToday(member, clubId, overview.employees[0].id, { now: new Date(`${BUSINESS_DATE}T12:00:00Z`) }),
    },
    bar,
    collectedBar,
    barMoneyDetails,
    pageTillBridges: {
      dashboard: barMoneyDetailsTillNow === null ? null
        : await loadBarTillBridge(member, clubId, { range: RANGE, period: dashboard.bar, tillNow: barMoneyDetailsTillNow }, BUSINESS_DATE),
      barMoneyDetails: barMoneyDetailsTillNow === null ? null
        : await loadBarTillBridge(member, clubId, { range: RANGE, ...barMoneyDetails.bar, tillNow: barMoneyDetailsTillNow }, BUSINESS_DATE),
    },
    analysis: buildFinancialAnalysis(RANGE, ledgersInRange(analysisLedgers, RANGE)),
  };
}, 60_000);

afterAll(async () => {
  vi.useRealTimers();
  await club?.close();
});

const moneyLine = (line: string) => s.assistantMoney.find((row) => row.line === line) as Record<string, number>;
const summary = (metric: string) => s.assistantSummary.find((row) => row.metric === metric)?.value as number;
const outlook = (metric: string) => s.assistantOutlook.find((row) => row.metric === metric)?.value as number;
const reportsDay = (report: MoneyReport, date: string) => report.days.find((day) => day.date === date)!;
/**
 * A figure to the tiyin, the finest amount any screen, export or message shows. The club's Chips
 * cost a fraction of a sum, so a figure not rounded at its end (the stock value, a figure a
 * surface adds from rounded parts) can land on the neighbouring double of one added in another
 * order; the money families round themselves (D6, held exactly below), and every other
 * difference still fails here.
 */
const shown = (amount: number | undefined) => Math.round(Number(amount) * 100) / 100;
/** The bar money details page's headline as the page shows it: the range's totals in one pass (MD-R08). */
const barMoneyDetailsHeadline = () => summarizeMoneyDetailRows(s.barMoneyDetails.rows, undefined, s.barMoneyDetails.totals);
const sumOf = (rows: readonly { remaining?: unknown; remaining_amount?: unknown; remainingAmount?: unknown }[]) =>
  rows.reduce<number>((sum, row) => sum + Number(row.remaining ?? row.remaining_amount ?? row.remainingAmount ?? 0), 0);
/** The Dashboard's day sheet (DashboardDayDetails) of a day of the month. */
const dashboardDay = (date: string) => buildDashboardDaySummary(s.dashboardData.ledgers, date);
/** A column of one of the assistant's tables, added up. */
const columnSum = (rows: readonly Record<string, unknown>[], key: string) => rows.reduce<number>((sum, row) => sum + Number(row[key] ?? 0), 0);
/** A field of `loadProductSales`' rows, added up. */
const salesSum = (key: 'sold_quantity' | 'bar_income' | 'bar_cost') => s.productSales.reduce<number>((sum, row) => sum + Number(row[key] ?? 0), 0);
/** The Daily Report of a day of the month. */
const dailyReport = (date: string) => s.dailyReports[s.monthlyDays.findIndex((day) => day.date === date)];

describe('one club, every surface (level 2)', () => {
  it('reads the seeded month on every surface', () => {
    // 3 850 000 taken in (cash, terminal, card, PlayStation and a debt payment), 1 710 000 left after
    // expenses, the reserve and the exchange; the bar's 504 000 sales (450 000 Cola, 54 000 Chips) less
    // 319 999.90 stock (250 000 Cola, 30 Chips at 2 333.33) and 40 000 bar-paid.
    expect(s.reports).toMatchObject({ totalCollected: 3_850_000, gameClubLeft: 1_710_000, barSales: 504_000, usd: 10 });
    expect(shown(s.reports.barLeft)).toBe(144_000.1);
    expect(s.salaryMonth).toEqual({ earned: 3_000_000, paid: 900_000, loans: 200_000, repaidFromSalaryShortages: 0, cashOut: 1_100_000 });
    // The reserve: 400 000 cash put in, the 300 000 purchase it paid; 30 dollars bought with 360 000, 20 spent.
    expect(s.dashboardReserve.supported).toBe(true);
    expect(s.dashboardReserve.monthMoves).toEqual({ in: 400_000, out: 300_000 });
  });

  /** Each row: one figure, the value every surface that shows it reads today. */
  const agreements = () => [
    {
      figure: 'Game Club money left in the month',
      values: {
        reports: s.reports.gameClubLeft,
        assistant: moneyLine('gameClub').left,
        dashboard: s.dashboard.gameClubMoneyLeft,
        telegram: s.telegram.gameClubMoneyLeft,
        telegramWhereabouts: s.telegram.moneyWhereabouts!.kassa + s.telegram.moneyWhereabouts!.collected,
        // Owner Profit's left is after the owner's withdrawals (the 200 000 below); before them it is this figure.
        ownerProfitBeforeWithdrawals: s.ownerMonth.gameClub.available + s.ownerMonth.gameClub.withdrawn,
      },
    },
    {
      figure: 'Bar money left in the month',
      values: {
        reports: s.reports.barLeft,
        assistant: moneyLine('bar').left,
        dashboard: s.dashboard.barIncome,
        telegram: s.telegram.barMoneyLeft,
        ownerProfitEarned: s.ownerMonth.bar.earned,
        kpiBase: s.kpiBase.bar_earned,
        monthlyReport: s.monthlyReport.barCashLeft,
        barSummary: s.bar.period.moneyLeft,
        barMoneyDetails: barMoneyDetailsHeadline().moneyLeft,
      },
    },
    {
      figure: 'Bar sales in the month',
      values: {
        reports: s.reports.barSales,
        assistant: summary('barSales'),
        dashboard: s.dashboard.barSales,
        telegram: s.telegram.monthBarSales,
        monthlyReport: s.monthlyReport.barSales,
        // Products and Stock Purchase (loadProductSales), the assistant's product_sales table.
        productSales: salesSum('bar_income'),
        assistantProductSales: columnSum(s.assistantProductSales, 'barSales'),
        barSummary: s.bar.period.sales,
        collectedPage: s.collectedBar.period.sales,
        barMoneyDetails: barMoneyDetailsHeadline().collected,
        financialAnalysis: s.analysis.totals.barSales,
      },
    },
    {
      figure: 'Units sold in the month',
      values: {
        productSales: salesSum('sold_quantity'),
        assistantProductSales: columnSum(s.assistantProductSales, 'soldQuantity'),
        dashboard: s.dashboardData.ledgers.stockRows.reduce((sum, row) => sum + Number(row.sold_quantity ?? 0), 0),
      },
    },
    {
      figure: 'Bar profit in the month',
      values: {
        assistant: summary('barProfit'),
        dashboard: s.dashboard.barProfit,
        telegram: s.telegram.monthBarProfit,
        monthlyReport: s.monthlyReport.barProfit,
        barSummary: s.bar.period.profit,
        financialAnalysis: s.analysis.indicators.bar.left,
      },
    },
    {
      figure: 'Game Club income in the month',
      values: { assistant: summary('gameClubIncome'), dashboard: s.dashboard.gameClubIncome, telegram: s.telegram.monthToDateRevenue, monthlyReport: s.monthlyReport.gameClubIncome },
    },
    {
      figure: 'Game Club profit in the month',
      values: { assistant: summary('gameClubProfit'), dashboard: s.dashboard.gameClubProfit, telegram: s.telegram.monthGameClubProfit, monthlyReport: s.monthlyReport.gameClubProfit },
    },
    ...(['cash', 'terminal', 'card', 'playstation'] as const).map((method) => ({
      figure: `Money left in ${method} in the month`,
      values: {
        reports: s.reports.paymentMethods[method].left,
        assistant: moneyLine(method).left,
        telegram: s.telegram.monthMoney!.byMethod[method],
      },
    })),
    {
      // D4: the assistant's days are Reports' days; the 70 000 collected money paid never left the till.
      figure: `A day's cash left on ${COLLECTED_SPEND_DAY}`,
      values: { reports: reportsDay(s.reports, COLLECTED_SPEND_DAY).cash, assistant: reportsDay(s.assistantReport, COLLECTED_SPEND_DAY).cash },
    },
    {
      figure: 'Game Club expenses in the month (every one the Bar did not pay)',
      values: { reports: s.reports.gameClubAllExpenses, dashboard: s.dashboard.gameClubExpenses, monthlyReport: s.monthlyReport.gameClubExpenses },
    },
    {
      figure: 'Bar expenses in the month',
      values: { reports: s.reports.barExpenses, dashboard: s.dashboard.barExpenses, monthlyReport: s.monthlyReport.barExpenses, barSummary: s.bar.period.expenses, collectedPage: s.collectedBar.period.expenses },
    },
    {
      figure: 'Bar cost of goods sold in the month',
      values: {
        dashboard: s.dashboard.barCost,
        monthlyReport: s.monthlyReport.barCost,
        productSales: salesSum('bar_cost'),
        assistantProductSales: columnSum(s.assistantProductSales, 'barCost'),
        barSummary: s.bar.period.goodsCost,
      },
    },
    ...([[PURCHASE_DAY, 'telegramPurchaseDay', 'ownerBotMessage'], [EXCHANGE_DAY, 'telegramExchangeDay', 'ownerBotMessageExchangeDay']] as const).flatMap(([day, telegram, ownerBot]) => [
      {
        figure: `Bar sales on ${day}`,
        values: {
          telegram: s[telegram].barSales,
          ownerBotMessage: s[ownerBot].barSales,
          // The Monthly Report lists only days with entries; the Daily Report of a day it lists.
          ...(dailyReport(s[ownerBot].businessDate) ? { dailyReport: dailyReport(s[ownerBot].businessDate).totals.barSales } : {}),
          dashboardDay: dashboardDay(s[ownerBot].businessDate).bar.sales,
        },
      },
      // The day's payments (Telegram's "Оплаты за день" and the owner bot's day lines): the same methods, and the
      // same nets as Reports' day (D2: one function, the day's exchanges counted).
      {
        figure: `The day's payment methods on ${day}`,
        values: {
          telegram: s[telegram].dayByMethod!.length,
          ownerBotMessage: s[ownerBot].methods.length,
          sameMethods: s[telegram].dayByMethod!.every((row, index) => row.method === s[ownerBot].methods[index]?.method) ? s[ownerBot].methods.length : -1,
        },
      },
      ...(['cash', 'terminal', 'card', 'playstation'] as const).map((method) => ({
        figure: `The day's ${method} net on ${day}`,
        values: {
          telegram: s[telegram].dayByMethod!.find((row) => row.method === method)?.net ?? 0,
          ownerBotMessage: s[ownerBot].methods.find((row) => row.method === method)?.net ?? 0,
          reports: reportsDay(s.reports, day)?.[method] ?? 0,
        },
      })),
    ]),
    {
      figure: `Bar cost of goods sold on ${EXCHANGE_DAY}`,
      values: { telegram: s.telegramExchangeDay.barCost, dailyReport: dailyReport(EXCHANGE_DAY).totals.barCost },
    },
    {
      figure: 'Stock purchases taken off bar money in the month',
      values: {
        reports: s.reports.barPurchases,
        dashboard: s.dashboard.stockPurchaseCost,
        monthlyReport: s.monthlyReport.stockPurchaseCost,
        stockPurchase: s.purchaseSpendingMonth.total,
        stockPurchaseByMonth: s.purchaseSpendingMonth.byMonth.find((group) => group.key === MONTH)?.total ?? 0,
        barSummary: s.bar.period.purchases,
        collectedPage: s.collectedBar.period.purchases,
        barMoneyDetails: barMoneyDetailsHeadline().deductionsByKind.purchase,
      },
    },
    {
      figure: `Stock purchases on ${PURCHASE_DAY}`,
      values: {
        telegram: s.telegramPurchaseDay.stockPurchases,
        dailyReport: dailyReport(PURCHASE_DAY).totals.stockPurchaseCost,
        stockPurchase: s.purchaseSpendingDay.total,
        stockPurchaseByDay: s.purchaseSpendingMonth.byDay.find((group) => group.key === PURCHASE_DAY)?.total ?? 0,
      },
    },
    {
      figure: 'Stock value at the end of December (each product\'s last closing count)',
      values: {
        // December seen from January, and January's "last month" comparison.
        dashboardLastMonth: s.dashboardLastMonth.inventoryValue,
        dashboardJanuaryComparison: s.dashboardJanuary.inventoryComparisonValue,
        telegram: s.telegram.inventoryValue,
      },
    },
    {
      // D3: a day in the running month is valued on live stock, by the Dashboard and by Telegram alike.
      figure: 'Stock value in the running month (live stock at its current cost)',
      values: {
        dashboard: s.dashboard.inventoryValue,
        telegramExchangeDay: s.telegramExchangeDay.inventoryValue,
        telegramPurchaseDay: s.telegramPurchaseDay.inventoryValue,
      },
    },
    {
      figure: 'Products low on stock',
      values: {
        dashboard: s.dashboardData.lowStockCount,
        telegram: s.telegram.lowStockProducts!.length,
        assistant: s.assistantStock.filter((row) => row.stockLevel !== 'ok').length,
      },
    },
    {
      figure: 'Dollars held at the month end',
      values: {
        reports: s.reports.usd,
        // D4: the assistant gives the 20-dollar expense its dollars, as Reports does.
        assistant: s.assistantReport.usd,
        telegramReserve: s.telegram.moneyWhereabouts!.reserveUsd,
        dashboardReserve: s.dashboardReserve.on.usd,
        reservePage: s.reservePage.dollarsHeld,
        ownerProfitReserve: s.ownerProfitReserve.dollarsHeld,
      },
    },
    {
      figure: "The reserve's sums at the month end (its UZS account, without the dollars)",
      values: {
        dashboard: s.dashboardReserve.on.sums,
        reservePage: s.reservePage.sumsHeld,
        ownerProfitReserve: s.ownerProfitReserve.sumsHeld,
        assistant: outlook('reserveSums'),
        telegram: s.telegram.moneyWhereabouts!.reserveSums,
        reportsAndExpenseForm: s.reportsReserveToday!,
        reportsOnTheDay: s.reportsReserveOnTheDay!,
      },
    },
    {
      figure: 'Game Club collected money held today',
      values: {
        reports: s.reportsWhereabouts.collected,
        reportsMidMonth: s.reportsWhereaboutsMidMonth.collected,
        collectedPage: s.collectedPage.heldNow.total,
        telegram: s.telegram.moneyWhereabouts!.collected,
        balances: COLLECTED_METHODS.reduce((sum, method) => sum + s.balances[method].collected, 0),
        ownerProfit: COLLECTED_METHODS.reduce((sum, method) => sum + s.ownerProfitCollected[method], 0),
      },
    },
    ...COLLECTED_METHODS.map((method) => ({
      figure: `Collected money held in ${method} today`,
      values: {
        reports: s.reportsWhereabouts.collectedByMethod[method],
        reportsMidMonth: s.reportsWhereaboutsMidMonth.collectedByMethod[method],
        collectedPage: s.collectedPage.heldNow[method],
        balances: s.balances[method].collected,
        expenseForm: moneySourceHeld('collected', method, s.expenseForm)!,
        // The salary form pays in the club's payment methods, never PlayStation.
        ...(method === 'playstation' ? {} : { salaryForm: salaryPaymentHeld('collected', method, s.expenseForm)! }),
        ownerProfit: s.ownerProfitCollected[method],
      },
    })),
    {
      figure: 'Bar collected money held today',
      values: {
        // Reports reads the balance, not its moves: those start on the 1st of the month.
        reports: s.reportsWhereabouts.barCollected!,
        reportsMidMonth: s.reportsWhereaboutsMidMonth.barCollected!,
        reportsBarMoneyNow: s.reportsBarMoney.collected,
        collectedPage: s.collectedPage.heldNow.bar,
        balances: s.balances.bar.collected,
        expenseForm: moneySourceHeld('collected_bar', 'cash', s.expenseForm)!,
        salaryForm: salaryPaymentHeld('collected_bar', 'cash', s.expenseForm)!,
        ownerProfit: s.ownerProfitCollected.bar,
      },
    },
    {
      figure: 'Game Club till (with the admin) today',
      values: {
        reports: s.reportsWhereabouts.till.gameClub,
        reportsMidMonth: s.reportsWhereaboutsMidMonth.till.gameClub,
        telegram: s.telegram.moneyWhereabouts!.kassa,
        balances: COLLECTED_METHODS.reduce((sum, method) => sum + s.balances[method].till, 0),
        ownerBot: COLLECTED_METHODS.reduce((sum, method) => sum + s.ownerBot.till[method], 0),
      },
    },
    ...COLLECTED_METHODS.map((method) => ({
      figure: `The till in ${method} today`,
      values: {
        reports: s.reportsWhereabouts.tillByMethod[method],
        reportsMidMonth: s.reportsWhereaboutsMidMonth.tillByMethod[method],
        balances: s.balances[method].till,
        ownerBot: s.ownerBot.till[method],
        expenseForm: moneySourceHeld('game_club', method, s.expenseForm)!,
        ...(method === 'playstation' ? {} : { salaryForm: salaryPaymentHeld('game_club', method, s.expenseForm)! }),
      },
    })),
    {
      figure: 'The bar till today',
      values: {
        reportsBarTillNow: s.reportsBarTill!,
        barMoneyDetailsTillNow: s.barMoneyDetailsTillNow!,
        reportsWithTheAdmin: s.reportsWhereabouts.till.bar!,
        // The Collect form's "The admin holds now" Bar till line (225), and what it can collect (255).
        collectFormHolds: s.balances.bar.shownTill,
        collectFormCanCollect: s.balances.bar.till,
        expenseAndSalaryForms: moneySourceHeld('bar', 'cash', s.expenseForm)!,
        stockPurchaseForm: purchaseHeld('till', { date: BUSINESS_DATE, balances: s.balances })!,
        barSummary: s.bar.tillNow!,
        collectedPage: s.collectedBar.tillNow!,
      },
    },
    {
      figure: 'Bar money taken in the month',
      values: {
        barSummary: s.bar.taken!,
        collectedPageCard: s.collectedBar.taken!,
        // The page's own summary (its "Collected" card and collections list) over the moves it reads.
        collectedPageSummary: s.collectedPage.summary.collected.bar,
        tillBridge: -s.bar.tillBridge!.find((line) => line.key === 'collected')!.amount,
        // Every bar collection of this club is in December.
        barTillBreakdown: -s.barTillLines.find((line) => line.key === 'collected')!.amount,
      },
    },
    {
      figure: 'Debts still owed',
      values: {
        dashboard: s.dashboard.activeDebts,
        dashboardDebtors: sumOf(s.dashboardData.debtors),
        // December seen from January: the debts open at its end (debtsOpenAsOf over the later payments).
        dashboardLastMonth: s.dashboardLastMonth.activeDebts,
        telegram: s.telegram.activeDebts,
        debtsPage: s.debtsPage.summary.outstandingTotal,
        debtsPagePersonTotals: [...s.debtsPage.personTotals.values()].reduce((sum, person) => sum + person.remaining, 0),
        debtsPageOpenOnToday: s.debtsOpenOnToday,
        commandPalette: sumOf(s.commandPaletteDebtors),
        assistant: sumOf(s.assistantDebts),
      },
    },
    {
      // D7: a debt counts once, however often its row is read (`oncePerDebt`).
      figure: "Debts still owed when the Telegram report's own rows are read twice",
      values: (() => {
        const twice = [...s.telegramDebtRows.debts, ...s.telegramDebtRows.debts] as Parameters<typeof debtsOpenAsOf>[0];
        return {
          debtsOpenAsOf: sumOf(debtsOpenAsOf(twice, s.telegramDebtRows.laterPayments, BUSINESS_DATE)),
          telegram: calculateOutstandingDebtsAsOf(twice, s.telegramDebtRows.laterPayments, BUSINESS_DATE),
        };
      })(),
    },
    {
      figure: `Debts still owed at the end of ${EXCHANGE_DAY} (before the 100 000 payment)`,
      values: { telegram: s.telegramExchangeDay.activeDebts, debtsPageOpenOn: s.debtsOpenOnExchangeDay },
    },
    {
      figure: 'New debts in the month (the Monthly Report and the Debts page it links to)',
      values: {
        monthlyReport: s.monthlyReport.debtIncome,
        dashboard: s.dashboard.debtIncome,
        dailyReports: s.dailyReports.reduce((sum, report) => sum + report.debtIncome, 0),
        debtsPageAdded: s.debtsAddedInMonth,
      },
    },
    {
      figure: `New debts on ${DEBT_DAY} (the Daily Report and the Debts page it links to)`,
      values: {
        dailyReport: s.dailyReports[s.monthlyDays.findIndex((day) => day.date === DEBT_DAY)].debtIncome,
        dashboardDaySheet: dashboardDay(DEBT_DAY).gameClub.debtIncome,
        // Reports' day names it "On debt" (D8).
        reportsDayOnDebt: reportsDay(s.reports, DEBT_DAY)?.debtsWritten ?? -1,
        debtsPageAdded: s.debtsAddedOnDebtDay,
      },
    },
    // D8: a day's income (earned: takings and debts written) and money received (takings and debts paid back),
    // each one figure on the Dashboard's day sheet and Reports' day.
    ...[DEBT_DAY, DEBT_PAYMENT_DAY].flatMap((day) => [
      {
        figure: `A day's Game Club income on ${day}`,
        values: { dashboardDaySheet: dashboardDay(day).gameClub.income, reportsDay: reportsDay(s.reports, day)?.income ?? -1 },
      },
      {
        figure: `A day's Game Club money received on ${day}`,
        values: { dashboardDaySheet: dashboardDay(day).gameClub.received, reportsDay: reportsDay(s.reports, day)?.received ?? -1 },
      },
    ]),
    // D1: "salaries of the month" is the Salaries page's paid everywhere; the loan has its own line.
    {
      figure: "The month's salaries (paid as salary, no loans)",
      values: { salaries: s.salaryMonth.paid, telegram: s.telegram.monthMoney!.salaries ?? -1 },
    },
    {
      figure: "The month's loans to employees",
      values: { salaries: s.salaryMonth.loans, telegram: s.telegram.monthMoney!.loans ?? -1 },
    },
    ...(['game_club', 'bar'] as const).map((source) => {
      const side = source === 'game_club' ? 'gameClub' : 'bar';
      const seriesMonth = s.analysisOwner.months.find((row) => row.month === `${MONTH}-01`);
      const card = s.ownerProfit.sideCards.find((row) => row.source === source)!;
      const line = s.ownerProfit.breakdown.find((row) => row.key === source)!;
      return [
        {
          figure: `Owner profit earned in the month: ${source}`,
          values: {
            ownerProfitBalance: s.ownerMonth[side].earned,
            ownerProfitCard: card.earned,
            ownerProfitBreakdown: line.earned!,
            // The club has no month before December, so the all-time total is December's.
            financialAnalysisAllTime: s.analysisOwner.totals[side].earned,
          },
        },
        {
          figure: `Owner profit taken in the month: ${source}`,
          values: {
            ownerProfitBalance: s.ownerMonth[side].withdrawn,
            ownerProfitCard: card.withdrawn,
            ownerProfitBreakdown: line.withdrawn,
            ownerProfitHistory: s.ownerHistoryTab[source],
            financialAnalysisTable: s.analysisOwner.withdrawnByMonth[MONTH][side],
            financialAnalysisSeries: seriesMonth![`${side}Withdrawn`],
            financialAnalysisAllTime: s.analysisOwner.totals[side].withdrawn,
            assistant: outlook(`${side}OwnerWithdrawn`),
            telegram: s.telegram.monthMoney!.withdrawn![side],
          },
        },
        {
          figure: `Owner profit left to take in the month: ${source}`,
          values: {
            ownerProfitBalance: s.ownerMonth[side].available,
            // The side card and the breakdown show the whole of it, collected money included.
            ownerProfitCard: card.available,
            ownerProfitBreakdown: line.available!,
            // The part already collected and what a Month profit withdrawal counts out of it split it.
            ownerProfitSplitParts: s.ownerProfit.split![source].collected + s.ownerProfit.split![source].left,
            financialAnalysisSeries: seriesMonth![`${side}Left`],
            financialAnalysisAllTime: s.analysisOwner.totals[side].available,
            assistant: outlook(`${side}LeftAfterWithdrawals`),
          },
        },
      ];
    }).flat(),
    {
      figure: 'Owner profit left to take in the month, both sides',
      values: {
        ownerProfitMonthProfit: s.ownerProfit.profitPool.leftToTake,
        ownerProfitCards: s.ownerProfit.sideCards.reduce((sum, card) => sum + Math.max(0, card.available), 0),
      },
    },
    {
      figure: 'Owner profit taken in the month, both sides',
      values: {
        ownerProfitMonthProfit: s.ownerProfit.profitPool.withdrawn,
        ownerProfitOverall: s.ownerProfit.overall.withdrawn,
        telegram: s.telegram.monthMoney!.withdrawn!.gameClub + s.telegram.monthMoney!.withdrawn!.bar,
      },
    },
    {
      figure: 'The KPI profit base against Owner Profit: Game Club earned before the reserve paid anything',
      values: {
        kpiBase: s.kpiBase.game_club_earned,
        ownerProfitBeforeReserve: s.ownerMonth.gameClub.earned - (s.kpiBase.game_club_reserve_paid ?? 0),
      },
    },
    {
      figure: 'The KPI profit base against Owner Profit: Game Club earned with what the reserve paid',
      values: {
        kpiBase: s.kpiBase.game_club_earned + (s.kpiBase.game_club_reserve_paid ?? 0),
        ownerProfit: s.ownerMonth.gameClub.earned,
      },
    },
  ];

  it('checks a payment against the balance the card and the record form show (SAL-R39)', () => {
    const { page, route } = s.salaryEmployee;
    const paymentCap = (figures: SalaryEmployeeFigures, sourceHeld: number | null) => salaryPaymentCap({
      kind: 'payment', maxPayment: figures.maxPayment, loansOutstanding: figures.loans.outstanding, sourceHeld,
    });
    // 3 000 000 earned in December, 900 000 paid; the 200 000 loan is not salary.
    expect({
      card: page.balance,
      recordFormTile: page.balance,
      recordFormCap: paymentCap(page, null).max,
      routeBalance: route?.balance,
      routeCap: route && salaryPaymentCap({ kind: 'payment', maxPayment: route.maxPayment, loansOutstanding: null, sourceHeld: null }).max,
    }).toEqual({ card: 2_100_000, recordFormTile: 2_100_000, recordFormCap: 2_100_000, routeBalance: 2_100_000, routeCap: 2_100_000 });
    // The till's cash holds less than that today: the form's cap is the source there, the route leaves it to the database.
    expect(paymentCap(page, salaryPaymentHeld('game_club', 'cash', s.expenseForm))).toEqual({ max: 20_000, limitedBy: 'source' });
  });

  it('every surface shows one number for each figure', () => {
    const disagreements = agreements().filter(({ values }) => new Set(Object.values(values).map(shown)).size > 1);
    expect(disagreements).toEqual([]);
  });

  it('shows the bar money collected in December on Reports in January, as the Collected page does, outside the total (REP-R81, COL-R48)', () => {
    const { reportsWhereaboutsJanuary: reports, collectedPageJanuary: page } = s;
    expect(reports.barCollected).toBeGreaterThan(0);
    expect(reports.barCollected).toBe(page.heldNow.bar);
    expect(reports.barCollected).toBe(s.reportsWhereabouts.barCollected);
    // The moves Reports reads start on 1 January, so they do not hold it.
    expect(reports.collectedByMethod.bar).toBe(0);
    // "Collected" stays Game Club alone, in both months.
    expect(reports.collected).toBe(page.heldNow.total);
    expect(reports.collected).toBe(0);
    expect(s.reportsWhereabouts.collected).toBe(COLLECTED_METHODS.reduce((sum, method) => sum + s.reportsWhereabouts.collectedByMethod[method], 0));
    // A period that ends before today has no bar line.
    expect(s.reportsWhereaboutsEarlierDay.barCollected).toBeNull();
  });

  it('"Bar money now" on Reports is the Collected page\'s Bar tile and the till, adding up as shown (REP-R96, COL-R47)', () => {
    expect(s.reportsBarMoney).toEqual({ till: 44_000, collected: s.collectedPage.heldNow.bar, shortfall: 0 });
    expect(s.collectedPage.heldNow.bar).toBe(100_000);
    expect(barMoneyNowFigures(s.reportsBarMoney)).toMatchObject({ collected: 100_000, till: 44_000, total: 144_000 });
  });

  it("explains the bar till Reports shows with the breakdown sheet's flows, to under a sum (no unexplained line)", () => {
    expect(s.barTillLines.map((line) => line.key)).toEqual(['sales', 'purchases', 'expenses', 'collected']);
    expect(Math.abs(s.barTillLines.reduce((sum, line) => sum + line.amount, 0) - s.reportsBarTill!)).toBeLessThan(1);
  });

  it("every Monthly Report row is that day's Daily Report (MR-R05)", () => {
    expect(s.monthlyDays.map((day) => day.date)).toEqual(['2026-12-26', '2026-12-25', '2026-12-21', '2026-12-20', '2026-12-18', '2026-12-16', '2026-12-15', '2026-12-12', '2026-12-10', '2026-12-08', '2026-12-04', '2026-12-03', '2026-12-02']);
    const keys = ['manualIncome', 'barSales', 'debtIncome', 'gameClubIncome', 'gameClubExpenses', 'gameClubProfit', 'barCost', 'stockPurchaseCost', 'barExpenses', 'barCashLeft', 'barProfit'] as const;
    const asDay = (report: ClubDailyReport) => Object.fromEntries(keys.map((key) => [key, report.totals[key]]));
    // The page shows the cards' manual and debt income from the report itself; the totals carry the same two.
    expect(s.dailyReports.map((report) => [report.manualIncome, report.debtIncome])).toEqual(s.dailyReports.map((report) => [report.totals.manualIncome, report.totals.debtIncome]));
    expect(s.dailyReports.map(asDay)).toEqual(s.monthlyDays.map((day) => Object.fromEntries(keys.map((key) => [key, day[key]]))));
  });

  it('pins the numbers, so a figure every surface gets wrong together still fails', () => {
    expect(Object.fromEntries(agreements().map(({ figure, values }) => [figure, shown(Object.values(values)[0])]))).toEqual({
      'Game Club money left in the month': 1_710_000,
      // 504 000 sales - 319 999.90 stock bought - 40 000 bar-paid.
      'Bar money left in the month': 144_000.1,
      'Bar sales in the month': 504_000,
      // Cola 20 + 15 + 10, Chips 9.
      'Units sold in the month': 54,
      // 504 000 sales - 246 999.99 cost (225 000 Cola, 9 Chips at 2 444.4433...) - 40 000 bar-paid.
      'Bar profit in the month': 217_000.01,
      'Game Club income in the month': 4_050_000,
      'Game Club profit in the month': 2_130_000,
      'Money left in cash in the month': 450_000,
      'Money left in terminal in the month': 810_000,
      'Money left in card in the month': 300_000,
      'Money left in playstation in the month': 150_000,
      // 4 050 000 income - 2 130 000 profit: the reserve's purchase and the dollar one are Game Club expenses too.
      'Game Club expenses in the month (every one the Bar did not pay)': 1_920_000,
      'Bar expenses in the month': 40_000,
      // Only the 70 000 cleaning bill that day, paid from collected money: nothing left the till (D4).
      [`A day's cash left on ${COLLECTED_SPEND_DAY}`]: 0,
      'Bar cost of goods sold in the month': 246_999.99,
      // The owner bot's day message and Telegram's day lines. 4 December: no daily cash, the 120 000
      // cleaning bill paid in cash, no bar sales.
      [`Bar sales on ${PURCHASE_DAY}`]: 0,
      [`The day's payment methods on ${PURCHASE_DAY}`]: 3,
      [`The day's cash net on ${PURCHASE_DAY}`]: -120_000,
      [`The day's terminal net on ${PURCHASE_DAY}`]: 0,
      [`The day's card net on ${PURCHASE_DAY}`]: 0,
      [`The day's playstation net on ${PURCHASE_DAY}`]: 0,
      // 10 December: 800 000 cash, 300 000 terminal and 50 000 PlayStation taken in, no expense off
      // the till, 360 000 of the cash went into dollars (D2): 440 000 left; 15 Cola at 10 000 and 9 Chips at 6 000.
      [`Bar sales on ${EXCHANGE_DAY}`]: 204_000,
      [`The day's payment methods on ${EXCHANGE_DAY}`]: 4,
      [`The day's cash net on ${EXCHANGE_DAY}`]: 440_000,
      [`The day's terminal net on ${EXCHANGE_DAY}`]: 300_000,
      [`The day's card net on ${EXCHANGE_DAY}`]: 0,
      [`The day's playstation net on ${EXCHANGE_DAY}`]: 50_000,
      // 15 Cola at 5 000 and 9 Chips at the averaged 2 444.4433...
      [`Bar cost of goods sold on ${EXCHANGE_DAY}`]: 96_999.99,
      'Stock purchases taken off bar money in the month': 319_999.9,
      [`Stock purchases on ${PURCHASE_DAY}`]: 69_999.9,
      // Cola 95 at 5 000 (20 December), Chips 81 at 2 444.4433... (10 December).
      'Stock value at the end of December (each product\'s last closing count)': 672_999.91,
      // The same counts with the 50 000 Cola restock of 25 December on top: the catalog today (D3).
      'Stock value in the running month (live stock at its current cost)': 722_999.91,
      // Cola holds 100 and Chips 60, both over their threshold of 5.
      'Products low on stock': 0,
      'Dollars held at the month end': 10,
      // 400 000 cash put in - the 300 000 purchase it paid; the 360 000 that bought dollars is the USD account's.
      "The reserve's sums at the month end (its UZS account, without the dollars)": 100_000,
      // 300 000 written on 8 December, 100 000 paid back on 14 December.
      'Debts still owed': 200_000,
      // D7: the same 200 000, read once or twice.
      "Debts still owed when the Telegram report's own rows are read twice": 200_000,
      [`Debts still owed at the end of ${EXCHANGE_DAY} (before the 100 000 payment)`]: 300_000,
      'New debts in the month (the Monthly Report and the Debts page it links to)': 300_000,
      [`New debts on ${DEBT_DAY} (the Daily Report and the Debts page it links to)`]: 300_000,
      // 8 December: the 300 000 debt is income, no money came in; 14 December: the 100 000 paid back is money in, not income.
      [`A day's Game Club income on ${DEBT_DAY}`]: 300_000,
      [`A day's Game Club money received on ${DEBT_DAY}`]: 0,
      [`A day's Game Club income on ${DEBT_PAYMENT_DAY}`]: 0,
      [`A day's Game Club money received on ${DEBT_PAYMENT_DAY}`]: 100_000,
      // 500 000 cash collected on 10 December - the 70 000 cleaning bill it paid.
      'Game Club collected money held today': 430_000,
      'Collected money held in cash today': 430_000,
      'Collected money held in terminal today': 0,
      'Collected money held in card today': 0,
      'Collected money held in playstation today': 0,
      // 100 000 of bar cash collected on 20 December, nothing spent from it.
      'Bar collected money held today': 100_000,
      // Money left per method less what collections took out of it: cash 450 000 - 430 000 held.
      'Game Club till (with the admin) today': 1_280_000,
      'The till in cash today': 20_000,
      'The till in terminal today': 810_000,
      'The till in card today': 300_000,
      'The till in playstation today': 150_000,
      // 504 000 sales - 319 999.90 stock (the 50 000 restock off on its own day, 225)
      // - 40 000 bar-paid - 100 000 collected = 44 000.10, in whole sums.
      'The bar till today': 44_000,
      // The 100 000 collected from the bar till on 20 December.
      'Bar money taken in the month': 100_000,
      // The 900 000 salary payment of 25 December; the 200 000 loan of 26 December on its own line (D1).
      "The month's salaries (paid as salary, no loans)": 900_000,
      "The month's loans to employees": 200_000,
      // 2 470 000 earned (the KPI rows below), 200 000 taken in terminal, the 400 000 reserve deposit, the 360 000 dollars.
      'Owner profit earned in the month: game_club': 2_470_000,
      'Owner profit taken in the month: game_club': 200_000,
      'Owner profit left to take in the month: game_club': 1_510_000,
      'Owner profit earned in the month: bar': 144_000.1,
      'Owner profit taken in the month: bar': 40_000,
      'Owner profit left to take in the month: bar': 104_000.1,
      'Owner profit left to take in the month, both sides': 1_614_000.1,
      'Owner profit taken in the month, both sides': 240_000,
      'The KPI profit base against Owner Profit: Game Club earned before the reserve paid anything': 1_930_000,
      'The KPI profit base against Owner Profit: Game Club earned with what the reserve paid': 2_470_000,
    });
  });
});

/**
 * `read` gives two surfaces' values of one figure; `difference` is a - b today.
 * Every owner decision (D1 to D9) is closed and asserted as an agreement above:
 * a new difference between two surfaces is either fixed or given a decision id
 * and pinned beside these until the owner rules on it.
 */
type PinnedDifference = { id: string; figure: string; read: () => { a: [string, number]; b: [string, number] }; difference: number };

/**
 * Differences that are the definition of each figure, not a decision: `difference` is a - b today.
 * B1: on an earlier day Reports' "Where the money is" shows the balance at the end of that day,
 * while get_collection_balances (the Collect form, the forms' limits, the owner bot) gives what the
 * till and collected money can still give from that day on, net of every later day. On the business
 * today the two are one figure (the agreements above).
 */
const BY_DESIGN_DIFFERENCES: PinnedDifference[] = [
  {
    id: 'B1',
    figure: `The cash till on ${EARLIER_DAY}: Reports' balance that day, the owner bot what it can still give (the 900 000 salary and the 200 000 loan come later)`,
    read: () => ({ a: ['reports', s.reportsWhereaboutsEarlierDay.tillByMethod.cash], b: ['ownerBot', s.ownerBotEarlierDay.till.cash] }),
    difference: 1_100_000,
  },
  {
    id: 'B1',
    figure: `The cash till on ${EARLIER_DAY}: the owner bot and the balances RPC are one read`,
    read: () => ({ a: ['ownerBot', s.ownerBotEarlierDay.till.cash], b: ['balances', s.balancesEarlierDay.cash.till] }),
    difference: 0,
  },
  {
    id: 'B1',
    figure: `Collected cash on ${EARLIER_DAY}: Reports' balance that day, the balances RPC what it can still give (the 70 000 cleaning bill comes later)`,
    read: () => ({ a: ['reports', s.reportsWhereaboutsEarlierDay.collectedByMethod.cash], b: ['balances', s.balancesEarlierDay.cash.collected] }),
    difference: 70_000,
  },
];

describe('by-design differences on the same club (each is the figure\'s definition)', () => {
  it.each(BY_DESIGN_DIFFERENCES)('$id: $figure', ({ read, difference }) => {
    const { a, b } = read();
    expect(a[1] - b[1]).toBe(difference);
  });
});

describe('closed decisions on the same club (docs/plans/close-known-differences.md)', () => {
  it("D1: Telegram's salaries are the Salaries page's paid, the loan on its own line, and the two make the month's cash out", () => {
    expect(s.telegram.monthMoney).toMatchObject({ salaries: s.salaryMonth.paid, loans: s.salaryMonth.loans });
    // No salary was repaid from salary this month, so paid + lent is all that left as salary.
    expect(s.telegram.monthMoney!.salaries! + s.telegram.monthMoney!.loans!).toBe(s.salaryMonth.cashOut);
  });

  it("D2: the exchange day's cash in Telegram and the owner bot is Reports' day, the 360 000 sent into dollars shown as the exchange", () => {
    const telegramCash = s.telegramExchangeDay.dayByMethod!.find((row) => row.method === 'cash')!;
    const botCash = s.ownerBotMessageExchangeDay.methods.find((row) => row.method === 'cash')!;
    expect(telegramCash).toEqual({ method: 'cash', moneyIn: 800_000, moneyOut: 0, exchanged: -360_000, net: 440_000 });
    expect(botCash).toEqual(telegramCash);
    expect(telegramCash.net).toBe(reportsDay(s.reports, EXCHANGE_DAY).cash);
  });

  it('D3: the stock value is live in the running month and counted once the month is past, by one rule on the Dashboard and in Telegram', () => {
    // The report on December's last day, sent on 1 January: a past month, on the counts.
    expect(s.telegram.inventoryValue).toBe(s.dashboardLastMonth.inventoryValue);
    // The report on 10 December, sent on 11 December: the running month, on the catalog's stock.
    expect(s.telegramExchangeDay.inventoryValue).toBe(s.dashboard.inventoryValue);
    expect(s.dashboard.inventoryValue - s.telegram.inventoryValue).toBe(50_000);
  });

  it('D6: bar money left is one number to the last bit, whether a surface adds the month in one pass or in SQL', () => {
    // 504 000 - 319 999.9 - 40 000 in doubles is 144 000.09999999998: each figure is rounded to the tiyin at its end.
    const onePass = {
      reports: s.reports.barLeft, assistant: moneyLine('bar').left, dashboard: s.dashboard.barIncome, telegram: s.telegram.barMoneyLeft, monthlyReport: s.monthlyReport.barCashLeft,
    };
    const sql = { ownerProfitEarned: s.ownerMonth.bar.earned, kpiBase: s.kpiBase.bar_earned };
    expect(new Set([...Object.values(onePass), ...Object.values(sql)])).toEqual(new Set([144_000.1]));
  });

  it('D5: a failed reserve read fails the figure on every surface (the Reserve page as the Dashboard and Telegram), never a partial sum', () => {
    for (const read of [s.reservePageOnFailedRead, s.dashboardOnFailedRead]) {
      expect(read).toBeInstanceOf(Error);
      expect((read as Error).message).toBe('reserve purchases unavailable');
    }
  });

  it("D8: income and money received are one figure each on the Dashboard's day sheet and Reports' day, the debt day listed in Reports with no entry", () => {
    // 8 December: only the 300 000 debt. Reports lists the day (no entry under it) for its "On debt".
    expect(reportsDay(s.reports, DEBT_DAY)).toMatchObject({ received: 0, income: 300_000, debtsWritten: 300_000, total: 0, activities: [] });
    expect(dashboardDay(DEBT_DAY).gameClub).toMatchObject({ recorded: true, income: 300_000, received: 0, debtsPaidBack: 0, debtIncome: 300_000 });
    // 14 December: only the 100 000 paid back in cash. Money in on both, income on neither.
    expect(reportsDay(s.reports, DEBT_PAYMENT_DAY)).toMatchObject({ received: 100_000, income: 0, debtsWritten: 0, cash: 100_000 });
    expect(dashboardDay(DEBT_PAYMENT_DAY).gameClub).toMatchObject({ recorded: false, income: 0, received: 100_000, debtsPaidBack: 100_000 });
    // No period figure moved: the month's money in is still every day's money received.
    expect(s.reports.days.reduce((sum, day) => sum + day.received, 0)).toBe(s.reports.totalCollected);
  });

  it("D4: the assistant's month and days are Reports' (dollar amounts and collected-paid marks applied)", () => {
    expect(moneyLine('gameClub')).toMatchObject({ collected: s.reports.totalCollected, expenses: s.reports.gameClubExpenses, left: s.reports.gameClubLeft });
    expect(moneyLine('bar').left).toBe(s.reports.barLeft);
    // Every money figure of each day with an entry; the activity lists differ only by Reports' author
    // names. The debts written (a day's income, D8) are Reports' alone: the assistant reads no day row.
    const days = (report: MoneyReport) => report.days
      .filter(isMoneyDay)
      .map((day) => ({ ...day, income: null, debtsWritten: null, activities: day.activities.length }));
    expect(days(s.assistantReport)).toEqual(days(s.reports));
    expect(s.assistantReport.usd).toBe(s.reports.usd);
  });
});

describe('the bar: one use case, three figures (docs/plans/one-bar-use-case.md)', () => {
  it("every surface's bar profit is loadBarSummary's", () => {
    const surfaces = {
      dashboard: s.dashboard.barProfit,
      monthlyReport: s.monthlyReport.barProfit,
      financialAnalysis: s.analysis.indicators.bar.left,
      telegram: s.telegram.monthBarProfit,
      assistant: summary('barProfit'),
    };
    for (const [surface, profit] of Object.entries(surfaces)) expect(profit, surface).toBe(s.bar.period.profit);
    // 504 000 sales - 246 999.99 cost of goods sold - 40 000 bar expenses (the pinned figure).
    expect(s.bar.period.profit).toBe(217_000.01);
  });

  it("every surface's bar left for the month is loadBarSummary's, owner profit's earned (SQL) included", () => {
    const surfaces = {
      dashboard: s.dashboard.barIncome,
      reports: s.reports.barLeft,
      barMoneyDetails: barMoneyDetailsHeadline().moneyLeft,
      monthlyReport: s.monthlyReport.barCashLeft,
      ownerProfitEarned: s.ownerMonth.bar.earned,
      telegram: s.telegram.barMoneyLeft,
      assistant: moneyLine('bar').left,
    };
    for (const [surface, left] of Object.entries(surfaces)) expect(left, surface).toBe(s.bar.period.moneyLeft);
    expect(s.bar.period.moneyLeft).toBe(144_000.1);
  });

  it('the bar money details headline is the range in one pass, not the sum of the rounded days (MD-R08)', () => {
    // Two days of 2 000 bar sales and one unit bought at 1 000.7549: each day 999.25 left, the range 1 998.49.
    const twoDays = {
      stockRows: [{ date: '2026-12-01', bar_income: 2_000, bar_cost: 0 }, { date: '2026-12-02', bar_income: 2_000, bar_cost: 0 }],
      purchaseRows: ['2026-12-01', '2026-12-02'].map((date) => ({ date, quantity: 1, cost_price: 1_000.7549, comment: null })),
      expenseRows: [],
    };
    const details = buildBarMoneyDetails(twoDays.stockRows, twoDays.purchaseRows, twoDays.expenseRows, [], []);
    const headline = summarizeMoneyDetailRows(details.rows, undefined, details.totals).moneyLeft;
    expect(details.rows.map((row) => row.moneyLeft)).toEqual([999.25, 999.25]);
    expect(headline).toBe(1_998.49);
    expect(headline).toBe(buildClubMoney({ collected: 0, ...twoDays, shortageSalaryRows: [] }).barMoneyLeft);
    expect(headline).toBe(buildBarSummary({ ...twoDays, shortageSalaryRows: [] }).moneyLeft);
  });

  it('"In the bar till now" is loadBarSummary\'s on Reports and the bar money details page', () => {
    expect(s.bar.tillNow).not.toBeNull();
    expect(s.reportsBarTill).toBe(s.bar.tillNow);
    expect(s.barMoneyDetailsTillNow).toBe(s.bar.tillNow);
  });

  it("the bridge from bar left for the month to the till now starts at every surface's bar left and ends in Reports' card, adding up as shown", () => {
    const lines = s.bar.tillBridge!;
    expect(lines).not.toBeNull();
    const periodLeft = lines.find((line) => line.key === 'periodLeft')!.amount;
    for (const [surface, left] of Object.entries({
      barSummary: s.bar.period.moneyLeft, dashboard: s.dashboard.barIncome, reports: s.reports.barLeft, barMoneyDetails: barMoneyDetailsHeadline().moneyLeft,
    })) expect(periodLeft, surface).toBe(left);
    expect(lines.at(-1)).toEqual({ key: 'tillNow', amount: s.reportsBarTill });
    // The Dashboard and the bar money details read it over the figures they already have: the same lines.
    expect(s.pageTillBridges).toEqual({ dashboard: lines, barMoneyDetails: lines });
    // Nothing in the till before December; 144 000.10 left for December, exactly the 100 000 collected on
    // 20 December. The 50 000 Cola restock bought after the last count (20 December) is off the till on its
    // own day (225), as it is off December's bar left: no line adds it back. The till keeps whole sums: the
    // 0.10 has no line before or after the period to take it, so it is not shown, and the lines as shown
    // (144 000 - 100 000) are the till's 44 000.
    expect(lines).toEqual([
      { key: 'periodLeft', amount: 144_000.1 },
      { key: 'collected', amount: -100_000 },
      { key: 'tillNow', amount: 44_000 },
    ]);
    const shown = (amount: number) => Math.sign(amount) * Math.round(Math.abs(amount));
    expect(lines.slice(0, -1).reduce((sum, line) => sum + shown(line.amount), 0)).toBe(s.reportsBarTill);
  });

  it('the bridge goes from bar profit to bar left for the month, its lines adding up exactly', () => {
    const { bridge, profit, moneyLeft } = s.bar.period;
    expect(bridge[0]).toEqual({ key: 'profit', amount: profit });
    expect(bridge[bridge.length - 1]).toEqual({ key: 'moneyLeft', amount: moneyLeft });
    const tiyin = (amount: number) => Math.round(amount * 100);
    expect(bridge.slice(0, -1).reduce((sum, line) => sum + tiyin(line.amount), 0)).toBe(tiyin(moneyLeft));
    // 319 999.90 of stock bought against 246 999.99 of goods sold: 72 999.91 still on the shelf.
    expect(bridge).toEqual([
      { key: 'profit', amount: 217_000.01 },
      { key: 'stockNotSold', amount: -72_999.91 },
      { key: 'moneyLeft', amount: 144_000.1 },
    ]);
  });
});

// Last in the file: it writes to the club, after every surface above was read.
describe('bar profit carried over from November is in the bar till on every surface, and in nothing else (234)', () => {
  const CARRIED = 700_000;

  it('moves every till and the lines that explain it by the carried sum', async () => {
    const { member, service, clubId } = club;
    const { error } = await service.from('owner_profit_carryovers').insert({
      club_id: clubId, from_month: '2026-11-01', source: 'bar', payment_method: null, amount: CARRIED, created_by: (await member.auth.getUser()).data.user!.id,
    });
    expect(error).toBeNull();
    const till = s.reportsBarTill! + CARRIED;
    const [balances, reads, barTillNow, sources, bar, january, barFlows, money, collected, dashboard] = await Promise.all([
      fetchCollectionBalances(member, clubId, BUSINESS_DATE),
      readMoneyWhereabouts(member, clubId, { period: RANGE, businessToday: BUSINESS_DATE, reserve: true }),
      loadBarTillNow(member, clubId, BUSINESS_DATE),
      loadMoneySourceHoldings(member, clubId, BUSINESS_DATE, { isOwner: true }),
      loadBarSummary(member, clubId, RANGE, BUSINESS_DATE),
      loadBarSummary(member, clubId, JANUARY, JANUARY_TODAY),
      fetchBarTillBreakdown(member, clubId, BUSINESS_DATE),
      loadMoneyReport(member, clubId, RANGE, { dollarAmounts: true, collectedPaid: true, debtsWritten: true })
        .then((report) => withMoneyReportAuthors(member, clubId, RANGE, report)),
      loadCollectedMoney(member, clubId, RANGE),
      loadBarTillBridge(member, clubId, { range: RANGE, period: s.dashboardData.bar, tillNow: till }, BUSINESS_DATE),
    ]);
    const whereabouts = buildPeriodMoneyWhereabouts({
      period: RANGE, businessToday: BUSINESS_DATE, periodMethods: money.report.paymentMethods, periodCollectedMoves: money.ledgers.collectedMoves,
      tillBalance: reads.tillBalance, barTillOnDay: reads.barTillOnBalanceDay, barCollectedOnDay: reads.barCollectedOnBalanceDay,
    });
    expect({
      reportsBarMoneyNow: reads.barMoneyNow!.till,
      reportsWithTheAdmin: whereabouts.till.bar,
      barMoneyDetailsAndDashboard: barTillNow,
      collectFormHolds: balances!.bar.shownTill,
      salaryForm: moneySourceHeld('bar', 'cash', sources.holdings),
      barSummaryAndCollectedPage: bar.tillNow,
      januaryTill: january.tillNow,
    }).toEqual({
      reportsBarMoneyNow: till, reportsWithTheAdmin: till, barMoneyDetailsAndDashboard: till, collectFormHolds: till, salaryForm: till,
      barSummaryAndCollectedPage: till, januaryTill: till,
    });
    // What can be collected moves by the same sum.
    expect(balances!.bar.till).toBe(s.balances.bar.till + CARRIED);

    expect(barTillBreakdown(barFlows!, till)).toEqual([{ key: 'carriedOver', amount: CARRIED }, ...s.barTillLines]);
    expect(bar.tillBridge).toEqual([
      { key: 'periodLeft', amount: 144_000.1 },
      { key: 'carriedOver', amount: CARRIED },
      { key: 'collected', amount: -100_000 },
      { key: 'tillNow', amount: till },
    ]);
    expect(dashboard).toEqual(bar.tillBridge);
    // January has it inside what was in the till before it.
    expect(january.tillBridge!.map((line) => line.key)).toEqual(['carriedIn', 'periodLeft', 'tillNow']);

    // Not sales, not bar left, not collected, not Game Club money.
    expect(bar.period).toEqual(s.bar.period);
    expect(bar.taken).toBe(s.bar.taken);
    expect(money.report).toEqual(s.reports);
    expect(buildCollectedView(collected.moves, { range: RANGE, businessToday: BUSINESS_DATE })).toEqual(s.collectedPage);
    expect(reads.barMoneyNow!.collected).toBe(s.reportsBarMoney.collected);
    expect({ ...balances, bar: null }).toEqual({ ...s.balances, bar: null });
    expect(whereabouts.till.gameClub).toBe(s.reportsWhereabouts.till.gameClub);
  });
});
