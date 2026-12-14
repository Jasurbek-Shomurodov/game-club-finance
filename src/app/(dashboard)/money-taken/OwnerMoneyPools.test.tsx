import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { OwnerMoneyPools, OwnerMoneyPoolsSkeleton, type CollectedPool, type ProfitPool, type ReservePool } from './OwnerMoneyPools';

const profit: ProfitPool = {
  leftToTake: 1_500_000,
  earned: 4_000_000,
  withdrawn: 2_000_000,
  withdrawnShare: 0.5,
  shares: { game_club: 0.8, bar: 0.2 },
  outsideCollected: true,
  collectedError: null,
};
const collected: CollectedPool = {
  status: 'ready',
  held: { game_club: 700_000, bar: 90_000 },
  showBar: true,
  taken: { game_club: 400_000, bar: 30_000 },
  heldOn: null,
  href: '/collected?from=2026-12-01&to=2026-12-31',
};
const reserve: ReservePool = { sums: 2_600_000, dollars: 80, taken: 200_000 };

function render(props: { collected?: CollectedPool | null; reserve?: ReservePool | null; loading?: boolean; profit?: Partial<ProfitPool> }) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <OwnerMoneyPools
          loading={props.loading ?? false}
          monthLabel="December 2026"
          profit={{ ...profit, ...props.profit }}
          collected={props.collected === undefined ? collected : props.collected}
          reserve={props.reserve === undefined ? reserve : props.reserve}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

const amount = (value: number) => formatCurrency(value);

describe('OwnerMoneyPools', () => {
  it('shows the three places money sits side by side, each with its own figures and never a total of them', () => {
    const html = render({});
    for (const name of ['Month profit', 'Collected money', 'Reserve']) expect(html).toContain(`aria-label="${name}"`);
    // Month profit: left to take, earned and withdrawn with its share.
    for (const value of [1_500_000, 4_000_000, 2_000_000]) expect(html).toContain(amount(value));
    expect(html).toContain('Withdrawn · 50%');
    // Collected money: the Game Club and the bar apart, and what the owner took from each this month.
    for (const value of [700_000, 90_000]) expect(html).toContain(amount(value));
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(400_000)}`);
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(30_000)}`);
    // The reserve: its UZS and USD accounts and the month's withdrawals from it.
    expect(html).toContain(amount(2_600_000));
    expect(html).toContain('$80');
    expect(html).toContain(`Taken by the owner in December 2026: ${amount(200_000)}`);
    // No figure adds the pools or the two sides of collected money together.
    for (const sum of [
      1_500_000 + 700_000 + 90_000 + 2_600_000,
      1_500_000 + 700_000 + 2_600_000,
      1_500_000 + 2_600_000,
      700_000 + 90_000,
      400_000 + 30_000,
    ]) expect(html).not.toContain(amount(sum));
  });

  it('links each figure to what is behind it', () => {
    const html = render({});
    expect(html).toContain('href="/money-taken/history"');
    expect(html.match(/href="\/collected\?from=2026-12-01&amp;to=2026-12-31"/g)).toHaveLength(2);
    expect(html).toContain('href="/reserve?view=history"');
    expect(html).toContain('href="/reserve"');
  });

  it('leaves the reserve out for anyone but the owner and collected money out for whoever cannot open it', () => {
    const html = render({ reserve: null, collected: null });
    expect(html).toContain('aria-label="Month profit"');
    expect(html).not.toContain('aria-label="Reserve"');
    expect(html).not.toContain('aria-label="Collected money"');
    expect(html).not.toContain('/reserve');
    expect(html).not.toContain('/collected');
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

  it('says which day a past month\'s collected money is for', () => {
    // What is held at the month's end is what a withdrawal for that month can still take.
    expect(render({ collected: { ...collected, heldOn: { date: '30 Nov 2026', month: 'November 2026' } } }))
      .toContain('At the end of 30 Nov 2026 · can still be taken for November 2026');
    expect(render({})).toContain('Held now');
  });

  it('keeps the row\'s shape while loading', () => {
    const html = render({ loading: true });
    expect(html).not.toContain(amount(2_600_000));
    expect(html).not.toContain(amount(1_500_000));
    expect(renderToStaticMarkup(<OwnerMoneyPoolsSkeleton />)).toContain('lg:grid-cols-3');
    expect(renderToStaticMarkup(<OwnerMoneyPoolsSkeleton reserve={false} />)).toContain('lg:grid-cols-2');
  });

  it('says month profit is money not yet collected, and keeps the old subtitle where there is no collected money', () => {
    expect(render({})).toContain('Not yet collected · left to take in December 2026');
    const before = render({ profit: { outsideCollected: false } });
    expect(before).toContain('Left to take · December 2026');
    expect(before).not.toContain('Not yet collected');
  });

  it('never shows month profit with collected money still in it while collected money is unknown', () => {
    const waiting = render({ collected: { status: 'loading' }, profit: { leftToTake: null } });
    expect(waiting).not.toContain(amount(1_500_000));
    expect(waiting).toContain(amount(4_000_000));
    // A failed read offers a retry in the card; when the Collected money card already does, a dash.
    const failedHidden = render({ collected: null, profit: { leftToTake: null, collectedError: { retrying: false, onRetry: () => undefined } } });
    expect(failedHidden).toContain('Could not load collected money.');
    expect(failedHidden).not.toContain(amount(1_500_000));
    const failedBoth = render({ collected: { status: 'error', retrying: false, onRetry: () => undefined }, profit: { leftToTake: null, collectedError: { retrying: false, onRetry: () => undefined } } });
    expect(failedBoth.match(/Could not load collected money\./g)).toHaveLength(1);
  });
});
