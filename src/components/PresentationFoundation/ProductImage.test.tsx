import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PRODUCT_ART_KINDS } from '@/lib/productImages';

// The library starts empty, so the test brings one picture of its own.
vi.mock('@/lib/productImages', async (original) => {
  const actual = await original<typeof import('@/lib/productImages')>();
  const files = { 'coca-cola 0.5': 'coca-cola-05.webp' };
  return {
    ...actual,
    productImageSrc: (name: string, overrides?: Record<string, string>) => actual.productImageSrc(name, overrides, files),
  };
});
const uploads = vi.hoisted(() => ({ items: {} as Record<string, string> }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: uploads.items, canUpload: false }) }));

import { ProductImage, ProductImageSkeleton } from './ProductImage';

describe('ProductImage', () => {
  it('shows the picture when the library has one, lazily and with an empty alt', () => {
    const html = renderToStaticMarkup(<ProductImage name="COCA-COLA 0,5" category="Газировка и соки" />);
    expect(html).toContain('<img');
    expect(html).toContain('src="/api/bar-product-images/coca-cola-05.webp"');
    expect(html).toContain('alt=""');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('object-contain');
    expect(html).toContain('data-product-image="picture"');
    expect(html).not.toContain('<svg');
  });

  it('shows an uploaded picture over the library one and in place of the drawn tile', () => {
    uploads.items = { 'coca-cola 0.5': 'c-cola.webp', 'fanta 0.5': 'c-fanta.webp' };
    try {
      expect(renderToStaticMarkup(<ProductImage name="COCA-COLA 0,5" />)).toContain('src="/api/bar-product-images/c-cola.webp"');
      expect(renderToStaticMarkup(<ProductImage name="Fanta 0.5" />)).toContain('src="/api/bar-product-images/c-fanta.webp"');
    } finally {
      uploads.items = {};
    }
  });

  it('draws the tile of the product kind when the library has no picture', () => {
    const html = renderToStaticMarkup(<ProductImage name="Fanta 0.5" category="Газировка и соки" />);
    expect(html).not.toContain('<img');
    expect(html).toContain('<svg');
    expect(html).toContain('data-product-image="soda"');
  });

  it('picks the tile from the category, then the name, then the plain box', () => {
    const kindOf = (name: string, category?: string) => (
      renderToStaticMarkup(<ProductImage name={name} category={category} />).match(/data-product-image="([^"]+)"/)?.[1]
    );
    expect(kindOf('Hydrolife 0.5', 'Вода')).toBe('water');
    expect(kindOf('Курт', 'Курт')).toBe('qurt');
    expect(kindOf('Elzar микс', 'Орехи и семечки')).toBe('nuts');
    expect(kindOf('Orbit', 'Жвачка и конфеты')).toBe('gum');
    expect(kindOf('Red Bull 0.25')).toBe('energy');
    expect(kindOf('Стакан', 'Прочее')).toBe('other');
  });

  it('has a drawing for every kind, in one colour and its wash', () => {
    const drawings = new Set<string>();
    for (const kind of PRODUCT_ART_KINDS) {
      // A name only the mock's library would know is never a picture; the category names the kind.
      const html = renderToStaticMarkup(<ProductImage name="x" category={CATEGORY_OF[kind]} />);
      expect(html, kind).toContain(`data-product-image="${kind}"`);
      const svg = html.match(/<svg[\s\S]*<\/svg>/)?.[0] ?? '';
      expect(svg, kind).toContain('stroke="currentColor"');
      expect(svg, kind).toContain('fill="currentColor"');
      // No colour of its own: nothing but currentColor and "none".
      expect(svg, kind).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
      expect(svg.match(/(?:fill|stroke)="([^"]+)"/g)?.every((attr) => /"(currentColor|none)"/.test(attr)), kind).toBe(true);
      drawings.add(svg);
    }
    expect(drawings.size).toBe(PRODUCT_ART_KINDS.length);
  });

  it('is decorative and neutral, in the size asked for', () => {
    const small = renderToStaticMarkup(<ProductImage name="Fanta" size="sm" />);
    expect(small).toMatch(/^<span aria-hidden="true"/);
    expect(small).toContain('h-8 w-8');
    expect(small).toContain('bg-gray-100 text-gray-500');
    expect(renderToStaticMarkup(<ProductImage name="Fanta" />)).toContain('h-10 w-10');
    expect(renderToStaticMarkup(<ProductImage name="Fanta" size="lg" />)).toContain('h-12 w-12');
    const fill = renderToStaticMarkup(<ProductImage name="Fanta" size="fill" />);
    expect(fill).toContain('aspect-square');
    expect(fill).toContain('w-full');
  });
});

describe('ProductImageSkeleton', () => {
  it('shimmers in the footprint of the picture', () => {
    const html = renderToStaticMarkup(<ProductImageSkeleton size="fill" />);
    expect(html).toContain('class="skeleton ');
    expect(html).toContain('aspect-square');
    expect(renderToStaticMarkup(<ProductImageSkeleton size="sm" />)).toContain('h-8 w-8');
  });
});

const CATEGORY_OF: Record<(typeof PRODUCT_ART_KINDS)[number], string> = {
  water: 'Вода',
  soda: 'Газировка',
  juice: 'Соки',
  energy: 'Энергетики',
  coffee: 'Кофе и чай',
  chips: 'Чипсы и сухарики',
  nuts: 'Орехи и семечки',
  chocolate: 'Шоколад и батончики',
  candy: 'Конфеты',
  gum: 'Жвачка',
  pastry: 'Выпечка и сладости',
  hotFood: 'Горячая еда',
  dairy: 'Молочное',
  qurt: 'Курт',
  other: 'Прочее',
};
