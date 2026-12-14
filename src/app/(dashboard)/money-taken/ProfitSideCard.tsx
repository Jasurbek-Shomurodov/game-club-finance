'use client';

import type { ReactNode } from 'react';
import { CalendarArrowUp, HandCoins, PackageMinus, PiggyBank, TrendingUp, TriangleAlert, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Card,
  IconChip,
  Skeleton,
  SkeletonCard,
  StatTileRow,
  TappableSurface,
  metricToneClassName,
  toneClasses,
  toneForAmount,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { SIDE_ICONS } from '@/components/sideIcons';
import { SOURCE_ICONS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { formatPercentShare } from '@/components/charts/chartFormat';
import { formatCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import type { OwnerWithdrawalSource } from '@/types';

/** One side's month on Owner Profit (OWN-R05, OWN-R06). Optional facts are null when they are not shown. */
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
  /** The part of what was left that sits in collected money (its own pool); null when unknown or zero. */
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
  /** The PlayStation strip inside the Game Club card; null when it has nothing to show. `withdrawable` null while unknown. */
  playstation: { withdrawable: number | null; withdrawn: number; earned: number } | null;
}

/** Colour keys tying the split bar to its rows below. */
const SPLIT_DOTS: Record<string, string> = {
  withdrawn: toneClasses.bar.solid,
  reserved: toneClasses.reserve.solid,
  collected: toneClasses.warning.solid,
};

/**
 * One side's month as a bar: what was withdrawn, what went into the reserve
 * and what is still left to take. The figures themselves are in the rows
 * below; the bar shows their proportions at a glance.
 */
function ProfitSplitBar({ withdrawn, reserved, collected, left, label }: { withdrawn: number; reserved: number; collected: number; left: number; label: string }) {
  const parts = [
    { key: 'withdrawn', value: withdrawn, className: toneClasses.bar.solid },
    { key: 'reserved', value: reserved, className: toneClasses.reserve.solid },
    { key: 'collected', value: collected, className: toneClasses.warning.solid },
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

/**
 * A side card (Game Club or Bar): amount left, its split bar, then Earned,
 * Withdrawn and the facts that are not zero. The card opens the side's money
 * details for the month (`href`, OWN-R38). When part of what was left sits in
 * collected money, a "Collected" line under it says how much and opens the
 * Collected page (`collectedHref`), so the card still reads earned − withdrawn
 * − reserve − collected = left.
 */
export function ProfitSideCard({ side, loading, href, collectedHref, carriedCell }: {
  side: ProfitSide;
  loading: boolean;
  href: string;
  /** The month's collected ledger; null when the viewer cannot open it (the line stays plain). */
  collectedHref: string | null;
  /** Renders a carried amount the way the breakdown table does. */
  carriedCell: (amount: number) => ReactNode;
}) {
  const t = useTranslations('moneyTaken');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const reserved = side.reserved;
  const facts: { key: string; icon: LucideIcon; iconClassName: string; label: string; value: ReactNode }[] = [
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
          <span className="ml-1.5 text-xs font-normal text-gray-500">{formatPercentShare(side.withdrawnShare, locale)}</span>
        </span>
      ),
    },
  ];
  if (reserved !== 0) {
    facts.push({
      key: 'reserved',
      icon: PiggyBank,
      iconClassName: toneClasses.reserve.text,
      label: t('hero.reserved'),
      value: <span className={cn('tabular-nums', toneClasses.reserve.text)}>{formatCurrency(reserved)}</span>,
    });
  }
  if (side.lost !== null) {
    facts.push({
      key: 'lost',
      icon: TriangleAlert,
      iconClassName: 'text-danger-500',
      label: t('hero.lost'),
      value: <span className="tabular-nums text-danger-600">{formatCurrency(side.lost)}</span>,
    });
  }
  if (side.writeOffs !== null) {
    facts.push({
      key: 'writeOffs',
      icon: PackageMinus,
      iconClassName: 'text-danger-500',
      label: t('heroWriteOffs'),
      value: <span className="tabular-nums text-danger-600">{formatCurrency(side.writeOffs)}</span>,
    });
  }
  if (side.carried !== null) {
    facts.push({
      key: 'carried',
      icon: CalendarArrowUp,
      iconClassName: 'text-gray-500',
      label: t('carriedColumn'),
      value: carriedCell(side.carried),
    });
  }

  const collected = side.collected !== null && side.collected > 0 ? side.collected : null;
  const content = (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <IconChip icon={SOURCE_ICONS[side.source]} tone={SOURCE_TONES[side.source]} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">{t(`sources.${side.source}`)}</p>
          <p className="flex items-center gap-1.5 text-xs text-gray-500">{t('hero.leftToTakeShort')}<span aria-hidden="true" className="h-2 w-2 rounded-sm bg-success-500" /></p>
        </div>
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
          {side.available === null ? (
            side.availablePending ? (
              <div className="mt-4" role="status" aria-label={tc('loading')}>
                <Skeleton className="h-8 w-40 max-w-full" />
              </div>
            ) : (
              <p className="mt-4 text-3xl font-bold leading-none text-gray-400">—</p>
            )
          ) : (
            <p className={cn('mt-4 break-words text-3xl font-bold leading-none tracking-tight tabular-nums', metricToneClassName[toneForAmount(side.available)])}>
              {formatCurrency(side.available)}
              <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
            </p>
          )}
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

          {/* PlayStation money is part of Game Club profit, so it sits inside its card and never adds to the total. */}
          {side.playstation ? (
            <div className={cn('mt-2 flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5', toneClasses.playstation.surface)}>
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
        </>
      )}
    </>
  );

  // Full height, so the two side cards of a row share their height (OWN-R01).
  if (loading || collected === null) return <Card href={href} className="h-full">{content}</Card>;

  // The card's own link and the Collected line are two taps of their own: a link never holds another.
  return (
    <Card padding="none" className="flex h-full flex-col overflow-hidden">
      <TappableSurface href={href} className="flex-1 rounded-t-2xl p-4 pr-8 sm:p-5 sm:pr-9">{content}</TappableSurface>
      <div className="border-t border-gray-100 px-2 py-1.5 sm:px-3">
        <StatTileRow
          icon={Wallet}
          accent="warning"
          label={(
            <span className="flex items-center gap-1.5">
              {t('hero.collected')}
              <span aria-hidden="true" className={cn('h-2 w-2 shrink-0 rounded-sm', SPLIT_DOTS.collected)} />
            </span>
          )}
          value={`${formatCurrency(collected)} ${tc('currency')}`}
          href={collectedHref ?? undefined}
          ariaLabel={collectedHref ? `${t('hero.collected')}: ${formatCurrency(collected)} ${tc('currency')}` : undefined}
        />
      </div>
    </Card>
  );
}

/** A side card while owner profit loads: its heading, the amount, the split bar and three fact rows. */
export function ProfitSideCardSkeleton() {
  return (
    <SkeletonCard className="h-full">
      <div className="flex items-center gap-2.5">
        <Skeleton className="h-9 w-9 rounded-xl" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-3 w-16 bg-gray-100" />
        </div>
      </div>
      <Skeleton className="mt-4 h-8 w-44 max-w-full" />
      <Skeleton className="mt-4 h-2 w-full rounded-full bg-gray-100" />
      <div className="mt-4 space-y-3">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex justify-between">
            <Skeleton className="h-3 w-24 bg-gray-100" />
            <Skeleton className="h-3 w-20" />
          </div>
        ))}
      </div>
    </SkeletonCard>
  );
}
