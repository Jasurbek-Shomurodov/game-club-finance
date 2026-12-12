import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatasetLoader } from '@/lib/assistant/loaders';
import { buildDashboardDataFromSnapshot, getDashboardSnapshotRanges } from '@/lib/calculations/dashboardSnapshot';
import { calculateFinancialReportTotals, calculateManualIncome, sumDebtIncome, type FinancialReportTotals } from '@/lib/calculations/dailyReport';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import { fetchSalaryLedger } from '@/lib/repositories/salaries';
import { fetchDashboardSnapshot } from '@/lib/supabase/dashboardSnapshot';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchOwnerMoney } from '@/lib/supabase/ownerMoney';
import type { DailyFinanceReportInput } from '@/lib/telegram/dailyFinanceReport';
import { buildDailyFinanceTelegramReport } from '@/lib/telegram/sendDailyFinanceReport';
import { loadMoneyReport, withMoneyReportAuthors } from './moneyReport';
import { loadSalaryOverview } from './salaries';
import { BUSINESS_DATE, MONTH, RANGE, startAgreementClub, type AgreementClub } from './__tests__/agreementClub';

/**
 * Level 2 of the cross-surface agreement test (docs/plans/unified-repositories-use-cases.md, 3.6).
 * Level 1 (src/lib/calculations/agreement.test.ts) holds the formulas to one
 * number on in-memory rows; this holds the surfaces' real entry points to one
 * number on one club in PGlite with every migration, read through supabase-js,
 * RLS and the RPCs: a page or the Telegram report that reads a figure some
 * other way fails here even when every formula agrees. Each surface is read by
 * the functions it calls itself: Reports' `loadReport` calls `loadMoneyReport`
 * and then `withMoneyReportAuthors`, the assistant's money dataset
 * `loadMoneyReport` alone (through `createDatasetLoader`), the Dashboard
 * `fetchDashboardSnapshot` and `buildDashboardDataFromSnapshot`, Salaries
 * `loadSalaryOverview`, Owner Profit `fetchOwnerMoney`, Telegram
 * `buildDailyFinanceTelegramReport`, the Monthly Report `loadFinanceReportRows`
 * and `fetchReserveMoves` with `calculateFinancialReportTotals` per day (the
 * Daily Report and Daily Cash read one day the same way). A page's own
 * rendering is not run.
 *
 * The club and its November are in __tests__/agreementClub.ts. Where two
 * surfaces really disagree today the difference is pinned in KNOWN_DIFFERENCES
 * with the owner's decision id (section 5 of the plan).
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

/** The day 360 000 cash went into dollars (D2) and the collect day. */
const EXCHANGE_DAY = '2026-11-10';
/** The day 70 000 of collected money paid a cleaning bill (D4). */
const COLLECTED_SPEND_DAY = '2026-11-21';

interface Surfaces {
  reports: MoneyReport;
  assistantReport: MoneyReport;
  assistantMoney: Record<string, unknown>[];
  assistantSummary: Record<string, unknown>[];
  dashboard: NonNullable<ReturnType<typeof buildDashboardDataFromSnapshot>>['totals'];
  salaryMonth: Awaited<ReturnType<typeof loadSalaryOverview>>['club']['monthSalary'];
  kpiBase: Awaited<ReturnType<typeof fetchSalaryLedger>>['monthlyProfit'][number];
  ownerMonth: Awaited<ReturnType<typeof fetchOwnerMoney>>['balancesByMonth'][string];
  telegram: DailyFinanceReportInput;
  telegramExchangeDay: DailyFinanceReportInput;
  monthlyReport: Omit<FinancialReportTotals, 'barUnitsSold' | 'barGrossProfit'>;
}

let club: AgreementClub;
let s: Surfaces;

/**
 * The Monthly Report's month: its rows and reserve moves, one
 * `calculateFinancialReportTotals` per day (a day's first cash entry, its new
 * debts and its bar reserve moves), and the days added up, as the page does.
 */
async function readMonthlyReport() {
  const [rows, reserveMoves] = await Promise.all([
    loadFinanceReportRows(club.member, club.clubId, RANGE.from, RANGE.to, 'range'),
    fetchReserveMoves(club.member, club.clubId, RANGE.from, RANGE.to),
  ]);
  if (!rows.data) throw rows.error ?? new Error('no finance report rows');
  const data = rows.data;
  const on = <T extends { date: string }>(items: readonly T[], date: string) => items.filter((item) => item.date === date);
  const barMoves = reserveMoves.filter((move) => move.source === 'bar');
  const dates = [...new Set([data.cashRows, data.stockTotalRows, data.purchaseRows, data.expenseRows, data.debtRows, barMoves].flatMap((items) => items.map((item) => item.date)))];
  const days = dates.map((date) => {
    const cashEntry = on(data.cashRows, date)[0];
    return calculateFinancialReportTotals({
      manualIncome: cashEntry ? calculateManualIncome(cashEntry) : 0,
      debtIncome: sumDebtIncome(on(data.debtRows, date)),
      stockRows: on(data.stockTotalRows, date),
      purchaseRows: on(data.purchaseRows, date),
      expenseRows: on(data.expenseRows, date),
      reserveMoves: on(barMoves, date),
    });
  });
  const keys = ['manualIncome', 'debtIncome', 'gameClubIncome', 'gameClubExpenses', 'gameClubProfit', 'barSales', 'barCost', 'stockPurchaseCost', 'barExpenses', 'barCashLeft', 'barProfit'] as const;
  return Object.fromEntries(keys.map((key) => [key, days.reduce((sum, day) => sum + day[key], 0)])) as Surfaces['monthlyReport'];
}

async function readTelegram(businessDate: string, now: string) {
  const before = telegramInputs.length;
  await buildDailyFinanceTelegramReport(club.service, { businessDate, chatId: 'agreement-chat', clubId: club.clubId, now: new Date(now) });
  expect(telegramInputs.length).toBe(before + 1);
  return telegramInputs[telegramInputs.length - 1];
}

beforeAll(async () => {
  club = await startAgreementClub();
  const { member, clubId } = club;
  const ranges = getDashboardSnapshotRanges(BUSINESS_DATE);
  const [reports, assistantReport, snapshot, overview, ledger, owner] = await Promise.all([
    // What the Reports page reads and builds (ReportsPage `loadReport`).
    loadMoneyReport(member, clubId, RANGE, { dollarAmounts: true, collectedPaid: true })
      .then((money) => withMoneyReportAuthors(member, clubId, RANGE, money)),
    // The same use case as the assistant's money dataset calls it (D4: neither option).
    loadMoneyReport(member, clubId, RANGE, { dollarAmounts: false, collectedPaid: false }),
    fetchDashboardSnapshot(member, clubId, ranges),
    loadSalaryOverview(member, clubId, { throughDate: BUSINESS_DATE, month: MONTH }),
    fetchSalaryLedger(member, clubId, BUSINESS_DATE),
    fetchOwnerMoney(member, clubId, BUSINESS_DATE),
  ]);
  if (snapshot.error || !snapshot.data) throw snapshot.error ?? new Error('no dashboard snapshot');
  const dashboard = buildDashboardDataFromSnapshot({ ...ranges, payload: snapshot.data, businessToday: BUSINESS_DATE });
  const loader = createDatasetLoader({ supabase: member, clubId, businessToday: BUSINESS_DATE, role: 'owner', featureAccess: null });
  const [assistantMoney, assistantSummary] = await Promise.all([
    loader.load({ dataset: 'money', ...RANGE }),
    loader.load({ dataset: 'summary', ...RANGE }),
  ]);
  const kpiBase = ledger.monthlyProfit.find((row) => row.period_month.startsWith(MONTH));
  if (!dashboard || !kpiBase) throw new Error('a surface returned nothing for the seeded month');
  s = {
    reports: reports.report,
    assistantReport: assistantReport.report,
    assistantMoney: assistantMoney.table.rows,
    assistantSummary: assistantSummary.table.rows,
    dashboard: dashboard.totals,
    salaryMonth: overview.club.monthSalary,
    kpiBase,
    ownerMonth: owner.balancesByMonth[MONTH],
    telegram: await readTelegram(BUSINESS_DATE, '2026-12-01T03:00:00Z'),
    telegramExchangeDay: await readTelegram(EXCHANGE_DAY, '2026-11-11T03:00:00Z'),
    monthlyReport: await readMonthlyReport(),
  };
}, 60_000);

afterAll(async () => {
  await club?.close();
});

const moneyLine = (line: string) => s.assistantMoney.find((row) => row.line === line) as Record<string, number>;
const summary = (metric: string) => s.assistantSummary.find((row) => row.metric === metric)?.value as number;
const reportsDay = (report: MoneyReport, date: string) => report.days.find((day) => day.date === date)!;

describe('one club, every surface (level 2)', () => {
  it('reads the seeded month on every surface', () => {
    // 3 850 000 taken in (cash, terminal, card, PlayStation and a debt payment), 1 710 000 left after
    // expenses, the reserve and the exchange; the bar's 450 000 sales less 250 000 stock and 40 000 bar-paid.
    expect(s.reports).toMatchObject({ totalCollected: 3_850_000, gameClubLeft: 1_710_000, barSales: 450_000, barLeft: 160_000, usd: 10 });
    expect(s.salaryMonth).toEqual({ earned: 3_000_000, paid: 900_000, cashOut: 1_100_000 });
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
        ownerProfitAvailable: s.ownerMonth.gameClub.available,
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
      },
    },
    {
      figure: 'Bar sales in the month',
      values: { reports: s.reports.barSales, assistant: summary('barSales'), dashboard: s.dashboard.barSales, telegram: s.telegram.monthBarSales, monthlyReport: s.monthlyReport.barSales },
    },
    {
      figure: 'Bar profit in the month',
      values: { assistant: summary('barProfit'), dashboard: s.dashboard.barProfit, telegram: s.telegram.monthBarProfit, monthlyReport: s.monthlyReport.barProfit },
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
      figure: 'Game Club expenses in the month (every one the Bar did not pay)',
      values: { reports: s.reports.gameClubAllExpenses, dashboard: s.dashboard.gameClubExpenses, monthlyReport: s.monthlyReport.gameClubExpenses },
    },
    {
      figure: 'Bar expenses in the month',
      values: { reports: s.reports.barExpenses, dashboard: s.dashboard.barExpenses, monthlyReport: s.monthlyReport.barExpenses },
    },
    {
      figure: 'Bar cost of goods sold in the month',
      values: { dashboard: s.dashboard.barCost, monthlyReport: s.monthlyReport.barCost },
    },
    {
      figure: 'Stock purchases taken off bar money in the month',
      values: { reports: s.reports.barPurchases, dashboard: s.dashboard.stockPurchaseCost, monthlyReport: s.monthlyReport.stockPurchaseCost },
    },
    {
      figure: 'Dollars held at the month end',
      values: { reports: s.reports.usd, telegramReserve: s.telegram.moneyWhereabouts!.reserveUsd },
    },
    {
      figure: 'Debts still owed',
      values: { dashboard: s.dashboard.activeDebts, telegram: s.telegram.activeDebts },
    },
    {
      figure: "The month's salary cash out (the loan too)",
      values: { salaries: s.salaryMonth.cashOut, telegram: s.telegram.monthMoney!.salaries },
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

  it('every surface shows one number for each figure', () => {
    for (const { figure, values } of agreements()) {
      const [first] = Object.values(values);
      expect({ figure, values }).toEqual({ figure, values: Object.fromEntries(Object.keys(values).map((surface) => [surface, first])) });
    }
  });

  it('pins the numbers, so a figure every surface gets wrong together still fails', () => {
    expect(Object.fromEntries(agreements().map(({ figure, values }) => [figure, Object.values(values)[0]]))).toEqual({
      'Game Club money left in the month': 1_710_000,
      'Bar money left in the month': 160_000,
      'Bar sales in the month': 450_000,
      'Bar profit in the month': 185_000,
      'Game Club income in the month': 4_050_000,
      'Game Club profit in the month': 2_130_000,
      'Money left in cash in the month': 450_000,
      'Money left in terminal in the month': 810_000,
      'Money left in card in the month': 300_000,
      'Money left in playstation in the month': 150_000,
      // 4 050 000 income - 2 130 000 profit: the reserve's purchase and the dollar one are Game Club expenses too.
      'Game Club expenses in the month (every one the Bar did not pay)': 1_920_000,
      'Bar expenses in the month': 40_000,
      'Bar cost of goods sold in the month': 225_000,
      'Stock purchases taken off bar money in the month': 250_000,
      'Dollars held at the month end': 10,
      'Debts still owed': 200_000,
      "The month's salary cash out (the loan too)": 1_100_000,
      'The KPI profit base against Owner Profit: Game Club earned before the reserve paid anything': 1_930_000,
      'The KPI profit base against Owner Profit: Game Club earned with what the reserve paid': 2_470_000,
    });
  });
});

/**
 * `read` gives two surfaces' values of one figure; `difference` is a - b today.
 * Closing a decision makes the two agree, so its row must move to the agreements.
 */
const KNOWN_DIFFERENCES: { id: string; figure: string; read: () => { a: [string, number]; b: [string, number] }; difference: number }[] = [
  {
    id: 'D1',
    figure: 'Salaries of the month: Telegram shows the cash out (the 200 000 loan too); Salaries shows what is paid as salary',
    read: () => ({ a: ['telegram', s.telegram.monthMoney!.salaries], b: ['salariesPaid', s.salaryMonth.paid] }),
    difference: 200_000,
  },
  {
    id: 'D2',
    figure: `A day's cash left (${EXCHANGE_DAY}): Telegram leaves out the 360 000 that day went into dollars, Reports counts it`,
    read: () => ({
      a: ['telegram', s.telegramExchangeDay.dayByMethod!.find((row) => row.method === 'cash')!.net],
      b: ['reports', reportsDay(s.reports, EXCHANGE_DAY).cash],
    }),
    difference: 360_000,
  },
  {
    id: 'D3',
    figure: 'Stock value at the month end: the Dashboard counts live stock (with the 25 November restock), Telegram the last closing count',
    read: () => ({ a: ['dashboard', s.dashboard.inventoryValue], b: ['telegram', s.telegram.inventoryValue] }),
    difference: 50_000,
  },
  {
    id: 'D4',
    figure: 'Dollars held: the assistant gives the 20-dollar expense no dollars, Reports takes them off',
    read: () => ({ a: ['assistant', s.assistantReport.usd], b: ['reports', s.reports.usd] }),
    difference: 20,
  },
  {
    id: 'D4',
    figure: `A day's cash left (${COLLECTED_SPEND_DAY}): the assistant takes the 70 000 collected money paid off the till, Reports does not`,
    read: () => ({
      a: ['assistant', reportsDay(s.assistantReport, COLLECTED_SPEND_DAY).cash],
      b: ['reports', reportsDay(s.reports, COLLECTED_SPEND_DAY).cash],
    }),
    difference: -70_000,
  },
];

describe('known differences on the same club (each waits on an owner decision)', () => {
  it.each(KNOWN_DIFFERENCES)('$id: $figure', ({ read, difference }) => {
    const { a, b } = read();
    expect(difference).not.toBe(0);
    expect(a[1] - b[1]).toBe(difference);
  });

  it('D4 leaves the month totals the assistant shows alone on this club', () => {
    expect(moneyLine('gameClub')).toMatchObject({ collected: s.reports.totalCollected, expenses: s.reports.gameClubExpenses, left: s.reports.gameClubLeft });
    expect(moneyLine('bar').left).toBe(s.reports.barLeft);
  });
});
