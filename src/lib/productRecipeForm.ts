import { sameRecipe, type RecipeLine } from './calculations/recipes';

/** One line of the product form's tech card, as typed. */
export interface RecipeFormLine {
  /** Stable while the line is edited. */
  key: string;
  ingredientId: string;
  /** Whole amount as typed. */
  quantity: string;
}

export const recipeFormLines = (lines: readonly RecipeLine[] = []): RecipeFormLine[] => (
  lines.map((line) => ({ key: line.ingredientId, ingredientId: line.ingredientId, quantity: String(line.quantity) }))
);

const amountOf = (line: RecipeFormLine) => (/^\d+$/.test(line.quantity) ? Number(line.quantity) : 0);

/** The lines that already say what and how much. */
export function completeRecipeLines(lines: readonly RecipeFormLine[]): RecipeLine[] {
  return lines.flatMap((line) => (line.ingredientId && amountOf(line) > 0 ? [{ ingredientId: line.ingredientId, quantity: amountOf(line) }] : []));
}

export type RecipeFormError = 'incomplete' | 'duplicate';

/** Why the card cannot be saved: the rules `set_product_recipe` (263) checks again. */
export function validateRecipeForm(lines: readonly RecipeFormLine[]): RecipeFormError | null {
  const complete = completeRecipeLines(lines);
  if (complete.length !== lines.length) return 'incomplete';
  return new Set(complete.map((line) => line.ingredientId)).size === complete.length ? null : 'duplicate';
}

/** Whether the form's card differs from the saved one; an unchanged card is not sent. */
export function recipeFormChanged(lines: readonly RecipeFormLine[], saved: readonly RecipeLine[] = []): boolean {
  const complete = completeRecipeLines(lines);
  return complete.length !== lines.length || !sameRecipe(complete, saved);
}

/** `p_items` of `set_product_recipe`: the whole card; an empty one clears it. */
export const recipeRpcItems = (lines: readonly RecipeFormLine[]) => (
  completeRecipeLines(lines).map((line) => ({ ingredient_id: line.ingredientId, quantity: line.quantity }))
);
