import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import en from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import { ClosingStockIngredients } from './ClosingStockIngredients';

vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: {}, canUpload: false }) }));

const sugar = {
  product: { id: 'sugar', club_id: 'club-1', name: 'Sugar', category: null, sale_price: 0, cost_price: 12.5, current_stock: 760, tracks_inventory: true, is_ingredient: true, unit: 'g', low_stock_threshold: null, is_active: true, created_at: '', updated_at: '' },
  previousStock: '1000', addedToday: '500', adjustmentQuantity: '-20', adjustmentReason: 'shortage', closingStock: '1240', soldQuantity: '0', recipeUsed: 240,
} satisfies ClosingStockRowData;
const render = (rows: ClosingStockRowData[], isOwner = true) => renderToStaticMarkup(
  <NextIntlClientProvider locale="en" messages={en}>
    <ClosingStockIngredients rows={rows} busy={false} isOwner={isOwner} onOpenProduct={() => undefined} />
  </NextIntlClientProvider>,
).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('ClosingStockIngredients (CLS-R65)', () => {
  it('shows what was there, added, used and is left in the ingredient\'s unit, with its cost and value', () => {
    const text = render([sugar]);
    for (const figure of ['1 000 g', '500 g', '240 g', '1 240 g', '15 500']) expect(text).toContain(figure);
    expect(text).toMatch(/12[.,]5/);
    expect(text).toContain('Shortage −20');
  });

  it('keeps the write-off badge to the owner and says when the search finds none', () => {
    expect(render([sugar], false)).not.toContain('Shortage');
    expect(render([])).toContain(en.closingStock.ingredients.noMatch);
  });
});
