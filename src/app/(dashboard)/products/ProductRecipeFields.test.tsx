import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/messages/en.json';
import type { Product } from '@/types';
import { ProductRecipeFields, type ProductRecipeFieldsProps } from './ProductRecipeFields';

const ingredient = (id: string, overrides: Partial<Product> = {}): Product => ({
  id, club_id: 'club-1', name: id, category: null, sale_price: 0, cost_price: 10, current_stock: 1_000, tracks_inventory: true, is_ingredient: true,
  unit: 'g', low_stock_threshold: null, is_active: true, is_deleted: false, created_at: '', updated_at: '', ...overrides,
});
const sugar = ingredient('Sugar');
const cup = ingredient('Cup', { unit: 'pcs', cost_price: 500, current_stock: 9 });
const retired = ingredient('Old syrup', { is_active: false });
const lines = [{ key: 'a', ingredientId: 'Sugar', quantity: '80' }, { key: 'b', ingredientId: 'Cup', quantity: '1' }];
const copy = en.products.recipe;

const render = (props: Partial<ProductRecipeFieldsProps> = {}) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={en}>
    <ProductRecipeFields lines={lines} ingredients={[sugar, cup, retired]} isOwner loadFailed={false} onChange={() => undefined} {...props} />
  </NextIntlClientProvider>,
).replace(/\s/g, ' ');

describe('ProductRecipeFields (PROD-R43)', () => {
  it('shows each amount in the ingredient\'s unit, the cost of one and how many the stock makes', () => {
    const html = render();
    expect(html).toContain('aria-label="Amount · Sugar"');
    expect(html).toMatch(/value="80"/);
    expect(html).toContain('1 300');
    expect(html).toContain('Stock is enough for 9.');
    // An inactive ingredient is not offered for a new line.
    expect(html).not.toContain('Old syrup');
  });

  it('is read only for anyone but the owner', () => {
    const html = render({ isOwner: false });
    expect(html).toContain(copy.ownerOnly);
    expect(html).not.toContain(copy.add);
    expect(html.match(/<(select|input)[^>]*disabled/g)).toHaveLength(4);
  });

  it('says when there is nothing to choose from, and hides a card it could not read', () => {
    expect(render({ lines: [], ingredients: [] })).toContain(copy.noIngredients);
    const failed = render({ lines: [], loadFailed: true });
    expect(failed).toContain(copy.loadFailed);
    expect(failed).not.toContain(copy.add);
  });
});
