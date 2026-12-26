'use client';

import { useCallback, useId, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Card, EmptyState, HelpButton } from '@/components/PresentationFoundation';
import { FullscreenToggle } from '@/components/charts/ChartControls';
import { fullscreenCardClassName, type FullscreenCard } from '@/components/charts/useFullscreenCard';
import { cn } from '@/lib/utils';
import { formatCurrency, intlLocaleFor } from '@/lib/formatters';

/**
 * Chart palette: the Tailwind tokens as CSS colours, so Recharts (which cannot
 * read Tailwind classes) stays on the design system and follows the theme.
 */
const token = (name: string, alpha?: number) => `rgb(var(--c-${name})${alpha === undefined ? '' : ` / ${alpha}`})`;

export const chartColors = {
  /**
   * The lead series of a chart that is not about one business (a salary
   * base, a balance held, a running total): the accent. A game club series
   * says `club`, even though it is the same blue.
   */
  primary: token('accent-500'),
  /** The game club (accent blue). */
  club: token('accent-500'),
  /** The bar (orange). */
  bar: token('orange-500'),
  /** PlayStation (pink). */
  playstation: token('pink-500'),
  success: token('success-500'),
  danger: token('danger-500'),
  warning: token('warning-500'),
  purple: token('purple-500'),
  /** Same as `bar`; prefer `bar` in new code. */
  orange: token('orange-500'),
  gray: token('gray-400'),
  axis: token('gray-500'),
  grid: token('gray-500', 0.25),
  cursor: token('gray-500', 0.12),
} as const;

/**
 * Categorical hues for charts that name several things (expense categories,
 * payment methods), in a fixed order: teal, magenta, lime, cerulean, rose.
 * Saturated, and the dark value of each is a lighter version of the same hue.
 * In both themes each is at least 11.5 CIEDE2000 from every colour that
 * shares a chart with categories (club blue, bar orange, PlayStation pink,
 * success, danger, warning, reserve purple and grey "other") and at least 14
 * from each other (toneContrast.test.ts). Info teal is only a badge and
 * icon-chip colour, never a series, so the teal category may sit near it.
 * Colour-blind readers see some pairs much closer, so always name a category
 * beside its colour. Assign in this order and never cycle past the end: fold
 * the tail into "other", drawn in `chartColors.gray`.
 */
export const categoricalColors = [1, 2, 3, 4, 5].map((slot) => token(`viz-${slot}`));

/**
 * The same five hues plus moss and wine, for the one view that names seven
 * expense categories at once (Financial Analysis). The first five match
 * `categoricalColors`, so a category ranked the same has the same colour there.
 */
export const extendedCategoricalColors = [...categoricalColors, token('viz-6'), token('viz-7')];

/**
 * Each payment method's own colour, the same on every chart and swatch that
 * names methods: cash teal (`viz-1`), terminal magenta (`viz-2`), card lime
 * (`viz-3`), QR payments cerulean (`viz-4`) and PlayStation money pink, as the PlayStation business is. They
 * are fixed rather than ranked, so a method keeps its colour from month to
 * month whatever its share.
 */
export const paymentMethodColors = {
  cash: token('viz-1'),
  terminal: token('viz-2'),
  card: token('viz-3'),
  qr: token('viz-4'),
  playstation: chartColors.playstation,
} as const;

export type ChartPaymentMethod = keyof typeof paymentMethodColors;

/** The colour of a payment method, or undefined for anything that is not one. */
export function paymentMethodColor(key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(paymentMethodColors, key) ? paymentMethodColors[key as ChartPaymentMethod] : undefined;
}

/** Y-axis gutter wide enough for compact labels like "4,5 млн" without clipping the first digit. */
export const CHART_Y_AXIS_WIDTH = 60;

/** Card wrapper shared by every dashboard chart; the section is named by its heading. */
export function ChartCard({ title, description, help, action, headline, fullscreen, className, children }: {
  title: string;
  description?: string;
  /** Explanation behind a "?" beside the title. */
  help?: string;
  action?: ReactNode;
  /** The figure under the title (`ChartHeadline`). */
  headline?: ReactNode;
  /** From `useFullscreenCard`: adds the full-screen button, and the card fills the window while it is open. */
  fullscreen?: Pick<FullscreenCard, 'open' | 'toggle'>;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  const filling = !!fullscreen?.open;
  return (
    <Card
      as="section"
      className={cn('flex flex-col', className, filling && fullscreenCardClassName)}
      aria-labelledby={headingId}
      data-fullscreen={filling || undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex items-center gap-1">
            <h2 id={headingId} className="display-tight min-w-0 break-words text-base text-gray-950">{title}</h2>
            {help && <HelpButton title={title} body={help} className="-my-2 shrink-0" />}
          </div>
          {description && <p className="mt-0.5 text-xs leading-5 text-gray-500">{description}</p>}
          {headline && <div className="mt-2">{headline}</div>}
        </div>
        {fullscreen ? (
          <div className="flex flex-wrap items-start justify-end gap-2">
            {action}
            <FullscreenToggle open={filling} onToggle={fullscreen.toggle} />
          </div>
        ) : action}
      </div>
      {children}
    </Card>
  );
}

export function ChartEmpty({ title, className }: { title: string; className?: string }) {
  return <EmptyState compact bordered title={title} className={cn('min-h-56 border-gray-200', className)} />;
}

const compactFormatters = new Map<string, Intl.NumberFormat>();

/** Compact axis tick label ("1.2M", "1,2 млн", ...) in the selected app language. */
export function formatAxis(value: number, locale: string): string {
  const tag = intlLocaleFor(locale);
  let formatter = compactFormatters.get(tag);
  if (!formatter) {
    try {
      formatter = new Intl.NumberFormat(tag, { notation: 'compact', maximumFractionDigits: 1 });
    } catch {
      formatter = new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 });
    }
    compactFormatters.set(tag, formatter);
  }
  return formatter.format(value);
}

export interface ChartLegendItem {
  key: string;
  label: string;
  color: string;
  /** How the series is drawn, so the legend swatch matches it. */
  swatch: 'line' | 'square' | 'dashed';
  icon?: LucideIcon;
  /** Range total shown beside the label, already formatted. */
  total?: string;
}

/**
 * Which series of a chart are shown, plus the one a legend pill is hovered on.
 * The last visible series cannot be hidden, so the chart is never empty.
 */
export function useSeriesVisibility() {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [focused, setFocused] = useState<string | null>(null);
  const toggle = useCallback((key: string, allKeys: readonly string[]) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else if (allKeys.filter((k) => !next.has(k)).length > 1) next.add(key);
      return next;
    });
  }, []);
  // A hidden series is never the spotlight (its pill may still be under the pointer).
  return { hidden, focused: focused && !hidden.has(focused) ? focused : null, setFocused, toggle };
}

/** Opacity for a series while another legend pill is hovered. */
export function seriesOpacity(key: string, focused: string | null): number {
  return focused && focused !== key ? 0.15 : 1;
}

/** Legend whose pills show or hide each series; hovering a pill spotlights its series. */
export function ChartLegendToggle({ items, hidden, onToggle, onFocus, label }: {
  items: readonly ChartLegendItem[];
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onFocus: (key: string | null) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5" onMouseLeave={() => onFocus(null)}>
      {items.map((item) => {
        const off = hidden.has(item.key);
        const Icon = item.icon;
        return (
          <button
            key={item.key}
            type="button"
            aria-pressed={!off}
            onClick={() => onToggle(item.key)}
            onMouseEnter={() => !off && onFocus(item.key)}
            onFocus={() => !off && onFocus(item.key)}
            onBlur={() => onFocus(null)}
            className={cn(
              // 40px tall on phones, where the pill is the only way to show or hide a series.
              'group/pill inline-flex min-h-10 items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-colors duration-200 motion-reduce:transition-none sm:min-h-9 sm:px-2.5',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500',
              off
                ? 'border-dashed border-gray-300 text-gray-500 hover:text-gray-600'
                : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-300 hover:bg-gray-100',
            )}
          >
            {Icon ? (
              <span
                aria-hidden="true"
                className="flex h-5 w-5 items-center justify-center rounded-full transition-colors motion-reduce:transition-none"
                style={{ backgroundColor: off ? 'transparent' : colorWithAlpha(item.color, 0.16), color: off ? undefined : item.color }}
              >
                <Icon size={12} strokeWidth={2.4} />
              </span>
            ) : null}
            <LegendSwatch swatch={item.swatch} color={off ? undefined : item.color} />
            <span className={cn(off && 'line-through decoration-gray-300')}>{item.label}</span>
            {item.total && !off ? <span className="tabular-nums font-semibold text-gray-950">{item.total}</span> : null}
          </button>
        );
      })}
    </div>
  );
}

function LegendSwatch({ swatch, color }: { swatch: ChartLegendItem['swatch']; color?: string }) {
  const tone = color ?? 'rgb(var(--c-gray-300))';
  if (swatch === 'square') return <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: tone }} />;
  if (swatch === 'dashed') return <span aria-hidden="true" className="w-3 border-t-2 border-dashed" style={{ borderColor: tone }} />;
  return <span aria-hidden="true" className="h-0.5 w-3 rounded-full" style={{ backgroundColor: tone }} />;
}

/** `rgb(var(--c-x))` → `rgb(var(--c-x) / a)`; other colour strings are returned unchanged. */
export function colorWithAlpha(color: string, alpha: number): string {
  return color.startsWith('rgb(var(') && !color.includes('/') ? color.replace(/\)$/, ` / ${alpha})`) : color;
}

interface TooltipRow {
  key: string;
  label: string;
  color: string;
  icon?: LucideIcon;
  dashed?: boolean;
  /** Prints this row's value itself (a percentage, a count) instead of as money with the currency. */
  format?: (value: number) => string;
}

/** Tooltip card for dashboard charts: the day, then one row per visible series with its icon. */
export function ChartTooltipBody({ active, label, payload, series, currency }: {
  active?: boolean;
  label?: ReactNode;
  payload?: ReadonlyArray<{ dataKey?: unknown; value?: unknown }>;
  series: readonly TooltipRow[];
  currency: string;
}) {
  if (!active || !payload?.length) return null;
  const values = new Map(payload.map((entry) => [String(entry.dataKey), entry.value]));
  const rows = series.filter((row) => typeof values.get(row.key) === 'number');
  if (!rows.length) return null;
  return (
    <div className="min-w-48 rounded-xl border border-gray-200 bg-surface p-3 text-xs shadow-pop">
      <p className="mb-2 font-semibold text-gray-950">{label}</p>
      <ul className="space-y-1.5">
        {rows.map((row) => {
          const Icon = row.icon;
          return (
            <li key={row.key} className="flex items-center gap-2">
              {Icon ? (
                <span aria-hidden="true" className="flex h-5 w-5 items-center justify-center rounded-md" style={{ backgroundColor: colorWithAlpha(row.color, 0.16), color: row.color }}>
                  <Icon size={11} strokeWidth={2.4} />
                </span>
              ) : (
                <LegendSwatch swatch={row.dashed ? 'dashed' : 'square'} color={row.color} />
              )}
              <span className="flex-1 text-gray-600">{row.label}</span>
              <span className="tabular-nums font-semibold text-gray-950">
                {row.format
                  ? row.format(Number(values.get(row.key)))
                  : <>{formatCurrency(Number(values.get(row.key)))} <span className="font-medium text-gray-500">{currency}</span></>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Sum of a series over the range, skipping days without an entry. */
export function seriesTotal<T>(rows: readonly T[], pick: (row: T) => number | null | undefined): number {
  return rows.reduce((sum, row) => sum + (pick(row) ?? 0), 0);
}
