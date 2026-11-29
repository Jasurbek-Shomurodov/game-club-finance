'use client';

import type { ReactNode } from 'react';
import { HandCoins } from 'lucide-react';
import { Card, Money, SectionHeading, SkeletonStatus, StatTile, toneForAmount } from '@/components/PresentationFoundation';
import { HeadingSkeleton, SkeletonCard } from '@/components/charts/ChartSkeletons';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import type { ByCollectedMethod, CollectedMethod } from '@/lib/calculations/collectedMoney';
import { cn } from '@/lib/utils';
import { MoneyTilesSkeleton, moneyTilesGridClassName } from '../reports/ReportsSkeleton';

const VALUE_CURRENCY = 'text-xs tracking-normal text-gray-500';

/**
 * What the collector holds today (`collectedHeldNow`), whatever period the page
 * shows: the total, then each method. The figure Reports' "Collected" card
 * shows. The heading carries the ways to move it on (pay an expense, move to
 * the reserve); every tile opens the running ledger behind it.
 */
export function CollectedNowCard({ loading, title, description, totalLabel, held, methods, methodLabel, actions, onOpenLedger }: {
  loading: boolean;
  title: string;
  description: string;
  totalLabel: string;
  held: ByCollectedMethod;
  /** Methods with a tile: the club's own, and any other that holds money. */
  methods: readonly CollectedMethod[];
  methodLabel: (method: CollectedMethod) => string;
  /** The heading's buttons. */
  actions?: ReactNode;
  onOpenLedger: () => void;
}) {
  const count = methods.length + 1;
  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} description={description} action={actions} />
      {loading ? (
        <SkeletonStatus><MoneyTilesSkeleton count={count} className="mt-3" /></SkeletonStatus>
      ) : (
        <div className={cn(moneyTilesGridClassName(count), 'mt-3')}>
          <StatTile
            variant="soft"
            icon={HandCoins}
            label={totalLabel}
            value={<Money amount={held.total} currencyClassName={VALUE_CURRENCY} />}
            tone={held.total > 0 ? 'warning' : toneForAmount(held.total, 'default')}
            onClick={held.total !== 0 ? onOpenLedger : undefined}
          />
          {methods.map((method) => (
            <StatTile
              key={method}
              variant="soft"
              icon={PAYMENT_METHOD_ICONS[method]}
              label={methodLabel(method)}
              value={<Money amount={held[method]} currencyClassName={VALUE_CURRENCY} />}
              tone={toneForAmount(held[method], 'default')}
              onClick={held[method] !== 0 ? onOpenLedger : undefined}
            />
          ))}
        </div>
      )}
    </Card>
  );
}

/** The card while the page loads: heading with its buttons over `count` money tiles. */
export function CollectedNowCardSkeleton({ count, action = true }: { count: number; action?: boolean }) {
  return (
    <SkeletonCard>
      <HeadingSkeleton action={action} />
      <MoneyTilesSkeleton count={count} className="mt-3" />
    </SkeletonCard>
  );
}
