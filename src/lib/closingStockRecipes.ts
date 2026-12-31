import type { Product } from '../types';
import { ingredientUsage, recipeUnitCost, sameRecipe, unitsFromStock, type RecipeBook } from './calculations/recipes';
import { calculateAvailableStock } from './calculations/stock';
import {
  isIngredientRow,
  isReadOnlyClosingStockProduct,
  normalizeStockAdjustment,
  normalizeStockCount,
  type ClosingStockExistingCount,
  type ClosingStockRowData,
} from './closingStock';

/** Tech cards on one day's closing sheet (migration 263), as the save applies them. */
export interface ClosingDayRecipes {
  /** The amounts per unit in force for the day, by product. */
  book: RecipeBook;
  /** What a unit costs now, for each product whose cost this day's save works out again. */
  unitCosts: Readonly<Record<string, number>>;
  /** Saved products this day's next save changes though nobody edited them (`closingStockRowsToSave`). */
  refreshIds: readonly string[];
}

/** Below this a saved cost and the one worked out here are the same number written two ways. */
const COST_TOLERANCE = 0.0001;

/**
 * Which card and cost each made-to-order product has on the day, by the rules
 * of `save_closing_stock_counts` (263): the open day, and a day with nothing
 * saved yet, take the current card and the ingredients' current average cost;
 * a saved past day keeps the amounts and cost it was saved with, and so does a
 * product that can no longer be saved. A product whose card was cleared goes
 * back to its catalog cost.
 */
export function buildClosingDayRecipes({ products, counts, cards, saved, isCurrentDate }: {
  /** The day's products with their catalog costs. */
  products: readonly Product[];
  counts: readonly ClosingStockExistingCount[];
  cards: RecipeBook;
  /** The day's saved amounts (`daily_recipe_usage`). */
  saved: RecipeBook;
  isCurrentDate: boolean;
}): ClosingDayRecipes {
  if (!isCurrentDate && counts.length > 0) return { book: saved, unitCosts: {}, refreshIds: [] };

  const costById = new Map(products.map((product) => [product.id, Number(product.cost_price ?? 0)]));
  const countById = new Map(counts.map((count) => [count.product_id, count]));
  const book: Record<string, RecipeBook[string]> = {};
  const unitCosts: Record<string, number> = {};
  const refreshIds: string[] = [];
  for (const product of products) {
    // Saved today before its first purchase: the next save gives it the cost it has by now.
    const count = countById.get(product.id);
    if (product.is_ingredient && !isReadOnlyClosingStockProduct(product) && count && !(Number(count.cost_price) > 0) && Number(product.cost_price) > 0) {
      refreshIds.push(product.id);
    }
    if (product.tracks_inventory !== false) continue;
    const card = cards[product.id];
    const before = saved[product.id];
    if (isReadOnlyClosingStockProduct(product)) {
      if (before) book[product.id] = before;
      continue;
    }
    if (!card && !before) continue;
    if (card) book[product.id] = card;
    const cost = card ? recipeUnitCost(card, (id) => costById.get(id)) : costById.get(product.id) ?? 0;
    unitCosts[product.id] = cost;
    if (count && (!sameRecipe(card, before) || Math.abs(Number(count.cost_price ?? 0) - cost) > COST_TOLERANCE)) {
      refreshIds.push(product.id);
    }
  }
  return { book, unitCosts, refreshIds };
}

/**
 * The sheet with everything the tech cards decide worked out from the sales on
 * it: each carded product's cost, and each ingredient's used and closing
 * stock. Run after every change of the rows. An ingredient the sales take
 * below zero shows 0 left and is refused by `validateClosingStockRows`.
 */
export function deriveRecipeRows(rows: ClosingStockRowData[], recipes: ClosingDayRecipes | null): ClosingStockRowData[] {
  if (!recipes) return rows;
  const used = ingredientUsage(rows.map((row) => [
    row.product.id,
    normalizeStockCount(row.soldQuantity) + normalizeStockCount(row.giveawayQuantity),
  ] as const), recipes.book);
  return rows.map((row) => {
    if (isIngredientRow(row)) {
      const recipeUsed = used.get(row.product.id) ?? 0;
      const available = calculateAvailableStock(
        normalizeStockCount(row.previousStock),
        normalizeStockCount(row.addedToday),
        normalizeStockAdjustment(row.adjustmentQuantity),
      );
      return { ...row, recipeUsed, soldQuantity: '0', closingStock: String(Math.max(0, available - recipeUsed)) };
    }
    const cost = recipes.unitCosts[row.product.id];
    return cost === undefined || cost === row.product.cost_price ? row : { ...row, product: { ...row.product, cost_price: cost } };
  });
}

/** How many more units of each carded product the ingredients left on the sheet can make. */
export function unitsLeftToMake(rows: readonly ClosingStockRowData[], recipes: ClosingDayRecipes | null): ReadonlyMap<string, number> {
  const left = new Map<string, number>();
  if (!recipes) return left;
  const stock = new Map(rows.filter(isIngredientRow).map((row) => [row.product.id, normalizeStockCount(row.closingStock)]));
  for (const { product } of rows) {
    const units = unitsFromStock(recipes.book[product.id], (id) => stock.get(id));
    if (units !== null) left.set(product.id, units);
  }
  return left;
}
