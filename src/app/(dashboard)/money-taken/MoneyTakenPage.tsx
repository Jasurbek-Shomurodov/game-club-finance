'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, CalendarArrowUp, ChevronRight, HandCoins, Layers, PackageMinus, PiggyBank, TriangleAlert, TrendingUp, Undo2, Wallet, type LucideIcon } from 'lucide-react';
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
  DatePicker,
  NoteField,
  PageHeader,
  SectionHeading,
  SegmentedControl,
  Skeleton,
  StatTile,
  TableSkeleton,
  TappableSurface,
  metricToneClassName,
  toneClasses,
  toneForAmount,
  useConfirm,
  useEntryNoteGuard,
  useToast,
  type DataTableColumn,
} from '@/components/PresentationFoundation';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/client';
import { announceActivity } from '@/lib/activityNotices';
import { EMPTY_OWNER_MONEY, fetchOwnerMoney, type OwnerMoneyData } from '@/lib/supabase/ownerMoney';
import {
  allSourcesWithdrawable,
  availableForPaymentMethod,
  carryoversForMonth,
  gameClubWithdrawalsByMethod,
  ownerLeftToTake,
} from '@/lib/calculations/ownerProfitSnapshot';
import { isNoteRequiredError } from '@/lib/entryNote';
import { clampWithdrawalInput, wholeSumLimit } from '@/lib/withdrawalInput';
import { isMissingDatabaseFunction } from '@/lib/supabase/errors';
import { emptyMoneyLeftByPaymentMethod } from '@/lib/calculations/dashboardMetrics';
import { dollarsForMonth } from '@/lib/calculations/moneyExchanges';
import {
  formatCurrency,
  formatCurrencyInput,
  parseCurrencyInput,
  formatYearMonth, formatDollars } from '@/lib/formatters';
import { monthRange, nextYearMonth } from '@/lib/utils';
import { useBusinessToday } from '@/lib/useBusinessToday';
import { useBusinessRollover } from '@/lib/useBusinessPeriod';
import { useClubQuery } from '@/lib/useClubQuery';
import { useMoneySourceHoldings } from '@/lib/useMoneySourceHoldings';
import {
  WITHDRAWAL_POOLS,
  collectedWithdrawalDate,
  collectedWithdrawalLimit,
  collectedWithdrawalLines,
  reserveWithdrawalLimit,
  type WithdrawalPool,
} from '@/lib/calculations/ownerWithdrawalPools';
import { BAR_LINE, type CollectedLine } from '@/lib/calculations/collectedMoney';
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
import { SIDE_ICONS } from '@/components/sideIcons';
import { METHOD_ICONS, SOURCE_ICONS, SOURCE_TINTS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { WithdrawalHistory, historyCreatedAt, type HistoryRow } from './WithdrawalHistory';
import { CashShortagesSection } from './CashShortagesSection';
import { ReserveSection, ReserveSectionSkeleton } from './ReserveSection';
import { BarWriteOffsSection, barWriteOffChargeRow } from './BarWriteOffsSection';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { parseWriteOffReason, summarizeStockWriteOffs, type StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import { EMPTY_SHORTAGE_CHARGE_LEDGER, fetchShortageChargeLedger } from '@/lib/supabase/shortageCharges';
import { planGameClubDepositAll, reserveBalances, reserveForMonth, reservedNet } from '@/lib/calculations/ownerReserve';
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
import { moneyDetailsHref, reportsHref } from '@/lib/detailLinks';
import { formatPercentShare } from '@/components/charts/chartFormat';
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

/** Colour keys tying the split bar to its rows below. */
const SPLIT_DOTS: Record<string, string> = {
  withdrawn: toneClasses.bar.solid,
  reserved: toneClasses.reserve.solid,
};

/**
 * One side's month as a bar: what was withdrawn, what went into the reserve
 * and what is still left to take. The figures themselves are in the rows
 * below; the bar shows their proportions at a glance.
 */
function ProfitSplitBar({ withdrawn, reserved, left, label }: { withdrawn: number; reserved: number; left: number; label: string }) {
  const parts = [
    { key: 'withdrawn', value: withdrawn, className: toneClasses.bar.solid },
    { key: 'reserved', value: reserved, className: toneClasses.reserve.solid },
    { key: 'left', value: left, className: toneClasses.success.solid },
  ].filter((part) => part.value > 0);
  const whole = parts.reduce((sum, part) => sum + part.value, 0);
  if (!whole) return null;
  return (
    <div role="img" aria-label={label} className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-gray-100">
      {parts.map((part) => (
        <span key={part.key} className={cn('grow-x h-full transition-[width] duration-300 first:rounded-l-full last:rounded-r-full motion-reduce:transition-none', part.className)} style={{ width: `${(part.value / whole) * 100}%` }} />
      ))}
    </div>
  );
}

/** Withdrawn as a share of what was earned, 0-1, never above the whole. */
function withdrawnShare(withdrawn: number, earned: number) {
  return earned > 0 ? Math.min(1, withdrawn / earned) : 0;
}

export default function MoneyTakenPage() {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const { selectedClubId, role, businessDayStartHour, enabledPaymentMethods } = useClub();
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

  const sourceAvailable = useMemo(() => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(form.month)) return 0;

    const availableForMonth = balancesByMonth[form.month];
    if (!availableForMonth) return 0;
    const gameClubAvailable = Math.max(0, availableForMonth.gameClub.available);
    const barAvailable = Math.max(0, availableForMonth.bar.available);
    // "All" is one RPC call that takes Game Club first, then Bar, never overdrawing
    // either: its cap is the sum of the two independent positive balances. This is
    // a withdrawal limit only, not a combined club + bar figure shown to anyone.
    const sourceBalance = form.source === 'all'
      ? gameClubAvailable + barAvailable
      : form.source === 'bar'
        ? barAvailable
        : gameClubAvailable;

    return Math.max(0, sourceBalance);
  }, [balancesByMonth, form.month, form.source]);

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
  const poolHoldings = useMoneySourceHoldings({
    clubId: selectedClubId,
    date: collectedDate ?? businessToday,
    isOwner,
    enabled: isOwner && pool !== 'profit',
  });
  const collectedLines = useMemo(() => collectedWithdrawalLines(pickerMethods, collectedDate), [pickerMethods, collectedDate]);
  const collectedBalances = collectedDate ? poolHoldings.collected.data : null;
  const barMonthLeft = monthlyBalance?.bar.available ?? 0;
  /** Per collected line: what collected money holds on the day, never more than the month lets the owner take. */
  const collectedLimits = useMemo(() => Object.fromEntries(collectedLines.map((line) => [
    line,
    collectedWithdrawalLimit(line, collectedBalances, { methods: methodAvailable, bar: barMonthLeft }),
  ])) as Partial<Record<CollectedLine, number>>, [collectedLines, collectedBalances, methodAvailable, barMonthLeft]);
  const reserveLimit = reserveWithdrawalLimit(poolHoldings.reserve.data?.sums ?? 0);
  // The form's one limit: the whole sums the choice can give, rounded down, because the
  // bar can hold a fraction and the database refuses anything above it. Every hint,
  // "All" prefill, clamp, check and button below uses this figure.
  const withdrawable = wholeSumLimit(pool === 'collected'
    ? (form.line ? collectedLimits[form.line] ?? 0 : 0)
    : pool === 'reserve'
      ? reserveLimit
      : usesPaymentMethod
    ? (form.paymentMethod ? methodAvailable[form.paymentMethod] : 0)
    : allByMethod
      ? allSourcesWithdrawable(
        Object.values(methodAvailable),
        monthlyBalance?.gameClub.available ?? 0,
        monthlyBalance?.bar.available ?? 0,
      )
      : sourceAvailable);

  useEffect(() => {
    if (!usesPaymentMethod) return;
    setForm((current) => {
      if (current.paymentMethod && methodWithdrawable[current.paymentMethod] > 0) return current;
      const next = OWNER_WITHDRAWAL_PAYMENT_METHODS.find((method) => methodWithdrawable[method] > 0) ?? '';
      return next === current.paymentMethod ? current : { ...current, paymentMethod: next };
    });
  }, [methodWithdrawable, usesPaymentMethod]);

  // A collected line with nothing to give is never kept selected.
  useEffect(() => {
    if (pool !== 'collected') return;
    setForm((current) => {
      if (current.line && (collectedLimits[current.line] ?? 0) > 0) return current;
      const next = collectedLines.find((line) => (collectedLimits[line] ?? 0) > 0) ?? '';
      return next === current.line ? current : { ...current, line: next };
    });
  }, [collectedLimits, collectedLines, pool]);

  useEffect(() => {
    setForm((current) => {
      const amount = clampWithdrawalInput(current.amount, withdrawable);
      return amount === current.amount ? current : { ...current, amount };
    });
  }, [withdrawable]);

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
  // left is what "All" lets the owner take: each side from zero, and the Game
  // Club's part limited to what its payment methods hold when it is taken by method.
  const leftToTake = ownerLeftToTake({
    gameClub: monthlyBalance?.gameClub.available ?? 0,
    bar: monthlyBalance?.bar.available ?? 0,
    gameClubMethods: methodsSupported ? Object.values(methodAvailable) : null,
  });
  const overall = headlineSources.reduce(
    (sum, side) => ({ ...sum, earned: sum.earned + side.earned, withdrawn: sum.withdrawn + side.withdrawn }),
    { earned: 0, withdrawn: 0, available: leftToTake.total },
  );
  // The PlayStation card shows what the form lets the owner take from it: capped by Game Club money.
  const playstationWithdrawable = methodWithdrawable.playstation ?? 0;
  const amountValue = parseCurrencyInput(form.amount);
  const amountValid = Number.isFinite(amountValue) && amountValue > 0 && amountValue <= withdrawable;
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
    if (mutationPending.current || loading || error) return;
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
    mutationPending.current = true;
    setSaving('withdraw');
    try {
      const supabase = createClient();
      const rpcName = usesPaymentMethod
        ? 'withdraw_owner_game_club_money_by_method'
        : allByMethod ? 'withdraw_owner_money_all_by_method' : 'withdraw_owner_money_for_month';
      const { error: insertError } = usesPaymentMethod
        ? await supabase.rpc(rpcName, {
          p_club_id: selectedClubId,
          p_period_month: `${form.month}-01`,
          p_payment_method: form.paymentMethod,
          p_amount: amount,
          p_comment: form.comment.trim() || null,
        })
        : allByMethod
          ? await supabase.rpc(rpcName, {
            p_club_id: selectedClubId,
            p_period_month: `${form.month}-01`,
            p_amount: amount,
            p_comment: form.comment.trim() || null,
          })
          : await supabase.rpc(rpcName, {
            p_club_id: selectedClubId,
            p_period_month: `${form.month}-01`,
            p_source: form.source,
            p_amount: amount,
            p_comment: form.comment.trim() || null,
          });

      // Saved even when the club changed meanwhile; the notice is for the club it was saved in.
      if (!insertError) announceActivity(selectedClubId);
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
    if (!selectedClubId) return;
    const operationLoad = currentLoad.current;
    mutationPending.current = true;
    setSaving('withdraw');
    const rpcName = pool === 'collected' ? 'withdraw_owner_money_from_collected' : 'withdraw_owner_money_from_reserve';
    try {
      const supabase = createClient();
      const comment = form.comment.trim() || null;
      const { error: insertError } = pool === 'collected'
        ? await supabase.rpc(rpcName, {
          p_club_id: selectedClubId,
          p_period_month: `${form.month}-01`,
          p_payment_method: form.line,
          p_amount: amount,
          p_comment: comment,
          p_date: collectedDate,
        })
        : await supabase.rpc(rpcName, { p_club_id: selectedClubId, p_amount: amount, p_comment: comment });

      if (!insertError) announceActivity(selectedClubId);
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
        await Promise.all([loadData({ silent: true }), poolHoldings.reload({ silent: true })]);
        return;
      }

      setForm((current) => ({ ...current, comment: '', amount: '' }));
      note.reset();
      showToast(t('saved'), 'success');
      await Promise.all([loadData({ silent: true }), poolHoldings.reload({ silent: true })]);
    } catch {
      if (operationLoad !== currentLoad.current) return;
      showToast(t('saveError'), 'error');
      await Promise.all([loadData({ silent: true }), poolHoldings.reload({ silent: true })]);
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
      if (failure) {
        showToast(tr(`errors.${failure}`), 'error');
        await loadData({ silent: true });
        return;
      }
      setForm((current) => ({ ...current, comment: '', amount: '' }));
      note.reset();
      showToast(tr('depositedToast'), 'success');
      await loadData({ silent: true });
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
      await Promise.all([loadData({ silent: true }), poolHoldings.reload({ silent: true })]);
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
    return { value: source, label: t(`sources.${source}`), icon: <Icon size={16} aria-hidden="true" /> };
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
  const breakdownRows: BreakdownRow[] = [
    {
      key: 'game_club',
      label: t('sources.game_club'),
      icon: SOURCE_ICONS.game_club,
      earned: monthlyBalance?.gameClub.earned ?? 0,
      carried: monthCarried.bySource.game_club,
      reserved: reservedNet(monthReserve.bySource.game_club),
      withdrawn: monthlyBalance?.gameClub.withdrawn ?? 0,
      available: monthlyBalance?.gameClub.available ?? 0,
    },
    ...methodBreakdown.methods.map((row) => ({
      key: `method:${row.method}`,
      label: methodLabel(row.method),
      icon: METHOD_ICONS[row.method],
      earned: row.earned,
      carried: row.carried,
      reserved: row.reserved,
      withdrawn: row.withdrawn,
      available: row.available,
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
      available: monthlyBalance?.bar.available ?? 0,
    },
  ];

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
  const extraColumns = Number(monthHasCarryovers) + Number(monthHasReserve);
  const moneyColumnClassName = extraColumns === 2 ? 'w-[13%]' : extraColumns === 1 ? 'w-[16.5%]' : 'w-[22%]';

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

  const reserveHeld = reserveBalances(reserveEntries, reserveExpenses, reserveWithdrawals);
  const reserveActionsDisabled = loading || !!error || reserveBusy !== null || saving !== null;
  // Everything still left of the month on each side; Game Club is split over its methods.
  const depositAllPlan = {
    game_club: planGameClubDepositAll(methodBreakdown.methods, monthlyBalance?.gameClub.available ?? 0),
    bar: wholeSumLimit(monthlyBalance?.bar.available ?? 0),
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
      await loadData({ silent: true });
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
          {/* What the owner can still take out this month: both businesses together, then each one. */}
          <Card as="section" padding="lg" aria-labelledby="owner-profit-headline">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
              <div className="min-w-0">
                <p id="owner-profit-headline" className="flex items-center gap-2 text-sm font-medium text-gray-500">
                  <Wallet size={15} aria-hidden="true" className="shrink-0" />
                  <span>{t('hero.leftToTake', { month: formatYearMonth(form.month, locale) })}</span>
                </p>
                {loading ? (
                  <div className="mt-3" role="status" aria-label={tc('loading')}>
                    <Skeleton className="h-12 w-64 max-w-full" />
                  </div>
                ) : (
                  <p className={cn('mt-2 break-words text-4xl font-bold leading-none tracking-tight tabular-nums sm:text-5xl', metricToneClassName[toneForAmount(overall.available)])}>
                    {formatCurrency(overall.available)}
                    <span className="ml-2 text-base font-medium tracking-normal text-gray-500">{tc('currency')}</span>
                  </p>
                )}
              </div>

              {/* Earned and withdrawn for both businesses. No page shows the two sides' cash earned
                  together, so Earned stays plain (each side's card links to its own); Withdrawn opens the history. */}
              <div className="grid gap-3 sm:grid-cols-2 lg:min-w-96">
                <StatTile
                  variant="soft"
                  icon={TrendingUp}
                  label={t('hero.earned')}
                  value={loading ? '—' : formatCurrency(overall.earned)}
                  unit={loading ? undefined : tc('currency')}
                />
                <StatTile
                  variant="soft"
                  href="#withdrawal-history"
                  icon={HandCoins}
                  label={loading ? t('hero.withdrawn') : `${t('hero.withdrawn')} · ${formatPercentShare(withdrawnShare(overall.withdrawn, overall.earned), locale)}`}
                  value={loading ? '—' : formatCurrency(overall.withdrawn)}
                  unit={loading ? undefined : tc('currency')}
                />
              </div>
            </div>

            {/* How the amount left splits between the two businesses. */}
            {!loading && overall.available > 0 ? (
              <div className="mt-5">
                <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                  {headlineSources.map((side, index) => (
                    leftToTake.shares[index] > 0 ? (
                      <div
                        key={side.source}
                        className={cn('grow-x h-full transition-[width] duration-300 motion-reduce:transition-none', SOURCE_TINTS[side.source].bar)}
                        style={{ width: `${leftToTake.shares[index] * 100}%` }}
                      />
                    ) : null
                  ))}
                </div>
                <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
                  {headlineSources.map((side, index) => (
                    <li key={side.source} className="flex items-center gap-1.5">
                      <span className={cn('h-2 w-2 shrink-0 rounded-full', SOURCE_TINTS[side.source].dot)} aria-hidden="true" />
                      {t(`sources.${side.source}`)}
                      <span className="font-medium tabular-nums text-gray-700">
                        {formatPercentShare(leftToTake.shares[index], locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="mt-6 grid gap-3 md:grid-cols-2">
              {headlineSources.map((side) => {
                const SourceIcon = SOURCE_ICONS[side.source];
                const reserved = reservedNet(monthReserve.bySource[side.source]);
                const facts: { key: string; icon: LucideIcon; iconClassName: string; label: string; value: React.ReactNode }[] = [
                  {
                    key: 'earned',
                    icon: TrendingUp,
                    iconClassName: 'text-gray-500',
                    label: t('hero.earned'),
                    value: <span className="tabular-nums text-gray-900">{formatCurrency(side.earned)}</span>,
                  },
                  {
                    key: 'withdrawn',
                    icon: HandCoins,
                    iconClassName: 'text-gray-500',
                    label: t('hero.withdrawn'),
                    value: (
                      <span className="tabular-nums text-gray-900">
                        {formatCurrency(side.withdrawn)}
                        <span className="ml-1.5 text-xs font-normal text-gray-500">{formatPercentShare(withdrawnShare(side.withdrawn, side.earned), locale)}</span>
                      </span>
                    ),
                  },
                ];
                if (reserved !== 0) {
                  facts.push({
                    key: 'reserved',
                    icon: PiggyBank,
                    iconClassName: 'text-purple-500',
                    label: t('hero.reserved'),
                    value: <span className={cn('tabular-nums', toneClasses.reserve.text)}>{formatCurrency(reserved)}</span>,
                  });
                }
                if (monthShortages[side.source].amount > 0) {
                  facts.push({
                    key: 'lost',
                    icon: TriangleAlert,
                    iconClassName: 'text-danger-500',
                    label: t('hero.lost'),
                    value: <span className="tabular-nums text-danger-600">{formatCurrency(monthShortages[side.source].lost)}</span>,
                  });
                }
                if (side.source === 'bar' && writeOffSummary.total.cost > 0) {
                  facts.push({
                    key: 'writeOffs',
                    icon: PackageMinus,
                    iconClassName: 'text-danger-500',
                    label: t('heroWriteOffs'),
                    value: <span className="tabular-nums text-danger-600">{formatCurrency(writeOffSummary.total.cost)}</span>,
                  });
                }
                if (monthHasCarryovers && side.carried !== 0) {
                  facts.push({
                    key: 'carried',
                    icon: CalendarArrowUp,
                    iconClassName: 'text-gray-500',
                    label: t('carriedColumn'),
                    value: carriedCell(side.carried),
                  });
                }
                return (
                  <TappableSurface
                    key={side.source}
                    href={sideDetailsHref(side.source)}
                    chevron={false}
                    className="min-w-0 rounded-2xl border border-gray-100 bg-gray-50/40 p-4 hover:bg-gray-50"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <IconChip icon={SourceIcon} tone={SOURCE_TONES[side.source]} />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-gray-900">{t(`sources.${side.source}`)}</p>
                          <p className="flex items-center gap-1.5 text-xs text-gray-500">{t('hero.leftToTakeShort')}<span aria-hidden="true" className="h-2 w-2 rounded-sm bg-success-500" /></p>
                        </div>
                      </div>
                      <ChevronRight size={16} aria-hidden="true" className="mt-1 shrink-0 text-gray-300 group-hover:text-gray-500" />
                    </div>

                    {loading ? (
                      <div className="mt-4 space-y-3" role="status" aria-label={tc('loading')}>
                        <Skeleton className="h-8 w-40 max-w-full" />
                        <Skeleton className="h-2 w-full rounded-full bg-gray-100" />
                        <Skeleton className="h-4 w-full bg-gray-100" />
                        <Skeleton className="h-4 w-full bg-gray-100" />
                      </div>
                    ) : (
                      <>
                        <p className={cn('mt-4 break-words text-3xl font-bold leading-none tracking-tight tabular-nums', metricToneClassName[toneForAmount(side.available)])}>
                          {formatCurrency(side.available)}
                          <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
                        </p>
                        <ProfitSplitBar
                          withdrawn={side.withdrawn}
                          reserved={Math.max(0, reserved)}
                          left={Math.max(0, side.available)}
                          label={`${t('hero.withdrawn')} ${formatCurrency(side.withdrawn)}, ${t('hero.reserved')} ${formatCurrency(Math.max(0, reserved))}, ${t('hero.leftToTakeShort')} ${formatCurrency(Math.max(0, side.available))}`}
                        />
                        <dl className="mt-4 divide-y divide-gray-100 border-t border-gray-100 text-sm">
                          {facts.map((fact) => {
                            const FactIcon = fact.icon;
                            const dot = SPLIT_DOTS[fact.key];
                            return (
                              <div key={fact.key} className="flex items-center justify-between gap-3 py-2">
                                <dt className="flex min-w-0 items-center gap-2 text-gray-500">
                                  <FactIcon size={14} aria-hidden="true" className={cn('shrink-0', fact.iconClassName)} />
                                  <span className="truncate">{fact.label}</span>
                                  {dot && <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-sm', dot)} />}
                                </dt>
                                <dd className="whitespace-nowrap font-semibold">{fact.value}</dd>
                              </div>
                            );
                          })}
                        </dl>

                        {/* PlayStation money is part of Game Club profit, so it sits inside its card. */}
                        {side.source === 'game_club' && playstationProfit
                          && (playstationProfit.earned !== 0 || playstationProfit.withdrawn !== 0 || playstationProfit.available !== 0) ? (
                          <div className={cn('mt-2 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5', toneClasses.playstation.surface)}>
                            <div className="flex min-w-0 items-center gap-2">
                              <IconChip icon={SIDE_ICONS.playstation} tone="playstation" size="sm" />
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-gray-900">{t('playstation')}</p>
                                <p className="hyphens-auto break-words text-xs text-gray-500">
                                  {t('hero.playstationTaken', {
                                    withdrawn: formatCurrency(playstationProfit.withdrawn),
                                    earned: formatCurrency(playstationProfit.earned),
                                  })}
                                </p>
                              </div>
                            </div>
                            <p className={cn('whitespace-nowrap text-base font-bold tabular-nums', metricToneClassName[toneForAmount(playstationWithdrawable)])}>
                              {formatCurrency(playstationWithdrawable)}
                            </p>
                          </div>
                        ) : null}
                      </>
                    )}
                  </TappableSurface>
                );
              })}
            </div>
          </Card>

          {loading ? <OwnerProfitTrendSkeleton /> : (
            <OwnerProfitTrend balancesByMonth={balancesByMonth} month={form.month} currentMonth={currentMonth} onSelectMonth={(month) => setField('month', month)} />
          )}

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
                        hint={poolHoldings.collected.loading ? tc('loading') : poolHoldings.collected.error ? t('collectedLoadError') : form.line ? (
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
                          disabled={loading || poolHoldings.collected.loading}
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

                    {pool === 'profit' ? (
                    <Field
                      label={t('source')}
                      hint={usesPaymentMethod ? undefined : (
                        <>
                          {t('availableForSource')}:{' '}
                          <span className="font-semibold tabular-nums text-success-600">{currency(withdrawable)}</span>
                        </>
                      )}
                    >
                      <SegmentedControl label={t('source')} options={sourceOptions} value={form.source} onChange={(source) => setField('source', source)} disabled={loading} />
                    </Field>
                    ) : null}

                    {usesPaymentMethod ? (
                      <Field
                        label={t('paymentMethod')}
                        required
                        hint={form.paymentMethod ? (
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
                          disabled={loading}
                          options={pickerMethods.map((method) => ({
                            value: method,
                            disabled: methodWithdrawable[method] <= 0,
                            label: (
                              <span className="flex flex-col items-center py-1 leading-tight">
                                <span className="inline-flex items-center gap-1.5">
                                  <MethodPickerIcon method={method} />
                                  {methodLabel(method)}
                                </span>
                                <span className="mt-0.5 text-xs font-normal tabular-nums opacity-80">{formatCurrency(methodWithdrawable[method])}</span>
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
                      error={form.amount && !amountValid ? t('exceedsAvailable') : undefined}
                    >
                      <div className="flex gap-2">
                        <CurrencyInput
                          id="withdrawal-amount"
                          required
                          controlSize="lg"
                          className="flex-1"
                          value={form.amount}
                          invalid={Boolean(form.amount) && !amountValid}
                          onValueChange={(value) => setField('amount', clampWithdrawalInput(value, withdrawable))}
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
              <Card as="section" padding="none" className="overflow-hidden">
                <CardHeader>
                  <SectionHeading title={t('breakdownTitle')} description={t('clubMethodsBeforeWithdrawals')} />
                </CardHeader>
                {loading ? (
                  <TableSkeleton rows={6} columns={4} className="rounded-none border-0 shadow-none" />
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
                    balances={reserveHeld}
                    depositAllAmounts={depositAllAmounts}
                    monthLabel={formatYearMonth(form.month, locale)}
                    dollarsHeld={dollarsForMonth(exchangeRows, currentMonth, dollarExpenses).heldUsd}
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
