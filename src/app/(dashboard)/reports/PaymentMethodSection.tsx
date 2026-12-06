'use client';

import type { LucideIcon } from 'lucide-react';
import { CircleDollarSign, HandCoins, Landmark, PiggyBank } from 'lucide-react';
import { Button, Card, Money, SectionHeading, SkeletonStatus, StatTile, toneForAmount } from '@/components/PresentationFoundation';
import type { AdminHolds, CollectedMethod } from '@/lib/calculations/collectedMoney';
import type { MoneyReportPaymentBreakdown } from '@/lib/calculations/moneyReport';
import { SIDE_ICONS } from '@/components/sideIcons';
import { formatDollars } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import type { PaymentMethodFigure } from './MethodDaysModal';
import { MoneyTilesSkeleton, moneyTilesGridClassName } from './ReportsSkeleton';

/**
 * Where the period's Game Club money is (169): with the admin, with the
 * collector (both over the period's own days), and in the owner reserve (its
 * balance on the period's last day). Three places, not parts of one total.
 * On today "With the admin" also holds the bar till (slice 6, owner's
 * choice): its figure is the Game Club till and the bar till together, with
 * each on a line of its own under it; otherwise it is Game Club alone.
 * "With the admin" and "Collected" also list each shown payment method's
 * part of their Game Club figure under it (REP-R81); the reserve is one pot.
 * An owner can put money into the reserve from here; the form is the reserve's own.
 */
export function MoneyWhereabouts({ loading, title, description, kassa, collected, reserve, methods, kassaByMethod, collectedByMethod, kassaLabel, kassaHelper, gameClubLabel, barLabel, collectedLabel, collectedHelper, reserveLabel, reserveHelper, onKassaClick, collectedHref, kassaSelected, reserveDepositLabel, onReserveDeposit }: {
  loading: boolean;
  title: string;
  /** Names the period, and the day the reserve's balance is on. */
  description?: string;
  /** The Game Club till and the bar till (`adminHolds`); without a known bar till the tile is Game Club alone. */
  kassa: AdminHolds;
  collected: number;
  /** Null when the viewer cannot read the reserve. */
  reserve: number | null;
  /** The payment methods to list under "With the admin" and "Collected", with their names and icons, in order. */
  methods: readonly PaymentMethodTile[];
  /** Each method's part of "With the admin"'s Game Club figure (`moneyStillHeldByMethod`). */
  kassaByMethod: Readonly<Record<CollectedMethod, number>>;
  /** Each method's part of "Collected" (`collectedHeldNow`). */
  collectedByMethod: Readonly<Record<CollectedMethod, number>>;
  kassaLabel: string;
  kassaHelper: string;
  /** Names the Game Club and bar lines under "With the admin". */
  gameClubLabel: string;
  barLabel: string;
  collectedLabel: string;
  collectedHelper: string;
  reserveLabel: string;
  reserveHelper: string;
  /** Narrows the closeout to the days whose money is still with the admin; a second tap clears it. */
  onKassaClick: () => void;
  /** The Collected page (`collectedHref`), where what the collector holds is moved on. */
  collectedHref: string;
  kassaSelected: boolean;
  /** Owner: opens the reserve deposit form (ReserveDepositModal); shown beside the reserve, with its label. */
  reserveDepositLabel?: string;
  onReserveDeposit?: () => void;
}) {
  const count = reserve === null ? 2 : 3;
  const depositAction = reserve !== null && onReserveDeposit && reserveDepositLabel ? (
    <Button variant="outline" size="sm" onClick={onReserveDeposit} icon={<PiggyBank size={16} aria-hidden="true" />}>
      {reserveDepositLabel}
    </Button>
  ) : undefined;
  /** The place's name over one muted line saying what money that is. */
  const place = (label: string, helper: string) => <>{label}<span className="block font-normal">{helper}</span></>;
  /** One line per method, shown even at zero so the tile keeps its shape. */
  const methodLines = (byMethod: Readonly<Record<CollectedMethod, number>>, indent = false) => methods.map(({ method, label, icon }) => (
    <HoldsLine key={method} icon={icon} label={label} amount={byMethod[method]} indent={indent} />
  ));
  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} description={description} action={depositAction} />
      {loading ? (
        <SkeletonStatus><MoneyTilesSkeleton count={count} tall className="mt-3" /></SkeletonStatus>
      ) : (
        <div className={cn(moneyTilesGridClassName(count), 'mt-3')}>
          <StatTile
            variant="soft"
            icon={Landmark}
            label={place(kassaLabel, kassaHelper)}
            value={<Money amount={kassa.total} currencyClassName="text-xs tracking-normal text-gray-500" />}
            detail={kassa.bar !== null ? (
              <>
                <HoldsLine icon={SIDE_ICONS.gameClub} label={gameClubLabel} amount={kassa.gameClub} />
                {methodLines(kassaByMethod, true)}
                <HoldsLine icon={SIDE_ICONS.bar} label={barLabel} amount={kassa.bar} />
              </>
            ) : methodLines(kassaByMethod)}
            tone={toneForAmount(kassa.total, 'primary')}
            onClick={onKassaClick}
            selected={kassaSelected}
          />
          <StatTile
            variant="soft"
            icon={HandCoins}
            label={place(collectedLabel, collectedHelper)}
            value={<Money amount={collected} currencyClassName="text-xs tracking-normal text-gray-500" />}
            detail={methodLines(collectedByMethod)}
            tone="success"
            href={collectedHref}
          />
          {reserve !== null && (
            <StatTile variant="soft" icon={PiggyBank} label={place(reserveLabel, reserveHelper)} value={<Money amount={reserve} currencyClassName="text-xs tracking-normal text-gray-500" />} href="/reserve" />
          )}
        </div>
      )}
    </Card>
  );
}

/** One part of a where-the-money tile (a side or a payment method): its icon and name, and its figure at the end. */
function HoldsLine({ icon: Icon, label, amount, indent = false }: {
  icon: LucideIcon;
  label: string;
  amount: number;
  /** A method line under "With the admin"'s Game Club line sits indented under it. */
  indent?: boolean;
}) {
  return (
    <span className={cn('flex items-center justify-between gap-2', indent && 'pl-3')}>
      <span className="inline-flex min-w-0 items-center gap-1">
        <Icon size={12} aria-hidden="true" className="shrink-0 text-gray-400" />
        <span className="truncate">{label}</span>
      </span>
      <span className="shrink-0 font-medium tabular-nums text-gray-800"><Money amount={amount} currencyClassName="text-gray-500" /></span>
    </span>
  );
}

export interface PaymentMethodTile {
  method: PaymentMethodFigure;
  label: string;
  icon: LucideIcon;
}

/**
 * Each payment method's money over the period's own days, one tile per
 * method. A tile opens the method's full breakdown and its days
 * (`MethodDaysModal`); the dollars tile, dollars held at the period's end over
 * the period's own movement, opens the exchanges behind it.
 */
export function PaymentMethodTiles({ loading, skeletonCount, title, description, methods, data, usd, usdChange, usdLabel, usdChangeLabel, usdNote, onSelectMethod, onSelectUsd }: {
  loading: boolean;
  /** Tiles to draw while loading. */
  skeletonCount: number;
  title: string;
  description: string;
  methods: readonly PaymentMethodTile[];
  data: Record<PaymentMethodFigure, MoneyReportPaymentBreakdown>;
  /** Dollars held at the period's end; the tile is drawn when it or `usdChange` is not zero. */
  usd: number;
  /** Dollars bought minus sold and spent in the period. */
  usdChange: number;
  usdLabel: string;
  /** Names `usdChange` on the tile's second line. */
  usdChangeLabel: string;
  usdNote: string;
  onSelectMethod: (method: PaymentMethodFigure) => void;
  onSelectUsd: () => void;
}) {
  const showUsd = usd !== 0 || usdChange !== 0;
  const count = methods.length + (showUsd ? 1 : 0);
  const usdChangeText = `${usdChange > 0 ? '+' : ''}${formatDollars(usdChange)}`;
  return (
    <Card as="section">
      <SectionHeading size="sm" title={title} description={description} />
      {loading ? (
        <SkeletonStatus><MoneyTilesSkeleton count={skeletonCount} className="mt-3" /></SkeletonStatus>
      ) : (
        <>
          <div className={cn(moneyTilesGridClassName(count), 'mt-3')}>
            {methods.map(({ method, label, icon }) => (
              <StatTile
                key={method}
                variant="soft"
                icon={icon}
                label={label}
                value={<Money amount={data[method].left} currencyClassName="text-xs tracking-normal text-gray-500" />}
                tone={data[method].left < 0 ? 'danger' : 'success'}
                onClick={() => onSelectMethod(method)}
              />
            ))}
            {showUsd && (
              <StatTile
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
