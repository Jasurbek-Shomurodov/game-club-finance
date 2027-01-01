import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { ClosingStockGalleryProps } from './ClosingStockGallery';
import type { ProductDetailsModalProps } from './ProductDetailsModal';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { StockWriteOffInput } from '@/lib/stockWriteOffs';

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
  /** Another day than the plain one of two drinks. */
  day: null as unknown,
  ingredients: null as unknown,
  save: null as (() => Promise<void>) | null,
  saveError: null as unknown,
  saved: [] as { p_counts: { product_id: string }[] }[],
  /** The write-off dialog's props, and the name of every RPC sent. */
  writeOff: null as unknown,
  rpcs: [] as string[],
  /** The day in the address (`?date=`); none is the open day. */
  date: null as string | null,
  alerts: [] as unknown[],
  toasts: [] as unknown[][],
  leaveGuards: [] as boolean[],
  /** The section that throws while it is drawn, and what was recorded of it. */
  broken: null as string | null,
  failure: new RangeError('Maximum call stack size exceeded'),
  reported: [] as unknown[][],
  steppers: {} as Record<string, unknown>,
  pictures: 0,
  views: null as unknown,
  /** What the page keeps in the browser. */
  stored: [] as string[][],
  bulk: null as unknown,
  /** Runs as the database answers a save. */
  saveDone: null as (() => void) | null,
  menu: [] as { onSelect: () => void }[],
  openWriteOff: null as (() => void) | null,
}));
const breaks = (section: string) => { if (page.broken === section) throw page.failure; };

vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: (...args: unknown[]) => { page.reported.push(args); } }));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(page.date ? { date: page.date } : {}) }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', selectedClub: { id: 'club-1', name: 'Arena', stock_entry_mode: 'closing' }, role: page.role, featureAccess: page.featureAccess, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/components/layout/LeaveGuard', () => ({ useLeaveGuard: (active: boolean) => { page.leaveGuards.push(active); } }));
vi.mock('@/components/layout/BottomNav', () => ({ useTypingInField: () => false }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc: async (name: string, args: never) => { page.rpcs.push(name); page.saved.push(args); page.saveDone?.(); return { error: page.saveError }; } }), invalidateReadCache: () => undefined }));
vi.mock('@/lib/supabase/promotions', () => ({ fetchPromotions: async () => ({ data: [], error: null }) }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageChargesOfDay: async () => null }));
vi.mock('@/lib/supabase/closingStockQueries', () => ({
  // Nothing was saved elsewhere since the sheet loaded.
  fetchSavedCountValues: async () => ({ data: (page.day as { counts: unknown[] } | null)?.counts ?? [], error: null }),
  loadClosingStockDay: async () => {
    page.loads += 1;
    if (page.day) return { data: page.day, error: null };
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
  ClosingStockGallery: (props: unknown) => { breaks('cards'); page.gallery = props; return null; },
  ClosingStockGallerySkeleton: () => null,
  preventNonSignedIntegerNumberInput: () => undefined,
}));
vi.mock('./ClosingStockIngredients', () => ({ ClosingStockIngredients: (props: unknown) => { breaks('ingredients'); page.ingredients = props; return null; } }));
vi.mock('@/lib/activityNotices', () => ({ announceActivity: () => undefined }));
vi.mock('./ProductDetailsModal', () => ({ ProductDetailsModal: (props: { row: unknown }) => { if (props.row) breaks('product'); page.modal = props; return null; } }));
vi.mock('./BulkStockUpdateModal', () => ({ BulkStockUpdateModal: (props: { open: boolean }) => { if (props.open) breaks('bulk_update'); else breaks('bulk_update closing'); page.bulk = props; return null; } }));
vi.mock('./StockGlance', () => ({ StockGlance: () => { breaks('glance'); return null; }, StockGlanceSkeleton: () => null }));
vi.mock('@/components/stock-adjustments/StockWriteOffModal', () => ({ StockWriteOffModal: (props: { open: boolean }) => { if (props.open) breaks('write_off'); else breaks('write_off closing'); page.writeOff = props; return null; } }));
vi.mock('@/components/stock-adjustments/WriteOffDetailsModal', () => ({ WriteOffDetailsModal: () => null }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Card: ({ children }: { children: ReactNode }) => children,
    CardHeader: ({ children }: { children: ReactNode }) => children,
    SectionHeading: ({ action }: { action?: ReactNode }) => action ?? null,
    SearchInput: (props: unknown) => { page.search = props; return null; },
    SegmentedControl: (props: { label: string }) => { if (props.label === messages.closingStock.category) page.categories = props; else page.views = props; return null; },
    Stepper: (props: { label: string }) => { breaks('table'); page.steppers[props.label] = props; return null; },
    ProductImage: () => { page.pictures += 1; return null; },
    EmptyState: (props: unknown) => { page.empty = props; return null; },
    PageHeader: ({ action }: { action?: ReactNode }) => action ?? null, DatePicker: nothing, ActionMenu: (props: { items: { onSelect: () => void }[] }) => { page.menu = props.items; return null; },
    MetricCard: () => { breaks('figures'); return null; }, MetricGridSkeleton: nothing,
    InlineAlert: (props: { children?: ReactNode }) => { page.alerts.push(props.children); return null; }, SkeletonStatus: nothing,
    // Both Save buttons, the header's and the phone's, save the same way.
    Button: (props: { onClick?: () => Promise<void>; children?: ReactNode }) => { if (props.children === messages.closingStock.submit) page.save = props.onClick ?? null; if (props.children === messages.closingStock.writeOffButton) page.openWriteOff = props.onClick ?? null; return null; },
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
  getBoundingClientRect() { return { height: 0 }; }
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
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, localStorage: { getItem: () => null, setItem: (key: string, value: string) => { page.stored.push([key, value]); }, removeItem() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval });
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
    Object.assign(page, { gallery: null, modal: null, categories: null, empty: null, category: null, role: 'owner', featureAccess: null, loads: 0, day: null, ingredients: null, save: null, saveError: null, saved: [], writeOff: null, rpcs: [], date: null, alerts: [], toasts: [], leaveGuards: [], broken: null, reported: [], steppers: {}, pictures: 0, views: null, stored: [], bulk: null, saveDone: null, menu: [], openWriteOff: null });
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

  describe('a count from the write-off dialog (CLS-R37)', () => {
    const dialog = () => page.writeOff as { rows: ClosingStockRowData[]; date: string; today: string; clubId: string; onSave: (input: StockWriteOffInput) => Promise<string | null> };
    const counted: StockWriteOffInput = { productId: 'cola', kind: 'correction', quantity: 2, note: '', count: { counted: 67, expected: 65 } };
    const record = async (input = counted) => {
      let said: string | null = null;
      await act(async () => { said = await dialog().onSave(input); });
      return said;
    };

    it('is sent as the count, and not while the sheet has unsaved counts', async () => {
      await open();
      expect(dialog()).toMatchObject({ clubId: 'club-1', date: dialog().today });
      act(() => gallery().onClosingStockChange('cola', '40'));
      expect(await record()).toBe(messages.closingStock.writeOffSaveCountFirst);
      // The dialog still counts against the saved stock, not the unsaved one.
      expect(dialog().rows.find((row) => row.product.id === 'cola')?.closingStock).toBe('65');
      act(() => gallery().onClosingStockChange('cola', '65'));
      expect(await record()).toBeNull();
      expect(page.rpcs).toEqual(['record_stock_count']);
      expect(page.saved).toEqual([{ p_club_id: 'club-1', p_date: dialog().date, p_product_id: 'cola', p_counted: 67, p_expected: 65, p_note: null }]);
      // Never "Write-off saved": nothing was written off.
      expect(page.toasts).toEqual([['Count saved: 67 pcs in stock']]);
    });

    it('reloads the day when the stock changed meanwhile, and asks to check the count', async () => {
      await open();
      page.saveError = { code: '23514', message: 'changed', hint: 'stock_changed_since_count' };
      expect(await record()).toBe(messages.closingStock.countStockChanged.replace('{product}', 'Coca-Cola'));
      expect(page.loads).toBe(2);
      page.saveError = { code: '23514', message: 'taken', hint: 'count_has_write_off' };
      expect(await record()).toBe(messages.closingStock.countHasWriteOff.replace('{product}', 'Coca-Cola'));
      // The record in the way is loaded too.
      expect(page.loads).toBe(3);
      page.saveError = { code: '23514', message: 'charged', hint: 'shortage_charged' };
      expect(await record()).toBe(messages.closingStock.errorShortageCharged);
    });

    it('of a past day with nothing saved goes with the whole sheet, for the database to check', async () => {
      page.date = '2026-12-20';
      await open();
      expect(dialog().date).toBe('2026-12-20');
      expect(await record()).toBeNull();
      expect(page.rpcs).toEqual(['record_stock_count']);
      const [{ p_sheet: sheet }] = page.saved as unknown as { p_sheet: object[] }[];
      expect(sheet).toEqual([
        expect.objectContaining({ product_id: 'cola', closing_stock: 65, sold_quantity: 0, adjustment_quantity: 0 }),
        expect.objectContaining({ product_id: 'water', closing_stock: 10, sold_quantity: 0, adjustment_quantity: 0 }),
      ]);
      // Another product on the sheet changed elsewhere: the day is read again, not only refused.
      const loads = page.loads;
      page.saveError = { code: '23514', message: 'Sold quantity does not match the stock movement.' };
      expect(await record()).toBe(messages.closingStock.countDayChanged);
      expect(page.loads).toBe(loads + 1);
    });
  });

  describe('a section that fails (CLS-R72, CLS-R73)', () => {
    const said = messages.closingStock.sectionFailed;
    const inTable = () => page.steppers['Closing Stock · Coca-Cola'] as { value: string; onChange: (value: string) => void };
    const saveDay = () => act(async () => { await page.save?.(); });
    const savedCounts = () => page.saved.map((call) => call.p_counts.map((row) => [row.product_id, (row as { closing_stock?: number }).closing_stock]));
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('gives the table without pictures for the cards, with the typed counts, and the day saves', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '40'));
      page.broken = 'cards';
      // The next key typed is what breaks them.
      act(() => gallery().onClosingStockChange('water', '9'));
      expect(page.reported).toEqual([['page', page.failure, 'cards']]);
      expect(page.alerts).toContain(said.cards);
      expect(inTable().value).toBe('40');
      expect(page.pictures).toBe(0);
      expect(page.views).toMatchObject({ value: 'table' });
      expect(page.leaveGuards.at(-1)).toBe(true);

      act(() => inTable().onChange('38'));
      expect(inTable().value).toBe('38');
      await saveDay();
      expect(savedCounts()).toEqual([[['cola', 38], ['water', 9]]]);
      // The choice kept in the browser was not touched, and the table stays after the day is read again.
      expect(page.stored).toEqual([]);
      expect(page.views).toMatchObject({ value: 'table' });
      expect(page.reported).toHaveLength(1);
    });

    it('tries the cards again when they are chosen', async () => {
      page.broken = 'cards';
      await open();
      expect(page.gallery).toBeNull();
      page.broken = null;
      act(() => (page.views as { onChange: (value: string) => void }).onChange('cards'));
      expect(page.views).toMatchObject({ value: 'cards' });
      expect(typed('cola')).toBe('65');
    });

    it('asks to reload when the table fails too, and what was typed still saves', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '40'));
      page.broken = 'table';
      act(() => (page.views as { onChange: (value: string) => void }).onChange('table'));
      expect(page.alerts).toContain(said.table);
      expect(page.reported).toEqual([['page', page.failure, 'table']]);
      await saveDay();
      expect(savedCounts()).toEqual([[['cola', 40], ['water', 10]]]);
    });

    it.each(['figures', 'glance', 'ingredients'])('leaves the form working when the %s fail', async (section) => {
      page.broken = section;
      if (section === 'ingredients') {
        const product = { club_id: 'club-1', category: null, sale_price: 10, cost_price: 5, current_stock: 0, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '' };
        page.day = {
          products: [{ ...product, id: 'cola', name: 'Coca-Cola' }, { ...product, id: 'sugar', name: 'sugar', is_ingredient: true, unit: 'g' }], counts: [], purchases: [],
          previousClosings: { cola: 65, sugar: 10 }, isCurrentDate: true, hasSavedCounts: false, draftEligible: false,
        };
      }
      await open();
      expect(page.reported).toEqual([['page', page.failure, section]]);
      expect(page.alerts).toContain(said.part);
      act(() => gallery().onClosingStockChange('cola', '40'));
      await saveDay();
      expect(savedCounts()[0]).toContainEqual(['cola', 40]);
      // The day read again after the save is another try, which works once the cause is gone.
      expect(page.reported).toHaveLength(2);
      page.broken = null;
      act(() => gallery().onClosingStockChange('cola', '39'));
      await saveDay();
      page.alerts = [];
      act(() => gallery().onClosingStockChange('cola', '38'));
      expect(page.alerts).not.toContain(said.part);
      expect(page.reported).toHaveLength(2);
    });

    it.each<[string, () => void, () => boolean]>([
      ['bulk_update', () => page.menu[0].onSelect(), () => (page.bulk as { open: boolean }).open],
      ['write_off', () => page.openWriteOff?.(), () => (page.writeOff as { open: boolean }).open],
      ['product', () => gallery().onOpenProduct('cola'), () => modal().row !== null],
    ])('closes the %s dialog with a notice, keeps the counts and opens it again', async (section, openDialog, isOpen) => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '40'));
      page.broken = section;
      act(openDialog);
      expect(page.reported).toEqual([['page', page.failure, section]]);
      expect(page.toasts).toEqual([[said.dialog, 'error']]);
      expect(isOpen()).toBe(false);
      expect(typed('cola')).toBe('40');
      page.broken = null;
      act(openDialog);
      expect(isOpen()).toBe(true);
      await saveDay();
      expect(savedCounts()).toEqual([[['cola', 40], ['water', 10]]]);
    });

    it('does not ask to open a dialog again when it fails while closing, and opens it the next time', async () => {
      await open();
      act(() => page.menu[0].onSelect());
      page.broken = 'bulk_update closing';
      act(() => (page.bulk as { onClose: () => void }).onClose());
      expect(page.reported).toEqual([['page', page.failure, 'bulk_update']]);
      expect(page.toasts).toEqual([]);
      page.broken = null;
      act(() => page.menu[0].onSelect());
      expect((page.bulk as { open: boolean }).open).toBe(true);
    });

    it('never asks for a write-off again once it is saved, though the dialog failed before it closed', async () => {
      await open();
      const dialog = () => page.writeOff as { open: boolean; onSave: (input: StockWriteOffInput) => Promise<string | null> };
      act(() => page.openWriteOff?.());
      let said: string | null = 'nothing';
      await act(async () => {
        const saving = dialog().onSave({ productId: 'cola', kind: 'expired', quantity: 2, note: '' });
        // The next time the page is drawn, which is after the save, with the dialog still open.
        page.saveDone = () => { page.broken = 'write_off'; };
        said = await saving;
      });
      expect(said).toBeNull();
      expect(page.reported).toEqual([['page', page.failure, 'write_off']]);
      expect(page.toasts).toEqual([[messages.closingStock.writeOffSaved]]);
    });
  });

  describe('with tech cards (263)', () => {
    const item = (id: string, overrides: object) => ({
      id, club_id: 'club-1', name: id, category: null, sale_price: 0, cost_price: 0, current_stock: 0, tracks_inventory: true,
      low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
    });
    const day = (hasSavedCounts = false) => ({
      products: [item('coffee', { sale_price: 12_000, tracks_inventory: false }), item('sugar', { cost_price: 10, current_stock: 1_000, is_ingredient: true, unit: 'g' })],
      counts: hasSavedCounts ? [
        { product_id: 'coffee', sold_quantity: 1, sale_price: 12_000, cost_price: 800 },
        { product_id: 'sugar', previous_stock: 1_000, closing_stock: 920, sold_quantity: 0, recipe_used_quantity: 80, sale_price: 0, cost_price: 10 },
      ] : [],
      purchases: [], previousClosings: { sugar: 1_000 }, isCurrentDate: true, hasSavedCounts, draftEligible: false,
      recipes: { book: { coffee: [{ ingredientId: 'sugar', quantity: 80 }] }, unitCosts: { coffee: 800 }, refreshIds: [] },
    });
    const ingredient = () => (page.ingredients as { rows: { product: { id: string }; recipeUsed: number; closingStock: string }[] }).rows[0];
    const sent = () => page.saved.map((call) => call.p_counts.map((row) => row.product_id));

    it('keeps ingredients out of the products to count and works them out as sales are typed', async () => {
      page.day = day();
      await open();
      expect(gallery().sections.flatMap((section) => section.items).map((row) => row.product.id)).toEqual(['coffee']);
      act(() => gallery().onSoldQuantityChange('coffee', '3'));
      expect(ingredient()).toMatchObject({ product: { id: 'sugar' }, recipeUsed: 240, closingStock: '760' });
      expect(gallery().leftToMake?.get('coffee')).toBe(9);
      expect(gallery().sections[0].items[0].product.cost_price).toBe(800);
      await act(async () => { await page.save?.(); });
      expect(sent()).toEqual([['coffee', 'sugar']]);
    });

    it('sends only the sales of a saved day', async () => {
      page.day = day(true);
      await open();
      act(() => gallery().onSoldQuantityChange('coffee', '2'));
      expect(ingredient()).toMatchObject({ recipeUsed: 160, closingStock: '840' });
      await act(async () => { await page.save?.(); });
      expect(sent()).toEqual([['coffee']]);
    });

    it('stops sales the ingredient does not cover before saving, naming it and both amounts', async () => {
      page.day = day();
      await open();
      act(() => gallery().onSoldQuantityChange('coffee', '13'));
      await act(async () => { await page.save?.(); });
      expect(sent()).toEqual([]);
      expect(String(page.toasts.at(-1)?.[0]).replace(/\s/g, ' ')).toContain('Not enough sugar for these sales: 1 040 g needed, 1 000 g left. Lower the sold quantity to what there is and save, so nothing you entered is lost. Then record a purchase of sugar, or count it through Write-off,');
      // What was typed is still there, and lowering it saves, as the message says.
      act(() => gallery().onSoldQuantityChange('coffee', '12'));
      await act(async () => { await page.save?.(); });
      expect(sent()).toEqual([['coffee', 'sugar']]);
    });

    it('says when a card or a cost changed the saved figures, and a save alone records them (CLS-R69)', async () => {
      const said = messages.closingStock.recipesChanged.replace('{products}', 'coffee');
      page.day = day(true);
      await open();
      expect(page.alerts).not.toContain(said);
      unmount?.();
      page.day = { ...day(true), recipes: { ...day(true).recipes, unitCosts: { coffee: 1_600 }, refreshIds: ['coffee'] } };
      await open();
      expect(page.alerts).toContain(said);
      await act(async () => { await page.save?.(); });
      expect(sent()).toEqual([['coffee']]);
      unmount?.();
      // Nobody who cannot save is told to.
      Object.assign(page, { role: 'viewer', featureAccess: ['closing_stock'], alerts: [] });
      await open();
      expect(page.alerts).not.toContain(said);
    });

    it('counts an ingredient against its saved stock, though a card changed since the sales were saved (WO-R45)', async () => {
      page.day = { ...day(true), recipes: { ...day(true).recipes, book: { coffee: [{ ingredientId: 'sugar', quantity: 100 }] }, refreshIds: ['coffee'] } };
      await open();
      expect(ingredient()).toMatchObject({ closingStock: '900' });
      expect((page.writeOff as { rows: ClosingStockRowData[] }).rows.map((row) => [row.product.id, row.closingStock])).toEqual([['sugar', '920']]);
    });

    it('names a deleted ingredient the database will not move', async () => {
      page.day = day(true);
      page.saveError = { code: '23514', message: 'Archived products cannot receive new stock operations.', hint: 'ingredient_archived', details: '{"date":"2026-12-28","ingredient_id":"sugar"}' };
      await open();
      act(() => gallery().onSoldQuantityChange('coffee', '2'));
      await act(async () => { await page.save?.(); });
      expect(page.toasts.at(-1)?.[0]).toBe('sugar has been deleted, so the sales that used it on this day can no longer be changed.');
    });
  });
});
