import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLocaleContext } from '@/components/i18n/AppLocaleContext';
import messages from '@/messages/en.json';
import type { StockWriteOffCountRow } from '@/lib/stockWriteOffs';
import { StockAdjustmentsLedger } from './StockAdjustmentsLedger';

const query = vi.hoisted(() => ({ data: [] as unknown[], loading: false, error: false }));
const charges = vi.hoisted(() => ({ data: { supported: false, rows: [] as unknown[], recovered: {} as Record<string, number> }, loading: false, error: false }));
const units = vi.hoisted(() => ({ data: new Map<string, 'pcs' | 'g' | 'ml'>() }));
const uploads = vi.hoisted(() => ({ items: {} as Record<string, string> }));
vi.mock('@/lib/productImageOverrides', () => ({ useProductImageOverrides: () => ({ items: uploads.items, canUpload: false }) }));
// The ledger's data comes from three club queries: the counts (an array), the ingredients'
// units (a map, 263) and, for the owner on Write-offs, the shortage charges (215); a static
// render reads them from here.
vi.mock('@/lib/useClubQuery', () => ({
  useClubQuery: (load: unknown, initial: unknown) => ({
    ...(Array.isArray(initial) ? query : initial instanceof Map ? { data: units.data, loading: false, error: false } : load ? charges : { data: initial, loading: false, error: false }),
    refreshing: false, reload: async () => undefined, setData: () => undefined,
  }),
}));

const rows: StockWriteOffCountRow[] = [
  { date: '2026-11-12', product_id: 'coke', adjustment_quantity: -2, adjustment_reason: 'shortage', cost_price: 6_000, sale_price: 9_000, products: { name: 'Coke' } },
  { date: '2026-11-12', product_id: 'chips', adjustment_quantity: -4, adjustment_reason: 'shortage', cost_price: 2_000, sale_price: 3_000, products: { name: 'Chips' } },
  { date: '2026-11-13', product_id: 'milk', adjustment_quantity: -3, adjustment_reason: 'expired: sour', cost_price: 4_000, products: { name: 'Milk' } },
  { date: '2026-11-13', product_id: 'tea', adjustment_quantity: 5, adjustment_reason: 'correction: recount', cost_price: 3_000, products: { name: 'Tea' } },
];

/** The ledger table's column headers and its rows' cell texts, in order. */
function table(html: string) {
  const text = (cell: string) => cell.replace(/<span class="mb-0\.5 block[^>]*>[^<]*<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const headers = [...html.matchAll(/<th [^>]*>(.*?)<\/th>/g)].map((match) => text(match[1]));
  const body = html.slice(html.indexOf('<tbody'));
  const cells = [...body.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)].map((row) => [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((match) => text(match[1])));
  return { headers, cells };
}

function render(showCost: boolean, chargeToday: string | null = null, chargeReadOnly = false, locale: 'en' | 'ru' = 'en') {
  return renderToStaticMarkup(
    <AppLocaleContext.Provider value={{ locale, setLocale: () => undefined }}>
      <NextIntlClientProvider locale={locale} messages={messages} timeZone="Asia/Tashkent">
        <StockAdjustmentsLedger clubId="club-1" from="2026-11-01" to="2026-11-30" showCost={showCost} chargeToday={chargeToday} chargeReadOnly={chargeReadOnly} />
      </NextIntlClientProvider>
    </AppLocaleContext.Provider>,
  );
}

describe('StockAdjustmentsLedger', () => {
  beforeEach(() => {
    Object.assign(query, { data: rows, loading: false, error: false });
    Object.assign(charges, { data: { supported: false, rows: [], recovered: {} }, loading: false, error: false });
  });

  it('gives an ingredient its own unit, keeps grams out of the pieces, and still offers its reason (WO-R44)', () => {
    query.data = [
      { date: '2026-11-12', product_id: 'sugar', adjustment_quantity: -200, adjustment_reason: 'shortage', cost_price: 10, sale_price: 0, products: { name: 'Sugar' } },
      { ...rows[2] },
    ];
    units.data = new Map([['sugar', 'g']]);
    try {
      const staff = render(false);
      const { headers, cells } = table(staff);
      const quantity = headers.indexOf('Quantity');
      expect(cells.map((row) => row[quantity])).toEqual(['−3 pcs', '−200 g']);
      expect(staff).toContain('Shortage · 1');
      expect(staff).not.toContain('203 pcs');
      // The loss itself is whole: 200 x 10 + 3 x 4 000.
      expect(render(true)).toContain('14 000');
    } finally {
      units.data = new Map();
    }
  });

  it('shows the owner what was written off and what was found, at cost', () => {
    const html = render(true);
    // 2 × 6 000 + 4 × 2 000 + 3 × 4 000 written off; 5 × 3 000 found.
    expect(html).toContain('32 000');
    expect(html).toContain('15 000');
    expect(html).toContain('Corrections (found)');
    expect(html).toContain('Value at cost');
    // Corrections are listed with the write-offs, each with its reason and note.
    for (const text of ['Coke', 'Milk', 'Tea', 'Shortage', 'Expired', 'Correction', 'sour', 'recount']) expect(html).toContain(text);
    // Every figure is a filter and every product a shortcut.
    expect(html.match(/<button/g)?.length).toBeGreaterThanOrEqual(7);
  });

  it('shows each product by its picture in the table and in the products adjusted most (WO-R42)', () => {
    uploads.items = { coke: 'c-coke.webp' };
    try {
      query.data = [
        { ...rows[0] },
        { ...rows[1], products: { name: 'Xyz', category: 'Шоколад и батончики' } },
        // A product that no longer has a name keeps the plain tile.
        { ...rows[2], products: null },
      ];
      const html = render(true);
      const kinds = [...html.matchAll(/data-product-image="([^"]+)"/g)].map((match) => match[1]);
      // Three products in the list, then their three rows.
      expect(kinds.slice(0, 3).sort()).toEqual(['chocolate', 'other', 'picture']);
      expect(kinds.slice(3).sort()).toEqual(['chocolate', 'other', 'picture']);
      expect(html.match(/c-coke\.webp/g)).toHaveLength(2);
      expect(html).toContain('Unknown product');
    } finally {
      uploads.items = {};
    }
  });

  it('names each product in the app\'s language, in the table and in the products adjusted most (WO-R43)', () => {
    query.data = [{ ...rows[0], products: { name: 'Coke', name_ru: 'Кола' } }, rows[2]];
    const ru = render(true, null, false, 'ru');
    expect(ru.match(/>Кола</g)).toHaveLength(2);
    expect(ru).not.toContain('>Coke<');
    expect(ru).toContain('>Milk<');
    expect(render(true)).toContain('>Coke<');
  });

  it('shows everyone else units only', () => {
    const html = render(false);
    expect(html).not.toContain('Value at cost');
    expect(html).not.toContain('32 000');
    expect(html).toContain('5 pcs');
    expect(html).toContain('+5 pcs');
  });

  it('has a Note column only when the period has a note, and an empty cell for a row without one (WO-R07)', () => {
    let { headers, cells } = table(render(false));
    expect(headers).toEqual(['Product', 'Date', 'Reason', 'Quantity', 'Note']);
    expect(cells.find((cell) => cell[0] === 'Milk')?.at(-1)).toBe('sour');
    expect(cells.find((cell) => cell[0] === 'Coke')?.at(-1)).toBe('');
    query.data = rows.slice(0, 2);
    ({ headers, cells } = table(render(true)));
    expect(headers).toEqual(['Product', 'Date', 'Reason', 'Quantity', 'Value at cost']);
    expect(cells).toHaveLength(2);
  });

  it('says under a product adjusted most its units for the owner, and its days only when more than one (WO-R06)', () => {
    query.data = [
      ...rows,
      { ...rows[0], date: '2026-11-14', adjustment_quantity: -1 },
      { ...rows[0], date: '2026-11-15', adjustment_quantity: 4, adjustment_reason: 'correction' },
    ];
    const details = (html: string) => [...html.matchAll(/<span class="mt-1 block text-xs tabular-nums text-gray-500">([^<]*)<\/span>/g)].map((match) => match[1]);
    // Coke: 3 lost and 4 found on three days; tea, milk and chips once each.
    expect(details(render(true))).toEqual(['−3 pcs · +4 pcs · on 3 days', '+5 pcs', '−3 pcs', '−4 pcs']);
    // Everyone else already reads the units as the figure.
    expect(details(render(false))).toEqual(['on 3 days']);
    expect(render(true)).not.toContain('on 1 day');
  });

  it('counts the rows behind each reason chip, not their units (WO-R16)', () => {
    const html = render(true);
    for (const chip of ['All · 4', 'Shortage · 2', 'Expired · 1', 'Correction · 1']) expect(html).toContain(`>${chip}<`);
    expect(html).not.toContain('Other ·');
  });

  it('says so when the period has no adjustments', () => {
    query.data = [];
    const html = render(true);
    expect(html).toContain('No write-offs or corrections in this period');
    expect(html).not.toContain('+0');
  });

  it('shows the owner on Write-offs who answers for each shortage, a "Not charged" filter and the charged figure (215)', () => {
    charges.data = {
      supported: true,
      rows: [{
        date: '2026-11-12', productId: 'coke', chargedUnits: 1, chargedValue: 9_000, chargedAmount: 9_000,
        charges: [{ chargeId: 'c1', batchId: 'b1', salaryEntryId: 'e1', employeeId: 'izzat', employeeName: 'Izzat', basis: 'sale', units: 1, value: 9_000, amount: 9_000, chargeAmount: 18_000, entryDate: '2026-11-12', createdAt: 't' }],
      }],
      // Half of the 18 000 charge came back: half of its 9 000 part on these rows.
      recovered: { e1: 9_000 },
    };
    const html = render(true, '2026-11-20');
    expect(html).toContain('Charged to staff');
    expect(html).toContain('Recovered 4 500');
    // Coke: 1 of 2 units charged; chips: none.
    expect(html).toContain('Partly charged');
    expect(html).toContain('Not charged · 2');
    expect(html).toContain('Charge to employee');
  });

  it('does not offer to charge more rows than one charge takes, and says how to narrow them', () => {
    charges.data = { supported: true, rows: [], recovered: {} };
    const day = (index: number) => `2026-11-${String(1 + (index % 28)).padStart(2, '0')}`;
    query.data = Array.from({ length: 1_001 }, (_, index): StockWriteOffCountRow => ({
      date: day(index), product_id: `p${index}`, adjustment_quantity: -1, adjustment_reason: 'shortage', cost_price: 1_000, sale_price: 2_000, products: { name: `P${index}` },
    }));
    const html = render(true, '2026-11-20');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*aria-describedby="shortage-charge-too-many"[^>]*>/);
    expect(html).toMatch(/1\s001 shortage rows are left to charge; one charge takes up to 1\s000\./);
    query.data = query.data.slice(0, 1_000);
    const fits = render(true, '2026-11-20');
    expect(fits).toContain('Charge to employee');
    expect(fits).not.toContain('shortage-charge-too-many');
  });

  it('shows the owner on Reports who answers for each shortage, read-only (215)', () => {
    charges.data = {
      supported: true,
      rows: [{
        date: '2026-11-12', productId: 'coke', chargedUnits: 2, chargedValue: 18_000, chargedAmount: 18_000,
        charges: [
          { chargeId: 'c1', batchId: 'b1', salaryEntryId: 'e1', employeeId: 'izzat', employeeName: 'Izzat', basis: 'sale', units: 1, value: 9_000, amount: 9_000, chargeAmount: 9_000, entryDate: '2026-11-12', createdAt: 't1' },
          { chargeId: 'c2', batchId: 'b1', salaryEntryId: 'e2', employeeId: 'bobur', employeeName: 'Bobur', basis: 'sale', units: 1, value: 9_000, amount: 9_000, chargeAmount: 9_000, entryDate: '2026-11-12', createdAt: 't1' },
        ],
      }],
      recovered: { e1: 9_000 },
    };
    const html = render(true, '2026-11-20', true);
    // Coke is charged to two people; chips is not charged yet.
    const { headers, cells } = table(html);
    expect(headers).toEqual(['Product', 'Date', 'Reason', 'Charged to staff', 'Quantity', 'Value at cost', 'Note']);
    const row = (product: string) => cells.find((cell) => cell[0] === product);
    // The reason stands alone; the status and the names share the next column, empty for what is not a shortage.
    expect(row('Coke')?.slice(2, 4)).toEqual(['Shortage', 'Charged Izzat, Bobur']);
    expect(row('Chips')?.slice(2, 4)).toEqual(['Shortage', 'Not charged']);
    expect(row('Milk')?.slice(2, 4)).toEqual(['Expired', '']);
    expect(row('Tea')?.slice(2, 4)).toEqual(['Correction', '']);
    expect(html).toContain('Not charged · 1');
    expect(html).toContain('Charged to staff');
    expect(html).toContain('Recovered 9 000');
    // Charging stays on Write-offs.
    expect(html).not.toContain('Charge to employee');
  });

  it('keeps charging out of Reports and away from everyone but the owner', () => {
    charges.data = { supported: true, rows: [], recovered: {} };
    // No charge date given, or not the owner: nothing about charges at all.
    for (const html of [render(true), render(false, '2026-11-20'), render(false, '2026-11-20', true)]) {
      expect(html).not.toContain('Charged to staff');
      expect(html).not.toContain('Not charged');
      expect(html).not.toContain('Charge to employee');
    }
  });

  it('shows no charge status before migration 215', () => {
    const html = render(true, '2026-11-20');
    expect(html).not.toContain('Charged to staff');
    expect(html).not.toContain('Not charged');
    expect(html).not.toContain('Charge to employee');
  });

  it('keeps the layout while loading and offers a retry when the load fails', () => {
    query.loading = true;
    expect(render(true)).toContain('class="skeleton ');
    Object.assign(query, { loading: false, error: true });
    const html = render(true);
    expect(html).toContain('Write-offs and corrections could not be loaded.');
    expect(html).toContain('Retry');
  });
});
