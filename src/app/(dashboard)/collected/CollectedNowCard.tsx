'use client';

import type { ReactNode } from 'react';
import { HandCoins } from 'lucide-react';
import { Card, HeadingSkeleton, Money, SectionHeading, SkeletonCard, SkeletonStatus, StatTile, toneForAmount } from '@/components/PresentationFoundation';
import { PAYMENT_METHOD_ICONS } from '@/components/paymentMethodIcons';
import { SIDE_ICONS } from '@/components/sideIcons';
import type { ByCollectedMethod, CollectedMethod } from '@/lib/calculations/collectedMoney';
import { cn } from '@/lib/utils';
import { MoneyTilesSkeleton, moneyTilesGridClassName } from '../reports/ReportsSkeleton';

const VALUE_CURRENCY = 'text-xs tracking-normal text-gray-500';

/**
 * What the collector holds (`collectedHeldNow`) at the end of the page's period:
 * today when the period reaches it, else the period's last day (the page names
 * that day in the title). The Game Club total, then each method, then the bar's
 * own tile (201), which is never part of the total. The Game Club total is the
 * figure Reports' "Collected" card shows. The heading carries the ways to move
 * it on (pay an expense, move to the reserve; only while the period reaches
 * today); a tile that is not zero opens the running ledger behind it, a zero
 * one stays plain. The total's icon carries the collected pile's green and the
 * bar tile's the bar's orange; the total and the bar stay in the warning tone
 * while they hold money, a method tile takes the tone of its amount.
 */
export function CollectedNowCard({ loading, title, description, totalLabel, barLabel, held, methods, methodLabel, actions, onOpenLedger }: {
  loading: boolean;
  title: string;
  description: string;
  totalLabel: string;
  /** The bar tile's label; its figure is `held.bar`, apart from the Game Club total. */
  barLabel: string;
  held: ByCollectedMethod;
  /** Methods with a tile: the club's own, and any other that holds money. */
  methods: readonly CollectedMethod[];
  methodLabel: (method: CollectedMethod) => string;
  /** The heading's buttons. */
  actions?: ReactNode;
  onOpenLedger: () => void;
}) {
  const count = methods.length + 2;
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
            accent="success"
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
          <StatTile
            variant="soft"
            icon={SIDE_ICONS.bar}
            accent="bar"
            label={barLabel}
            value={<Money amount={held.bar} currencyClassName={VALUE_CURRENCY} />}
            tone={held.bar > 0 ? 'warning' : toneForAmount(held.bar, 'default')}
            onClick={held.bar !== 0 ? onOpenLedger : undefined}
          />
        </div>
      )}
    </Card>
  );
}

/** The card while the page loads: heading with its buttons over `count` money tiles (the total, the methods and the bar). */
export function CollectedNowCardSkeleton({ count, action = true }: { count: number; action?: boolean }) {
  return (
    <SkeletonCard>
      <HeadingSkeleton action={action} />
      <MoneyTilesSkeleton count={count} className="mt-3" />
    </SkeletonCard>
  );
}
