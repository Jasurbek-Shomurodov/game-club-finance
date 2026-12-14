'use client';

import { useCallback, type ReactNode } from 'react';
import { BarBridge, BarBridgeSkeleton } from '@/components/bar/BarBridge';
import { useLocale, useTranslations } from 'next-intl';
import {
  Button,
  ButtonLink,
  DetailList,
  InlineAlert,
  LoadErrorAlert,
  Modal,
  Money,
  Skeleton,
  toneClasses,
} from '@/components/PresentationFoundation';
import {
  BAR_WITHDRAWALS_FROM_TILL_BEFORE,
  barTillBreakdown,
  type BarTillFlows,
  type BarTillLine,
} from '@/lib/calculations/barTillBreakdown';
import type { BarBridgeLine } from '@/lib/calculations/barSummary';
import { BAR_BALANCE_START } from '@/lib/calculations/collectedMoney';
import { capitalizeFirst, formatDateOnly } from '@/lib/formatters';
import { barBridgeLinks, collectedHref, type DateRange } from '@/lib/detailLinks';
import { canAccessPath } from '@/lib/permissions';
import { useClub } from '@/components/layout/DashboardShell';
import { createClient } from '@/lib/supabase/client';
import { fetchBarTillBreakdown } from '@/lib/supabase/barTillBreakdown';
import { loadBarSummary } from '@/lib/usecases/bar';
import { useClubQuery } from '@/lib/useClubQuery';

/** What the read gave: the flows, or null before migration 217. */
type Loaded = { flows: BarTillFlows | null };

const NOT_LOADED: Loaded = { flows: null };

export interface BarTillBreakdownModalProps {
  open: boolean;
  clubId: string | null;
  /** The club's business today: the breakdown runs from 1 July 2026 through it. */
  today: string;
  /** The card's figure, the bar till now (get_collection_balances). */
  till: number;
  /** The picked period, whose bridge from profit to money left the dialog reads when it opens. */
  range: DateRange;
  /** The picked period as the card's second line names it (`formatPeriodName`). */
  periodLabel: string;
  /** The picked period's own bar money left (`report.barLeft`). */
  periodLeft: number;
  /** The picked period's bar money details. */
  periodHref: string;
  onClose: () => void;
}

/**
 * Reports' "In the bar till now" tapped (REP-R88): how the bar till is made, from
 * 1 July 2026 through today, line by line, ending in the card's figure; then
 * the picked period's "From profit to money left" (REP-R94, `loadBarSummary`),
 * ending in its bar money left, which opens its bar money details.
 */
export function BarTillBreakdownModal(props: BarTillBreakdownModalProps) {
  if (!props.open || !props.clubId) return null;
  return <BarTillBreakdownDialog {...props} clubId={props.clubId} />;
}

function BarTillBreakdownDialog({ clubId, today, till, range, periodLabel, periodLeft, periodHref, onClose }: BarTillBreakdownModalProps & { clubId: string }) {
  const tb = useTranslations('bar');
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { role, featureAccess } = useClub();
  const load = useCallback(async (): Promise<Loaded> => ({
    flows: await fetchBarTillBreakdown(createClient(), clubId, today),
  }), [clubId, today]);
  const query = useClubQuery<Loaded>(load, NOT_LOADED);
  // The period's bridge, read only when the dialog opens; a failed read leaves the period link alone.
  const { from, to } = range;
  const loadBridge = useCallback(
    async () => (await loadBarSummary(createClient(), clubId, { from, to }, today)).period.bridge,
    [clubId, from, to, today],
  );
  const bridge = useClubQuery<BarBridgeLine[] | null>(loadBridge, null);

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={tb('tillNow')}
      description={t('barTill.description', {
        from: formatDateOnly(BAR_BALANCE_START, locale),
        to: formatDateOnly(today, locale),
      })}
      footer={<Button variant="primary" onClick={onClose}>{tc('close')}</Button>}
    >
      <BarTillBreakdownView
        loading={query.loading}
        failed={query.error}
        onRetry={() => void query.reload()}
        flows={query.data.flows}
        till={till}
        today={today}
        periodLabel={periodLabel}
        periodLeft={periodLeft}
        periodHref={periodHref}
        bridge={bridge.error ? null : bridge.data}
        bridgeLoading={bridge.loading}
        bridgeLinks={barBridgeLinks(range, (path) => Boolean(role && canAccessPath(role, featureAccess, path)))}
      />
    </Modal>
  );
}

export interface BarTillBreakdownViewProps {
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  /** Null before migration 217: no lines, only the figure and the period link. */
  flows: BarTillFlows | null;
  till: number;
  today: string;
  periodLabel: string;
  periodLeft: number;
  periodHref: string;
  /** The period's bridge from profit to money left; null while unknown (the period link stands alone). */
  bridge?: readonly BarBridgeLine[] | null;
  bridgeLoading?: boolean;
  /** What each bridge line opens (`barBridgeLinks`); money left opens `periodHref`. */
  bridgeLinks?: ReturnType<typeof barBridgeLinks>;
}

/** The dialog's body: the lines, the total, then the period's own bar money with its links. */
export function BarTillBreakdownView({ loading, failed, onRetry, flows, till, today, periodLabel, periodLeft, periodHref, bridge = null, bridgeLoading = false, bridgeLinks = {} }: BarTillBreakdownViewProps) {
  const tb = useTranslations('bar');
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const locale = useLocale();
  const lines = !loading && !failed && flows ? barTillBreakdown(flows, till) : [];
  const showsCollected = lines.some((line) => line.key === 'collected');
  const showsBridge = !bridgeLoading && Boolean(bridge && bridge.length > 0);
  const showsPeriodLink = !bridgeLoading && !showsBridge;

  const label = (line: BarTillLine): ReactNode => {
    switch (line.key) {
      case 'purchasesUncounted':
        return t('barTill.purchasesUncounted', { date: formatDateOnly(flows?.countedThrough ?? today, locale) });
      case 'withdrawals':
        return t('barTill.withdrawals', { date: formatDateOnly(BAR_WITHDRAWALS_FROM_TILL_BEFORE, locale) });
      case 'reserve':
        return t(line.amount > 0 ? 'barTill.reserveReturned' : 'barTill.reserve');
      default:
        return t(`barTill.${line.key}`);
    }
  };
  const signed = (amount: number) => (
    <Money
      amount={amount}
      showPlus
      currency={null}
      className={amount > 0 ? toneClasses.success.text : amount < 0 ? toneClasses.danger.text : undefined}
    />
  );

  return (
    <div className="space-y-4" data-testid="bar-till-breakdown">
      {loading ? (
        <div className="space-y-2.5 rounded-xl border border-gray-100 px-4 py-3" role="status" aria-label={tc('loading')} aria-busy="true">
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} className="flex items-center justify-between gap-4">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-4 w-24" />
            </div>
          ))}
        </div>
      ) : failed ? (
        <LoadErrorAlert onRetry={onRetry}>{t('barTill.loadFailed')}</LoadErrorAlert>
      ) : !flows ? (
        <InlineAlert variant="info">{t('barTill.unavailable')}</InlineAlert>
      ) : (
        <DetailList
          items={[
            ...lines.map((line) => ({ key: line.key, label: label(line), value: signed(line.amount) })),
            { key: 'total', label: <span className="font-semibold text-gray-900">{tb('tillNow')}</span>, value: <Money amount={till} className="font-bold" /> },
          ]}
        />
      )}
      {/* The picked period: from its profit to its own bar money left (the card's second line), which opens its bar money details. */}
      {bridgeLoading ? (
        <BarBridgeSkeleton />
      ) : showsBridge && bridge ? (
        <BarBridge lines={bridge} period={periodLabel} links={{ ...bridgeLinks, moneyLeft: periodHref }} help={false} />
      ) : null}
      {(showsPeriodLink || showsCollected) && (
        <div className="flex flex-wrap gap-2">
          {/* Without the bridge, the period's money left is its own link. */}
          {showsPeriodLink && (
            <ButtonLink href={periodHref} variant="outline" size="sm" arrow>
              {capitalizeFirst(tb('leftForPeriod', { period: periodLabel }), locale)}: <Money amount={periodLeft} className={periodLeft < 0 ? toneClasses.danger.text : undefined} />
            </ButtonLink>
          )}
          {showsCollected && (
            <ButtonLink href={collectedHref({ from: BAR_BALANCE_START, to: today })} variant="outline" size="sm" arrow>
              {t('barTill.openCollected')}
            </ButtonLink>
          )}
        </div>
      )}
    </div>
  );
}
