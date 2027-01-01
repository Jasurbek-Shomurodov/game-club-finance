import { describe, expect, it } from 'vitest';
import type { Product } from '@/types';
import type { ClosingStockDraft, ClosingStockExistingCount, ClosingStockRowData } from '../closingStock';
import { buildClosingDayRecipes } from '../closingStockRecipes';
import { applyBarDayDraft, barDayTotals, buildBarDay, EMPTY_BAR_DAY, writeOffRowsOf, type BarDayReads } from './barDayView';
import type { RecipeBook } from './recipes';

const product = (id: string, overrides: Partial<Product> = {}): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 10_000, cost_price: 6_000, current_stock: 10, tracks_inventory: true,
  low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
});
const coffee = product('coffee', { sale_price: 12_000, cost_price: 500, tracks_inventory: false });
const cola = product('cola');
const sugar = product('sugar', { sale_price: 0, cost_price: 10, current_stock: 1_000, is_ingredient: true, unit: 'g' });
const card = (grams: number): RecipeBook => ({ coffee: [{ ingredientId: 'sugar', quantity: grams }] });

function reads(products: Product[], { counts = [], cards = {}, saved = {}, ...more }: Partial<BarDayReads> & { cards?: RecipeBook; saved?: RecipeBook } = {}): BarDayReads {
  return {
    products, counts, purchases: [], previousClosings: {}, isCurrentDate: true,
    hasSavedCounts: counts.length > 0, draftEligible: counts.length === 0,
    ...(products.some((item) => item.is_ingredient) ? { recipes: buildClosingDayRecipes({ products, counts, cards, saved, isCurrentDate: true }) } : {}),
    promotions: [], promotionsFailed: false, chargedToStaff: null, ...more,
  };
}
const row = (rows: ClosingStockRowData[], id: string) => rows.find((item) => item.product.id === id)!;
const names = (rows: ClosingStockRowData[]) => rows.map((item) => item.product.id);
/** The open day, saved with two coffees of 80 g each. */
const savedCounts: ClosingStockExistingCount[] = [
  { product_id: 'coffee', sold_quantity: 2, sale_price: 12_000, cost_price: 800 },
  { product_id: 'sugar', previous_stock: 1_000, added_today: 0, closing_stock: 840, sold_quantity: 0, recipe_used_quantity: 160, sale_price: 0, cost_price: 10 },
];

describe('buildBarDay', () => {
  it('lists made to order first, then the catalog order, then the name (CLS-R09)', () => {
    const day = buildBarDay(reads([
      product('water'), product('chips', { sort_order: 2 }), product('cola', { sort_order: 1 }), product('beer'),
      product('tea', { tracks_inventory: false, sort_order: 9 }),
    ]), { canEdit: true });
    expect(names(day.rows)).toEqual(['tea', 'cola', 'chips', 'beer', 'water']);
    expect(names(day.savedRows)).toEqual(names(day.rows));
  });

  it('works the tech cards out for who edits the day, and keeps the saved stock beside it', () => {
    // The card went from 80 g to 100 g since the sales were saved.
    const day = buildBarDay(reads([coffee, sugar], { counts: savedCounts, cards: card(100), saved: card(80) }), { canEdit: true });
    expect(row(day.rows, 'sugar')).toMatchObject({ recipeUsed: 200, closingStock: '800' });
    expect(row(day.rows, 'coffee').product.cost_price).toBe(1_000);
    expect(row(day.savedRows, 'sugar')).toMatchObject({ recipeUsed: 160, closingStock: '840' });
    expect(row(day.savedRows, 'coffee').product.cost_price).toBe(800);
    expect(day.recipes?.refreshIds).toEqual(['coffee']);
  });

  it('shows anyone else the saved figures, without cards or drafts', () => {
    const day = buildBarDay(reads([coffee, sugar], { counts: savedCounts, cards: card(100), saved: card(80) }), { canEdit: false });
    expect(day.recipes).toBeNull();
    expect(day.rows).toEqual(day.savedRows);
    expect(buildBarDay(reads([cola]), { canEdit: false }).takesDraft).toBe(false);
    expect(buildBarDay(reads([cola]), { canEdit: true }).takesDraft).toBe(true);
  });

  it('totals the whole day over the rows as shown, with the saved fingerprints and purchase costs', () => {
    const day = buildBarDay(reads([cola], {
      counts: [{ product_id: 'cola', previous_stock: 4, added_today: 6, closing_stock: 7, sold_quantity: 3, sale_price: 10_000, cost_price: 6_000 }],
      purchases: [{ product_id: 'cola', quantity: 6, cost_price: 5_000 }],
      previousClosings: { cola: 4 },
      chargedToStaff: { amount: 6_000, names: ['Ali'] },
    }), { canEdit: true });
    expect(day.totals).toMatchObject({ sold: 3, income: 30_000, profit: 12_000, stockValue: 42_000, added: 6 });
    expect(day.totals).toEqual(barDayTotals(day.rows, day.purchaseCostsByProduct));
    expect(day.purchaseCostsByProduct).toEqual({ cola: 30_000 });
    expect([...day.savedFingerprints.keys()]).toEqual(['cola']);
    expect(day).toMatchObject({ hasSavedCounts: true, takesDraft: false, chargedToStaff: { amount: 6_000, names: ['Ali'] } });
  });

  it('starts empty before a day has loaded', () => {
    expect(EMPTY_BAR_DAY).toMatchObject({ rows: [], savedRows: [], hasSavedCounts: false, totals: { sold: 0, income: 0 } });
  });
});

describe('writeOffRowsOf', () => {
  it('leaves out what has no stock and what can no longer be saved', () => {
    const { savedRows } = buildBarDay(reads([coffee, cola, sugar, product('old', { is_active: false }), product('gone', { is_deleted: true })]), { canEdit: true });
    expect(names(writeOffRowsOf(savedRows))).toEqual(['cola', 'sugar']);
  });
});

describe('applyBarDayDraft (CLS-R34)', () => {
  const date = '2026-12-20';
  const draft = (soldQuantity: string, savedAt = new Date(2026, 11, 20, 15).toISOString(), productId = 'coffee'): ClosingStockDraft => ({
    version: 1, date, clubId: 'club-1', savedAt,
    rows: [{ productId, previousStock: '10', addedToday: '0', closingStock: '7', soldQuantity }],
  });
  const entry = { date, businessDayStartHour: 6, entryMode: 'soldQuantity' as const };
  const day = buildBarDay(reads([coffee, cola, sugar], { cards: card(80) }), { canEdit: true });

  it('puts the draft on the rows with what the cards make of it', () => {
    const drafted = applyBarDayDraft(day, draft('3'), entry);
    expect(row(drafted.rows, 'coffee').soldQuantity).toBe('3');
    expect(row(drafted.rows, 'sugar')).toMatchObject({ recipeUsed: 240, closingStock: '760' });
    expect(drafted.draftApplied).toBe(true);
    expect(drafted.totals).toMatchObject({ sold: 3, income: 36_000 });
    // What a count is compared with stays the saved stock.
    expect(row(drafted.savedRows, 'sugar').closingStock).toBe('1000');
  });

  it('follows the club\'s entry mode', () => {
    const counted = applyBarDayDraft(day, draft('99', undefined, 'cola'), { ...entry, entryMode: 'closingStock' });
    expect(row(counted.rows, 'cola')).toMatchObject({ closingStock: '7', soldQuantity: '3' });
  });

  it('leaves the day as it is without a draft, for a day that takes none, and for a draft of the business day before', () => {
    const unchanged = { ...day, draftApplied: false };
    expect(applyBarDayDraft(day, null, entry)).toEqual(unchanged);
    expect(applyBarDayDraft({ ...day, takesDraft: false }, draft('3'), entry)).toEqual({ ...unchanged, takesDraft: false });
    // Saved at 02:00 on the date, while the club was still in the day before.
    expect(applyBarDayDraft(day, draft('3', new Date(2026, 11, 20, 2).toISOString()), entry)).toEqual(unchanged);
    expect(applyBarDayDraft(day, draft('0'), entry).draftApplied).toBe(false);
  });
});
