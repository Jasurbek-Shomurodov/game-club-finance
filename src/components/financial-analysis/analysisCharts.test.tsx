import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { cloneElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import type { PeriodSeriesRow } from '@/lib/calculations/analysisSeries';
import { DailyFlowChart, MonthlyTrendChart, detailRows, shownStacks } from './AnalysisTimeCharts';
import { CumulativeProfitChart, IncomeMixChart, SideFlowChart } from './OverallCharts';
import { AnalysisChartCard } from './AnalysisChartCard';
import { AnalysisChartBodySkeleton, AnalysisChartCardSkeleton } from './AnalysisChartCardSkeleton';

// A static render has no layout to measure: draw the charts at a fixed size instead.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 640, height: 256 } as never),
  };
});

const render = (element: ReactElement) => renderToStaticMarkup(
  <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => {} }}>
    <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>
  </AppLocaleContext.Provider>,
);

const card = { title: 'Chart title' };

const daily = [
  { date: '2026-11-01', gameClubIncome: 1_000_000, barSales: 200_000, barCost: 80_000, barChargedToStaff: 0, gameClubExpenses: 50_000, gameClubSalaryRepaidShortages: 0, barExpenses: 10_000, barSalaryRepaidShortages: 0, barProfit: 110_000 },
  { date: '2026-11-02', gameClubIncome: 1_500_000, barSales: 300_000, barCost: 120_000, barChargedToStaff: 0, gameClubExpenses: 0, gameClubSalaryRepaidShortages: 0, barExpenses: 0, barSalaryRepaidShortages: 0, barProfit: 180_000 },
];

const period = (period: string, end: string, gameClubLeft: number, barLeft: number, gameClubCumulative: number, barCumulative: number): PeriodSeriesRow => ({
  period,
  end,
  gameClubIncome: 2_000_000,
  gameClubSpent: 2_000_000 - gameClubLeft,
  gameClubLeft,
  barSales: 500_000,
  barSpent: 500_000 - barLeft,
  barLeft,
  computers: 1_500_000,
  playstation: 300_000,
  debts: 200_000,
  gameClubCumulative,
  barCumulative,
});

const weeks = [
  period('2026-11-02', '2026-11-08', 800_000, 150_000, 800_000, 150_000),
  period('2026-11-09', '2026-11-15', 600_000, -50_000, 1_400_000, 100_000),
  period('2026-11-16', '2026-11-22', 900_000, 120_000, 2_300_000, 220_000),
];

describe('DailyFlowChart', () => {
  it('heads with each side\'s own money in over the days shown, never one summed figure', () => {
    const html = render(<DailyFlowChart data={daily} locale="en" currency="UZS" card={card} />);
    expect(html).toContain('2 500 000');
    expect(html).toContain('500 000');
    // The two sides added together (2 500 000 + 500 000) appear nowhere.
    expect(html).not.toContain('3 000 000');
    expect(html).toContain('aria-label="Open in full screen"');
  });

  it('shows the placeholder instead of the chart, without a headline or full screen', () => {
    const html = render(<DailyFlowChart data={daily} locale="en" currency="UZS" card={{ ...card, placeholder: <p>Nothing yet</p> }} />);
    expect(html).toContain('Nothing yet');
    expect(html).not.toContain('2 500 000');
    expect(html).not.toContain('Open in full screen');
    expect(html).not.toContain('recharts-wrapper');
  });
});

describe('MonthlyTrendChart', () => {
  it('heads with each side\'s money in over the months shown', () => {
    const html = render(
      <MonthlyTrendChart
        data={[
          { month: '2026-10', gameClubIncome: 30_000_000, gameClubLeft: 9_000_000, barSales: 6_000_000, barLeft: 1_000_000 },
          { month: '2026-11', gameClubIncome: 20_000_000, gameClubLeft: 5_000_000, barSales: 4_000_000, barLeft: 500_000 },
        ]}
        locale="en"
        currency="UZS"
        card={card}
      />,
    );
    expect(html).toContain('50 000 000');
    expect(html).toContain('10 000 000');
    expect(html).not.toContain('60 000 000');
  });
});

describe('SideFlowChart', () => {
  it('heads with that side\'s profit over the buckets shown', () => {
    const gameClub = render(<SideFlowChart rows={weeks} side="gameClub" granularity="week" locale="en" currency="UZS" card={card} />);
    expect(gameClub).toContain('2 300 000');
    const bar = render(<SideFlowChart rows={weeks} side="bar" granularity="week" locale="en" currency="UZS" card={card} />);
    expect(bar).toContain('220 000');
  });
});

describe('CumulativeProfitChart', () => {
  it('heads with each side\'s latest running profit, never summed, and pins it at the line\'s end', () => {
    const html = render(<CumulativeProfitChart rows={weeks} granularity="week" locale="en" currency="UZS" card={card} />);
    expect(html).toContain('2 300 000');
    expect(html).toContain('220 000');
    expect(html).not.toContain('2 520 000');
    // Over every bucket the change line would only repeat the figure.
    expect(html).not.toContain('Change in period');
    expect(html).toContain('>2.3m</text>');
    expect(html).toContain('>220k</text>');
  });
});

describe('IncomeMixChart', () => {
  it('heads with the game club\'s money in, the sum of its own sources', () => {
    const html = render(<IncomeMixChart rows={weeks} granularity="week" locale="en" currency="UZS" card={card} />);
    expect(html).toContain('6 000 000');
  });
});

describe('detailRows', () => {
  const series = [
    { key: 'gameClubIncome', label: 'Game club', color: 'teal', swatch: 'line' as const },
    { key: 'barSales', label: 'Bar', color: 'orange', swatch: 'dashed' as const },
  ];

  it('lists each shown series on its own row with the point\'s value, a missing one as no entry', () => {
    expect(detailRows(series, new Set(), { gameClubIncome: 100, barSales: null })).toEqual([
      { key: 'gameClubIncome', label: 'Game club', color: 'teal', dashed: false, value: 100 },
      { key: 'barSales', label: 'Bar', color: 'orange', dashed: true, value: null },
    ]);
    expect(detailRows(series, new Set(['barSales']), { gameClubIncome: 100, barSales: 50 })).toHaveLength(1);
    expect(detailRows(series, new Set(), null)).toEqual([]);
  });

  it('drops hidden keys from the stacks the value axis fits', () => {
    expect(shownStacks([['a', 'b'], ['c']], new Set(['b', 'c']))).toEqual([['a'], []]);
  });
});

describe('AnalysisChartCardSkeleton', () => {
  const count = (html: string, part: string) => (html.match(new RegExp(`data-skeleton="${part}"`, 'g')) ?? []).length;

  it('draws one headline block per figure the card heads with', () => {
    const none = renderToStaticMarkup(<AnalysisChartCardSkeleton chart="playstationDaily" />);
    const two = renderToStaticMarkup(<AnalysisChartCardSkeleton chart="monthlyTrend" />);
    const blocks = (html: string) => html.split('h-8 w-44').length - 1;
    expect(blocks(none)).toBe(0);
    expect(blocks(two)).toBe(2);
  });

  it('draws each chart in its own shape: its pills, bar grouping, lines and plot height', () => {
    // Daily flow: five pills, a plain column beside a two-part stack a day, two money-in lines, h-72.
    const daily = renderToStaticMarkup(<AnalysisChartCardSkeleton chart="dailyFlow" />);
    expect(count(daily, 'legend-pill')).toBe(5);
    expect(count(daily, 'pill-total')).toBe(0);
    expect(count(daily, 'bar')).toBe(count(daily, 'slot') * 2);
    expect(count(daily, 'line')).toBe(2);
    expect(daily).toContain('height:288px');
    // PlayStation: one bar a day under the running total, with its own axis on the right.
    const playstation = renderToStaticMarkup(<AnalysisChartCardSkeleton chart="playstationDaily" />);
    expect(count(playstation, 'bar')).toBe(count(playstation, 'slot'));
    expect(playstation.match(/width:60px/g)).toHaveLength(2);
    expect(playstation).toContain('height:256px');
    // The forecast: lines only, each ending on its label.
    const forecast = renderToStaticMarkup(<AnalysisChartCardSkeleton chart="forecast" />);
    expect(count(forecast, 'bar')).toBe(0);
    expect(count(forecast, 'end-label')).toBe(3);
  });

  it('draws only the legend and plot for a chart whose card is already on the page', () => {
    const html = renderToStaticMarkup(<AnalysisChartBodySkeleton chart="weekday" flush />);
    expect(count(html, 'slot')).toBe(7);
    expect(count(html, 'bar')).toBe(14);
    // The legend sits right under the page's card heading.
    expect(html.startsWith('<div aria-hidden="true"><div aria-hidden="true"><div class="flex flex-wrap')).toBe(true);
    expect(html).not.toContain('h-10 w-10');
  });
});

describe('AnalysisChartCard', () => {
  const chart = (filling: boolean) => ({
    filling,
    toggleFullscreen: () => {},
    closeFullscreen: () => {},
    chartRef: { current: null },
    chartHeight: undefined,
    viewportRef: { current: null },
    whole: true,
    canZoomIn: false,
    zoom: () => {},
    reset: () => {},
    zoomed: null,
    clickable: false,
    openDay: null,
    closeDay: () => {},
  });

  it('keeps the exit button when the chart gives way to a placeholder in full screen, so the page is never stuck', () => {
    const element = (filling: boolean) => (
      <AnalysisChartCard card={{ ...card, placeholder: <p>Loading again</p> }} chart={chart(filling)} legend={null} details={[]} currency="UZS">
        <svg />
      </AnalysisChartCard>
    );
    const filling = render(element(true));
    expect(filling).toContain('Loading again');
    expect(filling).toContain('aria-label="Exit full screen"');
    expect(filling).toContain('data-fullscreen="true"');
    // In the page, a placeholder card offers no full screen at all.
    expect(render(element(false))).not.toContain('full screen');
  });
});
