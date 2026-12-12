'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, CalendarArrowUp, Layers, PiggyBank, TrendingUp, Undo2, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useClub } from '@/components/layout/DashboardShell';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  CurrencyInput,
  DataTable,
  Field,
  FormSkeleton,
  IconChip,
  InlineAlert,
  LoadErrorAlert,
  Modal,
  MonthPicker,
  Skeleton,
  DatePicker,
  NoteField,
  PageHeader,
  SectionHeading,
  SegmentedControl,
  TableSkeleton,
  metricToneClassName,
  toneClasses,
  toneForAmount,
  useConfirm,
  useEntryNoteGuard,
  useToast,
  type DataTableColumn,
} from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { canAccessPath } from '@/lib/permissions';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { EMPTY_OWNER_MONEY, fetchOwnerMoney, type OwnerMoneyData } from '@/lib/supabase/ownerMoney';
import {
  availableForPaymentMethod,
  carryoversForMonth,
  gameClubWithdrawalsByMethod,
} from '@/lib/calculations/ownerProfitSnapshot';
import { isNoteRequiredError } from '@/lib/entryNote';
import { clampWithdrawalInput, wholeSumLimit } from '@/lib/withdrawalInput';
import { isMissingDatabaseFunction } from '@/lib/supabase/errors';
import {
  isSureWithdrawalRefusal,
  isWithdrawalRequestReusedError,
  ownerWithdrawalRequestKey,
  recordOwnerWithdrawal,
  type OwnerWithdrawalInput,
  type OwnerWithdrawalResult,
} from '@/lib/supabase/ownerWithdrawals';
import { emptyMoneyLeftByPaymentMethod } from '@/lib/calculations/dashboardMetrics';
import { dollarsForMonth } from '@/lib/calculations/moneyExchanges';
import {
  formatCurrency,
  formatCurrencyInput,
  parseCurrencyInput,
  formatDateOnly,
  formatYearMonth, formatDollars } from '@/lib/formatters';
import { monthRange, nextYearMonth } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { useMoneySourceHoldings } from '@/lib/useMoneySourceHoldings';
import {
  NOTHING_COLLECTED,
  WITHDRAWAL_POOLS,
  barShareReadDates,
  collectedBreakdown,
  collectedHeldForMonth,
  monthHoldsCollected,
  visibleCollected,
  collectedHeldByLine,
  collectedHeldBySide,
  collectedWithdrawalDate,
  collectedWithdrawalLimit,
  collectedWithdrawalLines,
  collectedWithdrawnForMonth,
  monthProfitOutsideCollected,
  reserveWithdrawalLimit,
  type BarShareReads,
  type WithdrawalPool,
} from '@/lib/calculations/ownerWithdrawalPools';
import { BAR_BALANCE_START, BAR_LINE, type CollectedLine, type CollectionBalances } from '@/lib/calculations/collectedMoney';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  OWNER_WITHDRAWAL_SOURCES,
  type OwnerProfitCarryover,
  type OwnerReserveMethod,
  type OwnerReserveWithdrawal,
  type OwnerWithdrawal,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import { METHOD_ICONS, SOURCE_ICONS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { WithdrawalHistory, historyCreatedAt, reserveWithdrawnForMonth, type HistoryRow } from './WithdrawalHistory';
import { OwnerMoneyPools, type CollectedPool } from './OwnerMoneyPools';
import { ProfitSideCard, type ProfitSide } from './ProfitSideCard';
import { CashShortagesSection } from './CashShortagesSection';
import { ReserveSection, ReserveSectionSkeleton } from './ReserveSection';
import { BarWriteOffsSection, barWriteOffChargeRow } from './BarWriteOffsSection';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { parseWriteOffReason, summarizeStockWriteOffs, type StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import { EMPTY_SHORTAGE_CHARGE_LEDGER, fetchShortageChargeLedger } from '@/lib/supabase/shortageCharges';
import { planGameClubDepositAll, reserveForMonth, reservedNet } from '@/lib/calculations/ownerReserve';
import { buildReserveView } from '@/lib/calculations/reserveView';
import { requestReserveMove, requestReserveMoveParts } from '@/lib/ownerReserveRequests';
import { CashShortageModal } from '@/components/cash-shortages/CashShortageForm';
import {
  EMPTY_CASH_SHORTAGES,
  deleteCashShortage,
  fetchCashShortages,
  recoverCashShortage,
  type CashShortageData,
  type ShortageErrorCode,
} from '@/lib/supabase/cashShortages';
import {
  cashShortageTotalsForMonth,
  recoverableAmount,
  summarizeCashShortages,
  type CashShortageSummary,
} from '@/lib/calculations/cashShortages';
import { collectedHref, moneyDetailsHref, reportsHref } from '@/lib/detailLinks';
import { OwnerProfitTrend, OwnerProfitTrendSkeleton } from './OwnerProfitTrend';

type MoneySource = OwnerWithdrawalSource | 'all';

const PROFIT_SOURCES: readonly MoneySource[] = ['all', ...OWNER_WITHDRAWAL_SOURCES];

/** One line of the breakdown table: a profit source, or a payment method under the club. */
interface BreakdownRow {
  key: string;
  label: string;
  /** null when the row has no earnings of its own (withdrawals without a method). */
  earned: number | null;
  /** Net money carried in from the previous month (+) or on to the next (−). */
  carried: number;
  /** Net money put into the owner reserve this month. */
  reserved: number;
  withdrawn: number;
  /** The part of what is left that sits in collected money; null on rows collected money has no line for. */
  collected: number | null;
  /** What is left outside collected money; null when it is unknown or the row has none of its own. */
  available: number | null;
  nested?: boolean;
  hint?: string;
  /** A short reserve badge under the label (the dollars row: "$425 in the reserve"). */
  reserveBadge?: string;
  /** Show "—" instead of 0 in the money cells: a zero there means nothing, not an amount. */
  dashZeros?: boolean;
  icon?: LucideIcon;
}

const emptyForm = (month: string) => ({
  month,
  /** Where the money physically comes from (218): month profit, collected money or the reserve. */
  pool: 'profit' as WithdrawalPool,
  /** The collected line a withdrawal from collected money names: a Game Club method or the bar. */
  line: '' as CollectedLine | '',
  source: 'game_club' as MoneySource,
  paymentMethod: '' as OwnerWithdrawalPaymentMethod | '',
  comment: '',
  amount: '',
});

const EMPTY_WRITE_OFFS: StockWriteOffCountRow[] = [];

/** The bar's share needs no read besides the month's own (its month is the first, and its day is today). */
const NO_BAR_SHARE_READS: BarShareReads = { takeableByMonth: {}, heldToday: null };

/** Withdrawn as a share of what was earned, 0-1, never above the whole. */
function withdrawnShare(withdrawn: number, earned: number) {
  return earned > 0 ? Math.min(1, withdrawn / earned) : 0;
}

export default function MoneyTakenPage() {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { selectedClubId, role, featureAccess, businessDayStartHour, enabledPaymentMethods } = useClub();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const note = useEntryNoteGuard();
  const businessToday = useBusinessToday(businessDayStartHour);
  const currentMonth = businessToday.slice(0, 7);
  const [saving, setSaving] = useState<'withdraw' | 'carry' | 'reserve' | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [form, setForm] = useState(() => emptyForm(currentMonth));
  // A club switch starts a fresh form on the current business month.
  const [formClubId, setFormClubId] = useState(selectedClubId);
  if (formClubId !== selectedClubId) {
    setFormClubId(selectedClubId);
    setForm(emptyForm(currentMonth));
  }
  const mutationPending = useRef(false);
  /**
   * One request id per form fill (migration 222): a retry of the same withdrawal after a lost
   * answer reuses it, so the database stores it once; a changed form gets a new one. Freed only
   * on success or a sure refusal (`releaseWithdrawalRequest`).
   */
  const withdrawalRequest = useRef<{ key: string; id: string } | null>(null);
  function withdrawalRequestId(input: OwnerWithdrawalInput) {
    const key = ownerWithdrawalRequestKey(input);
    if (withdrawalRequest.current?.key !== key) withdrawalRequest.current = { key, id: crypto.randomUUID() };
    return withdrawalRequest.current.id;
  }
  /** Saved (a repeat answers as saved too), refused for sure or the id was used for another withdrawal: start afresh. */
  function releaseWithdrawalRequest(error: OwnerWithdrawalResult['error']) {
    if (!error || isSureWithdrawalRefusal(error) || isWithdrawalRequestReusedError(error)) withdrawalRequest.current = null;
  }
  const isOwner = role === 'owner';
  
  // A month the user picked is kept on rollover; the default month follows the business month.
  useBusinessRollover(currentMonth, (previousMonth, nextMonth) => {
    setForm((current) => (current.month === previousMonth ? { ...current, month: nextMonth } : current));
  });

  const loadOwnerMoney = useCallback(async (isCurrent: () => boolean): Promise<OwnerMoneyData> => (
    selectedClubId ? fetchOwnerMoney(createClient(), selectedClubId, businessToday, isCurrent) : EMPTY_OWNER_MONEY
  ), [businessToday, selectedClubId]);
  const ownerMoney = useClubQuery(loadOwnerMoney, EMPTY_OWNER_MONEY);
  // Shortages are owner-only (RLS); other roles never load them.
  const loadShortages = useCallback(async (): Promise<CashShortageData> => (
    selectedClubId && isOwner ? fetchCashShortages(createClient(), selectedClubId) : EMPTY_CASH_SHORTAGES
  ), [isOwner, selectedClubId]);
  const shortageQuery = useClubQuery(loadShortages, EMPTY_CASH_SHORTAGES);
  // Bar write-offs already sit in bar cost (migration 141); they are listed here
  // so the month's loss is visible beside what the owner can take. Owner-only, like the tool.
  const loadWriteOffs = useCallback(async (): Promise<StockWriteOffCountRow[]> => {
    if (!selectedClubId || !isOwner) return EMPTY_WRITE_OFFS;
    const { from, to } = monthRange(form.month);
    const { data, error: writeOffError } = await fetchAllRows<StockWriteOffCountRow>(() => createClient()
      .from('daily_stock_counts')
      .select('date,product_id,adjustment_quantity,adjustment_reason,cost_price,products(name)')
      .eq('club_id', selectedClubId)
      .gte('date', from)
      .lte('date', to)
      .lt('adjustment_quantity', 0)
      .order('date', { ascending: false })
      .order('product_id', { ascending: true }));
    if (writeOffError) throw writeOffError;
    return data ?? EMPTY_WRITE_OFFS;
  }, [form.month, isOwner, selectedClubId]);
  const writeOffQuery = useClubQuery(loadWriteOffs, EMPTY_WRITE_OFFS);
  // Only shortage/expired write-offs reach bar cost; older free-text corrections ("other") do not.
  const writeOffSummary = useMemo(() => summarizeStockWriteOffs(
    writeOffQuery.data.filter((row) => parseWriteOffReason(row.adjustment_reason).kind !== 'other'),
  ), [writeOffQuery.data]);
  // The month's shortages charged to staff (215) and what came back of them, through the
  // business today. Owner-only like the charges themselves; before 215 the read says so and
  // the card shows no charge line.
  const loadShortageCharges = useCallback(async () => {
    if (!selectedClubId || !isOwner) return EMPTY_SHORTAGE_CHARGE_LEDGER;
    const { from, to } = monthRange(form.month);
    return fetchShortageChargeLedger(createClient(), selectedClubId, from, to, businessToday);
  }, [businessToday, form.month, isOwner, selectedClubId]);
  const shortageChargeQuery = useClubQuery(loadShortageCharges, EMPTY_SHORTAGE_CHARGE_LEDGER);
  const shortageChargeSummary = useMemo(
    () => barWriteOffChargeRow(shortageChargeQuery.data, shortageChargeQuery.error, writeOffSummary.byKind.shortage.cost),
    [shortageChargeQuery.data, shortageChargeQuery.error, writeOffSummary.byKind.shortage.cost],
  );
  // The card waits for its charge line; only a failed write-offs read replaces it with a retry.
  const writeOffCardLoading = writeOffQuery.loading || shortageChargeQuery.loading;
  const tsh = useTranslations('cashShortages');
  const tr = useTranslations('ownerReserve');
  const [reserveBusy, setReserveBusy] = useState<string | null>(null);
  /** The day a deposit moved the money; '' or a day outside the selected month means the default. */
  const [reserveDate, setReserveDate] = useState('');
  const [shortageFormOpen, setShortageFormOpen] = useState(false);
  const [recoverTarget, setRecoverTarget] = useState<CashShortageSummary | null>(null);
  const [recoverInput, setRecoverInput] = useState('');
  const [recoverError, setRecoverError] = useState<ShortageErrorCode | null>(null);
  const [shortageBusy, setShortageBusy] = useState<string | null>(null);
  const recoverRequestId = useRef<string | null>(null);
  const {
    balancesByMonth,
    paymentMethodBalancesByMonth,
    withdrawals,
    carryovers,
    exchangeRows,
    dollarExpenses,
    investments,
    carryoversSupported,
    methodsSupported,
    reserveEntries,
    reserveExpenses,
    reserveSupported,
    reserveWithdrawals,
    poolWithdrawalsSupported,
  } = ownerMoney.data;
  /** Balances failed to load; mutations stay disabled until a successful reload. */
  const { loading, error, reload: loadData } = ownerMoney;
  // A club switch or business-day rollover replaces the loader; a mutation or
  // confirm dialog that started under the previous one is stale.
  const currentLoad = useRef(loadOwnerMoney);
  useEffect(() => {
    currentLoad.current = loadOwnerMoney;
  }, [loadOwnerMoney]);

  const withdrawalMonths = useMemo(() => {
    const groups = new Map<string, OwnerWithdrawal[]>();
    for (const withdrawal of withdrawals) {
      const month = withdrawal.period_month.slice(0, 7);
      const rows = groups.get(month) ?? [];
      rows.push(withdrawal);
      groups.set(month, rows);
    }
    return [...groups.entries()].sort(([a], [b]) => b.localeCompare(a));
  }, [withdrawals]);

  const paymentMethodBalances = paymentMethodBalancesByMonth[form.month] ?? emptyMoneyLeftByPaymentMethod;
  const monthlyBalance = balancesByMonth[form.month];
  const monthReserve = useMemo(
    () => reserveForMonth(reserveEntries, reserveExpenses, form.month, reserveWithdrawals),
    [reserveEntries, reserveExpenses, form.month, reserveWithdrawals],
  );
  const monthHasReserve = [monthReserve.bySource.game_club, monthReserve.bySource.bar]
    .some((flow) => flow.deposited !== 0 || flow.returned !== 0 || flow.spent !== 0);
  const methodBreakdown = useMemo(
    () => gameClubWithdrawalsByMethod(paymentMethodBalances, withdrawals, form.month, carryovers, monthReserve),
    [paymentMethodBalances, withdrawals, form.month, carryovers, monthReserve],
  );
  const monthDollars = useMemo(
    () => dollarsForMonth(exchangeRows, form.month, dollarExpenses),
    [exchangeRows, form.month, dollarExpenses],
  );
  const monthCarried = useMemo(() => carryoversForMonth(carryovers, form.month), [carryovers, form.month]);
  const monthHasCarryovers = carryovers.some((row) => (
    row.from_month.slice(0, 7) === form.month || row.to_month.slice(0, 7) === form.month
  ));
  // The pool choice appears once migration 218 is applied; before it every withdrawal is month profit.
  const pool: WithdrawalPool = poolWithdrawalsSupported ? form.pool : 'profit';
  const usesPaymentMethod = pool === 'profit' && methodsSupported && form.source === 'game_club';
  /** Per method: its own balance, capped by what is left of Game Club profit this month. */
  const methodAvailable = useMemo(() => {
    const gameClubAvailable = Math.max(0, monthlyBalance?.gameClub.available ?? 0);
    return Object.fromEntries(methodBreakdown.methods.map((row) => [
      row.method,
      availableForPaymentMethod(row.available, gameClubAvailable),
    ])) as Record<OwnerWithdrawalPaymentMethod, number>;
  }, [methodBreakdown, monthlyBalance]);
  /** What the form offers per method: the whole sums each can give (a balance can hold a fraction). */
  const methodWithdrawable = useMemo(() => Object.fromEntries(
    Object.entries(methodAvailable).map(([method, amount]) => [method, wholeSumLimit(amount)]),
  ) as Record<OwnerWithdrawalPaymentMethod, number>, [methodAvailable]);
  // Methods switched off for the club stay selectable only while they still hold money.
  const pickerMethods = useMemo(() => OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => (
    method === 'playstation'
    || (enabledPaymentMethods as readonly string[]).includes(method)
    || methodWithdrawable[method] > 0
  )), [enabledPaymentMethods, methodWithdrawable]);
  // With methods, "All" takes Game Club money method by method (142), so money
  // held in dollars or in no method is not part of its limit.
  const allByMethod = pool === 'profit' && methodsSupported && form.source === 'all';
  // Collected money is dated: today in the running month, a past month's last day (218).
  const collectedDate = collectedWithdrawalDate(form.month, businessToday);
  // What the reserve holds, for a withdrawal from it (owners only, read when that pool is chosen).
  const poolHoldings = useMoneySourceHoldings({
    clubId: selectedClubId,
    date: collectedDate ?? businessToday,
    isOwner,
    enabled: isOwner && pool === 'reserve',
  });
  // Collected money on that day (169, 201): Month profit counts it out for everyone with the page
  // (any club member may read the balances); the pool row's Collected card (whoever may open
  // /collected) and the form's collected lines (owners) read the same balances.
  const canSeeCollected = canAccessPath(role, featureAccess, '/collected');
  const loadCollected = useCallback(async (): Promise<CollectionBalances | null> => (
    selectedClubId && collectedDate ? fetchCollectionBalances(createClient(), selectedClubId, collectedDate) : null
  ), [collectedDate, selectedClubId]);
  const collectedQuery = useClubQuery<CollectionBalances | null>(loadCollected, null);
  // The bar's share of its running collected balance (`barCollectedShareForMonth`) also needs what
  // each earlier month could take from Collected (its own withdrawal day's read) and, for a past
  // month, today's balance: read together, in parallel (qa 2026-12-12). Only Month profit's figures
  // wait for these; the Collected card and the collected lines need the month's own read alone.
  // One read per month since July 2026: a candidate for one RPC later.
  const barShareDates = useMemo(() => barShareReadDates(form.month, businessToday), [businessToday, form.month]);
  const loadBarShare = useMemo(() => {
    if (!selectedClubId || (barShareDates.months.length === 0 && !barShareDates.today)) return null;
    return async (): Promise<BarShareReads> => {
      const supabase = createClient();
      const barHeld = async (date: string) => collectedHeldByLine(await fetchCollectionBalances(supabase, selectedClubId, date))?.bar ?? 0;
      const [heldToday, takeable] = await Promise.all([
        barShareDates.today ? barHeld(barShareDates.today) : null,
        Promise.all(barShareDates.months.map(({ date }) => barHeld(date))),
      ]);
      return { heldToday, takeableByMonth: Object.fromEntries(barShareDates.months.map(({ month }, index) => [month, takeable[index]])) };
    };
  }, [barShareDates, selectedClubId]);
  const barShareQuery = useClubQuery<BarShareReads | null>(loadBarShare, null);
  const reloadCollected = collectedQuery.reload;
  const reloadBarShare = barShareQuery.reload;
  const reloadReserveHoldings = poolHoldings.reload;
  /** After a save that may move collected money or the reserve: all of them, silently. */
  const reloadHoldings = useCallback(
    () => Promise.all([reloadReserveHoldings({ silent: true }), reloadCollected({ silent: true }), reloadBarShare({ silent: true })]),
    [reloadBarShare, reloadCollected, reloadReserveHoldings],
  );
  const collectedLines = useMemo(() => collectedWithdrawalLines(pickerMethods, collectedDate), [pickerMethods, collectedDate]);
  const collectedBalances = collectedDate ? collectedQuery.data : null;
  // Month profit is what is NOT in collected money (the owner, 12 Dec 2026): the two pools never
  // show the same sums. Until collected money is known (the month's own read and the bar share's
  // reads: loading, or one failed) month profit is unknown too; with no collected money to read
  // (before 169) it stays what it was.
  const collectedStatus: 'none' | 'loading' | 'error' | 'ready' = !collectedDate
    ? 'none'
    : collectedQuery.loading || barShareQuery.loading
      ? 'loading'
      : collectedQuery.error || barShareQuery.error ? 'error' : collectedBalances ? 'ready' : 'none';
  const barShareReads = loadBarShare ? barShareQuery.data : NO_BAR_SHARE_READS;
  // What collected money holds for this month's lines: each Game Club method as read on the
  // month's day (it starts each month at zero), and the bar's share of its running balance,
  // counted once, oldest month first, never more than the month could take from Collected
  // (`collectedHeldForMonth`). Null while unknown; nothing at all before 169.
  const monthCollected = useMemo(() => {
    if (collectedStatus === 'none') return NOTHING_COLLECTED;
    if (collectedStatus !== 'ready') return null;
    return collectedHeldForMonth({
      onDay: collectedHeldByLine(collectedBalances),
      barReads: barShareReads,
      barLeftByMonth: Object.fromEntries(Object.entries(balancesByMonth).map(([month, balance]) => [month, balance.bar.available])),
      month: form.month,
    });
  }, [balancesByMonth, barShareReads, collectedBalances, collectedStatus, form.month]);
  /** Some line of the month really holds collected money (OWN-R61's subtitle, the table column, "All"). */
  const monthHasCollected = monthHoldsCollected(monthCollected);
  const profitOutside = useMemo(() => monthProfitOutsideCollected({
    gameClub: monthlyBalance?.gameClub.available ?? 0,
    bar: monthlyBalance?.bar.available ?? 0,
    methods: methodsSupported ? methodAvailable : null,
    held: monthCollected,
  }), [methodAvailable, methodsSupported, monthCollected, monthlyBalance]);
  // "All" is one RPC that walks every line against its whole balance (142), or takes Game Club
  // first (withdraw_owner_money_for_month), so it would book collected money as month profit:
  // while some of the month's money is collected it is not offered (Game Club by method or Bar).
  const allBlocked = monthHasCollected;
  /** Month profit is waiting for collected money, or could not count it out: nothing is offered from it. */
  const profitUnknown = profitOutside === null;
  /** What the month-profit method picker offers per method: outside collected money, in whole sums. */
  const profitMethodWithdrawable = useMemo(() => Object.fromEntries(OWNER_WITHDRAWAL_PAYMENT_METHODS.map((method) => [
    method,
    profitOutside ? wholeSumLimit(profitOutside.methods[method]) : 0,
  ])) as Record<OwnerWithdrawalPaymentMethod, number>, [profitOutside]);
  const barMonthLeft = monthlyBalance?.bar.available ?? 0;
  /**
   * Per collected line: what collected money holds on the day, never more than the month lets the
   * owner take (the database's own limit, 218). The bar is not capped by the month's share: that
   * would strand money collected after an older month closed (qa 2026-12-12).
   */
  const collectedLimits = useMemo(() => Object.fromEntries(collectedLines.map((line) => [
    line,
    collectedWithdrawalLimit(line, collectedBalances, { methods: methodAvailable, bar: barMonthLeft }),
  ])) as Partial<Record<CollectedLine, number>>, [collectedLines, collectedBalances, methodAvailable, barMonthLeft]);
  const reserveLimit = reserveWithdrawalLimit(poolHoldings.reserve.data?.sums ?? 0);
  // The form's one limit: the whole sums the choice can give, rounded down, because the
  // bar can hold a fraction and the database refuses anything above it. Every hint,
  // "All" prefill, clamp, check and button below uses this figure. From month profit it is
  // what is left outside collected money (`monthProfitOutsideCollected`); the database's
  // own limit is unchanged (`availableMoney.ts`).
  const profitWithdrawable = !profitOutside
    ? 0
    : usesPaymentMethod
      ? (form.paymentMethod ? profitOutside.methods[form.paymentMethod] : 0)
      : allByMethod || form.source === 'all'
        ? (allBlocked ? 0 : profitOutside.total)
        : form.source === 'bar' ? profitOutside.bar : profitOutside.gameClub;
  const withdrawable = wholeSumLimit(pool === 'collected'
    ? (form.line ? collectedLimits[form.line] ?? 0 : 0)
    : pool === 'reserve'
      ? reserveLimit
      : /^\d{4}-(0[1-9]|1[0-2])$/.test(form.month) ? profitWithdrawable : 0);
  /** What collected money holds is not known yet (loading, or its read failed). */
  const collectedUnknown = collectedQuery.loading || collectedQuery.error;
  /**
   * The chosen pool's limit is not known yet: month profit while collected money is unknown,
   * collected money while its balances are, the reserve while its holdings are (loading or
   * failed). No clamp, check or offer from it, so a typed amount is never rewritten to 0 (OWN-R25).
   */
  const limitUnknown = pool === 'profit'
    ? profitUnknown
    : pool === 'collected'
      ? collectedUnknown
      : pool === 'reserve' && (poolHoldings.reserve.loading || poolHoldings.reserve.error);

  useEffect(() => {
    // While collected money is unknown the picker keeps its choice.
    if (!usesPaymentMethod || profitUnknown) return;
    setForm((current) => {
      if (current.paymentMethod && profitMethodWithdrawable[current.paymentMethod] > 0) return current;
      const next = OWNER_WITHDRAWAL_PAYMENT_METHODS.find((method) => profitMethodWithdrawable[method] > 0) ?? '';
      return next === current.paymentMethod ? current : { ...current, paymentMethod: next };
    });
  }, [profitMethodWithdrawable, profitUnknown, usesPaymentMethod]);

  // "All" is not offered while some of the month's money is collected: fall back to Game Club.
  useEffect(() => {
    if (!allBlocked) return;
    setForm((current) => (current.source === 'all' ? { ...current, source: 'game_club' } : current));
  }, [allBlocked]);

  // A collected line with nothing to give is never kept selected; while collected money is unknown it keeps its choice.
  useEffect(() => {
    if (pool !== 'collected' || collectedUnknown) return;
    setForm((current) => {
      if (current.line && (collectedLimits[current.line] ?? 0) > 0) return current;
      const next = collectedLines.find((line) => (collectedLimits[line] ?? 0) > 0) ?? '';
      return next === current.line ? current : { ...current, line: next };
    });
  }, [collectedLimits, collectedLines, collectedUnknown, pool]);

  useEffect(() => {
    // A typed amount waits for the limit instead of being cleared against an unknown one.
    if (limitUnknown) return;
    setForm((current) => {
      const amount = clampWithdrawalInput(current.amount, withdrawable);
      return amount === current.amount ? current : { ...current, amount };
    });
  }, [limitUnknown, withdrawable]);

  // The game club and the bar are separate businesses: each shows its own figures.
  // Owner Profit alone also shows their total, at the owner's request.
  const headlineSources = (['game_club', 'bar'] as const).map((source) => {
    const balance = source === 'game_club' ? monthlyBalance?.gameClub : monthlyBalance?.bar;
    return {
      source,
      earned: balance?.earned ?? 0,
      withdrawn: balance?.withdrawn ?? 0,
      available: balance?.available ?? 0,
      carried: monthCarried.bySource[source],
    };
  });
  // PlayStation money is part of Game Club profit; its own card follows it without adding to the total.
  const playstationProfit = methodBreakdown.methods.find((row) => row.method === 'playstation') ?? null;
  // Earned and withdrawn add both sides (the owner-approved exception); what is
  // left is what "All" lets the owner take outside collected money: each side
  // from zero, and the Game Club's part limited to what its payment methods hold
  // when it is taken by method (`monthProfitOutsideCollected`, OWN-R10).
  const overall = headlineSources.reduce(
    (sum, side) => ({ ...sum, earned: sum.earned + side.earned, withdrawn: sum.withdrawn + side.withdrawn }),
    { earned: 0, withdrawn: 0 },
  );
  // The PlayStation card shows what the form lets the owner take from it: capped by Game Club money, outside collected money.
  const playstationWithdrawable = profitUnknown ? null : profitMethodWithdrawable.playstation;
  const amountValue = parseCurrencyInput(form.amount);
  const amountValid = !limitUnknown && Number.isFinite(amountValue) && amountValue > 0 && amountValue <= withdrawable;
  // Carryovers move money between months of one source (and one Game Club method).
  // Carry and "Put into reserve" move month profit only: never shown for collected money or the reserve.
  const carrySourceSelected = pool === 'profit' && form.source !== 'all' && (form.source !== 'game_club' || Boolean(form.paymentMethod));
  const canCarry = carryoversSupported && carrySourceSelected && amountValid;
  // The reserve keeps money per source (and Game Club method), like carryovers.
  const canReserve = reserveSupported && carrySourceSelected && amountValid;
  // A deposit is dated inside its month, never after today: by default today, or a past month's last day.
  const reserveMonthRange = monthRange(form.month);
  const reserveDateMax = reserveMonthRange.to < businessToday ? reserveMonthRange.to : businessToday;
  const depositDate = reserveDate.slice(0, 7) === form.month && reserveDate <= reserveDateMax ? reserveDate : reserveDateMax;

  function setField(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    // Month profit is not offered while collected money is unknown (it might be collected),
    // nor "All" while some of the month's money is collected.
    if (mutationPending.current || loading || error || limitUnknown || (pool === 'profit' && form.source === 'all' && allBlocked)) return;
    const amount = parseCurrencyInput(form.amount);

    if (!selectedClubId || !isOwner) {
      showToast(t('ownerOnly'), 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > withdrawable || (usesPaymentMethod && !form.paymentMethod)
      || (pool === 'collected' && (!form.line || !collectedDate))) {
      showToast(t('exceedsAvailable'), 'error');
      return;
    }
    if (!note.check(form.comment)) return;
    if (pool !== 'profit') {
      await submitPoolWithdrawal(amount);
      return;
    }

    const operationLoad = currentLoad.current;
    const clubId = selectedClubId;
    const comment = form.comment.trim() || null;
    const input: OwnerWithdrawalInput = usesPaymentMethod
      ? { kind: 'method', clubId, month: form.month, paymentMethod: form.paymentMethod, amount, comment }
      : allByMethod
        ? { kind: 'all_by_method', clubId, month: form.month, amount, comment }
        : { kind: 'month', clubId, month: form.month, source: form.source, amount, comment };
    mutationPending.current = true;
    setSaving('withdraw');
    try {
      const { error: insertError, rpcName } = await recordOwnerWithdrawal(createClient(), input, withdrawalRequestId(input));

      // Saved even when the club changed meanwhile; the notice is for the club it was saved in.
      if (!insertError) announceActivity(clubId);
      releaseWithdrawalRequest(insertError);
      if (operationLoad !== currentLoad.current) return;
      if (insertError) {
        if (isNoteRequiredError(insertError)) {
          note.reject(form.comment);
          return;
        }
        showToast(isMissingDatabaseFunction(insertError, rpcName)
          ? t(usesPaymentMethod ? 'methodMigrationRequired' : allByMethod ? 'allMigrationRequired' : 'migrationRequired')
          : insertError.code === '23514' ? t('exceedsAvailable') : t('saveError'), 'error');
        await loadData({ silent: true });
        return;
      }

      setForm((current) => ({ ...current, comment: '', amount: '' }));
      note.reset();
      showToast(t('saved'), 'success');
      await loadData({ silent: true });
    } catch {
      // The answer may have been lost after the withdrawal was stored: the request id is kept for a retry.
      if (operationLoad !== currentLoad.current) return;
      showToast(t('saveError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setSaving(null);
    }
  }

  /** A withdrawal from collected money or from the reserve (218): its own RPC, limit and errors. */
  async function submitPoolWithdrawal(amount: number) {
    if (!selectedClubId || (pool === 'collected' && !collectedDate)) return;
    const operationLoad = currentLoad.current;
    const clubId = selectedClubId;
    const comment = form.comment.trim() || null;
    const input: OwnerWithdrawalInput = pool === 'collected'
      ? { kind: 'collected', clubId, month: form.month, line: form.line, amount, comment, date: collectedDate ?? '' }
      : { kind: 'reserve', clubId, amount, comment };
    mutationPending.current = true;
    setSaving('withdraw');
    try {
      const { error: insertError, rpcName } = await recordOwnerWithdrawal(createClient(), input, withdrawalRequestId(input));

      if (!insertError) announceActivity(clubId);
      releaseWithdrawalRequest(insertError);
      if (operationLoad !== currentLoad.current) return;
      if (insertError) {
        if (isNoteRequiredError(insertError)) {
          note.reject(form.comment);
          return;
        }
        showToast(isMissingDatabaseFunction(insertError, rpcName)
          ? t('poolMigrationRequired')
          : insertError.hint === 'COLLECTED_INSUFFICIENT'
            ? t('collectedInsufficient')
            : insertError.hint === 'reserve_insufficient'
              ? t('reserveInsufficient')
              : insertError.code === '23514' ? t('exceedsAvailable') : t('saveError'), 'error');
        await Promise.all([loadData({ silent: true }), reloadHoldings()]);
        return;
      }

      setForm((current) => ({ ...current, comment: '', amount: '' }));
      note.reset();
      showToast(t('saved'), 'success');
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } catch {
      // The answer may have been lost after the withdrawal was stored: the request id is kept for a retry.
      if (operationLoad !== currentLoad.current) return;
      showToast(t('saveError'), 'error');
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } finally {
      mutationPending.current = false;
      setSaving(null);
    }
  }

  async function handleCarry() {
    if (mutationPending.current || loading || error || !canCarry) return;
    const amount = parseCurrencyInput(form.amount);

    if (!selectedClubId || !isOwner) {
      showToast(t('ownerOnly'), 'error');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0 || amount > withdrawable) {
      showToast(t('exceedsAvailable'), 'error');
      return;
    }

    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: t('carryTitle'),
      description: t('carryConfirm', {
        amount: currency(amount),
        source: formSourceLabel,
        from: formatYearMonth(form.month, locale),
        to: formatYearMonth(nextYearMonth(form.month), locale),
      }),
      confirmLabel: t('carryButton'),
      tone: 'primary',
    });
    if (!confirmed || loadBeforeConfirm !== currentLoad.current || mutationPending.current) return;

    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setSaving('carry');
    try {
      const supabase = createClient();
      const { error: carryError } = await supabase.rpc('carry_owner_profit_to_next_month', {
        p_club_id: selectedClubId,
        p_from_month: `${form.month}-01`,
        p_source: form.source,
        p_payment_method: form.source === 'game_club' ? form.paymentMethod : null,
        p_amount: amount,
        p_comment: form.comment.trim() || null,
      });

      if (!carryError) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      if (carryError) {
        showToast(isMissingDatabaseFunction(carryError, 'carry_owner_profit_to_next_month')
          ? t('carryMigrationRequired')
          : carryError.code === '23514' ? t('exceedsAvailable') : t('carryError'), 'error');
        await loadData({ silent: true });
        return;
      }

      setForm((current) => ({ ...current, comment: '', amount: '' }));
      showToast(t('carried'), 'success');
      await loadData({ silent: true });
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('carryError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setSaving(null);
    }
  }

  /** Sets the entered amount aside in the reserve instead of withdrawing it. */
  async function handleReserve() {
    if (mutationPending.current || loading || error || !canReserve || form.source === 'all') return;
    if (!selectedClubId || !isOwner) {
      showToast(t('ownerOnly'), 'error');
      return;
    }
    const amount = parseCurrencyInput(form.amount);
    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setSaving('reserve');
    try {
      const failure = await requestReserveMove(selectedClubId, {
        kind: 'deposit',
        month: form.month,
        date: depositDate,
        source: form.source,
        comment: form.comment,
        parts: [{ id: crypto.randomUUID(), method: form.source === 'game_club' ? (form.paymentMethod || null) : null, amount }],
      });
      if (operationLoad !== currentLoad.current) return;
      // A deposit can take part of its money from collected money (198, 201).
      if (failure) {
        showToast(tr(`errors.${failure}`), 'error');
        await Promise.all([loadData({ silent: true }), reloadHoldings()]);
        return;
      }
      setForm((current) => ({ ...current, comment: '', amount: '' }));
      note.reset();
      showToast(tr('depositedToast'), 'success');
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } catch {
      if (operationLoad === currentLoad.current) showToast(tr('errors.failed'), 'error');
    } finally {
      mutationPending.current = false;
      setSaving(null);
    }
  }

  async function handleDeleteCarryover(row: OwnerProfitCarryover) {
    if (mutationPending.current || loading || error || row.club_id !== selectedClubId) return;
    if (!selectedClubId || !isOwner) return;
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tc('delete'),
      description: t('carryDeleteConfirm', {
        amount: currency(row.amount),
        source: carryoverSourceLabel(row),
        from: formatYearMonth(row.from_month.slice(0, 7), locale),
        to: formatYearMonth(row.to_month.slice(0, 7), locale),
      }),
      confirmLabel: tc('delete'),
    });
    if (!confirmed || loadBeforeConfirm !== currentLoad.current || mutationPending.current) return;

    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setDeletingId(row.id);
    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase.rpc('delete_owner_profit_carryover', {
        p_club_id: selectedClubId,
        p_carryover_id: row.id,
      });

      if (!deleteError) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      if (deleteError) {
        showToast(deleteError.code === '23514' ? t('carryDeleteUsed') : t('deleteError'), 'error');
        await loadData({ silent: true });
        return;
      }

      showToast(t('carryDeleted'), 'success');
      await loadData({ silent: true });
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('deleteError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setDeletingId(null);
    }
  }

  /**
   * Deletes any withdrawal, a reserve one (218) included: the money goes back to
   * the month, collected money or the reserve it came from.
   */
  async function handleDelete(row: OwnerWithdrawal | OwnerReserveWithdrawal, reserveRow = false) {
    if (mutationPending.current || loading || error || row.club_id !== selectedClubId) return;
    if (!selectedClubId || !isOwner) return;
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tc('delete'),
      description: reserveRow
        ? t('deleteReserveWithdrawalConfirm', { amount: currency(row.amount) })
        : t('deleteConfirmDetailed', {
          amount: currency(row.amount),
          source: withdrawalSourceLabel(row as OwnerWithdrawal),
          month: formatYearMonth(row.period_month.slice(0, 7), locale),
        }),
      confirmLabel: tc('delete'),
    });
    // A club switch or reload while the dialog was open makes `row` stale.
    if (!confirmed || loadBeforeConfirm !== currentLoad.current || mutationPending.current) return;

    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setDeletingId(row.id);
    try {
      const supabase = createClient();
      const { data: deletedRows, error: deleteError } = await supabase
        .from('owner_withdrawals')
        .delete()
        .eq('club_id', selectedClubId)
        .eq('id', row.id)
        .select('id');

      if (!deleteError && deletedRows?.length) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      // RLS hides a refused delete as zero affected rows, not as an error.
      if (deleteError || !deletedRows?.length) {
        showToast(t('deleteError'), 'error');
        await loadData({ silent: true });
        return;
      }

      showToast(t('deleted'), 'success');
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('deleteError'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setDeletingId(null);
    }
  }

  const currency = (amount: number) => `${formatCurrency(amount)} ${tc('currency')}`;
  const methodLabel = (method: OwnerReserveMethod) => (
    method === 'playstation' ? t('playstation') : method === 'usd' ? t('dollars') : tc(`paymentMethods.${method}`)
  );
  function withdrawalSourceLabel(row: Pick<OwnerWithdrawal, 'source' | 'payment_method'>) {
    const source = t(`sources.${row.source}`);
    return row.payment_method ? `${source} · ${methodLabel(row.payment_method)}` : source;
  }
  const carryoverSourceLabel = (row: OwnerProfitCarryover) => withdrawalSourceLabel(row);
  const formSourceLabel = withdrawalSourceLabel({
    source: form.source === 'all' ? 'game_club' : form.source,
    payment_method: form.source === 'game_club' && form.paymentMethod ? form.paymentMethod : null,
  });
  const lineLabel = (line: CollectedLine) => (line === BAR_LINE ? t('sources.bar') : methodLabel(line));
  const poolOptions = WITHDRAWAL_POOLS.map((value) => {
    const Icon = value === 'profit' ? TrendingUp : value === 'collected' ? Wallet : PiggyBank;
    return { value, label: t(`pools.${value}`), icon: <Icon size={16} aria-hidden="true" /> };
  });
  const sourceOptions = PROFIT_SOURCES.map((source) => {
    const Icon = source === 'all' ? Layers : SOURCE_ICONS[source];
    return { value: source, label: t(`sources.${source}`), icon: <Icon size={16} aria-hidden="true" />, disabled: source === 'all' && allBlocked };
  });

  const router = useRouter();
  const monthBounds = monthRange(form.month);
  const sideDetailsHref = (source: 'game_club' | 'bar') => moneyDetailsHref(source, monthBounds);
  /** A breakdown row opens the records behind it for the month on screen. */
  const breakdownHref = (key: string) => {
    if (key === 'bar') return sideDetailsHref('bar');
    if (key === 'method:usd') return reportsHref(monthBounds, { category: 'exchange' });
    if (key === 'method:unassigned') return `/money-taken#withdrawal-history`;
    return sideDetailsHref('game_club');
  };
  // Each row split from its own left (`collectedBreakdown`); the Game Club row's collected part is
  // counted once (`gameClubCollectedPart`), the same figure Month profit and the side card use, so
  // its left is never pushed below zero. Unknown while collected money is.
  const collectedSplit = monthCollected ? collectedBreakdown({
    methods: methodsSupported ? methodBreakdown.methods : null,
    gameClub: monthlyBalance?.gameClub.available ?? 0,
    bar: monthlyBalance?.bar.available ?? 0,
    held: monthCollected,
  }) : null;
  const breakdownRows: BreakdownRow[] = [
    {
      key: 'game_club',
      label: t('sources.game_club'),
      icon: SOURCE_ICONS.game_club,
      earned: monthlyBalance?.gameClub.earned ?? 0,
      carried: monthCarried.bySource.game_club,
      reserved: reservedNet(monthReserve.bySource.game_club),
      withdrawn: monthlyBalance?.gameClub.withdrawn ?? 0,
      collected: collectedSplit?.game_club.collected ?? null,
      available: collectedSplit?.game_club.left ?? null,
    },
    ...methodBreakdown.methods.map((row) => ({
      key: `method:${row.method}`,
      label: methodLabel(row.method),
      icon: METHOD_ICONS[row.method],
      earned: row.earned,
      carried: row.carried,
      reserved: row.reserved,
      withdrawn: row.withdrawn,
      collected: collectedSplit?.methods[row.method].collected ?? null,
      available: collectedSplit?.methods[row.method].left ?? null,
      nested: true,
    })),
    ...(methodBreakdown.unassignedWithdrawn > 0 ? [{
      key: 'method:unassigned',
      label: t('unassignedMethod'),
      icon: METHOD_ICONS.unassigned,
      earned: null,
      carried: 0,
      reserved: 0,
      withdrawn: methodBreakdown.unassignedWithdrawn,
      collected: null,
      available: null,
      nested: true,
      hint: t('unassignedMethodHint'),
    }] : []),
    // Dollars go straight into the reserve (143), and the reserve pays dollar expenses.
    ...(monthDollars.usd !== 0 || monthDollars.heldUsd !== 0 ? [{
      key: 'method:usd',
      label: t('dollars'),
      icon: METHOD_ICONS.usd,
      earned: monthDollars.uzs + monthReserve.byMethod.usd.spent,
      carried: 0,
      reserved: reservedNet(monthReserve.byMethod.usd),
      withdrawn: 0,
      collected: null,
      available: monthDollars.uzs + monthReserve.byMethod.usd.spent - reservedNet(monthReserve.byMethod.usd),
      nested: true,
      reserveBadge: t('dollarsHint', { held: formatDollars(monthDollars.heldUsd) }),
      dashZeros: true,
    }] : []),
    {
      key: 'bar',
      label: t('sources.bar'),
      icon: SOURCE_ICONS.bar,
      earned: monthlyBalance?.bar.earned ?? 0,
      carried: monthCarried.bySource.bar,
      reserved: reservedNet(monthReserve.bySource.bar),
      withdrawn: monthlyBalance?.bar.withdrawn ?? 0,
      collected: collectedSplit?.bar.collected ?? null,
      available: collectedSplit?.bar.left ?? null,
    },
  ];
  // The Collected column shows once some line holds collected money, to whoever may open
  // /collected; the last column is then what is left outside it, as the cards above say.
  const showCollectedColumn = monthHasCollected && canSeeCollected;

  const emptyCell = <span className="text-gray-300">—</span>;
  const amountCell = (amount: number, className: string) => (
    <span className={cn('whitespace-nowrap tabular-nums', className)}>{formatCurrency(amount)}</span>
  );
  const carriedCell = (amount: number, className?: string) => (amount === 0
    ? <span className="tabular-nums text-gray-500">0</span>
    : (
      <span className={cn('whitespace-nowrap tabular-nums', amount > 0 ? 'text-success-600' : 'text-gray-600', className)}>
        {amount > 0 ? '+' : '−'}{formatCurrency(Math.abs(amount))}
      </span>
    ));
  // Fixed widths keep the money columns aligned between source and method rows.
  const extraColumns = Number(monthHasCarryovers) + Number(monthHasReserve) + Number(showCollectedColumn);
  const moneyColumnClassName = extraColumns === 3 ? 'w-[11%]' : extraColumns === 2 ? 'w-[13%]' : extraColumns === 1 ? 'w-[16.5%]' : 'w-[22%]';

  const breakdownColumns: DataTableColumn<BreakdownRow>[] = [
    {
      key: 'label',
      header: t('source'),
      className: 'w-[34%]',
      render: (row) => (row.nested ? (
        <span className="flex items-center gap-2 pl-4 text-gray-600">
          <span aria-hidden="true" className="h-4 w-px shrink-0 bg-gray-200" />
          {row.icon ? <row.icon size={15} aria-hidden="true" className="shrink-0 text-gray-400" /> : null}
          <span className="min-w-0">
            <span className={cn('block', row.reserveBadge && 'whitespace-nowrap')}>{row.label}</span>
            {row.hint ? <span className="block text-xs leading-5 text-gray-500">{row.hint}</span> : null}
            {row.reserveBadge ? (
              <Badge
                variant="purple"
                size="sm"
                icon={<PiggyBank size={12} aria-hidden="true" />}
                className="mt-1 tabular-nums"
              >
                {row.reserveBadge}
              </Badge>
            ) : null}
          </span>
        </span>
      ) : (
        <span className="flex items-center gap-2.5 font-semibold text-gray-900">
          {row.icon ? (
            <IconChip icon={row.icon} tone={SOURCE_TONES[row.key === 'bar' ? 'bar' : 'game_club']} size="sm" />
          ) : null}
          {row.label}
        </span>
      )),
    },
    {
      key: 'earned',
      header: t('earnedBeforeWithdrawals'),
      align: 'right',
      className: moneyColumnClassName,
      render: (row) => (row.earned === null || (row.dashZeros && row.earned === 0)
        ? emptyCell
        : amountCell(row.earned, cn(
          row.nested ? 'text-gray-700' : 'font-semibold',
          metricToneClassName[toneForAmount(row.earned, row.nested ? 'muted' : 'default')],
        ))),
    },
    ...(monthHasCarryovers ? [{
      key: 'carried',
      header: t('carriedColumn'),
      align: 'right' as const,
      className: moneyColumnClassName,
      render: (row: BreakdownRow) => (row.earned === null || (row.dashZeros && row.carried === 0) ? emptyCell : carriedCell(row.carried, row.nested ? undefined : 'font-semibold')),
    }] : []),
    ...(monthHasReserve ? [{
      key: 'reserved',
      header: tr('reservedColumn'),
      align: 'right' as const,
      className: moneyColumnClassName,
      render: (row: BreakdownRow) => (row.earned === null || (row.dashZeros && row.reserved === 0) ? emptyCell : amountCell(row.reserved, cn(
        !row.nested && 'font-semibold',
        row.reserved !== 0 ? toneClasses.reserve.text : 'text-gray-500',
      ))),
    }] : []),
    {
      key: 'withdrawn',
      header: t('monthlyWithdrawn'),
      align: 'right',
      className: moneyColumnClassName,
      render: (row) => (row.dashZeros && row.withdrawn === 0 ? emptyCell : amountCell(row.withdrawn, cn(
        !row.nested && 'font-semibold',
        row.withdrawn > 0 ? 'text-gray-900' : 'text-gray-500',
      ))),
    },
    ...(showCollectedColumn ? [{
      key: 'collected',
      header: t('collectedColumn'),
      align: 'right' as const,
      className: moneyColumnClassName,
      render: (row: BreakdownRow) => (row.collected === null ? emptyCell : amountCell(row.collected, cn(
        !row.nested && 'font-semibold',
        row.collected > 0 ? toneClasses.warning.text : 'text-gray-500',
      ))),
    }] : []),
    {
      key: 'available',
      header: t(monthHasCollected ? 'monthlyRemainingOutsideCollected' : 'monthlyRemaining'),
      align: 'right',
      className: moneyColumnClassName,
      render: (row) => (row.available === null || (row.dashZeros && row.available === 0)
        ? emptyCell
        : amountCell(row.available, cn(
          !row.nested && 'font-semibold',
          metricToneClassName[toneForAmount(row.available)],
        ))),
    },
  ];

  const historyRows: HistoryRow[] = [
    ...withdrawalMonths.flatMap(([month, rows]) => rows.map((withdrawal) => ({
      kind: 'withdrawal' as const, id: withdrawal.id, month, withdrawal,
    }))),
    ...carryovers.map((carryover) => ({
      kind: 'carryover' as const, id: carryover.id, month: carryover.from_month.slice(0, 7), carryover,
    })),
    // A reserve withdrawal (218) is listed in the month it was taken; no month's profit counts it.
    ...reserveWithdrawals.map((withdrawal) => ({
      kind: 'reserveWithdrawal' as const, id: withdrawal.id, month: withdrawal.taken_on.slice(0, 7), withdrawal,
    })),
  ].sort((a, b) => b.month.localeCompare(a.month) || historyCreatedAt(b).localeCompare(historyCreatedAt(a)));

  // The Reserve card's figures, from the reserve ledgers Owner Profit's own read already carries (RES-R06, R07).
  const reserveNow = buildReserveView(ownerMoney.data, { asOf: businessToday });
  const reserveActionsDisabled = loading || !!error || reserveBusy !== null || saving !== null;
  // Everything of the month's profit left outside collected money on each side (OWN-R31): money
  // sitting in collected money is its own pool and is never offered here. Game Club is split over
  // its methods; nothing is offered while collected money is unknown.
  const depositAllPlan = {
    game_club: profitOutside
      ? planGameClubDepositAll(
        methodBreakdown.methods.map((row) => ({ method: row.method, available: profitOutside.methods[row.method] ?? 0 })),
        profitOutside.gameClub,
      )
      : [],
    bar: profitOutside ? wholeSumLimit(profitOutside.bar) : 0,
  };
  const depositAllAmounts: Record<OwnerWithdrawalSource, number> = {
    game_club: depositAllPlan.game_club.reduce((sum, row) => sum + row.amount, 0),
    bar: depositAllPlan.bar,
  };

  /** Puts everything left of the selected month on one side into the reserve. */
  async function handleDepositAll(source: OwnerWithdrawalSource) {
    if (!selectedClubId || reserveBusy || mutationPending.current) return;
    const amount = depositAllAmounts[source];
    if (amount <= 0) return;
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tr('depositAllTitle'),
      description: tr('depositAllConfirm', {
        amount: currency(amount),
        source: tr(`sources.${source}`),
        month: formatYearMonth(form.month, locale),
      }),
      confirmLabel: tr('depositAllButton'),
      tone: 'primary',
    });
    if (!confirmed || loadBeforeConfirm !== currentLoad.current) return;
    const parts = source === 'bar'
      ? [{ method: null, amount: depositAllPlan.bar }]
      : depositAllPlan.game_club;
    mutationPending.current = true;
    setReserveBusy(`all:${source}`);
    try {
      // One deposit per Game Club method, so each keeps its own reserve balance;
      // sent together so the club's group gets a single message. A refused
      // method does not stop the others: the toast names what went in and what did not.
      const { saved, failed } = await requestReserveMoveParts(selectedClubId, {
        kind: 'deposit',
        month: form.month,
        source,
        comment: '',
        parts: parts.map((part) => ({ id: crypto.randomUUID(), method: part.method, amount: part.amount })),
      });
      if (loadBeforeConfirm !== currentLoad.current) return;
      const partLabel = (method: OwnerReserveMethod | null) => (method ? methodLabel(method) : tr(`sources.${source}`));
      if (failed.length === 0) {
        showToast(tr('depositedToast'), 'success');
      } else if (saved.length === 0) {
        showToast(tr(`errors.${failed[0].failure}`), 'error');
      } else {
        showToast(tr('depositAllPartial', {
          saved: saved.map((part) => `${partLabel(part.method)} ${currency(part.amount)}`).join(', '),
          failed: failed.map((part) => `${partLabel(part.method)} — ${tr(`errors.${part.failure}`)}`).join('; '),
        }), 'error');
      }
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } catch {
      showToast(tr('errors.failed'), 'error');
      await loadData({ silent: true });
    } finally {
      mutationPending.current = false;
      setReserveBusy(null);
    }
  }

  const shortages = shortageQuery.data;
  const shortageSummaries = summarizeCashShortages(shortages.shortages, shortages.recoveries);
  const monthShortages = cashShortageTotalsForMonth(shortageSummaries, form.month);

  // Each side's card (OWN-R05): the optional facts are null when they are not shown.
  const sideCards: ProfitSide[] = headlineSources.map((side) => ({
    source: side.source,
    // What was left, less the part of it that sits in collected money (its own pool); the part
    // itself only for whoever may open /collected.
    available: collectedSplit ? collectedSplit[side.source].left : null,
    availablePending: collectedStatus === 'loading',
    collected: collectedSplit ? visibleCollected(collectedSplit[side.source].collected, canSeeCollected) : null,
    earned: side.earned,
    withdrawn: side.withdrawn,
    withdrawnShare: withdrawnShare(side.withdrawn, side.earned),
    reserved: reservedNet(monthReserve.bySource[side.source]),
    lost: monthShortages[side.source].amount > 0 ? monthShortages[side.source].lost : null,
    writeOffs: side.source === 'bar' && writeOffSummary.total.cost > 0 ? writeOffSummary.total.cost : null,
    carried: monthHasCarryovers && side.carried !== 0 ? side.carried : null,
    playstation: side.source === 'game_club' && playstationProfit
      && (playstationProfit.earned !== 0 || playstationProfit.withdrawn !== 0 || playstationProfit.available !== 0)
      ? { withdrawable: playstationWithdrawable, withdrawn: playstationProfit.withdrawn, earned: playstationProfit.earned }
      : null,
  }));

  // One retry for every figure that waits on collected money: whichever read failed (the month's
  // own, which the Collected card also shows, or the bar share's, which only Month profit needs).
  const collectedRetry = {
    retrying: collectedQuery.refreshing || collectedQuery.loading || barShareQuery.refreshing || barShareQuery.loading,
    onRetry: () => {
      if (collectedQuery.error) void collectedQuery.reload();
      if (barShareQuery.error) void barShareQuery.reload();
    },
  };
  // The pool row's Collected card: whoever may open /collected; unknown balances are never shown as zero,
  // and before 169 (no balances to read) the card is left out.
  const collectedHeld = collectedHeldBySide(collectedBalances);
  const collectedPool: CollectedPool | null = !canSeeCollected || !collectedDate
    ? null
    : collectedQuery.loading
      ? { status: 'loading' }
      : collectedQuery.error
        ? { status: 'error', ...collectedRetry }
        : collectedHeld
          ? {
            status: 'ready',
            held: collectedHeld,
            showBar: collectedDate >= BAR_BALANCE_START,
            taken: poolWithdrawalsSupported ? collectedWithdrawnForMonth(withdrawals, form.month) : null,
            heldOn: collectedDate === businessToday ? null : { date: formatDateOnly(collectedDate, locale), month: formatYearMonth(form.month, locale) },
            href: collectedHref(monthBounds),
          }
          : null;
  const employeeNames = Object.fromEntries(shortages.employees.map((employee) => [employee.id, employee.name]));
  const shortageActionsDisabled = loading || !!error || shortageQuery.loading || shortageBusy !== null || saving !== null;
  const recoverValue = parseCurrencyInput(recoverInput);
  const recoverMax = recoverTarget ? recoverableAmount(recoverTarget) : 0;
  const recoverValid = Number.isFinite(recoverValue) && recoverValue > 0 && recoverValue <= recoverMax;

  /** A shortage is an expense in every balance: reload both. */
  async function reloadAfterShortage() {
    await Promise.all([loadData({ silent: true }), shortageQuery.reload({ silent: true })]);
  }

  function openRecover(summary: CashShortageSummary) {
    recoverRequestId.current = null;
    setRecoverError(null);
    setRecoverInput(formatCurrencyInput(recoverableAmount(summary)));
    setRecoverTarget(summary);
  }

  async function handleRecover(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedClubId || !recoverTarget || !recoverValid || shortageBusy) return;
    const operationLoad = currentLoad.current;
    recoverRequestId.current ??= crypto.randomUUID();
    setShortageBusy(recoverTarget.shortage.id);
    setRecoverError(null);
    try {
      const failure = await recoverCashShortage(createClient(), selectedClubId, recoverTarget.shortage.id, recoverRequestId.current, Math.round(recoverValue));
      if (!failure) announceActivity(selectedClubId);
      if (operationLoad !== currentLoad.current) return;
      if (failure) {
        recoverRequestId.current = null;
        setRecoverError(failure);
        return;
      }
      setRecoverTarget(null);
      showToast(tsh('recoveredToast'), 'success');
      await reloadAfterShortage();
    } catch {
      setRecoverError('failed');
    } finally {
      setShortageBusy(null);
    }
  }

  async function handleDeleteShortage(summary: CashShortageSummary) {
    if (!selectedClubId || shortageBusy) return;
    if (summary.recovered > 0) {
      showToast(tsh('errors.has_recoveries'), 'error');
      return;
    }
    const loadBeforeConfirm = currentLoad.current;
    const confirmed = await confirm({
      title: tc('delete'),
      description: tsh('deleteConfirm', {
        amount: currency(Number(summary.shortage.amount)),
        reason: tsh(`reasons.${summary.shortage.reason}`),
      }),
      confirmLabel: tc('delete'),
    });
    if (!confirmed || loadBeforeConfirm !== currentLoad.current) return;
    setShortageBusy(summary.shortage.id);
    try {
      const failure = await deleteCashShortage(createClient(), selectedClubId, summary.shortage.id);
      if (!failure) announceActivity(selectedClubId);
      if (loadBeforeConfirm !== currentLoad.current) return;
      if (failure) {
        showToast(tsh(`errors.${failure}`), 'error');
        await reloadAfterShortage();
        return;
      }
      showToast(tsh('deletedToast'), 'success');
      await reloadAfterShortage();
    } catch {
      showToast(tsh('errors.failed'), 'error');
    } finally {
      setShortageBusy(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        action={(
          <Field label={t('month')} className="sm:w-64">
            <MonthPicker value={form.month} max={currentMonth} onChange={(value) => setField('month', value)} />
          </Field>
        )}
      />

      {error ? (
        <LoadErrorAlert retrying={loading} onRetry={() => void loadData()}>
          {t('loadError')}
        </LoadErrorAlert>
      ) : null}

      {/* After a failed load the balances are unknown, not zero: show only the error. */}
      {!error && (
        <>
          {/* Where the money is: month profit, collected money and the reserve, never added together. */}
          <OwnerMoneyPools
            loading={loading}
            monthLabel={formatYearMonth(form.month, locale)}
            profit={{
              leftToTake: profitOutside?.total ?? null,
              earned: overall.earned,
              withdrawn: overall.withdrawn,
              withdrawnShare: withdrawnShare(overall.withdrawn, overall.earned),
              shares: { game_club: profitOutside?.shares[0] ?? 0, bar: profitOutside?.shares[1] ?? 0 },
              outsideCollected: monthHasCollected,
              collectedError: collectedStatus === 'error' ? collectedRetry : null,
            }}
            collected={collectedPool}
            // While balances load the owner's Reserve card keeps its place (support is known only after the load).
            reserve={isOwner && (loading || reserveSupported) ? {
              sums: reserveNow.sumsHeld,
              // US dollars the club holds now; the reserve keeps them (143).
              dollars: reserveNow.dollarsHeld,
              taken: poolWithdrawalsSupported ? reserveWithdrawnForMonth(reserveWithdrawals, form.month) : null,
            } : null}
          />

          <div className={cn('grid gap-5', isOwner && 'xl:grid-cols-[minmax(0,1fr)_32rem] 2xl:grid-cols-[minmax(0,1fr)_42rem] xl:items-start')}>
            {/* The withdrawal form comes first on small screens and sits in a sticky side column on wide ones. */}
            {isOwner ? (
              loading ? (
                <FormSkeleton className="xl:col-start-2 xl:row-start-1" />
              ) : (
                <Card as="form" onSubmit={handleSubmit} className="h-fit xl:sticky xl:top-20 xl:col-start-2 xl:row-start-1 xl:max-h-[calc(100dvh-6rem)] xl:overflow-y-auto xl:overscroll-contain">
                  <SectionHeading
                    title={t('recordTitle')}
                    description={t('notAnExpense')}
                    className="mb-5"
                  />
                  <div className="space-y-4">
                    {poolWithdrawalsSupported ? (
                      <Field
                        label={t('takenFrom')}
                        hint={pool === 'collected' ? t('poolCollectedHint') : pool === 'reserve' ? t('poolReserveHint') : undefined}
                      >
                        <SegmentedControl label={t('takenFrom')} options={poolOptions} value={pool} onChange={(value) => setField('pool', value)} disabled={loading} />
                      </Field>
                    ) : null}

                    {pool === 'collected' ? (
                      <Field
                        label={t('collectedLine')}
                        required
                        hint={collectedQuery.loading ? tc('loading') : collectedQuery.error ? t('collectedLoadError') : form.line ? (
                          <>
                            {t('availableForLine', { line: lineLabel(form.line) })}:{' '}
                            <span className="font-semibold tabular-nums text-success-600">{currency(withdrawable)}</span>
                          </>
                        ) : t('noLineAvailable')}
                      >
                        <SegmentedControl
                          label={t('collectedLine')}
                          columns="auto"
                          className={cn('grid-cols-2 sm:grid-cols-4 xl:grid-cols-2', collectedLines.length === 3 ? '2xl:grid-cols-3' : collectedLines.length >= 4 && '2xl:grid-cols-4')}
                          value={form.line}
                          onChange={(line) => setField('line', line)}
                          disabled={loading || collectedQuery.loading}
                          options={collectedLines.map((line) => ({
                            value: line,
                            disabled: (collectedLimits[line] ?? 0) <= 0,
                            label: (
                              <span className="flex flex-col items-center py-1 leading-tight">
                                <span className="inline-flex items-center gap-1.5">
                                  {line === BAR_LINE ? <SourcePickerIcon source="bar" /> : <MethodPickerIcon method={line} />}
                                  {lineLabel(line)}
                                </span>
                                <span className="mt-0.5 text-xs font-normal tabular-nums opacity-80">{formatCurrency(collectedLimits[line] ?? 0)}</span>
                              </span>
                            ),
                          }))}
                        />
                      </Field>
                    ) : null}

                    {pool === 'reserve' ? (
                      <p className="text-sm text-gray-600">
                        {poolHoldings.reserve.loading ? tc('loading') : poolHoldings.reserve.error ? t('reserveLoadError') : (
                          <>
                            {t('reserveAvailable')}:{' '}
                            <span className="font-semibold tabular-nums text-success-600">{currency(withdrawable)}</span>
                          </>
                        )}
                      </p>
                    ) : null}

                    {/* Month profit waits for collected money; a failed read offers nothing from it. */}
                    {pool === 'profit' && collectedStatus === 'error' ? (
                      <LoadErrorAlert retrying={collectedRetry.retrying} onRetry={collectedRetry.onRetry}>
                        {t('profitCollectedLoadError')}
                      </LoadErrorAlert>
                    ) : null}

                    {pool === 'profit' ? (
                    <Field
                      label={t('source')}
                      hint={allBlocked || !usesPaymentMethod ? (
                        <>
                          {allBlocked ? <span className="block">{t('allNotWithCollected')}</span> : null}
                          {usesPaymentMethod ? null : limitUnknown ? (collectedStatus === 'loading' ? tc('loading') : null) : (
                            <>
                              {t('availableForSource')}:{' '}
                              <span className="font-semibold tabular-nums text-success-600">{currency(withdrawable)}</span>
                            </>
                          )}
                        </>
                      ) : undefined}
                    >
                      <SegmentedControl label={t('source')} options={sourceOptions} value={form.source} onChange={(source) => setField('source', source)} disabled={loading} />
                    </Field>
                    ) : null}

                    {usesPaymentMethod ? (
                      <Field
                        label={t('paymentMethod')}
                        required
                        hint={limitUnknown ? (collectedStatus === 'loading' ? tc('loading') : undefined) : form.paymentMethod ? (
                          <>
                            {t('availableForMethod', { method: methodLabel(form.paymentMethod) })}:{' '}
                            <span className="font-semibold tabular-nums text-success-600">{currency(withdrawable)}</span>
                          </>
                        ) : t('noMethodAvailable')}
                      >
                        <SegmentedControl
                          label={t('paymentMethod')}
                          columns="auto"
                          className={cn('grid-cols-2 sm:grid-cols-4 xl:grid-cols-2', pickerMethods.length === 3 ? '2xl:grid-cols-3' : pickerMethods.length >= 4 && '2xl:grid-cols-4')}
                          value={form.paymentMethod}
                          onChange={(paymentMethod) => setField('paymentMethod', paymentMethod)}
                          disabled={loading || profitUnknown}
                          options={pickerMethods.map((method) => ({
                            value: method,
                            disabled: profitMethodWithdrawable[method] <= 0,
                            label: (
                              <span className="flex flex-col items-center py-1 leading-tight">
                                <span className="inline-flex items-center gap-1.5">
                                  <MethodPickerIcon method={method} />
                                  {methodLabel(method)}
                                </span>
                                {profitUnknown ? (
                                  collectedStatus === 'loading'
                                    ? <Skeleton className="mt-1 h-3 w-14" />
                                    : <span className="mt-0.5 text-xs font-normal opacity-80">—</span>
                                ) : (
                                  <span className="mt-0.5 text-xs font-normal tabular-nums opacity-80">{formatCurrency(profitMethodWithdrawable[method])}</span>
                                )}
                              </span>
                            ),
                          }))}
                        />
                      </Field>
                    ) : null}

                    <Field
                      label={`${t('amount')} (${tc('currency')})`}
                      htmlFor="withdrawal-amount"
                      required
                      hint={pool === 'profit' && form.source === 'all' ? t(methodsSupported ? 'allAllocationUnassigned' : 'allAllocation') : undefined}
                      error={form.amount && !amountValid && !limitUnknown ? t('exceedsAvailable') : undefined}
                    >
                      <div className="flex gap-2">
                        <CurrencyInput
                          id="withdrawal-amount"
                          required
                          controlSize="lg"
                          className="flex-1"
                          value={form.amount}
                          invalid={Boolean(form.amount) && !amountValid && !limitUnknown}
                          onValueChange={(value) => setField('amount', limitUnknown ? value : clampWithdrawalInput(value, withdrawable))}
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          size="lg"
                          className="shrink-0"
                          disabled={withdrawable <= 0}
                          aria-label={t('takeAllLabel', { amount: currency(withdrawable) })}
                          onClick={() => setField('amount', formatCurrencyInput(withdrawable))}
                        >
                          {t('takeAll')}
                        </Button>
                      </div>
                    </Field>

                    <NoteField
                      guard={note}
                      id="withdrawal-comment"
                      label={t('comment')}
                      value={form.comment}
                      onChange={(value) => setField('comment', value)}
                      placeholder={t('commentPlaceholder')}
                      maxLength={250}
                    />

                    <div className="space-y-2">
                      <Button
                        type="submit"
                        fullWidth
                        disabled={loading || !!error || deletingId !== null || (saving !== null && saving !== 'withdraw') || !amountValid}
                        loading={saving === 'withdraw'}
                        loadingLabel={tc('saving')}
                        icon={<ArrowDownToLine size={18} aria-hidden="true" />}
                      >
                        {amountValid ? t('recordButtonAmount', { amount: currency(amountValue) }) : t('recordButton')}
                      </Button>
                      {carryoversSupported && pool === 'profit' ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            fullWidth
                            disabled={loading || !!error || deletingId !== null || (saving !== null && saving !== 'carry') || !canCarry}
                            loading={saving === 'carry'}
                            loadingLabel={tc('saving')}
                            icon={<CalendarArrowUp size={18} aria-hidden="true" />}
                            onClick={() => void handleCarry()}
                          >
                            {t('carryButtonTo', { month: formatYearMonth(nextYearMonth(form.month), locale) })}
                          </Button>
                          <p className="text-xs leading-5 text-gray-500">
                            {form.source === 'all' ? t('carryChooseSource') : t('carryHint')}
                          </p>
                        </>
                      ) : null}
                      {reserveSupported && pool === 'profit' ? (
                        <>
                          <Field label={tr('depositDate')} hint={tr('depositDateHint')}>
                            <DatePicker
                              ariaLabel={tr('depositDate')}
                              value={depositDate}
                              min={reserveMonthRange.from}
                              max={reserveDateMax}
                              disabled={loading || saving !== null}
                              onChange={setReserveDate}
                            />
                          </Field>
                          <Button
                            type="button"
                            variant="outline"
                            fullWidth
                            disabled={loading || !!error || deletingId !== null || (saving !== null && saving !== 'reserve') || !canReserve}
                            loading={saving === 'reserve'}
                            loadingLabel={tc('saving')}
                            icon={<PiggyBank size={18} aria-hidden="true" />}
                            onClick={() => void handleReserve()}
                          >
                            {canReserve ? tr('depositButtonAmount', { amount: currency(amountValue) }) : tr('depositButton')}
                          </Button>
                          <p className="text-xs leading-5 text-gray-500">
                            {form.source === 'all' ? tr('depositChooseSource') : tr('depositHint')}
                          </p>
                        </>
                      ) : null}
                    </div>
                  </div>
                </Card>
              )
            ) : null}

            <div className="min-w-0 space-y-5 xl:col-start-1 xl:row-start-1">
              {/* Each business on its own, never added together (OWN-R02, OWN-R05). */}
              {/* Two to a row while they fit, one under the other beside the form on wide screens. */}
              <div className="stagger grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
                {sideCards.map((side) => (
                  <ProfitSideCard
                    key={side.source}
                    side={side}
                    loading={loading}
                    href={sideDetailsHref(side.source)}
                    collectedHref={canSeeCollected ? collectedHref(monthBounds) : null}
                    carriedCell={carriedCell}
                  />
                ))}
              </div>

              <Card as="section" padding="none" className="overflow-hidden">
                <CardHeader>
                  <SectionHeading title={t('breakdownTitle')} description={t('clubMethodsBeforeWithdrawals')} />
                </CardHeader>
                {/* What is left here waits for collected money, as the cards above do. */}
                {loading || collectedStatus === 'loading' ? (
                  <TableSkeleton rows={6} columns={5} className="rounded-none border-0 shadow-none" />
                ) : (
                  <DataTable
                    bare
                    dense
                    label={t('breakdownTitle')}
                    minWidth={560}
                    columns={breakdownColumns}
                    data={breakdownRows}
                    keyExtractor={(row) => row.key}
                    onRowClick={(row) => router.push(breakdownHref(row.key))}
                    rowClassName={(row) => (row.nested ? 'bg-gray-50/40' : undefined)}
                  />
                )}
              </Card>

              {/* Six months of one side for context, below the month's breakdown. */}
              {loading ? <OwnerProfitTrendSkeleton /> : (
                <OwnerProfitTrend balancesByMonth={balancesByMonth} month={form.month} currentMonth={currentMonth} onSelectMonth={(month) => setField('month', month)} />
              )}

              {/* Reserve, shortages and write-offs keep their place while loading and say so when they fail. */}
              {isOwner && loading ? (
                <>
                  <ReserveSectionSkeleton />
                  <TableSkeleton rows={2} columns={3} />
                  <TableSkeleton rows={1} columns={3} />
                </>
              ) : null}

              {isOwner && reserveSupported && !loading ? (
                <Card as="section" padding="none" className="overflow-hidden">
                  <ReserveSection
                    depositAllAmounts={depositAllAmounts}
                    monthLabel={formatYearMonth(form.month, locale)}
                    busyId={reserveBusy}
                    disabled={reserveActionsDisabled}
                    onDepositAll={(source) => void handleDepositAll(source)}
                  />
                </Card>
              ) : null}

              {isOwner && !loading && shortageQuery.error ? (
                <LoadErrorAlert retrying={shortageQuery.loading} onRetry={() => void shortageQuery.reload()}>
                  {t('loadError')}
                </LoadErrorAlert>
              ) : isOwner && !loading && shortageQuery.loading ? (
                <TableSkeleton rows={2} columns={3} />
              ) : isOwner && shortages.supported && !loading ? (
                <Card as="section" padding="none" className="overflow-hidden">
                  <CashShortagesSection
                    month={form.month}
                    summaries={shortageSummaries}
                    employeeNames={employeeNames}
                    busyId={shortageBusy}
                    disabled={shortageActionsDisabled}
                    onRecord={() => setShortageFormOpen(true)}
                    onRecover={openRecover}
                    onDelete={(summary) => void handleDeleteShortage(summary)}
                  />
                </Card>
              ) : null}

              {isOwner && !loading && writeOffQuery.error ? (
                <LoadErrorAlert retrying={writeOffQuery.loading} onRetry={() => void writeOffQuery.reload()}>
                  {t('loadError')}
                </LoadErrorAlert>
              ) : isOwner && !loading && writeOffCardLoading ? (
                <TableSkeleton rows={1} columns={3} />
              ) : isOwner && !loading ? (
                <Card as="section" padding="none" className="overflow-hidden">
                  <BarWriteOffsSection month={form.month} currentMonth={currentMonth} summary={writeOffSummary} charges={shortageChargeSummary} />
                </Card>
              ) : null}

              {loading ? (
                <TableSkeleton rows={5} columns={4} />
              ) : (
                <Card as="section" padding="none" id="withdrawal-history" className="h-fit scroll-mt-20 overflow-hidden">
                  <WithdrawalHistory
                    rows={historyRows}
                    currentMonth={currentMonth}
                    withdrawals={withdrawals}
                    reserveWithdrawals={reserveWithdrawals}
                    investments={investments}
                    reserveEntries={reserveEntries}
                    shortages={isOwner && !shortageQuery.loading && !shortageQuery.error ? shortageSummaries : undefined}
                    isOwner={isOwner}
                    deletingId={deletingId}
                    deleteDisabled={loading || !!error || saving !== null || deletingId !== null}
                    methodLabel={methodLabel}
                    deleteLabel={(row) => {
                      if (row.kind === 'reserveWithdrawal') return `${t('pools.reserve')} · ${currency(row.withdrawal.amount)}`;
                      const entry = row.kind === 'withdrawal' ? row.withdrawal : row.carryover;
                      return `${withdrawalSourceLabel(entry)} · ${currency(entry.amount)}`;
                    }}
                    onDelete={(row) => void (row.kind === 'withdrawal'
                      ? handleDelete(row.withdrawal)
                      : row.kind === 'reserveWithdrawal' ? handleDelete(row.withdrawal, true) : handleDeleteCarryover(row.carryover))}
                  />
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      {isOwner && selectedClubId && shortageFormOpen ? (
        <CashShortageModal
            key={form.month}
            clubId={selectedClubId}
            defaultMonth={form.month}
            today={businessToday}
            enabledPaymentMethods={enabledPaymentMethods}
            employees={shortages.employees.filter((employee) => !employee.hidden)}
            onCancel={() => setShortageFormOpen(false)}
            onSaved={async () => {
              setShortageFormOpen(false);
              showToast(tsh('savedToast'), 'success');
              await reloadAfterShortage();
            }}
          />
      ) : null}

      <Modal
        open={recoverTarget !== null}
        onClose={() => (shortageBusy ? undefined : setRecoverTarget(null))}
        locked={shortageBusy !== null}
        title={tsh('recoverTitle')}
        description={recoverTarget?.shortage.employee_id
          ? tsh('recoverDescription', { name: employeeNames[recoverTarget.shortage.employee_id] ?? tsh('removedEmployee') })
          : undefined}
        size="md"
        footer={(
          <div className="flex w-full flex-col-reverse gap-2 short:flex-row short:justify-end short:[&>*]:flex-1 sm:flex-row sm:justify-end sm:short:[&>*]:flex-none">
            <Button type="button" variant="secondary" disabled={shortageBusy !== null} onClick={() => setRecoverTarget(null)}>{tc('cancel')}</Button>
            <Button type="submit" form="shortage-recover-form" disabled={!recoverValid} loading={shortageBusy !== null} loadingLabel={tc('saving')} icon={<Undo2 size={17} aria-hidden="true" />}>
              {tsh('recoverSave')}
            </Button>
          </div>
        )}
      >
        <form id="shortage-recover-form" onSubmit={handleRecover} className="space-y-4">
          <Field
            label={`${tsh('recoverAmount')} (${tc('currency')})`}
            htmlFor="shortage-recover-amount"
            required
            hint={tsh('recoverLeft', { amount: currency(recoverMax) })}
            error={recoverInput && !recoverValid ? tsh('recoverTooLarge', { amount: formatCurrency(recoverMax) }) : undefined}
          >
            <CurrencyInput
              id="shortage-recover-amount"
              controlSize="lg"
              value={recoverInput}
              invalid={Boolean(recoverInput) && !recoverValid}
              onValueChange={setRecoverInput}
            />
          </Field>
          {recoverError ? <InlineAlert variant="danger">{tsh(`errors.${recoverError}`)}</InlineAlert> : null}
        </form>
      </Modal>

      {toastElement}
      {confirmDialog}
      {note.dialog}
    </div>
  );
}

function MethodPickerIcon({ method }: { method: OwnerWithdrawalPaymentMethod }) {
  const Icon = METHOD_ICONS[method];
  return <Icon size={14} aria-hidden="true" />;
}

function SourcePickerIcon({ source }: { source: OwnerWithdrawalSource }) {
  const Icon = SOURCE_ICONS[source];
  return <Icon size={14} aria-hidden="true" />;
}
