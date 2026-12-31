import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { ShortageChargeOfEntry } from '@/lib/supabase/shortageCharges';

const query = vi.hoisted(() => ({ data: null as unknown }));
vi.mock('@/lib/useClubQuery', () => ({ useClubQuery: () => ({ data: query.data, loading: false, error: false }) }));

import { ShortageChargeEntryDetails } from './ShortageChargeEntryDetails';

const line = (productName: string, units: number, amount: number, unit?: 'g' | 'ml') => ({ date: '2026-12-29', productId: productName, productName, units, unitPrice: 1, amount, ...(unit ? { unit } : {}) });
function render(lines: ShortageChargeOfEntry['lines']) {
  query.data = { basis: 'sale', amount: 1, lines } satisfies ShortageChargeOfEntry;
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale: 'en', setLocale: () => undefined }}>
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Tashkent"><ShortageChargeEntryDetails clubId="c" salaryEntryId="e" /></NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  ).replace(/\s/g, ' ');
}

describe('ShortageChargeEntryDetails (SAL-R78)', () => {
  it('adds up pieces as it did', () => {
    const html = render([line('Cola', 2, 9_000), line('Chips', 1, 3_000)]);
    expect(html).toContain('3 pcs of 2 products');
    expect(html).toContain('2 pcs · 9 000');
  });

  it('never adds grams of an ingredient to pieces (263)', () => {
    const html = render([line('Cola', 2, 9_000), line('Sugar', 200, 2_000, 'g')]);
    expect(html).toContain('2 pcs + 200 g of 2 products');
    expect(html).toContain('200 g · 2 000');
  });
});
