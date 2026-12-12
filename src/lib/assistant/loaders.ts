import type { SupabaseClient } from '@supabase/supabase-js';
import type { UserRole } from '@/types';
import { buildExpensePlanSummary } from '@/lib/calculations/expensePlans';
import { buildMoneyChecks, moneyCheckHistoryStart } from '@/lib/calculations/moneyChecks';
import { buildUpcomingPayments, usualDayHistoryStart } from '@/lib/calculations/upcomingPayments';
import { fetchExpensePresets, fetchPresetExpenses } from '@/lib/supabase/expensePresets';
import { monthRange, previousYearMonth } from '@/lib/utils';
import { buildMonthForecast } from '@/lib/calculations/analysisSeries';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { fetchOwnerMoney } from '@/lib/supabase/ownerMoney';
import { sumAvailableMoneyResults } from '@/lib/calculations/availableMoney';
import { canAccessFeature, canAccessPath } from '@/lib/permissions';
import { buildFinancialAnalysis, buildMonthlyAnalysis, type AnalysisLedgers } from '@/lib/calculations/financialAnalysis';
import type { MoneyReport } from '@/lib/calculations/moneyReport';
import { fetchAnalysisLedgers } from '@/lib/supabase/analysisLedgers';
import { loadFinanceReportRows } from '@/lib/supabase/financeReportSnapshot';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { loadMoneyReport } from '@/lib/usecases/moneyReport';
import { loadReserve } from '@/lib/usecases/reserve';
import {
  categoriesTable,
  checksTable,
  upcomingTable,
  dailyTable,
  debtsTable,
  expensesTable,
  moneyTable,
  monthlyTable,
  outlookTable,
  type OutlookGap,
  type OutlookPart,
  productSalesTable,
  stockTable,
  summaryTable,
  RANGED_DATASETS,
  type AssistantDataset,
  type DataTable,
  type DebtInputRow,
  type StockInputRow,
} from './datasets';
import { datasetLinks, moneyCheckLinks, outlookLinks, upcomingLinks, type AssistantLink, type LinkAccess } from './links';
import { clampMonths, resolveMonth, resolveRange, trendWindow } from './ranges';

export interface AssistantDataContext {
  /** The member's own server client: RLS authorizes every read. */
  supabase: SupabaseClient;
  clubId: string;
  businessToday: string;
  /** The member's access: record links are offered only for pages they may open. */
  role: UserRole;
  featureAccess: unknown;
}

export interface LoadedDataset {
  table: DataTable;
  period?: { from: string; to: string };
  /** Pages listing the records behind the figures, for the model to link to. */
  links: AssistantLink[];
  /** Parts of the dataset that are left out, and why (only the outlook has any). */
  unavailable?: OutlookGap[];
}

/** A part read before its feature's migration: nothing to show, and not an error. */
const NOT_SET_UP = Symbol('not set up');

export interface DatasetQuery {
  dataset: AssistantDataset;
  from?: string;
  to?: string;
  months?: number;
  category?: string;
  debtStatus?: 'open' | 'paid' | 'all';
}

export class DatasetQueryError extends Error {}

/**
 * Reads one dataset for the selected club. Ledgers are cached per range for
 * the lifetime of one assistant request, so a summary and an export of the
 * same period share one database read.
 */
export function createDatasetLoader(context: AssistantDataContext) {
  const ledgerCache = new Map<string, Promise<AnalysisLedgers>>();

  function ledgers(range: { from: string; to: string }) {
    const key = `${range.from}|${range.to}`;
    let promise = ledgerCache.get(key);
    if (!promise) {
      promise = fetchAnalysisLedgers(context.supabase, context.clubId, range);
      ledgerCache.set(key, promise);
    }
    return promise;
  }

  function rangeFor(query: DatasetQuery) {
    const range = resolveRange(query.from, query.to, context.businessToday);
    if ('error' in range) throw new DatasetQueryError(range.error);
    return range;
  }

  const linkAccess: LinkAccess = {
    role: context.role,
    featureAccess: context.featureAccess,
    businessToday: context.businessToday,
  };

  /**
   * A month dataset covers the whole calendar month its period starts in, as
   * Financial Analysis does; its period is reported through the business date.
   */
  function monthFor(query: DatasetQuery) {
    // `to` is ignored: the month is the one `from` falls in, however far back.
    const resolved = resolveMonth(query.from, context.businessToday);
    if ('error' in resolved) throw new DatasetQueryError(resolved.error);
    const month = monthRange(resolved.month);
    return { month, period: { from: month.from, to: month.to < context.businessToday ? month.to : context.businessToday } };
  }

  async function loadChecks(query: DatasetQuery): Promise<LoadedDataset> {
    const { month, period } = monthFor(query);
    // One read covers the month and the history its checks compare with.
    const [rows, plans] = await Promise.all([
      ledgers({ from: moneyCheckHistoryStart(month), to: month.to }),
      // As on Financial Analysis, a failed plan read leaves every category to the checks.
      fetchExpensePresets(context.supabase, context.clubId).catch((error: unknown) => {
        console.error('[assistant] expense plan read failed', { message: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) });
        return { presets: [], available: false };
      }),
    ]);
    const checks = buildMoneyChecks({
      range: month,
      today: context.businessToday,
      expenseRows: rows.expenseRows,
      cashRows: rows.cashRows,
      stockRows: rows.stockRows,
      presets: plans.presets,
    });
    return { table: checksTable(checks), period, links: moneyCheckLinks(checks, month.from.slice(0, 7), linkAccess) };
  }

  /**
   * What is still due on the current business month's plans; null without
   * plans. `available` is false where the plans table does not exist yet.
   */
  async function upcomingFor(month: { from: string; to: string }) {
    const [{ presets, available }, linked] = await Promise.all([
      fetchExpensePresets(context.supabase, context.clubId),
      // Far enough back to find each plan's usual pay day.
      fetchPresetExpenses(context.supabase, context.clubId, { from: usualDayHistoryStart(month), to: month.to }),
    ]);
    const upcoming = available && presets.length
      ? buildUpcomingPayments({
        summary: buildExpensePlanSummary(presets, linked, month),
        linkedExpenses: linked,
        range: month,
        today: context.businessToday,
      })
      : null;
    return { upcoming, available };
  }

  async function loadUpcoming(query: DatasetQuery): Promise<LoadedDataset> {
    const { month, period } = monthFor(query);
    // Only the current business month has anything still to pay.
    if (month.from.slice(0, 7) !== context.businessToday.slice(0, 7)) {
      return { table: upcomingTable(null), period, links: upcomingLinks(null, month, linkAccess) };
    }
    const { upcoming } = await upcomingFor(month);
    return { table: upcomingTable(upcoming), period, links: upcomingLinks(upcoming, month, linkAccess) };
  }

  /**
   * The Reports page's money for a range, reserve moves kept out as the page
   * does, read through the same repository. Unlike Reports it gives dollar
   * expenses no dollars and marks nothing collected money paid: decision D4
   * in docs/plans/unified-repositories-use-cases.md is the owner's.
   */
  async function moneyReportFor(range: { from: string; to: string }): Promise<MoneyReport> {
    const { report } = await loadMoneyReport(context.supabase, context.clubId, range, { dollarAmounts: false, collectedPaid: false });
    return report;
  }

  /**
   * One part of the outlook: its value, or why it is left out. A member
   * without access is never read for it; a failed read leaves only that part
   * out, and the model is told which reason applies.
   */
  async function outlookPart<T>(
    name: OutlookPart,
    allowed: boolean,
    work: () => Promise<T | typeof NOT_SET_UP>,
  ): Promise<{ value: T } | { gap: OutlookGap }> {
    if (!allowed) return { gap: { part: name, reason: 'no_access' } };
    try {
      const value = await work();
      return value === NOT_SET_UP ? { gap: { part: name, reason: 'not_set_up' } } : { value };
    } catch (error) {
      console.error(`[assistant] outlook ${name} read failed`, { message: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) });
      return { gap: { part: name, reason: 'read_failed' } };
    }
  }

  /**
   * The current business month's outlook, whatever period is asked for. Each
   * part follows the access of the page it comes from: the forecast and what
   * is still due need the finance snapshot (as the dataset itself); money left
   * needs reports (as the money dataset); owner withdrawals need Owner Profit
   * (/money-taken, read with fetchOwnerMoney as that page does); the reserve
   * needs an owner who may open /reserve (read as the reserve page does).
   */
  async function loadOutlook(): Promise<LoadedDataset> {
    const yearMonth = context.businessToday.slice(0, 7);
    const month = monthRange(yearMonth);
    const period = { from: month.from, to: context.businessToday };
    const canOpen = (path: string) => canAccessPath(context.role, context.featureAccess, path);
    // Owner Profit's read also carries the reserve ledgers, so the reserve reuses it when it succeeds.
    const ownerMoneyRead = canOpen('/money-taken') ? fetchOwnerMoney(context.supabase, context.clubId, context.businessToday) : null;
    // Its failure is reported by the parts that await it; this only keeps it from going unhandled.
    ownerMoneyRead?.catch(() => {});
    // Only an owner can ever see the reserve: for anyone else it is not a gap worth mentioning.
    const canReadReserve = context.role === 'owner' && canOpen('/reserve');
    const [forecast, plans, money, ownerMonth, reserve] = await Promise.all([
      outlookPart('forecast', true, async () => buildMonthForecast(
        context.businessToday,
        // The forecast compares with last month, so it reads from last month's start.
        await ledgers({ from: monthRange(previousYearMonth(yearMonth)).from, to: context.businessToday }),
      )),
      outlookPart('stillDue', true, async () => {
        const { upcoming, available } = await upcomingFor(month);
        if (!available) return NOT_SET_UP;
        return { gameClub: upcoming?.gameClub.remaining ?? 0, bar: upcoming?.bar.remaining ?? 0 };
      }),
      outlookPart('moneyLeft', canAccessFeature(context.role, context.featureAccess, 'reports'), () => moneyReportFor(period)),
      outlookPart('ownerWithdrawals', ownerMoneyRead !== null, async () => {
        const owner = await ownerMoneyRead!;
        // A month without any owner-money activity has nothing earned or withdrawn yet.
        return owner.balancesByMonth[yearMonth] ?? sumAvailableMoneyResults([]);
      }),
      canReadReserve
        ? outlookPart('reserve', true, async () => {
          const owner = ownerMoneyRead ? await ownerMoneyRead.catch(() => null) : null;
          // As the Reserve page reads it (leniently, D5) and shows its UZS account.
          const reserve = owner
            ? buildReserveView(owner, { asOf: context.businessToday })
            : await loadReserve(context.supabase, context.clubId, { throughDate: context.businessToday });
          return reserve.supported ? reserve.sumsHeld : NOT_SET_UP;
        })
        : null,
    ]);
    const valueOf = <T,>(result: { value: T } | { gap: OutlookGap } | null): T | null => (result && 'value' in result ? result.value : null);
    const table = outlookTable({
      forecast: valueOf(forecast),
      // Calendar days after the business date; it does not depend on any read.
      daysLeft: Number(month.to.slice(8, 10)) - Number(context.businessToday.slice(8, 10)),
      stillDue: valueOf(plans),
      money: valueOf(money),
      ownerMonth: valueOf(ownerMonth),
      reserveSums: valueOf(reserve),
    });
    const unavailable = [forecast, plans, money, ownerMonth, reserve].flatMap((result) => (result && 'gap' in result ? [result.gap] : []));
    return {
      table,
      period,
      links: outlookLinks(period, linkAccess, { ownerProfit: 'value' in ownerMonth, reserve: reserve !== null && 'value' in reserve }),
      unavailable,
    };
  }

  async function load(query: DatasetQuery): Promise<LoadedDataset> {
    if (query.dataset === 'checks') return loadChecks(query);
    if (query.dataset === 'upcoming') return loadUpcoming(query);
    if (query.dataset === 'outlook') return loadOutlook();
    const { table, period } = await loadTable(query);
    return { table, period, links: datasetLinks({ dataset: query.dataset, table, period, category: query.category }, linkAccess) };
  }

  async function loadTable(query: DatasetQuery): Promise<{ table: DataTable; period?: { from: string; to: string } }> {
    const range = RANGED_DATASETS.has(query.dataset) ? rangeFor(query) : undefined;

    switch (query.dataset) {
      case 'summary':
      case 'daily':
      case 'categories':
      case 'expenses': {
        const rows = await ledgers(range!);
        if (query.dataset === 'expenses') return { table: expensesTable(rows.expenseRows, query.category), period: range };
        if (query.dataset === 'categories') return { table: categoriesTable(rows.expenseRows), period: range };
        const analysis = buildFinancialAnalysis(range!, rows);
        if (query.dataset === 'summary') return { table: summaryTable(analysis), period: range };
        return { table: dailyTable(analysis.daily, rows.cashRows), period: range };
      }
      case 'money':
        return { table: moneyTable(await moneyReportFor(range!)), period: range };
      case 'monthly': {
        const months = clampMonths(query.months);
        const window = trendWindow(context.businessToday, months);
        const rows = await ledgers(window);
        return { table: monthlyTable(buildMonthlyAnalysis(context.businessToday, rows, months), rows.cashRows), period: window };
      }
      case 'product_sales': {
        const result = await loadFinanceReportRows(context.supabase, context.clubId, range!.from, range!.to, 'day');
        if (result.error || !result.data) throw new Error(result.error?.message ?? 'Product sales read failed');
        return { table: productSalesTable(result.data.stockCountRows), period: range };
      }
      case 'stock': {
        const result = await fetchAllRows<StockInputRow>(() => context.supabase
          .from('products')
          .select('name,category,sale_price,current_stock,low_stock_threshold,tracks_inventory,is_active,is_deleted')
          .eq('club_id', context.clubId)
          .order('name', { ascending: true })
          .order('id', { ascending: true }));
        if (result.error) throw new Error(result.error.message);
        return { table: stockTable(result.data ?? []) };
      }
      case 'debts': {
        const status = query.debtStatus ?? 'open';
        const result = await fetchAllRows<DebtInputRow>(() => {
          let request = context.supabase
            .from('new_debts')
            .select('person_name,date,amount,paid_amount,status,comment')
            .eq('club_id', context.clubId);
          if (status === 'open') request = request.neq('status', 'paid');
          if (status === 'paid') request = request.eq('status', 'paid');
          return request.order('date', { ascending: true }).order('id', { ascending: true });
        });
        if (result.error) throw new Error(result.error.message);
        return { table: debtsTable(result.data ?? []) };
      }
      case 'checks':
      case 'upcoming':
      case 'outlook':
        throw new Error(`${query.dataset} is a month dataset`);
    }
  }

  return { load };
}
