import type { ReactNode } from 'react';
import {
  ChartCardHeadingSkeleton,
  LegendPillsSkeleton,
  PlotSkeleton,
  SkeletonCard,
  type PlotSkeletonProps,
} from '@/components/PresentationFoundation';
import { ChartHeadlineSkeleton } from '@/components/charts/ChartHeadline';

/** The parts of a financial-analysis chart a skeleton draws: legend pills, headline figures and the plot. */
export interface AnalysisChartShape {
  pills: number;
  /** Headline figures under the title. */
  headlines?: number;
  /** The headlines carry a change line. */
  change?: boolean;
  /** The plot's height in pixels (`AnalysisChartCard heightClassName`: h-64 unless the chart asks for h-72). */
  height?: number;
  plot: Omit<PlotSkeletonProps, 'height' | 'className'>;
}

/**
 * Each financial-analysis chart's own shape, read from its component
 * (`AnalysisTimeCharts`, `OverallCharts`): its legend, headline, plot height,
 * bar grouping and gaps, lines and right-hand axis. Daily charts get two
 * weeks of slots, monthly ones a year.
 */
export const ANALYSIS_CHART_SHAPES = {
  /** Game club and bar spending as two stacks a day (the bar's in two parts) under each side's money-in line. */
  dailyFlow: { pills: 5, headlines: 2, height: 288, plot: { kind: 'stackedBars', stacks: [1, 2], lines: 2, columns: 14, maxBarSize: 18, categoryGap: 20, xLabels: 5 } },
  /** PlayStation money a day, its running total as a line on a right-hand axis. */
  playstationDaily: { pills: 2, plot: { kind: 'barsLine', columns: 14, maxBarSize: 18, categoryGap: 20, rightAxis: 60, xLabels: 5 } },
  /** Each side's money in a month as paired bars, with what each had left as lines. */
  monthlyTrend: { pills: 4, headlines: 2, height: 288, plot: { kind: 'barsLine', paired: true, lines: 2, maxBarSize: 20, categoryGap: 22, xLabels: 6 } },
  /** One side's money in and spent as paired bars, with profit as a line. */
  sideFlow: { pills: 3, headlines: 1, plot: { kind: 'barsLine', paired: true, maxBarSize: 22, categoryGap: 22, xLabels: 4 } },
  /** Each side's running profit: the game club's as an area, the bar's as a line, end labels on the right. */
  cumulativeProfit: { pills: 2, headlines: 2, plot: { kind: 'area', lines: 2, endLabels: true, xLabels: 5 } },
  /** Game club money in by source, stacked. */
  incomeMix: { pills: 3, headlines: 1, plot: { kind: 'stackedBars', stacks: [3], categoryGap: 22, xLabels: 4 } },
  /** Spending by category, stacked. */
  categoryTrend: { pills: 5, plot: { kind: 'stackedBars', stacks: [4], categoryGap: 22, xLabels: 4 } },
  /** One side's average day each week, against the overall average. */
  weeklyAverage: { pills: 2, plot: { kind: 'bars', columns: 10, categoryGap: 22, xLabels: 4 } },
  /** One side's profit a month, with the margin on a right-hand percent axis. */
  profitMonths: { pills: 4, plot: { kind: 'barsLine', maxBarSize: 36, categoryGap: 28, rightAxis: 36, xLabels: 6 } },
  /** What the owner took and what was left each month, a two-part stack per side. */
  ownerMonths: { pills: 4, plot: { kind: 'stackedBars', stacks: [2, 2], maxBarSize: 30, categoryGap: 26, xLabels: 6 } },
  /** This month so far as an area, the forecast and last month as lines, end labels on the right. */
  forecast: { pills: 3, plot: { kind: 'area', lines: 3, endLabels: true, xLabels: 6 } },
  /** Each side's average weekday, a pair of bars a day of the week. */
  weekday: { pills: 2, plot: { kind: 'pairedBars', columns: 7, maxBarSize: 32, categoryGap: 24, xLabels: 7 } },
  /** One side's money in by calendar month, a bar per year. */
  yearOverYear: { pills: 2, plot: { kind: 'pairedBars', maxBarSize: 18, categoryGap: 20, xLabels: 6 } },
} satisfies Record<string, AnalysisChartShape>;

export type AnalysisChartName = keyof typeof ANALYSIS_CHART_SHAPES;

/**
 * What sits under an analysis chart card's heading and figures: the legend
 * pills, then the plot. For a chart whose card is already drawn (a card's
 * loading placeholder, or a chart inside the page's own `ChartCard`, where
 * the legend sits right under the heading: `flush`).
 */
export function AnalysisChartBodySkeleton({ chart, flush = false, className }: { chart: AnalysisChartName; flush?: boolean; className?: string }) {
  const shape: AnalysisChartShape = ANALYSIS_CHART_SHAPES[chart];
  return (
    <div aria-hidden="true" className={className}>
      <LegendPillsSkeleton className={flush ? undefined : 'mt-3'} count={shape.pills} totals={false} />
      <PlotSkeleton className="mt-3" height={shape.height ?? 256} {...shape.plot} />
    </div>
  );
}

/**
 * `AnalysisChartCard` while it loads, in the shape of `chart`: the `ChartCard`
 * heading with the full-screen button, the chart's headline figures, the
 * card's own stats (`children`), the legend pills and the plot.
 */
export function AnalysisChartCardSkeleton({ chart, descriptionLines, className, children }: {
  chart: AnalysisChartName;
  descriptionLines?: number;
  className?: string;
  children?: ReactNode;
}) {
  const shape: AnalysisChartShape = ANALYSIS_CHART_SHAPES[chart];
  const headlines = shape.headlines ?? 0;
  return (
    <SkeletonCard className={className}>
      <ChartCardHeadingSkeleton action descriptionLines={descriptionLines}>
        {headlines > 0 && (
          <div className="mt-2 flex flex-wrap gap-x-8 gap-y-3">
            {Array.from({ length: headlines }, (_, index) => <ChartHeadlineSkeleton key={index} change={!!shape.change} />)}
          </div>
        )}
      </ChartCardHeadingSkeleton>
      {children}
      <AnalysisChartBodySkeleton chart={chart} />
    </SkeletonCard>
  );
}
