import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import type { BarTillFlows } from '@/lib/calculations/barTillBreakdown';
import { formatCurrency } from '@/lib/formatters';
import { BarTillBreakdownView, type BarTillBreakdownViewProps } from './BarTillBreakdownModal';

const square: BarTillFlows = {
  sales: 82_480_000,
  purchases: 66_527_438.79,
  purchasesUncounted: 0,
  expenses: 5_182_900,
  reserve: 0,
  withdrawals: 4_528_547,
  collected: 0,
  countedThrough: '2026-12-11',
};

const periodHref = '/bar-money-details?from=2026-12-01&to=2026-12-31';

function render(overrides: Partial<BarTillBreakdownViewProps> = {}): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <BarTillBreakdownView
        loading={false}
        failed={false}
        onRetry={() => {}}
        flows={square}
        till={6_241_114}
        today="2026-12-12"
        periodLabel="December 2026"
        periodLeft={-1_988_374}
        periodHref={periodHref}
        {...overrides}
      />
    </NextIntlClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('BarTillBreakdownView', () => {
  it('lists how the bar till is made, ending in the card\'s figure', () => {
    const shown = text(render());
    const order = ['Bar sales', 'Stock bought from bar cash', 'Bar expenses', 'Taken by the owner before', 'In the bar till now']
      .map((label) => shown.indexOf(label));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(shown).toContain(`+${formatCurrency(82_480_000)}`);
    expect(shown).toContain(formatCurrency(-66_527_439));
    expect(shown).toContain(formatCurrency(6_241_114));
    // Zero lines are left out, and the flows explain the whole figure.
    expect(shown).not.toContain('Put into the reserve');
    expect(shown).not.toContain('Collected from the bar');
    expect(shown).not.toContain('Adjustment');
  });

  it('links the picked period\'s own bar money left to its bar money details while its bridge is unknown', () => {
    const html = render();
    expect(html).toContain(`href="${periodHref.replace(/&/g, '&amp;')}"`);
    expect(text(html)).toContain(`Bar left for December 2026: ${formatCurrency(-1_988_374)}`);
    expect(text(html)).not.toContain('From profit to money left');
    // No collected line, no link to collected money.
    expect(html).not.toContain('href="/collected');
  });

  it('shows the period from its profit to the money left the card shows, the last line opening its details', () => {
    const html = render({
      periodLeft: 1_589_862,
      bridge: [
        { key: 'profit', amount: 3_273_611 },
        { key: 'stockNotSold', amount: -1_683_749 },
        { key: 'moneyLeft', amount: 1_589_862 },
      ],
      bridgeLinks: { stockNotSold: '/stock-purchase?period=range&from=2026-12-01&to=2026-12-31' },
    });
    const shown = text(html);
    const order = ['From profit to money left', 'Bar profit', 'Stock bought, not sold yet', 'Bar left for December 2026']
      .map((label) => shown.indexOf(label));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(shown).toContain(formatCurrency(3_273_611));
    expect(shown).toContain(formatCurrency(-1_683_749));
    expect(shown).toContain(formatCurrency(1_589_862));
    expect(html).toContain(`href="${periodHref.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('href="/stock-purchase?period=range&amp;from=2026-12-01&amp;to=2026-12-31"');
    // The bridge's last line is the period link; no second button repeats it.
    expect(shown).not.toContain(`Bar left for December 2026: ${formatCurrency(1_589_862)}`);
  });

  it('starts with the period from its bar left to the card\'s till, above the since-July list', () => {
    const html = render({
      periodLeft: 1_589_862,
      tillBridge: [
        { key: 'carriedIn', amount: 6_151_252, date: '2026-12-01' },
        { key: 'periodLeft', amount: 1_589_862 },
        { key: 'collected', amount: -1_500_000 },
        { key: 'tillNow', amount: 6_241_114 },
      ],
      tillBridgeLinks: { collected: '/collected?from=2026-12-01&to=2026-12-31' },
    });
    const shown = text(html);
    const order = [
      'From bar left for December 2026 to the till now',
      'In the till before 1 December 2026',
      'Bar left for December 2026',
      'Collected from the bar till',
      'Since 1 July 2026',
      'Bar sales',
    ].map((label) => shown.indexOf(label));
    expect(order.every((index) => index >= 0), shown).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    // Its period line opens the period's bar money details; collected its ledger.
    expect(html).toContain(`href="${periodHref.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('href="/collected?from=2026-12-01&amp;to=2026-12-31"');
  });

  it("names the owner's withdrawals in the bridge to the till only for a member who may open Owner Profit", () => {
    const tillBridge = [
      { key: 'periodLeft' as const, amount: 1_589_862 },
      { key: 'withdrawals' as const, amount: -200_000 },
      { key: 'tillNow' as const, amount: 1_389_862 },
    ];
    const bridgeText = (html: string) => text(html).split('Since 1 July 2026')[0];
    const member = bridgeText(render({ periodLeft: 1_589_862, till: 1_389_862, tillBridge, tillBridgeLinks: { withdrawals: '/money-taken' } }));
    expect(member).toContain('Other money taken from the till');
    expect(member).not.toContain('Taken by the owner from the till');
    const ownerHtml = render({ periodLeft: 1_589_862, till: 1_389_862, tillBridge, tillBridgeLinks: { withdrawals: '/money-taken' }, ownerWithdrawals: true });
    expect(bridgeText(ownerHtml)).toContain('Taken by the owner from the till');
    expect(ownerHtml).toContain('href="/money-taken"');
  });

  it('leaves the bridge to the till out when it does not end in the card\'s figure (the till moved since)', () => {
    const shown = text(render({
      tillBridge: [{ key: 'periodLeft', amount: 1_589_862 }, { key: 'tillNow', amount: 6_000_000 }],
    }));
    expect(shown).not.toContain('to the till now');
    expect(shown).not.toContain('Since 1 July 2026');
  });

  it('holds the bridge\'s place while it loads', () => {
    const shown = text(render({ bridgeLoading: true }));
    expect(shown).not.toContain('Bar left for December 2026');
  });

  it('adds back stock bought after the last count and links collected money when some was collected', () => {
    const html = render({ flows: { ...square, purchasesUncounted: 7_000, collected: 100_000 }, till: 6_148_114 });
    const shown = text(html);
    expect(shown).toContain('Bought after the last stock count');
    expect(shown).toContain(`+${formatCurrency(7_000)}`);
    expect(shown).toContain('Collected from the bar');
    expect(html).toContain('href="/collected?from=2026-07-01&amp;to=2026-12-12"');
  });

  it('shows the difference the flows do not explain', () => {
    expect(text(render({ till: 6_000_000 }))).toContain(`Adjustment: never below zero, capped by later days ${formatCurrency(-241_114)}`);
  });

  it('keeps the period link when the breakdown is unavailable or failed', () => {
    const unavailable = render({ flows: null });
    expect(text(unavailable)).toContain('The breakdown isn’t available yet.');
    expect(unavailable).toContain('href="/bar-money-details');
    const failed = render({ failed: true });
    expect(text(failed)).toContain('Couldn’t load what the bar till is made of.');
    expect(failed).toContain('href="/bar-money-details');
    expect(text(failed)).not.toContain('In the bar till now');
  });

  it('shows skeleton rows while loading', () => {
    const html = render({ loading: true });
    expect(html).toContain('aria-busy="true"');
    expect(text(html)).not.toContain('Bar sales');
  });
});
