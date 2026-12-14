import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import type { MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import type { SalaryEmployee } from '@/lib/calculations/salaries';
import { formatCurrency } from '@/lib/formatters';
import { OperationsForms, type EmployeeFormState, type EntryFormState, type OperationsFormsProps } from './OperationsForms';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/salaries/operations',
  useSearchParams: () => new URLSearchParams(),
}));

const club = vi.hoisted(() => ({ role: 'owner', featureAccess: [] as string[] }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club', enabledPaymentMethods: ['cash', 'terminal'], role: club.role, featureAccess: club.featureAccess }),
}));

const sources = vi.hoisted(() => ({
  current: { holdings: null as unknown as MoneySourceHoldings, loading: false, refreshing: false, error: false },
}));
vi.mock('@/lib/useMoneySourceHoldings', () => ({
  useMoneySourceHoldings: () => ({
    holdings: sources.current.holdings,
    collected: { data: sources.current.holdings.collected },
    loading: sources.current.loading,
    refreshing: sources.current.refreshing,
    error: sources.current.error,
    reload: async () => {},
  }),
}));

const HOLDINGS: MoneySourceHoldings = {
  methodLeft: { cash: 900_000, terminal: 200_000, card: 0, playstation: 0, usd: 0 },
  collected: parseCollectionBalances({
    cash: { till: 500_000, collected: 300_000 },
    terminal: { till: 250_000, collected: 80_000 },
    bar: { till: 60_000, collected: 0 },
  }),
  reserveSums: 1_000_000,
};

const employee: SalaryEmployee = { id: 'e1', club_id: 'club', name: 'Ali', job_title: 'Admin', joined_on: '2026-11-01' };
const employeeForm: EmployeeFormState = {
  id: 'new', name: '', job_title: '', date: '2026-12-08', salary_type: 'daily', amount: '0', kpi: '0',
  kpi_basis: 'overall_profit', kpi_game_club: true, kpi_bar: true, active: true,
};
const entryForm: EntryFormState = {
  id: 'r1', kind: 'payment', amount: '', date: '2026-12-08', comment: '', payment_method: 'cash', payment_source: 'game_club', repaid_from: 'salary',
};
const uzs = (amount: number) => `${formatCurrency(amount)} UZS`;

function render(entry: Partial<EntryFormState> = {}, state: Partial<typeof sources.current> = {}, member: Partial<typeof club> = {}) {
  sources.current = { holdings: HOLDINGS, loading: false, refreshing: false, error: false, ...state };
  Object.assign(club, { role: 'owner', featureAccess: [] }, member);
  const props: OperationsFormsProps = {
    employees: [employee], figures: {}, today: '2026-12-08', isOwner: club.role === 'owner', loading: false, loadError: false,
    savingTarget: null, setupMode: 'new', entrySelected: employee, selectedEmployee: null,
    employeeForm, setEmployeeForm: () => {}, entryForm: { ...entryForm, ...entry }, setEntryForm: () => {},
    entryError: '', employeeError: '', onSetupModeChange: () => {}, onSelectSetupEmployee: () => {}, onOpenEntry: () => {}, onSubmit: () => {},
  };
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <OperationsForms {...props} />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

/** Whether the record button is disabled (its class names hold `disabled:` styles too). */
const submitDisabled = (html: string) => /\sdisabled=""/.test(html.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? '');

describe('the salary record form shows what "Paid from" holds (SAL-R75)', () => {
  it('shows each method\'s figure for the chosen source and what the chosen method holds next to the amount', () => {
    const html = render();
    expect(html).toContain(`Cash · ${uzs(500_000)}`);
    expect(html).toContain(`Terminal · ${uzs(200_000)}`);
    expect(html).toContain(`Available: ${uzs(500_000)}`);
    expect(html).toContain(messages.salaries.tillBalancesHint);
    expect(submitDisabled(html)).toBe(false);
  });

  it('refuses an amount above what the till holds, as the expense form does', () => {
    const html = render({ amount: '600 000' });
    expect(html).toContain(`Only ${uzs(500_000)} is left in this payment method.`);
    expect(submitDisabled(html)).toBe(true);
  });

  it('reads collected money for collected money', () => {
    const html = render({ payment_source: 'collected', amount: '100 000', payment_method: 'terminal' });
    expect(html).toContain(`Terminal · ${uzs(80_000)}`);
    expect(html).toContain(`Available: ${uzs(80_000)}`);
    expect(submitDisabled(html)).toBe(true);
  });

  it('does not block above the bar till, which the database never checks (the form caps the amount first, SAL-R76)', () => {
    const html = render({ payment_source: 'bar', amount: '70 000' });
    expect(html).toContain(`Available: ${uzs(60_000)}`);
    expect(html).toContain(`Only ${uzs(60_000)} is left in this payment method.`);
    expect(html).toContain(messages.salaries.barTillHint);
    // The bar's terminal is not read: no figure under it.
    expect(html).toContain('>Terminal<');
    expect(submitDisabled(html)).toBe(false);
  });

  it('shows the reserve\'s sums next to the amount, with no method field', () => {
    const html = render({ payment_source: 'reserve', kind: 'advance', amount: '50 000' });
    expect(html).toContain(`Available: ${uzs(1_000_000)}`);
    expect(html).not.toContain('salary-entry-method');
  });

  it('shows no figure while the balances load, and a retry when they fail', () => {
    const loading = render({ amount: '600 000' }, { loading: true });
    expect(loading).not.toContain('Available:');
    expect(loading).toContain('>Cash<');
    expect(submitDisabled(loading)).toBe(false);
    expect(render({}, { error: true })).toContain(messages.expenses.balancesLoadError);
  });

  it('reads nothing for a bonus, which moves no money', () => {
    const html = render({ kind: 'bonus', amount: '600 000' });
    expect(html).not.toContain('Available:');
  });
});

describe('the record form says where the money is when the till is empty (SAL-R79)', () => {
  // A closed day: closing it collected the till into collected money.
  const CLOSED_DAY: MoneySourceHoldings = {
    methodLeft: { cash: 4_538_000, terminal: 14_514_000, card: 0, playstation: 0, usd: 0 },
    collected: parseCollectionBalances({
      cash: { till: 0, collected: 4_538_000 },
      terminal: { till: 0, collected: 14_514_000 },
      bar: { till: 0, collected: 0 },
    }),
    reserveSums: 1_000_000,
  };
  const closed = { holdings: CLOSED_DAY };

  it('names collected money and what it holds, with a switch to it', () => {
    const html = render({ payment_method: 'terminal' }, closed);
    expect(html).toContain(`Available: ${uzs(0)}`);
    expect(html).toContain(`No money is left here. Collected money · Terminal: ${uzs(14_514_000)}.`);
    expect(html).toContain('>Pay from there<');
  });

  it('says nothing while the chosen source holds money, while the balances load, or for a bonus', () => {
    expect(render({ payment_source: 'collected', payment_method: 'terminal' }, closed)).not.toContain('No money is left here');
    expect(render({}, { ...closed, loading: true })).not.toContain('No money is left here');
    // Re-read after a save: the balances on screen may be from before it, so nothing is suggested yet.
    expect(render({}, { ...closed, refreshing: true })).not.toContain('No money is left here');
    expect(render({ kind: 'bonus' }, closed)).not.toContain('No money is left here');
    expect(render()).not.toContain('No money is left here');
  });

  it('names no collected amount and offers no switch to a member who may not pay from collected money', () => {
    const html = render({ payment_method: 'terminal' }, closed, { role: 'admin', featureAccess: ['salaries'] });
    expect(html).not.toContain('<option value="collected"');
    expect(html).toContain(messages.expenses.heldCollectedNoAccess);
    expect(html).not.toContain(formatCurrency(14_514_000));
    expect(html).not.toContain('>Pay from there<');
  });

  it('offers the switch to a member with the collection feature', () => {
    const html = render({ payment_method: 'cash' }, closed, { role: 'admin', featureAccess: ['salaries', 'collection'] });
    expect(html).toContain(`Collected money · Cash: ${uzs(4_538_000)}.`);
    expect(html).toContain('>Pay from there<');
  });
});
