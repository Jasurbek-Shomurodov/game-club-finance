import type { SupabaseClient } from '@supabase/supabase-js';
import { recipeBook, type RecipeBook } from '@/lib/calculations/recipes';
import { isMissingDatabaseColumn, isMissingDatabaseTable } from '@/lib/supabase/errors';
import { fetchAllRows } from '@/lib/supabase/pagination';
import { ingredientOpeningBeforeCounts } from '@/lib/calculations/stock';
import type { Product, ProductUnit } from '@/types';

/**
 * Tech cards and ingredients of the bar (migration 263). Every read is
 * club-scoped, and a database before 263 simply has no cards and no
 * ingredients. The one write, `set_product_recipe`, stays on Products.
 */
type RecipesDb = SupabaseClient;

/** What each ingredient is counted in, by product id; archived ones included, as old rows still name them. */
export type IngredientUnits = ReadonlyMap<string, ProductUnit>;

export const NO_INGREDIENTS: IngredientUnits = new Map();

/** The club's current tech cards. Throws on a failed read. */
export async function fetchRecipeBook(db: RecipesDb, clubId: string): Promise<RecipeBook> {
  const { data, error } = await fetchAllRows<{ product_id: string; ingredient_id: string; quantity: number }>(() => db
    .from('product_recipe_items')
    .select('product_id,ingredient_id,quantity')
    .eq('club_id', clubId)
    .order('product_id')
    .order('ingredient_id'));
  if (error && !isMissingDatabaseTable(error, 'product_recipe_items')) throw error;
  return recipeBook(error ? [] : data ?? []);
}

/** The amounts per unit a day's saved counts were worked out with. Throws on a failed read. */
export async function fetchSavedRecipeBook(db: RecipesDb, clubId: string, date: string): Promise<RecipeBook> {
  const { data, error } = await fetchAllRows<{ product_id: string; ingredient_id: string; quantity_per_unit: number }>(() => db
    .from('daily_recipe_usage')
    .select('product_id,ingredient_id,quantity_per_unit')
    .eq('club_id', clubId)
    .eq('date', date)
    .order('product_id')
    .order('ingredient_id'));
  if (error && !isMissingDatabaseTable(error, 'daily_recipe_usage')) throw error;
  return recipeBook((error ? [] : data ?? []).map((row) => ({ ...row, quantity: row.quantity_per_unit })));
}

/** The club's ingredients with their units. Throws on a failed read. */
export async function fetchIngredientUnits(db: RecipesDb, clubId: string): Promise<IngredientUnits> {
  const { data, error } = await fetchAllRows<{ id: string; unit: ProductUnit }>(() => db
    .from('products')
    .select('id,unit')
    .eq('club_id', clubId)
    .eq('is_ingredient', true)
    .order('id'));
  if (error && !isMissingDatabaseColumn(error, 'is_ingredient') && !isMissingDatabaseColumn(error, 'unit')) throw error;
  return new Map((error ? [] : data ?? []).map((row) => [row.id, row.unit]));
}

/** What the days' sales used of each ingredient, by product id. Throws on a failed read. */
export async function fetchIngredientUse(db: RecipesDb, clubId: string, { from, to }: { from: string; to: string }): Promise<ReadonlyMap<string, number>> {
  const { data, error } = await fetchAllRows<{ product_id: string; recipe_used_quantity: number }>(() => db
    .from('daily_stock_counts')
    .select('product_id,recipe_used_quantity')
    .eq('club_id', clubId)
    .gte('date', from)
    .lte('date', to)
    .gt('recipe_used_quantity', 0)
    .order('date')
    .order('product_id'));
  if (error && !isMissingDatabaseColumn(error, 'recipe_used_quantity')) throw error;
  const used = new Map<string, number>();
  for (const row of error ? [] : data ?? []) used.set(row.product_id, (used.get(row.product_id) ?? 0) + Number(row.recipe_used_quantity));
  return used;
}

/**
 * The opening stock on `date`, a past day, of the ingredients among `products`
 * that were not counted before it (`ingredientOpeningBeforeCounts`); the others
 * have theirs from the opening balances. Throws on a failed read.
 */
export async function fetchIngredientOpenings(db: RecipesDb, clubId: string, date: string, products: readonly Product[]): Promise<Record<string, number>> {
  const ingredients = products.filter((product) => product.is_ingredient);
  const ids = ingredients.map((product) => product.id);
  if (ids.length === 0) return {};
  const [counts, purchases] = await Promise.all([
    fetchAllRows<{ product_id: string; date: string; previous_stock: number }>(() => db
      .from('daily_stock_counts').select('product_id,date,previous_stock').eq('club_id', clubId).in('product_id', ids).order('date').order('product_id')),
    fetchAllRows<{ product_id: string; date: string; quantity: number }>(() => db
      .from('stock_purchases').select('product_id,date,quantity').eq('club_id', clubId).in('product_id', ids).gte('date', date).order('date').order('id')),
  ]);
  const error = counts.error ?? purchases.error;
  if (error) throw error;
  return Object.fromEntries(ingredients.flatMap((product) => {
    const opening = ingredientOpeningBeforeCounts({
      date,
      currentStock: Number(product.current_stock),
      firstCount: (counts.data ?? []).find((count) => count.product_id === product.id),
      purchases: (purchases.data ?? []).filter((purchase) => purchase.product_id === product.id),
    });
    return opening === null ? [] : [[product.id, opening] as const];
  }));
}
