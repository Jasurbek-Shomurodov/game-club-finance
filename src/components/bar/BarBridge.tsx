'use client';

import { useLocale, useTranslations } from 'next-intl';
import {
  HelpButton,
  Money,
  SectionHeading,
  Skeleton,
  StatTileRow,
  toneClasses,
} from '@/components/PresentationFoundation';
import type { BarBridgeKey, BarBridgeLine } from '@/lib/calculations/barSummary';
import { capitalizeFirst, formatCurrency } from '@/lib/formatters';
import { cn } from '@/lib/utils';

export interface BarBridgeProps {
  /** `buildBarSummary`'s `bridge`: profit first, money left last; never recomputed here. */
  lines: readonly BarBridgeLine[];
  /** The period the money left is for, as `formatPeriodName` names it ("December 2026"). */
  period: string;
  /** What each line opens (`barBridgeLinks`); a line without one stays plain. */
  links?: Partial<Record<BarBridgeKey, string>>;
  /** The "?" beside the title, with what profit and money left are. Off in Reports' dialog. */
  help?: boolean;
  className?: string;
}

const MIDDLE_KEYS = ['stockNotSold', 'soldFromEarlierStock', 'chargedToStaff', 'salaryRepaidShortages', 'reservePaidExpenses', 'collectedPaid', 'reserveNet'] as const;
type MiddleKey = typeof MIDDLE_KEYS[number];

const isMiddle = (key: BarBridgeKey): key is MiddleKey => (MIDDLE_KEYS as readonly string[]).includes(key);

/** A figure's text colour by its sign: green above zero (profit, money left, money added), red below. */
const signTone = (amount: number) => (amount > 0 ? toneClasses.success.text : amount < 0 ? toneClasses.danger.text : undefined);

/**
 * "From profit to money left" (docs/plans/one-bar-use-case.md): the bar's
 * profit, each amount that makes money left differ from it, and the money left
 * it ends in, exactly the figure shown beside it. The lines come as they are
 * from `buildBarSummary`; this only names and links them. Shared by the
 * Dashboard's bar dialog, the bar money details page and Reports' bar till dialog.
 */
export function BarBridge({ lines, period, links = {}, help = true, className }: BarBridgeProps) {
  const t = useTranslations('bar');
  const tc = useTranslations('common');
  const locale = useLocale();
  const title = t('bridge.title');
  const label = (key: BarBridgeKey) => {
    if (key === 'profit') return t('profit');
    if (key === 'moneyLeft') return capitalizeFirst(t('leftForPeriod', { period }), locale);
    return isMiddle(key) ? t(`bridge.${key}`) : key;
  };

  return (
    <section aria-label={title} className={className}>
      <SectionHeading
        as="h3"
        size="label"
        title={title}
        className="mb-1 flex-row items-center justify-between sm:items-center"
        action={help ? <HelpButton title={title} body={`${t('profit')}: ${t('profitHint')}.\n\n${t('left')}: ${t('leftHint')}.`} /> : undefined}
      />
      <ul className="space-y-0.5">
        {lines.map((line, index) => {
          const last = index === lines.length - 1;
          const first = index === 0;
          // Profit and money left as they are; each line between them signed, as it is added on the way.
          const value = <Money amount={line.amount} showPlus={!first && !last} className={cn(last && 'font-semibold', signTone(line.amount))} />;
          return (
            <li key={line.key} className={cn(last && 'mt-0.5 border-t border-gray-100 pt-0.5')}>
              <StatTileRow
                label={last ? <span className="font-semibold text-gray-900">{label(line.key)}</span> : label(line.key)}
                value={value}
                href={links[line.key]}
                ariaLabel={`${label(line.key)}: ${formatCurrency(line.amount)} ${tc('currency')}`}
              />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The bridge while its figures load: the title and one row per usual line. */
export function BarBridgeSkeleton({ rows = 3, className }: { rows?: number; className?: string }) {
  return (
    <div className={className} aria-hidden="true">
      <Skeleton className="mb-2 h-3 w-36" />
      <div className="space-y-2.5 px-2 py-1">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} className="flex items-center justify-between gap-4">
            <Skeleton className="h-3 w-40 max-w-[60%] bg-gray-100" />
            <Skeleton className="h-3 w-24" />
          </div>
        ))}
      </div>
    </div>
  );
}
