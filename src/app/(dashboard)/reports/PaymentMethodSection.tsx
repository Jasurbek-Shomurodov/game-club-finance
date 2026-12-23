'use client';

import type { LucideIcon } from 'lucide-react';
import { CircleDollarSign, HandCoins, Landmark, PiggyBank } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button, Card, Money, SectionHeading, SkeletonStatus, StatTile, StatTileRow, toneForAmount } from '@/components/PresentationFoundation';
import type { AdminHolds, CollectedMethod } from '@/lib/calculations/collectedMoney';
import { SIDE_ICONS } from '@/components/sideIcons';
import { formatCurrency, formatDollars } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import type { PaymentMethodFigure } from './MethodDaysModal';
import { MoneyTilesSkeleton, moneyTilesGridClassName, whereaboutsStackClassName } from './ReportsSkeleton';

/**
 * Where the period's Game Club money is (169): with the admin, with the
 * collector (both over the period's own days), and in the owner reserve (its
 * balance on the period's last day). Three places, not parts of one total.
 * On today "With the admin" also holds the bar till (slice 6, owner's
 * choice): its figure is the Game Club till and the bar till together, with
 * each on a line of its own under it; otherwise it is Game Club alone.
 * "With the admin" and "Collected" also list each shown payment method's
 * part of their Game Club figure under it (REP-R81); each method line opens
 * that method's breakdown (`MethodDaysModal`), while the tile's head keeps the
 * tile's own tap. On today "Collected" ends with the bar money the collector
 * holds, set off from the methods and named as outside the figure, which stays
 * Game Club alone (COL-R48). The reserve is one pot. Dollars held, when the club has any,
 * are a fourth tile (REP-R17). An owner can put money into the reserve from
 * here; the form is the reserve's own.
 *
 * Each place keeps one colour on its icon (DESIGN.md, money piles): with the
 * admin teal (`info`), collected green (`success`), the reserve purple
 * (`reserve`); inside "With the admin" the Game Club and bar lines carry their
 * business (`club`, `bar`). The figures stay ink, red only below zero.
 */
export function MoneyWhereabouts({ loading, title, description, kassa, collected, reserve, reserveExpected = false, methods, kassaByMethod, collectedByMethod, barCollected, kassaLabel, kassaHelper, gameClubLabel, barLabel, collectedLabel, collectedHelper, barCollectedLabel, barCollectedNote, reserveLabel, reserveHelper, onKassaClick, collectedHref, kassaSelected, onSelectMethod, usd, usdChange, usdLabel, usdChangeLabel, usdNote, onSelectUsd, reserveDepositLabel, onReserveDeposit }: {
  loading: boolean;
  title: string;
  /** Names the period, and the day the reserve's balance is on. */
  description?: string;
  /** The Game Club till and the bar till (`adminHolds`); without a known bar till the tile is Game Club alone. */
  kassa: AdminHolds;
  collected: number;
  /** Null when the viewer cannot read the reserve. */
  reserve: number | null;
  /** The viewer reads the reserve (an owner): while loading, its tile keeps a place in the skeleton (REP-R66). */
  reserveExpected?: boolean;
  /** The payment methods to list under "With the admin" and "Collected", with their names and icons, in order. */
  methods: readonly PaymentMethodTile[];
  /** Each method's part of "With the admin"'s Game Club figure (`moneyStillHeldByMethod`). */
  kassaByMethod: Readonly<Record<CollectedMethod, number>>;
  /** Each method's part of "Collected" (`collectedHeldNow`). */
  collectedByMethod: Readonly<Record<CollectedMethod, number>>;
  /** Collected bar money held today, apart from `collected`; null (no line) for an earlier day or when it is unknown. */
  barCollected: number | null;
  kassaLabel: string;
  kassaHelper: string;
  /** Names the Game Club and bar lines under "With the admin". */
  gameClubLabel: string;
  barLabel: string;
  collectedLabel: string;
  collectedHelper: string;
  /** Names the bar line under "Collected", and says over it that the tile's figure leaves it out. */
  barCollectedLabel: string;
  barCollectedNote: string;
  reserveLabel: string;
  reserveHelper: string;
  /** Narrows the closeout to the days whose money is still with the admin; a second tap clears it. */
  onKassaClick: () => void;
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
  const count = (reserveShown ? 3 : 2) + (showUsd ? 1 : 0);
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
  const methodLines = (byMethod: Readonly<Record<CollectedMethod, number>>, placeLabel: string, nested = false) => methods.map(({ method, label, icon }) => (
    <StatTileRow
      key={method}
      icon={icon}
      label={label}
      value={amountOf(byMethod[method])}
      nested={nested}
      onClick={() => onSelectMethod(method)}
      ariaLabel={`${label} · ${placeLabel}: ${formatCurrency(byMethod[method])} ${tc('currency')}`}
    />
  ));
  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} description={description} action={depositAction} />
      {loading ? (
        <SkeletonStatus><MoneyTilesSkeleton count={count} tall className="mt-3" /></SkeletonStatus>
      ) : (
        <>
          <div className={cn(moneyTilesGridClassName(count), whereaboutsStackClassName, 'mt-3')}>
            <StatTile
              lineUp
              variant="soft"
              icon={Landmark}
              accent="info"
              label={place(kassaLabel, kassaHelper)}
              value={<Money amount={kassa.total} currencyClassName="text-xs tracking-normal text-gray-500" />}
              rows={kassa.bar !== null ? (
                <>
                  <StatTileRow icon={SIDE_ICONS.gameClub} accent="club" label={gameClubLabel} value={amountOf(kassa.gameClub)} />
                  {methodLines(kassaByMethod, kassaLabel, true)}
                  <StatTileRow icon={SIDE_ICONS.bar} accent="bar" label={barLabel} value={amountOf(kassa.bar)} />
                </>
              ) : methodLines(kassaByMethod, kassaLabel)}
              tone={toneForAmount(kassa.total, 'primary')}
              onClick={onKassaClick}
              selected={kassaSelected}
            />
            <StatTile
              lineUp
              variant="soft"
              icon={HandCoins}
              accent="success"
              label={place(collectedLabel, collectedHelper)}
              value={<Money amount={collected} currencyClassName="text-xs tracking-normal text-gray-500" />}
              rows={(
                <>
                  {methodLines(collectedByMethod, collectedLabel)}
                  {barCollected !== null && (
                    <div className="border-t border-gray-200 pt-1.5">
                      <p className="px-2 text-xs text-gray-500">{barCollectedNote}</p>
                      <StatTileRow
                        icon={SIDE_ICONS.bar}
                        accent="bar"
                        label={barCollectedLabel}
                        value={amountOf(barCollected)}
                        href={collectedHref}
                        ariaLabel={`${barCollectedLabel} · ${collectedLabel}: ${formatCurrency(barCollected)} ${tc('currency')}. ${barCollectedNote}`}
                      />
                    </div>
                  )}
                </>
              )}
              tone={toneForAmount(collected, 'primary')}
              href={collectedHref}
            />
            {reserve !== null && (
              <StatTile lineUp variant="soft" icon={PiggyBank} accent="reserve" label={place(reserveLabel, reserveHelper)} value={<Money amount={reserve} currencyClassName="text-xs tracking-normal text-gray-500" />} href="/reserve" />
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
          </div>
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
