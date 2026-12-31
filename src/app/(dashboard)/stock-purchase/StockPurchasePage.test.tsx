import { act, type FormEvent, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import { parseCollectionBalances } from '@/lib/calculations/collectedMoney';
import messages from '@/messages/en.json';
import type { PurchasePaidFromProps } from './PurchasePaidFrom';

/**
 * A stock purchase never spends more bar money than there is (PUR-R50,
 * migration 255), as an owner and as an admin who may not pay from collected
 * money. The page is read by the props it gives its fields.
 */
type Fields = Record<string, { onValueChange?: (value: string) => void; onChange?: (event: { target: { value: string } }) => void }>;
const page = vi.hoisted(() => ({
  role: 'owner',
  featureAccess: null as string[] | null,
  methods: [] as string[],
  hints: {} as Record<string, unknown>,
  /** The bar's line of get_collection_balances; null when it is not known. */
  bar: null as Record<string, number> | null,
  reads: [] as string[],
  fields: {} as unknown,
  paidFrom: null as unknown,
  submit: null as unknown,
  submitDisabled: false,
  alerts: [] as string[],
  date: null as unknown,
  saves: [] as Record<string, unknown>[],
  more: [] as Record<string, unknown>[],
  /** The history's rows and the table drawing them, what a delete asked, the 30-day sales, and the plain buttons' texts. */
  purchases: [] as Record<string, unknown>[],
  history: null as unknown,
  asked: [] as string[],
  sales: [] as unknown[],
  buttons: [] as string[],
  saveError: null as unknown,
}));
const text = (node: ReactNode): string => (Array.isArray(node) ? node.map(text).join('') : typeof node === 'string' ? node : '');

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(), usePathname: () => '/stock-purchase' }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', businessDayStartHour: 0, enabledPaymentMethods: page.methods, role: page.role, featureAccess: page.featureAccess }),
}));
const METHODS = ['cash', 'terminal'];
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => '2026-12-29' }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/activityNotices', () => ({ announceActivity: () => undefined }));
vi.mock('@/lib/supabase/products', () => ({
  fetchActiveProductsOrdered: async () => ({ data: [{ id: 'cola', name: 'Cola', category: 'drinks', sale_price: 8000, cost_price: 5000, current_stock: 10, low_stock_threshold: 5 }, ...page.more], error: null }),
  fetchProductIdsByName: async () => ({ data: [], error: null }),
}));
vi.mock('@/lib/usecases/inventory', () => ({
  loadProductSales: async () => page.sales,
  loadPurchaseFilterProducts: async () => ({ data: [], error: null }),
  loadPurchasePage: async () => ({ data: page.purchases, error: null, count: page.purchases.length }),
  loadPurchaseSpendingRows: async () => ({ data: [], error: null }),
}));
vi.mock('@/lib/repositories/recipes', async (original) => ({
  ...await original<typeof import('@/lib/repositories/recipes')>(),
  fetchIngredientUnits: async () => new Map([['sugar', 'g'], ['cup', 'pcs']]),
  fetchIngredientUse: async () => new Map([['sugar', 800]]),
}));
vi.mock('@/lib/usecases/moneySources', () => ({
  loadMoneySourceCollected: async (_db: unknown, _club: string, date: string) => { page.reads.push(date); return page.bar && parseCollectionBalances({ bar: page.bar }); },
}));
vi.mock('@/lib/supabase/stockPurchases', () => ({
  recordStockPurchase: async (_db: unknown, input: Record<string, unknown>) => { page.saves.push(input); return { error: page.saveError }; },
}));
vi.mock('./PurchasePaidFrom', async (original) => ({
  ...await original<typeof import('./PurchasePaidFrom')>(),
  PurchasePaidFrom: (props: unknown) => { page.paidFrom = props; return null; },
}));
vi.mock('@/components/stock-purchase/PurchaseHistoryFilters', () => ({ PurchaseHistoryFilterBar: () => null }));
vi.mock('@/components/stock-purchase/PurchaseSpendingSummary', () => ({ PurchaseSpendingSummary: () => null }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  const children = ({ children: inner }: { children?: ReactNode }) => inner ?? null;
  const field = (props: { id?: string }) => { if (props.id) (page.fields as Record<string, unknown>)[props.id] = props; return null; };
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Card: (props: { id?: string; onSubmit?: unknown; children?: ReactNode }) => { if (props.id === 'stock-purchase-form') page.submit = props.onSubmit; return props.children ?? null; },
    CardHeader: children, CardFooter: children,
    Field: (props: { htmlFor?: string; hint?: unknown; children?: ReactNode }) => { if (props.htmlFor) page.hints[props.htmlFor] = props.hint; return props.children ?? null; },
    Input: field, CurrencyInput: field, Select: field, Textarea: field,
    DatePicker: (props: unknown) => { page.date = props; return null; },
    Button: (props: { type?: string; disabled?: boolean }) => { if (props.type === 'submit') page.submitDisabled = Boolean(props.disabled); else page.buttons.push(text((props as { children?: ReactNode }).children)); return null; },
    InlineAlert: (props: { children?: ReactNode }) => { page.alerts.push(text(props.children)); return null; },
    PageHeader: nothing, SectionHeading: nothing, StatTile: nothing, Disclosure: nothing, DataTable: (props: unknown) => { page.history = props; return null; }, TableSkeleton: nothing, EmptyState: nothing,
    SearchInput: nothing, Modal: nothing, ProductImage: nothing, LoadErrorAlert: nothing, Badge: nothing, IconButton: nothing, Money: nothing,
    useToast: () => ({ showToast: () => undefined, toastElement: null }),
    useConfirm: () => ({ confirm: async (question: { description: string }) => { page.asked.push(question.description); return false; }, confirmDialog: null }),
  };
});

import StockPurchasePage from './StockPurchasePage';

const intl = (node: ReactNode) => (
  <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>
  </AppLocaleContext.Provider>
);
let unmount: (() => void) | undefined;
const open = async (state: Partial<typeof page> = {}) => {
  Object.assign(page, state);
  unmount = await mountFake(intl(<StockPurchasePage />));
};
const paidFrom = () => page.paidFrom as PurchasePaidFromProps;
const fields = () => page.fields as Fields;
/** Ten colas at `cost` each. */
const fill = async (cost: string) => {
  await act(async () => fields()['purchase-product'].onChange!({ target: { value: 'cola' } }));
  page.alerts = [];
  await act(async () => { fields()['purchase-quantity'].onChange!({ target: { value: '10' } }); fields()['purchase-cost'].onValueChange!(cost); });
};
const submit = () => act(async () => (page.submit as (event: FormEvent) => Promise<void>)({ preventDefault() {} } as FormEvent));

beforeEach(() => {
  stubFakeDom();
  Object.assign(page, { role: 'owner', featureAccess: null, methods: METHODS, hints: {}, bar: null, reads: [], fields: {}, paidFrom: null, submit: null, submitDisabled: false, alerts: [], saves: [], more: [], purchases: [], history: null, asked: [], sales: [], buttons: [], saveError: null });
});
afterEach(() => { unmount?.(); unmount = undefined; vi.unstubAllGlobals(); });

describe('a stock purchase spends only the bar money there is (PUR-R50)', () => {
  it('shows an admin what the bar till holds, takes all of it and stops one sum above', async () => {
    await open({ role: 'admin', featureAccess: ['stock_purchase'], bar: { till: 60_000, shown_till: 60_000, collected: 500_000 } });
    expect(page.reads).toEqual(['2026-12-29']);
    expect(paidFrom()).toMatchObject({ paidFrom: 'till', choice: false, held: 60_000, suggested: null });
    await fill('6 000');
    expect(page.submitDisabled).toBe(false);
    page.alerts = [];
    await fill('6 001');
    expect(page.submitDisabled).toBe(true);
    // The admin may not pay from collected bar money, so it is not named.
    expect(page.alerts).toContain(messages.expenses.barTillInsufficient);
    await submit();
    expect(page.saves).toEqual([]);
  });

  it('names collected bar money to the owner, who may pay from it', async () => {
    await open({ bar: { till: 60_000, shown_till: 60_000, collected: 500_000 } });
    expect(paidFrom()).toMatchObject({ paidFrom: 'till', choice: true });
    await fill('6 001');
    expect(page.alerts).toContain(messages.expenses.barTillInsufficientCollected);
    await act(async () => paidFrom().onChange('collected'));
    expect(page.submitDisabled).toBe(false);
    await submit();
    expect(page.saves).toEqual([expect.objectContaining({ paidFromCollected: true, paymentMethod: 'cash', quantity: 10, costPrice: 6001 })]);
  });

  it('moves to collected bar money on its own when the till holds nothing, up to what the till is not short by', async () => {
    await open({ bar: { till: 0, shown_till: 0, collected: 500_000, collected_spendable: 300_000 } });
    expect(paidFrom()).toMatchObject({ paidFrom: 'collected', held: 300_000 });
    await fill('30 001');
    expect(page.submitDisabled).toBe(true);
    expect(page.alerts).toContain(messages.stockPurchase.collectedBarInsufficient);
    // The user's own choice stands: the form only says where the money is.
    await act(async () => paidFrom().onChange('till'));
    expect(paidFrom()).toMatchObject({ paidFrom: 'till', held: 0, suggested: 300_000 });
  });

  it('leaves an admin on the empty till: nothing can be bought until the day is counted', async () => {
    await open({ role: 'admin', featureAccess: ['stock_purchase'], bar: { till: 0, shown_till: 0, collected: 500_000 } });
    expect(paidFrom()).toMatchObject({ paidFrom: 'till', choice: false, held: 0, suggested: null });
    await fill('1');
    expect(page.submitDisabled).toBe(true);
  });

  it('never blocks on unknown balances, and after a refusal says why and reads them again', async () => {
    await open({ role: 'admin', featureAccess: ['stock_purchase'], saveError: { code: 'P0001', hint: 'INSUFFICIENT_BALANCE', message: 'Insufficient payment method balance: bar would be negative by 1' } });
    expect(paidFrom()).toMatchObject({ held: null });
    await fill('6 000');
    expect(page.submitDisabled).toBe(false);
    page.alerts = [];
    page.bar = { till: 10_000, shown_till: 10_000, collected: 0 };
    await submit();
    expect(page.saves).toHaveLength(1);
    expect(page.alerts).toContain(messages.expenses.barTillInsufficient);
    expect(page.reads).toHaveLength(2);
    expect(paidFrom()).toMatchObject({ held: 10_000 });
  });

  it('reads the balances again after a save', async () => {
    await open({ bar: { till: 60_000, shown_till: 60_000, collected: 0 } });
    await fill('6 000');
    await submit();
    expect(page.saves).toEqual([expect.objectContaining({ paidFromCollected: false })]);
    expect(page.reads).toHaveLength(2);
  });
});

describe('buying an ingredient (263, PUR-R54, PUR-R55)', () => {
  const ingredient = (id: string, unit: string) => ({ id, name: id, category: null, sale_price: 0, cost_price: 10, current_stock: 0, low_stock_threshold: null, is_ingredient: true, unit });
  const buy = async (id: string, quantity: string, field: string, amount: string) => {
    const choose = fields()['purchase-product'].onChange!;
    // Only the fields the form shows for this product stay known.
    page.fields = {};
    await act(async () => choose({ target: { value: id } }));
    await act(async () => { fields()['purchase-quantity'].onChange!({ target: { value: quantity } }); fields()[field].onValueChange!(amount); });
  };

  it('takes the total paid for grams and sends the exact unit cost, up to all the till holds', async () => {
    await open({ more: [ingredient('sugar', 'g')], bar: { till: 12_500, shown_till: 12_500, collected: 0 } });
    await buy('sugar', '1000', 'purchase-total', '12 500');
    expect(fields()).not.toHaveProperty('purchase-cost');
    expect(fields()).not.toHaveProperty('purchase-sale');
    expect(page.submitDisabled).toBe(false);
    await submit();
    expect(page.saves).toEqual([expect.objectContaining({ productId: 'sugar', quantity: 1000, costPrice: 12.5, salePrice: null })]);
    await buy('sugar', '3000', 'purchase-total', '12 501');
    expect(page.submitDisabled).toBe(true);
  });

  it('sends the same request again after a lost answer, cost and all', async () => {
    await open({ more: [ingredient('sugar', 'g')], saveError: { message: 'network' } });
    await buy('sugar', '3000', 'purchase-total', '12 500');
    await submit();
    await submit();
    expect(page.saves).toHaveLength(2);
    expect(page.saves[1]).toEqual(page.saves[0]);
    expect(Number(page.saves[0].costPrice) * 3000).toBeLessThanOrEqual(12_500);
  });

  type Column = { key: string; header: ReactNode; render: (row: unknown, index: number) => ReactNode };
  const bought = (id: string, quantity: number, cost_price: number) => ({ id: `p-${id}`, product_id: id, date: '2026-12-29', quantity, cost_price, sale_price: null, payment_method: 'cash', products: { name: id, sale_price: 8000 } });
  const column = (key: string) => (page.history as { columns: Column[] }).columns.find((item) => item.key === key)!;
  const cell = (key: string, row: unknown) => renderToStaticMarkup(<>{column(key).render(row, 0)}</>).replace(/<[^>]+>/g, '');
  const remove = (row: unknown) => act(async () => (column('actions').render(row, 0) as { props: { onClick: () => Promise<void> } }).props.onClick());

  it('names grams in the history, the delete question and the suggestions', async () => {
    const [sugar, cola] = [bought('sugar', 1000, 12.5), bought('cola', 24, 5000)];
    await open({ more: [ingredient('sugar', 'g')], purchases: [sugar, cola], sales: [{ product_id: 'sugar', sold_quantity: 0, bar_income: 0, bar_cost: 0, days_counted: 10 }, { product_id: 'cola', sold_quantity: 40, bar_income: 1, bar_cost: 1, days_counted: 10 }] });
    // With grams in the list the heading names no unit; the row does.
    expect(column('cost').header).toBe('Cost Price');
    expect(cell('cost', sugar)).toBe('12,5 per g');
    expect(cell('cost', cola)).toBe('5 000');
    await remove(sugar);
    await remove(cola);
    expect(page.asked.map((question) => question.replace(/\s/g, ' '))).toEqual([expect.stringContaining('purchase of 1 000 g of sugar'), expect.stringContaining('purchase of 24 pcs of cola')]);
    expect(page.buttons).toEqual(expect.arrayContaining(['Buy 560 g', 'Buy 18 pcs']));
  });

  it('keeps the history of a list in pieces as it was', async () => {
    await open({ purchases: [bought('cola', 24, 5000), bought('cup', 100, 500)] });
    expect([column('cost').header, column('sale').header]).toEqual(['Cost Price (per pcs)', 'Sale Price (per pcs)']);
    expect(cell('cost', bought('cup', 100, 500))).toBe('500');
  });

  it('keeps the cost per piece for an ingredient in pieces and for any other product', async () => {
    await open({ more: [ingredient('cup', 'pcs')] });
    await buy('cup', '100', 'purchase-cost', '500');
    expect(fields()).not.toHaveProperty('purchase-total');
    expect(fields()).not.toHaveProperty('purchase-sale');
    await submit();
    expect(page.saves).toEqual([expect.objectContaining({ productId: 'cup', quantity: 100, costPrice: 500, salePrice: null })]);
    await buy('cola', '10', 'purchase-cost', '6 000');
    expect(fields()).toHaveProperty('purchase-sale');
  });
});

describe('only the owner buys by Terminal (PUR-R56)', () => {
  const methods = ['terminal', 'cash', 'card'];
  const payment = () => (page.fields as Record<string, { value: string; children: { key: string }[] }>)['purchase-payment'];
  const offered = () => payment().children.map((option) => option.key);

  it('starts an admin on cash, offers no Terminal and says whose it is; a refusal says the same', async () => {
    await open({ role: 'admin', featureAccess: ['stock_purchase'], methods, saveError: { code: '42501', hint: 'terminal_owner_only', message: 'Only a club owner can spend Terminal money.' } });
    expect([payment().value, offered()]).toEqual(['cash', ['cash', 'card']]);
    expect(page.hints['purchase-payment']).toBe(messages.common.terminalOwnerOnly);
    await fill('6 000');
    await submit();
    expect(page.saves).toEqual([expect.objectContaining({ paymentMethod: 'cash' })]);
    expect(page.alerts).toContain(messages.common.terminalOwnerOnly);
  });

  it('is as it was for the owner', async () => {
    await open({ methods });
    expect([payment().value, offered()]).toEqual(['terminal', methods]);
    expect(page.hints['purchase-payment']).toBeUndefined();
  });
});

describe('PurchasePaidFrom', () => {
  const render = async (props: Partial<PurchasePaidFromProps>) => {
    const { PurchasePaidFrom } = await vi.importActual<typeof import('./PurchasePaidFrom')>('./PurchasePaidFrom');
    return renderToStaticMarkup(intl(<PurchasePaidFrom paidFrom="till" onChange={() => undefined} choice={false} held={60_000} loading={false} disabled={false} suggested={null} {...props} />));
  };
  it('says what the till holds on its own when there is no choice, and nothing while it is unknown', async () => {
    expect(await render({})).toContain('In the bar till: 60 000 UZS on this day.');
    expect(await render({ held: null })).toBe('');
    expect(await render({ loading: true })).toBe('');
  });
});
