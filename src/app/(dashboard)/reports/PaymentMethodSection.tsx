'use client';

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { CircleDollarSign, HandCoins, Landmark, PiggyBank } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Card, Money, SectionHeading, SkeletonStatus, StatTile, StatTileRow, toneClasses, toneForAmount } from '@/components/PresentationFoundation';
import { TillShort } from '@/components/bar/TillShort';
import { SIDE_ICONS } from '@/components/sideIcons';
import { barMoneyNowFigures } from '@/lib/calculations/barTillBreakdown';
import type { CollectedMethod } from '@/lib/calculations/collectedMoney';
import { formatCurrency, formatDollars } from '@/lib/formatters';
import type { BarMoneyNow } from '@/lib/usecases/bar';
import { cn } from '@/lib/utils';
import type { PaymentMethodFigure } from './MethodDaysModal';
import { WhereaboutsSkeleton, moneyTilesGridClassName, whereaboutsStackClassName } from './ReportsSkeleton';

/**
 * Where the period's money is (169), one business under the other (owner, 31
 * Dec 2026, REP-R100): the Game Club's with the admin and with the collector
 * (both over the period's own days), then the bar's in its till and with the
 * collector, each section under its name with its own total. The two are never
 * added together (COL-R48). The bar's section is there only on today, while
 * its till is known (REP-R79); its total is "Bar money now" (REP-R96).
 * "With the admin" and "Collected" list each shown payment method's part of
 * their figure (REP-R81); each method line opens that method's breakdown
 * (`MethodDaysModal`), while the tile's head keeps the tile's own tap.
 *
 * Under both sections, the owner reserve (its balance on the period's last
 * day, one pot) and, when the club has any, the dollars held (REP-R17). An
 * owner can put money into the reserve from here; the form is the reserve's own.
 *
 * Each place keeps one colour on its icon (DESIGN.md, money piles): with the
 * admin teal (`info`), collected green (`success`), the reserve purple
 * (`reserve`); each section's name carries its business (`club`, `bar`). The
 * figures stay ink, red only below zero.
 */
export function MoneyWhereabouts({ loading, title, description, kassa, collected, reserve, reserveExpected = false, methods, kassaByMethod, collectedByMethod, bar, barExpected = false, gameClubTitle, barTitle, kassaLabel, kassaHelper, collectedLabel, collectedHelper, reserveLabel, reserveHelper, onKassaClick, onBarTillClick, collectedHref, kassaSelected, onSelectMethod, usd, usdChange, usdLabel, usdChangeLabel, usdNote, onSelectUsd, reserveDepositLabel, onReserveDeposit }: {
  loading: boolean;
  title: string;
  /** Names the period, and the day the reserve's balance is on. */
  description?: string;
  /** The Game Club till. */
  kassa: number;
  collected: number;
  /** Null when the viewer cannot read the reserve. */
  reserve: number | null;
  /** The viewer reads the reserve (an owner): while loading, its tile keeps a place in the skeleton (REP-R66). */
  reserveExpected?: boolean;
  /** The payment methods to list under "With the admin" and "Collected", with their names and icons, in order. */
  methods: readonly PaymentMethodTile[];
  /** Each method's part of "With the admin" (`moneyStillHeldByMethod`). */
  kassaByMethod: Readonly<Record<CollectedMethod, number>>;
  /** Each method's part of "Collected" (`collectedHeldNow`). */
  collectedByMethod: Readonly<Record<CollectedMethod, number>>;
  /** The bar's cash today, in its till and collected; null (no bar section) for an earlier day or when it is unknown. */
  bar: BarMoneyNow | null;
  /** The bar's section may come (the place is today): while loading, it keeps a place in the skeleton (REP-R66). */
  barExpected?: boolean;
  /** Name the two sections. */
  gameClubTitle: string;
  barTitle: string;
  kassaLabel: string;
  kassaHelper: string;
  collectedLabel: string;
  collectedHelper: string;
  reserveLabel: string;
  reserveHelper: string;
  /** Narrows the closeout to the days whose money is still with the admin; a second tap clears it. */
  onKassaClick: () => void;
  /** Opens what the bar's money is made of (`BarTillBreakdownModal`). */
  onBarTillClick: () => void;
  /** The Collected page (`collectedHref`), where what the collector holds is moved on. */
  collectedHref: string;
  kassaSelected: boolean;
  /** A method line, under either tile, opens that method's breakdown over the period (`MethodDaysModal`). */
  onSelectMethod: (method: PaymentMethodFigure) => void;
  /** Dollars held at the period's end; the tile is drawn when it or `usdChange` is not zero. */
  usd: number;
  /** Dollars bought minus sold and spent in the period. */
  usdChange: number;
  usdLabel: string;
  /** Names `usdChange` on the dollars tile's second line. */
  usdChangeLabel: string;
  usdNote: string;
  /** Narrows the closeout to the entries that moved dollars. */
  onSelectUsd: () => void;
  /** Owner: opens the reserve deposit form (ReserveDepositModal); shown beside the reserve, with its label. */
  reserveDepositLabel?: string;
  onReserveDeposit?: () => void;
}) {
  const tc = useTranslations('common');
  const showUsd = usd !== 0 || usdChange !== 0;
  // While loading, the reserve's place follows who is looking, not the empty figure (REP-R66).
  const reserveShown = loading ? reserveExpected || reserve !== null : reserve !== null;
  const restCount = (reserveShown ? 1 : 0) + (showUsd ? 1 : 0);
  const barFigures = bar && barMoneyNowFigures(bar);
  const usdChangeText = `${usdChange > 0 ? '+' : ''}${formatDollars(usdChange)}`;
  const depositAction = reserve !== null && onReserveDeposit && reserveDepositLabel ? (
    <Button variant="outline" size="sm" onClick={onReserveDeposit} icon={<PiggyBank size={16} aria-hidden="true" />}>
      {reserveDepositLabel}
    </Button>
  ) : undefined;
  /** The place's name over one muted line saying what money that is. */
  const place = (label: string, helper: string) => <>{label}<span className="block font-normal">{helper}</span></>;
  const amountOf = (amount: number) => <Money amount={amount} currencyClassName="text-gray-500" />;
  /** One line per method, shown even at zero so the tile keeps its shape; each opens the method's breakdown. */
  const methodLines = (byMethod: Readonly<Record<CollectedMethod, number>>, placeLabel: string) => methods.map(({ method, label, icon }) => (
    <StatTileRow
      key={method}
      icon={icon}
      label={label}
      value={amountOf(byMethod[method])}
      onClick={() => onSelectMethod(method)}
      ariaLabel={`${label} · ${placeLabel}: ${formatCurrency(byMethod[method])} ${tc('currency')}`}
    />
  ));
  const figure = (amount: number) => <Money amount={amount} currencyClassName="text-xs tracking-normal text-gray-500" />;
  /** One business's part: its name and its own total, over its two places. */
  const section = (side: 'gameClub' | 'bar', name: string, total: number | null, tiles: ReactNode) => {
    const Icon = SIDE_ICONS[side];
    return (
      <div role="group" aria-label={name} className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900">
            <Icon size={16} className={cn('shrink-0', toneClasses[side === 'bar' ? 'bar' : 'club'].text)} aria-hidden="true" />
            {name}
          </h3>
          {total !== null && (
            <p className="text-sm text-gray-600">
              {tc('total')}: <Money amount={total} className={cn('font-semibold', total < 0 ? toneClasses.danger.text : 'text-gray-900')} currencyClassName="text-xs text-gray-500" />
            </p>
          )}
        </div>
        <div className={cn(moneyTilesGridClassName(2), whereaboutsStackClassName, 'mt-2')}>{tiles}</div>
      </div>
    );
  };
  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} description={description} action={depositAction} />
      {loading ? (
        <SkeletonStatus><WhereaboutsSkeleton bar={barExpected} rest={restCount} /></SkeletonStatus>
      ) : (
        <>
          {section('gameClub', gameClubTitle, kassa + collected, <>
            <StatTile
              lineUp
              variant="soft"
              icon={Landmark}
              accent="info"
              label={place(kassaLabel, kassaHelper)}
              value={figure(kassa)}
              rows={methodLines(kassaByMethod, kassaLabel)}
              tone={toneForAmount(kassa, 'primary')}
              onClick={onKassaClick}
              selected={kassaSelected}
            />
            <StatTile
              lineUp
              variant="soft"
              icon={HandCoins}
              accent="success"
              label={place(collectedLabel, collectedHelper)}
              value={figure(collected)}
              rows={methodLines(collectedByMethod, collectedLabel)}
              tone={toneForAmount(collected, 'primary')}
              href={collectedHref}
            />
          </>)}
          {bar && section('bar', barTitle, barFigures?.total ?? null, <>
            <StatTile
              lineUp
              variant="soft"
              icon={Landmark}
              accent="info"
              label={kassaLabel}
              value={barFigures && barFigures.shortfall > 0 ? <TillShort amount={barFigures.shortfall} /> : figure(bar.till)}
              tone={toneForAmount(bar.till, 'primary')}
              onClick={onBarTillClick}
            />
            <StatTile
              lineUp
              variant="soft"
              icon={HandCoins}
              accent="success"
              label={collectedLabel}
              value={figure(bar.collected)}
              tone={toneForAmount(bar.collected, 'primary')}
              href={collectedHref}
            />
          </>)}
          {restCount > 0 && <div className={cn(moneyTilesGridClassName(restCount), whereaboutsStackClassName, 'mt-4 border-t border-gray-200 pt-4')}>
            {reserve !== null && (
              <StatTile lineUp variant="soft" icon={PiggyBank} accent="reserve" label={place(reserveLabel, reserveHelper)} value={figure(reserve)} href="/reserve" />
            )}
            {showUsd && (
              <StatTile
                lineUp
                variant="soft"
                icon={CircleDollarSign}
                label={<>{usdLabel}<span className="block font-normal">{usdChangeLabel}: {usdChangeText}</span></>}
                value={formatDollars(usd)}
                tone={usd < 0 ? 'danger' : 'success'}
                onClick={onSelectUsd}
              />
            )}
          </div>}
          {showUsd && <p className="mt-2 text-xs text-gray-500">{usdLabel}: {usdNote}</p>}
        </>
      )}
    </Card>
  );
}

export interface PaymentMethodTile {
  method: PaymentMethodFigure;
  label: string;
  icon: LucideIcon;
}
