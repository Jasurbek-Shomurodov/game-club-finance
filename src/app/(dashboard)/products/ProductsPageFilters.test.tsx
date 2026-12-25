import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';

/**
 * What the catalog says when nothing is left (PROD-R41). The filters live in
 * the page's state, so the page is mounted here; the repo has no DOM test
 * environment, so controls and the table are read by the props they are given.
 */
const page = vi.hoisted(() => ({
  products: [] as unknown[],
  search: null as unknown,
  chips: {} as Record<string, unknown>,
  table: null as unknown,
}));

vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', role: 'viewer', featureAccess: null, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => undefined }));
vi.mock('@/components/ExportButton', () => ({ ExportButton: () => null }));
vi.mock('@/components/bar/ProductSearchBox', () => ({ ProductSearchBox: (props: unknown) => { page.search = props; return null; } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined, back: () => undefined }) }));
vi.mock('@/lib/quickActions', async (original) => ({
  ...await original<typeof import('@/lib/quickActions')>(),
  usePageSearch: () => undefined,
}));
vi.mock('@/lib/useClubQuery', () => ({
  useClubQuery: (load: unknown, initial: unknown) => ({
    data: String(load).includes('fetchProductsOrdered') ? page.products : initial,
    setData: () => undefined, loading: false, refreshing: false, error: false, reload: async () => undefined,
  }),
}));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    SegmentedControl: (props: { label: string }) => { page.chips[props.label] = props; return null; },
    DataTable: (props: unknown) => { page.table = props; return null; },
    PageHeader: nothing, SectionHeading: nothing, Modal: nothing,
    useToast: () => ({ showToast: () => undefined, toastElement: null }),
    useConfirm: () => ({ confirm: async () => true, confirmDialog: null }),
  };
});

import ProductsPage from './ProductsPage';

/** Just enough of a document for React DOM to place the page's few plain boxes. */
class FakeNode {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  textContent = '';
  style = {};
  constructor(public tagName: string, public ownerDocument: unknown) {}
  get nodeName() { return this.tagName; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  appendChild(child: unknown) { return child; }
  insertBefore(child: unknown) { return child; }
  removeChild(child: unknown) { return child; }
}
const fakeDocument = {
  nodeType: 9,
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
  createElement: (tag: string): FakeNode => new FakeNode(tag.toUpperCase(), fakeDocument),
  createTextNode: (): FakeNode => new FakeNode('#text', fakeDocument),
};

let unmount: (() => void) | undefined;
async function open() {
  const root = createRoot(new FakeNode('DIV', fakeDocument) as unknown as Element);
  await act(async () => root.render(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}><ProductsPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  ));
  unmount = () => act(() => root.unmount());
}
const change = (control: unknown, value: string) => act(() => (control as { onChange: (value: string) => void }).onChange(value));
const table = () => page.table as { data: unknown[]; emptyState: ReactElement<{ title: string }> };

describe('ProductsPage: nothing left after the filters (PROD-R41)', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, addEventListener() {}, removeEventListener() {}, setInterval, clearInterval });
    vi.stubGlobal('document', fakeDocument);
    page.chips = {};
    page.products = [{
      id: 'cola', club_id: 'club-1', name: 'Coca-Cola', category: 'Drinks', sale_price: 12_000, cost_price: 7_500, current_stock: 65, tracks_inventory: true,
      low_stock_threshold: null, sort_order: 1, is_active: true, is_deleted: false, created_at: '', updated_at: '',
    }];
  });
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    vi.unstubAllGlobals();
  });

  it.each([
    ['a category', messages.products.category, 'Drinks', ''],
    ['a stock filter', messages.products.currentStock, 'out', 'all'],
  ])('names the search only while it is the one filter: with %s it says the filters match nothing', async (_label, chips, value, cleared) => {
    await open();
    expect(table().data).toHaveLength(1);
    change(page.search, 'fanta');
    expect(table().data).toEqual([]);
    expect(table().emptyState.props.title).toBe('Nothing matches “fanta”');

    change(page.chips[chips], value);
    expect(table().data).toEqual([]);
    expect(table().emptyState.props.title).toBe(messages.products.noResults);

    change(page.chips[chips], cleared);
    expect(table().emptyState.props.title).toBe('Nothing matches “fanta”');
  });
});
