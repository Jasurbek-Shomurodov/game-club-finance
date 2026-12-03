import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { ReportsSkeleton } from './ReportsSkeleton';

function render(): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ReportsSkeleton />
    </NextIntlClientProvider>,
  );
}

/** Tall tiles (a label with a second line, and the admin's Game Club and Bar lines) in the rendered skeleton. */
function tallTiles(html: string): number {
  return html.match(/\bh-32\b/g)?.length ?? 0;
}

describe('ReportsSkeleton', () => {
  it('draws the where-the-money tiles tall and the money-left tiles short, as every period has them', () => {
    expect(tallTiles(render())).toBe(3);
  });
});
