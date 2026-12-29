import { act, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { NO_MONEY_SOURCE_HOLDINGS, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import messages from '@/messages/en.json';

/** Bar money in the expense form holds what the bar till holds and is never overspent (REP-R99, migration 255). */
interface Control { value: string; onChange: (value: string) => void; options: { value: string }[] }
const form = vi.hoisted(() => ({
  role: 'owner',
  featureAccess: [] as string[],
  holdings: null as unknown,
  controls: {} as Record<string, unknown>,
  amount: null as unknown,
  errors: [] as unknown[],
}));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club', businessDayStartHour: 6, enabledPaymentMethods: METHODS, role: form.role, featureAccess: form.featureAccess }),
}));
const METHODS = ['cash', 'terminal'];
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}), mutateFinanceRequest: async () => new Response('{}', { status: 500 }) }));
vi.mock('@/lib/supabase/expensePresets', () => ({ fetchExpensePresets: async () => ({ presets: [] }) }));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => '2026-12-29' }));
vi.mock('@/lib/useCollectedDay', () => ({ useCollectedDay: () => false }));
vi.mock('@/lib/useMoneySourceHoldings', () => ({
  useMoneySourceHoldings: () => {
    const query = (data: unknown) => ({ data, loading: false, error: false, reload: async () => {} });
    const holdings = form.holdings as MoneySourceHoldings;
    return {
      holdings, methodBalances: query(null), collected: query(holdings.collected), reserve: query(null),
      loading: false, refreshing: false, error: false, reload: async () => {},
    };
  },
}));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Field: (props: { error?: unknown; children?: ReactNode }) => { if (props.error) form.errors.push(props.error); return props.children ?? null; },
    SegmentedControl: (props: { label: string }) => { form.controls[props.label] = props; return null; },
    CurrencyInput: (props: unknown) => { form.amount = props; return null; },
    DatePicker: nothing, Select: nothing, NoteField: nothing, Button: nothing, InlineAlert: nothing,
  };
});

import ExpenseRegistrationForm from './ExpenseRegistrationForm';

let unmount: (() => void) | undefined;
const open = async (bar: Record<string, number>, member: Partial<typeof form> = {}) => {
  Object.assign(form, { holdings: { ...NO_MONEY_SOURCE_HOLDINGS, date: '2026-12-29', collected: parseCollectionBalances({ cash: { till: 5, collected: 0 }, bar }) }, ...member });
  unmount = await mountFake(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">
        <ExpenseRegistrationForm />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
};
const source = () => form.controls[messages.expenses.paymentSource] as Control;
const type = async (amount: string) => {
  form.errors = [];
  await act(async () => (form.amount as { onValueChange: (value: string) => void }).onValueChange(amount));
};

beforeEach(() => {
  stubFakeDom();
  Object.assign(form, { role: 'owner', featureAccess: [], controls: {}, amount: null, errors: [] });
});
afterEach(() => { unmount?.(); unmount = undefined; vi.unstubAllGlobals(); });

describe('Bar money in the expense form (REP-R99)', () => {
  it('blocks an amount above the bar till by any method, and says how sales get into it', async () => {
    await open({ till: 60_000, shown_till: 60_000, collected: 0 });
    await act(async () => source().onChange('bar'));
    await type('60 000');
    expect(form.errors).toEqual([]);
    await type('60 001');
    expect(form.errors).toEqual([messages.expenses.barTillInsufficientCollected]);
    form.errors = [];
    await act(async () => (form.controls[messages.expenses.paymentMethod] as Control).onChange('terminal'));
    expect(form.errors).toEqual([messages.expenses.barTillInsufficientCollected]);
  });

  it('does not name collected bar money to a member who may not pay from it', async () => {
    await open({ till: 60_000, shown_till: 60_000, collected: 500_000 }, { role: 'admin', featureAccess: ['expenses'] });
    await act(async () => source().onChange('bar'));
    await type('60 001');
    expect(form.errors).toEqual([messages.expenses.barTillInsufficient]);
  });

  it('caps collected bar money at what the till is not short by, and hides it when that is nothing', async () => {
    await open({ till: 0, shown_till: 0, collected: 500_000, collected_spendable: 300_000 });
    await act(async () => source().onChange('collected_bar'));
    await type('300 000');
    expect(form.errors).toEqual([]);
    await type('300 001');
    expect(form.errors).toEqual(['Only 300 000 UZS is left in this payment method.']);
    unmount?.();
    await open({ till: 0, shown_till: 0, collected: 500_000, collected_spendable: 0 });
    expect(source().options.map((option) => option.value)).not.toContain('collected_bar');
  });
});
