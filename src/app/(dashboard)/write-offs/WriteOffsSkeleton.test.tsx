import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';

const club = vi.hoisted(() => ({ current: { selectedClubId: '', role: 'viewer' } }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => club.current }));

const render = (node: ReactNode) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>,
);
/** The ledger figures: MetricGridSkeleton draws each as one card. */
const figures = (html: string) => (html.match(/class="rounded-2xl border border-gray-200 bg-surface p-5 shadow-card"/g) ?? []).length;

describe('WriteOffsRouteSkeleton', () => {
  it('has the fifth figure, Charged to staff, for an owner only, and for the owner\'s shape before a club is known', async () => {
    const { WriteOffsRouteSkeleton } = await import('./WriteOffsRouteSkeleton');
    club.current = { selectedClubId: 'club-1', role: 'owner' };
    let html = render(<WriteOffsRouteSkeleton />);
    expect(figures(html)).toBe(5);
    expect(html).toContain('lg:grid-cols-5');
    for (const role of ['admin', 'viewer']) {
      club.current = { selectedClubId: 'club-1', role };
      html = render(<WriteOffsRouteSkeleton />);
      expect(figures(html)).toBe(4);
      expect(html).toContain('lg:grid-cols-4');
    }
    club.current = { selectedClubId: '', role: 'viewer' };
    expect(figures(render(<WriteOffsRouteSkeleton />))).toBe(5);
  });
});
