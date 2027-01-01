import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types';
import { buildClosingDayRecipes } from '@/lib/closingStockRecipes';
import { writeOffRowsOf } from '@/lib/calculations/barDayView';

const reads = vi.hoisted(() => ({ day: vi.fn(), promotions: vi.fn(), charges: vi.fn() }));
vi.mock('@/lib/supabase/closingStockQueries', () => ({ loadClosingStockDay: reads.day }));
vi.mock('@/lib/supabase/promotions', () => ({ fetchPromotions: reads.promotions }));
vi.mock('@/lib/supabase/shortageCharges', () => ({ fetchShortageChargesOfDay: reads.charges }));

import { loadBarDay, loadWriteOffRows, type BarDayParams } from './barDay';

const db = { name: 'the caller\'s client' } as unknown as SupabaseClient;
const product = (id: string, overrides: Partial<Product> = {}): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 10_000, cost_price: 6_000, current_stock: 10, tracks_inventory: true,
  low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
});
const products = [
  product('cola'), product('coffee', { tracks_inventory: false }),
  product('sugar', { cost_price: 10, current_stock: 840, is_ingredient: true, unit: 'g' }), product('old', { is_active: false }),
];
/** Two coffees saved at 80 g of sugar each; the card takes 100 g by now. */
const counts = [
  { product_id: 'coffee', sold_quantity: 2, sale_price: 10_000, cost_price: 800 },
  { product_id: 'sugar', previous_stock: 1_000, added_today: 0, closing_stock: 840, sold_quantity: 0, recipe_used_quantity: 160, sale_price: 0, cost_price: 10 },
];
const day = {
  products, counts, purchases: [], previousClosings: { sugar: 1_000 }, isCurrentDate: true, hasSavedCounts: true, draftEligible: false,
  recipes: buildClosingDayRecipes({
    products, counts, isCurrentDate: true,
    cards: { coffee: [{ ingredientId: 'sugar', quantity: 100 }] }, saved: { coffee: [{ ingredientId: 'sugar', quantity: 80 }] },
  }),
};
const params: BarDayParams = { date: '2026-12-20', today: '2026-12-20', isOwner: true, canEdit: true, unknownProductName: 'Unknown' };
const stock = (rows: { product: Product; closingStock: string }[], id: string) => rows.find((row) => row.product.id === id)?.closingStock;

beforeEach(() => {
  reads.day.mockReset().mockResolvedValue({ data: day, error: null });
  reads.promotions.mockReset().mockResolvedValue({ data: [{ id: 'promo' }], error: null });
  reads.charges.mockReset().mockResolvedValue({ amount: 6_000, names: ['Ali'] });
});

describe('loadBarDay', () => {
  it('reads one club\'s day with the client it is given', async () => {
    const loaded = await loadBarDay(db, 'club-1', params);
    expect(reads.day).toHaveBeenCalledWith(db, { clubId: 'club-1', date: '2026-12-20', today: '2026-12-20', isOwner: true, unknownProductName: 'Unknown' });
    expect(reads.promotions).toHaveBeenCalledWith(db, 'club-1');
    expect(reads.charges).toHaveBeenCalledWith(db, 'club-1', '2026-12-20');
    expect(loaded).toMatchObject({ hasSavedCounts: true, promotions: [{ id: 'promo' }], promotionsFailed: false, chargedToStaff: { names: ['Ali'] } });
    expect([stock(loaded.rows, 'sugar'), stock(loaded.savedRows, 'sugar')]).toEqual(['800', '840']);
  });

  it('asks for the charges only for the owner, and goes on without what only labels', async () => {
    expect((await loadBarDay(db, 'club-1', { ...params, isOwner: false })).chargedToStaff).toBeNull();
    expect(reads.charges).not.toHaveBeenCalled();
    reads.charges.mockRejectedValue(new Error('refused'));
    reads.promotions.mockResolvedValue({ data: null, error: { message: 'refused' } });
    expect(await loadBarDay(db, 'club-1', params)).toMatchObject({ chargedToStaff: null, promotions: [], promotionsFailed: true });
  });

  it('throws when the day cannot be read', async () => {
    reads.day.mockResolvedValue({ data: null, error: { message: 'refused' } });
    await expect(loadBarDay(db, 'club-1', params)).rejects.toThrow('Bar day failed to load');
    await expect(loadWriteOffRows(db, 'club-1', params)).rejects.toThrow('Bar day failed to load');
  });
});

describe('loadWriteOffRows', () => {
  it('gives the rows Closing Stock\'s dialog counts against, ingredients at their saved stock, from the day alone', async () => {
    const rows = await loadWriteOffRows(db, 'club-1', { today: '2026-12-20', isOwner: false, unknownProductName: 'Unknown' });
    expect(reads.day).toHaveBeenCalledWith(db, { clubId: 'club-1', date: '2026-12-20', today: '2026-12-20', isOwner: false, unknownProductName: 'Unknown' });
    expect(reads.promotions).not.toHaveBeenCalled();
    expect(reads.charges).not.toHaveBeenCalled();
    expect(rows.map((row) => row.product.id)).toEqual(['cola', 'sugar']);
    // Not the 800 the changed card would leave: the database refuses a count made against another stock (WO-R46).
    expect(stock(rows, 'sugar')).toBe('840');
    expect(rows).toEqual(writeOffRowsOf((await loadBarDay(db, 'club-1', params)).savedRows));
  });
});
