import { act, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import messages from '@/messages/en.json';

/** Only the owner exchanges Terminal money into something else; anyone may exchange into it (REP-R101, migration 262). */
interface Control { value: string; onChange: (value: string) => void; options: { value: string }[] }
const form = vi.hoisted(() => ({ role: 'owner', methods: [] as string[], controls: {} as Record<string, unknown>, hints: {} as Record<string, unknown> }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club', businessDayStartHour: 6, enabledPaymentMethods: form.methods, role: form.role, featureAccess: ['expenses'] }),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}), mutateFinanceRequest: async () => new Response('{}', { status: 500 }) }));
vi.mock('@/lib/supabase/expenseBalances', () => ({ fetchExpenseMethodBalances: async () => null }));
vi.mock('@/lib/supabase/moneyCollections', () => ({ fetchCollectionBalances: async () => null }));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => '2027-01-01' }));
vi.mock('@/lib/useCollectedDay', () => ({ useCollectedDay: () => false }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Field: (props: { label: string; hint?: unknown; children?: ReactNode }) => { form.hints[props.label] = props.hint; return props.children ?? null; },
    SegmentedControl: (props: { label: string }) => { form.controls[props.label] = props; return null; },
    CurrencyInput: nothing, DecimalInput: nothing, DatePicker: nothing, NoteField: nothing, Button: nothing, InlineAlert: nothing,
  };
});

import ExchangeForm from './ExchangeForm';

const { from: FROM, to: TO } = messages.exchanges;
let unmount: (() => void) | undefined;
const open = async (role: string, methods = ['terminal', 'cash', 'card']) => {
  Object.assign(form, { role, methods });
  unmount = await mountFake(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><ExchangeForm /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
};
const control = (label: string) => form.controls[label] as Control;
const offered = (label: string) => control(label).options.map((option) => option.value);
const chosen = () => [control(FROM).value, control(TO).value];
const pick = (label: string, method: string) => act(async () => control(label).onChange(method));

beforeEach(() => {
  stubFakeDom();
  Object.assign(form, { controls: {}, hints: {} });
});
afterEach(() => { unmount?.(); unmount = undefined; vi.unstubAllGlobals(); });

describe('Terminal in the exchange form (REP-R101)', () => {
  it('offers an admin Terminal to exchange into, not out of, and says whose it is', async () => {
    await open('admin');
    expect(offered(FROM)).toEqual(['cash', 'card', 'usd']);
    expect(offered(TO)).toEqual(['terminal', 'cash', 'card', 'usd']);
    expect(chosen()).toEqual(['cash', 'card']);
    expect(form.hints[FROM]).toBe(messages.common.terminalOwnerOnly);
  });

  it('never swaps Terminal into "from" for an admin', async () => {
    await open('admin');
    await pick(TO, 'terminal');
    expect(chosen()).toEqual(['cash', 'terminal']);
    await pick(TO, 'cash');
    expect(chosen()).toEqual(['card', 'cash']);
    // An allowed method still swaps, from either side.
    await pick(TO, 'card');
    expect(chosen()).toEqual(['cash', 'card']);
    await pick(FROM, 'card');
    expect(chosen()).toEqual(['card', 'cash']);
  });

  it('leaves an admin of a club with Terminal alone only dollars to give', async () => {
    await open('admin', ['terminal']);
    expect(chosen()).toEqual(['usd', 'terminal']);
    await pick(TO, 'usd');
    expect(chosen()).toEqual(['usd', 'terminal']);
  });

  it('is as it was for the owner', async () => {
    await open('owner');
    expect(offered(FROM)).toEqual(offered(TO));
    expect(chosen()).toEqual(['terminal', 'cash']);
    expect(form.hints[FROM]).toBeUndefined();
    await pick(TO, 'terminal');
    expect(chosen()).toEqual(['cash', 'terminal']);
    await pick(TO, 'cash');
    expect(chosen()).toEqual(['terminal', 'cash']);
  });
});
