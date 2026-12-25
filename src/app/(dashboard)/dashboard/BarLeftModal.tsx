'use client';

import { useLocale, useTranslations } from 'next-intl';
import { BarBridge, type BarBridgeProps } from '@/components/bar/BarBridge';
import { BarTillBridge, BarTillBridgeSkeleton, type BarTillBridgeProps } from '@/components/bar/BarTillBridge';
import { Button, Modal, Money, StatTileRow } from '@/components/PresentationFoundation';
import { capitalizeFirst, formatCurrency } from '@/lib/formatters';

export interface BarLeftViewProps {
  /** The month's "From profit to money left" (`data.bar.bridge`), ending in the tile's figure. */
  bridge: BarBridgeProps['lines'];
  bridgeLinks?: BarBridgeProps['links'];
  /** The month as every screen names it (`formatPeriodName`). */
  period: string;
  /** The till line's figure ("In the bar till now"); null while unknown and for a past month. */
  tillNow?: number | null;
  /** From the month's bar left to the till now; null while unknown and for a past month. */
  tillBridge?: BarTillBridgeProps['lines'] | null;
  /** The till or its bridge is still being read (never for a past month). */
  tillLoading?: boolean;
  /** What each line of the bridge to the till opens; `tillNow` is also the lone till row's. */
  tillLinks?: BarTillBridgeProps['links'];
  /** The member may open Owner Profit: the owner's withdrawals keep their own name. */
  ownerWithdrawals?: boolean;
}

/**
 * The dialog's body: the bar's two bridges one under the other, each with its
 * "?". The second is the running month's only; when it is unknown but the till
 * is known, the till stands alone in its place. It reads and computes nothing.
 */
export function BarLeftView({ bridge, bridgeLinks, period, tillNow = null, tillBridge = null, tillLoading = false, tillLinks = {}, ownerWithdrawals = false }: BarLeftViewProps) {
  const tb = useTranslations('bar');
  const tc = useTranslations('common');
  return (
    <div className="space-y-5" data-testid="bar-left">
      <BarBridge lines={bridge} period={period} links={bridgeLinks} />
      {tillLoading ? (
        <div role="status" aria-label={tc('loading')} aria-busy="true">
          <BarTillBridgeSkeleton />
        </div>
      ) : tillBridge ? (
        <BarTillBridge lines={tillBridge} period={period} links={tillLinks} ownerWithdrawals={ownerWithdrawals} />
      ) : tillNow !== null ? (
        <StatTileRow
          label={tb('tillNow')}
          value={<Money amount={tillNow} />}
          href={tillLinks.tillNow}
          ariaLabel={`${tb('tillNow')}: ${formatCurrency(tillNow)} ${tc('currency')}`}
        />
      ) : null}
    </div>
  );
}

/**
 * "Bar left for {period}" tapped on the Dashboard's bar card, or the "In the
 * bar till now" line under it: how the bar's profit becomes its money left,
 * then how that becomes what is in the till now (DASH-R50, R52).
 */
export function BarLeftModal({ open, onClose, ...view }: BarLeftViewProps & { open: boolean; onClose: () => void }) {
  const tb = useTranslations('bar');
  const tc = useTranslations('common');
  const locale = useLocale();
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={capitalizeFirst(tb('leftForPeriod', { period: view.period }), locale)}
      footer={<Button variant="primary" onClick={onClose}>{tc('close')}</Button>}
    >
      <BarLeftView {...view} />
    </Modal>
  );
}
