import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { ProfitSideCard, type ProfitSide } from './ProfitSideCard';

const side: ProfitSide = {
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
const collectedHref = '/collected?from=2026-12-01&to=2026-12-31';

function render(overrides: Partial<ProfitSide> = {}, href: string | null = collectedHref) {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <ProfitSideCard
          side={{ ...side, ...overrides }}
          loading={false}
          href="/money-details?source=game_club"
          collectedHref={href}
          carriedCell={(amount) => <span>{formatCurrency(amount)}</span>}
        />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

const links = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((match) => match[1].replace(/&amp;/g, '&'));

describe('ProfitSideCard', () => {
  it('shows what is left outside collected money and a Collected line that opens the Collected page', () => {
    const html = render();
    expect(html).toContain(formatCurrency(280_000));
    expect(html).toContain('In collected money');
    expect(html).toContain(formatCurrency(1_000_000));
    // The card's link and the Collected line are two links side by side, never one inside the other.
    expect(links(html)).toEqual(['/money-details?source=game_club', collectedHref]);
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<a /);
  });

  it('leaves the Collected line out when nothing of what is left is collected, and the card stays one link', () => {
    const html = render({ collected: 0, available: 1_280_000 });
    expect(html).not.toContain('In collected money');
    expect(links(html)).toEqual(['/money-details?source=game_club']);
  });

  it('keeps the Collected line plain for someone who cannot open the Collected page', () => {
    const html = render({}, null);
    expect(html).toContain('In collected money');
    expect(links(html)).toEqual(['/money-details?source=game_club']);
  });

  it('never shows the figure with collected money in it while collected money is unknown', () => {
    const pending = render({ available: null, availablePending: true, collected: null, playstation: { withdrawable: null, withdrawn: 0, earned: 250_000 } });
    expect(pending).toContain('role="status"');
    expect(pending).not.toContain(formatCurrency(280_000));
    expect(pending).toContain(formatCurrency(2_650_000));
    const failed = render({ available: null, availablePending: false, collected: null, playstation: { withdrawable: null, withdrawn: 0, earned: 250_000 } });
    expect(failed).toContain('—');
    expect(failed).not.toContain(formatCurrency(280_000));
  });
});
