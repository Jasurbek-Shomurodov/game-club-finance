import type { SupabaseClient } from '@supabase/supabase-js';
import type { CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import type { DailyCashRow, ExpenseRow, InventorySnapshotRow, ProductValueRow, StockCountRow, StockPurchaseCostRow } from '@/lib/calculations/dashboardMetrics';
import type { InventoryCatalogRow } from '@/lib/calculations/inventoryView';
import type { MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import type { LowStockProductInput } from '@/lib/calculations/stock';
import {
  fetchClubBusinessDayStartHour,
  fetchClubEnabledPaymentMethods,
  fetchClubInternetPaymentDay,
  fetchClubName,
} from '@/lib/repositories/clubs';
import { fetchCollectedDayRows, type CollectedDayRow } from '@/lib/repositories/dailyCash';
import { fetchAdjustmentRowsOn, fetchGiveawayRowsOn, fetchInventoryCatalog, fetchLowStockProductRows } from '@/lib/repositories/inventory';
import { fetchMonthOwnerWithdrawals } from '@/lib/repositories/ownerProfit';
import { fetchReportWindowLedgers } from '@/lib/repositories/periodLedgers';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { fetchMoneyExchanges } from '@/lib/supabase/moneyExchanges';
import { fetchCollectedMoneyMovesWithOwnDays } from '@/lib/supabase/moneyCollections';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import type { ShortageSalaryRow } from '@/lib/calculations/shortageCharges';
import { lateTerminalDays } from '@/lib/calculations/uncollectedDays';
import { fetchShortageChargesOfDay, fetchShortageSalaryRows } from '@/lib/supabase/shortageCharges';
import type {
  DailyFinanceGiveawayRow,
  DailyFinanceReportDebtPaymentRow,
  DailyFinanceReportDebtRow,
  DailyFinanceReportLaterDebtPaymentRow,
  DailyFinanceShortageCharges,
  DailyFinanceWithdrawalRow,
  DailyFinanceWriteOffRow,
} from '@/lib/telegram/dailyFinanceReport';
import { serverTodayIso } from '@/lib/utils';
import type { EntryPaymentMethod } from '@/types';
import { loadDebtsAsOf } from './debts';
import { loadEarlierInventoryCounts, loadLiveStockValueProducts } from './inventory';
import { fetchOnlinePaymentsUse } from '@/lib/repositories/onlinePayments';
import { hasOnlinePayments, loadOnlinePayments, loadUnlinkedOnlinePayments, type OnlinePayments } from './onlinePayments';
import { loadReserve } from './reserve';
import { loadSalaryMonthPayments } from './salaries';

/**
 * The Telegram daily report's reads (docs/plans/unified-repositories-use-cases.md,
 * slice 8a): every read the report makes, through the repositories, with the
 * report's own rule for each part that may fail. The report
 * (`buildDailyFinanceTelegramReport` in `src/lib/telegram/sendDailyFinanceReport.ts`)
 * slices these rows for the day, the month and the comparison month and
 * builds its figures with `buildDailyFinanceReportInput`.
 *
 * Moved from `sendDailyFinanceReport.ts` without a change (HEAD af742e9c): the
 * same reads in the same order with the same arguments, the same log lines,
 * and the same parts left out when they cannot be read; the window ledgers,
 * the club, its debts, the reserve moves and the money exchanges fail the
 * report. The cron passes the service client,
 * which `get_money_report_snapshot` refuses, so the window ledgers are read
 * from their tables (`fetchReportWindowLedgers`). Every read is scoped to the
 * club. Nothing here writes.
 */

/**
 * Live catalog rows for the low-stock section: only the columns the section
 * reads, only active products. A failure only drops the section; it must
 * never block the finance report.
 */
export async function getLowStockProductRows(
  supabase: SupabaseClient,
  clubId: string,
): Promise<LowStockProductInput[] | undefined> {
  try {
    const { data, error } = await fetchLowStockProductRows(supabase, clubId);
    if (error) throw error;
    return data ?? [];
  } catch (error) {
    console.error('[telegram/daily-finance] low-stock products unavailable; omitting section:', error);
    return undefined;
  }
}

/**
 * The club's internet payment day (migration 087). Older databases have no
 * column; a failure only drops the reminder.
 */
export async function getInternetPaymentDay(
  supabase: SupabaseClient,
  clubId: string,
): Promise<number | null> {
  try {
    return await fetchClubInternetPaymentDay(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] internet payment day unavailable; omitting reminder:', error);
    return null;
  }
}

/**
 * The club's enabled payment methods for the day's payment section. A failure
 * (or a database without the column) shows every method, so no money is hidden.
 */
export async function getEnabledPaymentMethods(
  supabase: SupabaseClient,
  clubId: string,
): Promise<EntryPaymentMethod[]> {
  try {
    return await fetchClubEnabledPaymentMethods(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] enabled payment methods unavailable; showing every method:', error);
    return normalizePaymentMethods(undefined);
  }
}

/**
 * Report-date counts with promo giveaways (migration 078). Older databases
 * have no giveaway columns; a failure only drops the section.
 */
export async function getPromoGiveawayRows(
  supabase: SupabaseClient,
  clubId: string,
  businessDate: string,
): Promise<DailyFinanceGiveawayRow[] | undefined> {
  try {
    const { data, error } = await fetchGiveawayRowsOn(supabase, clubId, businessDate);
    if (error) throw error;
    return data ?? [];
  } catch (error) {
    console.error('[telegram/daily-finance] promo giveaways unavailable; omitting section:', error);
    return undefined;
  }
}

/**
 * Report-date counts with an inventory adjustment; the report keeps
 * shortage/expired write-offs and corrections. A failure only drops them.
 */
export async function getStockWriteOffRows(
  supabase: SupabaseClient,
  clubId: string,
  businessDate: string,
): Promise<DailyFinanceWriteOffRow[] | undefined> {
  try {
    const { data, error } = await fetchAdjustmentRowsOn(supabase, clubId, businessDate);
    if (error) throw error;
    return data ?? [];
  } catch (error) {
    console.error('[telegram/daily-finance] stock write-offs unavailable; omitting section:', error);
    return undefined;
  }
}

/**
 * The report date's shortages charged to employees (migration 215), read with
 * the service client and scoped to the club (`fetchShortageChargesOfDay`).
 * Best effort: a failure, or a database before 215, only leaves the
 * `👤 На сотрудников` line out; it never fails or holds the report.
 */
export async function getShortageChargesOfDay(
  supabase: SupabaseClient,
  clubId: string,
  businessDate: string,
): Promise<DailyFinanceShortageCharges | null> {
  try {
    return await fetchShortageChargesOfDay(supabase, clubId, businessDate);
  } catch (error) {
    console.error('[telegram/daily-finance] shortage charges unavailable; omitting the line:', error);
    return null;
  }
}

/** This month's owner withdrawals, or undefined when they cannot be read (the report still goes out). */
async function getMonthWithdrawalRows(
  supabase: SupabaseClient,
  clubId: string,
  monthStart: string,
): Promise<DailyFinanceWithdrawalRow[] | undefined> {
  const { data, error } = await fetchMonthOwnerWithdrawals(supabase, clubId, monthStart);
  if (error) {
    console.error('[telegram/daily-finance] owner withdrawals unavailable:', error.message);
    return undefined;
  }
  return data ?? [];
}

/**
 * What "where the money is" needs beyond the report's own ledgers: collected
 * money moves over the month so far (Reports reads the same window) and the
 * reserve's holdings at the end of the report date (`loadReserve`, as the
 * Dashboard reads it). The reserve is read from its ledgers: get_owner_reserve_balances
 * answers only a signed-in owner, and this runs under the service role. The
 * reserve is read strictly: a failed dollar or purchase read would overstate
 * it, so it drops the lines like any other failure, and so does a database
 * without the reserve (136). A failure drops the lines, never the report, and
 * never shows them as 0.
 */
export async function getMoneyWhereaboutsRows(
  supabase: SupabaseClient,
  clubId: string,
  monthStart: string,
  businessDate: string,
): Promise<{ collectedMoves: CollectedMoneyMove[]; reserveHoldings: { sums: number; usd: number } } | undefined> {
  try {
    const [collectedMoves, reserve] = await Promise.all([
      fetchCollectedMoneyMovesWithOwnDays(supabase, clubId, monthStart, businessDate),
      loadReserve(supabase, clubId, { throughDate: businessDate }),
    ]);
    if (!reserve.supported) {
      console.error('[telegram/daily-finance] owner reserve not migrated (136); omitting money whereabouts');
      return undefined;
    }
    return { collectedMoves, reserveHoldings: reserve.on };
  } catch (error) {
    console.error('[telegram/daily-finance] money whereabouts unavailable; omitting them:', error);
    return undefined;
  }
}

/**
 * The days ticked collected (096) from the month's first day through the
 * report date, for the uncollected days. A failure drops those lines, never
 * the report, and never lists every day as uncollected.
 */
export async function getCollectedDays(
  supabase: SupabaseClient,
  clubId: string,
  monthStart: string,
  businessDate: string,
): Promise<CollectedDayRow[] | undefined> {
  const { data, error } = await fetchCollectedDayRows(supabase, clubId, monthStart, businessDate);
  if (error) {
    console.error('[telegram/daily-finance] collected days unavailable; omitting uncollected days:', error.message);
    return undefined;
  }
  return data ?? [];
}

/**
 * The month's salaries and loans as the Salaries page counts them
 * (`loadSalaryMonthPayments`, decision D1), through the report date. A
 * failure drops the salary lines, never the report, and never shows them as 0.
 */
async function getSalaryMonthPayments(
  supabase: SupabaseClient,
  clubId: string,
  businessDate: string,
): Promise<{ paid: number; loans: number } | undefined> {
  try {
    return await loadSalaryMonthPayments(supabase, clubId, { throughDate: businessDate, month: businessDate.slice(0, 7) });
  } catch (error) {
    console.error('[telegram/daily-finance] salaries unavailable; omitting the salary lines:', error);
    return undefined;
  }
}

/**
 * The catalog's stock at its current cost for the last closed day's stock value
 * (`loadLiveStockValueProducts`, decision D3). A failure keeps the value on the
 * saved counts; it never blocks the report.
 */
async function getLiveStockValueProducts(supabase: SupabaseClient, clubId: string): Promise<ProductValueRow[] | undefined> {
  try {
    return await loadLiveStockValueProducts(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] live stock unavailable; valuing stock on the saved counts:', error);
    return undefined;
  }
}

/** The club's business-day start hour, or null when it cannot be read; read once per report. */
async function getClubBusinessDayStartHourOrNull(supabase: SupabaseClient, clubId: string): Promise<number | null> {
  try {
    return await fetchClubBusinessDayStartHour(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] business day unavailable; omitting money checks:', error);
    return null;
  }
}

/** The club's current business date at `now`, or null when its start hour cannot be read (the checks block is then omitted). */
async function getCurrentBusinessDateOrNull(startHour: Promise<number | null>, now: Date): Promise<string | null> {
  const hour = await startHour;
  return hour === null ? null : serverTodayIso(now, hour);
}

/**
 * The counts before the report window the warehouse value needs, so it sees
 * each product's latest count however old (`loadEarlierInventoryCounts`, every
 * one read oldest first). A failure keeps the value to the counts already
 * read; it never blocks the report.
 */
async function getEarlierInventoryRows(
  supabase: SupabaseClient,
  clubId: string,
  catalog: Promise<InventoryCatalogRow[]>,
  windowRows: ReadonlyArray<{ product_id: string; date: string }>,
  window: { from: string; to: string },
): Promise<InventorySnapshotRow[]> {
  try {
    return await loadEarlierInventoryCounts(supabase, clubId, { catalog, windowRows, window, latestOnly: false });
  } catch (error) {
    console.error('[telegram/daily-finance] earlier stock counts unavailable; using the report window only:', error);
    return [];
  }
}

/** The club's whole catalog for the warehouse value (`fetchInventoryCatalog`); a failure reads no earlier counts. */
async function getInventoryProductRows(supabase: SupabaseClient, clubId: string): Promise<InventoryCatalogRow[]> {
  try {
    return await fetchInventoryCatalog(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] products unavailable; using the report window only for stock value:', error);
    return [];
  }
}

/**
 * The report date's online payments (migration 238), of the club and of the
 * groups no club is linked to; undefined when there are none. For checking
 * only: no figure uses them. A club without a linked group and without saved
 * payments has none of the lines, not even those about groups of no club. A failure, a database before 238 included,
 * leaves the lines out; it never fails or holds the report. A date not closed
 * at `now` that can still be has its payments up to that moment.
 */
export async function getOnlinePaymentsOfDay(
  supabase: SupabaseClient,
  clubId: string,
  businessDate: string,
  startHour: Promise<number | null>,
  now: Date,
): Promise<{ club: OnlinePayments; unlinked: OnlinePayments | null } | undefined> {
  try {
    const hour = await startHour;
    if (hour === null) return undefined;
    if (await fetchOnlinePaymentsUse(supabase, clubId) === 'none') return undefined;
    const options = { ranges: [{ from: businessDate, to: businessDate }], startHour: hour, now };
    const [club, unlinked] = await Promise.all([
      loadOnlinePayments(supabase, clubId, options),
      loadUnlinkedOnlinePayments(supabase, [clubId], options),
    ]);
    return hasOnlinePayments(club) || hasOnlinePayments(unlinked) ? { club, unlinked } : undefined;
  } catch (error) {
    console.error('[telegram/daily-finance] online payments unavailable; omitting the lines:', error);
    return undefined;
  }
}

/** One stock-count row carrying both the sales and the inventory columns. */
export type ReportStockWindowRow = StockCountRow & InventorySnapshotRow;

/** The days the report reads: its own, its month's start and the windows before it. */
export interface DailyFinanceReportWindow {
  businessDate: string;
  monthStart: string;
  /** The start of the comparable previous month: every ledger is read from it. */
  windowFrom: string;
  /** Daily cash and stock counts reach back to here (the money checks' weeks), when earlier than `windowFrom`. */
  incomeFrom: string;
  /** The comparable previous month's last day: the earlier stock counts are read for it too. */
  previousMonthTo: string;
}

/** Everything the report read, before it is sliced and computed. Undefined or null parts could not be read. */
export interface DailyFinanceReportReads {
  clubName: string;
  /** Daily cash from `incomeFrom` through the report date. */
  incomeCashRows: DailyCashRow[];
  /** Stock counts from `incomeFrom` through the report date. */
  incomeStockRows: ReportStockWindowRow[];
  /** Stock purchases, expenses and debt payments from `windowFrom` through the report date. */
  purchaseRows: StockPurchaseCostRow[];
  expenseRows: ExpenseRow[];
  debtPaymentRows: DailyFinanceReportDebtPaymentRow[];
  /** The debts that can affect the report, and the payments after the report date (`loadDebtsAsOf`). */
  debtRows: DailyFinanceReportDebtRow[];
  laterDebtPaymentRows: DailyFinanceReportLaterDebtPaymentRow[];
  /** The counts before `incomeFrom` of the products the window does not count (none when unreadable). */
  earlierInventoryRows: InventorySnapshotRow[];
  lowStockProductRows: LowStockProductInput[] | undefined;
  giveawayRows: DailyFinanceGiveawayRow[] | undefined;
  writeOffRows: DailyFinanceWriteOffRow[] | undefined;
  shortageCharges: DailyFinanceShortageCharges | null;
  internetPaymentDay: number | null;
  reserveMoves: ReserveMove[];
  /** Shortages repaid from salary from `windowFrom` through the report date: each side's profit, no cash. */
  shortageSalaryRows: ShortageSalaryRow[];
  monthExchangeRows: MoneyExchangeRow[];
  withdrawalRows: DailyFinanceWithdrawalRow[] | undefined;
  /** The club's business date at `now`; null when its start hour cannot be read. */
  currentBusinessDate: string | null;
  /** The club's business-day start hour; null when it cannot be read. */
  businessDayStartHour: number | null;
  enabledPaymentMethods: EntryPaymentMethod[];
  whereaboutsRows: { collectedMoves: CollectedMoneyMove[]; reserveHoldings: { sums: number; usd: number } } | undefined;
  collectedDayDates: string[] | undefined;
  /** Those of them whose Terminal was filled after the closing. */
  lateTerminalDates: string[] | undefined;
  /** The month's paid salary and loans (D1); undefined when unreadable. */
  salaryMonth: { paid: number; loans: number } | undefined;
  /** The catalog's stock at its current cost (D3); undefined when unreadable. */
  liveStockProducts: ProductValueRow[] | undefined;
  /** The day's online payments, for checking only; undefined when there are none or they could not be read. */
  onlinePayments: { club: OnlinePayments; unlinked: OnlinePayments | null } | undefined;
}

/**
 * Every read of one club's daily report. The catalog and the start hour are
 * started first, then everything else together; once those are in, a failed
 * window ledger or debt read fails the report (the first in the order cash,
 * stock, purchases, expenses, debt payments, debts), and only then are the
 * older stock counts read. Each best-effort part is logged and left out as
 * its getter says.
 */
export async function loadDailyFinanceReportReads(
  supabase: SupabaseClient,
  clubId: string,
  { businessDate, monthStart, windowFrom, incomeFrom, previousMonthTo }: DailyFinanceReportWindow,
  now: Date,
): Promise<DailyFinanceReportReads> {
  // The catalog, archived products included, to find products last counted before the window.
  const inventoryProductsPromise = getInventoryProductRows(supabase, clubId);
  // The money checks' current day and the warehouse value's deletion days both use it.
  const businessDayStartHourPromise = getClubBusinessDayStartHourOrNull(supabase, clubId);
  const [club, ledgers, debtsRes, lowStockProductRows, giveawayRows, writeOffRows, shortageCharges, internetPaymentDay, reserveMoves, shortageSalaryRows, monthExchangeRows, withdrawalRows, currentBusinessDate, enabledPaymentMethods, whereaboutsRows, collectedDays, salaryMonth, liveStockProducts, onlinePayments] = await Promise.all([
    fetchClubName(supabase, clubId),
    fetchReportWindowLedgers(supabase, clubId, { from: windowFrom, incomeFrom, to: businessDate }),
    // Debts that can affect the report: those recorded in the comparison window
    // (debt income), those still open on the report date, and paid ones whose
    // payments landed after it (so an as-of rerun shows that day's balance).
    loadDebtsAsOf(supabase, clubId, { asOf: businessDate, addedFrom: windowFrom }),
    getLowStockProductRows(supabase, clubId),
    getPromoGiveawayRows(supabase, clubId, businessDate),
    getStockWriteOffRows(supabase, clubId, businessDate),
    getShortageChargesOfDay(supabase, clubId, businessDate),
    getInternetPaymentDay(supabase, clubId),
    fetchReserveMoves(supabase, clubId, windowFrom, businessDate),
    // A failed read fails the report, as a ledger does: profit would otherwise count a shortage twice.
    fetchShortageSalaryRows(supabase, clubId, windowFrom, businessDate),
    fetchMoneyExchanges(supabase, clubId, monthStart, businessDate),
    getMonthWithdrawalRows(supabase, clubId, monthStart),
    getCurrentBusinessDateOrNull(businessDayStartHourPromise, now),
    getEnabledPaymentMethods(supabase, clubId),
    getMoneyWhereaboutsRows(supabase, clubId, monthStart, businessDate),
    getCollectedDays(supabase, clubId, monthStart, businessDate),
    getSalaryMonthPayments(supabase, clubId, businessDate),
    getLiveStockValueProducts(supabase, clubId),
    getOnlinePaymentsOfDay(supabase, clubId, businessDate, businessDayStartHourPromise, now),
  ]);

  const firstError = [
    ledgers.cash.error,
    ledgers.stock.error,
    ledgers.purchases.error,
    ledgers.expenses.error,
    ledgers.debtPayments.error,
    debtsRes.error,
  ].find(Boolean);

  if (firstError) throw firstError;

  const incomeStockRows = (ledgers.stock.data ?? []) as ReportStockWindowRow[];
  // Each product's latest count on or before the report date and on or before
  // the end of the comparison month, however old: products last counted before
  // the window get their earlier counts read too.
  const earlierInventoryRows = await getEarlierInventoryRows(
    supabase,
    clubId,
    inventoryProductsPromise,
    incomeStockRows,
    { from: incomeFrom, to: previousMonthTo },
  );

  return {
    clubName: club.name,
    incomeCashRows: (ledgers.cash.data ?? []) as DailyCashRow[],
    incomeStockRows,
    purchaseRows: (ledgers.purchases.data ?? []) as StockPurchaseCostRow[],
    expenseRows: (ledgers.expenses.data ?? []) as ExpenseRow[],
    debtPaymentRows: (ledgers.debtPayments.data ?? []) as DailyFinanceReportDebtPaymentRow[],
    debtRows: debtsRes.data?.debts ?? [],
    laterDebtPaymentRows: debtsRes.data?.laterPayments ?? [],
    earlierInventoryRows,
    lowStockProductRows,
    giveawayRows,
    writeOffRows,
    shortageCharges,
    internetPaymentDay,
    reserveMoves,
    shortageSalaryRows,
    monthExchangeRows,
    withdrawalRows,
    currentBusinessDate,
    // Awaited above through currentBusinessDate; the report reads it once.
    businessDayStartHour: await businessDayStartHourPromise,
    enabledPaymentMethods,
    whereaboutsRows,
    collectedDayDates: collectedDays?.map(({ date }) => date),
    lateTerminalDates: collectedDays && lateTerminalDays((ledgers.cash.data ?? []) as DailyCashRow[], collectedDays),
    salaryMonth,
    liveStockProducts,
    onlinePayments,
  };
}
