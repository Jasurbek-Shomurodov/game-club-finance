'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, CalendarArrowUp, Layers, PiggyBank, TrendingUp, Undo2, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useClub } from '@/components/layout/DashboardShell';
import { useSectionTabs } from '@/components/layout/SectionTabs';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import {
  Badge,
  Button,
  Card,
  CurrencyInput,
  DataTable,
  Field,
  InlineAlert,
  LoadErrorAlert,
  Modal,
  MonthPicker,
  Skeleton,
  DatePicker,
  NoteField,
  PageHeader,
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
import { useOwnerProfit } from '@/lib/useOwnerProfit';
import {
  buildOwnerProfitMonth,
  collectedLineLimits,
  ownerProfitCollected,
  profitWithdrawable as monthProfitWithdrawable,
  type OwnerProfitBreakdownLine,
} from '@/lib/calculations/ownerProfitView';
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
  WITHDRAWAL_POOLS,
  barShareReadDates,
  visibleCollected,
  collectedPartShown,
  collectedHeldBySide,
  collectedWithdrawalDate,
  collectedWithdrawalLines,
  reserveWithdrawalLimit,
  type BarShareReads,
  type WithdrawalPool,
} from '@/lib/calculations/ownerWithdrawalPools';
import { BAR_BALANCE_START, BAR_LINE, type CollectedLine, type CollectionBalances } from '@/lib/calculations/collectedMoney';
import { fetchCollectionBalances } from '@/lib/supabase/moneyCollections';
import { loadBarShareReads } from '@/lib/usecases/moneyWhereabouts';
import {
  OWNER_WITHDRAWAL_PAYMENT_METHODS,
  OWNER_WITHDRAWAL_SOURCES,
  type OwnerReserveMethod,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import { METHOD_ICONS, SOURCE_ICONS } from '@/components/owner-money/profitIcons';
import { useOwnerMoneyLabels } from './useOwnerMoneyLabels';
import { OwnerMoneyPools, type CollectedPool } from './OwnerMoneyPools';
import { MonthCloseBar } from './MonthCloseBar';
import { MonthSummaryCard, type ProfitSide } from './MonthSummaryCard';
import { CashShortagesSection, CashShortagesSectionSkeleton } from './CashShortagesSection';
import { ReserveSection, ReserveSectionSkeleton } from './ReserveSection';
import { BarWriteOffsSection, BarWriteOffsSectionSkeleton, barWriteOffChargeRow } from './BarWriteOffsSection';
import { fetchStockWriteOffRows } from '@/lib/repositories/ownerProfit';
import { useIngredientUnits } from '@/components/bar/useIngredients';
import { parseWriteOffReason, summarizeStockWriteOffs, writeOffChargeCredit, type StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import { EMPTY_SHORTAGE_CHARGE_LEDGER, fetchShortageChargeLedger } from '@/lib/supabase/shortageCharges';
import { fetchMonthClose, MONTH_CLOSE_UNKNOWN } from '@/lib/supabase/monthCloses';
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
import { collectedHref, moneyDetailsHref, ownerProfitHistoryHref, reportsHref } from '@/lib/detailLinks';
import { WithdrawFormSkeleton, lowerRowClassName } from './OwnerProfitSkeleton';

type MoneySource = OwnerWithdrawalSource | 'all';

const PROFIT_SOURCES: readonly MoneySource[] = ['all', ...OWNER_WITHDRAWAL_SOURCES];

/**
 * One line of the Game Club's payment-method list: its figures (`buildOwnerProfitMonth`,
 * OWN-R07) with the label, icon, hint and reserve badge the page gives it.
 */
interface BreakdownRow extends OwnerProfitBreakdownLine {
  label: string;
  hint?: string;
  /** A short reserve badge under the label (the dollars row: "$425 in the reserve"). */
  reserveBadge?: string;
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

export default function MoneyTakenPage() {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  // The month on screen and its history tab (OWN-R64).
  const sectionTabs = useSectionTabs('ownerMoney');
  const { selectedClubId, selectedClub, role, featureAccess, businessDayStartHour, enabledPaymentMethods } = useClub();
  const { showToast, toastElement } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const note = useEntryNoteGuard();
  const businessToday = useBusinessToday(businessDayStartHour);
  const currentMonth = businessToday.slice(0, 7);
  const [saving, setSaving] = useState<'withdraw' | 'carry' | 'reserve' | null>(null);
  /** The withdrawal form is a dialog (OWN-R65), opened from the header or a side's panel. */
  const [withdrawOpen, setWithdrawOpen] = useState(false);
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

  const ownerMoney = useOwnerProfit(selectedClubId, businessToday);
  // Shortages are owner-only (RLS); other roles never load them.
  const loadShortages = useCallback(async (): Promise<CashShortageData> => (
    selectedClubId && isOwner ? fetchCashShortages(createClient(), selectedClubId) : EMPTY_CASH_SHORTAGES
  ), [isOwner, selectedClubId]);
  const shortageQuery = useClubQuery(loadShortages, EMPTY_CASH_SHORTAGES);
  // Only a month that is over can be closed (278); the running one reads nothing.
  const isPastMonth = form.month < currentMonth;
  const loadMonthClose = useMemo(
    () => (selectedClubId && isPastMonth ? async () => fetchMonthClose(createClient(), selectedClubId, form.month) : null),
    [form.month, isPastMonth, selectedClubId],
  );
  const monthCloseQuery = useClubQuery(loadMonthClose, MONTH_CLOSE_UNKNOWN);
  // A closed month takes no shortage, recovery or deletion: the bar above the card says so.
  const isMonthClosed = isPastMonth && monthCloseQuery.data.close !== null;
  // Bar write-offs already sit in bar cost (migration 141); they are listed here
  // so the month's loss is visible beside what the owner can take. Owner-only, like the tool.
  const loadWriteOffs = useCallback(async (): Promise<StockWriteOffCountRow[]> => {
    if (!selectedClubId || !isOwner) return EMPTY_WRITE_OFFS;
    return (await fetchStockWriteOffRows(createClient(), selectedClubId, monthRange(form.month))) ?? EMPTY_WRITE_OFFS;
  }, [form.month, isOwner, selectedClubId]);
  const writeOffQuery = useClubQuery(loadWriteOffs, EMPTY_WRITE_OFFS);
  const ingredientUnits = useIngredientUnits(isOwner ? selectedClubId : null);
  // Only shortage/expired write-offs reach bar cost; older free-text corrections ("other") do not.
  const writeOffSummary = useMemo(() => summarizeStockWriteOffs(
    writeOffQuery.data.filter((row) => parseWriteOffReason(row.adjustment_reason).kind !== 'other'),
    ingredientUnits,
  ), [ingredientUnits, writeOffQuery.data]);
  // What the month's charges took off bar cost (228), from the same rows (OWN-R58).
  const writeOffCredit = useMemo(() => writeOffChargeCredit(writeOffQuery.data), [writeOffQuery.data]);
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
    carryoversSupported,
    methodsSupported,
    reserveSupported,
    poolWithdrawalsSupported,
  } = ownerMoney.data;
  /** Balances failed to load; mutations stay disabled until a successful reload. */
  const { loading, error, reload: loadData } = ownerMoney;
  // A club switch or business-day rollover replaces the loader; a mutation or
  // confirm dialog that started under the previous one is stale.
  const { loadKey } = ownerMoney;
  const currentLoad = useRef(loadKey);
  useEffect(() => {
    currentLoad.current = loadKey;
  }, [loadKey]);

  // The pool choice appears once migration 218 is applied; before it every withdrawal is month profit.
  const pool: WithdrawalPool = poolWithdrawalsSupported ? form.pool : 'profit';
  const usesPaymentMethod = pool === 'profit' && methodsSupported && form.source === 'game_club';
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
  // Collected money on that day (169, 201): the Withdraw dialog's Month profit counts it out, the
  // month card and the method table name it as a part of what is left and the pool row's Collected
  // card shows it (both for whoever may open /collected), and the form's collected lines (owners)
  // read the same balances. What is shown as left to take never waits for it.
  const canSeeCollected = canAccessPath(role, featureAccess, '/collected');
  const loadCollected = useCallback(async (): Promise<CollectionBalances | null> => (
    selectedClubId && collectedDate ? fetchCollectionBalances(createClient(), selectedClubId, collectedDate) : null
  ), [collectedDate, selectedClubId]);
  const collectedQuery = useClubQuery<CollectionBalances | null>(loadCollected, null);
  // The bar's share of its running collected balance (`barCollectedShareForMonth`) also needs what
  // each earlier month could take from Collected (its own withdrawal day's read) and, for a past
  // month, today's balance: read together, in parallel (qa 2026-12-12). Only Month profit's limits
  // and the collected parts wait for these; the Collected card and the collected lines need the
  // month's own read alone.
  // One read per month since December 2026 (`BAR_COLLECTED_START`): a candidate for one RPC later.
  const barShareDates = useMemo(() => barShareReadDates(form.month, businessToday), [businessToday, form.month]);
  const loadBarShare = useMemo(() => {
    if (!selectedClubId || (barShareDates.months.length === 0 && !barShareDates.today)) return null;
    return async (): Promise<BarShareReads> => loadBarShareReads(createClient(), selectedClubId, barShareDates);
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
  const collectedBalances = collectedDate ? collectedQuery.data : null;
  // A withdrawal from Month profit offers only what is NOT in collected money (the owner, 12 Dec
  // 2026): the two pools never offer the same sums. Until collected money is known (the month's
  // own read and the bar share's reads: loading, or one failed) that limit is unknown too; with no
  // collected money to read (before 169) it stays what it was. The left to take on screen holds
  // collected money (the owner, 2 Jan 2027) and does not depend on any of this.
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
  const monthCollected = useMemo(() => ownerProfitCollected({
    status: collectedStatus,
    balances: collectedBalances,
    barReads: barShareReads,
    balancesByMonth,
    month: form.month,
  }), [balancesByMonth, barShareReads, collectedBalances, collectedStatus, form.month]);
  // Every figure of the month, computed once (`buildOwnerProfitMonth`): the side cards, the
  // breakdown, the top line (OWN-R10), the form's limits outside collected money (OWN-R25)
  // and "Put all in". The accounting figures are the month's balance; the database's own
  // limits are unchanged (`availableMoney.ts`).
  const monthView = useMemo(
    () => buildOwnerProfitMonth(ownerMoney.data, { month: form.month, collected: monthCollected }),
    [form.month, monthCollected, ownerMoney.data],
  );
  const {
    dollars: monthDollars,
    hasReserve: monthHasReserve,
    hasCarryovers: monthHasCarryovers,
    methodWithdrawable,
    outside: profitOutside,
    outsideMethodWithdrawable: profitMethodWithdrawable,
    holdsCollected: monthHasCollected,
  } = monthView;
  // Methods switched off for the club stay selectable only while they still hold money.
  const pickerMethods = useMemo(() => OWNER_WITHDRAWAL_PAYMENT_METHODS.filter((method) => (
    method === 'playstation'
    || (enabledPaymentMethods as readonly string[]).includes(method)
    || methodWithdrawable[method] > 0
  )), [enabledPaymentMethods, methodWithdrawable]);
  const collectedLines = useMemo(() => collectedWithdrawalLines(pickerMethods, collectedDate), [pickerMethods, collectedDate]);
  // "All" is one RPC that walks every line against its whole balance (142), or takes Game Club
  // first (withdraw_owner_money_for_month), so it would book collected money as month profit:
  // while some of the month's money is collected it is not offered (Game Club by method or Bar).
  const allBlocked = monthHasCollected;
  /** Month profit is waiting for collected money, or could not count it out: nothing is offered from it. */
  const profitUnknown = profitOutside === null;
  /** Why what is collected is not known, for whatever shows it as a placeholder or a dash; null once it is. */
  const collectedGap = !profitUnknown ? null : collectedStatus === 'loading' ? 'loading' : 'error';
  /**
   * Per collected line: what collected money holds on the day, never more than the month lets the
   * owner take (the database's own limit, 218). The bar is not capped by the month's share: that
   * would strand money collected after an older month closed (qa 2026-12-12).
   */
  const collectedLimits = useMemo(
    () => collectedLineLimits(monthView, collectedLines, collectedBalances),
    [collectedLines, collectedBalances, monthView],
  );
  const reserveLimit = reserveWithdrawalLimit(poolHoldings.reserve.data?.sums ?? 0);
  // The form's one limit: the whole sums the choice can give, rounded down, because the
  // bar can hold a fraction and the database refuses anything above it. Every hint,
  // "All" prefill, clamp, check and button below uses this figure. From month profit it is
  // what is left outside collected money (`monthProfitOutsideCollected`); the database's
  // own limit is unchanged (`availableMoney.ts`).
  const profitWithdrawable = monthProfitWithdrawable(monthView, {
    source: form.source,
    usesPaymentMethod,
    allByMethod,
    paymentMethod: form.paymentMethod,
  });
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
      setWithdrawOpen(false);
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
      setWithdrawOpen(false);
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
      setWithdrawOpen(false);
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
      setWithdrawOpen(false);
      showToast(tr('depositedToast'), 'success');
      await Promise.all([loadData({ silent: true }), reloadHoldings()]);
    } catch {
      if (operationLoad === currentLoad.current) showToast(tr('errors.failed'), 'error');
    } finally {
      mutationPending.current = false;
      setSaving(null);
    }
  }

  const { currency, methodLabel, withdrawalSourceLabel } = useOwnerMoneyLabels();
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
  /** A payment-method row opens the records behind it for the month on screen (OWN-R40). */
  const breakdownHref = (key: string) => {
    if (key === 'method:usd') return reportsHref(monthBounds, { category: 'exchange' });
    if (key === 'method:unassigned') return ownerProfitHistoryHref();
    return sideDetailsHref('game_club');
  };
  // Each line's figures come from the month view (`buildOwnerProfitMonth`, OWN-R07): each row's own
  // whole remaining, and the part of it already collected (`collectedBreakdown`). The side lines are
  // the panels' own figures, so only the Game Club's methods, unassigned and dollars are listed here.
  const breakdownRows: BreakdownRow[] = monthView.breakdown.filter((line) => line.kind !== 'side').map((line) => {
    if (line.kind === 'method' && line.method) return { ...line, label: methodLabel(line.method), icon: METHOD_ICONS[line.method] };
    if (line.kind === 'unassigned') return { ...line, label: t('unassignedMethod'), icon: METHOD_ICONS.unassigned, hint: t('unassignedMethodHint') };
    return {
      ...line,
      label: t('dollars'),
      icon: METHOD_ICONS.usd,
      reserveBadge: t('dollarsHint', { held: formatDollars(monthDollars.heldUsd) }),
    };
  });
  // The collected column follows the remaining one it is a part of, for whoever may open /collected:
  // once some method's money is collected, and while that is not known for a method with money left
  // (placeholders, or dashes after a failed read), so it never goes missing silently.
  const methodCollectedPart = (row: BreakdownRow) => (row.kind === 'method'
    ? collectedPartShown({ left: row.available ?? 0, collected: row.collected, unknown: collectedGap ?? 'error' })
    : null);
  const showCollectedColumn = canSeeCollected && breakdownRows.some((row) => (methodCollectedPart(row) ?? 0) !== 0);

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
      header: tc('paymentMethod'),
      className: 'w-[34%]',
      render: (row) => (
        <span className="flex items-center gap-2 text-gray-700">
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
      ),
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
    {
      key: 'available',
      header: t('monthlyRemaining'),
      align: 'right',
      className: moneyColumnClassName,
      render: (row) => (row.available === null || (row.dashZeros && row.available === 0)
        ? emptyCell
        : amountCell(row.available, cn(
          !row.nested && 'font-semibold',
          metricToneClassName[toneForAmount(row.available)],
        ))),
    },
    ...(showCollectedColumn ? [{
      key: 'collected',
      header: t('collectedColumn'),
      align: 'right' as const,
      className: moneyColumnClassName,
      render: (row: BreakdownRow) => {
        const part = methodCollectedPart(row);
        if (part === 'loading') return <><Skeleton className="ml-auto h-4 w-16" /><span className="sr-only">{tc('loading')}</span></>;
        return part === null || part === 'error' ? emptyCell : amountCell(part, part > 0 ? toneClasses.warning.text : 'text-gray-500');
      },
    }] : []),
  ];

  // The Reserve card's figures, from the reserve ledgers Owner Profit's own read already carries (RES-R06, R07).
  const reserveNow = buildReserveView(ownerMoney.data, { asOf: businessToday });
  const reserveActionsDisabled = loading || !!error || reserveBusy !== null || saving !== null;
  // Everything of the month's profit left outside collected money on each side (OWN-R31): money
  // sitting in collected money is its own pool and is never offered here. Game Club is split over
  // its methods; nothing is offered while collected money is unknown.
  const { plan: depositAllPlan, amounts: depositAllAmounts } = monthView.depositAll;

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

  /** Bar money can be in collected money on the month's day (from 1 December 2026, 230). */
  const barHoldsCollected = collectedDate !== null && collectedDate >= BAR_BALANCE_START;
  // Each side's card (OWN-R05): the month view's figures; the optional facts are null when they are not shown.
  const sideCards: ProfitSide[] = monthView.sideCards.map((side) => ({
    ...side,
    // The part of what is left that is already collected, only for whoever may open /collected;
    // the bar holds none before its collected money starts.
    collected: visibleCollected(collectedPartShown({
      left: side.available,
      collected: side.collected,
      unknown: collectedGap ?? 'error',
      canHold: side.source !== 'bar' || barHoldsCollected,
    }), canSeeCollected),
    lost: monthShortages[side.source].amount > 0 ? monthShortages[side.source].lost : null,
    writeOffs: side.source === 'bar' && writeOffSummary.total.cost > 0 ? writeOffSummary.total.cost : null,
  }));

  // One retry for everything that waits on collected money: whichever read failed (the month's own,
  // which the Collected card also shows, or the bar share's, which the form's Month profit needs).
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
            showBar: barHoldsCollected,
            taken: poolWithdrawalsSupported ? monthView.collectedTaken : null,
            heldOn: collectedDate === businessToday ? null : { date: formatDateOnly(collectedDate, locale), month: formatYearMonth(form.month, locale) },
            href: collectedHref(monthBounds),
          }
          : null;
  const employeeNames = Object.fromEntries(shortages.employees.map((employee) => [employee.id, employee.name]));
  const shortageActionsDisabled = isMonthClosed || loading || !!error || shortageQuery.loading || shortageBusy !== null || saving !== null;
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

  // The Game Club's payment methods with their own figures, under its panel (OWN-R07, OWN-R40).
  const methodsList = !methodsSupported || breakdownRows.length === 0 ? null : loading ? (
    <TableSkeleton bare rows={Math.max(breakdownRows.length, 2)} columns={breakdownColumns.length} />
  ) : (
    <DataTable
      bare
      dense
      label={t('summary.byMethod')}
      minWidth={0}
      columns={breakdownColumns}
      data={breakdownRows}
      keyExtractor={(row) => row.key}
      onRowClick={(row) => router.push(breakdownHref(row.key))}
    />
  );

  /** Opens the withdrawal dialog; a side's panel chooses its side from month profit first. */
  function openWithdraw(source?: OwnerWithdrawalSource) {
    if (source) setForm((current) => ({ ...current, pool: 'profit', source }));
    setWithdrawOpen(true);
  }

  // Reserve, shortages and write-offs: the owner's lower row, three across from xl (fewer when one is not there).
  const showReserveCard = isOwner && (loading || reserveSupported);
  const showShortageCard = isOwner && (loading || shortageQuery.error || shortageQuery.loading || shortages.supported);
  const lowerCount = Number(showReserveCard) + Number(showShortageCard) + Number(isOwner);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('title')}
        tabs={sectionTabs}
        action={(
          <div className="flex w-full items-end gap-2 sm:w-auto">
            <Field label={t('month')} className="min-w-0 flex-1 sm:w-64 sm:flex-none">
              <MonthPicker value={form.month} max={currentMonth} onChange={(value) => setField('month', value)} />
            </Field>
            {/* The page's one primary action: the withdrawal dialog (owners only, OWN-R04, OWN-R65). */}
            {isOwner ? (
              <Button
                type="button"
                className="shrink-0"
                disabled={!!error}
                icon={<ArrowDownToLine size={17} aria-hidden="true" />}
                onClick={() => openWithdraw()}
              >
                {t('summary.withdraw')}
              </Button>
            ) : null}
          </div>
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
          {isPastMonth && selectedClubId ? (
            <MonthCloseBar
              clubId={selectedClubId}
              clubName={[selectedClub?.name, selectedClub?.address].filter(Boolean).join(', ')}
              month={form.month}
              isOwner={isOwner}
              query={monthCloseQuery}
              left={{ game_club: monthView.sides.game_club.available, bar: monthView.sides.bar.available }}
              disabled={loading}
              showToast={showToast}
            />
          ) : null}

          {/* The month: both sides' left to take once, then each side's flow (OWN-R01, OWN-R65). */}
          <MonthSummaryCard
            loading={loading}
            monthLabel={formatYearMonth(form.month, locale)}
            profit={monthView.profitPool}
            // One retry on the page: the Collected money tiles show it when their own read failed.
            collectedRetry={canSeeCollected && collectedStatus === 'error' && collectedPool?.status !== 'error' ? collectedRetry : null}
            sides={sideCards}
            sideHref={sideDetailsHref}
            collectedHref={canSeeCollected ? collectedHref(monthBounds) : null}
            carriedCell={carriedCell}
            methods={methodsList}
            onWithdraw={isOwner ? openWithdraw : null}
          />

          {/* Where the money is now: collected money and the reserve, never added together (OWN-R61). */}
          <OwnerMoneyPools
            loading={loading}
            monthLabel={formatYearMonth(form.month, locale)}
            collected={collectedPool}
            // While balances load the owner's Reserve tiles keep their place (support is known only after the load).
            reserve={showReserveCard ? {
              sums: reserveNow.sumsHeld,
              // US dollars the club holds now; the reserve keeps them (143).
              dollars: reserveNow.dollarsHeld,
              taken: poolWithdrawalsSupported ? monthView.reserveTaken : null,
            } : null}
          />

          {/* The month's other moves: reserve, shortages and write-offs keep their place while loading and say so when they fail. */}
          {isOwner ? (
            <div className={lowerRowClassName(lowerCount)}>
              {loading ? (
                <ReserveSectionSkeleton />
              ) : reserveSupported ? (
                <Card as="section" padding="none" className="h-full overflow-hidden">
                  <ReserveSection
                    depositAllAmounts={depositAllAmounts}
                    amountsUnknown={collectedGap}
                    monthLabel={formatYearMonth(form.month, locale)}
                    busyId={reserveBusy}
                    disabled={reserveActionsDisabled}
                    onDepositAll={(source) => void handleDepositAll(source)}
                  />
                </Card>
              ) : null}

              {loading ? (
                <CashShortagesSectionSkeleton />
              ) : shortageQuery.error ? (
                <LoadErrorAlert retrying={shortageQuery.loading} onRetry={() => void shortageQuery.reload()}>
                  {t('loadError')}
                </LoadErrorAlert>
              ) : shortageQuery.loading ? (
                <CashShortagesSectionSkeleton />
              ) : shortages.supported ? (
                <Card as="section" padding="none" className="h-full overflow-hidden">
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

              {loading || writeOffCardLoading ? (
                <BarWriteOffsSectionSkeleton />
              ) : writeOffQuery.error ? (
                <LoadErrorAlert retrying={writeOffQuery.loading} onRetry={() => void writeOffQuery.reload()}>
                  {t('loadError')}
                </LoadErrorAlert>
              ) : (
                <Card as="section" padding="none" className="h-full overflow-hidden">
                  <BarWriteOffsSection month={form.month} currentMonth={currentMonth} summary={writeOffSummary} charges={shortageChargeSummary} chargeCredit={writeOffCredit} />
                </Card>
              )}
            </div>
          ) : null}
        </>
      )}

      {/* One withdrawal form, in a dialog (a bottom sheet on phones); its choices stay between openings (OWN-R65). */}
      {isOwner ? (
        <Modal
          open={withdrawOpen}
          onClose={() => setWithdrawOpen(false)}
          locked={saving !== null}
          size="lg"
          title={t('recordTitle')}
          description={t('summary.dialogNote', { month: formatYearMonth(form.month, locale) })}
          footer={(
            <div className="flex w-full flex-col-reverse gap-2 short:flex-row short:justify-end short:[&>*]:flex-1 sm:flex-row sm:justify-end sm:short:[&>*]:flex-none">
              <Button type="button" variant="secondary" disabled={saving !== null} onClick={() => setWithdrawOpen(false)}>{tc('cancel')}</Button>
              <Button
                type="submit"
                form="owner-withdrawal-form"
                disabled={loading || !!error || (saving !== null && saving !== 'withdraw') || !amountValid}
                loading={saving === 'withdraw'}
                loadingLabel={tc('saving')}
                icon={<ArrowDownToLine size={18} aria-hidden="true" />}
              >
                {amountValid ? t('recordButtonAmount', { amount: currency(amountValue) }) : t('recordButton')}
              </Button>
            </div>
          )}
        >
          {loading ? <WithdrawFormSkeleton /> : (
            <form id="owner-withdrawal-form" onSubmit={handleSubmit}>
        <div className="space-y-4">
          {poolWithdrawalsSupported ? (
            <Field
              label={t('takenFrom')}
              hint={pool === 'collected' ? t('poolCollectedHint') : pool === 'reserve' ? t('poolReserveHint') : monthHasCollected ? t('poolProfitHint') : undefined}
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
                className={cn('grid-cols-2', collectedLines.length === 3 ? 'sm:grid-cols-3' : collectedLines.length >= 4 && 'sm:grid-cols-4')}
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
              ) : t(monthHasCollected ? 'noMethodNotCollected' : 'noMethodAvailable')}
            >
              <SegmentedControl
                label={t('paymentMethod')}
                columns="auto"
                className={cn('grid-cols-2', pickerMethods.length === 3 ? 'sm:grid-cols-3' : pickerMethods.length >= 4 && 'sm:grid-cols-4')}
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

          <div className="space-y-2 border-t border-gray-100 pt-4">
            {carryoversSupported && pool === 'profit' ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  fullWidth
                  disabled={loading || !!error || (saving !== null && saving !== 'carry') || !canCarry}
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
                  disabled={loading || !!error || (saving !== null && saving !== 'reserve') || !canReserve}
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
            </form>
          )}
        </Modal>
      ) : null}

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
