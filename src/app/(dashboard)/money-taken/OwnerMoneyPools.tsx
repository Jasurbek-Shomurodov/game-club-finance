'use client';

import type { ReactNode } from 'react';
import { Banknote, DollarSign, HandCoins, PiggyBank, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  Card,
  IconChip,
  LoadErrorAlert,
  SectionHeading,
  Skeleton,
  SkeletonCard,
  StatTile,
  toneForAmount,
  type Tone,
} from '@/components/PresentationFoundation';
import { SOURCE_ICONS, SOURCE_TONES } from '@/components/owner-money/profitIcons';
import { formatCurrency, formatDollars } from '@/lib/formatters';
import { reserveHistoryHref, reserveHref } from '@/lib/detailLinks';
import { cn } from '@/lib/utils';
import { OWNER_WITHDRAWAL_SOURCES, type OwnerWithdrawalSource } from '@/types';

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
    /** The bar holds collected money from `BAR_BALANCE_START` (1 December 2026, 230); before that day it has no tile. */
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
 * "Where the money is now" on Owner Profit (OWN-R61): collected money and the
 * reserve, four compact tiles in one card (one column on phones, two from `sm`,
 * one row of four from `lg`). They are places the same money can sit, so they are never added
 * together, and month profit is not among them (it is the month card above,
 * whose left to take holds collected money and names that part). Collected money shows for whoever may open
 * /collected and is left out when its balances are unknown (`collected` null);
 * the reserve is the owner's only (`reserve` null otherwise). With neither, the
 * card is left out.
 */
export function OwnerMoneyPools({ loading, monthLabel, collected, reserve }: {
  /** Owner money is loading: the reserve figures are not known yet. */
  loading: boolean;
  /** The selected month, e.g. "December 2026". */
  monthLabel: string;
  collected: CollectedPool | null;
  reserve: ReservePool | null;
}) {
  const t = useTranslations('moneyTaken');
  const tp = useTranslations('reservePage');
  const tc = useTranslations('common');
  if (!collected && !reserve) return null;
  const takenDetail = (amount: number) => t('poolRow.takenInMonth', { month: monthLabel, amount: `${formatCurrency(amount)} ${tc('currency')}` });
  const heldOn = collected?.status === 'ready' ? collected.heldOn : null;

  return (
    <Card as="section" aria-label={t('poolRow.label')}>
      {/* The card holds today's balances; only collected money may be read on a past month's last day, so that day is its own note. */}
      <SectionHeading title={t('poolRow.title')} description={t('poolRow.heldNow')} />
      <div className={cn('stagger mt-4 grid gap-3', collected && reserve && 'lg:grid-cols-2')}>
        {collected ? (
          <PoolGroup icon={HandCoins} tone="success" title={t('pools.collected')} note={heldOn ? t('poolRow.heldOn', heldOn) : t('poolRow.heldNow')}>
            {collected.status === 'loading' ? (
              <PoolTilesSkeleton />
            ) : collected.status === 'error' ? (
              <LoadErrorAlert className="sm:col-span-2" retrying={collected.retrying} onRetry={collected.onRetry}>
                {t('collectedLoadError')}
              </LoadErrorAlert>
            ) : (
              OWNER_WITHDRAWAL_SOURCES.filter((source) => source === 'game_club' || collected.showBar).map((source) => (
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
              ))
            )}
          </PoolGroup>
        ) : null}

        {reserve ? (
          <PoolGroup icon={PiggyBank} tone="reserve" title={t('pools.reserve')} note={t('poolRow.heldNow')}>
            {loading ? (
              <PoolTilesSkeleton />
            ) : (
              <>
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
              </>
            )}
          </PoolGroup>
        ) : null}
      </div>
    </Card>
  );
}

/** One place money sits: its name and which day its balances are for, then its two tiles (side by side from `sm`). */
function PoolGroup({ icon: Icon, tone, title, note, children }: { icon: LucideIcon; tone: Tone; title: string; note: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0">
      <div className="flex items-start gap-1.5">
        <IconChip icon={Icon} tone={tone} size="sm" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">{title}</p>
          <p className="text-xs text-gray-500">{note}</p>
        </div>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">{children}</div>
    </section>
  );
}

function PoolTilesSkeleton() {
  return (
    <>
      <Skeleton className="h-[5.5rem] rounded-2xl bg-gray-100" />
      <Skeleton className="h-[5.5rem] rounded-2xl bg-gray-100" />
    </>
  );
}

/**
 * "Where the money is now" while Owner Profit loads: its heading and the two
 * groups of two tiles. The route does not know the role yet, so it shows both.
 */
export function OwnerMoneyPoolsSkeleton({ collected = true, reserve = true }: { collected?: boolean; reserve?: boolean }) {
  if (!collected && !reserve) return null;
  const group = (
    <div className="min-w-0">
      <div className="flex items-start gap-1.5">
        <Skeleton className="h-7 w-7 rounded-lg" />
        <div className="space-y-1.5">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-3 w-40 max-w-full bg-gray-100" />
        </div>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2"><PoolTilesSkeleton /></div>
    </div>
  );
  return (
    <SkeletonCard>
      <div className="space-y-2">
        <Skeleton className="h-4 w-44" />
        <Skeleton className="h-3 w-24 bg-gray-100" />
      </div>
      <div className={cn('mt-4 grid gap-3', collected && reserve && 'lg:grid-cols-2')}>
        {collected ? group : null}
        {reserve ? group : null}
      </div>
    </SkeletonCard>
  );
}
