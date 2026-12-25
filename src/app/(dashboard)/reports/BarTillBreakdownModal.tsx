'use client';

import { useCallback, type ReactNode } from 'react';
import { BarBridge, BarBridgeSkeleton } from '@/components/bar/BarBridge';
import { BarTillBridge, BarTillBridgeSkeleton } from '@/components/bar/BarTillBridge';
import { TillShort } from '@/components/bar/TillShort';
import { useLocale, useTranslations } from 'next-intl';
import {
  Button,
  ButtonLink,
  DetailList,
  InlineAlert,
  LoadErrorAlert,
  Modal,
  Money,
  SectionHeading,
  Skeleton,
  TextLink,
  toneClasses,
} from '@/components/PresentationFoundation';
import {
  BAR_WITHDRAWALS_FROM_TILL_BEFORE,
  barMoneyNowFigures,
  barTillBreakdown,
  type BarTillFlows,
  type BarTillLine,
} from '@/lib/calculations/barTillBreakdown';
import type { BarBridgeLine } from '@/lib/calculations/barSummary';
import type { BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { BAR_BALANCE_START, BAR_CARRIED_FROM_MONTH } from '@/lib/calculations/collectedMoney';
import { capitalizeFirst, formatDateOnly, formatYearMonth } from '@/lib/formatters';
import { barBridgeLinks, barTillBridgeLinks, collectedHref, ownerProfitHistoryHref, ownerProfitHref, type DateRange } from '@/lib/detailLinks';
import { canAccessPath } from '@/lib/permissions';
import { useClub } from '@/components/layout/DashboardShell';
import { createClient } from '@/lib/supabase/client';
import { fetchBarTillBreakdown } from '@/lib/supabase/barTillBreakdown';
import { loadBarSummary, type BarMoneyNow } from '@/lib/usecases/bar';
import { useClubQuery } from '@/lib/useClubQuery';

/** What the read gave: the flows, or null before migration 217. */
type Loaded = { flows: BarTillFlows | null };

const NOT_LOADED: Loaded = { flows: null };

/** The picked period's two bridges, from `loadBarSummary`. */
type Bridges = { bridge: BarBridgeLine[]; tillBridge: BarTillBridgeLine[] | null };

export interface BarTillBreakdownModalProps {
  open: boolean;
  clubId: string | null;
  /** The club's business today: the breakdown runs from `BAR_BALANCE_START` through it. */
  today: string;
  /** The card's figures (`loadBarMoneyNow`); null while unknown: the dialog then stays closed. */
  now: BarMoneyNow | null;
  /** The picked period, whose bridge from profit to money left the dialog reads when it opens. */
  range: DateRange;
  /** The picked period as every screen names it (`formatPeriodName`). */
  periodLabel: string;
  /** The picked period's own bar money left (`report.barLeft`). */
  periodLeft: number;
  /** The picked period's bar money details. */
  periodHref: string;
  onClose: () => void;
}

/**
 * Reports' "Bar money now" tapped (REP-R88): first the card's own figures
 * (collected, in the till, together), then the picked period's "From bar left
 * for {period} to the till now" (REP-R95) and how the bar till is made, from
 * what was carried over into `BAR_BALANCE_START` (REP-R97) through today, line by line, both ending in the card's
 * till, below zero when it is short; then the picked period's "From profit to money left"
 * (REP-R94), ending in its bar money left, which opens its bar money details.
 * Both bridges come from one `loadBarSummary` read when the dialog opens.
 */
export function BarTillBreakdownModal(props: BarTillBreakdownModalProps) {
  if (!props.open || !props.clubId || !props.now) return null;
  return <BarTillBreakdownDialog {...props} clubId={props.clubId} now={props.now} />;
}

function BarTillBreakdownDialog({ clubId, today, now, range, periodLabel, periodLeft, periodHref, onClose }: BarTillBreakdownModalProps & { clubId: string; now: BarMoneyNow }) {
  const tb = useTranslations('bar');
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const locale = useLocale();
  const { role, featureAccess } = useClub();
  const load = useCallback(async (): Promise<Loaded> => ({
    flows: await fetchBarTillBreakdown(createClient(), clubId, today),
  }), [clubId, today]);
  const query = useClubQuery<Loaded>(load, NOT_LOADED);
  // The period's two bridges, read only when the dialog opens; a failed read leaves the period link alone.
  const { from, to } = range;
  // The card names a shortfall only when it knows it; the bridge to the till then ends in it too.
  const shortfallKnown = now.shortfall !== null;
  const loadBridges = useCallback(async (): Promise<Bridges> => {
    const summary = await loadBarSummary(createClient(), clubId, { from, to }, today, { tillShortfall: shortfallKnown });
    return { bridge: summary.period.bridge, tillBridge: summary.tillBridge };
  }, [clubId, from, shortfallKnown, to, today]);
  const bridges = useClubQuery<Bridges | null>(loadBridges, null);
  const canOpen = (path: string) => Boolean(role && canAccessPath(role, featureAccess, path));
  const tillBridge = bridges.error ? null : bridges.data?.tillBridge ?? null;

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title={shortfallKnown ? tb('moneyNow') : tb('tillNow')}
      description={shortfallKnown
        ? tb('moneyNowHint', { date: formatDateOnly(BAR_BALANCE_START, locale) })
        : t('barTill.description', {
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
        now={now}
        today={today}
        periodLabel={periodLabel}
        periodLeft={periodLeft}
        periodHref={periodHref}
        bridge={bridges.error ? null : bridges.data?.bridge ?? null}
        bridgeLoading={bridges.loading}
        bridgeLinks={barBridgeLinks(range, canOpen, { currentMonth: today.slice(0, 7), owner: role === 'owner' })}
        tillBridge={tillBridge}
        tillBridgeLinks={tillBridge ? barTillBridgeLinks(range, { canOpen }) : {}}
        ownerWithdrawals={canOpen(ownerProfitHref())}
        carriedOverHref={canOpen(ownerProfitHistoryHref()) ? ownerProfitHistoryHref() : undefined}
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
  /** The card's figures: the same three open the dialog, and both lists end in its till. */
  now: BarMoneyNow;
  today: string;
  periodLabel: string;
  periodLeft: number;
  periodHref: string;
  /** The period's bridge from profit to money left; null while unknown (the period link stands alone). */
  bridge?: readonly BarBridgeLine[] | null;
  bridgeLoading?: boolean;
  /** What each bridge line opens (`barBridgeLinks`); money left opens `periodHref`. */
  bridgeLinks?: ReturnType<typeof barBridgeLinks>;
  /**
   * From the period's bar left to the till now (`loadBarSummary`'s `tillBridge`); null while
   * unknown. Shown only when it ends in the card's till (its shortfall below zero), so the dialog never shows two tills.
   */
  tillBridge?: readonly BarTillBridgeLine[] | null;
  /** What each line of the bridge to the till opens (`barTillBridgeLinks`). */
  tillBridgeLinks?: ReturnType<typeof barTillBridgeLinks>;
  /** The member may open Owner Profit: the owner's withdrawals keep their name in the bridge to the till. */
  ownerWithdrawals?: boolean;
  /** Owner Profit's history, where the money carried over is listed; undefined for a member who may not open it: the line is then plain. */
  carriedOverHref?: string;
}

/** The dialog's body: the card's figures, how the till is made, then the period's own bar money with its links. */
export function BarTillBreakdownView({ loading, failed, onRetry, flows, now, today, periodLabel, periodLeft, periodHref, bridge = null, bridgeLoading = false, bridgeLinks = {}, tillBridge = null, tillBridgeLinks = {}, ownerWithdrawals = false, carriedOverHref }: BarTillBreakdownViewProps) {
  const tb = useTranslations('bar');
  const t = useTranslations('reports');
  const tc = useTranslations('common');
  const locale = useLocale();
  const figures = barMoneyNowFigures(now);
  // Where both lists end: the card's till, or the shortfall below zero.
  const tillEnd = figures?.tillEnd ?? now.till;
  const lines = !loading && !failed && flows ? barTillBreakdown(flows, tillEnd) : [];
  const showsCollected = lines.some((line) => line.key === 'collected');
  const showsBridge = !bridgeLoading && Boolean(bridge && bridge.length > 0);
  const showsPeriodLink = !bridgeLoading && !showsBridge;
  // The bridge to the till ends in the card's till; a read that saw the till move since is left out.
  const showsTillBridge = !bridgeLoading && Boolean(tillBridge && tillBridge.at(-1)?.amount === tillEnd);

  const label = (line: BarTillLine): ReactNode => {
    switch (line.key) {
      case 'carriedOver': {
        const name = capitalizeFirst(tb('carriedOver', { month: formatYearMonth(BAR_CARRIED_FROM_MONTH, locale) }), locale);
        return carriedOverHref ? <TextLink href={carriedOverHref}>{name}</TextLink> : name;
      }
      case 'withdrawals':
        return t('barTill.withdrawals', { date: formatDateOnly(BAR_WITHDRAWALS_FROM_TILL_BEFORE, locale) });
      case 'reserve':
        return t(line.amount > 0 ? 'barTill.reserveReturned' : 'barTill.reserve');
      default:
        return t(`barTill.${line.key}`);
    }
  };
  const totalLabel = (name: string) => <span className="font-semibold text-gray-900">{name}</span>;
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
      {/* The card's figures, adding up as there; the till alone while its shortfall is unknown. */}
      <DetailList
        items={figures ? [
          { key: 'collected', label: tb('moneyNowCollected'), value: <Money amount={figures.collected} /> },
          {
            key: 'till',
            label: tb('moneyNowTill'),
            value: figures.shortfall > 0
              ? <><TillShort amount={figures.shortfall} /><span className="block text-xs font-normal text-gray-500">{tb('tillShortReason')}</span></>
              : <Money amount={figures.till} />,
          },
          { key: 'total', label: totalLabel(tb('moneyNow')), value: <Money amount={figures.total} signed className="font-bold" /> },
        ] : [
          { key: 'till', label: totalLabel(tb('tillNow')), value: <Money amount={now.till} className="font-bold" /> },
          { key: 'collected', label: tb('moneyNowCollected'), value: <Money amount={now.collected} /> },
        ]}
      />
      {/* The picked period: from its bar left to the till now (the card's till). */}
      {bridgeLoading ? (
        <BarTillBridgeSkeleton />
      ) : showsTillBridge && tillBridge ? (
        <BarTillBridge lines={tillBridge} period={periodLabel} links={{ ...tillBridgeLinks, periodLeft: periodHref }} ownerWithdrawals={ownerWithdrawals} help={false} />
      ) : null}
      <div>
        {/* How the till is made since its first day, ending in the card's till as the bridge does. */}
        <SectionHeading as="h3" size="label" className="mb-1" title={t('barTill.sinceStart', { date: formatDateOnly(BAR_BALANCE_START, locale) })} />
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
              {
                key: 'total',
                label: totalLabel(tb(figures ? 'moneyNowTill' : 'tillNow')),
                value: tillEnd < 0 ? <TillShort amount={-tillEnd} className="font-bold" /> : <Money amount={tillEnd} className="font-bold" />,
              },
            ]}
          />
        )}
      </div>
      {/* The picked period: from its profit to its own bar money left, which opens its bar money details. */}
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
