import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentType } from 'react';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';

// Skeletons import parts of client components that read the router.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/dashboard',
  useSearchParams: () => new URLSearchParams(),
}));

const routes = import.meta.glob<{ default: ComponentType }>(['./*/loading.tsx', './*/*/loading.tsx'], { eager: true });

const render = (Loading: ComponentType) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}><Loading /></NextIntlClientProvider>,
);

describe('route loading placeholders', () => {
  const entries = Object.entries(routes);

  it('covers every admin page that has its own layout', () => {
    const names = entries.map(([path]) => path.split('/')[1]);
    expect(names).toEqual(expect.arrayContaining([
      'dashboard', 'financial-analysis', 'daily-cash', 'closing-stock', 'write-offs', 'stock-purchase', 'products',
      'promotions', 'reports', 'collected', 'daily-report', 'monthly-report', 'money-taken', 'reserve', 'debts', 'salaries',
      'team', 'history', 'settings', 'game-club-money-details', 'bar-money-details',
      'showcase', 'test-checklist', 'assistant',
    ]));
  });

  it.each(entries)('%s announces loading once and shimmers', (_path, route) => {
    const html = render(route.default);
    // One "Loading…" status for the whole page; its parts stay silent.
    expect(html).toMatch(/^<div[^>]*role="status"[^>]*aria-label="Loading/);
    expect(html).toContain('class="skeleton ');
    // The shimmer replaced the old pulse everywhere.
    expect(html).not.toContain('animate-pulse');
  });
});

// Financial Analysis' money table (FA-R42): both views' placeholders hold its skeleton, in the owner shape.
describe('Financial Analysis placeholders', () => {
  it('start the monthly body and the overall Overview with the money table', async () => {
    const { FinancialAnalysisSkeleton, AnalysisBodySkeleton } = await import('./financial-analysis/FinancialAnalysisSkeleton');
    const headings = (html: string) => html.match(/data-skeleton="glance-heading"/g)?.length ?? 0;
    expect(headings(render(() => <FinancialAnalysisSkeleton />))).toBe(3);
    expect(headings(render(() => <FinancialAnalysisSkeleton view="overall" />))).toBe(3);
    // In the page, a member without owner money gets the table without its owner group.
    expect(headings(render(() => <AnalysisBodySkeleton withOwner={false} />))).toBe(2);
  });
});
