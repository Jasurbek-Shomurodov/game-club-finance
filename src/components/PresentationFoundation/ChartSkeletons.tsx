import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from './Skeleton';

/**
 * Placeholders with the footprint of the chart or block they stand in for, so
 * nothing moves when the data arrives. The plot pieces follow the shared chart
 * look (`charts/chartLook.ts`, `dashboard/ChartCard.tsx`): the 60px value-axis
 * gutter, the plot 8px from the top, dashed grid lines, the 30px time axis,
 * `maxBarSize` and the category gaps. Heights come from fixed patterns, so a
 * server render and the browser draw the same thing.
 * All are hidden from screen readers; wrap the page in `SkeletonStatus`.
 */

const pick = <T,>(values: readonly T[], index: number) => values[index % values.length];

/** `CHART_Y_AXIS_WIDTH`: the value-axis gutter every time chart keeps on its left. */
const Y_AXIS_PX = 60;
/** Recharts' default time-axis height: the hairline, then the tick labels under it. */
const X_AXIS_PX = 30;
/** `chartMargin.right`. */
const PLOT_RIGHT_PX = 4;

/** The `Card` shell (default tone, `md` padding) with nothing in it. */
export function SkeletonCard({ className, padded = true, padding = 'md', children }: {
  className?: string;
  padded?: boolean;
  /** Matches `Card padding`: `sm` for a card that uses `padding="sm"`. */
  padding?: 'sm' | 'md';
  children?: ReactNode;
}) {
  return (
    <div aria-hidden="true" className={cn('min-w-0 rounded-2xl border border-gray-200 bg-surface shadow-card', padded && (padding === 'sm' ? 'p-3 sm:p-4' : 'p-4 sm:p-5'), className)}>
      {children}
    </div>
  );
}

/** A section or chart-card heading: title, with an optional description line and action. */
export function HeadingSkeleton({ description = true, action = false, className }: { description?: boolean; action?: boolean; className?: string }) {
  return (
    <div aria-hidden="true" className={cn('flex items-start justify-between gap-4', className)}>
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className="h-4 w-40 max-w-full" />
        {description && <Skeleton className="h-3 w-64 max-w-full bg-gray-100" />}
      </div>
      {action && <Skeleton className="h-8 w-28 shrink-0 rounded-lg" />}
    </div>
  );
}

/** The square `IconButton` (`md`) a chart uses for full screen. */
function IconButtonSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn('h-10 w-10 shrink-0 rounded-xl', className)} />;
}

/**
 * The `ChartCard` heading: a 24px title line, `descriptionLines` description
 * lines of 20px (the last one shorter), what stands under them (`children`:
 * the headline figures, with their own `mt-2`), and on the right the
 * full-screen button (`action`) or what the card puts there (a legend) before it.
 */
export function ChartCardHeadingSkeleton({ descriptionLines = 2, action = false, children, className }: {
  descriptionLines?: number;
  /** `true`: the full-screen (or another square) button; a node: that, then the full-screen button. */
  action?: boolean | ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={cn('flex flex-wrap items-start justify-between gap-x-4 gap-y-2', className)}>
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex h-6 items-center"><Skeleton className="h-4 w-44 max-w-full" /></div>
        {descriptionLines > 0 && (
          <div className="mt-0.5">
            {Array.from({ length: descriptionLines }, (_, index) => (
              <div key={index} className="flex h-5 items-center">
                <Skeleton className={cn('h-3 max-w-full bg-gray-100', index === descriptionLines - 1 ? 'w-2/3' : 'w-full')} />
              </div>
            ))}
          </div>
        )}
        {children}
      </div>
      {action === true ? <IconButtonSkeleton /> : action ? (
        <div className="flex flex-wrap items-start justify-end gap-2">
          {action}
          <IconButtonSkeleton />
        </div>
      ) : null}
    </div>
  );
}

/** One `GlanceStat`: label, bold figure, hint. */
export function GlanceStatSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('min-w-0 space-y-1.5', className)}>
      <Skeleton className="h-3 w-20 max-w-full bg-gray-100" />
      <Skeleton className="h-6 w-28 max-w-full" />
      <Skeleton className="h-3 w-24 max-w-full bg-gray-100" />
    </div>
  );
}

const PILL_LABEL_WIDTHS = ['w-14', 'w-16', 'w-12', 'w-20', 'w-14', 'w-10'];
const PILL_TOTAL_WIDTHS = ['w-10', 'w-12', 'w-9', 'w-11', 'w-10', 'w-8'];

/**
 * `ChartLegendToggle`: `count` pills (an icon where the chart gives one, a
 * swatch, the series name and its bolder total), as wide as their content.
 * `totals`: every pill has a total, none, or the first so many.
 * `fullscreen` adds the full-screen button at the end of the line, as
 * `DailyInOutChart` has it.
 */
export function LegendPillsSkeleton({ count, totals = true, icons = false, fullscreen = false, className }: {
  count: number;
  totals?: boolean | number;
  /** The pills lead with the series icon (the dashboard's trend charts). */
  icons?: boolean;
  fullscreen?: boolean;
  className?: string;
}) {
  const withTotal = (index: number) => (typeof totals === 'number' ? index < totals : totals);
  const pills = (
    <div className="flex flex-wrap items-center gap-1.5">
      {Array.from({ length: count }, (_, index) => (
        <div
          key={index}
          data-skeleton="legend-pill"
          className="inline-flex min-h-10 items-center gap-2 rounded-full border border-gray-200 bg-gray-50 px-3 py-1 sm:min-h-9 sm:px-2.5"
        >
          {icons && <Skeleton className="h-5 w-5 shrink-0 rounded-full bg-gray-100" />}
          <Skeleton className="h-2.5 w-2.5 shrink-0 rounded-sm" />
          <Skeleton className={cn('h-2.5 bg-gray-100', pick(PILL_LABEL_WIDTHS, index))} />
          {withTotal(index) && <Skeleton data-skeleton="pill-total" className={cn('h-3', pick(PILL_TOTAL_WIDTHS, index))} />}
        </div>
      ))}
    </div>
  );
  if (!fullscreen) return <div aria-hidden="true" className={className}>{pills}</div>;
  return (
    <div aria-hidden="true" className={cn('flex items-start justify-between gap-2', className)}>
      {pills}
      <IconButtonSkeleton />
    </div>
  );
}

/** Bar heights, in percent of the plot: an uneven run so it reads as data. */
const BAR_HEIGHTS = [45, 70, 55, 85, 60, 95, 50, 75, 65, 90, 40, 80];
/** The second bar of a pair (money out beside money in): usually shorter. */
const PAIRED_HEIGHTS = [20, 35, 15, 45, 30, 25, 40, 20, 35, 15, 30, 25];
/** Where a stacked column splits, top segment first, in percent of the column. */
const STACK_SHARES = [[15, 25, 25, 35], [20, 20, 30, 30], [10, 30, 25, 35], [20, 25, 20, 35]];
/** Segment tints from the top; the bottom segment keeps the plain shimmer. */
const STACK_TINTS = ['bg-gray-300/60', 'bg-gray-100', 'bg-gray-300/40', ''];
/** Lines' heights from the top, in percent of the plot: a gentle rise, then lower and flatter ones (a comparison, a target). */
const LINE_POINTS = [
  [62, 50, 55, 40, 46, 33, 38, 27, 34, 22, 28, 18],
  [78, 74, 76, 70, 72, 66, 69, 63, 66, 60, 62, 58],
  [88, 86, 87, 84, 85, 82, 84, 81, 82, 79, 80, 77],
];
const Y_TICK_WIDTHS = ['w-9', 'w-8', 'w-9', 'w-7', 'w-8', 'w-7', 'w-8'];
const X_LABEL_WIDTHS = ['w-9', 'w-8', 'w-10', 'w-9', 'w-8', 'w-10', 'w-9'];
/** Room `chartEndAxis` takes for a compact end label ("1,45 млн"): `endLabelWidth` of seven characters. */
const END_LABELS_PX = 74;

export type PlotSkeletonKind = 'bars' | 'pairedBars' | 'stackedBars' | 'barsLine' | 'line' | 'area';

/** A path through `points` (percent from the top), across the plot or through the slot centres. */
function linePath(points: readonly number[], centred: boolean, step: boolean): string {
  const x = (index: number) => (centred ? ((index + 0.5) / points.length) * 100 : points.length > 1 ? (index / (points.length - 1)) * 100 : 50);
  return points.map((y, index) => {
    if (index === 0) return `M ${x(0)} ${y}`;
    return step ? `H ${x(index)} V ${y}` : `L ${x(index)} ${y}`;
  }).join(' ');
}

/** The points a line skeleton draws for `slots` buckets: its pattern stretched across them, so the rise never restarts. */
function linePoints(line: number, slots: number): number[] {
  const pattern = LINE_POINTS[line];
  const count = Math.max(slots, 2);
  return Array.from({ length: count }, (_, index) => pattern[Math.round((index * (pattern.length - 1)) / (count - 1))]);
}

/** The soft lines (and, for an area, the lead line's faint fill) laid over the plot. */
function LineOverlay({ count, columns, centred, area, step, dashed }: {
  count: number;
  columns: number;
  centred: boolean;
  area: boolean;
  step: boolean;
  dashed: boolean;
}) {
  return (
    <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {Array.from({ length: count }, (_, line) => {
        const points = linePoints(line, columns);
        const d = linePath(points, centred, step);
        const start = centred ? (0.5 / points.length) * 100 : 0;
        const end = centred ? ((points.length - 0.5) / points.length) * 100 : 100;
        return (
          <g key={line} data-skeleton="line">
            {area && line === 0 && <path d={`${d} L ${end} 100 L ${start} 100 Z`} className="fill-gray-100" stroke="none" />}
            <path
              d={d}
              fill="none"
              className={line === 0 ? 'stroke-gray-300' : 'stroke-gray-200'}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={dashed ? '5 3' : undefined}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </svg>
  );
}

/** The value-axis labels in a gutter, on the grid lines from top to bottom (the zero label shortest). */
function YAxisLabels({ ticks, width = Y_AXIS_PX, side = 'left' }: { ticks: number; width?: number; side?: 'left' | 'right' }) {
  return (
    <div className="relative shrink-0" style={{ width }}>
      {Array.from({ length: ticks + 1 }, (_, index) => (
        <Skeleton
          key={index}
          data-skeleton="y-label"
          className={cn(
            'absolute h-2.5 -translate-y-1/2 bg-gray-100',
            side === 'left' ? 'right-2' : 'left-2',
            index === ticks ? 'w-3' : side === 'left' ? pick(Y_TICK_WIDTHS, index) : 'w-6',
          )}
          style={{ top: `${(index / ticks) * 100}%` }}
        />
      ))}
    </div>
  );
}

/** `chartEndAxis`: each line's latest figure as a small pill beside where the line ends. */
function EndLabels({ count }: { count: number }) {
  return (
    <div className="relative shrink-0" style={{ width: END_LABELS_PX }}>
      {Array.from({ length: count }, (_, line) => (
        <Skeleton
          key={line}
          data-skeleton="end-label"
          className="absolute left-1.5 h-4 w-14 -translate-y-1/2 rounded-full"
          style={{ top: `${pick(LINE_POINTS[line], LINE_POINTS[line].length - 1)}%` }}
        />
      ))}
    </div>
  );
}

/** Dashed horizontal guides at each tick; the bottom one is the time axis' solid hairline when it shows. */
function GridLines({ ticks, axisLine }: { ticks: number; axisLine: boolean }) {
  return (
    <>
      {Array.from({ length: ticks + 1 }, (_, index) => {
        const axis = index === ticks && axisLine;
        return (
          <div
            key={index}
            data-skeleton={axis ? 'axis-line' : 'grid-line'}
            className={cn('absolute inset-x-0 border-t border-gray-200', !axis && 'border-dashed')}
            style={{ top: `${(index / ticks) * 100}%` }}
          />
        );
      })}
    </>
  );
}

/** The time-axis labels under the plot, spread across it. */
function XAxisLabels({ count, left = Y_AXIS_PX, right = PLOT_RIGHT_PX }: { count: number; left?: number; right?: number }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex justify-around" style={{ height: X_AXIS_PX, paddingLeft: left, paddingRight: right }}>
      {Array.from({ length: count }, (_, index) => (
        <Skeleton key={index} data-skeleton="x-label" className={cn('mt-2 h-2.5 bg-gray-100', pick(X_LABEL_WIDTHS, index))} />
      ))}
    </div>
  );
}

/** A column split into `segments` tints, rounded on top only, like a Recharts stack. */
function StackedColumn({ index, segments, height, maxBarSize }: { index: number; segments: number; height: number; maxBarSize: number }) {
  const shares = pick(STACK_SHARES, index).slice(-segments);
  const total = shares.reduce((sum, value) => sum + value, 0);
  const tints = STACK_TINTS.slice(-segments);
  return (
    <div data-skeleton="bar" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-t" style={{ height: `${height}%`, maxWidth: maxBarSize }}>
      {shares.map((share, segment) => (
        <Skeleton key={segment} className={cn('w-full shrink-0 rounded-none', tints[segment])} style={{ height: `${(share / total) * 100}%` }} />
      ))}
    </div>
  );
}

/** One category slot of a bar plot: its columns centred in the slot, `width` of it wide, 2px apart. */
function BarSlot({ index, columns, width, maxBarSize }: {
  index: number;
  /** Segments of each column in the slot, left to right. */
  columns: readonly number[];
  width: string;
  maxBarSize: number;
}) {
  return (
    <div data-skeleton="slot" className="flex h-full min-w-0 flex-1 items-end justify-center">
      <div className="flex h-full items-end justify-center gap-0.5" style={{ width }}>
        {columns.map((segments, column) => {
          // The first column carries the uneven run; the ones beside it are shorter.
          const height = column === 0 ? pick(BAR_HEIGHTS, index) : pick(PAIRED_HEIGHTS, index + column - 1) + (segments > 1 ? 25 : 0);
          return segments > 1
            ? <StackedColumn key={column} index={index + column} segments={Math.min(segments, STACK_SHARES[0].length)} height={height} maxBarSize={maxBarSize} />
            : (
              <Skeleton
                key={column}
                data-skeleton="bar"
                className={cn('min-w-0 flex-1 rounded-b-none rounded-t', column > 0 && 'bg-gray-100')}
                style={{ height: `${height}%`, maxWidth: maxBarSize }}
              />
            );
        })}
      </div>
    </div>
  );
}

export interface PlotSkeletonProps {
  /** Plot box height in pixels; leave out and size it with `className` (`h-64 sm:h-72`). */
  height?: number;
  /** `height` is the least height and the plot grows in its flex column (`DailyInOutChart fill`). */
  fill?: boolean;
  kind?: PlotSkeletonKind;
  /** Category slots (days, months, weekdays). */
  columns?: number;
  yTicks?: number;
  xLabels?: number;
  /** The chart draws a time axis under the plot. */
  xAxis?: boolean;
  /** `barsLine` with a pair of bars per slot. */
  paired?: boolean;
  /** `stackedBars`: the segments of each column in a slot, left to right (`[1, 2]`: a plain column beside a two-part stack). */
  stacks?: readonly number[];
  /** How many lines are drawn (up to three). */
  lines?: number;
  /** The lines are dashed (running averages). */
  dashedLines?: boolean;
  /** The line steps (a running balance) rather than slopes. */
  step?: boolean;
  /** Widest bar in pixels; 18 for pairs and 28 for single bars unless given. */
  maxBarSize?: number;
  /** `barCategoryGap` in percent of a slot, on each side: 22 for pairs, 10 otherwise unless given. */
  categoryGap?: number;
  /** Width in pixels of a second value axis on the right, with its tick labels. */
  rightAxis?: number;
  /** The lines' latest figures as pills on the right (`chartEndAxis`). */
  endLabels?: boolean;
  /** `margin.top` of the chart. */
  top?: number;
  className?: string;
}

/**
 * A Recharts plot: the value-axis gutter with `yTicks + 1` labels on dashed
 * grid lines, the plot 8px from the top, and the time axis (a hairline with
 * `xLabels` labels) along the bottom.
 *
 * - `bars`: one column per slot, centred, at most `maxBarSize` wide.
 * - `pairedBars`: two slim columns per slot, 2px apart, the second shorter.
 * - `stackedBars`: columns split into tints (`stacks`).
 * - `barsLine`: `bars` (or, with `paired`, `pairedBars`) under a soft line.
 * - `line` / `area`: just the lines (with a faint fill under the first for `area`).
 *
 * `lines` sets how many lines are drawn: two or three where the chart
 * compares, or lines over stacked bars.
 */
export function PlotSkeleton({
  height,
  fill = false,
  kind = 'bars',
  columns = 12,
  yTicks = 4,
  xLabels = 3,
  xAxis = true,
  paired = false,
  stacks = [3],
  lines,
  dashedLines = false,
  step = false,
  maxBarSize,
  categoryGap,
  rightAxis = 0,
  endLabels = false,
  top = 8,
  className,
}: PlotSkeletonProps) {
  const slotColumns: readonly number[] = kind === 'stackedBars' ? stacks
    : kind === 'pairedBars' || (kind === 'barsLine' && paired) ? [1, 1]
      : kind === 'bars' || kind === 'barsLine' ? [1]
        : [];
  const lineCount = Math.min(3, lines ?? (kind === 'barsLine' || kind === 'line' || kind === 'area' ? 1 : 0));
  const gap = categoryGap ?? (slotColumns.length > 1 ? 22 : 10);
  const barMax = maxBarSize ?? (slotColumns.length > 1 ? 18 : 28);
  const right = endLabels && lineCount > 0 ? END_LABELS_PX : rightAxis;
  const bottom = xAxis ? X_AXIS_PX : 0;
  return (
    <div aria-hidden="true" data-skeleton="plot" className={cn('relative w-full', fill && 'flex-1', className)} style={height === undefined ? undefined : fill ? { minHeight: height } : { height }}>
      <div className="absolute inset-x-0 flex" style={{ top, bottom }}>
        <YAxisLabels ticks={yTicks} />
        <div className="relative min-w-0 flex-1" style={{ marginRight: right ? 0 : PLOT_RIGHT_PX }}>
          <GridLines ticks={yTicks} axisLine={xAxis} />
          {slotColumns.length > 0 && (
            <div className="absolute inset-0 flex">
              {Array.from({ length: columns }, (_, index) => (
                <BarSlot key={index} index={index} columns={slotColumns} width={`${Math.max(0, 100 - gap * 2)}%`} maxBarSize={barMax} />
              ))}
            </div>
          )}
          {lineCount > 0 && (
            <LineOverlay count={lineCount} columns={columns} centred={slotColumns.length > 0} area={kind === 'area'} step={step} dashed={dashedLines} />
          )}
        </div>
        {endLabels && lineCount > 0 ? <EndLabels count={lineCount} /> : rightAxis > 0 && <YAxisLabels ticks={yTicks} width={rightAxis} side="right" />}
      </div>
      {xAxis && xLabels > 0 && <XAxisLabels count={xLabels} right={right || PLOT_RIGHT_PX} />}
    </div>
  );
}

const DONUT_LABEL_WIDTHS = ['w-24', 'w-20', 'w-16', 'w-24', 'w-20', 'w-14', 'w-16'];
const DONUT_AMOUNT_WIDTHS = ['w-16', 'w-14', 'w-12', 'w-14', 'w-12', 'w-10', 'w-12'];
const DONUT_SHARE_WIDTHS = ['85%', '60%', '40%', '25%', '15%', '10%', '6%'];

/**
 * `DonutBreakdown`: the ring (78% hole) with its three centre lines, and its
 * ranked rows: a swatch, the name and amount, then the share bar and percent.
 * `rowFrom` puts the rows beside the ring from that width, as the chart does;
 * `stacked` is `rowFrom="never"`.
 */
export function DonutSkeleton({ rows = 4, size = 'sm', stacked = false, rowFrom, chevron = false, className }: {
  rows?: number;
  size?: 'sm' | 'md';
  stacked?: boolean;
  rowFrom?: 'sm' | 'xl' | 'never';
  /** The rows open their slice (a chevron at the end). */
  chevron?: boolean;
  className?: string;
}) {
  const from = rowFrom ?? (stacked ? 'never' : 'sm');
  return (
    <div
      aria-hidden="true"
      className={cn('flex flex-col items-center gap-4', from === 'xl' ? 'xl:flex-row xl:items-center' : from === 'sm' && 'sm:flex-row sm:items-center', className)}
    >
      <div data-skeleton="donut-ring" className={cn('relative shrink-0', size === 'sm' ? 'h-36 w-36' : 'h-44 w-44')}>
        <Skeleton className="h-full w-full rounded-full" />
        <div className="absolute inset-[11%] flex flex-col items-center justify-center rounded-full bg-surface">
          <div className="flex h-4 items-center"><Skeleton className="h-2.5 w-14 bg-gray-100" /></div>
          <div className="mt-0.5 flex h-6 items-center"><Skeleton className="h-4 w-20" /></div>
          <div className="flex h-4 items-center"><Skeleton className="h-2.5 w-8 bg-gray-100" /></div>
        </div>
      </div>
      <div className="w-full min-w-0 flex-1 space-y-1">
        {Array.from({ length: rows }, (_, index) => (
          <div key={index} data-skeleton="donut-row" className="flex w-full items-center gap-2.5 px-2 py-1.5">
            <Skeleton className="h-2.5 w-2.5 shrink-0 rounded-sm" />
            <div className="min-w-0 flex-1">
              <div className="flex h-4 items-center justify-between gap-2">
                <Skeleton className={cn('h-2.5', pick(DONUT_LABEL_WIDTHS, index))} />
                <Skeleton className={cn('h-2.5 shrink-0', pick(DONUT_AMOUNT_WIDTHS, index))} />
              </div>
              <div className="mt-1 flex h-4 items-center gap-2">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-gray-100">
                  <Skeleton className="h-full rounded-full" style={{ width: pick(DONUT_SHARE_WIDTHS, index) }} />
                </div>
                <div className="flex w-10 shrink-0 justify-end"><Skeleton className="h-2.5 w-7 bg-gray-100" /></div>
              </div>
            </div>
            {chevron && <Skeleton className="h-3.5 w-3.5 shrink-0 rounded-sm bg-gray-100" />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** `DailyInOutChart`: the two legend pills with their totals and the full-screen button over paired bars of the given plot height (the least height with `fill`, in a card that is a flex column). */
export function InOutChartSkeleton({ height = 220, fill = false, bars = 12, className }: { height?: number; fill?: boolean; bars?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={cn('flex flex-col gap-3', fill && 'flex-1', className)}>
      <LegendPillsSkeleton count={2} fullscreen />
      <PlotSkeleton height={height} fill={fill} kind="pairedBars" columns={bars} />
    </div>
  );
}

/** A `ChartCard` holding a `DailyInOutChart`, with optional stats above it. */
export function InOutChartCardSkeleton({ height = 220, bars, action = false, descriptionLines, children, className }: {
  height?: number;
  bars?: number;
  action?: boolean;
  descriptionLines?: number;
  /** Placeholders between the heading and the chart (stat rows, split bars). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <SkeletonCard className={className}>
      <ChartCardHeadingSkeleton action={action} descriptionLines={descriptionLines} />
      {children}
      <InOutChartSkeleton className="mt-4" height={height} bars={bars} />
    </SkeletonCard>
  );
}

/** Taken-out bars in the flow skeleton: shorter than the put-in ones, and some columns have none. */
const DOWN_BAR_HEIGHTS = [35, 0, 60, 20, 0, 45, 0, 30, 70, 0, 25, 50];

/**
 * `BalanceFlowChart`: the two pills (no totals) on one line, the balance plot
 * (a stepped area over the value gutter and grid, no time axis), and under it
 * put in above and taken out below a zero line, with the time axis.
 */
export function BalanceFlowChartSkeleton({ balanceHeight = 200, flowHeight = 112, bars = 14, className }: { balanceHeight?: number; flowHeight?: number; bars?: number; className?: string }) {
  const columns = Array.from({ length: bars }, (_, index) => index);
  const slot = 'flex h-full min-w-0 flex-1 justify-center';
  return (
    <div aria-hidden="true" className={cn('space-y-3', className)}>
      <LegendPillsSkeleton count={2} totals={false} />
      <div>
        <PlotSkeleton height={balanceHeight} kind="area" step columns={bars} xAxis={false} />
        {/* The flow plot: 4px from the top, three value ticks (amount, zero, amount), bars 8% apart. */}
        <div data-skeleton="flow-plot" className="relative" style={{ height: flowHeight }}>
          <div className="absolute inset-x-0 top-1 flex" style={{ bottom: X_AXIS_PX }}>
            <YAxisLabels ticks={2} />
            <div className="relative min-w-0 flex-1" style={{ marginRight: PLOT_RIGHT_PX }}>
              <GridLines ticks={2} axisLine={false} />
              <div className="absolute inset-0 flex flex-col">
                <div className="flex flex-1">
                  {columns.map((index) => (
                    <div key={index} className={cn(slot, 'items-end')}>
                      <Skeleton
                        className="w-[84%] max-w-[28px] rounded-b-none rounded-t"
                        style={{ height: `${pick(BAR_HEIGHTS, index) * 0.85}%` }}
                      />
                    </div>
                  ))}
                </div>
                <Skeleton className="h-px w-full shrink-0 rounded-none" />
                <div className="flex flex-1">
                  {columns.map((index) => (
                    <div key={index} className={cn(slot, 'items-start')}>
                      <Skeleton
                        className="w-[84%] max-w-[28px] rounded-t-none rounded-b bg-gray-100"
                        style={{ height: `${pick(DOWN_BAR_HEIGHTS, index)}%` }}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <XAxisLabels count={3} />
        </div>
      </div>
    </div>
  );
}

/** A `ChartCard` (or card with the same heading) over a `DonutBreakdown`. */
export function DonutCardSkeleton({ rows, description = true, descriptionLines = 2, stacked, rowFrom, chevron, className }: {
  rows?: number;
  description?: boolean;
  descriptionLines?: number;
  stacked?: boolean;
  rowFrom?: 'sm' | 'xl' | 'never';
  chevron?: boolean;
  className?: string;
}) {
  return (
    <SkeletonCard className={className}>
      <ChartCardHeadingSkeleton descriptionLines={description ? descriptionLines : 0} />
      <DonutSkeleton className="mt-4" rows={rows} stacked={stacked} rowFrom={rowFrom} chevron={chevron} />
    </SkeletonCard>
  );
}

/** `CalendarHeatmap`: weekday initials over five weeks of day cells. */
export function CalendarSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn('grid grid-cols-7 gap-1', className)}>
      {Array.from({ length: 7 }, (_, index) => <Skeleton key={`head-${index}`} className="mx-auto h-3 w-5 bg-gray-100" />)}
      {Array.from({ length: 35 }, (_, index) => <Skeleton key={index} className="h-9 bg-gray-100" />)}
    </div>
  );
}
