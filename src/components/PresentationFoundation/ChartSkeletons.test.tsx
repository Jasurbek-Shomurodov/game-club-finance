import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import {
  BalanceFlowChartSkeleton,
  ChartCardHeadingSkeleton,
  DonutCardSkeleton,
  DonutSkeleton,
  InOutChartSkeleton,
  LegendPillsSkeleton,
  PlotSkeleton,
} from './ChartSkeletons';

const render = (element: ReactElement) => renderToStaticMarkup(element);
const count = (html: string, part: string) => (html.match(new RegExp(`data-skeleton="${part}"`, 'g')) ?? []).length;

describe('PlotSkeleton', () => {
  it('draws one slot per column with two bars each for paired bars, hidden from screen readers', () => {
    const html = render(<PlotSkeleton height={220} kind="pairedBars" columns={7} />);
    expect(html.startsWith('<div aria-hidden="true"')).toBe(true);
    expect(count(html, 'slot')).toBe(7);
    expect(count(html, 'bar')).toBe(14);
    expect(html).toContain('height:220px');
  });

  it('keeps the 60px value gutter with a label on every grid line, and the time axis labels', () => {
    const html = render(<PlotSkeleton height={200} yTicks={4} xLabels={5} />);
    expect(html).toContain('width:60px');
    expect(count(html, 'y-label')).toBe(5);
    expect(count(html, 'grid-line')).toBe(4);
    expect(count(html, 'axis-line')).toBe(1);
    expect(count(html, 'x-label')).toBe(5);
    // The plot sits 8px from the top and stops above the 30px time axis.
    expect(html).toContain('top:8px;bottom:30px');
  });

  it('caps bars at the chart\'s maxBarSize and centres them in their slot', () => {
    expect(render(<PlotSkeleton height={200} kind="pairedBars" columns={1} />)).toContain('max-width:18px');
    const single = render(<PlotSkeleton height={200} kind="bars" columns={1} />);
    expect(single).toContain('max-width:28px');
    expect(single).toContain('width:80%');
  });

  it('splits a stacked column into tinted segments and lays a line over bars where the chart has one', () => {
    const stacked = render(<PlotSkeleton height={200} kind="stackedBars" columns={2} stacks={[3]} />);
    expect(count(stacked, 'bar')).toBe(2);
    expect(stacked.match(/rounded-none/g)).toHaveLength(6);
    expect(count(stacked, 'line')).toBe(0);
    const composed = render(<PlotSkeleton height={200} kind="barsLine" paired columns={4} />);
    expect(count(composed, 'bar')).toBe(8);
    expect(count(composed, 'line')).toBe(1);
  });

  it('draws only the line (with a fill for an area), and no time axis when the chart hides it', () => {
    const line = render(<PlotSkeleton height={200} kind="line" lines={2} />);
    expect(count(line, 'bar')).toBe(0);
    expect(line.match(/vector-effect="non-scaling-stroke"/g)).toHaveLength(2);
    const area = render(<PlotSkeleton height={200} kind="area" xAxis={false} />);
    expect(area).toContain('fill-gray-100');
    expect(count(area, 'x-label')).toBe(0);
    expect(count(area, 'axis-line')).toBe(0);
  });
});

describe('chart skeleton pieces', () => {
  it('draws legend pills as wide as their content, with totals unless left out', () => {
    const html = render(<LegendPillsSkeleton count={3} />);
    expect(count(html, 'legend-pill')).toBe(3);
    expect(html).not.toContain('w-32');
    expect(html.match(/h-3 w-/g)).toHaveLength(3);
    expect(render(<LegendPillsSkeleton count={3} totals={false} />).match(/h-3 w-/g)).toBeNull();
  });

  it('gives the ChartCard heading its 24px title line and the asked number of description lines', () => {
    const html = render(<ChartCardHeadingSkeleton descriptionLines={3} action />);
    expect(html).toContain('flex h-6 items-center');
    expect(html.match(/flex h-5 items-center/g)).toHaveLength(3);
    expect(html).toContain('h-10 w-10');
  });

  it('draws the donut as a ring with its centre lines and the DonutBreakdown rows', () => {
    const html = render(<DonutSkeleton rows={3} chevron />);
    expect(count(html, 'donut-ring')).toBe(1);
    expect(html).toContain('inset-[15%]');
    expect(count(html, 'donut-row')).toBe(3);
    expect(html).toContain('w-10 shrink-0');
    expect(html).toContain('sm:flex-row');
    expect(render(<DonutSkeleton rowFrom="xl" />)).toContain('xl:flex-row');
    expect(render(<DonutSkeleton stacked />)).not.toContain('flex-row');
  });

  it('builds the day chart from two pills with totals, the full-screen button and paired bars', () => {
    const html = render(<InOutChartSkeleton bars={6} height={200} />);
    expect(count(html, 'legend-pill')).toBe(2);
    expect(html).toContain('h-10 w-10');
    expect(count(html, 'slot')).toBe(6);
    expect(count(html, 'bar')).toBe(12);
    expect(html).toContain('height:200px');
  });

  it('heads the donut card like a ChartCard', () => {
    const html = render(<DonutCardSkeleton rows={2} />);
    expect(html).toContain('flex h-6 items-center');
    expect(count(html, 'donut-row')).toBe(2);
  });

  it('gives the balance plot the value gutter and a stepped area, the flow plot its time axis', () => {
    const html = render(<BalanceFlowChartSkeleton bars={6} />);
    expect(html).toContain('height:200px');
    expect(html).toContain('fill-gray-100');
    expect(count(html, 'flow-plot')).toBe(1);
    expect(count(html, 'x-label')).toBe(3);
  });
});
