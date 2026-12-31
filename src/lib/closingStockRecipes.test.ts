import { describe, expect, it } from 'vitest';
import type { Product } from '../types';
import {
  applyBulkStockOrder,
  applyClosingStockDraft,
  buildClosingStockUpserts,
  buildEditableClosingStockRows,
  closingStockRowsToSave,
  closingStockRowTotalsInput,
  savedCountFingerprints,
  validateClosingStockRows,
  withClosingStock,
  withGiveaway,
  withSoldQuantity,
  type ClosingStockExistingCount,
  type ClosingStockRowData,
} from './closingStock';
import { buildClosingDayRecipes, deriveRecipeRows, unitsLeftToMake } from './closingStockRecipes';
import { summarizeStockRows } from './calculations/stock';
import { applyStockWriteOff } from './stockWriteOffs';

const product = (id: string, overrides: Partial<Product> = {}): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 0, cost_price: 0, current_stock: 0, tracks_inventory: true,
  low_stock_threshold: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
});
const mac = product('mac', { sale_price: 12_000, cost_price: 777, tracks_inventory: false });
const cola = product('cola', { sale_price: 12_000, cost_price: 7_000, current_stock: 20 });
const sugar = product('sugar', { cost_price: 10, current_stock: 1_000, is_ingredient: true, unit: 'g' });
const cup = product('cup', { cost_price: 500, current_stock: 100, is_ingredient: true, unit: 'pcs' });
const products = [mac, cola, sugar, cup];
const cards = { mac: [{ ingredientId: 'sugar', quantity: 80 }, { ingredientId: 'cup', quantity: 1 }] };

/** The sheet as the page loads it, tech cards applied. */
function sheet({ counts = [], saved = {}, isCurrentDate = true, catalog = products, current = cards as Parameters<typeof buildClosingDayRecipes>[0]['cards'] }: {
  counts?: ClosingStockExistingCount[]; saved?: Parameters<typeof buildClosingDayRecipes>[0]['saved']; isCurrentDate?: boolean; catalog?: Product[];
  current?: Parameters<typeof buildClosingDayRecipes>[0]['cards'];
} = {}) {
  const recipes = buildClosingDayRecipes({ products: catalog, counts, cards: current, saved, isCurrentDate });
  const rows = deriveRecipeRows(buildEditableClosingStockRows({ products: catalog, counts, purchases: [], previousClosings: {}, isCurrentDate }), recipes);
  return { recipes, rows };
}
const edit = (rows: ClosingStockRowData[], id: string, change: (row: ClosingStockRowData) => ClosingStockRowData, recipes: Parameters<typeof deriveRecipeRows>[1]) => (
  deriveRecipeRows(rows.map((row) => (row.product.id === id ? change(row) : row)), recipes)
);
const of = (rows: ClosingStockRowData[], id: string) => rows.find((row) => row.product.id === id)!;
const savedCount = (id: string, values: Partial<ClosingStockExistingCount>): ClosingStockExistingCount => ({
  product_id: id, previous_stock: 0, added_today: 0, adjustment_quantity: 0, closing_stock: 0, sold_quantity: 0, sale_price: 0, cost_price: 0, ...values,
});
/** The open day saved with two sold: 1 300 each, 160 g and 2 cups used. */
const savedDay = [
  savedCount('mac', { sold_quantity: 2, sale_price: 12_000, cost_price: 1_300 }),
  savedCount('cola', { previous_stock: 20, closing_stock: 20, sale_price: 12_000, cost_price: 7_000 }),
  savedCount('sugar', { previous_stock: 1_000, closing_stock: 840, recipe_used_quantity: 160, cost_price: 10 }),
  savedCount('cup', { previous_stock: 100, closing_stock: 98, recipe_used_quantity: 2, cost_price: 500 }),
];

describe('tech cards on the closing sheet (263)', () => {
  it.each([['sold', withSoldQuantity], ['closing', withClosingStock]] as const)('works out ingredients and cost after an edit in a club that enters %s', (_mode, enterCola) => {
    const { recipes, rows } = sheet();
    expect(of(rows, 'sugar')).toMatchObject({ recipeUsed: 0, closingStock: '1000', soldQuantity: '0' });
    let next = edit(rows, 'mac', (row) => withSoldQuantity(row, '3'), recipes);
    next = edit(next, 'mac', (row) => withGiveaway(row, '1'), recipes);
    next = edit(next, 'cola', (row) => enterCola(row, '5'), recipes);
    expect(of(next, 'sugar')).toMatchObject({ recipeUsed: 320, closingStock: '680', soldQuantity: '0' });
    expect(of(next, 'cup')).toMatchObject({ recipeUsed: 4, closingStock: '96' });
    expect(of(next, 'mac').product.cost_price).toBe(1_300);
    expect(of(next, 'cola')).not.toHaveProperty('recipeUsed');
    expect(validateClosingStockRows(next)).toBeNull();
    expect(unitsLeftToMake(next, recipes).get('mac')).toBe(8);
    // What was used is charged once, on the coffee; grams stay out of the pieces.
    const totals = summarizeStockRows(next.filter((row) => row.product.id !== 'cola').map((row) => closingStockRowTotalsInput(row)));
    expect(totals).toMatchObject({ sold: 3, income: 36_000, profit: 36_000 - 4 * 1_300, stockValue: 680 * 10 + 96 * 500, previous: 100 });
  });

  it('sends an ingredient with nothing sold and the closing the database will work out', () => {
    const { recipes, rows } = sheet();
    const next = edit(rows, 'mac', (row) => withSoldQuantity(row, '2'), recipes);
    const { upserts } = buildClosingStockUpserts({ date: '2026-12-29', rows: next, createdBy: null });
    expect(upserts.find((row) => row.product_id === 'sugar')).toMatchObject({ sold_quantity: 0, giveaway_quantity: 0, adjustment_quantity: 0, closing_stock: 840, bar_income: 0, bar_cost: 0 });
    expect(upserts.find((row) => row.product_id === 'mac')).toMatchObject({ sold_quantity: 2, cost_price: 1_300, bar_cost: 2_600 });
  });

  it('refuses sales the ingredients do not cover, naming the ingredient and both amounts', () => {
    const { recipes, rows } = sheet();
    const next = edit(rows, 'mac', (row) => withSoldQuantity(row, '13'), recipes);
    expect(validateClosingStockRows(next)).toMatchObject({ code: 'ingredient_below_zero', productId: 'sugar', neededStock: 1_040, availableStock: 1_000 });
  });

  it('follows a bulk sale and a draft, and takes neither for an ingredient itself', () => {
    const { recipes, rows } = sheet();
    const bulk = deriveRecipeRows(applyBulkStockOrder(rows, [{ productId: 'mac', quantity: 4 }, { productId: 'sugar', quantity: 9 }]), recipes);
    expect(of(bulk, 'sugar')).toMatchObject({ recipeUsed: 320, closingStock: '680' });
    const drafted = deriveRecipeRows(applyClosingStockDraft(rows, {
      version: 1, date: '2026-12-29', savedAt: '', rows: [
        { productId: 'mac', previousStock: '0', addedToday: '0', closingStock: '0', soldQuantity: '2' },
        { productId: 'sugar', previousStock: '1000', addedToday: '0', closingStock: '5', soldQuantity: '995' },
      ],
    }), recipes);
    expect(of(drafted, 'sugar')).toMatchObject({ recipeUsed: 160, closingStock: '840', soldQuantity: '0' });
  });

  it('writes an ingredient off from what the sales left of it', () => {
    const { rows } = sheet({ counts: savedDay, saved: cards });
    expect(applyStockWriteOff(of(rows, 'sugar'), { kind: 'shortage', quantity: 40 })).toMatchObject({ adjustmentQuantity: '-40', closingStock: '800' });
    expect(() => applyStockWriteOff(of(rows, 'sugar'), { kind: 'shortage', quantity: 841 })).toThrow();
  });

  it('sends the sales alone: a saved ingredient row only for an adjustment, one never saved always', () => {
    const { recipes, rows } = sheet({ counts: savedDay, saved: cards });
    const fingerprints = savedCountFingerprints(savedDay);
    const sent = (next: ClosingStockRowData[], prints = fingerprints) => closingStockRowsToSave(next, rows, prints, recipes.refreshIds).map((row) => row.product.id);
    expect(recipes.refreshIds).toEqual([]);
    expect(sent(rows)).toEqual([]);
    expect(sent(edit(rows, 'mac', (row) => withSoldQuantity(row, '5'), recipes))).toEqual(['mac']);
    expect(sent(rows.map((row) => (row.product.id === 'cup' ? applyStockWriteOff(row, { kind: 'expired', quantity: 1 }) : row)))).toEqual(['cup']);
    expect(sent(rows, savedCountFingerprints(savedDay.slice(0, 3)))).toEqual(['cup']);
  });

  it('brings a saved product up to date with the open day\'s card and costs on any save', () => {
    const dearer = products.map((item) => (item.id === 'sugar' ? { ...item, cost_price: 20 } : item));
    const costs = sheet({ counts: savedDay, saved: cards, catalog: dearer });
    expect(costs.recipes.refreshIds).toEqual(['mac']);
    expect(of(costs.rows, 'mac').product.cost_price).toBe(2_100);

    const changed = sheet({ counts: savedDay, saved: cards, current: { mac: [{ ingredientId: 'sugar', quantity: 50 }] } });
    expect(changed.recipes.refreshIds).toEqual(['mac']);
    expect(of(changed.rows, 'sugar')).toMatchObject({ recipeUsed: 100, closingStock: '900' });
    expect(of(changed.rows, 'cup')).toMatchObject({ recipeUsed: 0, closingStock: '100' });

    // A cleared card gives the catalog cost back.
    const cleared = sheet({ counts: savedDay, saved: cards, current: {} });
    expect(of(cleared.rows, 'mac').product.cost_price).toBe(777);
    expect(of(cleared.rows, 'sugar')).toMatchObject({ recipeUsed: 0, closingStock: '1000' });
  });

  it('gives an ingredient counted today before its first purchase the cost it has by now', () => {
    const early = savedDay.map((count) => (count.product_id === 'sugar' ? { ...count, cost_price: 0 } : count));
    const { recipes, rows } = sheet({ counts: early, saved: cards });
    expect(recipes.refreshIds).toEqual(['sugar']);
    expect(of(rows, 'sugar').product.cost_price).toBe(10);
    expect(closingStockRowsToSave(rows, rows, savedCountFingerprints(early), recipes.refreshIds).map((row) => row.product.id)).toEqual(['sugar']);
    // A past day keeps what it was saved with.
    const past = sheet({ counts: early, saved: cards, isCurrentDate: false });
    expect(past.recipes.refreshIds).toEqual([]);
    expect(of(past.rows, 'sugar').product.cost_price).toBe(0);
  });

  it('keeps a saved past day\'s amounts and cost, and gives one saved before the card no use', () => {
    const past = sheet({ counts: savedDay, saved: cards, isCurrentDate: false, current: { mac: [{ ingredientId: 'sugar', quantity: 1 }] } });
    expect(past.recipes).toMatchObject({ book: cards, refreshIds: [] });
    const next = edit(past.rows, 'mac', (row) => withSoldQuantity(row, '4'), past.recipes);
    expect(of(next, 'sugar')).toMatchObject({ recipeUsed: 320, closingStock: '680' });
    expect(of(next, 'mac').product.cost_price).toBe(1_300);

    const before = sheet({ counts: [savedDay[0]], isCurrentDate: false });
    expect(before.recipes.book).toEqual({});
  });

  it('counts the sales of a product that can no longer be saved by the amounts it was saved with', () => {
    const retired = products.map((item) => (item.id === 'mac' ? { ...item, is_active: false } : item));
    const { recipes, rows } = sheet({ counts: savedDay, saved: cards, catalog: retired, current: { mac: [{ ingredientId: 'sugar', quantity: 1 }] } });
    expect(recipes.refreshIds).toEqual([]);
    expect(of(rows, 'sugar')).toMatchObject({ recipeUsed: 160, closingStock: '840' });
  });

  it('leaves the rows of a club without cards as they are', () => {
    const rows = buildEditableClosingStockRows({ products: [cola], counts: [], purchases: [], previousClosings: {}, isCurrentDate: true });
    expect(deriveRecipeRows(rows, null)).toBe(rows);
    expect(unitsLeftToMake(rows, null).size).toBe(0);
  });
});
