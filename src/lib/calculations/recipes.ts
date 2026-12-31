/**
 * Tech cards of made-to-order bar products (migration 263): what one unit
 * takes of each ingredient, in the ingredient's own unit. The database works
 * the same figures out when a day is saved (`save_closing_stock_counts`):
 *
 *   used(ingredient)    = sum over products of amount per unit x (sold + giveaway)
 *   cost price(product) = sum(amount per unit x the ingredient's average cost)
 *
 * so what was used is charged once, on the product that used it.
 */
export interface RecipeLine {
  ingredientId: string;
  /** Whole amount one unit of the product takes. */
  quantity: number;
}

/** Tech cards by product id. */
export type RecipeBook = Readonly<Record<string, readonly RecipeLine[]>>;

/** What one unit of a product costs by its card; an ingredient with no known cost adds nothing. */
export function recipeUnitCost(lines: readonly RecipeLine[], costOf: (ingredientId: string) => number | undefined): number {
  return lines.reduce((sum, line) => sum + line.quantity * (Number(costOf(line.ingredientId)) || 0), 0);
}

/** What the units that left (sold and given away) used of each ingredient. */
export function ingredientUsage(units: Iterable<readonly [productId: string, units: number]>, book: RecipeBook): Map<string, number> {
  const used = new Map<string, number>();
  for (const [productId, count] of units) {
    for (const line of book[productId] ?? []) {
      used.set(line.ingredientId, (used.get(line.ingredientId) ?? 0) + line.quantity * count);
    }
  }
  return used;
}

/** Whole units the ingredients left can still make; null without a card. */
export function unitsFromStock(lines: readonly RecipeLine[] | undefined, stockOf: (ingredientId: string) => number | undefined): number | null {
  if (!lines?.length) return null;
  return Math.max(0, Math.min(...lines.map((line) => Math.floor((Number(stockOf(line.ingredientId)) || 0) / line.quantity))));
}

/** Whether two cards take the same amounts of the same ingredients, in any order. */
export function sameRecipe(a: readonly RecipeLine[] = [], b: readonly RecipeLine[] = []): boolean {
  const amounts = new Map(b.map((line) => [line.ingredientId, line.quantity]));
  return a.length === b.length && a.every((line) => amounts.get(line.ingredientId) === line.quantity);
}

/** Rows of `product_recipe_items` or `daily_recipe_usage` as cards by product. */
export function recipeBook(rows: ReadonlyArray<{ product_id: string; ingredient_id: string; quantity: number | string }>): RecipeBook {
  const book: Record<string, RecipeLine[]> = {};
  for (const row of rows) (book[row.product_id] ??= []).push({ ingredientId: row.ingredient_id, quantity: Number(row.quantity) });
  return book;
}

/** The products with the cost a card gives them in place of the catalog's; the others as they are. */
export function withRecipeCosts<T extends { id: string; cost_price: number }>(products: T[], book: RecipeBook): T[] {
  const costs = new Map(products.map((product) => [product.id, product.cost_price]));
  return products.map((product) => {
    const lines = book[product.id];
    return lines?.length ? { ...product, cost_price: recipeUnitCost(lines, (id) => costs.get(id)) } : product;
  });
}
