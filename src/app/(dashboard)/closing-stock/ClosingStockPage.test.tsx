import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { ClosingStockGalleryProps } from './ClosingStockGallery';
import type { ProductDetailsModalProps } from './ProductDetailsModal';

/**
 * Opening a product from its card (CLS-R62) over a sheet with unsaved counts,
 * and the search over the sheet (CLS-R24).
 * The repo has no DOM test environment: the gallery and the modal are read by
 * the props the page gives them, everything else on the page draws nothing.
 */
const page = vi.hoisted(() => ({
  gallery: null as unknown,
  modal: null as unknown,
  search: null as unknown,
  /** The category chips, and what the page says when no row is left. */
  categories: null as unknown,
  empty: null as unknown,
  category: null as string | null,
  role: 'owner',
  featureAccess: null as string[] | null,
  loads: 0,
  toasts: [] as unknown[][],
  leaveGuards: [] as boolean[],
}));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', selectedClub: { id: 'club-1', name: 'Arena', stock_entry_mode: 'closing' }, role: page.role, featureAccess: page.featureAccess, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/components/layout/LeaveGuard', () => ({ useLeaveGuard: (active: boolean) => { page.leaveGuards.push(active); } }));
vi.mock('@/components/layout/BottomNav', () => ({ useTypingInField: () => false }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}), invalidateReadCache: () => undefined }));
vi.mock('@/lib/supabase/promotions', () => ({ fetchPromotions: async () => ({ data: [], error: null }) }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageChargesOfDay: async () => null }));
vi.mock('@/lib/supabase/closingStockQueries', () => ({
  fetchSavedCountValues: async () => ({ data: [], error: null }),
  loadClosingStockDay: async () => {
    page.loads += 1;
    const product = (id: string, name: string, name_ru: string | null = null) => ({
      id, club_id: 'club-1', name, name_uz: null, name_ru, name_en: null, category: page.category, sale_price: 12_000, cost_price: 7_500, current_stock: 65, tracks_inventory: true,
      low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '',
    });
    return {
      data: {
        products: [product('cola', 'Coca-Cola'), product('water', 'Water', 'Бонаква')], counts: [], purchases: [],
        previousClosings: { cola: 65, water: 10 }, isCurrentDate: true, hasSavedCounts: false, draftEligible: false,
      },
      error: null,
    };
  },
}));
vi.mock('./ClosingStockGallery', () => ({
  ClosingStockGallery: (props: unknown) => { page.gallery = props; return null; },
  ClosingStockGallerySkeleton: () => null,
  preventNonSignedIntegerNumberInput: () => undefined,
}));
vi.mock('./ProductDetailsModal', () => ({ ProductDetailsModal: (props: unknown) => { page.modal = props; return null; } }));
vi.mock('./BulkStockUpdateModal', () => ({ BulkStockUpdateModal: () => null }));
vi.mock('./StockGlance', () => ({ StockGlance: () => null, StockGlanceSkeleton: () => null }));
vi.mock('@/components/stock-adjustments/StockWriteOffModal', () => ({ StockWriteOffModal: () => null }));
vi.mock('@/components/stock-adjustments/WriteOffDetailsModal', () => ({ WriteOffDetailsModal: () => null }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Card: ({ children }: { children: ReactNode }) => children,
    CardHeader: ({ children }: { children: ReactNode }) => children,
    SectionHeading: ({ action }: { action?: ReactNode }) => action ?? null,
    SearchInput: (props: unknown) => { page.search = props; return null; },
    SegmentedControl: (props: { label: string }) => { if (props.label === messages.closingStock.category) page.categories = props; return null; },
    EmptyState: (props: unknown) => { page.empty = props; return null; },
    PageHeader: nothing, MetricCard: nothing, MetricGridSkeleton: nothing, Button: nothing, InlineAlert: nothing, SkeletonStatus: nothing,
    useToast: () => ({ showToast: (...args: unknown[]) => { page.toasts.push(args); }, toastElement: null }),
    useConfirm: () => ({ confirm: async () => true, confirmDialog: null }),
  };
});

import ClosingStockPage from './ClosingStockPage';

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
      <NextIntlClientProvider locale="en" messages={messages}><ClosingStockPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  ));
  unmount = () => act(() => root.unmount());
}
const gallery = () => page.gallery as ClosingStockGalleryProps;
const modal = () => page.modal as ProductDetailsModalProps;
const typed = (id: string) => gallery().sections.flatMap((section) => section.items).find((row) => row.product.id === id)?.closingStock;

describe('ClosingStockPage: a product opened from its card', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval });
    vi.stubGlobal('document', fakeDocument);
    Object.assign(page, { gallery: null, modal: null, categories: null, empty: null, category: null, role: 'owner', featureAccess: null, loads: 0, toasts: [], leaveGuards: [] });
  });
  afterEach(() => {
    unmount?.();
    unmount = undefined;
    vi.unstubAllGlobals();
  });

  it('keeps an unsaved count through opening and closing the product, without reading the day again', async () => {
    await open();
    expect(modal().row).toBeNull();
    act(() => gallery().onClosingStockChange('cola', '40'));
    expect(typed('cola')).toBe('40');

    act(() => gallery().onOpenProduct('cola'));
    // The product opens as it stands on the sheet, the unsaved count included.
    expect(modal().row).toMatchObject({ product: { name: 'Coca-Cola' }, closingStock: '40' });
    act(() => modal().onPictureResult('saved'));
    expect(page.toasts).toEqual([[messages.products.picture.saved, undefined]]);

    act(() => modal().onClose());
    expect(modal().row).toBeNull();
    expect(typed('cola')).toBe('40');
    // Still unsaved, so leaving the page still asks (CLS-R23).
    expect(page.leaveGuards.at(-1)).toBe(true);
    expect(page.loads).toBe(1);
  });

  it('opens for every role: only the owner may set the picture, only with Products open to them is it linked', async () => {
    await open();
    expect(modal()).toMatchObject({ isOwner: true, canOpenProducts: true });
    unmount?.();
    Object.assign(page, { role: 'viewer', featureAccess: ['closing_stock'] });
    await open();
    act(() => gallery().onOpenProduct('water'));
    expect(modal()).toMatchObject({ row: { product: { name: 'Water' } }, isOwner: false, canOpenProducts: false });
  });

  it('finds a product in any language without losing its unsaved count', async () => {
    await open();
    act(() => gallery().onClosingStockChange('cola', '40'));
    const search = (text: string) => act(() => (page.search as { onChange: (value: string) => void }).onChange(text));
    const shown = () => gallery().sections.flatMap((section) => section.items).map((row) => row.product.name);
    for (const text of ['kola', 'кола', 'coca']) {
      search(text);
      expect(shown()).toEqual(['Coca-Cola']);
    }
    search('вода');
    expect(shown()).toEqual(['Water']);
    // By its Russian name while the app is in English; the cards get the query to say so.
    search('бонак');
    expect(shown()).toEqual(['Water']);
    expect(gallery().query).toBe('бонак');
    search('');
    expect(shown()).toEqual(['Coca-Cola', 'Water']);
    expect(typed('cola')).toBe('40');
  });

  it('names the search when it alone finds nothing, and not when a category is chosen too (CLS-R54)', async () => {
    page.category = 'Drinks';
    await open();
    const change = (control: unknown, value: string) => act(() => (control as { onChange: (value: string) => void }).onChange(value));
    change(page.search, 'fanta');
    expect(page.empty).toMatchObject({ title: 'Nothing matches “fanta”', description: messages.closingStock.noMatchBody });
    change(page.categories, 'Drinks');
    expect(page.empty).toMatchObject({ title: messages.closingStock.noMatchTitle, description: messages.closingStock.noMatchBody });
  });
});
