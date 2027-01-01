import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import type {
  DailyCashRow,
  ExpenseRow,
  InventorySnapshotRow,
  StockCountRow,
  StockPurchaseCostRow,
} from '@/lib/calculations/dashboardMetrics';
import type { InventoryCatalogRow } from '@/lib/calculations/inventoryView';
import { LOW_INCOME_WEEKS } from '@/lib/calculations/moneyChecks';
import type { LowStockProductInput } from '@/lib/calculations/stock';
import { formatDateOnly } from '@/lib/formatters';
import { normalizePaymentMethods } from '@/lib/paymentMethods';
import { pickLocalized } from '@/lib/showcase';
import { normalizeBusinessDayStartHour, serverTodayIso } from '@/lib/utils';
import { fetchAdjustmentRowsOn, fetchGiveawayRowsOn, fetchInventoryCatalog, fetchLowStockProductRows } from '@/lib/repositories/inventory';
import { fetchMonthOwnerWithdrawals } from '@/lib/repositories/ownerProfit';
import { isMissingDatabaseColumn } from '@/lib/supabase/errors';
import { fetchCollectedMoneyMovesWithOwnDays } from '@/lib/supabase/moneyCollections';
import { fetchMoneyExchanges } from '@/lib/supabase/moneyExchanges';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { createServiceClient } from '@/lib/supabase/service';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import { fetchShortageChargesOfDay } from '@/lib/supabase/shortageCharges';
import { loadActivityLookups } from '@/lib/telegram/activityDelivery';
import type { ActivityAuditRow, ActivityLookups, ShortageLookup } from '@/lib/telegram/activityNotification';
import { actorName } from '@/lib/telegram/actorName';
import { branchLabel } from '@/lib/telegram/branchLabel';
import {
  formatRussianDailyFinanceReport,
  formatRussianDailyFinanceReportCaption,
  monthStartIso,
  previousComparableMonthRangeIso,
  type DailyFinanceGiveawayRow,
  type DailyFinanceReportDebtPaymentRow,
  type DailyFinanceReportDebtRow,
  type DailyFinanceReportInput,
  type DailyFinanceShortageCharges,
  type DailyFinanceWithdrawalRow,
  type DailyFinanceWriteOffRow,
} from '@/lib/telegram/dailyFinanceReport';
import { closedBusinessDates, settledScheduledDates } from '@/lib/telegram/reportSchedule';
import {
  addDaysIso,
  buildDailyFinanceTelegramReport,
  getClubBusinessDayStartHour,
  getReportMoneyChecks,
} from '@/lib/telegram/sendDailyFinanceReport';
import { run, type Failure, type Read, type Row, type StandInData } from './__tests__/loggingSupabase';
import { loadDebtsAsOf } from './debts';
import { loadEarlierInventoryCounts, loadLiveStockValueProducts } from './inventory';
import { loadSalaryMonthPayments } from './salaries';
import { loadReserve } from './reserve';
import { oldBuildDailyFinanceReportInput } from './__tests__/oldDailyFinanceReportInput';

/**
 * Golden test for the Telegram report's remaining reads moving into the
 * repositories and a use case (docs/plans/unified-repositories-use-cases.md,
 * slice 8a). The oracle is the code at HEAD af742e9c, copied verbatim below
 * (only the top-level names get an `old` prefix): `buildDailyFinanceTelegramReport`
 * up to its report input, with the getters it called from
 * `telegram/sendDailyFinanceReport.ts`, the two date reads of
 * `telegram/reportSchedule.ts`, the activity notices' name lookups
 * (`telegram/activityDelivery.ts`), `actorName` and `branchLabel`. On 240
 * generated clubs (some with a failing read) the new code sends the same reads
 * in the same order with the same arguments, logs the same lines, and hands
 * the renderer the same report input, message and caption; when a read fails
 * the report, it fails with the same error. Since slice 9 the oracle builds
 * its report input with the figures as they stood at HEAD 67e2790d
 * (`__tests__/oldDailyFinanceReportInput.ts`), so the same run also holds
 * `buildDailyFinanceReportInput`'s move to `usecases/telegramReportFigures.ts`.
 * Since decisions D1 and D3 (docs/plans/close-known-differences.md) the report
 * also reads the month's salaries and the live catalog; the oracle reads them
 * through the same use cases, marked where it does.
 */

const rendered: DailyFinanceReportInput[] = [];
vi.mock('@/lib/telegram/dailyFinanceReportImage', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/telegram/dailyFinanceReportImage')>(),
  renderDailyFinanceReportPng: vi.fn(async (input: DailyFinanceReportInput) => {
    rendered.push(input);
    return null;
  }),
  renderMonthlyFinanceReportPng: vi.fn(async () => null),
  renderForecastReportPng: vi.fn(async () => null),
  renderStockAdjustmentsReportPng: vi.fn(async () => null),
}));

const serviceClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => serviceClient.current }));

// Shortages repaid from salary came after the oracle: none here, so its reads stay the oracle's
// (the read is `fetchShortageSalaryRows`'s own test; the figures, agreement.test.ts).
vi.mock('@/lib/supabase/shortageCharges', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/supabase/shortageCharges')>(),
  fetchShortageSalaryRows: async () => [],
}));

// The day's online payments came after the oracle too: none here (their own tests: usecases/onlinePayments.test.ts,
// telegram/onlinePaymentsLines.test.ts).
vi.mock('@/lib/repositories/onlinePayments', () => ({
  fetchFirstPaymentAt: async () => null,
  fetchHeldPayments: async () => [],
  fetchOnlinePaymentTotals: async () => [],
  fetchOnlinePaymentsUse: async () => 'linked',
  fetchPaymentDayCloses: async () => ({ counts: [], saves: [] }),
  fetchPaymentFlags: async () => [],
  fetchPaymentSources: async () => [],
  fetchQrIncomeFrom: async () => null,
}));

// ---- Oracle: telegram/sendDailyFinanceReport.ts at HEAD af742e9c, verbatim ----------------------

interface ClubRow {
  id: string;
  name: string;
}

/** The club's configured business-day start hour (0 on pre-019 databases). */
async function oldGetClubBusinessDayStartHour(
  supabase: SupabaseClient,
  clubId: string,
): Promise<number> {
  const { data, error } = await supabase
    .from('clubs')
    .select('business_day_start_hour')
    .eq('id', clubId)
    .single();

  if (error) {
    if (isMissingDatabaseColumn(error, 'business_day_start_hour')) return 0;
    throw error;
  }
  if (!data) throw new Error('Club not found');
  return normalizeBusinessDayStartHour((data as { business_day_start_hour?: unknown }).business_day_start_hour);
}

async function oldGetLowStockProductRows(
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

async function oldGetInternetPaymentDay(
  supabase: SupabaseClient,
  clubId: string,
): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('clubs')
      .select('internet_payment_day')
      .eq('id', clubId)
      .single();
    if (error) throw error;
    const day = Number((data as { internet_payment_day?: unknown } | null)?.internet_payment_day);
    return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
  } catch (error) {
    console.error('[telegram/daily-finance] internet payment day unavailable; omitting reminder:', error);
    return null;
  }
}

async function oldGetEnabledPaymentMethods(
  supabase: SupabaseClient,
  clubId: string,
) {
  try {
    const { data, error } = await supabase
      .from('clubs')
      .select('enabled_payment_methods')
      .eq('id', clubId)
      .single();
    if (error) throw error;
    return normalizePaymentMethods((data as { enabled_payment_methods?: unknown } | null)?.enabled_payment_methods);
  } catch (error) {
    console.error('[telegram/daily-finance] enabled payment methods unavailable; showing every method:', error);
    return normalizePaymentMethods(undefined);
  }
}

async function oldGetPromoGiveawayRows(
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

async function oldGetStockWriteOffRows(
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

async function oldGetShortageChargesOfDay(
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

async function oldGetMonthWithdrawalRows(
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

async function oldGetMoneyWhereaboutsRows(
  supabase: SupabaseClient,
  clubId: string,
  monthStart: string,
  businessDate: string,
): Promise<{ collectedMoves: CollectedMoneyMove[]; reserveHoldings: { sums: number; usd: number } } | undefined> {
  try {
    const [collectedMoves, reserve] = await Promise.all([
      fetchCollectedMoneyMovesWithOwnDays(supabase, clubId, monthStart, businessDate),
      // The moves with the days' own collections marked (249); the reserve read strictly, as every surface reads it since D5.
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

async function oldGetCollectedDayDates(
  supabase: SupabaseClient,
  clubId: string,
  monthStart: string,
  businessDate: string,
): Promise<string[] | undefined> {
  const { data, error } = await fetchAllRows<{ date: string }>(() => supabase
    .from('daily_cash_collections')
    // 275 reads when each day was ticked too; the read is otherwise the same.
    .select('date,collected_at')
    .eq('club_id', clubId)
    .gte('date', monthStart)
    .lte('date', businessDate)
    .order('date', { ascending: true }) as never);
  if (error) {
    console.error('[telegram/daily-finance] collected days unavailable; omitting uncollected days:', error.message);
    return undefined;
  }
  return (data ?? []).map((row) => row.date);
}

// D1 and D3: the month's salaries and the live catalog, each best effort, read after every other read starts.
async function oldGetSalaryMonthPayments(supabase: SupabaseClient, clubId: string, businessDate: string) {
  try {
    return await loadSalaryMonthPayments(supabase, clubId, { throughDate: businessDate, month: businessDate.slice(0, 7) });
  } catch (error) {
    console.error('[telegram/daily-finance] salaries unavailable; omitting the salary lines:', error);
    return undefined;
  }
}

async function oldGetLiveStockValueProducts(supabase: SupabaseClient, clubId: string) {
  try {
    return await loadLiveStockValueProducts(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] live stock unavailable; valuing stock on the saved counts:', error);
    return undefined;
  }
}

async function oldGetClubBusinessDayStartHourOrNull(supabase: SupabaseClient, clubId: string): Promise<number | null> {
  try {
    return await oldGetClubBusinessDayStartHour(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] business day unavailable; omitting money checks:', error);
    return null;
  }
}

async function oldGetCurrentBusinessDateOrNull(startHour: Promise<number | null>, now: Date): Promise<string | null> {
  const hour = await startHour;
  return hour === null ? null : serverTodayIso(now, hour);
}

async function oldGetClub(supabase: SupabaseClient, clubId: string): Promise<ClubRow> {
  const { data, error } = await supabase
    .from('clubs')
    .select('id,name')
    .eq('id', clubId)
    .single();

  if (error) throw error;
  if (!data) throw new Error('Club not found');
  return data as ClubRow;
}

type StockWindowRow = StockCountRow & InventorySnapshotRow;

async function oldGetEarlierInventoryRows(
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

async function oldGetInventoryProductRows(supabase: SupabaseClient, clubId: string): Promise<InventoryCatalogRow[]> {
  try {
    return await fetchInventoryCatalog(supabase, clubId);
  } catch (error) {
    console.error('[telegram/daily-finance] products unavailable; using the report window only for stock value:', error);
    return [];
  }
}

function inRange<T extends { date: string }>(rows: T[], from: string, to: string): T[] {
  return rows.filter((row) => row.date >= from && row.date <= to);
}

/** buildDailyFinanceTelegramReport through its report input (the renderers and the result's shape are unchanged). */
async function oldBuildDailyFinanceTelegramReport(
  supabase: SupabaseClient,
  {
    businessDate,
    clubId,
    now = new Date(),
  }: {
    businessDate: string;
    chatId: string;
    clubId: string;
    now?: Date;
  },
) {
  const monthStart = monthStartIso(businessDate);
  const previousMonthRange = previousComparableMonthRangeIso(businessDate);
  const windowFrom = previousMonthRange.from;
  const lowDayHistoryFrom = addDaysIso(businessDate, -LOW_INCOME_WEEKS * 7);
  const incomeFrom = lowDayHistoryFrom < windowFrom ? lowDayHistoryFrom : windowFrom;
  const windowed = <T extends { date: string }>(table: string, columns: string, orderBy: string[], from = windowFrom) =>
    fetchAllRows<T>(() => {
      let query = supabase
        .from(table)
        .select(columns)
        .eq('club_id', clubId)
        .gte('date', from)
        .lte('date', businessDate);
      for (const column of orderBy) query = query.order(column, { ascending: true });
      return query as never;
    });

  const inventoryProductsPromise = oldGetInventoryProductRows(supabase, clubId);
  const businessDayStartHourPromise = oldGetClubBusinessDayStartHourOrNull(supabase, clubId);
  const [clubRes, cashRes, stockRes, purchaseRes, expenseRes, debtPaymentRes, debtsRes, lowStockProductRows, giveawayRows, writeOffRows, shortageCharges, internetPaymentDay, reserveMoves, monthExchangeRows, withdrawalRows, currentBusinessDate, enabledPaymentMethods, whereaboutsRows, collectedDayDates, salaryMonth, liveStockProducts] = await Promise.all([
    oldGetClub(supabase, clubId),
    windowed<DailyCashRow>('daily_cash_entries', 'date,cash_income,terminal_income,card_income,playstation_income,qr_income,qr_kind,terminal_kind,updated_at', ['date'], incomeFrom),
    // 228 reads each row's charge credit too; the read is otherwise the same.
    windowed<StockWindowRow>(
      'daily_stock_counts',
      'product_id,date,bar_income,bar_profit,bar_cost,sold_quantity,closing_stock,cost_price,products(tracks_inventory,deleted_at),charge_credit',
      ['date', 'product_id'],
      incomeFrom,
    ),
    windowed<StockPurchaseCostRow>('stock_purchases', 'id,date,quantity,cost_price', ['date', 'id']),
    windowed<ExpenseRow>('expenses', 'id,date,amount,category,payment_method,payment_source,paid_from_reserve,paid_from_collected,comment,created_at', ['date', 'id']),
    windowed<DailyFinanceReportDebtPaymentRow>('debt_payments', 'id,date,amount,payment_method', ['date', 'id']),
    loadDebtsAsOf(supabase, clubId, { asOf: businessDate, addedFrom: windowFrom }),
    oldGetLowStockProductRows(supabase, clubId),
    oldGetPromoGiveawayRows(supabase, clubId, businessDate),
    oldGetStockWriteOffRows(supabase, clubId, businessDate),
    oldGetShortageChargesOfDay(supabase, clubId, businessDate),
    oldGetInternetPaymentDay(supabase, clubId),
    fetchReserveMoves(supabase, clubId, windowFrom, businessDate),
    fetchMoneyExchanges(supabase, clubId, monthStart, businessDate),
    oldGetMonthWithdrawalRows(supabase, clubId, monthStart),
    oldGetCurrentBusinessDateOrNull(businessDayStartHourPromise, now),
    oldGetEnabledPaymentMethods(supabase, clubId),
    oldGetMoneyWhereaboutsRows(supabase, clubId, monthStart, businessDate),
    oldGetCollectedDayDates(supabase, clubId, monthStart, businessDate),
    oldGetSalaryMonthPayments(supabase, clubId, businessDate),
    oldGetLiveStockValueProducts(supabase, clubId),
  ]);

  const firstError = [
    cashRes.error,
    stockRes.error,
    purchaseRes.error,
    expenseRes.error,
    debtPaymentRes.error,
    debtsRes.error,
  ].find(Boolean);

  if (firstError) throw firstError;

  const incomeCashRows = (cashRes.data ?? []) as DailyCashRow[];
  const incomeStockRows = (stockRes.data ?? []) as StockWindowRow[];
  const cashRows = inRange(incomeCashRows, windowFrom, businessDate);
  const stockRows = inRange(incomeStockRows, windowFrom, businessDate);
  const purchaseRows = (purchaseRes.data ?? []) as StockPurchaseCostRow[];
  const expenseRows = (expenseRes.data ?? []) as ExpenseRow[];
  const debtPaymentRows = (debtPaymentRes.data ?? []) as DailyFinanceReportDebtPaymentRow[];
  const debtRows: DailyFinanceReportDebtRow[] = debtsRes.data?.debts ?? [];
  const earlierInventoryRows = await oldGetEarlierInventoryRows(
    supabase,
    clubId,
    inventoryProductsPromise,
    incomeStockRows,
    { from: incomeFrom, to: previousMonthRange.to },
  );
  const inventoryHistory: InventorySnapshotRow[] = [...earlierInventoryRows, ...incomeStockRows];
  const day = <T extends { date: string }>(rows: T[]) => inRange(rows, businessDate, businessDate);
  const month = <T extends { date: string }>(rows: T[]) => inRange(rows, monthStart, businessDate);
  const previous = <T extends { date: string }>(rows: T[]) => inRange(rows, previousMonthRange.from, previousMonthRange.to);
  const moneyChecks = getReportMoneyChecks({
    businessDate,
    currentBusinessDate,
    cashRows: incomeCashRows,
    stockRows: incomeStockRows,
    expenseRows: day(expenseRows),
  });

  const businessDayStartHour = (await businessDayStartHourPromise) ?? 0;
  const input = oldBuildDailyFinanceReportInput({
    clubName: clubRes.name,
    businessDate,
    businessDateLabel: formatDateOnly(businessDate, 'ru'),
    businessDayStartHour,
    cashRows: day(cashRows),
    stockRows: day(stockRows),
    stockPurchaseRows: day(purchaseRows),
    expenseRows: day(expenseRows),
    monthCashRows: month(cashRows),
    monthStockRows: month(stockRows),
    monthStockPurchaseRows: month(purchaseRows),
    monthExpenseRows: month(expenseRows),
    previousMonthCashRows: previous(cashRows),
    previousMonthStockRows: previous(stockRows),
    previousMonthStockPurchaseRows: previous(purchaseRows),
    previousMonthExpenseRows: previous(expenseRows),
    previousMonthDebtPaymentRows: previous(debtPaymentRows),
    previousMonthInventoryRows: inventoryHistory.filter((row) => row.date <= previousMonthRange.to),
    inventoryRows: inventoryHistory,
    debtRows,
    debtPaymentRows: month(debtPaymentRows),
    laterDebtPaymentRows: debtsRes.data?.laterPayments ?? [],
    lowStockProductRows,
    giveawayRows,
    writeOffRows,
    shortageCharges,
    internetPaymentDay,
    reserveMoves,
    monthExchangeRows,
    withdrawalRows,
    forecastLedgers: {
      cashRows,
      stockRows,
      purchaseRows,
      expenseRows,
      debtRows,
      debtPaymentRows,
      reserveMoves,
    },
    sendDate: serverTodayIso(now, 0),
    moneyChecks,
    enabledPaymentMethods,
    collectedMoves: whereaboutsRows?.collectedMoves,
    reserveHoldings: whereaboutsRows?.reserveHoldings,
    collectedDayDates,
    salaryMonth,
    currentBusinessDate,
    liveStockProducts,
  });
  return { input, message: formatRussianDailyFinanceReport(input), caption: formatRussianDailyFinanceReportCaption(input) };
}

// ---- Oracle: telegram/reportSchedule.ts, activityDelivery.ts, actorName.ts, branchLabel.ts -------

async function oldClosedBusinessDates(supabase: SupabaseClient, clubId: string, dates: string[]): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const { data, error } = await supabase
    .from('daily_cash_entries')
    .select('date')
    .eq('club_id', clubId)
    .in('date', dates);
  if (error) throw error;
  return new Set((data ?? []).map((row: { date: string }) => String(row.date).slice(0, 10)));
}

async function oldSettledScheduledDates(
  supabase: SupabaseClient,
  targetKey: string,
  clubId: string,
  dates: string[],
): Promise<Set<string>> {
  if (dates.length === 0) return new Set();
  const { data, error } = await supabase
    .from('telegram_report_deliveries')
    .select('business_date')
    .eq('club_id', clubId)
    .eq('target_key', targetKey)
    .eq('delivery_key', 'scheduled')
    .in('business_date', dates)
    .in('status', ['sent', 'manual_review']);
  if (error) throw error;
  return new Set(
    (data ?? []).map((row: { business_date: string }) => String(row.business_date).slice(0, 10)),
  );
}

type Reader = Pick<SupabaseClient, 'from' | 'rpc'>;

const errorMessage = (error: unknown) => (error instanceof Error
  ? error.message
  : typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : String(error));

function referenced(rows: readonly ActivityAuditRow[], field: string): string[] {
  const values = rows.flatMap((row) => [row.old_row?.[field], row.new_row?.[field]]);
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && value !== ''))];
}

async function oldNamesById(
  supabase: Reader,
  table: string,
  columns: string,
  clubId: string,
  ids: string[],
): Promise<Array<Record<string, unknown>>> {
  if (ids.length === 0) return [];
  const { data, error } = await supabase.from(table).select(columns).eq('club_id', clubId).in('id', ids);
  if (error) {
    console.error('[telegram/activity] lookup failed', { clubId, table, error: error.message });
    return [];
  }
  return (data ?? []) as unknown as Array<Record<string, unknown>>;
}

async function oldLoadActivityLookups(supabase: Reader, clubId: string, rows: readonly ActivityAuditRow[]): Promise<ActivityLookups> {
  const userIds = [...new Set([
    ...rows.map((row) => row.changed_by),
    ...rows.filter((row) => row.table_name === 'club_memberships').map((row) => row.row_id),
  ].filter((id): id is string => typeof id === 'string' && id !== ''))];

  const [people, products, employees, debts, shortages] = await Promise.all([
    fetchProfileNames(supabase, userIds).catch((error: unknown) => {
      console.error('[telegram/activity] lookup failed', { clubId, table: 'profiles', error: errorMessage(error) });
      return new Map<string, string | null>();
    }),
    // The unit an ingredient is counted in joined the read with migration 263.
    oldNamesById(supabase, 'products', 'id, name, unit', clubId, referenced(rows, 'product_id')),
    oldNamesById(supabase, 'salary_employees', 'id, name', clubId, referenced(rows, 'employee_id')),
    oldNamesById(supabase, 'new_debts', 'id, person_name', clubId, referenced(rows, 'debt_id')),
    oldNamesById(supabase, 'cash_shortages', 'id, amount, date, created_at', clubId, referenced(rows, 'cash_shortage_id')),
  ]);

  const named = (list: Array<Record<string, unknown>>, field: string) => new Map(
    list.map((row) => [String(row.id), typeof row[field] === 'string' ? (row[field] as string).trim() : '']),
  );
  return {
    people: new Map([...people].map(([id, name]) => [id, name?.trim() ?? ''])),
    products: named(products, 'name'),
    employees: named(employees, 'name'),
    debts: named(debts, 'person_name'),
    shortages: new Map(shortages.map((row): [string, ShortageLookup] => [String(row.id), {
      amount: Number(row.amount ?? 0),
      date: String(row.date ?? ''),
      created_at: String(row.created_at ?? ''),
    }])),
  };
}

async function oldActorName(supabase: SupabaseClient, user: User): Promise<string> {
  const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  const profileName = typeof profile?.full_name === 'string' ? profile.full_name.trim() : '';
  const metadataName = typeof user.user_metadata?.full_name === 'string' ? user.user_metadata.full_name.trim() : '';
  return profileName || metadataName || user.email || user.id;
}

async function oldBranchLabel(clubId: string, logTag = '[telegram/salary]'): Promise<string | null> {
  try {
    const service = createServiceClient();
    const [{ data: showcase }, { data: club }] = await Promise.all([
      service.from('club_showcases').select('translations').eq('club_id', clubId).maybeSingle(),
      service.from('clubs').select('name').eq('id', clubId).maybeSingle(),
    ]);
    const translations = showcase?.translations as Record<string, unknown> | null | undefined;
    const branch = translations?.branch && typeof translations.branch === 'object' ? translations.branch as Record<string, unknown> : null;
    const clubName = typeof club?.name === 'string' && club.name.trim() ? club.name.trim() : null;
    return pickLocalized(branch, 'ru', clubName);
  } catch (error) {
    console.error(`${logTag} branch label was not read`, { clubId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// ---- Generated clubs ---------------------------------------------------------------------------

function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

const CLUB = 'club-1';
const OTHER = 'club-2';
const iso = (day: number) => new Date(Date.UTC(2026, 3, 1 + day)).toISOString().slice(0, 10);

/** The reads a generated club fails, by a short name: none, or one of these. */
const FAILURES = [
  'clubs:id,name',
  'clubs:business_day_start_hour',
  'clubs:business_day_start_hour (before 019)',
  'clubs:internet_payment_day',
  'clubs:enabled_payment_methods',
  'daily_cash_entries',
  'daily_stock_counts',
  'stock_purchases',
  'expenses',
  'debt_payments',
  'new_debts',
  'products',
  // Only the live catalog (D3, `loadLiveStockValueProducts`): the stock value stays on the counts.
  'products:*',
  'daily_cash_collections',
  'owner_withdrawals',
  'owner_reserve_entries',
  'rpc:get_collected_money_moves',
  'rpc:get_reserve_moves',
  'salary_entries',
  'salary_employees',
] as const;

function failureOf(name: string | null): (read: Read) => Failure {
  if (!name) return () => null;
  return (read) => {
    if (name.startsWith('rpc:')) return read.kind === 'rpc' && read.name === name.slice(4) ? { message: `${read.name} unavailable`, code: 'XX000' } : null;
    if (read.kind !== 'from') return null;
    // `table:select` fails only the read of `table` that selects exactly that.
    if (name.includes(':')) {
      const table = name.slice(0, name.indexOf(':'));
      if (read.name !== table) return null;
      const select = read.calls.find(([method]) => method === 'select')?.[1][0];
      const column = name.slice(table.length + 1).split(' ')[0];
      if (select !== column) return null;
      return name.endsWith('(before 019)')
        ? { message: `column ${table}.${column} does not exist`, code: '42703' }
        : { message: `${table} unavailable`, code: 'XX000' };
    }
    return read.name === name ? { message: `${name} unavailable`, code: 'XX000' } : null;
  };
}

interface GeneratedClub {
  businessDate: string;
  now: Date;
  tables: Record<string, Row[]>;
  rpcs: Record<string, Row[]>;
  failure: string | null;
  fail: (read: Read) => Failure;
}

function generate(seed: number): GeneratedClub {
  const next = random(seed);
  const pick = <T,>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  // A report day between early July and late November 2026; rows run from April into December.
  const reportDay = 95 + Math.floor(next() * 145);
  const businessDate = iso(reportDay);
  const hour = pick([0, 0, 6, 8, 10]);
  const now = new Date(`${iso(reportDay + 1)}T0${pick([3, 5, 7])}:00:00Z`);
  const big = seed % 60 === 0;
  const days = 250;
  const tables: Record<string, Row[]> = {
    clubs: [
      {
        id: CLUB,
        name: `Pixel ${seed}`,
        business_day_start_hour: hour,
        internet_payment_day: pick([null, 1, 15, 28, 31, 'x']),
        enabled_payment_methods: pick([null, ['cash'], ['cash', 'terminal'], ['card', 'cash', 'terminal']]),
      },
      { id: OTHER, name: 'Other', business_day_start_hour: 0 },
    ],
  };
  const products = Array.from({ length: 2 + Math.floor(next() * 6) }, (_, index) => ({
    id: `p${index}`,
    club_id: CLUB,
    name: `Product ${index}`,
    tracks_inventory: next() < 0.85,
    deleted_at: next() < 0.15 ? `${iso(Math.floor(next() * days))}T10:00:00+00:00` : null,
    is_active: next() < 0.9,
    current_stock: Math.floor(next() * 12) - 2,
    low_stock_threshold: pick([null, 0, 3, 5]),
    sale_price: 10_000,
    cost_price: 5_000,
  }));
  tables.products = products;
  const rows = (count: number, build: (index: number) => Row) => Array.from({ length: count }, (_, index) => build(index));
  const someDay = () => iso(Math.floor(next() * days));
  const club = () => (next() < 0.95 ? CLUB : OTHER);
  const cashDays = [...new Set(Array.from({ length: 60 + Math.floor(next() * 80) }, someDay))];
  tables.daily_cash_entries = cashDays.map((date, index) => ({
    id: `c${index}`,
    club_id: club(),
    date,
    cash_income: Math.round(next() * 40) * 25_000,
    terminal_income: Math.round(next() * 20) * 25_000,
    card_income: Math.round(next() * 8) * 25_000,
    playstation_income: Math.round(next() * 6) * 25_000,
  }));
  // Distinct (product, day) slots, shuffled; a big club pages past 1 000 rows.
  const slots = products.flatMap((product) => Array.from({ length: days }, (_, day) => ({ product, date: iso(day) })));
  for (let index = slots.length - 1; index > 0; index -= 1) {
    const other = Math.floor(next() * (index + 1));
    [slots[index], slots[other]] = [slots[other], slots[index]];
  }
  const stockCount = Math.min(slots.length, big ? 1_200 : 40 + Math.floor(next() * 160));
  tables.daily_stock_counts = rows(stockCount, (index) => {
    const { product, date } = slots[index];
    const relation = { tracks_inventory: product.tracks_inventory, deleted_at: product.deleted_at };
    return {
      club_id: club(),
      product_id: product.id,
      date,
      bar_income: Math.round(next() * 20) * 10_000,
      bar_profit: Math.round(next() * 10) * 5_000,
      bar_cost: Math.round(next() * 10) * 5_000 + (next() < 0.1 ? 0.33 : 0),
      sold_quantity: Math.floor(next() * 20),
      closing_stock: Math.floor(next() * 30),
      cost_price: 5_000,
      sale_price: 10_000,
      adjustment_quantity: next() < 0.1 ? pick([-2, -1, 1, 3]) : 0,
      adjustment_reason: next() < 0.5 ? 'shortage' : 'expired: old',
      giveaway_quantity: next() < 0.1 ? 1 : 0,
      giveaway_promotion_name: 'Promo',
      products: next() < 0.5 ? relation : [relation],
    };
  });
  tables.stock_purchases = rows(Math.floor(next() * 40), (index) => ({
    id: `sp${index}`, club_id: club(), date: someDay(), quantity: 1 + Math.floor(next() * 30), cost_price: 2_333.33,
  }));
  tables.expenses = rows(30 + Math.floor(next() * 90), (index) => ({
    id: `e${String(index).padStart(3, '0')}`,
    club_id: club(),
    date: someDay(),
    amount: Math.round(next() * 40) * 10_000,
    category: pick(['salary', 'rent', 'utilities', 'other', 'internet']),
    payment_method: pick(['cash', 'terminal', 'card', 'usd']),
    payment_source: pick(['game_club', 'game_club', 'bar']),
    paid_from_reserve: next() < 0.1,
    paid_from_collected: next() < 0.1,
    comment: next() < 0.3 ? 'note' : null,
    created_at: `${someDay()}T09:00:00Z`,
  }));
  tables.new_debts = rows(Math.floor(next() * 12), (index) => {
    const amount = Math.round(next() * 10) * 50_000 + 50_000;
    return {
      id: `d${index}`, club_id: club(), date: someDay(), amount, person_name: `Person ${index}`,
      remaining_amount: next() < 0.5 ? amount : 0, status: next() < 0.5 ? 'open' : 'paid', created_at: '',
    };
  });
  tables.debt_payments = rows(Math.floor(next() * 20), (index) => ({
    id: `dp${index}`, club_id: club(), debt_id: `d${Math.floor(next() * 12)}`, date: someDay(),
    amount: Math.round(next() * 6) * 25_000, payment_method: pick(['cash', 'terminal', 'card']),
  }));
  tables.daily_cash_collections = cashDays.filter(() => next() < 0.6).map((date) => ({ club_id: club(), date }));
  tables.owner_withdrawals = rows(Math.floor(next() * 4), (index) => ({
    id: `w${index}`, club_id: club(), period_month: `${businessDate.slice(0, 7)}-01`, source: pick(['game_club', 'bar', 'reserve', 'collected']),
    amount: Math.round(next() * 8) * 25_000, payment_method: 'cash', created_at: '', withdrawal_date: businessDate,
  }));
  // The month's salaries (D1): payments, advances, loans and repayments of a few employees, one hidden.
  tables.salary_employees = rows(1 + Math.floor(next() * 3), (index) => ({
    id: `s${index}`, club_id: club(), name: `Employee ${index}`, job_title: 'Admin', joined_on: iso(Math.floor(next() * 90)),
    deleted_at: index === 2 ? `${someDay()}T10:00:00Z` : null,
  }));
  tables.salary_entries = rows(Math.floor(next() * 14), (index) => {
    const kind = pick(['payment', 'payment', 'payment', 'loan_repayment', 'bonus']);
    return {
      id: `se${String(index).padStart(2, '0')}`, club_id: club(), employee_id: `s${Math.floor(next() * 3)}`, date: someDay(), kind,
      amount: Math.round(next() * 20) * 50_000, comment: null, payment_method: kind === 'bonus' ? null : 'cash', payment_source: 'game_club',
      is_advance: kind === 'payment' && next() < 0.3, is_loan: kind === 'payment' && next() < 0.2,
      loan_repaid_from: kind === 'loan_repayment' ? pick(['salary', 'cash']) : null,
      deleted_at: next() < 0.1 ? `${someDay()}T10:00:00Z` : null, created_at: `${someDay()}T10:00:00Z`,
    };
  });
  const rpcs: Record<string, Row[]> = {
    get_collected_money_moves: rows(Math.floor(next() * 6), (index) => ({
      kind: pick(['collect', 'spend']), id: `m${index}`, date: someDay(), method: 'cash',
      amount: Math.round(next() * 8) * 50_000, comment: null, created_by: 'u', created_at: `${someDay()}T10:00:00Z`,
    })),
  };
  const failure = next() < 0.35 ? pick(FAILURES) : null;
  return { businessDate, now, tables, rpcs, failure, fail: failureOf(failure) };
}

const CLUBS = Array.from({ length: 240 }, (_, seed) => generate(seed + 1));

type ReportOutcome = { ok: unknown } | { threw: unknown };
type ReportBuilt = { input: DailyFinanceReportInput; message: string; caption: string };
const BAR_PROFIT_FIELDS = ['barProfit', 'monthBarProfit'] as const;

/**
 * The oracle keeps its old bar profit formula (sales - cost of goods - bar
 * expenses, over parts already rounded); the report takes it from the one bar
 * function, rounded once (D6). The two may differ by a float's residue or a
 * tiyin, never more: each field is checked to one tiyin, then the oracle's
 * input takes the report's value so everything else compares exactly.
 */
function withReportBarProfit(old: ReportOutcome, next: ReportOutcome, label: string): ReportOutcome {
  if (!('ok' in old) || !('ok' in next)) return old;
  const oldBuilt = old.ok as ReportBuilt;
  const nextInput = (next.ok as ReportBuilt).input;
  for (const field of BAR_PROFIT_FIELDS) {
    const tiyin = (input: DailyFinanceReportInput) => Math.round(Number(input[field] ?? 0) * 100);
    expect(Math.abs(tiyin(oldBuilt.input) - tiyin(nextInput)), `${label}: ${field}`).toBeLessThanOrEqual(1);
  }
  // The charge credit and the shortages repaid from salary are new fields (228, slice 3): taken as built.
  const input = {
    ...oldBuilt.input,
    barProfit: nextInput.barProfit,
    monthBarProfit: nextInput.monthBarProfit,
    barChargedToStaff: nextInput.barChargedToStaff,
    monthBarChargedToStaff: nextInput.monthBarChargedToStaff,
    ...(oldBuilt.input.monthMoney && nextInput.monthMoney
      ? { monthMoney: { ...oldBuilt.input.monthMoney, salaryRepaidShortages: nextInput.monthMoney.salaryRepaidShortages } }
      : {}),
  };
  return { ok: { ...oldBuilt, input } };
}

beforeEach(() => {
  rendered.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the Telegram report: the new reads give what the old code gave (240 generated clubs)', () => {
  it('sends the same reads in the same order, logs the same lines and builds the same report input, message and caption', async () => {
    let built = 0;
    let failed = 0;
    let liveCatalogFailed = 0;
    for (const [index, data] of CLUBS.entries()) {
      const args = { businessDate: data.businessDate, chatId: '-1001', clubId: CLUB, now: data.now };
      const old = await run((db) => oldBuildDailyFinanceTelegramReport(db, args), data);
      const next = await run(async (db) => {
        const before = rendered.length;
        const report = await buildDailyFinanceTelegramReport(db, args);
        expect(rendered.length).toBe(before + 1);
        return { input: rendered[rendered.length - 1], message: report.message, caption: report.caption };
      }, data);
      const label = `club ${index} (${data.businessDate}, failing ${data.failure ?? 'nothing'})`;
      expect(next.log, label).toEqual(old.log);
      expect(next.logged, label).toEqual(old.logged);
      expect(next.outcome, label).toEqual(withReportBarProfit(old.outcome, next.outcome, label));
      if ('ok' in old.outcome) built += 1;
      else failed += 1;
      if (data.failure === 'products:*' && next.logged.some(([line]) => String(line).includes('live stock unavailable'))) liveCatalogFailed += 1;
    }
    // The live catalog failed alone in some clubs: those reports stayed on the saved counts (D3).
    expect(liveCatalogFailed).toBeGreaterThan(0);
    // Both paths were exercised: reports built (some with parts left out) and reports failed by a read.
    expect(built).toBeGreaterThan(150);
    expect(failed).toBeGreaterThan(5);
    // About a second alone; the full unit suite in parallel can push it past the 5 s default.
  }, 30_000);

  it('every read of the report is scoped to the club', async () => {
    const data = CLUBS.find((club) => club.failure === null)!;
    const { log } = await run((db) => buildDailyFinanceTelegramReport(db, { businessDate: data.businessDate, chatId: '-1', clubId: CLUB, now: data.now }), data);
    for (const read of log) {
      const scoped = read.calls.some(([method, args]) => (method === 'eq' && (args[0] === 'club_id' || args[0] === 'id') && args[1] === CLUB)
        || (method === 'args' && (args[0] as { p_club_id?: string }).p_club_id === CLUB));
      // The profiles read (authors' names) is keyed by user ids, not by club.
      expect(scoped || read.name === 'profiles', `${read.kind} ${read.name}`).toBe(true);
    }
  });

  it("the start hour the cron and the owner bot read (getClubBusinessDayStartHour) is the clubs repository's, same read", async () => {
    for (const failure of [null, 'clubs:business_day_start_hour', 'clubs:business_day_start_hour (before 019)']) {
      const data = { ...CLUBS[0], failure, fail: failureOf(failure) };
      const old = await run((db) => oldGetClubBusinessDayStartHour(db, CLUB), data);
      const next = await run((db) => getClubBusinessDayStartHour(db, CLUB), data);
      expect(next).toEqual(old);
    }
  });
});

describe('the schedule, the activity notices and the club-group notices: the same reads', () => {
  const tables = {
    daily_cash_entries: [{ club_id: CLUB, date: '2026-11-20' }, { club_id: OTHER, date: '2026-11-21' }],
    telegram_report_deliveries: [
      { club_id: CLUB, target_key: 'pixel', delivery_key: 'scheduled', business_date: '2026-11-20', status: 'sent' },
      { club_id: CLUB, target_key: 'pixel', delivery_key: 'scheduled', business_date: '2026-11-21', status: 'failed' },
    ],
    products: [{ club_id: CLUB, id: 'p1', name: ' Cola ' }],
    salary_employees: [{ club_id: CLUB, id: 'e1', name: 'Ali' }],
    new_debts: [{ club_id: CLUB, id: 'd1', person_name: 'Vali' }],
    cash_shortages: [{ club_id: CLUB, id: 's1', amount: 5_000, date: '2026-11-20', created_at: 'x' }],
    profiles: [{ id: 'u1', full_name: ' Owner ' }],
    club_showcases: [{ club_id: CLUB, translations: { branch: { ru: 'Сквер', en: 'Square' } } }],
    clubs: [{ id: CLUB, name: ' Pixel ' }, { id: OTHER, name: '' }],
  };
  const club = (failure: string | null): StandInData => ({ tables, rpcs: {}, fail: failureOf(failure) });

  it('closed days and settled dates (reportSchedule.ts)', async () => {
    for (const failure of [null, 'daily_cash_entries', 'telegram_report_deliveries']) {
      for (const dates of [[], ['2026-11-20', '2026-11-21']]) {
        expect(await run((db) => closedBusinessDates(db, CLUB, dates), club(failure)))
          .toEqual(await run((db) => oldClosedBusinessDates(db, CLUB, dates), club(failure)));
        expect(await run((db) => settledScheduledDates(db, 'pixel', CLUB, dates), club(failure)))
          .toEqual(await run((db) => oldSettledScheduledDates(db, 'pixel', CLUB, dates), club(failure)));
      }
    }
  });

  it("the activity notices' name lookups (loadActivityLookups)", async () => {
    const audit = (table: string, row: Row, old: Row | null = null): ActivityAuditRow => (
      { table_name: table, row_id: 'r', changed_by: 'u1', old_row: old, new_row: row } as unknown as ActivityAuditRow);
    for (const failure of [null, 'products', 'cash_shortages', 'profiles']) {
      for (const auditRows of [
        [],
        [audit('daily_stock_counts', { product_id: 'p1' }), audit('salary_entries', { employee_id: 'e1' }), audit('debt_payments', { debt_id: 'd1' }), audit('x', { cash_shortage_id: 's1' }, { cash_shortage_id: 's2' })],
        [audit('daily_stock_counts', { product_id: 'p1' }), audit('club_memberships', {})],
      ]) {
        const old = await run((db) => oldLoadActivityLookups(db, CLUB, auditRows), club(failure));
        const next = await run((db) => loadActivityLookups(db, CLUB, auditRows), club(failure));
        expect(next, failure ?? 'nothing fails').toEqual(old);
      }
    }
  });

  it('the "added by" name (actorName)', async () => {
    const users = [
      { id: 'u1', email: 'o@example.test', user_metadata: { full_name: 'Meta' } },
      { id: 'u2', email: 'o@example.test', user_metadata: { full_name: ' Meta ' } },
      { id: 'u3', user_metadata: {} },
    ] as unknown as User[];
    for (const failure of [null, 'profiles']) {
      for (const user of users) {
        expect(await run((db) => actorName(db, user), club(failure))).toEqual(await run((db) => oldActorName(db, user), club(failure)));
      }
    }
  });

  it('the branch label (branchLabel, service client)', async () => {
    for (const failure of [null, 'club_showcases', 'clubs:name']) {
      for (const clubId of [CLUB, OTHER, 'missing']) {
        const next = await run((db) => {
          serviceClient.current = db;
          return branchLabel(clubId, '[telegram/test]');
        }, club(failure));
        const old = await run((db) => {
          serviceClient.current = db;
          return oldBranchLabel(clubId, '[telegram/test]');
        }, club(failure));
        expect(next).toEqual(old);
      }
    }
  });
});
