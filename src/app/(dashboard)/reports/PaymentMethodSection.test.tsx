import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { Banknote, CreditCard, Gamepad2, Landmark } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { adminHolds, type AdminHolds } from '@/lib/calculations/collectedMoney';
import { formatCurrency } from '@/lib/formatters';
import { MoneyWhereabouts, type PaymentMethodTile } from './PaymentMethodSection';

const methods: PaymentMethodTile[] = [
  { method: 'cash', label: 'Cash', icon: Banknote },
  { method: 'terminal', label: 'Terminal', icon: Landmark },
  { method: 'card', label: 'Card', icon: CreditCard },
  { method: 'playstation', label: 'PlayStation', icon: Gamepad2 },
];

const kassaByMethod = { cash: 1_564_100, terminal: 3_603_000, card: 265_000, playstation: 50_000 };
const collectedByMethod = { cash: 1_938_000, terminal: 634_000, card: 295_000, playstation: 0 };
const gameClub = 5_482_100;
const collected = 2_867_000;

function render(kassa: AdminHolds, shown: readonly PaymentMethodTile[] = methods): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MoneyWhereabouts
        loading={false}
        title="Where the money is"
        kassa={kassa}
        collected={collected}
        reserve={null}
        methods={shown}
        kassaByMethod={kassaByMethod}
        collectedByMethod={collectedByMethod}
        kassaLabel="With the admin"
        kassaHelper="Money still in the club’s kassa"
        gameClubLabel="Game Club"
        barLabel="Bar till"
        collectedLabel="Collected"
        collectedHelper="With the collector"
        reserveLabel="In the reserve"
        reserveHelper="Owner reserve"
        onKassaClick={() => {}}
        collectedHref="/collected"
        kassaSelected={false}
      />
    </NextIntlClientProvider>,
  );
}

/** The amount as `Money` draws it, with thousands separators. */
const drawn = (amount: number) => `>${formatCurrency(amount)}<`;

/** The two tiles' markup: "With the admin" first, then "Collected" (the second tile is the link). */
function tiles(html: string): { admin: string; collected: string } {
  const at = html.indexOf('href="/collected"');
  return { admin: html.slice(0, at), collected: html.slice(at) };
}

describe('MoneyWhereabouts', () => {
  it('lists each method under "With the admin" and under "Collected", with its amount', () => {
    const { admin, collected: collectedTile } = tiles(render(adminHolds(gameClub, null)));
    for (const { label, method } of methods) {
      expect(admin).toContain(label);
      expect(admin).toContain(drawn(kassaByMethod[method]));
      expect(collectedTile).toContain(label);
    }
    expect(collectedTile).toContain(drawn(collectedByMethod.cash));
    expect(collectedTile).toContain(drawn(collectedByMethod.terminal));
    expect(collectedTile).toContain(drawn(collectedByMethod.card));
  });

  it('shows the Game Club line, the methods indented under it, then the bar till when the bar till is known', () => {
    const { admin } = tiles(render(adminHolds(gameClub, 842_001)));
    const order = ['Game Club', 'Cash', 'Terminal', 'Card', 'PlayStation', 'Bar till'].map((label) => admin.indexOf(`>${label}<`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(admin).toContain(drawn(gameClub));
    expect(admin).toContain(drawn(842_001));
    expect(admin).toContain(drawn(gameClub + 842_001));
    expect(admin.match(/\bpl-3\b/g)?.length).toBe(methods.length);
  });

  it('shows the methods alone, not indented, when the bar till is unknown', () => {
    const { admin } = tiles(render(adminHolds(gameClub, null)));
    expect(admin).not.toContain('>Game Club<');
    expect(admin).not.toContain('>Bar till<');
    expect(admin).not.toMatch(/\bpl-3\b/);
  });

  it('lists only the methods it is given, a zero one included', () => {
    const shown = methods.filter(({ method }) => method !== 'card');
    const html = render(adminHolds(gameClub, null), shown);
    expect(html).not.toContain('>Card<');
    expect(tiles(html).collected).toContain('>PlayStation<');
  });
});
