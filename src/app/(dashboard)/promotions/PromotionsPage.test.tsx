import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import PromotionsPage from './PromotionsPage';

const promotion = (id: string, product_id: string) => ({
  id, club_id: 'club-1', name: `Bonus ${id}`, product_id, free_quantity: 1, min_spend: 100_000, starts_on: '2026-12-01', ends_on: null, is_active: true, created_at: '',
});
const data = {
  promotions: [promotion('a', 'cola'), promotion('b', 'xyz'), promotion('c', 'gone')],
  products: [{ id: 'cola', name: 'Cola', name_uz: 'Koka-kola', category: null, sale_price: 12_000, cost_price: 7_500 }, { id: 'xyz', name: 'Xyz', category: 'Шоколад и батончики', sale_price: 9_000, cost_price: 5_000 }],
};
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }), usePathname: () => '/promotions', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: { cola: 'c-cola.webp' }, canUpload: false }) }));
vi.mock('@/lib/useClubQuery', () => ({ useClubQuery: () => ({ data, loading: false, error: false, reload: async () => undefined }) }));
vi.mock('@/lib/useBusinessToday', () => ({ useBusinessToday: () => '2026-12-24' }));
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }));
vi.mock('@/components/layout/SectionTabs', () => ({ useSectionTabs: () => [] }));
vi.mock('@/components/layout/DashboardShell', () => ({ useClub: () => ({ selectedClubId: 'club-1', role: 'admin', businessDayStartHour: 0 }) }));

describe('PromotionsPage', () => {
  it('shows each promotion\'s product by its picture beside the rule (PROMO-R19)', () => {
    const html = renderToStaticMarkup(
      <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
        <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><PromotionsPage /></NextIntlClientProvider>
      </AppLocaleContext.Provider>,
    );
    // An uploaded picture, a tile drawn from the category, and the plain tile of a product that left the catalogue.
    expect([...html.matchAll(/data-product-image="([^"]+)"/g)].map((match) => match[1])).toEqual(['picture', 'chocolate', 'other']);
    expect(html).toContain('c-cola.webp');
    expect(html).toContain('Unknown product');
  });

  it('names the product in the app\'s language (PROMO-R20)', () => {
    const rules = (locale: 'en' | 'uz') => renderToStaticMarkup(
      <AppLocaleContext.Provider value={{ locale, setLocale: () => undefined }}>
        <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Tashkent"><PromotionsPage /></NextIntlClientProvider>
      </AppLocaleContext.Provider>,
    );
    expect(rules('uz')).toContain('Koka-kola');
    expect(rules('en')).not.toContain('Koka-kola');
  });
});
