import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { Banknote, CreditCard, Gamepad2, Landmark } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { formatCurrency, formatDollars } from '@/lib/formatters';
import type { BarMoneyNow } from '@/lib/usecases/bar';
import type { PaymentMethodFigure } from './MethodDaysModal';
import { MoneyWhereabouts, type PaymentMethodTile } from './PaymentMethodSection';

/** The props each tile and line was drawn with, so a test can tap one without a DOM. */
const drawnWith = vi.hoisted(() => ({
  tiles: [] as Array<Record<string, unknown>>,
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock('@/components/PresentationFoundation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/PresentationFoundation')>();
  return {
    ...actual,
    StatTile: (props: Parameters<typeof actual.StatTile>[0]) => {
      drawnWith.tiles.push(props as unknown as Record<string, unknown>);
      return actual.StatTile(props);
    },
    StatTileRow: (props: Parameters<typeof actual.StatTileRow>[0]) => {
      drawnWith.rows.push(props as unknown as Record<string, unknown>);
      return actual.StatTileRow(props);
    },
  };
});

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

interface Options {
  shown?: readonly PaymentMethodTile[];
  usd?: number;
  usdChange?: number;
  onKassaClick?: () => void;
  onSelectMethod?: (method: PaymentMethodFigure) => void;
  onSelectUsd?: () => void;
  loading?: boolean;
  reserveExpected?: boolean;
  barExpected?: boolean;
  onBarTillClick?: () => void;
}

const barNow: BarMoneyNow = { till: 842_001, collected: 3_117_348, shortfall: 0 };

function render(bar: BarMoneyNow | null = null, { shown = methods, usd = 0, usdChange = 0, onKassaClick = () => {}, onSelectMethod = () => {}, onSelectUsd = () => {}, loading = false, reserveExpected = false, barExpected = false, onBarTillClick = () => {} }: Options = {}): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MoneyWhereabouts
        loading={loading}
        reserveExpected={reserveExpected}
        title="Where the money is"
        kassa={gameClub}
        collected={collected}
        reserve={null}
        methods={shown}
        kassaByMethod={kassaByMethod}
        collectedByMethod={collectedByMethod}
        bar={bar}
        barExpected={barExpected}
        gameClubTitle="Game Club"
        barTitle="Bar"
        onBarTillClick={onBarTillClick}
        kassaLabel="With the admin"
        kassaHelper="Money still in the club’s kassa"
        collectedLabel="Collected"
        collectedHelper="With the collector"
        reserveLabel="In the reserve"
        reserveHelper="Owner reserve"
        onKassaClick={onKassaClick}
        collectedHref="/collected"
        kassaSelected={false}
        onSelectMethod={onSelectMethod}
        usd={usd}
        usdChange={usdChange}
        usdLabel="US dollars"
        usdChangeLabel="This period"
        usdNote="Held on the period's last day."
        onSelectUsd={onSelectUsd}
      />
    </NextIntlClientProvider>,
  );
}

/** The amount as `Money` draws it, with thousands separators. */
const drawn = (amount: number) => `>${formatCurrency(amount)}<`;

/** The two tiles' markup: "With the admin" first, then "Collected" (its head is the link). */
function tiles(html: string): { admin: string; collected: string } {
  const at = html.indexOf('href="/collected"');
  return { admin: html.slice(0, at), collected: html.slice(at) };
}

/** The deepest a button or link sits inside another button or link: 1 means none is nested. */
function deepestTarget(html: string): number {
  let depth = 0;
  let deepest = 0;
  for (const [tag] of html.matchAll(/<\/?(?:button|a)\b[^>]*>/g)) {
    if (tag.startsWith('</')) depth -= 1;
    else deepest = Math.max(deepest, ++depth);
  }
  return deepest;
}

/** The line drawn with this accessible name. */
const row = (name: string) => drawnWith.rows.find((props) => props.ariaLabel === name);

beforeEach(() => {
  drawnWith.tiles.length = 0;
  drawnWith.rows.length = 0;
});

describe('MoneyWhereabouts', () => {
  it('keeps a place in its loading shape for the reserve (an owner) and for the bar (today) only (REP-R66)', () => {
    const tiles = (html: string) => html.match(/rounded-xl bg-gray-100/g)?.length ?? 0;
    expect(tiles(render(null, { loading: true }))).toBe(2);
    expect(tiles(render(null, { loading: true, barExpected: true }))).toBe(4);
    expect(tiles(render(null, { loading: true, barExpected: true, reserveExpected: true }))).toBe(5);
  });

  it('lists each method under "With the admin" and under "Collected", with its amount', () => {
    const { admin, collected: collectedTile } = tiles(render(null));
    for (const { label, method } of methods) {
      expect(admin).toContain(label);
      expect(admin).toContain(drawn(kassaByMethod[method]));
      expect(collectedTile).toContain(label);
    }
    expect(collectedTile).toContain(drawn(collectedByMethod.cash));
    expect(collectedTile).toContain(drawn(collectedByMethod.terminal));
    expect(collectedTile).toContain(drawn(collectedByMethod.card));
  });

  it('shows the Game Club\'s money first and the bar\'s under it, each with its own total, never added together (REP-R100, COL-R48)', () => {
    const html = render(barNow);
    const parts = ['aria-label="Game Club"', drawn(gameClub + collected), drawn(gameClub), drawn(collected), 'aria-label="Bar"', drawn(842_001 + 3_117_348), drawn(842_001), drawn(3_117_348)];
    const order = parts.map((part) => html.indexOf(part));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const mixed of [gameClub + 842_001, collected + 3_117_348, gameClub + collected + 842_001 + 3_117_348]) {
      expect(html).not.toContain(formatCurrency(mixed));
    }
  });

  it('opens what the bar\'s money is made of from its till, and the Collected page from its collected money', () => {
    const onBarTillClick = vi.fn();
    render(barNow, { onBarTillClick });
    expect(drawnWith.tiles.filter((props) => props.onClick === onBarTillClick)).toHaveLength(1);
    expect(drawnWith.tiles.filter((props) => props.href === '/collected')).toHaveLength(2);
  });

  it('says how much the bar till is short by and takes it off the bar\'s total (REP-R96)', () => {
    const html = render({ till: 0, collected: 500_000, shortfall: 20_000 });
    expect(html).toContain(`short by <span class="whitespace-nowrap">${formatCurrency(20_000)} UZS`);
    expect(html).toContain(drawn(480_000));
  });

  it('gives the bar no total while the shortfall is unknown, and no section when its money is unknown', () => {
    const unknown = render({ till: 0, collected: 500_000, shortfall: null });
    expect(unknown).toContain('aria-label="Bar"');
    expect(unknown.match(/Total: /g)).toHaveLength(1);
    expect(render(null)).not.toContain('aria-label="Bar"');
  });

  it('lists only the methods it is given, a zero one included', () => {
    const shown = methods.filter(({ method }) => method !== 'card');
    const html = render(null, { shown });
    expect(html).not.toContain('>Card<');
    expect(tiles(html).collected).toContain('>PlayStation<');
  });

  it('opens a method\'s breakdown from its line under either tile', () => {
    const onSelectMethod = vi.fn();
    const html = render(barNow, { onSelectMethod });
    const terminalWithAdmin = `Terminal · With the admin: ${formatCurrency(kassaByMethod.terminal)} UZS`;
    const cardCollected = `Card · Collected: ${formatCurrency(collectedByMethod.card)} UZS`;
    // Each method line is a button of its own, named by the method, the place and the amount.
    expect(html).toContain(`<button type="button" aria-label="${terminalWithAdmin}"`);
    expect(html).toContain(`<button type="button" aria-label="${cardCollected}"`);
    (row(terminalWithAdmin)?.onClick as () => void)();
    (row(cardCollected)?.onClick as () => void)();
    expect(onSelectMethod.mock.calls).toEqual([['terminal'], ['card']]);
  });

  it('never puts a button or link inside another', () => {
    const html = render(barNow);
    // The heads of "With the admin" and the bar till, and one button per method under each Game Club tile.
    expect(html.match(/<button\b/g)?.length).toBe(2 + methods.length * 2);
    expect(html.match(/<a\b/g)?.length).toBe(2);
    expect(deepestTarget(html)).toBe(1);
  });

  it('gives each pile one colour on its icon in both sections, with ink figures', () => {
    render(barNow);
    expect(drawnWith.tiles.map((props) => props.accent)).toEqual(['info', 'success', 'info', 'success']);
    expect(drawnWith.tiles.every((props) => props.tone === 'primary')).toBe(true);
    // Method lines stay grey: no swatch, the icon and name say which method.
    expect(drawnWith.rows.every((props) => props.accent === undefined)).toBe(true);
  });

  it('keeps the tile\'s own tap on its head: "With the admin" filters, "Collected" opens its page', () => {
    const onKassaClick = vi.fn();
    const html = render(null, { onKassaClick });
    const admin = drawnWith.tiles.find((props) => props.icon === Landmark);
    expect(admin?.onClick).toBe(onKassaClick);
    // The head names the place and its figure, as the whole tile did.
    expect(html).toMatch(/<button type="button" aria-pressed="false"[^>]*>.*With the admin.*Money still in the club’s kassa/);
    expect(html).toMatch(/<a [^>]*href="\/collected"[^>]*>.*Collected.*With the collector/);
  });

  it('adds the dollars tile only when the club has dollars, and it opens the dollar entries', () => {
    render(null);
    expect(drawnWith.tiles.some((props) => props.onClick !== undefined && props.href === undefined && props.icon !== Landmark)).toBe(false);

    const onSelectUsd = vi.fn();
    const html = render(null, { usd: 120, usdChange: -30, onSelectUsd });
    expect(html).toContain('US dollars');
    expect(html).toContain(`This period: ${formatDollars(-30)}`);
    expect(html).toContain('US dollars: Held on the period&#x27;s last day.');
    const dollars = drawnWith.tiles.find((props) => props.onClick === onSelectUsd);
    expect(dollars).toBeDefined();
    // On a row of its own under the sections: no reserve for this viewer.
    expect(html).toContain('sm:grid-cols-1');
  });
});
