import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import type { StepperProps } from '@/components/PresentationFoundation/Stepper';
import en from '@/messages/en.json';
import ru from '@/messages/ru.json';
import type { Product, Promotion } from '@/types';

/**
 * Which cards and rows an edit draws again (CLS-R79), on the whole page with its real cards and table. Every product
 * has one count control, so a control drawn is a product drawn. A test acts through the controls drawn last, as a
 * finger does: a card left alone with a handler or a figure that is out of date fails here.
 */
const page = vi.hoisted(() => ({
  clubId: 'club-1',
  soldEntry: false,
  day: null as unknown,
  promotions: [] as unknown[],
  promotionsError: null as unknown,
  loads: 0,
  saved: [] as { p_club_id: string; p_counts: Record<string, unknown>[] }[],
  saveGate: null as Promise<void> | null,
  /** The counts the database holds when a save checks them. */
  savedValues: [] as unknown[],
  /** Each control by its label as it was drawn last, and the label of every one drawn since this was emptied. */
  controls: new Map<string, unknown>(),
  drawn: [] as string[],
  gifts: new Map<string, unknown>(),
  metrics: {} as Record<string, unknown>,
  buttons: {} as Record<string, (() => unknown) | undefined>,
  changeView: null as ((view: string) => void) | null,
  search: null as ((text: string) => void) | null,
  toasts: [] as string[],
}));

vi.mock('@/lib/supabase/clientErrors', () => ({ reportClientError: (_: string, error: unknown) => { throw error; } }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: page.clubId, selectedClub: { id: page.clubId, name: 'Arena', stock_entry_mode: page.soldEntry ? 'sold' : 'closing' }, role: 'owner', featureAccess: null, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/components/layout/LeaveGuard', () => ({ useLeaveGuard: () => undefined }));
vi.mock('@/components/layout/BottomNav', () => ({ useTypingInField: () => false }));
vi.mock('@/lib/activityNotices', () => ({ announceActivity: () => undefined }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ rpc: async (_: string, args: never) => { page.saved.push(args); await page.saveGate; return { error: null }; } }), invalidateReadCache: () => undefined }));
vi.mock('@/lib/supabase/promotions', () => ({ fetchPromotions: async () => ({ data: page.promotions, error: page.promotionsError }) }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageChargesOfDay: async () => null }));
vi.mock('@/lib/supabase/closingStockQueries', () => ({
  fetchSavedCountValues: async () => ({ data: page.savedValues, error: null }),
  loadClosingStockDay: async () => { page.loads += 1; return { data: page.day, error: null }; },
}));
vi.mock('./ClosingStockIngredients', () => ({ ClosingStockIngredients: () => null }));
vi.mock('./ProductDetailsModal', () => ({ ProductDetailsModal: () => null }));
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
    PageHeader: ({ action }: { action?: ReactNode }) => action ?? null,
    SearchInput: (props: { onChange: (text: string) => void }) => { page.search = props.onChange; return null; },
    SegmentedControl: (props: { options: { value: string }[]; onChange: (view: string) => void }) => { if (props.options[0].value === 'cards') page.changeView = props.onChange; return null; },
    Stepper: (props: StepperProps) => { page.drawn.push(props.label); page.controls.set(props.label, props); return null; },
    Input: (props: { 'aria-label': string }) => { page.gifts.set(props['aria-label'], props); return null; },
    Select: nothing, ProductImage: nothing, EmptyState: nothing, DatePicker: nothing, ActionMenu: nothing, MetricGridSkeleton: nothing, SkeletonStatus: nothing,
    InlineAlert: ({ action }: { action?: ReactNode }) => action ?? null,
    MetricCard: (props: { label: string; value: unknown }) => { page.metrics[props.label] = props.value; return null; },
    Button: (props: { onClick?: () => unknown; children?: ReactNode }) => { page.buttons[String(props.children)] = props.onClick; return null; },
    useToast: () => ({ showToast: (text: string) => { page.toasts.push(text); }, toastElement: null }),
    useConfirm: () => ({ confirm: async () => true, confirmDialog: null, confirming: false, cancelConfirm: nothing }),
  };
});

import ClosingStockPage from './ClosingStockPage';

/** Just enough of a document for React DOM to draw into and for its text to be read back. */
class FakeNode {
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  style = { setProperty() {} };
  attributes: Record<string, string> = {};
  childNodes: FakeNode[] = [];
  constructor(public tagName: string, public ownerDocument: unknown, public nodeValue = '', public nodeType = 1) {}
  get nodeName() { return this.tagName; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((child) => child.textContent).join(' '); }
  set textContent(text: string) { this.childNodes = text ? [new FakeNode('#text', this.ownerDocument, text, 3)] : []; }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  setAttribute(name: string, value: string) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  addEventListener() {}
  removeEventListener() {}
  appendChild(child: FakeNode) { return this.insertBefore(child, null); }
  insertBefore(child: FakeNode, before: FakeNode | null) {
    this.childNodes = this.childNodes.filter((other) => other !== child);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, child);
    return child;
  }
  removeChild(child: FakeNode) { this.childNodes = this.childNodes.filter((other) => other !== child); return child; }
  scrollIntoView() { scrolled.push(this.textContent); }
  getBoundingClientRect() { return { height: 0 }; }
  all(match: (node: FakeNode) => boolean): FakeNode[] { return [...(match(this) ? [this] : []), ...this.childNodes.flatMap((child) => child.all(match))]; }
}
const scrolled: string[] = [];
const fakeDocument = {
  nodeType: 9,
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
  createElement: (tag: string): FakeNode => new FakeNode(tag.toUpperCase(), fakeDocument),
  createElementNS: (_: string, tag: string): FakeNode => new FakeNode(tag, fakeDocument),
  createTextNode: (text: string): FakeNode => new FakeNode('#text', fakeDocument, text, 3),
};

function product(id: string, overrides: Partial<Product> = {}): Product {
  return {
    id, club_id: 'club-1', name: id, category: 'Drinks', sale_price: 1_000, cost_price: 400, current_stock: 50, tracks_inventory: true,
    low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
  };
}
const SNACKS = Array.from({ length: 20 }, (_, index) => `snack-${index + 1}`);
const DRINKS = Array.from({ length: 20 }, (_, index) => `drink-${index + 1}`);
const TRACKED = [...SNACKS, ...DRINKS];
const MADE = ['coffee', 'tea', 'juice'];
/** 40 counted products and three made to order: coffee and tea take sugar, juice takes oranges. */
function dayOf({ stock = 50, sugar = 1_000 } = {}) {
  return {
    products: [
      ...SNACKS.map((id) => product(id, { category: 'Snacks' })),
      ...DRINKS.map((id) => product(id)),
      ...MADE.map((id) => product(id, { category: 'Bar', tracks_inventory: false, sale_price: 10_000, cost_price: 800 })),
      product('sugar', { category: 'Bar', is_ingredient: true, unit: 'g', sale_price: 0, cost_price: 10 }),
      product('orange', { category: 'Bar', is_ingredient: true, unit: 'g', sale_price: 0, cost_price: 8 }),
    ],
    counts: [], purchases: [],
    previousClosings: { ...Object.fromEntries(TRACKED.map((id) => [id, stock])), sugar, orange: 1_000 },
    isCurrentDate: true, hasSavedCounts: false, draftEligible: false,
    recipes: {
      book: { coffee: [{ ingredientId: 'sugar', quantity: 80 }], tea: [{ ingredientId: 'sugar', quantity: 50 }], juice: [{ ingredientId: 'orange', quantity: 100 }] },
      unitCosts: { coffee: 800, tea: 500, juice: 800 }, refreshIds: [],
    },
  };
}
const promotion = (productId: string, name: string): Promotion => ({
  id: name, club_id: 'club-1', product_id: productId, name, free_quantity: 1, min_spend: 0, starts_on: '2020-01-01', ends_on: null, is_active: true, created_by: null, created_at: '', updated_at: '',
});

let root: ReturnType<typeof createRoot> | undefined;
let box: FakeNode;
async function draw(locale: 'en' | 'ru' = 'en') {
  await act(async () => root?.render(
    <AppLocaleContext.Provider value={{ locale, setLocale: () => undefined }}>
      <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ru}><ClosingStockPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  ));
}
async function open() {
  box = new FakeNode('DIV', fakeDocument);
  root = createRoot(box as unknown as Element);
  await draw();
  page.drawn = [];
}
const labelOf = (id: string) => `${MADE.includes(id) || page.soldEntry ? en.closingStock.soldQty : en.closingStock.closingStock} · ${id}`;
/** The product's count control as it is on screen. */
const control = (id: string) => {
  const props = page.controls.get(labelOf(id)) as StepperProps | undefined;
  if (!props) throw new Error(`No control for ${id}`);
  return props;
};
const type = (id: string, value: string) => act(() => control(id).onChange(value));
const step = (id: string, delta: 1 | -1) => act(() => control(id).onStep(delta));
/** The products drawn since last asked. */
const drawn = () => page.drawn.splice(0).map((label) => label.split(' · ')[1]).sort();
const view = (name: string) => act(() => page.changeView?.(name));
const shown = (tag: string, text: string) => {
  const found = box.all((node) => node.tagName === tag && new RegExp(`(^|\\s)${text}(\\s|$)`).test(node.textContent));
  if (found.length === 0) throw new Error(`No ${tag} with ${text}`);
  return found[0].textContent.replace(/\s+/g, ' ');
};
const save = () => act(async () => { await page.buttons[en.closingStock.submit]?.(); });
const savedCounts = (call = page.saved.at(-1)) => Object.fromEntries((call?.p_counts ?? []).map((row) => [row.product_id, [row.closing_stock, row.sold_quantity]]));

describe('ClosingStockPage: an edit draws its own product again and no other (CLS-R79)', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, localStorage: { length: 0, key: () => null, getItem: () => null, setItem() {}, removeItem() {} }, matchMedia: () => ({ matches: false }), addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval });
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0));
    Object.assign(page, { clubId: 'club-1', soldEntry: false, day: dayOf(), promotions: [], promotionsError: null, loads: 0, saved: [], saveGate: null, savedValues: [], controls: new Map(), drawn: [], gifts: new Map(), metrics: {}, buttons: {}, toasts: [] });
    scrolled.length = 0;
  });
  afterEach(() => {
    act(() => root?.unmount());
    root = undefined;
    vi.unstubAllGlobals();
  });

  describe.each([['cards', 'LI'], ['table', 'TR']])('in the %s', (shownView, tag) => {
    async function openView() {
      await open();
      if (shownView === 'table') view('table');
      expect(new Set(drawn()).size).toBe(shownView === 'table' ? 43 : 0);
    }

    it('draws one of 43 products for a key or a step, with its figures, its category\'s and the day\'s', async () => {
      await openView();
      type('snack-7', '45');
      expect(drawn()).toEqual(['snack-7']);
      step('snack-7', -1);
      expect(drawn()).toEqual(['snack-7']);
      expect(control('snack-7').value).toBe('44');
      // 6 sold at 1 000 with a cost of 400 each.
      expect(shown(tag, 'snack-7')).toMatch(/6 000.*3 600/);
      if (shownView === 'cards') {
        expect(shown('SECTION', 'snack-7')).toContain('Snacks 20 Sold Qty 6 Bar Income 6 000 Bar Profit 3 600');
        expect(shown('SECTION', 'drink-7')).toContain('Drinks 20 Sold Qty 0');
      }
      expect(box.textContent.replace(/\s+/g, ' ')).toMatch(/Total \(43 products\).*6 000.*3 600/);
      expect(page.metrics[en.closingStock.totalSold]).toBe(`6 ${en.closingStock.pcs}`);
    });

    it('draws the products whose ingredients an edit used too, and none with other ingredients', async () => {
      await openView();
      expect(shown(tag, 'tea')).toContain('20');
      type('coffee', '5');
      expect(drawn()).toEqual(['coffee', 'tea']);
      // 1 000 g less 5 coffees of 80 g: 600 g, for 7 more coffees or 12 more teas.
      const left = (count: number) => en.closingStock.ingredientsFor.replace('{count}', String(count));
      expect(shown(tag, 'coffee')).toContain(left(7));
      expect(shown(tag, 'tea')).toContain(left(12));
      expect(shown(tag, 'juice')).toContain(left(10));
    });

    it('locks every product while the day is saved, and opens them all again', async () => {
      await openView();
      type('drink-3', '49');
      drawn();
      let answer = () => {};
      page.saveGate = new Promise((resolve) => { answer = resolve; });
      let saving: unknown;
      await act(async () => { saving = page.buttons[en.closingStock.submit]?.(); });
      expect([...TRACKED, ...MADE].filter((id) => !control(id).disabled)).toEqual([]);
      await act(async () => { answer(); await saving; });
      expect([...TRACKED, ...MADE].filter((id) => control(id).disabled)).toEqual([]);
    });

    it('marks the product a refused save points at, and clears the mark with its next edit only', async () => {
      await openView();
      type('snack-2', '60');
      drawn();
      await save();
      expect(page.saved).toEqual([]);
      expect(control('snack-2').invalid).toBe(true);
      expect(drawn()).toEqual(['snack-2']);
      if (shownView === 'cards') expect(scrolled).toEqual([expect.stringContaining('snack-2')]);
      type('snack-3', '49');
      expect(drawn()).toEqual(['snack-3']);
      expect(control('snack-2').invalid).toBe(true);
      type('snack-2', '50');
      expect(drawn()).toEqual(['snack-2']);
      expect(control('snack-2').invalid).toBe(false);
    });

    it('takes another language to every product without reading the day again or losing a count', async () => {
      await openView();
      type('snack-1', '48');
      drawn();
      await draw('ru');
      expect(new Set(drawn()).size).toBe(43);
      const inRussian = (id: string) => page.controls.get(`${ru.closingStock.closingStock} · ${id}`) as StepperProps;
      expect(inRussian('snack-1').value).toBe('48');
      expect(shown(tag, 'snack-9')).toContain(ru.closingStock.costLabel);
      act(() => inRussian('snack-9').onStep(-1));
      expect(drawn()).toEqual(['snack-9']);
      expect(inRussian('snack-9').value).toBe('49');
      expect(page.loads).toBe(1);
    });

    it('takes promotions read with the next load to their products, and labels a giveaway with one', async () => {
      await openView();
      expect(page.gifts.size).toBe(0);
      page.promotions = [promotion('drink-4', 'Free drink')];
      type('snack-1', '49');
      await save();
      expect(shown(tag, 'drink-4')).toContain('Free drink');
      const gift = () => page.gifts.get(`${en.closingStock.giveaway} · drink-4`) as { value: string; onChange: (event: unknown) => void };
      act(() => gift().onChange({ target: { value: '2' } }));
      expect(gift().value).toBe('2');
      type('drink-4', '48');
      await save();
      expect(page.saved.at(-1)?.p_counts.find((row) => row.product_id === 'drink-4')).toMatchObject({ giveaway_quantity: 2, promotion_id: 'Free drink' });
      // Unreadable promotions open the field for every product (CLS-R53).
      page.promotions = [];
      page.promotionsError = { message: 'down' };
      type('snack-1', '49');
      await save();
      expect(page.gifts.size).toBe(43);
    });
  });

  it('draws the cards a search brings back with the counts typed meanwhile', async () => {
    await open();
    type('snack-1', '41');
    act(() => page.search?.('drink'));
    type('drink-1', '42');
    act(() => page.search?.(''));
    expect([control('snack-1').value, control('drink-1').value]).toEqual(['41', '42']);
  });

  it('keeps every one of many quick edits, also those made before anything is drawn again', async () => {
    await open();
    // As a hand over several cards: each control is used as it is on screen by then.
    for (const [index, id] of SNACKS.entries()) { type(id, String(30 + index)); step(id, 1); step(id, 1); step(id, -1); }
    // And all at once, every handler as it was drawn before the first of them.
    const before = new Map([...DRINKS, 'coffee'].map((id) => [id, control(id)]));
    act(() => {
      for (let press = 0; press < 5; press += 1) for (const id of DRINKS) before.get(id)?.onStep(-1);
      for (const id of DRINKS) before.get(id)?.onStep(1);
      for (let press = 0; press < 3; press += 1) before.get('coffee')?.onStep(1);
      before.get('coffee')?.onStep(-1);
      before.get('drink-20')?.onChange('7');
      before.get('drink-20')?.onStep(1);
    });
    await save();
    expect(savedCounts()).toEqual({
      ...Object.fromEntries(SNACKS.map((id, index) => [id, [31 + index, 19 - index]])),
      ...Object.fromEntries(DRINKS.map((id) => [id, [46, 4]])),
      'drink-20': [8, 42],
      coffee: [0, 2], tea: [0, 0], juice: [0, 0], sugar: [840, 0], orange: [1_000, 0],
    });
  });

  it('keeps a step from going below zero however fast it is pressed', async () => {
    await open();
    type('snack-1', '2');
    const { onStep } = control('snack-1');
    act(() => { for (let press = 0; press < 5; press += 1) onStep(-1); onStep(1); });
    expect(control('snack-1').value).toBe('1');
  });

  it('works an edit right after a save out from the day as it was read again, with its new tech cards', async () => {
    await open();
    type('snack-1', '40');
    type('coffee', '2');
    // Read again after the save: other stock, and a coffee that takes more sugar and costs more.
    const next = dayOf({ stock: 30, sugar: 500 });
    page.day = { ...next, recipes: { ...next.recipes, book: { ...next.recipes.book, coffee: [{ ingredientId: 'sugar', quantity: 100 }] }, unitCosts: { ...next.recipes.unitCosts, coffee: 1_000 } } };
    await save();
    expect(page.loads).toBe(2);
    expect([control('snack-1').value, control('snack-2').value, control('coffee').value]).toEqual(['30', '30', '0']);
    step('snack-2', -1);
    step('coffee', 1);
    step('coffee', 1);
    await save();
    expect(savedCounts()).toMatchObject({ 'snack-1': [30, 0], 'snack-2': [29, 1], coffee: [0, 2], sugar: [300, 0] });
  });

  it('works an edit right after Reload counts out from the counts saved elsewhere, and from the edits put back', async () => {
    await open();
    type('snack-5', '49');
    type('snack-6', '48');
    const elsewhere = { product_id: 'snack-5', previous_stock: 50, added_today: 0, adjustment_quantity: 0, giveaway_quantity: 0, closing_stock: 33, sold_quantity: 17, sale_price: 1_000, cost_price: 400 };
    page.savedValues = [elsewhere];
    await save();
    expect(page.saved).toEqual([]);
    page.day = { ...dayOf(), counts: [elsewhere], hasSavedCounts: true };
    await act(async () => { page.buttons[en.closingStock.reloadCounts]?.(); });
    expect([control('snack-5').value, control('snack-6').value]).toEqual(['33', '48']);
    step('snack-5', -1);
    step('snack-6', -1);
    step('snack-7', -1);
    await save();
    expect(savedCounts()).toMatchObject({ 'snack-5': [32, 18], 'snack-6': [47, 3], 'snack-7': [49, 1], 'snack-8': [50, 0] });
  });

  it('works an edit right after a club switch out from that club\'s day, and saves it there', async () => {
    await open();
    type('snack-1', '40');
    page.clubId = 'club-2';
    page.day = dayOf({ stock: 20 });
    await draw();
    drawn();
    step('snack-1', -1);
    type('drink-1', '12');
    expect(drawn()).toEqual(['drink-1', 'snack-1']);
    await save();
    expect(page.saved).toHaveLength(1);
    expect(page.saved[0].p_club_id).toBe('club-2');
    expect(savedCounts()).toMatchObject({ 'snack-1': [19, 1], 'snack-2': [20, 0], 'drink-1': [12, 8] });
  });

  it('draws one product for an edit in a club that enters what was sold', async () => {
    page.soldEntry = true;
    await open();
    type('drink-9', '3');
    step('drink-9', 1);
    expect(new Set(drawn())).toEqual(new Set(['drink-9']));
    await save();
    expect(savedCounts()).toMatchObject({ 'drink-9': [46, 4], 'drink-8': [50, 0] });
  });
});
