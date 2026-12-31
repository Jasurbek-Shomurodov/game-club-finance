import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import type { MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import type { SalaryEmployee } from '@/lib/calculations/salaries';
import { EMPTY_SALARY_EMPLOYEE_FIGURES, type SalaryEmployeeFigures } from '@/lib/calculations/salaryOverview';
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
  date: '2026-12-14',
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
/** Ali's salary figures: owed more than any source holds below, unless a test says otherwise. */
const owing = (maxPayment: number, outstanding = 0): Record<string, SalaryEmployeeFigures> => ({
  e1: { ...EMPTY_SALARY_EMPLOYEE_FIGURES, balance: maxPayment, owed: maxPayment, maxPayment, loans: { ...EMPTY_SALARY_EMPLOYEE_FIGURES.loans, outstanding } },
});

function render(entry: Partial<EntryFormState> = {}, state: Partial<typeof sources.current> = {}, member: Partial<typeof club> = {}, figures = owing(100_000_000)) {
  sources.current = { holdings: HOLDINGS, loading: false, refreshing: false, error: false, ...state };
  Object.assign(club, { role: 'owner', featureAccess: [] }, member);
  const props: OperationsFormsProps = {
    employees: [employee], figures, today: '2026-12-08', month: '2026-12', isOwner: club.role === 'owner', loading: false, loadError: false,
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

  it('refuses an amount above the bar till, the same till under every method, and says how sales get into it (SAL-R84)', () => {
    const html = render({ payment_source: 'bar', amount: '70 000' });
    expect(html).toContain(`Available: ${uzs(60_000)}`);
    expect(html).toContain(messages.expenses.barTillInsufficientCollected);
    expect(html).toContain(messages.expenses.barTillHint);
    expect(html).toContain(`Cash · ${uzs(60_000)}`);
    expect(html).toContain(`Terminal · ${uzs(60_000)}`);
    expect(submitDisabled(html)).toBe(true);
    expect(submitDisabled(render({ payment_source: 'bar', amount: '60 000' }))).toBe(false);
  });

  it('names collected bar money only to a member who may pay from it', () => {
    const html = render({ payment_source: 'bar', amount: '70 000' }, {}, { role: 'admin', featureAccess: ['salaries'] });
    expect(html).toContain(messages.expenses.barTillInsufficient);
    expect(html).not.toContain('collected bar money');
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
    date: '2026-12-14',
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

describe('only the owner is offered Terminal money (SAL-R85)', () => {
  const member = { role: 'admin', featureAccess: ['salaries', 'collection'] };
  const terminal = '<option value="terminal"';

  it('leaves Terminal out for an admin from every source, and says whose it is', () => {
    for (const payment_source of ['game_club', 'collected', 'bar'] as const) {
      for (const kind of ['payment', 'advance', 'loan'] as const) {
        const html = render({ payment_source, kind }, {}, member);
        expect(html).toContain('<option value="cash"');
        expect(html).not.toContain(terminal);
        expect(html).toContain(messages.common.terminalOwnerOnly);
      }
    }
    // Collected bar money is cash for everyone: Terminal is not missing there.
    expect(render({ payment_source: 'collected_bar' }, {}, member)).not.toContain(messages.common.terminalOwnerOnly);
  });

  it('never suggests Terminal money to an admin, and is as it was for the owner', () => {
    const holdings: MoneySourceHoldings = {
      ...HOLDINGS,
      methodLeft: { cash: 0, terminal: 200_000, card: 0, playstation: 0, usd: 0 },
      collected: parseCollectionBalances({ cash: { till: 0, collected: 0 }, terminal: { till: 200_000, collected: 80_000 }, bar: { till: 0, collected: 0 } }),
    };
    expect(render({}, { holdings }, member)).not.toContain('No money is left here');
    const html = render({}, { holdings });
    expect(html).toContain(`Game Club money · Terminal: ${uzs(200_000)}.`);
    expect(html).toContain(terminal);
    expect(html).not.toContain(messages.common.terminalOwnerOnly);
  });
});

describe('a payment never goes above the balance (SAL-R39)', () => {
  const balanceLine = (amount: number) => `At most the balance: ${uzs(amount)}. For more, record an advance.`;

  it('says the balance is the most once the amount reaches it, with a switch to an advance, and keeps showing what the source holds', () => {
    // 300 000 owed, the till's cash holds 500 000: the balance is what limits the payment.
    const html = render({ amount: '300 000' }, {}, {}, owing(300_000));
    expect(html).toContain(balanceLine(300_000));
    expect(html).toContain('>Record as advance<');
    expect(html).toContain(`Available: ${uzs(500_000)}`);
  });

  it('says nothing below the balance, or when the source holds less than the balance', () => {
    expect(render({ amount: '100 000' }, {}, {}, owing(300_000))).not.toContain('At most the balance');
    // 2 433 651 owed, the till's cash holds 500 000: the source is what limits the payment (SAL-R76).
    expect(render({ amount: '500 000' }, {}, {}, owing(2_433_651))).not.toContain('At most the balance');
  });

  it('shows the line before anything is typed when nothing is owed, a settled balance or an advance', () => {
    const html = render({}, {}, {}, owing(0));
    expect(html).toContain(balanceLine(0));
    expect(html).toContain('>Record as advance<');
  });

  it('lets an advance, a loan and a debt repayment go without the line', () => {
    for (const kind of ['advance', 'loan', 'loan_repayment'] as const) {
      expect(render({ kind, amount: '300 000' }, {}, {}, owing(0, 500_000))).not.toContain('At most the balance');
    }
  });

  it('says nothing until an employee is chosen and the page\'s figures are read', () => {
    // Sets the source balances the renders below read.
    expect(render({}, {}, {}, owing(0))).toContain(balanceLine(0));
    const props = (overrides: Partial<OperationsFormsProps>) => renderToStaticMarkup(
      <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <OperationsForms
            employees={[employee]} figures={owing(0)} today="2026-12-08" month="2026-12" isOwner loading={false} loadError={false}
            savingTarget={null} setupMode="new" entrySelected={employee} selectedEmployee={null}
            employeeForm={employeeForm} setEmployeeForm={() => {}} entryForm={entryForm} setEntryForm={() => {}}
            entryError="" employeeError="" onSetupModeChange={() => {}} onSelectSetupEmployee={() => {}} onOpenEntry={() => {}} onSubmit={() => {}}
            {...overrides}
          />
        </NextIntlClientProvider>
      </AppLocaleContext.Provider>,
    );
    expect(props({ entrySelected: null })).not.toContain('At most the balance');
    expect(props({ loading: true })).not.toContain('At most the balance');
    expect(props({ loadError: true })).not.toContain('At most the balance');
  });
});

describe('the balance tile shows what this month left (SAL-R82)', () => {
  /** Muhammad's December (owner's report, 14 Dec 2026): earned 1 923 193, paid 1 100 000, and `carriedIn` from November. */
  const december = (carriedIn: number, paid = 1_100_000): Record<string, SalaryEmployeeFigures> => {
    const earnings = { base: 1_800_000, kpi: 123_193, bonus: 0, fine: 0, earned: 1_923_193, paid };
    const left = earnings.earned - earnings.paid;
    const balance = carriedIn + left;
    return {
      e1: {
        ...EMPTY_SALARY_EMPLOYEE_FIGURES, balance, owed: Math.max(0, balance), maxPayment: Math.max(0, balance),
        month: { ...EMPTY_SALARY_EMPLOYEE_FIGURES.month, earnings, carriedIn, closing: balance, left },
      },
    };
  };
  /** The page's text without its markup. */
  const text = (html: string) => html.replace(/<[^>]+>/g, '');
  const leftLine = (amount: string) => `Left for December 2026: ${amount}`;

  it('shows the month\'s left, earned and paid, and what was carried, adding up to the balance', () => {
    const html = text(render({}, {}, {}, december(1_610_458)));
    // The tile's figure (its digits roll, so the static markup also holds the digit wheels), then the month's lines.
    expect(html).toContain(`${formatCurrency(2_433_651)}UZS${leftLine(uzs(823_193))}`);
    expect(html).toContain(leftLine(uzs(823_193)));
    expect(html).toContain(`Earned ${formatCurrency(1_923_193)} · Paid ${formatCurrency(1_100_000)}`);
    expect(html).toContain(`${messages.salaries.breakdownCarried}: ${formatCurrency(1_610_458)}`);
    expect(823_193 + 1_610_458).toBe(2_433_651);
  });

  it('shows a carried advance with a minus', () => {
    expect(text(render({}, {}, {}, december(-300_000)))).toContain(`${messages.salaries.breakdownCarried}: −${formatCurrency(300_000)}`);
  });

  it('leaves the carried line out when nothing was carried', () => {
    const html = text(render({}, {}, {}, december(0)));
    expect(html).toContain(leftLine(uzs(823_193)));
    expect(html).not.toContain(messages.salaries.breakdownCarried);
  });

  it('names a month paid ahead an advance, with a minus, never as a positive left', () => {
    // Paid 2 123 193 against 1 923 193 earned this month, with 1 610 458 carried in: balance 1 410 458.
    const html = text(render({}, {}, {}, december(1_610_458, 2_123_193)));
    expect(html).toContain(`Advance for December 2026: −${uzs(200_000)}`);
    expect(html).not.toContain('Left for December 2026');
    // The tile's figure (its digits roll, so the static markup also holds the digit wheels), then the month's lines.
    expect(html).toContain(`${formatCurrency(1_410_458)}UZSAdvance for December 2026`);
  });

  it('shows with every kind that shows the balance tile, not with the Owes tile of a loan', () => {
    for (const kind of ['advance', 'bonus', 'fine', 'absence'] as const) {
      expect(text(render({ kind }, {}, {}, december(1_610_458)))).toContain(leftLine(uzs(823_193)));
    }
    expect(text(render({ kind: 'loan' }, {}, {}, december(1_610_458)))).not.toContain('Left for December 2026');
  });

  it('shows nothing before an employee is chosen, or while the page\'s figures load or failed', () => {
    render({}, {}, {}, december(1_610_458));
    const props = (overrides: Partial<OperationsFormsProps>) => text(renderToStaticMarkup(
      <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
        <NextIntlClientProvider locale="en" messages={messages}>
          <OperationsForms
            employees={[employee]} figures={december(1_610_458)} today="2026-12-08" month="2026-12" isOwner loading={false} loadError={false}
            savingTarget={null} setupMode="new" entrySelected={employee} selectedEmployee={null}
            employeeForm={employeeForm} setEmployeeForm={() => {}} entryForm={entryForm} setEntryForm={() => {}}
            entryError="" employeeError="" onSetupModeChange={() => {}} onSelectSetupEmployee={() => {}} onOpenEntry={() => {}} onSubmit={() => {}}
            {...overrides}
          />
        </NextIntlClientProvider>
      </AppLocaleContext.Provider>,
    ));
    expect(props({})).toContain(leftLine(uzs(823_193)));
    for (const overrides of [{ entrySelected: null }, { loading: true }, { loadError: true }]) {
      const html = props(overrides);
      expect(html).not.toContain('Left for December 2026');
      expect(html).not.toContain(messages.salaries.breakdownCarried);
    }
  });
});
