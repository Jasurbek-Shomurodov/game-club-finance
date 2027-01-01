import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types';
import { summarizeStockRow } from './calculations/stock';
import { buildClosingStockUpserts, closingStockRowTotalsInput, validateClosingStockRows, type ClosingStockRowData } from './closingStock';
import {
  applyStockWriteOff,
  countTakesNoSales,
  writeOffChargeCredit,
  rowStockAdjustment,
  shouldNotifyStockAdjustment,
  formatWriteOffReason,
  hasSavedSales,
  isWriteOffAddition,
  maxWriteOffQuantity,
  parseSavedStockAdjustmentState,
  parseWriteOffReason,
  savedStockAdjustmentState,
  saveStockAdjustment,
  stockAdjustmentStateChanged,
  stockCountOutcome,
  StockWriteOffError,
  stockWriteOffRpcArgs,
  summarizeStockAdjustments,
  summarizeStockWriteOffs,
  unsavedDayBefore,
  writeOffEntryKey,
  writeOffKindVariant,
  writeOffUnitCost,
} from './stockWriteOffs';

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 'coke',
    club_id: 'club-1',
    name: 'Coke',
    category: 'bar',
    sale_price: 10_000,
    cost_price: 6_000,
    current_stock: 0,
    tracks_inventory: true,
    low_stock_threshold: null,
    sort_order: null,
    is_active: true,
    is_deleted: false,
    created_at: '2026-11-01T00:00:00.000Z',
    updated_at: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

function row(overrides: Partial<ClosingStockRowData> = {}): ClosingStockRowData {
  return {
    product: product(),
    previousStock: '10',
    addedToday: '2',
    closingStock: '9',
    soldQuantity: '3',
    adjustmentQuantity: '0',
    adjustmentReason: '',
    giveawayQuantity: '0',
    promotionId: null,
    ...overrides,
  };
}

describe('write-off reasons', () => {
  it('round-trips the kind and an optional note', () => {
    expect(formatWriteOffReason('expired', '  sour milk ')).toBe('expired: sour milk');
    expect(formatWriteOffReason('shortage')).toBe('shortage');
    expect(parseWriteOffReason('expired: sour milk')).toEqual({ kind: 'expired', note: 'sour milk' });
    expect(parseWriteOffReason('shortage')).toEqual({ kind: 'shortage', note: '' });
  });

  it('reads an older free-text adjustment reason as "other"', () => {
    expect(parseWriteOffReason('broken bottle')).toEqual({ kind: 'other', note: 'broken bottle' });
  });
});

describe('applyStockWriteOff', () => {
  it('removes units from closing stock, keeps sales and charges the cost to bar profit', () => {
    const before = row();
    const after = applyStockWriteOff(before, { kind: 'shortage', quantity: 2, note: 'missing' });

    expect(after).toMatchObject({
      adjustmentQuantity: '-2',
      adjustmentReason: 'shortage: missing',
      closingStock: '7',
      soldQuantity: '3',
    });
    const was = summarizeStockRow(closingStockRowTotalsInput(before));
    const now = summarizeStockRow(closingStockRowTotalsInput(after));
    expect(now).toMatchObject({
      soldQuantity: was.soldQuantity,
      barIncome: was.barIncome,
      writeOffQuantity: 2,
      writeOffCost: 12_000,
      barCost: was.barCost + 12_000,
      barProfit: was.barProfit - 12_000,
    });
    expect(validateClosingStockRows([after])).toBeNull();
  });

  it('replaces an earlier write-off by the difference and clears it at zero', () => {
    const first = applyStockWriteOff(row(), { kind: 'expired', quantity: 2 });
    const changed = applyStockWriteOff(first, { kind: 'expired', quantity: 5 });
    expect(changed).toMatchObject({ adjustmentQuantity: '-5', closingStock: '4' });

    const cleared = applyStockWriteOff(changed, { kind: 'expired', quantity: 0 });
    expect(cleared).toMatchObject({ adjustmentQuantity: '0', adjustmentReason: '', closingStock: '9' });
  });

  it('sends the write-off as an adjustment with its reason', () => {
    const written = applyStockWriteOff(row(), { kind: 'expired', quantity: 1 });
    const { upserts } = buildClosingStockUpserts({ date: '2026-11-13', rows: [written], createdBy: null });
    expect(upserts[0]).toMatchObject({
      adjustment_quantity: -1, adjustment_reason: 'expired', closing_stock: 8, sold_quantity: 3,
      bar_income: 30_000, bar_cost: 24_000, bar_profit: 6_000,
    });
  });

  it('refuses more than the remaining stock', () => {
    const written = applyStockWriteOff(row(), { kind: 'shortage', quantity: 4 });
    expect(maxWriteOffQuantity(written)).toBe(9);
    expect(() => applyStockWriteOff(written, { kind: 'shortage', quantity: 10 }))
      .toThrow(expect.objectContaining({ code: 'exceeds_stock', availableQuantity: 9 }));
  });

  it('refuses made-to-order products and rows with a positive adjustment', () => {
    expect(() => applyStockWriteOff(row({ product: product({ tracks_inventory: false }) }), { kind: 'shortage', quantity: 1 }))
      .toThrow(StockWriteOffError);
    expect(() => applyStockWriteOff(row({ adjustmentQuantity: '3', adjustmentReason: 'found' }), { kind: 'shortage', quantity: 1 }))
      .toThrow(expect.objectContaining({ code: 'positive_adjustment' }));
  });
});

describe('summarizeStockWriteOffs', () => {
  it('totals negative adjustments at their saved cost by kind', () => {
    const summary = summarizeStockWriteOffs([
      { date: '2026-11-12', product_id: 'coke', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 6_000, sale_price: '9000', products: { name: 'Coke' } },
      { date: '2026-11-13', product_id: 'milk', adjustment_quantity: '-3', adjustment_reason: 'expired: sour', cost_price: '4000.5', products: { name: 'Milk' } },
      { date: '2026-11-11', product_id: 'chips', adjustment_quantity: -1, adjustment_reason: 'broken', cost_price: 2_000, products: { name: 'Chips' } },
      { date: '2026-11-11', product_id: 'tea', adjustment_quantity: 4, adjustment_reason: 'found', cost_price: 3_000, products: { name: 'Tea' } },
      { date: '2026-11-11', product_id: 'water', adjustment_quantity: 0, adjustment_reason: null, cost_price: 1_000, products: null },
    ]);

    expect(summary.entries.map((entry) => entry.productName)).toEqual(['Milk', 'Coke', 'Chips']);
    expect(summary.entries[0]).toMatchObject({ kind: 'expired', note: 'sour', quantity: 3, cost: 12_001.5 });
    expect(summary.byKind.shortage).toEqual({ quantity: 2, cost: 12_000 });
    expect(summary.byKind.expired).toEqual({ quantity: 3, cost: 12_001.5 });
    expect(summary.byKind.other).toEqual({ quantity: 1, cost: 2_000 });
    expect(summary.total).toEqual({ quantity: 6, cost: 26_001.5 });
  });
});

describe('writeOffChargeCredit', () => {
  it('sums what charges to staff took off bar cost over the rows, absent (before 228) as zero', () => {
    const row = { date: '2026-12-08', product_id: 'cola', adjustment_quantity: -10, adjustment_reason: 'shortage', cost_price: 6_000 };
    expect(writeOffChargeCredit([
      { ...row, charge_credit: '40000.10' },
      { ...row, product_id: 'milk', charge_credit: 20_000.2 },
      { ...row, product_id: 'tea' },
      { ...row, product_id: 'gum', charge_credit: null },
    ])).toBe(60_000.3);
    expect(writeOffChargeCredit([])).toBe(0);
  });
});

describe('summarizeStockAdjustments', () => {
  const rows = [
    { date: '2026-11-12', product_id: 'coke', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 6_000, sale_price: '9000', products: { name: 'Coke' } },
    { date: '2026-11-13', product_id: 'coke', adjustment_quantity: 5, adjustment_reason: 'correction: recount', cost_price: 6_000, products: { name: 'Coke' } },
    { date: '2026-11-13', product_id: 'milk', adjustment_quantity: '-3', adjustment_reason: 'expired: sour', cost_price: '4000', products: { name: 'Milk' } },
    { date: '2026-11-11', product_id: 'chips', adjustment_quantity: -1, adjustment_reason: 'broken', cost_price: 2_000, products: { name: 'Chips' } },
    { date: '2026-11-11', product_id: 'tea', adjustment_quantity: 4, adjustment_reason: 'found', cost_price: 3_000, products: { name: 'Tea' } },
    { date: '2026-11-11', product_id: 'water', adjustment_quantity: 0, adjustment_reason: null, cost_price: 1_000, products: null },
  ];

  it('keeps write-offs and corrections apart and totals each at saved cost', () => {
    const summary = summarizeStockAdjustments(rows);

    expect(summary.entries).toHaveLength(5);
    expect(summary.losses).toEqual({ quantity: 6, cost: 26_000 });
    expect(summary.additions).toEqual({ quantity: 9, cost: 42_000 });
    expect(summary.byGroup.shortage).toEqual({ quantity: 2, cost: 12_000 });
    expect(summary.byGroup.expired).toEqual({ quantity: 3, cost: 12_000 });
    expect(summary.byGroup.other).toEqual({ quantity: 1, cost: 2_000 });
    // An older free-text positive adjustment is shown with the corrections but keeps its own kind.
    expect(summary.byGroup.correction).toEqual({ quantity: 9, cost: 42_000 });
    expect(summary.entries.find((entry) => entry.productId === 'tea')).toMatchObject({ sign: 1, kind: 'other', group: 'correction', note: 'found' });
    expect(summary.entries.find((entry) => entry.productId === 'coke' && entry.sign === 1)).toMatchObject({ kind: 'correction', note: 'recount' });
    // The saved prices per unit, for a shortage charged to staff (215); no sale price read reads 0.
    expect(summary.entries.find((entry) => entry.productId === 'coke' && entry.sign === -1)).toMatchObject({ unitCost: 6_000, unitSalePrice: 9_000 });
    expect(summary.entries.find((entry) => entry.productId === 'milk')).toMatchObject({ unitCost: 4_000, unitSalePrice: 0 });
  });

  it('lists days oldest first and products by the money they moved', () => {
    const summary = summarizeStockAdjustments(rows);

    expect(summary.byDay).toEqual([
      { date: '2026-11-11', lossQuantity: 1, lossCost: 2_000, addedQuantity: 4, addedCost: 12_000 },
      { date: '2026-11-12', lossQuantity: 2, lossCost: 12_000, addedQuantity: 0, addedCost: 0 },
      { date: '2026-11-13', lossQuantity: 3, lossCost: 12_000, addedQuantity: 5, addedCost: 30_000 },
    ]);
    expect(summary.byProduct.map((product) => product.productId)).toEqual(['coke', 'tea', 'milk', 'chips']);
    expect(summary.byProduct[0]).toEqual({
      productId: 'coke', productName: 'Coke', productNames: { name_uz: null, name_ru: null, name_en: null }, lossQuantity: 2, lossCost: 12_000, addedQuantity: 5, addedCost: 30_000, days: 2,
    });
  });

  it('is empty for a period with no adjustments', () => {
    const summary = summarizeStockAdjustments([]);
    expect(summary.entries).toEqual([]);
    expect(summary.byDay).toEqual([]);
    expect(summary.losses).toEqual({ quantity: 0, cost: 0 });
  });
});

describe('write-offs with incomplete data', () => {
  it('formats a reason with no note as the bare kind', () => {
    expect(formatWriteOffReason('shortage')).toBe('shortage');
    expect(formatWriteOffReason('expired', '   ')).toBe('expired');
  });

  it('reads a negative adjustment with no reason as an unexplained "other" removal', () => {
    expect(parseWriteOffReason(null)).toEqual({ kind: 'other', note: '' });
    expect(parseWriteOffReason(undefined)).toEqual({ kind: 'other', note: '' });
  });

  it('can write off the whole count on a row without an adjustment', () => {
    expect(maxWriteOffQuantity(row({ adjustmentQuantity: undefined, closingStock: '9' }))).toBe(9);
  });

  it('values a write-off with no usable saved cost at zero and still counts its units', () => {
    const summary = summarizeStockWriteOffs([
      { date: '2026-11-12', product_id: 'gum', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: null, products: { name: 'Gum' } },
      { date: '2026-11-12', product_id: 'ice', adjustment_quantity: -3, adjustment_reason: 'expired', cost_price: 'n/a', products: { name: 'Ice' } },
      { date: '2026-11-12', product_id: 'coke', adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 6_000, products: { name: 'Coke' } },
    ]);

    expect(summary.total).toEqual({ quantity: 6, cost: 6_000 });
    expect(summary.byKind.shortage).toEqual({ quantity: 3, cost: 6_000 });
    expect(summary.byKind.expired).toEqual({ quantity: 3, cost: 0 });
    expect(summary.byKind.other).toEqual({ quantity: 0, cost: 0 });
  });

  it('lists a product whose row is not readable with a blank name and sorts a day by product name', () => {
    const summary = summarizeStockWriteOffs([
      { date: '2026-11-12', product_id: 'milk', adjustment_quantity: -1, adjustment_reason: 'expired', cost_price: 4_000, products: { name: 'Milk' } },
      { date: '2026-11-12', product_id: 'gone', adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 1_000 },
      { date: '2026-11-12', product_id: 'unnamed', adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 1_000, products: { name: null } },
      { date: '2026-11-12', product_id: 'coke', adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 6_000, products: { name: 'Coke' } },
      { date: '2026-11-13', product_id: 'water', adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 1_000, products: { name: 'Water' } },
    ]);

    // Newest day first; within a day by name, unnamed products first.
    expect(summary.entries.map((entry) => [entry.date, entry.productName])).toEqual([
      ['2026-11-13', 'Water'],
      ['2026-11-12', ''],
      ['2026-11-12', ''],
      ['2026-11-12', 'Coke'],
      ['2026-11-12', 'Milk'],
    ]);
    expect(summary.total).toEqual({ quantity: 5, cost: 13_000 });
  });
});

describe('write-off details', () => {
  it('keys an entry by its day and product', () => {
    expect(writeOffEntryKey({ date: '2026-11-05', productId: 'vafli' })).toBe('2026-11-05:vafli');
  });

  it('gives each reason its badge tone', () => {
    expect(writeOffKindVariant('shortage')).toBe('danger');
    expect(writeOffKindVariant('expired')).toBe('warning');
    expect(writeOffKindVariant('other')).toBe('neutral');
  });

  it('values one unit at the saved cost, keeping fractions', () => {
    expect(writeOffUnitCost({ cost: 130_000, quantity: 26 })).toBe(5_000);
    expect(writeOffUnitCost({ cost: 10, quantity: 3 })).toBeCloseTo(3.333, 3);
    expect(writeOffUnitCost({ cost: 0, quantity: 0 })).toBeNull();
  });
});

describe('isWriteOffAddition', () => {
  it('allows recording a write-off or adding to one of the same reason', () => {
    expect(isWriteOffAddition(null, { kind: 'shortage', quantity: 2 })).toBe(true);
    const current = { kind: 'expired' as const, quantity: 2, note: 'sour' };
    expect(isWriteOffAddition(current, { kind: 'expired', quantity: 2 })).toBe(true);
    expect(isWriteOffAddition(current, { kind: 'expired', quantity: 5 })).toBe(true);
  });

  it('treats reducing, removing, switching or replacing another adjustment as owner-only', () => {
    const current = { kind: 'expired' as const, quantity: 2, note: '' };
    expect(isWriteOffAddition(current, { kind: 'expired', quantity: 1 })).toBe(false);
    expect(isWriteOffAddition(current, { kind: 'expired', quantity: 0 })).toBe(false);
    expect(isWriteOffAddition(current, { kind: 'shortage', quantity: 3 })).toBe(false);
    expect(isWriteOffAddition({ kind: 'other', quantity: 1, note: 'broken' }, { kind: 'shortage', quantity: 2 })).toBe(false);
    expect(isWriteOffAddition(null, { kind: 'shortage', quantity: 0 })).toBe(false);
  });
});

describe('stock corrections', () => {
  it('adds the extra units to closing stock without changing sales or bar profit', () => {
    const before = row();
    const after = applyStockWriteOff(before, { kind: 'correction', quantity: 3, note: 'found a box' });
    expect(after).toMatchObject({
      adjustmentQuantity: '3',
      adjustmentReason: 'correction: found a box',
      closingStock: '12',
      soldQuantity: '3',
    });
    expect(summarizeStockRow(closingStockRowTotalsInput(after)).barProfit)
      .toBe(summarizeStockRow(closingStockRowTotalsInput(before)).barProfit);
    expect(rowStockAdjustment(after)).toEqual({ kind: 'correction', quantity: 3, note: 'found a box', sign: 1 });
  });

  it('switches between a correction and a write-off from the unadjusted stock', () => {
    const corrected = applyStockWriteOff(row(), { kind: 'correction', quantity: 3 });
    expect(maxWriteOffQuantity(corrected)).toBe(9);
    const writtenOff = applyStockWriteOff(corrected, { kind: 'shortage', quantity: 2 });
    expect(writtenOff).toMatchObject({ adjustmentQuantity: '-2', closingStock: '7' });
    const removed = applyStockWriteOff(corrected, { kind: 'correction', quantity: 0 });
    expect(removed).toMatchObject({ adjustmentQuantity: '0', adjustmentReason: '', closingStock: '9' });
  });

  it('is not capped by the stock on hand', () => {
    expect(applyStockWriteOff(row({ closingStock: '0', soldQuantity: '12' }), { kind: 'correction', quantity: 50 }))
      .toMatchObject({ adjustmentQuantity: '50', closingStock: '50' });
  });

  it('keeps an older free-text positive adjustment for the owner on Closing Stock', () => {
    expect(() => applyStockWriteOff(row({ adjustmentQuantity: '2', adjustmentReason: 'found', closingStock: '11' }), { kind: 'correction', quantity: 3 }))
      .toThrow(StockWriteOffError);
  });

  it('lets an admin add to a correction but not reduce or switch it', () => {
    const current = { kind: 'correction' as const, quantity: 2 };
    expect(isWriteOffAddition(null, { kind: 'correction', quantity: 1 })).toBe(true);
    expect(isWriteOffAddition(current, { kind: 'correction', quantity: 4 })).toBe(true);
    expect(isWriteOffAddition(current, { kind: 'correction', quantity: 1 })).toBe(false);
    expect(isWriteOffAddition(current, { kind: 'shortage', quantity: 3 })).toBe(false);
  });

  it('gives corrections a success badge', () => {
    expect(writeOffKindVariant('correction')).toBe('success');
  });
});

describe('shouldNotifyStockAdjustment', () => {
  it('notifies write-offs but keeps corrections for the daily album', () => {
    expect(shouldNotifyStockAdjustment(null, { kind: 'shortage', quantity: 2 })).toBe(true);
    expect(shouldNotifyStockAdjustment({ sign: -1 }, { kind: 'shortage', quantity: 0 })).toBe(true);
    expect(shouldNotifyStockAdjustment({ sign: -1 }, { kind: 'correction', quantity: 3 })).toBe(true);
    expect(shouldNotifyStockAdjustment(null, { kind: 'correction', quantity: 3 })).toBe(false);
    expect(shouldNotifyStockAdjustment({ sign: 1 }, { kind: 'correction', quantity: 5 })).toBe(false);
    expect(shouldNotifyStockAdjustment({ sign: 1 }, { kind: 'correction', quantity: 0 })).toBe(false);
  });
});

describe('stockCountOutcome (WO-R45)', () => {
  const carrying = (adjustment: number, closing: number, sold = 3) => row({
    previousStock: '9', addedToday: '0', soldQuantity: String(sold), closingStock: String(closing),
    adjustmentQuantity: String(adjustment), adjustmentReason: adjustment < 0 ? 'shortage' : 'correction',
  });

  it('reads what was counted against what the app shows', () => {
    // Algoritm, 1 January 2027: 9 shown and 11 counted are 2 extra, never 2 missing.
    expect(stockCountOutcome(row(), 11)).toEqual({ expected: 9, newSales: 0, left: 9, difference: 2, kind: 'correction', quantity: 2, total: { kind: 'correction', quantity: 2 }, newlyMissing: 0 });
    expect(stockCountOutcome(row(), 7)).toEqual({ expected: 9, newSales: 0, left: 9, difference: -2, kind: 'shortage', quantity: 2, total: { kind: 'shortage', quantity: 2 }, newlyMissing: 2 });
    expect(stockCountOutcome(row(), 9)).toMatchObject({ expected: 9, difference: 0, kind: null, quantity: 0, total: { quantity: 0 } });
    expect(stockCountOutcome(row(), 0)).toMatchObject({ difference: -9, kind: 'shortage', quantity: 9 });
  });

  it('adds the difference to what the row already carries', () => {
    // +2 recorded, 8 shown, 7 counted: 1 missing, and +1 stays on record.
    expect(stockCountOutcome(carrying(2, 8), 7)).toEqual({ expected: 8, newSales: 0, left: 8, difference: -1, kind: 'shortage', quantity: 1, total: { kind: 'correction', quantity: 1 }, newlyMissing: 0 });
    expect(stockCountOutcome(carrying(2, 8), 6)).toMatchObject({ kind: 'shortage', quantity: 2, total: { quantity: 0 } });
    expect(stockCountOutcome(carrying(2, 8), 5)).toMatchObject({ quantity: 3, total: { kind: 'shortage', quantity: 1 }, newlyMissing: 1 });
    // 2 missing recorded and 11 on the shelf: 4 more than the 7 shown, so 2 extra in all.
    expect(stockCountOutcome(carrying(-2, 7, 0), 11)).toMatchObject({ expected: 7, kind: 'correction', quantity: 4, total: { kind: 'correction', quantity: 2 } });
    expect(stockCountOutcome(carrying(-2, 7, 0), 6)).toMatchObject({ kind: 'shortage', quantity: 1, total: { kind: 'shortage', quantity: 3 }, newlyMissing: 1 });
    // A matching count leaves the record as it is.
    expect(stockCountOutcome(carrying(-2, 7, 0), 7)).toMatchObject({ kind: null, total: { kind: 'shortage', quantity: 2 }, newlyMissing: 0 });
  });

  it('counts a row whose sales used up what was found: it is below 0 without the record', () => {
    const soldOut = carrying(2, 1, 10);
    expect(stockCountOutcome(soldOut, 1)).toMatchObject({ expected: 1, kind: null });
    expect(stockCountOutcome(soldOut, 0)).toMatchObject({ kind: 'shortage', quantity: 1, total: { kind: 'correction', quantity: 1 } });
    expect(stockCountOutcome(soldOut, 2)).toMatchObject({ kind: 'correction', quantity: 1, total: { kind: 'correction', quantity: 3 } });
    // Nothing of it can be thrown away as if the found units were not there.
    expect(maxWriteOffQuantity(soldOut)).toBe(0);
    expect(() => applyStockWriteOff(soldOut, { kind: 'correction', quantity: 0 })).toThrow(StockWriteOffError);
  });

  it('makes the row close with exactly what was counted, sales kept', () => {
    for (const current of [row(), carrying(2, 8), carrying(-2, 4), carrying(2, 1, 10)]) {
      for (const counted of [0, 1, 7, 11]) {
        expect(applyStockWriteOff(current, stockCountOutcome(current, counted).total)).toMatchObject({ closingStock: String(counted), soldQuantity: current.soldQuantity });
      }
    }
  });
});

describe('stockCountOutcome with the day\'s sales (WO-R48)', () => {
  const shelf = (closing: number, sold: number, adjustment = 0) => row({
    previousStock: '12', addedToday: '0', soldQuantity: String(sold), closingStock: String(closing),
    adjustmentQuantity: String(adjustment), adjustmentReason: adjustment < 0 ? 'shortage' : adjustment > 0 ? 'correction' : '',
  });

  it('takes sales not saved yet off the stock before the count is compared', () => {
    // Algoritm, 29 December 2026: 12 shown, 5 sold and not entered, 7 counted. Nothing is missing.
    expect(stockCountOutcome(shelf(12, 0), 7, 5)).toEqual({ expected: 12, newSales: 5, left: 7, difference: 0, kind: null, quantity: 0, total: { kind: 'correction', quantity: 0 }, newlyMissing: 0 });
    expect(stockCountOutcome(shelf(12, 0), 6, 5)).toMatchObject({ kind: 'shortage', quantity: 1, newlyMissing: 1 });
    expect(stockCountOutcome(shelf(12, 0), 9, 5)).toMatchObject({ kind: 'correction', quantity: 2, newlyMissing: 0 });
  });

  it('takes the whole day\'s number: what is saved of it is off the stock already', () => {
    expect(stockCountOutcome(shelf(9, 3), 7, 5)).toMatchObject({ expected: 9, newSales: 2, left: 7, kind: null });
    expect(stockCountOutcome(shelf(9, 3), 7, 3)).toEqual(stockCountOutcome(shelf(9, 3), 7));
    expect(stockCountOutcome(shelf(9, 3), 7, 0)).toMatchObject({ newSales: 0, left: 9 });
  });

  it('joins what is recorded, and makes up for more sold than the app had', () => {
    expect(stockCountOutcome(shelf(10, 0, -2), 7, 3)).toMatchObject({ kind: null, total: { kind: 'shortage', quantity: 2 } });
    expect(stockCountOutcome(shelf(10, 0, -2), 6, 3)).toMatchObject({ kind: 'shortage', total: { kind: 'shortage', quantity: 3 }, newlyMissing: 1 });
    expect(stockCountOutcome(shelf(12, 0), 2, 15)).toMatchObject({ left: -3, kind: 'correction', quantity: 5 });
  });

  it('always makes a row the save takes: the stock adds up and nothing is below 0', () => {
    for (const [closing, sold, adjustment] of [[12, 0, 0], [9, 3, 0], [10, 0, -2], [1, 13, 2]]) {
      for (const total of [sold, sold + 1, sold + 20]) {
        for (const counted of [0, 7, 15]) {
          const current = shelf(closing, sold, adjustment);
          const outcome = stockCountOutcome(current, counted, total);
          const signed = outcome.total.kind === 'shortage' ? -outcome.total.quantity : outcome.total.quantity;
          expect(12 + signed - total).toBe(counted);
          // The pages' first check never refuses it.
          expect(() => applyStockWriteOff(current, outcome.total)).not.toThrow();
        }
      }
    }
  });
});

describe('hasSavedSales (WO-R47)', () => {
  it('reads sold units, and what tech cards used of an ingredient', () => {
    expect(hasSavedSales(row())).toBe(true);
    expect(hasSavedSales(row({ soldQuantity: '0' }))).toBe(false);
    expect(hasSavedSales(row({ soldQuantity: '0', recipeUsed: 80 }))).toBe(true);
  });
});

describe('unsavedDayBefore (WO-R47)', () => {
  const day = (counted: number, hasEarlier = true) => ({ date: '2026-12-31', counted, hasEarlier });
  it('tells a saved sheet from a few products recorded one by one', () => {
    expect(unsavedDayBefore(day(0), 40)).toBe('2026-12-31');
    // Write-offs recorded, or recorded and removed again, on a day whose sales were never entered.
    expect(unsavedDayBefore(day(3), 40)).toBe('2026-12-31');
    expect(unsavedDayBefore(day(1), 2)).toBe('2026-12-31');
    expect(unsavedDayBefore(day(40), 40)).toBeNull();
    // Products added since, or deleted since, do not make a saved day look unsaved.
    expect(unsavedDayBefore(day(30), 40)).toBeNull();
    expect(unsavedDayBefore(day(45), 40)).toBeNull();
  });
  it('says nothing for a club without earlier counts or before the read lands', () => {
    expect(unsavedDayBefore(day(0, false), 40)).toBeNull();
    expect(unsavedDayBefore(null, 40)).toBeNull();
  });
});

describe('saveStockAdjustment (WO-R20)', () => {
  it('sends a count as the count and everything else as a write-off', async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const client = { rpc } as unknown as SupabaseClient;
    await saveStockAdjustment(client, 'club-1', '2027-01-01', { productId: 'lays', kind: 'correction', quantity: 2, note: ' behind the fridge ', count: { counted: 11, expected: 9 } });
    await saveStockAdjustment(client, 'club-1', '2027-01-01', { productId: 'lays', kind: 'correction', quantity: 0, note: ' ', count: { counted: 9, expected: 11 } }, [{ product_id: 'lays' }]);
    await saveStockAdjustment(client, 'club-1', '2027-01-01', { productId: 'lays', kind: 'expired', quantity: 3, note: '' });
    const day = { p_club_id: 'club-1', p_date: '2027-01-01', p_product_id: 'lays' };
    expect(rpc.mock.calls).toEqual([
      ['record_stock_count', { ...day, p_counted: 11, p_expected: 9, p_note: 'behind the fridge' }],
      ['record_stock_count', { ...day, p_counted: 9, p_expected: 11, p_note: null, p_sheet: [{ product_id: 'lays' }] }],
      ['record_stock_write_off', { ...day, p_kind: 'expired', p_quantity: 3, p_note: null }],
    ]);
  });
});

describe('saveStockAdjustment with the day\'s sales (WO-R48)', () => {
  const sale = (total: number, shown: number) => ({ productId: 'lays', kind: 'correction' as const, quantity: 0, note: ' ', count: { counted: 7, expected: 9, sold: { total, shown } } });
  const args = { p_club_id: 'club-1', p_date: '2027-01-01', p_product_id: 'lays', p_counted: 7, p_expected: 9, p_note: null };
  const answering = (answers: Record<string, unknown>) => {
    const rpc = vi.fn(async (name: string) => ({ error: answers[name] ?? null }));
    return { rpc, client: { rpc } as unknown as SupabaseClient };
  };
  const missing = { code: 'PGRST202', message: 'Could not find the function public.record_stock_count_with_sales' };

  it('sends both numbers in one call, also when nothing new was sold', async () => {
    const { rpc, client } = answering({});
    for (const input of [sale(5, 3), sale(3, 3)]) expect(await saveStockAdjustment(client, 'club-1', '2027-01-01', input)).toEqual({ error: null });
    expect(rpc.mock.calls).toEqual([
      ['record_stock_count_with_sales', { ...args, p_sold: 5, p_sold_shown: 3 }],
      ['record_stock_count_with_sales', { ...args, p_sold: 3, p_sold_shown: 3 }],
    ]);
  });

  it('never saves the count without its sales on a database before 274, and saves one with none as before', async () => {
    const { rpc, client } = answering({ record_stock_count_with_sales: missing });
    const { error } = await saveStockAdjustment(client, 'club-1', '2027-01-01', sale(5, 3));
    expect(countTakesNoSales(error, sale(5, 3))).toBe(true);
    expect(rpc.mock.calls.map(([name]) => name)).toEqual(['record_stock_count_with_sales']);
    expect(await saveStockAdjustment(client, 'club-1', '2027-01-01', sale(3, 3))).toEqual({ error: null });
    expect(rpc.mock.lastCall).toEqual(['record_stock_count', args]);
  });

  it('passes every other refusal on', async () => {
    const refusal = { code: '23514', hint: 'stock_changed_since_count' };
    const { rpc, client } = answering({ record_stock_count_with_sales: refusal });
    for (const input of [sale(5, 3), sale(3, 3)]) {
      const { error } = await saveStockAdjustment(client, 'club-1', '2027-01-01', input);
      expect(error).toEqual(refusal);
      expect(countTakesNoSales(error, input)).toBe(false);
    }
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(countTakesNoSales(missing, { ...sale(5, 3), count: { counted: 7, expected: 9 } })).toBe(false);
    expect(countTakesNoSales(null, sale(5, 3))).toBe(false);
  });
});

describe('stockWriteOffRpcArgs', () => {
  it('sends one product\'s write-off total, never a rebuilt count', () => {
    expect(stockWriteOffRpcArgs('club-1', '2026-10-15', { productId: 'cola', kind: 'expired', quantity: 3, note: '  sour ' })).toEqual({
      p_club_id: 'club-1', p_date: '2026-10-15', p_product_id: 'cola', p_kind: 'expired', p_quantity: 3, p_note: 'sour',
    });
  });

  it('sends a removal as 0 units with no note', () => {
    expect(stockWriteOffRpcArgs('club-1', '2026-10-15', { productId: 'cola', kind: 'shortage', quantity: 0, note: '   ' }))
      .toMatchObject({ p_quantity: 0, p_note: null });
    expect(stockWriteOffRpcArgs('club-1', '2026-10-15', { productId: 'cola', kind: 'correction', quantity: 2.7 }))
      .toMatchObject({ p_kind: 'correction', p_quantity: 2, p_note: null });
  });
});

describe('saved stock adjustment state (WO-R24)', () => {
  const saved = savedStockAdjustmentState({ adjustment_quantity: '-3', adjustment_reason: 'expired', adjustment_recorded_at: '2026-12-12T10:00:00+00:00' });

  it('reads a saved count, and no row as no adjustment', () => {
    expect(saved).toEqual({ quantity: -3, reason: 'expired', recordedAt: '2026-12-12T10:00:00+00:00' });
    expect(savedStockAdjustmentState(null)).toEqual({ quantity: 0, reason: '', recordedAt: null });
  });

  it('sees a save that left the adjustment as it was as no change', () => {
    expect(stockAdjustmentStateChanged(saved, { ...saved })).toBe(false);
    expect(stockAdjustmentStateChanged(saved, { ...saved, recordedAt: '2026-12-12T10:05:00+00:00' })).toBe(true);
    expect(stockAdjustmentStateChanged(saved, { ...saved, quantity: -4 })).toBe(true);
    expect(stockAdjustmentStateChanged(saved, { quantity: 0, reason: '', recordedAt: null })).toBe(true);
  });

  it('accepts only a well-formed state from a request', () => {
    expect(parseSavedStockAdjustmentState(saved)).toEqual(saved);
    expect(parseSavedStockAdjustmentState({ quantity: 0, reason: '', recordedAt: null })).toEqual({ quantity: 0, reason: '', recordedAt: null });
    expect(parseSavedStockAdjustmentState(null)).toBeNull();
    expect(parseSavedStockAdjustmentState({ quantity: '-3', reason: 'expired', recordedAt: null })).toBeNull();
    expect(parseSavedStockAdjustmentState({ quantity: -3, reason: 'expired', recordedAt: 5 })).toBeNull();
  });
});

it('gives an ingredient its unit and cost as the price it is charged at, and totals in pieces only (263)', () => {
  const rows = [
    { date: '2026-12-29', product_id: 'sugar', adjustment_quantity: -200, adjustment_reason: 'shortage', cost_price: 10, sale_price: 0, products: { name: 'Sugar' } },
    { date: '2026-12-29', product_id: 'cup', adjustment_quantity: -3, adjustment_reason: 'shortage', cost_price: 500, sale_price: 0, products: { name: 'Cup' } },
  ];
  const summary = summarizeStockAdjustments(rows, new Map([['sugar', 'g'], ['cup', 'pcs']]));
  expect(summary.entries.find((entry) => entry.productId === 'sugar')).toMatchObject({ unit: 'g', quantity: 200, unitSalePrice: 10, cost: 2_000 });
  expect(summary.byGroup.shortage).toEqual({ quantity: 3, cost: 3_500 });
  expect(summary.byDay).toEqual([expect.objectContaining({ lossQuantity: 3, lossCost: 3_500 })]);
  expect(summary.byProduct.find((product) => product.productId === 'sugar')).toMatchObject({ unit: 'g', lossQuantity: 200 });
  expect(summarizeStockAdjustments(rows).entries[0]).not.toHaveProperty('unit');
});

it('keeps grams out of the pieces written off on Owner Profit, not out of the loss (263)', () => {
  const rows = [
    { date: '2026-12-29', product_id: 'sugar', adjustment_quantity: -200, adjustment_reason: 'shortage', cost_price: 10, products: { name: 'Sugar' } },
    { date: '2026-12-29', product_id: 'cola', adjustment_quantity: -3, adjustment_reason: 'shortage', cost_price: 6_000, products: { name: 'Cola' } },
  ];
  const summary = summarizeStockWriteOffs(rows, new Map([['sugar', 'g']]));
  expect(summary.byKind.shortage).toEqual({ quantity: 3, cost: 20_000 });
  expect(summary.entries.map(({ productName, unit }) => [productName, unit])).toEqual([['Cola', undefined], ['Sugar', 'g']]);
});
