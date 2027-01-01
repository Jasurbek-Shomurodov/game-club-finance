import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import { savedCountFingerprints, withClosingStock, withGiveaway, withSoldQuantity, type ClosingStockRowData } from './closingStock';
import {
  clearKeptCounts,
  keptCountsKey,
  keptEditsNotOnSheet,
  keptEditsOf,
  keptEditsToOffer,
  oldestTypedAt,
  readKeptCounts,
  removeOldKeptCounts,
  restoreKeptEdits,
  writeKeptCounts,
  type ClosingStockKeptEdit,
} from './closingStockKept';

const day = { clubId: 'club-1', date: '2027-01-01' };

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

const refuse = () => { throw new Error('blocked'); };
const brokenStorage = { length: 1, key: refuse, getItem: refuse, setItem: refuse, removeItem: refuse };

function row(id: string, product: Partial<Product> = {}, counts: Partial<ClosingStockRowData> = {}): ClosingStockRowData {
  return {
    product: {
      id, club_id: 'club-1', name: id, category: null, sale_price: 10, cost_price: 5, current_stock: 0, tracks_inventory: true,
      low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...product,
    } as Product,
    previousStock: '10', addedToday: '2', adjustmentQuantity: '0', adjustmentReason: '', giveawayQuantity: '0', promotionId: null,
    closingStock: '12', soldQuantity: '0', ...counts,
  };
}

const edit = (productId: string, typed: Partial<ClosingStockKeptEdit> = {}): ClosingStockKeptEdit => ({
  productId, typedAt: '2027-01-01T10:00:00.000Z', soldQuantity: '0', closingStock: '12', giveawayQuantity: '0', promotionId: null, savedFingerprint: null, previousStock: '10', addedToday: '2', ...typed,
});

const closingEntry = { soldEntry: false, promotionIds: null };
const soldEntry = { soldEntry: true, promotionIds: null };
const nothingSaved = new Map<string, string>();

describe('the record of typed counts', () => {
  it('is kept per club and date, apart from the draft, and removed when nothing is left to keep', () => {
    const storage = memoryStorage();
    writeKeptCounts(storage, day, [edit('cola', { closingStock: '7' })]);
    expect([...storage.values.keys()]).toEqual(['closing-stock-unsaved:club-1:2027-01-01']);
    expect(readKeptCounts(storage, day)).toEqual({ version: 1, ...day, edits: [edit('cola', { closingStock: '7' })] });
    expect(readKeptCounts(storage, { ...day, clubId: 'club-2' })).toBeNull();
    expect(readKeptCounts(storage, { ...day, date: '2026-12-31' })).toBeNull();

    writeKeptCounts(storage, day, []);
    expect(storage.values.size).toBe(0);
    writeKeptCounts(storage, day, [edit('cola')]);
    clearKeptCounts(storage, day);
    expect(storage.values.size).toBe(0);
  });

  it('is ignored when it is not one of ours, and drops only the edits it cannot read', () => {
    const kept = { version: 1, ...day, edits: [edit('cola')] };
    const read = (value: unknown) => readKeptCounts(memoryStorage({ [keptCountsKey(day)]: typeof value === 'string' ? value : JSON.stringify(value) }), day);
    for (const bad of ['{', 'null', { ...kept, version: 2 }, { ...kept, clubId: 'club-2' }, { ...kept, date: '2026-12-31' }, { ...kept, edits: null }]) {
      expect(read(bad)).toBeNull();
    }
    const broken = [null, 'cola', { ...edit('a'), closingStock: 5 }, { ...edit('b'), soldQuantity: '1e3' }, { ...edit('c'), promotionId: 3 }, { ...edit('d'), savedFingerprint: undefined }, { ...edit('e'), previousStock: 10 }, { ...edit('f'), addedToday: null }, { ...edit('g'), typedAt: 'soon' }];
    expect(read({ ...kept, edits: [...broken, edit('cola', { closingStock: '' })] })?.edits).toEqual([edit('cola', { closingStock: '' })]);
  });

  it('never throws where storage is refused or full', () => {
    for (const storage of [brokenStorage, null, undefined]) {
      expect(readKeptCounts(storage, day)).toBeNull();
      expect(() => writeKeptCounts(storage, day, [edit('cola')])).not.toThrow();
      expect(() => writeKeptCounts(storage, day, [])).not.toThrow();
      expect(() => removeOldKeptCounts(storage, 'club-1')).not.toThrow();
    }
  });

  it('is removed after a week, of this club only', () => {
    const now = new Date('2027-01-10T12:00:00.000Z');
    const storage = memoryStorage({ 'closing-stock-draft:club-1:2026-12-01': 'a draft', 'closing-stock-unsaved:club-1:2026-12-30': 'unreadable' });
    const keep = (clubId: string, date: string, ...typedAt: string[]) => writeKeptCounts(storage, { clubId, date }, typedAt.map((time, index) => edit(`p${index}`, { typedAt: time })));
    keep('club-1', '2027-01-02', '2027-01-03T11:59:59.000Z');
    // The week runs from when the counts were typed, not from the day they are of.
    keep('club-1', '2026-11-01', '2027-01-03T12:00:00.000Z');
    keep('club-2', '2027-01-02', '2027-01-02T12:00:00.000Z');
    // Typing one product does not make the others any newer.
    keep('club-1', '2026-12-01', '2027-01-02T12:00:00.000Z', '2027-01-09T12:00:00.000Z');
    removeOldKeptCounts(storage, 'club-1', now);
    expect([...storage.values.keys()].sort()).toEqual([
      'closing-stock-draft:club-1:2026-12-01',
      'closing-stock-unsaved:club-1:2026-11-01',
      'closing-stock-unsaved:club-1:2026-12-01',
      'closing-stock-unsaved:club-2:2027-01-02',
    ]);
    expect(readKeptCounts(storage, { clubId: 'club-1', date: '2026-12-01' })?.edits.map((kept) => kept.productId)).toEqual(['p1']);
  });
});

describe('keptEditsOf', () => {
  it('holds only the products edited since the day loaded, with the saved count each was typed on', () => {
    const loaded = [row('cola'), row('water'), row('coffee', { tracks_inventory: false })];
    const saved = savedCountFingerprints([{ product_id: 'cola', closing_stock: 12, sold_quantity: 0 }]);
    const typed = [withGiveaway(withClosingStock(loaded[0], '7'), '1'), loaded[1], withSoldQuantity(loaded[2], '3')];
    const typedAt = new Map([['cola', '2027-01-01T10:00:00.000Z'], ['coffee', '2027-01-01T10:00:00.000Z']]);
    expect(keptEditsOf(typed, loaded, saved, typedAt)).toEqual([
      edit('cola', { closingStock: '7', soldQuantity: '4', giveawayQuantity: '1', savedFingerprint: saved.get('cola') }),
      edit('coffee', { closingStock: '0', soldQuantity: '3', previousStock: '0', addedToday: '0' }),
    ]);
    // Typed back to what loaded: nothing to keep.
    expect(keptEditsOf([withClosingStock(withClosingStock(loaded[0], '7'), '12')], loaded, saved)).toEqual([]);
  });

  it('never holds an ingredient or a product that cannot be saved', () => {
    const loaded = [row('sugar', { is_ingredient: true }), row('old', { is_active: false }), row('gone', { is_deleted: true })];
    expect(keptEditsOf(loaded.map((item) => ({ ...item, closingStock: '1' })), loaded, nothingSaved)).toEqual([]);
  });
});

describe('oldestTypedAt', () => {
  it('is when the first of the counts was typed', () => {
    expect(oldestTypedAt([edit('a', { typedAt: '2027-01-01T20:00:00.000Z' }), edit('b', { typedAt: '2027-01-01T14:00:00.000Z' })])).toBe('2027-01-01T14:00:00.000Z');
    expect(oldestTypedAt([])).toBeUndefined();
  });
});

describe('keptEditsToOffer', () => {
  it('offers only what would change a row on the sheet', () => {
    const rows = [row('cola'), row('water', {}, { closingStock: '9', soldQuantity: '3' })];
    const edits = [edit('cola', { closingStock: '7' }), edit('water', { closingStock: '9', soldQuantity: '3' }), edit('gone', { closingStock: '1' })];
    expect(keptEditsToOffer(edits, rows, closingEntry).map((kept) => kept.productId)).toEqual(['cola']);
  });
});

describe('keptEditsNotOnSheet', () => {
  it('drops only what the sheet already holds', () => {
    const rows = [row('cola'), row('water', {}, { closingStock: '9', soldQuantity: '3' })];
    const edits = [edit('cola', { closingStock: '7' }), edit('water', { closingStock: '9', soldQuantity: '3', savedFingerprint: 'older' }), edit('gone', { closingStock: '1' })];
    expect(keptEditsNotOnSheet(edits, rows, closingEntry).map((kept) => kept.productId)).toEqual(['cola', 'gone']);
  });
});

describe('restoreKeptEdits', () => {
  it('puts a count back on its own product', () => {
    const rows = [row('cola'), row('water')];
    const restored = restoreKeptEdits(rows, [edit('cola', { closingStock: '7', soldQuantity: '5' })], nothingSaved, closingEntry);
    expect(restored.rows[0]).toMatchObject({ closingStock: '7', soldQuantity: '5' });
    expect(restored.rows[1]).toBe(rows[1]);
    expect(restored).toMatchObject({ restoredIds: ['cola'], skippedIds: [] });
  });

  describe('with stock moved since the count, where the club counts closing stock', () => {
    // Opening 65, and what the page shows with nothing typed.
    const before = row('cola', {}, { previousStock: '65', addedToday: '0', closingStock: '65' });
    const delivered = { ...before, addedToday: '24', closingStock: '89' };
    const corrected = { ...before, previousStock: '60', closingStock: '60' };
    const counted = withClosingStock(before, '50');
    const givenOnly = withGiveaway(before, '2');

    it.each([
      ['a count, then a delivery', counted, delivered],
      ['a count, then a corrected earlier closing', counted, corrected],
      ['a giveaway alone, then a delivery', givenOnly, delivered],
      ['a giveaway alone, then a corrected earlier closing', givenOnly, corrected],
    ])('skips and names %s, so that nothing is read as sold', (_name, typed, now) => {
      const edits = keptEditsOf([typed], [before], nothingSaved);
      expect(keptEditsToOffer(edits, [now], closingEntry)).toHaveLength(1);
      expect(restoreKeptEdits([now], edits, nothingSaved, closingEntry)).toEqual({ rows: [now], restoredIds: [], skippedIds: ['cola'] });
      // With nothing moved the same edit goes back as it was typed.
      expect(restoreKeptEdits([before], edits, nothingSaved, closingEntry).rows).toEqual([typed]);
    });

    it('still puts back entered sales, against the stock there is now', () => {
      const edits = keptEditsOf([withSoldQuantity(before, '15')], [before], nothingSaved);
      for (const [now, left] of [[delivered, '74'], [corrected, '45']] as const) {
        const restored = restoreKeptEdits([now], edits, nothingSaved, soldEntry);
        expect(restored.rows[0]).toMatchObject({ soldQuantity: '15', closingStock: left, previousStock: now.previousStock, addedToday: now.addedToday });
        expect(restored.skippedIds).toEqual([]);
      }
    });

    it('does not trust a record that does not say what it was typed on', () => {
      const [kept] = keptEditsOf([counted], [before], nothingSaved);
      for (const missing of ['previousStock', 'addedToday'] as const) {
        const storage = memoryStorage();
        writeKeptCounts(storage, day, [{ ...kept, [missing]: undefined }]);
        const edits = readKeptCounts(storage, day)?.edits ?? [];
        expect(edits).toHaveLength(1);
        expect(restoreKeptEdits([before], edits, nothingSaved, closingEntry)).toMatchObject({ rows: [before], skippedIds: ['cola'] });
        expect(restoreKeptEdits([before], edits, nothingSaved, soldEntry)).toMatchObject({ restoredIds: ['cola'] });
      }
    });
  });

  it('puts sales back where the club enters them, and always for made to order', () => {
    const rows = [row('cola', {}, { addedToday: '7', closingStock: '17' }), row('coffee', { tracks_inventory: false }, { previousStock: '0', addedToday: '0', closingStock: '0' })];
    const edits = [edit('cola', { closingStock: '6', soldQuantity: '5', giveawayQuantity: '1' }), edit('coffee', { closingStock: '0', soldQuantity: '3' })];
    const sold = restoreKeptEdits(rows, edits, nothingSaved, soldEntry).rows;
    expect(sold[0]).toMatchObject({ soldQuantity: '5', giveawayQuantity: '1', closingStock: '11' });
    expect(sold[1]).toMatchObject({ soldQuantity: '3', closingStock: '0' });
    expect(restoreKeptEdits(rows, edits, nothingSaved, closingEntry).rows[1]).toMatchObject({ soldQuantity: '3', closingStock: '0' });
  });

  it('keeps a cleared field cleared, so that it is asked for and not read as zero', () => {
    expect(restoreKeptEdits([row('cola')], [edit('cola', { closingStock: '' })], nothingSaved, closingEntry).rows[0].closingStock).toBe('');
  });

  it('puts a giveaway back with its promotion, unless that was deleted', () => {
    const edits = [edit('cola', { closingStock: '10', giveawayQuantity: '2', promotionId: 'promo' })];
    const label = (promotionIds: ReadonlySet<string> | null) => restoreKeptEdits([row('cola')], edits, nothingSaved, { soldEntry: false, promotionIds }).rows[0];
    expect(label(new Set(['promo']))).toMatchObject({ giveawayQuantity: '2', promotionId: 'promo', soldQuantity: '0' });
    expect(label(null).promotionId).toBe('promo');
    expect(label(new Set(['other']))).toMatchObject({ giveawayQuantity: '2', promotionId: null });
  });

  it('skips and names a product whose saved count changed, appeared or went, or that cannot be counted', () => {
    const before = savedCountFingerprints(['same', 'changed', 'went'].map((id) => ({ product_id: id, closing_stock: 12, sold_quantity: 0 })));
    const now = savedCountFingerprints([
      { product_id: 'same', closing_stock: 12, sold_quantity: 0 },
      { product_id: 'changed', closing_stock: 11, sold_quantity: 0, adjustment_quantity: -1, adjustment_reason: 'shortage' },
      { product_id: 'appeared', closing_stock: 12, sold_quantity: 0 },
    ]);
    const rows = [row('same'), row('changed'), row('went'), row('appeared'), row('old', { is_active: false }), row('sugar', { is_ingredient: true })];
    const edits = [...rows.map(({ product: { id } }) => edit(id, { closingStock: '7', savedFingerprint: before.get(id) ?? null })), edit('gone', { closingStock: '7' })];
    const restored = restoreKeptEdits(rows, edits, now, closingEntry);
    expect(restored.restoredIds).toEqual(['same']);
    expect(restored.skippedIds).toEqual(['changed', 'went', 'appeared', 'old', 'sugar']);
    expect(restored.rows.slice(1)).toEqual(rows.slice(1));
  });
});
