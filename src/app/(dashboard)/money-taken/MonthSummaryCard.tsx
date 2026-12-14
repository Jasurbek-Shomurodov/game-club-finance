'use client';

import { useId, useState, type ReactNode } from 'react';
import { ArrowDownToLine, CalendarArrowUp, ChevronDown, HandCoins, PackageMinus, PiggyBank, TrendingUp, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Button,
  Card,
  IconChip,
  LoadErrorAlert,
  SectionHeading,
  Skeleton,
  SkeletonCard,
  TappableSurface,
  TextLink,
  metricToneClassName,
  toneClasses,
  toneForAmount,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { SIDE_ICONS } from '@/components/sideIcons';
import { SOURCE_ICONS, SOURCE_TINTS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { formatPercentShare } from '@/components/charts/chartFormat';
import { formatCurrency } from '@/lib/formatters';
import { ownerProfitHistoryHref } from '@/lib/detailLinks';
import { cn } from '@/lib/utils';
import { OWNER_WITHDRAWAL_SOURCES, type OwnerWithdrawalSource } from '@/types';

/**
 * The month's owner profit of both sides together, the one figure the owner
 * approved adding up (OWN-R02, OWN-R10, OWN-R11): what is left to take outside
 * collected money, earned and withdrawn.
 */
export interface ProfitPool {
  /**
   * What is left to take outside collected money (`monthProfitOutsideCollected`).
   * Null while collected money loads or after its read failed: never the figure
   * with collected money still in it.
   */
  leftToTake: number | null;
  earned: number;
  withdrawn: number;
  /** Withdrawn as a share of earned, 0-1. */
  withdrawnShare: number;
  /** How what is left splits between the sides (`monthProfitOutsideCollected(...).shares`). */
  shares: Record<OwnerWithdrawalSource, number>;
  /** The club has collected money on the day, so what is left counts it out: the subtitle says so. */
  outsideCollected: boolean;
  /** The collected read failed: a retry in place of the figure. */
  collectedError: { retrying: boolean; onRetry: () => void } | null;
}

/** One side's month (OWN-R05, OWN-R06). Optional facts are null when they are not shown. */
export interface ProfitSide {
  source: OwnerWithdrawalSource;
  /**
   * Left to take outside collected money: the side's month balance less the
   * part of it that sits in collected money (`collected`). Null while collected
   * money loads or after its read failed: never the figure with it still in.
   */
  available: number | null;
  /** Collected money is still loading (`available` null shows a placeholder, not a dash). */
  availablePending: boolean;
  /** The part of what was left that sits in collected money (its own pool); null when unknown, hidden or zero. */
  collected: number | null;
  earned: number;
  withdrawn: number;
  /** Withdrawn as a share of earned, 0-1. */
  withdrawnShare: number;
  /** Net put into the reserve this month; shown when not zero. */
  reserved: number;
  /** Actually lost to cash shortages; null when the month has none. */
  lost: number | null;
  /** Bar write-offs at cost (bar only); null when there are none. */
  writeOffs: number | null;
  /** Carried in (+) or on (−); null when the month has no carryovers or this side none. */
  carried: number | null;
  /** The PlayStation line inside the Game Club panel; null when it has nothing to show. `withdrawable` null while unknown. */
  playstation: { withdrawable: number | null; withdrawn: number; earned: number } | null;
}

/** Colour keys tying the split bar to its rows. */
const SPLIT_DOTS: Record<string, string> = {
  withdrawn: toneClasses.bar.solid,
  reserved: toneClasses.reserve.solid,
  collected: toneClasses.warning.solid,
  left: toneClasses.success.solid,
};

/**
 * One side's month as a bar: what was withdrawn, what went into the reserve,
 * what sits in collected money and what is still left to take. The figures
 * themselves are in the rows below; the bar shows their proportions.
 */
function ProfitSplitBar({ withdrawn, reserved, collected, left, label }: { withdrawn: number; reserved: number; collected: number; left: number; label: string }) {
  const parts = [
    { key: 'withdrawn', value: withdrawn },
    { key: 'reserved', value: reserved },
    { key: 'collected', value: collected },
    { key: 'left', value: left },
  ].filter((part) => part.value > 0);
  const whole = parts.reduce((sum, part) => sum + part.value, 0);
  if (!whole) return null;
  return (
    <div role="img" aria-label={label} className="mt-4 flex h-2 gap-0.5 overflow-hidden rounded-full bg-gray-100">
      {parts.map((part) => (
        <span key={part.key} className={cn('grow-x h-full transition-[width] duration-300 first:rounded-l-full last:rounded-r-full motion-reduce:transition-none', SPLIT_DOTS[part.key])} style={{ width: `${(part.value / whole) * 100}%` }} />
      ))}
    </div>
  );
}

interface FlowRow {
  key: string;
  icon: LucideIcon;
  iconClassName: string;
  label: string;
  value: ReactNode;
  href?: string;
}

/**
 * Owner Profit's month in one card (OWN-R01, OWN-R65): the both-sides line the
 * owner approved (left to take, its split, earned and withdrawn), then the Game
 * Club and the Bar side by side, each with its own left to take and the flow
 * from earned to it. Every figure shows once: the panels replace the side cards
 * and the breakdown table's side rows, and the Game Club's payment methods open
 * under its panel. The two sides are never added together beyond that line.
 */
export function MonthSummaryCard({
  loading,
  monthLabel,
  profit,
  collectedRetryElsewhere,
  sides,
  sideHref,
  collectedHref,
  carriedCell,
  methods,
  onWithdraw,
}: {
  /** Owner money is loading: no figure is known yet. */
  loading: boolean;
  /** The selected month, e.g. "December 2026". */
  monthLabel: string;
  profit: ProfitPool;
  /** "Where the money is now" already offers the retry for collected money: a dash here instead of a second one. */
  collectedRetryElsewhere: boolean;
  sides: readonly ProfitSide[];
  /** Each panel opens its side's money details for the month (OWN-R38). */
  sideHref: (source: OwnerWithdrawalSource) => string;
  /** The month's collected ledger; null when the viewer cannot open it (the line stays plain). */
  collectedHref: string | null;
  /** Renders a carried amount (+ in, − on). */
  carriedCell: (amount: number) => ReactNode;
  /** The Game Club's payment methods (OWN-R07), shown under its panel on a tap; null when there are none to show. */
  methods: ReactNode | null;
  /** Opens the withdrawal dialog with that side chosen (owners only); null hides the buttons. */
  onWithdraw: ((source: OwnerWithdrawalSource) => void) | null;
}) {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  // The Game Club's payment methods open under both panels, at the card's full width, so their columns fit.
  const [methodsOpen, setMethodsOpen] = useState(false);
  const methodsId = useId();
  const subtitle = t(profit.outsideCollected ? 'poolRow.profitNotCollected' : 'hero.leftToTake', { month: monthLabel });

  return (
    <Card as="section" aria-label={t('pools.profit')} padding="none" className="overflow-hidden">
      <div className="border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="flex min-w-0 items-start gap-3">
            <IconChip icon={Wallet} tone="neutral" />
            <SectionHeading title={t('pools.profit')} description={subtitle} />
          </div>

          {/* The approved both-sides figure, once, and how it splits (OWN-R02, OWN-R10). */}
          <div className="min-w-[min(100%,15rem)] sm:text-right">
            {!loading && profit.collectedError && !collectedRetryElsewhere ? (
              <LoadErrorAlert retrying={profit.collectedError.retrying} onRetry={profit.collectedError.onRetry}>
                {t('collectedLoadError')}
              </LoadErrorAlert>
            ) : !loading && profit.collectedError ? (
              <p className="display-tight text-2xl leading-none text-gray-400">—</p>
            ) : loading || profit.leftToTake === null ? (
              <div role="status" aria-label={tc('loading')} className="flex sm:justify-end">
                <Skeleton className="h-7 w-40 max-w-full" />
              </div>
            ) : (
              <p className={cn('display-tight whitespace-nowrap text-2xl leading-none tabular-nums', metricToneClassName[toneForAmount(profit.leftToTake)])}>
                {formatCurrency(profit.leftToTake)}
                <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
              </p>
            )}
            {!loading && profit.leftToTake !== null && profit.leftToTake > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500 sm:justify-end">
                {OWNER_WITHDRAWAL_SOURCES.map((source) => (
                  <li key={source} className="flex items-center gap-1.5">
                    <span className={cn('h-2 w-2 shrink-0 rounded-full', SOURCE_TINTS[source].dot)} aria-hidden="true" />
                    {t(`sources.${source}`)}
                    <span className="font-medium tabular-nums text-gray-700">{formatPercentShare(profit.shares[source], locale)}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {/* Earned of both sides stays plain (no page lists them together); withdrawn opens the history (OWN-R39). */}
            <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 sm:justify-end">
              <span>
                {t('hero.earned')}{' '}
                <span className="font-semibold tabular-nums text-gray-800">{loading ? '—' : formatCurrency(profit.earned)}</span>
              </span>
              <TextLink href={ownerProfitHistoryHref()}>
                {t('hero.withdrawn')}{' '}
                <span className="font-semibold tabular-nums">{loading ? '—' : formatCurrency(profit.withdrawn)}</span>
                {loading ? null : <span className="font-normal"> · {formatPercentShare(profit.withdrawnShare, locale)}</span>}
              </TextLink>
            </p>
          </div>
        </div>
      </div>

      <div className="grid divide-gray-100 max-md:divide-y md:grid-cols-2 md:divide-x">
        {sides.map((side) => (
          <SidePanel
            key={side.source}
            side={side}
            loading={loading}
            href={sideHref(side.source)}
            collectedHref={collectedHref}
            carriedCell={carriedCell}
            methodsToggle={side.source === 'game_club' && methods ? { open: methodsOpen, controls: methodsId, onToggle: () => setMethodsOpen((open) => !open) } : null}
            onWithdraw={onWithdraw}
          />
        ))}
      </div>
      {methods ? (
        <div id={methodsId} hidden={!methodsOpen || loading} className="border-t border-gray-100">
          {methodsOpen && !loading ? methods : null}
        </div>
      ) : null}
    </Card>
  );
}

function SidePanel({ side, loading, href, collectedHref, carriedCell, methodsToggle, onWithdraw }: {
  side: ProfitSide;
  loading: boolean;
  href: string;
  collectedHref: string | null;
  carriedCell: (amount: number) => ReactNode;
  /** The Game Club's "By payment method" switch; the list itself opens under the panels. */
  methodsToggle: { open: boolean; controls: string; onToggle: () => void } | null;
  onWithdraw: ((source: OwnerWithdrawalSource) => void) | null;
}) {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const sideName = t(`sources.${side.source}`);
  const collected = side.collected !== null && side.collected > 0 ? side.collected : null;
  const reserved = side.reserved;

  // Earned, then what moved it, in the order the money went: carried, reserve, withdrawn, collected.
  const flow: FlowRow[] = [
    { key: 'earned', icon: TrendingUp, iconClassName: 'text-gray-500', label: t('hero.earned'), value: <span className="tabular-nums text-gray-900">{formatCurrency(side.earned)}</span> },
  ];
  if (side.carried !== null) {
    flow.push({ key: 'carried', icon: CalendarArrowUp, iconClassName: 'text-gray-500', label: t('carriedColumn'), value: carriedCell(side.carried) });
  }
  if (reserved !== 0) {
    flow.push({ key: 'reserved', icon: PiggyBank, iconClassName: toneClasses.reserve.text, label: t('hero.reserved'), value: <span className={cn('tabular-nums', toneClasses.reserve.text)}>{formatCurrency(reserved)}</span> });
  }
  flow.push({
    key: 'withdrawn',
    icon: HandCoins,
    iconClassName: 'text-gray-500',
    label: t('hero.withdrawn'),
    value: (
      <span className="tabular-nums text-gray-900">
        {formatCurrency(side.withdrawn)}
        <span className="ml-1.5 text-xs font-normal text-gray-500">{formatPercentShare(side.withdrawnShare, locale)}</span>
      </span>
    ),
  });
  if (collected !== null) {
    flow.push({
      key: 'collected',
      icon: Wallet,
      iconClassName: toneClasses.warning.text,
      label: t('hero.collected'),
      value: <span className="tabular-nums text-gray-900">{formatCurrency(collected)}</span>,
      href: collectedHref ?? undefined,
    });
  }
  // Losses already inside earned: shown so the month reads whole, never taken off again.
  const losses: FlowRow[] = [];
  if (side.lost !== null) {
    losses.push({ key: 'lost', icon: TriangleAlert, iconClassName: 'text-danger-500', label: t('hero.lost'), value: <span className="tabular-nums text-danger-600">{formatCurrency(side.lost)}</span> });
  }
  if (side.writeOffs !== null) {
    losses.push({ key: 'writeOffs', icon: PackageMinus, iconClassName: 'text-danger-500', label: t('heroWriteOffs'), value: <span className="tabular-nums text-danger-600">{formatCurrency(side.writeOffs)}</span> });
  }

  const amount = side.available === null ? (
    side.availablePending ? (
      <div className="mt-3" role="status" aria-label={tc('loading')}>
        <Skeleton className="h-8 w-40 max-w-full" />
      </div>
    ) : (
      <p className="display-tight mt-3 text-[length:var(--type-stat)] leading-none text-gray-400">—</p>
    )
  ) : (
    <p className={cn('display-tight mt-3 break-words text-[length:var(--type-stat)] leading-none tabular-nums', metricToneClassName[toneForAmount(side.available)])}>
      {formatCurrency(side.available)}
      <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
    </p>
  );

  return (
    <section aria-label={sideName} className="flex min-w-0 flex-col p-4 sm:p-5">
      <div className="flex items-start gap-3">
        {/* The panel's head opens the side's money details (OWN-R38); the rows below have their own taps. */}
        <TappableSurface href={href} className="-m-2 min-w-0 flex-1 rounded-xl p-2 pr-8">
          <span className="flex min-w-0 items-center gap-2.5">
            <IconChip icon={SOURCE_ICONS[side.source]} tone={SOURCE_TONES[side.source]} />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-gray-900">{sideName}</span>
              <span className="flex items-center gap-1.5 text-xs text-gray-500">
                {t('hero.leftToTakeShort')}
                <span aria-hidden="true" className={cn('h-2 w-2 rounded-sm', SPLIT_DOTS.left)} />
              </span>
            </span>
          </span>
          {loading ? (
            <div className="mt-3" role="status" aria-label={tc('loading')}>
              <Skeleton className="h-8 w-40 max-w-full" />
            </div>
          ) : amount}
        </TappableSurface>
        {onWithdraw ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="shrink-0"
            disabled={loading}
            aria-label={t('summary.withdrawFrom', { side: sideName })}
            icon={<ArrowDownToLine size={15} aria-hidden="true" />}
            onClick={() => onWithdraw(side.source)}
          >
            {t('summary.withdraw')}
          </Button>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-4 space-y-3" aria-hidden="true">
          <Skeleton className="h-2 w-full rounded-full bg-gray-100" />
          <Skeleton className="h-4 w-full bg-gray-100" />
          <Skeleton className="h-4 w-full bg-gray-100" />
          <Skeleton className="h-4 w-full bg-gray-100" />
        </div>
      ) : (
        <>
          {side.available !== null ? (
            <ProfitSplitBar
              withdrawn={side.withdrawn}
              reserved={Math.max(0, reserved)}
              collected={collected ?? 0}
              left={Math.max(0, side.available)}
              label={[
                `${t('hero.withdrawn')} ${formatCurrency(side.withdrawn)}`,
                `${t('hero.reserved')} ${formatCurrency(Math.max(0, reserved))}`,
                ...(collected ? [`${t('hero.collected')} ${formatCurrency(collected)}`] : []),
                `${t('hero.leftToTakeShort')} ${formatCurrency(Math.max(0, side.available))}`,
              ].join(', ')}
            />
          ) : null}

          <FlowList rows={flow} label={t('summary.flowLabel', { side: sideName })} />
          {losses.length > 0 ? <FlowList rows={losses} /> : null}

          {/* PlayStation money is part of Game Club profit: it sits in its panel and never adds to the total. */}
          {side.playstation ? (
            <div className={cn('mt-3 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5', toneClasses.playstation.surface)}>
              <div className="flex min-w-0 items-center gap-2">
                <IconChip icon={SIDE_ICONS.playstation} tone="playstation" size="sm" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">{t('playstation')}</p>
                  <p className="hyphens-auto break-words text-xs text-gray-500">
                    {t('hero.playstationTaken', {
                      withdrawn: formatCurrency(side.playstation.withdrawn),
                      earned: formatCurrency(side.playstation.earned),
                    })}
                  </p>
                </div>
              </div>
              {side.playstation.withdrawable === null ? (
                side.availablePending
                  ? <Skeleton className="h-5 w-20 shrink-0" />
                  : <p className="whitespace-nowrap text-base font-bold text-gray-400">—</p>
              ) : (
                <p className={cn('whitespace-nowrap text-base font-bold tabular-nums', metricToneClassName[toneForAmount(side.playstation.withdrawable)])}>
                  {formatCurrency(side.playstation.withdrawable)}
                </p>
              )}
            </div>
          ) : null}

          {/* The payment methods' own figures, one tap away (OWN-R07); collapsed by default. */}
          {methodsToggle ? (
            <div className="mt-3 border-t border-gray-100 pt-2">
              <TappableSurface
                onClick={methodsToggle.onToggle}
                expanded={methodsToggle.open}
                controls={methodsToggle.controls}
                chevron={false}
                className="-mx-2 w-[calc(100%+1rem)] rounded-lg px-2 py-2"
              >
                <span className="flex items-center justify-between gap-3 text-sm font-semibold text-gray-900">
                  {t('summary.byMethod')}
                  {/* The history month rows' chevron: ChevronDown turning 180° when open. */}
                  <span className="flex w-8 shrink-0 justify-center">
                    <ChevronDown
                      size={18}
                      aria-hidden="true"
                      className={cn('text-gray-500 transition-transform duration-200 motion-reduce:transition-none', methodsToggle.open && 'rotate-180')}
                    />
                  </span>
                </span>
              </TappableSurface>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}

function FlowList({ rows, label }: { rows: readonly FlowRow[]; label?: string }) {
  return (
    <ul aria-label={label} className="mt-3 divide-y divide-gray-100 border-t border-gray-100 text-sm">
      {rows.map((row) => {
        const RowIcon = row.icon;
        const dot = SPLIT_DOTS[row.key];
        const body = (
          <span className="flex items-center justify-between gap-3 py-2">
            <span className="flex min-w-0 items-center gap-2 text-gray-500">
              <RowIcon size={14} aria-hidden="true" className={cn('shrink-0', row.iconClassName)} />
              <span className="truncate">{row.label}</span>
              {dot ? <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-sm', dot)} /> : null}
            </span>
            <span className="whitespace-nowrap text-right font-semibold">{row.value}</span>
          </span>
        );
        // A row with records behind it (collected money) opens them; the rest are plain.
        return (
          <li key={row.key}>
            {row.href ? (
              <TappableSurface href={row.href} chevron={false} className="-mx-2 w-[calc(100%+1rem)] rounded-lg px-2">{body}</TappableSurface>
            ) : body}
          </li>
        );
      })}
    </ul>
  );
}

/** The month card while owner profit loads: its heading and both-sides line, then two side panels. */
export function MonthSummaryCardSkeleton() {
  return (
    <SkeletonCard padded={false} className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-gray-100 px-4 py-4 sm:px-5">
        <div className="flex items-start gap-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
          <div className="space-y-2">
            <Skeleton className="h-4 w-32" />
            <Skeleton className="h-3 w-52 max-w-full bg-gray-100" />
          </div>
        </div>
        <div className="space-y-2">
          <Skeleton className="h-7 w-40" />
          <Skeleton className="h-3 w-40 bg-gray-100" />
        </div>
      </div>
      <div className="grid divide-gray-100 max-md:divide-y md:grid-cols-2 md:divide-x">
        {[0, 1].map((panel) => (
          <div key={panel} className="p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-9 w-9 rounded-xl" />
                <div className="space-y-1.5">
                  <Skeleton className="h-4 w-24" />
                  <Skeleton className="h-3 w-16 bg-gray-100" />
                </div>
              </div>
              <Skeleton className="h-9 w-24 rounded-xl" />
            </div>
            <Skeleton className="mt-3 h-8 w-44 max-w-full" />
            <Skeleton className="mt-4 h-2 w-full rounded-full bg-gray-100" />
            <div className="mt-4 space-y-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex justify-between">
                  <Skeleton className="h-3 w-24 bg-gray-100" />
                  <Skeleton className="h-3 w-20" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}
