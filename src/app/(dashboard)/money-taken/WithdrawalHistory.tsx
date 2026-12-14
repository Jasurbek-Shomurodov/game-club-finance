'use client';

import { forwardRef, useId, useImperativeHandle, useState } from 'react';
import { CalendarArrowUp, CalendarDays, ChevronDown, ChevronRight, Clock, HandCoins, History, Layers, MessageSquareText, PiggyBank, Sprout, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { Badge, Button, EmptyState, IconButton, IconChip, Modal, SectionHeading, SegmentedControl, TappableSurface, toneClasses, type Tone } from '@/components/PresentationFoundation';
import { reserveForMonth, reservedNet, reserveWithdrawnForMonth } from '@/lib/calculations/ownerReserve';
import { cashShortageTotalsForMonth, type CashShortageSummary } from '@/lib/calculations/cashShortages';
import { SHORTAGE_METHOD_ICONS } from '@/components/cash-shortages/CashShortageForm';
import { carriedOutBySourceForMonth, investedBySourceForMonth, withdrawnBySourceForMonth, type InvestmentRow } from '@/lib/calculations/ownerProfitSnapshot';
import { capitalizeFirst, formatCurrency, formatDateOnly, formatDateTime, formatYearMonth } from '@/lib/formatters';
import { dayRange, reportsHref, reserveHistoryHref } from '@/lib/detailLinks';
import { cn, previousYearMonth } from '@/lib/utils';
import {
  OWNER_WITHDRAWAL_SOURCES,
  type OwnerProfitCarryover,
  type OwnerReserveEntry,
  type OwnerReserveWithdrawal,
  type OwnerWithdrawal,
  type OwnerWithdrawalPaymentMethod,
  type OwnerWithdrawalSource,
} from '@/types';
import { METHOD_ICONS, SOURCE_ICONS, SOURCE_TINTS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { scrollBehavior } from '@/lib/scroll';
import { withdrawalPool } from '@/lib/calculations/ownerWithdrawalPools';

export type HistoryRow =
  | { kind: 'withdrawal'; id: string; month: string; withdrawal: OwnerWithdrawal }
  | { kind: 'carryover'; id: string; month: string; carryover: OwnerProfitCarryover }
  /** Taken from the reserve (218): listed in the month it was taken, counted by no month's profit. */
  | { kind: 'reserveWithdrawal'; id: string; month: string; withdrawal: OwnerReserveWithdrawal };

/**
 * Investments, reserve entries and cash shortages listed beside withdrawals, so
 * every month the month cards count has its entries. Their home is Reports, the
 * Reserve page and the shortages card: here they only link, with no delete.
 */
export type LinkedHistoryRow =
  | { kind: 'investment'; id: string; month: string; date: string; source: OwnerWithdrawalSource; amount: number }
  | { kind: 'reserve'; id: string; month: string; entry: OwnerReserveEntry }
  | { kind: 'shortage'; id: string; month: string; summary: CashShortageSummary };

export type ListRow = HistoryRow | LinkedHistoryRow;

type SourceFilter = OwnerWithdrawalSource | 'all';

/** The categories an open history month lists its entries under, in this order. */
export const HISTORY_CATEGORIES = ['withdrawal', 'reserveWithdrawal', 'carryover', 'reserve', 'investment', 'shortage'] as const;
export type HistoryCategory = (typeof HISTORY_CATEGORIES)[number];

const CATEGORY_ICONS: Record<HistoryCategory, LucideIcon> = {
  withdrawal: HandCoins,
  reserveWithdrawal: PiggyBank,
  carryover: CalendarArrowUp,
  reserve: PiggyBank,
  investment: Sprout,
  shortage: TriangleAlert,
};
const CATEGORY_TONES: Record<HistoryCategory, Tone> = {
  withdrawal: 'primary',
  reserveWithdrawal: 'reserve',
  carryover: 'neutral',
  reserve: 'reserve',
  investment: 'success',
  shortage: 'danger',
};

/** The category a history row is listed under: one per kind of entry. */
export function historyRowCategory(row: ListRow): HistoryCategory {
  return row.kind;
}

/** A month's rows by category, in the fixed category order; a category without rows is left out, and rows keep their order. */
export function groupHistoryRowsByCategory(rows: readonly ListRow[]): Array<{ category: HistoryCategory; rows: ListRow[] }> {
  const byCategory = new Map<HistoryCategory, ListRow[]>();
  for (const row of rows) {
    const category = historyRowCategory(row);
    const list = byCategory.get(category);
    if (list) list.push(row);
    else byCategory.set(category, [row]);
  }
  return HISTORY_CATEGORIES.flatMap((category) => {
    const list = byCategory.get(category);
    return list ? [{ category, rows: list }] : [];
  });
}

/** Reserved in a profit month per side: deposits less returns, as the month card's "Reserved". */
function reservedBySourceForMonth(reserveEntries: readonly OwnerReserveEntry[], month: string): Record<OwnerWithdrawalSource, number> {
  const { bySource } = reserveForMonth(reserveEntries, [], month);
  return { game_club: reservedNet(bySource.game_club), bar: reservedNet(bySource.bar) };
}

function shortageBySourceForMonth(shortages: readonly CashShortageSummary[], month: string): Record<OwnerWithdrawalSource, number> {
  const totals = cashShortageTotalsForMonth(shortages, month);
  return { game_club: totals.game_club.amount, bar: totals.bar.amount };
}

export interface HistoryCategoryData {
  withdrawals: readonly OwnerWithdrawal[];
  reserveWithdrawals: readonly OwnerReserveWithdrawal[];
  carryovers: readonly OwnerProfitCarryover[];
  investments: readonly InvestmentRow[];
  reserveEntries: readonly OwnerReserveEntry[];
  shortages: readonly CashShortageSummary[];
}

/** One figure of a category row: a side's total, or the reserve withdrawals' total, which belong to no side. */
export interface HistoryCategoryFigure {
  side: OwnerWithdrawalSource | null;
  amount: number;
}

/**
 * A category's figures for one month, from the same functions as the month
 * cards: one per side that has entries in `rows` (the category's shown rows),
 * never Game Club and Bar added together; reserve withdrawals give one figure.
 */
export function historyCategoryFigures(
  category: HistoryCategory,
  month: string,
  rows: readonly ListRow[],
  data: HistoryCategoryData,
): HistoryCategoryFigure[] {
  if (category === 'reserveWithdrawal') {
    return [{ side: null, amount: reserveWithdrawnForMonth(data.reserveWithdrawals, month) }];
  }
  const totals = category === 'withdrawal'
    ? withdrawnBySourceForMonth(data.withdrawals, month)
    : category === 'carryover'
      ? carriedOutBySourceForMonth(data.carryovers, month)
      : category === 'reserve'
        ? reservedBySourceForMonth(data.reserveEntries, month)
        : category === 'investment'
          ? investedBySourceForMonth(data.investments, month)
          : shortageBySourceForMonth(data.shortages, month);
  const sides = new Set(rows.map(rowSource));
  return OWNER_WITHDRAWAL_SOURCES.filter((side) => sides.has(side)).map((side) => ({ side, amount: totals[side] }));
}

/** Rows in the months the cards count them: investments and shortages by date, reserve entries by profit month. */
export function linkedHistoryRows(
  investments: readonly InvestmentRow[],
  reserveEntries: readonly OwnerReserveEntry[],
  shortages: readonly CashShortageSummary[] = [],
): LinkedHistoryRow[] {
  return [
    ...investments.map((row, index): LinkedHistoryRow => ({
      kind: 'investment',
      id: `investment:${index}`,
      month: row.date.slice(0, 7),
      date: row.date,
      source: row.payment_source === 'bar' ? 'bar' : 'game_club',
      amount: Number(row.amount ?? 0),
    })),
    ...reserveEntries.map((entry): LinkedHistoryRow => ({
      kind: 'reserve', id: entry.id, month: entry.period_month.slice(0, 7), entry,
    })),
    ...shortages.map((summary): LinkedHistoryRow => ({
      kind: 'shortage', id: summary.shortage.id, month: summary.shortage.date.slice(0, 7), summary,
    })),
  ];
}

/** Newest first within a month: a dated entry sorts by its day, the rest by when they were made. */
function rowSortKey(row: ListRow): string {
  if (row.kind === 'investment') return row.date;
  if (row.kind === 'reserve') return row.entry.entry_date ?? row.entry.created_at;
  if (row.kind === 'shortage') return row.summary.shortage.date;
  return historyCreatedAt(row);
}

/** The side a row belongs to; a reserve withdrawal belongs to neither and shows under "All" only. */
const rowSource = (row: ListRow): OwnerWithdrawalSource | null => {
  if (row.kind === 'investment') return row.source;
  if (row.kind === 'reserve') return row.entry.source;
  if (row.kind === 'shortage') return row.summary.shortage.payment_source;
  if (row.kind === 'reserveWithdrawal') return null;
  return row.kind === 'withdrawal' ? row.withdrawal.source : row.carryover.source;
};


export function historyCreatedAt(row: HistoryRow): string {
  return row.kind === 'carryover' ? row.carryover.created_at : row.withdrawal.created_at;
}

/**
 * The history's own rows, newest month first and newest entry first within a
 * month: a withdrawal in its profit month, a carryover in the month it left, a
 * reserve withdrawal (218) in the month it was taken (no month's profit counts it).
 */
export function buildHistoryRows(
  withdrawals: readonly OwnerWithdrawal[],
  carryovers: readonly OwnerProfitCarryover[],
  reserveWithdrawals: readonly OwnerReserveWithdrawal[],
): HistoryRow[] {
  return [
    ...withdrawals.map((withdrawal): HistoryRow => ({
      kind: 'withdrawal', id: withdrawal.id, month: withdrawal.period_month.slice(0, 7), withdrawal,
    })),
    ...carryovers.map((carryover): HistoryRow => ({
      kind: 'carryover', id: carryover.id, month: carryover.from_month.slice(0, 7), carryover,
    })),
    ...reserveWithdrawals.map((withdrawal): HistoryRow => ({
      kind: 'reserveWithdrawal', id: withdrawal.id, month: withdrawal.taken_on.slice(0, 7), withdrawal,
    })),
  ].sort((a, b) => b.month.localeCompare(a.month) || historyCreatedAt(b).localeCompare(historyCreatedAt(a)));
}

/** One withdrawal or carryover as the list and the details show it. */
function historyEntry(row: HistoryRow) {
  if (row.kind === 'reserveWithdrawal') {
    return { source: null, payment_method: null, amount: row.withdrawal.amount, comment: row.withdrawal.comment, created_at: row.withdrawal.created_at };
  }
  return row.kind === 'withdrawal' ? row.withdrawal : row.carryover;
}

interface WithdrawalHistoryProps {
  /** Newest month first, newest entry first within a month. */
  rows: readonly HistoryRow[];
  /** The club's current business month (YYYY-MM): names this and last month in the summary. Every month starts collapsed. */
  currentMonth: string;
  withdrawals: readonly OwnerWithdrawal[];
  /** Taken from the reserve (218): a month card shows their total apart, never in what was withdrawn. */
  reserveWithdrawals?: readonly OwnerReserveWithdrawal[];
  /** `investments` expenses, shown per month beside what was withdrawn. */
  investments: readonly InvestmentRow[];
  /** Reserve deposits and returns, shown per month as what that month's profit put aside (net). */
  reserveEntries: readonly OwnerReserveEntry[];
  /** Cash shortages, owner-only: undefined when not loaded, and then no shortage figure is shown. */
  shortages?: readonly CashShortageSummary[];
  isOwner: boolean;
  deletingId: string | null;
  deleteDisabled: boolean;
  methodLabel: (method: OwnerWithdrawalPaymentMethod) => string;
  /** Accessible delete label, e.g. "Game Club · Card · 1 474 000 UZS". */
  deleteLabel: (row: HistoryRow) => string;
  onDelete: (row: HistoryRow) => void;
}

/** What a page can ask of the history: open a month's section and scroll to it. */
export interface WithdrawalHistoryHandle {
  showMonth: (month: string) => void;
}

/** Owner withdrawals and carryovers as a month-by-month timeline, filterable by source. */
export const WithdrawalHistory = forwardRef<WithdrawalHistoryHandle, WithdrawalHistoryProps>(function WithdrawalHistory({
  rows,
  currentMonth,
  withdrawals,
  reserveWithdrawals = [],
  investments,
  reserveEntries,
  shortages,
  isOwner,
  deletingId,
  deleteDisabled,
  methodLabel,
  deleteLabel,
  onDelete,
}, ref) {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const tr = useTranslations('ownerReserve');
  const tsh = useTranslations('cashShortages');
  const { locale } = useAppLocale();
  const baseId = useId();
  const [filter, setFilter] = useState<SourceFilter>('all');
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  // Open categories inside an open month, keyed `${month}:${category}`; every category starts collapsed.
  const [openCategories, setOpenCategories] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<HistoryRow | null>(null);

  const entry = historyEntry;
  const allRows: ListRow[] = [...rows, ...linkedHistoryRows(investments, reserveEntries, shortages)]
    .sort((a, b) => b.month.localeCompare(a.month) || rowSortKey(b).localeCompare(rowSortKey(a)));
  const visibleRows = filter === 'all' ? allRows : allRows.filter((row) => rowSource(row) === filter);
  const poolLabel = (row: HistoryRow) => (row.kind === 'reserveWithdrawal'
    ? t('pools.reserve')
    : row.kind === 'withdrawal' ? t(`pools.${withdrawalPool(row.withdrawal)}`) : null);
  const months: Array<{ month: string; rows: ListRow[] }> = [];
  for (const row of visibleRows) {
    const last = months.at(-1);
    if (last?.month === row.month) last.rows.push(row);
    else months.push({ month: row.month, rows: [row] });
  }

  const lastMonth = previousYearMonth(currentMonth);
  // The sides the filter shows. Only what was withdrawn is ever added across
  // sides; invested and reserved always show each side's own figure.
  const filterSides = OWNER_WITHDRAWAL_SOURCES.filter((source) => filter === 'all' || filter === source);
  const withdrawnForFilter = (totals: Record<OwnerWithdrawalSource, number>) => filterSides.reduce((sum, source) => sum + totals[source], 0);
  const reservedBySource = (month: string) => reservedBySourceForMonth(reserveEntries, month);
  const shortageBySource = (month: string) => shortageBySourceForMonth(shortages ?? [], month);
  // What a category row of an open month counts, from the same functions as the month cards.
  const categoryData: HistoryCategoryData = {
    withdrawals,
    reserveWithdrawals,
    carryovers: rows.flatMap((row) => (row.kind === 'carryover' ? [row.carryover] : [])),
    investments,
    reserveEntries,
    shortages: shortages ?? [],
  };
  // Withdrawn, invested and reserved per month for the chosen source: this and last month always, then every month with history.
  const monthTotals = [...new Set([currentMonth, lastMonth, ...allRows.map((row) => row.month)])]
    .sort((a, b) => b.localeCompare(a))
    .map((month) => ({
      month,
      amount: withdrawnForFilter(withdrawnBySourceForMonth(withdrawals, month)),
      invested: investedBySourceForMonth(investments, month),
      reserved: reservedBySource(month),
      shortage: shortageBySource(month),
      // Reserve withdrawals belong to no side: shown under "All" only.
      fromReserve: filter === 'all' ? reserveWithdrawnForMonth(reserveWithdrawals, month) : 0,
    }));
  /** One figure per shown side; under "All" each is marked with its side's dot and named for screen readers. */
  const sideFigures = (totals: Record<OwnerWithdrawalSource, number>) => filterSides.map((source) => (
    <span key={source} className="inline-flex items-center gap-1">
      {filter === 'all' ? <span className={cn('h-1.5 w-1.5 rounded-full', SOURCE_TINTS[source].dot)} aria-hidden="true" /> : null}
      {filter === 'all' ? <span className="sr-only">{t(`sources.${source}`)}</span> : null}
      <span className="font-semibold tabular-nums text-gray-700">{formatCurrency(totals[source])}</span>
    </span>
  ));
  const monthLabel = (month: string) => (month === currentMonth
    ? t('summaryThisMonth')
    : month === lastMonth ? t('summaryLastMonth') : capitalizeFirst(formatYearMonth(month, locale), locale));
  function showMonth(month: string) {
    setToggled((current) => ({ ...current, [month]: true }));
    requestAnimationFrame(() => document.getElementById(`${baseId}-section-${month}`)?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' }));
  }
  // The page's trend chips open a month here (OWN-R21, OWN-R64).
  useImperativeHandle(ref, () => ({ showMonth }));

  const filterOptions = (['all', ...OWNER_WITHDRAWAL_SOURCES] as const).map((source) => {
    const Icon = source === 'all' ? Layers : SOURCE_ICONS[source];
    return { value: source, label: t(`sources.${source}`), icon: <Icon size={14} aria-hidden="true" /> };
  });

  /** An investment, reserve entry or shortage: read-only here, it links to its home. */
  function renderLinkedEntry(row: LinkedHistoryRow) {
    const reserve = row.kind === 'reserve' ? row.entry : null;
    const shortage = row.kind === 'shortage' ? row.summary.shortage : null;
    // Investments, reserve entries and shortages always belong to a side.
    const source = rowSource(row) as OwnerWithdrawalSource;
    const amount = reserve ? Number(reserve.amount) : shortage ? Number(shortage.amount) : (row.kind === 'investment' ? row.amount : 0);
    const isReturn = reserve?.kind === 'return';
    const ReserveMethodIcon = reserve?.payment_method
      ? METHOD_ICONS[reserve.payment_method]
      : shortage ? SHORTAGE_METHOD_ICONS[shortage.payment_method] : null;
    const method = reserve?.payment_method ?? shortage?.payment_method ?? null;
    const title = reserve ? tr(`kinds.${reserve.kind}`) : shortage ? t('historyMonthShortage') : t('historyMonthInvested');
    const day = row.kind === 'investment' ? row.date : shortage ? shortage.date : reserve?.entry_date;
    const comment = reserve?.comment ?? shortage?.comment ?? null;
    return (
      <li key={`${row.kind}:${row.id}`} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
        <TappableSurface
          href={reserve
            ? reserveHistoryHref()
            : reportsHref(dayRange(day ?? ''), { category: `expense:${shortage ? 'shortage' : 'investments'}`, source })}
          chevron={false}
          label={`${title}: ${t(`sources.${source}`)} · ${formatCurrency(amount)} ${tc('currency')}`}
          className="min-w-0 flex-1 rounded-lg"
        >
          <span className="flex items-start gap-3">
            <IconChip icon={reserve ? PiggyBank : shortage ? TriangleAlert : Sprout} tone={shortage ? 'danger' : SOURCE_TONES[source]} />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-gray-900">{title}</span>
                <Badge size="sm" variant="outline">{t(`sources.${source}`)}</Badge>
                {method && ReserveMethodIcon ? (
                  <Badge size="sm" variant="outline" icon={<ReserveMethodIcon size={12} aria-hidden="true" />}>
                    {method === 'usd' ? t('dollars') : methodLabel(method)}
                  </Badge>
                ) : null}
                {shortage ? <Badge size="sm" variant="outline">{tsh(`reasons.${shortage.reason}`)}</Badge> : null}
              </div>
              {comment ? (
                <p className="mt-1 flex gap-1.5 text-sm leading-5 text-gray-600">
                  <MessageSquareText size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400" />
                  <span className="min-w-0 break-words">{comment}</span>
                </p>
              ) : null}
              <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
                <Clock size={12} aria-hidden="true" />
                {day ? formatDateOnly(day, locale) : formatDateTime(reserve?.created_at, locale)}
              </p>
            </div>
            <p className="shrink-0 whitespace-nowrap pt-1 text-right text-base font-bold tabular-nums text-gray-600 sm:text-lg">
              {isReturn ? '−' : ''}{formatCurrency(amount)}
              <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
            </p>
            <ChevronRight size={15} aria-hidden="true" className="mt-2 shrink-0 text-gray-400" />
          </span>
        </TappableSurface>
        {/* No delete here: these entries are changed on Reports, the Reserve page and the shortages card. */}
        <span aria-hidden="true" className="w-8 shrink-0" />
      </li>
    );
  }

  /** A withdrawal, carryover or reserve withdrawal: opens its details, with delete for the owner. */
  function renderHistoryEntry(row: HistoryRow) {
    const item = entry(row);
    const SourceIcon = row.kind === 'carryover' ? CalendarArrowUp : item.source ? SOURCE_ICONS[item.source] : PiggyBank;
    const MethodIcon = item.payment_method ? METHOD_ICONS[item.payment_method] : null;
    const fromLabel = poolLabel(row);
    return (
      <li key={`${row.kind}:${row.id}`} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
        <TappableSurface
          onClick={() => setSelected(row)}
          chevron={false}
          label={`${t('entryDetails')}: ${deleteLabel(row)}`}
          className="min-w-0 flex-1 rounded-lg"
        >
        <span className="flex items-start gap-3">
        <IconChip icon={SourceIcon} tone={row.kind === 'carryover' ? 'neutral' : item.source ? SOURCE_TONES[item.source] : 'reserve'} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold text-gray-900">{item.source ? t(`sources.${item.source}`) : tr('kinds.withdrawal')}</span>
            {fromLabel ? <Badge size="sm" variant="neutral">{t('fromPool', { pool: fromLabel })}</Badge> : null}
            {item.payment_method && MethodIcon ? (
              <Badge size="sm" variant="outline" icon={<MethodIcon size={12} aria-hidden="true" />}>
                {methodLabel(item.payment_method)}
              </Badge>
            ) : null}
            {row.kind === 'carryover' ? (
              <Badge size="sm" variant="info">
                {t('carriedTo', { month: formatYearMonth(row.carryover.to_month.slice(0, 7), locale) })}
              </Badge>
            ) : null}
          </div>
          {item.comment ? (
            <p className="mt-1 flex gap-1.5 text-sm leading-5 text-gray-600">
              <MessageSquareText size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-gray-400" />
              <span className="min-w-0 break-words">{item.comment}</span>
            </p>
          ) : null}
          <p className="mt-1 flex items-center gap-1.5 text-xs text-gray-500">
            <Clock size={12} aria-hidden="true" />
            {formatDateTime(item.created_at, locale)}
          </p>
        </div>

          <p
            className={cn(
              'shrink-0 whitespace-nowrap pt-1 text-right text-base font-bold tabular-nums sm:text-lg',
              row.kind === 'carryover' ? 'text-gray-600' : 'text-gray-900',
            )}
          >
            {formatCurrency(item.amount)}
            <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
          </p>
          <ChevronRight size={15} aria-hidden="true" className="mt-2 shrink-0 text-gray-400" />
        </span>
        </TappableSurface>
        <div className="flex shrink-0 items-start gap-3">
          {isOwner ? (
            <IconButton
              variant="danger"
              size="sm"
              label={`${tc('delete')}: ${deleteLabel(row)}`}
              icon={<Trash2 size={16} aria-hidden="true" />}
              loading={deletingId === row.id}
              disabled={deleteDisabled}
              onClick={() => onDelete(row)}
              className="mt-0.5"
            />
          ) : <span aria-hidden="true" className="w-8 shrink-0" />}
        </div>
      </li>
    );
  }

  return (
    <>
      <div className="flex flex-col gap-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <IconChip icon={History} />
          <SectionHeading title={t('historyTitle')} description={t('historyDescription')} />
        </div>
        {allRows.length > 0 ? (
          <SegmentedControl
            label={t('historyFilter')}
            variant="chips"
            size="sm"
            options={filterOptions}
            value={filter}
            onChange={setFilter}
          />
        ) : null}
        <div>
          <p className="text-xs font-medium text-gray-500">{t('withdrawnByMonth')}</p>
          <ul className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
            {monthTotals.map(({ month, amount, invested, reserved, shortage, fromReserve }) => {
              const hasRows = months.some((group) => group.month === month);
              return (
                <li key={month} className="shrink-0">
                  {/* A month with entries opens them below; a month without stays a plain figure. */}
                  <TappableSurface
                    onClick={hasRows ? () => showMonth(month) : undefined}
                    chevron={false}
                    className={cn(
                      'h-full min-w-44 rounded-xl border px-3 py-2',
                      month === currentMonth ? toneClasses.primary.surface : toneClasses.neutral.surface,
                    )}
                  >
                    <span className="block text-xs text-gray-500">{monthLabel(month)}</span>
                    <span className="mt-0.5 block whitespace-nowrap font-bold tabular-nums text-gray-900">
                      {formatCurrency(amount)}
                      <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
                    </span>
                    {/* Always shown, even at 0, so every month card has the same height. */}
                    <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-500">
                      <Sprout size={11} aria-hidden="true" />
                      {t('historyMonthInvested')}
                      {sideFigures(invested)}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-500">
                      <PiggyBank size={11} aria-hidden="true" />
                      {t('historyMonthReserved')}
                      {sideFigures(reserved)}
                    </span>
                    {shortages ? (
                      <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-500">
                        <TriangleAlert size={11} aria-hidden="true" />
                        {t('historyMonthShortage')}
                        {sideFigures(shortage)}
                      </span>
                    ) : null}
                    {fromReserve > 0 ? (
                      <span className="mt-0.5 flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-500">
                        <PiggyBank size={11} aria-hidden="true" />
                        {t('historyMonthFromReserve')}
                        <span className="font-semibold tabular-nums text-gray-700">{formatCurrency(fromReserve)}</span>
                      </span>
                    ) : null}
                  </TappableSurface>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {months.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState compact title={allRows.length === 0 ? t('noHistory') : t('noHistoryForSource')} />
        </div>
      ) : (
        <div className="divide-y divide-gray-100">
          {months.map(({ month, rows: monthRows }) => {
            const open = toggled[month] ?? false;
            const panelId = `${baseId}-${month}`;
            const totals = withdrawnBySourceForMonth(withdrawals, month);
            const sides = OWNER_WITHDRAWAL_SOURCES.filter((source) => totals[source] > 0 && (filter === 'all' || filter === source));
            const total = sides.reduce((sum, source) => sum + totals[source], 0);
            const investedTotals = investedBySourceForMonth(investments, month);
            const reservedTotals = reservedBySource(month);
            const shortageTotals = shortageBySource(month);
            // One side: its invested and reserved figures beside the total. Under "All" they are
            // never added across sides; the legend below gives each side's own.
            const single = filter === 'all' ? null : filter;
            // Every source in the filter, even at 0, so all month rows read the same.
            const legend = filterSides;

            return (
              <section key={month} id={`${baseId}-section-${month}`} className="scroll-mt-20" aria-label={formatYearMonth(month, locale)}>
                <TappableSurface
                  expanded={open}
                  controls={panelId}
                  chevron={false}
                  onClick={() => setToggled((current) => ({ ...current, [month]: !open }))}
                  className="bg-gray-50/60 px-4 py-3 sm:px-5"
                >
                  <span className="flex flex-col gap-3">
                  <span className="flex w-full items-center gap-3">
                    <IconChip icon={CalendarDays} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-gray-900">{capitalizeFirst(formatYearMonth(month, locale), locale)}</span>
                      <span className="block text-xs text-gray-500">{t('historyEntries', { count: monthRows.length })}</span>
                    </span>
                    {single ? (
                      <>
                        <span className="hidden text-right sm:block sm:min-w-36">
                          <span className="flex items-center justify-end gap-1 text-xs font-medium text-gray-500">
                            <PiggyBank size={12} aria-hidden="true" />
                            {t('historyMonthReserved')}
                          </span>
                          <span className="block whitespace-nowrap text-base font-semibold leading-tight tabular-nums text-gray-700">
                            {formatCurrency(reservedTotals[single])}
                            <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
                          </span>
                        </span>
                        <span className="text-right sm:min-w-36">
                          <span className="flex items-center justify-end gap-1 text-xs font-medium text-gray-500">
                            <Sprout size={12} aria-hidden="true" />
                            {t('historyMonthInvested')}
                          </span>
                          <span className="block whitespace-nowrap text-base font-semibold leading-tight tabular-nums text-gray-700">
                            {formatCurrency(investedTotals[single])}
                            <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
                          </span>
                        </span>
                      </>
                    ) : null}
                    {/* Always shown, so a month with only moves or investments still reads "nothing withdrawn". */}
                    <span className="text-right sm:min-w-36">
                      <span className="block text-xs font-medium text-gray-500">{t('historyMonthTotal')}</span>
                      <span className={cn('block text-lg font-bold leading-tight tabular-nums', total > 0 ? 'text-gray-900' : 'text-gray-500')}>
                        {formatCurrency(total)}
                        <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
                      </span>
                    </span>
                    {/* Same width as an entry's delete button, so month totals and entry amounts share a right edge. */}
                    <span className="flex w-8 shrink-0 justify-center">
                      <ChevronDown
                        size={18}
                        aria-hidden="true"
                        className={cn('text-gray-500 transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')}
                      />
                    </span>
                  </span>

                  <span className="flex w-full flex-col gap-2 sm:pl-12">
                    <span className="flex h-2 w-full overflow-hidden rounded-full bg-gray-200" aria-hidden="true">
                      {sides.map((source) => (
                        <span
                          key={source}
                          className={cn('grow-x h-full transition-[width] duration-300 motion-reduce:transition-none', SOURCE_TINTS[source].bar)}
                          style={{ width: `${(totals[source] / total) * 100}%` }}
                        />
                      ))}
                    </span>
                    <span className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-600">
                      {legend.map((source) => (
                        <span key={source} className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                          <span className={cn('h-2 w-2 rounded-full', SOURCE_TINTS[source].dot)} aria-hidden="true" />
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            {t(`sources.${source}`)}
                            <span className="font-semibold tabular-nums text-gray-900">{formatCurrency(totals[source])}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-gray-500">
                            <Sprout size={11} aria-hidden="true" />
                            {t('historyMonthInvested')}
                            <span className="font-semibold tabular-nums text-gray-700">{formatCurrency(investedTotals[source])}</span>
                          </span>
                          <span className="inline-flex items-center gap-1 whitespace-nowrap text-gray-500">
                            <PiggyBank size={11} aria-hidden="true" />
                            {t('historyMonthReserved')}
                            <span className="font-semibold tabular-nums text-gray-700">{formatCurrency(reservedTotals[source])}</span>
                          </span>
                          {shortages ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap text-gray-500">
                              <TriangleAlert size={11} aria-hidden="true" />
                              {t('historyMonthShortage')}
                              <span className="font-semibold tabular-nums text-gray-700">{formatCurrency(shortageTotals[source])}</span>
                            </span>
                          ) : null}
                        </span>
                      ))}
                    </span>
                  </span>
                  </span>
                </TappableSurface>

                {open ? (
                  <ul id={panelId} className="divide-y divide-gray-100">
                    {groupHistoryRowsByCategory(monthRows).map(({ category, rows: categoryRows }) => {
                      const key = `${month}:${category}`;
                      const categoryOpen = openCategories[key] ?? false;
                      const categoryPanelId = `${panelId}-${category}`;
                      const title = t(`historyCategories.${category}`);
                      const figures = historyCategoryFigures(category, month, categoryRows, categoryData);
                      const label = [
                        t('historyCategoryLabel', { category: title, count: categoryRows.length }),
                        ...figures.map(({ side, amount }) => `${side ? `${t(`sources.${side}`)} ` : ''}${formatCurrency(amount)} ${tc('currency')}`),
                      ].join(' · ');
                      return (
                        <li key={category}>
                          <TappableSurface
                            expanded={categoryOpen}
                            controls={categoryPanelId}
                            chevron={false}
                            label={label}
                            onClick={() => setOpenCategories((current) => ({ ...current, [key]: !categoryOpen }))}
                            className="px-4 py-3 sm:px-5"
                          >
                            <span className="flex w-full items-center gap-3">
                              <IconChip icon={CATEGORY_ICONS[category]} tone={CATEGORY_TONES[category]} />
                              <span className="min-w-0 flex-1">
                                <span className="block font-semibold text-gray-900">{title}</span>
                                <span className="block text-xs text-gray-500">{t('historyEntries', { count: categoryRows.length })}</span>
                              </span>
                              {/* One figure per side with entries, never added together; reserve withdrawals have one. */}
                              <span className="flex shrink-0 flex-col items-end gap-0.5 text-right">
                                {figures.map(({ side, amount }) => (
                                  <span key={side ?? 'reserve'} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                    {side && filter === 'all' ? <span className={cn('h-1.5 w-1.5 rounded-full', SOURCE_TINTS[side].dot)} aria-hidden="true" /> : null}
                                    {side && filter === 'all' ? <span className="sr-only">{t(`sources.${side}`)}</span> : null}
                                    <span className="text-base font-semibold tabular-nums text-gray-900">
                                      {formatCurrency(amount)}
                                      <span className="ml-1 text-xs font-medium text-gray-500">{tc('currency')}</span>
                                    </span>
                                  </span>
                                ))}
                              </span>
                              {/* Same width as an entry's delete button, so category totals and entry amounts share a right edge. */}
                              <span className="flex w-8 shrink-0 justify-center">
                                <ChevronDown
                                  size={18}
                                  aria-hidden="true"
                                  className={cn('text-gray-500 transition-transform duration-200 motion-reduce:transition-none', categoryOpen && 'rotate-180')}
                                />
                              </span>
                            </span>
                          </TappableSurface>
                          {categoryOpen ? (
                            <ul id={categoryPanelId} className="divide-y divide-gray-100 border-t border-gray-100 bg-gray-50/40 sm:pl-4">
                              {categoryRows.map((row) => (row.kind === 'investment' || row.kind === 'reserve' || row.kind === 'shortage'
                                ? renderLinkedEntry(row)
                                : renderHistoryEntry(row)))}
                            </ul>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </section>
            );
          })}
        </div>
      )}

      {selected ? (() => {
        const item = entry(selected);
        const facts: Array<{ label: string; value: string }> = [];
        // A reserve withdrawal is no month's profit.
        if (selected.kind !== 'reserveWithdrawal') {
          facts.push({
            label: t('detailsProfitMonth'),
            value: capitalizeFirst(formatYearMonth(selected.month, locale), locale),
          });
        }
        if (selected.kind === 'carryover') {
          facts.push({ label: t('detailsMovedTo'), value: capitalizeFirst(formatYearMonth(selected.carryover.to_month.slice(0, 7), locale), locale) });
        }
        const fromLabel = poolLabel(selected);
        if (fromLabel) facts.push({ label: t('detailsFrom'), value: fromLabel });
        const takenOn = selected.kind === 'carryover' ? null : selected.withdrawal.taken_on;
        if (takenOn) facts.push({ label: t('detailsTakenOn'), value: formatDateOnly(takenOn, locale) });
        if (item.source) {
          facts.push({
            label: t('detailsTakenFrom'),
            value: [t(`sources.${item.source}`), item.payment_method && methodLabel(item.payment_method)].filter(Boolean).join(' · '),
          });
        }
        facts.push({ label: t('detailsMadeOn'), value: formatDateTime(item.created_at, locale) });
        if (selected.kind === 'withdrawal' && selected.withdrawal.updated_at && selected.withdrawal.updated_at !== selected.withdrawal.created_at) {
          facts.push({ label: t('detailsChangedOn'), value: formatDateTime(selected.withdrawal.updated_at, locale) });
        }
        if (item.comment) facts.push({ label: t('detailsComment'), value: item.comment });
        return (
          <Modal
            open
            onClose={() => setSelected(null)}
            size="md"
            title={selected.kind === 'carryover'
              ? t('detailsCarryoverTitle')
              : selected.kind === 'reserveWithdrawal' ? t('detailsReserveWithdrawalTitle') : t('detailsWithdrawalTitle')}
            footer={(
              <div className="flex w-full items-center justify-between gap-3">
                {isOwner ? (
                  <Button
                    variant="danger"
                    icon={<Trash2 size={16} aria-hidden="true" />}
                    loading={deletingId === selected.id}
                    disabled={deleteDisabled}
                    onClick={() => {
                      onDelete(selected);
                      setSelected(null);
                    }}
                  >
                    {tc('delete')}
                  </Button>
                ) : <span />}
                <Button variant="secondary" onClick={() => setSelected(null)}>{tc('close')}</Button>
              </div>
            )}
          >
            <p className="text-2xl font-bold tabular-nums text-gray-900">
              {formatCurrency(item.amount)}
              <span className="ml-1 text-sm font-medium text-gray-500">{tc('currency')}</span>
            </p>
            <dl className="mt-5 divide-y divide-gray-100 rounded-xl border border-gray-100">
              {facts.map((fact) => (
                <div key={fact.label} className="flex items-start justify-between gap-4 px-4 py-2.5 text-sm">
                  <dt className="shrink-0 text-gray-500">{fact.label}</dt>
                  <dd className="min-w-0 break-words text-right font-medium text-gray-900">{fact.value}</dd>
                </div>
              ))}
            </dl>
          </Modal>
        );
      })() : null}
    </>
  );
});
