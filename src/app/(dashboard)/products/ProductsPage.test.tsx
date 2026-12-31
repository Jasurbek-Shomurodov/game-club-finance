import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';

/**
 * Who may add a product (PROD-R38) and what the search finds (PROD-R11). The page is drawn once on the server with
 * the catalog the test gives it; the add form is read from the props the page
 * hands its modal, since the repo has no DOM test environment.
 */
const page = vi.hoisted(() => ({
  role: 'owner',
  products: [] as unknown[],
  loading: false,
  form: null as unknown,
  inserts: [] as unknown[],
  search: '',
}));

vi.mock('@/components/layout/DashboardShell', () => ({
  useClub: () => ({ selectedClubId: 'club-1', role: page.role, featureAccess: null, businessDayStartHour: 0 }),
}));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => undefined }));
vi.mock('@/components/ExportButton', () => ({ ExportButton: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined, back: () => undefined }) }));
// A search handed over by the command palette is how a server-drawn page gets one.
vi.mock('@/lib/quickActions', async (original) => ({
  ...await original<typeof import('@/lib/quickActions')>(),
  usePageSearch: (_target: string, apply: (text: string) => void) => {
    const text = page.search;
    page.search = '';
    if (text) apply(text);
  },
}));
vi.mock('@/lib/activityNotices', () => ({ announceActivity: () => undefined }));
vi.mock('@/lib/useClubQuery', () => ({
  // The catalog and the sales read are told apart by the reader each one calls; sales stay empty.
  useClubQuery: (load: unknown, initial: unknown) => {
    const catalog = String(load).includes('fetchProductsOrdered');
    return { data: catalog ? page.products : initial, setData: () => undefined, loading: catalog && page.loading, refreshing: false, error: false, reload: async () => undefined };
  },
}));
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ from: () => ({ insert: (row: unknown) => { page.inserts.push(row); return { select: async () => ({ data: [{ id: 'new' }], error: null }) }; } }) }),
}));
// The blank form would stop at its missing name before the role is what decides.
vi.mock('@/lib/productWrites', async (original) => ({
  ...await original<typeof import('@/lib/productWrites')>(),
  validateProductForm: () => null,
}));
vi.mock('@/components/PresentationFoundation', async (original) => ({
  ...await original<typeof import('@/components/PresentationFoundation')>(),
  Modal: ({ title, children }: { title: ReactNode; children: ReactNode }) => {
    if (title === messages.products.addProduct) page.form = children;
    return null;
  },
}));

import ProductsPage from './ProductsPage';

const cola = {
  id: 'cola', club_id: 'club-1', name: 'Coca-Cola', category: null, sale_price: 12_000, cost_price: 7_500, current_stock: 65, tracks_inventory: true,
  low_stock_threshold: null, sort_order: 1, is_active: true, is_deleted: false, created_at: '', updated_at: '',
};
const ADD = messages.products.addProduct;
const NOTE = messages.products.ownerOnlyAdd;
const saveNewProduct = () => (page.form as ReactElement<{ onSubmit: () => Promise<void> }>).props.onSubmit();
const count = (html: string, text: string) => html.split(text).length - 1;

function open(role: string, products: unknown[], locale: 'en' | 'ru' = 'en') {
  page.role = role;
  page.products = products;
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale, setLocale: () => undefined }}>
      <NextIntlClientProvider locale={locale} messages={messages}><ProductsPage /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

beforeEach(() => {
  page.loading = false;
  page.form = null;
  page.inserts = [];
  page.search = '';
});

describe('adding a product (PROD-R38)', () => {
  it('offers the owner the button in the header, and in the empty state too', () => {
    const filled = open('owner', [cola]);
    expect(count(filled, ADD)).toBe(1);
    expect(filled).not.toContain(NOTE);

    const empty = open('owner', []);
    expect(count(empty, ADD)).toBe(2);
    expect(empty).toContain(messages.products.emptyBody);
    expect(empty).not.toContain(NOTE);
  });

  it('tells an admin once to ask the owner, with no button, and keeps editing', () => {
    const filled = open('admin', [cola]);
    expect(filled).not.toContain(ADD);
    expect(count(filled, NOTE)).toBe(1);
    expect(filled).toContain(messages.products.reorder);

    const empty = open('admin', []);
    expect(empty).not.toContain(ADD);
    expect(empty).not.toContain(messages.products.emptyBody);
    expect(count(empty, NOTE)).toBe(1);
  });

  it('shows an admin the note while the catalog loads, so the list does not jump', () => {
    page.loading = true;
    expect(count(open('admin', []), NOTE)).toBe(1);
  });

  it('shows a viewer neither', () => {
    for (const products of [[cola], []]) {
      const html = open('viewer', products);
      expect(html).not.toContain(ADD);
      expect(html).not.toContain(NOTE);
    }
  });

  it('refuses to save a new product for anyone but the owner', async () => {
    for (const role of ['admin', 'viewer']) {
      open(role, [cola]);
      await saveNewProduct();
      expect(page.inserts).toEqual([]);
    }

    open('owner', [cola]);
    await saveNewProduct();
    expect(page.inserts).toEqual([expect.objectContaining({ club_id: 'club-1', sort_order: 2 })]);
  });
});

describe('searching the catalog (PROD-R11)', () => {
  const catalog = [
    { ...cola, id: 'cola', name: 'Coca cola 0,5' },
    { ...cola, id: 'cola-can', name: 'Кола ЖБ' },
    { ...cola, id: 'water', name: 'Газированный 0.5', category: 'Напитки' },
  ];
  const found = (search: string) => {
    page.search = search;
    const html = open('viewer', catalog);
    return catalog.map((product) => product.name).filter((name) => html.includes(name));
  };

  it('finds a product by its name or category in any language', () => {
    expect(found('')).toEqual(['Coca cola 0,5', 'Кола ЖБ', 'Газированный 0.5']);
    for (const search of ['kola', 'кола', 'coca']) expect(found(search)).toEqual(['Coca cola 0,5', 'Кола ЖБ']);
    for (const search of ['suv', 'water', 'napitki']) expect(found(search)).toEqual(['Газированный 0.5']);
    expect(found('fanta')).toEqual([]);
  });
});

describe('names per language and the search bar (PROD-R39 to PROD-R41)', () => {
  const catalog = [
    { ...cola, id: 'rusk', name: 'Snack 5', name_uz: null, name_ru: 'Сухарики', name_en: null },
    { ...cola, id: 'cola', name: 'Coca cola 0,5' },
  ];
  const searched = (search: string, locale: 'en' | 'ru' = 'en') => {
    page.search = search;
    return open('viewer', catalog, locale);
  };

  it('lists each product by its name in the app\'s language, or its main name', () => {
    const ru = open('viewer', catalog, 'ru');
    expect(ru).toContain('Сухарики');
    expect(ru).not.toContain('Snack 5<');
    expect(ru).toContain('Coca cola 0,5');
    expect(open('viewer', catalog)).toContain('Snack 5');
  });

  it('finds a product by a name of another language and says which', () => {
    const html = searched('сухар');
    expect(html).toContain('Snack 5');
    expect(html).toContain('also: Сухарики');
    expect(html).not.toContain('Coca cola 0,5');
    expect(searched('сухар', 'ru')).not.toContain('also:');
  });

  it('counts the matches beside the box while there is a query', () => {
    expect(searched('сухар')).toContain('>1 of 2</span>');
    expect(searched('')).not.toContain('of 2</span></div>');
  });

  it('names the query when nothing matches and offers to clear', () => {
    const html = searched('fanta');
    expect(html).toContain('Nothing matches “fanta”');
    expect(html).toContain(messages.products.clearFilters);
  });
});
