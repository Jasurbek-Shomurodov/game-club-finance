import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { Banknote, CreditCard, Gamepad2, Landmark } from 'lucide-react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import { adminHolds, type AdminHolds } from '@/lib/calculations/collectedMoney';
import { formatCurrency, formatDollars } from '@/lib/formatters';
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
  barCollected?: number | null;
}

function render(kassa: AdminHolds, { shown = methods, usd = 0, usdChange = 0, onKassaClick = () => {}, onSelectMethod = () => {}, onSelectUsd = () => {}, loading = false, reserveExpected = false, barCollected = null }: Options = {}): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MoneyWhereabouts
        loading={loading}
        reserveExpected={reserveExpected}
        title="Where the money is"
        kassa={kassa}
        collected={collected}
        reserve={null}
        methods={shown}
        kassaByMethod={kassaByMethod}
        collectedByMethod={collectedByMethod}
        barCollected={barCollected}
        kassaLabel="With the admin"
        kassaHelper="Money still in the club’s kassa"
        gameClubLabel="Game Club"
        barLabel="Bar till"
        collectedLabel="Collected"
        collectedHelper="With the collector"
        barCollectedLabel={messages.reports.collectMoney.collectedBar}
        barCollectedNote={messages.reports.collectMoney.collectedBarNote}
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
  it('keeps the reserve\'s place in its loading tiles for an owner only (REP-R66)', () => {
    const tallTiles = (html: string) => html.match(/\bh-80\b/g)?.length ?? 0;
    expect(tallTiles(render(adminHolds(gameClub, null), { loading: true, reserveExpected: true }))).toBe(3);
    expect(tallTiles(render(adminHolds(gameClub, null), { loading: true }))).toBe(2);
  });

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

  it('ends "Collected" with the bar money held, named as outside the figure, and opens the Collected page from it (REP-R81, COL-R48)', () => {
    const html = render(adminHolds(gameClub, 842_001), { barCollected: 3_117_348 });
    const { collected: tile } = tiles(html);
    const order = ['>PlayStation<', 'Bar money, not in the total above', '>Bar<', drawn(3_117_348)].map((part) => tile.indexOf(part));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The tile's figure stays Game Club alone.
    expect(tile).toContain(drawn(collected));
    expect(html).not.toContain(formatCurrency(collected + 3_117_348));
    const line = row(`Bar · Collected: ${formatCurrency(3_117_348)} UZS. Bar money, not in the total above`);
    expect(line).toMatchObject({ href: '/collected', accent: 'bar' });
    expect(deepestTarget(html)).toBe(1);
  });

  it('shows the bar line at zero, and none when the bar money held is not known', () => {
    expect(render(adminHolds(gameClub, 0), { barCollected: 0 })).toContain('Bar money, not in the total above');
    expect(render(adminHolds(gameClub, 842_001))).not.toContain('Bar money, not in the total above');
  });

  it('lists only the methods it is given, a zero one included', () => {
    const shown = methods.filter(({ method }) => method !== 'card');
    const html = render(adminHolds(gameClub, null), { shown });
    expect(html).not.toContain('>Card<');
    expect(tiles(html).collected).toContain('>PlayStation<');
  });

  it('opens a method\'s breakdown from its line under either tile', () => {
    const onSelectMethod = vi.fn();
    const html = render(adminHolds(gameClub, 842_001), { onSelectMethod });
    const terminalWithAdmin = `Terminal · With the admin: ${formatCurrency(kassaByMethod.terminal)} UZS`;
    const cardCollected = `Card · Collected: ${formatCurrency(collectedByMethod.card)} UZS`;
    // Each method line is a button of its own, named by the method, the place and the amount.
    expect(html).toContain(`<button type="button" aria-label="${terminalWithAdmin}"`);
    expect(html).toContain(`<button type="button" aria-label="${cardCollected}"`);
    (row(terminalWithAdmin)?.onClick as () => void)();
    (row(cardCollected)?.onClick as () => void)();
    expect(onSelectMethod.mock.calls).toEqual([['terminal'], ['card']]);
  });

  it('leaves the Game Club and Bar till lines plain, and never puts a button inside another', () => {
    const html = render(adminHolds(gameClub, 842_001));
    const plain = drawnWith.rows.filter((props) => props.onClick === undefined && props.href === undefined).map((props) => props.label);
    expect(plain).toEqual(['Game Club', 'Bar till']);
    // Two heads (a button and a link) and one button per method under each tile.
    expect(html.match(/<button\b/g)?.length).toBe(1 + methods.length * 2);
    expect(html.match(/<a\b/g)?.length).toBe(1);
    expect(deepestTarget(html)).toBe(1);
  });

  it('gives each pile one colour on its icon and each business line its own, with ink figures', () => {
    render(adminHolds(gameClub, 842_001));
    const admin = drawnWith.tiles.find((props) => props.icon === Landmark);
    const collectedTile = drawnWith.tiles.find((props) => props.href === '/collected');
    expect(admin?.accent).toBe('info');
    expect(collectedTile?.accent).toBe('success');
    expect(collectedTile?.tone).toBe('primary');
    expect(drawnWith.rows.find((props) => props.label === 'Game Club')?.accent).toBe('club');
    expect(drawnWith.rows.find((props) => props.label === 'Bar till')?.accent).toBe('bar');
    // Method lines stay grey: no swatch, the icon and name say which method.
    expect(drawnWith.rows.filter((props) => props.onClick !== undefined).every((props) => props.accent === undefined)).toBe(true);
  });

  it('keeps the tile\'s own tap on its head: "With the admin" filters, "Collected" opens its page', () => {
    const onKassaClick = vi.fn();
    const html = render(adminHolds(gameClub, null), { onKassaClick });
    const admin = drawnWith.tiles.find((props) => props.icon === Landmark);
    expect(admin?.onClick).toBe(onKassaClick);
    // The head names the place and its figure, as the whole tile did.
    expect(html).toMatch(/<button type="button" aria-pressed="false"[^>]*>.*With the admin.*Money still in the club’s kassa/);
    expect(html).toMatch(/<a [^>]*href="\/collected"[^>]*>.*Collected.*With the collector/);
  });

  it('adds the dollars tile only when the club has dollars, and it opens the dollar entries', () => {
    render(adminHolds(gameClub, null));
    expect(drawnWith.tiles.some((props) => props.onClick !== undefined && props.href === undefined && props.icon !== Landmark)).toBe(false);

    const onSelectUsd = vi.fn();
    const html = render(adminHolds(gameClub, null), { usd: 120, usdChange: -30, onSelectUsd });
    expect(html).toContain('US dollars');
    expect(html).toContain(`This period: ${formatDollars(-30)}`);
    expect(html).toContain('US dollars: Held on the period&#x27;s last day.');
    const dollars = drawnWith.tiles.find((props) => props.onClick === onSelectUsd);
    expect(dollars).toBeDefined();
    // Three tiles in a row of three: no reserve for this viewer, the dollars after the others.
    expect(html).toContain('sm:grid-cols-3');
  });
});
