import { act, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import { NO_MONEY_SOURCE_HOLDINGS, type MoneySourceHoldings } from '@/lib/calculations/moneySourceHeld';
import messages from '@/messages/en.json';

/**
 * Bar money in the expense form holds what the bar till holds and is never overspent (REP-R99, migration 255);
 * Terminal money is offered to the owner alone (REP-R101, migration 262).
 */
interface Control { value: string; onChange: (value: string) => void; options: { value: string }[] }
const form = vi.hoisted(() => ({
  role: 'owner',
  featureAccess: [] as string[],
  methods: [] as string[],
  presets: [] as unknown[],
  hints: {} as Record<string, unknown>,
  holdings: null as unknown,
  controls: {} as Record<string, unknown>,
  amount: null as unknown,
  errors: [] as unknown[],
}));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club', businessDayStartHour: 6, enabledPaymentMethods: form.methods, role: form.role, featureAccess: form.featureAccess }),
}));
const METHODS = ['cash', 'terminal'];
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}), mutateFinanceRequest: async () => new Response('{}', { status: 500 }) }));
vi.mock('@/lib/supabase/expensePresets', () => ({ fetchExpensePresets: async () => ({ presets: form.presets }) }));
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
    Field: (props: { label: string; hint?: unknown; error?: unknown; children?: ReactNode }) => { if (props.error) form.errors.push(props.error); form.hints[props.label] = props.hint; return props.children ?? null; },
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
  Object.assign(form, { role: 'owner', featureAccess: [], methods: METHODS, presets: [], hints: {}, controls: {}, amount: null, errors: [] });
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

describe('Terminal money in the expense form (REP-R101)', () => {
  const METHOD = messages.expenses.paymentMethod;
  const method = () => form.controls[METHOD] as Control;
  const offered = () => method().options.map((option) => option.value);
  const all = ['terminal', 'cash', 'card'];
  const till = { till: 60_000, shown_till: 60_000, collected: 500_000 };
  const plan = { id: 'plan', name: 'Internet', category: 'internet', payment_source: 'game_club', payment_method: 'terminal', monthly_amount: 0, archived_at: null };
  /** All of the closed day's cash is spent; Terminal still holds money, in the till and collected. */
  const holdings = { ...NO_MONEY_SOURCE_HOLDINGS, methodLeft: { cash: 0, terminal: 900_000, card: 0, playstation: 0, usd: 0 }, collected: parseCollectionBalances({
    cash: { till: 0, collected: 0 }, terminal: { till: 400_000, collected: 500_000 }, card: { till: 0, collected: 0 }, bar: till,
  }) };

  it('starts an admin on the first method they may spend and offers Terminal from no source, saying whose it is', async () => {
    await open(till, { role: 'admin', featureAccess: ['expenses', 'collection'], methods: all });
    expect([method().value, offered()]).toEqual(['cash', ['cash', 'card', 'playstation']]);
    expect(form.hints[METHOD]).toContain(messages.common.terminalOwnerOnly);
    await act(async () => source().onChange('collected'));
    expect(offered()).toEqual(['cash', 'card', 'playstation']);
    expect(form.hints[METHOD]).toContain(messages.common.terminalOwnerOnly);
    // Bar money is cash for everyone (276): Terminal is not missing there.
    for (const from of ['bar', 'collected_bar']) {
      await act(async () => source().onChange(from));
      expect(offered()).toEqual(['cash']);
      expect(form.hints[METHOD]).not.toContain(messages.common.terminalOwnerOnly);
    }
  });

  it('never moves an admin to Terminal on its own, nor by a plan paid by Terminal', async () => {
    await open(till, { role: 'admin', featureAccess: ['expenses', 'collection'], methods: all, holdings, presets: [plan] });
    expect([source().value, method().value]).toEqual(['game_club', 'cash']);
    await act(async () => (form.controls[messages.expenses.preset] as Control).onChange('plan'));
    expect((form.controls[messages.expenses.preset] as Control).value).toBe('plan');
    expect(method().value).toBe('cash');
  });

  it('pays from bar money in cash only for the owner too, also by a plan that says Terminal (REP-R102)', async () => {
    await open(till, { methods: all, presets: [{ ...plan, category: 'hotdog', payment_source: 'bar' }] });
    await act(async () => source().onChange('bar'));
    expect([method().value, offered()]).toEqual(['cash', ['cash']]);
    await act(async () => (form.controls[messages.expenses.preset] as Control).onChange('plan'));
    expect([source().value, method().value, offered()]).toEqual(['bar', 'cash', ['cash']]);
  });

  it('is as it was for the owner', async () => {
    await open(till, { methods: all });
    expect([method().value, offered()]).toEqual(['terminal', ['terminal', 'cash', 'card', 'playstation']]);
    expect(String(form.hints[METHOD])).not.toContain(messages.common.terminalOwnerOnly);
    unmount?.();
    await open(till, { methods: ['cash', 'terminal'], holdings, presets: [plan] });
    expect([source().value, method().value]).toEqual(['game_club', 'terminal']);
    await act(async () => method().onChange('cash'));
    await act(async () => (form.controls[messages.expenses.preset] as Control).onChange('plan'));
    expect(method().value).toBe('terminal');
  });
});
