import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchIngredientUnits, fetchIngredientUse, fetchRecipeBook, fetchSavedRecipeBook } from './recipes';

type Call = [string, unknown[]];
function fakeDb(answer: { data: unknown; error: unknown }) {
  const reads: { table: string; calls: Call[] }[] = [];
  const db = {
    from: (table: string) => {
      const read = { table, calls: [] as Call[] };
      reads.push(read);
      const chain: Record<string, unknown> = {};
      for (const method of ['select', 'eq', 'gt', 'gte', 'lte', 'order']) chain[method] = (...args: unknown[]) => { read.calls.push([method, args]); return chain; };
      chain.range = async () => answer;
      return chain;
    },
  } as unknown as SupabaseClient;
  return { db, reads };
}
const days = { from: '2026-12-01', to: '2026-12-29' };
const reads = [
  ['fetchRecipeBook', (db: SupabaseClient) => fetchRecipeBook(db, 'club-1'), 'product_recipe_items', { code: 'PGRST205', message: "Could not find the table 'public.product_recipe_items'" }],
  ['fetchSavedRecipeBook', (db: SupabaseClient) => fetchSavedRecipeBook(db, 'club-1', '2026-12-29'), 'daily_recipe_usage', { code: '42P01', message: 'relation "public.daily_recipe_usage" does not exist' }],
  ['fetchIngredientUnits', (db: SupabaseClient) => fetchIngredientUnits(db, 'club-1'), 'products', { code: '42703', message: 'column products.unit does not exist' }],
  ['fetchIngredientUse', (db: SupabaseClient) => fetchIngredientUse(db, 'club-1', days), 'daily_stock_counts', { code: '42703', message: 'column daily_stock_counts.recipe_used_quantity does not exist' }],
] as const;

describe('tech card reads (263)', () => {
  it.each(reads)('%s is scoped to the club, empty before 263 and throws any other failure', async (_name, read, table, missing) => {
    const scoped = fakeDb({ data: [], error: null });
    await read(scoped.db);
    expect(scoped.reads).toHaveLength(1);
    expect(scoped.reads[0].table).toBe(table);
    expect(scoped.reads[0].calls).toContainEqual(['eq', ['club_id', 'club-1']]);

    const old = await read(fakeDb({ data: null, error: missing }).db);
    expect(old instanceof Map ? old.size : Object.keys(old).length).toBe(0);
    const denied = { code: '42501', message: 'permission denied' };
    await expect(read(fakeDb({ data: null, error: denied }).db)).rejects.toBe(denied);
  });

  it('give the cards by product, the units by ingredient and the use summed over the days', async () => {
    await expect(fetchRecipeBook(fakeDb({ data: [{ product_id: 'mac', ingredient_id: 'sugar', quantity: 80 }], error: null }).db, 'c')).resolves.toEqual({ mac: [{ ingredientId: 'sugar', quantity: 80 }] });
    await expect(fetchSavedRecipeBook(fakeDb({ data: [{ product_id: 'mac', ingredient_id: 'sugar', quantity_per_unit: 70 }], error: null }).db, 'c', 'd')).resolves.toEqual({ mac: [{ ingredientId: 'sugar', quantity: 70 }] });
    expect([...await fetchIngredientUnits(fakeDb({ data: [{ id: 'sugar', unit: 'g' }], error: null }).db, 'c')]).toEqual([['sugar', 'g']]);
    const used = fakeDb({ data: [{ product_id: 'sugar', recipe_used_quantity: 80 }, { product_id: 'sugar', recipe_used_quantity: 160 }], error: null });
    expect([...await fetchIngredientUse(used.db, 'c', days)]).toEqual([['sugar', 240]]);
  });
});
