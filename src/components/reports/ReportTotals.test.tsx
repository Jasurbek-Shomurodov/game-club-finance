import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { ChargedToStaffRow, SalaryRepaidShortagesRow } from '@/components/bar/ShortageChargeRows';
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

  it('names shortages charged to staff and repaid from salary under their figures, each its own link (DR-R33, DR-R34)', () => {
    const html = render({
      costOfGoodsSold: { label: 'Cost of goods', amount: 75_000, href: '/financial-analysis', rows: <ChargedToStaffRow amount={25_000} href="/write-offs" /> },
      barExpenses: { label: 'Bar expenses', amount: 10_000, rows: <SalaryRepaidShortagesRow amount={15_000} href="/salaries/history" /> },
    });
    expect(html).toContain('Charged to staff (shortages)');
    expect(html).toContain('−25 000');
    expect(html).toContain('Repaid from salary (shortages) · no cash');
    expect(html).toContain('15 000');
    expect(html).toContain('href="/write-offs"');
    expect(html).toContain('href="/salaries/history"');
    // No link holds another: the figure's own link closes before the rows begin.
    expect(html).not.toMatch(/<a[^>]*href="\/financial-analysis"(?:(?!<\/a>)[\s\S])*href="\/write-offs"/);
  });

  it('draws nothing for a zero shortage line', () => {
    const html = render({ costOfGoodsSold: { label: 'Cost of goods', amount: 75_000, rows: <ChargedToStaffRow amount={0} href="/write-offs" /> } });
    expect(html).not.toContain('Charged to staff');
    expect(html).not.toContain('/write-offs');
  });
});
