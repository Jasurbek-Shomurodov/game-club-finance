import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { OwnerMoneyPools, OwnerMoneyPoolsSkeleton, type CollectedPool, type ReservePool } from './OwnerMoneyPools';

const collected: CollectedPool = {
  status: 'ready',
  held: { game_club: 700_000, bar: 90_000 },
  showBar: true,
  taken: { game_club: 400_000, bar: 30_000 },
  heldOn: null,
  href: '/collected?from=2026-12-01&to=2026-12-31',
};
const reserve: ReservePool = { sums: 2_600_000, dollars: 80, taken: 200_000 };

function render(props: { collected?: CollectedPool | null; reserve?: ReservePool | null; loading?: boolean }) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <OwnerMoneyPools
          loading={props.loading ?? false}
          monthLabel="December 2026"
          collected={props.collected === undefined ? collected : props.collected}
          reserve={props.reserve === undefined ? reserve : props.reserve}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

const amount = (value: number) => formatCurrency(value);

describe('OwnerMoneyPools', () => {
  it('shows where the money is now as four tiles, each with its own figure and never a total of them', () => {
    const html = render({});
    expect(html).toContain('Where the money is now');
    for (const name of ['Collected money', 'Reserve']) expect(html).toContain(`aria-label="${name}"`);
    // Month profit is the month card above, not one of these places.
    expect(html).not.toContain('aria-label="Month profit"');
    // Collected money: the Game Club and the bar apart, and what the owner took from each this month.
    for (const value of [700_000, 90_000]) expect(html).toContain(amount(value));
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(400_000)}`);
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(30_000)}`);
    // The reserve: its UZS and USD accounts and the month's withdrawals from it.
    expect(html).toContain(amount(2_600_000));
    expect(html).toContain('$80');
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(200_000)}`);
    // No figure adds the places or the two sides of collected money together.
    for (const sum of [700_000 + 90_000 + 2_600_000, 700_000 + 2_600_000, 700_000 + 90_000, 400_000 + 30_000]) {
      expect(html).not.toContain(amount(sum));
    }
  });

  it('links each tile to what is behind it', () => {
    const html = render({});
    expect(html.match(/href="\/collected\?from=2026-12-01&amp;to=2026-12-31"/g)).toHaveLength(2);
    expect(html).toContain('href="/reserve?view=history"');
    expect(html).toContain('href="/reserve"');
  });

  it('leaves the reserve out for anyone but the owner, collected money out for whoever cannot open it, and the card out with neither', () => {
    const noReserve = render({ reserve: null });
    expect(noReserve).toContain('aria-label="Collected money"');
    expect(noReserve).not.toContain('aria-label="Reserve"');
    expect(noReserve).not.toContain('/reserve');
    expect(render({ reserve: null, collected: null })).toBe('');
  });

  it('never shows an unknown collected balance as zero, and drops what was taken before migration 218', () => {
    const loading = render({ collected: { status: 'loading' } });
    expect(loading).toContain('aria-label="Collected money"');
    expect(loading).not.toContain('/collected');
    const failed = render({ collected: { status: 'error', retrying: false, onRetry: () => undefined } });
    expect(failed).toContain('Could not load collected money.');
    expect(failed).not.toContain('/collected');
    const before218 = render({ collected: { ...collected, taken: null, showBar: false }, reserve: { ...reserve, taken: null } });
    expect(before218).not.toContain('Taken by the owner');
    // Before the bar's collected money starts there is no bar tile.
    expect(before218).not.toContain(amount(90_000));
    expect(before218).toContain(amount(700_000));
  });

  it('says which day a past month\'s collected money is for, under Collected money only', () => {
    // What is held at the month's end is what a withdrawal for that month can still take; the reserve is always today's.
    const past = render({ collected: { ...collected, heldOn: { date: '30 Nov 2026', month: 'November 2026' } } });
    const pastDay = 'At the end of 30 Nov 2026 · can still be taken for November 2026';
    expect(past.match(new RegExp(pastDay, 'g'))).toHaveLength(1);
    const collectedGroup = past.slice(past.indexOf('aria-label="Collected money"'), past.indexOf('aria-label="Reserve"'));
    const reserveGroup = past.slice(past.indexOf('aria-label="Reserve"'));
    expect(collectedGroup).toContain(pastDay);
    expect(reserveGroup).not.toContain(pastDay);
    expect(reserveGroup).toContain('Held now');
    // The card's own heading stays "Held now": it sits over the reserve's tiles too.
    const heading = past.slice(0, past.indexOf('aria-label="Collected money"'));
    expect(heading).toContain('Held now');
    expect(heading).not.toContain(pastDay);
    // The running month: every note is "Held now".
    expect(render({}).match(/Held now/g)).toHaveLength(3);
  });

  it('keeps the card\'s shape while loading', () => {
    const html = render({ loading: true });
    expect(html).not.toContain(amount(2_600_000));
    expect(html).toContain('aria-label="Reserve"');
    // One tile per row on phones, two from sm, four in a row from lg: the card and its skeleton alike.
    expect(html).toContain('grid gap-2 sm:grid-cols-2');
    expect(html).not.toMatch(/"[^"]*(?<![:\w-])grid-cols-2/);
    expect(renderToStaticMarkup(<OwnerMoneyPoolsSkeleton />)).toContain('lg:grid-cols-2');
    expect(renderToStaticMarkup(<OwnerMoneyPoolsSkeleton />)).toContain('grid gap-2 sm:grid-cols-2');
    expect(renderToStaticMarkup(<OwnerMoneyPoolsSkeleton reserve={false} />)).not.toContain('lg:grid-cols-2');
  });
});
