import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { cloneElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { DailyInOutChart } from './DailyInOutChart';
import { InOutChartSkeleton } from '@/components/PresentationFoundation';

// A static render has no layout to measure: draw the chart at a fixed size instead.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 640, height: 220 } as never),
  };
});

// No grow-in, whose first frame is a bar of no height.
vi.mock('@/components/charts/useMediaQuery', () => ({ useIsMobile: () => false, usePrefersReducedMotion: () => true }));

/** The bars drawn, as their left edge and width. */
const bars = (html: string) => [...html.matchAll(/<path[^>]*class="recharts-rectangle"[^>]*>/g)].map(([path]) => ({
  x: Number(/ x="([^"]+)"/.exec(path)?.[1]), width: Number(/ width="([^"]+)"/.exec(path)?.[1]),
}));
/** The middle of each time-axis label. */
const labelCentres = (html: string) => [...html.matchAll(/<text[^>]*text-anchor="middle"[^>]*>/g)].map(([text]) => Number(/ x="([^"]+)"/.exec(text)?.[1]));

const render = (element: ReactElement) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>,
);

const days = [
  { date: '2026-11-01', label: '1 Nov', income: 1_000_000, expenses: 200_000 },
  { date: '2026-11-02', label: '2 Nov', income: 1_400_000, expenses: 400_000 },
  { date: '2026-11-04', label: '4 Nov', income: 600_000, expenses: 0 },
];

describe('DailyInOutChart', () => {
  it('names each series with its total over the bars shown and offers full screen, with no headline of its own', () => {
    const html = render(
      <DailyInOutChart data={days} incomeLabel="In" expensesLabel="Out" legendLabel="Day by day" currency="UZS" locale="en" onSelectDay={() => undefined} />,
    );
    expect(html).toContain('In 3 000 000 UZS, Out 600 000 UZS');
    expect(html).toContain('aria-label="Open in full screen"');
    // The page view draws no zoom controls and no figure of its own above the bars.
    expect(html).not.toContain('aria-label="Zoom in"');
    expect(html).not.toContain('Change in period');
  });

  it('opens days, but never hands a month to the host', () => {
    const daily = render(
      <DailyInOutChart data={days} incomeLabel="In" expensesLabel="Out" legendLabel="Day by day" currency="UZS" locale="en" onSelectDay={() => undefined} />,
    );
    expect(daily).toContain('cursor-pointer');
    const monthly = render(
      <DailyInOutChart
        data={[{ date: '2026-10', label: 'Oct', income: 1, expenses: 1 }, { date: '2026-11', label: 'Nov', income: 2, expenses: 1 }]}
        incomeLabel="Earned" expensesLabel="Paid" legendLabel="Payroll" currency="UZS" locale="en" onSelectDay={() => undefined}
      />,
    );
    expect(monthly).not.toContain('cursor-pointer');
  });

  it('stands the bars over their labels when the other series is zero in every row, and keeps its pill', () => {
    const chart = (data: typeof days, props = {}) => render(
      <DailyInOutChart data={data} incomeLabel="In" expensesLabel="Out" legendLabel="Day by day" currency="UZS" locale="en" {...props} />,
    );
    const oneSided = chart(days.map((day) => ({ ...day, income: 0, expenses: 100_000 })));
    const drawn = bars(oneSided);
    expect(drawn).toHaveLength(3);
    const centres = labelCentres(oneSided);
    expect(centres).toHaveLength(3);
    drawn.forEach((bar, index) => {
      expect(bar.width).toBe(18);
      // Recharts floors a bar's offset to a whole pixel.
      expect(Math.abs(bar.x + bar.width / 2 - centres[index])).toBeLessThanOrEqual(1);
    });
    expect(oneSided).toContain('In 0 UZS, Out 300 000 UZS');
    expect(oneSided).toContain('>In<');
    // Both with values: a pair in each slot, though a day may have only one (4 Nov).
    const paired = bars(chart(days));
    expect(paired).toHaveLength(5);
    expect(new Set(paired.map((bar) => bar.x)).size).toBe(5);
    // A chart of a few days asks for wider bars.
    expect(bars(chart(days.map((day) => ({ ...day, income: 0 })), { maxBarSize: 40 })).map((bar) => bar.width)).toEqual([40, 40]);
  });

  it('grows with its card when asked, from its height as the least', () => {
    const chart = (fill: boolean) => render(
      <DailyInOutChart data={days} incomeLabel="In" expensesLabel="Out" legendLabel="Day by day" currency="UZS" locale="en" height={280} fill={fill} />,
    );
    expect(chart(true)).toContain('min-height:280px');
    expect(chart(true)).toContain('absolute inset-0');
    expect(chart(false)).toContain('style="height:280px"');
    expect(chart(false)).not.toContain('min-height:280px');
    expect(render(<InOutChartSkeleton fill height={280} />)).toContain('min-height:280px');
  });

  it('keeps the shape its skeleton draws: legend pills, the full-screen button, then paired bars over the value gutter', () => {
    const html = render(<InOutChartSkeleton bars={6} />);
    expect(html.match(/data-skeleton="legend-pill"/g)).toHaveLength(2);
    expect(html).toContain('h-10 w-10');
    // Two slim bars (at most 18px, like the chart's) in each of the six slots, beside the 60px value axis.
    expect(html.match(/data-skeleton="slot"/g)).toHaveLength(6);
    expect(html.match(/data-skeleton="bar"/g)).toHaveLength(12);
    expect(html).toContain('max-width:18px');
    expect(html).toContain('width:60px');
  });
});
