import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import type { BarBridgeLine } from '@/lib/calculations/barSummary';
import { formatCurrency } from '@/lib/formatters';
import { BarBridge, BarBridgeSkeleton } from './BarBridge';

const render = (node: ReactNode, messages: typeof en = en, locale = 'en') => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={messages}>{node}</NextIntlClientProvider>,
);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** The owner's December: profit, the stock bought and not sold yet, money left. */
const december: BarBridgeLine[] = [
  { key: 'profit', amount: 3_273_611 },
  { key: 'stockNotSold', amount: -1_683_749 },
  { key: 'moneyLeft', amount: 1_589_862 },
];

describe('BarBridge', () => {
  it('goes from bar profit to the money left shown beside it, in order', () => {
    const shown = text(render(<BarBridge lines={december} period="December 2026" />));
    const order = ['From profit to money left', 'Bar profit', 'Stock bought, not sold yet', 'Bar left for December 2026']
      .map((label) => shown.indexOf(label));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(shown).toContain(formatCurrency(3_273_611));
    // A line on the way is signed; the figures at the ends are as they are.
    expect(shown).toContain(formatCurrency(-1_683_749));
    expect(shown).not.toContain(`+${formatCurrency(1_589_862)}`);
    expect(shown).toContain(formatCurrency(1_589_862));
  });

  it('opens the records behind a line that has them and leaves the rest plain', () => {
    const html = render(<BarBridge lines={december} period="December 2026" links={{ stockNotSold: '/stock-purchase?period=range&from=2026-12-01&to=2026-12-31' }} />);
    expect(html).toContain('href="/stock-purchase?period=range&amp;from=2026-12-01&amp;to=2026-12-31"');
    expect((html.match(/<a /g) ?? []).length).toBe(1);
  });

  it('names every line the plan names, in every language', () => {
    const every: BarBridgeLine[] = [
      { key: 'profit', amount: 100 },
      { key: 'stockNotSold', amount: -10 },
      { key: 'soldFromEarlierStock', amount: 20 },
      { key: 'reservePaidExpenses', amount: 5 },
      { key: 'collectedPaid', amount: 3 },
      { key: 'reserveNet', amount: -8 },
      { key: 'moneyLeft', amount: 110 },
    ];
    for (const [messages, locale] of [[en, 'en'], [ru, 'ru'], [uz, 'uz']] as const) {
      const shown = text(render(<BarBridge lines={every} period="X" />, messages as typeof en, locale));
      for (const key of ['stockNotSold', 'soldFromEarlierStock', 'reservePaidExpenses', 'collectedPaid', 'reserveNet'] as const) {
        expect(shown).toContain(messages.bar.bridge[key]);
      }
      expect(shown).toContain(messages.bar.profit);
    }
  });

  it('starts the last line with a capital where the language puts the period first', () => {
    const shown = text(render(<BarBridge lines={december} period="dekabr 2026" />, uz as typeof en, 'uz'));
    expect(shown).toContain('Dekabr 2026 uchun bar qoldig‘i');
    expect(shown).not.toContain('dekabr 2026 uchun');
  });

  it('has a loading shape with one row per usual line', () => {
    const html = render(<BarBridgeSkeleton />);
    expect(html).toContain('aria-hidden="true"');
    expect((html.match(/max-w-\[60%\]/g) ?? []).length).toBe(3);
  });
});
