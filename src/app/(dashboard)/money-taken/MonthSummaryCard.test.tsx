import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { toneClasses } from '@/components/PresentationFoundation';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { MonthSummaryCard, MonthSummaryCardSkeleton, type ProfitPool, type ProfitSide } from './MonthSummaryCard';

const profit: ProfitPool = {
  leftToTake: 1_331_000,
  earned: 2_698_000,
  withdrawn: 1_380_000,
  withdrawnShare: 0.51,
  shares: { game_club: 0.96, bar: 0.04 },
};
const gameClub: ProfitSide = {
  source: 'game_club',
  available: 1_280_000,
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
  collected: 0,
  earned: 48_000 + 12_000,
  withdrawn: 10_000,
  withdrawnShare: 0.17,
  reserved: 0,
  lost: null,
  writeOffs: 7_000,
  carried: null,
  playstation: null,
};
/** The row's label as the markup escapes it. */
const COLLECTED_ROW = 'Of what&#x27;s left, already collected';
const collectedHref = '/collected?from=2026-12-01&to=2026-12-31';
const sideHref = (source: string) => `/money-details?source=${source}`;

function render(options: {
  sides?: ProfitSide[];
  profit?: Partial<ProfitPool>;
  collectedHref?: string | null;
  loading?: boolean;
  collectedRetry?: { retrying: boolean; onRetry: () => void };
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
          collectedRetry={options.collectedRetry ?? null}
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
    expect(html).toContain('Left to take · December 2026');
    for (const value of [1_331_000, 2_698_000, 1_380_000, 1_280_000, 51_000]) expect(html).toContain(amount(value));
    expect(html.match(new RegExp(amount(1_331_000), 'g'))).toHaveLength(1);
    expect(html).toContain('aria-label="Game Club"');
    expect(html).toContain('aria-label="Bar"');
    // The two sides are never added together beyond the approved line.
    for (const sum of [2_650_000 + 60_000, 1_370_000 + 10_000 + 1, 1_331_000 + 1_000_000]) expect(html).not.toContain(amount(sum));
  });

  it('opens each side\'s money details, collected money and the history, and never nests one link in another', () => {
    const html = render();
    expect(links(html)).toEqual(['/money-taken/history', sideHref('game_club'), collectedHref, sideHref('bar')]);
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<a /);
  });

  it('names the part of what is left that is already collected last in the flow, and never takes it off', () => {
    const html = render();
    expect(html).toContain(COLLECTED_ROW);
    expect(html).toContain(amount(1_000_000));
    expect(html).toContain(amount(1_280_000));
    expect(html).not.toContain(`>${amount(280_000)}<`);
    const flow = html.slice(html.indexOf('aria-label="Game Club: from earned to left to take"'));
    expect(flow.slice(0, flow.indexOf('</ul>')).lastIndexOf('<li')).toBeLessThan(flow.indexOf(COLLECTED_ROW));
    // Nothing collected, or a viewer who may not open /collected (null): no row, the same figure.
    for (const collected of [0, null]) {
      const none = render({ sides: [{ ...gameClub, collected }, bar] });
      expect(none).not.toContain(COLLECTED_ROW);
      expect(none).toContain(amount(1_280_000));
    }
    const plain = render({ collectedHref: null });
    expect(plain).toContain(COLLECTED_ROW);
    expect(links(plain)).not.toContain(collectedHref);
  });

  it('draws the split bar as withdrawn, reserve and the whole left, with no collected segment or dot', () => {
    const html = render({ sides: [{ ...gameClub, reserved: 30_000 }, bar] });
    expect(html).toContain(`aria-label="Withdrawn ${amount(1_370_000)}, Put into reserve ${amount(30_000)}, Left to take ${amount(1_280_000)}"`);
    expect(html).not.toContain(toneClasses.warning.solid);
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

  it('keeps every left to take while collected money loads or failed: only its own row waits', () => {
    const shown = [1_331_000, 1_280_000, 51_000, 250_000, 2_650_000];
    const pending = render({ sides: [{ ...gameClub, collected: 'loading' }, { ...bar, collected: 'loading' }] });
    for (const value of shown) expect(pending).toContain(amount(value));
    expect(pending.match(/role="status"/g)).toHaveLength(2);
    expect(pending.match(new RegExp(COLLECTED_ROW, 'g'))).toHaveLength(2);
    const failed = render({ sides: [{ ...gameClub, collected: 'error' }, { ...bar, collected: 'error' }] });
    for (const value of shown) expect(failed).toContain(amount(value));
    expect(failed).not.toContain('role="status"');
    expect(failed.match(new RegExp(COLLECTED_ROW, 'g'))).toHaveLength(2);
    expect(failed.match(/>—</g)).toHaveLength(2);
  });

  it('shows the collected retry it is given beside the figures, not in place of them', () => {
    const html = render({ collectedRetry: { retrying: false, onRetry: () => undefined } });
    expect(html).toContain('Could not load collected money.');
    expect(html).toContain(amount(1_331_000));
    expect(render()).not.toContain('Could not load collected money.');
  });

  it('keeps a negative side\'s own figure, and its shape while loading', () => {
    const negative = render({ sides: [gameClub, { ...bar, available: -51_000 }] });
    expect(negative).toContain(amount(-51_000));
    const loading = render({ loading: true });
    expect(loading).not.toContain(amount(1_280_000));
    expect(loading).toContain('aria-label="Game Club"');
    expect(renderToStaticMarkup(<MonthSummaryCardSkeleton />)).toContain('md:grid-cols-2');
  });
});
