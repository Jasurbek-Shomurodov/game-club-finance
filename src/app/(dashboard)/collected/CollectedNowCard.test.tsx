import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { collectedHeldNow, type CollectedMoneyMove } from '@/lib/calculations/collectedMoney';
import { CollectedNowCard } from './CollectedNowCard';
import { CollectedSkeleton } from './CollectedSkeleton';

const move = (values: Partial<CollectedMoneyMove>): CollectedMoneyMove => ({
  kind: 'collect',
  id: 'r1',
  date: '2026-12-03',
  method: 'cash',
  amount: 0,
  comment: null,
  createdBy: 'u1',
  createdAt: '2026-12-03T10:00:00Z',
  ...values,
});

const held = collectedHeldNow([
  move({ id: 'r1', method: 'cash', amount: 2_000_000 }),
  move({ id: 'r1', method: 'terminal', amount: 800_000 }),
  move({ id: 'r1', method: 'bar', amount: 650_000 }),
  move({ kind: 'expense', id: 'e1', date: '2026-12-04', method: 'cash', amount: -500_000 }),
], '2026-12-28');

function render(loading = false) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CollectedNowCard
        loading={loading}
        title="With the collector now"
        description="Today"
        totalLabel="In total"
        barLabel="Bar"
        held={held}
        methods={['cash', 'terminal']}
        methodLabel={(method) => (method === 'cash' ? 'Cash' : 'Terminal')}
        actions={<button type="button">Pay an expense</button>}
        onOpenLedger={() => undefined}
      />
    </NextIntlClientProvider>,
  );
}

describe('CollectedNowCard', () => {
  it('shows what the collector holds in total and per method, every tile opening the ledger', () => {
    const html = render();
    expect(html).toContain('With the collector now');
    expect(html).toContain('Pay an expense');
    // 2 000 000 + 800 000 collected, 500 000 of the cash paid out.
    expect(html).toContain('2 300 000');
    expect(html).toContain('1 500 000');
    expect(html).toContain('800 000');
    // The bar's own tile, never inside the Game Club total.
    expect(html).toContain('650 000');
    expect(html).not.toContain('2 950 000');
    // The total, both methods and the bar are buttons, besides the heading's.
    expect(html.match(/<button[^>]*type="button"/g)?.length).toBe(5);
  });

  it('marks the total with the collected pile\'s green icon and the bar tile with the bar\'s orange', () => {
    const html = render();
    expect(html.match(/<svg[^>]*class="[^"]*text-success-600/g)?.length).toBe(1);
    expect(html.match(/<svg[^>]*class="[^"]*text-orange-600/g)?.length).toBe(1);
    // Held figures keep the warning tone.
    expect(html).toContain('text-warning-600');
  });

  it('draws tiles in the same grid while loading', () => {
    const html = render(true);
    expect(html).not.toContain('2 300 000');
    expect(html).toContain('class="skeleton ');
  });
});

describe('CollectedSkeleton', () => {
  it("draws the held-now card, then the bar's, above the period", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={messages}><CollectedSkeleton /></NextIntlClientProvider>,
    );
    // Five held-now tiles (the total, three methods and the bar) and the bar's five for the period, then the period's four totals.
    expect(html.match(/\bh-16\b/g)?.length).toBe(10);
  });
});
