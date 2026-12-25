import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import uz from '@/messages/uz.json';
import type { BarBridgeLine } from '@/lib/calculations/barSummary';
import type { BarTillBridgeLine } from '@/lib/calculations/barTillBridge';
import { formatCurrency } from '@/lib/formatters';
import { BarLeftView, type BarLeftViewProps } from './BarLeftModal';

const bridge: BarBridgeLine[] = [
  { key: 'profit', amount: 3_273_611 },
  { key: 'stockNotSold', amount: -1_683_749 },
  { key: 'moneyLeft', amount: 1_589_862 },
];
const tillBridge: BarTillBridgeLine[] = [
  { key: 'periodLeft', amount: 1_589_862 },
  { key: 'withdrawals', amount: -200_000 },
  { key: 'collected', amount: -500_000 },
  { key: 'tillNow', amount: 889_862 },
];
const details = '/bar-money-details?from=2026-12-01&to=2026-12-31';
const reports = '/reports?from=2026-12-01&to=2026-12-31';
const links: Partial<BarLeftViewProps> = {
  bridgeLinks: { profit: '/financial-analysis?month=2026-12', moneyLeft: details },
  tillLinks: { periodLeft: details, withdrawals: '/money-taken', tillNow: reports },
  ownerWithdrawals: true,
};

const render = (props: Partial<BarLeftViewProps> = {}, messages: typeof en = en, locale = 'en', period = 'December 2026') => renderToStaticMarkup(
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Tashkent">
    <BarLeftView bridge={bridge} period={period} tillNow={889_862} tillBridge={tillBridge} {...props} />
  </NextIntlClientProvider>,
);
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, '&'));

describe('BarLeftView', () => {
  it('shows both lists in order, each with its "?" and its lines\' links', () => {
    const html = render(links);
    const shown = text(html);
    const first = shown.indexOf('From profit to money left');
    const second = shown.indexOf('From bar left for December 2026 to the till now');
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThan(first);
    expect(html).toContain('aria-label="About From profit to money left"');
    expect(html).toContain('aria-label="About From bar left for December 2026 to the till now"');
    // Money left opens the bar money details in both lists, the till now Reports.
    expect(hrefs(html)).toEqual(['/financial-analysis?month=2026-12', details, details, '/money-taken', reports]);
    expect(shown).toContain('Taken by the owner from the till');
    expect(shown).toContain(formatCurrency(889_862));
  });

  it('shows only the first list for a past month', () => {
    const html = render({ ...links, tillNow: null, tillBridge: null });
    expect(text(html)).toContain('From profit to money left');
    expect(text(html)).not.toContain('till');
    expect(html).not.toContain('role="status"');
    expect(hrefs(html)).toEqual(['/financial-analysis?month=2026-12', details]);
  });

  it('keeps the second list\'s place while it loads', () => {
    const html = render({ ...links, tillBridge: null, tillLoading: true });
    expect(text(html)).toContain('From profit to money left');
    expect(html).toContain('role="status"');
    expect((html.match(/h-3 w-40 max-w-\[60%\] bg-gray-100/g) ?? []).length).toBe(4);
    expect(text(html)).not.toContain('In the bar till now');
  });

  it('shows the till alone, opening Reports, when its list is unknown', () => {
    const html = render({ ...links, tillBridge: null });
    expect(text(html)).not.toContain('to the till now');
    expect(text(html)).toContain(`In the bar till now ${formatCurrency(889_862)} UZS`);
    expect(hrefs(html).at(-1)).toBe(reports);
    expect(hrefs(render({ tillBridge: null }))).toEqual([]);
  });

  it('is plain for a member who may open none of the pages, the owner\'s withdrawals unnamed', () => {
    const html = render();
    expect(hrefs(html)).toEqual([]);
    expect(text(html)).toContain('Other money taken from the till');
    expect(text(html)).not.toContain('Taken by the owner');
    expect(text(html)).toContain(formatCurrency(-200_000));
  });

  it('reads in Uzbek', () => {
    const shown = text(render(links, uz as unknown as typeof en, 'uz', 'dekabr 2026')).replace(/&#x27;/g, "'");
    expect(shown).toContain(uz.bar.bridge.title);
    expect(shown).toContain(uz.bar.tillNow);
    expect(shown).not.toMatch(/\bbar\.[a-zA-Z]/);
    expect(shown).not.toContain('{period}');
  });
});
