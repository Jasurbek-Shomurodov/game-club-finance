import { act, type FormEvent, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import messages from '@/messages/en.json';
import type { Product } from '@/types';
import type { ProductRecipeFieldsProps } from './ProductRecipeFields';

/**
 * The tech card in the product form (PROD-R43): the cost on screen is the cost
 * stored, also when the card is cleared, and what the form says when an
 * ingredient cannot be retired (PROD-R44). The page is read by the props it
 * gives its fields.
 */
const page = vi.hoisted(() => ({
  card: null as unknown,
  fields: {} as Record<string, { value?: string; disabled?: boolean; checked?: boolean; onChange?: (event: { target: { checked?: boolean; value?: string } }) => void }>,
  open: null as unknown,
  submit: null as unknown,
  alerts: [] as unknown[],
  writes: [] as [string, unknown][],
  updateError: null as unknown,
}));

const product = (id: string, more: Partial<Product>): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 0, cost_price: 0, current_stock: 0, tracks_inventory: true,
  low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...more,
});
// The catalog holds 0 for the coffee: while it has a card, the card is its cost.
const coffee = product('coffee', { sale_price: 12_000, tracks_inventory: false });
// Its only ingredient was never bought, so its card costs nothing; the catalog knows better.
const cocoa = product('cocoa', { sale_price: 12_000, cost_price: 2_500, tracks_inventory: false });
// The second coffee of migration 264: waiting for its price and its card.
const waiting = product('waiting', { tracks_inventory: false, is_active: false });
const syrup = product('syrup', { is_ingredient: true, unit: 'ml' });
const sugar = product('sugar', { cost_price: 12.5, current_stock: 1_000, is_ingredient: true, unit: 'g' });

vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => ({ selectedClubId: 'club-1', role: 'owner', businessDayStartHour: 0, featureAccess: null }) }));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => undefined }));
vi.mock('@/components/ExportButton', () => ({ ExportButton: () => null }));
vi.mock('@/components/bar/ProductPictureField', () => ({ ProductPictureField: () => null }));
vi.mock('@/components/bar/ProductNameFields', () => ({ ProductNameFields: () => null }));
vi.mock('@/components/bar/ProductSearchBox', () => ({ ProductSearchBox: () => null }));
vi.mock('@/lib/quickActions', () => ({ usePageSearch: () => undefined }));
vi.mock('@/lib/activityNotices', () => ({ announceActivity: () => undefined }));
vi.mock('@/lib/usecases/inventory', () => ({ loadProductSales: async () => [] }));
vi.mock('@/lib/supabase/products', async (original) => ({
  ...await original<typeof import('@/lib/supabase/products')>(),
  fetchProductsOrdered: async () => ({ data: [coffee, sugar, cocoa, syrup, waiting], error: null }),
}));
vi.mock('@/lib/repositories/recipes', async (original) => ({
  ...await original<typeof import('@/lib/repositories/recipes')>(),
  fetchRecipeBook: async () => ({ coffee: [{ ingredientId: 'sugar', quantity: 80 }], cocoa: [{ ingredientId: 'syrup', quantity: 20 }] }),
  fetchIngredientUse: async () => new Map(),
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: () => ({
      update: (row: unknown) => {
        page.writes.push(['update', row]);
        const chain = { eq: () => chain, select: async () => (page.updateError ? { data: null, error: page.updateError } : { data: [{ id: 'x' }], error: null }) };
        return chain;
      },
      insert: (row: unknown) => { page.writes.push(['insert', row]); return { select: async () => ({ data: [{ id: 'new' }], error: null }) }; },
    }),
    rpc: async (name: string, args: { p_items: unknown }) => { page.writes.push([name, args.p_items]); return { error: null }; },
  }),
}));
vi.mock('./ProductRecipeFields', () => ({ ProductRecipeFields: (props: unknown) => { page.card = props; return null; } }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  const children = ({ children: inner }: { children?: ReactNode }) => inner ?? null;
  const field = (props: { id?: string }) => { if (props.id) (page.fields as Record<string, unknown>)[props.id] = props; return null; };
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Card: children, CardHeader: children, Field: children, SkeletonStatus: nothing, PageHeader: nothing, SectionHeading: nothing, MetricCard: nothing,
    Modal: ({ open, title, children: inner }: { open: boolean; title: string; children: { props: { onSubmit: unknown } } }) => {
      if (!open || !(title === messages.products.editProduct || title === messages.products.addProduct)) return null;
      page.submit = inner.props.onSubmit;
      return inner as unknown as ReactNode;
    },
    Input: field, CurrencyInput: field, Checkbox: field, Select: field,
    InlineAlert: (props: { children?: ReactNode }) => { page.alerts.push(props.children); return null; },
    DataTable: (props: { onRowClick: unknown }) => { page.open = props.onRowClick; return null; },
    SegmentedControl: nothing, Button: nothing, IconButton: nothing,
    useToast: () => ({ showToast: () => undefined, toastElement: null }),
    useConfirm: () => ({ confirm: async () => true, confirmDialog: null }),
  };
});

import ProductsPage from './ProductsPage';

let unmount: (() => void) | undefined;
beforeEach(async () => {
  stubFakeDom();
  Object.assign(page, { card: null, fields: {}, open: null, submit: null, alerts: [], writes: [], updateError: null });
  unmount = await mountFake(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><ProductsPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
});
afterEach(() => { unmount?.(); vi.unstubAllGlobals(); });

const edit = (id: Product) => act(async () => (page.open as (row: Product) => void)(id));
const card = () => page.card as ProductRecipeFieldsProps;
const cost = () => page.fields['product-cost-price'];
const submit = () => act(async () => (page.submit as (event: FormEvent) => Promise<void>)({ preventDefault() {} } as FormEvent));

describe('the tech card in the product form', () => {
  it('shows the card\'s cost locked, and stores the cost on screen once the card is cleared', async () => {
    await edit({ ...coffee, cost_price: 1_000 });
    expect(cost()).toMatchObject({ value: '1 000', disabled: true });
    await act(async () => card().onChange([]));
    expect(cost()).toMatchObject({ value: '1 000', disabled: false });
    await submit();
    expect(page.writes).toEqual([['update', expect.objectContaining({ cost_price: 1_000 })], ['set_product_recipe', []]]);
  });

  it('keeps and shows the catalog\'s cost when the cleared card cost nothing, unless the owner types one', async () => {
    await edit({ ...cocoa, cost_price: 0 });
    expect(cost()).toMatchObject({ value: '0', disabled: true });
    await act(async () => card().onChange([]));
    expect(cost()).toMatchObject({ value: '2 500', disabled: false });
    await submit();
    expect(page.writes).toEqual([['update', expect.not.objectContaining({ cost_price: expect.anything() })], ['set_product_recipe', []]]);

    page.writes = [];
    await edit({ ...cocoa, cost_price: 0 });
    await act(async () => card().onChange([]));
    await act(async () => (cost() as unknown as { onValueChange: (value: string) => void }).onValueChange('3 000'));
    await submit();
    expect(page.writes[0]).toEqual(['update', expect.objectContaining({ cost_price: 3_000 })]);
  });

  it('gives an inactive product with no price its card and price and turns it on in one save', async () => {
    await edit(waiting);
    expect(page.fields.is_active).toMatchObject({ checked: false });
    expect(card().lines).toEqual([]);
    await act(async () => card().onChange([{ key: 'a', ingredientId: 'sugar', quantity: '10' }]));
    await act(async () => page.fields.is_active.onChange!({ target: { checked: true } }));
    // Without a price it cannot be sold, so it is not turned on.
    await submit();
    expect(page.writes).toEqual([]);
    await act(async () => (page.fields['product-sale-price'] as unknown as { onValueChange: (value: string) => void }).onValueChange('10 000'));
    await submit();
    expect(page.writes).toEqual([
      ['update', expect.objectContaining({ is_active: true, sale_price: 10_000 })],
      ['set_product_recipe', [{ ingredient_id: 'sugar', quantity: 10 }]],
    ]);
  });

  it('never sends the card\'s cost to the catalog while there is a card, nor a card nobody changed', async () => {
    await edit({ ...coffee, cost_price: 1_000 });
    await submit();
    expect(page.writes).toEqual([['update', expect.not.objectContaining({ cost_price: expect.anything() })]]);

    await edit({ ...coffee, cost_price: 1_000 });
    await act(async () => card().onChange([{ key: 'a', ingredientId: 'sugar', quantity: '100' }]));
    expect(cost()).toMatchObject({ value: '1 250', disabled: true });
    await submit();
    expect(page.writes.slice(1)).toEqual([
      ['update', expect.not.objectContaining({ cost_price: expect.anything() })],
      ['set_product_recipe', [{ ingredient_id: 'sugar', quantity: 100 }]],
    ]);
  });

  it('leaves the cost and stock of an ingredient in grams to its purchases', async () => {
    await edit(sugar);
    expect(cost()).toMatchObject({ value: '12,5', disabled: true });
    expect(page.fields['product-current-stock']).toMatchObject({ disabled: true });
    await submit();
    expect(page.writes).toEqual([['update', expect.not.objectContaining({ cost_price: expect.anything() })]]);
  });

  it.each([['ingredient_in_recipe', messages.products.ingredientInRecipe], ['ingredient_used_today', messages.products.ingredientUsedToday]])('says why an ingredient cannot be made inactive (%s)', async (hint, said) => {
    page.updateError = { code: '23514', message: 'refused', hint };
    await edit(sugar);
    await act(async () => page.fields.is_active.onChange!({ target: { checked: false } }));
    page.alerts = [];
    await submit();
    expect(page.alerts).toContain(said);
  });
});
