'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  HelpButton,
  Money,
  SectionHeading,
  StatTileRow,
  toneClasses,
} from '@/components/PresentationFoundation';
import { foldOwnerWithdrawals, type BarTillBridgeKey, type BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { BAR_BALANCE_START, BAR_CARRIED_FROM_MONTH } from '@/lib/calculations/collectedMoney';
import { capitalizeFirst, formatCurrency, formatDateOnly, formatYearMonth } from '@/lib/formatters';
import { cn } from '@/lib/utils';
import { BarBridgeSkeleton } from './BarBridge';
import { TillShort } from './TillShort';

export interface BarTillBridgeProps {
  /** `loadBarTillBridge`'s lines (`loadBarSummary`'s `tillBridge`): the till now last; never recomputed here. */
  lines: readonly BarTillBridgeLine[];
  /** The period whose bar left it starts from, as `formatPeriodName` names it ("December 2026"). */
  period: string;
  /** What each line opens (`barTillBridgeLinks`); a line without one stays plain. */
  links?: Partial<Record<BarTillBridgeKey, string>>;
  /**
   * The member may open Owner Profit (`canAccessPath(..., '/money-taken')`): the
   * owner's withdrawals keep their own name. Otherwise they read "Other money
   * taken from the till" (`foldOwnerWithdrawals`), plain, the same amount.
   */
  ownerWithdrawals?: boolean;
  /** The "?" beside the title, with what the bridge does. Off in Reports' dialog. */
  help?: boolean;
  className?: string;
}

/** A figure's text colour by its sign: green above zero (money added on the way), red below. */
const signTone = (amount: number) => (amount > 0 ? toneClasses.success.text : amount < 0 ? toneClasses.danger.text : undefined);

/**
 * "From bar left for {period} to the till now" (docs/plans/one-bar-use-case.md,
 * slice 3): what was in the bar till before the period, the period's bar left,
 * each amount the till counts differently, ending in "In the bar till now",
 * exactly the figure shown beside it. The lines come as they are from
 * `loadBarTillBridge` (`buildBarTillBridge`); this only names and links them,
 * in the same rows as `BarBridge`, and folds the owner's withdrawals into a
 * neutral line for a member who cannot open Owner Profit. A till now below zero
 * (only Reports' dialog asks for it) reads "short by X". Shared by the Dashboard's bar
 * dialog, the bar money details page and Reports' bar till dialog.
 */
export function BarTillBridge({ lines: given, period, links = {}, ownerWithdrawals = false, help = true, className }: BarTillBridgeProps) {
  const t = useTranslations('bar');
  const tc = useTranslations('common');
  const locale = useLocale();
  const lines = ownerWithdrawals ? given : foldOwnerWithdrawals(given);
  const title = capitalizeFirst(t('tillBridge.title', { period }), locale);
  const date = (line: BarTillBridgeLine) => formatDateOnly(line.date ?? null, locale);
  const label = (line: BarTillBridgeLine) => {
    switch (line.key) {
      case 'periodLeft':
        return capitalizeFirst(t('leftForPeriod', { period }), locale);
      case 'tillNow':
        return t('tillNow');
      case 'carriedIn':
      case 'beforeTillStart':
      case 'afterPeriod':
        return t(`tillBridge.${line.key}`, { date: date(line) });
      case 'carriedOver':
        return capitalizeFirst(t('carriedOver', { month: formatYearMonth(BAR_CARRIED_FROM_MONTH, locale) }), locale);
      default:
        return t(`tillBridge.${line.key}`);
    }
  };

  return (
    <section aria-label={title} className={className} data-testid="bar-till-bridge">
      <SectionHeading
        as="h3"
        size="label"
        title={title}
        className="mb-1 flex-row items-center justify-between sm:items-center"
        action={help ? <HelpButton title={title} body={`${t('tillBridge.hint')}\n\n${t('tillNow')}: ${t('tillHint', { date: formatDateOnly(BAR_BALANCE_START, locale) })}.`} /> : undefined}
      />
      <ul className="space-y-0.5">
        {lines.map((line, index) => {
          const last = index === lines.length - 1;
          // The figures as they are (what was in the till, the period's bar left, the till now); each line on the way signed, as it is added.
          const figure = line.key === 'periodLeft' || line.key === 'tillNow' || line.key === 'carriedIn';
          const short = line.key === 'tillNow' && line.amount < 0;
          const value = short ? <TillShort amount={-line.amount} className="font-semibold" /> : <Money amount={line.amount} showPlus={!figure} className={cn(last && 'font-semibold', signTone(line.amount))} />;
          return (
            <li key={line.key} className={cn(last && 'mt-0.5 border-t border-gray-100 pt-0.5')}>
              <StatTileRow
                label={last ? <span className="font-semibold text-gray-900">{label(line)}</span> : label(line)}
                value={value}
                href={links[line.key]}
                ariaLabel={`${label(line)}: ${formatCurrency(line.amount)} ${tc('currency')}`}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The bridge to the till while it loads: the title and one row per usual line (the period's bar left, collected, the till now and one more). */
export function BarTillBridgeSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return <BarBridgeSkeleton rows={rows} className={className} />;
}
