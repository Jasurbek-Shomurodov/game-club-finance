import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { formatCurrency } from '@/lib/formatters';
import { buildOwnerProfitBalances } from '@/lib/calculations/ownerProfitView';
import type { CollectionBalances } from '@/lib/calculations/collectedMoney';
import { EMPTY_OWNER_MONEY, type OwnerMoneyData } from '@/lib/usecases/ownerProfit';

/**
 * The page's own wiring of collected money (OWN-R05, R07, R24, R31, R52): which
 * parts wait for it, which are left out, and where the one retry stands. The
 * figures themselves are tested in `ownerProfitView.test.ts`.
 */
type Read = { data?: unknown; loading?: boolean; error?: boolean };
const page = vi.hoisted(() => ({
  role: 'owner',
  today: '2026-12-20',
  owner: null as unknown,
  collected: {} as Read,
  barShare: {} as Read,
}));

vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', role: page.role, featureAccess: null, businessDayStartHour: 0, enabledPaymentMethods: ['cash', 'terminal', 'card'] }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => page.today }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/useOwnerProfit', () => ({
  useOwnerProfit: () => ({ data: page.owner, loading: false, refreshing: false, error: false, reload: async () => undefined, setData: () => undefined, loadKey: 'key' }),
}));
vi.mock('@/lib/useClubQuery', () => ({
  // The two collected reads are told apart by the reader each one calls; every other read is empty.
  useClubQuery: (load: unknown, initial: unknown) => {
    const source = String(load);
    const read: Read = source.includes('fetchCollectionBalances') ? page.collected : source.includes('loadBarShareReads') ? page.barShare : {};
    return { data: read.data ?? initial, loading: read.loading ?? false, error: read.error ?? false, refreshing: false, reload: async () => undefined, setData: () => undefined };
  },
}));
// The withdraw dialog's body and the collapsed payment methods are drawn open.
vi.mock('@/components/PresentationFoundation', async (original) => ({
  ...await original<typeof import('@/components/PresentationFoundation')>(),
  Modal: ({ title, children }: { title: ReactNode; children: ReactNode }) => (title === messages.moneyTaken.recordTitle ? <div data-part="dialog">{children}</div> : null),
}));
vi.mock('./MonthSummaryCard', async (original) => {
  const actual = await original<typeof import('./MonthSummaryCard')>();
  return {
    ...actual,
    MonthSummaryCard: (props: ComponentProps<typeof actual.MonthSummaryCard>) => (
      <><actual.MonthSummaryCard {...props} /><div data-part="methods">{props.methods}</div><div data-part="rest" /></>
    ),
  };
});

import MoneyTakenPage from './MoneyTakenPage';

/** The month's cash: 1 000 000 earned by the Game Club, and the bar's sales. */
function ownerMoney(month: string, barSales = 300_000): OwnerMoneyData {
  return {
    ...EMPTY_OWNER_MONEY,
    ...buildOwnerProfitBalances({
      balances: { kind: 'ledgers', rows: {
        cashRows: [{ date: `${month}-10`, cash_income: 1_000_000, terminal_income: 0, card_income: 0 }],
        stockRows: barSales ? [{ date: `${month}-10`, bar_income: barSales, bar_profit: barSales, bar_cost: 0, sold_quantity: 1 }] : [],
        purchaseRows: [], expenseRows: [], debtPaymentRows: [], withdrawalRows: [],
      } },
      withdrawalMethods: null, carryovers: [], reserveEntries: [], reserveExpenses: [], exchangeRows: [], throughDate: page.today,
    }),
    methodsSupported: true, reserveSupported: true, poolWithdrawalsSupported: true,
  };
}
function balances(cash: number): CollectionBalances {
  const none = { till: 0, collected: 0 };
  return {
    cash: { till: 1_000_000 - cash, collected: cash }, terminal: none, card: none, playstation: none,
    bar: { ...none, collectedSpendable: 0, monthSales: 0 },
  } as unknown as CollectionBalances;
}

function render() {
  const html = renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><MoneyTakenPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
  const [card, afterCard] = html.split('<div data-part="methods">');
  const [methods, rest] = afterCard.split('<div data-part="rest">');
  const [below, dialog = ''] = rest.split('<div data-part="dialog">');
  return { html, card, methods, below, dialog };
}

const amount = (value: number) => formatCurrency(value);
const count = (html: string, text: string) => html.split(text).length - 1;
const ROW = 'Of what&#x27;s left, already collected';
const COLUMN = messages.moneyTaken.collectedColumn;
const RETRY = messages.moneyTaken.collectedLoadError;
const NOT_COLLECTED = 'Not yet collected for December 2026: ';

beforeEach(() => {
  page.role = 'owner';
  page.today = '2026-12-20';
  page.owner = ownerMoney('2026-12');
  page.collected = { data: balances(600_000) };
  page.barShare = {};
});

describe('Owner Profit and collected money', () => {
  it('shows the whole left to take, and says on the reserve card that it can put in only what is not collected', () => {
    const { card, methods, below, dialog } = render();
    expect(card).toContain(`>${amount(1_300_000)}<`);
    expect(card).toContain(`>${amount(1_000_000)}<`);
    expect(count(card, ROW)).toBe(1);
    expect(methods).toContain(COLUMN);
    expect(methods.indexOf(messages.moneyTaken.monthlyRemaining)).toBeLessThan(methods.indexOf(COLUMN));
    expect(below).toContain(`${NOT_COLLECTED}${amount(400_000)}`);
    expect(below).toContain(`Put all in · ${amount(400_000)}`);
    expect(dialog).toContain(messages.moneyTaken.poolProfitHint);
    expect(dialog).not.toContain(messages.moneyTaken.noMethodAvailable);
  });

  it('never shows the reserve card\'s amounts as zero while collected money is unknown', () => {
    page.collected = { loading: true };
    const loading = render();
    expect(loading.below).not.toContain(NOT_COLLECTED);
    expect(loading.below).not.toContain(`Put all in · ${amount(0)}`);
    expect(count(loading.below, 'Put all in · —')).toBe(2);
    expect(loading.card).toContain(`>${amount(1_300_000)}<`);
    page.collected = { error: true };
    const failed = render();
    expect(count(failed.below, `${NOT_COLLECTED}—`)).toBe(2);
    expect(count(failed.below, 'Put all in · —')).toBe(2);
  });

  it('says that no method has money not yet collected once all of it is, and that none is left with nothing collected', () => {
    page.collected = { data: balances(1_000_000) };
    expect(render().dialog).toContain(messages.moneyTaken.noMethodNotCollected);
    page.owner = { ...EMPTY_OWNER_MONEY, methodsSupported: true, poolWithdrawalsSupported: true };
    page.collected = { data: balances(0) };
    const { dialog } = render();
    expect(dialog).toContain(messages.moneyTaken.noMethodAvailable);
    expect(dialog).not.toContain(messages.moneyTaken.noMethodNotCollected);
  });

  it('waits with the collected row and column only where something can be collected', () => {
    page.collected = { loading: true };
    expect(count(render().card, ROW)).toBe(2);
    // The bar has nothing left: no row for it.
    page.owner = ownerMoney('2026-12', 0);
    expect(count(render().card, ROW)).toBe(1);
    expect(render().methods).toContain(COLUMN);
    // Nothing left at all: no row, no column.
    page.owner = { ...EMPTY_OWNER_MONEY, methodsSupported: true };
    expect(count(render().card, ROW)).toBe(0);
    expect(render().methods).not.toContain(COLUMN);
    // November 2026: bar money could not be collected yet.
    page.today = '2026-11-20';
    page.owner = ownerMoney('2026-11');
    expect(count(render().card, ROW)).toBe(1);
  });

  it('offers one retry outside the dialog: in the tiles when their read failed, else in the month card', () => {
    page.collected = { error: true };
    const tiles = render();
    expect(tiles.card).not.toContain(RETRY);
    expect(count(tiles.below, RETRY)).toBe(1);
    // January also reads December's day for the bar's share; only that one fails.
    page.today = '2027-01-20';
    page.owner = ownerMoney('2027-01');
    page.collected = { data: balances(600_000) };
    page.barShare = { error: true };
    for (const role of ['owner', 'admin']) {
      page.role = role;
      const share = render();
      expect(count(share.card, RETRY)).toBe(1);
      expect(share.below).not.toContain(RETRY);
      expect(share.below).toContain(amount(600_000));
    }
    page.barShare = { data: { takeableByMonth: {}, heldToday: null } };
    expect(render().html).not.toContain(RETRY);
  });
});
