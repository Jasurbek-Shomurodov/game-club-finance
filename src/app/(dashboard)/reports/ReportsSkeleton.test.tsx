import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { ReportsSkeleton } from './ReportsSkeleton';
import { ReportsRouteSkeleton } from './ReportsRouteSkeleton';

const club = vi.hoisted(() => ({ current: { selectedClubId: '', role: 'viewer' } }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => club.current }));

function render(view?: 'writeOffs'): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReportsSkeleton view={view} />
    </NextIntlClientProvider>,
  );
}

/** Tall tiles (a label with a second line, and up to six lines under the figure: Game Club, each method, Bar till) in the rendered skeleton. */
function tallTiles(html: string): number {
  return html.match(/\bh-80\b/g)?.length ?? 0;
}

/** Short money tiles: the section "Money left by payment method" drew four, and it is gone. */
function shortTiles(html: string): number {
  return html.match(/rounded-xl bg-gray-100 h-16\b/g)?.length ?? 0;
}

describe('ReportsSkeleton', () => {
  it('draws the where-the-money tiles tall, and no row of method tiles under them', () => {
    const html = render();
    expect(tallTiles(html)).toBe(3);
    expect(shortTiles(html)).toBe(0);
  });

  it('draws five summary figures over the closeout, Bar sales among them', () => {
    const html = render();
    expect(html).toContain('lg:grid-cols-5');
    // Each with two lines under its figure, as "Bar money now" has.
    expect(html.match(/mt-4 h-3 w-full bg-gray-100/g)).toHaveLength(5);
    expect(html.match(/mt-2 h-3 w-3\/4 bg-gray-100/g)).toHaveLength(5);
  });

  it('draws the Write-offs tab as the owner\'s ledger: five figures with "Charged to staff", the chart row and the table', () => {
    const html = render('writeOffs');
    expect(html).toContain('lg:grid-cols-5');
    expect(html).toContain('xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]');
    // The chart grows with its card; the table has the owner's six columns.
    expect(html).toContain('min-height:280px');
    expect(html).toContain('grid-template-columns:repeat(6,');
  });

  it('draws the reserve tile and the Write-offs ledger only for an owner, and the owner\'s shape before a club is known (REP-R66)', () => {
    const route = (view?: 'writeOffs') => renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}><ReportsRouteSkeleton view={view} /></NextIntlClientProvider>,
    );
    club.current = { selectedClubId: 'club-1', role: 'owner' };
    expect(tallTiles(route())).toBe(3);
    expect(route('writeOffs')).not.toContain('h-80');
    for (const role of ['admin', 'viewer']) {
      club.current = { selectedClubId: 'club-1', role };
      expect(tallTiles(route())).toBe(2);
      // Write-offs is the owner's: anyone else gets the closeout's shape.
      expect(tallTiles(route('writeOffs'))).toBe(2);
    }
    club.current = { selectedClubId: '', role: 'viewer' };
    expect(tallTiles(route())).toBe(3);
  });
});
