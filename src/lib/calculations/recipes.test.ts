import { describe, expect, it } from 'vitest';
import { ingredientUsage, recipeBook, recipeUnitCost, sameRecipe, unitsFromStock, withRecipeCosts } from './recipes';

const mac = [{ ingredientId: 'sugar', quantity: 80 }, { ingredientId: 'cup', quantity: 1 }];
const book = { mac, sachet: [{ ingredientId: 'cup', quantity: 1 }] };

describe('tech cards (263)', () => {
  it('costs a unit by its ingredients, fractions kept, an unknown cost adding nothing', () => {
    expect(recipeUnitCost(mac, (id) => ({ sugar: 12.5, cup: 500 })[id])).toBe(1500);
    expect(recipeUnitCost(mac, () => undefined)).toBe(0);
  });

  it('adds up what every product used, products without a card using nothing', () => {
    const used = ingredientUsage([['mac', 3], ['sachet', 2], ['cola', 9]], book);
    expect(Object.fromEntries(used)).toEqual({ sugar: 240, cup: 5 });
  });

  it('makes as many units as the scarcest ingredient allows', () => {
    expect(unitsFromStock(mac, (id) => ({ sugar: 250, cup: 90 })[id])).toBe(3);
    expect(unitsFromStock(mac, (id) => ({ sugar: 250 })[id])).toBe(0);
    expect(unitsFromStock([], () => 5)).toBeNull();
    expect(unitsFromStock(undefined, () => 5)).toBeNull();
  });

  it('compares cards whatever their order', () => {
    expect(sameRecipe(mac, [...mac].reverse())).toBe(true);
    expect(sameRecipe(mac, [mac[0]])).toBe(false);
    expect(sameRecipe(mac, [{ ...mac[0], quantity: 81 }, mac[1]])).toBe(false);
    expect(sameRecipe(undefined, [])).toBe(true);
  });

  it('groups the rows by product and gives a carded product its cost', () => {
    const rows = [{ product_id: 'mac', ingredient_id: 'sugar', quantity: '80' }, { product_id: 'mac', ingredient_id: 'cup', quantity: 1 }];
    expect(recipeBook(rows)).toEqual({ mac });
    const products = [{ id: 'mac', cost_price: 7 }, { id: 'sugar', cost_price: 10 }, { id: 'cup', cost_price: 500 }];
    expect(withRecipeCosts(products, { mac }).map((product) => product.cost_price)).toEqual([1300, 10, 500]);
  });
});
