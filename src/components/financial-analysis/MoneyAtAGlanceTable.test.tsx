import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import { buildMoneyAtAGlance, type MoneyAtAGlanceInput } from '@/lib/calculations/moneyAtAGlance';
import { MoneyAtAGlanceTable, MoneyAtAGlanceTableSkeleton } from './MoneyAtAGlanceTable';

const render = (element: ReactElement) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>,
);

const input = (overrides: Partial<MoneyAtAGlanceInput> = {}): MoneyAtAGlanceInput => ({
  scope: 'month',
  range: { from: '2026-11-01', to: '2026-11-30' },
  indicators: {
    gameClub: { income: 10_000_000, spent: 4_000_000, left: 6_000_000 },
    bar: { income: 3_000_000, spent: 2_000_000, left: 1_000_000 },
  },
  invested: { gameClub: 1_000_000, bar: 0 },
  owner: {
    gameClub: { earned: 5_000_000, withdrawn: 2_000_000, reserved: 1_000_000, carried: 0, overdrawn: 0, left: 2_000_000 },
    bar: { earned: 900_000, withdrawn: 400_000, reserved: 0, carried: 0, overdrawn: 0, left: 500_000 },
  },
  reserve: { held: { gameClub: 800_000, bar: 0 }, usd: 150 },
  openDebts: 250_000,
  canOpen: () => true,
  ...overrides,
});

const table = (overrides: Partial<MoneyAtAGlanceInput> = {}, extra: Partial<Parameters<typeof MoneyAtAGlanceTable>[0]> = {}) => render(
  <MoneyAtAGlanceTable
    glance={buildMoneyAtAGlance(input(overrides))}
    periodLabel="November 2026"
    description="Where the month's money went"
    currency="UZS"
    {...extra}
  />,
);

describe('MoneyAtAGlanceTable', () => {
  it('names every group and row, with a game club and a bar column', () => {
    const html = table();
    const glance = messages.financialAnalysis.glance;
    for (const text of [glance.title, 'November 2026', glance.groupOwner, glance.groupToday, 'Game Club', 'Bar']) expect(html).toContain(text);
    for (const key of ['moneyIn', 'spent', 'invested', 'profit', 'earned', 'withdrawn', 'reserved', 'left', 'reserveHeld', 'openDebts'] as const) {
      expect(html).toContain(glance.rows[key].label);
    }
    // Moved between months and overdrawn months only show when something moved or went below zero.
    expect(html).not.toContain(glance.rows.carried.label);
    expect(html).not.toContain(glance.rows.overdrawn.label);
    expect(html).toContain('10 000 000');
    expect(html).toContain('incl. $150');
    // Debts are the game club's: the bar cell says it has no figure.
    expect(html).toContain(glance.noFigure);
  });

  it('opens what is behind each figure, and nothing the member cannot open', () => {
    const open = table();
    expect(open).toContain('href="/reports?from=2026-11-01&amp;to=2026-11-30&amp;category=income"');
    expect(open).toContain('href="/bar-money-details?from=2026-11-01&amp;to=2026-11-30"');
    expect(open).toContain('href="/money-taken"');
    expect(open).toContain('href="/reserve"');
    expect(open).toContain('href="/debts"');
    const closed = table({ canOpen: () => false });
    expect(closed).not.toContain('href=');
  });

  it('shows its own load errors with Retry under the table, and shimmers rows still loading', () => {
    const html = table({ owner: null, reserve: null, openDebts: null }, {
      owner: { error: true, retrying: false, onRetry: () => {} },
      debts: { error: true, retrying: false, onRetry: () => {} },
    });
    expect(html).toContain(messages.financialAnalysis.glance.ownerLoadError);
    expect(html).toContain(messages.financialAnalysis.glance.debtsLoadError);
    // The period still shows.
    expect(html).toContain('10 000 000');
    expect(table({ owner: 'loading', reserve: 'loading' })).toContain('class="skeleton ');
  });

  it('says so under the table when the owner rows do not add up, and stays quiet when they do', () => {
    expect(table()).not.toContain('data-glance="owner-gap"');
    const off = input().owner as Exclude<MoneyAtAGlanceInput['owner'], 'loading' | null>;
    const html = table({ owner: { ...off, bar: { ...off.bar, left: 450_000 } } });
    expect(html.match(/data-glance="owner-gap"/g)).toHaveLength(1);
    expect(html).toContain('The owner rows differ by −50 000 UZS on Bar');
  });

  it('has a placeholder in its own shape: three groups with owner money, two without', () => {
    const withOwner = render(<MoneyAtAGlanceTableSkeleton />);
    expect(withOwner.match(/data-skeleton="glance-heading"/g)).toHaveLength(3);
    expect(withOwner.match(/data-skeleton="glance-row"/g)).toHaveLength(11);
    const without = render(<MoneyAtAGlanceTableSkeleton withOwner={false} />);
    expect(without.match(/data-skeleton="glance-heading"/g)).toHaveLength(2);
    expect(without.match(/data-skeleton="glance-row"/g)).toHaveLength(5);
  });
});
