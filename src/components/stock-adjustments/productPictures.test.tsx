import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { ClosingStockRowData } from '@/lib/closingStock';
import type { Product } from '@/types';
import { ShortageChargeSheet } from './ShortageChargeSheet';
import { StockWriteOffModal } from './StockWriteOffModal';
import { WriteOffDetailsModal } from './WriteOffDetailsModal';

/** The product's picture in the write-off sheets (WO-R42). */
const seen = vi.hoisted(() => ({ select: null as null | { onChange: (event: { target: { value: string } }) => void }, pictures: [] as string[] }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: { cola: 'c-cola.webp' }, canUpload: false }) }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/lib/useClubQuery', () => ({ useClubQuery: (_load: unknown, initial: unknown) => ({ data: initial, loading: false, error: false }) }));
vi.mock('@/components/PresentationFoundation', async (original) => {
  const actual = await original<typeof import('@/components/PresentationFoundation')>();
  return {
    ...actual,
    // A modal draws into document.body, which a server render has not got: its body is drawn in place.
    Modal: ({ open, children }: { open: boolean; children: ReactNode }) => (open ? <div role="dialog">{children}</div> : null),
    SegmentedControl: () => null,
    Textarea: () => null,
    Select: (props: { onChange: (event: { target: { value: string } }) => void }) => { seen.select = props; return null; },
    ProductImage: (props: Parameters<typeof actual.ProductImage>[0]) => { seen.pictures.push(props.name); return <actual.ProductImage {...props} />; },
  };
});

const wrap = (node: ReactNode) => (
  <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent">{node}</NextIntlClientProvider>
  </AppLocaleContext.Provider>
);
const nothing = () => undefined;

function row(id: string, name: string, category: string | null, adjustment = '0'): ClosingStockRowData {
  return {
    product: {
      id, club_id: 'club-1', name, category, sale_price: 12_000, cost_price: 7_500, current_stock: 70,
      tracks_inventory: true, low_stock_threshold: null, sort_order: null, is_active: true, is_deleted: false, created_at: '', updated_at: '',
    } as Product,
    previousStock: '60', addedToday: '0', closingStock: '50', soldQuantity: '5',
    adjustmentQuantity: adjustment, adjustmentReason: adjustment === '0' ? '' : 'shortage', giveawayQuantity: '0', promotionId: null,
  };
}
const rows = [row('cola', 'Cola', null), row('xyz', 'Xyz', 'Шоколад и батончики', '-2')];
const recordModal = <StockWriteOffModal open clubId="club-1" date="2026-12-20" today="2026-12-20" rows={rows} saving={false} canChangeRecorded showCost countsSales onClose={nothing} onSave={async () => null} />;

/** Just enough of a document for React DOM to place the modal's plain boxes. */
class FakeNode {
  nodeType = 1;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  textContent = '';
  style = { setProperty() {} };
  constructor(public tagName: string, public ownerDocument: unknown) {}
  get nodeName() { return this.tagName; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  removeEventListener() {}
  appendChild(child: unknown) { return child; }
  insertBefore(child: unknown) { return child; }
  removeChild(child: unknown) { return child; }
}
const fakeDocument = {
  nodeType: 9,
  activeElement: null,
  addEventListener() {},
  removeEventListener() {},
  createElement: (tag: string): FakeNode => new FakeNode(tag.toUpperCase(), fakeDocument),
  createElementNS: (_ns: string, tag: string): FakeNode => new FakeNode(tag, fakeDocument),
  createTextNode: (): FakeNode => new FakeNode('#text', fakeDocument),
};

describe('product pictures in the write-off sheets', () => {
  beforeEach(() => { Object.assign(seen, { select: null, pictures: [] }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('heads an adjustment\'s details with the product\'s picture, or the plain tile when it has no name', () => {
    const entry = { date: '2026-12-20', productId: 'cola', productName: 'Cola', kind: 'shortage' as const, note: '', quantity: 2, cost: 15_000 };
    expect(renderToStaticMarkup(wrap(<WriteOffDetailsModal entry={entry} onClose={nothing} />))).toContain('c-cola.webp');
    const unnamed = renderToStaticMarkup(wrap(<WriteOffDetailsModal entry={{ ...entry, productName: '' }} onClose={nothing} />));
    expect(unnamed).toContain('data-product-image="other"');
    expect(unnamed).toContain('Unknown product');
  });

  it('titles the details and names the charge lines in the app\'s language', () => {
    const productNames = { name_uz: null, name_ru: null, name_en: 'Coke' };
    const entry = { date: '2026-12-20', productId: 'cola', productName: 'Cola', productNames, kind: 'shortage' as const, note: '', quantity: 2, cost: 15_000 };
    const details = renderToStaticMarkup(wrap(<WriteOffDetailsModal entry={entry} onClose={nothing} />));
    expect(details).toContain('>Coke<');
    // The picture still goes by the main name.
    expect(details).toContain('c-cola.webp');
    const line = { date: '2026-12-20', productId: 'cola', productName: 'Cola', productNames, units: 2, salePrice: 12_000, costPrice: 7_500 };
    expect(renderToStaticMarkup(wrap(<ShortageChargeSheet open clubId="club-1" today="2026-12-24" lines={[line]} onClose={nothing} onCharged={nothing} />))).toContain('>Coke<');
  });

  it('shows a picture on each of today\'s recorded adjustments in the record modal', () => {
    expect(renderToStaticMarkup(wrap(recordModal))).toContain('data-product-image="chocolate"');
    // Nothing is chosen yet, so only the recorded one has a picture.
    expect(seen.pictures).toEqual(['Xyz']);
  });

  it('shows the chosen product\'s picture beside the product select', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('window', { HTMLIFrameElement: class {}, event: undefined, document: fakeDocument, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout });
    vi.stubGlobal('document', fakeDocument);
    const root = createRoot(new FakeNode('DIV', fakeDocument) as unknown as Element);
    await act(async () => root.render(wrap(recordModal)));
    expect(seen.pictures).not.toContain('Cola');
    act(() => seen.select?.onChange({ target: { value: 'cola' } }));
    expect(seen.pictures).toContain('Cola');
    act(() => root.unmount());
  });

  it('shows a picture on each line of the charge sheet', () => {
    const line = { date: '2026-12-20', units: 2, salePrice: 12_000, costPrice: 7_500 };
    const html = renderToStaticMarkup(wrap(
      <ShortageChargeSheet
        open
        clubId="club-1"
        today="2026-12-24"
        lines={[{ ...line, productId: 'cola', productName: 'Cola' }, { ...line, productId: 'xyz', productName: 'Xyz', productCategory: 'Шоколад и батончики' }, { ...line, productId: 'gone', productName: '' }]}
        onClose={nothing}
        onCharged={nothing}
      />,
    ));
    expect(html).toContain('c-cola.webp');
    expect(html).toContain('data-product-image="chocolate"');
    expect(html).toContain('Unknown product');
  });
});
