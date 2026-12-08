import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { ReportTotals } from './ReportTotals';

const render = (figures: Parameters<typeof ReportTotals>[0]['figures']) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>
    <ReportTotals figures={figures} currency="UZS" />
  </NextIntlClientProvider>,
);

/** The figure line of the one card rendered (the value paragraph after the label). */
const figureClass = (html: string) => html.match(/<p class="mt-2 ([^"]*)"/)?.[1] ?? '';

describe('ReportTotals', () => {
  it('draws income in ink with the business on the icon tile', () => {
    const club = render({ gameClubIncome: { label: 'Game club income', amount: 1_000 } });
    expect(figureClass(club)).toContain('text-gray-950');
    expect(club).toContain('bg-accent-50 text-accent-600');
    const bar = render({ barSales: { label: 'Bar sales', amount: 1_000 } });
    expect(figureClass(bar)).toContain('text-gray-950');
    expect(bar).toContain('bg-orange-50 text-orange-600');
  });

  it('keeps profit green or red and money out red', () => {
    expect(figureClass(render({ gameClubProfit: { label: 'Profit', amount: 500 } }))).toContain('text-success-600');
    expect(figureClass(render({ barProfit: { label: 'Profit', amount: -500 } }))).toContain('text-danger-600');
    expect(figureClass(render({ gameClubExpenses: { label: 'Expenses', amount: 500 } }))).toContain('text-danger-600');
  });
});
