import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { ReportsSkeleton } from './ReportsSkeleton';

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
  });

  it('draws the Write-offs tab as the owner\'s ledger: five figures with "Charged to staff", the chart row and the table', () => {
    const html = render('writeOffs');
    expect(html).toContain('lg:grid-cols-5');
    expect(html).toContain('xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]');
  });
});
