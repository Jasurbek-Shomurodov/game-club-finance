import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import type { MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import { formatCurrency } from '@/lib/formatters';
import ExpenseRegistrationForm from './ExpenseRegistrationForm';

/**
 * The expense form says where the money is when the chosen source holds nothing
 * (REP-R91), through the same rule as the salary record form (SAL-R79).
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/reports',
  useSearchParams: () => new URLSearchParams(),
}));

const club = vi.hoisted(() => ({ role: 'owner', featureAccess: [] as string[] }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({
    selectedClubId: 'club', businessDayStartHour: 6, enabledPaymentMethods: ['cash', 'terminal'],
    role: club.role, featureAccess: club.featureAccess,
  }),
}));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => '2026-12-14' }));
vi.mock('@/lib/useCollectedDay', () => ({ useCollectedDay: () => false }));

const sources = vi.hoisted(() => ({ holdings: null as unknown as MoneySourceHoldings, loading: false, refreshing: false }));
vi.mock('@/lib/useMoneySourceHoldings', () => ({
  useMoneySourceHoldings: () => ({
    holdings: sources.holdings,
    methodBalances: { data: { balances: sources.holdings.methodLeft, usdRate: null, usdCostRate: null }, loading: false, error: false, reload: async () => {} },
    collected: { data: sources.holdings.collected, loading: false, error: false, reload: async () => {} },
    reserve: { data: null, loading: false, error: false, reload: async () => {} },
    loading: sources.loading,
    refreshing: sources.refreshing,
    error: false,
    reload: async () => {},
  }),
}));

const uzs = (amount: number) => `${formatCurrency(amount)} UZS`;
// A closed day: closing it collected the till into collected money.
const CLOSED_DAY: MoneySourceHoldings = {
  date: '2026-12-14',
  methodLeft: { cash: 4_538_000, terminal: 14_514_000, card: 0, playstation: 0, usd: 0 },
  collected: parseCollectionBalances({
    cash: { till: 0, collected: 4_538_000 },
    terminal: { till: 0, collected: 14_514_000 },
    bar: { till: 0, collected: 0 },
  }),
  reserveSums: null,
};
const OPEN_DAY: MoneySourceHoldings = {
  ...CLOSED_DAY,
  collected: parseCollectionBalances({ cash: { till: 300_000, collected: 0 }, terminal: { till: 0, collected: 0 }, bar: { till: 0, collected: 0 } }),
};

function render(holdings: MoneySourceHoldings, { loading = false, refreshing = false, member = {} }: { loading?: boolean; refreshing?: boolean; member?: Partial<typeof club> } = {}) {
  Object.assign(sources, { holdings, loading, refreshing });
  Object.assign(club, { role: 'owner', featureAccess: [] }, member);
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ExpenseRegistrationForm />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('the expense form says where the money is (REP-R91)', () => {
  it('names collected money and what it holds in the chosen method, with a switch to it', () => {
    const html = render(CLOSED_DAY);
    expect(html).toContain(`Available: ${uzs(0)}`);
    expect(html).toContain(`No money is left here. Collected money · Cash: ${uzs(4_538_000)}.`);
    expect(html).toContain('>Pay from there<');
  });

  it('says nothing while the till holds money, while the balances load, or while they are re-read after a save', () => {
    expect(render(OPEN_DAY)).not.toContain('No money is left here');
    expect(render(CLOSED_DAY, { loading: true })).not.toContain('No money is left here');
    expect(render(CLOSED_DAY, { refreshing: true })).not.toContain('No money is left here');
  });

  it('names no collected amount and offers no switch to a member who may not pay from collected money', () => {
    const html = render(CLOSED_DAY, { member: { role: 'admin', featureAccess: ['expenses'] } });
    expect(html).toContain(messages.expenses.heldCollectedNoAccess);
    expect(html).not.toContain(formatCurrency(4_538_000));
    expect(html).not.toContain('>Pay from there<');
  });
});
