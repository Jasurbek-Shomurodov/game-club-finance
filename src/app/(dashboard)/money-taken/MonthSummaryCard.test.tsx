import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { MonthSummaryCard, MonthSummaryCardSkeleton, type ProfitPool, type ProfitSide } from './MonthSummaryCard';

const profit: ProfitPool = {
  leftToTake: 330_000,
  earned: 2_698_000,
  withdrawn: 1_380_000,
  withdrawnShare: 0.51,
  shares: { game_club: 0.85, bar: 0.15 },
  outsideCollected: true,
  collectedError: null,
};
const gameClub: ProfitSide = {
  source: 'game_club',
  available: 280_000,
  availablePending: false,
  collected: 1_000_000,
  earned: 2_650_000,
  withdrawn: 1_370_000,
  withdrawnShare: 0.52,
  reserved: 0,
  lost: null,
  writeOffs: null,
  carried: null,
  playstation: { withdrawable: 250_000, withdrawn: 0, earned: 250_000 },
};
const bar: ProfitSide = {
  source: 'bar',
  available: 51_000,
  availablePending: false,
  collected: null,
  earned: 48_000 + 12_000,
  withdrawn: 10_000,
  withdrawnShare: 0.17,
  reserved: 0,
  lost: null,
  writeOffs: 7_000,
  carried: null,
  playstation: null,
};
const collectedHref = '/collected?from=2026-12-01&to=2026-12-31';
const sideHref = (source: string) => `/money-details?source=${source}`;

function render(options: {
  sides?: ProfitSide[];
  profit?: Partial<ProfitPool>;
  collectedHref?: string | null;
  loading?: boolean;
  collectedRetryElsewhere?: boolean;
  methods?: string | null;
  owner?: boolean;
} = {}) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <MonthSummaryCard
          loading={options.loading ?? false}
          monthLabel="December 2026"
          profit={{ ...profit, ...options.profit }}
          collectedRetryElsewhere={options.collectedRetryElsewhere ?? false}
          sides={options.sides ?? [gameClub, bar]}
          sideHref={sideHref}
          collectedHref={options.collectedHref === undefined ? collectedHref : options.collectedHref}
          carriedCell={(amount) => <span>{formatCurrency(amount)}</span>}
          methods={options.methods === undefined ? <table aria-label="By payment method" /> : options.methods}
          onWithdraw={options.owner === false ? null : () => undefined}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

const amount = (value: number) => formatCurrency(value);
const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, '&'));

describe('MonthSummaryCard', () => {
  it('shows both sides\' left to take once, its split, earned and withdrawn, and each side apart', () => {
    const html = render();
    expect(html).toContain('aria-label="Month profit"');
    expect(html).toContain('Not yet collected · left to take in December 2026');
    for (const value of [330_000, 2_698_000, 1_380_000, 280_000, 51_000]) expect(html).toContain(amount(value));
    expect(html.match(new RegExp(amount(330_000), 'g'))).toHaveLength(1);
    expect(html).toContain('aria-label="Game Club"');
    expect(html).toContain('aria-label="Bar"');
    // The two sides are never added together beyond the approved line.
    for (const sum of [2_650_000 + 60_000, 1_370_000 + 10_000 + 1, 280_000 + 51_000 + 1_000_000]) expect(html).not.toContain(amount(sum));
  });

  it('opens each side\'s money details, collected money and the history, and never nests one link in another', () => {
    const html = render();
    expect(links(html)).toEqual(['/money-taken/history', sideHref('game_club'), collectedHref, sideHref('bar')]);
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<a /);
  });

  it('shows the collected line only when part of what is left is collected, plain for whoever cannot open it', () => {
    expect(render()).toContain('In collected money');
    const none = render({ sides: [{ ...gameClub, collected: 0 }, bar] });
    expect(none).not.toContain('In collected money');
    const plain = render({ collectedHref: null });
    expect(plain).toContain('In collected money');
    expect(links(plain)).not.toContain(collectedHref);
  });

  it('keeps losses and the PlayStation line in their side, never adding to the total', () => {
    const html = render({ sides: [{ ...gameClub, lost: 40_000 }, bar] });
    expect(html).toContain('Lost to shortages');
    expect(html).toContain(amount(40_000));
    expect(html).toContain('Bar write-offs');
    expect(html).toContain(amount(7_000));
    expect(html).toContain('PlayStation');
    expect(html).toContain(amount(250_000));
  });

  it('puts the payment methods one tap away under the Game Club, collapsed', () => {
    const html = render();
    expect(html).toContain('By payment method');
    expect(html).toContain('aria-expanded="false"');
    // Collapsed: the list itself is not rendered until the tap.
    expect(html).not.toContain('<table');
    expect(render({ methods: null })).not.toContain('By payment method');
  });

  it('offers a withdrawal from each side to the owner only', () => {
    const owner = render();
    expect(owner).toContain('aria-label="Withdraw from Game Club"');
    expect(owner).toContain('aria-label="Withdraw from Bar"');
    expect(render({ owner: false })).not.toContain('Withdraw from');
  });

  it('never shows a figure with collected money in it while collected money is unknown', () => {
    const pending = render({
      profit: { leftToTake: null },
      sides: [{ ...gameClub, available: null, availablePending: true, collected: null, playstation: { withdrawable: null, withdrawn: 0, earned: 250_000 } }, { ...bar, available: null, availablePending: true }],
    });
    expect(pending).toContain('role="status"');
    for (const value of [330_000, 280_000, 51_000]) expect(pending).not.toContain(amount(value));
    expect(pending).toContain(amount(2_650_000));
    const failed = render({
      profit: { leftToTake: null, collectedError: { retrying: false, onRetry: () => undefined } },
      sides: [{ ...gameClub, available: null, collected: null }, { ...bar, available: null }],
    });
    expect(failed).toContain('Could not load collected money.');
    expect(failed).not.toContain(amount(280_000));
    // When "Where the money is now" already offers the retry, a dash instead of a second one.
    const elsewhere = render({ collectedRetryElsewhere: true, profit: { leftToTake: null, collectedError: { retrying: false, onRetry: () => undefined } } });
    expect(elsewhere).not.toContain('Could not load collected money.');
  });

  it('keeps the old subtitle when nothing of the month is collected, and its shape while loading', () => {
    expect(render({ profit: { outsideCollected: false } })).toContain('Left to take · December 2026');
    const loading = render({ loading: true });
    expect(loading).not.toContain(amount(280_000));
    expect(loading).toContain('aria-label="Game Club"');
    expect(renderToStaticMarkup(<MonthSummaryCardSkeleton />)).toContain('md:grid-cols-2');
  });
});
