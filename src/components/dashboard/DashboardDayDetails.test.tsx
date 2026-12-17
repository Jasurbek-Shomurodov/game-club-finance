import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import messages from '@/messages/en.json';
import type { DashboardDaySummary } from '@/lib/calculations/dashboardDay';
import { DashboardDayDetails } from './DashboardDayDetails';

const render = (element: ReactElement) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={messages}>{element}</NextIntlClientProvider>,
);

const day: DashboardDaySummary = {
  date: '2026-11-02',
  gameClub: {
    recorded: true,
    cash: 600_000,
    terminal: 300_000,
    card: 150_000,
    playstation: 50_000,
    debtIncome: 80_000,
    income: 1_180_000,
    // The takings and 40 000 paid back on an older debt (D8).
    received: 1_140_000,
    debtsPaidBack: 40_000,
    expenses: 150_000,
    salaryRepaidShortages: 0,
    profit: 1_030_000,
  },
  bar: { recorded: true, sales: 520_000, cost: 310_000, chargedToStaff: 0, expenses: 40_000, salaryRepaidShortages: 0, profit: 170_000 },
};

const ALL = ['cash', 'terminal', 'card'] as const;

/** The two blocks' markup, the game club's first. */
const blocks = (html: string) => html.split('<section').slice(1);
/** The labels of a block's rows, top to bottom (a linked label's text too). */
const labels = (block: string) => Array.from(block.matchAll(/<li[^>]*><span[^>]*>(?:<a[^>]*>)?([^<]*)(?:<\/a>)?<\/span>/g), (match) => match[1]);

describe('DashboardDayDetails', () => {
  it('shows each business as its own block with its rows in order', () => {
    const html = render(<DashboardDayDetails summary={day} paymentMethods={ALL} />);
    const [gameClub, bar] = blocks(html);
    expect(blocks(html)).toHaveLength(2);
    expect(gameClub).toContain('Game Club</h3>');
    expect(labels(gameClub)).toEqual(['Cash', 'Terminal', 'Card', 'PlayStation', 'New debts', 'Income', 'Expenses', 'Profit', 'Received', 'Debts paid back']);
    for (const figure of ['600 000', '300 000', '150 000', '50 000', '80 000', '1 180 000', '1 030 000', '1 140 000', '40 000']) {
      expect(gameClub).toContain(figure);
    }
    expect(bar).toContain('Bar</h3>');
    expect(labels(bar)).toEqual(['Sales', 'Cost of Goods Sold', 'Expenses', 'Profit']);
    for (const figure of ['520 000', '310 000', '40 000', '170 000']) {
      expect(bar).toContain(figure);
    }
    expect(html).toContain('UZS');
    expect(html).not.toContain('No entry');
  });

  it('names shortages charged to staff and repaid from salary, each opening its records (DASH-R53)', () => {
    const charged: DashboardDaySummary = {
      ...day,
      gameClub: { ...day.gameClub, salaryRepaidShortages: 12_000, profit: 1_018_000 },
      bar: { ...day.bar, cost: 280_000, chargedToStaff: 30_000, salaryRepaidShortages: 18_000, profit: 182_000 },
    };
    const html = render(<DashboardDayDetails summary={charged} paymentMethods={ALL} links={{ chargedToStaff: '/write-offs', salaryRepaidShortages: '/salaries/history' }} />);
    const [gameClub, bar] = blocks(html);
    expect(labels(gameClub)).toEqual(['Cash', 'Terminal', 'Card', 'PlayStation', 'New debts', 'Income', 'Expenses', 'Repaid from salary (shortages) · no cash', 'Profit', 'Received', 'Debts paid back']);
    expect(labels(bar)).toEqual(['Sales', 'Cost of Goods Sold', 'Charged to staff (shortages)', 'Expenses', 'Repaid from salary (shortages) · no cash', 'Profit']);
    expect(bar).toContain('−30 000');
    expect(bar).toContain('href="/write-offs"');
    expect(bar).toContain('href="/salaries/history"');
    // Without links the lines stay plain.
    expect(render(<DashboardDayDetails summary={charged} paymentMethods={ALL} />)).not.toContain('href=');
  });

  it('never adds the game club and the bar together', () => {
    const html = render(<DashboardDayDetails summary={day} paymentMethods={ALL} />);
    // Income plus sales, the two profits and the two expenses appear nowhere.
    expect(html).not.toContain('1 700 000');
    expect(html).not.toContain('1 200 000');
    expect(html).not.toContain('190 000');
    expect(html).not.toContain('Total');
  });

  it('hides a payment method the club does not use, unless it holds money that day', () => {
    const cashOnly = { ...day, gameClub: { ...day.gameClub, terminal: 0, card: 70_000 } };
    const [gameClub] = blocks(render(<DashboardDayDetails summary={cashOnly} paymentMethods={['cash']} />));
    // Terminal is off and empty: gone. Card is off but took 70 000 that day: shown.
    expect(labels(gameClub)).toEqual(['Cash', 'Card', 'PlayStation', 'New debts', 'Income', 'Expenses', 'Profit', 'Received', 'Debts paid back']);
    expect(gameClub).toContain('70 000');
    // An enabled method stays listed at zero.
    const [zeroCash] = blocks(render(
      <DashboardDayDetails summary={{ ...day, gameClub: { ...day.gameClub, cash: 0 } }} paymentMethods={['cash']} />,
    ));
    expect(labels(zeroCash).slice(0, 2)).toEqual(['Cash', 'Terminal']);
  });

  it('leaves new debts out when the day has none', () => {
    const [gameClub] = blocks(render(
      <DashboardDayDetails summary={{ ...day, gameClub: { ...day.gameClub, debtIncome: 0 } }} paymentMethods={ALL} />,
    ));
    expect(labels(gameClub)).not.toContain('New debts');
  });

  it('says "No entry" for a side that recorded nothing, instead of zeros', () => {
    const noBar = { ...day, bar: { recorded: false, sales: 0, cost: 0, chargedToStaff: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0 } };
    const [gameClub, bar] = blocks(render(<DashboardDayDetails summary={noBar} paymentMethods={ALL} />));
    expect(labels(bar)).toEqual(['Sales']);
    expect(bar).toContain('No entry');
    expect(bar).not.toMatch(/>0<\/span>/);
    expect(gameClub).not.toContain('No entry');

    const noGameClub = {
      ...day,
      gameClub: { recorded: false, cash: 0, terminal: 0, card: 0, playstation: 0, debtIncome: 0, income: 0, received: 0, debtsPaidBack: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0 },
    };
    const [emptyGameClub, fullBar] = blocks(render(<DashboardDayDetails summary={noGameClub} paymentMethods={ALL} />));
    expect(labels(emptyGameClub)).toEqual(['Income']);
    expect(emptyGameClub).toContain('No entry');
    expect(labels(fullBar)).toHaveLength(4);
  });

  it('still shows the expenses dated on a day a side has no entry', () => {
    const summary: DashboardDaySummary = {
      date: '2026-11-04',
      gameClub: { recorded: false, cash: 0, terminal: 0, card: 0, playstation: 0, debtIncome: 0, income: 0, received: 0, debtsPaidBack: 0, expenses: 75_000, salaryRepaidShortages: 0, profit: -75_000 },
      bar: { recorded: false, sales: 0, cost: 0, chargedToStaff: 0, expenses: 25_000, salaryRepaidShortages: 0, profit: -25_000 },
    };
    const [gameClub, bar] = blocks(render(<DashboardDayDetails summary={summary} paymentMethods={ALL} />));
    expect(labels(gameClub)).toEqual(['Income', 'Expenses']);
    expect(gameClub).toContain('75 000');
    expect(labels(bar)).toEqual(['Sales', 'Expenses']);
    expect(bar).toContain('25 000');
  });

  it('lists the money received under the profit, naming the debts paid back inside it only when above zero (D8)', () => {
    const [gameClub] = blocks(render(<DashboardDayDetails summary={day} paymentMethods={ALL} />));
    // Plain without links: a member who cannot open Reports.
    expect(gameClub).not.toContain('<a ');
    const [noPayback] = blocks(render(
      <DashboardDayDetails summary={{ ...day, gameClub: { ...day.gameClub, received: 1_100_000, debtsPaidBack: 0 } }} paymentMethods={ALL} />,
    ));
    expect(labels(noPayback).slice(-2)).toEqual(['Profit', 'Received']);
  });

  it('opens the day in Reports from the money received and the debts paid back', () => {
    const [gameClub] = blocks(render(
      <DashboardDayDetails
        summary={day}
        paymentMethods={ALL}
        links={{ received: '/reports?from=2026-11-02&to=2026-11-02&category=money_in', debtsPaidBack: '/reports?from=2026-11-02&to=2026-11-02&category=debt_payment' }}
      />,
    ));
    expect(gameClub).toContain('href="/reports?from=2026-11-02&amp;to=2026-11-02&amp;category=money_in"');
    expect(gameClub).toContain('href="/reports?from=2026-11-02&amp;to=2026-11-02&amp;category=debt_payment"');
    // Only those two rows are links; income and the rest stay plain.
    expect(gameClub.match(/<a /g)).toHaveLength(2);
  });

  it('leaves "Received" plain when nothing was received, even with a link to give it', () => {
    const [gameClub] = blocks(render(
      <DashboardDayDetails
        summary={{ ...day, gameClub: { ...day.gameClub, cash: 0, terminal: 0, card: 0, playstation: 0, income: 80_000, received: 0, debtsPaidBack: 0, profit: -70_000 } }}
        paymentMethods={ALL}
        links={{ received: '/reports?from=2026-11-02&to=2026-11-02&category=money_in' }}
      />,
    ));
    expect(labels(gameClub)).toContain('Received');
    expect(gameClub).not.toContain('category=money_in');
    expect(gameClub).not.toContain('<a ');
  });

  it('shows a debt paid back on a day with no entry as money received, its income still "No entry"', () => {
    const summary: DashboardDaySummary = {
      date: '2026-11-14',
      gameClub: { recorded: false, cash: 0, terminal: 0, card: 0, playstation: 0, debtIncome: 0, income: 0, received: 100_000, debtsPaidBack: 100_000, expenses: 0, salaryRepaidShortages: 0, profit: 0 },
      bar: { recorded: false, sales: 0, cost: 0, chargedToStaff: 0, expenses: 0, salaryRepaidShortages: 0, profit: 0 },
    };
    const [gameClub] = blocks(render(<DashboardDayDetails summary={summary} paymentMethods={ALL} />));
    expect(labels(gameClub)).toEqual(['Income', 'Received', 'Debts paid back']);
    expect(gameClub).toContain('No entry');
    expect(gameClub).toContain('100 000');
  });

  it('prints a loss in red with a real minus, and a profit in green', () => {
    const loss = {
      ...day,
      gameClub: { ...day.gameClub, expenses: 1_300_000, profit: -120_000 },
    };
    const [gameClub, bar] = blocks(render(<DashboardDayDetails summary={loss} paymentMethods={ALL} />));
    expect(gameClub).toContain('−120 000');
    expect(gameClub).toMatch(/text-danger-600[^>]*><span[^>]*><span[^>]*>−120 000/);
    expect(gameClub).not.toContain('text-success-600');
    expect(bar).toMatch(/text-success-600[^>]*><span[^>]*><span[^>]*>170 000/);
    expect(bar).not.toContain('text-danger-600');

    // A profit of exactly zero is neither.
    const flat = render(
      <DashboardDayDetails
        summary={{ ...day, gameClub: { ...day.gameClub, profit: 0 }, bar: { ...day.bar, profit: 0 } }}
        paymentMethods={ALL}
      />,
    );
    expect(flat).not.toContain('text-success-600');
    expect(flat).not.toContain('text-danger-600');
  });
});
