'use client';

import { Banknote, HandCoins, ReceiptText, ShoppingCart } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card, HeadingSkeleton, LoadErrorAlert, Money, SectionHeading, SkeletonCard, SkeletonStatus, StatTile } from '@/components/PresentationFoundation';
import { SIDE_ICONS } from '@/components/sideIcons';
import type { BarPeriodLinkKey } from '@/lib/detailLinks';
import type { ClubBarSummary } from '@/lib/usecases/bar';
import { cn } from '@/lib/utils';
import { MoneyTilesSkeleton, moneyTilesGridClassName } from '../reports/ReportsSkeleton';

const VALUE_CURRENCY = 'text-xs tracking-normal text-gray-500';
/** Sales, stock bought, expenses, taken and the till now. */
const TILE_COUNT = 5;

/** Nothing of the bar to show: no figure in the period and nothing in its till. An unknown `taken` is not nothing. */
function hasNoBar({ period, taken, tillNow }: ClubBarSummary): boolean {
  return period.sales === 0 && period.purchases === 0 && period.expenses === 0 && taken === 0 && !tillNow;
}

/**
 * The bar for the page's period (COL-R69): what it sold, the stock bought for
 * it, its expenses and the cash the collector took, then what is in the bar
 * till now, which counts every earlier month too, so the tiles do not add up
 * to it. Every figure is `loadBarSummary`'s, as Reports, the Dashboard and the
 * bar money details show it. A failed read shows its own retry here and leaves
 * the rest of the page alone; a club with nothing of the bar sees no card. A
 * figure opens its records (`barPeriodLinks`, or the ledger below for what was
 * taken); a zero one stays plain, except the till, whose breakdown is on
 * Reports whatever it holds.
 */
export function CollectedBarCard({ loading, failed, onRetry, summary, title, links, onOpenLedger }: {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  /** Null until the first read lands. */
  summary: ClubBarSummary | null;
  title: string;
  links: Partial<Record<BarPeriodLinkKey, string>>;
  onOpenLedger: () => void;
}) {
  const t = useTranslations('reports');
  const tb = useTranslations('bar');
  const tp = useTranslations('reports.collectedPage.barPeriod');

  if (!failed && !loading && summary && hasNoBar(summary)) return null;

  function figures({ period, taken, tillNow }: ClubBarSummary) {
    const money = (amount: number) => <Money amount={amount} currencyClassName={VALUE_CURRENCY} />;
    return (
      <div className={cn(moneyTilesGridClassName(tillNow === null ? TILE_COUNT - 1 : TILE_COUNT), 'mt-3')}>
        <StatTile
          variant="soft"
          icon={SIDE_ICONS.bar}
          accent="bar"
          label={t('barSales')}
          value={money(period.sales)}
          href={period.sales !== 0 ? links.sales : undefined}
        />
        <StatTile
          variant="soft"
          icon={ShoppingCart}
          label={t('barPurchases')}
          value={money(period.purchases)}
          href={period.purchases !== 0 ? links.purchases : undefined}
        />
        <StatTile
          variant="soft"
          icon={ReceiptText}
          label={t('barTill.expenses')}
          value={money(period.expenses)}
          href={period.expenses !== 0 ? links.expenses : undefined}
        />
        <StatTile
          variant="soft"
          icon={HandCoins}
          accent="success"
          label={tp('taken')}
          // Unknown (a failed read) is a dash, never a false 0.
          value={taken === null ? '—' : money(taken)}
          detail={taken === 0 && tillNow !== null && tillNow > 0 ? tp('takenNote') : undefined}
          onClick={taken ? onOpenLedger : undefined}
        />
        {tillNow !== null && (
          <StatTile
            variant="soft"
            icon={Banknote}
            accent="bar"
            label={tb('tillNow')}
            value={money(tillNow)}
            href={links.tillNow}
          />
        )}
      </div>
    );
  }

  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} />
      {failed ? (
        <LoadErrorAlert className="mt-3" retrying={loading} onRetry={onRetry}>{t('loadError')}</LoadErrorAlert>
      ) : loading || !summary ? (
        <SkeletonStatus><MoneyTilesSkeleton count={TILE_COUNT} className="mt-3" /></SkeletonStatus>
      ) : figures(summary)}
    </Card>
  );
}

/** The card while the page loads: its heading over the five tiles. */
export function CollectedBarCardSkeleton() {
  return (
    <SkeletonCard>
      <HeadingSkeleton description={false} />
      <MoneyTilesSkeleton count={TILE_COUNT} className="mt-3" />
    </SkeletonCard>
  );
}
