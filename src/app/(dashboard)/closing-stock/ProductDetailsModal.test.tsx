import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { Product } from '@/types';
import { ProductDetailsModal } from './ProductDetailsModal';

const uploads = vi.hoisted(() => ({ items: {} as Record<string, string>, canUpload: true as boolean | null }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => uploads, uploadProductPicture: vi.fn() }));
// A modal draws into document.body, which a server render has not got: its title and body are drawn in place.
vi.mock('@/components/PresentationFoundation', async (original) => ({
  ...await original<typeof import('@/components/PresentationFoundation')>(),
  Modal: ({ open, title, children }: { open: boolean; title?: ReactNode; children: ReactNode }) => (
    open ? <div role="dialog"><h2>{title}</h2>{children}</div> : null
  ),
}));

const copy = messages.products.picture;

function row(product: Partial<Product> = {}, overrides: Partial<ClosingStockRowData> = {}): ClosingStockRowData {
  return {
    product: {
      id: 'stakan', club_id: 'club-1', name: 'Stakan', category: 'Прочее', sale_price: 12_000, cost_price: 7_500, current_stock: 70,
      tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '',
      ...product,
    },
    previousStock: '60', addedToday: '10', closingStock: '1065', soldQuantity: '5',
    adjustmentQuantity: '0', adjustmentReason: '', giveawayQuantity: '0', promotionId: null,
    ...overrides,
  };
}

function render(shown: ClosingStockRowData | null, access: { isOwner?: boolean; canOpenProducts?: boolean } = {}, locale = 'en') {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <ProductDetailsModal
        row={shown}
        isOwner={access.isOwner ?? true}
        canOpenProducts={access.canOpenProducts ?? true}
        onClose={() => undefined}
        onPictureUpload={() => undefined}
        onPictureResult={() => undefined}
      />
    </NextIntlClientProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('ProductDetailsModal', () => {
  beforeEach(() => { Object.assign(uploads, { items: {}, canUpload: true }); });

  it('is closed without a product', () => {
    expect(render(null)).toBe('');
  });

  it('shows the picture, name, category, sale price and the count on the sheet, not the stored stock', () => {
    const html = render(row());
    expect(html).toContain('data-product-image=');
    expect(html).toContain('<h2>Stakan</h2>');
    expect(text(html)).toContain('Category Прочее');
    expect(text(html)).toContain('Sale Price 12 000 UZS');
    expect(text(html)).toContain('Left 1 065 pcs');
  });

  it('is titled in the app\'s language and keeps the picture of the main name', () => {
    uploads.items = { stakan: 'c-1.webp' };
    const html = render(row({ name_uz: 'Stakan (uz)', name_ru: 'Стакан' }), { isOwner: false }, 'ru');
    expect(html).toContain('<h2>Стакан</h2>');
    expect(html).toContain('c-1.webp');
  });

  it('shows no number for a blank count or a made-to-order product, and names a missing category', () => {
    expect(text(render(row({}, { closingStock: ' ' })))).toContain('Left —');
    expect(text(render(row({ tracks_inventory: false })))).toContain('Left Made to order');
    expect(text(render(row({ category: null })))).toContain('Category Uncategorized');
  });

  it('offers the picture button to the owner only, off with the reason while uploads are not set up', () => {
    expect(render(row())).toContain(copy.add);
    uploads.items = { stakan: 'c-1.webp' };
    expect(render(row())).toContain(copy.change);
    const member = render(row(), { isOwner: false });
    expect(member).toContain('/api/bar-product-images/c-1.webp');
    expect(member).not.toContain('type="file"');
    expect(member).not.toContain('<button');
    // An archived product keeps its picture, as on Products.
    expect(render(row({ is_deleted: true }))).not.toContain('type="file"');
    uploads.canUpload = false;
    expect(render(row())).toContain(copy.notConfigured);
  });

  it('links to Products only for a member who may open it', () => {
    expect(render(row())).toMatch(/<a [^>]*href="\/products"[^>]*>Open in Products/);
    expect(render(row(), { canOpenProducts: false })).not.toContain('/products"');
  });
});
