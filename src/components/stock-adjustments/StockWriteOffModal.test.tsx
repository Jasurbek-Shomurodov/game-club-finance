import { act, useEffect, useState, type ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountFake, stubFakeDom } from '@/components/__tests__/fakeDom';
import messages from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { Product } from '@/types';

/** The write-off dialog read by the props it gives its parts: what was counted goes in, never a difference (WO-R45). */
interface StepperView { label: string; value: string; max: number | null; disabled: boolean; onChange: (value: string) => void; onStep: (delta: 1 | -1) => void }
interface ModeView { value: string; disabled: boolean; options: { value: string; label: string }[]; onChange: (value: string) => void }
interface SaveView { children: string; disabled: boolean }
const seen = vi.hoisted(() => ({
  note: null as unknown, choose: null as unknown, stepper: null as unknown, mode: null as unknown, save: null as unknown, footer: null as unknown,
  error: undefined as unknown, alerts: [] as unknown[], remove: [] as unknown[],
  asked: [] as Record<string, string>[], answer: true,
  dayBefore: null as unknown, options: [] as string[], dayReads: [] as unknown[][],
}));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const nothing = () => null;
  return {
    ...await original<typeof import('@/components/PresentationFoundation')>(),
    // Everything a render shows is collected anew each time the dialog draws.
    Modal: ({ footer, children }: { footer: ReactNode; children: ReactNode }) => { seen.alerts = []; seen.error = undefined; seen.remove = []; return <>{footer}{children}</>; },
    Field: ({ error, children }: { error?: ReactNode; children: ReactNode }) => { if (error) seen.error = error; return children; },
    Select: (props: { onChange: unknown; children: unknown }) => {
      seen.choose = props.onChange;
      seen.options = (props.children as [unknown, { props: { children: unknown[] } }[]])[1].map((option) => option.props.children.join(''));
      return null;
    },
    Stepper: (props: unknown) => { seen.stepper = props; return null; },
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
  // Today's sales of it are entered, unless a test says otherwise (WO-R47).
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
function Dialog({ owner, date }: { owner: boolean; date: string }) {
  const [rows, setRows] = useState(ROWS);
  useEffect(() => { reloadRows = setRows; }, []);
  return (
      <StockWriteOffModal open clubId="club-1" date={date} today="2027-01-01" rows={rows} saving={false} canChangeRecorded={owner} showCost={owner} onClose={onClose} onSave={onSave} />
  );
}
async function open({ owner = true, date = '2027-01-01' } = {}) {
  unmount = await mountFake(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><Dialog owner={owner} date={date} /></NextIntlClientProvider>,
  );
}
const stepper = () => seen.stepper as StepperView;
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
  Object.assign(seen, { choose: null, stepper: null, mode: null, save: null, error: undefined, alerts: [], remove: [], asked: [], answer: true, dayBefore: null, options: [], dayReads: [] });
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
    expect(onSave.mock.calls).toEqual([[{ productId: 'lays', ...meaning, note: '', count: { counted: Number(counted), expected: 9 } }]]);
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
    expect(onSave.mock.calls).toEqual([[expect.objectContaining({ productId: id, ...stored, count: { counted: Number(counted), expected: shown } })]]);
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
    expect(onSave.mock.calls).toEqual([[{ productId: 'short', kind: 'shortage', quantity: 2, note: 'two torn packs', count: { counted: 7, expected: 7 } }]]);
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

describe('StockWriteOffModal: today\'s sales not entered', () => {
  const warning = 'Sales made today but not entered yet will look like missing units. Save today\'s sales first.';

  it('says so for a product with no sales saved today, and again in the question of a shortage only', async () => {
    await open();
    await choose('unsold');
    expect(text()).toBe(warning);
    await type('11');
    await submit();
    await type('6');
    await submit();
    expect(seen.asked.map(({ description }) => description)).toEqual([
      'unsold: in the app 9 pcs, you counted 11 pcs.',
      `unsold: in the app 9 pcs, you counted 6 pcs. ${warning}`,
    ]);
    await switchTo('expired');
    expect(text()).toBe('');
  });

  it('is quiet once the product has sales saved today, used by tech cards for an ingredient, and on a past day', async () => {
    await open();
    for (const id of ['lays', 'sugar']) {
      await choose(id);
      expect(text()).not.toContain(warning);
    }
    unmount?.();
    await open({ date: '2026-12-31' });
    await choose('unsold');
    await type('6');
    await submit();
    expect(text()).not.toContain(warning);
    expect(seen.asked.at(-1)?.description).not.toContain(warning);
  });

  it('shares one alert with the day before', async () => {
    seen.dayBefore = { date: '2026-12-31', counted: 1, hasEarlier: true };
    await open();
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
