import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ProductNameCell } from './ProductNameCell';

vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: { 'house lemonade': 'c-lemonade.webp' }, canUpload: false }) }));

describe('ProductNameCell', () => {
  it('shows the product\'s picture, an uploaded one included, beside its name', () => {
    const html = renderToStaticMarkup(<ProductNameCell name="House Lemonade" />);
    expect(html).toContain('src="/api/bar-product-images/c-lemonade.webp"');
    expect(html).toContain('h-8 w-8');
    expect(html).toContain('>House Lemonade</span>');
  });

  it('draws the tile of the category for a product without a picture', () => {
    expect(renderToStaticMarkup(<ProductNameCell name="Xyz" category="Шоколад и батончики" />)).toContain('data-product-image="chocolate"');
  });

  it('shows the plain tile and the fallback for a product without a name', () => {
    const html = renderToStaticMarkup(<ProductNameCell name="" fallback="Unknown product" />);
    expect(html).toContain('data-product-image="other"');
    expect(html).toContain('>Unknown product</span>');
  });
});
