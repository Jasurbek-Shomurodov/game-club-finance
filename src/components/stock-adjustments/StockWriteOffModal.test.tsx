import { act, useEffect, useState, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import messages from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { Product } from '@/types';

/** The write-off dialog read by the props it gives its parts: what was counted goes in, never a difference (WO-R45). */
interface StepperView { label: string; value: string; min?: number; max: number | null; invalid?: boolean; disabled: boolean; onChange: (value: string) => void; onStep: (delta: 1 | -1) => void }
interface ModeView { value: string; disabled: boolean; options: { value: string; label: string }[]; onChange: (value: string) => void }
interface SaveView { children: string; disabled: boolean }
const seen = vi.hoisted(() => ({
  note: null as unknown, choose: null as unknown, stepper: null as unknown, sales: null as unknown, mode: null as unknown, save: null as unknown, footer: null as unknown,
  hints: [] as unknown[], error: undefined as unknown, alerts: [] as unknown[], remove: [] as unknown[],
  asked: [] as Record<string, string>[], answer: true,
  dayBefore: null as unknown, options: [] as string[], dayReads: [] as unknown[][],
}));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    // Everything a render shows is collected anew each time the dialog draws.
    Modal: ({ footer, children }: { footer: ReactNode; children: ReactNode }) => { seen.alerts = []; seen.error = undefined; seen.remove = []; seen.sales = null; seen.hints = []; return <>{footer}{children}</>; },
    Field: ({ error, hint, children }: { error?: ReactNode; hint?: ReactNode; children: ReactNode }) => { if (error) seen.error = error; else if (hint) seen.hints.push(hint); return children; },
    Select: (props: { onChange: unknown; children: unknown }) => {
      seen.choose = props.onChange;
      seen.options = (props.children as [unknown, { props: { children: unknown[] } }[]])[1].map((option) => option.props.children.join(''));
      return null;
    },
    // The day's sales have a stepper of their own under the count (WO-R48).
    Stepper: (props: { label: string }) => { if (props.label.startsWith('Sold today')) seen.sales = props; else seen.stepper = props; return null; },
    SegmentedControl: (props: unknown) => { seen.mode = props; return null; },
    Button: (props: { type?: string }) => { if (props.type === 'submit') seen.save = props; return null; },
    InlineAlert: (props: { children: unknown }) => { seen.alerts.push(props.children); return null; },
    IconButton: (props: unknown) => { seen.remove.push(props); return null; },
    useConfirm: () => ({ confirm: async (question: Record<string, string>) => { seen.asked.push(question); return seen.answer; }, confirmDialog: null }),
    Textarea: (props: unknown) => { seen.note = props; return null; },
    ProductImage: nothing, Badge: nothing, Money: nothing,
  };
});
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/repositories/inventory', async (original) => ({
  ...await original<typeof import('@/lib/repositories/inventory')>(),
  fetchDayBeforeCounts: async (_db: unknown, ...args: unknown[]) => { seen.dayReads.push(args); return seen.dayBefore; },
}));

import { StockWriteOffModal } from './StockWriteOffModal';

const row = (id: string, closing: number, adjustment = 0, reason = '', more: Partial<Product> = {}): ClosingStockRowData => ({
  product: { id, club_id: 'c', name: id, category: null, sale_price: 0, cost_price: 10, current_stock: closing, tracks_inventory: true, low_stock_threshold: null, is_active: true, created_at: '', updated_at: '', ...more },
  previousStock: '9', addedToday: '0', adjustmentQuantity: String(adjustment), adjustmentReason: reason, closingStock: String(closing),
  // One is saved as sold today, unless a test says otherwise.
  soldQuantity: '1',
});
const ROWS = [
  row('lays', 9), row('short', 7, -2, 'shortage: seen'), row('extra', 11, 2, 'correction'), row('stale', 6, -3, 'expired: sour'), row('odd', 8, -1, 'broken'),
  // +2 found in the morning, then 10 sold: below 0 without the record.
  row('soldout', 1, 2, 'correction'),
  { ...row('sugar', 800, -200, 'shortage', { is_ingredient: true, unit: 'g' }), soldQuantity: '0', recipeUsed: 80 },
  { ...row('unsold', 9), soldQuantity: '0' },
];

const onSave = vi.fn(async (input: unknown): Promise<string | null> => (input ? null : 'never'));
const onClose = vi.fn();
let unmount: (() => void) | undefined;
/** Puts other rows behind the open dialog, as a page's reload does. */
let reloadRows: (rows: ClosingStockRowData[]) => void = () => undefined;
function Dialog({ owner, date, countsSales }: { owner: boolean; date: string; countsSales: boolean }) {
  const [rows, setRows] = useState(ROWS);
  useEffect(() => { reloadRows = setRows; }, []);
  return (
      <StockWriteOffModal open clubId="club-1" date={date} today="2027-01-01" rows={rows} saving={false} canChangeRecorded={owner} showCost={owner} countsSales={countsSales} onClose={onClose} onSave={onSave} />
  );
}
async function open({ owner = true, date = '2027-01-01', countsSales = true } = {}) {
  unmount = await mountFake(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><Dialog owner={owner} date={date} countsSales={countsSales} /></NextIntlClientProvider>,
  );
}
const stepper = () => seen.stepper as StepperView;
/** The day's sold number; null where it is not asked for. */
const sales = () => seen.sales as StepperView | null;
const sell = (value: string) => act(async () => sales()!.onChange(value));
const mode = () => seen.mode as ModeView;
const save = () => seen.save as SaveView;
const choose = (id: string) => act(async () => (seen.choose as (event: unknown) => void)({ target: { value: id } }));
const type = (value: string) => act(async () => stepper().onChange(value));
const write = (value: string) => act(async () => (seen.note as { onChange: (event: unknown) => void }).onChange({ target: { value } }));
const switchTo = (next: string) => act(async () => mode().onChange(next));
/** The form is a plain element: its handler is reached through React's own props on the fake node. */
let submitForm: ((event: unknown) => Promise<void>) | null = null;
const submit = () => act(async () => { await submitForm!({ preventDefault() {} }); });
const text = () => seen.alerts.filter(Boolean).join('\n');

beforeEach(() => {
  stubFakeDom();
  submitForm = null;
  const create = document.createElement.bind(document);
  (document as unknown as { createElement: unknown }).createElement = (tag: string) => {
    const node = create(tag) as unknown as Record<string, unknown>;
    if (tag !== 'form') return node;
    return new Proxy(node, {
      set(target, key, value) {
        if (String(key).startsWith('__reactProps')) submitForm = (value as { onSubmit: typeof submitForm }).onSubmit;
        target[key as string] = value;
        return true;
      },
    });
  };
  Object.assign(seen, { choose: null, stepper: null, sales: null, hints: [], mode: null, save: null, error: undefined, alerts: [], remove: [], asked: [], answer: true, dayBefore: null, options: [], dayReads: [] });
  onSave.mockClear();
  onSave.mockResolvedValue(null);
  onClose.mockClear();
});
afterEach(() => { unmount?.(); unmount = undefined; vi.unstubAllGlobals(); });

describe('StockWriteOffModal: a count', () => {
  it('asks what is there, offers no direction to pick, and starts empty', async () => {
    await open();
    expect(mode().options).toEqual([{ value: 'count', label: 'Counted stock' }, { value: 'expired', label: 'Expired or spoiled' }]);
    await choose('lays');
    expect(mode().value).toBe('count');
    expect(stepper()).toMatchObject({ label: 'How many are there now (pcs)', value: '', max: null });
    expect(text()).toBe('');
    expect(save()).toMatchObject({ children: 'Record the count', disabled: true });
    // The list says what the app shows, the number a count is compared with.
    expect(seen.options).toContain('extra · 11 pcs in the app');
    await switchTo('expired');
    expect(seen.options).toContain('extra · 9 pcs available');
  });

  it.each([
    ['11', 'In the app 9, counted 11: 2 extra', 'Record 2 extra', 'Record 2 pcs extra?', { kind: 'correction', quantity: 2 }],
    ['7', 'In the app 9, counted 7: 2 missing', 'Record 2 missing', 'Record 2 pcs missing?', { kind: 'shortage', quantity: 2 }],
    ['0', 'In the app 9, counted 0: 9 missing', 'Record 9 missing', 'Record 9 pcs missing?', { kind: 'shortage', quantity: 9 }],
  ])('says what %s counted means, asks with both numbers, and sends the count itself', async (counted, line, button, title, meaning) => {
    await open({ owner: false });
    await choose('lays');
    await type(counted);
    expect(text()).toBe(line);
    expect(save()).toMatchObject({ children: button, disabled: false });
    await submit();
    expect(seen.asked).toEqual([expect.objectContaining({ title, description: `lays: in the app 9 pcs, you counted ${counted} pcs.`, confirmLabel: button })]);
    expect(onSave.mock.calls).toEqual([[{ productId: 'lays', ...meaning, note: '', count: { counted: Number(counted), expected: 9, sold: { total: 1, shown: 1 } } }]]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('saves nothing when the question is declined, and stays open when the save is refused', async () => {
    await open();
    await choose('lays');
    await type('11');
    seen.answer = false;
    await submit();
    expect(onSave).not.toHaveBeenCalled();
    seen.answer = true;
    onSave.mockResolvedValue('Check the count');
    await submit();
    expect(text()).toContain('Check the count');
    expect(stepper().value).toBe('11');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('has nothing to record when the count matches', async () => {
    await open();
    await choose('lays');
    await type('9');
    expect(text()).toBe('In the app 9, counted 9: it matches, nothing to record');
    expect(save()).toMatchObject({ children: 'Nothing to record', disabled: true });
    await submit();
    expect(seen.asked).toEqual([]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('never fills the count with what is recorded, and says the stock shown includes it', async () => {
    await open();
    await choose('short');
    expect(stepper().value).toBe('');
    expect(text()).toBe('Recorded on this day: 2 pcs missing. The stock in the app already counts it.');
    await type('7');
    expect(text()).toContain('In the app 7, counted 7: it matches, nothing to record');
    expect(save()).toMatchObject({ children: 'Nothing to record', disabled: true });
    await choose('extra');
    expect(stepper().value).toBe('');
    expect(text()).toBe('Recorded on this day: 2 pcs extra. The stock in the app already counts it.');
    await switchTo('expired');
    expect(text()).toBe('Recorded on this day: 2 pcs extra. Saving expired units replaces it.');
  });

  it.each([
    ['extra', '10', '1 missing', 'Recorded for the day in total: 1 pcs extra.', { kind: 'correction', quantity: 1 }, 11],
    ['extra', '9', '2 missing', 'What was recorded for the day will be removed.', { kind: 'correction', quantity: 0 }, 11],
    ['extra', '8', '3 missing', 'Recorded for the day in total: 1 pcs missing.', { kind: 'shortage', quantity: 1 }, 11],
    ['short', '11', '4 extra', 'Recorded for the day in total: 2 pcs extra.', { kind: 'correction', quantity: 2 }, 7],
    ['soldout', '0', '1 missing', 'Recorded for the day in total: 1 pcs extra.', { kind: 'correction', quantity: 1 }, 1],
    ['soldout', '2', '1 extra', 'Recorded for the day in total: 3 pcs extra.', { kind: 'correction', quantity: 3 }, 1],
  ])('with a record on %s, %s counted is %s, and the question tells the day\'s total', async (id, counted, found, total, stored, shown) => {
    await open();
    await choose(id);
    await type(counted);
    expect(text()).toContain(`In the app ${shown}, counted ${counted}: ${found}`);
    expect(save()).toMatchObject({ children: `Record ${found}`, disabled: false });
    await submit();
    expect(seen.asked[0].description).toBe(`${id}: in the app ${shown} pcs, you counted ${counted} pcs. ${total}`);
    expect(onSave.mock.calls).toEqual([[expect.objectContaining({ productId: id, ...stored, count: { counted: Number(counted), expected: shown, sold: { total: 1, shown: 1 } } })]]);
  });

  it.each([
    ['sugar', 'g', '200', ['900', '1000', '5000'], '700'],
    ['short', 'pcs', '2', ['8', '9', '11'], '6'],
    ['soldout', 'pcs', '2', ['0'], '2'],
  ])('lets a member who is not the owner only add to %s', async (id, unit, recorded, refused, more) => {
    await open({ owner: false });
    await choose(id);
    expect(stepper().label).toBe(`How many are there now (${unit})`);
    expect(mode().disabled).toBe(true);
    for (const counted of refused) {
      await type(counted);
      expect(seen.error).toBe(`${recorded} ${unit} already recorded for this product on this day. You can only add to that record; the owner can reduce, replace or remove it.`);
      expect(save().disabled).toBe(true);
    }
    await type(more);
    expect(seen.error).toBeUndefined();
    expect(save().disabled).toBe(false);
  });

  it('goes to where a record saved elsewhere is changed once the rows reload, so nobody is stuck', async () => {
    await open({ owner: false });
    await choose('lays');
    await type('7');
    onSave.mockResolvedValue('Already has a write-off');
    await submit();
    await act(async () => reloadRows([row('lays', 8, -1, 'expired: sour')]));
    expect(mode()).toMatchObject({ value: 'expired', disabled: true });
    expect(stepper()).toMatchObject({ value: '1', disabled: false });
    expect(text()).toContain('Already has a write-off');
    // The other way round: expired was being entered when a shortage was saved elsewhere.
    await act(async () => reloadRows([row('lays', 7, -2, 'shortage')]));
    expect(mode()).toMatchObject({ value: 'count', disabled: true });
    expect(stepper()).toMatchObject({ value: '', disabled: false });
  });

  it('saves a changed note of what is recorded when the count matches, without a question, for an admin too', async () => {
    await open({ owner: false });
    await choose('short');
    await type('7');
    // The note starts as recorded ("seen"): nothing to save until it differs.
    expect(save()).toMatchObject({ children: 'Nothing to record', disabled: true });
    await write(' seen ');
    expect(save().disabled).toBe(true);
    await write('two torn packs');
    expect(save()).toMatchObject({ children: 'Save the note', disabled: false });
    await submit();
    expect(seen.asked).toEqual([]);
    expect(onSave.mock.calls).toEqual([[{ productId: 'short', kind: 'shortage', quantity: 2, note: 'two torn packs', count: { counted: 7, expected: 7, sold: { total: 1, shown: 1 } } }]]);
  });

  it('has no note to save where nothing is recorded, nor before a count is entered', async () => {
    await open();
    await choose('lays');
    await type('9');
    await write('all there');
    expect(save()).toMatchObject({ children: 'Nothing to record', disabled: true });
    await choose('short');
    await write('torn');
    expect(save()).toMatchObject({ children: 'Record the count', disabled: true });
  });

  it('refuses a count on a row with another write-off', async () => {
    await open();
    await choose('odd');
    expect(seen.error).toContain('already has an expired or another write-off');
    await choose('stale');
    await switchTo('count');
    expect(stepper()).toMatchObject({ value: '', disabled: true });
    expect(seen.error).toContain('The owner can remove that write-off first.');
    expect(save().disabled).toBe(true);
  });
});

describe('StockWriteOffModal: expired or spoiled', () => {
  it('takes the number thrown away, capped at the stock left, without a question', async () => {
    await open();
    await choose('lays');
    await type('9');
    await switchTo('expired');
    // A count is not a number of thrown away units.
    expect(stepper()).toMatchObject({ label: 'Quantity (pcs)', value: '', max: 9 });
    await type('10');
    expect(seen.error).toBe('lays: only 9 pcs in stock to write off.');
    expect(save().disabled).toBe(true);
    await type('3');
    expect(save()).toMatchObject({ children: 'Write off', disabled: false });
    await submit();
    expect(seen.asked).toEqual([]);
    expect(onSave.mock.calls).toEqual([[{ productId: 'lays', kind: 'expired', quantity: 3, note: '' }]]);
  });

  it('starts from what is already recorded and removes a record from the list as before', async () => {
    await open();
    await choose('stale');
    expect(mode().value).toBe('expired');
    expect(stepper().value).toBe('3');
    expect(save().children).toBe('Update write-off');
    const remove = seen.remove as { label: string; onClick: () => void }[];
    await act(async () => remove.find(({ label }) => label.endsWith(': short'))!.onClick());
    expect(onSave.mock.calls).toEqual([[{ productId: 'short', kind: 'shortage', quantity: 0, note: '' }]]);
  });
});

describe('StockWriteOffModal: what was sold up to the count (WO-R48)', () => {
  it('asks for it on the open day and works nothing out before both numbers are entered, 0 included', async () => {
    await open();
    expect(sales()).toBeNull();
    await choose('unsold');
    expect(sales()).toMatchObject({ label: 'Sold today so far (pcs)', value: '', min: 0, disabled: false });
    expect(seen.hints).toContain('Everything sold today up to this count, 0 if nothing. Free units are not included.');
    // The field takes the place of the warning.
    expect(text()).toBe('');
    await type('7');
    expect(text()).toBe('');
    expect(save()).toMatchObject({ children: 'Record the count', disabled: true });
    await submit();
    expect(onSave).not.toHaveBeenCalled();
    await sell('0');
    expect(text()).toBe('In the app 9, counted 7: 2 missing');
    await submit();
    expect(onSave.mock.calls).toEqual([[{ productId: 'unsold', kind: 'shortage', quantity: 2, note: '', count: { counted: 7, expected: 9, sold: { total: 0, shown: 0 } } }]]);
  });

  it.each([
    ['7', '2 sold, 7 should be left, counted 7: it matches', 'Record 2 sold', 'Record 2 pcs sold?', { kind: 'correction', quantity: 0 }],
    ['6', '2 sold, 7 should be left, counted 6: 1 missing', 'Record 2 sold, 1 missing', 'Record 2 pcs sold, 1 pcs missing?', { kind: 'shortage', quantity: 1 }],
    ['8', '2 sold, 7 should be left, counted 8: 1 extra', 'Record 2 sold, 1 extra', 'Record 2 pcs sold, 1 pcs extra?', { kind: 'correction', quantity: 1 }],
  ])('with 9 in the app and 2 sold, %s counted says and asks about both, for an admin too', async (counted, line, button, title, meaning) => {
    await open({ owner: false });
    await choose('unsold');
    await type(counted);
    await sell('2');
    expect(text()).toBe(line);
    expect(save()).toMatchObject({ children: button, disabled: false });
    await submit();
    expect(seen.asked).toEqual([expect.objectContaining({
      title, confirmLabel: button, description: `unsold: in the app 9 pcs, 2 pcs sold and not entered yet, you counted ${counted} pcs.`,
    })]);
    expect(onSave.mock.calls).toEqual([[{ productId: 'unsold', ...meaning, note: '', count: { counted: Number(counted), expected: 9, sold: { total: 2, shown: 0 } } }]]);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('saves nothing when the question about the sales is declined', async () => {
    await open();
    await choose('unsold');
    await type('7');
    await sell('2');
    seen.answer = false;
    await submit();
    expect(seen.asked).toHaveLength(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('starts from the saved number, adds to it, and never goes below it', async () => {
    await open();
    await choose('lays');
    expect(sales()).toMatchObject({ value: '1', min: 1 });
    expect(seen.hints).toContain('Saved already: 1 pcs. Enter the whole day\'s number up to this count. Free units are not included.');
    await type('6');
    await act(async () => sales()!.onStep(1));
    await act(async () => sales()!.onStep(1));
    expect(sales()!.value).toBe('3');
    expect(text()).toBe('2 more sold, 7 should be left, counted 6: 1 missing');
    await submit();
    expect(seen.asked[0].description).toBe('lays: in the app 9 pcs, 2 pcs sold and not entered yet, you counted 6 pcs. Sold today in total: 3 pcs.');
    expect(onSave.mock.calls).toEqual([[expect.objectContaining({ kind: 'shortage', quantity: 1, count: { counted: 6, expected: 9, sold: { total: 3, shown: 1 } } })]]);
    await sell('0');
    expect(sales()!.invalid).toBe(true);
    expect(seen.error).toBe('1 pcs are already saved as sold today. If that is too many, correct it on Closing Stock first.');
    expect(save().disabled).toBe(true);
    await sell('');
    expect(save().disabled).toBe(true);
  });

  it('says what to check when more was sold than the app had, and still saves it', async () => {
    await open();
    await choose('unsold');
    await type('2');
    await sell('12');
    expect(text()).toBe('12 sold, but the app had only 9; counted 2: 5 extra. If a delivery is not entered yet, enter it first, or these units will be added twice.');
    expect(save()).toMatchObject({ children: 'Record 12 sold, 5 extra', disabled: false });
    await submit();
    expect(seen.asked[0].description).toBe('unsold: in the app 9 pcs, 12 pcs sold and not entered yet, you counted 2 pcs. If a delivery is not entered yet, enter it first, or these units will be added twice.');
    expect(onSave.mock.calls).toEqual([[expect.objectContaining({ kind: 'correction', quantity: 5, count: { counted: 2, expected: 9, sold: { total: 12, shown: 0 } } })]]);
  });

  it('joins what is recorded: sales that explain the count leave it, and an admin may save them', async () => {
    await open({ owner: false });
    await choose('short');
    await type('5');
    await sell('3');
    expect(text()).toContain('2 more sold, 5 should be left, counted 5: it matches');
    await submit();
    expect(seen.asked[0].description).not.toContain('Recorded for the day');
    expect(onSave.mock.calls).toEqual([[{ productId: 'short', kind: 'shortage', quantity: 2, note: 'seen', count: { counted: 5, expected: 7, sold: { total: 3, shown: 1 } } }]]);
    // 1 extra would take from the 2 missing: the owner's to do.
    await type('6');
    expect(seen.error).toContain('You can only add to that record');
    expect(save().disabled).toBe(true);
    await type('4');
    await submit();
    expect(seen.asked[1].description).toContain('Recorded for the day in total: 3 pcs missing.');
  });

  it('says that a note has no place with sales alone', async () => {
    await open();
    await choose('unsold');
    await type('7');
    await sell('2');
    const dropped = 'Nothing is missing or extra, so the note will not be saved.';
    expect(seen.hints).not.toContain(dropped);
    await write('two for the staff');
    expect(seen.hints).toContain(dropped);
    await type('6');
    expect(seen.hints).not.toContain(dropped);
  });

  it('shows the new saved number after a reload unless another was typed, and forgets it with the product', async () => {
    await open();
    await choose('lays');
    await type('6');
    await act(async () => reloadRows([{ ...row('lays', 7), soldQuantity: '3' }, { ...row('unsold', 9), soldQuantity: '0' }]));
    expect(sales()).toMatchObject({ value: '3', min: 3 });
    expect(text()).toBe('In the app 7, counted 6: 1 missing');
    await sell('4');
    await act(async () => reloadRows([{ ...row('lays', 6), soldQuantity: '4' }, { ...row('unsold', 9), soldQuantity: '0' }]));
    // What was typed is the whole day's number, so what was saved meanwhile is in it.
    expect(text()).toBe('In the app 6, counted 6: it matches, nothing to record');
    await choose('unsold');
    expect(sales()!.value).toBe('');
  });

  it('asks nothing about sales for expired units or a row that takes no count', async () => {
    await open();
    await choose('odd');
    expect(sales()).toBeNull();
    await choose('unsold');
    await sell('2');
    await switchTo('expired');
    expect(sales()).toBeNull();
    await switchTo('count');
    expect(sales()!.value).toBe('');
  });
});

describe('StockWriteOffModal: today\'s sales not entered, where a count cannot take them (an ingredient, a database before 274)', () => {
  const warning = 'Sales made today but not entered yet will look like missing units. Save today\'s sales first.';

  it('says so for a product with no sales saved today, and again in the question of a shortage only', async () => {
    await open({ countsSales: false });
    await choose('unsold');
    expect(sales()).toBeNull();
    expect(text()).toBe(warning);
    await type('11');
    await submit();
    await type('6');
    await submit();
    expect(seen.asked.map(({ description }) => description)).toEqual([
      'unsold: in the app 9 pcs, you counted 11 pcs.',
      `unsold: in the app 9 pcs, you counted 6 pcs. ${warning}`,
    ]);
    expect(onSave.mock.calls.map(([input]) => (input as { count: unknown }).count)).toEqual([{ counted: 11, expected: 9 }, { counted: 6, expected: 9 }]);
    await switchTo('expired');
    expect(text()).toBe('');
  });

  it('says so for an ingredient no tech card used today, whose sales are never asked for', async () => {
    await open();
    await act(async () => reloadRows([{ ...row('milk', 800, 0, '', { is_ingredient: true, unit: 'ml' }), soldQuantity: '0', recipeUsed: 0 }]));
    await choose('milk');
    expect(sales()).toBeNull();
    expect(text()).toBe(warning);
    await type('700');
    await submit();
    expect(onSave.mock.calls).toEqual([[expect.objectContaining({ count: { counted: 700, expected: 800 } })]]);
  });

  it('is quiet once the product has sales saved today, used by tech cards for an ingredient, and on a past day', async () => {
    await open({ countsSales: false });
    for (const id of ['lays', 'sugar']) {
      await choose(id);
      expect(text()).not.toContain(warning);
    }
    unmount?.();
    await open({ date: '2026-12-31' });
    await choose('unsold');
    expect(sales()).toBeNull();
    await type('6');
    await submit();
    expect(text()).not.toContain(warning);
    expect(seen.asked.at(-1)?.description).not.toContain(warning);
  });

  it('shares one alert with the day before', async () => {
    seen.dayBefore = { date: '2026-12-31', counted: 1, hasEarlier: true };
    await open({ countsSales: false });
    await choose('unsold');
    expect(seen.alerts.filter(Boolean)).toEqual([expect.stringMatching(/^Sales of 31.* off this count too\. Sales made today .* first\.$/)]);
  });
});

describe('StockWriteOffModal: the day before', () => {
  const warning = 'are not saved yet';

  it('warns on the open day while the day before has no saved count, and does not block', async () => {
    // Of six products only one was touched, by a write-off.
    seen.dayBefore = { date: '2026-12-31', counted: 1, hasEarlier: true };
    await open();
    expect(seen.dayReads).toEqual([['club-1', '2027-01-01']]);
    expect(text()).toMatch(/^Sales of 31.* are not saved yet\. If they are saved later, they will be taken off this count too\.$/);
    await choose('lays');
    await type('7');
    expect(save().disabled).toBe(false);
    await switchTo('expired');
    expect(text()).not.toContain(warning);
  });

  it.each([['the day before is saved', 6, true], ['the club has no earlier count', 0, false]])('says nothing when %s', async (_case, counted, hasEarlier) => {
    seen.dayBefore = { date: '2026-12-31', counted, hasEarlier };
    await open();
    expect(text()).toBe('');
  });

  it('asks nothing about a past day', async () => {
    seen.dayBefore = { date: '2026-12-30', counted: 0, hasEarlier: true };
    await open({ date: '2026-12-31' });
    expect(seen.dayReads).toEqual([]);
    expect(text()).toBe('');
  });
});
