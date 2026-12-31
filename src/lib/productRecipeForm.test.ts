import { describe, expect, it } from 'vitest';
import { completeRecipeLines, recipeFormChanged, recipeFormLines, recipeRpcItems, validateRecipeForm } from './productRecipeForm';

const saved = [{ ingredientId: 'sugar', quantity: 80 }, { ingredientId: 'cup', quantity: 1 }];
const line = (ingredientId: string, quantity: string) => ({ key: `${ingredientId}-${quantity}`, ingredientId, quantity });

describe('the tech card in the product form (263)', () => {
  it('opens as saved and is then not sent', () => {
    const lines = recipeFormLines(saved);
    expect(completeRecipeLines(lines)).toEqual(saved);
    expect(recipeFormChanged(lines, saved)).toBe(false);
    expect(recipeFormChanged([...lines].reverse(), saved)).toBe(false);
    expect(recipeFormLines()).toEqual([]);
  });

  it('sends the whole card once an amount or a line changed, an emptied one as an empty list', () => {
    const lines = [line('sugar', '90'), line('cup', '1')];
    expect(recipeFormChanged(lines, saved)).toBe(true);
    expect(recipeRpcItems(lines)).toEqual([{ ingredient_id: 'sugar', quantity: 90 }, { ingredient_id: 'cup', quantity: 1 }]);
    expect(recipeFormChanged([], saved)).toBe(true);
    expect(validateRecipeForm([])).toBeNull();
    expect(recipeRpcItems([])).toEqual([]);
  });

  it('refuses a line with no ingredient or no whole amount, and an ingredient twice', () => {
    for (const wrong of [line('', '5'), line('sugar', ''), line('sugar', '0'), line('sugar', '1.5')]) {
      expect(validateRecipeForm([wrong])).toBe('incomplete');
      expect(recipeFormChanged([wrong], [])).toBe(true);
    }
    expect(validateRecipeForm([line('sugar', '5'), line('sugar', '6')])).toBe('duplicate');
  });
});
