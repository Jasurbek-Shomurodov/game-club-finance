import type { ElementType, ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronRight, type LucideIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { formatCurrency } from '@/lib/formatters';
import { RollingText } from './RollingText';
import { Skeleton } from './Skeleton';
import { Sparkline } from './Sparkline';
import { IconChip } from './IconChip';
import { TappableSurface as CardShell, type TappableCardProps } from './Tappable';
import { toneClasses, type Tone } from './tone';

export type MetricTone = 'default' | 'success' | 'danger' | 'primary' | 'warning' | 'muted';

export const metricToneClassName: Record<MetricTone, string> = {
  default: 'text-gray-950',
  success: 'text-success-600',
  danger: 'text-danger-600',
  primary: 'text-primary-700',
  warning: 'text-warning-600',
  muted: 'text-gray-500',
};

/** The icon tile's tone: the caller's `accent`, else the figure's own meaning, else neutral. */
function chipTone(tone: MetricTone, accent?: Tone): Tone {
  if (accent) return accent;
  return tone === 'default' || tone === 'muted' ? 'neutral' : tone;
}

/** Pick success/danger colouring from the sign of a number. */
export function toneForAmount(amount: number, positive: MetricTone = 'success'): MetricTone {
  return amount < 0 ? 'danger' : positive;
}

// Big numbers: display weight and tracking (`display-tight`), tabular digits,
// one line where the width allows, and a smaller step on phones so
// "68 314 000 сум" never wraps mid-number. From `sm` up the figure sits at
// 24px, the floor of `--type-stat`; it does not grow with the viewport because
// five-up rows at 1280–1536px would push a long amount out of its card.
const metricValueClassName = 'display-tight break-words text-xl leading-none tabular-nums max-[400px]:text-lg sm:text-2xl';

/**
 * Grid for a row of MetricCards. Phones get two cards to a line (an odd last
 * card takes the full width) so a page of figures is not one long column; add
 * the `sm:`/`lg:` column counts at the call site.
 */
export const metricGridClassName = 'grid grid-cols-2 gap-3 max-sm:[&>*:last-child:nth-child(odd)]:col-span-2';

/**
 * Money value for a MetricCard: the number rolls into place and the muted
 * currency follows it. Only the gap before the currency can wrap, never the number.
 */
export function MetricMoney({ amount, currency }: { amount: number; currency?: string }) {
  const tc = useTranslations('common');
  return (
    <>
      <span className="whitespace-nowrap"><RollingText text={formatCurrency(amount)} /></span>{' '}
      <span className="text-sm font-medium tracking-normal text-gray-500">{currency ?? tc('currency')}</span>
    </>
  );
}

export interface MetricCardProps extends TappableCardProps {
  label: ReactNode;
  /** Already formatted value (money, count, percentage); a string rolls into place. */
  value: ReactNode;
  icon?: LucideIcon;
  iconClassName?: string;
  /** Tone of the icon tile when it should say more than the figure's tone (the bar's orange, the reserve's purple). */
  accent?: Tone;
  tone?: MetricTone;
  trend?: 'up' | 'down' | 'neutral';
  trendLabel?: ReactNode;
  /** Phrasing content only (it sits in a `<p>`); separate lines as block spans. */
  helper?: ReactNode;
  /** Lines the helper takes, for the loading placeholder; defaults to one. */
  helperLines?: number;
  /**
   * `StatTileRow` lines under the figure that each open something of their own (what makes up
   * the figure); the card's own `href`/`onClick` then moves to its head, so no link holds another.
   */
  rows?: ReactNode;
  loading?: boolean;
  className?: string;
}

/** Compact KPI card with a formatted value. */
export function MetricCard({
  label,
  value,
  icon: Icon,
  iconClassName,
  accent,
  tone = 'default',
  trend,
  trendLabel,
  helper,
  helperLines = 1,
  rows,
  loading = false,
  className,
  href,
  onClick,
  selected,
}: MetricCardProps) {
  const tc = useTranslations('common');
  const tappable = Boolean(href || onClick);
  const withRows = Boolean(rows) && !loading;
  const card = (
    <CardShell
      href={href}
      onClick={onClick}
      selected={selected}
      className={cn(
        // Content starts at the top even when a grid stretches the card (a button centres it otherwise).
        'flex min-w-0 flex-col justify-start rounded-2xl',
        withRows ? 'px-3.5 pb-2 pt-3.5 sm:px-5 sm:pt-4' : 'border border-gray-200 bg-surface px-3.5 py-3.5 shadow-card sm:px-5 sm:py-4',
        tappable && 'pr-8',
        !withRows && className,
      )}
    >
      <div className="flex items-center gap-2">
        {Icon && <IconChip icon={Icon} size="sm" tone={chipTone(tone, accent)} className={iconClassName} />}
        <p className="micro-label min-w-0 hyphens-auto break-words">{label}</p>
      </div>
      {loading ? (
        <div className="mt-3 space-y-2" role="status" aria-label={tc('loading')}>
          <Skeleton className="h-6 w-36 max-w-full" />
          <Skeleton className="h-3 w-20 bg-gray-100" />
          {Array.from({ length: helperLines - 1 }, (_, index) => <Skeleton key={index} className="h-3 w-28 max-w-full bg-gray-100" />)}
        </div>
      ) : (
        <p className={cn('mt-2', metricValueClassName, metricToneClassName[tone])}>
          {typeof value === 'string' ? <RollingText text={value} /> : value}
        </p>
      )}
      {!loading && trendLabel && (
        <p
          className={cn('mt-2 flex items-center gap-1 text-xs font-medium', {
            'text-success-600': trend === 'up',
            'text-danger-600': trend === 'down',
            'text-gray-500': trend === 'neutral' || !trend,
          })}
        >
          {trend === 'up' && <ArrowUp size={12} aria-hidden="true" />}
          {trend === 'down' && <ArrowDown size={12} aria-hidden="true" />}
          {trendLabel}
        </p>
      )}
      {!loading && helper && <p className="mt-1.5 text-xs leading-5 text-gray-500">{helper}</p>}
    </CardShell>
  );
  if (!withRows) return card;
  // The box carries the look; the head is the card's own target and each row its own.
  return (
    <div className={cn('min-w-0 rounded-2xl border border-gray-200 bg-surface shadow-card', className)}>
      {card}
      <div className="space-y-0.5 px-1.5 pb-2 sm:px-3">{rows}</div>
    </div>
  );
}

export interface AmountCardProps extends TappableCardProps {
  label: string;
  /** Null when the figure is unknown (a failed read): a muted dash, never a false 0. */
  amount: number | null;
  icon: ElementType;
  /** Kept for call-site compatibility; the icon is now drawn inline in a muted tone. */
  iconBgClassName?: string;
  iconClassName?: string;
  /** Tone of the icon tile; defaults from `tone`. */
  accent?: Tone;
  currency?: string;
  comparison?: { value: number | null; label: string };
  /** Spending-style cards set 'down' so a rise is shown in red. */
  comparisonGoodWhen?: 'up' | 'down';
  subMetric?: { label: string; amount: number | null; unavailableLabel?: string };
  /** Phrasing content only (it sits in a `<p>`); separate lines as block spans. */
  helper?: ReactNode;
  /** Lines the helper takes, for the loading placeholder; defaults to one. */
  helperLines?: number;
  /** The amount day by day, drawn as a small trend line beside it in the `accent` colour (the business), else the figure's tone; needs at least two values. */
  sparkline?: readonly number[];
  loading?: boolean;
  /** Colour of the amount: the default ink for a plain income figure, success for profit or money left, danger for money out or a loss. */
  tone?: MetricTone;
}

/** Dashboard-style money card with comparison and secondary metric. */
export function AmountCard({
  label,
  amount,
  icon: Icon,
  iconClassName,
  accent,
  currency: currencyProp,
  comparison,
  comparisonGoodWhen = 'up',
  subMetric,
  helper,
  helperLines = 1,
  sparkline,
  loading = false,
  tone = 'default',
  href,
  onClick,
  selected,
}: AmountCardProps) {
  const tc = useTranslations('common');
  const currency = currencyProp ?? tc('currency');
  const isPositive = typeof comparison?.value === 'number' && comparison.value >= 0;
  const isGood = comparisonGoodWhen === 'up' ? isPositive : typeof comparison?.value === 'number' && comparison.value <= 0;

  return (
    <CardShell
      href={href}
      onClick={onClick}
      selected={selected}
      className={cn('flex min-w-0 flex-col rounded-2xl border border-gray-200 bg-surface p-4 text-left shadow-card sm:p-5', (href || onClick) && 'pr-8 sm:pr-8')}
    >
      <div className="flex items-center gap-2">
        <IconChip icon={Icon} size="sm" tone={chipTone(tone, accent)} className={iconClassName} />
        <p className="micro-label min-w-0 hyphens-auto break-words">{label}</p>
      </div>
      {loading ? (
        <div className="mt-3 space-y-2" role="status" aria-label={tc('loading')}>
          <Skeleton className="h-6 w-32 max-w-full" />
          <Skeleton className="h-3 w-12 bg-gray-100" />
        </div>
      ) : (
        <div className="mt-2 flex items-end justify-between gap-3">
          <p className={cn('min-w-0', metricValueClassName, metricToneClassName[amount === null ? 'muted' : tone])}>
            {amount === null ? '—' : <MetricMoney amount={amount} currency={currency} />}
          </p>
          {sparkline && amount !== null && <Sparkline values={sparkline} className={cn('mb-1 max-[380px]:hidden', accent ? toneClasses[accent].text : metricToneClassName[tone])} />}
        </div>
      )}
      {!loading && comparison ? (
        comparison.value === null ? (
          <p className="mt-2 text-xs font-medium text-gray-500">{comparison.label}</p>
        ) : (
          <p className={cn('mt-2 flex flex-wrap items-center gap-1 text-xs font-semibold', isGood ? 'text-success-600' : 'text-danger-600')}>
            {isPositive ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />}
            <RollingText text={`${Math.abs(comparison.value)}%`} /> <span className="font-medium text-gray-500">{comparison.label}</span>
          </p>
        )
      ) : null}
      {loading ? (
        Array.from({ length: Math.max(1, helperLines) }, (_, index) => (
          <Skeleton key={index} className={cn('h-3 bg-gray-100', index === 0 ? 'mt-3 w-3/4' : 'mt-2 w-2/3')} />
        ))
      ) : helper ? <p className="mt-2 text-xs leading-5 text-gray-500">{helper}</p> : null}
      {!loading && subMetric ? (
        <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-gray-200 pt-3">
          <p className="text-xs font-medium text-gray-500">{subMetric.label}</p>
          <p className="shrink-0 text-sm font-semibold tabular-nums text-gray-800">
            {subMetric.amount === null ? (
              subMetric.unavailableLabel ?? '—'
            ) : (
              <>
                {formatCurrency(subMetric.amount)} <span className="font-medium text-gray-500">{currency}</span>
              </>
            )}
          </p>
        </div>
      ) : null}
    </CardShell>
  );
}

export interface StatTileProps extends TappableCardProps {
  label: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  /** Muted lines under the value (for example the parts a total is made of); phrasing content only, as the tile can be a button. */
  detail?: ReactNode;
  /**
   * Lines under the tile that open something of their own (`StatTileRow`s). The tile then stays a
   * plain box and its own `href`/`onClick` moves to its head (icon, label, value, detail), so no
   * button or link ever holds another.
   */
  rows?: ReactNode;
  tone?: MetricTone;
  icon?: LucideIcon;
  iconClassName?: string;
  /** Colours the icon with a tone when it says which pile or business the figure is (`info` with the admin, `success` collected, `reserve`); the figure keeps `tone`. */
  accent?: Tone;
  /** flat: no border/shadow (inside another card). soft: tinted background. */
  variant?: 'card' | 'flat' | 'soft';
  size?: 'sm' | 'md';
  align?: 'left' | 'center';
  /**
   * Lines the tile up with its neighbours in a grid row: the label, the figure and the rows each sit
   * on a row track shared by every tile in the row (CSS subgrid), so a label that wraps to one more
   * line in one tile moves every tile's figure down with it. Every tile of the row must set it.
   */
  lineUp?: boolean;
  className?: string;
}

/** Spans the three row tracks (label, figure, rows) a `lineUp` tile shares with its neighbours. */
const lineUpClassName = 'row-span-3 grid grid-rows-subgrid gap-y-0';

/** Small label/value tile for summaries inside cards and forms. */
export function StatTile({
  label,
  value,
  unit,
  detail,
  rows,
  tone = 'default',
  icon: Icon,
  iconClassName,
  accent,
  variant = 'card',
  size = 'md',
  align = 'left',
  lineUp = false,
  className,
  href,
  onClick,
  selected,
}: StatTileProps) {
  const head = (
    <>
      <div className={cn('flex items-center gap-1.5', align === 'center' && 'justify-center')}>
        {Icon && <Icon size={13} className={cn('shrink-0', accent ? toneClasses[accent].text : 'text-gray-400', iconClassName)} aria-hidden="true" />}
        <p className="micro-label">{label}</p>
      </div>
      <p className={cn('display-tight mt-1 break-words leading-tight tabular-nums', size === 'sm' ? 'text-base' : 'text-lg', metricToneClassName[tone])}>
        {typeof value === 'string' ? <RollingText text={value} /> : value}
        {unit && <span className="ml-1 text-xs font-medium tracking-normal text-gray-500">{unit}</span>}
      </p>
      {detail && <span className="mt-2 block space-y-0.5 text-xs leading-5 text-gray-600">{detail}</span>}
    </>
  );
  const tappable = Boolean(href || onClick);
  if (rows) {
    // The box carries the look; the head is the tile's own target and each row its own.
    return (
      <div
        className={cn(
          'min-w-0 rounded-2xl',
          variant === 'card' && 'border border-gray-200 bg-surface',
          variant === 'soft' && 'bg-gray-100',
          align === 'center' && 'text-center',
          lineUp && lineUpClassName,
          className,
        )}
      >
        <CardShell
          href={href}
          onClick={onClick}
          selected={selected}
          className={cn(
            'min-w-0 rounded-2xl px-4 pb-2 pt-3',
            lineUp && 'row-span-2 grid grid-rows-subgrid gap-y-0',
            tappable && 'pr-8',
            tappable && variant === 'flat' && 'rounded-lg hover:bg-gray-100',
          )}
        >
          {head}
        </CardShell>
        <div className="space-y-0.5 self-start px-2 pb-2">{rows}</div>
      </div>
    );
  }
  return (
    <CardShell
      href={href}
      onClick={onClick}
      selected={selected}
      className={cn(
        // Content starts at the top even when a grid stretches the tile (a button centres it otherwise).
        'min-w-0 rounded-2xl',
        lineUp ? lineUpClassName : 'flex flex-col justify-start',
        variant === 'card' && 'border border-gray-200 bg-surface px-4 py-3',
        variant === 'soft' && 'bg-gray-100 px-4 py-3',
        align === 'center' && 'text-center',
        tappable && 'pr-8',
        tappable && variant === 'flat' && 'rounded-lg hover:bg-gray-100',
        className,
      )}
    >
      {head}
    </CardShell>
  );
}

/**
 * One line under a `StatTile` (its `rows`): an icon and a name that truncates, its figure at the end
 * never wrapping. With `href` or `onClick` the line is its own link or button (a 36px tall target
 * with a small chevron); without, a plain line in the same place, so the figures line up.
 */
export function StatTileRow({ icon: Icon, accent, label, value, href, onClick, ariaLabel, nested = false }: {
  icon?: LucideIcon;
  /** Colours the icon with a tone when the line is one business inside a pile (`club`, `bar`). */
  accent?: Tone;
  label: ReactNode;
  value: ReactNode;
  href?: string;
  onClick?: () => void;
  /** Accessible name of a tappable line, when the name and figure alone do not say what it is part of. */
  ariaLabel?: string;
  /** Sits indented under the line above, as one of its parts. */
  nested?: boolean;
}) {
  const tappable = Boolean(href || onClick);
  return (
    <CardShell href={href} onClick={onClick} label={tappable ? ariaLabel : undefined} chevron={false} className="min-w-0 rounded-lg px-2 py-2">
      <span className={cn('flex min-h-5 items-center gap-1 text-xs leading-5 text-gray-600', nested && 'pl-3')}>
        {Icon && <Icon size={12} aria-hidden="true" className={cn('shrink-0', accent ? toneClasses[accent].text : 'text-gray-400')} />}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="shrink-0 whitespace-nowrap pl-1 text-right font-medium tabular-nums text-gray-800">{value}</span>
        {/* The chevron's column is there on every line, tappable or not, so the figures end on one edge. */}
        <span className="flex w-3 shrink-0 justify-end" aria-hidden="true">
          {tappable && (
            <ChevronRight
              size={12}
              className="shrink-0 text-gray-400 transition-[color,transform] duration-base ease-out motion-safe:group-hover:translate-x-0.5 group-hover:text-gray-950"
            />
          )}
        </span>
      </span>
    </CardShell>
  );
}
