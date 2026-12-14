import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { SalaryEmployee } from '@/lib/calculations/salaries';
import { EMPTY_SALARY_EMPLOYEE_FIGURES, type SalaryEmployeeFigures } from '@/lib/calculations/salaryOverview';
import { formatCurrency } from '@/lib/formatters';
import { EmployeesView, type EmployeesViewProps } from './EmployeesView';

/** The employee card's figures add up on the card (SAL-R80): earned, paid and what earlier months carried in. */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, prefetch: () => {} }),
  usePathname: () => '/salaries/employees',
  useSearchParams: () => new URLSearchParams(),
}));

const employee: SalaryEmployee = { id: 'e1', club_id: 'club', name: 'Muhammad', job_title: 'Admin', joined_on: '2026-11-21' };
const uzs = (amount: number) => `${formatCurrency(amount)} UZS`;

/** One employee's December: earned 1 923 193, paid 1 100 000, and `carriedIn` from November. */
function figures(carriedIn: number): SalaryEmployeeFigures {
  const earnings = { base: 1_800_000, kpi: 123_193, bonus: 0, fine: 0, earned: 1_923_193, paid: 1_100_000 };
  const closing = carriedIn + earnings.earned - earnings.paid;
  return {
    ...EMPTY_SALARY_EMPLOYEE_FIGURES,
    balance: closing,
    month: { ...EMPTY_SALARY_EMPLOYEE_FIGURES.month, earnings, carriedIn, closing, left: earnings.earned - earnings.paid },
  };
}

function render(carriedIn: number) {
  const props: EmployeesViewProps = {
    employees: [employee],
    summaries: new Map([[employee.id, { current: undefined, display: undefined, status: 'active', deactivatesOn: undefined, deactivatedFrom: undefined }]]),
    month: '2026-12',
    figures: { [employee.id]: figures(carriedIn) },
    inactiveDue: 0, loading: false, loadError: false, isOwner: false, savingTarget: null,
    onEdit: () => {}, onSetActive: () => {}, onDelete: () => {},
  };
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <EmployeesView {...props} />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

/** The card's rows (the modal is closed, so only the card renders), label to value. */
function cardRows(html: string): Map<string, string> {
  return new Map([...html.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>/g)].map(([, label, value]) => [label, value]));
}

describe('the employee card shows what earlier months carried in (SAL-R80)', () => {
  it('lists the carried amount after the month\'s paid, so earned − paid + carried is the balance shown', () => {
    const html = render(1_610_458);
    const rows = cardRows(html);
    expect(rows.get('Earned · December 2026')).toBe(uzs(1_923_193));
    expect(rows.get('Paid · December 2026')).toBe(uzs(1_100_000));
    expect(rows.get(messages.salaries.breakdownCarried)).toBe(uzs(1_610_458));
    const labels = [...rows.keys()];
    expect(labels.indexOf(messages.salaries.breakdownCarried)).toBe(labels.indexOf('Paid · December 2026') + 1);
    expect(1_923_193 - 1_100_000 + 1_610_458).toBe(2_433_651);
    expect(html).toContain(formatCurrency(2_433_651));
  });

  it('shows a carried advance with a minus, as the balance modal does', () => {
    const rows = cardRows(render(-300_000));
    expect(rows.get(messages.salaries.breakdownCarried)).toBe(`−${uzs(300_000)}`);
  });

  it('leaves the row out when nothing was carried', () => {
    expect(render(0)).not.toContain(messages.salaries.breakdownCarried);
  });
});
