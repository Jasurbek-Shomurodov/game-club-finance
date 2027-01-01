import { act, Children, isValidElement, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { ClosingStockGalleryProps } from './ClosingStockGallery';
import type { ProductDetailsModalProps } from './ProductDetailsModal';
import type { ClosingStockRowData } from '@/lib/closingStock';
import { formatDateOnly, formatDateTime } from '@/lib/formatters';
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
  /** The paragraphs inside the alerts. */
  lines: [] as unknown[],
  toasts: [] as unknown[][],
  leaveGuards: [] as boolean[],
  leave: null as (() => Promise<boolean>) | null,
  /** What is answered to the discard question, and how a date is picked. */
  discards: true,
  pickDate: null as ((value: string) => void) | null,
  /** The section that throws while it is drawn, and what was recorded of it. */
  broken: null as string | null,
  failure: new RangeError('Maximum call stack size exceeded'),
  reported: [] as unknown[][],
  steppers: {} as Record<string, unknown>,
  pictures: 0,
  views: null as unknown,
  /** What the page keeps in the browser. */
  stored: {} as Record<string, string>,
  /** Every button on the page by its label, the alerts' own included. */
  buttons: {} as Record<string, (() => void) | undefined>,
  storageRefused: false,
  clubId: 'club-1',
  bulk: null as unknown,
  /** Runs as the database answers a save. */
  saveDone: null as (() => void) | null,
  /** Holds the answer to a save back until it settles. */
  saveGate: null as Promise<void> | null,
  /** The same for the read before a save, and for a day that loads. */
  checkGate: null as Promise<void> | null,
  loadGate: null as Promise<void> | null,
  glance: null as unknown,
  menu: [] as { onSelect: () => void }[],
  openWriteOff: null as (() => void) | null,
  /** The zero-day question waits for its answer; `asked` has every question's title and text. */
  asked: [] as unknown[][],
  answer: null as ((value: boolean) => void) | null,
  /** What a question that no longer applies is closed with. */
  cancelConfirm: () => { page.answer?.(false); page.answer = null; },
  /** Whether each button with a label is disabled: both Save buttons are under one. */
  off: {} as Record<string, boolean[]>,
}));
const breaks = (section: string) => { if (page.broken === section) throw page.failure; };

vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: (...args: unknown[]) => { page.reported.push(args); } }));

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(page.date ? { date: page.date } : {}) }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: page.clubId, selectedClub: { id: page.clubId, name: 'Arena', stock_entry_mode: 'closing' }, role: page.role, featureAccess: page.featureAccess, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/components/layout/LeaveGuard', () => ({ useLeaveGuard: (active: boolean, ask: () => Promise<boolean>) => { page.leaveGuards.push(active); page.leave = ask; } }));
vi.mock('@/components/layout/BottomNav', () => ({ useTypingInField: () => false }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc: async (name: string, args: never) => { page.rpcs.push(name); page.saved.push(args); await page.saveGate; page.saveDone?.(); return { error: page.saveError }; } }), invalidateReadCache: () => undefined }));
vi.mock('@/lib/supabase/promotions', () => ({ fetchPromotions: async () => ({ data: [], error: null }) }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageChargesOfDay: async () => null }));
vi.mock('@/lib/supabase/closingStockQueries', () => ({
  // Nothing was saved elsewhere since the sheet loaded.
  fetchSavedCountValues: async () => { await page.checkGate; return { data: (page.day as { counts: unknown[] } | null)?.counts ?? [], error: null }; },
  loadClosingStockDay: async () => {
    page.loads += 1;
    await page.loadGate;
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
vi.mock('./StockGlance', () => ({ StockGlance: (props: unknown) => { breaks('glance'); page.glance = props; return null; }, StockGlanceSkeleton: () => null }));
vi.mock('@/components/stock-adjustments/StockWriteOffModal', () => ({ StockWriteOffModal: (props: { open: boolean }) => { if (props.open) breaks('write_off'); else breaks('write_off closing'); page.writeOff = props; return null; } }));
vi.mock('@/components/stock-adjustments/WriteOffDetailsModal', () => ({ WriteOffDetailsModal: () => null }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    Card: ({ children }: { children: ReactNode }) => children,
    CardHeader: ({ children }: { children: ReactNode }) => children,
    SectionHeading: ({ action }: { action?: ReactNode }) => action ?? null,
    SearchInput: (props: unknown) => { breaks('search'); page.search = props; return null; },
    SegmentedControl: (props: { label: string }) => { if (props.label === messages.closingStock.category) { breaks('chips'); page.categories = props; } else page.views = props; return null; },
    Stepper: (props: { label: string }) => { breaks('table'); page.steppers[props.label] = props; return null; },
    ProductImage: () => { page.pictures += 1; return null; },
    EmptyState: (props: unknown) => { page.empty = props; return null; },
    PageHeader: ({ action }: { action?: ReactNode }) => action ?? null, DatePicker: (props: { onChange: (value: string) => void }) => { breaks('date'); page.pickDate = props.onChange; return null; }, ActionMenu: (props: { items: { onSelect: () => void }[] }) => { page.menu = props.items; return null; },
    MetricCard: () => { breaks('figures'); return null; }, MetricGridSkeleton: nothing,
    InlineAlert: (props: { title?: ReactNode; children?: ReactNode; action?: ReactNode }) => { page.alerts.push(props.title ?? props.children); Children.forEach(props.children, (child) => { if (isValidElement<{ children?: ReactNode }>(child) && child.type === 'p') page.lines.push(child.props.children); }); return <>{props.children}{props.action}</>; }, SkeletonStatus: nothing,
    // Both Save buttons, the header's and the phone's, save the same way.
    Button: (props: { onClick?: () => Promise<void>; disabled?: boolean; children?: ReactNode }) => { page.buttons[String(props.children)] = props.onClick; (page.off[String(props.children)] ??= []).push(Boolean(props.disabled)); if (props.children === messages.closingStock.submit) page.save = props.onClick ?? null; if (props.children === messages.closingStock.writeOffButton) page.openWriteOff = props.onClick ?? null; return null; },
    useToast: () => ({ showToast: (...args: unknown[]) => { page.toasts.push(args); }, toastElement: null }),
    useConfirm: () => ({
      confirm: async ({ title, description }: { title: string; description?: string }) => {
        page.asked.push([title, description]);
        return title === messages.closingStock.zeroDay.title || title === messages.closingStock.zeroOthers.title ? new Promise<boolean>((resolve) => { page.answer = resolve; }) : page.discards;
      },
      confirmDialog: null, confirming: false, cancelConfirm: page.cancelConfirm,
    }),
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

const storage = {
  get length() { return Object.keys(page.stored).length; },
  key: (index: number) => Object.keys(page.stored)[index] ?? null,
  getItem: (key: string) => page.stored[key] ?? null,
  setItem: (key: string, value: string) => { page.stored[key] = value; },
  removeItem: (key: string) => { delete page.stored[key]; },
};

let unmount: (() => void) | undefined;
/** Draws the page again as it is, as when the shell changes the club. */
let redraw: (() => Promise<void>) | undefined;
async function open() {
  const root = createRoot(new FakeNode('DIV', fakeDocument) as unknown as Element);
  redraw = () => act(async () => root.render(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages}><ClosingStockPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  ));
  await redraw();
  unmount = () => act(() => root.unmount());
}
const gallery = () => page.gallery as ClosingStockGalleryProps;
const modal = () => page.modal as ProductDetailsModalProps;
const typed = (id: string) => gallery().sections.flatMap((section) => section.items).find((row) => row.product.id === id)?.closingStock;

describe('ClosingStockPage: a product opened from its card', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, get localStorage() { if (page.storageRefused) throw new Error('refused'); return storage; }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval });
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
    Object.assign(page, { gallery: null, modal: null, categories: null, empty: null, category: null, role: 'owner', featureAccess: null, loads: 0, day: null, ingredients: null, save: null, saveError: null, saved: [], writeOff: null, rpcs: [], date: null, alerts: [], lines: [], toasts: [], leaveGuards: [], broken: null, reported: [], steppers: {}, pictures: 0, views: null, stored: {}, buttons: {}, storageRefused: false, clubId: 'club-1', leave: null, discards: true, pickDate: null, bulk: null, saveDone: null, saveGate: null, checkGate: null, loadGate: null, glance: null, menu: [], openWriteOff: null, asked: [], answer: null, off: {} });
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
    const dialog = () => page.writeOff as { rows: ClosingStockRowData[]; date: string; today: string; clubId: string; countsSales: boolean; onSave: (input: StockWriteOffInput) => Promise<string | null> };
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

    it('goes with the day\'s sales in one save, and the dialog stops asking for them on a database that cannot take them (WO-R48)', async () => {
      const withSales: StockWriteOffInput = { productId: 'cola', kind: 'correction', quantity: 0, note: '', count: { counted: 60, expected: 65, sold: { total: 5, shown: 0 } } };
      await open();
      expect(dialog().countsSales).toBe(true);
      expect(await record(withSales)).toBeNull();
      expect(page.rpcs).toEqual(['record_stock_count_with_sales']);
      expect(page.saved).toEqual([{ p_club_id: 'club-1', p_date: dialog().date, p_product_id: 'cola', p_counted: 60, p_expected: 65, p_sold: 5, p_sold_shown: 0, p_note: null }]);
      expect(page.toasts).toEqual([['Count saved: 60 pcs in stock']]);
      // Before migration 274: nothing is saved, and the old warning takes the field's place.
      page.rpcs = [];
      page.saveError = { code: 'PGRST202', message: 'Could not find the function public.record_stock_count_with_sales' };
      expect(await record(withSales)).toBe(messages.closingStock.countTodayUnsaved);
      expect(page.rpcs).toEqual(['record_stock_count_with_sales']);
      expect(dialog().countsSales).toBe(false);
      expect(page.toasts).toHaveLength(1);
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
      expect(page.stored).toEqual({});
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

    it('does not say that a product could not be opened once its picture is on its way', async () => {
      await open();
      act(() => gallery().onOpenProduct('cola'));
      act(() => modal().onPictureUpload());
      page.broken = 'product';
      // The new picture is drawn before the upload says it is saved.
      act(() => gallery().onClosingStockChange('water', '9'));
      expect(page.reported).toEqual([['page', page.failure, 'product']]);
      act(() => modal().onPictureResult('saved'));
      expect(page.toasts).toEqual([[messages.products.picture.saved, undefined]]);
      // The next product opened starts anew.
      page.toasts = [];
      act(() => gallery().onOpenProduct('water'));
      expect(page.toasts).toEqual([[said.dialog, 'error']]);
    });

    it('keeps the day in sight when the date picker fails, and the count saves', async () => {
      const text = vi.spyOn(fakeDocument, 'createTextNode');
      page.date = '2026-12-20';
      page.broken = 'date';
      await open();
      // As the page opens, and once more when the day has loaded.
      expect(page.reported).toEqual(Array(2).fill(['page', page.failure, null]));
      expect(text.mock.calls.flat()).toContain(formatDateOnly('2026-12-20', 'en'));
      act(() => gallery().onClosingStockChange('cola', '40'));
      await saveDay();
      expect(page.saved.at(-1)).toMatchObject({ p_date: '2026-12-20' });
      expect(savedCounts()).toEqual([[['cola', 40], ['water', 10]]]);
    });

    const shownNames = () => gallery().sections.flatMap((section) => section.items).map((row) => row.product.name);
    const glance = () => page.glance as { onFindProduct: (name: string) => void; onSelectCategory: (category: string) => void };
    const pick = (control: unknown, value: string) => act(() => (control as { onChange: (value: string) => void }).onChange(value));
    it('hides no product behind a search box that failed, and has it back when it works again', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '40'));
      pick(page.search, 'coca');
      expect(shownNames()).toEqual(['Coca-Cola']);
      page.broken = 'search';
      pick(page.search, 'coca-');
      expect(shownNames()).toEqual(['Coca-Cola', 'Water']);
      expect(page.alerts).toContain(said.part);
      expect(new Set(page.reported.map(([, , section]) => section))).toEqual(new Set([null]));
      // Nor when the glance looks a product up.
      act(() => glance().onFindProduct('Water'));
      expect(shownNames()).toEqual(['Coca-Cola', 'Water']);
      page.broken = null;
      act(() => glance().onFindProduct('Water'));
      expect(shownNames()).toEqual(['Water']);
      expect(page.search).toMatchObject({ value: 'Water' });
      await saveDay();
      expect(savedCounts()).toEqual([[['cola', 40], ['water', 10]]]);
    });

    it('hides no product behind category chips that failed', async () => {
      const product = { club_id: 'club-1', sale_price: 10, cost_price: 5, current_stock: 65, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '' };
      page.day = {
        products: [{ ...product, id: 'cola', name: 'Coca-Cola', category: 'Drinks' }, { ...product, id: 'bar', name: 'Snickers', category: 'Snacks' }], counts: [], purchases: [],
        previousClosings: { cola: 65, bar: 10 }, isCurrentDate: true, hasSavedCounts: false, draftEligible: false,
      };
      await open();
      page.broken = 'chips';
      pick(page.categories, 'Drinks');
      expect(shownNames()).toEqual(['Coca-Cola', 'Snickers']);
      act(() => glance().onSelectCategory('Snacks'));
      expect(shownNames()).toEqual(['Coca-Cola', 'Snickers']);
      page.broken = null;
      act(() => glance().onSelectCategory('Snacks'));
      expect(shownNames()).toEqual(['Snickers']);
      expect(page.categories).toMatchObject({ value: 'Snacks' });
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

  describe('a day with nothing sold (CLS-R77)', () => {
    const words = messages.closingStock.zeroDay;
    const cancelConfirm = page.cancelConfirm;
    const submit = () => act(async () => { void page.save?.(); });
    /** An answer given after the question could be read, unless said otherwise. */
    const reply = (value: boolean, after = 2_000) => act(async () => { vi.setSystemTime(Date.now() + after); page.answer?.(value); });
    const kept = () => Object.keys(page.stored).filter((key) => key.startsWith('closing-stock-unsaved:'));
    const savedDay = {
      products: [], purchases: [], previousClosings: {}, isCurrentDate: true, hasSavedCounts: true, draftEligible: false,
      counts: [{ product_id: 'cola', previous_stock: 65, added_today: 0, closing_stock: 60, sold_quantity: 5, sale_price: 12_000, cost_price: 7_500 }],
    };
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); });
    afterEach(() => { vi.useRealTimers(); page.cancelConfirm = cancelConfirm; });

    it('asks first: Cancel saves nothing and keeps the sheet, a yes saves the whole day', async () => {
      page.date = '2026-12-20';
      await open();
      // Typed back to what there was: still a day with no sales, and still unsaved.
      act(() => gallery().onClosingStockChange('cola', '40'));
      act(() => gallery().onClosingStockChange('cola', '65'));
      await submit();
      expect(page.asked).toEqual([[words.title, words.body.replace('{date}', formatDateOnly('2026-12-20', 'en'))]]);
      expect(page.rpcs).toEqual([]);
      await reply(false);
      expect([page.rpcs, page.toasts, page.loads]).toEqual([[], [], 1]);
      expect(typed('cola')).toBe('65');
      expect(page.leaveGuards.at(-1)).toBe(true);

      await submit();
      await reply(true);
      expect(page.saved.map((call) => call.p_counts.map((row) => row.product_id))).toEqual([['cola', 'water']]);
      expect(page.toasts).toEqual([[messages.closingStock.success]]);
    });

    it('does not ask with a sale or a giveaway on the sheet, nor for a count the save would refuse', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '70'));
      await submit();
      expect([page.asked, page.rpcs, page.toasts.length]).toEqual([[], [], 1]);
      act(() => gallery().onClosingStockChange('cola', '64'));
      await submit();
      expect([page.asked, page.rpcs.length]).toEqual([[], 1]);
      act(() => gallery().onGiveawayChange('cola', '1'));
      act(() => gallery().onClosingStockChange('cola', '64'));
      await submit();
      expect([page.asked, page.rpcs.length]).toEqual([[], 2]);
    });

    it('does not ask for a day already saved', async () => {
      page.day = { ...savedDay, products: [{ id: 'cola', club_id: 'club-1', name: 'Coca-Cola', category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 60, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '' }] };
      await open();
      act(() => gallery().onClosingStockChange('cola', '65'));
      await submit();
      expect([page.asked, page.rpcs]).toEqual([[], ['save_closing_stock_counts']]);
    });

    it('asks when only a write-off was saved so far, as every other product would be saved with nothing sold', async () => {
      const item = (id: string) => ({ id, club_id: 'club-1', name: id, category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 10, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '' });
      page.day = {
        ...savedDay, products: [item('cola'), item('water')], previousClosings: { water: 10 },
        counts: [{ product_id: 'cola', previous_stock: 11, added_today: 0, adjustment_quantity: -1, adjustment_reason: 'expired', closing_stock: 10, sold_quantity: 0, sale_price: 12_000, cost_price: 7_500 }],
      };
      await open();
      await submit();
      expect([page.asked.length, page.rpcs]).toEqual([1, []]);
      await reply(false);
      act(() => gallery().onClosingStockChange('water', '9'));
      await submit();
      expect([page.asked.length, page.rpcs]).toEqual([1, ['save_closing_stock_counts']]);
    });

    it('does not ask when only an ingredient has no count yet', async () => {
      const item = (id: string, more = {}) => ({ id, club_id: 'club-1', name: id, category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 10, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...more });
      page.day = { ...savedDay, products: [item('cola'), item('sugar', { is_ingredient: true, unit: 'g', sale_price: 0 })], previousClosings: { cola: 65, sugar: 10 } };
      await open();
      await submit();
      expect([page.asked, page.rpcs]).toEqual([[], ['save_closing_stock_counts']]);
    });

    it('asks about the other products once a shelf count saved some of the day\'s sales (WO-R48)', async () => {
      const item = (id: string) => ({ id, club_id: 'club-1', name: id, category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 10, tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '' });
      page.day = { ...savedDay, products: [item('cola'), item('water')], previousClosings: { cola: 65, water: 10 } };
      await open();
      await submit();
      const others = messages.closingStock.zeroOthers;
      expect([page.asked.map(([title]) => title), page.rpcs]).toEqual([[others.title], []]);
      await reply(true);
      // Only what has no count yet is saved; the counted product stays as it was.
      expect(page.saved.map((call) => call.p_counts.map((row) => row.product_id))).toEqual([['water']]);
      expect(page.asked).toHaveLength(1);
    });

    it('does not ask for a write-off that saves the whole day, nor for Bulk Update', async () => {
      page.date = '2026-12-20';
      await open();
      await act(async () => {
        expect(await (page.writeOff as { onSave: (input: StockWriteOffInput) => Promise<string | null> }).onSave({ productId: 'cola', kind: 'expired', quantity: 2, note: '' })).toBeNull();
        expect(await (page.bulk as { onSave: (items: object[], summary: object) => Promise<string | null> }).onSave([], { totalQuantity: 0, totalPrice: 0 })).toBeNull();
      });
      expect([page.asked, page.rpcs]).toEqual([[], ['save_closing_stock_counts', 'save_closing_stock_counts']]);
    });

    it('takes a double tap for one tap, also when the second lands on the answer', async () => {
      await open();
      await submit();
      await submit();
      expect(page.asked).toHaveLength(1);
      await reply(true, 200);
      // Asked again, nothing saved.
      expect([page.asked.length, page.rpcs]).toEqual([2, []]);
      // Half a second after it first came up, a yes is an answer.
      await reply(true, 400);
      await reply(true);
      expect(page.rpcs).toEqual(['save_closing_stock_counts']);
    });

    it.each<[string, () => unknown]>([
      ['day', () => page.pickDate?.('2026-12-20')],
      ['club', () => { page.clubId = 'club-2'; return redraw?.(); }],
    ])('is closed unanswered when the %s changes, and the next sheet can be saved', async (_name, change) => {
      await open();
      await submit();
      await act(async () => { await change(); });
      expect(page.loads).toBe(2);
      expect(page.answer).toBeNull();
      expect([page.rpcs, page.toasts]).toEqual([[], []]);
      await submit();
      expect(page.asked).toHaveLength(2);
      await reply(true);
      expect(page.rpcs).toEqual(['save_closing_stock_counts']);
    });

    it('saves nothing for an answer about a sheet that is no longer on screen', async () => {
      page.cancelConfirm = () => undefined;
      await open();
      await submit();
      await act(async () => { page.pickDate?.('2026-12-20'); });
      await reply(true);
      expect([page.rpcs, page.toasts]).toEqual([[], []]);
    });

    it('comes after the answer about counts typed last time (CLS-R76)', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '50'));
      unmount?.();
      await open();
      await submit();
      expect([page.asked, page.toasts]).toEqual([[], [[messages.closingStock.keptCounts.answerFirst, 'error']]]);
      act(() => page.buttons[messages.closingStock.keptCounts.discard]?.());
      await submit();
      expect(page.asked).toHaveLength(1);
      await reply(false);
      // Typed after the question, and lost again: kept as ever.
      act(() => gallery().onClosingStockChange('cola', '49'));
      expect(kept()).toHaveLength(1);
    });
  });

  describe('products that could not be drawn (CLS-R78)', () => {
    const { submit, saveDraft } = messages.closingStock;
    const choose = (view: string) => act(() => (page.views as { onChange: (value: string) => void }).onChange(view));
    /** Whether Save, in both its places, and Save draft are off as the page stands. */
    const off = async () => { page.off = {}; await redraw?.(); return [page.off[submit], page.off[saveDraft]]; };
    const disabled = [[true, true], [true]];
    const enabled = [[false, false], [false]];
    beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('cannot be saved with nothing typed, until they are on screen again', async () => {
      await open();
      expect(await off()).toEqual(enabled);
      page.broken = 'table';
      choose('table');
      expect(await off()).toEqual(disabled);
      // The same view picked again tries nothing.
      choose('table');
      expect(await off()).toEqual(disabled);
      choose('cards');
      expect(await off()).toEqual(enabled);
      choose('table');
      expect(await off()).toEqual(disabled);
      choose('cards');
      page.broken = null;
      choose('table');
      expect(page.steppers['Closing Stock · Coca-Cola']).toBeDefined();
      expect(await off()).toEqual(enabled);
    });

    it('are judged by the day on screen: another day that fails is off too, one that works is not', async () => {
      await open();
      page.broken = 'table';
      choose('table');
      await act(async () => { page.pickDate?.('2026-12-20'); });
      expect(page.reported).toHaveLength(2);
      expect(await off()).toEqual(disabled);
      page.broken = null;
      await act(async () => { page.pickDate?.('2026-12-21'); });
      expect(await off()).toEqual(enabled);
    });

    it('fail when the page opens in the table', async () => {
      page.stored['closing-stock:view'] = 'table';
      page.broken = 'table';
      await open();
      expect(await off()).toEqual(disabled);
    });

    it('can be saved with a count on the sheet: typed, put back, or from a draft', async () => {
      await open();
      act(() => gallery().onClosingStockChange('cola', '40'));
      page.broken = 'table';
      choose('table');
      expect(await off()).toEqual(enabled);

      unmount?.();
      await open();
      choose('table');
      expect(await off()).toEqual(disabled);
      act(() => page.buttons[messages.closingStock.keptCounts.restore]?.());
      expect(await off()).toEqual(enabled);
      act(() => page.buttons[saveDraft]?.());
      expect(page.leaveGuards.at(-1)).toBe(false);
      expect(await off()).toEqual(enabled);
    });
  });

  describe('counts typed and not saved (CLS-R74, CLS-R75)', () => {
    const words = messages.closingStock.keptCounts;
    const offerFor = (count: number) => (count === 1 ? '1 product has a count that was typed but not saved' : `${count} products have counts that were typed but not saved`);
    /** What the page says as it stands, without what it said before. */
    const said = () => { page.alerts = []; page.buttons = {}; act(() => gallery().onOpenProduct('water')); act(() => modal().onClose()); return page.alerts; };
    const offered = () => said().some((text) => /typed but not saved/.test(String(text)));
    const kept = (date?: string) => Object.entries(page.stored).filter(([key]) => key.startsWith('closing-stock-unsaved:') && (!date || key.endsWith(date)))
      .flatMap(([, value]) => (JSON.parse(value) as { edits: { productId: string; closingStock: string }[] }).edits.map((edit) => [edit.productId, edit.closingStock]));
    const type = (id: string, value: string) => act(() => gallery().onClosingStockChange(id, value));
    const press = (label: string) => act(() => page.buttons[label]?.());
    const saveDay = () => act(async () => { await page.save?.(); });
    /** The page gone without a goodbye, as after a crash or a reload, and opened again. */
    const reopen = async () => { unmount?.(); page.gallery = null; page.alerts = []; page.leaveGuards = []; await open(); };
    const item = (id: string, name: string, overrides: object = {}) => ({
      id, club_id: 'club-1', name, category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 65, tracks_inventory: true,
      low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
    });
    const count = (id: string, previous: number, closing: number) => ({ product_id: id, previous_stock: previous, added_today: 0, closing_stock: closing, sold_quantity: previous - closing, sale_price: 12_000, cost_price: 7_500 });
    const savedDay = (cola = 60, water = 8) => ({
      products: [item('cola', 'Coca-Cola'), item('water', 'Water')], counts: [count('cola', 65, cola), count('water', 10, water)], purchases: [],
      previousClosings: { cola: 65, water: 10 }, isCurrentDate: true, hasSavedCounts: true, draftEligible: false,
    });

    it('are offered after the page was lost, and put back only when asked to', async () => {
      page.day = savedDay();
      await open();
      expect(offered()).toBe(false);
      type('cola', '5');
      type('cola', '50');
      type('water', '7');
      expect(kept()).toEqual([['cola', '50'], ['water', '7']]);

      await reopen();
      expect(said()).toContain(offerFor(2));
      expect(typed('cola')).toBe('60');
      expect(page.leaveGuards.at(-1)).toBe(false);
      // Loading the day left the record alone: lost again before an answer, it is offered again.
      await reopen();
      expect(said()).toContain(offerFor(2));

      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['50', '7']);
      expect(page.leaveGuards.at(-1)).toBe(true);
      expect(offered()).toBe(false);
      expect(kept()).toEqual([['cola', '50'], ['water', '7']]);

      await saveDay();
      expect(page.saved.at(-1)?.p_counts.map((row) => row.product_id)).toEqual(['cola', 'water']);
      expect(page.stored).toEqual({});
      expect(offered()).toBe(false);
    });

    it('are not kept once typed back, nor offered when the day already holds them', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('cola', '60');
      expect(page.stored).toEqual({});
      type('cola', '50');
      page.day = savedDay(50);
      await reopen();
      expect(offered()).toBe(false);
    });

    it('stay as they are for a product counted elsewhere since, which is named', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('water', '7');
      page.day = savedDay(58);
      await reopen();
      expect(said()).toContain(offerFor(2));
      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['58', '7']);
      expect(said()).toContain(words.notRestored.replace('{products}', 'Coca-Cola'));
      expect(kept()).toEqual([['water', '7']]);
    });

    it('are not turned into sales by a delivery since, and the product is named', async () => {
      const unsavedDay = (purchased: number) => ({
        products: [item('cola', 'Coca-Cola', { current_stock: 65 + purchased }), item('water', 'Water')], counts: [], purchases: purchased ? [{ product_id: 'cola', quantity: purchased }] : [],
        previousClosings: { cola: 65, water: 10 }, isCurrentDate: true, hasSavedCounts: false, draftEligible: false,
      });
      page.day = unsavedDay(0);
      await open();
      type('cola', '50');
      type('water', '7');
      page.day = unsavedDay(24);
      await reopen();
      expect(said()).toContain(offerFor(2));
      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['89', '7']);
      expect(said()).toContain(words.notRestored.replace('{products}', 'Coca-Cola'));
    });

    it('are gone when declined', async () => {
      await open();
      type('cola', '50');
      await reopen();
      expect(said()).toContain(offerFor(1));
      press(words.discard);
      expect(page.stored).toEqual({});
      expect(offered()).toBe(false);
      expect(typed('cola')).toBe('65');
      await reopen();
      expect(offered()).toBe(false);
    });

    it('join what is typed while they are offered, which wins for its own product only', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('water', '7');
      await reopen();
      type('water', '5');
      expect(said()).toContain(offerFor(1));
      expect(kept()).toEqual([['cola', '50'], ['water', '5']]);
      // Typed back to the saved count is an answer too.
      type('water', '8');
      expect(kept()).toEqual([['cola', '50']]);
      said();
      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['50', '8']);
    });

    it('are forgotten when the user discards them, not when they stay', async () => {
      await open();
      type('cola', '50');
      page.discards = false;
      await act(async () => { await page.leave?.(); });
      expect(kept()).toEqual([['cola', '50']]);
      page.discards = true;
      await act(async () => { await page.leave?.(); });
      expect(page.stored).toEqual({});

      // A date picked: the rows of the day left are not kept for the day opened.
      type('cola', '40');
      await act(async () => { page.pickDate?.('2026-12-20'); });
      expect(page.loads).toBe(2);
      expect(page.stored).toEqual({});
      type('cola', '30');
      expect(kept('2026-12-20')).toEqual([['cola', '30']]);
    });

    it.each([['another product', 'water', '5'], ['the offered product', 'cola', '40']])('stay as they were when only what was typed on %s this time is discarded', async (_name, id, value) => {
      await open();
      type('cola', '50');
      const before = { ...page.stored };
      await reopen();
      type(id, value);
      expect(page.stored).not.toEqual(before);
      await act(async () => { page.pickDate?.('2026-12-20'); });
      expect(page.loads).toBe(3);
      expect(page.stored).toEqual(before);
    });

    it('go with the discarded sheet once they were restored to it', async () => {
      await open();
      type('cola', '50');
      await reopen();
      said();
      press(words.restore);
      await act(async () => { await page.leave?.(); });
      expect(page.stored).toEqual({});
    });

    it('keep the time each was typed, and the alert shows the first', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        const at = (time: string) => vi.setSystemTime(new Date(time));
        const times = () => Object.values(page.stored).flatMap((value) => (JSON.parse(value) as { edits: { productId: string; typedAt: string }[] }).edits.map((edit) => [edit.productId, edit.typedAt]));
        const typedLine = (time: string) => words.body.replace('{time}', formatDateTime(time, 'en'));
        const [two, eight, nine] = ['2027-01-01T09:00:00.000Z', '2027-01-01T15:00:00.000Z', '2027-01-01T16:00:00.000Z'];
        at(two);
        await open();
        type('cola', '50');
        await reopen();
        at(eight);
        type('water', '7');
        expect(times()).toEqual([['cola', two], ['water', eight]]);
        await reopen();
        said();
        expect(page.lines).toContain(typedLine(two));
        // Restored, a count is still from when it was typed; typed again, it is new.
        press(words.restore);
        expect(times()).toEqual([['cola', two], ['water', eight]]);
        at(nine);
        type('cola', '49');
        expect(times()).toEqual([['cola', nine], ['water', eight]]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('of a club opened while another’s save was on its way are left alone by it', async () => {
      page.clubId = 'club-2';
      await open();
      type('cola', '30');
      page.clubId = 'club-1';
      await reopen();
      type('water', '7');
      expect(Object.keys(page.stored)).toHaveLength(2);

      let answer = () => {};
      page.saveGate = new Promise((resolve) => { answer = resolve; });
      let saving: Promise<void> | undefined;
      await act(async () => { saving = page.save?.(); });
      expect(page.rpcs).toEqual(['save_closing_stock_counts']);
      page.clubId = 'club-2';
      await redraw?.();
      expect(said()).toContain(offerFor(1));
      type('water', '5');
      await act(async () => { answer(); await saving; });

      // The saved club's record is gone; this one's offer, typing and unsaved mark stay.
      expect(Object.keys(page.stored).map((key) => key.split(':')[1])).toEqual(['club-2']);
      expect(said()).toContain(offerFor(1));
      expect(page.leaveGuards.at(-1)).toBe(true);
      type('water', '4');
      expect(kept()).toEqual([['cola', '30'], ['water', '4']]);
    });

    const refusal = messages.closingStock.errorPermission;
    const outdated = messages.closingStock.staleCounts.replace('{products}', 'Coca-Cola');
    it.each([
      ['refused', 'opened', refusal], ['refused', 'being opened', refusal],
      ['outdated', 'opened', outdated], ['outdated', 'being opened', outdated],
    ])('of a save found %s after another club was %s are said in a toast, not on the sheet of that club', async (why, when, message) => {
      const gate = () => { let release = () => {}; const closed = new Promise<void>((resolve) => { release = resolve; }); return { closed, release }; };
      const [answer, load] = [gate(), gate()];
      page.day = savedDay();
      await open();
      type('cola', '50');
      page[why === 'refused' ? 'saveGate' : 'checkGate'] = answer.closed;
      if (why === 'refused') page.saveError = { code: '42501', message: 'no' };
      let saving: Promise<void> | undefined;
      await act(async () => { saving = page.save?.(); });
      page.clubId = 'club-2';
      if (when === 'being opened') page.loadGate = load.closed;
      await redraw?.();
      await act(async () => { await Promise.resolve(); });
      if (why === 'outdated') page.day = savedDay(58);
      await act(async () => { answer.release(); await saving; });
      await act(async () => { load.release(); });
      expect(page.loads).toBe(2);
      expect(page.toasts).toEqual([[message, 'error']]);
      expect(said()).not.toContain(message);
      // On the sheet it belongs to, it is said there as well.
      page.saveGate = page.checkGate = page.loadGate = null;
      page.day = savedDay();
      page.clubId = 'club-1';
      await reopen();
      press(words.restore);
      if (why === 'outdated') page.day = savedDay(58);
      await saveDay();
      expect(said()).toContain(message);
    });

    it('leave the sheet when they are discarded and the page stays open, as for a link back to it', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('water', '70');
      await saveDay();
      const invalid = page.toasts.at(-1)?.[0];
      expect(said()).toContain(invalid);
      await act(async () => { expect(await page.leave?.()).toBe(true); });
      expect([typed('cola'), typed('water')]).toEqual(['60', '8']);
      expect(page.leaveGuards.at(-1)).toBe(false);
      expect(said()).not.toContain(invalid);
      expect(page.stored).toEqual({});
      await saveDay();
      expect([page.toasts.at(-1), page.rpcs]).toEqual([[messages.closingStock.noChanges], []]);
      type('water', '7');
      expect(kept()).toEqual([['water', '7']]);
    });

    it('show an unanswered offer again as it was made, once what was typed over it is discarded', async () => {
      await open();
      type('cola', '50');
      type('water', '7');
      const before = { ...page.stored };
      await reopen();
      type('cola', '40');
      await saveDay();
      expect(said()).toEqual(expect.arrayContaining([words.answerFirst, offerFor(1)]));
      await act(async () => { await page.leave?.(); });
      expect(said()).toContain(offerFor(2));
      expect(said()).not.toContain(words.answerFirst);
      expect(typed('cola')).toBe('65');
      expect(page.stored).toEqual(before);
      said();
      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['50', '7']);
    });

    it('go back to the saved draft when discarded', async () => {
      await open();
      type('cola', '50');
      press(messages.closingStock.saveDraft);
      type('cola', '40');
      await act(async () => { await page.leave?.(); });
      expect(typed('cola')).toBe('50');
      expect(page.leaveGuards.at(-1)).toBe(false);
      expect(kept()).toEqual([]);
    });

    it('are dropped one by one when the day holds them: a save whose answer was lost is never offered later', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('water', '7');
      page.saveError = { message: 'Failed to fetch' };
      await saveDay();
      expect(kept()).toEqual([['cola', '50'], ['water', '7']]);
      // It had been saved, all but the water somebody counted again.
      page.day = savedDay(50);
      await reopen();
      expect(said()).toContain(offerFor(1));
      expect(kept()).toEqual([['water', '7']]);
      // The count changes: what was saved then is not unsaved now.
      page.day = savedDay(45, 7);
      await reopen();
      expect(offered()).toBe(false);
      expect(page.stored).toEqual({});
    });

    it('survive a failed save', async () => {
      await open();
      type('cola', '50');
      page.saveError = { code: '42501', message: 'no' };
      await saveDay();
      expect(kept()).toEqual([['cola', '50']]);
    });

    const stopped = [[words.answerFirst, 'error']];
    it.each<[string, () => unknown]>([
      // Both Save buttons share one handler.
      ['Save', () => page.save?.()],
      ['Save draft', () => page.buttons[messages.closingStock.saveDraft]?.()],
      ['Bulk Update', () => page.menu[0].onSelect()],
      ['Write-off', () => page.openWriteOff?.()],
    ])('stop %s until they are answered, and nothing is saved or lost', async (_name, tap) => {
      await open();
      type('cola', '50');
      await reopen();
      type('water', '7');
      const before = { ...page.stored };
      await act(async () => { await tap(); });
      expect(page.toasts).toEqual(stopped);
      expect(said()).toEqual(expect.arrayContaining([words.answerFirst, offerFor(1)]));
      expect(page.rpcs).toEqual([]);
      expect(page.stored).toEqual(before);
      expect(typed('water')).toBe('7');
      expect([(page.bulk as { open: boolean }).open, (page.writeOff as { open: boolean }).open]).toEqual([false, false]);
    });

    it.each([[words.restore, '50'], [words.discard, '65']])('let the same button save after %s', async (answer, cola) => {
      await open();
      type('cola', '50');
      await reopen();
      type('water', '7');
      await saveDay();
      expect(page.saved).toEqual([]);
      said();
      press(answer);
      expect(said()).not.toContain(words.answerFirst);
      await saveDay();
      expect(page.saved.map((call) => call.p_counts.map((row) => [row.product_id, String((row as unknown as { closing_stock: number }).closing_stock)]))).toEqual([[['cola', cola], ['water', '7']]]);
      expect(page.stored).toEqual({});
    });

    it('let the draft be saved and the dialogs open once answered', async () => {
      await open();
      type('cola', '50');
      await reopen();
      said();
      press(words.restore);
      press(messages.closingStock.saveDraft);
      expect(page.toasts).toEqual([[messages.closingStock.draftSaved]]);
      expect(Object.keys(page.stored).map((key) => key.split(':')[0])).toEqual(['closing-stock-draft']);
      act(() => page.menu[0].onSelect());
      act(() => page.openWriteOff?.());
      expect([(page.bulk as { open: boolean }).open, (page.writeOff as { open: boolean }).open]).toEqual([true, true]);
    });

    it.each(['expired', 'correction'] as const)('are never written over by a dialog already open (%s), on a past day with nothing saved', async (kind) => {
      page.date = '2026-12-20';
      await open();
      type('water', '7');
      await reopen();
      const before = { ...page.stored };
      const input: StockWriteOffInput = { productId: 'cola', kind, quantity: 2, note: '', ...(kind === 'correction' ? { count: { counted: 67, expected: 65 } } : {}) };
      await act(async () => {
        expect(await (page.writeOff as { onSave: (input: StockWriteOffInput) => Promise<string | null> }).onSave(input)).toBe(words.answerFirst);
        expect(await (page.bulk as { onSave: (items: object[], summary: object) => Promise<string | null> }).onSave([{ productId: 'cola', quantity: 1 }], { totalQuantity: 1, totalPrice: 1 })).toBe(words.answerFirst);
      });
      expect(page.rpcs).toEqual([]);
      expect(page.stored).toEqual(before);
    });

    it('stay when a sheet with nothing typed is left, which asks nothing', async () => {
      await open();
      type('cola', '50');
      await reopen();
      const before = { ...page.stored };
      page.discards = false;
      await act(async () => { expect(await page.leave?.()).toBe(true); });
      await act(async () => { page.pickDate?.('2026-12-20'); });
      expect(page.loads).toBe(3);
      expect(page.stored).toEqual(before);
    });

    it('give way to a saved draft, and what is typed after it is kept and compared with it', async () => {
      page.day = { products: [item('cola', 'Coca-Cola'), item('water', 'Water')], counts: [], purchases: [], previousClosings: { cola: 65, water: 10 }, isCurrentDate: true, hasSavedCounts: false, draftEligible: true };
      await open();
      type('cola', '50');
      press(messages.closingStock.saveDraft);
      expect(kept()).toEqual([]);
      type('water', '7');
      expect(kept()).toEqual([['water', '7']]);
      // Back to what loaded is a change of the draft.
      type('cola', '65');
      expect(kept()).toEqual([['cola', '65'], ['water', '7']]);
      type('cola', '50');

      await reopen();
      expect([typed('cola'), typed('water')]).toEqual(['50', '10']);
      expect(said()).toContain(offerFor(1));
      press(words.restore);
      expect([typed('cola'), typed('water')]).toEqual(['50', '7']);
    });

    it('are kept with the counts a stale save left on the sheet', async () => {
      page.day = savedDay();
      await open();
      type('cola', '50');
      type('water', '7');
      page.day = savedDay(58);
      await saveDay();
      await act(async () => { page.buttons[messages.closingStock.reloadCounts]?.(); });
      expect([typed('cola'), typed('water')]).toEqual(['58', '7']);
      expect(offered()).toBe(false);
      expect(kept()).toEqual([['water', '7']]);
    });

    it('are not offered to a member who may not edit the day, nor another club’s', async () => {
      await open();
      type('cola', '50');
      const before = { ...page.stored };
      Object.assign(page, { role: 'viewer', featureAccess: ['closing_stock'] });
      await reopen();
      expect(offered()).toBe(false);
      Object.assign(page, { role: 'owner', featureAccess: null, clubId: 'club-2' });
      await reopen();
      expect(offered()).toBe(false);
      expect(page.stored).toEqual(before);
    });

    it('of more than a week ago are removed when the page opens', async () => {
      const old = 'closing-stock-unsaved:club-1:2026-11-01';
      page.stored[old] = JSON.stringify({ version: 1, clubId: 'club-1', date: '2026-11-01', edits: [{ productId: 'cola', typedAt: '2026-11-01T10:00:00.000Z', soldQuantity: '15', closingStock: '50', giveawayQuantity: '0', promotionId: null, savedFingerprint: null, previousStock: '65', addedToday: '0' }] });
      await open();
      expect(page.stored).toEqual({});
    });

    it('are simply not kept where the browser refuses storage, and the day saves', async () => {
      page.storageRefused = true;
      await open();
      type('cola', '50');
      await saveDay();
      expect(page.toasts).toEqual([[messages.closingStock.success]]);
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
