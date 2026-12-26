import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { buildBarSummary } from '@/lib/calculations/barSummary';
import { barPeriodLinks } from '@/lib/detailLinks';
import type { ClubBarSummary } from '@/lib/usecases/bar';
import { CollectedBarCard } from './CollectedBarCard';

const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };
const NOTE = 'Closing a day collects that day’s bar cash.';

/** The owner's December (docs/plans/bar-period-on-collected.md), 50 000 of its expenses paid by the reserve. */
const december: ClubBarSummary = {
  period: buildBarSummary({
    stockRows: [{ bar_income: 12_496_000, bar_cost: 7_000_000 }],
    purchaseRows: [{ date: '2026-12-03', quantity: 1, cost_price: 8_450_752 }],
    expenseRows: [
      { amount: 547_900, payment_source: 'bar' },
      { amount: 50_000, payment_source: 'bar', paid_from_reserve: true },
    ],
    shortageSalaryRows: [],
  }),
  taken: 0,
  tillNow: 12_633_836,
  tillBridge: null,
};
const nothing: ClubBarSummary = { period: buildBarSummary({ shortageSalaryRows: [] }), taken: 0, tillNow: null, tillBridge: null };

function render(props: { summary?: ClubBarSummary | null; loading?: boolean; failed?: boolean; canOpen?: (path: string) => boolean } = {}) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CollectedBarCard
        loading={props.loading ?? false}
        failed={props.failed ?? false}
        onRetry={() => undefined}
        summary={props.summary === undefined ? december : props.summary}
        title="Bar for December 2026"
        links={barPeriodLinks(DECEMBER, props.canOpen ?? (() => true))}
        onOpenLedger={() => undefined}
      />
    </NextIntlClientProvider>,
  );
}

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replaceAll('&amp;', '&'));

describe('CollectedBarCard', () => {
  it("shows the bar's sales, stock bought, every bar expense, what was taken and the till now, each opening its records", () => {
    const html = render({ summary: { ...december, taken: 1_500_000 } });
    for (const text of [
      'Bar for December 2026', 'Bar sales', '12 496 000', 'Bar purchases', '8 450 752',
      // The expense the reserve paid counts too, as on Reports.
      'Bar expenses', '597 900', 'Taken by the collector', '1 500 000', 'In the bar till now', '12 633 836',
    ]) expect(html).toContain(text);
    expect(hrefs(html)).toEqual([
      '/bar-money-details?from=2026-12-01&to=2026-12-31',
      '/bar-money-details?from=2026-12-01&to=2026-12-31',
      '/reports?from=2026-12-01&to=2026-12-31&category=expense&source=bar',
      '/reports?from=2026-12-01&to=2026-12-31',
    ]);
    // What was taken opens the ledger on the page.
    expect(html.match(/<button/g)?.length).toBe(1);
    expect(html).not.toContain(NOTE);
  });

  it('says closing a day takes the cash while nothing was taken and the till holds money, and leaves the zero plain', () => {
    const html = render();
    expect(html).toContain(NOTE);
    expect(html).not.toContain('<button');
    expect(render({ summary: { ...december, tillNow: 0 } })).not.toContain(NOTE);
    expect(render({ summary: { ...december, tillNow: null } })).not.toContain(NOTE);
  });

  it('shows what was taken as unknown, never 0, when it could not be read', () => {
    const html = render({ summary: { ...december, taken: null } });
    expect(html).toContain('—');
    expect(html).not.toContain(NOTE);
    expect(html).not.toContain('<button');
  });

  it('hides the till tile when the till is unknown', () => {
    const html = render({ summary: { ...december, tillNow: null } });
    expect(html).not.toContain('In the bar till now');
    expect(html).toContain('12 496 000');
  });

  it('leaves a figure plain when the member may not open its page', () => {
    expect(hrefs(render({ canOpen: (path) => path === '/reports' }))).toEqual([
      '/reports?from=2026-12-01&to=2026-12-31&category=expense&source=bar',
      '/reports?from=2026-12-01&to=2026-12-31',
    ]);
  });

  it('is not shown for a club with nothing of the bar, and is when only the till or an unknown remains', () => {
    expect(render({ summary: nothing })).toBe('');
    expect(render({ summary: { ...nothing, tillNow: 0 } })).toBe('');
    expect(render({ summary: { ...nothing, tillNow: 5_000 } })).toContain('5 000');
    expect(render({ summary: { ...nothing, taken: null } })).not.toBe('');
  });

  it('draws five tiles while loading and its own retry after a failed load, with no figures', () => {
    const loading = render({ loading: true, summary: null });
    expect(loading.match(/\bh-16\b/g)?.length).toBe(5);
    const failed = render({ failed: true });
    expect(failed).toContain('Bar for December 2026');
    expect(failed).toContain(messages.common.retry);
    expect(failed).not.toContain('12 496 000');
  });
});
