'use client';

// Route: /reports

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import { SIDE_ICONS } from '@/components/sideIcons';
import { moneyTilesGridClassName } from './ReportsSkeleton';
import {
  Banknote,
  Check,
  CircleCheck,
  CircleDollarSign,
  CreditCard,
  Gamepad2,
  Landmark,
  Lock,
  PiggyBank,
  ReceiptText,
  Trash2,
  WalletCards,
  X,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useClub } from '@/components/layout/DashboardShell';
import {
  Badge,
  Button,
  ButtonLink,
  Card,
  CardHeader,
  CategoryIcon,
  ConfirmDialog,
  DataTable,
  DateRangePicker,
  DonutSkeleton,
  EmptyState,
  Field,
  FilterMenu,
  IconButton,
  InlineAlert,
  InOutChartSkeleton,
  LoadErrorAlert,
  MetricCard,
  Money,
  SectionHeading,
  SearchInput,
  SegmentedControl,
  TableSkeleton,
  Textarea,
  toneForAmount,
  useConfirm,
  useToast,
  type DataTableColumn,
  type FilterMenuOption,
  type MetricTone,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import {
  buildFilteredMoneyReport,
  collectedPaidBarPurchases,
  buildMoneyReport,
  buildMultiFilteredMoneyReport,
  withCollectedPaidExpenses,
  collectedPaidExpensesByMethod,
  collapseCategoryFilters,
  dollarsHeldAtPeriodEnd,
  earlierDaysRange,
  expandCategoryFilters,
  expensesFromSource,
  moneyLeftByMethod,
  type MoneyReport,
  type MoneyReportActivity,
  type MoneyReportCategoryFilter,
  type MoneyReportCashRow,
  type MoneyReportBarSalesRow,
  type MoneyReportDebtPaymentRow,
} from '@/lib/calculations/moneyReport';
import type { StockPurchaseCostRow } from '@/lib/calculations/barMoney';
import {
  getDashboardRange,
  type ExpenseRow,
} from '@/lib/calculations/dashboardMetrics';
import { formatCurrency, formatDateOnly, formatDateShort, formatDollars, formatTime, formatYearMonth } from '@/lib/formatters';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { createClient, mutateFinanceRequest } from '@/lib/supabase/client';
import { requestDailyCashDeletion } from '@/lib/dailyCashApi';
import { isMissingDatabaseColumn, isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { cn, monthRange } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessPeriod } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { useQuickAction } from '@/lib/quickActions';
import { ExportButton, type ExportFile } from '@/components/ExportButton';
import { sheetFileName } from '@/lib/sheetExport';
import { canAccessFeature } from '@/lib/permissions';
import { expensePaymentMethods } from '@/lib/paymentMethods';
import ExpenseRegistrationForm from '@/components/expenses/ExpenseRegistrationForm';
import { ExpenseModal } from '@/components/expenses/ExpenseModal';
import { ExchangeModal } from './ExchangeForm';
import { MoneyWhereabouts } from './PaymentMethodSection';
import { EntryDetailsSheet, activityKindVariant, type EntryCollecting, type ExpenseCorrection } from './EntryDetailsSheet';
import WriteOffsTab from './WriteOffsTab';
import { postSalary, useSalaryText } from '../salaries/shared';
import { fetchDollarExpenses, fetchMoneyExchanges, withDollarAmounts, type DollarExpense } from '@/lib/supabase/moneyExchanges';
import { fetchReserveMoves } from '@/lib/supabase/reserveMoves';
import type { ReserveMove } from '@/lib/calculations/reserveMoves';
import { requestDayClose, requestDayReopen } from '@/lib/collectionsApi';
import { hasMethodSums, type MethodSums } from '@/lib/calculations/dayReopen';
import { announceActivity } from '@/lib/activityNotices';
import {
  COLLECTED_METHODS,
  adminHolds,
  barCollectable,
  collectedHeldNow,
  collectedMovesWithin,
  collectedMoneyHeld,
  collectedOutOfTill,
  collectedOutOfTillOn,
  moneyStillHeldByMethod,
  periodIsTillBalance,
  tillBalanceSpan,
  whereaboutsDay,
  type CollectedMoneyMove,
} from '@/lib/calculations/collectedMoney';
import { expenseMoneySource } from '@/lib/calculations/expenseMoneySource';
import { fetchCollectedMoneyMoves, fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { fetchReserveHoldings, fetchReserveSumsOn } from '@/lib/supabase/ownerReserve';
import { CollectMoneyModal } from './CollectMoneyForm';
import { ReserveDepositModal } from '@/components/owner-reserve/ReserveDepositModal';
import { reserveDepositParts, type ReserveDepositAmounts } from '@/lib/calculations/ownerReserve';
import {
  entryReserveDoneByEntry,
  entryReserveStatus,
  entryIncomeParts,
  isGameClubIncomeEntry,
} from '@/lib/calculations/entryReserve';
import {
  collectedOn,
  entryCollectCandidates,
  entryCollectDoneByEntry,
  entryCollectedAmounts,
  entryCollectStatus,
  entryDayMoney,
  entryMethodCollectState,
  type EntryCollectAmounts,
  type EntryCollectIds,
  type EntryDayMoney,
  type EntryMethodSums,
} from '@/lib/calculations/entryCollect';
import { fetchEntryReserveMarks } from '@/lib/supabase/entryReserveMarks';
import { fetchSalaryExpenseKinds, type SalaryExpenseKind } from '@/lib/supabase/salaryExpenseKinds';
import { fetchEntryCollectMarks } from '@/lib/supabase/entryCollectMarks';
import { requestCollectByMethod, type MoneyCollectionErrorCode } from '@/lib/moneyCollectionRequests';
import { entryReserveRequestId } from '@/lib/entryReserveRequestId';
import { entryCollectIds } from '@/lib/entryCollectRequestId';
import { OWNER_WITHDRAWAL_PAYMENT_METHODS, type OwnerWithdrawalPaymentMethod } from '@/types';
import { ReportsTabs, type ReportsView } from './ReportsTabs';
import { ReportsActionButtons, ReportsHeader, reportsPeriodClassName } from './ReportsHeader';
import { DayBreakdownModal } from './DayBreakdownModal';
import { MethodDaysModal, type PaymentMethodFigure } from './MethodDaysModal';
import { BarTillBreakdownModal } from './BarTillBreakdownModal';
import type { DayFigure } from '@/lib/calculations/dayExclusion';
import {
  activityForPaymentMethods,
  activityUsesPaymentMethod,
  paymentMethodDayFigures,
  rowsForPaymentMethods,
  type ReportPaymentMethod,
} from '@/lib/calculations/reportPaymentMethodFilter';
import { fetchProfileNames } from '@/lib/supabase/profileNames';
import { withDebtPaymentCreators } from '@/lib/supabase/debtPaymentCreators';
import { fetchDailyCashCollections, type DailyCashCollection } from '@/lib/supabase/dailyCashCollections';
import type { ExchangeMethod, MoneyExchangeRow } from '@/lib/calculations/moneyExchanges';
import { EXPENSE_CATEGORIES, isKnownExpenseCategory, manualExpenseCategoriesFor } from '@/lib/expenseCategories';
import { collectedHref, employeeSalaryHref, moneyDetailsHref } from '@/lib/detailLinks';
import dynamic from 'next/dynamic';
import { ChartCard, ChartEmpty } from '@/components/dashboard/ChartCard';
import { toDonutSlices } from '@/components/charts/donutSlices';
import { BAR_STOCK_PURCHASES_KEY, barSpendingByCategory, expenseTotalsByCategory } from '@/lib/calculations/insights';
import { scrollBehavior } from '@/lib/scroll';

// The recharts chunk loads only on the closeout view, beside the report data.
const DonutBreakdown = dynamic(
  () => import('@/components/charts/DonutBreakdown').then((module) => module.DonutBreakdown),
  { ssr: false, loading: () => <DonutSkeleton rows={3} chevron /> },
);
const DailyInOutChart = dynamic(
  () => import('@/components/charts/DailyInOutChart').then((module) => module.DailyInOutChart),
  { ssr: false, loading: () => <InOutChartSkeleton /> },
);

/** No method moved yet: one shared empty list, so the sheet's props stay stable. */
const NO_METHODS: readonly OwnerWithdrawalPaymentMethod[] = [];
/** No one-tap collect stored yet: one shared empty map, for the same reason. */
const NO_SUMS: EntryMethodSums = {};

const emptyReportRows = {
  cash: [] as MoneyReportCashRow[],
  expenses: [] as ExpenseRow[],
  debtPayments: [] as MoneyReportDebtPaymentRow[],
  barSales: [] as MoneyReportBarSalesRow[],
  stockPurchases: [] as StockPurchaseCostRow[],
  exchanges: [] as MoneyExchangeRow[],
  /** Money moved into or out of the owner reserve (156): kept out of money left. */
  reserveMoves: [] as ReserveMove[],
  collections: [] as DailyCashCollection[],
  /**
   * Collected money moves (169) from the first day of the period's first month
   * through its end. Reports counts only the period's own (`collectedMovesWithin`);
   * the entry sheet reads a day's moves from them.
   */
  collectedMoves: [] as CollectedMoneyMove[],
  /**
   * The owner reserve's sums at the end of the whereabouts day (`whereaboutsDay`:
   * the period's last day, or today), for owners; null when it cannot be read.
   */
  reserveSums: null as number | null,
  /**
   * The till's balance per method and collected money's moves from the 1st of
   * the whereabouts day's month through it, when the period's own figures are
   * not that (`periodIsTillBalance`). Null when they are, or before 047.
   */
  tillBalance: null as { methods: MoneyReport['paymentMethods']; collectedMoves: CollectedMoneyMove[] } | null,
  /**
   * The bar till today (`get_collection_balances(...).bar.till`, 201/204/205,
   * the Collect form's figure): `now` for "Bar cash left", and `onBalanceDay`
   * for "With the admin"'s Bar line, set only when the whereabouts day is
   * today (on an earlier day `bar.till` is what the till can give from then
   * on, not that day's balance). Null when it cannot be read (before 169, a
   * failed read) or the club has no bar activity (`barCollectable`, as the
   * Collect form shows its Bar row).
   */
  barTill: { now: null as number | null, onBalanceDay: null as number | null },
  /**
   * The period's `salary` expenses that paid an advance (197) or a loan to an
   * employee (209), by expense id, so their rows say so; the rest are salary
   * payments. Empty when it cannot be read.
   */
  salaryExpenseKinds: {} as Record<string, SalaryExpenseKind>,
  /** Exchanges and dollar expenses dated before the period, for the dollars held at its end. */
  earlierDollars: { exchanges: [] as MoneyExchangeRow[], dollarExpenses: [] as DollarExpense[] },
  /**
   * The methods of each listed income entry that the old one-tap action moved
   * into the reserve (196, stored marks), by entry id; read only for members
   * who may collect, who see them as "In the reserve".
   */
  entryReserveMarks: {} as Record<string, OwnerWithdrawalPaymentMethod[]>,
  /**
   * The one-tap collect ids of each listed income entry's methods, by entry id
   * (`entryCollectIds`: the first collect's and the remainder's for the
   * entry's current part); read only for members who may collect.
   */
  entryCollectIds: {} as Record<string, Partial<Record<OwnerWithdrawalPaymentMethod, EntryCollectIds>>>,
  /** What each of those ids that is stored in `money_collections` (169) collected, by request id. */
  entryCollectStored: {} as Record<string, number>,
};

type ReportRange = { from: string; to: string };

function sameRange(a: ReportRange, b: ReportRange): boolean {
  return a.from === b.from && a.to === b.to;
}

interface MoneyReportSnapshotPayload {
  cash: MoneyReportCashRow[];
  expenses: ExpenseRow[];
  debtPayments: MoneyReportDebtPaymentRow[];
  barSales: MoneyReportBarSalesRow[];
  stockPurchases: StockPurchaseCostRow[];
}

/** Money in is green, money out is red; the row's own sign decides. */
function amountToneClassName(amount: number): string {
  return amount < 0 ? 'text-danger-600' : 'text-success-600';
}

/** One entry of the closeout table; entries are grouped under a one-line header per day. */
/**
 * A closeout row: `activity` is the entry itself (its sheet and actions use it), `shown` the entry as the
 * table and the export show it, a daily income narrowed to the chosen payment methods (REP-R82).
 */
type CloseoutRow = { key: string; date: string; activity: MoneyReportActivity; shown: MoneyReportActivity };

function SummaryCard({
  label,
  value,
  icon,
  tone,
  loading = false,
  helper,
  href,
  onClick,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
  tone: MetricTone;
  loading?: boolean;
  /** One muted line under the figure. */
  helper?: ReactNode;
  href?: string;
  onClick?: () => void;
}) {
  return (
    <MetricCard
      href={href}
      onClick={onClick}
      helper={helper}
      label={label}
      value={<Money amount={value} currencyClassName="text-sm font-medium tracking-normal text-gray-500" />}
      tone={tone}
      icon={icon}
      loading={loading}
    />
  );
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A `?from&to` range from a link (e.g. a money flow), or null when it is missing or malformed. */
function requestedReportRange(from: string | undefined, to: string | undefined): ReportRange | null {
  if (!from || !to || !ISO_DATE.test(from) || !ISO_DATE.test(to)) return null;
  return from <= to ? { from, to } : { from: to, to: from };
}

/** A `?category` filter from a link, as the one chosen category; unknown values fall back to every row. */
function requestedCategoryFilters(category: string | undefined): MoneyReportCategoryFilter[] {
  if (category === 'money_in' || category === 'income' || category === 'debt_payment' || category === 'expense' || category === 'exchange') return [category];
  if (category?.startsWith('expense:') && isKnownExpenseCategory(category.slice('expense:'.length))) {
    return [category as MoneyReportCategoryFilter];
  }
  return [];
}

/** Every payment method in the order the cards show them, dollars last. */
const REPORT_PAYMENT_METHODS: readonly ReportPaymentMethod[] = ['cash', 'terminal', 'card', 'playstation', 'usd'];

/** An expense Salaries created for a payment; it is deleted with its salary entry, through the salary route. */
function isSalaryPayment(activity: MoneyReportActivity): boolean {
  return activity.source === 'expense' && activity.category === 'salary';
}

/** The salary entry and employee behind a salary payment's expense, read within the club. */
async function salaryPaymentRecord(clubId: string, expenseId: string): Promise<{ entryId: string; employeeId: string } | null> {
  const supabase = createClient();
  const { data: expense, error: expenseError } = await supabase
    .from('expenses')
    .select('salary_entry_id')
    .eq('club_id', clubId)
    .eq('id', expenseId)
    .maybeSingle();
  // A failed read is an error, not a payment without an entry.
  if (expenseError) throw expenseError;
  const entryId = (expense as { salary_entry_id?: string | null } | null)?.salary_entry_id;
  if (!entryId) return null;
  const { data: entry, error: entryError } = await supabase
    .from('salary_entries')
    .select('employee_id')
    .eq('club_id', clubId)
    .eq('id', entryId)
    .maybeSingle();
  if (entryError) throw entryError;
  const employeeId = (entry as { employee_id?: string | null } | null)?.employee_id;
  return employeeId ? { entryId, employeeId } : null;
}

/** A `?source` filter from a money-flow link: only expenses paid from that side's money. */
function requestedSourceFilter(source: string | undefined): ExpenseSourceFilter {
  return source === 'game_club' || source === 'bar' ? source : null;
}

type ExpenseSourceFilter = 'game_club' | 'bar' | null;


/** A red edge down the left of every row of a closed (collected) day. */
const CLOSED_DAY_ROW = '[&>td:first-child]:shadow-[inset_4px_0_0_rgb(var(--c-danger-500))]';
/** The day header of a closed day: tinted, with the same red edge and the header's hairlines. */
const CLOSED_DAY_HEADER = 'bg-danger-100/70 shadow-[inset_4px_0_0_rgb(var(--c-danger-500)),inset_0_1px_0_rgb(var(--c-gray-200)),inset_0_-1px_0_rgb(var(--c-gray-200))]';

/** Lower case with spaces and thousands separators dropped from digits, so "1 200 000" finds 1200000. */
function searchText(value: string): string {
  return value.toLowerCase().replace(/(\d)[\s\u00a0\u202f,.]+(?=\d)/g, '$1');
}

export default function ReportsPage({ requestedFrom, requestedTo, requestedCategory, requestedSource, requestedView }: {
  requestedFrom?: string;
  requestedTo?: string;
  requestedCategory?: string;
  requestedSource?: string;
  requestedView?: string;
} = {}) {
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const te = useTranslations('expenses.categories');
  const tex = useTranslations('expenses');
  const tg = useTranslations('glance');
  const tor = useTranslations('ownerReserve');
  const { locale } = useAppLocale();
  const { selectedClubId, businessDayStartHour, role, featureAccess, enabledPaymentMethods } = useClub();
  const hasReportsAccess = canAccessFeature(role, featureAccess, 'reports');
  // Members with only the expenses feature land here to register expenses.
  const canRegisterExpenses = canAccessFeature(role, featureAccess, 'expenses');
  // Collectors tick a date once they have the money; only an owner can undo it.
  const canCollect = canAccessFeature(role, featureAccess, 'collection');
  const [expenseDialogOpen, setExpenseDialogOpen] = useState(false);
  // Reached through "Add an expense" in the quick-add sheet or the command palette.
  // Without Reports access the form is already on the page.
  useQuickAction('expense', () => setExpenseDialogOpen(true), hasReportsAccess && canRegisterExpenses);
  const [exchangeDialogOpen, setExchangeDialogOpen] = useState(false);
  const businessToday = useBusinessToday(businessDayStartHour);
  // A club switch opens the current month; a business-day rollover moves the
  // range forward only while it is still the previous day's default range.
  // A link's period and category (from a money flow) win over the current month.
  const defaultRange = useMemo(
    () => requestedReportRange(requestedFrom, requestedTo) ?? getDashboardRange('month', businessToday),
    [businessToday, requestedFrom, requestedTo],
  );
  const [range, setRange] = useBusinessPeriod<ReportRange>(defaultRange, selectedClubId, sameRange);
  /** The categories the closeout shows, as one union; empty is every entry. */
  const [categoryFilters, setCategoryFilters] = useState<MoneyReportCategoryFilter[]>(() => requestedCategoryFilters(requestedCategory));
  useEffect(() => {
    setCategoryFilters(requestedCategoryFilters(requestedCategory));
  }, [requestedCategory]);
  /** Narrows the closeout table to dates ticked as collected, or to the ones still waiting. */
  const [collectionFilter, setCollectionFilter] = useState<'all' | 'pending' | 'collected'>('all');
  /** Narrows the closeout to entries whose comment, person, type, category, method or amount match. */
  const [search, setSearch] = useState('');
  /** Narrows the closeout to entries that moved money in any of these payment methods (empty: all); day figures follow them. */
  const [methodFilters, setMethodFilters] = useState<ReportPaymentMethod[]>([]);
  const router = useRouter();
  /** Whose money the "where it went" donut breaks down. */
  const [spendingSide, setSpendingSide] = useState<'game_club' | 'bar'>('game_club');
  const [view, setView] = useState<ReportsView>(requestedView === 'writeOffs' && role === 'owner' ? requestedView : 'closeout');
  // Keep the tab shareable without dropping the rest of the link.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (view !== 'closeout') params.set('view', view);
    else params.delete('view');
    const query = params.toString();
    if (query !== window.location.search.replace(/^\?/, '')) {
      window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    }
  }, [view]);
  const [sourceFilter, setSourceFilter] = useState<ExpenseSourceFilter>(() => requestedSourceFilter(requestedSource));
  /** A summary card narrows the closeout to the entries behind its figure and scrolls to them. */
  const showCloseout = (categories: MoneyReportCategoryFilter[], source: ExpenseSourceFilter, methods: ReportPaymentMethod[] = []) => {
    setCategoryFilters(categories);
    setSourceFilter(source);
    setCollectionFilter('all');
    setSearch('');
    setMethodFilters(methods);
    document.getElementById('report-closeout')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  };
  /**
   * "With the admin" is the money of the period's days nobody has collected yet: show those days,
   * or every day on a second tap.
   */
  const showPendingDays = () => {
    const selected = view === 'closeout' && collectionFilter === 'pending';
    setView('closeout');
    setCollectionFilter(selected ? 'all' : 'pending');
    if (selected) return;
    // The table is not mounted yet when this comes from another tab.
    requestAnimationFrame(() => {
      document.getElementById('report-closeout')?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
    });
  };
  useEffect(() => {
    setSourceFilter(requestedSourceFilter(requestedSource));
  }, [requestedSource]);
  /** Translated result of a failed delete. */
  const [actionError, setActionError] = useState('');
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [selectedEntry, setSelectedEntry] = useState<{ activity: MoneyReportActivity; date: string } | null>(null);
  const tSalary = useTranslations('salaries');
  const { writeErrorMessage: salaryWriteError } = useSalaryText();
  /** The salary payment whose trash was tapped: deleting it asks for a reason, like on Salaries. */
  const [salaryDeletion, setSalaryDeletion] = useState<{ activity: MoneyReportActivity; date: string; clubId: string; entryId: string; employeeId: string } | null>(null);
  const [salaryDeleteReason, setSalaryDeleteReason] = useState('');
  const [salaryDeleteError, setSalaryDeleteError] = useState('');
  const [salaryDeleting, setSalaryDeleting] = useState(false);
  /** The employee salary page that deletes the open salary payment, once read. */
  const [salaryLink, setSalaryLink] = useState<{ expenseId: string; href: string } | null>(null);
  const salaryExpenseId = selectedEntry && isSalaryPayment(selectedEntry.activity) ? selectedEntry.activity.id : null;
  useEffect(() => {
    if (!salaryExpenseId || !selectedClubId) return;
    let cancelled = false;
    void (async () => {
      const record = await salaryPaymentRecord(selectedClubId, salaryExpenseId);
      if (record && !cancelled) setSalaryLink({ expenseId: salaryExpenseId, href: employeeSalaryHref(record.employeeId) });
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, [salaryExpenseId, selectedClubId]);
  /** The day figure the owner tapped, to see its entries and leave some out. */
  const [dayBreakdown, setDayBreakdown] = useState<{ date: string; figure: DayFigure } | null>(null);
  /** The payment method card the owner tapped, to list the days that moved it. */
  const [methodDays, setMethodDays] = useState<PaymentMethodFigure | null>(null);
  const currentClubId = useRef(selectedClubId);
  const deletePending = useRef(false);
  const [methodSaving, setMethodSaving] = useState(false);
  const [collectingDate, setCollectingDate] = useState<string | null>(null);
  /** A reopened day whose collected money could not all be given back (an undo failed, or the list could not be read). */
  const [reopenFailure, setReopenFailure] = useState<{ date: string; parts: string | null } | null>(null);
  /** A day that closed but whose money could not be collected (REP-R77). */
  const [closeCollectFailedDate, setCloseCollectFailedDate] = useState<string | null>(null);
  /** The day the Collect money form opens on when the failed-close alert opens it; the business today otherwise. */
  const [collectDialogDate, setCollectDialogDate] = useState<string | null>(null);
  /** The entry sheet's collect in flight; the ref guards a double tap before the state lands. */
  const [entryCollecting, setEntryCollecting] = useState<EntryCollecting>(null);
  const entryCollectPending = useRef(false);
  /** What one-tap collects from a sheet stored since the page opened, by request id. */
  const [entryCollected, setEntryCollected] = useState<Record<string, number>>({});
  /** What the till can still give from the open entry's day on, keyed by club, day and a version bumped after a collect. */
  const [entryTill, setEntryTill] = useState<{ key: string; till: EntryMethodSums | null } | null>(null);
  const [entryTillVersion, setEntryTillVersion] = useState(0);
  const isOwner = role === 'owner';
  // Collects an income entry's money from its sheet: collectors and owners, as Collect money (collect_money checks the same).
  const canCollectEntry = canCollect || isOwner;
  const loadReport = useCallback(async (isCurrent: () => boolean): Promise<typeof emptyReportRows> => {
    if (!selectedClubId || !hasReportsAccess) return emptyReportRows;

    const supabase = createClient();
    const collectedFrom = `${range.from.slice(0, 7)}-01`;
    const balanceDay = whereaboutsDay({ from: range.from, to: range.to }, businessToday);
    const [snapshotResult, exchangeRows, collections, dollarExpenses, reserveMoves, collectedMoves, reserveSums, tillBalance, earlierDollars, barTill, salaryExpenseKinds] = await Promise.all([
      supabase.rpc('get_money_report_snapshot', {
        p_club_id: selectedClubId,
        p_range_from: range.from,
        p_range_to: range.to,
      }),
      // Exchanges (092) are read beside the snapshot, which predates them.
      fetchMoneyExchanges(supabase, selectedClubId, range.from, range.to),
      fetchDailyCashCollections(supabase, selectedClubId, range.from, range.to),
      // Dollars spent by expenses (124) are read beside the snapshot, which predates them.
      fetchDollarExpenses(supabase, selectedClubId, range.from, range.to),
      fetchReserveMoves(supabase, selectedClubId, range.from, range.to),
      fetchCollectedMoneyMoves(supabase, selectedClubId, collectedFrom, range.to),
      isOwner ? loadReserveSums(selectedClubId) : Promise.resolve(null),
      periodIsTillBalance({ from: range.from, to: range.to }, businessToday) ? Promise.resolve(null) : loadTillBalance(selectedClubId),
      loadEarlierDollars(selectedClubId),
      loadBarTill(selectedClubId),
      fetchSalaryExpenseKinds(supabase, selectedClubId, range.from, range.to),
    ]);
    const collectedRows = { collectedMoves, reserveSums, tillBalance, earlierDollars, barTill, salaryExpenseKinds };

    if (!snapshotResult.error) {
      const snapshot = snapshotResult.data as MoneyReportSnapshotPayload;
      const cash = snapshot.cash ?? [];
      const [exchanges, entryMarks, debtPayments] = await Promise.all([
        withExchangeCreators(exchangeRows),
        loadEntryMarks(selectedClubId, cash),
        withDebtPaymentCreators(supabase, selectedClubId, range.from, range.to, snapshot.debtPayments ?? []),
      ]);
      return {
        cash,
        // A day's per-method money is the till's own: mark what collected money paid.
        expenses: withCollectedPaidExpenses(withDollarAmounts(snapshot.expenses ?? [], dollarExpenses), collectedMoves),
        debtPayments,
        barSales: snapshot.barSales ?? [],
        stockPurchases: snapshot.stockPurchases ?? [],
        exchanges,
        reserveMoves,
        collections,
        ...collectedRows,
        ...entryMarks,
      };
    }

    if (!isMissingDatabaseFunction(snapshotResult.error, 'get_money_report_snapshot')) {
      throw snapshotResult.error;
    }

    // Compatibility path while migration 047 is being deployed.
    const [cashResult, expenseResult, debtPaymentResult, barSalesResult, stockPurchaseResult] = await Promise.all([
      fetchAllRows<MoneyReportCashRow>(() => supabase
        .from('daily_cash_entries')
        .select('id,date,cash_income,terminal_income,card_income,playstation_income,comment,created_by,created_at')
        .eq('club_id', selectedClubId)
        .gte('date', range.from)
        .lte('date', range.to)
        .order('date', { ascending: true })
        .order('created_at', { ascending: true })),
      fetchFallbackExpenses(selectedClubId),
      fetchAllRows<MoneyReportDebtPaymentRow>(() => supabase
        .from('debt_payments')
        .select('id,date,amount,payment_method,comment,created_at')
        .eq('club_id', selectedClubId)
        .gte('date', range.from)
        .lte('date', range.to)
        .order('date', { ascending: true })
        .order('id', { ascending: true })),
      fetchAllRows<MoneyReportBarSalesRow>(() => supabase
        .from('daily_stock_counts')
        .select('date,bar_income')
        .eq('club_id', selectedClubId)
        .gte('date', range.from)
        .lte('date', range.to)
        .order('date', { ascending: true })
        .order('product_id', { ascending: true })),
      fetchAllRows<StockPurchaseCostRow>(() => supabase
        .from('stock_purchases')
        .select('date,quantity,cost_price')
        .eq('club_id', selectedClubId)
        .gte('date', range.from)
        .lte('date', range.to)
        .order('date', { ascending: true })
        .order('id', { ascending: true })),
    ]);

    const firstError = [
      cashResult.error,
      expenseResult.error,
      debtPaymentResult.error,
      barSalesResult.error,
      stockPurchaseResult.error,
    ].find(Boolean);
    if (firstError) throw firstError;

    const cashRows = (cashResult.data ?? []) as MoneyReportCashRow[];
    const expenseRows = withDollarAmounts((expenseResult.data ?? []) as ExpenseRow[], dollarExpenses);
    const creatorIds = Array.from(new Set([
      ...cashRows.map((row) => row.created_by),
      ...expenseRows.map((row) => row.created_by),
      ...exchangeRows.map((row) => row.created_by),
    ].filter((creatorId): creatorId is string => Boolean(creatorId))));
    // A superseded load skips the creator lookup.
    if (!isCurrent()) return emptyReportRows;
    const [creatorNames, entryMarks, debtPayments] = await Promise.all([
      fetchProfileNames(supabase, creatorIds),
      loadEntryMarks(selectedClubId, cashRows),
      withDebtPaymentCreators(supabase, selectedClubId, range.from, range.to, (debtPaymentResult.data ?? []) as MoneyReportDebtPaymentRow[]),
    ]);

    return {
      cash: cashRows.map((row) => ({
        ...row,
        creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null,
      })),
      expenses: withCollectedPaidExpenses(expenseRows.map((row) => ({
        ...row,
        creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null,
      })), collectedMoves),
      debtPayments,
      barSales: (barSalesResult.data ?? []) as MoneyReportBarSalesRow[],
      stockPurchases: (stockPurchaseResult.data ?? []) as StockPurchaseCostRow[],
      exchanges: exchangeRows.map((row) => ({
        ...row,
        creator_name: row.created_by ? creatorNames.get(row.created_by) ?? null : null,
      })),
      reserveMoves,
      collections,
      ...collectedRows,
      ...entryMarks,
    };

    /**
     * Which methods of the period's income entries were collected with one tap
     * (169) or moved into the reserve by the old one-tap action (196): each
     * method's request id is derived from the entry, so the stored ids are the
     * done methods. Only for members who may collect.
     */
    async function loadEntryMarks(
      clubId: string,
      cashRows: MoneyReportCashRow[],
    ): Promise<Pick<typeof emptyReportRows, 'entryReserveMarks' | 'entryCollectIds' | 'entryCollectStored'>> {
      const none = {
        entryReserveMarks: emptyReportRows.entryReserveMarks,
        entryCollectIds: emptyReportRows.entryCollectIds,
        entryCollectStored: emptyReportRows.entryCollectStored,
      };
      if (!canCollectEntry) return none;
      const candidates = entryCollectCandidates(buildMoneyReport(cashRows, []).days.flatMap((day) => day.activities));
      if (candidates.length === 0) return none;
      const asked = await Promise.all(candidates.map(async (candidate) => ({
        ...candidate,
        reserveId: await entryReserveRequestId(candidate.entryId, candidate.method),
        collectIds: await entryCollectIds(candidate.entryId, candidate.method, candidate.amount),
      })));
      const [reserved, collected] = await Promise.all([
        fetchEntryReserveMarks(supabase, clubId, asked.map((candidate) => candidate.reserveId)),
        fetchEntryCollectMarks(supabase, clubId, asked.flatMap((candidate) => [candidate.collectIds.base, candidate.collectIds.remainder])),
      ]);
      const reserveMarks: Record<string, OwnerWithdrawalPaymentMethod[]> = {};
      const ids: typeof emptyReportRows['entryCollectIds'] = {};
      asked.forEach((candidate) => {
        if (reserved.has(candidate.reserveId)) (reserveMarks[candidate.entryId] ??= []).push(candidate.method);
        (ids[candidate.entryId] ??= {})[candidate.method] = candidate.collectIds;
      });
      return { entryReserveMarks: reserveMarks, entryCollectIds: ids, entryCollectStored: collected };
    }

    /**
     * The period's expenses for the compatibility path. A purchase the reserve
     * paid (136) takes nothing from a method, as on the main path; a database
     * without the column has no such purchases.
     */
    async function fetchFallbackExpenses(clubId: string) {
      const read = (columns: string) => fetchAllRows<ExpenseRow>(() => supabase
        .from('expenses')
        .select(columns)
        .eq('club_id', clubId)
        .gte('date', range.from)
        .lte('date', range.to)
        .order('date', { ascending: true })
        .order('id', { ascending: true }));
      const columns = 'id,date,amount,category,payment_method,payment_source,comment,created_by,created_at';
      const result = await read(`${columns},paid_from_reserve`);
      return result.error && isMissingDatabaseColumn(result.error, 'paid_from_reserve') ? read(columns) : result;
    }

    /**
     * What the reserve's sums held at the end of the whereabouts day: today's
     * balance when the period reaches today, else the balance on its last day (195).
     */
    async function loadReserveSums(clubId: string): Promise<number | null> {
      if (balanceDay === businessToday) return (await fetchReserveHoldings(supabase, clubId))?.sums ?? null;
      return fetchReserveSumsOn(supabase, clubId, balanceDay);
    }

    /**
     * The till's balance on the whereabouts day and collected money's moves behind
     * it, from the 1st of that day's month (both start each month at zero), counted
     * as the method cards are. Null before the snapshot RPC (047).
     */
    async function loadTillBalance(clubId: string): Promise<typeof emptyReportRows['tillBalance']> {
      const span = tillBalanceSpan(balanceDay);
      const [result, spanExchanges, spanReserveMoves, spanCollectedMoves] = await Promise.all([
        supabase.rpc('get_money_report_snapshot', { p_club_id: clubId, p_range_from: span.from, p_range_to: span.to }),
        fetchMoneyExchanges(supabase, clubId, span.from, span.to),
        fetchReserveMoves(supabase, clubId, span.from, span.to),
        fetchCollectedMoneyMoves(supabase, clubId, span.from, span.to),
      ]);
      if (result.error) {
        if (isMissingDatabaseFunction(result.error, 'get_money_report_snapshot')) return null;
        throw result.error;
      }
      const rows = result.data as MoneyReportSnapshotPayload;
      const methods = buildMoneyReport(rows.cash ?? [], rows.expenses ?? [], rows.debtPayments ?? [], [], [], spanExchanges, spanReserveMoves).paymentMethods;
      return { methods, collectedMoves: spanCollectedMoves };
    }

    /**
     * The bar till today. Unknown (null) when the read fails or the club has
     * no bar activity: the cards then fall back to the period's figures and
     * "With the admin" to Game Club alone, as it does for an earlier day.
     */
    async function loadBarTill(clubId: string): Promise<typeof emptyReportRows['barTill']> {
      const now = await fetchCollectionBalances(supabase, clubId, businessToday)
        .then((balances) => (barCollectable(balances) && balances ? balances.bar.till : null))
        .catch(() => null);
      return { now, onBalanceDay: balanceDay === businessToday ? now : null };
    }

    /** Every exchange and dollar expense before the period: the dollars it starts with. */
    async function loadEarlierDollars(clubId: string): Promise<typeof emptyReportRows['earlierDollars']> {
      const earlier = earlierDaysRange(range.from);
      if (!earlier) return emptyReportRows.earlierDollars;
      const [exchanges, earlierDollarExpenses] = await Promise.all([
        fetchMoneyExchanges(supabase, clubId, earlier.from, earlier.to),
        fetchDollarExpenses(supabase, clubId, earlier.from, earlier.to),
      ]);
      return { exchanges, dollarExpenses: earlierDollarExpenses };
    }

    /** The snapshot names its own rows' creators; exchanges need the same lookup. */
    async function withExchangeCreators(rows: MoneyExchangeRow[]): Promise<MoneyExchangeRow[]> {
      const names = await fetchProfileNames(supabase, rows.map((row) => row.created_by));
      return rows.map((row) => ({ ...row, creator_name: row.created_by ? names.get(row.created_by) ?? null : null }));
    }
  }, [businessToday, canCollectEntry, hasReportsAccess, isOwner, range.from, range.to, selectedClubId]);
  const reportQuery = useClubQuery<typeof emptyReportRows>(loadReport, emptyReportRows);
  const { loading, reload: reloadReport } = reportQuery;
  /** The report failed to load; shown with a Retry action instead of the empty state. */
  const loadFailed = reportQuery.error;
  // A failed load shows no figures, even after a silent reload.
  const reportRows = loadFailed ? emptyReportRows : reportQuery.data;
  // Summary and payment-method cards always describe the whole period: a category
  // filter narrows only the closeout table, so it cannot zero out bar sales or
  // stock purchases in the "left" figures.
  const report = useMemo(() => buildFilteredMoneyReport(
    reportRows.cash,
    reportRows.expenses,
    reportRows.debtPayments,
    'all',
    reportRows.barSales,
    reportRows.stockPurchases,
    reportRows.exchanges,
    reportRows.reserveMoves,
    // Stock collected bar money paid never left the bar till: a day's "Bar left" leaves it out.
    collectedPaidBarPurchases(reportRows.collectedMoves, reportRows.expenses),
  ), [reportRows]);
  /**
   * The methods of each income entry that are in the reserve, by entry id:
   * stored moves of the old one-tap action and methods the day's reserve moves
   * cover in full. They show "In the reserve" and get no collect action.
   * Members who may collect only.
   */
  const entryReserveDone = useMemo(() => (canCollectEntry ? entryReserveDoneByEntry({
    days: report.days,
    moves: reportRows.reserveMoves,
    collectedMoves: reportRows.collectedMoves,
    marks: reportRows.entryReserveMarks,
    moved: {},
  }) : {}), [canCollectEntry, report.days, reportRows.collectedMoves, reportRows.entryReserveMarks, reportRows.reserveMoves]);
  /**
   * The collected methods of each income entry, by entry id: stored one-tap
   * collects, collects from a sheet since the page opened, and methods the
   * day's collections cover in full. Members who may collect only.
   */
  /** What each one-tap collect id holds: stored ones, and those collected from a sheet since the page opened. */
  const entryCollectStored = useMemo(
    () => ({ ...reportRows.entryCollectStored, ...entryCollected }),
    [entryCollected, reportRows.entryCollectStored],
  );
  const entryCollectDone = useMemo(() => (canCollectEntry ? entryCollectDoneByEntry({
    days: report.days,
    collectedMoves: reportRows.collectedMoves,
    reserveMoves: reportRows.reserveMoves,
    ids: reportRows.entryCollectIds,
    stored: entryCollectStored,
  }) : {}), [canCollectEntry, entryCollectStored, report.days, reportRows.collectedMoves, reportRows.entryCollectIds, reportRows.reserveMoves]);
  /**
   * Each day's net left in the till per method (the day header's figures,
   * which already leave out expenses paid from collected money, with the till's
   * reserve deposits taken off) and that day's collections, by date: a one-tap collect
   * takes no more than what is left of its day's net. Members who may collect only.
   */
  const entryDays = useMemo(() => new Map<string, EntryDayMoney>(canCollectEntry
    ? report.days.map((day) => [day.date, entryDayMoney(day, reportRows.collectedMoves, reportRows.reserveMoves)])
    : []), [canCollectEntry, report.days, reportRows.collectedMoves, reportRows.reserveMoves]);
  /** What one-tap collects stored for each entry's methods, by entry id. */
  const entryCollectedSums = useMemo(
    () => entryCollectedAmounts(reportRows.entryCollectIds, entryCollectStored),
    [entryCollectStored, reportRows.entryCollectIds],
  );
  // The open entry's till: read when a member who may collect opens a Game Club income entry, and again after a collect.
  const entryTillDate = selectedEntry && canCollectEntry && isGameClubIncomeEntry(selectedEntry.activity) ? selectedEntry.date : null;
  const entryTillKey = selectedClubId && entryTillDate ? `${selectedClubId}:${entryTillDate}:${entryTillVersion}` : null;
  useEffect(() => {
    if (!entryTillKey || !selectedClubId || !entryTillDate) return;
    let current = true;
    fetchCollectionBalances(createClient(), selectedClubId, entryTillDate)
      .then((balances) => (balances
        ? Object.fromEntries(COLLECTED_METHODS.map((method) => [method, balances[method].till])) as EntryMethodSums
        : null))
      // Not known: the sheet offers the whole part, and the database still refuses more than the till holds.
      .catch(() => null)
      .then((till) => { if (current) setEntryTill({ key: entryTillKey, till }); });
    return () => { current = false; };
  }, [entryTillDate, entryTillKey, selectedClubId]);
  const entryTillLoading = entryTillKey !== null && entryTill?.key !== entryTillKey;
  const filteredReport = useMemo(() => (categoryFilters.length === 0 && !sourceFilter ? report : buildMultiFilteredMoneyReport(
    reportRows.cash,
    expensesFromSource(reportRows.expenses, sourceFilter),
    reportRows.debtPayments,
    categoryFilters,
    reportRows.barSales,
    reportRows.stockPurchases,
    // Exchanges move Game Club money; a bar-only view has none.
    sourceFilter === 'bar' ? [] : reportRows.exchanges,
    sourceFilter ? reportRows.reserveMoves.filter((move) => move.source === sourceFilter) : reportRows.reserveMoves,
  )), [categoryFilters, report, reportRows, sourceFilter]);
  // With payment methods chosen, each day's header counts only those methods' money.
  const methodDayFigures = useMemo(() => {
    if (methodFilters.length === 0) return null;
    const methodRows = rowsForPaymentMethods({
      cash: reportRows.cash,
      expenses: expensesFromSource(reportRows.expenses, sourceFilter),
      debtPayments: reportRows.debtPayments,
      exchanges: sourceFilter === 'bar' ? [] : reportRows.exchanges,
    }, methodFilters);
    return paymentMethodDayFigures(buildMultiFilteredMoneyReport(
      methodRows.cash,
      methodRows.expenses,
      methodRows.debtPayments,
      categoryFilters,
      [],
      [],
      methodRows.exchanges,
    ), methodFilters);
  }, [categoryFilters, methodFilters, reportRows, sourceFilter]);
  // Game Club money in and out per day, oldest first, for the day-by-day chart.
  const dailyFlow = useMemo(
    () => [...report.days]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((day) => ({ date: day.date, label: formatDateShort(day.date, locale), income: day.income, expenses: day.gameClubExpenses })),
    [report.days, locale],
  );
  // Game Club spending by category for the period, each slice opening its entries.
  const spendingSlices = useMemo(() => toDonutSlices(
    // Reserve-paid purchases included, like the card above and the list each slice opens.
    expenseTotalsByCategory(reportRows.expenses, 'game_club', { includeReservePaid: true }).map(({ category, value }) => ({ key: category, label: expenseCategoryLabel(category), value })),
    { key: 'other', label: tg('other') },
    (category) => showCloseout([`expense:${category}`], 'game_club'),
    // "Other" opens every category folded into it.
    (categories) => showCloseout(categories.map((category): MoneyReportCategoryFilter => `expense:${category}`), 'game_club'),
  // Labels and the click handler only read stable translators and setters.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [reportRows.expenses, tg]);
  // Bar money the same way: its stock purchases (opening the bar's money details, which list them)
  // beside its expenses by category (opening their entries).
  const barSpendingSlices = useMemo(() => toDonutSlices(
    barSpendingByCategory(reportRows.expenses, reportRows.stockPurchases).map(({ category, value }) => ({
      key: category,
      label: category === BAR_STOCK_PURCHASES_KEY ? tg('reports.stockPurchases') : expenseCategoryLabel(category),
      value,
    })),
    { key: 'other', label: tg('other') },
    (category) => (category === BAR_STOCK_PURCHASES_KEY ? router.push(moneyDetailsHref('bar', range)) : showCloseout([`expense:${category}`], 'bar')),
    // "Other" opens the bar expense categories folded into it (stock purchases have their own page).
    (categories) => showCloseout(
      categories.filter((category) => category !== BAR_STOCK_PURCHASES_KEY).map((category): MoneyReportCategoryFilter => `expense:${category}`),
      'bar',
    ),
  // Labels and the click handler only read stable translators, setters and the period.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [reportRows.expenses, reportRows.stockPurchases, range, tg]);
  // The side picker shows only when the bar spent something; otherwise the card stays Game Club's.
  const shownSpendingSide = barSpendingSlices.length > 0 ? spendingSide : 'game_club';
  const shownSpendingSlices = shownSpendingSide === 'bar' ? barSpendingSlices : spendingSlices;
  // Each method's money over the period's own days, from its first day through its last (they add
  // up to Game Club left above); a method's breakdown (MethodDaysModal) shows it.
  const paymentCardData = report.paymentMethods;
  // Dollars held on the period's last day, the dollars tile of "Where the money is"; the period's own
  // movement is the tile's second line.
  const usdHeld = useMemo(
    () => dollarsHeldAtPeriodEnd(reportRows.earlierDollars.exchanges, reportRows.earlierDollars.dollarExpenses, report.usd),
    [report.usd, reportRows.earlierDollars],
  );
  // Collected money over the same days as the cards: collected, less what it paid and moved to the
  // reserve, within the period.
  const periodCollectedMoves = useMemo(
    () => collectedMovesWithin(reportRows.collectedMoves, range),
    [range, reportRows.collectedMoves],
  );
  // What collections took out of each method's till in the period and did not give back: what collected
  // money holds plus what the owner took home from it (218), since money left is before owner withdrawals.
  const collectedByMethod = useMemo(() => collectedOutOfTill(periodCollectedMoves), [periodCollectedMoves]);
  // What collected money itself still holds of the period's moves: the dialog's "With the collector" line.
  const collectedHeldByMethod = useMemo(() => collectedMoneyHeld(periodCollectedMoves), [periodCollectedMoves]);
  // Game Club expenses collected money paid in the period: in the cards' money left, on no day's figure.
  const collectedPaidByMethod = useMemo(() => collectedPaidExpensesByMethod(reportRows.expenses), [reportRows.expenses]);
  // Expenses collected money paid (169): the snapshot has no such column, its moves name them.
  const collectedPaidExpenseIds = useMemo(
    () => new Set(reportRows.collectedMoves.filter((move) => move.kind === 'expense').map((move) => move.id)),
    [reportRows.collectedMoves],
  );
  // Where the money is at the end of the period's last day (today, when it reaches today): the till,
  // collected money and the reserve are places, so each is a balance on that day, never a period
  // flow that could read below zero. The till and collected money count from the 1st of that day's
  // month; the Collected page shows the same collected figure for the same period.
  const balanceDay = whereaboutsDay(range, businessToday);
  const moneyWhereabouts = useMemo(() => {
    const balanceMoves = reportRows.tillBalance?.collectedMoves ?? reportRows.collectedMoves;
    const collected = collectedHeldNow(balanceMoves, balanceDay);
    // Money left is before owner withdrawals: what the owner took from collected money (218) is in it, not in the till.
    const kassa = moneyStillHeldByMethod(moneyLeftByMethod(reportRows.tillBalance?.methods ?? paymentCardData), collectedOutOfTillOn(balanceMoves, balanceDay));
    // "With the admin" shows the Game Club till and the bar till apart and together (owner's choice, slice 6),
    // only when it stands on today; an earlier day is Game Club alone (onBalanceDay is null then).
    // Each method's part of the till and of collected money is listed under its tile (REP-R81).
    return {
      kassa: adminHolds(kassa.total, reportRows.barTill.onBalanceDay),
      kassaByMethod: kassa,
      collected: collected.total,
      collectedByMethod: collected,
    };
  }, [balanceDay, paymentCardData, reportRows.barTill.onBalanceDay, reportRows.collectedMoves, reportRows.tillBalance]);
  /** The period as one label: a day, or its first and last days. */
  const periodLabel = range.from === range.to
    ? formatDateOnly(range.from, locale)
    : `${formatDateOnly(range.from, locale)} – ${formatDateOnly(range.to, locale)}`;
  /** The period as "Bar cash left"'s second line names it: the month when it is one whole month ("December 2026"), else its days. */
  const periodMonth = monthRange(range.from.slice(0, 7));
  const barPeriodLabel = range.from === periodMonth.from && range.to === periodMonth.to
    ? formatYearMonth(range.from.slice(0, 7), locale)
    : periodLabel;
  /** The bar till today, as the Collect form shows it; null when it could not be read. */
  const barTillNow = reportRows.barTill.now;
  /** "Bar cash left" tapped while the till is known: what the till is made of (REP-R88). */
  const [barTillOpen, setBarTillOpen] = useState(false);
  const [collectDialogOpen, setCollectDialogOpen] = useState(false);
  /** Owner: the reserve deposit form, open with the day and amounts it starts from (none: today, all the till holds). */
  const [reserveDeposit, setReserveDeposit] = useState<{ date?: string; amounts?: ReserveDepositAmounts } | null>(null);

  // Dialogs belong to the club they were opened for: close them on a club switch.
  useEffect(() => {
    currentClubId.current = selectedClubId;
    setSelectedEntry(null);
    setBarTillOpen(false);
    setSalaryDeletion(null);
    setSalaryDeleteReason('');
    setSalaryDeleteError('');
    setDayBreakdown(null);
    setMethodDays(null);
    setExpenseDialogOpen(false);
    setExchangeDialogOpen(false);
    setCollectDialogOpen(false);
    setReserveDeposit(null);
    setEntryCollected({});
    setActionError('');
    setReopenFailure(null);
    setCloseCollectFailedDate(null);
    setCollectDialogDate(null);
  }, [selectedClubId]);

  /**
   * Collects an income entry's money from the till at once (no form), dated
   * the entry's business day: one collection per method, in one request that
   * stops at the first refusal. Each method's request id comes from the entry,
   * so a repeat tap is the same collection and is stored once. The database
   * checks the access and what the day's till holds; /api/money-collections
   * tells the club's Telegram group.
   */
  async function handleEntryCollect(amounts: EntryCollectAmounts, which: NonNullable<EntryCollecting>) {
    if (!canCollectEntry || !selectedClubId || !selectedEntry || entryCollectPending.current) return;
    const clubId = selectedClubId;
    const { activity, date } = selectedEntry;
    const entryId = activity.id;
    if (!entryId) return;
    const parts = reserveDepositParts(amounts, OWNER_WITHDRAWAL_PAYMENT_METHODS);
    if (parts.length === 0) return;
    const partLabel = (part: { method: OwnerWithdrawalPaymentMethod; amount: number }) => (
      `${paymentLabel(part.method)} ${formatCurrency(part.amount)} ${tc('currency')}`
    );
    const errorOf = (code: MoneyCollectionErrorCode) => (code === 'INSUFFICIENT_BALANCE'
      ? t('entryCollect.tooMuch')
      : code === 'FORBIDDEN' ? tc('accessDeniedDescription') : t('collectMoney.error'));

    entryCollectPending.current = true;
    setEntryCollecting(which);
    setActionError('');
    try {
      // Each method's id: the first collect's, or the remainder's once that is used (the entry's current part names it).
      const entryParts = new Map(entryIncomeParts(activity).map((part) => [part.method, part.amount]));
      const sending = (await Promise.all(parts.map(async (part) => {
        const partAmount = entryParts.get(part.method);
        if (partAmount === undefined) return null;
        const { nextId } = entryMethodCollectState(await entryCollectIds(entryId, part.method, partAmount), entryCollectStored);
        return nextId ? { requestId: nextId, method: part.method, amount: part.amount } : null;
      }))).filter((part): part is NonNullable<typeof part> => part !== null);
      if (sending.length === 0) return;
      const result = await requestCollectByMethod(clubId, { date, parts: sending });
      const { saved, alreadyStored, failure } = result;
      if (currentClubId.current !== clubId) return;
      // What each saved id holds: the part sent, or what an earlier collect under that id stored.
      const stored = sending
        .filter((part) => saved.includes(part.method))
        .map((part) => ({ ...part, amount: result.stored[part.method] ?? part.amount }));
      if (stored.length > 0) {
        setEntryCollected((current) => ({ ...current, ...Object.fromEntries(stored.map((part) => [part.requestId, part.amount])) }));
      }
      const added = stored.filter((part) => !alreadyStored.includes(part.method));
      if (!failure) {
        showToast(added.length > 0
          ? t('entryCollect.collectedToast', { parts: added.map(partLabel).join(', ') })
          : t('entryCollect.alreadyCollectedToast', { parts: stored.map(partLabel).join(', ') }));
      } else if (stored.length === 0) {
        setActionError(errorOf(failure.code));
      } else {
        // What was stored stays stored; the refused method and those after it were not sent through.
        const notStored = sending.filter((part) => !saved.includes(part.method));
        setActionError(t('entryCollect.partial', {
          saved: stored.map(partLabel).join(', '),
          failed: notStored.map((part) => (part.method === failure.method
            ? `${partLabel(part)} — ${errorOf(failure.code)}`
            : partLabel(part))).join('; '),
        }));
      }
      if (added.length > 0) {
        void reloadReport({ silent: true });
        // The till gave that money: read what it can still give.
        setEntryTillVersion((version) => version + 1);
      }
    } catch {
      if (currentClubId.current === clubId) setActionError(t('collectMoney.error'));
    } finally {
      entryCollectPending.current = false;
      setEntryCollecting(null);
    }
  }

  async function handleDeleteActivity(activity: MoneyReportActivity, date: string) {
    if (!isOwner || !selectedClubId || !activity.id || activity.source === 'debt_payment') return;
    if (deletePending.current) return;
    // A salary payment is deleted with its salary entry through the salary route,
    // with a reason (the expense route refuses it): ask for the reason here.
    if (isSalaryPayment(activity)) {
      setActionError('');
      const clubId = selectedClubId;
      const expenseId = activity.id;
      deletePending.current = true;
      setDeletingKey(`${activity.source}:${expenseId}`);
      try {
        const record = await salaryPaymentRecord(clubId, expenseId);
        if (currentClubId.current !== clubId) return;
        if (!record) {
          // An old payment without a linked salary entry: the entry sheet links to Salaries.
          setSelectedEntry({ activity, date });
          return;
        }
        setSalaryDeleteReason('');
        setSalaryDeleteError('');
        setSalaryDeletion({ activity, date, clubId, ...record });
      } catch {
        if (currentClubId.current === clubId) showToast(t('deleteError'), 'error');
      } finally {
        deletePending.current = false;
        setDeletingKey(null);
      }
      return;
    }
    const clubId = selectedClubId;
    const confirmed = await confirm({
      title: tc('delete'),
      description: t('deleteEntryConfirmDetailed', {
        type: activityTypeLabel(activity),
        category: categoryLabel(activity),
        amount: activity.exchange
          ? exchangeAmountLabel(activity.exchange.from, activity.exchange.fromAmount)
          : `${formatCurrency(Math.abs(activity.amount))} ${tc('currency')}`,
        date: formatDateOnly(date, locale),
      }),
      confirmLabel: tc('delete'),
    });
    // The dialog can outlive a club switch; never delete from a stale list.
    if (!confirmed || currentClubId.current !== clubId || deletePending.current) return;

    const key = `${activity.source}:${activity.id}`;
    deletePending.current = true;
    setDeletingKey(key);
    setActionError('');

    try {
      let deleteError: string | null = null;
      if (activity.source === 'exchange') {
        const response = await mutateFinanceRequest('/api/exchanges', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clubId, exchangeId: activity.id }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null) as { code?: string } | null;
          deleteError = result?.code === 'DAY_COLLECTED'
            ? tc('dayClosed')
            : result?.code === 'INSUFFICIENT_BALANCE'
            ? t('exchangeDeleteSpent')
            : response.status === 401 || response.status === 403
            ? tc('accessDeniedDescription')
            : t('deleteError');
        }
      } else if (activity.source === 'expense') {
        const response = await mutateFinanceRequest('/api/expenses', {
          method: 'DELETE',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ clubId, expenseId: activity.id }),
        });
        if (!response.ok) {
          const result = await response.json().catch(() => null) as { error?: string; code?: string } | null;
          deleteError = result?.code === 'SALARY_PAYMENT_IMMUTABLE'
            ? t('salaryPaymentProtected')
            : result?.code === 'SHORTAGE_IMMUTABLE'
            ? t('shortageProtected')
            : result?.code === 'DAY_COLLECTED'
              ? tc('dayClosed')
              : response.status === 401 || response.status === 403
              ? tc('accessDeniedDescription')
              : t('deleteError');
        }
      } else {
        const { status, code } = await requestDailyCashDeletion(clubId, activity.id);
        if (status !== 200) {
          deleteError = code === 'INSUFFICIENT_BALANCE'
            ? tc('incomeAlreadySpent')
            : status === 409
            ? tc('dayClosed')
            : status === 401 || status === 403 ? tc('accessDeniedDescription') : t('deleteError');
        }
      }

      if (currentClubId.current !== clubId) return;
      if (deleteError) {
        setActionError(deleteError);
        // The page alert sits above the table, often off screen: say it where the owner looks.
        if (!selectedEntry) showToast(deleteError, 'error');
        return;
      }

      setSelectedEntry(null);
      showToast(t('entryDeleted'));
      await reloadReport({ silent: true });
    } catch {
      if (currentClubId.current === clubId) {
        setActionError(t('deleteError'));
        if (!selectedEntry) showToast(t('deleteError'), 'error');
      }
    } finally {
      deletePending.current = false;
      setDeletingKey(null);
    }
  }

  async function handleDeleteSalaryPayment() {
    const target = salaryDeletion;
    const reason = salaryDeleteReason.trim();
    if (!target || !reason || !isOwner || deletePending.current) return;
    // The dialog can outlive a club switch; never delete from another club's list.
    if (currentClubId.current !== target.clubId) { setSalaryDeletion(null); return; }
    deletePending.current = true;
    setSalaryDeleting(true);
    setSalaryDeleteError('');
    try {
      // Same audited route as Salaries: the entry, its expense and the group notice go together.
      await postSalary(target.clubId, { action: 'delete_record', employeeId: target.employeeId, recordId: target.entryId, kind: 'entry', reason });
      if (currentClubId.current !== target.clubId) return;
      setSalaryDeletion(null);
      setSelectedEntry(null);
      showToast(t('entryDeleted'));
      await reloadReport({ silent: true });
    } catch (error) {
      if (currentClubId.current === target.clubId) setSalaryDeleteError(salaryWriteError(error));
    } finally {
      deletePending.current = false;
      setSalaryDeleting(false);
    }
  }

  /** Owners correct an ordinary expense's payment method, date or category; the club group message is edited server-side. */
  async function handleUpdateExpense(
    activity: MoneyReportActivity,
    change: ExpenseCorrection,
  ) {
    if (!isOwner || !selectedClubId || !activity.id || activity.source !== 'expense' || methodSaving) return;
    if ('paymentMethod' in change && change.paymentMethod === activity.paymentMethod) return;
    if ('date' in change && change.date === selectedEntry?.date) return;
    if ('category' in change && change.category === activity.category) return;
    const errorText = 'date' in change ? t('dateUpdateError') : 'category' in change ? t('categoryUpdateError') : t('paymentMethodUpdateError');
    const clubId = selectedClubId;
    setMethodSaving(true);
    setActionError('');
    try {
      const response = await mutateFinanceRequest('/api/expenses', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clubId, expenseId: activity.id, ...change }),
      });
      if (currentClubId.current !== clubId) return;
      if (!response.ok) {
        const result = await response.json().catch(() => null) as { code?: string } | null;
        setActionError(result?.code === 'SALARY_PAYMENT_IMMUTABLE'
          ? t('salaryPaymentMethodProtected')
          : result?.code === 'DAY_COLLECTED'
            ? tc('dayClosed')
            : result?.code === 'INSUFFICIENT_BALANCE'
            ? tex('errors.insufficientBalance')
            : response.status === 401 || response.status === 403
            ? tc('accessDeniedDescription')
            : errorText);
        return;
      }
      setSelectedEntry((current) => (current?.activity.id === activity.id
        ? 'date' in change
          ? { ...current, date: change.date }
          : 'category' in change
            ? { ...current, activity: { ...current.activity, category: change.category } }
            : { ...current, activity: { ...current.activity, paymentMethod: change.paymentMethod } }
        : current));
      showToast('date' in change ? t('dateUpdated') : 'category' in change ? t('categoryUpdated') : t('paymentMethodUpdated'));
      await reloadReport({ silent: true });
    } catch {
      if (currentClubId.current === clubId) setActionError(errorText);
    } finally {
      setMethodSaving(false);
    }
  }

  const collectionsByDate = useMemo(
    () => new Map(reportRows.collections.map((collection) => [collection.date, collection])),
    [reportRows.collections],
  );

  /** "Cash 1 128 000 UZS, Terminal 180 000 UZS": sums by method (or the bar's cash) as one label. */
  function methodSumsLabel(sums: MethodSums): string {
    return Object.entries(sums)
      .map(([method, amount]) => `${method === 'bar' ? t('bar') : paymentLabel(method)} ${formatCurrency(amount)} ${tc('currency')}`)
      .join(', ');
  }

  /**
   * A collector closes a date, which also collects the day's Game Club money
   * still in the till (REP-R77); an owner can also reopen it, which gives the
   * day's collections back to the till except money already spent or moved
   * into the reserve (named in an alert).
   */
  async function handleToggleCollected(date: string) {
    if (!selectedClubId || collectingDate) return;
    const collected = collectionsByDate.has(date);
    if (collected ? !isOwner : !canCollect) return;
    const clubId = selectedClubId;
    const confirmed = await confirm(collected ? {
      title: t('collectionUndo'),
      description: t('collectionUndoConfirm', { date: formatDateOnly(date, locale) }),
      confirmLabel: t('collectionUndo'),
    } : {
      title: t('collectionMark'),
      description: t('collectionMarkConfirm', { date: formatDateOnly(date, locale) }),
      confirmLabel: t('collectionMark'),
      tone: 'primary',
    });
    if (!confirmed || currentClubId.current !== clubId) return;
    setCollectingDate(date);
    setActionError('');
    setReopenFailure(null);
    setCloseCollectFailedDate(null);
    try {
      if (collected) {
        const { status, returned, kept, failed, lookupFailed } = await requestDayReopen(clubId, date);
        if (currentClubId.current !== clubId) return;
        if (status !== 200) {
          setActionError(status === 403 ? tc('accessDeniedDescription') : t('collectionError'));
          return;
        }
        // Each collection given back has its own Telegram notice ("Сбор денег отменён", 183): send them now.
        if (hasMethodSums(returned)) announceActivity(clubId);
        showToast(hasMethodSums(returned)
          ? t('collectionReturnedToast', { parts: methodSumsLabel(returned) })
          : t('collectionUndone'));
        if (hasMethodSums(kept)) setActionError(t('collectionKept', { parts: methodSumsLabel(kept) }));
        if (lookupFailed || hasMethodSums(failed)) {
          setReopenFailure({ date, parts: hasMethodSums(failed) ? methodSumsLabel(failed) : null });
        }
        await reloadReport({ silent: true });
        if (hasMethodSums(returned) && currentClubId.current === clubId) {
          // The day's collections are gone: drop this visit's one-tap marks (the reload holds what is stored) and read the till again.
          setEntryCollected({});
          setEntryTillVersion((version) => version + 1);
        }
        return;
      }
      const { status, taken, collectFailed } = await requestDayClose(clubId, date);
      if (currentClubId.current !== clubId) return;
      if (status !== 200) {
        setActionError(status === 403 ? tc('accessDeniedDescription') : t('collectionError'));
        return;
      }
      showToast(hasMethodSums(taken)
        ? t('collectionClosedCollectedToast', { parts: methodSumsLabel(taken) })
        : t('collectionSaved'));
      if (collectFailed) setCloseCollectFailedDate(date);
      await reloadReport({ silent: true });
      if (hasMethodSums(taken) && currentClubId.current === clubId) {
        // The day's money left the till: drop this visit's one-tap marks (the reload holds what is stored) and read the till again.
        setEntryCollected({});
        setEntryTillVersion((version) => version + 1);
      }
    } catch {
      if (currentClubId.current === clubId) setActionError(t('collectionError'));
    } finally {
      setCollectingDate(null);
    }
  }

  function collectionCell(date: string) {
    const collection = collectionsByDate.get(date);
    const dateLabel = formatDateOnly(date, locale);
    if (collection) {
      const label = t('collectedBy', { name: collection.collector_name || t('unknownCreator') });
      if (!isOwner) {
        return (
          <span className="inline-flex h-8 w-8 items-center justify-center text-success-600" title={label}>
            <CircleCheck size={18} aria-label={label} />
          </span>
        );
      }
      return (
        <IconButton
          variant="success"
          size="sm"
          label={`${label} · ${t('collectionUndo')}: ${dateLabel}`}
          icon={<CircleCheck size={18} aria-hidden="true" />}
          loading={collectingDate === date}
          disabled={collectingDate !== null && collectingDate !== date}
          onClick={(event) => {
            event.stopPropagation();
            void handleToggleCollected(date);
          }}
        />
      );
    }
    if (!canCollect) return null;
    return (
      <IconButton
        variant="outline"
        size="sm"
        label={`${t('collectionMark')}: ${dateLabel}`}
        icon={<Check size={15} aria-hidden="true" />}
        loading={collectingDate === date}
        disabled={collectingDate !== null && collectingDate !== date}
        onClick={(event) => {
          event.stopPropagation();
          void handleToggleCollected(date);
        }}
      />
    );
  }

  function categoryLabel(activity: MoneyReportActivity): string {
    if (activity.exchange) return `${exchangeMethodLabel(activity.exchange.from)} → ${exchangeMethodLabel(activity.exchange.to)}`;
    if (activity.kind === 'income') return t('dailyClubIncome');
    if (activity.kind === 'debt_payment') return t('debtPayment');
    const category = activity.category ?? 'other';
    // A salary expense that paid an advance or a loan to an employee is named as that, not "Salary".
    const salaryKind = category === 'salary' && activity.id ? reportRows.salaryExpenseKinds[activity.id] : undefined;
    const label = salaryKind
      ? t(`salaryKinds.${salaryKind}`)
      : isKnownExpenseCategory(category) || category === 'other' ? te(category) : category;
    return activity.paymentSource === 'bar' ? `${t('bar')} · ${label}` : label;
  }

  function expenseCategoryLabel(category: string): string {
    return isKnownExpenseCategory(category) || category === 'other' ? te(category) : category;
  }

  /**
   * Hand-chosen categories its source may pay for (Bar money: cleaning and food/drinks),
   * plus the current one so an old category still displays.
   */
  function categoryOptions(activity: MoneyReportActivity): string[] {
    const current = activity.category;
    const categories = manualExpenseCategoriesFor(activity.paymentSource ?? 'game_club');
    return current && !categories.includes(current) ? [current, ...categories] : categories;
  }

  function canCorrectExpense(activity: MoneyReportActivity, date: string): boolean {
    // Payroll payments take their date and category from the salary entry; a collected day is closed.
    return canCorrectPaymentMethod(activity, date) && activity.category !== 'salary';
  }

  /** A payroll payment's method can be corrected too: its salary entry changes with it. */
  function canCorrectPaymentMethod(activity: MoneyReportActivity, date: string): boolean {
    // A cash shortage's expense mirrors its shortage (135): it changes and goes only on Owner Profit.
    return isOwner && activity.source === 'expense' && Boolean(activity.id) && activity.category !== 'shortage' && !collectionsByDate.has(date);
  }

  /** Methods this expense can use, plus the current one so a since-disabled method still displays. */
  function paymentMethodOptions(activity: MoneyReportActivity): string[] {
    const current = activity.paymentMethod;
    // Dollars are converted at their own rate when spent, so no expense moves into them later.
    // A salary entry records only cash, terminal or card.
    const methods: string[] = expensePaymentMethods(enabledPaymentMethods, activity.paymentSource === 'bar' ? 'bar' : 'game_club')
      .filter((method) => method !== 'usd' && (activity.category !== 'salary' || method !== 'playstation'));
    return current && !methods.includes(current) ? [current, ...methods] : methods;
  }

  function exchangeMethodLabel(method: ExchangeMethod): string {
    return method === 'usd' ? t('usd') : tc(`paymentMethods.${method}`);
  }

  /** "500 000 UZS" or "$40"; dollars keep cents. */
  function exchangeAmountLabel(method: ExchangeMethod, amount: number): string {
    return method === 'usd' ? formatDollars(amount) : `${formatCurrency(amount)} ${tc('currency')}`;
  }

  function activityTypeLabel(activity: MoneyReportActivity): string {
    if (activity.kind === 'exchange') return t('exchange');
    if (activity.kind === 'income') return t('income');
    if (activity.kind === 'debt_payment') return t('debtPayment');
    return t('expense');
  }

  function paymentLabel(method: string | null): string {
    if (!method) return t('mixedPayments');
    if (method === 'playstation') return t('playstation');
    if (method === 'usd') return t('usd');
    if (method === 'cash' || method === 'terminal' || method === 'card') {
      return tc(`paymentMethods.${method}`);
    }
    return method;
  }

  const paymentCards = [
    { method: 'cash' as const, label: t('cash'), icon: Banknote },
    { method: 'terminal' as const, label: t('terminal'), icon: Landmark },
    { method: 'card' as const, label: t('card'), icon: CreditCard },
    { method: 'playstation' as const, label: t('playstation'), icon: Gamepad2 },
  ];

  // Hide a method the club has turned off, unless it still carries money
  // in this period (recorded before it was turned off), so totals add up.
  const shownPaymentCards = paymentCards.filter((card) => {
    if (card.method === 'playstation') return true;
    if (enabledPaymentMethods.includes(card.method)) return true;
    const data = paymentCardData[card.method];
    return data.opening !== 0 || data.collected !== 0 || data.expenses !== 0 || data.exchangedIn !== 0 || data.exchangedOut !== 0
      || (data.reserved ?? 0) !== 0 || collectedByMethod[card.method] !== 0;
  });

  /** Which money paid an expense (`expenseMoneySource`): Game Club, the Bar, collected money or the reserve; null for any other entry. */
  function activityMoneySource(activity: MoneyReportActivity) {
    if (activity.kind !== 'expense') return null;
    return expenseMoneySource({
      paidFromReserve: activity.paidFromReserve,
      paymentMethod: activity.paymentMethod,
      paymentSource: activity.paymentSource,
      paidFromCollected: activity.id !== null && collectedPaidExpenseIds.has(activity.id),
    });
  }
  /** The name of that money, as the expense form and the entry's sheet call it. */
  function moneySourceLabel(activity: MoneyReportActivity): string | null {
    const source = activityMoneySource(activity);
    return source ? tex(`paymentSources.${source}`) : null;
  }

  /** A payment method's icon and name, as on the payment method cards above the table. */
  function paymentMethodChip(method: string) {
    const Icon = paymentCards.find((card) => card.method === method)?.icon;
    return (
      <span key={method} className="inline-flex items-center gap-1.5 whitespace-nowrap text-gray-700">
        {Icon && <Icon size={14} className="shrink-0 text-gray-400" aria-hidden="true" />}
        {paymentLabel(method)}
      </span>
    );
  }

  const collectedDayCount = filteredReport.days.filter((day) => collectionsByDate.has(day.date)).length;
  const searchQuery = searchText(search.trim());
  function matchesSearch(activity: MoneyReportActivity): boolean {
    if (!searchQuery) return true;
    const amounts = activity.exchange
      ? [activity.exchange.fromAmount, activity.exchange.toAmount]
      : [Math.abs(activity.amount)];
    const methods = activity.paymentBreakdown
      ? (Object.keys(activity.paymentBreakdown) as Array<keyof typeof activity.paymentBreakdown>).filter((method) => activity.paymentBreakdown?.[method])
      : [activity.paymentMethod];
    return searchText([
      activity.comment ?? '',
      activity.createdByName ?? '',
      activityTypeLabel(activity),
      categoryLabel(activity),
      ...methods.map((method) => paymentLabel(method ?? null)),
      moneySourceLabel(activity) ?? '',
      ...amounts.map((amount) => String(amount)),
    ].join(' ')).includes(searchQuery);
  }
  function matchesMethod(activity: MoneyReportActivity): boolean {
    return methodFilters.length === 0 || activityUsesPaymentMethod(activity, methodFilters);
  }
  // Methods the table can narrow to: the cards shown above, dollars once the period used them,
  // and whatever is already chosen, so a choice never hides behind "All".
  const usedDollars = report.days.some((day) => day.activities.some((activity) => activityUsesPaymentMethod(activity, ['usd'])));
  const methodFilterOptions: FilterMenuOption[] = REPORT_PAYMENT_METHODS
    .filter((method) => methodFilters.includes(method)
      || (method === 'usd' ? usedDollars : shownPaymentCards.some((card) => card.method === method)))
    .map((method) => {
      const Icon = method === 'usd' ? CircleDollarSign : paymentCards.find((card) => card.method === method)?.icon;
      return { value: method, label: paymentLabel(method), icon: Icon ? <Icon size={15} /> : undefined };
    });
  // The categories as the picker lists them: income kinds, exchanges, then each expense category.
  const categoryFilterGroups = [
    { key: 'income', label: t('incomeCategories') },
    { key: 'expense', label: t('expenseCategories') },
  ];
  // A chosen category outside the list (an old one, from a spending-chart slice) joins it while chosen,
  // so the picker shows it and ticking another option keeps it.
  const pickerExpenseCategories: string[] = [
    ...EXPENSE_CATEGORIES,
    ...categoryFilters.flatMap((filter) => {
      const category = filter.startsWith('expense:') ? filter.slice('expense:'.length) : null;
      return category !== null && !isKnownExpenseCategory(category) ? [category] : [];
    }),
  ];
  const categoryFilterOptions: FilterMenuOption[] = [
    { value: 'income', label: t('dailyClubIncome'), group: 'income' },
    { value: 'debt_payment', label: t('debtPayment'), group: 'income' },
    { value: 'exchange', label: t('exchanges') },
    ...pickerExpenseCategories.map((category) => ({ value: `expense:${category}`, label: expenseCategoryLabel(category), group: 'expense' })),
  ];
  /** A chosen category's name on its removable chip; a whole group is named as one. */
  function categoryFilterLabel(filter: MoneyReportCategoryFilter): string {
    if (filter === 'money_in') return t('allIncome');
    if (filter === 'expense') return t('allExpenses');
    return categoryFilterOptions.find((option) => option.value === filter)?.label ?? filter;
  }
  const filterSummary = (label: string, count: number) => t('filterSummary', { label, count });
  const anyCloseoutFilter = searchQuery !== '' || categoryFilters.length > 0 || methodFilters.length > 0 || sourceFilter !== null;
  /** Shows every entry again: no search, category, payment method or money source. */
  function clearCloseoutFilters() {
    setSearch('');
    setCategoryFilters([]);
    setMethodFilters([]);
    setSourceFilter(null);
  }
  // Days in the chosen state, each with its entries that match the search and method; a day with none is left out while narrowing.
  const closeoutDays = filteredReport.days
    .filter((day) => collectionFilter === 'all' || collectionsByDate.has(day.date) === (collectionFilter === 'collected'))
    .map((day) => ({
      day,
      rows: day.activities.filter((activity) => matchesSearch(activity) && matchesMethod(activity)).map((activity, index): CloseoutRow => ({
        key: activity.id ? `${activity.source}:${activity.id}` : `${day.date}-${activity.source}-${index}`,
        date: day.date,
        activity,
        shown: activityForPaymentMethods(activity, methodFilters),
      })),
    }))
    .filter(({ rows }) => rows.length > 0);
  const closeoutRows = closeoutDays.flatMap(({ rows }) => rows);

  /** The method cell of an exported row: an exchange's "from → to", a split entry's methods as on screen, else method · source. */
  function exportMethodLabel(row: CloseoutRow): string {
    const { exchange } = row.activity;
    if (exchange) return `${exchangeMethodLabel(exchange.from)} → ${exchangeMethodLabel(exchange.to)}`;
    const { paymentBreakdown } = row.shown;
    if (paymentBreakdown) {
      return (Object.keys(paymentBreakdown) as Array<keyof typeof paymentBreakdown>)
        .filter((method) => paymentBreakdown[method] !== 0)
        .map((method) => paymentLabel(method))
        .join(', ');
    }
    return [paymentLabel(row.shown.paymentMethod), moneySourceLabel(row.activity)].filter(Boolean).join(' · ');
  }

  /**
   * The entries of the closeout as filtered on screen, one row each. An
   * exchange's amount is its UZS side (what went into dollars, what came out
   * of them, or the UZS moved between methods), since the column is in UZS.
   */
  function exportCloseout(): ExportFile {
    const typeTone = { income: 'success', debt_payment: 'warning', expense: 'danger', exchange: 'muted' } as const;
    const rows = closeoutRows.map((row) => {
      const { exchange } = row.activity;
      return [
        row.date,
        { value: activityTypeLabel(row.activity), tone: typeTone[row.activity.kind] },
        categoryLabel(row.activity),
        exchange ? (exchange.to === 'usd' ? exchange.fromAmount : exchange.toAmount) : row.shown.amount,
        exportMethodLabel(row),
        row.activity.comment ?? '',
        row.activity.createdByName ?? '',
      ];
    });
    return {
      fileName: sheetFileName('reports', range.from, range.to),
      sheets: [{
        name: t('dailyCloseout'),
        period: range.from === range.to ? formatDateOnly(range.from, locale) : `${formatDateOnly(range.from, locale)} – ${formatDateOnly(range.to, locale)}`,
        columns: [
          { header: t('date'), type: 'date' },
          { header: t('type') },
          { header: t('category') },
          { header: `${t('amount')} (${tc('currency')})`, type: 'money' },
          { header: tc('paymentMethod') },
          { header: t('descriptionLabel'), type: 'longText' },
          { header: tc('recordedBy') },
        ],
        rows,
      }],
    };
  }

  // Owners delete entries and undo ticks; collectors tick dates.
  const showActions = isOwner || canCollect;

  const dayFigureLabels: Record<DayFigure, string> = {
    income: t('income'),
    expenses: t('expenses'),
    barExpenses: `${t('bar')} · ${t('expenses')}`,
    cash: t('cash'),
    terminal: t('terminal'),
    card: t('card'),
    playstation: t('playstation'),
  };

  /** The whole report's days by date: the bar figures of a day header (REP-R86, R87, R89). */
  const reportDayByDate = new Map(report.days.map((day) => [day.date, day]));

  /** A day header figure that opens its entries; the header row itself stays inert. */
  function dayFigureButton(date: string, figure: DayFigure, children: ReactNode) {
    return (
      <Button
        key={figure}
        variant="ghost"
        size="sm"
        className="min-h-7 gap-1.5 px-2 text-xs font-medium text-gray-600"
        title={t('showDayFigure', { figure: dayFigureLabels[figure] })}
        onClick={(event) => {
          event.stopPropagation();
          setDayBreakdown({ date, figure });
        }}
      >
        {children}
      </Button>
    );
  }

  /** One line per day over its entries: date, day total, the figures that open their entries, and the collection tick. */
  function dayHeader(day: MoneyReport['days'][number], entryCount: number) {
    const closed = collectionsByDate.has(day.date);
    // One method chosen: the day's figures are that method's money only, and the per-method chips step aside.
    const methodFigures = methodDayFigures?.get(day.date);
    // The bar's own figures come from the whole report, never a narrowed one (a category or
    // source filter drops bar rows); they step aside while a method, a category or Game Club only is chosen.
    const bar = !methodFigures && categoryFilters.length === 0 && sourceFilter !== 'game_club'
      ? reportDayByDate.get(day.date)
      : undefined;
    const figures = methodFigures ?? day;
    const left = methodFigures
      ? { cash: 0, terminal: 0, card: 0, playstation: 0 }
      : { cash: day.cash, terminal: day.terminal, card: day.card, playstation: day.playstation };
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex items-center gap-2 whitespace-nowrap">
          <span className={closed ? 'text-danger-700' : 'text-gray-900'}>{formatDateOnly(day.date, locale)}</span>
          <Badge variant="outline" size="sm">{entryCount}</Badge>
          {closed && <Badge variant="danger" size="sm" icon={<Lock size={11} aria-hidden="true" />}>{t('dayClosed')}</Badge>}
        </span>
        <span className={cn('whitespace-nowrap tabular-nums', amountToneClassName(figures.total))}>
          <Money amount={figures.total} showPlus currency={null} />
        </span>
        {/* Income minus the till-paid game-club expenses is the day total: one
            paid out of collected money is listed but never lowers the total or
            a method (owner's rule); bar-paid expenses come out of bar cash, so they are listed separately.
            Each figure opens its entries, where some can be left out. */}
        <span className="flex flex-1 flex-wrap items-center gap-x-0.5 font-normal">
          {dayFigureButton(day.date, 'income', <>{t('income')} <Money amount={figures.income} currency={null} className="text-gray-900" /></>)}
          {dayFigureButton(day.date, 'expenses', <>{t('expenses')} <Money amount={figures.gameClubExpenses} currency={null} className="text-gray-900" /></>)}
          {/* The bar's sales that day (its saved stock count), bar money kept apart from the day total; opens the bar's money details for the day. */}
          {bar && bar.barSales > 0 && (
            <ButtonLink
              variant="ghost"
              size="sm"
              className="min-h-7 gap-1.5 px-2 text-xs font-medium text-gray-600"
              href={moneyDetailsHref('bar', { from: day.date, to: day.date })}
              onClick={(event) => event.stopPropagation()}
            >
              {t('barSales')} <Money amount={bar.barSales} currency={null} className="text-gray-900" />
            </ButtonLink>
          )}
          {/* Stock bought for the bar that day at cost: it comes out of bar money, never the day total. */}
          {bar && bar.barPurchases > 0 && (
            <ButtonLink
              variant="ghost"
              size="sm"
              className="min-h-7 gap-1.5 px-2 text-xs font-medium text-gray-600"
              href={moneyDetailsHref('bar', { from: day.date, to: day.date })}
              onClick={(event) => event.stopPropagation()}
            >
              {t('barPurchases')} <Money amount={bar.barPurchases} currency={null} className="text-gray-900" />
            </ButtonLink>
          )}
          {figures.barExpenses > 0 && dayFigureButton(day.date, 'barExpenses', <>{t('bar')} · {t('expenses')} <Money amount={figures.barExpenses} currency={null} className="text-gray-900" /></>)}
          {/* What the bar kept that day: its sales less the stock bought and its expenses; bar money, never the day total. */}
          {bar && (bar.barSales > 0 || bar.barPurchases > 0 || bar.barExpenses > 0) && (
            <ButtonLink
              variant="ghost"
              size="sm"
              className="min-h-7 gap-1.5 px-2 text-xs font-medium text-gray-600"
              href={moneyDetailsHref('bar', { from: day.date, to: day.date })}
              onClick={(event) => event.stopPropagation()}
            >
              {t('barLeft')} <Money amount={bar.barLeft} currency={null} className={amountToneClassName(bar.barLeft)} />
            </ButtonLink>
          )}
          {paymentCards.filter((card) => left[card.method] !== 0).map(({ method, icon: Icon, label }) => (
            dayFigureButton(day.date, method, (
              <>
                <Icon size={13} className="shrink-0 text-gray-500" aria-hidden="true" />
                <span className="sr-only">{t('left')} · </span>{label}
                <Money amount={left[method]} currency={null} className={amountToneClassName(left[method])} />
              </>
            ))
          ))}
        </span>
        {showActions && <span className="ml-auto shrink-0">{collectionCell(day.date)}</span>}
      </div>
    );
  }

  const closeoutColumns: DataTableColumn<CloseoutRow>[] = [
    {
      key: 'date',
      header: t('dateAndTime'),
      className: 'w-52 whitespace-nowrap',
      render: (row) => (
        <span className="flex items-center gap-2.5">
          <CategoryIcon
            size="sm"
            category={row.activity.category}
            kind={row.activity.kind === 'debt_payment' ? 'debtPayment' : row.activity.kind}
            tone={row.activity.kind === 'expense' && row.activity.paymentSource === 'bar' ? 'bar' : undefined}
          />
          <span className="block min-w-0 leading-tight">
            <span className="block text-gray-700">{formatTime(row.activity.createdAt, locale)}</span>
            <span className="block max-w-36 truncate text-xs text-gray-500" title={row.activity.createdByName || t('unknownCreator')}>
              {row.activity.createdByName || t('unknownCreator')}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'type',
      header: t('type'),
      className: 'w-28',
      render: (row) => <Badge size="sm" variant={activityKindVariant(row.activity.kind)}>{activityTypeLabel(row.activity)}</Badge>,
    },
    {
      key: 'category',
      header: t('category'),
      className: 'w-44',
      render: (row) => {
        const entryId = canCollectEntry ? row.activity.id : null;
        const reserved = (entryId && entryReserveDone[entryId]) || NO_METHODS;
        const reserveStatus = entryId ? entryReserveStatus(row.activity, reserved) : 'none';
        const collectStatus = entryId ? entryCollectStatus(row.activity, entryCollectDone[entryId], reserved, entryDays.get(row.date) ?? null) : 'none';
        return (
          <span className="flex flex-wrap items-center gap-1">
            <Badge size="sm" variant="neutral">{categoryLabel(row.activity)}</Badge>
            {collectStatus !== 'none' && (
              <Badge size="sm" variant="success" icon={<Check size={11} aria-hidden="true" />}>
                {t(collectStatus === 'all' ? 'entryCollect.listAll' : 'entryCollect.listPartial')}
              </Badge>
            )}
            {reserveStatus !== 'none' && (
              <Badge size="sm" variant="success" icon={<PiggyBank size={11} aria-hidden="true" />}>
                {t(reserveStatus === 'all' ? 'entryReserve.listAll' : 'entryReserve.listPartial')}
              </Badge>
            )}
          </span>
        );
      },
    },
    {
      key: 'amount',
      header: t('amount'),
      align: 'right',
      className: 'w-40 whitespace-nowrap',
      render: (row) => (row.activity.exchange ? (
        <span className="font-semibold text-gray-700">
          {exchangeAmountLabel(row.activity.exchange.from, row.activity.exchange.fromAmount)}
          {' → '}
          {exchangeAmountLabel(row.activity.exchange.to, row.activity.exchange.toAmount)}
        </span>
      ) : row.activity.dollars ? (
        // Paid from the reserve's dollars: the dollars spent lead, their sum value below.
        <span className="block leading-tight">
          <span className={cn('block font-semibold', amountToneClassName(row.activity.amount))}>
            {formatDollars(-row.activity.dollars.amount)}
          </span>
          <span className="block text-xs text-gray-500">
            {formatCurrency(Math.abs(row.activity.amount))} {tc('currency')}
          </span>
        </span>
      ) : (
        <span className={cn('font-semibold', amountToneClassName(row.shown.amount))}>
          <Money amount={row.shown.amount} showPlus currency={null} />
        </span>
      )),
    },
    {
      key: 'payment',
      header: <span className="whitespace-nowrap">{t('paymentMethod')}</span>,
      className: 'w-48',
      render: (row) => {
        if (row.activity.exchange) return null;
        const { paymentBreakdown, paymentMethod } = row.shown;
        if (paymentBreakdown) {
          const used = (Object.keys(paymentBreakdown) as Array<keyof typeof paymentBreakdown>)
            .filter((method) => paymentBreakdown[method] !== 0);
          return used.length ? <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs">{used.map(paymentMethodChip)}</span> : null;
        }
        // An expense also names the money that paid it (REP-R83), under its method.
        const sourceLabel = moneySourceLabel(row.activity);
        if (!paymentMethod && !sourceLabel) return <span className="text-gray-500">—</span>;
        return (
          <span className="block text-xs leading-tight">
            {paymentMethod && paymentMethodChip(paymentMethod)}
            {sourceLabel && <span className="mt-0.5 block text-gray-500">{sourceLabel}</span>}
          </span>
        );
      },
    },
    {
      key: 'description',
      header: t('descriptionLabel'),
      className: 'min-w-48',
      mobile: 'full',
      render: (row) => (
        <span className="line-clamp-2 max-w-md break-words text-gray-600" title={row.activity.comment || undefined}>
          {row.activity.comment || <span className="text-gray-400">—</span>}
        </span>
      ),
    },
    ...(showActions ? [{
      key: 'actions',
      header: <span className="sr-only">{t('actions')}</span>,
      align: 'right' as const,
      className: 'w-14',
      render: (row: CloseoutRow) => {
        if (collectionsByDate.has(row.date)) {
          return (
            <span className="inline-flex h-8 w-8 items-center justify-center text-danger-400" title={t('dayClosedHint')}>
              <Lock size={14} aria-label={t('dayClosedHint')} />
            </span>
          );
        }
        if (!isOwner) return null;
        const deleteKey = row.activity.id ? `${row.activity.source}:${row.activity.id}` : null;
        const canDelete = row.activity.source !== 'debt_payment' && row.activity.category !== 'shortage' && Boolean(row.activity.id);
        if (!canDelete) return null;
        return (
          <IconButton
            variant="danger"
            size="sm"
            label={`${tc('delete')}: ${categoryLabel(row.activity)} · ${row.activity.exchange
              ? exchangeAmountLabel(row.activity.exchange.from, row.activity.exchange.fromAmount)
              : `${formatCurrency(Math.abs(row.activity.amount))} ${tc('currency')}`}`}
            icon={<Trash2 size={15} aria-hidden="true" />}
            loading={deletingKey === deleteKey}
            disabled={deletingKey !== null && deletingKey !== deleteKey}
            onClick={(event) => {
              event.stopPropagation();
              void handleDeleteActivity(row.activity, row.date);
            }}
          />
        );
      },
    }] : []),
  ];

  // The methods "Where the money is" lists: the shown methods (`shownPaymentCards`), and any turned-off
  // method that still has money there on that day, so the lines add up to the tiles' Game Club figures.
  const whereaboutsMethods = paymentCards.filter((card) => shownPaymentCards.includes(card)
    || moneyWhereabouts.kassaByMethod[card.method] !== 0 || moneyWhereabouts.collectedByMethod[card.method] !== 0);
  // Where the period's money is, under the period totals.
  const whereabouts = (
    <MoneyWhereabouts
      loading={loading}
      title={t('collectMoney.whereTitle')}
      description={t(balanceDay === businessToday ? 'collectMoney.whereTodayHint' : 'collectMoney.whereOnHint', {
        date: formatDateOnly(balanceDay, locale),
      })}
      kassa={moneyWhereabouts.kassa}
      collected={moneyWhereabouts.collected}
      methods={whereaboutsMethods}
      kassaByMethod={moneyWhereabouts.kassaByMethod}
      collectedByMethod={moneyWhereabouts.collectedByMethod}
      reserve={reportRows.reserveSums}
      reserveExpected={isOwner}
      kassaLabel={t('collectMoney.inKassaCard')}
      kassaHelper={t('collectMoney.inKassaCardHelper')}
      gameClubLabel={t('collectMoney.inKassaGameClub')}
      barLabel={t('collectMoney.inKassaBar')}
      collectedLabel={t('collectMoney.collectedCard')}
      collectedHelper={t('collectMoney.collectedCardHelper')}
      reserveLabel={t('collectMoney.reserveCard')}
      reserveHelper={t('collectMoney.reserveCardHelper')}
      // Collected money has its own page, opened on the same period.
      collectedHref={collectedHref(range)}
      onKassaClick={showPendingDays}
      kassaSelected={view === 'closeout' && collectionFilter === 'pending'}
      // A method line, under "With the admin" or "Collected", opens the method's breakdown over the period.
      onSelectMethod={setMethodDays}
      usd={usdHeld}
      usdChange={report.usd}
      usdLabel={t('usd')}
      usdChangeLabel={t('usdPeriodChange')}
      usdNote={t('usdHeldNote')}
      // Every entry that moved dollars: exchanges and dollar-paid expenses alike.
      onSelectUsd={() => showCloseout([], null, ['usd'])}
      reserveDepositLabel={tor('depositForm.button')}
      onReserveDeposit={isOwner ? () => setReserveDeposit({}) : undefined}
    />
  );

  return (
    <div className="space-y-5">
      <ReportsHeader
        title={t('title')}
        tabs={hasReportsAccess ? <ReportsTabs value={view} range={range} onSelectView={setView} /> : undefined}
        actions={(
          // Without Reports access the expense form is inline, below.
          <ReportsActionButtons
            onCollect={hasReportsAccess && (canCollect || isOwner) ? () => setCollectDialogOpen(true) : undefined}
            onExpense={hasReportsAccess && canRegisterExpenses ? () => setExpenseDialogOpen(true) : undefined}
            onExchange={canRegisterExpenses ? () => setExchangeDialogOpen(true) : undefined}
          />
        )}
        period={hasReportsAccess ? (
          <DateRangePicker
            from={range.from}
            to={range.to}
            fromLabel={t('from')}
            toLabel={t('to')}
            className={reportsPeriodClassName}
            onChange={setRange}
          />
        ) : undefined}
      />

      {!hasReportsAccess && canRegisterExpenses && (
        <Card as="section">
          <SectionHeading title={t('registerExpense')} className="mb-4" />
          <ExpenseRegistrationForm onSaved={() => showToast(t('expenseRegistered'))} />
        </Card>
      )}
      {!hasReportsAccess && !canRegisterExpenses && <InlineAlert variant="info">{tc('accessDeniedDescription')}</InlineAlert>}
      {hasReportsAccess && loadFailed && view !== 'writeOffs' && (
        <LoadErrorAlert retrying={loading} onRetry={() => void reloadReport()}>
          {t('loadError')}
        </LoadErrorAlert>
      )}
      {/* While the entry sheet is open it shows the error itself. */}
      {actionError && !selectedEntry && <InlineAlert variant="danger">{actionError}</InlineAlert>}
      {reopenFailure && !selectedEntry && (
        <InlineAlert
          variant="danger"
          action={(
            <ButtonLink variant="outline" size="sm" href={collectedHref({ from: reopenFailure.date, to: reopenFailure.date })}>
              {t('collectionReopenOpenCollected')}
            </ButtonLink>
          )}
        >
          {reopenFailure.parts
            ? t('collectionReopenFailed', { date: formatDateOnly(reopenFailure.date, locale), parts: reopenFailure.parts })
            : t('collectionReopenUnchecked', { date: formatDateOnly(reopenFailure.date, locale) })}
        </InlineAlert>
      )}
      {closeCollectFailedDate && !selectedEntry && (
        <InlineAlert
          variant="danger"
          action={hasReportsAccess && (canCollect || isOwner) ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCollectDialogDate(closeCollectFailedDate);
                setCollectDialogOpen(true);
              }}
            >
              {t('collectMoney.button')}
            </Button>
          ) : undefined}
        >
          {t('collectionCloseCollectFailed', { date: formatDateOnly(closeCollectFailedDate, locale) })}
        </InlineAlert>
      )}
      {hasReportsAccess && view === 'closeout' && sourceFilter && (
        <InlineAlert
          variant="info"
          action={<Button variant="outline" size="sm" onClick={() => setSourceFilter(null)}>{t('showAllSources')}</Button>}
        >
          {t(sourceFilter === 'bar' ? 'sourceFilterBar' : 'sourceFilterGameClub')}
        </InlineAlert>
      )}

      {/* After a failed load the figures are unknown, not zero: show only the error. */}
      {hasReportsAccess && isOwner && view === 'writeOffs' && (
        <WriteOffsTab clubId={selectedClubId} from={range.from} to={range.to} today={businessToday} />
      )}
      {hasReportsAccess && !loadFailed && view === 'closeout' && (
        <>
          <section className={moneyTilesGridClassName(5)}>
            <SummaryCard loading={loading} onClick={() => showCloseout(['money_in'], null)} label={t('totalCollected')} value={report.totalCollected} icon={WalletCards} tone="success" />
            {/* Every Game Club expense, as on the Dashboard, so its list adds up to it; the reserve's part took no Game Club money. */}
            <SummaryCard
              loading={loading}
              onClick={() => showCloseout(['expense'], 'game_club')}
              label={t('gameClubExpenses')}
              value={report.gameClubAllExpenses}
              icon={ReceiptText}
              tone="danger"
              helper={report.gameClubReservePaidExpenses > 0 ? <>{t('reservePaidExpenses')}: <Money amount={report.gameClubReservePaidExpenses} /></> : undefined}
            />
            <SummaryCard
              loading={loading}
              href={moneyDetailsHref('game_club', range)}
              label={t('gameClubLeft')}
              value={report.gameClubLeft}
              icon={CircleDollarSign}
              tone={toneForAmount(report.gameClubLeft, 'default')}
            />
            {/* The bar's sales in the period (its saved stock counts), and the stock bought for it under them; bar money never added to the Game Club figures. */}
            <SummaryCard
              loading={loading}
              href={moneyDetailsHref('bar', range)}
              label={t('barSales')}
              value={report.barSales}
              icon={SIDE_ICONS.bar}
              tone="success"
              helper={report.barPurchases > 0 ? <>{t('barPurchases')}: <Money amount={report.barPurchases} /></> : undefined}
            />
            {/* The bar till now (the Collect form's figure, never below zero), the period's own bar money left under it; the period's figure alone when the till is unknown.
                Known, it opens what the till is made of (REP-R88); unknown, the period's bar money details. */}
            <SummaryCard
              loading={loading}
              href={barTillNow !== null ? undefined : moneyDetailsHref('bar', range)}
              onClick={barTillNow !== null ? () => setBarTillOpen(true) : undefined}
              label={t('barCashLeft')}
              value={barTillNow ?? report.barLeft}
              icon={Banknote}
              tone={barTillNow !== null ? 'default' : toneForAmount(report.barLeft, 'default')}
              helper={barTillNow !== null ? <>{barPeriodLabel}: <Money amount={report.barLeft} /></> : undefined}
            />
          </section>

          {whereabouts}

          {(loading || dailyFlow.length > 1 || spendingSlices.length > 0 || barSpendingSlices.length > 0) && (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
              {(loading || dailyFlow.length > 1) && (
                <ChartCard title={t('dailyChartTitle')} description={t('dailyChartDesc')}>
                  <div className="mt-4">
                    {loading ? <InOutChartSkeleton /> : (
                      <DailyInOutChart
                        data={dailyFlow}
                        incomeLabel={t('dailyChartIncome')}
                        expensesLabel={t('dailyChartExpenses')}
                        legendLabel={t('dailyChartTitle')}
                        currency={tc('currency')}
                        locale={locale}
                      />
                    )}
                  </div>
                </ChartCard>
              )}
              {(loading || spendingSlices.length > 0 || barSpendingSlices.length > 0) && (
                <ChartCard
                  title={tg(shownSpendingSide === 'bar' ? 'reports.barSpendingTitle' : 'reports.spendingTitle')}
                  description={tg(shownSpendingSide === 'bar' ? 'reports.barSpendingDescription' : 'reports.spendingDescription')}
                  action={!loading && barSpendingSlices.length > 0 ? (
                    <SegmentedControl
                      variant="soft"
                      size="sm"
                      label={tg('reports.spendingSide')}
                      value={shownSpendingSide}
                      onChange={setSpendingSide}
                      options={[
                        { value: 'game_club', label: tg('reports.sideGameClub') },
                        { value: 'bar', label: t('bar') },
                      ]}
                    />
                  ) : undefined}
                >
                  <div className="mt-4">
                    {loading ? <DonutSkeleton rows={3} chevron /> : shownSpendingSlices.length === 0 ? (
                      <ChartEmpty title={tg('reports.spendingEmpty')} />
                    ) : (
                      <DonutBreakdown
                        size="sm"
                        slices={shownSpendingSlices}
                        total={shownSpendingSlices.reduce((sum, slice) => sum + slice.value, 0)}
                        totalLabel={shownSpendingSide === 'bar' ? tg('reports.barSpent') : t('gameClubExpenses')}
                        currency={tc('currency')}
                        locale={locale}
                      />
                    )}
                  </div>
                </ChartCard>
              )}
            </div>
          )}

          <Card as="section" padding="none" className="scroll-mt-20 overflow-hidden" id="report-closeout">
            <CardHeader>
              <SectionHeading
                title={t('dailyCloseout')}
                description={t('dailyCloseoutDescription')}
                action={(
                  <ExportButton size="sm" build={exportCloseout} disabled={loading || closeoutRows.length === 0} />
                )}
              />
              <div className="mt-3 flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
                <SearchInput
                  controlSize="sm"
                  value={search}
                  onChange={setSearch}
                  placeholder={t('searchEntries')}
                  className="lg:min-w-48 lg:max-w-72 lg:flex-1"
                />
                <div className="grid grid-cols-2 gap-2 lg:flex">
                  <FilterMenu
                    controlSize="sm"
                    label={t('filterByCategory')}
                    allLabel={t('allCategories')}
                    options={categoryFilterOptions}
                    groups={categoryFilterGroups}
                    value={expandCategoryFilters(categoryFilters, pickerExpenseCategories)}
                    onChange={(next) => setCategoryFilters(collapseCategoryFilters(next as MoneyReportCategoryFilter[], pickerExpenseCategories))}
                    summary={filterSummary}
                    className="min-w-0 lg:w-52"
                  />
                  <FilterMenu
                    controlSize="sm"
                    align="end"
                    label={t('filterByPaymentMethod')}
                    allLabel={t('allPaymentMethods')}
                    options={methodFilterOptions}
                    value={methodFilters}
                    onChange={(next) => setMethodFilters(next as ReportPaymentMethod[])}
                    summary={filterSummary}
                    className="min-w-0 lg:w-48"
                  />
                </div>
                <SegmentedControl
                  variant="chips"
                  size="sm"
                  label={t('collectionFilter')}
                  value={collectionFilter}
                  onChange={setCollectionFilter}
                  // Kept whole: with no room beside the menus the three chips drop to a row of their own, never a column.
                  className="lg:ml-auto lg:shrink-0"
                  options={[
                    { value: 'all', label: t('collectionFilterAll', { count: filteredReport.days.length }) },
                    { value: 'pending', label: t('collectionFilterPending', { count: filteredReport.days.length - collectedDayCount }) },
                    { value: 'collected', label: t('collectionFilterCollected', { count: collectedDayCount }) },
                  ]}
                />
              </div>
              {anyCloseoutFilter && (
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {[
                    ...categoryFilters.map((filter) => ({
                      key: filter,
                      label: categoryFilterLabel(filter),
                      remove: () => setCategoryFilters(categoryFilters.filter((entry) => entry !== filter)),
                    })),
                    ...methodFilters.map((method) => ({
                      key: method,
                      label: paymentLabel(method),
                      remove: () => setMethodFilters(methodFilters.filter((entry) => entry !== method)),
                    })),
                  ].map((chip) => (
                    <Button
                      key={chip.key}
                      variant="outline"
                      size="sm"
                      className="rounded-full"
                      iconRight={<X size={14} aria-hidden="true" />}
                      aria-label={t('removeFilter', { label: chip.label })}
                      onClick={chip.remove}
                    >
                      {chip.label}
                    </Button>
                  ))}
                  <Button variant="ghost" size="sm" onClick={clearCloseoutFilters}>{t('clearFilters')}</Button>
                </div>
              )}
            </CardHeader>
            {loading ? (
              <TableSkeleton bare rows={8} columns={showActions ? 7 : 6} />
            ) : (
              <DataTable
                mobileCards
                bare
                dense
                label={t('dailyCloseout')}
                minWidth={showActions ? 980 : 920}
                columns={closeoutColumns}
                data={closeoutRows}
                groups={closeoutDays.map(({ day, rows }) => ({
                  key: day.date,
                  header: dayHeader(day, rows.length),
                  rows,
                  className: collectionsByDate.has(day.date) ? CLOSED_DAY_HEADER : undefined,
                }))}
                keyExtractor={(row) => row.key}
                emptyState={anyCloseoutFilter ? (
                  <EmptyState
                    compact
                    title={t('noFilterMatches')}
                    action={<Button variant="outline" size="sm" onClick={clearCloseoutFilters}>{t('clearFilters')}</Button>}
                  />
                ) : <EmptyState compact title={t('noData')} />}
                rowClassName={(row) => (collectionsByDate.has(row.date)
                  // A collected day is closed: its header and entries read as one red block.
                  ? cn(CLOSED_DAY_ROW, 'bg-danger-50 hover:bg-danger-100/50')
                  : undefined)}
                onRowClick={(row) => setSelectedEntry({ activity: row.activity, date: row.date })}
              />
            )}
          </Card>
        </>
      )}

      <DayBreakdownModal
        day={dayBreakdown
          ? filteredReport.days.find((day) => day.date === dayBreakdown.date) ?? report.days.find((day) => day.date === dayBreakdown.date) ?? null
          : null}
        figure={dayBreakdown?.figure ?? 'income'}
        rows={reportRows}
        figureLabels={dayFigureLabels}
        activityTypeLabel={activityTypeLabel}
        categoryLabel={categoryLabel}
        onClose={() => setDayBreakdown(null)}
      />

      <BarTillBreakdownModal
        open={barTillOpen && barTillNow !== null}
        clubId={selectedClubId}
        today={businessToday}
        till={barTillNow ?? 0}
        periodLabel={barPeriodLabel}
        periodLeft={report.barLeft}
        periodHref={moneyDetailsHref('bar', range)}
        onClose={() => setBarTillOpen(false)}
      />

      <MethodDaysModal
        method={dayBreakdown ? null : methodDays}
        label={paymentCards.find((card) => card.method === methodDays)?.label ?? ''}
        days={report.days}
        data={methodDays ? paymentCardData[methodDays] : null}
        openingLabel={t('openingBalance')}
        taken={methodDays ? collectedHeldByMethod[methodDays] : 0}
        ownerTaken={methodDays ? collectedByMethod[methodDays] - collectedHeldByMethod[methodDays] : 0}
        paidFromCollected={methodDays ? collectedPaidByMethod[methodDays] : 0}
        paidFromCollectedLabel={t('collectMoney.paidFromCollected')}
        onSelectDay={(date) => methodDays && setDayBreakdown({ date, figure: methodDays })}
        onClose={() => setMethodDays(null)}
      />

      {hasReportsAccess && (canCollect || isOwner) && (
        <CollectMoneyModal
          open={collectDialogOpen}
          initialDate={collectDialogDate}
          onClose={() => {
            setCollectDialogOpen(false);
            setCollectDialogDate(null);
          }}
          onSaved={async () => {
            setCollectDialogOpen(false);
            setCollectDialogDate(null);
            setCloseCollectFailedDate(null);
            showToast(t('collectMoney.saved'));
            await reloadReport({ silent: true });
          }}
        />
      )}

      {hasReportsAccess && isOwner && (
        <ReserveDepositModal
          open={reserveDeposit !== null}
          initialDate={reserveDeposit?.date}
          initialAmounts={reserveDeposit?.amounts}
          onClose={() => setReserveDeposit(null)}
          onSaved={async () => {
            setReserveDeposit(null);
            showToast(tor('depositedToast'));
            await reloadReport({ silent: true });
          }}
          // Some methods stored and another refused: the form stays open, the figures catch up.
          onChanged={() => void reloadReport({ silent: true })}
        />
      )}

      {hasReportsAccess && canRegisterExpenses && (
        <ExpenseModal
          open={expenseDialogOpen}
          onClose={() => setExpenseDialogOpen(false)}
          onSaved={async () => {
            setExpenseDialogOpen(false);
            showToast(t('expenseRegistered'));
            await reloadReport({ silent: true });
          }}
        />
      )}

      {canRegisterExpenses && (
        <ExchangeModal
          open={exchangeDialogOpen}
          onClose={() => setExchangeDialogOpen(false)}
          onSaved={async () => {
            setExchangeDialogOpen(false);
            showToast(t('exchangeSaved'));
            await reloadReport({ silent: true });
          }}
        />
      )}

      <EntryDetailsSheet
        entry={selectedEntry}
        onClose={() => setSelectedEntry(null)}
        error={actionError}
        closedBy={selectedEntry && collectionsByDate.has(selectedEntry.date)
          ? collectionsByDate.get(selectedEntry.date)?.collector_name || t('unknownCreator')
          : null}
        canCorrectExpense={Boolean(selectedEntry && canCorrectExpense(selectedEntry.activity, selectedEntry.date))}
        canCorrectPaymentMethod={Boolean(selectedEntry && canCorrectPaymentMethod(selectedEntry.activity, selectedEntry.date))}
        saving={methodSaving}
        businessToday={businessToday}
        categoryOptions={selectedEntry ? categoryOptions(selectedEntry.activity) : []}
        paymentMethodOptions={selectedEntry ? paymentMethodOptions(selectedEntry.activity) : []}
        activityTypeLabel={activityTypeLabel}
        categoryLabel={categoryLabel}
        expenseCategoryLabel={expenseCategoryLabel}
        paymentLabel={paymentLabel}
        exchangeAmountLabel={exchangeAmountLabel}
        onCorrect={(change) => selectedEntry && void handleUpdateExpense(selectedEntry.activity, change)}
        canCollect={canCollectEntry}
        collectedMethods={(selectedEntry?.activity.id && entryCollectDone[selectedEntry.activity.id]) || NO_METHODS}
        collectedAmounts={(selectedEntry?.activity.id && entryCollectedSums[selectedEntry.activity.id]) || NO_SUMS}
        till={entryTillLoading ? null : entryTill?.till ?? null}
        tillLoading={entryTillLoading}
        day={selectedEntry ? entryDays.get(selectedEntry.date) ?? null : null}
        reservedMethods={(selectedEntry?.activity.id && entryReserveDone[selectedEntry.activity.id]) || NO_METHODS}
        collectedThatDay={selectedEntry ? collectedOn(reportRows.collectedMoves, selectedEntry.date) : 0}
        collecting={entryCollecting}
        onCollect={(amounts, which) => void handleEntryCollect(amounts, which)}
        salaryHref={salaryLink && salaryLink.expenseId === selectedEntry?.activity.id ? salaryLink.href : null}
        moneySource={selectedEntry ? activityMoneySource(selectedEntry.activity) : null}
      />

      <ConfirmDialog
        open={Boolean(salaryDeletion) && isOwner}
        tone="danger"
        title={tSalary('deleteTitle')}
        description={salaryDeletion && (
          <>
            <p className="mb-2 font-semibold text-gray-900">
              {salaryDeletion.activity.comment || categoryLabel(salaryDeletion.activity)} · {formatCurrency(Math.abs(salaryDeletion.activity.amount))} {tc('currency')} · {formatDateOnly(salaryDeletion.date, locale)}
            </p>
            <p>{tSalary('deleteEntryHelp')}</p>
            <Field label={tSalary('deleteReason')} htmlFor="report-salary-delete-reason" required className="mt-3">
              <Textarea
                id="report-salary-delete-reason"
                required
                autoFocus
                maxLength={500}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                placeholder={tSalary('deleteReasonPlaceholder')}
                value={salaryDeleteReason}
                onChange={(e) => setSalaryDeleteReason(e.target.value)}
              />
            </Field>
          </>
        )}
        confirmLabel={tc('delete')}
        confirmDisabled={!salaryDeleteReason.trim()}
        loading={salaryDeleting}
        error={salaryDeleteError || undefined}
        onConfirm={() => void handleDeleteSalaryPayment()}
        onCancel={() => { if (!salaryDeleting) setSalaryDeletion(null); }}
      />

      {toastElement}
      {confirmDialog}
    </div>
  );
}
