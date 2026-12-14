'use client';

import type { ReactNode } from 'react';
import { Banknote, DollarSign, HandCoins, PiggyBank, TrendingUp, Wallet, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Card,
  IconChip,
  LoadErrorAlert,
  SectionHeading,
  Skeleton,
  SkeletonCard,
  StatTile,
  metricToneClassName,
  toneForAmount,
  type Tone,
} from '@/components/PresentationFoundation';
import { useAppLocale } from '@/components/i18n/AppLocaleContext';
import { SOURCE_ICONS, SOURCE_TINTS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { formatPercentShare } from '@/components/charts/chartFormat';
import { formatCurrency, formatDollars } from '@/lib/formatters';
import { ownerProfitHistoryHref, reserveHistoryHref, reserveHref } from '@/lib/detailLinks';
import { cn } from '@/lib/utils';
import { OWNER_WITHDRAWAL_SOURCES, type OwnerWithdrawalSource } from '@/types';

/**
 * The month's owner profit: what is left to take of both sides that is not in
 * collected money, earned and withdrawn (OWN-R10, OWN-R11).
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

/**
 * Collected money on the month's day (`collectedWithdrawalDate`): loading, failed, or
 * per side. `taken` is what the owner took out of it in the month (218), null before 218.
 */
export type CollectedPool =
  | { status: 'loading' }
  | { status: 'error'; retrying: boolean; onRetry: () => void }
  | {
    status: 'ready';
    held: Record<OwnerWithdrawalSource, number>;
    /** The bar holds collected money from 2 July 2026 (201); before that day it has no tile. */
    showBar: boolean;
    taken: Record<OwnerWithdrawalSource, number> | null;
    /**
     * A past month: the day the figures are for (its last day) and the month, formatted; what
     * is held then is what a withdrawal for that month can still take. Null for the running month.
     */
    heldOn: { date: string; month: string } | null;
    /** The month's collected ledger (`collectedHref(monthRange(month))`). */
    href: string;
  };

/** What the reserve holds now (owners only). `taken` is the month's reserve withdrawals (218), null before 218. */
export interface ReservePool {
  sums: number;
  dollars: number;
  taken: number | null;
}

/**
 * "Where the money is" on Owner Profit (OWN-R61): month profit, collected money
 * and the reserve side by side, each with its own figures. They are three places
 * the same money can sit, so they are never added together. Collected money shows
 * for whoever may open /collected and is left out when its balances are unknown
 * (`collected` null); the reserve is the owner's only (`reserve` null otherwise).
 */
export function OwnerMoneyPools({ loading, monthLabel, profit, collected, reserve }: {
  /** Owner money is loading: the month profit and reserve figures are not known yet. */
  loading: boolean;
  /** The selected month, e.g. "December 2026". */
  monthLabel: string;
  profit: ProfitPool;
  collected: CollectedPool | null;
  reserve: ReservePool | null;
}) {
  const t = useTranslations('moneyTaken');
  const tp = useTranslations('reservePage');
  const tc = useTranslations('common');
  const { locale } = useAppLocale();
  const count = 1 + Number(collected !== null) + Number(reserve !== null);
  const takenDetail = (amount: number) => t('poolRow.takenInMonth', { month: monthLabel, amount: `${formatCurrency(amount)} ${tc('currency')}` });

  return (
    <section aria-label={t('poolRow.label')} className={cn('stagger grid gap-3', poolGridClassName(count))}>
      <Card as="section" aria-label={t('pools.profit')} className="flex flex-col">
        <PoolHeading
          icon={Wallet}
          tone="neutral"
          title={t('pools.profit')}
          description={t(profit.outsideCollected ? 'poolRow.profitNotCollected' : 'hero.leftToTake', { month: monthLabel })}
        />
        {/* Money in collected money is its own card: until it is known, what is left here is not. */}
        {!loading && profit.collectedError && collected?.status !== 'error' ? (
          <LoadErrorAlert className="mt-4" retrying={profit.collectedError.retrying} onRetry={profit.collectedError.onRetry}>
            {t('collectedLoadError')}
          </LoadErrorAlert>
        ) : !loading && profit.collectedError ? (
          // The Collected money card beside it already offers the retry.
          <p className="display-tight mt-4 text-[length:var(--type-stat)] leading-none text-gray-400">—</p>
        ) : loading || profit.leftToTake === null ? (
          <div className="mt-4" role="status" aria-label={tc('loading')}>
            <Skeleton className="h-8 w-48 max-w-full" />
          </div>
        ) : (
          <p className={cn('display-tight mt-4 break-words text-[length:var(--type-stat)] leading-none tabular-nums', metricToneClassName[toneForAmount(profit.leftToTake)])}>
            {formatCurrency(profit.leftToTake)}
            <span className="ml-1.5 text-sm font-medium tracking-normal text-gray-500">{tc('currency')}</span>
          </p>
        )}

        {/* How the amount left splits between the two businesses. */}
        {!loading && profit.leftToTake !== null && profit.leftToTake > 0 ? (
          <div className="mt-4">
            <div className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
              {OWNER_WITHDRAWAL_SOURCES.map((source) => (
                profit.shares[source] > 0 ? (
                  <div
                    key={source}
                    className={cn('grow-x h-full transition-[width] duration-300 motion-reduce:transition-none', SOURCE_TINTS[source].bar)}
                    style={{ width: `${profit.shares[source] * 100}%` }}
                  />
                ) : null
              ))}
            </div>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs text-gray-500">
              {OWNER_WITHDRAWAL_SOURCES.map((source) => (
                <li key={source} className="flex items-center gap-1.5">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', SOURCE_TINTS[source].dot)} aria-hidden="true" />
                  {t(`sources.${source}`)}
                  <span className="font-medium tabular-nums text-gray-700">{formatPercentShare(profit.shares[source], locale)}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Earned and withdrawn for both businesses. No page shows the two sides' cash earned
            together, so Earned stays plain (each side's card links to its own); Withdrawn opens the history tab. */}
        <div className="mt-auto grid gap-2 pt-4 sm:grid-cols-2">
          <StatTile
            variant="soft"
            icon={TrendingUp}
            label={t('hero.earned')}
            value={loading ? '—' : formatCurrency(profit.earned)}
            unit={loading ? undefined : tc('currency')}
          />
          <StatTile
            variant="soft"
            href={ownerProfitHistoryHref()}
            icon={HandCoins}
            label={loading ? t('hero.withdrawn') : `${t('hero.withdrawn')} · ${formatPercentShare(profit.withdrawnShare, locale)}`}
            value={loading ? '—' : formatCurrency(profit.withdrawn)}
            unit={loading ? undefined : tc('currency')}
          />
        </div>
      </Card>

      {collected ? (
        <Card as="section" aria-label={t('pools.collected')} className="flex flex-col">
          <PoolHeading
            icon={HandCoins}
            tone="success"
            title={t('pools.collected')}
            description={collected.status === 'ready' && collected.heldOn ? t('poolRow.heldOn', collected.heldOn) : t('poolRow.heldNow')}
          />
          {collected.status === 'loading' ? (
            <PoolTilesSkeleton className="mt-4" />
          ) : collected.status === 'error' ? (
            <LoadErrorAlert className="mt-4" retrying={collected.retrying} onRetry={collected.onRetry}>
              {t('collectedLoadError')}
            </LoadErrorAlert>
          ) : (
            <PoolTiles>
              {OWNER_WITHDRAWAL_SOURCES.filter((source) => source === 'game_club' || collected.showBar).map((source) => (
                <StatTile
                  key={source}
                  variant="soft"
                  href={collected.href}
                  icon={SOURCE_ICONS[source]}
                  accent={SOURCE_TONES[source]}
                  label={t(`sources.${source}`)}
                  value={formatCurrency(collected.held[source])}
                  unit={tc('currency')}
                  // Money still held by the collector keeps the warning tone, as on /collected.
                  tone={collected.held[source] > 0 ? 'warning' : toneForAmount(collected.held[source], 'default')}
                  detail={collected.taken ? takenDetail(collected.taken[source]) : undefined}
                />
              ))}
            </PoolTiles>
          )}
        </Card>
      ) : null}

      {reserve ? (
        <Card as="section" aria-label={t('pools.reserve')} className="flex flex-col">
          <PoolHeading icon={PiggyBank} tone="reserve" title={t('pools.reserve')} description={t('poolRow.heldNow')} />
          {loading ? (
            <PoolTilesSkeleton className="mt-4" />
          ) : (
            <PoolTiles>
              <StatTile
                variant="soft"
                href={reserveHistoryHref()}
                icon={Banknote}
                accent="reserve"
                label={tp('sumsPot')}
                value={formatCurrency(reserve.sums)}
                unit={tc('currency')}
                tone={toneForAmount(reserve.sums, 'default')}
                detail={reserve.taken !== null ? takenDetail(reserve.taken) : undefined}
              />
              <StatTile
                variant="soft"
                href={reserveHref()}
                icon={DollarSign}
                accent="reserve"
                label={tp('dollarsPot')}
                value={formatDollars(reserve.dollars)}
              />
            </PoolTiles>
          )}
        </Card>
      ) : null}
    </section>
  );
}

/** One column on phones (month profit first); from `lg` the cards share one row. */
function poolGridClassName(count: number) {
  return count >= 3 ? 'lg:grid-cols-3' : count === 2 ? 'lg:grid-cols-2' : undefined;
}

function PoolHeading({ icon, tone, title, description }: { icon: LucideIcon; tone: Tone; title: string; description: string }) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <IconChip icon={icon} tone={tone} />
      <SectionHeading title={title} description={description} />
    </div>
  );
}

function PoolTiles({ children }: { children: ReactNode }) {
  return <div className="mt-auto grid gap-2 pt-4 sm:grid-cols-2 lg:grid-cols-1">{children}</div>;
}

function PoolTilesSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('grid gap-2 sm:grid-cols-2 lg:grid-cols-1', className)}>
      <Skeleton className="h-[4.5rem] rounded-2xl bg-gray-100" />
      <Skeleton className="h-[4.5rem] rounded-2xl bg-gray-100" />
    </div>
  );
}

function PoolHeadingSkeleton() {
  return (
    <div className="flex items-center gap-3">
      <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
      <div className="space-y-1.5">
        <Skeleton className="h-4 w-28" />
        <Skeleton className="h-3 w-36 max-w-full bg-gray-100" />
      </div>
    </div>
  );
}

/**
 * The pool row while Owner Profit loads: month profit (heading, figure, split,
 * two tiles), then collected money and the reserve (heading, two tiles each).
 * The route does not know the role yet, so it shows all three.
 */
export function OwnerMoneyPoolsSkeleton({ collected = true, reserve = true }: { collected?: boolean; reserve?: boolean }) {
  const count = 1 + Number(collected) + Number(reserve);
  return (
    <div className={cn('grid gap-3', poolGridClassName(count))} aria-hidden="true">
      <SkeletonCard className="flex flex-col">
        <PoolHeadingSkeleton />
        <Skeleton className="mt-4 h-8 w-48 max-w-full" />
        <Skeleton className="mt-4 h-2 w-full rounded-full bg-gray-100" />
        <div className="mt-auto grid gap-2 pt-4 sm:grid-cols-2">
          <Skeleton className="h-16 rounded-2xl bg-gray-100" />
          <Skeleton className="h-16 rounded-2xl bg-gray-100" />
        </div>
      </SkeletonCard>
      {collected ? (
        <SkeletonCard className="flex flex-col">
          <PoolHeadingSkeleton />
          <PoolTilesSkeleton className="mt-auto pt-4" />
        </SkeletonCard>
      ) : null}
      {reserve ? (
        <SkeletonCard className="flex flex-col">
          <PoolHeadingSkeleton />
          <PoolTilesSkeleton className="mt-auto pt-4" />
        </SkeletonCard>
      ) : null}
    </div>
  );
}
