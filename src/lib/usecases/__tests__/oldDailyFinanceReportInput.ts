import { buildInventoryValue, inventoryValueOn } from '@/lib/calculations/inventoryView';
import { summarizeCollectedMoney, type CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import {
  calculateAverageDailyIncome,
  calculateDashboardTotals,
  calculateGameClubDayByPaymentMethod,
  getAverageIncomeDayCounts,
  percentChange,
} from '@/lib/calculations/dashboardMetrics';
import { calculateOutstandingDebtsAsOf } from '@/lib/calculations/debtsView';
import type { AnalysisLedgers } from '@/lib/calculations/financialAnalysis';
import { buildMoneyWhereabouts } from '@/lib/calculations/moneyWhereaboutsView';
import { buildDrillSankey } from '@/lib/calculations/sankeyDrill';
import { listLowStockProducts } from '@/lib/calculations/stock';
import { listUncollectedDays } from '@/lib/calculations/uncollectedDays';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import {
  buildDailyGameClubIncomeSeries,
  buildDailyPlaystationIncomeSeries,
  buildReportMonthForecast,
  internetPaymentDueDate,
  monthStartIso,
  previousComparableMonthRangeIso,
  reportDayMoneyChecks,
  selectDayPaymentMethods,
  summarizeExpenseCategories,
  summarizeMonthMoney,
  summarizePromoGiveaways,
  summarizeStockCorrectionsForReport,
  summarizeStockWriteOffsForReport,
  type DailyFinanceCollectedMoney,
  type DailyFinanceReportInput,
  type DailyFinanceReportRows,
} from '@/lib/telegram/dailyFinanceReport';

/**
 * The oracle of the Telegram report's figures for the golden tests
 * (docs/plans/unified-repositories-use-cases.md, slice 9):
 * `buildDailyFinanceReportInput` and `reportCollectedMoney` of
 * `telegram/dailyFinanceReport.ts` at HEAD 67e2790d, copied verbatim (only
 * the names get an `old` prefix), before they moved to
 * `usecases/telegramReportFigures.ts`. The helpers they call did not move.
 * Three lines follow the owner's decisions since (docs/plans/close-known-differences.md),
 * each marked: the month's salaries (D1), the day's exchanges (D2) and the
 * stock value's basis (D3). The bar's profit keeps its old formula (sales -
 * cost of goods - bar expenses, over parts already rounded); the report takes
 * it from the one bar function, rounded once (D6, docs/plans/one-bar-use-case.md),
 * so the golden test compares those two fields to the tiyin.
 */

export function oldBuildDailyFinanceReportInput(rows: DailyFinanceReportRows): DailyFinanceReportInput {
  const monthRange = { from: monthStartIso(rows.businessDate), to: rows.businessDate };
  const previousMonthRange = previousComparableMonthRangeIso(rows.businessDate);
  const dailyDebtRows = rows.debtRows.filter((row) => row.date === rows.businessDate);
  const monthDebtRows = rows.debtRows.filter(
    (row) => Boolean(row.date && row.date >= monthRange.from && row.date <= monthRange.to),
  );
  const dailyDebtPaymentRows = (rows.debtPaymentRows ?? []).filter(
    (row) => row.date === rows.businessDate,
  );
  const monthDebtPaymentRows = (rows.debtPaymentRows ?? []).filter(
    (row) => row.date >= monthRange.from && row.date <= monthRange.to,
  );
  const movesIn = (range: { from: string; to: string }) => (rows.reserveMoves ?? [])
    .filter((move) => move.date >= range.from && move.date <= range.to);
  const dailyTotals = calculateDashboardTotals(
    rows.cashRows,
    rows.stockRows,
    rows.stockPurchaseRows,
    rows.expenseRows,
    rows.productRows ?? [],
    dailyDebtRows,
    dailyDebtPaymentRows,
    rows.debtRows,
    movesIn({ from: rows.businessDate, to: rows.businessDate }),
  );
  const monthTotals = calculateDashboardTotals(
    rows.monthCashRows ?? rows.cashRows,
    rows.monthStockRows ?? rows.stockRows,
    rows.monthStockPurchaseRows ?? rows.stockPurchaseRows,
    rows.monthExpenseRows ?? rows.expenseRows,
    [],
    monthDebtRows,
    monthDebtPaymentRows,
    rows.debtRows,
    movesIn(monthRange),
  );
  const previousMonthDebtRows = rows.debtRows.filter((row) =>
    Boolean(row.date && row.date >= previousMonthRange.from && row.date <= previousMonthRange.to));
  const previousMonthTotals = calculateDashboardTotals(
    rows.previousMonthCashRows ?? [],
    rows.previousMonthStockRows ?? [],
    rows.previousMonthStockPurchaseRows ?? [],
    rows.previousMonthExpenseRows ?? [],
    [],
    previousMonthDebtRows,
    rows.previousMonthDebtPaymentRows ?? [],
    rows.debtRows,
    movesIn(previousMonthRange),
  );
  // Same day counts as the dashboard and financial analysis (latest cash entry or new debt).
  const averageRevenueDayCount = getAverageIncomeDayCounts(monthRange, {
    cashRows: rows.monthCashRows ?? rows.cashRows,
    debtRows: monthDebtRows,
    stockRows: [],
  }).gameClub;
  const previousAverageDayCount = getAverageIncomeDayCounts(previousMonthRange, {
    cashRows: rows.previousMonthCashRows ?? [],
    debtRows: previousMonthDebtRows,
    stockRows: [],
  }).gameClub;
  // The bar counts its days through its own latest closing count, as on the dashboard.
  const barDayCount = getAverageIncomeDayCounts(monthRange, {
    cashRows: [],
    debtRows: [],
    stockRows: rows.monthStockRows ?? rows.stockRows,
  }).bar;
  const previousBarDayCount = getAverageIncomeDayCounts(previousMonthRange, {
    cashRows: [],
    debtRows: [],
    stockRows: rows.previousMonthStockRows ?? [],
  }).bar;
  const averageDailyBarSales = calculateAverageDailyIncome(monthTotals.barSales, barDayCount);
  const previousAverageDailyBarSales = calculateAverageDailyIncome(previousMonthTotals.barSales, previousBarDayCount);
  const previousAverageDailyGameClubIncome = calculateAverageDailyIncome(
    previousMonthTotals.gameClubIncome,
    previousAverageDayCount,
  );
  const businessDayStartHour = rows.businessDayStartHour ?? 0;
  // Each product's latest closing count on or before the day, however old (`counted`: D3, the Dashboard's
  // running month shows live stock instead).
  const previousInventoryValue = buildInventoryValue({
    basis: 'counted',
    rows: rows.previousMonthInventoryRows ?? [],
    asOf: previousMonthRange.to,
    businessDayStartHour,
  });
  // Valued as the Dashboard values it since D3: live stock for the running month's last closed day.
  const inventoryValue = rows.inventoryRows === undefined
    ? dailyTotals.inventoryValue
    : inventoryValueOn({
      asOf: rows.businessDate,
      businessToday: rows.liveStockProducts ? rows.currentBusinessDate ?? null : null,
      liveDays: 'lastClosedDay',
      products: rows.liveStockProducts ?? [],
      rows: rows.inventoryRows,
      businessDayStartHour,
    });
  const averageDailyGameClubIncome = calculateAverageDailyIncome(
    monthTotals.gameClubIncome,
    averageRevenueDayCount,
  );
  const monthToDateRevenue = monthTotals.gameClubIncome;
  // PlayStation money over the same counted days as the club's daily average.
  const averageDailyPlaystationIncome = calculateAverageDailyIncome(monthTotals.playstationIncome, averageRevenueDayCount);
  const previousAverageDailyPlaystationIncome = calculateAverageDailyIncome(
    previousMonthTotals.playstationIncome,
    previousAverageDayCount,
  );
  const monthLedgers: AnalysisLedgers = {
    cashRows: rows.monthCashRows ?? rows.cashRows,
    stockRows: rows.monthStockRows ?? rows.stockRows,
    purchaseRows: rows.monthStockPurchaseRows ?? rows.stockPurchaseRows,
    expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
    debtRows: monthDebtRows,
    debtPaymentRows: monthDebtPaymentRows,
  };
  const monthMoney = summarizeMonthMoney({
    month: monthRange.from.slice(0, 7),
    cashRows: rows.monthCashRows ?? rows.cashRows,
    expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
    debtPaymentRows: monthDebtPaymentRows,
    exchangeRows: rows.monthExchangeRows,
    reserveMoves: movesIn(monthRange),
    withdrawalRows: rows.withdrawalRows,
    // The Salaries page's paid and loans since D1.
    salaryMonth: rows.salaryMonth,
  });
  // Where the money is at the end of the report date, counted as Reports counts it (`buildMoneyWhereabouts`).
  const whereabouts = rows.collectedMoves
    ? buildMoneyWhereabouts({ day: rows.businessDate, left: monthMoney.byMethod, collectedMoves: rows.collectedMoves, reserve: rows.reserveHoldings ?? null })
    : undefined;

  return {
    clubName: rows.clubName,
    businessDateLabel: rows.businessDateLabel,
    gameClubIncome: dailyTotals.gameClubIncome,
    computerIncome: dailyTotals.computerIncome,
    debtIncome: dailyTotals.debtIncome,
    debtPaymentsReceived: dailyTotals.debtPaymentsCollected,
    playstationIncome: dailyTotals.playstationIncome,
    barSales: dailyTotals.barSales,
    barCost: dailyTotals.barCost,
    gameClubProfit: dailyTotals.gameClubIncome - dailyTotals.gameClubExpenses,
    barProfit: dailyTotals.barSales - dailyTotals.barCost - dailyTotals.barExpenses,
    stockPurchases: dailyTotals.stockPurchaseCost,
    gameClubExpenses: dailyTotals.gameClubExpenses,
    barExpenses: dailyTotals.barExpenses,
    gameClubExpenseCategories: summarizeExpenseCategories(rows.expenseRows, 'game_club'),
    barExpenseCategories: summarizeExpenseCategories(rows.expenseRows, 'bar'),
    monthToDateRevenue,
    gameClubMoneyLeft: monthTotals.gameClubMoneyLeft,
    averageDailyGameClubIncome,
    barMoneyLeft: monthTotals.barIncome,
    inventoryValue,
    averageDailyGameClubIncomeChange: percentChange(
      averageDailyGameClubIncome,
      previousAverageDailyGameClubIncome,
    ),
    barMoneyLeftChange: percentChange(monthTotals.barIncome, previousMonthTotals.barIncome),
    inventoryValueChange: percentChange(inventoryValue, previousInventoryValue),
    activeDebts: calculateOutstandingDebtsAsOf(
      rows.debtRows,
      rows.laterDebtPaymentRows ?? [],
      rows.businessDate,
    ),
    monthBarSales: monthTotals.barSales,
    monthGameClubProfit: monthTotals.gameClubIncome - monthTotals.gameClubExpenses,
    monthBarProfit: monthTotals.barSales - monthTotals.barCost - monthTotals.barExpenses,
    monthGameClubSankey: buildDrillSankey({ kind: 'gameClub' }, monthLedgers),
    monthBarSankey: buildDrillSankey({ kind: 'bar' }, monthLedgers),
    monthDailyGameClubIncome: buildDailyGameClubIncomeSeries(
      rows.monthCashRows ?? rows.cashRows,
      monthDebtRows,
      monthRange,
    ),
    monthPlaystationIncome: monthTotals.playstationIncome,
    averageDailyPlaystationIncome,
    averageDailyPlaystationIncomeChange: percentChange(averageDailyPlaystationIncome, previousAverageDailyPlaystationIncome),
    averageDailyBarSales,
    averageDailyBarSalesChange: percentChange(averageDailyBarSales, previousAverageDailyBarSales),
    monthDailyPlaystationIncome: buildDailyPlaystationIncomeSeries(rows.monthCashRows ?? rows.cashRows, monthRange),
    lowStockProducts: rows.lowStockProductRows === undefined
      ? undefined
      : listLowStockProducts(rows.lowStockProductRows),
    promoGiveaways: rows.giveawayRows === undefined
      ? undefined
      : summarizePromoGiveaways(rows.giveawayRows),
    stockWriteOffs: rows.writeOffRows === undefined
      ? undefined
      : summarizeStockWriteOffsForReport(rows.writeOffRows),
    stockCorrections: rows.writeOffRows === undefined
      ? undefined
      : summarizeStockCorrectionsForReport(rows.writeOffRows),
    stockShortageCharges: rows.shortageCharges?.names.length ? rows.shortageCharges : undefined,
    internetPaymentDueDate: rows.sendDate
      ? internetPaymentDueDate(rows.sendDate, rows.internetPaymentDay)
      : null,
    monthMoney,
    monthForecast: rows.forecastLedgers
      ? buildReportMonthForecast(rows.businessDate, rows.forecastLedgers)
      : undefined,
    moneyChecks: rows.moneyChecks === undefined
      ? undefined
      : reportDayMoneyChecks(rows.moneyChecks, rows.businessDate),
    // Reports' day since D2: the day's exchanges counted.
    dayByMethod: selectDayPaymentMethods(
      calculateGameClubDayByPaymentMethod(rows.businessDate, rows.cashRows, rows.expenseRows, rows.debtPaymentRows ?? [], rows.monthExchangeRows ?? []),
      rows.enabledPaymentMethods ?? normalizePaymentMethods(undefined),
    ),
    // The till is each method's money left this month (Reports' cards) less what collections took out of it.
    moneyWhereabouts: whereabouts?.summary ?? undefined,
    collectedMoney: rows.collectedMoves ? oldReportCollectedMoney(rows.collectedMoves) : undefined,
    uncollectedDays: rows.collectedMoves && whereabouts && rows.collectedDayDates
      ? listUncollectedDays({
        from: monthRange.from,
        to: rows.businessDate,
        cashRows: rows.monthCashRows ?? rows.cashRows,
        expenseRows: rows.monthExpenseRows ?? rows.expenseRows,
        debtPaymentRows: monthDebtPaymentRows,
        exchangeRows: rows.monthExchangeRows,
        collectedMoves: rows.collectedMoves,
        reserveMoves: movesIn(monthRange),
        collectedDates: rows.collectedDayDates,
        // What "With the admin" holds per method: the days never add up to more.
        tillHeld: whereabouts.tillByMethod,
      })
      : undefined,
  };
}

/**
 * The month's collected money for the month image: the Game Club totals of the
 * same moves `moneyWhereabouts.collected` is what is left of.
 */
function oldReportCollectedMoney(moves: readonly CollectedMoneyMove[]): DailyFinanceCollectedMoney {
  const { collected, spent, toReserve, taken } = summarizeCollectedMoney(moves);
  return {
    collected: collected.total,
    spent: spent.total,
    toReserve: toReserve.total,
    ...(taken.total ? { taken: taken.total } : {}),
  };
}
