'use client';

import { useCallback } from 'react';
import type { RecipeBook } from '@/lib/calculations/recipes';
import { fetchIngredientUnits, fetchIngredientUse, fetchRecipeBook, NO_INGREDIENTS, type IngredientUnits } from '@/lib/repositories/recipes';
import { createClient } from '@/lib/supabase/client';
import { useClubQuery } from '@/lib/useClubQuery';
import type { Product } from '@/types';

const NO_RECIPES: RecipeBook = {};
const NO_USE: ReadonlyMap<string, number> = new Map();

/**
 * The club's ingredients (migration 263) with what each is counted in, for a
 * list whose rows name a product by id. A failed read shows pieces, as before.
 */
export function useIngredientUnits(clubId: string | null): IngredientUnits {
  const load = useCallback(() => fetchIngredientUnits(createClient(), clubId ?? ''), [clubId]);
  return useClubQuery(clubId ? load : null, NO_INGREDIENTS).data;
}

/** The club's tech cards; a catalog with no ingredient reads nothing. */
export function useRecipes(clubId: string | null, products: readonly Product[]) {
  const hasIngredients = products.some((product) => product.is_ingredient);
  const load = useCallback(() => fetchRecipeBook(createClient(), clubId ?? ''), [clubId]);
  return useClubQuery(clubId && hasIngredients ? load : null, NO_RECIPES);
}

/** What the days' sales used of each ingredient, for its pace; a catalog with no ingredient reads nothing. */
export function useIngredientUse(clubId: string | null, products: readonly Product[], from: string, to: string): ReadonlyMap<string, number> {
  const hasIngredients = products.some((product) => product.is_ingredient);
  const load = useCallback(() => fetchIngredientUse(createClient(), clubId ?? '', { from, to }), [clubId, from, to]);
  return useClubQuery(clubId && hasIngredients ? load : null, NO_USE).data;
}
