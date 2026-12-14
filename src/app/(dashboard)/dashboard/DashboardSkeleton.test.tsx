import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { DashboardSkeleton, TrendChartSkeleton } from './DashboardSkeleton';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

const club = vi.hoisted(() => ({ current: { selectedClubId: '', role: 'viewer', featureAccess: [] as string[] } }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => club.current }));

const render = (node: ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>,
);
/** The headline tiles: MetricGridSkeleton draws each as one card. */
const headlineTiles = (html: string) => (html.match(/class="rounded-2xl border border-gray-200 bg-surface p-5 shadow-card"/g) ?? []).length;

describe('DashboardSkeleton', () => {
  it('has the reserve tile for a member who can open the reserve', () => {
    const html = render(<DashboardSkeleton />);
    expect(headlineTiles(html)).toBe(5);
    expect(html).toContain('2xl:grid-cols-5');
  });

  it('has four tiles in the four-tile grid without the reserve', () => {
    const html = render(<DashboardSkeleton withReserve={false} />);
    expect(headlineTiles(html)).toBe(4);
    expect(html).toContain('2xl:grid-cols-4');
    expect(html).not.toContain('2xl:grid-cols-5');
  });

  it('draws the bar flow card with its bridge from profit to money left, the game club card without', async () => {
    const { FlowCardSkeleton } = await import('./DashboardSkeleton');
    const rows = (html: string) => (html.match(/h-3 w-40 max-w-\[60%\] bg-gray-100/g) ?? []).length;
    expect(rows(render(<FlowCardSkeleton bridge />))).toBe(3);
    expect(rows(render(<FlowCardSkeleton />))).toBe(0);
    expect(rows(render(<DashboardSkeleton />))).toBe(3 + 4);
  });

  it('draws the bar card\'s bridge to the till now under its figures in the running month', async () => {
    const { FlowCardSkeleton } = await import('./DashboardSkeleton');
    const rows = (html: string) => (html.match(/h-3 w-40 max-w-\[60%\] bg-gray-100/g) ?? []).length;
    expect(rows(render(<FlowCardSkeleton bridge tillBridge />))).toBe(3 + 4);
    const html = render(<FlowCardSkeleton bridge tillBridge />);
    // After the four figures, as on the page.
    expect(html.lastIndexOf('max-w-[60%]')).toBeGreaterThan(html.indexOf('data-skeleton="till-now"'));
  });

  it('gives the bar card\'s first figure one line for "In the bar till now", the game club card none', async () => {
    const { FlowCardSkeleton } = await import('./DashboardSkeleton');
    const tillNow = (html: string) => (html.match(/data-skeleton="till-now"/g) ?? []).length;
    expect(tillNow(render(<FlowCardSkeleton bridge />))).toBe(1);
    expect(tillNow(render(<FlowCardSkeleton />))).toBe(0);
    expect(tillNow(render(<DashboardSkeleton />))).toBe(1);
  });

  it('gives each trend chart a headline per side, the income trend with its change lines', () => {
    const figures = (html: string) => (html.match(/h-8 w-44/g) ?? []).length;
    const changes = (html: string) => (html.match(/h-3 w-40 max-w-full bg-gray-100/g) ?? []).length;
    expect(figures(render(<TrendChartSkeleton />))).toBe(2);
    expect(changes(render(<TrendChartSkeleton />))).toBe(2);
    expect(changes(render(<TrendChartSkeleton chart="dailySales" />))).toBe(0);
  });

  it('draws each trend chart in its own shape: three legend pills, the value gutter and end labels', () => {
    const count = (html: string, part: string) => (html.match(new RegExp(`data-skeleton="${part}"`, 'g')) ?? []).length;
    const sales = render(<TrendChartSkeleton chart="dailySales" />);
    expect(count(sales, 'legend-pill')).toBe(3);
    expect(count(sales, 'pill-total')).toBe(3);
    expect(count(sales, 'bar')).toBe(0);
    expect(count(sales, 'line')).toBe(3);
    expect(count(sales, 'end-label')).toBe(3);
    expect(sales).toContain('h-64 sm:h-72');
    expect(sales).toContain('width:60px');
    const trend = render(<TrendChartSkeleton chart="incomeTrend" />);
    // Paired bars under the two dashed averages; the averages pill has no total.
    expect(count(trend, 'pill-total')).toBe(2);
    expect(count(trend, 'bar')).toBe(count(trend, 'slot') * 2);
    expect(count(trend, 'line')).toBe(2);
    expect(trend).toContain('stroke-dasharray="5 3"');
  });
});

describe('DashboardRouteSkeleton', () => {
  it('follows the member: five tiles for an owner, four for a viewer, five before a club is known', async () => {
    const { DashboardRouteSkeleton } = await import('./DashboardRouteSkeleton');
    club.current = { selectedClubId: 'club-1', role: 'owner', featureAccess: [] };
    expect(headlineTiles(render(<DashboardRouteSkeleton />))).toBe(5);
    club.current = { selectedClubId: 'club-1', role: 'viewer', featureAccess: [] };
    expect(headlineTiles(render(<DashboardRouteSkeleton />))).toBe(4);
    club.current = { selectedClubId: '', role: 'viewer', featureAccess: [] };
    expect(headlineTiles(render(<DashboardRouteSkeleton />))).toBe(5);
  });
});
