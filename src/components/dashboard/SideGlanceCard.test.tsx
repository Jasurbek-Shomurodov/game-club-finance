import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Monitor } from 'lucide-react';
import messages from '@/messages/en.json';
import { SideGlanceCard } from './SideGlanceCard';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
}));

// A static render cannot click, so the tappable tiles and the calendar hand over what a tap would call.
const taps = vi.hoisted(() => ({
  surfaces: [] as Array<{ href?: string; onClick?: () => void }>,
  selectDay: undefined as ((date: string) => void) | undefined,
}));
vi.mock('@/components/PresentationFoundation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/PresentationFoundation')>();
  return {
    ...actual,
    TappableSurface: (props: ComponentProps<typeof actual.TappableSurface>) => {
      taps.surfaces.push({ href: props.href, onClick: props.onClick });
      return <actual.TappableSurface {...props} />;
    },
  };
});
vi.mock('@/components/charts/CalendarHeatmap', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/charts/CalendarHeatmap')>();
  return {
    ...actual,
    CalendarHeatmap: (props: ComponentProps<typeof actual.CalendarHeatmap>) => {
      taps.selectDay = props.onSelectDay;
      return <actual.CalendarHeatmap {...props} />;
    },
  };
});

const render = (element: ReactElement) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>,
);

const values = new Map([
  ['2026-11-01', 900_000],
  ['2026-11-02', 2_400_000],
  ['2026-11-03', 300_000],
]);

const card = (props: Partial<ComponentProps<typeof SideGlanceCard>> = {}) => (
  <SideGlanceCard
    title="Game Club"
    icon={Monitor}
    accent="club"
    color="rgb(var(--c-accent-500))"
    yearMonth="2026-11"
    range={{ from: '2026-11-01', to: '2026-11-30' }}
    values={values}
    through="2026-11-03"
    today="2026-11-03"
    income={3_600_000}
    profit={1_200_000}
    spending={[{ key: 'rent', label: 'Rent', value: 500_000 }]}
    currency="UZS"
    locale="en"
    side="game_club"
    {...props}
  />
);

/** The opening tag of the tile that holds `label`: the nearest `<button`, `<a` or `<div` before it. */
const tileTag = (html: string, label: string) => {
  const before = html.slice(0, html.indexOf(`>${label}<`));
  const start = Math.max(before.lastIndexOf('<button'), before.lastIndexOf('<a '), before.lastIndexOf('<div'));
  return before.slice(start).split('>')[0];
};
const dayButtons = (html: string) => html.match(/<button[^>]*aria-label="[^"]*2026[^"]*"/g) ?? [];

beforeEach(() => {
  taps.surfaces = [];
  taps.selectDay = undefined;
});

describe('SideGlanceCard day taps', () => {
  it('draws the best and weakest day and every entered calendar day as buttons that open the day in place', () => {
    const onOpenDay = vi.fn();
    const html = render(card({ onOpenDay }));

    expect(tileTag(html, 'Best day')).toMatch(/^<button type="button"/);
    expect(tileTag(html, 'Weakest day')).toMatch(/^<button type="button"/);
    // The three entered days are buttons; the days still ahead are not.
    expect(dayButtons(html)).toHaveLength(3);
    // Nothing here leaves for the daily report any more.
    expect(html).not.toContain('/daily-report');

    const [best, worst, profit] = taps.surfaces;
    expect(taps.surfaces).toHaveLength(3);
    best.onClick?.();
    expect(onOpenDay).toHaveBeenLastCalledWith('2026-11-02');
    worst.onClick?.();
    expect(onOpenDay).toHaveBeenLastCalledWith('2026-11-03');
    expect(onOpenDay).toHaveBeenCalledTimes(2);
    // Profit is not a day: it has no tap of its own without the analysis page.
    expect(profit).toEqual({ href: undefined, onClick: undefined });

    taps.selectDay?.('2026-11-01');
    expect(onOpenDay).toHaveBeenLastCalledWith('2026-11-01');
    expect(onOpenDay).toHaveBeenCalledTimes(3);
  });

  it('needs no page access for the day taps, and keeps the other links behind theirs', () => {
    const onOpenDay = vi.fn();
    // A member who can open nothing else still gets the day's details.
    const closed = render(card({ onOpenDay, links: {} }));
    expect(tileTag(closed, 'Best day')).toMatch(/^<button/);
    expect(dayButtons(closed)).toHaveLength(3);
    expect(closed).not.toContain('href=');

    taps.surfaces = [];
    const open = render(card({ onOpenDay, links: { moneyDetails: true, financialAnalysis: true, reports: true } }));
    expect(open).toContain('href="/game-club-money-details?from=2026-11-01&amp;to=2026-11-30"');
    expect(taps.surfaces[2]).toEqual({ href: '/financial-analysis?month=2026-11', onClick: undefined });
    expect(tileTag(open, 'Profit')).toMatch(/^<a /);
  });

  it('stays plain without onOpenDay, and when the month has no day to open', () => {
    const plain = render(card());
    expect(tileTag(plain, 'Best day')).toMatch(/^<div/);
    expect(tileTag(plain, 'Weakest day')).toMatch(/^<div/);
    expect(dayButtons(plain)).toHaveLength(0);
    expect(taps.selectDay).toBeUndefined();

    taps.surfaces = [];
    const onOpenDay = vi.fn();
    const empty = render(card({ onOpenDay, values: new Map(), through: null, income: 0, profit: 0, spending: [] }));
    expect(tileTag(empty, 'Best day')).toMatch(/^<div/);
    expect(taps.surfaces[0].onClick).toBeUndefined();
    expect(taps.surfaces[1].onClick).toBeUndefined();
    expect(dayButtons(empty)).toHaveLength(0);
  });
});
