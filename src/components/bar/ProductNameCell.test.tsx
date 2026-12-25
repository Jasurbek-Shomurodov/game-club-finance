import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { ProductNameCell } from './ProductNameCell';

vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: { 'house lemonade': 'c-lemonade.webp' }, canUpload: false }) }));

const render = (node: ReactNode, locale = 'en') => renderToStaticMarkup(<NextIntlClientProvider locale={locale} messages={{}}>{node}</NextIntlClientProvider>);

describe('ProductNameCell', () => {
  it('shows the product\'s picture, an uploaded one included, beside its name', () => {
    const html = render(<ProductNameCell name="House Lemonade" />);
    expect(html).toContain('src="/api/bar-product-images/c-lemonade.webp"');
    expect(html).toContain('h-8 w-8');
    expect(html).toContain('>House Lemonade</span>');
  });

  it('draws the tile of the category for a product without a picture', () => {
    expect(render(<ProductNameCell name="Xyz" category="Шоколад и батончики" />)).toContain('data-product-image="chocolate"');
  });

  it('shows the plain tile and the fallback for a product without a name', () => {
    const html = render(<ProductNameCell name="" fallback="Unknown product" />);
    expect(html).toContain('data-product-image="other"');
    expect(html).toContain('>Unknown product</span>');
  });

  it('shows the name of the app\'s language and keeps the picture of the main name', () => {
    const names = { name_uz: 'Uy limonadi', name_ru: ' ', name_en: null };
    const uz = render(<ProductNameCell name="House Lemonade" names={names} />, 'uz');
    expect(uz).toContain('>Uy limonadi</span>');
    expect(uz).toContain('c-lemonade.webp');
    expect(render(<ProductNameCell name="House Lemonade" names={names} />, 'ru')).toContain('>House Lemonade</span>');
  });
});
