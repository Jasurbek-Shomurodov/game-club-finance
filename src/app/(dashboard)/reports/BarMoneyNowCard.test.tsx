import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import uz from '@/messages/uz.json';
import { formatCurrency } from '@/lib/formatters';
import { BarMoneyNowCard, type BarMoneyNowCardProps } from './BarMoneyNowCard';

const periodHref = '/bar-money-details?from=2026-12-01&to=2026-12-31';

function render(overrides: Partial<BarMoneyNowCardProps> = {}, messages: typeof en = en, locale = 'en'): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <BarMoneyNowCard loading={false} now={{ till: 44_000, collected: 100_000, shortfall: 0 }} periodLabel="December 2026" periodLeft={-1_988_374} periodHref={periodHref} onOpen={() => {}} {...overrides} />
    </NextIntlClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const uzs = (amount: number) => `${formatCurrency(amount)} UZS`;

describe('BarMoneyNowCard (REP-R96)', () => {
  it('shows collected and the till together, with both under the figure, and opens what it is made of', () => {
    const html = render();
    expect(text(html)).toContain(`Bar money now ${uzs(144_000)} Collected: ${uzs(100_000)} In the till: ${uzs(44_000)}`);
    expect(html).toMatch(/^<button type="button"/);
    // The period's own bar left is in the dialog, not here.
    expect(text(html)).not.toContain('Bar left');
    expect(html).not.toContain('text-danger-600');
  });

  it('takes what the till is short by off, in red with its reason, never a bare 0', () => {
    const html = render({ now: { till: 0, collected: 3_117_348, shortfall: 1_079_586 } });
    expect(text(html)).toContain(`Bar money now ${uzs(2_037_762)} Collected: ${uzs(3_117_348)} In the till: short by ${uzs(1_079_586)} (more was spent than the till had)`);
    // The till's line is red; the figure itself is not below zero.
    expect(html).toContain('text-danger-600');
    expect(html).toContain('sm:text-2xl text-gray-950');
  });

  it('reads below zero in red when more is missing than the collector holds', () => {
    const html = render({ now: { till: 0, collected: 30_000, shortfall: 50_000 } });
    expect(text(html)).toContain(`Bar money now ${uzs(-20_000)}`);
    expect(html).toContain('sm:text-2xl text-danger-600');
  });

  it('shows an empty till that nothing is missing from as 0', () => {
    expect(text(render({ now: { till: 0, collected: 100_000, shortfall: 0 } }))).toContain(`Bar money now ${uzs(100_000)} Collected: ${uzs(100_000)} In the till: ${uzs(0)}`);
  });

  it('is the till alone, with no total and no claim of a shortfall, while the shortfall is unknown', () => {
    const html = render({ now: { till: 0, collected: 100_000, shortfall: null } });
    expect(text(html)).toContain(`In the bar till now ${uzs(0)} Collected: ${uzs(100_000)}`);
    expect(text(html)).not.toContain('Bar money now');
    expect(text(html)).not.toContain('short by');
    expect(html).toMatch(/^<button type="button"/);
  });

  it("is the period's bar left, opening its details, when the bar's cash is unknown or there is no bar activity", () => {
    const html = render({ now: null });
    expect(text(html)).toContain(`Bar left for December 2026 ${uzs(-1_988_374)}`);
    expect(html).toContain(`href="${periodHref.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('text-danger-600');
  });

  it('cannot be opened while it reloads, so a club switch never opens the other club\'s figures', () => {
    expect(render({ loading: true })).not.toMatch(/^<button/);
  });

  it('holds the place of its two lines while it loads, under its own name', () => {
    const html = render({ loading: true, now: null });
    expect(text(html)).toContain('Bar money now');
    expect(text(html)).not.toContain('Bar left');
    expect(html.match(/\bh-3\b/g)).toHaveLength(2);
  });

  it('names everything in every language', () => {
    for (const [messages, locale] of [[ru, 'ru'], [uz, 'uz']] as const) {
      const shown = text(render({ now: { till: 0, collected: 100, shortfall: 40 } }, messages as typeof en, locale));
      for (const key of ['moneyNow', 'moneyNowCollected', 'moneyNowTill', 'tillShortReason'] as const) expect(shown).toContain(messages.bar[key]);
      expect(shown).not.toContain('nowrap');
      expect(shown).not.toContain('bar.');
    }
  });
});
