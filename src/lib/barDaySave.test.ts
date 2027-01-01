import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../types';
import { buildBarDay } from './calculations/barDayView';
import { withClosingStock, withSoldQuantity, type ClosingStockExistingCount, type ClosingStockRowData } from './closingStock';
import { buildClosingDayRecipes, deriveRecipeRows } from './closingStockRecipes';

const calls = vi.hoisted(() => ({ order: [] as string[], saved: vi.fn() }));
vi.mock('./supabase/client', () => ({ invalidateReadCache: () => { calls.order.push('cache dropped'); } }));
vi.mock('./supabase/closingStockQueries', () => ({ fetchSavedCountValues: (...args: unknown[]) => { calls.order.push('read'); return calls.saved(...args); } }));

import { barDayCounts, planBarDaySave, saveBarDay } from './barDaySave';

const product = (id: string, overrides: Partial<Product> = {}): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 10_000, cost_price: 6_000, current_stock: 10, tracks_inventory: true,
  low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
});
const count = (id: string, closing: number, sold = 0): ClosingStockExistingCount => ({
  product_id: id, previous_stock: closing + sold, added_today: 0, adjustment_quantity: 0, closing_stock: closing, sold_quantity: sold, sale_price: 10_000, cost_price: 6_000,
});
function load(products: Product[], counts: ClosingStockExistingCount[] = [], grams?: number) {
  const recipes = grams === undefined ? undefined
    : buildClosingDayRecipes({ products, counts, cards: { coffee: [{ ingredientId: 'sugar', quantity: grams }] }, saved: {}, isCurrentDate: true });
  return buildBarDay({
    products, counts, purchases: [], previousClosings: Object.fromEntries(counts.map((saved) => [saved.product_id, Number(saved.previous_stock)])),
    isCurrentDate: true, hasSavedCounts: counts.length > 0, draftEligible: counts.length === 0, recipes, promotions: [], promotionsFailed: false, chargedToStaff: null,
  }, { canEdit: true });
}
const edit = (rows: ClosingStockRowData[], id: string, change: (row: ClosingStockRowData) => ClosingStockRowData) => (
  rows.map((row) => (row.product.id === id ? change(row) : row))
);
const sent = (plan: ReturnType<typeof planBarDaySave>) => (plan.status === 'ready' ? [plan.rows.map((row) => row.product.id), plan.noSales] : plan.status);

describe('planBarDaySave', () => {
  it('sends a day with nothing saved whole, without the products that can no longer be saved', () => {
    const day = load([product('cola'), product('water'), product('old', { is_active: false })]);
    expect(sent(planBarDaySave(edit(day.rows, 'cola', (row) => withClosingStock(row, '8')), day))).toEqual([['cola', 'water'], null]);
  });

  it('sends only what changed of a saved day, with products not saved yet, or says there is nothing', () => {
    const day = load([product('cola'), product('water')], [count('cola', 8, 2), count('water', 10)]);
    expect(planBarDaySave(day.rows, day)).toEqual({ status: 'nothing_to_save' });
    expect(sent(planBarDaySave(edit(day.rows, 'cola', (row) => withClosingStock(row, '7')), day))).toEqual([['cola'], null]);
    const other = load([product('cola'), product('water')], [count('cola', 8, 2)]);
    expect(sent(planBarDaySave(other.rows, other))).toEqual([['water'], 'others']);
  });

  it('has nothing to send from a sheet with no row that can be saved', () => {
    const day = load([product('old', { is_deleted: true })]);
    expect(planBarDaySave(day.rows, day)).toEqual({ status: 'no_rows' });
    expect(planBarDaySave([], day)).toEqual({ status: 'no_rows' });
  });

  it('names a count that does not add up, before asking about a day with no sales', () => {
    const day = load([product('cola')]);
    expect(planBarDaySave(edit(day.rows, 'cola', (row) => withClosingStock(row, '11')), day))
      .toMatchObject({ status: 'invalid', error: { code: 'closing_exceeds_available', productId: 'cola', availableStock: 10 } });
  });

  it('checks an ingredient the sales use, though its row is not among those sent', () => {
    const products = [product('coffee', { tracks_inventory: false }), product('sugar', { current_stock: 100, is_ingredient: true, unit: 'g' })];
    const day = load(products, [count('coffee', 0), { ...count('sugar', 100), recipe_used_quantity: 0 }], 80);
    const sold = (units: string) => planBarDaySave(deriveRecipeRows(edit(day.rows, 'coffee', (row) => withSoldQuantity(row, units)), day.recipes), day);
    expect(sent(sold('1'))).toEqual([['coffee'], null]);
    expect(sold('2')).toMatchObject({ status: 'invalid', error: { code: 'ingredient_below_zero', productId: 'sugar', availableStock: 100, neededStock: 160 } });
  });

  it('points out first counts with nothing sold (CLS-R77), not for an ingredient alone or a saved day', () => {
    const day = load([product('cola'), product('water')]);
    expect(sent(planBarDaySave(day.rows, day))).toEqual([['cola', 'water'], 'day']);
    const ingredient = load([product('cola'), product('sugar', { is_ingredient: true, unit: 'g' })], [count('cola', 10)], 80);
    expect(sent(planBarDaySave(ingredient.rows, ingredient))).toEqual([['sugar'], null]);
    const saved = load([product('cola')], [count('cola', 8, 2)]);
    expect(sent(planBarDaySave(edit(saved.rows, 'cola', (row) => withClosingStock(row, '10')), saved))).toEqual([['cola'], null]);
  });
});

describe('saveBarDay', () => {
  const day = load([product('cola'), product('water')], [count('cola', 8, 2), count('water', 10)]);
  const rows = edit(day.rows, 'cola', (row) => withClosingStock(row, '7')).filter((row) => row.product.id === 'cola');
  const rpc = vi.fn();
  const db = { rpc: (...args: unknown[]) => { calls.order.push('save'); return rpc(...args); } } as unknown as SupabaseClient;
  const save = () => saveBarDay(db, 'club-1', '2026-12-20', { rows, savedFingerprints: day.savedFingerprints });

  beforeEach(() => {
    calls.order = [];
    calls.saved.mockReset().mockResolvedValue({ data: [count('cola', 8, 2), count('water', 9, 1)], error: null });
    rpc.mockReset().mockResolvedValue({ error: null });
  });

  it('reads the saved counts again past the cache, then saves the rows in one call', async () => {
    // Water was saved elsewhere meanwhile, but is not sent.
    expect(await save()).toEqual({ status: 'saved' });
    expect(calls.order).toEqual(['cache dropped', 'read', 'save']);
    expect(calls.saved).toHaveBeenCalledWith(db, 'club-1', '2026-12-20');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('save_closing_stock_counts', {
      p_club_id: 'club-1', p_date: '2026-12-20',
      p_counts: [expect.objectContaining({ product_id: 'cola', closing_stock: 7, sold_quantity: 3, bar_income: 30_000, created_by: null })],
    });
  });

  it('saves nothing over a count that changed since the day loaded', async () => {
    calls.saved.mockResolvedValue({ data: [count('cola', 6, 4)], error: null });
    expect(await save()).toEqual({ status: 'stale', productIds: ['cola'] });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('gives the database\'s refusal, and one answer for everything that did not go through', async () => {
    const refusal = { code: '23514', message: 'refused' };
    rpc.mockResolvedValue({ error: refusal });
    expect(await save()).toEqual({ status: 'refused', error: refusal });
    rpc.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await save()).toEqual({ status: 'failed' });
    calls.saved.mockResolvedValue({ data: null, error: { message: 'refused' } });
    rpc.mockClear();
    expect(await save()).toEqual({ status: 'failed' });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('barDayCounts', () => {
  it('leaves out what cannot be saved and refuses rows that do not add up', () => {
    const day = load([product('cola'), product('old', { is_active: false })]);
    expect(barDayCounts('2026-12-20', day.rows).map((row) => [row.date, row.product_id])).toEqual([['2026-12-20', 'cola']]);
    expect(() => barDayCounts('2026-12-20', edit(day.rows, 'cola', (row) => ({ ...row, closingStock: '' })))).toThrow('enter the closing stock count');
  });
});
